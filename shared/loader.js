import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { chachaLuaSource } from "./chacha.js";
import { buildGenericInterpreter } from "./engine.js";
import { aeadLuaSource } from "./aead.js";
import { lzLuaSource, base85LuaSource, yieldLuaSource } from "./compress.js";
import { IS_LUARMOR_MODE, SNIPPET_HEADER, BOOTSTRAP_LOG_TAG, normalizeBrand, bootstrapLogTagFor } from "./mode.js";
import { buildDecoyPrelude, newFingerprintId } from "./reversal.js";
import {
  buildLoaderPerformancePrelude, hiddenCandidateLua, hiddenStringLua,
  resolveEndpoints, scrubChunkSource,
} from "./keyshare-stub.js";
import { runRustEngine } from "./rust-engine.js";
import { addWatermark, stripWatermark } from "./watermark.js";

export const LOADER_HEADER = SNIPPET_HEADER;

export function loaderFileName(scriptId) {
  return createHash("sha256").update(`sk-v4-loader:${String(scriptId || "")}`, "utf8").digest("hex").slice(0, 32);
}

export function loaderFilePath(scriptId) {
  return `/files/v4/loaders/${loaderFileName(scriptId)}.lua`;
}

const loaderJsHere = dirname(fileURLToPath(import.meta.url));
const loaderPageTemplates = new Map();

export function renderLoaderPage(snippetUrl, brand) {
  const b = brand === undefined ? (IS_LUARMOR_MODE ? "luarmor" : "dt") : normalizeBrand(brand);
  if (!loaderPageTemplates.has(b)) {
    loaderPageTemplates.set(b, readFileSync(
      join(loaderJsHere, b === "luarmor" ? "loader-page.html" : "loader-page-dt.html"),
      "utf8"
    ));
  }
  const loaderPageTemplate = loaderPageTemplates.get(b);
  const esc = String(snippetUrl || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return loaderPageTemplate.replaceAll("{{LOADER_URL}}", esc);
}

function baseOf(baseUrl) {
  return String(baseUrl || "").replace(/\/+$/, "");
}

function snippetFallbackExpr({ baseUrl, scriptId, brand, endpoints }) {
  const isLuarmor = brand === undefined ? IS_LUARMOR_MODE : normalizeBrand(brand) === "luarmor";
  const eps = resolveEndpoints({
    brand: isLuarmor ? "luarmor" : "dt",
    endpoints,
    baseUrl: baseOf(baseUrl) || undefined,
  });
  const realUrls = eps.map((ep) => `${ep}${loaderFilePath(scriptId)}`);
  const marker = isLuarmor ? "bootstrapper for scripts" : "--[==[SK]==]";

  const cand = hiddenCandidateLua(realUrls, { varName: "_c", selName: "_s" }).replaceAll("\n", " ");
  return `(function() ${cand} local _m = ${hiddenStringLua(marker)} ` +
    `for _, _i in ipairs(_s) do ` +
    `local _ok, _r = pcall(function() return game:HttpGet(_c[_i]) end) ` +
    `if _ok and type(_r) == "string" and _r:find(_m, 1, true) then ` +
    `local _f = loadstring(_r) if _f then return _f() end end end end)()`;
}

function snippetHeaderHidden(brand) {
  const isLuarmor = brand === undefined ? IS_LUARMOR_MODE : normalizeBrand(brand) === "luarmor";

  return isLuarmor ? "-- Protected by Luarmor" : "-- Protected by DT // FUSCATOR";
}

export function generateLoaderCode({ baseUrl, scriptId, key, brand, endpoints }) {
  if ((brand === undefined ? IS_LUARMOR_MODE : normalizeBrand(brand) === "luarmor")) {
    return [
      `script_key="${key}";`,
      snippetFallbackExpr({ baseUrl, scriptId, brand, endpoints }),
    ].join("\n");
  }
  const lines = [
    snippetHeaderHidden(brand),
    "",
    `script_key = "${key}";`,
    snippetFallbackExpr({ baseUrl, scriptId, brand, endpoints }),
    "",
  ];
  return lines.join("\n");
}

export function generateKeylessLoaderCode({ baseUrl, scriptId, brand, endpoints }) {
  if ((brand === undefined ? IS_LUARMOR_MODE : normalizeBrand(brand) === "luarmor")) {
    return [
      `script_key="${scriptId}";`,
      snippetFallbackExpr({ baseUrl, scriptId, brand, endpoints }),
    ].join("\n");
  }
  const lines = [
    snippetHeaderHidden(brand),
    "",
    `script_key = "${scriptId}";`,
    snippetFallbackExpr({ baseUrl, scriptId, brand, endpoints }),
    "",
  ];
  return lines.join("\n");
}

export function bootstrapHeader(baseUrl, brand) {
  if (!(brand === undefined ? IS_LUARMOR_MODE : normalizeBrand(brand) === "luarmor")) return "--[==[SK]==]";
  void baseUrl;
  return [
    "--[[",
    "        Luarmor V4 bootstrapper for scripts. ",
    " this code fetches & decrypts protected Luarmor scripts at runtime.",
    "",
    "]]",
  ].join("\n");
}

export const BOOTSTRAP_HEADER = bootstrapHeader("");

const bootstrapPools = new Map();
const BOOTSTRAP_POOL_TARGET = 2;
export function generateBootstrapLoader(args = {}) {
  const { baseUrl, workerBaseUrl = "", attest = true, diag = false, wsTunnel = false, brand, endpoints } = args;
  if (diag) return generateBootstrapLoaderUncached(args);
  const eps = resolveEndpoints({ brand, endpoints, baseUrl: baseOf(baseUrl) || undefined });
  const cacheKey = [eps.join(","), workerBaseUrl, attest !== false, wsTunnel === true, brand || ""].join("|");
  let pool = bootstrapPools.get(cacheKey);
  if (!pool) {
    pool = { variants: [], refilling: false };
    bootstrapPools.set(cacheKey, pool);
  }
  const code = pool.variants.shift() || generateBootstrapLoaderUncached(args);
  scheduleBootstrapRefill(cacheKey, pool, args);
  return code;
}

function scheduleBootstrapRefill(cacheKey, pool, args) {
  if (pool.refilling || pool.variants.length >= BOOTSTRAP_POOL_TARGET) return;
  pool.refilling = true;
  const step = () => {
    try {
      if (pool.variants.length < BOOTSTRAP_POOL_TARGET) {
        pool.variants.push(generateBootstrapLoaderUncached(args));
      }
    } catch {   }
    if (pool.variants.length < BOOTSTRAP_POOL_TARGET) {
      setImmediate(step);
    } else {
      pool.refilling = false;
    }
  };
  setImmediate(step);
}

function generateBootstrapLoaderUncached({ baseUrl, workerBaseUrl = "", attest = true, diag = false, wsTunnel = false, brand, endpoints }) {
  const base = String(baseUrl || "").replace(/\/+$/, "");

  const eps = resolveEndpoints({ brand, endpoints, baseUrl: base || undefined });
  const candLua = hiddenCandidateLua(eps, { varName: "_cand", selName: "_selE" });
  const workerBase = String(workerBaseUrl || "").replace(/\/+$/, "");
  const W = hiddenStringLua(workerBase);
  const attestEnabled = attest !== false;

  const interpreterSeed = (Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0;
  const rustInterpreter = runRustEngine("buildGenericInterpreter", { options: interpreterSeed });
  const interpreterSrc = (typeof rustInterpreter === "string"
    ? rustInterpreter
    : buildGenericInterpreter(interpreterSeed)
  ).replace(/^return /, "");

  const diagEnabled = diag === true;
  const DG = (m) => (diagEnabled ? `_dg("${m}")\n` : "");
  const diagPrelude = diagEnabled
    ? [
        `local _dgT0 = os.clock()`,
        `local _dgLast = _dgT0`,
        `local function _dg(m) local _n = os.clock() print("[SKDIAG] " .. m .. " " .. string.format("%.3f", _n - _dgLast) .. " total " .. string.format("%.3f", _n - _dgT0)) _dgLast = _n end`,
      ].join("\n") + "\n"
    : "";
  const diagSampler = diagEnabled
    ? [
        `pcall(function()`,
        `    local _rsS = _g:GetService("RunService")`,
        `    local _hbS = _rsS and _rsS.Heartbeat`,
        `    if not _hbS or type(_hbS.Connect) ~= "function" then return end`,
        `    local _samples = {}`,
        `    local _accS = 0`,
        `    local _connS`,
        `    _connS = _hbS:Connect(function(_dtS)`,
        `        if type(_dtS) ~= "number" or _dtS <= 0 or _dtS >= 10 then return end`,
        `        _samples[#_samples + 1] = _dtS * 1000`,
        `        _accS = _accS + _dtS`,
        `        if _accS >= 15 then`,
        `            if _connS then pcall(function() _connS:Disconnect() end) end`,
        `            local _nS = #_samples`,
        `            if _nS > 0 then`,
        `                table.sort(_samples)`,
        `                local _sumS = 0`,
        `                for _iS = 1, _nS do _sumS = _sumS + _samples[_iS] end`,
        `                print("[SKDIAG] frames n=" .. _nS .. " min=" .. string.format("%.2f", _samples[1]) .. " avg=" .. string.format("%.2f", _sumS / _nS) .. " p95=" .. string.format("%.2f", _samples[math.max(1, math.floor(_nS * 0.95))]) .. " max=" .. string.format("%.2f", _samples[_nS]))`,
        `            end`,
        `        end`,
        `    end)`,
        `end)`,
      ].join("\n") + "\n"
    : "";
  const attestBlock = attestEnabled
    ? [
        `local _stamp = _r1:match("%-%-SKSTAMP:(%x+)")`,
        `if not _stamp then return end`,
        `local _at = { stamp = _stamp }`,
        `pcall(function() _G._mzq4x8kv2n = _at end)`,
        `pcall(function() if _gg then _gg()._mzq4x8kv2n = _at end end)`,
        `_mzq4x8kv2n = _at`,

        `if _r1:match("%-%-SKATTEST:0") then _at.done = true _at.mask = 0 else`,

        `local _gnonce = _r1:match("%-%-SKGNONCE:(%x+)")`,
        `local _gtag = _r1:match("%-%-SKGTAG:(%x+)")`,
        `local _gclen = tonumber(_r1:match("%-%-SKGCLEN:(%d+)"))`,
        `local _gplen = tonumber(_r1:match("%-%-SKGPLEN:(%d+)"))`,
        `if not _gnonce or not _gtag or not _gclen or not _gplen then return end`,
        `local _gparts = {}`,
        `for _gp in _r1:gmatch("%-%-SKGUARD:(%S+)") do _gparts[#_gparts + 1] = _gp end`,
        `if #_gparts == 0 then return end`,
        `local _gct = _b85(_tc(_gparts), _gclen)`,
        `_gparts = nil`,
        `local _gcomp = _aeOpen(_gct, _unhex(_tkey), _unhex(_gnonce), _unhex(_gtag), "dtfuscator-guard-v2|" .. _stamp)`,
        `if not _gcomp then return end`,
        `local _gsrc = _lz(_gcomp, _gplen)`,
        `_gcomp = nil`,
        `_gct = nil`,
        `if type(_gsrc) ~= "string" or #_gsrc ~= _gplen then return end`,
        `local _gpkg = _gsrc`,
        `_gsrc = nil`,

        `pcall(function() _at.canaryBad = _cnBad() end)`,
        `pcall(function() _G._pw7n3kd9xq = nil end)`,
        `pcall(function() if _gg then _gg()._pw7n3kd9xq = nil end end)`,
        `if not _runPkg(_gpkg) then return end`,
        `_gpkg = nil`,
        ...(diagEnabled ? [`_dg("guard")`] : []),
        `if not _at.done or _at.mask ~= 0 then return end`,
        `end`,
      ].join("\n")
    : `local _at = nil\nlocal _stamp = nil`;
  const attestQuery = attestEnabled ? ` .. "&at=" .. tostring(_at.mask) .. "&stamp=" .. _enc(_stamp) .. "&geo=" .. _enc(_at.geo or "") .. "&efp=" .. _enc(_at.efp or "")` : ``;

  const attestBlockInAttempt = attestBlock.replaceAll("return end", `return "fail" end`);

  const getBlock = wsTunnel
    ? [
        `local _hg = nil`,
        `pcall(function() _hg = _g.HttpGet end)`,
        `local _wsConn = nil`,
        `local _wsWait = nil`,
        `local _wsSeq = 0`,

        `local _wsDownUntil = 0`,
        `local function _getWs(u)`,
        `    if u:sub(1, #_b) ~= _b then return nil end`,
        `    if os.clock() < _wsDownUntil then return nil end`,
        `    local _path = u:sub(#_b + 1)`,
        `    local _okAll, _res = pcall(function()`,
        `        if not _wsConn then`,
        `            local _WS = WebSocket`,
        `            if type(_WS) ~= "table" and type(_WS) ~= "userdata" then return nil end`,
        `            local _url = nil`,
        `            if _b:sub(1, 8) == "https://" then _url = "wss://" .. _b:sub(9) .. "/ws-tunnel"`,
        `            elseif _b:sub(1, 7) == "http://" then _url = "ws://" .. _b:sub(8) .. "/ws-tunnel" end`,
        `            if not _url then return nil end`,
        `            local _sock = nil`,
        `            if type(_WS.connect) == "function" then local _okC, _s = pcall(_WS.connect, _url) if _okC then _sock = _s end end`,
        `            if not _sock and type(_WS.new) == "function" then local _okC, _s = pcall(_WS.new, _url) if _okC then _sock = _s end end`,
        `            if not _sock or (type(_sock) ~= "table" and type(_sock) ~= "userdata") then return nil end`,
        `            _wsConn = _sock`,
        `            pcall(function()`,
        `                _sock.OnMessage:Connect(function(_msg)`,
        `                    if type(_msg) ~= "string" or not _wsWait then return end`,
        `                    local _mid, _st, _mbody = _msg:match("^([^\\n]+)\\n([^\\n]+)\\n(.*)$")`,
        `                    if _mid == _wsWait.id then`,
        `                        _wsWait.done = true`,
        `                        if _st == "ok" then _wsWait.body = _mbody end`,
        `                    end`,
        `                end)`,
        `            end)`,
        `        end`,
        `        _wsSeq = _wsSeq + 1`,
        `        local _id = "q" .. tostring(_wsSeq)`,
        `        _wsWait = { id = _id, done = false, body = nil }`,
        `        local _okS = pcall(function() _wsConn:Send(_id .. "\\n" .. _path) end)`,
        `        if not _okS then _wsConn = nil _wsWait = nil _wsDownUntil = os.clock() + 30 return nil end`,
        `        local _waited = 0`,
        `        while not _wsWait.done and _waited < 12 do`,
        `            if type(task) == "table" and type(task.wait) == "function" then task.wait(0.1) else break end`,
        `            _waited = _waited + 0.1`,
        `        end`,
        `        local _body = _wsWait.body`,
        `        _wsWait = nil`,
        `        if _body == nil then _wsDownUntil = os.clock() + 30 end`,
        `        return _body`,
        `    end)`,
        `    if _okAll and type(_res) == "string" then return _res end`,
        `    _wsDownUntil = os.clock() + 30`,
        `    return nil`,
        `end`,
        `local function _get(u)`,
        `    local _okR, _r = pcall(function()`,
        `        if _hg then return _hg(_g, u) end`,
        `        return _g:HttpGet(u)`,
        `    end)`,
        `    if _okR and type(_r) == "string" then return _r end`,
        `    local _wr = _getWs(u)`,
        `    if type(_wr) == "string" then return _wr end`,
        `    if _okR then return _r end`,
        `    error(_r)`,
        `end`,
      ].join("\n")
    : [
        `local _hg = nil`,
        `pcall(function() _hg = _g.HttpGet end)`,
        `local function _get(u)`,
        `    if _hg then return _hg(_g, u) end`,
        `    return _g:HttpGet(u)`,
        `end`,
      ].join("\n");
  const decoy = buildDecoyPrelude({ fingerprintId: newFingerprintId(), compact: true });
  const bootstrap = `${bootstrapHeader(base, brand)}

${decoy.code}
if ${decoy.handle}[3]() then return ${decoy.handle}[4]() end
if ${decoy.handle}[2]() then return ${decoy.handle}[4]() end
${candLua}
local _eps = {}
for _ei = 1, #_selE do _eps[_ei] = _cand[_selE[_ei]] end
local _b = _eps[1]
local _w = ${W}
${diagPrelude}local _sc = ("").char
local _sb = ("").byte
-- （利用時点解決だと、その間に入ったコードに差し替えられ得る）。
local _tc = table.concat
local _bx = bit32 and bit32.bxor
local _band, _bls, _brs = bit32 and bit32.band, bit32 and bit32.lshift, bit32 and bit32.rshift
local _ssub, _sfmt, _sfind = ("").sub, ("").format, ("").find
local _tins, _tunp = table.insert, table.unpack
local _mfl = math.floor
local _gg = (type(getgenv) == "function") and getgenv or nil
-- 場所からの）消失は「環境が書き換えられた」積極的証拠だが弱い信号
local _cnKey, _cnTab, _cnField, _cnVal = nil, nil, nil, nil
local _cnInG, _cnInE = false, false
pcall(function()
    _cnKey = "_" .. tostring(math.random(100000000, 999999999))
    _cnField = "f" .. tostring(math.random(1000, 9999))
    _cnVal = math.random(100000, 999999)
    _cnTab = { [_cnField] = _cnVal }
    pcall(function() _G[_cnKey] = _cnTab end)
    _cnInG = rawget(_G, _cnKey) == _cnTab
    if _gg then
        pcall(function() _gg()[_cnKey] = _cnTab end)
        local _okE, _e = pcall(function() return _gg() end)
        if _okE and type(_e) == "table" then _cnInE = rawget(_e, _cnKey) == _cnTab end
    end
end)
local function _cnBad()
    if not _cnTab then return false end
    if not _cnInG and not _cnInE then return false end
    if _cnTab[_cnField] ~= _cnVal then return true end
    if _cnInG then
        local _okG, _vG = pcall(function() return rawget(_G, _cnKey) end)
        if not _okG or not rawequal(_vG, _cnTab) then return true end
    end
    if _cnInE and _gg then
        local _okE, _vE = pcall(function() return rawget(_gg(), _cnKey) end)
        if not _okE or not rawequal(_vE, _cnTab) then return true end
    end
    return false
end
if type(script_key) ~= "string" or script_key == "" then return end
local _g = game
if typeof(_g) ~= "Instance" then return end
if _g.PlaceId == 0 then return end
if type(_g.JobId) ~= "string" or _g.JobId == "" then return end
local _okS = pcall(function() return _g:GetService("HttpService") end)
if not _okS then return end
if _g:GetService("RunService"):IsStudio() then return end
local _pl = _g:GetService("Players")
local _lp = _pl and _pl.LocalPlayer
if not _lp then return end
${getBlock}
local function _fnv(s)
    local h = 2166136261
    for i = 1, #s do
        h = (_bx(h, _sb(s, i)) * 16777619) % 4294967296
    end
    local _hx = "0123456789abcdef"
    local _o = ""
    for _ = 1, 8 do
        local _d = h % 16
        _o = _hx:sub(_d + 1, _d + 1) .. _o
        h = (h - _d) / 16
    end
    return _o
end
local function _unhex(h)
    local _t = {}
    for _i = 1, #h, 2 do _t[#_t + 1] = _sc(tonumber(h:sub(_i, _i + 1), 16)) end
    return _tc(_t)
end
${yieldLuaSource("_yld")}
${chachaLuaSource("_cc", "_yld")}
${base85LuaSource("_b85", "_yld")}
${lzLuaSource("_lz", "_yld")}
${aeadLuaSource("_ae", "_yld")}
local _vmrun = ${interpreterSrc}
local function _runPkg(_text, _expectTok)
    if type(_text) ~= "string" then return false end
    local _lines = {}
    for _l in (_text .. "\\n"):gmatch("(.-)\\n") do _lines[#_lines + 1] = _l end
    if _lines[1] ~= "SKPKG2" or #_lines < 10 then return false end
    local _blobLine, _tokLine, _padFlag = 10, 11, tonumber(_lines[9])
    local _ctxFlag, _fmtFlag, _envFlag = tonumber(_lines[12]) or 0, 0, 0
    if _lines[12] ~= nil and _lines[12]:sub(1, 6) == "TOKEN:" then
      _tokLine = 12
      local _code = tonumber(_lines[11]) or 0
      _ctxFlag = (_code % 10 == 1 or _code % 10 == 3) and 1 or 0
      _fmtFlag = (_code == 22 or _code == 23 or _code == 32 or _code == 33) and 3 or (_code >= 20 and 2 or 0)
      _envFlag = _code >= 30 and 1 or 0
    end
    if #_lines < 11 then _blobLine, _tokLine, _padFlag = 9, 10, 1 end
    if _expectTok and _lines[_tokLine] ~= "TOKEN:" .. _expectTok then return false end
    local function _csv(_s)
        local _t = {}
        for _n in tostring(_s):gmatch("[^,]+") do _t[#_t + 1] = tonumber(_n) end
        return _t
    end
    local _cs, _ech = tostring(_lines[3]):match("^(%d+):?(%d*)$")
    local _pkg = { _lines[_blobLine], _csv(_lines[5]), _csv(_lines[6]), tonumber(_lines[2]),
        tonumber(_cs), _csv(_lines[7]), tonumber(_lines[4]), tonumber(_lines[8]), _padFlag,
        tonumber(_ech), _ctxFlag, _fmtFlag, _envFlag }
    _lines = nil
    _vmrun(_pkg)
    return true
end
local function _hookScan()
    local _di = (type(debug) == "table" or type(debug) == "function") and debug.info or nil
    if not _di then return false end
    -- _cc _b85 _lz _aeOpen はブートストラップ自身が定義する Lua 関数で、
    local _tg = { _sc, _sb, _tc, _bx, _band, _bls, _brs, _ssub, _sfmt, _sfind, _tins, _tunp, _mfl }
    if _hg then _tg[#_tg + 1] = _hg end
    for _, _f in ipairs(_tg) do
        if type(_f) == "function" then
            local _okI, _src = pcall(_di, _f, "s")
            if _okI and type(_src) == "string" and _src ~= "" and _src ~= "[C]" and _src ~= "C" then return true end
        end
    end
    return false
end
if _hookScan() then return end
local _hw = ""
local _okH, _hwid = pcall(function() return gethwid() end)
if _okH and type(_hwid) == "string" and _hwid ~= "" then
    _hw = _hwid
else
    _hw = tostring(_lp.UserId)
end
local _uid = ""
local _uname = ""
pcall(function()
    if _lp.UserId ~= nil then _uid = tostring(_lp.UserId) end
    if type(_lp.Name) == "string" then _uname = _lp.Name end
end)
local function _enc(s)
    return (tostring(s):gsub("[^%w%-_%.~]", function(c) return ("").format("%%%02X", _sb(c)) end))
end
local function _probeAlive()
    if _w == "" then return false end
    local _ts = tostring(os.time())
    local _okW, _rw = pcall(function() return _get(_w .. "/sk-probe?ts=" .. _ts) end)
    if not _okW or type(_rw) ~= "string" then return false end
    local _wts, _wsig = _rw:match("%-%-SKPROBE:(%d+)%.(%x+)")
    if not _wts or _wts ~= _ts or not _wsig then return false end
    local _okO, _ro = pcall(function() return _get(_b .. ${hiddenStringLua("/api/loader/probe?ts=")} .. _ts) end)
    if not _okO or type(_ro) ~= "string" then return false end
    local _ots, _osig = _ro:match("%-%-SKPROBE:(%d+)%.(%x+)")
    if not _ots or _ots ~= _ts or not _osig then return false end
    return _wsig == _osig
end
local function _attempt(_base, _gateUrl)
    local _okG, _rg = pcall(function() return _get(_gateUrl .. "?key=" .. _enc(script_key)) end)
    if not _okG or type(_rg) ~= "string" then return "gatefail" end
    local _gate = _rg:match(${hiddenStringLua("%-%-SKGATE:(%d+%.%x+)")})
    if not _gate then return "gatefail" end
${DG("gate")}    local _u = _base .. ${hiddenStringLua("/api/loader/ticket?v=2&key=")} .. _enc(script_key) .. ${hiddenStringLua("&hwid=")} .. _enc(_hw) .. ${hiddenStringLua("&uid=")} .. _enc(_uid) .. ${hiddenStringLua("&uname=")} .. _enc(_uname) .. ${hiddenStringLua("&jobId=")} .. _enc(_g.JobId) .. ${hiddenStringLua("&placeId=")} .. _enc(tostring(_g.PlaceId)) .. ${hiddenStringLua("&gate=")} .. _gate
    local _ok1, _r1 = pcall(function() return _get(_u) end)
    if not _ok1 or type(_r1) ~= "string" then return "fail" end
    if _r1:sub(1, 10) == ${hiddenStringLua("--SKERROR:")} then
        local _m = _r1:match(${hiddenStringLua("^--SKERROR:%s*(.-)%s*$")})
        return "error", _m
    end
    local _path = _r1:match("%-%-SKTICKET:(%S+)")
    if not _path then return "fail" end
${DG("ticket")}local _tkey = _r1:match("%-%-SKKEY:(%x+)")
local _tnonce = _r1:match("%-%-SKNONCE:(%x+)")
local _chal = _r1:match("%-%-SKCHAL:(%x+)")
if not _chal then return "fail" end
${attestBlockInAttempt}
local _proof = _fnv(_chal .. "|" .. _hw .. "|" .. _uid)
if _hookScan() then return "fail" end
local _ok2, _res = pcall(function() return _get(_base .. _path .. "?hwid=" .. _enc(_hw) .. ${hiddenStringLua("&uid=")} .. _enc(_uid) .. ${hiddenStringLua("&uname=")} .. _enc(_uname) .. ${hiddenStringLua("&jobId=")} .. _enc(_g.JobId) .. ${hiddenStringLua("&placeId=")} .. _enc(tostring(_g.PlaceId)) .. ${hiddenStringLua("&proof=")} .. _proof .. "&v=2"${attestQuery}) end)
if not _ok2 or type(_res) ~= "string" then return "fail" end
if _res:sub(1, 10) == ${hiddenStringLua("--SKERROR:")} then
    local _m = _res:match(${hiddenStringLua("^--SKERROR:%s*(.-)%s*$")})
    return "error", _m
end
${DG("redeem")}local _hdr = {}
local _body = _res
while true do
    local _nl = _body:find("\\n", 1, true)
    if not _nl then break end
    local _k, _val = _body:sub(1, _nl - 1):match("^%-%-SK([%u%d]+):(%S+)$")
    if not _k then break end
    _hdr[_k] = _val
    _body = _body:sub(_nl + 1)
end
local _tok = _hdr.TOKEN
if not _tok then return "fail" end
local _shareh = _hdr.SHARE
local _nonceh = _hdr.NONCE or _tnonce
if not _tkey or not _shareh or not _nonceh then return "fail" end
local _ct = _body:gsub("%s", "")
if _ct == "" then return "fail" end
_body = nil
local _lb = _unhex(_tkey)
local _sv = _unhex(_shareh)
if #_lb ~= 32 or #_sv ~= 32 then return "fail" end
local _dis = ((type(debug) == "table" or type(debug) == "function") and debug.info) and 0 or 165
local _kt = {}
for _i = 1, 32 do _kt[#_kt + 1] = _sc(_bx(_sb(_lb, _i), _sb(_sv, _i), _dis)) end
local _keybin = _tc(_kt)
_kt = nil
_lb = nil
_sv = nil
_shareh = nil
local _clen = tonumber(_hdr.CLEN or "")
local _plen = tonumber(_hdr.PLEN or "")
local _tagh = _hdr.TAG
-- 戻される前にここで捕捉する（スケジューリング自体は実行直前に行う）。
local _s2raw = _hdr.STAGE2
-- blob ラッパーが復号鍵を復元できるようにする。実行後は消す。
local _vmd = _hdr.VMD
if not _clen or not _plen or not _tagh then return "fail" end
_ct = _b85(_ct, _clen)
${DG("b85")}
-- 従来の FNV-1a 照合（鍵なし＝誰でも再計算可能）はこの経路では廃止した。
local _comp = _aeOpen(_ct, _keybin, _unhex(_nonceh), _unhex(_tagh), "dtfuscator-delivery-v2|" .. _tok)
_tagh = nil
if not _comp then return "fail" end
${DG("aead")}local _plain = _lz(_comp, _plen)
${DG("lz")}
_comp = nil
_keybin = nil
_nonceh = nil
_tkey = nil
_tnonce = nil
_ct = nil
_hdr = nil
_res = nil
_r1 = nil
local _tokKeep = _tok
_tok = nil
local _ph = _fnv(_plain)
if _fnv(_plain) ~= _ph then return "fail" end
_ph = nil
if _hookScan() then return "fail" end
-- サーバー側セッションの絶対寿命と揃えてある）。各報告は軽量プローブ
if _s2raw and _at and _stamp then
    local _s2id, _s2nonce = _s2raw:match("^(%x+):(%x+)$")
    if _s2id and _s2nonce then
        local _s2mask1 = _at.mask or 0
        local _s2stamp = _stamp
        local _s2base = _base
        local _s2hw = _hw
        -- bit32 が合流）も従来どおり。
        local _natSpotLibs = {
            { function() return string end, "byte" }, { function() return string end, "char" }, { function() return string end, "sub" }, { function() return string end, "format" }, { function() return string end, "find" },
            { function() return table end, "insert" }, { function() return table end, "concat" }, { function() return table end, "pack" }, { function() return table end, "create" }, { function() return table end, "freeze" },
            { function() return bit32 end, "band" }, { function() return bit32 end, "bxor" }, { function() return bit32 end, "lshift" },
            { function() return buffer end, "create" }, { function() return buffer end, "tostring" }, { function() return buffer end, "readu8" }, { function() return buffer end, "writeu8" },
            { function() return coroutine end, "create" }, { function() return coroutine end, "status" },
            { function() return task end, "spawn" }, { function() return task end, "defer" }, { function() return task end, "wait" }, { function() return task end, "cancel" },
            { function() return math end, "floor" }, { function() return math end, "sqrt" },
        }
        local function _natSpot(_beat)
            local _di = (type(debug) == "table" or type(debug) == "function") and debug.info or nil
            if not _di then return false end
            local _n = #_natSpotLibs
            local _off = 0
            if _beat >= 4 then _off = math.floor((_beat - 4) / 5) * 5 end
            local _bad = false
            for _k = 0, 4 do
                local _e = _natSpotLibs[((_off + _k) % _n) + 1]
                local _okL, _lib = pcall(_e[1])
                local _okF, _fn = false, nil
                if _okL and _lib ~= nil then
                    _okF, _fn = pcall(function() return _lib[_e[2]] end)
                end
                if _okF and type(_fn) == "function" then
                    local _okI, _src = pcall(_di, _fn, "s")
                    if _okI and type(_src) == "string" and _src ~= "" and _src ~= "[C]" and _src ~= "C" then _bad = true end
                elseif _okF and _fn == nil then
                    _bad = true
                end
            end
            return _bad
        end
        local function _echoSpot(_beat)
            local _name = "SkBeatProbe"
            local _which = (_beat - 1) % 3
            local _ok, _err
            if _which == 0 then
                _ok, _err = pcall(function() return _g:GetService(_name) end)
            elseif _which == 1 then
                _ok, _err = pcall(function() return _g[_name] end)
            else
                _ok, _err = pcall(function() return Enum.Material[_name] end)
            end
            if _ok then return true end
            return not (type(_err) == "string" and _err:find(_name, 1, true) ~= nil)
        end
        local function _light(_beat)
            local _m = 0
            local _codes = {}
            local _fam = nil
            if _beat and _beat >= 1 then _fam = ((_beat - 1) % 5) + 1 end
            local function _want(_n) return _fam == nil or _fam == _n end
            if _want(1) then
                local _okH, _h = pcall(_hookScan)
                if _okH and _h then _m = _m + 1 _codes[#_codes + 1] = "hook" end
            end
            if _want(2) then
                if type(version) ~= "function" then
                    _m = _m + 2
                    _codes[#_codes + 1] = "ver"
                else
                    local _okV, _v = pcall(version)
                    if _okV and (type(_v) ~= "string" or (not _v:match("^%d+%.%d+%.%d+$") and not _v:match("^%d+%.%d+%.%d+%.%d+$"))) then _m = _m + 2 _codes[#_codes + 1] = "ver" end
                end
                if type(tick) ~= "function" then
                    _m = _m + 4
                    _codes[#_codes + 1] = "tick"
                else
                    local _okT, _t = pcall(tick)
                    if _okT and type(_t) ~= "number" then _m = _m + 4 _codes[#_codes + 1] = "tick" end
                end
            end
            if _want(3) then
                if type(DateTime) ~= "table" or type(DateTime.fromUnixTimestamp) ~= "function" then _m = _m + 8 _codes[#_codes + 1] = "dt" end
                if typeof(_g) ~= "Instance" or not _lp or typeof(_lp) ~= "Instance" then _m = _m + 16 _codes[#_codes + 1] = "inst" end
            end
            if _want(4) then
                local _okN, _nat = pcall(_natSpot, _beat or 0)
                if _okN and _nat then _m = _m + 64 _codes[#_codes + 1] = "nat" end
            end
            if _want(5) then
                local _okE, _echo = pcall(_echoSpot, _beat or 0)
                if _okE and _echo then _m = _m + 128 _codes[#_codes + 1] = "echo" end
            end
            local _cnB = false
            pcall(function() _cnB = _cnBad() end)
            if _cnB then
                _codes[#_codes + 1] = "canary"
                if _m ~= 0 then _m = _m + 32 end
            end
            return _m, _tc(_codes, ",")
        end
        local function _chain0()
            local _M = 268435456
            local _v2 = (tonumber(_fnv(_s2stamp), 16) % _M + tonumber(_fnv(_s2nonce), 16) % _M + _s2mask1) % _M
            _v2 = (772109 * _v2 + 99839573) % _M
            _v2 = (943141 * _v2 + 53826001) % _M
            _v2 = (28527 * _v2 + 190023955) % _M
            _v2 = (542449 * _v2 + 158955153) % _M
            _v2 = (470721 * _v2 + 22251399) % _M
            _v2 = (505333 * _v2 + 73248309) % _M
            _v2 = (837995 * _v2 + 232349809) % _M
            _v2 = (636017 * _v2 + 93260283) % _M
            _v2 = (317931 * _v2 + 43492595) % _M
            _v2 = (512699 * _v2 + 47534657) % _M
            local _w2 = (tonumber(_fnv(_s2nonce), 16) + 7) % _M
            _w2 = (1000009 * _w2 + 228639731) % _M
            _w2 = (108657 * _w2 + 159828783) % _M
            return (_v2 + _w2) % _M
        end
        local function _step(_prev, _n)
            local _M = 268435456
            local _fnN = tonumber(_fnv(_s2nonce), 16) % _M
            local _v = (_prev + _fnN + _n) % _M
            _v = (772109 * _v + 99839573) % _M
            _v = (943141 * _v + 53826001) % _M
            local _w = (_fnN + 7 + _n) % _M
            _w = (1000009 * _w + 228639731) % _M
            return (_v + _w) % _M
        end
        local function _send(_beat, _chainNum)
            local _m, _codes = _light(_beat)
            local _chain = tostring(_chainNum)
            local _proof = _fnv(_s2id .. "|" .. _s2hw .. "|" .. _chain)
            local _u = _s2base .. ${hiddenStringLua("/api/loader/stage2?id=")} .. _s2id .. ${hiddenStringLua("&mask=")} .. _m .. ${hiddenStringLua("&chain=")} .. _chain .. ${hiddenStringLua("&hwid=")} .. _enc(_s2hw) .. ${hiddenStringLua("&proof=")} .. _proof
            if _beat >= 1 then _u = _u .. "&beat=" .. _beat end
            if _codes ~= "" then _u = _u .. "&codes=" .. _codes end
            _get(_u)
        end
        pcall(function()
            task.delay(6, function()
                pcall(function()
                    local _chain = _chain0()
                    _send(0, _chain)
                    local _beat = 0
                    local _prev = _chain
                    local function _tick()
                        pcall(function()
                            _beat = _beat + 1
                            if _beat > 240 then return end
                            _prev = _step(_prev, _beat)
                            _send(_beat, _prev)
                            task.delay(90, _tick)
                        end)
                    end
                    task.delay(90, _tick)
                end)
            end)
        end)
    end
end
if _vmd then
    pcall(function()
        local _d = tonumber(_vmd)
        local _s = tonumber(_fnv(_chal), 16)
        if _d and _s then
            local _pad = _bx(_d % 4294967296, _s % 4294967296)
            _G._pw7n3kd9xq = _pad
            if _gg then _gg()._pw7n3kd9xq = _pad end
        end
    end)
end
${diagSampler}local _runOk = _runPkg(_plain, _tokKeep)
_plain = nil
_tokKeep = nil
if not _runOk then return "fail" end
pcall(function() _G._pw7n3kd9xq = nil end)
pcall(function() if _gg then _gg()._pw7n3kd9xq = nil end end)
${DG("exec")}
    return "ok"
end
local _st, _em
if _probeAlive() then
    _st, _em = _attempt(_w, _w .. "/sk-gate")
end
if _st ~= "ok" then
    local _allGateFail = true
    for _ei = 1, #_eps do
        _b = _eps[_ei]
        _st, _em = _attempt(_b, _b .. ${hiddenStringLua("/api/loader/gate")})
        if _st == "ok" or _st == "error" then _allGateFail = false break end
        if _st ~= "gatefail" then _allGateFail = false end
    end
    if _st ~= "ok" and _allGateFail then
        _b = _eps[1]
        _st, _em = _attempt(_b, _b .. ${hiddenStringLua("/api/loader/gate")})
    end
end
if _st == "error" and _em and _em ~= "" then print("${brand === undefined ? BOOTSTRAP_LOG_TAG : bootstrapLogTagFor(brand)}" .. _em) end
`;

  const header = bootstrapHeader(base, brand);
  const body = bootstrap.startsWith(header)
    ? bootstrap.slice(header.length)
    : bootstrap;
  return header + "\n" + scrubChunkSource(body);
}

export function buildPerformanceLoader({ baseUrl, payload, brand, scriptId, keyShareId, endpoints, seg }) {
  const base = baseOf(baseUrl);
  const B = JSON.stringify(base);
  const gate = `
local _okGate = (function()
    if type(script_key) ~= "string" or script_key == "" then return false end
    local _g = game
    if typeof(_g) ~= "Instance" then return false end
    if _g.PlaceId == 0 then return false end
    if type(_g.JobId) ~= "string" or _g.JobId == "" then return false end
    if _g:GetService("RunService"):IsStudio() then return false end
    local _lp = _g:GetService("Players").LocalPlayer
    if not _lp then return false end
    local _hw = ""
    local _okH, _hwid = pcall(function() return gethwid() end)
    if _okH and type(_hwid) == "string" and _hwid ~= "" then _hw = _hwid
    else _hw = tostring(_lp.UserId) end
    local _uid = tostring(_lp.UserId or "")
    local _uname = type(_lp.Name) == "string" and _lp.Name or ""
    local function _enc(s)
        return (tostring(s):gsub("[^%w%-_%.~]", function(c)
            return ("").format("%%%02X", ("").byte(c))
        end))
    end
    local _b = ${B}
    local _ok1, _rg = pcall(function()
        return _g:HttpGet(_b .. ${hiddenStringLua("/api/loader/gate?key=")} .. _enc(script_key))
    end)
    if not _ok1 or type(_rg) ~= "string" then return false end
    local _gate = _rg:match(${hiddenStringLua("%-%-SKGATE:(%d+%.%x+)")})
    if not _gate then return false end
    local _u = _b .. ${hiddenStringLua("/api/loader/verify?key=")} .. _enc(script_key)
        .. ${hiddenStringLua("&hwid=")} .. _enc(_hw) .. ${hiddenStringLua("&uid=")} .. _enc(_uid)
        .. ${hiddenStringLua("&uname=")} .. _enc(_uname) .. ${hiddenStringLua("&jobId=")} .. _enc(_g.JobId)
        .. ${hiddenStringLua("&placeId=")} .. _enc(tostring(_g.PlaceId)) .. ${hiddenStringLua("&gate=")} .. _gate
    local _ok2, _rv = pcall(function() return _g:HttpGet(_u) end)
    if not _ok2 or type(_rv) ~= "string" then return false end
    if _rv:sub(1, 10) == ${hiddenStringLua("--SKERROR:")} then
        local _m = _rv:match(${hiddenStringLua("^--SKERROR:%s*(.-)%s*$")})
        if _m and _m ~= "" then print("${brand === undefined ? BOOTSTRAP_LOG_TAG : bootstrapLogTagFor(brand)}" .. _m) end
        return false
    end
    return _rv:find(${hiddenStringLua("%-%-SKOK")}, 1, false) ~= nil
end)()
if not _okGate then return end
`;
  const decoy = buildDecoyPrelude({ fingerprintId: newFingerprintId(), compact: true });
  let body = stripWatermark(String(payload || ""));
  const hasKeyShare = typeof keyShareId === "string" && /^[a-f0-9]{24}$/.test(keyShareId);

  if (!hasKeyShare && body.length <= 512 * 1024) {
    try {
      body = scrubChunkSource(body);
    } catch {   }
  }
  const prelude = hasKeyShare
    ? buildLoaderPerformancePrelude({
        scriptId,
        shareId: keyShareId,
        endpoints: resolveEndpoints({ brand, endpoints, baseUrl: base || undefined }),
        brand,
        seg,
      })
    : scrubChunkSource(gate);
  return addWatermark([
    bootstrapHeader(base, brand),
    decoy.code,
    `if ${decoy.handle}[3]() then return ${decoy.handle}[4]() end`,
    `if ${decoy.handle}[2]() then return ${decoy.handle}[4]() end`,
    prelude,
    body,
  ].join("\n"), brand);
}
