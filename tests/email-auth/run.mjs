import { spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dataRoot = mkdtempSync(join(tmpdir(), "sk-email-auth-"));
const accountsPath = join(dataRoot, "accounts.json");
const capturePath = join(dataRoot, "mail-capture.jsonl");

process.env.SK_ACCOUNTS_PATH = accountsPath;
process.env.EMAIL_PROVIDER = "capture";
process.env.SK_MAIL_CAPTURE_PATH = capturePath;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const accounts = await import("../../shared/accounts.js");
const mailer = await import("../../shared/mailer.js");

const reg = await accounts.registerEmailAccount({ email: "unit@example.com", password: "unit-password-1" });
check("register ok", reg.ok);
check("new account blocked until verified", reg.account.emailVerification.blocked === true);
const issued1 = accounts.createEmailToken(reg.account.accountId, "verify");
const issued2 = accounts.createEmailToken(reg.account.accountId, "verify");
check("token issued", issued1.ok && issued2.ok && issued1.token !== issued2.token);
const rawFile = readFileSync(accountsPath, "utf8");
check("raw token not stored (hash only)", !rawFile.includes(issued2.token));
check("superseded token rejected", accounts.peekEmailToken(issued1.token, "verify").ok === false);
check("latest token valid", accounts.peekEmailToken(issued2.token, "verify").ok === true);
check("peek does not consume", accounts.peekEmailToken(issued2.token, "verify").ok === true);
const consumed = accounts.consumeVerificationToken(issued2.token);
check("verify consume ok + verified", consumed.ok && consumed.account.emailVerified === true);
check("token single-use", accounts.consumeVerificationToken(issued2.token).code === "ALREADY_USED");
check("wrong purpose rejected", accounts.peekEmailToken(issued2.token, "reset").ok === false);

const reg2 = await accounts.registerEmailAccount({ email: "expire@example.com", password: "expire-password-1" });
const exp = accounts.createEmailToken(reg2.account.accountId, "reset");
{
  const state = JSON.parse(readFileSync(accountsPath, "utf8"));
  for (const rec of Object.values(state.emailTokens)) {
    if (rec.accountId === reg2.account.accountId) rec.expiresAt = new Date(Date.now() - 1000).toISOString();
  }
  writeFileSync(accountsPath, JSON.stringify(state));
}
check("expired token rejected", accounts.peekEmailToken(exp.token, "reset").code === "EXPIRED_TOKEN");
check("expired reset rejected", (await accounts.resetPasswordWithToken(exp.token, "new-password-123")).code === "EXPIRED_TOKEN");

const rst = accounts.createEmailToken(reg2.account.accountId, "reset");
check("weak password does not consume", (await accounts.resetPasswordWithToken(rst.token, "short")).code === "WEAK_PASSWORD"
  && accounts.peekEmailToken(rst.token, "reset").ok === true);
const resetDone = await accounts.resetPasswordWithToken(rst.token, "brand-new-password-1");
check("reset ok + auto-verified", resetDone.ok && resetDone.account.emailVerified === true);
check("reset token single-use", (await accounts.resetPasswordWithToken(rst.token, "another-password-1")).code === "ALREADY_USED");
check("passwordChangedAt recorded", Boolean(accounts.accountPasswordChangedAt(reg2.account.accountId)));
check("old password no longer works", (await accounts.loginEmailAccount({ email: "expire@example.com", password: "expire-password-1" })).ok === false);
check("new password works", (await accounts.loginEmailAccount({ email: "expire@example.com", password: "brand-new-password-1" })).ok === true);

const oauth = accounts.upsertOAuthAccount({ provider: "discord", providerId: "123456789", username: "OAuthUser", email: "oauth@example.com", emailVerified: false });
check("oauth-only not gated", oauth.account.emailVerification.required === false);
check("oauth-only reset not eligible", accounts.createEmailToken(oauth.account.accountId, "reset").code === "NOT_ELIGIBLE");

const legacy = await accounts.registerEmailAccount({ email: "legacy@example.com", password: "legacy-password-1" });
{
  const state = JSON.parse(readFileSync(accountsPath, "utf8"));
  delete state.users[legacy.account.accountId].emailVerifyState;
  writeFileSync(accountsPath, JSON.stringify(state));
}
check("legacy detected", accounts.findAccountByEmail("legacy@example.com").emailVerification.legacy === true);
const migration = accounts.ensureLegacyEmailGrace(legacy.account.accountId);
check("legacy migration sets grace", migration.migrated === true
  && migration.account.emailVerification.inGrace === true
  && migration.account.emailVerification.blocked === false);
check("legacy migration only once", accounts.ensureLegacyEmailGrace(legacy.account.accountId).migrated === false);

check("mail send allowed first", accounts.canSendEmailMail(legacy.account.accountId, "verify").ok === true);
accounts.recordEmailMailAttempt(legacy.account.accountId, "verify");
const cd = accounts.canSendEmailMail(legacy.account.accountId, "verify");
check("cooldown blocks resend", cd.ok === false && cd.code === "COOLDOWN" && cd.retryAfterSec > 0);

{
  process.env.EMAIL_PROVIDER = "kankan";
  process.env.KANKAN_FROM = "dtfuscator-test@kankan.email";
  process.env.KANKAN_MAIL_KEY = "kk_test_key";
  let seen = null;
  const okFetch = async (url, opts) => {
    seen = { url, body: JSON.parse(opts.body) };
    return { ok: true, status: 200, json: async () => ({ delivered: true, message_id: "<m1@kankan.email>" }) };
  };
  const r = await mailer.sendMail({ to: "a@example.com", subject: "s", text: "hello https://obfuscator.jp/auth/email/verify#token=x" }, { fetchImpl: okFetch });
  check("kankan send ok", r.ok === true && r.from === "dtfuscator-test@kankan.email");
  check("kankan payload text-only (no html tracking rewrite)", seen.body.text.includes("#token=") && !("html" in seen.body));
  const failFetch = async () => ({ ok: false, status: 500, json: async () => ({ error: "x" }) });
  const rf = await mailer.sendMail({ to: "a@example.com", subject: "s", text: "t" }, { fetchImpl: failFetch });
  check("kankan failure is honest ok:false", rf.ok === false);
}
{
  process.env.EMAIL_PROVIDER = "resend";
  process.env.RESEND_API_KEY = "re_test";
  process.env.EMAIL_FROM = "no-reply@obfuscator.jp";
  let seen = null;
  const r = await mailer.sendMail({ to: "a@example.com", subject: "s", text: "t" }, {
    fetchImpl: async (url, opts) => { seen = { url, headers: opts.headers, body: JSON.parse(opts.body) }; return { ok: true, status: 200, json: async () => ({ id: "1" }) }; },
  });
  check("resend send ok + auth header", r.ok === true && seen.headers.Authorization === "Bearer re_test" && seen.body.from.includes("no-reply@obfuscator.jp"));
}
{
  process.env.EMAIL_PROVIDER = "brevo";
  process.env.BREVO_API_KEY = "xkeysib-test";
  let seen = null;
  const r = await mailer.sendMail({ to: "a@example.com", subject: "s", text: "t" }, {
    fetchImpl: async (url, opts) => { seen = { headers: opts.headers, body: JSON.parse(opts.body) }; return { ok: true, status: 201, json: async () => ({ messageId: "1" }) }; },
  });
  check("brevo send ok + api-key header", r.ok === true && seen.headers["api-key"] === "xkeysib-test" && seen.body.textContent === "t");
}
{
  process.env.EMAIL_PROVIDER = "none";
  const r = await mailer.sendMail({ to: "a@example.com", subject: "s", text: "t" });
  check("provider none fails honestly", r.ok === false && r.code === "MAIL_NOT_CONFIGURED");
  process.env.EMAIL_PROVIDER = "capture";
}

function startServer(port, extraEnv) {
  const env = {
    ...process.env,
    PORT: String(port),
    SK_DATA_DIR: join(dataRoot, `scripts-${port}`),
    SK_ACCOUNTS_PATH: accountsPath,
    BASE_URL: `http://127.0.0.1:${port}`,
    DISPLAY_BASE_URL: `http://127.0.0.1:${port}`,
    SESSION_SECRET: "test-session-secret-0123456789abcdef0123456789",
    SK_KEY_SECRET: "test-key-secret-0123456789abcdef0123456789abcd",
    BOT_API_TOKEN: "test-bot-token-0123456789abcdef",
    EMAIL_PROVIDER: "capture",

    SUPABASE_URL: "http://127.0.0.1:9",
    SUPABASE_KEY: "sb_secret_test_dummy",
    SK_MAIL_CAPTURE_PATH: capturePath,
    ...extraEnv,
  };
  delete env.KANKAN_FROM; delete env.KANKAN_MAIL_KEY;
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
function capturedMails() {
  if (!existsSync(capturePath)) return [];
  return readFileSync(capturePath, "utf8").trim().split("\n").filter(Boolean).map((l) => JSON.parse(l));
}
function tokenFromMail(mail) {
  const m = mail.text.match(/#token=([A-Za-z0-9_-]+)/);
  return m ? m[1] : null;
}
async function call(port, path, { method = "POST", body, cookie } = {}) {
  const r = await fetch(`http://127.0.0.1:${port}${path}`, {
    method,
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const json = await r.json().catch(() => ({}));
  const setCookie = r.headers.get("set-cookie") || "";
  return { status: r.status, json, cookie: setCookie.split(";")[0] || cookie };
}

const PORT = 3431;
const { server, log } = startServer(PORT, {});
try {
  const status = await waitUp(PORT);
  check("server up", Boolean(status), log().slice(-300));
  check("status exposes mail provider", status?.emailMail?.provider === "capture");

  const before = capturedMails().length;
  const regRes = await call(PORT, "/auth/email/register", { body: { email: "e2e@example.com", password: "e2e-password-123", lang: "ja" } });
  check("register 200 + sent:true", regRes.status === 200 && regRes.json.emailVerification?.sent === true, JSON.stringify(regRes.json).slice(0, 200));
  check("register required+blocked", regRes.json.emailVerification?.required === true && regRes.json.emailVerification?.blocked === true);
  const mails = capturedMails().slice(before);
  check("verification mail captured", mails.length === 1 && mails[0].to === "e2e@example.com" && mails[0].subject.includes("確認"));
  const verifyToken = tokenFromMail(mails[0]);
  check("verify link has fragment token", Boolean(verifyToken) && mails[0].text.includes("/auth/email/verify#token="));
  const cookie = regRes.cookie;

  const gate = await call(PORT, "/api/account/api-keys", { body: { name: "x" }, cookie });
  check("unverified api-key creation gated 403", gate.status === 403 && gate.json.code === "EMAIL_VERIFICATION_REQUIRED");
  const gate2 = await call(PORT, "/api/scripts", { body: { code: "print(1)" }, cookie });
  check("unverified script creation gated 403", gate2.status === 403 && gate2.json.code === "EMAIL_VERIFICATION_REQUIRED");

  const resend = await call(PORT, "/auth/email/verify/resend", { body: { lang: "en" }, cookie });
  check("resend cooldown 429", resend.status === 429 && resend.json.code === "COOLDOWN");

  const landing = await fetch(`http://127.0.0.1:${PORT}/auth/email/verify`);
  check("verify landing serves SPA", landing.status === 200 && (await landing.text()).includes("emailVerifyBanner"));

  const badVerify = await call(PORT, "/auth/email/verify", { body: { token: "invalid-token-0123456789abcdef" } });
  check("invalid verify token 400", badVerify.status === 400 && badVerify.json.code === "INVALID_TOKEN");
  const verify = await call(PORT, "/auth/email/verify", { body: { token: verifyToken } });
  check("verify ok", verify.status === 200 && verify.json.emailVerification?.required === false);
  const reuse = await call(PORT, "/auth/email/verify", { body: { token: verifyToken } });
  check("verify token reuse 400", reuse.status === 400 && reuse.json.code === "ALREADY_USED");
  const keyAfter = await call(PORT, "/api/account/api-keys", { body: { name: "after" }, cookie });
  check("api-key creation unlocked after verify", keyAfter.status === 200 && Boolean(keyAfter.json.apiKey));

  const mailsBeforeForgot = capturedMails().length;
  const forgotReal = await call(PORT, "/auth/email/password/forgot", { body: { email: "e2e@example.com", lang: "en" } });
  const forgotGhost = await call(PORT, "/auth/email/password/forgot", { body: { email: "nobody-here@example.com", lang: "en" } });
  check("forgot response identical for existing/missing", forgotReal.status === forgotGhost.status
    && JSON.stringify(forgotReal.json) === JSON.stringify(forgotGhost.json));
  await sleep(500);
  const resetMails = capturedMails().slice(mailsBeforeForgot);
  check("reset mail only for real account", resetMails.length === 1 && resetMails[0].to === "e2e@example.com");
  const resetToken = tokenFromMail(resetMails[0]);

  const weakReset = await call(PORT, "/auth/email/password/reset", { body: { token: resetToken, password: "short" } });
  check("weak reset password 400", weakReset.status === 400 && weakReset.json.code === "WEAK_PASSWORD");
  const reset = await call(PORT, "/auth/email/password/reset", { body: { token: resetToken, password: "e2e-new-password-456" } });
  check("reset ok", reset.status === 200);
  await sleep(5500);
  const meAfter = await call(PORT, "/api/me", { method: "GET", cookie });
  check("old session invalidated after reset", meAfter.status === 401);
  const oldLogin = await call(PORT, "/auth/email/login", { body: { email: "e2e@example.com", password: "e2e-password-123" } });
  check("old password login rejected", oldLogin.status === 401);
  const newLogin = await call(PORT, "/auth/email/login", { body: { email: "e2e@example.com", password: "e2e-new-password-456" } });
  check("new password login ok", newLogin.status === 200);

  let lastForgot = null;
  for (let i = 0; i < 5; i++) {
    lastForgot = await call(PORT, "/auth/email/password/forgot", { body: { email: "e2e@example.com" } });
  }
  check("forgot rate limit 429", lastForgot.status === 429);

  const legacyLogin = await call(PORT, "/auth/email/login", { body: { email: "legacy@example.com", password: "legacy-password-1" } });
  check("legacy login ok in grace", legacyLogin.status === 200 && legacyLogin.json.emailVerification?.inGrace === true);
  const legacyKey = await call(PORT, "/api/account/api-keys", { body: { name: "legacy" }, cookie: legacyLogin.cookie });
  check("legacy privileged allowed in grace", legacyKey.status === 200);
} finally {
  server.kill();
}

const PORT2 = 3432;
const second = startServer(PORT2, { EMAIL_PROVIDER: "none", EMAIL_MAIL_COOLDOWN_SEC: "0" });
try {
  const status = await waitUp(PORT2);
  check("second server up", Boolean(status), second.log().slice(-300));
  const r = await call(PORT2, "/auth/email/register", { body: { email: "fail@example.com", password: "fail-password-123" } });
  check("send failure reported as sent:false", r.status === 200 && r.json.emailVerification?.sent === false);
  const resend = await call(PORT2, "/auth/email/verify/resend", { body: {}, cookie: r.cookie });
  check("resend failure 502 honest", resend.status === 502 && resend.json.code === "MAIL_SEND_FAILED");
} finally {
  second.server.kill();
}

console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASS");
process.exit(failures ? 1 : 0);
