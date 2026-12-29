import { get as configGet, getNumber as configGetNumber } from "./config.js";

const TABLES = { scripts: "sk_scripts", guild: "sk_guild_config", luarmor: "sk_luarmor", usage: "sk_usage", accounts: "sk_accounts" };

let active = false;
let initPromise = null;
let remoteScriptCount = 0;
let remoteGuildCount = 0;

const scriptsCache = new Map();
const guildCache = new Map();

let luarmorCache = null;
let luarmorDbOk = false;

let usageCache = null;
let usageDbOk = false;

let accountsCache = null;
let accountsDbOk = false;

let queue = Promise.resolve();

const scriptsRemoteAt = new Map();
const guildRemoteAt = new Map();
let luarmorRemoteAt = 0;
let usageRemoteAt = 0;
let accountsRemoteAt = 0;
const localWriteAt = new Map();
const failedKeys = new Set();

function parseMs(v) {
  const t = Date.parse(v || "");
  return Number.isFinite(t) ? t : 0;
}

function enqueue(job, key = null) {
  queue = queue.then(job).then(
    () => {
      if (key) failedKeys.delete(key);
    },
    (err) => {
      if (key) failedKeys.add(key);
      console.warn(`[SK][db] Supabase への保存に失敗しました: ${err.message}`);
    }
  );
  return queue;
}

export function flushDb() {
  return queue;
}

export function supabaseConfigured() {
  return Boolean(configGet("SUPABASE_URL", "") && configGet("SUPABASE_KEY", ""));
}

export function supabaseKeyKind(key = configGet("SUPABASE_KEY", "")) {
  const k = String(key || "").trim();
  if (!k) return "unset";
  if (k.startsWith("sb_secret_")) return "service_role";
  if (k.startsWith("sb_publishable_")) return "anon";
  const parts = k.split(".");
  if (parts.length === 3) {
    try {
      const payload = JSON.parse(Buffer.from(parts[1], "base64url").toString("utf8"));
      if (payload && payload.role === "service_role") return "service_role";
      if (payload && (payload.role === "anon" || payload.role === "authenticated")) return "anon";
    } catch {   }
  }
  return "unknown";
}

export function dbActive() {
  return active;
}

export function dbMode() {
  if (active) return "supabase";
  return supabaseConfigured() ? "supabase-unreachable(file-fallback)" : "file";
}

function supabaseUrlOk(raw) {
  try {
    const u = new URL(String(raw || ""));
    if (u.protocol === "https:") return true;

    return u.protocol === "http:" && ["127.0.0.1", "localhost", "::1"].includes(u.hostname);
  } catch {
    return false;
  }
}

function restBase() {
  return `${configGet("SUPABASE_URL", "").replace(/\/+$/, "")}/rest/v1`;
}

function headers(extra = {}) {
  const key = configGet("SUPABASE_KEY", "");
  return {
    apikey: key,
    Authorization: `Bearer ${key}`,
    "Content-Type": "application/json",
    ...extra,
  };
}

async function rest(path, options = {}) {
  const res = await fetch(`${restBase()}${path}`, {
    ...options,
    headers: headers(options.headers || {}),

    signal: options.signal || AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => "");
    throw new Error(`Supabase REST ${options.method || "GET"} ${path} -> ${res.status} ${text.slice(0, 200)}`);
  }
  return res;
}

export function initDb() {
  if (initPromise) return initPromise;
  initPromise = (async () => {
    if (supabaseConfigured() && !supabaseUrlOk(configGet("SUPABASE_URL", ""))) {

      console.error("[SK][db][security] SUPABASE_URL が https ではないため Supabase を使わずファイル保存で動作します。");
      return false;
    }
    if (!supabaseConfigured()) {
      console.log("[SK][db] SUPABASE_URL / SUPABASE_KEY 未設定のため、ファイル保存モードで動作します。");
      return false;
    }
    const keyKind = supabaseKeyKind();
    if (keyKind !== "service_role") {
      console.error(
        `[SK][db][security] SUPABASE_KEY が service_role ではありません（種別: ${keyKind}）。` +
          "anon 全開放ポリシーは廃止済みのため、このキーでは Supabase を読み書きできません。" +
          "Supabase ダッシュボードの service_role key（sb_secret_...）へ差し替えてください。"
      );
    }
    try {
      const sRes = await rest(`/${TABLES.scripts}?select=script_id,data,updated_at&limit=10000`);
      const sRows = await sRes.json();
      scriptsCache.clear();
      scriptsRemoteAt.clear();
      for (const row of sRows || []) {
        if (row && row.script_id && row.data) {
          scriptsCache.set(String(row.script_id), row.data);
          scriptsRemoteAt.set(String(row.script_id), parseMs(row.updated_at));
        }
      }
      remoteScriptCount = scriptsCache.size;

      const gRes = await rest(`/${TABLES.guild}?select=guild_id,data,updated_at&limit=10000`);
      const gRows = await gRes.json();
      guildCache.clear();
      guildRemoteAt.clear();
      for (const row of gRows || []) {
        if (row && row.guild_id && row.data) {
          guildCache.set(String(row.guild_id), row.data);
          guildRemoteAt.set(String(row.guild_id), parseMs(row.updated_at));
        }
      }
      remoteGuildCount = guildCache.size;

      try {
        const lRes = await rest(`/${TABLES.luarmor}?select=id,data,updated_at&limit=100`);
        const lRows = await lRes.json();
        luarmorCache = null;
        luarmorRemoteAt = 0;
        for (const row of lRows || []) {
          if (row && row.id === "state" && row.data) {
            luarmorCache = row.data;
            luarmorRemoteAt = parseMs(row.updated_at);
          }
        }
        luarmorDbOk = true;
      } catch (lErr) {
        luarmorDbOk = false;
        luarmorCache = null;
        console.warn(
          `[SK][db] Luarmor 状態テーブル（${TABLES.luarmor}）を読み込めませんでした。Luarmor 状態だけファイル保存で動作します: ${lErr.message}`
        );
      }

      try {
        const uRes = await rest(`/${TABLES.usage}?select=id,data,updated_at&limit=100`);
        const uRows = await uRes.json();
        usageCache = null;
        usageRemoteAt = 0;
        for (const row of uRows || []) {
          if (row && row.id === "stats" && row.data) {
            usageCache = row.data;
            usageRemoteAt = parseMs(row.updated_at);
          }
        }
        usageDbOk = true;
      } catch (uErr) {
        usageDbOk = false;
        usageCache = null;
        console.warn(
          `[SK][db] 利用回数テーブル（${TABLES.usage}）を読み込めませんでした。利用回数だけファイル保存で動作します: ${uErr.message}`
        );
      }

      try {
        const aRes = await rest(`/${TABLES.accounts}?select=id,data,updated_at&limit=100`);
        const aRows = await aRes.json();
        accountsCache = null;
        accountsRemoteAt = 0;
        for (const row of aRows || []) {
          if (row && row.id === "state" && row.data) {
            accountsCache = row.data;
            accountsRemoteAt = parseMs(row.updated_at);
          }
        }
        accountsDbOk = true;
      } catch (aErr) {
        accountsDbOk = false;
        accountsCache = null;
        console.warn(
          `[SK][db] アカウントテーブル（${TABLES.accounts}）を読み込めませんでした。アカウント/APIキーだけファイル保存で動作します: ${aErr.message}`
        );
      }

      active = true;
      console.log(`[SK][db] Supabase モードで起動しました（scripts=${remoteScriptCount}, guild=${remoteGuildCount}）。`);
      startDbRefresh();
      return true;
    } catch (err) {
      active = false;
      console.warn(`[SK][db] Supabase に接続できませんでした。ファイル保存にフォールバックします: ${err.message}`);
      console.warn("[SK][db] supabase/schema.sql を Supabase の SQL Editor で実行済みか、URL/キーを確認してください。");
      return false;
    }
  })();
  return initPromise;
}

export function getRemoteCounts() {
  return { scripts: remoteScriptCount, guild: remoteGuildCount };
}

export function cacheGetScript(id) {
  const rec = scriptsCache.get(String(id));

  return rec ? { ...rec } : null;
}

export function cacheAllScripts() {
  return [...scriptsCache.values()].map((r) => ({ ...r }));
}

export function cacheSetScript(record) {
  if (!record || !record.scriptId) return;
  const id = String(record.scriptId);
  scriptsCache.set(id, structuredClone(record));
  if (active) {
    const now = new Date();
    localWriteAt.set(`s:${id}`, now.getTime());
    scriptsRemoteAt.set(id, now.getTime());
    const row = {
      script_id: id,
      owner_discord_id: record.ownerDiscordId ? String(record.ownerDiscordId) : null,
      data: structuredClone(record),
      updated_at: now.toISOString(),
    };
    enqueue(async () => {
      await rest(`/${TABLES.scripts}`, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([row]),
      });
    }, `s:${id}`);
  }
}

export function cacheDeleteScript(id) {
  const sid = String(id);
  scriptsCache.delete(sid);
  scriptsRemoteAt.delete(sid);
  if (active) {
    localWriteAt.set(`s:${sid}`, Date.now());
    enqueue(async () => {
      await rest(`/${TABLES.scripts}?script_id=eq.${encodeURIComponent(sid)}`, {
        method: "DELETE",
        headers: { Prefer: "return=minimal" },
      });
    }, `s:${sid}`);
  }
}

export function cacheAllGuild() {
  const out = {};
  for (const [k, v] of guildCache.entries()) out[k] = structuredClone(v);
  return out;
}

export function cacheSetGuild(guildId, cfg) {
  const gid = String(guildId);
  guildCache.set(gid, structuredClone(cfg));
  if (active) {
    const now = new Date();
    localWriteAt.set(`g:${gid}`, now.getTime());
    guildRemoteAt.set(gid, now.getTime());
    const row = { guild_id: gid, data: structuredClone(cfg), updated_at: now.toISOString() };
    enqueue(async () => {
      await rest(`/${TABLES.guild}`, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([row]),
      });
    }, `g:${gid}`);
  }
}

export function luarmorDbActive() {
  return active && luarmorDbOk;
}

export function cacheGetLuarmorState() {
  return luarmorCache ? structuredClone(luarmorCache) : null;
}

export function cacheSetLuarmorState(state) {
  luarmorCache = state ? structuredClone(state) : null;
  if (luarmorDbActive()) {
    const now = new Date();
    localWriteAt.set("luarmor", now.getTime());
    luarmorRemoteAt = now.getTime();
    const row = { id: "state", data: structuredClone(state), updated_at: now.toISOString() };
    enqueue(async () => {
      await rest(`/${TABLES.luarmor}`, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([row]),
      });
    }, "luarmor");
  }
}

export function usageDbActive() {
  return active && usageDbOk;
}

export function cacheGetUsageStats() {
  return usageCache ? structuredClone(usageCache) : null;
}

export function cacheSetUsageStats(state) {
  usageCache = state ? structuredClone(state) : null;
  if (usageDbActive()) {
    const now = new Date();
    localWriteAt.set("usage", now.getTime());
    usageRemoteAt = now.getTime();
    const row = { id: "stats", data: structuredClone(state), updated_at: now.toISOString() };
    enqueue(async () => {
      await rest(`/${TABLES.usage}`, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([row]),
      });
    }, "usage");
  }
}

export function accountsDbActive() {
  return active && accountsDbOk;
}

export function cacheGetAccountsState() {
  return accountsCache ? structuredClone(accountsCache) : null;
}

export function cacheSetAccountsState(state) {
  accountsCache = state ? structuredClone(state) : null;
  if (accountsDbActive()) {
    const now = new Date();
    localWriteAt.set("accounts", now.getTime());
    accountsRemoteAt = now.getTime();
    const row = { id: "state", data: structuredClone(state), updated_at: now.toISOString() };
    enqueue(async () => {
      await rest(`/${TABLES.accounts}`, {
        method: "POST",
        headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
        body: JSON.stringify([row]),
      });
    }, "accounts");
  }
}

let refreshTimer = null;
let refreshing = false;
let refreshWarnedAt = 0;

function refreshIntervalMs() {
  const n = configGetNumber("SK_DB_REFRESH_MS", 5000);
  return Number.isFinite(n) && n > 0 ? Math.max(1000, n) : 0;
}

function startDbRefresh() {
  if (refreshTimer) return;
  const ms = refreshIntervalMs();
  if (!ms) return;
  refreshTimer = setInterval(() => {
    void refreshDb();
  }, ms);
  if (typeof refreshTimer.unref === "function") refreshTimer.unref();
}

export function stopDbRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  refreshTimer = null;
}

function refreshMayTouch(key, startedAt) {
  if (failedKeys.has(key)) return false;
  const wroteAt = localWriteAt.get(key) || 0;
  return wroteAt <= startedAt;
}

async function refreshKeyedTable({ table, idCol, cache, remoteAt, keyPrefix, startedAt }) {
  const res = await rest(`/${table}?select=${idCol},updated_at&limit=10000`);
  const rows = await res.json();
  const remote = new Map();
  for (const row of rows || []) {
    if (row && row[idCol]) remote.set(String(row[idCol]), parseMs(row.updated_at));
  }

  for (const id of [...cache.keys()]) {
    if (remote.has(id)) continue;
    if (!refreshMayTouch(`${keyPrefix}${id}`, startedAt)) continue;
    cache.delete(id);
    remoteAt.delete(id);
  }

  const changed = [];
  for (const [id, at] of remote.entries()) {
    const known = remoteAt.get(id);
    if (known !== undefined && at <= known) continue;
    if (!refreshMayTouch(`${keyPrefix}${id}`, startedAt)) continue;

    if (!cache.has(id) && (localWriteAt.get(`${keyPrefix}${id}`) || 0) > startedAt) continue;
    changed.push(id);
  }
  for (let i = 0; i < changed.length; i += 50) {
    const chunk = changed.slice(i, i + 50);
    const inList = chunk.map((id) => `"${String(id).replace(/"/g, "")}"`).join(",");
    const dRes = await rest(
      `/${table}?select=${idCol},data,updated_at&${idCol}=in.(${encodeURIComponent(inList)})&limit=1000`
    );
    const dRows = await dRes.json();
    for (const row of dRows || []) {
      if (!row || !row[idCol] || !row.data) continue;
      const id = String(row[idCol]);
      if (!refreshMayTouch(`${keyPrefix}${id}`, startedAt)) continue;
      cache.set(id, row.data);
      remoteAt.set(id, parseMs(row.updated_at));
    }
  }
  return remote.size;
}

async function refreshSingleRow({ table, rowId, key, startedAt, getRemoteAt, setRemoteAt, setCache }) {
  const res = await rest(`/${table}?select=id,data,updated_at&id=eq.${encodeURIComponent(rowId)}&limit=1`);
  const rows = await res.json();
  const row = (rows || []).find((r) => r && r.id === rowId && r.data);
  if (!row) return;
  const at = parseMs(row.updated_at);
  if (at <= getRemoteAt()) return;
  if (!refreshMayTouch(key, startedAt)) return;
  setCache(row.data);
  setRemoteAt(at);
}

export async function refreshDb() {
  if (!active || refreshing) return false;
  refreshing = true;
  const startedAt = Date.now();
  try {
    await flushDb();
    remoteScriptCount = await refreshKeyedTable({
      table: TABLES.scripts,
      idCol: "script_id",
      cache: scriptsCache,
      remoteAt: scriptsRemoteAt,
      keyPrefix: "s:",
      startedAt,
    });
    remoteGuildCount = await refreshKeyedTable({
      table: TABLES.guild,
      idCol: "guild_id",
      cache: guildCache,
      remoteAt: guildRemoteAt,
      keyPrefix: "g:",
      startedAt,
    });
    if (luarmorDbActive()) {
      await refreshSingleRow({
        table: TABLES.luarmor,
        rowId: "state",
        key: "luarmor",
        startedAt,
        getRemoteAt: () => luarmorRemoteAt,
        setRemoteAt: (v) => {
          luarmorRemoteAt = v;
        },
        setCache: (data) => {
          luarmorCache = data;
        },
      });
    }
    if (usageDbActive()) {
      await refreshSingleRow({
        table: TABLES.usage,
        rowId: "stats",
        key: "usage",
        startedAt,
        getRemoteAt: () => usageRemoteAt,
        setRemoteAt: (v) => {
          usageRemoteAt = v;
        },
        setCache: (data) => {
          usageCache = data;
        },
      });
    }
    if (accountsDbActive()) {
      await refreshSingleRow({
        table: TABLES.accounts,
        rowId: "state",
        key: "accounts",
        startedAt,
        getRemoteAt: () => accountsRemoteAt,
        setRemoteAt: (v) => {
          accountsRemoteAt = v;
        },
        setCache: (data) => {
          accountsCache = data;
        },
      });
    }
    return true;
  } catch (err) {

    if (Date.now() - refreshWarnedAt > 60_000) {
      refreshWarnedAt = Date.now();
      console.warn(`[SK][db] 定期リフレッシュに失敗しました（次回再試行）: ${err.message}`);
    }
    return false;
  } finally {
    refreshing = false;
  }
}

export async function migrateLocal({ scripts = [], guild = {}, luarmor = null } = {}) {
  if (!active) return { scripts: 0, guild: 0 };
  let nScripts = 0;
  let nGuild = 0;
  if (luarmor && luarmorDbActive() && !luarmorCache) {
    cacheSetLuarmorState(luarmor);
  }
  if (remoteScriptCount === 0) {
    for (const rec of scripts) {
      if (rec && rec.scriptId && !scriptsCache.has(String(rec.scriptId))) {
        cacheSetScript(rec);
        nScripts++;
      }
    }
  }
  if (remoteGuildCount === 0) {
    for (const [gid, cfg] of Object.entries(guild || {})) {
      if (!guildCache.has(String(gid))) {
        cacheSetGuild(gid, cfg);
        nGuild++;
      }
    }
  }
  if (nScripts || nGuild) {
    await flushDb();
    console.log(`[SK][db] ローカルデータを Supabase へ移行しました（scripts=${nScripts}, guild=${nGuild}）。`);
  }
  return { scripts: nScripts, guild: nGuild };
}
