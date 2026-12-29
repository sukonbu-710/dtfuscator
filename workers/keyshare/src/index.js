const KINDS = ["oneoff-max", "oneoff-perf"];
const CHALLENGE_TTL_SEC = 120;
const CHALLENGE_MAX_FUTURE_SEC = CHALLENGE_TTL_SEC + 60;
const MAX_SEGMENTS = 16;
const RATE_LIMIT = 600;
const RATE_WINDOW_MS = 600000;
const ID_RE = /^[a-f0-9]{24}$/;
const TOKEN_RE = /^[a-f0-9]{32}$/;
const NONCE_RE = /^[a-f0-9]{32}$/;
const SIG_RE = /^[a-f0-9]{32}$/;
const SEG_RE = /^[a-f0-9]{16}$/;
const FNV_OFFSET = 2166136261;
const FNV_PRIME = 16777619;
const MOD = 4294967296;
const encoder = new TextEncoder();
const usedNonces = new Map();
const rateHits = new Map();
let cachedKey = null;
let cachedSecret = null;

function denied() {
  return new Response("--SKERROR: unavailable", {
    status: 404,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}

function okText(body) {
  return new Response(body, {
    status: 200,
    headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" },
  });
}

function isValidKind(kind) {
  return KINDS.includes(kind);
}

function normalizeShareId(id) {
  const s = typeof id === "string" ? id.trim().toLowerCase() : "";
  return ID_RE.test(s) ? s : null;
}

function normalizeShareToken(token) {
  const s = typeof token === "string" ? token.trim().toLowerCase() : "";
  return TOKEN_RE.test(s) ? s : null;
}

function normalizeSegment(segIndex, segCount) {
  if (segIndex === null || segIndex === undefined || segCount === null || segCount === undefined) return null;
  if (String(segIndex).trim() === "" || String(segCount).trim() === "") return null;
  const i = Number(segIndex);
  const n = Number(segCount);
  if (!Number.isInteger(i) || !Number.isInteger(n)) return null;
  if (n < 1 || n > MAX_SEGMENTS || i < 0 || i >= n) return null;
  return { segIndex: i, segCount: n };
}

function toHex(bytes) {
  let out = "";
  for (let i = 0; i < bytes.length; i++) out += bytes[i].toString(16).padStart(2, "0");
  return out;
}

function secretOk(secret) {
  if (typeof secret !== "string" || secret.length < 16) return false;
  const v = secret.trim();

  return !/^(.)\1{7,}$/.test(v) && !/^change[-_ ]?me/i.test(v) &&
    !/^your[-_ ]/i.test(v) && !/^example/i.test(v) &&
    !/^placeholder/i.test(v) && !/^<.*>$/.test(v);
}

async function hmac(secret, message) {
  if (!cachedKey || cachedSecret !== secret) {
    cachedSecret = secret;
    cachedKey = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
  }
  const sig = await crypto.subtle.sign("HMAC", cachedKey, encoder.encode(message));
  return new Uint8Array(sig);
}

function fnv1a32(data) {
  const buf = encoder.encode(data);
  let h = FNV_OFFSET;
  for (let i = 0; i < buf.length; i++) {
    h = (((h ^ buf[i]) >>> 0) * FNV_PRIME) % MOD;
  }
  return h;
}

function fnv1a32Hex(data) {
  return fnv1a32(data).toString(16).padStart(8, "0");
}

function safeEqualStr(a, b) {
  const sa = String(a);
  const sb = String(b);
  if (sa.length !== sb.length) return false;
  let diff = 0;
  for (let i = 0; i < sa.length; i++) diff |= sa.charCodeAt(i) ^ sb.charCodeAt(i);
  return diff === 0;
}

function rateOk(keyName) {
  const now = Date.now();
  if (rateHits.size > 10000) {
    for (const [k, e] of rateHits) {
      if (e.resetAt <= now) rateHits.delete(k);
    }
  }
  const e = rateHits.get(keyName);
  if (!e || e.resetAt <= now) {
    rateHits.set(keyName, { count: 1, resetAt: now + RATE_WINDOW_MS });
    return true;
  }
  e.count += 1;
  return e.count <= RATE_LIMIT;
}

async function pathSegment(secret, kind, id) {
  const mac = await hmac(secret, `dt-keyshare-path-v1|${kind}|${id}`);
  return toHex(mac).slice(0, 16);
}

async function issueChallenge(secret, kind, id, seg) {
  const exp = Math.floor(Date.now() / 1000) + CHALLENGE_TTL_SEC;
  const nonce = toHex(crypto.getRandomValues(new Uint8Array(16)));
  const msg = seg
    ? `dt-keyshare-chal-v2|${kind}|${id}|${exp}|${nonce}|${seg.segIndex}|${seg.segCount}`
    : `dt-keyshare-chal-v1|${kind}|${id}|${exp}|${nonce}`;
  const sig = toHex((await hmac(secret, msg)).subarray(0, 16));
  return `${exp}.${nonce}.${sig}`;
}

async function verifyChallenge(secret, challenge, kind, id, seg) {
  const parts = typeof challenge === "string" ? challenge.trim().split(".") : [];
  if (parts.length !== 3) return { ok: false };
  const [expRaw, nonce, sig] = parts;
  if (!/^\d{1,12}$/.test(expRaw) || !NONCE_RE.test(nonce) || !SIG_RE.test(sig)) return { ok: false };
  const exp = Number(expRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (exp < nowSec) return { ok: false };
  if (exp > nowSec + CHALLENGE_MAX_FUTURE_SEC) return { ok: false };
  const msg = seg
    ? `dt-keyshare-chal-v2|${kind}|${id}|${exp}|${nonce}|${seg.segIndex}|${seg.segCount}`
    : `dt-keyshare-chal-v1|${kind}|${id}|${exp}|${nonce}`;
  const expected = toHex((await hmac(secret, msg)).subarray(0, 16));
  if (!safeEqualStr(sig, expected)) return { ok: false };
  for (const [n, e] of usedNonces) {
    if (e < nowSec) usedNonces.delete(n);
  }
  if (usedNonces.has(nonce)) return { ok: false };
  usedNonces.set(nonce, exp);
  return { ok: true, nonce, exp };
}

function proofHex(nonce, hwid, uid, jobId, seg) {
  return seg
    ? fnv1a32Hex(`${nonce}|${hwid}|${uid}|${jobId}|${seg.segIndex}|${seg.segCount}`)
    : fnv1a32Hex(`${nonce}|${hwid}|${uid}|${jobId}`);
}

async function chainToken(secret, kind, id, segIndex, segCount, nonce) {
  const msg = typeof nonce === "string" && nonce
    ? `dt-keyshare-next-v3|${kind}|${id}|${segIndex}|${segCount}|${nonce}`
    : `dt-keyshare-next-v2|${kind}|${id}|${segIndex}|${segCount}`;
  return toHex((await hmac(secret, msg)).subarray(0, 16));
}

async function verifyChainToken(secret, token, kind, id, seg, prevNonce) {
  if (seg.segIndex === 0) return true;
  if (typeof token !== "string") return false;
  const expected = await chainToken(secret, kind, id, seg.segIndex - 1, seg.segCount, prevNonce);
  return safeEqualStr(token.trim().toLowerCase(), expected);
}

function maskPad(nonce, hwid, uid, jobId, placeId, seg) {
  let x = fnv1a32(seg
    ? `${nonce}|${hwid}|${uid}|${jobId}|${placeId}|${seg.segIndex}|${seg.segCount}`
    : `${nonce}|${hwid}|${uid}|${jobId}|${placeId}`);
  const pad = new Uint8Array(32);
  for (let i = 0; i < 32; i++) {
    x = (1103515245 * x + 12345) % 2147483648;
    pad[i] = Math.floor(x / 8388608);
  }
  return pad;
}

function shareCheckHex(maskedHex, id, seg) {
  return seg
    ? fnv1a32Hex(`${maskedHex}|${id}|${seg.segIndex}|${seg.segCount}`) +
      fnv1a32Hex(`${seg.segCount}|${seg.segIndex}|${id}|${maskedHex}`)
    : fnv1a32Hex(`${maskedHex}|${id}`);
}

async function handleChallenge(secret, params, ip) {
  const kind = params.get("kind") || "";
  const id = normalizeShareId(params.get("id"));
  if (!isValidKind(kind) || !id) return denied();
  const hasSeg = params.has("s") || params.has("n");
  const seg = normalizeSegment(params.get("s"), params.get("n"));
  if (hasSeg && !seg) return denied();
  if (!rateOk(`keyshare-chal-ip:${ip}`) || !rateOk(`keyshare-chal-id:${id}`)) return denied();
  const challenge = await issueChallenge(secret, kind, id, seg);
  return okText(`--SKCHAL:${challenge}`);
}

async function handleFetch(secret, params, ip, brand) {
  const kind = params.get("kind") || "";
  const id = normalizeShareId(params.get("id"));
  if (!isValidKind(kind) || !id) return denied();
  if (!rateOk(`keyshare-ip:${ip}`) || !rateOk(`keyshare-id:${id}`)) return denied();
  const q = (name) => params.get(name) || "";
  const hwid = q("hwid");
  const uid = q("uid");
  const jobId = q("jobId");
  const placeId = q("placeId");
  const hasSeg = params.has("s") || params.has("n");
  const seg = normalizeSegment(params.get("s"), params.get("n"));
  if (hasSeg && !seg) return denied();
  if (seg && seg.segIndex > 0) {
    const prevNonce = params.has("pn") && q("pn") ? q("pn") : undefined;
    if (!(await verifyChainToken(secret, q("prev"), kind, id, seg, prevNonce))) return denied();
  }
  const secretToken = normalizeShareToken(q("token"));
  if (!secretToken) return denied();
  const chal = await verifyChallenge(secret, q("chal"), kind, id, seg);
  if (!chal.ok) return denied();
  if (!safeEqualStr(q("proof").trim().toLowerCase(), proofHex(chal.nonce, hwid, uid, jobId, seg))) return denied();
  const k2 = seg
    ? await hmac(secret, `dt-keyshare-v2-seg|${kind}|${id}|${secretToken}|${seg.segIndex}|${seg.segCount}`)
    : await hmac(secret, `dt-keyshare-v1|${kind}|${id}|${secretToken}`);
  const pad = maskPad(chal.nonce, hwid, uid, jobId, placeId, seg);
  const masked = new Uint8Array(32);
  for (let i = 0; i < 32; i++) masked[i] = k2[i] ^ pad[i];
  const maskedHex = toHex(masked);
  const check = shareCheckHex(maskedHex, id, seg);
  let next = null;
  if (seg && seg.segIndex + 1 < seg.segCount) {
    next = await chainToken(secret, kind, id, seg.segIndex, seg.segCount, params.has("pn") ? chal.nonce : undefined);
  }
  const notice = brand === "luarmor"
    ? "-- Luarmor: key material for the licensed script only."
    : "-- DT // FUSCATOR: key material for the licensed script only.";
  return okText(`--SKSHARE:${maskedHex}\n--SKCHECK:${check}${next ? `\n--SKNEXT:${next}` : ""}\n${notice}`);
}

export default {
  async fetch(req, env) {
    try {
      if (req.method !== "GET") return denied();
      const secret = env && typeof env.SK_KEY_SECRET === "string" ? env.SK_KEY_SECRET : "";
      if (!secretOk(secret)) return denied();
      const ua = req.headers.get("user-agent") || "";
      if (!/roblox/i.test(ua)) return denied();
      const url = new URL(req.url);
      const ip = req.headers.get("cf-connecting-ip") || "unknown";
      const brand = env && env.BRAND === "luarmor" ? "luarmor" : "dt";
      if (url.pathname === "/api/keyshare/challenge") {
        return await handleChallenge(secret, url.searchParams, ip);
      }
      if (url.pathname === "/api/keyshare") {
        return await handleFetch(secret, url.searchParams, ip, brand);
      }
      const m = url.pathname.match(/^\/r\/([^/]+)$/);
      if (!m) return denied();
      const segPath = m[1];
      const kind = url.searchParams.get("kind") || "";
      const id = normalizeShareId(url.searchParams.get("id"));
      if (!isValidKind(kind) || !id || !SEG_RE.test(segPath)) return denied();
      const expected = await pathSegment(secret, kind, id);
      if (!safeEqualStr(segPath, expected)) return denied();
      const mode = url.searchParams.get("m");
      if (mode === "c") return await handleChallenge(secret, url.searchParams, ip);
      if (mode === "f") return await handleFetch(secret, url.searchParams, ip, brand);
      return denied();
    } catch {
      return denied();
    }
  },
};
