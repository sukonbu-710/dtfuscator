import { createCipheriv, createDecipheriv } from "node:crypto";

export function aeadEncrypt(plain, key, nonce, aad = null) {
  const cipher = createCipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  if (aad && aad.length) cipher.setAAD(aad);
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  return { cipher: ct, tag: cipher.getAuthTag() };
}

export function aeadDecrypt(cipherBuf, key, nonce, tag, aad = null) {
  const decipher = createDecipheriv("chacha20-poly1305", key, nonce, { authTagLength: 16 });
  if (aad && aad.length) decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(cipherBuf), decipher.final()]);
}

function mulLines() {
  const out = [];
  for (let k = 0; k <= 5; k++) {
    const terms = [];
    for (let i = 0; i <= 5; i++) {
      const j = k - i;
      if (j >= 0 && j <= 5) terms.push(`h${i}*r${j}`);
    }
    for (let i = 0; i <= 5; i++) {
      const j = k + 6 - i;
      if (j >= 0 && j <= 5) terms.push(`h${i}*r${j}*20`);
    }
    out.push(`local t${k} = ${terms.join(" + ")}`);
  }

  out.push("local _c");
  for (let pass = 0; pass < 2; pass++) {
    for (let k = 0; k <= 4; k++) {
      out.push(`_c = math.floor(t${k} / 4194304) t${k} = t${k} - _c * 4194304 t${k + 1} = t${k + 1} + _c`);
    }
    out.push("_c = math.floor(t5 / 4194304) t5 = t5 - _c * 4194304 t0 = t0 + _c * 20");
  }
  for (let k = 0; k <= 5; k++) out.push(`h${k} = t${k}`);
  return out;
}

export function aeadLuaSource(base, yieldName) {
  const B = base;
  const yld = yieldName ? `${yieldName}()` : "";
  return `local function ${B}_block(key, nonce, counter)
    local bxor, band, lshift, rshift = bit32.bxor, bit32.band, bit32.lshift, bit32.rshift
    local sbyte, schar = ("").byte, ("").char
    local tconcat = table.concat
    local function rd(s, i)
        local a, b, c, d = sbyte(s, i, i + 3)
        return a + b * 256 + c * 65536 + d * 16777216
    end
    local st = { 1634760805, 857760878, 2036477234, 1797285236,
        rd(key, 1), rd(key, 5), rd(key, 9), rd(key, 13), rd(key, 17), rd(key, 21), rd(key, 25), rd(key, 29),
        counter, rd(nonce, 1), rd(nonce, 5), rd(nonce, 9) }
    local x = {}
    for i = 1, 16 do x[i] = st[i] end
    local function qr(a, b, c, d)
        x[a] = (x[a] + x[b]) % 4294967296
        x[d] = bxor(x[d], x[a]); x[d] = bxor(lshift(x[d], 16), rshift(x[d], 16))
        x[c] = (x[c] + x[d]) % 4294967296
        x[b] = bxor(x[b], x[c]); x[b] = bxor(lshift(x[b], 12), rshift(x[b], 20))
        x[a] = (x[a] + x[b]) % 4294967296
        x[d] = bxor(x[d], x[a]); x[d] = bxor(lshift(x[d], 8), rshift(x[d], 24))
        x[c] = (x[c] + x[d]) % 4294967296
        x[b] = bxor(x[b], x[c]); x[b] = bxor(lshift(x[b], 7), rshift(x[b], 25))
    end
    for _ = 1, 10 do
        qr(1, 5, 9, 13); qr(2, 6, 10, 14); qr(3, 7, 11, 15); qr(4, 8, 12, 16)
        qr(1, 6, 11, 16); qr(2, 7, 12, 13); qr(3, 8, 9, 14); qr(4, 5, 10, 15)
    end
    local rb = {}
    for wi = 1, 16 do
        local w = (x[wi] + st[wi]) % 4294967296
        local base4 = (wi - 1) * 4
        rb[base4 + 1] = band(w, 255)
        rb[base4 + 2] = band(rshift(w, 8), 255)
        rb[base4 + 3] = band(rshift(w, 16), 255)
        rb[base4 + 4] = band(rshift(w, 24), 255)
    end
    local tc = {}
    for j = 1, 64 do tc[j] = schar(rb[j]) end
    return tconcat(tc)
end
local function ${B}_crypt(data, key, nonce)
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
    local len = #data
    -- 構築・展開を避ける。buffer が無い環境は従来路へ。暗号文・
    -- カウンタ規約は不変。
    if buffer and buffer.fromstring and buffer.create and buffer.readu32
        and buffer.writeu32 and buffer.readu8 and buffer.writeu8
        and buffer.tostring and len > 0 then
        local bIn = buffer.fromstring(data)
        local bOut = buffer.create(len)
        local counter = 1
        for pos = 0, len - 1, 64 do
            if pos % 16384 == 0 and pos > 0 then ${yld} end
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
${Array.from({ length: 16 }, (_, wi) => {
  const add = wi === 12 ? "ctr" : `s${wi}`;
  return `            if pos + ${wi * 4 + 4} <= len then buffer.writeu32(bOut, pos + ${wi * 4}, bxor(buffer.readu32(bIn, pos + ${wi * 4}), (x${wi} + ${add}) % 4294967296)) end`;
}).join("\n")}
            if pos + 64 > len then
                local ks = {}
${Array.from({ length: 16 }, (_, wi) => {
  const add = wi === 12 ? "ctr" : `s${wi}`;
  return `                ks[${wi + 1}] = (x${wi} + ${add}) % 4294967296`;
}).join("\n")}
                for j = pos, len - 1 do
                    if j % 4 == 0 and j + 4 <= len then
                        -- full word already written above
                    else
                        local w = ks[math.floor((j - pos) / 4) + 1]
                        buffer.writeu8(bOut, j, bxor(buffer.readu8(bIn, j), band(rshift(w, (j % 4) * 8), 255)))
                    end
                end
            end
        end
        return buffer.tostring(bOut)
    end
    local out = {}
    local counter = 1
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
${Array.from({ length: 16 }, (_, wi) => {
  const add = wi === 12 ? "ctr" : `s${wi}`;
  return [
    `        local w = (x${wi} + ${add}) % 4294967296`,
    `        bb[${wi * 4 + 1}] = bxor(db[${wi * 4 + 1}], band(w, 255))`,
    `        bb[${wi * 4 + 2}] = bxor(db[${wi * 4 + 2}], band(rshift(w, 8), 255))`,
    `        bb[${wi * 4 + 3}] = bxor(db[${wi * 4 + 3}], band(rshift(w, 16), 255))`,
    `        bb[${wi * 4 + 4}] = bxor(db[${wi * 4 + 4}], band(rshift(w, 24), 255))`,
  ].join("\n");
}).join("\n")}
        out[#out + 1] = schar(tunpack(bb, 1, n))
    end
    return tconcat(out)
end
local function ${B}_tag(ct, key, nonce, aad)
    local band, sbyte, schar = bit32.band, ("").byte, ("").char
    local tconcat = table.concat
    local function rd(s, i)
        local a, b, c, d = sbyte(s, i, i + 3)
        return a + b * 256 + c * 65536 + d * 16777216
    end
    local kb = ${B}_block(key, nonce, 0)
    local rb1, rb2, rb3, rb4, rb5, rb6, rb7, rb8, rb9, rb10, rb11, rb12, rb13, rb14, rb15, rb16 = sbyte(kb, 1, 16)
    rb4 = band(rb4, 15); rb8 = band(rb8, 15); rb12 = band(rb12, 15); rb16 = band(rb16, 15)
    rb5 = band(rb5, 252); rb9 = band(rb9, 252); rb13 = band(rb13, 252)
    local rw0 = rb1 + rb2 * 256 + rb3 * 65536 + rb4 * 16777216
    local rw1 = rb5 + rb6 * 256 + rb7 * 65536 + rb8 * 16777216
    local rw2 = rb9 + rb10 * 256 + rb11 * 65536 + rb12 * 16777216
    local rw3 = rb13 + rb14 * 256 + rb15 * 65536 + rb16 * 16777216
    local r0 = rw0 % 4194304
    local r1 = math.floor(rw0 / 4194304) + (rw1 % 4096) * 1024
    local r2 = math.floor(rw1 / 4096) + (rw2 % 4) * 1048576
    local r3 = math.floor(rw2 / 4) % 4194304
    local r4 = math.floor(rw2 / 16777216) + (rw3 % 16384) * 256
    local r5 = math.floor(rw3 / 16384)
    local sw0, sw1, sw2, sw3 = rd(kb, 17), rd(kb, 21), rd(kb, 25), rd(kb, 29)
    kb = nil
    local h0, h1, h2, h3, h4, h5 = 0, 0, 0, 0, 0, 0
    local function upd(chunk, full, at)
        local w0 = rd(chunk, at)
        local w1 = rd(chunk, at + 4)
        local w2 = rd(chunk, at + 8)
        local w3 = rd(chunk, at + 12)
        h0 = h0 + w0 % 4194304
        h1 = h1 + math.floor(w0 / 4194304) + (w1 % 4096) * 1024
        h2 = h2 + math.floor(w1 / 4096) + (w2 % 4) * 1048576
        h3 = h3 + math.floor(w2 / 4) % 4194304
        h4 = h4 + math.floor(w2 / 16777216) + (w3 % 16384) * 256
        h5 = h5 + math.floor(w3 / 16384)
        if full then h5 = h5 + 262144 end
${mulLines().map((l) => "        " + l).join("\n")}
    end
    local function updData(data)
        -- 使うもので、ここでは現れない。
        for pos = 1, #data, 16 do
            if pos % 8192 == 1 and pos > 1 then ${yld} end
            local n = #data - pos + 1
            if n >= 16 then
                upd(data, true, pos)
            else
                upd(data:sub(pos) .. string.rep(schar(0), 16 - n), true, 1)
            end
        end
    end
    updData(aad)
    updData(ct)
    local function le64(n)
        local t = {}
        for i = 1, 8 do t[i] = schar(n % 256) n = math.floor(n / 256) end
        return tconcat(t)
    end
    upd(le64(#aad) .. le64(#ct), true, 1)
    local H = { h0, h1, h2, h3, h4, h5 }
    for _ = 1, 3 do
        for k = 1, 5 do
            local c = math.floor(H[k] / 4194304)
            if c ~= 0 then H[k] = H[k] - c * 4194304 H[k + 1] = H[k + 1] + c end
        end
        local c = math.floor(H[6] / 4194304)
        if c ~= 0 then H[6] = H[6] - c * 4194304 H[1] = H[1] + c * 20 end
    end
    local P = { 4194299, 4194303, 4194303, 4194303, 4194303, 1048575 }
    for _ = 1, 8 do
        local D = {}
        local borrow = 0
        for k = 1, 6 do
            local d = H[k] - P[k] - borrow
            if d < 0 then d = d + 4194304 borrow = 1 else borrow = 0 end
            D[k] = d
        end
        if borrow ~= 0 then break end
        H = D
    end
    local hw0 = H[1] + (H[2] % 1024) * 4194304
    local hw1 = math.floor(H[2] / 1024) + (H[3] % 1048576) * 4096
    local hw2 = math.floor(H[3] / 1048576) + H[4] * 4 + (H[5] % 256) * 16777216
    local hw3 = math.floor(H[5] / 256) + (H[6] % 262144) * 16384
    local tw0 = hw0 + sw0
    local tw1 = hw1 + sw1 + math.floor(tw0 / 4294967296)
    tw0 = tw0 % 4294967296
    local tw2 = hw2 + sw2 + math.floor(tw1 / 4294967296)
    tw1 = tw1 % 4294967296
    local tw3 = (hw3 + sw3 + math.floor(tw2 / 4294967296)) % 4294967296
    tw2 = tw2 % 4294967296
    local function wr(w)
        return schar(band(w, 255), band(bit32.rshift(w, 8), 255), band(bit32.rshift(w, 16), 255), band(bit32.rshift(w, 24), 255))
    end
    return wr(tw0) .. wr(tw1) .. wr(tw2) .. wr(tw3)
end
local function ${B}Seal(data, key, nonce, aad)
    aad = aad or ""
    local ct = ${B}_crypt(data, key, nonce)
    return ct, ${B}_tag(ct, key, nonce, aad)
end
local function ${B}Open(data, key, nonce, tag, aad)
    aad = aad or ""
    if type(tag) ~= "string" or #tag ~= 16 then return nil end
    local expect = ${B}_tag(data, key, nonce, aad)
    local diff = 0
    for i = 1, 16 do diff = diff + math.abs((("").byte(expect, i)) - (("").byte(tag, i))) end
    if diff ~= 0 then return nil end
    return ${B}_crypt(data, key, nonce)
end`;
}
