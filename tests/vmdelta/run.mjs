import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LUAU = process.env.LUAU || "/tmp/luau";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-vmdelta-"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

const MOCK = fs.readFileSync(path.join(ROOT, "tests", "antitamper", "mockenv.lua"), "utf8");
const GSHIM = `
do
    local _origG = _G
    local _side = {}
    _G = setmetatable({}, {
        __index = function(_, k) local v = _side[k] if v ~= nil then return v end return _origG[k] end,
        __newindex = function(_, k, v) _side[k] = v end,
    })
end
`;
function runLuau(source, timeoutMs) {
  return new Promise((resolve) => {
    const file = path.join(TMP, `case-${Math.random().toString(36).slice(2)}.lua`);
    fs.writeFileSync(file, source);
    const child = spawn(LUAU, [file], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.on("error", (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err) }); });
  });
}

const { computeRawOutput, getGuardPackage } = await import(path.join(ROOT, "shared", "obfuscate.js"));
const { generateBootstrapLoader } = await import(path.join(ROOT, "shared", "loader.js"));
const { encryptForDelivery } = await import(path.join(ROOT, "shared", "wrap.js"));
const { newChaChaMaterial } = await import(path.join(ROOT, "shared", "chacha.js"));
const { encryptGuard, guardTicketLines } = await import(path.join(ROOT, "shared", "guard.js"));
const { payloadStamp } = await import(path.join(ROOT, "shared", "stamp.js"));
const { fnv1a32 } = await import(path.join(ROOT, "shared", "hash.js"));

const PAD = 0xDEADBEEF;
const CHAL = "ab".repeat(16);
const CODE = 'print("VMD_OK", 40 + 2)';

async function bootCase({ usePad, vmdValue }) {
  const { raw } = computeRawOutput({ code: CODE }, usePad ? { vmDeltaPad: PAD, package: true } : { package: true });
  const token = "VMDBOOTTOKEN1234";
  const body = raw + token;
  const material = newChaChaMaterial();
  const enc = encryptForDelivery(body, material, `dtfuscator-delivery-v2|${token}`, { rawBody: true });
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const genc = encryptGuard(getGuardPackage(), localShare, payloadStamp());
  const guardLines = guardTicketLines(genc);
  const vmdLine = vmdValue === null || vmdValue === undefined ? "" : `\n--SKVMD:${vmdValue >>> 0}`;
  const ticketText = `--SKTICKET:/x/vmd\n--SKKEY:${localShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCHAL:${CHAL}\n--SKSTAMP:${payloadStamp()}\n${guardLines.join("\n")}`;
  const payloadText = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${serverShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}${vmdLine}\n${enc.body}`;
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://bench.test" });
  const J = (s) => JSON.stringify(s);
  const lua = `${MOCK}
${GSHIM}
local _gateBody = ${J("--SKGATE:1700000000000." + "a".repeat(64))}
local _ticketBody = ${J(ticketText)}
local _payloadBody = ${J(payloadText)}
local _router = __AT_HOOKS.regC("httpget", function(self, url)
    local u = tostring(url)
    if u:find("/api/loader/gate", 1, true) then return _gateBody end
    if u:find("/api/loader/ticket", 1, true) then return _ticketBody end
    if u:find("/x/vmd", 1, true) then return _payloadBody end
    error("no route: " .. u)
end)
__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "HttpGet", _router)
script_key = "vmdscript1"
local _fnB, _errB = loadstring(${J(bootstrap)})
if _fnB and setfenv then setfenv(_fnB, getfenv()) end
if not _fnB then print("BOOTSTRAP_COMPILE_ERROR " .. tostring(_errB)) return end
local _ok, _err = pcall(_fnB)
print("BOOTSTRAP_OK=" .. tostring(_ok) .. " ERR=" .. tostring(_err))
`;
  return runLuau(lua, 120_000);
}

{
  const correct = (PAD ^ fnv1a32(CHAL)) >>> 0;
  const r1 = await bootCase({ usePad: true, vmdValue: null });
  check("1: pad payload, no SKVMD -> NOT run", !r1.stdout.includes("VMD_OK"), r1.stdout.slice(0, 400));
  const r2 = await bootCase({ usePad: true, vmdValue: correct });
  check("2: pad payload, correct SKVMD -> runs", r2.stdout.includes("VMD_OK"), r2.stdout.slice(0, 400));
  const r3 = await bootCase({ usePad: true, vmdValue: (correct ^ 0x40) >>> 0 });
  check("3: pad payload, tampered SKVMD -> NOT run", !r3.stdout.includes("VMD_OK"), r3.stdout.slice(0, 400));
  const r4 = await bootCase({ usePad: false, vmdValue: null });
  check("4: no-pad payload, no SKVMD -> runs (compat)", r4.stdout.includes("VMD_OK"), r4.stdout.slice(0, 400));
  const r5 = await bootCase({ usePad: false, vmdValue: 123456789 });
  check("5: no-pad payload, stray SKVMD -> still runs", r5.stdout.includes("VMD_OK"), r5.stdout.slice(0, 400));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
