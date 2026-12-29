import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dataRoot = mkdtempSync(join(tmpdir(), "sk-merged-data-"));
const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function boot(port, extraEnv, removeKeys = []) {
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    SK_DATA_DIR: join(dataRoot, `scripts-${port}`),
    ALLOW_DEMO_LOGIN: "true",
    BASE_URL: `http://127.0.0.1:${port}`,
    SESSION_SECRET: "merged-test-session-secret",
    SK_KEY_SECRET: "merged-test-key-secret",
    FILEKEY_MODE: "online",
    ...extraEnv,
  };
  for (const k of removeKeys) delete env[k];
  const child = spawn("node", ["start.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  const state = { child, log: "" };
  child.stdout.on("data", (d) => (state.log += d));
  child.stderr.on("data", (d) => (state.log += d));
  return state;
}

async function waitStatus(port, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const r = await fetch(`http://127.0.0.1:${port}/api/status`);
      if (r.ok) return await r.json();
    } catch {}
    await sleep(250);
  }
  return null;
}

async function waitLog(state, needle, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (state.log.includes(needle)) return true;
    if (state.child.exitCode !== null) return state.log.includes(needle);
    await sleep(250);
  }
  return state.log.includes(needle);
}

console.log("== Boot A: no Discord credentials, BOT_API_TOKEN/WEB_API_BASE_URL unset ==");
const a = boot(3431, { LUARMOR_BOT_TOKEN: "invalid.luarmor.token" }, ["DISCORD_BOT_TOKEN", "DISCORD_CLIENT_ID", "DISCORD_GUILD_ID", "BOT_API_TOKEN", "WEB_API_BASE_URL", "SERVICE_MODE"]);
try {
  const status = await waitStatus(3431);
  check("A1: /api/status responds", Boolean(status));
  check("A2: Bot API enabled via generated token", status?.botApiEnabled === true);
  check("A: merged mode logged", a.log.includes("統合モード"), "");
  check("A: token generation logged (value never printed)", a.log.includes("この起動専用の一時トークン"));
  check("A: loopback base logged", a.log.includes("loopback"));
  check("A: dt mode logged (default)", a.log.includes("SERVICE_MODE=dt"));
  check("A: luarmor bot NOT started in dt mode even with a token set",
    a.log.includes("SERVICE_MODE=dt のため") && !a.log.includes("[SK Luarmor Bot] Discord へのログインに失敗しました"));

  const top = await fetch("http://127.0.0.1:3431/");
  const topText = await top.text();
  check("A3: index page serves with JP branding", top.ok && topText.includes("DT // FUSCATOR") && !topText.includes("Luarmor"));

  const obf = await fetch("http://127.0.0.1:3431/api/obfuscate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: 'print("merged-hello")' }),
  });
  const obfBody = await obf.json().catch(() => ({}));
  check("A4: guest /api/obfuscate works", obf.ok && typeof obfBody.output === "string" && obfBody.output.length > 0);

  const loaderOk = await fetch("http://127.0.0.1:3431/loader", { headers: ROBLOX_UA });
  check("A5: /loader 200 with Roblox UA", loaderOk.ok);
  const loaderNg = await fetch("http://127.0.0.1:3431/loader");
  const loaderNgText = await loaderNg.text();
  check("A5: /loader serves DT HTML page without Roblox UA (dt mode)",
    loaderNg.status === 200 && (loaderNg.headers.get("content-type") || "").includes("text/html") && loaderNgText.includes("<title>DT // FUSCATOR | Loadstring</title>"));

  const ticket = await fetch("http://127.0.0.1:3431/api/loader/ticket?key=bogus-key", { headers: ROBLOX_UA });
  const ticketText = await ticket.text();
  check("A6: /api/loader/ticket returns --SKERROR for bad key", ticket.ok && ticketText.startsWith("--SKERROR"));

  const fk = await fetch("http://127.0.0.1:3431/api/filekey?file=nope&token=nope", { headers: ROBLOX_UA });
  check("A7: /api/filekey 404 for unknown file", fk.status === 404);

  const noTok = await fetch("http://127.0.0.1:3431/api/bot/guild-config/__ping__");
  check("A8: Bot API without token header is 401", noTok.status === 401);

  check(
    "A9: bot child exit is logged by the supervisor",
    await waitLog(a, "Bot プロセスが終了しました", 20_000)
  );
  check(
    "A9: bot child printed its credentials-missing error",
    a.log.includes("DISCORD_BOT_TOKEN と DISCORD_CLIENT_ID が必要です")
  );
  check(
    "A10: supervisor schedules a restart for the bot",
    await waitLog(a, "再起動します", 20_000)
  );
  check("A10: process still alive", a.child.exitCode === null);
} finally {
  a.child.kill("SIGKILL");
}

console.log("== Boot B: explicit BOT_API_TOKEN, invalid Discord token ==");
const b = boot(3432, {
  BOT_API_TOKEN: "merged-test-token-b",
  DISCORD_CLIENT_ID: "123456789012345678",
  DISCORD_BOT_TOKEN: "invalid.token.for-test",
}, ["DISCORD_GUILD_ID", "WEB_API_BASE_URL", "SERVICE_MODE", "LUARMOR_BOT_TOKEN"]);
try {
  const status = await waitStatus(3432);
  check("B: /api/status responds", Boolean(status));

  const okRes = await fetch("http://127.0.0.1:3432/api/bot/guild-config/__ping__", {
    headers: { "x-bot-api-token": "merged-test-token-b" },
  });
  check("B11: Bot API accepts explicit token over loopback port", okRes.status === 200);
  const ngRes = await fetch("http://127.0.0.1:3432/api/bot/guild-config/__ping__", {
    headers: { "x-bot-api-token": "wrong-token" },
  });
  check("B11: Bot API rejects wrong token", ngRes.status === 401);

  check(
    "B12: bot login attempted and failure logged",
    await waitLog(b, "[SK Bot] Discord へのログインに失敗しました", 45_000)
  );
  check(
    "B13: bot startup ping succeeded over loopback with explicit token",
    await waitLog(b, "[SK Bot] Web API への接続を確認しました。", 20_000)
  );
  const top = await fetch("http://127.0.0.1:3432/");
  check("B12: web still serves after bot login failure", top.ok);
  check("B12: process still alive after bot login failure", b.child.exitCode === null);
} finally {
  b.child.kill("SIGKILL");
}

console.log("== Boot C: SERVICE_MODE=luarmor (Luarmor service entry) ==");
const c = boot(3433, {
  SERVICE_MODE: "luarmor",
  LUARMOR_BOT_TOKEN: "invalid.luarmor.token",

  DISCORD_CLIENT_ID: "123456789012345678",
  DISCORD_BOT_TOKEN: "invalid.token.for-test",
}, ["DISCORD_GUILD_ID", "WEB_API_BASE_URL"]);
try {
  const status = await waitStatus(3433);
  check("C1: /api/status responds with the Luarmor product name", status?.name === "Luarmor");
  check("C1: luarmor mode logged", c.log.includes("SERVICE_MODE=luarmor"));

  const top = await fetch("http://127.0.0.1:3433/");
  check("C2: site top is 404 in luarmor mode", top.status === 404);
  const obf = await fetch("http://127.0.0.1:3433/api/obfuscate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ code: 'print("nope")' }),
  });
  check("C2: /api/obfuscate is 404 in luarmor mode", obf.status === 404);
  const auth = await fetch("http://127.0.0.1:3433/auth/discord");
  check("C2: /auth/discord is 404 in luarmor mode", auth.status === 404);

  const loaderNg = await fetch("http://127.0.0.1:3433/loader");
  const loaderNgText = await loaderNg.text();
  check("C3: /loader serves the Luarmor HTML page without Roblox UA",
    loaderNg.status === 200 && loaderNgText.includes("<title>Luarmor | Loadstring</title>"));
  const loaderOk = await fetch("http://127.0.0.1:3433/loader", { headers: ROBLOX_UA });
  const loaderOkText = await loaderOk.text();
  check("C3: bootstrap carries the Luarmor header in luarmor mode",
    loaderOk.ok && loaderOkText.startsWith("--[[\n        Luarmor V4 bootstrapper for scripts.") && loaderOkText.includes("http://127.0.0.1:3433/"));

  check(
    "C4: luarmor bot login attempted and failure logged",
    await waitLog(c, "[SK Luarmor Bot] Discord へのログインに失敗しました", 45_000)
  );
  check("C4: main bot login NOT attempted in luarmor mode",
    !c.log.includes("[SK Bot] Discord へのログインに失敗しました"));
  check("C4: process still alive", c.child.exitCode === null);
} finally {
  c.child.kill("SIGKILL");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
