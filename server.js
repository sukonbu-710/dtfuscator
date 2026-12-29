import express from "express";
import { createHmac, createPublicKey, createSign, randomBytes, timingSafeEqual, verify as cryptoVerify } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { gzipSync } from "node:zlib";
import { createHash } from "node:crypto";

import { validateCode } from "./shared/obfuscate.js";
import { SAMPLE_CODE } from "./shared/sample.js";
import { obfuscate as obfuscateJob, guardPlain as guardPlainJob, guardPackage as guardPackageJob } from "./shared/jobs.js";
import {
  createKeys,
  createKeysAuthorized,
  createLoaderScript,
  deleteScript,
  findRedeemedKeyRecord,
  findScript,
  findScriptBySecret,
  getRawKeyForRedeemedUser,
  getScript,
  hwidResetCooldownHours,
  isUsable,
  listAllScripts,
  listByOwner,
  listRedeemedBy,
  newSecret,
  normalizeIdentity,
  isKeyDeliveryLocked,
  noteAttestationFailure,
  noteDeliveryFailure,
  peekKeyByRawKey,
  peekKeyInScript,
  redeemKey,
  refreshScriptPayload,
  resetHwidByOwner,
  resetHwidForUser,
  revokeKey,
  sanitizeKey,
  sanitizeScript,
  updateLoaderScript,
  clearScriptSource,
  validateKeylessRawAccess,
  validateRawAccess,
  validateRawAccessByKey,
  ensureStoreInit,
  readAllRecordsFromFiles,
  recordDeliveryFingerprint,
  findFingerprint,
} from "./shared/store.js";
import { dbActive, dbMode, migrateLocal } from "./shared/db.js";
import { getGuildConfig, setPanelRole, setRoleRules, readAllGuildFromFiles } from "./shared/guildConfig.js";
import {
  accountPasswordChangedAt,
  authenticateApiKey,
  canSendEmailMail,
  consumeVerificationToken,
  createApiKey,
  createEmailToken,
  emailResetTtlMinutes,
  emailVerifyTtlHours,
  ensureAccountForDiscordId,
  ensureLegacyEmailGrace,
  findAccountByEmail,
  hasOAuthIdentity,
  incrementObfuscateCount,
  listApiKeys,
  loginEmailAccount,
  peekEmailToken,
  recordEmailMailAttempt,
  registerEmailAccount,
  resetPasswordWithToken,
  resolveAccountForSessionUser,
  revokeApiKey,
  sessionUserFor,
  upsertOAuthAccount,
} from "./shared/accounts.js";
import { buildPasswordResetEmail, buildVerificationEmail, peekSender, sendMail } from "./shared/mailer.js";
import {
  addPermit as addLuarmorPermit,
  addServerWhitelistRole,
  addServerWhitelistUser,
  findPanelByScript as findLuarmorPanelByScript,
  getPanel as getLuarmorPanel,
  getServerWhitelist,
  getWhitelistRoleGrant,
  listPermits as listLuarmorPermits,
  matchScriptWhitelistRole,
  readLuarmorStateFromFiles,
  removePermit as removeLuarmorPermit,
  removeServerWhitelistRole,
  removeServerWhitelistUser,
  removeWhitelistRoleGrant,
  savePanel as saveLuarmorPanel,
  setWhitelistRoleGrant,
} from "./shared/luarmorState.js";
import {
  addScriptWhitelist,
  addScriptWhitelistRole,
  listScriptWhitelistEntries,
  removeScriptWhitelist,
  removeScriptWhitelistRole,
  resolveScriptWhitelistSnippet,
} from "./shared/scriptWhitelist.js";
import { buildPerformanceLoader, generateBootstrapLoader, generateKeylessLoaderCode, generateLoaderCode, loaderFileName, renderLoaderPage } from "./shared/loader.js";
import { fnv1a32, fnv1a32Hex } from "./shared/hash.js";
import { verifyRobloxUser } from "./shared/robloxUsers.js";
import { encryptForDelivery } from "./shared/wrap.js";
import { fetchFileKey, listFileKeysByOwner, revokeFileKey } from "./shared/filekeys.js";
import {
  buildShareResponse,
  isValidKind,
  issueChallenge,
  normalizeShareId,
  normalizeShareToken,
  pathSegment,
  verifyChainToken,
  normalizeSegment,
  verifyChallenge,
  verifyProof,
} from "./shared/keyshare.js";
import { recordObfuscation, getTodayUsage } from "./shared/usageStats.js";
import { validateGeoAttest } from "./shared/geoattest.js";
import { getOracle, validateErrorFingerprints } from "./shared/oracle.js";
import { createStage2Session, validateStage2Report } from "./shared/stage2.js";
import { issueGate, verifyGate, probeSignature, probeTimestampFresh, clientIp } from "./shared/gate.js";
import { attachWsTunnel } from "./shared/wstunnel.js";
import { newChaChaMaterial } from "./shared/chacha.js";
import { encryptGuard, guardTicketLines } from "./shared/guard.js";
import { payloadStamp } from "./shared/stamp.js";
import { get as configGet, getBool, getNumber } from "./shared/config.js";
import { assertStrongSecrets } from "./shared/secrets.js";
import { SERVICE_MODE, IS_LUARMOR_MODE, IS_BOTH_MODE, PRODUCT_NAME, NOT_FOUND_TEXT, HWID_REQUIRED_TEXT, DISPLAY_BASE_URL, brandForHost, normalizeBrand, productNameFor, notFoundTextFor, hwidRequiredTextFor } from "./shared/mode.js";
import { MAX_SOURCE_BYTES, GUEST_RATE_LIMIT, codeTooLargeMessage, formatSourceLimit } from "./shared/limits.js";
import { deliveryFingerprintId, extractFingerprintId, fingerprintPad, normalizeContextPlaceId, transformPackageForDelivery } from "./shared/reversal.js";
import { verifyTurnstileToken, TURNSTILE_VERIFY_URL } from "./shared/turnstile.js";
import { MAINTENANCE_MODE, MAINTENANCE_MESSAGE_EN, MAINTENANCE_MESSAGE_JA, isMaintenanceOwnerId, isMaintenanceOwnerUser } from "./shared/maintenance.js";
import { isDeliverablePayload, isVmPackage } from "./shared/vm-package.js";

const here = dirname(fileURLToPath(import.meta.url));
const envPath = join(here, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const PORT = getNumber("PORT", 3000);

const HOST = configGet("HOST", "0.0.0.0") || "0.0.0.0";
const BASE_URL = (configGet("BASE_URL", "") || `http://localhost:${PORT}`).replace(/\/+$/, "");
const SESSION_SECRET = configGet("SESSION_SECRET", "");
const SK_KEY_SECRET = configGet("SK_KEY_SECRET", "");
const DISCORD_CLIENT_ID = configGet("DISCORD_CLIENT_ID", "");
const DISCORD_CLIENT_SECRET = configGet("DISCORD_CLIENT_SECRET", "");

const DISCORD_REDIRECT_URI =
  configGet("DISCORD_REDIRECT_URI", "") || `${DISPLAY_BASE_URL || BASE_URL}/auth/discord/callback`;
const BOT_API_TOKEN = configGet("BOT_API_TOKEN", "");
const ALLOW_DEMO_LOGIN = getBool("ALLOW_DEMO_LOGIN", false);
const DISCORD_CONFIGURED = Boolean(DISCORD_CLIENT_ID && DISCORD_CLIENT_SECRET);

const AUTH_BASE = DISPLAY_BASE_URL || BASE_URL;
const GOOGLE_CLIENT_ID = configGet("GOOGLE_CLIENT_ID", "");
const GOOGLE_CLIENT_SECRET = configGet("GOOGLE_CLIENT_SECRET", "");
const GOOGLE_REDIRECT_URI = configGet("GOOGLE_REDIRECT_URI", "") || `${AUTH_BASE}/auth/google/callback`;
const GITHUB_CLIENT_ID = configGet("GITHUB_CLIENT_ID", "");
const GITHUB_CLIENT_SECRET = configGet("GITHUB_CLIENT_SECRET", "");
const GITHUB_REDIRECT_URI = configGet("GITHUB_REDIRECT_URI", "") || `${AUTH_BASE}/auth/github/callback`;

const APPLE_CLIENT_ID = configGet("APPLE_CLIENT_ID", "");
const APPLE_TEAM_ID = configGet("APPLE_TEAM_ID", "");
const APPLE_KEY_ID = configGet("APPLE_KEY_ID", "");
const APPLE_PRIVATE_KEY = configGet("APPLE_PRIVATE_KEY", "").replace(/\\n/g, "\n");
const APPLE_REDIRECT_URI = configGet("APPLE_REDIRECT_URI", "") || `${AUTH_BASE}/auth/apple/callback`;
const AUTH_PROVIDERS = {
  discord: DISCORD_CONFIGURED,
  email: true,
  google: Boolean(GOOGLE_CLIENT_ID && GOOGLE_CLIENT_SECRET),
  github: Boolean(GITHUB_CLIENT_ID && GITHUB_CLIENT_SECRET),
  apple: Boolean(APPLE_CLIENT_ID && APPLE_TEAM_ID && APPLE_KEY_ID && APPLE_PRIVATE_KEY),
};

const TURNSTILE_SITE_KEY = configGet("TURNSTILE_SITE_KEY", "");
const TURNSTILE_SECRET_KEY = configGet("TURNSTILE_SECRET_KEY", "");
const TURNSTILE_CONFIGURED = Boolean(TURNSTILE_SITE_KEY && TURNSTILE_SECRET_KEY);
const TURNSTILE_SITEVERIFY_URL = configGet("TURNSTILE_SITEVERIFY_URL", "") || TURNSTILE_VERIFY_URL;
if (Boolean(TURNSTILE_SITE_KEY) !== Boolean(TURNSTILE_SECRET_KEY)) {
  console.warn("[SK] Turnstile キーが片方だけ設定されています。両方設定されるまで無効として扱います。");
}
const API_RATE_LIMIT_MAX = getNumber("API_RATE_LIMIT_MAX", 60);

const MAX_CODE_BYTES = MAX_SOURCE_BYTES;
const RATE_LIMIT_MAX = getNumber("RATE_LIMIT_MAX", 20);
const RATE_LIMIT_WINDOW_MS = getNumber("RATE_LIMIT_WINDOW_MS", 10 * 60 * 1000);

assertStrongSecrets();
if (!DISCORD_CONFIGURED) {
  console.warn("[SK] DISCORD_CLIENT_ID / DISCORD_CLIENT_SECRET が未設定です。サイトにセットアップ案内を表示します。");
}
if (!BOT_API_TOKEN) {
  console.warn("[SK] BOT_API_TOKEN が未設定です。Bot API（/api/bot/*）は無効（503）になります。");
}

const SESSION_COOKIE = "sk_session";

const COOKIE_SECURE_SUFFIX =
  AUTH_BASE.startsWith("https://") || BASE_URL.startsWith("https://") ? "; Secure" : "";
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;

function sign(value) {
  return createHmac("sha256", SESSION_SECRET).update(value).digest("hex");
}

function parseCookies(req) {
  const out = {};
  const header = req.headers.cookie || "";
  for (const part of header.split(";")) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const rawValue = part.slice(idx + 1).trim();
    try {
      out[part.slice(0, idx).trim()] = decodeURIComponent(rawValue);
    } catch {

      out[part.slice(0, idx).trim()] = rawValue;
    }
  }
  return out;
}

function sessionCookieHeader(user, exp, iat = Date.now()) {
  const payload = Buffer.from(JSON.stringify({ u: user, exp, iat }), "utf8").toString("base64url");
  const value = `${payload}.${sign(payload)}`;
  return `${SESSION_COOKIE}=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`;
}

const passwordChangedCache = new Map();
function passwordChangedAfterSession(accountId, iat) {
  const now = Date.now();
  let entry = passwordChangedCache.get(accountId);
  if (!entry || now - entry.at > 5000) {
    entry = { at: now, changedAt: accountPasswordChangedAt(accountId) };
    passwordChangedCache.set(accountId, entry);
  }
  if (!entry.changedAt) return false;
  return !iat || iat < Date.parse(entry.changedAt);
}

function getSessionUser(req, res = null) {
  const raw = parseCookies(req)[SESSION_COOKIE];
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot === -1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const expected = sign(payload);
  const a = Buffer.from(sig);
  const b = Buffer.from(expected);
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data || typeof data.exp !== "number" || !data.u) return null;
  if (Date.now() > data.exp) return null;

  if (data.u.accountId && passwordChangedAfterSession(data.u.accountId, data.iat)) return null;

  if (res && data.exp - Date.now() < SESSION_TTL_MS / 2) {
    try {
      res.setHeader("Set-Cookie", sessionCookieHeader(data.u, Date.now() + SESSION_TTL_MS, data.iat));
    } catch {   }
  }
  return data.u;
}

function createSession(res, user) {
  res.setHeader("Set-Cookie", sessionCookieHeader(user, Date.now() + SESSION_TTL_MS));
}

function destroySession(req, res) {
  void req;
  res.setHeader("Set-Cookie", `${SESSION_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=0`);
}

function requireAuth(req, res, next) {
  const user = getSessionUser(req, res);
  if (!user) return res.status(401).json({ error: "ログインが必要です" });
  req.user = user;
  next();
}

function optionalAuth(req, res, next) {
  req.user = getSessionUser(req, res);
  next();
}

const LUARMOR_PANEL_DISCORD_ID = "0000000000000000000";

function luarmorPanelUser(req, res = null) {
  if (req.brand === "luarmor") return null;
  const user = getSessionUser(req, res);
  if (!user) return null;
  const account = resolveAccountForSessionUser(user);
  const discordId = account
    ? account.discordId
    : user.discordId || (/^\d+$/.test(String(user.id || "")) ? String(user.id) : null);
  if (String(discordId || "") === LUARMOR_PANEL_DISCORD_ID) return user;
  const adminQuery = String(req.query?.login || "") === "admin";
  const adminCookie = parseCookies(req)["dt_luarmor_admin"] === "1";
  if ((adminQuery || adminCookie) && isMaintenanceOwnerId(discordId)) return user;
  return null;
}
function isSiteOwnerRequest(req, res = null) {
  const user = getSessionUser(req, res);
  if (!user) return false;
  const account = resolveAccountForSessionUser(user);
  const discordId = account
    ? account.discordId
    : user.discordId || (/^\d+$/.test(String(user.id || "")) ? String(user.id) : null);
  return isMaintenanceOwnerId(discordId);
}

function luarmorPanelNotFound(req, res) {
  if (String(req.path || "").startsWith("/api/")) {
    return res.status(404).json({ error: "not found" });
  }
  return res.status(404).type("text/plain").send("Not found");
}

function requireLuarmorPanel(req, res, next) {
  const user = luarmorPanelUser(req, res);
  if (!user) return luarmorPanelNotFound(req, res);
  if (req.method !== "GET" && req.method !== "HEAD" && req.headers["x-luarmor-panel"] !== "1") {
    return luarmorPanelNotFound(req, res);
  }
  req.user = user;
  next();
}

const rateBuckets = new Map();

setInterval(() => {
  const now = Date.now();
  for (const [k, arr] of rateBuckets) {
    const kept = arr.filter((t) => now - t < RATE_LIMIT_WINDOW_MS);
    if (kept.length) rateBuckets.set(k, kept); else rateBuckets.delete(k);
  }
  for (const [k, v] of passwordChangedCache) if (now - v.at > 60_000) passwordChangedCache.delete(k);
  for (const [k, v] of loaderTickets) if (v.expiresAt <= now) loaderTickets.delete(k);
  for (const [k, v] of filekeyHits) if (v.resetAt <= now) filekeyHits.delete(k);
}, 5 * 60_000).unref();

function consumeRateLimit(bucketKey, max = RATE_LIMIT_MAX, windowMs = RATE_LIMIT_WINDOW_MS) {
  const key = String(bucketKey || "unknown");
  const now = Date.now();
  const arr = (rateBuckets.get(key) || []).filter((t) => now - t < windowMs);
  if (arr.length >= max) {
    rateBuckets.set(key, arr);
    return false;
  }
  arr.push(now);
  rateBuckets.set(key, arr);
  return true;
}
function rateLimitError(res) {
  return res.status(429).json({
    error: `レート制限に達しました（${Math.round(RATE_LIMIT_WINDOW_MS / 60000)}分間に${RATE_LIMIT_MAX}回まで）`,
    code: "RATE_LIMITED",
  });
}
function guestRateLimitError(res) {
  return res.status(429).json({
    error: `ゲスト利用のレート制限に達しました（${Math.round(RATE_LIMIT_WINDOW_MS / 60000)}分間に${GUEST_RATE_LIMIT}回まで）。ログインすると上限が上がります`,
    code: "RATE_LIMITED",
    guest: true,
  });
}
function rateLimit(req, res, next) {
  if (!consumeRateLimit(req.user?.id || req.ip)) return rateLimitError(res);
  next();
}

function authMutationRateLimit(req, res, next) {
  if (!consumeRateLimit(`auth-mutation:${req.user?.id || req.ip}`, 120)) return rateLimitError(res);
  next();
}
function redeemRateLimit(req, res, next) {
  if (!consumeRateLimit(`redeem:${req.user?.id || req.ip}`, 20) ||
      !consumeRateLimit(`redeem-ip:${req.ip}`, 60)) return rateLimitError(res);
  next();
}

function obfuscateRateLimit(req, res, next) {
  if (req.user) {

    const account = resolveAccountForSessionUser(req.user);
    if (account?.emailVerification?.blocked) {
      if (!consumeRateLimit(`guest:${req.ip}`, GUEST_RATE_LIMIT)) return guestRateLimitError(res);
      return next();
    }
    if (!consumeRateLimit(req.user.id)) return rateLimitError(res);
    return next();
  }
  if (!consumeRateLimit(`guest:${req.ip}`, GUEST_RATE_LIMIT)) return guestRateLimitError(res);
  next();
}

function checkCodeSize(code) {
  return typeof code === "string" && Buffer.byteLength(code, "utf8") <= MAX_CODE_BYTES;
}

function currentPayloadStamp() {
  return payloadStamp();
}

function sendPayload(res, record, material = null, opts = {}) {

  const fingerprintId = deliveryFingerprintId({
    scriptId: record.scriptId,
    keyId: opts.keyId || null,
    version: record.version || 1,
    payloadStamp: record.payloadStamp || "",
  });
  let generation = 0;
  try {
    const recorded = recordDeliveryFingerprint(record.scriptId, {
      id: fingerprintId,
      keyId: opts.keyId || null,
      userId: opts.userId || null,
    });
    if (recorded) generation = recorded.generation;
  } catch {   }
  const fpPad = fingerprintPad(fingerprintId, generation);
  const canDeliverPad = opts.vmDelta !== undefined || material == null || typeof opts.chal === "string";
  const deliveredPayload = transformPackageForDelivery(record.payload, {
    fingerprintId,
    pad: canDeliverPad ? fpPad : 0,
    contextBound: !!record.contextPlaceId,
  });

  const enc = encryptForDelivery(deliveredPayload, material, Buffer.from(`dtfuscator-delivery-v2|${record.token}`, "utf8"), { rawBody: opts.v2 === true });
  const keyLine = opts.shareHex ? `--SKSHARE:${opts.shareHex}` : `--SKKEY:${enc.keyHex}`;

  let stage2Line = "";
  if (opts.stage2) {
    const s2 = createStage2Session(opts.stage2);
    stage2Line = `\n--SKSTAGE2:${s2.id}:${s2.nonce}`;
  }

  let vmdLine = "";
  const effectivePad = ((Number.isInteger(record.payloadPad) ? record.payloadPad : 0) ^ (canDeliverPad ? fpPad : 0)) >>> 0;
  const vmdValue = opts.vmDelta !== undefined
    ? (opts.vmDelta ^ (canDeliverPad ? fpPad : 0)) >>> 0
    : material == null
      ? effectivePad
      : typeof opts.chal === "string"
        ? (effectivePad ^ fnv1a32(opts.chal)) >>> 0
        : undefined;
  if (vmdValue !== undefined) vmdLine = `\n--SKVMD:${vmdValue >>> 0}`;
  return res
    .type("text/plain")
    .send(
      `--SKTOKEN:${record.token}\n--SKTAG:${enc.tagHex}\n${keyLine}\n--SKNONCE:${enc.nonceHex}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}${stage2Line}${vmdLine}\n${enc.body}`,
    );
}

function forceAntiAi(body) {
  return { ...(body && typeof body === "object" ? body : {}), antiAi: true };
}

async function buildPayload(body, brand, opts = {}) {

  let payloadPad = randomBytes(4).readUInt32BE(0);
  if (payloadPad === 0) payloadPad = 1;

  const result = await obfuscateJob(forceAntiAi(body), { skipWrap: true, vmDeltaPad: payloadPad, package: true, brand, keyShareId: opts.keyShareId || undefined });
  const token = newSecret(16);

  if (result.preset === "performance") {
    return { result, token, payload: result.output, stamp: currentPayloadStamp(), payloadPad: null, keyShareId: result.keyShareId || null };
  }
  return { result, token, payload: result.output + token, stamp: currentPayloadStamp(), payloadPad, keyShareId: null };
}

async function ensureFreshPayload(record) {
  if (!record) return record;
  const hasSource = typeof record.source === "string" && record.source;
  if (!hasSource) {

    return record;
  }

  if (record.storeSource === true) {
    if (record.payloadStamp === currentPayloadStamp() && isDeliverablePayload(record)) return record;
    try {
      const { result, token, payload, payloadPad, keyShareId } = await buildPayload({ code: record.source, preset: record.preset || "maximum", antiTamper: record.antiTamper !== false, contextPlaceId: record.contextPlaceId || undefined }, undefined, { keyShareId: record.keyShareId || undefined });
      const refreshed = refreshScriptPayload(record.scriptId, { payload, token, payloadStamp: currentPayloadStamp(), payloadPad, keyShareId, preset: result.preset, antiTamper: result.antiTamper, keepSource: true });
      if (refreshed.ok) return refreshed.record;
    } catch (err) {
      console.warn(`[SK] payload auto-update failed script=${record.scriptId}: ${err.message}`);
    }
    return record;
  }

  try {
    const { result, token, payload, payloadPad, keyShareId } = await buildPayload({ code: record.source, preset: record.preset || "maximum", antiTamper: record.antiTamper !== false, contextPlaceId: record.contextPlaceId || undefined }, undefined, { keyShareId: record.keyShareId || undefined });
    const refreshed = refreshScriptPayload(record.scriptId, { payload, token, payloadStamp: currentPayloadStamp(), payloadPad, keyShareId, preset: result.preset, antiTamper: result.antiTamper });
    if (refreshed.ok) {
      console.log(`[SK] payload migrated to payload-only script=${record.scriptId} (source removed)`);
      return refreshed.record;
    }
  } catch (err) {
    console.warn(`[SK] payload migration failed script=${record.scriptId}: ${err.message}`);
  }

  if (record.payload && isDeliverablePayload(record)) {
    const cleared = clearScriptSource(record.scriptId);
    if (cleared.ok) return cleared.record;
  }
  return record;
}

function isPerformanceRecord(record) {
  return !!record && record.preset === "performance" &&
    typeof record.payload === "string" && !!record.payload &&
    !isVmPackage(record.payload);
}
const LEGACY_PAYLOAD_ERROR =
  "loader outdated: this script was created with an old format and must be recreated by its owner";

function handleObfuscateError(res, err, fallbackMsg) {
  if (err && err.code === "QUEUE_FULL") {
    return res.status(503).json({ error: "混雑しています。しばらく待ってから再試行してください", code: "QUEUE_FULL" });
  }
  if (err && err.code === "LEX_ERROR") {
    return res.status(400).json({ error: "字句解析エラー", details: err.details });
  }
  if (err && err.code === "PARSE_ERROR") {
    return res.status(400).json({ error: "Syntax error", details: err.details });
  }
  if (err && (err.code === "INVALID_CONTEXT_PLACE_ID" || err.code === "CONTEXT_UNSUPPORTED_TARGET")) {
    return res.status(400).json({ error: err.message, code: err.code });
  }
  if (err && err.code === "DIALECT_ERROR") {
    return res.status(400).json({ error: "The code contains syntax that is not available in the target dialect", details: err.details });
  }

  console.error("[SK]", fallbackMsg, err && err.code ? err.code : "", err && err.message ? err.message : "");
  return res.status(500).json({ error: fallbackMsg });
}

const app = express();
app.disable("x-powered-by");

app.use(express.json({ limit: MAX_CODE_BYTES * 2 + 128 * 1024 }));

app.use(express.urlencoded({ extended: false, limit: "64kb" }));

app.use((req, res, next) => {
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("X-Frame-Options", "DENY");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy", "camera=(), microphone=(), geolocation=()");
  if (COOKIE_SECURE_SUFFIX) {
    res.setHeader("Strict-Transport-Security", "max-age=31536000");
  }
  if (req.path.startsWith("/api/") || req.path.startsWith("/auth/") || req.path.startsWith("/x/") || req.path.startsWith("/r/")) {
    res.setHeader("Cache-Control", "no-store");
  }
  next();
});

app.use((req, res, next) => {
  let p = req.path || "";
  try {
    p = decodeURIComponent(p);
  } catch {

  }
  if (p.includes("config.local") || p.includes(".env")) {
    return res.status(404).type("text/plain").send("Not found");
  }
  next();
});

app.use((req, res, next) => {
  req.brand = IS_BOTH_MODE && req.path.startsWith("/api/bot/")
    ? normalizeBrand(req.headers["x-sk-brand"])
    : brandForHost(req.get("host"));
  next();
});
{
  app.use((req, res, next) => {
    if (req.brand !== "luarmor") return next();
    const p = req.path || "";
    const allowed =
      p === "/api/status" ||
      p === "/loader" ||
      p.startsWith("/files/") ||
      p.startsWith("/api/loader/") ||
      p.startsWith("/x/") ||
      p === "/api/filekey" ||
      p === "/api/keyshare" ||
      p === "/api/keyshare/challenge" ||
      p.startsWith("/r/") ||
      p.startsWith("/api/bot/") ||
      p === "/ws-tunnel" ||
      /^\/api\/scripts\/[^/]+\/raw$/.test(p);
    if (allowed) return next();
    return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
  });
}

const MAINTENANCE_ACTIVE = MAINTENANCE_MODE && !IS_LUARMOR_MODE;
const maintenanceActiveFor = (req) => MAINTENANCE_MODE && req.brand !== "luarmor";
const MAINTENANCE_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Under Maintenance — DT // FUSCATOR</title>
<style>
  :root { color-scheme: dark; }
  * { box-sizing: border-box; }
  body { margin:0; min-height:100svh; display:grid; place-items:center; padding:24px;
    background:#0a0a0c;
    color:#ececf1; font-family:ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif; }
  main { width:min(560px,100%); padding:40px 36px; text-align:center;
    background:#101013; border:1px solid #232329; border-radius:10px; }
  .brand { font-family:ui-monospace,Menlo,Consolas,monospace; font-size:13px; letter-spacing:.34em; color:#7d8cff; margin-bottom:22px; }
  h1 { margin:0 0 6px; font-size:34px; letter-spacing:.02em; }
  .ja-title { margin:0 0 24px; font-size:17px; color:#9a9aa6; }
  p { margin:0 0 14px; line-height:1.75; color:#9a9aa6; font-size:15px; }
  .rule { height:1px; margin:26px 0; background:#232329; }
  .links { display:flex; gap:10px; justify-content:center; flex-wrap:wrap; margin-top:26px; }
  a { color:#ececf1; text-decoration:none; border:1px solid #2e2e36;
    padding:9px 16px; border-radius:7px; font-size:14px; background:#15151a; }
  a:hover { border-color:#6b6b76; }
</style>
</head>
<body>
<main>
  <div class="brand">DT // FUSCATOR</div>
  <h1>Under Maintenance</h1>
  <p class="ja-title">メンテナンス中</p>
  <p>${MAINTENANCE_MESSAGE_EN}</p>
  <div class="rule"></div>
  <p lang="ja">${MAINTENANCE_MESSAGE_JA}</p>
  <div class="links">
    <a href="https://discord.gg/dt-plaza">Discord — DT PLAZA</a>
    <a href="https://discord.gg/yCwmn4y9tE">Discord — Support</a>
    <a href="/auth/discord">Owner Login</a>
  </div>
</main>
</body>
</html>`;

{
  const generationPaths = new Set([
    "/api/obfuscate",
    "/api/sample/obfuscate",
    "/api/v1/obfuscate",
    "/api/bot/obfuscate",
    "/api/scripts",
    "/api/loader/create",
  ]);
  app.use((req, res, next) => {
    if (!maintenanceActiveFor(req)) return next();

    if (isMaintenanceOwnerUser(getSessionUser(req))) return next();
    if (
      req.path === "/api/bot/obfuscate" &&
      botTokenMatches(req.headers["x-bot-api-token"]) &&
      isMaintenanceOwnerId(req.body?.userId)
    ) return next();
    const p = req.path || "";
    const isGeneration =
      generationPaths.has(p) && req.method === "POST" ||
      /^\/api\/scripts\/[^/]+$/.test(p) && req.method === "PUT";
    if (isGeneration) {
      res.setHeader("Retry-After", "3600");
      return res.status(503).json({
        error: MAINTENANCE_MESSAGE_EN,
        errorJa: MAINTENANCE_MESSAGE_JA,
        code: "MAINTENANCE",
        maintenance: true,
      });
    }
    if (req.method === "GET" || req.method === "HEAD") {
      const allowed =
        p.startsWith("/api/") ||
        p.startsWith("/auth/") ||
        p === "/loader" ||
        p.startsWith("/files/") ||
        p.startsWith("/x/") ||
        p.startsWith("/r/") ||
        /\.(css|js|png|jpe?g|gif|svg|ico|woff2?)$/.test(p) ||
        p.startsWith("/assets/") ||
        p === "/robots.txt" ||
        p === "/sitemap.xml" ||
        p === "/fe2b51195e9e01bf1df51ef6da88a708.txt" ||
        p === "/luarmor-panel" ||
        p === "/favicon.ico";
      if (!allowed) {
        res.setHeader("Retry-After", "3600");
        res.setHeader("Cache-Control", "no-store");
        return res.status(503).type("html").send(MAINTENANCE_PAGE);
      }
    }
    next();
  });
}

const STATIC_GZIP = new Map();

for (const name of IS_LUARMOR_MODE ? [] : ["index.html", "style.css", "app.js", "i18n.js", "editor/codemirror.min.js", "editor/codemirror.css",
  ...["ja","zh-CN","zh-TW","ko","es","pt-BR","fr","de","it","nl","pl","ru","uk","tr","ar","hi","id","vi","th"].map((l) => `i18n/${l}.js`)]) {
  try {
    const raw = readFileSync(join(here, "public", name));
    STATIC_GZIP.set("/" + name, {
      raw, gz: gzipSync(raw, { level: 9 }),
      etag: '"' + createHash("sha256").update(raw).digest("hex").slice(0, 24) + '"',
      type: name.endsWith(".html") ? "text/html; charset=utf-8"
        : name.endsWith(".css") ? "text/css; charset=utf-8"
        : "text/javascript; charset=utf-8",
    });
  } catch {}
}

const SITE_PAGE_PATHS = new Set(["/", "/tool", "/library", "/platforms", "/pricing", "/trust", "/how"]);
function stripLoginOnlySections(html) {
  let out = html;
  const toolStart = out.indexOf("<!-- ===== Tool:");
  const libStart = out.indexOf("<!-- ===== Library:");
  const trustStart = out.indexOf("<!-- ===== Trust:");
  if (toolStart !== -1 && libStart !== -1 && trustStart !== -1) {
    out = out.slice(0, toolStart) + out.slice(trustStart);
  }
  return out;
}

const PAGE_SEO = {
  "/how": {
    title: "How DTFUSCATOR Works | Free Lua &amp; Luau Obfuscator",
    description: "How DTFUSCATOR (DT // FUSCATOR) protects Lua and Luau scripts: VM virtualization, encrypted constants, AntiTamper and server-assisted key delivery, free with no paid tier.",
  },
  "/platforms": {
    title: "Supported Platforms | DTFUSCATOR Free Lua Obfuscator",
    description: "DTFUSCATOR supports Luau for Roblox, Lua 5.4, Lua 5.1, LuaJIT and FiveM (fxLua). Free Lua obfuscation with VM protection and AntiTamper for Luau.",
  },
  "/pricing": {
    title: "Pricing | DTFUSCATOR Is Free Forever",
    description: "DTFUSCATOR is free forever: no card and no paid tier. A free account unlocks Lua and Luau obfuscation, loaders and license keys.",
  },
  "/trust": {
    title: "Trust &amp; Privacy | DTFUSCATOR",
    description: "How DTFUSCATOR handles your source code: one-off obfuscation is processed in memory and not stored, and loader source storage is opt-in and off by default.",
  },
  "/tool": {
    title: "Obfuscate | DTFUSCATOR",
    description: "Sign in to obfuscate Lua and Luau scripts with DTFUSCATOR.",
    noindex: true,
  },
  "/library": {
    title: "Library | DTFUSCATOR",
    description: "Your DTFUSCATOR loaders, keys and one-off files.",
    noindex: true,
  },
};
function applyPageSeo(html, path) {
  const seo = PAGE_SEO[path];
  if (!seo) return html;
  const url = "https://obfuscator.jp" + path;
  let out = html;
  out = out.replace(/<title>[^<]*<\/title>/, "<title>" + seo.title + "</title>");
  out = out.replace(/<meta name="description" content="[^"]*">/, '<meta name="description" content="' + seo.description + '">');
  out = out.replace(/<link rel="canonical" href="[^"]*">/, '<link rel="canonical" href="' + url + '">');
  out = out.replace(/<meta property="og:title" content="[^"]*">/, '<meta property="og:title" content="' + seo.title + '">');
  out = out.replace(/<meta property="og:description" content="[^"]*">/, '<meta property="og:description" content="' + seo.description + '">');
  out = out.replace(/<meta property="og:url" content="[^"]*">/, '<meta property="og:url" content="' + url + '">');
  out = out.replace(/<meta name="twitter:title" content="[^"]*">/, '<meta name="twitter:title" content="' + seo.title + '">');
  out = out.replace(/<meta name="twitter:description" content="[^"]*">/, '<meta name="twitter:description" content="' + seo.description + '">');
  if (seo.noindex) out = out.replace("</title>", '</title>\n<meta name="robots" content="noindex">');
  return out;
}
app.use((req, res, next) => {
  if ((req.method !== "GET" && req.method !== "HEAD") || !SITE_PAGE_PATHS.has(req.path)) return next();
  if (IS_LUARMOR_MODE) return next();
  if (req.path === "/" && String(req.query?.login || "") === "admin" && isSiteOwnerRequest(req, res)) {
    res.setHeader("Set-Cookie", `dt_luarmor_admin=1; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=3600`);
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("X-Robots-Tag", "noindex, nofollow");
    res.setHeader("Referrer-Policy", "no-referrer");
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
    if (req.method === "HEAD") return res.end();
    return res.type("html").send(LUARMOR_PANEL_PAGE);
  }
  const entry = STATIC_GZIP.get("/index.html");
  if (!entry) return next();
  let html = entry.raw.toString("utf8");
  if (!getSessionUser(req, res)) html = stripLoginOnlySections(html);
  html = applyPageSeo(html, req.path);
  if (req.path === "/" && luarmorPanelUser(req, res) && html.includes("</body>")) {
    const link = '<a href="/luarmor-panel" style="position:fixed;right:18px;bottom:18px;z-index:9999;background:#07875c;color:#fff;border:1px solid #066e4b;border-radius:999px;padding:10px 18px;font:600 14px -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;text-decoration:none;box-shadow:0 4px 16px rgba(18,36,27,.22)">Luarmor Panel</a>';
    html = html.replace("</body>", link + "</body>");
  }
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", Buffer.byteLength(html));
  return req.method === "HEAD" ? res.end() : res.end(html);
});
app.use((req, res, next) => {
  if ((req.method !== "GET" && req.method !== "HEAD") || req.path !== "/") return next();
  if (!luarmorPanelUser(req, res)) return next();
  const entry = STATIC_GZIP.get("/index.html");
  if (!entry) return next();
  const link = '<a href="/luarmor-panel" style="position:fixed;right:18px;bottom:18px;z-index:9999;background:#3157d5;color:#fff;border:1px solid #2648b8;border-radius:999px;padding:10px 18px;font:600 14px -apple-system,BlinkMacSystemFont,Segoe UI,Roboto,sans-serif;text-decoration:none;box-shadow:0 4px 16px rgba(23,35,59,.22)">Luarmor Panel</a>';
  const html = entry.raw.toString("utf8");
  const body = html.includes("</body>") ? html.replace("</body>", link + "</body>") : html + link;
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("Content-Length", Buffer.byteLength(body));
  return req.method === "HEAD" ? res.end() : res.end(body);
});
app.use((req, res, next) => {
  if (req.method !== "GET" && req.method !== "HEAD") return next();
  const entry = STATIC_GZIP.get(req.path === "/" ? "/index.html" : req.path);
  if (!entry) return next();

  if (req.path === "/index.html" && !getSessionUser(req, res)) {
    const html = stripLoginOnlySections(entry.raw.toString("utf8"));
    res.setHeader("Content-Type", "text/html; charset=utf-8");
    res.setHeader("Cache-Control", "no-store");
    res.setHeader("Content-Length", Buffer.byteLength(html));
    return req.method === "HEAD" ? res.end() : res.end(html);
  }
  const versioned = /[?&]v=/.test(req.url) && !req.path.endsWith(".html") && req.path !== "/";
  res.setHeader("Content-Type", entry.type);
  res.setHeader("ETag", entry.etag);

  res.setHeader("Cache-Control", versioned
    ? "public, max-age=31536000, immutable"
    : (entry.type.startsWith("text/html") ? "no-store" : "no-cache, must-revalidate"));
  if (!versioned && req.headers["if-none-match"] === entry.etag) {
    return res.status(304).end();
  }
  res.setHeader("Vary", "Accept-Encoding");
  const useGz = /\bgzip\b/.test(req.headers["accept-encoding"] || "");
  const body = useGz ? entry.gz : entry.raw;
  if (useGz) res.setHeader("Content-Encoding", "gzip");
  res.setHeader("Content-Length", body.length);
  return req.method === "HEAD" ? res.end() : res.end(body);
});
app.use(express.static(join(here, "public"), {
  setHeaders(res, filePath) {
    if (/\.(html|js|css)$/.test(filePath)) {
      res.setHeader("Cache-Control", "no-cache, must-revalidate");
    }
  },
}));

app.use((req, res, next) => {
  res.setTimeout(300_000, () => {
    if (!res.headersSent) res.status(408).json({ error: "リクエストがタイムアウトしました" });
  });
  next();
});

app.get("/api/status", (req, res) => {
  res.json({
    name: productNameFor(req.brand),
    discordConfigured: DISCORD_CONFIGURED,
    authProviders: AUTH_PROVIDERS,
    turnstile: {
      configured: TURNSTILE_CONFIGURED,
      siteKey: TURNSTILE_CONFIGURED ? TURNSTILE_SITE_KEY : null,
    },
    storeMode: dbMode(),
    botApiEnabled: Boolean(BOT_API_TOKEN),
    demoLogin: ALLOW_DEMO_LOGIN,
    maxCodeBytes: MAX_CODE_BYTES,
    hwidResetCooldownHours: hwidResetCooldownHours(),
    rateLimit: { max: RATE_LIMIT_MAX, windowMinutes: Math.round(RATE_LIMIT_WINDOW_MS / 60000) },
    guestEnabled: false,
    accountRequired: true,
    maintenance: maintenanceActiveFor(req),
    emailMail: peekSender(),
    guestRateLimit: { max: GUEST_RATE_LIMIT, windowMinutes: Math.round(RATE_LIMIT_WINDOW_MS / 60000) },
  });
});

app.get("/api/me", (req, res) => {
  const user = getSessionUser(req, res);
  if (!user) return res.status(401).json({ error: "未ログイン" });
  res.json({ user });
});

app.get("/auth/discord", (req, res) => {
  if (!DISCORD_CONFIGURED) {
    return res.status(503).send(
      "Discordログインが未設定です。サーバーの .env または config.local.json に DISCORD_CLIENT_ID と DISCORD_CLIENT_SECRET を設定してください。手順は README.md を参照してください。"
    );
  }
  const state = makeOAuthState(req, res, "discord");
  const params = new URLSearchParams({
    client_id: DISCORD_CLIENT_ID,
    redirect_uri: DISCORD_REDIRECT_URI,
    response_type: "code",
    scope: "identify",
    state,
  });
  res.redirect(`https://discord.com/oauth2/authorize?${params.toString()}`);
});

app.get("/auth/discord/callback", async (req, res) => {
  try {
    if (!DISCORD_CONFIGURED) return res.status(503).send("Discordログインが未設定です。");
    const { code, state } = req.query;
    const stateInfo = consumeOAuthState(req, res, "discord", state);
    if (!code || !stateInfo) {
      return res.status(400).send("OAuth state が一致しません。もう一度ログインしてください。");
    }
    const tokenRes = await fetch("https://discord.com/api/oauth2/token", {
      signal: AbortSignal.timeout(10_000),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: DISCORD_CLIENT_ID,
        client_secret: DISCORD_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: String(code),
        redirect_uri: DISCORD_REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) return res.status(502).send("Discordトークン取得に失敗しました。");
    const token = await tokenRes.json();

    const userRes = await fetch("https://discord.com/api/users/@me", {
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userRes.ok) return res.status(502).send("Discordユーザー情報の取得に失敗しました。");
    const du = await userRes.json();

    return completeOAuth(req, res, {
      provider: "discord",
      providerId: String(du.id),
      username: du.global_name || du.username,
      avatar: du.avatar
        ? `https://cdn.discordapp.com/avatars/${du.id}/${du.avatar}.png?size=64`
        : null,
      email: du.email || null,
      emailVerified: du.verified === true,
      linkToAccountId: stateInfo.linkToAccountId,
    });
  } catch (err) {
    console.error("[SK] OAuth callback error:", err);
    res.status(500).send("ログイン処理でエラーが発生しました。");
  }
});

const DEMO_USERS = {
  "": { id: "demo-000000000000000001", username: "DemoUser" },
  owner: { id: "demo-owner-000000000001", username: "DemoOwner" },
  user2: { id: "demo-user2-000000000002", username: "DemoUser2" },
  user3: { id: "demo-user3-000000000003", username: "DemoUser3" },
};
app.get("/auth/demo", (req, res) => {
  if (!ALLOW_DEMO_LOGIN) return res.status(404).send("Not found");
  const as = String(req.query.as || "");
  let demo = DEMO_USERS[as];
  if (!demo) {
    const safe = as.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 24) || "user";
    demo = { id: `demo-${safe}`, username: `Demo-${safe}` };
  }
  createSession(res, { ...demo, avatar: null });
  res.redirect("/");
});

app.post("/auth/logout", (req, res) => {
  destroySession(req, res);
  res.json({ ok: true });
});
app.get("/auth/logout", (req, res) => {
  destroySession(req, res);
  res.redirect("/");
});

function makeOAuthState(req, res, provider) {
  const sessionUser = getSessionUser(req);
  const linkToAccountId =
    String(req.query?.link || "") === "1" && sessionUser
      ? resolveAccountForSessionUser(sessionUser)?.accountId || null
      : null;
  const nonce = randomBytes(16).toString("hex");
  const payload = Buffer.from(
    JSON.stringify({ provider, linkToAccountId, nonce, exp: Date.now() + 10 * 60 * 1000 }),
    "utf8"
  ).toString("base64url");
  const value = `${payload}.${sign(payload)}`;
  res.setHeader(
    "Set-Cookie",
    `sk_oauth_state=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=600`
  );
  return nonce;
}

function consumeOAuthState(req, res, provider, nonce) {
  const raw = parseCookies(req).sk_oauth_state;

  res.setHeader("Set-Cookie", `sk_oauth_state=; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=0`);
  if (!raw || !nonce) return null;
  const dot = raw.lastIndexOf(".");
  if (dot === -1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data || data.provider !== provider || data.nonce !== String(nonce)) return null;
  if (typeof data.exp !== "number" || Date.now() > data.exp) return null;
  return { linkToAccountId: data.linkToAccountId || null };
}

function finishOAuthLogin(res, result, provider) {
  if (!result.ok) {
    const code =
      result.code === "IDENTITY_TAKEN" ? "identity_taken"
      : result.code === "DISPOSABLE_EMAIL" ? "disposable_email"
      : "oauth_failed";
    return res.redirect(`/?authError=${code}`);
  }
  createSession(res, sessionUserFor(result.account, provider));
  return res.redirect("/");
}

const OAUTH_PENDING_COOKIE = "sk_oauth_pending";

async function checkTurnstile(req, token, action) {
  if (!TURNSTILE_CONFIGURED) return { ok: true, code: "NOT_CONFIGURED" };
  return verifyTurnstileToken(token, {
    secret: TURNSTILE_SECRET_KEY,
    remoteIp: req.ip,
    expectedAction: action,
    verifyUrl: TURNSTILE_SITEVERIFY_URL,
  });
}

function completeOAuth(req, res, profile) {
  const isOwnerDiscord =
    profile.provider === "discord" && isMaintenanceOwnerId(profile.providerId);
  const needsTurnstile =
    TURNSTILE_CONFIGURED && !isOwnerDiscord &&
    !hasOAuthIdentity(profile.provider, profile.providerId);
  if (needsTurnstile) {
    const payload = Buffer.from(
      JSON.stringify({ ...profile, exp: Date.now() + 10 * 60 * 1000 }),
      "utf8"
    ).toString("base64url");
    const value = `${payload}.${sign(payload)}`;
    res.setHeader(
      "Set-Cookie",
      `${OAUTH_PENDING_COOKIE}=${encodeURIComponent(value)}; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=600`
    );
    return res.redirect("/?turnstile=oauth");
  }
  const result = upsertOAuthAccount(profile);
  return finishOAuthLogin(res, result, profile.provider);
}

function consumeOAuthPending(req, res) {
  const raw = parseCookies(req)[OAUTH_PENDING_COOKIE];
  res.setHeader("Set-Cookie", `${OAUTH_PENDING_COOKIE}=; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=0`);
  if (!raw) return null;
  const dot = raw.lastIndexOf(".");
  if (dot === -1) return null;
  const payload = raw.slice(0, dot);
  const sig = raw.slice(dot + 1);
  const a = Buffer.from(sig);
  const b = Buffer.from(sign(payload));
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;
  let data;
  try {
    data = JSON.parse(Buffer.from(payload, "base64url").toString("utf8"));
  } catch {
    return null;
  }
  if (!data || !data.provider || !data.providerId) return null;
  if (typeof data.exp !== "number" || Date.now() > data.exp) return null;
  const { exp, ...profile } = data;
  void exp;
  return profile;
}

app.post("/auth/turnstile/complete", async (req, res) => {
  if (!consumeRateLimit(`turnstile:${req.ip}`, 20, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "試行回数が多すぎます。しばらく待ってから再試行してください", code: "RATE_LIMITED" });
  }
  const profile = consumeOAuthPending(req, res);
  if (!profile) {
    return res.status(400).json({ error: "連携の有効期限が切れました。もう一度ログインしてください", code: "OAUTH_PENDING_EXPIRED" });
  }
  const check = await checkTurnstile(req, req.body?.turnstileToken, "oauth");
  if (!check.ok) {

    const payload = Buffer.from(
      JSON.stringify({ ...profile, exp: Date.now() + 10 * 60 * 1000 }),
      "utf8"
    ).toString("base64url");
    res.setHeader(
      "Set-Cookie",
      `${OAUTH_PENDING_COOKIE}=${encodeURIComponent(`${payload}.${sign(payload)}`)}; HttpOnly; Path=/; SameSite=Lax${COOKIE_SECURE_SUFFIX}; Max-Age=600`
    );
    return res.status(400).json({ error: "Turnstile の確認に失敗しました。もう一度お試しください", code: check.code });
  }
  const result = upsertOAuthAccount(profile);
  if (!result.ok) {
    const code =
      result.code === "IDENTITY_TAKEN" ? "IDENTITY_TAKEN"
      : result.code === "DISPOSABLE_EMAIL" ? "DISPOSABLE_EMAIL"
      : "OAUTH_FAILED";
    return res.status(400).json({ error: "アカウント連携に失敗しました", code });
  }
  createSession(res, sessionUserFor(result.account, profile.provider));
  return res.json({ ok: true, user: sessionUserFor(result.account, profile.provider) });
});

function authAttemptRateLimit(req, res, next) {
  const email = String(req.body?.email || "").trim().toLowerCase();

  const ipLimit = getNumber("AUTH_IP_RATE_LIMIT", 30);
  if (
    !consumeRateLimit(`auth:${req.ip}:${email}`, 10, 10 * 60 * 1000) ||
    !consumeRateLimit(`auth-ip:${req.ip}`, ipLimit, 10 * 60 * 1000)
  ) {
    return res.status(429).json({ error: "試行回数が多すぎます。しばらく待ってから再試行してください", code: "RATE_LIMITED" });
  }
  next();
}

function mailLang(req) {
  return String(req.body?.lang || "").toLowerCase() === "ja" ? "ja" : "en";
}

async function sendVerificationMail(account, lang) {
  const gate = canSendEmailMail(account.accountId, "verify");
  if (!gate.ok) return { sent: false, code: gate.code, retryAfterSec: gate.retryAfterSec || null };
  const issued = createEmailToken(account.accountId, "verify");
  if (!issued.ok) return { sent: false, code: issued.code };
  recordEmailMailAttempt(account.accountId, "verify");
  const link = `${AUTH_BASE}/auth/email/verify#token=${issued.token}`;
  const mail = buildVerificationEmail({ link, lang, expiresHours: emailVerifyTtlHours() });
  const result = await sendMail({ to: account.email, subject: mail.subject, text: mail.text });
  return result.ok
    ? { sent: true, from: result.from || null }
    : { sent: false, code: result.code || "SEND_FAILED" };
}

async function sendPasswordResetMail(account, lang) {
  const gate = canSendEmailMail(account.accountId, "reset");
  if (!gate.ok) return { sent: false, code: gate.code, retryAfterSec: gate.retryAfterSec || null };
  const issued = createEmailToken(account.accountId, "reset");
  if (!issued.ok) return { sent: false, code: issued.code };
  recordEmailMailAttempt(account.accountId, "reset");
  const link = `${AUTH_BASE}/auth/email/reset#token=${issued.token}`;
  const mail = buildPasswordResetEmail({ link, lang, expiresMinutes: emailResetTtlMinutes() });
  const result = await sendMail({ to: account.email, subject: mail.subject, text: mail.text });
  return result.ok
    ? { sent: true, from: result.from || null }
    : { sent: false, code: result.code || "SEND_FAILED" };
}

function emailVerificationPayload(account, mailResult = null) {
  const status = account?.emailVerification || { required: false, blocked: false, inGrace: false, graceUntil: null };
  return {
    required: status.required,
    blocked: status.blocked,
    inGrace: status.inGrace,
    graceUntil: status.graceUntil,
    email: account?.email || null,

    sent: mailResult ? mailResult.sent : null,
    from: mailResult?.from || peekSender().from || null,
    code: mailResult && !mailResult.sent ? mailResult.code || "SEND_FAILED" : null,
    retryAfterSec: mailResult?.retryAfterSec || null,
  };
}

app.post("/auth/email/register", authAttemptRateLimit, async (req, res) => {
  const check = await checkTurnstile(req, req.body?.turnstileToken, "register");
  if (!check.ok) {
    return res.status(400).json({
      error: check.code === "TURNSTILE_REQUIRED"
        ? "Turnstile の確認を完了してください"
        : "Turnstile の確認に失敗しました。もう一度お試しください",
      code: check.code,
    });
  }
  const { email, password, displayName } = req.body || {};
  const result = await registerEmailAccount({ email, password, displayName });
  if (!result.ok) {
    if (result.code === "BUSY") {
      return res.status(429).json({ error: "混雑しています。しばらく待ってから再試行してください", code: "BUSY" });
    }
    const status = result.code === "EMAIL_TAKEN" ? 409 : 400;
    const messages = {
      INVALID_EMAIL: "メールアドレスの形式が正しくありません",
      WEAK_PASSWORD: "パスワードは10文字以上で設定してください",
      EMAIL_TAKEN: "このメールアドレスは既に登録されています",
      DISPOSABLE_EMAIL: "使い捨てメールアドレスは登録できません。通常のメールアドレスか、Apple / DuckDuckGo / Firefox Relay のプライバシーエイリアスを使ってください",
    };
    return res.status(status).json({ error: messages[result.code] || "登録に失敗しました", code: result.code });
  }
  createSession(res, sessionUserFor(result.account, "email"));
  const mailResult = await sendVerificationMail(result.account, mailLang(req));
  res.json({
    ok: true,
    user: sessionUserFor(result.account, "email"),
    emailVerification: emailVerificationPayload(result.account, mailResult),
  });
});

app.post("/auth/email/login", authAttemptRateLimit, async (req, res) => {
  const { email, password } = req.body || {};
  const result = await loginEmailAccount({ email, password });
  if (!result.ok) {
    if (result.code === "BUSY") {
      return res.status(429).json({ error: "混雑しています。しばらく待ってから再試行してください", code: "BUSY" });
    }
    return res.status(401).json({ error: "メールアドレスまたはパスワードが正しくありません", code: result.code });
  }

  const migration = ensureLegacyEmailGrace(result.account.accountId);
  const account = migration.account || result.account;
  createSession(res, sessionUserFor(account, "email"));
  let mailResult = null;
  if (migration.migrated) mailResult = await sendVerificationMail(account, mailLang(req));
  res.json({
    ok: true,
    user: sessionUserFor(account, "email"),
    emailVerification: emailVerificationPayload(account, mailResult),
  });
});

app.get(["/auth/email/verify", "/auth/email/reset"], (req, res) => {
  const entry = STATIC_GZIP.get("/index.html");
  if (!entry) return res.sendFile(join(here, "public", "index.html"));
  let html = entry.raw.toString("utf8");
  if (!getSessionUser(req, res)) html = stripLoginOnlySections(html);
  res.setHeader("Content-Type", "text/html; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  return res.end(html);
});

function emailTokenRateLimit(req, res, next) {
  if (!consumeRateLimit(`email-token:${req.ip}`, 20, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "試行回数が多すぎます。しばらく待ってから再試行してください", code: "RATE_LIMITED" });
  }
  next();
}

app.post("/auth/email/token/check", emailTokenRateLimit, (req, res) => {
  const purpose = req.body?.purpose === "reset" ? "reset" : "verify";
  const result = peekEmailToken(String(req.body?.token || ""), purpose);
  res.json({ ok: result.ok, code: result.code });
});

app.post("/auth/email/verify", emailTokenRateLimit, (req, res) => {
  const result = consumeVerificationToken(String(req.body?.token || ""));
  if (!result.ok) {
    const messages = {
      INVALID_TOKEN: "この確認リンクは無効です。ログインして確認メールを再送してください",
      EXPIRED_TOKEN: "この確認リンクは期限切れです。ログインして確認メールを再送してください",
      ALREADY_USED: "この確認リンクは既に使用されています。ログインして状態を確認してください",
    };
    return res.status(400).json({ error: messages[result.code] || "確認に失敗しました", code: result.code });
  }
  res.json({ ok: true, emailVerification: emailVerificationPayload(result.account) });
});

app.post("/auth/email/verify/resend", requireAuth, async (req, res) => {
  const account = resolveAccountForSessionUser(req.user);
  if (!account) return res.status(401).json({ error: "ログインが必要です" });
  if (!account.emailVerification?.required) {
    return res.json({ ok: true, alreadyVerified: true, emailVerification: emailVerificationPayload(account) });
  }
  if (!consumeRateLimit(`verify-resend:${req.ip}:${account.accountId}`, 5, 10 * 60 * 1000)) {
    return res.status(429).json({ error: "試行回数が多すぎます。しばらく待ってから再試行してください", code: "RATE_LIMITED" });
  }
  const mailResult = await sendVerificationMail(account, mailLang(req));
  if (!mailResult.sent && (mailResult.code === "COOLDOWN" || mailResult.code === "DAILY_LIMIT")) {
    return res.status(429).json({
      error: "確認メールは短時間に何度も送れません。しばらく待ってから再試行してください",
      code: mailResult.code,
      retryAfterSec: mailResult.retryAfterSec,
      emailVerification: emailVerificationPayload(account, mailResult),
    });
  }
  if (!mailResult.sent) {
    return res.status(502).json({
      error: "確認メールの送信に失敗しました。時間をおいて再送してください",
      code: "MAIL_SEND_FAILED",
      emailVerification: emailVerificationPayload(account, mailResult),
    });
  }
  res.json({ ok: true, emailVerification: emailVerificationPayload(account, mailResult) });
});

app.post("/auth/email/password/forgot", (req, res) => {
  const email = String(req.body?.email || "").trim().toLowerCase();
  if (
    !consumeRateLimit(`forgot:${req.ip}:${email}`, 5, 60 * 60 * 1000) ||
    !consumeRateLimit(`forgot-ip:${req.ip}`, 20, 60 * 60 * 1000)
  ) {
    return res.status(429).json({ error: "試行回数が多すぎます。しばらく待ってから再試行してください", code: "RATE_LIMITED" });
  }
  const lang = mailLang(req);
  setImmediate(() => {
    try {
      const account = findAccountByEmail(email);
      if (account?.hasPassword && account.email) {
        sendPasswordResetMail(account, lang).catch((err) =>
          console.error("[SK][mail] password reset mail failed:", err?.message || err)
        );
      }
    } catch (err) {
      console.error("[SK][mail] password reset mail failed:", err?.message || err);
    }
  });
  res.json({ ok: true, code: "RESET_REQUEST_ACCEPTED" });
});

app.post("/auth/email/password/reset", emailTokenRateLimit, async (req, res) => {
  const result = await resetPasswordWithToken(String(req.body?.token || ""), req.body?.password);
  if (!result.ok) {
    if (result.code === "BUSY") {
      return res.status(429).json({ error: "混雑しています。しばらく待ってから再試行してください", code: "BUSY" });
    }
    const messages = {
      WEAK_PASSWORD: "パスワードは10文字以上で設定してください",
      INVALID_TOKEN: "このリセットリンクは無効です。もう一度リセットを要求してください",
      EXPIRED_TOKEN: "このリセットリンクは期限切れです。もう一度リセットを要求してください",
      ALREADY_USED: "このリセットリンクは既に使用されています。もう一度リセットを要求してください",
    };
    return res.status(400).json({ error: messages[result.code] || "リセットに失敗しました", code: result.code });
  }

  passwordChangedCache.delete(result.account.accountId);
  res.json({ ok: true });
});

app.get("/auth/google", (req, res) => {
  if (!AUTH_PROVIDERS.google) return res.status(503).send("Googleログインが未設定です。");
  const state = makeOAuthState(req, res, "google");
  const params = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: GOOGLE_REDIRECT_URI,
    response_type: "code",
    scope: "openid email profile",
    state,
  });
  res.redirect(`https://accounts.google.com/o/oauth2/v2/auth?${params.toString()}`);
});

app.get("/auth/google/callback", async (req, res) => {
  try {
    if (!AUTH_PROVIDERS.google) return res.status(503).send("Googleログインが未設定です。");
    const stateInfo = consumeOAuthState(req, res, "google", req.query.state);
    if (!req.query.code || !stateInfo) return res.status(400).send("OAuth state が一致しません。");
    const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
      signal: AbortSignal.timeout(10_000),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: GOOGLE_CLIENT_ID,
        client_secret: GOOGLE_CLIENT_SECRET,
        grant_type: "authorization_code",
        code: String(req.query.code),
        redirect_uri: GOOGLE_REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) return res.status(502).send("Googleトークン取得に失敗しました。");
    const token = await tokenRes.json();
    const userRes = await fetch("https://openidconnect.googleapis.com/v1/userinfo", {
      signal: AbortSignal.timeout(10_000),
      headers: { Authorization: `Bearer ${token.access_token}` },
    });
    if (!userRes.ok) return res.status(502).send("Googleユーザー情報の取得に失敗しました。");
    const gu = await userRes.json();
    return completeOAuth(req, res, {
      provider: "google",
      providerId: String(gu.sub),
      username: gu.name || null,
      avatar: gu.picture || null,
      email: gu.email || null,
      emailVerified: gu.email_verified === true,
      linkToAccountId: stateInfo.linkToAccountId,
    });
  } catch (err) {
    console.error("[SK] Google OAuth callback error:", err);
    res.status(500).send("ログイン処理でエラーが発生しました。");
  }
});

app.get("/auth/github", (req, res) => {
  if (!AUTH_PROVIDERS.github) return res.status(503).send("GitHubログインが未設定です。");
  const state = makeOAuthState(req, res, "github");
  const params = new URLSearchParams({
    client_id: GITHUB_CLIENT_ID,
    redirect_uri: GITHUB_REDIRECT_URI,
    scope: "read:user user:email",
    state,
  });
  res.redirect(`https://github.com/login/oauth/authorize?${params.toString()}`);
});

app.get("/auth/github/callback", async (req, res) => {
  try {
    if (!AUTH_PROVIDERS.github) return res.status(503).send("GitHubログインが未設定です。");
    const stateInfo = consumeOAuthState(req, res, "github", req.query.state);
    if (!req.query.code || !stateInfo) return res.status(400).send("OAuth state が一致しません。");
    const tokenRes = await fetch("https://github.com/login/oauth/access_token", {
      signal: AbortSignal.timeout(10_000),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", Accept: "application/json" },
      body: new URLSearchParams({
        client_id: GITHUB_CLIENT_ID,
        client_secret: GITHUB_CLIENT_SECRET,
        code: String(req.query.code),
        redirect_uri: GITHUB_REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) return res.status(502).send("GitHubトークン取得に失敗しました。");
    const token = await tokenRes.json();
    if (!token.access_token) return res.status(502).send("GitHubトークン取得に失敗しました。");
    const headers = { Authorization: `Bearer ${token.access_token}`, Accept: "application/vnd.github+json" };
    const userRes = await fetch("https://api.github.com/user", { headers, signal: AbortSignal.timeout(10_000) });
    if (!userRes.ok) return res.status(502).send("GitHubユーザー情報の取得に失敗しました。");
    const gu = await userRes.json();
    let email = gu.email || null;
    let emailVerified = false;
    if (!email) {
      const emailsRes = await fetch("https://api.github.com/user/emails", { headers, signal: AbortSignal.timeout(10_000) });
      if (emailsRes.ok) {
        const emails = await emailsRes.json();
        const primary = Array.isArray(emails) ? emails.find((e) => e.primary && e.verified) || emails.find((e) => e.verified) : null;
        if (primary) {
          email = primary.email;
          emailVerified = primary.verified === true;
        }
      }
    }
    return completeOAuth(req, res, {
      provider: "github",
      providerId: String(gu.id),
      username: gu.name || gu.login || null,
      avatar: gu.avatar_url || null,
      email,
      emailVerified,
      linkToAccountId: stateInfo.linkToAccountId,
    });
  } catch (err) {
    console.error("[SK] GitHub OAuth callback error:", err);
    res.status(500).send("ログイン処理でエラーが発生しました。");
  }
});

function appleClientSecret() {
  const now = Math.floor(Date.now() / 1000);
  const header = Buffer.from(JSON.stringify({ alg: "ES256", kid: APPLE_KEY_ID }), "utf8").toString("base64url");
  const payload = Buffer.from(
    JSON.stringify({
      iss: APPLE_TEAM_ID,
      iat: now,
      exp: now + 10 * 60,
      aud: "https://appleid.apple.com",
      sub: APPLE_CLIENT_ID,
    }),
    "utf8"
  ).toString("base64url");
  const signer = createSign("SHA256");
  signer.update(`${header}.${payload}`);
  const signature = signer.sign({ key: APPLE_PRIVATE_KEY, dsaEncoding: "ieee-p1363" }).toString("base64url");
  return `${header}.${payload}.${signature}`;
}

let appleJwksCache = { at: 0, keys: [] };
async function verifyAppleIdToken(idToken) {
  const parts = String(idToken || "").split(".");
  if (parts.length !== 3) return null;
  const header = JSON.parse(Buffer.from(parts[0], "base64url").toString("utf8"));
  const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
  if (header.alg !== "RS256" || !header.kid) return null;
  if (payload.iss !== "https://appleid.apple.com" || payload.aud !== APPLE_CLIENT_ID) return null;
  if (typeof payload.exp !== "number" || Date.now() / 1000 > payload.exp) return null;
  if (Date.now() - appleJwksCache.at > 60 * 60 * 1000 || !appleJwksCache.keys.length) {
    const jwksRes = await fetch("https://appleid.apple.com/auth/keys", { signal: AbortSignal.timeout(10_000) });
    if (!jwksRes.ok) return null;
    const jwks = await jwksRes.json();
    appleJwksCache = { at: Date.now(), keys: Array.isArray(jwks.keys) ? jwks.keys : [] };
  }
  const jwk = appleJwksCache.keys.find((k) => k.kid === header.kid);
  if (!jwk) return null;
  const publicKey = createPublicKey({ key: jwk, format: "jwk" });
  const ok = cryptoVerify(
    "RSA-SHA256",
    Buffer.from(`${parts[0]}.${parts[1]}`, "utf8"),
    publicKey,
    Buffer.from(parts[2], "base64url")
  );
  return ok ? payload : null;
}

app.get("/auth/apple", (req, res) => {
  if (!AUTH_PROVIDERS.apple) return res.status(503).send("Appleログインが未設定です。");
  const state = makeOAuthState(req, res, "apple");
  const params = new URLSearchParams({
    client_id: APPLE_CLIENT_ID,
    redirect_uri: APPLE_REDIRECT_URI,
    response_type: "code",
    response_mode: "form_post",
    scope: "name email",
    state,
  });
  res.redirect(`https://appleid.apple.com/auth/authorize?${params.toString()}`);
});

app.post("/auth/apple/callback", async (req, res) => {
  try {
    if (!AUTH_PROVIDERS.apple) return res.status(503).send("Appleログインが未設定です。");
    const stateInfo = consumeOAuthState(req, res, "apple", req.body?.state);
    if (!req.body?.code || !stateInfo) return res.status(400).send("OAuth state が一致しません。");
    const tokenRes = await fetch("https://appleid.apple.com/auth/token", {
      signal: AbortSignal.timeout(10_000),
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: APPLE_CLIENT_ID,
        client_secret: appleClientSecret(),
        grant_type: "authorization_code",
        code: String(req.body.code),
        redirect_uri: APPLE_REDIRECT_URI,
      }),
    });
    if (!tokenRes.ok) return res.status(502).send("Appleトークン取得に失敗しました。");
    const token = await tokenRes.json();
    const claims = await verifyAppleIdToken(token.id_token);
    if (!claims || !claims.sub) return res.status(502).send("Apple IDトークンの検証に失敗しました。");
    let username = null;
    if (req.body.user) {
      try {
        const userInfo = JSON.parse(String(req.body.user));
        username = [userInfo.name?.firstName, userInfo.name?.lastName].filter(Boolean).join(" ") || null;
      } catch {   }
    }
    return completeOAuth(req, res, {
      provider: "apple",
      providerId: String(claims.sub),
      username,
      email: claims.email || null,
      emailVerified: claims.email_verified === true || claims.email_verified === "true",
      linkToAccountId: stateInfo.linkToAccountId,
    });
  } catch (err) {
    console.error("[SK] Apple OAuth callback error:", err);
    res.status(500).send("ログイン処理でエラーが発生しました。");
  }
});

function requireAccount(req, res) {
  const account = resolveAccountForSessionUser(req.user);
  if (account) return account;

  if (req.user?.discordId || (req.user?.id && /^\d+$/.test(String(req.user.id)))) {
    return ensureAccountForDiscordId(req.user.discordId || req.user.id, req.user.username);
  }
  res.status(401).json({ error: "ログインが必要です" });
  return null;
}

function requireVerifiedEmail(req, res, next) {
  const account = resolveAccountForSessionUser(req.user);
  if (account?.emailVerification?.blocked) {
    return res.status(403).json({
      error: "メールアドレスの確認が完了していません。確認メールのリンクから確認してください",
      code: "EMAIL_VERIFICATION_REQUIRED",
      emailVerification: emailVerificationPayload(account),
    });
  }
  next();
}

app.get("/api/account/me", requireAuth, (req, res) => {
  const account = requireAccount(req, res);
  if (!account) return;
  res.json({ account, authProviders: AUTH_PROVIDERS });
});

app.get("/api/account/api-keys", requireAuth, (req, res) => {
  const account = requireAccount(req, res);
  if (!account) return;
  res.json({ apiKeys: listApiKeys(account.accountId) });
});

app.post("/api/account/api-keys", requireAuth, requireVerifiedEmail, authMutationRateLimit, (req, res) => {
  const account = requireAccount(req, res);
  if (!account) return;
  const result = createApiKey(account.accountId, { name: req.body?.name || null });
  if (!result.ok) {
    return res.status(409).json({ error: "APIキーの上限に達しています。不要なキーを失効してください", code: result.code });
  }

  res.json({ ok: true, apiKey: result.rawKey, key: result.key });
});

app.post("/api/account/api-keys/:keyId/revoke", requireAuth, (req, res) => {
  const account = requireAccount(req, res);
  if (!account) return;
  const result = revokeApiKey(account.accountId, req.params.keyId);
  if (!result.ok) return res.status(404).json({ error: "APIキーが見つかりません", code: result.code });
  res.json({ ok: true, key: result.key });
});

function requireApiKey(req, res, next) {
  const header = String(req.headers.authorization || "");
  const raw = header.startsWith("Bearer ") ? header.slice(7).trim() : String(req.headers["x-api-key"] || "").trim();
  const result = authenticateApiKey(raw);
  if (!result.ok) {
    return res.status(401).json({ error: "APIキーが不正です", code: result.code });
  }
  req.apiAccount = result.account;
  req.apiKey = result.key;
  next();
}

app.get("/api/v1/me", requireApiKey, (req, res) => {
  res.json({
    account: {
      accountId: req.apiAccount.accountId,
      displayName: req.apiAccount.displayName,
      discordId: req.apiAccount.discordId,
    },
    apiKey: req.apiKey,
  });
});

app.post("/api/v1/obfuscate", requireApiKey, async (req, res) => {
  const body = req.body || {};
  if (typeof body.code !== "string") return res.status(400).json({ error: "Invalid 'code' parameter" });
  if (!checkCodeSize(body.code)) return res.status(413).json({ error: codeTooLargeMessage() });
  if (!consumeRateLimit(`apikey:${req.apiKey.keyId}`, API_RATE_LIMIT_MAX)) return rateLimitError(res);
  try {
    const result = await obfuscateJob(forceAntiAi(body), {
      ownerId: req.apiAccount.discordId || req.apiAccount.accountId,
      ownerName: req.apiAccount.displayName,
      baseUrl: effectiveBaseUrl(req),
      brand: req.brand,
    });
    recordObfuscation({ actor: "user", kind: "oneoff" });
    incrementObfuscateCount(req.apiAccount.accountId);
    res.json({
      output: result.output,
      preset: result.preset,
      target: result.target || "luau",
      antiTamper: result.antiTamper,
      antiAi: true,
      offline: result.offline === true,
      fileKey: result.fileKey,
      fingerprintId: result.fingerprintId || null,
      contextPlaceId: result.contextPlaceId || null,
      stats: {
        inputBytes: result.inputSize,
        outputBytes: Buffer.byteLength(result.output, "utf8"),
      },
    });
  } catch (err) {
    handleObfuscateError(res, err, "難読化に失敗しました");
  }
});

const VALIDATE_RATE_LIMIT = getNumber("VALIDATE_RATE_LIMIT", 60);
const VALIDATE_GUEST_RATE_LIMIT = getNumber("VALIDATE_GUEST_RATE_LIMIT", 30);
function validateRateLimit(req, res, next) {
  if (req.user) {
    if (!consumeRateLimit(`validate:${req.user.id}`, VALIDATE_RATE_LIMIT)) return rateLimitError(res);
    return next();
  }
  if (!consumeRateLimit(`validate-guest:${req.ip}`, VALIDATE_GUEST_RATE_LIMIT)) return guestRateLimitError(res);
  next();
}
app.post("/api/validate", requireAuth, validateRateLimit, (req, res) => {
  const { code } = req.body || {};
  if (typeof code !== "string") return res.status(400).json({ error: "Invalid 'code' parameter" });
  if (!checkCodeSize(code)) return res.status(413).json({ error: codeTooLargeMessage() });
  try {
    res.json(validateCode(code));
  } catch (err) {
    console.error("[SK] /api/validate error:", err);
    res.status(500).json({ error: "サーバーエラー" });
  }
});

app.post("/api/obfuscate", requireAuth, obfuscateRateLimit, async (req, res) => {
  const body = req.body || {};
  if (typeof body.code !== "string") return res.status(400).json({ error: "Invalid 'code' parameter" });
  if (!checkCodeSize(body.code)) return res.status(413).json({ error: codeTooLargeMessage() });
  try {
    const result = await obfuscateJob(forceAntiAi(body), {

      ownerId: req.user.id,
      ownerName: req.user.username,
      baseUrl: effectiveBaseUrl(req),
      brand: req.brand,
    });
    recordObfuscation({ actor: "user", kind: "oneoff" });
    res.json({
      output: result.output,
      preset: result.preset,
      target: result.target || "luau",
      antiTamper: result.antiTamper,
      antiAi: true,
      offline: result.offline === true,
      fileKey: result.fileKey,
      fingerprintId: result.fingerprintId || null,
      contextPlaceId: result.contextPlaceId || null,
      stats: {
        inputBytes: result.inputSize,
        outputBytes: Buffer.byteLength(result.output, "utf8"),
      },
    });
  } catch (err) {
    handleObfuscateError(res, err, "難読化に失敗しました");
  }
});

const SAMPLE_RATE_LIMIT = getNumber("SAMPLE_RATE_LIMIT", 5);
app.post("/api/sample/obfuscate", optionalAuth, async (req, res) => {
  if (!consumeRateLimit(`sample:${req.ip}`, SAMPLE_RATE_LIMIT)) return guestRateLimitError(res);
  try {
    const result = await obfuscateJob(
      { code: SAMPLE_CODE, preset: "maximum", target: "luau", antiTamper: true, antiAi: true },
      { ownerId: req.user?.id || null, ownerName: req.user?.username || null, baseUrl: effectiveBaseUrl(req), brand: req.brand },
    );
    recordObfuscation({ actor: req.user ? "user" : "guest", kind: "sample" });
    res.json({
      output: result.output,
      sample: SAMPLE_CODE,
      preset: result.preset,
      target: result.target || "luau",
      antiTamper: result.antiTamper,
      antiAi: true,
      offline: false,
      stats: {
        inputBytes: result.inputSize,
        outputBytes: Buffer.byteLength(result.output, "utf8"),
      },
    });
  } catch (err) {
    handleObfuscateError(res, err, "難読化に失敗しました");
  }
});

app.post("/api/admin/fingerprint/identify", requireAuth, (req, res) => {
  if (!isMaintenanceOwnerUser(req.user)) return res.status(404).json({ error: "not found" });
  const content = req.body && typeof req.body.content === "string" ? req.body.content : "";
  if (!content || content.length > 8 * 1024 * 1024) {
    return res.status(400).json({ error: "content is required (max 8MB)", code: "INVALID_CONTENT" });
  }
  const fingerprintId = extractFingerprintId(content);
  if (!fingerprintId) return res.json({ found: false, fingerprintId: null });
  const match = findFingerprint(fingerprintId);
  return res.json({ found: !!match, fingerprintId, match });
});

function parseAllowedPlaceIdInput(body) {
  if (!body || body.allowedPlaceId === undefined) return { ok: true, value: undefined };
  const v = body.allowedPlaceId;
  if (v === null || (typeof v === "string" && v.trim() === "")) return { ok: true, value: null };
  const n = typeof v === "number" ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return { ok: false };
  return { ok: true, value: n };
}

function parseContextPlaceIdInput(body) {
  if (!body || body.contextPlaceId === undefined) return { ok: true, value: undefined };
  const v = normalizeContextPlaceId(body.contextPlaceId);
  if (v === undefined) return { ok: false };
  return { ok: true, value: v };
}

async function createScriptFromRequest(req, res) {
  const body = req.body || {};
  if (typeof body.code !== "string") return res.status(400).json({ error: "Invalid 'code' parameter" });
  if (!checkCodeSize(body.code)) return res.status(413).json({ error: codeTooLargeMessage() });
  const place = parseAllowedPlaceIdInput(body);
  if (!place.ok) return res.status(400).json({ error: "allowedPlaceId は正の整数か空欄で指定してください" });
  const context = parseContextPlaceIdInput(body);
  if (!context.ok) return res.status(400).json({ error: "contextPlaceId は正の整数か空欄で指定してください" });
  try {
    const { result, token, payload, stamp, payloadPad, keyShareId } = await buildPayload({ ...body, contextPlaceId: context.value || undefined }, req.brand);
    const record = createLoaderScript({
      ownerDiscordId: req.user.id,
      ownerName: req.user.username,
      name: typeof body.name === "string" && body.name.trim() ? body.name.trim() : "無題のスクリプト",
      source: body.code,
      storeSource: body.storeSource === true,
      payload,
      payloadStamp: stamp,
      payloadPad,
      keyShareId,
      token,
      preset: result.preset,
      antiTamper: result.antiTamper,
      keyless: body.keyless === true,
      allowedPlaceId: place.value === undefined ? null : place.value,
      contextPlaceId: context.value === undefined ? null : context.value,
    });

    recordObfuscation({ actor: "user", kind: "loader" });
    return res.json({ script: sanitizeScript(record, { includeKeys: true, includeSecret: true }) });
  } catch (err) {
    return handleObfuscateError(res, err, "スクリプト作成に失敗しました");
  }
}

app.post("/api/scripts", requireAuth, requireVerifiedEmail, rateLimit, createScriptFromRequest);

app.post("/api/loader/create", requireAuth, requireVerifiedEmail, rateLimit, createScriptFromRequest);

app.get("/api/scripts/mine", requireAuth, (req, res) => {
  res.json({ scripts: listByOwner(req.user.id) });
});

app.get("/api/access/mine", requireAuth, (req, res) => {
  res.json({ scripts: listRedeemedBy(req.user.id) });
});

const REDEEM_ERRORS = {
  NOT_FOUND: [404, "キーが見つかりませんでした。入力を確認してください。"],
  SCRIPT_NOT_FOUND: [404, "対象のスクリプトが見つかりません。"],
  REVOKED: [400, "このキーは失効しています。"],
  EXPIRED: [400, "このキーは有効期限切れです。"],
  ALREADY_OTHER: [400, "このキーは既に他のユーザーが受け取り済みです。"],
  ALREADY_YOU: [409, "このキーは既にあなたが受け取り済みです。Discord のパネルで「Get Script」ボタンからローダーを取得できます。"],
  KEYLESS: [400, "このスクリプトはキー不要（キーレス）です。キーを受け取る必要はありません。Discord のパネルで「Get Script」ボタンから取得してください。"],
};
app.post("/api/keys/redeem", requireAuth, requireVerifiedEmail, redeemRateLimit, (req, res) => {
  const key = (req.body || {}).key;
  if (typeof key !== "string" || !key.trim()) return res.status(400).json({ error: "キーを入力してください" });
  const result = redeemKey(key, req.user);
  if (!result.ok) {
    const [status, message] = REDEEM_ERRORS[result.code] || [400, "キーを受け取れませんでした。"];
    return res.status(status).json({ error: message, code: result.code });
  }
  res.json({
    ok: true,
    script: sanitizeScript(result.record),
    key: result.key,
  });
});

function handleGetLoader(req, res) {

  const anyRecord = getScript(req.params.id);
  if (anyRecord && anyRecord.keyless === true) {
    if (!isUsable(anyRecord)) return res.status(404).json({ error: "スクリプトが見つかりません" });
    const loaderCode = generateKeylessLoaderCode({
      baseUrl: snippetBaseUrl(req.brand),
      brand: req.brand,
      scriptId: anyRecord.scriptId,
      token: anyRecord.token,
    });
    return res.json({
      loaderCode,
      scriptId: anyRecord.scriptId,
      name: anyRecord.name,
      version: anyRecord.version,
      keyless: true,
    });
  }
  const { record, key, rawKey } = getRawKeyForRedeemedUser(req.params.id, req.user.id);
  if (!record) return res.status(404).json({ error: "スクリプトが見つかりません" });
  if (!key) {
    return res.status(403).json({
      error: "このスクリプトのキーを受け取っていないため、ローダーを取得できません。",
      code: "NO_KEY",
    });
  }
  if (!rawKey) {
    return res.status(500).json({
      error: "キーを復号できませんでした。サーバーの秘密鍵設定を確認してください。",
      code: "KEY_DECRYPT_FAILED",
    });
  }
  const loaderCode = generateLoaderCode({
    baseUrl: snippetBaseUrl(req.brand),
      brand: req.brand,
    scriptId: record.scriptId,
    key: rawKey,
    token: record.token,
  });
  res.json({ loaderCode, scriptId: record.scriptId, name: record.name, version: record.version });
}
app.get("/api/scripts/:id/loader", requireAuth, handleGetLoader);
app.post("/api/scripts/:id/loader", requireAuth, handleGetLoader);

app.post("/api/scripts/:id/reset-hwid", requireAuth, authMutationRateLimit, (req, res) => {
  const result = resetHwidForUser(req.params.id, req.user.id, hwidResetCooldownHours());
  if (!result.ok) {
    if (result.code === "NO_KEY") {
      return res.status(403).json({ error: "このスクリプトのキーを受け取っていません。", code: result.code });
    }
    if (result.code === "NOT_BOUND") {
      return res.status(200).json({
        ok: false,
        code: result.code,
        message: "まだHWID／Robloxユーザーがバインドされていません。初回実行時に自動でバインドされます。",
      });
    }
    if (result.code === "COOLDOWN") {
      return res.status(429).json({
        error: `HWIDリセットはクールダウン中です（あと約${result.remainingHours}時間）。`,
        code: result.code,
        remainingHours: result.remainingHours,
      });
    }
    return res.status(404).json({ error: "スクリプトが見つかりません。", code: result.code });
  }
  res.json({ ok: true, message: "HWIDとRobloxユーザーの紐付けをリセットしました。次回の実行で新しいHWIDとユーザーがバインドされます。" });
});

app.get("/api/scripts/:id", requireAuth, async (req, res) => {
  let record = getScript(req.params.id);
  if (record && String(record.ownerDiscordId) === String(req.user.id)) {
    record = await ensureFreshPayload(record);
  }
  if (!record || String(record.ownerDiscordId) !== String(req.user.id)) {
    return res.status(404).json({ error: "スクリプトが見つからないか、所有者ではありません" });
  }
  const detail = sanitizeScript(record, { includeKeys: true, includeSecret: true });
  detail.source = record.storeSource === true ? record.source : null;

  if (record.keyless === true) {
    detail.distributionSnippet = generateKeylessLoaderCode({
      baseUrl: snippetBaseUrl(req.brand),
      brand: req.brand,
      scriptId: record.scriptId,
    });
  }
  res.json({ script: detail });
});

app.put("/api/scripts/:id", requireAuth, requireVerifiedEmail, rateLimit, async (req, res) => {
  let record = getScript(req.params.id);
  if (!record || String(record.ownerDiscordId) !== String(req.user.id)) {
    return res.status(404).json({ error: "スクリプトが見つからないか、所有者ではありません" });
  }
  record = await ensureFreshPayload(record);
  const body = req.body || {};
  const place = parseAllowedPlaceIdInput(body);
  if (!place.ok) return res.status(400).json({ error: "allowedPlaceId は正の整数か空欄で指定してください" });
  const context = parseContextPlaceIdInput(body);
  if (!context.ok) return res.status(400).json({ error: "contextPlaceId は正の整数か空欄で指定してください" });

  const hasCode = typeof body.code === "string" && body.code.length > 0;
  if (hasCode && !checkCodeSize(body.code)) return res.status(413).json({ error: codeTooLargeMessage() });

  const wantStoreSource = typeof body.storeSource === "boolean" ? body.storeSource : undefined;
  const storedSource = record.storeSource === true && typeof record.source === "string" && record.source ? record.source : null;
  if (wantStoreSource === true && !hasCode && !storedSource) {
    return res.status(400).json({ error: "ソース保存をONにするにはコードの入力が必要です", code: "STORE_SOURCE_REQUIRES_CODE" });
  }
  const rebuildCode = hasCode ? body.code : storedSource;
  const canRebuild = !!rebuildCode;
  if (!canRebuild && context.value !== undefined && context.value !== (record.contextPlaceId || null)) {
    return res.status(400).json({ error: "contextPlaceId の変更にはコードの再入力が必要です", code: "CONTEXT_REQUIRES_CODE" });
  }
  const wantAntiTamper = typeof body.antiTamper === "boolean" ? body.antiTamper : undefined;
  if (!canRebuild && wantAntiTamper !== undefined && wantAntiTamper !== (record.antiTamper !== false)) {
    return res.status(400).json({ error: "AntiTamper 設定の変更にはコードの再入力が必要です", code: "ANTITAMPER_REQUIRES_CODE" });
  }

  const wantPresetRaw = typeof body.preset === "string" ? body.preset : undefined;
  if (!canRebuild && wantPresetRaw !== undefined &&
      (wantPresetRaw === "performance" ? "performance" : "maximum") !== (record.preset || "maximum")) {
    return res.status(400).json({ error: "プリセット変更にはコードの再入力が必要です", code: "PRESET_REQUIRES_CODE" });
  }
  try {
    let payloadFields = {};
    const settingsChanged =
      (wantAntiTamper !== undefined && wantAntiTamper !== (record.antiTamper !== false)) ||
      (wantPresetRaw !== undefined && (wantPresetRaw === "performance" ? "performance" : "maximum") !== (record.preset || "maximum")) ||
      (context.value !== undefined && context.value !== (record.contextPlaceId || null));
    if (hasCode || (settingsChanged && canRebuild)) {
      const wantPreset = typeof body.preset === "string" ? body.preset : (record.preset || "maximum");
      const built = await buildPayload({ code: rebuildCode, preset: wantPreset, antiTamper: wantAntiTamper === undefined ? (record.antiTamper !== false) : wantAntiTamper, contextPlaceId: context.value === undefined ? (record.contextPlaceId || undefined) : (context.value || undefined) }, req.brand, { keyShareId: record.keyShareId || undefined });
      payloadFields = {
        payload: built.payload,
        payloadStamp: built.stamp,
        payloadPad: built.payloadPad,
        keyShareId: built.keyShareId,
        token: built.token,
        preset: built.result.preset,
        antiTamper: built.result.antiTamper,
      };
    }
    const updated = updateLoaderScript(req.params.id, req.user.id, {
      name: body.name,
      source: hasCode ? body.code : undefined,
      storeSource: wantStoreSource,
      ...payloadFields,
      keyless: typeof body.keyless === "boolean" ? body.keyless : undefined,
      allowedPlaceId: place.value,
      contextPlaceId: context.value,
    });
    if (!updated.ok) return res.status(400).json({ error: "更新に失敗しました", code: updated.code });
    if (hasCode) recordObfuscation({ actor: "user", kind: "loader" });
    res.json({ script: sanitizeScript(updated.record, { includeKeys: true, includeSecret: true }) });
  } catch (err) {
    handleObfuscateError(res, err, "スクリプト更新に失敗しました");
  }
});

app.delete("/api/scripts/:id", requireAuth, requireVerifiedEmail, authMutationRateLimit, (req, res) => {
  const ok = deleteScript(req.params.id, req.user.id);
  if (!ok) return res.status(404).json({ error: "スクリプトが見つからないか、所有者ではありません" });
  res.json({ ok: true });
});

app.post("/api/scripts/:id/keys", requireAuth, requireVerifiedEmail, authMutationRateLimit, (req, res) => {
  const body = req.body || {};
  const count = body.count === undefined ? 1 : Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > 20) {
    return res.status(400).json({ error: "count は 1〜20 の整数で指定してください" });
  }
  let expiresInDays = null;
  if (body.expiresInDays !== undefined && body.expiresInDays !== null) {
    expiresInDays = Number(body.expiresInDays);
    if (!Number.isFinite(expiresInDays) || expiresInDays < 1 || expiresInDays > 3650) {
      return res.status(400).json({ error: "expiresInDays は 1〜3650 で指定してください" });
    }
  }
  const result = createKeys(req.params.id, req.user.id, { count, expiresInDays, brand: req.brand });
  if (!result.ok) {
    const status = result.code === "FORBIDDEN" ? 403 : 404;
    return res.status(status).json({ error: "キーを発行できませんでした", code: result.code });
  }
  res.json({ keys: result.rawKeys });
});

app.get("/api/scripts/:id/keys", requireAuth, (req, res) => {
  const record = getScript(req.params.id);
  if (!record || String(record.ownerDiscordId) !== String(req.user.id)) {
    return res.status(404).json({ error: "スクリプトが見つからないか、所有者ではありません" });
  }
  res.json({ keys: record.keys.map((k) => sanitizeKey(k, record.scriptId)) });
});

app.post("/api/scripts/:id/keys/:keyId/revoke", requireAuth, authMutationRateLimit, (req, res) => {
  const result = revokeKey(req.params.id, req.params.keyId, req.user.id);
  if (!result.ok) {
    const status = result.code === "FORBIDDEN" ? 403 : 404;
    return res.status(status).json({ error: "キーを失効できませんでした", code: result.code });
  }
  res.json({ ok: true });
});

app.post("/api/scripts/:id/keys/:keyId/reset-hwid", requireAuth, authMutationRateLimit, (req, res) => {
  const result = resetHwidByOwner(req.params.id, req.params.keyId, req.user.id);
  if (!result.ok) {
    const status = result.code === "FORBIDDEN" ? 403 : 404;
    return res.status(status).json({ error: "HWIDをリセットできませんでした", code: result.code });
  }
  res.json({ ok: true });
});

function effectiveBaseUrl(req) {
  if (req.brand === "luarmor") {
    const lua = (configGet("LUARMOR_BASE_URL", "") || "").replace(/\/+$/, "");
    if (lua) return lua;
    if (IS_LUARMOR_MODE) {
      const configured = (configGet("BASE_URL", "") || "").replace(/\/+$/, "");
      if (configured) return configured;
    }
    return "https://api.luarmor.fun";
  }
  if (DISPLAY_BASE_URL) return DISPLAY_BASE_URL;
  const configured = (configGet("BASE_URL", "") || "").replace(/\/+$/, "");
  if (configured) return configured;
  return `${req.protocol}://${req.get("host")}`;
}

function snippetBaseUrl(brand) {
  if (normalizeBrand(brand) === "luarmor") {
    return (configGet("LUARMOR_BASE_URL", "") || "").replace(/\/+$/, "") || "https://api.luarmor.fun";
  }
  if (!IS_LUARMOR_MODE && DISPLAY_BASE_URL) return DISPLAY_BASE_URL;
  return BASE_URL;
}

function requireRobloxUA(req, res, next) {
  const ua = String(req.get("user-agent") || "");
  if (/roblox/i.test(ua)) return next();
  return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
}

function sendBootstrap(req, res) {
  res
    .type("text/plain")
    .setHeader("Cache-Control", "no-cache")
    .send(generateBootstrapLoader({
      brand: req.brand,
      baseUrl: effectiveBaseUrl(req),

      workerBaseUrl: configGet("WORKER_BASE_URL", ""),

      wsTunnel: getBool("WS_TUNNEL_ENABLED", false),
    }));
}

app.get("/robots.txt", (req, res) => {
  const base = (DISPLAY_BASE_URL || "").replace(/\/+$/, "");
  res
    .type("text/plain")
    .send(`User-agent: *\nAllow: /\n\nSitemap: ${base}/sitemap.xml\n`);
});

app.get("/sitemap.xml", (req, res) => {
  const base = (DISPLAY_BASE_URL || "").replace(/\/+$/, "");
  const pages = [
    ["/", "1.0", "weekly"],
    ["/how", "0.8", "monthly"],
    ["/platforms", "0.8", "monthly"],
    ["/pricing", "0.7", "monthly"],
    ["/trust", "0.7", "monthly"],
  ];
  const lastmod = "2026-12-29";
  const body =
    `<?xml version="1.0" encoding="UTF-8"?>\n` +
    `<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n` +
    pages.map(([path, priority, changefreq]) =>
      `  <url><loc>${base}${path}</loc><lastmod>${lastmod}</lastmod><changefreq>${changefreq}</changefreq><priority>${priority}</priority></url>\n`).join("") +
    `</urlset>\n`;
  res.type("application/xml").send(body);
});

app.get("/fe2b51195e9e01bf1df51ef6da88a708.txt", (req, res) => {
  res.type("text/plain").send("fe2b51195e9e01bf1df51ef6da88a708");
});

function isRobloxUA(req) {
  return /roblox/i.test(String(req.get("user-agent") || ""));
}

app.get("/loader", (req, res) => {
  if (isRobloxUA(req)) return sendBootstrap(req, res);
  return res.type("text/html").send(renderLoaderPage(`${effectiveBaseUrl(req)}/loader`, req.brand));
});

app.get("/files/v4/loaders/:file", async (req, res) => {
  const m = /^([a-f0-9]{32})\.lua$/.exec(String(req.params.file || ""));
  if (!m) return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
  let record = listAllScripts().find((r) => isUsable(r) && loaderFileName(r.scriptId) === m[1]);
  if (!record) return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
  if (isRobloxUA(req)) {

    record = await ensureFreshPayload(record);
    if (isPerformanceRecord(record)) {

      return res
        .type("text/plain")
        .setHeader("Cache-Control", "no-cache")
        .send(buildPerformanceLoader({ brand: req.brand, baseUrl: effectiveBaseUrl(req), payload: record.payload, scriptId: record.scriptId, keyShareId: record.keyShareId || null }));
    }
    return sendBootstrap(req, res);
  }
  return res.type("text/html").send(renderLoaderPage(`${effectiveBaseUrl(req)}/files/v4/loaders/${m[1]}.lua`, req.brand));
});

app.get("/api/loader/gate", requireRobloxUA, (req, res) => {
  const keyParam = String(req.query.key || "").trim();
  if (!keyParam) return res.type("text/plain").send("--SKERROR: verification failed");
  const gate = issueGate(clientIp(req), keyParam);
  return res.type("text/plain").send(`--SKGATE:${gate}`);
});

app.get("/api/loader/probe", requireRobloxUA, (req, res) => {
  const ts = String(req.query.ts || "");
  if (!probeTimestampFresh(ts)) return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
  return res.type("text/plain").send(`--SKPROBE:${ts}.${probeSignature(ts)}`);
});

const loaderTickets = new Map();

const TICKET_TTL_MS = 180_000;

function pruneTickets() {
  const now = Date.now();
  for (const [k, v] of loaderTickets.entries()) {
    if (v.expiresAt <= now) loaderTickets.delete(k);
  }
}

async function resolveIdentityVerification(peeked, identity) {
  const idn = normalizeIdentity(identity);
  if (!idn || !peeked || !peeked.key) return { deny: false, verifiedName: null };
  const key = peeked.key;
  const alreadyVerified =
    key.boundUserId &&
    String(key.boundUserId) === idn.uid &&
    key.verifiedUserName &&
    String(key.verifiedUserName).toLowerCase() === idn.uname.toLowerCase();
  if (alreadyVerified) return { deny: false, verifiedName: key.verifiedUserName };
  const r = await verifyRobloxUser(idn.uid, idn.uname);
  if (r.status === "mismatch") {
    noteDeliveryFailure(peeked.record.scriptId, key.id);
    return { deny: true, verifiedName: null };
  }
  if (r.status === "verified") return { deny: false, verifiedName: r.name };
  return { deny: false, verifiedName: null };
}

async function resolveLoaderAuth(req, opts = {}) {
  const keyParam = String(req.query.key || "").trim();
  const hwidParam = typeof req.query.hwid === "string" ? req.query.hwid : "";
  const identity = {
    uid: typeof req.query.uid === "string" ? req.query.uid : "",
    uname: typeof req.query.uname === "string" ? req.query.uname : "",
  };
  const jobIdParam = typeof req.query.jobId === "string" ? req.query.jobId : "";
  const placeIdParam = typeof req.query.placeId === "string" ? req.query.placeId : "";
  if (!keyParam) return { error: "invalid key" };
  const gateIp = clientIp(req);
  if (opts.requireGate !== false && !verifyGate(gateIp, keyParam, String(req.query.gate || ""))) {
    return { error: "verification failed" };
  }
  let record = null;
  let keyId = null;
  const maybeKeyless = getScript(keyParam.toLowerCase());
  if (maybeKeyless && maybeKeyless.keyless === true) {
    const r = validateKeylessRawAccess(maybeKeyless.scriptId, { placeId: placeIdParam });
    if (!r.ok) {
      if (r.reason === "PLACE_MISMATCH") return { error: "place mismatch" };
      return { error: "invalid key" };
    }
    record = r.record;
  } else {
    const peeked = peekKeyByRawKey(keyParam);
    if (peeked && isKeyDeliveryLocked(peeked.key)) return { error: "key temporarily locked" };
    const verify = await resolveIdentityVerification(peeked, identity);
    if (verify.deny) return { error: "user mismatch (use Reset HWID)" };
    const result = validateRawAccessByKey(keyParam, hwidParam, identity, {
      placeId: placeIdParam,
      verifiedName: verify.verifiedName,
    });
    if (!result.ok) {
      if (result.reason === "HWID_MISSING") return { error: "hwid required" };
      if (result.reason === "HWID_MISMATCH") return { error: "hwid mismatch (use Reset HWID)" };
      if (result.reason === "USER_MISMATCH" || result.reason === "USER_MISSING") return { error: "user mismatch (use Reset HWID)" };
      if (result.reason === "KEY_NOT_REDEEMED") return { error: "key not redeemed" };
      if (result.reason === "KEY_LOCKED") return { error: "key temporarily locked" };
      if (result.reason === "PLACE_MISMATCH") return { error: "place mismatch" };
      return { error: "invalid key" };
    }
    record = result.record;
    keyId = result.key ? result.key.id : null;
  }
  return { record, keyId, identity, hwid: hwidParam, jobId: jobIdParam, placeId: placeIdParam, gateIp };
}

app.get("/api/loader/verify", requireRobloxUA, async (req, res) => {
  const fail = (msg) => res.type("text/plain").send(`--SKERROR: ${msg}`);
  const auth = await resolveLoaderAuth(req);
  if (auth.error) return fail(auth.error);
  const record = await ensureFreshPayload(auth.record);
  if (!isDeliverablePayload(record)) return fail(LEGACY_PAYLOAD_ERROR);
  return res.type("text/plain").send("--SKOK");
});

app.get("/api/loader/ticket", requireRobloxUA, async (req, res) => {
  const fail = (msg) => res.type("text/plain").send(`--SKERROR: ${msg}`);
  const auth = await resolveLoaderAuth(req);
  if (auth.error) return fail(auth.error);
  let record = auth.record;
  const ticketKeyId = auth.keyId;
  const identity = auth.identity;
  const hwidParam = auth.hwid;
  const jobIdParam = auth.jobId;
  const placeIdParam = auth.placeId;
  const gateIp = auth.gateIp;

  pruneTickets();
  const ticket = randomBytes(32).toString("hex");

  const chal = randomBytes(16).toString("hex");

  record = await ensureFreshPayload(record);
  if (!isDeliverablePayload(record)) return fail(LEGACY_PAYLOAD_ERROR);
  if (isPerformanceRecord(record)) {
    return fail("this script uses the Performance loader; re-copy its loader snippet");
  }
  const stamp = record.payloadStamp || currentPayloadStamp();

  const material = newChaChaMaterial();
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const v2 = req.query.v === "2";
  const antiTamperOn = record.antiTamper !== false;
  loaderTickets.set(ticket, {
    v2,
    antiTamper: antiTamperOn,
    scriptId: record.scriptId,
    expiresAt: Date.now() + TICKET_TTL_MS,
    key: material.key,
    nonce: material.nonce,
    serverShareHex: serverShare.toString("hex"),

    keyId: ticketKeyId,
    hwid: hwidParam,
    uid: identity.uid,
    uname: identity.uname,
    ua: String(req.get("user-agent") || ""),
    jobId: jobIdParam,
    placeId: placeIdParam,
    chal,
    stamp,

    gateIp,
  });

  let guardLines;
  try {
    guardLines = antiTamperOn
      ? guardTicketLines(encryptGuard(v2 ? await guardPackageJob() : await guardPlainJob(), localShare, stamp))
      : ["--SKATTEST:0"];
  } catch (err) {

    console.error("[SK] guard generation failed:", err && err.message ? err.message : err);
    loaderTickets.delete(ticket);
    return fail("verification failed");
  }
  return res
    .type("text/plain")
    .send(`--SKTICKET:/x/${ticket}\n--SKKEY:${localShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCHAL:${chal}\n--SKSTAMP:${stamp}\n${guardLines.join("\n")}`);
});

app.get("/x/:ticket", requireRobloxUA, async (req, res) => {
  const entry = loaderTickets.get(req.params.ticket);
  if (entry) loaderTickets.delete(req.params.ticket);
  if (!entry || entry.expiresAt <= Date.now()) {
    return res.type("text/plain").send("--SKERROR: link expired or already used");
  }

  const q = (name) => (typeof req.query[name] === "string" ? req.query[name] : "");
  const quid = q("uid").trim();
  const quname = q("uname").trim();
  if (quid !== String(entry.uid || "") || quname.toLowerCase() !== String(entry.uname || "").toLowerCase()) {
    if (entry.keyId) noteDeliveryFailure(entry.scriptId, entry.keyId);
    return res.type("text/plain").send("--SKERROR: user mismatch");
  }
  const expectedProof = fnv1a32Hex(`${entry.chal}|${entry.hwid || ""}|${entry.uid || ""}`);
  const tupleOk =
    q("hwid") === String(entry.hwid || "") &&
    q("jobId") === String(entry.jobId || "") &&
    q("placeId") === String(entry.placeId || "") &&
    String(req.get("user-agent") || "") === String(entry.ua || "") &&
    q("proof") === expectedProof &&

    (typeof entry.gateIp !== "string" || entry.gateIp === "" || clientIp(req) === entry.gateIp);

  const atRaw = q("at");

  const oracle = getOracle();
  const geoOk = validateGeoAttest(q("geo"), oracle);
  const efpOk = validateErrorFingerprints(q("efp"), oracle);
  const attestOk =
    entry.antiTamper === false ||
    (/^\d{1,10}$/.test(atRaw) &&
    Number(atRaw) === 0 &&
    typeof entry.stamp === "string" &&
    entry.stamp !== "" &&
    q("stamp") === entry.stamp &&
    geoOk &&
    efpOk);
  if (!tupleOk || !attestOk) {
    if (entry.keyId) {

      if (!attestOk) noteAttestationFailure(entry.scriptId, entry.keyId);
      else noteDeliveryFailure(entry.scriptId, entry.keyId);
    }
    return res.type("text/plain").send("--SKERROR: verification failed");
  }
  let record = getScript(entry.scriptId);
  if (!record || !isUsable(record)) {
    return res.type("text/plain").send("--SKERROR: script unavailable");
  }
  record = await ensureFreshPayload(record);
  return sendPayload(res, record, { key: entry.key, nonce: entry.nonce }, {
    v2: entry.v2 === true,
    shareHex: entry.serverShareHex,

    ...(entry.antiTamper === false ? {} : { stage2: {
      scriptId: entry.scriptId,
      keyId: entry.keyId || "",
      stamp: entry.stamp,
      hwid: entry.hwid || "",
      stage1Mask: 0,
    } }),

    keyId: entry.keyId || null,
    userId: entry.uid || null,
    chal: entry.chal,
    ...(Number.isInteger(record.payloadPad)
      ? { vmDelta: (record.payloadPad ^ fnv1a32(entry.chal)) >>> 0 }
      : {}),
  });
});

app.get("/api/loader/stage2", requireRobloxUA, (req, res) => {
  const q = (name) => (typeof req.query[name] === "string" ? req.query[name] : "");
  const result = validateStage2Report({
    id: q("id"),
    mask: q("mask"),
    chain: q("chain"),
    hwid: q("hwid"),
    proof: q("proof"),
    beat: q("beat"),
    codes: q("codes"),
  });
  if ((result.outcome === "fail" || result.missedFailure) && result.keyId) {
    noteAttestationFailure(result.scriptId, result.keyId);
  }
  return res.type("text/plain").send("--SKOK");
});

app.get("/api/loader/payload", requireRobloxUA, async (req, res) => {
  const keyParam = String(req.query.key || "").trim();
  const hwidParam = typeof req.query.hwid === "string" ? req.query.hwid : "";
  const identity = {
    uid: typeof req.query.uid === "string" ? req.query.uid : "",
    uname: typeof req.query.uname === "string" ? req.query.uname : "",
  };
  const placeIdParam = typeof req.query.placeId === "string" ? req.query.placeId : "";
  const fail = (status, msg) => res.type("text/plain").send(`--SKERROR: ${msg}`);
  if (!keyParam) return fail(404, "invalid key");

  const maybeKeyless = getScript(keyParam.toLowerCase());
  if (maybeKeyless && maybeKeyless.keyless === true) {
    const r = validateKeylessRawAccess(maybeKeyless.scriptId, { placeId: placeIdParam });
    if (!r.ok) {
      console.warn(`[SK] payload denied (keyless) script=${maybeKeyless.scriptId} reason=${r.reason}`);
      if (r.reason === "PLACE_MISMATCH") return fail(200, "place mismatch");
      return fail(200, "invalid key");
    }
    const freshKeyless = await ensureFreshPayload(r.record);
    if (!isDeliverablePayload(freshKeyless)) return fail(200, LEGACY_PAYLOAD_ERROR);
    if (isPerformanceRecord(freshKeyless)) {
      return res.type("text/plain").setHeader("Cache-Control", "no-cache")
        .send(buildPerformanceLoader({ brand: req.brand, baseUrl: effectiveBaseUrl(req), payload: freshKeyless.payload, scriptId: freshKeyless.scriptId, keyShareId: freshKeyless.keyShareId || null }));
    }
    return sendPayload(res, freshKeyless, null, { v2: req.query.v === "2" });
  }

  const peeked = peekKeyByRawKey(keyParam);
  if (peeked && isKeyDeliveryLocked(peeked.key)) return fail(200, "key temporarily locked");
  const verify = await resolveIdentityVerification(peeked, identity);
  if (verify.deny) return fail(200, "user mismatch");
  const result = validateRawAccessByKey(keyParam, hwidParam, identity, {
    placeId: placeIdParam,
    verifiedName: verify.verifiedName,
  });
  if (!result.ok) {
    if (result.reason === "HWID_MISSING") return fail(200, "hwid required");
    if (result.reason === "KEY_LOCKED") return fail(200, "key temporarily locked");
    if (result.reason === "PLACE_MISMATCH") return fail(200, "place mismatch");
    console.warn(`[SK] payload denied reason=${result.reason}`);
    return fail(200, "invalid key");
  }
  const freshKeyed = await ensureFreshPayload(result.record);
  if (!isDeliverablePayload(freshKeyed)) return fail(200, LEGACY_PAYLOAD_ERROR);
  if (isPerformanceRecord(freshKeyed)) {
    return res.type("text/plain").setHeader("Cache-Control", "no-cache")
      .send(buildPerformanceLoader({ brand: req.brand, baseUrl: effectiveBaseUrl(req), payload: freshKeyed.payload, scriptId: freshKeyed.scriptId, keyShareId: freshKeyed.keyShareId || null }));
  }
  return sendPayload(res, freshKeyed, null, { v2: req.query.v === "2", keyId: result.key ? result.key.id : null, userId: identity.uid || null });
});

app.get("/api/scripts/:id/raw", requireRobloxUA, async (req, res) => {
  const identity = {
    uid: typeof req.query.uid === "string" ? req.query.uid : "",
    uname: typeof req.query.uname === "string" ? req.query.uname : "",
  };
  const placeIdParam = typeof req.query.placeId === "string" ? req.query.placeId : "";
  let verifiedName = null;
  const peeked = peekKeyInScript(req.params.id, req.query.key);
  if (!(peeked && isKeyDeliveryLocked(peeked.key))) {
    const verify = await resolveIdentityVerification(peeked, identity);
    if (verify.deny) {
      console.warn(`[SK] raw denied script=${req.params.id} reason=USER_MISMATCH_API`);
      return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
    }
    verifiedName = verify.verifiedName;
  }
  const result = validateRawAccess(req.params.id, req.query.key, req.query.hwid, identity, {
    placeId: placeIdParam,
    verifiedName,
  });
  if (!result.ok) {
    if (result.reason === "HWID_MISSING") {
      return res.status(400).type("text/plain").send(hwidRequiredTextFor(req.brand));
    }
    console.warn(`[SK] raw denied script=${req.params.id} reason=${result.reason}`);
    return res.status(404).type("text/plain").send(notFoundTextFor(req.brand));
  }
  const rawRecord = await ensureFreshPayload(result.record);
  if (!isDeliverablePayload(rawRecord)) {
    return res.type("text/plain").send(`--SKERROR: ${LEGACY_PAYLOAD_ERROR}`);
  }
  if (isPerformanceRecord(rawRecord)) {
    return res.type("text/plain").setHeader("Cache-Control", "no-cache")
      .send(buildPerformanceLoader({ brand: req.brand, baseUrl: effectiveBaseUrl(req), payload: rawRecord.payload, scriptId: rawRecord.scriptId, keyShareId: rawRecord.keyShareId || null }));
  }

  return sendPayload(res, rawRecord, null, { v2: req.query.v === "2", keyId: result.key ? result.key.id : null, userId: identity.uid || null });
});

const filekeyHits = new Map();
function filekeyRateOk(keyName, limit, windowMs = 600_000) {
  const now = Date.now();
  const e = filekeyHits.get(keyName);
  if (!e || e.resetAt <= now) {
    filekeyHits.set(keyName, { count: 1, resetAt: now + windowMs });
    return true;
  }
  e.count += 1;
  return e.count <= limit;
}

app.get("/api/filekey", requireRobloxUA, (req, res) => {
  const fileId = String(req.query.file || "");
  if (!filekeyRateOk(`ip:${req.ip}`, 600) || (fileId && !filekeyRateOk(`file:${fileId}`, 240))) {
    return res.status(429).type("text/plain").send("--SKERROR: unavailable");
  }

  const r = fetchFileKey({ fileId, token: req.query.token, hwid: req.query.hwid, at: req.query.at, stamp: req.query.stamp, geo: req.query.geo, efp: req.query.efp, currentStamp: currentPayloadStamp() });
  if (!r.ok) {
    console.warn(`[SK] filekey denied file=${fileId} reason=${r.reason}`);
    return res.status(404).type("text/plain").send("--SKERROR: unavailable");
  }
  return res.type("text/plain").send(`--SKSHARE:${r.shareHex}\n--SKNONCE:${r.nonceHex}`);
});

function keyshareDenied(req, res, kind, id, reason) {
  console.warn(`[SK] keyshare denied kind=${kind || "-"} id=${id || "-"} reason=${reason}`);
  return res.status(404).type("text/plain").setHeader("Cache-Control", "no-store").send("--SKERROR: unavailable");
}

function handleKeyshareChallenge(req, res) {
  const kind = typeof req.query.kind === "string" ? req.query.kind : "";
  const id = normalizeShareId(req.query.id);
  if (!isValidKind(kind) || !id) return keyshareDenied(req, res, kind, id, "BAD_KIND_ID");
  const seg = normalizeSegment(req.query.s, req.query.n);
  if ((req.query.s !== undefined || req.query.n !== undefined) && !seg) {
    return keyshareDenied(req, res, kind, id, "BAD_SEGMENT_INDEX");
  }
  if (!filekeyRateOk(`keyshare-chal-ip:${req.ip}`, 600) || !filekeyRateOk(`keyshare-chal-id:${id}`, 600)) {
    return keyshareDenied(req, res, kind, id, "RATE_LIMITED");
  }
  let challenge;
  try {
    challenge = issueChallenge({ kind, id, segIndex: seg?.segIndex, segCount: seg?.segCount });
  } catch (err) {
    return keyshareDenied(req, res, kind, id, `ISSUE_FAILED:${err.message}`);
  }
  return res.type("text/plain").setHeader("Cache-Control", "no-store").send(`--SKCHAL:${challenge}`);
}

async function handleKeyshareFetch(req, res) {
  const kind = typeof req.query.kind === "string" ? req.query.kind : "";
  const id = normalizeShareId(req.query.id);
  if (!isValidKind(kind) || !id) return keyshareDenied(req, res, kind, id, "BAD_KIND_ID");
  if (!filekeyRateOk(`keyshare-ip:${req.ip}`, 600) || !filekeyRateOk(`keyshare-id:${id}`, 600)) {
    return keyshareDenied(req, res, kind, id, "RATE_LIMITED");
  }
  const q = (name) => (typeof req.query[name] === "string" ? req.query[name] : "");
  const hwid = q("hwid");
  const uid = q("uid");
  const jobId = q("jobId");
  const placeId = q("placeId");
  const seg = normalizeSegment(req.query.s, req.query.n);
  if ((req.query.s !== undefined || req.query.n !== undefined) && !seg) {
    return keyshareDenied(req, res, kind, id, "BAD_SEGMENT_INDEX");
  }

  if (seg && seg.segIndex > 0 &&
      !verifyChainToken(q("prev"), { kind, id, segIndex: seg.segIndex, segCount: seg.segCount, prevNonce: q("pn") || undefined })) {
    return keyshareDenied(req, res, kind, id, "BAD_CHAIN");
  }

  let secret = null;
  if (kind === "loader-perf") {
    if (!q("key").trim()) return keyshareDenied(req, res, kind, id, "KEY_MISSING");
  } else {
    secret = normalizeShareToken(q("token"));
    if (!secret) return keyshareDenied(req, res, kind, id, "BAD_TOKEN");
  }

  const chal = verifyChallenge(q("chal"), { kind, id, segIndex: seg?.segIndex, segCount: seg?.segCount });
  if (!chal.ok) return keyshareDenied(req, res, kind, id, `CHALLENGE_${chal.reason}`);
  if (!verifyProof(q("proof"), { nonce: chal.nonce, hwid, uid, jobId, segIndex: seg?.segIndex, segCount: seg?.segCount })) {
    return keyshareDenied(req, res, kind, id, "BAD_PROOF");
  }

  if (kind === "loader-perf") {

    const auth = await resolveLoaderAuth(req, { requireGate: false });
    if (auth.error) return keyshareDenied(req, res, kind, id, `AUTH:${auth.error}`);
    const recordShareId = normalizeShareId(auth.record && auth.record.keyShareId);
    if (!recordShareId || recordShareId !== id) {

      return keyshareDenied(req, res, kind, id, "SHARE_ID_MISMATCH");
    }
    secret = id;
  }

  let share;
  try {
    share = buildShareResponse({ kind, id, secret, nonce: chal.nonce, hwid, uid, jobId, placeId, segIndex: seg?.segIndex, segCount: seg?.segCount, bindChainNonce: req.query.pn !== undefined });
  } catch (err) {
    return keyshareDenied(req, res, kind, id, `DERIVE_FAILED:${err.message}`);
  }

  const notice = req.brand === "luarmor"
    ? "-- Luarmor: key material for the licensed script only."
    : "-- DT // FUSCATOR: key material for the licensed script only.";
  return res
    .type("text/plain")
    .setHeader("Cache-Control", "no-store")
    .send(`--SKSHARE:${share.maskedHex}\n--SKCHECK:${share.check}${share.next ? `\n--SKNEXT:${share.next}` : ""}\n${notice}`);
}

app.get("/api/keyshare/challenge", requireRobloxUA, handleKeyshareChallenge);
app.get("/api/keyshare", requireRobloxUA, handleKeyshareFetch);

app.get("/r/:seg", requireRobloxUA, (req, res) => {
  const kind = typeof req.query.kind === "string" ? req.query.kind : "";
  const id = normalizeShareId(req.query.id);
  const seg = typeof req.params.seg === "string" ? req.params.seg : "";
  let expected = null;
  if (isValidKind(kind) && id && /^[a-f0-9]{16}$/.test(seg)) {
    try {
      expected = pathSegment({ kind, id });
    } catch {
      expected = null;
    }
  }
  const segOk = expected !== null
    && seg.length === expected.length
    && timingSafeEqual(Buffer.from(seg, "utf8"), Buffer.from(expected, "utf8"));
  if (!segOk) return keyshareDenied(req, res, kind, id, "BAD_SEGMENT");
  if (req.query.m === "c") return handleKeyshareChallenge(req, res);
  if (req.query.m === "f") return handleKeyshareFetch(req, res);
  return keyshareDenied(req, res, kind, id, "BAD_MODE");
});

app.get("/api/files/mine", requireAuth, (req, res) => {
  res.json({ files: listFileKeysByOwner(req.user.id) });
});

app.post("/api/files/:fileId/revoke", requireAuth, authMutationRateLimit, (req, res) => {
  const ok = revokeFileKey(String(req.params.fileId || ""), req.user.id);
  if (!ok) return res.status(404).json({ error: "ファイルが見つかりません" });
  res.json({ ok: true });
});

const LUARMOR_PANEL_PAGE = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex, nofollow">
<title>Luarmor Panel</title>
<style>
:root{color-scheme:light;--bg:#f6f8fc;--panel:#fff;--panel2:#eef2fa;--line:#dde4f0;--line2:#c6d2e6;--text:#17233b;--muted:#4c5a72;--faint:#7c8aa3;--accent:#3157d5;--accent-dim:#dbe5fb;--ok:#178a5f;--warn:#a86a12;--err:#c0392b;--mono:ui-monospace,"SF Mono",SFMono-Regular,Menlo,Consolas,monospace;--sans:-apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,"Hiragino Sans","Noto Sans JP",sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--text);font-family:var(--sans);font-size:15px;line-height:1.6;-webkit-font-smoothing:antialiased}
a{color:var(--accent);text-decoration:none}
a:hover{text-decoration:underline}
.wrap{max-width:1120px;margin:0 auto;padding:0 20px 64px}
.topbar{display:flex;align-items:center;gap:16px;padding:14px 0;border-bottom:1px solid var(--line);flex-wrap:wrap}
.brand{font-family:var(--mono);font-weight:700;letter-spacing:.04em;font-size:16px}
.brand small{display:block;font-size:9.5px;letter-spacing:.28em;color:var(--faint);font-weight:400}
.topbar nav{margin-left:auto;display:flex;gap:16px;font-size:13.5px}
h1{font-size:26px;margin:28px 0 4px}
.lead{color:var(--muted);margin:0 0 20px;font-size:14px}
.layout{display:grid;grid-template-columns:300px 1fr;gap:20px;align-items:start}
@media(max-width:820px){.layout{grid-template-columns:1fr}}
.card{border:1px solid var(--line);border-radius:12px;background:var(--panel);box-shadow:0 1px 3px rgba(23,35,59,.06);padding:20px;margin:0 0 20px}
.card h2{font-size:16px;margin:0 0 14px}
.card h3{font-size:14px;margin:22px 0 10px}
.script-btn{display:block;width:100%;text-align:left;background:var(--panel);border:1px solid var(--line);border-radius:9px;padding:11px 13px;margin:0 0 9px;cursor:pointer;font-family:var(--sans);color:var(--text)}
.script-btn:hover{border-color:var(--accent)}
.script-btn.active{border-color:var(--accent);background:var(--panel2)}
.script-btn b{display:block;font-size:14px;word-break:break-word}
.script-btn span{display:block;font-size:12px;color:var(--muted);font-family:var(--mono)}
.meta{display:grid;grid-template-columns:repeat(auto-fit,minmax(150px,1fr));gap:10px;margin:0 0 6px}
.meta div{background:var(--panel2);border:1px solid var(--line);border-radius:8px;padding:9px 12px}
.meta dt{font-size:11px;letter-spacing:.12em;color:var(--faint);font-family:var(--mono);text-transform:uppercase}
.meta dd{margin:2px 0 0;font-size:13.5px;word-break:break-all}
.row{display:flex;gap:10px;flex-wrap:wrap;align-items:end;margin:0 0 12px}
.field{display:flex;flex-direction:column;gap:5px;font-size:13px;color:var(--muted)}
.field.grow{flex:1;min-width:180px}
.field.small{width:140px}
input[type="text"],input[type="number"]{background:var(--bg);border:1px solid var(--line2);border-radius:7px;color:var(--text);padding:8px 11px;font-size:14px;font-family:var(--sans);width:100%}
input:focus,textarea:focus{outline:1px solid var(--accent)}
textarea{width:100%;background:var(--bg);border:1px solid var(--line2);border-radius:7px;color:var(--text);padding:10px 12px;font-family:var(--mono);font-size:12.5px;min-height:84px;resize:vertical}
.btn{background:var(--panel2);color:var(--text);border:1px solid var(--line2);border-radius:7px;padding:8px 16px;font-size:13.5px;cursor:pointer;font-family:var(--sans)}
.btn:hover{border-color:var(--faint)}
.btn:disabled{opacity:.45;cursor:default}
.btn.primary{background:var(--accent);border-color:var(--accent);color:#fff;font-weight:600}
.btn.primary:hover{background:#2648b8}
.btn.danger{color:var(--err);border-color:#e5b4ae;background:var(--panel)}
.btn.small{padding:4px 10px;font-size:12.5px}
.check{display:flex;gap:8px;align-items:center;font-size:13.5px;color:var(--muted);cursor:pointer;padding-bottom:9px}
.check input{accent-color:var(--accent)}
table{width:100%;border-collapse:collapse;font-size:13px}
th{text-align:left;font-family:var(--mono);font-size:10.5px;letter-spacing:.12em;color:var(--faint);text-transform:uppercase;padding:6px 8px;border-bottom:1px solid var(--line)}
td{padding:7px 8px;border-bottom:1px solid var(--line);vertical-align:top;word-break:break-all}
.mono{font-family:var(--mono);font-size:12px}
.muted{color:var(--muted);font-size:13.5px}
.status{font-size:13.5px;color:var(--muted);min-height:22px;margin:0 0 14px}
.status.error{color:var(--err)}
.status.ok{color:var(--ok)}
.pill{display:inline-block;border:1px solid var(--line2);border-radius:999px;padding:1px 9px;font-size:11.5px;font-family:var(--mono);color:var(--muted)}
.pill.ok{color:var(--ok);border-color:#a9d8c3}
.pill.warn{color:var(--warn);border-color:#e3cf9e}
.pill.err{color:var(--err);border-color:#e5b4ae}
.table-wrap{overflow-x:auto}
</style>
</head>
<body>
<div class="wrap">
<header class="topbar">
<div class="brand">Luarmor Panel<small>PRIVATE</small></div>
<nav><a href="/#library">Script Library</a><a href="/">DT // FUSCATOR</a></nav>
</header>
<h1>Luarmor Panel</h1>
<p class="lead">Manage your projects, keys and script whitelist. Posting a Discord panel (<span class="mono">/setpanel</span>), server whitelist and whitelist role grants stay on the Discord bot, since they need guild permissions.</p>
<p id="status" class="status">Loading…</p>
<div class="layout">
<aside class="card">
<h2>Projects</h2>
<div id="scriptList"><p class="muted">Loading…</p></div>
<p class="muted">Create or edit script code in the <a href="/#library">Script Library</a>.</p>
</aside>
<main id="detail"><div class="card"><p class="muted">Select a project.</p></div></main>
</div>
</div>
<script>
"use strict";
var scripts = [];
var currentId = null;
var detail = null;
function el(id) { return document.getElementById(id); }
function esc(v) {
  return String(v == null ? "" : v).replace(/[&<>"']/g, function (c) {
    return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
  });
}
function fmtDate(v) {
  if (!v) return "-";
  var d = new Date(v);
  return isNaN(d.getTime()) ? String(v) : d.toLocaleString();
}
function setStatus(msg, kind) {
  var s = el("status");
  s.textContent = msg || "";
  s.className = "status" + (kind ? " " + kind : "");
}
function api(path, body) {
  var opts = { headers: { "x-luarmor-panel": "1" } };
  if (body !== undefined) {
    opts.method = "POST";
    opts.headers["Content-Type"] = "application/json";
    opts.body = JSON.stringify(body);
  }
  return fetch(path, opts).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) {
      if (!r.ok) throw new Error(j.error || ("Request failed (" + r.status + ")"));
      return j;
    });
  });
}
function keyPill(status) {
  var kind = status === "redeemed" ? "ok" : status === "unused" ? "" : status === "expired" ? "warn" : "err";
  return '<span class="pill ' + kind + '">' + esc(status) + "</span>";
}
function renderScripts() {
  var box = el("scriptList");
  if (!scripts.length) {
    box.innerHTML = '<p class="muted">No projects yet.</p>';
    return;
  }
  box.innerHTML = scripts.map(function (s) {
    var c = s.keyCounts || {};
    return '<button type="button" class="script-btn' + (s.scriptId === currentId ? " active" : "") + '" data-script="' + esc(s.scriptId) + '"><b>' + esc(s.name) + "</b><span>v" + esc(s.version) + " · keys " + esc(c.total || 0) + (s.keyless ? " · keyless" : "") + "</span></button>";
  }).join("");
}
function metaItem(label, value) {
  return "<div><dt>" + esc(label) + "</dt><dd>" + esc(value) + "</dd></div>";
}
function renderDetail() {
  var box = el("detail");
  if (!detail) {
    box.innerHTML = '<div class="card"><p class="muted">Select a project.</p></div>';
    return;
  }
  var s = detail.script;
  var c = s.keyCounts || {};
  var keys = (s.keys || []).slice(0, 200);
  var users = (detail.whitelistUsers || []).slice(0, 200);
  var roles = detail.whitelistRoles || [];
  var html = '<section class="card"><h2>' + esc(s.name) + '</h2><dl class="meta">'
    + metaItem("Script ID", s.scriptId)
    + metaItem("Version", "v" + s.version)
    + metaItem("Preset", s.preset || "-")
    + metaItem("Keyless", s.keyless ? "yes" : "no")
    + metaItem("Keys", (c.total || 0) + " total · " + (c.unused || 0) + " unused · " + (c.redeemed || 0) + " redeemed")
    + metaItem("Executions", s.executionCount || 0)
    + metaItem("Updated", fmtDate(s.updatedAt))
    + metaItem("Discord panel", detail.panel ? ("guild " + (detail.panel.guildId || "-") + " · channel " + (detail.panel.channelId || "-")) : "not posted")
    + "</dl>"
    + '<div class="row"><label class="field grow">Project name<input type="text" id="renameInput" maxlength="100" value="' + esc(s.name) + '"></label>'
    + '<label class="check"><input type="checkbox" id="keylessInput"' + (s.keyless ? " checked" : "") + "> Keyless</label>"
    + '<button type="button" class="btn primary" id="saveMetaBtn">Save</button>'
    + '<button type="button" class="btn danger" id="deleteScriptBtn">Delete project</button></div>';
  if (detail.distributionSnippet) {
    html += '<h3>Distribution snippet</h3><textarea id="snippetOut" readonly>' + esc(detail.distributionSnippet) + '</textarea><div class="row"><button type="button" class="btn" data-copy="snippetOut">Copy snippet</button></div>';
  }
  html += "</section>";
  html += '<section class="card"><h2>Create keys</h2>'
    + '<div class="row"><label class="field small">Count (1-1000)<input type="number" id="keyCount" min="1" max="1000" value="1"></label>'
    + '<label class="field small">Expires in days<input type="number" id="keyDays" min="1" max="3650" placeholder="never"></label>'
    + '<button type="button" class="btn primary" id="createKeysBtn">Create keys</button></div>'
    + '<textarea id="createdKeys" readonly placeholder="New keys appear here once. Copy them before leaving this page."></textarea>'
    + '<div class="row"><button type="button" class="btn" data-copy="createdKeys">Copy keys</button></div>'
    + "<h3>Keys" + ((s.keys || []).length > keys.length ? " (first " + keys.length + " of " + s.keys.length + ")" : "") + "</h3>";
  if (!keys.length) {
    html += '<p class="muted">No keys yet.</p>';
  } else {
    html += '<div class="table-wrap"><table><thead><tr><th>Key</th><th>Status</th><th>Redeemed by</th><th>Expires</th><th>Runs</th><th>HWID</th><th></th></tr></thead><tbody>'
      + keys.map(function (k) {
        return "<tr><td class='mono'>" + esc(k.prefix || k.id) + "…</td><td>" + keyPill(k.status) + "</td><td>" + esc(k.redeemedByName || k.redeemedBy || "-") + (k.redeemedBy ? '<br><span class="mono">' + esc(k.redeemedBy) + "</span>" : "") + "</td><td>" + esc(fmtDate(k.expiresAt)) + "</td><td>" + esc(k.executionCount || 0) + "</td><td>" + (k.hwidBound ? esc(k.hwidMasked || "bound") : "-") + '</td><td><button type="button" class="btn small" data-reset-key="' + esc(k.id) + '">Reset HWID</button> <button type="button" class="btn small danger" data-revoke-key="' + esc(k.id) + '">Revoke</button></td></tr>';
      }).join("")
      + "</tbody></table></div>";
  }
  html += "</section>";
  html += '<section class="card"><h2>Script whitelist</h2>'
    + '<div class="row"><label class="field grow">Discord user ID<input type="text" id="wlUserId" inputmode="numeric" placeholder="123456789012345678"></label>'
    + '<label class="field grow">Username (optional)<input type="text" id="wlUserName" maxlength="64"></label>'
    + '<button type="button" class="btn primary" id="addUserBtn">Whitelist user</button></div>'
    + '<div class="row"><label class="field grow">Discord role ID<input type="text" id="wlRoleId" inputmode="numeric" placeholder="123456789012345678"></label>'
    + '<button type="button" class="btn primary" id="addRoleBtn">Whitelist role</button></div>'
    + "<h3>Users" + ((detail.whitelistUsers || []).length > users.length ? " (first " + users.length + " of " + detail.whitelistUsers.length + ")" : "") + "</h3>";
  if (!users.length) {
    html += '<p class="muted">No whitelisted users.</p>';
  } else {
    html += '<div class="table-wrap"><table><thead><tr><th>User ID</th><th>Origin</th><th>Key</th><th>Added</th><th></th></tr></thead><tbody>'
      + users.map(function (u) {
        return "<tr><td class='mono'>" + esc(u.userId) + "</td><td>" + esc(u.origin || "direct") + "</td><td class='mono'>" + esc(u.keyPrefix || "-") + (u.autoIssued ? " (auto)" : "") + "</td><td>" + esc(fmtDate(u.addedAt)) + '</td><td><button type="button" class="btn small danger" data-remove-user="' + esc(u.userId) + '">Remove</button></td></tr>';
      }).join("")
      + "</tbody></table></div>";
  }
  html += "<h3>Roles</h3>";
  if (!roles.length) {
    html += '<p class="muted">No whitelisted roles.</p>';
  } else {
    html += '<div class="table-wrap"><table><thead><tr><th>Role ID</th><th>Added</th><th></th></tr></thead><tbody>'
      + roles.map(function (r) {
        return "<tr><td class='mono'>" + esc(r.roleId) + "</td><td>" + esc(fmtDate(r.addedAt)) + '</td><td><button type="button" class="btn small danger" data-remove-role="' + esc(r.roleId) + '">Remove</button></td></tr>';
      }).join("")
      + "</tbody></table></div>";
  }
  html += "</section>";
  box.innerHTML = html;
  el("saveMetaBtn").addEventListener("click", saveMeta);
  el("deleteScriptBtn").addEventListener("click", deleteScript);
  el("createKeysBtn").addEventListener("click", createKeys);
  el("addUserBtn").addEventListener("click", addUser);
  el("addRoleBtn").addEventListener("click", addRole);
}
function refresh(keepStatus) {
  return api("/api/luarmor-panel/scripts").then(function (j) {
    scripts = j.scripts || [];
    if (!scripts.some(function (s) { return s.scriptId === currentId; })) {
      currentId = scripts.length ? scripts[0].scriptId : null;
    }
    renderScripts();
    if (!currentId) {
      detail = null;
      renderDetail();
      if (!keepStatus) setStatus("No projects yet.");
      return null;
    }
    return api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId)).then(function (d) {
      detail = d;
      renderScripts();
      renderDetail();
      if (!keepStatus) setStatus("");
    });
  }).catch(function (e) { setStatus(e.message, "error"); });
}
function done(msg) {
  setStatus(msg, "ok");
  return refresh(true);
}
function saveMeta() {
  api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/update", {
    name: el("renameInput").value,
    keyless: el("keylessInput").checked
  }).then(function () { return done("Project saved."); }).catch(function (e) { setStatus(e.message, "error"); });
}
function deleteScript() {
  if (!confirm("Delete this project and all of its keys? This cannot be undone.")) return;
  api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/delete", {})
    .then(function () { currentId = null; return done("Project deleted."); })
    .catch(function (e) { setStatus(e.message, "error"); });
}
function createKeys() {
  var days = el("keyDays").value.trim();
  api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/keys", {
    count: Number(el("keyCount").value),
    expiresInDays: days ? Number(days) : null
  }).then(function (j) {
    var text = (j.keys || []).map(function (k) { return k.rawKey; }).join("\\n");
    return refresh(true).then(function () {
      el("createdKeys").value = text;
      setStatus("Created " + (j.keys || []).length + " key(s). Copy them now; they are shown only once.", "ok");
    });
  }).catch(function (e) { setStatus(e.message, "error"); });
}
function addUser() {
  api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/whitelist", {
    kind: "user",
    userId: el("wlUserId").value.trim(),
    username: el("wlUserName").value.trim() || null
  }).then(function (j) {
    return done(j.code === "ALREADY" ? "That user is already whitelisted." : j.code === "KEYLESS" ? "This project is keyless, so no whitelist entry is needed." : "User whitelisted.");
  }).catch(function (e) { setStatus(e.message, "error"); });
}
function addRole() {
  api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/whitelist", {
    kind: "role",
    roleId: el("wlRoleId").value.trim()
  }).then(function (j) {
    return done(j.code === "ALREADY" ? "That role is already whitelisted." : j.code === "KEYLESS" ? "This project is keyless, so no whitelist entry is needed." : "Role whitelisted.");
  }).catch(function (e) { setStatus(e.message, "error"); });
}
document.addEventListener("click", function (ev) {
  var t = ev.target.closest ? ev.target.closest("[data-script],[data-copy],[data-revoke-key],[data-reset-key],[data-remove-user],[data-remove-role]") : null;
  if (!t) return;
  if (t.dataset.script) {
    currentId = t.dataset.script;
    setStatus("Loading…");
    refresh(false);
  } else if (t.dataset.copy) {
    var area = el(t.dataset.copy);
    area.select();
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(area.value).then(function () { setStatus("Copied.", "ok"); }, function () { setStatus("Copy failed. Select the text and copy it manually.", "error"); });
    } else {
      document.execCommand("copy");
      setStatus("Copied.", "ok");
    }
  } else if (t.dataset.revokeKey) {
    if (!confirm("Revoke this key?")) return;
    api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/keys/" + encodeURIComponent(t.dataset.revokeKey) + "/revoke", {})
      .then(function () { return done("Key revoked."); })
      .catch(function (e) { setStatus(e.message, "error"); });
  } else if (t.dataset.resetKey) {
    api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/keys/" + encodeURIComponent(t.dataset.resetKey) + "/reset-hwid", {})
      .then(function () { return done("HWID reset."); })
      .catch(function (e) { setStatus(e.message, "error"); });
  } else if (t.dataset.removeUser) {
    if (!confirm("Remove this user from the whitelist? An auto-issued key will be revoked.")) return;
    api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/whitelist/remove", { kind: "user", userId: t.dataset.removeUser })
      .then(function () { return done("User removed from the whitelist."); })
      .catch(function (e) { setStatus(e.message, "error"); });
  } else if (t.dataset.removeRole) {
    if (!confirm("Remove this role from the whitelist? Keys auto-issued through this role will be revoked.")) return;
    api("/api/luarmor-panel/scripts/" + encodeURIComponent(currentId) + "/whitelist/remove", { kind: "role", roleId: t.dataset.removeRole })
      .then(function () { return done("Role removed from the whitelist."); })
      .catch(function (e) { setStatus(e.message, "error"); });
  }
});
refresh(false);
</script>
</body>
</html>`;

function luarmorPanelOwnedScript(req, res) {
  const record = getScript(req.params.id);
  if (!record || String(record.ownerDiscordId) !== LUARMOR_PANEL_DISCORD_ID) {
    res.status(404).json({ error: "not found" });
    return null;
  }
  return record;
}

function luarmorPanelRateLimit(req, res, next) {
  if (!consumeRateLimit(`luarmor-panel:${LUARMOR_PANEL_DISCORD_ID}`, 120)) {
    return res.status(429).json({ error: "Too many requests. Wait a moment and try again.", code: "RATE_LIMITED" });
  }
  next();
}

function luarmorPanelSnowflake(value) {
  const id = String(value || "").trim();
  return /^\d{5,25}$/.test(id) ? id : null;
}

app.get("/luarmor-panel", requireLuarmorPanel, (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Robots-Tag", "noindex, nofollow");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Content-Security-Policy", "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  res.type("html").send(LUARMOR_PANEL_PAGE);
});

app.get("/api/luarmor-panel/scripts", requireLuarmorPanel, (req, res) => {
  const scripts = listByOwner(LUARMOR_PANEL_DISCORD_ID).map((meta) => {
    const { secretCode, ...rest } = meta;
    void secretCode;
    return rest;
  });
  res.setHeader("Cache-Control", "no-store");
  res.json({ scripts });
});

app.get("/api/luarmor-panel/scripts/:id", requireLuarmorPanel, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const listed = listScriptWhitelistEntries(record.scriptId);
  res.setHeader("Cache-Control", "no-store");
  res.json({
    script: sanitizeScript(record, { includeKeys: true }),
    whitelistUsers: listed.ok ? listed.entries : [],
    whitelistRoles: listed.ok ? listed.roles : [],
    panel: findLuarmorPanelByScript(record.scriptId),
    distributionSnippet: record.keyless === true
      ? generateKeylessLoaderCode({
          baseUrl: snippetBaseUrl("luarmor"),
          brand: "luarmor",
          scriptId: record.scriptId,
        })
      : null,
  });
});

app.post("/api/luarmor-panel/scripts/:id/keys", requireLuarmorPanel, requireVerifiedEmail, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const body = req.body || {};
  const count = body.count === undefined ? 1 : Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > 1000) {
    return res.status(400).json({ error: "Count must be an integer between 1 and 1000." });
  }
  let expiresInDays = null;
  if (body.expiresInDays !== undefined && body.expiresInDays !== null && body.expiresInDays !== "") {
    expiresInDays = Number(body.expiresInDays);
    if (!Number.isFinite(expiresInDays) || expiresInDays < 1 || expiresInDays > 3650) {
      return res.status(400).json({ error: "Expiry must be between 1 and 3650 days." });
    }
  }
  const result = createKeysAuthorized(record.scriptId, LUARMOR_PANEL_DISCORD_ID, {
    count,
    expiresInDays,
    brand: "luarmor",
  });
  if (!result.ok) return res.status(404).json({ error: "not found" });
  res.setHeader("Cache-Control", "no-store");
  res.json({ ok: true, keys: result.rawKeys });
});

app.post("/api/luarmor-panel/scripts/:id/keys/:keyId/revoke", requireLuarmorPanel, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const result = revokeKey(record.scriptId, req.params.keyId, LUARMOR_PANEL_DISCORD_ID);
  if (!result.ok) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
});

app.post("/api/luarmor-panel/scripts/:id/keys/:keyId/reset-hwid", requireLuarmorPanel, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const result = resetHwidByOwner(record.scriptId, req.params.keyId, LUARMOR_PANEL_DISCORD_ID);
  if (!result.ok) return res.status(404).json({ error: "not found" });
  res.json({ ok: true });
});

app.post("/api/luarmor-panel/scripts/:id/whitelist", requireLuarmorPanel, requireVerifiedEmail, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const body = req.body || {};
  if (body.kind === "role") {
    const roleId = luarmorPanelSnowflake(body.roleId);
    if (!roleId) return res.status(400).json({ error: "Enter a valid Discord role ID." });
    const result = addScriptWhitelistRole(record.scriptId, roleId, { actorId: LUARMOR_PANEL_DISCORD_ID });
    if (result.code === "SCRIPT_NOT_FOUND") return res.status(404).json({ error: "not found" });
    return res.json({ ok: result.ok, code: result.code, role: result.role || null });
  }
  if (body.kind !== "user") return res.status(400).json({ error: "Invalid whitelist kind." });
  const userId = luarmorPanelSnowflake(body.userId);
  if (!userId) return res.status(400).json({ error: "Enter a valid Discord user ID." });
  const username = typeof body.username === "string" && body.username.trim() ? body.username.trim().slice(0, 64) : null;
  const result = addScriptWhitelist(record.scriptId, { id: userId, username }, { actorId: LUARMOR_PANEL_DISCORD_ID });
  if (result.code === "SCRIPT_NOT_FOUND") return res.status(404).json({ error: "not found" });
  res.json({
    ok: result.ok,
    code: result.code,
    autoIssued: result.autoIssued === true,
    upgraded: result.upgraded === true,
    entry: result.entry || null,
  });
});

app.post("/api/luarmor-panel/scripts/:id/whitelist/remove", requireLuarmorPanel, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const body = req.body || {};
  if (body.kind === "role") {
    const roleId = luarmorPanelSnowflake(body.roleId);
    if (!roleId) return res.status(400).json({ error: "Enter a valid Discord role ID." });
    const result = removeScriptWhitelistRole(record.scriptId, roleId);
    return res.json({
      ok: result.ok,
      code: result.code,
      removedUsers: result.removedUsers || 0,
      revokedKeys: result.revokedKeys || 0,
    });
  }
  if (body.kind !== "user") return res.status(400).json({ error: "Invalid whitelist kind." });
  const userId = luarmorPanelSnowflake(body.userId);
  if (!userId) return res.status(400).json({ error: "Enter a valid Discord user ID." });
  const result = removeScriptWhitelist(record.scriptId, userId);
  res.json({
    ok: result.ok,
    code: result.code,
    wasAutoIssued: result.wasAutoIssued === true,
    revoked: result.revoked === true,
  });
});

app.post("/api/luarmor-panel/scripts/:id/update", requireLuarmorPanel, requireVerifiedEmail, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  const body = req.body || {};
  const name = typeof body.name === "string" ? body.name.trim() : undefined;
  if (name !== undefined && !name) return res.status(400).json({ error: "Project name is required." });
  const updated = updateLoaderScript(record.scriptId, LUARMOR_PANEL_DISCORD_ID, {
    name,
    keyless: typeof body.keyless === "boolean" ? body.keyless : undefined,
  });
  if (!updated.ok) return res.status(400).json({ error: "Could not update the project.", code: updated.code });
  res.json({ ok: true, script: sanitizeScript(updated.record, { includeKeys: true }) });
});

app.post("/api/luarmor-panel/scripts/:id/delete", requireLuarmorPanel, requireVerifiedEmail, luarmorPanelRateLimit, (req, res) => {
  const record = luarmorPanelOwnedScript(req, res);
  if (!record) return;
  if (!deleteScript(record.scriptId, LUARMOR_PANEL_DISCORD_ID)) {
    return res.status(404).json({ error: "not found" });
  }
  res.json({ ok: true });
});

function botTokenMatches(supplied) {
  if (!BOT_API_TOKEN || typeof supplied !== "string" || !supplied) return false;
  const a = Buffer.from(supplied, "utf8");
  const b = Buffer.from(BOT_API_TOKEN, "utf8");
  if (a.length !== b.length) return false;
  return timingSafeEqual(a, b);
}

app.use("/api/bot", (req, res, next) => {
  if (!BOT_API_TOKEN) {
    return res.status(503).json({
      error: "Bot API は無効です（BOT_API_TOKEN が未設定）。",
      code: "BOT_API_DISABLED",
    });
  }
  if (!botTokenMatches(req.headers["x-bot-api-token"])) {
    return res.status(401).json({ error: "Bot API トークンが不正です。", code: "BOT_API_UNAUTHORIZED" });
  }
  next();
});

function botUser(body) {
  return {
    id: String((body && body.userId) || ""),
    username: (body && body.userName) || null,
  };
}

app.get("/api/bot/stats/usage", (req, res) => {
  res.json({ today: getTodayUsage() });
});

app.post("/api/bot/obfuscate", async (req, res) => {
  const body = req.body || {};
  if (typeof body.code !== "string") return res.status(400).json({ error: "Invalid 'code' parameter" });
  if (!checkCodeSize(body.code)) return res.status(413).json({ error: codeTooLargeMessage() });
  const user = botUser(body);
  if (!consumeRateLimit(user.id || req.ip)) return rateLimitError(res);
  try {
    const result = await obfuscateJob(forceAntiAi(body), {
      ownerId: user.id || null,
      ownerName: user.username,
      baseUrl: effectiveBaseUrl(req),
      brand: req.brand,
    });
    recordObfuscation({ actor: "user", kind: "oneoff" });
    let stats = null;
    if (user.id) {
      const account = ensureAccountForDiscordId(user.id, user.username);
      if (account) stats = incrementObfuscateCount(account.accountId)?.stats || null;
    }
    res.json({
      output: result.output,
      preset: result.preset,
      target: result.target || "luau",
      antiTamper: result.antiTamper,
      antiAi: true,
      offline: result.offline === true,
      fileKey: result.fileKey,
      fingerprintId: result.fingerprintId || null,
      contextPlaceId: result.contextPlaceId || null,
      userStats: stats,
      stats: {
        inputBytes: result.inputSize,
        outputBytes: Buffer.byteLength(result.output, "utf8"),
      },
    });
  } catch (err) {
    handleObfuscateError(res, err, "難読化に失敗しました");
  }
});

function requireDtModeForBot(req, res, next) {
  if (req.brand === "luarmor") return res.status(404).json({ error: "Not found", code: "NOT_FOUND" });
  next();
}

app.post("/api/bot/api-keys/create", requireDtModeForBot, (req, res) => {
  const user = botUser(req.body || {});
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const account = ensureAccountForDiscordId(user.id, user.username);
  const result = createApiKey(account.accountId, { name: req.body?.name || null });
  if (!result.ok) return res.status(409).json({ error: "APIキーの上限に達しています", code: result.code });
  res.json({ ok: true, apiKey: result.rawKey, key: result.key, userStats: account.stats });
});

app.post("/api/bot/api-keys/list", requireDtModeForBot, (req, res) => {
  const user = botUser(req.body || {});
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const account = ensureAccountForDiscordId(user.id, user.username);
  res.json({ ok: true, apiKeys: listApiKeys(account.accountId), userStats: account.stats });
});

app.post("/api/bot/api-keys/revoke", requireDtModeForBot, (req, res) => {
  const user = botUser(req.body || {});
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const account = ensureAccountForDiscordId(user.id, user.username);
  const result = revokeApiKey(account.accountId, req.body?.keyId);
  if (!result.ok) return res.status(404).json({ error: "APIキーが見つかりません", code: result.code });
  res.json({ ok: true, key: result.key });
});

app.post("/api/bot/user-stats", requireDtModeForBot, (req, res) => {
  const user = botUser(req.body || {});
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const account = ensureAccountForDiscordId(user.id, user.username);
  res.json({ ok: true, userStats: account.stats });
});

app.get("/api/bot/scripts/find", (req, res) => {
  const q = String(req.query.q || "").trim();
  const record = q ? findScript(q) : null;
  if (!record) return res.json({ found: false, script: null });
  const meta = sanitizeScript(record);
  res.json({
    found: true,
    script: {
      id: meta.scriptId,
      scriptId: meta.scriptId,
      name: meta.name,
      ownerName: meta.ownerName,
      ownerDiscordId: meta.ownerDiscordId,
      version: meta.version,
      updatedAt: meta.updatedAt,
      keyless: meta.keyless,
    },
  });
});

app.post("/api/bot/scripts/find-by-secret", (req, res) => {
  const secret = String((req.body && req.body.secret) || "").trim();
  const record = secret ? findScriptBySecret(secret) : null;
  if (!record) return res.json({ found: false, script: null });
  const meta = sanitizeScript(record);
  res.json({
    found: true,
    script: {
      id: meta.scriptId,
      scriptId: meta.scriptId,
      name: meta.name,
      ownerName: meta.ownerName,
      ownerDiscordId: meta.ownerDiscordId,
      version: meta.version,
      updatedAt: meta.updatedAt,
      keyless: meta.keyless,
    },
  });
});

app.post("/api/bot/keys/create", (req, res) => {
  const body = req.body || {};
  const query = body.scriptQuery ?? body.script ?? body.scriptId;
  const record = typeof query === "string" && query.trim() ? findScript(query) : null;
  if (!record) return res.status(404).json({ error: "対象のスクリプトが見つかりません。", code: "NOT_FOUND" });
  const count = Number(body.count);
  if (!Number.isInteger(count) || count < 1 || count > 1000) {
    return res.status(400).json({ error: "count は 1〜1000 の整数で指定してください", code: "INVALID_COUNT" });
  }
  let expiresInDays = null;
  const rawExpires = body.expiresDays ?? body.expiresInDays;
  if (rawExpires !== undefined && rawExpires !== null && rawExpires !== "") {
    expiresInDays = Number(rawExpires);
    if (!Number.isFinite(expiresInDays) || expiresInDays < 1 || expiresInDays > 3650) {
      return res.status(400).json({ error: "expiresDays は 1〜3650 で指定してください", code: "INVALID_EXPIRES" });
    }
  }
  const actorId = String(body.actorId || body.userId || "");
  if (!actorId) {
    return res.status(400).json({ error: "actorId が必要です", code: "INVALID_ACTOR" });
  }
  if (String(record.ownerDiscordId) !== actorId) {
    return res.status(403).json({ error: "自分のスクリプトにのみキーを発行できます", code: "FORBIDDEN" });
  }
  const result = createKeysAuthorized(record.scriptId, actorId, { count, expiresInDays, brand: req.brand });
  if (!result.ok) {
    const status = result.code === "FORBIDDEN" ? 403 : 404;
    return res.status(status).json({ error: "キーを発行できませんでした", code: result.code || "NOT_FOUND" });
  }
  res.json({
    ok: true,
    keys: result.rawKeys,
    rawKeys: result.rawKeys,
    script: { id: record.scriptId, scriptId: record.scriptId, name: record.name },
  });
});

const BOT_REDEEM_STATUS = {
  NOT_FOUND: 404,
  SCRIPT_NOT_FOUND: 404,
  REVOKED: 400,
  EXPIRED: 400,
  ALREADY_OTHER: 400,
  ALREADY_YOU: 409,
  KEYLESS: 400,
};
app.post("/api/bot/keys/redeem", (req, res) => {
  const body = req.body || {};
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  if (typeof body.key !== "string" || !body.key.trim()) {
    return res.status(400).json({ error: "キーを入力してください", code: "NOT_FOUND" });
  }
  const result = redeemKey(body.key, user, { scriptId: body.scriptId || null });
  if (!result.ok) {
    const status = BOT_REDEEM_STATUS[result.code] || 400;
    return res.status(status).json({ ok: false, code: result.code });
  }
  res.json({
    ok: true,
    code: "OK",
    script: sanitizeScript(result.record),
    key: result.key,
  });
});

app.post("/api/bot/keys/get-loader", (req, res) => {
  const body = req.body || {};
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });

  const anyRecord = getScript(body.scriptId);
  if (anyRecord && anyRecord.keyless === true) {
    if (!isUsable(anyRecord)) {
      return res.status(404).json({ error: "スクリプトが見つかりません", code: "SCRIPT_NOT_FOUND" });
    }
    const loader = generateKeylessLoaderCode({
      baseUrl: snippetBaseUrl(req.brand),
      brand: req.brand,
      scriptId: anyRecord.scriptId,
      token: anyRecord.token,
    });
    return res.json({
      ok: true,
      keyless: true,
      loader,
      loaderCode: loader,
      scriptName: anyRecord.name,
      script: { id: anyRecord.scriptId, scriptId: anyRecord.scriptId, name: anyRecord.name, version: anyRecord.version },
    });
  }
  const { record, key, rawKey } = getRawKeyForRedeemedUser(body.scriptId, user.id);
  if (!record) return res.status(404).json({ error: "スクリプトが見つかりません", code: "SCRIPT_NOT_FOUND" });
  if (!key) {
    return res.status(403).json({
      error: "このスクリプトのキーを受け取っていないため、ローダーを取得できません。",
      code: "NO_KEY",
    });
  }
  if (!rawKey) {
    return res.status(500).json({
      error: "キーを復号できませんでした。サーバーの秘密鍵設定を確認してください。",
      code: "KEY_DECRYPT_FAILED",
    });
  }
  const loader = generateLoaderCode({
    baseUrl: snippetBaseUrl(req.brand),
      brand: req.brand,
    scriptId: record.scriptId,
    key: rawKey,
    token: record.token,
  });
  res.json({
    ok: true,
    loader,
    loaderCode: loader,
    scriptName: record.name,
    script: { id: record.scriptId, scriptId: record.scriptId, name: record.name, version: record.version },
  });
});

app.post("/api/bot/keys/reset-hwid", (req, res) => {
  const body = req.body || {};
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const result = resetHwidForUser(body.scriptId, user.id, hwidResetCooldownHours());
  if (result.ok) return res.json({ ok: true, code: "OK" });
  const status =
    result.code === "NO_KEY" ? 403 : result.code === "COOLDOWN" ? 429 : result.code === "NOT_BOUND" ? 200 : 404;
  return res.status(status).json({
    ok: false,
    code: result.code,
    remainingHours: result.remainingHours,
  });
});

app.get("/api/bot/guild-config/:guildId", (req, res) => {
  const cfg = getGuildConfig(req.params.guildId);
  if (!cfg) return res.json(null);
  res.json({
    panelRoleId: cfg.panelRoleId,
    panelRoleName: cfg.panelRoleName,
    roleRules: cfg.roleRules || [],
    updatedBy: cfg.updatedBy,
    updatedAt: cfg.updatedAt,
  });
});

app.post("/api/bot/guild-config/:guildId", (req, res) => {
  const body = req.body || {};

  if (!body.panelRoleId && Array.isArray(body.roleRules)) {
    try {
      const saved = setRoleRules(req.params.guildId, body.roleRules, {
        updatedBy: body.updatedBy || null,
      });
      return res.json({ ok: true, config: saved });
    } catch (err) {
      return res.status(400).json({ error: err.message, code: "INVALID" });
    }
  }
  if (!body.panelRoleId) {
    return res.status(400).json({ error: "panelRoleId が必要です", code: "INVALID_ROLE" });
  }
  try {
    const saved = setPanelRole(req.params.guildId, {
      panelRoleId: String(body.panelRoleId),
      panelRoleName: body.panelRoleName || null,
      updatedBy: body.updatedBy || null,
    });
    res.json({ ok: true, config: saved });
  } catch (err) {
    res.status(400).json({ error: err.message, code: "INVALID" });
  }
});

app.get("/api/bot/scripts/by-owner", (req, res) => {
  const ownerId = String(req.query.ownerId || "").trim();
  if (!ownerId) return res.status(400).json({ error: "ownerId が必要です", code: "INVALID_OWNER" });

  const scripts = listByOwner(ownerId)
    .filter((meta) => isUsable(meta))
    .map((meta) => ({
      id: meta.scriptId,
      scriptId: meta.scriptId,
      name: meta.name,
      ownerName: meta.ownerName,
      ownerDiscordId: meta.ownerDiscordId,
      version: meta.version,
      updatedAt: meta.updatedAt,
      keyless: meta.keyless,
    }));
  res.json({ scripts });
});

app.post("/api/bot/keys/user-status", (req, res) => {
  const body = req.body || {};
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const record = getScript(body.scriptId);
  if (!record || !isUsable(record)) {
    return res.status(404).json({ error: "スクリプトが見つかりません", code: "SCRIPT_NOT_FOUND" });
  }
  const keyless = record.keyless === true;
  const { key } = findRedeemedKeyRecord(record.scriptId, user.id);
  const sanitized = key ? sanitizeKey(key, record.scriptId) : null;

  const roleIds = Array.isArray(body.roleIds) ? body.roleIds.map(String).filter(Boolean) : [];
  const roleMatch = !keyless && !sanitized ? matchScriptWhitelistRole(record.scriptId, roleIds) : null;
  res.json({
    ok: true,
    scriptId: record.scriptId,
    scriptName: record.name,
    keyless,

    whitelisted: keyless ? true : Boolean(sanitized) || Boolean(roleMatch),
    viaRoleId: roleMatch ? roleMatch.roleId : null,
    key: sanitized
      ? {
          prefix: sanitized.prefix,
          status: sanitized.status,
          expiresAt: sanitized.expiresAt,
          redeemedAt: sanitized.redeemedAt,
          hwidBound: sanitized.hwidBound,
          executionCount: sanitized.executionCount,
          lastExecutedAt: sanitized.lastExecutedAt,
        }
      : null,
  });
});

app.get("/api/bot/luarmor/permits", (req, res) => {
  res.json({ userIds: listLuarmorPermits() });
});

app.post("/api/bot/luarmor/permits", (req, res) => {
  const body = req.body || {};
  const userId = String(body.userId || "").trim();
  if (body.action === "list") return res.json({ userIds: listLuarmorPermits() });
  if (!userId) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  if (body.action === "add") {
    const state = addLuarmorPermit(userId);
    return res.json({ ok: true, userIds: state.permits });
  }
  if (body.action === "remove") {
    const state = removeLuarmorPermit(userId);
    return res.json({ ok: true, userIds: state.permits });
  }
  return res.status(400).json({ error: "action は add / remove / list のいずれかです", code: "INVALID_ACTION" });
});

app.post("/api/bot/luarmor/panels", (req, res) => {
  const body = req.body || {};
  const messageId = String(body.messageId || "").trim();
  if (!messageId || !body.scriptId) {
    return res.status(400).json({ error: "messageId と scriptId が必要です", code: "INVALID_PANEL" });
  }
  const saved = saveLuarmorPanel(messageId, {
    scriptId: String(body.scriptId),
    roleId: body.roleId || null,
    guildId: body.guildId || null,
    channelId: body.channelId || null,
    postedBy: body.postedBy || null,
  });
  if (!saved) return res.status(400).json({ error: "パネルを保存できませんでした", code: "INVALID_PANEL" });
  res.json({ ok: true, panel: saved });
});

app.get("/api/bot/luarmor/panels/:messageId", (req, res) => {
  const panel = getLuarmorPanel(req.params.messageId);
  if (!panel) return res.json({ found: false, panel: null });
  res.json({ found: true, panel });
});

app.get("/api/bot/luarmor/panels-by-script/:scriptId", (req, res) => {
  const panel = findLuarmorPanelByScript(req.params.scriptId, req.query.guildId || null);
  if (!panel) return res.json({ found: false, panel: null });
  res.json({ found: true, panel });
});

app.post("/api/bot/luarmor/script-whitelist/add", (req, res) => {
  const body = req.body || {};
  if (!body.scriptId) return res.status(400).json({ error: "scriptId が必要です", code: "INVALID_SCRIPT" });
  const actorId = String(body.actorId || "").trim() || null;

  if (body.kind === "role") {
    const roleId = String(body.roleId || "").trim();
    if (!roleId) return res.status(400).json({ error: "roleId が必要です", code: "INVALID_ROLE" });
    const result = addScriptWhitelistRole(String(body.scriptId), roleId, { actorId: actorId || "" });
    if (result.code === "SCRIPT_NOT_FOUND") {
      return res.status(404).json({ ok: false, code: result.code });
    }
    return res.json({ ok: result.ok, code: result.code, script: result.script, role: result.role || null });
  }
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const result = addScriptWhitelist(
    String(body.scriptId),
    { id: user.id, username: user.username || null },
    { actorId: String(body.actorId || user.id) }
  );
  if (result.code === "SCRIPT_NOT_FOUND") {
    return res.status(404).json({ ok: false, code: result.code });
  }
  res.json({
    ok: result.ok,
    code: result.code,
    autoIssued: result.autoIssued === true,
    upgraded: result.upgraded === true,
    script: result.script,
    entry: result.entry || null,
  });
});

app.post("/api/bot/luarmor/script-whitelist/remove", (req, res) => {
  const body = req.body || {};
  if (!body.scriptId) return res.status(400).json({ error: "scriptId が必要です", code: "INVALID_SCRIPT" });

  if (body.kind === "role") {
    const roleId = String(body.roleId || "").trim();
    if (!roleId) return res.status(400).json({ error: "roleId が必要です", code: "INVALID_ROLE" });
    const result = removeScriptWhitelistRole(String(body.scriptId), roleId);
    return res.json({
      ok: result.ok,
      code: result.code,
      removedUsers: result.removedUsers || 0,
      revokedKeys: result.revokedKeys || 0,

      removedUserIds: result.removedUserIds || [],
    });
  }
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  const result = removeScriptWhitelist(String(body.scriptId), user.id);
  res.json({
    ok: result.ok,
    code: result.code,
    wasAutoIssued: result.wasAutoIssued === true,
    revoked: result.revoked === true,
  });
});

app.get("/api/bot/luarmor/script-whitelist", (req, res) => {
  const scriptId = String(req.query.scriptId || "").trim();
  if (!scriptId) return res.status(400).json({ error: "scriptId が必要です", code: "INVALID_SCRIPT" });
  const result = listScriptWhitelistEntries(scriptId);
  if (!result.ok) return res.status(404).json({ ok: false, code: result.code, entries: [], roles: [] });
  res.json({ ok: true, script: result.script, entries: result.entries, roles: result.roles || [] });
});

app.post("/api/bot/luarmor/script-whitelist/snippet", (req, res) => {
  const body = req.body || {};
  const user = botUser(body);
  if (!user.id) return res.status(400).json({ error: "userId が必要です", code: "INVALID_USER" });
  if (!body.scriptId) return res.status(400).json({ error: "scriptId が必要です", code: "INVALID_SCRIPT" });

  const roleIds = Array.isArray(body.roleIds) ? body.roleIds.map(String).filter(Boolean) : [];
  const snippet = resolveScriptWhitelistSnippet(String(body.scriptId), user.id, snippetBaseUrl(req.brand), {
    roleIds,
    username: user.username || null,
  });
  if (!snippet) return res.json({ found: false });
  res.json({
    found: true,
    key: snippet.key,
    loaderUrl: snippet.loaderUrl,
    autoIssued: snippet.autoIssued,
    origin: snippet.origin || "direct",

    newlyRegistered: snippet.newlyRegistered === true,
  });
});

app.get("/api/bot/luarmor/server-whitelist", (req, res) => {
  const guildId = String(req.query.guildId || "").trim();
  if (!guildId) return res.status(400).json({ error: "guildId が必要です", code: "INVALID_GUILD" });
  const whitelist = getServerWhitelist(guildId);
  res.json({ ok: true, guildId, roles: whitelist.roles, users: whitelist.users });
});

app.post("/api/bot/luarmor/server-whitelist", (req, res) => {
  const body = req.body || {};
  const guildId = String(body.guildId || "").trim();
  const targetId = String(body.id || "").trim();
  if (!guildId) return res.status(400).json({ error: "guildId が必要です", code: "INVALID_GUILD" });
  if (body.kind !== "role" && body.kind !== "user") {
    return res.status(400).json({ error: "kind は role / user のいずれかです", code: "INVALID_KIND" });
  }
  if (!targetId) return res.status(400).json({ error: "id が必要です", code: "INVALID_ID" });
  const actorId = String(body.actorId || "").trim() || null;
  let result = null;
  if (body.action === "add") {
    result = body.kind === "role"
      ? addServerWhitelistRole(guildId, targetId, actorId)
      : addServerWhitelistUser(guildId, targetId, actorId);
  } else if (body.action === "remove") {
    result = body.kind === "role"
      ? removeServerWhitelistRole(guildId, targetId)
      : removeServerWhitelistUser(guildId, targetId);
  } else {
    return res.status(400).json({ error: "action は add / remove のいずれかです", code: "INVALID_ACTION" });
  }
  if (!result) return res.status(400).json({ error: "サーバーホワイトリストを更新できませんでした", code: "INVALID" });
  const code = body.action === "add" ? (result.changed ? "ADDED" : "ALREADY") : result.changed ? "REMOVED" : "NOT_FOUND";
  res.json({ ok: true, code, guildId, roles: result.whitelist.roles, users: result.whitelist.users });
});

app.get("/api/bot/luarmor/whitelist-roles", (req, res) => {
  const scriptId = String(req.query.scriptId || "").trim();
  const guildId = String(req.query.guildId || "").trim();
  if (!scriptId) return res.status(400).json({ error: "scriptId が必要です", code: "INVALID_SCRIPT" });
  if (!guildId) return res.status(400).json({ error: "guildId が必要です", code: "INVALID_GUILD" });
  res.json({ ok: true, scriptId, guildId, config: getWhitelistRoleGrant(scriptId, guildId) });
});

app.post("/api/bot/luarmor/whitelist-roles", (req, res) => {
  const body = req.body || {};
  const scriptId = String(body.scriptId || "").trim();
  const guildId = String(body.guildId || "").trim();
  if (!scriptId) return res.status(400).json({ error: "scriptId が必要です", code: "INVALID_SCRIPT" });
  if (!guildId) return res.status(400).json({ error: "guildId が必要です", code: "INVALID_GUILD" });
  if (body.action === "clear") {
    const cleared = removeWhitelistRoleGrant(scriptId, guildId) !== null;
    return res.json({ ok: true, cleared, scriptId, guildId, config: null });
  }
  if (body.action !== "set") {
    return res.status(400).json({ error: "action は set / clear のいずれかです", code: "INVALID_ACTION" });
  }
  const saved = setWhitelistRoleGrant(scriptId, guildId, {
    roleIds: Array.isArray(body.roleIds) ? body.roleIds.map(String) : [],
    applyToExisting: body.applyToExisting === true,
    removeOnUnwhitelist: body.removeOnUnwhitelist === true,
    updatedBy: String(body.actorId || "").trim() || null,
  });
  if (!saved) {
    return res.status(400).json({ error: "roleIds（1〜5件）が必要です", code: "INVALID_ROLES" });
  }
  res.json({ ok: true, scriptId, guildId, config: saved });
});

app.use((err, req, res, next) => {
  if (err && err.type === "entity.too.large") {
    return res.status(413).json({ error: `リクエストが大きすぎます（コードの上限は${formatSourceLimit()}です）` });
  }
  if (err instanceof SyntaxError && "body" in err) {
    return res.status(400).json({ error: "JSON形式が不正です" });
  }
  next(err);
});

await ensureStoreInit();
if (dbActive()) {
  try {
    await migrateLocal({
      scripts: readAllRecordsFromFiles(),
      guild: readAllGuildFromFiles(),
      luarmor: readLuarmorStateFromFiles(),
    });
  } catch (err) {
    console.warn(`[SK][db] ローカルデータの移行に失敗しました: ${err.message}`);
  }
}
console.log(`[SK] Store mode: ${dbMode()}`);

const server = app.listen(PORT, HOST, () => {
  console.log(`[SK] DT // FUSCATOR v2 listening on ${BASE_URL} (${HOST}:${PORT}) / SERVICE_MODE=${SERVICE_MODE}`);
  console.log(`[SK] Discord OAuth: ${DISCORD_CONFIGURED ? "configured" : "NOT configured"} / Demo login: ${ALLOW_DEMO_LOGIN ? "ON (test only)" : "off"} / Bot API: ${BOT_API_TOKEN ? "enabled" : "disabled"}`);
});
server.timeout = 30_000;

if (getBool("WS_TUNNEL_ENABLED", false)) {
  attachWsTunnel(server, { port: PORT });
  console.log("[SK] WS tunnel: enabled (/ws-tunnel)");
}

export default app;
