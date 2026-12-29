import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-stubenv-"));

const { obfuscateRaw, stripEngineWatermark, addWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { wrapSource, wrapSourceOnline, encryptForDelivery } = await import(join(root, "shared", "wrap.js"));
const { newChaChaMaterial } = await import(join(root, "shared", "chacha.js"));
const { generateBootstrapLoader, BOOTSTRAP_HEADER } = await import(join(root, "shared", "loader.js"));
const { randomBytes } = await import("node:crypto");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(name, code, timeoutMs = 120000) {
  const p = join(work, name);
  writeFileSync(p, code);
  try {
    const out = execFileSync(LUAU, [p], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { status: "OK", out, err: "" };
  } catch (e) {
    return { status: "ERR", out: e.stdout || "", err: String(e.stderr || "") };
  }
}

const MASK_A = [
  "local _realG = _G",
  "local _fakeG = {}",
  "for _k, _v in pairs(_realG) do _fakeG[_k] = _v end",
  "_fakeG.loadstring = nil",
  "_fakeG.load = nil",
  "_G = _fakeG",
].join("\n");

const MASK_B = ["local _realG = _G", "_G = {}"].join("\n");

{
  const marker = "STATIC_MARKER";
  const rawStub = wrapSource(`print("${marker}")`);
  const onlineStub = wrapSourceOnline(`print("${marker}")`, { fileId: "abcdef0123456789abcdef01", token: "TOK", baseUrl: "https://example.invalid" }).text;
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
  for (const [name, code] of [["embedded stub", rawStub], ["online stub", onlineStub], ["bootstrap", bootstrap]]) {
    check(`static ${name}: no loadstring resolution via _G`, !/rawget\(\s*_G\s*,\s*"(loadstring|load)"/.test(code), "");
    check(`static ${name}: multi-source resolver present`, code.includes("getgenv") && code.includes("getfenv"), "");
  }
}

const MARKER = "STUBENV_MARKER_OK";
const { options } = resolveOptions({});
const raw = stripEngineWatermark(obfuscateRaw(`print("${MARKER}")`, options));
const delivered = addWatermark(wrapSource(raw));

{
  const r = runLuau("env_normal.lua", delivered);
  check("embedded stub / normal env executes", r.status === "OK" && r.out.includes(MARKER), r.err.split("\n")[0] || "");
}
{

  const r = runLuau("env_a.lua", MASK_A + "\n" + delivered);
  check("embedded stub / MASK_A (no loadstring in _G) executes", r.status === "OK" && r.out.includes(MARKER), r.err.split("\n")[0] || "");
}
{

  const r = runLuau("env_a_genv.lua", MASK_A + "\nfunction getgenv() return _realG end\n" + delivered);
  check("embedded stub / MASK_A + getgenv executes", r.status === "OK" && r.out.includes(MARKER), r.err.split("\n")[0] || "");
}
{

  const r = runLuau("env_b.lua", MASK_B + "\n" + delivered);
  check("embedded stub / MASK_B (empty _G) executes", r.status === "OK" && r.out.includes(MARKER), r.err.split("\n")[0] || "");
}
{

  const r = runLuau("env_b_genv.lua", MASK_B + "\nfunction getgenv() return _realG end\n" + delivered);
  check("embedded stub / MASK_B + getgenv executes", r.status === "OK" && r.out.includes(MARKER), r.err.split("\n")[0] || "");
}
{

  const prelude = MASK_B + "\nlocal getgenv\nlocal getfenv\n";
  const r = runLuau("env_hostile.lua", prelude + delivered);
  check(
    "embedded stub / unresolvable env halts silently (no nil-call)",
    r.status === "OK" && !r.out.includes(MARKER) && !r.err.includes("attempt to call a nil value"),
    `status=${r.status} err=${r.err.split("\n")[0] || ""}`,
  );
}

{
  const mock = readFileSync(join(root, "tests", "exec-compare", "mock.lua"), "utf8");
  const token = "TESTTOKEN1234567";
  const payloadBody = `if _G.__SK_TOKEN ~= "${token}" then return end\nprint("${MARKER}")`;
  const material = newChaChaMaterial();
  const enc = encryptForDelivery(payloadBody, material, `dtfuscator-delivery-v2|${token}`);
  const nonceHex = material.nonce.toString("hex");
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const localHex = localShare.toString("hex");
  const shareHex = serverShare.toString("hex");
  const stampHex = "ab".repeat(32);
  const attestStub = `if type(_mzq4x8kv2n) == "table" then _mzq4x8kv2n.mask = 0 _mzq4x8kv2n.total = 27 _mzq4x8kv2n.done = true end`;

  const { encryptGuard, guardTicketLines } = await import(join(root, "shared", "guard.js"));
  const guardLines = guardTicketLines(encryptGuard(attestStub, localShare, stampHex));
  const buildPayload = (share) => `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${share}\n--SKNONCE:${nonceHex}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n${enc.body}`;
  const ticket = `--SKTICKET:/x/test1\n--SKKEY:${localHex}\n--SKNONCE:${nonceHex}\n--SKCHAL:0123456789abcdeffedcba9876543210\n--SKSTAMP:${stampHex}\n${guardLines.join("\n")}`;
  const buildCode = (payloadText, name) => {
    const routes = [
      `    ["/api/loader/gate"] = ${JSON.stringify("--SKGATE:1700000000000." + "a".repeat(64))},`,
      `    ["/api/loader/ticket"] = ${JSON.stringify(ticket)},`,
      `    ["/x/test1"] = ${JSON.stringify(payloadText)},`,
    ].join("\n");
    const bootstrap = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
    return [
      MASK_A,
      "function getgenv() return _realG end",
      mock.replace("\n__ROUTES__\n", () => "\n" + routes + "\n"),
      'script_key = "testscriptid0001"',
      bootstrap.startsWith(BOOTSTRAP_HEADER + "\n\n") ? bootstrap.slice(BOOTSTRAP_HEADER.length + 2) : bootstrap,
    ].join("\n");
  };
  const r = runLuau("bootstrap_executor.lua", buildCode(buildPayload(shareHex)));
  check("bootstrap / _G-masked executor env executes payload (share XOR)", r.status === "OK" && r.out.includes(MARKER), r.err.split("\n")[0] || "");
  const tamperedShare = (shareHex[0] === "0" ? "1" : "0") + shareHex.slice(1);
  const rt = runLuau("bootstrap_tampered.lua", buildCode(buildPayload(tamperedShare)));
  check("bootstrap / tampered server share stops silently (no marker, no error)",
    rt.status === "OK" && !rt.out.includes(MARKER), `status=${rt.status} err=${rt.err.split("\n")[0] || ""}`);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
