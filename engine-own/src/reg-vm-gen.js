import { RegOp, RK_OFFSET, REG_OPCODE_COUNT } from "./reg-compile.js";
import { makeRng, rngInt } from "./ast-util.js";
import { createCipheriv } from "node:crypto";
import { runNativeOp, nativeOpVerified, markNativeOp } from "./native.js";

class ByteWriter {
  constructor(capacity = 65536) {
    this.buf = new Uint8Array(capacity);
    this.length = 0;
  }
  ensure(extra) {
    if (this.length + extra <= this.buf.length) return;
    let cap = this.buf.length * 2;
    while (cap < this.length + extra) cap *= 2;
    const next = new Uint8Array(cap);
    next.set(this.buf.subarray(0, this.length));
    this.buf = next;
  }
  push(b) {
    if (this.length === this.buf.length) this.ensure(1);
    this.buf[this.length++] = b;
  }
  write(bytes) {
    this.ensure(bytes.length);
    this.buf.set(bytes, this.length);
    this.length += bytes.length;
  }
  finish() {
    return this.buf.subarray(0, this.length);
  }
}
let _varintMask = null;
function varint(out, v) {
  let n = v;
  do {
    let b = n % 128;
    n = Math.floor(n / 128);
    if (n > 0) b += 128;
    if (_varintMask) {
      b = (((b ^ _varintMask.ks[out.length % 1024]) * _varintMask.odd) & 255);
    }
    out.push(b);
  } while (n > 0);
}

export function deriveFmt(seed) {
  let h = xorshift32(((seed ^ 0x4c5a3c21) >>> 0) || 0x1234567);
  h = xorshift32(h);
  const T = 96 + (h % 49);
  const offSwap = (h >>> 8) & 1;
  const offXor = (h >>> 16) & 0xffff;
  const odd = 1 + 2 * ((h >>> 5) % 128);
  let inv = 1;
  for (let i = 1; i < 256; i += 2) if ((odd * i) % 256 === 1) { inv = i; break; }
  return { T, offSwap, offXor, odd, inv };
}

export function chainTransform(bytes, seed, salt) {
  let state = ((seed ^ salt) >>> 0) || 0x1234567;
  const out = new Uint8Array(bytes.length);
  let prev = (seed >>> 24) & 255;
  for (let i = 0; i < bytes.length; i++) {
    state ^= (state << 13) >>> 0; state >>>= 0;
    state ^= state >>> 17;
    state ^= (state << 5) >>> 0; state >>>= 0;
    const c = bytes[i] ^ (state & 255) ^ prev;
    out[i] = c;
    prev = c;
  }
  return out;
}
export function chainInverse(bytes, seed, salt) {
  let state = ((seed ^ salt) >>> 0) || 0x1234567;
  const out = new Uint8Array(bytes.length);
  let prev = (seed >>> 24) & 255;
  for (let i = 0; i < bytes.length; i++) {
    state ^= (state << 13) >>> 0; state >>>= 0;
    state ^= state >>> 17;
    state ^= (state << 5) >>> 0; state >>>= 0;
    const c = bytes[i];
    out[i] = c ^ (state & 255) ^ prev;
    prev = c;
  }
  return out;
}
export function seedMix32(seed, salt) {
  let h = ((seed ^ salt) >>> 0) || 0x1234567;
  h = xorshift32(h);
  h = xorshift32(h);
  return h >>> 0;
}

function gcHintLarge(size) {

  if (size > 512 * 1024 && typeof globalThis.gc === "function" &&
      process.memoryUsage().heapUsed > 384 * 1024 * 1024) {
    try { globalThis.gc(); } catch {   }
  }
}
function zigzag(v) { return v >= 0 ? v * 2 : -v * 2 - 1; }
const utf8Encoder = new TextEncoder();
function utf8Bytes(s) {

  for (let i = 0; i < s.length; i++) {
    if (s.charCodeAt(i) >= 128) return utf8Encoder.encode(s);
  }
  const out = new Uint8Array(s.length);
  for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
  return out;
}
function fnv1a(bytes) {
  let h = 0x811c9dc5;
  for (let i = 0; i < bytes.length; i++) {
    h ^= bytes[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
function xorshift32(state) {
  let x = state >>> 0;
  x ^= (x << 13) >>> 0; x >>>= 0;
  x ^= x >>> 17;
  x ^= (x << 5) >>> 0; x >>>= 0;
  return x;
}

export function contextPadBytes(placeId) {
  const id = Number(placeId) || 0;
  let state = ((id % 4294967296) ^ Math.floor(id / 4294967296) * 2654435761 ^ 0x9e3779b9) >>> 0;
  if (state === 0) state = 0x1234567;
  const out = [];
  for (let i = 0; i < 32; i++) {
    state = xorshift32(state);
    out.push(state & 255);
  }
  return out;
}

export function opKeystream(seed) {
  let state = (seed ^ 0x5eed1234) >>> 0;
  if (state === 0) state = 0x1234567;
  const ks = new Uint8Array(1024);
  for (let i = 0; i < 1024; i++) {
    state = xorshift32(state);
    ks[i] = state & 0xff;
  }
  return ks;
}

export function sklzCompress(input, fmt) {
  const T = fmt ? fmt.T : 128;
  const offSwap = fmt ? fmt.offSwap : 0;
  const offXor = fmt ? fmt.offXor : 0;
  const out = new ByteWriter(Math.max(65536, input.length >> 1));

  const head = new Int32Array(32768).fill(-1);
  const prev = new Int32Array(input.length);
  const hash3 = (i) => ((input[i + 1] & 127) << 8) | input[i + 2];
  let i = 0;
  let literalStart = 0;
  const flushLiteral = (end) => {
    let pos = literalStart;
    while (pos < end) {
      const len = Math.min(end - pos, T);
      out.push(len - 1);
      out.write(input.subarray ? input.subarray(pos, pos + len) : input.slice(pos, pos + len));
      pos += len;
    }
  };
  while (i + 3 <= input.length) {
    const h = hash3(i);
    let bestLen = 0, bestOff = 0;
    let pos = head[h];
    for (let c = 0; c < 16 && pos >= 0; c++) {
      const off = i - pos;
      if (off > 65535) break;
      if (off !== 0) {
        let len = 0;
        const maxLen = Math.min(258 - T, input.length - i);
        while (len + 4 <= maxLen &&
               input[pos + len] === input[i + len] &&
               input[pos + len + 1] === input[i + len + 1] &&
               input[pos + len + 2] === input[i + len + 2] &&
               input[pos + len + 3] === input[i + len + 3]) len += 4;
        while (len < maxLen && input[pos + len] === input[i + len]) len++;
        if (len > bestLen) { bestLen = len; bestOff = off; if (bestLen >= 258 - T) break; }
      }
      pos = prev[pos];
    }
    prev[i] = head[h];
    head[h] = i;
    if (bestLen >= 4) {
      flushLiteral(i);
      out.push(T + (bestLen - 3));
      const _ov = (bestOff ^ offXor) & 0xffff;
      if (offSwap) { out.push(_ov & 0xff); out.push((_ov >> 8) & 0xff); }
      else { out.push((_ov >> 8) & 0xff); out.push(_ov & 0xff); }
      i += bestLen;
      literalStart = i;
    } else {
      i++;
    }
  }
  flushLiteral(input.length);
  return out.finish();
}

export function rangeModel(seed, protoId, streamId) {
  let state = ((seed ^ Math.imul(protoId + 1, 0x9e3779b1) ^
    Math.imul(streamId + 1, 0x85ebca6b)) >>> 0) || 0x1234567;
  const xs = () => { state = xorshift32(state); return state; };
  const prob = new Uint16Array(256);
  const perm = new Uint16Array(256);
  for (let i = 0; i < 256; i++) { prob[i] = 192 + (xs() % 641); perm[i] = i; }
  for (let i = 255; i > 0; i--) {
    const j = xs() % (i + 1);
    const t = perm[i]; perm[i] = perm[j]; perm[j] = t;
  }
  const rate = 4 + ((seed >>> (streamId * 3)) % 3);
  return { prob, perm, rate };
}
export function rangeEncode(bytes, seed, protoId, streamId) {
  const { prob, perm, rate } = rangeModel(seed, protoId, streamId);
  let low = 0, range = 4294967295;
  const out = new ByteWriter(Math.max(64, bytes.length));
  let cache = 0, cacheSize = 1;
  const shiftLow = () => {
    const carry = Math.floor(low / 4294967296);
    if (low < 4278190080 || carry) {
      out.push((cache + carry) & 255);
      for (let i = 1; i < cacheSize; i++) out.push(carry ? 0 : 255);
      cache = Math.floor(low / 16777216) & 255;
      cacheSize = 1;
    } else cacheSize++;
    low = (low % 16777216) * 256;
  };
  let prev = 0;
  for (let i = 0; i < bytes.length; i++) {
    const byte = bytes[i];
    let prefix = 1;
    for (let bit = 7; bit >= 0; bit--) {
      const b = (byte >> bit) & 1;
      const ci = perm[((prev >> 5) << 5) | (prefix & 31)];
      const p = prob[ci];
      const bound = Math.floor(range / 1024) * p;
      if (b) { low += range - bound; range = bound; prob[ci] = p + ((1024 - p) >> rate); }
      else { range -= bound; prob[ci] = p - (p >> rate); }
      prefix = (prefix << 1) | b;
      while (range < 16777216) { range *= 256; shiftLow(); }
    }
    prev = byte;
  }
  for (let i = 0; i < 5; i++) shiftLow();
  return out.finish();
}
export function rangeDecode(data, len, seed, protoId, streamId) {
  const { prob, perm, rate } = rangeModel(seed, protoId, streamId);
  let range = 4294967295, code = 0, pos = 0;
  for (let i = 0; i < 5; i++) code = code * 256 + (data[pos++] || 0);
  const out = new Uint8Array(len);
  let prev = 0;
  for (let i = 0; i < len; i++) {
    let prefix = 1, byte = 0;
    for (let bit = 7; bit >= 0; bit--) {
      const ci = perm[((prev >> 5) << 5) | (prefix & 31)];
      const p = prob[ci];
      const bound = Math.floor(range / 1024) * p;
      let b;
      if (code >= range - bound) {
        b = 1; code -= range - bound; range = bound;
        prob[ci] = p + ((1024 - p) >> rate);
      } else {
        b = 0; range -= bound; prob[ci] = p - (p >> rate);
      }
      byte |= b << bit;
      prefix = (prefix << 1) | b;
      while (range < 16777216) {
        range *= 256;
        code = (code % 16777216) * 256 + (data[pos++] || 0);
      }
    }
    out[i] = byte;
    prev = byte;
  }
  return out;
}

export function streamOrder(seed, protoId) {
  let state = ((seed ^ Math.imul(protoId + 7, 0x27d4eb2d)) >>> 0) || 0x1234567;
  const order = [0, 1, 2, 3, 4];
  for (let i = 4; i > 0; i--) {
    state = xorshift32(state);
    const j = state % (i + 1);
    const t = order[i]; order[i] = order[j]; order[j] = t;
  }
  return order;
}

function rotl(v, n) { return ((v << n) | (v >>> (32 - n))) >>> 0; }
function quarterRound(s, a, b, c, d) {
  s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 16);
  s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 12);
  s[a] = (s[a] + s[b]) >>> 0; s[d] = rotl(s[d] ^ s[a], 8);
  s[c] = (s[c] + s[d]) >>> 0; s[b] = rotl(s[b] ^ s[c], 7);
}
export function chacha20(key, nonce, input) {

  try {
    const iv = new Uint8Array(16);
    iv.set(nonce, 4);
    const cipher = createCipheriv("chacha20", Uint8Array.from(key), iv);
    const out = cipher.update(input);
    cipher.final();
    return new Uint8Array(out.buffer, out.byteOffset, out.byteLength);
  } catch {   }
  const constants = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574];
  const keyWords = [];
  for (let i = 0; i < 8; i++) {
    keyWords.push((key[i * 4] | (key[i * 4 + 1] << 8) | (key[i * 4 + 2] << 16) | (key[i * 4 + 3] << 24)) >>> 0);
  }
  const nonceWords = [];
  for (let i = 0; i < 3; i++) {
    nonceWords.push((nonce[i * 4] | (nonce[i * 4 + 1] << 8) | (nonce[i * 4 + 2] << 16) | (nonce[i * 4 + 3] << 24)) >>> 0);
  }
  const out = new Uint8Array(input.length);
  let counter = 0;
  for (let blockStart = 0; blockStart < input.length; blockStart += 64) {
    const state = [...constants, ...keyWords, counter, ...nonceWords];
    const work = [...state];
    for (let round = 0; round < 10; round++) {
      quarterRound(work, 0, 4, 8, 12);
      quarterRound(work, 1, 5, 9, 13);
      quarterRound(work, 2, 6, 10, 14);
      quarterRound(work, 3, 7, 11, 15);
      quarterRound(work, 0, 5, 10, 15);
      quarterRound(work, 1, 6, 11, 12);
      quarterRound(work, 2, 7, 8, 13);
      quarterRound(work, 3, 4, 9, 14);
    }
    for (let i = 0; i < 16; i++) {
      const word = (work[i] + state[i]) >>> 0;
      for (let j = 0; j < 4; j++) {
        const idx = blockStart + i * 4 + j;
        if (idx < input.length) out[idx] = input[idx] ^ ((word >>> (j * 8)) & 0xff);
      }
    }
    counter++;
  }
  return out;
}

function base85Encode(bytes) {
  const parts = [];
  const codes = new Uint16Array(8192);
  let ci = 0;
  const total = bytes.length + ((4 - (bytes.length % 4)) % 4);
  for (let i = 0; i < total; i += 4) {
    const b0 = bytes[i] || 0, b1 = bytes[i + 1] || 0;
    const b2 = bytes[i + 2] || 0, b3 = bytes[i + 3] || 0;
    let v = b0 * 16777216 + b1 * 65536 + b2 * 256 + b3;
    for (let j = 4; j >= 0; j--) {
      codes[ci + j] = 33 + (v % 85);
      v = Math.floor(v / 85);
    }
    ci += 5;
    if (ci > codes.length - 5) {
      parts.push(String.fromCharCode.apply(null, codes.subarray(0, ci)));
      ci = 0;
    }
  }
  if (ci > 0) parts.push(String.fromCharCode.apply(null, codes.subarray(0, ci)));
  return parts.join("");
}

function computeReadRegs(instructions, capturedRegs) {
  const read = new Int32Array(RK_OFFSET);
  for (const r of capturedRegs) if (r >= 0 && r < RK_OFFSET) read[r] = 9999;
  let hasOpenRange = false;
  const mark = (r) => { if (r >= 0 && r < RK_OFFSET) read[r]++; };
  const markRK = (v) => { if (v >= 0 && v < RK_OFFSET) mark(v); };
  const markRange = (lo, hi) => { for (let r = lo; r <= hi; r++) mark(r); };
  instructions.forEach((ins, idx) => {
    switch (ins.op) {
      case RegOp.LOADK: case RegOp.LOADKX: case RegOp.GETGLOBAL:
      case RegOp.CLOSURE: case RegOp.GETUPVAL: case RegOp.LOADBOOL:
      case RegOp.JMP: case RegOp.NOP: case RegOp.NEWTABLE:
      case RegOp.LOADNIL: case RegOp.VARARG: case RegOp.CLOSEUPVAL:
      case RegOp.XPCALL:
        break;
      case RegOp.SETGLOBAL: case RegOp.SETUPVAL: case RegOp.TEST:
        mark(ins.A);
        break;
      case RegOp.TESTSET:
        mark(ins.B);
        break;
      case RegOp.CALL: case RegOp.TAILCALL:
        if (ins.B === 0) hasOpenRange = true;
        else markRange(ins.A, ins.A + ins.B - 1);
        break;
      case RegOp.RETURN:
        if (ins.B === 0) hasOpenRange = true;
        else if (ins.B >= 2) markRange(ins.A, ins.A + ins.B - 2);
        break;
      case RegOp.CONCAT:
        markRange(ins.B, ins.C);
        break;
      case RegOp.FORPREP: case RegOp.FORLOOP:
        markRange(ins.A, ins.A + 3);
        break;
      case RegOp.TFORLOOP: case RegOp.ITERPREP:
        markRange(ins.A, ins.A + 2);
        break;
      case RegOp.SETLIST: {
        mark(ins.A);
        const extra = instructions[idx + 1];
        if (ins.C === 0) hasOpenRange = true;
        else if (extra) markRange(extra.A, extra.A + ins.C - 1);
        break;
      }
      case RegOp.PCALL:
        hasOpenRange = true;
        break;
      case RegOp.EXTRAARG:
        break;
      case RegOp.SETTABLE: case RegOp.SETCELL:
        mark(ins.A);
        markRK(ins.B); markRK(ins.C);
        break;
      default:

        markRK(ins.B); markRK(ins.C);
        break;
    }
  });
  return { read, hasOpenRange };
}

const ARITH_KIND = {
  [RegOp.ADD]: 0, [RegOp.MUL]: 1, [RegOp.SUB]: 2, [RegOp.MOD]: 3,
  [RegOp.DIV]: 4, [RegOp.IDIV]: 5, [RegOp.POW]: 6,
};

function computeLiveness(instructions, closureReads) {
  const n = instructions.length;
  if (n > 20000) return null;
  let bound = 64;
  for (const ins of instructions) {
    for (const v of [ins.A, ins.B, ins.C]) {
      if (v >= 0 && v < RK_OFFSET && v + 128 > bound) bound = v + 128;
    }
  }
  if (bound > 2048) return null;

  const words = (bound + 32) >> 5;
  const reads = new Uint32Array(n * words);
  const writes = new Uint32Array(n * words);
  const succ = new Array(n);
  const setBit = (arr, idx, r) => {
    if (r >= 0) arr[idx * words + (r >> 5)] |= 1 << (r & 31);
  };
  const range = (arr, idx, lo, hi) => {
    if (hi - lo > 64) {

      const base = idx * words;
      const loC = Math.max(lo, 0), hiC = Math.min(hi, bound);
      const loW = loC >> 5, hiW = hiC >> 5;
      for (let w = loW; w <= hiW; w++) {
        let mask = 0xffffffff;
        if (w === loW) mask &= 0xffffffff << (loC & 31);
        if (w === hiW && (hiC & 31) !== 31) mask &= (1 << ((hiC & 31) + 1)) - 1;
        arr[base + w] |= mask >>> 0;
      }
      return;
    }
    for (let r = lo; r <= hi; r++) setBit(arr, idx, r);
  };
  const rk = (arr, idx, v) => { if (v >= 0 && v < RK_OFFSET) setBit(arr, idx, v); };
  instructions.forEach((ins, idx) => {
    switch (ins.op) {
      case RegOp.LOADK: case RegOp.LOADKX: case RegOp.GETGLOBAL:
      case RegOp.GETUPVAL: case RegOp.LOADBOOL: case RegOp.NEWTABLE:
        setBit(writes, idx, ins.A); break;
      case RegOp.LOADNIL:
        range(writes, idx, ins.A, ins.A + Math.max(ins.B, 1) - 1); break;
      case RegOp.CLOSURE:
        setBit(writes, idx, ins.A);
        for (const r of (closureReads && closureReads[idx]) || []) setBit(reads, idx, r);
        break;
      case RegOp.MOVE: case RegOp.GETCELL:
        setBit(reads, idx, ins.B); setBit(writes, idx, ins.A); break;
      case RegOp.SETGLOBAL: case RegOp.SETUPVAL: case RegOp.TEST:
        setBit(reads, idx, ins.A); break;
      case RegOp.TESTSET:
        setBit(reads, idx, ins.B); setBit(writes, idx, ins.A); break;
      case RegOp.GETTABLE: case RegOp.SELF:
        setBit(reads, idx, ins.B); rk(reads, idx, ins.C); setBit(writes, idx, ins.A); break;
      case RegOp.SETTABLE:
        setBit(reads, idx, ins.A); rk(reads, idx, ins.B); rk(reads, idx, ins.C); break;
      case RegOp.SETCELL:
        setBit(reads, idx, ins.A); setBit(reads, idx, ins.B); break;
      case RegOp.UNM: case RegOp.NOT: case RegOp.LEN:
        setBit(reads, idx, ins.B); setBit(writes, idx, ins.A); break;
      case RegOp.CONCAT:
        range(reads, idx, ins.B, ins.C); setBit(writes, idx, ins.A); break;
      case RegOp.EQ: case RegOp.LT: case RegOp.LE:
        rk(reads, idx, ins.B); rk(reads, idx, ins.C); break;
      case RegOp.CALL:
        if (ins.B === 0) range(reads, idx, ins.A, bound);
        else range(reads, idx, ins.A, ins.A + ins.B - 1);
        if (ins.C === 0) range(writes, idx, ins.A, bound);
        else if (ins.C >= 2) range(writes, idx, ins.A, ins.A + ins.C - 2);
        break;
      case RegOp.TAILCALL:
        if (ins.B === 0) range(reads, idx, ins.A, bound);
        else range(reads, idx, ins.A, ins.A + ins.B - 1);
        break;
      case RegOp.RETURN:
        if (ins.B === 0) range(reads, idx, ins.A, bound);
        else if (ins.B >= 2) range(reads, idx, ins.A, ins.A + ins.B - 2);
        break;
      case RegOp.FORPREP:
        range(reads, idx, ins.A, ins.A + 2); range(writes, idx, ins.A, ins.A + 2); break;
      case RegOp.FORLOOP:
        range(reads, idx, ins.A, ins.A + 2); setBit(writes, idx, ins.A); setBit(writes, idx, ins.A + 3); break;
      case RegOp.TFORLOOP:
        range(reads, idx, ins.A, ins.A + 2); range(writes, idx, ins.A + 2, ins.A + 2 + ins.B); break;
      case RegOp.ITERPREP:
        setBit(reads, idx, ins.A); range(writes, idx, ins.A, ins.A + 2); break;
      case RegOp.SETLIST: {
        setBit(reads, idx, ins.A);
        const extra = instructions[idx + 1];
        if (extra) {
          if (ins.C === 0) range(reads, idx, extra.A, bound);
          else range(reads, idx, extra.A, extra.A + ins.C - 1);
        }
        break;
      }
      case RegOp.VARARG:
        if (ins.B === 0) range(writes, idx, ins.A, bound);
        else if (ins.B >= 2) range(writes, idx, ins.A, ins.A + ins.B - 2);
        break;
      case RegOp.PCALL:
        range(reads, idx, ins.B, bound); range(writes, idx, ins.A, bound); break;
      case RegOp.JMP: case RegOp.NOP: case RegOp.EXTRAARG:
      case RegOp.CLOSEUPVAL: case RegOp.XPCALL:
        break;
      default:
        rk(reads, idx, ins.B); rk(reads, idx, ins.C); setBit(writes, idx, ins.A); break;
    }
    const target = idx + 1 + ins.C;
    const op = ins.op;
    if (op === RegOp.JMP) succ[idx] = [target];
    else if (op === RegOp.FORPREP || op === RegOp.FORLOOP || op === RegOp.TFORLOOP) {
      succ[idx] = [idx + 1, target];
    } else if (op === RegOp.EQ || op === RegOp.LT || op === RegOp.LE ||
               op === RegOp.TEST || op === RegOp.TESTSET ||
               (op === RegOp.LOADBOOL && ins.C !== 0)) {
      succ[idx] = [idx + 1, idx + 2];
    } else if (op === RegOp.RETURN || op === RegOp.TAILCALL) {
      succ[idx] = [];
    } else if (op === RegOp.SETLIST) {
      succ[idx] = [idx + 2];
    } else {
      succ[idx] = [idx + 1];
    }
    succ[idx] = succ[idx].filter((j) => j >= 0 && j < n);
  });
  const liveIn = new Uint32Array(n * words);
  const liveOut = new Uint32Array(n * words);

  const preds = new Array(n);
  for (let i = 0; i < n; i++) {
    for (const j of succ[i]) (preds[j] || (preds[j] = [])).push(i);
  }
  const inQueue = new Uint8Array(n);
  const queue = [];
  for (let i = 0; i < n; i++) { queue.push(i); inQueue[i] = 1; }
  while (queue.length > 0) {
    const i = queue.pop();
    inQueue[i] = 0;
    const outBase = i * words;
    for (const j of succ[i]) {
      const inBase = j * words;
      for (let w = 0; w < words; w++) {
        liveOut[outBase + w] = (liveOut[outBase + w] | liveIn[inBase + w]) >>> 0;
      }
    }
    let changed = false;
    for (let w = 0; w < words; w++) {
      const merged = (liveIn[outBase + w] | reads[outBase + w] |
        (liveOut[outBase + w] & ~writes[outBase + w])) >>> 0;
      if (merged !== liveIn[outBase + w]) {
        liveIn[outBase + w] = merged;
        changed = true;
      }
    }
    if (changed && preds[i]) {
      for (const p of preds[i]) {
        if (!inQueue[p]) { inQueue[p] = 1; queue.push(p); }
      }
    }
  }
  return {
    has: (idx, reg) => reg >= 0 && reg <= bound &&
      (liveOut[idx * words + (reg >> 5)] & (1 << (reg & 31))) !== 0,
  };
}

const FUSED_ARITH_MOVE = [];
FUSED_ARITH_MOVE[RegOp.ADD] = RegOp.FUSED_ADD_MOVE;
FUSED_ARITH_MOVE[RegOp.SUB] = RegOp.FUSED_SUB_MOVE;
FUSED_ARITH_MOVE[RegOp.MUL] = RegOp.FUSED_MUL_MOVE;
FUSED_ARITH_MOVE[RegOp.DIV] = RegOp.FUSED_DIV_MOVE;
FUSED_ARITH_MOVE[RegOp.MOD] = RegOp.FUSED_MOD_MOVE;
FUSED_ARITH_MOVE[RegOp.POW] = RegOp.FUSED_POW_MOVE;
FUSED_ARITH_MOVE[RegOp.IDIV] = RegOp.FUSED_IDIV_MOVE;
const RETARGETABLE = [];
for (const op of [RegOp.GETGLOBAL, RegOp.NEWTABLE, RegOp.CLOSURE, RegOp.CONCAT,
  RegOp.LOADBOOL, RegOp.SELF, RegOp.GETUPVAL, RegOp.GETCELL,
  RegOp.UNM, RegOp.NOT, RegOp.LEN]) RETARGETABLE[op] = true;
const FUSED_UNARY_MOVE = [];
FUSED_UNARY_MOVE[RegOp.UNM] = RegOp.FUSED_UNM_MOVE;
FUSED_UNARY_MOVE[RegOp.NOT] = RegOp.FUSED_NOT_MOVE;
FUSED_UNARY_MOVE[RegOp.LEN] = RegOp.FUSED_LEN_MOVE;

function fuseInstructions(instructions, capturedRegs = new Set(), closureReads = null) {

  const targets = new Set();
  instructions.forEach((ins, idx) => {
    if (ins.op === RegOp.JMP || ins.op === RegOp.FORPREP || ins.op === RegOp.FORLOOP || ins.op === RegOp.TFORLOOP) {
      targets.add(idx + 1 + ins.C);
    }
    if (ins.op === RegOp.EQ || ins.op === RegOp.LT || ins.op === RegOp.LE ||
        ins.op === RegOp.TEST || ins.op === RegOp.TESTSET) {
      targets.add(idx + 2);
    }
    if (ins.op === RegOp.LOADBOOL && ins.C !== 0) targets.add(idx + 2);
  });
  const { read: readCounts, hasOpenRange } = computeReadRegs(instructions, capturedRegs);
  const liveOut = computeLiveness(instructions, closureReads);

  const callDest = (callIdx) => {
    const m = instructions[callIdx + 1];
    if (m && m.op === RegOp.MOVE && m.B === instructions[callIdx].A &&
        m.A !== m.B && !targets.has(callIdx + 1)) {
      return m.A + 1;
    }
    return 0;
  };
  const tempDeadAt = (endIdx, reg) => {
    if (capturedRegs.has(reg)) return false;
    if (liveOut) return !liveOut.has(endIdx, reg);
    return !hasOpenRange && (readCounts[reg] || 0) <= 1;
  };

  const tempDead = (reg) => !hasOpenRange && (readCounts[reg] || 0) <= 1;
  const out = [];
  const map = new Array(instructions.length + 1);
  let i = 0;
  const isJump = (ins) => ins && ins.op === RegOp.JMP;
  while (i < instructions.length) {
    const ins = instructions[i];
    const next = instructions[i + 1];
    const canFuse = next && !targets.has(i + 1);
    map[i] = out.length;
    if (canFuse && ins.op === RegOp.TEST && isJump(next)) {
      out.push({ op: RegOp.FUSED_TEST_JMP, A: ins.A, B: ins.B, C: 0, jumpTarget: i + 2 + next.C });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }
    if (canFuse && (ins.op === RegOp.EQ || ins.op === RegOp.LT || ins.op === RegOp.LE) && isJump(next)) {
      const fusedOp = ins.op === RegOp.EQ ? RegOp.FUSED_EQ_JMP
        : ins.op === RegOp.LT ? RegOp.FUSED_LT_JMP : RegOp.FUSED_LE_JMP;
      out.push({ op: fusedOp, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: 0, B: 0, C: 0, jumpTarget: i + 2 + next.C });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.MOVE && next.op === RegOp.MOVE) {
      out.push({ op: RegOp.FUSED_MOVE_MOVE, A: ins.A, B: ins.B, C: next.A });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.B, B: 0, C: 0 });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.LOADK && next.op === RegOp.MOVE && next.B === ins.A) {
      out.push({ op: RegOp.FUSED_LOADK_MOVE, A: next.A, B: ins.B, C: ins.A });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.LOADK && next.op === RegOp.RETURN && next.A === ins.A && next.B === 2) {
      out.push({ op: RegOp.FUSED_LOADK_RET, A: ins.A, B: ins.B, C: next.B });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.MOVE && next.op === RegOp.RETURN && next.A === ins.A && next.B === 2) {
      out.push({ op: RegOp.FUSED_MOVE_RET, A: ins.A, B: ins.B, C: next.B });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }

    if (canFuse && next.op === RegOp.MOVE && next.B === ins.A &&
        RETARGETABLE[ins.op] &&
        tempDeadAt(i + 1, ins.A)) {
      out.push({ ...ins, A: next.A });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }

    if (canFuse && next.op === RegOp.MOVE && next.B === ins.A) {
      const arithMove = FUSED_ARITH_MOVE[ins.op];
      if (arithMove !== undefined) {
        if (tempDeadAt(i + 1, ins.A)) {
          out.push({ op: ins.op, A: next.A, B: ins.B, C: ins.C });
          map[i + 1] = out.length - 1;
        } else {
          out.push({ op: arithMove, A: next.A, B: ins.B, C: ins.C });
          map[i + 1] = out.length;
          out.push({ op: RegOp.EXTRAARG, A: ins.A, B: 0, C: 0 });
        }
        i += 2;
        continue;
      }
      const unaryMove = FUSED_UNARY_MOVE[ins.op];
      if (unaryMove !== undefined) {
        out.push({ op: unaryMove, A: next.A, B: ins.B, C: ins.A });
        map[i + 1] = out.length - 1;
        i += 2;
        continue;
      }
      if (ins.op === RegOp.GETTABLE) {
        if (tempDeadAt(i + 1, ins.A)) {
          out.push({ op: RegOp.GETTABLE, A: next.A, B: ins.B, C: ins.C });
          map[i + 1] = out.length - 1;
        } else {
          out.push({ op: RegOp.FUSED_GETTABLE_MOVE, A: next.A, B: ins.B, C: ins.C });
          map[i + 1] = out.length;
          out.push({ op: RegOp.EXTRAARG, A: ins.A, B: 0, C: 0 });
        }
        i += 2;
        continue;
      }
      if (ins.op === RegOp.GETUPVAL) {
        out.push({ op: RegOp.FUSED_GETUPVAL_MOVE, A: next.A, B: ins.B, C: ins.A });
        map[i + 1] = out.length - 1;
        i += 2;
        continue;
      }
      if (ins.op === RegOp.GETCELL) {
        out.push({ op: RegOp.FUSED_GETCELL_MOVE, A: next.A, B: ins.B, C: ins.A });
        map[i + 1] = out.length - 1;
        i += 2;
        continue;
      }
    }

    if (canFuse && ins.op === RegOp.GETGLOBAL && next.op === RegOp.GETTABLE &&
        next.B === ins.A && instructions[i + 2] &&
        instructions[i + 2].op === RegOp.CALL &&
        instructions[i + 2].A === next.A && !targets.has(i + 2)) {
      const call = instructions[i + 2];
      out.push({ op: RegOp.FUSED_GGET_TABLE_CALL, A: call.A, B: ins.B, C: next.C });
      map[i + 1] = out.length;
      map[i + 2] = out.length;
      out.push({
        op: RegOp.EXTRAARG, A: call.B, B: call.C,
        C: tempDeadAt(i + 2, ins.A) ? 0 : ins.A + 1,
      });
      i += 3;
      continue;
    }
    if (canFuse && ins.op === RegOp.MOVE && next.op === RegOp.SELF &&
        next.B === ins.A && instructions[i + 2] &&
        instructions[i + 2].op === RegOp.CALL &&
        instructions[i + 2].A === next.A && !targets.has(i + 2)) {
      const call = instructions[i + 2];
      const dest = callDest(i + 2);
      out.push({ op: RegOp.FUSED_MOVE_SELF_CALL, A: next.A, B: ins.B, C: next.C });
      map[i + 1] = out.length;
      map[i + 2] = out.length;
      if (dest > 0) map[i + 3] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: call.B, B: call.C, C: dest });
      i += dest > 0 ? 4 : 3;
      continue;
    }
    if (canFuse && ins.op === RegOp.GETGLOBAL && next.op === RegOp.GETTABLE && next.B === ins.A) {
      out.push({ op: RegOp.FUSED_GGET, A: next.A, B: ins.B, C: next.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: ins.A, B: 0, C: 0 });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.LOADK && next.op === RegOp.LOADK) {
      out.push({ op: RegOp.FUSED_LOADKK, A: ins.A, B: ins.B, C: next.A });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.B, B: 0, C: 0 });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.GETTABLE && next.op === RegOp.GETTABLE && next.B === ins.A) {
      out.push({ op: RegOp.FUSED_GETTABLE_GETTABLE, A: next.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.C, B: ins.A, C: 0 });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.MUL && next.op === RegOp.ADD &&
        ((next.B === ins.A) !== (next.C === ins.A))) {
      const other = next.B === ins.A ? next.C : next.B;
      out.push({ op: RegOp.FUSED_MUL_ADD, A: next.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: other, B: ins.A, C: 0 });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.TESTSET && isJump(next)) {
      out.push({ op: RegOp.FUSED_TESTSET_JMP, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: 0, B: 0, C: 0, jumpTarget: i + 2 + next.C });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.SELF && next.op === RegOp.CALL && next.A === ins.A) {
      const dest = callDest(i + 1);
      out.push({ op: RegOp.FUSED_SELF_CALL, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      if (dest > 0) map[i + 2] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.B, B: next.C, C: dest });
      i += dest > 0 ? 3 : 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.GETGLOBAL && next.op === RegOp.CALL && next.A === ins.A) {
      const dest = callDest(i + 1);
      out.push({ op: RegOp.FUSED_GGET_CALL, A: ins.A, B: ins.B, C: 0 });
      map[i + 1] = out.length;
      if (dest > 0) map[i + 2] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.B, B: next.C, C: dest });
      i += dest > 0 ? 3 : 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.CALL && ins.C === 2 &&
        next.op === RegOp.MOVE && next.B === ins.A && next.A !== ins.A) {
      out.push({ op: RegOp.FUSED_CALL_MOVE, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.A, B: 0, C: 0 });
      i += 2;
      continue;
    }

    if (canFuse && next.op === RegOp.CALL && next.A === ins.A &&
        (ins.op === RegOp.MOVE || ins.op === RegOp.GETUPVAL || ins.op === RegOp.GETCELL)) {
      const fusedOp = ins.op === RegOp.MOVE ? RegOp.FUSED_MOVE_CALL
        : ins.op === RegOp.GETUPVAL ? RegOp.FUSED_GETUPVAL_CALL
        : RegOp.FUSED_GETCELL_CALL;
      const dest = callDest(i + 1);
      out.push({ op: fusedOp, A: ins.A, B: ins.B, C: next.B });
      map[i + 1] = out.length;
      if (dest > 0) map[i + 2] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.C, B: dest, C: 0 });
      i += dest > 0 ? 3 : 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.GETTABLE && next.op === RegOp.CALL &&
        next.A === ins.A) {
      const dest = callDest(i + 1);
      out.push({ op: RegOp.FUSED_GETTABLE_CALL, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      if (dest > 0) map[i + 2] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: next.B, B: next.C, C: dest });
      i += dest > 0 ? 3 : 2;
      continue;
    }

    if (canFuse && ARITH_KIND[ins.op] !== undefined &&
        next.op === RegOp.RETURN && next.A === ins.A && next.B === 2) {
      out.push({ op: RegOp.FUSED_BINOP_RET, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: ARITH_KIND[ins.op], B: 0, C: 0 });
      i += 2;
      continue;
    }

    if (canFuse && (ARITH_KIND[next.op] !== undefined || next.op === RegOp.GETTABLE) &&
        (next.B === ins.A || next.C === ins.A) &&
        (ins.op === RegOp.GETTABLE || ins.op === RegOp.GETUPVAL || ins.op === RegOp.GETCELL)) {
      const both = next.B === ins.A && next.C === ins.A;
      const other = next.B === ins.A ? next.C : next.B;
      const order = both ? 16 : next.B === ins.A ? 0 : 8;

      const kind = (next.op === RegOp.GETTABLE ? 7 : ARITH_KIND[next.op]) + order;
      const temp = tempDeadAt(i + 1, ins.A) ? 0 : ins.A + 1;
      if (ins.op === RegOp.GETTABLE) {
        out.push({ op: RegOp.FUSED_GETTABLE_BINOP, A: next.A, B: ins.B, C: ins.C });
        map[i + 1] = out.length;
        out.push({ op: RegOp.EXTRAARG, A: other, B: temp, C: kind });
      } else {
        const fusedOp = ins.op === RegOp.GETUPVAL
          ? RegOp.FUSED_GETUPVAL_BINOP : RegOp.FUSED_GETCELL_BINOP;
        out.push({ op: fusedOp, A: next.A, B: ins.B, C: other });
        map[i + 1] = out.length;
        out.push({ op: RegOp.EXTRAARG, A: temp, B: kind, C: 0 });
      }
      i += 2;
      continue;
    }
    if (canFuse && ARITH_KIND[ins.op] !== undefined &&
        ARITH_KIND[next.op] !== undefined &&
        (next.B === ins.A || next.C === ins.A)) {
      const both = next.B === ins.A && next.C === ins.A;
      const other = next.B === ins.A ? next.C : next.B;
      const order = both ? 128 : next.B === ins.A ? 0 : 64;
      const kind = ARITH_KIND[ins.op] + ARITH_KIND[next.op] * 8 + order;
      const temp = tempDeadAt(i + 1, ins.A) ? 0 : ins.A + 1;
      out.push({ op: RegOp.FUSED_BINOP_BINOP, A: next.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: other, B: temp, C: kind });
      i += 2;
      continue;
    }

    if (canFuse && ARITH_KIND[ins.op] !== undefined && next.op === RegOp.FORLOOP) {
      out.push({ op: RegOp.FUSED_BINOP_FORLOOP, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({
        op: RegOp.EXTRAARG, A: next.A, B: ARITH_KIND[ins.op], C: 0,
        jumpTarget: i + 2 + next.C,
      });
      i += 2;
      continue;
    }
    if (canFuse && isJump(next) && ARITH_KIND[ins.op] !== undefined) {
      out.push({ op: RegOp.FUSED_BINOP_JMP, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({
        op: RegOp.EXTRAARG, A: ARITH_KIND[ins.op], B: 0, C: 0,
        jumpTarget: i + 2 + next.C,
      });
      i += 2;
      continue;
    }
    if (canFuse && isJump(next) && ins.op === RegOp.MOVE) {
      out.push({
        op: RegOp.FUSED_MOVE_JMP, A: ins.A, B: ins.B, C: 0,
        jumpTarget: i + 2 + next.C,
      });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }
    if (canFuse && isJump(next) && ins.op === RegOp.SETTABLE) {
      out.push({ op: RegOp.FUSED_SETTABLE_JMP, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({
        op: RegOp.EXTRAARG, A: 0, B: 0, C: 0,
        jumpTarget: i + 2 + next.C,
      });
      i += 2;
      continue;
    }
    if (canFuse && isJump(next) && ins.op === RegOp.CALL) {
      out.push({ op: RegOp.FUSED_CALL_JMP, A: ins.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({
        op: RegOp.EXTRAARG, A: 0, B: 0, C: 0,
        jumpTarget: i + 2 + next.C,
      });
      i += 2;
      continue;
    }
    if (canFuse && ins.op === RegOp.NEWTABLE && ins.B <= 8 &&
        next.op === RegOp.SETTABLE && next.A === ins.A) {
      out.push({ op: RegOp.FUSED_NEWTABLE_SETTABLE, A: ins.A, B: next.B, C: next.C });
      map[i + 1] = out.length - 1;
      i += 2;
      continue;
    }

    if (canFuse && ins.op === RegOp.MUL && next.op === RegOp.EQ &&
        instructions[i + 2] && instructions[i + 2].op === RegOp.JMP &&
        !targets.has(i + 2) &&
        ((next.B === ins.A) !== (next.C === ins.A))) {
      const other = next.B === ins.A ? next.C : next.B;
      out.push({ op: RegOp.FUSED_MUL_EQ_JMP, A: next.A, B: ins.B, C: ins.C });
      map[i + 1] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: other, B: ins.A, C: 0 });
      map[i + 2] = out.length;
      out.push({ op: RegOp.EXTRAARG, A: 0, B: 0, C: 0, jumpTarget: i + 3 + instructions[i + 2].C });
      i += 3;
      continue;
    }
    out.push({ ...ins });
    i += 1;
  }

  const arithK = {
    [RegOp.ADD]: RegOp.ADD_K, [RegOp.SUB]: RegOp.SUB_K,
    [RegOp.MUL]: RegOp.MUL_K, [RegOp.DIV]: RegOp.DIV_K,
    [RegOp.MOD]: RegOp.MOD_K, [RegOp.POW]: RegOp.POW_K,
    [RegOp.IDIV]: RegOp.IDIV_K,
  };
  const cmpK = {
    [RegOp.EQ]: RegOp.EQ_K, [RegOp.LT]: RegOp.LT_K, [RegOp.LE]: RegOp.LE_K,
  };
  for (const ins of out) {
    if (ins.op === RegOp.GETTABLE && ins.C >= RK_OFFSET) {
      ins.op = RegOp.GETTABLE_K; ins.C -= RK_OFFSET;
    } else if (ins.op === RegOp.SETTABLE && ins.B >= RK_OFFSET && ins.C >= RK_OFFSET) {
      ins.op = RegOp.SETTABLE_KK;
      ins.B -= RK_OFFSET;
      ins.C -= RK_OFFSET;
    } else if (ins.op === RegOp.SETTABLE && ins.B >= RK_OFFSET && ins.C < RK_OFFSET) {
      ins.op = RegOp.SETTABLE_KR;
      ins.B -= RK_OFFSET;
    } else if (arithK[ins.op] !== undefined && ins.C >= RK_OFFSET && ins.B < RK_OFFSET) {
      ins.op = arithK[ins.op]; ins.C -= RK_OFFSET;
    } else if ((ins.op === RegOp.ADD || ins.op === RegOp.MUL) &&
               ins.B >= RK_OFFSET && ins.C < RK_OFFSET) {
      const t = ins.B; ins.B = ins.C; ins.C = t - RK_OFFSET;
      ins.op = arithK[ins.op];
    } else if (cmpK[ins.op] !== undefined && ins.C >= RK_OFFSET && ins.B < RK_OFFSET) {
      ins.op = cmpK[ins.op]; ins.C -= RK_OFFSET;
    } else if (ins.op === RegOp.EQ && ins.B >= RK_OFFSET && ins.C < RK_OFFSET) {
      const t = ins.B; ins.B = ins.C; ins.C = t - RK_OFFSET;
      ins.op = RegOp.EQ_K;
    }
  }
  map[instructions.length] = out.length;

  out.forEach((ins, idx) => {
    if (ins.jumpTarget !== undefined) {
      ins.C = map[ins.jumpTarget] - (idx + 1);
      delete ins.jumpTarget;
    }

  });
  return { instructions: out, map };
}

function prepareInstructions(chunk, doFuse) {
  const instructions = [];
  for (let i = 0; i < chunk.nInstructions; i++) {
    instructions.push({
      op: chunk.code[i * 4], A: chunk.code[i * 4 + 1],
      B: chunk.code[i * 4 + 2], C: chunk.code[i * 4 + 3],
    });
  }
  if (!doFuse) return instructions;

  instructions.forEach((ins, idx) => {
    if (ins.op === RegOp.JMP || ins.op === RegOp.FORPREP ||
        ins.op === RegOp.FORLOOP || ins.op === RegOp.TFORLOOP) {
      ins.jumpTarget = idx + 1 + ins.C;
    }
  });
  const capturedRegs = new Set();
  for (const child of chunk.protos || []) {
    for (const [kind, index] of child.upvalues || []) {
      if (kind === 0) capturedRegs.add(index);
    }
  }
  let closureReads = null;
  for (let idx = 0; idx < instructions.length; idx++) {
    const ins = instructions[idx];
    if (ins.op !== RegOp.CLOSURE) continue;
    const child = (chunk.protos || [])[ins.B];
    if (!child) continue;
    if (!closureReads) closureReads = new Array(instructions.length).fill(null);
    closureReads[idx] = (child.upvalues || [])
      .filter(([kind]) => kind === 0).map(([, index]) => index);
  }
  const { instructions: fused, map } = fuseInstructions(instructions, capturedRegs, closureReads);
  fused.forEach((ins, idx) => {
    if (ins.jumpTarget !== undefined &&
        (ins.op === RegOp.JMP || ins.op === RegOp.FORPREP ||
         ins.op === RegOp.FORLOOP || ins.op === RegOp.TFORLOOP)) {
      ins.C = map[ins.jumpTarget] - (idx + 1);
      delete ins.jumpTarget;
    }
  });
  return fused;
}

export { prepareInstructions };

function collectProtos(root) {
  const list = [];
  const visit = (proto) => {
    proto._id = list.length;
    list.push(proto);
    for (const child of proto.protos || []) visit(child);
  };
  visit(root);
  return list;
}

const floatBuffer = new ArrayBuffer(8);
const floatView = new DataView(floatBuffer);
const floatBytes = new Uint8Array(floatBuffer);

const KEY_MOD = 65511;
const KEY_WRAP = 100000000000000;
function keyTerm(k) {
  return ((k % 251) + 251) % 251;
}
function evolveKey(k, sop, A, B, C, pc1) {
  let nk = k * 33 + sop * 131 + A * 3 + B + C + pc1 * 17;
  if (nk > KEY_WRAP || nk < -KEY_WRAP) nk = ((nk % KEY_MOD) + KEY_MOD) % KEY_MOD;
  return nk;
}
function chainStartKey(dseed, pc1) {
  return ((dseed % KEY_MOD) * 40503 + pc1 * 251 + 17) % KEY_MOD;
}

export function dialectPerm(dseed) {
  const perm = [];
  for (let i = 0; i < REG_OPCODE_COUNT; i++) perm.push(i);
  let state = (dseed ^ 0x9e3779b9) >>> 0;
  if (state === 0) state = 0x1234567;
  for (let i = REG_OPCODE_COUNT - 1; i >= 1; i--) {
    state = xorshift32(state);
    const j = state % (i + 1);
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  return perm;
}
const rand32 = () => Math.floor(Math.random() * 4294967296) >>> 0;
const randInt = (n) => Math.floor(Math.random() * n);

export function analyzeKeyFlow(instructions, perm, dseed) {
  const n = instructions.length;
  const K = new Float64Array(n);
  const hasK = new Uint8Array(n);
  const targets = [0];
  const isTarget = new Uint8Array(n);
  if (n > 0) isTarget[0] = 1;
  const consumed = new Uint8Array(n);
  let i = 0;
  while (i < n) {
    const ins = instructions[i];
    let len = 1;
    while (i + len < n && instructions[i + len].op === RegOp.EXTRAARG) {
      consumed[i + len] = 1;
      len++;
    }
    if (!hasK[i]) { K[i] = chainStartKey(dseed, i + 1); hasK[i] = 1; }
    const evolved = evolveKey(K[i], perm[ins.op], ins.A, ins.B, ins.C, i + 1);
    let fall = i + len;
    let jump = null;
    switch (ins.op) {
      case RegOp.JMP: case RegOp.FUSED_MOVE_JMP: case RegOp.FUSED_TEST_JMP:
        jump = i + 1 + ins.C;
        if (ins.op !== RegOp.FUSED_TEST_JMP) fall = null;
        break;
      case RegOp.FORPREP:
        jump = i + 1 + ins.C; fall = null; break;
      case RegOp.FORLOOP: case RegOp.TFORLOOP:
        jump = i + 1 + ins.C; break;
      case RegOp.EQ: case RegOp.LT: case RegOp.LE:
      case RegOp.TEST: case RegOp.TESTSET:
        jump = i + 2; break;
      case RegOp.LOADBOOL:
        if (ins.C !== 0) jump = i + 2;
        break;
      case RegOp.RETURN: case RegOp.TAILCALL:
        fall = null; break;
      case RegOp.FUSED_EQ_JMP: case RegOp.FUSED_LT_JMP:
      case RegOp.FUSED_LE_JMP: case RegOp.FUSED_TESTSET_JMP:
      case RegOp.FUSED_BINOP_FORLOOP: {
        const extra = instructions[i + 1];
        jump = extra ? i + 2 + extra.C : null;
        break;
      }
      case RegOp.FUSED_BINOP_JMP: case RegOp.FUSED_SETTABLE_JMP:
      case RegOp.FUSED_CALL_JMP: {
        const extra = instructions[i + 1];
        jump = extra ? i + 2 + extra.C : null;
        fall = null;
        break;
      }
      case RegOp.FUSED_MUL_EQ_JMP: {
        const extra = instructions[i + 2];
        jump = extra ? i + 3 + extra.C : null;
        break;
      }
      default:
        break;
    }
    if (jump !== null) {
      if (jump < 0 || jump >= n || consumed[jump] ||
          instructions[jump].op === RegOp.EXTRAARG) {
        return null;
      }
      if (!isTarget[jump]) { isTarget[jump] = 1; targets.push(jump); }
    }
    if (fall !== null && fall < n && !hasK[fall]) { K[fall] = evolved; hasK[fall] = 1; }
    i += len;
  }
  const checkpoints = new Map();
  for (const t of targets) {
    if (!hasK[t]) { K[t] = chainStartKey(dseed, t + 1); hasK[t] = 1; }
    checkpoints.set(t + 1, ((K[t] % KEY_MOD) + KEY_MOD) % KEY_MOD);
  }
  return { K, hasK, checkpoints };
}

export const CONST_MULTS = [37, 73, 111, 149, 197, 233];
function constHash(seed, protoId, constIdx, chunkIdx) {
  return (seed % 1000003 + (protoId + 1) * 40503 +
    (constIdx + 1) * 251 + chunkIdx * 101) % 1000003;
}
function encodeConstChunk(plain, seed, protoId, constIdx, chunkIdx, variant) {
  const h = constHash(seed, protoId, constIdx, chunkIdx);
  const p = h % 251, q = (h * 7) % 251, r = (h * 13) % 251;
  const out = new Uint8Array(plain.length);
  let state = (seed ^ Math.imul(protoId + 1, 0x9e3779b1) ^
    Math.imul(constIdx + 1, 0x85ebca6b) ^ Math.imul(chunkIdx + 1, 0x27d4eb2f)) >>> 0;
  if (state === 0) state = 0x1234567;
  let poly = r % 256;
  let polyStep = (p + q) % 256;
  for (let i = 0; i < plain.length; i++) {
    if (i > 0) {
      poly = (poly + polyStep) % 256;
      polyStep = (polyStep + 2 * p) % 256;
    }
    if (variant === 0) {
      out[i] = (plain[i] * CONST_MULTS[h % 6] + poly) % 256;
    } else {
      state = xorshift32(state);
      const kb = state & 0xff;
      if (variant === 1) {
        out[i] = (plain[i] + kb + poly) % 256;
      } else {
        const rot = 1 + (h % 7);
        const x = plain[i] ^ kb;
        out[i] = ((x << rot) | (x >>> (8 - rot))) & 0xff;
      }
    }
  }
  return out;
}
function chunkPermutation(nChunks, seed, protoId, constIdx) {
  const perm = [];
  for (let i = 0; i < nChunks; i++) perm.push(i);
  let state = (seed ^ Math.imul(protoId + 1, 0x9e3779b1) ^
    Math.imul(constIdx + 1, 0x85ebca6b) ^ 0x51ab3) >>> 0;
  if (state === 0) state = 0x1234567;
  for (let i = nChunks - 1; i >= 1; i--) {
    state = xorshift32(state);
    const j = state % (i + 1);
    [perm[i], perm[j]] = [perm[j], perm[i]];
  }
  return perm;
}

const FAKE_SUFFIX = ["Cache", "Handler", "Manager", "Temp", "Alt", "New",
  "Old", "2", "_v2", "List", "Table", "State", "Config", "Data"];

function mutateStringChars(s, count) {
  const chars = s.split("");
  const mutable = [];
  for (let i = 0; i < chars.length; i++) {
    if (/[A-Za-z0-9]/.test(chars[i])) mutable.push(i);
  }
  if (mutable.length === 0) return s;
  for (let n = 0; n < count; n++) {
    const pos = mutable[randInt(mutable.length)];
    const ch = chars[pos];
    if (ch >= "a" && ch <= "z") {
      chars[pos] = "abcdefghijklmnopqrstuvwxyz"[(ch.charCodeAt(0) - 97 + 1 + randInt(25)) % 26];
    } else if (ch >= "A" && ch <= "Z") {
      chars[pos] = "ABCDEFGHIJKLMNOPQRSTUVWXYZ"[(ch.charCodeAt(0) - 65 + 1 + randInt(25)) % 26];
    } else {
      chars[pos] = String((Number(ch) + 1 + randInt(9)) % 10);
    }
  }
  return chars.join("");
}
function styledSuffix(s) {
  const suffix = FAKE_SUFFIX[randInt(FAKE_SUFFIX.length)];
  const hasLower = /[a-z]/.test(s);
  const hasUpper = /[A-Z]/.test(s);
  if (hasUpper && !hasLower) return suffix.toUpperCase();
  if (hasLower && !hasUpper) {

    if (s.includes("_") && /^[A-Za-z]/.test(suffix)) {
      return "_" + suffix.toLowerCase();
    }
    return suffix.toLowerCase();
  }
  return suffix;
}
function fakeString(pool) {
  const roll = Math.random();
  if (pool.length > 0 && roll < 0.8) {

    let s = pool[randInt(pool.length)];
    const mode = Math.random();
    if (mode < 0.7) {
      s = mutateStringChars(s, 1 + (Math.random() < 0.35 ? 1 + randInt(2) : 0));
    } else if (mode < 0.85) {
      s = s + styledSuffix(s);
    } else if (s.length > 3) {

      s = mutateStringChars(s.slice(0, -1), 1);
    } else {
      s = mutateStringChars(s, 1);
    }
    return s;
  }
  const syll = ["ka", "ze", "mi", "to", "ra", "su", "no", "ha", "yu", "ki",
    "mo", "ta", "ri", "se", "na", "ko", "hi", "ma", "yo", "shi"];
  const targetLen = 3 + randInt(10);
  let s = "";
  while (s.length < targetLen) s += syll[randInt(syll.length)];
  s = s.slice(0, targetLen);
  if (Math.random() < 0.2) s = s[0].toUpperCase() + s.slice(1);
  if (Math.random() < 0.3) {
    const digits = String(randInt(100));
    s = s.slice(0, Math.max(2, targetLen - digits.length)) + digits;
  }
  return s;
}
function fakeNumber(pool) {
  if (pool.length > 0 && Math.random() < 0.5) {

    const v = pool[randInt(pool.length)];
    const r = v * (0.5 + Math.random() * 1.5);
    if (Number.isInteger(v) && Math.random() < 0.5) return Math.round(r);
    return r;
  }
  const roll = Math.random();
  if (roll < 0.35) return randInt(10000);
  if (roll < 0.55) return -(1 + randInt(10000));
  if (roll < 0.7) return (randInt(401) - 200) / 2;
  if (roll < 0.85) return (Math.random() < 0.5 ? -1 : 1) * (100000 + randInt(999900000));
  return (randInt(200001) - 100000) / 100;
}
function fakeConstValue(poolS, poolN) {
  return Math.random() < 0.6 ? fakeString(poolS) : fakeNumber(poolN);
}
function makeFakeProto(poolS, poolN, earlierFakes) {
  const K = [];

  const nK = 2 + randInt(19);
  for (let i = 0; i < nK; i++) K.push(fakeConstValue(poolS, poolN));

  if (!K.some((v) => typeof v === "string")) {
    K[randInt(K.length)] = fakeString(poolS);
  }
  const stringIdx = K.map((v, i) => (typeof v === "string" ? i : -1)).filter((i) => i >= 0);
  const maxRegs = 4 + randInt(37);
  const reg = () => randInt(maxRegs);
  const rk = () => (Math.random() < 0.5 ? reg() : RK_OFFSET + randInt(K.length));
  const ins = [];
  const target = 6 + randInt(75);
  const children = [];
  while (ins.length < target) {
    const roll = Math.random();
    if (roll < 0.13) {
      ins.push({ op: RegOp.LOADK, A: reg(), B: randInt(K.length), C: 0 });
    } else if (roll < 0.21) {
      ins.push({ op: RegOp.GETGLOBAL, A: reg(), B: stringIdx[randInt(stringIdx.length)], C: 0 });
    } else if (roll < 0.32) {
      const op = [RegOp.ADD, RegOp.MUL, RegOp.SUB][randInt(3)];
      ins.push({ op, A: reg(), B: reg(), C: rk() });
    } else if (roll < 0.41) {
      ins.push({ op: RegOp.GETTABLE, A: reg(), B: reg(), C: RK_OFFSET + stringIdx[randInt(stringIdx.length)] });
    } else if (roll < 0.48) {
      ins.push({ op: RegOp.SETTABLE, A: reg(), B: RK_OFFSET + stringIdx[randInt(stringIdx.length)], C: reg() });
    } else if (roll < 0.54) {
      ins.push({ op: RegOp.NEWTABLE, A: reg(), B: randInt(8), C: 0 });
    } else if (roll < 0.61) {
      ins.push({ op: RegOp.MOVE, A: reg(), B: reg(), C: 0 });
    } else if (roll < 0.68) {

      const skip = 1 + randInt(2);
      if (Math.random() < 0.5) ins.push({ op: RegOp.TEST, A: reg(), B: randInt(2), C: 0 });
      else ins.push({ op: RegOp.EQ, A: randInt(2), B: reg(), C: rk() });
      ins.push({ op: RegOp.JMP, A: 0, B: 0, C: skip });
      for (let s = 0; s < skip; s++) {
        ins.push({ op: RegOp.LOADK, A: reg(), B: randInt(K.length), C: 0 });
      }
    } else if (roll < 0.73 && earlierFakes.length > 0) {
      const child = earlierFakes[randInt(earlierFakes.length)];
      let childIdx = children.indexOf(child);
      if (childIdx < 0) { children.push(child); childIdx = children.length - 1; }
      ins.push({ op: RegOp.CLOSURE, A: reg(), B: childIdx, C: 0 });
    } else if (roll < 0.79) {

      const A = reg();
      const B = 1 + randInt(Math.min(4, maxRegs - A));
      const C = [0, 1, 2, 2, 3][randInt(5)];
      ins.push({ op: RegOp.CALL, A, B, C });
    } else if (roll < 0.82) {
      ins.push({ op: RegOp.SETGLOBAL, A: reg(), B: stringIdx[randInt(stringIdx.length)], C: 0 });
    } else if (roll < 0.85) {

      const B = randInt(maxRegs - 1);
      const C = B + 1 + randInt(Math.min(3, maxRegs - 1 - B));
      ins.push({ op: RegOp.CONCAT, A: reg(), B, C });
    } else if (roll < 0.9) {
      const op = [RegOp.UNM, RegOp.NOT, RegOp.LEN][randInt(3)];
      ins.push({ op, A: reg(), B: reg(), C: 0 });
    } else if (roll < 0.93) {

      const A = reg();
      const B = 1 + randInt(Math.min(4, maxRegs - A));
      ins.push({ op: RegOp.LOADNIL, A, B, C: 0 });
    } else if (roll < 0.96) {

      const A = randInt(maxRegs - 1);
      ins.push({ op: RegOp.SELF, A, B: A + 1, C: RK_OFFSET + stringIdx[randInt(stringIdx.length)] });
    } else {
      ins.push({ op: RegOp.LOADBOOL, A: reg(), B: randInt(2), C: 0 });
    }
  }
  if (Math.random() < 0.7) ins.push({ op: RegOp.RETURN, A: reg(), B: 2, C: 0 });
  else ins.push({ op: RegOp.RETURN, A: 0, B: 1, C: 0 });
  const code = new Int32Array(ins.length * 4);
  ins.forEach((x, i) => {
    code[i * 4] = x.op; code[i * 4 + 1] = x.A;
    code[i * 4 + 2] = x.B; code[i * 4 + 3] = x.C;
  });
  return {
    nParams: randInt(7),
    isVararg: Math.random() < 0.3,
    usesVararg: false,
    maxRegs,
    K,
    code,
    nInstructions: ins.length,
    protos: children,
    upvalues: [],
    _fake: true,
  };
}

const SHUFFLE_DIRECT_JUMP = new Set([
  RegOp.JMP, RegOp.FORPREP, RegOp.FORLOOP, RegOp.TFORLOOP,
  RegOp.FUSED_TEST_JMP, RegOp.FUSED_MOVE_JMP,
]);
const SHUFFLE_EXTRA1_JUMP = new Set([
  RegOp.FUSED_EQ_JMP, RegOp.FUSED_LT_JMP, RegOp.FUSED_LE_JMP,
  RegOp.FUSED_TESTSET_JMP, RegOp.FUSED_BINOP_FORLOOP,
  RegOp.FUSED_BINOP_JMP, RegOp.FUSED_SETTABLE_JMP, RegOp.FUSED_CALL_JMP,
]);
const SHUFFLE_NO_FALL = new Set([
  RegOp.JMP, RegOp.FORPREP, RegOp.FUSED_MOVE_JMP, RegOp.FUSED_BINOP_JMP,
  RegOp.FUSED_SETTABLE_JMP, RegOp.FUSED_CALL_JMP, RegOp.RETURN,
  RegOp.TAILCALL, RegOp.FUSED_LOADK_RET, RegOp.FUSED_MOVE_RET,
  RegOp.FUSED_BINOP_RET,
]);
const SHUFFLE_SKIP = new Set([
  RegOp.EQ, RegOp.LT, RegOp.LE, RegOp.TEST, RegOp.TESTSET,
]);
export function shuffleBlocks(instructions, dseed, protoId) {
  const n = instructions.length;
  if (n < 12) return instructions;

  const unitStart = [];
  const unitOf = new Int32Array(n).fill(-1);
  for (let i = 0; i < n; i++) {
    if (instructions[i].op !== RegOp.EXTRAARG) {
      unitOf[i] = unitStart.length;
      unitStart.push(i);
    }
  }
  const nUnits = unitStart.length;
  if (nUnits < 8) return instructions;
  const unitEnd = (u) => (u + 1 < nUnits ? unitStart[u + 1] : n);

  const jumpTarget = new Int32Array(nUnits).fill(-1);
  const jumpCarrier = new Int32Array(nUnits).fill(-1);
  for (let u = 0; u < nUnits; u++) {
    const i = unitStart[u];
    const ins = instructions[i];
    let carrier = -1;
    if (SHUFFLE_DIRECT_JUMP.has(ins.op)) carrier = i;
    else if (SHUFFLE_EXTRA1_JUMP.has(ins.op)) carrier = i + 1;
    else if (ins.op === RegOp.FUSED_MUL_EQ_JMP) carrier = i + 2;
    if (carrier >= 0) {
      if (carrier >= unitEnd(u)) return instructions;
      const target = carrier + 1 + instructions[carrier].C;
      if (target < 0 || target >= n || unitOf[target] < 0) return instructions;
      jumpTarget[u] = target;
      jumpCarrier[u] = carrier;
    }
  }
  const isSkip = (u) => {
    const ins = instructions[unitStart[u]];
    return SHUFFLE_SKIP.has(ins.op) ||
      (ins.op === RegOp.LOADBOOL && ins.C !== 0);
  };

  const leader = new Uint8Array(nUnits);
  leader[0] = 1;
  for (let u = 0; u < nUnits; u++) {
    if (jumpTarget[u] >= 0) leader[unitOf[jumpTarget[u]]] = 1;
    const ins = instructions[unitStart[u]];
    if (SHUFFLE_NO_FALL.has(ins.op) || jumpTarget[u] >= 0) {
      if (u + 1 < nUnits) leader[u + 1] = 1;
    }
    if (isSkip(u) && u + 2 < nUnits) leader[u + 2] = 1;
  }

  for (let u = 0; u < nUnits; u++) {
    if (isSkip(u) && u + 1 < nUnits && leader[u + 1] &&
        unitStart[u + 1] !== 0) {
      for (let v = 0; v < nUnits; v++) {
        if (jumpTarget[v] === unitStart[u + 1]) return instructions;
      }
      leader[u + 1] = 0;
    }
  }
  const blocks = [];
  for (let u = 0; u < nUnits; u++) {
    if (leader[u] || blocks.length === 0) blocks.push([]);
    blocks[blocks.length - 1].push(u);
  }
  if (blocks.length < 3) return instructions;
  const blockOfUnit = new Int32Array(nUnits);
  blocks.forEach((block, bi) => block.forEach((u) => { blockOfUnit[u] = bi; }));

  const fallBlock = blocks.map((block) => {
    const last = block[block.length - 1];
    const ins = instructions[unitStart[last]];
    if (SHUFFLE_NO_FALL.has(ins.op)) return null;
    if (isSkip(last)) {

      return last + 2 < nUnits ? blockOfUnit[last + 2] : null;
    }
    return last + 1 < nUnits ? blockOfUnit[last + 1] : null;
  });

  let state = ((dseed ^ Math.imul(protoId + 1, 0x85ebca6b) ^ 0xb10c5eed) >>> 0) || 0x1234567;
  const order = blocks.map((_, bi) => bi);
  for (let i = order.length - 1; i > 1; i--) {
    state = xorshift32(state);
    const j = 1 + (state % i);
    [order[i], order[j]] = [order[j], order[i]];
  }
  if (order.every((bi, idx) => bi === idx)) return instructions;
  const out = [];
  const newIndexOf = new Int32Array(n).fill(-1);
  const pendingJumps = [];
  order.forEach((bi, position) => {
    const block = blocks[bi];
    for (const u of block) {
      for (let i = unitStart[u]; i < unitEnd(u); i++) {
        newIndexOf[i] = out.length;
        out.push({ ...instructions[i] });
      }
      if (jumpTarget[u] >= 0) {
        pendingJumps.push({
          carrierOutIdx: newIndexOf[jumpCarrier[u]],
          targetOrigIdx: jumpTarget[u],
        });
      }
    }
    const fall = fallBlock[bi];
    const nextBlock = position + 1 < order.length ? order[position + 1] : null;
    if (fall !== null && fall !== nextBlock) {
      pendingJumps.push({
        carrierOutIdx: out.length,
        targetOrigIdx: unitStart[blocks[fall][0]],
      });
      out.push({ op: RegOp.JMP, A: 0, B: 0, C: 0 });
    }
  });
  for (const pj of pendingJumps) {
    out[pj.carrierOutIdx].C = newIndexOf[pj.targetOrigIdx] - (pj.carrierOutIdx + 1);
  }
  return out;
}

function serializeChunk(root, opts) {
  const legacy = opts.legacyFormat === true;

  const off = opts.poly5Off || {};
  const protos = collectProtos(root);
  const stats = {
    realProtos: protos.length, fakeProtos: 0, fakeConsts: 0,
    fakeIns: 0, checkpoints: 0, keyProtos: 0,
  };
  if (!legacy && !off.fake) {

    let totalIns = 0, totalK = 0;
    const poolS = [], poolN = [];

    let seenS = 0, seenN = 0;
    for (const proto of protos) {
      totalIns += proto.nInstructions || 0;
      totalK += proto.K.length;
      for (const v of proto.K) {
        if (typeof v === "string" && v.length >= 2 && v.length <= 80) {
          seenS++;
          if (poolS.length < 512) poolS.push(v);
          else {
            const j = randInt(seenS);
            if (j < 512) poolS[j] = v;
          }
        } else if (typeof v === "number") {
          seenN++;
          if (poolN.length < 512) poolN.push(v);
          else {
            const j = randInt(seenN);
            if (j < 512) poolN[j] = v;
          }
        }
      }
    }

    const fakeConstRatio = 0.10 + Math.random() * 0.12;
    const fakeInsRatio = 0.08 + Math.random() * 0.12;
    const fakeProtoRatio = 0.15 + Math.random() * 0.25;
    let fakeConstBudget = Math.max(24, Math.floor(totalK * fakeConstRatio));

    const allocOrder = [...protos];
    for (let i = allocOrder.length - 1; i > 0; i--) {
      const j = randInt(i + 1);
      [allocOrder[i], allocOrder[j]] = [allocOrder[j], allocOrder[i]];
    }
    for (const proto of allocOrder) {
      if (fakeConstBudget <= 0) break;
      if (proto.K.length < 3) continue;
      const nFake = Math.min(16, Math.max(1, Math.floor(proto.K.length * fakeConstRatio)), fakeConstBudget);
      for (let i = 0; i < nFake; i++) proto.K.push(fakeConstValue(poolS, poolN));
      fakeConstBudget -= nFake;
      stats.fakeConsts += nFake;
    }
    const fakeInsBudget = Math.floor(totalIns * fakeInsRatio);
    let nFakeProtos = Math.min(
      2000,
      Math.ceil(protos.length * fakeProtoRatio),

      Math.floor(fakeInsBudget / 40),
    );
    if (totalIns < 400) nFakeProtos = Math.max(nFakeProtos, 2);
    const earlierFakes = [];
    for (let i = 0; i < nFakeProtos; i++) {
      const fake = makeFakeProto(poolS, poolN, earlierFakes);
      fake._id = protos.length;
      protos.push(fake);
      earlierFakes.push(fake);
      stats.fakeProtos++;
      stats.fakeIns += fake.nInstructions;
      stats.fakeConsts += fake.K.length;
    }
  }

  let boundaryId = -1;
  let boundarySplit = -1;
  if (opts.atMarker && opts.atMarker.length === 3) {
    for (const proto of protos) {
      const idxs = opts.atMarker.map((k) => proto.K.indexOf(k));
      if (idxs.every((i) => i >= 0)) {
        boundaryId = proto._id;
        boundarySplit = Math.max(...idxs);
        break;
      }
    }
  }
  const atMix = boundaryId >= 0 && opts.stringEncoding;
  const opFreq = new Int32Array(256);

  let expectedChash = 0;
  const encHashStep = (h, v) => {
    const m = ((v % 1000003) + 1000003) % 1000003;
    return (h * 31 + m + 7) % 2147483647;
  };
  const ks = opKeystream(opts.seed);
  const fmt = legacy ? null : deriveFmt(opts.seed);
  _varintMask = fmt ? { ks, odd: fmt.odd } : null;
  const fmt3 = opts.fmt3 === true && !legacy;
  const records = [];
  const out = new ByteWriter(1 << 20);
  let nextGcAt = 512 * 1024;
  if (!fmt3) varint(out, protos.length);
  const constVariant = ((opts.seed % 3) + 3) % 3;
  for (const proto of protos) {
    let instructions = prepareInstructions(proto, opts.opcodeFusion);

    const dseed = legacy ? 0 : rand32();
    if (!legacy && !off.dialect) {
      instructions = shuffleBlocks(instructions, dseed, proto._id);
    }
    const perm = legacy || off.dialect ? opts.opcodePerm : dialectPerm(dseed);
    const keyFlow = legacy || off.key ? null : analyzeKeyFlow(instructions, perm, dseed);
    if (keyFlow) {
      stats.keyProtos++;
      stats.checkpoints += keyFlow.checkpoints.size;
    }

    let regionMode = 1;
    let splitIndex = 0;
    if (atMix) {
      if (proto._id === 0 && boundaryId > 0) {

        const childIds = (proto.protos || []).map((c) => c._id);
        let split = -1;
        let foundMarker = false;
        for (const ins of instructions) {
          if (ins.op === RegOp.CLOSURE && childIds[ins.B] === boundaryId) {
            foundMarker = true;
            break;
          }
          if (ins.op === RegOp.LOADK || ins.op === RegOp.LOADKX ||
              ins.op === RegOp.GETGLOBAL || ins.op === RegOp.SETGLOBAL ||
              ins.op === RegOp.FUSED_LOADK_RET || ins.op === RegOp.FUSED_LOADK_MOVE ||
              ins.op === RegOp.FUSED_LOADKK || ins.op === RegOp.FUSED_GGET ||
              ins.op === RegOp.FUSED_GGET_CALL || ins.op === RegOp.FUSED_GGET_TABLE_CALL ||
              ins.op === RegOp.SETTABLE_KR || ins.op === RegOp.SETTABLE_KK) {
            if (ins.B > split) split = ins.B;
          }

          if (ins.op === RegOp.GETTABLE_K || ins.op === RegOp.SETTABLE_KK ||
              (ins.op >= RegOp.ADD_K && ins.op <= RegOp.LE_K)) {
            if (ins.C > split) split = ins.C;
          }

          if (ins.op === RegOp.EXTRAARG && ins.A >= RK_OFFSET &&
              ins.A - RK_OFFSET > split) {
            split = ins.A - RK_OFFSET;
          }
          for (const operand of [ins.B, ins.C]) {
            if (operand >= RK_OFFSET && operand - RK_OFFSET > split) {
              split = operand - RK_OFFSET;
            }
          }
        }
        if (foundMarker) { regionMode = 2; splitIndex = split + 1; }
        else regionMode = 0;
      }
      else if (proto._id < boundaryId) regionMode = 0;
      else if (proto._id === boundaryId) { regionMode = 2; splitIndex = boundarySplit + 1; }
      else regionMode = 1;
    }
    const vflags = (proto.isVararg ? 1 : 0) + (proto.usesVararg ? 2 : 0) + (legacy || off.dialect ? 0 : 4);
    if (!fmt3) {
      varint(out, proto.nParams);
      out.push(vflags);
      varint(out, proto.maxRegs);
      varint(out, regionMode);
      varint(out, splitIndex);
      varint(out, proto.K.length);
    }

    const cw = fmt3 ? new ByteWriter(4096) : out;
    proto.K.forEach((value, constIdx) => {
      const isUser = regionMode === 1 || (regionMode === 2 && constIdx >= splitIndex);
      if (value === null) cw.push(0);
      else if (value === false) cw.push(1);
      else if (value === true) cw.push(2);
      else if (typeof value === "number") {
        if (!legacy && !off.consts && Number.isInteger(value) && !Object.is(value, -0) &&
            Math.abs(value) < 1125899906842624) {

          cw.push(5);
          const bits = Math.max(12, Math.min(50,
            Math.floor(Math.log2(Math.abs(value) + 1)) + 2 + randInt(9)));
          let q = 2 ** (bits - 1) + Math.floor(Math.random() * 2 ** (bits - 1));
          if (Math.random() < 0.5) q = -q;
          varint(cw, zigzag(value + q));
          varint(cw, zigzag(q));
        } else if (!legacy && !off.consts) {

          cw.push(6);
          floatView.setFloat64(0, value, true);
          const enc = encodeConstChunk(
            Uint8Array.from(floatBytes), opts.seed, proto._id, constIdx, 0, constVariant);
          varint(cw, enc.length);
          cw.write(enc);
        } else {
          cw.push(3);
          floatView.setFloat64(0, value, true);
          cw.write(floatBytes);
        }
      } else if (typeof value === "string") {
        const bytes = utf8Bytes(value);
        if (!legacy && !off.consts && opts.stringEncoding && bytes.length > 64) {

          cw.push(8);
          varint(cw, bytes.length);
          const nChunks = Math.ceil(bytes.length / 64);
          const permChunks = chunkPermutation(nChunks, opts.seed, proto._id, constIdx);
          for (const origIdx of permChunks) {
            const chunk = bytes.subarray(origIdx * 64, Math.min(bytes.length, origIdx * 64 + 64));
            cw.write(encodeConstChunk(chunk, opts.seed, proto._id, constIdx, origIdx, constVariant));
          }
        } else if (!legacy && !off.consts && opts.stringEncoding) {

          cw.push(7);
          varint(cw, bytes.length);
          cw.write(encodeConstChunk(bytes, opts.seed, proto._id, constIdx, 0, constVariant));
        } else {
          cw.push(4);
          if (opts.stringEncoding) {
            let state = (opts.seed ^ Math.imul(proto._id + 1, 0x9e3779b1) ^
              Math.imul(constIdx + 1, 0x85ebca6b)) >>> 0;
            if (state === 0) state = 0x1234567;
            for (let i = 0; i < bytes.length; i++) {
              state = xorshift32(state);
              bytes[i] ^= state & 0xff;
            }
          }
          varint(cw, bytes.length);
          cw.write(bytes);
        }
      } else {
        cw.push(0);
      }
      void isUser;
    });

    let minB = 0, minC = 0;
    for (const ins of instructions) {
      if (ins.B < minB) minB = ins.B;
      if (ins.C < minC) minC = ins.C;
    }
    let cipherMod = 0;
    if (opts.streamCipher) {
      let maxZ = 0;
      for (const ins of instructions) {
        maxZ = Math.max(maxZ, ins.B - minB, ins.C - minC);
      }
      if (maxZ < 16777216) {
        cipherMod = 1024;
        while (cipherMod <= maxZ) cipherMod *= 2;
      }
    }
    if (!fmt3) {
      varint(out, cipherMod);
      varint(out, zigzag(minB));
      varint(out, zigzag(minC));
      varint(out, instructions.length);
    }
    const opW = fmt3 ? new ByteWriter(instructions.length + 16) : null;
    const aW = fmt3 ? new ByteWriter(instructions.length * 2 + 16) : null;
    const bW = fmt3 ? new ByteWriter(instructions.length * 2 + 16) : null;
    const cW = fmt3 ? new ByteWriter(instructions.length * 2 + 16) : null;
    const ko = (proto._id * 131 + (opts.seed % 1024)) % 1024;

    let encHash = 2166136261 % 2147483647;
    encHash = encHashStep(encHash, proto.nParams);
    encHash = encHashStep(encHash, proto.maxRegs);
    encHash = encHashStep(encHash, minB);
    encHash = encHashStep(encHash, minC);
    encHash = encHashStep(encHash, instructions.length);
    encHash = encHashStep(encHash, proto.K.length);
    if (!fmt3) out.ensure(instructions.length * 6 + 64);
    const seedMod1024 = opts.seed % 1024;
    const seedCipher = cipherMod > 0 ? opts.seed % cipherMod : 0;
    const kbMul = cipherMod > 0 ? 2654435761 % cipherMod : 0;
    const kcMul = cipherMod > 0 ? 2246822519 % cipherMod : 0;
    for (let pc = 0; pc < instructions.length; pc++) {
      const ins = instructions[pc];
      opFreq[ins.op]++;

      const shuffledOp = perm[ins.op];
      let A = ins.A, B = ins.B - minB, C = ins.C - minC;
      if (opts.streamCipher) {

        const plainA = A, plainB = B;
        A = A + ((seedMod1024 + (pc + 1) * 40503) % 1024);
        if (cipherMod > 0) {
          const pcMod = (pc + 1) % cipherMod;
          const kb = (seedCipher + pcMod * kbMul) % cipherMod;
          const kc = (seedCipher * 31 + pcMod * kcMul) % cipherMod;
          B = (B + kb + plainA + shuffledOp) % cipherMod;
          C = (C + kc + plainB) % cipherMod;
        } else {
          B = B + plainA + shuffledOp;
          C = C + plainB;
        }
      }

      const kTerm = keyFlow && keyFlow.hasK[pc] ? keyTerm(keyFlow.K[pc]) : 0;
      const opByte = (shuffledOp + ks[(pc + 1 + ko) % 1024] + (A % 251) + kTerm) % 256;
      if (fmt3) {
        opW.push(opByte);
        varint(aW, A);
        varint(bW, B);
        varint(cW, C);
      } else {
        out.push(opByte);
        varint(out, A);
        varint(out, B);
        varint(out, C);
      }
      const storedB = opts.streamCipher && cipherMod > 0 ? B - seedCipher : B;
      const storedC = opts.streamCipher && cipherMod > 0 ? C - ((seedCipher * 31) % cipherMod) : C;
      encHash = encHashStep(encHash, opByte);
      encHash = encHashStep(encHash, A);
      encHash = encHashStep(encHash, storedB);
      encHash = encHashStep(encHash, storedC);
    }

    const childIds = (proto.protos || []).map((c) => c._id);
    const ups = proto.upvalues || [];
    const upFlat = ups.map(([kind, index]) => (kind === 0 ? index : -(index + 1)));
    if (!fmt3) {
      varint(out, childIds.length);
      for (const id of childIds) varint(out, id);
      varint(out, ups.length);
      for (const v of upFlat) varint(out, zigzag(v));
    }

    let hash = 2166136261;
    for (const ins of instructions) {
      hash = Math.imul(hash ^ (ins.op + 1), 16777619) >>> 0;
      hash = Math.imul(hash ^ (ins.A + 7), 16777619) >>> 0;
      hash = Math.imul(hash ^ (ins.B + 13), 16777619) >>> 0;
      hash = Math.imul(hash ^ (ins.C + 29), 16777619) >>> 0;
    }
    const hashMod = hash % 2147483647;
    encHash = encHashStep(encHash, hashMod);
    const chk = (!legacy && !off.dialect && keyFlow)
      ? [...keyFlow.checkpoints.entries()].sort((a, b) => a[0] - b[0]) : [];
    if (!fmt3) {
      varint(out, hashMod);
      varint(out, encHash);
      if (!legacy && !off.dialect) {
        varint(out, dseed);
        varint(out, chk.length);
        let prevPc = 0;
        for (const [chkPc, chkKey] of chk) {
          varint(out, chkPc - prevPc);
          varint(out, chkKey);
          prevPc = chkPc;
        }
      }
    } else {
      records.push({
        id: proto._id, nParams: proto.nParams, vflags,
        maxRegs: proto.maxRegs, regionMode, splitIndex,
        nK: proto.K.length, cipherMod, minB, minC,
        nIns: instructions.length, childIds, upFlat,
        hash: hashMod, encHash, dseed, chk,
        constBytes: cw.finish(), opBytes: opW.finish(),
        aBytes: aW.finish(), bBytes: bW.finish(), cBytes: cW.finish(),
      });
    }
    expectedChash = (expectedChash * 31 + (hash % 2147483647) +
      instructions.length * 4) % 4294967296;
    if (out.length >= nextGcAt) {
      nextGcAt = out.length + 512 * 1024;
      gcHintLarge(out.length);
    }
  }
  _varintMask = null;
  if (fmt3) return { records, atMix, opFreq, expectedChash, stats };
  return { bytes: out.finish(), atMix, opFreq, expectedChash, stats };
}

function assembleFmt3(records, seed, fmt, key, nonce) {
  const ks = opKeystream(seed);
  const mask = { ks, odd: fmt.odd };
  const segPlains = records.map((rec) => {
    const constComp = sklzCompress(rec.constBytes, fmt);
    const plains = [constComp, rec.opBytes, rec.aBytes, rec.bBytes, rec.cBytes];
    const coded = plains.map((pl, si) => rangeEncode(pl, seed, rec.id, si));
    const head = new ByteWriter(64);
    _varintMask = mask;
    for (let si = 0; si < 5; si++) { varint(head, coded[si].length); varint(head, plains[si].length); }
    varint(head, rec.constBytes.length);
    _varintMask = null;
    const order = streamOrder(seed, rec.id);
    const blockSize = 1024 + (seed % 4) * 1024;
    const total = head.length + coded.reduce((a, c) => a + c.length, 0);
    const seg = new ByteWriter(total);
    seg.write(head.finish());
    const offs = [0, 0, 0, 0, 0];
    let remaining = coded.reduce((a, c) => a + c.length, 0);
    while (remaining > 0) {
      for (const si of order) {
        const take = Math.min(blockSize, coded[si].length - offs[si]);
        if (take > 0) {
          seg.write(coded[si].subarray(offs[si], offs[si] + take));
          offs[si] += take;
          remaining -= take;
        }
      }
    }
    return seg.finish();
  });

  const storage = records.map((_, i) => i);
  let st = ((seed ^ 0x51ab3c9d) >>> 0) || 0x1234567;
  for (let i = storage.length - 1; i > 0; i--) {
    st = xorshift32(st);
    const j = st % (i + 1);
    const t = storage[i]; storage[i] = storage[j]; storage[j] = t;
  }
  const segIdxOf = new Array(records.length);
  storage.forEach((recIdx, pos) => { segIdxOf[recIdx] = pos + 1; });
  const buildIndex = (segOffs) => {
    const w = new ByteWriter(4096);
    _varintMask = mask;
    varint(w, records.length);
    records.forEach((rec, ri) => {
      varint(w, rec.nParams);
      w.push(rec.vflags);
      varint(w, rec.maxRegs);
      varint(w, rec.regionMode);
      varint(w, rec.splitIndex);
      varint(w, rec.nK);
      varint(w, rec.cipherMod);
      varint(w, zigzag(rec.minB));
      varint(w, zigzag(rec.minC));
      varint(w, rec.nIns);
      varint(w, rec.childIds.length);
      for (const id of rec.childIds) varint(w, id);
      varint(w, rec.upFlat.length);
      for (const v of rec.upFlat) varint(w, zigzag(v));
      varint(w, rec.hash);
      varint(w, rec.encHash);
      varint(w, rec.dseed);
      varint(w, rec.chk.length);
      let prevPc = 0;
      for (const [chkPc, chkKey] of rec.chk) {
        varint(w, chkPc - prevPc);
        varint(w, chkKey);
        prevPc = chkPc;
      }
      varint(w, segOffs[ri]);
      varint(w, segPlains[ri].length);
      varint(w, fnv1a(segPlains[ri]));
      varint(w, segIdxOf[ri]);
    });
    _varintMask = null;
    return w.finish();
  };

  const segOffs = new Array(records.length);
  {
    let off = 0;
    for (const recIdx of storage) {
      segOffs[recIdx] = off;
      off += segPlains[recIdx].length;
    }
  }
  const indexPlain = buildIndex(segOffs);
  const indexComp = sklzCompress(indexPlain, fmt);
  const indexCoded = rangeEncode(indexComp, seed, 0, 9);
  let headerLen = 0;
  let head = null;
  for (let iter = 0; iter < 8; iter++) {
    head = new ByteWriter(32);
    _varintMask = mask;
    varint(head, headerLen);
    varint(head, indexCoded.length);
    varint(head, indexComp.length);
    varint(head, records.length);
    _varintMask = null;
    if (head.length === headerLen) break;
    headerLen = head.length;
  }
  const encryptSeg = (plain, segIdx) => {
    const nonceSeg = nonce.slice();
    for (let i = 0; i < 4; i++) nonceSeg[8 + i] ^= (segIdx >>> (i * 8)) & 255;
    const enc = chacha20(key, nonceSeg, plain);
    return chainTransform(enc, seed, (0xB10BCAFE ^ segIdx) >>> 0);
  };
  const parts = [head.finish(), encryptSeg(indexCoded, 0)];
  for (const recIdx of storage) {
    parts.push(encryptSeg(segPlains[recIdx], segIdxOf[recIdx]));
  }
  const totalLen = parts.reduce((a, c) => a + c.length, 0);
  const container = new Uint8Array(totalLen);
  let pos = 0;
  for (const part of parts) { container.set(part, pos); pos += part.length; }
  return {
    checksum: fnv1a(indexPlain),
    encryptedLen: totalLen,
    blob: base85Encode(container),
  };
}

import { buildRuntime } from "./vm-runtime.js";

export function generateRegVM(chunk, options = {}) {
  const seed = (options.polymorphicSeed !== undefined
    ? options.polymorphicSeed
    : (Date.now() ^ Math.floor(Math.random() * 4294967296))) >>> 0;
  const rng = makeRng(seed ^ 0x5eed);
  const disabled = new Set(options.disableFeatures || []);
  const forced = new Set(options.forceFeatures || []);
  const feature = (name, defaultOn) => {
    if (disabled.has(name)) return false;
    if (forced.has(name)) return true;
    return defaultOn;
  };
  const opcodeShuffle = feature("opcodeShuffle", true);
  const streamCipher = feature("streamCipher", true);
  const stringEncoding = feature("stringEncoding", true);
  const opcodeFusion = feature("opcodeFusion", true);
  void feature("dispatchHardening", true);
  void feature("controlFlowFlattening", false);

  const opId = [];
  for (let i = 0; i < REG_OPCODE_COUNT; i++) opId.push(i);
  if (opcodeShuffle) {
    for (let i = opId.length - 1; i > 0; i--) {
      const j = rngInt(rng, i + 1);
      [opId[i], opId[j]] = [opId[j], opId[i]];
    }
  }

  let envDependent = false;
  {
    const stack = [chunk];
    while (stack.length && !envDependent) {
      const proto = stack.pop();
      for (const v of proto.K || []) {
        if (v === "getfenv" || v === "setfenv") { envDependent = true; break; }
      }
      for (const child of proto.protos || []) stack.push(child);
    }
  }
  const fmt3 = options.legacyFormat !== true && options.fmt3 !== false;
  let { bytes, records, atMix, opFreq, expectedChash, stats } = serializeChunk(chunk, {
    seed, opcodePerm: opId, streamCipher, stringEncoding, opcodeFusion,
    atMarker: options.atMarker || null,
    legacyFormat: options.legacyFormat === true,
    poly5Off: options.poly5Off || null,
    fmt3,
  });
  chunk = null;
  if (bytes) gcHintLarge(bytes.length);
  const fmt2 = options.legacyFormat !== true;
  const fmt = fmt2 ? deriveFmt(seed) : null;

  const key = [];
  for (let i = 0; i < 32; i++) key.push(Math.floor(rng() * 256));
  const nonce = [];
  for (let i = 0; i < 12; i++) nonce.push(Math.floor(rng() * 256));

  const jsPipeline = () => {
    const compressed = sklzCompress(bytes, fmt);
    let encrypted = chacha20(key, nonce, compressed);
    const encryptedLen = encrypted.length;
    if (fmt2) encrypted = chainTransform(encrypted, seed, 0xB10BCAFE);
    return { checksum: fnv1a(bytes), encryptedLen, blob: base85Encode(encrypted) };
  };
  let pipe = null;
  if (fmt3) {
    pipe = assembleFmt3(records, seed, fmt, key, nonce);
    records = null;
  } else if (bytes.length >= 8192) {
    const params = Buffer.alloc(53);
    params[0] = fmt2 ? 1 : 0;
    params[1] = fmt ? fmt.T : 128;
    params[2] = fmt && fmt.offSwap ? 1 : 0;
    params.writeUInt16LE(fmt ? fmt.offXor : 0, 3);
    params.writeUInt32LE(seed >>> 0, 5);
    Buffer.from(key).copy(params, 9);
    Buffer.from(nonce).copy(params, 41);
    const maxBlob = Math.ceil((bytes.length + bytes.length / 96 + 16) * 1.25) + 64;
    const res = runNativeOp(2, params, Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength), maxBlob);
    if (res && res.params.length === 8) {
      const cand = {
        checksum: res.params.readUInt32LE(0),
        encryptedLen: res.params.readUInt32LE(4),
        blob: res.output.toString("latin1"),
      };
      if (nativeOpVerified(2)) {
        pipe = cand;
      } else {
        const ref = jsPipeline();
        const ok = cand.checksum === ref.checksum &&
          cand.encryptedLen === ref.encryptedLen && cand.blob === ref.blob;
        markNativeOp(2, ok);
        pipe = ok ? cand : ref;
      }
    }
  }
  if (!pipe) pipe = jsPipeline();
  const checksum = pipe.checksum;
  const encryptedLen = pipe.encryptedLen;
  const blob = pipe.blob;
  bytes = null;
  gcHintLarge(blob.length);

  const vmDeltaPad = options.vmDeltaPad || 0;
  const contextPlaceId = Number.isSafeInteger(options.contextPlaceId) && options.contextPlaceId > 0
    ? options.contextPlaceId : null;
  const contextPad = contextPlaceId ? contextPadBytes(contextPlaceId) : null;
  const maskedKey = key.map((b, i) => {
    const padByte = Math.floor(vmDeltaPad / 256 ** (i % 4)) % 256;
    return b ^ padByte ^ (contextPad ? contextPad[i] : 0);
  });

  const storedKey = fmt2
    ? Array.from(chainTransform(
        Uint8Array.from(key.map((b, i) => b ^ (contextPad ? contextPad[i] : 0))),
        seed, 0x4B455921))
        .map((b, i) => b ^ (Math.floor(vmDeltaPad / 256 ** (i % 4)) % 256))
    : maskedKey;
  const storedNonce = fmt2 ? Array.from(chainTransform(Uint8Array.from(nonce), seed, 0x4E4F4E43)) : nonce;
  const storedChecksum = fmt2 ? (checksum ^ seedMix32(seed, 0xC5EC1234)) >>> 0 : checksum;
  const storedExpected = fmt2 ? (expectedChash ^ seedMix32(seed, 0xE57A9876)) >>> 0 : expectedChash;
  gcHintLarge(blob.length);

  if (options._parts) {
    return {
      blob, blobLen: encryptedLen, checksum: storedChecksum,
      maskedKey: storedKey, nonce: storedNonce, seed,
      opId, atMix, hasDeltaPad: !!options.vmDeltaPad,
      expectedChash: storedExpected, stats, fmt2, fmt3,
      contextBound: !!contextPlaceId,
      envDependent,
    };
  }
  const runtime = buildRuntime({
    blob,
    blobLen: encryptedLen,
    checksum: storedChecksum,
    maskedKey: storedKey,
    nonce: storedNonce,
    fmt2,
    fmt3,
    seed,
    opId,
    streamCipher,
    stringEncoding,
    executorGlobals: options.executorGlobals !== false,
    strictEnv: options.strictEnv === true,
    expectedChash: storedExpected,
    atMix,
    opFreq,
    hasDeltaPad: !!options.vmDeltaPad,
    contextBound: !!contextPlaceId,
    diag: !!options.diag,
    debugTrace: !!options.debugTrace,
    staticEnv: !envDependent,
    rng,
  });

  if (options._noWatermark) return runtime;
  return `-- Protected by DT // FUSCATOR [obfuscator.jp]\n${runtime}`;
}

export function buildGenericInterpreter(seed) {
  const rng = makeRng((seed >>> 0) ^ 0x5eed);
  const opId = [];
  for (let i = 0; i < REG_OPCODE_COUNT; i++) opId.push(i);
  const opFreq = {};
  const hot = {
    MOVE: 100, LOADK: 80, GETTABLE: 80, CALL: 60, ADD: 50, RETURN: 40,
    JMP: 40, TEST: 30, GETGLOBAL: 30, SETTABLE: 30, FORLOOP: 20,
    FUSED_TEST_JMP: 25, FUSED_EQ_JMP: 20, LOADNIL: 15, NEWTABLE: 15,
    CLOSURE: 10, SELF: 15, CONCAT: 10, LEN: 8, NOT: 8,
  };
  for (const [name, w] of Object.entries(hot)) opFreq[RegOp[name]] = w;
  return buildRuntime({
    blob: "", blobLen: 0, checksum: 0,
    maskedKey: new Array(32).fill(0), nonce: new Array(12).fill(0),
    seed: 0, opId, streamCipher: true, stringEncoding: true,
    executorGlobals: true, atMix: true, hasDeltaPad: true,
    strictEnv: true, expectedChash: 0,
    diag: false, debugTrace: false, rng, opFreq, external: true,
  });
}
