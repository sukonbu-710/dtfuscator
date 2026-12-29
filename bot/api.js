const TIMEOUT_MS = 30_000;

export function webApiBaseUrl() {
  return String(process.env.WEB_API_BASE_URL || "").replace(/\/+$/, "");
}

export function botApiToken() {
  return String(process.env.BOT_API_TOKEN || "");
}

export function isApiConfigured() {
  return Boolean(webApiBaseUrl() && botApiToken());
}

export async function apiRequest(method, path, body, options = {}) {
  const base = webApiBaseUrl();
  if (!base) return { status: 0, body: null, error: new Error("WEB_API_BASE_URL が未設定です") };
  const timeoutMs = Number.isFinite(options.timeoutMs) && options.timeoutMs > 0 ? options.timeoutMs : TIMEOUT_MS;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`${base}${path}`, {
      method,
      headers: {
        "Content-Type": "application/json",
        "x-bot-api-token": botApiToken(),

        ...(options.brand ? { "x-sk-brand": String(options.brand) } : {}),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: controller.signal,
    });
    const text = await res.text();
    let parsed = null;
    if (text) {
      try {
        parsed = JSON.parse(text);
      } catch {
        parsed = text;
      }
    }
    return { status: res.status, body: parsed };
  } catch (err) {
    return { status: 0, body: null, error: err };
  } finally {
    clearTimeout(timer);
  }
}

export const apiGet = (path, options) => apiRequest("GET", path, undefined, options);
export const apiPost = (path, body, options) => apiRequest("POST", path, body ?? {}, options);

export async function pingBotApi() {
  const { status, body } = await apiGet("/api/bot/guild-config/__ping__");
  return { reachable: status !== 0, status, body };
}
