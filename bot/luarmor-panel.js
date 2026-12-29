import {
  ActionRowBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  InteractionContextType,
  ModalBuilder,
  SlashCommandBuilder,
  SlashCommandSubcommandBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";
import { buildLoaderOverflowPayload, DISCORD_CONTENT_LIMIT } from "./panel.js";

export const LUARMOR_PANEL_COLOR = 0xffa500;

export const LUARMOR_PANEL_PREFIX = "lua2";
export const LUARMOR_REDEEM_MODAL_PREFIX = "lua2-redeem";
export const LUARMOR_KEY_INPUT_ID = "key";

export const SETPANEL_COMMAND_NAME = "setpanel";
export const SETPANEL_COMMAND_DESCRIPTION = "Post the control panel for a project in this channel";
export const WHITELIST_COMMAND_NAME = "whitelist";
export const WHITELIST_COMMAND_DESCRIPTION = "Manage who can use /setpanel (bot owner only)";
export const SCRIPT_WHITELIST_COMMAND_NAME = "script-whitelist";
export const SCRIPT_WHITELIST_COMMAND_DESCRIPTION = "Manage a project's whitelist (users get a key auto-issued)";
export const CREATEKEY_COMMAND_NAME = "createkey";
export const CREATEKEY_COMMAND_DESCRIPTION = "Create keys for a project";
export const SERVER_WHITELIST_COMMAND_NAME = "server-whitelist";
export const SERVER_WHITELIST_COMMAND_DESCRIPTION =
  "Manage who can use /createkey and /script-whitelist in this server";
export const WHITELIST_ROLES_COMMAND_NAME = "whitelist-roles";
export const WHITELIST_ROLES_COMMAND_DESCRIPTION =
  "Auto-grant roles to whitelisted users of a project in this server";
export const HELP_COMMAND_NAME = "help";
export const HELP_COMMAND_DESCRIPTION = "Show how to use this bot's commands";

function addScriptOption(builder, description) {
  return builder.addStringOption((opt) =>
    opt.setName("script").setDescription(description).setRequired(true).setAutocomplete(true)
  );
}

export function buildLuarmorCommands() {
  const whitelistRolesSet = new SlashCommandSubcommandBuilder()
    .setName("set")
    .setDescription("Set roles auto-granted to newly whitelisted users (replaces current setting)");
  addScriptOption(whitelistRolesSet, "The project to auto-grant roles for");
  for (let i = 1; i <= 5; i++) {
    whitelistRolesSet.addRoleOption((opt) =>
      opt
        .setName(`role${i}`)
        .setDescription(i === 1 ? "Role to auto-grant" : `Additional role to auto-grant (optional)`)
        .setRequired(i === 1)
    );
  }
  whitelistRolesSet
    .addBooleanOption((opt) =>
      opt
        .setName("apply_to_existing")
        .setDescription("Also grant to already-whitelisted users now (default: new registrations only)")
        .setRequired(false)
    )
    .addBooleanOption((opt) =>
      opt
        .setName("remove_on_unwhitelist")
        .setDescription("Remove these roles when a user is unwhitelisted (default: keep)")
        .setRequired(false)
    );

  const whitelistRolesList = new SlashCommandSubcommandBuilder()
    .setName("list")
    .setDescription("Show the auto-grant role setting for a project in this server");
  addScriptOption(whitelistRolesList, "The project to show the setting for");
  const whitelistRolesApply = new SlashCommandSubcommandBuilder()
    .setName("apply")
    .setDescription("Grant the configured roles to already-whitelisted users in this server now");
  addScriptOption(whitelistRolesApply, "The project to apply roles for");
  const whitelistRolesClear = new SlashCommandSubcommandBuilder()
    .setName("clear")
    .setDescription("Clear the auto-grant role setting (already-granted roles are kept)");
  addScriptOption(whitelistRolesClear, "The project to clear the setting for");

  const scriptWhitelistAdd = new SlashCommandSubcommandBuilder()
    .setName("add")
    .setDescription("Register a user or role to a project (users get a key auto-issued)");
  addScriptOption(scriptWhitelistAdd, "The project to register the user or role to");
  scriptWhitelistAdd
    .addUserOption((opt) =>
      opt.setName("user").setDescription("The user to register (specify either user or role)").setRequired(false)
    )
    .addRoleOption((opt) =>
      opt.setName("role").setDescription("The role to register (specify either user or role; holders get their own key on Get Script)").setRequired(false)
    );
  const scriptWhitelistRemove = new SlashCommandSubcommandBuilder()
    .setName("remove")
    .setDescription("Remove a user or role from a project's whitelist");
  addScriptOption(scriptWhitelistRemove, "The project to remove the user or role from");
  scriptWhitelistRemove
    .addUserOption((opt) =>
      opt.setName("user").setDescription("The user to remove (specify either user or role)").setRequired(false)
    )
    .addRoleOption((opt) =>
      opt.setName("role").setDescription("The role to remove (specify either user or role)").setRequired(false)
    );
  const scriptWhitelistList = new SlashCommandSubcommandBuilder()
    .setName("list")
    .setDescription("List users and roles registered to a project");
  addScriptOption(scriptWhitelistList, "The project to list registrations for");

  const setpanel = new SlashCommandBuilder()
    .setName(SETPANEL_COMMAND_NAME)
    .setDescription(SETPANEL_COMMAND_DESCRIPTION)
    .setContexts(InteractionContextType.Guild);
  addScriptOption(setpanel, "The project to post the control panel for");
  setpanel.addRoleOption((opt) =>
    opt
      .setName("role")
      .setDescription("Role given to buyers with the Get Role button (optional)")
      .setRequired(false)
  );

  const createkey = new SlashCommandBuilder()
    .setName(CREATEKEY_COMMAND_NAME)
    .setDescription(CREATEKEY_COMMAND_DESCRIPTION);
  addScriptOption(createkey, "The project to create keys for");
  createkey.addIntegerOption((opt) =>
    opt
      .setName("amount")
      .setDescription("How many keys to create (1-1000, default 1)")
      .setRequired(false)
      .setMinValue(1)
      .setMaxValue(1000)
  );

  return [
    setpanel,
    new SlashCommandBuilder()
      .setName(WHITELIST_COMMAND_NAME)
      .setDescription(WHITELIST_COMMAND_DESCRIPTION)
      .addSubcommand((sub) =>
        sub
          .setName("add")
          .setDescription("Add a user who can use /setpanel")
          .addUserOption((opt) =>
            opt.setName("user").setDescription("The user to add").setRequired(true)
          )
      )
      .addSubcommand((sub) =>
        sub
          .setName("remove")
          .setDescription("Remove a user who can use /setpanel")
          .addUserOption((opt) =>
            opt.setName("user").setDescription("The user to remove").setRequired(true)
          )
      )
      .addSubcommand((sub) =>
        sub.setName("list").setDescription("List users who can use /setpanel")
      ),
    new SlashCommandBuilder()
      .setName(SCRIPT_WHITELIST_COMMAND_NAME)
      .setDescription(SCRIPT_WHITELIST_COMMAND_DESCRIPTION)
      .addSubcommand(scriptWhitelistAdd)
      .addSubcommand(scriptWhitelistRemove)
      .addSubcommand(scriptWhitelistList),
    createkey,
    new SlashCommandBuilder()
      .setName(SERVER_WHITELIST_COMMAND_NAME)
      .setDescription(SERVER_WHITELIST_COMMAND_DESCRIPTION)
      .setContexts(InteractionContextType.Guild)
      .addSubcommand((sub) =>
        sub
          .setName("add")
          .setDescription("Allow a role or user to use /createkey and /script-whitelist in this server")
          .addRoleOption((opt) =>
            opt.setName("role").setDescription("The role to allow (specify either role or user)").setRequired(false)
          )
          .addUserOption((opt) =>
            opt.setName("user").setDescription("The user to allow (specify either role or user)").setRequired(false)
          )
      )
      .addSubcommand((sub) =>
        sub
          .setName("remove")
          .setDescription("Remove a role or user from this server's list")
          .addRoleOption((opt) =>
            opt.setName("role").setDescription("The role to remove (specify either role or user)").setRequired(false)
          )
          .addUserOption((opt) =>
            opt.setName("user").setDescription("The user to remove (specify either role or user)").setRequired(false)
          )
      )
      .addSubcommand((sub) =>
        sub.setName("list").setDescription("List roles and users allowed in this server")
      ),
    new SlashCommandBuilder()
      .setName(WHITELIST_ROLES_COMMAND_NAME)
      .setDescription(WHITELIST_ROLES_COMMAND_DESCRIPTION)
      .setContexts(InteractionContextType.Guild)
      .addSubcommand(whitelistRolesSet)
      .addSubcommand(whitelistRolesList)
      .addSubcommand(whitelistRolesApply)
      .addSubcommand(whitelistRolesClear),
    new SlashCommandBuilder()
      .setName(HELP_COMMAND_NAME)
      .setDescription(HELP_COMMAND_DESCRIPTION)
      .addStringOption((opt) =>
        opt
          .setName("topic")
          .setDescription("What to show help for (default: overview)")
          .setRequired(false)
          .addChoices(
            { name: "Overview — all commands", value: "overview" },
            { name: "Panel — /setpanel and panel buttons", value: "panel" },
            { name: "Whitelist — /script-whitelist and /whitelist", value: "whitelist" },
            { name: "Keys — /createkey", value: "keys" },
            { name: "Auto roles — /whitelist-roles", value: "roles" },
            { name: "Server delegation — /server-whitelist", value: "server" }
          )
      ),
  ].map((c) => c.toJSON());
}

export const LUARMOR_HELP_TOPICS = {
  overview: {
    title: "コマンド一覧",
    lines: [
      "`/setpanel` — プロジェクトのパネルをこのチャンネルに投稿（Botオーナー＋許可ユーザー、サーバー内のみ）",
      "`/script-whitelist add|remove|list` — プロジェクトへユーザー／ロールを登録（キー自動発行）",
      "`/createkey` — プロジェクトのキーを作成（1〜1000個）",
      "`/whitelist-roles set|list|apply|clear` — 登録者にロールを自動付与する設定（このサーバー用）",
      "`/server-whitelist add|remove|list` — このサーバーで上記2コマンドを使える人を指定（管理者＋Botオーナー）",
      "`/whitelist add|remove|list` — /setpanel を使える人を管理（Botオーナーのみ）",
      "`/help topic:...` — 項目ごとの詳しい説明",
      "",
      "購入者はパネルのボタン（Redeem Key / Get Script / Get Role / Reset HWID / Get Stats）を使います。コマンドは販売者向けです。",
    ],
  },
  panel: {
    title: "/setpanel とパネルボタン",
    lines: [
      "`/setpanel script:<プロジェクト> [role:<ロール>]` でパネルを投稿します（サーバー内のみ）。",
      "`role` を付けると、購入者が Get Role ボタンでそのロールを受け取れます。",
      "ボタン: Redeem Key（キー受け取り）/ Get Script（ローダー取得）/ Get Role / Reset HWID / Get Stats。",
      "Redeem 以外のボタンはホワイトリスト済みの人だけ使えます。",
      "使える人: Botオーナー本人と `/whitelist` で許可されたユーザー。",
    ],
  },
  whitelist: {
    title: "/script-whitelist と /whitelist",
    lines: [
      "`/script-whitelist add script:<プロジェクト> user:<ユーザー>` — 登録してキーを自動発行。本人は Get Script で受け取れます。登録通知がパネルのチャンネルに投稿されます。",
      "`/script-whitelist add script:<プロジェクト> role:<ロール>` — ロール保持者全員に資格を付与。各自のキーは Get Script を押した時に発行されます。",
      "`/script-whitelist remove` — 登録解除。自動発行キーは失効します（本人が Redeem したキーは残ります）。",
      "`/script-whitelist list` — 登録一覧。",
      "`/whitelist` は購入者登録ではなく、/setpanel を使える販売者側の許可リストです（Botオーナーのみ）。",
      "使える人: Botオーナー＋許可ユーザー、または `/server-whitelist` で指定されたこのサーバーのメンバー。対象は実行者本人のプロジェクトだけです。",
    ],
  },
  keys: {
    title: "/createkey",
    lines: [
      "`/createkey script:<プロジェクト> [amount:<個数>]` — 通常キーを作成します（既定1個、最大1000個）。",
      "1個はその場に表示、2個以上は .txt 添付で返ります（表示は今回限り）。",
      "購入者が Redeem Key で受け取るとホワイトリスト済みになります。",
      "使える人: /script-whitelist と同じです。対象は実行者本人のプロジェクトだけです。",
    ],
  },
  roles: {
    title: "/whitelist-roles（ロール自動付与）",
    lines: [
      "`/whitelist-roles set script:<プロジェクト> role1:<ロール> [role2〜role5]` — このサーバーで、そのプロジェクトに新規登録された人へロールを自動付与します（最大5個）。",
      "付与のタイミング: `/script-whitelist add`（ユーザー指定）・Redeem Key 成功・ロール経由の初回 Get Script。",
      "`apply_to_existing:true` を付けると、既に登録済みの人（このサーバー参加者）へもその場で付与します。後から付与し直す場合は `/whitelist-roles apply`。",
      "`remove_on_unwhitelist:true` で、登録解除時にロールも剥奪します（既定は剥奪しません）。",
      "`/whitelist-roles list` で現在の設定、`/whitelist-roles clear` で設定解除（付与済みロールは残ります）。",
      "注意: Bot に「ロールの管理」権限があり、Bot のロールが付与対象より上位にある必要があります。資格ロール（/script-whitelist のロール指定）と委任ロール（/server-whitelist）は安全のため付与対象にできません。",
      "使える人: Botオーナー＋許可ユーザー、またはこのサーバーの管理者。対象は実行者本人のプロジェクトだけです。",
    ],
  },
  server: {
    title: "/server-whitelist（サーバー別委任）",
    lines: [
      "`/server-whitelist add role:<ロール>` または `user:<ユーザー>` — 指定した人はこのサーバーの中でのみ `/createkey` と `/script-whitelist` が使えます。",
      "他のサーバーや DM では使えません。使えるプロジェクトは実行者本人のものだけです。",
      "`/server-whitelist remove` / `list` で解除・一覧。",
      "使える人: このサーバーの管理者（Administrator）と Botオーナー。",
    ],
  },
};

export function buildLuarmorHelpEmbed(topic = "overview") {
  const entry = LUARMOR_HELP_TOPICS[topic] || LUARMOR_HELP_TOPICS.overview;
  return new EmbedBuilder()
    .setTitle(`❓ ${entry.title}`)
    .setDescription(entry.lines.join("\n"))
    .setColor(LUARMOR_PANEL_COLOR);
}

export function buildScriptWhitelistSnippet({ key, loaderUrl }) {
  return [
    `script_key="${key}";`,
    `loadstring(game:HttpGet("${loaderUrl}"))()`,
  ].join("\n");
}

export function buildLuarmorScriptMessage(code) {
  return ["Here is your script:", "```", String(code ?? ""), "```"].join("\n");
}

export function buildLuarmorScriptPayload(code, note = "") {
  const message = buildLuarmorScriptMessage(code) + (note ? "\n" + note : "");
  if (message.length <= DISCORD_CONTENT_LIMIT) return { content: message };
  const payload = buildLoaderOverflowPayload(String(code ?? ""));
  if (note) payload.content += "\n" + note;
  return payload;
}

export function isLuarmorOwner(userId, ownerId) {
  return Boolean(userId && ownerId) && String(userId) === String(ownerId);
}

export function canManageLuarmorPermits(userId, ownerId) {
  return isLuarmorOwner(userId, ownerId);
}

export function canRunPanel2(userId, ownerId, permitIds) {
  if (isLuarmorOwner(userId, ownerId)) return true;
  if (!userId) return false;
  return (permitIds || []).map(String).includes(String(userId));
}

export function canManageServerWhitelist(userId, ownerId, hasAdministrator) {
  if (isLuarmorOwner(userId, ownerId)) return true;
  return hasAdministrator === true;
}

export function isServerWhitelisted(whitelist, userId, memberRoleIds) {
  if (!whitelist || !userId) return false;
  const uid = String(userId);
  if ((whitelist.users || []).some((e) => String(e?.id ?? e) === uid)) return true;
  const held = new Set((memberRoleIds || []).map(String));
  if (held.size === 0) return false;
  return (whitelist.roles || []).some((e) => held.has(String(e?.id ?? e)));
}

const pad2 = (n) => String(n).padStart(2, "0");

export function formatPanelFooterDate(date) {
  const d = date instanceof Date ? date : new Date(date);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}, ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function buildLuarmorPanelEmbed({ projectName, user, now = new Date() }) {
  const name = String(projectName || "");
  const embed = new EmbedBuilder()
    .setTitle(`${name} Control Panel`)
    .setDescription(
      [
        `This control panel is for the project: **${name}**`,
        "If you're buyer, click on the buttons below to redeem your key, get the script or get your role",
      ].join("\n")
    )
    .setColor(LUARMOR_PANEL_COLOR)
    .setFooter({
      text: `Sent by ${user?.username || ""} | ${formatPanelFooterDate(now)}`,
      iconURL: user?.avatarUrl || undefined,
    });
  return embed;
}

export function luarmorButtonId(action, scriptId) {
  return `${LUARMOR_PANEL_PREFIX}:${action}:${scriptId}`;
}
export const redeemButtonId2 = (scriptId) => luarmorButtonId("redeem", scriptId);
export const getScriptButtonId2 = (scriptId) => luarmorButtonId("get", scriptId);
export const getRoleButtonId2 = (scriptId) => luarmorButtonId("role", scriptId);
export const resetHwidButtonId2 = (scriptId) => luarmorButtonId("reset", scriptId);
export const getStatsButtonId2 = (scriptId) => luarmorButtonId("stats", scriptId);

export function parseLuarmorButtonId(customId) {
  const parts = String(customId || "").split(":");
  if (parts.length !== 3 || parts[0] !== LUARMOR_PANEL_PREFIX) return null;
  if (!["redeem", "get", "role", "reset", "stats"].includes(parts[1])) return null;
  return { action: parts[1], scriptId: parts[2] };
}

export function buildLuarmorPanelButtons(scriptId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(redeemButtonId2(scriptId))
      .setEmoji("🔑")
      .setLabel("Redeem Key")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(getScriptButtonId2(scriptId))
      .setEmoji("📜")
      .setLabel("Get Script")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(getRoleButtonId2(scriptId))
      .setEmoji("👤")
      .setLabel("Get Role")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(resetHwidButtonId2(scriptId))
      .setEmoji("⚙️")
      .setLabel("Reset HWID")
      .setStyle(ButtonStyle.Secondary),
    new ButtonBuilder()
      .setCustomId(getStatsButtonId2(scriptId))
      .setEmoji("📊")
      .setLabel("Get Stats")
      .setStyle(ButtonStyle.Secondary)
  );
}

export const LUARMOR_REDEEM_MODAL_TITLE = "🔑 Redeem a key";
export const LUARMOR_REDEEM_INPUT_LABEL = "Enter script key below:";
export const LUARMOR_REDEEM_INPUT_PLACEHOLDER = "VZeGvaxErVhZfVBLUqGqYHuVxTmfOhDm";

export function luarmorRedeemModalId(scriptId) {
  return `${LUARMOR_REDEEM_MODAL_PREFIX}:${scriptId}`;
}

export function parseLuarmorRedeemModalId(customId) {
  const parts = String(customId || "").split(":");
  if (parts.length !== 2 || parts[0] !== LUARMOR_REDEEM_MODAL_PREFIX) return null;
  return parts[1];
}

export function buildLuarmorRedeemModal(scriptId) {
  const modal = new ModalBuilder()
    .setCustomId(luarmorRedeemModalId(scriptId))
    .setTitle(LUARMOR_REDEEM_MODAL_TITLE);
  const input = new TextInputBuilder()
    .setCustomId(LUARMOR_KEY_INPUT_ID)
    .setLabel(LUARMOR_REDEEM_INPUT_LABEL)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(LUARMOR_REDEEM_INPUT_PLACEHOLDER)
    .setRequired(true)
    .setMinLength(10)
    .setMaxLength(40);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export const NOT_WHITELISTED_COLOR = 0xff0000;
export const NOT_WHITELISTED_TITLE = "Not whitelisted!";
export const NOT_WHITELISTED_DESCRIPTION =
  "You need to be whitelisted to get this script.\nIf you have a script key, click on the Redeem button below to redeem it";

export function buildNotWhitelistedEmbed(now = new Date()) {
  return new EmbedBuilder()
    .setTitle(NOT_WHITELISTED_TITLE)
    .setDescription(NOT_WHITELISTED_DESCRIPTION)
    .setColor(NOT_WHITELISTED_COLOR)
    .setTimestamp(now);
}

export function panelMessageUrl({ guildId, channelId, messageId }) {
  return `https://discord.com/channels/${guildId}/${channelId}/${messageId}`;
}

export function buildWhitelistDmContent({ userId, panelUrl }) {
  return `<@${userId}> You have been whitelisted!\nYou can access the script via this message --> ${panelUrl}`;
}

function fmtDateTime(iso) {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return String(iso);
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}

export function buildStatsEmbed({ projectName, status }) {
  const lines = [];
  if (status.keyless) {
    lines.push("**Whitelisted:** Yes (keyless — no key required)");
  } else if (status.whitelisted && !status.key && status.viaRoleId) {

    lines.push("**Whitelisted:** Yes (via a whitelisted role — your own key is issued when you press Get Script)");
  } else if (status.whitelisted && status.key) {
    lines.push("**Whitelisted:** Yes");
    lines.push(`**Key:** \`${status.key.prefix}…\` (${status.key.status})`);
    lines.push(`**HWID:** ${status.key.hwidBound ? "Bound" : "Not bound"}`);
    lines.push(`**Key expiry:** ${status.key.expiresAt ? fmtDateTime(status.key.expiresAt) : "No expiry"}`);
    if (status.key.redeemedAt) lines.push(`**Redeemed:** ${fmtDateTime(status.key.redeemedAt)}`);
    lines.push(`**Executions:** ${status.key.executionCount ?? 0}`);
    if (status.key.lastExecutedAt) lines.push(`**Last executed:** ${fmtDateTime(status.key.lastExecutedAt)}`);
  } else {
    lines.push("**Whitelisted:** No");
    lines.push("You have not redeemed a key for this project yet. Use **🔑 Redeem Key** first.");
  }
  return new EmbedBuilder()
    .setTitle(`📊 ${projectName} — Your Stats`)
    .setDescription(lines.join("\n"))
    .setColor(0x5865f2);
}
