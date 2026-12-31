import "server-only";

import { prisma } from "@/lib/prisma";
import { ConnectionRegistryError, connectionIdPattern, EMAIL_REGISTRY, readRegistry, requireIndependentSecrets, registryField } from "@/lib/connection-registry";

export type EmailWebhookScope = { connectionId: string; workspaceId: string; address: string };

export async function getScopedEmailWebhook(connectionId: string, environment: NodeJS.ProcessEnv = process.env) {
  if (!connectionIdPattern.test(connectionId)) throw new ConnectionRegistryError();
  const entries = readRegistry(EMAIL_REGISTRY, (entry) => ({
    connectionId: registryField(entry, "connectionId", connectionIdPattern),
    workspaceId: registryField(entry, "workspaceId", connectionIdPattern),
    address: registryField(entry, "address", /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/).toLowerCase(),
    apiKey: registryField(entry, "apiKey"),
    webhookSecret: registryField(entry, "webhookSecret"),
  }), environment);
  requireIndependentSecrets(entries, (entry) => [entry.apiKey, entry.webhookSecret]);
  const entry = entries.find((value) => value.connectionId === connectionId);
  if (!entry || new Set(entries.map((value) => value.address)).size !== entries.length) throw new ConnectionRegistryError();
  const connection = await prisma.emailConnection.findFirst({
    where: { id: connectionId, workspaceId: entry.workspaceId, provider: "RESEND", status: "ACTIVE", address: entry.address },
  });
  if (!connection) throw new ConnectionRegistryError();
  const scope: EmailWebhookScope = { connectionId, workspaceId: entry.workspaceId, address: entry.address };
  return { scope, environment: { NODE_ENV: environment.NODE_ENV, RESEND_INBOUND_API_KEY: entry.apiKey, RESEND_INBOUND_WEBHOOK_SECRET: entry.webhookSecret } };
}
