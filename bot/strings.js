export const S = {

  cmdPanelDescription: "Post the loader panel (a private modal will ask for the secret code)",
  cmdSetRoleDescription: "(Admin only) Set the role that can use /panel and /key-gen",
  cmdSetRoleOptionRole: "Role allowed to use the panel",
  cmdKeyGenDescription: "(Admins / panel role) Create keys for a script",
  cmdKeyGenOptionScript: "Script ID, or the exact name you gave it on the site",
  cmdKeyGenOptionCount: "Number of keys to create (1-1000)",
  cmdKeyGenOptionExpires: "Key expiry in days (omit for no expiry)",
  cmdObfuscateDescription: "Obfuscate Lua/Luau code (attach a file or paste code)",
  cmdObfuscateOptionFile: "Source file (.lua / .txt)",
  cmdObfuscateOptionCode: "Source code (short snippets; use a file for anything large)",
  cmdObfuscateOptionPreset: "Protection preset (default: Maximum)",
  cmdObfuscateOptionTarget: "Target dialect (default: Luau)",
  cmdObfuscateOptionAntiTamper: "AntiTamper checks (default: on; off = smaller output, weaker protection)",
  cmdObfuscateOptionOffline: "Offline output: no network needed, but weaker (keys inside file). Default: off",
  cmdApiKeyDescription: "Manage your DT // FUSCATOR API keys",
  cmdApiKeyCreateDescription: "Create an API key (shown only once)",
  cmdApiKeyCreateOptionName: "Label for this key (optional)",
  cmdApiKeyListDescription: "List your API keys",
  cmdApiKeyRevokeDescription: "Revoke one of your API keys",
  cmdApiKeyRevokeOptionId: "Key ID (from /api-key list)",
  cmdRoleGrantDescription: "(Admin only) Configure automatic role grants",
  cmdRoleGrantSetDescription: "(Admin only) Grant a role when a condition is met",
  cmdRoleGrantRemoveDescription: "(Admin only) Remove a role grant rule",
  cmdRoleGrantListDescription: "(Admin only) List role grant rules",
  cmdRoleGrantOptionCondition: "Condition that triggers the grant",
  cmdRoleGrantOptionRole: "Role to grant",
  cmdRoleGrantOptionThreshold: "Count needed (default: 1)",
  conditionApiKeyCreated: "API key created",
  conditionObfuscateUsed: "Obfuscation used",

  guildOnly: (cmd) => `${cmd} can only be used inside a server.`,
  genericError: "Something went wrong while processing that. Please try again in a moment.",

  panelAccessDenied:
    "Only server admins, or members with the role set via /set-role, can use /panel.",
  secretNotFound:
    "No script matches that secret code. The code is shown only to the owner on the site's script detail page — please check the code and try again.",
  secretModalTitle: "Post a panel — enter the secret code",
  secretModalLabel: "Secret code (from the script page)",
  secretModalPlaceholder: "Enter the 16-character code",

  untitledScript: "Untitled script",
  embedIntro: "**DT // FUSCATOR** loader panel.",
  embedKeylessNote: "This script is **keyless** — no key is required.",
  embedStepRedeemKeyless: "1. **Redeem Key** — not needed for this script",
  embedStepGetKeyless: "2. **Get Script** — anyone can get the dedicated loader",
  embedStepResetKeyless: "3. **Reset HWID** — not needed (keyless scripts have no HWID binding)",
  embedStepRedeem: "1. **Redeem Key** — enter the key you bought or were given",
  embedStepGet: "2. **Get Script** — if you have redeemed a key, get your dedicated loader",
  embedStepReset: "3. **Reset HWID** — reset the binding between your HWID and Roblox user (cooldown applies)",
  embedMeta: (scriptId, version) => `Script ID: \`${scriptId}\` / Version: v${version}`,
  embedFooter: "DT // FUSCATOR",

  redeemModalTitle: "Redeem Key",
  redeemModalLabel: "Key (DT-XXXXXXXX-XXXXXXXX-XXXXXXXX)",
  redeemModalPlaceholder: "DT-XXXXXXXX-XXXXXXXX-XXXXXXXX",

  redeemErrNotFound: "Key not found. Please check the key and try again.",
  redeemErrScriptNotFound: "The target script was not found.",
  redeemErrRevoked: "This key has been revoked.",
  redeemErrExpired: "This key has expired.",
  redeemErrAlreadyYou:
    "You have already redeemed this key. Use the \"Get Script\" button to get your loader.",
  redeemErrAlreadyOther: "This key is not valid.",
  redeemErrKeyless:
    "This script is keyless — no key is required. Use the \"Get Script\" button to get the loader.",
  redeemFailed: "The key could not be redeemed.",
  redeemSuccess: (name) =>
    `Key redeemed. You can now get the loader for "${name}" from the "Get Script" button.`,
  keylessRedeem:
    "This script is keyless — no key is required. Use the \"Get Script\" button to get the loader.",
  keylessReset:
    "This script is keyless, so there is no HWID binding to reset.",

  getErrNoBaseUrl: "The server needs BASE_URL (the public URL) configured before loaders can be generated.",
  getErrNotFound: "The target script was not found.",
  getErrNoKey:
    "You have not redeemed a key for this script yet. Redeem one first with the \"Redeem Key\" button.",
  getErrDecrypt: "The key could not be decrypted. Please contact the server admin.",

  resetSuccess:
    "Your HWID and Roblox user binding has been reset. The next time you run the loader, your new HWID and user will be bound.",
  resetErrNoKey:
    "You have not redeemed a key for this script yet. Redeem one first with the \"Redeem Key\" button.",
  resetErrScriptNotFound: "The target script was not found.",
  resetErrNotBound:
    "No HWID / Roblox user is bound yet. Binding happens automatically the first time you run the loader.",
  resetErrCooldown: (hours) => `HWID reset is on cooldown (about ${hours} more hour(s)).`,
  resetFailed: "The HWID could not be reset.",

  setRoleNotAdmin: "Only server admins can use /set-role.",
  setRoleSuccess: (roleId) =>
    `Panel role set to <@&${roleId}>. Members with this role, and server admins, can now use /panel and /key-gen.`,

  keyGenAccessDenied:
    "Only server admins, or members with the role set via /set-role, can use /key-gen.",
  keyGenScriptNotFound:
    "The target script was not found (specify its ID, or the exact name you gave it on the site).",
  keyGenFailed: "The keys could not be created. Please try again later.",
  keyGenNotOwner: "You can only generate keys for your own scripts.",
  keyGenFileHeader: (name, scriptId, count, expiresLabel, issuedAt) =>
    [
      "DT // FUSCATOR — Key generation",
      `Script: ${name}`,
      `Script ID: ${scriptId}`,
      `Count: ${count}`,
      `Expiry: ${expiresLabel}`,
      `Issued at: ${issuedAt}`,
      "",
    ].join("\n"),
  keyGenExpiryDays: (days) => `${days} day(s)`,
  keyGenExpiryNone: "No expiry",
  keyGenDmNote: (name, count) =>
    `DT // FUSCATOR: ${count} key(s) for "${name}" (also sent here as a copy of your /key-gen result).`,
  keyGenReply: (name, count, dmOk) =>
    `Created ${count} key(s) for "${name}". ` +
    "The keys are in the attached .txt file, one per line (this is the only time they are shown — keep the file safe)." +
    (dmOk
      ? "\nThe same file was also sent to your DMs, in case the attachment does not open."
      : "\n(Could not send a DM copy. If your DMs are open, a copy is sent there too.)"),

  obfuscateNeedInput: "Attach a source file, or paste code in the `code` option.",
  obfuscateFileTooLarge: (limit) => `That file is too large (limit ${limit}).`,
  obfuscateDownloadFailed: "Could not download the attached file. Please try again.",
  obfuscateFailed: "Obfuscation failed. Check that the code is valid for the selected target, then try again.",
  obfuscateRateLimited: "Rate limit reached. Please wait a few minutes and try again.",
  obfuscateMaintenance: "DT // FUSCATOR is currently under maintenance. Obfuscation is temporarily unavailable while we restore and re-verify protection quality. Existing loaders continue to work. / 現在メンテナンス中のため、難読化は一時停止しています。既存のローダーは引き続き利用できます。",
  obfuscateReply: (preset, target, inputBytes, outputBytes) =>
    `Done — preset: ${preset}, target: ${target}, ${inputBytes} → ${outputBytes} bytes. The result is in the attached .txt file.`,

  apiKeyCreated: (rawKey, keyId) =>
    `Your new API key (shown only this once — store it somewhere safe):\n\`\`\`\n${rawKey}\n\`\`\`Key ID: \`${keyId}\`\nUse it as \`Authorization: Bearer <key>\` on \`POST /api/v1/obfuscate\`.`,
  apiKeyLimitReached: "You have reached the API key limit. Revoke an unused key first with /api-key revoke.",
  apiKeyListEmpty: "You have no API keys yet. Create one with /api-key create.",
  apiKeyListHeader: "Your API keys:",
  apiKeyListLine: (k) =>
    `• \`${k.keyId}\` ${k.prefix}…${k.name ? ` (${k.name})` : ""} — ${k.active ? "active" : "revoked"}, used ${k.usageCount} time(s)`,
  apiKeyRevoked: (keyId) => `API key \`${keyId}\` has been revoked.`,
  apiKeyNotFound: "That API key was not found (check the ID with /api-key list).",

  roleGrantNotAdmin: "Only server admins can use /role-grant.",
  roleGrantSet: (conditionLabel, roleId, threshold) =>
    `Role grant set: members who reach **${conditionLabel} × ${threshold}** will receive <@&${roleId}>.`,
  roleGrantRemoved: (conditionLabel) => `Role grant rule removed: ${conditionLabel}.`,
  roleGrantListEmpty: "No role grant rules are set. Add one with /role-grant set.",
  roleGrantListHeader: "Role grant rules:",
  roleGrantListLine: (conditionLabel, roleId, threshold) =>
    `• ${conditionLabel} × ${threshold} → <@&${roleId}>`,
  roleGrantedNote: (roleId) => `\nYou received the <@&${roleId}> role.`,
  roleGrantFailedNote: (roleId, reason) =>
    `\n(Could not grant <@&${roleId}>: ${reason}. Ask a server admin to check the bot's role position and Manage Roles permission.)`,
  roleGrantErrNoPermission: "the bot lacks the Manage Roles permission",
  roleGrantErrHierarchy: "the role is above the bot's highest role",
  roleGrantErrManaged: "the role is managed by an integration and cannot be assigned manually",
  roleGrantErrEveryone: "the @everyone role cannot be granted",
  roleGrantErrMissing: "the role no longer exists",
  roleGrantErrUnknown: "an unexpected error occurred",

  statsPanelTitle: "DT // FUSCATOR — usage (live)",
  statsPanelToday: (date, n) => `Today (JST ${date}): **${n}**`,
  statsPanelTotal: (startedAt, n) => `Total since ${startedAt}: **${n}**`,
  statsPanelBreakdown: (d) =>
    `Signed-in users: ${d.user} / Guests: ${d.guest} · One-off files: ${d.oneoff} / Loader scripts: ${d.loader}`,
  statsPanelUpdated: (time) => `Last updated: ${time} JST`,

  dataUnreachable:
    "Could not reach the web server. Please try again later. (For the bot admin: check that the web side is running and that WEB_API_BASE_URL / BOT_API_TOKEN are set correctly.)",
  dataLocalModeUnavailable:
    "Local mode requires the full project layout (including shared/). On a standalone bot package, set the WEB_API_BASE_URL and BOT_API_TOKEN environment variables instead.",
  dataAuthFailed:
    "Bot API authentication failed on the web server (check that BOT_API_TOKEN matches the web side).",
  dataApiDisabled:
    "The Bot API is disabled on the web server (check the BOT_API_TOKEN setting on the web side).",
};
