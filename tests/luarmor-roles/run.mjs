import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

const tmp = mkdtempSync(join(tmpdir(), "luarmor-roles-"));
const statePath = join(tmp, "luarmor.json");

writeFileSync(
  statePath,
  JSON.stringify({ permits: ["p1"], panels: {}, scriptWhitelist: {}, scriptWhitelistRoles: {}, serverWhitelist: {} }),
  "utf8"
);
process.env.SK_LUARMOR_STATE_PATH = statePath;

const roles = await import(join(root, "bot", "luarmor-roles.js"));
const panel = await import(join(root, "bot", "luarmor-panel.js"));
const state = await import(join(root, "shared", "luarmorState.js"));
const { createLuarmorHandlers } = await import(join(root, "bot", "luarmor.js"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const eq = (name, actual, expected) =>
  check(name, JSON.stringify(actual) === JSON.stringify(expected),
    JSON.stringify(actual) === JSON.stringify(expected) ? "" : `expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);

const guildRoles = new Map([
  ["g1", { id: "g1", position: 0, managed: false }],
  ["buyer", { id: "buyer", position: 3, managed: false }],
  ["vip", { id: "vip", position: 4, managed: false }],
  ["qual", { id: "qual", position: 2, managed: false }],
  ["delegate", { id: "delegate", position: 5, managed: false }],
  ["managed1", { id: "managed1", position: 6, managed: true }],
  ["high", { id: "high", position: 10, managed: false }],
  ["same", { id: "same", position: 9, managed: false }],
]);
const planBase = {
  guildId: "g1",
  guildRoles,
  botHighestPosition: 9,
  botCanManageRoles: true,
  qualificationRoleIds: ["qual"],
  delegationRoleIds: ["delegate"],
};

{
  const plan = roles.planRoleGrant({ ...planBase, config: { roleIds: ["buyer", "vip"] }, memberRoleIds: [] });
  eq("plan: normal grant", plan.toAdd, ["buyer", "vip"]);
  eq("plan: normal no skip", plan.skipped, []);
}
{
  const plan = roles.planRoleGrant({ ...planBase, config: { roleIds: ["buyer", "buyer", "vip"] }, memberRoleIds: ["buyer"] });
  eq("plan: already held + dedupe", [plan.toAdd, plan.already], [["vip"], ["buyer"]]);
}
{
  const plan = roles.planRoleGrant({
    ...planBase,
    config: { roleIds: ["qual", "delegate", "g1", "managed1", "missing", "high", "same"] },
    memberRoleIds: [],
  });
  eq("plan: all excluded, none added", plan.toAdd, []);
  eq("plan: exclusion reasons", plan.skipped.map((s) => s.reason),
    ["qualification_role", "delegation_role", "everyone_role", "managed_role", "role_not_found", "above_bot", "above_bot"]);
}
{
  const plan = roles.planRoleGrant({ ...planBase, botCanManageRoles: false, config: { roleIds: ["buyer"] }, memberRoleIds: [] });
  eq("plan: no manage roles", plan.skipped.map((s) => s.reason), ["no_manage_roles"]);
}
{
  const plan = roles.planRoleGrant({ ...planBase, config: null, memberRoleIds: [] });
  eq("plan: no config = empty", [plan.toAdd, plan.skipped], [[], []]);
}

{
  const off = roles.planRoleRemoval({ ...planBase, config: { roleIds: ["buyer"], removeOnUnwhitelist: false }, memberRoleIds: ["buyer"] });
  eq("removal: default off", off.toRemove, []);
  const on = roles.planRoleRemoval({ ...planBase, config: { roleIds: ["buyer", "qual", "vip"], removeOnUnwhitelist: true }, memberRoleIds: ["buyer", "qual"] });
  eq("removal: on, held only, qualification excluded", on.toRemove, ["buyer"]);
  eq("removal: qualification skipped", on.skipped.map((s) => s.reason), ["qualification_role"]);
}

{
  const members = {
    u1: { roles: { cache: new Map(), async add(ids) { this.cache.set(ids[0], {}); } } },
    u2: { roles: { cache: new Map([["buyer", {}]]), async add() { throw new Error("should not be called"); } } },
    u4: { roles: { cache: new Map(), async add() { throw new Error("Missing Permissions"); } } },
  };
  const summary = await roles.retroactiveRoleGrant({
    userIds: ["u1", "u2", "u3", "u4", "u1"],
    fetchMember: async (id) => members[id] || null,
    makePlan: (member) =>
      roles.planRoleGrant({ ...planBase, config: { roleIds: ["buyer"] }, memberRoleIds: [...member.roles.cache.keys()] }),
  });
  eq("retro: total deduped", summary.total, 4);
  eq("retro: granted", summary.grantedUsers, 1);
  eq("retro: already", summary.alreadyUsers, 1);
  eq("retro: not in guild", summary.notInGuild, 1);
  eq("retro: api failure counted", summary.failed.filter((f) => f.reason === "api_error").length, 1);
  check("retro: summary text", roles.describeRetroactiveSummary(summary).includes("4 人中、1 人"));
}

{
  eq("state: old data has no grant config", state.getWhitelistRoleGrant("s1", "g1"), null);
  eq("state: old permits preserved", state.listPermits(), ["p1"]);
  const saved = state.setWhitelistRoleGrant("s1", "g1", {
    roleIds: ["a", "b", "a", "c", "d", "e", "f"],
    applyToExisting: true,
    removeOnUnwhitelist: false,
    updatedBy: "owner1",
  });
  eq("state: cap 5 + dedupe", saved.roleIds, ["a", "b", "c", "d", "e"]);
  eq("state: roundtrip", state.getWhitelistRoleGrant("s1", "g1").applyToExisting, true);
  eq("state: other guild independent", state.getWhitelistRoleGrant("s1", "g2"), null);
  const onDisk = JSON.parse(readFileSync(statePath, "utf8"));
  check("state: persisted field", Boolean(onDisk.whitelistRoleGrants?.s1?.g1));
  eq("state: permits still preserved after write", onDisk.permits, ["p1"]);
  check("state: remove", state.removeWhitelistRoleGrant("s1", "g1") !== null);
  eq("state: removed", state.getWhitelistRoleGrant("s1", "g1"), null);
  eq("state: empty roleIds rejected", state.setWhitelistRoleGrant("s1", "g1", { roleIds: [] }), null);
}

{
  const commands = panel.buildLuarmorCommands();
  const byName = Object.fromEntries(commands.map((c) => [c.name, c]));
  eq("commands: 7 commands", commands.map((c) => c.name),
    ["setpanel", "whitelist", "script-whitelist", "createkey", "server-whitelist", "whitelist-roles", "help"]);
  eq("commands: setpanel options unchanged", byName.setpanel.options.map((o) => o.name), ["script", "role"]);
  eq("commands: createkey options unchanged", byName.createkey.options.map((o) => o.name), ["script", "amount"]);
  eq("commands: script-whitelist subs unchanged", byName["script-whitelist"].options.map((o) => o.name), ["add", "remove", "list"]);
  eq("commands: whitelist-roles subs", byName["whitelist-roles"].options.map((o) => o.name), ["set", "list", "apply", "clear"]);
  const setOpts = byName["whitelist-roles"].options.find((o) => o.name === "set").options;
  eq("commands: set options role1-5 + flags", setOpts.map((o) => o.name),
    ["script", "role1", "role2", "role3", "role4", "role5", "apply_to_existing", "remove_on_unwhitelist"]);
  check("commands: script autocomplete", setOpts[0].autocomplete === true);
  eq("commands: guild-only contexts", [byName.setpanel.contexts, byName["server-whitelist"].contexts, byName["whitelist-roles"].contexts],
    [[0], [0], [0]]);
  check("commands: help topics", byName.help.options[0].choices.length === 6);
  check("help: roles topic mentions timings", panel.buildLuarmorHelpEmbed("roles").data.description.includes("Redeem Key 成功"));
  check("help: unknown topic falls back", panel.buildLuarmorHelpEmbed("nope").data.title.includes("コマンド一覧"));
}

function mockMember(roleIds = [], { failAdd = false } = {}) {
  const cache = new Map(roleIds.map((id) => [id, { id }]));
  return {
    roles: {
      cache,
      highest: { position: 9 },
      addedCalls: [],
      removedCalls: [],
      async add(ids) {
        if (failAdd) throw new Error("Missing Permissions");
        this.addedCalls.push([...ids]);
        for (const id of ids) cache.set(id, { id });
      },
      async remove(ids) {
        this.removedCalls.push([...ids]);
        for (const id of ids) cache.delete(id);
      },
    },
    permissions: { has: () => true },
  };
}

function makeHarness({ config = null, qualification = [], delegation = [], members = {}, permits = [], entries = [], snippet = null } = {}) {
  const store = { config, entries };
  const dataLayer = {
    async getLuarmorPermits() { return permits; },
    async findScript(id) {
      return id === "s1" ? { scriptId: "s1", name: "Proj", ownerDiscordId: "owner1" } : null;
    },
    async listScriptsByOwner() { return [{ scriptId: "s1", name: "Proj", ownerDiscordId: "owner1" }]; },
    async addScriptWhitelist() { return { ok: true, code: "OK", autoIssued: true }; },
    async removeScriptWhitelist(scriptId, targetId, opts) {
      if (opts?.kind === "role") return { ok: true, code: "OK", removedUsers: 1, revokedKeys: 1, removedUserIds: ["u1"] };
      return { ok: true, code: "OK", wasAutoIssued: true };
    },
    async listScriptWhitelist() {
      return { ok: true, entries: store.entries, roles: qualification.map((roleId) => ({ roleId })) };
    },
    async getServerWhitelist() {
      return { roles: delegation.map((id) => ({ id })), users: [] };
    },
    async getWhitelistRoleGrant() { return store.config; },
    async setWhitelistRoleGrant(scriptId, guildId, cfg) {
      store.config = { ...cfg, updatedBy: "owner1", updatedAt: "2026-12-12T00:00:00Z" };
      return store.config;
    },
    async clearWhitelistRoleGrant() {
      const had = store.config !== null;
      store.config = null;
      return had;
    },
    async findLuarmorPanelByScript() { return null; },
    async redeemKey() { return { ok: true, code: "OK", record: { name: "Proj" } }; },
    async getUserKeyStatus() { return { ok: true, whitelisted: true, scriptName: "Proj" }; },
    async getScriptWhitelistSnippet() { return snippet; },
  };
  const handlers = createLuarmorHandlers({ data: dataLayer, getOwnerId: () => "owner1" });
  const botMember = mockMember(["botrole"]);
  const guild = {
    id: "g1",
    roles: { cache: guildRoles },
    members: {
      me: botMember,
      async fetch(id) {
        if (members[id]) return members[id];
        throw new Error("Unknown Member");
      },
    },
  };
  function interaction({ userId = "owner1", subcommand = null, strings = {}, users = {}, roleOpts = {}, booleans = {}, isAdmin = false } = {}) {
    const ix = {
      user: { id: userId, username: userId, async send() {} },
      guildId: "g1",
      guild,
      channelId: "c1",
      channel: { id: "c1", async send() { return { id: "m1" }; } },
      client: { user: { id: "bot1" }, channels: { async fetch() { return null; } } },
      member: mockMember([]),
      memberPermissions: { has: (flag) => isAdmin && String(flag) === "8" },
      options: {
        getSubcommand: () => subcommand,
        getString: (name) => strings[name] ?? null,
        getUser: (name) => users[name] ?? null,
        getRole: (name) => roleOpts[name] ?? null,
        getBoolean: (name) => booleans[name] ?? null,
        getInteger: () => null,
      },
      captured: null,
      async deferReply() {},
      async editReply(payload) { ix.captured = payload; return payload; },
      async reply(payload) { ix.captured = payload; return payload; },
    };

    ix.memberPermissions = { has: (flag) => isAdmin && flag === 8n };
    return ix;
  }
  return { handlers, interaction, store, botMember };
}

const grantConfig = { roleIds: ["buyer", "vip"], applyToExisting: false, removeOnUnwhitelist: false };

{
  const target = mockMember([]);
  const { handlers, interaction } = makeHarness({ config: grantConfig, members: { u1: target } });
  const ix = interaction({ subcommand: "add", strings: { script: "s1" }, users: { user: { id: "u1", username: "u1" } } });
  await handlers.handleScriptWhitelist(ix);
  eq("handler add: roles granted", target.roles.addedCalls, [["buyer", "vip"]]);
  check("handler add: reply notes grant", ix.captured.content.includes("ロールを自動付与しました"));
}
{
  const target = mockMember([], { failAdd: true });
  const { handlers, interaction } = makeHarness({ config: grantConfig, members: { u1: target } });
  const ix = interaction({ subcommand: "add", strings: { script: "s1" }, users: { user: { id: "u1", username: "u1" } } });
  await handlers.handleScriptWhitelist(ix);
  check("handler add: registration ok despite grant failure",
    ix.captured.content.includes("登録しました") && ix.captured.content.includes("登録自体は完了しています"));
}
{
  const target = mockMember([]);
  const { handlers, interaction } = makeHarness({
    config: { roleIds: ["qual", "buyer"], applyToExisting: false, removeOnUnwhitelist: false },
    qualification: ["qual"],
    members: { u1: target },
  });
  const ix = interaction({ subcommand: "add", strings: { script: "s1" }, users: { user: { id: "u1", username: "u1" } } });
  await handlers.handleScriptWhitelist(ix);
  eq("handler add: qualification role not granted", target.roles.addedCalls, [["buyer"]]);
  check("handler add: skip reason shown", ix.captured.content.includes("資格ロール"));
}
{
  const target = mockMember([]);
  const { handlers, interaction } = makeHarness({ config: null, members: { u1: target } });
  const ix = interaction({ subcommand: "add", strings: { script: "s1" }, users: { user: { id: "u1", username: "u1" } } });
  await handlers.handleScriptWhitelist(ix);
  eq("handler add: no config no grant", target.roles.addedCalls, []);
  check("handler add: no grant note", !ix.captured.content.includes("自動付与"));
}
{
  const self = mockMember([]);
  const { handlers, interaction } = makeHarness({ config: grantConfig, members: { u9: self } });
  const ix = interaction({ userId: "u9" });
  ix.customId = "lua2-redeem:s1";
  ix.fields = { getTextInputValue: () => "SOMEKEY123456" };
  ix.message = null;
  await handlers.handleRedeemModal(ix);
  eq("handler redeem: roles granted", self.roles.addedCalls, [["buyer", "vip"]]);
}
{
  const self = mockMember(["qual"]);
  const snippet = { key: "K", loaderUrl: "https://example.invalid/l", newlyRegistered: true };
  const h1 = makeHarness({ config: grantConfig, members: { u9: self }, snippet });
  const ix1 = h1.interaction({ userId: "u9" });
  ix1.customId = "lua2:get:s1";
  ix1.member = self;
  await h1.handlers.handleButton(ix1);
  eq("handler getscript: newly registered granted", self.roles.addedCalls, [["buyer", "vip"]]);

  const self2 = mockMember([]);
  const h2 = makeHarness({ config: grantConfig, members: { u9: self2 }, snippet: { ...snippet, newlyRegistered: false } });
  const ix2 = h2.interaction({ userId: "u9" });
  ix2.customId = "lua2:get:s1";
  ix2.member = self2;
  await h2.handlers.handleButton(ix2);
  eq("handler getscript: existing not granted (future-only respected)", self2.roles.addedCalls, []);
}
{
  const target = mockMember(["buyer", "vip"]);
  const h1 = makeHarness({ config: grantConfig, members: { u1: target } });
  const ix1 = h1.interaction({ subcommand: "remove", strings: { script: "s1" }, users: { user: { id: "u1", username: "u1" } } });
  await h1.handlers.handleScriptWhitelist(ix1);
  eq("handler remove: default keeps roles", target.roles.removedCalls, []);

  const target2 = mockMember(["buyer", "vip"]);
  const h2 = makeHarness({
    config: { ...grantConfig, removeOnUnwhitelist: true },
    members: { u1: target2 },
  });
  const ix2 = h2.interaction({ subcommand: "remove", strings: { script: "s1" }, users: { user: { id: "u1", username: "u1" } } });
  await h2.handlers.handleScriptWhitelist(ix2);
  eq("handler remove: strips when configured", target2.roles.removedCalls, [["buyer", "vip"]]);
  check("handler remove: strip noted", ix2.captured.content.includes("剥奪しました"));
}
{
  const existing1 = mockMember([]);
  const existing2 = mockMember(["buyer", "vip"]);
  const { handlers, interaction, store } = makeHarness({
    members: { u1: existing1, u2: existing2 },
    entries: [{ userId: "u1" }, { userId: "u2" }, { userId: "u3" }],
  });
  const ix = interaction({
    subcommand: "set",
    strings: { script: "s1" },
    roleOpts: { role1: { id: "buyer" }, role2: { id: "vip" } },
    booleans: { apply_to_existing: true },
  });
  await handlers.handleWhitelistRoles(ix);
  eq("handler set: config saved", store.config.roleIds, ["buyer", "vip"]);
  eq("handler set: retro granted to existing member", existing1.roles.addedCalls, [["buyer", "vip"]]);
  check("handler set: retro summary (3 total, 1 granted, 1 not in guild)",
    ix.captured.content.includes("3 人中、1 人") && ix.captured.content.includes("サーバー未参加 1 人"));
}
{
  const { handlers, interaction, store } = makeHarness({ qualification: ["qual"], delegation: ["delegate"] });
  const ix = interaction({
    subcommand: "set",
    strings: { script: "s1" },
    roleOpts: { role1: { id: "high" }, role2: { id: "qual" }, role3: { id: "delegate" } },
  });
  await handlers.handleWhitelistRoles(ix);
  eq("handler set: rejected, not saved", store.config, null);
  check("handler set: all reasons shown",
    ix.captured.content.includes("上位") && ix.captured.content.includes("資格ロール") && ix.captured.content.includes("委任ロール"));
}
{
  const h1 = makeHarness({ delegation: ["delegate"] });
  const ix1 = h1.interaction({ userId: "someone", subcommand: "list", strings: { script: "s1" } });
  ix1.member = mockMember(["delegate"]);
  await h1.handlers.handleWhitelistRoles(ix1);
  check("handler roles: delegate-only denied", ix1.captured.content.includes("委任だけでは利用できません"));

  const h2 = makeHarness({ config: grantConfig });
  const ix2 = h2.interaction({ userId: "owner1", subcommand: "list", strings: { script: "s1" }, isAdmin: true });
  await h2.handlers.handleWhitelistRoles(ix2);
  check("handler roles: list shows config", ix2.captured.content.includes("付与ロール"));
}
{
  const { handlers, interaction, store } = makeHarness({ config: grantConfig });
  const ix = interaction({ subcommand: "clear", strings: { script: "s1" } });
  await handlers.handleWhitelistRoles(ix);
  eq("handler clear: config removed", store.config, null);
  check("handler clear: note roles kept", ix.captured.content.includes("付与済みのロールはそのまま"));

  const ix2 = interaction({ subcommand: "apply", strings: { script: "s1" } });
  await handlers.handleWhitelistRoles(ix2);
  check("handler apply: no config guidance", ix2.captured.content.includes("先に /whitelist-roles set"));
}
{
  const { handlers, interaction } = makeHarness({});
  const ix = interaction({ userId: "anyone", strings: { topic: "roles" } });
  await handlers.handleHelp(ix);
  check("handler help: ephemeral embed", ix.captured.ephemeral === true && ix.captured.embeds[0].data.title.includes("whitelist-roles"));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
