const stubEl = new Proxy(function () {}, {
  get(_t, prop) {
    if (prop === "classList") return { add() {}, remove() {}, toggle() { return false; }, contains() { return false; } };
    if (prop === "style" || prop === "dataset") return {};
    if (prop === "value" || prop === "textContent" || prop === "innerHTML") return "";
    if (prop === "checked" || prop === "disabled" || prop === "hidden") return false;
    if (prop === "querySelector") return () => null;
    if (prop === "querySelectorAll") return () => [];
    if (prop === "getAttribute") return () => null;
    return () => {};
  },
  set() { return true; },
  apply() { return stubEl; },
});
const $ = (id) => document.getElementById(id) || stubEl;

const I18N = window.JP_I18N || { en: {}, ja: {} };
const LANGS = [
  ["en", "English"], ["ja", "日本語"], ["zh-CN", "简体中文"], ["zh-TW", "繁體中文"],
  ["ko", "한국어"], ["es", "Español"], ["pt-BR", "Português (Brasil)"], ["fr", "Français"],
  ["de", "Deutsch"], ["it", "Italiano"], ["nl", "Nederlands"], ["pl", "Polski"],
  ["ru", "Русский"], ["uk", "Українська"], ["tr", "Türkçe"], ["ar", "العربية"],
  ["hi", "हिन्दी"], ["id", "Bahasa Indonesia"], ["vi", "Tiếng Việt"], ["th", "ไทย"],
];
let lang = "en";
try {
  const saved = localStorage.getItem("jpobf.lang");
  if (saved && LANGS.some(([c]) => c === saved)) lang = saved;
} catch {
  lang = "en";
}
function t(key, vars) {
  let s = (I18N[lang] && I18N[lang][key]) || I18N.en[key] || key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) s = s.split(`{${k}}`).join(String(v));
  }
  return s;
}
function locale() {
  return lang;
}
function buildLangMenus() {
  for (const menuId of ["langMenu", "langMenuRail"]) {
    const menu = $(menuId);
    if (!menu) continue;
    menu.innerHTML = "";
    for (const [code, name] of LANGS) {
      const b = document.createElement("button");
      b.type = "button";
      b.setAttribute("role", "option");
      b.dataset.lang = code;
      b.setAttribute("aria-checked", String(code === lang));
      const label = document.createElement("span");
      label.textContent = name;
      const c = document.createElement("span");
      c.className = "code";
      c.textContent = code.toUpperCase();
      b.append(label, c);
      b.onclick = () => {
        setLang(code);
        menu.classList.add("hidden");
      };
      menu.appendChild(b);
    }
  }
  for (const [btnId, menuId] of [["langBtn", "langMenu"], ["langBtnRail", "langMenuRail"]]) {
    const btn = $(btnId);
    const menu = $(menuId);
    if (!btn || !menu) continue;
    btn.onclick = (e) => {
      e.stopPropagation();
      const open = menu.classList.toggle("hidden") === false;
      btn.setAttribute("aria-expanded", String(open));
    };
  }
  document.addEventListener("click", (e) => {
    if (!e.target.closest(".lang-wrap")) {
      document.querySelectorAll(".lang-menu").forEach((m) => m.classList.add("hidden"));
    }
  });
}
function applyI18n() {
  document.documentElement.lang = lang;
  document.querySelectorAll("[data-i18n]").forEach((el) => {
    el.textContent = t(el.getAttribute("data-i18n"));
  });
  document.querySelectorAll("[data-i18n-ph]").forEach((el) => {
    el.setAttribute("placeholder", t(el.getAttribute("data-i18n-ph")));
  });
  document.documentElement.dir = lang === "ar" ? "rtl" : "ltr";
  for (const id of ["langBtn", "langBtnRail"]) {
    const btn = $(id);
    if (btn) btn.textContent = "🌐 " + lang.toUpperCase() + " ▾";
  }
  document.querySelectorAll(".lang-menu button").forEach((b) => {
    b.setAttribute("aria-checked", String(b.dataset.lang === lang));
  });
  applySourceLimit();
  if (largeInput && $("largeInputText")) {
    $("largeInputText").textContent = t("largeLoaded", {
      n: largeInput.byteCount.toLocaleString(locale()),
      lines: t("largeLines", { lines: largeInput.lines.toLocaleString(locale()) }),
    });
  }
  refreshScriptFieldBars();
  updateStats();
  syncHudControls();
  syncGutter();
}
function loadLang(code) {
  if (I18N[code]) return Promise.resolve(true);
  return new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "/i18n/" + code + ".js?v=19";
    s.onload = () => resolve(Boolean(I18N[code]));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
}
async function setLang(next) {
  const nextLang = LANGS.some(([c]) => c === next) ? next : "en";
  if (!(await loadLang(nextLang))) return;
  if (nextLang !== lang && !hudReduced) {
    const main = document.querySelector("main");
    if (main) {
      main.classList.remove("lang-flip");
      void main.offsetWidth;
      main.classList.add("lang-flip");
    }
  }
  lang = nextLang;
  try {
    localStorage.setItem("jpobf.lang", lang);
  } catch {

  }
  applyI18n();

  refreshAuth();
}

const SAMPLE = `local function greet(name)
    local message = "Hello, " .. name .. "!"
    print(message)
    return message
end

local total = 0
for i = 1, 5 do
    total = total + i
end

greet("SK")
print("total =", total)
`;

function updateFlow() {
  const steps = document.querySelectorAll("#flowSteps li");
  if (!steps.length) return;
  const hasCode = Boolean(getInputCode && /\S/.test(getInputCode()));
  steps.forEach((li) => {
    const n = Number(li.dataset.flow);
    li.classList.toggle("done", n === 1 && Boolean(currentUser));
    li.classList.toggle("active",
      (n === 1 && !currentUser) ||
      (n === 2 && Boolean(currentUser) && !hasCode) ||
      (n === 3 && Boolean(currentUser) && hasCode));
  });
  const cta = document.getElementById("heroPrimaryCta");
  if (cta) cta.textContent = t(currentUser ? "heroCtaStart" : "heroCtaAccount");
}

let sampleTabRevealed = false;
function setToolTab(which) {
  const sample = which === "sample" && sampleTabRevealed;
  $("tabSample")?.classList.toggle("hidden", !sampleTabRevealed);
  $("tabSample")?.classList.toggle("active", sample);
  $("tabSample")?.setAttribute("aria-selected", String(sample));
  $("tabYourCode")?.classList.toggle("active", !sample);
  $("tabYourCode")?.setAttribute("aria-selected", String(!sample));
  $("samplePanel")?.classList.toggle("hidden", !sample);
  document.querySelectorAll("[data-own-tab]").forEach((el) =>
    el.classList.toggle("hidden", sample));
  $("outputPanel")?.classList.toggle("hidden", sample);
}
function loadSampleAndGuide() {
  if (!document.getElementById("tool")) {
    location.href = "/tool";
    return;
  }
  sampleTabRevealed = true;
  const codeEl = $("sampleCode");
  if (codeEl) codeEl.textContent = SAMPLE;
  setToolTab("sample");
  document.getElementById("tool")?.scrollIntoView({ behavior: "smooth", block: "start" });
  setStatusTo($("sampleStatus"), t("sampleReadyGuest"), "ok");
  updateFlow();
}
async function doSampleObfuscate() {
  const btn = $("sampleObfuscateBtn");
  btn.disabled = true;
  setStatusTo($("sampleStatus"), t("statusWorking"));
  try {
    const data = await api("/api/sample/obfuscate", { method: "POST", body: "{}" });
    const out = $("sampleOutput");
    out.value = data.output || "";
    out.classList.remove("hidden");
    $("sampleActions")?.classList.remove("hidden");
    setStatusTo($("sampleStatus"), t("sampleDone"), "ok");
  } catch (err) {
    setStatusTo($("sampleStatus"), t("statusError", { msg: err.message }), "error");
  } finally {
    btn.disabled = false;
  }
}

const TARGET_LABELS = { luau: "Luau", lua54: "Lua 5.4", lua51: "Lua 5.1", luajit: "LuaJIT", fxlua: "FiveM" };

let currentUser = null;
let editingScriptId = null;

let maxSourceBytes = 5 * 1024 * 1024;
function fmtLimit(b) {
  if (b % (1024 * 1024) === 0) return `${b / (1024 * 1024)}MB`;
  if (b % 1024 === 0) return `${b / 1024}KB`;
  return `${b} ${t("byteUnit")}`;
}
function applySourceLimit() {
  const ta = $("inputCode");
  if (ta) ta.placeholder = t("inputPlaceholder", { limit: fmtLimit(maxSourceBytes) });
  if (codeEditor && ta) codeEditor.setOption("placeholder", ta.placeholder);
  const note = $("sizeLimitNote");
  if (note) note.textContent = t("sizeLimitNote", { limit: fmtLimit(maxSourceBytes) });
}

function bytes(str) {
  return new TextEncoder().encode(str).length;
}

const LARGE_CODE_CHARS = 256 * 1024;
const PREVIEW_CHARS = 4000;
let largeInput = null;
let largeInputEditingFull = false;
let hudOutputBytes = 0;

let codeEditor = null;
let editorLoading = false;
let editorFailed = false;

function countLines(str) {
  let n = 1;
  let i = -1;
  while ((i = str.indexOf("\n", i + 1)) !== -1) n++;
  return n;
}
function getInputCode() {
  if (largeInput) return largeInput.code;
  return codeEditor ? codeEditor.getValue() : $("inputCode").value;
}
function setInputCode(code, name = "") {
  largeInputEditingFull = false;
  const ta = $("inputCode");
  const bar = $("largeInputBar");
  if (code.length > LARGE_CODE_CHARS) {
    largeInput = { code, name, byteCount: bytes(code), lines: countLines(code) };
    ta.value = code.slice(0, PREVIEW_CHARS);
    ta.readOnly = true;
    if (bar) {
      bar.classList.remove("hidden");
      $("largeInputText").textContent = t("largeLoaded", {
        n: largeInput.byteCount.toLocaleString(locale()),
        lines: t("largeLines", { lines: largeInput.lines.toLocaleString(locale()) }),
      });
    }
  } else {
    largeInput = null;
    ta.readOnly = false;
    ta.value = code;
    if (bar) bar.classList.add("hidden");
  }
  if (codeEditor) {

    codeEditor.setOption("readOnly", largeInput ? "nocursor" : false);
    if (codeEditor.getValue() !== ta.value) codeEditor.setValue(ta.value);
  }
  updateStats();
  syncGutter();
}

const scriptFieldLarge = { newScriptCode: null, editScriptCode: null };
const scriptFieldEditingFull = { newScriptCode: false, editScriptCode: false };
const SCRIPT_FIELD_BARS = {
  newScriptCode: ["newLargeBar", "newLargeText", "newEditAnywayBtn", "newLargeClearBtn"],
  editScriptCode: ["editLargeBar", "editLargeText", "editEditAnywayBtn", "editLargeClearBtn"],
};
function refreshScriptFieldBar(id) {
  const [barId, textId] = SCRIPT_FIELD_BARS[id];
  const bar = $(barId);
  if (!bar) return;
  const large = scriptFieldLarge[id];
  bar.classList.toggle("hidden", !large);
  if (large) {
    $(textId).textContent = t("largeLoaded", {
      n: large.byteCount.toLocaleString(locale()),
      lines: t("largeLines", { lines: large.lines.toLocaleString(locale()) }),
    });
  }
}
function refreshScriptFieldBars() {
  for (const id of Object.keys(SCRIPT_FIELD_BARS)) refreshScriptFieldBar(id);
}
function setScriptFieldCode(id, code) {
  code = code || "";
  const ta = $(id);
  scriptFieldEditingFull[id] = false;
  if (code.length > LARGE_CODE_CHARS) {
    scriptFieldLarge[id] = { code, byteCount: bytes(code), lines: countLines(code) };
    ta.value = code.slice(0, PREVIEW_CHARS);
    ta.readOnly = true;
  } else {
    scriptFieldLarge[id] = null;
    ta.readOnly = false;
    ta.value = code;
  }
  refreshScriptFieldBar(id);
}
function getScriptFieldCode(id) {
  const large = scriptFieldLarge[id];
  return large ? large.code : $(id).value;
}
function setupScriptField(id) {
  const ta = $(id);
  if (!ta) return;
  const [, , editBtnId, clearBtnId] = SCRIPT_FIELD_BARS[id];

  const insertLarge = (text, atSelection) => {
    const large = scriptFieldLarge[id];
    if (large) {
      setScriptFieldCode(id, large.code + text);
      return true;
    }
    if (scriptFieldEditingFull[id] || ta.value.length + text.length <= LARGE_CODE_CHARS) {
      return false;
    }
    if (atSelection) {
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      setScriptFieldCode(id, ta.value.slice(0, start) + text + ta.value.slice(end));
    } else {
      setScriptFieldCode(id, ta.value + text);
    }
    return true;
  };
  ta.addEventListener("paste", (e) => {
    const pasted = e.clipboardData && e.clipboardData.getData("text");
    if (pasted && insertLarge(pasted, true)) e.preventDefault();
  });
  ta.addEventListener("drop", (e) => {
    const dropped = e.dataTransfer && e.dataTransfer.getData("text");
    if (dropped && insertLarge(dropped, false)) e.preventDefault();
  });
  ta.addEventListener("input", () => {
    if (!scriptFieldLarge[id] && !scriptFieldEditingFull[id] && ta.value.length > LARGE_CODE_CHARS) {
      setScriptFieldCode(id, ta.value);
    }
  });
  const editBtn = $(editBtnId);
  if (editBtn) {
    editBtn.onclick = () => {
      const large = scriptFieldLarge[id];
      if (!large) return;
      scriptFieldLarge[id] = null;
      scriptFieldEditingFull[id] = true;
      ta.readOnly = false;
      ta.value = large.code;
      refreshScriptFieldBar(id);
      ta.focus();
    };
  }
  const clearBtn = $(clearBtnId);
  if (clearBtn) {
    clearBtn.onclick = () => {
      setScriptFieldCode(id, "");
      ta.focus();
    };
  }
}

function setStatusTo(el, msg, kind = "") {
  el.textContent = msg;
  el.className = "status" + (kind ? " " + kind : "");
}
function setStatus(msg, kind = "") {
  setStatusTo($("statusMsg"), msg, kind);
}

function updateStats() {
  const input = $("inputStats");
  const output = $("outputStats");
  const inBytes = largeInput ? largeInput.byteCount : bytes(getInputCode());
  if (input) input.textContent = t("statsInput", { n: inBytes.toLocaleString(locale()) });
  const outBytes = hudFinalOutput ? hudOutputBytes : bytes($("outputCode").value);
  if (output) output.textContent = t("statsOutput", { n: outBytes.toLocaleString(locale()) });
}

async function api(path, options = {}) {
  const res = await fetch(path, {
    headers: { "Content-Type": "application/json" },
    ...options,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(data.error || `HTTP ${res.status}`);
    err.code = data.code;
    err.status = res.status;
    err.data = data;
    throw err;
  }
  return data;
}

function downloadText(filename, text) {
  if (!text) return;
  const blob = new Blob([text], { type: "text/plain;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;

  document.body.appendChild(a);
  if (typeof a.download === "string") {
    a.click();
  } else {
    window.open(url, "_blank");
  }
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}

async function copyText(text, el, okMsg, btn) {
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
  } catch (err) {

    const ta = document.createElement("textarea");
    ta.value = text;
    ta.style.position = "fixed";
    ta.style.opacity = "0";
    document.body.appendChild(ta);
    ta.select();
    let ok = false;
    try { ok = document.execCommand("copy"); } catch (e) { ok = false; }
    ta.remove();
    if (!ok) {
      if (el) setStatusTo(el, t("statusError", { msg: err.message }), "error");
      return;
    }
  }
  if (el) setStatusTo(el, okMsg, "ok");
  if (btn) markCopied(btn);
}

function fmtDate(iso) {
  return iso ? new Date(iso).toLocaleString(locale()) : "-";
}

function presetShort(preset) {
  return preset === "performance" ? t("presetShortPerformance") : t("presetShortMaximum");
}

async function resendVerification(statusEl) {
  try {
    const data = await api("/auth/email/verify/resend", {
      method: "POST",
      body: JSON.stringify({ lang }),
    });
    if (statusEl) {
      setStatusTo(statusEl, t("verifyResentNote", { email: data.emailVerification?.email || "" }), "ok");
    }
    return true;
  } catch (err) {
    if (statusEl) setStatusTo(statusEl, err.data?.code === "COOLDOWN" || err.data?.code === "DAILY_LIMIT" ? err.message : t("verifyResendFailedNote"), "error");
    return false;
  }
}

function updateEmailVerifyBanner(account) {
  const banner = $("emailVerifyBanner");
  if (!banner) return;
  const status = account?.emailVerification;
  if (!account || !status?.required) {
    banner.classList.add("hidden");
    banner.innerHTML = "";
    return;
  }
  banner.innerHTML = "";
  const text = document.createElement("span");
  text.textContent = status.inGrace && status.graceUntil
    ? t("verifyBannerGraceNote", { email: account.email || "", date: fmtDate(status.graceUntil) })
    : t("verifyBannerNote", { email: account.email || "" });
  const statusEl = document.createElement("span");
  statusEl.className = "status";
  const resend = document.createElement("button");
  resend.type = "button";
  resend.className = "btn ghost";
  resend.textContent = t("verifyResendBtn");
  resend.onclick = () => resendVerification(statusEl);
  banner.append(text, resend, statusEl);
  banner.classList.remove("hidden");
}

function handleEmailLanding() {
  const isVerify = location.pathname === "/auth/email/verify";
  const isReset = location.pathname === "/auth/email/reset";
  if (!isVerify && !isReset) return;
  const token = new URLSearchParams(location.hash.replace(/^#/, "")).get("token") || "";
  const panel = document.createElement("section");
  panel.className = "email-landing";
  const title = document.createElement("h2");
  title.textContent = t(isVerify ? "verifyLandingTitle" : "resetLandingTitle");
  const body = document.createElement("p");
  body.textContent = t(isVerify ? "verifyLandingBody" : "resetLandingBody");
  const row = document.createElement("div");
  row.className = "row";
  const statusEl = document.createElement("span");
  statusEl.className = "status";
  const home = document.createElement("a");
  home.className = "btn ghost";
  home.href = "/";
  home.textContent = t("goHomeBtn");
  panel.append(title, body, row);
  const main = document.querySelector("main");
  if (main) main.prepend(panel);
  panel.scrollIntoView();

  if (!token) {
    setStatusTo(statusEl, t(isVerify ? "verifyInvalidNote" : "resetInvalidNote"), "error");
    row.append(statusEl, home);
    return;
  }
  if (isVerify) {
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "btn";
    confirm.textContent = t("verifyConfirmBtn");
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        await api("/auth/email/verify", { method: "POST", body: JSON.stringify({ token }) });
        setStatusTo(statusEl, t("verifyDoneNote"), "ok");
        confirm.remove();
        refreshAuth();
      } catch {
        setStatusTo(statusEl, t("verifyInvalidNote"), "error");
        confirm.disabled = false;
      }
    };
    row.append(confirm, statusEl, home);
  } else {
    const passwordInput = document.createElement("input");
    passwordInput.type = "password";
    passwordInput.placeholder = t("newPasswordLabel");
    passwordInput.autocomplete = "new-password";
    const confirm = document.createElement("button");
    confirm.type = "button";
    confirm.className = "btn";
    confirm.textContent = t("resetConfirmBtn");
    confirm.onclick = async () => {
      confirm.disabled = true;
      try {
        await api("/auth/email/password/reset", {
          method: "POST",
          body: JSON.stringify({ token, password: passwordInput.value }),
        });
        setStatusTo(statusEl, t("resetDoneNote"), "ok");
        passwordInput.remove();
        confirm.remove();
      } catch (err) {
        setStatusTo(statusEl, err.code === "WEAK_PASSWORD" ? err.message : t("resetInvalidNote"), "error");
        confirm.disabled = false;
      }
    };
    row.append(passwordInput, confirm, statusEl, home);
  }
}

let turnstileConfig = { configured: false, siteKey: null };
let turnstileScriptPromise = null;
function loadTurnstileScript() {
  if (window.turnstile) return Promise.resolve(true);
  if (turnstileScriptPromise) return turnstileScriptPromise;
  turnstileScriptPromise = new Promise((resolve) => {
    const s = document.createElement("script");
    s.src = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";
    s.async = true;
    s.onload = () => resolve(Boolean(window.turnstile));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return turnstileScriptPromise;
}

function mountTurnstile(container, action) {
  const state = { token: "", widgetId: null };
  container.className = "turnstile-slot";
  loadTurnstileScript().then((ok) => {
    if (!ok || !container.isConnected) return;
    state.widgetId = window.turnstile.render(container, {
      sitekey: turnstileConfig.siteKey,
      action,
      callback: (token) => { state.token = token; },
      "expired-callback": () => { state.token = ""; },
      "error-callback": () => { state.token = ""; },
    });
  });
  state.reset = () => {
    state.token = "";
    if (window.turnstile && state.widgetId !== null) {
      try { window.turnstile.reset(state.widgetId); } catch {   }
    }
  };
  return state;
}

function setupTurnstilePanel(user) {
  const panel = $("turnstilePanel");
  if (!panel) return;
  const pending = new URLSearchParams(location.search).get("turnstile") === "oauth";
  if (!pending || user || !turnstileConfig.configured) {
    panel.classList.add("hidden");
    return;
  }
  panel.classList.remove("hidden");
  const widget = $("turnstileWidget");
  if (!widget.dataset.mounted) {
    widget.dataset.mounted = "1";
    const state = mountTurnstile(widget, "oauth");
    $("turnstileCompleteBtn").onclick = async () => {
      const statusEl = $("turnstileStatus");
      if (!state.token) {
        setStatusTo(statusEl, t("turnstileRequired"), "error");
        return;
      }
      try {
        await api("/auth/turnstile/complete", {
          method: "POST",
          body: JSON.stringify({ turnstileToken: state.token }),
        });
        location.href = "/";
      } catch (err) {
        state.reset();
        setStatusTo(statusEl,
          err.code === "DISPOSABLE_EMAIL" ? t("authErrorDisposable") : t("turnstileFailed"),
          "error");
      }
    };
  }
  panel.scrollIntoView({ behavior: "smooth", block: "center" });
}

async function refreshAuth() {
  const status = await fetch("/api/status").then((r) => r.json()).catch(() => ({}));
  turnstileConfig = status.turnstile || { configured: false, siteKey: null };
  if (status && Number.isFinite(status.maxCodeBytes) && status.maxCodeBytes > 0) {
    maxSourceBytes = status.maxCodeBytes;
    applySourceLimit();
  }
  let user = null;
  try {
    const me = await api("/api/me");
    user = me.user;
  } catch {
    user = null;
  }
  currentUser = user;

  const area = $("authArea");
  area.innerHTML = "";
  if (user) {
    const wrap = document.createElement("div");
    wrap.className = "auth-user";
    if (user.avatar) {
      const img = document.createElement("img");
      img.src = user.avatar;
      img.alt = "";
      wrap.appendChild(img);
    } else {
      const fb = document.createElement("div");
      fb.className = "avatar-fallback";
      fb.textContent = (user.username || "?").slice(0, 1).toUpperCase();
      wrap.appendChild(fb);
    }
    const name = document.createElement("span");
    name.textContent = user.username;
    wrap.appendChild(name);
    const logout = document.createElement("button");
    logout.className = "btn ghost";
    logout.textContent = t("signOut");
    logout.onclick = async () => {
      await fetch("/auth/logout", { method: "POST" });
      location.reload();
    };
    wrap.appendChild(logout);
    area.appendChild(wrap);
  } else {
    const providers = status.authProviders || { discord: status.discordConfigured, email: true };
    const providerButtons = [
      ["discord", "/auth/discord", "signIn", "btn discord"],
      ["google", "/auth/google", "signInGoogle", "btn ghost"],
      ["github", "/auth/github", "signInGithub", "btn ghost"],
      ["apple", "/auth/apple", "signInApple", "btn ghost"],
    ];
    for (const [provider, href, labelKey, className] of providerButtons) {
      if (!providers[provider]) continue;
      const login = document.createElement("a");
      login.className = className;
      login.href = href;
      login.textContent = t(labelKey);
      area.appendChild(login);
    }
    if (providers.email) {
      const emailToggle = document.createElement("button");
      emailToggle.type = "button";
      emailToggle.className = "btn ghost";
      emailToggle.textContent = t("signInEmail");
      emailToggle.onclick = () => {
        let form = $("emailAuthForm");
        if (form) {
          form.remove();
          return;
        }
        form = document.createElement("div");
        form.id = "emailAuthForm";
        form.className = "email-auth-form";
        const emailInput = document.createElement("input");
        emailInput.type = "email";
        emailInput.placeholder = t("emailLabel");
        emailInput.autocomplete = "email";
        const passwordInput = document.createElement("input");
        passwordInput.type = "password";
        passwordInput.placeholder = t("passwordLabel");
        passwordInput.autocomplete = "current-password";
        const statusEl = document.createElement("span");
        statusEl.className = "status";
        const noteEl = document.createElement("span");
        noteEl.className = "note hidden";
        const aliasNote = document.createElement("span");
        aliasNote.className = "email-alias-note";
        aliasNote.textContent = t("emailAliasNote");
        const turnstileSlot = document.createElement("div");
        const turnstileState = turnstileConfig.configured
          ? mountTurnstile(turnstileSlot, "register")
          : null;
        const mkBtn = (labelKey, className, onclick) => {
          const btn = document.createElement("button");
          btn.type = "button";
          btn.className = className;
          btn.textContent = t(labelKey);
          btn.onclick = onclick;
          return btn;
        };

        const showVerifyNotice = (ev) => {
          form.innerHTML = "";
          noteEl.classList.remove("hidden");
          if (ev.sent) {
            noteEl.textContent = t("verifySentNote", {
              email: ev.email || emailInput.value,
              from: ev.from ? t("verifyFromSuffix", { from: ev.from }) : "",
            });
          } else {
            noteEl.textContent = t("verifySendFailedNote");
          }
          const resendBtn = mkBtn("verifyResendBtn", "btn ghost", () => resendVerification(statusEl));
          const continueBtn = mkBtn("continueBtn", "btn", () => location.reload());
          form.append(noteEl, resendBtn, continueBtn, statusEl);
        };
        const submit = async (path) => {
          const isRegister = path.endsWith("/register");
          if (isRegister && turnstileState && !turnstileState.token) {
            setStatusTo(statusEl, t("turnstileRequired"), "error");
            return;
          }
          try {
            const data = await api(path, {
              method: "POST",
              body: JSON.stringify({
                email: emailInput.value,
                password: passwordInput.value,
                lang,
                ...(isRegister && turnstileState ? { turnstileToken: turnstileState.token } : {}),
              }),
            });
            const ev = data.emailVerification;

            if (ev?.required && (path.endsWith("/register") || ev.sent !== null)) {
              showVerifyNotice(ev);
              return;
            }
            location.reload();
          } catch (err) {
            if (turnstileState) turnstileState.reset();
            const msg =
              err.code === "DISPOSABLE_EMAIL" ? t("disposableEmailError")
              : err.code === "TURNSTILE_REQUIRED" ? t("turnstileRequired")
              : err.code === "TURNSTILE_FAILED" ? t("turnstileFailed")
              : err.message;
            setStatusTo(statusEl, msg, "error");
          }
        };
        const renderSignIn = () => {
          form.innerHTML = "";
          noteEl.classList.add("hidden");
          const loginBtn = mkBtn("emailLoginBtn", "btn", () => submit("/auth/email/login"));
          const registerBtn = mkBtn("emailRegisterBtn", "btn ghost", () => submit("/auth/email/register"));
          const forgotBtn = mkBtn("forgotPasswordBtn", "btn ghost", renderForgot);
          form.append(emailInput, passwordInput, aliasNote);
          if (turnstileState) form.append(turnstileSlot);
          form.append(loginBtn, registerBtn, forgotBtn, statusEl);
        };
        const renderForgot = () => {
          form.innerHTML = "";
          noteEl.textContent = t("resetRequestNote");
          noteEl.classList.remove("hidden");
          setStatusTo(statusEl, "", "");
          const sendBtn = mkBtn("resetRequestBtn", "btn", async () => {
            try {
              await api("/auth/email/password/forgot", {
                method: "POST",
                body: JSON.stringify({ email: emailInput.value, lang }),
              });

              noteEl.textContent = t("resetRequestAccepted");
              setStatusTo(statusEl, "", "");
            } catch (err) {
              setStatusTo(statusEl, err.message, "error");
            }
          });
          const backBtn = mkBtn("backToSignInBtn", "btn ghost", renderSignIn);
          form.append(noteEl, emailInput, sendBtn, backBtn, statusEl);
        };
        renderSignIn();
        area.appendChild(form);
      };
      area.appendChild(emailToggle);
    }
    const authError = new URLSearchParams(location.search).get("authError");
    if (authError) {
      const note = document.createElement("span");
      note.className = "status error";
      note.textContent = t(
        authError === "identity_taken" ? "authErrorIdentityTaken"
        : authError === "disposable_email" ? "authErrorDisposable"
        : "authErrorGeneric"
      );
      area.appendChild(note);
    }
    if (status.demoLogin) {
      for (const [as, labelKey] of [["owner", "demoOwner"], ["user2", "demoUser2"]]) {
        const demo = document.createElement("a");
        demo.className = "btn ghost";
        demo.href = `/auth/demo?as=${as}`;
        demo.textContent = t(labelKey);
        area.appendChild(demo);
      }
    }
  }

  setupTurnstilePanel(user);
  $("setupBanner").classList.toggle("hidden", !(!status.discordConfigured && !status.demoLogin));
  $("loginBanner").classList.toggle("hidden", Boolean(user));

  $("obfuscateBtn").disabled = !user;
  $("validateBtn").disabled = !user;
  $("createScriptBtn").disabled = !user;
  const hint = $("guestHint");
  if (hint) hint.classList.toggle("hidden", Boolean(user));
  document.querySelectorAll(".needs-login").forEach((el) => el.classList.toggle("hidden", Boolean(user)));
  updateFlow();
  if (user) {
    loadMyScripts();
    loadMyFiles();
    loadApiKeys(status);
  } else {
    updateEmailVerifyBanner(null);
    const keyList = $("apiKeyList");
    if (keyList) keyList.innerHTML = "";

    $("scriptList").innerHTML = `<p class="muted">${t("scriptsEmptyLoggedOut")}</p>`;
    const fl = $("fileList");
    if (fl) fl.innerHTML = `<p class="muted">${t("filesEmptyLoggedOut")}</p>`;
  }
}

async function loadApiKeys(status) {
  const list = $("apiKeyList");
  if (!list) return;
  try {
    const [keysData, meData] = await Promise.all([
      api("/api/account/api-keys"),
      api("/api/account/me").catch(() => null),
    ]);
    if (meData?.account) updateEmailVerifyBanner(meData.account);
    const linked = $("linkedProviders");
    const linkArea = $("linkProviders");
    if (meData?.account && linked && linkArea) {
      const providers = meData.authProviders || status?.authProviders || {};
      const linkedSet = new Set((meData.account.identities || []).map((i) => i.provider));
      linked.textContent = t("linkedProviders", { list: [...linkedSet].join(", ") || "-" });
      linked.classList.remove("hidden");
      linkArea.innerHTML = "";
      for (const provider of ["discord", "google", "github", "apple"]) {
        if (!providers[provider] || linkedSet.has(provider)) continue;
        const a = document.createElement("a");
        a.className = "btn ghost";
        a.href = `/auth/${provider}?link=1`;
        a.textContent = `${t("linkAccount")}: ${provider}`;
        linkArea.appendChild(a);
      }
    }
    const keys = keysData.apiKeys || [];
    if (!keys.length) {
      list.innerHTML = `<p class="muted">${t("apiKeysEmpty")}</p>`;
      return;
    }
    list.innerHTML = "";
    for (const key of keys) {
      const row = document.createElement("div");
      row.className = "script-row";
      const label = document.createElement("span");
      label.textContent = `${key.prefix}…${key.name ? ` (${key.name})` : ""} — ${t(key.active ? "apiKeyActive" : "apiKeyRevoked")}, ${t("apiKeyUsed", { n: key.usageCount })}`;
      row.appendChild(label);
      if (key.active) {
        const revoke = document.createElement("button");
        revoke.type = "button";
        revoke.className = "text-btn chip-btn";
        revoke.textContent = t("apiKeyRevokeBtn");
        revoke.onclick = async () => {
          await api(`/api/account/api-keys/${encodeURIComponent(key.keyId)}/revoke`, { method: "POST" });
          loadApiKeys(status);
        };
        row.appendChild(revoke);
      }
      list.appendChild(row);
    }
  } catch {
    list.innerHTML = "";
  }
}

async function createApiKeyFromUi() {
  const statusEl = $("apiKeyStatus");
  try {
    const data = await api("/api/account/api-keys", {
      method: "POST",
      body: JSON.stringify({ name: $("newApiKeyName")?.value || null }),
    });
    const note = $("apiKeyCreatedNote");
    if (note) {
      note.textContent = `${t("apiKeyCreatedNote")} ${data.apiKey}`;
      note.classList.remove("hidden");
    }
    if ($("newApiKeyName")) $("newApiKeyName").value = "";
    setStatusTo(statusEl, "", "");
    loadApiKeys({});
  } catch (err) {
    setStatusTo(statusEl, err.message, "error");
  }
}

async function doObfuscate() {
  const code = getInputCode();
  if (!/\S/.test(code)) {
    setStatus(t("statusNeedCode"), "error");
    failProcessing();
    return;
  }
  setStatus(t("statusWorking"));
  $("obfuscateBtn").disabled = true;
  startProcessing();
  try {

    const data = await api("/api/obfuscate", {
      method: "POST",
      body: JSON.stringify({ code, preset: $("presetSelect").value, target: $("targetSelect").value, antiTamper: $("antiTamperCheck").checked, offline: $("offlineCheck").checked, antiAi: true  , contextPlaceId: placeIdInputValue($("contextPlaceId")) }),
    });
    decodeOutput(data.output || "");
    if (data.fileKey && data.fileKey.mode === "online") {
      const vars = { id: data.fileKey.fileId, hwid: data.fileKey.bindHwid ? t("fileKeyHwidSuffix") : "" };
      $("fileKeyInfo").textContent = t(currentUser ? "fileKeyOnlineUser" : "fileKeyOnlineGuest", vars);
    } else if (data.fileKey && data.fileKey.mode === "embedded") {
      $("fileKeyInfo").textContent = t("fileKeyEmbedded");
    } else {
      $("fileKeyInfo").textContent = "";
    }

    if (data.target && data.target !== "luau") {
      setStatus(t("statusDoneStandalone", { preset: presetShort(data.preset), target: TARGET_LABELS[data.target] || data.target }), "ok");
    } else {
      setStatus(t("statusDoneLuau", { preset: presetShort(data.preset) }), "ok");
    }
    completeProcessing();
    const outPanel = $("outputPanel");
    if (outPanel) outPanel.scrollIntoView({ behavior: hudReduced ? "auto" : "smooth", block: "start" });
    loadMyFiles();
  } catch (err) {
    setStatus(t("statusError", { msg: err.message }), "error");
    failProcessing();
  } finally {
    $("obfuscateBtn").disabled = false;
    updateStats();
  }
}

async function loadMyScripts() {
  try {
    const data = await api("/api/scripts/mine");
    const list = $("scriptList");
    list.innerHTML = "";
    if (!data.scripts.length) {
      list.innerHTML = `<p class="muted">${t("scriptsEmpty")}</p>`;
      return;
    }
    for (const s of data.scripts) {
      const item = document.createElement("div");
      item.className = "script-item";
      const left = document.createElement("span");
      const kc = s.keyCounts || {};
      left.innerHTML =
        `<strong></strong> <code>${s.scriptId}</code> / v${s.version} / ${t("scriptMetaUpdated", { date: fmtDate(s.updatedAt) })}` +
        ` / ${t("scriptMetaKeys", { total: kc.total || 0, unused: kc.unused || 0, redeemed: kc.redeemed || 0, revoked: kc.revoked || 0 })}` +
        ` / ${t("scriptMetaRuns", { n: s.executionCount })}` +
        (s.keyless ? ` / <span class="warn">${t("keylessBadge")}</span>` : "") +
        (s.antiTamper === false ? ` / <span class="warn">${t("antiTamperOffBadge")}</span>` : "") +
        (s.allowedPlaceId ? ` / ${t("metaPlaceId", { id: s.allowedPlaceId })}` : "") +
    (s.contextPlaceId ? ` / ${t("metaContextPlaceId", { id: s.contextPlaceId })}` : "") +
    (s.storeSource ? ` / ${t("storeSourceBadge")}` : "") +
        (s.secretCode ? ` / ${t("metaSecret")} <code>${s.secretCode}</code>` : "") +
        (s.legacy ? ` / <span class="warn">${t("legacyBadge")}</span>` : "") +
        (s.revoked ? ` / <span class="revoked">${t("revokedBadge")}</span>` : "");
      left.querySelector("strong").textContent = s.name;
      item.appendChild(left);
      const actions = document.createElement("div");
      actions.className = "actions";
      if (!s.legacy) {
        const edit = document.createElement("button");
        edit.className = "btn ghost";
        edit.textContent = t("editManage");
        edit.onclick = () => openDetail(s.scriptId);
        actions.appendChild(edit);
      }
      const del = document.createElement("button");
      del.className = "btn danger";
      del.textContent = t("deleteBtn");
      del.onclick = async () => {
        if (!confirm(t("deleteConfirm", { name: s.name }))) return;
        await api(`/api/scripts/${s.scriptId}`, { method: "DELETE" });
        if (editingScriptId === s.scriptId) closeDetail();
        loadMyScripts();
      };
      actions.appendChild(del);
      item.appendChild(actions);
      list.appendChild(item);
    }
  } catch {

  }
}

function placeIdInputValue(el) {
  const v = (el.value || "").trim();
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : null;
}

async function createScript() {
  const code = getScriptFieldCode("newScriptCode");
  if (!/\S/.test(code)) {
    setStatusTo($("scriptStatus"), t("statusNeedCode"), "error");
    return;
  }
  setStatusTo($("scriptStatus"), t("scriptCreating"));
  try {
    const data = await api("/api/scripts", {
      method: "POST",
      body: JSON.stringify({
        name: $("newScriptName").value.trim() || t("untitledScript"),
        code,
        keyless: $("newScriptKeyless").checked,
        allowedPlaceId: placeIdInputValue($("newScriptPlaceId")),
        contextPlaceId: placeIdInputValue($("newScriptContextPlaceId")),
        antiTamper: $("newScriptAntiTamper").checked,
        storeSource: $("newScriptStoreSource").checked,
        preset: $("newScriptPreset").value,
      }),
    });
    setStatusTo($("scriptStatus"), t("scriptCreated", { name: data.script.name, id: data.script.scriptId }), "ok");
    setScriptFieldCode("newScriptCode", "");
    loadMyScripts();
    openDetail(data.script.scriptId);
  } catch (err) {
    setStatusTo($("scriptStatus"), t("statusError", { msg: err.message }), "error");
  }
}

function closeDetail() {
  editingScriptId = null;
  setScriptFieldCode("editScriptCode", "");
  $("scriptDetailPanel").classList.add("hidden");
}

function detailMetaText(s, afterSave) {
  return (
    t(afterSave ? "detailMetaAfterSave" : "detailMeta", {
      id: s.scriptId,
      version: s.version,
      created: fmtDate(s.createdAt),
      updated: fmtDate(s.updatedAt),
      runs: s.executionCount,
      preset: presetShort(s.preset),
    }) +
    (s.keyless ? ` / ${t("keylessBadge")}` : "") +
    ` / ${t(s.antiTamper === false ? "antiTamperOffBadge" : "antiTamperOnBadge")}` +
    (s.allowedPlaceId ? ` / ${t("metaPlaceId", { id: s.allowedPlaceId })}` : "") +
    (s.contextPlaceId ? ` / ${t("metaContextPlaceId", { id: s.contextPlaceId })}` : "")
  );
}

async function openDetail(scriptId) {
  try {
    const data = await api(`/api/scripts/${scriptId}`);
    const s = data.script;
    editingScriptId = scriptId;
    $("scriptDetailPanel").classList.remove("hidden");
    $("detailMeta").textContent = detailMetaText(s, false);
    $("detailSecret").value = s.secretCode || "";
    if (s.keyless && s.distributionSnippet) {
      $("detailSnippetArea").classList.remove("hidden");
      $("detailSnippetNote").classList.add("hidden");
      $("detailSnippet").value = s.distributionSnippet;
    } else {
      $("detailSnippetArea").classList.add("hidden");
      $("detailSnippetNote").classList.remove("hidden");
    }
    $("editScriptName").value = s.name;
    $("editScriptPreset").value = s.preset === "performance" ? "performance" : "maximum";
    $("editScriptKeyless").checked = Boolean(s.keyless);
    $("editScriptPlaceId").value = s.allowedPlaceId ? String(s.allowedPlaceId) : "";
    $("editScriptContextPlaceId").value = s.contextPlaceId ? String(s.contextPlaceId) : "";
    $("editScriptAntiTamper").checked = s.antiTamper !== false;
    $("editScriptStoreSource").checked = s.storeSource === true;
    setScriptFieldCode("editScriptCode", s.source || "");
    $("rawKeysArea").classList.add("hidden");
    setStatusTo($("detailStatus"), "");
    renderKeys(s.keys || []);
    $("scriptDetailPanel").scrollIntoView({ behavior: "smooth" });
  } catch (err) {
    setStatusTo($("scriptStatus"), t("statusError", { msg: err.message }), "error");
  }
}

async function saveScript() {
  if (!editingScriptId) return;
  setStatusTo($("detailStatus"), t("savingStatus"));
  try {
    const data = await api(`/api/scripts/${editingScriptId}`, {
      method: "PUT",
      body: JSON.stringify({
        name: $("editScriptName").value,
        code: getScriptFieldCode("editScriptCode"),
        keyless: $("editScriptKeyless").checked,
        allowedPlaceId: placeIdInputValue($("editScriptPlaceId")),
        contextPlaceId: placeIdInputValue($("editScriptContextPlaceId")),
        antiTamper: $("editScriptAntiTamper").checked,
        storeSource: $("editScriptStoreSource").checked,
        preset: $("editScriptPreset").value,
      }),
    });
    setStatusTo($("detailStatus"), t("savedStatus", { version: data.script.version }), "ok");
    $("detailMeta").textContent = detailMetaText(data.script, true);
    renderKeys(data.script.keys || []);
    loadMyScripts();
  } catch (err) {
    setStatusTo($("detailStatus"), t("statusError", { msg: err.message }), "error");
  }
}

function renderKeys(keys) {
  const list = $("keyList");
  list.innerHTML = "";
  if (!keys.length) {
    list.innerHTML = `<p class="muted">${t("keysEmpty")}</p>`;
    return;
  }
  for (const k of keys) {
    const item = document.createElement("div");
    item.className = "script-item";
    const left = document.createElement("span");
    left.innerHTML =
      `<code>${k.prefix}…</code> / ${t("keyLineStatus", { status: k.status })}` +
      (k.redeemedByName ? ` / ${t("keyRedeemedBy", { name: escapeHtml(k.redeemedByName) })}` : "") +
      ` / ${k.hwidBound ? t("keyHwidBound", { masked: k.hwidMasked }) : t("keyHwidUnbound")}` +
      ` / ${k.userBound ? t("keyUserBound", { name: escapeHtml(k.boundUserName || ""), id: escapeHtml(String(k.boundUserId || "")) }) : t("keyUserUnbound")}` +
      (k.verifiedUserName ? ` / ${t("keyVerified", { name: escapeHtml(k.verifiedUserName) })}` : "") +
      ` / ${t("keyDeliveryFails", { n: k.deliveryFailCount || 0 })}` +
      ` / ${t("keyAttestFails", { n: k.attestFailCount || 0 })}` +
      (k.deliveryLocked ? ` / <span class="revoked">${t("keyDeliveryLocked", { date: fmtDate(k.deliveryLockedUntil) })}</span>` : "") +
      ` / ${t("keyRunsIssued", { runs: k.executionCount, date: fmtDate(k.createdAt) })}` +
      (k.expiresAt ? ` / ${t("keyExpires", { date: fmtDate(k.expiresAt) })}` : ` / ${t("keyNoExpiry")}`);
    item.appendChild(left);
    const actions = document.createElement("div");
    actions.className = "actions";
    const reset = document.createElement("button");
    reset.className = "btn ghost";
    reset.textContent = t("keyResetBtn");
    reset.onclick = async () => {
      await api(`/api/scripts/${editingScriptId}/keys/${k.id}/reset-hwid`, { method: "POST" });
      openDetailKeepRaw();
    };
    actions.appendChild(reset);
    if (k.status !== "revoked") {
      const revoke = document.createElement("button");
      revoke.className = "btn danger";
      revoke.textContent = t("keyRevokeBtn");
      revoke.onclick = async () => {
        if (!confirm(t("keyRevokeConfirm"))) return;
        await api(`/api/scripts/${editingScriptId}/keys/${k.id}/revoke`, { method: "POST" });
        openDetailKeepRaw();
      };
      actions.appendChild(revoke);
    }
    item.appendChild(actions);
    list.appendChild(item);
  }
}

function escapeHtml(s) {
  const div = document.createElement("div");
  div.textContent = String(s ?? "");
  return div.innerHTML;
}

async function createKeys() {
  if (!editingScriptId) return;
  const body = { count: Number($("keyCountInput").value || 1) };
  const exp = $("keyExpiresInput").value;
  if (exp) body.expiresInDays = Number(exp);
  try {
    const data = await api(`/api/scripts/${editingScriptId}/keys`, {
      method: "POST",
      body: JSON.stringify(body),
    });
    $("rawKeysText").value = data.keys.map((k) => k.rawKey).join("\n");
    $("rawKeysArea").classList.remove("hidden");
    openDetailKeepRaw();
    setStatusTo($("detailStatus"), t("keysCreated", { n: data.keys.length }), "ok");
  } catch (err) {
    setStatusTo($("detailStatus"), t("statusError", { msg: err.message }), "error");
  }
}

async function openDetailKeepRaw() {
  const data = await api(`/api/scripts/${editingScriptId}/keys`);
  renderKeys(data.keys || []);
  loadMyScripts();
}

function editorQualifies() {
  if (!window.matchMedia) return false;
  const landscape = window.matchMedia("(orientation: landscape)").matches;
  if (!landscape) return false;
  const fine = window.matchMedia("(pointer: fine) and (hover: hover)").matches;
  if (fine && window.innerWidth >= 900) return true;
  const coarse = window.matchMedia("(pointer: coarse)").matches;
  if (coarse && window.innerWidth >= 1024) return true;
  return false;
}
function loadEditorAssets() {
  return new Promise((resolve, reject) => {
    const css = document.createElement("link");
    css.rel = "stylesheet";
    css.href = "/editor/codemirror.css?v=1";
    css.onload = () => {
      const js = document.createElement("script");
      js.src = "/editor/codemirror.min.js?v=1";
      js.onload = () => (window.CodeMirror ? resolve() : reject(new Error("no CodeMirror")));
      js.onerror = reject;
      document.head.appendChild(js);
    };
    css.onerror = reject;
    document.head.appendChild(css);
  });
}
function activateEditor() {
  if (codeEditor || editorLoading || editorFailed) return;
  editorLoading = true;
  loadEditorAssets()
    .then(() => {
      editorLoading = false;
      if (!editorQualifies() || codeEditor) return;
      const ta = $("inputCode");
      const gutter = $("inputGutter");

      if (!largeInput) ta.value = getInputCode();
      codeEditor = window.CodeMirror.fromTextArea(ta, {
        mode: "lua",
        theme: "dt",
        lineNumbers: true,
        indentUnit: 4,
        tabSize: 4,
        indentWithTabs: false,
        smartIndent: true,
        matchBrackets: true,
        autoCloseBrackets: true,
        lineWrapping: false,
        dragDrop: false,
        placeholder: ta.placeholder || "",
        readOnly: largeInput ? "nocursor" : false,
        viewportMargin: 40,
      });
      if (gutter) gutter.style.display = "none";
      codeEditor.on("beforeChange", (cm, change) => {
        if (largeInput || largeInputEditingFull) return;
        const inserted = change.text.join("\n").length;
        if (change.origin === "paste" && cm.getValue().length + inserted > LARGE_CODE_CHARS) {
          change.cancel();
          const from = cm.indexFromPos(change.from);
          const to = cm.indexFromPos(change.to);
          const cur = cm.getValue();
          setInputCode(cur.slice(0, from) + change.text.join("\n") + cur.slice(to));
        }
      });
      let statsQueued = false;
      let statsTimer = 0;
      codeEditor.on("change", (cm) => {
        if (largeInputEditingFull) {

          clearTimeout(statsTimer);
          statsTimer = setTimeout(updateStats, 500);
          return;
        }
        if (!largeInput && cm.getValue().length > LARGE_CODE_CHARS) {
          setInputCode(cm.getValue());
          return;
        }
        if (statsQueued) return;
        statsQueued = true;
        requestAnimationFrame(() => {
          statsQueued = false;
          updateStats();
        });
      });
      updateStats();
    })
    .catch(() => {

      editorLoading = false;
      editorFailed = true;
      codeEditor = null;
    });
}
function deactivateEditor() {
  if (!codeEditor) return;
  const ta = $("inputCode");
  const value = largeInput ? ta.value : codeEditor.getValue();
  codeEditor.toTextArea();
  codeEditor = null;
  ta.value = value;
  ta.readOnly = !!largeInput;
  const gutter = $("inputGutter");
  if (gutter) gutter.style.display = "";
  syncGutter._shown = undefined;
  updateStats();
  syncGutter();
}
function refreshEditorMode() {
  if (editorQualifies()) activateEditor();
  else deactivateEditor();
}
function setupEditorWatch() {
  refreshEditorMode();
  let timer = 0;
  const onResize = () => {
    clearTimeout(timer);
    timer = setTimeout(refreshEditorMode, 200);
  };
  window.addEventListener("resize", onResize);
  window.addEventListener("orientationchange", onResize);
}

const PAGE_SECTIONS = {
  "/": ["top", "about"],
  "/tool": ["tool"],
  "/library": ["library"],
  "/platforms": ["platforms"],
  "/pricing": ["pricing"],
  "/trust": ["trust"],
  "/how": ["how"],
};
function applyPage() {
  const hashPage = { "#tool": "/tool", "#library": "/library", "#platforms": "/platforms", "#pricing": "/pricing", "#trust": "/trust", "#how": "/how" }[location.hash];
  if (hashPage && location.pathname === "/") {
    location.replace(hashPage);
    return;
  }
  const path = PAGE_SECTIONS[location.pathname] ? location.pathname : "/";
  const show = new Set(PAGE_SECTIONS[path]);
  for (const id of ["top", "tool", "library", "trust", "how", "platforms", "pricing", "about"]) {
    const el = document.getElementById(id);
    if (el) el.classList.toggle("hidden", !show.has(id));
  }
  const gate = document.getElementById("loginGate");
  if (gate) gate.hidden = !(path === "/tool" || path === "/library") || Boolean(document.getElementById("tool"));
  document.querySelectorAll(".rail nav a, .topnav a, .mobile-drawer a").forEach((a) => {
    a.classList.toggle("active", a.getAttribute("href") === path);
  });
  const btn = document.getElementById("menuBtn");
  const drawer = document.getElementById("mobileDrawer");
  if (btn && drawer && !btn.dataset.bound) {
    btn.dataset.bound = "1";
    btn.onclick = () => {
      const open = drawer.classList.toggle("hidden") === false;
      drawer.hidden = !open;
      btn.setAttribute("aria-expanded", String(open));
    };
    drawer.querySelectorAll("a").forEach((a) => a.addEventListener("click", () => {
      drawer.classList.add("hidden");
      drawer.hidden = true;
      btn.setAttribute("aria-expanded", "false");
    }));
  }
}

document.addEventListener("DOMContentLoaded", () => {
  applyPage();
  $("inputCode").value = SAMPLE;
  $("newScriptCode").value = SAMPLE;
  applyI18n();
  if (lang !== "en") loadLang(lang).then(() => { applyI18n(); refreshAuth(); });
  setupEditorWatch();
  refreshAuth();
  handleEmailLanding();

  buildLangMenus();

  let statsQueued = false;
  let statsTimer = 0;
  $("inputCode").addEventListener("input", () => {
    if (!largeInput && !largeInputEditingFull && $("inputCode").value.length > LARGE_CODE_CHARS) {
      setInputCode($("inputCode").value);
      return;
    }
    if ($("inputCode").value.length > LARGE_CODE_CHARS) {
      clearTimeout(statsTimer);
      statsTimer = setTimeout(() => {
        updateStats();
        syncGutter();
        updateFlow();
      }, 400);
      return;
    }
    if (statsQueued) return;
    statsQueued = true;
    requestAnimationFrame(() => {
      statsQueued = false;
      updateStats();
      syncGutter();
      updateFlow();
    });
  });
  $("inputCode").addEventListener("paste", (e) => {
    const pasted = e.clipboardData && e.clipboardData.getData("text");
    if (!pasted) return;
    const ta = $("inputCode");
    if (largeInput) {
      e.preventDefault();
      setInputCode(largeInput.code + pasted, largeInput.name);
      return;
    }
    if (!largeInputEditingFull && ta.value.length + pasted.length > LARGE_CODE_CHARS) {
      e.preventDefault();
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      setInputCode(ta.value.slice(0, start) + pasted + ta.value.slice(end));
    }
  });
  if ($("editAnywayBtn")) {
    $("editAnywayBtn").onclick = () => {
      if (!largeInput) return;
      const code = largeInput.code;
      largeInput = null;
      largeInputEditingFull = true;
      const ta = $("inputCode");
      ta.readOnly = false;
      ta.value = code;
      if (codeEditor) {
        codeEditor.setOption("readOnly", false);
        codeEditor.setValue(code);
      }
      $("largeInputBar").classList.add("hidden");
      updateStats();
      syncGutter();
    };
  }
  $("inputCode").addEventListener("scroll", syncGutter);
  $("sampleBtn").onclick = loadSampleAndGuide;
  const heroSample = $("heroSampleCta");
  if (heroSample) heroSample.onclick = loadSampleAndGuide;
  if ($("tabYourCode")) $("tabYourCode").onclick = () => setToolTab("own");
  if ($("tabSample")) $("tabSample").onclick = () => setToolTab("sample");
  if ($("sampleObfuscateBtn")) $("sampleObfuscateBtn").onclick = doSampleObfuscate;
  if ($("sampleCopyBtn")) $("sampleCopyBtn").onclick = () =>
    copyText($("sampleOutput").value, $("sampleStatus"), t("copiedOutput"), $("sampleCopyBtn"));
  if ($("sampleDownloadBtn")) $("sampleDownloadBtn").onclick = () =>
    downloadText("obfuscated.txt", $("sampleOutput").value);
  const heroPrimary = $("heroPrimaryCta");
  if (heroPrimary) heroPrimary.onclick = () => {
    if (currentUser) {

      location.href = "/tool";
      return;
    }
    window.scrollTo({ top: 0, behavior: "smooth" });
    const area = $("authArea");
    if (area) {
      area.classList.add("auth-flash");
      setTimeout(() => area.classList.remove("auth-flash"), 2400);
      area.querySelector("a,button")?.focus();
    }
  };
  $("clearBtn").onclick = () => {
    setInputCode("");
    flashEditor();
  };
  const loadInputFile = async (file) => {
    if (!file) return;
    if (file.size > maxSourceBytes) {
      setStatus(t("fileTooBig", { limit: fmtLimit(maxSourceBytes) }), "error");
      return;
    }
    setInputCode(await file.text(), file.name);
    flashEditor();
    setStatus(t("fileLoaded", { name: file.name }), "ok");
  };
  $("fileInput").addEventListener("change", async (e) => {
    await loadInputFile(e.target.files[0]);
    e.target.value = "";
  });

  const toolPanel = $("tool");
  if (toolPanel) {
    ["dragenter", "dragover"].forEach((ev) =>
      toolPanel.addEventListener(ev, (e) => {
        e.preventDefault();
        toolPanel.classList.add("dragging");
      })
    );
    ["dragleave", "drop"].forEach((ev) =>
      toolPanel.addEventListener(ev, (e) => {
        e.preventDefault();
        toolPanel.classList.remove("dragging");
      })
    );
    toolPanel.addEventListener("drop", async (e) => {
      const file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      await loadInputFile(file);
    });
  }
  $("obfuscateBtn").onclick = doObfuscate;
  $("validateBtn").onclick = async () => {
    startProcessing();
    try {
      const data = await api("/api/validate", {
        method: "POST",
        body: JSON.stringify({ code: getInputCode() }),
      });
      const ok = data.valid !== false && !(data.errors && data.errors.length);
      setStatus(ok ? t("validateOk") : t("validateErr", { errors: JSON.stringify(data.errors || data) }), ok ? "ok" : "error");
      if (ok) completeProcessing();
      else failProcessing();
    } catch (err) {
      setStatus(t("statusError", { msg: err.message }), "error");
      failProcessing();
    }
  };
  $("copyBtn").onclick = () => copyText(hudFinalOutput || $("outputCode").value, $("outputStatus") || $("statusMsg"), t("copiedOutput"), $("copyBtn"));
  $("downloadBtn").onclick = () => downloadText("obfuscated.txt", hudFinalOutput || $("outputCode").value);

  setupScriptField("newScriptCode");
  setupScriptField("editScriptCode");
  $("createScriptBtn").onclick = createScript;
  if ($("createApiKeyBtn")) $("createApiKeyBtn").onclick = createApiKeyFromUi;
  $("reloadFilesBtn").onclick = loadMyFiles;
  $("closeDetailBtn").onclick = closeDetail;
  $("saveScriptBtn").onclick = saveScript;
  $("createKeysBtn").onclick = createKeys;
  $("copyRawKeysBtn").onclick = () => copyText($("rawKeysText").value, $("detailStatus"), t("copiedKeys"), $("copyRawKeysBtn"));
  $("downloadRawKeysBtn").onclick = () => downloadText("sk-keys.txt", $("rawKeysText").value);
  $("copySecretBtn").onclick = () => copyText($("detailSecret").value, $("detailStatus"), t("copiedSecret"), $("copySecretBtn"));
  $("copySnippetBtn").onclick = () => copyText($("detailSnippet").value, $("detailStatus"), t("copiedSnippet"), $("copySnippetBtn"));
});

async function loadMyFiles() {
  const list = $("fileList");
  if (!list || !currentUser) return;
  try {
    const data = await api("/api/files/mine");
    list.innerHTML = "";
    if (!data.files.length) {
      list.innerHTML = `<p class="muted">${t("filesEmpty")}</p>`;
      return;
    }
    for (const f of data.files) {
      const row = document.createElement("div");
      row.className = "script-row";
      const label = document.createElement("span");
      label.textContent = t("fileLine", {
        id: f.fileId,
        state: f.revoked ? t("fileStateRevoked") : t("fileStateActive"),
        n: f.fetchCount || 0,
        hwid: f.bindHwid ? t("fileHwidSuffix") : "",
        date: String(f.createdAt || "").slice(0, 10),
      });
      row.appendChild(label);
      if (!f.revoked) {
        const btn = document.createElement("button");
        btn.className = "btn ghost";
        btn.type = "button";
        btn.textContent = t("revokeKeyBtn");
        btn.onclick = async () => {
          btn.disabled = true;
          try {
            await api(`/api/files/${f.fileId}/revoke`, { method: "POST", body: "{}" });
            loadMyFiles();
          } catch (err) {
            btn.disabled = false;
            alert(t("statusError", { msg: err.message }));
          }
        };
        row.appendChild(btn);
      }
      list.appendChild(row);
    }
  } catch {

  }
}

const hudReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
let hudFinalOutput = "";
let hudDecoding = false;
let hudProgressTimer = null;
let hudProgressValue = 0;

const HUD_ACCENTS = { luau: "#178a5f", lua54: "#3157d5", lua51: "#b96a1e", luajit: "#b03a78", fxlua: "#b96a1e" };
const HUD_TARGET_BY_BUTTON = { luau: "luau", lua54: "lua54", lua51: "lua51", luajit: "luajit", fivem: "fxlua" };
const HUD_BUTTON_BY_TARGET = { luau: "luau", lua54: "lua54", lua51: "lua51", luajit: "luajit", fxlua: "fivem" };

function syncHudControls() {
  const targetSelect = $("targetSelect");
  if (targetSelect) {
    const buttonValue = HUD_BUTTON_BY_TARGET[targetSelect.value] || "luau";
    document.querySelectorAll(".target[data-target]").forEach((btn) => {
      btn.setAttribute("aria-checked", String(btn.getAttribute("data-target") === buttonValue));
    });
    const accent = HUD_ACCENTS[targetSelect.value];
    if (accent) document.documentElement.style.setProperty("--accent", accent);
    const note = $("targetNote");
    if (note) note.hidden = targetSelect.value === "luau";
    const atCheck = $("antiTamperCheck");
    if (atCheck) atCheck.disabled = targetSelect.value !== "luau";
  }
  const presetSelect = $("presetSelect");
  if (presetSelect) {
    document.querySelectorAll("#presetSeg button[data-preset]").forEach((btn) => {
      btn.setAttribute("aria-pressed", String(btn.getAttribute("data-preset") === presetSelect.value));
    });
  }
  const hwidCheck = $("bindHwidCheck");
  const hwidSwitch = $("hwidSwitch");
  if (hwidCheck && hwidSwitch) hwidSwitch.setAttribute("aria-checked", String(hwidCheck.checked));
}

function syncGutter() {
  const input = $("inputCode");
  const gutter = $("inputGutter");
  if (!input || !gutter) return;
  if (codeEditor) return;

  let count = 1;
  let idx = -1;
  const val = input.value;
  while (count <= 2000 && (idx = val.indexOf("\n", idx + 1)) !== -1) count++;
  const shown = Math.min(count, 2000);
  if (syncGutter._shown === shown) {
    gutter.scrollTop = input.scrollTop;
    return;
  }
  syncGutter._shown = shown;
  let text = "";
  for (let i = 1; i <= shown; i++) text += (i > 1 ? "\n" : "") + i;
  if (gutter.textContent !== text) gutter.textContent = text;
  gutter.scrollTop = input.scrollTop;
}

function flashEditor() {
  if (hudReduced) return;
  const editor = document.querySelector("#tool .editor-shell");
  if (!editor) return;
  editor.classList.remove("flash");
  void editor.offsetWidth;
  editor.classList.add("flash");
}

function setHudProgress(value) {
  hudProgressValue = value;
  const bar = $("obfuscateProgressBar");
  if (bar) bar.style.width = `${value}%`;
}

function startProcessing() {
  const tool = $("tool");
  const progress = $("obfuscateProgress");
  if (tool) tool.classList.add("processing");
  if (tool) tool.classList.remove("error-flash");
  if (progress) progress.classList.add("on");
  setHudProgress(8);
  if (hudProgressTimer) clearInterval(hudProgressTimer);
  if (!hudReduced) {
    hudProgressTimer = setInterval(() => {

      const next = hudProgressValue + Math.max(1, (92 - hudProgressValue) * 0.14);
      setHudProgress(Math.min(92, next));
    }, 180);
  }
}

function stopHudProgress(complete) {
  if (hudProgressTimer) {
    clearInterval(hudProgressTimer);
    hudProgressTimer = null;
  }
  const tool = $("tool");
  const progress = $("obfuscateProgress");
  if (tool) tool.classList.remove("processing");
  if (complete) {
    setHudProgress(100);
    setTimeout(() => {
      if (progress) progress.classList.remove("on");
      setHudProgress(0);
    }, hudReduced ? 0 : 650);
  } else {
    if (progress) progress.classList.remove("on");
    setHudProgress(0);
  }
}

function completeProcessing() {
  stopHudProgress(true);
}

function failProcessing() {
  stopHudProgress(false);
  const tool = $("tool");
  if (tool && !hudReduced) {
    tool.classList.remove("error-flash");
    void tool.offsetWidth;
    tool.classList.add("error-flash");
  }
}

function decodeOutput(finalText) {
  hudFinalOutput = finalText;
  const hasOutput = Boolean(finalText);
  if ($("copyBtn")) $("copyBtn").disabled = !hasOutput;
  if ($("downloadBtn")) $("downloadBtn").disabled = !hasOutput;
  if (hasOutput && $("outputStatus")) setStatusTo($("outputStatus"), "", "");
  hudOutputBytes = bytes(finalText);
  const output = $("outputCode");
  const panel = $("outputPanel");
  if (!output) return;
  if (panel && !hudReduced) {
    panel.classList.remove("flash");
    void panel.offsetWidth;
    panel.classList.add("flash");
  }
  if (hudReduced || !finalText || finalText.length > 20000) {
    hudDecoding = false;

    output.value = finalText.length > 20000
      ? finalText.slice(0, 20000) + t("outputPreviewNote", {
          shown: (20000).toLocaleString(locale()),
          total: finalText.length.toLocaleString(locale()),
        })
      : finalText;
    output.classList.remove("decoding");
    updateStats();
    return;
  }
  hudDecoding = true;
  output.classList.add("decoding");
  const chars = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=<>#$%&*";

  const animatedLength = Math.min(finalText.length, 9000);
  const animated = finalText.slice(0, animatedLength);
  const rest = finalText.slice(animatedLength);
  const start = performance.now();
  const duration = Math.min(1250, 420 + animatedLength * 0.09);
  const frame = (now) => {
    const p = Math.min(1, (now - start) / duration);
    const reveal = Math.floor(animatedLength * (1 - Math.pow(1 - p, 3)));
    let text = animated.slice(0, reveal);
    for (let i = reveal; i < animatedLength; i++) {
      const ch = animated[i];
      text += ch === "\n" || ch === " " || ch === "\t" ? ch : chars[(Math.random() * chars.length) | 0];
    }
    output.value = text + rest;
    if (p < 1) {
      requestAnimationFrame(frame);
    } else {
      output.value = hudFinalOutput;
      output.classList.remove("decoding");
      hudDecoding = false;
      updateStats();
    }
  };
  requestAnimationFrame(frame);
  updateStats();
}

function markCopied(btn) {
  if (!btn || hudReduced) return;
  btn.classList.remove("copied");
  void btn.offsetWidth;
  btn.classList.add("copied");
  setTimeout(() => btn.classList.remove("copied"), 1600);
}

document.addEventListener("DOMContentLoaded", () => {

  const revealEls = document.querySelectorAll("#library, #about, .lib-grid .panel, .about-grid .panel, .faq");
  revealEls.forEach((el) => el.classList.add("reveal"));
  if (hudReduced || !("IntersectionObserver" in window)) {
    revealEls.forEach((el) => el.classList.add("in"));
  } else {
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) {
          entry.target.classList.add("in");
          observer.unobserve(entry.target);
        }
      }
    }, { threshold: 0.08, rootMargin: "0px 0px -6% 0px" });
    revealEls.forEach((el) => observer.observe(el));
  }

  document.querySelectorAll(".target[data-target]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const value = HUD_TARGET_BY_BUTTON[btn.getAttribute("data-target")];
      const select = $("targetSelect");
      if (!value || !select) return;
      select.value = value;
      select.dispatchEvent(new Event("change", { bubbles: true }));
      syncHudControls();
      const node = btn.querySelector(".node");
      if (node && !hudReduced) {
        node.classList.remove("pop");
        void node.offsetWidth;
        node.classList.add("pop");
      }
    });
  });
  if ($("targetSelect")) $("targetSelect").addEventListener("change", syncHudControls);
  document.querySelectorAll("#presetSeg button[data-preset]").forEach((btn) => {
    btn.addEventListener("click", () => {
      const select = $("presetSelect");
      if (!select) return;
      select.value = btn.getAttribute("data-preset");
      select.dispatchEvent(new Event("change", { bubbles: true }));
      syncHudControls();
    });
  });
  if ($("presetSelect")) $("presetSelect").addEventListener("change", syncHudControls);
  if ($("hwidSwitch")) {
    $("hwidSwitch").addEventListener("click", () => {
      const check = $("bindHwidCheck");
      if (!check) return;
      check.checked = !check.checked;
      check.dispatchEvent(new Event("change", { bubbles: true }));
      syncHudControls();
    });
  }
  if ($("bindHwidCheck")) $("bindHwidCheck").addEventListener("change", syncHudControls);

  if (!hudReduced) {
    document.querySelectorAll("details").forEach((details) => {
      const summary = details.querySelector("summary");
      if (!summary) return;
      let busy = false;
      summary.addEventListener("click", (e) => {
        e.preventDefault();
        if (busy) return;
        busy = true;
        const startHeight = details.offsetHeight;
        if (!details.open) {
          details.open = true;
          const endHeight = details.scrollHeight;
          details.style.overflow = "hidden";
          const anim = details.animate(
            [{ height: `${startHeight}px`, opacity: 0.4 }, { height: `${endHeight}px`, opacity: 1 }],
            { duration: 460, easing: "cubic-bezier(.22,1,.36,1)" }
          );
          anim.onfinish = anim.oncancel = () => {
            details.style.overflow = "";
            busy = false;
          };
        } else {
          const endHeight = summary.offsetHeight;
          details.style.overflow = "hidden";
          const anim = details.animate(
            [{ height: `${startHeight}px`, opacity: 1 }, { height: `${endHeight}px`, opacity: 0.5 }],
            { duration: 380, easing: "cubic-bezier(.22,1,.36,1)" }
          );
          anim.onfinish = () => {
            details.open = false;
            details.style.overflow = "";
            busy = false;
          };
          anim.oncancel = () => {
            details.style.overflow = "";
            busy = false;
          };
        }
      });
    });
  }

  syncHudControls();
  syncGutter();
});
