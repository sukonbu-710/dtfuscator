import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

let cachedOracle = undefined;

function sanitizeOracle(parsed) {
  if (!parsed || typeof parsed !== "object") return null;
  const out = { random: {}, errors: {} };
  if (parsed.random && typeof parsed.random === "object") {
    for (const id of ["f1", "f2", "f3", "f4"]) {
      const e = parsed.random[id];
      if (e && typeof e === "object"
        && typeof e.int === "number" && Number.isFinite(e.int)
        && typeof e.num === "number" && Number.isFinite(e.num)) {
        out.random[id] = { int: e.int, num: e.num };
      }
    }
  }
  if (parsed.errors && typeof parsed.errors === "object") {
    for (const [key, value] of Object.entries(parsed.errors)) {
      if (/^[a-z]+$/.test(key) && typeof value === "string" && /^[0-9a-f]{8}$/.test(value)) {
        out.errors[key] = value;
      }
    }
  }
  if (Object.keys(out.random).length === 0 && Object.keys(out.errors).length === 0) {
    return null;
  }
  return out;
}

function loadOracle() {
  const fromEnv = process.env.SK_ORACLE_JSON;
  if (typeof fromEnv === "string" && fromEnv.trim() !== "") {
    try {
      return sanitizeOracle(JSON.parse(fromEnv));
    } catch (err) {
      console.warn(`[SK] SK_ORACLE_JSON is not valid JSON; oracle disabled (${err.message})`);
      return null;
    }
  }
  try {
    const text = readFileSync(join(here, "..", "data", "oracle.json"), "utf8");
    return sanitizeOracle(JSON.parse(text));
  } catch {
    return null;
  }
}

export function getOracle() {
  if (cachedOracle === undefined) {
    cachedOracle = loadOracle();
    if (cachedOracle) {
      console.log(`[SK] attestation oracle loaded (random: ${Object.keys(cachedOracle.random).join(",") || "-"}; errors: ${Object.keys(cachedOracle.errors).join(",") || "-"})`);
    }
  }
  return cachedOracle;
}

export function reloadOracle() {
  cachedOracle = undefined;
  return getOracle();
}

export function validateErrorFingerprints(raw, oracle) {
  if (!oracle || !oracle.errors || Object.keys(oracle.errors).length === 0) {
    return true;
  }
  if (typeof raw !== "string" || raw === "") return false;
  const presented = new Map();
  for (const part of raw.split(",")) {
    const m = /^([a-z]+)=([0-9a-f]{8})$/.exec(part.trim());
    if (!m) return false;
    presented.set(m[1], m[2]);
  }
  for (const [key, expected] of Object.entries(oracle.errors)) {
    if (presented.get(key) !== expected) return false;
  }
  return true;
}
