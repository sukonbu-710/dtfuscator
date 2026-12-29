import {
  ActionRowBuilder,
  AttachmentBuilder,
  ButtonBuilder,
  ButtonStyle,
  EmbedBuilder,
  ModalBuilder,
  TextInputBuilder,
  TextInputStyle,
} from "discord.js";

import { S } from "./strings.js";

export const PANEL_PREFIX = "skpanel";
export const REDEEM_MODAL_PREFIX = "skpanel-redeem";
export const PANEL_SECRET_MODAL_ID = "skpanel-secret-modal";
export const SECRET_INPUT_ID = "secret";

export function buildPanelSecretModal() {
  const modal = new ModalBuilder()
    .setCustomId(PANEL_SECRET_MODAL_ID)
    .setTitle(S.secretModalTitle);
  const input = new TextInputBuilder()
    .setCustomId(SECRET_INPUT_ID)
    .setLabel(S.secretModalLabel)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(S.secretModalPlaceholder)
    .setRequired(true)
    .setMinLength(16)
    .setMaxLength(16);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export function isPanelSecretModal(customId) {
  return String(customId || "") === PANEL_SECRET_MODAL_ID;
}

export function redeemButtonId(scriptId) {
  return `${PANEL_PREFIX}:redeem:${scriptId}`;
}
export function getScriptButtonId(scriptId) {
  return `${PANEL_PREFIX}:get:${scriptId}`;
}
export function resetHwidButtonId(scriptId) {
  return `${PANEL_PREFIX}:reset:${scriptId}`;
}
export function redeemModalId(scriptId) {
  return `${REDEEM_MODAL_PREFIX}:${scriptId}`;
}
export const KEY_INPUT_ID = "key";

export function parsePanelButtonId(customId) {
  const parts = String(customId || "").split(":");
  if (parts.length !== 3 || parts[0] !== PANEL_PREFIX) return null;
  if (!["redeem", "get", "reset"].includes(parts[1])) return null;
  return { action: parts[1], scriptId: parts[2] };
}

export function parseRedeemModalId(customId) {
  const parts = String(customId || "").split(":");
  if (parts.length !== 2 || parts[0] !== REDEEM_MODAL_PREFIX) return null;
  return parts[1];
}

export function buildPanelEmbed(script) {
  const keyless = script.keyless === true;
  return new EmbedBuilder()
    .setTitle(`🔒 ${script.name || S.untitledScript}`)
    .setDescription(
      [
        S.embedIntro,
        "",
        ...(keyless
          ? [
              S.embedKeylessNote,
              S.embedStepRedeemKeyless,
              S.embedStepGetKeyless,
              S.embedStepResetKeyless,
            ]
          : [
              S.embedStepRedeem,
              S.embedStepGet,
              S.embedStepReset,
            ]),
        "",
        S.embedMeta(script.scriptId, script.version || 1),
      ].join("\n")
    )
    .setColor(0x5865f2)
    .setFooter({ text: S.embedFooter });
}

export function buildPanelButtons(scriptId) {
  return new ActionRowBuilder().addComponents(
    new ButtonBuilder()
      .setCustomId(redeemButtonId(scriptId))
      .setLabel("Redeem Key")
      .setStyle(ButtonStyle.Primary),
    new ButtonBuilder()
      .setCustomId(getScriptButtonId(scriptId))
      .setLabel("Get Script")
      .setStyle(ButtonStyle.Success),
    new ButtonBuilder()
      .setCustomId(resetHwidButtonId(scriptId))
      .setLabel("Reset HWID")
      .setStyle(ButtonStyle.Secondary)
  );
}

export function buildRedeemModal(scriptId) {
  const modal = new ModalBuilder()
    .setCustomId(redeemModalId(scriptId))
    .setTitle(S.redeemModalTitle);
  const input = new TextInputBuilder()
    .setCustomId(KEY_INPUT_ID)
    .setLabel(S.redeemModalLabel)
    .setStyle(TextInputStyle.Short)
    .setPlaceholder(S.redeemModalPlaceholder)
    .setRequired(true)
    .setMinLength(10)
    .setMaxLength(40);
  modal.addComponents(new ActionRowBuilder().addComponents(input));
  return modal;
}

export const DISCORD_CONTENT_LIMIT = 2000;
export const DISCORD_EMBED_DESCRIPTION_LIMIT = 4096;
export const DISCORD_EMBED_TOTAL_LIMIT = 6000;

function splitLoader(loader, maxChunk) {
  const chars = Array.from(loader);
  const chunks = [];
  for (let i = 0; i < chars.length; i += maxChunk) {
    chunks.push(chars.slice(i, i + maxChunk).join(""));
  }
  return chunks.length ? chunks : [""];
}

export function buildLoaderOverflowPayload(loaderCode, heading = "Here is your script:") {
  const loader = String(loaderCode ?? "");
  const file = new AttachmentBuilder(Buffer.from(loader, "utf8"), { name: "loader.txt" });
  const fenceOverhead = 8;
  let embeds = [];
  if (loader.length + fenceOverhead <= DISCORD_EMBED_TOTAL_LIMIT) {
    const count = Math.max(1, Math.ceil(loader.length / (DISCORD_EMBED_DESCRIPTION_LIMIT - fenceOverhead)));
    const chunkSize = Math.ceil(Array.from(loader).length / count);
    embeds = splitLoader(loader, chunkSize).map((chunk) =>
      new EmbedBuilder().setDescription("```\n" + chunk + "\n```")
    );
  } else {
    embeds = [
      new EmbedBuilder().setDescription(
        "The loader is too long to show in full here. Copy it from the attached loader.txt file."
      ),
    ];
  }
  const splitNote = embeds.length > 1
    ? " It is also split across the embeds below; join the parts in order."
    : "";
  return {
    content: heading + "\nCopy the loader from the attached loader.txt file." + splitNote,
    embeds,
    files: [file],
  };
}

export function buildGetScriptReplyPayload(loaderCode) {
  const loader = String(loaderCode ?? "");
  const embedTotal = loader.length * 3 + 12;
  if (loader.length <= DISCORD_CONTENT_LIMIT && embedTotal <= DISCORD_EMBED_TOTAL_LIMIT) {
    return {
      content: loader,
      embeds: [
        new EmbedBuilder().setDescription("`" + loader + "`"),
        new EmbedBuilder().setDescription("``" + loader + "``"),
        new EmbedBuilder().setDescription("```\n" + loader + "\n```"),
      ],
    };
  }
  return buildLoaderOverflowPayload(loader);
}
