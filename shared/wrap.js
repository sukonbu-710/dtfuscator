import { chacha20Crypt, newChaChaMaterial, embedCipherTable } from "./chacha.js";
import { aeadEncrypt } from "./aead.js";
import { lzCompress, base85Encode } from "./compress.js";

export function encryptBytes(plain, key, nonce) {
  return chacha20Crypt(plain, key, nonce);
}
export function decryptBytes(cipher, key, nonce) {
  return chacha20Crypt(cipher, key, nonce);
}

export function encryptForDelivery(plaintext, material = null, aad = null, opts = {}) {
  const { key, nonce } = material || newChaChaMaterial();
  const plainBuf = Buffer.from(String(plaintext), "utf8");
  const { cipher, tag } = aeadEncrypt(lzCompress(plainBuf), key, nonce, aad);
  const body = opts.rawBody ? base85Encode(cipher) : embedCipherTable(cipher);
  return {
    body,
    keyHex: key.toString("hex"),
    nonceHex: nonce.toString("hex"),
    tagHex: tag.toString("hex"),
    cipherLen: cipher.length,
    plainLen: plainBuf.length,
  };
}
