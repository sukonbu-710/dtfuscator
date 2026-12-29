import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU
  || (existsSync("/tmp/luau") ? "/tmp/luau"
    : existsSync(join(root, "..", "env-logger-bot", "bin", "luau"))
      ? join(root, "..", "env-logger-bot", "bin", "luau")
      : "luau");
const dir = mkdtempSync(join(tmpdir(), "sk-string-share-"));
const KEY = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const WRONG = "ffeeddccbbaa99887766554433221100ffeeddccbbaa99887766554433221100";

const {
  lex, parseWithErrors, printChunk, encodeStrings,
  scrambleControlFlow, obfuscate, perfHarden, scrubSurface,
} = await import(join(root, "engine-own", "src", "index.js"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${!ok && detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
let seq = 0;
function runLuau(src) {
  const p = join(dir, `case${seq++}.lua`);
  writeFileSync(p, src);
  try {
    return { ok: true, out: execFileSync(LUAU, [p], { encoding: "utf8", timeout: 120000 }).trim() };
  } catch (e) {
    return { ok: false, out: String(e.stdout || "").trim(), err: String(e.stderr || e.message) };
  }
}
function encodeOnly(code, opts) {
  const ast = parseWithErrors(lex(code).tokens).ast;
  return printChunk(encodeStrings(ast, { inPlace: true, ...opts }));
}
function perfPipeline(code, share) {
  let ast = parseWithErrors(lex(code).tokens).ast;
  ast = scrubSurface(ast, { inPlace: true });
  ast = encodeStrings(ast, {
    enabled: true, skipOpaque: true, lazy: true, inPlace: true,
    ...(share ? { stringShareKeyHex: KEY } : {}),
  });
  ast = scrambleControlFlow(ast, { enabled: true, inPlace: true });
  ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true, inPlace: true });
  ast = perfHarden(ast);
  return printChunk(ast);
}
function rustPipeline(code, options) {
  const req = { op: "obfuscateRaw", code, options: { target: "luau", ...options } };
  const res = spawnSync(join(root, "native", "dt-engine"), [], {
    input: JSON.stringify(req), encoding: "utf8", timeout: 120000,
  });
  return JSON.parse(res.stdout);
}

const longStr = "long-marker-string-".repeat(12);
const code = [
  'local a = "hello-marker"',
  'local b = "hello-marker"',
  `local c = "${longStr}"`,
  'local d = "日本語マーカー"',
  'print(a, b, #c, c:sub(1, 11), d)',
  'print(a)',
].join("\n");
const expected = runLuau(code).out;

for (const lazy of [true, false]) {
  const gen = encodeOnly(code, { lazy, key: 42, stringShareKeyHex: KEY });
  check(`JS lazy=${lazy} no plaintext`, !gen.includes("hello-marker") && !gen.includes("long-marker"));
  check(`JS lazy=${lazy} no loadstring/bit32/bxor plaintext`,
    !gen.includes("loadstring") && !gen.includes("bit32") && !gen.includes("bxor"));
  const good = runLuau(`_qzx8kv2nmp = "${KEY}"\n${gen}\nprint("global-after", _qzx8kv2nmp)`);
  check(`JS lazy=${lazy} correct key executes same`,
    good.ok && good.out === expected + "\nglobal-after\tnil", good.err || good.out);
  const none = runLuau(`${gen}\nprint("SHOULD-NOT-REACH")`);
  check(`JS lazy=${lazy} missing key fails at init`,
    !none.ok && !none.out.includes("SHOULD-NOT-REACH") && !none.out.includes("hello-marker"));
  const wrong = runLuau(`_qzx8kv2nmp = "${WRONG}"\n${gen}\nprint("SHOULD-NOT-REACH")`);

  check(`JS lazy=${lazy} wrong key does not yield plaintext`,
    !wrong.out.includes("hello-marker") && !wrong.out.includes("long-marker"));
  for (const bad of ['"short"', `"${"z".repeat(64)}"`, "12345", "{}", "true"]) {
    const r = runLuau(`_qzx8kv2nmp = ${bad}\n${gen}\nprint("SHOULD-NOT-REACH")`);
    check(`JS lazy=${lazy} malformed key ${bad} fails at init`,
      !r.ok && !r.out.includes("SHOULD-NOT-REACH"));
  }

  const plain = encodeOnly(code, { lazy, key: 42 });
  check(`JS lazy=${lazy} unspecified has no _qzx8kv2nmp`, !plain.includes("_qzx8kv2nmp"));
  const plainRun = runLuau(plain);
  check(`JS lazy=${lazy} unspecified executes same`, plainRun.ok && plainRun.out === expected);

  check(`JS lazy=${lazy} unspecified deterministic`,
    encodeOnly(code, { lazy, key: 42 }) === plain);
}

for (const bad of ["xyz", "a".repeat(63), "g".repeat(64), 123]) {
  let threw = false;
  try { encodeOnly(code, { lazy: true, stringShareKeyHex: bad }); } catch { threw = true; }
  check(`JS invalid stringShareKeyHex throws (${String(bad).slice(0, 12)})`, threw);
}

{
  const many = Array.from({ length: 300 }, (_, i) => `"slot-marker-${i}-abcdefghij"`);
  const manyCode = `local t = {${many.join(",")}} local s = 0 for i = 1, #t do s = s + #t[i] end print(s, t[1], t[300])`;
  const exp = runLuau(manyCode).out;
  for (const lazy of [true, false]) {
    const gen = encodeOnly(manyCode, { lazy, stringShareKeyHex: KEY });
    const r = runLuau(`_qzx8kv2nmp = "${KEY}"\n${gen}`);
    check(`JS 300 slots lazy=${lazy} executes same`, r.ok && r.out === exp, r.err || "");
  }
}

{
  const boundaryCode = 'local _boundary = 1\nprint("boundary-marker", _boundary)';
  const gen = encodeOnly(boundaryCode, {
    lazy: true, stringShareKeyHex: KEY, skipUntilLocal: "_boundary",
  });
  check("JS skipUntilLocal capture before boundary",
    gen.indexOf("_qzx8kv2nmp") < gen.indexOf("_boundary"));
  const r = runLuau(`_qzx8kv2nmp = "${KEY}"\n${gen}`);
  check("JS skipUntilLocal executes same", r.ok && r.out === "boundary-marker\t1", r.err || r.out);
  const none = runLuau(gen);
  check("JS skipUntilLocal missing key fails", !none.ok && !none.out.includes("boundary-marker"));
}

{
  const gen = encodeOnly("print(40 + 2)", { lazy: true, stringShareKeyHex: KEY });
  const r = runLuau(`_qzx8kv2nmp = "${KEY}"\n${gen}\nprint("global-after", _qzx8kv2nmp)`);
  check("JS no strings still captures and clears key",
    r.ok && r.out === "42\nglobal-after\tnil", r.err || r.out);
}

for (const lazy of [true, false]) {
  const gen = encodeOnly(code, { lazy, stringShareKeyHex: KEY });
  const r = runLuau(`bit32 = nil\n_qzx8kv2nmp = "${KEY}"\n${gen}`);
  check(`JS lazy=${lazy} no-bit32 fallback executes same`,
    r.ok && r.out === expected, r.err || r.out);
}

{
  const gen = perfPipeline(code, true);
  const good = runLuau(`_qzx8kv2nmp = "${KEY}"\n${gen}`);
  check("JS perf pipeline correct key executes same", good.ok && good.out === expected, good.err || "");
  const none = runLuau(gen);
  check("JS perf pipeline missing key fails", !none.ok && !none.out.includes("hello-marker"));
  check("JS perf pipeline no plaintext/loadstring",
    !gen.includes("hello-marker") && !gen.includes("loadstring"));
}

for (const perfHardenOpt of [true, false]) {
  const res = rustPipeline(code, {
    encodeStrings: true, perfHarden: perfHardenOpt, stringShareKeyHex: KEY,
  });
  check(`Rust perfHarden=${perfHardenOpt} generation ok`, res.ok === true,
    res.error ? JSON.stringify(res.error) : "");
  if (res.ok) {
    const good = runLuau(`_qzx8kv2nmp = "${KEY}"\n${res.result}`);
    check(`Rust perfHarden=${perfHardenOpt} correct key executes same (JS/Rust decode match)`,
      good.ok && good.out === expected, good.err || good.out);
    const none = runLuau(res.result);
    check(`Rust perfHarden=${perfHardenOpt} missing key fails`,
      !none.ok && !none.out.includes("hello-marker"));
    const wrong = runLuau(`_qzx8kv2nmp = "${WRONG}"\n${res.result}`);
    check(`Rust perfHarden=${perfHardenOpt} wrong key does not yield plaintext`,
      !wrong.out.includes("hello-marker"));
    check(`Rust perfHarden=${perfHardenOpt} no plaintext/loadstring`,
      !res.result.includes("hello-marker") && !res.result.includes("loadstring"));
  }
  const plainRes = rustPipeline(code, { encodeStrings: true, perfHarden: perfHardenOpt });
  check(`Rust perfHarden=${perfHardenOpt} unspecified generation ok`, plainRes.ok === true);
  if (plainRes.ok) {
    check(`Rust perfHarden=${perfHardenOpt} unspecified has no _qzx8kv2nmp`,
      !plainRes.result.includes("_qzx8kv2nmp"));
    const r = runLuau(plainRes.result);
    check(`Rust perfHarden=${perfHardenOpt} unspecified executes same`,
      r.ok && r.out === expected, r.err || "");
  }
}
{

  const vmCode = 'local a = "hello-marker" print(a, #a)';
  const vmExpected = runLuau(vmCode).out;
  const vm = rustPipeline(vmCode, {
    encodeStrings: true, vmType: "register", stringShareKeyHex: KEY,
  });
  check("Rust maximum+share generation ok", vm.ok === true,
    vm.error ? JSON.stringify(vm.error).slice(0, 200) : "");
  if (vm.ok) {
    const good = runLuau(`_qzx8kv2nmp = "${KEY}"\n${vm.result}`);
    check("Rust maximum+share correct key executes same",
      good.ok && good.out === vmExpected, (good.err || good.out).slice(0, 200));
    const none = runLuau(vm.result);
    check("Rust maximum+share missing key fails",
      !none.ok && !none.out.includes("hello-marker"));
  }
}
{
  const bad = rustPipeline(code, { encodeStrings: true, stringShareKeyHex: "xyz" });
  check("Rust invalid stringShareKeyHex is an error", bad.ok === false);
}

const corpus = [
  'local s = 0 for i = 1, 100 do if i % 3 == 0 and i > 10 then s = s + i elseif i % 3 == 1 or i == 2 then s = s + 1 else s = s - 1 end end print(s)',
  'local t = {} for i = 1, 50 do t[i] = i * i end local s = 0 local i = 1 while i <= 50 and s < 100000 do s = s + t[i] i = i + 1 end print(s, i)',
  'local function f(n) if n <= 1 then return 1 end return n * f(n - 1) end print(f(10), f(1))',
  'local a, b = 17, 5 print(a + b, a - b, a * b, a % b, a ^ 2, a == b, a ~= b, a < b, a >= b)',
  'local s = "x" if s == "x" and not (1 > 2) or false then print("yes-marker") else print("no") end',
  Array.from({ length: 60 }, (_, i) => `local v${i} = ${i * 3 + 7} if v${i} > ${i} then v${i} = v${i} + 1 else v${i} = v${i} - 1 end`).join("\n") + "\nprint(v0 + v59)",
];
for (let ci = 0; ci < corpus.length; ci++) {
  const exp = runLuau(corpus[ci]).out;
  for (let build = 0; build < 3; build++) {
    const gen = perfPipeline(corpus[ci], false);
    const r = runLuau(gen);
    check(`JS perf corpus[${ci}] build${build} executes same`, r.ok && r.out === exp, r.err || r.out);
  }
  const res = rustPipeline(corpus[ci], { encodeStrings: true, perfHarden: true });
  check(`Rust perf corpus[${ci}] generation ok`, res.ok === true);
  if (res.ok) {
    const r = runLuau(res.result);
    check(`Rust perf corpus[${ci}] executes same`, r.ok && r.out === exp, r.err || r.out);
  }

  for (let build = 0; build < 3; build++) {
    const vm = rustPipeline(corpus[ci], {
      encodeStrings: true, vmType: "register", perfHarden: false,
    });
    check(`Rust maximum corpus[${ci}] build${build} generation ok`, vm.ok === true,
      vm.error ? JSON.stringify(vm.error).slice(0, 200) : "");
    if (vm.ok) {
      const r = runLuau(vm.result);
      check(`Rust maximum corpus[${ci}] build${build} executes same`,
        r.ok && r.out === exp, (r.err || r.out).slice(0, 200));
      check(`Rust maximum corpus[${ci}] build${build} no loadstring`,
        !vm.result.includes("loadstring"));
    }
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
