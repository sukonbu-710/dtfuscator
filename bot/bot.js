import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { AttachmentBuilder, Client, Events, GatewayIntentBits, Options, PermissionFlagsBits, REST, Routes } from "discord.js";

import * as data from "./data.js";
import { startStatsLive } from "./statsLive.js";
import { S } from "./strings.js";
import { IS_LUARMOR_MODE, IS_BOTH_MODE } from "../shared/mode.js";
import { applySetRole, hasPanelAccess, isGuildAdmin } from "./permissions.js";
import { buildCommands } from "./commands.js";
import { clearStaleRegistrations } from "./registration.js";
import {
  KEY_INPUT_ID,
  SECRET_INPUT_ID,
  buildGetScriptReplyPayload,
  buildPanelButtons,
  buildPanelEmbed,
  buildPanelSecretModal,
  buildRedeemModal,
  isPanelSecretModal,
  parsePanelButtonId,
  parseRedeemModalId,
} from "./panel.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
for (const envPath of [join(here, ".env"), join(root, ".env")]) {
  if (!existsSync(envPath)) continue;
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

const IS_MAIN_MODULE = (() => {
  try {
    return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();
const CREDENTIALS_MISSING = !TOKEN || !CLIENT_ID;

if (IS_LUARMOR_MODE) {

  console.log("[SK Bot] SERVICE_MODE=luarmor のため、メイン Bot は起動しません（DISCORD_BOT_TOKEN / DISCORD_CLIENT_ID は不要です）。");
} else if (CREDENTIALS_MISSING && IS_MAIN_MODULE) {
  console.error(
    "[SK Bot] DISCORD_BOT_TOKEN と DISCORD_CLIENT_ID が必要です。環境変数（MWS Bot エントリーの設定）または .env に設定してから再実行してください。"
  );
  process.exit(1);
} else if (CREDENTIALS_MISSING) {

  console.warn(
    "[SK Bot] DISCORD_BOT_TOKEN / DISCORD_CLIENT_ID が未設定のため、Bot は起動しません（Web サーバーは継続します）。"
  );
}

console.log(
  data.isApiMode()
    ? `[SK Bot] データモード: APIモード（Web API: ${process.env.WEB_API_BASE_URL}）`
    : "[SK Bot] データモード: ローカルモード（shared/ + data/ を直接使用。MWS 分離デプロイでは WEB_API_BASE_URL と BOT_API_TOKEN を設定してください）"
);

if (data.isApiMode()) {
  data
    .ping()
    .then((r) => {
      if (r.reachable && r.status === 200) {
        console.log("[SK Bot] Web API への接続を確認しました。");
      } else if (r.reachable) {
        console.warn(`[SK Bot] Web API には到達しましたが応答が想定外です（HTTP ${r.status}）。BOT_API_TOKEN の一致を確認してください。`);
      } else {
        console.warn("[SK Bot] Web API に到達できませんでした。Bot は起動しますが、コマンドは Web 側が復旧するまでエラーになります。");
      }
    })
    .catch(() => {});
}

async function registerCommands() {
  const rest = new REST({ version: "10" }).setToken(TOKEN);
  const commands = buildCommands();
  if (GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(CLIENT_ID, GUILD_ID), { body: commands });
    console.log(`[SK Bot] ギルド ${GUILD_ID} にコマンドを登録しました`);
  } else {
    await rest.put(Routes.applicationCommands(CLIENT_ID), { body: commands });
    console.log("[SK Bot] グローバルコマンドを登録しました（反映まで最大1時間ほどかかる場合があります）");
  }

  await clearStaleRegistrations({
    rest,
    clientId: CLIENT_ID,
    guildId: GUILD_ID,
    memberGuildIds: [...client.guilds.cache.keys()],
  });
}

async function tryDmFile(user, filename, content, note) {
  try {
    const file = new AttachmentBuilder(Buffer.from(content, "utf8"), { name: filename });
    await user.send({ content: note, files: [file] });
    return true;
  } catch {
    return false;
  }
}

const PANEL_ACCESS_DENIED_MESSAGE = S.panelAccessDenied;

async function panelAccessFor(interaction) {
  if (!interaction.guildId) return false;
  let cfg = null;
  try {
    cfg = await data.getGuildConfig(interaction.guildId);
  } catch {
    cfg = null;
  }
  if (cfg?.panelRoleId) {
    const roleCache = interaction.guild?.roles?.cache;
    if (roleCache && typeof roleCache.has === "function" && !roleCache.has(cfg.panelRoleId)) {
      cfg = { ...cfg, panelRoleId: null };
    }
  }
  return hasPanelAccess(interaction, cfg);
}

async function handlePanel(interaction) {
  if (!interaction.guildId) {
    return interaction.reply({
      content: S.guildOnly("/panel"),
      ephemeral: true,
    });
  }
  if (!(await panelAccessFor(interaction))) {
    return interaction.reply({ content: PANEL_ACCESS_DENIED_MESSAGE, ephemeral: true });
  }

  return interaction.showModal(buildPanelSecretModal());
}

async function handlePanelSecretModal(interaction) {
  if (!interaction.guildId) {
    return interaction.reply({
      content: S.guildOnly("/panel"),
      ephemeral: true,
    });
  }
  if (!(await panelAccessFor(interaction))) {
    return interaction.reply({ content: PANEL_ACCESS_DENIED_MESSAGE, ephemeral: true });
  }
  const secret = interaction.fields.getTextInputValue(SECRET_INPUT_ID);
  const script = await data.findScriptBySecret(secret);
  if (!script) {
    return interaction.reply({
      content: S.secretNotFound,
      ephemeral: true,
    });
  }

  return interaction.reply({
    embeds: [buildPanelEmbed(script)],
    components: [buildPanelButtons(script.scriptId)],
  });
}

async function handleSetRole(interaction) {
  const role = interaction.options.getRole("role", true);
  const result = await applySetRole(
    interaction,
    { roleId: role.id, roleName: role.name },
    (guildId, payload) => data.setGuildConfig(guildId, payload)
  );
  if (!result.ok) {
    const content =
      result.code === "DM"
        ? S.guildOnly("/set-role")
        : S.setRoleNotAdmin;
    return interaction.reply({ content, ephemeral: true });
  }
  return interaction.reply({
    content: S.setRoleSuccess(role.id),
    ephemeral: true,
  });
}

async function handleKeyGen(interaction) {
  if (!interaction.guildId) {
    return interaction.reply({
      content: S.guildOnly("/key-gen"),
      ephemeral: true,
    });
  }
  if (!(await panelAccessFor(interaction))) {
    return interaction.reply({
      content: S.keyGenAccessDenied,
      ephemeral: true,
    });
  }
  const query = interaction.options.getString("script", true);
  const script = await data.findScript(query);
  if (!script) {
    return interaction.reply({
      content: S.keyGenScriptNotFound,
      ephemeral: true,
    });
  }

  if (!script.ownerDiscordId || String(script.ownerDiscordId) !== String(interaction.user.id)) {
    return interaction.reply({
      content: S.keyGenNotOwner,
      ephemeral: true,
    });
  }
  const count = interaction.options.getInteger("count", true);
  const expiresDays = interaction.options.getInteger("expires_days") || null;
  const result = await data.createKeys(script.scriptId, {
    count,
    expiresDays,
    actorId: interaction.user.id,
    actorName: interaction.user.username,
  });
  if (!result.ok) {
    return interaction.reply({
      content: result.code === "FORBIDDEN" ? S.keyGenNotOwner : S.keyGenFailed,
      ephemeral: true,
    });
  }
  const displayName = script.name || S.untitledScript;
  const header = S.keyGenFileHeader(
    displayName,
    script.scriptId,
    result.rawKeys.length,
    expiresDays ? S.keyGenExpiryDays(expiresDays) : S.keyGenExpiryNone,
    new Date().toISOString()
  );
  const body = header + result.rawKeys.join("\n") + "\n";
  const fileName = `sk-keys-${script.scriptId}.txt`;
  const file = new AttachmentBuilder(Buffer.from(body, "utf8"), { name: fileName });
  const dmOk = await tryDmFile(
    interaction.user,
    fileName,
    body,
    S.keyGenDmNote(displayName, result.rawKeys.length)
  );
  return interaction.reply({
    content: S.keyGenReply(displayName, result.rawKeys.length, dmOk),
    files: [file],
    ephemeral: true,
  });
}

const OBFUSCATE_MAX_BYTES = Number(process.env.MAX_SOURCE_BYTES) > 0
  ? Number(process.env.MAX_SOURCE_BYTES)
  : 5 * 1024 * 1024;

function formatLimit(bytes) {
  if (bytes % (1024 * 1024) === 0) return `${bytes / (1024 * 1024)}MB`;
  if (bytes % 1024 === 0) return `${bytes / 1024}KB`;
  return `${bytes} bytes`;
}

async function handleObfuscate(interaction) {
  const attachment = interaction.options.getAttachment("file");
  const codeOption = interaction.options.getString("code");
  const preset = interaction.options.getString("preset") || undefined;
  const target = interaction.options.getString("target") || undefined;
  const antiTamper = interaction.options.getBoolean("antitamper");
  const offline = interaction.options.getBoolean("offline");
  if (!attachment && !(codeOption && codeOption.trim())) {
    return interaction.reply({ content: S.obfuscateNeedInput, ephemeral: true });
  }
  await interaction.deferReply({ ephemeral: true });
  let code = codeOption || "";
  if (attachment) {
    if (attachment.size > OBFUSCATE_MAX_BYTES) {
      return interaction.editReply({ content: S.obfuscateFileTooLarge(formatLimit(OBFUSCATE_MAX_BYTES)) });
    }
    try {

      const res = await fetch(attachment.url, { signal: AbortSignal.timeout(30_000) });
      if (!res.ok || !res.body) throw new Error(`HTTP ${res.status}`);
      const chunks = [];
      let total = 0;
      for await (const chunk of res.body) {
        total += chunk.length;
        if (total > OBFUSCATE_MAX_BYTES) throw new Error("attachment too large");
        chunks.push(chunk);
      }
      code = Buffer.concat(chunks).toString("utf8");
    } catch {
      return interaction.editReply({ content: S.obfuscateDownloadFailed });
    }
  }
  if (Buffer.byteLength(code, "utf8") > OBFUSCATE_MAX_BYTES) {
    return interaction.editReply({ content: S.obfuscateFileTooLarge(formatLimit(OBFUSCATE_MAX_BYTES)) });
  }
  const result = await data.obfuscate(
    { code, preset, target, antiTamper: antiTamper === null ? undefined : antiTamper,
      offline: offline === true, user: interaction.user },
    { timeoutMs: 240_000 }
  );
  if (!result.ok) {
    const content =
      result.code === "MAINTENANCE"
        ? S.obfuscateMaintenance
        : result.code === "RATE_LIMITED"
        ? S.obfuscateRateLimited
        : result.code === "TOO_LARGE"
          ? S.obfuscateFileTooLarge(formatLimit(OBFUSCATE_MAX_BYTES))
          : S.obfuscateFailed;
    return interaction.editReply({ content });
  }
  const baseName = attachment?.name
    ? attachment.name.replace(/\.[^.]+$/, "").replace(/[^\w-]+/g, "_").slice(0, 60) || "obfuscated"
    : "obfuscated";
  const file = new AttachmentBuilder(Buffer.from(result.output, "utf8"), {
    name: `${baseName}_obfuscated.txt`,
  });
  let content = S.obfuscateReply(
    result.preset || preset || "maximum",
    result.target || target || "luau",
    result.stats?.inputBytes ?? Buffer.byteLength(code, "utf8"),
    result.stats?.outputBytes ?? Buffer.byteLength(result.output, "utf8")
  );
  content += await maybeGrantRole(interaction, "obfuscate_used", result.userStats);
  return interaction.editReply({ content, files: [file] });
}

async function handleApiKey(interaction) {
  const sub = interaction.options.getSubcommand();
  if (sub === "create") {
    await interaction.deferReply({ ephemeral: true });
    const result = await data.createApiKey(interaction.user, {
      name: interaction.options.getString("name") || null,
    });
    if (!result.ok) {
      return interaction.editReply({ content: S.apiKeyLimitReached });
    }
    let content = S.apiKeyCreated(result.rawKey, result.key.keyId);

    const stats = result.userStats
      ? { ...result.userStats, apiKeyCount: (result.userStats.apiKeyCount || 0) + 1 }
      : null;
    content += await maybeGrantRole(interaction, "api_key_created", stats);
    return interaction.editReply({ content });
  }
  if (sub === "list") {
    await interaction.deferReply({ ephemeral: true });
    const { apiKeys } = await data.listApiKeys(interaction.user);
    if (!apiKeys.length) return interaction.editReply({ content: S.apiKeyListEmpty });
    const lines = apiKeys.map((k) => S.apiKeyListLine(k));
    return interaction.editReply({ content: [S.apiKeyListHeader, ...lines].join("\n") });
  }
  if (sub === "revoke") {
    await interaction.deferReply({ ephemeral: true });
    const keyId = interaction.options.getString("id", true).trim();
    const result = await data.revokeApiKey(interaction.user, keyId);
    if (!result.ok) return interaction.editReply({ content: S.apiKeyNotFound });
    return interaction.editReply({ content: S.apiKeyRevoked(keyId) });
  }
}

function conditionLabel(condition) {
  return condition === "api_key_created" ? S.conditionApiKeyCreated : S.conditionObfuscateUsed;
}

function conditionCount(condition, stats) {
  if (!stats) return 0;
  return condition === "api_key_created"
    ? Number(stats.apiKeyCount) || 0
    : Number(stats.obfuscateCount) || 0;
}

async function maybeGrantRole(interaction, condition, stats) {
  try {
    if (!interaction.guildId || !interaction.guild || !interaction.member) return "";
    const cfg = await data.getGuildConfig(interaction.guildId);
    const rule = (cfg?.roleRules || []).find((r) => r.condition === condition);
    if (!rule) return "";
    let effectiveStats = stats;
    if (!effectiveStats) effectiveStats = await data.getUserStats(interaction.user);
    if (conditionCount(condition, effectiveStats) < (rule.threshold || 1)) return "";
    const member = interaction.member;
    if (member.roles?.cache?.has?.(rule.roleId)) return "";
    const role = interaction.guild.roles?.cache?.get?.(rule.roleId);
    if (!role) return S.roleGrantFailedNote(rule.roleId, S.roleGrantErrMissing);
    if (role.id === interaction.guild.id) {
      return S.roleGrantFailedNote(rule.roleId, S.roleGrantErrEveryone);
    }
    if (role.managed) return S.roleGrantFailedNote(rule.roleId, S.roleGrantErrManaged);
    let me = interaction.guild.members?.me;
    if (!me && typeof interaction.guild.members?.fetchMe === "function") {
      me = await interaction.guild.members.fetchMe().catch(() => null);
    }
    if (!me?.permissions?.has?.(PermissionFlagsBits.ManageRoles)) {
      return S.roleGrantFailedNote(rule.roleId, S.roleGrantErrNoPermission);
    }
    if (me.roles?.highest && role.position >= me.roles.highest.position) {
      return S.roleGrantFailedNote(rule.roleId, S.roleGrantErrHierarchy);
    }
    await member.roles.add(role, `DT // FUSCATOR: ${condition} x${rule.threshold || 1}`);
    return S.roleGrantedNote(rule.roleId);
  } catch (err) {
    console.warn("[SK Bot] role grant failed:", err && err.message ? err.message : err);
    return "";
  }
}

async function handleRoleGrant(interaction) {
  if (!interaction.guildId) {
    return interaction.reply({ content: S.guildOnly("/role-grant"), ephemeral: true });
  }
  if (!isGuildAdmin(interaction)) {
    return interaction.reply({ content: S.roleGrantNotAdmin, ephemeral: true });
  }
  const sub = interaction.options.getSubcommand();
  const cfg = await data.getGuildConfig(interaction.guildId);
  const rules = [...(cfg?.roleRules || [])];
  if (sub === "list") {
    if (!rules.length) return interaction.reply({ content: S.roleGrantListEmpty, ephemeral: true });
    const lines = rules.map((r) => S.roleGrantListLine(conditionLabel(r.condition), r.roleId, r.threshold || 1));
    return interaction.reply({ content: [S.roleGrantListHeader, ...lines].join("\n"), ephemeral: true });
  }
  const condition = interaction.options.getString("condition", true);
  if (sub === "remove") {
    const next = rules.filter((r) => r.condition !== condition);
    await data.setRoleRules(interaction.guildId, next, { updatedBy: interaction.user.id });
    return interaction.reply({ content: S.roleGrantRemoved(conditionLabel(condition)), ephemeral: true });
  }

  const role = interaction.options.getRole("role", true);
  const threshold = interaction.options.getInteger("threshold") || 1;
  const next = rules.filter((r) => r.condition !== condition);
  next.push({
    condition,
    roleId: role.id,
    roleName: role.name,
    threshold,
    updatedBy: interaction.user.id,
    updatedAt: new Date().toISOString(),
  });
  await data.setRoleRules(interaction.guildId, next, { updatedBy: interaction.user.id });
  return interaction.reply({
    content: S.roleGrantSet(conditionLabel(condition), role.id, threshold),
    ephemeral: true,
  });
}

const REDEEM_BUTTON_ERRORS = {
  NOT_FOUND: S.redeemErrNotFound,
  SCRIPT_NOT_FOUND: S.redeemErrScriptNotFound,
  REVOKED: S.redeemErrRevoked,
  EXPIRED: S.redeemErrExpired,
  ALREADY_YOU: S.redeemErrAlreadyYou,
  ALREADY_OTHER: S.redeemErrAlreadyOther,
  KEYLESS: S.redeemErrKeyless,
};

const KEYLESS_REDEEM_MESSAGE = S.keylessRedeem;
const KEYLESS_RESET_MESSAGE = S.keylessReset;

async function panelScriptMeta(scriptId) {
  try {
    return await data.findScript(scriptId);
  } catch {
    return null;
  }
}

async function handlePanelButton(interaction) {
  const parsed = parsePanelButtonId(interaction.customId);
  if (!parsed) return;
  const { action, scriptId } = parsed;

  if (action === "redeem") {

    const meta = await panelScriptMeta(scriptId);
    if (meta?.keyless) {
      return interaction.reply({ content: KEYLESS_REDEEM_MESSAGE, ephemeral: true });
    }
    return interaction.showModal(buildRedeemModal(scriptId));
  }

  if (action === "get") {
    const result = await data.getLoader(scriptId, interaction.user);
    if (result.status === "no_base_url") {
      return interaction.reply({
        content: S.getErrNoBaseUrl,
        ephemeral: true,
      });
    }
    if (result.status === "not_found") {
      return interaction.reply({
        content: S.getErrNotFound,
        ephemeral: true,
      });
    }
    if (result.status === "no_key") {
      return interaction.reply({
        content: S.getErrNoKey,
        ephemeral: true,
      });
    }
    if (result.status === "decrypt_failed") {
      return interaction.reply({
        content: S.getErrDecrypt,
        ephemeral: true,
      });
    }

    return interaction.reply({
      ...buildGetScriptReplyPayload(result.loaderCode),
      ephemeral: true,
    });
  }

  if (action === "reset") {

    const meta = await panelScriptMeta(scriptId);
    if (meta?.keyless) {
      return interaction.reply({ content: KEYLESS_RESET_MESSAGE, ephemeral: true });
    }
    const result = await data.resetHwid(scriptId, interaction.user.id);
    if (result.ok) {
      return interaction.reply({
        content: S.resetSuccess,
        ephemeral: true,
      });
    }
    const messages = {
      NO_KEY: S.resetErrNoKey,
      SCRIPT_NOT_FOUND: S.resetErrScriptNotFound,
      NOT_BOUND: S.resetErrNotBound,
      COOLDOWN: S.resetErrCooldown(result.remainingHours),
    };
    return interaction.reply({
      content: messages[result.code] || S.resetFailed,
      ephemeral: true,
    });
  }
}

async function handleRedeemModal(interaction) {
  const scriptId = parseRedeemModalId(interaction.customId);
  if (!scriptId) return;
  const rawKey = interaction.fields.getTextInputValue(KEY_INPUT_ID);
  const result = await data.redeemKey(scriptId, rawKey, interaction.user);
  if (!result.ok) {
    return interaction.reply({
      content: REDEEM_BUTTON_ERRORS[result.code] || S.redeemFailed,
      ephemeral: true,
    });
  }
  return interaction.reply({
    content: S.redeemSuccess(result.record?.name || ""),
    ephemeral: true,
  });
}

const client = new Client({
  intents: [GatewayIntentBits.Guilds],

  makeCache: Options.cacheWithLimits({
    ...Options.DefaultMakeCacheSettings,
    MessageManager: 0,
    PresenceManager: 0,
    ReactionManager: 0,
    VoiceStateManager: 0,
    ThreadMemberManager: 0,
    GuildScheduledEventManager: 0,
    StageInstanceManager: 0,
    AutoModerationRuleManager: 0,
    GuildInviteManager: 0,
    GuildEmojiManager: 0,
    GuildStickerManager: 0,
    UserManager: { maxSize: 200 },
    GuildMemberManager: { maxSize: 50, keepOverLimit: (m) => m.id === m.client.user?.id },
  }),
  sweepers: { ...Options.DefaultSweeperSettings, messages: { interval: 300, lifetime: 300 } },
});

client.once(Events.ClientReady, async (c) => {
  console.log(`[SK Bot] ログインしました: ${c.user.tag}`);
  try {
    await registerCommands();
  } catch (err) {
    console.error("[SK Bot] コマンド登録に失敗しました:", err);
  }

  startStatsLive(c).catch((err) => {
    console.warn(`[SK Bot] 利用回数ライブ表示を開始できませんでした: ${err && err.message ? err.message : err}`);
  });
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === "panel") return await handlePanel(interaction);
      if (interaction.commandName === "set-role") return await handleSetRole(interaction);
      if (interaction.commandName === "key-gen") return await handleKeyGen(interaction);
      if (interaction.commandName === "obfuscate") return await handleObfuscate(interaction);
      if (interaction.commandName === "api-key") return await handleApiKey(interaction);
      if (interaction.commandName === "role-grant") return await handleRoleGrant(interaction);
      return;
    }
    if (interaction.isButton()) return await handlePanelButton(interaction);
    if (interaction.isModalSubmit()) {
      if (isPanelSecretModal(interaction.customId)) return await handlePanelSecretModal(interaction);
      return await handleRedeemModal(interaction);
    }
  } catch (err) {
    console.error("[SK Bot] interaction error:", err);

    const content = err.isDataError ? err.message : S.genericError;
    if (interaction.isRepliable()) {
      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply({ content }).catch(() => {});
      } else if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content, ephemeral: true }).catch(() => {});
      }
    }
  }
});

export async function startBot() {
  if (CREDENTIALS_MISSING) {
    console.warn("[SK Bot] 認証情報が未設定のため、Bot ログインをスキップします。");
    return false;
  }
  try {
    await client.login(TOKEN);
    return true;
  } catch (err) {
    console.error(
      `[SK Bot] Discord へのログインに失敗しました: ${err && err.message ? err.message : err}`
    );
    return false;
  }
}

if (IS_MAIN_MODULE) {
  if (IS_BOTH_MODE) {
    console.log("[SK Bot] SERVICE_MODE=both: メイン Bot と Luarmor 専用 Bot の両方を起動します。");
    startBot().then(async (ok) => { if (!ok) process.exit(1); });
    import("./luarmor.js").then(({ startLuarmorBot }) => startLuarmorBot());
  } else if (IS_LUARMOR_MODE) {

    console.log("[SK Bot] SERVICE_MODE=luarmor: Luarmor 専用 Bot のみを起動します。");
    import("./luarmor.js").then(({ startLuarmorBot }) => startLuarmorBot()).then((ok) => {
      if (!ok) {
        console.error("[SK Bot] Luarmor 専用 Bot を起動できませんでした。LUARMOR_BOT_TOKEN を確認してください。");
        process.exit(1);
      }
    });
  } else {

    if (process.env.LUARMOR_BOT_TOKEN) {
      console.log("[SK Bot] SERVICE_MODE=dt のため、LUARMOR_BOT_TOKEN が設定されていても Luarmor 専用 Bot は起動しません。");
    }
    startBot().then(async (ok) => {
      if (!ok) process.exit(1);
    });
  }
}
