import { createHmac, timingSafeEqual } from "node:crypto";
import { get as configGet } from "./config.js";
import { requireSecretMaterial } from "./secrets.js";

let cachedSecret = null;

export function gateSecret() {
  if (cachedSecret) return cachedSecret;
  const explicit = configGet("GATE_SECRET", "");
  if (explicit) {

    cachedSecret = Buffer.from(requireSecretMaterial(["GATE_SECRET"], "ゲート署名"), "utf8");
    return cachedSecret;
  }

  const session = requireSecretMaterial(["SESSION_SECRET"], "ゲート署名");
  cachedSecret = createHmac("sha256", session).update("sk-gate").digest();
  return cachedSecret;
}

export function gateTtlMs() {
  const raw = Number.parseInt(configGet("GATE_TTL_MS", "20000"), 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 20000;
}

export const PROBE_FRESH_MS = 30000;

function hmacHex(message) {
  return createHmac("sha256", gateSecret()).update(message).digest("hex");
}

function safeEqualHex(a, b) {
  if (typeof a !== "string" || typeof b !== "string") return false;
  const ba = Buffer.from(a, "utf8");
  const bb = Buffer.from(b, "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function issueGate(clientIp, credential, now = Date.now()) {
  const ts = String(now);
  const sig = hmacHex(`${clientIp}|${ts}|${credential}`);
  return `${ts}.${sig}`;
}

export function verifyGate(clientIp, credential, gate, now = Date.now()) {
  if (typeof gate !== "string") return false;
  const dot = gate.indexOf(".");
  if (dot <= 0) return false;
  const ts = gate.slice(0, dot);
  const sig = gate.slice(dot + 1);
  if (!/^\d{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const tsNum = Number(ts);
  if (!Number.isFinite(tsNum)) return false;
  if (now - tsNum > gateTtlMs() || tsNum - now > 5000) return false;
  const expected = hmacHex(`${clientIp}|${ts}|${credential}`);
  return safeEqualHex(sig, expected);
}

export function probeSignature(ts) {
  return hmacHex(`probe|${ts}`);
}

export function probeTimestampFresh(ts, now = Date.now()) {
  if (!/^\d{10,16}$/.test(String(ts))) return false;
  const t = Number(ts);
  return Number.isFinite(t) && Math.abs(now - t) <= PROBE_FRESH_MS;
}

export function workerHeaderValid(headerValue) {
  const expected = configGet("WORKER_SHARED_SECRET", "");
  if (!expected || typeof headerValue !== "string" || !headerValue) return false;
  const a = Buffer.from(headerValue, "utf8");
  const b = Buffer.from(expected, "utf8");
  return a.length === b.length && timingSafeEqual(a, b);
}

export function clientIp(req) {
  if (workerHeaderValid(req.get("x-sk-worker-secret"))) {
    const cf = req.get("cf-connecting-ip");
    if (cf) return String(cf).trim();
  }
  return req.ip || "";
}
