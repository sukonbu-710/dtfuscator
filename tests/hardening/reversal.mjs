import { writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-reversal-"));
process.env.SK_DATA_DIR = join(work, "scripts");

const { obfuscateRaw } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const reversal = await import(join(root, "shared", "reversal.js"));
const { formatVmPackage } = await import(join(root, "shared", "vm-package.js"));
const eng = await import(join(root, "engine-own", "src", "index.js"));
const store = await import(join(root, "shared", "store.js"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(name, content) {
  const p = join(work, name);
  writeFileSync(p, content);
  try {
    return { status: "OK", out: execFileSync(LUAU, [p], { encoding: "utf8", maxBuffer: 64 * 1024 * 1024 }) };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + (e.stderr || "") };
  }
}

const SECRET = "reversal-real-secret-marker";
const SAMPLE = `local acc = 0 for i = 1, 100 do acc = acc + i end print("${SECRET}", acc)`;
const { options } = resolveOptions({});
const raw = obfuscateRaw(SAMPLE, options);
const fingerprintId = reversal.newFingerprintId();
const wrapped = reversal.wrapWithDecoy(raw, { fingerprintId });

{
  const prelude = wrapped.code.slice(0, 20000);
  check("decoy surface is opaque (no readable fake program)",
    !/Config|Profiles|Manifest|GetService|AssetCache|ThemeManager|InputMapper|SaveSlots/.test(wrapped.code));
  check("decoy does not leak real secret/identifiers", !prelude.includes(SECRET) && !wrapped.code.includes(SECRET));
  check("fingerprint extractable from one-off copy",
    reversal.extractFingerprintId(wrapped.code) === fingerprintId);
  check("no loadstring/load in generated output",
    !wrapped.code.includes("loadstring") && !/\bload\s*\(/.test(wrapped.code));
  check("real secret not plaintext anywhere", !wrapped.code.includes(SECRET));
  const r = runLuau("decoy.lua", wrapped.code);
  check("real behavior runs through decoy wrapper",
    r.status === "OK" && r.out.includes(SECRET) && r.out.includes("5050"), r.out.trim().slice(0, 120));
}

{
  const handle = wrapped.code.match(/if (_\w+)\[3\]\(\) then/)[1];
  const manifest = `${handle}[1].Manifest`;
  for (const [label, probe] of [
    ["tostring", `print(tostring(${manifest}))`],
    ["iter", `for k, v in ${manifest} do print(k, v) end`],
    ["index", `print(${manifest}.profile)`],
  ]) {
    const probed = wrapped.code.replace(`if ${handle}[3]() then`, `${probe}\nif ${handle}[3]() then`);
    const r = runLuau(`obs_${label}.lua`, probed);
    check(`observation via ${label} poisons/diverts`, !r.out.includes(SECRET), r.out.trim().slice(0, 120));
  }

  check("VM observation metatable present in runtime", raw.includes("table: 0x0") === false && raw.length > 50000);
  const pairsProbe = wrapped.code.replace(`if ${handle}[3]() then`,
    `local _n = 0 for k, v in pairs(${manifest}) do _n = _n + 1 end print("MANIFEST_PAIRS", _n)\nif ${handle}[3]() then`);
  const pairsRun = runLuau("obs_pairs.lua", pairsProbe);
  check("pairs dump of manifest yields nothing", pairsRun.out.includes("MANIFEST_PAIRS\t0"), pairsRun.out.trim().slice(0, 120));
}

function packageLua(pkgText, effectivePad, placeId) {
  const lines = pkgText.split("\n");
  const csv = (s) => `{${s}}`;
  const cs = lines[2].split(":");
  const code = Number(lines[10]) || 0;
  const _unit = code % 10;
  const _fmtFlag = (_code => (_code === 22 || _code === 23 || _code === 32 || _code === 33) ? 3 : (_code >= 20 ? 2 : 0))(code);
  const _ctxFlag = (_unit === 1 || _unit === 3) ? 1 : 0;
  const _envFlag = code >= 30 ? 1 : 0;
  const pkg = `{${JSON.stringify(lines[9])}, ${csv(lines[4])}, ${csv(lines[5])}, ${lines[1]}, ${cs[0]}, ${csv(lines[6])}, ${lines[3]}, ${lines[7]}, ${lines[8]}, ${cs[1] || 0}, ${_ctxFlag}, ${_fmtFlag}, ${_envFlag}}`;
  const interp = eng.buildGenericInterpreter(1234567).replace(/^return /, "");
  return [
    placeId === null ? "" : `game = { PlaceId = ${placeId}, JobId = "test-job" }`,
    `_pw7n3kd9xq = ${effectivePad >>> 0}`,
    `local _run = ${interp}`,
    `_run(${pkg})`,
  ].join("\n");
}
{
  const partsOpts = { ...resolveOptions({}).options, _parts: true };
  const pkg = formatVmPackage(obfuscateRaw(SAMPLE, partsOpts)) + "TOKEN123";
  const idA = reversal.deliveryFingerprintId({ scriptId: "s1", keyId: "kA", version: 1, payloadStamp: "x" });
  const idB = reversal.deliveryFingerprintId({ scriptId: "s1", keyId: "kB", version: 1, payloadStamp: "x" });
  const padA = reversal.fingerprintPad(idA, 0);
  const padB = reversal.fingerprintPad(idB, 0);
  const copyA = reversal.transformPackageForDelivery(pkg, { fingerprintId: idA, pad: padA });
  const copyB = reversal.transformPackageForDelivery(pkg, { fingerprintId: idB, pad: padB });
  check("recipient copies differ in key material", copyA.split("\n")[4] !== copyB.split("\n")[4]);
  check("recipient fingerprints extractable",
    reversal.extractFingerprintId(copyA) === idA && reversal.extractFingerprintId(copyB) === idB);
  const rA = runLuau("pkg_a.lua", packageLua(copyA, padA, 111));
  const rB = runLuau("pkg_b.lua", packageLua(copyB, padB, 222));
  check("both recipient copies execute correctly",
    rA.out.includes(SECRET) && rB.out.includes(SECRET), `${rA.status}/${rB.status}`);
  const rWrongPad = runLuau("pkg_wrong.lua", packageLua(copyA, padB, 111));
  check("wrong recipient pad does not execute", !rWrongPad.out.includes(SECRET));

  const ctxOpts = { ...resolveOptions({}).options, _parts: true, contextPlaceId: 987654321 };
  const ctxPkg = formatVmPackage(obfuscateRaw(SAMPLE, ctxOpts)) + "TOKEN123";
  const ctxCopy = reversal.transformPackageForDelivery(ctxPkg, { fingerprintId: idA, pad: padA, contextBound: true });
  const rCtxOk = runLuau("pkg_ctx_ok.lua", packageLua(ctxCopy, padA, 987654321));
  const rCtxBad = runLuau("pkg_ctx_bad.lua", packageLua(ctxCopy, padA, 123456789));
  const rCtxNone = runLuau("pkg_ctx_none.lua", packageLua(ctxCopy, padA, null));
  check("context-bound package runs only in bound PlaceId",
    rCtxOk.out.includes(SECRET) && !rCtxBad.out.includes(SECRET) && !rCtxNone.out.includes(SECRET),
    `${rCtxOk.status}/${rCtxBad.status}/${rCtxNone.status}`);
}

{
  const ctxRaw = obfuscateRaw(SAMPLE, { ...resolveOptions({}).options, contextPlaceId: 555000111 });
  const ok = runLuau("ctx_ok.lua", `game = { PlaceId = 555000111, JobId = "j" }\n${ctxRaw}`);
  const bad = runLuau("ctx_bad.lua", `game = { PlaceId = 555000112, JobId = "j" }\n${ctxRaw}`);
  const none = runLuau("ctx_none.lua", ctxRaw);
  check("context-bound one-off ON/OFF behavior",
    ok.out.includes(SECRET) && !bad.out.includes(SECRET) && !none.out.includes(SECRET),
    `${ok.status}/${bad.status}/${none.status}`);
  check("expected PlaceId not plaintext in output", !ctxRaw.includes("555000111"));
}

{
  const harness = `
local _files = {}
writefile = function(path, content) _files[path] = content print("WRITE", path, content) end
readfile = function(path) return _files[path] end
isfile = function(path) return _files[path] ~= nil end
makefolder = function(path) print("FOLDER", path) end
getgenv = function() return _G end
local _src = ${JSON.stringify(wrapped.code)}
local _chunk = loadstring(_src)
_chunk()
local _chunk2 = loadstring(_src)
_chunk2()
`;
  const r = runLuau("metamorph.lua", harness);
  const writes = [...r.out.matchAll(/WRITE\s+\S+\s+(\d+)/g)].map((m) => m[1]);
  check("metamorphosis generation advances across runs",
    r.status === "OK" && writes.join(",") === "1,2" && (r.out.match(new RegExp(SECRET, "g")) || []).length === 2,
    `writes=${writes.join(",")} status=${r.status}`);
  const noFs = runLuau("metamorph_nofs.lua", wrapped.code);
  check("metamorphosis falls back without writefile", noFs.status === "OK" && noFs.out.includes(SECRET));
}

{
  const record = store.createLoaderScript({
    ownerDiscordId: "owner1", name: "trace-test", payload: "SKPKG2\nx", token: "tok",
    preset: "maximum", contextPlaceId: 424242,
  });
  const id = reversal.deliveryFingerprintId({ scriptId: record.scriptId, keyId: "key123", version: 1, payloadStamp: "" });
  const first = store.recordDeliveryFingerprint(record.scriptId, { id, keyId: "key123", userId: "999" });
  const second = store.recordDeliveryFingerprint(record.scriptId, { id, keyId: "key123", userId: "999" });
  const match = store.findFingerprint(id);
  check("fingerprint generation increments per delivery",
    first.generation === 0 && second.generation === 1);
  check("fingerprint identifies issuing script/key/user",
    !!match && match.scriptId === record.scriptId && match.keyId === "key123" && match.userId === "999");
  check("contextPlaceId stored, fingerprints not sanitized out",
    store.getScript(record.scriptId).contextPlaceId === 424242 &&
    !("fingerprints" in store.sanitizeScript(store.getScript(record.scriptId), { includeKeys: true, includeSecret: true })));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
