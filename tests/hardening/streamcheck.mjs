import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

process.env.NO_CIPHER = "1";
const root = process.env.SK_ROOT || join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const { obfuscateRaw, stripEngineWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));

const SAMPLE = [
  'local MARKER = "SK_MARKER_PLAINTEXT_12345"',
  'local Players = game:GetService("Players")',
  'local cg = game:GetService("CoreGui")',
  'local function fetch(u) return game:HttpGet(u) end',
  "local s = string.char(72, 105)",
  'local t = { kind = "Instance" }',
  'if MARKER == "x" then print("branch-a") elseif #MARKER > 3 then print("branch-b") else print("branch-c") end',
  "for i = 1, 3 do print(i) end",
  "while false do break end",
  "print(MARKER, s)",
].join("\n");

const opts = resolveOptions({}).options;
const out1 = stripEngineWatermark(String(obfuscateRaw(SAMPLE, opts)));
const out2 = stripEngineWatermark(String(obfuscateRaw(SAMPLE, opts)));

function mainCodeTable(src) {
  const m = src.match(/_dC=\{([0-9,\-]+)\}/);
  if (!m) return null;
  return m[1].split(",").map(Number);
}
function dispatchChain(src) {

  const vals = [];
  const re = /==(\d+) then/g;
  let mm;
  while ((mm = re.exec(src))) vals.push(Number(mm[1]));
  return vals;
}
const OPCODE_COUNT = 59;
function analyze(src) {
  const code = mainCodeTable(src);
  let inRange = 0, total = 0;
  if (code) {
    for (let i = 0; i + 3 < code.length; i += 4) {
      total++;
      if (code[i] >= 0 && code[i] < OPCODE_COUNT) inRange++;
    }
  }
  const chain = dispatchChain(src);
  const decoys = chain.filter((v) => v >= OPCODE_COUNT).length;
  const watch = ["SK_MARKER_PLAINTEXT_12345", "CoreGui", "HttpGet", "string.char", "loadstring", "GetService", "Instance", "Players"];
  const counts = {};
  for (const w of watch) counts[w] = src.split(w).length - 1;
  return {
    bytes: Buffer.byteLength(src),
    codeWords: code ? code.length : 0,
    opcodePositions: total,
    opcodeInRangeRatio: total ? +(inRange / total).toFixed(3) : null,
    dispatchBranches: chain.length,
    decoyBranches: decoys,
    counts,
    chainOrder: chain.slice(0, 12),
  };
}
const a = analyze(out1);
const b = analyze(out2);
console.log(JSON.stringify({
  root,
  build1: a,
  build2: { dispatchBranches: b.dispatchBranches, decoyBranches: b.decoyBranches, chainOrder: b.chainOrder },
  dispatchOrderDiffers: JSON.stringify(a.chainOrder) !== JSON.stringify(b.chainOrder),
  outputsDiffer: out1 !== out2,
}, null, 2));
