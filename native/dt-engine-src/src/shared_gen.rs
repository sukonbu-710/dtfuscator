use crate::{entropy_u64, get, get_str, js_num_to_string, set, truthy, type_of};
use serde_json::{json, Map, Value};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, OnceLock};

fn js_to_string(v: &Value) -> String {
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => if *b { "true" } else { "false" }.to_string(),
        Value::Number(n) => js_num_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|e| if e.is_null() { String::new() } else { js_to_string(e) })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
    }
}

fn js_to_uint32(v: Option<&Value>) -> u32 {
    let n = match v {
        Some(Value::Number(n)) => n.as_f64().unwrap_or(0.0),
        Some(Value::String(s)) => js_number_parse(s.trim()),
        Some(Value::Bool(b)) => if *b { 1.0 } else { 0.0 },
        _ => 0.0,
    };
    if !n.is_finite() || n == 0.0 {
        return 0;
    }
    let t = n.trunc().rem_euclid(4294967296.0);
    t as u32
}

fn js_number_parse(s: &str) -> f64 {
    if s.is_empty() {
        return 0.0;
    }
    let (sign, rest) = if let Some(r) = s.strip_prefix('-') {
        (-1.0, r)
    } else if let Some(r) = s.strip_prefix('+') {
        (1.0, r)
    } else {
        (1.0, s)
    };
    if rest == "Infinity" {
        return sign * f64::INFINITY;
    }

    if sign < 0.0 || s.starts_with('+') {

    } else if let Some(hex) = rest.strip_prefix("0x").or_else(|| rest.strip_prefix("0X")) {
        return u128::from_str_radix(hex, 16).map(|v| v as f64).unwrap_or(f64::NAN);
    } else if let Some(oct) = rest.strip_prefix("0o").or_else(|| rest.strip_prefix("0O")) {
        return u128::from_str_radix(oct, 8).map(|v| v as f64).unwrap_or(f64::NAN);
    } else if let Some(bin) = rest.strip_prefix("0b").or_else(|| rest.strip_prefix("0B")) {
        return u128::from_str_radix(bin, 2).map(|v| v as f64).unwrap_or(f64::NAN);
    }

    let body = rest;
    let valid = !body.is_empty()
        && body.chars().all(|c| c.is_ascii_digit() || matches!(c, '.' | 'e' | 'E' | '+' | '-'))
        && body.chars().next().map(|c| c.is_ascii_digit() || c == '.').unwrap_or(false);
    if !valid {
        return f64::NAN;
    }
    s.parse::<f64>().unwrap_or(f64::NAN)
}

pub fn random_bytes(n: usize) -> Vec<u8> {
    use std::io::Read;
    let mut buf = vec![0u8; n];
    if let Ok(mut f) = std::fs::File::open("/dev/urandom") {
        if f.read_exact(&mut buf).is_ok() {
            return buf;
        }
    }

    let mut i = 0;
    while i < n {
        let x = entropy_u64().to_le_bytes();
        let take = (n - i).min(8);
        buf[i..i + take].copy_from_slice(&x[..take]);
        i += take;
    }
    buf
}

fn hex_lower(bytes: &[u8]) -> String {
    let mut s = String::with_capacity(bytes.len() * 2);
    for b in bytes {
        s.push_str(&format!("{:02x}", b));
    }
    s
}

const SHA256_K: [u32; 64] = [
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
];

pub struct Sha256 {
    state: [u32; 8],
    buf: [u8; 64],
    buf_len: usize,
    total_len: u64,
}

impl Sha256 {
    pub fn new() -> Self {
        Sha256 {
            state: [
                0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a,
                0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
            ],
            buf: [0u8; 64],
            buf_len: 0,
            total_len: 0,
        }
    }

    pub fn update(&mut self, mut data: &[u8]) {
        self.total_len = self.total_len.wrapping_add(data.len() as u64);
        if self.buf_len > 0 {
            let take = (64 - self.buf_len).min(data.len());
            self.buf[self.buf_len..self.buf_len + take].copy_from_slice(&data[..take]);
            self.buf_len += take;
            data = &data[take..];
            if self.buf_len == 64 {
                let block = self.buf;
                self.compress(&block);
                self.buf_len = 0;
            }
        }
        while data.len() >= 64 {
            let mut block = [0u8; 64];
            block.copy_from_slice(&data[..64]);
            self.compress(&block);
            data = &data[64..];
        }
        if !data.is_empty() {
            self.buf[..data.len()].copy_from_slice(data);
            self.buf_len = data.len();
        }
    }

    fn compress(&mut self, block: &[u8; 64]) {
        let mut w = [0u32; 64];
        for i in 0..16 {
            w[i] = u32::from_be_bytes([block[i * 4], block[i * 4 + 1], block[i * 4 + 2], block[i * 4 + 3]]);
        }
        for i in 16..64 {
            let s0 = w[i - 15].rotate_right(7) ^ w[i - 15].rotate_right(18) ^ (w[i - 15] >> 3);
            let s1 = w[i - 2].rotate_right(17) ^ w[i - 2].rotate_right(19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16]
                .wrapping_add(s0)
                .wrapping_add(w[i - 7])
                .wrapping_add(s1);
        }
        let (mut a, mut b, mut c, mut d, mut e, mut f, mut g, mut h) = (
            self.state[0], self.state[1], self.state[2], self.state[3],
            self.state[4], self.state[5], self.state[6], self.state[7],
        );
        for i in 0..64 {
            let s1 = e.rotate_right(6) ^ e.rotate_right(11) ^ e.rotate_right(25);
            let ch = (e & f) ^ ((!e) & g);
            let t1 = h
                .wrapping_add(s1)
                .wrapping_add(ch)
                .wrapping_add(SHA256_K[i])
                .wrapping_add(w[i]);
            let s0 = a.rotate_right(2) ^ a.rotate_right(13) ^ a.rotate_right(22);
            let maj = (a & b) ^ (a & c) ^ (b & c);
            let t2 = s0.wrapping_add(maj);
            h = g;
            g = f;
            f = e;
            e = d.wrapping_add(t1);
            d = c;
            c = b;
            b = a;
            a = t1.wrapping_add(t2);
        }
        for (s, v) in self.state.iter_mut().zip([a, b, c, d, e, f, g, h]) {
            *s = s.wrapping_add(v);
        }
    }

    pub fn finalize(mut self) -> [u8; 32] {
        let bit_len = self.total_len.wrapping_mul(8);
        self.update(&[0x80]);
        while self.buf_len != 56 {
            self.update(&[0]);
        }

        self.buf[56..64].copy_from_slice(&bit_len.to_be_bytes());
        let block = self.buf;
        self.compress(&block);
        let mut out = [0u8; 32];
        for (i, s) in self.state.iter().enumerate() {
            out[i * 4..i * 4 + 4].copy_from_slice(&s.to_be_bytes());
        }
        out
    }
}

impl Default for Sha256 {
    fn default() -> Self {
        Self::new()
    }
}

pub fn sha256(data: &[u8]) -> [u8; 32] {
    let mut h = Sha256::new();
    h.update(data);
    h.finalize()
}

pub fn sha256_hex(data: &[u8]) -> String {
    hex_lower(&sha256(data))
}

pub const TARGET_LUAU: &str = "luau";
pub const TARGET_LUA54: &str = "lua54";
pub const TARGET_LUA51: &str = "lua51";
pub const TARGET_LUAJIT: &str = "luajit";
pub const TARGET_FXLUA: &str = "fxlua";

pub fn targets() -> Value {
    json!({
        "luau": { "id": "luau", "label": "Luau (Roblox)",
                  "description": "Default. Includes AntiTamper and the loader/key system" },
        "lua54": { "id": "lua54", "label": "Lua 5.4",
                   "description": "Standalone file output (no AntiTamper, no loader)" },
        "lua51": { "id": "lua51", "label": "Lua 5.1",
                   "description": "Standalone file output (no AntiTamper, no loader)" },
        "luajit": { "id": "luajit", "label": "LuaJIT",
                    "description": "Standalone file output (no AntiTamper, no loader)" },
        "fxlua": { "id": "fxlua", "label": "FiveM (FxLua / Lua 5.3 系)",
                   "description": "Standalone file output (no AntiTamper, no loader)" }
    })
}

pub fn target_ids() -> Vec<&'static str> {
    vec![TARGET_LUAU, TARGET_LUA54, TARGET_LUA51, TARGET_LUAJIT, TARGET_FXLUA]
}

fn target_label(t: &str) -> &'static str {
    match t {
        TARGET_LUA54 => "Lua 5.4",
        TARGET_LUA51 => "Lua 5.1",
        TARGET_LUAJIT => "LuaJIT",
        TARGET_FXLUA => "FiveM (FxLua / Lua 5.3 系)",
        _ => "Luau (Roblox)",
    }
}

pub fn normalize_target(value: Option<&Value>) -> &'static str {
    match value {
        Some(Value::String(s)) => normalize_target_str(s),
        _ => TARGET_LUAU,
    }
}

pub fn normalize_target_str(value: &str) -> &'static str {
    match value {
        "luau" => TARGET_LUAU,
        "lua54" => TARGET_LUA54,
        "lua51" => TARGET_LUA51,
        "luajit" => TARGET_LUAJIT,
        "fxlua" => TARGET_FXLUA,
        _ => TARGET_LUAU,
    }
}

pub fn is_luau_target(target: Option<&Value>) -> bool {
    normalize_target(target) == TARGET_LUAU
}

const TYPE_NODE_KINDS: &[&str] = &[
    "IdentifierType", "NilType", "UnionType", "IntersectionType",
    "TableType", "TablePropType", "TableIndexerType", "FunctionType",
    "TypeofType", "SingletonType", "ParenType", "TypePack",
    "VariadicTypePack", "GenericTypePack", "GenericTypeListWithDefaults",
    "ReturnType",
];

fn luau_only_node_name(kind: &str) -> Option<&'static str> {
    Some(match kind {
        "TypeStatement" => "type alias (type)",
        "ExportTypeStatement" => "type alias (export type)",
        "TypeFunctionStatement" => "type function (type function)",
        "ExportTypeFunctionStatement" => "type function (export type function)",
        "TypeAssertion" => "type assertion (::)",
        "StringInterpolation" => "string interpolation (`...{...}`)",
        "IfElseExpression" => "if expression",
        _ => return None,
    })
}

fn is_bitwise_binop(op: &str) -> bool {
    matches!(op, "&" | "|" | "~" | "<<" | ">>")
}
fn is_bitwise_target(t: &str) -> bool {
    t == TARGET_LUA54 || t == TARGET_FXLUA
}
fn is_idiv_target(t: &str) -> bool {
    t == TARGET_LUAU || t == TARGET_LUA54 || t == TARGET_FXLUA
}
fn is_compound_target(t: &str) -> bool {
    t == TARGET_LUAU || t == TARGET_FXLUA
}
fn is_attribute_target(t: &str) -> bool {
    t == TARGET_LUA54 || t == TARGET_FXLUA
}

fn line_of(node: &Value) -> Option<i64> {

    let loc = get(node, "loc")?;
    let line = match loc {
        Value::Array(a) => a.first()?,
        _ => get(loc, "start").and_then(|s| get(s, "line"))?,
    };
    let n = line.as_f64()?;
    if n.fract() == 0.0 && n.is_finite() {
        Some(n as i64)
    } else {
        None
    }
}

pub fn validate_dialect(ast: &Value, target: Option<&Value>, info: &Value) -> Vec<String> {
    let t = normalize_target(target);
    let label = target_label(t);
    let mut violations: Vec<String> = Vec::new();
    let mut seen: HashSet<String> = HashSet::new();
    let mut push = |key: String, message: String, violations: &mut Vec<String>| {
        if seen.insert(key) {
            violations.push(message);
        }
    };

    if let Some(attrs) = get(info, "droppedVarAttributes").and_then(|v| v.as_array()) {
        if !attrs.is_empty() && !is_attribute_target(t) {
            push(
                "attr".to_string(),
                format!(
                    "Variable attribute <{}> is not supported in {} (variable attributes are Lua 5.3/5.4-only syntax)",
                    js_to_string(&attrs[0]),
                    label
                ),
                &mut violations,
            );
        }
    }

    fn walk(
        node: &Value,
        t: &str,
        label: &str,
        seen: &mut HashSet<String>,
        violations: &mut Vec<String>,
    ) {
        match node {
            Value::Array(a) => {
                for child in a {
                    walk(child, t, label, seen, violations);
                }
            }
            Value::Object(o) => {
                let kind = get_str(node, "type");
                if let Some(kind) = kind {
                    let line = line_of(node);

                    let at = match line {
                        Some(l) if l != 0 => format!("Line {}: ", l),
                        _ => String::new(),
                    };
                    let mut push = |key: String, message: String| {
                        if seen.insert(key) {
                            violations.push(message);
                        }
                    };
                    if luau_only_node_name(kind).is_some() || TYPE_NODE_KINDS.contains(&kind) {
                        if t != TARGET_LUAU {
                            let name = luau_only_node_name(kind).unwrap_or("type annotation");
                            push(
                                format!("luauonly:{}", kind),
                                format!(
                                    "{}{} is Luau-only syntax and cannot be used for target \"{}\"",
                                    at, name, label
                                ),
                            );
                        }
                    } else if kind == "CompoundAssignmentStatement" {
                        if !is_compound_target(t) {
                            let op = get(node, "operator")
                                .filter(|v| truthy(Some(v)))
                                .map(|v| js_to_string(v))
                                .unwrap_or_else(|| "+=".to_string());
                            push(
                                "compound".to_string(),
                                format!(
                                    "{}Compound assignment ({}) is not supported in {} (rewrite it as a regular assignment)",
                                    at, op, label
                                ),
                            );
                        }
                    } else if kind == "ContinueStatement" {
                        if t != TARGET_LUAU {
                            push(
                                "continue".to_string(),
                                format!("{}continue is not supported in {}", at, label),
                            );
                        }
                    } else if kind == "BinaryExpression" {
                        if let Some(op) = get_str(node, "operator") {
                            if is_bitwise_binop(op) && !is_bitwise_target(t) {
                                push(
                                    format!("bitop:{}", op),
                                    format!(
                                        "{}Bitwise operator '{}' is not supported in {}",
                                        at, op, label
                                    ),
                                );
                            }
                            if op == "//" && !is_idiv_target(t) {
                                push(
                                    "idiv".to_string(),
                                    format!(
                                        "{}Integer division '//' is not supported in {}",
                                        at, label
                                    ),
                                );
                            }
                        }
                    } else if kind == "UnaryExpression" {
                        if get_str(node, "operator") == Some("~") && !is_bitwise_target(t) {
                            push(
                                "bnot".to_string(),
                                format!("{}Bitwise NOT '~' is not supported in {}", at, label),
                            );
                        }
                    }
                }
                for (key, child) in o {
                    if key == "loc" {
                        continue;
                    }
                    walk(child, t, label, seen, violations);
                }
            }
            _ => {}
        }
    }
    walk(ast, t, label, &mut seen, &mut violations);
    violations
}

pub fn sk_helpers() -> Value {
    json!({
        "band": "_bq7x2kd9", "bor": "_br3k9pw2", "bxor": "_bx9m4zq7",
        "bnot": "_bn4p8hw3", "shl": "_bs6w3kd8", "shr": "_bh2z9mq4",
        "idiv": "_bd8v5pw7"
    })
}

fn binop_helper(op: &str) -> Option<&'static str> {
    Some(match op {
        "&" => "_bq7x2kd9",
        "|" => "_br3k9pw2",
        "~" => "_bx9m4zq7",
        "<<" => "_bs6w3kd8",
        ">>" => "_bh2z9mq4",
        "//" => "_bd8v5pw7",
        _ => return None,
    })
}

fn helper_call(name: &str, args: Vec<Value>, loc: Option<Value>) -> Value {
    let mut callee = Map::new();
    callee.insert("type".to_string(), json!("Identifier"));
    callee.insert("name".to_string(), json!(name));
    if let Some(l) = &loc {
        callee.insert("loc".to_string(), l.clone());
    }
    let mut node = Map::new();
    node.insert("type".to_string(), json!("CallExpression"));
    node.insert("callee".to_string(), Value::Object(callee));
    node.insert("args".to_string(), Value::Array(args));
    if let Some(l) = loc {
        node.insert("loc".to_string(), l);
    }
    Value::Object(node)
}

pub fn desugar_dialect(ast: &mut Value, target: Option<&Value>) {
    let t = normalize_target(target);
    if !is_bitwise_target(t) {
        return;
    }
    fn rewrite(node: &mut Value) {
        match node {
            Value::Array(a) => {
                for child in a.iter_mut() {
                    rewrite(child);
                }
            }
            Value::Object(_) => {
                let kind = type_of(node).to_string();
                if kind == "BinaryExpression" {
                    if let Some(helper) = get_str(node, "operator").and_then(binop_helper) {
                        let loc = get(node, "loc").cloned();
                        let mut left = get(node, "left").cloned().unwrap_or(Value::Null);
                        let mut right = get(node, "right").cloned().unwrap_or(Value::Null);
                        rewrite(&mut left);
                        rewrite(&mut right);
                        *node = helper_call(helper, vec![left, right], loc);
                        return;
                    }
                }
                if kind == "UnaryExpression" && get_str(node, "operator") == Some("~") {
                    let loc = get(node, "loc").cloned();
                    let mut arg = get(node, "argument").cloned().unwrap_or(Value::Null);
                    rewrite(&mut arg);
                    *node = helper_call("_bn4p8hw3", vec![arg], loc);
                    return;
                }
                if let Value::Object(o) = node {
                    for (key, child) in o.iter_mut() {
                        if key == "loc" {
                            continue;
                        }
                        rewrite(child);
                    }
                }
            }
            _ => {}
        }
    }
    rewrite(ast);
}

pub fn prologue_for(target: Option<&Value>) -> String {
    let t = normalize_target(target);
    if t == TARGET_LUAU {
        return String::new();
    }
    let mut parts: Vec<&str> = vec![];
    let head = format!("-- [DT // FUSCATOR] target runtime prologue ({})", t);
    parts.push(&head);
    if t == TARGET_LUA54 || t == TARGET_FXLUA {
        parts.extend([BIT32_NATIVE_OPS, STDLIB_COMPAT, GENV_COMPAT_54, OPERATOR_HELPERS]);
    } else if t == TARGET_LUAJIT {
        parts.extend([BIT32_LUAJIT, STDLIB_COMPAT]);
    } else if t == TARGET_LUA51 {
        parts.extend([BIT32_PURE, STDLIB_COMPAT]);
    }
    let mut out = parts.join("\n");
    out.push('\n');
    out
}

pub fn normalize_vm_level(level: Option<&Value>) -> &'static str {
    match level {
        Some(Value::String(s)) => normalize_vm_level_str(s),
        _ => "normal",
    }
}

pub fn normalize_vm_level_str(level: &str) -> &'static str {
    match level {
        "maximum" => "max",
        "debug" => "debug",
        "normal" => "normal",
        "max" => "max",
        _ => "normal",
    }
}

fn preset_options(encode_strings: bool, scramble: bool, vm_type: &str, vm_level: &str) -> Value {
    json!({
        "noRename": false,
        "noPreserve": false,
        "encodeStrings": encode_strings,
        "scramble": scramble,
        "oneLine": false,
        "vmType": vm_type,
        "vmLevel": vm_level
    })
}

pub fn presets() -> Value {
    json!({
        "light": {
            "id": "light", "label": "軽量 (Light)",
            "description": "変数リネームのみ。VMなし",
            "options": preset_options(false, false, "none", "normal")
        },
        "standard": {
            "id": "standard", "label": "標準 (Standard)",
            "description": "変数リネーム + 文字列エンコード",
            "options": preset_options(true, false, "none", "normal")
        },
        "strong": {
            "id": "strong", "label": "強力 (Strong)",
            "description": "標準 + 制御フロー攪拌 (scramble)",
            "options": preset_options(true, true, "none", "normal")
        },
        "maximum": {
            "id": "maximum", "label": "最大 (Maximum)",
            "description": "Register VM 化（vmLevel: maximum）+ 文字列エンコード + 制御フロー攪拌",
            "options": preset_options(true, true, "register", "maximum")
        },
        "performance": {
            "id": "performance", "label": "高速 (Performance)",
            "description": "VMなし: 文字列暗号化 + 制御フロー攪拌 + リネームのみ。実行時オーバーヘッド最小（毎フレーム処理向け）",
            "options": preset_options(true, true, "none", "normal")
        }
    })
}

pub fn preset_ids() -> Vec<&'static str> {
    vec!["light", "standard", "strong", "maximum", "performance"]
}

pub const FORCED_PRESET_ID: &str = "maximum";

pub fn selectable_preset_ids() -> Vec<&'static str> {
    vec!["maximum", "performance"]
}

pub fn resolve_options(body: &Value) -> Value {
    let wanted = get_str(body, "preset");
    let id = match wanted {
        Some("maximum") => "maximum",
        Some("performance") => "performance",
        _ => FORCED_PRESET_ID,
    };
    let all = presets();
    let options = get(&all, id)
        .and_then(|p| get(p, "options"))
        .cloned()
        .unwrap_or_else(|| json!({}));
    json!({ "preset": id, "options": options })
}
const BIT32_NATIVE_OPS: &str = r##"
if not bit32 then
local __m = 4294967295
local function __u(x) return x & __m end
bit32 = {
band = function(a, b) return __u(a & b) end,
bor = function(a, b) return __u(a | b) end,
bxor = function(a, b) return __u(a ~ b) end,
bnot = function(a) return __u(~a) end,
lshift = function(a, n) return __u(__u(a) << n) end,
rshift = function(a, n) return __u(a) >> n end,
arshift = function(a, n) local v = __u(a) if v >= 2147483648 then v = v - 4294967296 end return __u(v >> n) end,
lrotate = function(a, n) n = n % 32 a = __u(a) return __u((a << n) | (a >> (32 - n))) end,
rrotate = function(a, n) n = n % 32 a = __u(a) return __u((a >> n) | (a << (32 - n))) end,
extract = function(a, f, w) w = w or 1 return (__u(a) >> f) & ((1 << w) - 1) end,
replace = function(a, v, f, w) w = w or 1 local mask = ((1 << w) - 1) << f return __u((__u(a) & ~mask) | ((v << f) & mask)) end,
countlz = function(a) a = __u(a) local n = 0 for i = 31, 0, -1 do if ((a >> i) & 1) == 1 then break end n = n + 1 end return n end,
countrz = function(a) a = __u(a) local n = 0 for i = 0, 31 do if ((a >> i) & 1) == 1 then break end n = n + 1 end return n end,
byteswap = function(a) a = __u(a) return __u(((a & 255) << 24) | ((a & 65280) << 8) | ((a >> 8) & 65280) | ((a >> 24) & 255)) end,
}
end"##;

const BIT32_LUAJIT: &str = r##"
if not bit32 then
local __bit = require("bit")
local __M = 4294967296
local function __u(x) return x % __M end
bit32 = {
band = function(a, b) return __u(__bit.band(a, b)) end,
bor = function(a, b) return __u(__bit.bor(a, b)) end,
bxor = function(a, b) return __u(__bit.bxor(a, b)) end,
bnot = function(a) return __u(__bit.bnot(a)) end,
lshift = function(a, n) if n < 0 then return __u(__bit.rshift(a, -n)) end if n >= 32 then return 0 end return __u(__bit.lshift(a, n)) end,
rshift = function(a, n) if n < 0 then return __u(__bit.lshift(a, -n)) end if n >= 32 then return 0 end return __u(__bit.rshift(a, n)) end,
arshift = function(a, n) if n < 0 then return __u(__bit.lshift(a, -n)) end if n >= 32 then return (__u(a) >= 2147483648) and 4294967295 or 0 end return __u(__bit.arshift(a, n)) end,
lrotate = function(a, n) return __u(__bit.rol(a, n)) end,
rrotate = function(a, n) return __u(__bit.ror(a, n)) end,
extract = function(a, f, w) w = w or 1 return __u(__bit.band(__bit.rshift(a, f), 2 ^ w - 1)) end,
replace = function(a, v, f, w)
w = w or 1
local mask = __bit.lshift(2 ^ w - 1, f)
return __u(__bit.bor(__bit.band(a, __bit.bnot(mask)), __bit.band(__bit.lshift(v, f), mask)))
end,
countlz = function(a) a = __u(a) local n = 0 for i = 31, 0, -1 do if __bit.band(__bit.rshift(a, i), 1) == 1 then break end n = n + 1 end return n end,
countrz = function(a) a = __u(a) local n = 0 for i = 0, 31 do if __bit.band(__bit.rshift(a, i), 1) == 1 then break end n = n + 1 end return n end,
byteswap = function(a) return __u(__bit.bswap(a)) end,
}
end"##;

const BIT32_PURE: &str = r##"
if not bit32 then
local __M = 4294967296
local function __norm(x) x = x % __M if x < 0 then x = x + __M end return x end
local function __bitop(a, b, fn)
a = __norm(a) b = __norm(b)
local r, p = 0, 1
while a > 0 or b > 0 do
local abit = a % 2 local bbit = b % 2
if fn(abit, bbit) then r = r + p end
a = (a - abit) / 2 b = (b - bbit) / 2 p = p * 2
end
return r
end
local __band = function(a, b) return __bitop(a, b, function(x, y) return x == 1 and y == 1 end) end
local __bor = function(a, b) return __bitop(a, b, function(x, y) return x == 1 or y == 1 end) end
local __bxor = function(a, b) return __bitop(a, b, function(x, y) return x ~= y end) end
local __lshift, __rshift
__lshift = function(a, n)
if n < 0 then return __rshift(a, -n) end
if n >= 32 then return 0 end
return __norm(a) * (2 ^ n) % __M
end
__rshift = function(a, n)
if n < 0 then return __lshift(a, -n) end
if n >= 32 then return 0 end
return math.floor(__norm(a) / (2 ^ n))
end
bit32 = {
band = __band,
bor = __bor,
bxor = __bxor,
bnot = function(a) return (__M - 1) - __norm(a) end,
lshift = __lshift,
rshift = __rshift,
arshift = function(a, n)
local v = __norm(a) if v >= 2147483648 then v = v - __M end
if n < 0 then return __lshift(a, -n) end
if n >= 32 then return v < 0 and (__M - 1) or 0 end
return __norm(math.floor(v / (2 ^ n)))
end,
lrotate = function(a, n) n = n % 32 return __bor(__lshift(a, n), __rshift(a, (32 - n) % 32)) end,
rrotate = function(a, n) n = n % 32 return __bor(__rshift(a, n), __lshift(a, (32 - n) % 32)) end,
extract = function(a, f, w) w = w or 1 return __rshift(a, f) % (2 ^ w) end,
replace = function(a, v, f, w)
w = w or 1
local mask = (2 ^ w - 1) * (2 ^ f)
return __bor(__band(a, (__M - 1) - mask), __band(v * (2 ^ f), mask))
end,
countlz = function(a) a = __norm(a) local n = 0 for i = 31, 0, -1 do if __rshift(a, i) % 2 == 1 then break end n = n + 1 end return n end,
countrz = function(a) a = __norm(a) local n = 0 for i = 0, 31 do if __rshift(a, i) % 2 == 1 then break end n = n + 1 end return n end,
byteswap = function(a)
a = __norm(a)
return (a % 256) * 16777216 + (math.floor(a / 256) % 256) * 65536 + (math.floor(a / 65536) % 256) * 256 + math.floor(a / 16777216)
end,
}
end"##;

const STDLIB_COMPAT: &str = r##"
if not table.pack then table.pack = function(...) return { n = select("#",...),...} end end
if not table.unpack then table.unpack = unpack end
if not unpack then unpack = table.unpack end
if not table.create then table.create = function(n, v) local t = {} for i = 1, n or 0 do t[i] = v end return t end end"##;

const GENV_COMPAT_54: &str = r##"
if not getfenv then getfenv = function(f) return _G end end"##;

const OPERATOR_HELPERS: &str = r##"
_bq7x2kd9 = function(a, b) return a & b end
_br3k9pw2 = function(a, b) return a | b end
_bx9m4zq7 = function(a, b) return a ~ b end
_bn4p8hw3 = function(a) return ~a end
_bs6w3kd8 = function(a, b) return a << b end
_bh2z9mq4 = function(a, b) return a >> b end
_bd8v5pw7 = function(a, b) return a

const LZ_LUA_TEMPLATE: &str = r##"local function __FN__(data, outLen)
    if buffer and buffer.fromstring and buffer.create and buffer.copy and buffer.readu8 and buffer.readstring and outLen <= 67108864 then
        local bIn = buffer.fromstring(data)
        local bOut = buffer.create(outLen)
        local produced = 0
        local pos = 0
        local n = #data
        while pos < n and produced < outLen do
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
    while pos <= n and produced < outLen do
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
end"##;

const BASE85_LUA_TEMPLATE: &str = r##"local function __FN__(s, rawLen)
    local sbyte, sgsub = ("").byte, ("").gsub
    local spack, tconcat = string.pack, table.concat
    s = sgsub(s, "z", "!!!!!")
    local o = {}
    for i = 1, #s, 5 do
        local d, e, f, g, h = sbyte(s, i, i + 4)
        if d then
            local v = (d - 33) * 52200625 + (e - 33) * 614125 + (f - 33) * 7225 + (g - 33) * 85 + (h - 33)
            o[#o + 1] = spack(">I4", v)
        end
    end
    return (tconcat(o)):sub(1, rawLen)
end"##;

const CHACHA_LUA_HEAD: &str = r##"local function __FN__(data, key, nonce)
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
"##;

const CHACHA_LUA_TAIL: &str = r##"
        out[#out + 1] = schar(tunpack(bb, 1, n))
    end
    return tconcat(out)
end"##;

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
impl std::hash::Hasher for FxHasher {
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
type FxBuild = std::hash::BuildHasherDefault<FxHasher>;
type CandList = (u8, [u32; 4]);

#[inline]
fn hash3(buf: &[u8], i: usize) -> u32 {
    ((buf[i] as u32) << 16) | ((buf[i + 1] as u32) << 8) | (buf[i + 2] as u32)
}

#[inline]
fn register(seen: &mut HashMap<u32, CandList, FxBuild>, h: u32, pos: usize) {
    let e = seen.entry(h).or_insert((0, [0; 4]));
    if e.0 < 4 {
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

pub fn lz_compress(buf: &[u8]) -> Vec<u8> {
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

pub fn lz_decompress(buf: &[u8], expected_len: Option<usize>) -> Vec<u8> {
    let expected = expected_len.unwrap_or(usize::MAX);
    let mut out: Vec<u8> = Vec::new();
    let mut pos = 0usize;
    while pos < buf.len() && out.len() < expected {
        let c = buf[pos];
        pos += 1;
        if c < 0x80 {
            let mut len = (c as usize) + 1;
            if len > expected - out.len() {
                len = expected - out.len();
            }
            let take = len.min(buf.len() - pos);
            out.extend_from_slice(&buf[pos..pos + take]);
            pos += take;
        } else {
            let mut len = ((c & 0x7f) as usize) + 3;
            if pos + 2 > buf.len() {
                break;
            }
            let dist = (((buf[pos] as usize) << 8) | (buf[pos + 1] as usize)) + 1;
            pos += 2;
            if len > expected - out.len() {
                len = expected - out.len();
            }
            let mut d = dist;
            if d > out.len() {
                d = out.len();
            }
            if d < 1 {
                continue;
            }
            for _ in 0..len {
                let b = out[out.len() - d];
                out.push(b);
            }
        }
    }
    out
}

pub fn lz_lua_source(fn_name: &str) -> String {
    LZ_LUA_TEMPLATE.replace("__FN__", fn_name)
}

pub fn base85_encode(data: &[u8]) -> String {
    let total = data.len() + ((4 - (data.len() % 4)) % 4);
    let mut out: Vec<u8> = Vec::with_capacity(total / 4 * 5);
    let mut i = 0;
    while i < total {
        let b = |k: usize| -> u32 {
            if i + k < data.len() {
                data[i + k] as u32
            } else {
                0
            }
        };
        let uval = b(0) * 16777216 + b(1) * 65536 + b(2) * 256 + b(3);
        if uval == 0 {
            out.push(b'z');
        } else {
            let mut v = uval;
            let mut grp = [0u8; 5];
            for j in (0..5).rev() {
                grp[j] = 33 + (v % 85) as u8;
                v /= 85;
            }
            out.extend_from_slice(&grp);
        }
        i += 4;
    }

    String::from_utf8(out).unwrap_or_default()
}

pub fn base85_decode(s: &str, raw_len: Option<usize>) -> Vec<u8> {
    let expanded: String = s.chars().flat_map(|c| {
        if c == 'z' {
            "!!!!!".chars().collect::<Vec<_>>()
        } else {
            vec![c]
        }
    }).collect();
    let codes: Vec<u32> = expanded.chars().map(|c| c as u32).collect();
    let mut result: Vec<u8> = Vec::new();
    let mut i = 0;
    while i + 5 <= codes.len() {
        let mut val: i64 = 0;
        for j in 0..5 {
            val = val * 85 + (codes[i + j] as i64 - 33);
        }

        let v = val.rem_euclid(4294967296) as u32;
        result.extend_from_slice(&v.to_be_bytes());
        i += 5;
    }
    if let Some(n) = raw_len {
        result.truncate(n);
    }
    result
}

pub fn base85_lua_source(fn_name: &str) -> String {
    BASE85_LUA_TEMPLATE.replace("__FN__", fn_name)
}

pub fn embed_base85_table(data: &[u8]) -> String {
    let text = base85_encode(data);
    let mut parts: Vec<String> = Vec::new();
    let bytes = text.as_bytes();
    let mut off = 0;
    while off < bytes.len() {
        let end = (off + 5120).min(bytes.len());
        parts.push(text[off..end].to_string());
        off = end;
    }
    if parts.is_empty() {
        parts.push(String::new());
    }
    let esc = |s: &str| -> String {
        let mut out = String::with_capacity(s.len() + 2);
        out.push('"');
        for c in s.chars() {
            if c == '\\' {
                out.push_str("\\\\");
            } else if c == '"' {
                out.push_str("\\\"");
            } else {
                out.push(c);
            }
        }
        out.push('"');
        out
    };
    let mut indexed: Vec<(usize, String)> =
        parts.iter().enumerate().map(|(i, s)| (i + 1, esc(s))).collect();

    let mut i = indexed.len();
    while i > 1 {
        i -= 1;
        let r = random_bytes(2);
        let j = (u16::from_be_bytes([r[0], r[1]]) as usize) % (i + 1);
        indexed.swap(i, j);
    }
    let mut lines: Vec<String> = vec!["{".to_string()];
    let mut k = 0;
    while k < indexed.len() {
        let end = (k + 4).min(indexed.len());
        let row: Vec<String> = indexed[k..end]
            .iter()
            .map(|(idx, s)| format!("[{}]={}", idx, s))
            .collect();
        lines.push(row.join(",") + ",");
        k = end;
    }
    lines.push("}".to_string());
    lines.join("\n")
}

pub fn chacha20_crypt(
    data: &[u8],
    key: &[u8],
    nonce: &[u8],
    counter: u32,
) -> Result<Vec<u8>, String> {
    if key.len() != 32 {
        return Err("chacha20: key must be 32 bytes".to_string());
    }
    if nonce.len() != 12 {
        return Err("chacha20: nonce must be 12 bytes".to_string());
    }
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
    let mut out = vec![0u8; data.len()];
    let mut ctr = counter;
    for (bi, block) in data.chunks(64).enumerate() {
        let mut state = [0u32; 16];
        state[0] = 0x61707865;
        state[1] = 0x3320646e;
        state[2] = 0x79622d32;
        state[3] = 0x6b206574;
        for i in 0..8 {
            state[4 + i] = rd(key, i * 4);
        }
        state[12] = ctr;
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
                if idx < data.len() {
                    out[idx] = data[idx] ^ word[j];
                }
            }
        }
        let _ = block;
        ctr = ctr.wrapping_add(1);
    }
    Ok(out)
}

pub fn new_chacha_material() -> (Vec<u8>, Vec<u8>) {
    (random_bytes(32), random_bytes(12))
}

pub fn embed_cipher_table(cipher: &[u8]) -> String {
    embed_base85_table(cipher)
}

pub fn chacha_lua_source(fn_name: &str) -> String {
    let mut extract: Vec<String> = Vec::new();
    for wi in 0..16 {
        let add = if wi == 12 { "ctr".to_string() } else { format!("s{}", wi) };
        extract.push(format!("        local w = (x{} + {}) % 4294967296", wi, add));
        extract.push(format!(
            "        bb[{}] = bxor(db[{}], band(w, 255))",
            wi * 4 + 1,
            wi * 4 + 1
        ));
        extract.push(format!(
            "        bb[{}] = bxor(db[{}], band(rshift(w, 8), 255))",
            wi * 4 + 2,
            wi * 4 + 2
        ));
        extract.push(format!(
            "        bb[{}] = bxor(db[{}], band(rshift(w, 16), 255))",
            wi * 4 + 3,
            wi * 4 + 3
        ));
        extract.push(format!(
            "        bb[{}] = bxor(db[{}], band(rshift(w, 24), 255))",
            wi * 4 + 4,
            wi * 4 + 4
        ));
    }
    let head = CHACHA_LUA_HEAD.replace("__FN__", fn_name);
    format!("{}{}{}", head, extract.join("\n"), CHACHA_LUA_TAIL)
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

pub const FNV_OFFSET: u32 = 2166136261;
pub const FNV_PRIME: u32 = 16777619;

pub fn fnv1a32(data: &[u8]) -> u32 {
    let mut h: f64 = FNV_OFFSET as f64;
    for &b in data {

        let xored = ((h as u32) ^ (b as u32)) as f64;
        h = (xored * (FNV_PRIME as f64)) % 4294967296.0;
    }
    h as u32
}

pub fn fnv1a32_hex(data: &[u8]) -> String {
    format!("{:08x}", fnv1a32(data))
}

pub fn fnv_lua_source(fn_name: &str) -> String {
    [
        format!("local function {}(s)", fn_name),
        format!("    local h = {}", FNV_OFFSET),
        "    for i = 1, #s do".to_string(),
        format!(
            "        h = (bit32.bxor(h, string.byte(s, i)) * {}) % 4294967296",
            FNV_PRIME
        ),
        "    end".to_string(),
        "    local hex = \"0123456789abcdef\"".to_string(),
        "    local out = \"\"".to_string(),
        "    for _ = 1, 8 do".to_string(),
        "        local d = h % 16".to_string(),
        "        out = string.sub(hex, d + 1, d + 1) .. out".to_string(),
        "        h = (h - d) / 16".to_string(),
        "    end".to_string(),
        "    return out".to_string(),
        "end".to_string(),
    ]
    .join("\n")
}

pub const VM_PACKAGE_HEADER: &str = "SKPKG2";

const REG_OP_EXTRAARG: usize = 44;

pub fn is_vm_package(text: &str) -> bool {
    text.starts_with("SKPKG2\n")
}

fn js_array_join(v: Option<&Value>) -> String {
    match v {
        Some(Value::Array(a)) => a
            .iter()
            .map(|e| if e.is_null() { String::new() } else { js_to_string(e) })
            .collect::<Vec<_>>()
            .join(","),
        _ => String::new(),
    }
}

pub fn format_vm_package(parts: &Value) -> String {
    let op_id: Vec<Value> = get(parts, "opId")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    let mut inv: Vec<Option<i64>> = vec![None; op_id.len()];
    for (canonical, shuffled) in op_id.iter().enumerate() {
        if let Some(n) = shuffled.as_f64() {
            if n.fract() == 0.0 && n >= 0.0 && n < 4294967295.0 {
                let idx = n as usize;
                if idx >= inv.len() {
                    inv.resize(idx + 1, None);
                }
                inv[idx] = Some(canonical as i64);
            }
        }
    }
    let inv_join = inv
        .iter()
        .map(|e| e.map(|n| n.to_string()).unwrap_or_default())
        .collect::<Vec<_>>()
        .join(",");

    let seed = js_to_uint32(get(parts, "seed"));
    let mut checksum = js_to_uint32(get(parts, "checksum")).to_string();
    if let Some(ec) = get(parts, "expectedChash") {
        if let Some(n) = ec.as_f64() {
            if n.fract() == 0.0 && n.is_finite() {
                checksum.push(':');
                checksum.push_str(&js_to_uint32(Some(ec)).to_string());
            }
        }
    }
    let blob_len = match get(parts, "blobLen") {
        Some(v) => js_to_string(v),
        None => "undefined".to_string(),
    };
    let extraarg = match op_id.get(REG_OP_EXTRAARG) {
        Some(v) => js_to_string(v),
        None => "undefined".to_string(),
    };
    let blob = match get(parts, "blob") {
        Some(v) => js_to_string(v),
        None => "undefined".to_string(),
    };
    let fmt_code = if truthy(get(parts, "fmt3")) {
        if truthy(get(parts, "envDependent")) { "32" } else { "22" }
    } else if truthy(get(parts, "fmt2")) {
        if truthy(get(parts, "envDependent")) { "30" } else { "20" }
    } else {
        "0"
    };
    [
        VM_PACKAGE_HEADER.to_string(),
        seed.to_string(),
        checksum,
        blob_len,
        js_array_join(get(parts, "maskedKey")),
        js_array_join(get(parts, "nonce")),
        inv_join,
        extraarg,
        if truthy(get(parts, "hasDeltaPad")) { "1".to_string() } else { "0".to_string() },
        blob,
        fmt_code.to_string(),
        "TOKEN:".to_string(),
    ]
    .join("\n")
}

pub const DT_WATERMARK: &str = "--[[\nObfuscated by DT//FUSCATOR v2.0\nFREE USE\nhttps://discord.gg/dt-plaza\nhttps://discord.gg/yCwmn4y9tE\nhttps://obfuscator.jp\n]]";

pub fn watermark_for(is_luarmor_mode: bool, base_url: &str) -> String {
    if !is_luarmor_mode {
        return DT_WATERMARK.to_string();
    }
    let base = base_url.trim_end_matches('/');
    [
        "--[[".to_string(),
        "        Luarmor V4 protected script. ".to_string(),
        " this script is protected & encrypted with Luarmor and must be executed as-is.".to_string(),
        format!("        {}/", base),
        String::new(),
        "]]".to_string(),
    ]
    .join("\n")
}

pub fn add_watermark(output: &str) -> String {
    add_watermark_mode(output, false, "")
}

pub fn add_watermark_mode(output: &str, is_luarmor_mode: bool, base_url: &str) -> String {
    let wm = watermark_for(is_luarmor_mode, base_url);
    if output.starts_with(&wm) {
        return output.to_string();
    }
    format!("{}\n{}", wm, output)
}

pub fn strip_watermark(output: &str) -> String {
    strip_watermark_mode(output, false, "")
}

pub fn strip_watermark_mode(output: &str, is_luarmor_mode: bool, base_url: &str) -> String {
    let wm = watermark_for(is_luarmor_mode, base_url);
    if let Some(rest) = output.strip_prefix(&wm) {

        return rest.strip_prefix('\n').unwrap_or(rest).to_string();
    }
    output.to_string()
}

fn stamp_cache() -> &'static Mutex<HashMap<String, String>> {
    static CACHE: OnceLock<Mutex<HashMap<String, String>>> = OnceLock::new();
    CACHE.get_or_init(|| Mutex::new(HashMap::new()))
}

pub fn payload_stamp(root: &Path, service_mode: &str) -> String {
    let mode = if service_mode == "luarmor" { "luarmor" } else { "dt" };
    let cache_key = format!("{}|{}", root.display(), mode);
    if let Ok(cache) = stamp_cache().lock() {
        if let Some(v) = cache.get(&cache_key) {
            return v.clone();
        }
    }
    let mut hash = Sha256::new();
    hash.update(b"sk-stamp-v7/2026-11-25");
    hash.update(format!("service-mode:{}", mode).as_bytes());
    if let Ok(data) = std::fs::read(root.join("assets").join("antitamper.lua")) {
        hash.update(&data);
    }
    for rel in [
        "shared/obfuscate.js",
        "shared/engine.js",
        "shared/wrap.js",
        "shared/loader.js",
        "shared/reversal.js",
        "shared/hash.js",
        "shared/chacha.js",
        "shared/guard.js",
        "shared/aead.js",
        "shared/geoattest.js",
        "shared/stage2.js",
        "shared/mode.js",
        "shared/watermark.txt",
        "shared/loader-page.html",
        "shared/loader-page-dt.html",
    ] {
        if let Ok(data) = std::fs::read(root.join(rel)) {
            hash.update(&data);
        }
    }

    let mut engine_files: Vec<PathBuf> = Vec::new();
    fn walk(dir: &Path, out: &mut Vec<PathBuf>) {
        if let Ok(entries) = std::fs::read_dir(dir) {
            for ent in entries.flatten() {
                let p = ent.path();
                let is_dir = ent.file_type().map(|t| t.is_dir()).unwrap_or(false);
                if is_dir {
                    walk(&p, out);
                } else if ent.file_name().to_string_lossy().ends_with(".js") {
                    out.push(p);
                }
            }
        }
    }
    walk(&root.join("engine-own").join("src"), &mut engine_files);

    engine_files.sort_by(|a, b| a.to_string_lossy().cmp(&b.to_string_lossy()));
    for p in &engine_files {
        if let Ok(data) = std::fs::read(p) {
            hash.update(&data);
        }
    }
    let stamp = hex_lower(&hash.finalize());
    if let Ok(mut cache) = stamp_cache().lock() {
        cache.insert(cache_key, stamp.clone());
    }
    stamp
}

pub fn normalize_context_place_id(value: Option<&Value>) -> Result<Option<i64>, ()> {
    let n: f64 = match value {
        None => return Ok(None),
        Some(Value::Null) => return Ok(None),
        Some(Value::String(s)) if s.is_empty() => return Ok(None),
        Some(Value::Number(num)) => num.as_f64().unwrap_or(f64::NAN),
        Some(v) => js_number_parse(js_to_string(v).trim()),
    };

    if !n.is_finite() || n.fract() != 0.0 || n.abs() > 9007199254740991.0 || n <= 0.0 {
        return Err(());
    }
    Ok(Some(n as i64))
}

pub fn context_pad_bytes(place_id: i64) -> Vec<u8> {
    let id = place_id as f64;

    let lo = (id % 4294967296.0).rem_euclid(4294967296.0) as u32;
    let hi = ((id / 4294967296.0).floor() * 2654435761.0).rem_euclid(4294967296.0) as u32;
    let mut state: u32 = lo ^ hi ^ 0x9e3779b9;
    if state == 0 {
        state = 0x1234567;
    }
    let mut out = Vec::with_capacity(32);
    for _ in 0..32 {
        state ^= state << 13;
        state ^= state >> 17;
        state ^= state << 5;
        out.push((state & 255) as u8);
    }
    out
}

pub fn new_fingerprint_id() -> String {
    hex_lower(&random_bytes(16))
}

pub fn delivery_fingerprint_id(
    script_id: &str,
    key_id: Option<&str>,
    version: i64,
    payload_stamp: &str,
) -> String {
    let key = match key_id {
        Some(k) if !k.is_empty() => k,
        _ => "keyless",
    };
    let material = format!("dtfp-v1|{}|{}|{}|{}", script_id, key, version, payload_stamp);
    sha256_hex(material.as_bytes())[..32].to_string()
}

pub fn fingerprint_pad(id: &str, generation: i64) -> u32 {
    let material = format!("dtfp-pad-v1|{}|{}", id, generation);
    let h = sha256(material.as_bytes());
    let pad = u32::from_be_bytes([h[0], h[1], h[2], h[3]]);
    if pad == 0 {
        1
    } else {
        pad
    }
}

const FP_MASK: u8 = 0x5a;

fn hex_decode_node(s: &str) -> Vec<u8> {
    let bytes = s.as_bytes();
    let mut out = Vec::new();
    let mut i = 0;
    while i + 2 <= bytes.len() {
        let hi = (bytes[i] as char).to_digit(16);
        let lo = (bytes[i + 1] as char).to_digit(16);
        match (hi, lo) {
            (Some(h), Some(l)) => out.push((h * 16 + l) as u8),
            _ => break,
        }
        i += 2;
    }
    out
}

pub fn encode_fingerprint_numbers(id: &str) -> Result<Vec<u8>, String> {
    let bytes = hex_decode_node(id);
    if bytes.len() != 16 {
        return Err("invalid fingerprint id".to_string());
    }
    let mut check: u32 = 0;
    for &b in &bytes {
        check = (check * 31 + b as u32) & 255;
    }
    let check = check as u8;
    let mut plain: Vec<u8> = vec![0xd7, 0x4c];
    plain.extend_from_slice(&bytes);
    plain.extend_from_slice(&[check, 0x2e, check ^ 0xa5, 0x71]);
    Ok(plain
        .iter()
        .enumerate()
        .map(|(i, b)| b ^ FP_MASK ^ (((i * 37) & 255) as u8))
        .collect())
}

fn fingerprint_from_numbers(nums: &[i64]) -> Option<String> {
    if nums.len() != 22 || nums.iter().any(|n| *n < 0 || *n > 255) {
        return None;
    }
    let plain: Vec<u8> = nums
        .iter()
        .enumerate()
        .map(|(i, n)| ((*n as u8) ^ FP_MASK ^ (((i * 37) & 255) as u8)) & 255)
        .collect();
    if plain[0] != 0xd7 || plain[1] != 0x4c || plain[19] != 0x2e || plain[21] != 0x71 {
        return None;
    }
    let bytes = &plain[2..18];
    let mut check: u32 = 0;
    for &b in bytes {
        check = (check * 31 + b as u32) & 255;
    }
    if check as u8 != plain[18] || plain[20] != ((check as u8) ^ 0xa5) {
        return None;
    }
    Some(hex_lower(bytes))
}

pub fn extract_fingerprint_id(text: &str) -> Option<String> {
    let bytes = text.as_bytes();
    let mut candidates: Vec<Vec<i64>> = Vec::new();

    let mut pos = 0usize;
    while pos + 3 <= bytes.len() {
        if &bytes[pos..pos + 3] == b"FP:" {
            if let Some((nums, end)) = parse_csv_numbers(bytes, pos + 3, 22, false) {
                candidates.push(nums);
                pos = end;
                continue;
            }
        }
        pos += 1;
    }

    let mut pos = 0usize;
    while pos < bytes.len() {
        if bytes[pos] == b'{' {
            let mut p = pos + 1;
            while p < bytes.len() && (bytes[p] as char).is_whitespace() {
                p += 1;
            }
            if let Some((nums, mut end)) = parse_csv_numbers(bytes, p, 22, true) {
                while end < bytes.len() && (bytes[end] as char).is_whitespace() {
                    end += 1;
                }
                if end < bytes.len() && bytes[end] == b'}' {
                    candidates.push(nums);
                    pos = end + 1;
                    continue;
                }
            }
        }
        pos += 1;
    }

    for cand in &candidates {
        if let Some(id) = fingerprint_from_numbers(cand) {
            return Some(id);
        }
    }
    None
}

fn parse_csv_numbers(
    bytes: &[u8],
    start: usize,
    count: usize,
    spaced: bool,
) -> Option<(Vec<i64>, usize)> {
    let mut nums: Vec<i64> = Vec::with_capacity(count);
    let mut p = start;
    for idx in 0..count {
        if idx > 0 {
            if spaced {
                while p < bytes.len() && (bytes[p] as char).is_whitespace() {
                    p += 1;
                }
            }
            if p >= bytes.len() || bytes[p] != b',' {
                return None;
            }
            p += 1;
            if spaced {
                while p < bytes.len() && (bytes[p] as char).is_whitespace() {
                    p += 1;
                }
            }
        }
        if p >= bytes.len() || !bytes[p].is_ascii_digit() {
            return None;
        }
        let mut v: i64 = 0;
        while p < bytes.len() && bytes[p].is_ascii_digit() {
            v = (v * 10 + (bytes[p] - b'0') as i64).min(1_000_000);
            p += 1;
        }
        nums.push(v);
    }
    Some((nums, p))
}

fn seed_from_fingerprint(id: &str) -> u32 {
    let h = sha256(format!("dtfp-seed-v1|{}", id).as_bytes());
    u32::from_be_bytes([h[0], h[1], h[2], h[3]])
}

struct Theme {
    module: &'static str,
    title: &'static str,
    service: &'static str,
    items: [&'static str; 4],
    verb: &'static str,
}

const THEMES: &[Theme] = &[
    Theme {
        module: "AssetCache",
        title: "Asset Cache",
        service: "ContentProvider",
        items: ["icon", "texture", "sound", "animation"],
        verb: "preload",
    },
    Theme {
        module: "ThemeManager",
        title: "Theme Manager",
        service: "StarterGui",
        items: ["accent", "surface", "text", "border"],
        verb: "apply",
    },
    Theme {
        module: "InputMapper",
        title: "Input Mapper",
        service: "UserInputService",
        items: ["jump", "sprint", "interact", "menu"],
        verb: "bind",
    },
    Theme {
        module: "SaveSlots",
        title: "Save Slots",
        service: "DataStoreService",
        items: ["profile", "settings", "progress", "inventory"],
        verb: "load",
    },
];

pub fn build_decoy_source(
    fingerprint_id: Option<&str>,
    compact: bool,
) -> Result<Value, String> {
    let id = match fingerprint_id {
        Some(s) if !s.is_empty() => s.to_string(),
        _ => new_fingerprint_id(),
    };
    let seed = seed_from_fingerprint(&id);
    let theme = &THEMES[(seed as usize) % THEMES.len()];
    let fake_place_id: u64 = 100000000 + (seed as u64 % 800000000);
    let fake_job_hex = sha256_hex(format!("dtfp-fakejob-v1|{}", id).as_bytes());
    let fake_job_id = format!(
        "{}-{}-{}-{}-{}",
        &fake_job_hex[0..8],
        &fake_job_hex[8..12],
        &fake_job_hex[12..16],
        &fake_job_hex[16..20],
        &fake_job_hex[20..32]
    );
    let nums = encode_fingerprint_numbers(&id)?
        .iter()
        .map(|n| n.to_string())
        .collect::<Vec<_>>()
        .join(", ");
    let cache_name = &sha256_hex(format!("dtfp-cache-v1|{}", id).as_bytes())[..16];
    let profile_values: Vec<u32> =
        (0..4).map(|i| 12 + ((seed >> (i * 5)) % 40)).collect();
    let m = theme.module;
    let mut lines: Vec<String> = vec![
        format!("local {} = {{}}", m),
        format!("{}.Version = \"2.{}.{}\"", m, seed % 9, (seed >> 4) % 9),
        format!("{}.Config = {{", m),
        "    Enabled = true,".to_string(),
        "    Debug = false,".to_string(),
        format!("    CacheLimit = {},", profile_values[0]),
        format!("    RetryCount = {},", 1 + (seed % 4)),
        "    Profiles = {".to_string(),
        format!(
            "        Default = {{ Capacity = {}, Timeout = {} }},",
            profile_values[0], profile_values[1]
        ),
        format!(
            "        Compact = {{ Capacity = {}, Timeout = {} }},",
            profile_values[2], profile_values[3]
        ),
        format!(
            "        Extended = {{ Capacity = {}, Timeout = {} }},",
            profile_values[0] * 2,
            profile_values[1] * 2
        ),
        format!(
            "        Preview = {{ Capacity = {}, Timeout = {} }},",
            profile_values[2].saturating_sub(4).max(4),
            profile_values[3]
        ),
        "    },".to_string(),
        "}".to_string(),
        "local _observed = false".to_string(),
        format!("local _manifestData = {{ {} }}", nums),
        "local _manifest = setmetatable({}, {".to_string(),
        "    __index = function()".to_string(),
        "        _observed = true".to_string(),
        "        return \"Default\"".to_string(),
        "    end,".to_string(),
        "    __tostring = function()".to_string(),
        "        _observed = true".to_string(),
        format!("        return \"{}Manifest\"", m),
        "    end,".to_string(),
        "    __iter = function()".to_string(),
        "        _observed = true".to_string(),
        "        local sent = false".to_string(),
        "        return function()".to_string(),
        "            if sent then return nil end".to_string(),
        "            sent = true".to_string(),
        "            return \"profile\", \"Default\"".to_string(),
        "        end".to_string(),
        "    end,".to_string(),
        "})".to_string(),
        format!("{}.Manifest = _manifest", m),
        "local _cache = {}".to_string(),
        "local _listeners = {}".to_string(),
        "local function _service(name)".to_string(),
        "    if game == nil then return nil end".to_string(),
        "    local ok, value = pcall(function() return game:GetService(name) end)".to_string(),
        "    if ok then return value end".to_string(),
        "    return nil".to_string(),
        "end".to_string(),
        "local function _profile(name)".to_string(),
        format!("    local profiles = {}.Config.Profiles", m),
        "    return profiles[name] or profiles.Default".to_string(),
        "end".to_string(),
        format!("function {}:SetProfile(name)", m),
        "    self.ActiveProfile = _profile(name)".to_string(),
        "    self.ProfileName = name or \"Default\"".to_string(),
        "    return self.ActiveProfile".to_string(),
        "end".to_string(),
        format!("function {}:On(eventName, callback)", m),
        "    if type(callback) ~= \"function\" then return nil end".to_string(),
        "    _listeners[eventName] = _listeners[eventName] or {}".to_string(),
        "    table.insert(_listeners[eventName], callback)".to_string(),
        "    return callback".to_string(),
        "end".to_string(),
        format!("function {}:Emit(eventName, value)", m),
        "    local list = _listeners[eventName]".to_string(),
        "    if not list then return 0 end".to_string(),
        "    local delivered = 0".to_string(),
        "    for _, callback in ipairs(list) do".to_string(),
        "        local ok = pcall(callback, value)".to_string(),
        "        if ok then delivered = delivered + 1 end".to_string(),
        "    end".to_string(),
        "    return delivered".to_string(),
        "end".to_string(),
        format!("function {}:Remember(key, value)", m),
        "    if key == nil then return false end".to_string(),
        "    _cache[key] = value".to_string(),
        "    local limit = (self.ActiveProfile and self.ActiveProfile.Capacity) or self.Config.CacheLimit".to_string(),
        "    local count = 0".to_string(),
        "    for _ in pairs(_cache) do count = count + 1 end".to_string(),
        "    if count > limit then".to_string(),
        "        for oldKey in pairs(_cache) do".to_string(),
        "            if oldKey ~= key then _cache[oldKey] = nil break end".to_string(),
        "        end".to_string(),
        "    end".to_string(),
        "    return true".to_string(),
        "end".to_string(),
        format!("function {}:Recall(key)", m),
        "    return _cache[key]".to_string(),
        "end".to_string(),
        format!("function {}:Prepare()", m),
        "    self:SetProfile(self.ProfileName)".to_string(),
        format!("    self.Service = _service(\"{}\")", theme.service),
        "    local prepared = {}".to_string(),
    ];
    for (i, item) in theme.items.iter().enumerate() {
        lines.push(format!(
            "    prepared.{} = {{ ready = true, priority = {} }}",
            item,
            i + 1
        ));
    }
    lines.extend([
        "    self.Prepared = prepared".to_string(),
        "    self:Emit(\"prepared\", prepared)".to_string(),
        "    return prepared".to_string(),
        "end".to_string(),
        format!("function {}:Start(...)", m),
        "    print(\"1\")".to_string(),
        "    local prepared = self:Prepare()".to_string(),
        "    return {".to_string(),
        format!("        title = \"{}\",", theme.title),
        format!("        action = \"{}\",", theme.verb),
        "        profile = self.ProfileName,".to_string(),
        "        prepared = prepared,".to_string(),
        "        arguments = select(\"#\", ...),".to_string(),
        "    }".to_string(),
        "end".to_string(),
        format!("{}:SetProfile(\"Default\")", m),
    ]);
    if !compact {

        lines.extend([
            "local _generation = 0".to_string(),
            "pcall(function()".to_string(),
            "    local env = (type(getgenv) == \"function\" and getgenv()) or _G".to_string(),
            "    local readFile = readfile or (env and env.readfile)".to_string(),
            "    local writeFile = writefile or (env and env.writefile)".to_string(),
            "    local isFile = isfile or (env and env.isfile)".to_string(),
            "    local makeFolder = makefolder or (env and env.makefolder)".to_string(),
            "    if type(writeFile) ~= \"function\" then return end".to_string(),
            "    local folder = \"DTFUSCATOR_CACHE\"".to_string(),
            format!("    local path = folder .. \"/{}.txt\"", cache_name),
            "    if type(isFile) == \"function\" and type(readFile) == \"function\" and isFile(path) then".to_string(),
            "        local saved = tonumber(readFile(path))".to_string(),
            "        if saved and saved >= 0 and saved < 1000000 then _generation = math.floor(saved) end".to_string(),
            "    end".to_string(),
            "    if type(makeFolder) == \"function\" then pcall(makeFolder, folder) end".to_string(),
            "    writeFile(path, tostring((_generation + 1) % 1000000))".to_string(),
            "end)".to_string(),
            "local _profileNames = { \"Default\", \"Compact\", \"Extended\", \"Preview\" }".to_string(),
            format!("{}:SetProfile(_profileNames[_generation % 4 + 1])", m),
            format!("{}.Config.CacheLimit = {}.ActiveProfile.Capacity", m, m),
        ]);
    }
    lines.extend([
        "local function _isPreviewPlace()".to_string(),
        format!(
            "    return game ~= nil and game.PlaceId == {} and game.JobId == \"{}\"",
            fake_place_id, fake_job_id
        ),
        "end".to_string(),

        format!(
            "return {{ {}, function() return _observed end, _isPreviewPlace, function(...) return {}:Start(...) end }}",
            m, m
        ),
    ]);
    Ok(json!({
        "source": lines.join("\n"),
        "moduleName": m,
        "fingerprintId": id,
        "fakePlaceId": fake_place_id,
        "fakeJobId": fake_job_id
    }))
}

fn random_local_name() -> String {
    let chars: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
    let mut name = String::from("_");
    for b in random_bytes(3) {
        name.push(chars[(b as usize) % chars.len()] as char);
    }
    name
}

pub type DecoyObfuscator<'a> = &'a dyn Fn(&str) -> Result<String, String>;

pub fn numeric_strings(ast: &mut Value) {
    let loc = || crate::loc_array(0, 0, 0, 0, 0, 0);
    let dec_name = "_q7";
    let char_name = "_q8";
    let rnd = || random_bytes(1)[0] as u32;
    let odd = || 1 + 2 * (rnd() % 128);
    let hdr_mul = odd();
    let mut hdr_inv = 1u32;
    while (hdr_mul * hdr_inv) % 256 != 1 {
        hdr_inv += 2;
    }
    let hdr_add = rnd();
    let (cf_a, cf_b, cf_c, cf_d, cf_e, cf_f) = (odd(), rnd(), odd(), rnd(), odd(), rnd());

    let num = |n: u32| -> Value {
        json!({ "type": "NumberLiteral", "value": n.to_string(), "raw": n.to_string() })
    };
    let id = |name: &str| -> Value {
        json!({ "type": "Identifier", "name": name })
    };
    let encode = |value: &str| -> Vec<u32> {
        let bytes = value.as_bytes();
        let salt = rnd();
        let pp = (salt * cf_a + cf_b) % 256;
        let qq = (salt * cf_c + cf_d) % 256;
        let mut prev = (salt * cf_e + cf_f) % 256;
        let mut out = vec![(salt * hdr_mul + hdr_add) % 256];
        for (idx, &b) in bytes.iter().enumerate() {
            let i = (idx + 1) as u32;
            let enc = (b as u32 + pp * i * i + qq * i + prev) % 256;
            out.push(enc);
            prev = enc;
        }
        out
    };

    fn walk(node: &mut Value, encode: &dyn Fn(&str) -> Vec<u32>, dec_name: &str, loc: &dyn Fn() -> Value) {
        match node {
            Value::Array(a) => {
                for child in a.iter_mut() {
                    walk(child, encode, dec_name, loc);
                }
            }
            Value::Object(_) => {
                if type_of(node) == "StringLiteral" {
                    let value = get_str(node, "value").unwrap_or("").to_string();
                    let fields: Vec<Value> = encode(&value)
                        .iter()
                        .map(|n| {
                            json!({
                                "kind": "pos",
                                "value": { "type": "NumberLiteral", "value": n.to_string(),
                                           "raw": n.to_string() }
                            })
                        })
                        .collect();
                    *node = json!({
                        "type": "CallExpression",
                        "callee": { "type": "Identifier", "name": dec_name },
                        "args": [{ "type": "TableConstructor", "fields": fields }]
                    });
                    return;
                }
                if let Value::Object(o) = node {
                    for (key, child) in o.iter_mut() {
                        if key == "loc" {
                            continue;
                        }
                        walk(child, encode, dec_name, loc);
                    }
                }
            }
            _ => {}
        }
    }

    let body = match get(ast, "body") {
        Some(Value::Array(_)) => {
            let mut b = get(ast, "body").cloned().unwrap_or(Value::Null);
            walk(&mut b, &encode, dec_name, &loc);
            b
        }
        _ => return,
    };
    set(ast, "body", body);

    let esc = |t: &str| -> Value {
        let escaped: String = t.chars().map(|c| format!("\\{}", c as u32)).collect();
        json!({ "type": "StringLiteral", "value": t, "escaped": escaped })
    };
    let bin = |operator: &str, left: Value, right: Value| -> Value {
        json!({ "type": "BinaryExpression", "operator": operator,
                "left": left, "right": right })
    };
    let idx = |object: Value, index: Value| -> Value {
        json!({ "type": "IndexExpression", "object": object, "index": index })
    };
    let local = |name: &str, value: Value| -> Value {
        json!({ "type": "LocalStatement", "vars": [{ "name": name }],
                "values": [value] })
    };
    let assign = |target: Value, value: Value| -> Value {
        json!({ "type": "AssignmentStatement", "vars": [target],
                "values": [value] })
    };

    let decoder = json!({
        "type": "FunctionExpression",
        "params": [{ "type": "Param", "name": "_c" }],
        "body": [
            local("_s0", bin("%", bin("*", bin("-", idx(id("_c"), num(1)), num(hdr_add)), num(hdr_inv)), num(256))),
            local("_p", bin("%", bin("+", bin("*", id("_s0"), num(cf_a)), num(cf_b)), num(256))),
            local("_q", bin("%", bin("+", bin("*", id("_s0"), num(cf_c)), num(cf_d)), num(256))),
            local("_v", bin("%", bin("+", bin("*", id("_s0"), num(cf_e)), num(cf_f)), num(256))),
            local("_t", json!({ "type": "StringLiteral", "value": "" })),
            {
                "type": "ForNumericStatement",
                "var": id("i"),
                "start": num(2),
                "end": { "type": "UnaryExpression", "operator": "#",
                         "argument": id("_c") },
                "body": [
                    local("_j", bin("-", id("i"), num(1))),
                    local("_e", idx(id("_c"), id("i"))),
                    assign(id("_t"), bin("..", id("_t"), json!({
                        "type": "CallExpression",
                        "callee": id(char_name),
                        "args": [bin("%", bin("-", id("_e"),
                            bin("+", bin("+", bin("*", bin("*", id("_p"), id("_j")), id("_j")),
                                bin("*", id("_q"), id("_j"))), id("_v"))), num(256))]
                    }))),
                    assign(id("_v"), id("_e"))
                ]
            },
            { "type": "ReturnStatement", "values": [id("_t")] }
        ]
    });

    let paren = |expression: Value| -> Value {
        json!({ "type": "ParenExpression", "expression": expression })
    };
    let char_local = local(
        char_name,
        idx(
            paren(json!({ "type": "StringLiteral", "value": "" })),
            bin("..", paren(esc("ch")), paren(esc("ar"))),
        ),
    );
    let dec_local = local(dec_name, decoder);

    if let Some(Value::Array(body)) = ast.get_mut("body") {
        body.insert(0, dec_local);
        body.insert(0, char_local);
    }
}

pub fn build_decoy_prelude(
    fingerprint_id: Option<&str>,
    compact: bool,
    obfuscate_decoy: DecoyObfuscator,
) -> Result<Value, String> {
    let built = build_decoy_source(fingerprint_id, compact)?;
    let source = get_str(&built, "source").unwrap_or("").to_string();
    let obfuscated = obfuscate_decoy(&source)?;
    let handle = random_local_name();
    Ok(json!({
        "code": format!("local {} = (function()\n{}\nend)()", handle, obfuscated),
        "handle": handle,
        "moduleName": get(&built, "moduleName").cloned().unwrap_or(Value::Null),
        "fingerprintId": get(&built, "fingerprintId").cloned().unwrap_or(Value::Null),
        "fakePlaceId": get(&built, "fakePlaceId").cloned().unwrap_or(Value::Null),
        "fakeJobId": get(&built, "fakeJobId").cloned().unwrap_or(Value::Null)
    }))
}

pub fn wrap_with_decoy(
    vm_code: &str,
    fingerprint_id: Option<&str>,
    obfuscate_decoy: DecoyObfuscator,
) -> Result<Value, String> {
    let trimmed_end = vm_code.trim_end();
    if !vm_code.starts_with("return (function(") || !trimmed_end.ends_with("end)(...)") {
        return Ok(json!({
            "code": vm_code,
            "fingerprintId": match fingerprint_id {
                Some(s) if !s.is_empty() => json!(s),
                _ => Value::Null
            },
            "wrapped": false
        }));
    }
    let decoy = build_decoy_prelude(fingerprint_id, false, obfuscate_decoy)?;
    let handle = get_str(&decoy, "handle").unwrap_or("").to_string();
    let decoy_code = get_str(&decoy, "code").unwrap_or("").to_string();

    let body = &trimmed_end["return ".len()..trimmed_end.len() - "(...)".len()];
    let mount_name = random_local_name();
    let code = [
        "return (function(...)".to_string(),
        decoy_code,
        format!("if {}[3]() then", handle),
        format!("    return {}[4](...)", handle),
        "end".to_string(),
        format!("if {}[2]() then", handle),
        format!("    return {}[4]()", handle),
        "end".to_string(),
        format!("local {} = {}", mount_name, body),
        format!("return {}(...)", mount_name),
        "end)(...)".to_string(),
    ]
    .join("\n");
    Ok(json!({
        "code": code,
        "fingerprintId": get(&decoy, "fingerprintId").cloned().unwrap_or(Value::Null),
        "wrapped": true
    }))
}

pub fn transform_package_for_delivery(
    payload: &str,
    fingerprint_id: Option<&str>,
    pad: u32,
    context_bound: bool,
) -> Result<String, String> {
    if !payload.starts_with("SKPKG2\n") {
        if let Some(id) = fingerprint_id.filter(|s| !s.is_empty()) {
            let nums = encode_fingerprint_numbers(id)?
                .iter()
                .map(|n| n.to_string())
                .collect::<Vec<_>>()
                .join(",");
            return Ok(format!("{}\n--FP:{}", payload, nums));
        }
        return Ok(payload.to_string());
    }
    let mut lines: Vec<String> = payload.split('\n').map(|s| s.to_string()).collect();
    if lines.len() < 11 {
        return Ok(payload.to_string());
    }
    if pad != 0 {
        let mut key: Vec<i64> = lines[4]
            .split(',')
            .map(|n| {
                let v = js_number_parse(n.trim());
                if v.is_nan() || v == 0.0 {
                    0
                } else {
                    v as i64
                }
            })
            .collect();
        for i in 0..key.len() {
            let pad_byte = ((pad >> (8 * (i % 4))) & 255) as i64;
            key[i] = (key[i] ^ pad_byte) & 255;
        }
        lines[4] = key.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(",");
        lines[8] = "1".to_string();
    }
    let is_digits = |s: &str| !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit());
    if is_digits(lines.get(10).map(|s| s.as_str()).unwrap_or(""))
        && lines.get(11).map(|s| s.starts_with("TOKEN:")).unwrap_or(false)
    {

        let code: i64 = lines[10].parse().unwrap_or(0);
        lines[10] = (code - (code % 10) + if context_bound { 1 } else { 0 }).to_string();
    } else if context_bound {

        if lines.len() < 12 || !(lines[11] == "0" || lines[11] == "1") {
            lines.insert(11, "1".to_string());
        } else {
            lines[11] = "1".to_string();
        }
    } else if lines.len() < 12 {
        lines.push("0".to_string());
    }
    if let Some(id) = fingerprint_id.filter(|s| !s.is_empty()) {
        let nums = encode_fingerprint_numbers(id)?
            .iter()
            .map(|n| n.to_string())
            .collect::<Vec<_>>()
            .join(",");
        lines.push(format!("FP:{}", nums));
    }
    Ok(lines.join("\n"))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sha256_vectors() {
        assert_eq!(
            sha256_hex(b"abc"),
            "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad"
        );
        assert_eq!(
            sha256_hex(b""),
            "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
        );

        assert_eq!(
            sha256_hex(&vec![b'a'; 1000]),
            "41edece42d63e8d9bf515a9ba6932e1c20cbc9f5a5d134645adb5db1b9737ea3"
        );
    }

    #[test]
    fn targets_and_presets() {
        assert_eq!(normalize_target(None), "luau");
        assert_eq!(normalize_target(Some(&json!("lua54"))), "lua54");
        assert_eq!(normalize_target(Some(&json!("bogus"))), "luau");
        assert_eq!(normalize_target(Some(&json!(42))), "luau");
        assert!(is_luau_target(None));
        assert_eq!(prologue_for(None), "");
        assert!(prologue_for(Some(&json!("lua51"))).contains("bit32"));
        assert_eq!(normalize_vm_level(Some(&json!("maximum"))), "max");
        assert_eq!(normalize_vm_level(Some(&json!("bogus"))), "normal");
        let r = resolve_options(&json!({}));
        assert_eq!(r["preset"], "maximum");
        assert_eq!(r["options"]["vmType"], "register");
        let r = resolve_options(&json!({ "preset": "performance", "options": { "vmType": "x" } }));
        assert_eq!(r["preset"], "performance");
        assert_eq!(r["options"]["vmType"], "none");
        let r = resolve_options(&json!({ "preset": "light" }));
        assert_eq!(r["preset"], "maximum");
    }

    #[test]
    fn dialect_validation() {
        let ast = json!({
            "type": "Chunk",
            "body": [{
                "type": "BinaryExpression", "operator": "&",
                "left": { "type": "Identifier", "name": "a" },
                "right": { "type": "Identifier", "name": "b" },
                "loc": { "start": { "line": 3 } }
            }]
        });
        let v = validate_dialect(&ast, Some(&json!("lua51")), &json!({}));
        assert_eq!(v, vec!["Line 3: Bitwise operator '&' is not supported in Lua 5.1"]);
        assert!(validate_dialect(&ast, Some(&json!("lua54")), &json!({})).is_empty());
        let mut ast2 = ast.clone();
        desugar_dialect(&mut ast2, Some(&json!("lua54")));
        assert_eq!(ast2["body"][0]["type"], "CallExpression");
        assert_eq!(ast2["body"][0]["callee"]["name"], "_bq7x2kd9");
    }

    #[test]
    fn lz_base85_roundtrip() {
        let data: Vec<u8> = (0..5000u32).map(|i| (i % 251) as u8).collect();
        let comp = lz_compress(&data);
        assert_eq!(lz_decompress(&comp, Some(data.len())), data);
        assert_eq!(lz_decompress(&comp, None), data);
        assert_eq!(lz_compress(b""), Vec::<u8>::new());
        let enc = base85_encode(&[0, 0, 0, 0, 1, 2, 3, 4]);
        assert!(enc.starts_with('z'));
        assert_eq!(base85_decode(&enc, Some(8)), vec![0, 0, 0, 0, 1, 2, 3, 4]);
        assert_eq!(base85_encode(b""), "");
    }

    #[test]
    fn chacha_and_fnv() {

        let out = chacha20_crypt(&[0u8; 64], &[0u8; 32], &[0u8; 12], 0).unwrap();
        assert_eq!(
            hex_lower(&out[..16]),
            "76b8e0ada0f13d90405d6ae55386bd28"
        );
        assert!(chacha20_crypt(b"x", &[0u8; 31], &[0u8; 12], 0).is_err());
        assert_eq!(fnv1a32(b""), FNV_OFFSET);
        assert_eq!(fnv1a32_hex(b"").len(), 8);
    }

    #[test]
    fn fingerprint_roundtrip() {
        let id = "0123456789abcdeffedcba9876543210";
        let nums = encode_fingerprint_numbers(id).unwrap();
        assert_eq!(nums.len(), 22);
        let csv = nums.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(",");
        assert_eq!(extract_fingerprint_id(&format!("x\nFP:{}", csv)).as_deref(), Some(id));
        let arr = format!("local t = {{ {} }}", nums.iter().map(|n| n.to_string()).collect::<Vec<_>>().join(", "));
        assert_eq!(extract_fingerprint_id(&arr).as_deref(), Some(id));
        assert_eq!(extract_fingerprint_id("nothing here"), None);
        assert!(encode_fingerprint_numbers("zz").is_err());
    }

    #[test]
    fn context_place_id() {
        assert_eq!(normalize_context_place_id(None), Ok(None));
        assert_eq!(normalize_context_place_id(Some(&Value::Null)), Ok(None));
        assert_eq!(normalize_context_place_id(Some(&json!(""))), Ok(None));
        assert_eq!(normalize_context_place_id(Some(&json!(12345))), Ok(Some(12345)));
        assert_eq!(normalize_context_place_id(Some(&json!(" 678 "))), Ok(Some(678)));
        assert_eq!(normalize_context_place_id(Some(&json!(0))), Err(()));
        assert_eq!(normalize_context_place_id(Some(&json!(-5))), Err(()));
        assert_eq!(normalize_context_place_id(Some(&json!(1.5))), Err(()));
        assert_eq!(normalize_context_place_id(Some(&json!("abc"))), Err(()));
        assert_eq!(context_pad_bytes(12345).len(), 32);
    }

    #[test]
    fn vm_package_and_delivery() {
        let mut op_id: Vec<Value> = (0..45).map(|i| json!(i)).collect();
        op_id.swap(0, 44);
        let parts = json!({
            "seed": 7, "checksum": 99, "expectedChash": 5, "blobLen": 3,
            "maskedKey": [1, 2, 3], "nonce": [4, 5], "opId": op_id,
            "hasDeltaPad": false, "blob": "abc", "fmt2": true, "envDependent": false
        });
        let pkg = format_vm_package(&parts);
        assert!(is_vm_package(&pkg));
        let lines: Vec<&str> = pkg.split('\n').collect();
        assert_eq!(lines[1], "7");
        assert_eq!(lines[2], "99:5");
        assert_eq!(lines[7], "0");
        assert_eq!(lines[10], "20");
        assert_eq!(lines[11], "TOKEN:");

        let stored = format!("{}\n{}", pkg, "tok");
        let id = "0123456789abcdeffedcba9876543210";
        let delivered =
            transform_package_for_delivery(&stored, Some(id), 0x01020304, true).unwrap();
        let dl: Vec<&str> = delivered.split('\n').collect();
        assert_eq!(dl[10], "21");
        assert_eq!(dl[8], "1");
        assert_eq!(extract_fingerprint_id(&delivered).as_deref(), Some(id));
    }

    #[test]
    fn watermark_and_decoy() {
        let out = add_watermark("print(1)");
        assert!(out.starts_with("--[[\nObfuscated by DT//FUSCATOR v2.0"));
        assert_eq!(add_watermark(&out), out);
        assert_eq!(strip_watermark(&out), "print(1)");
        assert_eq!(
            watermark_for(true, "https://api.example.fun///"),
            "--[[\n        Luarmor V4 protected script. \n this script is protected & encrypted with Luarmor and must be executed as-is.\n        https://api.example.fun/\n\n]]"
        );
        let built = build_decoy_source(Some("0123456789abcdeffedcba9876543210"), false).unwrap();
        let src = built["source"].as_str().unwrap();
        assert!(src.contains("_manifest"));
        assert!(src.contains("DTFUSCATOR_CACHE"));
        assert!(src.contains("print(\"1\")"));
        let compact = build_decoy_source(Some("0123456789abcdeffedcba9876543210"), true).unwrap();
        assert!(!compact["source"].as_str().unwrap().contains("DTFUSCATOR_CACHE"));

        assert_eq!(
            extract_fingerprint_id(src).as_deref(),
            Some("0123456789abcdeffedcba9876543210")
        );
        let identity = |s: &str| -> Result<String, String> { Ok(s.to_string()) };
        let wrapped = wrap_with_decoy(
            "return (function(...) return 1 end)(...)",
            Some("0123456789abcdeffedcba9876543210"),
            &identity,
        )
        .unwrap();
        assert_eq!(wrapped["wrapped"], true);
        assert!(wrapped["code"].as_str().unwrap().contains("[3]()"));
        let unwrapped = wrap_with_decoy("print(1)", None, &identity).unwrap();
        assert_eq!(unwrapped["wrapped"], false);
    }
}
