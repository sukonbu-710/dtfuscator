import { writeFileSync, existsSync, mkdtempSync, readFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-compress-"));
const C = await import(join(root, "shared", "compress.js"));
const LZ = await import(join(root, "dist", "vm", "lzma.js"));
const { obfuscateRaw, stripEngineWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));

let failures = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`); if (!ok) failures++; };
const eq = (a, b) => Buffer.from(a).equals(Buffer.from(b));

const sampleSrc = readFileSync(join(root, "tests", "exec-compare", "samples", "s5_composite.lua"), "utf8");
const realPayload = stripEngineWatermark(obfuscateRaw(sampleSrc, resolveOptions({}).options));
const realPayloadBuf = Buffer.from(realPayload, "utf8");

let bigText = "";
while (Buffer.byteLength(bigText) < 3 * 1024 * 1024) {
  bigText += "local function f" + bigText.length + "(a, b) return a * 31 + b % 97 end -- filler " + (bigText.length % 1000) + "\n";
}
const bigTextBuf = Buffer.from(bigText, "utf8");

const cases = [
  ["empty", Buffer.alloc(0)],
  ["1byte", Buffer.from([0x41])],
  ["tiny text", Buffer.from('print("hello world")')],
  ["random 100", randomBytes(100)],
  ["random 64KB", randomBytes(65536)],
  ["random 1MB", randomBytes(1024 * 1024)],
  ["repetitive 500KB", Buffer.from("abcdefgh".repeat(64000))],
  ["real payload", realPayloadBuf],
  ["big text ~3MB", bigTextBuf],
];

for (const [name, buf] of cases) {
  const jsComp = C.lzCompress(buf);
  const tsComp = Buffer.from(LZ.lzCompressBytes(buf));
  check(`lz bytes JS==TS (${name})`, jsComp.equals(tsComp), `plain=${buf.length} comp=${jsComp.length}`);
  check(`lz JS roundtrip (${name})`, eq(C.lzDecompress(jsComp, buf.length), buf));
  check(`lz TS decodes JS (${name})`, eq(LZ.lzDecompressBytes(jsComp, buf.length), buf));
  check(`lz JS decodes TS (${name})`, eq(C.lzDecompress(tsComp, buf.length), buf));
  const b85 = C.base85Encode(buf);
  check(`base85 JS roundtrip (${name})`, eq(C.base85Decode(b85, buf.length), buf));
  check(`base85 JS==TS encode (${name})`, Buffer.from(LZ.compressBytesToBase85(buf), "utf8").equals(Buffer.from(b85, "utf8")));
}

{
  const { fnv1a32Hex, fnvLuaSource } = await import(join(root, "shared", "hash.js"));
  const luaCases = cases.filter(([n]) => n !== "empty");
  const lines = [
    C.lzLuaSource("_lz"),
    C.base85LuaSource("_b85"),
    fnvLuaSource("_fnv"),
    "local cases = {",
    ...luaCases.map(([name, buf]) => {
      const comp = C.lzCompress(buf);
      const b85 = C.base85Encode(comp);
      const lit = '"' + b85.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
      return `  { name = ${JSON.stringify(name)}, text = ${lit}, clen = ${comp.length}, plen = ${buf.length}, fnv = "${fnv1a32Hex(buf)}" },`;
    }),
    "}",
    "for _, c in ipairs(cases) do",
    "  local comp = _b85(c.text, c.clen)",
    "  local okLen = #comp == c.clen",
    "  local back = _lz(comp, c.plen)",
    "  print(c.name, (okLen and #back == c.plen and _fnv(back) == c.fnv) and \"MATCH\" or \"MISMATCH\")",
    "end",

    "local g1 = _lz(\"\\255\\255\\255\\000\\001\\002\", 1000)",
    "local g2 = _lz(\"\\130\\255\\255\", 10)",
    "local g3 = _lz(\"\", 100)",
    "print(\"defensive\", (type(g1) == \"string\" and type(g2) == \"string\" and type(g3) == \"string\") and \"MATCH\" or \"MISMATCH\")",
  ];

  const embBuf = randomBytes(100000);
  lines.push(`local _emb = ${C.embedBase85Table(embBuf)}`);
  lines.push(`local _embBack = _b85(table.concat(_emb), ${embBuf.length})`);
  lines.push(`print("embed", (_embBack == unhex("${embBuf.toString("hex")}") ) and "MATCH" or "MISMATCH")`);
  lines.splice(3, 0, "local function unhex(h) local t = {} for i = 1, #h, 2 do t[#t + 1] = string.char(tonumber(h:sub(i, i + 1), 16)) end return table.concat(t) end");
  const file = join(work, "lua-roundtrip.lua");
  writeFileSync(file, lines.join("\n"));
  try {
    const out = execFileSync(LUAU, [file], { encoding: "utf8", timeout: 600000, maxBuffer: 256 * 1024 * 1024 });
    const matches = (out.match(/MATCH/g) || []).length;
    const expected = luaCases.length + 2;
    check("Lua decoders roundtrip (incl. ~3MB, defensive, embed)", matches === expected && !out.includes("MISMATCH"),
      `matches=${matches}/${expected}`);
    if (out.includes("MISMATCH")) console.log(out.split("\n").filter((l) => l.includes("MISMATCH")).join("\n"));
  } catch (e) {
    check("Lua decoders roundtrip", false, String(e.stdout || e.message).slice(0, 300));
  }
}

{
  let seed = 123456789;
  const rng = () => { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; };
  const text = "local x = 1\n".repeat(5000) + "print(x)\n";
  const blob = LZ.encryptAndEncode(text, rng);

  const cipherPadded = Buffer.from(LZ.base85Decode(blob.blob));
  check("blob padded length >= compLen", cipherPadded.length >= blob.compLen && cipherPadded.length - blob.compLen < 4,
    `padded=${cipherPadded.length} compLen=${blob.compLen}`);
  const cipher = cipherPadded.subarray(0, blob.compLen);
  const key = blob.xorKey, inv = blob.invSbox;
  const sub = new Uint8Array(cipher.length);
  for (let i = 0; i < cipher.length; i++) {
    sub[i] = cipher[i] ^ key[i % key.length] ^ (i === 0 ? 0 : cipher[i - 1]);
  }
  const comp = new Uint8Array(sub.length);
  for (let i = 0; i < sub.length; i++) comp[i] = inv[sub[i]];
  const back = Buffer.from(LZ.lzDecompressBytes(comp, blob.origLen)).toString("utf8");
  check("blob peel: decrypt+inflate == original", back === text);
  check("blob actually smaller", blob.blob.length < Buffer.byteLength(text) * 1.25,
    `blob=${blob.blob.length} plain=${Buffer.byteLength(text)}`);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
