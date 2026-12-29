import { createHash } from "node:crypto";

const WS_GUID = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";
const MAX_MESSAGE_BYTES = 64 * 1024;
const MAX_TUNNELS = 100;
const ALLOWED_PREFIXES = ["/api/loader/", "/x/"];

let activeTunnels = 0;

function acceptKey(key) {
  return createHash("sha1").update(key + WS_GUID).digest("base64");
}

function encodeFrame(payload) {
  const body = Buffer.from(payload, "utf8");
  const len = body.length;
  let head;
  if (len < 126) {
    head = Buffer.from([0x81, len]);
  } else if (len < 65536) {
    head = Buffer.alloc(3);
    head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2);
  } else {
    head = Buffer.alloc(9);
    head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2);
  }
  return Buffer.concat([head, body]);
}

function encodeControl(opcode) {
  return Buffer.from([0x80 | opcode, 0]);
}

export function attachWsTunnel(httpServer, { port }) {
  httpServer.on("upgrade", (req, socket, head) => {
    let pathname = "";
    try {
      pathname = new URL(req.url || "", "http://localhost").pathname;
    } catch {
      pathname = "";
    }
    if (pathname !== "/ws-tunnel") return;
    const ua = String(req.headers["user-agent"] || "");
    const key = req.headers["sec-websocket-key"];
    if (!/roblox/i.test(ua) || typeof key !== "string" || key === "" || activeTunnels >= MAX_TUNNELS) {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }
    socket.write(
      "HTTP/1.1 101 Switching Protocols\r\n" +
      "Upgrade: websocket\r\n" +
      "Connection: Upgrade\r\n" +
      `Sec-WebSocket-Accept: ${acceptKey(key)}\r\n` +
      "\r\n",
    );
    activeTunnels++;
    socket.setNoDelay(true);

    let buf = head && head.length ? Buffer.from(head) : Buffer.alloc(0);
    let fragments = [];
    let fragmentBytes = 0;
    let closed = false;

    const cleanup = () => {
      if (closed) return;
      closed = true;
      activeTunnels = Math.max(0, activeTunnels - 1);
    };
    socket.on("close", cleanup);
    socket.on("error", cleanup);

    socket.setTimeout(120_000, () => socket.destroy());
    let msgWindowStart = Date.now();
    let msgCount = 0;

    const handleMessage = async (text) => {
      const nowMs = Date.now();
      if (nowMs - msgWindowStart >= 60_000) {
        msgWindowStart = nowMs;
        msgCount = 0;
      }
      msgCount += 1;
      if (msgCount > 60) { socket.destroy(); return; }
      const nl = text.indexOf("\n");
      if (nl === -1) return;
      const id = text.slice(0, nl).trim().slice(0, 64);
      const rawPath = text.slice(nl + 1).trim();

      let path = "";
      try {
        const u = new URL(rawPath, "http://127.0.0.1");
        if (/[\u0000-\u0020\u007f\\]/.test(rawPath)) throw new Error("bad path");
        path = u.pathname + u.search;
      } catch { path = ""; }
      if (!id || !path || path.length > 4096 || !ALLOWED_PREFIXES.some((p) => path.startsWith(p))) {
        if (id) { try { socket.write(encodeFrame(`${id}\nerr\n`)); } catch {  } }
        return;
      }
      try {
        const r = await fetch(`http://127.0.0.1:${port}${path}`, {
          headers: { "User-Agent": ua },
          redirect: "manual",
        });
        const body = await r.text();
        if (!closed && !socket.destroyed) socket.write(encodeFrame(`${id}\nok\n${body}`));
      } catch {
        if (!closed && !socket.destroyed) { try { socket.write(encodeFrame(`${id}\nerr\n`)); } catch {  } }
      }
    };

    const processBuffer = () => {
      for (;;) {
        if (buf.length < 2) return;
        const fin = (buf[0] & 0x80) !== 0;
        const opcode = buf[0] & 0x0f;
        const masked = (buf[1] & 0x80) !== 0;
        let len = buf[1] & 0x7f;
        let off = 2;
        if (len === 126) {
          if (buf.length < off + 2) return;
          len = buf.readUInt16BE(off); off += 2;
        } else if (len === 127) {
          if (buf.length < off + 8) return;
          const big = buf.readBigUInt64BE(off); off += 8;
          if (big > BigInt(MAX_MESSAGE_BYTES * 4)) { socket.destroy(); return; }
          len = Number(big);
        }
        const maskLen = masked ? 4 : 0;
        if (buf.length < off + maskLen + len) return;
        let payload = buf.subarray(off + maskLen, off + maskLen + len);
        if (masked) {
          const mask = buf.subarray(off, off + 4);
          const un = Buffer.alloc(len);
          for (let i = 0; i < len; i++) un[i] = payload[i] ^ mask[i % 4];
          payload = un;
        }
        buf = buf.subarray(off + maskLen + len);
        if (opcode === 0x8) {
          try { socket.write(encodeControl(0x8)); } catch {  }
          socket.end();
          return;
        }
        if (opcode === 0x9) {
          try { socket.write(encodeControl(0xA)); } catch {  }
          continue;
        }
        if (opcode === 0xA) continue;
        if (opcode === 0x1 || opcode === 0x0) {
          fragments.push(payload);
          fragmentBytes += payload.length;
          if (fragmentBytes > MAX_MESSAGE_BYTES) { socket.destroy(); return; }
          if (fin) {
            const text = Buffer.concat(fragments).toString("utf8");
            fragments = [];
            fragmentBytes = 0;
            void handleMessage(text);
          }
          continue;
        }

        socket.destroy();
        return;
      }
    };

    socket.on("data", (chunk) => {
      if (closed) return;
      buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
      processBuffer();
    });
    if (buf.length) processBuffer();
  });
  return true;
}
