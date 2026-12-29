import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const HOME = os.homedir();
const LUAU = process.env.LUAU || "/tmp/luau";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-loadbench-"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const info = (msg) => console.log(`INFO  ${msg}`);

function pickSource() {
  const duels = path.join(HOME, "workspace", "dtplasa-duels", "DT_PLASA_DUELS.lua");
  if (fs.existsSync(duels)) return duels;
  const corpus = path.join(HOME, "workspace", "obf-realworld-corpus");
  if (fs.existsSync(corpus)) {
    const files = fs.readdirSync(corpus).filter((f) => f.endsWith(".lua")).map((f) => path.join(corpus, f));
    files.sort((a, b) => fs.statSync(b).size - fs.statSync(a).size);
    if (files.length) return files[0];
  }
  return null;
}
const srcPath = pickSource();
if (!srcPath) {
  console.log("SKIP  loadbench: no payload source (dtplasa-duels / obf-realworld-corpus not found)");
  process.exit(0);
}
const src = fs.readFileSync(srcPath, "utf8");
info(`source: ${srcPath} (${Buffer.byteLength(src)} bytes)`);

const { computeRawOutput, obfuscateRaw, stripEngineWatermark, buildSource, getGuardPackage } = await import(path.join(ROOT, "shared", "obfuscate.js"));
const { resolveOptions } = await import(path.join(ROOT, "shared", "presets.js"));
const { generateBootstrapLoader } = await import(path.join(ROOT, "shared", "loader.js"));
const { encryptForDelivery } = await import(path.join(ROOT, "shared", "wrap.js"));
const { newChaChaMaterial } = await import(path.join(ROOT, "shared", "chacha.js"));
const { encryptGuard, guardTicketLines } = await import(path.join(ROOT, "shared", "guard.js"));
const { payloadStamp } = await import(path.join(ROOT, "shared", "stamp.js"));

const { raw } = computeRawOutput({ code: src }, { package: true });
const token = "LOADBENCHTOKEN16";
const body = raw + token;
const material = newChaChaMaterial();
const enc = encryptForDelivery(body, material, `dtfuscator-delivery-v2|${token}`, { rawBody: true });
const localShare = randomBytes(32);
const serverShare = Buffer.alloc(32);
for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
const guardPlain = getGuardPackage();
const genc = encryptGuard(guardPlain, localShare, payloadStamp());
const guardLines = guardTicketLines(genc);
const ticketText = `--SKTICKET:/x/loadbench\n--SKKEY:${localShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCHAL:${"ab".repeat(16)}\n--SKSTAMP:${payloadStamp()}\n${guardLines.join("\n")}`;
const payloadText = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${serverShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n${enc.body}`;
info(`payload text: ${Buffer.byteLength(raw)} bytes, cipher: ${enc.cipherLen}, guard plain: ${Buffer.byteLength(guardPlain)}`);

const { options } = resolveOptions({});
const diagPayload = stripEngineWatermark(obfuscateRaw(buildSource(src), { ...options, diag: true }));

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
function luaStr(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf, "utf8");
  let out = '"';
  for (const byte of b) {
    if (byte === 34) out += '\\"';
    else if (byte === 92) out += "\\\\";
    else if (byte >= 32 && byte < 127) out += String.fromCharCode(byte);
    else out += "\\" + String(byte).padStart(3, "0");
  }
  return out + '"';
}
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
function parseMarks(stdout) {
  const marks = {};
  const order = [];
  for (const line of stdout.split("\n")) {
    const m = line.match(/\[SKDIAG\] (\S+) ([0-9.]+) total ([0-9.]+)/);
    if (m) { marks[m[1]] = { delta: parseFloat(m[2]), total: parseFloat(m[3]) }; order.push(m[1]); }
  }
  return { marks, order };
}

{
  const lua = `${MOCK}
${GSHIM}
_G.__SK_TOKEN = "${token}"
local _t0 = os.clock()
local _fn, _err = loadstring(${luaStr(diagPayload)})
print("[LB] compile " .. string.format("%.3f", os.clock() - _t0) .. " " .. tostring(_err or ""))
if _fn then
  local _ok, _e = xpcall(_fn, function(m) return tostring(m) end)
  print("[LB] exec ok=" .. tostring(_ok) .. " time " .. string.format("%.3f", os.clock() - _t0))
  if not _ok then print("[LB] err: " .. tostring(_e):sub(1, 200)) end
end
print("[LB] heap_kb " .. string.format("%.1f", collectgarbage("count")))
`;
  const r = await runLuau(lua, 600_000);
  const { marks, order } = parseMarks(r.stdout);
  for (const name of order) info(`A ${name}: ${marks[name].delta.toFixed(3)}s (total ${marks[name].total.toFixed(3)}s)`);
  const need = ["wrap_b85", "wrap_decrypt", "wrap_inflate", "wrap_verify", "wrap_compile", "vm_kdecoded", "vm_main"];
  check("A: all payload stages reached", need.every((n) => marks[n]), `reached: ${order.join(",")}`);

  check("A: wrap_inflate within budget (<5s)", marks.wrap_inflate && marks.wrap_inflate.delta < 5, marks.wrap_inflate ? `${marks.wrap_inflate.delta.toFixed(3)}s` : "no mark");
  check("A: payload load total within budget (<30s)", marks.vm_main && marks.vm_main.total < 30, marks.vm_main ? `${marks.vm_main.total.toFixed(3)}s` : "no mark");
}

{
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://bench.test", diag: true });
  const gate = `--SKGATE:1700000000000.${"a".repeat(64)}`;
  const J = (s) => JSON.stringify(s);
  const lua = `${MOCK}
${GSHIM}
local _gateBody = ${J(gate)}
local _ticketBody = ${J(ticketText)}
local _payloadBody = ${J(payloadText)}
local _router = __AT_HOOKS.regC("httpget", function(self, url)
    local u = tostring(url)
    if u:find("/api/loader/gate", 1, true) then return _gateBody end
    if u:find("/api/loader/ticket", 1, true) then return _ticketBody end
    if u:find("/x/loadbench", 1, true) then return _payloadBody end
    error("no route: " .. u)
end)
__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "HttpGet", _router)
script_key = "loadbenchscript1"
local _t0 = os.clock()
local _fnB, _errB = loadstring(${J(bootstrap)})
if _fnB and setfenv then setfenv(_fnB, getfenv()) end
if not _fnB then print("[LB] bootstrap compile error: " .. tostring(_errB)) return end
local _ok, _err = pcall(_fnB)
print("[LB] bootstrap_run ok=" .. tostring(_ok) .. " err=" .. tostring(_err))
print("[LB] driver_total " .. string.format("%.3f", os.clock() - _t0))
`;
  const r = await runLuau(lua, 600_000);
  const { marks, order } = parseMarks(r.stdout);
  for (const name of order) info(`B ${name}: ${marks[name].delta.toFixed(3)}s (total ${marks[name].total.toFixed(3)}s)`);
  const need = ["gate", "ticket", "guard", "redeem", "b85", "aead", "lz"];
  check("B: all bootstrap stages reached", need.every((n) => marks[n]), `reached: ${order.join(",")}`);
  check("B: guard within budget (<10s)", marks.guard && marks.guard.delta < 10, marks.guard ? `${marks.guard.delta.toFixed(3)}s` : "no mark");
  check("B: aead within budget (<20s)", marks.aead && marks.aead.delta < 20, marks.aead ? `${marks.aead.delta.toFixed(3)}s` : "no mark");
  check("B: transport lz within budget (<5s)", marks.lz && marks.lz.delta < 5, marks.lz ? `${marks.lz.delta.toFixed(3)}s` : "no mark");
  const term = r.stdout.match(/\[LB\] bootstrap_run ok=(\w+) err=(.*)/);
  info(`B terminal: ${term ? `ok=${term[1]} err=${term[2].slice(0, 120)}` : "unknown"}`);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
