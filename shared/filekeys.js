import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, unlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";

import { DATA_DIR, encryptRawKey, decryptRawKey, generateRawKey, hashKey, isLegacyKeyCipher } from "./store.js";
import { validateGeoAttest } from "./geoattest.js";
import { getOracle, validateErrorFingerprints } from "./oracle.js";

const FILEKEY_DIR = join(dirname(DATA_DIR), "filekeys");

function ensureDir() {
  if (!existsSync(FILEKEY_DIR)) mkdirSync(FILEKEY_DIR, { recursive: true });
}

function fileFor(fileId) {
  if (typeof fileId !== "string" || !/^[a-f0-9]{24}$/.test(fileId)) return null;
  return join(FILEKEY_DIR, `${fileId}.json`);
}

function readRecord(fileId) {
  const f = fileFor(fileId);
  if (!f || !existsSync(f)) return null;
  try {
    return JSON.parse(readFileSync(f, "utf8"));
  } catch {
    return null;
  }
}

function writeRecord(rec) {
  ensureDir();
  writeFileSync(fileFor(rec.fileId), JSON.stringify(rec, null, 2));
}

export const FILEKEY_ATTEST_LOCK_THRESHOLD = 8;

export const FILEKEY_ATTEST_LOCK_MS = 15 * 60 * 1000;

export function createFileKey({ ownerDiscordId, ownerName = null, fileId: givenId = null, token: givenToken = null, shareHex, nonceHex, bindHwid = false, stamp = null }) {
  const fileId = givenId || randomBytes(12).toString("hex");
  const token = givenToken || generateRawKey();
  const rec = {
    fileId,
    kind: "file",
    ownerDiscordId: String(ownerDiscordId || ""),
    ownerName,
    keyCipher: encryptRawKey(`${shareHex}:${nonceHex}`),
    tokenHash: hashKey(token),
    tokenPrefix: token.split("-").slice(0, 2).join("-"),
    revoked: false,
    bindHwid: bindHwid === true,
    boundHwid: null,
    stamp: typeof stamp === "string" && stamp ? stamp : null,
    attestFailCount: 0,
    attestLockedUntil: null,
    fetchCount: 0,
    lastFetchedAt: null,
    createdAt: new Date().toISOString(),
  };
  writeRecord(rec);
  return { fileId, token };
}

export function getFileKeyMeta(fileId) {
  const rec = readRecord(fileId);
  if (!rec) return null;
  const { keyCipher, tokenHash, ...meta } = rec;
  return meta;
}

export function listFileKeysByOwner(ownerDiscordId) {
  ensureDir();
  const out = [];
  for (const name of readdirSync(FILEKEY_DIR)) {
    if (!name.endsWith(".json")) continue;
    try {
      const rec = JSON.parse(readFileSync(join(FILEKEY_DIR, name), "utf8"));
      if (rec.ownerDiscordId === String(ownerDiscordId)) {
        const { keyCipher, tokenHash, ...meta } = rec;
        out.push(meta);
      }
    } catch {   }
  }
  return out.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
}

export function revokeFileKey(fileId, ownerDiscordId) {
  const rec = readRecord(fileId);
  if (!rec || rec.ownerDiscordId !== String(ownerDiscordId)) return false;
  rec.revoked = true;
  writeRecord(rec);
  return true;
}

export function fetchFileKey({ fileId, token, hwid, at, stamp, geo, efp, currentStamp = null }) {
  const rec = readRecord(fileId);
  if (!rec) return { ok: false, reason: "NOT_FOUND" };
  if (rec.revoked) return { ok: false, reason: "REVOKED" };
  const supplied = hashKey(String(token || "").trim().toUpperCase());
  const a = Buffer.from(supplied, "hex");
  const b = Buffer.from(rec.tokenHash || "", "hex");
  if (a.length !== b.length || !timingSafeEqual(a, b)) return { ok: false, reason: "BAD_TOKEN" };

  const attestLockedUntil = typeof rec.attestLockedUntil === "string" ? Date.parse(rec.attestLockedUntil) : NaN;
  if (Number.isFinite(attestLockedUntil) && attestLockedUntil > Date.now()) {
    return { ok: false, reason: "ATTEST_LOCKED" };
  }
  const atRaw = typeof at === "string" ? at : "";
  const atOk = /^\d{1,10}$/.test(atRaw) && Number(atRaw) === 0;
  const stampOk = typeof rec.stamp === "string" && rec.stamp !== "" && typeof stamp === "string" && stamp === rec.stamp;

  const isCurrentGen = !currentStamp || rec.stamp === currentStamp;
  const oracle = isCurrentGen ? getOracle() : null;
  const geoOk = validateGeoAttest(geo, oracle);
  const efpOk = validateErrorFingerprints(efp, oracle);
  if (!atOk || !stampOk || !geoOk || !efpOk) {
    rec.attestFailCount = Math.max(0, Math.floor(Number(rec.attestFailCount || 0)) || 0) + 1;
    if (rec.attestFailCount >= FILEKEY_ATTEST_LOCK_THRESHOLD) {
      rec.attestLockedUntil = new Date(Date.now() + FILEKEY_ATTEST_LOCK_MS).toISOString();
    }
    writeRecord(rec);
    return { ok: false, reason: !atOk ? "ATTEST_INVALID" : !stampOk ? "ATTEST_STAMP" : !geoOk ? "ATTEST_GEO" : "ATTEST_EFP" };
  }
  if (rec.bindHwid) {
    const hw = typeof hwid === "string" ? hwid.trim() : "";
    if (!hw) return { ok: false, reason: "HWID_MISSING" };
    if (!rec.boundHwid) {
      rec.boundHwid = hw;
    } else if (rec.boundHwid !== hw) {
      return { ok: false, reason: "HWID_MISMATCH" };
    }
  }
  const plain = decryptRawKey(rec.keyCipher);
  if (!plain || !plain.includes(":")) return { ok: false, reason: "KEY_BROKEN" };
  const [shareHex, nonceHex] = plain.split(":");

  if (isLegacyKeyCipher(rec.keyCipher)) {
    try {
      rec.keyCipher = encryptRawKey(plain);
    } catch {  }
  }
  rec.attestFailCount = 0;
  rec.attestLockedUntil = null;
  rec.fetchCount = (rec.fetchCount || 0) + 1;
  rec.lastFetchedAt = new Date().toISOString();
  writeRecord(rec);
  return { ok: true, shareHex, nonceHex };
}

export function deleteFileKey(fileId) {
  const f = fileFor(fileId);
  if (f && existsSync(f)) unlinkSync(f);
}
