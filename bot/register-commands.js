import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { REST, Routes } from "discord.js";
import { buildCommands } from "./commands.js";

const here = dirname(fileURLToPath(import.meta.url));
const envPath = join(here, "..", ".env");
if (existsSync(envPath)) {
  for (const line of readFileSync(envPath, "utf8").split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
    if (m && process.env[m[1]] === undefined) {
      process.env[m[1]] = m[2].replace(/^["']|["']$/g, "");
    }
  }
}

const TOKEN = process.env.DISCORD_BOT_TOKEN || "";
const CLIENT_ID = process.env.DISCORD_CLIENT_ID || "";
const GUILD_ID = process.env.DISCORD_GUILD_ID || "";

if (!TOKEN || !CLIENT_ID) {
  console.error("[SK Bot] DISCORD_BOT_TOKEN と DISCORD_CLIENT_ID が必要です。.env に設定してください。");
  process.exit(1);
}

const rest = new REST({ version: "10" }).setToken(TOKEN);
const commands = buildCommands();

if (GUILD_ID) {
  await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
  console.log(`[SK Bot] ギルド ${GUILD_ID} にコマンドを登録しました`);
} else {
  await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
  console.log("[SK Bot] グローバルコマンドを登録しました");
}
