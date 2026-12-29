import { execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-measure-"));
const outPath = process.argv[2] || join(work, "measure.json");

const { obfuscateRaw, stripEngineWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { readFileSync } = await import("node:fs");
const MOCK = readFileSync(join(root, "tests", "exec-compare", "mock.lua"), "utf8").replace("\n__ROUTES__\n", "\n");
const { wrapSource, wrapSourceOnline } = await import(join(root, "shared", "wrap.js"));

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

const WATCH = ["SK_MARKER_PLAINTEXT_12345", "CoreGui", "HttpGet", "string.char", "string.byte", "loadstring", "GetService", "Instance", "Players"];
function countOccurrences(text) {
  const out = {};
  for (const w of WATCH) out[w] = text.split(w).length - 1;
  return out;
}
function extractStringLiterals(text) {
  const lits = [];
  const re = /"([^"\\\n]|\\.)*"|'([^'\\\n]|\\.)*'|\[\[[\s\S]*?\]\]/g;
  let m;
  while ((m = re.exec(text))) lits.push(m[0].slice(0, 80));
  return lits;
}

const prodOptions = resolveOptions({}).options;
const vmLayer = stripEngineWatermark(String(obfuscateRaw(SAMPLE, prodOptions)));
const vmLayer2 = stripEngineWatermark(String(obfuscateRaw(SAMPLE, prodOptions)));
const embedded = wrapSource(vmLayer);
const online = wrapSourceOnline(vmLayer, { fileId: "0".repeat(24), token: "<MASKED_SECRET_001>", baseUrl: "https://example.invalid" }).text;

function captureVmMetrics(name, payloadText) {
  const harness = [
    MOCK,
    'local _origLoad = loadstring or load',
    "__CAP = {}",
    "loadstring = function(s, n) __CAP[#__CAP + 1] = s return _origLoad(s, n) end",

    "local _chunk = function(...)",
    payloadText,
    "end",
    "pcall(_chunk)",
    "local _big, _bl = nil, -1",
    "for _i = 1, #__CAP do if #__CAP[_i] > _bl then _bl = #__CAP[_i] _big = __CAP[_i] end end",
    'if _big then',
    '  local function _cnt(p) local _c = 0 for _ in _big:gmatch(p) do _c = _c + 1 end return _c end',
    '  print("__VM_METRICS__ len=" .. _bl .. " funcs=" .. _cnt("function") .. " elseif=" .. _cnt("elseif") .. " whiletrue=" .. (_big:find("while true do", 1, true) and 1 or 0) .. " captures=" .. #__CAP)',
    "else print('__VM_METRICS__ none') end",
  ].join("\n");
  const p = join(work, name);
  writeFileSync(p, harness);
  try {
    const out = execFileSync(LUAU, [p], { timeout: 120000, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    const line = out.split("\n").find((l) => l.includes("__VM_METRICS__")) || "none";
    const m = { raw: line };
    for (const k of ["len", "funcs", "elseif", "whiletrue", "captures"]) {
      const mm = line.match(new RegExp(`${k}=(\\d+)`));
      m[k] = mm ? Number(mm[1]) : null;
    }
    return m;
  } catch (e) {
    return { raw: "ERROR " + String(e.stdout || "") + String(e.stderr || ""), error: true };
  }
}

function captureVmMetricsEnv(name, payloadText) {
  const driver = [
    MOCK,
    "__CAP = {}",
    "local _realLoad = loadstring",
    "local _env = setmetatable({}, { __index = getfenv(0) })",
    "_env._G = _env",
    "_env.loadstring = function(s, n) __CAP[#__CAP + 1] = s return _realLoad(s, n) end",
    "_env.load = _env.loadstring",
    `local _f = _realLoad(${JSON.stringify(payloadText)})`,
    "setfenv(_f, _env)",
    "pcall(_f)",
    "local _big, _bl = nil, -1",
    "for _i = 1, #__CAP do if #__CAP[_i] > _bl then _bl = #__CAP[_i] _big = __CAP[_i] end end",
    "if _big then",
    '  local function _cnt(p) local _c = 0 for _ in _big:gmatch(p) do _c = _c + 1 end return _c end',
    '  print("__VM_METRICS__ len=" .. _bl .. " funcs=" .. _cnt("function") .. " elseif=" .. _cnt("elseif") .. " whiletrue=" .. (_big:find("while true do", 1, true) and 1 or 0) .. " captures=" .. #__CAP)',
    "else print('__VM_METRICS__ none') end",
  ].join("\n");
  const p = join(work, name);
  writeFileSync(p, driver);
  try {
    const out = execFileSync(LUAU, [p], { timeout: 120000, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    const line = out.split("\n").find((l) => l.includes("__VM_METRICS__")) || "none";
    const m = { raw: line };
    for (const k of ["len", "funcs", "elseif", "whiletrue", "captures"]) {
      const mm = line.match(new RegExp(`${k}=(\\d+)`));
      m[k] = mm ? Number(mm[1]) : null;
    }
    return m;
  } catch (e) {
    return { raw: "ERROR " + String(e.stdout || "") + String(e.stderr || ""), error: true };
  }
}

function oldSchemeAttack() {
  const key = Array.from({ length: 16 }, (_, i) => (i * 37 + 11) % 256);
  const plain = Buffer.from('print("SK_MARKER_PLAINTEXT_12345")', "utf8");
  const LCG_A = 1664525, LCG_C = 1013904223;
  let state = (key[0] | (key[1] << 8) | (key[2] << 16) | (key[3] << 24)) >>> 0;
  const cipher = [];
  let prev = 0;
  for (let i = 0; i < plain.length; i++) {
    state = (Math.imul(state, LCG_A) + LCG_C) >>> 0;
    const ks = (state >>> 16) & 0xff;
    cipher.push((plain[i] + ks + key[(i + 5) % 16] + (i % 251) + prev) % 256);
    prev = plain[i];
  }

  const pTable = key.map((b) => (b * 3 + 11) % 256);
  const recoveredKey = pTable.map((v) => (((v - 11) % 256 + 256) % 256) * 171 % 256);
  let st2 = (recoveredKey[0] | (recoveredKey[1] << 8) | (recoveredKey[2] << 16) | (recoveredKey[3] << 24)) >>> 0;
  const out = [];
  let prev2 = 0;
  for (let i = 0; i < cipher.length; i++) {
    st2 = (Math.imul(st2, LCG_A) + LCG_C) >>> 0;
    const ks = (st2 >>> 16) & 0xff;
    const p = (((cipher[i] - ks - recoveredKey[(i + 5) % 16] - (i % 251) - prev2) % 256) + 256) % 256;
    out.push(p);
    prev2 = p;
  }
  const recovered = Buffer.from(out).toString("utf8");
  return { keyRecovered: JSON.stringify(recoveredKey) === JSON.stringify(key), plaintextRecovered: recovered === plain.toString("utf8") };
}

const result = {
  watchlist: WATCH,
  vmLayer: { bytes: Buffer.byteLength(vmLayer), counts: countOccurrences(vmLayer), literals: extractStringLiterals(vmLayer).length },
  embeddedTxt: { bytes: Buffer.byteLength(embedded), counts: countOccurrences(embedded), literals: extractStringLiterals(embedded).length },
  onlineTxt: { bytes: Buffer.byteLength(online), counts: countOccurrences(online), literals: extractStringLiterals(online).length },
  polymorphism: { twoOutputsDiffer: vmLayer !== vmLayer2 },
  vmCaptureFromVmLayer: captureVmMetrics("cap_layer.lua", vmLayer),
  vmCaptureFromEmbedded: captureVmMetrics("cap_embedded.lua", embedded),
  vmCaptureEnvHook: captureVmMetricsEnv("cap_env.lua", embedded),
  oldSchemeAttack: oldSchemeAttack(),
};
writeFileSync(outPath, JSON.stringify(result, null, 2));
console.log(JSON.stringify(result, null, 2));
