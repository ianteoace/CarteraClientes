import type { WhatsAppWebhookScope } from "@/lib/whatsapp/connection-config";
import { Prisma, RecipientStatus } from "@prisma/client";
import { randomUUID } from "node:crypto";
import { attachmentStoragePath } from "@/lib/whatsapp/image-media";

import { prisma } from "@/lib/prisma";
import { attachCampaignMessageToExistingConversation, attachWhatsAppMessageToConversation, findWhatsAppClientId } from "@/lib/conversation-core";
import {
  WHATSAPP_MESSAGE_DIRECTION,
  WHATSAPP_MESSAGE_STATUS,
  WHATSAPP_MESSAGE_TYPE,
  type ParsedWhatsAppEvent,
  type WhatsAppIncomingMessageEvent,
  type WhatsAppMessageStatus,
  type WhatsAppStatusEvent,
} from "@/lib/whatsapp/webhook-types";

export type WhatsAppWebhookProcessResult = {
  eventKey: string;
  eventType: string;
  duplicate: boolean;
  handled: boolean;
  phoneNumberId: string | null;
  providerMessageId: string | null;
};

type Transaction = Prisma.TransactionClient;

function statusDates(status: WhatsAppMessageStatus, occurredAt: Date) {
  switch (status) {
    case WHATSAPP_MESSAGE_STATUS.SENT: return { sentAt: occurredAt };
    case WHATSAPP_MESSAGE_STATUS.DELIVERED: return { deliveredAt: occurredAt };
    case WHATSAPP_MESSAGE_STATUS.READ: return { readAt: occurredAt };
    case WHATSAPP_MESSAGE_STATUS.FAILED: return { failedAt: occurredAt };
    default: return {};
  }
}

function previousStatusesFor(nextStatus: WhatsAppMessageStatus) {
  switch (nextStatus) {
    case WHATSAPP_MESSAGE_STATUS.SENT:
      return [WHATSAPP_MESSAGE_STATUS.PENDING, "PROCESSING", "ACCEPTED", "UNKNOWN"];
    case WHATSAPP_MESSAGE_STATUS.DELIVERED:
      return [
        WHATSAPP_MESSAGE_STATUS.PENDING,
        "PROCESSING", "ACCEPTED", "UNKNOWN",
        WHATSAPP_MESSAGE_STATUS.SENT,
        WHATSAPP_MESSAGE_STATUS.FAILED,
      ];
    case WHATSAPP_MESSAGE_STATUS.READ:
      return [
        WHATSAPP_MESSAGE_STATUS.PENDING,
        "PROCESSING", "ACCEPTED", "UNKNOWN",
        WHATSAPP_MESSAGE_STATUS.SENT,
        WHATSAPP_MESSAGE_STATUS.DELIVERED,
        WHATSAPP_MESSAGE_STATUS.FAILED,
      ];
    case WHATSAPP_MESSAGE_STATUS.FAILED:
      return [WHATSAPP_MESSAGE_STATUS.PENDING, "PROCESSING", "ACCEPTED", "UNKNOWN", WHATSAPP_MESSAGE_STATUS.SENT];
    default:
      return [];
  }
}

async function processIncomingMessage(
  transaction: Transaction,
  event: WhatsAppIncomingMessageEvent,
  connection: { id: string; workspaceId: string },
  receivedAt: Date,
) {
  const clientId = await findWhatsAppClientId(transaction, connection.workspaceId, event.from);
  const sentAt = event.occurredAt ?? receivedAt;
  const created = await transaction.whatsAppMessage.createMany({
    data: [{
      workspaceId: connection.workspaceId,
      connectionId: connection.id,
      clientId,
      providerMessageId: event.providerMessageId,
      phoneNumberId: event.phoneNumberId!,
      waId: event.from,
      direction: WHATSAPP_MESSAGE_DIRECTION.INBOUND,
      type: event.messageType,
      status: WHATSAPP_MESSAGE_STATUS.SENT,
      textBody: event.textBody,
      profileName: event.profileName,
      sentAt,
    }],
    skipDuplicates: true,
  });
  const message = await transaction.whatsAppMessage.findUniqueOrThrow({
    where: { providerMessageId: event.providerMessageId },
    select: { id: true, workspaceId: true, connectionId: true, conversationId: true },
  });
  if (message.workspaceId !== connection.workspaceId || message.connectionId !== connection.id) return false;
  await attachWhatsAppMessageToConversation(transaction, {
    messageId: message.id,
    workspaceId: connection.workspaceId,
    connectionId: connection.id,
    participantId: event.from,
    direction: "INBOUND",
    occurredAt: sentAt,
    profileName: event.profileName,
    clientId,
  });
  if (event.messageType === "IMAGE" && event.image) {
    const attached = await transaction.whatsAppMessage.findUniqueOrThrow({ where: { id: message.id }, select: { conversationId: true } });
    if (!attached.conversationId) throw new Error("Image conversation missing");
    const id = randomUUID();
    await transaction.whatsAppMessageAttachment.createMany({ data: [{
      id, workspaceId: connection.workspaceId, messageId: message.id, kind: "IMAGE",
      metaMediaId: event.image.mediaId, mimeType: event.image.mimeType, sha256: event.image.sha256,
      caption: event.image.caption,
      storagePath: attachmentStoragePath(connection.workspaceId, attached.conversationId, message.id, id),
    }], skipDuplicates: true });
  }
  return created.count === 1;
}

async function updateCampaignRecipient(
  transaction: Transaction,
  workspaceId: string,
  event: WhatsAppStatusEvent,
  occurredAt: Date,
) {
  if (event.status === WHATSAPP_MESSAGE_STATUS.SENT) {
    await transaction.campaignRecipient.updateMany({
      where: {
        providerMessageId: event.providerMessageId,
        campaign: { workspaceId },
        status: { in: [RecipientStatus.PENDING, RecipientStatus.PROCESSING, RecipientStatus.UNKNOWN] },
      },
      data: { status: RecipientStatus.ACCEPTED, sentAt: occurredAt },
    });
    return;
  }

  if (event.status === WHATSAPP_MESSAGE_STATUS.DELIVERED) {
    await transaction.campaignRecipient.updateMany({
      where: {
        providerMessageId: event.providerMessageId,
        campaign: { workspaceId },
        status: { in: [RecipientStatus.PENDING, RecipientStatus.PROCESSING, RecipientStatus.ACCEPTED, RecipientStatus.FAILED, RecipientStatus.UNKNOWN] },
      },
      data: { status: RecipientStatus.DELIVERED, deliveredAt: occurredAt, failedAt: null, errorMessage: null },
    });
    return;
  }

  if (event.status === WHATSAPP_MESSAGE_STATUS.READ) {
    await transaction.campaignRecipient.updateMany({
      where: {
        providerMessageId: event.providerMessageId,
        campaign: { workspaceId },
        status: { not: RecipientStatus.READ },
      },
      data: { status: RecipientStatus.READ, readAt: occurredAt, failedAt: null, errorMessage: null },
    });
    return;
  }

  if (event.status === WHATSAPP_MESSAGE_STATUS.FAILED) {
    await transaction.campaignRecipient.updateMany({
      where: {
        providerMessageId: event.providerMessageId,
        campaign: { workspaceId },
        status: { in: [RecipientStatus.PENDING, RecipientStatus.PROCESSING, RecipientStatus.ACCEPTED, RecipientStatus.UNKNOWN] },
      },
      data: { status: RecipientStatus.FAILED, failedAt: occurredAt, errorMessage: event.failureMessage, failureCode: event.failureCode },
    });
  }
}

async function processStatus(
  transaction: Transaction,
  event: WhatsAppStatusEvent,
  connection: { id: string; workspaceId: string },
  receivedAt: Date,
) {
  const occurredAt = event.occurredAt ?? receivedAt;
  const existing = await transaction.whatsAppMessage.findUnique({
    where: { providerMessageId: event.providerMessageId },
    select: { id: true, workspaceId: true, connectionId: true, campaignRecipientId: true },
  });

  if (existing && (existing.workspaceId !== connection.workspaceId || (existing.connectionId && existing.connectionId !== connection.id))) return false;

  // El webhook puede llegar antes de que el HTTP de envío actualice el wamid.
  // Meta devuelve nuestro UUID opaco; así se enlaza con la intención ya persistida.
  let correlated = existing;
  if (!correlated && event.clientRequestId) {
    const intent = await transaction.whatsAppMessage.findUnique({
      where: { workspaceId_clientRequestId: { workspaceId: connection.workspaceId, clientRequestId: event.clientRequestId } },
      select: { id: true, workspaceId: true, connectionId: true, providerMessageId: true, direction: true, campaignRecipientId: true },
    });
    if (intent && intent.connectionId === connection.id && intent.direction === "OUTBOUND" &&
      (intent.providerMessageId === null || intent.providerMessageId === event.providerMessageId)) {
      await transaction.whatsAppMessage.updateMany({
        where: { id: intent.id, providerMessageId: null }, data: { providerMessageId: event.providerMessageId },
      });
      correlated = intent;
    }
  }

  if (!correlated) {
    const recipient = await transaction.campaignRecipient.findFirst({
      where: {
        providerMessageId: event.providerMessageId,
        campaign: { workspaceId: connection.workspaceId },
      },
      select: { id: true, clientId: true },
    });
    await transaction.whatsAppMessage.createMany({
      data: [{
        workspaceId: connection.workspaceId,
        connectionId: connection.id,
        clientId: recipient?.clientId ?? null,
        campaignRecipientId: recipient?.id ?? null,
        providerMessageId: event.providerMessageId,
        phoneNumberId: event.phoneNumberId!,
        waId: event.waId,
        direction: WHATSAPP_MESSAGE_DIRECTION.OUTBOUND,
        type: recipient ? WHATSAPP_MESSAGE_TYPE.TEMPLATE : WHATSAPP_MESSAGE_TYPE.UNSUPPORTED,
        status: event.status,
        ...statusDates(event.status, occurredAt),
        failureCode: event.status === WHATSAPP_MESSAGE_STATUS.FAILED ? event.failureCode : null,
        failureMessage: event.status === WHATSAPP_MESSAGE_STATUS.FAILED ? event.failureMessage : null,
      }],
      skipDuplicates: true,
    });
  } else {
    await transaction.whatsAppMessage.updateMany({
      where: {
        id: correlated.id,
        workspaceId: connection.workspaceId,
        status: { in: previousStatusesFor(event.status) },
      },
      data: {
        status: event.status,
        waId: event.waId ?? undefined,
        ...statusDates(event.status, occurredAt),
        ...(event.status === WHATSAPP_MESSAGE_STATUS.FAILED
          ? { failureCode: event.failureCode, failureMessage: event.failureMessage }
          : { failureCode: null, failureMessage: null, failedAt: null }),
      },
    });
  }

  // Webhooks fuera de orden completan fechas faltantes sin retroceder el estado.
  if (event.status === WHATSAPP_MESSAGE_STATUS.SENT) {
    await transaction.whatsAppMessage.updateMany({
      where: { providerMessageId: event.providerMessageId, sentAt: null, status: { in: ["DELIVERED", "READ"] } },
      data: { sentAt: occurredAt },
    });
  } else if (event.status === WHATSAPP_MESSAGE_STATUS.DELIVERED) {
    await transaction.whatsAppMessage.updateMany({
      where: { providerMessageId: event.providerMessageId, deliveredAt: null, status: "READ" },
      data: { deliveredAt: occurredAt },
    });
  }

  if (correlated?.campaignRecipientId) {
    await transaction.campaignRecipient.updateMany({ where: { id: correlated.campaignRecipientId, campaign: { workspaceId: connection.workspaceId }, providerMessageId: null }, data: { providerMessageId: event.providerMessageId } });
  }
  await updateCampaignRecipient(transaction, connection.workspaceId, event, occurredAt);
  if (event.status === "SENT") await transaction.campaignRecipient.updateMany({ where: { providerMessageId: event.providerMessageId, campaign: { workspaceId: connection.workspaceId }, sentAt: null }, data: { sentAt: occurredAt } });
  if (event.status === "DELIVERED") await transaction.campaignRecipient.updateMany({ where: { providerMessageId: event.providerMessageId, campaign: { workspaceId: connection.workspaceId }, deliveredAt: null, status: "READ" }, data: { deliveredAt: occurredAt } });
  const message = await transaction.whatsAppMessage.findUniqueOrThrow({
    where: { providerMessageId: event.providerMessageId },
    select: { id: true, waId: true, clientId: true, sentAt: true, createdAt: true, campaignRecipientId: true },
  });
  if (message.waId) {
    if (message.campaignRecipientId) await attachCampaignMessageToExistingConversation(transaction, {
      messageId: message.id, workspaceId: connection.workspaceId, connectionId: connection.id,
      participantId: message.waId, occurredAt: message.sentAt ?? message.createdAt,
    });
    else await attachWhatsAppMessageToConversation(transaction, {
      messageId: message.id,
      workspaceId: connection.workspaceId,
      connectionId: connection.id,
      participantId: message.waId,
      direction: "OUTBOUND",
      occurredAt: message.sentAt ?? message.createdAt,
      clientId: message.clientId,
    });
  }
  return true;
}

export async function persistWhatsAppWebhookEvent(
  event: ParsedWhatsAppEvent,
  receivedAt: Date,
  scope?: WhatsAppWebhookScope,
): Promise<WhatsAppWebhookProcessResult> {
  return prisma.$transaction(async (transaction) => {
    if (scope && (event.phoneNumberId !== scope.phoneNumberId || event.wabaId !== scope.wabaId)) throw new Error("Webhook outside connection");
    const connection = event.phoneNumberId && event.wabaId
      ? await transaction.whatsAppConnection.findFirst({
          where: { phoneNumberId: event.phoneNumberId, wabaId: event.wabaId, status: "ACTIVE",
            ...(scope ? { id: scope.connectionId, workspaceId: scope.workspaceId } : {}) },
          select: { id: true, workspaceId: true },
        })
      : null;
    if (scope && !connection) throw new Error("Webhook connection unavailable");

    const inserted = await transaction.whatsAppWebhookEvent.createMany({
      data: [{
        eventKey: event.eventKey,
        workspaceId: connection?.workspaceId ?? null,
        wabaId: event.wabaId,
        phoneNumberId: event.phoneNumberId,
        eventType: event.eventType,
        payload: event.payload as Prisma.InputJsonValue,
        receivedAt,
      }],
      skipDuplicates: true,
    });

    if (inserted.count === 0) {
      return {
        eventKey: event.eventKey,
        eventType: event.eventType,
        duplicate: true,
        handled: true,
        phoneNumberId: event.phoneNumberId,
        providerMessageId: "providerMessageId" in event ? event.providerMessageId : null,
      };
    }

    let handled = false;
    if (connection && event.phoneNumberId) {
      if (event.kind === "message") {
        handled = await processIncomingMessage(transaction, event, connection, receivedAt);
      } else if (event.kind === "status") {
        handled = await processStatus(transaction, event, connection, receivedAt);
      }
    }

    await transaction.whatsAppWebhookEvent.update({
      where: { eventKey: event.eventKey },
      data: { processedAt: new Date(), processingError: handled || event.kind === "unsupported" ? null : "UNHANDLED" },
    });

    return {
      eventKey: event.eventKey,
      eventType: event.eventType,
      duplicate: false,
      handled,
      phoneNumberId: event.phoneNumberId,
      providerMessageId: "providerMessageId" in event ? event.providerMessageId : null,
    };
  });
}
