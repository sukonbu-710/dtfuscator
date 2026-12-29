import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const SEEDS = Number(process.argv[2] || 10);
const work = mkdtempSync(join(tmpdir(), "sk-multiseed-"));

const { obfuscateRaw, stripEngineWatermark, addWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const realRandom = Math.random;
const realNow = Date.now;

function runLuau(file, timeoutMs = 300000) {
  try {
    const out = execFileSync(LUAU, [file], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + "\n" + String(e.stderr || "").split("\n").slice(0, 3).join("\n") };
  }
}
function put(name, content) {
  const p = join(work, name);
  writeFileSync(p, content);
  return p;
}

let failures = 0;
const samplesDir = join(root, "tests", "exec-compare", "samples");
for (const file of readdirSync(samplesDir).filter((f) => f.endsWith(".lua")).sort()) {
  const src = readFileSync(join(samplesDir, file), "utf8");
  const origRun = runLuau(put(`orig_${file}`, src));
  if (origRun.status !== "OK") {
    console.log(`FAIL  ${file} — original did not run cleanly`);
    failures++;
    continue;
  }
  let okCount = 0;
  const sizes = [];
  for (let seed = 1; seed <= SEEDS; seed++) {
    Math.random = mulberry32(seed * 0x9E3779B9);
    Date.now = () => 1700000000000 + seed * 7919;
    let code;
    try {
      const { options } = resolveOptions({});
      const raw = stripEngineWatermark(obfuscateRaw(src, options));
      code = addWatermark(raw);
    } catch (e) {
      console.log(`FAIL  ${file} seed=${seed} — generation failed: ${e.message}`);
      failures++;
      continue;
    } finally {
      Math.random = realRandom;
      Date.now = realNow;
    }
    sizes.push(Buffer.byteLength(code, "utf8"));
    const r = runLuau(put(`obf_${file}`, code));
    if (r.status === "OK" && r.out === origRun.out) okCount++;
    else console.log(`FAIL  ${file} seed=${seed} — status=${r.status} out-mismatch: ${(r.out.split("\n").find((l) => /error/i.test(l)) || "").slice(0, 120)}`);
  }
  const pass = okCount === SEEDS;
  if (!pass) failures++;
  console.log(`${pass ? "PASS" : "FAIL"}  ${file} — ${okCount}/${SEEDS} seeds match; size first=${sizes[0]} min=${Math.min(...sizes)} max=${Math.max(...sizes)}`);
}
console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
