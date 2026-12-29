import { writeFileSync } from "node:fs";

function rng(seed) { let s = seed >>> 0; return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; }; }
const WORDS = ["alpha","bravo","charlie","delta","echo","foxtrot","golf","hotel","india","juliet","kilo","lima","mike","november","oscar","papa","quest","romeo","sierra","tango"];
function word(r) { return WORDS[Math.floor(r() * WORDS.length)]; }
function longStr(r, n) { let s = ""; while (s.length < n) s += word(r) + "_" + Math.floor(r() * 1000) + " "; return s.slice(0, n); }

export function genSource(targetBytes, seed = 42) {
  const r = rng(seed);
  const parts = [];
  parts.push("local acc = 7\nlocal cnt = 0\nlocal function mix(a, b) return (a * 31 + b) % 1000000007 end\n");
  let bytes = parts[0].length;
  let blk = 0;
  while (bytes < targetBytes) {
    blk++;
    const b = [];
    const v = (n) => `v${blk}_${n}`;
    b.push(`do -- block ${blk}`);

    const nStr = 3 + Math.floor(r() * 4);
    for (let i = 0; i < nStr; i++) {
      b.push(`  local ${v("s" + i)} = "${longStr(r, 20 + Math.floor(r() * 120))}"`);
    }
    b.push(`  local ${v("t")} = { ${Array.from({ length: 5 + Math.floor(r() * 6) }, () => Math.floor(r() * 500)).join(", ")} }`);
    b.push(`  local ${v("sum")} = #${v("s0")} + #${v("s1")}`);
    b.push(`  for i = 1, #${v("t")} do ${v("sum")} = mix(${v("sum")}, ${v("t")}[i] * i) end`);

    b.push(`  local ${v("f")} = function(x) return mix(x, ${v("sum")}) end`);
    b.push(`  local ${v("r")} = ${v("f")}(${Math.floor(r() * 97)}) + ${v("f")}(${v("sum")} % 89)`);

    const lim = 2 + Math.floor(r() * 3);
    b.push(`  for i = 1, ${lim} do for j = 1, ${lim} do ${v("r")} = mix(${v("r")}, i * j + #${v("s2")}) end end`);

    b.push(`  local ${v("u")} = string.upper(string.sub(${v("s0")}, 1, 6)) .. string.len(${v("s1")})`);
    b.push(`  ${v("r")} = mix(${v("r")}, #${v("u")})`);

    b.push(`  if ${v("r")} % 3 == 0 then ${v("r")} = ${v("r")} + 11 elseif ${v("r")} % 3 == 1 then ${v("r")} = ${v("r")} + 7 else ${v("r")} = ${v("r")} + 3 end`);

    if (blk % 5 === 0) {
      b.push(`  local ${v("o")} = setmetatable({ n = ${v("r")} }, { __index = { get = function(self) return self.n end } })`);
      b.push(`  ${v("r")} = mix(${v("r")}, ${v("o")}:get())`);
    }

    if (blk % 3 === 0) {
      b.push(`  local ${v("w")} = 0 while ${v("w")} < 4 do ${v("w")} = ${v("w")} + 1 ${v("r")} = mix(${v("r")}, ${v("w")}) end`);
    }
    if (blk % 4 === 0) {
      b.push(`  local ${v("q")} = 0 repeat ${v("q")} = ${v("q")} + 1 ${v("r")} = mix(${v("r")}, ${v("q")} * 3) until ${v("q")} >= 3`);
    }
    b.push(`  acc = mix(acc, ${v("r")})`);
    b.push(`  cnt = cnt + 1`);
    b.push("end");
    const chunk = b.join("\n") + "\n";
    parts.push(chunk);
    bytes += chunk.length;
  }
  parts.push('print("BLOCKS", cnt)\nprint("DIGEST", acc)\nprint("TAIL", mix(acc, cnt))\n');
  return parts.join("");
}

if (process.argv[1] && process.argv[1].endsWith("gen.mjs")) {
  const target = Number(process.argv[2] || 300000);
  const out = process.argv[3] || `/tmp/skbig/big_${target}.lua`;
  const src = genSource(target, Number(process.argv[4] || 42));
  writeFileSync(out, src);
  console.log(out, Buffer.byteLength(src, "utf8"));
}
