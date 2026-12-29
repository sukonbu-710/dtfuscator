const encoder = new TextEncoder();

function ttlMs(env) {
  const raw = Number.parseInt(env.GATE_TTL_MS || "20000", 10);
  return Number.isFinite(raw) && raw > 0 ? raw : 20000;
}

async function hmacHex(secret, message) {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"],
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(message));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

function isRoblox(req) {
  return /roblox/i.test(req.headers.get("user-agent") || "");
}

function notFound() {
  return new Response("-- Luarmor: not found", {
    status: 404,
    headers: { "content-type": "text/plain" },
  });
}

function text(body) {
  return new Response(body, { headers: { "content-type": "text/plain" } });
}

async function issueGate(env, ip, credential) {
  const ts = String(Date.now());
  const sig = await hmacHex(env.GATE_SECRET, `${ip}|${ts}|${credential}`);
  return `${ts}.${sig}`;
}

async function verifyGate(env, ip, credential, gate) {
  if (typeof gate !== "string") return false;
  const dot = gate.indexOf(".");
  if (dot <= 0) return false;
  const ts = gate.slice(0, dot);
  const sig = gate.slice(dot + 1);
  if (!/^\d{10,16}$/.test(ts) || !/^[0-9a-f]{64}$/.test(sig)) return false;
  const tsNum = Number(ts);
  const now = Date.now();
  if (now - tsNum > ttlMs(env) || tsNum - now > 5000) return false;
  const expected = await hmacHex(env.GATE_SECRET, `${ip}|${ts}|${credential}`);
  if (expected.length !== sig.length) return false;
  let diff = 0;
  for (let i = 0; i < sig.length; i++) diff |= sig.charCodeAt(i) ^ expected.charCodeAt(i);
  return diff === 0;
}

async function proxyToOrigin(env, req, url) {
  const origin = String(env.ORIGIN_BASE || "").replace(/\/+$/, "");
  if (!origin) return text("--SKERROR: verification failed");
  const target = origin + url.pathname + url.search;
  const headers = new Headers();
  headers.set("user-agent", req.headers.get("user-agent") || "");
  headers.set("x-sk-worker-secret", env.WORKER_SHARED_SECRET || "");
  const cfIp = req.headers.get("cf-connecting-ip") || "";
  if (cfIp) headers.set("cf-connecting-ip", cfIp);
  const res = await fetch(target, { method: "GET", headers, redirect: "manual" });
  const body = await res.text();
  return new Response(body, {
    status: res.status,
    headers: { "content-type": res.headers.get("content-type") || "text/plain" },
  });
}

export default {
  async fetch(req, env) {
    if (req.method !== "GET") return notFound();
    if (!isRoblox(req)) return notFound();
    const secretOk = (v) => typeof v === "string" && v.length >= 16 &&
      !/^(.)\1{7,}$/.test(v.trim()) && !/^change[-_ ]?me/i.test(v.trim()) &&
      !/^your[-_ ]/i.test(v.trim()) && !/^example/i.test(v.trim()) &&
      !/^placeholder/i.test(v.trim());
    if (!secretOk(env.GATE_SECRET) || !secretOk(env.WORKER_SHARED_SECRET) || !env.ORIGIN_BASE) {
      return text("--SKERROR: verification failed");
    }
    const url = new URL(req.url);
    const ip = req.headers.get("cf-connecting-ip") || "";

    if (url.pathname === "/sk-probe") {
      const ts = url.searchParams.get("ts") || "";
      if (!/^\d{10,16}$/.test(ts)) return notFound();
      if (Math.abs(Date.now() - Number(ts)) > 30000) return notFound();
      const sig = await hmacHex(env.GATE_SECRET, `probe|${ts}`);
      return text(`--SKPROBE:${ts}.${sig}`);
    }

    if (url.pathname === "/sk-gate") {
      const key = (url.searchParams.get("key") || "").trim();
      if (!key) return text("--SKERROR: verification failed");
      return text(`--SKGATE:${await issueGate(env, ip, key)}`);
    }

    if (url.pathname === "/api/loader/ticket") {

      const key = (url.searchParams.get("key") || "").trim();
      const gate = url.searchParams.get("gate") || "";
      if (!key || !(await verifyGate(env, ip, key, gate))) {
        return text("--SKERROR: verification failed");
      }
      return proxyToOrigin(env, req, url);
    }

    if (url.pathname.startsWith("/x/")) {
      return proxyToOrigin(env, req, url);
    }

    return notFound();
  },
};
