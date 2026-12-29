import { randomBytes } from "node:crypto";
import { tryRustLzCompress } from "./rust-lz.js";

const LZ_WINDOW = 65536;
const LZ_MAX_MATCH = 130;
const LZ_MIN_MATCH = 4;
const LZ_MAX_LITERAL = 128;

export function lzCompress(input) {
  const fast = tryRustLzCompress(input);
  if (fast) return fast;
  return lzCompressJs(input);
}

export function lzCompressJs(input) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const n = buf.length;
  const out = [];
  if (n === 0) return Buffer.alloc(0);
  const lastSeen = new Map();
  let litStart = 0;
  let i = 0;
  const flushLiterals = (end) => {
    while (litStart < end) {
      const run = Math.min(LZ_MAX_LITERAL, end - litStart);
      out.push(run - 1);
      for (let j = 0; j < run; j++) out.push(buf[litStart + j]);
      litStart += run;
    }
  };
  while (i < n) {
    let bestLen = 0;
    let bestDist = 0;
    if (i + LZ_MIN_MATCH <= n) {
      const h = (buf[i] << 16) | (buf[i + 1] << 8) | buf[i + 2];
      const cand = lastSeen.get(h);
      if (cand) {
        for (let ci = cand.length - 1; ci >= 0; ci--) {
          const pos = cand[ci];
          const dist = i - pos;
          if (dist > LZ_WINDOW) break;
          let len = 0;
          const maxLen = Math.min(LZ_MAX_MATCH, n - i);
          while (len < maxLen && buf[pos + len] === buf[i + len]) len++;
          if (len > bestLen) {
            bestLen = len;
            bestDist = dist;
            if (len >= LZ_MAX_MATCH) break;
          }
        }
      }

      let arr = lastSeen.get(h);
      if (!arr) { arr = []; lastSeen.set(h, arr); }
      arr.push(i);
      if (arr.length > 4) arr.shift();
    }
    if (bestLen >= LZ_MIN_MATCH) {
      flushLiterals(i);
      const d = bestDist - 1;
      out.push(0x80 | (bestLen - 3), (d >> 8) & 0xff, d & 0xff);

      for (let k = i + 1; k < i + bestLen && k + 2 < n; k++) {
        const h = (buf[k] << 16) | (buf[k + 1] << 8) | buf[k + 2];
        let arr = lastSeen.get(h);
        if (!arr) { arr = []; lastSeen.set(h, arr); }
        arr.push(k);
        if (arr.length > 4) arr.shift();
      }
      i += bestLen;
      litStart = i;
    } else {
      i++;
      if (i - litStart >= LZ_MAX_LITERAL) flushLiterals(i);
    }
  }
  flushLiterals(n);
  return Buffer.from(out);
}

export function lzDecompress(input, expectedLen = Infinity) {
  const buf = Buffer.isBuffer(input) ? input : Buffer.from(input);
  const out = [];
  let pos = 0;
  while (pos < buf.length && out.length < expectedLen) {
    const c = buf[pos++];
    if (c < 0x80) {
      let len = c + 1;
      if (len > expectedLen - out.length) len = expectedLen - out.length;
      for (let j = 0; j < len && pos < buf.length; j++) out.push(buf[pos++]);

      if (len > 0 && pos > buf.length) break;
    } else {
      let len = (c & 0x7f) + 3;
      if (pos + 2 > buf.length) break;
      const dist = ((buf[pos] << 8) | buf[pos + 1]) + 1;
      pos += 2;
      if (len > expectedLen - out.length) len = expectedLen - out.length;
      let d = dist;
      if (d > out.length) d = out.length;
      if (d < 1) continue;
      for (let j = 0; j < len; j++) out.push(out[out.length - d]);
    }
  }
  return Buffer.from(out);
}

export function yieldLuaSource(fnName) {

  return `local _yClock = os and os.clock
local _yWait = task and task.wait
local _yLast = _yClock and _yClock() or 0
local function ${fnName}()
    if not _yWait or not _yClock then return end
    local _now = _yClock()
    if _now - _yLast >= 0.064 then
        _yLast = _now
        pcall(_yWait)
        _yLast = _yClock()
    end
end`;
}

export function lzLuaSource(fnName, yieldName) {
  const yld = yieldName ? `${yieldName}()` : "";
  return `local function ${fnName}(data, outLen)
    if buffer and buffer.fromstring and buffer.create and buffer.copy and buffer.readu8 and buffer.readstring and outLen <= 67108864 then
        local bIn = buffer.fromstring(data)
        local bOut = buffer.create(outLen)
        local produced = 0
        local pos = 0
        local n = #data
        local _yTick = 0
        while pos < n and produced < outLen do
            _yTick = _yTick + 1
            if _yTick % 4096 == 0 then ${yld} end
            local c = buffer.readu8(bIn, pos)
            pos = pos + 1
            if c < 128 then
                local len = c + 1
                if len > outLen - produced then len = outLen - produced end
                if len > n - pos then len = n - pos end
                if len > 0 then
                    buffer.copy(bOut, produced, bIn, pos, len)
                    pos = pos + len
                    produced = produced + len
                end
            else
                local len = (c - 128) + 3
                if len > outLen - produced then len = outLen - produced end
                if pos + 1 < n then
                    local dist = buffer.readu8(bIn, pos) * 256 + buffer.readu8(bIn, pos + 1) + 1
                    pos = pos + 2
                    if dist > produced then dist = produced end
                    if dist >= 1 and len > 0 then
                        local done = 0
                        while done < len do
                            local step = len - done
                            if step > dist then step = dist end
                            buffer.copy(bOut, produced + done, bOut, produced - dist, step)
                            done = done + step
                        end
                        produced = produced + len
                    end
                else
                    break
                end
            end
        end
        return buffer.readstring(bOut, 0, produced)
    end
    local sbyte, schar, ssub = ("").byte, ("").char, ("").sub
    local tconcat, tunpack = table.concat, table.unpack
    local out = {}
    local tail = ""
    local produced = 0
    local pos = 1
    local n = #data
    local function emit(s)
        if #s == 0 then return end
        out[#out + 1] = s
        produced = produced + #s
        tail = tail .. s
        if #tail > 131072 then tail = ssub(tail, #tail - 65535) end
    end
    local _yTick = 0
    while pos <= n and produced < outLen do
        _yTick = _yTick + 1
        if _yTick % 4096 == 0 then ${yld} end
        local c = sbyte(data, pos)
        pos = pos + 1
        if c < 128 then
            local len = c + 1
            if len > outLen - produced then len = outLen - produced end
            if len > n - pos + 1 then len = n - pos + 1 end
            if len > 0 then
                emit(ssub(data, pos, pos + len - 1))
                pos = pos + len
            end
        else
            local len = (c - 128) + 3
            if len > outLen - produced then len = outLen - produced end
            if pos + 1 <= n then
                local dist = sbyte(data, pos) * 256 + sbyte(data, pos + 1) + 1
                pos = pos + 2
                if dist > produced then dist = produced end
                if dist >= 1 and len > 0 then
                    local buf = {}
                    local tlen = #tail
                    for i = 1, len do
                        local srcIdx = tlen - dist + i
                        local b
                        if srcIdx <= tlen then b = sbyte(tail, srcIdx) else b = buf[srcIdx - tlen] end
                        buf[i] = b
                    end
                    emit(schar(tunpack(buf)))
                end
            else
                break
            end
        end
    end
    return tconcat(out)
end`;
}

export function base85Encode(data) {
  const buf = Buffer.isBuffer(data) ? data : Buffer.from(data);
  const parts = [];
  const codes = new Uint16Array(8192);
  let ci = 0;
  const flush = () => {
    if (ci > 0) {
      parts.push(String.fromCharCode.apply(null, codes.subarray(0, ci)));
      ci = 0;
    }
  };
  const total = buf.length + ((4 - (buf.length % 4)) % 4);
  for (let i = 0; i < total; i += 4) {
    const uval = ((buf[i] || 0) * 16777216 + (buf[i + 1] || 0) * 65536 +
      (buf[i + 2] || 0) * 256 + (buf[i + 3] || 0)) >>> 0;
    if (uval === 0) {
      codes[ci++] = 122;
    } else {
      let v = uval;
      for (let j = 4; j >= 0; j--) {
        codes[ci + j] = 33 + (v % 85);
        v = Math.floor(v / 85);
      }
      ci += 5;
    }
    if (ci > codes.length - 5) flush();
  }
  flush();
  return parts.join("");
}

export function base85Decode(str, rawLen) {
  const s = String(str).replace(/z/g, "!!!!!");
  const result = [];
  for (let i = 0; i + 5 <= s.length; i += 5) {
    let val = 0;
    for (let j = 0; j < 5; j++) val = val * 85 + (s.charCodeAt(i + j) - 33);
    result.push((val >>> 24) & 0xff, (val >>> 16) & 0xff, (val >>> 8) & 0xff, val & 0xff);
  }
  const out = Buffer.from(result);
  return rawLen === undefined ? out : out.subarray(0, rawLen);
}

export function base85LuaSource(fnName, yieldName) {
  const yld = yieldName ? `${yieldName}()` : "";
  return `local function ${fnName}(s, rawLen)
    local sbyte, sgsub = ("").byte, ("").gsub
    local spack, tconcat = string.pack, table.concat
    s = sgsub(s, "z", "!!!!!")
    local o = {}
    local _yTick = 0
    for i = 1, #s, 5 do
        _yTick = _yTick + 1
        if _yTick % 8192 == 0 then ${yld} end
        local d, e, f, g, h = sbyte(s, i, i + 4)
        if d then
            local v = (d - 33) * 52200625 + (e - 33) * 614125 + (f - 33) * 7225 + (g - 33) * 85 + (h - 33)
            o[#o + 1] = spack(">I4", v)
        end
    end
    return (tconcat(o)):sub(1, rawLen)
end`;
}

export function embedBase85Table(data) {
  const text = base85Encode(data);
  const parts = [];
  for (let off = 0; off < text.length; off += 5120) {
    parts.push(text.slice(off, off + 5120));
  }
  if (parts.length === 0) parts.push("");
  const esc = (s) => '"' + s.replace(/\\/g, "\\\\").replace(/"/g, '\\"') + '"';
  const indexed = parts.map((str, i) => ({ idx: i + 1, str: esc(str) }));
  for (let i = indexed.length - 1; i > 0; i--) {
    const j = randomBytes(2).readUInt16BE(0) % (i + 1);
    [indexed[i], indexed[j]] = [indexed[j], indexed[i]];
  }
  const lines = ["{"];
  for (let i = 0; i < indexed.length; i += 4) {
    lines.push(indexed.slice(i, i + 4).map((e) => `[${e.idx}]=${e.str}`).join(",") + ",");
  }
  lines.push("}");
  return lines.join("\n");
}
