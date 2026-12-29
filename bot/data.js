import { apiGet, apiPost, isApiConfigured, pingBotApi } from "./api.js";
import { S } from "./strings.js";

export class DataError extends Error {
  constructor(message, { polite = false, fromServer = false } = {}) {
    super(message);
    this.name = "DataError";
    this.polite = polite;
    this.fromServer = fromServer;
    this.isDataError = true;
  }
}

export function isApiMode() {
  return isApiConfigured();
}

export function dataMode() {
  return isApiMode() ? "api" : "local";
}

const UNREACHABLE_MESSAGE = S.dataUnreachable;

function unreachableError() {
  return new DataError(UNREACHABLE_MESSAGE, { polite: true });
}

async function importShared(name) {
  try {
    const mod = await import(`../shared/${name}`);

    if (name === "store.js" || name === "guildConfig.js" || name === "luarmorState.js" || name === "scriptWhitelist.js" || name === "accounts.js") {
      try {
        const db = await import("../shared/db.js");
        await db.initDb();
      } catch {   }
    }
    return mod;
  } catch {
    throw new DataError(S.dataLocalModeUnavailable, { polite: true });
  }
}

function ensureOk(res, fallbackMessage) {
  if (res.status === 0) throw unreachableError();
  if (res.status === 401) {
    throw new DataError(S.dataAuthFailed, { polite: true });
  }
  if (res.status === 503) {
    throw new DataError(S.dataApiDisabled, { polite: true });
  }
  if (res.status < 200 || res.status >= 300) {
    const msg = (res.body && typeof res.body === "object" && res.body.error) || fallbackMessage;
    throw new DataError(msg, { fromServer: true });
  }
  return res.body;
}

function normalizeScriptMeta(s) {
  if (!s) return null;
  return {
    scriptId: s.scriptId || s.id,
    id: s.scriptId || s.id,
    name: s.name || "",
    ownerName: s.ownerName || null,
    ownerDiscordId: s.ownerDiscordId || null,
    version: s.version || 1,
    updatedAt: s.updatedAt || null,
    keyless: s.keyless === true,
  };
}

export async function obfuscate({ code, preset = null, target = null, antiTamper = null, antiAi = null, user }, options) {
  void antiAi;
  if (isApiMode()) {
    const res = await apiPost("/api/bot/obfuscate", {
      code,
      preset: preset || undefined,
      target: target || undefined,
      antiTamper: typeof antiTamper === "boolean" ? antiTamper : undefined,
      antiAi: true,
      userId: user?.id || null,
      userName: user?.username || null,
    }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 503 && res.body?.code === "MAINTENANCE") return { ok: false, code: "MAINTENANCE" };
    if (res.status === 429) return { ok: false, code: "RATE_LIMITED" };
    if (res.status === 413) return { ok: false, code: "TOO_LARGE" };
    if (res.status < 200 || res.status >= 300) {
      return { ok: false, code: "FAILED", error: res.body?.error || null };
    }
    return {
      ok: true,
      code: "OK",
      output: res.body.output,
      preset: res.body.preset,
      target: res.body.target,
      stats: res.body.stats,
      userStats: res.body.userStats || null,
    };
  }

  try {
    const maintenance = await importShared("maintenance.js");
    if (maintenance.MAINTENANCE_MODE && !maintenance.isMaintenanceOwnerId(user?.id)) {
      return { ok: false, code: "MAINTENANCE" };
    }
  } catch {   }

  const jobs = await importShared("jobs.js");
  const limits = await importShared("limits.js");
  if (!limits.isWithinSourceLimit(Buffer.byteLength(String(code || ""), "utf8"))) {
    return { ok: false, code: "TOO_LARGE" };
  }
  try {
    const result = await jobs.obfuscate(
      { code, preset: preset || undefined, target: target || undefined, antiTamper: typeof antiTamper === "boolean" ? antiTamper : undefined, antiAi: true },
      { ownerId: user?.id || null, ownerName: user?.username || null, baseUrl: String(process.env.BASE_URL || "") }
    );
    let userStats = null;
    if (user?.id) {
      const accounts = await importShared("accounts.js");
      const account = accounts.ensureAccountForDiscordId(user.id, user.username);
      if (account) userStats = accounts.incrementObfuscateCount(account.accountId)?.stats || null;
    }
    return {
      ok: true,
      code: "OK",
      output: result.output,
      preset: result.preset,
      target: result.target || "luau",
      stats: {
        inputBytes: result.inputSize,
        outputBytes: Buffer.byteLength(result.output, "utf8"),
      },
      userStats,
    };
  } catch (err) {
    return { ok: false, code: "FAILED", error: err?.message || null };
  }
}

export async function createApiKey(user, { name = null } = {}, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/api-keys/create", {
      userId: user.id,
      userName: user.username || null,
      name,
    }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 409) return { ok: false, code: "LIMIT_REACHED" };
    const body = ensureOk(res, "Could not create the API key.");
    return { ok: true, code: "OK", rawKey: body.apiKey, key: body.key, userStats: body.userStats || null };
  }
  const accounts = await importShared("accounts.js");
  const account = accounts.ensureAccountForDiscordId(user.id, user.username);
  const result = accounts.createApiKey(account.accountId, { name });
  return { ...result, userStats: account.stats };
}

export async function listApiKeys(user, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/api-keys/list", {
      userId: user.id,
      userName: user.username || null,
    }, options);
    const body = ensureOk(res, "Could not load the API keys.");
    return { apiKeys: body.apiKeys || [], userStats: body.userStats || null };
  }
  const accounts = await importShared("accounts.js");
  const account = accounts.ensureAccountForDiscordId(user.id, user.username);
  return { apiKeys: accounts.listApiKeys(account.accountId), userStats: account.stats };
}

export async function revokeApiKey(user, keyId, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/api-keys/revoke", {
      userId: user.id,
      userName: user.username || null,
      keyId,
    }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 404) return { ok: false, code: "NOT_FOUND" };
    const body = ensureOk(res, "Could not revoke the API key.");
    return { ok: true, code: "OK", key: body.key };
  }
  const accounts = await importShared("accounts.js");
  const account = accounts.ensureAccountForDiscordId(user.id, user.username);
  return accounts.revokeApiKey(account.accountId, keyId);
}

export async function getUserStats(user, options) {
  try {
    if (isApiMode()) {
      const res = await apiPost("/api/bot/user-stats", {
        userId: user.id,
        userName: user.username || null,
      }, options);
      if (res.status === 0) return null;
      const body = ensureOk(res, "Could not load the user stats.");
      return body.userStats || null;
    }
    const accounts = await importShared("accounts.js");
    const account = accounts.ensureAccountForDiscordId(user.id, user.username);
    return account?.stats || null;
  } catch {
    return null;
  }
}

export async function setRoleRules(guildId, rules, { updatedBy = null } = {}) {
  if (isApiMode()) {
    const res = await apiPost(`/api/bot/guild-config/${encodeURIComponent(String(guildId))}`, {
      roleRules: rules,
      updatedBy,
    });
    const body = ensureOk(res, "Could not save the role grant rules.");
    guildConfigCache.delete(String(guildId));
    return body.config || body;
  }
  const mod = await importShared("guildConfig.js");
  return mod.setRoleRules(guildId, rules, { updatedBy });
}

export async function findScript(query, options) {
  if (isApiMode()) {
    const res = await apiGet(`/api/bot/scripts/find?q=${encodeURIComponent(String(query || ""))}`, options);
    const body = ensureOk(res, "Could not look up the script.");
    return body && body.found ? normalizeScriptMeta(body.script) : null;
  }
  const store = await importShared("store.js");
  const record = store.findScript(query);
  return record ? normalizeScriptMeta(record) : null;
}

export async function findScriptBySecret(secret) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/scripts/find-by-secret", { secret: String(secret || "") });
    const body = ensureOk(res, "Could not look up the script.");
    return body && body.found ? normalizeScriptMeta(body.script) : null;
  }
  const store = await importShared("store.js");
  const record = store.findScriptBySecret(secret);
  return record ? normalizeScriptMeta(record) : null;
}

export async function createKeys(scriptId, { count, expiresDays = null, actorId, actorName = null }, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/keys/create", {
      scriptQuery: scriptId,
      count,
      expiresDays,
      actorId,
      actorName,
    }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 403) return { ok: false, code: (res.body && res.body.code) || "FORBIDDEN" };
    if (res.status === 404) return { ok: false, code: (res.body && res.body.code) || "NOT_FOUND" };
    const body = ensureOk(res, "Could not create the keys.");
    const rawKeys = (body.rawKeys || body.keys || []).map((k) => (typeof k === "string" ? k : k.rawKey));
    return { ok: true, rawKeys, script: normalizeScriptMeta(body.script) };
  }
  const store = await importShared("store.js");
  const result = store.createKeysAuthorized(scriptId, actorId, { count, expiresInDays: expiresDays, brand: options?.brand });
  if (!result.ok) return { ok: false, code: result.code };
  return {
    ok: true,
    rawKeys: result.rawKeys.map((k) => k.rawKey),
    script: normalizeScriptMeta(result.record),
  };
}

export async function redeemKey(scriptId, rawKey, user, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/keys/redeem", {
      scriptId,
      key: rawKey,
      userId: user.id,
      userName: user.username || null,
    }, options);
    if (res.status === 0) throw unreachableError();
    const body = res.body;
    if (body && typeof body === "object" && "ok" in body) {
      return {
        ok: body.ok === true,
        code: body.code,
        record: body.script ? normalizeScriptMeta(body.script) : null,
        key: body.key || null,
      };
    }
    ensureOk(res, "Could not redeem the key.");
    return { ok: false, code: "UNKNOWN" };
  }
  const store = await importShared("store.js");
  const result = store.redeemKey(rawKey, { id: user.id, username: user.username }, { scriptId });
  return {
    ok: result.ok,
    code: result.code,
    record: result.record ? normalizeScriptMeta(result.record) : null,
    key: result.key || null,
  };
}

export async function getLoader(scriptId, user, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/keys/get-loader", {
      scriptId,
      userId: user.id,
      userName: user.username || null,
    }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 404) return { status: "not_found" };
    if (res.status === 403) return { status: "no_key" };
    if (res.status === 500) return { status: "decrypt_failed" };
    const body = ensureOk(res, "Could not get the loader.");
    return {
      status: "ok",
      keyless: body.keyless === true,
      loaderCode: body.loader || body.loaderCode,
      name: body.scriptName || body.script?.name || "",
      version: body.script?.version || 1,
      scriptId,
    };
  }
  const modeMod = await importShared("mode.js").catch(() => null);
  const brand = options?.brand;
  const baseUrl = brand === "luarmor"
    ? (String(process.env.LUARMOR_BASE_URL || "").replace(/\/+$/, "") || "https://api.luarmor.fun")
    : (modeMod && !modeMod.IS_LUARMOR_MODE && modeMod.DISPLAY_BASE_URL)
      ? modeMod.DISPLAY_BASE_URL
      : String(process.env.BASE_URL || "").replace(/\/+$/, "");
  if (!baseUrl) return { status: "no_base_url" };
  const store = await importShared("store.js");
  const record0 = store.getScript(scriptId);
  if (!record0) return { status: "not_found" };

  if (record0.keyless === true) {
    if (!store.isUsable(record0)) return { status: "not_found" };
    const loaderMod = await importShared("loader.js");
    const loaderCode = loaderMod.generateKeylessLoaderCode({
      brand,
      baseUrl,
      scriptId: record0.scriptId,
      token: record0.token,
    });
    return {
      status: "ok",
      keyless: true,
      loaderCode,
      name: record0.name,
      version: record0.version,
      scriptId: record0.scriptId,
    };
  }
  const { record, key, rawKey } = store.getRawKeyForRedeemedUser(scriptId, user.id);
  if (!record) return { status: "not_found" };
  if (!key) return { status: "no_key" };
  if (!rawKey) return { status: "decrypt_failed" };
  const loaderMod = await importShared("loader.js");
  const loaderCode = loaderMod.generateLoaderCode({
    brand,
    baseUrl,
    scriptId: record.scriptId,
    key: rawKey,
    token: record.token,
  });
  return { status: "ok", keyless: false, loaderCode, name: record.name, version: record.version, scriptId: record.scriptId };
}

export async function resetHwid(scriptId, userId, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/keys/reset-hwid", { scriptId, userId }, options);
    if (res.status === 0) throw unreachableError();
    const body = res.body;
    if (body && typeof body === "object" && "ok" in body) {
      return { ok: body.ok === true, code: body.code, remainingHours: body.remainingHours };
    }
    ensureOk(res, "Could not reset the HWID.");
    return { ok: false, code: "UNKNOWN" };
  }
  const store = await importShared("store.js");
  return store.resetHwidForUser(scriptId, userId, store.hwidResetCooldownHours());
}

const guildConfigCache = new Map();
const GUILD_CACHE_TTL_MS = 15_000;

export async function getGuildConfig(guildId) {
  if (isApiMode()) {
    const cached = guildConfigCache.get(String(guildId));
    if (cached && Date.now() - cached.at < GUILD_CACHE_TTL_MS) return cached.config;
    const res = await apiGet(`/api/bot/guild-config/${encodeURIComponent(String(guildId))}`);
    const body = ensureOk(res, "Could not load the server settings.");
    const config = body && typeof body === "object" ? body : null;
    guildConfigCache.set(String(guildId), { config, at: Date.now() });
    return config;
  }
  const mod = await importShared("guildConfig.js");
  return mod.getGuildConfig(guildId);
}

export async function setGuildConfig(guildId, { panelRoleId, panelRoleName = null, updatedBy = null }) {
  if (isApiMode()) {
    const res = await apiPost(`/api/bot/guild-config/${encodeURIComponent(String(guildId))}`, {
      panelRoleId,
      panelRoleName,
      updatedBy,
    });
    const body = ensureOk(res, "Could not save the server settings.");
    guildConfigCache.delete(String(guildId));
    return body.config || body;
  }
  const mod = await importShared("guildConfig.js");
  return mod.setPanelRole(guildId, { panelRoleId, panelRoleName, updatedBy });
}

export async function listScriptsByOwner(ownerDiscordId, options) {
  if (isApiMode()) {
    const res = await apiGet(
      `/api/bot/scripts/by-owner?ownerId=${encodeURIComponent(String(ownerDiscordId || ""))}`,
      options
    );
    const body = ensureOk(res, "Could not load the script list.");
    return (body.scripts || []).map(normalizeScriptMeta).filter(Boolean);
  }
  const store = await importShared("store.js");
  return store
    .listByOwner(String(ownerDiscordId || ""))
    .filter((r) => store.isUsable(r))
    .map(normalizeScriptMeta);
}

export async function getUserKeyStatus(scriptId, userId, options) {
  const roleIds = Array.isArray(options?.roleIds) ? options.roleIds.map(String).filter(Boolean) : [];
  if (isApiMode()) {
    const res = await apiPost("/api/bot/keys/user-status", { scriptId, userId, roleIds }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 404) return null;
    const body = ensureOk(res, "Could not load the key status.");
    return body && body.ok ? body : null;
  }
  const store = await importShared("store.js");
  const record = store.getScript(scriptId);
  if (!record || !store.isUsable(record)) return null;
  const keyless = record.keyless === true;
  const { key } = store.findRedeemedKeyRecord(record.scriptId, userId);
  const sanitized = key ? store.sanitizeKey(key, record.scriptId) : null;
  let roleMatch = null;
  if (!keyless && !sanitized && roleIds.length > 0) {
    const luarmorState = await importShared("luarmorState.js");
    roleMatch = luarmorState.matchScriptWhitelistRole(record.scriptId, roleIds);
  }
  return {
    ok: true,
    scriptId: record.scriptId,
    scriptName: record.name,
    keyless,
    whitelisted: keyless ? true : Boolean(sanitized) || Boolean(roleMatch),
    viaRoleId: roleMatch ? roleMatch.roleId : null,
    key: sanitized
      ? {
          prefix: sanitized.prefix,
          status: sanitized.status,
          expiresAt: sanitized.expiresAt,
          redeemedAt: sanitized.redeemedAt,
          hwidBound: sanitized.hwidBound,
          executionCount: sanitized.executionCount,
          lastExecutedAt: sanitized.lastExecutedAt,
        }
      : null,
  };
}

export async function getLuarmorPermits(options) {
  if (isApiMode()) {
    const res = await apiGet("/api/bot/luarmor/permits", options);
    const body = ensureOk(res, "Could not load the permit list.");
    return Array.isArray(body.userIds) ? body.userIds.map(String) : [];
  }
  const mod = await importShared("luarmorState.js");
  return mod.listPermits();
}

export async function addLuarmorPermit(userId, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/permits", { action: "add", userId: String(userId) }, options);
    const body = ensureOk(res, "Could not add the permit.");
    return Array.isArray(body.userIds) ? body.userIds.map(String) : [];
  }
  const mod = await importShared("luarmorState.js");
  return mod.addPermit(userId).permits;
}

export async function removeLuarmorPermit(userId, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/permits", { action: "remove", userId: String(userId) }, options);
    const body = ensureOk(res, "Could not remove the permit.");
    return Array.isArray(body.userIds) ? body.userIds.map(String) : [];
  }
  const mod = await importShared("luarmorState.js");
  return mod.removePermit(userId).permits;
}

export async function saveLuarmorPanel(messageId, panel, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/panels", { messageId: String(messageId), ...panel }, options);
    const body = ensureOk(res, "Could not save the panel.");
    return body.panel || null;
  }
  const mod = await importShared("luarmorState.js");
  return mod.savePanel(messageId, panel);
}

export async function addScriptWhitelist(scriptId, target, { actorId, kind = "user" } = {}, options) {
  if (kind === "role") {
    if (isApiMode()) {
      const res = await apiPost("/api/bot/luarmor/script-whitelist/add", {
        scriptId,
        kind: "role",
        roleId: String(target.id),
        actorId: actorId || null,
      }, options);
      if (res.status === 0) throw unreachableError();
      if (res.status === 404) return { ok: false, code: "SCRIPT_NOT_FOUND", script: null, role: null };
      const body = ensureOk(res, "Could not register the script whitelist entry.");
      return {
        ok: body.ok === true,
        code: body.code,
        script: body.script ? normalizeScriptMeta(body.script) : null,
        role: body.role || null,
      };
    }
    const mod = await importShared("scriptWhitelist.js");
    const result = mod.addScriptWhitelistRole(scriptId, String(target.id), { actorId });
    return {
      ok: result.ok,
      code: result.code,
      script: result.script ? normalizeScriptMeta(result.script) : null,
      role: result.role || null,
    };
  }
  const user = target;
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/script-whitelist/add", {
      scriptId,
      userId: user.id,
      userName: user.username || null,
      actorId: actorId || user.id,
    }, options);
    if (res.status === 0) throw unreachableError();
    if (res.status === 404) return { ok: false, code: "SCRIPT_NOT_FOUND", script: null, entry: null };
    const body = ensureOk(res, "Could not register the script whitelist entry.");
    return {
      ok: body.ok === true,
      code: body.code,
      autoIssued: body.autoIssued === true,
      upgraded: body.upgraded === true,
      script: body.script ? normalizeScriptMeta(body.script) : null,
      entry: body.entry || null,
    };
  }
  const mod = await importShared("scriptWhitelist.js");
  const result = mod.addScriptWhitelist(scriptId, { id: user.id, username: user.username || null }, { actorId });
  return {
    ok: result.ok,
    code: result.code,
    autoIssued: result.autoIssued === true,
    upgraded: result.upgraded === true,
    script: result.script ? normalizeScriptMeta(result.script) : null,
    entry: result.entry || null,
  };
}

export async function removeScriptWhitelist(scriptId, targetId, options) {
  const kind = options?.kind === "role" ? "role" : "user";
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/script-whitelist/remove", {
      scriptId,
      kind,
      ...(kind === "role" ? { roleId: String(targetId) } : { userId: String(targetId) }),
    }, options);
    if (res.status === 0) throw unreachableError();
    const body = ensureOk(res, "Could not remove the script whitelist entry.");
    return {
      ok: body.ok === true,
      code: body.code,
      wasAutoIssued: body.wasAutoIssued === true,
      revoked: body.revoked === true,
      removedUsers: body.removedUsers || 0,
      revokedKeys: body.revokedKeys || 0,
      removedUserIds: Array.isArray(body.removedUserIds) ? body.removedUserIds.map(String) : [],
    };
  }
  const mod = await importShared("scriptWhitelist.js");
  const result = kind === "role"
    ? mod.removeScriptWhitelistRole(scriptId, String(targetId))
    : mod.removeScriptWhitelist(scriptId, targetId);
  return {
    ok: result.ok,
    code: result.code,
    wasAutoIssued: result.wasAutoIssued === true,
    revoked: result.revoked === true,
    removedUsers: result.removedUsers || 0,
    revokedKeys: result.revokedKeys || 0,
    removedUserIds: Array.isArray(result.removedUserIds) ? result.removedUserIds.map(String) : [],
  };
}

export async function listScriptWhitelist(scriptId, options) {
  if (isApiMode()) {
    const res = await apiGet(
      `/api/bot/luarmor/script-whitelist?scriptId=${encodeURIComponent(String(scriptId || ""))}`,
      options
    );
    if (res.status === 0) throw unreachableError();
    if (res.status === 404) return { ok: false, code: "SCRIPT_NOT_FOUND", script: null, entries: [], roles: [] };
    const body = ensureOk(res, "Could not load the script whitelist.");
    return {
      ok: body.ok === true,
      code: body.code || "OK",
      script: body.script ? normalizeScriptMeta(body.script) : null,
      entries: Array.isArray(body.entries) ? body.entries : [],
      roles: Array.isArray(body.roles) ? body.roles : [],
    };
  }
  const mod = await importShared("scriptWhitelist.js");
  const result = mod.listScriptWhitelistEntries(scriptId);
  return {
    ok: result.ok,
    code: result.code,
    script: result.script ? normalizeScriptMeta(result.script) : null,
    entries: result.entries || [],
    roles: result.roles || [],
  };
}

export async function getScriptWhitelistSnippet(scriptId, userId, options) {
  const roleIds = Array.isArray(options?.roleIds) ? options.roleIds.map(String).filter(Boolean) : [];
  const username = options?.username || null;
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/script-whitelist/snippet", {
      scriptId,
      userId,
      userName: username,
      roleIds,
    }, options);
    if (res.status === 0) throw unreachableError();
    const body = ensureOk(res, "Could not load the key info.");
    if (!body || body.found !== true || !body.key || !body.loaderUrl) return null;
    return {
      key: body.key,
      loaderUrl: body.loaderUrl,
      autoIssued: body.autoIssued === true,
      origin: body.origin || "direct",

      newlyRegistered: body.newlyRegistered === true,
    };
  }
  const modeMod2 = await importShared("mode.js").catch(() => null);
  const baseUrl = options?.brand === "luarmor"
    ? (String(process.env.LUARMOR_BASE_URL || "").replace(/\/+$/, "") || "https://api.luarmor.fun")
    : (modeMod2 && !modeMod2.IS_LUARMOR_MODE && modeMod2.DISPLAY_BASE_URL)
      ? modeMod2.DISPLAY_BASE_URL
      : String(process.env.BASE_URL || "").replace(/\/+$/, "");
  if (!baseUrl) return null;
  const mod = await importShared("scriptWhitelist.js");
  return mod.resolveScriptWhitelistSnippet(scriptId, userId, baseUrl, { roleIds, username });
}

export async function getServerWhitelist(guildId, options) {
  if (isApiMode()) {
    const res = await apiGet(
      `/api/bot/luarmor/server-whitelist?guildId=${encodeURIComponent(String(guildId || ""))}`,
      options
    );
    const body = ensureOk(res, "Could not load the server whitelist.");
    return {
      roles: Array.isArray(body.roles) ? body.roles : [],
      users: Array.isArray(body.users) ? body.users : [],
    };
  }
  const mod = await importShared("luarmorState.js");
  return mod.getServerWhitelist(guildId);
}

export async function addServerWhitelist(guildId, kind, id, { actorId } = {}, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/server-whitelist", {
      action: "add",
      guildId: String(guildId),
      kind,
      id: String(id),
      actorId: actorId || null,
    }, options);
    const body = ensureOk(res, "Could not add to the server whitelist.");
    return {
      ok: body.ok === true,
      code: body.code,
      roles: Array.isArray(body.roles) ? body.roles : [],
      users: Array.isArray(body.users) ? body.users : [],
    };
  }
  const mod = await importShared("luarmorState.js");
  const result = kind === "role"
    ? mod.addServerWhitelistRole(guildId, id, actorId)
    : mod.addServerWhitelistUser(guildId, id, actorId);
  if (!result) return { ok: false, code: "INVALID", roles: [], users: [] };
  return {
    ok: true,
    code: result.changed ? "ADDED" : "ALREADY",
    roles: result.whitelist.roles,
    users: result.whitelist.users,
  };
}

export async function removeServerWhitelist(guildId, kind, id, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/server-whitelist", {
      action: "remove",
      guildId: String(guildId),
      kind,
      id: String(id),
    }, options);
    const body = ensureOk(res, "Could not remove from the server whitelist.");
    return {
      ok: body.ok === true,
      code: body.code,
      roles: Array.isArray(body.roles) ? body.roles : [],
      users: Array.isArray(body.users) ? body.users : [],
    };
  }
  const mod = await importShared("luarmorState.js");
  const result = kind === "role"
    ? mod.removeServerWhitelistRole(guildId, id)
    : mod.removeServerWhitelistUser(guildId, id);
  if (!result) return { ok: false, code: "INVALID", roles: [], users: [] };
  return {
    ok: true,
    code: result.changed ? "REMOVED" : "NOT_FOUND",
    roles: result.whitelist.roles,
    users: result.whitelist.users,
  };
}

function normalizeWhitelistRoleGrantBody(body) {
  const config = body?.config;
  if (!config || !Array.isArray(config.roleIds) || config.roleIds.length === 0) return null;
  return {
    roleIds: config.roleIds.map(String),
    applyToExisting: config.applyToExisting === true,
    removeOnUnwhitelist: config.removeOnUnwhitelist === true,
    updatedBy: config.updatedBy || null,
    updatedAt: config.updatedAt || null,
  };
}

export async function getWhitelistRoleGrant(scriptId, guildId, options) {
  if (isApiMode()) {
    const q = `scriptId=${encodeURIComponent(String(scriptId || ""))}&guildId=${encodeURIComponent(String(guildId || ""))}`;
    const res = await apiGet(`/api/bot/luarmor/whitelist-roles?${q}`, options);

    if (res.status === 404) return null;
    const body = ensureOk(res, "Could not load the whitelist role settings.");
    return normalizeWhitelistRoleGrantBody(body);
  }
  const mod = await importShared("luarmorState.js");
  return mod.getWhitelistRoleGrant(scriptId, guildId);
}

export async function setWhitelistRoleGrant(scriptId, guildId, config, { actorId } = {}, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/whitelist-roles", {
      action: "set",
      scriptId: String(scriptId),
      guildId: String(guildId),
      roleIds: (config?.roleIds || []).map(String),
      applyToExisting: config?.applyToExisting === true,
      removeOnUnwhitelist: config?.removeOnUnwhitelist === true,
      actorId: actorId || null,
    }, options);
    const body = ensureOk(res, "Could not save the whitelist role settings.");
    return normalizeWhitelistRoleGrantBody(body);
  }
  const mod = await importShared("luarmorState.js");
  return mod.setWhitelistRoleGrant(scriptId, guildId, {
    roleIds: config?.roleIds || [],
    applyToExisting: config?.applyToExisting === true,
    removeOnUnwhitelist: config?.removeOnUnwhitelist === true,
    updatedBy: actorId || null,
  });
}

export async function clearWhitelistRoleGrant(scriptId, guildId, options) {
  if (isApiMode()) {
    const res = await apiPost("/api/bot/luarmor/whitelist-roles", {
      action: "clear",
      scriptId: String(scriptId),
      guildId: String(guildId),
    }, options);
    const body = ensureOk(res, "Could not clear the whitelist role settings.");
    return body.cleared === true;
  }
  const mod = await importShared("luarmorState.js");
  return mod.removeWhitelistRoleGrant(scriptId, guildId) !== null;
}

export async function getLuarmorPanel(messageId, options) {
  if (isApiMode()) {
    const res = await apiGet(`/api/bot/luarmor/panels/${encodeURIComponent(String(messageId))}`, options);
    const body = ensureOk(res, "Could not load the panel.");
    return body && body.found ? body.panel : null;
  }
  const mod = await importShared("luarmorState.js");
  return mod.getPanel(messageId);
}

export async function findLuarmorPanelByScript(scriptId, guildId, options) {
  if (isApiMode()) {
    const q = guildId ? `?guildId=${encodeURIComponent(String(guildId))}` : "";
    const res = await apiGet(
      `/api/bot/luarmor/panels-by-script/${encodeURIComponent(String(scriptId))}${q}`,
      options
    );
    const body = ensureOk(res, "Could not load the panel.");
    return body && body.found ? body.panel : null;
  }
  const mod = await importShared("luarmorState.js");
  return mod.findPanelByScript(scriptId, guildId);
}

export async function ping() {
  if (!isApiMode()) return { reachable: true, local: true, status: null };
  const r = await pingBotApi();
  return { reachable: r.reachable, local: false, status: r.status };
}

export async function getUsageStats() {
  try {
    if (isApiMode()) {
      const res = await apiGet("/api/bot/stats/usage");
      if (res.status === 0) return null;
      const body = ensureOk(res, "Could not load the usage stats.");
      return body && body.today ? body.today : null;
    }
    const mod = await importShared("usageStats.js");
    return mod.getTodayUsage();
  } catch {
    return null;
  }
}
