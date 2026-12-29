import { randomBytes } from "node:crypto";
import { aeadEncrypt } from "./aead.js";
import { lzCompress, base85Encode } from "./compress.js";

export const GUARD_AAD_PREFIX = "dtfuscator-guard-v2|";
export function guardAad(stamp) { return Buffer.from(GUARD_AAD_PREFIX + String(stamp || ""), "utf8"); }
export function encryptGuard(plainText, keyBuf, stamp = "") {
  const nonce = randomBytes(12);
  const plainBuf = Buffer.from(String(plainText), "utf8");
  const { cipher, tag } = aeadEncrypt(lzCompress(plainBuf), keyBuf, nonce, guardAad(stamp));
  return {
    nonce,
    cipher,
    tag,
    cipherLen: cipher.length,
    plainLen: plainBuf.length,
    base85: base85Encode(cipher),
  };
}

export function guardTicketLines(enc, chunkSize = 6000) {
  const lines = [];
  for (let i = 0; i < enc.base85.length; i += chunkSize) {
    lines.push(`--SKGUARD:${enc.base85.slice(i, i + chunkSize)}`);
  }
  lines.push(`--SKGNONCE:${enc.nonce.toString("hex")}`);
  lines.push(`--SKGTAG:${enc.tag.toString("hex")}`);
  lines.push(`--SKGCLEN:${enc.cipherLen}`);
  lines.push(`--SKGPLEN:${enc.plainLen}`);
  return lines;
}
