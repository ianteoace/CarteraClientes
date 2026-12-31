import "server-only";

/** The operator-only environment registry is never serialized or stored in the database. */
export const WHATSAPP_REGISTRY = "CRM_WHATSAPP_CONNECTIONS_JSON";
export const EMAIL_REGISTRY = "CRM_EMAIL_CONNECTIONS_JSON";

export class ConnectionRegistryError extends Error {
  constructor() {
    super("La conexión no está configurada para esta cartera.");
    this.name = "ConnectionRegistryError";
  }
}

export function registryEnabled(name: string, environment: NodeJS.ProcessEnv = process.env) {
  return Boolean(environment[name]?.trim());
}

export function readRegistry<T extends { connectionId: string; workspaceId: string }>(
  name: string,
  parse: (record: Record<string, unknown>) => T,
  environment: NodeJS.ProcessEnv = process.env,
): T[] {
  try {
    const raw: unknown = JSON.parse(environment[name] ?? "");
    if (!Array.isArray(raw)) throw new ConnectionRegistryError();
    const entries = raw.map((entry) => {
      if (!entry || typeof entry !== "object" || Array.isArray(entry)) throw new ConnectionRegistryError();
      return parse(entry as Record<string, unknown>);
    });
    if (new Set(entries.map((entry) => entry.connectionId)).size !== entries.length) throw new ConnectionRegistryError();
    return entries;
  } catch {
    // JSON errors can contain snippets of credentials; never propagate them.
    throw new ConnectionRegistryError();
  }
}

export function registryField(record: Record<string, unknown>, key: string, pattern?: RegExp) {
  const value = record[key];
  if (typeof value !== "string" || !value.trim() || value !== value.trim() || (pattern && !pattern.test(value))) {
    throw new ConnectionRegistryError();
  }
  return value;
}

export const connectionIdPattern = /^[A-Za-z0-9_-]{1,128}$/;

/** Independent tenants may never accidentally share a credential in strict mode. */
export function requireIndependentSecrets<T extends { workspaceId: string }>(entries: T[], secrets: (entry: T) => string[]) {
  const owners = new Map<string, string>();
  for (const entry of entries) for (const secret of secrets(entry)) {
    if (owners.has(secret) && owners.get(secret) !== entry.workspaceId) throw new ConnectionRegistryError();
    owners.set(secret, entry.workspaceId);
  }
}
