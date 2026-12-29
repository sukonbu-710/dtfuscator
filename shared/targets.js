export const TARGET_LUAU = "luau";
export const TARGET_LUA54 = "lua54";
export const TARGET_LUA51 = "lua51";
export const TARGET_LUAJIT = "luajit";
export const TARGET_FXLUA = "fxlua";

export const TARGETS = {
luau: {
id: "luau",
label: "Luau (Roblox)",
description: "Default. Includes AntiTamper and the loader/key system",
},
lua54: {
id: "lua54",
label: "Lua 5.4",
description: "Standalone file output (no AntiTamper, no loader)",
},
lua51: {
id: "lua51",
label: "Lua 5.1",
description: "Standalone file output (no AntiTamper, no loader)",
},
luajit: {
id: "luajit",
label: "LuaJIT",
description: "Standalone file output (no AntiTamper, no loader)",
},
fxlua: {
id: "fxlua",
label: "FiveM (FxLua / Lua 5.3 系)",
description: "Standalone file output (no AntiTamper, no loader)",
},
};

export const TARGET_IDS = Object.keys(TARGETS);

export function normalizeTarget(value) {
if (typeof value === "string" && Object.prototype.hasOwnProperty.call(TARGETS, value)) {
return value;
}
return TARGET_LUAU;
}

export function isLuauTarget(target) {
return normalizeTarget(target) === TARGET_LUAU;
}

const TYPE_NODE_KINDS = new Set([
"IdentifierType", "NilType", "UnionType", "IntersectionType",
"TableType", "TablePropType", "TableIndexerType", "FunctionType",
"TypeofType", "SingletonType", "ParenType", "TypePack",
"VariadicTypePack", "GenericTypePack", "GenericTypeListWithDefaults",
"ReturnType",
]);

const LUAU_ONLY_NODES = {
TypeStatement: "type alias (type)",
ExportTypeStatement: "type alias (export type)",
TypeFunctionStatement: "type function (type function)",
ExportTypeFunctionStatement: "type function (export type function)",
TypeAssertion: "type assertion (::)",
StringInterpolation: "string interpolation (`...{...}`)",
IfElseExpression: "if expression",
};

const BITWISE_BINOPS = new Set(["&", "|", "~", "<<", ">>"]);
const BITWISE_TARGETS = new Set([TARGET_LUA54, TARGET_FXLUA]);
const IDIV_TARGETS = new Set([TARGET_LUAU, TARGET_LUA54, TARGET_FXLUA]);
const COMPOUND_TARGETS = new Set([TARGET_LUAU, TARGET_FXLUA]);
const CONTINUE_TARGETS = new Set([TARGET_LUAU]);
const ATTRIBUTE_TARGETS = new Set([TARGET_LUA54, TARGET_FXLUA]);

function lineOf(node) {
const line = node && node.loc && node.loc.start && node.loc.start.line;
return Number.isInteger(line)? line: null;
}

export function validateDialect(ast, target, info = {}) {
const t = normalizeTarget(target);
const label = TARGETS[t].label;
const violations = [];
const seen = new Set();
const push = (key, message) => {
if (seen.has(key)) return;
seen.add(key);
violations.push(message);
};

if (Array.isArray(info.droppedVarAttributes) && info.droppedVarAttributes.length > 0 &&!ATTRIBUTE_TARGETS.has(t)) {
push(
"attr",
`Variable attribute <${info.droppedVarAttributes[0]}> is not supported in ${label} (variable attributes are Lua 5.3/5.4-only syntax)`,
);
}

const walk = (node) => {
if (node === null || typeof node!== "object") return;
if (Array.isArray(node)) {
for (const child of node) walk(child);
return;
}
const kind = typeof node.type === "string"? node.type: null;
if (kind) {
const line = lineOf(node);
const at = line ? `Line ${line}: ` : "";
if (Object.prototype.hasOwnProperty.call(LUAU_ONLY_NODES, kind) || TYPE_NODE_KINDS.has(kind)) {
if (t!== TARGET_LUAU) {
const name = LUAU_ONLY_NODES[kind] || "type annotation";
push(`luauonly:${kind}`, `${at}${name} is Luau-only syntax and cannot be used for target "${label}"`);
}
} else if (kind === "CompoundAssignmentStatement") {
if (!COMPOUND_TARGETS.has(t)) {
push("compound", `${at}Compound assignment (${node.operator || "+="}) is not supported in ${label} (rewrite it as a regular assignment)`);
}
} else if (kind === "ContinueStatement") {
if (!CONTINUE_TARGETS.has(t)) {
push("continue", `${at}continue is not supported in ${label}`);
}
} else if (kind === "BinaryExpression") {
if (BITWISE_BINOPS.has(node.operator) &&!BITWISE_TARGETS.has(t)) {
push(`bitop:${node.operator}`, `${at}Bitwise operator '${node.operator}' is not supported in ${label}`);
}
if (node.operator === "//" &&!IDIV_TARGETS.has(t)) {
push("idiv", `${at}Integer division '//' is not supported in ${label}`);
}
} else if (kind === "UnaryExpression") {
if (node.operator === "~" &&!BITWISE_TARGETS.has(t)) {
push("bnot", `${at}Bitwise NOT '~' is not supported in ${label}`);
}
}
}
for (const key of Object.keys(node)) {
if (key === "loc") continue;
walk(node[key]);
}
};
walk(ast);
return violations;
}

export const SK_HELPERS = {
band: "_bq7x2kd9",
bor: "_br3k9pw2",
bxor: "_bx9m4zq7",
bnot: "_bn4p8hw3",
shl: "_bs6w3kd8",
shr: "_bh2z9mq4",
idiv: "_bd8v5pw7",
};

const BINOP_HELPERS = {
"&": SK_HELPERS.band,
"|": SK_HELPERS.bor,
"~": SK_HELPERS.bxor,
"<<": SK_HELPERS.shl,
">>": SK_HELPERS.shr,
"//": SK_HELPERS.idiv,
};

function helperCall(name, args, loc) {
return {
type: "CallExpression",
callee: { type: "Identifier", name, loc},
args,
loc,
};
}

export function desugarDialect(ast, target) {
const t = normalizeTarget(target);
if (!BITWISE_TARGETS.has(t)) return ast;
const rewrite = (node) => {
if (node === null || typeof node!== "object") return node;
if (Array.isArray(node)) {
for (let i = 0; i < node.length; i++) node[i] = rewrite(node[i]);
return node;
}
if (node.type === "BinaryExpression" && Object.prototype.hasOwnProperty.call(BINOP_HELPERS, node.operator)) {
const left = rewrite(node.left);
const right = rewrite(node.right);
return helperCall(BINOP_HELPERS[node.operator], [left, right], node.loc);
}
if (node.type === "UnaryExpression" && node.operator === "~") {
const arg = rewrite(node.argument);
return helperCall(SK_HELPERS.bnot, [arg], node.loc);
}
for (const key of Object.keys(node)) {
if (key === "loc") continue;
node[key] = rewrite(node[key]);
}
return node;
};
return rewrite(ast);
}

const BIT32_NATIVE_OPS = `
if not bit32 then
local __m = 4294967295
local function __u(x) return x & __m end
bit32 = {
band = function(a, b) return __u(a & b) end,
bor = function(a, b) return __u(a | b) end,
bxor = function(a, b) return __u(a ~ b) end,
bnot = function(a) return __u(~a) end,
lshift = function(a, n) return __u(__u(a) << n) end,
rshift = function(a, n) return __u(a) >> n end,
arshift = function(a, n) local v = __u(a) if v >= 2147483648 then v = v - 4294967296 end return __u(v >> n) end,
lrotate = function(a, n) n = n % 32 a = __u(a) return __u((a << n) | (a >> (32 - n))) end,
rrotate = function(a, n) n = n % 32 a = __u(a) return __u((a >> n) | (a << (32 - n))) end,
extract = function(a, f, w) w = w or 1 return (__u(a) >> f) & ((1 << w) - 1) end,
replace = function(a, v, f, w) w = w or 1 local mask = ((1 << w) - 1) << f return __u((__u(a) & ~mask) | ((v << f) & mask)) end,
countlz = function(a) a = __u(a) local n = 0 for i = 31, 0, -1 do if ((a >> i) & 1) == 1 then break end n = n + 1 end return n end,
countrz = function(a) a = __u(a) local n = 0 for i = 0, 31 do if ((a >> i) & 1) == 1 then break end n = n + 1 end return n end,
byteswap = function(a) a = __u(a) return __u(((a & 255) << 24) | ((a & 65280) << 8) | ((a >> 8) & 65280) | ((a >> 24) & 255)) end,
}
end`;

const BIT32_LUAJIT = `
if not bit32 then
local __bit = require("bit")
local __M = 4294967296
local function __u(x) return x % __M end
bit32 = {
band = function(a, b) return __u(__bit.band(a, b)) end,
bor = function(a, b) return __u(__bit.bor(a, b)) end,
bxor = function(a, b) return __u(__bit.bxor(a, b)) end,
bnot = function(a) return __u(__bit.bnot(a)) end,
lshift = function(a, n) if n < 0 then return __u(__bit.rshift(a, -n)) end if n >= 32 then return 0 end return __u(__bit.lshift(a, n)) end,
rshift = function(a, n) if n < 0 then return __u(__bit.lshift(a, -n)) end if n >= 32 then return 0 end return __u(__bit.rshift(a, n)) end,
arshift = function(a, n) if n < 0 then return __u(__bit.lshift(a, -n)) end if n >= 32 then return (__u(a) >= 2147483648) and 4294967295 or 0 end return __u(__bit.arshift(a, n)) end,
lrotate = function(a, n) return __u(__bit.rol(a, n)) end,
rrotate = function(a, n) return __u(__bit.ror(a, n)) end,
extract = function(a, f, w) w = w or 1 return __u(__bit.band(__bit.rshift(a, f), 2 ^ w - 1)) end,
replace = function(a, v, f, w)
w = w or 1
local mask = __bit.lshift(2 ^ w - 1, f)
return __u(__bit.bor(__bit.band(a, __bit.bnot(mask)), __bit.band(__bit.lshift(v, f), mask)))
end,
countlz = function(a) a = __u(a) local n = 0 for i = 31, 0, -1 do if __bit.band(__bit.rshift(a, i), 1) == 1 then break end n = n + 1 end return n end,
countrz = function(a) a = __u(a) local n = 0 for i = 0, 31 do if __bit.band(__bit.rshift(a, i), 1) == 1 then break end n = n + 1 end return n end,
byteswap = function(a) return __u(__bit.bswap(a)) end,
}
end`;

const BIT32_PURE = `
if not bit32 then
local __M = 4294967296
local function __norm(x) x = x % __M if x < 0 then x = x + __M end return x end
local function __bitop(a, b, fn)
a = __norm(a) b = __norm(b)
local r, p = 0, 1
while a > 0 or b > 0 do
local abit = a % 2 local bbit = b % 2
if fn(abit, bbit) then r = r + p end
a = (a - abit) / 2 b = (b - bbit) / 2 p = p * 2
end
return r
end
local __band = function(a, b) return __bitop(a, b, function(x, y) return x == 1 and y == 1 end) end
local __bor = function(a, b) return __bitop(a, b, function(x, y) return x == 1 or y == 1 end) end
local __bxor = function(a, b) return __bitop(a, b, function(x, y) return x ~= y end) end
local __lshift, __rshift
__lshift = function(a, n)
if n < 0 then return __rshift(a, -n) end
if n >= 32 then return 0 end
return __norm(a) * (2 ^ n) % __M
end
__rshift = function(a, n)
if n < 0 then return __lshift(a, -n) end
if n >= 32 then return 0 end
return math.floor(__norm(a) / (2 ^ n))
end
bit32 = {
band = __band,
bor = __bor,
bxor = __bxor,
bnot = function(a) return (__M - 1) - __norm(a) end,
lshift = __lshift,
rshift = __rshift,
arshift = function(a, n)
local v = __norm(a) if v >= 2147483648 then v = v - __M end
if n < 0 then return __lshift(a, -n) end
if n >= 32 then return v < 0 and (__M - 1) or 0 end
return __norm(math.floor(v / (2 ^ n)))
end,
lrotate = function(a, n) n = n % 32 return __bor(__lshift(a, n), __rshift(a, (32 - n) % 32)) end,
rrotate = function(a, n) n = n % 32 return __bor(__rshift(a, n), __lshift(a, (32 - n) % 32)) end,
extract = function(a, f, w) w = w or 1 return __rshift(a, f) % (2 ^ w) end,
replace = function(a, v, f, w)
w = w or 1
local mask = (2 ^ w - 1) * (2 ^ f)
return __bor(__band(a, (__M - 1) - mask), __band(v * (2 ^ f), mask))
end,
countlz = function(a) a = __norm(a) local n = 0 for i = 31, 0, -1 do if __rshift(a, i) % 2 == 1 then break end n = n + 1 end return n end,
countrz = function(a) a = __norm(a) local n = 0 for i = 0, 31 do if __rshift(a, i) % 2 == 1 then break end n = n + 1 end return n end,
byteswap = function(a)
a = __norm(a)
return (a % 256) * 16777216 + (math.floor(a / 256) % 256) * 65536 + (math.floor(a / 65536) % 256) * 256 + math.floor(a / 16777216)
end,
}
end`;

const STDLIB_COMPAT = `
if not table.pack then table.pack = function(...) return { n = select("#",...),...} end end
if not table.unpack then table.unpack = unpack end
if not unpack then unpack = table.unpack end
if not table.create then table.create = function(n, v) local t = {} for i = 1, n or 0 do t[i] = v end return t end end`;

const GENV_COMPAT_54 = `
if not getfenv then getfenv = function(f) return _G end end`;

const OPERATOR_HELPERS = `
_bq7x2kd9 = function(a, b) return a & b end
_br3k9pw2 = function(a, b) return a | b end
_bx9m4zq7 = function(a, b) return a ~ b end
_bn4p8hw3 = function(a) return ~a end
_bs6w3kd8 = function(a, b) return a << b end
_bh2z9mq4 = function(a, b) return a >> b end
_bd8v5pw7 = function(a, b) return a // b end`;

export function prologueFor(target) {
const t = normalizeTarget(target);
if (t === TARGET_LUAU) return "";
const parts = ["-- [DT // FUSCATOR] target runtime prologue (" + t + ")"];
if (t === TARGET_LUA54 || t === TARGET_FXLUA) {
parts.push(BIT32_NATIVE_OPS, STDLIB_COMPAT, GENV_COMPAT_54, OPERATOR_HELPERS);
} else if (t === TARGET_LUAJIT) {
parts.push(BIT32_LUAJIT, STDLIB_COMPAT);
} else if (t === TARGET_LUA51) {
parts.push(BIT32_PURE, STDLIB_COMPAT);
}
return parts.join("\n") + "\n";
}
