import { SlashCommandBuilder } from "discord.js";

import { S } from "./strings.js";

export const ROLE_GRANT_CONDITIONS = ["api_key_created", "obfuscate_used"];

function conditionChoices() {
  return [
    { name: S.conditionApiKeyCreated, value: "api_key_created" },
    { name: S.conditionObfuscateUsed, value: "obfuscate_used" },
  ];
}

export function buildCommands() {
  return [
    new SlashCommandBuilder()
      .setName("panel")
      .setDescription(S.cmdPanelDescription),
    new SlashCommandBuilder()
      .setName("set-role")
      .setDescription(S.cmdSetRoleDescription)
      .addRoleOption((opt) =>
        opt.setName("role").setDescription(S.cmdSetRoleOptionRole).setRequired(true)
      ),
    new SlashCommandBuilder()
      .setName("key-gen")
      .setDescription(S.cmdKeyGenDescription)
      .addStringOption((opt) =>
        opt
          .setName("script")
          .setDescription(S.cmdKeyGenOptionScript)
          .setRequired(true)
      )
      .addIntegerOption((opt) =>
        opt
          .setName("count")
          .setDescription(S.cmdKeyGenOptionCount)
          .setMinValue(1)
          .setMaxValue(1000)
          .setRequired(true)
      )
      .addIntegerOption((opt) =>
        opt
          .setName("expires_days")
          .setDescription(S.cmdKeyGenOptionExpires)
          .setMinValue(1)
          .setMaxValue(365)
          .setRequired(false)
      ),
    new SlashCommandBuilder()
      .setName("obfuscate")
      .setDescription(S.cmdObfuscateDescription)
      .addAttachmentOption((opt) =>
        opt.setName("file").setDescription(S.cmdObfuscateOptionFile).setRequired(false)
      )
      .addStringOption((opt) =>
        opt
          .setName("code")
          .setDescription(S.cmdObfuscateOptionCode)
          .setMaxLength(6000)
          .setRequired(false)
      )
      .addStringOption((opt) =>
        opt
          .setName("preset")
          .setDescription(S.cmdObfuscateOptionPreset)
          .addChoices(
            { name: "Maximum", value: "maximum" },
            { name: "Performance", value: "performance" }
          )
          .setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt.setName("antitamper").setDescription(S.cmdObfuscateOptionAntiTamper).setRequired(false)
      )
      .addBooleanOption((opt) =>
        opt.setName("offline").setDescription(S.cmdObfuscateOptionOffline).setRequired(false)
      )
      .addStringOption((opt) =>
        opt
          .setName("target")
          .setDescription(S.cmdObfuscateOptionTarget)
          .addChoices(
            { name: "Luau (Roblox)", value: "luau" },
            { name: "Lua 5.4", value: "lua54" },
            { name: "Lua 5.1", value: "lua51" },
            { name: "LuaJIT", value: "luajit" },
            { name: "FiveM (fxLua)", value: "fxlua" }
          )
          .setRequired(false)
      ),
    new SlashCommandBuilder()
      .setName("api-key")
      .setDescription(S.cmdApiKeyDescription)
      .addSubcommand((sub) =>
        sub
          .setName("create")
          .setDescription(S.cmdApiKeyCreateDescription)
          .addStringOption((opt) =>
            opt
              .setName("name")
              .setDescription(S.cmdApiKeyCreateOptionName)
              .setMaxLength(80)
              .setRequired(false)
          )
      )
      .addSubcommand((sub) =>
        sub.setName("list").setDescription(S.cmdApiKeyListDescription)
      )
      .addSubcommand((sub) =>
        sub
          .setName("revoke")
          .setDescription(S.cmdApiKeyRevokeDescription)
          .addStringOption((opt) =>
            opt
              .setName("id")
              .setDescription(S.cmdApiKeyRevokeOptionId)
              .setRequired(true)
          )
      ),
    new SlashCommandBuilder()
      .setName("role-grant")
      .setDescription(S.cmdRoleGrantDescription)
      .addSubcommand((sub) =>
        sub
          .setName("set")
          .setDescription(S.cmdRoleGrantSetDescription)
          .addStringOption((opt) =>
            opt
              .setName("condition")
              .setDescription(S.cmdRoleGrantOptionCondition)
              .addChoices(...conditionChoices())
              .setRequired(true)
          )
          .addRoleOption((opt) =>
            opt.setName("role").setDescription(S.cmdRoleGrantOptionRole).setRequired(true)
          )
          .addIntegerOption((opt) =>
            opt
              .setName("threshold")
              .setDescription(S.cmdRoleGrantOptionThreshold)
              .setMinValue(1)
              .setMaxValue(100000)
              .setRequired(false)
          )
      )
      .addSubcommand((sub) =>
        sub
          .setName("remove")
          .setDescription(S.cmdRoleGrantRemoveDescription)
          .addStringOption((opt) =>
            opt
              .setName("condition")
              .setDescription(S.cmdRoleGrantOptionCondition)
              .addChoices(...conditionChoices())
              .setRequired(true)
          )
      )
      .addSubcommand((sub) =>
        sub.setName("list").setDescription(S.cmdRoleGrantListDescription)
      ),
  ].map((c) => c.toJSON());
}
