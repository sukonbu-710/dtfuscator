use std::collections::HashMap;
use std::hash::{BuildHasherDefault, Hasher};
use std::io::{self, Read, Write};

const LZ_WINDOW: usize = 65536;
const LZ_MAX_MATCH: usize = 130;
const LZ_MIN_MATCH: usize = 4;
const LZ_MAX_LITERAL: usize = 128;

#[derive(Default)]
struct FxHasher {
    hash: u64,
}

const FX_SEED: u64 = 0x51_7c_c1_b7_27_22_0a_95;

impl FxHasher {
    #[inline]
    fn add(&mut self, w: u64) {
        self.hash = (self.hash.rotate_left(5) ^ w).wrapping_mul(FX_SEED);
    }
}

impl Hasher for FxHasher {
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.add(b as u64);
        }
    }
    #[inline]
    fn write_u32(&mut self, n: u32) {
        self.add(n as u64);
    }
    #[inline]
    fn write_usize(&mut self, n: usize) {
        self.add(n as u64);
    }
    #[inline]
    fn finish(&self) -> u64 {
        self.hash
    }
}

type FxBuild = BuildHasherDefault<FxHasher>;

type CandList = (u8, [u32; 4]);

#[inline]
fn hash3(buf: &[u8], i: usize) -> u32 {
    ((buf[i] as u32) << 16) | ((buf[i + 1] as u32) << 8) | (buf[i + 2] as u32)
}

#[inline]
fn register(seen: &mut HashMap<u32, CandList, FxBuild>, h: u32, pos: usize) {
    let e = seen.entry(h).or_insert((0, [0; 4]));
    if (e.0 < 4) {
        e.1[e.0 as usize] = pos as u32;
        e.0 += 1;
    } else {
        e.1[0] = e.1[1];
        e.1[1] = e.1[2];
        e.1[2] = e.1[3];
        e.1[3] = pos as u32;
    }
}

fn flush_literals(out: &mut Vec<u8>, buf: &[u8], lit_start: &mut usize, end: usize) {
    while *lit_start < end {
        let run = LZ_MAX_LITERAL.min(end - *lit_start);
        out.push((run - 1) as u8);
        out.extend_from_slice(&buf[*lit_start..*lit_start + run]);
        *lit_start += run;
    }
}

fn lz_compress(buf: &[u8]) -> Vec<u8> {
    let n = buf.len();
    let mut out: Vec<u8> = Vec::with_capacity(n + n / 128 + 16);
    if n == 0 {
        return out;
    }
    let mut seen: HashMap<u32, CandList, FxBuild> =
        HashMap::with_capacity_and_hasher(1 << 16, FxBuild::default());
    let mut lit_start: usize = 0;
    let mut i: usize = 0;
    while i < n {
        let mut best_len: usize = 0;
        let mut best_dist: usize = 0;
        if i + LZ_MIN_MATCH <= n {
            let h = hash3(buf, i);
            if let Some(cand) = seen.get(&h) {
                let (count, positions) = *cand;
                let mut ci = count as usize;
                while ci > 0 {
                    ci -= 1;
                    let pos = positions[ci] as usize;
                    let dist = i - pos;
                    if dist > LZ_WINDOW {
                        break;
                    }
                    let max_len = LZ_MAX_MATCH.min(n - i);
                    let mut len = 0usize;
                    while len < max_len && buf[pos + len] == buf[i + len] {
                        len += 1;
                    }
                    if len > best_len {
                        best_len = len;
                        best_dist = dist;
                        if len >= LZ_MAX_MATCH {
                            break;
                        }
                    }
                }
            }
            register(&mut seen, h, i);
        }
        if best_len >= LZ_MIN_MATCH {
            flush_literals(&mut out, buf, &mut lit_start, i);
            let d = best_dist - 1;
            out.push(0x80 | (best_len - 3) as u8);
            out.push((d >> 8) as u8);
            out.push((d & 0xff) as u8);
            let mut k = i + 1;
            while k < i + best_len && k + 2 < n {
                let h = hash3(buf, k);
                register(&mut seen, h, k);
                k += 1;
            }
            i += best_len;
            lit_start = i;
        } else {
            i += 1;
            if i - lit_start >= LZ_MAX_LITERAL {
                flush_literals(&mut out, buf, &mut lit_start, i);
            }
        }
    }
    flush_literals(&mut out, buf, &mut lit_start, n);
    out
}

fn vm_sklz_compress(input: &[u8], t: usize, off_swap: bool, off_xor: u16) -> Vec<u8> {
    let mut out: Vec<u8> = Vec::with_capacity((input.len() >> 1).max(65536));
    let mut head = vec![-1i32; 32768];
    let mut prev = vec![-1i32; input.len()];
    let hash3 = |i: usize| -> usize { (((input[i + 1] & 127) as usize) << 8) | input[i + 2] as usize };
    let mut i = 0usize;
    let mut literal_start = 0usize;
    macro_rules! flush_literal {
        ($end:expr) => {{
            let mut pos = literal_start;
            while pos < $end {
                let len = t.min($end - pos);
                out.push((len - 1) as u8);
                out.extend_from_slice(&input[pos..pos + len]);
                pos += len;
            }
        }};
    }
    while i + 3 <= input.len() {
        let h = hash3(i);
        let mut best_len = 0usize;
        let mut best_off = 0usize;
        let mut pos = head[h];
        let mut c = 0;
        while c < 16 && pos >= 0 {
            let p = pos as usize;
            let off = i - p;
            if off > 65535 {
                break;
            }
            if off != 0 {
                let max_len = (258 - t).min(input.len() - i);
                let mut len = 0usize;
                while len + 8 <= max_len {
                    let a = u64::from_le_bytes(input[p + len..p + len + 8].try_into().unwrap());
                    let b = u64::from_le_bytes(input[i + len..i + len + 8].try_into().unwrap());
                    let x = a ^ b;
                    if x != 0 {
                        len += (x.trailing_zeros() / 8) as usize;
                        break;
                    }
                    len += 8;
                }
                if len > max_len {
                    len = max_len;
                }
                while len < max_len && input[p + len] == input[i + len] {
                    len += 1;
                }
                if len > best_len {
                    best_len = len;
                    best_off = off;
                    if best_len >= 258 - t {
                        break;
                    }
                }
            }
            pos = prev[p];
            c += 1;
        }
        prev[i] = head[h];
        head[h] = i as i32;
        if best_len >= 4 {
            flush_literal!(i);
            out.push((t + (best_len - 3)) as u8);
            let ov = (best_off as u16) ^ off_xor;
            if off_swap {
                out.push((ov & 0xff) as u8);
                out.push((ov >> 8) as u8);
            } else {
                out.push((ov >> 8) as u8);
                out.push((ov & 0xff) as u8);
            }
            i += best_len;
            literal_start = i;
        } else {
            i += 1;
        }
    }
    flush_literal!(input.len());
    out
}

fn chacha20_xor(key: &[u8], nonce: &[u8], input: &[u8]) -> Vec<u8> {
    fn qr(s: &mut [u32; 16], a: usize, b: usize, c: usize, d: usize) {
        s[a] = s[a].wrapping_add(s[b]);
        s[d] = (s[d] ^ s[a]).rotate_left(16);
        s[c] = s[c].wrapping_add(s[d]);
        s[b] = (s[b] ^ s[c]).rotate_left(12);
        s[a] = s[a].wrapping_add(s[b]);
        s[d] = (s[d] ^ s[a]).rotate_left(8);
        s[c] = s[c].wrapping_add(s[d]);
        s[b] = (s[b] ^ s[c]).rotate_left(7);
    }
    let rd = |b: &[u8], i: usize| u32::from_le_bytes([b[i], b[i + 1], b[i + 2], b[i + 3]]);
    let mut out = vec![0u8; input.len()];
    let mut counter: u32 = 0;
    for (bi, block) in input.chunks(64).enumerate() {
        let mut state = [0u32; 16];
        state[0] = 0x61707865;
        state[1] = 0x3320646e;
        state[2] = 0x79622d32;
        state[3] = 0x6b206574;
        for i in 0..8 {
            state[4 + i] = rd(key, i * 4);
        }
        state[12] = counter;
        for i in 0..3 {
            state[13 + i] = rd(nonce, i * 4);
        }
        let mut work = state;
        for _ in 0..10 {
            qr(&mut work, 0, 4, 8, 12);
            qr(&mut work, 1, 5, 9, 13);
            qr(&mut work, 2, 6, 10, 14);
            qr(&mut work, 3, 7, 11, 15);
            qr(&mut work, 0, 5, 10, 15);
            qr(&mut work, 1, 6, 11, 12);
            qr(&mut work, 2, 7, 8, 13);
            qr(&mut work, 3, 4, 9, 14);
        }
        for i in 0..16 {
            let word = work[i].wrapping_add(state[i]).to_le_bytes();
            for j in 0..4 {
                let idx = bi * 64 + i * 4 + j;
                if idx < input.len() {
                    out[idx] = input[idx] ^ word[j];
                }
            }
        }
        counter += 1;
    }
    out
}

fn chain_transform(bytes: &[u8], seed: u32, salt: u32) -> Vec<u8> {
    let mut state = seed ^ salt;
    if state == 0 {
        state = 0x1234567;
    }
    let mut out = vec![0u8; bytes.len()];
    let mut prev = (seed >> 24) as u8;
    for i in 0..bytes.len() {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        let c = bytes[i] ^ (state as u8) ^ prev;
        out[i] = c;
        prev = c;
    }
    out
}

fn base85_encode(bytes: &[u8]) -> Vec<u8> {
    let total = bytes.len() + ((4 - (bytes.len() % 4)) % 4);
    let mut out = Vec::with_capacity(total / 4 * 5);
    let mut i = 0;
    while i < total {
        let b = |k: usize| -> u32 {
            if i + k < bytes.len() {
                bytes[i + k] as u32
            } else {
                0
            }
        };
        let mut v = b(0) * 16777216 + b(1) * 65536 + b(2) * 256 + b(3);
        let mut grp = [0u8; 5];
        for j in (0..5).rev() {
            grp[j] = 33 + (v % 85) as u8;
            v /= 85;
        }
        out.extend_from_slice(&grp);
        i += 4;
    }
    out
}

fn fnv1a(bytes: &[u8]) -> u32 {
    let mut h: u32 = 0x811c9dc5;
    for &b in bytes {
        h ^= b as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

fn op_vm_pipeline(params: &[u8], input: &[u8]) -> Option<(Vec<u8>, Vec<u8>)> {
    if params.len() != 53 {
        return None;
    }
    let fmt2 = params[0] != 0;
    let t = if fmt2 { params[1] as usize } else { 128 };
    if !(96..=144).contains(&t) && t != 128 {
        return None;
    }
    let off_swap = fmt2 && params[2] != 0;
    let off_xor = if fmt2 {
        u16::from_le_bytes([params[3], params[4]])
    } else {
        0
    };
    let seed = u32::from_le_bytes([params[5], params[6], params[7], params[8]]);
    let key = &params[9..41];
    let nonce = &params[41..53];
    let checksum = fnv1a(input);
    let compressed = vm_sklz_compress(input, t, off_swap, off_xor);
    let encrypted_len = compressed.len() as u32;
    let mut encrypted = chacha20_xor(key, nonce, &compressed);
    if fmt2 {
        encrypted = chain_transform(&encrypted, seed, 0xB10BCAFE);
    }
    let blob = base85_encode(&encrypted);
    let mut pout = Vec::with_capacity(8);
    pout.extend_from_slice(&checksum.to_le_bytes());
    pout.extend_from_slice(&encrypted_len.to_le_bytes());
    Some((pout, blob))
}

struct Mulberry32 {
    s: u32,
}
impl Mulberry32 {
    fn next_f64(&mut self) -> f64 {
        self.s = self.s.wrapping_add(0x6d2b79f5);
        let mut t = self.s;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
}

fn is_ident_start(c: u8) -> bool {
    c.is_ascii_alphabetic() || c == b'_'
}
fn is_ident_char(c: u8) -> bool {
    c.is_ascii_alphanumeric() || c == b'_'
}

fn op_harden(params: &[u8], input: &[u8]) -> Option<(Vec<u8>, Vec<u8>)> {
    if params.len() != 26 {
        return None;
    }
    let mut rng = Mulberry32 {
        s: u32::from_le_bytes([params[0], params[1], params[2], params[3]]),
    };
    let frame_map = &params[4..20];
    let vmc_map = &params[20..26];
    let text = std::str::from_utf8(input).ok()?;

    let trimmed: Vec<&str> = text
        .lines()
        .map(|l| l.trim())
        .filter(|l| !l.is_empty())
        .collect();
    let code = trimmed.join("\n");

    let code: Vec<&str> = code
        .lines()
        .filter(|l| !l.trim_start().starts_with("--"))
        .collect();
    let code = code.join("\n");
    let bytes = code.as_bytes();

    fn shuffle_slots(rng: &mut Mulberry32, fields: &[&str]) -> Vec<(String, usize)> {
        let mut slots: Vec<usize> = (1..=fields.len()).collect();
        let mut i = slots.len() as i64 - 1;
        while i > 0 {
            let j = (rng.next_f64() * ((i + 1) as f64)) as usize;
            slots.swap(i as usize, j);
            i -= 1;
        }
        fields
            .iter()
            .enumerate()
            .map(|(k, f)| (f.to_string(), slots[k]))
            .collect()
    }
    let proto_fields = [
        "K", "Kdec", "cOp", "cA", "cB", "cC", "nParams", "maxRegs", "usesVararg",
        "childIds", "upvalues", "regionMode", "splitIndex", "minB", "minC",
        "cipherMod", "_mod", "_s0", "_k0", "_k1", "_k2", "hash", "nIns", "_frame",
        "id", "children", "isVararg", "_s1", "_s2", "encHash", "_dseed", "_kchk",
        "_dtab", "_deo", "_dinv", "_pre", "_busy", "_preBusy", "_segOff",
        "_segLen", "_segIdx", "_segHash", "_nk",
        "_kFill", "_reach",
    ];
    let mut field_map: std::collections::HashMap<String, usize> = Default::default();
    for (k, v) in shuffle_slots(&mut rng, &proto_fields) {
        field_map.insert(k, v);
    }
    for (k, v) in shuffle_slots(&mut rng, &["tag", "raw", "len"]) {
        field_map.insert(k, v);
    }

    #[derive(Clone)]
    struct Seg {
        start: usize,
        end: usize,
        is_str: bool,
    }
    let mut segments: Vec<Seg> = Vec::new();
    {
        let mut buf_start = 0usize;
        let mut i = 0usize;
        let mut in_str: Option<u8> = None;
        while i < bytes.len() {
            let ch = bytes[i];
            if let Some(q) = in_str {
                if ch == b'\\' {
                    i += 2;
                    continue;
                }
                if ch == q {
                    segments.push(Seg { start: buf_start, end: i + 1, is_str: true });
                    buf_start = i + 1;
                    in_str = None;
                }
                i += 1;
            } else if ch == b'"' || ch == b'\'' {
                if buf_start < i {
                    segments.push(Seg { start: buf_start, end: i, is_str: false });
                }
                buf_start = i;
                in_str = Some(ch);
                i += 1;
            } else {
                i += 1;
            }
        }
        if buf_start < bytes.len() {
            segments.push(Seg { start: buf_start, end: bytes.len(), is_str: in_str.is_some() });
        }
    }

    let rename_plain: std::collections::HashSet<&str> = [
        "op", "st", "pc", "proto", "upvals", "varargs", "top", "R", "A", "B", "C",
        "Kdec", "cOp", "cA", "cB", "cC", "i", "j", "args", "nargs", "callerR",
        "base",
    ]
    .into_iter()
    .collect();
    let keep: std::collections::HashSet<&str> = ["_G", "__mode", "__iter", "__index"].into_iter().collect();


    let mut existing: std::collections::HashSet<String> = Default::default();
    let mut freq_order: Vec<String> = Vec::new();
    let mut freq: std::collections::HashMap<String, usize> = Default::default();
    for seg in &segments {
        if seg.is_str {
            continue;
        }
        let s = &bytes[seg.start..seg.end];
        let mut i = 0usize;
        while i < s.len() {
            if is_ident_start(s[i]) {
                let st = i;
                while i < s.len() && is_ident_char(s[i]) {
                    i += 1;
                }
                let name = &code[seg.start + st..seg.start + i];
                let prev_ok = st == 0 || {
                    let p = s[st - 1];
                    !(p.is_ascii_alphanumeric() || p == b'_' || p == b'.' || p == b':')
                };
                if prev_ok {
                    existing.insert(name.to_string());
                    if !keep.contains(name) && !name.starts_with("__")
                        && (rename_plain.contains(name) || name.starts_with('_'))
                    {
                        if !freq.contains_key(name) {
                            freq_order.push(name.to_string());
                        }
                        *freq.entry(name.to_string()).or_insert(0) += 1;
                    }
                } else if st > 0 && (s[st - 1] == b'.' || s[st - 1] == b':') {
                    existing.insert(name.to_string());
                }
            } else {
                i += 1;
            }
        }
    }


    let letters = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let tail = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
    let pool2_len = letters.len();
    let pool_total = pool2_len + letters.len() * tail.len();
    let pool_name = |idx: usize| -> String {
        if idx < pool2_len {
            format!("_{}", letters[idx] as char)
        } else {
            let k = idx - pool2_len;
            format!("_{}{}", letters[k / tail.len()] as char, tail[k % tail.len()] as char)
        }
    };


    let mut used_gen: std::collections::HashSet<String> = Default::default();
    let mut rename_map: std::collections::HashMap<String, String> = Default::default();
    let gen_name = |rng: &mut Mulberry32,
                        used_gen: &mut std::collections::HashSet<String>|
     -> Option<String> {
        for _tries in 0..pool_total {
            let idx = (rng.next_f64() * pool_total as f64) as usize;
            let nm = pool_name(idx);
            if !existing.contains(&nm) && !used_gen.contains(&nm) {
                used_gen.insert(nm.clone());
                return Some(nm);
            }
        }
        None
    };
    let mut sorted = freq_order.clone();
    sorted.sort_by(|a, b| freq[b].cmp(&freq[a])); // stable, like JS
    for i in (1..sorted.len()).rev() {
        let j = (rng.next_f64() * ((i + 1) as f64)) as usize;
        sorted.swap(i, j);
    }
    for name in &sorted {
        let nm = gen_name(&mut rng, &mut used_gen)?;
        rename_map.insert(name.clone(), nm);
    }


    // .field | ({|,) (id|tag|raw|len) = | _fr/_vm[idx] | identifier
    let mut out = String::with_capacity(code.len());
    for seg in &segments {
        if seg.is_str {
            out.push_str(&code[seg.start..seg.end]);
            continue;
        }
        let s = &bytes[seg.start..seg.end];
        let mut i = 0usize;
        while i < s.len() {
            let ch = s[i];

            if ch == b'.' && i + 1 < s.len() && is_ident_start(s[i + 1]) {
                let st = i + 1;
                let mut e = st;
                while e < s.len() && is_ident_char(s[e]) {
                    e += 1;
                }
                let field = &code[seg.start + st..seg.start + e];
                if let Some(slot) = field_map.get(field) {
                    out.push_str(&format!("[{}]", slot));
                } else {
                    out.push_str(&code[seg.start + i..seg.start + e]);
                }
                i = e;
                continue;
            }
            // ctor key: ({|,) ws* (id|tag|raw|len) ws* =
            if ch == b'{' || ch == b',' {
                let mut j = i + 1;
                while j < s.len() && (s[j] as char).is_whitespace() {
                    j += 1;
                }
                let mut matched = false;
                for key in ["id", "tag", "raw", "len"] {
                    if s[j..].starts_with(key.as_bytes()) {
                        let mut k = j + key.len();
                        let ws_start = k;
                        while k < s.len() && (s[k] as char).is_whitespace() {
                            k += 1;
                        }
                        if k < s.len() && s[k] == b'=' && k > ws_start || (k < s.len() && s[k] == b'=') {
                            out.push_str(&code[seg.start + i..seg.start + j]);
                            out.push_str(&format!("[{}]", field_map[key]));
                            out.push_str(&code[seg.start + j + key.len()..seg.start + k + 1]);
                            i = k + 1;
                            matched = true;
                            break;
                        }
                    }
                }
                if matched {
                    continue;
                }
            }

            if is_ident_start(ch) {
                let prev_ok = i == 0 || {
                    let p = s[i - 1];
                    !(p.is_ascii_alphanumeric() || p == b'_' || p == b'.' || p == b':')
                };
                let st = i;
                let mut e = st;
                while e < s.len() && is_ident_char(s[e]) {
                    e += 1;
                }
                let name = &code[seg.start + st..seg.start + e];
                if prev_ok && (name == "_fr" || name == "_vm")
                    && e < s.len() && s[e] == b'['
                {
                    let mut k = e + 1;
                    let dstart = k;
                    while k < s.len() && s[k].is_ascii_digit() {
                        k += 1;
                    }
                    if k > dstart && k < s.len() && s[k] == b']' {
                        let idx: usize = code[seg.start + dstart..seg.start + k].parse().ok()?;
                        let map = if name == "_fr" { frame_map } else { vmc_map };
                        if idx == 0 || idx > map.len() {
                            return None;
                        }
                        let renamed = rename_map.get(name).cloned().unwrap_or_else(|| {
                            // renameOf lazily assigns; handled below via fallback
                            name.to_string()
                        });
                        let renamed = if renamed == name && !rename_map.contains_key(name) {
                            let nm = gen_name(&mut rng, &mut used_gen)?;
                            rename_map.insert(name.to_string(), nm.clone());
                            nm
                        } else {
                            renamed
                        };
                        out.push_str(&format!("{}[{}]", renamed, map[idx - 1]));
                        i = k + 1;
                        continue;
                    }
                }
                if prev_ok {
                    if keep.contains(name) || name.starts_with("__")
                        || (!rename_plain.contains(name) && !name.starts_with('_'))
                    {
                        out.push_str(name);
                    } else if let Some(nm) = rename_map.get(name) {
                        out.push_str(nm);
                    } else {
                        let nm = gen_name(&mut rng, &mut used_gen)?;
                        rename_map.insert(name.to_string(), nm.clone());
                        out.push_str(&nm);
                    }
                } else {
                    out.push_str(name);
                }
                i = e;
                continue;
            }

            let chlen = utf8_len(s[i]);
            out.push_str(&code[seg.start + i..seg.start + i + chlen]);
            i += chlen;
        }
    }
    let mut pout = Vec::with_capacity(4);
    pout.extend_from_slice(&rng.s.to_le_bytes());
    Some((pout, out.into_bytes()))
}

fn utf8_len(b: u8) -> usize {
    if b < 0x80 {
        1
    } else if b >> 5 == 0b110 {
        2
    } else if b >> 4 == 0b1110 {
        3
    } else {
        4
    }
}

fn main() {
    let mut input = Vec::new();
    if io::stdin().read_to_end(&mut input).is_err() {
        std::process::exit(2);
    }
    if input.len() < 12 || &input[0..4] != b"SKLZ" {
        std::process::exit(3);
    }
    let (version, op) = (input[4], input[5]);
    let stdout = io::stdout();
    let mut lock = stdout.lock();
    if version == 1 {

        if op != 1 {
            std::process::exit(3);
        }
        let len = u32::from_le_bytes([input[8], input[9], input[10], input[11]]) as usize;
        if input.len() - 12 != len {
            std::process::exit(4);
        }
        let out = lz_compress(&input[12..]);
        let mut frame = Vec::with_capacity(12 + out.len());
        frame.extend_from_slice(b"SKLZ");
        frame.push(1);
        frame.push(0);
        frame.extend_from_slice(&[0, 0]);
        frame.extend_from_slice(&(out.len() as u32).to_le_bytes());
        frame.extend_from_slice(&out);
        if lock.write_all(&frame).is_err() {
            std::process::exit(5);
        }
        return;
    }
    if version != 2 {
        std::process::exit(3);
    }
    let param_len = u16::from_le_bytes([input[6], input[7]]) as usize;
    let len = u32::from_le_bytes([input[8], input[9], input[10], input[11]]) as usize;
    if input.len() != 12 + param_len + len {
        std::process::exit(4);
    }
    let params = &input[12..12 + param_len];
    let payload = &input[12 + param_len..];
    let result = match op {
        2 => op_vm_pipeline(params, payload),
        3 => op_harden(params, payload),
        _ => None,
    };
    let (pout, out) = match result {
        Some(r) => r,
        None => std::process::exit(6),
    };
    let mut frame = Vec::with_capacity(12 + pout.len() + out.len());
    frame.extend_from_slice(b"SKLZ");
    frame.push(2);
    frame.push(0);
    frame.extend_from_slice(&(pout.len() as u16).to_le_bytes());
    frame.extend_from_slice(&(out.len() as u32).to_le_bytes());
    frame.extend_from_slice(&pout);
    frame.extend_from_slice(&out);
    if lock.write_all(&frame).is_err() {
        std::process::exit(5);
    }
}
