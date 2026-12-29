import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-decodeonce-"));

const { obfuscateRaw, stripEngineWatermark, addWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { wrapSource } = await import(join(root, "shared", "wrap.js"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(file, timeoutMs = 300000) {
  try {
    const out = execFileSync(LUAU, [file], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + "\n" + String(e.stderr || "") };
  }
}
function put(name, content) {
  const p = join(work, name);
  writeFileSync(p, content);
  return p;
}

const SAMPLE = [
  "local out = {}",
  "for i = 1, 100 do",
  '  local a = "Alpha"',
  '  local b = "This is a longer literal string used repeatedly!"',
  '  out[#out + 1] = a .. "/" .. b',
  '  if a == "Alpha" then out[#out + 1] = "hit" end',
  "end",
  "print(out[1], out[#out], #out)",
  "",
].join("\n");
const UNIQUE_LITERALS = 4;

const rawRun = runLuau(put("sample_raw.lua", SAMPLE));
check("raw sample runs", rawRun.status === "OK", rawRun.out.trim().split("\n")[0] || "");

{
  const printed = stripEngineWatermark(obfuscateRaw(SAMPLE, {
    vmType: "none", encodeStrings: true, scramble: false, noRename: true, noPreserve: false, oneLine: false,
  }));

  const tableMatch = printed.match(/local (_\w+)\n[\s\S]*?\1 = \{\}\n((?:\s*_\w+\[\d+\] = _\w+\([^\n]*\n)+)/);
  const decCalls = tableMatch ? (tableMatch[2].match(/= _\w+\(/g) || []).length : 0;
  check("printed: one decode call per unique literal", decCalls === UNIQUE_LITERALS, `calls=${decCalls} unique=${UNIQUE_LITERALS}`);
  check("printed: cache table populated at chunk top", !!tableMatch && printed.indexOf(tableMatch[0]) < printed.indexOf("local out"));
  const pr = runLuau(put("sample_printed.lua", printed));
  check("printed: output matches raw", pr.status === "OK" && pr.out === rawRun.out);
}

{
  const s12 = readFileSync(join(root, "tests", "exec-compare", "samples", "s12_strings_loop.lua"), "utf8");
  const rawS = runLuau(put("s12_raw.lua", s12));
  const { options } = resolveOptions({});
  const prod = addWatermark(wrapSource(stripEngineWatermark(obfuscateRaw(s12, options))));
  const prodRun = runLuau(put("s12_prod.lua", prod));
  check("production: s12 output matches raw", rawS.status === "OK" && prodRun.status === "OK" && prodRun.out === rawS.out,
    prodRun.status === "OK" ? "" : prodRun.out.slice(0, 200));
}

{
  const rtSrc = readFileSync(join(root, "engine-own", "src", "vm-runtime.js"), "utf8");
  check("reg vm: decoded strings cached with delta tag", rtSrc.includes("decodedDelta") && rtSrc.includes("_entry.decoded = _decoded"));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
