import { assertQaDatabase } from "./qa-database-guard.mjs";

assertQaDatabase();
console.log("QA database configuration validated (no connection attempted).");
