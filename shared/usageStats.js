import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { cacheGetUsageStats, cacheSetUsageStats, dbActive, usageDbActive } from "./db.js";

const here = dirname(fileURLToPath(import.meta.url));

export const USAGE_STATS_PATH = process.env.SK_USAGE_STATS_PATH
  ? process.env.SK_USAGE_STATS_PATH
  : process.env.SK_DATA_DIR
    ? join(dirname(process.env.SK_DATA_DIR), "usage-stats.json")
    : join(here, "..", "data", "usage-stats.json");

const RETAIN_DAYS = 62;

export function jstDateKey(date = new Date()) {

  return new Date(date.getTime() + 9 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

function emptyDay() {
  return { total: 0, guest: 0, user: 0, oneoff: 0, loader: 0 };
}

function normalizeDay(d) {
  const day = emptyDay();
  if (d && typeof d === "object") {
    for (const k of Object.keys(day)) {
      const n = Number(d[k]);
      day[k] = Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }
  }
  return day;
}

function normalizeState(s) {
  const days = {};
  if (s && typeof s === "object" && s.days && typeof s.days === "object" && !Array.isArray(s.days)) {
    for (const [key, value] of Object.entries(s.days)) {
      if (/^\d{4}-\d{2}-\d{2}$/.test(key)) days[key] = normalizeDay(value);
    }
  }

  const dayKeys = Object.keys(days).sort();
  const sumDays = dayKeys.reduce((acc, k) => acc + (days[k].total || 0), 0);
  let totalAll = s && Number.isFinite(Number(s.totalAll)) ? Math.floor(Number(s.totalAll)) : sumDays;
  if (totalAll < sumDays) totalAll = sumDays;
  let startedAt = null;
  if (s && typeof s.startedAt === "string" && /^\d{4}-\d{2}-\d{2}$/.test(s.startedAt)) {
    startedAt = s.startedAt;
  } else if (dayKeys.length > 0) {
    startedAt = dayKeys[0];
  }
  return { startedAt, totalAll, days };
}

function readFromFile() {
  try {
    if (!existsSync(USAGE_STATS_PATH)) return { startedAt: null, totalAll: 0, days: {} };
    return normalizeState(JSON.parse(readFileSync(USAGE_STATS_PATH, "utf8")));
  } catch {
    return { startedAt: null, totalAll: 0, days: {} };
  }
}

function readState() {

  if (dbActive() && usageDbActive()) {
    const cached = cacheGetUsageStats();
    if (cached) return normalizeState(cached);
  }
  return readFromFile();
}

function writeState(state) {
  const normalized = normalizeState(state);

  const keys = Object.keys(normalized.days).sort();
  while (keys.length > RETAIN_DAYS) {
    delete normalized.days[keys.shift()];
  }
  const dir = dirname(USAGE_STATS_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(USAGE_STATS_PATH, JSON.stringify(normalized, null, 2), "utf8");
  if (dbActive() && usageDbActive()) cacheSetUsageStats(normalized);
  return normalized;
}

export function recordObfuscation(entry = {}) {
  try {
    const actor = entry.actor === "guest" ? "guest" : "user";
    const kind = entry.kind === "loader" ? "loader" : "oneoff";
    const state = readState();
    const key = jstDateKey();
    if (!state.startedAt) state.startedAt = key;
    const day = state.days[key] || emptyDay();
    day.total += 1;
    day[actor] += 1;
    day[kind] += 1;
    state.days[key] = day;
    state.totalAll += 1;
    writeState(state);
  } catch (err) {
    console.warn(`[SK][usage] 利用回数の記録に失敗しました: ${err && err.message ? err.message : err}`);
  }
}

export function getTodayUsage() {
  const key = jstDateKey();
  const state = readState();
  const day = normalizeDay(state.days[key]);
  return { date: key, ...day, totalAll: state.totalAll, startedAt: state.startedAt };
}

export function getAllUsage() {
  return readState();
}
