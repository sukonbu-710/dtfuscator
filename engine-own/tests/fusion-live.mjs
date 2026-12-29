import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import {
  lex, parseWithErrors, obfuscate, encodeStrings, scrambleControlFlow,
  regCompile, generateRegVM,
} from "../src/index.js";

const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-fusion-live-"));
let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}

const CASES = {
  arith_move_live: `
local x = 10 + 5
local y = x
print(x, y)
local m = 3 * 4
local n = m + 1
print(m, n)
local p = 100 - 1
local q = p
local r = p + q
print(p, q, r)`,
  gettable_move_live: `
local t = { v = 7, w = 8 }
local u = t.v
print(t.v, u)
local a = { b = { c = 9 } }
local d = a.b.c
print(a.b.c, d)
local e = a.b
print(e.c, a.b.c)`,
  gget_live: `
local g = math
local s = g.sin
print(type(s), type(g), s == math.sin)`,
  unary_move_live: `
local x = 5
local y = -x
print(x, y)
local t = { 1, 2, 3 }
local n = #t
print(#t, n)
local b = true
local c = not b
print(b, c)`,
  upval_cell_move_live: `
local counter = 0
local function inc()
  counter += 1
  local cur = counter
  return cur, counter
end
print(inc())
print(inc())
local base = 100
local function get()
  local v = base
  return v, base
end
print(get())`,
  mul_eq_jmp_live: `
local x = 6 * 7
if x == 42 then print("yes", x) else print("no", x) end
local y = 3 * 3
if y == 10 then print("bad", y) else print("ok", y) end
for i = 1, 3 do
  local sq = i * i
  if sq == 4 then print("four", sq) end
end`,
  loop_temps: `
local acc = 0
for i = 1, 10 do
  local v = i * 2 + 1
  local w = v
  acc += v + w
end
print(acc)
local tbl = {}
for i = 1, 5 do
  local sq = i * i
  tbl[i] = sq
  acc += sq
end
print(acc, tbl[3])`,
  call_move_live: `
local function add(a, b) return a + b end
local s = add(20, 22)
local t = s
print(s, t)
local obj = { x = 5 }
function obj:get() return self.x end
local v = obj:get()
print(v, obj.x)`,
  captured_and_closure: `
local fns = {}
for i = 1, 3 do
  local base = i * 10
  fns[i] = function() return base + i end
end
print(fns[1](), fns[2](), fns[3]())
local total = 0
local function make(n)
  local acc = n
  return function(x) acc += x return acc end
end
local a1 = make(100)
print(a1(1), a1(2))`,
  vararg_tailcall: `
local function sum(...)
  local args = { ... }
  local s = 0
  for i = 1, #args do s += args[i] end
  return s, #args
end
print(sum(1, 2, 3, 4))
local function countDown(n, acc)
  if n == 0 then return acc end
  return countDown(n - 1, acc + n)
end
print(countDown(100, 0))`,
  generic_for_vm_iter: `
local function iter(state, ctrl)
  local nxt = (ctrl or 0) + 1
  if nxt > state then return nil end
  return nxt, nxt * nxt
end
local acc = 0
for i, sq in iter, 5 do acc += sq end
print(acc)
for k, v in pairs({ a = 1 }) do print(k, v) end`,
  assign_key_held: `
local i = 1
local t = {10, 20}
i, t[i] = i + 1, 99
print(i, t[1], t[2])
local k = 2
local u = {5, 6, 7}
k, u[k] = 3, 60
print(k, u[1], u[2], u[3])`,
  setlist_nil_hole: `
local function g() return 1, nil, 3 end
local t = {g()}
print(#t, t[1], t[2], t[3])
local u = {g(), 4}
print(#u, u[1], u[2])
local v = {1, nil, 3, nil, 5}
print(#v, v[3], v[5])`,
  table_ctor_target: `
local x = 41
local t = { x, x + 1, nested = { x } }
print(t[1], t[2], t.nested[1], x)
local list = {}
for i = 1, 3 do list[i] = { i, i * i } end
print(list[2][1], list[2][2])`,
};

function pipeline(src, seed, full) {
  const { tokens, errors } = lex(src);
  if (errors.length) throw new Error("lex: " + errors[0].message);
  const parsed = parseWithErrors(tokens);
  if (parsed.errors.length) throw new Error("parse: " + parsed.errors[0].message);
  let ast = parsed.ast;
  if (full) {
    ast = encodeStrings(ast, { enabled: true, key: seed });
    ast = scrambleControlFlow(ast, { enabled: true, junkProbability: 0.5, seed });
  }
  ast = obfuscate(ast, { renameLocals: true, preserveGlobals: true });
  const chunk = regCompile(ast);
  return generateRegVM(chunk, {
    level: "debug",
    executorGlobals: true,
    polymorphicSeed: seed,
    disableFeatures: ["controlFlowFlattening"],
    forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
    forceBlob: true,
    _noWatermark: true,
  });
}

function run(code, tag) {
  const file = join(work, tag + ".lua");
  writeFileSync(file, code);
  try {
    return { ok: true, out: execFileSync(LUAU, [file], { encoding: "utf8", timeout: 60000 }) };
  } catch (e) {
    return { ok: false, out: (e.stdout || "") + String(e.stderr || e.message) };
  }
}

for (const [name, src] of Object.entries(CASES)) {
  const raw = run(src, name + "_raw");
  for (const [seed, full] of [[1, false], [42, true], [777, true]]) {
    const obf = run(pipeline(src, seed, full), `${name}_${seed}_${full ? "full" : "plain"}`);
    check(`${name} seed=${seed} ${full ? "full" : "plain"}`,
      raw.ok && obf.ok && raw.out === obf.out,
      obf.ok ? "" : obf.out.slice(0, 200));
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
