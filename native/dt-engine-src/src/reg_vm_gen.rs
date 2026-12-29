use crate::{get, truthy, MathRandom, Rng};
use serde_json::{Map, Value};
use crate::FastSet;

pub const REG_OPCODE_COUNT: usize = 108;
pub const RK_OFFSET: i64 = 4096;

pub mod reg_op {
    pub const NOP: i64 = 0;
    pub const LOADK: i64 = 1;
    pub const LOADNIL: i64 = 2;
    pub const LOADBOOL: i64 = 3;
    pub const MOVE: i64 = 4;
    pub const GETGLOBAL: i64 = 5;
    pub const SETGLOBAL: i64 = 6;
    pub const GETTABLE: i64 = 7;
    pub const SETTABLE: i64 = 8;
    pub const NEWTABLE: i64 = 9;
    pub const ADD: i64 = 10;
    pub const SUB: i64 = 11;
    pub const MUL: i64 = 12;
    pub const DIV: i64 = 13;
    pub const MOD: i64 = 14;
    pub const POW: i64 = 15;
    pub const IDIV: i64 = 16;
    pub const UNM: i64 = 17;
    pub const NOT: i64 = 18;
    pub const LEN: i64 = 19;
    pub const CONCAT: i64 = 20;
    pub const JMP: i64 = 21;
    pub const EQ: i64 = 22;
    pub const LT: i64 = 23;
    pub const LE: i64 = 24;
    pub const TEST: i64 = 25;
    pub const TESTSET: i64 = 26;
    pub const CALL: i64 = 27;
    pub const TAILCALL: i64 = 28;
    pub const RETURN: i64 = 29;
    pub const FORPREP: i64 = 30;
    pub const FORLOOP: i64 = 31;
    pub const TFORLOOP: i64 = 32;
    pub const SETLIST: i64 = 33;
    pub const CLOSURE: i64 = 34;
    pub const VARARG: i64 = 35;
    pub const SELF: i64 = 36;
    pub const GETUPVAL: i64 = 37;
    pub const SETUPVAL: i64 = 38;
    pub const CLOSEUPVAL: i64 = 39;
    pub const PCALL: i64 = 40;
    pub const XPCALL: i64 = 41;
    pub const ITERPREP: i64 = 42;
    pub const LOADKX: i64 = 43;
    pub const EXTRAARG: i64 = 44;
    pub const FUSED_TEST_JMP: i64 = 45;
    pub const FUSED_EQ_JMP: i64 = 46;
    pub const FUSED_LT_JMP: i64 = 47;
    pub const FUSED_LE_JMP: i64 = 48;
    pub const FUSED_TESTSET_JMP: i64 = 49;
    pub const FUSED_GGET: i64 = 50;
    pub const FUSED_LOADKK: i64 = 51;
    pub const FUSED_MOVE_MOVE: i64 = 52;
    pub const FUSED_SELF_CALL: i64 = 53;
    pub const FUSED_GGET_CALL: i64 = 54;
    pub const FUSED_LOADK_RET: i64 = 55;
    pub const FUSED_MOVE_RET: i64 = 56;
    pub const FUSED_LOADK_MOVE: i64 = 57;
    pub const FUSED_GETTABLE_MOVE: i64 = 58;
    pub const FUSED_ADD_MOVE: i64 = 59;
    pub const FUSED_SUB_MOVE: i64 = 60;
    pub const FUSED_MUL_MOVE: i64 = 61;
    pub const FUSED_DIV_MOVE: i64 = 62;
    pub const FUSED_MOD_MOVE: i64 = 63;
    pub const FUSED_POW_MOVE: i64 = 64;
    pub const FUSED_IDIV_MOVE: i64 = 65;
    pub const FUSED_UNM_MOVE: i64 = 66;
    pub const FUSED_NOT_MOVE: i64 = 67;
    pub const FUSED_LEN_MOVE: i64 = 68;
    pub const FUSED_GETTABLE_GETTABLE: i64 = 69;
    pub const FUSED_SETTABLE_SETTABLE: i64 = 70;
    pub const FUSED_MUL_ADD: i64 = 71;
    pub const GETCELL: i64 = 72;
    pub const SETCELL: i64 = 73;
    pub const FUSED_GETUPVAL_MOVE: i64 = 74;
    pub const FUSED_GETCELL_MOVE: i64 = 75;
    pub const FUSED_CALL_MOVE: i64 = 76;
    pub const FUSED_MUL_EQ_JMP: i64 = 77;
    pub const GETTABLE_K: i64 = 78;
    pub const SETTABLE_KR: i64 = 79;
    pub const SETTABLE_KK: i64 = 80;
    pub const ADD_K: i64 = 81;
    pub const SUB_K: i64 = 82;
    pub const MUL_K: i64 = 83;
    pub const DIV_K: i64 = 84;
    pub const MOD_K: i64 = 85;
    pub const POW_K: i64 = 86;
    pub const IDIV_K: i64 = 87;
    pub const EQ_K: i64 = 88;
    pub const LT_K: i64 = 89;
    pub const LE_K: i64 = 90;
    pub const FUSED_MOVE_CALL: i64 = 91;
    pub const FUSED_GETUPVAL_CALL: i64 = 92;
    pub const FUSED_GETCELL_CALL: i64 = 93;
    pub const FUSED_GETTABLE_CALL: i64 = 94;
    pub const FUSED_BINOP_RET: i64 = 95;
    pub const FUSED_GETTABLE_BINOP: i64 = 96;
    pub const FUSED_GETUPVAL_BINOP: i64 = 97;
    pub const FUSED_GETCELL_BINOP: i64 = 98;
    pub const FUSED_BINOP_BINOP: i64 = 99;
    pub const FUSED_GGET_TABLE_CALL: i64 = 100;
    pub const FUSED_MOVE_SELF_CALL: i64 = 101;
    pub const FUSED_BINOP_FORLOOP: i64 = 102;
    pub const FUSED_BINOP_JMP: i64 = 103;
    pub const FUSED_MOVE_JMP: i64 = 104;
    pub const FUSED_SETTABLE_JMP: i64 = 105;
    pub const FUSED_CALL_JMP: i64 = 106;
    pub const FUSED_NEWTABLE_SETTABLE: i64 = 107;
}
use reg_op as op;

fn js_u32_f(f: f64) -> u32 {
    if !f.is_finite() {
        return 0;
    }
    let m = f % 4294967296.0;
    let m = if m < 0.0 { m + 4294967296.0 } else { m };
    m as u32
}

struct VarintMask {
    ks: Vec<u8>,
    odd: i64,
}

fn varint(out: &mut Vec<u8>, v: f64, mask: Option<&VarintMask>) {
    let mut n = v;
    loop {
        let mut b = n % 128.0;
        n = (n / 128.0).floor();
        if n > 0.0 {
            b += 128.0;
        }
        let mut byte = b as i64;
        if let Some(m) = mask {
            byte = ((byte ^ m.ks[out.len() % 1024] as i64) * m.odd) & 255;
        }
        out.push((byte & 255) as u8);
        if n <= 0.0 {
            break;
        }
    }
}

#[derive(Clone, Copy)]
pub struct Fmt {
    pub t: i64,
    pub off_swap: i64,
    pub off_xor: i64,
    pub odd: i64,
    pub inv: i64,
}

pub fn derive_fmt_struct(seed: u32) -> Fmt {
    let mut h = xorshift32({
        let v = seed ^ 0x4c5a3c21;
        if v == 0 { 0x1234567 } else { v }
    });
    h = xorshift32(h);
    let t = 96 + (h % 49) as i64;
    let off_swap = ((h >> 8) & 1) as i64;
    let off_xor = ((h >> 16) & 0xffff) as i64;
    let odd = 1 + 2 * ((h >> 5) % 128) as i64;
    let mut inv = 1i64;
    let mut i = 1i64;
    while i < 256 {
        if (odd * i) % 256 == 1 {
            inv = i;
            break;
        }
        i += 2;
    }
    Fmt { t, off_swap, off_xor, odd, inv }
}

pub fn derive_fmt(seed: u32) -> Value {
    let f = derive_fmt_struct(seed);
    let mut m = Map::new();
    m.insert("T".into(), Value::from(f.t));
    m.insert("offSwap".into(), Value::from(f.off_swap));
    m.insert("offXor".into(), Value::from(f.off_xor));
    m.insert("odd".into(), Value::from(f.odd));
    m.insert("inv".into(), Value::from(f.inv));
    Value::Object(m)
}

pub fn chain_transform(bytes: &[u8], seed: u32, salt: u32) -> Vec<u8> {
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

pub fn chain_inverse(bytes: &[u8], seed: u32, salt: u32) -> Vec<u8> {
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
        let c = bytes[i];
        out[i] = c ^ (state as u8) ^ prev;
        prev = c;
    }
    out
}

pub fn seed_mix32(seed: u32, salt: u32) -> u32 {
    let mut h = seed ^ salt;
    if h == 0 {
        h = 0x1234567;
    }
    h = xorshift32(h);
    h = xorshift32(h);
    h
}

fn zigzag(v: f64) -> f64 {
    if v >= 0.0 {
        v * 2.0
    } else {
        -v * 2.0 - 1.0
    }
}

fn fnv1a(bytes: &[u8]) -> u32 {

    let mut h: u32 = 0x811c9dc5;
    for &b in bytes {
        h ^= b as u32;
        h = h.wrapping_mul(0x01000193);
    }
    h
}

fn xorshift32(state: u32) -> u32 {
    let mut x = state;
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    x
}

pub fn context_pad_bytes(place_id: f64) -> Vec<u8> {
    let id = if place_id.is_nan() { 0.0 } else { place_id };

    let lo = (id % 4294967296.0) as i64 as u32;
    let hi = ((id / 4294967296.0).floor() * 2654435761.0) as i64 as u32;
    let mut state = lo ^ hi ^ 0x9e3779b9;
    if state == 0 {
        state = 0x1234567;
    }
    let mut out = Vec::with_capacity(32);
    for _ in 0..32 {
        state = xorshift32(state);
        out.push((state & 255) as u8);
    }
    out
}

pub fn op_keystream(seed: u32) -> Vec<u8> {
    let mut state = seed ^ 0x5eed1234;
    if state == 0 {
        state = 0x1234567;
    }
    let mut ks = vec![0u8; 1024];
    for i in 0..1024 {
        state = xorshift32(state);
        ks[i] = (state & 0xff) as u8;
    }
    ks
}

pub fn sklz_compress(input: &[u8], fmt: Option<&Fmt>) -> Vec<u8> {
    let t = fmt.map(|f| f.t as usize).unwrap_or(128);
    let off_swap = fmt.map(|f| f.off_swap != 0).unwrap_or(false);
    let off_xor = fmt.map(|f| f.off_xor as u16).unwrap_or(0);
    let mut out: Vec<u8> = Vec::with_capacity((input.len() >> 1).max(65536));
    let mut head = vec![-1i32; 32768];
    let mut prev = vec![-1i32; input.len()];
    let hash3 = |i: usize| -> usize {
        (((input[i + 1] & 127) as usize) << 8) | input[i + 2] as usize
    };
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

pub fn range_model(seed: u32, proto_id: usize, stream_id: usize) -> ([u16; 256], [u16; 256], u32) {
    let mut state = seed
        ^ (proto_id as u32).wrapping_add(1).wrapping_mul(0x9e3779b1)
        ^ (stream_id as u32).wrapping_add(1).wrapping_mul(0x85ebca6b);
    if state == 0 {
        state = 0x1234567;
    }
    let mut prob = [0u16; 256];
    let mut perm = [0u16; 256];
    for i in 0..256 {
        state = xorshift32(state);
        prob[i] = 192 + (state % 641) as u16;
        perm[i] = i as u16;
    }
    let mut i = 255usize;
    while i > 0 {
        state = xorshift32(state);
        let j = (state % (i as u32 + 1)) as usize;
        perm.swap(i, j);
        i -= 1;
    }

    let rate = 4 + ((seed >> ((stream_id * 3) & 31)) % 3);
    (prob, perm, rate)
}

pub fn range_encode(bytes: &[u8], seed: u32, proto_id: usize, stream_id: usize) -> Vec<u8> {
    let (mut prob, perm, rate) = range_model(seed, proto_id, stream_id);
    let mut low: u64 = 0;
    let mut range: u64 = 4294967295;
    let mut out: Vec<u8> = Vec::with_capacity(bytes.len().max(64));
    let mut cache: u64 = 0;
    let mut cache_size: usize = 1;
    macro_rules! shift_low {
        () => {{
            let carry = low / 4294967296;
            if low < 4278190080 || carry != 0 {
                out.push(((cache + carry) & 255) as u8);
                for _ in 1..cache_size {
                    out.push(if carry != 0 { 0 } else { 255 });
                }
                cache = (low / 16777216) & 255;
                cache_size = 1;
            } else {
                cache_size += 1;
            }
            low = (low % 16777216) * 256;
        }};
    }
    let mut prev: u32 = 0;
    for &byte in bytes {
        let mut prefix: u32 = 1;
        let mut bit = 7i32;
        while bit >= 0 {
            let b = (byte >> bit) & 1;
            let ci = perm[(((prev >> 5) << 5) | (prefix & 31)) as usize] as usize;
            let p = prob[ci] as u64;
            let bound = (range / 1024) * p;
            if b != 0 {
                low += range - bound;
                range = bound;
                prob[ci] = (p + ((1024 - p) >> rate)) as u16;
            } else {
                range -= bound;
                prob[ci] = (p - (p >> rate)) as u16;
            }
            prefix = (prefix << 1) | b as u32;
            while range < 16777216 {
                range *= 256;
                shift_low!();
            }
            bit -= 1;
        }
        prev = byte as u32;
    }
    for _ in 0..5 {
        shift_low!();
    }
    out
}

pub fn range_decode(data: &[u8], len: usize, seed: u32, proto_id: usize, stream_id: usize) -> Vec<u8> {
    let (mut prob, perm, rate) = range_model(seed, proto_id, stream_id);
    let mut range: u64 = 4294967295;
    let mut code: u64 = 0;
    let mut pos = 0usize;
    for _ in 0..5 {
        code = code * 256 + data.get(pos).copied().unwrap_or(0) as u64;
        pos += 1;
    }
    let mut out = vec![0u8; len];
    let mut prev: u32 = 0;
    for i in 0..len {
        let mut prefix: u32 = 1;
        let mut byte: u32 = 0;
        let mut bit = 7i32;
        while bit >= 0 {
            let ci = perm[(((prev >> 5) << 5) | (prefix & 31)) as usize] as usize;
            let p = prob[ci] as u64;
            let bound = (range / 1024) * p;
            let b: u32;
            if code >= range - bound {
                b = 1;
                code -= range - bound;
                range = bound;
                prob[ci] = (p + ((1024 - p) >> rate)) as u16;
            } else {
                b = 0;
                range -= bound;
                prob[ci] = (p - (p >> rate)) as u16;
            }
            byte |= b << bit;
            prefix = (prefix << 1) | b;
            while range < 16777216 {
                range *= 256;
                code = (code % 16777216) * 256 + data.get(pos).copied().unwrap_or(0) as u64;
                pos += 1;
            }
            bit -= 1;
        }
        out[i] = byte as u8;
        prev = byte;
    }
    out
}

pub fn stream_order(seed: u32, proto_id: usize) -> [usize; 5] {
    let mut state = seed ^ (proto_id as u32).wrapping_add(7).wrapping_mul(0x27d4eb2d);
    if state == 0 {
        state = 0x1234567;
    }
    let mut order = [0usize, 1, 2, 3, 4];
    let mut i = 4usize;
    while i > 0 {
        state = xorshift32(state);
        let j = (state % (i as u32 + 1)) as usize;
        order.swap(i, j);
        i -= 1;
    }
    order
}

pub fn chacha20(key: &[u8], nonce: &[u8], input: &[u8]) -> Vec<u8> {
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
    let rd = |b: &[u8], i: usize| -> u32 {
        let mut w = [0u8; 4];
        for j in 0..4 {
            w[j] = b.get(i + j).copied().unwrap_or(0);
        }
        u32::from_le_bytes(w)
    };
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
        let _ = block;
        counter += 1;
    }
    out
}

pub fn base85_encode(bytes: &[u8]) -> String {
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
    String::from_utf8(out).unwrap_or_default()
}

#[derive(Clone, Copy, Debug)]
struct Ins {
    op: i64,
    a: i64,
    b: i64,
    c: i64,
    jump_target: Option<i64>,
}
impl Ins {
    fn new(op: i64, a: i64, b: i64, c: i64) -> Self {
        Ins { op, a, b, c, jump_target: None }
    }
    fn jt(op: i64, a: i64, b: i64, c: i64, jump_target: i64) -> Self {
        Ins { op, a, b, c, jump_target: Some(jump_target) }
    }
}

fn compute_read_regs(
    instructions: &[Ins],
    captured_regs: &FastSet<i64>,
) -> (Vec<i32>, bool) {
    let mut read = vec![0i32; RK_OFFSET as usize];
    for r in captured_regs {
        if *r >= 0 && *r < RK_OFFSET {
            read[*r as usize] = 9999;
        }
    }
    let mut has_open_range = false;
    fn mark(read: &mut [i32], r: i64) {
        if r >= 0 && r < RK_OFFSET {
            read[r as usize] += 1;
        }
    }
    fn mark_rk(read: &mut [i32], v: i64) {
        if v >= 0 && v < RK_OFFSET {
            mark(read, v);
        }
    }
    fn mark_range(read: &mut [i32], lo: i64, hi: i64) {
        let mut r = lo;
        while r <= hi {
            mark(read, r);
            r += 1;
        }
    }
    for (idx, ins) in instructions.iter().enumerate() {
        match ins.op {
            op::LOADK | op::LOADKX | op::GETGLOBAL | op::CLOSURE | op::GETUPVAL
            | op::LOADBOOL | op::JMP | op::NOP | op::NEWTABLE | op::LOADNIL
            | op::VARARG | op::CLOSEUPVAL | op::XPCALL => {}
            op::SETGLOBAL | op::SETUPVAL | op::TEST => mark(&mut read, ins.a),
            op::TESTSET => mark(&mut read, ins.b),
            op::CALL | op::TAILCALL => {
                if ins.b == 0 {
                    has_open_range = true;
                } else {
                    mark_range(&mut read, ins.a, ins.a + ins.b - 1);
                }
            }
            op::RETURN => {
                if ins.b == 0 {
                    has_open_range = true;
                } else if ins.b >= 2 {
                    mark_range(&mut read, ins.a, ins.a + ins.b - 2);
                }
            }
            op::CONCAT => mark_range(&mut read, ins.b, ins.c),
            op::FORPREP | op::FORLOOP => mark_range(&mut read, ins.a, ins.a + 3),
            op::TFORLOOP | op::ITERPREP => mark_range(&mut read, ins.a, ins.a + 2),
            op::SETLIST => {
                mark(&mut read, ins.a);
                let extra = instructions.get(idx + 1);
                if ins.c == 0 {
                    has_open_range = true;
                } else if let Some(extra) = extra {
                    mark_range(&mut read, extra.a, extra.a + ins.c - 1);
                }
            }
            op::PCALL => has_open_range = true,
            op::EXTRAARG => {}
            op::SETTABLE | op::SETCELL => {
                mark(&mut read, ins.a);
                mark_rk(&mut read, ins.b);
                mark_rk(&mut read, ins.c);
            }
            _ => {
                mark_rk(&mut read, ins.b);
                mark_rk(&mut read, ins.c);
            }
        }
    }
    (read, has_open_range)
}

fn arith_kind(op_code: i64) -> Option<i64> {
    match op_code {
        op::ADD => Some(0),
        op::MUL => Some(1),
        op::SUB => Some(2),
        op::MOD => Some(3),
        op::DIV => Some(4),
        op::IDIV => Some(5),
        op::POW => Some(6),
        _ => None,
    }
}

struct Liveness {
    live_out: Vec<u32>,
    words: usize,
    bound: i64,
}
impl Liveness {
    fn has(&self, idx: usize, reg: i64) -> bool {
        reg >= 0
            && reg <= self.bound
            && (self.live_out[idx * self.words + (reg as usize >> 5)]
                & (1u32 << (reg & 31)))
                != 0
    }
}

fn compute_liveness(
    instructions: &[Ins],
    closure_reads: Option<&Vec<Option<Vec<i64>>>>,
) -> Option<Liveness> {
    let n = instructions.len();
    if n > 20000 {
        return None;
    }
    let mut bound: i64 = 64;
    for ins in instructions {
        for v in [ins.a, ins.b, ins.c] {
            if v >= 0 && v < RK_OFFSET && v + 128 > bound {
                bound = v + 128;
            }
        }
    }
    if bound > 2048 {
        return None;
    }
    let words = ((bound + 32) >> 5) as usize;
    let mut reads = vec![0u32; n * words];
    let mut writes = vec![0u32; n * words];
    let mut succ: Vec<Vec<usize>> = vec![Vec::new(); n];
    fn set_bit(arr: &mut [u32], words: usize, idx: usize, r: i64) {
        if r >= 0 && (r as usize >> 5) < words {
            arr[idx * words + (r as usize >> 5)] |= 1u32 << (r & 31);
        }
    }
    fn range(arr: &mut [u32], words: usize, bound: i64, idx: usize, lo: i64, hi: i64) {
        if hi - lo > 64 {
            let base = idx * words;
            let lo_c = lo.max(0);
            let hi_c = hi.min(bound);
            let lo_w = (lo_c >> 5) as usize;
            let hi_w = (hi_c >> 5) as usize;
            let mut w = lo_w;
            while w <= hi_w && w < words {
                let mut mask: u32 = 0xffffffff;
                if w == lo_w {
                    mask &= 0xffffffffu32 << (lo_c & 31);
                }
                if w == hi_w && (hi_c & 31) != 31 {
                    mask &= (1u32 << ((hi_c & 31) + 1)) - 1;
                }
                arr[base + w] |= mask;
                w += 1;
            }
            return;
        }
        let mut r = lo;
        while r <= hi {
            set_bit(arr, words, idx, r);
            r += 1;
        }
    }
    fn rk(arr: &mut [u32], words: usize, idx: usize, v: i64) {
        if v >= 0 && v < RK_OFFSET {
            set_bit(arr, words, idx, v);
        }
    }
    for (idx, ins) in instructions.iter().enumerate() {
        match ins.op {
            op::LOADK | op::LOADKX | op::GETGLOBAL | op::GETUPVAL | op::LOADBOOL
            | op::NEWTABLE => set_bit(&mut writes, words, idx, ins.a),
            op::LOADNIL => range(
                &mut writes, words, bound, idx, ins.a,
                ins.a + ins.b.max(1) - 1,
            ),
            op::CLOSURE => {
                set_bit(&mut writes, words, idx, ins.a);
                if let Some(cr) = closure_reads {
                    if let Some(Some(list)) = cr.get(idx) {
                        for r in list {
                            set_bit(&mut reads, words, idx, *r);
                        }
                    }
                }
            }
            op::MOVE | op::GETCELL => {
                set_bit(&mut reads, words, idx, ins.b);
                set_bit(&mut writes, words, idx, ins.a);
            }
            op::SETGLOBAL | op::SETUPVAL | op::TEST => {
                set_bit(&mut reads, words, idx, ins.a)
            }
            op::TESTSET => {
                set_bit(&mut reads, words, idx, ins.b);
                set_bit(&mut writes, words, idx, ins.a);
            }
            op::GETTABLE | op::SELF => {
                set_bit(&mut reads, words, idx, ins.b);
                rk(&mut reads, words, idx, ins.c);
                set_bit(&mut writes, words, idx, ins.a);
            }
            op::SETTABLE => {
                set_bit(&mut reads, words, idx, ins.a);
                rk(&mut reads, words, idx, ins.b);
                rk(&mut reads, words, idx, ins.c);
            }
            op::SETCELL => {
                set_bit(&mut reads, words, idx, ins.a);
                set_bit(&mut reads, words, idx, ins.b);
            }
            op::UNM | op::NOT | op::LEN => {
                set_bit(&mut reads, words, idx, ins.b);
                set_bit(&mut writes, words, idx, ins.a);
            }
            op::CONCAT => {
                range(&mut reads, words, bound, idx, ins.b, ins.c);
                set_bit(&mut writes, words, idx, ins.a);
            }
            op::EQ | op::LT | op::LE => {
                rk(&mut reads, words, idx, ins.b);
                rk(&mut reads, words, idx, ins.c);
            }
            op::CALL => {
                if ins.b == 0 {
                    range(&mut reads, words, bound, idx, ins.a, bound);
                } else {
                    range(&mut reads, words, bound, idx, ins.a, ins.a + ins.b - 1);
                }
                if ins.c == 0 {
                    range(&mut writes, words, bound, idx, ins.a, bound);
                } else if ins.c >= 2 {
                    range(&mut writes, words, bound, idx, ins.a, ins.a + ins.c - 2);
                }
            }
            op::TAILCALL => {
                if ins.b == 0 {
                    range(&mut reads, words, bound, idx, ins.a, bound);
                } else {
                    range(&mut reads, words, bound, idx, ins.a, ins.a + ins.b - 1);
                }
            }
            op::RETURN => {
                if ins.b == 0 {
                    range(&mut reads, words, bound, idx, ins.a, bound);
                } else if ins.b >= 2 {
                    range(&mut reads, words, bound, idx, ins.a, ins.a + ins.b - 2);
                }
            }
            op::FORPREP => {
                range(&mut reads, words, bound, idx, ins.a, ins.a + 2);
                range(&mut writes, words, bound, idx, ins.a, ins.a + 2);
            }
            op::FORLOOP => {
                range(&mut reads, words, bound, idx, ins.a, ins.a + 2);
                set_bit(&mut writes, words, idx, ins.a);
                set_bit(&mut writes, words, idx, ins.a + 3);
            }
            op::TFORLOOP => {
                range(&mut reads, words, bound, idx, ins.a, ins.a + 2);
                range(&mut writes, words, bound, idx, ins.a + 2, ins.a + 2 + ins.b);
            }
            op::ITERPREP => {
                set_bit(&mut reads, words, idx, ins.a);
                range(&mut writes, words, bound, idx, ins.a, ins.a + 2);
            }
            op::SETLIST => {
                set_bit(&mut reads, words, idx, ins.a);
                if let Some(extra) = instructions.get(idx + 1) {
                    if ins.c == 0 {
                        range(&mut reads, words, bound, idx, extra.a, bound);
                    } else {
                        range(
                            &mut reads, words, bound, idx, extra.a,
                            extra.a + ins.c - 1,
                        );
                    }
                }
            }
            op::VARARG => {
                if ins.b == 0 {
                    range(&mut writes, words, bound, idx, ins.a, bound);
                } else if ins.b >= 2 {
                    range(&mut writes, words, bound, idx, ins.a, ins.a + ins.b - 2);
                }
            }
            op::PCALL => {
                range(&mut reads, words, bound, idx, ins.b, bound);
                range(&mut writes, words, bound, idx, ins.a, bound);
            }
            op::JMP | op::NOP | op::EXTRAARG | op::CLOSEUPVAL | op::XPCALL => {}
            _ => {
                rk(&mut reads, words, idx, ins.b);
                rk(&mut reads, words, idx, ins.c);
                set_bit(&mut writes, words, idx, ins.a);
            }
        }
        let target = idx as i64 + 1 + ins.c;
        let s: Vec<i64> = if ins.op == op::JMP {
            vec![target]
        } else if ins.op == op::FORPREP || ins.op == op::FORLOOP || ins.op == op::TFORLOOP {
            vec![idx as i64 + 1, target]
        } else if ins.op == op::EQ
            || ins.op == op::LT
            || ins.op == op::LE
            || ins.op == op::TEST
            || ins.op == op::TESTSET
            || (ins.op == op::LOADBOOL && ins.c != 0)
        {
            vec![idx as i64 + 1, idx as i64 + 2]
        } else if ins.op == op::RETURN || ins.op == op::TAILCALL {
            vec![]
        } else if ins.op == op::SETLIST {
            vec![idx as i64 + 2]
        } else {
            vec![idx as i64 + 1]
        };
        succ[idx] = s
            .into_iter()
            .filter(|j| *j >= 0 && (*j as usize) < n)
            .map(|j| j as usize)
            .collect();
    }
    let mut live_in = vec![0u32; n * words];
    let mut live_out = vec![0u32; n * words];

    let mut preds: Vec<Vec<usize>> = vec![Vec::new(); n];
    for i in 0..n {
        for j in &succ[i] {
            preds[*j].push(i);
        }
    }
    let mut in_queue = vec![0u8; n];
    let mut queue: Vec<usize> = Vec::new();
    for i in 0..n {
        queue.push(i);
        in_queue[i] = 1;
    }
    while let Some(i) = queue.pop() {
        in_queue[i] = 0;
        let out_base = i * words;
        for j in &succ[i] {
            let in_base = j * words;
            for w in 0..words {
                live_out[out_base + w] |= live_in[in_base + w];
            }
        }
        let mut changed = false;
        for w in 0..words {
            let merged = live_in[out_base + w]
                | reads[out_base + w]
                | (live_out[out_base + w] & !writes[out_base + w]);
            if merged != live_in[out_base + w] {
                live_in[out_base + w] = merged;
                changed = true;
            }
        }
        if changed {
            for p in &preds[i] {
                if in_queue[*p] == 0 {
                    in_queue[*p] = 1;
                    queue.push(*p);
                }
            }
        }
    }
    Some(Liveness { live_out, words, bound })
}

fn fused_arith_move(op_code: i64) -> Option<i64> {
    match op_code {
        op::ADD => Some(op::FUSED_ADD_MOVE),
        op::SUB => Some(op::FUSED_SUB_MOVE),
        op::MUL => Some(op::FUSED_MUL_MOVE),
        op::DIV => Some(op::FUSED_DIV_MOVE),
        op::MOD => Some(op::FUSED_MOD_MOVE),
        op::POW => Some(op::FUSED_POW_MOVE),
        op::IDIV => Some(op::FUSED_IDIV_MOVE),
        _ => None,
    }
}
fn retargetable(op_code: i64) -> bool {
    matches!(
        op_code,
        op::GETGLOBAL | op::NEWTABLE | op::CLOSURE | op::CONCAT | op::LOADBOOL
            | op::SELF | op::GETUPVAL | op::GETCELL | op::UNM | op::NOT | op::LEN
    )
}
fn fused_unary_move(op_code: i64) -> Option<i64> {
    match op_code {
        op::UNM => Some(op::FUSED_UNM_MOVE),
        op::NOT => Some(op::FUSED_NOT_MOVE),
        op::LEN => Some(op::FUSED_LEN_MOVE),
        _ => None,
    }
}

fn fuse_instructions(
    instructions: &[Ins],
    captured_regs: &FastSet<i64>,
    closure_reads: Option<&Vec<Option<Vec<i64>>>>,
) -> (Vec<Ins>, Vec<i64>) {
    let mut targets: FastSet<i64> = FastSet::default();
    for (idx, ins) in instructions.iter().enumerate() {
        let idx = idx as i64;
        if ins.op == op::JMP
            || ins.op == op::FORPREP
            || ins.op == op::FORLOOP
            || ins.op == op::TFORLOOP
        {
            targets.insert(idx + 1 + ins.c);
        }
        if ins.op == op::EQ
            || ins.op == op::LT
            || ins.op == op::LE
            || ins.op == op::TEST
            || ins.op == op::TESTSET
        {
            targets.insert(idx + 2);
        }
        if ins.op == op::LOADBOOL && ins.c != 0 {
            targets.insert(idx + 2);
        }
    }
    let (read_counts, has_open_range) = compute_read_regs(instructions, captured_regs);
    let live_out = compute_liveness(instructions, closure_reads);
    let call_dest = |call_idx: usize| -> i64 {
        if let Some(m) = instructions.get(call_idx + 1) {
            if m.op == op::MOVE
                && m.b == instructions[call_idx].a
                && m.a != m.b
                && !targets.contains(&(call_idx as i64 + 1))
            {
                return m.a + 1;
            }
        }
        0
    };
    let temp_dead_at = |end_idx: usize, reg: i64| -> bool {
        if captured_regs.contains(&reg) {
            return false;
        }
        if let Some(lo) = &live_out {
            return !lo.has(end_idx, reg);
        }
        !has_open_range
            && (if reg >= 0 && (reg as usize) < read_counts.len() {
                read_counts[reg as usize]
            } else {
                0
            }) <= 1
    };
    let mut out: Vec<Ins> = Vec::new();
    let mut map: Vec<i64> = vec![0; instructions.len() + 1];
    let mut i = 0usize;
    let is_jump = |ins: Option<&Ins>| ins.map(|x| x.op == op::JMP).unwrap_or(false);
    while i < instructions.len() {
        let ins = instructions[i];
        let next = instructions.get(i + 1).copied();
        let can_fuse = next.is_some() && !targets.contains(&(i as i64 + 1));
        map[i] = out.len() as i64;
        if can_fuse {
            let next = next.unwrap();
            if ins.op == op::TEST && is_jump(Some(&next)) {
                out.push(Ins::jt(
                    op::FUSED_TEST_JMP, ins.a, ins.b, 0,
                    i as i64 + 2 + next.c,
                ));
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }
            if (ins.op == op::EQ || ins.op == op::LT || ins.op == op::LE)
                && is_jump(Some(&next))
            {
                let fused_op = if ins.op == op::EQ {
                    op::FUSED_EQ_JMP
                } else if ins.op == op::LT {
                    op::FUSED_LT_JMP
                } else {
                    op::FUSED_LE_JMP
                };
                out.push(Ins::new(fused_op, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::jt(op::EXTRAARG, 0, 0, 0, i as i64 + 2 + next.c));
                i += 2;
                continue;
            }
            if ins.op == op::MOVE && next.op == op::MOVE {
                out.push(Ins::new(op::FUSED_MOVE_MOVE, ins.a, ins.b, next.a));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, next.b, 0, 0));
                i += 2;
                continue;
            }
            if ins.op == op::LOADK && next.op == op::MOVE && next.b == ins.a {
                out.push(Ins::new(op::FUSED_LOADK_MOVE, next.a, ins.b, ins.a));
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }
            if ins.op == op::LOADK
                && next.op == op::RETURN
                && next.a == ins.a
                && next.b == 2
            {
                out.push(Ins::new(op::FUSED_LOADK_RET, ins.a, ins.b, next.b));
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }
            if ins.op == op::MOVE
                && next.op == op::RETURN
                && next.a == ins.a
                && next.b == 2
            {
                out.push(Ins::new(op::FUSED_MOVE_RET, ins.a, ins.b, next.b));
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }

            if next.op == op::MOVE
                && next.b == ins.a
                && retargetable(ins.op)
                && temp_dead_at(i + 1, ins.a)
            {
                let mut ni = ins;
                ni.a = next.a;
                out.push(ni);
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }

            if next.op == op::MOVE && next.b == ins.a {
                if let Some(arith_move) = fused_arith_move(ins.op) {
                    if temp_dead_at(i + 1, ins.a) {
                        out.push(Ins::new(ins.op, next.a, ins.b, ins.c));
                        map[i + 1] = out.len() as i64 - 1;
                    } else {
                        out.push(Ins::new(arith_move, next.a, ins.b, ins.c));
                        map[i + 1] = out.len() as i64;
                        out.push(Ins::new(op::EXTRAARG, ins.a, 0, 0));
                    }
                    i += 2;
                    continue;
                }
                if let Some(unary_move) = fused_unary_move(ins.op) {
                    out.push(Ins::new(unary_move, next.a, ins.b, ins.a));
                    map[i + 1] = out.len() as i64 - 1;
                    i += 2;
                    continue;
                }
                if ins.op == op::GETTABLE {
                    if temp_dead_at(i + 1, ins.a) {
                        out.push(Ins::new(op::GETTABLE, next.a, ins.b, ins.c));
                        map[i + 1] = out.len() as i64 - 1;
                    } else {
                        out.push(Ins::new(op::FUSED_GETTABLE_MOVE, next.a, ins.b, ins.c));
                        map[i + 1] = out.len() as i64;
                        out.push(Ins::new(op::EXTRAARG, ins.a, 0, 0));
                    }
                    i += 2;
                    continue;
                }
                if ins.op == op::GETUPVAL {
                    out.push(Ins::new(op::FUSED_GETUPVAL_MOVE, next.a, ins.b, ins.a));
                    map[i + 1] = out.len() as i64 - 1;
                    i += 2;
                    continue;
                }
                if ins.op == op::GETCELL {
                    out.push(Ins::new(op::FUSED_GETCELL_MOVE, next.a, ins.b, ins.a));
                    map[i + 1] = out.len() as i64 - 1;
                    i += 2;
                    continue;
                }
            }

            if ins.op == op::GETGLOBAL
                && next.op == op::GETTABLE
                && next.b == ins.a
                && instructions.get(i + 2).map(|x| x.op) == Some(op::CALL)
                && instructions[i + 2].a == next.a
                && !targets.contains(&(i as i64 + 2))
            {
                let call = instructions[i + 2];
                out.push(Ins::new(op::FUSED_GGET_TABLE_CALL, call.a, ins.b, next.c));
                map[i + 1] = out.len() as i64;
                map[i + 2] = out.len() as i64;
                out.push(Ins::new(
                    op::EXTRAARG,
                    call.b,
                    call.c,
                    if temp_dead_at(i + 2, ins.a) { 0 } else { ins.a + 1 },
                ));
                i += 3;
                continue;
            }
            if ins.op == op::MOVE
                && next.op == op::SELF
                && next.b == ins.a
                && instructions.get(i + 2).map(|x| x.op) == Some(op::CALL)
                && instructions[i + 2].a == next.a
                && !targets.contains(&(i as i64 + 2))
            {
                let call = instructions[i + 2];
                let dest = call_dest(i + 2);
                out.push(Ins::new(op::FUSED_MOVE_SELF_CALL, next.a, ins.b, next.c));
                map[i + 1] = out.len() as i64;
                map[i + 2] = out.len() as i64;
                if dest > 0 {
                    map[i + 3] = out.len() as i64;
                }
                out.push(Ins::new(op::EXTRAARG, call.b, call.c, dest));
                i += if dest > 0 { 4 } else { 3 };
                continue;
            }
            if ins.op == op::GETGLOBAL && next.op == op::GETTABLE && next.b == ins.a {
                out.push(Ins::new(op::FUSED_GGET, next.a, ins.b, next.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, ins.a, 0, 0));
                i += 2;
                continue;
            }
            if ins.op == op::LOADK && next.op == op::LOADK {
                out.push(Ins::new(op::FUSED_LOADKK, ins.a, ins.b, next.a));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, next.b, 0, 0));
                i += 2;
                continue;
            }
            if ins.op == op::GETTABLE && next.op == op::GETTABLE && next.b == ins.a {
                out.push(Ins::new(
                    op::FUSED_GETTABLE_GETTABLE, next.a, ins.b, ins.c,
                ));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, next.c, ins.a, 0));
                i += 2;
                continue;
            }
            if ins.op == op::MUL
                && next.op == op::ADD
                && ((next.b == ins.a) != (next.c == ins.a))
            {
                let other = if next.b == ins.a { next.c } else { next.b };
                out.push(Ins::new(op::FUSED_MUL_ADD, next.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, other, ins.a, 0));
                i += 2;
                continue;
            }
            if ins.op == op::TESTSET && is_jump(Some(&next)) {
                out.push(Ins::new(op::FUSED_TESTSET_JMP, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::jt(op::EXTRAARG, 0, 0, 0, i as i64 + 2 + next.c));
                i += 2;
                continue;
            }
            if ins.op == op::SELF && next.op == op::CALL && next.a == ins.a {
                let dest = call_dest(i + 1);
                out.push(Ins::new(op::FUSED_SELF_CALL, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                if dest > 0 {
                    map[i + 2] = out.len() as i64;
                }
                out.push(Ins::new(op::EXTRAARG, next.b, next.c, dest));
                i += if dest > 0 { 3 } else { 2 };
                continue;
            }
            if ins.op == op::GETGLOBAL && next.op == op::CALL && next.a == ins.a {
                let dest = call_dest(i + 1);
                out.push(Ins::new(op::FUSED_GGET_CALL, ins.a, ins.b, 0));
                map[i + 1] = out.len() as i64;
                if dest > 0 {
                    map[i + 2] = out.len() as i64;
                }
                out.push(Ins::new(op::EXTRAARG, next.b, next.c, dest));
                i += if dest > 0 { 3 } else { 2 };
                continue;
            }
            if ins.op == op::CALL
                && ins.c == 2
                && next.op == op::MOVE
                && next.b == ins.a
                && next.a != ins.a
            {
                out.push(Ins::new(op::FUSED_CALL_MOVE, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, next.a, 0, 0));
                i += 2;
                continue;
            }

            if next.op == op::CALL
                && next.a == ins.a
                && (ins.op == op::MOVE || ins.op == op::GETUPVAL || ins.op == op::GETCELL)
            {
                let fused_op = if ins.op == op::MOVE {
                    op::FUSED_MOVE_CALL
                } else if ins.op == op::GETUPVAL {
                    op::FUSED_GETUPVAL_CALL
                } else {
                    op::FUSED_GETCELL_CALL
                };
                let dest = call_dest(i + 1);
                out.push(Ins::new(fused_op, ins.a, ins.b, next.b));
                map[i + 1] = out.len() as i64;
                if dest > 0 {
                    map[i + 2] = out.len() as i64;
                }
                out.push(Ins::new(op::EXTRAARG, next.c, dest, 0));
                i += if dest > 0 { 3 } else { 2 };
                continue;
            }
            if ins.op == op::GETTABLE && next.op == op::CALL && next.a == ins.a {
                let dest = call_dest(i + 1);
                out.push(Ins::new(op::FUSED_GETTABLE_CALL, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                if dest > 0 {
                    map[i + 2] = out.len() as i64;
                }
                out.push(Ins::new(op::EXTRAARG, next.b, next.c, dest));
                i += if dest > 0 { 3 } else { 2 };
                continue;
            }

            if arith_kind(ins.op).is_some()
                && next.op == op::RETURN
                && next.a == ins.a
                && next.b == 2
            {
                out.push(Ins::new(op::FUSED_BINOP_RET, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(
                    op::EXTRAARG,
                    arith_kind(ins.op).unwrap(),
                    0,
                    0,
                ));
                i += 2;
                continue;
            }

            if (arith_kind(next.op).is_some() || next.op == op::GETTABLE)
                && (next.b == ins.a || next.c == ins.a)
                && (ins.op == op::GETTABLE
                    || ins.op == op::GETUPVAL
                    || ins.op == op::GETCELL)
            {
                let both = next.b == ins.a && next.c == ins.a;
                let other = if next.b == ins.a { next.c } else { next.b };
                let order = if both {
                    16
                } else if next.b == ins.a {
                    0
                } else {
                    8
                };

                let kind = if next.op == op::GETTABLE {
                    7
                } else {
                    arith_kind(next.op).unwrap()
                } + order;
                let temp = if temp_dead_at(i + 1, ins.a) { 0 } else { ins.a + 1 };
                if ins.op == op::GETTABLE {
                    out.push(Ins::new(
                        op::FUSED_GETTABLE_BINOP, next.a, ins.b, ins.c,
                    ));
                    map[i + 1] = out.len() as i64;
                    out.push(Ins::new(op::EXTRAARG, other, temp, kind));
                } else {
                    let fused_op = if ins.op == op::GETUPVAL {
                        op::FUSED_GETUPVAL_BINOP
                    } else {
                        op::FUSED_GETCELL_BINOP
                    };
                    out.push(Ins::new(fused_op, next.a, ins.b, other));
                    map[i + 1] = out.len() as i64;
                    out.push(Ins::new(op::EXTRAARG, temp, kind, 0));
                }
                i += 2;
                continue;
            }
            if arith_kind(ins.op).is_some()
                && arith_kind(next.op).is_some()
                && (next.b == ins.a || next.c == ins.a)
            {
                let both = next.b == ins.a && next.c == ins.a;
                let other = if next.b == ins.a { next.c } else { next.b };
                let order = if both {
                    128
                } else if next.b == ins.a {
                    0
                } else {
                    64
                };
                let kind =
                    arith_kind(ins.op).unwrap() + arith_kind(next.op).unwrap() * 8 + order;
                let temp = if temp_dead_at(i + 1, ins.a) { 0 } else { ins.a + 1 };
                out.push(Ins::new(op::FUSED_BINOP_BINOP, next.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, other, temp, kind));
                i += 2;
                continue;
            }

            if arith_kind(ins.op).is_some() && next.op == op::FORLOOP {
                out.push(Ins::new(op::FUSED_BINOP_FORLOOP, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::jt(
                    op::EXTRAARG,
                    next.a,
                    arith_kind(ins.op).unwrap(),
                    0,
                    i as i64 + 2 + next.c,
                ));
                i += 2;
                continue;
            }
            if is_jump(Some(&next)) && arith_kind(ins.op).is_some() {
                out.push(Ins::new(op::FUSED_BINOP_JMP, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::jt(
                    op::EXTRAARG,
                    arith_kind(ins.op).unwrap(),
                    0,
                    0,
                    i as i64 + 2 + next.c,
                ));
                i += 2;
                continue;
            }
            if is_jump(Some(&next)) && ins.op == op::MOVE {
                out.push(Ins::jt(
                    op::FUSED_MOVE_JMP, ins.a, ins.b, 0,
                    i as i64 + 2 + next.c,
                ));
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }
            if is_jump(Some(&next)) && ins.op == op::SETTABLE {
                out.push(Ins::new(op::FUSED_SETTABLE_JMP, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::jt(op::EXTRAARG, 0, 0, 0, i as i64 + 2 + next.c));
                i += 2;
                continue;
            }
            if is_jump(Some(&next)) && ins.op == op::CALL {
                out.push(Ins::new(op::FUSED_CALL_JMP, ins.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::jt(op::EXTRAARG, 0, 0, 0, i as i64 + 2 + next.c));
                i += 2;
                continue;
            }
            if ins.op == op::NEWTABLE
                && ins.b <= 8
                && next.op == op::SETTABLE
                && next.a == ins.a
            {
                out.push(Ins::new(
                    op::FUSED_NEWTABLE_SETTABLE, ins.a, next.b, next.c,
                ));
                map[i + 1] = out.len() as i64 - 1;
                i += 2;
                continue;
            }
            if ins.op == op::MUL
                && next.op == op::EQ
                && instructions.get(i + 2).map(|x| x.op) == Some(op::JMP)
                && !targets.contains(&(i as i64 + 2))
                && ((next.b == ins.a) != (next.c == ins.a))
            {
                let other = if next.b == ins.a { next.c } else { next.b };
                out.push(Ins::new(op::FUSED_MUL_EQ_JMP, next.a, ins.b, ins.c));
                map[i + 1] = out.len() as i64;
                out.push(Ins::new(op::EXTRAARG, other, ins.a, 0));
                map[i + 2] = out.len() as i64;
                out.push(Ins::jt(
                    op::EXTRAARG,
                    0,
                    0,
                    0,
                    i as i64 + 3 + instructions[i + 2].c,
                ));
                i += 3;
                continue;
            }
        }
        out.push(ins);
        i += 1;
    }

    fn arith_k(op_code: i64) -> Option<i64> {
        match op_code {
            op::ADD => Some(op::ADD_K),
            op::SUB => Some(op::SUB_K),
            op::MUL => Some(op::MUL_K),
            op::DIV => Some(op::DIV_K),
            op::MOD => Some(op::MOD_K),
            op::POW => Some(op::POW_K),
            op::IDIV => Some(op::IDIV_K),
            _ => None,
        }
    }
    for ins in out.iter_mut() {
        if ins.op == op::GETTABLE && ins.c >= RK_OFFSET {
            ins.op = op::GETTABLE_K;
            ins.c -= RK_OFFSET;
        } else if ins.op == op::SETTABLE && ins.b >= RK_OFFSET && ins.c >= RK_OFFSET {
            ins.op = op::SETTABLE_KK;
            ins.b -= RK_OFFSET;
            ins.c -= RK_OFFSET;
        } else if ins.op == op::SETTABLE && ins.b >= RK_OFFSET && ins.c < RK_OFFSET {
            ins.op = op::SETTABLE_KR;
            ins.b -= RK_OFFSET;
        } else if arith_k(ins.op).is_some() && ins.c >= RK_OFFSET && ins.b < RK_OFFSET {
            ins.op = arith_k(ins.op).unwrap();
            ins.c -= RK_OFFSET;
        } else if (ins.op == op::ADD || ins.op == op::MUL)
            && ins.b >= RK_OFFSET
            && ins.c < RK_OFFSET
        {
            let t = ins.b;
            ins.b = ins.c;
            ins.c = t - RK_OFFSET;
            ins.op = arith_k(ins.op).unwrap();
        } else if matches!(ins.op, op::EQ | op::LT | op::LE)
            && ins.c >= RK_OFFSET
            && ins.b < RK_OFFSET
        {
            ins.op = match ins.op {
                op::EQ => op::EQ_K,
                op::LT => op::LT_K,
                _ => op::LE_K,
            };
            ins.c -= RK_OFFSET;
        } else if ins.op == op::EQ && ins.b >= RK_OFFSET && ins.c < RK_OFFSET {
            let t = ins.b;
            ins.b = ins.c;
            ins.c = t - RK_OFFSET;
            ins.op = op::EQ_K;
        }
    }
    map[instructions.len()] = out.len() as i64;

    for idx in 0..out.len() {
        if let Some(jt) = out[idx].jump_target {
            let mapped = if jt >= 0 && (jt as usize) < map.len() {
                map[jt as usize]
            } else {
                0
            };
            out[idx].c = mapped - (idx as i64 + 1);
            out[idx].jump_target = None;
        }
    }
    (out, map)
}

#[derive(Clone)]
struct Proto {
    id: usize,
    k: Vec<Value>,
    code: Vec<i64>,
    n_instructions: usize,
    max_regs: i64,
    n_params: i64,
    is_vararg: bool,
    uses_vararg: bool,
    child_ids: Vec<usize>,
    upvalues: Vec<(i64, i64)>,
}

fn proto_from_value(v: &Value, id: usize) -> Proto {
    let k = get(v, "K")
        .and_then(|x| x.as_array())
        .cloned()
        .unwrap_or_default();
    let code: Vec<i64> = get(v, "code")
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .map(|x| x.as_f64().unwrap_or(0.0) as i64)
                .collect()
        })
        .unwrap_or_default();
    let n_instructions = get(v, "nInstructions")
        .and_then(|x| x.as_f64())
        .map(|f| f as usize)
        .unwrap_or(code.len() / 4);
    let upvalues: Vec<(i64, i64)> = get(v, "upvalues")
        .and_then(|x| x.as_array())
        .map(|a| {
            a.iter()
                .map(|pair| {
                    let arr = pair.as_array();
                    let kind = arr
                        .and_then(|p| p.first())
                        .and_then(|x| x.as_f64())
                        .unwrap_or(0.0) as i64;
                    let index = arr
                        .and_then(|p| p.get(1))
                        .and_then(|x| x.as_f64())
                        .unwrap_or(0.0) as i64;
                    (kind, index)
                })
                .collect()
        })
        .unwrap_or_default();
    Proto {
        id,
        k,
        code,
        n_instructions,
        max_regs: get(v, "maxRegs").and_then(|x| x.as_f64()).unwrap_or(0.0) as i64,
        n_params: get(v, "nParams").and_then(|x| x.as_f64()).unwrap_or(0.0) as i64,
        is_vararg: truthy(get(v, "isVararg")),
        uses_vararg: truthy(get(v, "usesVararg")),
        child_ids: Vec::new(),
        upvalues,
    }
}

fn collect_protos(root: &Value) -> Vec<Proto> {
    fn visit(v: &Value, list: &mut Vec<Proto>) -> usize {
        let id = list.len();
        list.push(proto_from_value(v, id));
        let mut child_ids = Vec::new();
        if let Some(children) = get(v, "protos").and_then(|x| x.as_array()) {
            for child in children {
                child_ids.push(visit(child, list));
            }
        }
        list[id].child_ids = child_ids;
        id
    }
    let mut list = Vec::new();
    visit(root, &mut list);
    list
}

fn prepare_instructions_proto(
    proto: &Proto,
    protos: &[Proto],
    do_fuse: bool,
) -> Vec<Ins> {
    let mut instructions: Vec<Ins> = Vec::with_capacity(proto.n_instructions);
    for i in 0..proto.n_instructions {
        let g = |j: usize| proto.code.get(i * 4 + j).copied().unwrap_or(0);
        instructions.push(Ins::new(g(0), g(1), g(2), g(3)));
    }
    if !do_fuse {
        return instructions;
    }
    for (idx, ins) in instructions.iter_mut().enumerate() {
        if ins.op == op::JMP
            || ins.op == op::FORPREP
            || ins.op == op::FORLOOP
            || ins.op == op::TFORLOOP
        {
            ins.jump_target = Some(idx as i64 + 1 + ins.c);
        }
    }
    let mut captured_regs: FastSet<i64> = FastSet::default();
    for child_id in &proto.child_ids {
        for (kind, index) in &protos[*child_id].upvalues {
            if *kind == 0 {
                captured_regs.insert(*index);
            }
        }
    }
    let mut closure_reads: Option<Vec<Option<Vec<i64>>>> = None;
    for idx in 0..instructions.len() {
        let ins = instructions[idx];
        if ins.op != op::CLOSURE {
            continue;
        }
        let child = if ins.b >= 0 && (ins.b as usize) < proto.child_ids.len() {
            Some(&protos[proto.child_ids[ins.b as usize]])
        } else {
            None
        };
        if let Some(child) = child {
            if closure_reads.is_none() {
                closure_reads = Some(vec![None; instructions.len()]);
            }
            closure_reads.as_mut().unwrap()[idx] = Some(
                child
                    .upvalues
                    .iter()
                    .filter(|(kind, _)| *kind == 0)
                    .map(|(_, index)| *index)
                    .collect(),
            );
        }
    }
    let (mut fused, map) =
        fuse_instructions(&instructions, &captured_regs, closure_reads.as_ref());
    for (idx, ins) in fused.iter_mut().enumerate() {
        if let Some(jt) = ins.jump_target {
            if ins.op == op::JMP
                || ins.op == op::FORPREP
                || ins.op == op::FORLOOP
                || ins.op == op::TFORLOOP
            {
                let mapped = if jt >= 0 && (jt as usize) < map.len() {
                    map[jt as usize]
                } else {
                    0
                };
                ins.c = mapped - (idx as i64 + 1);
                ins.jump_target = None;
            }
        }
    }
    fused
}

pub fn prepare_instructions(chunk: &Value, do_fuse: bool) -> Value {
    let protos = collect_protos(chunk);
    let instructions = prepare_instructions_proto(&protos[0], &protos, do_fuse);
    Value::Array(
        instructions
            .iter()
            .map(|ins| {
                let mut m = Map::new();
                m.insert("op".into(), Value::from(ins.op));
                m.insert("A".into(), Value::from(ins.a));
                m.insert("B".into(), Value::from(ins.b));
                m.insert("C".into(), Value::from(ins.c));
                Value::Object(m)
            })
            .collect(),
    )
}

const KEY_MOD: i64 = 65511;
const KEY_WRAP: f64 = 100000000000000.0;

fn key_term(k: f64) -> i64 {
    (((k % 251.0) + 251.0) % 251.0) as i64
}
fn evolve_key(k: f64, sop: i64, a: i64, b: i64, c: i64, pc1: i64) -> f64 {
    let mut nk = k * 33.0
        + sop as f64 * 131.0
        + a as f64 * 3.0
        + b as f64
        + c as f64
        + pc1 as f64 * 17.0;
    if nk > KEY_WRAP || nk < -KEY_WRAP {
        nk = ((nk % KEY_MOD as f64) + KEY_MOD as f64) % KEY_MOD as f64;
    }
    nk
}
fn chain_start_key(dseed: u32, pc1: i64) -> f64 {
    (((dseed % KEY_MOD as u32) as i64 * 40503 + pc1 * 251 + 17) % KEY_MOD) as f64
}

pub fn dialect_perm(dseed: u32) -> Vec<i64> {
    let mut perm: Vec<i64> = (0..REG_OPCODE_COUNT as i64).collect();
    let mut state = dseed ^ 0x9e3779b9;
    if state == 0 {
        state = 0x1234567;
    }
    let mut i = REG_OPCODE_COUNT as i64 - 1;
    while i >= 1 {
        state = xorshift32(state);
        let j = (state % (i as u32 + 1)) as usize;
        perm.swap(i as usize, j);
        i -= 1;
    }
    perm
}

struct KeyFlow {
    k: Vec<f64>,
    has_k: Vec<bool>,

    checkpoints: Vec<(i64, i64)>,
}

fn analyze_key_flow_ins(
    instructions: &[Ins],
    perm: &[i64],
    dseed: u32,
) -> Option<KeyFlow> {
    let n = instructions.len();
    let mut k = vec![0.0f64; n];
    let mut has_k = vec![false; n];
    let mut targets: Vec<usize> = vec![0];
    let mut is_target = vec![false; n];
    if n > 0 {
        is_target[0] = true;
    }
    let mut consumed = vec![false; n];
    let mut i = 0usize;
    while i < n {
        let ins = instructions[i];
        let mut len = 1usize;
        while i + len < n && instructions[i + len].op == op::EXTRAARG {
            consumed[i + len] = true;
            len += 1;
        }
        if !has_k[i] {
            k[i] = chain_start_key(dseed, i as i64 + 1);
            has_k[i] = true;
        }
        let sop = if ins.op >= 0 && (ins.op as usize) < perm.len() {
            perm[ins.op as usize]
        } else {
            0
        };
        let evolved = evolve_key(k[i], sop, ins.a, ins.b, ins.c, i as i64 + 1);
        let mut fall: Option<i64> = Some((i + len) as i64);
        let mut jump: Option<i64> = None;
        match ins.op {
            op::JMP | op::FUSED_MOVE_JMP | op::FUSED_TEST_JMP => {
                jump = Some(i as i64 + 1 + ins.c);
                if ins.op != op::FUSED_TEST_JMP {
                    fall = None;
                }
            }
            op::FORPREP => {
                jump = Some(i as i64 + 1 + ins.c);
                fall = None;
            }
            op::FORLOOP | op::TFORLOOP => {
                jump = Some(i as i64 + 1 + ins.c);
            }
            op::EQ | op::LT | op::LE | op::TEST | op::TESTSET => {
                jump = Some(i as i64 + 2);
            }
            op::LOADBOOL => {
                if ins.c != 0 {
                    jump = Some(i as i64 + 2);
                }
            }
            op::RETURN | op::TAILCALL => {
                fall = None;
            }
            op::FUSED_EQ_JMP | op::FUSED_LT_JMP | op::FUSED_LE_JMP
            | op::FUSED_TESTSET_JMP | op::FUSED_BINOP_FORLOOP => {
                jump = instructions.get(i + 1).map(|e| i as i64 + 2 + e.c);
            }
            op::FUSED_BINOP_JMP | op::FUSED_SETTABLE_JMP | op::FUSED_CALL_JMP => {
                jump = instructions.get(i + 1).map(|e| i as i64 + 2 + e.c);
                fall = None;
            }
            op::FUSED_MUL_EQ_JMP => {
                jump = instructions.get(i + 2).map(|e| i as i64 + 3 + e.c);
            }
            _ => {}
        }
        if let Some(jump) = jump {
            if jump < 0
                || jump as usize >= n
                || consumed[jump as usize]
                || instructions[jump as usize].op == op::EXTRAARG
            {
                return None;
            }
            let jump = jump as usize;
            if !is_target[jump] {
                is_target[jump] = true;
                targets.push(jump);
            }
        }
        if let Some(fall) = fall {
            if fall >= 0 && (fall as usize) < n && !has_k[fall as usize] {
                k[fall as usize] = evolved;
                has_k[fall as usize] = true;
            }
        }
        i += len;
    }
    let mut checkpoints: Vec<(i64, i64)> = Vec::new();
    for t in targets {
        if t >= n {
            continue;
        }
        if !has_k[t] {
            k[t] = chain_start_key(dseed, t as i64 + 1);
            has_k[t] = true;
        }
        let v = ((k[t] % KEY_MOD as f64) + KEY_MOD as f64) % KEY_MOD as f64;
        checkpoints.push((t as i64 + 1, v as i64));
    }
    Some(KeyFlow { k, has_k, checkpoints })
}

pub fn analyze_key_flow(instructions: &Value, perm: &Value, dseed: u32) -> Value {
    let ins: Vec<Ins> = instructions
        .as_array()
        .map(|a| {
            a.iter()
                .map(|x| {
                    Ins::new(
                        get(x, "op").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64,
                        get(x, "A").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64,
                        get(x, "B").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64,
                        get(x, "C").and_then(|v| v.as_f64()).unwrap_or(0.0) as i64,
                    )
                })
                .collect()
        })
        .unwrap_or_default();
    let perm_v: Vec<i64> = perm
        .as_array()
        .map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0) as i64).collect())
        .unwrap_or_default();
    match analyze_key_flow_ins(&ins, &perm_v, dseed) {
        None => Value::Null,
        Some(kf) => {
            let mut m = Map::new();
            m.insert(
                "K".into(),
                Value::Array(
                    kf.k.iter()
                        .map(|v| {
                            if v.fract() == 0.0 && v.abs() < 9007199254740992.0 {
                                Value::from(*v as i64)
                            } else {
                                serde_json::Number::from_f64(*v)
                                    .map(Value::Number)
                                    .unwrap_or(Value::from(0))
                            }
                        })
                        .collect(),
                ),
            );
            m.insert(
                "hasK".into(),
                Value::Array(kf.has_k.iter().map(|v| Value::from(if *v { 1 } else { 0 })).collect()),
            );
            m.insert(
                "checkpoints".into(),
                Value::Array(
                    kf.checkpoints
                        .iter()
                        .map(|(pc, key)| {
                            Value::Array(vec![Value::from(*pc), Value::from(*key)])
                        })
                        .collect(),
                ),
            );
            Value::Object(m)
        }
    }
}

pub const CONST_MULTS: [i64; 6] = [37, 73, 111, 149, 197, 233];

fn const_hash(seed: u32, proto_id: usize, const_idx: usize, chunk_idx: usize) -> i64 {
    ((seed % 1000003) as i64
        + (proto_id as i64 + 1) * 40503
        + (const_idx as i64 + 1) * 251
        + chunk_idx as i64 * 101)
        % 1000003
}

fn encode_const_chunk(
    plain: &[u8],
    seed: u32,
    proto_id: usize,
    const_idx: usize,
    chunk_idx: usize,
    variant: i64,
) -> Vec<u8> {
    let h = const_hash(seed, proto_id, const_idx, chunk_idx);
    let p = h % 251;
    let q = (h * 7) % 251;
    let r = (h * 13) % 251;
    let mut out = vec![0u8; plain.len()];
    let mut state = seed
        ^ (proto_id as u32 + 1).wrapping_mul(0x9e3779b1)
        ^ (const_idx as u32 + 1).wrapping_mul(0x85ebca6b)
        ^ (chunk_idx as u32 + 1).wrapping_mul(0x27d4eb2f);
    if state == 0 {
        state = 0x1234567;
    }
    let mut poly = r % 256;
    let mut poly_step = (p + q) % 256;
    for i in 0..plain.len() {
        if i > 0 {
            poly = (poly + poly_step) % 256;
            poly_step = (poly_step + 2 * p) % 256;
        }
        if variant == 0 {
            out[i] = ((plain[i] as i64 * CONST_MULTS[(h % 6) as usize] + poly) % 256) as u8;
        } else {
            state = xorshift32(state);
            let kb = (state & 0xff) as i64;
            if variant == 1 {
                out[i] = ((plain[i] as i64 + kb + poly) % 256) as u8;
            } else {
                let rot = 1 + (h % 7);
                let x = plain[i] as i64 ^ kb;
                out[i] = (((x << rot) | (x >> (8 - rot))) & 0xff) as u8;
            }
        }
    }
    out
}

fn chunk_permutation(
    n_chunks: usize,
    seed: u32,
    proto_id: usize,
    const_idx: usize,
) -> Vec<usize> {
    let mut perm: Vec<usize> = (0..n_chunks).collect();
    let mut state = seed
        ^ (proto_id as u32 + 1).wrapping_mul(0x9e3779b1)
        ^ (const_idx as u32 + 1).wrapping_mul(0x85ebca6b)
        ^ 0x51ab3;
    if state == 0 {
        state = 0x1234567;
    }
    let mut i = n_chunks as i64 - 1;
    while i >= 1 {
        state = xorshift32(state);
        let j = (state % (i as u32 + 1)) as usize;
        perm.swap(i as usize, j);
        i -= 1;
    }
    perm
}

const FAKE_SUFFIX: [&str; 14] = [
    "Cache", "Handler", "Manager", "Temp", "Alt", "New", "Old", "2", "_v2",
    "List", "Table", "State", "Config", "Data",
];

fn rand_int(mr: &mut MathRandom, n: usize) -> usize {
    (mr.next_f64() * n as f64) as usize
}
fn rand32(mr: &mut MathRandom) -> u32 {
    (mr.next_f64() * 4294967296.0) as u64 as u32
}

fn char_class(c: char) -> Option<&'static [u8]> {
    if c.is_ascii_lowercase() {
        Some(b"abcdefghijklmnopqrstuvwxyz")
    } else if c.is_ascii_uppercase() {
        Some(b"ABCDEFGHIJKLMNOPQRSTUVWXYZ")
    } else if c.is_ascii_digit() {
        Some(b"0123456789")
    } else {
        None
    }
}

fn styled_suffix(base: &str, suffix: &str) -> String {
    let has_lower = base.chars().any(|c| c.is_ascii_lowercase());
    let has_upper = base.chars().any(|c| c.is_ascii_uppercase());
    if has_upper && !has_lower {
        if base.contains('_') && !suffix.starts_with('_') {
            format!("_{}", suffix.to_uppercase())
        } else {
            suffix.to_uppercase()
        }
    } else if !has_upper && base.contains('_') {
        if suffix.starts_with('_') {
            suffix.to_lowercase()
        } else {
            format!("_{}", suffix.to_lowercase())
        }
    } else if !has_upper {
        suffix.to_lowercase()
    } else {
        suffix.to_string()
    }
}

fn fake_string(pool: &[String], mr: &mut MathRandom) -> String {
    let roll = mr.next_f64();
    let s = if !pool.is_empty() && roll < 0.8 {

        let base = pool[rand_int(mr, pool.len())].clone();
        let mode_roll = mr.next_f64();
        if mode_roll < 0.55 {

            let mut chars: Vec<char> = base.chars().collect();
            let positions: Vec<usize> = chars
                .iter()
                .enumerate()
                .filter(|(_, c)| char_class(**c).is_some())
                .map(|(i, _)| i)
                .collect();
            if positions.is_empty() {
                let suffix = FAKE_SUFFIX[rand_int(mr, FAKE_SUFFIX.len())];
                format!("{}{}", base, styled_suffix(&base, suffix))
            } else {
                let n_mut = 1 + rand_int(mr, positions.len().min(3));
                for _ in 0..n_mut {
                    let pos = positions[rand_int(mr, positions.len())];
                    let class = char_class(chars[pos]).unwrap();
                    chars[pos] = class[rand_int(mr, class.len())] as char;
                }
                chars.into_iter().collect()
            }
        } else if mode_roll < 0.75 {

            let suffix = FAKE_SUFFIX[rand_int(mr, FAKE_SUFFIX.len())];
            format!("{}{}", base, styled_suffix(&base, suffix))
        } else {
            let chars: Vec<char> = base.chars().collect();
            let suffix = FAKE_SUFFIX[rand_int(mr, FAKE_SUFFIX.len())];
            if chars.len() > 3 {
                let head: String = suffix.chars().take(2).collect();
                format!(
                    "{}{}",
                    chars[..chars.len() - 1].iter().collect::<String>(),
                    styled_suffix(&base, &head)
                )
            } else {
                format!("{}{}", base, styled_suffix(&base, suffix))
            }
        }
    } else {

        let syll = [
            "ka", "ze", "mi", "to", "ra", "su", "no", "ha", "yu", "ki", "mo",
            "ta", "ri", "se", "na", "ko", "hi", "ma", "yo", "shi",
        ];
        let target = 3 + rand_int(mr, 10);
        let mut s = String::new();
        while s.len() < target {
            s.push_str(syll[rand_int(mr, syll.len())]);
        }
        s.truncate(target);
        s
    };

    if s.chars().count() > 80 {
        s.chars().take(80).collect()
    } else {
        s
    }
}

fn fake_number(pool: &[f64], mr: &mut MathRandom) -> f64 {
    if !pool.is_empty() && mr.next_f64() < 0.5 {
        let v = pool[rand_int(mr, pool.len())];
        if v != 0.0 && v.is_finite() {

            let factor = 0.5 + mr.next_f64() * 1.5;
            let mut out = v * factor;
            if !out.is_finite() {
                out = v * 0.5;
            }
            if v.fract() == 0.0 {

                out = out.round();
                if out == v {
                    out = if v > 0.0 { v + 1.0 } else { v - 1.0 };
                }
                if out == 0.0 {
                    out = if v > 0.0 { 1.0 } else { -1.0 };
                }
            }
            return out;
        }
    }

    let roll = mr.next_f64();
    let mag = if roll < 0.3 {
        rand_int(mr, 10000) as f64
    } else if roll < 0.5 {
        if mr.next_f64() < 0.5 {
            rand_int(mr, 200) as f64 / 2.0
        } else {
            rand_int(mr, 100000) as f64 / 100.0
        }
    } else if roll < 0.7 {
        rand_int(mr, 2_000_000_000) as f64
    } else if roll < 0.85 {
        10f64.powi(3 + rand_int(mr, 7) as i32) * (1.0 + mr.next_f64() * 9.0)
    } else {
        mr.next_f64() * 10.0
    };
    if mr.next_f64() < 0.35 {
        -mag
    } else {
        mag
    }
}

fn fake_const_value(pool_s: &[String], pool_n: &[f64], mr: &mut MathRandom) -> Value {
    if mr.next_f64() < 0.6 {
        Value::String(fake_string(pool_s, mr))
    } else {
        let v = fake_number(pool_n, mr);
        serde_json::Number::from_f64(v)
            .map(Value::Number)
            .unwrap_or(Value::from(0))
    }
}

fn make_fake_proto(
    pool_s: &[String],
    pool_n: &[f64],
    earlier_fakes: &[usize],
    mr: &mut MathRandom,
    id: usize,
) -> Proto {

    let mut k: Vec<Value> = Vec::new();
    let n_k = 2 + rand_int(mr, 19);
    for _ in 0..n_k {
        k.push(fake_const_value(pool_s, pool_n, mr));
    }

    if !k.iter().any(|v| v.is_string()) {
        let idx = rand_int(mr, k.len());
        k[idx] = Value::String(fake_string(pool_s, mr));
    }
    let string_idx: Vec<usize> = k
        .iter()
        .enumerate()
        .filter(|(_, v)| v.is_string())
        .map(|(i, _)| i)
        .collect();
    let max_regs = 4 + rand_int(mr, 37) as i64;
    let reg = |mr: &mut MathRandom| rand_int(mr, max_regs as usize) as i64;

    let base_for = |mr: &mut MathRandom, span: i64| -> i64 {
        let hi = max_regs - span;
        if hi <= 0 {
            0
        } else {
            rand_int(mr, (hi + 1) as usize) as i64
        }
    };
    let rk = |mr: &mut MathRandom, k_len: usize| -> i64 {
        if mr.next_f64() < 0.5 {
            rand_int(mr, max_regs as usize) as i64
        } else {
            RK_OFFSET + rand_int(mr, k_len) as i64
        }
    };
    let mut ins: Vec<Ins> = Vec::new();

    let target = 6 + rand_int(mr, 75);
    let mut children: Vec<usize> = Vec::new();
    while ins.len() + 1 < target {
        let roll = mr.next_f64();
        if roll < 0.14 {
            ins.push(Ins::new(op::LOADK, reg(mr), rand_int(mr, k.len()) as i64, 0));
        } else if roll < 0.22 {
            ins.push(Ins::new(
                op::GETGLOBAL,
                reg(mr),
                string_idx[rand_int(mr, string_idx.len())] as i64,
                0,
            ));
        } else if roll < 0.34 {
            let opcode = [op::ADD, op::MUL, op::SUB][rand_int(mr, 3)];
            let a = reg(mr);
            let b = reg(mr);
            let c = rk(mr, k.len());
            ins.push(Ins::new(opcode, a, b, c));
        } else if roll < 0.42 {
            let a = reg(mr);
            let b = reg(mr);
            let c = RK_OFFSET + string_idx[rand_int(mr, string_idx.len())] as i64;
            ins.push(Ins::new(op::GETTABLE, a, b, c));
        } else if roll < 0.48 {
            let a = reg(mr);
            let b = RK_OFFSET + string_idx[rand_int(mr, string_idx.len())] as i64;
            let c = reg(mr);
            ins.push(Ins::new(op::SETTABLE, a, b, c));
        } else if roll < 0.53 {
            ins.push(Ins::new(op::NEWTABLE, reg(mr), rand_int(mr, 8) as i64, 0));
        } else if roll < 0.59 {
            let a = reg(mr);
            let b = reg(mr);
            ins.push(Ins::new(op::MOVE, a, b, 0));
        } else if roll < 0.65 {

            let skip = 1 + rand_int(mr, 2) as i64;
            if ins.len() + 2 + skip as usize + 1 > target {
                ins.push(Ins::new(op::LOADK, reg(mr), rand_int(mr, k.len()) as i64, 0));
                continue;
            }
            if mr.next_f64() < 0.5 {
                ins.push(Ins::new(op::TEST, reg(mr), rand_int(mr, 2) as i64, 0));
            } else {
                let a = rand_int(mr, 2) as i64;
                let b = reg(mr);
                let c = rk(mr, k.len());
                ins.push(Ins::new(op::EQ, a, b, c));
            }
            ins.push(Ins::new(op::JMP, 0, 0, skip));
            for _ in 0..skip {
                ins.push(Ins::new(
                    op::LOADK,
                    reg(mr),
                    rand_int(mr, k.len()) as i64,
                    0,
                ));
            }
        } else if roll < 0.7 && !earlier_fakes.is_empty() {
            let child = earlier_fakes[rand_int(mr, earlier_fakes.len())];
            let child_idx = match children.iter().position(|c| *c == child) {
                Some(p) => p,
                None => {
                    children.push(child);
                    children.len() - 1
                }
            };
            ins.push(Ins::new(op::CLOSURE, reg(mr), child_idx as i64, 0));
        } else if roll < 0.76 {

            let b = 1 + rand_int(mr, 4) as i64;
            let a = base_for(mr, b);
            let c = rand_int(mr, 4) as i64;
            ins.push(Ins::new(op::CALL, a, b, c));
        } else if roll < 0.8 {

            let a = reg(mr);
            let b = string_idx[rand_int(mr, string_idx.len())] as i64;
            ins.push(Ins::new(op::SETGLOBAL, a, b, 0));
        } else if roll < 0.84 {

            let span = 2 + rand_int(mr, 3) as i64;
            let b = base_for(mr, span);
            let a = reg(mr);
            ins.push(Ins::new(op::CONCAT, a, b, b + span - 1));
        } else if roll < 0.88 {
            let opcode = [op::LEN, op::UNM, op::NOT][rand_int(mr, 3)];
            let a = reg(mr);
            let b = reg(mr);
            ins.push(Ins::new(opcode, a, b, 0));
        } else if roll < 0.92 {

            let count = 1 + rand_int(mr, 3) as i64;
            let a = base_for(mr, count);
            ins.push(Ins::new(op::LOADNIL, a, count, 0));
        } else if roll < 0.96 {

            let a = base_for(mr, 2);
            let c = RK_OFFSET + string_idx[rand_int(mr, string_idx.len())] as i64;
            ins.push(Ins::new(op::SELF, a, a + 1, c));
        } else {
            ins.push(Ins::new(
                op::LOADBOOL,
                reg(mr),
                rand_int(mr, 2) as i64,
                0,
            ));
        }
    }
    if mr.next_f64() < 0.7 {
        ins.push(Ins::new(op::RETURN, reg(mr), 2, 0));
    } else {
        ins.push(Ins::new(op::RETURN, 0, 1, 0));
    }
    let mut code: Vec<i64> = Vec::with_capacity(ins.len() * 4);
    for x in &ins {
        code.extend_from_slice(&[x.op, x.a, x.b, x.c]);
    }

    let n_params = (rand_int(mr, 7) as i64).min(max_regs);
    let is_vararg = mr.next_f64() < 0.3;
    Proto {
        id,
        k,
        code,
        n_instructions: ins.len(),
        max_regs,
        n_params,
        is_vararg,
        uses_vararg: false,
        child_ids: children,
        upvalues: Vec::new(),
    }
}

struct SerializeOpts {
    seed: u32,
    opcode_perm: Vec<i64>,
    stream_cipher: bool,
    string_encoding: bool,
    opcode_fusion: bool,
    at_marker: Option<Vec<Value>>,
    legacy_format: bool,
    poly5_off: Value,
    fmt3: bool,
}

struct Fmt3Record {
    id: usize,
    n_params: i64,
    vflags: u8,
    max_regs: i64,
    region_mode: i64,
    split_index: i64,
    n_k: usize,
    cipher_mod: i64,
    min_b: i64,
    min_c: i64,
    n_ins: usize,
    child_ids: Vec<usize>,
    up_flat: Vec<i64>,
    hash: u32,
    enc_hash: i64,
    dseed: u32,
    chk: Vec<(i64, i64)>,
    const_bytes: Vec<u8>,
    op_bytes: Vec<u8>,
    a_bytes: Vec<u8>,
    b_bytes: Vec<u8>,
    c_bytes: Vec<u8>,
}

struct SerializeOut {
    bytes: Vec<u8>,
    records: Vec<Fmt3Record>,
    at_mix: bool,
    op_freq: Vec<i64>,
    expected_chash: u32,
    stats: Value,
}

fn shuffle_blocks(instructions: Vec<Ins>, dseed: u32, proto_id: usize) -> Vec<Ins> {
    let n = instructions.len();
    if n < 12 {
        return instructions;
    }
    let mut unit_start: Vec<usize> = Vec::new();
    let mut unit_of: Vec<i64> = vec![-1; n];
    for i in 0..n {
        if instructions[i].op != op::EXTRAARG {
            unit_of[i] = unit_start.len() as i64;
            unit_start.push(i);
        }
    }
    let n_units = unit_start.len();
    if n_units < 8 {
        return instructions;
    }
    let unit_end = |u: usize| -> usize {
        if u + 1 < n_units { unit_start[u + 1] } else { n }
    };
    let mut jump_target: Vec<i64> = vec![-1; n_units];
    let mut jump_carrier: Vec<i64> = vec![-1; n_units];
    for u in 0..n_units {
        let i = unit_start[u];
        let ins = instructions[i];
        let carrier: i64 = match ins.op {
            op::JMP | op::FORPREP | op::FORLOOP | op::TFORLOOP
            | op::FUSED_TEST_JMP | op::FUSED_MOVE_JMP => i as i64,
            op::FUSED_EQ_JMP | op::FUSED_LT_JMP | op::FUSED_LE_JMP
            | op::FUSED_TESTSET_JMP | op::FUSED_BINOP_FORLOOP
            | op::FUSED_BINOP_JMP | op::FUSED_SETTABLE_JMP
            | op::FUSED_CALL_JMP => i as i64 + 1,
            op::FUSED_MUL_EQ_JMP => i as i64 + 2,
            _ => -1,
        };
        if carrier >= 0 {
            if carrier as usize >= unit_end(u) {
                return instructions;
            }
            let target = carrier + 1 + instructions[carrier as usize].c;
            if target < 0 || target as usize >= n || unit_of[target as usize] < 0 {
                return instructions;
            }
            jump_target[u] = target;
            jump_carrier[u] = carrier;
        }
    }
    let is_skip = |u: usize| -> bool {
        let ins = instructions[unit_start[u]];
        matches!(ins.op, op::EQ | op::LT | op::LE | op::TEST | op::TESTSET)
            || (ins.op == op::LOADBOOL && ins.c != 0)
    };
    let no_fall = |op_code: i64| -> bool {
        matches!(
            op_code,
            op::JMP | op::FORPREP | op::FUSED_MOVE_JMP | op::FUSED_BINOP_JMP
                | op::FUSED_SETTABLE_JMP | op::FUSED_CALL_JMP | op::RETURN
                | op::TAILCALL | op::FUSED_LOADK_RET | op::FUSED_MOVE_RET
                | op::FUSED_BINOP_RET
        )
    };
    let mut leader = vec![false; n_units];
    leader[0] = true;
    for u in 0..n_units {
        if jump_target[u] >= 0 {
            leader[unit_of[jump_target[u] as usize] as usize] = true;
        }
        let ins = instructions[unit_start[u]];
        if (no_fall(ins.op) || jump_target[u] >= 0) && u + 1 < n_units {
            leader[u + 1] = true;
        }
        if is_skip(u) && u + 2 < n_units {
            leader[u + 2] = true;
        }
    }
    for u in 0..n_units {
        if is_skip(u) && u + 1 < n_units && leader[u + 1] && unit_start[u + 1] != 0 {
            for v in 0..n_units {
                if jump_target[v] == unit_start[u + 1] as i64 {
                    return instructions;
                }
            }
            leader[u + 1] = false;
        }
    }
    let mut blocks: Vec<Vec<usize>> = Vec::new();
    for u in 0..n_units {
        if leader[u] || blocks.is_empty() {
            blocks.push(Vec::new());
        }
        blocks.last_mut().unwrap().push(u);
    }
    if blocks.len() < 3 {
        return instructions;
    }
    let mut block_of_unit = vec![0usize; n_units];
    for (bi, block) in blocks.iter().enumerate() {
        for &u in block {
            block_of_unit[u] = bi;
        }
    }
    let fall_block: Vec<Option<usize>> = blocks
        .iter()
        .map(|block| {
            let last = *block.last().unwrap();
            let ins = instructions[unit_start[last]];
            if no_fall(ins.op) {
                None
            } else if is_skip(last) {
                if last + 2 < n_units {
                    Some(block_of_unit[last + 2])
                } else {
                    None
                }
            } else if last + 1 < n_units {
                Some(block_of_unit[last + 1])
            } else {
                None
            }
        })
        .collect();
    let mut state: u32 =
        (dseed ^ ((proto_id as u32).wrapping_add(1)).wrapping_mul(0x85ebca6b) ^ 0xb10c5eed) | 0;
    if state == 0 {
        state = 0x1234567;
    }
    let mut order: Vec<usize> = (0..blocks.len()).collect();
    let mut i = order.len() - 1;
    while i > 1 {
        state = xorshift32(state);
        let j = 1 + (state as usize % i);
        order.swap(i, j);
        i -= 1;
    }
    if order.iter().enumerate().all(|(idx, &bi)| bi == idx) {
        return instructions;
    }
    let mut out: Vec<Ins> = Vec::with_capacity(n + blocks.len());
    let mut new_index_of: Vec<i64> = vec![-1; n];
    let mut pending: Vec<(usize, usize)> = Vec::new();
    for (position, &bi) in order.iter().enumerate() {
        for &u in &blocks[bi] {
            for i in unit_start[u]..unit_end(u) {
                new_index_of[i] = out.len() as i64;
                out.push(instructions[i]);
            }
            if jump_target[u] >= 0 {
                pending.push((
                    new_index_of[jump_carrier[u] as usize] as usize,
                    jump_target[u] as usize,
                ));
            }
        }
        let next_block = if position + 1 < order.len() {
            Some(order[position + 1])
        } else {
            None
        };
        if let Some(fall) = fall_block[bi] {
            if Some(fall) != next_block {
                pending.push((out.len(), unit_start[blocks[fall][0]]));
                out.push(Ins::new(op::JMP, 0, 0, 0));
            }
        }
    }
    for (carrier_out, target_orig) in pending {
        out[carrier_out].c = new_index_of[target_orig] - (carrier_out as i64 + 1);
    }
    out
}

fn serialize_chunk(
    root: &Value,
    opts: &SerializeOpts,
    mr: &mut MathRandom,
) -> SerializeOut {
    let legacy = opts.legacy_format;

    let off = &opts.poly5_off;
    let off_key = truthy(get(off, "key"));
    let off_dialect = truthy(get(off, "dialect"));
    let off_fake = truthy(get(off, "fake"));
    let off_consts = truthy(get(off, "consts"));
    let mut protos = collect_protos(root);
    let stats_real = protos.len() as i64;
    let mut stats_fake_protos = 0i64;
    let mut stats_fake_consts = 0i64;
    let mut stats_fake_ins = 0i64;
    let mut stats_checkpoints = 0i64;
    let mut stats_key_protos = 0i64;
    if !legacy && !off_fake {

        let fake_const_ratio = 0.10 + mr.next_f64() * 0.12;
        let fake_ins_ratio = 0.08 + mr.next_f64() * 0.12;
        let fake_proto_coeff = 0.15 + mr.next_f64() * 0.25;
        let mut total_ins = 0i64;
        let mut total_k = 0i64;
        let mut pool_s: Vec<String> = Vec::new();
        let mut pool_n: Vec<f64> = Vec::new();

        let mut seen_s = 0usize;
        let mut seen_n = 0usize;
        for proto in &protos {
            total_ins += proto.n_instructions as i64;
            total_k += proto.k.len() as i64;
            for v in &proto.k {
                if let Some(s) = v.as_str() {
                    let len = s.encode_utf16().count();
                    if (2..=80).contains(&len) {
                        seen_s += 1;
                        if pool_s.len() < 512 {
                            pool_s.push(s.to_string());
                        } else {
                            let j = rand_int(mr, seen_s);
                            if j < 512 {
                                pool_s[j] = s.to_string();
                            }
                        }
                    }
                } else if let Some(n) = v.as_f64() {
                    if n.is_finite() {
                        seen_n += 1;
                        if pool_n.len() < 512 {
                            pool_n.push(n);
                        } else {
                            let j = rand_int(mr, seen_n);
                            if j < 512 {
                                pool_n[j] = n;
                            }
                        }
                    }
                }
            }
        }
        let mut fake_const_budget =
            (24i64).max((total_k as f64 * fake_const_ratio).floor() as i64);

        let mut order: Vec<usize> = (0..protos.len()).collect();
        for i in (1..order.len()).rev() {
            let j = rand_int(mr, i + 1);
            order.swap(i, j);
        }
        for &pi in &order {
            if fake_const_budget <= 0 {
                break;
            }
            let proto = &mut protos[pi];
            if proto.k.len() < 3 {
                continue;
            }
            let n_fake = (16i64)
                .min((1i64).max((proto.k.len() as f64 * fake_const_ratio).floor() as i64))
                .min(fake_const_budget);
            for _ in 0..n_fake {
                let v = fake_const_value(&pool_s, &pool_n, mr);
                proto.k.push(v);
            }
            fake_const_budget -= n_fake;
            stats_fake_consts += n_fake;
        }
        let fake_ins_budget = (total_ins as f64 * fake_ins_ratio).floor() as i64;

        let mut n_fake_protos = (2000i64)
            .min((protos.len() as f64 * fake_proto_coeff).ceil() as i64)
            .min(fake_ins_budget / 44);
        if total_ins < 400 {
            n_fake_protos = n_fake_protos.max(2);
        }
        let mut earlier_fakes: Vec<usize> = Vec::new();
        for _ in 0..n_fake_protos {
            let id = protos.len();
            let fake = make_fake_proto(&pool_s, &pool_n, &earlier_fakes, mr, id);
            stats_fake_ins += fake.n_instructions as i64;
            stats_fake_consts += fake.k.len() as i64;
            protos.push(fake);
            earlier_fakes.push(id);
            stats_fake_protos += 1;
        }
    }

    let mut boundary_id: i64 = -1;
    let mut boundary_split: i64 = -1;
    if let Some(marker) = &opts.at_marker {
        if marker.len() == 3 {
            for proto in &protos {
                let idxs: Vec<Option<usize>> = marker
                    .iter()
                    .map(|k| proto.k.iter().position(|v| v == k))
                    .collect();
                if idxs.iter().all(|i| i.is_some()) {
                    boundary_id = proto.id as i64;
                    boundary_split =
                        idxs.iter().map(|i| i.unwrap() as i64).max().unwrap_or(-1);
                    break;
                }
            }
        }
    }
    let at_mix = boundary_id >= 0 && opts.string_encoding;
    let mut op_freq = vec![0i64; 256];

    let mut expected_chash: u64 = 0;
    let enc_hash_step = |h: i64, v: i64| -> i64 {
        let m = ((v % 1000003) + 1000003) % 1000003;
        (h * 31 + m + 7) % 2147483647
    };
    let ks = op_keystream(opts.seed);
    let fmt = if legacy {
        None
    } else {
        Some(derive_fmt_struct(opts.seed))
    };
    let mask = fmt.map(|f| VarintMask { ks: ks.clone(), odd: f.odd });
    let fmt3 = opts.fmt3 && !legacy;
    let mut records: Vec<Fmt3Record> = Vec::new();
    let mut out: Vec<u8> = Vec::with_capacity(1 << 20);
    if !fmt3 {
        varint(&mut out, protos.len() as f64, mask.as_ref());
    }
    let const_variant = ((opts.seed % 3) as i64 + 3) % 3;
    for pi in 0..protos.len() {
        let mut instructions =
            prepare_instructions_proto(&protos[pi], &protos, opts.opcode_fusion);
        let proto = &protos[pi];

        let dseed = if legacy { 0 } else { rand32(mr) };
        if !legacy && !off_dialect {
            instructions = shuffle_blocks(instructions, dseed, proto.id);
        }
        let perm: Vec<i64> = if legacy || off_dialect {
            opts.opcode_perm.clone()
        } else {
            dialect_perm(dseed)
        };
        let key_flow = if legacy || off_key {
            None
        } else {
            analyze_key_flow_ins(&instructions, &perm, dseed)
        };
        if let Some(kf) = &key_flow {
            stats_key_protos += 1;
            stats_checkpoints += kf.checkpoints.len() as i64;
        }

        let mut region_mode = 1i64;
        let mut split_index = 0i64;
        if at_mix {
            if proto.id == 0 && boundary_id > 0 {
                let child_ids = &proto.child_ids;
                let mut split: i64 = -1;
                let mut found_marker = false;
                for ins in &instructions {
                    if ins.op == op::CLOSURE
                        && ins.b >= 0
                        && (ins.b as usize) < child_ids.len()
                        && child_ids[ins.b as usize] as i64 == boundary_id
                    {
                        found_marker = true;
                        break;
                    }
                    if matches!(
                        ins.op,
                        op::LOADK | op::LOADKX | op::GETGLOBAL | op::SETGLOBAL
                            | op::FUSED_LOADK_RET | op::FUSED_LOADK_MOVE
                            | op::FUSED_LOADKK | op::FUSED_GGET | op::FUSED_GGET_CALL
                            | op::FUSED_GGET_TABLE_CALL | op::SETTABLE_KR
                            | op::SETTABLE_KK
                    ) && ins.b > split
                    {
                        split = ins.b;
                    }
                    if (ins.op == op::GETTABLE_K
                        || ins.op == op::SETTABLE_KK
                        || (ins.op >= op::ADD_K && ins.op <= op::LE_K))
                        && ins.c > split
                    {
                        split = ins.c;
                    }
                    if ins.op == op::EXTRAARG
                        && ins.a >= RK_OFFSET
                        && ins.a - RK_OFFSET > split
                    {
                        split = ins.a - RK_OFFSET;
                    }
                    for operand in [ins.b, ins.c] {
                        if operand >= RK_OFFSET && operand - RK_OFFSET > split {
                            split = operand - RK_OFFSET;
                        }
                    }
                }
                if found_marker {
                    region_mode = 2;
                    split_index = split + 1;
                } else {
                    region_mode = 0;
                }
            } else if (proto.id as i64) < boundary_id {
                region_mode = 0;
            } else if proto.id as i64 == boundary_id {
                region_mode = 2;
                split_index = boundary_split + 1;
            } else {
                region_mode = 1;
            }
        }
        let vflags = ((if proto.is_vararg { 1 } else { 0 })
            + (if proto.uses_vararg { 2 } else { 0 })
            + (if legacy || off_dialect { 0 } else { 4 })) as u8;
        if !fmt3 {
            varint(&mut out, proto.n_params as f64, mask.as_ref());
            out.push(vflags);
            varint(&mut out, proto.max_regs as f64, mask.as_ref());
            varint(&mut out, region_mode as f64, mask.as_ref());
            varint(&mut out, split_index as f64, mask.as_ref());

            varint(&mut out, proto.k.len() as f64, mask.as_ref());
        }

        let mut cw: Vec<u8> = Vec::new();
        {
            let cw: &mut Vec<u8> = if fmt3 { &mut cw } else { &mut out };
        for (const_idx, value) in proto.k.iter().enumerate() {
            match value {
                Value::Null => cw.push(0),
                Value::Bool(false) => cw.push(1),
                Value::Bool(true) => cw.push(2),
                Value::Number(num) => {
                    let value = num.as_f64().unwrap_or(0.0);
                    if !legacy
                        && !off_consts
                        && value.fract() == 0.0
                        && value.is_finite()
                        && !(value == 0.0 && value.is_sign_negative())
                        && value.abs() < 1125899906842624.0
                    {

                        cw.push(5);
                        let bits = (12i64).max(
                            (50i64).min(
                                (value.abs() + 1.0).log2().floor() as i64
                                    + 2
                                    + rand_int(mr, 9) as i64,
                            ),
                        );
                        let mut q = 2f64.powi(bits as i32 - 1)
                            + (mr.next_f64() * 2f64.powi(bits as i32 - 1)).floor();
                        if mr.next_f64() < 0.5 {
                            q = -q;
                        }
                        varint(cw, zigzag(value + q), mask.as_ref());
                        varint(cw, zigzag(q), mask.as_ref());
                    } else if !legacy && !off_consts {

                        cw.push(6);
                        let enc = encode_const_chunk(
                            &value.to_le_bytes(),
                            opts.seed,
                            proto.id,
                            const_idx,
                            0,
                            const_variant,
                        );
                        varint(cw, enc.len() as f64, mask.as_ref());
                        cw.extend_from_slice(&enc);
                    } else {
                        cw.push(3);
                        cw.extend_from_slice(&value.to_le_bytes());
                    }
                }
                Value::String(s) => {
                    let bytes = s.as_bytes();
                    if !legacy && !off_consts && opts.string_encoding && bytes.len() > 64 {

                        cw.push(8);
                        varint(cw, bytes.len() as f64, mask.as_ref());
                        let n_chunks = (bytes.len() + 63) / 64;
                        let perm_chunks =
                            chunk_permutation(n_chunks, opts.seed, proto.id, const_idx);
                        for orig_idx in perm_chunks {
                            let start = orig_idx * 64;
                            let end = bytes.len().min(start + 64);
                            let enc = encode_const_chunk(
                                &bytes[start..end],
                                opts.seed,
                                proto.id,
                                const_idx,
                                orig_idx,
                                const_variant,
                            );
                            cw.extend_from_slice(&enc);
                        }
                    } else if !legacy && !off_consts && opts.string_encoding {

                        cw.push(7);
                        varint(cw, bytes.len() as f64, mask.as_ref());
                        let enc = encode_const_chunk(
                            bytes,
                            opts.seed,
                            proto.id,
                            const_idx,
                            0,
                            const_variant,
                        );
                        cw.extend_from_slice(&enc);
                    } else {
                        cw.push(4);
                        let mut b = bytes.to_vec();
                        if opts.string_encoding {
                            let mut state = opts.seed
                                ^ (proto.id as u32 + 1).wrapping_mul(0x9e3779b1)
                                ^ (const_idx as u32 + 1).wrapping_mul(0x85ebca6b);
                            if state == 0 {
                                state = 0x1234567;
                            }
                            for byte in b.iter_mut() {
                                state = xorshift32(state);
                                *byte ^= (state & 0xff) as u8;
                            }
                        }
                        varint(cw, b.len() as f64, mask.as_ref());
                        cw.extend_from_slice(&b);
                    }
                }
                _ => cw.push(0),
            }
        }
        }

        let mut min_b = 0i64;
        let mut min_c = 0i64;
        for ins in &instructions {
            if ins.b < min_b {
                min_b = ins.b;
            }
            if ins.c < min_c {
                min_c = ins.c;
            }
        }
        let mut cipher_mod = 0i64;
        if opts.stream_cipher {
            let mut max_z = 0i64;
            for ins in &instructions {
                max_z = max_z.max(ins.b - min_b).max(ins.c - min_c);
            }
            if max_z < 16777216 {
                cipher_mod = 1024;
                while cipher_mod <= max_z {
                    cipher_mod *= 2;
                }
            }
        }
        if !fmt3 {
            varint(&mut out, cipher_mod as f64, mask.as_ref());
            varint(&mut out, zigzag(min_b as f64), mask.as_ref());
            varint(&mut out, zigzag(min_c as f64), mask.as_ref());
            varint(&mut out, instructions.len() as f64, mask.as_ref());
        }

        let mut op_w: Vec<u8> = Vec::new();
        let mut a_w: Vec<u8> = Vec::new();
        let mut b_w: Vec<u8> = Vec::new();
        let mut c_w: Vec<u8> = Vec::new();
        let ko = (proto.id as i64 * 131 + (opts.seed % 1024) as i64) % 1024;

        let mut enc_hash = 2166136261i64 % 2147483647;
        enc_hash = enc_hash_step(enc_hash, proto.n_params);
        enc_hash = enc_hash_step(enc_hash, proto.max_regs);
        enc_hash = enc_hash_step(enc_hash, min_b);
        enc_hash = enc_hash_step(enc_hash, min_c);
        enc_hash = enc_hash_step(enc_hash, instructions.len() as i64);
        enc_hash = enc_hash_step(enc_hash, proto.k.len() as i64);
        let seed_mod_1024 = (opts.seed % 1024) as i64;
        let seed_cipher = if cipher_mod > 0 {
            (opts.seed as i64) % cipher_mod
        } else {
            0
        };
        let kb_mul = if cipher_mod > 0 { 2654435761i64 % cipher_mod } else { 0 };
        let kc_mul = if cipher_mod > 0 { 2246822519i64 % cipher_mod } else { 0 };
        for (pc, ins) in instructions.iter().enumerate() {
            if ins.op >= 0 && (ins.op as usize) < op_freq.len() {
                op_freq[ins.op as usize] += 1;
            }
            let shuffled_op = if ins.op >= 0 && (ins.op as usize) < perm.len() {
                perm[ins.op as usize]
            } else {
                0
            };
            let mut a = ins.a;
            let mut b = ins.b - min_b;
            let mut c = ins.c - min_c;
            if opts.stream_cipher {

                let plain_a = a;
                let plain_b = b;
                a += (seed_mod_1024 + (pc as i64 + 1) * 40503) % 1024;
                if cipher_mod > 0 {
                    let pc_mod = (pc as i64 + 1) % cipher_mod;
                    let kb = (seed_cipher + pc_mod * kb_mul) % cipher_mod;
                    let kc = (seed_cipher * 31 + pc_mod * kc_mul) % cipher_mod;
                    b = (b + kb + plain_a + shuffled_op) % cipher_mod;
                    c = (c + kc + plain_b) % cipher_mod;
                } else {
                    b = b + plain_a + shuffled_op;
                    c = c + plain_b;
                }
            }
            let k_term = match &key_flow {
                Some(kf) if kf.has_k[pc] => key_term(kf.k[pc]),
                _ => 0,
            };
            let op_byte = ((shuffled_op
                + ks[(pc as i64 + 1 + ko) as usize % 1024] as i64
                + (a % 251)
                + k_term)
                % 256) as u8;
            if fmt3 {
                op_w.push(op_byte);
                varint(&mut a_w, a as f64, mask.as_ref());
                varint(&mut b_w, b as f64, mask.as_ref());
                varint(&mut c_w, c as f64, mask.as_ref());
            } else {
                out.push(op_byte);
                varint(&mut out, a as f64, mask.as_ref());
                varint(&mut out, b as f64, mask.as_ref());
                varint(&mut out, c as f64, mask.as_ref());
            }
            let stored_b = if opts.stream_cipher && cipher_mod > 0 {
                b - seed_cipher
            } else {
                b
            };
            let stored_c = if opts.stream_cipher && cipher_mod > 0 {
                c - ((seed_cipher * 31) % cipher_mod)
            } else {
                c
            };
            enc_hash = enc_hash_step(enc_hash, op_byte as i64);
            enc_hash = enc_hash_step(enc_hash, a);
            enc_hash = enc_hash_step(enc_hash, stored_b);
            enc_hash = enc_hash_step(enc_hash, stored_c);
        }

        let up_flat: Vec<i64> = proto
            .upvalues
            .iter()
            .map(|(kind, index)| if *kind == 0 { *index } else { -(*index + 1) })
            .collect();
        if !fmt3 {
            varint(&mut out, proto.child_ids.len() as f64, mask.as_ref());
            for id in &proto.child_ids {
                varint(&mut out, *id as f64, mask.as_ref());
            }
            varint(&mut out, up_flat.len() as f64, mask.as_ref());
            for v in &up_flat {
                varint(&mut out, zigzag(*v as f64), mask.as_ref());
            }
        }

        let mut hash: u32 = 2166136261;
        for ins in &instructions {
            hash = (hash ^ (ins.op as i32 + 1) as u32).wrapping_mul(16777619);
            hash = (hash ^ (ins.a as i32 + 7) as u32).wrapping_mul(16777619);
            hash = (hash ^ (ins.b as i32 + 13) as u32).wrapping_mul(16777619);
            hash = (hash ^ (ins.c as i32 + 29) as u32).wrapping_mul(16777619);
        }
        let hash_mod = hash % 2147483647;
        enc_hash = enc_hash_step(enc_hash, hash_mod as i64);

        let mut chk: Vec<(i64, i64)> = if !legacy && !off_dialect {
            key_flow
                .as_ref()
                .map(|kf| kf.checkpoints.clone())
                .unwrap_or_default()
        } else {
            Vec::new()
        };
        chk.sort_by_key(|e| e.0);
        if !fmt3 {
            varint(&mut out, hash_mod as f64, mask.as_ref());
            varint(&mut out, enc_hash as f64, mask.as_ref());
            if !legacy && !off_dialect {

                varint(&mut out, dseed as f64, mask.as_ref());
                varint(&mut out, chk.len() as f64, mask.as_ref());
                let mut prev_pc = 0i64;
                for (chk_pc, chk_key) in &chk {
                    varint(&mut out, (chk_pc - prev_pc) as f64, mask.as_ref());
                    varint(&mut out, *chk_key as f64, mask.as_ref());
                    prev_pc = *chk_pc;
                }
            }
        } else {
            records.push(Fmt3Record {
                id: proto.id,
                n_params: proto.n_params,
                vflags,
                max_regs: proto.max_regs,
                region_mode,
                split_index,
                n_k: proto.k.len(),
                cipher_mod,
                min_b,
                min_c,
                n_ins: instructions.len(),
                child_ids: proto.child_ids.clone(),
                up_flat,
                hash: hash_mod,
                enc_hash,
                dseed,
                chk,
                const_bytes: cw,
                op_bytes: op_w,
                a_bytes: a_w,
                b_bytes: b_w,
                c_bytes: c_w,
            });
        }
        expected_chash = (expected_chash * 31
            + (hash % 2147483647) as u64
            + instructions.len() as u64 * 4)
            % 4294967296;
    }
    let mut stats = Map::new();
    stats.insert("realProtos".into(), Value::from(stats_real));
    stats.insert("fakeProtos".into(), Value::from(stats_fake_protos));
    stats.insert("fakeConsts".into(), Value::from(stats_fake_consts));
    stats.insert("fakeIns".into(), Value::from(stats_fake_ins));
    stats.insert("checkpoints".into(), Value::from(stats_checkpoints));
    stats.insert("keyProtos".into(), Value::from(stats_key_protos));
    SerializeOut {
        bytes: out,
        records,
        at_mix,
        op_freq,
        expected_chash: expected_chash as u32,
        stats: Value::Object(stats),
    }
}

fn assemble_fmt3(
    records: &[Fmt3Record],
    seed: u32,
    fmt: &Fmt,
    key: &[u8],
    nonce: &[u8],
) -> (u32, usize, String) {
    let ks = op_keystream(seed);
    let mask = VarintMask { ks, odd: fmt.odd };
    let seg_plains: Vec<Vec<u8>> = records
        .iter()
        .map(|rec| {
            let const_comp = sklz_compress(&rec.const_bytes, Some(fmt));
            let plains: [&[u8]; 5] = [
                &const_comp,
                &rec.op_bytes,
                &rec.a_bytes,
                &rec.b_bytes,
                &rec.c_bytes,
            ];
            let coded: Vec<Vec<u8>> = plains
                .iter()
                .enumerate()
                .map(|(si, pl)| range_encode(pl, seed, rec.id, si))
                .collect();
            let mut head: Vec<u8> = Vec::with_capacity(64);
            for si in 0..5 {
                varint(&mut head, coded[si].len() as f64, Some(&mask));
                varint(&mut head, plains[si].len() as f64, Some(&mask));
            }
            varint(&mut head, rec.const_bytes.len() as f64, Some(&mask));
            let order = stream_order(seed, rec.id);
            let block_size = 1024 + (seed % 4) as usize * 1024;
            let total = head.len() + coded.iter().map(|c| c.len()).sum::<usize>();
            let mut seg: Vec<u8> = Vec::with_capacity(total);
            seg.extend_from_slice(&head);
            let mut offs = [0usize; 5];
            let mut remaining: usize = coded.iter().map(|c| c.len()).sum();
            while remaining > 0 {
                for &si in &order {
                    let take = block_size.min(coded[si].len() - offs[si]);
                    if take > 0 {
                        seg.extend_from_slice(&coded[si][offs[si]..offs[si] + take]);
                        offs[si] += take;
                        remaining -= take;
                    }
                }
            }
            seg
        })
        .collect();

    let mut storage: Vec<usize> = (0..records.len()).collect();
    let mut st = seed ^ 0x51ab3c9d;
    if st == 0 {
        st = 0x1234567;
    }
    let mut i = storage.len() as i64 - 1;
    while i > 0 {
        st = xorshift32(st);
        let j = (st % (i as u32 + 1)) as usize;
        storage.swap(i as usize, j);
        i -= 1;
    }
    let mut seg_idx_of = vec![0usize; records.len()];
    for (pos, &rec_idx) in storage.iter().enumerate() {
        seg_idx_of[rec_idx] = pos + 1;
    }

    let mut seg_offs = vec![0usize; records.len()];
    {
        let mut off = 0usize;
        for &rec_idx in &storage {
            seg_offs[rec_idx] = off;
            off += seg_plains[rec_idx].len();
        }
    }
    let index_plain = {
        let mut w: Vec<u8> = Vec::with_capacity(4096);
        varint(&mut w, records.len() as f64, Some(&mask));
        for (ri, rec) in records.iter().enumerate() {
            varint(&mut w, rec.n_params as f64, Some(&mask));
            w.push(rec.vflags);
            varint(&mut w, rec.max_regs as f64, Some(&mask));
            varint(&mut w, rec.region_mode as f64, Some(&mask));
            varint(&mut w, rec.split_index as f64, Some(&mask));
            varint(&mut w, rec.n_k as f64, Some(&mask));
            varint(&mut w, rec.cipher_mod as f64, Some(&mask));
            varint(&mut w, zigzag(rec.min_b as f64), Some(&mask));
            varint(&mut w, zigzag(rec.min_c as f64), Some(&mask));
            varint(&mut w, rec.n_ins as f64, Some(&mask));
            varint(&mut w, rec.child_ids.len() as f64, Some(&mask));
            for id in &rec.child_ids {
                varint(&mut w, *id as f64, Some(&mask));
            }
            varint(&mut w, rec.up_flat.len() as f64, Some(&mask));
            for v in &rec.up_flat {
                varint(&mut w, zigzag(*v as f64), Some(&mask));
            }
            varint(&mut w, rec.hash as f64, Some(&mask));
            varint(&mut w, rec.enc_hash as f64, Some(&mask));
            varint(&mut w, rec.dseed as f64, Some(&mask));
            varint(&mut w, rec.chk.len() as f64, Some(&mask));
            let mut prev_pc = 0i64;
            for (chk_pc, chk_key) in &rec.chk {
                varint(&mut w, (chk_pc - prev_pc) as f64, Some(&mask));
                varint(&mut w, *chk_key as f64, Some(&mask));
                prev_pc = *chk_pc;
            }
            varint(&mut w, seg_offs[ri] as f64, Some(&mask));
            varint(&mut w, seg_plains[ri].len() as f64, Some(&mask));
            varint(&mut w, fnv1a(&seg_plains[ri]) as f64, Some(&mask));
            varint(&mut w, seg_idx_of[ri] as f64, Some(&mask));
        }
        w
    };
    let index_comp = sklz_compress(&index_plain, Some(fmt));
    let index_coded = range_encode(&index_comp, seed, 0, 9);
    let mut header_len = 0usize;
    let mut head: Vec<u8> = Vec::new();
    for _ in 0..8 {
        head = Vec::with_capacity(32);
        varint(&mut head, header_len as f64, Some(&mask));
        varint(&mut head, index_coded.len() as f64, Some(&mask));
        varint(&mut head, index_comp.len() as f64, Some(&mask));
        varint(&mut head, records.len() as f64, Some(&mask));
        if head.len() == header_len {
            break;
        }
        header_len = head.len();
    }
    let encrypt_seg = |plain: &[u8], seg_idx: usize| -> Vec<u8> {
        let mut nonce_seg: Vec<u8> = nonce.to_vec();
        for i in 0..4 {
            nonce_seg[8 + i] ^= ((seg_idx >> (i * 8)) & 255) as u8;
        }
        let enc = chacha20(key, &nonce_seg, plain);
        chain_transform(&enc, seed, 0xB10BCAFE ^ seg_idx as u32)
    };
    let mut parts: Vec<Vec<u8>> = Vec::with_capacity(storage.len() + 2);
    parts.push(head);
    parts.push(encrypt_seg(&index_coded, 0));
    for &rec_idx in &storage {
        parts.push(encrypt_seg(&seg_plains[rec_idx], seg_idx_of[rec_idx]));
    }
    let total_len: usize = parts.iter().map(|c| c.len()).sum();
    let mut container: Vec<u8> = Vec::with_capacity(total_len);
    for part in &parts {
        container.extend_from_slice(part);
    }
    (fnv1a(&index_plain), total_len, base85_encode(&container))
}

pub fn generate_reg_vm(chunk: &Value, options: &Value) -> Value {
    let mut _t = std::time::Instant::now();
    let mut _mark = |label: &str, t: &mut std::time::Instant| {
        if std::env::var("DT_ENGINE_TIMING").is_ok() {
            eprintln!("[timing] reg_vm_gen.{} {:?}", label, t.elapsed());
            *t = std::time::Instant::now();
        }
    };
    let mut mr = MathRandom::new();
    let seed = if let Some(v) = get(options, "polymorphicSeed") {
        js_u32_f(v.as_f64().unwrap_or(0.0))
    } else {

        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u64)
            .unwrap_or(0);
        ((now_ms as u32) ^ rand32(&mut mr)) as u32
    };
    let mut rng = Rng::new(Some(seed ^ 0x5eed));
    let str_set = |k: &str| -> FastSet<String> {
        get(options, k)
            .and_then(|v| v.as_array())
            .map(|a| {
                a.iter()
                    .filter_map(|x| x.as_str().map(|s| s.to_string()))
                    .collect()
            })
            .unwrap_or_default()
    };
    let disabled = str_set("disableFeatures");
    let forced = str_set("forceFeatures");
    let feature = |name: &str, default_on: bool| -> bool {
        if disabled.contains(name) {
            return false;
        }
        if forced.contains(name) {
            return true;
        }
        default_on
    };
    let opcode_shuffle = feature("opcodeShuffle", true);
    let stream_cipher = feature("streamCipher", true);
    let string_encoding = feature("stringEncoding", true);
    let opcode_fusion = feature("opcodeFusion", true);
    let _ = feature("dispatchHardening", true);
    let _ = feature("controlFlowFlattening", false);

    let mut op_id: Vec<i64> = (0..REG_OPCODE_COUNT as i64).collect();
    if opcode_shuffle {
        let mut i = op_id.len() as i64 - 1;
        while i > 0 {
            let j = rng.int((i + 1) as usize);
            op_id.swap(i as usize, j);
            i -= 1;
        }
    }

    let mut env_dependent = false;
    {
        let mut stack: Vec<&Value> = vec![chunk];
        while let Some(proto) = stack.pop() {
            if env_dependent {
                break;
            }
            if let Some(k) = get(proto, "K").and_then(|v| v.as_array()) {
                for v in k {
                    if v.as_str() == Some("getfenv") || v.as_str() == Some("setfenv") {
                        env_dependent = true;
                        break;
                    }
                }
            }
            if let Some(children) = get(proto, "protos").and_then(|v| v.as_array()) {
                for child in children {
                    stack.push(child);
                }
            }
        }
    }
    let at_marker = get(options, "atMarker")
        .and_then(|v| v.as_array())
        .cloned();

    let fmt3 = !matches!(get(options, "legacyFormat"), Some(Value::Bool(true)))
        && !matches!(get(options, "fmt3"), Some(Value::Bool(false)));
    let out = serialize_chunk(
        chunk,
        &SerializeOpts {
            seed,
            opcode_perm: op_id.clone(),
            stream_cipher,
            string_encoding,
            opcode_fusion,
            at_marker,
            legacy_format: matches!(get(options, "legacyFormat"), Some(Value::Bool(true))),
            poly5_off: get(options, "poly5Off").cloned().unwrap_or(Value::Null),
            fmt3,
        },
        &mut mr,
    );
    _mark("serialize", &mut _t);
    let fmt2 = !matches!(get(options, "legacyFormat"), Some(Value::Bool(true)));
    let fmt = if fmt2 {
        Some(derive_fmt_struct(seed))
    } else {
        None
    };

    let key: Vec<u8> = (0..32).map(|_| (rng.next_f64() * 256.0) as u8).collect();
    let nonce: Vec<u8> = (0..12).map(|_| (rng.next_f64() * 256.0) as u8).collect();

    let (checksum, encrypted_len, blob) = if fmt3 {
        assemble_fmt3(
            &out.records,
            seed,
            fmt.as_ref().expect("fmt3 implies fmt2"),
            &key,
            &nonce,
        )
    } else {
        let compressed = sklz_compress(&out.bytes, fmt.as_ref());
        let mut encrypted = chacha20(&key, &nonce, &compressed);
        let encrypted_len = encrypted.len();
        if fmt2 {
            encrypted = chain_transform(&encrypted, seed, 0xB10BCAFE);
        }
        (fnv1a(&out.bytes), encrypted_len, base85_encode(&encrypted))
    };

    _mark("blob", &mut _t);
    let vm_delta_pad = get(options, "vmDeltaPad")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0);
    let context_place_id = get(options, "contextPlaceId")
        .and_then(|v| v.as_f64())
        .filter(|f| f.fract() == 0.0 && f.abs() <= 9007199254740991.0 && *f > 0.0);
    let context_pad = context_place_id.map(context_pad_bytes);
    let pad_byte = |i: usize| -> u8 {
        ((vm_delta_pad / 256f64.powi((i % 4) as i32)).floor() % 256.0) as i64 as u8
    };
    let masked_key: Vec<u8> = key
        .iter()
        .enumerate()
        .map(|(i, b)| {
            b ^ pad_byte(i)
                ^ context_pad
                    .as_ref()
                    .map(|p| p[i])
                    .unwrap_or(0)
        })
        .collect();

    let stored_key: Vec<u8> = if fmt2 {
        let inner: Vec<u8> = key
            .iter()
            .enumerate()
            .map(|(i, b)| {
                b ^ context_pad
                    .as_ref()
                    .map(|p| p[i])
                    .unwrap_or(0)
            })
            .collect();
        chain_transform(&inner, seed, 0x4B455921)
            .iter()
            .enumerate()
            .map(|(i, b)| b ^ pad_byte(i))
            .collect()
    } else {
        masked_key
    };
    let stored_nonce: Vec<u8> = if fmt2 {
        chain_transform(&nonce, seed, 0x4E4F4E43)
    } else {
        nonce
    };
    let stored_checksum = if fmt2 {
        checksum ^ seed_mix32(seed, 0xC5EC1234)
    } else {
        checksum
    };
    let stored_expected = if fmt2 {
        out.expected_chash ^ seed_mix32(seed, 0xE57A9876)
    } else {
        out.expected_chash
    };
    let has_delta_pad = truthy(get(options, "vmDeltaPad"));

    if truthy(get(options, "_parts")) {
        let mut m = Map::new();
        m.insert("blob".into(), Value::String(blob));
        m.insert("blobLen".into(), Value::from(encrypted_len as i64));
        m.insert("checksum".into(), Value::from(stored_checksum));
        m.insert(
            "maskedKey".into(),
            Value::Array(stored_key.iter().map(|b| Value::from(*b)).collect()),
        );
        m.insert(
            "nonce".into(),
            Value::Array(stored_nonce.iter().map(|b| Value::from(*b)).collect()),
        );
        m.insert("seed".into(), Value::from(seed));
        m.insert(
            "opId".into(),
            Value::Array(op_id.iter().map(|v| Value::from(*v)).collect()),
        );
        m.insert("atMix".into(), Value::from(out.at_mix));
        m.insert("hasDeltaPad".into(), Value::from(has_delta_pad));
        m.insert("expectedChash".into(), Value::from(stored_expected));
        m.insert("stats".into(), out.stats);
        m.insert("fmt2".into(), Value::from(fmt2));
        m.insert("fmt3".into(), Value::from(fmt3));
        m.insert(
            "contextBound".into(),
            Value::from(context_place_id.is_some()),
        );
        m.insert("envDependent".into(), Value::from(env_dependent));
        return Value::Object(m);
    }
    let mut params = Map::new();
    params.insert("blob".into(), Value::String(blob));
    params.insert("blobLen".into(), Value::from(encrypted_len as i64));
    params.insert("checksum".into(), Value::from(stored_checksum));
    params.insert(
        "maskedKey".into(),
        Value::Array(stored_key.iter().map(|b| Value::from(*b)).collect()),
    );
    params.insert(
        "nonce".into(),
        Value::Array(stored_nonce.iter().map(|b| Value::from(*b)).collect()),
    );
    params.insert("fmt2".into(), Value::from(fmt2));
    params.insert("fmt3".into(), Value::from(fmt3));
    params.insert("seed".into(), Value::from(seed));
    params.insert(
        "opId".into(),
        Value::Array(op_id.iter().map(|v| Value::from(*v)).collect()),
    );
    params.insert("streamCipher".into(), Value::from(stream_cipher));
    params.insert("stringEncoding".into(), Value::from(string_encoding));
    params.insert(
        "executorGlobals".into(),
        Value::from(!matches!(
            get(options, "executorGlobals"),
            Some(Value::Bool(false))
        )),
    );
    params.insert(
        "strictEnv".into(),
        Value::from(matches!(get(options, "strictEnv"), Some(Value::Bool(true)))),
    );
    params.insert("expectedChash".into(), Value::from(stored_expected));
    params.insert("atMix".into(), Value::from(out.at_mix));
    params.insert(
        "opFreq".into(),
        Value::Array(out.op_freq.iter().map(|v| Value::from(*v)).collect()),
    );
    params.insert("hasDeltaPad".into(), Value::from(has_delta_pad));
    params.insert(
        "contextBound".into(),
        Value::from(context_place_id.is_some()),
    );
    params.insert(
        "diag".into(),
        Value::from(truthy(get(options, "diag"))),
    );
    params.insert(
        "debugTrace".into(),
        Value::from(truthy(get(options, "debugTrace"))),
    );
    params.insert("staticEnv".into(), Value::from(!env_dependent));
    params.insert("_rngState".into(), Value::from(rng.state()));
    _mark("pre_runtime", &mut _t);
    let runtime = crate::vm_runtime::build_runtime(&Value::Object(params));
    _mark("runtime", &mut _t);
    let runtime = runtime.as_str().unwrap_or("").to_string();
    if truthy(get(options, "_noWatermark")) {
        return Value::String(runtime);
    }
    Value::String(format!(
        "-- Protected by DT // FUSCATOR [obfuscator.jp]\n{}",
        runtime
    ))
}

pub fn build_generic_interpreter(options: &Value) -> Value {
    let seed = if let Some(f) = options.as_f64() {
        js_u32_f(f)
    } else if let Some(v) = get(options, "seed").or_else(|| get(options, "polymorphicSeed")) {
        js_u32_f(v.as_f64().unwrap_or(0.0))
    } else {
        0
    };
    let rng = Rng::new(Some(seed ^ 0x5eed));
    let op_id: Vec<i64> = (0..REG_OPCODE_COUNT as i64).collect();
    let hot: [(&str, i64); 20] = [
        ("MOVE", 100), ("LOADK", 80), ("GETTABLE", 80), ("CALL", 60),
        ("ADD", 50), ("RETURN", 40), ("JMP", 40), ("TEST", 30),
        ("GETGLOBAL", 30), ("SETTABLE", 30), ("FORLOOP", 20),
        ("FUSED_TEST_JMP", 25), ("FUSED_EQ_JMP", 20), ("LOADNIL", 15),
        ("NEWTABLE", 15), ("CLOSURE", 10), ("SELF", 15), ("CONCAT", 10),
        ("LEN", 8), ("NOT", 8),
    ];
    let mut op_freq = Map::new();
    for (name, w) in hot {
        if let Some(canon) = crate::vm_runtime::reg_op(name) {
            op_freq.insert(canon.to_string(), Value::from(w));
        }
    }
    let mut params = Map::new();
    params.insert("blob".into(), Value::String(String::new()));
    params.insert("blobLen".into(), Value::from(0));
    params.insert("checksum".into(), Value::from(0));
    params.insert(
        "maskedKey".into(),
        Value::Array(vec![Value::from(0); 32]),
    );
    params.insert("nonce".into(), Value::Array(vec![Value::from(0); 12]));
    params.insert("seed".into(), Value::from(0));
    params.insert(
        "opId".into(),
        Value::Array(op_id.iter().map(|v| Value::from(*v)).collect()),
    );
    params.insert("streamCipher".into(), Value::from(true));
    params.insert("stringEncoding".into(), Value::from(true));
    params.insert("executorGlobals".into(), Value::from(true));
    params.insert("atMix".into(), Value::from(true));
    params.insert("hasDeltaPad".into(), Value::from(true));
    params.insert("strictEnv".into(), Value::from(true));
    params.insert("expectedChash".into(), Value::from(0));
    params.insert("diag".into(), Value::from(false));
    params.insert("debugTrace".into(), Value::from(false));
    params.insert("_rngState".into(), Value::from(rng.state()));
    params.insert("opFreq".into(), Value::Object(op_freq));
    params.insert("external".into(), Value::from(true));
    crate::vm_runtime::build_runtime(&Value::Object(params))
}
