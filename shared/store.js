import { createCipheriv, createDecipheriv, createHash, randomBytes, randomInt, scryptSync, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { get as configGet } from "./config.js";
import { requireSecretMaterial } from "./secrets.js";
import {
  cacheAllScripts,
  cacheDeleteScript,
  cacheGetScript,
  cacheSetScript,
  dbActive,
  initDb,
} from "./db.js";
import { IS_LUARMOR_MODE, normalizeBrand } from "./mode.js";

let storeInitPromise = null;
export function ensureStoreInit() {
  if (!storeInitPromise) storeInitPromise = initDb();
  return storeInitPromise;
}

const here = dirname(fileURLToPath(import.meta.url));

export const DATA_DIR = process.env.SK_DATA_DIR
  ? process.env.SK_DATA_DIR
  : join(here, "..", "data", "scripts");

function ensureDir() {
  if (!existsSync(DATA_DIR)) mkdirSync(DATA_DIR, { recursive: true });
}

function fileFor(id) {

  if (typeof id !== "string" || !/^[a-f0-9]{16,64}$/.test(id)) return null;
  return join(DATA_DIR, `${id}.json`);
}

export function hashKey(key) {
  return createHash("sha256").update(String(key), "utf8").digest("hex");
}

export function newScriptId() {
  return randomBytes(12).toString("hex");
}

export function newSecret(bytes = 24) {
  return randomBytes(bytes).toString("hex");
}

export function hwidResetCooldownHours() {
  const raw = configGet("HWID_RESET_COOLDOWN_HOURS", "");
  if (raw === "") return 24;
  const n = Number(raw);
  return Number.isFinite(n) && n >= 0 ? n : 24;
}

function nowIso() {
  return new Date().toISOString();
}

function hashesEqual(aHex, bHex) {
  try {
    const a = Buffer.from(String(aHex || ""), "hex");
    const b = Buffer.from(String(bHex || ""), "hex");
    if (a.length === 0 || a.length !== b.length) return false;
    return timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

const KEY_CHARSET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

function randomSegment(len) {
  const bytes = randomBytes(len);
  let out = "";
  for (let i = 0; i < len; i++) out += KEY_CHARSET[bytes[i] % KEY_CHARSET.length];
  return out;
}

export function generateRawKey() {
  return `DT-${randomSegment(8)}-${randomSegment(8)}-${randomSegment(8)}`;
}

const LUARMOR_KEY_CHARSET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";

export function generateLuarmorKey() {
  const len = 28 + randomInt(5);
  let out = "";
  for (let i = 0; i < len; i++) out += LUARMOR_KEY_CHARSET[randomInt(LUARMOR_KEY_CHARSET.length)];
  return out;
}

export function generateUserKey(brand) {
  const luarmor = brand === undefined ? IS_LUARMOR_MODE : normalizeBrand(brand) === "luarmor";
  return luarmor ? generateLuarmorKey() : generateRawKey();
}

export function keyPrefixOf(rawKey) {
  const parts = String(rawKey).split("-");
  return parts.length >= 2 ? `${parts[0]}-${parts[1]}` : String(rawKey).slice(0, 11);
}

export function normalizeRawKey(raw) {
  return String(raw || "").trim().toUpperCase();
}

export function generateSecretCode(len = 16) {
  return randomSegment(len);
}

export function findScriptBySecret(secret) {
  const s = String(secret || "").trim().toUpperCase();
  if (!s) return null;
  const targetHash = hashKey(s);
  for (const rec of readAllRecords()) {
    if (rec.secretCode && hashesEqual(hashKey(rec.secretCode), targetHash)) return rec;
  }
  return null;
}

const KEY_CIPHER_V2_PREFIX = "v2";
const KEY_CIPHER_SCRYPT_PARAMS = { N: 32768, r: 8, p: 1, maxmem: 128 * 1024 * 1024 };

function keySecretMaterial() {

  return requireSecretMaterial(["SK_KEY_SECRET", "SESSION_SECRET"], "生キーの暗号化・復号");
}

function keyEncryptionKeyLegacy() {
  return createHash("sha256").update(String(keySecretMaterial()), "utf8").digest();
}

let cachedKdfSalt = null;

function keyCipherSalt() {
  if (cachedKdfSalt) return cachedKdfSalt;
  const fromConfig = configGet("SK_KEY_KDF_SALT", "");
  if (fromConfig) {
    try {
      const b = Buffer.from(String(fromConfig), "base64");
      if (b.length >= 16) {
        cachedKdfSalt = b;
        return cachedKdfSalt;
      }
    } catch {  }
  }
  const saltFile = join(dirname(DATA_DIR), "key-cipher-kdf.json");
  const readSaltFile = () => {
    try {
      const parsed = JSON.parse(readFileSync(saltFile, "utf8"));
      const b = Buffer.from(String((parsed && parsed.salt) || ""), "base64");
      return b.length >= 16 ? b : null;
    } catch {
      return null;
    }
  };
  const existing = readSaltFile();
  if (existing) {
    cachedKdfSalt = existing;
    return cachedKdfSalt;
  }
  const salt = randomBytes(16);
  try {
    mkdirSync(dirname(saltFile), { recursive: true });
    writeFileSync(saltFile, JSON.stringify({ version: 2, salt: salt.toString("base64") }), { flag: "wx" });
    cachedKdfSalt = salt;
  } catch {

    cachedKdfSalt = readSaltFile() || salt;
  }
  return cachedKdfSalt;
}

let cachedV2Key = null;

function keyEncryptionKeyV2() {
  const secret = String(keySecretMaterial());
  const fingerprint = createHash("sha256").update(secret, "utf8").digest("hex");
  if (cachedV2Key && cachedV2Key.fingerprint === fingerprint) return cachedV2Key.key;
  const key = scryptSync(secret, keyCipherSalt(), 32, KEY_CIPHER_SCRYPT_PARAMS);
  cachedV2Key = { fingerprint, key };
  return key;
}

export function isLegacyKeyCipher(keyCipher) {
  return (
    typeof keyCipher === "string" &&
    keyCipher !== "" &&
    !keyCipher.startsWith(`${KEY_CIPHER_V2_PREFIX}.`)
  );
}

export function encryptRawKey(rawKey) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", keyEncryptionKeyV2(), iv);
  const enc = Buffer.concat([cipher.update(String(rawKey), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [KEY_CIPHER_V2_PREFIX, iv.toString("base64"), tag.toString("base64"), enc.toString("base64")].join(".");
}

export function decryptRawKey(keyCipher) {
  try {
    const parts = String(keyCipher || "").split(".");
    let key;
    let ivB64;
    let tagB64;
    let dataB64;
    if (parts[0] === KEY_CIPHER_V2_PREFIX) {
      [, ivB64, tagB64, dataB64] = parts;
      if (!ivB64 || !tagB64 || !dataB64) return null;
      key = keyEncryptionKeyV2();
    } else {
      [ivB64, tagB64, dataB64] = parts;
      if (!ivB64 || !tagB64 || !dataB64) return null;
      key = keyEncryptionKeyLegacy();
    }
    const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(ivB64, "base64"));
    decipher.setAuthTag(Buffer.from(tagB64, "base64"));
    return Buffer.concat([
      decipher.update(Buffer.from(dataB64, "base64")),
      decipher.final(),
    ]).toString("utf8");
  } catch {
    return null;
  }
}

export const DELIVERY_LOCK_THRESHOLD = 8;

export const DELIVERY_LOCK_MS = 15 * 60 * 1000;

export function normalizePreset(v) {
  return v === "performance" ? "performance" : "maximum";
}

export function normalizePlaceId(v) {
  if (v === null || v === undefined || v === "") return null;
  const n = typeof v === "number" ? v : Number(String(v).trim());
  if (!Number.isFinite(n) || !Number.isInteger(n) || n <= 0) return null;
  return n;
}

export function isKeyDeliveryLocked(key) {
  if (!key || !key.deliveryLockedUntil) return false;
  const until = Date.parse(key.deliveryLockedUntil);
  return Number.isFinite(until) && until > Date.now();
}

function bumpDeliveryFailure(key) {
  if (isKeyDeliveryLocked(key)) return;
  key.deliveryFailCount = Math.max(0, Math.floor(Number(key.deliveryFailCount || 0)) || 0) + 1;
  if (key.deliveryFailCount >= DELIVERY_LOCK_THRESHOLD) {
    key.deliveryLockedUntil = new Date(Date.now() + DELIVERY_LOCK_MS).toISOString();
  }
}

export function noteDeliveryFailure(scriptId, keyId) {
  if (!scriptId || !keyId) return false;
  const record = readRecord(scriptId);
  if (!record) return false;
  const key = record.keys.find((k) => k.id === keyId);
  if (!key) return false;
  bumpDeliveryFailure(key);
  writeRecord(record);
  return true;
}

export function noteAttestationFailure(scriptId, keyId) {
  if (!scriptId || !keyId) return false;
  const record = readRecord(scriptId);
  if (!record) return false;
  const key = record.keys.find((k) => k.id === keyId);
  if (!key) return false;
  if (!isKeyDeliveryLocked(key)) {
    key.attestFailCount = Math.max(0, Math.floor(Number(key.attestFailCount || 0)) || 0) + 1;
  }
  bumpDeliveryFailure(key);
  writeRecord(record);
  return true;
}

export function peekKeyByRawKey(rawKeyInput) {
  const rawKey = normalizeRawKey(rawKeyInput || "");
  if (!rawKey) return null;
  const hash = hashKey(rawKey);
  for (const rec of readAllRecords()) {
    const found = findKeyByHash(rec, hash);
    if (found) return { record: rec, key: found };
  }
  return null;
}

export function peekKeyInScript(scriptId, rawKeyInput) {
  const record = readRecord(scriptId);
  if (!record) return null;
  const rawKey = normalizeRawKey(rawKeyInput || "");
  if (!rawKey) return null;
  const key = findKeyByHash(record, hashKey(rawKey));
  return key ? { record, key } : null;
}

function normalizeKey(k) {
  return {
    id: String(k.id || ""),
    keyHash: String(k.keyHash || ""),
    keyCipher: k.keyCipher || null,
    keyPrefix: String(k.keyPrefix || ""),
    createdBy: String(k.createdBy || ""),
    createdAt: k.createdAt || null,
    expiresAt: k.expiresAt || null,
    status: k.status || "unused",
    redeemedBy: k.redeemedBy || null,
    redeemedByName: k.redeemedByName || null,
    redeemedAt: k.redeemedAt || null,
    hwid: k.hwid || null,

    boundUserId: k.boundUserId === null || k.boundUserId === undefined || k.boundUserId === "" ? null : String(k.boundUserId),
    boundUserName: typeof k.boundUserName === "string" && k.boundUserName ? k.boundUserName : null,

    verifiedUserName: typeof k.verifiedUserName === "string" && k.verifiedUserName ? k.verifiedUserName : null,

    deliveryFailCount: Math.max(0, Math.floor(Number(k.deliveryFailCount || 0)) || 0),
    deliveryLockedUntil: typeof k.deliveryLockedUntil === "string" && k.deliveryLockedUntil ? k.deliveryLockedUntil : null,

    attestFailCount: Math.max(0, Math.floor(Number(k.attestFailCount || 0)) || 0),
    executionCount: Number(k.executionCount || 0),
    lastExecutedAt: k.lastExecutedAt || null,
    lastHwidResetAt: k.lastHwidResetAt || null,
  };
}

function normalizeRecord(r) {
  if (!r || typeof r !== "object") return null;
  return {
    scriptId: String(r.scriptId || r.id || ""),
    id: String(r.scriptId || r.id || ""),
    name: typeof r.name === "string" ? r.name : "",
    ownerDiscordId: String(r.ownerDiscordId || ""),
    ownerName: r.ownerName || null,

    source: typeof r.source === "string" ? r.source : null,

    storeSource: r.storeSource === true,
    payloadOnly: r.payloadOnly === true,
    payload: typeof r.payload === "string" ? r.payload : "",

    payloadStamp: typeof r.payloadStamp === "string" ? r.payloadStamp : null,

    payloadPad: Number.isInteger(r.payloadPad) && r.payloadPad > 0 ? r.payloadPad >>> 0 : null,

    keyShareId: typeof r.keyShareId === "string" && /^[a-f0-9]{24}$/.test(r.keyShareId) ? r.keyShareId : null,
    token: r.token || null,

    preset: normalizePreset(r.preset),
    antiTamper: r.antiTamper !== false,

    secretCode: typeof r.secretCode === "string" && r.secretCode ? r.secretCode : null,

    keyless: r.keyless === true,

    allowedPlaceId: normalizePlaceId(r.allowedPlaceId),

    contextPlaceId: normalizePlaceId(r.contextPlaceId),

    fingerprints: Array.isArray(r.fingerprints) ? r.fingerprints.slice(-500).map((f) => ({
      id: String(f.id || ""),
      keyId: f.keyId ? String(f.keyId) : null,
      userId: f.userId ? String(f.userId) : null,
      generation: Math.max(0, Math.floor(Number(f.generation || 0)) || 0),
      issuedAt: f.issuedAt || null,
      lastDeliveredAt: f.lastDeliveredAt || null,
    })).filter((f) => /^[a-f0-9]{32}$/.test(f.id)) : [],
    version: Number(r.version || 1),
    createdAt: r.createdAt || null,
    updatedAt: r.updatedAt || r.createdAt || null,
    expiresAt: r.expiresAt || null,
    executionCount: Number(r.executionCount || 0),
    lastExecutedAt: r.lastExecutedAt || null,
    revoked: r.revoked === true,
    revokedAt: r.revokedAt || null,

    legacyKeyHash: r.keyHash || null,
    keys: Array.isArray(r.keys) ? r.keys.map(normalizeKey) : [],
  };
}

function readRecord(id) {
  if (dbActive()) {
    return normalizeRecord(cacheGetScript(id));
  }
  const file = fileFor(id);
  if (!file || !existsSync(file)) return null;
  try {
    return normalizeRecord(JSON.parse(readFileSync(file, "utf8")));
  } catch {
    return null;
  }
}

function writeRecord(record) {
  ensureDir();
  const file = fileFor(record.scriptId);
  if (!file) throw new Error("Invalid scriptId");

  if (record && Array.isArray(record.keys)) {
    for (const k of record.keys) {
      if (k && isLegacyKeyCipher(k.keyCipher)) {
        try {
          const plain = decryptRawKey(k.keyCipher);
          if (plain) k.keyCipher = encryptRawKey(plain);
        } catch {   }
      }
    }
  }

  writeFileSync(file, JSON.stringify(record, null, 2), "utf8");
  if (dbActive()) cacheSetScript(record);
}

function readAllRecords() {
  if (dbActive()) {
    return cacheAllScripts().map(normalizeRecord).filter((r) => r && r.scriptId);
  }
  return readAllRecordsFromFiles();
}

export function listAllScripts() {
  return readAllRecords();
}

export function readAllRecordsFromFiles() {
  ensureDir();
  const out = [];
  for (const name of readdirSync(DATA_DIR)) {
    if (!name.endsWith(".json")) continue;
    const file = fileFor(name.replace(/\.json$/, ""));
    if (!file || !existsSync(file)) continue;
    try {
      const rec = normalizeRecord(JSON.parse(readFileSync(file, "utf8")));
      if (rec && rec.scriptId) out.push(rec);
    } catch {  }
  }
  return out;
}

function effectiveKeyStatus(k) {
  if (k.status === "redeemed" || k.status === "revoked") return k.status;
  if (k.expiresAt && Date.now() > Date.parse(k.expiresAt)) return "expired";
  return k.status || "unused";
}

export function sanitizeKey(k, scriptId) {
  const status = effectiveKeyStatus(k);
  return {
    id: k.id,
    scriptId: scriptId || null,
    prefix: k.keyPrefix,
    status,
    createdBy: k.createdBy,
    createdAt: k.createdAt,
    expiresAt: k.expiresAt,
    redeemedBy: k.redeemedBy,
    redeemedByName: k.redeemedByName,
    redeemedAt: k.redeemedAt,
    hwidBound: Boolean(k.hwid),
    hwidMasked: k.hwid ? `****${String(k.hwid).slice(-4)}` : null,
    userBound: Boolean(k.boundUserId),
    boundUserId: k.boundUserId || null,
    boundUserName: k.boundUserName || null,
    verifiedUserName: k.verifiedUserName || null,
    deliveryFailCount: k.deliveryFailCount || 0,
    attestFailCount: k.attestFailCount || 0,
    deliveryLocked: isKeyDeliveryLocked(k),
    deliveryLockedUntil: k.deliveryLockedUntil || null,
    executionCount: k.executionCount,
    lastExecutedAt: k.lastExecutedAt,
    lastHwidResetAt: k.lastHwidResetAt,
  };
}

export function keyCounts(record) {
  const counts = { total: record.keys.length, unused: 0, redeemed: 0, revoked: 0, expired: 0 };
  for (const k of record.keys) {
    const s = effectiveKeyStatus(k);
    if (counts[s] !== undefined) counts[s] += 1;
  }
  return counts;
}

export function sanitizeScript(record, { includeKeys = false, includeSecret = false } = {}) {
  const meta = {
    scriptId: record.scriptId,
    id: record.scriptId,
    name: record.name || "(名称未設定)",
    ownerDiscordId: record.ownerDiscordId,
    ownerName: record.ownerName,
    preset: record.preset,
    antiTamper: record.antiTamper,
    keyless: record.keyless === true,
    allowedPlaceId: record.allowedPlaceId ?? null,
    contextPlaceId: record.contextPlaceId ?? null,
    version: record.version,
    createdAt: record.createdAt,
    updatedAt: record.updatedAt,
    expiresAt: record.expiresAt,
    executionCount: record.executionCount,
    lastExecutedAt: record.lastExecutedAt,
    revoked: record.revoked,
    legacy: record.source === null && record.payloadOnly !== true,
    hasSource: typeof record.source === "string",
    sourceStored: typeof record.source === "string",
    storeSource: record.storeSource === true,
    keyCounts: keyCounts(record),
  };

  if (includeSecret) meta.secretCode = record.secretCode || null;
  if (includeKeys) meta.keys = record.keys.map((k) => sanitizeKey(k, record.scriptId));
  return meta;
}

export function getScript(id) {
  return readRecord(id);
}

export function createLoaderScript({ ownerDiscordId, ownerName = null, name, source, storeSource = false, payload, token, preset, antiTamper, secretCode, keyless, payloadStamp = null, payloadPad = null, keyShareId = null, allowedPlaceId = null, contextPlaceId = null }) {
  const scriptId = newScriptId();
  const ts = nowIso();
  const record = normalizeRecord({
    scriptId,
    name: String(name || "無題のスクリプト").slice(0, 100),
    ownerDiscordId: String(ownerDiscordId),
    ownerName,
    source: storeSource === true && typeof source === "string" ? source : null,
    storeSource: storeSource === true,
    payloadOnly: !(storeSource === true && typeof source === "string"),
    payload,
    payloadStamp,
    payloadPad,
    keyShareId,
    token,

    preset: normalizePreset(preset),
    antiTamper: antiTamper !== false,

    secretCode: typeof secretCode === "string" && secretCode.trim() ? secretCode.trim().toUpperCase() : generateSecretCode(),
    keyless: keyless === true,
    allowedPlaceId: normalizePlaceId(allowedPlaceId),
    contextPlaceId: normalizePlaceId(contextPlaceId),
    fingerprints: [],
    version: 1,
    createdAt: ts,
    updatedAt: ts,
    keys: [],
  });
  writeRecord(record);
  return record;
}

export function createScript({ ownerDiscordId, payload, keyHash, token, expiresAt = null }) {
  const scriptId = newScriptId();
  const record = normalizeRecord({
    scriptId,
    ownerDiscordId: String(ownerDiscordId),
    source: null,
    payload,
    token,
    createdAt: nowIso(),
    expiresAt,
    keyHash,
    keys: [],
  });
  writeRecord(record);
  return record;
}

export function updateLoaderScript(id, ownerDiscordId, { name, source, storeSource, payload, token, preset, antiTamper, keyless, payloadStamp, payloadPad, keyShareId, allowedPlaceId, contextPlaceId }) {
  const record = readRecord(id);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return { ok: false, code: "FORBIDDEN" };
  if (record.source === null && record.payloadOnly !== true && typeof source !== "string") return { ok: false, code: "LEGACY" };
  if (typeof name === "string" && name.trim()) record.name = name.trim().slice(0, 100);

  if (typeof storeSource === "boolean") record.storeSource = storeSource;
  if (record.storeSource === true) {
    if (typeof source === "string" && source) record.source = source;
  } else {
    record.source = null;
  }
  record.payloadOnly = !(record.storeSource === true && typeof record.source === "string");
  if (typeof payload === "string" && payload) record.payload = payload;
  if (typeof token === "string" && token) record.token = token;
  if (typeof payloadStamp === "string") record.payloadStamp = payloadStamp;

  if (payloadPad !== undefined) {
    record.payloadPad = Number.isInteger(payloadPad) && payloadPad > 0 ? payloadPad >>> 0 : null;
  }

  if (keyShareId !== undefined) {
    record.keyShareId = typeof keyShareId === "string" && /^[a-f0-9]{24}$/.test(keyShareId) ? keyShareId : null;
  }

  if (preset !== undefined) record.preset = normalizePreset(preset);
  if (typeof antiTamper === "boolean") record.antiTamper = antiTamper;
  if (typeof keyless === "boolean") record.keyless = keyless;

  if (allowedPlaceId !== undefined) record.allowedPlaceId = normalizePlaceId(allowedPlaceId);
  if (contextPlaceId !== undefined) record.contextPlaceId = normalizePlaceId(contextPlaceId);
  record.version = (record.version || 1) + 1;
  record.updatedAt = nowIso();
  writeRecord(record);
  return { ok: true, record };
}

export function refreshScriptPayload(id, { payload, token, payloadStamp, payloadPad, keyShareId, preset, antiTamper, keepSource = false }) {
  const record = readRecord(id);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  record.payload = payload;
  if (preset !== undefined) record.preset = normalizePreset(preset);
  if (typeof antiTamper === "boolean") record.antiTamper = antiTamper;

  if (!(keepSource && record.storeSource === true && typeof record.source === "string")) {
    record.source = null;
    record.payloadOnly = true;
  } else {
    record.payloadOnly = false;
  }
  record.token = token;
  if (typeof payloadStamp === "string") record.payloadStamp = payloadStamp;
  if (payloadPad !== undefined) {
    record.payloadPad = Number.isInteger(payloadPad) && payloadPad > 0 ? payloadPad >>> 0 : null;
  }
  if (keyShareId !== undefined) {
    record.keyShareId = typeof keyShareId === "string" && /^[a-f0-9]{24}$/.test(keyShareId) ? keyShareId : null;
  }
  writeRecord(record);
  return { ok: true, record };
}

export function clearScriptSource(id) {
  const record = readRecord(id);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (record.source === null && record.payloadOnly === true && record.storeSource !== true) return { ok: true, record };
  record.source = null;
  record.storeSource = false;
  record.payloadOnly = true;
  writeRecord(record);
  return { ok: true, record };
}

export function recordDeliveryFingerprint(scriptId, { id, keyId = null, userId = null }) {
  const record = readRecord(scriptId);
  if (!record || !/^[a-f0-9]{32}$/.test(String(id || ""))) return null;
  const ts = nowIso();
  let entry = record.fingerprints.find((f) => f.id === id);
  if (!entry) {
    entry = { id, keyId: keyId ? String(keyId) : null, userId: userId ? String(userId) : null, generation: 0, issuedAt: ts, lastDeliveredAt: ts };
    record.fingerprints.push(entry);
  } else {
    entry.generation = (entry.generation || 0) + 1;
    if (keyId) entry.keyId = String(keyId);
    if (userId) entry.userId = String(userId);
    entry.lastDeliveredAt = ts;
  }
  record.fingerprints = record.fingerprints.slice(-500);
  writeRecord(record);
  return { generation: entry.generation, record };
}

export function findFingerprint(id) {
  if (!/^[a-f0-9]{32}$/.test(String(id || ""))) return null;
  for (const record of readAllRecords()) {
    const entry = (record.fingerprints || []).find((f) => f.id === id);
    if (entry) {
      const key = entry.keyId ? record.keys.find((k) => k.id === entry.keyId) : null;
      return {
        fingerprintId: id,
        scriptId: record.scriptId,
        scriptName: record.name,
        ownerDiscordId: record.ownerDiscordId,
        keyId: entry.keyId,
        keyPrefix: key ? key.keyPrefix : null,
        redeemedBy: key ? key.redeemedBy : null,
        redeemedByName: key ? key.redeemedByName : null,
        boundUserId: key ? key.boundUserId : null,
        boundUserName: key ? key.boundUserName : null,
        userId: entry.userId,
        generation: entry.generation,
        issuedAt: entry.issuedAt,
        lastDeliveredAt: entry.lastDeliveredAt,
      };
    }
  }
  return null;
}

export function deleteScript(id, ownerDiscordId) {
  const record = readRecord(id);
  if (!record) return false;
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return false;
  const file = fileFor(id);
  if (file && existsSync(file)) unlinkSync(file);
  if (dbActive()) cacheDeleteScript(id);
  return true;
}

export function isUsable(record) {
  if (!record) return false;
  if (record.revoked) return false;
  if (record.expiresAt && Date.now() > Date.parse(record.expiresAt)) return false;
  return true;
}

export function revokeScript(id, ownerDiscordId) {
  const record = readRecord(id);
  if (!record) return false;
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return false;
  record.revoked = true;
  record.revokedAt = nowIso();
  writeRecord(record);
  return true;
}

export function listByOwner(ownerDiscordId) {
  const out = readAllRecords()
    .filter((r) => String(r.ownerDiscordId) === String(ownerDiscordId))
    .map((r) => sanitizeScript(r, { includeSecret: true }));
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

export function findOwnedScript(query, ownerDiscordId) {
  const q = String(query || "").trim();
  if (!q) return null;
  const mine = readAllRecords().filter((r) => String(r.ownerDiscordId) === String(ownerDiscordId));
  return mine.find((r) => r.scriptId === q) || mine.find((r) => r.name === q) || null;
}

export function findScript(query) {
  const q = String(query || "").trim();
  if (!q) return null;
  const all = readAllRecords();
  return all.find((r) => r.scriptId === q) || all.find((r) => r.name === q) || null;
}

function appendKeys(record, createdBy, { count = 1, expiresInDays = null, maxCount = 20, brand } = {}) {
  const cap = Math.max(1, Math.floor(Number(maxCount) || 20));
  const n = Math.max(1, Math.min(cap, Math.floor(Number(count) || 1)));
  const expiresAt =
    expiresInDays !== null && expiresInDays !== undefined && Number(expiresInDays) > 0
      ? new Date(Date.now() + Number(expiresInDays) * 24 * 60 * 60 * 1000).toISOString()
      : null;
  const rawKeys = [];
  for (let i = 0; i < n; i++) {
    const rawKey = generateUserKey(brand);
    const key = normalizeKey({
      id: randomBytes(8).toString("hex"),
      keyHash: hashKey(rawKey),
      keyCipher: encryptRawKey(rawKey),
      keyPrefix: keyPrefixOf(rawKey),
      createdBy: String(createdBy),
      createdAt: nowIso(),
      expiresAt,
      status: "unused",
    });
    record.keys.push(key);
    rawKeys.push({ id: key.id, rawKey, prefix: key.keyPrefix, expiresAt });
  }
  writeRecord(record);
  return rawKeys;
}

export function createKeys(scriptId, ownerDiscordId, { count = 1, expiresInDays = null, brand } = {}) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return { ok: false, code: "FORBIDDEN" };
  const rawKeys = appendKeys(record, ownerDiscordId, { count, expiresInDays, maxCount: 20, brand });
  return { ok: true, rawKeys };
}

export function createKeysAuthorized(scriptId, actorDiscordId, { count = 1, expiresInDays = null, maxCount = 1000, allowNonOwner = false, brand } = {}) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (!allowNonOwner && String(record.ownerDiscordId) !== String(actorDiscordId)) {
    return { ok: false, code: "FORBIDDEN" };
  }
  const rawKeys = appendKeys(record, actorDiscordId, { count, expiresInDays, maxCount, brand });
  return { ok: true, record, rawKeys };
}

export function listKeys(scriptId, ownerDiscordId) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return { ok: false, code: "FORBIDDEN" };
  return { ok: true, keys: record.keys.map((k) => sanitizeKey(k, scriptId)) };
}

export function revokeKey(scriptId, keyId, ownerDiscordId) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return { ok: false, code: "FORBIDDEN" };
  const key = record.keys.find((k) => k.id === keyId);
  if (!key) return { ok: false, code: "KEY_NOT_FOUND" };
  key.status = "revoked";
  writeRecord(record);
  return { ok: true };
}

export function revokeKeyInternal(scriptId, keyId) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  const key = record.keys.find((k) => k.id === keyId);
  if (!key) return { ok: false, code: "KEY_NOT_FOUND" };
  key.status = "revoked";
  writeRecord(record);
  return { ok: true };
}

export function resetHwidByOwner(scriptId, keyId, ownerDiscordId) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, code: "NOT_FOUND" };
  if (String(record.ownerDiscordId) !== String(ownerDiscordId)) return { ok: false, code: "FORBIDDEN" };
  const key = record.keys.find((k) => k.id === keyId);
  if (!key) return { ok: false, code: "KEY_NOT_FOUND" };
  key.hwid = null;
  key.boundUserId = null;
  key.boundUserName = null;
  key.verifiedUserName = null;
  key.deliveryFailCount = 0;
  key.attestFailCount = 0;
  key.deliveryLockedUntil = null;
  key.lastHwidResetAt = nowIso();
  writeRecord(record);
  return { ok: true };
}

function findKeyByHash(record, hash) {
  return record.keys.find((k) => hashesEqual(k.keyHash, hash)) || null;
}

export function redeemKey(rawKeyInput, user, { scriptId = null } = {}) {
  const rawKey = normalizeRawKey(rawKeyInput);
  if (!rawKey) return { ok: false, code: "NOT_FOUND" };
  const hash = hashKey(rawKey);

  let record = null;
  let key = null;
  if (scriptId) {
    record = readRecord(scriptId);
    if (!record) return { ok: false, code: "SCRIPT_NOT_FOUND" };

    if (record.keyless === true) return { ok: false, code: "KEYLESS", record };
    key = findKeyByHash(record, hash);
    if (!key) return { ok: false, code: "NOT_FOUND" };
  } else {
    for (const rec of readAllRecords()) {
      const found = findKeyByHash(rec, hash);
      if (found) {
        record = rec;
        key = found;
        break;
      }
    }
    if (!key) return { ok: false, code: "NOT_FOUND" };
  }

  if (key.status === "revoked") return { ok: false, code: "REVOKED" };
  const status = effectiveKeyStatus(key);
  if (status === "expired") return { ok: false, code: "EXPIRED" };
  if (key.status === "redeemed") {
    if (String(key.redeemedBy) === String(user.id)) {
      return { ok: false, code: "ALREADY_YOU", record, key: sanitizeKey(key, record.scriptId) };
    }
    return { ok: false, code: "ALREADY_OTHER" };
  }

  key.status = "redeemed";
  key.redeemedBy = String(user.id);
  key.redeemedByName = user.username || null;
  key.redeemedAt = nowIso();
  writeRecord(record);
  return { ok: true, record, key: sanitizeKey(key, record.scriptId) };
}

export function findRedeemedKeyRecord(scriptId, userId) {
  const record = readRecord(scriptId);
  if (!record) return { record: null, key: null };
  const key =
    record.keys.find((k) => k.status === "redeemed" && String(k.redeemedBy) === String(userId)) || null;
  return { record, key };
}

export function getRawKeyForRedeemedUser(scriptId, userId) {
  const { record, key } = findRedeemedKeyRecord(scriptId, userId);
  if (!record) return { record: null, key: null, rawKey: null };
  if (!key) return { record, key: null, rawKey: null };
  const rawKey = key.keyCipher ? decryptRawKey(key.keyCipher) : null;
  return { record, key, rawKey };
}

export function listRedeemedBy(userId) {
  const out = [];
  for (const record of readAllRecords()) {
    const key = record.keys.find(
      (k) => k.status === "redeemed" && String(k.redeemedBy) === String(userId)
    );
    if (!key) continue;
    out.push({
      ...sanitizeScript(record),
      myKey: sanitizeKey(key, record.scriptId),
    });
  }
  out.sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));
  return out;
}

export function resetHwidForUser(scriptId, userId, cooldownHours = hwidResetCooldownHours()) {
  const { record, key } = findRedeemedKeyRecord(scriptId, userId);
  if (!record) return { ok: false, code: "SCRIPT_NOT_FOUND" };
  if (!key) return { ok: false, code: "NO_KEY" };
  if (!key.hwid && !key.boundUserId) return { ok: false, code: "NOT_BOUND" };
  const cd = Number(cooldownHours);
  if (Number.isFinite(cd) && cd > 0 && key.lastHwidResetAt) {
    const elapsedMs = Date.now() - Date.parse(key.lastHwidResetAt);
    const cdMs = cd * 60 * 60 * 1000;
    if (elapsedMs < cdMs) {
      return {
        ok: false,
        code: "COOLDOWN",
        remainingHours: Math.ceil((cdMs - elapsedMs) / (60 * 60 * 1000)),
      };
    }
  }
  key.hwid = null;
  key.boundUserId = null;
  key.boundUserName = null;
  key.verifiedUserName = null;
  key.deliveryFailCount = 0;
  key.attestFailCount = 0;
  key.deliveryLockedUntil = null;
  key.lastHwidResetAt = nowIso();
  writeRecord(record);
  return { ok: true };
}

export function normalizeIdentity(identity) {
  const uid = identity && typeof identity.uid === "string" ? identity.uid.trim() : "";
  const uname = identity && typeof identity.uname === "string" ? identity.uname.trim() : "";
  if (!uid || !uname) return null;
  return { uid, uname };
}

function checkUserBinding(key, identity, verifiedName = null) {
  const idn = normalizeIdentity(identity);
  if (!key.boundUserId) {
    if (idn) {
      key.boundUserId = idn.uid;
      key.boundUserName = idn.uname;
      if (verifiedName) key.verifiedUserName = verifiedName;
    }
    return { ok: true };
  }
  if (!idn) return { ok: false, reason: "USER_MISSING" };
  if (String(key.boundUserId) !== idn.uid) return { ok: false, reason: "USER_MISMATCH" };
  if (String(key.boundUserName || "").toLowerCase() !== idn.uname.toLowerCase()) {

    if (verifiedName && verifiedName.toLowerCase() === idn.uname.toLowerCase()) {
      key.boundUserName = idn.uname;
      key.verifiedUserName = verifiedName;
      return { ok: true };
    }
    return { ok: false, reason: "USER_MISMATCH" };
  }
  if (verifiedName) key.verifiedUserName = verifiedName;
  return { ok: true };
}

export function validateKeylessRawAccess(scriptId, extras = {}) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, reason: "SCRIPT_NOT_FOUND" };
  if (!isUsable(record)) return { ok: false, reason: "SCRIPT_UNUSABLE" };
  if (record.keyless !== true) return { ok: false, reason: "KEY_REQUIRED" };

  const place = checkPlaceAllowlist(record, extras);
  if (!place.ok) return place;
  const ts = nowIso();
  record.executionCount = (record.executionCount || 0) + 1;
  record.lastExecutedAt = ts;
  writeRecord(record);
  return { ok: true, record, keyless: true };
}

function checkPlaceAllowlist(record, extras) {
  if (!record || record.allowedPlaceId === null || record.allowedPlaceId === undefined) return { ok: true };
  const presented = normalizePlaceId(extras && extras.placeId);
  if (presented !== record.allowedPlaceId) return { ok: false, reason: "PLACE_MISMATCH" };
  return { ok: true };
}

function validateKeyDelivery(record, key, hwid, identity, extras) {
  if (key.status === "revoked") return { ok: false, reason: "KEY_REVOKED" };
  if (effectiveKeyStatus(key) === "expired") return { ok: false, reason: "KEY_EXPIRED" };
  if (key.status !== "redeemed" || !key.redeemedBy) return { ok: false, reason: "KEY_NOT_REDEEMED" };
  if (isKeyDeliveryLocked(key)) return { ok: false, reason: "KEY_LOCKED" };

  const suppliedHwid = typeof hwid === "string" ? hwid.trim() : "";
  if (!suppliedHwid) return { ok: false, reason: "HWID_MISSING" };

  const pre = {
    hwid: key.hwid,
    uid: key.boundUserId,
    uname: key.boundUserName,
    verified: key.verifiedUserName,
  };
  const failCounted = (reason) => {
    key.hwid = pre.hwid;
    key.boundUserId = pre.uid;
    key.boundUserName = pre.uname;
    key.verifiedUserName = pre.verified;
    bumpDeliveryFailure(key);
    writeRecord(record);
    return { ok: false, reason };
  };

  if (!key.hwid) {
    key.hwid = suppliedHwid;
  } else if (key.hwid !== suppliedHwid) {
    return failCounted("HWID_MISMATCH");
  }

  const verifiedName = extras && typeof extras.verifiedName === "string" && extras.verifiedName ? extras.verifiedName : null;
  const userCheck = checkUserBinding(key, identity, verifiedName);
  if (!userCheck.ok) return failCounted(userCheck.reason);

  key.deliveryFailCount = 0;
  key.attestFailCount = 0;
  key.deliveryLockedUntil = null;
  const ts = nowIso();
  key.executionCount = (key.executionCount || 0) + 1;
  key.lastExecutedAt = ts;
  record.executionCount = (record.executionCount || 0) + 1;
  record.lastExecutedAt = ts;
  writeRecord(record);
  return { ok: true };
}

export function validateRawAccess(scriptId, rawKeyInput, hwid, identity = null, extras = {}) {
  const record = readRecord(scriptId);
  if (!record) return { ok: false, reason: "SCRIPT_NOT_FOUND" };
  if (!isUsable(record)) return { ok: false, reason: "SCRIPT_UNUSABLE" };

  if (record.keyless === true) return validateKeylessRawAccess(scriptId, extras);

  const place = checkPlaceAllowlist(record, extras);
  if (!place.ok) return place;

  const rawKey = normalizeRawKey(rawKeyInput || "");
  if (!rawKey) return { ok: false, reason: "KEY_NOT_FOUND" };
  const key = findKeyByHash(record, hashKey(rawKey));
  if (!key) return { ok: false, reason: "KEY_NOT_FOUND" };

  const r = validateKeyDelivery(record, key, hwid, identity, extras);
  if (!r.ok) return r;
  return { ok: true, record, key };
}

export function validateRawAccessByKey(rawKeyInput, hwid, identity = null, extras = {}) {
  const rawKey = normalizeRawKey(rawKeyInput || "");
  if (!rawKey) return { ok: false, reason: "KEY_NOT_FOUND" };
  const hash = hashKey(rawKey);
  let record = null;
  let key = null;
  for (const rec of readAllRecords()) {
    const found = findKeyByHash(rec, hash);
    if (found) {
      record = rec;
      key = found;
      break;
    }
  }
  if (!record || !key) return { ok: false, reason: "KEY_NOT_FOUND" };
  if (!isUsable(record)) return { ok: false, reason: "SCRIPT_UNUSABLE" };

  const place = checkPlaceAllowlist(record, extras);
  if (!place.ok) return place;

  const r = validateKeyDelivery(record, key, hwid, identity, extras);
  if (!r.ok) return r;
  return { ok: true, record, key };
}

export function keyMatches(record, key) {
  if (!record || typeof key !== "string" || key.length === 0) return false;
  return hashesEqual(hashKey(key), record.legacyKeyHash || record.keyHash || "");
}

export function recordExecution(id) {
  const record = readRecord(id);
  if (!record) return null;
  record.executionCount = (record.executionCount || 0) + 1;
  record.lastExecutedAt = nowIso();
  writeRecord(record);
  return record;
}
