import "server-only";

import { prisma } from "@/lib/prisma";
import { ConnectionRegistryError, connectionIdPattern, readRegistry, requireIndependentSecrets, registryEnabled, registryField, WHATSAPP_REGISTRY } from "@/lib/connection-registry";
import { getWhatsAppConfiguration, type WhatsAppConfiguration } from "@/lib/whatsapp/config";

type Connection = { id: string; workspaceId: string; phoneNumberId: string; wabaId: string; status: string };
export type WhatsAppWebhookScope = { connectionId: string; workspaceId: string; phoneNumberId: string; wabaId: string };

function registry(environment: NodeJS.ProcessEnv) {
  const entries = readRegistry(WHATSAPP_REGISTRY, (entry) => ({
    connectionId: registryField(entry, "connectionId", connectionIdPattern),
    workspaceId: registryField(entry, "workspaceId", connectionIdPattern),
    phoneNumberId: registryField(entry, "phoneNumberId", /^\d+$/),
    wabaId: registryField(entry, "wabaId", /^\d+$/),
    apiVersion: registryField(entry, "apiVersion", /^v\d{1,3}\.\d{1,2}$/),
    accessToken: registryField(entry, "accessToken"),
    verifyToken: registryField(entry, "verifyToken"),
    appSecret: registryField(entry, "appSecret"),
  }), environment);
  requireIndependentSecrets(entries, (entry) => [entry.accessToken, entry.appSecret, entry.verifyToken]);
  const wabas = new Map<string, string>();
  const phones = new Set<string>();
  for (const entry of entries) {
    if (phones.has(entry.phoneNumberId) || (wabas.has(entry.wabaId) && wabas.get(entry.wabaId) !== entry.workspaceId)) {
      throw new ConnectionRegistryError();
    }
    phones.add(entry.phoneNumberId);
    wabas.set(entry.wabaId, entry.workspaceId);
  }
  return entries;
}

function exactEntry(connection: Connection, environment: NodeJS.ProcessEnv) {
  const entry = registry(environment).find((value) => value.connectionId === connection.id);
  if (connection.status !== "ACTIVE" || !entry || entry.workspaceId !== connection.workspaceId ||
      entry.phoneNumberId !== connection.phoneNumberId || entry.wabaId !== connection.wabaId) throw new ConnectionRegistryError();
  return entry;
}

export function resolveWhatsAppConnection(connection: Connection, environment: NodeJS.ProcessEnv = process.env): WhatsAppConfiguration {
  if (connection.status !== "ACTIVE") throw new ConnectionRegistryError();
  if (registryEnabled(WHATSAPP_REGISTRY, environment)) {
    const { accessToken, phoneNumberId, wabaId, apiVersion } = exactEntry(connection, environment);
    return { accessToken, phoneNumberId, wabaId, apiVersion };
  }
  // Legacy mode only: even the single global token must match this exact active connection.
  const config = getWhatsAppConfiguration(environment);
  if (config.phoneNumberId !== connection.phoneNumberId || config.wabaId !== connection.wabaId) throw new ConnectionRegistryError();
  return config;
}

export async function getScopedWhatsAppWebhook(connectionId: string, environment: NodeJS.ProcessEnv = process.env) {
  if (!connectionIdPattern.test(connectionId)) throw new ConnectionRegistryError();
  const entry = registry(environment).find((value) => value.connectionId === connectionId);
  if (!entry) throw new ConnectionRegistryError();
  const connection = await prisma.whatsAppConnection.findFirst({
    where: { id: connectionId, workspaceId: entry.workspaceId, status: "ACTIVE", phoneNumberId: entry.phoneNumberId, wabaId: entry.wabaId },
  });
  if (!connection) throw new ConnectionRegistryError();
  const scope: WhatsAppWebhookScope = { connectionId, workspaceId: entry.workspaceId, phoneNumberId: entry.phoneNumberId, wabaId: entry.wabaId };
  return { scope, verifyToken: entry.verifyToken, appSecret: entry.appSecret };
}

export async function getConfiguredWhatsAppConnections(workspaceId: string, environment: NodeJS.ProcessEnv = process.env) {
  const connections = await prisma.whatsAppConnection.findMany({
    where: { workspaceId, status: "ACTIVE" }, orderBy: { id: "asc" },
    select: { id: true, workspaceId: true, phoneNumberId: true, wabaId: true, status: true },
  });
  return connections.flatMap((connection) => {
    try { return [{ connection, configuration: resolveWhatsAppConnection(connection, environment) }]; }
    catch { return []; }
  });
}
