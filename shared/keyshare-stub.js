import { createHash, randomBytes } from "node:crypto";

import { aeadEncrypt, aeadLuaSource } from "./aead.js";
import { lzCompress, lzLuaSource, base85LuaSource, base85Encode, yieldLuaSource } from "./compress.js";
import {
  buildGenericInterpreter, lex, parseWithErrors, scrubSurface,
  encodeStrings, obfuscate as renameLocals, printChunkOneLine,
} from "./engine.js";
import { fnvLuaSource } from "./hash.js";
import { deriveShareKey, deriveSegmentShareKey, deriveSegmentedShareKey, endpointsList, pathSegment } from "./keyshare.js";
import { fnv1a32Hex } from "./hash.js";
import { bootstrapLogTagFor, normalizeBrand } from "./mode.js";
import { runRustEngine } from "./rust-engine.js";

export function scrubChunkSource(src) {
  const uncommented = src.split("\n")
    .filter((line) => !/^\s*--/.test(line)).join("\n");
  const { tokens, errors: lexErrors } = lex(uncommented);
  if (lexErrors.length > 0) throw new Error("chunk lex error");
  const parsed = parseWithErrors(tokens);
  if (parsed.errors.length > 0) throw new Error("chunk parse error");
  let ast = scrubSurface(parsed.ast, { inPlace: true, aliasGlobals: false });
  ast = encodeStrings(ast, { enabled: true, inPlace: true, skipOpaque: true });
  ast = renameLocals(ast, { renameLocals: true, preserveGlobals: true, inPlace: true });
  return printChunkOneLine(ast);
}

function randInt(n) {
  return randomBytes(4).readUInt32BE(0) % n;
}

export function shareGlobalName(id) {
  const digest = createHash("sha256").update(`share-global|${String(id || "")}`, "utf8").digest();
  let name = "_";
  for (let i = 0; i < 10; i++) name += "abcdefghijklmnopqrstuvwxyz"[digest[i] % 26];
  return name;
}

function randomIdent() {
  const chars = "abcdefghijklmnopqrstuvwxyz0123456789";
  let name = "_";
  for (let i = 0; i < 9; i++) name += chars[randInt(chars.length)];
  return name;
}

function shuffle(arr) {
  const a = [...arr];
  for (let i = a.length - 1; i > 0; i--) {
    const j = randInt(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

function splitConst(n) {
  const a = randInt(997);
  return `(${a} + ${n - a})`;
}
export function hiddenStringLua(str) {
  const bytes = Buffer.from(String(str), "utf8");
  const seed = 1 + randInt(251);
  const step = 17 + randInt(64) * 2 + 1;
  const shareA = [];
  const shareB = [];
  let chain = seed;
  for (let i = 0; i < bytes.length; i++) {
    const mask = (chain + (i + 1) * step) % 256;
    chain = (chain * 33 + bytes[i] + step) % 256;
    const a = randInt(256);
    shareA.push(a);
    shareB.push((bytes[i] ^ a ^ mask) % 256);
  }
  return `(function() local _a = {${shareA.join(",")}} local _b = {${shareB.join(",")}} ` +
    `local _o = {} local _c = ${splitConst(seed)} ` +
    `for _i = 1, #_a do local _v = _a[_i] ` +
    `local _m = (_c + _i * ${splitConst(step)}) % 256 ` +
    `local _x = _b[_i] local _r = 0 local _p = 1 ` +
    `for _k = 1, 8 do local _ba = _v % 2 local _bb = _x % 2 local _bm = _m % 2 ` +
    `if (_ba + _bb + _bm) % 2 == 1 then _r = _r + _p end ` +
    `_v = (_v - _ba) / 2 _x = (_x - _bb) / 2 _m = (_m - _bm) / 2 _p = _p * 2 end ` +
    `_o[_i] = string.char(_r) _c = (_c * 33 + _r + ${splitConst(step)}) % 256 end ` +
    `return table.concat(_o) end)()`;
}

export function hiddenCandidateLua(realUrls, { varName = "_cand", selName = "_sel" } = {}) {
  const reals = realUrls.map((url) => ({ url }));
  const mixed = shuffle(reals);
  const entries = mixed.map((e) => hiddenStringLua(e.url));
  const n = mixed.length;
  const selExprs = reals.map((r) => {
    const idx = mixed.indexOf(r) + 1;
    const a = randInt(1000);
    const b = ((idx - 1 - a) % n + n) % n + n * randInt(7);
    return `(${a} + ${b}) % ${n} + 1`;
  });
  return [
    `local ${varName} = {${entries.join(", ")}}`,
    `local ${selName} = {${selExprs.join(", ")}}`,
  ].join("\n");
}

export function resolveEndpoints({ brand, endpoints, baseUrl, kind } = {}) {
  const b = normalizeBrand(brand);
  if (Array.isArray(endpoints) && endpoints.length > 0) {
    const list = endpoints.map((e) => {
      let s = String(e || "").trim().replace(/\/+$/, "");
      if (s && !/^https?:\/\//i.test(s)) s = `https://${s}`;
      return s;
    }).filter(Boolean);
    const base = baseUrl ? String(baseUrl).trim().replace(/\/+$/, "") : "";
    if (base && !list.includes(base)) list.unshift(base);
    return [...new Set(list)];
  }
  return endpointsList(b, baseUrl || undefined, undefined, { kind });
}

export function resolveSeg({ kind, id, seg, master } = {}) {
  if (typeof seg === "string" && /^[a-f0-9]{16}$/.test(seg)) return seg;
  return pathSegment({ kind, id }, master);
}

export function deriveShareHex({ kind, id, secret, k2Hex, master } = {}) {
  if (typeof k2Hex === "string" && /^[a-f0-9]{64}$/i.test(k2Hex)) return k2Hex.toLowerCase();
  return deriveShareKey({ kind, id, secret }, master).toString("hex");
}

export const PERF_SEGMENTS = 4;

export function deriveSegmentedShareHex({ kind, id, secret, segCount = PERF_SEGMENTS, master } = {}) {
  return deriveSegmentedShareKey({ kind, id, secret, segCount }, master).toString("hex");
}

function fetchShareLua({ kind, id, secretLua, keyLua, endpoints, baseUrl, brand, seg, master, segCount = PERF_SEGMENTS }) {
  const eps = resolveEndpoints({ brand, endpoints, baseUrl, kind });
  const sg = resolveSeg({ kind, id, seg, master });
  const realUrls = eps.map((ep) => `${ep}/r/${sg}`);
  const n = Math.max(1, Math.min(16, segCount | 0));
  return `
${fnvLuaSource("_ksFnv")}
local _ksSegN = ${n}
local function _ksFetchAll()
    local _g = game
    if typeof(_g) ~= "Instance" then return nil end
    if _g.PlaceId == 0 then return nil end
    if type(_g.JobId) ~= "string" or _g.JobId == "" then return nil end
    local _lp = nil
    pcall(function() _lp = _g:GetService("Players").LocalPlayer end)
    if not _lp then return nil end
    local _studio = false
    pcall(function() _studio = _g:GetService("RunService"):IsStudio() end)
    if _studio then return nil end
    local _hw = ""
    local _okH, _hwid = pcall(function() return gethwid() end)
    if _okH and type(_hwid) == "string" and _hwid ~= "" then _hw = _hwid
    else _hw = tostring(_lp.UserId) end
    local _uid = ""
    local _uname = ""
    pcall(function()
        if _lp.UserId ~= nil then _uid = tostring(_lp.UserId) end
        if type(_lp.Name) == "string" then _uname = _lp.Name end
    end)
    local _jobId = _g.JobId
    local _placeId = tostring(_g.PlaceId)
    local function _enc(s)
        return (tostring(s):gsub("[^%w%-_%.~]", function(c)
            return ("").format("%%%02X", ("").byte(c))
        end))
    end
    local _q1 = ${hiddenStringLua("?m=c&kind=")}
    local _q2 = ${hiddenStringLua("&id=")}
    local _q3 = ${hiddenStringLua("?m=f&kind=")}
    local _q4 = ${hiddenStringLua("&token=")}
    local _q5 = ${hiddenStringLua("&hwid=")}
    local _q6 = ${hiddenStringLua("&uid=")}
    local _q7 = ${hiddenStringLua("&uname=")}
    local _q8 = ${hiddenStringLua("&jobId=")}
    local _q9 = ${hiddenStringLua("&placeId=")}
    local _q10 = ${hiddenStringLua("&chal=")}
    local _q11 = ${hiddenStringLua("&proof=")}
    local _q12 = ${hiddenStringLua("&key=")}
    local _q13 = ${hiddenStringLua("&s=")}
    local _q14 = ${hiddenStringLua("&n=")}
    local _q15 = ${hiddenStringLua("&prev=")}
    local _q16 = ${hiddenStringLua("&pn=")}
    local _p1 = ${hiddenStringLua("%-%-SKCHAL:(%d+)%.([%w%-_]+)%.([%w%-_]+)")}
    local _p2 = ${hiddenStringLua("%-%-SKSHARE:(%x+)")}
    local _p3 = ${hiddenStringLua("%-%-SKCHECK:(%x+)")}
    local _p4 = ${hiddenStringLua("%-%-SKNEXT:(%x+)")}
    local _kind = ${hiddenStringLua(kind)}
    local _id = ${hiddenStringLua(id)}
    local _token = ${secretLua}
    local _key = ${keyLua}
    ${hiddenCandidateLua(realUrls, { varName: "_ksCand", selName: "_ksSel" })}
    local function _try(_base, _si, _prev, _pn)
        local _ok1, _r1 = pcall(function()
            return _g:HttpGet(_base .. _q1 .. _enc(_kind) .. _q2 .. _enc(_id)
                .. _q13 .. _si .. _q14 .. _ksSegN)
        end)
        if not _ok1 or type(_r1) ~= "string" then return nil end
        local _exp, _nonce, _sig = _r1:match(_p1)
        if not _exp or not _nonce or not _sig then return nil end
        local _chal = _exp .. "." .. _nonce .. "." .. _sig
        local _proof = _ksFnv(_nonce .. "|" .. _hw .. "|" .. _uid .. "|" .. _jobId
            .. "|" .. _si .. "|" .. _ksSegN)
        local _u = _base .. _q3 .. _enc(_kind) .. _q2 .. _enc(_id)
            .. _q4 .. _enc(_token) .. _q5 .. _enc(_hw)
            .. _q6 .. _enc(_uid) .. _q7 .. _enc(_uname)
            .. _q8 .. _enc(_jobId) .. _q9 .. _enc(_placeId)
            .. _q10 .. _enc(_chal) .. _q11 .. _proof .. _q12 .. _enc(_key)
            .. _q13 .. _si .. _q14 .. _ksSegN .. _q15 .. _enc(_prev) .. _q16 .. _enc(_pn)
        local _ok2, _r2 = pcall(function() return _g:HttpGet(_u) end)
        if not _ok2 or type(_r2) ~= "string" then return nil end
        local _masked = _r2:match(_p2)
        local _check = _r2:match(_p3)
        if not _masked or #_masked ~= 64 or not _check or #_check ~= 16 then return nil end
        local _expect = _ksFnv(_masked .. "|" .. _id .. "|" .. _si .. "|" .. _ksSegN)
            .. _ksFnv(_ksSegN .. "|" .. _si .. "|" .. _id .. "|" .. _masked)
        if _expect ~= _check then return nil end
        local _next = _r2:match(_p4) or ""
        if _si + 1 < _ksSegN and #_next ~= 32 then return nil end
        local _x = tonumber(_ksFnv(_nonce .. "|" .. _hw .. "|" .. _uid .. "|" .. _jobId
            .. "|" .. _placeId .. "|" .. _si .. "|" .. _ksSegN), 16)
        local _parts = {}
        for _i = 1, 32 do
            _x = (1103515245 * _x + 12345) % 2147483648
            local _pad = math.floor(_x / 8388608) % 256
            local _b = tonumber(_masked:sub(_i * 2 - 1, _i * 2), 16)
            _parts[_i] = string.format("%02x", bit32.bxor(_b, _pad))
        end
        return table.concat(_parts), _next, _nonce
    end
    local _shares = {}
    local _prev = ""
    local _pn = ""
    for _si = 0, _ksSegN - 1 do
        local _hex, _next, _nonce = nil, nil, nil
        for _, _ci in ipairs(_ksSel) do
            _hex, _next, _nonce = _try(_ksCand[_ci], _si, _prev, _pn)
            if _hex then break end
        end
        if not _hex then return nil end
        _shares[_si + 1] = _hex
        _prev = _next
        _pn = _nonce
    end
    return _shares
end`;
}

function failPrintLua(brand) {
  const tag = bootstrapLogTagFor(brand);
  return `print(${hiddenStringLua(`${tag}connection failed`)})`;
}

function performancePreludeLua({ kind, id, secretLua, keyLua, endpoints, baseUrl, brand, seg, master }) {
  const shareName = shareGlobalName(id);
  return scrubChunkSource(`
${fetchShareLua({ kind, id, secretLua, keyLua, endpoints, baseUrl, brand, seg, master })}
local _ksShares = _ksFetchAll()
if not _ksShares then ${failPrintLua(brand)} return end
local _ksBytes = {}
for _i = 1, 32 do _ksBytes[_i] = 0 end
for _s = 1, #_ksShares do
    for _i = 1, 32 do
        _ksBytes[_i] = bit32.bxor(_ksBytes[_i],
            tonumber(_ksShares[_s]:sub(_i * 2 - 1, _i * 2), 16))
    end
end
_ksShares = nil
local _ksParts = {}
for _i = 1, 32 do _ksParts[_i] = string.format("%02x", _ksBytes[_i]) end
local _ksHex = table.concat(_ksParts)
_ksBytes = nil
_ksParts = nil
${shareName} = _ksHex
pcall(function() _G.${shareName} = _ksHex end)
pcall(function() if type(getgenv) == "function" then getgenv().${shareName} = _ksHex end end)
`);
}

export function buildOneoffPerformancePrelude({ fileId, token, endpoints, baseUrl, brand, seg, master } = {}) {
  return performancePreludeLua({
    kind: "oneoff-perf",
    id: fileId,
    secretLua: hiddenStringLua(token),
    keyLua: hiddenStringLua(""),
    endpoints, baseUrl, brand, seg, master,
  });
}

export function buildLoaderPerformancePrelude({ scriptId, shareId, endpoints, baseUrl, brand, seg, master } = {}) {
  void scriptId;
  return performancePreludeLua({
    kind: "loader-perf",
    id: shareId,
    secretLua: hiddenStringLua(""),
    keyLua: `(type(script_key) == "string" and script_key or "")`,
    endpoints, baseUrl, brand, seg, master,
  });
}

export function runPkgLua() {
  return `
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
    return _vmrun(_pkg)
end`;
}

const TOKEN_RARE = ["\u200b", "\u2060", "\u00ad", "\u180e", "\u034f", "\u061c"];
function tokenHostile(text) {
  let out = "";
  for (let i = 0; i < text.length; i += 4) {
    out += text.slice(i, i + 4);
    if (i + 4 < text.length) out += TOKEN_RARE[(i / 4) % TOKEN_RARE.length];
  }
  return out;
}

function embedCipherTable(cipher) {
  const text = tokenHostile(base85Encode(cipher));
  const forbidden = ["/r/", "/api/", "obfuscator.jp", "puratya", "luarmor.fun", "loadstring"];
  const chunks = [];
  let rest = text;
  while (rest.length > 0) {
    let cut = Math.min(4096, rest.length);
    let piece = rest.slice(0, cut);
    for (const f of forbidden) {
      const at = piece.indexOf(f);
      if (at >= 0) {
        cut = at + Math.ceil(f.length / 2);
        piece = rest.slice(0, cut);
      }
    }
    chunks.push(piece);
    rest = rest.slice(cut);
  }
  if (chunks.length === 0) chunks.push("");
  const esc = (t) => '"' + t.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  const indexed = shuffle(chunks.map((str, i) => ({ idx: i + 1, str: esc(str) })));
  const lines = ["{"];
  for (let i = 0; i < indexed.length; i += 4) {
    lines.push(indexed.slice(i, i + 4).map((e) => `[${e.idx}]=${e.str}`).join(",") + ",");
  }
  lines.push("}");
  return lines.join("\n");
}

export function buildOneoffMaximumStub({ packageText, fileId, token, endpoints, baseUrl, brand, seg, master, offline = false } = {}) {
  let pkg = String(packageText || "");
  if (/(^|\n)TOKEN:\s*$/.test(pkg)) pkg = pkg.replace(/TOKEN:\s*$/, `TOKEN:${token}`);
  else if (!/(^|\n)TOKEN:/.test(pkg)) pkg = `${pkg}\nTOKEN:${token}`;

  const plain = Buffer.from(pkg, "utf8");
  const comp = lzCompress(plain);
  const segCount = Math.max(4, Math.min(8, Math.ceil(comp.length / 65536)));
  const mode = offline ? "off" : "on";

  const BLOCK = 512;
  const totalBlocks = Math.max(1, Math.ceil(comp.length / BLOCK));
  const segChunks = Array.from({ length: segCount }, () => []);
  for (let b = 0; b < totalBlocks; b++) {
    segChunks[b % segCount].push(comp.subarray(b * BLOCK, Math.min(comp.length, (b + 1) * BLOCK)));
  }

  const k2s = [];
  for (let i = 0; i < segCount; i++) {
    k2s.push(offline
      ? randomBytes(32)
      : deriveSegmentShareKey(
        { kind: "oneoff-max", id: fileId, secret: token, segIndex: i, segCount }, master));
  }
  const combined = Buffer.alloc(32);
  for (const k2 of k2s) for (let j = 0; j < 32; j++) combined[j] ^= k2[j];
  const segments = [];
  for (let i = 0; i < segCount; i++) {
    const chunk = Buffer.concat(segChunks[i]);
    const k2 = k2s[i];
    const k1 = randomBytes(32);
    const key = Buffer.alloc(32);
    for (let j = 0; j < 32; j++) key[j] = k1[j] ^ k2[j] ^ combined[j];
    const nonce = randomBytes(12);
    const aad = Buffer.from(`dtfuscator-oneoff-v3|${fileId}|${i}|${segCount}|${mode}`, "utf8");
    const { cipher, tag } = aeadEncrypt(chunk, key, nonce, aad);
    const mask1 = randomBytes(32);
    const maskedK1 = Buffer.alloc(32);
    for (let j = 0; j < 32; j++) maskedK1[j] = k1[j] ^ mask1[j];
    let maskedK2 = null;
    let mask2 = null;
    if (offline) {
      mask2 = randomBytes(32);
      maskedK2 = Buffer.alloc(32);
      for (let j = 0; j < 32; j++) maskedK2[j] = k2[j] ^ mask2[j];
    }
    segments.push({
      cipher, tag, nonce, maskedK1, mask1, maskedK2, mask2,
      plainLen: chunk.length, hash: fnv1a32Hex(chunk),
    });
  }

  const interpreterSeed = (Date.now() ^ Math.floor(Math.random() * 4294967296)) >>> 0;
  const rustInterpreter = runRustEngine("buildGenericInterpreter", { options: interpreterSeed });
  const interpreterSrc = (typeof rustInterpreter === "string"
    ? rustInterpreter
    : buildGenericInterpreter(interpreterSeed)
  ).replace(/^return /, "");

  const ctNames = [];
  while (ctNames.length < segments.length) {
    const candidate = randomIdent();
    if (!ctNames.includes(candidate)) ctNames.push(candidate);
  }
  const segMeta = segments.map((sgm, i) => `{
    ct = ${ctNames[i]}, clen = ${sgm.cipher.length}, plen = ${sgm.plainLen},
    nonce = ${hiddenStringLua(sgm.nonce.toString("hex"))},
    tag = ${hiddenStringLua(sgm.tag.toString("hex"))},
    mk1 = ${hiddenStringLua(sgm.maskedK1.toString("hex"))},
    msk1 = ${hiddenStringLua(sgm.mask1.toString("hex"))},
    ${offline ? `mk2 = ${hiddenStringLua(sgm.maskedK2.toString("hex"))},
    msk2 = ${hiddenStringLua(sgm.mask2.toString("hex"))},` : ""}
    hash = ${hiddenStringLua(sgm.hash)} }`).join(",\n");
  const fetchPart = offline ? "" : fetchShareLua({
    kind: "oneoff-max",
    id: fileId,
    secretLua: hiddenStringLua(token),
    keyLua: hiddenStringLua(""),
    endpoints, baseUrl, brand, seg, master, segCount,
  });
  const sharesPart = offline
    ? `local _shares = {}
for _i = 1, #_segs do
    local _a = _unhex(_segs[_i].mk2)
    local _b = _unhex(_segs[_i].msk2)
    local _t = {}
    for _j = 1, 32 do
        _t[_j] = string.format("%02x", bit32.bxor(string.byte(_a, _j), string.byte(_b, _j)))
    end
    _shares[_i] = table.concat(_t)
end`
    : `local _shares = _ksFetchAll()
if not _shares then ${failPrintLua(brand)} return end`;
  const body = `
${fetchPart}
${fnvLuaSource("_segFnv")}
local function _unhex(_h)
    local _t = {}
    for _i = 1, #_h, 2 do _t[#_t + 1] = string.char(tonumber(_h:sub(_i, _i + 1), 16)) end
    return table.concat(_t)
end
local _segs = { ${segMeta} }
${sharesPart}
if #_shares ~= #_segs then return end
${yieldLuaSource("_yld")}
${base85LuaSource("_b85", "_yld")}
${lzLuaSource("_lz", "_yld")}
${aeadLuaSource("_ae", "_yld")}
local _aadBase = ${hiddenStringLua(`dtfuscator-oneoff-v3|${fileId}|`)}
local _aadMode = ${hiddenStringLua(`|${segCount}|${mode}`)}
local _comb = {}
for _j = 1, 32 do _comb[_j] = 0 end
for _i = 1, #_shares do
    local _sb = _unhex(_shares[_i])
    if #_sb ~= 32 then return end
    for _j = 1, 32 do _comb[_j] = bit32.bxor(_comb[_j], string.byte(_sb, _j)) end
end
local _compParts = {}
for _i = 1, #_segs do
    local _sg = _segs[_i]
    local _k2 = _unhex(_shares[_i])
    local _mk1 = _unhex(_sg.mk1)
    local _msk = _unhex(_sg.msk1)
    if #_k2 ~= 32 or #_mk1 ~= 32 or #_msk ~= 32 then return end
    local _kt = {}
    for _j = 1, 32 do
        _kt[_j] = string.char(bit32.bxor(
            string.byte(_mk1, _j), string.byte(_msk, _j), string.byte(_k2, _j), _comb[_j]))
    end
    local _key = table.concat(_kt)
    _kt = nil
    _k2 = nil
    local _ctText = table.concat(_sg.ct)
    _sg.ct = nil
    _ctText = _ctText:gsub("[^!-u]+", "")
    local _ct = _b85(_ctText, _sg.clen)
    _ctText = nil
    local _chunk = _aeOpen(_ct, _key, _unhex(_sg.nonce), _unhex(_sg.tag),
        _aadBase .. (_i - 1) .. _aadMode)
    _key = nil
    _ct = nil
    if not _chunk or #_chunk ~= _sg.plen then return end
    if _segFnv(_chunk) ~= _sg.hash then return end
    _compParts[_i] = _chunk
end
_shares = nil
_segs = nil
_comb = nil
local _blocks = {}
for _i = 1, #_compParts do
    local _chunk = _compParts[_i]
    local _pos = 1
    local _piece = 0
    while _pos <= #_chunk do
        _blocks[_i + _piece * ${segCount}] = _chunk:sub(_pos, _pos + 511)
        _pos = _pos + 512
        _piece = _piece + 1
    end
end
_compParts = nil
local _comp = table.concat(_blocks, "", 1, ${totalBlocks})
_blocks = nil
if #_comp ~= ${comp.length} then return end
local _pkgText = _lz(_comp, ${plain.length})
_comp = nil
if type(_pkgText) ~= "string" or #_pkgText ~= ${plain.length} then return end
if _segFnv(_pkgText) ~= ${hiddenStringLua(fnv1a32Hex(plain))} then return end
local _vmrun = ${interpreterSrc}
${runPkgLua()}
local _tok = ${hiddenStringLua(token)}
return _runPkg(_pkgText, _tok)
`;
  const ctDecls = segments.map((sgm, i) =>
    `${ctNames[i]} = ${embedCipherTable(sgm.cipher)}`).join("\n");
  return `${ctDecls}\nreturn (function()\n${scrubChunkSource(body)}\nend)()`;
}
