import { lex } from "../../dist/lexer/Lexer.js";
import { parse, parseWithErrors } from "../../dist/parser/Parser.js";
import { obfuscate } from "../../dist/obfuscator/Obfuscator.js";
import { encodeStrings } from "../../dist/obfuscator/StringEncoder.js";
import { scrambleControlFlow } from "../../dist/obfuscator/ControlFlowScrambler.js";
import { printChunk, printChunkOneLine, printExpression } from "../../dist/obfuscator/Printer.js";
import { validate } from "../../dist/compiler/LuauCompiler.js";
import { regCompile } from "../../dist/vm/RegCompiler.js";
import { generateRegVM } from "../../dist/vm/reg-vm-gen.js";

const P = (src) => parse(lex(src).tokens);
const show = (label, v) => console.log("===", label, "===\n", typeof v === "string" ? v : JSON.stringify(v, null, 1));

for (const src of [
  "", "print(1)", "local x = ", "local x = (", "if true then", "function f(",
  "local x: number = 1\nprint(x)", "goto continue", "local x = @", "return 1 2",
  "local function f(a, ...) return a end\nprint(f)", "type T = {x: number}",
  "x += 1", "for i=1,10 do print(i) end", "repeat local q=1 until q>0",
  "print(`hi {1+2}`)", "local t={a=1,[2]=3,4}", "a.b:c(1)(2)[3]",
  "local x = if a then 1 elseif b then 2 else 3", "export type T = number",
  "@native function f() end", "local x <const> = 1", "while true do break end",
  "print('a' .. \"b\")", "unknownGlobal()", "local unused = 5",
]) {
  const r = validate(src);
  console.log("VALIDATE", JSON.stringify(src.slice(0, 40)), "valid=", r.valid,
    "errors=", JSON.stringify(r.errors), "stats=", JSON.stringify(r.stats),
    "output=", JSON.stringify(r.output), "hasAst=", !!r.ast);
}

for (const src of [
  "local x: number = 1 + 2 * 3\nprint(x)",
  "local t = {a = 1, [\"b\"] = 2, 3, 4}",
  "function a.b:c(x: string, ...: number): boolean return true end",
  "local x = if a then 1 elseif b then 2 else 3",
  "print(`hi {name} !`)", "x += 1\ny ..= 'z'", "local x = - -1",
  "local x = (1 + 2) * 3", "local x = a and b or c", "local x = not a == b",
  "local x = 2 ^ 3 ^ 4", "local x = a .. b .. c", "type T = {x: number, [string]: boolean}",
  "export type T<U> = U?", "local f = function(x) return x end",
  "repeat local q = 1 until q > 0", "for k, v in pairs(t) do print(k) end",
  "for i = 1, 10, 2 do continue end", "local x = (f())", "return f()",
  "local a, b = f()", "a, b = b, a", "local x = 'it\\'s\\n\\65'",
  "@native\nlocal function f() end", "local x = y :: number",
  "do local x = 1 end", "while x do x = false end",
]) {
  const ast = P(src);
  console.log("PRINT", JSON.stringify(src), "=>", JSON.stringify(printChunk(ast)),
    "| oneLine:", JSON.stringify(printChunkOneLine(ast)));
}
console.log("PRINTEXPR", printExpression(P("local x = 1+2").body[0].values[0]));

for (const src of [
  "local alpha = 1\nlocal beta = alpha + 1\nprint(beta, gamma)",
  "local x = 1\ndo local x = 2 print(x) end\nprint(x)",
  "local function fact(n) if n <= 1 then return 1 end return n * fact(n-1) end\nprint(fact(5))",
  "local t = {value = 1}\nprint(t.value, t['value'])",
  "function obj:method(arg) return self.field + arg end",
  "for i = 1, 3 do print(i) end\nfor k, v in pairs(t) do print(k, v) end",
  "local _ENV = {}\nprint(_ENV)",
  "type MyType = number\nlocal x: MyType = 1\nprint(x)",
  "repeat local done = true until done",
  "local a = function(x) return function(y) return x + y end end",
]) {
  console.log("RENAME", JSON.stringify(src), "=>", JSON.stringify(printChunk(obfuscate(P(src), { renameLocals: true, preserveGlobals: true, seed: 42 }))));
}
console.log("RENAME noRename =>", JSON.stringify(printChunk(obfuscate(P("local alpha=1 print(alpha)"), { renameLocals: false, preserveGlobals: true }))));
console.log("RENAME noPreserve =>", JSON.stringify(printChunk(obfuscate(P("local alpha=1 print(alpha, beta)"), { renameLocals: true, preserveGlobals: false, seed: 42 }))));

for (const src of [
  "print('hello')", "local s = 'a\\nb\\65\\x41' print(s)", "print(`hi {name}`)",
  "local t = {key = 'val'} print(t.key)", "print('')", "print('日本語🔓')",
  "local __sk_at_boundary = function() return 1 end\nprint('after')",
]) {
  console.log("ENCSTR", JSON.stringify(src), "=>", JSON.stringify(printChunk(encodeStrings(P(src), { enabled: true }))));
}
console.log("ENCSTR skip =>", JSON.stringify(printChunk(encodeStrings(
  P("print('before')\nlocal __sk_at_boundary = function() return 1 end\nprint('after')"),
  { enabled: true, skipUntilLocal: "__sk_at_boundary" }))));
console.log("ENCSTR disabled =>", JSON.stringify(printChunk(encodeStrings(P("print('x')"), { enabled: false }))));

for (const src of [
  "local x = 1\nprint(x)\nprint(x+1)",
  "if a then print(1) else print(2) end",
  "for i=1,3 do print(i) end",
  "local function f() return 1 end\nprint(f())",
  "while x do break end",
]) {
  console.log("SCRAMBLE", JSON.stringify(src), "=>", JSON.stringify(printChunk(scrambleControlFlow(P(src), { enabled: true, junkProbability: 0.5, seed: 7 }))));
}

{
  const chunk = regCompile(P("local x = 1 + 2\nprint(x)"));
  show("REGCHUNK", chunk);
  const chunk2 = regCompile(P("local function f(a, ...) return a, ... end\nreturn f"));
  show("REGCHUNK2", chunk2);
}

{
  const out = generateRegVM(regCompile(P("print('hello vm')")), {
    level: "debug", executorGlobals: true, debugTrace: false, polymorphicSeed: 12345,
    disableFeatures: ["controlFlowFlattening"],
    forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
    forceBlob: true, _noWatermark: true,
  });
  console.log("VMOUT len=", out.length, "lines=", out.split("\n").length);
  console.log("VMOUT head:", JSON.stringify(out.slice(0, 300)));
  console.log("VMOUT contains loadstring:", out.includes("loadstring"), "__SK_VMK:", out.includes("__SK_VMK"),
    "__SK_ATTEST:", out.includes("__SK_ATTEST"), "guardian:", out.includes("guardian"),
    "getgenv:", out.includes("getgenv"));
}
