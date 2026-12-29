import { get as configGet } from "./config.js";

const DEFAULT_BASE = "https://users.roblox.com";
const TIMEOUT_MS = 3000;
const CACHE_TTL_MS = 10 * 60 * 1000;

const cache = new Map();

function apiBase() {
  return String(configGet("ROBLOX_USERS_API_BASE", DEFAULT_BASE) || DEFAULT_BASE).replace(/\/+$/, "");
}

export async function verifyRobloxUser(uid, uname) {
  const id = String(uid || "").trim();
  const presented = String(uname || "").trim();
  if (!/^\d+$/.test(id) || !presented) return { status: "mismatch" };

  const hit = cache.get(id);
  if (hit && hit.exp > Date.now()) {
    return hit.name.toLowerCase() === presented.toLowerCase()
      ? { status: "verified", name: hit.name }
      : { status: "mismatch" };
  }

  let res;
  try {
    res = await fetch(`${apiBase()}/v1/users/${encodeURIComponent(id)}`, {
      headers: { Accept: "application/json" },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { status: "unavailable" };
  }
  if (res.status === 404) return { status: "mismatch" };
  if (!res.ok) return { status: "unavailable" };

  let body;
  try {
    body = await res.json();
  } catch {
    return { status: "unavailable" };
  }
  const name = body && typeof body.name === "string" ? body.name : "";
  if (!name) return { status: "unavailable" };

  cache.set(id, { name, exp: Date.now() + CACHE_TTL_MS });
  return name.toLowerCase() === presented.toLowerCase()
    ? { status: "verified", name }
    : { status: "mismatch" };
}

export function clearRobloxUserCache() {
  cache.clear();
}
