import { randomBytes } from "node:crypto";
import { fnv1a32, fnv1a32Hex } from "./hash.js";

export const STAGE2_TTL_MS = 10 * 60_000;

export const STAGE2_SESSION_MAX_MS = 6 * 60 * 60_000;

export const STAGE2_MAX_SESSIONS = 2000;

export const ATTEST_LOG_MAX = 500;

export const ATTEST_REASON_CODES = [
  "hook",
  "ver",
  "tick",
  "dt",
  "inst",
  "canary",
  "nat",
  "echo",
  "chain",
];
const CLIENT_CODE_SET = new Set(ATTEST_REASON_CODES.filter((c) => c !== "chain"));

const M = 268435456;

const sessions = new Map();
const attestLog = [];

function pruneStage2Sessions() {
  const now = Date.now();
  for (const [k, v] of sessions.entries()) {
    if (v.expiresAt <= now) sessions.delete(k);
  }
}

export function parseReasonCodes(raw) {
  if (typeof raw !== "string" || raw === "") return [];
  const out = [];
  for (const part of raw.split(",")) {
    const c = part.trim();
    if (CLIENT_CODE_SET.has(c) && !out.includes(c)) out.push(c);
    if (out.length >= 8) break;
  }
  return out;
}

function recordAttest(entry) {
  attestLog.push(entry);
  while (attestLog.length > ATTEST_LOG_MAX) attestLog.shift();
}

export function attestationLog() {
  return attestLog.slice();
}

export function computeStage2Chain(stamp, nonce, stage1Mask) {
  let v =
    (fnv1a32(String(stamp)) % M) +
    (fnv1a32(String(nonce)) % M) +
    (Math.floor(Number(stage1Mask) || 0) % M);
  v = v % M;

  v = (772109 * v + 99839573) % M;
  v = (943141 * v + 53826001) % M;
  v = (28527 * v + 190023955) % M;
  v = (542449 * v + 158955153) % M;
  v = (470721 * v + 22251399) % M;
  v = (505333 * v + 73248309) % M;
  v = (837995 * v + 232349809) % M;
  v = (636017 * v + 93260283) % M;
  v = (317931 * v + 43492595) % M;
  v = (512699 * v + 47534657) % M;
  let w = (fnv1a32(String(nonce)) + 7) % M;

  w = (1000009 * w + 228639731) % M;
  w = (108657 * w + 159828783) % M;
  return String((v + w) % M);
}

function beatStep(prevChain, nonce, beatIndex) {
  let v = (prevChain + (fnv1a32(String(nonce)) % M) + (beatIndex % M)) % M;
  v = (772109 * v + 99839573) % M;
  v = (943141 * v + 53826001) % M;
  let w = (fnv1a32(String(nonce)) + 7 + (beatIndex % M)) % M;
  w = (1000009 * w + 228639731) % M;
  return (v + w) % M;
}

export function computeBeatChain(stage2ChainStr, nonce, beatIndex) {
  let c = Math.floor(Number(stage2ChainStr) || 0) % M;
  const n = Math.floor(Number(beatIndex) || 0);
  for (let i = 1; i <= n; i++) c = beatStep(c, nonce, i);
  return String(c);
}

export function createStage2Session({ scriptId, keyId, stamp, hwid, stage1Mask }) {
  pruneStage2Sessions();
  if (sessions.size >= STAGE2_MAX_SESSIONS) {

    let oldestKey = null;
    let oldestAt = Infinity;
    for (const [k, v] of sessions.entries()) {
      if (v.createdAt < oldestAt) { oldestAt = v.createdAt; oldestKey = k; }
    }
    if (oldestKey !== null) sessions.delete(oldestKey);
  }
  const id = randomBytes(32).toString("hex");
  const nonce = randomBytes(16).toString("hex");
  const now = Date.now();
  sessions.set(id, {
    nonce,
    scriptId: String(scriptId || ""),
    keyId: String(keyId || ""),
    stamp: String(stamp || ""),
    hwid: String(hwid || ""),
    stage1Mask: Math.floor(Number(stage1Mask) || 0),
    createdAt: now,
    expiresAt: Math.min(now + STAGE2_TTL_MS, now + STAGE2_SESSION_MAX_MS),
    stage2Done: false,
    closed: false,
    lastBeat: 0,

    lastArrivedBeat: 0,
    missStreak: 0,
    missCounted: false,
    beatCounting: false,
  });
  return { id, nonce };
}

function refreshExpiry(s) {
  const now = Date.now();
  s.expiresAt = Math.min(now + STAGE2_TTL_MS, s.createdAt + STAGE2_SESSION_MAX_MS);
}

export function validateStage2Report({ id, mask, chain, hwid, proof, beat, codes }) {
  pruneStage2Sessions();
  const s = typeof id === "string" ? sessions.get(id) : undefined;
  if (!s || s.expiresAt <= Date.now()) return { outcome: "unknown", scriptId: "", keyId: "", kind: "stage2" };
  const beatNum = Math.floor(Number(beat) || 0);
  const kind = beatNum >= 1 ? "beat" : "stage2";
  const base = { scriptId: s.scriptId, keyId: s.keyId, kind };
  if (s.closed) return { outcome: "ignored", ...base };
  if (kind === "stage2" && s.stage2Done) return { outcome: "duplicate", ...base };
  if (kind === "beat" && !s.stage2Done) return { outcome: "ignored", ...base };
  if (kind === "beat" && beatNum <= s.lastBeat) return { outcome: "duplicate", ...base };
  const chainStr = String(chain || "");
  const expectedProof = fnv1a32Hex(`${id}|${s.hwid}|${chainStr}`);
  if (proof !== expectedProof || String(hwid || "") !== s.hwid) {
    return { outcome: "ignored", ...base };
  }

  let missedFailure = false;
  if (kind === "beat" && beatNum > s.lastArrivedBeat) {
    if (s.beatCounting) {
      const gap = s.lastArrivedBeat >= 1 ? beatNum - s.lastArrivedBeat - 1 : 0;
      if (gap > 0) {
        s.missStreak += gap;
        if (s.missStreak >= 3 && !s.missCounted) {
          missedFailure = true;
          s.missCounted = true;
        }
      } else {
        s.missStreak = 0;
        s.missCounted = false;
      }
    }
    s.lastArrivedBeat = beatNum;
  }
  if (missedFailure) {
    recordAttest({
      ts: Date.now(),
      kind: "missed",
      scriptId: s.scriptId,
      keyId: s.keyId,
      outcome: "missed",
      mask: -1,
      codes: [],
      beat: beatNum,
    });
  }
  const codeList = parseReasonCodes(codes);
  const maskNum = Number(mask);
  const maskOk = Number.isInteger(maskNum) && maskNum === 0;
  const stage2Chain = computeStage2Chain(s.stamp, s.nonce, s.stage1Mask);
  const expectedChain = kind === "stage2" ? stage2Chain : computeBeatChain(stage2Chain, s.nonce, beatNum);
  const chainOk = chainStr === expectedChain;
  const ok = maskOk && chainOk;
  if (!chainOk && !codeList.includes("chain")) codeList.push("chain");
  recordAttest({
    ts: Date.now(),
    kind,
    scriptId: s.scriptId,
    keyId: s.keyId,
    outcome: ok ? (kind === "stage2" ? "ok" : "beat-ok") : "fail",
    mask: Number.isInteger(maskNum) ? maskNum : -1,
    codes: codeList,
    beat: kind === "beat" ? beatNum : 0,
  });
  if (kind === "stage2") {
    s.stage2Done = true;
    if (!ok) s.closed = true;
  } else if (ok) {
    s.lastBeat = beatNum;
    s.beatCounting = true;
  }
  if (ok) refreshExpiry(s);
  return { outcome: ok ? (kind === "stage2" ? "ok" : "beat-ok") : "fail", missedFailure, ...base };
}

export function stage2SessionCount() {
  pruneStage2Sessions();
  return sessions.size;
}
