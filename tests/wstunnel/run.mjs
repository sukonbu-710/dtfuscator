import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LUAU = process.env.LUAU || "/tmp/luau";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-wstunnel-"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function bootServer(port, extraEnv) {
  const dataRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sk-ws-data-"));
  const env = {
    ...process.env,
    PORT: String(port),
    SK_DATA_DIR: path.join(dataRoot, "scripts"),
    ALLOW_DEMO_LOGIN: "true",
    BASE_URL: `http://127.0.0.1:${port}`,
    SESSION_SECRET: "ws-test-session-secret",
    SK_KEY_SECRET: "ws-test-key-secret",
    BOT_API_TOKEN: "ws-test-bot-token",
    ...extraEnv,
  };
  const server = spawn("node", ["server.js"], { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
  let log = "";
  server.stdout.on("data", (d) => (log += d));
  server.stderr.on("data", (d) => (log += d));
  return { server, log: () => log };
}
async function waitUp(port) {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(`http://127.0.0.1:${port}/api/status`); if (r.ok) return true; } catch {}
    await sleep(250);
  }
  return false;
}

function wsConnect(port, ua) {
  return new Promise((resolve) => {
    const key = randomBytes(16).toString("base64");
    const sock = net.connect(port, "127.0.0.1");
    let buf = Buffer.alloc(0);
    let upgraded = false;
    const frames = [];
    const waiters = [];
    sock.on("connect", () => {
      sock.write(
        `GET /ws-tunnel HTTP/1.1\r\nHost: 127.0.0.1:${port}\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Key: ${key}\r\nSec-WebSocket-Version: 13\r\nUser-Agent: ${ua}\r\n\r\n`
      );
    });
    sock.on("data", (d) => {
      buf = Buffer.concat([buf, d]);
      if (!upgraded) {
        const idx = buf.indexOf("\r\n\r\n");
        if (idx < 0) return;
        const head = buf.slice(0, idx).toString("latin1");
        buf = buf.slice(idx + 4);
        if (!/^HTTP\/1\.1 101/.test(head)) { resolve({ ok: false, head }); sock.destroy(); return; }
        upgraded = true;
        resolve({ ok: true, send, nextFrame, close: () => sock.destroy() });
      }

      for (;;) {
        if (buf.length < 2) return;
        const len0 = buf[1] & 0x7f;
        let off = 2;
        let len = len0;
        if (len0 === 126) { if (buf.length < 4) return; len = buf.readUInt16BE(2); off = 4; }
        else if (len0 === 127) { if (buf.length < 10) return; len = Number(buf.readBigUInt64BE(2)); off = 10; }
        if (buf.length < off + len) return;
        const payload = buf.slice(off, off + len).toString("utf8");
        buf = buf.slice(off + len);
        if (waiters.length) waiters.shift()(payload); else frames.push(payload);
      }
    });
    function send(text) {
      const data = Buffer.from(text, "utf8");
      const mask = randomBytes(4);
      let head;
      if (data.length < 126) { head = Buffer.from([0x81, 0x80 | data.length]); }
      else if (data.length < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 0x80 | 126; head.writeUInt16BE(data.length, 2); }
      else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 0x80 | 127; head.writeBigUInt64BE(BigInt(data.length), 2); }
      const masked = Buffer.from(data);
      for (let i = 0; i < masked.length; i++) masked[i] ^= mask[i % 4];
      sock.write(Buffer.concat([head, mask, masked]));
    }
    function nextFrame(timeoutMs = 5000) {
      if (frames.length) return Promise.resolve(frames.shift());
      return new Promise((res) => {
        const t = setTimeout(() => res(null), timeoutMs);
        waiters.push((v) => { clearTimeout(t); res(v); });
      });
    }
    sock.on("error", () => resolve({ ok: false, head: "socket error" }));
  });
}

{
  const on = bootServer(3431, { WS_TUNNEL_ENABLED: "true" });
  const off = bootServer(3432, {});
  try {
    check("1: server (flag on) up", await waitUp(3431), on.log().slice(-200));
    check("1: server (flag off) up", await waitUp(3432));
    const c = await wsConnect(3431, "Roblox/WinInet");
    check("1: upgrade accepted with Roblox UA", c.ok === true, c.head || "");
    if (c.ok) {
      c.send("1\n/api/loader/gate?key=wstestkey1");
      const f1 = await c.nextFrame();
      check("1: gate request tunneled, SKGATE body returned",
        typeof f1 === "string" && f1.startsWith("1\nok\n--SKGATE:"), JSON.stringify(f1 && f1.slice(0, 60)));
      c.send("2\n/api/scripts");
      const f2 = await c.nextFrame();
      check("1: non-allowlisted path rejected with err", f2 === "2\nerr\n", JSON.stringify(f2));
      c.close();
    }
    const cBad = await wsConnect(3431, "Mozilla/5.0");
    check("1: upgrade rejected for non-Roblox UA", cBad.ok === false, cBad.head ? cBad.head.split("\r\n")[0] : "");
    const cOff = await wsConnect(3432, "Roblox/WinInet");
    check("1: flag off -> upgrade not available", cOff.ok === false, cOff.head ? cOff.head.split("\r\n")[0] : "");
  } finally {
    on.server.kill("SIGKILL");
    off.server.kill("SIGKILL");
  }
}

const MOCK = fs.readFileSync(path.join(ROOT, "tests", "antitamper", "mockenv.lua"), "utf8");
const GSHIM = `
do
    local _origG = _G
    local _side = {}
    _G = setmetatable({}, {
        __index = function(_, k) local v = _side[k] if v ~= nil then return v end return _origG[k] end,
        __newindex = function(_, k, v) _side[k] = v end,
    })
end
`;
function runLuau(source, timeoutMs) {
  return new Promise((resolve) => {
    const file = path.join(TMP, `case-${Math.random().toString(36).slice(2)}.lua`);
    fs.writeFileSync(file, source);
    const child = spawn(LUAU, [file], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.on("error", (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err) }); });
  });
}
const { computeRawOutput, getGuardPackage } = await import(path.join(ROOT, "shared", "obfuscate.js"));
const { generateBootstrapLoader } = await import(path.join(ROOT, "shared", "loader.js"));
const { encryptForDelivery } = await import(path.join(ROOT, "shared", "wrap.js"));
const { newChaChaMaterial } = await import(path.join(ROOT, "shared", "chacha.js"));
const { encryptGuard, guardTicketLines } = await import(path.join(ROOT, "shared", "guard.js"));
const { payloadStamp } = await import(path.join(ROOT, "shared", "stamp.js"));

async function buildWsCase(withSocket) {
  const { raw } = computeRawOutput({ code: 'print("WS_PAYLOAD_RAN")' }, { package: true });
  const token = "WSTOKEN123456789";
  const body = raw + token;
  const material = newChaChaMaterial();
  const enc = encryptForDelivery(body, material, `dtfuscator-delivery-v2|${token}`, { rawBody: true });
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const genc = encryptGuard(getGuardPackage(), localShare, payloadStamp());
  const guardLines = guardTicketLines(genc);
  const ticketText = `--SKTICKET:/x/ws\n--SKKEY:${localShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCHAL:${"ab".repeat(16)}\n--SKSTAMP:${payloadStamp()}\n${guardLines.join("\n")}`;
  const payloadText = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${serverShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n${enc.body}`;
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://bench.test", wsTunnel: true });
  const J = (s) => JSON.stringify(s);
  const fakeWs = withSocket ? `
local _wsRoute = function(p)
    if p:find("/api/loader/gate", 1, true) then return ${J("--SKGATE:1700000000000." + "a".repeat(64))} end
    if p:find("/api/loader/ticket", 1, true) then return ${J(ticketText)} end
    if p:find("/x/ws", 1, true) then return ${J(payloadText)} end
    return nil
end
WebSocket = { connect = function(url)
    local _handlers = {}
    local _sock = {}
    _sock.OnMessage = { Connect = function(self, fn) _handlers[#_handlers + 1] = fn end }
    function _sock:Send(msg)
        local _id, _p = msg:match("^([^\\n]+)\\n(.+)$")
        local _b = _wsRoute(_p)
        local _resp = _id .. "\\n" .. (_b and "ok" or "err") .. "\\n" .. (_b or "")
        for _, _fn in ipairs(_handlers) do _fn(_resp) end
    end
    return _sock
end }
` : "";
  const lua = `${MOCK}
${GSHIM}
local _dead = __AT_HOOKS.regC("httpget", function(self, url) error("transport down") end)
__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "HttpGet", _dead)
${fakeWs}
script_key = "wsscript1"
local _fnB, _errB = loadstring(${J(bootstrap)})
if _fnB and setfenv then setfenv(_fnB, getfenv()) end
if not _fnB then print("BOOTSTRAP_COMPILE_ERROR " .. tostring(_errB)) return end
local _ok, _err = pcall(_fnB)
print("BOOTSTRAP_OK=" .. tostring(_ok) .. " ERR=" .. tostring(_err))
`;
  return runLuau(lua, 120_000);
}
{
  const ok = await buildWsCase(true);
  check("2: HTTP down + WS available -> payload runs via tunnel", ok.stdout.includes("WS_PAYLOAD_RAN"), ok.stdout.slice(0, 240));
  const none = await buildWsCase(false);
  check("2: HTTP down + no WebSocket global -> quiet stop, no payload, no crash",
    !none.stdout.includes("WS_PAYLOAD_RAN") && none.stdout.includes("BOOTSTRAP_OK="), none.stdout.slice(0, 240));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
