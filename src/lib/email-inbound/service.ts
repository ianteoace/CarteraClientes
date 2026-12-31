import "server-only";

import { prisma } from "@/lib/prisma";
import { EMAIL_REGISTRY, registryEnabled } from "@/lib/connection-registry";
import { persistInboundEmail } from "@/lib/email-inbound/repository";
import { ResendEmailInboundProvider } from "@/lib/email-inbound/resend-provider";
import { EmailInboundPayloadError, type EmailInboundEvent, type EmailInboundProvider } from "@/lib/email-inbound/types";
import type { EmailWebhookScope } from "@/lib/email-inbound/connection-config";

export async function processEmailInboundEvent(event: EmailInboundEvent, provider: EmailInboundProvider = new ResendEmailInboundProvider(), scope?: EmailWebhookScope) {
  if (!scope && registryEnabled(EMAIL_REGISTRY)) throw new EmailInboundPayloadError();
  if (scope && event.eventType === "email.received" && !event.toAddresses.includes(scope.address)) throw new EmailInboundPayloadError();
  const eventKey = scope ? `connection:${scope.connectionId}:${event.eventKey}` : event.eventKey;
  const audit = await prisma.emailWebhookEvent.upsert({ where: { eventKey },
    create: { provider: event.provider, eventKey, eventType: event.eventType, workspaceId: scope?.workspaceId,
      providerMessageId: event.providerMessageId,
      // No bodies, addresses, auth headers, signatures or raw MIME in the technical audit.
      payload: { eventType: event.eventType, providerMessageId: event.providerMessageId },
    }, update: {}, select: { id: true, processedAt: true },
  });
  if (audit.processedAt) return { duplicate: true, handled: true, messages: 0 };
  try {
    const connections = event.eventType === "email.received" && event.providerMessageId ? await prisma.emailConnection.findMany({
      where: { provider: event.provider, status: "ACTIVE", address: { in: event.toAddresses },
        ...(scope ? { id: scope.connectionId, workspaceId: scope.workspaceId, AND: { address: scope.address } } : {}) },
      select: { id: true, workspaceId: true, address: true }, orderBy: { id: "asc" },
    }) : [];
    if (scope && event.eventType === "email.received" && connections.length !== 1) throw new EmailInboundPayloadError();
    const email = connections.length && event.providerMessageId ? await provider.retrieveEmail(event.providerMessageId) : null;
    // Validate both the signed envelope and the fetched email before persisting any content.
    if (email && connections.some((connection) => !email.toAddresses.includes(connection.address))) throw new EmailInboundPayloadError();
    return await prisma.$transaction(async (transaction) => {
      await transaction.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${eventKey}, 0))`;
      const current = await transaction.emailWebhookEvent.findUniqueOrThrow({ where: { id: audit.id } });
      if (current.processedAt) return { duplicate: true, handled: true, messages: 0 };
      let messages = 0;
      for (const connection of connections) {
        if (!email) continue;
        const result = await persistInboundEmail(transaction, connection, email);
        if (result && !result.duplicate) messages++;
      }
      await transaction.emailWebhookEvent.update({ where: { id: audit.id }, data: {
        workspaceId: scope?.workspaceId ?? (connections.length === 1 ? connections[0].workspaceId : null),
        processedAt: new Date(), processingError: null,
        payload: { eventType: event.eventType, providerMessageId: event.providerMessageId, connections: connections.length, messages },
      } });
      return { duplicate: false, handled: connections.length > 0, messages };
    }, { timeout: 20000 });
  } catch (error) {
    await prisma.emailWebhookEvent.updateMany({ where: { id: audit.id, processedAt: null }, data: { processingError: "EMAIL_PROCESSING_FAILED" } }).catch(() => {});
    throw error;
  }
}
