import { spawn } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const PORT = 3399;
const BASE = `http://127.0.0.1:${PORT}`;
const PUBLIC_BASE = "https://example.invalid";
const dataRoot = mkdtempSync(join(tmpdir(), "sk-filekey-data-"));

process.env.SK_DATA_DIR = join(dataRoot, "scripts");

process.env.SK_KEY_SECRET = "test-key-secret-0123456789abcdef";
process.env.SESSION_SECRET = "test-session-secret-0123456789";
const work = mkdtempSync(join(tmpdir(), "sk-filekey-work-"));

let failures = 0;
const check = (name, ok, detail = "") => { console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`); if (!ok) failures++; };

const env = {
  ...process.env,
  PORT: String(PORT),
  SK_DATA_DIR: join(dataRoot, "scripts"),
  ALLOW_DEMO_LOGIN: "true",
  BASE_URL: PUBLIC_BASE,
  SESSION_SECRET: "test-session-secret-0123456789",
  SK_KEY_SECRET: "test-key-secret-0123456789abcdef",
  BOT_API_TOKEN: "test-bot-token-0123456789",
};
const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

async function waitUp() {
  for (let i = 0; i < 50; i++) {
    try { const r = await fetch(`${BASE}/api/status`); if (r.ok) return true; } catch {}
    await new Promise((r) => setTimeout(r, 200));
  }
  return false;
}

const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };
let cookie = "";
async function demoLogin() {
  const r = await fetch(`${BASE}/auth/demo?as=owner`, { redirect: "manual" });
  const sc = r.headers.get("set-cookie") || "";
  cookie = sc.split(";")[0];
  return cookie.length > 0;
}
async function apiObfuscate(code, extra = {}) {
  const r = await fetch(`${BASE}/api/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ code, ...extra }),
  });
  return { status: r.status, json: await r.json() };
}
async function fetchKey(fileId, token, hwid, opts = {}) {
  const params = { file: fileId, token, hwid: hwid || "" };
  if (opts.at !== null) params.at = opts.at ?? "0";
  if (opts.stamp !== null) params.stamp = opts.stamp ?? ATTEST_STAMP;
  if (opts.geo !== null) params.geo = opts.geo ?? GEO;
  const q = new URLSearchParams(params);
  const r = await fetch(`${BASE}/api/filekey?${q}`, { headers: ROBLOX_UA });
  return { status: r.status, text: await r.text() };
}
let ATTEST_STAMP = "";
const { canonicalGeoAttest, vectorOnlyGeoAttest } = await import(join(root, "shared", "geoattest.js"));
const GEO = canonicalGeoAttest();
function runLuauFile(name, content, timeoutMs = 120000) {
  const p = join(work, name);
  writeFileSync(p, content);
  try {
    const out = execFileSync(LUAU, [p], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: (e.stdout || "") + String(e.stderr || "") };
  }
}

try {
  check("server starts", await waitUp(), serverLog.split("\n").find((l) => l.includes("listening")) || "");
  check("demo login", await demoLogin());

  const marker = "FILEKEY_MARKER_OK";
  const gen = await apiObfuscate(`print("${marker}")`);
  check("obfuscate returns offline output (no online fileKey)", gen.status === 200 && gen.json.fileKey?.mode === "embedded" && !gen.json.output.includes("/api/filekey"), JSON.stringify(gen.json.fileKey || {}));

  const { wrapSourceOnline: wrapLegacy } = await import(join(root, "shared", "wrap.js"));
  const { createFileKey: createLegacy } = await import(join(root, "shared", "filekeys.js"));
  const { generateRawKey: genRaw } = await import(join(root, "shared", "store.js"));
  const { randomBytes: rb } = await import("node:crypto");
  const { payloadStamp: stampFn } = await import(join(root, "shared", "stamp.js"));
  const fileId = rb(12).toString("hex");
  const token = genRaw();
  const legacy = wrapLegacy(`print("${marker}")`, { fileId, token, baseUrl: PUBLIC_BASE, guardPlain: "local _x=1", stamp: stampFn() });
  createLegacy({ ownerDiscordId: "demo-owner-000000000001", fileId, token, shareHex: legacy.shareHex, nonceHex: legacy.nonceHex, bindHwid: false, stamp: stampFn() });
  const output = legacy.text;
  check("legacy output embeds fileId + fetch token", output.includes(fileId) && output.includes(token));

  const { payloadStamp } = await import(join(root, "shared", "stamp.js"));
  ATTEST_STAMP = payloadStamp();
  const fk = await fetchKey(fileId, token, "HWID-TEST-1");
  const shareHex = (fk.text.match(/--SKSHARE:([0-9a-f]{64})/) || [])[1];
  const nonceHex = (fk.text.match(/--SKNONCE:([0-9a-f]{24})/) || [])[1];
  check("filekey fetch returns server share+nonce (never the full key)",
    fk.status === 200 && !!shareHex && !!nonceHex && !fk.text.includes("--SKKEY:"));

  check("static scan: no share/nonce values in output",
    !!shareHex && !output.includes(shareHex) && !output.includes(nonceHex) && !output.includes(marker),
    "share/nonce hex absent, marker not plaintext");
  check("output carries attestation (sink registration + generation stamp)",
    output.includes("_mzq4x8kv2n") && output.includes(ATTEST_STAMP) && output.includes("SKSHARE"));

  const bad = await fetchKey(fileId, "SK-AAAAAAA-BBBBBBB-CCCCCCC", "HWID-TEST-1");
  check("wrong token denied", bad.status === 404 && !bad.text.includes("--SKSHARE:"));

  const noAt = await fetchKey(fileId, token, "HWID-TEST-1", { at: null, stamp: null });
  check("fetch without attestation denied", noAt.status === 404 && !noAt.text.includes("--SKSHARE:"));
  const bitAt = await fetchKey(fileId, token, "HWID-TEST-1", { at: "4" });
  check("fetch with failed-check bitmask denied", bitAt.status === 404 && !bitAt.text.includes("--SKSHARE:"));
  const badStamp = await fetchKey(fileId, token, "HWID-TEST-1", { stamp: "0".repeat(64) });
  check("fetch with wrong stamp denied", badStamp.status === 404 && !badStamp.text.includes("--SKSHARE:"));

  const noGeo = await fetchKey(fileId, token, "HWID-TEST-1", { geo: null });
  check("fetch without geometry material denied", noGeo.status === 404 && !noGeo.text.includes("--SKSHARE:"));
  const badGeo = await fetchKey(fileId, token, "HWID-TEST-1", { geo: "v=-45,-19,-11,2;p=0.546875,0,0.578125,0" });
  check("fetch with wrong geometry vector denied", badGeo.status === 404 && !badGeo.text.includes("--SKSHARE:"));
  const badMid = await fetchKey(fileId, token, "HWID-TEST-1", { geo: "v=-45,-19,-11,1;p=0.1,0,0.578125,0" });
  check("fetch with wrong geometry midpoint denied", badMid.status === 404 && !badMid.text.includes("--SKSHARE:"));
  const vecOnly = await fetchKey(fileId, token, "HWID-TEST-1", { geo: vectorOnlyGeoAttest() });
  check("fetch with vector-only geometry (no Path2D) works", vecOnly.status === 200);
  const stillOk = await fetchKey(fileId, token, "HWID-TEST-1");
  check("valid fetch still works after a few attestation failures", stillOk.status === 200);

  const lockId = rb(12).toString("hex");
  const lockToken = genRaw();
  const lockLegacy = wrapLegacy(`print("lock")`, { fileId: lockId, token: lockToken, baseUrl: PUBLIC_BASE, guardPlain: "local _x=1", stamp: stampFn() });
  createLegacy({ ownerDiscordId: "demo-owner-000000000001", fileId: lockId, token: lockToken, shareHex: lockLegacy.shareHex, nonceHex: lockLegacy.nonceHex, bindHwid: false, stamp: stampFn() });
  for (let i = 0; i < 8; i++) await fetchKey(lockId, lockToken, "HWID-LOCK", { at: "1" });
  const lockedFetch = await fetchKey(lockId, lockToken, "HWID-LOCK");
  check("8 attestation failures lock the file fetch", lockedFetch.status === 404, `status=${lockedFetch.status}`);

  const { wrapSourceOnline } = await import(join(root, "shared", "wrap.js"));
  const { createFileKey } = await import(join(root, "shared", "filekeys.js"));
  const { generateRawKey } = await import(join(root, "shared", "store.js"));
  const { randomBytes } = await import("node:crypto");
  const execFileId = randomBytes(12).toString("hex");
  const execToken = generateRawKey();

  const stubAttest = [
    `local _sk = nil`,
    `pcall(function() _sk = _mzq4x8kv2n end)`,
    `if type(_sk) ~= "table" then pcall(function() _sk = rawget(_G, "_mzq4x8kv2n") end) end`,
    `if type(_sk) == "table" then _sk.mask = 0 _sk.total = 27 _sk.done = true end`,
  ].join("\n");
  const online = wrapSourceOnline(`print("${marker}")`, { fileId: execFileId, token: execToken, baseUrl: PUBLIC_BASE, guardPlain: stubAttest, stamp: ATTEST_STAMP });

  createFileKey({ ownerDiscordId: "demo-owner-000000000001", fileId: execFileId, token: execToken, shareHex: online.shareHex, nonceHex: online.nonceHex, bindHwid: false, stamp: ATTEST_STAMP });
  const execFk = await fetchKey(execFileId, execToken, "HWID-EXEC-1");
  check("exec record share fetch", execFk.status === 200, `status=${execFk.status}`);
  const mock = readFileSync(join(root, "tests", "exec-compare", "mock.lua"), "utf8");
  const buildExec = (respText) => [
    mock.replace("\n__ROUTES__\n", `\n    ["/api/filekey"] = ${JSON.stringify(respText)},\n`),
    online.text,
  ].join("\n");
  const goodRun = runLuauFile("filekey_good.lua", buildExec(execFk.text));
  check("online file executes in Luau (share XOR reconstruction)", goodRun.out.includes(marker), goodRun.out.split("\n").slice(-1).join("").slice(0, 100));
  const deniedRun = runLuauFile("filekey_denied.lua", buildExec("--SKERROR: unavailable"));
  check("denied fetch does NOT execute", !deniedRun.out.includes(marker));
  const tamperedText = execFk.text.replace(/--SKSHARE:([0-9a-f])/, (m, c) => `--SKSHARE:${c === "0" ? "1" : "0"}`);
  const tamperedRun = runLuauFile("filekey_tampered.lua", buildExec(tamperedText));
  check("tampered server share does NOT execute (integrity)", tamperedRun.out.includes(marker) === false);

  const bindId = rb(12).toString("hex");
  const bindToken = genRaw();
  const bindLegacy = wrapLegacy(`print("x")`, { fileId: bindId, token: bindToken, baseUrl: PUBLIC_BASE, guardPlain: "local _x=1", stamp: stampFn() });
  createLegacy({ ownerDiscordId: "demo-owner-000000000001", fileId: bindId, token: bindToken, shareHex: bindLegacy.shareHex, nonceHex: bindLegacy.nonceHex, bindHwid: true, stamp: stampFn() });
  const b1 = await fetchKey(bindId, bindToken, "HWID-AAA");
  const b2 = await fetchKey(bindId, bindToken, "HWID-BBB");
  check("HWID bind: first HWID ok, different HWID denied", b1.status === 200 && b2.status === 404, `first=${b1.status} second=${b2.status}`);

  const rv = await fetch(`${BASE}/api/files/${fileId}/revoke`, { method: "POST", headers: { Cookie: cookie } });
  const after = await fetchKey(fileId, token, "HWID-TEST-1");
  check("revoke: owner can revoke, fetch denied afterwards", rv.status === 200 && after.status === 404, `revoke=${rv.status} after=${after.status}`);
  const mine = await (await fetch(`${BASE}/api/files/mine`, { headers: { Cookie: cookie } })).json();
  check("owner file list includes generated files", Array.isArray(mine.files) && mine.files.some((f) => f.fileId === fileId && f.revoked === true));
} finally {
  server.kill("SIGTERM");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
