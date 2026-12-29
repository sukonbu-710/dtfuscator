import { spawnSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const PROTOCOL_VERSION = 1;
const HEADER_LEN = 12;
const MIN_NATIVE_BYTES = 16384;

const SPAWN_TIMEOUT_MS = (() => {
  const v = Number(process.env.SK_RUST_LZ_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? Math.min(600_000, Math.max(100, Math.floor(v))) : 60_000;
})();

let cachedState = null;

function binaryPath() {
  return process.env.SK_RUST_LZ_PATH || join(dirname(fileURLToPath(import.meta.url)), "..", "native", "sk-lz");
}

function envDisabled() {
  const v = String(process.env.SK_RUST_LZ || "").toLowerCase();
  return v === "off" || v === "0" || v === "false" || v === "disabled";
}

function outputBound(n) {
  return n + Math.ceil(n / 128) + 16;
}

function runNative(buf) {
  const req = Buffer.alloc(HEADER_LEN + buf.length);
  req.write("SKLZ", 0, "latin1");
  req[4] = PROTOCOL_VERSION;
  req[5] = 1;
  req.writeUInt32LE(buf.length, 8);
  buf.copy(req, HEADER_LEN);
  let res;
  try {
    res = spawnSync(binaryPath(), [], {
      input: req,
      timeout: SPAWN_TIMEOUT_MS,
      maxBuffer: outputBound(buf.length) + HEADER_LEN + 1024,
      windowsHide: true,
    });
  } catch {
    return null;
  }
  if (!res || res.error || res.status !== 0 || !Buffer.isBuffer(res.stdout)) return null;
  const out = res.stdout;
  if (out.length < HEADER_LEN) return null;
  if (out.toString("latin1", 0, 4) !== "SKLZ" || out[4] !== PROTOCOL_VERSION || out[5] !== 0) return null;
  const len = out.readUInt32LE(8);
  if (len !== out.length - HEADER_LEN) return null;
  if (len > outputBound(buf.length)) return null;
  return Buffer.from(out.subarray(HEADER_LEN));
}

function lcgBytes(n, seed) {
  let s = seed >>> 0;
  const out = Buffer.alloc(n);
  for (let i = 0; i < n; i++) {
    s = (s * 1664525 + 1013904223) >>> 0;
    out[i] = s >>> 24;
  }
  return out;
}
function runsBytes() {
  const parts = [];
  for (let L = 1; L <= 300; L++) {
    parts.push(Buffer.alloc(L, 97));
    parts.push(Buffer.from([L & 0xff]));
  }
  return Buffer.concat(parts);
}
const SELF_TEST_VECTORS = [
  [Buffer.alloc(0), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"],
  [Buffer.alloc(100_000), "ff824b1fb8e0b036a6e206b8b15344287e12f71a155ca07b6483ae8eb4ec2747"],
  [lcgBytes(300_000, 0x12345678), "77d583a038e8ec1b9d5d7692e10d429783445c87bf8f80a423446029c9d68a61"],
  [Buffer.from("local function f(x) return x*31+7 end\n".repeat(3000)), "4e6b7df6ec85a4ff2e7bf79c1ced902a02bf2a2577289dd3c5ed48a461de5037"],
  [runsBytes(), "1c5ed1249871549bbbce745c239107118d7f31a77aa2a7aa70952c84f5cf9ec1"],
];

export function rustLzAvailable() {
  if (cachedState !== null) return cachedState;
  cachedState = false;
  if (envDisabled()) return cachedState;
  const path = binaryPath();
  if (!existsSync(path)) return cachedState;

  try { chmodSync(path, 0o755); } catch {  }
  for (const [input, expected] of SELF_TEST_VECTORS) {
    const out = runNative(input);
    if (!out) return cachedState;
    if (createHash("sha256").update(out).digest("hex") !== expected) return cachedState;
  }
  cachedState = true;
  return cachedState;
}

export function tryRustLzCompress(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  if (buf.length < MIN_NATIVE_BYTES) return null;
  if (!rustLzAvailable()) return null;
  const out = runNative(buf);
  if (!out) {
    cachedState = false;
    return null;
  }
  return out;
}

export function rustLzState() {
  return rustLzAvailable();
}
