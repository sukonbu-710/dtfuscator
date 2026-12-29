import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const dataRoot = mkdtempSync(join(tmpdir(), "sk-secfix-"));
const PORT = 3461;
const BASE = `http://127.0.0.1:${PORT}`;

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

process.env.SK_DATA_DIR = join(dataRoot, "scripts");
process.env.SK_ACCOUNTS_PATH = join(dataRoot, "accounts.json");
process.env.SESSION_SECRET = "secfix-test-session-secret-0123456789";
process.env.SK_KEY_SECRET = "secfix-test-key-secret-0123456789abcdef";
process.env.SK_JOB_QUEUE_MAX = "1";

process.env.SUPABASE_URL = "http://127.0.0.1:9";
process.env.SUPABASE_KEY = "sb_secret_dummy_for_test";

const imp = (p) => import(pathToFileURL(join(root, p)).href);

const db = await imp("shared/db.js");
check("sb_secret_ is service_role", db.supabaseKeyKind("sb_secret_dummy") === "service_role");
check("sb_publishable_ is anon", db.supabaseKeyKind("sb_publishable_dummy") === "anon");
const jwt = (role) =>
  ["x", Buffer.from(JSON.stringify({ role })).toString("base64url"), "y"].join(".");
check("JWT service_role", db.supabaseKeyKind(jwt("service_role")) === "service_role");
check("JWT anon", db.supabaseKeyKind(jwt("anon")) === "anon");
check("empty key unset", db.supabaseKeyKind("") === "unset");

const secrets = await imp("shared/secrets.js");
check("unset secret rejected", secrets.checkSecretValue("").ok === false);
check("example value rejected", secrets.checkSecretValue("change-me-long-random-string-for-session").ok === false);
check("short secret rejected", secrets.checkSecretValue("short").ok === false);
check("strong secret accepted", secrets.checkSecretValue("a".repeat(31) + "b").ok === true);

const store = await imp("shared/store.js");
const rec = store.createLoaderScript({
  ownerDiscordId: "111111111111111111",
  ownerName: "owner",
  name: "secfix-script",
  payload: "-- payload",
  token: "tok",
  preset: "maximum",
});
const other = store.createKeysAuthorized(rec.scriptId, "222222222222222222", { count: 5 });
check("non-owner createKeysAuthorized forbidden", other.ok === false && other.code === "FORBIDDEN");
const own = store.createKeysAuthorized(rec.scriptId, "111111111111111111", { count: 2 });
check("owner createKeysAuthorized ok", own.ok === true && own.rawKeys.length === 2);
const internal = store.createKeysAuthorized(rec.scriptId, "333333333333333333", { count: 1, allowNonOwner: true });
check("explicit internal allowNonOwner ok", internal.ok === true);

const jobs = await imp("shared/jobs.js");
const results = await Promise.allSettled([
  jobs.obfuscate({ code: "print('a')" }),
  jobs.obfuscate({ code: "print('b')" }),
  jobs.obfuscate({ code: "print('c')" }),
]);
const queueFull = results.filter((r) => r.status === "rejected" && r.reason?.code === "QUEUE_FULL").length;
check("job queue cap rejects excess", queueFull >= 1, `QUEUE_FULL x${queueFull}`);

const env = {
  ...process.env,
  PORT: String(PORT),
  BASE_URL: BASE,
  BOT_API_TOKEN: "secfix-bot-token-0123456789abcdef",
  VALIDATE_GUEST_RATE_LIMIT: "2",
  AUTH_IP_RATE_LIMIT: "3",
};
env.SUPABASE_URL = "http://127.0.0.1:9";
env.SUPABASE_KEY = "sb_secret_dummy_for_test";
const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let log = "";
server.stdout.on("data", (d) => (log += d));
server.stderr.on("data", (d) => (log += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let up = false;
for (let i = 0; i < 60 && !up; i++) {
  try {
    const r = await fetch(`${BASE}/api/status`);
    up = r.ok;
  } catch {}
  if (!up) await sleep(250);
}
check("server starts with strong secrets", up, up ? "" : log.slice(-400));

const post = (path, body, headers = {}) =>
  fetch(`${BASE}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...headers },
    body: JSON.stringify(body),
  });

const botHeaders = { "x-bot-api-token": env.BOT_API_TOKEN };
let r = await post("/api/bot/keys/create", { scriptQuery: rec.scriptId, count: 3, actorId: "222222222222222222" }, botHeaders);
check("bot api non-owner key-gen 403", r.status === 403, `status=${r.status}`);
r = await post("/api/bot/keys/create", { scriptQuery: rec.scriptId, count: 3 }, botHeaders);
check("bot api missing actorId 400", r.status === 400, `status=${r.status}`);
r = await post("/api/bot/keys/create", { scriptQuery: rec.scriptId, count: 2, actorId: "111111111111111111" }, botHeaders);
const ownBody = await r.json().catch(() => ({}));
check("bot api owner key-gen 200", r.status === 200 && (ownBody.rawKeys || []).length === 2, `status=${r.status}`);

const vStatuses = [];
for (let i = 0; i < 3; i++) {
  const vr = await post("/api/validate", { code: "print(1)" });
  vStatuses.push(vr.status);
}
check("validate guest rate limit 429 on 3rd", vStatuses[0] === 200 && vStatuses[2] === 429, vStatuses.join(","));

r = await post("/auth/email/register", { email: "secfix@example.com", password: "secfix-password-1" });
check("email register ok (async scrypt)", r.status === 200, `status=${r.status}`);
r = await post("/auth/email/login", { email: "secfix@example.com", password: "secfix-password-1" });
check("email login ok (async scrypt)", r.status === 200, `status=${r.status}`);
r = await post("/auth/email/login", { email: "nobody@example.com", password: "whatever-pass-1" });
check("email login unknown 401", r.status === 401, `status=${r.status}`);
r = await post("/auth/email/login", { email: "other@example.com", password: "whatever-pass-1" });
check("email auth IP limit 429 despite different email", r.status === 429, `status=${r.status}`);

server.kill("SIGTERM");
await sleep(300);

const weak = spawn("node", ["server.js"], {
  cwd: root,
  env: { ...env, PORT: String(PORT + 1), SESSION_SECRET: "change-me-long-random-string-for-session" },
  stdio: ["ignore", "pipe", "pipe"],
});
let weakLog = "";
weak.stdout.on("data", (d) => (weakLog += d));
weak.stderr.on("data", (d) => (weakLog += d));
const weakExit = await Promise.race([
  new Promise((res) => weak.on("exit", (code) => res(code))),
  sleep(8000).then(() => "timeout"),
]);
if (weakExit === "timeout") weak.kill("SIGKILL");
check("weak SESSION_SECRET refuses to start", weakExit !== "timeout" && weakExit !== 0, `exit=${weakExit}`);
check("refusal message is fail-closed", weakLog.includes("fail-closed"));

console.log(failures ? `\n${failures} FAILURE(S)` : "\nALL PASS");
process.exit(failures ? 1 : 0);
