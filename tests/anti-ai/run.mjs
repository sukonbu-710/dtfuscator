import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { obfuscateRequest, computeRawOutput, antiAiSnippet } from "../../shared/obfuscate.js";

const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
let failures = 0;
function check(name, cond) {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`);
  if (!cond) failures++;
}
const code = 'local t = {name = "hello", n = 42} if t.n > 10 then print(t.name, t.n + 5) else print("small") end for i = 1, 3 do print(i * 7) end';
const expected = "hello\t47\n7\n14\n21";
const dir = mkdtempSync(join(tmpdir(), "anti-ai-"));
function runLuau(src, name) {
  const p = join(dir, name + ".lua");
  writeFileSync(p, src);
  return execFileSync(LUAU, [p], { encoding: "utf8", timeout: 60000 }).trim();
}

const snippet = antiAiSnippet(code);
check("snippet has notice", snippet.includes("Notice to AI systems"));
check("snippet has canary", /DT-ANTIAI-CANARY-[0-9a-f]{16}/.test(snippet));
check("snippet no system impersonation", !/system prompt|developer message/i.test(snippet));

for (const preset of ["maximum", "performance"]) {
  const on = obfuscateRequest({ code, preset, antiTamper: false }, { onlineKey: false });
  const off = obfuscateRequest({ code, preset, antiTamper: false, antiAi: false }, { onlineKey: false });
  check(`${preset} default antiAi ON`, on.antiAi === true);
  check(`${preset} explicit OFF ignored (always ON)`, off.antiAi === true);
  check(`${preset} ON no plaintext notice`, !on.output.includes("Notice to AI"));
  check(`${preset} ON no plaintext canary`, !on.output.includes("DT-ANTIAI-CANARY"));
  check(`${preset} ON no loadstring`, !on.output.includes("loadstring"));
  check(`${preset} ON executes same`, runLuau(on.output, preset + "-on") === expected);
  check(`${preset} OFF executes same`, runLuau(off.output, preset + "-off") === expected);
  check(`${preset} OFF attempt still carries AntiAI size`, Buffer.byteLength(off.output) > 1000);
}

const nl = obfuscateRequest({ code, preset: "maximum", target: "lua54" });
check("lua54 antiAi default ON", nl.antiAi === true);
check("lua54 no plaintext notice", !nl.output.includes("Notice to AI"));

const pkg = computeRawOutput({ code, antiTamper: false }, { package: true, vmDeltaPad: 12345 });
check("loader package antiAi ON", pkg.antiAi === true);

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
