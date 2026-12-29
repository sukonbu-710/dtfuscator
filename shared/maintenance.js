export const MAINTENANCE_MODE = false;

export const MAINTENANCE_MESSAGE_EN =
  "DT // FUSCATOR is currently under maintenance. Obfuscation is temporarily unavailable while we restore and re-verify protection quality. Existing loaders continue to work.";

export const MAINTENANCE_MESSAGE_JA =
  "DT // FUSCATORは現在メンテナンス中です。保護品質の復旧と再検証のため、難読化は一時停止しています。既存のローダーは引き続き利用できます。";

export const MAINTENANCE_OWNER_DISCORD_IDS = ["1428907306472570941"];

export function isMaintenanceOwnerId(id) {
  return id != null && MAINTENANCE_OWNER_DISCORD_IDS.includes(String(id));
}

export function isMaintenanceOwnerUser(user) {
  if (!user) return false;
  return isMaintenanceOwnerId(user.discordId) || isMaintenanceOwnerId(user.id);
}
