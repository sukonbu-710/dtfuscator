import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { obfuscateRequest, computeRawOutput } from "../../shared/obfuscate.js";
import { generateBootstrapLoader } from "../../shared/loader.js";

const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
let failures = 0;
function check(name, cond) {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}`);
  if (!cond) failures++;
}
const code = 'local t = {} for i = 1, 5 do t[i] = i * i end print(table.concat(t, ","))';
const dir = mkdtempSync(join(tmpdir(), "at-toggle-"));
function runLuau(src, name) {
  const p = join(dir, name + ".lua");
  writeFileSync(p, src);
  return execFileSync(LUAU, [p], { encoding: "utf8", timeout: 60000 });
}

for (const preset of ["maximum", "performance"]) {
  const on = obfuscateRequest({ code, preset, antiTamper: true });
  const off = obfuscateRequest({ code, preset, antiTamper: false }, { onlineKey: false });
  const dflt = obfuscateRequest({ code, preset });
  check(`${preset} ON flag`, on.antiTamper === true);
  check(`${preset} OFF flag`, off.antiTamper === false);
  check(`${preset} default ON`, dflt.antiTamper === true);
  check(`${preset} OFF much smaller`, Buffer.byteLength(off.output) < Buffer.byteLength(on.output) * 0.6);
  check(`${preset} OFF no loadstring`, !off.output.includes("loadstring"));
  check(`${preset} OFF executes`, runLuau(off.output, preset + "-off").trim() === "1,4,9,16,25");
}

const nl = obfuscateRequest({ code, preset: "maximum", target: "lua54", antiTamper: true });
check("lua54 antiTamper false", nl.antiTamper === false);

const pkgOff = computeRawOutput({ code, antiTamper: false }, { package: true, vmDeltaPad: 12345 });
check("loader package OFF flag", pkgOff.antiTamper === false);
const pkgCtx = computeRawOutput({ code, antiTamper: false, contextPlaceId: 123 }, { package: true, vmDeltaPad: 12345 });
check("loader package OFF + context", pkgCtx.antiTamper === false && pkgCtx.contextPlaceId === 123);

const boot = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
check("bootstrap SKATTEST branch (marker encoded)", !boot.includes("SKATTEST") && boot.length > 50000);
check("bootstrap no loadstring", !boot.includes("loadstring"));

process.env.SK_DATA_DIR = join(dir, "scripts");
const store = await import("../../shared/store.js");
const recOff = store.createLoaderScript({ ownerDiscordId: "1", name: "off", payload: "p", token: "t", preset: "maximum", antiTamper: false, keyless: true });
check("store OFF persisted", store.getScript(recOff.scriptId).antiTamper === false);
check("store OFF sanitized", store.sanitizeScript(store.getScript(recOff.scriptId)).antiTamper === false);
const recDflt = store.createLoaderScript({ ownerDiscordId: "1", name: "dflt", payload: "p", token: "t", preset: "maximum", keyless: true });
check("store default ON", store.getScript(recDflt.scriptId).antiTamper === true);
store.updateLoaderScript(recOff.scriptId, "1", { name: "off2" });
check("store meta update keeps OFF", store.getScript(recOff.scriptId).antiTamper === false);
store.updateLoaderScript(recOff.scriptId, "1", { antiTamper: true });
check("store update to ON", store.getScript(recOff.scriptId).antiTamper === true);

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
