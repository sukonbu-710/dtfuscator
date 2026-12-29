import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

import { get as configGet } from "./config.js";
import { fnv1a32, fnv1a32Hex } from "./hash.js";
import { requireSecretMaterial } from "./secrets.js";

export const KEYSHARE_KINDS = ["oneoff-max", "oneoff-perf", "loader-perf"];
export const CHALLENGE_TTL_SEC = 120;

const CHALLENGE_MAX_FUTURE_SEC = CHALLENGE_TTL_SEC + 60;

const ID_RE = /^[a-f0-9]{24}$/;
const TOKEN_RE = /^[a-f0-9]{32}$/;
const NONCE_RE = /^[a-f0-9]{32}$/;
const SIG_RE = /^[a-f0-9]{32}$/;

export function isValidKind(kind) {
  return KEYSHARE_KINDS.includes(kind);
}

export function normalizeShareId(id) {
  const s = typeof id === "string" ? id.trim().toLowerCase() : "";
  return ID_RE.test(s) ? s : null;
}

export function normalizeShareToken(token) {
  const s = typeof token === "string" ? token.trim().toLowerCase() : "";
  return TOKEN_RE.test(s) ? s : null;
}

function masterMaterial(master) {
  if (master !== undefined && master !== null && master !== "") return master;
  return requireSecretMaterial(["SK_KEY_SECRET", "SESSION_SECRET"], "鍵シェア導出");
}

function hmac(master, message) {
  return createHmac("sha256", masterMaterial(master)).update(message, "utf8").digest();
}

function assertKindId(kind, id) {
  if (!isValidKind(kind)) throw new Error(`keyshare: invalid kind`);
  const nid = normalizeShareId(id);
  if (!nid) throw new Error(`keyshare: invalid id`);
  return nid;
}

export function deriveShareKey({ kind, id, secret } = {}, master) {
  const nid = assertKindId(kind, id);
  const sec = typeof secret === "string" ? secret : "";
  if (!sec) throw new Error(`keyshare: invalid secret`);
  return hmac(master, `dt-keyshare-v1|${kind}|${nid}|${sec}`);
}

export const MAX_SEGMENTS = 16;

export function normalizeSegment(segIndex, segCount) {
  const i = Number(segIndex);
  const n = Number(segCount);
  if (!Number.isInteger(i) || !Number.isInteger(n)) return null;
  if (n < 1 || n > MAX_SEGMENTS || i < 0 || i >= n) return null;
  return { segIndex: i, segCount: n };
}

export function deriveSegmentShareKey({ kind, id, secret, segIndex, segCount } = {}, master) {
  const nid = assertKindId(kind, id);
  const sec = typeof secret === "string" ? secret : "";
  if (!sec) throw new Error(`keyshare: invalid secret`);
  const seg = normalizeSegment(segIndex, segCount);
  if (!seg) throw new Error(`keyshare: invalid segment`);
  return hmac(master,
    `dt-keyshare-v2-seg|${kind}|${nid}|${sec}|${seg.segIndex}|${seg.segCount}`);
}

export function deriveSegmentedShareKey({ kind, id, secret, segCount } = {}, master) {
  const seg = normalizeSegment(0, segCount);
  if (!seg) throw new Error(`keyshare: invalid segment`);
  const out = Buffer.alloc(32);
  for (let i = 0; i < seg.segCount; i++) {
    const k = deriveSegmentShareKey(
      { kind, id, secret, segIndex: i, segCount: seg.segCount }, master);
    for (let j = 0; j < 32; j++) out[j] ^= k[j];
  }
  return out;
}

export function chainToken({ kind, id, segIndex, segCount, nonce } = {}, master) {
  const nid = assertKindId(kind, id);
  const seg = normalizeSegment(segIndex, segCount);
  if (!seg) throw new Error(`keyshare: invalid segment`);

  const msg = typeof nonce === "string" && nonce
    ? `dt-keyshare-next-v3|${kind}|${nid}|${seg.segIndex}|${seg.segCount}|${nonce}`
    : `dt-keyshare-next-v2|${kind}|${nid}|${seg.segIndex}|${seg.segCount}`;
  return hmac(master, msg).subarray(0, 16).toString("hex");
}

export function verifyChainToken(token, { kind, id, segIndex, segCount, prevNonce } = {}, master) {

  if (segIndex === 0) return true;
  const seg = normalizeSegment(segIndex, segCount);
  if (!seg || typeof token !== "string") return false;
  let expected;
  try {
    expected = chainToken(
      { kind, id, segIndex: seg.segIndex - 1, segCount: seg.segCount, nonce: prevNonce }, master);
  } catch {
    return false;
  }
  return safeEqualStr(token.trim().toLowerCase(), expected);
}

export function pathSegment({ kind, id } = {}, master) {
  const nid = assertKindId(kind, id);
  return hmac(master, `dt-keyshare-path-v1|${kind}|${nid}`).toString("hex").slice(0, 16);
}

export function issueChallenge({ kind, id, segIndex, segCount } = {}, opts = {}) {
  const nid = assertKindId(kind, id);
  const seg = normalizeSegment(segIndex, segCount);
  const nowSec = Number.isFinite(opts.nowSec) ? Math.floor(opts.nowSec) : Math.floor(Date.now() / 1000);
  const exp = nowSec + CHALLENGE_TTL_SEC;
  const nonce = randomBytes(16).toString("hex");
  const sig = hmac(opts.master, seg
    ? `dt-keyshare-chal-v2|${kind}|${nid}|${exp}|${nonce}|${seg.segIndex}|${seg.segCount}`
    : `dt-keyshare-chal-v1|${kind}|${nid}|${exp}|${nonce}`)
    .subarray(0, 16)
    .toString("hex");
  return `${exp}.${nonce}.${sig}`;
}

const usedNonces = new Map();

function pruneUsedNonces(nowSec) {
  for (const [nonce, exp] of usedNonces) {
    if (exp < nowSec) usedNonces.delete(nonce);
  }
}

function safeEqualStr(a, b) {
  const ba = Buffer.from(String(a), "utf8");
  const bb = Buffer.from(String(b), "utf8");
  return ba.length === bb.length && timingSafeEqual(ba, bb);
}

export function verifyChallenge(challenge, { kind, id, segIndex, segCount } = {}, opts = {}) {
  const nid = normalizeShareId(id);
  if (!isValidKind(kind) || !nid) return { ok: false, reason: "BAD_KIND_ID" };
  const parts = typeof challenge === "string" ? challenge.trim().split(".") : [];
  if (parts.length !== 3) return { ok: false, reason: "BAD_FORMAT" };
  const [expRaw, nonce, sig] = parts;
  if (!/^\d{1,12}$/.test(expRaw) || !NONCE_RE.test(nonce) || !SIG_RE.test(sig)) {
    return { ok: false, reason: "BAD_FORMAT" };
  }
  const exp = Number(expRaw);
  const nowSec = Number.isFinite(opts.nowSec) ? Math.floor(opts.nowSec) : Math.floor(Date.now() / 1000);
  if (exp < nowSec) return { ok: false, reason: "EXPIRED" };
  if (exp > nowSec + CHALLENGE_MAX_FUTURE_SEC) return { ok: false, reason: "EXP_TOO_FAR" };
  let expected;
  try {
    const seg = normalizeSegment(segIndex, segCount);
    expected = hmac(opts.master, seg
      ? `dt-keyshare-chal-v2|${kind}|${nid}|${exp}|${nonce}|${seg.segIndex}|${seg.segCount}`
      : `dt-keyshare-chal-v1|${kind}|${nid}|${exp}|${nonce}`)
      .subarray(0, 16)
      .toString("hex");
  } catch {
    return { ok: false, reason: "NO_SECRET" };
  }
  if (!safeEqualStr(sig, expected)) return { ok: false, reason: "BAD_SIG" };
  pruneUsedNonces(nowSec);
  if (usedNonces.has(nonce)) return { ok: false, reason: "REPLAY" };
  usedNonces.set(nonce, exp);
  return { ok: true, nonce, exp };
}

export function proofHex({ nonce, hwid = "", uid = "", jobId = "", segIndex, segCount } = {}) {
  const seg = normalizeSegment(segIndex, segCount);
  return seg
    ? fnv1a32Hex(`${nonce}|${hwid}|${uid}|${jobId}|${seg.segIndex}|${seg.segCount}`)
    : fnv1a32Hex(`${nonce}|${hwid}|${uid}|${jobId}`);
}

export function verifyProof(proof, ctx) {
  return typeof proof === "string" && safeEqualStr(proof.trim().toLowerCase(), proofHex(ctx));
}

export function maskPad({ nonce, hwid = "", uid = "", jobId = "", placeId = "", segIndex, segCount } = {}) {
  const seg = normalizeSegment(segIndex, segCount);
  let x = fnv1a32(seg
    ? `${nonce}|${hwid}|${uid}|${jobId}|${placeId}|${seg.segIndex}|${seg.segCount}`
    : `${nonce}|${hwid}|${uid}|${jobId}|${placeId}`);
  const pad = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) {
    x = (1103515245 * x + 12345) % 2147483648;
    pad[i] = Math.floor(x / 8388608);
  }
  return pad;
}

export function applyMask(bytes, ctx) {
  const pad = maskPad(ctx);
  const out = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) out[i] = bytes[i] ^ pad[i];
  return out;
}

export function shareCheckHex(shareHex, id, segIndex, segCount) {
  const seg = normalizeSegment(segIndex, segCount);
  const nid = normalizeShareId(id) || id;

  return seg
    ? fnv1a32Hex(`${shareHex}|${nid}|${seg.segIndex}|${seg.segCount}`) +
      fnv1a32Hex(`${seg.segCount}|${seg.segIndex}|${nid}|${shareHex}`)
    : fnv1a32Hex(`${shareHex}|${nid}`);
}

export function buildShareResponse({ kind, id, secret, nonce, hwid = "", uid = "", jobId = "", placeId = "", segIndex, segCount, bindChainNonce = true } = {}, master) {
  const seg = normalizeSegment(segIndex, segCount);
  const k2 = seg
    ? deriveSegmentShareKey({ kind, id, secret, segIndex: seg.segIndex, segCount: seg.segCount }, master)
    : deriveShareKey({ kind, id, secret }, master);
  const maskedHex = applyMask(k2,
    { nonce, hwid, uid, jobId, placeId, segIndex, segCount }).toString("hex");
  return {
    maskedHex,
    check: shareCheckHex(maskedHex, id, segIndex, segCount),
    next: seg && seg.segIndex + 1 < seg.segCount
      ? chainToken({ kind, id, segIndex: seg.segIndex, segCount: seg.segCount, nonce: bindChainNonce ? nonce : undefined }, master)
      : null,
  };
}

const DT_ENDPOINTS = [
  "https://obfuscator.jp",
  "https://sk-obfuscator-16865-9mn2i.puratya.com",
  "https://api.luarmor.fun",
];
const LUARMOR_ENDPOINTS = [
  "https://api.luarmor.fun",
  "https://obfuscator.jp",
  "https://sk-obfuscator-16865-9mn2i.puratya.com",
];

function normalizeEndpoint(raw) {
  const s = typeof raw === "string" ? raw.trim().replace(/\/+$/, "") : "";
  if (!s) return null;
  try {
    const u = new URL(s);
    if (u.protocol !== "https:" && u.protocol !== "http:") return null;
    return s;
  } catch {
    return null;
  }
}

export function endpointsList(brand, baseUrl, override, opts = {}) {
  const raw = override !== undefined ? override : configGet("KEYSHARE_ENDPOINTS", "");
  let list;
  if (typeof raw === "string" && raw.trim()) {
    list = raw.split(",").map(normalizeEndpoint).filter(Boolean);
  }
  if (!list || list.length === 0) {
    list = [...(brand === "luarmor" ? LUARMOR_ENDPOINTS : DT_ENDPOINTS)];
  }
  const base = normalizeEndpoint(baseUrl);
  if (base && !list.includes(base)) list.unshift(base);
  list = [...new Set(list)];
  const workerRaw = opts.workerEndpoint !== undefined
    ? opts.workerEndpoint
    : (override !== undefined ? "" : configGet("KEYSHARE_WORKER_ENDPOINT", ""));
  const worker = normalizeEndpoint(workerRaw);
  if (worker && (opts.kind === "oneoff-max" || opts.kind === "oneoff-perf")) {
    list = [worker, ...list.filter((ep) => ep !== worker)];
  }
  return list;
}
