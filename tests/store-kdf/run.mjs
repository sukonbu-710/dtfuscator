import { execFileSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

const dataRoot = mkdtempSync(join(tmpdir(), "sk-store-kdf-"));
const SECRET = "fixture-secret-for-kdf-test";
const RAW_KEY = "SK-ABCDEFGH-JKMNPQRS-TUVW2345";

process.env.SK_DATA_DIR = join(dataRoot, "scripts");
process.env.SK_KEY_SECRET = SECRET;
process.env.SESSION_SECRET = SECRET;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? ` — ${detail}` : ""}`);
  if (!ok) failures++;
};

function buildLegacyBlob(rawKey, secret) {
  const key = createHash("sha256").update(String(secret), "utf8").digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const enc = Buffer.concat([cipher.update(String(rawKey), "utf8"), cipher.final()]);
  const tag = cipher.getAuthTag();
  return [iv.toString("base64"), tag.toString("base64"), enc.toString("base64")].join(".");
}

const legacyBlob = buildLegacyBlob(RAW_KEY, SECRET);

const store = await import(pathToFileURL(join(root, "shared", "store.js")).href);

check("legacy blob decrypts after change (dual-read)", store.decryptRawKey(legacyBlob) === RAW_KEY);

const v2Blob = store.encryptRawKey(RAW_KEY);
check("encryptRawKey emits v2 format", v2Blob.startsWith("v2."), v2Blob.split(".").length === 4 ? "4 fields" : v2Blob);
check("v2 blob round-trips", store.decryptRawKey(v2Blob) === RAW_KEY);
check("isLegacyKeyCipher distinguishes formats", store.isLegacyKeyCipher(legacyBlob) === true && store.isLegacyKeyCipher(v2Blob) === false);

const saltFile = join(dataRoot, "key-cipher-kdf.json");
check("per-install salt file created", existsSync(saltFile), saltFile);
try {
  const parsed = JSON.parse(readFileSync(saltFile, "utf8"));
  check("salt file holds >=16 byte salt", Buffer.from(String(parsed.salt || ""), "base64").length >= 16);
} catch {
  check("salt file holds >=16 byte salt", false, "unparseable");
}

const scriptId = "0123456789abcdef01234567";
const rec = {
  scriptId,
  id: scriptId,
  ownerDiscordId: "111222333",
  name: "kdf-fixture",
  source: "print('fixture')",
  payload: "",
  keys: [
    {
      id: "key-fixture-1",
      keyHash: store.hashKey(RAW_KEY),
      keyCipher: legacyBlob,
      keyPrefix: "SK-ABCDEFGH",
      status: "unused",
      createdAt: new Date().toISOString(),
    },
  ],
};
mkdirSync(process.env.SK_DATA_DIR, { recursive: true });
writeFileSync(join(process.env.SK_DATA_DIR, `${scriptId}.json`), JSON.stringify(rec, null, 2), "utf8");
check("record write path runs", store.noteDeliveryFailure(scriptId, "key-fixture-1") === true);
const saved = JSON.parse(readFileSync(join(process.env.SK_DATA_DIR, `${scriptId}.json`), "utf8"));
const migrated = saved.keys[0].keyCipher;
check("keyCipher migrated to v2 on write", typeof migrated === "string" && migrated.startsWith("v2."));
check("migrated blob still decrypts to the same raw key", store.decryptRawKey(migrated) === RAW_KEY);
check("key lookup still works after migration", Boolean(store.peekKeyByRawKey(RAW_KEY)));

const childFile = join(dataRoot, "child.mjs");
writeFileSync(
  childFile,
  `import { decryptRawKey } from ${JSON.stringify(pathToFileURL(join(root, "shared", "store.js")).href)};
const [v2, legacy] = process.argv.slice(2);
console.log(JSON.stringify({ v2: decryptRawKey(v2), legacy: decryptRawKey(legacy) }));
`,
  "utf8"
);
const childOut = execFileSync(process.execPath, [childFile, v2Blob, legacyBlob], {
  env: {
    ...process.env,
    SK_DATA_DIR: join(dataRoot, "scripts"),
    SK_KEY_SECRET: "a-different-secret",
    SESSION_SECRET: "a-different-secret",
  },
  encoding: "utf8",
});
const childResult = JSON.parse(childOut.trim().split("\n").pop());
check("wrong secret cannot decrypt v2 blob", childResult.v2 === null);
check("wrong secret cannot decrypt legacy blob", childResult.legacy === null);

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
