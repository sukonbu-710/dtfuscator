import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { get } from "./config.js";

const here = dirname(fileURLToPath(import.meta.url));

function dotEnvValue(key) {
  try {
    const p = join(here, "..", ".env");
    if (!existsSync(p)) return "";
    for (const line of readFileSync(p, "utf8").split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/i);
      if (m && m[1].toUpperCase() === key) return m[2].replace(/^["']|["']$/g, "").trim();
    }
  } catch {

  }
  return "";
}

function bakedDefaultMode() {
  try {
    const p = join(here, "service-mode.default");
    if (!existsSync(p)) return "";
    return readFileSync(p, "utf8").trim().toLowerCase();
  } catch {

  }
  return "";
}

function resolveServiceMode() {
  const envVal = String(process.env.SERVICE_MODE || "").trim();
  if (envVal) return envVal.toLowerCase();
  const fileVal = dotEnvValue("SERVICE_MODE");
  if (fileVal) return fileVal.toLowerCase();
  const cfgVal = get("SERVICE_MODE", "").trim();
  if (cfgVal) return cfgVal.toLowerCase();
  const baked = bakedDefaultMode();
  if (baked) return baked;
  return "dt";
}

const resolvedMode = resolveServiceMode();
export const SERVICE_MODE = resolvedMode === "luarmor" ? "luarmor" : resolvedMode === "both" ? "both" : "dt";
export const IS_BOTH_MODE = SERVICE_MODE === "both";
export const IS_LUARMOR_MODE = SERVICE_MODE === "luarmor";
export const IS_DT_MODE = SERVICE_MODE === "dt";

export function normalizeBrand(v) {
  return String(v || "").trim().toLowerCase() === "luarmor" ? "luarmor" : "dt";
}

export function brandForHost(host) {
  if (IS_LUARMOR_MODE) return "luarmor";
  if (!IS_BOTH_MODE) return "dt";
  const h = String(host || "").trim().toLowerCase().split(":")[0];
  const extra = get("LUARMOR_HOSTS", "").split(",").map((x) => x.trim().toLowerCase()).filter(Boolean);
  if (extra.includes(h)) return "luarmor";
  return h === "luarmor.fun" || h.endsWith(".luarmor.fun") ? "luarmor" : "dt";
}

export function productNameFor(brand) {
  return normalizeBrand(brand) === "luarmor" ? "Luarmor" : "DT // FUSCATOR";
}
export function notFoundTextFor(brand) {
  return normalizeBrand(brand) === "luarmor" ? "-- Luarmor: not found" : "-- DT // FUSCATOR: not found";
}
export function hwidRequiredTextFor(brand) {
  return normalizeBrand(brand) === "luarmor" ? "-- Luarmor: hwid required" : "-- DT // FUSCATOR: hwid required";
}
export function bootstrapLogTagFor(brand) {
  return normalizeBrand(brand) === "luarmor" ? "[Luarmor] " : "[SK] ";
}

export const PRODUCT_NAME = IS_LUARMOR_MODE ? "Luarmor" : "DT // FUSCATOR";

export const NOT_FOUND_TEXT = IS_LUARMOR_MODE ? "-- Luarmor: not found" : "-- DT // FUSCATOR: not found";
export const HWID_REQUIRED_TEXT = IS_LUARMOR_MODE ? "-- Luarmor: hwid required" : "-- DT // FUSCATOR: hwid required";

function resolveDisplayBaseUrl() {
  if (IS_LUARMOR_MODE) return "";
  const v = get("DISPLAY_BASE_URL", "").trim().replace(/\/+$/, "");
  return v || "https://obfuscator.jp";
}
export const DISPLAY_BASE_URL = resolveDisplayBaseUrl();

export const DISPLAY_HOST = DISPLAY_BASE_URL.replace(/^https?:\/\//, "");

export const SNIPPET_HEADER = IS_LUARMOR_MODE ? "-- Protected by [luarmor.fun]" : `-- Protected by DT // FUSCATOR [${DISPLAY_HOST}]`;

export function snippetHeaderFor(brand) {
  return normalizeBrand(brand) === "luarmor"
    ? "-- Protected by [luarmor.fun]"
    : `-- Protected by DT // FUSCATOR [${DISPLAY_HOST || "obfuscator.jp"}]`;
}

export const BOOTSTRAP_LOG_TAG = IS_LUARMOR_MODE ? "[Luarmor] " : "[SK] ";
