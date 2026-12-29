import { readFileSync, readdirSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { lex, parseWithErrors } from "../src/index.js";
import { printChunk, printChunkOneLine } from "../src/printer.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

const strip = (o) => JSON.stringify(o, (k, v) => (k === "loc" || k === "raw" ? undefined : v));

function corpus() {
  const files = [];
  const walkDir = (dir) => {
    if (!existsSync(dir)) return;
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) {
        if (e.name === "luarmor-bot" || e.name === "node_modules") continue;
        walkDir(p);
      } else if (e.name.endsWith(".lua")) files.push(p);
    }
  };
  walkDir(join(root, "tests"));
  files.push(join(root, "assets", "antitamper.lua"));
  return files.sort();
}

const inline = [
  "local x = - -1", "local x = 1 - -2", "local x = not a == b", "local x = a .. b .. c",
  "local x = 2 ^ 3 ^ 4", "local x = -2 ^ 2", "local x = 2 ^ -2", "local x = (f())",
  "return (f())", "local a, b = (f())", "f((g()))", "local x = (1 + 2) * 3",
  "local x = a and b or c and d", "local x = a == b and c ~= d", "local x = #t + -1",
  "local x = a | b ~ c & d << 2 >> 1", "local x = a // b % c", "x += 1 y ..= 'z'",
  "print(`a{b}c{d}e`)", "local x = if a then 1 elseif b then 2 else 3",
  "local x = (if a then 1 else 2) + 3", "local x = y :: number", "local x = (y :: number) + 1",
  "type T = {read x: number; [string]: boolean}", "type T = 'a' | 'b' | nil",
  "type T<U> = U?", "export type T = A.B<C, number>", "local f: (a: number, ...string) -> (boolean, number) = g",
  "type T = typeof(print)", "type T = {number}", "type T = () -> ()",
  "@native local function f<T>(x: T): T return x end",
  "function a.b:c(x: string, ...: number): boolean return true end",
  "repeat local q = 1 until q > 0", "for i = 1, 10, 2 do continue end",
  "for k, v in pairs(t) do print(k) end", "local t = {a = 1, [2] = 3, 4, ['x y'] = 5}",
  "local x = '\\0\\1\\31\\127'", "local x = 'it\\'s\\n'", "a.b:c(1)(2)[3].d = 4",
  "local x = (function() return 1 end)()", "do local x = 1 end print(x)",
  "if a then elseif b then else end", "while true do break end",
  "local x: number, y: string = 1, 'a'", "export type function F() return nil end",
  "local a = print\n(a)('hi')", "f()\n(g)()", "local x = 0xFF + 1e10 + .5 + 1_000",
];

let pass = 0, fail = 0;
function check(label, src) {
  const first = parseWithErrors(lex(src).tokens);
  if (first.errors.length) {
    console.log("SKIP(parse err)", label, first.errors[0].message);
    return;
  }
  for (const [mode, printer] of [["print", printChunk], ["oneLine", printChunkOneLine]]) {
    let printed;
    try {
      printed = printer(first.ast);
    } catch (e) {
      console.log("FAIL", label, mode, "printer threw:", e.message);
      fail++;
      continue;
    }
    const second = parseWithErrors(lex(printed).tokens);
    if (second.errors.length) {
      console.log("FAIL", label, mode, "reparse err:", second.errors[0].message, "| printed:", printed.slice(0, 200));
      fail++;
      continue;
    }
    if (strip(first.ast) !== strip(second.ast)) {
      console.log("FAIL", label, mode, "AST mismatch | printed:", printed.slice(0, 300));
      fail++;
      continue;
    }
    pass++;
  }
}

for (const f of corpus()) check(f.replace(root + "/", ""), readFileSync(f, "utf8"));
inline.forEach((src, i) => check("inline" + i, src));
console.log(`roundtrip: ${pass} pass, ${fail} fail`);
process.exit(fail ? 1 : 0);
