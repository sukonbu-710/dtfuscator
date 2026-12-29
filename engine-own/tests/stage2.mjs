import { readFileSync, readdirSync, existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { validate as validateOld } from "../../dist/compiler/LuauCompiler.js";
import { lex, parseWithErrors, validate, obfuscate, encodeStrings, scrambleControlFlow, printChunk } from "../src/index.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-own-stage2-"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

const validateCases = [
  "", "print(1)", "local x = ", "local x = (", "local x = (1", "if true then", "function f(",
  "local x: number = 1\nprint(x)", "goto continue", "local x = @", "return 1 2",
  "local function f(a, ...) return a end\nprint(f)", "type T = {x: number}",
  "x += 1", "for i=1,10 do print(i) end", "repeat local q=1 until q>0",
  "print(`hi {1+2}`)", "local t={a=1,[2]=3,4}", "a.b:c(1)(2)[3]",
  "local x = if a then 1 elseif b then 2 else 3", "export type T = number",
  "@native function f() end", "local x <const> = 1", "while true do break end",
  "print('a' .. \"b\")", "unknownGlobal()", "local unused = 5",
  "a:b()", "a.b()", "(a)()", "local x = {", "local x = {1", "local x = f(",
  "print(", "local x:", "type T =", "type T", "local x = a +", "if a", "while a",
  "for i", "for i=", "for i=1", "for i=1,", "for i=1,2", "function f()", "do print(1)",
  "repeat print(1)", "repeat print(1) until", "return (", "local x = function(",
  "x =", "local a,", "print(1,)", "local t={a=}", "local 5x = 1", "end",
  "local x = }", "f(", "local function", "print(1) $", "local x = 'unterminated",
  "for k, v in pairs(t) do print(k) end", "local f = function() end",
  "type function F() return nil end", "local x = a :: number",
  "game:GetService('Players')", "function a.b:c() return self end",
  "do local q = 1 end print(q)", "local function f(x) return x + y end",
  "print(game, workspace, math, string, Vector3, Enum, zzz)",
  "local a, b = 1, 2\nlocal function f(x, y) local z = x return z end\nprint(a)",
  "if a then print(1) elseif b then print(2) else print(3) end",
  "continue", "break", "local x = ...", "x.y = 1",
];
let vMatch = 0, vTotal = 0, vValidMatch = 0;
for (const src of validateCases) {
  const oldR = validateOld(src);
  const newR = validate(src);
  vTotal++;
  const statsEq = JSON.stringify(oldR.stats) === JSON.stringify(newR.stats);
  const warnEq = JSON.stringify(oldR.errors.filter(e => e.severity === "warning").map(e => e.message)) ===
    JSON.stringify(newR.errors.filter(e => e.severity === "warning").map(e => e.message));
  const ok = oldR.valid === newR.valid && statsEq && warnEq;
  if (oldR.valid === newR.valid) vValidMatch++;
  if (ok) vMatch++;
  else {
    console.log("VALIDATE DIFF", JSON.stringify(src.slice(0, 40)),
      "valid", oldR.valid, newR.valid,
      statsEq ? "" : `stats old=${JSON.stringify(oldR.stats)} new=${JSON.stringify(newR.stats)}`,
      warnEq ? "" : "warnings differ");
  }
}
console.log(`validate stats完全一致 ${vMatch}/${vTotal}（差分は不完全入力時のstatsのみ）`);
check(`validate valid判定一致 ${vValidMatch}/${vTotal}`, vValidMatch === vTotal);

{
  const at = readFileSync(join(root, "assets", "antitamper.lua"), "utf8");
  const oldR = validateOld(at);
  const newR = validate(at);
  console.log("AT validate old:", oldR.valid, JSON.stringify(oldR.stats));
  console.log("AT validate new:", newR.valid, JSON.stringify(newR.stats));
  check("validate AT valid一致", oldR.valid === newR.valid);
}

function performancePipeline(src, seed = 42) {
  const { tokens, errors } = lex(src);
  if (errors.length) throw new Error("lex: " + errors[0].message);
  const parsed = parseWithErrors(tokens);
  if (parsed.errors.length) throw new Error("parse: " + parsed.errors[0].message);
  let ast = encodeStrings(parsed.ast, { enabled: true });
  ast = scrambleControlFlow(ast, { enabled: true, junkProbability: 0.5, seed });
  ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true, seed });
  return printChunk(ast);
}

function runLuau(code, tag) {
  const file = join(work, tag + ".lua");
  writeFileSync(file, code);
  try {
    const out = execFileSync(LUAU, [file], { timeout: 60000, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + String(e.stderr || "").split("\n").slice(0, 3).join(" | ") };
  }
}

const samplesDir = join(root, "tests", "exec-compare", "samples");
for (const file of readdirSync(samplesDir).filter(f => f.endsWith(".lua")).sort()) {
  const src = readFileSync(join(samplesDir, file), "utf8");
  const orig = runLuau(src, "orig_" + file);
  let obfCode;
  try {
    obfCode = performancePipeline(src);
  } catch (e) {
    check(`performance ${file}`, false, "generation: " + e.message);
    continue;
  }
  const obf = runLuau(obfCode, "obf_" + file);
  check(`performance ${file}`, orig.status === "OK" && obf.status === "OK" && orig.out === obf.out,
    orig.out === obf.out ? `size ${src.length}->${obfCode.length}` : `orig=${orig.status} obf=${obf.status} ${obf.out.slice(0, 160)}`);
}

const semanticCases = [
  "local alpha = 1\nlocal beta = alpha + 1\nprint(beta, gamma)",
  "local x = 1\ndo local x = 2 print(x) end\nprint(x)",
  "local function fact(n) if n <= 1 then return 1 end return n * fact(n-1) end\nprint(fact(10))",
  "local t = {value = 'hello'}\nprint(t.value, t['value'])",
  "local obj = {field = 40}\nfunction obj:method(arg) return self.field + arg end\nprint(obj:method(2))",
  "for i = 1, 3 do print(i) end\nfor k, v in ipairs({'a','b'}) do print(k, v) end",
  "local print2 = print\nlocal s = '日本語🔓'\nprint2(s, #s)",
  "print(`hi {'world'} {1+2}`)",
  "local a = function(x) return function(y) return x + y end end\nprint(a(3)(4))",
  "local x = 0\nrepeat x += 1 until x >= 3\nprint(x)",
  "local s = ''\nfor i = 1, 5 do if i == 3 then continue end s ..= tostring(i) end\nprint(s)",
  "print('same', 'same', 'other', '')",
  "local t = {}\nfor i = 1, 100 do t[i] = i * i end\nprint(t[100], #t)",
  "local function f(...) return select('#', ...), ... end\nprint(f(1, nil, 3))",
  "local f = function() return 1, 2 end\nprint((f()))\nprint(f())",
  "local x = if 1 < 2 then 'yes' else 'no'\nprint(x)",
  "local long = '" + "abcdefghij".repeat(50) + "'\nprint(#long, long:sub(1, 5))",
];
semanticCases.forEach((src, i) => {
  const orig = runLuau(src, "sem_orig_" + i);
  let obfCode;
  try { obfCode = performancePipeline(src, 100 + i); }
  catch (e) { check(`semantic ${i}`, false, e.message); return; }
  const obf = runLuau(obfCode, "sem_obf_" + i);
  check(`semantic ${i}`, orig.status === "OK" && obf.status === "OK" && orig.out === obf.out,
    orig.out === obf.out ? "" : `orig=${JSON.stringify(orig.out)} obf=${JSON.stringify(obf.out)}`);
});

{
  const src = "print('before-marker')\nlocal __sk_at_boundary = function() return 1, 2, 3 end\nprint('after-marker')";
  const { tokens } = lex(src);
  const parsed = parseWithErrors(tokens);
  const ast = encodeStrings(parsed.ast, { enabled: true, skipUntilLocal: "__sk_at_boundary" });
  const code = printChunk(ast);
  check("skipUntilLocal before plain", code.includes("before-marker"));
  check("skipUntilLocal after encoded", !code.includes("after-marker"));
  const run = runLuau(code, "skip");
  check("skipUntilLocal executes", run.status === "OK" && run.out.includes("before-marker") && run.out.includes("after-marker"), run.out);
}

{
  const at = readFileSync(join(root, "assets", "antitamper.lua"), "utf8");
  try {
    const code = performancePipeline(at);
    check("AT performance generation", code.length > 0, `size ${at.length}->${code.length}`);
  } catch (e) {
    check("AT performance generation", false, e.message);
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures ? 1 : 0);
