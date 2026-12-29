import { spawn } from "node:child_process";
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dataRoot = mkdtempSync(join(tmpdir(), "sk-turnstile-"));
const accountsPath = join(dataRoot, "accounts.json");
process.env.SK_ACCOUNTS_PATH = accountsPath;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const policy = await import("../../shared/emailPolicy.js");
const turnstile = await import("../../shared/turnstile.js");
const accounts = await import("../../shared/accounts.js");

for (const email of [
  "user@gmail.com", "user@outlook.com", "user@proton.me", "user@icloud.com",
  "abc123@privaterelay.appleid.com", "abc123@private.icloud.com",
  "quiet-fox@duck.com", "wy3hd8@mozmail.com", "shopping@myname.mozmail.com",
  "oldmask@relay.firefox.com",
]) {
  check(`allowed: ${email}`, policy.isDisposableEmail(email) === false);
}
for (const email of [
  "x@mailinator.com", "x@sub.mailinator.com", "x@guerrillamail.com",
  "x@sharklasers.com", "x@10minutemail.com", "x@temp-mail.org",
  "x@tempmail.com", "x@yopmail.com", "x@throwawaymail.com",
  "x@getnada.com", "x@maildrop.cc", "x@trashmail.com", "x@spamgourmet.com",
  "x@fakeinbox.com", "x@dispostable.com", "x@simplelogin.com",
  "x@addy.io", "x@33mail.com", "x@anonaddy.me", "x@passmail.net",
  "x@my-tempmail-service.example.org",
]) {
  check(`blocked: ${email}`, policy.isDisposableEmail(email) === true);
}
check("duck.com lookalike is not alias", policy.isPrivacyAliasEmail("x@duck.com.evil.example") === false);
check("mozmail subdomain is alias", policy.isPrivacyAliasEmail("x@me.mozmail.com") === true);

{
  const okFetch = async () => ({ ok: true, json: async () => ({ success: true, action: "register" }) });
  const r1 = await turnstile.verifyTurnstileToken("tok", { secret: "s", expectedAction: "register", fetchImpl: okFetch });
  check("turnstile success", r1.ok === true);
  const r2 = await turnstile.verifyTurnstileToken("tok", { secret: "s", expectedAction: "oauth", fetchImpl: okFetch });
  check("turnstile action mismatch rejected", r2.ok === false && r2.code === "TURNSTILE_FAILED");
  const failFetch = async () => ({ ok: true, json: async () => ({ success: false }) });
  const r3 = await turnstile.verifyTurnstileToken("tok", { secret: "s", fetchImpl: failFetch });
  check("turnstile failure rejected", r3.ok === false);
  const r4 = await turnstile.verifyTurnstileToken("", { secret: "s", fetchImpl: okFetch });
  check("turnstile missing token", r4.ok === false && r4.code === "TURNSTILE_REQUIRED");
  const downFetch = async () => { throw new Error("down"); };
  const r5 = await turnstile.verifyTurnstileToken("tok", { secret: "s", fetchImpl: downFetch });
  check("turnstile verify unreachable fails closed", r5.ok === false);
}

{
  const bad = await accounts.registerEmailAccount({ email: "x@mailinator.com", password: "password-12345" });
  check("email register disposable rejected", bad.ok === false && bad.code === "DISPOSABLE_EMAIL");
  const duck = await accounts.registerEmailAccount({ email: "quiet-fox@duck.com", password: "password-12345" });
  check("email register duck.com alias ok", duck.ok === true);
  const moz = await accounts.registerEmailAccount({ email: "shop@myname.mozmail.com", password: "password-12345" });
  check("email register mozmail subdomain ok", moz.ok === true);
  const apple = await accounts.registerEmailAccount({ email: "abc@privaterelay.appleid.com", password: "password-12345" });
  check("email register apple relay ok", apple.ok === true);

  const oauthBad = accounts.upsertOAuthAccount({
    provider: "discord", providerId: "900000000000000001", username: "Bad",
    email: "x@tempmail.com", emailVerified: true,
  });
  check("oauth new account disposable rejected", oauthBad.ok === false && oauthBad.code === "DISPOSABLE_EMAIL");
  const oauthOk = accounts.upsertOAuthAccount({
    provider: "discord", providerId: "900000000000000002", username: "Ok",
    email: "person@gmail.com", emailVerified: true,
  });
  check("oauth new account ok", oauthOk.ok === true && oauthOk.created === true);

  const relogin = accounts.upsertOAuthAccount({
    provider: "discord", providerId: "900000000000000002", username: "Ok",
    email: "x@tempmail.com", emailVerified: true,
  });
  check("oauth existing login not locked out", relogin.ok === true);
  check("oauth existing email unchanged", accounts.findAccountByEmail("person@gmail.com")?.accountId === oauthOk.account.accountId);
  check("hasOAuthIdentity", accounts.hasOAuthIdentity("discord", "900000000000000002") === true
    && accounts.hasOAuthIdentity("discord", "900000000000000099") === false);
}

const SESSION_SECRET = "turnstile-test-session-secret-0123456789";
function startServer(port, extraEnv) {
  const env = {
    ...process.env,
    PORT: String(port),
    SK_DATA_DIR: join(dataRoot, `scripts-${port}`),
    SK_ACCOUNTS_PATH: join(dataRoot, `accounts-${port}.json`),
    BASE_URL: `http://127.0.0.1:${port}`,
    DISPLAY_BASE_URL: `http://127.0.0.1:${port}`,
    SESSION_SECRET,
    SK_KEY_SECRET: "turnstile-test-key-secret-0123456789",
    EMAIL_PROVIDER: "capture",
    SK_MAIL_CAPTURE_PATH: join(dataRoot, `mail-${port}.jsonl`),
    SUPABASE_URL: "http://127.0.0.1:9",
    SUPABASE_KEY: "sb_secret_test_dummy",
    ...extraEnv,
  };
  delete env.TURNSTILE_SITE_KEY;
  delete env.TURNSTILE_SECRET_KEY;
  delete env.TURNSTILE_SITEVERIFY_URL;
  Object.assign(env, extraEnv);
  const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  return { server, log: () => log };
}
async function waitUp(port) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/status`); if (r.ok) return await r.json(); } catch {}
    await sleep(250);
  }
  return null;
}
async function call(port, path, { method = "POST", body, cookie } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  const setCookie = r.headers.get("set-cookie") || "";
  return { status: r.status, json, setCookie };
}

const mock = createServer((req, res) => {
  let raw = "";
  req.on("data", (d) => (raw += d));
  req.on("end", () => {
    const params = new URLSearchParams(raw);
    const token = params.get("response") || "";
    const action = token === "good-register" ? "register" : token === "good-oauth" ? "oauth" : null;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify(action ? { success: true, action } : { success: false }));
  });
});
await new Promise((r) => mock.listen(3443, "127.0.0.1", r));

const PORT = 3441;
const { server, log } = startServer(PORT, {
  TURNSTILE_SITE_KEY: "test-site-key",
  TURNSTILE_SECRET_KEY: "test-secret-key",
  TURNSTILE_SITEVERIFY_URL: "http://127.0.0.1:3443/siteverify",
});
try {
  const status = await waitUp(PORT);
  check("server up (turnstile configured)", Boolean(status), log().slice(-300));
  check("status turnstile configured + siteKey", status?.turnstile?.configured === true && status?.turnstile?.siteKey === "test-site-key");
  check("status does not leak secret", !JSON.stringify(status).includes("test-secret-key"));

  const noToken = await call(PORT, "/auth/email/register", { body: { email: "a@gmail.com", password: "password-12345" } });
  check("register without turnstile token 400", noToken.status === 400 && noToken.json.code === "TURNSTILE_REQUIRED");
  const badToken = await call(PORT, "/auth/email/register", { body: { email: "a@gmail.com", password: "password-12345", turnstileToken: "bad" } });
  check("register bad turnstile token 400", badToken.status === 400 && badToken.json.code === "TURNSTILE_FAILED");
  const wrongAction = await call(PORT, "/auth/email/register", { body: { email: "a@gmail.com", password: "password-12345", turnstileToken: "good-oauth" } });
  check("register oauth-action token rejected", wrongAction.status === 400 && wrongAction.json.code === "TURNSTILE_FAILED");
  const disposable = await call(PORT, "/auth/email/register", { body: { email: "x@mailinator.com", password: "password-12345", turnstileToken: "good-register" } });
  check("register disposable 400", disposable.status === 400 && disposable.json.code === "DISPOSABLE_EMAIL");
  const alias = await call(PORT, "/auth/email/register", { body: { email: "fox@duck.com", password: "password-12345", turnstileToken: "good-register" } });
  check("register duck alias + turnstile 200", alias.status === 200 && alias.json.ok === true, JSON.stringify(alias.json).slice(0, 200));

  const pendingCookie = (profile) => {
    const payload = Buffer.from(JSON.stringify({ ...profile, exp: Date.now() + 600000 }), "utf8").toString("base64url");
    const sig = createHmac("sha256", SESSION_SECRET).update(payload).digest("hex");
    return `sk_oauth_pending=${encodeURIComponent(`${payload}.${sig}`)}`;
  };
  const profile = {
    provider: "discord", providerId: "900000000000000777", username: "PendingUser",
    avatar: null, email: "pending@gmail.com", emailVerified: true, linkToAccountId: null,
  };
  const noPending = await call(PORT, "/auth/turnstile/complete", { body: { turnstileToken: "good-oauth" } });
  check("oauth complete without pending 400", noPending.status === 400 && noPending.json.code === "OAUTH_PENDING_EXPIRED");
  const pendingNoToken = await call(PORT, "/auth/turnstile/complete", { body: {}, cookie: pendingCookie(profile) });
  check("oauth complete without token 400", pendingNoToken.status === 400 && pendingNoToken.json.code === "TURNSTILE_REQUIRED");
  check("oauth pending reissued after failure", pendingNoToken.setCookie.includes("sk_oauth_pending="));
  const pendingOk = await call(PORT, "/auth/turnstile/complete", {
    body: { turnstileToken: "good-oauth" },
    cookie: pendingNoToken.setCookie.split(";")[0],
  });
  check("oauth complete with token 200 + session", pendingOk.status === 200 && pendingOk.json.ok === true
    && pendingOk.setCookie.includes("sk_session="), JSON.stringify(pendingOk.json).slice(0, 200));
  const disposableProfile = { ...profile, providerId: "900000000000000778", email: "x@yopmail.com" };
  const pendingDisposable = await call(PORT, "/auth/turnstile/complete", {
    body: { turnstileToken: "good-oauth" }, cookie: pendingCookie(disposableProfile),
  });
  check("oauth complete disposable email 400", pendingDisposable.status === 400 && pendingDisposable.json.code === "DISPOSABLE_EMAIL");
} finally {
  server.kill();
}

const PORT2 = 3442;
const second = startServer(PORT2, {});
try {
  const status = await waitUp(PORT2);
  check("server up (turnstile unconfigured)", Boolean(status), second.log().slice(-300));
  check("status turnstile not configured", status?.turnstile?.configured === false && status?.turnstile?.siteKey === null);
  const reg = await call(PORT2, "/auth/email/register", { body: { email: "plain@gmail.com", password: "password-12345" } });
  check("register without turnstile ok when unconfigured", reg.status === 200 && reg.json.ok === true);
  const disposable = await call(PORT2, "/auth/email/register", { body: { email: "x@guerrillamail.com", password: "password-12345" } });
  check("disposable still rejected when unconfigured", disposable.status === 400 && disposable.json.code === "DISPOSABLE_EMAIL");
} finally {
  second.server.kill();
  mock.close();
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASS");
process.exit(failures ? 1 : 0);
