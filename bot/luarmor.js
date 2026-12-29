import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { AttachmentBuilder, Client, Events, GatewayIntentBits, Options, PermissionFlagsBits, REST, Routes } from "discord.js";

import * as data from "./data.js";
import { clearStaleRegistrations } from "./registration.js";
import {
  CREATEKEY_COMMAND_NAME,
  HELP_COMMAND_NAME,
  LUARMOR_KEY_INPUT_ID,
  SCRIPT_WHITELIST_COMMAND_NAME,
  SERVER_WHITELIST_COMMAND_NAME,
  SETPANEL_COMMAND_NAME,
  WHITELIST_COMMAND_NAME,
  WHITELIST_ROLES_COMMAND_NAME,
  buildLuarmorCommands,
  buildLuarmorHelpEmbed,
  buildLuarmorPanelButtons,
  buildLuarmorPanelEmbed,
  buildLuarmorRedeemModal,
  buildLuarmorScriptPayload,
  buildNotWhitelistedEmbed,
  buildScriptWhitelistSnippet,
  buildStatsEmbed,
  buildWhitelistDmContent,
  canManageLuarmorPermits,
  canManageServerWhitelist,
  canRunPanel2,
  isServerWhitelisted,
  panelMessageUrl,
  parseLuarmorButtonId,
  parseLuarmorRedeemModalId,
} from "./luarmor-panel.js";
import {
  GRANT_SKIP_REASON_LABELS,
  applyRoleGrant,
  applyRoleRemoval,
  describeGrantOutcome,
  describeRetroactiveSummary,
  planRoleGrant,
  planRoleRemoval,
  retroactiveRoleGrant,
} from "./luarmor-roles.js";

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

const TOKEN = process.env.LUARMOR_BOT_TOKEN || "";
const GUILD_ID = process.env.DISCORD_GUILD_ID || "";

const IS_MAIN_MODULE = (() => {
  try {
    return Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
})();

if (!TOKEN && IS_MAIN_MODULE) {
  console.error(
    "[SK Luarmor Bot] LUARMOR_BOT_TOKEN が必要です。環境変数（MWS Bot エントリーの設定）または .env に設定してから再実行してください。"
  );
  process.exit(1);
}

let appOwnerId = null;

export async function resolveAppOwnerId(client) {
  try {
    const app = client.application?.fetch ? await client.application.fetch() : client.application;
    const owner = app?.owner;
    if (!owner) return null;

    const id = owner.ownerId ? String(owner.ownerId) : owner.id ? String(owner.id) : "";
    return id || null;
  } catch {
    return null;
  }
}

async function registerLuarmorCommands(client) {
  const rest = new REST({ version: "10" }).setToken(TOKEN);

  const appId = client.user.id;
  const commands = buildLuarmorCommands();
  if (GUILD_ID) {
    await rest.put(Routes.applicationGuildCommands(appId, GUILD_ID), { body: commands });
    console.log(`[SK Luarmor Bot] ギルド ${GUILD_ID} にコマンドを登録しました`);
  } else {
    await rest.put(Routes.applicationCommands(appId), { body: commands });
    console.log("[SK Luarmor Bot] グローバルコマンドを登録しました（反映まで最大1時間ほどかかる場合があります）");
  }

  void clearStaleRegistrations({
    rest,
    clientId: appId,
    guildId: GUILD_ID,
    memberGuildIds: [...client.guilds.cache.keys()],
  }).catch((err) => {
    console.warn(`[SK Luarmor Bot] 旧スコープ掃除でエラーが発生しました（続行します）: ${err?.message || err}`);
  });
}

const SETPANEL_DENIED_MESSAGE =
  "/setpanel を利用できるのは、Botオーナー本人と、オーナーが許可したユーザーだけです。";
const WHITELIST_DENIED_MESSAGE = "/whitelist を利用できるのは、Botオーナー本人だけです。";
const SCRIPT_WHITELIST_DENIED_MESSAGE =
  "/script-whitelist を利用できるのは、Botオーナー本人、オーナーが許可したユーザー、または /server-whitelist で指定されたサーバーのメンバーだけです。";
const CREATEKEY_DENIED_MESSAGE =
  "/createkey を利用できるのは、Botオーナー本人、オーナーが許可したユーザー、または /server-whitelist で指定されたサーバーのメンバーだけです。";
const SERVER_WHITELIST_DENIED_MESSAGE =
  "/server-whitelist を利用できるのは、Botオーナー本人と、このサーバーの管理者だけです。";
const WHITELIST_ROLES_DENIED_MESSAGE =
  "/whitelist-roles を利用できるのは、Botオーナー本人、オーナーが許可したユーザー、またはこのサーバーの管理者だけです（/server-whitelist の委任だけでは利用できません）。";
const SCRIPT_NOT_FOUND_MESSAGE =
  "対象のプロジェクトが見つかりませんでした（あなたのスクリプトから選んでください）。";
const NO_PROJECTS_MESSAGE =
  "あなたのプロジェクトはまだありません。先にサイトでプロジェクトを作成してください。";

const REDEEM_ERRORS = {
  NOT_FOUND: "キーが見つかりませんでした。入力を確認してください。",
  SCRIPT_NOT_FOUND: "対象のスクリプトが見つかりませんでした。",
  REVOKED: "このキーは失効しています。",
  EXPIRED: "このキーは有効期限切れです。",
  ALREADY_YOU: "このキーは既にあなたが受け取り済みです。「Get Script」ボタンからローダーを取得してください。",
  ALREADY_OTHER: "このキーは無効です。",
  KEYLESS: "このスクリプトはキー不要（キーレス）です。キーを受け取る必要はありません。「Get Script」ボタンからローダーを取得してください。",
};
const KEYLESS_RESET_MESSAGE =
  "このスクリプトはキー不要（キーレス）です。HWIDの紐付けがないため、リセットは不要です。";

export const LUARMOR_API_TIMEOUT_MS = 8_000;

export function createLuarmorHandlers({ data: dataLayer, getOwnerId }) {
  const ownerId = () => (typeof getOwnerId === "function" ? getOwnerId() : null);
  const apiOpts = { timeoutMs: LUARMOR_API_TIMEOUT_MS, brand: "luarmor" };

  async function panelScriptMeta(scriptId) {
    try {
      return await dataLayer.findScript(scriptId, apiOpts);
    } catch (err) {

      if (err?.isDataError) throw err;
      return null;
    }
  }

  async function resolveOwnedScript(query, userId) {
    const uid = String(userId || "");
    let script = await panelScriptMeta(query);
    if (script && String(script.ownerDiscordId || "") === uid) {
      return { script, ownedCount: null };
    }
    const owned = await dataLayer.listScriptsByOwner(uid, apiOpts);
    script = owned.find((s) => s.scriptId === String(query)) || null;
    return { script: script || null, ownedCount: owned.length };
  }

  function scriptResolveFailureContent(ownedCount) {
    return ownedCount === 0 ? NO_PROJECTS_MESSAGE : SCRIPT_NOT_FOUND_MESSAGE;
  }

  async function passPanelGate(interaction) {
    const permits = await dataLayer.getLuarmorPermits(apiOpts);
    return canRunPanel2(interaction.user.id, ownerId(), permits);
  }

  function memberRoleIds(interaction) {
    const cache = interaction.member?.roles?.cache;
    if (!cache) return [];
    try {
      if (typeof cache.keys === "function") return [...cache.keys()].map(String);
    } catch {

    }
    return [];
  }

  function memberIsAdmin(interaction) {
    const perms = interaction.memberPermissions ?? interaction.member?.permissions ?? null;
    if (!perms) return false;
    if (typeof perms === "bigint") return (perms & PermissionFlagsBits.Administrator) !== 0n;
    if (typeof perms.has === "function") {
      try {
        if (perms.has(PermissionFlagsBits.Administrator)) return true;
      } catch {

      }
      try {
        if (perms.has("Administrator")) return true;
      } catch {

      }
    }
    return false;
  }

  async function passKeyGate(interaction) {
    if (await passPanelGate(interaction)) return true;
    if (!interaction.guildId) return false;
    if (typeof dataLayer.getServerWhitelist !== "function") return false;
    const whitelist = await dataLayer.getServerWhitelist(interaction.guildId, apiOpts);
    return isServerWhitelisted(whitelist, interaction.user.id, memberRoleIds(interaction));
  }

  function memberRoleIdsOf(member) {
    const cache = member?.roles?.cache;
    if (!cache) return [];
    try {
      if (typeof cache.keys === "function") return [...cache.keys()].map(String);
    } catch {

    }
    return [];
  }

  async function fetchGuildMember(interaction, userId) {
    const guild = interaction.guild;
    if (guild?.members && typeof guild.members.fetch === "function") {
      try {
        return await guild.members.fetch(String(userId));
      } catch {
        return null;
      }
    }
    if (String(interaction.user?.id) === String(userId) && interaction.member) {
      return interaction.member;
    }
    return null;
  }

  async function botRoleContext(interaction) {
    const guild = interaction.guild;
    let me = guild?.members?.me || null;
    if (!me && guild?.members && typeof guild.members.fetch === "function" && interaction.client?.user?.id) {
      try {
        me = await guild.members.fetch(interaction.client.user.id);
      } catch {
        me = null;
      }
    }
    if (!me) return { known: false, canManageRoles: false, highestPosition: null };
    let canManageRoles = false;
    const perms = me.permissions;
    if (perms && typeof perms.has === "function") {
      try {
        canManageRoles =
          perms.has(PermissionFlagsBits.ManageRoles) || perms.has(PermissionFlagsBits.Administrator);
      } catch {
        canManageRoles = false;
      }
    }
    const highest = me.roles?.highest;
    return {
      known: true,
      canManageRoles,
      highestPosition: typeof highest?.position === "number" ? highest.position : null,
    };
  }

  async function whitelistRoleGrantContext(interaction, scriptId) {
    if (!interaction.guildId || typeof dataLayer.getWhitelistRoleGrant !== "function") return null;
    const config = await dataLayer.getWhitelistRoleGrant(scriptId, interaction.guildId, apiOpts);
    if (!config || !Array.isArray(config.roleIds) || config.roleIds.length === 0) return null;
    let qualificationRoleIds = [];
    try {
      if (typeof dataLayer.listScriptWhitelist === "function") {
        const listed = await dataLayer.listScriptWhitelist(scriptId, apiOpts);
        qualificationRoleIds = (listed?.roles || []).map((r) => String(r.roleId));
      }
    } catch {

    }
    let delegationRoleIds = [];
    try {
      if (typeof dataLayer.getServerWhitelist === "function") {
        const whitelist = await dataLayer.getServerWhitelist(interaction.guildId, apiOpts);
        delegationRoleIds = (whitelist?.roles || []).map((r) => String(r.id));
      }
    } catch {

    }
    const bot = await botRoleContext(interaction);
    return {
      config,
      planBase: {
        config,
        guildId: interaction.guildId,
        guildRoles: interaction.guild?.roles?.cache || null,
        botHighestPosition: bot.highestPosition,
        botCanManageRoles: bot.canManageRoles,
        qualificationRoleIds,
        delegationRoleIds,
      },
    };
  }

  async function maybeGrantWhitelistRoles(interaction, scriptId, userId) {
    try {
      const ctx = await whitelistRoleGrantContext(interaction, scriptId);
      if (!ctx) return null;
      const member = await fetchGuildMember(interaction, userId);
      if (!member) {
        return "ロール自動付与はスキップしました（対象がこのサーバーに参加していません。登録自体は完了しています）。";
      }
      const plan = planRoleGrant({ ...ctx.planBase, memberRoleIds: memberRoleIdsOf(member) });
      const result = await applyRoleGrant(member, plan, "Whitelist auto role");
      return describeGrantOutcome({ plan, added: result.added, error: result.error });
    } catch (err) {
      console.warn(`[SK Luarmor Bot] ロール自動付与に失敗しました（登録は継続）: ${err?.message || err}`);
      return "ロール自動付与は失敗しました（登録自体は完了しています）。";
    }
  }

  async function maybeRemoveWhitelistRoles(interaction, scriptId, userIds) {
    try {
      const ctx = await whitelistRoleGrantContext(interaction, scriptId);
      if (!ctx || ctx.config.removeOnUnwhitelist !== true) return null;
      let removedUsers = 0;
      let removedRoles = 0;
      let failedUsers = 0;
      for (const userId of userIds || []) {
        const member = await fetchGuildMember(interaction, userId);
        if (!member) continue;
        const plan = planRoleRemoval({ ...ctx.planBase, memberRoleIds: memberRoleIdsOf(member) });
        if (plan.toRemove.length === 0) continue;
        const result = await applyRoleRemoval(member, plan, "Whitelist removed");
        if (result.error) failedUsers++;
        else {
          removedUsers++;
          removedRoles += result.removed.length;
        }
      }
      if (removedUsers === 0 && failedUsers === 0) return null;
      const parts = [];
      if (removedUsers > 0) parts.push(`自動付与ロールを剥奪しました（${removedUsers}人・合計${removedRoles}件）。`);
      if (failedUsers > 0) {
        parts.push(`ロール剥奪に失敗した人が ${failedUsers} 人います（Bot の権限・ロール順位を確認してください）。`);
      }
      return parts.join("\n");
    } catch (err) {
      console.warn(`[SK Luarmor Bot] ロール剥奪に失敗しました（解除は継続）: ${err?.message || err}`);
      return null;
    }
  }

  async function runRetroactiveGrant(interaction, script, ctx) {
    const listed = await dataLayer.listScriptWhitelist(script.scriptId, apiOpts);
    const userIds = (listed?.entries || []).map((e) => String(e.userId));
    const summary = await retroactiveRoleGrant({
      userIds,
      fetchMember: (userId) => fetchGuildMember(interaction, userId),
      makePlan: (member) =>
        planRoleGrant({ ...ctx.planBase, memberRoleIds: memberRoleIdsOf(member) }),
    });
    return describeRetroactiveSummary(summary);
  }

  async function handleSetpanel(interaction) {
    if (!interaction.guildId) {
      return interaction.reply({ content: "/setpanel はサーバー内でのみ利用できます。", ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });
    if (!(await passPanelGate(interaction))) {
      return interaction.editReply({ content: SETPANEL_DENIED_MESSAGE });
    }
    const query = interaction.options.getString("script", true);
    const { script, ownedCount } = await resolveOwnedScript(query, interaction.user.id);
    if (!script) {
      return interaction.editReply({ content: scriptResolveFailureContent(ownedCount) });
    }
    const role = interaction.options.getRole ? interaction.options.getRole("role") : null;
    const panelMessage = await interaction.channel.send({
      embeds: [
        buildLuarmorPanelEmbed({
          projectName: script.name || "(名称未設定)",
          user: {
            username: interaction.user.username,
            avatarUrl:
              typeof interaction.user.displayAvatarURL === "function"
                ? interaction.user.displayAvatarURL()
                : null,
          },
        }),
      ],
      components: [buildLuarmorPanelButtons(script.scriptId)],
    });

    try {
      await dataLayer.saveLuarmorPanel(
        panelMessage.id,
        {
          scriptId: script.scriptId,
          roleId: role ? role.id : null,
          guildId: interaction.guildId,
          channelId: interaction.channelId,
          postedBy: interaction.user.id,
        },
        apiOpts
      );
    } catch (err) {
      console.warn(`[SK Luarmor Bot] パネル記録の保存に失敗しました（ボタンは継続動作します）: ${err?.message || err}`);
    }
    return interaction.editReply({ content: `「${script.name || "(名称未設定)"}」のパネルを投稿しました。` });
  }

  async function handleWhitelist(interaction) {

    if (!canManageLuarmorPermits(interaction.user.id, ownerId())) {
      return interaction.reply({ content: WHITELIST_DENIED_MESSAGE, ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });
    const action = interaction.options.getSubcommand(true);
    if (action === "list") {
      const permits = await dataLayer.getLuarmorPermits(apiOpts);
      return interaction.editReply({
        content:
          permits.length > 0
            ? `/setpanel の許可ユーザー（${permits.length}人）:\n${permits.map((id) => `<@${id}>`).join("\n")}`
            : "/setpanel の許可ユーザーはまだいません（オーナー本人は常時利用できます）。",
      });
    }
    const target = interaction.options.getUser ? interaction.options.getUser("user") : null;
    if (!target) {
      return interaction.editReply({
        content: "追加/削除には user オプションで対象ユーザーを指定してください。",
      });
    }
    if (action === "add") {
      await dataLayer.addLuarmorPermit(target.id, apiOpts);
      return interaction.editReply({
        content: `<@${target.id}> を /setpanel の許可ユーザーに追加しました。`,
      });
    }
    if (action === "remove") {
      await dataLayer.removeLuarmorPermit(target.id, apiOpts);
      return interaction.editReply({
        content: `<@${target.id}> を /setpanel の許可ユーザーから削除しました。`,
      });
    }
    return interaction.editReply({ content: "操作が不正です。" });
  }

  async function handleServerWhitelist(interaction) {
    if (!interaction.guildId) {
      return interaction.reply({ content: "/server-whitelist はサーバー内でのみ利用できます。", ephemeral: true });
    }
    if (!canManageServerWhitelist(interaction.user.id, ownerId(), memberIsAdmin(interaction))) {
      return interaction.reply({ content: SERVER_WHITELIST_DENIED_MESSAGE, ephemeral: true });
    }

    await interaction.deferReply({ ephemeral: true });
    const action = interaction.options.getSubcommand(true);

    if (action === "list") {
      const whitelist = await dataLayer.getServerWhitelist(interaction.guildId, apiOpts);
      if (!whitelist.roles.length && !whitelist.users.length) {
        return interaction.editReply({
          content: "このサーバーのホワイトリストには、まだロールもユーザーも登録されていません。",
        });
      }
      const lines = [
        `このサーバーのホワイトリスト（/createkey と /script-whitelist が使える人）:`,
        ...whitelist.roles.map((e) => `ロール: <@&${e.id}>`),
        ...whitelist.users.map((e) => `ユーザー: <@${e.id}>`),
      ];
      return interaction.editReply({ content: lines.join("\n") });
    }

    const role = interaction.options.getRole ? interaction.options.getRole("role") : null;
    const user = interaction.options.getUser ? interaction.options.getUser("user") : null;
    if ((role && user) || (!role && !user)) {
      return interaction.editReply({
        content: "role か user のどちらか一方だけを指定してください（両方、または未指定では登録・削除できません）。",
      });
    }
    const kind = role ? "role" : "user";
    const targetId = role ? role.id : user.id;
    const mention = role ? `<@&${targetId}>` : `<@${targetId}>`;

    if (action === "add") {
      const result = await dataLayer.addServerWhitelist(
        interaction.guildId,
        kind,
        targetId,
        { actorId: interaction.user.id },
        apiOpts
      );
      if (!result.ok) {
        return interaction.editReply({ content: "登録できませんでした。時間をおいて再度お試しください。" });
      }
      return interaction.editReply({
        content:
          result.code === "ALREADY"
            ? `${mention} は既にこのサーバーのホワイトリストに登録されています。`
            : `${mention} をこのサーバーのホワイトリストに追加しました。このサーバー内では /createkey と /script-whitelist が使えます。`,
      });
    }

    if (action === "remove") {
      const result = await dataLayer.removeServerWhitelist(interaction.guildId, kind, targetId, apiOpts);
      if (!result.ok) {
        return interaction.editReply({ content: "削除できませんでした。時間をおいて再度お試しください。" });
      }
      return interaction.editReply({
        content:
          result.code === "NOT_FOUND"
            ? `${mention} はこのサーバーのホワイトリストに登録されていません。`
            : `${mention} をこのサーバーのホワイトリストから削除しました。`,
      });
    }
    return interaction.editReply({ content: "操作が不正です。" });
  }

  async function notifyWhitelisted(interaction, targetUser, scriptId) {
    try {
      let channelId = interaction.channelId || null;
      try {
        const panel = await dataLayer.findLuarmorPanelByScript(
          scriptId,
          interaction.guildId || null,
          apiOpts
        );
        if (panel && panel.channelId) channelId = panel.channelId;
      } catch {

      }
      let dest = null;
      if (channelId && interaction.client && interaction.client.channels) {
        dest = await interaction.client.channels.fetch(channelId).catch(() => null);
      }
      if (!dest && interaction.channel && typeof interaction.channel.send === "function") {
        dest = interaction.channel;
      }
      if (!dest || typeof dest.send !== "function") return;
      await dest.send({
        content:
          `<@${targetUser.id}> You have been whitelisted!\n` +
          `You can access the script via this message --> <#${dest.id}>`,
        allowedMentions: { users: [targetUser.id] },
      });
    } catch (err) {
      console.warn(
        `[SK Luarmor Bot] ホワイトリスト通知の送信に失敗しました: ${err?.message || err}`
      );
    }
  }

  async function handleScriptWhitelist(interaction) {
    await interaction.deferReply({ ephemeral: true });
    if (!(await passKeyGate(interaction))) {
      return interaction.editReply({ content: SCRIPT_WHITELIST_DENIED_MESSAGE });
    }
    const action = interaction.options.getSubcommand(true);
    const query = interaction.options.getString("script", true);
    const { script, ownedCount } = await resolveOwnedScript(query, interaction.user.id);
    if (!script) {
      return interaction.editReply({ content: scriptResolveFailureContent(ownedCount) });
    }
    const projectName = script.name || "(名称未設定)";

    if (action === "list") {
      const result = await dataLayer.listScriptWhitelist(script.scriptId, apiOpts);
      if (!result.ok) {
        return interaction.editReply({ content: "登録一覧を取得できませんでした。" });
      }
      const roles = Array.isArray(result.roles) ? result.roles : [];
      if (!result.entries.length && !roles.length) {
        return interaction.editReply({
          content: `「${projectName}」のスクリプトホワイトリストには、まだ誰も登録されていません。`,
        });
      }
      const lines = result.entries.map((e) => {
        const via = e.origin && e.origin.startsWith("role:")
          ? `、ロール <@&${e.origin.slice("role:".length)}> 経由`
          : "";
        return `<@${e.userId}>（${e.autoIssued ? "キー自動発行" : "受け取り済みキーを紐付け"}${via}）`;
      });
      for (const r of roles) {
        lines.push(`<@&${r.roleId}>（ロール指定: 保持者が Get Script を押すと各自のキーが自動発行されます）`);
      }
      return interaction.editReply({
        content: `「${projectName}」のスクリプトホワイトリスト登録（ユーザー ${result.entries.length}人 / ロール ${roles.length}件）:\n${lines.join("\n")}`,
      });
    }

    const targetUser = interaction.options.getUser ? interaction.options.getUser("user") : null;
    const targetRole = interaction.options.getRole ? interaction.options.getRole("role") : null;
    if ((targetUser && targetRole) || (!targetUser && !targetRole)) {
      return interaction.editReply({
        content: "role か user のどちらか一方だけを指定してください（両方、または未指定では登録・削除できません）。",
      });
    }

    if (action === "add" && targetRole) {

      const result = await dataLayer.addScriptWhitelist(
        script.scriptId,
        { id: targetRole.id },
        { actorId: interaction.user.id, kind: "role" },
        apiOpts
      );
      if (result.code === "KEYLESS") {
        return interaction.editReply({
          content: `「${projectName}」はキーレス（キー不要）のスクリプトです。登録は不要で、Get Script からそのまま取得できます。`,
        });
      }
      if (result.code === "ALREADY") {
        return interaction.editReply({
          content: `<@&${targetRole.id}> は既に「${projectName}」のスクリプトホワイトリストに登録されています。`,
        });
      }
      if (!result.ok) {
        return interaction.editReply({ content: "登録できませんでした。時間をおいて再度お試しください。" });
      }
      return interaction.editReply({
        content: `<@&${targetRole.id}> を「${projectName}」のスクリプトホワイトリストに登録しました。ロール保持者が Get Script を押すと、その人専用のキーが自動発行され、キー入りのスニペットが表示されます。`,
      });
    }

    if (action === "remove" && targetRole) {

      const result = await dataLayer.removeScriptWhitelist(script.scriptId, targetRole.id, {
        ...apiOpts,
        kind: "role",
      });
      if (!result.ok) {
        return interaction.editReply({
          content: `<@&${targetRole.id}> は「${projectName}」のスクリプトホワイトリストに登録されていません。`,
        });
      }
      const detail =
        result.removedUsers > 0
          ? `（ロール経由の登録 ${result.removedUsers} 件を削除し、自動発行キー ${result.revokedKeys} 件を失効させました）`
          : "";

      const removeNote = await maybeRemoveWhitelistRoles(
        interaction,
        script.scriptId,
        result.removedUserIds || []
      );
      return interaction.editReply({
        content:
          `<@&${targetRole.id}> を「${projectName}」のスクリプトホワイトリストから削除しました${detail}。` +
          (removeNote ? `\n${removeNote}` : ""),
      });
    }

    const target = targetUser;

    if (action === "add") {
      const result = await dataLayer.addScriptWhitelist(
        script.scriptId,
        { id: target.id, username: target.username || null },
        { actorId: interaction.user.id },
        apiOpts
      );
      if (result.code === "KEYLESS") {
        return interaction.editReply({
          content: `「${projectName}」はキーレス（キー不要）のスクリプトです。登録は不要で、Get Script からそのまま取得できます。`,
        });
      }
      if (result.code === "ALREADY") {
        return interaction.editReply({
          content: `<@${target.id}> は既に「${projectName}」のスクリプトホワイトリストに登録されています。`,
        });
      }
      if (!result.ok) {
        return interaction.editReply({ content: "登録できませんでした。時間をおいて再度お試しください。" });
      }

      const replyContent = result.upgraded
        ? `<@${target.id}> はロール経由で登録されていたため、「${projectName}」への直接登録に切り替えました（キーはそのままです）。今後はロールを削除しても、この人の登録とキーは残ります。`
        : result.autoIssued
          ? `<@${target.id}> を「${projectName}」のスクリプトホワイトリストに登録しました（キーを自動発行しました）。本人が Get Script を押すと、キー入りのスニペットが表示されます。`
          : `<@${target.id}> を「${projectName}」のスクリプトホワイトリストに登録しました（受け取り済みのキーを紐付けました）。本人が Get Script を押すと、キー入りのスニペットが表示されます。`;
      await notifyWhitelisted(interaction, target, script.scriptId);

      const grantNote = await maybeGrantWhitelistRoles(interaction, script.scriptId, target.id);
      return interaction.editReply({
        content: replyContent + (grantNote ? `\n${grantNote}` : ""),
      });
    }

    if (action === "remove") {
      const result = await dataLayer.removeScriptWhitelist(script.scriptId, target.id, apiOpts);
      if (!result.ok) {
        return interaction.editReply({
          content: `<@${target.id}> は「${projectName}」のスクリプトホワイトリストに登録されていません。`,
        });
      }

      const removeNote = await maybeRemoveWhitelistRoles(interaction, script.scriptId, [target.id]);
      return interaction.editReply({
        content:
          (result.wasAutoIssued
            ? `<@${target.id}> を「${projectName}」のスクリプトホワイトリストから削除しました（自動発行したキーも失効させました）。`
            : `<@${target.id}> を「${projectName}」のスクリプトホワイトリストから削除しました（本人が受け取ったキーはそのまま残ります）。`) +
          (removeNote ? `\n${removeNote}` : ""),
      });
    }
    return interaction.editReply({ content: "操作が不正です。" });
  }

  async function handleCreatekey(interaction) {
    await interaction.deferReply({ ephemeral: true });
    if (!(await passKeyGate(interaction))) {
      return interaction.editReply({ content: CREATEKEY_DENIED_MESSAGE });
    }
    const query = interaction.options.getString("script", true);
    const { script, ownedCount } = await resolveOwnedScript(query, interaction.user.id);
    if (!script) {
      return interaction.editReply({ content: scriptResolveFailureContent(ownedCount) });
    }
    const rawAmount = interaction.options.getInteger ? interaction.options.getInteger("amount") : null;
    const amount = Math.max(1, Math.min(1000, Math.floor(Number(rawAmount) || 1)));
    const result = await dataLayer.createKeys(
      script.scriptId,
      { count: amount, actorId: interaction.user.id, actorName: interaction.user.username || null },
      apiOpts
    );
    if (!result.ok || !result.rawKeys?.length) {
      return interaction.editReply({ content: "キーを作成できませんでした。時間をおいて再度お試しください。" });
    }
    const projectName = script.name || "(名称未設定)";
    if (result.rawKeys.length === 1) {
      return interaction.editReply({
        content: `「${projectName}」のキーを1個作成しました。\n\`\`\`\n${result.rawKeys[0]}\n\`\`\``,
      });
    }

    const header = [
      "DT // FUSCATOR — キー発行",
      `スクリプト: ${projectName}`,
      `スクリプトID: ${script.scriptId}`,
      `個数: ${result.rawKeys.length}`,
      "有効期限: 無期限",
      `発行日時: ${new Date().toISOString()}`,
      "",
    ].join("\n");
    const body = header + result.rawKeys.join("\n") + "\n";
    const file = new AttachmentBuilder(Buffer.from(body, "utf8"), { name: `sk-keys-${script.scriptId}.txt` });
    return interaction.editReply({
      content:
        `「${projectName}」のキーを ${result.rawKeys.length} 個作成しました。` +
        "キーは添付の .txt ファイルに1行に1つずつ入っています（この表示は今回限りです。大切に保管してください）。",
      files: [file],
    });
  }

  async function handleWhitelistRoles(interaction) {
    if (!interaction.guildId) {
      return interaction.reply({ content: "/whitelist-roles はサーバー内でのみ利用できます。", ephemeral: true });
    }
    await interaction.deferReply({ ephemeral: true });
    if (!memberIsAdmin(interaction) && !(await passPanelGate(interaction))) {
      return interaction.editReply({ content: WHITELIST_ROLES_DENIED_MESSAGE });
    }
    const action = interaction.options.getSubcommand(true);
    const query = interaction.options.getString("script", true);
    const { script, ownedCount } = await resolveOwnedScript(query, interaction.user.id);
    if (!script) {
      return interaction.editReply({ content: scriptResolveFailureContent(ownedCount) });
    }
    const projectName = script.name || "(名称未設定)";

    if (action === "list") {
      const config = await dataLayer.getWhitelistRoleGrant(script.scriptId, interaction.guildId, apiOpts);
      if (!config) {
        return interaction.editReply({
          content: `「${projectName}」には、このサーバーでのロール自動付与は設定されていません。/whitelist-roles set で設定できます。`,
        });
      }
      return interaction.editReply({
        content: [
          `「${projectName}」のロール自動付与設定（このサーバー）:`,
          `付与ロール: ${config.roleIds.map((id) => `<@&${id}>`).join(" ")}`,
          `既存登録者への遡及付与: ${config.applyToExisting ? "する（設定時に実行済み。再実行は /whitelist-roles apply）" : "しない（これからの登録者だけ）"}`,
          `登録解除時のロール剥奪: ${config.removeOnUnwhitelist ? "する" : "しない"}`,
        ].join("\n"),
      });
    }

    if (action === "clear") {
      const cleared = await dataLayer.clearWhitelistRoleGrant(script.scriptId, interaction.guildId, apiOpts);
      return interaction.editReply({
        content: cleared
          ? `「${projectName}」のロール自動付与設定を解除しました（既に付与済みのロールはそのまま残ります）。`
          : `「${projectName}」には、このサーバーでのロール自動付与は設定されていません。`,
      });
    }

    if (action === "apply") {
      const ctx = await whitelistRoleGrantContext(interaction, script.scriptId);
      if (!ctx) {
        return interaction.editReply({
          content: `「${projectName}」には、このサーバーでのロール自動付与は設定されていません。先に /whitelist-roles set で設定してください。`,
        });
      }
      const summary = await runRetroactiveGrant(interaction, script, ctx);
      return interaction.editReply({ content: `「${projectName}」の既存登録者へロールを付与しました。\n${summary}` });
    }

    if (action === "set") {
      const roles = [];
      for (let i = 1; i <= 5; i++) {
        const role = interaction.options.getRole ? interaction.options.getRole(`role${i}`) : null;
        if (role && !roles.some((r) => String(r.id) === String(role.id))) roles.push(role);
      }
      if (roles.length === 0) {
        return interaction.editReply({ content: "role1 で付与するロールを指定してください。" });
      }

      const bot = await botRoleContext(interaction);
      if (!bot.known) {
        return interaction.editReply({
          content: "Bot 自身のメンバー情報を確認できませんでした。時間をおいて再度お試しください。",
        });
      }
      let qualificationRoleIds = [];
      try {
        const listed = await dataLayer.listScriptWhitelist(script.scriptId, apiOpts);
        qualificationRoleIds = (listed?.roles || []).map((r) => String(r.roleId));
      } catch {

      }
      let delegationRoleIds = [];
      try {
        const whitelist = await dataLayer.getServerWhitelist(interaction.guildId, apiOpts);
        delegationRoleIds = (whitelist?.roles || []).map((r) => String(r.id));
      } catch {

      }
      const checkPlan = planRoleGrant({
        config: { roleIds: roles.map((r) => String(r.id)) },
        guildId: interaction.guildId,
        memberRoleIds: [],
        guildRoles: interaction.guild?.roles?.cache || null,
        botHighestPosition: bot.highestPosition,
        botCanManageRoles: bot.canManageRoles,
        qualificationRoleIds,
        delegationRoleIds,
      });
      if (checkPlan.skipped.length > 0) {
        const lines = checkPlan.skipped.map(
          (s) => `・<@&${s.roleId}>: ${GRANT_SKIP_REASON_LABELS[s.reason] || s.reason}`
        );
        return interaction.editReply({
          content: `次のロールは自動付与に設定できないため、保存しませんでした:\n${lines.join("\n")}`,
        });
      }

      const existing = await dataLayer.getWhitelistRoleGrant(script.scriptId, interaction.guildId, apiOpts);
      const applyOpt = interaction.options.getBoolean ? interaction.options.getBoolean("apply_to_existing") : null;
      const removeOpt = interaction.options.getBoolean ? interaction.options.getBoolean("remove_on_unwhitelist") : null;
      const config = {
        roleIds: roles.map((r) => String(r.id)),
        applyToExisting: applyOpt === null || applyOpt === undefined ? existing?.applyToExisting === true : applyOpt === true,
        removeOnUnwhitelist: removeOpt === null || removeOpt === undefined ? existing?.removeOnUnwhitelist === true : removeOpt === true,
      };
      const saved = await dataLayer.setWhitelistRoleGrant(
        script.scriptId,
        interaction.guildId,
        config,
        { actorId: interaction.user.id },
        apiOpts
      );
      if (!saved) {
        return interaction.editReply({ content: "設定を保存できませんでした。時間をおいて再度お試しください。" });
      }
      const lines = [
        `「${projectName}」のロール自動付与を設定しました（このサーバー）。`,
        `付与ロール: ${saved.roleIds.map((id) => `<@&${id}>`).join(" ")}`,
        `対象: ${saved.applyToExisting ? "これからの登録者＋既存登録者" : "これからの登録者だけ"}`,
        `登録解除時のロール剥奪: ${saved.removeOnUnwhitelist ? "する" : "しない"}`,
      ];
      if (saved.applyToExisting) {
        const ctx = await whitelistRoleGrantContext(interaction, script.scriptId);
        if (ctx) lines.push(await runRetroactiveGrant(interaction, script, ctx));
      }
      return interaction.editReply({ content: lines.join("\n") });
    }
    return interaction.editReply({ content: "操作が不正です。" });
  }

  async function handleHelp(interaction) {
    const topic = interaction.options.getString ? interaction.options.getString("topic") : null;
    return interaction.reply({ embeds: [buildLuarmorHelpEmbed(topic || "overview")], ephemeral: true });
  }

  async function handleAutocomplete(interaction) {
    try {
      const focused = interaction.options.getFocused ? String(interaction.options.getFocused() || "") : "";
      const owned = await dataLayer.listScriptsByOwner(interaction.user.id, apiOpts);
      const q = focused.trim().toLowerCase();
      const choices = owned
        .filter((s) => !q || String(s.name || "").toLowerCase().includes(q) || String(s.scriptId).toLowerCase().startsWith(q))
        .slice(0, 25)
        .map((s) => ({
          name: `${s.name || "(名称未設定)"} (${s.scriptId})`.slice(0, 100),
          value: s.scriptId,
        }));
      return await interaction.respond(choices);
    } catch {
      try {
        return await interaction.respond([]);
      } catch {

      }
    }
  }

  async function handleButton(interaction) {
    const parsed = parseLuarmorButtonId(interaction.customId);
    if (!parsed) return;
    const { action, scriptId } = parsed;

    if (action === "redeem") {

      return interaction.showModal(buildLuarmorRedeemModal(scriptId));
    }

    await interaction.deferReply({ ephemeral: true });

    const statusOpts = { ...apiOpts, roleIds: memberRoleIds(interaction) };
    const gateStatus = await dataLayer.getUserKeyStatus(scriptId, interaction.user.id, statusOpts);
    if (!gateStatus) {
      return interaction.editReply({ content: "対象のスクリプトが見つかりませんでした。" });
    }
    if (!gateStatus.whitelisted) {
      return interaction.editReply({ embeds: [buildNotWhitelistedEmbed()] });
    }

    if (action === "get") {

      if (typeof dataLayer.getScriptWhitelistSnippet === "function") {
        const snippet = await dataLayer.getScriptWhitelistSnippet(scriptId, interaction.user.id, {
          ...apiOpts,
          roleIds: memberRoleIds(interaction),
          username: interaction.user.username || null,
        });
        if (snippet) {

          let grantNote = null;
          if (snippet.newlyRegistered === true) {
            grantNote = await maybeGrantWhitelistRoles(interaction, scriptId, interaction.user.id);
          }
          return interaction.editReply({
            ...buildLuarmorScriptPayload(
              buildScriptWhitelistSnippet(snippet),
              grantNote || ""
            ),
          });
        }
      }
      const result = await dataLayer.getLoader(scriptId, interaction.user, apiOpts);
      if (result.status === "no_base_url") {
        return interaction.editReply({
          content: "ローダー生成にはサーバー側で BASE_URL（公開URL）を設定する必要があります。",
        });
      }
      if (result.status === "not_found") {
        return interaction.editReply({ content: "対象のスクリプトが見つかりませんでした。" });
      }
      if (result.status === "no_key") {
        return interaction.editReply({
          content: "まだこのスクリプトのキーを受け取っていません。先に「Redeem Key」ボタンからキーを受け取ってください。",
        });
      }
      if (result.status === "decrypt_failed") {
        return interaction.editReply({
          content: "キーを復号できませんでした。サーバー管理者に連絡してください。",
        });
      }

      return interaction.editReply(buildLuarmorScriptPayload(result.loaderCode));
    }

    if (action === "reset") {
      const meta = await panelScriptMeta(scriptId);
      if (meta?.keyless) {
        return interaction.editReply({ content: KEYLESS_RESET_MESSAGE });
      }
      const result = await dataLayer.resetHwid(scriptId, interaction.user.id, apiOpts);
      if (result.ok) {
        return interaction.editReply({
          content: "HWIDとRobloxユーザーの紐付けをリセットしました。次回ローダーを実行したときに新しいHWIDとユーザーがバインドされます。",
        });
      }
      const messages = {
        NO_KEY: "まだこのスクリプトのキーを受け取っていません。先に「Redeem Key」ボタンからキーを受け取ってください。",
        SCRIPT_NOT_FOUND: "対象のスクリプトが見つかりませんでした。",
        NOT_BOUND: "まだHWID／Robloxユーザーがバインドされていません。初回実行時に自動でバインドされます。",
        COOLDOWN: `HWIDリセットはクールダウン中です（あと約${result.remainingHours}時間お待ちください）。`,
      };
      return interaction.editReply({
        content: messages[result.code] || "HWIDをリセットできませんでした。",
      });
    }

    if (action === "role") {
      const panel = await dataLayer.getLuarmorPanel(interaction.message?.id, apiOpts).catch(() => null);
      if (!panel) {
        return interaction.editReply({
          content: "このパネルの情報が見つかりませんでした（パネルを投稿し直してください）。",
        });
      }
      if (!panel.roleId) {
        return interaction.editReply({
          content: "このパネルには Get Role 用のロールが設定されていません。",
        });
      }
      const status = await dataLayer.getUserKeyStatus(scriptId, interaction.user.id, statusOpts);
      if (!status) {
        return interaction.editReply({ content: "対象のスクリプトが見つかりませんでした。" });
      }
      if (!status.whitelisted) {
        return interaction.editReply({
          content: "ロールを取得できるのは、このプロジェクトのキーを受け取り済み（ホワイトリスト済み）の人だけです。先に「Redeem Key」ボタンからキーを受け取ってください。",
        });
      }
      let member = interaction.member;
      try {
        if (!member || typeof member.roles?.add !== "function") {
          member = await interaction.guild.members.fetch(interaction.user.id);
        }
      } catch {
        member = interaction.member;
      }
      const hasRole =
        member?.roles?.cache && typeof member.roles.cache.has === "function"
          ? member.roles.cache.has(panel.roleId)
          : false;
      if (hasRole) {
        return interaction.editReply({ content: "既にそのロールを持っています。" });
      }
      try {
        await member.roles.add(panel.roleId);
      } catch {
        return interaction.editReply({
          content:
            "ロールを付与できませんでした。Bot に「ロールの管理」権限があることと、対象ロールより Bot のロールが上位にあることを確認してください。",
        });
      }
      return interaction.editReply({ content: `<@&${panel.roleId}> を付与しました。` });
    }

    if (action === "stats") {
      const status = await dataLayer.getUserKeyStatus(scriptId, interaction.user.id, statusOpts);
      if (!status) {
        return interaction.editReply({ content: "対象のスクリプトが見つかりませんでした。" });
      }
      return interaction.editReply({
        embeds: [buildStatsEmbed({ projectName: status.scriptName || scriptId, status })],
      });
    }
  }

  async function handleRedeemModal(interaction) {
    const scriptId = parseLuarmorRedeemModalId(interaction.customId);
    if (!scriptId) return;

    await interaction.deferReply({ ephemeral: true });
    const rawKey = interaction.fields.getTextInputValue(LUARMOR_KEY_INPUT_ID);
    const result = await dataLayer.redeemKey(scriptId, rawKey, interaction.user, apiOpts);
    if (!result.ok) {
      return interaction.editReply({
        content: REDEEM_ERRORS[result.code] || "キーを受け取れませんでした。",
      });
    }

    let dmNote = "";
    const panelMessage = interaction.message;
    if (panelMessage && interaction.guildId) {
      const url = panelMessageUrl({
        guildId: interaction.guildId,
        channelId: panelMessage.channelId || interaction.channelId,
        messageId: panelMessage.id,
      });
      try {
        await interaction.user.send(buildWhitelistDmContent({ userId: interaction.user.id, panelUrl: url }));
      } catch {
        dmNote = "\n（ホワイトリスト通知のDMを送信できませんでした。DMを開放している場合はDMにも送られます）";
      }
    }

    const grantNote = await maybeGrantWhitelistRoles(interaction, scriptId, interaction.user.id);
    return interaction.editReply({
      content:
        `キーを受け取りました。「${result.record?.name || ""}」のローダーを「Get Script」ボタンから取得できます。` +
        dmNote +
        (grantNote ? `\n${grantNote}` : ""),
    });
  }

  return {
    handleSetpanel,
    handleWhitelist,
    handleScriptWhitelist,
    handleCreatekey,
    handleServerWhitelist,
    handleWhitelistRoles,
    handleHelp,
    handleAutocomplete,
    handleButton,
    handleRedeemModal,
  };
}

const handlers = createLuarmorHandlers({ data, getOwnerId: () => appOwnerId });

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
  console.log(`[SK Luarmor Bot] ログインしました: ${c.user.tag}`);
  appOwnerId = await resolveAppOwnerId(c);
  if (appOwnerId) {
    console.log(`[SK Luarmor Bot] アプリケーションオーナーを解決しました（ID: ${appOwnerId}）`);
  } else {
    console.warn("[SK Luarmor Bot] アプリケーションオーナーを解決できませんでした。/setpanel は全員拒否になります。");
  }
  try {
    await registerLuarmorCommands(c);
  } catch (err) {
    console.error("[SK Luarmor Bot] コマンド登録に失敗しました:", err);
  }
});

client.on(Events.InteractionCreate, async (interaction) => {
  try {
    if (interaction.isAutocomplete()) {
      if (
        interaction.commandName === SETPANEL_COMMAND_NAME ||
        interaction.commandName === SCRIPT_WHITELIST_COMMAND_NAME ||
        interaction.commandName === CREATEKEY_COMMAND_NAME ||
        interaction.commandName === WHITELIST_ROLES_COMMAND_NAME
      ) {
        return await handlers.handleAutocomplete(interaction);
      }
      return;
    }
    if (interaction.isChatInputCommand()) {
      if (interaction.commandName === SETPANEL_COMMAND_NAME) return await handlers.handleSetpanel(interaction);
      if (interaction.commandName === WHITELIST_COMMAND_NAME) return await handlers.handleWhitelist(interaction);
      if (interaction.commandName === SCRIPT_WHITELIST_COMMAND_NAME) return await handlers.handleScriptWhitelist(interaction);
      if (interaction.commandName === CREATEKEY_COMMAND_NAME) return await handlers.handleCreatekey(interaction);
      if (interaction.commandName === SERVER_WHITELIST_COMMAND_NAME) return await handlers.handleServerWhitelist(interaction);
      if (interaction.commandName === WHITELIST_ROLES_COMMAND_NAME) return await handlers.handleWhitelistRoles(interaction);
      if (interaction.commandName === HELP_COMMAND_NAME) return await handlers.handleHelp(interaction);
      return;
    }
    if (interaction.isButton()) return await handlers.handleButton(interaction);
    if (interaction.isModalSubmit()) return await handlers.handleRedeemModal(interaction);
  } catch (err) {
    console.error("[SK Luarmor Bot] interaction error:", err);
    const content = err.isDataError ? err.message : "処理中にエラーが発生しました。";
    if (interaction.isRepliable && interaction.isRepliable()) {
      if (interaction.deferred && !interaction.replied) {
        await interaction.editReply({ content }).catch(() => {});
      } else if (!interaction.replied && !interaction.deferred) {
        await interaction.reply({ content, ephemeral: true }).catch(() => {});
      }
    }
  }
});

export async function startLuarmorBot() {
  if (!TOKEN) {
    console.warn("[SK Luarmor Bot] LUARMOR_BOT_TOKEN が未設定のため、ログインをスキップします。");
    return false;
  }
  try {
    await client.login(TOKEN);
    return true;
  } catch (err) {
    console.error(`[SK Luarmor Bot] Discord へのログインに失敗しました: ${err && err.message ? err.message : err}`);
    return false;
  }
}

if (IS_MAIN_MODULE) {
  if (data.isApiMode()) {
    data.ping().then((r) => {
      if (r.reachable && r.status === 200) {
        console.log("[SK Luarmor Bot] Web API への接続を確認しました。");
      } else {
        console.warn("[SK Luarmor Bot] Web API に到達できませんでした。Bot は起動しますが、コマンドは Web 側が復旧するまでエラーになります。");
      }
    }).catch(() => {});
  }
  console.log(
    data.isApiMode()
      ? `[SK Luarmor Bot] データモード: APIモード（Web API: ${process.env.WEB_API_BASE_URL}）`
      : "[SK Luarmor Bot] データモード: ローカルモード（shared/ + data/ を直接使用）"
  );
  startLuarmorBot().then((ok) => {
    if (!ok) process.exit(1);
  });
}
