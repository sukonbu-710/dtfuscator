import { randomBytes } from "node:crypto";
import { embedBase85Table } from "./compress.js";

const CONSTANTS = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];

function rotl32(x, n) {
  return ((x << n) | (x >>> (32 - n))) >>> 0;
}

function quarterRound(x, a, b, c, d) {
  x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl32(x[d] ^ x[a], 16);
  x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl32(x[b] ^ x[c], 12);
  x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl32(x[d] ^ x[a], 8);
  x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl32(x[b] ^ x[c], 7);
}

function chachaBlock(key, nonce, counter) {
  const state = new Uint32Array(16);
  state.set(CONSTANTS);
  for (let i = 0; i < 8; i++) state[4 + i] = key.readUInt32LE(i * 4);
  state[12] = counter >>> 0;
  for (let i = 0; i < 3; i++) state[13 + i] = nonce.readUInt32LE(i * 4);
  const x = new Uint32Array(state);
  for (let r = 0; r < 10; r++) {
    quarterRound(x, 0, 4, 8, 12);
    quarterRound(x, 1, 5, 9, 13);
    quarterRound(x, 2, 6, 10, 14);
    quarterRound(x, 3, 7, 11, 15);
    quarterRound(x, 0, 5, 10, 15);
    quarterRound(x, 1, 6, 11, 12);
    quarterRound(x, 2, 7, 8, 13);
    quarterRound(x, 3, 4, 9, 14);
  }
  const out = Buffer.alloc(64);
  for (let i = 0; i < 16; i++) out.writeUInt32LE((x[i] + state[i]) >>> 0, i * 4);
  return out;
}

export function chacha20Crypt(data, key, nonce, counter = 0) {
  const input = Buffer.isBuffer(data) ? data : Buffer.from(data);
  if (!Buffer.isBuffer(key) || key.length !== 32) throw new Error("chacha20: key must be 32 bytes");
  if (!Buffer.isBuffer(nonce) || nonce.length !== 12) throw new Error("chacha20: nonce must be 12 bytes");
  const out = Buffer.alloc(input.length);
  let ctr = counter >>> 0;
  for (let off = 0; off < input.length; off += 64) {
    const ks = chachaBlock(key, nonce, ctr++);
    const n = Math.min(64, input.length - off);
    for (let i = 0; i < n; i++) out[off + i] = input[off + i] ^ ks[i];
  }
  return out;
}

export function newChaChaMaterial() {
  return { key: randomBytes(32), nonce: randomBytes(12) };
}

export function embedCipherTable(cipher) {
  const buf = Buffer.isBuffer(cipher) ? cipher : Buffer.from(cipher);
  return embedBase85Table(buf);
}

export function chachaLuaSource(fnName, yieldName) {
  const yld = yieldName ? `${yieldName}()` : "";

  const extract = [];
  for (let wi = 0; wi < 16; wi++) {
    const add = wi === 12 ? "ctr" : `s${wi}`;
    extract.push(`        local w = (x${wi} + ${add}) % 4294967296`);
    extract.push(`        bb[${wi * 4 + 1}] = bxor(db[${wi * 4 + 1}], band(w, 255))`);
    extract.push(`        bb[${wi * 4 + 2}] = bxor(db[${wi * 4 + 2}], band(rshift(w, 8), 255))`);
    extract.push(`        bb[${wi * 4 + 3}] = bxor(db[${wi * 4 + 3}], band(rshift(w, 16), 255))`);
    extract.push(`        bb[${wi * 4 + 4}] = bxor(db[${wi * 4 + 4}], band(rshift(w, 24), 255))`);
  }
  return `local function ${fnName}(data, key, nonce)
    local bxor, band, lshift, rshift = bit32.bxor, bit32.band, bit32.lshift, bit32.rshift
    local sbyte, schar = ("").byte, ("").char
    local tconcat, tunpack = table.concat, table.unpack
    local function rd(s, i)
        local a, b, c, d = sbyte(s, i, i + 3)
        return a + b * 256 + c * 65536 + d * 16777216
    end
    local s0, s1, s2, s3 = 1634760805, 857760878, 2036477234, 1797285236
    local s4, s5, s6, s7 = rd(key, 1), rd(key, 5), rd(key, 9), rd(key, 13)
    local s8, s9, s10, s11 = rd(key, 17), rd(key, 21), rd(key, 25), rd(key, 29)
    local s13, s14, s15 = rd(nonce, 1), rd(nonce, 5), rd(nonce, 9)
    local function qr(a, b, c, d)
        a = (a + b) % 4294967296
        d = bxor(d, a); d = bxor(lshift(d, 16), rshift(d, 16))
        c = (c + d) % 4294967296
        b = bxor(b, c); b = bxor(lshift(b, 12), rshift(b, 20))
        a = (a + b) % 4294967296
        d = bxor(d, a); d = bxor(lshift(d, 8), rshift(d, 24))
        c = (c + d) % 4294967296
        b = bxor(b, c); b = bxor(lshift(b, 7), rshift(b, 25))
        return a, b, c, d
    end
    local out = {}
    local len = #data
    local counter = 0
    for pos = 1, len, 64 do
        if pos % 16384 == 1 and pos > 1 then ${yld} end
        local ctr = counter
        counter = counter + 1
        local x0, x1, x2, x3, x4, x5, x6, x7, x8, x9, x10, x11, x12, x13, x14, x15 =
            s0, s1, s2, s3, s4, s5, s6, s7, s8, s9, s10, s11, ctr, s13, s14, s15
        for _ = 1, 10 do
            x0, x4, x8, x12 = qr(x0, x4, x8, x12)
            x1, x5, x9, x13 = qr(x1, x5, x9, x13)
            x2, x6, x10, x14 = qr(x2, x6, x10, x14)
            x3, x7, x11, x15 = qr(x3, x7, x11, x15)
            x0, x5, x10, x15 = qr(x0, x5, x10, x15)
            x1, x6, x11, x12 = qr(x1, x6, x11, x12)
            x2, x7, x8, x13 = qr(x2, x7, x8, x13)
            x3, x4, x9, x14 = qr(x3, x4, x9, x14)
        end
        local n = math.min(64, len - pos + 1)
        local db = { sbyte(data, pos, pos + n - 1) }
        if n < 64 then for j = n + 1, 64 do db[j] = 0 end end
        local bb = {}
${extract.join("\n")}
        out[#out + 1] = schar(tunpack(bb, 1, n))
    end
    return tconcat(out)
end`;
}
