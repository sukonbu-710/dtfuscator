import { spawnSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const HEADER_LEN = 12;
const SPAWN_TIMEOUT_MS = (() => {
  const v = Number(process.env.SK_RUST_LZ_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? Math.min(600_000, Math.max(100, Math.floor(v))) : 60_000;
})();

const opState = new Map();

function binaryPath() {
  return process.env.SK_RUST_LZ_PATH ||
    join(dirname(fileURLToPath(import.meta.url)), "..", "..", "native", "sk-lz");
}

function envDisabled() {
  for (const name of ["SK_RUST_LZ", "SK_NATIVE"]) {
    const v = String(process.env[name] || "").toLowerCase();
    if (v === "off" || v === "0" || v === "false" || v === "disabled") return true;
  }
  return false;
}

let chmodTried = false;

export function runNativeOp(op, params, payload, maxOutput) {
  if (opState.get(op) === "bad" || envDisabled()) return null;
  const path = binaryPath();
  if (!existsSync(path)) {
    opState.set(op, "bad");
    return null;
  }
  if (!chmodTried) {
    chmodTried = true;
    try { chmodSync(path, 0o755); } catch {  }
  }
  const req = Buffer.alloc(HEADER_LEN + params.length + payload.length);
  req.write("SKLZ", 0, "latin1");
  req[4] = 2;
  req[5] = op;
  req.writeUInt16LE(params.length, 6);
  req.writeUInt32LE(payload.length, 8);
  params.copy(req, HEADER_LEN);
  payload.copy(req, HEADER_LEN + params.length);
  let res;
  try {
    res = spawnSync(path, [], {
      input: req,
      timeout: SPAWN_TIMEOUT_MS,
      maxBuffer: maxOutput + HEADER_LEN + 4096,
      windowsHide: true,
    });
  } catch {
    opState.set(op, "bad");
    return null;
  }
  const bad = () => {
    opState.set(op, "bad");
    return null;
  };
  if (!res || res.error || res.status !== 0 || !Buffer.isBuffer(res.stdout)) return bad();
  const out = res.stdout;
  if (out.length < HEADER_LEN) return bad();
  if (out.toString("latin1", 0, 4) !== "SKLZ" || out[4] !== 2 || out[5] !== 0) return bad();
  const paramLen = out.readUInt16LE(6);
  const len = out.readUInt32LE(8);
  if (out.length !== HEADER_LEN + paramLen + len) return bad();
  if (len > maxOutput) return bad();
  return {
    params: Buffer.from(out.subarray(HEADER_LEN, HEADER_LEN + paramLen)),
    output: Buffer.from(out.subarray(HEADER_LEN + paramLen)),
  };
}

export function nativeOpVerified(op) {
  return opState.get(op) === "ok";
}

export function markNativeOp(op, ok) {
  opState.set(op, ok ? "ok" : "bad");
}

export function nativeOpState(op) {
  return opState.get(op) || "unverified";
}
