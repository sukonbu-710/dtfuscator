import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const mode = process.argv[2];
const sha = (b) => createHash("sha256").update(b).digest("hex");

const { rustLzState } = await import(join(root, "shared", "rust-lz.js"));
const state = rustLzState();

if (mode === "lz") {
  const { genSource } = await import(join(root, "tests", "large-input", "gen.mjs"));
  const { lzCompress } = await import(join(root, "shared", "compress.js"));
  const input = Buffer.from(genSource(300_000, 5), "utf8");
  console.log(JSON.stringify({ state, hash: sha(lzCompress(input)) }));
} else if (mode === "job") {

  const seed = createHash("sha256").update(String(process.env.SK_JOB_TEST_SEED)).digest();
  let st = seed.readUInt32LE(0) || 1;
  Math.random = () => {
    st ^= st << 13; st >>>= 0;
    st ^= st >> 17;
    st ^= st << 5; st >>>= 0;
    return st / 4294967296;
  };
  Date.now = () => 1_700_000_000_000;
  const code = readFileSync(process.argv[3], "utf8");
  const jobs = await import(join(root, "shared", "jobs.js"));
  const out = await jobs.obfuscate({ code }, { skipWrap: true });
  console.log(JSON.stringify({ state, hash: sha(out.output), len: out.output.length }));
} else if (mode === "delivery") {
  const { genSource } = await import(join(root, "tests", "large-input", "gen.mjs"));
  const { encryptForDelivery } = await import(join(root, "shared", "wrap.js"));
  const { base85Decode } = await import(join(root, "shared", "compress.js"));
  const material = { key: Buffer.alloc(32, 0x42), nonce: Buffer.alloc(12, 0x24) };
  const r = encryptForDelivery(genSource(300_000, 5), material);

  const entries = [...r.body.matchAll(/\[(\d+)\]="((?:\\.|[^"\\])*)"/g)]
    .map((m) => [Number(m[1]), m[2].replace(/\\(.)/g, "$1")])
    .sort((a, b) => a[0] - b[0]);
  const cipher = base85Decode(entries.map((e) => e[1]).join(""), r.cipherLen);
  console.log(JSON.stringify({ state, hash: sha(Buffer.concat([cipher, Buffer.from(r.tagHex, "hex")])) }));
} else {
  console.error("unknown mode: " + mode);
  process.exit(2);
}
