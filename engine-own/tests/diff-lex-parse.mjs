import { readFileSync, readdirSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { fileURLToPath } from "node:url";

import { lex as lexOld } from "../../dist/lexer/Lexer.js";
import { parseWithErrors as parseOld } from "../../dist/parser/Parser.js";
import { lex as lexNew } from "../src/lexer.js";
import { parseWithErrors as parseNew } from "../src/parser.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const verbose = process.argv.includes("--verbose");

function collectLua(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === "luarmor-bot" || name === "node_modules") continue;
    const p = join(dir, name);
    const st = statSync(p);
    if (st.isDirectory()) collectLua(p, out);
    else if (name.endsWith(".lua") || name.endsWith(".luau")) out.push(p);
  }
  return out;
}

const corpus = [
  ...collectLua(join(root, "tests")),
  join(root, "assets", "antitamper.lua"),
].sort();

const inline = [
  "local x = 1 + 2 * 3 ^ 2 .. 's' == true and not false",
  "local x, y = 1, 2 x, y = y, x x += 1 x ..= 'a' x //= 2",
  "local s = `a{x}b{y + 1}c` local t = `plain`",
  "function a.b:m(x, ...) return x end local function f<T>(x: T): T return x end",
  "local t = {1; x = 2, [3] = 4, 'five'} local u = t.x[1]:m(1)('s'){2}",
  "for i = 1, 10, 2 do break end for k, v in pairs(t) do continue end",
  "if a then elseif b then else end while a do end repeat local y = 1 until y",
  "local x = if a then 1 elseif b then 2 else 3",
  "type Foo<T> = {x: number, [string]: boolean, read y: string} export type Bar = Foo<string> | nil",
  "type function F(x) return x end export type function G() end",
  "local x: number = 1 function f(a: string, ...: number): (boolean, string) end",
  "local x <const> = 1 local y <close> = f()",
  "@native function f() end",
  "x = y :: number local z = (x :: any).foo",
  "local a = 0x1F local b = 0b101 local c = 1_000 local d = 1.5e-3 local e = .5 local f = 0x1p4",
  "local s = \"a\\n\\x41\\u{42}\\65\\z   b\" local t = [[long]] local u = [==[x]==]",
  "local x = a and b or not c local y = -x local z = #t local w = ~x",
  "return 1, 2",
  "do local x end",
  "local x = (f()) local y = f()",

  "goto continue",
  "::lbl::",
  "local x = ",
  "function (",
  "local 1x = 2",
  "if true then",
  "local s = 'unterminated",
  "#!/usr/bin/env lua\nprint(1)",
];

function stripLoc(v) {
  if (Array.isArray(v)) return v.map(stripLoc);
  if (v && typeof v === "object") {
    const o = {};
    for (const [k, val] of Object.entries(v)) {
      if (k === "loc") continue;
      o[k] = stripLoc(val);
    }
    return o;
  }
  return v;
}

function tokenSig(tokens) {
  return tokens.map((t) => [t.type, t.value ?? null, t.raw ?? null]);
}

function firstDiff(a, b, path = "$") {
  if (JSON.stringify(a) === JSON.stringify(b)) return null;
  if (Array.isArray(a) && Array.isArray(b)) {
    for (let i = 0; i < Math.max(a.length, b.length); i++) {
      const d = firstDiff(a[i], b[i], `${path}[${i}]`);
      if (d) return d;
    }
    return `${path}: length ${a.length} vs ${b.length}`;
  }
  if (a && b && typeof a === "object" && typeof b === "object") {
    for (const k of new Set([...Object.keys(a), ...Object.keys(b)])) {
      const d = firstDiff(a[k], b[k], `${path}.${k}`);
      if (d) return d;
    }
    return `${path}: object diff`;
  }
  return `${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`;
}

let pass = 0;
const failures = [];

function check(name, code) {
  const problems = [];
  let oldLex, newLex;
  try { oldLex = lexOld(code); } catch (e) { oldLex = { tokens: [], errors: [{ message: "THROW " + e.message }] }; }
  try { newLex = lexNew(code); } catch (e) { newLex = { tokens: [], errors: [{ message: "THROW " + e.message }] }; }

  if ((oldLex.errors.length > 0) !== (newLex.errors.length > 0)) {
    problems.push(`lex error presence: old=${oldLex.errors.map((e) => e.message)} new=${newLex.errors.map((e) => e.message)}`);
  }
  const tokDiff = firstDiff(tokenSig(oldLex.tokens), tokenSig(newLex.tokens), "tokens");
  if (tokDiff) problems.push("token diff: " + tokDiff);

  let oldP, newP;
  try { oldP = parseOld(oldLex.tokens); } catch (e) { oldP = { ast: null, errors: [{ message: "THROW " + e.message }], droppedVarAttributes: [] }; }
  try { newP = parseNew(newLex.tokens); } catch (e) { newP = { ast: null, errors: [{ message: "THROW " + e.message }], droppedVarAttributes: [] }; }

  if ((oldP.errors.length > 0) !== (newP.errors.length > 0)) {
    problems.push(`parse error presence: old=${oldP.errors.map((e) => e.message)} new=${newP.errors.map((e) => e.message)}`);
  }
  const astDiff = firstDiff(stripLoc(oldP.ast), stripLoc(newP.ast), "ast");
  if (astDiff) problems.push("ast diff: " + astDiff);
  if (JSON.stringify(oldP.droppedVarAttributes) !== JSON.stringify(newP.droppedVarAttributes)) {
    problems.push(`droppedVarAttributes: old=${oldP.droppedVarAttributes} new=${newP.droppedVarAttributes}`);
  }

  if (problems.length === 0) pass++;
  else failures.push({ name, problems });
}

for (const file of corpus) {
  check(relative(root, file), readFileSync(file, "utf8"));
}
inline.forEach((code, i) => check(`inline[${i}] ${code.slice(0, 40)}`, code));

const total = corpus.length + inline.length;
console.log(`diff-lex-parse: ${pass}/${total} PASS (corpus ${corpus.length} files + inline ${inline.length})`);
let shown = 0;
for (const f of failures) {
  console.log(`FAIL ${f.name}`);
  for (const p of f.problems) console.log(`  ${p}`);
  if (!verbose && ++shown >= 25) {
    console.log(`... and ${failures.length - shown} more failures`);
    break;
  }
}
process.exit(failures.length === 0 ? 0 : 1);
