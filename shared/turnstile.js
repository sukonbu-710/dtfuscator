export const TURNSTILE_VERIFY_URL =
  "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export async function verifyTurnstileToken(
  token,
  { secret, remoteIp = null, expectedAction = null, verifyUrl = TURNSTILE_VERIFY_URL, fetchImpl = fetch, timeoutMs = 5000 } = {}
) {
  const value = String(token || "").trim();
  if (!value) return { ok: false, code: "TURNSTILE_REQUIRED" };
  if (!secret) return { ok: false, code: "TURNSTILE_FAILED" };
  const body = new URLSearchParams({ secret, response: value });
  if (remoteIp) body.set("remoteip", String(remoteIp));
  let data;
  try {
    const res = await fetchImpl(verifyUrl, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body,
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) return { ok: false, code: "TURNSTILE_FAILED" };
    data = await res.json();
  } catch {
    return { ok: false, code: "TURNSTILE_FAILED" };
  }
  if (!data || data.success !== true) return { ok: false, code: "TURNSTILE_FAILED" };

  if (expectedAction && data.action !== expectedAction) {
    return { ok: false, code: "TURNSTILE_FAILED" };
  }
  return { ok: true, code: "OK" };
}
