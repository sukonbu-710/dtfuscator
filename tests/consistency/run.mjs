import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const PORT = 3440;
const STUB_PORT = 3441;
const BASE = `http://127.0.0.1:${PORT}`;
const dataRoot = mkdtempSync(join(tmpdir(), "sk-consistency-data-"));
const SCRIPTS_DIR = join(dataRoot, "scripts");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const STUB_USERS = {
  "111": { id: 111, name: "Alice", displayName: "AliceTheGreat" },
  "222": { id: 222, name: "Bob", displayName: "Bobby" },
  "333": { id: 333, name: "Carol", displayName: "Carol" },
  "444": { id: 444, name: "Dave", displayName: "Dave" },
  "555": { id: 555, name: "Erin", displayName: "Erin" },
  "777": { id: 777, name: "Grace", displayName: "Grace" },
};
let apiDown = false;
const stub = createServer((req, res) => {
  if (apiDown) {
    req.socket.destroy();
    return;
  }
  const m = String(req.url || "").match(/^\/v1\/users\/(\d+)$/);
  const user = m ? STUB_USERS[m[1]] : null;
  if (!user) {
    res.writeHead(404, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ errors: [{ code: 404, message: "NotFound" }] }));
    return;
  }
  res.writeHead(200, { "Content-Type": "application/json" });
  res.end(JSON.stringify(user));
});
await new Promise((r) => stub.listen(STUB_PORT, "127.0.0.1", r));

const env = {
  ...process.env,
  PORT: String(PORT),
  SK_DATA_DIR: SCRIPTS_DIR,
  ALLOW_DEMO_LOGIN: "true",
  BASE_URL: BASE,
  SESSION_SECRET: "consistency-test-session-secret",
  SK_KEY_SECRET: "consistency-test-key-secret",
  BOT_API_TOKEN: "consistency-test-bot-token",
  SUPABASE_URL: "http://127.0.0.1:9",
  SUPABASE_KEY: "consistency-test-dummy",
  ROBLOX_USERS_API_BASE: `http://127.0.0.1:${STUB_PORT}`,
  GATE_SECRET: "consistency-gate-secret",
  WORKER_SHARED_SECRET: "consistency-worker-secret",
  WORKER_BASE_URL: "http://127.0.0.1:3442",
};

const { createHmac } = await import("node:crypto");
const WORKER_PORT = 3442;
const WORKER_BASE = `http://127.0.0.1:${WORKER_PORT}`;
const workerHmac = (msg) => createHmac("sha256", "consistency-gate-secret").update(msg).digest("hex");
const mockWorker = createServer(async (req, res) => {
  const send = (code, body) => { res.writeHead(code, { "Content-Type": "text/plain" }); res.end(body); };
  if (!/roblox/i.test(req.headers["user-agent"] || "")) return send(404, "not found");
  const u = new URL(req.url, WORKER_BASE);
  const ip = (req.socket.remoteAddress || "").replace(/^::ffff:/, "");
  if (u.pathname === "/sk-probe") {
    const ts = u.searchParams.get("ts") || "";
    if (!/^\d{10,16}$/.test(ts) || Math.abs(Date.now() - Number(ts)) > 30000) return send(404, "not found");
    return send(200, `--SKPROBE:${ts}.${workerHmac(`probe|${ts}`)}`);
  }
  if (u.pathname === "/sk-gate") {
    const key = (u.searchParams.get("key") || "").trim();
    if (!key) return send(200, "--SKERROR: verification failed");
    const ts = String(Date.now());
    return send(200, `--SKGATE:${ts}.${workerHmac(`${ip}|${ts}|${key}`)}`);
  }
  if (u.pathname === "/api/loader/ticket" || u.pathname.startsWith("/x/")) {
    const r = await fetch(`${BASE}${u.pathname}${u.search}`, {
      headers: { "User-Agent": req.headers["user-agent"] || "", "x-sk-worker-secret": "consistency-worker-secret", "cf-connecting-ip": ip },
    });
    return send(r.status, await r.text());
  }
  return send(404, "not found");
});
await new Promise((r) => mockWorker.listen(WORKER_PORT, "127.0.0.1", r));

const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

async function waitUp() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`${BASE}/api/status`); if (r.ok) return true; } catch {}
    await sleep(250);
  }
  return false;
}

const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };
const ALT_UA = { "User-Agent": "Roblox/Studio" };
async function login(as) {
  const r = await fetch(`${BASE}/auth/demo?as=${as}`, { redirect: "manual" });
  return (r.headers.get("set-cookie") || "").split(";")[0];
}
async function apiJson(path, cookie, body, method) {
  const r = await fetch(`${BASE}${path}`, {
    method: method || (body === undefined ? "GET" : "POST"),
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: r.status, json: await r.json().catch(() => ({})) };
}

const { fnv1a32Hex } = await import(join(root, "shared", "hash.js"));
const { canonicalGeoAttest, vectorOnlyGeoAttest } = await import(join(root, "shared", "geoattest.js"));
const GEO = canonicalGeoAttest();
async function fetchGate(key, headers = ROBLOX_UA, base = BASE) {
  const r = await fetch(`${base}/api/loader/gate?key=${encodeURIComponent(key)}`, { headers });
  const t = await r.text();
  const m = t.match(/--SKGATE:(\d+\.[0-9a-f]{64})/);
  return m ? m[1] : null;
}
async function ticket(params, headers = ROBLOX_UA) {
  const gate = await fetchGate(params.key, headers);
  const q = new URLSearchParams(gate ? { ...params, gate } : params);
  const r = await fetch(`${BASE}/api/loader/ticket?${q}`, { headers });
  return { status: r.status, text: await r.text() };
}
function ticketPath(text) {
  const m = String(text).match(/--SKTICKET:(\/x\/[0-9a-f]+)/);
  return m ? m[1] : null;
}
function chalOf(text) {
  const m = String(text).match(/--SKCHAL:([0-9a-f]+)/);
  return m ? m[1] : "";
}
function stampOf(text) {
  const m = String(text).match(/--SKSTAMP:([0-9a-f]+)/);
  return m ? m[1] : "";
}

function fullXQuery(ticketText, p) {
  const proof = fnv1a32Hex(`${chalOf(ticketText)}|${p.hwid || ""}|${p.uid || ""}`);
  return `?${new URLSearchParams({
    hwid: p.hwid || "", uid: p.uid || "", uname: p.uname || "",
    jobId: p.jobId || "", placeId: p.placeId || "", proof,
    at: "0", stamp: stampOf(ticketText), geo: GEO,
  })}`;
}
async function redeemX(path, query = "", headers = ROBLOX_UA) {
  if (!path) return { status: 0, text: "" };
  const r = await fetch(`${BASE}${path}${query}`, { headers });
  return { status: r.status, text: await r.text() };
}
async function ownerKeys(cookie, scriptId) {
  const r = await apiJson(`/api/scripts/${scriptId}/keys`, cookie);
  return r.json.keys || [];
}

const JOB = "job-1";
const ANY_PLACE = "999";

try {
  check("server up", await waitUp(), serverLog.slice(-200));

  const owner = await login("owner");
  const created = await apiJson("/api/scripts", owner, { code: 'print("cs")', name: "consistency-test" });
  const scriptId = created.json.script && created.json.script.scriptId;
  check("script created", created.status === 200 && Boolean(scriptId), `status=${created.status}`);
  const keysRes = await apiJson(`/api/scripts/${scriptId}/keys`, owner, { count: 8 });
  const raw = (keysRes.json.keys || []).map((k) => k.rawKey);
  check("8 keys issued", raw.length === 8 && raw.every(Boolean));
  for (let i = 0; i < raw.length; i++) {
    const u = await login(`cuser${i}`);
    const rd = await apiJson("/api/keys/redeem", u, { key: raw[i] });
    if (rd.json.ok !== true) check(`key${i} redeemed`, false, `status=${rd.status}`);
  }
  const keyListIds = async () => (await ownerKeys(owner, scriptId)).map((k) => k.id);
  const keyState = async (idx) => (await ownerKeys(owner, scriptId))[idx] || {};

  const P = (key, hwid, uid, uname, extra = {}) => ({ key, hwid, uid, uname, jobId: JOB, placeId: ANY_PLACE, ...extra });

  const A = { uid: "111", uname: "Alice" };
  const t1 = await ticket(P(raw[0], "HA", A.uid, A.uname));
  check("verified bind: ticket issued with SKCHAL + SKSTAMP", Boolean(ticketPath(t1.text)) && Boolean(chalOf(t1.text)) && Boolean(stampOf(t1.text)), t1.text.slice(0, 90));
  const x1 = await redeemX(ticketPath(t1.text), fullXQuery(t1.text, { hwid: "HA", ...A, jobId: JOB, placeId: ANY_PLACE }));
  check("verified bind: /x/ delivers payload", x1.text.startsWith("--SKTOKEN:"), x1.text.slice(0, 40));
  check("attestation: /x/ releases server share, never the full key",
    x1.text.includes("--SKSHARE:") && !x1.text.includes("--SKKEY:"), x1.text.slice(0, 120));
  let ks = await keyState(0);
  check("key records API-verified name",
    ks.boundUserId === "111" && ks.verifiedUserName === "Alice",
    JSON.stringify({ boundUserId: ks.boundUserId, verifiedUserName: ks.verifiedUserName }));

  const tDisp = await ticket(P(raw[1], "HB", "111", "AliceTheGreat"));
  check("displayName instead of name denied (API check)",
    !ticketPath(tDisp.text) && tDisp.text.includes("user mismatch"), tDisp.text.slice(0, 80));
  const tGhost = await ticket(P(raw[1], "HB", "999999", "Ghost"));
  check("nonexistent uid denied (API 404)",
    !ticketPath(tGhost.text) && tGhost.text.includes("user mismatch"), tGhost.text.slice(0, 80));
  const tFake = await ticket(P(raw[1], "HB", "222", "Alice"));
  check("real uid + someone else's name denied (API check)",
    !ticketPath(tFake.text) && tFake.text.includes("user mismatch"), tFake.text.slice(0, 80));
  const tBob = await ticket(P(raw[1], "HB", "222", "Bob"));
  check("correct (uid, name) pair binds", Boolean(ticketPath(tBob.text)), tBob.text.slice(0, 80));
  ks = await keyState(1);
  check("key1 verified as Bob", ks.verifiedUserName === "Bob", JSON.stringify(ks.verifiedUserName));

  const good = { hwid: "HA", ...A, jobId: JOB, placeId: ANY_PLACE };
  let t = await ticket(P(raw[0], "HA", A.uid, A.uname));
  let x = await redeemX(ticketPath(t.text), fullXQuery(t.text, { ...good, jobId: "job-2" }));
  check("redeem with different JobId denied", x.text.includes("verification failed"), x.text.slice(0, 60));
  t = await ticket(P(raw[0], "HA", A.uid, A.uname));
  x = await redeemX(ticketPath(t.text), fullXQuery(t.text, good), ALT_UA);
  check("redeem with different UA denied", x.text.includes("verification failed"), x.text.slice(0, 60));
  t = await ticket(P(raw[0], "HA", A.uid, A.uname));
  x = await redeemX(ticketPath(t.text), fullXQuery(t.text, good).replace(/proof=[0-9a-f]+/, "proof=deadbeef"));
  check("redeem with wrong proof denied", x.text.includes("verification failed"), x.text.slice(0, 60));
  t = await ticket(P(raw[0], "HA", A.uid, A.uname));
  x = await redeemX(ticketPath(t.text), `?${new URLSearchParams({ hwid: "HA", uid: A.uid, uname: A.uname, jobId: JOB, placeId: ANY_PLACE })}`);
  check("redeem without proof denied", x.text.includes("verification failed"), x.text.slice(0, 60));
  t = await ticket(P(raw[0], "HA", A.uid, A.uname));
  const pth = ticketPath(t.text);
  x = await redeemX(pth, fullXQuery(t.text, { ...good, hwid: "HX" }));
  check("redeem with different HWID denied", x.text.includes("verification failed"), x.text.slice(0, 60));
  t = await ticket(P(raw[0], "HA", A.uid, A.uname));
  const pth2 = ticketPath(t.text);
  x = await redeemX(pth2, fullXQuery(t.text, good));
  check("full correct tuple delivers", x.text.startsWith("--SKTOKEN:"), x.text.slice(0, 40));
  x = await redeemX(pth2, fullXQuery(t.text, good));
  check("second redemption denied (single-use preserved)", x.text.includes("link expired"), x.text.slice(0, 60));

  apiDown = true;
  const tDown1 = await ticket(P(raw[2], "HC", "555", "Erin"));
  check("API down: new bind still served (unverified)", Boolean(ticketPath(tDown1.text)), tDown1.text.slice(0, 80));
  const xDown1 = await redeemX(ticketPath(tDown1.text), fullXQuery(tDown1.text, { hwid: "HC", uid: "555", uname: "Erin", jobId: JOB, placeId: ANY_PLACE }));
  check("API down: payload delivered", xDown1.text.startsWith("--SKTOKEN:"), xDown1.text.slice(0, 40));
  ks = await keyState(2);
  check("API down: bound but NOT verified",
    ks.boundUserId === "555" && !ks.verifiedUserName,
    JSON.stringify({ boundUserId: ks.boundUserId, verifiedUserName: ks.verifiedUserName }));
  const tDown2 = await ticket(P(raw[0], "HA", A.uid, A.uname));
  check("API down: previously bound key still served", Boolean(ticketPath(tDown2.text)), tDown2.text.slice(0, 80));
  apiDown = false;
  const tUp = await ticket(P(raw[2], "HC", "555", "Erin"));
  check("API back: same pair served", Boolean(ticketPath(tUp.text)), tUp.text.slice(0, 80));
  ks = await keyState(2);
  check("API back: pair becomes verified", ks.verifiedUserName === "Erin", JSON.stringify(ks.verifiedUserName));

  const tBindD = await ticket(P(raw[3], "HD", "333", "Carol"));
  check("lockout key binds (Carol)", Boolean(ticketPath(tBindD.text)), tBindD.text.slice(0, 80));
  for (let i = 0; i < 8; i++) {
    await ticket(P(raw[3], "HD", "444", "Dave"));
  }
  const tLocked = await ticket(P(raw[3], "HD", "333", "Carol"));
  check("8 consecutive mismatches lock the key (correct values also denied)",
    !ticketPath(tLocked.text) && tLocked.text.includes("key temporarily locked"), tLocked.text.slice(0, 80));
  ks = await keyState(3);
  check("owner sees lock state + failure count",
    ks.deliveryLocked === true && ks.deliveryFailCount >= 8,
    JSON.stringify({ deliveryLocked: ks.deliveryLocked, deliveryFailCount: ks.deliveryFailCount }));
  const ids = await keyListIds();
  const ors = await apiJson(`/api/scripts/${scriptId}/keys/${ids[3]}/reset-hwid`, owner, {});
  check("owner reset clears lock", ors.json.ok === true, `status=${ors.status}`);
  const tAfterReset = await ticket(P(raw[3], "HD", "333", "Carol"));
  check("after reset, correct values work again", Boolean(ticketPath(tAfterReset.text)), tAfterReset.text.slice(0, 80));
  ks = await keyState(3);
  check("counter cleared after reset + success",
    ks.deliveryLocked === false && ks.deliveryFailCount === 0,
    JSON.stringify({ deliveryLocked: ks.deliveryLocked, deliveryFailCount: ks.deliveryFailCount }));

  await ticket(P(raw[4], "HE", "777", "Grace"));
  for (let i = 0; i < 7; i++) await ticket(P(raw[4], "HE", "444", "Dave"));
  const tMid = await ticket(P(raw[4], "HE", "777", "Grace"));
  check("7 fails → success works (counter reset)", Boolean(ticketPath(tMid.text)), tMid.text.slice(0, 80));
  for (let i = 0; i < 7; i++) await ticket(P(raw[4], "HE", "444", "Dave"));
  const tEnd = await ticket(P(raw[4], "HE", "777", "Grace"));
  check("7 more fails → still not locked", Boolean(ticketPath(tEnd.text)), tEnd.text.slice(0, 80));

  const created2 = await apiJson("/api/scripts", owner, { code: 'print("cp")', name: "place-test", allowedPlaceId: 123456 });
  const s2 = created2.json.script || {};
  check("script created with allowedPlaceId", s2.allowedPlaceId === 123456, JSON.stringify(s2.allowedPlaceId));
  const k2res = await apiJson(`/api/scripts/${s2.scriptId}/keys`, owner, { count: 1 });
  const rawP = (k2res.json.keys || [])[0]?.rawKey;
  const up = await login("puser");
  await apiJson("/api/keys/redeem", up, { key: rawP });
  const tPlaceOk = await ticket(P(rawP, "HP", "111", "Alice", { placeId: "123456" }));
  check("matching PlaceId: ticket issued", Boolean(ticketPath(tPlaceOk.text)), tPlaceOk.text.slice(0, 80));
  const xPlaceOk = await redeemX(ticketPath(tPlaceOk.text), fullXQuery(tPlaceOk.text, { hwid: "HP", uid: "111", uname: "Alice", jobId: JOB, placeId: "123456" }));
  check("matching PlaceId: payload delivered", xPlaceOk.text.startsWith("--SKTOKEN:"), xPlaceOk.text.slice(0, 40));
  const tPlaceBad = await ticket(P(rawP, "HP", "111", "Alice", { placeId: "999" }));
  check("wrong PlaceId: ticket denied (place mismatch)",
    !ticketPath(tPlaceBad.text) && tPlaceBad.text.includes("place mismatch"), tPlaceBad.text.slice(0, 80));
  const plBad = await fetch(`${BASE}/api/loader/payload?${new URLSearchParams(P(rawP, "HP", "111", "Alice", { placeId: "999" }))}`, { headers: ROBLOX_UA });
  const plBadText = await plBad.text();
  check("wrong PlaceId: payload endpoint denied", plBadText.includes("place mismatch"), plBadText.slice(0, 60));
  const plOk = await fetch(`${BASE}/api/loader/payload?${new URLSearchParams(P(rawP, "HP", "111", "Alice", { placeId: "123456" }))}`, { headers: ROBLOX_UA });
  const plOkText = await plOk.text();
  check("matching PlaceId: payload endpoint delivers", plOkText.startsWith("--SKTOKEN:"), plOkText.slice(0, 40));

  const put1 = await apiJson(`/api/scripts/${scriptId}`, owner, { allowedPlaceId: 777001 }, "PUT");
  check("PUT sets allowedPlaceId", put1.json.script && put1.json.script.allowedPlaceId === 777001, `status=${put1.status}`);
  const tPutBad = await ticket(P(raw[5], "HF", "111", "Alice", { placeId: "1" }));
  check("after PUT: wrong place denied", !ticketPath(tPutBad.text) && tPutBad.text.includes("place mismatch"), tPutBad.text.slice(0, 80));
  const tPutOk = await ticket(P(raw[5], "HF", "111", "Alice", { placeId: "777001" }));
  check("after PUT: allowed place served", Boolean(ticketPath(tPutOk.text)), tPutOk.text.slice(0, 80));
  const put2 = await apiJson(`/api/scripts/${scriptId}`, owner, { allowedPlaceId: null }, "PUT");
  check("PUT clears allowedPlaceId", put2.json.script && put2.json.script.allowedPlaceId === null, `status=${put2.status}`);
  const tPutClear = await ticket(P(raw[5], "HF", "111", "Alice", { placeId: "1" }));
  check("after clear: any place served", Boolean(ticketPath(tPutClear.text)), tPutClear.text.slice(0, 80));

  const created3 = await apiJson("/api/scripts", owner, { code: 'print("ck")', name: "keyless-test", keyless: true, allowedPlaceId: 123456 });
  const s3 = created3.json.script || {};
  const KP = (extra = {}) => ({ key: s3.scriptId, hwid: "KH", jobId: JOB, placeId: "123456", ...extra });
  const tk1 = await ticket(KP());
  check("keyless: ticket issued with SKCHAL", Boolean(ticketPath(tk1.text)) && Boolean(chalOf(tk1.text)), tk1.text.slice(0, 90));
  const xk1 = await redeemX(ticketPath(tk1.text), fullXQuery(tk1.text, { hwid: "KH", jobId: JOB, placeId: "123456" }));
  check("keyless: full tuple redeem delivers", xk1.text.startsWith("--SKTOKEN:"), xk1.text.slice(0, 40));
  const tkBadPlace = await ticket(KP({ placeId: "999" }));
  check("keyless: wrong PlaceId denied", !ticketPath(tkBadPlace.text) && tkBadPlace.text.includes("place mismatch"), tkBadPlace.text.slice(0, 80));
  const tkJob = await ticket(KP());
  const xkJob = await redeemX(ticketPath(tkJob.text), fullXQuery(tkJob.text, { hwid: "KH", jobId: "job-2", placeId: "123456" }));
  check("keyless: wrong JobId at redeem denied", xkJob.text.includes("verification failed"), xkJob.text.slice(0, 60));
  for (let i = 0; i < 10; i++) {
    const tkF = await ticket(KP());
    await redeemX(ticketPath(tkF.text), fullXQuery(tkF.text, { hwid: "KH", jobId: JOB, placeId: "123456" }).replace(/proof=[0-9a-f]+/, "proof=deadbeef"));
  }
  const tkAfter = await ticket(KP());
  const xkAfter = await redeemX(ticketPath(tkAfter.text), fullXQuery(tkAfter.text, { hwid: "KH", jobId: JOB, placeId: "123456" }));
  check("keyless: no lockout after 10 failed redeems", xkAfter.text.startsWith("--SKTOKEN:"), xkAfter.text.slice(0, 40));

  const G = { hwid: "HG", uid: "111", uname: "Alice", jobId: JOB, placeId: ANY_PLACE };
  const tBind6 = await ticket(P(raw[6], G.hwid, G.uid, G.uname));
  const xBind6 = await redeemX(ticketPath(tBind6.text), fullXQuery(tBind6.text, G));
  check("attestation: valid bitmask+stamp redeem delivers with share",
    xBind6.text.startsWith("--SKTOKEN:") && xBind6.text.includes("--SKSHARE:"), xBind6.text.slice(0, 40));
  const noAttestQuery = (tt) => fullXQuery(tt.text, G).replace(/&at=0&stamp=[0-9a-f]+/, "");

  const t8 = [];
  for (let i = 0; i < 8; i++) t8.push(await ticket(P(raw[6], G.hwid, G.uid, G.uname)));
  check("8 tickets issued for attestation failure runs", t8.every((tt) => Boolean(ticketPath(tt.text))));

  for (let i = 0; i < 3; i++) {
    const xx = await redeemX(ticketPath(t8[i].text), noAttestQuery(t8[i]));
    check(`attestation missing #${i + 1} → generic refusal, no share`,
      xx.text.includes("verification failed") && !xx.text.includes("--SKSHARE") && !xx.text.includes("--SKTOKEN"),
      xx.text.slice(0, 60));
  }
  ks = await keyState(6);
  check("attestation failures counted for owner (attestFailCount=3)",
    ks.attestFailCount === 3, JSON.stringify({ attestFailCount: ks.attestFailCount, deliveryFailCount: ks.deliveryFailCount }));

  const xBit = await redeemX(ticketPath(t8[3].text), fullXQuery(t8[3].text, G).replace("&at=0", "&at=8"));
  check("failed-check bitmask refused generically (no detail leak)",
    xBit.text.includes("verification failed") && !/attest|stamp|bitmask/i.test(xBit.text), xBit.text.slice(0, 60));
  const xStamp = await redeemX(ticketPath(t8[4].text), fullXQuery(t8[4].text, G).replace(/stamp=[0-9a-f]+/, "stamp=deadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeefdeadbeef"));
  check("stamp mismatch refused generically", xStamp.text.includes("verification failed"), xStamp.text.slice(0, 60));
  const xMal = await redeemX(ticketPath(t8[5].text), fullXQuery(t8[5].text, G).replace("&at=0", "&at=x"));
  check("malformed bitmask refused generically", xMal.text.includes("verification failed"), xMal.text.slice(0, 60));

  for (let i = 6; i < 8; i++) {
    await redeemX(ticketPath(t8[i].text), noAttestQuery(t8[i]));
  }
  ks = await keyState(6);
  check("8 attestation failures lock the key",
    ks.deliveryLocked === true && ks.attestFailCount >= 8,
    JSON.stringify({ deliveryLocked: ks.deliveryLocked, attestFailCount: ks.attestFailCount }));
  const tLocked6 = await ticket(P(raw[6], G.hwid, G.uid, G.uname));
  check("locked key: ticket also refused",
    !ticketPath(tLocked6.text) && tLocked6.text.includes("key temporarily locked"), tLocked6.text.slice(0, 80));

  const tkNoAt = await ticket(KP());
  const xkNoAt = await redeemX(ticketPath(tkNoAt.text), fullXQuery(tkNoAt.text, { hwid: "KH", jobId: JOB, placeId: "123456" }).replace(/&at=0&stamp=[0-9a-f]+/, ""));
  check("keyless: redeem without attestation refused", xkNoAt.text.includes("verification failed"), xkNoAt.text.slice(0, 60));
  const tkOkAfter = await ticket(KP());
  const xkOkAfter = await redeemX(ticketPath(tkOkAfter.text), fullXQuery(tkOkAfter.text, { hwid: "KH", jobId: JOB, placeId: "123456" }));
  check("keyless: valid attestation still delivers (no lockout)", xkOkAfter.text.startsWith("--SKTOKEN:"), xkOkAfter.text.slice(0, 40));

  const G7 = { hwid: "HGG", uid: "111", uname: "Alice", jobId: JOB, placeId: ANY_PLACE };
  const tBind7 = await ticket(P(raw[7], G7.hwid, G7.uid, G7.uname));
  const xBind7 = await redeemX(ticketPath(tBind7.text), fullXQuery(tBind7.text, G7));
  check("geometry: canonical values deliver with share",
    xBind7.text.startsWith("--SKTOKEN:") && xBind7.text.includes("--SKSHARE:"), xBind7.text.slice(0, 40));
  const geoCases = [];
  for (let i = 0; i < 4; i++) geoCases.push(await ticket(P(raw[7], G7.hwid, G7.uid, G7.uname)));
  check("4 tickets issued for geometry failure runs", geoCases.every((tt) => Boolean(ticketPath(tt.text))));
  const xNoGeo = await redeemX(ticketPath(geoCases[0].text), fullXQuery(geoCases[0].text, G7).replace(/&geo=[^&]*/, ""));
  check("geometry missing → generic refusal, no share",
    xNoGeo.text.includes("verification failed") && !xNoGeo.text.includes("--SKSHARE"), xNoGeo.text.slice(0, 60));
  const xBadVec = await redeemX(ticketPath(geoCases[1].text), fullXQuery(geoCases[1].text, G7).replace(/geo=[^&]*/, `geo=${encodeURIComponent("v=-44,-19,-11,1;p=0.546875,0,0.578125,0")}`));
  check("geometry wrong vector value → generic refusal (no detail leak)",
    xBadVec.text.includes("verification failed") && !/geo|vector|path2d/i.test(xBadVec.text), xBadVec.text.slice(0, 60));
  const xBadMid = await redeemX(ticketPath(geoCases[2].text), fullXQuery(geoCases[2].text, G7).replace(/geo=[^&]*/, `geo=${encodeURIComponent("v=-45,-19,-11,1;p=0.9,0,0.578125,0")}`));
  check("geometry wrong midpoint → generic refusal", xBadMid.text.includes("verification failed"), xBadMid.text.slice(0, 60));
  ks = await keyState(7);
  check("geometry failures counted as attestation failures (attestFailCount=3)",
    ks.attestFailCount === 3, JSON.stringify({ attestFailCount: ks.attestFailCount }));
  const xVecOnly = await redeemX(ticketPath(geoCases[3].text), fullXQuery(geoCases[3].text, G7).replace(/geo=[^&]*/, `geo=${encodeURIComponent(vectorOnlyGeoAttest())}`));
  check("geometry vector-only (Path2D unavailable) still delivers",
    xVecOnly.text.startsWith("--SKTOKEN:"), xVecOnly.text.slice(0, 40));

  const tReset7 = await ticket(P(raw[7], G7.hwid, G7.uid, G7.uname));
  check("ticket after geometry failures still issued", Boolean(ticketPath(tReset7.text)), tReset7.text.slice(0, 80));
  ks = await keyState(7);
  check("successful ticket issuance resets geometry failure count", ks.attestFailCount === 0, JSON.stringify({ attestFailCount: ks.attestFailCount }));

  {

    const created2 = await apiJson("/api/scripts", owner, { code: 'print("gate")', name: "gate-test" });
    const scriptId2 = created2.json.script && created2.json.script.scriptId;
    const keys2 = await apiJson(`/api/scripts/${scriptId2}/keys`, owner, { count: 1 });
    const key2 = (keys2.json.keys || [])[0].rawKey;
    const uGate = await login("gateuser");
    const rdGate = await apiJson("/api/keys/redeem", uGate, { key: key2 });
    check("gate: dedicated key redeemed", rdGate.json.ok === true);
    const G = { hwid: "HG", uid: "777", uname: "Grace" };
    const gp = P(key2, G.hwid, G.uid, G.uname);
    const rawTicket = async (params, headers = ROBLOX_UA, base = BASE) => {
      const r = await fetch(`${base}/api/loader/ticket?${new URLSearchParams(params)}`, { headers });
      return { status: r.status, text: await r.text() };
    };

    const tNoGate = await rawTicket(gp);
    check("gate: ticket without gate refused (generic)", tNoGate.text.includes("--SKERROR: verification failed"), tNoGate.text.slice(0, 60));

    const tBadGate = await rawTicket({ ...gp, gate: "123.deadbeef" });
    check("gate: malformed gate refused", tBadGate.text.includes("verification failed"), tBadGate.text.slice(0, 60));

    {
      const now = Date.now();
      let freshAccepted = 0;
      let expiredRefused = 0;
      for (const ipForm of ["127.0.0.1", "::ffff:127.0.0.1"]) {
        const mk = (ts) => `${ts}.${createHmac("sha256", "consistency-gate-secret").update(`${ipForm}|${ts}|${key2}`).digest("hex")}`;
        const tFresh = await rawTicket({ ...gp, gate: mk(now) });
        if (ticketPath(tFresh.text)) freshAccepted++;
        const tExp = await rawTicket({ ...gp, gate: mk(now - 60000) });
        if (tExp.text.includes("verification failed")) expiredRefused++;
      }
      check("gate: crafted fresh gate accepted for the server's IP form", freshAccepted === 1, `freshAccepted=${freshAccepted}`);
      check("gate: expired gate refused", expiredRefused === 2, `expiredRefused=${expiredRefused}`);
    }

    {
      const g2 = await fetchGate(key2, ROBLOX_UA, "http://127.0.0.2:3440");
      check("gate: gate issued via 127.0.0.2", Boolean(g2));
      const tWrongIp = await rawTicket({ ...gp, gate: g2 });
      check("gate: wrong-IP gate refused", tWrongIp.text.includes("verification failed"), tWrongIp.text.slice(0, 60));
    }

    {
      const ts = String(Date.now());
      const r = await fetch(`${BASE}/api/loader/probe?ts=${ts}`, { headers: ROBLOX_UA });
      const t = await r.text();
      const expect = `--SKPROBE:${ts}.${createHmac("sha256", "consistency-gate-secret").update(`probe|${ts}`).digest("hex")}`;
      check("gate: probe returns signed response", t === expect, t.slice(0, 40));
      const rStale = await fetch(`${BASE}/api/loader/probe?ts=${Date.now() - 120000}`, { headers: ROBLOX_UA });
      check("gate: stale probe ts rejected", rStale.status === 404, `status=${rStale.status}`);
    }

    {
      const wg = await fetch(`${WORKER_BASE}/sk-gate?key=${encodeURIComponent(key2)}`, { headers: ROBLOX_UA });
      const wgText = await wg.text();
      const wgm = wgText.match(/--SKGATE:(\d+\.[0-9a-f]{64})/);
      check("worker: gate issued", Boolean(wgm), wgText.slice(0, 40));
      const wt = await fetch(`${WORKER_BASE}/api/loader/ticket?${new URLSearchParams({ ...gp, gate: wgm[1] })}`, { headers: ROBLOX_UA });
      const wtText = await wt.text();
      const wPath = ticketPath(wtText);
      check("worker: ticket issued via proxy", Boolean(wPath), wtText.slice(0, 60));
      const wx = await fetch(`${WORKER_BASE}${wPath}${fullXQuery(wtText, { ...G, jobId: JOB, placeId: ANY_PLACE })}`, { headers: ROBLOX_UA });
      const wxText = await wx.text();
      check("worker: redemption via proxy delivers payload", wxText.startsWith("--SKTOKEN:"), wxText.slice(0, 40));
    }

    {
      const forged = { ...ROBLOX_UA, "x-sk-worker-secret": "wrong-secret", "cf-connecting-ip": "10.9.9.9" };
      const realGate = await fetchGate(key2, ROBLOX_UA);
      const tForgedOk = await rawTicket({ ...gp, gate: realGate }, forged);
      check("worker: forged header ignored (real-IP gate still passes)", Boolean(ticketPath(tForgedOk.text)), tForgedOk.text.slice(0, 60));
      const ts = String(Date.now());
      const cfGate = `${ts}.${createHmac("sha256", "consistency-gate-secret").update(`10.9.9.9|${ts}|${key2}`).digest("hex")}`;
      const tForgedBad = await rawTicket({ ...gp, gate: cfGate }, forged);
      check("worker: forged header does not make CF-IP gate pass", tForgedBad.text.includes("verification failed"), tForgedBad.text.slice(0, 60));
    }

    {
      const { execFileSync } = await import("node:child_process");
      const { writeFileSync, readFileSync: readFs } = await import("node:fs");
      const LUAU = process.env.LUAU || "luau";
      const { generateBootstrapLoader, BOOTSTRAP_HEADER } = await import(join(root, "shared", "loader.js"));
      const { encryptForDelivery } = await import(join(root, "shared", "wrap.js"));
      const { newChaChaMaterial } = await import(join(root, "shared", "chacha.js"));
      const { encryptGuard, guardTicketLines } = await import(join(root, "shared", "guard.js"));
      const { randomBytes } = await import("node:crypto");
      const MARKER = "DUALPATH_OK";
      const token = "TESTTOKEN1234567";
      const payloadBody = `if __SK_TOKEN ~= "${token}" then return end\nprint("${MARKER}")`;
      const material = newChaChaMaterial();
      const enc = encryptForDelivery(payloadBody, material, `dtfuscator-delivery-v2|${token}`);
      const nonceHex = material.nonce.toString("hex");
      const localShare = randomBytes(32);
      const serverShare = Buffer.alloc(32);
      for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
      const payloadText = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${serverShare.toString("hex")}\n--SKNONCE:${nonceHex}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n${enc.body}`;
      const attestStub = `if type(_mzq4x8kv2n) == "table" then _mzq4x8kv2n.mask = 0 _mzq4x8kv2n.total = 27 _mzq4x8kv2n.done = true end`;
      const guardLines = guardTicketLines(encryptGuard(attestStub, localShare, "cd".repeat(32)));
      const ticketText = `--SKTICKET:/x/test1\n--SKKEY:${localShare.toString("hex")}\n--SKNONCE:${nonceHex}\n--SKCHAL:0123456789abcdeffedcba9876543210\n--SKSTAMP:${"cd".repeat(32)}\n${guardLines.join("\n")}`;
      const gateText = `--SKGATE:1700000000000.${"a".repeat(64)}`;
      const baseMock = readFs(join(root, "tests", "exec-compare", "mock.lua"), "utf8");
      const dualMock = baseMock.replace(/HttpGet = function\(self, url\)[\s\S]*?end,/, `HttpGet = function(self, url)
        local u = tostring(url)
        local pts = u:match("/sk%-probe%?ts=(%d+)") or u:match("/api/loader/probe%?ts=(%d+)")
        if pts then
            local host = u:match("^https?://([^/]+)") or ""
            return "--SKPROBE:" .. pts .. "." .. ((_probeSigs or {})[host] or "0")
        end
        local base = u:gsub("%?.*$", "")
        if _gateFailFirst and base == _gateUrl then
            _gateCalls = (_gateCalls or 0) + 1
            if _gateCalls == 1 then return "garbage" end
        end
        local r = _routes[base]
        if r == nil then error("no route: " .. base) end
        return r
    end,`);
      const luaStr = (v) => JSON.stringify(v);
      const runCase = (name, { workerBaseUrl, probeSigs, gateFailFirst, workerRoutes, originRoutes }) => {
        const routes = { ...workerRoutes, ...originRoutes };
        const routeLines = Object.entries(routes).map(([k, v]) => `    [${luaStr(k)}] = ${luaStr(v)},`).join("\n");
        const mockFilled = dualMock.replace("\n__ROUTES__\n", () => "\n" + routeLines + "\n");
        const prelude = [
          `_probeSigs = { ${Object.entries(probeSigs).map(([h, sg]) => `[${luaStr(h)}] = ${luaStr(sg)}`).join(", ")} }`,
          `_gateFailFirst = ${gateFailFirst ? "true" : "false"}`,
          `_gateUrl = ${luaStr("https://origin.test/api/loader/gate")}`,

          `do local _env = getfenv(0) local _origG = _G _G = setmetatable({}, { __index = function(_, k) local v = _env[k] if v ~= nil then return v end return _origG[k] end, __newindex = function(_, k, v) _env[k] = v end }) end`,
          `script_key = "testscriptid0001"`,
        ].join("\n");
        const bootstrap = generateBootstrapLoader({ baseUrl: "https://origin.test", workerBaseUrl });
        const code = mockFilled + "\n" + prelude + "\n" + (bootstrap.startsWith(BOOTSTRAP_HEADER + "\n\n") ? bootstrap.slice(BOOTSTRAP_HEADER.length + 2) : bootstrap);
        const file = join(dataRoot, `dual_${name}.lua`);
        writeFileSync(file, code);
        try {
          const out = execFileSync(LUAU, [file], { encoding: "utf8", timeout: 60000 });
          return out.includes(MARKER);
        } catch { return false; }
      };
      const sigA = "a".repeat(64);
      const sigB = "b".repeat(64);
      const goodOrigin = {
        "https://origin.test/api/loader/gate": gateText,
        "https://origin.test/api/loader/ticket": ticketText,
        "https://origin.test/x/test1": payloadText,
      };
      const trapWorker = {
        "https://worker.test/sk-gate": gateText,
        "https://worker.test/api/loader/ticket": "--SKERROR: worker reached",
        "https://worker.test/x/test1": "--SKERROR: worker reached",
      };
      const goodWorker = {
        "https://worker.test/sk-gate": gateText,
        "https://worker.test/api/loader/ticket": ticketText,
        "https://worker.test/x/test1": payloadText,
      };
      const trapOrigin = {
        "https://origin.test/api/loader/gate": gateText,
        "https://origin.test/api/loader/ticket": "--SKERROR: origin reached",
        "https://origin.test/x/test1": "--SKERROR: origin reached",
      };
      check("dualpath: probe alive -> worker path executes",
        runCase("alive", { workerBaseUrl: "https://worker.test", probeSigs: { "worker.test": sigA, "origin.test": sigA }, gateFailFirst: false, workerRoutes: goodWorker, originRoutes: trapOrigin }));
      check("dualpath: forged probe (sig mismatch) -> node path executes",
        runCase("forged", { workerBaseUrl: "https://worker.test", probeSigs: { "worker.test": sigA, "origin.test": sigB }, gateFailFirst: false, workerRoutes: trapWorker, originRoutes: goodOrigin }));
      check("dualpath: worker dies at gate -> node fallback executes",
        runCase("midfail", { workerBaseUrl: "https://worker.test", probeSigs: { "worker.test": sigA, "origin.test": sigA }, gateFailFirst: false, workerRoutes: { "https://worker.test/sk-gate": "garbage", ...trapWorker }, originRoutes: goodOrigin }));
      check("dualpath: stale first gate on node path -> one retry executes",
        runCase("retry", { workerBaseUrl: "", probeSigs: {}, gateFailFirst: true, workerRoutes: {}, originRoutes: goodOrigin }));
      check("dualpath: probe absent (no worker configured) -> node path executes",
        runCase("noworker", { workerBaseUrl: "", probeSigs: {}, gateFailFirst: false, workerRoutes: {}, originRoutes: goodOrigin }));
    }
  }

  {
    const { computeStage2Chain } = await import(join(root, "shared", "stage2.js"));
    const createdS2 = await apiJson("/api/scripts", owner, { code: 'print("s2")', name: "stage2-test" });
    const s2ScriptId = createdS2.json.script && createdS2.json.script.scriptId;
    const keysS2 = await apiJson(`/api/scripts/${s2ScriptId}/keys`, owner, { count: 1 });
    const keyS2 = (keysS2.json.keys || [])[0].rawKey;
    const uS2 = await login("stage2user");
    const rdS2 = await apiJson("/api/keys/redeem", uS2, { key: keyS2 });
    check("stage2: dedicated key redeemed", rdS2.json.ok === true);
    const s2State = async () => (await ownerKeys(owner, s2ScriptId))[0] || {};
    const S2 = { hwid: "HS2", uid: "777", uname: "Grace", jobId: JOB, placeId: ANY_PLACE };
    const stage2Of = (text) => {
      const m = String(text).match(/--SKSTAGE2:([0-9a-f]+):([0-9a-f]+)/);
      return m ? { id: m[1], nonce: m[2] } : null;
    };
    let lastTicket = null;
    const redeemS2 = async () => {
      const t = await ticket(P(keyS2, S2.hwid, S2.uid, S2.uname));
      lastTicket = t;
      return redeemX(ticketPath(t.text), fullXQuery(t.text, S2));
    };
    const reportS2 = async (sess, overrides = {}) => {
      const chain = overrides.chain !== undefined ? overrides.chain : computeStage2Chain(stampOf(lastTicket.text), sess.nonce, 0);
      const mask = overrides.mask !== undefined ? overrides.mask : "0";
      const hwid = overrides.hwid !== undefined ? overrides.hwid : S2.hwid;
      const proof = overrides.proof !== undefined ? overrides.proof : fnv1a32Hex(`${sess.id}|${hwid}|${chain}`);
      const r = await fetch(`${BASE}/api/loader/stage2?${new URLSearchParams({ id: sess.id, mask, chain, hwid, proof })}`, { headers: ROBLOX_UA });
      return { status: r.status, text: await r.text() };
    };
    const x1 = await redeemS2();
    const sess1 = stage2Of(x1.text);
    check("stage2: redemption delivers and issues a stage-2 session",
      x1.text.startsWith("--SKTOKEN:") && Boolean(sess1), x1.text.slice(0, 60));
    const rOk = await reportS2(sess1);
    check("stage2: correct chain report gets generic OK", rOk.text === "--SKOK", rOk.text.slice(0, 40));
    let s2ks = await s2State();
    check("stage2: correct chain is not recorded as failure", s2ks.attestFailCount === 0, JSON.stringify({ attestFailCount: s2ks.attestFailCount }));
    const rDup = await reportS2(sess1);
    s2ks = await s2State();
    check("stage2: duplicate report ignored", rDup.text === "--SKOK" && s2ks.attestFailCount === 0, JSON.stringify({ attestFailCount: s2ks.attestFailCount }));
    const x2 = await redeemS2();
    const sess2 = stage2Of(x2.text);
    const goodChain2 = computeStage2Chain(stampOf(lastTicket.text), sess2.nonce, 0);
    const wrongChain = String((Number(goodChain2) + 1) % 268435456);
    const rWrong = await reportS2(sess2, { chain: wrongChain });
    s2ks = await s2State();
    check("stage2: wrong chain recorded as attestation failure",
      rWrong.text === "--SKOK" && s2ks.attestFailCount === 1, JSON.stringify({ attestFailCount: s2ks.attestFailCount }));

    const x3 = await redeemS2();
    const sess3 = stage2Of(x3.text);
    const rMask = await reportS2(sess3, { mask: "8" });
    s2ks = await s2State();
    check("stage2: nonzero mask recorded as attestation failure",
      rMask.text === "--SKOK" && s2ks.attestFailCount === 1, JSON.stringify({ attestFailCount: s2ks.attestFailCount }));
    const rUnknown = await reportS2({ id: "f".repeat(64), nonce: "0".repeat(32) });
    s2ks = await s2State();
    check("stage2: unknown session silently OK, nothing recorded",
      rUnknown.text === "--SKOK" && s2ks.attestFailCount === 1, JSON.stringify({ attestFailCount: s2ks.attestFailCount }));
    const x4 = await redeemS2();
    const sess4 = stage2Of(x4.text);
    const rBadProof = await reportS2(sess4, { proof: "deadbeef" });
    const rAfterBad = await reportS2(sess4);
    s2ks = await s2State();
    check("stage2: bad proof ignored and session remains usable",
      rBadProof.text === "--SKOK" && rAfterBad.text === "--SKOK" && s2ks.attestFailCount === 0, JSON.stringify({ attestFailCount: s2ks.attestFailCount }));
    const x5 = await redeemS2();
    check("stage2: redemption without any report still delivers (old clients unaffected)",
      x5.text.startsWith("--SKTOKEN:"), x5.text.slice(0, 40));
    const rUa = await fetch(`${BASE}/api/loader/stage2?id=${"f".repeat(64)}&mask=0&chain=0&hwid=x&proof=y`, { headers: { "User-Agent": "Mozilla/5.0" } });
    check("stage2: non-Roblox UA rejected", rUa.status === 404, `status=${rUa.status}`);
  }

  {
    const { computeStage2Chain, computeBeatChain } = await import(join(root, "shared", "stage2.js"));
    const createdHB = await apiJson("/api/scripts", owner, { code: 'print("hb")', name: "heartbeat-test" });
    const hbScriptId = createdHB.json.script && createdHB.json.script.scriptId;
    const keysHB = await apiJson(`/api/scripts/${hbScriptId}/keys`, owner, { count: 1 });
    const keyHB = (keysHB.json.keys || [])[0].rawKey;
    const uHB = await login("heartbeatuser");
    const rdHB = await apiJson("/api/keys/redeem", uHB, { key: keyHB });
    check("heartbeat: dedicated key redeemed", rdHB.json.ok === true);
    const hbState = async () => (await ownerKeys(owner, hbScriptId))[0] || {};
    const HB = { hwid: "HHB", uid: "777", uname: "Grace", jobId: JOB, placeId: ANY_PLACE };
    const stage2Of = (text) => {
      const m = String(text).match(/--SKSTAGE2:([0-9a-f]+):([0-9a-f]+)/);
      return m ? { id: m[1], nonce: m[2] } : null;
    };
    let hbTicket = null;
    const redeemHB = async () => {
      const t = await ticket(P(keyHB, HB.hwid, HB.uid, HB.uname));
      hbTicket = t;
      return redeemX(ticketPath(t.text), fullXQuery(t.text, HB));
    };
    const reportHB = async (sess, { beat, chain, mask = "0", codes } = {}) => {
      const proof = fnv1a32Hex(`${sess.id}|${HB.hwid}|${chain}`);
      const q = { id: sess.id, mask, chain, hwid: HB.hwid, proof };
      if (beat !== undefined) q.beat = String(beat);
      if (codes) q.codes = codes;
      const r = await fetch(`${BASE}/api/loader/stage2?${new URLSearchParams(q)}`, { headers: ROBLOX_UA });
      return { status: r.status, text: await r.text() };
    };
    const x = await redeemHB();
    const sess = stage2Of(x.text);
    check("heartbeat: redemption issues a session", x.text.startsWith("--SKTOKEN:") && Boolean(sess), x.text.slice(0, 60));
    const chain0 = computeStage2Chain(stampOf(hbTicket.text), sess.nonce, 0);
    const rS2 = await reportHB(sess, { chain: chain0 });
    let ks = await hbState();
    check("heartbeat: stage2 report ok, nothing counted", rS2.text === "--SKOK" && ks.attestFailCount === 0, JSON.stringify({ attestFailCount: ks.attestFailCount }));
    const c1 = computeBeatChain(chain0, sess.nonce, 1);
    await reportHB(sess, { beat: 1, chain: c1 });
    ks = await hbState();
    check("heartbeat: correct beat 1 not counted", ks.attestFailCount === 0, JSON.stringify({ attestFailCount: ks.attestFailCount }));
    await reportHB(sess, { beat: 1, chain: c1 });
    ks = await hbState();
    check("heartbeat: duplicate beat 1 ignored", ks.attestFailCount === 0, JSON.stringify({ attestFailCount: ks.attestFailCount }));
    const c3 = computeBeatChain(chain0, sess.nonce, 3);
    await reportHB(sess, { beat: 3, chain: c3 });
    ks = await hbState();
    check("heartbeat: missed beat 2 not punished (gap accepted)", ks.attestFailCount === 0, JSON.stringify({ attestFailCount: ks.attestFailCount }));
    const wrongC4 = String((Number(computeBeatChain(chain0, sess.nonce, 4)) + 1) % 268435456);
    await reportHB(sess, { beat: 4, chain: wrongC4 });
    ks = await hbState();
    check("heartbeat: wrong-chain beat counted toward lockout", ks.attestFailCount === 1, JSON.stringify({ attestFailCount: ks.attestFailCount }));
    const c5 = computeBeatChain(chain0, sess.nonce, 5);
    const rB5 = await reportHB(sess, { beat: 5, chain: c5, codes: "canary" });
    ks = await hbState();
    check("heartbeat: canary-only beat (mask 0) not counted", rB5.text === "--SKOK" && ks.attestFailCount === 1, JSON.stringify({ attestFailCount: ks.attestFailCount }));
    const xNext = await redeemHB();
    check("heartbeat: next redemption unaffected (beats never gate delivery)",
      xNext.text.startsWith("--SKTOKEN:"), xNext.text.slice(0, 40));
  }

  {
    const { loaderFileName, loaderFilePath } = await import(join(root, "shared", "loader.js"));
    const createdLF = await apiJson("/api/scripts", owner, { code: 'print("lf")', name: "loaderfile-test", keyless: true });
    const lfId = createdLF.json.script && createdLF.json.script.scriptId;
    check("loaderfile: keyless script created", Boolean(lfId));
    const lfName = loaderFileName(lfId);
    check("loaderfile: name is 32 hex chars", /^[a-f0-9]{32}$/.test(lfName), lfName);
    const legacy = await fetch(`${BASE}/loader`, { headers: ROBLOX_UA });
    const legacyText = await legacy.text();
    const viaFile = await fetch(`${BASE}${loaderFilePath(lfId)}`, { headers: ROBLOX_UA });
    const viaFileText = await viaFile.text();
    check("loaderfile: new path serves bootstrap with Roblox UA", viaFile.status === 200, `status=${viaFile.status}`);
    check("loaderfile: body is byte-identical to /loader", viaFileText === legacyText, `${viaFileText.length} vs ${legacyText.length} bytes`);
    check("loaderfile: bootstrap carries the DT header (dt mode)", viaFileText.startsWith("--[==[SK]==]") && !viaFileText.includes("Luarmor"));
    const unknown = await fetch(`${BASE}/files/v4/loaders/${"0".repeat(32)}.lua`, { headers: ROBLOX_UA });
    check("loaderfile: unknown name is 404", unknown.status === 404, `status=${unknown.status}`);
    const malformed = await fetch(`${BASE}/files/v4/loaders/not-a-name.lua`, { headers: ROBLOX_UA });
    check("loaderfile: malformed name is 404", malformed.status === 404, `status=${malformed.status}`);
    const noUa = await fetch(`${BASE}${loaderFilePath(lfId)}`);
    const pageText = await noUa.text();
    check("loaderfile: non-Roblox UA gets the DT HTML page (dt mode)",
      noUa.status === 200 && (noUa.headers.get("content-type") || "").includes("text/html") && pageText.includes("<title>DT // FUSCATOR | Loadstring</title>") && !pageText.includes("Luarmor"), `status=${noUa.status}`);
    check("loaderfile: page shows this script's own loadstring URL",
      pageText.includes(`${BASE}/files/v4/loaders/${lfName}.lua`));
    check("loaderfile: page uses the placeholder key line (DT format)",
      pageText.includes('script_key = "KEY";') && pageText.includes("-- Protected by DT // FUSCATOR [obfuscator.jp]"));
    check("loaderfile: page is the DT page (doctype + hint line)",
      pageText.startsWith("<!doctypehtml>") && pageText.includes("Contents can not be displayed on browser • https://obfuscator.jp/"));
    check("loaderfile: page contains no payload or ticket material",
      !pageText.includes("--SKTOKEN") && !pageText.includes("--SKKEY") && !pageText.includes("payloadPad"));
    const legacyPage = await fetch(`${BASE}/loader`);
    const legacyPageText = await legacyPage.text();
    check("loaderfile: legacy /loader also serves the HTML page to browsers",
      legacyPage.status === 200 && legacyPageText.includes("<title>DT // FUSCATOR | Loadstring</title>") && legacyPageText.includes(`${BASE}/loader`), `status=${legacyPage.status}`);
    const gl = await apiJson(`/api/scripts/${lfId}/loader`, owner);
    const snippet = gl.json.loaderCode || "";
    check("loaderfile: Get Script snippet uses the per-script file URL",
      snippet.includes(`loadstring(game:HttpGet("${BASE}/files/v4/loaders/${lfName}.lua"))()`), snippet.split("\n").slice(0, 5).join(" | "));
    check("loaderfile: snippet header is the display domain", snippet.startsWith("-- Protected by DT // FUSCATOR [obfuscator.jp]"));
  }

} finally {
  server.kill("SIGTERM");
  stub.close();
  mockWorker.close();
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
