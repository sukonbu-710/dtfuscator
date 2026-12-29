import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));

export const CONFIG_FILE_PATH = join(here, "..", "config.local.json");

let cache = { mtimeMs: null, data: {} };

function loadConfigFile() {
  try {
    if (!existsSync(CONFIG_FILE_PATH)) {
      cache = { mtimeMs: null, data: {} };
      return cache.data;
    }
    const st = statSync(CONFIG_FILE_PATH);
    if (cache.mtimeMs !== st.mtimeMs) {
      const parsed = JSON.parse(readFileSync(CONFIG_FILE_PATH, "utf8"));
      cache = {
        mtimeMs: st.mtimeMs,
        data: parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed : {},
      };
    }
    return cache.data;
  } catch (err) {
    console.warn(`[SK] config.local.json の読み込みに失敗しました（無視して続行）: ${err.message}`);
    cache = { mtimeMs: null, data: {} };
    return cache.data;
  }
}

function isSet(v) {
  return v !== undefined && v !== null && !(typeof v === "string" && v.trim() === "");
}

export function get(key, defaultValue = "") {
  const envVal = process.env[key];
  if (isSet(envVal)) return String(envVal);
  const fileVal = loadConfigFile()[key];
  if (isSet(fileVal)) return String(fileVal);
  return defaultValue === undefined || defaultValue === null ? "" : String(defaultValue);
}

export function has(key) {
  if (isSet(process.env[key])) return true;
  return isSet(loadConfigFile()[key]);
}

export function getNumber(key, defaultValue) {
  const raw = get(key, "");
  if (raw === "") return defaultValue;
  const n = Number(raw);
  return Number.isFinite(n) ? n : defaultValue;
}

export function getBool(key, defaultValue = false) {
  const raw = get(key, "");
  if (raw === "") return defaultValue;
  const s = String(raw).trim().toLowerCase();
  if (s === "true" || s === "1" || s === "yes") return true;
  if (s === "false" || s === "0" || s === "no") return false;
  return defaultValue;
}
