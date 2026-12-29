import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LUAU = process.env.LUAU || "/tmp/luau";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-oracle-"));
const MOCK = fs.readFileSync(path.join(ROOT, "tests", "antitamper", "mockenv.lua"), "utf8");
const ANTITAMPER = fs.readFileSync(path.join(ROOT, "assets", "antitamper.lua"), "utf8");
const CAPTURE = fs.readFileSync(path.join(ROOT, "..", "your_files", "sk-oracle-capture.txt"), "utf8");

const { validateGeoAttest } = await import(path.join(ROOT, "shared", "geoattest.js"));
const oracleMod = await import(path.join(ROOT, "shared", "oracle.js"));
const { validateErrorFingerprints } = oracleMod;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

function runLuau(source, timeoutMs = 30000) {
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

const capRun = await runLuau([MOCK, CAPTURE].join("\n"));
const jsonMatch = capRun.stdout.match(/\[SKORACLE-BEGIN\]\n([^\n]+)\n\[SKORACLE-END\]/);
check("capture script runs under the mock and emits a JSON block", !!jsonMatch,
  jsonMatch ? "" : capRun.stdout.slice(0, 300) + capRun.stderr.slice(0, 200));
let oracle = null;
if (jsonMatch) {
  try { oracle = JSON.parse(jsonMatch[1]); } catch { oracle = null; }
}
check("capture JSON parses", !!oracle);
check("capture JSON has all 4 random fragments",
  !!oracle && ["f1", "f2", "f3", "f4"].every((k) => oracle.random && typeof oracle.random[k]?.int === "number" && typeof oracle.random[k]?.num === "number"),
  oracle ? Object.keys(oracle.random || {}).join(",") : "");
check("capture JSON has all 6 error fingerprints",
  !!oracle && ["member", "service", "enum", "class", "nilidx", "badfmt"].every((k) => /^[0-9a-f]{8}$/.test(oracle.errors?.[k] || "")),
  oracle ? Object.keys(oracle.errors || {}).join(",") : "");

const attestSrc = [
  MOCK,
  `_mzq4x8kv2n = { stamp = "oracle-test" }`,
  `if type(getgenv) == "function" then getgenv()._mzq4x8kv2n = _mzq4x8kv2n end`,
  `local _atco = coroutine.create(function()`,
  ANTITAMPER,
  `end)`,
  `local _steps = 0`,
  `while coroutine.status(_atco) ~= "dead" and _steps < 500 do`,
  `	if not coroutine.resume(_atco) then break end`,
  `	_steps += 1`,
  `end`,
  `print("ATTEST_MASK=" .. tostring(_mzq4x8kv2n.mask))`,
  `print("ATTEST_GEO=" .. tostring(_mzq4x8kv2n.geo))`,
  `print("ATTEST_EFP=" .. tostring(_mzq4x8kv2n.efp))`,
].join("\n");
const atRun = await runLuau(attestSrc);
const geo = (atRun.stdout.match(/ATTEST_GEO=(.*)/) || [])[1];
const efp = (atRun.stdout.match(/ATTEST_EFP=(.*)/) || [])[1];
check("antitamper clean run produces geo + efp", typeof geo === "string" && typeof efp === "string" && efp !== "nil",
  `geo=${typeof geo} efp=${efp}`);

check("geo passes structural validation (no oracle)", validateGeoAttest(geo) === true);
check("geo passes ORACLE validation with captured values", validateGeoAttest(geo, oracle) === true);
check("efp passes ORACLE validation with captured hashes", validateErrorFingerprints(efp, oracle) === true);
check("efp passes with no oracle (learn/off = previous behavior)", validateErrorFingerprints(efp, null) === true);
check("efp passes with oracle lacking errors section", validateErrorFingerprints(efp, { random: oracle.random, errors: {} }) === true);

{
  const rSec = (geo.match(/;r=([^;]+)/) || [])[1];
  const r2Sec = (geo.match(/;r2=([^;]+)/) || [])[1];
  const f1 = rSec ? rSec.split(",") : [];
  const frags = r2Sec ? r2Sec.split("|").map((s) => s.split(",")) : [];
  const okF1 = Number(f1[0]) === oracle.random.f1.int && Number(f1[2]) === oracle.random.f1.num;
  const okRest = frags.length === 3 && ["f2", "f3", "f4"].every((id, i) =>
    Number(frags[i][0]) === oracle.random[id].int && Number(frags[i][2]) === oracle.random[id].num);
  check("captured Random values equal the geo fragment pair-A values", okF1 && okRest,
    `f1=${f1[0]}/${f1[2]} vs ${oracle.random.f1.int}/${oracle.random.f1.num}`);
}

{
  const badOracle = JSON.parse(JSON.stringify(oracle));
  badOracle.random.f3.num += 1;
  check("geo rejected when oracle num is wrong", validateGeoAttest(geo, badOracle) === false);
  const badErr = JSON.parse(JSON.stringify(oracle));
  badErr.errors.member = badErr.errors.member === "00000000" ? "ffffffff" : "00000000";
  check("efp rejected when oracle hash is wrong", validateErrorFingerprints(efp, badErr) === false);
  check("efp rejected when a key is missing from the report",
    validateErrorFingerprints(efp.split(",").filter((kv) => !kv.startsWith("enum=")).join(","), oracle) === false);
  check("efp rejected when the report is empty and oracle is set",
    validateErrorFingerprints("", oracle) === false);
  check("geo rejected when oracle fragment section is missing",
    validateGeoAttest(geo.split(";r2=")[0], oracle) === false);
}

{
  process.env.SK_ORACLE_JSON = jsonMatch[1];
  const loaded = oracleMod.reloadOracle();
  check("getOracle loads the capture JSON from SK_ORACLE_JSON verbatim",
    !!loaded && loaded.random.f1.int === oracle.random.f1.int && loaded.errors.member === oracle.errors.member);
  check("oracle-loaded geo validation passes end to end", validateGeoAttest(geo, loaded) === true);
  delete process.env.SK_ORACLE_JSON;
  oracleMod.reloadOracle();
  process.env.SK_ORACLE_JSON = "{not json";
  const broken = oracleMod.reloadOracle();
  check("broken oracle JSON disables the oracle instead of failing closed", broken === null);
  delete process.env.SK_ORACLE_JSON;
  oracleMod.reloadOracle();
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
