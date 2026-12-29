import { createHash, randomBytes, scrypt, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { accountsDbActive, cacheGetAccountsState, cacheSetAccountsState } from "./db.js";
import { getNumber } from "./config.js";
import { isDisposableEmail } from "./emailPolicy.js";

const here = dirname(fileURLToPath(import.meta.url));

export const ACCOUNTS_PATH = process.env.SK_ACCOUNTS_PATH
  ? process.env.SK_ACCOUNTS_PATH
  : process.env.SK_DATA_DIR
    ? join(dirname(process.env.SK_DATA_DIR), "accounts.json")
    : join(here, "..", "data", "accounts.json");

export const PROVIDERS = ["discord", "email", "google", "github", "apple"];

function emptyState() {
  return { version: 1, users: {}, identities: {}, emails: {}, apiKeys: {}, emailTokens: {} };
}

function readState() {
  if (accountsDbActive()) {
    const cached = cacheGetAccountsState();
    if (cached && typeof cached === "object") return normalizeState(cached);
  }
  try {
    if (!existsSync(ACCOUNTS_PATH)) return emptyState();
    const parsed = JSON.parse(readFileSync(ACCOUNTS_PATH, "utf8"));
    return normalizeState(parsed);
  } catch {
    return emptyState();
  }
}

function normalizeState(s) {
  const base = emptyState();
  if (!s || typeof s !== "object") return base;
  return {
    version: 1,
    users: s.users && typeof s.users === "object" ? s.users : {},
    identities: s.identities && typeof s.identities === "object" ? s.identities : {},
    emails: s.emails && typeof s.emails === "object" ? s.emails : {},
    apiKeys: s.apiKeys && typeof s.apiKeys === "object" ? s.apiKeys : {},

    emailTokens: s.emailTokens && typeof s.emailTokens === "object" ? s.emailTokens : {},
  };
}

function writeState(state) {
  const dir = dirname(ACCOUNTS_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(ACCOUNTS_PATH, JSON.stringify(state, null, 2), "utf8");
  if (accountsDbActive()) cacheSetAccountsState(state);
}

function nowIso() {
  return new Date().toISOString();
}

function newAccountId() {
  return `acct_${randomBytes(12).toString("hex")}`;
}

export function normalizeEmail(email) {
  const e = String(email || "").trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(e) && e.length <= 254 ? e : null;
}

function identityKey(provider, providerId) {
  return `${provider}:${String(providerId)}`;
}

const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

const SCRYPT_MAX_CONCURRENT = Math.max(1, Math.floor(getNumber("AUTH_SCRYPT_CONCURRENT", 2)) || 2);
const SCRYPT_MAX_WAITING = Math.max(0, Math.floor(getNumber("AUTH_SCRYPT_QUEUE", 8)) || 0);
let scryptActive = 0;
const scryptWaiters = [];

function scryptAsync(password, salt, keylen, params) {
  return new Promise((resolve, reject) => {
    const run = () => {
      scryptActive++;
      scrypt(String(password), salt, keylen, params, (err, derived) => {
        scryptActive--;
        const next = scryptWaiters.shift();
        if (next) next();
        if (err) reject(err);
        else resolve(derived);
      });
    };
    if (scryptActive < SCRYPT_MAX_CONCURRENT) run();
    else if (scryptWaiters.length < SCRYPT_MAX_WAITING) scryptWaiters.push(run);
    else {
      const err = new Error("scrypt queue full");
      err.code = "BUSY";
      reject(err);
    }
  });
}

export async function hashPasswordAsync(password) {
  const salt = randomBytes(16);
  const hash = await scryptAsync(password, salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export async function verifyPasswordAsync(password, stored) {
  try {
    const parts = String(stored || "").split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [, n, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, "base64url");
    if (!expected.length) return false;
    const actual = await scryptAsync(password, Buffer.from(saltB64, "base64url"), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch (err) {
    if (err && err.code === "BUSY") throw err;
    return false;
  }
}

const DUMMY_PASSWORD_HASH = (() => {
  const salt = Buffer.alloc(16, 7).toString("base64url");
  const hash = Buffer.alloc(SCRYPT.keylen, 9).toString("base64url");
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt}$${hash}`;
})();

export function hashPassword(password) {
  const salt = randomBytes(16);
  const hash = scryptSync(String(password), salt, SCRYPT.keylen, SCRYPT);
  return `scrypt$${SCRYPT.N}$${SCRYPT.r}$${SCRYPT.p}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password, stored) {
  try {
    const parts = String(stored || "").split("$");
    if (parts.length !== 6 || parts[0] !== "scrypt") return false;
    const [, n, r, p, saltB64, hashB64] = parts;
    const expected = Buffer.from(hashB64, "base64url");
    const actual = scryptSync(String(password), Buffer.from(saltB64, "base64url"), expected.length, {
      N: Number(n),
      r: Number(r),
      p: Number(p),
    });
    return actual.length === expected.length && timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function sanitizeAccount(account) {
  if (!account) return null;
  return {
    accountId: account.accountId,
    displayName: account.displayName || null,
    avatar: account.avatar || null,
    email: account.email || null,
    emailVerified: account.emailVerified === true,
    emailVerification: emailVerificationStatus(account),
    hasPassword: Boolean(account.passwordHash),
    identities: (account.identities || []).map((i) => ({
      provider: i.provider,
      providerId: i.providerId,
      username: i.username || null,
      email: i.email || null,
      linkedAt: i.linkedAt || null,
    })),
    discordId: discordIdOf(account),
    stats: {
      obfuscateCount: Number(account.stats?.obfuscateCount) || 0,
      apiKeyCount: Number(account.stats?.apiKeyCount) || 0,
    },
    createdAt: account.createdAt || null,
    updatedAt: account.updatedAt || null,
  };
}

export function discordIdOf(account) {
  const found = (account?.identities || []).find((i) => i.provider === "discord");
  return found ? String(found.providerId) : null;
}

export function sessionUserFor(account, provider = null) {
  const discordId = discordIdOf(account);
  return {
    id: discordId || account.accountId,
    accountId: account.accountId,
    discordId,
    username: account.displayName || account.email || "User",
    avatar: account.avatar || null,
    email: account.email || null,
    provider: provider || (discordId ? "discord" : "email"),
  };
}

export function getAccount(accountId) {
  if (!accountId) return null;
  const state = readState();
  const account = state.users[String(accountId)];
  return account ? sanitizeAccount(account) : null;
}

export function findAccountByIdentity(provider, providerId) {
  const state = readState();
  const accountId = state.identities[identityKey(provider, providerId)];
  return accountId ? getAccount(accountId) : null;
}

export function findAccountByDiscordId(discordId) {
  return findAccountByIdentity("discord", discordId);
}

export function findAccountByEmail(email) {
  const normalized = normalizeEmail(email);
  if (!normalized) return null;
  const state = readState();
  const accountId = state.emails[normalized];
  return accountId ? getAccount(accountId) : null;
}

export function resolveAccountForSessionUser(user) {
  if (!user) return null;
  if (user.accountId) {
    const byId = getAccount(user.accountId);
    if (byId) return byId;
  }
  if (user.id) return findAccountByDiscordId(user.id);
  return null;
}

function createAccountInState(state, { displayName = null, avatar = null, email = null, emailVerified = false }) {
  const account = {
    accountId: newAccountId(),
    displayName: displayName || null,
    avatar: avatar || null,
    email: email || null,
    emailVerified: emailVerified === true,
    passwordHash: null,
    identities: [],
    stats: { obfuscateCount: 0, apiKeyCount: 0 },
    createdAt: nowIso(),
    updatedAt: nowIso(),
  };
  state.users[account.accountId] = account;
  if (email) state.emails[email] = account.accountId;
  return account;
}

function linkIdentityInState(state, account, { provider, providerId, username = null, email = null }) {
  const key = identityKey(provider, providerId);
  const existing = (account.identities || []).find((i) => i.provider === provider && String(i.providerId) === String(providerId));
  if (!existing) {
    account.identities = account.identities || [];
    account.identities.push({ provider, providerId: String(providerId), username, email, linkedAt: nowIso() });
  } else {
    if (username) existing.username = username;
    if (email) existing.email = email;
  }
  state.identities[key] = account.accountId;
  account.updatedAt = nowIso();
}

export function hasOAuthIdentity(provider, providerId) {
  if (!provider || !providerId) return false;
  const state = readState();
  return Boolean(state.identities[identityKey(provider, providerId)]);
}

export function upsertOAuthAccount({ provider, providerId, username = null, avatar = null, email = null, emailVerified = false, linkToAccountId = null }) {
  if (!PROVIDERS.includes(provider) || provider === "email" || !providerId) {
    return { ok: false, code: "INVALID_PROVIDER" };
  }
  const state = readState();
  let normalizedEmail = email ? normalizeEmail(email) : null;
  const existingAccountId = state.identities[identityKey(provider, providerId)];

  if (normalizedEmail && isDisposableEmail(normalizedEmail)) {
    if (!existingAccountId && !linkToAccountId) {
      return { ok: false, code: "DISPOSABLE_EMAIL" };
    }
    normalizedEmail = null;
  }

  if (existingAccountId) {
    if (linkToAccountId && String(linkToAccountId) !== String(existingAccountId)) {
      return { ok: false, code: "IDENTITY_TAKEN", account: sanitizeAccount(state.users[existingAccountId]) };
    }
    const account = state.users[existingAccountId];
    linkIdentityInState(state, account, { provider, providerId, username, email: normalizedEmail });
    if (username && !account.displayName) account.displayName = username;
    if (avatar && !account.avatar) account.avatar = avatar;
    if (normalizedEmail && !account.email && !state.emails[normalizedEmail]) {
      account.email = normalizedEmail;
      account.emailVerified = emailVerified === true;
      state.emails[normalizedEmail] = account.accountId;
    }
    writeState(state);
    return { ok: true, code: "OK", account: sanitizeAccount(account), created: false, linked: false };
  }

  if (linkToAccountId) {
    const target = state.users[String(linkToAccountId)];
    if (!target) return { ok: false, code: "LINK_TARGET_NOT_FOUND" };
    linkIdentityInState(state, target, { provider, providerId, username, email: normalizedEmail });
    if (avatar && !target.avatar) target.avatar = avatar;
    if (normalizedEmail && !target.email && !state.emails[normalizedEmail]) {
      target.email = normalizedEmail;
      target.emailVerified = emailVerified === true;
      state.emails[normalizedEmail] = target.accountId;
    }
    writeState(state);
    return { ok: true, code: "OK", account: sanitizeAccount(target), created: false, linked: true };
  }

  const account = createAccountInState(state, {
    displayName: username,
    avatar,
    email: normalizedEmail && !state.emails[normalizedEmail] ? normalizedEmail : null,
    emailVerified,
  });
  linkIdentityInState(state, account, { provider, providerId, username, email: normalizedEmail });
  writeState(state);
  return { ok: true, code: "OK", account: sanitizeAccount(account), created: true, linked: false };
}

export async function registerEmailAccount({ email, password, displayName = null }) {
  const normalized = normalizeEmail(email);
  if (!normalized) return { ok: false, code: "INVALID_EMAIL" };
  if (isDisposableEmail(normalized)) return { ok: false, code: "DISPOSABLE_EMAIL" };
  if (typeof password !== "string" || password.length < 10 || password.length > 256) {
    return { ok: false, code: "WEAK_PASSWORD" };
  }
  const state = readState();
  if (state.emails[normalized]) return { ok: false, code: "EMAIL_TAKEN" };
  const account = createAccountInState(state, {
    displayName: displayName || normalized.split("@")[0],
    email: normalized,
    emailVerified: false,
  });
  account.emailVerifyState = "pending";
  try {
    account.passwordHash = await hashPasswordAsync(password);
  } catch (err) {
    if (err && err.code === "BUSY") return { ok: false, code: "BUSY" };
    throw err;
  }
  linkIdentityInState(state, account, { provider: "email", providerId: normalized, email: normalized });
  writeState(state);
  return { ok: true, code: "OK", account: sanitizeAccount(account) };
}

export async function loginEmailAccount({ email, password }) {
  const normalized = normalizeEmail(email);

  if (!normalized || typeof password !== "string" || !password || password.length > 256) {
    return { ok: false, code: "INVALID_CREDENTIALS" };
  }
  const state = readState();
  const accountId = state.emails[normalized];
  const account = accountId ? state.users[accountId] : null;
  let verified = false;
  try {
    verified = await verifyPasswordAsync(password, account?.passwordHash || DUMMY_PASSWORD_HASH);
  } catch (err) {
    if (err && err.code === "BUSY") return { ok: false, code: "BUSY" };
    throw err;
  }
  if (!account || !account.passwordHash || !verified) {
    return { ok: false, code: "INVALID_CREDENTIALS" };
  }
  return { ok: true, code: "OK", account: sanitizeAccount(account) };
}

export function ensureAccountForDiscordId(discordId, username = null) {
  if (!discordId) return null;
  const result = upsertOAuthAccount({
    provider: "discord",
    providerId: String(discordId),
    username: username || null,
  });
  return result.ok ? result.account : null;
}

export function incrementObfuscateCount(accountId) {
  if (!accountId) return null;
  const state = readState();
  const account = state.users[String(accountId)];
  if (!account) return null;
  account.stats = account.stats || { obfuscateCount: 0, apiKeyCount: 0 };
  account.stats.obfuscateCount = (Number(account.stats.obfuscateCount) || 0) + 1;
  account.updatedAt = nowIso();
  writeState(state);
  return sanitizeAccount(account);
}

export function emailVerifyTtlHours() {
  const n = getNumber("EMAIL_VERIFY_TTL_HOURS", 24);
  return Number.isFinite(n) && n > 0 ? n : 24;
}
export function emailResetTtlMinutes() {
  const n = getNumber("EMAIL_RESET_TTL_MINUTES", 60);
  return Number.isFinite(n) && n > 0 ? n : 60;
}
export function emailVerifyGraceDays() {
  const n = getNumber("EMAIL_VERIFY_GRACE_DAYS", 14);
  return Number.isFinite(n) && n >= 0 ? n : 14;
}

function emailVerificationRequired(account) {
  return Boolean(account?.email && account?.passwordHash && account.emailVerified !== true);
}

export function emailVerificationStatus(account, now = Date.now()) {
  const required = emailVerificationRequired(account);
  const graceUntil = account?.emailVerifyGraceUntil || null;
  const inGrace = Boolean(required && graceUntil && now < Date.parse(graceUntil));
  return {
    required,

    blocked: required && !inGrace,
    inGrace,
    graceUntil: required ? graceUntil : null,

    legacy: Boolean(required && !account?.emailVerifyState),
  };
}

export function ensureLegacyEmailGrace(accountId) {
  const state = readState();
  const account = state.users[String(accountId || "")];
  if (!account) return { migrated: false, account: null };
  if (!emailVerificationRequired(account) || account.emailVerifyState) {
    return { migrated: false, account: sanitizeAccount(account) };
  }
  account.emailVerifyState = "legacy-grace";
  account.emailVerifyGraceUntil = new Date(Date.now() + emailVerifyGraceDays() * 24 * 60 * 60 * 1000).toISOString();
  account.updatedAt = nowIso();
  writeState(state);
  return { migrated: true, account: sanitizeAccount(account) };
}

function emailMailLimits(purpose) {
  const cooldownSec = Math.max(0, getNumber("EMAIL_MAIL_COOLDOWN_SEC", 60) || 0);
  const dailyMax = purpose === "reset"
    ? Math.max(1, Math.floor(getNumber("EMAIL_RESET_DAILY_MAX", 5)) || 5)
    : Math.max(1, Math.floor(getNumber("EMAIL_VERIFY_DAILY_MAX", 10)) || 10);
  return { cooldownMs: cooldownSec * 1000, dailyMax };
}

export function canSendEmailMail(accountId, purpose, now = Date.now()) {
  const state = readState();
  const account = state.users[String(accountId || "")];
  if (!account) return { ok: false, code: "ACCOUNT_NOT_FOUND" };
  const log = (account.emailMailLog?.[purpose] || []).filter((t) => now - t < 24 * 60 * 60 * 1000);
  const { cooldownMs, dailyMax } = emailMailLimits(purpose);
  const last = log.length ? Math.max(...log) : 0;
  if (last && now - last < cooldownMs) {
    return { ok: false, code: "COOLDOWN", retryAfterSec: Math.ceil((cooldownMs - (now - last)) / 1000) };
  }
  if (log.length >= dailyMax) return { ok: false, code: "DAILY_LIMIT", retryAfterSec: 3600 };
  return { ok: true };
}

export function recordEmailMailAttempt(accountId, purpose, now = Date.now()) {
  const state = readState();
  const account = state.users[String(accountId || "")];
  if (!account) return;
  account.emailMailLog = account.emailMailLog || {};
  const log = (account.emailMailLog[purpose] || []).filter((t) => now - t < 24 * 60 * 60 * 1000);
  log.push(now);
  account.emailMailLog[purpose] = log;
  writeState(state);
}

function hashEmailToken(token) {
  return createHash("sha256").update(String(token), "utf8").digest("hex");
}

function pruneEmailTokens(state, now = Date.now()) {
  for (const [hash, rec] of Object.entries(state.emailTokens)) {

    const end = Date.parse(rec.usedAt || rec.expiresAt || 0);
    if (Number.isFinite(end) && now - end > 7 * 24 * 60 * 60 * 1000) delete state.emailTokens[hash];
  }
}

export function createEmailToken(accountId, purpose) {
  if (purpose !== "verify" && purpose !== "reset") return { ok: false, code: "NOT_ELIGIBLE" };
  const state = readState();
  const account = state.users[String(accountId || "")];
  if (!account) return { ok: false, code: "ACCOUNT_NOT_FOUND" };

  const eligible = purpose === "verify"
    ? emailVerificationRequired(account)
    : Boolean(account.email && account.passwordHash);
  if (!eligible) return { ok: false, code: "NOT_ELIGIBLE" };
  pruneEmailTokens(state);

  for (const rec of Object.values(state.emailTokens)) {
    if (rec.accountId === account.accountId && rec.purpose === purpose && !rec.usedAt) {
      rec.usedAt = nowIso();
      rec.superseded = true;
    }
  }
  const token = randomBytes(32).toString("base64url");
  const ttlMs = purpose === "verify"
    ? emailVerifyTtlHours() * 60 * 60 * 1000
    : emailResetTtlMinutes() * 60 * 1000;
  const expiresAt = new Date(Date.now() + ttlMs).toISOString();
  state.emailTokens[hashEmailToken(token)] = {
    accountId: account.accountId,
    purpose,
    email: account.email,
    createdAt: nowIso(),
    expiresAt,
    usedAt: null,
  };
  writeState(state);
  return { ok: true, code: "OK", token, expiresAt, account: sanitizeAccount(account) };
}

function findEmailToken(state, token, purpose) {
  if (typeof token !== "string" || token.length < 20 || token.length > 200) return null;
  const rec = state.emailTokens[hashEmailToken(token)];
  if (!rec || rec.purpose !== purpose) return null;
  return rec;
}

function emailTokenError(rec, now = Date.now()) {
  if (!rec) return "INVALID_TOKEN";
  if (rec.usedAt) return "ALREADY_USED";
  if (now > Date.parse(rec.expiresAt)) return "EXPIRED_TOKEN";
  return null;
}

export function peekEmailToken(token, purpose) {
  const state = readState();
  const rec = findEmailToken(state, token, purpose);
  const err = emailTokenError(rec);
  return err ? { ok: false, code: err } : { ok: true, code: "OK", expiresAt: rec.expiresAt };
}

export function consumeVerificationToken(token) {
  const state = readState();
  const rec = findEmailToken(state, token, "verify");
  const err = emailTokenError(rec);
  if (err) return { ok: false, code: err };
  const account = state.users[rec.accountId];
  if (!account) return { ok: false, code: "INVALID_TOKEN" };
  rec.usedAt = nowIso();
  account.emailVerified = true;
  account.emailVerifyState = "verified";
  account.emailVerifyGraceUntil = null;
  account.updatedAt = nowIso();
  writeState(state);
  return { ok: true, code: "OK", account: sanitizeAccount(account) };
}

export async function resetPasswordWithToken(token, newPassword) {
  if (typeof newPassword !== "string" || newPassword.length < 10 || newPassword.length > 256) {
    return { ok: false, code: "WEAK_PASSWORD" };
  }
  const peek = peekEmailToken(token, "reset");
  if (!peek.ok) return peek;
  let passwordHash;
  try {
    passwordHash = await hashPasswordAsync(newPassword);
  } catch (err) {
    if (err && err.code === "BUSY") return { ok: false, code: "BUSY" };
    throw err;
  }

  const state = readState();
  const rec = findEmailToken(state, token, "reset");
  const err = emailTokenError(rec);
  if (err) return { ok: false, code: err };
  const account = state.users[rec.accountId];
  if (!account) return { ok: false, code: "INVALID_TOKEN" };
  rec.usedAt = nowIso();

  for (const other of Object.values(state.emailTokens)) {
    if (other.accountId === account.accountId && !other.usedAt) other.usedAt = nowIso();
  }
  account.passwordHash = passwordHash;
  account.passwordChangedAt = nowIso();
  if (!account.emailVerified) {
    account.emailVerified = true;
    account.emailVerifyState = "verified";
    account.emailVerifyGraceUntil = null;
  }
  account.updatedAt = nowIso();
  writeState(state);
  return { ok: true, code: "OK", account: sanitizeAccount(account) };
}

export function accountPasswordChangedAt(accountId) {
  if (!accountId) return null;
  const state = readState();
  return state.users[String(accountId)]?.passwordChangedAt || null;
}

export const API_KEY_PREFIX = "dtk_";

export function apiKeyMaxPerAccount() {
  const n = getNumber("API_KEY_MAX_PER_ACCOUNT", 10);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 10;
}

function hashApiKey(rawKey) {
  return createHash("sha256").update(String(rawKey), "utf8").digest("hex");
}

function sanitizeApiKey(record) {
  if (!record) return null;
  return {
    keyId: record.keyId,
    name: record.name || null,
    prefix: record.prefix,
    createdAt: record.createdAt,
    lastUsedAt: record.lastUsedAt || null,
    usageCount: Number(record.usageCount) || 0,
    revokedAt: record.revokedAt || null,
    active: !record.revokedAt,
  };
}

export function createApiKey(accountId, { name = null } = {}) {
  const state = readState();
  const account = state.users[String(accountId || "")];
  if (!account) return { ok: false, code: "ACCOUNT_NOT_FOUND" };
  const active = Object.values(state.apiKeys).filter(
    (k) => k.accountId === account.accountId && !k.revokedAt
  );
  if (active.length >= apiKeyMaxPerAccount()) return { ok: false, code: "LIMIT_REACHED" };
  const rawKey = API_KEY_PREFIX + randomBytes(24).toString("base64url");
  const record = {
    keyId: `key_${randomBytes(9).toString("hex")}`,
    accountId: account.accountId,
    name: typeof name === "string" && name.trim() ? name.trim().slice(0, 80) : null,
    prefix: rawKey.slice(0, 12),
    hash: hashApiKey(rawKey),
    createdAt: nowIso(),
    lastUsedAt: null,
    usageCount: 0,
    revokedAt: null,
  };
  state.apiKeys[record.keyId] = record;
  account.stats = account.stats || { obfuscateCount: 0, apiKeyCount: 0 };
  account.stats.apiKeyCount = (Number(account.stats.apiKeyCount) || 0) + 1;
  account.updatedAt = nowIso();
  writeState(state);
  return { ok: true, code: "OK", rawKey, key: sanitizeApiKey(record) };
}

export function listApiKeys(accountId) {
  const state = readState();
  return Object.values(state.apiKeys)
    .filter((k) => k.accountId === String(accountId || ""))
    .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)))
    .map(sanitizeApiKey);
}

export function revokeApiKey(accountId, keyId) {
  const state = readState();
  const record = state.apiKeys[String(keyId || "")];
  if (!record || record.accountId !== String(accountId || "")) {
    return { ok: false, code: "NOT_FOUND" };
  }
  if (!record.revokedAt) {
    record.revokedAt = nowIso();
    writeState(state);
  }
  return { ok: true, code: "OK", key: sanitizeApiKey(record) };
}

export function authenticateApiKey(rawKey, { recordUse = true } = {}) {
  if (typeof rawKey !== "string" || !rawKey.startsWith(API_KEY_PREFIX) || rawKey.length > 200) {
    return { ok: false, code: "INVALID_KEY" };
  }
  const state = readState();
  const hash = hashApiKey(rawKey.trim());
  const hashBuf = Buffer.from(hash, "hex");
  let found = null;
  for (const record of Object.values(state.apiKeys)) {
    const stored = Buffer.from(String(record.hash || ""), "hex");
    if (stored.length === hashBuf.length && timingSafeEqual(stored, hashBuf)) {
      found = record;
      break;
    }
  }
  if (!found) return { ok: false, code: "INVALID_KEY" };
  if (found.revokedAt) return { ok: false, code: "REVOKED" };
  const account = state.users[found.accountId];
  if (!account) return { ok: false, code: "INVALID_KEY" };
  if (recordUse) {
    found.usageCount = (Number(found.usageCount) || 0) + 1;
    found.lastUsedAt = nowIso();
    writeState(state);
  }
  return { ok: true, code: "OK", account: sanitizeAccount(account), key: sanitizeApiKey(found) };
}
