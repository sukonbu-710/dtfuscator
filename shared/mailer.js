import { appendFileSync, chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { get as configGet, getNumber } from "./config.js";

const here = dirname(fileURLToPath(import.meta.url));

export const EMAIL_SENDER_PATH =
  process.env.SK_EMAIL_SENDER_PATH || join(here, "..", "data", "email-sender.json");

export function mailProvider() {
  return (configGet("EMAIL_PROVIDER", "kankan") || "kankan").trim().toLowerCase();
}

export function mailFromName() {
  return configGet("EMAIL_FROM_NAME", "DT // FUSCATOR") || "DT // FUSCATOR";
}

export function peekSender() {
  const provider = mailProvider();
  if (provider === "kankan") {
    const configured = configGet("KANKAN_FROM", "");
    if (configured) return { provider, from: configured };
    const saved = readSavedKankan();
    return { provider, from: saved?.address || null };
  }
  if (provider === "resend" || provider === "brevo") {
    return { provider, from: configGet("EMAIL_FROM", "") || null };
  }
  return { provider, from: null };
}

function readSavedKankan() {
  try {
    if (!existsSync(EMAIL_SENDER_PATH)) return null;
    const parsed = JSON.parse(readFileSync(EMAIL_SENDER_PATH, "utf8"));
    if (parsed && parsed.provider === "kankan" && parsed.address && parsed.mailKey) return parsed;
  } catch {   }
  return null;
}

function saveKankan(record) {
  const dir = dirname(EMAIL_SENDER_PATH);
  if (!existsSync(dir)) mkdirSync(dir, { recursive: true });
  writeFileSync(EMAIL_SENDER_PATH, JSON.stringify(record, null, 2), { encoding: "utf8", mode: 0o600 });
  try { chmodSync(EMAIL_SENDER_PATH, 0o600); } catch {  }
}

async function fetchWithTimeout(fetchImpl, url, options) {
  const timeoutMs = Math.max(1000, getNumber("EMAIL_SEND_TIMEOUT_MS", 15000) || 15000);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...options, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readJsonSafe(res) {
  try { return await res.json(); } catch { return null; }
}

let kankanProvisioning = null;
async function resolveKankanSender(fetchImpl) {
  const from = configGet("KANKAN_FROM", "");
  const key = configGet("KANKAN_MAIL_KEY", "");
  if (from && key) return { address: from, mailKey: key, source: "config" };
  const saved = readSavedKankan();
  if (saved) return { address: saved.address, mailKey: saved.mailKey, source: "saved", proTrialUntil: saved.proTrialUntil || null };
  if (!kankanProvisioning) {
    kankanProvisioning = (async () => {
      const res = await fetchWithTimeout(fetchImpl, "https://kankan.email/api/v1/mailboxes", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name_hint: configGet("EMAIL_KANKAN_NAME_HINT", "dtfuscator") || "dtfuscator" }),
      });
      const data = await readJsonSafe(res);
      if (!res.ok || !data?.address || !data?.mail_key) {
        throw new Error(`kankan mailbox create failed: HTTP ${res.status}`);
      }
      const record = {
        provider: "kankan",
        address: data.address,
        mailKey: data.mail_key,
        proTrialUntil: data.pro_trial_until || null,
        createdAt: new Date().toISOString(),
      };
      saveKankan(record);
      console.log(`[SK][mail] KanKan sender provisioned: ${record.address} (external-send trial until ${record.proTrialUntil || "unknown"})`);
      return { address: record.address, mailKey: record.mailKey, source: "provisioned", proTrialUntil: record.proTrialUntil };
    })().finally(() => { kankanProvisioning = null; });
  }
  return kankanProvisioning;
}

async function sendViaKankan({ to, subject, text }, fetchImpl) {
  const sender = await resolveKankanSender(fetchImpl);
  const res = await fetchWithTimeout(fetchImpl, "https://kankan.email/api/v1/send", {
    method: "POST",
    headers: { "Content-Type": "application/json" },

    body: JSON.stringify({ from: sender.address, key: sender.mailKey, to, subject, text }),
  });
  const data = await readJsonSafe(res);
  if (!res.ok || data?.delivered !== true) {
    return { ok: false, provider: "kankan", from: sender.address, code: "SEND_FAILED", error: `kankan send failed: HTTP ${res.status}` };
  }
  return { ok: true, provider: "kankan", from: sender.address, id: data.message_id || null };
}

async function sendViaResend({ to, subject, text }, fetchImpl) {
  const apiKey = configGet("RESEND_API_KEY", "");
  const from = configGet("EMAIL_FROM", "");
  if (!apiKey || !from) return { ok: false, provider: "resend", code: "MAIL_NOT_CONFIGURED", error: "RESEND_API_KEY / EMAIL_FROM is not configured" };
  const res = await fetchWithTimeout(fetchImpl, "https://api.resend.com/emails", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({ from: `${mailFromName()} <${from}>`, to: [to], subject, text }),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) return { ok: false, provider: "resend", from, code: "SEND_FAILED", error: `resend send failed: HTTP ${res.status}` };
  return { ok: true, provider: "resend", from, id: data?.id || null };
}

async function sendViaBrevo({ to, subject, text }, fetchImpl) {
  const apiKey = configGet("BREVO_API_KEY", "");
  const from = configGet("EMAIL_FROM", "");
  if (!apiKey || !from) return { ok: false, provider: "brevo", code: "MAIL_NOT_CONFIGURED", error: "BREVO_API_KEY / EMAIL_FROM is not configured" };
  const res = await fetchWithTimeout(fetchImpl, "https://api.brevo.com/v3/smtp/email", {
    method: "POST",
    headers: { "Content-Type": "application/json", "api-key": apiKey },
    body: JSON.stringify({
      sender: { email: from, name: mailFromName() },
      to: [{ email: to }],
      subject,
      textContent: text,
    }),
  });
  const data = await readJsonSafe(res);
  if (!res.ok) return { ok: false, provider: "brevo", from, code: "SEND_FAILED", error: `brevo send failed: HTTP ${res.status}` };
  return { ok: true, provider: "brevo", from, id: data?.messageId || null };
}

export async function sendMail({ to, subject, text }, opts = {}) {
  const provider = mailProvider();
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  try {
    if (provider === "kankan") return await sendViaKankan({ to, subject, text }, fetchImpl);
    if (provider === "resend") return await sendViaResend({ to, subject, text }, fetchImpl);
    if (provider === "brevo") return await sendViaBrevo({ to, subject, text }, fetchImpl);
    if (provider === "capture") {
      const path = process.env.SK_MAIL_CAPTURE_PATH || configGet("SK_MAIL_CAPTURE_PATH", "");
      if (!path) return { ok: false, provider, code: "MAIL_NOT_CONFIGURED", error: "SK_MAIL_CAPTURE_PATH is not set" };
      appendFileSync(path, JSON.stringify({ to, subject, text, at: new Date().toISOString() }) + "\n", "utf8");
      return { ok: true, provider, from: "capture@localhost", id: null };
    }
    if (provider === "none") {
      return { ok: false, provider, code: "MAIL_NOT_CONFIGURED", error: "EMAIL_PROVIDER=none" };
    }
    return { ok: false, provider, code: "MAIL_NOT_CONFIGURED", error: `unknown EMAIL_PROVIDER: ${provider}` };
  } catch (err) {

    console.error(`[SK][mail] send failed via ${provider}: ${err?.message || err}`);
    return { ok: false, provider, code: "SEND_FAILED", error: String(err?.message || err) };
  }
}

export function buildVerificationEmail({ link, lang = "en", expiresHours = 24 }) {
  if (lang === "ja") {
    return {
      subject: "[DT // FUSCATOR] メールアドレスの確認",
      text: [
        "DT // FUSCATOR への登録ありがとうございます。",
        "",
        "以下のリンクを開いて「メールアドレスを確認する」ボタンを押すと、確認が完了します。",
        link,
        "",
        `リンクの有効期限は ${expiresHours} 時間です。1回だけ使えます。`,
        "心当たりがない場合は、このメールを無視してください。アカウントは作成されても、確認が終わるまでスクリプト保存・APIキー発行などの機能は使えません。",
        "",
        "DT // FUSCATOR (obfuscator.jp)",
      ].join("\n"),
    };
  }
  return {
    subject: "[DT // FUSCATOR] Verify your email address",
    text: [
      "Thanks for signing up for DT // FUSCATOR.",
      "",
      "Open the link below and press the \"Verify email\" button to finish verifying your address.",
      link,
      "",
      `This link expires in ${expiresHours} hours and can be used only once.`,
      "If you did not create this account, ignore this email. Until verification is complete, features such as saving scripts and creating API keys stay locked.",
      "",
      "DT // FUSCATOR (obfuscator.jp)",
    ].join("\n"),
  };
}

export function buildPasswordResetEmail({ link, lang = "en", expiresMinutes = 60 }) {
  if (lang === "ja") {
    return {
      subject: "[DT // FUSCATOR] パスワードのリセット",
      text: [
        "DT // FUSCATOR のパスワードリセットが要求されました。",
        "",
        "以下のリンクを開いて、新しいパスワードを設定してください。",
        link,
        "",
        `リンクの有効期限は ${expiresMinutes} 分です。1回だけ使えます。リセットすると既存のログインセッションは無効になります。`,
        "心当たりがない場合は、このメールを無視してください。パスワードは変更されません。",
        "",
        "DT // FUSCATOR (obfuscator.jp)",
      ].join("\n"),
    };
  }
  return {
    subject: "[DT // FUSCATOR] Reset your password",
    text: [
      "A password reset was requested for your DT // FUSCATOR account.",
      "",
      "Open the link below to set a new password.",
      link,
      "",
      `This link expires in ${expiresMinutes} minutes and can be used only once. Resetting signs out existing sessions.`,
      "If you did not request this, ignore this email — your password will not change.",
      "",
      "DT // FUSCATOR (obfuscator.jp)",
    ].join("\n"),
  };
}
