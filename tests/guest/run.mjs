import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const PORT = 3429;
const BASE = `http://127.0.0.1:${PORT}`;
const dataRoot = mkdtempSync(join(tmpdir(), "sk-guest-data-"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

const env = {
  ...process.env,
  PORT: String(PORT),
  SK_DATA_DIR: join(dataRoot, "scripts"),
  ALLOW_DEMO_LOGIN: "true",
  BASE_URL: BASE,
  SESSION_SECRET: "guest-test-session-secret",
  SK_KEY_SECRET: "guest-test-key-secret",
  BOT_API_TOKEN: "guest-test-bot-token",
  GUEST_RATE_LIMIT: "2",
  SAMPLE_RATE_LIMIT: "2",
  FILEKEY_MODE: "online",
};
delete env.MAX_SOURCE_BYTES;
const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/api/status`); if (r.ok) return await r.json(); } catch {}
    await sleep(250);
  }
  return null;
}

const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };
async function guestObfuscate(code) {
  const r = await fetch(`${BASE}/api/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code }),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

try {

  const status = await waitUp();
  check("server up", Boolean(status), serverLog.slice(-200));
  check("status.guestEnabled = false (account required)", status && status.guestEnabled === false && status.accountRequired === true);
  check("status.guestRateLimit.max follows GUEST_RATE_LIMIT env", status && status.guestRateLimit && status.guestRateLimit.max === 2,
    status ? `max=${status.guestRateLimit?.max}` : "");

  const rv = await fetch(`${BASE}/api/validate`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: 'print("guest")' }),
  });
  check("guest /api/validate → 401 (account required)", rv.status === 401, `status=${rv.status}`);

  const g1 = await guestObfuscate('print("guest-one")');
  check("guest /api/obfuscate #1 → 401 (account required)", g1.status === 401, `status=${g1.status} error=${g1.json.error || ""}`);
  check("guest gets no output", !g1.json.output);

  process.env.SK_DATA_DIR = join(dataRoot, "scripts");
  process.env.SK_KEY_SECRET = env.SK_KEY_SECRET;
  const { createFileKey } = await import(join(root, "shared", "filekeys.js"));
  const legacy = createFileKey({
    ownerDiscordId: "",
    shareHex: "ab".repeat(32),
    nonceHex: "cd".repeat(12),
    stamp: (await import(join(root, "shared", "stamp.js"))).payloadStamp(),
  });
  const guestFileId = legacy.fileId;
  const guestToken = legacy.token;

  const { payloadStamp } = await import(join(root, "shared", "stamp.js"));
  const { canonicalGeoAttest } = await import(join(root, "shared", "geoattest.js"));
  const fk = await fetch(`${BASE}/api/filekey?${new URLSearchParams({ file: guestFileId, token: guestToken, hwid: "", at: "0", stamp: payloadStamp(), geo: canonicalGeoAttest() })}`, { headers: ROBLOX_UA });
  const fkText = await fk.text();
  check("guest file key fetch → 200 with server share", fk.status === 200 && /--SKSHARE:[0-9a-f]{64}/.test(fkText) && !fkText.includes("--SKKEY:"), `status=${fk.status}`);
  const fkNoAt = await fetch(`${BASE}/api/filekey?${new URLSearchParams({ file: guestFileId, token: guestToken, hwid: "" })}`, { headers: ROBLOX_UA });
  check("guest file key fetch without attestation → 404", fkNoAt.status === 404, `status=${fkNoAt.status}`);

  const mineScripts = await fetch(`${BASE}/api/scripts/mine`);
  const mineFiles = await fetch(`${BASE}/api/files/mine`);
  const createScript = await fetch(`${BASE}/api/scripts`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: 'print("x")', name: "guest-should-fail" }),
  });
  check("guest /api/scripts/mine → 401", mineScripts.status === 401, `status=${mineScripts.status}`);
  check("guest /api/files/mine → 401", mineFiles.status === 401, `status=${mineFiles.status}`);
  check("guest POST /api/scripts → 401", createScript.status === 401, `status=${createScript.status}`);

  const g2 = await guestObfuscate('print("guest-two")');
  check("guest /api/obfuscate #2 → 401", g2.status === 401, `status=${g2.status}`);
  const g3 = await guestObfuscate('print("guest-three")');
  check("guest /api/obfuscate #3 → 401 (account required)",
    g3.status === 401,
    `status=${g3.status} error=${g3.json.error || ""}`);

  const sampleReq = (body) => fetch(`${BASE}/api/sample/obfuscate`, {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
  });
  const s1 = await sampleReq({ code: 'print("MY_OWN_CODE_MARKER")', preset: "performance" });
  const s1j = await s1.json().catch(() => ({}));
  check("guest sample obfuscate → 200", s1.status === 200 && typeof s1j.output === "string" && s1j.output.length > 1000,
    `status=${s1.status} error=${s1j.error || ""}`);
  check("sample endpoint ignores submitted code (fixed sample only)",
    typeof s1j.sample === "string" && s1j.sample.includes("greet") && !s1j.output.includes("MY_OWN_CODE_MARKER"));
  const s2 = await sampleReq({});
  check("guest sample #2 → 200", s2.status === 200, `status=${s2.status}`);
  const s3 = await sampleReq({});
  check("guest sample #3 → 429 (rate limit)", s3.status === 429, `status=${s3.status}`);

  const lr = await fetch(`${BASE}/auth/demo?as=owner`, { redirect: "manual" });
  const cookie = (lr.headers.get("set-cookie") || "").split(";")[0];
  check("demo login", cookie.length > 0);
  const u1 = await fetch(`${BASE}/api/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ code: 'print("user-one")' }),
  });
  const u1j = await u1.json().catch(() => ({}));
  check("logged-in /api/obfuscate → 200", u1.status === 200 && typeof u1j.output === "string" && u1j.output.includes("Obfuscated by DT//FUSCATOR v2.0"),
    `status=${u1.status} error=${u1j.error || ""}`);

  const mine = await (await fetch(`${BASE}/api/files/mine`, { headers: { Cookie: cookie } })).json();
  const ids = (mine.files || []).map((f) => f.fileId);
  check("owner list excludes guest legacy file", Boolean(guestFileId) && !ids.includes(guestFileId), `listed=${ids.length}`);
  check("offline output creates no owner filekey record", ids.length === 0);
} finally {
  server.kill("SIGTERM");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
