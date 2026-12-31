import { CampaignStatus, Prisma, RecipientStatus, WorkspacePermission } from "@prisma/client";

import {
  AuthorizationError,
  getClientScopeFilter,
  hasAllGroups,
  requirePermission,
  type AuthorizationContext,
} from "@/lib/authorization";
import { prisma } from "@/lib/prisma";
import { tryNormalizePhone } from "@/lib/phone";
import { ACTIVITY_ACTION, ACTIVITY_ENTITY } from "@/lib/activity-types";
import { activityActor, recordActivity } from "@/lib/activity-service";

export type CampaignDeliverySummary = {
  total: number;
  accepted: number;
  failed: number;
  pending: number;
};

export type CampaignExecutionContext = {
  workspaceId: string;
  actorUserId?: string | null;
  actorMemberId?: string | null;
};

function executionActor(context: CampaignExecutionContext) {
  return {
    workspaceId: context.workspaceId,
    actorUserId: context.actorUserId ?? null,
    actorMemberId: context.actorMemberId ?? null,
  };
}

export async function assertCampaignRecipientsAccessible(
  transaction: Prisma.TransactionClient,
  context: AuthorizationContext,
  campaignId: string,
) {
  if (hasAllGroups(context)) return;

  const [total, accessible] = await Promise.all([
    transaction.campaignRecipient.count({ where: { campaignId } }),
    transaction.campaignRecipient.count({
      where: { campaignId, client: { is: getClientScopeFilter(context) } },
    }),
  ]);

  if (total !== accessible) {
    throw new AuthorizationError("La campaña incluye destinatarios fuera de tu acceso.");
  }
}

export async function claimCampaignForSending(context: AuthorizationContext, campaignId: string) {
  requirePermission(context, WorkspacePermission.CAMPAIGN_SEND);
  return prisma.$transaction(async (transaction) => {
    const campaign = await transaction.campaign.findFirst({
      where: { id: campaignId, workspaceId: context.workspaceId, status: CampaignStatus.READY },
      select: { id: true, name: true, deliveryMode: true },
    });
    if (!campaign) return { count: 0 };

    await assertCampaignRecipientsAccessible(transaction, context, campaignId);

    const result = await transaction.campaign.updateMany({
      where: { id: campaignId, workspaceId: context.workspaceId, status: CampaignStatus.READY },
      data: { status: CampaignStatus.SENDING },
    });
    if (result.count) {
      await recordActivity({
        ...activityActor(context),
        entityType: ACTIVITY_ENTITY.CAMPAIGN,
        entityId: campaign.id,
        action: ACTIVITY_ACTION.CAMPAIGN_SEND_STARTED,
        metadata: { name: campaign.name, provider: campaign.deliveryMode === "META_WHATSAPP" ? "meta-whatsapp" : "mock" },
      }, transaction);
    }
    return result;
  });
}

export async function claimScheduledCampaignForSending(input: {
  campaignId: string;
  workspaceId: string;
  scheduleGeneration: string;
  scheduledAt: Date;
}) {
  return prisma.$transaction(async (transaction) => {
    const campaign = await transaction.campaign.findFirst({
      where: {
        id: input.campaignId,
        workspaceId: input.workspaceId,
        status: CampaignStatus.SCHEDULED,
        scheduleGeneration: input.scheduleGeneration,
        scheduledAt: input.scheduledAt,
      },
      select: { id: true, name: true, deliveryMode: true },
    });
    if (!campaign) return false;

    const claim = await transaction.campaign.updateMany({
      where: {
        id: input.campaignId,
        workspaceId: input.workspaceId,
        status: CampaignStatus.SCHEDULED,
        scheduleGeneration: input.scheduleGeneration,
        scheduledAt: input.scheduledAt,
      },
      data: { status: CampaignStatus.SENDING },
    });
    if (claim.count !== 1) return false;

    const systemActor = { workspaceId: input.workspaceId, actorUserId: null, actorMemberId: null };
    await recordActivity({
      ...systemActor,
      entityType: ACTIVITY_ENTITY.CAMPAIGN,
      entityId: campaign.id,
      action: ACTIVITY_ACTION.CAMPAIGN_SCHEDULE_TRIGGERED,
      metadata: { name: campaign.name, scheduledAt: input.scheduledAt.toISOString() },
    }, transaction);
    await recordActivity({
      ...systemActor,
      entityType: ACTIVITY_ENTITY.CAMPAIGN,
      entityId: campaign.id,
      action: ACTIVITY_ACTION.CAMPAIGN_SEND_STARTED,
      metadata: { name: campaign.name, provider: campaign.deliveryMode === "META_WHATSAPP" ? "meta-whatsapp" : "mock", scheduled: true },
    }, transaction);
    return true;
  });
}

export async function getCampaignPendingRecipients(context: CampaignExecutionContext, campaignId: string) {
  return prisma.campaign.findFirst({
    where: { id: campaignId, workspaceId: context.workspaceId, status: CampaignStatus.SENDING },
    select: {
      id: true,
      message: true,
      deliveryMode: true,
      whatsAppTemplate: true,
      recipients: {
        where: { status: RecipientStatus.PENDING },
        select: { id: true, nameSnapshot: true, phoneSnapshot: true, templateParameters: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });
}

export async function claimRecipientForSending(context: CampaignExecutionContext, campaignId: string, recipientId: string) {
  return prisma.campaignRecipient.updateMany({
    where: {
      id: recipientId,
      campaignId,
      campaign: { workspaceId: context.workspaceId, status: CampaignStatus.SENDING },
      status: RecipientStatus.PENDING,
    },
    data: { status: RecipientStatus.PROCESSING },
  });
}

const dispatchBlockMessages = {
  CONTACT_UNAVAILABLE: "No enviado: el contacto ya no está disponible en este espacio de trabajo.",
  CONSENT_REVOKED: "No enviado: el contacto ya no autoriza campañas.",
  PHONE_CHANGED: "No enviado: el teléfono actual no coincide con el preparado.",
  RECIPIENT_UNAVAILABLE: "No enviado: el destinatario ya no está disponible para dispatch.",
} as const;

export type RecipientDispatchBlock = keyof typeof dispatchBlockMessages;

/** The prepared content is immutable; permission and routing must still be valid now. */
export async function getRecipientDispatchBlock(
  context: CampaignExecutionContext,
  campaignId: string,
  recipientId: string,
): Promise<RecipientDispatchBlock | null> {
  const recipient = await prisma.campaignRecipient.findFirst({
    where: {
      id: recipientId,
      campaignId,
      status: RecipientStatus.PROCESSING,
      campaign: { workspaceId: context.workspaceId, status: CampaignStatus.SENDING },
    },
    select: {
      phoneSnapshot: true,
      client: { select: { workspaceId: true, optIn: true, phoneNormalized: true } },
    },
  });
  if (!recipient) return "RECIPIENT_UNAVAILABLE";
  const client = recipient.client;
  if (!client || client.workspaceId !== context.workspaceId) return "CONTACT_UNAVAILABLE";
  if (!client.optIn) return "CONSENT_REVOKED";
  const phone = tryNormalizePhone(recipient.phoneSnapshot);
  if (!phone || phone !== client.phoneNormalized) return "PHONE_CHANGED";
  return null;
}

/** A local omission is definitive, not an ambiguous provider failure. */
export async function markRecipientNotSent(
  context: CampaignExecutionContext,
  campaignId: string,
  recipientId: string,
  failureCode: RecipientDispatchBlock,
  intentId?: string,
) {
  const failedAt = new Date();
  const errorMessage = dispatchBlockMessages[failureCode];
  await prisma.$transaction(async (transaction) => {
    const updated = await transaction.campaignRecipient.updateMany({
      where: {
        id: recipientId,
        campaignId,
        campaign: { workspaceId: context.workspaceId, status: CampaignStatus.SENDING },
        status: RecipientStatus.PROCESSING,
        providerMessageId: null,
        dispatchAcceptedAt: null,
      },
      data: { status: RecipientStatus.FAILED, failureCode, failedAt, errorMessage },
    });
    if (updated.count === 1 && intentId) {
      await transaction.whatsAppMessage.updateMany({
        where: {
          id: intentId,
          workspaceId: context.workspaceId,
          campaignRecipientId: recipientId,
          status: "PROCESSING",
          providerMessageId: null,
        },
        data: { status: "FAILED", failureCode, failedAt, failureMessage: errorMessage },
      });
    }
  });
}

export async function markRecipientAccepted(
  context: CampaignExecutionContext,
  campaignId: string,
  recipientId: string,
  providerMessageId: string,
  acceptedAt: Date,
) {
  return prisma.campaignRecipient.updateMany({
    where: {
      id: recipientId,
      campaignId,
      campaign: { workspaceId: context.workspaceId },
      status: RecipientStatus.PROCESSING,
    },
    data: {
      status: RecipientStatus.ACCEPTED,
      providerMessageId,
      sentAt: acceptedAt,
      dispatchAcceptedAt: acceptedAt,
      failedAt: null,
      errorMessage: null,
    },
  });
}

export async function markRecipientFailed(
  context: CampaignExecutionContext,
  campaignId: string,
  recipientId: string,
  errorMessage: string,
) {
  return prisma.campaignRecipient.updateMany({
    where: {
      id: recipientId,
      campaignId,
      campaign: { workspaceId: context.workspaceId },
      status: RecipientStatus.PROCESSING,
    },
    data: { status: RecipientStatus.FAILED, failedAt: new Date(), errorMessage },
  });
}

function summarizeStatuses(recipients: Array<{ status: RecipientStatus; dispatchAcceptedAt: Date | null }>): CampaignDeliverySummary {
  return recipients.reduce<CampaignDeliverySummary>(
    (summary, { status, dispatchAcceptedAt }) => {
      if (
        dispatchAcceptedAt ||
        status === RecipientStatus.ACCEPTED ||
        status === RecipientStatus.DELIVERED ||
        status === RecipientStatus.READ
      ) {
        summary.accepted += 1;
      } else if (status === RecipientStatus.FAILED || status === RecipientStatus.UNKNOWN) {
        summary.failed += 1;
      } else {
        summary.pending += 1;
      }
      return summary;
    },
    { total: recipients.length, accepted: 0, failed: 0, pending: 0 },
  );
}

export async function getCampaignDeliverySummary(
  context: CampaignExecutionContext,
  campaignId: string,
): Promise<CampaignDeliverySummary> {
  const recipients = await prisma.campaignRecipient.findMany({
    where: { campaignId, campaign: { workspaceId: context.workspaceId } },
    select: { status: true, dispatchAcceptedAt: true },
  });
  return summarizeStatuses(recipients);
}

export async function finalizeCampaignSending(context: CampaignExecutionContext, campaignId: string) {
  const summary = await getCampaignDeliverySummary(context, campaignId);

  if (summary.pending > 0) return summary;

  const status = summary.total > 0 && summary.accepted === summary.total
    ? CampaignStatus.COMPLETED
    : summary.total > 0 && summary.failed === summary.total
      ? CampaignStatus.FAILED
      : CampaignStatus.PARTIAL;

  await prisma.$transaction(async (transaction) => {
    const campaign = await transaction.campaign.findFirst({
      where: { id: campaignId, workspaceId: context.workspaceId, status: CampaignStatus.SENDING },
      select: { id: true, name: true, deliveryMode: true },
    });
    if (!campaign) return;

    const updated = await transaction.campaign.updateMany({
      where: { id: campaign.id, workspaceId: context.workspaceId, status: CampaignStatus.SENDING },
      data: { status },
    });
    if (updated.count !== 1) return;

    const action = status === CampaignStatus.COMPLETED
      ? ACTIVITY_ACTION.CAMPAIGN_COMPLETED
      : status === CampaignStatus.FAILED
        ? ACTIVITY_ACTION.CAMPAIGN_FAILED
        : ACTIVITY_ACTION.CAMPAIGN_PARTIAL;
    await recordActivity({
      ...executionActor(context),
      entityType: ACTIVITY_ENTITY.CAMPAIGN,
      entityId: campaign.id,
      action,
      metadata: {
        name: campaign.name,
        provider: campaign.deliveryMode === "META_WHATSAPP" ? "meta-whatsapp" : "mock",
        count: summary.total,
        accepted: summary.accepted,
        failed: summary.failed,
      },
    }, transaction);
  });

  return summary;
}

export async function failCampaignBeforeDispatch(context: CampaignExecutionContext, campaignId: string) {
  await prisma.$transaction(async (transaction) => {
    const campaign = await transaction.campaign.findFirst({ where: { id: campaignId, workspaceId: context.workspaceId, status: "SENDING" }, select: { id: true, name: true } });
    if (!campaign) return;
    const failed = await transaction.campaign.updateMany({ where: { id: campaignId, workspaceId: context.workspaceId, status: "SENDING" }, data: { status: "FAILED" } });
    if (failed.count !== 1) return;
    await transaction.campaignRecipient.updateMany({ where: { campaignId, status: "PENDING" }, data: { status: "FAILED", failedAt: new Date(), failureCode: "TEMPLATE_UNAVAILABLE", errorMessage: "La plantilla o conexión ya no está disponible para enviar. No se envió ningún destinatario pendiente." } });
    await recordActivity({ ...executionActor(context), entityType: ACTIVITY_ENTITY.CAMPAIGN, entityId: campaignId, action: ACTIVITY_ACTION.CAMPAIGN_FAILED, metadata: { name: campaign.name, provider: "meta-whatsapp", failureCode: "TEMPLATE_UNAVAILABLE" } }, transaction);
  });
  return getCampaignDeliverySummary(context, campaignId);
}
