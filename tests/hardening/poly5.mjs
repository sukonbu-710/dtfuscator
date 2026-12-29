import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-poly5-"));

const { obfuscateRaw } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const eng = await import(join(root, "engine-own", "src", "index.js"));
const vmgen = await import(join(root, "engine-own", "src", "reg-vm-gen.js"));
const { formatVmPackage } = await import(join(root, "shared", "vm-package.js"));
const { base85Decode } = await import(join(root, "shared", "compress.js"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(file) {
  try {
    return { status: "OK", out: execFileSync(LUAU, [file], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }) };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + (e.stderr || "") };
  }
}
function put(name, content) {
  const p = join(work, name);
  writeFileSync(p, content);
  return p;
}
function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const realRandom = Math.random;
const realNow = Date.now;
function buildSeeded(src, seed) {
  Math.random = mulberry32(seed * 0x9E3779B9);
  Date.now = () => 1700000000000 + seed * 7919;
  try {
    const { options } = resolveOptions({});
    return obfuscateRaw(src, options);
  } finally {
    Math.random = realRandom;
    Date.now = realNow;
  }
}

const SAMPLE = `
local SECRET = "poly5-secret-marker-string"
local LONG = "abcdefghijklmnopqrstuvwxyz0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_long_tail_here"
local function fib(n) if n < 2 then return n end return fib(n - 1) + fib(n - 2) end
local acc = 0
for i = 1, 500 do acc = acc + i * 3 % 97 end
local t = {}
for i = 1, 50 do t[i] = { v = i * i, s = "item" .. i } end
for _, e in ipairs(t) do acc = acc + e.v end
local function counter() local n = 100 return function() n = n + 7 return n end end
local c = counter()
print(SECRET, #LONG, fib(18), acc, c(), c(), 0.5, -42, 123456789)
while acc > 0 do acc = acc - 12345 if acc % 2 == 0 then acc = acc - 1 end end
print("done", acc)
`;
const origRun = runLuau(put("orig.lua", SAMPLE));

function fingerprint(code) {
  const dispatch = /else if [A-Za-z_][A-Za-z0-9_]* % 4 == 0 then/.test(code) ? "mod4"
    : /else if [A-Za-z_][A-Za-z0-9_]* % 2 == 0 then/.test(code) ? "parity" : "tree";
  const pool = (code.match(/> 128 then [A-Za-z_][A-Za-z0-9_]* = 128/g) || []).length > 0
    ? "create/hybrid" : "pool";
  const operand = /local [A-Za-z_][A-Za-z0-9_]*, [A-Za-z_][A-Za-z0-9_]* = nil, nil/.test(code)
    ? "arith" : "table";

  const skeleton = code
    .replace(/"[^"]{200,}"/g, '""')
    .replace(/\d+/g, "0");
  const skelHash = createHash("sha256").update(skeleton).digest("hex").slice(0, 12);
  return { dispatch, pool, operand, skelHash, size: code.length };
}
const fps = [];
let execOk = 0;
for (let seed = 1; seed <= 24; seed++) {
  const code = buildSeeded(SAMPLE, seed);
  fps.push(fingerprint(code));
  if (seed <= 6) {
    const r = runLuau(put(`obf_${seed}.lua`, code));
    if (r.status === "OK" && r.out === origRun.out) execOk++;
  }
}
check("execution identical across builds", execOk === 6, `${execOk}/6`);
const axes = {
  dispatch: new Set(fps.map((f) => f.dispatch)),
  pool: new Set(fps.map((f) => f.pool)),
  operand: new Set(fps.map((f) => f.operand)),
  skeleton: new Set(fps.map((f) => f.skelHash)),
};
for (const [axis, values] of Object.entries(axes)) {
  console.log(`  axis ${axis}: ${[...values].join(", ")}`);
}
const varyingAxes = Object.entries(axes).filter(([, v]) => v.size > 1).length;
check("structural polymorphism >= 3 varying axes", varyingAxes >= 3,
  `${varyingAxes} axes vary over 24 builds, ${axes.skeleton.size} distinct skeletons`);

{
  const permA = vmgen.dialectPerm(111111);
  const permB = vmgen.dialectPerm(222222);
  const invA = [], invB = [];
  permA.forEach((d, canon) => { invA[d] = canon; });
  permB.forEach((d, canon) => { invB[d] = canon; });
  let differing = 0;
  for (let d = 0; d < permA.length; d++) if (invA[d] !== invB[d]) differing++;
  check("dialect: same id, different opcode per proto",
    differing > permA.length * 0.8,
    `${differing}/${permA.length} ids differ between two dialects`);
}

{
  const { tokens } = eng.lex(SAMPLE);
  const ast = eng.parseWithErrors(tokens).ast;
  const chunk = eng.regCompile(eng.obfuscate(ast, { renameLocals: true, preserveGlobals: true, inPlace: true }));
  const protos = [];
  (function visit(p) { protos.push(p); for (const c of p.protos || []) visit(c); })(chunk);
  let total = 0, keyed = 0;
  for (const proto of protos) {
    const ins = vmgen.prepareInstructions(proto, true);
    const perm = vmgen.dialectPerm(987654321);
    const flow = vmgen.analyzeKeyFlow(ins, perm, 987654321);
    if (!flow) continue;
    ins.forEach((x, pc) => {
      if (x.op === eng.RegOp.EXTRAARG) return;
      total++;
      const k = flow.K[pc];
      if (k !== undefined && ((k % 251) + 251) % 251 !== 0) keyed++;
    });
  }
  check("key evolution: naive static decode mostly wrong",
    total > 0 && keyed / total > 0.9,
    `${keyed}/${total} instructions need the path key term`);
}

function buildParts(src, legacy) {
  const { tokens } = eng.lex(src);
  let ast = eng.parseWithErrors(tokens).ast;
  ast = eng.encodeStrings(ast, { enabled: true, inPlace: true });
  ast = eng.scrambleControlFlow(ast, { enabled: true, inPlace: true });
  const chunk = eng.regCompile(eng.obfuscate(ast, { renameLocals: true, preserveGlobals: true, inPlace: true }));
  return eng.generateRegVM(chunk, {
    level: "debug", executorGlobals: true, strictEnv: true,
    polymorphicSeed: 424242, disableFeatures: ["controlFlowFlattening"],
    forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
    forceBlob: true, _noWatermark: true, _parts: true, legacyFormat: legacy,
  });
}
{
  const parts = buildParts(SAMPLE, false);
  const st = parts.stats || {};
  check("fake protos/constants present",
    st.fakeProtos > 0 && st.fakeConsts > 0 && st.checkpoints > 0,
    JSON.stringify(st));

  const raw = base85Decode(parts.blob, parts.blobLen);
  const realKey = vmgen.chainInverse(Uint8Array.from(parts.maskedKey), parts.seed, 0x4B455921);
  const realNonce = vmgen.chainInverse(Uint8Array.from(parts.nonce), parts.seed, 0x4E4F4E43);
  const fmt = vmgen.deriveFmt(parts.seed);
  const vks = vmgen.opKeystream(parts.seed);
  const segPlain = (off, len, idx) => {
    const un = vmgen.chainInverse(raw.slice(off, off + len), parts.seed, (0xB10BCAFE ^ idx) >>> 0);
    const ns = Array.from(realNonce);
    for (let i = 0; i < 4; i++) ns[8 + i] ^= (idx >>> (i * 8)) & 255;
    return vmgen.chacha20(Array.from(realKey), ns, un);
  };
  const lzDecomp = (comp) => {
    const out = [];
    let i = 0;
    while (i < comp.length) {
      const h = comp[i++];
      if (h < fmt.T) {
        for (let j = 0; j < h + 1; j++) out.push(comp[i++]);
      } else {
        const len = h - fmt.T + 3;
        const ov = fmt.offSwap ? comp[i + 1] * 256 + comp[i] : comp[i] * 256 + comp[i + 1];
        const off = ov ^ fmt.offXor;
        i += 2;
        for (let j = 0; j < len; j++) out.push(out[out.length - off]);
      }
    }
    return Uint8Array.from(out);
  };
  const mkReader = (data) => {
    let pos = 0;
    const reader = () => {
      let v = 0, shift = 1;
      for (;;) {
        if (pos >= data.length) throw new Error("blob parse EOF");
        const rawB = data[pos];
        const b = ((rawB * fmt.inv) & 255) ^ vks[pos % 1024];
        pos++;
        v += (b % 128) * shift;
        if (b < 128) break;
        shift *= 128;
      }
      return v;
    };
    return { reader, getPos: () => pos, setPos: (v) => { pos = v; } };
  };
  const hdr = mkReader(raw);
  const indexOff = hdr.reader(), indexLen = hdr.reader();
  const indexCompLen = hdr.reader();
  hdr.reader();
  const indexPlain = lzDecomp(vmgen.rangeDecode(
    segPlain(indexOff, indexLen, 0), indexCompLen, parts.seed, 0, 9));
  const idx = mkReader(indexPlain);
  const nProtos = idx.reader();
  const tagCounts = {};
  let readableSecret = Buffer.from(indexPlain).toString("latin1").includes("poly5-secret-marker");
  for (let pi = 0; pi < nProtos; pi++) {
    idx.reader();
    idx.setPos(idx.getPos() + 1);
    idx.reader(); idx.reader(); idx.reader();
    const nk = idx.reader();
    idx.reader(); idx.reader(); idx.reader();
    idx.reader();
    const nChild = idx.reader();
    for (let ci = 0; ci < nChild; ci++) idx.reader();
    const nUp = idx.reader();
    for (let ui = 0; ui < nUp; ui++) idx.reader();
    idx.reader(); idx.reader(); idx.reader();
    const nChk = idx.reader();
    for (let ci = 0; ci < nChk; ci++) { idx.reader(); idx.reader(); }
    const segOff = indexOff + indexLen + idx.reader();
    const segLen = idx.reader();
    idx.reader();
    const segIdx = idx.reader();
    const seg = segPlain(segOff, segLen, segIdx);
    if (Buffer.from(seg).toString("latin1").includes("poly5-secret-marker")) readableSecret = true;
    const sh = mkReader(seg);
    const lens = [];
    for (let si = 0; si < 5; si++) lens.push([sh.reader(), sh.reader()]);
    sh.reader();
    let spos = sh.getPos();
    const order = vmgen.streamOrder(parts.seed, pi);
    const blockSize = 1024 + (parts.seed % 4) * 1024;
    const coded = [[], [], [], [], []];
    const offs = [0, 0, 0, 0, 0];
    let remaining = lens.reduce((a, l) => a + l[0], 0);
    while (remaining > 0) {
      for (const si of order) {
        const take = Math.min(blockSize, lens[si][0] - offs[si]);
        for (let j = 0; j < take; j++) coded[si].push(seg[spos++]);
        offs[si] += take;
        remaining -= take;
      }
    }
    const constRaw = lzDecomp(vmgen.rangeDecode(
      Uint8Array.from(coded[0]), lens[0][1], parts.seed, pi, 0));
    if (Buffer.from(constRaw).toString("latin1").includes("poly5-secret-marker")) readableSecret = true;
    const cr = mkReader(constRaw);
    for (let ki = 0; ki < nk; ki++) {
      const tag = constRaw[cr.getPos()];
      cr.setPos(cr.getPos() + 1);
      tagCounts[tag] = (tagCounts[tag] || 0) + 1;
      if (tag === 3) cr.setPos(cr.getPos() + 8);
      else if (tag === 5) { cr.reader(); cr.reader(); }
      else if (tag >= 4) { const len = cr.reader(); cr.setPos(cr.getPos() + len); }
    }
  }
  check("computed constants: no readable secret in pool", !readableSecret,
    `tags=${JSON.stringify(tagCounts)} protos=${nProtos}`);
  check("computed constants: tags 5/7/8 in use",
    (tagCounts[5] || 0) > 0 && (tagCounts[7] || 0) > 0,
    `tag5=${tagCounts[5] || 0} tag7=${tagCounts[7] || 0} tag8=${tagCounts[8] || 0} tag4=${tagCounts[4] || 0}`);
}

{
  const composite = readFileSync(join(root, "tests", "exec-compare", "samples", "s5_composite.lua"), "utf8");
  const legacyCode = (() => {
    const { tokens } = eng.lex(composite);
    let ast = eng.parseWithErrors(tokens).ast;
    ast = eng.encodeStrings(ast, { enabled: true, inPlace: true });
    ast = eng.scrambleControlFlow(ast, { enabled: true, inPlace: true });
    const chunk = eng.regCompile(eng.obfuscate(ast, { renameLocals: true, preserveGlobals: true, inPlace: true }));
    return eng.generateRegVM(chunk, {
      level: "debug", executorGlobals: true, strictEnv: true,
      polymorphicSeed: 424242, disableFeatures: ["controlFlowFlattening"],
      forceFeatures: ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
      forceBlob: true, _noWatermark: true, legacyFormat: true,
    });
  })();
  const newCode = buildSeeded(composite, 7);
  const ratio = newCode.length / legacyCode.length;
  check("size within +30% of legacy (composite)", ratio <= 1.3,
    `legacy=${legacyCode.length} new=${newCode.length} ratio=${ratio.toFixed(3)}`);
}

{
  const interp = eng.buildGenericInterpreter(13579).replace(/^return /, "");
  const harness = (pkgText) => `
local _vmrun = ${interp}
local function _runPkg(_text)
  local _lines = {}
  for _l in (_text .. "\\n"):gmatch("(.-)\\n") do _lines[#_lines + 1] = _l end
  if _lines[1] ~= "SKPKG2" then return false end
  local function _csv(_s)
    local _t = {}
    for _n in tostring(_s):gmatch("[^,]+") do _t[#_t + 1] = tonumber(_n) end
    return _t
  end
  local _cs, _ech = tostring(_lines[3]):match("^(%d+):?(%d*)$")
  local _code = (_lines[12] ~= nil and _lines[12]:sub(1, 6) == "TOKEN:") and (tonumber(_lines[11]) or 0) or 0
  local _unit = _code % 10
  local _fmtFlag = (_code == 22 or _code == 23 or _code == 32 or _code == 33) and 3 or (_code >= 20 and 2 or 0)
  local _ctxFlag = (_unit == 1 or _unit == 3) and 1 or 0
  local _envFlag = _code >= 30 and 1 or 0
  local _pkg = { _lines[10], _csv(_lines[5]), _csv(_lines[6]), tonumber(_lines[2]),
    tonumber(_cs), _csv(_lines[7]), tonumber(_lines[4]), tonumber(_lines[8]),
    tonumber(_lines[9]), tonumber(_ech), _ctxFlag, _fmtFlag, _envFlag }
  _vmrun(_pkg)
  return true
end
_runPkg(${JSON.stringify(pkgText)})
`;
  for (const legacy of [true, false]) {
    const pkg = formatVmPackage(buildParts(SAMPLE, legacy));
    const r = runLuau(put(`pkg_${legacy}.lua`, harness(pkg)));
    check(`${legacy ? "legacy" : "new"} package runs under generic interpreter`,
      r.status === "OK" && r.out === origRun.out,
      r.status === "OK" ? "" : r.out.slice(0, 160));
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
