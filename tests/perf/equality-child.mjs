import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const sampleFile = process.argv[2];
const code = readFileSync(sampleFile, "utf8");

function installStubs() {
  const seed = createHash("sha256").update(String(process.env.SK_JOB_TEST_SEED)).digest();
  let state = seed.readUInt32LE(0) || 1;
  Math.random = () => {
    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
  Date.now = () => 1_700_000_000_000;
}

const jobs = await import(join(root, "shared", "jobs.js"));
const viaChild = await jobs.obfuscate({ code }, { skipWrap: true });

installStubs();
const obf = await import(join(root, "shared", "obfuscate.js"));
const viaLocal = obf.obfuscateRequest({ code }, { skipWrap: true });

const same = viaChild.output === viaLocal.output;
const hash = (s) => createHash("sha256").update(s).digest("hex").slice(0, 16);
console.log(JSON.stringify({
  sample: sampleFile,
  bytes: Buffer.byteLength(code, "utf8"),
  equal: same,
  childHash: hash(viaChild.output),
  localHash: hash(viaLocal.output),
  childLen: viaChild.output.length,
  localLen: viaLocal.output.length,
}));
process.exit(same ? 0 : 1);
