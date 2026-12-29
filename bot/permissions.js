import { PermissionFlagsBits } from "discord.js";

function permContainerHasAdmin(perms) {
  if (!perms) return false;
  if (typeof perms === "bigint") return (perms & PermissionFlagsBits.Administrator) !== 0n;
  if (typeof perms === "number") {
    return (BigInt(perms) & PermissionFlagsBits.Administrator) !== 0n;
  }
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
  if (perms.administrator === true || perms.Administrator === true) return true;
  return false;
}

export function isGuildAdmin(interaction) {
  if (!interaction || !interaction.guildId) return false;
  if (permContainerHasAdmin(interaction.memberPermissions)) return true;
  if (permContainerHasAdmin(interaction.member?.permissions)) return true;
  return false;
}

export const isAdmin = isGuildAdmin;

function memberHasRole(interaction, roleId) {
  if (!roleId) return false;
  const roles = interaction?.member?.roles;
  if (!roles) return false;

  const cache = roles.cache;
  if (cache && typeof cache.has === "function") {
    try {
      if (cache.has(String(roleId))) return true;
    } catch {

    }
  }
  if (Array.isArray(roles)) return roles.map(String).includes(String(roleId));
  if (Array.isArray(cache)) return cache.map(String).includes(String(roleId));
  if (roles instanceof Set) return roles.has(String(roleId));
  return false;
}

export function hasPanelAccess(interaction, guildConfig) {
  if (!interaction || !interaction.guildId) return false;
  if (isGuildAdmin(interaction)) return true;
  const roleId = guildConfig?.panelRoleId || null;
  if (!roleId) return false;
  return memberHasRole(interaction, roleId);
}

export const canUsePanel = hasPanelAccess;
export const hasPanelPermission = hasPanelAccess;

export function validateSetRole(interaction) {
  if (!interaction || !interaction.guildId) return { ok: false, code: "DM" };
  if (!isGuildAdmin(interaction)) return { ok: false, code: "NOT_ADMIN" };
  return { ok: true };
}

export async function applySetRole(interaction, { roleId, roleName = null } = {}, save = null) {
  const verdict = validateSetRole(interaction);
  if (!verdict.ok) return verdict;
  const payload = {
    panelRoleId: roleId,
    panelRoleName: roleName,
    updatedBy: interaction.user?.id || null,
  };
  let config;
  if (typeof save === "function") {
    config = await save(interaction.guildId, payload);
  } else {
    const mod = await import("../shared/guildConfig.js");
    config = mod.setPanelRole(interaction.guildId, payload);
  }
  return { ok: true, config };
}
