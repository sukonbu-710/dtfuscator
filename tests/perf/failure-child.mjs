import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const bigCode = readFileSync(process.argv[2], "utf8");

const jobs = await import(join(root, "shared", "jobs.js"));

const t0 = Date.now();
let failure = null;
try {
  await jobs.obfuscate({ code: bigCode }, { skipWrap: true });
} catch (err) {
  failure = { code: err.code || null, message: err.message };
}
const failureMs = Date.now() - t0;

let recovered = false;
try {
  const r = await jobs.obfuscate({ code: 'print("alive")' }, { skipWrap: true });
  recovered = typeof r.output === "string" && r.output.length > 0;
} catch {  }

console.log(JSON.stringify({ failure, failureMs, recovered }));
process.exit(failure && recovered ? 0 : 1);
