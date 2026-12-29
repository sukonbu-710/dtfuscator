use serde_json::{json, Value};
use crate::FastMap;

use crate::ast_util::{
    assign_stmt, bin, call, collect_names, fresh_name, id, index_expr, js_to_number, js_to_uint32,
    local_stmt, num, param, rng_int, str_lit, str_lit_owned,
};
use crate::{get, get_str, truthy, type_of, Rng};

fn paren_str(v: &str) -> Value {
    json!({ "type": "ParenExpression", "expression": str_lit(v) })
}

fn esc_str(v: &str) -> Value {

    let escaped: String = v
        .chars()
        .map(|c| {
            let mut buf = [0u16; 2];
            format!("\\{}", c.encode_utf16(&mut buf)[0])
        })
        .collect();
    json!({ "type": "StringLiteral", "value": v, "escaped": escaped })
}

fn utf8_bytes(s: &str) -> &[u8] {
    s.as_bytes()
}

fn base85(bytes: &[u8]) -> String {
    let mut padded: Vec<u8> = bytes.to_vec();
    while padded.len() % 4 != 0 {
        padded.push(0);
    }
    let mut out = String::new();
    for chunk in padded.chunks_exact(4) {
        let mut v: u64 = chunk[0] as u64 * 16777216
            + chunk[1] as u64 * 65536
            + chunk[2] as u64 * 256
            + chunk[3] as u64;
        let mut chars = [0u8; 5];
        for j in (0..5).rev() {
            chars[j] = 33 + (v % 85) as u8;
            v /= 85;
        }
        out.push_str(std::str::from_utf8(&chars).unwrap());
    }
    out
}

fn frame_bytes(bytes: &[u8], rng: &mut Rng) -> Vec<u8> {
    let mut pad = 4 + rng_int(rng, 17);
    pad += (4 - ((bytes.len() + pad + 1) % 4)) % 4;
    let mut out = bytes.to_vec();
    for _ in 0..pad {
        out.push(rng_int(rng, 256) as u8);
    }
    out.push(pad as u8);
    out
}

fn chacha20_crypt(data: &[u8], key: &[u8; 32], nonce: &[u8; 12]) -> Vec<u8> {
    fn qr(x: &mut [u32; 16], a: usize, b: usize, c: usize, d: usize) {
        x[a] = x[a].wrapping_add(x[b]);
        x[d] = (x[d] ^ x[a]).rotate_left(16);
        x[c] = x[c].wrapping_add(x[d]);
        x[b] = (x[b] ^ x[c]).rotate_left(12);
        x[a] = x[a].wrapping_add(x[b]);
        x[d] = (x[d] ^ x[a]).rotate_left(8);
        x[c] = x[c].wrapping_add(x[d]);
        x[b] = (x[b] ^ x[c]).rotate_left(7);
    }
    let rd = |bytes: &[u8], i: usize| -> u32 {
        u32::from_le_bytes([bytes[i], bytes[i + 1], bytes[i + 2], bytes[i + 3]])
    };
    let mut out = vec![0u8; data.len()];
    for (block, chunk) in data.chunks(64).enumerate() {
        let state: [u32; 16] = [
            0x61707865, 0x3320646e, 0x79622d32, 0x6b206574,
            rd(key, 0), rd(key, 4), rd(key, 8), rd(key, 12),
            rd(key, 16), rd(key, 20), rd(key, 24), rd(key, 28),
            block as u32, rd(nonce, 0), rd(nonce, 4), rd(nonce, 8),
        ];
        let mut x = state;
        for _ in 0..10 {
            qr(&mut x, 0, 4, 8, 12);
            qr(&mut x, 1, 5, 9, 13);
            qr(&mut x, 2, 6, 10, 14);
            qr(&mut x, 3, 7, 11, 15);
            qr(&mut x, 0, 5, 10, 15);
            qr(&mut x, 1, 6, 11, 12);
            qr(&mut x, 2, 7, 8, 13);
            qr(&mut x, 3, 4, 9, 14);
        }
        for (i, b) in chunk.iter().enumerate() {
            let w = x[i / 4].wrapping_add(state[i / 4]);
            out[block * 64 + i] = b ^ ((w >> ((i % 4) * 8)) & 0xff) as u8;
        }
    }
    out
}

fn split_num(n: i64, rng: &mut Rng) -> Value {
    let a = 1 + rng_int(rng, 400) as i64;
    if rng_int(rng, 2) == 0 {
        bin("-", num(n + a), num(a))
    } else {
        bin("+", num(a), num(n - a))
    }
}

fn encode_name_call(
    name: &str,
    dec_name: &str,
    cf_a: i64,
    cf_b: i64,
    cf_e: i64,
    cf_m: i64,
    rng: &mut Rng,
) -> Value {
    let key = 1 + rng_int(rng, 255) as i64;
    let step = 1 + rng_int(rng, 254) as i64;
    let bytes = frame_bytes(name.as_bytes(), rng);
    let mut state = (key * cf_e + step) & 0xff;
    let encoded: Vec<u8> = bytes
        .iter()
        .enumerate()
        .map(|(idx, b)| {
            let i = idx as i64 + 1;
            let ks = (state + cf_a * i * i + step * i) & 0xff;
            let cipher = (*b as i64 ^ ks) as u8;
            state = (state * cf_m + cipher as i64 + cf_b) & 0xff;
            cipher
        })
        .collect();
    call(
        id(dec_name),
        vec![
            str_lit(&base85(&encoded)),
            split_num(key * 256 + step, rng),
        ],
    )
}

fn native_lookup(
    lib: &str,
    field: &str,
    target: &str,
    dec_name: &str,
    cf_a: i64,
    cf_b: i64,
    cf_e: i64,
    cf_m: i64,
    rng: &mut Rng,
) -> Vec<Value> {
    let env_expr = bin(
        "or",
        json!({ "type": "ParenExpression",
            "expression": bin("and", id("getfenv"), call(id("getfenv"), vec![num(0)])) }),
        id("_G"),
    );
    let lib_call = encode_name_call(lib, dec_name, cf_a, cf_b, cf_e, cf_m, rng);
    let lib_call_fb = encode_name_call(lib, dec_name, cf_a, cf_b, cf_e, cf_m, rng);
    let field_call = encode_name_call(field, dec_name, cf_a, cf_b, cf_e, cf_m, rng);
    vec![
        local_stmt(
            "lib",
            Some(bin(
                "or",
                index_expr(env_expr, lib_call),
                index_expr(id("_G"), lib_call_fb),
            )),
        ),
        local_stmt(
            "fn",
            Some(bin("and", id("lib"), index_expr(id("lib"), field_call))),
        ),
        json!({
            "type": "IfStatement",
            "condition": id("fn"),
            "thenBody": [assign_stmt(id(target), id("fn"))],
            "elseifClauses": [],
        }),
    ]
}

struct Entry {
    encoded: String,
    key: i64,
    step: i64,

    value: Option<String>,
}

struct Encoder {
    rng: Rng,
    tab_name: String,
    cf_a: i64,
    cf_b: i64,
    cf_e: i64,
    cf_m: i64,
    skip_opaque: bool,
    share_key: Option<[u8; 32]>,
    table: FastMap<String, usize>,
    entries: Vec<Entry>,
}

impl Encoder {
    fn slot_for(&mut self, value: &str) -> usize {
        if let Some(slot) = self.table.get(value) {
            return *slot;
        }
        if self.share_key.is_some() {

            let slot = self.entries.len() + 1;
            self.entries.push(Entry {
                encoded: String::new(),
                key: 0,
                step: 0,
                value: Some(value.to_string()),
            });
            self.table.insert(value.to_string(), slot);
            return slot;
        }
        let key = 1 + rng_int(&mut self.rng, 255) as i64;
        let step = 1 + rng_int(&mut self.rng, 254) as i64;
        let bytes = frame_bytes(utf8_bytes(value), &mut self.rng);
        let mut state = (key * self.cf_e + step) & 0xff;
        let encoded: Vec<u8> = bytes
            .iter()
            .enumerate()
            .map(|(idx, b)| {
                let i = idx as i64 + 1;
                let ks = (state + self.cf_a * i * i + step * i) & 0xff;
                let cipher = (*b as i64 ^ ks) as u8;
                state = (state * self.cf_m + cipher as i64 + self.cf_b) & 0xff;
                cipher
            })
            .collect();
        self.entries.push(Entry {
            encoded: base85(&encoded),
            key,
            step,
            value: None,
        });
        let slot = self.entries.len();
        self.table.insert(value.to_string(), slot);
        slot
    }

    fn transform(&mut self, node: &mut Value) {
        match node {
            Value::Array(items) => {
                for item in items.iter_mut() {
                    self.transform(item);
                }
            }
            Value::Object(_) => {
                let kind = type_of(node);
                if kind == "StringLiteral" {
                    if let Some(value) = get_str(node, "value") {
                        if !value.is_empty() {

                            let utf16_len = if value.is_ascii() {
                                value.len()
                            } else {
                                value.encode_utf16().count()
                            };
                            if self.skip_opaque
                                && utf16_len > 12
                                && !has_ascii_alpha_run(&value, 4)
                            {
                                let symbols = if value.is_ascii() {
                                    value.bytes().filter(|b| !is_opaque_allowed(*b as u16)).count()
                                } else {
                                    value
                                        .encode_utf16()
                                        .filter(|u| !is_opaque_allowed(*u))
                                        .count()
                                };
                                if symbols as f64 > (4.0f64).max(utf16_len as f64 * 0.15) {
                                    return;
                                }
                            }
                            let slot = self.slot_for(value);
                            *node = index_expr(id(&self.tab_name), num(slot as i64));
                            return;
                        }
                    }
                }

                if kind == "TypeofType" {
                    if let Some(expr) = node.as_object_mut().and_then(|o| o.get_mut("expression")) {
                        self.transform(expr);
                    }
                    return;
                }
                if kind.ends_with("Type") {
                    return;
                }
                if let Value::Object(map) = node {
                    for (k, child) in map.iter_mut() {
                        if k != "loc" {
                            self.transform(child);
                        }
                    }
                }
            }
            _ => {}
        }
    }
}

fn has_ascii_alpha_run(value: &str, min: usize) -> bool {
    let mut run = 0usize;
    for c in value.chars() {
        if c.is_ascii_alphabetic() {
            run += 1;
            if run >= min {
                return true;
            }
        } else {
            run = 0;
        }
    }
    false
}

fn is_opaque_allowed(unit: u16) -> bool {
    matches!(unit,
        0x41..=0x5a | 0x61..=0x7a | 0x30..=0x39
        | 0x20 | 0x5f | 0x2d | 0x2e | 0x2f | 0x3a | 0x7c | 0x0a | 0x09)
}

struct ShareNames<'a> {
    ks: &'a str,
    share_dec: &'a str,
    kw: &'a str,
    bx: &'a str,
    bt: &'a str,
    tp: &'a str,
    qr: &'a str,
    dec: &'a str,
    byte: &'a str,
    char_: &'a str,
    bxor: &'a str,
    concat: &'a str,
    floor: &'a str,
    sub: &'a str,
    cf_a: i64,
    cf_b: i64,
    cf_e: i64,
    cf_m: i64,
}

fn share_inject(n: &ShareNames, rng: &mut Rng) -> Vec<Value> {
    fn nil_lit() -> Value {
        json!({ "type": "NilLiteral" })
    }
    fn paren(e: Value) -> Value {
        json!({ "type": "ParenExpression", "expression": e })
    }
    fn if_stmt(condition: Value, then_body: Vec<Value>) -> Value {
        json!({
            "type": "IfStatement",
            "condition": condition,
            "thenBody": then_body,
            "elseifClauses": [],
        })
    }
    fn for_num(var: &str, start: Value, end: Value, step: Option<Value>, body: Vec<Value>) -> Value {
        let mut o = json!({
            "type": "ForNumericStatement",
            "var": id(var),
            "start": start,
            "end": end,
            "body": body,
        });
        if let Some(step) = step {
            o.as_object_mut().unwrap().insert("step".to_string(), step);
        }
        o
    }
    fn table_of(values: Vec<Value>) -> Value {
        json!({
            "type": "TableConstructor",
            "fields": values.into_iter()
                .map(|value| json!({ "kind": "value", "value": value }))
                .collect::<Vec<_>>(),
        })
    }
    let env_expr = || {
        bin(
            "or",
            paren(bin("and", id("getfenv"), call(id("getfenv"), vec![num(0)]))),
            id("_G"),
        )
    };
    let env_lookup = |name: &str, rng: &mut Rng| -> Value {
        let a = encode_name_call(name, n.dec, n.cf_a, n.cf_b, n.cf_e, n.cf_m, rng);
        let b = encode_name_call(name, n.dec, n.cf_a, n.cf_b, n.cf_e, n.cf_m, rng);
        bin("or", index_expr(env_expr(), a), index_expr(id("_G"), b))
    };
    let mod_m = |e: Value| bin("%", e, num(4294967296));
    let rotl = |name: &str, mul: i64, div: i64| {
        bin(
            "+",
            mod_m(bin("*", id(name), num(mul))),
            call(id(n.floor), vec![bin("/", id(name), num(div))]),
        )
    };
    let qr_step = |a: &str, b: &str, c: &str, d: &str| -> Vec<Value> {
        vec![
            assign_stmt(id(a), mod_m(bin("+", id(a), id(b)))),
            assign_stmt(id(d), mod_m(call(id(n.bx), vec![id(d), id(a)]))),
            assign_stmt(id(d), rotl(d, 65536, 65536)),
            assign_stmt(id(c), mod_m(bin("+", id(c), id(d)))),
            assign_stmt(id(b), mod_m(call(id(n.bx), vec![id(b), id(c)]))),
            assign_stmt(id(b), rotl(b, 4096, 1048576)),
            assign_stmt(id(a), mod_m(bin("+", id(a), id(b)))),
            assign_stmt(id(d), mod_m(call(id(n.bx), vec![id(d), id(a)]))),
            assign_stmt(id(d), rotl(d, 256, 16777216)),
            assign_stmt(id(c), mod_m(bin("+", id(c), id(d)))),
            assign_stmt(id(b), mod_m(call(id(n.bx), vec![id(b), id(c)]))),
            assign_stmt(id(b), rotl(b, 128, 33554432)),
        ]
    };
    let x_names: Vec<String> = (0..16).map(|i| format!("x{}", i)).collect();
    let state_values = |n: &ShareNames| -> Vec<Value> {
        let mut v = vec![num(1634760805), num(857760878), num(2036477234), num(1797285236)];
        for i in 1..=8 {
            v.push(index_expr(id(n.kw), num(i)));
        }
        v.push(id("cc"));
        v.push(num(1397445700));
        v.push(id("slot"));
        v.push(num(0));
        v
    };
    let qr_call = |a: &str, b: &str, c: &str, d: &str| -> Value {
        json!({
            "type": "AssignmentStatement",
            "vars": [id(a), id(b), id(c), id(d)],
            "values": [call(id(n.qr), vec![id(a), id(b), id(c), id(d)])],
        })
    };
    let compound = |name: &str, value: Value| assign_stmt(id(name), bin("+", id(name), value));

    let share_decoder = json!({
        "type": "FunctionExpression",
        "params": [param("s"), param("slot")],
        "body": [
            local_stmt("o", Some(json!({ "type": "TableConstructor", "fields": [] }))),
            local_stmt("cb", Some(json!({ "type": "TableConstructor", "fields": [] }))),
            local_stmt("acc", Some(num(0))),
            local_stmt("n", Some(num(0))),
            local_stmt("pos", Some(num(0))),
            for_num("i", num(1),
                json!({ "type": "UnaryExpression", "operator": "#", "argument": id("s") }),
                None,
                vec![
                    assign_stmt(id("acc"), bin("+", bin("*", id("acc"), num(85)),
                        bin("-", call(id(n.byte), vec![id("s"), id("i")]), num(33)))),
                    compound("n", num(1)),
                    if_stmt(bin("==", id("n"), num(5)), vec![
                        for_num("j", num(3), num(0), Some(num(-1)), vec![
                            compound("pos", num(1)),
                            assign_stmt(index_expr(id("cb"), id("pos")),
                                bin("%", call(id(n.floor), vec![
                                    bin("/", id("acc"), bin("^", num(256), id("j")))
                                ]), num(256))),
                        ]),
                        assign_stmt(id("acc"), num(0)),
                        assign_stmt(id("n"), num(0)),
                    ]),
                ]),
            local_stmt("ctr", Some(num(0))),
            for_num("base", num(1),
                json!({ "type": "UnaryExpression", "operator": "#", "argument": id("cb") }),
                Some(num(64)), vec![
                local_stmt("cc", Some(id("ctr"))),
                assign_stmt(id("ctr"), bin("+", id("ctr"), num(1))),
                json!({
                    "type": "LocalStatement",
                    "vars": x_names.iter()
                        .map(|name| json!({ "name": name }))
                        .collect::<Vec<_>>(),
                    "values": state_values(n),
                }),
                for_num("r", num(1), num(10), None, vec![
                    qr_call("x0", "x4", "x8", "x12"),
                    qr_call("x1", "x5", "x9", "x13"),
                    qr_call("x2", "x6", "x10", "x14"),
                    qr_call("x3", "x7", "x11", "x15"),
                    qr_call("x0", "x5", "x10", "x15"),
                    qr_call("x1", "x6", "x11", "x12"),
                    qr_call("x2", "x7", "x8", "x13"),
                    qr_call("x3", "x4", "x9", "x14"),
                ]),
                local_stmt("xt", Some(table_of(
                    x_names.iter().map(|name| id(name)).collect()))),
                local_stmt("st", Some(table_of(state_values(n)))),
                for_num("wi", num(1), num(16), None, vec![
                    local_stmt("w", Some(mod_m(bin("+",
                        index_expr(id("xt"), id("wi")),
                        index_expr(id("st"), id("wi")))))),
                    for_num("k", num(0), num(3), None, vec![
                        local_stmt("idx", Some(bin("+", bin("+", id("base"),
                            bin("*", bin("-", id("wi"), num(1)), num(4))), id("k")))),
                        if_stmt(bin("<=", id("idx"),
                            json!({ "type": "UnaryExpression", "operator": "#", "argument": id("cb") })), vec![
                            assign_stmt(index_expr(id("o"), id("idx")),
                                call(id(n.char_), vec![
                                    bin("%", call(id(n.bx), vec![
                                        index_expr(id("cb"), id("idx")),
                                        bin("%", call(id(n.floor), vec![
                                            bin("/", id("w"), bin("^", num(256), id("k")))
                                        ]), num(256)),
                                    ]), num(256)),
                                ])),
                        ]),
                    ]),
                ]),
            ]),
            local_stmt("all", Some(call(id(n.concat), vec![id("o")]))),
            json!({
                "type": "ReturnStatement",
                "values": [call(id(n.sub), vec![id("all"), num(1),
                    bin("-", bin("-",
                        json!({ "type": "UnaryExpression", "operator": "#", "argument": id("all") }),
                        num(1)),
                        call(id(n.byte), vec![id("all"),
                            json!({ "type": "UnaryExpression", "operator": "#", "argument": id("all") })]))])],
            }),
        ],
    });

    let nibble_clause = |lo: i64, hi: i64, sub: i64| -> Value {
        json!({
            "condition": bin("and",
                bin(">=", id("c"), num(lo)), bin("<=", id("c"), num(hi))),
            "body": [assign_stmt(id("v"), bin("-", id("c"), num(sub)))],
        })
    };
    let bt_lookup = env_lookup("bit32", rng);
    let tp_lookup = env_lookup("type", rng);
    let bxor_key = encode_name_call("bxor", n.dec, n.cf_a, n.cf_b, n.cf_e, n.cf_m, rng);
    let mut qr_body = qr_step("a", "b", "c", "d");
    qr_body.push(json!({
        "type": "ReturnStatement",
        "values": [id("a"), id("b"), id("c"), id("d")],
    }));
    vec![
        local_stmt(n.bt, Some(bt_lookup)),
        local_stmt(n.tp, Some(tp_lookup)),
        local_stmt(n.bx, Some(bin("or",
            paren(bin("and", id(n.bt), index_expr(id(n.bt), bxor_key))),
            id(n.bxor)))),
        local_stmt(n.kw, Some(nil_lit())),
        json!({
            "type": "IfStatement",
            "condition": bin("and",
                bin("==", call(id(n.tp), vec![id(n.ks)]), esc_str("string")),
                bin("==",
                    json!({ "type": "UnaryExpression", "operator": "#", "argument": id(n.ks) }),
                    num(64))),
            "thenBody": [
                assign_stmt(id(n.kw), table_of(vec![num(0); 8])),
                for_num("i", num(1), num(64), None, vec![
                    local_stmt("c", Some(call(id(n.byte), vec![id(n.ks), id("i")]))),
                    local_stmt("v", Some(num(-1))),
                    json!({
                        "type": "IfStatement",
                        "condition": bin("and",
                            bin(">=", id("c"), num(48)), bin("<=", id("c"), num(57))),
                        "thenBody": [assign_stmt(id("v"), bin("-", id("c"), num(48)))],
                        "elseifClauses": [nibble_clause(97, 102, 87), nibble_clause(65, 70, 55)],
                    }),
                    if_stmt(bin("<", id("v"), num(0)), vec![
                        assign_stmt(id(n.kw), nil_lit()),
                        json!({ "type": "BreakStatement" }),
                    ]),
                    local_stmt("bi", Some(call(id(n.floor),
                        vec![bin("/", bin("-", id("i"), num(1)), num(2))]))),
                    local_stmt("wi", Some(bin("+",
                        call(id(n.floor), vec![bin("/", id("bi"), num(4))]), num(1)))),
                    assign_stmt(index_expr(id(n.kw), id("wi")),
                        bin("+", index_expr(id(n.kw), id("wi")),
                            bin("*", bin("*", id("v"),
                                bin("^", num(16),
                                    bin("-", num(1),
                                        bin("%", bin("-", id("i"), num(1)), num(2))))),
                                bin("^", num(256), bin("%", id("bi"), num(4)))))),
                ]),
            ],
            "elseifClauses": [],
        }),
        assign_stmt(id(n.ks), nil_lit()),
        if_stmt(bin("==", id(n.kw), nil_lit()), vec![
            json!({
                "type": "FunctionCallStatement",
                "call": call(paren(nil_lit()), vec![]),
            }),
        ]),
        local_stmt(n.qr, Some(json!({
            "type": "FunctionExpression",
            "params": [param("a"), param("b"), param("c"), param("d")],
            "body": qr_body,
        }))),
        local_stmt(n.share_dec, Some(share_decoder)),
    ]
}

pub fn encode_strings(mut ast: Value, opts: &Value) -> Value {
    let mut _t = std::time::Instant::now();
    let mut _mark = |label: &str, t: &mut std::time::Instant| {
        if std::env::var("DT_ENGINE_TIMING").is_ok() {
            eprintln!("[timing] encode.{} {:?}", label, t.elapsed());
            *t = std::time::Instant::now();
        }
    };
    if get(opts, "enabled") == Some(&Value::Bool(false)) {
        return ast;
    }

    let mut rng = match get(opts, "key") {
        Some(key) => Rng::new(Some(js_to_uint32(js_to_number(key) * 2654435761.0))),
        None => Rng::new(None),
    };
    let mut used = collect_names(&ast);
    _mark("collect_names", &mut _t);
    let dec_name = fresh_name(&mut rng, &mut used, "_d");
    let tab_name = fresh_name(&mut rng, &mut used, "_s");
    let byte_name = fresh_name(&mut rng, &mut used, "_b");
    let char_name = fresh_name(&mut rng, &mut used, "_c");
    let bxor_name = fresh_name(&mut rng, &mut used, "_x");
    let concat_name = fresh_name(&mut rng, &mut used, "_t");
    let floor_name = fresh_name(&mut rng, &mut used, "_f");
    let sub_name = fresh_name(&mut rng, &mut used, "_u");

    let lazy = truthy(get(opts, "lazy"));
    let enc_name = if lazy { fresh_name(&mut rng, &mut used, "_e") } else { String::new() };
    let raw_name = if lazy { fresh_name(&mut rng, &mut used, "_r") } else { String::new() };
    let meta_name = if lazy { fresh_name(&mut rng, &mut used, "_m") } else { String::new() };
    let env_name = if lazy { fresh_name(&mut rng, &mut used, "_v") } else { String::new() };

    let meta_arr_name = if lazy { fresh_name(&mut rng, &mut used, "_k") } else { String::new() };
    let left_name = if lazy { fresh_name(&mut rng, &mut used, "_l") } else { String::new() };

    let share_key: Option<[u8; 32]> = match get(opts, "stringShareKeyHex") {
        None | Some(Value::Null) => None,
        Some(Value::String(hex))
            if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) =>
        {
            let mut key = [0u8; 32];
            for i in 0..32 {
                key[i] = u8::from_str_radix(&hex[i * 2..i * 2 + 2], 16).unwrap();
            }
            Some(key)
        }
        Some(_) => panic!("stringShareKeyHex must be 64 hex characters"),
    };
    let share_global: String = if share_key.is_some() {
        match get(opts, "stringShareName") {
            Some(Value::String(name))
                if name.len() > 2
                    && name.starts_with('_')
                    && name[1..].bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit()) =>
            {
                name.clone()
            }
            _ => "_qzx8kv2nmp".to_string(),
        }
    } else {
        String::new()
    };
    let ks_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_q") } else { String::new() };
    let share_dec_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_h") } else { String::new() };
    let kw_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_w") } else { String::new() };
    let bx_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_y") } else { String::new() };
    let bt_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_g") } else { String::new() };
    let tp_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_p") } else { String::new() };
    let qr_name = if share_key.is_some() { fresh_name(&mut rng, &mut used, "_j") } else { String::new() };
    drop(used);
    let cf_a = 1 + 2 * rng_int(&mut rng, 128) as i64;
    let cf_b = rng_int(&mut rng, 256) as i64;
    let cf_e = 1 + 2 * rng_int(&mut rng, 128) as i64;
    let cf_m = [33i64, 65, 97, 129, 193][rng_int(&mut rng, 5)];

    let mut start_index = 0usize;
    if truthy(get(opts, "skipUntilLocal")) {
        let target = get(opts, "skipUntilLocal").cloned();
        if let Some(Value::Array(body)) = get(&ast, "body") {
            let idx = body.iter().position(|s| {
                (type_of(s) == "LocalStatement"
                    && match get(s, "vars") {
                        Some(Value::Array(vars)) => {
                            vars.iter().any(|v| get(v, "name") == target.as_ref())
                        }
                        _ => false,
                    })
                    || (type_of(s) == "LocalFunctionStatement"
                        && get(s, "name") == target.as_ref())
            });
            if let Some(idx) = idx {
                start_index = idx + 1;
            }
        }
    }

    let mut encoder = Encoder {
        rng,
        tab_name: tab_name.clone(),
        cf_a,
        cf_b,
        cf_e,
        cf_m,
        skip_opaque: truthy(get(opts, "skipOpaque")),
        share_key,
        table: FastMap::default(),
        entries: Vec::new(),
    };

    if let Some(Value::Array(body)) = ast.as_object_mut().and_then(|o| o.get_mut("body")) {
        for i in start_index..body.len() {
            encoder.transform(&mut body[i]);
        }
    }
    if let Some(share_key) = share_key {
        if !encoder.entries.is_empty() {

            if encoder.entries.len() > 1 {
                let n = encoder.entries.len();
                let mut order: Vec<usize> = (0..n).collect();
                for i in (1..n).rev() {
                    let j = rng_int(&mut encoder.rng, i + 1);
                    order.swap(i, j);
                }
                let mut remap = vec![0usize; n];
                let mut shuffled: Vec<Entry> = Vec::with_capacity(n);
                let mut old_entries: Vec<Option<Entry>> =
                    std::mem::take(&mut encoder.entries).into_iter().map(Some).collect();
                for (new_pos, old_idx) in order.into_iter().enumerate() {
                    remap[old_idx] = new_pos + 1;
                    shuffled.push(old_entries[old_idx].take().unwrap());
                }
                encoder.entries = shuffled;
                fn rewrite(node: &mut Value, tab_name: &str, remap: &[usize]) {
                    match node {
                        Value::Array(items) => {
                            for item in items.iter_mut() {
                                rewrite(item, tab_name, remap);
                            }
                        }
                        Value::Object(_) => {
                            let is_ref = type_of(node) == "IndexExpression"
                                && get(node, "object")
                                    .map(|o| {
                                        type_of(o) == "Identifier"
                                            && get_str(o, "name") == Some(tab_name)
                                    })
                                    .unwrap_or(false)
                                && get(node, "index")
                                    .map(|i| type_of(i) == "NumberLiteral")
                                    .unwrap_or(false);
                            if is_ref {
                                let cur = get(node, "index")
                                    .and_then(|i| get_str(i, "value"))
                                    .and_then(|v| v.parse::<usize>().ok());
                                if let Some(cur) = cur {
                                    if cur >= 1 && cur <= remap.len() {
                                        let mapped = remap[cur - 1].to_string();
                                        if let Some(idx) = node
                                            .as_object_mut()
                                            .and_then(|o| o.get_mut("index"))
                                        {
                                            if let Value::Object(map) = idx {
                                                map.insert(
                                                    "value".to_string(),
                                                    Value::String(mapped.clone()),
                                                );
                                                map.insert(
                                                    "raw".to_string(),
                                                    Value::String(mapped),
                                                );
                                            }
                                        }
                                    }
                                }
                                return;
                            }
                            if let Value::Object(map) = node {
                                for (k, child) in map.iter_mut() {
                                    if k != "loc" {
                                        rewrite(child, tab_name, remap);
                                    }
                                }
                            }
                        }
                        _ => {}
                    }
                }
                if let Some(body) = ast.as_object_mut().and_then(|o| o.get_mut("body")) {
                    rewrite(body, &tab_name, &remap);
                }
            }
            for (i, e) in encoder.entries.iter_mut().enumerate() {
                let slot = (i + 1) as u32;
                let mut nonce = [0u8; 12];
                nonce[0..4].copy_from_slice(b"DTKS");
                nonce[4..8].copy_from_slice(&slot.to_le_bytes());
                let plain = e.value.take().unwrap_or_default();
                let framed = frame_bytes(plain.as_bytes(), &mut encoder.rng);
                e.encoded = base85(&chacha20_crypt(&framed, &share_key, &nonce));
            }
        }
    }
    _mark("transform", &mut _t);
    if std::env::var("DT_ENGINE_TIMING").is_ok() {
        eprintln!("[timing] encode.entries {}", encoder.entries.len());
    }
    if encoder.entries.is_empty() {

        if share_key.is_some() {
            if let Some(Value::Array(body)) = ast.as_object_mut().and_then(|o| o.get_mut("body")) {
                body.insert(0, assign_stmt(id(&share_global), json!({ "type": "NilLiteral" })));
                body.insert(0, local_stmt(&ks_name, Some(id(&share_global))));
            }
        }
        return ast;
    }
    let Encoder { mut rng, entries, table, .. } = encoder;
    drop(table);

    let compound = |name: &str, value: Value| assign_stmt(id(name), bin("+", id(name), value));
    let decoder = json!({
        "type": "FunctionExpression",
        "params": [param("s"), param("pk")],
        "body": [
            local_stmt("o", Some(json!({ "type": "TableConstructor", "fields": [] }))),
            local_stmt("acc", Some(num(0))),
            local_stmt("n", Some(num(0))),
            local_stmt("pos", Some(num(0))),
            local_stmt("k", Some(call(id(&floor_name), vec![bin("/", id("pk"), num(256))]))),
            local_stmt("st", Some(bin("%", id("pk"), num(256)))),
            local_stmt("state", Some(bin("%",
                bin("+", bin("*", id("k"), num(cf_e)), id("st")), num(256)))),
            {
                "type": "ForNumericStatement",
                "var": id("i"),
                "start": num(1),
                "end": { "type": "UnaryExpression", "operator": "#", "argument": id("s") },
                "body": [
                    assign_stmt(id("acc"), bin("+", bin("*", id("acc"), num(85)),
                        bin("-", call(id(&byte_name), vec![id("s"), id("i")]), num(33)))),
                    compound("n", num(1)),
                    {
                        "type": "IfStatement",
                        "condition": bin("==", id("n"), num(5)),
                        "thenBody": [
                            {
                                "type": "ForNumericStatement",
                                "var": id("j"),
                                "start": num(3),
                                "end": num(0),
                                "step": num(-1),
                                "body": [
                                    compound("pos", num(1)),
                                    local_stmt("cb", Some(
                                        bin("%", call(id(&floor_name), vec![
                                            bin("/", id("acc"), bin("^", num(256), id("j")))
                                        ]), num(256)))),
                                    assign_stmt(index_expr(id("o"), id("pos")),
                                        call(id(&char_name), vec![
                                            call(id(&bxor_name), vec![
                                                id("cb"),
                                                bin("%", bin("+", bin("+", id("state"),
                                                    bin("*", bin("*", num(cf_a), id("pos")), id("pos"))),
                                                    bin("*", id("st"), id("pos"))), num(256)),
                                            ]),
                                        ])),
                                    assign_stmt(id("state"),
                                        bin("%", bin("+", bin("+",
                                            bin("*", id("state"), num(cf_m)), id("cb")),
                                            num(cf_b)), num(256))),
                                ],
                            },
                            assign_stmt(id("acc"), num(0)),
                            assign_stmt(id("n"), num(0)),
                        ],
                        "elseifClauses": [],
                    },
                ],
            },
            local_stmt("all", Some(call(id(&concat_name), vec![id("o")]))),
            {
                "type": "ReturnStatement",
                "values": [call(id(&sub_name), vec![id("all"), num(1),
                    bin("-", bin("-",
                        json!({ "type": "UnaryExpression", "operator": "#", "argument": id("all") }),
                        num(1)),
                        call(id(&byte_name), vec![id("all"),
                            json!({ "type": "UnaryExpression", "operator": "#", "argument": id("all") })]))])],
            },
        ],
    });

    _mark("inject_decoder", &mut _t);
    let mut do_body: Vec<Value> = vec![
        local_stmt(&byte_name, Some(index_expr(paren_str(""), esc_str("byte")))),
        local_stmt(&char_name, Some(index_expr(paren_str(""), esc_str("char")))),
        local_stmt(&bxor_name, Some(json!({
            "type": "FunctionExpression",
            "params": [param("a"), param("b")],
            "body": [
                local_stmt("r", Some(num(0))),
                local_stmt("m", Some(num(1))),
                {
                    "type": "WhileStatement",
                    "condition": bin("or", bin(">", id("a"), num(0)), bin(">", id("b"), num(0))),
                    "body": [
                        local_stmt("x", Some(bin("%", id("a"), num(2)))),
                        local_stmt("y", Some(bin("%", id("b"), num(2)))),
                        {
                            "type": "IfStatement",
                            "condition": bin("~=", id("x"), id("y")),
                            "thenBody": [assign_stmt(id("r"), bin("+", id("r"), id("m")))],
                            "elseifClauses": [],
                        },
                        assign_stmt(id("a"), bin("/", bin("-", id("a"), id("x")), num(2))),
                        assign_stmt(id("b"), bin("/", bin("-", id("b"), id("y")), num(2))),
                        assign_stmt(id("m"), bin("*", id("m"), num(2))),
                    ],
                },
                { "type": "ReturnStatement", "values": [id("r")] },
            ],
        }))),
        local_stmt(&concat_name, Some(json!({
            "type": "FunctionExpression",
            "params": [param("t")],
            "body": [
                local_stmt("s", Some(str_lit(""))),
                {
                    "type": "ForNumericStatement",

                    "var": { "name": "i" },
                    "start": num(1),
                    "end": { "type": "UnaryExpression", "operator": "#", "argument": id("t") },
                    "body": [assign_stmt(id("s"), bin("..", id("s"), index_expr(id("t"), id("i"))))],
                },
                { "type": "ReturnStatement", "values": [id("s")] },
            ],
        }))),
        local_stmt(&floor_name, Some(json!({
            "type": "FunctionExpression",
            "params": [param("v")],
            "body": [
                { "type": "ReturnStatement",
                  "values": [bin("-", id("v"), bin("%", id("v"), num(1)))] },
            ],
        }))),
        local_stmt(&sub_name, Some(index_expr(paren_str(""), esc_str("sub")))),
        local_stmt(&dec_name, Some(decoder)),
    ];
    _mark("inject_prelude", &mut _t);
    {

        let mut upgrade_body: Vec<Value> = Vec::new();
        upgrade_body.extend(native_lookup(
            "bit32", "bxor", &bxor_name, &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng,
        ));
        upgrade_body.extend(native_lookup(
            "table", "concat", &concat_name, &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng,
        ));
        upgrade_body.extend(native_lookup(
            "math", "floor", &floor_name, &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng,
        ));
        do_body.push(json!({
            "type": "IfStatement",
            "condition": id("pcall"),
            "thenBody": [{
                "type": "FunctionCallStatement",
                "call": call(id("pcall"), vec![json!({
                    "type": "FunctionExpression",
                    "params": [],
                    "body": upgrade_body,
                })]),
            }],
            "elseifClauses": [],
        }));
    }
    if share_key.is_some() {
        do_body.extend(share_inject(
            &ShareNames {
                ks: &ks_name,
                share_dec: &share_dec_name,
                kw: &kw_name,
                bx: &bx_name,
                bt: &bt_name,
                tp: &tp_name,
                qr: &qr_name,
                dec: &dec_name,
                byte: &byte_name,
                char_: &char_name,
                bxor: &bxor_name,
                concat: &concat_name,
                floor: &floor_name,
                sub: &sub_name,
                cf_a,
                cf_b,
                cf_e,
                cf_m,
            },
            &mut rng,
        ));
    }
    if lazy {

        do_body.push(local_stmt(
            &enc_name,
            Some(json!({ "type": "TableConstructor", "fields": [] })),
        ));
        do_body.push(local_stmt(
            &meta_arr_name,
            Some(json!({ "type": "TableConstructor", "fields": [] })),
        ));
        do_body.push(local_stmt(&left_name, Some(num(entries.len() as i64))));

        do_body.push(local_stmt(
            &env_name,
            Some(bin(
                "or",
                json!({ "type": "ParenExpression",
                    "expression": bin("and", id("getfenv"), call(id("getfenv"), vec![num(0)])) }),
                id("_G"),
            )),
        ));
        let raw_call = encode_name_call("rawset", &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng);
        let raw_call_fb = encode_name_call("rawset", &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng);
        do_body.push(local_stmt(
            &raw_name,
            Some(bin(
                "or",
                index_expr(id(&env_name), raw_call),
                index_expr(id("_G"), raw_call_fb),
            )),
        ));
        let meta_call = encode_name_call("setmetatable", &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng);
        let meta_call_fb = encode_name_call("setmetatable", &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng);
        do_body.push(local_stmt(
            &meta_name,
            Some(bin(
                "or",
                index_expr(id(&env_name), meta_call),
                index_expr(id("_G"), meta_call_fb),
            )),
        ));
        let index_key = encode_name_call("__index", &dec_name, cf_a, cf_b, cf_e, cf_m, &mut rng);
        let decode_call = if share_key.is_some() {
            call(id(&share_dec_name), vec![id("e"), id("k")])
        } else {
            call(id(&dec_name), vec![id("e"), id("m")])
        };
        do_body.push(assign_stmt(
            id(&tab_name),
            call(
                id(&meta_name),
                vec![
                    json!({ "type": "TableConstructor", "fields": [] }),
                    json!({
                        "type": "TableConstructor",
                        "fields": [{
                            "kind": "index",
                            "index": index_key,
                            "value": {
                                "type": "FunctionExpression",
                                "params": [param("t"), param("k")],
                                "body": [
                                    local_stmt("e", Some(index_expr(id(&enc_name), id("k")))),
                                    {
                                        "type": "IfStatement",
                                        "condition": bin("==", id("e"),
                                            json!({ "type": "NilLiteral" })),
                                        "thenBody": [{
                                            "type": "ReturnStatement",
                                            "values": [{ "type": "NilLiteral" }],
                                        }],
                                        "elseifClauses": [],
                                    },
                                    assign_stmt(index_expr(id(&enc_name), id("k")),
                                        json!({ "type": "NilLiteral" })),
                                    local_stmt("m", Some(index_expr(id(&meta_arr_name), id("k")))),
                                    assign_stmt(index_expr(id(&meta_arr_name), id("k")),
                                        json!({ "type": "NilLiteral" })),
                                    local_stmt("v", Some(decode_call.clone())),
                                    {
                                        "type": "FunctionCallStatement",
                                        "call": call(id(&raw_name),
                                            vec![id("t"), id("k"), id("v")]),
                                    },
                                    assign_stmt(id(&left_name),
                                        bin("-", id(&left_name), num(1))),
                                    {
                                        "type": "IfStatement",
                                        "condition": bin("==", id(&left_name), num(0)),
                                        "thenBody": [{
                                            "type": "FunctionCallStatement",
                                            "call": call(id(&meta_name),
                                                vec![id("t"), json!({ "type": "NilLiteral" })]),
                                        }],
                                        "elseifClauses": [],
                                    },
                                    { "type": "ReturnStatement", "values": [id("v")] },
                                ],
                            },
                        }],
                    }),
                ],
            ),
        ));
        for (i, e) in entries.into_iter().enumerate() {

            let packed = split_num(
                if share_key.is_some() {
                    rng_int(&mut rng, 65536) as i64
                } else {
                    e.key * 256 + e.step
                },
                &mut rng,
            );
            do_body.push(assign_stmt(
                index_expr(id(&enc_name), num(i as i64 + 1)),
                str_lit_owned(e.encoded),
            ));
            do_body.push(assign_stmt(
                index_expr(id(&meta_arr_name), num(i as i64 + 1)),
                packed,
            ));
        }
    } else {
        do_body.push(assign_stmt(
            id(&tab_name),
            json!({ "type": "TableConstructor", "fields": [] }),
        ));
        for (i, e) in entries.into_iter().enumerate() {
            let decode_call = if share_key.is_some() {
                call(
                    id(&share_dec_name),
                    vec![str_lit_owned(e.encoded), num(i as i64 + 1)],
                )
            } else {
                let packed = split_num(e.key * 256 + e.step, &mut rng);
                call(
                    id(&dec_name),
                    vec![str_lit_owned(e.encoded), packed],
                )
            };
            do_body.push(assign_stmt(
                index_expr(id(&tab_name), num(i as i64 + 1)),
                decode_call,
            ));
        }
    }
    let injected: Vec<Value> = vec![
        local_stmt(&tab_name, None),
        json!({ "type": "DoStatement", "body": do_body }),
    ];
    _mark("inject_build", &mut _t);
    if let Some(Value::Array(body)) = ast.as_object_mut().and_then(|o| o.get_mut("body")) {
        for (offset, stmt) in injected.into_iter().enumerate() {
            body.insert(start_index + offset, stmt);
        }
        if share_key.is_some() {

            body.insert(0, assign_stmt(id(&share_global), json!({ "type": "NilLiteral" })));
            body.insert(0, local_stmt(&ks_name, Some(id(&share_global))));
        }
    }
    ast
}
