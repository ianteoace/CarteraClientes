// Fail closed before a database-backed test creates or deletes fixtures.
const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "[::1]"]);

export function assertQaDatabase(env = process.env) {
  const host = env.CRM_QA_DB_HOST?.trim().toLowerCase();
  const database = env.CRM_QA_DB_NAME?.trim();
  const port = env.CRM_QA_DB_PORT?.trim() || "5432";
  if (!host || !database || !/^\d+$/.test(port) || Number(port) < 1 || Number(port) > 65535) {
    throw new Error("Set CRM_QA_DB_HOST, CRM_QA_DB_NAME and (if needed) CRM_QA_DB_PORT to the isolated QA database.");
  }
  const local = LOOPBACK_HOSTS.has(host);
  if (local && database !== "crm_qa") {
    throw new Error("Local database tests require a separate database named crm_qa.");
  }
  if (!local && (env.CI === "true" || env.GITHUB_ACTIONS === "true" || env.CRM_QA_ALLOW_REMOTE !== "1")) {
    throw new Error("Remote QA databases require explicit local opt-in (CRM_QA_ALLOW_REMOTE=1); CI is loopback-only.");
  }
  for (const key of ["DATABASE_URL", "DATABASE_URL_UNPOOLED"]) {
    let url;
    try { url = new URL(env[key] ?? ""); } catch {
      throw new Error(`${key} must be set to a valid PostgreSQL QA URL.`);
    }
    if (!["postgresql:", "postgres:"].includes(url.protocol) ||
        url.hostname.toLowerCase() !== host || (url.port || "5432") !== port) {
      throw new Error(`${key} does not match the explicitly declared QA host and port.`);
    }
    let actualDatabase;
    try { actualDatabase = decodeURIComponent(url.pathname.slice(1)); } catch {
      throw new Error(`${key} contains an invalid database name.`);
    }
    if (actualDatabase !== database || url.hash ||
        [...url.searchParams.keys()].some((key) => /^(host|hostaddr|port|dbname|database|service)$/i.test(key))) {
      throw new Error(`${key} does not match the explicitly declared QA database or contains a connection override.`);
    }
  }
}

// Test children never need live provider credentials: fixtures inject fake values/clients.
export function qaChildEnvironment(env = process.env) {
  const child = { ...env, MESSAGE_PROVIDER: "mock" };
  for (const key of [
    "WHATSAPP_ACCESS_TOKEN", "WHATSAPP_PHONE_NUMBER_ID", "WHATSAPP_WABA_ID", "WHATSAPP_API_VERSION",
    "WHATSAPP_WEBHOOK_VERIFY_TOKEN", "META_APP_SECRET", "WHATSAPP_TEST_RECIPIENT",
    "CRM_WHATSAPP_CONNECTIONS_JSON", "CRM_EMAIL_CONNECTIONS_JSON",
    "RESEND_API_KEY", "RESEND_INBOUND_API_KEY", "RESEND_INBOUND_WEBHOOK_SECRET",
    "BLOB_READ_WRITE_TOKEN", "BLOB_STORE_ID", "VERCEL_OIDC_TOKEN", "NEON_API_KEY",
  ]) delete child[key];
  return child;
}
