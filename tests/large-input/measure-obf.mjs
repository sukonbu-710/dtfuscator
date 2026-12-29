import { readFileSync, existsSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const { obfuscateRaw, stripEngineWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { wrapSource, wrapSourceOnline, encryptForDelivery } = await import(join(root, "shared", "wrap.js"));

function genLua(bytes) {
  const lines = [];
  let total = 0;
  let i = 0;
  while (total < bytes) {
    i++;
    const line = `local v${i} = ${i} * 31 + 7 -- generated filler line number ${i} with some text to pad`;
    lines.push(line);
    total += line.length + 1;
  }
  lines.push("print(v1)");
  return lines.join("\n");
}

import { genSource } from "./gen.mjs";
const cases = [
  ["s5_composite", readFileSync(join(root, "tests", "exec-compare", "samples", "s5_composite.lua"), "utf8")],
  ["gen~300KB (regular filler)", genLua(300 * 1024)],
  ["gen~1MB (regular filler)", genLua(1024 * 1024)],
  ["genSource 300KB (random strings)", genSource(300_000, 42)],
  ["genSource 1MB (random strings)", genSource(1_000_000, 42)],
];
const genFile = join(here, "generated.lua");
if (existsSync(genFile)) {
  cases.push(["generated.lua", readFileSync(genFile, "utf8")]);
}

console.log("name | input | payload | standalone(embedded) | standalone(online) | delivery");
for (const [name, src] of cases) {
  const opts = resolveOptions({}).options;
  const payload = stripEngineWatermark(obfuscateRaw(src, opts));
  const embedded = wrapSource(payload);
  const online = wrapSourceOnline(payload, { fileId: "measure000000000000000000", token: "measuretoken", baseUrl: "https://dtfuscator.com" }).text;
  const delivery = encryptForDelivery(payload).body;
  console.log(`${name} | ${Buffer.byteLength(src)} | ${payload.length} | ${embedded.length} | ${online.length} | ${delivery.length}`);
}
