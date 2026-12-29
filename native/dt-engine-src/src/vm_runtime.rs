use crate::{get, truthy, Rng};
use serde_json::Value;
use std::cell::RefCell;
use crate::{FastMap, FastSet};

pub const ALL_OPS: [&str; 108] = [
    "NOP", "LOADK", "LOADNIL", "LOADBOOL", "MOVE", "GETGLOBAL", "SETGLOBAL",
    "GETTABLE", "SETTABLE", "NEWTABLE", "ADD", "SUB", "MUL", "DIV", "MOD",
    "POW", "IDIV", "UNM", "NOT", "LEN", "CONCAT", "JMP", "EQ", "LT", "LE",
    "TEST", "TESTSET", "CALL", "TAILCALL", "RETURN", "FORPREP", "FORLOOP",
    "TFORLOOP", "SETLIST", "CLOSURE", "VARARG", "SELF", "GETUPVAL",
    "SETUPVAL", "CLOSEUPVAL", "PCALL", "XPCALL", "ITERPREP", "LOADKX",
    "EXTRAARG", "FUSED_TEST_JMP", "FUSED_EQ_JMP", "FUSED_LT_JMP",
    "FUSED_LE_JMP", "FUSED_TESTSET_JMP", "FUSED_GGET", "FUSED_LOADKK",
    "FUSED_MOVE_MOVE", "FUSED_SELF_CALL", "FUSED_GGET_CALL",
    "FUSED_LOADK_RET", "FUSED_MOVE_RET", "FUSED_LOADK_MOVE",
    "FUSED_GETTABLE_MOVE", "FUSED_ADD_MOVE", "FUSED_SUB_MOVE",
    "FUSED_MUL_MOVE", "FUSED_DIV_MOVE", "FUSED_MOD_MOVE", "FUSED_POW_MOVE",
    "FUSED_IDIV_MOVE", "FUSED_UNM_MOVE", "FUSED_NOT_MOVE", "FUSED_LEN_MOVE",
    "FUSED_GETTABLE_GETTABLE", "FUSED_SETTABLE_SETTABLE", "FUSED_MUL_ADD",
    "GETCELL", "SETCELL", "FUSED_GETUPVAL_MOVE", "FUSED_GETCELL_MOVE",
    "FUSED_CALL_MOVE", "FUSED_MUL_EQ_JMP", "GETTABLE_K", "SETTABLE_KR",
    "SETTABLE_KK", "ADD_K", "SUB_K", "MUL_K", "DIV_K", "MOD_K", "POW_K",
    "IDIV_K", "EQ_K", "LT_K", "LE_K", "FUSED_MOVE_CALL",
    "FUSED_GETUPVAL_CALL", "FUSED_GETCELL_CALL", "FUSED_GETTABLE_CALL",
    "FUSED_BINOP_RET", "FUSED_GETTABLE_BINOP", "FUSED_GETUPVAL_BINOP",
    "FUSED_GETCELL_BINOP", "FUSED_BINOP_BINOP", "FUSED_GGET_TABLE_CALL",
    "FUSED_MOVE_SELF_CALL", "FUSED_BINOP_FORLOOP", "FUSED_BINOP_JMP",
    "FUSED_MOVE_JMP", "FUSED_SETTABLE_JMP", "FUSED_CALL_JMP",
    "FUSED_NEWTABLE_SETTABLE",
];

pub fn reg_op(name: &str) -> Option<usize> {
    ALL_OPS.iter().position(|o| *o == name)
}

fn cat(parts: &[&str]) -> String {
    let mut s = String::with_capacity(parts.iter().map(|p| p.len()).sum());
    for p in parts {
        s.push_str(p);
    }
    s
}

fn num<T: std::fmt::Display>(v: T) -> String {
    v.to_string()
}

fn join_nums<T: std::fmt::Display>(v: &[T], sep: &str) -> String {
    v.iter().map(|x| x.to_string()).collect::<Vec<_>>().join(sep)
}

fn json_string(s: &str) -> String {
    let mut out = String::with_capacity(s.len() + 2);
    out.push('"');
    for ch in s.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            '\u{08}' => out.push_str("\\b"),
            '\u{0c}' => out.push_str("\\f"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

fn js_u32(v: Option<&Value>) -> u32 {
    let f = v.and_then(|x| x.as_f64()).unwrap_or(0.0);
    if !f.is_finite() {
        return 0;
    }
    let m = f % 4294967296.0;
    let m = if m < 0.0 { m + 4294967296.0 } else { m };
    m as u32
}

fn xs32(mut x: u32) -> u32 {
    x ^= x << 13;
    x ^= x >> 17;
    x ^= x << 5;
    x
}

fn xor_share(v: u32) -> (u32, u32) {

    let a = (v ^ 0x9e3779b9).wrapping_mul(2654435761);
    (a, v ^ a)
}

fn diag_line(diag: bool, msg: &str) -> String {
    if diag {
        format!("_dg(\"{}\")\n", msg)
    } else {
        String::new()
    }
}

pub fn harden_runtime_text(
    code: &str,
    rng: &mut Rng,
    frame_map: &[usize],
    vmc_map: &[usize],
) -> String {
    let code: Vec<&str> = code
        .lines()
        .filter(|l| !l.trim_start().starts_with("--"))
        .collect();
    let code = code.join("\n");
    let bytes = code.as_bytes();

    fn shuffle_slots(rng: &mut Rng, fields: &[&str]) -> Vec<(String, usize)> {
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
    let mut field_map: FastMap<String, usize> = FastMap::default();
    for (k, v) in shuffle_slots(rng, &proto_fields) {
        field_map.insert(k, v);
    }
    for (k, v) in shuffle_slots(rng, &["tag", "raw", "len"]) {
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

    let rename_plain: FastSet<&str> = [
        "op", "st", "pc", "proto", "upvals", "varargs", "top", "R", "A", "B", "C",
        "Kdec", "cOp", "cA", "cB", "cC", "i", "j", "args", "nargs", "callerR",
        "base",
    ]
    .into_iter()
    .collect();
    let keep: FastSet<&str> = ["_G", "__mode", "__iter", "__index"].into_iter().collect();
    let is_ident_start = |c: u8| c.is_ascii_alphabetic() || c == b'_';
    let is_ident_char = |c: u8| c.is_ascii_alphanumeric() || c == b'_';

    let mut existing: FastSet<String> = FastSet::default();
    let mut freq_order: Vec<String> = Vec::new();
    let mut freq: FastMap<String, usize> = FastMap::default();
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
                    if !keep.contains(name)
                        && !name.starts_with("__")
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
    let mut used_gen: FastSet<String> = FastSet::default();
    let mut rename_map: FastMap<String, String> = FastMap::default();
    macro_rules! gen_name {
        () => {{
            let mut found = None;
            for _tries in 0..pool_total {
                let idx = (rng.next_f64() * pool_total as f64) as usize;
                let nm = pool_name(idx);
                if !existing.contains(&nm) && !used_gen.contains(&nm) {
                    used_gen.insert(nm.clone());
                    found = Some(nm);
                    break;
                }
            }
            found.expect("runtime name pool exhausted")
        }};
    }
    let mut sorted = freq_order.clone();
    sorted.sort_by(|a, b| freq[b].cmp(&freq[a])); // stable, like JS


    for i in (1..sorted.len()).rev() {
        let j = (rng.next_f64() * ((i + 1) as f64)) as usize;
        sorted.swap(i, j);
    }
    for name in &sorted {
        let nm = gen_name!();
        rename_map.insert(name.clone(), nm);
    }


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
            if ch == b'{' || ch == b',' {
                let mut j = i + 1;
                while j < s.len() && (s[j] as char).is_whitespace() {
                    j += 1;
                }
                let mut matched = false;
                for key in ["id", "tag", "raw", "len"] {
                    if s[j..].starts_with(key.as_bytes()) {
                        let mut k = j + key.len();
                        while k < s.len() && (s[k] as char).is_whitespace() {
                            k += 1;
                        }
                        if k < s.len() && s[k] == b'=' {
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
                if prev_ok && (name == "_fr" || name == "_vm") && e < s.len() && s[e] == b'[' {
                    let mut k = e + 1;
                    let dstart = k;
                    while k < s.len() && s[k].is_ascii_digit() {
                        k += 1;
                    }
                    if k > dstart && k < s.len() && s[k] == b']' {
                        let idx: usize = code[seg.start + dstart..seg.start + k]
                            .parse()
                            .unwrap_or(0);
                        let map = if name == "_fr" { frame_map } else { vmc_map };
                        let renamed = match rename_map.get(name) {
                            Some(nm) => nm.clone(),
                            None => {
                                let nm = gen_name!();
                                rename_map.insert(name.to_string(), nm.clone());
                                nm
                            }
                        };
                        out.push_str(&format!("{}[{}]", renamed, map[idx]));
                        i = k + 1;
                        continue;
                    }
                }
                if prev_ok {
                    if keep.contains(name)
                        || name.starts_with("__")
                        || (!rename_plain.contains(name) && !name.starts_with('_'))
                    {
                        out.push_str(name);
                    } else if let Some(nm) = rename_map.get(name) {
                        out.push_str(nm);
                    } else {
                        let nm = gen_name!();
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
    out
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


// callBody 等）と多態状態。rng は JS と同じ消費順で引く。
struct Ctx {
    rng: RefCell<Rng>,
    used_names: RefCell<FastSet<String>>,
    n_map: FastMap<String, String>,
    p_map: FastMap<String, String>,
    stream_cipher: bool,
    operand_arith: bool,
    shape_var: i64,
    pool_strategy: i64,
    chk: String,
    tick_sync: String,
    tick_back_c: String,
    tick_back_off: String,
    pool_thresh: i64,
    pool_release: String,
    seed_mod_expr: String,
    eo_fallback: String,
    vmc_ctor: String,
    load_binop_tail: String,
    hdr_mul: i64,
    hdr_inv: i64,
    hdr_add: i64,
    cf_a: i64,
    cf_b: i64,
    cf_c: i64,
    cf_d: i64,
    cf_e: i64,
    cf_f: i64,
    ch_perm: Vec<i64>,
    qr_order: Vec<String>,
}

impl Ctx {
    fn rng_next(&self) -> f64 {
        self.rng.borrow_mut().next_f64()
    }
    fn rng_int(&self, n: usize) -> usize {
        (self.rng_next() * n as f64) as usize
    }
    fn n(&self, k: &str) -> &str {
        self.n_map.get(k).map(|s| s.as_str()).unwrap_or("")
    }
    fn p(&self, k: &str) -> &str {
        self.p_map.get(k).map(|s| s.as_str()).unwrap_or("")
    }

    fn gen_name(&self, hint: &str) -> String {
        loop {
            let mut n = format!("_{}", hint);
            let chars = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
            for _ in 0..4 {
                n.push(chars[self.rng_int(chars.len())] as char);
            }
            if !self.used_names.borrow().contains(&n) {
                self.used_names.borrow_mut().insert(n.clone());
                return n;
            }
        }
    }
    fn const_fast(&self, dst: &str, idx_expr: &str) -> String {
        cat(&[
            "local ", dst, "=Kdec[", idx_expr, "+1] if ", dst, "==", self.n("noc"),
            " then ", dst, "=", self.n("constv"), "(proto,", idx_expr, ") end",
        ])
    }
    fn loadk_body(&self) -> String {

        if self.shape_var & 4 != 0 {
            cat(&[
                "R[A]=Kdec[B+1] if R[A]==", self.n("noc"), " then R[A]=",
                self.n("constv"), "(proto,B) end",
            ])
        } else {
            cat(&[&self.const_fast("_v", "B"), " R[A] = _v"])
        }
    }
    fn rk_stmt(&self, dst: &str, operand: &str) -> String {
        cat(&[
            "local ", dst, " if ", operand, ">=_rkB then ", dst, "=Kdec[", operand,
            "-_rkB+1] if ", dst, "==", self.n("noc"), " then ", dst, "=",
            self.n("constv"), "(proto,", operand, "-_rkB) end else ", dst, "=R[",
            operand, "] end",
        ])
    }
    fn bin_op(&self, expr: &str) -> String {


        if self.shape_var & 2 != 0 {
            cat(&[&self.rk_stmt("_c", "C"), " ", &self.rk_stmt("_b", "B"), " R[A]=", expr])
        } else {
            cat(&[&self.rk_stmt("_b", "B"), " ", &self.rk_stmt("_c", "C"), " R[A]=", expr])
        }
    }
    fn bin_op_move(&self, expr: &str) -> String {
        cat(&[
            &self.next_a("_t"), " ", &self.rk_stmt("_b", "B"), " ",
            &self.rk_stmt("_c", "C"), " local _v=", expr, " R[_t]=_v R[A]=_v",
        ])
    }
    fn cmp_op(&self, op: &str) -> String {
        cat(&[
            &self.rk_stmt("_b", "B"), " ", &self.rk_stmt("_c", "C"), " if (_b", op,
            "_c)~=(A~=0) then pc=pc+1 ", &self.chk, " end",
        ])
    }
    fn arith_k(&self, expr: &str) -> String {
        cat(&[&self.const_fast("_c", "C"), " R[A]=", expr])
    }
    fn cmp_k(&self, op: &str) -> String {
        cat(&[
            &self.const_fast("_c", "C"), " if (R[B]", op,
            "_c)~=(A~=0) then pc=pc+1 ", &self.chk, " end",
        ])
    }


    fn next_a(&self, dst: &str) -> String {
        cat(&["local ", dst, "=cA[pc] pc=pc+1"])
    }
    fn next_c(&self, dst: &str) -> String {
        cat(&["local ", dst, "=cC[pc] pc=pc+1"])
    }
    fn next_ab(&self, dst_a: &str, dst_b: &str) -> String {
        cat(&[
            "local ", dst_a, "=cA[pc] local ", dst_b, "=cB[pc] pc=pc+1",
        ])
    }
    fn next_abc(&self, dst_a: &str, dst_b: &str, dst_c: &str) -> String {
        cat(&[
            "local ", dst_a, "=cA[pc] local ", dst_b, "=cB[pc] local ", dst_c,
            "=cC[pc] pc=pc+1",
        ])
    }
    fn binop_stmt(&self, dst: &str, kind: &str, b: &str, c: &str) -> String {
        cat(&[
            "local ", dst, " if ", kind, "==0 then ", dst, "=", b, "+", c,
            " elseif ", kind, "==1 then ", dst, "=", b, "*", c,
            " elseif ", kind, "==2 then ", dst, "=", b, "-", c,
            " elseif ", kind, "==3 then ", dst, "=", b, "%", c,
            " elseif ", kind, "==4 then ", dst, "=", b, "/", c,
            " elseif ", kind, "==5 then ", dst, "=", self.n("floor"), "(", b, "/", c,
            ") else ", dst, "=", b, "^", c, " end",
        ])
    }
    fn sized_create(&self, max_expr: &str) -> String {
        cat(&[
            "if ", self.p("tc"), " ~= nil then local _cap = ", max_expr,
            " if _cap > 128 then _cap = 128 end _nR = ", self.p("tc"),
            "(_cap) else _nR = {} end",
        ])
    }
    fn pool_pop(&self, max_expr: &str) -> String {


        if self.pool_strategy == 1 {
            cat(&[
                "local _nR if ", max_expr, " <= ", &self.pool_thresh.to_string(),
                " and _poolN > 0 then _nR = ",
                self.n("pool"), "[_poolN] ", self.n("pool"),
                "[_poolN] = nil _poolN = _poolN - 1 else ",
                &self.sized_create(max_expr), " end",
            ])
        } else {
            cat(&[
                "local _nR if ", max_expr, " <= ", &self.pool_thresh.to_string(),
                " and _poolN > 0 then _nR = ",
                self.n("pool"), "[_poolN] ", self.n("pool"),
                "[_poolN] = nil _poolN = _poolN - 1 else _nR = {} end",
            ])
        }
    }
    fn global_get(&self, name_expr: &str) -> String {
        cat(&[
            "local _g = ", self.n("gcache"), "[", name_expr, "] if _g == nil then if ",
            self.n("genv"), " ~= nil then _g = ", self.n("genv"), "[", name_expr,
            "] end if _g == nil then _g = ", self.n("env"), "[", name_expr,
            "] end if _g == nil then _g = ", self.n("getg"), "(", name_expr,
            ") end if _g ~= nil and ", self.n("se"), " then ", self.n("gcache"),
            "[", name_expr, "] = _g end end",
        ])
    }

    fn call_body(&self, b_expr: Option<&str>, c_expr: Option<&str>, inline: bool) -> String {
        let tick_sync = self.tick_sync.clone();
        let fast_shape = |b: i64, c: i64| -> String {
            let args: Vec<String> = (0..b - 1).map(|jj| format!("R[A + {}]", jj + 1)).collect();
            let call = format!("R[A]({})", args.join(", "));
            if c == 1 {
                format!("{} top = A - 1", call)
            } else if c == 2 {
                format!("R[A] = {} top = A", call)
            } else {
                format!("R[A], R[A + 1] = {} top = A + 1", call)
            }
        };
        let fast_group = |c: i64, bs: &[i64]| -> String {
            let mut s = format!("elseif _cc == {} and _cb >= 1 and _cb <= 4 then ", c);
            for (i, b) in bs.iter().enumerate() {
                s.push_str(&format!(
                    "{} _cb == {} then {}",
                    if i == 0 { "if" } else { "elseif" },
                    b,
                    fast_shape(*b, c)
                ));
                if i + 1 < bs.len() {
                    s.push(' ');
                }
            }
            s.push_str(&format!(" else {} end", fast_shape(bs[bs.len() - 1], c)));
            s
        };
        let fast = [
            fast_group(2, &[2, 3, 1, 4]),
            fast_group(1, &[2, 1, 3, 4]),
            fast_group(3, &[2, 3, 1, 4]),
        ]
        .join("\n      ");
        let ctx = self;
        cat(&["\n      ", &(if inline { cat(&["local _cb, _cc = ", b_expr.unwrap(), ", ", c_expr.unwrap()]) } else { "".to_string() }), "\n      local _vm = ", ctx.n("vmc"), "[R[A]]\n      if _vm ~= nil and _cb ~= 0 and _cc >= 1 and _cc <= 3 then\n        local _np = _vm[1]\n        ", &ctx.pool_pop("_vm[5]"), "\n        local _na = _cb - 1\n        local _npar = _vm[4]\n        local _lim = _npar\n        if _na < _lim then _lim = _na end\n        if _lim == 1 then _nR[0] = R[A + 1]\n        elseif _lim == 2 then _nR[0] = R[A + 1] _nR[1] = R[A + 2]\n        elseif _lim == 3 then _nR[0] = R[A + 1] _nR[1] = R[A + 2] _nR[2] = R[A + 3]\n        elseif _lim > 3 then for i = 1, _lim do _nR[i - 1] = R[A + i] end end\n        local _nvar = _empty\n        if _vm[3] then\n          local _nv = _na - _npar\n          if _nv < 0 then _nv = 0 end\n          _nvar = { n = _nv }\n          for i = 1, _nv do _nvar[i] = R[A + _npar + i] end\n        end\n        if _cc == 2 then R[A] = ", ctx.n("exec"), "(_np, _vm[2], _nR, _nvar, _npar - 1, _vm[6]) top = A\n        elseif _cc == 1 then ", ctx.n("exec"), "(_np, _vm[2], _nR, _nvar, _npar - 1, _vm[6]) top = A - 1\n        else R[A], R[A + 1] = ", ctx.n("exec"), "(_np, _vm[2], _nR, _nvar, _npar - 1, _vm[6]) top = A + 1 end\n      ", (if inline { &fast } else { "" }), "\n      else\n        local _nargs\n        if _cb == 0 then _nargs = top - A else _nargs = _cb - 1 end\n        local _res\n        if _vm ~= nil then\n          _res = ", ctx.n("pack"), "(", ctx.n("rargs"), "(_vm[1], _vm[2], R, A, _nargs))\n        else\n          _res = ", ctx.n("pack"), "(R[A](", ctx.n("unpack"), "(R, A + 1, A + _nargs)))\n        end\n        if _cc == 0 then\n          for i = 1, _res.n do R[A + i - 1] = _res[i] end\n          top = A + _res.n - 1\n        else\n          local _nres = _cc - 1\n          for i = 1, _nres do R[A + i - 1] = _res[i] end\n          top = A + _nres - 1\n        end\n      end\n      ", (if inline { "" } else { "return top" })])
    }

    fn handler(&self, op_name: &str) -> String {
        let ctx = self;
        let chk = self.chk.clone();
        let tick_sync = self.tick_sync.clone();
        let tick_back_c = self.tick_back_c.clone();
        let tick_back_off = self.tick_back_off.clone();
        let pool_release = self.pool_release.clone();
        let load_binop_tail = self.load_binop_tail.clone();
        let vmc_ctor = self.vmc_ctor.clone();
        let seed_mod_expr = self.seed_mod_expr.clone();
        let eo_fallback = self.eo_fallback.clone();
        let stream_cipher = self.stream_cipher;
        let operand_arith = self.operand_arith;
        match op_name {
        "NOP" => "local _j = A + B".to_string(),
        "LOADK" => ctx.loadk_body(),
        "LOADNIL" => "if B == 1 then R[A] = nil elseif B == 2 then R[A] = nil R[A + 1] = nil elseif B == 3 then R[A] = nil R[A + 1] = nil R[A + 2] = nil else for i = 0, B - 1 do R[A + i] = nil end end".to_string(),
        "LOADBOOL" => cat(&["R[A] = B ~= 0 if C ~= 0 then pc = pc + 1 ", &chk, " end"]),
        "MOVE" => if ctx.shape_var & 1 != 0 {
            "local _v = R[B] R[A] = _v".to_string()
        } else {
            "R[A] = R[B]".to_string()
        },
        "GETGLOBAL" => cat(&[&ctx.const_fast("_n", "B"), " ", &ctx.global_get("_n"), " R[A] = _g"]),
        "SETGLOBAL" => cat(&[&ctx.const_fast("_n", "B"), " ", ctx.n("gcache"), "[_n] = nil if ", ctx.n("genv"), " ~= nil then ", ctx.n("genv"), "[_n] = R[A] else ", ctx.n("env"), "[_n] = R[A] end"]),
        "GETTABLE" => if ctx.shape_var & 8 != 0 { cat(&[&ctx.rk_stmt("_c", "C"), " local _v = R[B][_c] R[A] = _v"]) } else { cat(&[&ctx.rk_stmt("_c", "C"), " R[A] = R[B][_c]"]) },
        "SETTABLE" => if ctx.shape_var & 16 != 0 { cat(&[&ctx.rk_stmt("_c", "C"), " ", &ctx.rk_stmt("_b", "B"), " R[A][_b] = _c"]) } else { cat(&[&ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " R[A][_b] = _c"]) },
        "NEWTABLE" => cat(&["if B > 0 and ", ctx.p("tc"), " ~= nil then R[A] = ", ctx.p("tc"), "(B) else R[A] = {} end"]),
        "ADD" => ctx.bin_op(&"_b + _c".to_string()),
        "SUB" => ctx.bin_op(&"_b - _c".to_string()),
        "MUL" => ctx.bin_op(&"_b * _c".to_string()),
        "DIV" => ctx.bin_op(&"_b / _c".to_string()),
        "MOD" => ctx.bin_op(&"_b % _c".to_string()),
        "POW" => ctx.bin_op(&"_b ^ _c".to_string()),
        "IDIV" => ctx.bin_op(&cat(&[ctx.n("floor"), "(_b / _c)"])),
        "UNM" => if ctx.shape_var & 32 != 0 { "local _v = -R[B] R[A] = _v".to_string() } else { "R[A] = -R[B]".to_string() },
        "NOT" => if ctx.shape_var & 32 != 0 { "local _v = not R[B] R[A] = _v".to_string() } else { "R[A] = not R[B]".to_string() },
        "LEN" => if ctx.shape_var & 32 != 0 { "local _v = #R[B] R[A] = _v".to_string() } else { "R[A] = #R[B]".to_string() },
        "CONCAT" => cat(&["if C - B == 2 then R[A] = R[B] .. R[B + 1] .. R[C] elseif C - B == 3 then R[A] = R[B] .. R[B + 1] .. R[B + 2] .. R[C] elseif C - B > 3 then R[A] = ", ctx.n("concat"), "(R, \"\", B, C) elseif C > B then R[A] = R[B] .. R[C] else R[A] = R[B] end"]),
        "JMP" => cat(&["pc = pc + C ", &tick_back_c, " ", &chk]),
        "EQ" => ctx.cmp_op("=="),
        "LT" => ctx.cmp_op("<"),
        "LE" => ctx.cmp_op("<="),
        "TEST" => cat(&["if (not R[A]) == (B == 0) then pc = pc + 1 ", &chk, " end"]),
        "TESTSET" => cat(&["local _v = R[B] if (not _v) == (C == 0) then R[A] = _v else pc = pc + 1 ", &chk, " end"]),
        "CALL" => ctx.call_body(Some("B"), Some("C"), true),
        "TAILCALL" => cat(&["\n      ", &tick_sync, "\n      local _nargs\n      if B == 0 then _nargs = top - A else _nargs = B - 1 end\n      local _vm = ", ctx.n("vmc"), "[R[A]]\n      if _vm ~= nil then\n        local _np = _vm[1]\n        ", &ctx.pool_pop("_vm[5]"), "\n        local _npar = _vm[4]\n        local _lim = _npar\n        if _nargs < _lim then _lim = _nargs end\n        if _lim == 1 then _nR[0] = R[A + 1]\n        elseif _lim == 2 then _nR[0] = R[A + 1] _nR[1] = R[A + 2]\n        elseif _lim == 3 then _nR[0] = R[A + 1] _nR[1] = R[A + 2] _nR[2] = R[A + 3]\n        elseif _lim > 3 then for i = 1, _lim do _nR[i - 1] = R[A + i] end end\n        local _nvar = _empty\n        if _vm[3] then\n          local _nv = _nargs - _npar\n          if _nv < 0 then _nv = 0 end\n          _nvar = { n = _nv }\n          for i = 1, _nv do _nvar[i] = R[A + _npar + i] end\n        end\n        ", &pool_release, "\n        proto = _np\n        upvals = _vm[2]\n        R = _nR\n        varargs = _nvar\n        top = _npar - 1\n        local _fr = _vm[6] or _mat(_np)\n        if not _np._pre then _predecode(_np) end\n        cOp, cA, cB, cC, Kdec, _mr =\n          _fr[1], _fr[2], _fr[3], _fr[4], _fr[6], _fr[7]\n        pc = 1\n      else\n        \n        return R[A](", ctx.n("unpack"), "(R, A + 1, A + _nargs))\n      end"]),
        "RETURN" => cat(&["\n      if B == 2 then\n        local _v = R[A]\n        ", &tick_sync, " ", &pool_release, "\n        return _v\n      elseif B == 1 then\n        ", &tick_sync, " ", &pool_release, "\n        return\n      elseif B == 3 then\n        local _v1, _v2 = R[A], R[A + 1]\n        ", &tick_sync, " ", &pool_release, "\n        return _v1, _v2\n      elseif B == 4 then\n        local _v1, _v2, _v3 = R[A], R[A + 1], R[A + 2]\n        ", &tick_sync, " ", &pool_release, "\n        return _v1, _v2, _v3\n      end\n      ", &tick_sync, "\n      if B == 0 then return ", ctx.n("unpack"), "(R, A, top) end\n      return ", ctx.n("unpack"), "(R, A, A + B - 2)"]),
        "FORPREP" => cat(&["\n      local _init = ", ctx.n("tonum"), "(R[A])\n      local _limit = ", ctx.n("tonum"), "(R[A + 1])\n      local _step = ", ctx.n("tonum"), "(R[A + 2])\n      if _init == nil or _limit == nil or _step == nil then ", ctx.n("error"), "(_eF) end\n      R[A] = _init - _step\n      R[A + 1] = _limit\n      R[A + 2] = _step\n      pc = pc + C ", &chk]),
        "FORLOOP" => cat(&["\n      local _step = R[A + 2]\n      local _idx = R[A] + _step\n      R[A] = _idx\n      if (_step > 0 and _idx <= R[A + 1]) or (_step <= 0 and _idx >= R[A + 1]) then\n        R[A + 3] = _idx\n        pc = pc + C ", &tick_back_c, " ", &chk, "\n      end"]),
        "TFORLOOP" => cat(&["\n      ", &tick_sync, "\n      if B <= 3 then\n        local _r1, _r2, _r3\n        local _it = R[A]\n        if _it == ", ctx.n("next"), " then\n          _r1, _r2, _r3 = ", ctx.n("next"), "(R[A + 1], R[A + 2])\n        else\n          local _vm = ", ctx.n("vmc"), "[_it]\n          if _vm ~= nil then\n            ", &ctx.pool_pop("_vm[5]"), "\n            local _npar = _vm[4]\n            if _npar >= 1 then _nR[0] = R[A + 1] end\n            if _npar >= 2 then _nR[1] = R[A + 2] end\n            local _nvar = _empty\n            if _vm[3] and _npar < 2 then\n              _nvar = { n = 2 - _npar }\n              for i = 1, _nvar.n do _nvar[i] = R[A + _npar + i] end\n            end\n            _r1, _r2, _r3 = ", ctx.n("exec"), "(_vm[1], _vm[2], _nR, _nvar, _npar - 1, _vm[6])\n          else\n            _r1, _r2, _r3 = _it(R[A + 1], R[A + 2])\n          end\n        end\n        if _r1 == nil then\n          pc = pc + C ", &chk, "\n        else\n          R[A + 2] = _r1\n          if B == 1 then R[A + 3] = _r1\n          elseif B == 2 then R[A + 3] = _r1 R[A + 4] = _r2\n          elseif B == 3 then R[A + 3] = _r1 R[A + 4] = _r2 R[A + 5] = _r3 end\n        end\n      else\n        local _res = ", ctx.n("pack"), "(R[A](R[A + 1], R[A + 2]))\n        if _res[1] == nil then\n          pc = pc + C ", &chk, "\n        else\n          R[A + 2] = _res[1]\n          for i = 1, B do R[A + 2 + i] = _res[i] end\n        end\n      end"]),
        "SETLIST" => cat(&["\n      ", &ctx.next_ab("_base", "_cap"), "\n      local _count = C\n      if _count == 0 then _count = top - _base + 1 end\n      if _count > 1 and B + _count - 1 > _cap and ", ctx.p("tc"), " ~= nil then\n        local _new = ", ctx.p("tc"), "(B + _count - 1)\n        for _k, _v in ", ctx.n("pairs"), "(R[A]) do _new[_k] = _v end\n        R[A] = _new\n      end\n      if _count == 1 then R[A][B] = R[_base]\n      elseif _count == 2 then R[A][B] = R[_base] R[A][B + 1] = R[_base + 1]\n      elseif _count == 3 then R[A][B] = R[_base] R[A][B + 1] = R[_base + 1] R[A][B + 2] = R[_base + 2]\n      else for i = 1, _count do R[A][B + i - 1] = R[_base + i - 1] end end"]),
        "CLOSURE" => cat(&["\n      local _child = proto.children[B + 1]\n      local _cup = _child.upvalues\n      local _ups = _empty\n      if #_cup > 0 then\n        _ups = {}\n        for i = 1, #_cup do\n          local _uv = _cup[i]\n          if _uv >= 0 then _ups[i] = R[_uv] else _ups[i] = upvals[-_uv] end\n        end\n      end\n      local _fr = _child._frame\n      local _fn\n      if _child.usesVararg or _child.nParams > 3 then\n        _fn = function(...) return ", ctx.n("run"), "(_child, _ups, ", ctx.n("pack"), "(...)) end\n      elseif _child.nParams == 0 then\n        _fn = function() return ", ctx.n("rn0"), "(_child, _ups, _fr) end\n      else\n        _fn = function(_a, _b, _c) return ", ctx.n("rn3"), "(_child, _ups, _fr, _a, _b, _c) end\n      end\n      ", ctx.n("vmc"), "[_fn] = ", &vmc_ctor, "\n      R[A] = _fn"]),
        "VARARG" => "\n      if B == 2 then R[A] = varargs[1] top = A\n      elseif B == 3 then R[A] = varargs[1] R[A + 1] = varargs[2] top = A + 1\n      elseif B == 4 then R[A] = varargs[1] R[A + 1] = varargs[2] R[A + 2] = varargs[3] top = A + 2\n      elseif B == 0 then\n        for i = 1, varargs.n do R[A + i - 1] = varargs[i] end\n        top = A + varargs.n - 1\n      else\n        for i = 1, B - 1 do R[A + i - 1] = varargs[i] end\n        top = A + B - 2\n      end".to_string(),
        "SELF" => cat(&["local _c = Kdec[C - _rkB + 1] if _c == ", ctx.n("noc"), " then _c = ", ctx.n("constv"), "(proto, C - _rkB) end R[A] = R[B][_c]"]),
        "GETUPVAL" => if ctx.shape_var & 8 != 0 { "local _v = upvals[B + 1][1] R[A] = _v".to_string() } else { "R[A] = upvals[B + 1][1]".to_string() },
        "SETUPVAL" => "upvals[B + 1][1] = R[A]".to_string(),
        "CLOSEUPVAL" => "local _j = A * 2 + B".to_string(),
        "PCALL" => "\n      local _count = top - B + 1\n      if _count < 0 then _count = 0 end\n      if A > B then\n        for i = _count, 1, -1 do R[A + i - 1] = R[B + i - 1] end\n      else\n        for i = 1, _count do R[A + i - 1] = R[B + i - 1] end\n      end\n      top = A + _count - 1".to_string(),
        "XPCALL" => "local _j = B - A".to_string(),
        "ITERPREP" => cat(&["\n      local _it = R[A]\n      local _itt = ", ctx.n("type"), "(_it)\n      if _itt == _eTy1 then\n        R[A] = ", ctx.n("next"), "\n        R[A + 1] = _it\n        R[A + 2] = nil\n      elseif _itt ~= _eTy2 then\n        local _mt = ", ctx.p("gm"), "(_it)\n        if _mt ~= nil and _mt[\"\\95\\95\\105\\116\\101\\114\"] ~= nil then\n          local _a, _b, _c = _mt[\"\\95\\95\\105\\116\\101\\114\"](_it)\n          R[A] = _a\n          R[A + 1] = _b\n          R[A + 2] = _c\n        end\n      end"]),
        "LOADKX" => ctx.loadk_body(),
        "EXTRAARG" => "local _j = C + A".to_string(),
        "FUSED_TEST_JMP" => cat(&["if (not R[A]) ~= (B == 0) then pc = pc + C ", &tick_back_c, " ", &chk, " end"]),
        "FUSED_EQ_JMP" => cat(&["\n      ", &ctx.next_c("_off"), "\n      ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), "\n      if (_b == _c) == (A ~= 0) then pc = pc + _off ", &tick_back_off, " ", &chk, " end"]),
        "FUSED_LT_JMP" => cat(&["\n      ", &ctx.next_c("_off"), "\n      ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), "\n      if (_b < _c) == (A ~= 0) then pc = pc + _off ", &tick_back_off, " ", &chk, " end"]),
        "FUSED_LE_JMP" => cat(&["\n      ", &ctx.next_c("_off"), "\n      ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), "\n      if (_b <= _c) == (A ~= 0) then pc = pc + _off ", &tick_back_off, " ", &chk, " end"]),
        "FUSED_TESTSET_JMP" => cat(&["\n      ", &ctx.next_c("_off"), "\n      local _v = R[B] if (not _v) == (C == 0) then R[A] = _v pc = pc + _off ", &tick_back_off, " ", &chk, " end"]),
        "FUSED_GGET" => cat(&[&ctx.next_a("_t"), " ", &ctx.const_fast("_n", "B"), " ", &ctx.global_get("_n"), " R[_t] = _g ", &ctx.rk_stmt("_c", "C"), " R[A] = _g[_c]"]),
        "FUSED_LOADKK" => cat(&[&ctx.next_a("_k2"), " ", &ctx.const_fast("_v", "B"), " R[A] = _v ", &ctx.const_fast("_w", "_k2"), " R[C] = _w"]),
        "FUSED_MOVE_MOVE" => cat(&["\n      ", &ctx.next_a("_d"), "\n      R[A] = R[B]\n      R[C] = R[_d]"]),
        "FUSED_SELF_CALL" => cat(&[&ctx.next_abc("_cb0", "_cc0", "_dest"), " local _c = Kdec[C - _rkB + 1] if _c == ", ctx.n("noc"), " then _c = ", ctx.n("constv"), "(proto, C - _rkB) end R[A] = R[B][_c] ", " top = ", ctx.n("dcl"), "(R, A, _cb0, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end"]),
        "FUSED_GGET_CALL" => cat(&[&ctx.next_abc("_cb0", "_cc0", "_dest"), " ", &ctx.const_fast("_n", "B"), " ", &ctx.global_get("_n"), " R[A] = _g ", " top = ", ctx.n("dcl"), "(R, A, _cb0, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end"]),
        "FUSED_LOADK_RET" => cat(&[&ctx.const_fast("_v", "B"), " ", &tick_sync, " ", &pool_release, " return _v"]),
        "FUSED_MOVE_RET" => cat(&["local _v = R[B] ", &tick_sync, " ", &pool_release, " return _v"]),
        "FUSED_LOADK_MOVE" => cat(&[&ctx.const_fast("_v", "B"), " R[C] = _v R[A] = _v"]),
        "FUSED_GETTABLE_MOVE" => cat(&[&ctx.next_a("_t"), " ", &ctx.rk_stmt("_c", "C"), " local _v = R[B][_c] R[_t] = _v R[A] = _v"]),
        "FUSED_ADD_MOVE" => ctx.bin_op_move(&"_b + _c".to_string()),
        "FUSED_SUB_MOVE" => ctx.bin_op_move(&"_b - _c".to_string()),
        "FUSED_MUL_MOVE" => ctx.bin_op_move(&"_b * _c".to_string()),
        "FUSED_DIV_MOVE" => ctx.bin_op_move(&"_b / _c".to_string()),
        "FUSED_MOD_MOVE" => ctx.bin_op_move(&"_b % _c".to_string()),
        "FUSED_POW_MOVE" => ctx.bin_op_move(&"_b ^ _c".to_string()),
        "FUSED_IDIV_MOVE" => ctx.bin_op_move(&cat(&[ctx.n("floor"), "(_b / _c)"])),
        "FUSED_UNM_MOVE" => "local _v = -R[B] R[C] = _v R[A] = _v".to_string(),
        "FUSED_NOT_MOVE" => "local _v = not R[B] R[C] = _v R[A] = _v".to_string(),
        "FUSED_LEN_MOVE" => "local _v = #R[B] R[C] = _v R[A] = _v".to_string(),
        "FUSED_GETTABLE_GETTABLE" => cat(&[&ctx.next_ab("_k2", "_t"), " ", &ctx.rk_stmt("_c", "C"), " local _v = R[B][_c] R[_t] = _v ", &ctx.rk_stmt("_d", "_k2"), " R[A] = _v[_d]"]),
        "FUSED_SETTABLE_SETTABLE" => cat(&[&ctx.next_abc("_a2", "_b2", "_c2"), " ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " R[A][_b] = _c ", &ctx.rk_stmt("_d", "_b2"), " ", &ctx.rk_stmt("_e", "_c2"), " R[_a2][_d] = _e"]),
        "FUSED_MUL_ADD" => cat(&[&ctx.next_ab("_e", "_t"), " ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " ", &ctx.rk_stmt("_d", "_e"), " local _p = _b * _c R[_t] = _p R[A] = _p + _d"]),
        "GETCELL" => if ctx.shape_var & 8 != 0 { "local _v = R[B][1] R[A] = _v".to_string() } else { "R[A] = R[B][1]".to_string() },
        "SETCELL" => "R[A][1] = R[B]".to_string(),
        "FUSED_GETUPVAL_MOVE" => "local _v = upvals[B + 1][1] R[C] = _v R[A] = _v".to_string(),
        "FUSED_GETCELL_MOVE" => "local _v = R[B][1] R[C] = _v R[A] = _v".to_string(),
        "FUSED_MUL_EQ_JMP" => cat(&["\n      ", &ctx.next_ab("_e", "_t"), "\n      ", &ctx.next_c("_off"), "\n      ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " ", &ctx.rk_stmt("_d", "_e"), "\n      local _p = _b * _c\n      R[_t] = _p\n      if (_p == _d) == (A ~= 0) then pc = pc + _off ", &tick_back_off, " ", &chk, " end"]),
        "FUSED_CALL_MOVE" => cat(&[&ctx.next_a("_dest"), " ", " top = ", ctx.n("dcl"), "(R, A, B, C, top) R[_dest] = R[A]"]),
        "GETTABLE_K" => if ctx.shape_var & 8 != 0 { cat(&[&ctx.const_fast("_c", "C"), " local _v = R[B][_c] R[A] = _v"]) } else { cat(&[&ctx.const_fast("_c", "C"), " R[A] = R[B][_c]"]) },
        "SETTABLE_KR" => cat(&[&ctx.const_fast("_b", "B"), " R[A][_b] = R[C]"]),
        "SETTABLE_KK" => if ctx.shape_var & 16 != 0 { cat(&[&ctx.const_fast("_c", "C"), " ", &ctx.const_fast("_b", "B"), " R[A][_b] = _c"]) } else { cat(&[&ctx.const_fast("_b", "B"), " ", &ctx.const_fast("_c", "C"), " R[A][_b] = _c"]) },
        "ADD_K" => ctx.arith_k(&"R[B] + _c".to_string()),
        "SUB_K" => ctx.arith_k(&"R[B] - _c".to_string()),
        "MUL_K" => ctx.arith_k(&"R[B] * _c".to_string()),
        "DIV_K" => ctx.arith_k(&"R[B] / _c".to_string()),
        "MOD_K" => ctx.arith_k(&"R[B] % _c".to_string()),
        "POW_K" => ctx.arith_k(&"R[B] ^ _c".to_string()),
        "IDIV_K" => ctx.arith_k(&cat(&[ctx.n("floor"), "(R[B] / _c)"])),
        "EQ_K" => ctx.cmp_k("=="),
        "LT_K" => ctx.cmp_k("<"),
        "LE_K" => ctx.cmp_k("<="),
        "FUSED_MOVE_CALL" => cat(&[&ctx.next_ab("_cc0", "_dest"), " R[A] = R[B] ", " top = ", ctx.n("dcl"), "(R, A, C, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end"]),
        "FUSED_GETUPVAL_CALL" => cat(&[&ctx.next_ab("_cc0", "_dest"), " R[A] = upvals[B + 1][1] ", " top = ", ctx.n("dcl"), "(R, A, C, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end"]),
        "FUSED_GETCELL_CALL" => cat(&[&ctx.next_ab("_cc0", "_dest"), " R[A] = R[B][1] ", " top = ", ctx.n("dcl"), "(R, A, C, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end"]),
        "FUSED_GETTABLE_CALL" => cat(&[&ctx.next_abc("_cb0", "_cc0", "_dest"), " ", &ctx.rk_stmt("_c", "C"), " R[A] = R[B][_c] ", " top = ", ctx.n("dcl"), "(R, A, _cb0, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end"]),
        "FUSED_BINOP_RET" => cat(&[&ctx.next_a("_kind"), " ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " ", &ctx.binop_stmt("_v", "_kind", "_b", "_c"), " ", &tick_sync, " ", &pool_release, " return _v"]),
        "FUSED_GETTABLE_BINOP" => cat(&["\n      ", &ctx.next_abc("_e", "_t", "_kind"), "\n      ", &ctx.rk_stmt("_c", "C"), "\n      local _p = R[B][_c]\n      if _t > 0 then R[_t - 1] = _p end\n      ", &ctx.rk_stmt("_d", "_e"), "\n      ", &load_binop_tail]),
        "FUSED_GETUPVAL_BINOP" => cat(&["\n      ", &ctx.next_ab("_t", "_kind"), "\n      local _p = upvals[B + 1][1]\n      if _t > 0 then R[_t - 1] = _p end\n      ", &ctx.rk_stmt("_d", "C"), "\n      ", &load_binop_tail]),
        "FUSED_GETCELL_BINOP" => cat(&["\n      ", &ctx.next_ab("_t", "_kind"), "\n      local _p = R[B][1]\n      if _t > 0 then R[_t - 1] = _p end\n      ", &ctx.rk_stmt("_d", "C"), "\n      ", &load_binop_tail]),
        "FUSED_BINOP_BINOP" => cat(&["\n      ", &ctx.next_abc("_e", "_t", "_kind"), "\n      ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), "\n      ", &ctx.binop_stmt("_p", "_kind % 8", "_b", "_c"), "\n      if _t > 0 then R[_t - 1] = _p end\n      ", &ctx.rk_stmt("_d", "_e"), "\n      local _k2 = ", ctx.n("floor"), "(_kind / 8) % 8\n      local _x, _y\n      if _kind >= 128 then _x, _y = _p, _p elseif _kind >= 64 then _x, _y = _d, _p else _x, _y = _p, _d end\n      ", &ctx.binop_stmt("_v", "_k2", "_x", "_y"), "\n      R[A] = _v"]),
        "FUSED_GGET_TABLE_CALL" => cat(&["\n      ", &ctx.next_abc("_cb0", "_cc0", "_t"), "\n      ", &ctx.const_fast("_n", "B"), " ", &ctx.global_get("_n"), "\n      if _t > 0 then R[_t - 1] = _g end\n      ", &ctx.rk_stmt("_c", "C"), "\n      R[A] = _g[_c]\n      ", " top = ", ctx.n("dcl"), "(R, A, _cb0, _cc0, top)"]),
        "FUSED_BINOP_FORLOOP" => cat(&["\n      ", &ctx.next_abc("_fb", "_kind", "_off"), "\n      ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), "\n      ", &ctx.binop_stmt("_v", "_kind", "_b", "_c"), "\n      R[A] = _v\n      local _step = R[_fb + 2]\n      local _idx = R[_fb] + _step\n      R[_fb] = _idx\n      if (_step > 0 and _idx <= R[_fb + 1]) or (_step <= 0 and _idx >= R[_fb + 1]) then\n        R[_fb + 3] = _idx\n        pc = pc + _off ", &tick_back_off, " ", &chk, "\n      end"]),
        "FUSED_BINOP_JMP" => cat(&[&ctx.next_abc("_kind", "_x", "_off"), " ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " ", &ctx.binop_stmt("_v", "_kind", "_b", "_c"), " R[A] = _v pc = pc + _off ", &tick_back_off, " ", &chk]),
        "FUSED_MOVE_JMP" => cat(&["R[A] = R[B] pc = pc + C ", &tick_back_c, " ", &chk]),
        "FUSED_SETTABLE_JMP" => cat(&[&ctx.next_c("_off"), " ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " R[A][_b] = _c pc = pc + _off ", &tick_back_off, " ", &chk]),
        "FUSED_CALL_JMP" => cat(&[&ctx.next_c("_off"), " ", " top = ", ctx.n("dcl"), "(R, A, B, C, top) pc = pc + _off ", &tick_back_off, " ", &chk]),
        "FUSED_NEWTABLE_SETTABLE" => cat(&["R[A] = {} ", &ctx.rk_stmt("_b", "B"), " ", &ctx.rk_stmt("_c", "C"), " R[A][_b] = _c"]),
        "FUSED_MOVE_SELF_CALL" => cat(&["\n      ", &ctx.next_abc("_cb0", "_cc0", "_dest"), "\n      local _c = Kdec[C - _rkB + 1] if _c == ", ctx.n("noc"), " then _c = ", ctx.n("constv"), "(proto, C - _rkB) end\n      R[A + 1] = R[B]\n      R[A] = R[B][_c]\n      ", " top = ", ctx.n("dcl"), "(R, A, _cb0, _cc0, top)\n      if _dest > 0 then R[_dest - 1] = R[A] end"]),
            _ => String::new(),
        }
    }
    fn handler_body(&self, op_name: &str, cold: bool, wrap_prob: f64) -> String {
        let mut body = self.handler(op_name);
        if body.is_empty() {
            body = format!(
                "local _j = A + B * {} + C",
                1 + (reg_op(op_name).unwrap_or(0) % 7)
            );
        }
        if cold && self.rng_next() < wrap_prob {
            body = format!("do {} end", body);
        }
        body
    }

    fn enc_name(&self, s: &str) -> String {
        let salt = (self.rng_next() * 256.0) as i64;
        let p = (salt * self.cf_a + self.cf_b) % 256;
        let q = (salt * self.cf_c + self.cf_d) % 256;
        let mut prev = (salt * self.cf_e + self.cf_f) % 256;
        let mut out: Vec<i64> = vec![(salt * self.hdr_mul + self.hdr_add) % 256];
        for (idx, ch) in s.chars().enumerate() {
            let i = idx as i64 + 1;
            let ks = (p * i * i + q * i + prev) % 256;
            let enc = (ch as i64 + ks) % 256;
            out.push(enc);
            prev = enc;
        }
        format!("{{{}}}", join_nums(&out, ","))
    }
    fn share_exprs(&self, arr: &[i64]) -> String {
        arr.iter()
            .map(|v| {
                let a = 1 + (self.rng_next() * 200.0) as i64;
                format!("({} % 256)", v + a * 256)
            })
            .collect::<Vec<_>>()
            .join(",")
    }
    fn qr_call(&self, a: usize, b: usize, c: usize, d: usize) -> String {
        let m: FastMap<&str, i64> = [
            ("a", self.ch_perm[a - 1]),
            ("b", self.ch_perm[b - 1]),
            ("c", self.ch_perm[c - 1]),
            ("d", self.ch_perm[d - 1]),
        ]
        .into_iter()
        .collect();
        let args: Vec<String> = self
            .qr_order
            .iter()
            .map(|k| m[k.as_str()].to_string())
            .collect();
        format!("_qr({})", args.join(", "))
    }
}

fn ch_consts_expr(ctx: &Ctx, ch_consts: &[(u32, u32)]) -> String {
    ch_consts
        .iter()
        .map(|(a, b)| format!("{}({}, {})", ctx.n("bxor"), a, b))
        .collect::<Vec<_>>()
        .join(", ")
}

enum OpFreq {
    Arr(Vec<f64>),
    Obj(FastMap<String, f64>),
}
impl OpFreq {
    fn keys_len(&self) -> usize {
        match self {
            OpFreq::Arr(v) => v.len(),
            OpFreq::Obj(m) => m.len(),
        }
    }
    fn get(&self, canon: usize) -> f64 {
        match self {
            OpFreq::Arr(v) => v.get(canon).copied().unwrap_or(0.0),
            OpFreq::Obj(m) => m.get(&canon.to_string()).copied().unwrap_or(0.0),
        }
    }
    fn total(&self) -> f64 {
        match self {
            OpFreq::Arr(v) => v.iter().sum(),
            OpFreq::Obj(m) => m.values().sum(),
        }
    }
}

struct TreeNode {
    state: i64,
    w: f64,
    body: String,
}

fn tree_cost(weights: &[f64]) -> f64 {
    let n = weights.len();
    if n <= 1 {
        return 0.0;
    }
    let mut prefix = vec![0.0; n + 1];
    for (i, w) in weights.iter().enumerate() {
        prefix[i + 1] = prefix[i] + w;
    }
    let mut cost = vec![vec![0.0f64; n]; n];
    let mut root = vec![vec![0usize; n]; n];
    for i in 0..n {
        root[i][i] = i;
    }
    for len in 2..=n {
        for lo in 0..=(n - len) {
            let hi = lo + len - 1;
            let mut best = f64::INFINITY;
            let mut best_k = lo;
            let k_lo = root[lo][hi - 1];
            let k_hi = root[lo + 1][hi].min(hi - 1);
            for k in k_lo..=k_hi {
                let c = cost[lo][k] + cost[k + 1][hi];
                if c < best {
                    best = c;
                    best_k = k;
                }
            }
            cost[lo][hi] = (prefix[hi + 1] - prefix[lo]) + best;
            root[lo][hi] = best_k;
        }
    }
    cost[0][n - 1]
}

fn build_tree(nodes: &[TreeNode]) -> String {
    if nodes.len() == 1 {
        return nodes[0].body.clone();
    }
    let n = nodes.len();
    let mut prefix = vec![0.0; n + 1];
    for (i, nd) in nodes.iter().enumerate() {
        prefix[i + 1] = prefix[i] + nd.w;
    }
    let mut cost = vec![vec![0.0f64; n]; n];
    let mut split = vec![vec![0usize; n]; n];
    for i in 0..n {
        split[i][i] = i;
    }
    for len in 2..=n {
        for lo in 0..=(n - len) {
            let hi = lo + len - 1;
            let mut best = f64::INFINITY;
            let mut best_k = lo;
            let k_lo = split[lo][hi - 1];
            let k_hi = split[lo + 1][hi].min(hi - 1);
            for k in k_lo..=k_hi {
                let c = cost[lo][k] + cost[k + 1][hi];
                if c < best {
                    best = c;
                    best_k = k;
                }
            }
            cost[lo][hi] = (prefix[hi + 1] - prefix[lo]) + best;
            split[lo][hi] = best_k;
        }
    }
    fn emit(nodes: &[TreeNode], split: &[Vec<usize>], lo: usize, hi: usize) -> String {
        if lo == hi {
            return nodes[lo].body.clone();
        }
        let k = split[lo][hi];
        format!(
            "if st < {} then {} else {} end",
            nodes[k + 1].state,
            emit(nodes, split, lo, k),
            emit(nodes, split, k + 1, hi)
        )
    }
    emit(nodes, &split, 0, n - 1)
}

pub fn build_runtime(params: &Value) -> Value {
    let blob = get(params, "blob")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();
    let blob_len = get(params, "blobLen")
        .and_then(|v| v.as_f64())
        .unwrap_or(0.0) as i64;
    let checksum = js_u32(get(params, "checksum"));
    let byte_arr = |k: &str| -> Vec<i64> {
        get(params, k)
            .and_then(|v| v.as_array())
            .map(|a| a.iter().map(|x| x.as_f64().unwrap_or(0.0) as i64).collect())
            .unwrap_or_default()
    };
    let masked_key = byte_arr("maskedKey");
    let nonce = byte_arr("nonce");
    let seed = js_u32(get(params, "seed"));
    let mut op_id = byte_arr("opId");
    if op_id.is_empty() {
        op_id = (0..ALL_OPS.len() as i64).collect();
    }
    let stream_cipher = truthy(get(params, "streamCipher"));
    let string_encoding = truthy(get(params, "stringEncoding"));
    let executor_globals = truthy(get(params, "executorGlobals"));
    let at_mix = truthy(get(params, "atMix"));
    let has_delta_pad = truthy(get(params, "hasDeltaPad"));
    let diag = truthy(get(params, "diag"));
    let debug_trace = truthy(get(params, "debugTrace"));
    let external = truthy(get(params, "external"));
    let strict_env = truthy(get(params, "strictEnv"));
    let expected_chash = js_u32(get(params, "expectedChash"));
    let context_bound = truthy(get(params, "contextBound"));
    let fmt2 = truthy(get(params, "fmt2"));
    let fmt3 = truthy(get(params, "fmt3"));
    let static_env_false = matches!(get(params, "staticEnv"), Some(Value::Bool(false)));
    let op_freq: Option<OpFreq> = match get(params, "opFreq") {
        Some(Value::Array(a)) => Some(OpFreq::Arr(
            a.iter().map(|x| x.as_f64().unwrap_or(0.0)).collect(),
        )),
        Some(Value::Object(o)) => Some(OpFreq::Obj(
            o.iter()
                .map(|(k, v)| (k.clone(), v.as_f64().unwrap_or(0.0)))
                .collect(),
        )),
        _ => None,
    };
    let mut rng = if let Some(s) = get(params, "_rngState").or_else(|| get(params, "rngState")) {
        let mut r = Rng::new(Some(1));
        r.set_state(js_u32(Some(s)));
        r
    } else if let Some(s) = get(params, "rngSeed") {
        Rng::new(Some(js_u32(Some(s))))
    } else {
        Rng::new(Some(seed ^ 0x5eed))
    };

    let seed_expr: &str = if external { "_seed" } else { "_sd0" };
    let seed_mod_expr = format!("{} % 1024", seed_expr);

    let dispatch_shape = (rng.next_f64() * 5.0) as i64;

    let disp_mul = [1i64, 3, 5, 7][(rng.next_f64() * 4.0) as usize];
    let disp_add = (rng.next_f64() * 100000.0) as i64;
    let tramp_shape = (rng.next_f64() * 3.0) as i64;
    let pool_strategy = (rng.next_f64() * 3.0) as i64;
    let operand_arith = rng.next_f64() < 0.4;
    let tick_cap = [32i64, 64, 128][(rng.next_f64() * 3.0) as usize];
    let decoy_count = 16 + (rng.next_f64() * 25.0) as i64;
    let wrap_prob = [0.0f64, 0.3, 0.45, 0.6][(rng.next_f64() * 4.0) as usize];

    let shape_var = (rng.next_f64() * 64.0) as i64;

    let disp_xor = ((disp_add ^ 0x5eed) * 40503) % 8388608;

    let mut ctx = Ctx {
        rng: RefCell::new(rng),
        used_names: RefCell::new(FastSet::default()),
        n_map: FastMap::default(),
        p_map: FastMap::default(),
        stream_cipher,
        operand_arith,
        shape_var,
        pool_strategy,
        chk: String::new(),
        tick_sync: String::new(),
        tick_back_c: String::new(),
        tick_back_off: String::new(),
        pool_thresh: [64i64, 96, 128][pool_strategy as usize],
        pool_release: String::new(),
        seed_mod_expr: seed_mod_expr.clone(),
        eo_fallback: if external {
            "_eo".to_string()
        } else {
            op_id[reg_op("EXTRAARG").unwrap()].to_string()
        },
        vmc_ctor: String::new(),
        load_binop_tail: String::new(),
        hdr_mul: 0,
        hdr_inv: 1,
        hdr_add: 0,
        cf_a: 0,
        cf_b: 0,
        cf_c: 0,
        cf_d: 0,
        cf_e: 0,
        cf_f: 0,
        ch_perm: Vec::new(),
        qr_order: Vec::new(),
    };

    for hint in [
        "env", "genv", "getg", "setg", "sink", "delta", "pack", "unpack", "byte",
        "char", "sub", "concat", "floor", "bxor", "band", "lrot", "type", "tostr",
        "tonum", "pcall", "error", "select", "pairs", "ipairs", "next", "rawget",
        "blob", "key", "nonce", "plain", "protos", "run", "tick", "handlers",
        "constv", "rk", "reader", "pos", "data", "chacha", "lz", "b85", "fnv",
        "guard", "chash", "sinkc", "deltac", "exec", "rargs", "vmc", "pool",
        "noc", "gtk", "sdl", "dcl", "pgt", "rn0", "rn3", "gcache", "se",
    ] {
        let nm = ctx.gen_name(&hint[..2]);
        ctx.n_map.insert(hint.to_string(), nm);
    }
    for hint in [
        "dn", "rs", "rm", "ch", "ev", "gv", "sl", "tl", "ml", "bl", "dl", "cl",
        "ol", "bo", "bn", "ls", "rs2", "ip", "gm", "sm", "tc", "tcl", "hg", "mx",
    ] {
        let nm = ctx.gen_name(&hint[..2]);
        ctx.p_map.insert(hint.to_string(), nm);
    }
    let diag_prelude = if diag {
        "local _dgT0 = os.clock()\nlocal _dgLast = _dgT0\nlocal function _dg(m) local _n = os.clock() print(\"[SKDIAG] \" .. m .. \" \" .. string.format(\"%.3f\", _n - _dgLast) .. \" total \" .. string.format(\"%.3f\", _n - _dgT0)) _dgLast = _n end\n".to_string()
    } else {
        String::new()
    };

    let tick_charge = (tick_cap / 16).to_string();
    ctx.tick_sync = cat(&[
        ctx.n("tick"), "=", ctx.n("tick"), "+", &tick_charge, " if ", ctx.n("tick"),
        ">=16384 then ", ctx.n("tick"), "=", ctx.n("tick"), "-16384 ",
        ctx.n("gtk"), "() end",
    ]);
    ctx.tick_back_c = cat(&[
        "if C<0 then ", ctx.n("tick"), "=", ctx.n("tick"), "+", &tick_charge,
        " if ", ctx.n("tick"), ">=16384 then ", ctx.n("tick"), "=", ctx.n("tick"),
        "-16384 ", ctx.n("gtk"), "() end end",
    ]);
    ctx.tick_back_off = cat(&[
        "if _off<0 then ", ctx.n("tick"), "=", ctx.n("tick"), "+", &tick_charge,
        " if ", ctx.n("tick"), ">=16384 then ", ctx.n("tick"), "=", ctx.n("tick"),
        "-16384 ", ctx.n("gtk"), "() end end",
    ]);
    ctx.pool_release = cat(&[
        "if _mr <= ", &ctx.pool_thresh.to_string(),
        " and _poolN < 64 then _clearR(R) _poolN = _poolN + 1 ",
        ctx.n("pool"), "[_poolN] = R end",
    ]);

    ctx.load_binop_tail = cat(&["\n      local _k = _kind % 8\n      local _x, _y\n      if _kind >= 16 then _x, _y = _p, _p elseif _kind >= 8 then _x, _y = _d, _p else _x, _y = _p, _d end\n      if _k == 7 then R[A] = _x[_y] else ", &ctx.binop_stmt("_v", "_k", "_x", "_y"), " R[A] = _v end"]);

    let perm_of = |ctx: &Ctx, n: usize| -> (Vec<usize>, Vec<usize>) {
        let mut order: Vec<usize> = (1..=n).collect();
        let mut i = order.len() as i64 - 1;
        while i > 0 {
            let j = (ctx.rng_next() * ((i + 1) as f64)) as usize;
            order.swap(i as usize, j);
            i -= 1;
        }
        let mut map = vec![0usize; n + 1];
        for (idx, old) in order.iter().enumerate() {
            map[*old] = idx + 1;
        }
        (order, map)
    };
    let (frame_order, frame_map) = perm_of(&ctx, 16);
    let (vmc_order, vmc_map) = perm_of(&ctx, 6);
    let frame_elems = [
        "_proto.cOp", "_proto.cA", "_proto.cB", "_proto.cC", "_proto.K",
        "_proto.Kdec", "_proto.maxRegs", "_proto.minB", "_proto.minC",
        "_proto._mod", "_proto._s0", "_proto._k0", "_proto._k1", "_proto._k2",
        "_proto.nParams", "_proto.id",
    ];
    let frame_ctor = format!(
        "{{ {} }}",
        frame_order
            .iter()
            .map(|old| frame_elems[old - 1])
            .collect::<Vec<_>>()
            .join(", ")
    );
    let vmc_elems = [
        "_child", "_ups", "_child.usesVararg", "_child.nParams",
        "_child.maxRegs", "_fr",
    ];
    ctx.vmc_ctor = format!(
        "{{ {} }}",
        vmc_order
            .iter()
            .map(|old| vmc_elems[old - 1])
            .collect::<Vec<_>>()
            .join(", ")
    );

    let shuffle = |ctx: &Ctx, arr: &[&str]| -> Vec<String> {
        let mut a: Vec<String> = arr.iter().map(|s| s.to_string()).collect();
        let mut i = a.len() as i64 - 1;
        while i > 0 {
            let j = (ctx.rng_next() * ((i + 1) as f64)) as usize;
            a.swap(i as usize, j);
            i -= 1;
        }
        a
    };
    let ordered_ops: Vec<String> = if let Some(of) = &op_freq {
        if of.keys_len() > 0 {
            let total = of.total();
            let mut bands: [Vec<String>; 5] = Default::default();
            for op_name in ALL_OPS {
                let ratio = of.get(reg_op(op_name).unwrap()) / total;
                let band = if ratio >= 0.05 {
                    0
                } else if ratio >= 0.01 {
                    1
                } else if ratio >= 0.002 {
                    2
                } else if ratio >= 0.0004 {
                    3
                } else {
                    4
                };
                bands[band].push(op_name.to_string());
            }

            for band in bands.iter_mut().take(3) {
                let mut keyed: Vec<(String, f64)> = band
                    .iter()
                    .map(|op_name| {
                        (
                            op_name.clone(),
                            of.get(reg_op(op_name).unwrap())
                                * (0.8 + 0.4 * ctx.rng_next()),
                        )
                    })
                    .collect();
                keyed.sort_by(|a, b| {
                    b.1.partial_cmp(&a.1).unwrap_or(std::cmp::Ordering::Equal)
                });
                *band = keyed.into_iter().map(|e| e.0).collect();
            }
            let b3: Vec<&str> = bands[3].iter().map(|s| s.as_str()).collect();
            let b4: Vec<&str> = bands[4].iter().map(|s| s.as_str()).collect();
            let s3 = shuffle(&ctx, &b3);
            let s4 = shuffle(&ctx, &b4);
            let mut out = Vec::new();
            out.extend(bands[0].iter().cloned());
            out.extend(bands[1].iter().cloned());
            out.extend(bands[2].iter().cloned());
            out.extend(s3);
            out.extend(s4);
            out
        } else {
            Vec::new()
        }
    } else {
        Vec::new()
    };
    let ordered_ops: Vec<String> = if ordered_ops.is_empty() {
        let hot_ops = [
            "MOVE", "LOADK", "GETTABLE", "CALL", "ADD", "JMP", "TEST", "RETURN",
            "GETGLOBAL", "SETTABLE", "FUSED_TEST_JMP", "FUSED_EQ_JMP",
            "FUSED_LT_JMP", "FUSED_LE_JMP", "FORLOOP", "LOADNIL", "NEWTABLE",
            "CLOSURE",
        ];
        let rest_ops: Vec<&str> = ALL_OPS
            .iter()
            .filter(|o| !hot_ops.contains(o))
            .copied()
            .collect();
        let mut out = shuffle(&ctx, &hot_ops);
        out.extend(shuffle(&ctx, &rest_ops));
        out
    } else {
        ordered_ops
    };

    let mut hot_k = 4usize;
    if let Some(of) = &op_freq {
        if of.keys_len() > 0 {
            let mut best_cost = f64::INFINITY;
            let ordered_w: Vec<f64> = ordered_ops
                .iter()
                .map(|op_name| of.get(reg_op(op_name).unwrap()))
                .collect();
            for k in 1..=10usize {
                let mut cold: Vec<(i64, f64)> = ordered_ops[k..]
                    .iter()
                    .map(|op_name| {
                        let canon = reg_op(op_name).unwrap();
                        let w = of.get(canon);
                        (op_id[canon], if w == 0.0 { 1.0 } else { w })
                    })
                    .collect();
                cold.sort_by_key(|c| c.0);
                let weights: Vec<f64> = cold.iter().map(|c| c.1).collect();
                let mut total = tree_cost(&weights);
                for (i, w) in ordered_w.iter().enumerate() {
                    total += w * (if i < k { i + 1 } else { k + 1 }) as f64;
                }
                if total < best_cost {
                    best_cost = total;
                    hot_k = k;
                }
            }
        }
    }
    let hot_dispatch_ops: Vec<String> = ordered_ops[..hot_k].to_vec();
    let mut cold_ops: Vec<(String, i64, f64)> = ordered_ops[hot_k..]
        .iter()
        .map(|op_name| {
            let canon = reg_op(op_name).unwrap();
            let w = op_freq.as_ref().map(|of| of.get(canon)).unwrap_or(0.0);
            (
                op_name.clone(),
                op_id[canon],
                if w == 0.0 { 1.0 } else { w },
            )
        })
        .collect();
    cold_ops.sort_by_key(|c| c.1);

    let st_seed_raw = (ctx.rng_next() * 4294967296.0) as u64 as u32;
    let st_seed = if st_seed_raw == 0 { 0x1234567 } else { st_seed_raw };
    let mut st_state = st_seed;
    let mut used_states: FastSet<i64> = FastSet::default();
    let next_state = |st_state: &mut u32, used: &mut FastSet<i64>| -> i64 {
        loop {
            *st_state = xs32(*st_state);
            let st = 100000 + (*st_state % 900000) as i64;
            if !used.contains(&st) {
                used.insert(st);
                return st;
            }
        }
    };
    let mut state_by_canon: Vec<i64> = Vec::new();
    for _ in 0..ALL_OPS.len() {
        state_by_canon.push(next_state(&mut st_state, &mut used_states));
    }
    let decoy_bodies: Vec<String> = vec![
"R[A] = R[B]".to_string(),
"local _j = R[B] + R[C] R[A] = _j".to_string(),
"local _j = R[B] * R[C] R[A] = _j".to_string(),
"R[A] = {}".to_string(),
"if R[A] then pc = pc + 1 end".to_string(),
"local _j = #R[B] R[A] = _j".to_string(),
"R[A] = not R[B]".to_string(),
"local _j = R[B][R[C]] R[A] = _j".to_string(),
"R[A] = -R[B]".to_string(),
"local _j = R[B] .. R[C] R[A] = _j".to_string(),
"R[A] = R[B] + 1".to_string(),
"if R[B] == nil then R[A] = 0 end".to_string(),
"local _j = R[B] + 0 R[A] = _j".to_string(),
"R[A] = R[B] == R[C]".to_string(),
"local _j = R[B] % 2 R[A] = _j".to_string(),
"if R[A] ~= nil then R[A] = R[B] end".to_string(),
"local _j = 0 for i = B, C do _j = _j + i end R[A] = _j".to_string(),
"if top > A then R[A] = R[top] else R[A] = R[B] end".to_string(),
"local _j = R[B] if _j ~= nil then R[A] = _j[C] else R[A] = nil end".to_string(),
"R[A] = R[B] R[A + 1] = R[C] if R[A] == R[A + 1] then pc = pc + 0 end".to_string(),
"local _j = { R[B], R[C] } R[A] = _j[1] top = top".to_string(),
"if R[A] then R[B] = R[C] else R[C] = R[B] end".to_string(),
    ];
    let mut cold_nodes: Vec<TreeNode> = cold_ops
        .iter()
        .map(|(op_name, _, w)| TreeNode {
            state: (state_by_canon[reg_op(op_name).unwrap()] * disp_mul + disp_add) ^ disp_xor,
            w: *w,
            body: ctx.handler_body(op_name, true, wrap_prob),
        })
        .collect();
    let mut decoy_states: Vec<i64> = Vec::new();
    for _ in 0..decoy_count {
        let st = (next_state(&mut st_state, &mut used_states) * disp_mul + disp_add) ^ disp_xor;
        decoy_states.push(st);
        let body = decoy_bodies[ctx.rng_int(decoy_bodies.len())].clone();
        cold_nodes.push(TreeNode { state: st, w: 1.0, body });
    }
    cold_nodes.sort_by_key(|nd| nd.state);

    let bucket_mod: i64 = [2, 4, 0, 3, 5][dispatch_shape as usize];
    let bucket_by_quotient = disp_add % 2 == 0;
    let bucket_key = |st: i64| -> i64 {
        if bucket_by_quotient {
            (st / bucket_mod) % bucket_mod
        } else {
            st % bucket_mod
        }
    };
    let bucket_key_src = if bucket_by_quotient {
        format!("((st - st % {}) / {}) % {}", bucket_mod, bucket_mod, bucket_mod)
    } else {
        format!("st % {}", bucket_mod)
    };
    let cold_dispatch = if bucket_mod > 0 {
        let buckets: Vec<Vec<TreeNode>> = (0..bucket_mod)
            .map(|m| {
                cold_nodes
                    .iter()
                    .filter(|nd| bucket_key(nd.state) == m)
                    .map(|nd| TreeNode { state: nd.state, w: nd.w, body: nd.body.clone() })
                    .collect()
            })
            .collect();
        if buckets.iter().all(|b| !b.is_empty()) {

            let mut bucket_order: Vec<usize> = (0..buckets.len()).collect();
            let mut i = bucket_order.len() as i64 - 1;
            while i > 0 {
                let j = (ctx.rng_next() * ((i + 1) as f64)) as usize;
                bucket_order.swap(i as usize, j);
                i -= 1;
            }
            bucket_order
                .iter()
                .enumerate()
                .map(|(pos, &m)| {
                    let b = &buckets[m];
                    if pos == bucket_order.len() - 1 {
                        format!("else {} end", build_tree(b))
                    } else if pos == 0 {
                        format!("if {} == {} then {}", bucket_key_src, m, build_tree(b))
                    } else {
                        format!("elseif {} == {} then {}", bucket_key_src, m, build_tree(b))
                    }
                })
                .collect::<Vec<_>>()
                .join(" ")
        } else {
            build_tree(&cold_nodes)
        }
    } else {
        build_tree(&cold_nodes)
    };
    let hot_branches: Vec<String> = hot_dispatch_ops
        .iter()
        .map(|op_name| {
            format!(
                "st == {} then {}",
                (state_by_canon[reg_op(op_name).unwrap()] * disp_mul + disp_add) ^ disp_xor,
                ctx.handler_body(op_name, false, wrap_prob)
            )
        })
        .collect();

    let dispatch = hot_branches
        .iter()
        .enumerate()
        .map(|(i, branch)| format!("{} {}", if i == 0 { "if" } else { "elseif" }, branch))
        .collect::<Vec<_>>()
        .join("\n      ")
        + &format!("\n      elseif st == nil then {}(7919)", ctx.n("error"))
        + &format!("\n      else {}", cold_dispatch);

    let tramp_src = [
        cat(&[
            ctx.n("rn0"),
            " = function(proto, upvals, _fr)\n",
            "  _fr = _fr or _mat(proto)\n",
            "  return ",
            ctx.n("exec"),
            "(proto, upvals, ",
            ctx.n("pgt"),
            "(_fr[7]), _empty, -1, _fr)\n",
            "end\n",
            ctx.n("rn3"),
            " = function(proto, upvals, _fr, _a, _b, _c)\n",
            "  _fr = _fr or _mat(proto)\n",
            "  local R = ",
            ctx.n("pgt"),
            "(_fr[7])\n",
            "  R[0] = _a\n",
            "  R[1] = _b\n",
            "  R[2] = _c\n",
            "  return ",
            ctx.n("exec"),
            "(proto, upvals, R, _empty, _fr[15] - 1, _fr)\n",
            "end",
        ]),
        cat(&[
            ctx.n("rn0"),
            " = function(proto, upvals, _fr)\n",
            "  _fr = _fr or _mat(proto)\n",
            "  local R = ",
            ctx.n("pgt"),
            "(proto.maxRegs)\n",
            "  return ",
            ctx.n("exec"),
            "(proto, upvals, R, _empty, -1, _fr)\n",
            "end\n",
            ctx.n("rn3"),
            " = function(proto, upvals, _fr, _a, _b, _c)\n",
            "  _fr = _fr or _mat(proto)\n",
            "  local R = ",
            ctx.n("pgt"),
            "(proto.maxRegs)\n",
            "  R[0], R[1], R[2] = _a, _b, _c\n",
            "  return ",
            ctx.n("exec"),
            "(proto, upvals, R, _empty, proto.nParams - 1, _fr)\n",
            "end",
        ]),
        cat(&[
            ctx.n("rn0"),
            " = function(proto, upvals, _fr)\n",
            "  local R = ",
            ctx.n("pgt"),
            "(proto.maxRegs)\n",
            "  return ",
            ctx.n("exec"),
            "(proto, upvals, R, _empty, -1, _fr or proto._frame)\n",
            "end\n",
            ctx.n("rn3"),
            " = function(proto, upvals, _fr, _a, _b, _c)\n",
            "  local R = ",
            ctx.n("pgt"),
            "(proto.maxRegs)\n",
            "  local _args = { _a, _b, _c }\n",
            "  for i = 1, 3 do R[i - 1] = _args[i] end\n",
            "  return ",
            ctx.n("exec"),
            "(proto, upvals, R, _empty, proto.nParams - 1, _fr or proto._frame)\n",
            "end",
        ]),
    ][tramp_shape as usize]
        .clone();

    let str_dec_src = |nm: &str, variant: i64| -> String {
        let d_byte = |pos_expr: &str| -> String {
            if variant == 0 {
                cat(&[ctx.n("floor"), "(_d / 256 ^ ((", pos_expr, ") % 4)) % 256"])
            } else if variant == 1 {
                cat(&["_db[((", pos_expr, ") % 4) + 1]"])
            } else {
                cat(&[ctx.n("floor"), "(_d / _dpw[(", pos_expr, ") % 4 + 1]) % 256"])
            }
        };
        let prelude = if variant == 1 {
            cat(&[
                "local _db = { _d % 256, ", ctx.n("floor"),
                "(_d / 256) % 256, ", ctx.n("floor"),
                "(_d / 65536) % 256, ", ctx.n("floor"),
                "(_d / 16777216) % 256 }",
            ])
        } else if variant == 2 {
            "local _dpw = { 1, 256, 65536, 16777216 }".to_string()
        } else {
            "local _db = nil".to_string()
        };
        cat(&[
            "\n",
            "local function ",
            nm,
            "(proto, _idx, _entry, _d, _isUser)\n",
            "  ",
            &prelude,
            "\n",
            "  local _raw = _entry.raw\n",
            "  local _len = _entry.len\n",
            "  local _tag = _entry.tag\n",
            "  local _decoded\n",
            "  if _tag == 7 then\n",
            "    local _bytes = _decChunk(proto, _idx, _raw, 0, _len, 0)\n",
            "    if _d ~= 0 and ",
            (if at_mix { "(_isUser or _tamper ~= 0)" } else { "true" }),
            " then\n",
            "      for i = 1, _len do\n",
            "        _bytes[i] = ",
            ctx.n("bxor"),
            "(_bytes[i], ",
            &d_byte("i - 1"),
            ")\n",
            "      end\n",
            "    end\n",
            "    _decoded = _bytesStr(_bytes)\n",
            "  else\n",
            "    local _nChunks = ",
            ctx.n("floor"),
            "((_len + 63) / 64)\n",
            "    local _permChunks = _chunkPerm(_nChunks, proto, _idx)\n",
            "    local _parts = {}\n",
            "    local _off = 0\n",
            "    for _sIdx = 1, _nChunks do\n",
            "      local _orig = _permChunks[_sIdx]\n",
            "      local _clen = _len - _orig * 64\n",
            "      if _clen > 64 then _clen = 64 end\n",
            "      local _bytes = _decChunk(proto, _idx, _raw, _off, _clen, _orig)\n",
            "      _off = _off + _clen\n",
            "      if _d ~= 0 and ",
            (if at_mix { "(_isUser or _tamper ~= 0)" } else { "true" }),
            " then\n",
            "        for i = 1, _clen do\n",
            "          _bytes[i] = ",
            ctx.n("bxor"),
            "(_bytes[i], ",
            &d_byte("_orig * 64 + i - 1"),
            ")\n",
            "        end\n",
            "      end\n",
            "      _parts[_orig + 1] = _bytesStr(_bytes)\n",
            "    end\n",
            "    _decoded = ",
            ctx.n("concat"),
            "(_parts)\n",
            "  end\n",
            "  if _d == ",
            ctx.n("deltac"),
            " and _tamper == 0 and _hb == 0 then proto.Kdec[_idx + 1] = _decoded end\n",
            "  return _decoded\n",
            "end",
        ])
    };
    let str_dec_all = format!(
        "{}\n{}\n{}\n",
        str_dec_src("_sdecA", 0),
        str_dec_src("_sdecB", 1),
        str_dec_src("_sdecC", 2)
    );

    let ks_byte = |i: usize| -> i64 {
        let mut state = seed ^ 0x5eed1234;
        if state == 0 {
            state = 0x1234567;
        }
        let idx = (i * 7) % 1024;
        for _ in 0..=idx {
            state = xs32(state);
        }
        (state & 255) as i64
    };
    let share_pair = |ctx: &Ctx, bytes: &[i64]| -> (Vec<i64>, Vec<i64>) {
        let a: Vec<i64> = bytes
            .iter()
            .map(|_| (ctx.rng_next() * 256.0) as i64)
            .collect();
        let b: Vec<i64> = bytes
            .iter()
            .enumerate()
            .map(|(i, v)| v ^ a[i] ^ ks_byte(i))
            .collect();
        (a, b)
    };
    let (key_share_a, key_share_b) = share_pair(&ctx, &masked_key);
    let (nonce_share_a, nonce_share_b) = share_pair(&ctx, &nonce);

    struct Chunk {
        name: String,
        enc: String,
        salt: i64,
    }
    let mut blob_chunks: Vec<Chunk> = Vec::new();
    let mut decoy_chunks: Vec<Chunk> = Vec::new();
    if !external && !blob.is_empty() {
        let blob_bytes = blob.as_bytes();
        let n_chunks = 6 + ctx.rng_int(5);
        let mut cuts: FastSet<usize> = FastSet::default();
        while cuts.len() < n_chunks - 1 {
            cuts.insert(1 + ctx.rng_int(blob_bytes.len() - 1));
        }
        let mut bounds: Vec<usize> = vec![0];
        let mut sorted_cuts: Vec<usize> = cuts.into_iter().collect();
        sorted_cuts.sort_unstable();
        bounds.extend(sorted_cuts);
        bounds.push(blob_bytes.len());
        for i in 0..n_chunks {
            let (start, end) = (bounds[i], bounds[i + 1]);
            let salt = 1 + ctx.rng_int(84) as i64;
            let mut enc = String::with_capacity(end - start);
            for j in 0..(end - start) {
                let code = 33 + ((blob_bytes[end - 1 - j] as i64 - 33 + salt) % 85);
                enc.push(code as u8 as char);
            }
            let name = ctx.gen_name("q");
            blob_chunks.push(Chunk { name, enc, salt });
        }
        for _ in 0..2 {
            let len = 180 + ctx.rng_int(1600);
            let mut fake = String::with_capacity(len);
            for _ in 0..len {
                fake.push((33 + ctx.rng_int(85)) as u8 as char);
            }
            let name = ctx.gen_name("q");
            let salt = 1 + ctx.rng_int(84) as i64;
            decoy_chunks.push(Chunk { name, enc: fake, salt });
        }
    }

    let mut chunk_placeholders: Vec<(String, String)> = Vec::new();
    let mut chunk_groups: [Vec<&Chunk>; 4] = Default::default();
    for (i, c) in blob_chunks.iter().enumerate() {
        chunk_groups[i % 4].push(c);
    }
    for (i, c) in decoy_chunks.iter().enumerate() {
        chunk_groups[(i * 2 + 1) % 4].push(c);
    }
    let mut chunk_group_src: Vec<String> = Vec::new();
    for g in &chunk_groups {
        let mut defs: Vec<String> = Vec::new();
        for c in g {
            let ph = format!("\u{1}SKBLOB{}\u{1}", chunk_placeholders.len());
            chunk_placeholders.push((ph.clone(), json_string(&c.enc)));
            defs.push(format!("local {} = {}", c.name, json_string(&ph)));
        }
        chunk_group_src.push(defs.join("\n"));
    }
    let mut assembly_order: Vec<usize> = (0..blob_chunks.len()).collect();
    {
        let mut i = assembly_order.len() as i64 - 1;
        while i > 0 {
            let j = ctx.rng_int((i + 1) as usize);
            assembly_order.swap(i as usize, j);
            i -= 1;
        }
    }
    let blob_assembly = if !blob_chunks.is_empty() {
        let mut s = "do local _bp = {} ".to_string();
        s.push_str(
            &assembly_order
                .iter()
                .map(|i| {
                    format!(
                        "_bp[{}] = _unchunk({}, {})",
                        i + 1,
                        blob_chunks[*i].name,
                        blob_chunks[*i].salt
                    )
                })
                .collect::<Vec<_>>()
                .join(" "),
        );
        s.push_str(&format!(" {} = {}(_bp) end", ctx.n("blob"), ctx.n("concat")));
        s
    } else {
        format!("local {} = {}", ctx.n("blob"), json_string(&blob))
    };

    let _decode_operands = if stream_cipher && operand_arith {
        "\n      A = A - _atab[_p1]\n      B = (B - pc * _k1 - A - _sop) % _mod + _minB\n      C = (C - pc * _k2 - (B - _minB)) % _mod + _minC".to_string()
    } else if stream_cipher {
        "\n      A = A - _atab[_p1]\n      if _kbtab then\n        local _pm = pc % _mod + 1\n        B = B - _kbtab[_pm] - A - _sop\n        if B < 0 then B = B + _mod if B < 0 then B = B + _mod if B < 0 then B = B + _mod end end end\n        B = B + _minB\n        C = C - _kctab[_pm] - (B - _minB)\n        if C < 0 then C = C + _mod if C < 0 then C = C + _mod if C < 0 then C = C + _mod end end end\n        C = C + _minC\n      else\n        B = (B - pc * _k1 - A - _sop) % _mod + _minB\n        C = (C - pc * _k2 - (B - _minB)) % _mod + _minC\n      end".to_string()
    } else {
        "\n      B = B + _minB\n      C = C + _minC".to_string()
    };

    let odd_byte = |ctx: &Ctx| -> i64 { 1 + 2 * (ctx.rng_next() * 128.0) as i64 };
    ctx.hdr_mul = odd_byte(&ctx);
    ctx.hdr_inv = 1;
    while (ctx.hdr_mul * ctx.hdr_inv) % 256 != 1 {
        ctx.hdr_inv += 2;
    }
    ctx.hdr_add = (ctx.rng_next() * 256.0) as i64;
    ctx.cf_a = odd_byte(&ctx);
    ctx.cf_b = (ctx.rng_next() * 256.0) as i64;
    ctx.cf_c = odd_byte(&ctx);
    ctx.cf_d = (ctx.rng_next() * 256.0) as i64;
    ctx.cf_e = odd_byte(&ctx);
    ctx.cf_f = (ctx.rng_next() * 256.0) as i64;
    let (hdr_add, hdr_inv) = (ctx.hdr_add, ctx.hdr_inv);
    let (cf_a, cf_b, cf_c, cf_d, cf_e, cf_f) =
        (ctx.cf_a, ctx.cf_b, ctx.cf_c, ctx.cf_d, ctx.cf_e, ctx.cf_f);
    let alias_prelude = cat(&["\nlocal ", ctx.p("ch"), " = (\"\")[(\"\\99\\104\") .. (\"\\97\\114\")]\nlocal function ", ctx.p("dn"), "(_c)\n  local _s0 = ((_c[1] - ", &num(hdr_add), ") * ", &num(hdr_inv), ") % 256\n  local _p = (_s0 * ", &num(cf_a), " + ", &num(cf_b), ") % 256\n  local _q = (_s0 * ", &num(cf_c), " + ", &num(cf_d), ") % 256\n  local _v = (_s0 * ", &num(cf_e), " + ", &num(cf_f), ") % 256\n  local _t = \"\"\n  for i = 2, #_c do\n    local _j = i - 1\n    local _e = _c[i]\n    _t = _t .. ", ctx.p("ch"), "((_e - (_p * _j * _j + _q * _j + _v)) % 256)\n    _v = _e\n  end\n  return _t\nend\nlocal ", ctx.p("ev"), " = _G\ndo\n  local _gf = getfenv\n  local _e = _gf and _gf(0) or nil\n  if _e ~= nil and _e[", ctx.p("dn"), "(", &ctx.enc_name("string"), ")] ~= nil then ", ctx.p("ev"), " = _e end\nend\nlocal ", ctx.p("gv"), " = nil\ndo\n  local _gg = ", ctx.p("ev"), "[", ctx.p("dn"), "(", &ctx.enc_name("getgenv"), ")]\n  if _gg == nil and _G ~= ", ctx.p("ev"), " then _gg = _G[", ctx.p("dn"), "(", &ctx.enc_name("getgenv"), ")] end\n  if _gg ~= nil then\n    local _g = _gg()\n    -- Accept any table: executor globals may be an empty table that\n    -- only carries sink/pad values planted by the bootstrap, with\n    -- no library fields of its own.\n    local _ty = ", ctx.p("ev"), "[", ctx.p("dn"), "(", &ctx.enc_name("type"), ")]\n    if _g ~= nil and (_ty == nil or _ty(_g) == ", ctx.p("dn"), "(", &ctx.enc_name("table"), ")) then ", ctx.p("gv"), " = _g end\n  end\nend\nlocal function ", ctx.p("rs"), "(_c)\n  local _n = ", ctx.p("dn"), "(_c)\n  local _v = ", ctx.p("ev"), "[_n]\n  if _v == nil and ", ctx.p("gv"), " ~= nil then _v = ", ctx.p("gv"), "[_n] end\n  if _v == nil and _G ~= ", ctx.p("ev"), " then _v = _G[_n] end\n  return _v\nend\nlocal function ", ctx.p("rm"), "(_t, _c)\n  if _t == nil then return nil end\n  return _t[", ctx.p("dn"), "(_c)]\nend\nlocal ", ctx.p("sl"), " = ", ctx.p("rs"), "(", &ctx.enc_name("string"), ")\nlocal ", ctx.p("tl"), " = ", ctx.p("rs"), "(", &ctx.enc_name("table"), ")\nlocal ", ctx.p("ml"), " = ", ctx.p("rs"), "(", &ctx.enc_name("math"), ")\nlocal ", ctx.p("bl"), " = ", ctx.p("rs"), "(", &ctx.enc_name("bit32"), ")\nlocal ", ctx.p("dl"), " = ", ctx.p("rs"), "(", &ctx.enc_name("debug"), ")\nlocal ", ctx.p("cl"), " = ", ctx.p("rs"), "(", &ctx.enc_name("coroutine"), ")\nlocal ", ctx.p("ol"), " = ", ctx.p("rs"), "(", &ctx.enc_name("os"), ")\nlocal ", ctx.n("byte"), " = ", ctx.p("rm"), "(", ctx.p("sl"), ", ", &ctx.enc_name("byte"), ") or (\"\")[", ctx.p("dn"), "(", &ctx.enc_name("byte"), ")]\nlocal ", ctx.n("char"), " = ", ctx.p("rm"), "(", ctx.p("sl"), ", ", &ctx.enc_name("char"), ") or ", ctx.p("ch"), "\nlocal ", ctx.n("sub"), " = ", ctx.p("rm"), "(", ctx.p("sl"), ", ", &ctx.enc_name("sub"), ") or (\"\")[", ctx.p("dn"), "(", &ctx.enc_name("sub"), ")]\nlocal ", ctx.n("concat"), " = ", ctx.p("rm"), "(", ctx.p("tl"), ", ", &ctx.enc_name("concat"), ")\nlocal ", ctx.n("floor"), " = ", ctx.p("rm"), "(", ctx.p("ml"), ", ", &ctx.enc_name("floor"), ")\nlocal ", ctx.n("bxor"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("bxor"), ")\nlocal ", ctx.n("band"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("band"), ")\nlocal ", ctx.n("lrot"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("lrotate"), ")\nlocal ", ctx.p("bo"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("bor"), ")\nlocal ", ctx.p("bn"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("bnot"), ")\nlocal ", ctx.p("ls"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("lshift"), ")\nlocal ", ctx.p("rs2"), " = ", ctx.p("rm"), "(", ctx.p("bl"), ", ", &ctx.enc_name("rshift"), ")\nlocal ", ctx.n("type"), " = ", ctx.p("rs"), "(", &ctx.enc_name("type"), ")\nlocal ", ctx.n("tostr"), " = ", ctx.p("rs"), "(", &ctx.enc_name("tostring"), ")\nlocal ", ctx.n("tonum"), " = ", ctx.p("rs"), "(", &ctx.enc_name("tonumber"), ")\nlocal ", ctx.n("pcall"), " = ", ctx.p("rs"), "(", &ctx.enc_name("pcall"), ")\nlocal ", ctx.n("error"), " = ", ctx.p("rs"), "(", &ctx.enc_name("error"), ")\nlocal ", ctx.n("select"), " = ", ctx.p("rs"), "(", &ctx.enc_name("select"), ")\nlocal ", ctx.n("next"), " = ", ctx.p("rs"), "(", &ctx.enc_name("next"), ")\nlocal ", ctx.n("rawget"), " = ", ctx.p("rs"), "(", &ctx.enc_name("rawget"), ")\nlocal ", ctx.n("pairs"), " = ", ctx.p("rs"), "(", &ctx.enc_name("pairs"), ")\nlocal ", ctx.p("ip"), " = ", ctx.p("rs"), "(", &ctx.enc_name("ipairs"), ")\nlocal ", ctx.p("gm"), " = ", ctx.p("rs"), "(", &ctx.enc_name("getmetatable"), ")\nlocal ", ctx.p("sm"), " = ", ctx.p("rs"), "(", &ctx.enc_name("setmetatable"), ")\nlocal ", ctx.p("tc"), " = ", ctx.p("rm"), "(", ctx.p("tl"), ", ", &ctx.enc_name("create"), ")\nlocal ", ctx.p("tcl"), " = ", ctx.p("rm"), "(", ctx.p("tl"), ", ", &ctx.enc_name("clear"), ")\nlocal ", ctx.p("hg"), " = ", ctx.p("rm"), "(", ctx.p("ml"), ", ", &ctx.enc_name("huge"), ")\nlocal ", ctx.p("mx"), " = ", ctx.p("rm"), "(", ctx.p("ml"), ", ", &ctx.enc_name("max"), ")\nlocal ", ctx.n("pack"), " = function(...) return { n = ", ctx.n("select"), "(", ctx.p("ch"), "(35), ...), ... } end\nlocal ", ctx.n("unpack"), " = ", ctx.p("rm"), "(", ctx.p("tl"), ", ", &ctx.enc_name("unpack"), ") or ", ctx.p("rs"), "(", &ctx.enc_name("unpack"), ")\n"]);

    let (seed_share_a, seed_share_b) = xor_share(seed);
    let (checksum_share_a, checksum_share_b) = xor_share(checksum);
    let (expect_share_a, expect_share_b) = xor_share(expected_chash);
    let seed_def_src = if external {
        "local _seed = _pkg[4]\nlocal _perm = _pkg[6]\nlocal _eo = _pkg[8]\n".to_string()
    } else {
        cat(&[
            "local _sd0 = ", ctx.n("bxor"), "(", &num(seed_share_a), ", ",
            &num(seed_share_b), ")\n",
        ])
    };

    let mut ch_perm: Vec<i64> = (1..=16).collect();
    {
        let mut i = 15i64;
        while i > 0 {
            let j = ctx.rng_int((i + 1) as usize);
            ch_perm.swap(i as usize, j);
            i -= 1;
        }
    }
    let mut qr_order: Vec<String> = ["a", "b", "c", "d"].iter().map(|s| s.to_string()).collect();
    {
        let mut i = 3i64;
        while i > 0 {
            let j = ctx.rng_int((i + 1) as usize);
            qr_order.swap(i as usize, j);
            i -= 1;
        }
    }
    ctx.ch_perm = ch_perm.clone();
    ctx.qr_order = qr_order.clone();
    let rk_share = 1500 + (ctx.rng_next() * 2000.0) as i64;
    let ch_consts: Vec<(u32, u32)> = [0x61707865u32, 0x3320646e, 0x79622d32, 0x6b206574]
        .iter()
        .map(|v| {
            let a = (ctx.rng_next() * 4294967296.0) as u64 as u32;
            (a, v ^ a)
        })
        .collect();
    let eo_fallback = ctx.eo_fallback.clone();

    let fmt3_head = cat(&[
        "\n",
        "local _rawBytes = nil\n",
        "local _segLeft = 0\n",
        "local _rcPool = {}\n",
        "local function _rcd(_data, _plainLen, _pid, _sid)\n",
        "  local _state = ",
        ctx.n("bxor"),
        "(",
        seed_expr,
        ", ",
        ctx.n("bxor"),
        "((_pid + 1) * 2654435761 % 4294967296, (_sid + 1) * 2246822507 % 4294967296))\n",
        "  if _state == 0 then _state = 19088743 end\n",
        "  local _pair = _rcPool[#_rcPool]\n",
        "  _rcPool[#_rcPool] = nil\n",
        "  if _pair == nil then _pair = { {}, {} } end\n",
        "  local _prob = _pair[1]\n",
        "  local _perm = _pair[2]\n",
        "  for i = 1, 256 do\n",
        "    _state = ",
        ctx.n("bxor"),
        "(_state, (_state * 8192) % 4294967296)\n",
        "    _state = ",
        ctx.n("bxor"),
        "(_state, ",
        ctx.n("floor"),
        "(_state / 131072))\n",
        "    _state = ",
        ctx.n("bxor"),
        "(_state, (_state * 32) % 4294967296)\n",
        "    _prob[i] = 192 + _state % 641\n",
        "    _perm[i] = i\n",
        "  end\n",
        "  for i = 256, 2, -1 do\n",
        "    _state = ",
        ctx.n("bxor"),
        "(_state, (_state * 8192) % 4294967296)\n",
        "    _state = ",
        ctx.n("bxor"),
        "(_state, ",
        ctx.n("floor"),
        "(_state / 131072))\n",
        "    _state = ",
        ctx.n("bxor"),
        "(_state, (_state * 32) % 4294967296)\n",
        "    local _j = _state % i + 1\n",
        "    local _t = _perm[i]\n",
        "    _perm[i] = _perm[_j]\n",
        "    _perm[_j] = _t\n",
        "  end\n",
        "  local _ratePow = 2 ^ (4 + ",
        ctx.n("floor"),
        "(",
        seed_expr,
        " / 2 ^ (_sid * 3)) % 3)\n",
        "  local _range = 4294967295\n",
        "  local _code = 0\n",
        "  local _pos = 1\n",
        "  for i = 1, 5 do\n",
        "    _code = _code * 256 + (_data[_pos] or 0)\n",
        "    _pos = _pos + 1\n",
        "  end\n",
        "  local _out = {}\n",
        "  local _prevBase = 0\n",
        "  for _i = 1, _plainLen do\n",
        "    local _prefix = 1\n",
        "    local _byte = 0\n",
        "    for _bit = 1, 8 do\n",
        "      local _ci = _perm[_prevBase + _prefix % 32 + 1]\n",
        "      local _p = _prob[_ci]\n",
        "      local _bound = ",
        ctx.n("floor"),
        "(_range / 1024) * _p\n",
        "      local _b\n",
        "      if _code >= _range - _bound then\n",
        "        _b = 1\n",
        "        _code = _code - (_range - _bound)\n",
        "        _range = _bound\n",
        "        _prob[_ci] = _p + ",
        ctx.n("floor"),
        "((1024 - _p) / _ratePow)\n",
        "      else\n",
        "        _b = 0\n",
        "        _range = _range - _bound\n",
        "        _prob[_ci] = _p - ",
        ctx.n("floor"),
        "(_p / _ratePow)\n",
        "      end\n",
        "      _byte = _byte * 2 + _b\n",
        "      _prefix = _prefix * 2 + _b\n",
        "      while _range < 16777216 do\n",
        "        _range = _range * 256\n",
        "        _code = (_code % 16777216) * 256 + (_data[_pos] or 0)\n",
        "        _pos = _pos + 1\n",
        "      end\n",
        "    end\n",
        "    _out[_i] = _byte\n",
        "    _prevBase = ",
        ctx.n("floor"),
        "(_byte / 32) * 32\n",
        "    if _i % 4096 == 0 then _yld() end\n",
        "  end\n",
        "  _rcPool[#_rcPool + 1] = _pair\n",
        "  return _out\n",
        "end\n",
        "local function _segPlain(_off, _len, _segIdx)\n",
        "  local _t = {}\n",
        "  for i = 1, _len do _t[i] = _rawBytes[_off + i] end\n",
        "  _t = _unchain(_t, ",
        ctx.n("bxor"),
        "(2970340094, _segIdx))\n",
        "  local _ns = {}\n",
        "  for i = 1, 12 do _ns[i] = ",
        ctx.n("nonce"),
        "[i] end\n",
        "  for i = 0, 3 do\n",
        "    _ns[9 + i] = ",
        ctx.n("bxor"),
        "(_ns[9 + i], ",
        ctx.n("floor"),
        "(_segIdx / 256 ^ i) % 256)\n",
        "  end\n",
        "  return ",
        ctx.n("chacha"),
        "(",
        ctx.n("key"),
        ", _ns, _t)\n",
        "end\n",
        "local function _mkReader(_data)\n",
        "  local _pos = 1\n",
        "  local function _rd()\n",
        "    local _v = 0\n",
        "    local _shift = 1\n",
        "    while true do\n",
        "      local _b = _data[_pos]\n",
        "      if _fmt2 then _b = ",
        ctx.n("bxor"),
        "((_b * _viInv) % 256, _ks[(_pos - 1) % 1024 + 1]) end\n",
        "      _pos = _pos + 1\n",
        "      _v = _v + (_b % 128) * _shift\n",
        "      if _b < 128 then break end\n",
        "      _shift = _shift * 128\n",
        "    end\n",
        "    return _v\n",
        "  end\n",
        "  return _rd, function() return _pos end, function(_v) _pos = _v end\n",
        "end\n",
        "local function _fnvTab(_t)\n",
        "  local _h = 2166136261\n",
        "  for i = 1, #_t do\n",
        "    if i % 16384 == 0 then _yld() end\n",
        "    _h = ",
        ctx.n("bxor"),
        "(_h, _t[i])\n",
        "    _h = ((_h % 65536) * 16777619 + (",
        ctx.n("floor"),
        "(_h / 65536) * 16777619 % 65536) * 65536) % 4294967296\n",
        "  end\n",
        "  return _h\n",
        "end\n",
        &diag_line(diag, "wrap_b85"),
        "_rawBytes = ",
        ctx.n("b85"),
        "(",
        ctx.n("blob"),
        ", ",
        &(if external { "_pkg[7]".to_string() } else { num(blob_len) }),
        ")\n",
        "if _fmt3 then\n",
        "  local _hrd = _mkReader(_rawBytes)\n",
        "  local _indexOff = _hrd()\n",
        "  local _indexLen = _hrd()\n",
        "  local _indexCompLen = _hrd()\n",
        "  local _nprotos = _hrd()\n",
        "  ",
        &diag_line(diag, "wrap_decrypt"),
        "local _indexComp = _rcd(_segPlain(_indexOff, _indexLen, 0), _indexCompLen, 0, 9)\n",
        "  local _indexPlain = ",
        ctx.n("lz"),
        "(_indexComp)\n",
        "  ",
        &diag_line(diag, "wrap_inflate"),
        "\n",
        "  ",
        ctx.n("fnv"),
        " = _fnvTab(_indexPlain)\n",
        "  if ",
        ctx.n("bxor"),
        "(",
        ctx.n("fnv"),
        ", _unmix(",
        &(if external { "_pkg[5]".to_string() } else { cat(&[ctx.n("bxor"), "(", &num(checksum_share_a), ", ", &num(checksum_share_b), ")"]) }),
        ", 3320582708)) ~= 0 then _tamper = 1 _tp3 = 1 ",
        ctx.n("error"),
        "(104729) end\n",
        "  ",
        &diag_line(diag, "wrap_verify"),
        "\n",
        "  local ",
        ctx.n("data"),
        " = _indexPlain\n",
        "  local ",
        ctx.n("pos"),
        " = 1\n",
        "  local function ",
        ctx.n("reader"),
        "()\n",
        "    local _v = 0\n",
        "    local _shift = 1\n",
        "    while true do\n",
        "      local _b = ",
        ctx.n("data"),
        "[",
        ctx.n("pos"),
        "]\n",
        "      _b = ",
        ctx.n("bxor"),
        "((_b * _viInv) % 256, _ks[(",
        ctx.n("pos"),
        " - 1) % 1024 + 1])\n",
        "      ",
        ctx.n("pos"),
        " = ",
        ctx.n("pos"),
        " + 1\n",
        "      _v = _v + (_b % 128) * _shift\n",
        "      if _b < 128 then break end\n",
        "      _shift = _shift * 128\n",
        "    end\n",
        "    return _v\n",
        "  end\n",
        "  local _nprotosIdx = ",
        ctx.n("reader"),
        "()\n",
        "  for _pi = 1, _nprotosIdx do\n",
        "    if _pi % 128 == 0 then _yld() end\n",
        "    local _proto = { id = _pi - 1 }\n",
        "    _proto.nParams = ",
        ctx.n("reader"),
        "()\n",
        "    local _vflags = ",
        ctx.n("data"),
        "[",
        ctx.n("pos"),
        "]\n",
        "    ",
        ctx.n("pos"),
        " = ",
        ctx.n("pos"),
        " + 1\n",
        "    _proto.isVararg = _vflags % 2 == 1\n",
        "    _proto.usesVararg = ",
        ctx.n("floor"),
        "(_vflags / 2) % 2 == 1\n",
        "    _proto.maxRegs = ",
        ctx.n("reader"),
        "()\n",
        "    _proto.regionMode = ",
        ctx.n("reader"),
        "()\n",
        "    _proto.splitIndex = ",
        ctx.n("reader"),
        "()\n",
        "    local _nk = ",
        ctx.n("reader"),
        "()\n",
        "    _proto._nk = _nk\n",

        "    ",
        ctx.p("sm"),
        "(_proto, _obsMt)\n",
        "    _proto.cipherMod = ",
        ctx.n("reader"),
        "()\n",
        &(if stream_cipher { cat(&[
                "    if _proto.cipherMod > 0 then\n",
                "      _proto._mod = _proto.cipherMod\n",
                "      _proto._s0 = ",
                seed_expr,
                " % 1024\n",
                "      _proto._k0 = 567\n",
                "      _proto._s1 = ",
                seed_expr,
                " % _proto._mod\n",
                "      _proto._k1 = 2654435761 % _proto._mod\n",
                "      _proto._s2 = (",
                seed_expr,
                " * 31) % _proto._mod\n",
                "      _proto._k2 = 2246822519 % _proto._mod\n",
                "    else\n",
                "      _proto._mod = 9007199254740992\n",
                "      _proto._s0, _proto._k0, _proto._s1, _proto._k1, _proto._s2, _proto._k2 = ",
                seed_expr,
                " % 1024, 567, 0, 0, 0, 0\n",
                "    end\n",
            ]) } else { String::new() }),
        "    local _minB = ",
        ctx.n("reader"),
        "()\n",
        "    if _minB % 2 == 0 then _proto.minB = _minB / 2 else _proto.minB = -(_minB + 1) / 2 end\n",
        "    local _minC = ",
        ctx.n("reader"),
        "()\n",
        "    if _minC % 2 == 0 then _proto.minC = _minC / 2 else _proto.minC = -(_minC + 1) / 2 end\n",
        "    _proto.nIns = ",
        ctx.n("reader"),
        "()\n",
        "    local _nchild = ",
        ctx.n("reader"),
        "()\n",
        "    _proto.childIds = {}\n",
        "    for _ci = 1, _nchild do _proto.childIds[_ci] = ",
        ctx.n("reader"),
        "() end\n",
        "    local _nup = ",
        ctx.n("reader"),
        "()\n",
        "    _proto.upvalues = {}\n",
        "    for _ui = 1, _nup do\n",
        "      local _uv = ",
        ctx.n("reader"),
        "()\n",
        "      if _uv % 2 == 0 then _proto.upvalues[_ui] = _uv / 2\n",
        "      else _proto.upvalues[_ui] = -(_uv + 1) / 2 end\n",
        "    end\n",
        "    _proto.hash = ",
        ctx.n("reader"),
        "()\n",
        "    _proto.encHash = ",
        ctx.n("reader"),
        "()\n",
        "    _proto._dseed = ",
        ctx.n("reader"),
        "()\n",
        "    local _nchk = ",
        ctx.n("reader"),
        "()\n",
        "    local _kchk = {}\n",
        "    local _pcAcc = 0\n",
        "    for _ci2 = 1, _nchk do\n",
        "      _pcAcc = _pcAcc + ",
        ctx.n("reader"),
        "()\n",
        "      _kchk[_pcAcc] = ",
        ctx.n("reader"),
        "()\n",
        "    end\n",
        "    _proto._kchk = _kchk\n",
        "    _proto._segOff = _indexOff + _indexLen + ",
        ctx.n("reader"),
        "()\n",
        "    _proto._segLen = ",
        ctx.n("reader"),
        "()\n",
        "    _proto._segHash = ",
        ctx.n("reader"),
        "()\n",
        "    _proto._segIdx = ",
        ctx.n("reader"),
        "()\n",
        "    ",
        ctx.n("protos"),
        "[_pi] = _proto\n",
        "  end\n",
        "  for _pi = 1, _nprotosIdx do\n",
        "    local _proto = ",
        ctx.n("protos"),
        "[_pi]\n",
        "    _proto.children = {}\n",
        "    for _ci = 1, #_proto.childIds do\n",
        "      _proto.children[_ci] = ",
        ctx.n("protos"),
        "[_proto.childIds[_ci] + 1]\n",
        "    end\n",
        "    _proto.childIds = nil\n",
        "  end\n",

        "  do\n",
        "    local _stack = { ",
        ctx.n("protos"),
        "[1] }\n",
        "    local _reach = 0\n",
        "    while #_stack > 0 do\n",
        "      local _p = _stack[#_stack]\n",
        "      _stack[#_stack] = nil\n",
        "      if _p ~= nil and _p._reach == nil then\n",
        "        _p._reach = 1\n",
        "        _reach = _reach + 1\n",
        "        for _ci = 1, #_p.children do\n",
        "          _stack[#_stack + 1] = _p.children[_ci]\n",
        "        end\n",
        "      end\n",
        "    end\n",
        "    _segLeft = _reach\n",
        "  end\n",
        "  for _pi = 1, _nprotosIdx do\n",
        "    ",
        ctx.n("chash"),
        " = (",
        ctx.n("chash"),
        " * 31 + ",
        ctx.n("protos"),
        "[_pi].hash + ",
        ctx.n("protos"),
        "[_pi].nIns * 4) % 4294967296\n",
        "  end\n",
        "  local _expect = _unmix(",
        &(if external { "_pkg[10]".to_string() } else { cat(&[ctx.n("bxor"), "(", &num(expect_share_a), ", ", &num(expect_share_b), ")"]) }),
        ", 3850016886)\n",
        "  if _expect ~= nil and _expect ~= 0 and _expect ~= ",
        ctx.n("chash"),
        " then\n",
        "    _hb = 1\n",
        "    _tamper = 1\n",
        "    _tp2 = 1\n",
        "  end\n",
        "  for i = 1, #_indexPlain do _indexPlain[i] = 0 end\n",
        "  _indexPlain = nil\n",
        "  _indexComp = nil\n",
        "else\n",
    ]);

    let mat_src = cat(&[
        "local _predecode\n",
        "local function _mat(_proto)\n",
        "  if _proto._frame then return _proto._frame end\n",
        "  if _proto._busy then\n",
        "    while _proto._frame == nil do _yld() end\n",
        "    return _proto._frame\n",
        "  end\n",
        "  _proto._busy = true\n",
        "  local _seg = _segPlain(_proto._segOff, _proto._segLen, _proto._segIdx)\n",
        "  if _fnvTab(_seg) ~= _proto._segHash then\n",
        "    _tamper = 1\n",
        "    _hb = 1\n",
        "    _tp3 = 1\n",
        "  end\n",
        "  local _rd, _getPos = _mkReader(_seg)\n",
        "  local _lens = {}\n",
        "  for _si = 1, 5 do\n",
        "    _lens[_si] = { _rd(), _rd() }\n",
        "  end\n",
        "  local _constRawLen = _rd()\n",
        "  local _pos = _getPos()\n",
        "  local _order = { 0, 1, 2, 3, 4 }\n",
        "  local _ostate = ",
        ctx.n("bxor"),
        "(",
        seed_expr,
        ", (_proto.id + 7) * 668265261 % 4294967296)\n",
        "  if _ostate == 0 then _ostate = 19088743 end\n",
        "  for i = 5, 2, -1 do\n",
        "    _ostate = _xs(_ostate)\n",
        "    local _j = _ostate % i + 1\n",
        "    local _t = _order[i]\n",
        "    _order[i] = _order[_j]\n",
        "    _order[_j] = _t\n",
        "  end\n",
        "  local _blockSize = 1024 + ",
        seed_expr,
        " % 4 * 1024\n",
        "  local _coded = { {}, {}, {}, {}, {} }\n",
        "  local _offs = { 0, 0, 0, 0, 0 }\n",
        "  local _remaining = 0\n",
        "  for _si = 1, 5 do _remaining = _remaining + _lens[_si][1] end\n",
        "  while _remaining > 0 do\n",
        "    for _oi = 1, 5 do\n",
        "      local _si = _order[_oi] + 1\n",
        "      local _take = _lens[_si][1] - _offs[_si]\n",
        "      if _take > _blockSize then _take = _blockSize end\n",
        "      local _dst = _coded[_si]\n",
        "      local _base = _offs[_si]\n",
        "      for _j = 1, _take do\n",
        "        _dst[_base + _j] = _seg[_pos]\n",
        "        _pos = _pos + 1\n",
        "      end\n",
        "      _yld()\n",
        "      _offs[_si] = _offs[_si] + _take\n",
        "      _remaining = _remaining - _take\n",
        "    end\n",
        "  end\n",
        "  for i = 1, #_seg do _seg[i] = 0 end\n",
        "  _seg = nil\n",
        "  local _constRaw = ",
        ctx.n("lz"),
        "(_rcd(_coded[1], _lens[1][2], _proto.id, 0))\n",
        "  _coded[1] = nil\n",
        "  local _crd, _cGetPos, _cSetPos = _mkReader(_constRaw)\n",
        "  local function _rawStr2(_off, _len)\n",
        "    if _len == 0 then return \"\" end\n",
        "    if _len <= 1024 then\n",
        "      return ",
        ctx.n("char"),
        "(",
        ctx.n("unpack"),
        "(_constRaw, _off, _off + _len - 1))\n",
        "    end\n",
        "    local _parts = {}\n",
        "    local _p = _off\n",
        "    local _remain = _len\n",
        "    while _remain > 0 do\n",
        "      local _take = _remain\n",
        "      if _take > 1024 then _take = 1024 end\n",
        "      _parts[#_parts + 1] = ",
        ctx.n("char"),
        "(",
        ctx.n("unpack"),
        "(_constRaw, _p, _p + _take - 1))\n",
        "      _p = _p + _take\n",
        "      _remain = _remain - _take\n",
        "    end\n",
        "    return ",
        ctx.n("concat"),
        "(_parts)\n",
        "  end\n",
        "  local _kFill, _kdFill\n",
        "  _proto.K, _kFill = _obsTable()\n",
        "  _proto.Kdec, _kdFill = _obsTable()\n",
        "  local _cPos = _cGetPos()\n",
        "  for _ki = 1, _proto._nk do\n",
        "    _kdFill(_ki, ",
        ctx.n("noc"),
        ")\n",
        "    local _tag = _constRaw[_cPos]\n",
        "    _cPos = _cPos + 1\n",
        "    _cSetPos(_cPos)\n",
        "    local _entry = { tag = _tag, raw = \"\", len = 0 }\n",
        "    if _tag == 3 then\n",
        "      _entry.len = 8\n",
        "      _entry.raw = _rawStr2(_cPos, 8)\n",
        "      _cPos = _cPos + 8\n",
        "    elseif _tag == 5 then\n",
        "      local _p = _crd()\n",
        "      local _q = _crd()\n",
        "      if _p % 2 == 0 then _p = ",
        ctx.n("floor"),
        "(_p / 2) else _p = -",
        ctx.n("floor"),
        "((_p + 1) / 2) end\n",
        "      if _q % 2 == 0 then _q = ",
        ctx.n("floor"),
        "(_q / 2) else _q = -",
        ctx.n("floor"),
        "((_q + 1) / 2) end\n",
        "      _entry.raw = { _p, _q }\n",
        "      _cPos = _cGetPos()\n",
        "    elseif _tag >= 4 then\n",
        "      _entry.len = _crd()\n",
        "      _cPos = _cGetPos()\n",
        "      _entry.raw = _rawStr2(_cPos, _entry.len)\n",
        "      _cPos = _cPos + _entry.len\n",
        "    end\n",
        "    _cSetPos(_cPos)\n",
        "    _kFill(_ki, _entry)\n",
        "    if _ki % 1024 == 0 then _yld() end\n",
        "  end\n",
        "  _constRaw = nil\n",
        "  _proto.cOp = _rcd(_coded[2], _lens[2][2], _proto.id, 1)\n",
        "  _coded[2] = nil\n",
        "  local _streams = {}\n",
        "  for _si = 3, 5 do\n",
        "    local _plain = _rcd(_coded[_si], _lens[_si][2], _proto.id, _si - 1)\n",
        "    _coded[_si] = nil\n",
        "    local _arr = {}\n",
        "    local _sPos = 1\n",
        "    local _sub = 0\n",
        &(if stream_cipher { "    if _si == 4 then _sub = _proto._s1 elseif _si == 5 then _sub = _proto._s2 end\n".to_string() } else { String::new() }),
        "    for _ii = 1, _proto.nIns do\n",
        "      local _v = 0\n",
        "      local _shift = 1\n",
        "      while true do\n",
        "        local _b = _plain[_sPos]\n",
        "        if _fmt2 then _b = ",
        ctx.n("bxor"),
        "((_b * _viInv) % 256, _ks[(_sPos - 1) % 1024 + 1]) end\n",
        "        _sPos = _sPos + 1\n",
        "        _v = _v + (_b % 128) * _shift\n",
        "        if _b < 128 then break end\n",
        "        _shift = _shift * 128\n",
        "      end\n",
        "      _arr[_ii] = _v - _sub\n",
        "      if _ii % 4096 == 0 then _yld() end\n",
        "    end\n",
        "    _streams[_si] = _arr\n",
        "  end\n",
        "  _proto.cA = _streams[3]\n",
        "  _proto.cB = _streams[4]\n",
        "  _proto.cC = _streams[5]\n",
        "  _predecode(_proto)\n",
        "  _proto._frame = ",
        &frame_ctor,
        "\n",
        "  _proto._segOff = nil\n",
        "  _proto._segLen = nil\n",
        "  _proto._segIdx = nil\n",
        "  _proto._segHash = nil\n",
        "  if _proto._reach ~= nil then\n",
        "    _proto._reach = nil\n",
        "    _segLeft = _segLeft - 1\n",
        "  end\n",
        "  if _segLeft <= 0 and _rawBytes ~= nil then\n",
        "    _rawBytes = nil\n",
        "    for i = 1, #",
        ctx.n("key"),
        " do ",
        ctx.n("key"),
        "[i] = 0 end\n",
        "    ",
        ctx.n("key"),
        " = nil\n",
        "    for i = 1, #",
        ctx.n("nonce"),
        " do ",
        ctx.n("nonce"),
        "[i] = 0 end\n",
        "    ",
        ctx.n("nonce"),
        " = nil\n",
        "    ",
        ctx.n("blob"),
        " = nil\n",
        "  end\n",
        "  _proto._busy = false\n",
        "  return _proto._frame\n",
        "end",
    ]);

    let extra_cnt_src: String = [
        "SETLIST", "FUSED_EQ_JMP", "FUSED_LT_JMP", "FUSED_LE_JMP",
        "FUSED_TESTSET_JMP", "FUSED_GGET", "FUSED_LOADKK", "FUSED_MOVE_MOVE",
        "FUSED_SELF_CALL", "FUSED_GGET_CALL", "FUSED_GETTABLE_MOVE",
        "FUSED_ADD_MOVE", "FUSED_SUB_MOVE", "FUSED_MUL_MOVE", "FUSED_DIV_MOVE",
        "FUSED_MOD_MOVE", "FUSED_POW_MOVE", "FUSED_IDIV_MOVE",
        "FUSED_GETTABLE_GETTABLE", "FUSED_SETTABLE_SETTABLE", "FUSED_MUL_ADD",
        "FUSED_CALL_MOVE", "FUSED_MUL_EQ_JMP", "FUSED_MOVE_CALL",
        "FUSED_GETUPVAL_CALL", "FUSED_GETCELL_CALL", "FUSED_GETTABLE_CALL",
        "FUSED_BINOP_RET", "FUSED_GETTABLE_BINOP", "FUSED_GETUPVAL_BINOP",
        "FUSED_GETCELL_BINOP", "FUSED_BINOP_BINOP", "FUSED_GGET_TABLE_CALL",
        "FUSED_MOVE_SELF_CALL", "FUSED_BINOP_FORLOOP", "FUSED_BINOP_JMP",
        "FUSED_SETTABLE_JMP", "FUSED_CALL_JMP",
    ]
    .iter()
    .map(|n| {
        format!(
            "[{}]={}",
            reg_op(n).unwrap() + 1,
            if *n == "FUSED_MUL_EQ_JMP" { 2 } else { 1 }
        )
    })
    .collect::<Vec<_>>()
    .join(",");
    let legacy_inv_src: String = if external {
        String::new()
    } else {
        let mut inv = vec![0i64; op_id.len()];
        for (ca, sh) in op_id.iter().enumerate() {
            inv[*sh as usize] = ca as i64;
        }
        format!(
            "local _legacyInv = {{{}}}",
            inv.iter().map(|v| v.to_string()).collect::<Vec<_>>().join(",")
        )
    };
    let predecode_src = cat(&[
        "\n-- Pre-decode (2026-12-22): decode the whole instruction stream\n-- once when a proto materializes, moving the keystream / stream\n-- cipher / execution-key work from every dispatched instruction\n-- into initialization (the Luraph shape: heavier start, light\n-- per-frame execution). The wire format is unchanged, so static\n-- strength is identical; decoded arrays replace the encoded ones\n-- in place (no extra resident copy) and the guardian encHash is\n-- recomputed over the decoded form so rotating re-hash still\n-- detects in-memory patching. Checkpoint rows reset the scan key\n-- and the EXTRAARG skip count, so dead regions cannot poison the\n-- decode of reachable code.\nlocal _xcnt = {",
        &extra_cnt_src,
        "}\n",
        &legacy_inv_src,
        "\n_predecode = function(_proto)\n  if _proto._pre then return end\n  if _proto._preBusy then\n    while not _proto._pre do _yld() end\n    return\n  end\n  _proto._preBusy = true\n  local _dtab = _proto._dtab or _buildDialect(_proto)\n  local _dinv = _proto._dinv\n  if _dinv == nil then\n    ",
        if external { "_dinv = _perm" } else { "_dinv = _legacyInv" },
        "\n  end\n  local _eo = _proto._deo or ",
        &eo_fallback,
        "\n  local _ko = (_proto.id * 131 + ",
        seed_expr,
        " % 1024) % 1024\n  local _ksr = _ksFor(_ko)\n  local _kchk = _proto._kchk or {}\n  local _ekey = (_kchk[1] or 0) % 251\n  local _ekon = _kchk[1] ~= nil\n  local _mod, _k1, _k2 = _proto._mod, _proto._k1, _proto._k2\n  local _minB, _minC = _proto.minB, _proto.minC\n  local _cOp, _cA, _cB, _cC = _proto.cOp, _proto.cA, _proto.cB, _proto.cC\n  local _skip = 0\n  for pc = 1, _proto.nIns do\n    local _aEnc = _cA[pc]\n    ",
        if stream_cipher {
            "local A = _aEnc - _atab[pc % 1024 + 1]"
        } else {
            "local A = _aEnc"
        },
        "\n    local _sop, _extra\n    if _kchk[pc] ~= nil then\n      _ekey = _kchk[pc] % 251\n      _skip = 0\n    end\n    if _skip > 0 then\n      _sop = _eo\n      _extra = true\n      _skip = _skip - 1\n    else\n      _sop = (_cOp[pc] - _ksr[pc % 1024 + 1]\n        - (_aEnc < 251 and _aEnc or _aEnc % 251) - _ekey) % 256\n    end\n    ",
        if stream_cipher {
            "local B = (_cB[pc] - pc * _k1 - A - _sop) % _mod + _minB\n    local C = (_cC[pc] - pc * _k2 - (B - _minB)) % _mod + _minC"
        } else {
            "local B = _cB[pc] + _minB\n    local C = _cC[pc] + _minC"
        },
        "\n    _cOp[pc] = _dtab[_sop + 1] or 0\n    _cA[pc] = A\n    _cB[pc] = B\n    _cC[pc] = C\n    if not _extra then\n      if _ekon then\n        _ekey = (_ekey * 33 + _sop * 131 + A * 3 + B + C + pc * 17) % 251\n      end\n      _skip = _xcnt[(_dinv[_sop + 1] or 0) + 1] or 0\n    end\n    if pc % 8192 == 0 then _yld() end\n  end\n  local _h = 2166136261 % 2147483647\n  _h = (_h * 31 + _proto.nParams % 1000003 + 7) % 2147483647\n  _h = (_h * 31 + _proto.maxRegs % 1000003 + 7) % 2147483647\n  _h = (_h * 31 + _minB % 1000003 + 7) % 2147483647\n  _h = (_h * 31 + _minC % 1000003 + 7) % 2147483647\n  _h = (_h * 31 + _proto.nIns % 1000003 + 7) % 2147483647\n  _h = (_h * 31 + (_proto._nk or 0) % 1000003 + 7) % 2147483647\n  for i = 1, _proto.nIns do\n    _h = (_h * 31 + _cOp[i] % 1000003 + 7) % 2147483647\n    _h = (_h * 31 + _cA[i] % 1000003 + 7) % 2147483647\n    _h = (_h * 31 + _cB[i] % 1000003 + 7) % 2147483647\n    _h = (_h * 31 + _cC[i] % 1000003 + 7) % 2147483647\n    if i % 8192 == 0 then _yld() end\n  end\n  _h = (_h * 31 + _proto.hash % 1000003 + 7) % 2147483647\n  _proto.encHash = _h\n  _proto._kchk = nil\n  _proto._dtab = nil\n  _proto._dinv = nil\n  _proto._deo = nil\n  _proto._pre = true\n  _proto._preBusy = false\nend\n",
    ]);
    let code = cat(&[(if external { "return function(_pkg, ...)" } else { "return (function(...)" }), "\n", &diag_prelude, &alias_prelude, &seed_def_src, "\nlocal _rkB = ", &num(rk_share), " + ", &num(4096 - rk_share), "\n", (if external { "" } else { &chunk_group_src[0] }), "\nlocal function _unchunk(_s, _salt)\n  local _rev = ", ctx.p("rm"), "(", ctx.p("sl"), ", ", &ctx.enc_name("reverse"), ")\n  local _parts = {}\n  local _n = #_s\n  for _i = 1, _n, 1024 do\n    local _take = _n - _i + 1\n    if _take > 1024 then _take = 1024 end\n    local _chars = {}\n    for _j = 0, _take - 1 do\n      _chars[_j + 1] = ", ctx.n("char"), "(33 + (", ctx.n("byte"), "(_s, _i + _j) - 33 - _salt) % 85)\n    end\n    _parts[#_parts + 1] = ", ctx.n("concat"), "(_chars)\n  end\n  local _joined = ", ctx.n("concat"), "(_parts)\n  if _rev ~= nil then return _rev(_joined) end\n  local _out = {}\n  for _i = #_joined, 1, -1 do _out[#_out + 1] = ", ctx.n("sub"), "(_joined, _i, _i) end\n  return ", ctx.n("concat"), "(_out)\nend\nlocal _cvar = ", &seed_expr, " % 3\nlocal _cmults = {37,73,111,149,197,233}\nlocal _cinvs = {173,249,143,189,13,89}\nlocal _eA = ", ctx.p("dn"), "(", &ctx.enc_name("_mzq4x8kv2n"), ")\nlocal _eV = ", ctx.p("dn"), "(", &ctx.enc_name("_pw7n3kd9xq"), ")\nlocal _eD = ", ctx.p("dn"), "(", &ctx.enc_name("delta"), ")\nlocal _eG = ", ctx.p("dn"), "(", &ctx.enc_name("guardian"), ")\nlocal _eT = ", ctx.p("dn"), "(", &ctx.enc_name("tick"), ")\nlocal _eF = ", ctx.p("dn"), "(", &ctx.enc_name("'for' initial value must be a number"), ")\nlocal _eS1 = ", ctx.p("dn"), "(", &ctx.enc_name("_ts5q8mw3"), ")\nlocal _eS2 = ", ctx.p("dn"), "(", &ctx.enc_name("_bq7x2kd9"), ")\nlocal _eS3 = ", ctx.p("dn"), "(", &ctx.enc_name("_br3k9pw2"), ")\nlocal _eS4 = ", ctx.p("dn"), "(", &ctx.enc_name("_bx9m4zq7"), ")\nlocal _eS5 = ", ctx.p("dn"), "(", &ctx.enc_name("_bn4p8hw3"), ")\nlocal _eS6 = ", ctx.p("dn"), "(", &ctx.enc_name("_bs6w3kd8"), ")\nlocal _eS7 = ", ctx.p("dn"), "(", &ctx.enc_name("_bh2z9mq4"), ")\nlocal _eS8 = ", ctx.p("dn"), "(", &ctx.enc_name("_bd8v5pw7"), ")\nlocal _eTy1 = ", ctx.p("dn"), "(", &ctx.enc_name("table"), ")\nlocal _eTy2 = ", ctx.p("dn"), "(", &ctx.enc_name("function"), ")\nlocal _eTy3 = ", ctx.p("dn"), "(", &ctx.enc_name("number"), ")\nlocal _eTy4 = ", ctx.p("dn"), "(", &ctx.enc_name("string"), ")\nlocal _eAtd = ", ctx.p("dn"), "(", &ctx.enc_name("_hj5t8rw2qm"), ")\n-- Init yield (2026-12-22 crash fix): decode/materialize loops and,\n-- after AntiTamper has passed, VM dispatch yield to the scheduler\n-- once per ~64ms of CPU work so a large payload initializes over\n-- several frames instead of freezing the client (reported as a\n-- crash). Yields stop when the main chunk returns; event-handler\n-- execution afterwards never yields here. Dispatch yields stay off\n-- until the AT counter changes from the value seen at start, so\n-- scheduler-sensitive AT probes are never interrupted. pcall\n-- guards contexts that cannot yield (metamethod/C boundaries).\nlocal _yClock = ", ctx.p("rm"), "(", ctx.p("ol"), ", ", &ctx.enc_name("clock"), ")\nlocal _yWait = nil\ndo\n  local _task = ", ctx.p("rs"), "(", &ctx.enc_name("task"), ")\n  if _task ~= nil then _yWait = ", ctx.p("rm"), "(_task, ", &ctx.enc_name("wait"), ") end\nend\nlocal _yInit = true\nlocal _yLast = 0\nif _yClock ~= nil then\n  local _okY, _cvY = ", ctx.n("pcall"), "(_yClock)\n  if _okY and ", ctx.n("type"), "(_cvY) == _eTy3 then _yLast = _cvY end\nend\nlocal function _yAtdVal()\n  if ", ctx.p("gv"), " ~= nil and ", ctx.p("gv"), "[_eAtd] ~= nil then return ", ctx.p("gv"), "[_eAtd] end\n  if ", ctx.p("ev"), " ~= nil and ", ctx.p("ev"), "[_eAtd] ~= nil then return ", ctx.p("ev"), "[_eAtd] end\n  if _G ~= nil and _G[_eAtd] ~= nil then return _G[_eAtd] end\n  return nil\nend\nlocal _yAtd0 = _yAtdVal()\nlocal _yAtDone = false\nlocal function _yld()\n  if not _yInit or _yWait == nil or _yClock == nil then return end\n  local _now = _yClock()\n  if _now - _yLast >= 0.064 then\n    _yLast = _now\n    ", ctx.n("pcall"), "(_yWait)\n    _yLast = _yClock()\n  end\nend\nlocal function _yldUser()\n  if not _yInit then return end\n  if not _yAtDone then\n    local _v = _yAtdVal()\n    if _v == nil or _v == _yAtd0 then return end\n    _yAtDone = true\n  end\n  _yld()\nend\n-- NOTE: Lua 5.1/LuaJIT ignore __len on tables, so #proxy == 0 there.\n-- Never use #K/#Kdec for counts; proto._nk carries the constant count\n-- (guardian re-hash / Kdec wipe / delta invalidation all read _nk).\nlocal _obsBack = ", ctx.p("sm"), "({}, { [\"\\95\\95\\109\\111\\100\\101\"] = \"\\107\" })\nlocal _obsLen = function(_p) return #_obsBack[_p] end\nlocal _obsToStr = function()\n  _hb = 1\n  _tamper = 1\n  return ", ctx.p("dn"), "(", &ctx.enc_name("table: 0x0"), ")\nend\nlocal _obsIter = function()\n  _hb = 1\n  _tamper = 1\n  local _sent = false\n  return function()\n    if _sent then return nil end\n    _sent = true\n    return 1, 0\n  end\nend\nlocal function _obsTable()\n  local _backing = {}\n  local _len = 0\n  local _proxy = ", ctx.p("sm"), "({}, {\n    [", ctx.p("dn"), "(", &ctx.enc_name("__index"), ")] = _backing,\n    [", ctx.p("dn"), "(", &ctx.enc_name("__newindex"), ")] = _backing,\n    [", ctx.p("dn"), "(", &ctx.enc_name("__len"), ")] = _obsLen,\n    [", ctx.p("dn"), "(", &ctx.enc_name("__tostring"), ")] = _obsToStr,\n    [", ctx.p("dn"), "(", &ctx.enc_name("__iter"), ")] = _obsIter,\n  })\n  _obsBack[_proxy] = _backing\n  return _proxy, function(_k, _v)\n    _backing[_k] = _v\n    if _k > _len then _len = _k end\n  end\nend\nlocal _ks = {}\ndo\n  local _state = ", ctx.n("bxor"), "(", &seed_expr, ", 1592594996)\n  if _state == 0 then _state = 19088743 end\n  for i = 1, 1024 do\n    _state = ", ctx.n("bxor"), "(_state, (_state * 8192) % 4294967296)\n    _state = ", ctx.n("bxor"), "(_state, ", ctx.n("floor"), "(_state / 131072))\n    _state = ", ctx.n("bxor"), "(_state, (_state * 32) % 4294967296)\n    _ks[i] = _state % 256\n  end\nend\nlocal _fmt3 = ", if external { "_pkg[12] == 3" } else { if fmt3 { "true" } else { "false" } }, "\nlocal _fmt2 = ", if external { "_pkg[12] >= 2" } else { if fmt2 { "true" } else { "false" } }, "\nlocal function _xs(_x)\n  _x = ", ctx.n("bxor"), "(_x, (_x * 8192) % 4294967296)\n  _x = ", ctx.n("bxor"), "(_x, ", ctx.n("floor"), "(_x / 131072))\n  _x = ", ctx.n("bxor"), "(_x, (_x * 32) % 4294967296)\n  return _x\nend\nlocal _lzT, _lzSwap, _lzXor, _viInv = 128, 0, 0, 1\nif _fmt2 then\n  local _fh = _xs(_xs(", ctx.n("bxor"), "(", &seed_expr, ", 1280982049)))\n  _lzT = 96 + _fh % 49\n  _lzSwap = ", ctx.n("floor"), "(_fh / 256) % 2\n  _lzXor = ", ctx.n("floor"), "(_fh / 65536)\n  local _odd = 1 + 2 * (", ctx.n("floor"), "(_fh / 32) % 128)\n  for _oi = 1, 255, 2 do\n    if (_odd * _oi) % 256 == 1 then _viInv = _oi break end\n  end\nend\nlocal function _unmix(_v, _salt)\n  if not _fmt2 then return _v end\n  return ", ctx.n("bxor"), "(_v, _xs(_xs(", ctx.n("bxor"), "(", &seed_expr, ", _salt))))\nend\nlocal function _unchain(_t, _salt)\n  if not _fmt2 then return _t end\n  local _state = ", ctx.n("bxor"), "(", &seed_expr, ", _salt)\n  if _state == 0 then _state = 19088743 end\n  local _prev = ", ctx.n("floor"), "(", &seed_expr, " / 16777216) % 256\n  for i = 1, #_t do\n    _state = _xs(_state)\n    if i % 8192 == 0 then _yld() end\n    local _c = _t[i]\n    _t[i] = ", ctx.n("bxor"), "(", ctx.n("bxor"), "(_c, _state % 256), _prev)\n    _prev = _c\n  end\n  return _t\nend\nlocal _stCanon = {}\nlocal _decoySt = {}\nlocal _oldTab = {}\ndo\n  local _ss = ", ctx.n("bxor"), "(", &num(xor_share(st_seed).0), ", ", &num(xor_share(st_seed).1), ")\n  local _seen = {}\n  local function _nextSt()\n    while true do\n      _ss = _xs(_ss)\n      local _v = 100000 + _ss % 900000\n      if _seen[_v] == nil then _seen[_v] = 1 return ", ctx.n("bxor"), "(_v * ", &num(disp_mul), " + ", &num(disp_add), ", ", &num(disp_xor), ") end\n    end\n  end\n  for i = 1, ", &num(ALL_OPS.len()), " do _stCanon[i] = _nextSt() end\n  for i = 1, ", &num(decoy_count), " do _decoySt[i] = _nextSt() end\n", &(if external { "  for i = 1, #_perm do\n    local _canon = _perm[i]\n    if _canon ~= nil then _oldTab[i] = _stCanon[_canon + 1] end\n  end".to_string() } else { cat(&["  local _ord = {", &join_nums(&op_id, ","), "}\n  for i = 1, #_ord do _oldTab[_ord[i] + 1] = _stCanon[i] end"]) }), "\nend\n", (if external { "" } else { &chunk_group_src[1] }), "\n", &(if external { "".to_string() } else { cat(&["local _kShareA = {", &join_nums(&key_share_a, ","), "}\nlocal _nShareA = {", &join_nums(&nonce_share_a, ","), "}"]) }), "\nlocal _atab = {}\ndo\n  local _s0v = ", &seed_expr, " % 1024\n  for i = 0, 1023 do _atab[i + 1] = (_s0v + i * 567) % 1024 end\nend\nlocal _ksRot = {}\nlocal function _ksFor(_ko)\n  local _r = _ksRot[_ko]\n  if _r then return _r end\n  _r = {}\n  for i = 0, 1023 do _r[i + 1] = _ks[(i + _ko) % 1024 + 1] end\n  _ksRot[_ko] = _r\n  return _r\nend\nlocal _kTabCache = {}\nlocal function _kTabs(_mod)\n  if _mod > 16384 then return nil, nil end\n  local _e = _kTabCache[_mod]\n  if _e then return _e[1], _e[2] end\n  local _k1 = 2654435761 % _mod\n  local _k2 = 2246822519 % _mod\n  local _tb, _tc2 = {}, {}\n  for i = 0, _mod - 1 do\n    _tb[i + 1] = (i * _k1) % _mod\n    _tc2[i + 1] = (i * _k2) % _mod\n  end\n  _kTabCache[_mod] = { _tb, _tc2 }\n  return _tb, _tc2\nend\nlocal ", ctx.n("env"), " = ", ctx.p("ev"), "\nlocal ", ctx.n("genv"), " = ", (if executor_globals { ctx.p("gv") } else { "nil" }), "\nlocal _hb = 0\nlocal _tamper = 0\nlocal _tp1, _tp2, _tp3 = 0, 0, 0\nlocal _obsMt = {\n  [", ctx.p("dn"), "(", &ctx.enc_name("__tostring"), ")] = function()\n    _hb = 1\n    _tamper = 1\n    _tp1 = 1\n    return ", ctx.p("dn"), "(", &ctx.enc_name("table: 0x0"), ")\n  end,\n  [", ctx.p("dn"), "(", &ctx.enc_name("__pairs"), ")] = function()\n    _hb = 1\n    _tamper = 1\n    local _sent = false\n    return function()\n      if _sent then return nil end\n      _sent = true\n      return 1, 0\n    end\n  end,\n  [", ctx.p("dn"), "(", &ctx.enc_name("__iter"), ")] = function()\n    _hb = 1\n    _tamper = 1\n    local _sent = false\n    return function()\n      if _sent then return nil end\n      _sent = true\n      return 1, 0\n    end\n  end,\n}\ndo\n  -- Debugger / hook cross-validation (2026-12-14): debug.info\n  -- answers are checked against behavior (own Lua function must\n  -- not report [C], natives must report line -1, traceback must\n  -- produce a string), so a pre-hooked debug.info that always\n  -- lies \"[C]\" is caught. In strict (Luau executor) builds a\n  -- missing debug.info is poison, not a skip.\n  local _di = ", ctx.p("rm"), "(", ctx.p("dl"), ", ", &ctx.enc_name("info"), ")\n  if _di == nil then\n    ", (if strict_env { "_hb = 1" } else { "" }), "\n  else\n    for _, _f in ", ctx.p("ip"), "({ ", ctx.n("byte"), ", ", ctx.n("char"), ", ", ctx.n("sub"), ", ", ctx.n("concat"), ", ", ctx.n("floor"), ",\n      ", ctx.n("bxor"), ", ", ctx.n("band"), ", ", ctx.n("type"), ", ", ctx.n("tostr"), ", ", ctx.n("pcall"), ", ", ctx.n("error"), " }) do\n      local _okI, _src = ", ctx.n("pcall"), "(_di, _f, ", ctx.p("dn"), "(", &ctx.enc_name("s"), "))\n      if _okI and ", ctx.n("type"), "(_src) == _eTy4 and _src ~= \"\" and _src ~= ", ctx.p("dn"), "(", &ctx.enc_name("[C]"), ") and _src ~= ", ctx.p("dn"), "(", &ctx.enc_name("C"), ") then\n        _hb = 1\n      end\n      local _okL, _ln = ", ctx.n("pcall"), "(_di, _f, ", ctx.p("dn"), "(", &ctx.enc_name("l"), "))\n      if _okL and ", ctx.n("type"), "(_ln) == _eTy3 and _ln > 0 then _hb = 1 end\n    end\n    local _own = function() return 1 end\n    local _okO, _osrc = ", ctx.n("pcall"), "(_di, _own, ", ctx.p("dn"), "(", &ctx.enc_name("s"), "))\n    if not _okO or _osrc == ", ctx.p("dn"), "(", &ctx.enc_name("[C]"), ") or _osrc == ", ctx.p("dn"), "(", &ctx.enc_name("C"), ") then _hb = 1 end\n    local _okOl, _oln = ", ctx.n("pcall"), "(_di, _own, ", ctx.p("dn"), "(", &ctx.enc_name("l"), "))\n    if not _okOl or _oln == -1 then _hb = 1 end\n    local _tb = ", ctx.p("rm"), "(", ctx.p("dl"), ", ", &ctx.enc_name("traceback"), ")\n    if _tb ~= nil then\n      local _okT, _tv = ", ctx.n("pcall"), "(_tb)\n      if not _okT or ", ctx.n("type"), "(_tv) ~= _eTy4 or #_tv == 0 then\n        ", (if strict_env { "_hb = 1" } else { "" }), "\n      end\n    elseif ", (if strict_env { "true" } else { "false" }), " then\n      _hb = 1\n    end\n  end\n  -- Per-run nonce canaries + multi-path API identity (2026-12-14):\n  -- canned answers to fixed probes fail because the values are\n  -- derived from the run clock; the same API reached through two\n  -- paths must be the identical function. All checks are plain\n  -- Lua semantics that hold on a genuine executor.\n  local _clk = ", ctx.p("rm"), "(", ctx.p("ol"), ", ", &ctx.enc_name("clock"), ")\n  local _nv = 0\n  if _clk ~= nil then\n    local _okC, _cv = ", ctx.n("pcall"), "(_clk)\n    if _okC and ", ctx.n("type"), "(_cv) == _eTy3 then _nv = _cv end\n  end\n  local _n1 = ", ctx.n("floor"), "((_nv % 1) * 1000003) + (", &seed_expr, " % 9973)\n  local _b1 = _n1 % 251 + 1\n  local _b2 = (_n1 * 7) % 251 + 1\n  local _canary = ", ctx.n("char"), "(_b1, _b2, 65 + _n1 % 26, 97 + (_n1 * 3) % 26)\n  local _okE, _errE = ", ctx.n("pcall"), "(function() ", ctx.n("error"), "(_canary, 0) end)\n  if _okE or _errE ~= _canary then _hb = 1 end\n  if ", ctx.n("byte"), "(_canary, 1) ~= _b1 or ", ctx.n("byte"), "(_canary, 2) ~= _b2 then _hb = 1 end\n  if ", ctx.n("bxor"), " ~= nil and ", ctx.n("bxor"), "(_n1, _n1) ~= 0 then _hb = 1 end\n  if ", ctx.n("floor"), "(-1.5) ~= -2 then _hb = 1 end\n  if ", ctx.n("select"), "(", ctx.p("ch"), "(35), ", ctx.n("pcall"), "(function(_a, _b) return _a, _b end, _n1)) ~= 3 then _hb = 1 end\n  if (\"\")[", ctx.p("dn"), "(", &ctx.enc_name("byte"), ")] ~= ", ctx.n("byte"), " then _hb = 1 end\n  if ", ctx.p("rs"), "(", &ctx.enc_name("type"), ") ~= ", ctx.n("type"), " then _hb = 1 end\n  if ", ctx.p("rs"), "(", &ctx.enc_name("pcall"), ") ~= ", ctx.n("pcall"), " then _hb = 1 end\n  local _ccreate = ", ctx.p("rm"), "(", ctx.p("cl"), ", ", &ctx.enc_name("create"), ")\n  local _cresume = ", ctx.p("rm"), "(", ctx.p("cl"), ", ", &ctx.enc_name("resume"), ")\n  local _crunning = ", ctx.p("rm"), "(", ctx.p("cl"), ", ", &ctx.enc_name("running"), ")\n  if _ccreate ~= nil and _cresume ~= nil and _crunning ~= nil then\n    local _co = _ccreate(function() return _crunning() end)\n    local _okR, _rv = _cresume(_co)\n    if not _okR or _rv ~= _co then _hb = 1 end\n  elseif ", (if strict_env { "true" } else { "false" }), " then\n    _hb = 1\n  end\nend\nlocal function ", ctx.n("sink"), "()\n  if ", ctx.n("genv"), " ~= nil and ", ctx.n("genv"), "[_eA] ~= nil then return ", ctx.n("genv"), "[_eA] end\n  if ", ctx.n("env"), " ~= nil and ", ctx.n("env"), "[_eA] ~= nil then return ", ctx.n("env"), "[_eA] end\n  if _G ~= nil and _G[_eA] ~= nil then return _G[_eA] end\n  return nil\nend\nlocal ", ctx.n("sinkc"), " = nil\nlocal ", ctx.n("deltac"), " = 0\nlocal ", ctx.n("noc"), " = {}\nlocal ", ctx.n("pool"), " = {}\nlocal _poolN = 0\nlocal _clearR = ", ctx.p("tcl"), "\nif _clearR == nil then\n  _clearR = function(_t) for _k in ", ctx.n("pairs"), "(_t) do _t[_k] = nil end end\nend\nlocal function ", ctx.n("pgt"), "(_mr)\n  if _mr <= ", &ctx.pool_thresh.to_string(), " and _poolN > 0 then\n    local _R = ", ctx.n("pool"), "[_poolN]\n    ", ctx.n("pool"), "[_poolN] = nil\n    _poolN = _poolN - 1\n    return _R\n  end\n", &(if pool_strategy == 1 { cat(&["  if ", ctx.p("tc"), " ~= nil then\n    local _cap = _mr\n    if _cap > 128 then _cap = 128 end\n    return ", ctx.p("tc"), "(_cap)\n  end\n"]) } else { "".to_string() }), "  return {}", "\nend\nlocal ", ctx.n("protos"), " = {}\nlocal function ", ctx.n("sdl"), "(_v)\n  if _v ~= ", ctx.n("deltac"), " then\n    ", ctx.n("deltac"), " = _v\n    for _pi = 1, #", ctx.n("protos"), " do\n      local _kd = ", ctx.n("protos"), "[_pi].Kdec\n      if _kd ~= nil then\n        for _ki = 1, ", ctx.n("protos"), "[_pi]._nk or 0 do _kd[_ki] = ", ctx.n("noc"), " end\n      end\n    end\n  end\nend\nlocal function ", ctx.n("delta"), "()\n  local _s = ", ctx.n("sinkc"), "\n  if _s == nil then\n    _s = ", ctx.n("sink"), "()\n    if _s ~= nil then ", ctx.n("sinkc"), " = _s end\n  end\n  if _s ~= nil and ", ctx.n("type"), "(_s[_eD]) == _eTy3 then\n    ", ctx.n("sdl"), "(_s[_eD])\n    return (_s[_eD] + (_hb + _tamper + _tp1 * 3 + _tp2 * 5 + _tp3 * 7) * 2246822519) % 4294967296\n  end\n  return (_hb + _tamper + _tp1 * 3 + _tp2 * 5 + _tp3 * 7) * 2246822519 % 4294967296\nend\nlocal _empty = { n = 0 }\n-- Registry of this VM's own closures (weak keys) for direct calls.\nlocal ", ctx.n("vmc"), " = ", ctx.p("sm"), "({}, { [\"\\95\\95\\109\\111\\100\\101\"] = \"\\107\" })\nlocal ", ctx.n("handlers"), " = {\n  ", &ctx.gen_name("h"), " = ", ctx.n("pcall"), ", ", &ctx.gen_name("h"), " = ", ctx.n("bxor"), ", ", &ctx.gen_name("h"), " = ", ctx.n("concat"), ",\n  ", &ctx.gen_name("h"), " = ", ctx.n("floor"), ", ", &ctx.gen_name("h"), " = ", ctx.n("rawget"), ",\n}\nlocal ", ctx.n("tick"), " = 0\nlocal ", ctx.n("chash"), " = 0\nlocal ", ctx.n("gcache"), " = {}\nlocal ", ctx.n("se"), " = ", if external { "_pkg[13] ~= 1" } else { if static_env_false { "false" } else { "true" } }, "\nlocal _rehashPi = 1\nlocal _rehashIi = 1\nlocal _rehashH = nil\nlocal _wipePi = 1\nlocal _wipeKi = 1\nlocal function ", ctx.n("gtk"), "()\n  _yldUser()\n  ", ctx.n("gcache"), " = {}\n  -- Rotating integrity re-hash (2026-12-14): each guardian tick\n  -- (every 16384 instructions) re-hashes a bounded slice of one\n  -- proto's encoded bytecode arrays and header fields, comparing\n  -- against the build-time embedded encHash. A mismatch poisons\n  -- constant decoding and wipes decoded constants. The slice is\n  -- small enough to bound FPS impact.\n  if #", ctx.n("protos"), " > 0 then\n    local _budget = 24\n    while _budget > 0 do\n      local _p = ", ctx.n("protos"), "[_rehashPi]\n      if _p.cOp == nil then\n        _rehashPi = _rehashPi % #", ctx.n("protos"), " + 1\n        _budget = _budget - 1\n      elseif _rehashH == nil then\n        local _h = 2166136261 % 2147483647\n        _h = (_h * 31 + _p.nParams % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.maxRegs % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.minB % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.minC % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.nIns % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + (_p._nk or 0) % 1000003 + 7) % 2147483647\n        _rehashH = _h\n        _rehashIi = 1\n      end\n      if _p.cOp ~= nil then\n      local _n = _p.nIns\n      local _h = _rehashH\n      while _budget > 0 and _rehashIi <= _n do\n        local _i = _rehashIi\n        _h = (_h * 31 + _p.cOp[_i] % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.cA[_i] % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.cB[_i] % 1000003 + 7) % 2147483647\n        _h = (_h * 31 + _p.cC[_i] % 1000003 + 7) % 2147483647\n        _rehashIi = _i + 1\n        _budget = _budget - 1\n      end\n      _rehashH = _h\n      if _rehashIi > _n then\n        _h = (_h * 31 + _p.hash % 1000003 + 7) % 2147483647\n        if _h ~= _p.encHash and _tamper == 0 then\n          _tamper = 1\n          _hb = 1\n          _tp2 = 1\n          for _pi2 = 1, #", ctx.n("protos"), " do\n            local _kd = ", ctx.n("protos"), "[_pi2].Kdec\n            if _kd ~= nil then\n              for _ki2 = 1, ", ctx.n("protos"), "[_pi2]._nk or 0 do _kd[_ki2] = ", ctx.n("noc"), " end\n            end\n          end\n        end\n        _rehashH = nil\n        _rehashPi = _rehashPi % #", ctx.n("protos"), " + 1\n        _budget = _budget - 1\n      end\n      end\n    end\n    -- Decoded-constant TTL (2026-12-14; 128 slots per tick on\n    -- 2026-12-15; 64 per 16384-instruction tick since the\n    -- 2026-12-16 per-frame lightening): rotating wipe of Kdec\n    -- slots so plaintext constants do not stay resident for the\n    -- whole run; they re-decode lazily on next use. The wipe\n    -- loop itself is bounded and the re-decode cost is paid only\n    -- for constants actually touched again. Tradeoff: an idle\n    -- constant's plaintext lifetime is up to 4x longer than the\n    -- 128/8192 setting; guardian cost per instruction drops.\n    local _wb = 64\n    while _wb > 0 do\n      local _p = ", ctx.n("protos"), "[_wipePi]\n      local _kd = _p.Kdec\n      local _nk = _kd and (_p._nk or 0) or 0\n      while _wb > 0 and _wipeKi <= _nk do\n        _kd[_wipeKi] = ", ctx.n("noc"), "\n        _wipeKi = _wipeKi + 1\n        _wb = _wb - 1\n      end\n      if _wipeKi > _nk then\n        _wipeKi = 1\n        _wipePi = _wipePi % #", ctx.n("protos"), " + 1\n        _wb = _wb - 1\n      end\n    end\n  end\n  local _s = ", ctx.n("sink"), "()\n  if _s ~= nil then\n    ", ctx.n("sinkc"), " = _s\n", &(if at_mix { cat(&["    if ", ctx.n("type"), "(_s[_eD]) == _eTy3 then ", ctx.n("sdl"), "(_s[_eD]) end\n"]) } else { String::new() }), "    if ", ctx.n("type"), "(_s[_eG]) == _eTy1 and ", ctx.n("type"), "(_s[_eG][_eT]) == _eTy2 then\n      local _passHash = ", ctx.n("chash"), "\n      if _tamper ~= 0 or _tp2 ~= 0 then _passHash = (_passHash + 2246822519) % 4294967296 end\n      ", ctx.n("pcall"), "(_s[_eG][_eT], _passHash, ", ctx.n("handlers"), ")\n    end\n  end\nend\n", (if external { "" } else { &chunk_group_src[2] }), "\nlocal function ", ctx.n("getg"), "(_name)\n  if ", ctx.n("genv"), " ~= nil then\n    local _v = ", ctx.n("genv"), "[_name]\n    if _v ~= nil then return _v end\n  end\n  local _v = ", ctx.n("env"), "[_name]\n  if _v ~= nil then return _v end\n  if _G ~= nil then\n    _v = _G[_name]\n    if _v ~= nil then return _v end\n  end\n  if _name == _eS1 then return ", ctx.n("tostr"), " end\n  if _name == _eS2 then return ", ctx.n("band"), " end\n  if _name == _eS3 then return ", ctx.p("bo"), " end\n  if _name == _eS4 then return ", ctx.n("bxor"), " end\n  if _name == _eS5 then return ", ctx.p("bn"), " end\n  if _name == _eS6 then return ", ctx.p("ls"), " end\n  if _name == _eS7 then return ", ctx.p("rs2"), " end\n  if _name == _eS8 then return function(a, b) return ", ctx.n("floor"), "(a / b) end end\n  return nil\nend\n", &(if external { cat(&["local ", ctx.n("blob"), " = _pkg[1]\nlocal ", ctx.n("key"), " = _pkg[2]\nlocal ", ctx.n("nonce"), " = _pkg[3]"]) } else { cat(&[&chunk_group_src[3], "\nlocal ", ctx.n("blob"), "\n", &blob_assembly, "\nlocal _kShareB = {", &ctx.share_exprs(&key_share_b), "}\nlocal _nShareB = {", &ctx.share_exprs(&nonce_share_b), "}\nlocal ", ctx.n("key"), " = {}\nlocal ", ctx.n("nonce"), " = {}\nfor i = 1, 32 do ", ctx.n("key"), "[i] = ", ctx.n("bxor"), "(", ctx.n("bxor"), "(_kShareA[i], _kShareB[i]), _ks[((i - 1) * 7) % 1024 + 1]) end\nfor i = 1, 12 do ", ctx.n("nonce"), "[i] = ", ctx.n("bxor"), "(", ctx.n("bxor"), "(_nShareA[i], _nShareB[i]), _ks[((i - 1) * 7) % 1024 + 1]) end\n_kShareA = nil\n_kShareB = nil\n_nShareA = nil\n_nShareB = nil"]) }), "\n", &(if has_delta_pad { cat(&[(if external { "if _pkg[9] ~= 0 then\n" } else { "" }), "do\n  local _pad = 0\n  if ", ctx.n("genv"), " ~= nil and ", ctx.n("type"), "(", ctx.n("genv"), "[_eV]) == _eTy3 then\n    _pad = ", ctx.n("genv"), "[_eV]\n  elseif ", ctx.n("type"), "(", ctx.n("env"), "[_eV]) == _eTy3 then\n    _pad = ", ctx.n("env"), "[_eV]\n  elseif _G ~= nil and ", ctx.n("type"), "(_G[_eV]) == _eTy3 then\n    _pad = _G[_eV]\n  end\n  for i = 1, 32 do\n    local _pb = ", ctx.n("floor"), "(_pad / 256 ^ ((i - 1) % 4)) % 256\n    ", ctx.n("key"), "[i] = ", ctx.n("bxor"), "(", ctx.n("key"), "[i], _pb)\n  end\nend", (if external { "\nend" } else { "" })]) } else { String::new() }), "\n_unchain(", ctx.n("key"), ", 1262836001)\n_unchain(", ctx.n("nonce"), ", 1313820227)\n", &(if external || context_bound { cat(&[(if external { "if _pkg[11] == 1 then\n" } else { "" }), "do\n  local _ctxId = 0\n  local _okCtx, _ctxVal = ", ctx.n("pcall"), "(function() return ", ctx.p("rs"), "(", &ctx.enc_name("game"), ")[", ctx.p("dn"), "(", &ctx.enc_name("PlaceId"), ")] end)\n  if _okCtx and ", ctx.n("type"), "(_ctxVal) == _eTy3 then _ctxId = _ctxVal end\n  if _ctxId == 0 then ", ctx.n("error"), "(104729) end\n  local _ctxState = ", ctx.n("bxor"), "(", ctx.n("bxor"), "(_ctxId % 4294967296, (", ctx.n("floor"), "(_ctxId / 4294967296) * 2654435761) % 4294967296), 2654435769)\n  if _ctxState == 0 then _ctxState = 305419896 end\n  for i = 1, 32 do\n    _ctxState = ", ctx.n("bxor"), "(_ctxState, (_ctxState * 8192) % 4294967296)\n    _ctxState = ", ctx.n("bxor"), "(_ctxState, ", ctx.n("floor"), "(_ctxState / 131072))\n    _ctxState = ", ctx.n("bxor"), "(_ctxState, (_ctxState * 32) % 4294967296)\n    ", ctx.n("key"), "[i] = ", ctx.n("bxor"), "(", ctx.n("key"), "[i], _ctxState % 256)\n  end\nend", (if external { "\nend" } else { "" })]) } else { String::new() }), "\nlocal function ", ctx.n("b85"), "(_s, _len)\n  local _out = {}\n  local _pos = 0\n  local _sn = #_s\n  local _groups = ", ctx.n("floor"), "(_sn / 5)\n  for _g = 0, _groups - 1 do\n    local _i = _g * 5 + 1\n    local _a, _b, _c, _d, _e = ", ctx.n("byte"), "(_s, _i, _i + 4)\n    local _acc = (((_a - 33) * 85 + (_b - 33)) * 85 + (_c - 33)) * 85 + (_d - 33)\n    _acc = _acc * 85 + (_e - 33)\n    _out[_pos + 4] = _acc % 256\n    _acc = ", ctx.n("floor"), "(_acc / 256)\n    _out[_pos + 3] = _acc % 256\n    _acc = ", ctx.n("floor"), "(_acc / 256)\n    _out[_pos + 2] = _acc % 256\n    _out[_pos + 1] = ", ctx.n("floor"), "(_acc / 256)\n    _pos = _pos + 4\n    if _g % 8192 == 8191 then _yld() end\n  end\n  for i = _len + 1, _pos do _out[i] = nil end\n  return _out\nend\nlocal function ", ctx.n("chacha"), "(_key, _nonce, _input)\n  local _consts = { ", &ch_consts_expr(&ctx, &ch_consts), " }\n  local function _word(_t, _i)\n    return _t[_i] + _t[_i + 1] * 256 + _t[_i + 2] * 65536 + _t[_i + 3] * 16777216\n  end\n  local _out = {}\n  local _counter = 0\n  local _pos = 1\n  local _inLen = #_input\n  local _cpA = {", &join_nums(&ch_perm[0..4], ","), "}\n  local _cpB = {", &join_nums(&ch_perm[4..12], ","), "}\n  local _cpC = {", &join_nums(&ch_perm[13..16], ","), "}\n  local _cpAll = {", &join_nums(&ch_perm, ","), "}\n  local _st = {}\n  local _w = {}\n  local function _qr(", &qr_order.join(", "), ")\n    _w[a] = (_w[a] + _w[b]) % 4294967296\n    _w[d] = ", ctx.n("lrot"), "(", ctx.n("bxor"), "(_w[d], _w[a]), 16)\n    _w[c] = (_w[c] + _w[d]) % 4294967296\n    _w[b] = ", ctx.n("lrot"), "(", ctx.n("bxor"), "(_w[b], _w[c]), 12)\n    _w[a] = (_w[a] + _w[b]) % 4294967296\n    _w[d] = ", ctx.n("lrot"), "(", ctx.n("bxor"), "(_w[d], _w[a]), 8)\n    _w[c] = (_w[c] + _w[d]) % 4294967296\n    _w[b] = ", ctx.n("lrot"), "(", ctx.n("bxor"), "(_w[b], _w[c]), 7)\n  end\n  while _pos <= _inLen do\n    for i = 1, 4 do _st[_cpA[i]] = _consts[i] end\n    for i = 0, 7 do _st[_cpB[i + 1]] = _word(_key, i * 4 + 1) end\n    _st[", &num(ch_perm[12]), "] = _counter\n    for i = 0, 2 do _st[_cpC[i + 1]] = _word(_nonce, i * 4 + 1) end\n    for i = 1, 16 do _w[i] = _st[i] end\n    for _round = 1, 10 do\n      ", &ctx.qr_call(1, 5, 9, 13), "\n      ", &ctx.qr_call(2, 6, 10, 14), "\n      ", &ctx.qr_call(3, 7, 11, 15), "\n      ", &ctx.qr_call(4, 8, 12, 16), "\n      ", &ctx.qr_call(1, 6, 11, 16), "\n      ", &ctx.qr_call(2, 7, 12, 13), "\n      ", &ctx.qr_call(3, 8, 9, 14), "\n      ", &ctx.qr_call(4, 5, 10, 15), "\n    end\n    for i = 1, 16 do\n      local _slot = _cpAll[i]\n      local _wordOut = (_w[_slot] + _st[_slot]) % 4294967296\n      for j = 0, 3 do\n        if _pos <= _inLen then\n          _out[_pos] = ", ctx.n("bxor"), "(_input[_pos], _wordOut % 256)\n          _pos = _pos + 1\n        end\n        _wordOut = ", ctx.n("floor"), "(_wordOut / 256)\n      end\n    end\n    _counter = _counter + 1\n    if _counter % 256 == 0 then _yld() end\n  end\n  return _out\nend\nlocal function ", ctx.n("lz"), "(_input)\n  local _out = {}\n  local _pos = 1\n  local _i = 1\n  local _inLen = #_input\n  local _yTick = 0\n  while _i <= _inLen do\n    _yTick = _yTick + 1\n    if _yTick % 8192 == 0 then _yld() end\n    local _ctrl = _input[_i]\n    _i = _i + 1\n    if _ctrl < _lzT then\n      local _len = _ctrl + 1\n      for j = 1, _len do\n        _out[_pos] = _input[_i]\n        _pos = _pos + 1\n        _i = _i + 1\n      end\n    else\n      local _len = _ctrl - _lzT + 3\n      local _ov = _lzSwap == 1 and (_input[_i + 1] * 256 + _input[_i]) or (_input[_i] * 256 + _input[_i + 1])\n      local _off = ", ctx.n("bxor"), "(_ov, _lzXor)\n      _i = _i + 2\n      local _start = _pos - _off\n      for j = 0, _len - 1 do\n        _out[_pos] = _out[_start + j]\n        _pos = _pos + 1\n      end\n    end\n  end\n  return _out\nend\n", &fmt3_head, "local _encBytes = _unchain(_rawBytes, 2970340094)\n", &diag_line(diag, "wrap_b85"), "local _compBytes = ", ctx.n("chacha"), "(", ctx.n("key"), ", ", ctx.n("nonce"), ", _encBytes)\n", &diag_line(diag, "wrap_decrypt"), "local ", ctx.n("data"), " = ", ctx.n("lz"), "(_compBytes)\n", &diag_line(diag, "wrap_inflate"), "\nlocal ", ctx.n("fnv"), " = 2166136261\nfor i = 1, #", ctx.n("data"), " do\n  local _db = ", ctx.n("data"), "[i]\n  if _db == nil then ", ctx.n("error"), "(104729) end\n  ", ctx.n("fnv"), " = ", ctx.n("bxor"), "(", ctx.n("fnv"), ", _db)\n  ", ctx.n("fnv"), " = ((", ctx.n("fnv"), " % 65536) * 16777619 + ((", ctx.n("floor"), "(", ctx.n("fnv"), " / 65536) * 16777619) % 65536) * 65536) % 4294967296\nend\nif ", ctx.n("bxor"), "(", ctx.n("fnv"), ", _unmix(", &(if external { "_pkg[5]".to_string() } else { cat(&[ctx.n("bxor"), "(", &num(checksum_share_a), ", ", &num(checksum_share_b), ")"]) }), ", 3320582708)) ~= 0 then _tamper = 1 ", ctx.n("error"), "(104729) end\n", &diag_line(diag, "wrap_verify"), "\nlocal ", ctx.n("pos"), " = 1\nlocal function ", ctx.n("reader"), "()\n  local _v = 0\n  local _shift = 1\n  while true do\n    local _b = ", ctx.n("data"), "[", ctx.n("pos"), "]\n    if _fmt2 then _b = ", ctx.n("bxor"), "((_b * _viInv) % 256, _ks[(", ctx.n("pos"), " - 1) % 1024 + 1]) end\n    ", ctx.n("pos"), " = ", ctx.n("pos"), " + 1\n    _v = _v + (_b % 128) * _shift\n    if _b < 128 then break end\n    _shift = _shift * 128\n  end\n  return _v\nend\nlocal function _rawStr(_off, _len)\n  if _len == 0 then return \"\" end\n  if _len <= 1024 then\n    return ", ctx.n("char"), "(", ctx.n("unpack"), "(", ctx.n("data"), ", _off, _off + _len - 1))\n  end\n  local _parts = {}\n  local _p = _off\n  local _remain = _len\n  while _remain > 0 do\n    local _take = _remain\n    if _take > 1024 then _take = 1024 end\n    _parts[#_parts + 1] = ", ctx.n("char"), "(", ctx.n("unpack"), "(", ctx.n("data"), ", _p, _p + _take - 1))\n    _p = _p + _take\n    _remain = _remain - _take\n  end\n  return ", ctx.n("concat"), "(_parts)\nend\nlocal _nprotos = ", ctx.n("reader"), "()\nfor _pi = 1, _nprotos do\n  local _proto = { id = _pi - 1 }\n  _proto.nParams = ", ctx.n("reader"), "()\n  local _vflags = ", ctx.n("data"), "[", ctx.n("pos"), "]\n  ", ctx.n("pos"), " = ", ctx.n("pos"), " + 1\n  _proto.isVararg = _vflags % 2 == 1\n  _proto.usesVararg = ", ctx.n("floor"), "(_vflags / 2) % 2 == 1\n  _proto.maxRegs = ", ctx.n("reader"), "()\n  _proto.regionMode = ", ctx.n("reader"), "()\n  _proto.splitIndex = ", ctx.n("reader"), "()\n  local _nk = ", ctx.n("reader"), "()\n  _proto._nk = _nk\n  local _kFill, _kdFill\n  _proto.K, _kFill = _obsTable()\n  _proto.Kdec, _kdFill = _obsTable()\n  ", ctx.p("sm"), "(_proto, _obsMt)\n  for _ki = 1, _nk do _kdFill(_ki, ", ctx.n("noc"), ") end\n  for _ki = 1, _nk do\n    local _tag = ", ctx.n("data"), "[", ctx.n("pos"), "]\n    ", ctx.n("pos"), " = ", ctx.n("pos"), " + 1\n    local _entry = { tag = _tag, raw = \"\", len = 0 }\n    if _tag == 3 then\n      _entry.len = 8\n      _entry.raw = _rawStr(", ctx.n("pos"), ", 8)\n      ", ctx.n("pos"), " = ", ctx.n("pos"), " + 8\n    elseif _tag == 5 then\n      local _p = ", ctx.n("reader"), "()\n      local _q = ", ctx.n("reader"), "()\n      if _p % 2 == 0 then _p = ", ctx.n("floor"), "(_p / 2) else _p = -", ctx.n("floor"), "((_p + 1) / 2) end\n      if _q % 2 == 0 then _q = ", ctx.n("floor"), "(_q / 2) else _q = -", ctx.n("floor"), "((_q + 1) / 2) end\n      _entry.raw = { _p, _q }\n    elseif _tag >= 4 then\n      _entry.len = ", ctx.n("reader"), "()\n      _entry.raw = _rawStr(", ctx.n("pos"), ", _entry.len)\n      ", ctx.n("pos"), " = ", ctx.n("pos"), " + _entry.len\n    end\n    _kFill(_ki, _entry)\n  end\n  _proto.cipherMod = ", ctx.n("reader"), "()\n", &(if stream_cipher { cat(&["  if _proto.cipherMod > 0 then\n    _proto._mod = _proto.cipherMod\n    _proto._s0 = ", &seed_expr, " % 1024\n    _proto._k0 = 567\n    _proto._s1 = ", &seed_expr, " % _proto._mod\n    _proto._k1 = 2654435761 % _proto._mod\n    _proto._s2 = (", &seed_expr, " * 31) % _proto._mod\n    _proto._k2 = 2246822519 % _proto._mod\n  else\n    _proto._mod = 9007199254740992\n    _proto._s0, _proto._k0, _proto._s1, _proto._k1, _proto._s2, _proto._k2 = ", &seed_expr, " % 1024, 567, 0, 0, 0, 0\n  end\n"]) } else { String::new() }), "  local _minB = ", ctx.n("reader"), "()\n  if _minB % 2 == 0 then _proto.minB = _minB / 2 else _proto.minB = -(_minB + 1) / 2 end\n  local _minC = ", ctx.n("reader"), "()\n  if _minC % 2 == 0 then _proto.minC = _minC / 2 else _proto.minC = -(_minC + 1) / 2 end\n  local _nins = ", ctx.n("reader"), "()\n  _proto.nIns = _nins\n  _proto.cOp = {}\n  _proto.cA = {}\n  _proto.cB = {}\n  _proto.cC = {}\n  for _ii = 1, _nins do\n    _proto.cOp[_ii] = ", ctx.n("data"), "[", ctx.n("pos"), "]\n    ", ctx.n("pos"), " = ", ctx.n("pos"), " + 1\n    _proto.cA[_ii] = ", ctx.n("reader"), "()\n", &(if stream_cipher { cat(&["    _proto.cB[_ii] = ", ctx.n("reader"), "() - _proto._s1\n    _proto.cC[_ii] = ", ctx.n("reader"), "() - _proto._s2"]) } else { cat(&["    _proto.cB[_ii] = ", ctx.n("reader"), "()\n    _proto.cC[_ii] = ", ctx.n("reader"), "()"]) }), "\n  end\n  local _nchild = ", ctx.n("reader"), "()\n  _proto.childIds = {}\n  for _ci = 1, _nchild do _proto.childIds[_ci] = ", ctx.n("reader"), "() end\n  local _nup = ", ctx.n("reader"), "()\n  _proto.upvalues = {}\n  for _ui = 1, _nup do\n    local _uv = ", ctx.n("reader"), "()\n    if _uv % 2 == 0 then _proto.upvalues[_ui] = _uv / 2\n    else _proto.upvalues[_ui] = -(_uv + 1) / 2 end\n  end\n  _proto.hash = ", ctx.n("reader"), "()\n  _proto.encHash = ", ctx.n("reader"), "()\n  if _vflags >= 4 then\n    _proto._dseed = ", ctx.n("reader"), "()\n    local _nchk = ", ctx.n("reader"), "()\n    local _kchk = {}\n    local _pcAcc = 0\n    for _ci2 = 1, _nchk do\n      _pcAcc = _pcAcc + ", ctx.n("reader"), "()\n      _kchk[_pcAcc] = ", ctx.n("reader"), "()\n    end\n    _proto._kchk = _kchk\n  else\n    _proto._dseed = 0\n    _proto._kchk = {}\n    _proto._dtab = _oldTab\n  end\n  _proto._frame = ", &frame_ctor, "\n  ", ctx.n("protos"), "[_pi] = _proto\nend\nfor _pi = 1, _nprotos do\n  local _proto = ", ctx.n("protos"), "[_pi]\n  _proto.children = {}\n  for _ci = 1, #_proto.childIds do\n    _proto.children[_ci] = ", ctx.n("protos"), "[_proto.childIds[_ci] + 1]\n  end\n  _proto.childIds = nil\nend\n-- Guardian tick baseline is a single chunk hash: aggregate every proto\n-- hash once here so ticks from different protos report the same value\n-- (per-proto hashes would look like tampering to the guardian).\nfor _pi = 1, _nprotos do\n  ", ctx.n("chash"), " = (", ctx.n("chash"), " * 31 + ", ctx.n("protos"), "[_pi].hash + ", ctx.n("protos"), "[_pi].nIns * 4) % 4294967296\nend\ndo\n  -- Embedded expected aggregate (2026-12-14): mismatch against the\n  -- build-time expectation poisons constant decoding instead of\n  -- registering a tampered baseline with the guardian (no TOFU).\n  local _expect = _unmix(", &(if external { "_pkg[10]".to_string() } else { cat(&[ctx.n("bxor"), "(", &num(expect_share_a), ", ", &num(expect_share_b), ")"]) }), ", 3850016886)\n  if _expect ~= nil and _expect ~= 0 and _expect ~= ", ctx.n("chash"), " then\n    _hb = 1\n    _tamper = 1\n  end\n  -- Plaintext lifetime (2026-12-14): the decrypted byte table,\n  -- compressed bytes, key and nonce are wiped once protos and\n  -- encoded constant strings have been extracted.\n  for i = 1, #", ctx.n("data"), " do ", ctx.n("data"), "[i] = 0 end\n  ", ctx.n("data"), " = nil\n  for i = 1, #_compBytes do _compBytes[i] = 0 end\n  _compBytes = nil\n  for i = 1, #_encBytes do _encBytes[i] = 0 end\n  _encBytes = nil\n  for i = 1, #", ctx.n("key"), " do ", ctx.n("key"), "[i] = 0 end\n  ", ctx.n("key"), " = nil\n  for i = 1, #", ctx.n("nonce"), " do ", ctx.n("nonce"), "[i] = 0 end\n  ", ctx.n("nonce"), " = nil\n  ", ctx.n("blob"), " = nil\nend\nend\n", &diag_line(diag, "wrap_compile"), &diag_line(diag, "vm_kdecoded"), "\n", &mat_src, "\nlocal function _decChunk(proto, _idx, _raw, _off, _len, _chunkIdx)\n  local _h = (", &seed_expr, " % 1000003 + (proto.id + 1) * 40503 +\n    (_idx + 1) * 251 + _chunkIdx * 101) % 1000003\n  local _p = _h % 251\n  local _q = (_h * 7) % 251\n  local _r = (_h * 13) % 251\n  local _out = {}\n  if _cvar == 0 then\n    local _inv = _cinvs[_h % 6 + 1]\n    for i = 1, _len do\n      local _j = i - 1\n      local _poly = (_p * _j * _j + _q * _j + _r) % 256\n      _out[i] = ((", ctx.n("byte"), "(_raw, _off + i) - _poly) % 256 * _inv) % 256\n    end\n  else\n    local _state = ", ctx.n("bxor"), "(", &seed_expr, ", ", ctx.n("bxor"), "((proto.id + 1) * 2654435761 % 4294967296, (_idx + 1) * 2246822507 % 4294967296))\n    _state = ", ctx.n("bxor"), "(_state, (_chunkIdx + 1) * 668265263 % 4294967296)\n    if _state == 0 then _state = 0x1234567 end\n    local _rot = 1 + _h % 7\n    for i = 1, _len do\n      _state = ", ctx.n("bxor"), "(_state, (_state * 8192) % 4294967296)\n      _state = ", ctx.n("bxor"), "(_state, ", ctx.n("floor"), "(_state / 131072))\n      _state = ", ctx.n("bxor"), "(_state, (_state * 32) % 4294967296)\n      local _kb = _state % 256\n      local _stored = ", ctx.n("byte"), "(_raw, _off + i)\n      if _cvar == 1 then\n        local _j = i - 1\n        local _poly = (_p * _j * _j + _q * _j + _r) % 256\n        _out[i] = (_stored - _kb - _poly) % 256\n      else\n        local _x = ", ctx.n("floor"), "(_stored / 2 ^ _rot) + (_stored % 2 ^ _rot) * 2 ^ (8 - _rot)\n        _out[i] = ", ctx.n("bxor"), "(_x, _kb)\n      end\n    end\n  end\n  return _out\nend\nlocal function _chunkPerm(_n, proto, _idx)\n  local _perm2 = {}\n  for i = 1, _n do _perm2[i] = i - 1 end\n  local _state = ", ctx.n("bxor"), "(", &seed_expr, ", ", ctx.n("bxor"), "((proto.id + 1) * 2654435761 % 4294967296, (_idx + 1) * 2246822507 % 4294967296))\n  _state = ", ctx.n("bxor"), "(_state, 334515)\n  if _state == 0 then _state = 0x1234567 end\n  for i = _n, 2, -1 do\n    _state = ", ctx.n("bxor"), "(_state, (_state * 8192) % 4294967296)\n    _state = ", ctx.n("bxor"), "(_state, ", ctx.n("floor"), "(_state / 131072))\n    _state = ", ctx.n("bxor"), "(_state, (_state * 32) % 4294967296)\n    local _j = _state % i + 1\n    local _t = _perm2[i]\n    _perm2[i] = _perm2[_j]\n    _perm2[_j] = _t\n  end\n  return _perm2\nend\nlocal function _bytesStr(_bytes)\n  local _n = #_bytes\n  if _n == 0 then return \"\" end\n  if _n <= 1024 then return ", ctx.n("char"), "(", ctx.n("unpack"), "(_bytes, 1, _n)) end\n  local _parts = {}\n  local _pos = 1\n  while _pos <= _n do\n    local _take = _n - _pos + 1\n    if _take > 1024 then _take = 1024 end\n    _parts[#_parts + 1] = ", ctx.n("char"), "(", ctx.n("unpack"), "(_bytes, _pos, _pos + _take - 1))\n    _pos = _pos + _take\n  end\n  return ", ctx.n("concat"), "(_parts)\nend\nlocal function _buildDialect(proto)\n  local _perm3 = {}\n  for i = 1, 108 do _perm3[i] = i - 1 end\n  local _state = ", ctx.n("bxor"), "(proto._dseed, 2654435769)\n  if _state == 0 then _state = 19088743 end\n  for i = 108, 2, -1 do\n    _state = ", ctx.n("bxor"), "(_state, (_state * 8192) % 4294967296)\n    _state = ", ctx.n("bxor"), "(_state, ", ctx.n("floor"), "(_state / 131072))\n    _state = ", ctx.n("bxor"), "(_state, (_state * 32) % 4294967296)\n    local _j = _state % i + 1\n    local _t = _perm3[i]\n    _perm3[i] = _perm3[_j]\n    _perm3[_j] = _t\n  end\n  local _tab = {}\n  local _inv = {}\n  for _canon = 0, 107 do\n    _tab[_perm3[_canon + 1] + 1] = _stCanon[_canon + 1]\n    _inv[_perm3[_canon + 1] + 1] = _canon\n  end\n  for i = 109, 128 do _tab[i] = _decoySt[(i + proto._dseed) % #_decoySt + 1] end\n  proto._dtab = _tab\n  proto._dinv = _inv\n  proto._deo = _perm3[45]\n  return _tab\nend\n", &predecode_src, &str_dec_all, "local function ", ctx.n("constv"), "(proto, _idx)\n  local _entry = proto.K[_idx + 1]\n  local _tag = _entry.tag\n  if _tag <= 2 then\n    local _v\n    if _tag == 2 then _v = true elseif _tag == 1 then _v = false end\n    proto.Kdec[_idx + 1] = _v\n    return _v\n  end\n  local _isUser = proto.regionMode == 1 or (proto.regionMode == 2 and _idx >= proto.splitIndex)\n  if _tag == 3 or _tag == 5 or _tag == 6 then\n    local _v\n    if _tag == 5 then\n      _v = _entry.raw[1] - _entry.raw[2]\n    else\n      local _b\n      if _tag == 6 then\n        _b = _decChunk(proto, _idx, _entry.raw, 0, 8, 0)\n      else\n        _b = {}\n        for j = 1, 8 do _b[j] = ", ctx.n("byte"), "(_entry.raw, j) end\n      end\n      local _b8 = _b[8]\n      local _sign = 1\n      if _b8 >= 128 then _sign = -1 end\n      local _exp = (_b8 % 128) * 16 + ", ctx.n("floor"), "(_b[7] / 16)\n      local _mant = (_b[7] % 16) / 16\n      local _scale = 1 / 256\n      for j = 5, 0, -1 do\n        _mant = _mant + _b[j + 1] * _scale / 16\n        _scale = _scale / 256\n      end\n      if _exp == 0 then\n        _v = _sign * _mant * 2 ^ -1022\n      elseif _exp == 2047 then\n        if _mant == 0 then _v = _sign * ", ctx.p("hg"), " else _v = 0 / 0 end\n      else\n        _v = _sign * (1 + _mant) * 2 ^ (_exp - 1023)\n      end\n      if _v == ", ctx.n("floor"), "(_v) and _v < 9007199254740992 and _v > -9007199254740992 then\n        _v = ", ctx.n("floor"), "(_v)\n      end\n    end\n    local _d = ", ctx.n("deltac"), "\n    ", &(if at_mix { cat(&["if _isUser then\n      _d = ", ctx.n("delta"), "()\n      if _d ~= 0 then _v = _v + (_d % 1000003) end\n    end"]) } else { String::new() }), "\n    if _tamper ~= 0 then _v = _v + 1000003 end\n    if _d == ", ctx.n("deltac"), " and _tamper == 0 then proto.Kdec[_idx + 1] = _v end\n    return _v\n  end\n  ", &(if string_encoding { cat(&["\n  local _d = ", &(if at_mix { cat(&[ctx.n("delta"), "()"]) } else { "((_hb + _tamper + _tp1 * 3 + _tp2 * 5 + _tp3 * 7) * 2246822519) % 4294967296".to_string() }), "\n  local _raw = _entry.raw\n  local _len = _entry.len\n  if _tag == 7 or _tag == 8 then\n    local _sel = (_idx + proto.id) % 3\n    if _sel == 0 then return _sdecA(proto, _idx, _entry, _d, _isUser)\n    elseif _sel == 1 then return _sdecB(proto, _idx, _entry, _d, _isUser)\n    else return _sdecC(proto, _idx, _entry, _d, _isUser) end\n  end\n  local _state = ", ctx.n("bxor"), "(", &seed_expr, ", ", ctx.n("bxor"), "((proto.id + 1) * 2654435761 % 4294967296, (_idx + 1) * 2246822507 % 4294967296))\n  if _state == 0 then _state = 0x1234567 end\n  local _out = {}\n  for i = 1, _len do\n    _state = ", ctx.n("bxor"), "(_state, (_state * 8192) % 4294967296)\n    _state = ", ctx.n("bxor"), "(_state, ", ctx.n("floor"), "(_state / 131072))\n    _state = ", ctx.n("bxor"), "(_state, (_state * 32) % 4294967296)\n    local _kb = _state % 256\n    if _d ~= 0 and ", (if at_mix { "(_isUser or _tamper ~= 0)" } else { "true" }), " then\n      _kb = ", ctx.n("bxor"), "(_kb, ", ctx.n("floor"), "(_d / 256 ^ ((i - 1) % 4)) % 256)\n    end\n    _out[i] = ", ctx.n("char"), "(", ctx.n("bxor"), "(", ctx.n("byte"), "(_raw, i), _kb))\n  end\n  local _decoded = ", ctx.n("concat"), "(_out)\n  if _d == ", ctx.n("deltac"), " and _tamper == 0 and _hb == 0 then proto.Kdec[_idx + 1] = _decoded end\n  return _decoded"]) } else { cat(&["\n  local _chars = {}\n  for i = 1, _entry.len do _chars[i] = ", ctx.n("char"), "(", ctx.n("byte"), "(_entry.raw, i)) end\n  local _decoded = ", ctx.n("concat"), "(_chars)\n  proto.Kdec[_idx + 1] = _decoded\n  return _decoded"]) }), "\nend\nlocal ", ctx.n("run"), ", ", ctx.n("rargs"), ", ", ctx.n("dcl"), ", ", ctx.n("rn0"), ", ", ctx.n("rn3"), "\nlocal function ", ctx.n("exec"), "(proto, upvals, R, varargs, top, _fr)\n  if _fr == nil then _fr = _mat(proto) end\n  if not proto._pre then _predecode(proto) end\n  local pc = 1\n  local cOp, cA, cB, cC, Kdec, _mr =\n    _fr[1], _fr[2], _fr[3], _fr[4], _fr[6], _fr[7]\n  while true do\n    local st = cOp[pc]\n    local A = cA[pc]\n    local B = cB[pc]\n    local C = cC[pc]\n    pc = pc + 1\n    ", &(if debug_trace { "print(\"[VM]\", pc - 2, st, A, B, C)".to_string() } else { String::new() }), "\n    ", &dispatch, "\n    end\n  end\nend\n", ctx.n("dcl"), " = function(R, A, _cb, _cc, top)\n", &ctx.call_body(None, None, false), "\nend\n", ctx.n("run"), " = function(proto, upvals, args)\n  local R = ", ctx.n("pgt"), "(proto.maxRegs)\n  for i = 1, proto.nParams do R[i - 1] = args[i] end\n  local varargs = _empty\n  if proto.usesVararg then\n    varargs = { n = ", ctx.p("mx"), "(args.n - proto.nParams, 0) }\n    for i = 1, varargs.n do varargs[i] = args[proto.nParams + i] end\n  end\n  return ", ctx.n("exec"), "(proto, upvals, R, varargs, proto.nParams - 1, proto._frame)\nend\n", ctx.n("rargs"), " = function(proto, upvals, callerR, base, nargs)\n  local R = ", ctx.n("pgt"), "(proto.maxRegs)\n  local _lim = proto.nParams\n  if nargs < _lim then _lim = nargs end\n  if _lim == 1 then R[0] = callerR[base + 1]\n  elseif _lim == 2 then R[0] = callerR[base + 1] R[1] = callerR[base + 2]\n  elseif _lim == 3 then R[0] = callerR[base + 1] R[1] = callerR[base + 2] R[2] = callerR[base + 3]\n  elseif _lim > 3 then for i = 1, _lim do R[i - 1] = callerR[base + i] end end\n  local varargs = _empty\n  if proto.usesVararg then\n    local _nv = nargs - proto.nParams\n    if _nv < 0 then _nv = 0 end\n    varargs = { n = _nv }\n    for i = 1, _nv do varargs[i] = callerR[base + proto.nParams + i] end\n  end\n  return ", ctx.n("exec"), "(proto, upvals, R, varargs, proto.nParams - 1, proto._frame)\nend\n", &tramp_src, "\n", &diag_line(diag, "vm_main"), "local _mainRes = ", ctx.n("pack"), "(", ctx.n("run"), "(", ctx.n("protos"), "[1], {}, ", ctx.n("pack"), "(...)))\n_yInit = false\nreturn ", ctx.n("unpack"), "(_mainRes, 1, _mainRes.n)\n", (if external { "end" } else { "end)(...)" })]);

    let trimmed = code
        .split('\n')
        .map(|line| line.trim())
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let mut hardened = {
        let mut rng = ctx.rng.borrow_mut();
        harden_runtime_text(&trimmed, &mut rng, &frame_map, &vmc_map)
    };
    for (ph, json) in &chunk_placeholders {
        hardened = hardened.replacen(&json_string(ph), json, 1);
    }
    Value::String(hardened)
}
