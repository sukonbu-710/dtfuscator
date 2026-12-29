import { lex } from "../../dist/lexer/Lexer.js";
import { parse } from "../../dist/parser/Parser.js";
import { obfuscate } from "../../dist/obfuscator/Obfuscator.js";
import { encodeStrings } from "../../dist/obfuscator/StringEncoder.js";
import { scrambleControlFlow } from "../../dist/obfuscator/ControlFlowScrambler.js";
import { printChunk } from "../../dist/obfuscator/Printer.js";
import { validate } from "../../dist/compiler/LuauCompiler.js";
import { regCompile } from "../../dist/vm/RegCompiler.js";
import { generateRegVM } from "../../dist/vm/reg-vm-gen.js";
import { writeFileSync, mkdirSync } from "node:fs";
const P = (src) => parse(lex(src).tokens);

const featCases = {
  "type-annotations": "local x: number = 1",
  "compound-assignment": "x += 1",
  "for-numeric": "for i=1,2 do end",
  "for-in": "for k in pairs(t) do end",
  "repeat-until": "repeat until true",
  "while": "while true do break end",
  "string-interpolation": "print(`x`)",
  "if-else-expression": "local x = if a then 1 else 2",
  "attributes": "@native function f() end",
  "continue": "for i=1,2 do continue end",
  "vararg": "local function f(...) return ... end",
  "method-call": "a:b()",
  "table": "local t = {}",
  "function": "local function f() end",
  "closure": "local f = function() end",
  "export-type": "export type T = number",
  "type-function": "type function F() return nil end",
  "generics": "local function f<T>(x: T) return x end",
  "type-assertion": "local x = y :: number",
  "do": "do end",
  "if": "if a then end",
  "return": "return 1",
};
for (const [k, src] of Object.entries(featCases)) {
  const r = validate(src);
  console.log("FEAT", k, JSON.stringify(r.stats), "valid", r.valid, "err", JSON.stringify(r.errors));
}

for (const src of [
  "local a, b = 1, 2\nlocal function f(x, y) local z = x return z end\nprint(a)",
  "function g() end\nfunction a.b() end\nfunction a:c() end",
  "if a then print(1) elseif b then print(2) else print(3) end",
  "for i=1,2 do for j=1,2 do print(i,j) end end",
  "local t = {f = function() return 1 end}",
  "print(game, workspace, script, math, string, table, task, Vector3, Instance, Enum, typeof, pairs)",
  "print(zzz1, zzz2, zzz1)",
  "zzz = 1\nprint(zzz)",
  "local x = 1\nx = 2\nprint(x, y)",
]) {
  const r = validate(src);
  console.log("STATS", JSON.stringify(src.slice(0,50)), JSON.stringify(r.stats), JSON.stringify(r.errors));
}

for (const src of ["local x = 'unterminated", "print(1) $", "local 5x = 1", "end", "local x = }", "f(", "local function", "type T =", "local x: = 1"]) {
  const r = validate(src);
  console.log("VERR", JSON.stringify(src), "valid", r.valid, JSON.stringify(r.errors), JSON.stringify(r.output));
}

for (const [src, opts] of [
  ["beta = 1\nprint(beta)", { renameLocals: true, preserveGlobals: false, seed: 1 }],
  ["beta = 1\nprint(beta)", { renameLocals: true, preserveGlobals: true, seed: 1 }],
  ["local a=1 local b=2 local c=3 local d=4 local e=5 local f=6 local g=7 local h=8 local i=9 local j=10 local k=11 local l=12 local m=13 local n=14 local o=15 local p=16 local q=17 local r=18 local s=19 local t=20 local u=21 local v=22 local w=23 local x=24 local y=25 local z=26 local aa=27 print(a,b,c,d,e,f,g,h,i,j,k,l,m,n,o,p,q,r,s,t,u,v,w,x,y,z,aa)", { renameLocals: true, preserveGlobals: true, seed: 1 }],
  ["local print = 1\nprint(print)", { renameLocals: true, preserveGlobals: true, seed: 1 }],
  ["local a = 1\nprint(a, b, c)", { renameLocals: true, preserveGlobals: true, seed: 1 }],
  ["local function f(self) return self end", { renameLocals: true, preserveGlobals: true, seed: 1 }],
]) {
  console.log("RENAME2", JSON.stringify(src.slice(0,60)), JSON.stringify(opts), "=>", JSON.stringify(printChunk(obfuscate(P(src), opts))));
}

const long = "x".repeat(200);
console.log("ENC long len", printChunk(encodeStrings(P(`print('${long}')`), { enabled: true })).length);
console.log("ENC dup =>", JSON.stringify(printChunk(encodeStrings(P("print('same','same','other')"), { enabled: true })).slice(-300)));
console.log("ENC key opt =>", JSON.stringify(printChunk(encodeStrings(P("print('hello')"), { enabled: true, key: 55 })).slice(-200)));
console.log("ENC interp+str =>", JSON.stringify(printChunk(encodeStrings(P("print(`a{name}b`, 'plain')"), { enabled: true })).slice(-200)));
console.log("ENC member index =>", JSON.stringify(printChunk(encodeStrings(P("print(t['field'], t.field)"), { enabled: true })).slice(-200)));
console.log("ENC type singleton =>", JSON.stringify(printChunk(encodeStrings(P("type T = 'lit'\nlocal x: T = 'lit'"), { enabled: true })).slice(-200)));

const scr = (seed, jp) => printChunk(scrambleControlFlow(P("local x=1\nprint(x)\nif x then print(2) end\nprint(3)"), { enabled: true, seed, junkProbability: jp }));
console.log("SCR same seed equal:", scr(5, 0.5) === scr(5, 0.5), "diff seed equal:", scr(5, 0.5) === scr(6, 0.5));
console.log("SCR junk0 =>", JSON.stringify(scr(5, 0)));
console.log("SCR junk1 len", scr(5, 1).length);
console.log("SCR disabled =>", JSON.stringify(printChunk(scrambleControlFlow(P("print(1)"), { enabled: false }))));

for (const src of [
  "local x = '\\0\\1\\31\\127\\255'", "local x = 0xFF", "local x = 1e10", "local x = .5",
  "local x = 1_000", "type T = 'a' | 'b' | nil", "type T = (number) -> string",
  "type T = {read x: number, write y: string}", "type T = typeof(print)",
  "type T = {[string]: number}", "type T = {number}", "local x: {number} = {}",
  "local f: (a: number, ...string) -> (boolean, number) = g",
  "type T = A.B<C>", "type T = number & string", "local x = a[ [[key]] ]",
  "print[[long]]", "print'hi'", "print{1,2}", "local x = -2^2", "local x = 2^-2",
  "local x = not not a", "local x = #t + 1", "if a then elseif b then end",
  "local x = (function() return 1 end)()", "return;", "local x = 1;",
]) {
  try { console.log("PRINT2", JSON.stringify(src), "=>", JSON.stringify(printChunk(P(src)))); }
  catch (e) { console.log("PRINT2 ERR", JSON.stringify(src), e.message); }
}

mkdirSync("/tmp/vmprobe", { recursive: true });
const vmOpts = (extra) => ({
  level: "debug", executorGlobals: true, debugTrace: false, polymorphicSeed: 999,
  disableFeatures: ["controlFlowFlattening"],
  forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
  forceBlob: true, _noWatermark: true, ...extra,
});
writeFileSync("/tmp/vmprobe/plain.lua", generateRegVM(regCompile(P("print('VMPLAIN', 1+2)")), vmOpts({})));
writeFileSync("/tmp/vmprobe/delta.lua", generateRegVM(regCompile(P("print('VMDELTA')")), vmOpts({ vmDeltaPad: 305419896 })));
const K = [305419896, 2246822519, 2654435761];
const combined = "local __sk_at_boundary = function() return " + K.join(",") + " end\nprint('VMATMIX', 'secret-string')";
writeFileSync("/tmp/vmprobe/atmix.lua", generateRegVM(regCompile(P(combined)), vmOpts({ atMarker: K })));
writeFileSync("/tmp/vmprobe/loop.lua", generateRegVM(regCompile(P("local s=0 for i=1,200000 do s+=i end print('VMLOOP', s)")), vmOpts({})));
console.log("VM probe files written");
