import { Routes } from "discord.js";

export function planRegistrationCleanup({ guildId = "", memberGuildIds = [] } = {}) {
  const members = [...new Set([...(memberGuildIds || [])].map((id) => String(id)))];
  const target = String(guildId || "").trim();
  if (!target) {

    return { clearGlobal: false, guildsToClear: members };
  }

  return { clearGlobal: true, guildsToClear: members.filter((id) => id !== target) };
}

export async function clearStaleRegistrations({
  rest,
  clientId,
  guildId = "",
  memberGuildIds = [],
  log = (...a) => console.log(...a),
  warn = (...a) => console.warn(...a),
} = {}) {
  const plan = planRegistrationCleanup({ guildId, memberGuildIds });
  if (plan.clearGlobal) {
    try {
      await rest.put(Routes.applicationCommands(clientId), { body: [] });
      log("[SK Bot] 旧スコープ掃除: グローバルコマンドの残存登録をクリアしました");
    } catch (err) {
      warn(`[SK Bot] 旧スコープ掃除: グローバル登録のクリアに失敗しました（続行します）: ${err?.message || err}`);
    }
  }
  for (const gid of plan.guildsToClear) {
    try {
      await rest.put(Routes.applicationGuildCommands(clientId, gid), { body: [] });
      log(`[SK Bot] 旧スコープ掃除: ギルド ${gid} の残存コマンド登録をクリアしました`);
    } catch (err) {
      warn(`[SK Bot] 旧スコープ掃除: ギルド ${gid} の登録クリアに失敗しました（続行します）: ${err?.message || err}`);
    }
  }
}
