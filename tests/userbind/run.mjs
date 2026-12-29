import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const PORT = 3437;
const BASE = `http://127.0.0.1:${PORT}`;
const dataRoot = mkdtempSync(join(tmpdir(), "sk-userbind-data-"));
const SCRIPTS_DIR = join(dataRoot, "scripts");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

const env = {
  ...process.env,
  PORT: String(PORT),
  SK_DATA_DIR: SCRIPTS_DIR,
  ALLOW_DEMO_LOGIN: "true",
  BASE_URL: BASE,
  SESSION_SECRET: "userbind-test-session-secret",
  SK_KEY_SECRET: "userbind-test-key-secret",
  BOT_API_TOKEN: "userbind-test-bot-token",

  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_KEY: "userbind-test-dummy",

  ROBLOX_USERS_API_BASE: "http://127.0.0.1:9",
};
const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/api/status`); if (r.ok) return true; } catch {}
    await sleep(250);
  }
  return false;
}

const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };
async function login(as) {
  const r = await fetch(`${BASE}/auth/demo?as=${as}`, { redirect: "manual" });
  return (r.headers.get("set-cookie") || "").split(";")[0];
}
async function apiJson(path, cookie, body) {
  const r = await fetch(`${BASE}${path}`, {
    method: body === undefined ? "GET" : "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}
async function ticket(params) {
  const gr = await fetch(`${BASE}/api/loader/gate?key=${encodeURIComponent(params.key)}`, { headers: ROBLOX_UA });
  const gt = await gr.text();
  const gm = gt.match(/--SKGATE:(\d+\.[0-9a-f]{64})/);
  const q = new URLSearchParams(gm ? { ...params, gate: gm[1] } : params);
  const r = await fetch(`${BASE}/api/loader/ticket?${q}`, { headers: ROBLOX_UA });
  return { status: r.status, text: await r.text() };
}
function ticketPath(text) {
  const m = String(text).match(/--SKTICKET:(\/x\/[0-9a-f]+)/);
  return m ? m[1] : null;
}
const { fnv1a32Hex } = await import(join(root, "shared", "hash.js"));
const { canonicalGeoAttest } = await import(join(root, "shared", "geoattest.js"));
const GEO = canonicalGeoAttest();
function chalOf(text) {
  const m = String(text).match(/--SKCHAL:([0-9a-f]+)/);
  return m ? m[1] : "";
}
function stampOf(text) {
  const m = String(text).match(/--SKSTAMP:([0-9a-f]+)/);
  return m ? m[1] : "";
}

function fullXQuery(ticketText, { hwid, uid, uname, jobId = "", placeId = "" }) {
  const proof = fnv1a32Hex(`${chalOf(ticketText)}|${hwid}|${uid}`);
  return `?${new URLSearchParams({ hwid, uid, uname, jobId, placeId, proof, at: "0", stamp: stampOf(ticketText), geo: GEO })}`;
}
async function redeemX(path, query = "") {
  if (!path) return { status: 0, text: "" };
  const r = await fetch(`${BASE}${path}${query}`, { headers: ROBLOX_UA });
  return { status: r.status, text: await r.text() };
}
async function ownerKeys(cookie, scriptId) {
  const r = await apiJson(`/api/scripts/${scriptId}/keys`, cookie);
  return r.json.keys || [];
}

try {
  check("server up", await waitUp(), serverLog.slice(-200));

  const owner = await login("owner");
  const created = await apiJson("/api/scripts", owner, { code: 'print("ub")', name: "userbind-test" });
  const scriptId = created.json.script && created.json.script.scriptId;
  check("script created", created.status === 200 && Boolean(scriptId), `status=${created.status}`);
  const keysRes = await apiJson(`/api/scripts/${scriptId}/keys`, owner, { count: 2 });
  const [rawKey1, rawKey2] = (keysRes.json.keys || []).map((k) => k.rawKey);
  check("2 keys issued", Boolean(rawKey1) && Boolean(rawKey2));

  const user2 = await login("user2");
  const user3 = await login("user3");
  const rd1 = await apiJson("/api/keys/redeem", user2, { key: rawKey1 });
  const rd2 = await apiJson("/api/keys/redeem", user3, { key: rawKey2 });
  check("key1 redeemed by user2", rd1.json.ok === true, `status=${rd1.status}`);
  check("key2 redeemed by user3", rd2.json.ok === true, `status=${rd2.status}`);

  const ALICE = { uid: "111", uname: "Alice" };

  const t1 = await ticket({ key: rawKey1, hwid: "H1", ...ALICE });
  const p1 = ticketPath(t1.text);
  check("first run (identity A) issues ticket", Boolean(p1), t1.text.slice(0, 80));
  const x1 = p1 ? await redeemX(p1, fullXQuery(t1.text, { hwid: "H1", ...ALICE })) : { text: "" };
  check("first run /x/ delivers payload", x1.text.startsWith("--SKTOKEN:"), x1.text.slice(0, 40));

  const t2 = await ticket({ key: rawKey1, hwid: "H1", ...ALICE });
  check("second run same identity OK", Boolean(ticketPath(t2.text)), t2.text.slice(0, 80));
  const t2b = await ticket({ key: rawKey1, hwid: "H1", uid: "111", uname: "ALICE" });
  check("username comparison is case-insensitive", Boolean(ticketPath(t2b.text)), t2b.text.slice(0, 80));

  const t3 = await ticket({ key: rawKey1, hwid: "H1", uid: "222", uname: "Alice" });
  check("different UserId denied (user mismatch)",
    !ticketPath(t3.text) && t3.text.includes("user mismatch"), t3.text.slice(0, 80));

  const t4 = await ticket({ key: rawKey1, hwid: "H1", uid: "111", uname: "Alicia" });
  check("different username denied (user mismatch)",
    !ticketPath(t4.text) && t4.text.includes("user mismatch"), t4.text.slice(0, 80));

  const t5 = await ticket({ key: rawKey1, hwid: "H2", ...ALICE });
  check("different HWID denied (hwid mismatch)",
    !ticketPath(t5.text) && t5.text.includes("hwid mismatch"), t5.text.slice(0, 80));

  const t6 = await ticket({ key: rawKey1, hwid: "H1" });
  check("no identity against bound key denied",
    !ticketPath(t6.text) && t6.text.includes("user mismatch"), t6.text.slice(0, 80));

  const t7a = await ticket({ key: rawKey1, hwid: "H1", ...ALICE });
  const x7a = await redeemX(ticketPath(t7a.text));
  check("/x/ without identity denied", x7a.text.includes("user mismatch"), x7a.text.slice(0, 60));
  const t7b = await ticket({ key: rawKey1, hwid: "H1", ...ALICE });
  const x7b = await redeemX(ticketPath(t7b.text), "?uid=999&uname=Alice");
  check("/x/ with wrong uid denied", x7b.text.includes("user mismatch"), x7b.text.slice(0, 60));
  const t7c = await ticket({ key: rawKey1, hwid: "H1", ...ALICE });
  const x7c = await redeemX(ticketPath(t7c.text), fullXQuery(t7c.text, { hwid: "H1", ...ALICE }));
  check("/x/ with matching identity delivers", x7c.text.startsWith("--SKTOKEN:"), x7c.text.slice(0, 40));

  const plOk = await fetch(`${BASE}/api/loader/payload?${new URLSearchParams({ key: rawKey1, hwid: "H1", ...ALICE })}`, { headers: ROBLOX_UA });
  const plOkText = await plOk.text();
  check("payload endpoint: matching identity delivers", plOkText.startsWith("--SKTOKEN:"), plOkText.slice(0, 40));
  const plBad = await fetch(`${BASE}/api/loader/payload?${new URLSearchParams({ key: rawKey1, hwid: "H1", uid: "222", uname: "Alice" })}`, { headers: ROBLOX_UA });
  const plBadText = await plBad.text();
  check("payload endpoint: wrong uid denied, no payload",
    !plBadText.includes("--SKTOKEN:") && plBadText.includes("invalid key"), plBadText.slice(0, 60));
  const rawOk = await fetch(`${BASE}/api/scripts/${scriptId}/raw?${new URLSearchParams({ key: rawKey1, hwid: "H1", ...ALICE })}`, { headers: ROBLOX_UA });
  check("raw endpoint: matching identity → 200", rawOk.status === 200, `status=${rawOk.status}`);
  const rawBad = await fetch(`${BASE}/api/scripts/${scriptId}/raw?${new URLSearchParams({ key: rawKey1, hwid: "H1", uid: "222", uname: "Alice" })}`, { headers: ROBLOX_UA });
  check("raw endpoint: wrong uid → 404", rawBad.status === 404, `status=${rawBad.status}`);

  let list = await ownerKeys(owner, scriptId);
  const k1 = list[0] || {};
  check("owner key list shows bound identity",
    k1.userBound === true && k1.boundUserId === "111" && k1.boundUserName === "Alice" && k1.hwidBound === true,
    JSON.stringify({ userBound: k1.userBound, boundUserId: k1.boundUserId, boundUserName: k1.boundUserName }));

  const rs = await apiJson(`/api/scripts/${scriptId}/reset-hwid`, user2, {});
  check("user reset ok and message mentions Roblox user binding",
    rs.json.ok === true && String(rs.json.message || "").includes("Robloxユーザー"),
    `status=${rs.status} message=${rs.json.message || rs.json.error || ""}`);
  const t10 = await ticket({ key: rawKey1, hwid: "H9", uid: "333", uname: "Carol" });
  check("after user reset, different identity can bind", Boolean(ticketPath(t10.text)), t10.text.slice(0, 80));
  list = await ownerKeys(owner, scriptId);
  check("rebound to Carol (333) + H9",
    (list[0] || {}).boundUserId === "333" && (list[0] || {}).boundUserName === "Carol",
    JSON.stringify(list[0] || {}));

  const keyId1 = (list[0] || {}).id;
  const ors = await apiJson(`/api/scripts/${scriptId}/keys/${keyId1}/reset-hwid`, owner, {});
  check("owner reset ok", ors.json.ok === true, `status=${ors.status}`);
  const t11 = await ticket({ key: rawKey1, hwid: "H9", uid: "444", uname: "Dave" });
  check("after owner reset, another identity binds", Boolean(ticketPath(t11.text)), t11.text.slice(0, 80));

  const t12a = await ticket({ key: rawKey2, hwid: "H5" });
  check("unbound key without identity is served", Boolean(ticketPath(t12a.text)), t12a.text.slice(0, 80));
  list = await ownerKeys(owner, scriptId);
  const k2a = list[1] || {};
  check("still user-unbound after no-identity run (HWID bound)",
    k2a.hwidBound === true && k2a.userBound === false, JSON.stringify({ hwidBound: k2a.hwidBound, userBound: k2a.userBound }));
  const t12b = await ticket({ key: rawKey2, hwid: "H5", uid: "555", uname: "Erin" });
  check("later run with identity lazy-binds", Boolean(ticketPath(t12b.text)), t12b.text.slice(0, 80));
  list = await ownerKeys(owner, scriptId);
  check("key2 now bound to Erin (555)",
    (list[1] || {}).boundUserId === "555" && (list[1] || {}).boundUserName === "Erin");

  const recFile = join(SCRIPTS_DIR, `${scriptId}.json`);
  const rec = JSON.parse(readFileSync(recFile, "utf8"));
  const recKey2 = (rec.keys || [])[1];
  delete recKey2.boundUserId;
  delete recKey2.boundUserName;
  writeFileSync(recFile, JSON.stringify(rec, null, 2));
  const t13 = await ticket({ key: rawKey2, hwid: "H5", uid: "777", uname: "Grace" });
  check("legacy record (no identity fields) loads and lazy-binds",
    Boolean(ticketPath(t13.text)), t13.text.slice(0, 80));
  list = await ownerKeys(owner, scriptId);
  check("key2 rebound to Grace (777) from legacy record",
    (list[1] || {}).boundUserId === "777" && (list[1] || {}).boundUserName === "Grace");

  const kl = await apiJson("/api/scripts", owner, { code: 'print("kl")', name: "userbind-keyless", keyless: true });
  const klId = kl.json.script && kl.json.script.scriptId;
  const tk1 = await ticket({ key: klId });
  check("keyless delivery without identity", Boolean(ticketPath(tk1.text)), tk1.text.slice(0, 80));
  const tk2 = await ticket({ key: klId, uid: "888", uname: "Anyone" });
  check("keyless delivery ignores identity params", Boolean(ticketPath(tk2.text)), tk2.text.slice(0, 80));

  const { generateBootstrapLoader } = await import(join(root, "shared", "loader.js"));
  const boot = generateBootstrapLoader({ baseUrl: BASE });
  check("bootstrap collects LocalPlayer identity",
    boot.includes("_lp.UserId") && boot.includes("_lp.Name"));
  check("bootstrap sends uid/uname on ticket AND /x/ requests",
    boot.includes("/api/loader/ticket?key=") && boot.includes("&uid=") && (boot.match(/&uname=/g) || []).length >= 2);
  check("bootstrap sends jobId/placeId and answers the SKCHAL challenge",
    (boot.match(/&jobId=/g) || []).length >= 2 && (boot.match(/&placeId=/g) || []).length >= 2 &&
    boot.includes("SKCHAL") && boot.includes("&proof="));
  check("bootstrap runs attestation and sends bitmask+stamp, consumes SKSHARE",
    boot.includes("_mzq4x8kv2n") && boot.includes("&at=") && boot.includes("&stamp=") &&
    boot.includes("SKSTAMP") && boot.includes("_hdr.SHARE"));
} finally {
  server.kill("SIGTERM");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
