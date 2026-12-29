import { execFileSync, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const corpus = join(root, "..", "obf-realworld-corpus");
const work = mkdtempSync(join(tmpdir(), "sk-rustlz-test-"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
const sha = (b) => createHash("sha256").update(b).digest("hex");

delete process.env.SK_RUST_LZ;

const { lzCompress, lzCompressJs, lzDecompress } = await import(join(root, "shared", "compress.js"));
const { tryRustLzCompress, rustLzState } = await import(join(root, "shared", "rust-lz.js"));
const { genSource } = await import(join(root, "tests", "large-input", "gen.mjs"));

function rawRust(buf) {
  const req = Buffer.alloc(12 + buf.length);
  req.write("SKLZ", 0, "latin1");
  req[4] = 1; req[5] = 1;
  req.writeUInt32LE(buf.length, 8);
  buf.copy(req, 12);
  const res = spawnSync(join(root, "native", "sk-lz"), [], {
    input: req,
    maxBuffer: buf.length + Math.ceil(buf.length / 128) + 4096,
    timeout: 60_000,
  });
  if (res.error || res.status !== 0) throw new Error("raw rust failed: " + (res.error || res.status));
  const out = res.stdout;
  if (out.length < 12 || out.readUInt32LE(8) !== out.length - 12) throw new Error("bad frame");
  return Buffer.from(out.subarray(12));
}

function lcg(seed) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s >>> 24; };
}

check("rust available in this environment", rustLzState() === true);

const battery = [];
const add = (name, buf) => battery.push([name, Buffer.isBuffer(buf) ? buf : Buffer.from(buf)]);
add("empty", Buffer.alloc(0));
add("1 byte", Buffer.from([0]));
add("3 bytes", Buffer.from("abc"));
add("4 same", Buffer.from("aaaa"));
add("16383 bytes", Buffer.from(genSource(16_383, 21), "utf8").subarray(0, 16_383));
add("16384 bytes", Buffer.from(genSource(16_384, 22), "utf8").subarray(0, 16_384));
add("16385 bytes", Buffer.from(genSource(16_385, 23), "utf8").subarray(0, 16_385));
add("zeros 1MB", Buffer.alloc(1_048_576));
{ const r = lcg(101); add("random 2MB", Buffer.from(Array.from({ length: 2_097_152 }, () => r()))); }
for (const period of [3, 127, 128, 129, 1000, 65_535, 65_536, 65_537]) {
  const r = lcg(period);
  const unit = Buffer.from(Array.from({ length: period }, () => r()));
  const reps = Math.max(2, Math.floor(300_000 / period));
  add(`periodic ${period}`, Buffer.concat(Array.from({ length: reps }, () => unit)));
}
{
  for (const seed of [1, 2, 3, 4, 5]) {
    const r = lcg(seed * 7919);
    const parts = [];
    let total = 0;
    while (total < 700_000) {
      const kind = r() % 4;
      const len = 1 + ((r() << 8 | r()) % 90_000);
      if (kind === 0) parts.push(Buffer.from(Array.from({ length: len }, () => r())));
      else if (kind === 1) parts.push(Buffer.alloc(len, r()));
      else if (kind === 2) { const u = Buffer.from(`seg${r() % 50}_`); parts.push(Buffer.from(u.toString().repeat(Math.ceil(len / u.length))).subarray(0, len)); }
      else parts.push(Buffer.from(genSource(len, r() % 1000), "utf8"));
      total += len;
    }
    add(`mixed fuzz seed=${seed}`, Buffer.concat(parts));
  }
}
for (const f of ["script.lua.txt", "DT_DUELS.lua", "Tiiman.txt", "Tiiman_skid.txt", "SNOW.VS.txt", "VYNX.txt", "Ambitious.txt", "Stactic_Duels.txt"]) {
  try { add("corpus " + f, readFileSync(join(corpus, f))); } catch {   }
}
add("gen 1MB", Buffer.from(genSource(1_000_000, 42), "utf8"));
add("gen 2MB", Buffer.from(genSource(2_000_000, 43), "utf8"));

let diffOk = 0;
for (const [name, buf] of battery) {
  const jsShared = lzCompressJs(buf);
  let rust = null;
  let rustErr = "";
  try { rust = rawRust(buf); } catch (e) { rustErr = e.message; }
  const viaDispatcher = lzCompress(buf);
  const ok = rust !== null
    && Buffer.compare(rust, jsShared) === 0
    && Buffer.compare(viaDispatcher, jsShared) === 0
    && Buffer.compare(lzDecompress(rust, buf.length), buf) === 0;
  if (ok) diffOk++;
  else check(`identical: ${name}`, false, `rustErr=${rustErr} in=${buf.length} js=${jsShared.length} rust=${rust && rust.length}`);
}
check(`identical: battery ${diffOk}/${battery.length} (shared JS == Rust == dispatcher, roundtrip)`, diffOk === battery.length);

{
  const { computeRawOutput } = await import(join(root, "shared", "obfuscate.js"));
  let realOk = 0;
  const realInputs = [
    ["raw out Tiiman", readFileSync(join(corpus, "Tiiman.txt"), "utf8")],
    ["raw out gen300k", genSource(300_000, 9)],
  ];
  for (const [name, code] of realInputs) {
    try {
      const { raw } = computeRawOutput({ code }, {});
      const buf = Buffer.from(raw, "utf8");
      const a = lzCompressJs(buf);
      const b = rawRust(buf);
      const c = tryRustLzCompress(buf);
      if (Buffer.compare(a, b) === 0 && c && Buffer.compare(a, c) === 0) realOk++;
      else check(`identical: ${name}`, false, `in=${buf.length} js=${a.length} rust=${b.length}`);
    } catch (e) {
      check(`identical: ${name}`, false, String(e.message).slice(0, 120));
    }
  }
  check(`identical: real phase-1 outputs ${realOk}/${realInputs.length}`, realOk === realInputs.length);
}

function runChild(mode, args, env) {
  const out = execFileSync(process.execPath, [join(here, "hash-child.mjs"), mode, ...args], {
    encoding: "utf8",
    timeout: 300_000,
    env: { ...process.env, ...env },
  });
  return JSON.parse(out.trim().split("\n").pop());
}
const refLzHash = sha(lzCompressJs(Buffer.from(genSource(300_000, 5), "utf8")));
{
  const on = runChild("lz", [], {});
  const off = runChild("lz", [], { SK_RUST_LZ: "off" });
  check("e2e lz: rust state on/off", on.state === true && off.state === false, `on=${on.state} off=${off.state}`);
  check("e2e lz: hash identical on/off and vs JS reference", on.hash === off.hash && on.hash === refLzHash);
}
{
  const genFile = join(work, "job-sample.lua");
  writeFileSync(genFile, genSource(300_000, 314));
  const envSeed = { SK_JOB_TEST_SEED: "rustlz-e2e", SK_DATA_DIR: join(work, "data") };
  const on = runChild("job", [genFile], envSeed);
  const off = runChild("job", [genFile], { ...envSeed, SK_RUST_LZ: "off" });
  check("e2e job: output identical on/off", on.hash === off.hash && on.len === off.len, `len=${on.len}`);
}
{
  const on = runChild("delivery", [], {});
  const off = runChild("delivery", [], { SK_RUST_LZ: "off" });
  check("e2e delivery: encryptForDelivery identical on/off", on.hash === off.hash);
}

function expectFallback(name, env, maxMs = 120_000) {
  const t0 = Date.now();
  try {
    const r = runChild("lz", [], env);
    const dt = Date.now() - t0;
    check(`fallback: ${name}`, r.hash === refLzHash && dt < maxMs, `state=${r.state} ${dt}ms`);
  } catch (e) {
    check(`fallback: ${name}`, false, String(e.message).slice(0, 160));
  }
}
expectFallback("binary missing", { SK_RUST_LZ_PATH: join(work, "no-such-binary") });
{
  const garbage = join(work, "garbage-bin");
  writeFileSync(garbage, Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 37) & 0xff)));
  chmodSync(garbage, 0o755);
  expectFallback("binary corrupt (garbage bytes)", { SK_RUST_LZ_PATH: garbage });
}
expectFallback("binary exits 0 with no output (/bin/true)", { SK_RUST_LZ_PATH: "/bin/true" });
{

  const fake = join(work, "fake-bin.mjs");
  writeFileSync(fake, `#!/usr/bin/env node
let n = 0; const chunks = [];
process.stdin.on("data", (c) => { chunks.push(c); n += c.length; });
process.stdin.on("end", () => {
  const req = Buffer.concat(chunks);
  const inLen = req.readUInt32LE(8);
  const outLen = Math.min(inLen, 200000);
  const frame = Buffer.alloc(12 + outLen);
  frame.write("SKLZ", 0, "latin1"); frame[4] = 1; frame[5] = 0;
  frame.writeUInt32LE(outLen, 8);
  process.stdout.write(frame);
});
`);
  chmodSync(fake, 0o755);
  expectFallback("binary lies (valid frame, wrong bytes)", { SK_RUST_LZ_PATH: fake });
}
{
  const trunc = join(work, "trunc-bin.mjs");
  writeFileSync(trunc, `#!/usr/bin/env node
process.stdin.on("data", () => {});
process.stdin.on("end", () => { process.stdout.write(Buffer.from("SKLZ\\x01\\x00")); });
`);
  chmodSync(trunc, 0o755);
  expectFallback("binary truncated frame", { SK_RUST_LZ_PATH: trunc });
}
{
  const hang = join(work, "hang-bin.sh");
  writeFileSync(hang, "#!/bin/sh\ncat > /dev/null\nsleep 30\n");
  chmodSync(hang, 0o755);
  expectFallback("binary hangs (timeout)", { SK_RUST_LZ_PATH: hang, SK_RUST_LZ_TIMEOUT_MS: "300" }, 60_000);
}
{

  const noexec = join(work, "sk-lz-noexec");
  copyFileSync(join(root, "native", "sk-lz"), noexec);
  chmodSync(noexec, 0o644);
  try {
    const r = runChild("lz", [], { SK_RUST_LZ_PATH: noexec });
    check("fallback: exec-bit missing binary is chmod-recovered", r.state === true && r.hash === refLzHash, `state=${r.state}`);
  } catch (e) {
    check("fallback: exec-bit missing binary is chmod-recovered", false, String(e.message).slice(0, 160));
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
