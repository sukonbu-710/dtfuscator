import { createHash } from "node:crypto";

if (process.env.SK_JOB_TEST_SEED) {
  const seed = createHash("sha256").update(String(process.env.SK_JOB_TEST_SEED)).digest();
  let state = seed.readUInt32LE(0) || 1;
  Math.random = () => {

    state ^= state << 13; state >>>= 0;
    state ^= state >> 17;
    state ^= state << 5; state >>>= 0;
    return state / 4294967296;
  };
  const fixedNow = 1_700_000_000_000;
  Date.now = () => fixedNow;
}

const { computeRawOutput, finishObfuscateRequest, getGuardPlain, getGuardPackage } =
  await import("./obfuscate.js");

process.on("disconnect", () => process.exit(0));

const IDLE_MS = Math.max(10_000, Number(process.env.SK_JOB_IDLE_MS) || 15_000);
let idleTimer = setTimeout(() => process.exit(0), IDLE_MS);
idleTimer.unref();
function pokeIdleTimer() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => process.exit(0), IDLE_MS);
  idleTimer.unref();
}

function reply(msg) {
  if (typeof process.send === "function") {
    try { process.send(msg); } catch { process.exit(1); }
  }
}

process.on("message", (job) => {
  pokeIdleTimer();
  try {
    let result;
    switch (job && job.kind) {
      case "obfuscate": {
        const rawInfo = computeRawOutput(job.body || {}, job.opts || {});
        const output = finishObfuscateRequest(rawInfo, job.body || {}, job.opts || {});
        result = job.includeRaw ? { output, rawInfo } : { output };
        break;
      }
      case "raw":
        result = computeRawOutput(job.body || {}, job.opts || {});
        break;
      case "finish":
        result = finishObfuscateRequest(job.rawInfo, job.body || {}, job.opts || {});
        break;
      case "guard":
        result = getGuardPlain();
        break;
      case "guard-package":
        result = getGuardPackage();
        break;
      default: {
        const err = new Error(`unknown job kind: ${job && job.kind}`);
        err.code = "JOB_KIND";
        throw err;
      }
    }
    reply({ ok: true, result });
  } catch (err) {
    reply({
      ok: false,
      error: {
        message: err && err.message ? err.message : String(err),
        code: err && err.code ? err.code : null,
        details: err && err.details !== undefined ? err.details : null,
      },
    });
  }
  pokeIdleTimer();
});
