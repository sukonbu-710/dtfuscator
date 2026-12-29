import { writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createCipheriv, randomBytes } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-chacha-"));
const { chacha20Crypt, chachaLuaSource, embedCipherTable } = await import(join(root, "shared", "chacha.js"));
const { base85LuaSource } = await import(join(root, "shared", "compress.js"));
const { fnv1a32Hex, fnvLuaSource } = await import(join(root, "shared", "hash.js"));

let failures = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`); if (!ok) failures++; };

{
  const ks = chacha20Crypt(Buffer.alloc(64, 0), Buffer.alloc(32, 0), Buffer.alloc(12, 0));
  const expected = "76b8e0ada0f13d90405d6ae55386bd28bdd219b8a08ded1aa836efcc8b770dc7da41597c5157488d7724e03fb8d84a376a43b8f41518a11cc387b669b2ee6586";
  check("RFC8439 A.1 vector", ks.toString("hex") === expected);
}

{
  let ok = true;
  for (const size of [0, 1, 63, 64, 65, 1000, 65537]) {
    const key = randomBytes(32), nonce = randomBytes(12), data = randomBytes(size);
    const mine = chacha20Crypt(data, key, nonce);
    const iv = Buffer.concat([Buffer.alloc(4, 0), nonce]);
    const c = createCipheriv("chacha20", key, iv);
    const ref = Buffer.concat([c.update(data), c.final()]);
    if (!mine.equals(ref)) { ok = false; break; }
  }
  check("OpenSSL cross-check (sizes 0..65537)", ok);
}

{
  const sizes = [0, 1, 63, 64, 65, 4096, 120000];
  const cases = sizes.map((n) => {
    const key = randomBytes(32), nonce = randomBytes(12), plain = randomBytes(n);
    const cipher = chacha20Crypt(plain, key, nonce);
    return { n, keyHex: key.toString("hex"), nonceHex: nonce.toString("hex"), cipher, expected: fnv1a32Hex(plain) };
  });
  const lua = [
    fnvLuaSource("fnv"),
    chachaLuaSource("cc"),
    base85LuaSource("b85"),
    `local function unhex(h) local t = {} for i = 1, #h, 2 do t[#t + 1] = string.char(tonumber(h:sub(i, i + 1), 16)) end return table.concat(t) end`,
    "local cases = {",
    ...cases.map((c) => `  { ct = b85(table.concat(${embedCipherTable(c.cipher)}), ${c.n}), key = unhex("${c.keyHex}"), nonce = unhex("${c.nonceHex}"), expected = "${c.expected}", n = ${c.n} },`),
    "}",
    `for i, c in ipairs(cases) do local p = cc(c.ct, c.key, c.nonce) print(i, #p == c.n and fnv(p) == c.expected and "MATCH" or "MISMATCH") end`,
  ].join("\n");
  const file = join(work, "roundtrip.lua");
  writeFileSync(file, lua);
  try {
    const out = execFileSync(LUAU, [file], { encoding: "utf8", timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
    const matches = (out.match(/MATCH/g) || []).length;
    check("Node->Luau round-trip (0,1,63,64,65,4096,120000)", matches === sizes.length && !out.includes("MISMATCH"), out.trim().split("\n").slice(0, 2).join(" "));
  } catch (e) {
    check("Node->Luau round-trip", false, String(e.stdout || e.message).slice(0, 200));
  }
}

{
  const { aeadEncrypt, aeadDecrypt, aeadLuaSource } = await import(join(root, "shared", "aead.js"));

  const key = Buffer.from("808182838485868788898a8b8c8d8e8f909192939495969798999a9b9c9d9e9f", "hex");
  const nonce = Buffer.from("070000004041424344454647", "hex");
  const aad = Buffer.from("50515253c0c1c2c3c4c5c6c7", "hex");
  const plain = Buffer.from("Ladies and Gentlemen of the class of '99: If I could offer you only one tip for the future, sunscreen would be it.", "utf8");

  const expectCtBlock1 = "d31a8d34648e60db7b86afbc53ef7ec2a4aded51296e08fea9e2b5a736ee62d63dbea45e8ca9671282fafb69da92728b1a71de0a9e060b2905d6a5b67ecd3b3692";
  const expectTag = "1ae10b594f09e26a7e902ecbd0600691";
  const enc = aeadEncrypt(plain, key, nonce, aad);
  check("AEAD Node: RFC 8439 A.5 vector (ciphertext block 1 + length)", enc.cipher.length === plain.length && enc.cipher.toString("hex").startsWith(expectCtBlock1));
  check("AEAD Node: RFC 8439 A.5 vector (tag)", enc.tag.toString("hex") === expectTag);
  check("AEAD Node: decrypt round-trip", aeadDecrypt(enc.cipher, key, nonce, enc.tag, aad).equals(plain));
  let tamperThrew = false;
  try {
    const bad = Buffer.from(enc.cipher); bad[10] ^= 1;
    aeadDecrypt(bad, key, nonce, enc.tag, aad);
  } catch { tamperThrew = true; }
  check("AEAD Node: tampered ciphertext rejected", tamperThrew);

  const hex = (b) => Buffer.from(b).toString("hex");
  const cases = [
    { name: "rfc", key, nonce, aad, plain },
    { name: "noaad-empty", key: randomBytes(32), nonce: randomBytes(12), aad: null, plain: Buffer.alloc(0) },
    { name: "noaad-1", key: randomBytes(32), nonce: randomBytes(12), aad: null, plain: randomBytes(1) },
    { name: "noaad-16", key: randomBytes(32), nonce: randomBytes(12), aad: null, plain: randomBytes(16) },
    { name: "noaad-17", key: randomBytes(32), nonce: randomBytes(12), aad: null, plain: randomBytes(17) },
    { name: "aad-odd", key: randomBytes(32), nonce: randomBytes(12), aad: randomBytes(31), plain: randomBytes(1000) },
    { name: "big-64k", key: randomBytes(32), nonce: randomBytes(12), aad: null, plain: randomBytes(65536) },
  ].map((c) => {
    const e = aeadEncrypt(c.plain, c.key, c.nonce, c.aad);
    return { ...c, ct: e.cipher, tag: e.tag };
  });
  const luaCases = cases.map((c, i) => `CASES[${i + 1}] = { key = unhex("${hex(c.key)}"), nonce = unhex("${hex(c.nonce)}"), aad = ${c.aad ? `unhex("${hex(c.aad)}")` : "nil"}, plain = unhex("${hex(c.plain)}"), ct = unhex("${hex(c.ct)}"), tag = unhex("${hex(c.tag)}") }`).join("\n");
  const lua = [
    aeadLuaSource("AE"),
    `local function unhex(h) local t = {} for i = 1, #h, 2 do t[#t + 1] = string.char(tonumber(h:sub(i, i + 1), 16)) end return table.concat(t) end`,
    `local function hex(s) local t = {} for i = 1, #s do t[#t + 1] = string.format("%02x", s:byte(i)) end return table.concat(t) end`,
    `local CASES = {}`,
    luaCases,
    `for i, c in ipairs(CASES) do`,
    `  local opened = AEOpen(c.ct, c.key, c.nonce, c.tag, c.aad)`,
    `  print("OPEN" .. i .. "=" .. tostring(opened == c.plain))`,
    `  local ct2, tag2 = AESeal(c.plain, c.key, c.nonce, c.aad)`,
    `  print("SEAL" .. i .. "=" .. tostring(ct2 == c.ct and tag2 == c.tag))`,
    `  local bad`,
    `  if #c.ct >= 4 then bad = c.ct:sub(1, 3) .. string.char((c.ct:byte(4) + 1) % 256) .. c.ct:sub(5) else bad = c.ct .. "x" end`,
    `  print("TAMPER" .. i .. "=" .. tostring(AEOpen(bad, c.key, c.nonce, c.tag, c.aad) == nil))`,
    `  print("CT" .. i .. "=" .. hex(ct2) .. " TAG" .. i .. "=" .. hex(tag2))`,
    `end`,

    `local bigKey = unhex("${hex(randomBytes(32))}") local bigNonce = unhex("${hex(randomBytes(12))}")`,
    `local bigPlain = string.rep("SKObfuscator!", 80000)`,
    `local bct, btag = AESeal(bigPlain, bigKey, bigNonce)`,
    `local t0 = os.clock()`,
    `local bopened = AEOpen(bct, bigKey, bigNonce, btag)`,
    `print("BIG_OK=" .. tostring(bopened == bigPlain))`,
    `print("BIG_SECONDS=" .. string.format("%.2f", os.clock() - t0))`,
  ].join("\n");
  const file = join(work, "aead.lua");
  writeFileSync(file, lua);
  try {
    const out = execFileSync(LUAU, [file], { encoding: "utf8", timeout: 300000, maxBuffer: 64 * 1024 * 1024 });
    const opens = (out.match(/OPEN\d+=true/g) || []).length;
    const seals = (out.match(/SEAL\d+=true/g) || []).length;
    const tampers = (out.match(/TAMPER\d+=true/g) || []).length;
    check("AEAD Luau: Open matches Node/RFC (all cases)", opens === cases.length, out.trim().split("\n").slice(0, 3).join(" "));
    check("AEAD Luau: Seal matches Node (all cases)", seals === cases.length);
    check("AEAD Luau: tampered ciphertext rejected (all cases)", tampers === cases.length);

    let reverseOk = true;
    for (let i = 0; i < cases.length; i++) {
      const m = out.match(new RegExp(`CT${i + 1}=([0-9a-f]*) TAG${i + 1}=([0-9a-f]{32})`));
      if (!m) { reverseOk = false; break; }
      try {
        const dec = aeadDecrypt(Buffer.from(m[1], "hex"), cases[i].key, cases[i].nonce, Buffer.from(m[2], "hex"), cases[i].aad);
        if (!dec.equals(cases[i].plain)) reverseOk = false;
      } catch { reverseOk = false; }
    }
    check("AEAD Node: opens Luau-sealed payloads (reverse direction)", reverseOk);
    check("AEAD Luau: 1MB open round-trip", out.includes("BIG_OK=true"));
    const secs = (out.match(/BIG_SECONDS=([0-9.]+)/) || [])[1];
    console.log(`INFO  AEAD Luau 1MB open time: ${secs}s (stock Luau CLI)`);
  } catch (e) {
    check("AEAD Luau suite", false, String((e.stdout || "") + (e.message || "")).slice(0, 300));
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
