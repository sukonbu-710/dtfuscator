import { readFileSync, readdirSync, existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  lex, parseWithErrors, obfuscate, encodeStrings, scrambleControlFlow,
  regCompile, generateRegVM,
} from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-own-stage3-"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

function parse(src) {
  const { tokens, errors } = lex(src);
  if (errors.length) throw new Error("lex: " + errors[0].message);
  const parsed = parseWithErrors(tokens);
  if (parsed.errors.length) throw new Error("parse: " + parsed.errors[0].message);
  return parsed.ast;
}

function maximumPipeline(src, seed = 42, extra = {}) {
  let ast = parse(src);
  ast = encodeStrings(ast, { enabled: true, ...(extra.encodeOpts || {}) });
  ast = scrambleControlFlow(ast, { enabled: true, junkProbability: 0.5, seed });
  ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed });
  const chunk = regCompile(ast);
  return generateRegVM(chunk, {
    level: "debug",
    executorGlobals: true,
    debugTrace: false,
    polymorphicSeed: seed,
    disableFeatures: ["controlFlowFlattening"],
    forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
    forceBlob: true,
    _noWatermark: true,
    ...(extra.vmOpts || {}),
  });
}

function runWith(bin, code, tag) {
  const file = join(work, tag + ".lua");
  writeFileSync(file, code);
  try {
    const out = execFileSync(bin, [file], { timeout: 120000, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + " |ERR| " + String(e.stderr || "").split("\n").slice(0, 3).join(" | ") };
  }
}
const runLuau = (code, tag) => runWith(LUAU, code, tag);

const samplesDir = join(root, "tests", "exec-compare", "samples");
for (const file of readdirSync(samplesDir).filter(f => f.endsWith(".lua")).sort()) {
  const src = readFileSync(join(samplesDir, file), "utf8");
  const orig = runLuau(src, "orig_" + file);
  let code;
  try { code = maximumPipeline(src); }
  catch (e) { check(`maximum ${file}`, false, "generation: " + e.message); continue; }
  const obf = runLuau(code, "obf_" + file);
  check(`maximum ${file}`, orig.status === "OK" && obf.status === "OK" && orig.out === obf.out,
    orig.out === obf.out ? `size ${src.length}->${code.length}` : `orig=${orig.status} obf=${obf.status} ${obf.out.slice(0, 200)}`);
}

const semanticCases = [
  "local function fact(n) if n <= 1 then return 1 end return n * fact(n-1) end\nprint(fact(10))",
  "local t = {value = 'hello'}\nprint(t.value, t['value'])",
  "local obj = {field = 40}\nfunction obj:method(arg) return self.field + arg end\nprint(obj:method(2))",
  "for i = 1, 3 do print(i) end\nfor k, v in ipairs({'a','b'}) do print(k, v) end",
  "for i = 10, 1, -3 do print(i) end\nfor i = 1.5, 3 do print(i) end",
  "local s = '日本語🔓'\nprint(s, #s)",
  "print(`hi {'world'} {1+2} {true} {nil}`)",
  "local a = function(x) return function(y) return x + y end end\nprint(a(3)(4))",
  "local counters = {}\nfor i = 1, 3 do counters[i] = function() return i end end\nprint(counters[1](), counters[2](), counters[3]())",
  "local x = 0\nrepeat x += 1 until x >= 3\nprint(x)",
  "local s = ''\nfor i = 1, 5 do if i == 3 then continue end s ..= tostring(i) end\nprint(s)",
  "local t = {}\nfor i = 1, 100 do t[i] = i * i end\nprint(t[100], #t)",
  "local function f(...) return select('#', ...), ... end\nprint(f(1, nil, 3))",
  "local f = function() return 1, 2 end\nprint((f()))\nprint(f())\nprint(f(), 9)",
  "local x = if 1 < 2 then 'yes' else 'no'\nprint(x)",
  "local a, b, c = 1, 2\nprint(a, b, c)\na, b = b, a\nprint(a, b)",
  "local i = 1\nlocal t = {10, 20}\ni, t[i] = i + 1, 99\nprint(i, t[1], t[2])",
  "print(7 // 2, -7 // 2, 7 % 3, 2 ^ 10, 1e308 * 10, 0/0 ~= 0/0)",
  "print(bit32.band(5, 3), bit32.bor(5, 3), bit32.bxor(5, 3), bit32.bnot(5), bit32.lshift(1, 4), bit32.rshift(256, 4))",
  "local t = {1, 2, 3}\nprint(table.concat(t, '-'))\ntable.insert(t, 4)\nprint(#t, t[4])",
  "local mt = {__add = function(a, b) return a.v + b.v end, __tostring = function(a) return 'V' .. a.v end}\nlocal a = setmetatable({v = 3}, mt)\nlocal b = setmetatable({v = 4}, mt)\nprint(a + b, tostring(a))",
  "local co = coroutine.create(function(x) local y = coroutine.yield(x + 1) return y * 2 end)\nprint(coroutine.resume(co, 10))\nprint(coroutine.resume(co, 21))",
  "local function tail(n, acc) if n == 0 then return acc end return tail(n - 1, acc + n) end\nprint(tail(5000, 0))",
  "local x = 5\nx += 3 x -= 2 x *= 4 x /= 3 x %= 5 x ^= 2 x ..= 'z'\nprint(x)",
  "local t = {a = {b = {c = 42}}}\nprint(t.a.b.c)\nt.a.b.c += 1\nprint(t.a.b.c)",
  "local parts = ('a,b,c'):split(',')\nprint(('abc'):upper(), #parts, parts[2])",
  "local ok, err = pcall(function() error('boom') end)\nprint(ok, err)",
  "local ok2, v = pcall(function() return 7 end)\nprint(ok2, v)",
  "for k, v in pairs({x = 1}) do print(k, v) end\nfor v in ipairs({9, 8}) do print(v) end",
  "local t = {10, 20, 30}\nfor i, v in t do print(i, v) end",
  "print(select(2, 'a', 'b', 'c'))\nprint(select('#'))",
  "local function g() return 1, nil, 3 end\nlocal t = {g()}\nprint(#t, t[1], t[2], t[3])\nlocal u = {g(), 4}\nprint(#u, u[1], u[2])",
  "print(- -1, not not 1, #'hello', -2^2, 2^-2)",
  "local a = nil\nprint(a and a.x, a or 'fallback', 0 and 'zero')",
  "while true do break end\nlocal n = 0\nwhile n < 3 do n += 1 end\nprint(n)",
  "local fns = {}\nlocal shared = 0\nfor i = 1, 2 do fns[i] = function() shared += 1 return shared end end\nprint(fns[1](), fns[2]())",
  "function globalFn(x) return x * 2 end\nprint(globalFn(21))",
  "local a = {}\na.b = {}\nfunction a.b.c(x) return x + 1 end\nprint(a.b.c(1))",
  "print(string.format('%d-%s-%.2f', 3, 'x', 1.5))",
  "local big = {}\nfor i = 1, 1000 do big[i] = i end\nlocal sum = 0\nfor i = 1, 1000 do sum += big[i] end\nprint(sum)",
];
const normalizeLoc = (out) => out.replace(/[^ \t]*\.lua:\d+:/g, "LOC:");
semanticCases.forEach((src, i) => {
  const orig = runLuau(src, "sem_orig_" + i);
  let code;
  try { code = maximumPipeline(src, 1000 + i); }
  catch (e) { check(`semantic ${i}`, false, "generation: " + e.message); return; }
  const obf = runLuau(code, "sem_obf_" + i);
  const eq = normalizeLoc(orig.out) === normalizeLoc(obf.out);
  check(`semantic ${i}`, orig.status === "OK" && obf.status === "OK" && eq,
    eq ? "" : `orig=${JSON.stringify(orig.out.slice(0, 120))} obf=${JSON.stringify(obf.out.slice(0, 200))}`);
});

{
  const src = "local function fib(n) if n < 2 then return n end return fib(n-1) + fib(n-2) end\nprint(fib(18), 'seed-test')";
  const orig = runLuau(src, "seed_orig");
  let allOk = true;
  for (const seed of [1, 7, 12345, 999999, 20261211]) {
    const obf = runLuau(maximumPipeline(src, seed), "seed_" + seed);
    if (obf.status !== "OK" || obf.out !== orig.out) { allOk = false; console.log("  seed fail", seed, obf.out.slice(0, 120)); }
  }
  check("multi-seed", allOk);
}

{
  const src = "print('delta-lock-ok', 6 * 7)";
  const pad = 305419896;
  const code = maximumPipeline(src, 777, { vmOpts: { vmDeltaPad: pad } });
  const okRun = runLuau(`__SK_VMK = ${pad}\n` + code, "pad_ok");
  check("delta pad correct", okRun.status === "OK" && okRun.out.includes("delta-lock-ok"), okRun.out.slice(0, 120));
  const wrongRun = runLuau(`__SK_VMK = ${pad + 1}\n` + code, "pad_wrong");
  check("delta pad wrong fails", wrongRun.status === "ERR" && !wrongRun.out.includes("delta-lock-ok"), wrongRun.out.slice(0, 120));
  const noneRun = runLuau(code, "pad_none");
  check("delta pad missing fails", noneRun.status === "ERR" && !noneRun.out.includes("delta-lock-ok"), noneRun.out.slice(0, 120));
}

{
  const K = [305419896, 2246822519, 2654435761];
  const src = [
    "local __sk_at_boundary = function() return 305419896, 2246822519, 2654435761 end",
    "print('user-secret-string', 12345)",
  ].join("\n");
  let ast = parse(src);
  ast = encodeStrings(ast, { enabled: true, skipUntilLocal: "__sk_at_boundary" });
  ast = scrambleControlFlow(ast, { enabled: true, junkProbability: 0.3, seed: 5 });
  ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed: 5 });
  const code = generateRegVM(regCompile(ast), {
    polymorphicSeed: 5, _noWatermark: true, executorGlobals: true,
    forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
    atMarker: K,
  });
  const clean = runLuau(code, "atmix_clean");
  check("atMix delta absent", clean.status === "OK" && clean.out.includes("user-secret-string") && clean.out.includes("12345"), clean.out.slice(0, 160));
  const zero = runLuau("__SK_ATTEST = { delta = 0 }\n" + code, "atmix_zero");
  check("atMix delta 0", zero.status === "OK" && zero.out.includes("user-secret-string"), zero.out.slice(0, 160));
  const poisoned = runLuau("__SK_ATTEST = { delta = 987654321 }\n" + code, "atmix_poison");
  check("atMix delta nonzero garbles", !poisoned.out.includes("user-secret-string") && !poisoned.out.includes("12345"), poisoned.out.slice(0, 160));
}

{
  const src = "local s = 0\nfor i = 1, 50000 do s += i end\nprint(s)";
  const code = maximumPipeline(src, 31337);
  const harness = [
    "__ticks = 0",
    "__SK_ATTEST = { delta = 0, guardian = { tick = function(h, handlers)",
    "  __ticks = __ticks + 1",
    "  if __firstHash == nil then __firstHash = h __firstHandlers = handlers end",
    "  print('tick', __ticks, h == __firstHash, handlers == __firstHandlers)",
    "end } }",
    code,
  ].join("\n");
  const run = runLuau(harness, "guardian");
  check("guardian tick called", run.status === "OK" && /tick\t[1-9]/.test(run.out) &&
    !run.out.includes("false"), run.out.slice(0, 200));
}

{
  const interpDir = join(root, "..", "tools", "interpreters");
  const dialectSrc = "local t = {3, 1, 2}\ntable.sort(t)\nlocal s = 0\nfor i = 1, #t do s = s + t[i] end\nprint(s, t[1], 'dialect')";

  const { prologueFor } = await import("../../shared/targets.js").catch(() => ({}));
  for (const [name, bin] of [["lua51", join(interpDir, "lua51")], ["lua54", join(interpDir, "lua54")], ["luajit", join(interpDir, "luajit")]]) {
    if (!existsSync(bin)) { check(`dialect ${name}`, false, "interpreter missing"); continue; }
    const orig = runWith(bin, dialectSrc, "dia_orig_" + name);
    let code = maximumPipeline(dialectSrc, 4242);
    if (prologueFor) {
      try { code = prologueFor(name) + "\n" + code; } catch {   }
    }
    const obf = runWith(bin, code, "dia_obf_" + name);
    check(`dialect ${name}`, orig.status === "OK" && obf.status === "OK" && orig.out === obf.out,
      `orig=${JSON.stringify(orig.out.slice(0, 80))} obf=${JSON.stringify(obf.out.slice(0, 160))}`);
  }
}

{
  const old = await import("../../dist/index.js").catch(() => null);
  const oldEnc = await import("../../dist/obfuscator/StringEncoder.js").catch(() => null);
  const oldScr = await import("../../dist/obfuscator/ControlFlowScrambler.js").catch(() => null);
  const oldObf = await import("../../dist/obfuscator/Obfuscator.js").catch(() => null);
  const oldReg = await import("../../dist/vm/RegCompiler.js").catch(() => null);
  const oldGen = await import("../../dist/vm/reg-vm-gen.js").catch(() => null);
  const cases = [
    ["print-test", "print('test')"],
    ["fib", "local function fib(n) if n < 2 then return n end return fib(n-1) + fib(n-2) end\nprint(fib(20))"],
  ];
  for (const [name, src] of cases) {
    const ownCode = maximumPipeline(src, 42);
    let oldSize = "n/a";
    if (old) {
      try {
        const { tokens } = old.lex(src);
        let ast = old.parseWithErrors(tokens).ast;
        ast = oldEnc.encodeStrings(ast, { enabled: true });
        ast = oldScr.scrambleControlFlow(ast, { enabled: true, junkProbability: 0.5, seed: 42 });
        ast = oldObf.obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed: 42 });
        const chunk = oldReg.regCompile(ast);
        const code = oldGen.generateRegVM(chunk, {
          level: "debug", executorGlobals: true, polymorphicSeed: 42,
          disableFeatures: ["controlFlowFlattening"],
          forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
          forceBlob: true, _noWatermark: true,
        });
        oldSize = code.length;
      } catch (e) { oldSize = "err:" + e.message.slice(0, 60); }
    }
    console.log(`SIZE ${name}: own=${ownCode.length} current=${oldSize}`);
  }

  const at = readFileSync(join(root, "assets", "antitamper.lua"), "utf8");
  const combined = at + "\nlocal __sk_at_boundary = function() return 305419896, 2246822519, 2654435761 end\nprint('user code here')";
  try {
    const t0 = Date.now();
    const code = maximumPipeline(combined, 42, {
      encodeOpts: { skipUntilLocal: "__sk_at_boundary" },
      vmOpts: { atMarker: [305419896, 2246822519, 2654435761] },
    });
    console.log(`SIZE at+user: own=${code.length} genMs=${Date.now() - t0}`);
    check("AT+user generation", code.length > 0);
  } catch (e) {
    check("AT+user generation", false, e.message);
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures ? 1 : 0);
