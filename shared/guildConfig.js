import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const GUILD_CONFIG_PATH = process.env.SK_GUILD_CONFIG_PATH
  ? process.env.SK_GUILD_CONFIG_PATH
  : process.env.SK_DATA_DIR
    ? join(dirname(process.env.SK_DATA_DIR), "guild-config.json")
    : join(here, "..", "data", "guild-config.json");

import { cacheAllGuild, cacheSetGuild, dbActive } from "./db.js";

function readAll() {
  if (dbActive()) return cacheAllGuild();
  return readAllFromFiles();
}

export function readAllGuildFromFiles() {
  return readAllFromFiles();
}

function readAllFromFiles() {
  try {
    if (!existsSync(GUILD_CONFIG_PATH)) return {};
    const parsed = JSON.parse(readFileSync(GUILD_CONFIG_PATH, "utf8"));
    return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
  }
}

function writeAll(all) {
  const dir = dirname(GUILD_CONFIG_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(GUILD_CONFIG_PATH, JSON.stringify(all, null, 2), "utf8");
  if (dbActive()) {
    for (const [gid, cfg] of Object.entries(all || {})) cacheSetGuild(gid, cfg);
  }
}

export const ROLE_GRANT_CONDITIONS = ["api_key_created", "obfuscate_used"];

export function normalizeRoleRules(rules) {
  if (!Array.isArray(rules)) return [];
  const out = [];
  const seen = new Set();
  for (const r of rules) {
    if (!r || typeof r !== "object") continue;
    const condition = String(r.condition || "");
    const roleId = r.roleId ? String(r.roleId) : null;
    if (!ROLE_GRANT_CONDITIONS.includes(condition) || !roleId) continue;
    if (seen.has(condition)) continue;
    seen.add(condition);
    const threshold = Number(r.threshold);
    out.push({
      condition,
      roleId,
      roleName: r.roleName ? String(r.roleName) : null,
      threshold: Number.isInteger(threshold) && threshold > 0 ? Math.min(threshold, 100000) : 1,
      updatedBy: r.updatedBy ? String(r.updatedBy) : null,
      updatedAt: r.updatedAt || null,
    });
  }
  return out;
}

function normalizeConfig(c) {
  if (!c || typeof c !== "object") return null;
  return {
    panelRoleId: c.panelRoleId ? String(c.panelRoleId) : null,
    panelRoleName: c.panelRoleName ? String(c.panelRoleName) : null,
    roleRules: normalizeRoleRules(c.roleRules),
    updatedBy: c.updatedBy ? String(c.updatedBy) : null,
    updatedAt: c.updatedAt || null,
  };
}

export function getGuildConfig(guildId) {
  if (!guildId) return null;
  return normalizeConfig(readAll()[String(guildId)]);
}

export function getPanelRole(guildId) {
  const cfg = getGuildConfig(guildId);
  if (!cfg || !cfg.panelRoleId) return null;
  return { roleId: cfg.panelRoleId, roleName: cfg.panelRoleName };
}

export function setPanelRole(guildId, { panelRoleId, panelRoleName = null, updatedBy = null } = {}) {
  if (!guildId) throw new Error("guildId is required");
  if (!panelRoleId) throw new Error("panelRoleId is required");
  const all = readAll();
  const existing = normalizeConfig(all[String(guildId)]) || {};
  const config = {
    ...existing,
    panelRoleId: String(panelRoleId),
    panelRoleName: panelRoleName ? String(panelRoleName) : null,
    roleRules: existing.roleRules || [],
    updatedBy: updatedBy ? String(updatedBy) : null,
    updatedAt: new Date().toISOString(),
  };
  all[String(guildId)] = config;
  writeAll(all);
  return config;
}

export function setRoleRules(guildId, rules, { updatedBy = null } = {}) {
  if (!guildId) throw new Error("guildId is required");
  const all = readAll();
  const existing = normalizeConfig(all[String(guildId)]) || {
    panelRoleId: null,
    panelRoleName: null,
  };
  const config = {
    ...existing,
    roleRules: normalizeRoleRules(rules),
    updatedBy: updatedBy ? String(updatedBy) : existing.updatedBy || null,
    updatedAt: new Date().toISOString(),
  };
  all[String(guildId)] = config;
  writeAll(all);
  return config;
}
