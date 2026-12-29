import { spawn, execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dataRoot = mkdtempSync(join(tmpdir(), "sk-servicemode-data-"));
const ROBLOX_UA = { "User-Agent": "Roblox/WinInet" };

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function boot(port, extraEnv) {
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    SK_DATA_DIR: join(dataRoot, `scripts-${port}`),
    SESSION_SECRET: "servicemode-test-session-secret",
    SK_KEY_SECRET: "servicemode-test-key-secret",
    BOT_API_TOKEN: "servicemode-test-bot-token",
    SUPABASE_URL: "http://127.0.0.1:9",
    SUPABASE_KEY: "servicemode-test-dummy",
    ALLOW_DEMO_LOGIN: "false",
    ...extraEnv,
  };
  delete env.DISCORD_BOT_TOKEN;
  delete env.LUARMOR_BOT_TOKEN;
  const child = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  const state = { child, log: "" };
  child.stdout.on("data", (d) => (state.log += d));
  child.stderr.on("data", (d) => (state.log += d));
  return state;
}

async function waitStatus(port, timeoutMs = 60_000) {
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

function probeModules(mode) {
  const code = `
    const loader = await import(${JSON.stringify(join(root, "shared", "loader.js"))});
    const wm = await import(${JSON.stringify(join(root, "shared", "watermark.js"))});
    const stamp = await import(${JSON.stringify(join(root, "shared", "stamp.js"))});
    const snippet = loader.generateLoaderCode({ baseUrl: "https://api.luarmor.fun", scriptId: "0123456789abcdef01234567", key: "SK-PROBE-0000-0000" });
    const bootstrap = loader.generateBootstrapLoader({ baseUrl: "https://api.luarmor.fun" });
    console.log(JSON.stringify({
      mode: (await import(${JSON.stringify(join(root, "shared", "mode.js"))})).SERVICE_MODE,
      loaderHeader: loader.LOADER_HEADER,
      watermark: wm.WATERMARK,
      snippet,
      bootstrapHead: bootstrap.slice(0, 200),
      stamp: stamp.payloadStamp(),
    }));
  `;
  const env = { ...process.env, BASE_URL: "https://api.luarmor.fun" };
  if (mode === "luarmor") env.SERVICE_MODE = "luarmor";
  else delete env.SERVICE_MODE;
  const out = execFileSync("node", ["--input-type=module", "-e", code], { cwd: root, env, encoding: "utf8" });
  return JSON.parse(out.trim().split("\n").pop());
}

console.log("== module probe: dt ==");
const dtMod = probeModules("dt");
check("dt: SERVICE_MODE resolves to dt", dtMod.mode === "dt");
check("dt: LOADER_HEADER is the JP header with the display domain", dtMod.loaderHeader === "-- Protected by DT // FUSCATOR [obfuscator.jp]");
check("dt: watermark is the v2.0 text with links, no AA", dtMod.watermark.includes("Obfuscated by DT//FUSCATOR v2.0") && dtMod.watermark.includes("https://discord.gg/dt-plaza") && dtMod.watermark.includes("https://discord.gg/yCwmn4y9tE") && dtMod.watermark.includes("https://obfuscator.jp") && !dtMod.watermark.includes("Luarmor V4 protected script."));
check("dt: bootstrap head is the DT one-liner", dtMod.bootstrapHead.startsWith("--[==[SK]==]"));

console.log("== module probe: luarmor ==");
const luaMod = probeModules("luarmor");
check("luarmor: SERVICE_MODE resolves to luarmor", luaMod.mode === "luarmor");
check("luarmor: LOADER_HEADER is luarmor.fun", luaMod.loaderHeader === "-- Protected by [luarmor.fun]");
check("luarmor: watermark is the Luarmor block with the entry BASE_URL", luaMod.watermark.includes("Luarmor V4 protected script.") && luaMod.watermark.includes("https://api.luarmor.fun/"));
check("luarmor: snippet is the real Luarmor 2-line format with the luarmor BASE_URL", /^script_key="[^"]+";\nloadstring\(game:HttpGet\("https:\/\/api\.luarmor\.fun\/files\/v4\/loaders\/[0-9a-f]{32}\.lua"\)\)\(\)$/.test(luaMod.snippet));
check("luarmor: snippet has no DT-domain hard-coding", !luaMod.snippet.includes("dtfuscator.com") && !luaMod.snippet.includes("puratya.com"));
check("luarmor: bootstrap head is the Luarmor block", luaMod.bootstrapHead.startsWith("--[[\n        Luarmor V4 bootstrapper for scripts.") && luaMod.bootstrapHead.includes("https://api.luarmor.fun/"));
check("stamp differs between modes", dtMod.stamp !== luaMod.stamp);

console.log("== server: dt ==");
const dt = boot(3450, { BASE_URL: "https://dtfuscator.com" });
try {
  const status = await waitStatus(3450);
  check("dt: /api/status responds with DT // FUSCATOR", status?.name === "DT // FUSCATOR");
  const top = await fetch("http://127.0.0.1:3450/");
  const topText = await top.text();
  check("dt: site serves with JP branding and no Luarmor", top.ok && topText.includes("DT // FUSCATOR") && !topText.includes("Luarmor") && !topText.includes("LUARMOR"));
  const page = await (await fetch("http://127.0.0.1:3450/loader")).text();
  check("dt: loader page is the JP page", page.includes("<title>DT // FUSCATOR | Loadstring</title>") && page.includes("https://obfuscator.jp/") && page.includes("-- Protected by DT // FUSCATOR [obfuscator.jp]"));
  check("dt: loader page has no Luarmor presentation", !page.includes("Luarmor") && !page.includes("luarmor"));
  check("dt: loader page uses the placeholder key only", page.includes('script_key = "KEY";') && !page.includes('script_key = "DT-'));
  const bootstrap = await (await fetch("http://127.0.0.1:3450/loader", { headers: ROBLOX_UA })).text();
  check("dt: bootstrap starts with the DT header", bootstrap.startsWith("--[==[SK]==]"));

  check("dt: bootstrap log tag encoded, no Luarmor presentation", !bootstrap.includes("[SK] ") && !bootstrap.includes("[Luarmor]") && !bootstrap.includes("Luarmor V4 bootstrapper"));
  const gate = await fetch("http://127.0.0.1:3450/api/loader/gate");
  check("dt: delivery 404 body is JP text", (await gate.text()) === "-- DT // FUSCATOR: not found");
} finally {
  dt.child.kill("SIGKILL");
}

console.log("== server: luarmor ==");
const lua = boot(3451, { SERVICE_MODE: "luarmor", BASE_URL: "https://api.luarmor.fun" });
try {
  const status = await waitStatus(3451);
  check("luarmor: /api/status responds with Luarmor", status?.name === "Luarmor");

  const blocked = [
    ["GET", "/"],
    ["GET", "/style.css"],
    ["GET", "/app.js"],
    ["GET", "/api/me"],
    ["GET", "/auth/discord"],
    ["POST", "/api/obfuscate"],
    ["POST", "/api/validate"],
    ["GET", "/api/scripts/mine"],
    ["GET", "/api/files/mine"],
  ];
  for (const [method, path] of blocked) {
    const r = await fetch(`http://127.0.0.1:3451${path}`, { method });
    check(`luarmor: ${method} ${path} is 404`, r.status === 404, `status=${r.status}`);
  }
  const topBody = await (await fetch("http://127.0.0.1:3451/")).text();
  check("luarmor: 404 body is the Luarmor text", topBody === "-- Luarmor: not found");

  const page = await (await fetch("http://127.0.0.1:3451/loader")).text();
  check("luarmor: loader page carries the Luarmor title + original hint", page.includes("<title>Luarmor | Loadstring</title>") && page.includes("Contents can not be displayed on browser • https://luarmor.net/"));
  const fixture = readFileSync(join(root, "tests", "exposure", "fixtures", "luarmor-loader-page-original.html"), "utf8");
  const expected = ("<!doctypehtml>" + fixture.slice("<!doctype html>".length)).replace(
    "https://api.luarmor.net/files/v4/loaders/359e97f8618e9008afe5f496184ebb7c.lua",
    "https://api.luarmor.fun/loader"
  );
  check("luarmor: loader page is byte-identical to the original except doctype + luaSource URL", page === expected);
  check("luarmor: loader page uses the placeholder key only", page.includes('script_key = "KEY";') && !page.includes('script_key = "DT-'));

  const bootstrap = await (await fetch("http://127.0.0.1:3451/loader", { headers: ROBLOX_UA })).text();
  check("luarmor: bootstrap starts with the Luarmor header (entry BASE_URL)", bootstrap.startsWith("--[[\n        Luarmor V4 bootstrapper for scripts.") && bootstrap.includes("https://api.luarmor.fun/"));
  check("luarmor: bootstrap log tag encoded, no DT domain anywhere", !bootstrap.includes("[Luarmor] ") && !bootstrap.includes("dtfuscator.com") && !bootstrap.includes("puratya.com"));
  const gate = await fetch("http://127.0.0.1:3451/api/loader/gate");
  check("luarmor: delivery 404 body is the Luarmor text", (await gate.text()) === "-- Luarmor: not found");
  const ticket = await fetch("http://127.0.0.1:3451/api/loader/ticket?key=bogus-key", { headers: ROBLOX_UA });
  const ticketText = await ticket.text();
  check("luarmor: delivery routes stay alive (ticket --SKERROR for bad key)", ticket.ok && ticketText.startsWith("--SKERROR"));
  const noTok = await fetch("http://127.0.0.1:3451/api/bot/guild-config/__ping__");
  check("luarmor: Bot API still requires the token", noTok.status === 401);
} finally {
  lua.child.kill("SIGKILL");
}

console.log("== baked default (service-mode.default) ==");
function probeBakedDefault(baked, envMode) {
  const dir = mkdtempSync(join(tmpdir(), "sk-baked-mode-"));
  try {
    mkdirSync(join(dir, "shared"));
    copyFileSync(join(root, "shared", "mode.js"), join(dir, "shared", "mode.js"));
    copyFileSync(join(root, "shared", "config.js"), join(dir, "shared", "config.js"));
    if (baked !== null) writeFileSync(join(dir, "shared", "service-mode.default"), baked + "\n");
    const code = `const m = await import(${JSON.stringify(join(dir, "shared", "mode.js"))}); console.log(m.SERVICE_MODE);`;
    const env = { ...process.env };
    delete env.SERVICE_MODE;
    if (envMode !== undefined) env.SERVICE_MODE = envMode;
    const out = execFileSync("node", ["--input-type=module", "-e", code], { cwd: dir, env, encoding: "utf8" });
    return out.trim().split("\n").pop();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}
check("baked: default file 'luarmor' and no env resolves to luarmor", probeBakedDefault("luarmor") === "luarmor");
check("baked: default file 'dt' and no env resolves to dt", probeBakedDefault("dt") === "dt");
check("baked: env SERVICE_MODE=dt overrides baked 'luarmor'", probeBakedDefault("luarmor", "dt") === "dt");
check("baked: env SERVICE_MODE=luarmor overrides baked 'dt'", probeBakedDefault("dt", "luarmor") === "luarmor");
check("baked: no default file and no env falls back to dt", probeBakedDefault(null) === "dt");
check("baked: shipped tree default file is 'dt'", readFileSync(join(root, "shared", "service-mode.default"), "utf8").trim() === "dt");

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
