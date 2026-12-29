import { createHash, randomBytes } from "node:crypto";
import {
  lex, parseWithErrors, scrubSurface,
  scrambleControlFlow, obfuscate as renameLocals, printChunkOneLine,
} from "./engine.js";

export function normalizeContextPlaceId(value) {
  if (value === undefined || value === null || value === "") return null;
  const n = typeof value === "number" ? value : Number(String(value).trim());
  if (!Number.isSafeInteger(n) || n <= 0) return undefined;
  return n;
}

export function contextPadBytes(placeId) {
  const id = Number(placeId) || 0;
  let state = ((id % 4294967296) ^ Math.floor(id / 4294967296) * 2654435761 ^ 0x9e3779b9) >>> 0;
  if (state === 0) state = 0x1234567;
  const out = [];
  for (let i = 0; i < 32; i++) {
    state ^= (state << 13) >>> 0; state >>>= 0;
    state ^= state >>> 17;
    state ^= (state << 5) >>> 0; state >>>= 0;
    out.push(state & 255);
  }
  return out;
}

export function newFingerprintId() {
  return randomBytes(16).toString("hex");
}

export function deliveryFingerprintId({ scriptId, keyId = null, version = 1, payloadStamp = "" }) {
  return createHash("sha256")
    .update(`dtfp-v1|${scriptId}|${keyId || "keyless"}|${version}|${payloadStamp || ""}`, "utf8")
    .digest("hex")
    .slice(0, 32);
}

export function fingerprintPad(id, generation = 0) {
  const h = createHash("sha256").update(`dtfp-pad-v1|${id}|${generation}`, "utf8").digest();
  let pad = h.readUInt32BE(0) >>> 0;
  if (pad === 0) pad = 1;
  return pad;
}

const FP_MASK = 0x5a;
function encodeFingerprintNumbers(id) {
  const bytes = Buffer.from(String(id), "hex");
  if (bytes.length !== 16) throw new Error("invalid fingerprint id");
  let check = 0;
  for (const b of bytes) check = (check * 31 + b) & 255;
  const plain = [0xd7, 0x4c, ...bytes, check, 0x2e, check ^ 0xa5, 0x71];
  return plain.map((b, i) => (b ^ FP_MASK ^ ((i * 37) & 255)) & 255);
}

export function extractFingerprintId(text) {
  if (typeof text !== "string") return null;

  const candidates = [];
  for (const m of text.matchAll(/FP:([0-9]+(?:,[0-9]+){21})/g)) candidates.push(m[1]);

  for (const m of text.matchAll(/\{\s*([0-9]+(?:\s*,\s*[0-9]+){21})\s*\}/g)) {
    candidates.push(m[1].replace(/\s+/g, ""));
  }
  for (const cand of candidates) {
    const nums = cand.split(",").map(Number);
    if (nums.length !== 22 || nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) continue;
    const plain = nums.map((n, i) => (n ^ FP_MASK ^ ((i * 37) & 255)) & 255);
    if (plain[0] !== 0xd7 || plain[1] !== 0x4c || plain[19] !== 0x2e || plain[21] !== 0x71) continue;
    const bytes = plain.slice(2, 18);
    let check = 0;
    for (const b of bytes) check = (check * 31 + b) & 255;
    if (check !== plain[18] || plain[20] !== (check ^ 0xa5)) continue;
    return Buffer.from(bytes).toString("hex");
  }
  return null;
}

function seedFromFingerprint(id) {
  const h = createHash("sha256").update(`dtfp-seed-v1|${id}`, "utf8").digest();
  return h.readUInt32BE(0) >>> 0;
}

const THEMES = [
  {
    module: "AssetCache",
    title: "Asset Cache",
    service: "ContentProvider",
    items: ["icon", "texture", "sound", "animation"],
    verb: "preload",
  },
  {
    module: "ThemeManager",
    title: "Theme Manager",
    service: "StarterGui",
    items: ["accent", "surface", "text", "border"],
    verb: "apply",
  },
  {
    module: "InputMapper",
    title: "Input Mapper",
    service: "UserInputService",
    items: ["jump", "sprint", "interact", "menu"],
    verb: "bind",
  },
  {
    module: "SaveSlots",
    title: "Save Slots",
    service: "DataStoreService",
    items: ["profile", "settings", "progress", "inventory"],
    verb: "load",
  },
];

export function buildDecoyPrelude({ fingerprintId, compact = false } = {}) {
  const id = fingerprintId || newFingerprintId();
  const seed = seedFromFingerprint(id);
  const theme = THEMES[seed % THEMES.length];
  const fakePlaceId = 100000000 + (seed % 800000000);
  const fakeJobHex = createHash("sha256").update(`dtfp-fakejob-v1|${id}`, "utf8").digest("hex").slice(0, 32);
  const fakeJobId = `${fakeJobHex.slice(0, 8)}-${fakeJobHex.slice(8, 12)}-${fakeJobHex.slice(12, 16)}-${fakeJobHex.slice(16, 20)}-${fakeJobHex.slice(20, 32)}`;
  const nums = encodeFingerprintNumbers(id).join(", ");
  const cacheName = createHash("sha256").update(`dtfp-cache-v1|${id}`, "utf8").digest("hex").slice(0, 16);
  const profileValues = [0, 1, 2, 3].map((i) => 12 + ((seed >>> (i * 5)) % 40));
  const lines = [
    `local ${theme.module} = {}`,
    `${theme.module}.Version = "2.${seed % 9}.${(seed >>> 4) % 9}"`,
    `${theme.module}.Config = {`,
    `    Enabled = true,`,
    `    Debug = false,`,
    `    CacheLimit = ${profileValues[0]},`,
    `    RetryCount = ${1 + (seed % 4)},`,
    `    Profiles = {`,
    `        Default = { Capacity = ${profileValues[0]}, Timeout = ${profileValues[1]} },`,
    `        Compact = { Capacity = ${profileValues[2]}, Timeout = ${profileValues[3]} },`,
    `        Extended = { Capacity = ${profileValues[0] * 2}, Timeout = ${profileValues[1] * 2} },`,
    `        Preview = { Capacity = ${Math.max(4, profileValues[2] - 4)}, Timeout = ${profileValues[3]} },`,
    `    },`,
    `}`,
    `local _observed = false`,
    `local _manifestData = { ${nums} }`,
    `local _manifest = setmetatable({}, {`,
    `    __index = function()`,
    `        _observed = true`,
    `        return "Default"`,
    `    end,`,
    `    __tostring = function()`,
    `        _observed = true`,
    `        return "${theme.module}Manifest"`,
    `    end,`,
    `    __iter = function()`,
    `        _observed = true`,
    `        local sent = false`,
    `        return function()`,
    `            if sent then return nil end`,
    `            sent = true`,
    `            return "profile", "Default"`,
    `        end`,
    `    end,`,
    `})`,
    `${theme.module}.Manifest = _manifest`,
    `local _cache = {}`,
    `local _listeners = {}`,
    `local function _service(name)`,
    `    if game == nil then return nil end`,
    `    local ok, value = pcall(function() return game:GetService(name) end)`,
    `    if ok then return value end`,
    `    return nil`,
    `end`,
    `local function _profile(name)`,
    `    local profiles = ${theme.module}.Config.Profiles`,
    `    return profiles[name] or profiles.Default`,
    `end`,
    `function ${theme.module}:SetProfile(name)`,
    `    self.ActiveProfile = _profile(name)`,
    `    self.ProfileName = name or "Default"`,
    `    return self.ActiveProfile`,
    `end`,
    `function ${theme.module}:On(eventName, callback)`,
    `    if type(callback) ~= "function" then return nil end`,
    `    _listeners[eventName] = _listeners[eventName] or {}`,
    `    table.insert(_listeners[eventName], callback)`,
    `    return callback`,
    `end`,
    `function ${theme.module}:Emit(eventName, value)`,
    `    local list = _listeners[eventName]`,
    `    if not list then return 0 end`,
    `    local delivered = 0`,
    `    for _, callback in ipairs(list) do`,
    `        local ok = pcall(callback, value)`,
    `        if ok then delivered = delivered + 1 end`,
    `    end`,
    `    return delivered`,
    `end`,
    `function ${theme.module}:Remember(key, value)`,
    `    if key == nil then return false end`,
    `    _cache[key] = value`,
    `    local limit = (self.ActiveProfile and self.ActiveProfile.Capacity) or self.Config.CacheLimit`,
    `    local count = 0`,
    `    for _ in pairs(_cache) do count = count + 1 end`,
    `    if count > limit then`,
    `        for oldKey in pairs(_cache) do`,
    `            if oldKey ~= key then _cache[oldKey] = nil break end`,
    `        end`,
    `    end`,
    `    return true`,
    `end`,
    `function ${theme.module}:Recall(key)`,
    `    return _cache[key]`,
    `end`,
    `function ${theme.module}:Prepare()`,
    `    self:SetProfile(self.ProfileName)`,
    `    self.Service = _service("${theme.service}")`,
    `    local prepared = {}`,
    ...theme.items.map((item, i) => `    prepared.${item} = { ready = true, priority = ${i + 1} }`),
    `    self.Prepared = prepared`,
    `    self:Emit("prepared", prepared)`,
    `    return prepared`,
    `end`,
    `function ${theme.module}:Start(...)`,
    `    print("1")`,
    `    local prepared = self:Prepare()`,
    `    return {`,
    `        title = "${theme.title}",`,
    `        action = "${theme.verb}",`,
    `        profile = self.ProfileName,`,
    `        prepared = prepared,`,
    `        arguments = select("#", ...),`,
    `    }`,
    `end`,
    `${theme.module}:SetProfile("Default")`,
  ];
  if (!compact) {
    lines.push(
      `local _generation = 0`,
      `pcall(function()`,
      `    local env = (type(getgenv) == "function" and getgenv()) or _G`,
      `    local readFile = readfile or (env and env.readfile)`,
      `    local writeFile = writefile or (env and env.writefile)`,
      `    local isFile = isfile or (env and env.isfile)`,
      `    local makeFolder = makefolder or (env and env.makefolder)`,
      `    if type(writeFile) ~= "function" then return end`,
      `    local folder = "DTFUSCATOR_CACHE"`,
      `    local path = folder .. "/${cacheName}.txt"`,
      `    if type(isFile) == "function" and type(readFile) == "function" and isFile(path) then`,
      `        local saved = tonumber(readFile(path))`,
      `        if saved and saved >= 0 and saved < 1000000 then _generation = math.floor(saved) end`,
      `    end`,
      `    if type(makeFolder) == "function" then pcall(makeFolder, folder) end`,
      `    writeFile(path, tostring((_generation + 1) % 1000000))`,
      `end)`,
      `local _profileNames = { "Default", "Compact", "Extended", "Preview" }`,
      `${theme.module}:SetProfile(_profileNames[_generation % 4 + 1])`,
      `${theme.module}.Config.CacheLimit = ${theme.module}.ActiveProfile.Capacity`,
    );
  }
  lines.push(
    `local function _isPreviewPlace()`,
    `    return game ~= nil and game.PlaceId == ${fakePlaceId} and game.JobId == "${fakeJobId}"`,
    `end`,

    `return { ${theme.module}, function() return _observed end, _isPreviewPlace, function(...) return ${theme.module}:Start(...) end }`,
  );
  const handle = randomLocalName();
  return {
    code: `local ${handle} = (function()\n${obfuscateDecoySource(lines.join("\n"))}\nend)()`,
    handle,
    moduleName: theme.module,
    fingerprintId: id,
    fakePlaceId,
    fakeJobId,
  };
}

function randomLocalName() {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  let name = "_";
  const bytes = randomBytes(3);
  for (const b of bytes) name += chars[b % chars.length];
  return name;
}

function numericStrings(ast) {
  const LOC = { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: 0, offset: 0 } };
  const decName = "_q7";
  const charName = "_q8";
  const rnd = () => randomBytes(1)[0];
  const odd = () => 1 + 2 * (rnd() % 128);
  const hdrMul = odd();
  let hdrInv = 1;
  while ((hdrMul * hdrInv) % 256 !== 1) hdrInv += 2;
  const hdrAdd = rnd();
  const cfA = odd(), cfB = rnd(), cfC = odd(), cfD = rnd(), cfE = odd(), cfF = rnd();
  const num = (n) => ({ type: "NumberLiteral", value: String(n), raw: String(n), loc: LOC });
  const id = (name) => ({ type: "Identifier", name, loc: LOC });
  const encode = (value) => {
    const bytes = Buffer.from(value, "utf8");
    const salt = rnd();
    const pp = (salt * cfA + cfB) % 256;
    const qq = (salt * cfC + cfD) % 256;
    let prev = (salt * cfE + cfF) % 256;
    const out = [(salt * hdrMul + hdrAdd) % 256];
    bytes.forEach((b, idx) => {
      const i = idx + 1;
      const enc = (b + pp * i * i + qq * i + prev) % 256;
      out.push(enc);
      prev = enc;
    });
    return out;
  };
  const walk = (node) => {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(walk);
    if (node.type === "StringLiteral") {
      return {
        type: "CallExpression",
        callee: id(decName),
        args: [{
          type: "TableConstructor",
          fields: encode(node.value).map((n) => ({ kind: "pos", value: num(n), loc: LOC })),
          loc: LOC,
        }],
        loc: LOC,
      };
    }
    for (const k of Object.keys(node)) {
      if (k === "loc") continue;
      node[k] = walk(node[k]);
    }
    return node;
  };
  ast.body = walk(ast.body);
  const esc = (t) => ({
    type: "StringLiteral", value: t,
    escaped: [...t].map((c) => "\\" + c.charCodeAt(0)).join(""), loc: LOC,
  });
  const bin = (operator, left, right) => ({ type: "BinaryExpression", operator, left, right, loc: LOC });
  const idx = (object, index) => ({ type: "IndexExpression", object, index, loc: LOC });
  const local = (name, value) => ({
    type: "LocalStatement", vars: [{ name }], values: [value], loc: LOC,
  });
  const assign = (target, value) => ({
    type: "AssignmentStatement", vars: [target], values: [value], loc: LOC,
  });

  const decoder = {
    type: "FunctionExpression",
    params: [{ type: "Param", name: "_c", loc: LOC }],
    body: [
      local("_s0", bin("%", bin("*", bin("-", idx(id("_c"), num(1)), num(hdrAdd)), num(hdrInv)), num(256))),
      local("_p", bin("%", bin("+", bin("*", id("_s0"), num(cfA)), num(cfB)), num(256))),
      local("_q", bin("%", bin("+", bin("*", id("_s0"), num(cfC)), num(cfD)), num(256))),
      local("_v", bin("%", bin("+", bin("*", id("_s0"), num(cfE)), num(cfF)), num(256))),
      local("_t", { type: "StringLiteral", value: "", loc: LOC }),
      {
        type: "ForNumericStatement",
        var: id("i"), start: num(2),
        end: { type: "UnaryExpression", operator: "#", argument: id("_c"), loc: LOC },
        body: [
          local("_j", bin("-", id("i"), num(1))),
          local("_e", idx(id("_c"), id("i"))),
          assign(id("_t"), bin("..", id("_t"),
            { type: "CallExpression", callee: id(charName), args: [
              bin("%", bin("-", id("_e"),
                bin("+", bin("+", bin("*", bin("*", id("_p"), id("_j")), id("_j")),
                  bin("*", id("_q"), id("_j"))), id("_v"))), num(256)),
            ], loc: LOC })),
          assign(id("_v"), id("_e")),
        ],
        loc: LOC,
      },
      { type: "ReturnStatement", values: [id("_t")], loc: LOC },
    ],
    loc: LOC,
  };
  ast.body.unshift(
    local(charName, idx(
      { type: "ParenExpression", expression: { type: "StringLiteral", value: "", loc: LOC }, loc: LOC },
      bin("..",
        { type: "ParenExpression", expression: esc("ch"), loc: LOC },
        { type: "ParenExpression", expression: esc("ar"), loc: LOC }))),
    local(decName, decoder),
  );
  return ast;
}

function obfuscateDecoySource(source) {
  const { tokens, errors: lexErrors } = lex(source);
  if (lexErrors.length > 0) throw new Error("decoy lex error");
  const parsed = parseWithErrors(tokens);
  if (parsed.errors.length > 0) throw new Error("decoy parse error");
  let ast = scrubSurface(parsed.ast, { inPlace: true });
  ast = numericStrings(ast);
  ast = scrambleControlFlow(ast, { enabled: true, inPlace: true });
  ast = renameLocals(ast, { renameLocals: true, preserveGlobals: true, inPlace: true });
  return printChunkOneLine(ast);
}

export function wrapWithDecoy(vmCode, { fingerprintId } = {}) {
  if (typeof vmCode !== "string" || !vmCode.startsWith("return (function(") || !vmCode.trimEnd().endsWith("end)(...)")) {
    return { code: vmCode, fingerprintId: fingerprintId || null, wrapped: false };
  }
  const decoy = buildDecoyPrelude({ fingerprintId });
  const body = vmCode.trimEnd().slice("return ".length, -"(...)".length);
  const mountName = randomLocalName();

  const code = [
    `return (function(...)`,
    decoy.code,
    `if ${decoy.handle}[3]() then`,
    `    return ${decoy.handle}[4](...)`,
    `end`,
    `if ${decoy.handle}[2]() then`,
    `    return ${decoy.handle}[4]()`,
    `end`,
    `local ${mountName} = ${body}`,
    `return ${mountName}(...)`,
    `end)(...)`,
  ].join("\n");
  return { code, fingerprintId: decoy.fingerprintId, wrapped: true };
}

export function transformPackageForDelivery(payload, { fingerprintId, pad = 0, contextBound = false } = {}) {
  if (typeof payload !== "string" || !payload.startsWith("SKPKG2\n")) {
    if (fingerprintId) {
      const nums = encodeFingerprintNumbers(fingerprintId).join(",");
      return `${payload}\n--FP:${nums}`;
    }
    return payload;
  }
  const lines = payload.split("\n");

  if (lines.length < 11) return payload;
  if (pad) {
    const key = lines[4].split(",").map((n) => Number(n) || 0);
    for (let i = 0; i < key.length; i++) {
      key[i] = (key[i] ^ (Math.floor(pad / 256 ** (i % 4)) % 256)) & 255;
    }
    lines[4] = key.join(",");
    lines[8] = "1";
  }
  if (/^\d+$/.test(lines[10] || "") && /^TOKEN:/.test(lines[11] || "")) {

    const code = Number(lines[10]);
    const unit = code % 10;
    const isFmt3 = unit === 2 || unit === 3;
    lines[10] = String(code - unit + (isFmt3 ? (contextBound ? 3 : 2) : (contextBound ? 1 : 0)));
  } else if (contextBound) {

    if (lines.length < 12 || !/^[01]$/.test(lines[11])) {
      lines.splice(11, 0, "1");
    } else {
      lines[11] = "1";
    }
  } else if (lines.length < 12) {
    lines.push("0");
  }
  if (fingerprintId) {
    lines.push(`FP:${encodeFingerprintNumbers(fingerprintId).join(",")}`);
  }
  return lines.join("\n");
}
