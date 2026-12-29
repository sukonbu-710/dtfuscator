import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");

const { buildGetScriptReplyPayload, buildPanelSecretModal, buildRedeemModal } = await import(
  join(root, "bot", "panel.js")
);
const { generateLoaderCode, generateKeylessLoaderCode, LOADER_HEADER, loaderFileName } = await import(
  join(root, "shared", "loader.js")
);
const { WATERMARK, addWatermark } = await import(join(root, "shared", "watermark.js"));
const perms = await import(join(root, "bot", "permissions.js"));
const { buildCommands } = await import(join(root, "bot", "commands.js"));
const { planRegistrationCleanup, clearStaleRegistrations } = await import(
  join(root, "bot", "registration.js")
);

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const eq = (name, actual, expected) =>
  check(name, actual === expected, actual === expected ? "" : `expected ${JSON.stringify(expected)} got ${JSON.stringify(actual)}`);

function mockInteraction() {
  return {
    captured: null,
    async reply(payload) {
      this.captured = payload;
      return payload;
    },
  };
}

function assertDiscordLimits(label, p) {
  const desc = (p.embeds || []).map((e) => e.data.description || "");
  check(`${label}: content within 2000`, (p.content || "").length <= 2000, String((p.content || "").length));
  check(`${label}: embed descriptions within 4096`, desc.every((d) => d.length <= 4096));
  check(
    `${label}: embed total within 6000`,
    desc.reduce((a, d) => a + d.length, 0) <= 6000,
    String(desc.reduce((a, d) => a + d.length, 0))
  );
  check(`${label}: embed count within 10`, desc.length <= 10);
  return desc;
}

async function assertGetScriptForms(label, loader) {
  const interaction = mockInteraction();
  await interaction.reply({ ...buildGetScriptReplyPayload(loader), ephemeral: true });
  const p = interaction.captured;
  check(`${label}: reply captured`, !!p);
  eq(`${label}: ephemeral`, p.ephemeral, true);
  const desc = assertDiscordLimits(label, p);
  if (loader.length <= 1996) {
    eq(`${label}: form1 content === loader (そのまま)`, p.content, loader);
    eq(`${label}: embeds count`, p.embeds.length, 3);
    eq(`${label}: form2 embed \`loader\``, desc[0], "`" + loader + "`");
    eq(`${label}: form3 embed \`\`loader\`\``, desc[1], "``" + loader + "``");
    eq(`${label}: form4 embed fenced`, desc[2], "```\n" + loader + "\n```");
    check(`${label}: no file attachment`, p.files === undefined);
  } else {
    check(`${label}: file attachment present`, Array.isArray(p.files) && p.files.length === 1);
    eq(`${label}: file name`, p.files[0].name, "loader.txt");
    eq(`${label}: file body === loader`, p.files[0].attachment.toString("utf8"), loader);
    if (loader.length + 16 <= 6000) {
      const joined = desc.map((d) => d.replace(/^```\n/, "").replace(/\n```$/, "")).join("");
      eq(`${label}: split embeds reconstruct loader`, joined, loader);
    }
  }
}

eq("LOADER_HEADER exact", LOADER_HEADER, "-- Protected by DT // FUSCATOR [obfuscator.jp]");

const keyed = generateLoaderCode({ baseUrl: "https://sk-obfuscator-16865-9mn2i.puratya.com", scriptId: "scrTest123", key: "SK-TESTKEY-0001" });
check("keyed loader starts with small header", keyed.startsWith("-- Protected by DT // FUSCATOR\n"));
check("keyed loader contains script_key line", keyed.includes('script_key = "SK-TESTKEY-0001";'));
check("keyed loader hides loader URL in plaintext", !keyed.includes("puratya.com") && !keyed.includes("loadstring(game:HttpGet"));
check("keyed loader has NO big watermark", !keyed.includes("Obfuscated by DT // FUSCATOR v1.0"));

const keyless = generateKeylessLoaderCode({ baseUrl: "https://sk-obfuscator-16865-9mn2i.puratya.com", scriptId: "scrTest123" });
check("keyless loader starts with small header", keyless.startsWith("-- Protected by DT // FUSCATOR\n"));
check("keyless loader uses scriptId as script_key", keyless.includes('script_key = "scrTest123";'));
check("keyless loader hides loader URL in plaintext", !keyless.includes("puratya.com") && !keyless.includes("loadstring(game:HttpGet"));
check("keyless loader has NO big watermark", !keyless.includes("Obfuscated by DT // FUSCATOR v1.0"));
check("loader file name is 32 hex chars", /^[a-f0-9]{32}$/.test(loaderFileName("scrTest123")));
check("loader file name is deterministic", loaderFileName("scrTest123") === loaderFileName("scrTest123"));
check("loader file name differs per script", loaderFileName("scrTest123") !== loaderFileName("scrOther456"));

await assertGetScriptForms("keyed", keyed);
await assertGetScriptForms("keyless", keyless);
await assertGetScriptForms("short", 'print("hi")');
await assertGetScriptForms("huge", "x".repeat(20000));

{
  const a = buildGetScriptReplyPayload(keyed);
  const b = buildGetScriptReplyPayload(keyed);
  eq("payload content stable", a.content, b.content);
  eq("payload embed0 stable", a.embeds[0].data.description, b.embeds[0].data.description);
}

{
  const botSrc = readFileSync(join(root, "bot", "bot.js"), "utf8");
  check("bot.js has no tryDmPayload (Get Script DM removed)", !botSrc.includes("tryDmPayload"));
}

check("output header is the v2.0 watermark", WATERMARK.startsWith("--[[") && WATERMARK.includes("Obfuscated by DT//FUSCATOR v2.0") && WATERMARK.includes("https://obfuscator.jp"));
check("output header has NO Luarmor-style block text", !WATERMARK.includes("Luarmor V4 protected script."));
check(
  "addWatermark prefixes the header block",
  addWatermark("print(1)").startsWith(WATERMARK + "\n")
);
check("output watermark is NOT the loader header", !WATERMARK.startsWith("-- Protected by"));

{
  const cmds = buildCommands();
  eq("command count is 6", cmds.length, 6);
  eq(
    "command names are panel/set-role/key-gen/obfuscate/api-key/role-grant",
    cmds.map((c) => c.name).join(","),
    "panel,set-role,key-gen,obfuscate,api-key,role-grant"
  );
  const obfuscate = cmds.find((c) => c.name === "obfuscate");
  check("obfuscate has file attachment option", obfuscate.options.some((o) => o.name === "file" && o.type === 11));
  check("obfuscate has no channel restriction option", !obfuscate.options.some((o) => o.name === "channel"));
  const apiKey = cmds.find((c) => c.name === "api-key");
  eq(
    "api-key subcommands are create/list/revoke",
    apiKey.options.map((o) => o.name).join(","),
    "create,list,revoke"
  );
  const roleGrant = cmds.find((c) => c.name === "role-grant");
  eq(
    "role-grant subcommands are set/remove/list",
    roleGrant.options.map((o) => o.name).join(","),
    "set,remove,list"
  );
  const botSrc = readFileSync(join(root, "bot", "bot.js"), "utf8");
  check("bot.js dispatches obfuscate", botSrc.includes('commandName === "obfuscate"'));
  check("bot.js dispatches api-key", botSrc.includes('commandName === "api-key"'));
  check("bot.js dispatches role-grant", botSrc.includes('commandName === "role-grant"'));
}

{

  const g = planRegistrationCleanup({ guildId: "", memberGuildIds: ["g1", "g2"] });
  eq("cleanup global mode: clearGlobal", g.clearGlobal, false);
  eq("cleanup global mode: guilds", g.guildsToClear.join(","), "g1,g2");

  const d = planRegistrationCleanup({ guildId: "g2", memberGuildIds: ["g1", "g2", "g3"] });
  eq("cleanup guild mode: clearGlobal", d.clearGlobal, true);
  eq("cleanup guild mode: guilds exclude target", d.guildsToClear.join(","), "g1,g3");

  const d2 = planRegistrationCleanup({ guildId: "gx", memberGuildIds: ["g1"] });
  eq("cleanup guild mode: target not a member", d2.guildsToClear.join(","), "g1");

  const dup = planRegistrationCleanup({ guildId: "", memberGuildIds: ["g1", "g1"] });
  eq("cleanup dedupes guild ids", dup.guildsToClear.join(","), "g1");

  const calls = [];
  const mockRest = {
    async put(route, opts) {
      calls.push({ route, body: opts.body });
      if (route.includes("guilds/g2")) throw new Error("mock 403");
      return {};
    },
  };
  const warnings = [];
  await clearStaleRegistrations({
    rest: mockRest,
    clientId: "app1",
    guildId: "g9",
    memberGuildIds: ["g1", "g2", "g9"],
    log: () => {},
    warn: (...a) => warnings.push(a.join(" ")),
  });
  eq("cleanup puts: global + 2 guilds", calls.length, 3);
  check("cleanup puts: all bodies empty", calls.every((c) => Array.isArray(c.body) && c.body.length === 0));
  check("cleanup puts: global route first", calls[0].route === "/applications/app1/commands");
  check(
    "cleanup puts: target guild untouched",
    !calls.some((c) => c.route.includes("guilds/g9"))
  );
  eq("cleanup failure warned once, no throw", warnings.length, 1);
}

const ADMIN = 8n;
const adminIx = { guildId: "g1", memberPermissions: ADMIN, member: { roles: { cache: new Map() } } };
const roleIx = {
  guildId: "g1",
  memberPermissions: 0n,
  member: { roles: { cache: new Map([["r1", {}]]) } },
};
const plainIx = {
  guildId: "g1",
  memberPermissions: 0n,
  member: { roles: { cache: new Map() } },
};
check("isGuildAdmin admin", perms.isGuildAdmin(adminIx) === true);
check("isGuildAdmin plain", perms.isGuildAdmin(plainIx) === false);
check("isGuildAdmin DM", perms.isGuildAdmin({ guildId: null, memberPermissions: ADMIN }) === false);
check("panel access admin (no role set)", perms.hasPanelAccess(adminIx, null) === true);
check("panel access role holder", perms.hasPanelAccess(roleIx, { panelRoleId: "r1" }) === true);
check("panel access plain denied", perms.hasPanelAccess(plainIx, { panelRoleId: "r1" }) === false);
check("panel access no role configured", perms.hasPanelAccess(roleIx, { panelRoleId: null }) === false);
eq("validateSetRole admin ok", perms.validateSetRole(adminIx).ok, true);
eq("validateSetRole plain code", perms.validateSetRole(plainIx).code, "NOT_ADMIN");
eq("validateSetRole DM code", perms.validateSetRole({ guildId: null }).code, "DM");

{
  let secretModal = null;
  try {
    secretModal = buildPanelSecretModal().toJSON();
  } catch {}
  check("panel secret modal builds", !!secretModal);
  check(
    "panel secret modal label within 45 chars",
    !!secretModal && secretModal.components[0].components[0].label.length <= 45
  );
  let redeemModal = null;
  try {
    redeemModal = buildRedeemModal("scrTest123").toJSON();
  } catch {}
  check("redeem modal builds", !!redeemModal);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
