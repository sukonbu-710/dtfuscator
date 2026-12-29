import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { genSource } from "./gen.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-large-test-"));

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(file, timeoutMs = 300000) {
  try {
    const out = execFileSync(LUAU, [file], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { ok: true, out };
  } catch (e) {
    return { ok: false, out: (e.stdout || "") + "\n" + String(e.stderr || "").split("\n").slice(0, 3).join("\n") };
  }
}

{
  const code = `
    const m = await import(${JSON.stringify(join(root, "shared", "limits.js"))});
    console.log(JSON.stringify({
      max: m.MAX_SOURCE_BYTES,
      fmtMB: m.formatSourceLimit(1048576),
      fmt5MB: m.formatSourceLimit(5242880),
      fmtKB: m.formatSourceLimit(200 * 1024),
      msg: m.codeTooLargeMessage(),
      within: m.isWithinSourceLimit(5242880),
      over: m.isWithinSourceLimit(5242881),
    }));`;
  const env = { ...process.env };
  delete env.MAX_SOURCE_BYTES;
  const out = execFileSync(process.execPath, ["--input-type=module", "-e", code], { encoding: "utf8", env });
  const v = JSON.parse(out.trim().split("\n").pop());
  check("limits default is 5MB", v.max === 5242880, `max=${v.max}`);
  check("limits format", v.fmtMB === "1MB" && v.fmt5MB === "5MB" && v.fmtKB === "200KB", `${v.fmtMB}/${v.fmt5MB}/${v.fmtKB}`);
  check("limits message mentions limit", v.msg.includes("上限5MB"), v.msg);
  check("limits boundary", v.within === true && v.over === false);
}

const src = genSource(300_000, 42);
const srcBytes = Buffer.byteLength(src, "utf8");
const srcPath = join(work, "big.lua");
writeFileSync(srcPath, src);
const orig = runLuau(srcPath);
check("original executes", orig.ok, orig.out.slice(0, 120));
{
  const { obfuscateRaw, stripEngineWatermark, addWatermark } = await import(join(root, "shared", "obfuscate.js"));
  const { resolveOptions } = await import(join(root, "shared", "presets.js"));
  let wrapped = null;
  try {
    const { options } = resolveOptions({});
    wrapped = addWatermark(stripEngineWatermark(obfuscateRaw(src, options)));
  } catch (e) {
    check("300KB generation", false, e.message);
  }
  if (wrapped) {
    const obfPath = join(work, "big_obf.lua");
    writeFileSync(obfPath, wrapped);
    const run = runLuau(obfPath);
    check("300KB obfuscated executes & digest matches", run.ok && run.out === orig.out,
      run.ok ? `in=${srcBytes}B out=${Buffer.byteLength(wrapped)}B` : run.out.slice(0, 160));

    check("300KB standalone size <= 6MB", Buffer.byteLength(wrapped) <= 6 * 1024 * 1024,
      `bytes=${Buffer.byteLength(wrapped)}`);
  }
}

const PORT = 3419;
const BASE = `http://127.0.0.1:${PORT}`;
const dataRoot = mkdtempSync(join(tmpdir(), "sk-large-data-"));
const env = {
  ...process.env,
  PORT: String(PORT),
  SK_DATA_DIR: join(dataRoot, "scripts"),
  ALLOW_DEMO_LOGIN: "true",
  BASE_URL: BASE,
  SESSION_SECRET: "large-test-session",
  SK_KEY_SECRET: "large-test-key-0123456789",
  BOT_API_TOKEN: "large-test-bot-token",
};
delete env.MAX_SOURCE_BYTES;
const server = spawn("node", ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
let serverLog = "";
server.stdout.on("data", (d) => (serverLog += d));
server.stderr.on("data", (d) => (serverLog += d));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
try {
  let status = null;
  for (let i = 0; i < 60 && !status; i++) {
    try { const r = await fetch(`${BASE}/api/status`); if (r.ok) status = await r.json(); } catch {}
    if (!status) await sleep(250);
  }
  check("server up & status.maxCodeBytes = 5MB", status && status.maxCodeBytes === 5242880,
    status ? `maxCodeBytes=${status.maxCodeBytes}` : serverLog.slice(-300));

  const lr = await fetch(`${BASE}/auth/demo?as=owner`, { redirect: "manual" });
  const cookie = (lr.headers.get("set-cookie") || "").split(";")[0];
  check("demo login", cookie.length > 0);

  const r1 = await fetch(`${BASE}/api/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ code: src }),
  });
  const j1 = await r1.json().catch(() => ({}));
  check("server obfuscate 300KB → 200", r1.status === 200 && j1.stats?.inputBytes === srcBytes,
    `status=${r1.status} inputBytes=${j1.stats?.inputBytes}/${srcBytes} outputBytes=${j1.stats?.outputBytes}`);

  const CAP = 5242880;
  const fillerLine = "--" + "f".repeat(97) + "\n";
  const tail = 'print("BOUNDARY")\n';
  const reps = Math.floor((CAP - 64 - Buffer.byteLength(tail)) / Buffer.byteLength(fillerLine));
  const justUnder = fillerLine.repeat(reps) + tail;
  const juBytes = Buffer.byteLength(justUnder, "utf8");
  const rJu = await fetch(`${BASE}/api/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ code: justUnder }),
  });
  const jJu = await rJu.json().catch(() => ({}));
  check("server just-under-cap (~5MB) → 200", rJu.status === 200 && jJu.stats?.inputBytes === juBytes,
    `status=${rJu.status} inputBytes=${jJu.stats?.inputBytes}/${juBytes} (cap=${CAP})`);

  const over = "--" + "x".repeat(5242880 + 100) + "\nprint(1)\n";
  const r2 = await fetch(`${BASE}/api/obfuscate`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ code: over }),
  });
  const j2 = await r2.json().catch(() => ({}));
  check("server over-cap → 413 with limit message", r2.status === 413 && String(j2.error || "").includes("上限5MB"),
    `status=${r2.status} error=${j2.error}`);

  const r3 = await fetch(`${BASE}/api/scripts`, {
    method: "POST",
    headers: { "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify({ code: src, name: "large-test", keyless: true }),
  });
  const j3 = await r3.json().catch(() => ({}));
  const scriptId = j3.script?.scriptId;
  check("server script create 300KB → 200", r3.status === 200 && Boolean(scriptId), `status=${r3.status}`);

  if (scriptId) {
    const UA = { "User-Agent": "Roblox/WinInet" };
    const rg = await fetch(`${BASE}/api/loader/gate?key=${encodeURIComponent(scriptId)}`, { headers: UA });
    const gate = ((await rg.text()).match(/--SKGATE:(\d+\.[0-9a-f]{64})/) || [])[1] || "";
    const rt = await fetch(`${BASE}/api/loader/ticket?key=${encodeURIComponent(scriptId)}&gate=${encodeURIComponent(gate)}`, { headers: UA });
    const ticketText = await rt.text();
    const m = ticketText.match(/--SKTICKET:(\/x\/[0-9a-f]+)/);
    check("ticket issued", Boolean(m), ticketText.slice(0, 80));
    if (m) {

      const { fnv1a32Hex } = await import(join(root, "shared", "hash.js"));
      const { canonicalGeoAttest } = await import(join(root, "shared", "geoattest.js"));
      const chal = (ticketText.match(/--SKCHAL:([0-9a-f]+)/) || [])[1] || "";
      const stamp = (ticketText.match(/--SKSTAMP:([0-9a-f]+)/) || [])[1] || "";
      const proof = fnv1a32Hex(`${chal}||`);
      const q = new URLSearchParams({ hwid: "", uid: "", uname: "", jobId: "", placeId: "", proof, at: "0", stamp, geo: canonicalGeoAttest() });
      const rx = await fetch(`${BASE}${m[1]}?${q}`, { headers: UA });
      const body = await rx.text();

      check("large payload delivery via /x/", rx.status === 200 && body.startsWith("--SKTOKEN:") && Buffer.byteLength(body) <= 6 * 1024 * 1024,
        `status=${rx.status} bytes=${Buffer.byteLength(body)}`);
    }
  }
} finally {
  server.kill("SIGTERM");
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
