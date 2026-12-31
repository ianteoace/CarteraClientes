import assert from "node:assert/strict";
import { test } from "node:test";
import { assertQaDatabase, qaChildEnvironment } from "../scripts/qa-database-guard.mjs";

const local = {
  CRM_QA_DB_HOST: "127.0.0.1",
  CRM_QA_DB_NAME: "crm_qa",
  DATABASE_URL: "postgresql://qa:fake@127.0.0.1:5432/crm_qa",
  DATABASE_URL_UNPOOLED: "postgresql://qa:fake@127.0.0.1:5432/crm_qa",
};
const remote = {
  CRM_QA_DB_HOST: "qa.example.invalid", CRM_QA_DB_NAME: "isolated",
  DATABASE_URL: "postgresql://qa:fake@qa.example.invalid/isolated",
  DATABASE_URL_UNPOOLED: "postgresql://qa:fake@qa.example.invalid/isolated",
};

test("accepts explicit disposable local database", () => {
  assert.doesNotThrow(() => assertQaDatabase(local));
  assert.doesNotThrow(() => assertQaDatabase({ ...local, CI: "true" }));
});
test("requires explicit host and database (without exposing credentials)", () => {
  assert.throws(() => assertQaDatabase({ ...local, CRM_QA_DB_HOST: "" }), /CRM_QA_DB_HOST/);
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL: "secret-not-url" }), error => !error.message.includes("secret-not-url"));
});
test("rejects mismatched hosts, database, port and protocols", () => {
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL_UNPOOLED: remote.DATABASE_URL }));
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL: local.DATABASE_URL.replace("crm_qa", "production") }));
  assert.throws(() => assertQaDatabase({ ...local, CRM_QA_DB_NAME: "production" }));
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL: local.DATABASE_URL.replace("5432", "5433") }));
  assert.throws(() => assertQaDatabase({ ...local, CRM_QA_DB_PORT: "99999" }));
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL: local.DATABASE_URL.replace("postgresql:", "https:") }));
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL: local.DATABASE_URL + "?host=production" }));
  assert.throws(() => assertQaDatabase({ ...local, DATABASE_URL: local.DATABASE_URL + "?dbname=production" }));
});
test("requires explicit opt-in for remote and never permits remote in CI", () => {
  assert.throws(() => assertQaDatabase(remote));
  assert.doesNotThrow(() => assertQaDatabase({ ...remote, CRM_QA_ALLOW_REMOTE: "1" }));
  assert.throws(() => assertQaDatabase({ ...remote, CRM_QA_ALLOW_REMOTE: "1", CI: "true" }));
  assert.throws(() => assertQaDatabase({ ...remote, CRM_QA_ALLOW_REMOTE: "1", GITHUB_ACTIONS: "true" }));
});
test("removes live provider secrets from test child", () => {
  const env = { ...local, MESSAGE_PROVIDER: "meta", WHATSAPP_ACCESS_TOKEN: "secret", RESEND_API_KEY: "secret", CRM_WHATSAPP_CONNECTIONS_JSON: "secret registry", CRM_EMAIL_CONNECTIONS_JSON: "secret registry", VERCEL_OIDC_TOKEN: "secret" };
  const child = qaChildEnvironment(env);
  assert.equal(child.MESSAGE_PROVIDER, "mock");
  assert.equal(child.WHATSAPP_ACCESS_TOKEN, undefined);
  assert.equal(child.RESEND_API_KEY, undefined);
  assert.equal(child.CRM_WHATSAPP_CONNECTIONS_JSON, undefined);
  assert.equal(child.CRM_EMAIL_CONNECTIONS_JSON, undefined);
  assert.equal(child.VERCEL_OIDC_TOKEN, undefined);
  assert.equal(child.DATABASE_URL, local.DATABASE_URL);
  assert.equal(env.MESSAGE_PROVIDER, "meta");
});
