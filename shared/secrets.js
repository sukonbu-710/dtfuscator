import { createHash } from "node:crypto";

import { get as configGet } from "./config.js";

export const MIN_SECRET_LENGTH = 16;
export const RECOMMENDED_SECRET_LENGTH = 32;

const KNOWN_WEAK_HASHES = new Set([
  "dee22d21cd9e0e164f184af16bdf8e6a4e4905d2076746d2596e3cd2f7ecf6c4",
  "8f684ad86dc5723a104e269575816ff49a8a94cc7aad422e632d52fdc18c6845",
]);

const PLACEHOLDER_PATTERNS = [
  /^change[-_ ]?me/i,
  /^your[-_ ]/i,
  /^example/i,
  /^placeholder/i,
  /^<.*>$/,
  /^(.)\1{7,}$/,
];

export function checkSecretValue(value) {
  const v = typeof value === "string" ? value : "";
  if (!v.trim()) return { ok: false, reason: "UNSET" };
  const hash = createHash("sha256").update(v, "utf8").digest("hex");
  if (KNOWN_WEAK_HASHES.has(hash)) return { ok: false, reason: "KNOWN_WEAK" };
  if (PLACEHOLDER_PATTERNS.some((re) => re.test(v.trim()))) {
    return { ok: false, reason: "KNOWN_WEAK" };
  }
  if (v.length < MIN_SECRET_LENGTH) return { ok: false, reason: "TOO_SHORT" };
  if (v.length < RECOMMENDED_SECRET_LENGTH) return { ok: true, warn: "SHORT" };
  return { ok: true };
}

const REASON_TEXT = {
  UNSET: "未設定です",
  TOO_SHORT: `${MIN_SECRET_LENGTH} 文字未満です`,
  KNOWN_WEAK: "既知の弱い値（旧フォールバック／例示値）です",
};

export function assertStrongSecrets() {
  const problems = [];
  const session = checkSecretValue(configGet("SESSION_SECRET", ""));
  if (!session.ok) problems.push(`SESSION_SECRET: ${REASON_TEXT[session.reason]}`);
  else if (session.warn) {
    console.warn(
      `[SK][security] SESSION_SECRET が ${RECOMMENDED_SECRET_LENGTH} 文字未満です。本番では ${RECOMMENDED_SECRET_LENGTH} 文字以上のランダム値を使ってください。`
    );
  }
  for (const key of ["SK_KEY_SECRET", "GATE_SECRET", "BOT_API_TOKEN"]) {
    const raw = configGet(key, "");
    if (!raw) continue;
    const r = checkSecretValue(raw);
    if (!r.ok) problems.push(`${key}: ${REASON_TEXT[r.reason]}`);
    else if (r.warn) {
      console.warn(`[SK][security] ${key} が ${RECOMMENDED_SECRET_LENGTH} 文字未満です（推奨 ${RECOMMENDED_SECRET_LENGTH} 文字以上）。`);
    }
  }
  if (problems.length) {
    throw new Error(
      "[SK][security] 秘密設定が安全でないため起動を中止します（fail-closed）:\n" +
        problems.map((p) => `  - ${p}`).join("\n") +
        "\nconfig.local.json または環境変数に、十分に長いランダム値を設定してください。"
    );
  }
}

export function requireSecretMaterial(keys, purpose) {
  for (const key of keys) {
    const raw = configGet(key, "");
    if (!raw) continue;
    const r = checkSecretValue(raw);
    if (!r.ok) {
      throw new Error(`[SK][security] ${key} が安全でないため ${purpose} を実行できません（${REASON_TEXT[r.reason]}）。`);
    }
    return raw;
  }
  throw new Error(
    `[SK][security] ${keys.join(" / ")} が未設定のため ${purpose} を実行できません。config.local.json または環境変数に設定してください。`
  );
}
