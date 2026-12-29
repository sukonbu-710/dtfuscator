import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

const MASTER = "keyshare-test-master-0123456789abcdef";
const ID = "0123456789abcdef01234567";
const ID2 = "89abcdef0123456789abcdef";
const TOKEN = "fedcba9876543210fedcba9876543210";

const ks = await import(join(root, "shared", "keyshare.js"));

const k2a = ks.deriveShareKey({ kind: "oneoff-max", id: ID, secret: TOKEN }, MASTER);
const k2b = ks.deriveShareKey({ kind: "oneoff-max", id: ID, secret: TOKEN }, MASTER);
check("derive: 32バイト", k2a.length === 32);
check("derive: 決定性", k2a.equals(k2b));
check("derive: kind差で変わる", !k2a.equals(ks.deriveShareKey({ kind: "oneoff-perf", id: ID, secret: TOKEN }, MASTER)));
check("derive: id差で変わる", !k2a.equals(ks.deriveShareKey({ kind: "oneoff-max", id: ID2, secret: TOKEN }, MASTER)));
check("derive: secret差で変わる", !k2a.equals(ks.deriveShareKey({ kind: "oneoff-max", id: ID, secret: ID }, MASTER)));
check("derive: master差で変わる", !k2a.equals(ks.deriveShareKey({ kind: "oneoff-max", id: ID, secret: TOKEN }, MASTER + "x")));
check("derive: loader-perf は secret=id", ks.deriveShareKey({ kind: "loader-perf", id: ID, secret: ID }, MASTER).length === 32);

const seg = ks.pathSegment({ kind: "oneoff-max", id: ID }, MASTER);
check("pathSegment: 16桁hex", /^[a-f0-9]{16}$/.test(seg));
check("pathSegment: 決定性", seg === ks.pathSegment({ kind: "oneoff-max", id: ID }, MASTER));
check("pathSegment: kind/id差で変わる",
  seg !== ks.pathSegment({ kind: "oneoff-perf", id: ID }, MASTER) &&
  seg !== ks.pathSegment({ kind: "oneoff-max", id: ID2 }, MASTER));

const nowSec = Math.floor(Date.now() / 1000);
const chal = ks.issueChallenge({ kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
check("challenge: 形式 exp.nonce.sig", /^\d+\.[a-f0-9]{32}\.[a-f0-9]{32}$/.test(chal));
check("challenge: exp = now+120", Number(chal.split(".")[0]) === nowSec + 120);
const v1 = ks.verifyChallenge(chal, { kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
check("challenge: 検証成功", v1.ok === true && v1.nonce === chal.split(".")[1]);
const vReplay = ks.verifyChallenge(chal, { kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
check("challenge: リプレイ拒否", vReplay.ok === false && vReplay.reason === "REPLAY");

const chalExp = ks.issueChallenge({ kind: "oneoff-max", id: ID }, { master: MASTER, nowSec: nowSec - 1000 });
const vExp = ks.verifyChallenge(chalExp, { kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
check("challenge: 期限切れ拒否", vExp.ok === false && vExp.reason === "EXPIRED");

const chal2 = ks.issueChallenge({ kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
const tampered = chal2.slice(0, -1) + (chal2.endsWith("0") ? "1" : "0");
const vTamper = ks.verifyChallenge(tampered, { kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
check("challenge: 改変拒否", vTamper.ok === false && vTamper.reason === "BAD_SIG");

const chal3 = ks.issueChallenge({ kind: "oneoff-max", id: ID }, { master: MASTER, nowSec });
check("challenge: kind不一致拒否",
  ks.verifyChallenge(chal3, { kind: "oneoff-perf", id: ID }, { master: MASTER, nowSec }).ok === false);
check("challenge: id不一致拒否",
  ks.verifyChallenge(chal3, { kind: "oneoff-max", id: ID2 }, { master: MASTER, nowSec }).ok === false);
check("challenge: 形式不正拒否",
  ks.verifyChallenge("garbage", { kind: "oneoff-max", id: ID }, { master: MASTER, nowSec }).ok === false);

function luaFnvHex(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = ((h ^ s.charCodeAt(i)) >>> 0) * 16777619 % 4294967296;
  }
  return h.toString(16).padStart(8, "0");
}
function luaFnvNum(s) {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h = ((h ^ s.charCodeAt(i)) >>> 0) * 16777619 % 4294967296;
  }
  return h;
}

function luaPad(nonce, hwid, uid, jobId, placeId) {
  let x = luaFnvNum(`${nonce}|${hwid}|${uid}|${jobId}|${placeId}`);
  const out = [];
  for (let i = 0; i < 32; i++) {
    x = (1103515245 * x + 12345) % 2147483648;
    out.push(Math.floor(x / 8388608));
  }
  return Buffer.from(out);
}

const ctx = { nonce: "a".repeat(32), hwid: "HWID-TEST-1", uid: "123456", jobId: "job-abc", placeId: "987654" };
check("proof: Lua再現と一致", ks.proofHex(ctx) === luaFnvHex(`${ctx.nonce}|${ctx.hwid}|${ctx.uid}|${ctx.jobId}`));
check("proof: verify 成功/失敗",
  ks.verifyProof(ks.proofHex(ctx), ctx) === true &&
  ks.verifyProof("00000000", ctx) === false);
check("maskPad: Lua再現と一致", ks.maskPad(ctx).equals(luaPad(ctx.nonce, ctx.hwid, ctx.uid, ctx.jobId, ctx.placeId)));

const masked = ks.applyMask(k2a, ctx);
check("mask: 元と異なる", !masked.equals(k2a));
check("mask/unmask: 往復一致", ks.applyMask(masked, ctx).equals(k2a));
check("mask: タプル差で変わる", !ks.applyMask(k2a, { ...ctx, placeId: "111" }).equals(masked));

const resp = ks.buildShareResponse(
  { kind: "oneoff-max", id: ID, secret: TOKEN, ...ctx }, MASTER);
check("share応答: maskedHex 64桁", /^[a-f0-9]{64}$/.test(resp.maskedHex));
check("share応答: unmask で K2 復元",
  ks.applyMask(Buffer.from(resp.maskedHex, "hex"), ctx).equals(k2a));
check("share応答: check = FNV(maskedHex|id)",
  resp.check === luaFnvHex(`${resp.maskedHex}|${ID}`));

check("endpoints: dt既定",
  JSON.stringify(ks.endpointsList("dt", null, "")) === JSON.stringify([
    "https://obfuscator.jp",
    "https://sk-obfuscator-16865-9mn2i.puratya.com",
    "https://api.luarmor.fun",
  ]));
check("endpoints: luarmor既定",
  JSON.stringify(ks.endpointsList("luarmor", null, "")) === JSON.stringify([
    "https://api.luarmor.fun",
    "https://obfuscator.jp",
    "https://sk-obfuscator-16865-9mn2i.puratya.com",
  ]));
check("endpoints: baseUrl が無ければ先頭へ追加",
  ks.endpointsList("dt", "https://example.com/", "")[0] === "https://example.com");
check("endpoints: baseUrl が既定にあれば重複しない",
  ks.endpointsList("dt", "https://obfuscator.jp", "").length === 3);
check("endpoints: override 上書き＋重複除去＋末尾スラッシュ除去",
  JSON.stringify(ks.endpointsList("dt", null, "https://a.example/, https://b.example, https://a.example")) ===
  JSON.stringify(["https://a.example", "https://b.example"]));
check("endpoints: override 時も baseUrl 先頭追加",
  ks.endpointsList("dt", "https://base.example", "https://a.example")[0] === "https://base.example");

const PORT = 3471;
const BASE = `http://127.0.0.1:${PORT}`;
const dataDir = mkdtempSync(join(tmpdir(), "sk-keyshare-test-"));
const env = {
  ...process.env,
  PORT: String(PORT),
  SK_DATA_DIR: join(dataDir, "scripts"),
  BASE_URL: BASE,
  SESSION_SECRET: "keyshare-test-session-secret-0123456789",
  SK_KEY_SECRET: MASTER,
  BOT_API_TOKEN: "keyshare-test-bot-token-0123456789",
};
const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));

const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };
async function get(path, headers = ROBLOX_UA) {
  const r = await fetch(`${BASE}${path}`, { headers });
  return { status: r.status, text: await r.text() };
}

try {
  let up = false;
  for (let i = 0; i < 60; i++) {
    try {
      const r = await fetch(`${BASE}/api/status`);
      if (r.ok) { up = true; break; }
    } catch {   }
    await new Promise((r) => setTimeout(r, 250));
  }
  check("統合: サーバー起動", up);
  if (!up) throw new Error("server did not start:\n" + serverLog.slice(-2000));

  const tuple = { hwid: "HWID-TEST-1", uid: "123456", uname: "Tester", jobId: "job-abc", placeId: "987654" };
  const qs = (obj) => new URLSearchParams(obj).toString();

  async function fetchShare(kind, id, extra) {
    const c = await get(`/api/keyshare/challenge?${qs({ kind, id })}`);
    const m = c.text.match(/^--SKCHAL:(.+)$/m);
    if (!m) return { status: c.status, text: c.text, challenge: null };
    const challenge = m[1].trim();
    const nonce = challenge.split(".")[1];
    const proof = luaFnvHex(`${nonce}|${tuple.hwid}|${tuple.uid}|${tuple.jobId}`);
    const f = await get(`/api/keyshare?${qs({ kind, id, ...tuple, chal: challenge, proof, ...extra })}`);
    return { ...f, challenge, nonce };
  }

  const ok1 = await fetchShare("oneoff-max", ID, { token: TOKEN });
  check("統合: oneoff 取得 200", ok1.status === 200, ok1.text.slice(0, 80));
  const shareM = ok1.text.match(/^--SKSHARE:([a-f0-9]{64})$/m);
  const checkM = ok1.text.match(/^--SKCHECK:([a-f0-9]{8})$/m);
  check("統合: SKSHARE/SKCHECK 行", Boolean(shareM && checkM));
  check("統合: canary 注記行（末尾）",
    ok1.text.trimEnd().endsWith("-- DT // FUSCATOR: key material for the licensed script only."));
  if (shareM && checkM) {
    const unmasked = ks.applyMask(Buffer.from(shareM[1], "hex"), { nonce: ok1.nonce, ...tuple });
    check("統合: unmask が導出 K2 と一致", unmasked.equals(k2a));
    check("統合: check 一致", checkM[1] === luaFnvHex(`${shareM[1]}|${ID}`));
  }

  const proof1 = luaFnvHex(`${ok1.nonce}|${tuple.hwid}|${tuple.uid}|${tuple.jobId}`);
  const replay = await get(`/api/keyshare?${qs({ kind: "oneoff-max", id: ID, token: TOKEN, ...tuple, chal: ok1.challenge, proof: proof1 })}`);
  check("統合: リプレイは 404 unavailable",
    replay.status === 404 && replay.text === "--SKERROR: unavailable");

  const c2 = await get(`/r/${seg}?${qs({ m: "c", kind: "oneoff-max", id: ID })}`);
  const chal2m = c2.text.match(/^--SKCHAL:(.+)$/m);
  check("統合: /r/ チャレンジ 200", c2.status === 200 && Boolean(chal2m));
  if (chal2m) {
    const nonce2 = chal2m[1].trim().split(".")[1];
    const proof2 = luaFnvHex(`${nonce2}|${tuple.hwid}|${tuple.uid}|${tuple.jobId}`);
    const f2 = await get(`/r/${seg}?${qs({ m: "f", kind: "oneoff-max", id: ID, token: TOKEN, ...tuple, chal: chal2m[1].trim(), proof: proof2 })}`);
    const share2 = f2.text.match(/^--SKSHARE:([a-f0-9]{64})$/m);
    check("統合: /r/ 鍵取得 200＋K2一致",
      f2.status === 200 && Boolean(share2) &&
      ks.applyMask(Buffer.from(share2[1], "hex"), { nonce: nonce2, ...tuple }).equals(k2a));
  }

  const wrongSeg = seg === "0".repeat(16) ? "1".repeat(16) : "0".repeat(16);
  const dc = await get(`/r/${wrongSeg}?${qs({ m: "c", kind: "oneoff-max", id: ID })}`);
  check("統合: seg不一致チャレンジは 404 unavailable",
    dc.status === 404 && dc.text === "--SKERROR: unavailable");
  const df = await get(`/r/${wrongSeg}?${qs({ m: "f", kind: "oneoff-max", id: ID, token: TOKEN, ...tuple, chal: "1." + "a".repeat(32) + "." + "b".repeat(32), proof: "00000000" })}`);
  check("統合: seg不一致鍵取得は 404 unavailable",
    df.status === 404 && df.text === "--SKERROR: unavailable");

  const badToken = await fetchShare("oneoff-max", ID, { token: "xyz" });
  check("統合: トークン形式不正は 404", badToken.status === 404 && badToken.text === "--SKERROR: unavailable");
  const badKind = await get(`/api/keyshare/challenge?${qs({ kind: "nope", id: ID })}`);
  check("統合: kind不正は 404", badKind.status === 404);
  const noUa = await get(`/api/keyshare/challenge?${qs({ kind: "oneoff-max", id: ID })}`, { "User-Agent": "curl/8" });
  check("統合: Roblox UA 以外は 404", noUa.status === 404);
  const badLoaderKey = await fetchShare("loader-perf", ID, { key: "DT-INVALID-KEY" });
  check("統合: loader-perf 不正キーは 404", badLoaderKey.status === 404);

  const luaChal = await get(`/api/keyshare/challenge?${qs({ kind: "loader-perf", id: ID })}`,
    { ...ROBLOX_UA, Host: "api.luarmor.fun" });
  check("統合: luarmor ホストで keyshare 許可", luaChal.status === 200 && luaChal.text.startsWith("--SKCHAL:"));
  const luaR = await get(`/r/${ks.pathSegment({ kind: "loader-perf", id: ID }, MASTER)}?${qs({ m: "c", kind: "loader-perf", id: ID })}`,
    { ...ROBLOX_UA, Host: "api.luarmor.fun" });
  check("統合: luarmor ホストで /r/ 許可", luaR.status === 200 && luaR.text.startsWith("--SKCHAL:"));

  const botRes = await fetch(`${BASE}/api/bot/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-bot-api-token": env.BOT_API_TOKEN },
    body: JSON.stringify({
      code: "print('hi')",
      preset: "performance",
      antiAi: false,
      userId: "keyshare-test-user",
      userName: "tester",
    }),
  });
  const botBody = await botRes.json().catch(() => ({}));
  check("統合: AntiAI 常時ON（antiAi:false 無視）",
    botRes.status === 200 && botBody.antiAi === true && typeof botBody.output === "string" && botBody.output.length > 0,
    `status=${botRes.status}`);
} finally {
  server.kill("SIGTERM");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
