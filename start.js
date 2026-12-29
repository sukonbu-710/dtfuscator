import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { superviseBot } from "./shared/bot-supervisor.js";

const here = dirname(fileURLToPath(import.meta.url));

if (!process.env.SK_NO_REEXEC && !process.execArgv.some((a) => a.startsWith("--max-old-space-size"))
    && typeof process.execve === "function") {

  process.execve(
    process.execPath,
    [process.execPath, "--optimize-for-size", "--max-old-space-size=96", "--max-semi-space-size=2",
     fileURLToPath(import.meta.url), ...process.argv.slice(2)],
    { ...process.env, SK_NO_REEXEC: "1", MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || "1", MALLOC_TRIM_THRESHOLD_: process.env.MALLOC_TRIM_THRESHOLD_ || "65536", UV_THREADPOOL_SIZE: process.env.UV_THREADPOOL_SIZE || "2" }
  );
}

const envPath = join(here, ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const { getNumber } = await import("./shared/config.js");
const PORT = getNumber("PORT", 3000);

const { SERVICE_MODE, IS_LUARMOR_MODE, IS_BOTH_MODE } = await import("./shared/mode.js");
console.log(
  IS_BOTH_MODE
    ? "[SK] SERVICE_MODE=both（DT // FUSCATOR + Luarmor 同居）で起動します: Host でブランド分離、両 Bot 起動。"
    : IS_LUARMOR_MODE
    ? "[SK] SERVICE_MODE=luarmor（Luarmor サービス）で起動します: ローダー配信 + Luarmor 専用 Bot。難読化サイトとメイン Bot はこのエントリでは動きません。"
    : "[SK] SERVICE_MODE=dt（DT // FUSCATOR サービス）で起動します: サイト + メイン Bot + ローダー配信。Luarmor 専用 Bot はこのエントリでは動きません。"
);

let generatedToken = false;
if (!process.env.BOT_API_TOKEN) {
  process.env.BOT_API_TOKEN = randomBytes(32).toString("hex");
  generatedToken = true;
}
let loopbackBase = false;
if (!process.env.WEB_API_BASE_URL) {
  process.env.WEB_API_BASE_URL = `http://127.0.0.1:${PORT}`;
  loopbackBase = true;
}

console.log("[SK] 統合モードで起動します: Web サーバー（本プロセス） + Discord Bot（子プロセス・監視付き）");
if (generatedToken) {
  console.log(
    "[SK] BOT_API_TOKEN が未設定のため、この起動専用の一時トークンを生成し、Bot 子プロセス⇔Web 通信にのみ使用します（値は表示しません）。"
  );
}
if (loopbackBase) {
  console.log(
    `[SK] WEB_API_BASE_URL が未設定のため、Bot は本プロセスの Web へ loopback（http://127.0.0.1:${PORT}）で接続します。`
  );
}

await import("./server.js");

async function waitForWeb(timeoutMs = 30_000) {
  const url = `http://127.0.0.1:${PORT}/api/status`;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {

    }
    await new Promise((r) => setTimeout(r, 250));
  }
  return false;
}

if (!(await waitForWeb())) {
  console.warn(
    "[SK] Web サーバーの応答を起動待ちで確認できませんでした。Bot の起動は続けます（Bot コマンドは Web 復旧までエラーになります）。"
  );
}

let botSupervisor = null;
if (process.env.SK_BOT_CHILD === "1") {
  botSupervisor = superviseBot({
    command: process.execPath,
    args: ["--optimize-for-size", "--max-old-space-size=96", "--max-semi-space-size=4", join(here, "bot", "bot.js")],
    cwd: here,
    env: process.env,
  });
} else {

  process.on("unhandledRejection", (err) => console.error("[SK] unhandledRejection:", err));
  try {
    if (IS_BOTH_MODE) {
      const { startBot } = await import("./bot/bot.js");
      startBot().then((ok) => { if (!ok) console.error("[SK] Bot 起動失敗（Webは継続）"); });
      const { startLuarmorBot } = await import("./bot/luarmor.js");
      startLuarmorBot().then((ok) => { if (!ok) console.error("[SK] Luarmor Bot 起動失敗（Webは継続）"); });
    } else if (IS_LUARMOR_MODE) {
      const { startLuarmorBot } = await import("./bot/luarmor.js");
      startLuarmorBot().then((ok) => { if (!ok) console.error("[SK] Luarmor Bot 起動失敗（Webは継続）"); });
    } else {
      const { startBot } = await import("./bot/bot.js");
      startBot().then((ok) => { if (!ok) console.error("[SK] Bot 起動失敗（Webは継続）"); });
    }
  } catch (err) {
    console.error("[SK] Bot 起動例外（Webは継続）:", err);
  }
}

if (IS_BOTH_MODE) {
  console.log("[SK] both モード: メイン Bot と Luarmor 専用 Bot の両方を起動します。");
} else if (IS_LUARMOR_MODE) {
  console.log(
    process.env.LUARMOR_BOT_TOKEN
      ? "[SK] Luarmor 専用 Bot は Bot プロセス内で起動します（メイン Bot は起動しません）。"
      : "[SK] LUARMOR_BOT_TOKEN が未設定のため、Luarmor 専用 Bot は起動しません。"
  );
} else {
  console.log(
    process.env.LUARMOR_BOT_TOKEN
      ? "[SK] SERVICE_MODE=dt のため、LUARMOR_BOT_TOKEN が設定されていても Luarmor 専用 Bot は起動しません（Luarmor サービス側エントリの担当です）。"
      : "[SK] Luarmor 専用 Bot はこのエントリでは起動しません（SERVICE_MODE=dt）。"
  );
}

let shuttingDown = false;
async function shutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[SK] ${signal} を受信しました。Bot プロセスを停止して終了します。`);
  if (botSupervisor) await botSupervisor.stop();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
