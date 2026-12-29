import {
  createKeysAuthorized,
  findRedeemedKeyRecord,
  getRawKeyForRedeemedUser,
  getScript,
  isUsable,
  redeemKey,
  revokeKeyInternal,
} from "./store.js";
import {
  getScriptWhitelistEntry,
  getScriptWhitelistRole,
  listScriptWhitelist,
  listScriptWhitelistRoles,
  matchScriptWhitelistRole,
  removeScriptWhitelistEntry,
  removeScriptWhitelistRole as removeScriptWhitelistRoleState,
  setScriptWhitelistEntry,
  setScriptWhitelistRole,
} from "./luarmorState.js";
import { IS_BOTH_MODE } from "./mode.js";
import { loaderFilePath } from "./loader.js";

function scriptMeta(record) {
  return record
    ? { scriptId: record.scriptId, name: record.name || "", keyless: record.keyless === true }
    : null;
}

function ensureUserMapping(record, user, { actorId, origin }) {
  const existing = getScriptWhitelistEntry(record.scriptId, user.id);
  if (existing) {

    if (origin === "direct" && String(existing.origin || "direct").startsWith("role:")) {
      const entry = setScriptWhitelistEntry(record.scriptId, user.id, {
        ...existing,
        origin: "direct",
        addedBy: actorId || null,
        addedAt: new Date().toISOString(),
      });
      return { ok: true, code: "OK", autoIssued: existing.autoIssued === true, upgraded: true, entry };
    }
    return { ok: false, code: "ALREADY", autoIssued: existing.autoIssued === true, entry: existing };
  }

  const { key } = findRedeemedKeyRecord(record.scriptId, user.id);
  if (key) {
    const entry = setScriptWhitelistEntry(record.scriptId, user.id, {
      keyId: key.id,
      keyPrefix: key.keyPrefix || null,
      autoIssued: false,
      origin,
      addedBy: actorId || null,
      addedAt: new Date().toISOString(),
    });
    return { ok: true, code: "OK", autoIssued: false, entry };
  }

  const created = createKeysAuthorized(record.scriptId, String(actorId || "bot"), { count: 1, allowNonOwner: true, brand: IS_BOTH_MODE ? "luarmor" : undefined });
  if (!created.ok || !created.rawKeys?.length) {
    return { ok: false, code: created.code || "CREATE_FAILED" };
  }
  const issued = created.rawKeys[0];
  const redeemed = redeemKey(issued.rawKey, { id: user.id, username: user.username || null }, { scriptId: record.scriptId });
  if (!redeemed.ok) return { ok: false, code: redeemed.code || "REDEEM_FAILED" };
  const entry = setScriptWhitelistEntry(record.scriptId, user.id, {
    keyId: issued.id,
    keyPrefix: issued.prefix || null,
    autoIssued: true,
    origin,
    addedBy: actorId || null,
    addedAt: new Date().toISOString(),
  });
  return { ok: true, code: "OK", autoIssued: true, entry };
}

export function addScriptWhitelist(scriptId, user, { actorId } = {}) {
  const record = getScript(scriptId);
  if (!record || !isUsable(record)) return { ok: false, code: "SCRIPT_NOT_FOUND", script: null };
  const script = scriptMeta(record);
  if (record.keyless === true) return { ok: false, code: "KEYLESS", script };

  const result = ensureUserMapping(record, user, { actorId: actorId || null, origin: "direct" });
  return { ...result, script };
}

export function addScriptWhitelistRole(scriptId, roleId, { actorId } = {}) {
  const record = getScript(scriptId);
  if (!record || !isUsable(record)) return { ok: false, code: "SCRIPT_NOT_FOUND", script: null };
  const script = scriptMeta(record);
  if (record.keyless === true) return { ok: false, code: "KEYLESS", script };

  const existing = getScriptWhitelistRole(record.scriptId, roleId);
  if (existing) return { ok: false, code: "ALREADY", script, role: { roleId: String(roleId), ...existing } };
  const saved = setScriptWhitelistRole(record.scriptId, roleId, {
    addedBy: actorId || null,
    addedAt: new Date().toISOString(),
  });
  return { ok: true, code: "OK", script, role: { roleId: String(roleId), ...saved } };
}

export function removeScriptWhitelist(scriptId, userId) {
  const entry = getScriptWhitelistEntry(scriptId, userId);
  if (!entry) return { ok: false, code: "NOT_FOUND" };
  let revoked = false;
  if (entry.autoIssued && entry.keyId) {
    revoked = revokeKeyInternal(scriptId, entry.keyId).ok === true;
  }
  removeScriptWhitelistEntry(scriptId, userId);
  return { ok: true, code: "OK", wasAutoIssued: entry.autoIssued === true, revoked };
}

export function removeScriptWhitelistRole(scriptId, roleId) {
  const role = getScriptWhitelistRole(scriptId, roleId);
  if (!role) return { ok: false, code: "NOT_FOUND", removedUserIds: [] };
  const origin = `role:${String(roleId)}`;
  let removedUsers = 0;
  let revokedKeys = 0;

  const removedUserIds = [];
  for (const entry of listScriptWhitelist(scriptId)) {
    if (entry.origin !== origin) continue;
    if (entry.autoIssued && entry.keyId) {
      if (revokeKeyInternal(scriptId, entry.keyId).ok === true) revokedKeys++;
    }
    removeScriptWhitelistEntry(scriptId, entry.userId);
    removedUsers++;
    removedUserIds.push(String(entry.userId));
  }
  removeScriptWhitelistRoleState(scriptId, roleId);
  return { ok: true, code: "OK", removedUsers, revokedKeys, removedUserIds };
}

export function listScriptWhitelistEntries(scriptId) {
  const record = getScript(scriptId);
  if (!record || !isUsable(record)) return { ok: false, code: "SCRIPT_NOT_FOUND", script: null, entries: [], roles: [] };
  return {
    ok: true,
    code: "OK",
    script: scriptMeta(record),
    entries: listScriptWhitelist(record.scriptId),
    roles: listScriptWhitelistRoles(record.scriptId),
  };
}

export function resolveScriptWhitelistSnippet(scriptId, userId, baseUrl, { roleIds = [], username = null } = {}) {
  const base = String(baseUrl || "").replace(/\/+$/, "");
  if (!base) return null;
  let entry = getScriptWhitelistEntry(scriptId, userId);

  let newlyRegistered = false;
  if (!entry) {
    const matched = matchScriptWhitelistRole(scriptId, roleIds);
    if (matched) {
      const record = getScript(scriptId);
      if (record && isUsable(record) && record.keyless !== true) {
        const ensured = ensureUserMapping(
          record,
          { id: userId, username: username || null },
          { actorId: String(userId), origin: `role:${matched.roleId}` }
        );
        if (ensured.entry) {
          entry = ensured.entry;
          newlyRegistered = ensured.ok === true && ensured.code === "OK";
        }
      }
    }
  }
  if (!entry) return null;
  const { record, rawKey } = getRawKeyForRedeemedUser(scriptId, userId);
  if (!record || !rawKey) return null;
  return {
    key: rawKey,
    loaderUrl: `${base}${loaderFilePath(record.scriptId)}`,
    autoIssued: entry.autoIssued === true,
    origin: entry.origin || "direct",
    newlyRegistered,
  };
}
