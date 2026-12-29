import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { obfuscateRequest, computeRawOutput } from "../../shared/obfuscate.js";
import { buildPerformanceLoader, generateBootstrapLoader } from "../../shared/loader.js";
import { isDeliverablePayload, isVmPackage } from "../../shared/vm-package.js";

const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
let failures = 0;
function check(name, cond, detail = "") {
  console.log(`${cond ? "PASS" : "FAIL"} ${name}${detail ? " — " + detail : ""}`);
  if (!cond) failures++;
}
const code = 'print("PERF_MARKER")';
const dir = mkdtempSync(join(tmpdir(), "loader-preset-"));
function runLuau(src, name) {
  const p = join(dir, name + ".lua");
  writeFileSync(p, src);
  return execFileSync(LUAU, [p], { encoding: "utf8", timeout: 60000 });
}

const perf = computeRawOutput({ code, preset: "performance", antiTamper: false }, { package: true });
check("performance preset kept", perf.preset === "performance");
check("performance payload not VM package", !isVmPackage(perf.raw));
check("performance payload has keyShareId", /^[a-f0-9]{24}$/.test(perf.keyShareId || ""));
let perfNoShare = "";
try { perfNoShare = runLuau(perf.raw, "perf-raw"); } catch { perfNoShare = ""; }
check("performance payload locked without key share", !perfNoShare.includes("PERF_MARKER"));

const max = computeRawOutput({ code, preset: "maximum", antiTamper: false }, { package: true });
check("maximum preset kept", max.preset === "maximum");
check("maximum payload is VM package", isVmPackage(max.raw));

const ctx = computeRawOutput({ code, preset: "performance", antiTamper: false, contextPlaceId: 123 }, { package: true });
check("context forces maximum", ctx.preset === "maximum" && isVmPackage(ctx.raw));

const payload = obfuscateRequest({ code, preset: "performance", antiTamper: false }, { onlineKey: false }).output;
const d1 = buildPerformanceLoader({ baseUrl: "https://example.invalid", payload });
const d2 = buildPerformanceLoader({ baseUrl: "https://example.invalid", payload });
check("performance delivery varies", d1 !== d2);
check("performance delivery no loadstring", !d1.includes("loadstring"));
check("performance gate endpoint encoded", !d1.includes("/api/loader/verify") && !d1.includes("GetService"));

function harness(verifyBody) {
  return `
typeof = function(v) if v == game then return "Instance" end return type(v) end
script_key = "TESTKEY"
local services = {
  RunService = { IsStudio = function(self) return false end },
  Players = { LocalPlayer = { UserId = 42, Name = "tester" } },
}
game = {
  PlaceId = 12345,
  JobId = "job-1",
  GetService = function(self, name) return services[name] end,
  HttpGet = function(self, url)
    if url:find("/api/loader/gate", 1, true) then return "--SKGATE:123.abcdef" end
    if url:find("/api/loader/verify", 1, true) then return ${JSON.stringify(verifyBody)} end
    return ""
  end,
}
gethwid = function() return "hwid-1" end
` + d1;
}
check("gate pass runs payload", runLuau(harness("--SKOK"), "gate-pass").includes("PERF_MARKER"));
const denied = runLuau(harness("--SKERROR: invalid key"), "gate-deny");
check("gate deny blocks payload", !denied.includes("PERF_MARKER") && denied.includes("invalid key"));

const b1 = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
const b2 = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
check("bootstrap deliveries differ", b1 !== b2);
check("bootstrap no loadstring", !b1.includes("loadstring") && !b2.includes("loadstring"));

check("performance payload-only deliverable",
  isDeliverablePayload({ preset: "performance", payload: "print(1)", source: null, payloadOnly: true, storeSource: false }));
check("performance storeSource deliverable",
  isDeliverablePayload({ preset: "performance", payload: "print(1)", source: code, payloadOnly: false, storeSource: true }));
check("performance legacy shape rejected",
  !isDeliverablePayload({ preset: "performance", payload: "print(1)", source: null, payloadOnly: false, storeSource: false }));
check("maximum non-package rejected",
  !isDeliverablePayload({ preset: "maximum", payload: "print(1)", source: null, payloadOnly: true, storeSource: false }));
check("maximum VM package deliverable",
  isDeliverablePayload({ preset: "maximum", payload: "SKPKG2\nrest", source: null, payloadOnly: false, storeSource: false }));
check("empty payload rejected",
  !isDeliverablePayload({ preset: "performance", payload: "", source: code, payloadOnly: false, storeSource: true }));

process.env.SK_DATA_DIR = join(dir, "scripts");
const store = await import("../../shared/store.js");
const rec = store.createLoaderScript({ ownerDiscordId: "1", name: "x", payload: "old", token: "t", preset: "performance", antiTamper: true, keyless: true });
const refreshed = store.refreshScriptPayload(rec.scriptId, { payload: "new", token: "t2", payloadStamp: "s", payloadPad: null, preset: "maximum", antiTamper: false });
check("refresh updates preset", refreshed.ok && refreshed.record.preset === "maximum" && refreshed.record.antiTamper === false);
check("refresh drops source", refreshed.record.source === null && refreshed.record.payloadOnly === true);

const perfStored = store.createLoaderScript({
  ownerDiscordId: "1", name: "perf-stored", source: code, storeSource: true,
  payload: "print(1)", token: "t", preset: "performance", antiTamper: true, keyless: true,
});
check("performance storeSource record shape",
  perfStored.source === code && perfStored.storeSource === true && perfStored.payloadOnly === false);
check("performance storeSource record deliverable", isDeliverablePayload(perfStored));
const perfRefreshed = store.refreshScriptPayload(perfStored.scriptId, {
  payload: "print(2)", token: "t2", payloadStamp: "s2", payloadPad: null,
  preset: "performance", antiTamper: true, keepSource: true,
});
check("performance storeSource refresh shape",
  perfRefreshed.ok && perfRefreshed.record.source === code &&
  perfRefreshed.record.storeSource === true && perfRefreshed.record.payloadOnly === false);
check("performance storeSource refreshed deliverable",
  perfRefreshed.ok && isDeliverablePayload(perfRefreshed.record));

console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
