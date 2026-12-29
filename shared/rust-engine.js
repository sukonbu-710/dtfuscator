import { spawnSync } from "node:child_process";
import { chmodSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const TIMEOUT_MS = (() => {
  const v = Number(process.env.SK_RUST_ENGINE_TIMEOUT_MS);
  return Number.isFinite(v) && v > 0 ? Math.min(900_000, Math.max(1000, Math.floor(v))) : 300_000;
})();

export const RUST_ENGINE_MAX_INPUT_BYTES = (() => {
  const v = Number(process.env.SK_RUST_ENGINE_MAX_BYTES);
  return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 1536 * 1024;
})();

let state = "unverified";
let chmodTried = false;

function binaryPath() {
  return process.env.SK_RUST_ENGINE_PATH ||
    join(dirname(fileURLToPath(import.meta.url)), "..", "native", "dt-engine");
}

function envDisabled() {
  for (const name of ["SK_RUST_ENGINE", "SK_NATIVE"]) {
    const v = String(process.env[name] || "").toLowerCase();
    if (v === "off" || v === "0" || v === "false" || v === "disabled") return true;
  }
  return false;
}

export function runRustEngine(op, payload) {
  if (state === "bad" || envDisabled()) return undefined;

  if (op === "obfuscateRaw" && RUST_ENGINE_MAX_INPUT_BYTES > 0 &&
      typeof payload?.code === "string" &&
      payload.code.length > RUST_ENGINE_MAX_INPUT_BYTES) {
    return undefined;
  }
  const path = binaryPath();
  if (!existsSync(path)) {
    state = "bad";
    return undefined;
  }
  if (!chmodTried) {
    chmodTried = true;
    try { chmodSync(path, 0o755); } catch {   }
  }
  let res;
  try {
    res = spawnSync(path, [], {
      input: JSON.stringify({ op, ...payload }),
      timeout: TIMEOUT_MS,
      maxBuffer: 256 * 1024 * 1024,
      windowsHide: true,
      encoding: "utf8",
    });
  } catch {
    state = "bad";
    return undefined;
  }
  if (!res || res.error || res.status !== 0 || typeof res.stdout !== "string") {
    state = "bad";
    return undefined;
  }
  let parsed;
  try {
    parsed = JSON.parse(res.stdout);
  } catch {
    state = "bad";
    return undefined;
  }
  if (!parsed || typeof parsed !== "object" || typeof parsed.ok !== "boolean") {
    state = "bad";
    return undefined;
  }
  if (!parsed.ok) {
    const e = parsed.error || {};
    if (e.code === "LEX_ERROR" || e.code === "PARSE_ERROR" || e.code === "DIALECT_ERROR") {
      state = "ok";
      const err = new Error(e.message || "Engine error");
      err.code = e.code;
      err.details = e.details;
      throw err;
    }
    state = "bad";
    return undefined;
  }
  state = "ok";
  return parsed.result;
}

export function rustEngineState() {
  return state;
}
