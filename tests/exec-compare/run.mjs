import { readFileSync, writeFileSync, existsSync, readdirSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-exec-compare-"));

const { obfuscateRaw, stripEngineWatermark, addWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { encryptForDelivery } = await import(join(root, "shared", "wrap.js"));
const { formatVmPackage } = await import(join(root, "shared", "vm-package.js"));
const { newChaChaMaterial } = await import(join(root, "shared", "chacha.js"));
const { fnv1a32Hex, fnvLuaSource } = await import(join(root, "shared", "hash.js"));
const { generateBootstrapLoader, BOOTSTRAP_HEADER } = await import(join(root, "shared", "loader.js"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(file, timeoutMs = 300000) {
  try {
    const out = execFileSync(LUAU, [file], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + "\n" + String(e.stderr || "").split("\n").slice(0, 3).join("\n") };
  }
}
function put(name, content) {
  const p = join(work, name);
  writeFileSync(p, content);
  return p;
}

const samplesDir = join(here, "samples");
for (const file of readdirSync(samplesDir).filter((f) => f.endsWith(".lua")).sort()) {
  const src = readFileSync(join(samplesDir, file), "utf8");
  const origRun = runLuau(put(`orig_${file}`, src));
  let obf;
  try {

    const { options } = resolveOptions({});
    const raw = stripEngineWatermark(obfuscateRaw(src, options));

    if (raw.includes("loadstring")) throw new Error("loadstring reference in output");
    obf = { code: addWatermark(raw) };
  } catch (e) {
    check(`sample ${file}`, false, "generation failed: " + e.message);
    continue;
  }
  const obfRun = runLuau(put(`obf_${file}`, obf.code));
  check(
    `sample ${file}`,
    origRun.status === "OK" && obfRun.status === "OK" && origRun.out === obfRun.out,
    origRun.out === obfRun.out ? "" : `orig=${origRun.status} obf=${obfRun.status}: ${(obfRun.out.split("\n").find((l) => l.includes("ERROR") || l.includes("error")) || "").slice(0, 100)}`,
  );
}

{
  const vectors = ["", "a", "hello world", "日本語🔓", "x".repeat(5000)];
  const lua = [
    fnvLuaSource("fnv"),
    "local cases = {",
    ...vectors.map((v) => `  { src = ${JSON.stringify(v)}, expected = "${fnv1a32Hex(v)}" },`),
    "}",
    "for i, c in ipairs(cases) do print(i, fnv(c.src) == c.expected and \"MATCH\" or \"MISMATCH\") end",
  ].join("\n");
  const r = runLuau(put("fnv.lua", lua), 60000);
  check("fnv node/lua consistency", r.status === "OK" && (r.out.match(/MATCH/g) || []).length === vectors.length && !r.out.includes("MISMATCH"), r.out.trim().split("\n").slice(0, 2).join(" "));
}

{
  const marker = "NOLOADSTRING_MARKER_OK";
  const src = `print("${marker}")`;
  for (const preset of ["maximum", "performance"]) {
    const { options } = resolveOptions({ preset });
    const out = addWatermark(stripEngineWatermark(obfuscateRaw(src, options)));
    check(`${preset} output has no loadstring/load reference`,
      !out.includes("loadstring") && !/\bload\s*\(/.test(out));
    const run = runLuau(put(`noload_${preset}.lua`, out), 120000);
    check(`${preset} output executes`, run.status === "OK" && run.out.includes(marker));
  }
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
  check("bootstrap has no loadstring reference", !bootstrap.includes("loadstring"));
}

{
  const mock = readFileSync(join(here, "mock.lua"), "utf8");
  const marker = "LOADER_TAMPER_MARKER_OK";
  const token = "TESTTOKEN1234567";

  const pkgOf = (src) => {
    const { options } = resolveOptions({});
    options._parts = true;
    return formatVmPackage(obfuscateRaw(src, options));
  };
  const payloadBody = pkgOf(`print("${marker}")`) + token;

  const { randomBytes } = await import("node:crypto");
  const material = newChaChaMaterial();
  const enc = encryptForDelivery(payloadBody, material, `dtfuscator-delivery-v2|${token}`, { rawBody: true });
  const nonceHex = material.nonce.toString("hex");
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const localHex = localShare.toString("hex");
  const shareHex = serverShare.toString("hex");
  const stampHex = "cd".repeat(32);
  const goodPayload = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${shareHex}\n--SKNONCE:${nonceHex}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n${enc.body}`;
  const attestStub = pkgOf(`if type(_mzq4x8kv2n) == "table" then _mzq4x8kv2n.mask = 0 _mzq4x8kv2n.total = 27 _mzq4x8kv2n.done = true end`);

  const { encryptGuard, guardTicketLines } = await import(join(root, "shared", "guard.js"));
  const guardLines = guardTicketLines(encryptGuard(attestStub, localShare, stampHex));
  const ticketText = `--SKTICKET:/x/test1\n--SKKEY:${localHex}\n--SKNONCE:${nonceHex}\n--SKCHAL:0123456789abcdeffedcba9876543210\n--SKSTAMP:${stampHex}\n${guardLines.join("\n")}`;

  const bi = goodPayload.indexOf(enc.body) + 30;
  const tamperedPayload = goodPayload.slice(0, bi) + (goodPayload[bi] === "0" ? "1" : "0") + goodPayload.slice(bi + 1);
  check("delivery body contains no key material", !enc.body.includes(localHex) && !enc.body.includes(shareHex) && !enc.body.includes(nonceHex) && !enc.body.includes(marker));
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
  const build = (payload) => {
    const routes = [
      `    ["/api/loader/gate"] = ${JSON.stringify("--SKGATE:1700000000000." + "a".repeat(64))},`,
      `    ["/api/loader/ticket"] = ${JSON.stringify(ticketText)},`,
      `    ["/x/test1"] = ${JSON.stringify(payload)},`,
    ].join("\n");
    return [
      mock.replace("\n__ROUTES__\n", () => "\n" + routes + "\n"),
      "script_key = \"testscriptid0001\"",
      (bootstrap.startsWith(BOOTSTRAP_HEADER + "\n\n") ? bootstrap.slice(BOOTSTRAP_HEADER.length + 2) : bootstrap).replace("_G.__SK_TOKEN = _tok", "__SK_TOKEN = _tok"),
    ].join("\n");
  };
  const goodRun = runLuau(put("loader_good.lua", build(goodPayload)), 120000);
  check("loader valid payload executes", goodRun.out.includes(marker), goodRun.out.split("\n").slice(-2).join(" ").slice(0, 120));
  const badRun = runLuau(put("loader_bad.lua", build(tamperedPayload)), 120000);
  check("loader tampered payload does NOT execute", !badRun.out.includes(marker));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
