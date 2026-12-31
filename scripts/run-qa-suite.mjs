import { spawnSync } from "node:child_process";
import { assertQaDatabase, qaChildEnvironment } from "./qa-database-guard.mjs";

assertQaDatabase();
const env = { ...qaChildEnvironment(), INBOX_DB_QA: "1", WHATSAPP_WEBHOOK_DB_QA: "1" };
const runners = [
  "run-whatsapp-webhook-tests.mjs",
  "run-conversation-inbox-tests.mjs",
  "run-inbox-reply-tests.mjs",
  "run-case-conversation-tests.mjs",
  "run-whatsapp-image-tests.mjs",
  "run-meta-campaign-tests.mjs",
  "run-email-inbox-tests.mjs",
  "run-multiempresa-tests.mjs",
];
const failures = [];
for (const runner of runners) {
  console.log(`\n=== ${runner} ===`);
  const result = spawnSync(process.execPath, [`scripts/${runner}`], {
    cwd: process.cwd(), env, stdio: "inherit",
  });
  if (result.status !== 0 || result.error) failures.push(runner);
}
console.log(`\nQA suites: ${runners.length - failures.length}/${runners.length} passed`);
if (failures.length) {
  console.error("Failed:", failures.join(", "));
  process.exitCode = 1;
}
