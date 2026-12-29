import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { cacheGetLuarmorState, cacheSetLuarmorState, dbActive, luarmorDbActive } from "./db.js";

const here = dirname(fileURLToPath(import.meta.url));

export const LUARMOR_STATE_PATH = process.env.SK_LUARMOR_STATE_PATH
  ? process.env.SK_LUARMOR_STATE_PATH
  : process.env.SK_DATA_DIR
    ? join(dirname(process.env.SK_DATA_DIR), "luarmor.json")
    : join(here, "..", "data", "luarmor.json");

function emptyState() {
  return {
    permits: [],
    panels: {},
    scriptWhitelist: {},
    scriptWhitelistRoles: {},
    serverWhitelist: {},
    whitelistRoleGrants: {},
  };
}

export const MAX_WHITELIST_GRANT_ROLES = 5;

export function normalizeWhitelistRoleGrant(e) {
  if (!e || typeof e !== "object") return null;
  const roleIds = [];
  if (Array.isArray(e.roleIds)) {
    for (const raw of e.roleIds) {
      const id = String(raw || "").trim();
      if (id && !roleIds.includes(id)) roleIds.push(id);
      if (roleIds.length >= MAX_WHITELIST_GRANT_ROLES) break;
    }
  }
  if (roleIds.length === 0) return null;
  return {
    roleIds,

    applyToExisting: e.applyToExisting === true,

    removeOnUnwhitelist: e.removeOnUnwhitelist === true,
    updatedBy: e.updatedBy ? String(e.updatedBy) : null,
    updatedAt: e.updatedAt || null,
  };
}

function normalizeState(s) {
  if (!s || typeof s !== "object") return emptyState();
  const permits = Array.isArray(s.permits) ? [...new Set(s.permits.map((v) => String(v)).filter(Boolean))] : [];
  const panels = {};
  if (s.panels && typeof s.panels === "object" && !Array.isArray(s.panels)) {
    for (const [messageId, p] of Object.entries(s.panels)) {
      const panel = normalizePanel(p);
      if (panel) panels[String(messageId)] = panel;
    }
  }
  const scriptWhitelist = {};
  if (s.scriptWhitelist && typeof s.scriptWhitelist === "object" && !Array.isArray(s.scriptWhitelist)) {
    for (const [scriptId, perScript] of Object.entries(s.scriptWhitelist)) {
      if (!perScript || typeof perScript !== "object" || Array.isArray(perScript)) continue;
      const users = {};
      for (const [userId, e] of Object.entries(perScript)) {
        const entry = normalizeScriptWhitelistEntry(e);
        if (entry) users[String(userId)] = entry;
      }
      if (Object.keys(users).length > 0) scriptWhitelist[String(scriptId)] = users;
    }
  }
  const scriptWhitelistRoles = {};
  if (s.scriptWhitelistRoles && typeof s.scriptWhitelistRoles === "object" && !Array.isArray(s.scriptWhitelistRoles)) {
    for (const [scriptId, perScript] of Object.entries(s.scriptWhitelistRoles)) {
      if (!perScript || typeof perScript !== "object" || Array.isArray(perScript)) continue;
      const roles = {};
      for (const [roleId, e] of Object.entries(perScript)) {
        const entry = normalizeScriptWhitelistRoleEntry(e);
        if (entry) roles[String(roleId)] = entry;
      }
      if (Object.keys(roles).length > 0) scriptWhitelistRoles[String(scriptId)] = roles;
    }
  }
  const serverWhitelist = {};
  if (s.serverWhitelist && typeof s.serverWhitelist === "object" && !Array.isArray(s.serverWhitelist)) {
    for (const [guildId, perGuild] of Object.entries(s.serverWhitelist)) {
      const normalized = normalizeServerWhitelist(perGuild);
      if (normalized.roles.length > 0 || normalized.users.length > 0) {
        serverWhitelist[String(guildId)] = normalized;
      }
    }
  }
  const whitelistRoleGrants = {};
  if (s.whitelistRoleGrants && typeof s.whitelistRoleGrants === "object" && !Array.isArray(s.whitelistRoleGrants)) {
    for (const [scriptId, perScript] of Object.entries(s.whitelistRoleGrants)) {
      if (!perScript || typeof perScript !== "object" || Array.isArray(perScript)) continue;
      const guilds = {};
      for (const [guildId, e] of Object.entries(perScript)) {
        const entry = normalizeWhitelistRoleGrant(e);
        if (entry) guilds[String(guildId)] = entry;
      }
      if (Object.keys(guilds).length > 0) whitelistRoleGrants[String(scriptId)] = guilds;
    }
  }
  return { permits, panels, scriptWhitelist, scriptWhitelistRoles, serverWhitelist, whitelistRoleGrants };
}

function normalizeServerWhitelistEntry(e) {
  if (!e || typeof e !== "object" || !e.id) return null;
  return {
    id: String(e.id),
    addedBy: e.addedBy ? String(e.addedBy) : null,
    addedAt: e.addedAt || null,
  };
}

function normalizeServerWhitelist(perGuild) {
  const out = { roles: [], users: [] };
  if (!perGuild || typeof perGuild !== "object") return out;
  for (const kind of ["roles", "users"]) {
    if (!Array.isArray(perGuild[kind])) continue;
    const seen = new Set();
    for (const raw of perGuild[kind]) {
      const entry = normalizeServerWhitelistEntry(raw);
      if (entry && !seen.has(entry.id)) {
        seen.add(entry.id);
        out[kind].push(entry);
      }
    }
  }
  return out;
}

function normalizeScriptWhitelistEntry(e) {
  if (!e || typeof e !== "object") return null;
  return {
    keyId: e.keyId ? String(e.keyId) : null,
    keyPrefix: e.keyPrefix ? String(e.keyPrefix) : null,
    autoIssued: e.autoIssued === true,

    origin: e.origin ? String(e.origin) : "direct",
    addedBy: e.addedBy ? String(e.addedBy) : null,
    addedAt: e.addedAt || null,
  };
}

function normalizeScriptWhitelistRoleEntry(e) {
  if (!e || typeof e !== "object") return null;
  return {
    addedBy: e.addedBy ? String(e.addedBy) : null,
    addedAt: e.addedAt || null,
  };
}

function normalizePanel(p) {
  if (!p || typeof p !== "object" || !p.scriptId) return null;
  return {
    scriptId: String(p.scriptId),
    roleId: p.roleId ? String(p.roleId) : null,
    guildId: p.guildId ? String(p.guildId) : null,
    channelId: p.channelId ? String(p.channelId) : null,
    postedBy: p.postedBy ? String(p.postedBy) : null,
    postedAt: p.postedAt || null,
  };
}

function readFromFile() {
  try {
    if (!existsSync(LUARMOR_STATE_PATH)) return emptyState();
    return normalizeState(JSON.parse(readFileSync(LUARMOR_STATE_PATH, "utf8")));
  } catch {
    return emptyState();
  }
}

export function readLuarmorStateFromFiles() {
  return readFromFile();
}

function readState() {

  if (dbActive() && luarmorDbActive()) {
    const cached = cacheGetLuarmorState();
    if (cached) return normalizeState(cached);
  }
  return readFromFile();
}

function writeState(state) {
  const normalized = normalizeState(state);
  const dir = dirname(LUARMOR_STATE_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(LUARMOR_STATE_PATH, JSON.stringify(normalized, null, 2), "utf8");
  if (dbActive() && luarmorDbActive()) cacheSetLuarmorState(normalized);
  return normalized;
}

export function listPermits() {
  return [...readState().permits];
}

export function hasPermit(userId) {
  if (!userId) return false;
  return readState().permits.includes(String(userId));
}

export function addPermit(userId) {
  const state = readState();
  const id = String(userId || "");
  if (id && !state.permits.includes(id)) state.permits.push(id);
  return writeState(state);
}

export function removePermit(userId) {
  const state = readState();
  const id = String(userId || "");
  state.permits = state.permits.filter((v) => v !== id);
  return writeState(state);
}

export function savePanel(messageId, panel) {
  const normalized = normalizePanel(panel);
  if (!messageId || !normalized) return null;
  const state = readState();
  state.panels[String(messageId)] = { ...normalized, postedAt: normalized.postedAt || new Date().toISOString() };
  writeState(state);
  return state.panels[String(messageId)];
}

export function getPanel(messageId) {
  if (!messageId) return null;
  return readState().panels[String(messageId)] || null;
}

export function findPanelByScript(scriptId, guildId = null) {
  if (!scriptId) return null;
  const panels = Object.values(readState().panels).filter(
    (p) => p && p.scriptId === String(scriptId)
  );
  if (!panels.length) return null;
  panels.sort((a, b) => String(b.postedAt || "").localeCompare(String(a.postedAt || "")));
  if (guildId) {
    const sameGuild = panels.find((p) => p.guildId === String(guildId));
    if (sameGuild) return sameGuild;
  }
  return panels[0];
}

export function getScriptWhitelistEntry(scriptId, userId) {
  if (!scriptId || !userId) return null;
  const perScript = readState().scriptWhitelist[String(scriptId)];
  if (!perScript) return null;
  return perScript[String(userId)] || null;
}

export function setScriptWhitelistEntry(scriptId, userId, entry) {
  const normalized = normalizeScriptWhitelistEntry(entry);
  if (!scriptId || !userId || !normalized) return null;
  const state = readState();
  const sid = String(scriptId);
  if (!state.scriptWhitelist[sid]) state.scriptWhitelist[sid] = {};
  state.scriptWhitelist[sid][String(userId)] = normalized;
  writeState(state);
  return state.scriptWhitelist[sid][String(userId)];
}

export function removeScriptWhitelistEntry(scriptId, userId) {
  if (!scriptId || !userId) return null;
  const state = readState();
  const sid = String(scriptId);
  const perScript = state.scriptWhitelist[sid];
  if (!perScript || !perScript[String(userId)]) return null;
  const removed = perScript[String(userId)];
  delete perScript[String(userId)];
  if (Object.keys(perScript).length === 0) delete state.scriptWhitelist[sid];
  writeState(state);
  return removed;
}

export function listScriptWhitelist(scriptId) {
  if (!scriptId) return [];
  const perScript = readState().scriptWhitelist[String(scriptId)];
  if (!perScript) return [];
  return Object.entries(perScript)
    .map(([userId, entry]) => ({ userId, ...entry }))
    .sort((a, b) => String(a.addedAt || "").localeCompare(String(b.addedAt || "")));
}

export function getScriptWhitelistRole(scriptId, roleId) {
  if (!scriptId || !roleId) return null;
  const perScript = readState().scriptWhitelistRoles[String(scriptId)];
  if (!perScript) return null;
  return perScript[String(roleId)] || null;
}

export function setScriptWhitelistRole(scriptId, roleId, entry) {
  const normalized = normalizeScriptWhitelistRoleEntry(entry);
  if (!scriptId || !roleId || !normalized) return null;
  const state = readState();
  const sid = String(scriptId);
  if (!state.scriptWhitelistRoles[sid]) state.scriptWhitelistRoles[sid] = {};
  state.scriptWhitelistRoles[sid][String(roleId)] = normalized;
  writeState(state);
  return state.scriptWhitelistRoles[sid][String(roleId)];
}

export function removeScriptWhitelistRole(scriptId, roleId) {
  if (!scriptId || !roleId) return null;
  const state = readState();
  const sid = String(scriptId);
  const perScript = state.scriptWhitelistRoles[sid];
  if (!perScript || !perScript[String(roleId)]) return null;
  const removed = perScript[String(roleId)];
  delete perScript[String(roleId)];
  if (Object.keys(perScript).length === 0) delete state.scriptWhitelistRoles[sid];
  writeState(state);
  return removed;
}

export function listScriptWhitelistRoles(scriptId) {
  if (!scriptId) return [];
  const perScript = readState().scriptWhitelistRoles[String(scriptId)];
  if (!perScript) return [];
  return Object.entries(perScript)
    .map(([roleId, entry]) => ({ roleId, ...entry }))
    .sort((a, b) => String(a.addedAt || "").localeCompare(String(b.addedAt || "")));
}

export function matchScriptWhitelistRole(scriptId, roleIds) {
  if (!scriptId || !Array.isArray(roleIds) || roleIds.length === 0) return null;
  const perScript = readState().scriptWhitelistRoles[String(scriptId)];
  if (!perScript) return null;
  for (const roleId of roleIds) {
    const entry = perScript[String(roleId)];
    if (entry) return { roleId: String(roleId), ...entry };
  }
  return null;
}

export function getServerWhitelist(guildId) {
  if (!guildId) return { roles: [], users: [] };
  const perGuild = readState().serverWhitelist[String(guildId)];
  return normalizeServerWhitelist(perGuild);
}

function mutateServerWhitelist(guildId, kind, id, actorId, add) {
  if (!guildId || !id || (kind !== "roles" && kind !== "users")) return null;
  const state = readState();
  const gid = String(guildId);
  const targetId = String(id);
  const current = normalizeServerWhitelist(state.serverWhitelist[gid]);
  const list = current[kind];
  const idx = list.findIndex((e) => e.id === targetId);
  let changed = false;
  if (add && idx === -1) {
    list.push({ id: targetId, addedBy: actorId ? String(actorId) : null, addedAt: new Date().toISOString() });
    changed = true;
  }
  if (!add && idx !== -1) {
    list.splice(idx, 1);
    changed = true;
  }
  if (current.roles.length === 0 && current.users.length === 0) {
    delete state.serverWhitelist[gid];
  } else {
    state.serverWhitelist[gid] = current;
  }
  if (changed) writeState(state);
  return { changed, whitelist: getServerWhitelist(gid) };
}

export function addServerWhitelistRole(guildId, roleId, actorId) {
  return mutateServerWhitelist(guildId, "roles", roleId, actorId, true);
}

export function addServerWhitelistUser(guildId, userId, actorId) {
  return mutateServerWhitelist(guildId, "users", userId, actorId, true);
}

export function removeServerWhitelistRole(guildId, roleId) {
  return mutateServerWhitelist(guildId, "roles", roleId, null, false);
}

export function removeServerWhitelistUser(guildId, userId) {
  return mutateServerWhitelist(guildId, "users", userId, null, false);
}

export function getWhitelistRoleGrant(scriptId, guildId) {
  if (!scriptId || !guildId) return null;
  const perScript = readState().whitelistRoleGrants[String(scriptId)];
  if (!perScript) return null;
  return perScript[String(guildId)] || null;
}

export function setWhitelistRoleGrant(scriptId, guildId, config) {
  const normalized = normalizeWhitelistRoleGrant(config);
  if (!scriptId || !guildId || !normalized) return null;
  const state = readState();
  const sid = String(scriptId);
  if (!state.whitelistRoleGrants[sid]) state.whitelistRoleGrants[sid] = {};
  state.whitelistRoleGrants[sid][String(guildId)] = {
    ...normalized,
    updatedAt: normalized.updatedAt || new Date().toISOString(),
  };
  writeState(state);
  return state.whitelistRoleGrants[sid][String(guildId)];
}

export function removeWhitelistRoleGrant(scriptId, guildId) {
  if (!scriptId || !guildId) return null;
  const state = readState();
  const sid = String(scriptId);
  const perScript = state.whitelistRoleGrants[sid];
  if (!perScript || !perScript[String(guildId)]) return null;
  const removed = perScript[String(guildId)];
  delete perScript[String(guildId)];
  if (Object.keys(perScript).length === 0) delete state.whitelistRoleGrants[sid];
  writeState(state);
  return removed;
}
