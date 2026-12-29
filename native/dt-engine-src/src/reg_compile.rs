use crate::{get, get_str, truthy, type_of};
use serde_json::{Map, Value};
use crate::{FastMap, FastSet};

pub struct RegOp;

impl RegOp {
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

pub const REG_OPCODE_COUNT: usize = 108;
pub const RK_OFFSET: i64 = 4096;

fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => if *b { "true" } else { "false" }.to_string(),
        Value::Number(n) => js_number_to_string(n.as_f64().unwrap_or(0.0)),
        Value::String(s) => s.clone(),
        Value::Array(a) => a
            .iter()
            .map(|x| if x.is_null() { String::new() } else { js_string(x) })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
    }
}

fn js_number_to_string(n: f64) -> String {
    if n.is_nan() {
        return "NaN".into();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity" } else { "-Infinity" }.into();
    }
    if n == 0.0 {
        return "0".into();
    }
    let a = n.abs();
    if a >= 1e21 || a < 1e-6 {

        let s = format!("{:e}", n);
        if let Some(pos) = s.find('e') {
            let (mant, exp) = s.split_at(pos);
            let exp = &exp[1..];
            if exp.starts_with('-') {
                return format!("{}e{}", mant, exp);
            }
            return format!("{}e+{}", mant, exp);
        }
        return s;
    }
    if n == n.trunc() {
        return format!("{:.0}", n);
    }
    format!("{}", n)
}

fn num_value(n: f64) -> Value {
    if !n.is_finite() {
        return Value::Null;
    }
    if n == 0.0 {
        return Value::from(0);
    }
    if n == n.trunc() && n.abs() <= 9007199254740991.0 {
        return Value::from(n as i64);
    }

    serde_json::from_str::<Value>(&js_number_to_string(n)).unwrap_or(Value::Null)
}

fn arr_or_empty<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    match get(v, k) {
        Some(Value::Array(a)) => a,
        _ => &[],
    }
}

fn arr_req<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    match get(v, k) {
        Some(Value::Array(a)) => a,
        _ => panic!("compile: {} is not iterable", k),
    }
}

fn child<'a>(v: &'a Value, k: &str) -> &'a Value {
    get(v, k).unwrap_or(&Value::Null)
}

fn str_field<'a>(v: &'a Value, k: &str) -> &'a str {
    get_str(v, k).unwrap_or("")
}

fn node_id(v: &Value) -> usize {
    v as *const Value as usize
}

fn bigint_digits_to_f64(digits: &[u32], base: u32) -> f64 {

    let mut limbs: Vec<u32> = vec![0];
    for &d in digits {
        let mut carry = d as u64;
        for limb in limbs.iter_mut() {
            let cur = (*limb as u64) * (base as u64) + carry;
            *limb = cur as u32;
            carry = cur >> 32;
        }
        while carry > 0 {
            limbs.push(carry as u32);
            carry >>= 32;
        }
    }
    while limbs.len() > 1 && *limbs.last().unwrap() == 0 {
        limbs.pop();
    }
    let top = *limbs.last().unwrap();
    if top == 0 {
        return 0.0;
    }
    let bit_len = (limbs.len() - 1) * 32 + (32 - top.leading_zeros() as usize);
    let bit = |i: usize| -> bool {
        let limb = i / 32;
        limb < limbs.len() && ((limbs[limb] >> (i % 32)) & 1) == 1
    };
    if bit_len <= 53 {
        let mut v: u64 = 0;
        for i in (0..bit_len).rev() {
            v = (v << 1) | (bit(i) as u64);
        }
        return v as f64;
    }

    let shift = bit_len - 53;
    let mut mant: u64 = 0;
    for i in (shift..bit_len).rev() {
        mant = (mant << 1) | (bit(i) as u64);
    }
    let guard = bit(shift - 1);
    let sticky = (0..shift - 1).any(|i| bit(i));
    if guard && (sticky || (mant & 1) == 1) {
        mant += 1;
        if mant >> 53 != 0 {

            mant >>= 1;
            return (mant as f64) * 2f64.powi((shift + 1) as i32);
        }
    }
    (mant as f64) * 2f64.powi(shift as i32)
}

fn js_number_parse(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    match t {
        "Infinity" | "+Infinity" => return f64::INFINITY,
        "-Infinity" => return f64::NEG_INFINITY,
        _ => {}
    }
    let bytes = t.as_bytes();

    if bytes.len() > 2 && bytes[0] == b'0' {
        let (base, digits_str): (u32, &str) = match bytes[1] {
            b'x' | b'X' => (16, &t[2..]),
            b'b' | b'B' => (2, &t[2..]),
            b'o' | b'O' => (8, &t[2..]),
            _ => (0, ""),
        };
        if base != 0 {
            if digits_str.is_empty() {
                return f64::NAN;
            }
            let mut digits = Vec::with_capacity(digits_str.len());
            for ch in digits_str.chars() {
                match ch.to_digit(base) {
                    Some(d) => digits.push(d),
                    None => return f64::NAN,
                }
            }
            return bigint_digits_to_f64(&digits, base);
        }
    }

    let mut i = 0usize;
    if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
        i += 1;
    }
    let int_start = i;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
    }
    let int_digits = i - int_start;
    let mut frac_digits = 0usize;
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let fs = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        frac_digits = i - fs;
    }
    if int_digits == 0 && frac_digits == 0 {
        return f64::NAN;
    }
    if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
        i += 1;
        if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
            i += 1;
        }
        let es = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == es {
            return f64::NAN;
        }
    }
    if i != bytes.len() {
        return f64::NAN;
    }

    t.parse::<f64>().unwrap_or(f64::NAN)
}

pub fn parse_number_literal(value: &Value) -> f64 {
    parse_number_literal_str(&js_string(value))
}

pub fn parse_number_literal_str(value: &str) -> f64 {
    let s: String = value.chars().filter(|&c| c != '_').collect();

    if let Some(rest) = s.strip_prefix("0x").or_else(|| s.strip_prefix("0X")) {
        if let Some(v) = parse_hex_float(rest) {
            return v;
        }
    }

    if let Some(rest) = s.strip_prefix("0b").or_else(|| s.strip_prefix("0B")) {
        if !rest.is_empty() && rest.bytes().all(|b| b == b'0' || b == b'1') {
            let digits: Vec<u32> = rest.bytes().map(|b| (b - b'0') as u32).collect();
            return bigint_digits_to_f64(&digits, 2);
        }
    }
    let v = js_number_parse(&s);
    if v.is_nan() {
        0.0
    } else {
        v
    }
}

fn parse_hex_float(rest: &str) -> Option<f64> {
    let bytes = rest.as_bytes();
    let mut i = 0usize;
    while i < bytes.len() && (bytes[i] as char).is_ascii_hexdigit() {
        i += 1;
    }
    if i == 0 {
        return None;
    }
    let int_part = &rest[..i];
    let mut frac_part: Option<&str> = None;
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        let fs = i;
        while i < bytes.len() && (bytes[i] as char).is_ascii_hexdigit() {
            i += 1;
        }
        frac_part = Some(&rest[fs..i]);
    }
    let mut exp_part: Option<&str> = None;
    if i < bytes.len() && (bytes[i] == b'p' || bytes[i] == b'P') {
        i += 1;
        let es = i;
        if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
            i += 1;
        }
        let ds = i;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
        }
        if i == ds {
            return None;
        }
        exp_part = Some(&rest[es..i]);
    }
    if i != bytes.len() {
        return None;
    }
    let digits: Vec<u32> = int_part
        .chars()
        .map(|c| c.to_digit(16).unwrap())
        .collect();
    let mut v = bigint_digits_to_f64(&digits, 16);
    if let Some(frac_str) = frac_part {
        if !frac_str.is_empty() {
            let mut frac = 0.0f64;
            let mut scale = 1.0f64;
            for ch in frac_str.chars() {
                scale /= 16.0;
                frac += (ch.to_digit(16).unwrap() as f64) * scale;
            }
            v += frac;
        }
    }
    if let Some(exp_str) = exp_part {

        let e = js_number_parse(exp_str);
        v *= 2f64.powf(e);
    }
    Some(v)
}

struct CaptureScope {
    parent: Option<usize>,

    vars: FastMap<String, (usize, i64)>,
}

struct CaptureAnalyzer {
    captured: FastSet<usize>,
    scopes: Vec<CaptureScope>,
}

impl CaptureAnalyzer {
    fn child_scope(&mut self, parent: Option<usize>) -> usize {
        self.scopes.push(CaptureScope {
            parent,
            vars: FastMap::default(),
        });
        self.scopes.len() - 1
    }

    fn analyze_block(&mut self, stmts: &[Value], scope: usize, depth: i64) {
        let inner = self.child_scope(Some(scope));
        for stmt in stmts {
            self.analyze_stmt(stmt, inner, depth);
        }
    }

    fn ref_(&mut self, name: &str, scope: usize, depth: i64) {
        let mut sc = Some(scope);
        while let Some(idx) = sc {
            if let Some(&(key, decl_depth)) = self.scopes[idx].vars.get(name) {
                if decl_depth < depth {
                    self.captured.insert(key);
                }
                return;
            }
            sc = self.scopes[idx].parent;
        }
    }

    fn analyze_type(&mut self, t: &Value, scope: usize, depth: i64) {

        match t {
            Value::Object(map) => {
                if type_of(t) == "TypeofType" {
                    if let Some(expr) = get(t, "expression") {
                        self.analyze_expr(expr, scope, depth);
                    }
                }
                for (k, v) in map.iter() {
                    if k == "loc" || k == "expression" {
                        continue;
                    }
                    match v {
                        Value::Array(items) => {
                            for item in items {
                                self.analyze_type(item, scope, depth);
                            }
                        }
                        Value::Object(_) => self.analyze_type(v, scope, depth),
                        _ => {}
                    }
                }
            }
            Value::Array(items) => {

                for item in items {
                    match item {
                        Value::Array(sub) => {
                            for sub_item in sub {
                                self.analyze_type(sub_item, scope, depth);
                            }
                        }
                        Value::Object(_) => self.analyze_type(item, scope, depth),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }

    fn analyze_function(&mut self, node: &Value, scope: usize, depth: i64, is_method: bool) {
        let inner = self.child_scope(Some(scope));
        if is_method {
            self.scopes[inner]
                .vars
                .insert("self".to_string(), (node_id(node), depth + 1));
        }
        for p in arr_or_empty(node, "params") {
            if let Some(ann) = get(p, "typeAnnotation") {
                if truthy(Some(ann)) {
                    self.analyze_type(ann, scope, depth);
                }
            }
            if truthy(get(p, "variadic")) || str_field(p, "name") == "..." {
                continue;
            }
            self.scopes[inner].vars.insert(
                str_field(p, "name").to_string(),
                (node_id(p), depth + 1),
            );
        }
        if let Some(rt) = get(node, "returnType") {
            if truthy(Some(rt)) {
                self.analyze_type(rt, scope, depth);
            }
        }
        let body = arr_or_empty(node, "body");
        self.analyze_block(body, inner, depth + 1);
    }

    fn analyze_expr(&mut self, node: &Value, scope: usize, depth: i64) {

        let map = match node {
            Value::Object(map) => map,
            Value::Array(items) => {

                for item in items {
                    match item {
                        Value::Array(sub) => {
                            for sub_item in sub {
                                self.analyze_expr(sub_item, scope, depth);
                            }
                        }
                        Value::Object(_) => {
                            if get(item, "type").map(|t| t.is_string()).unwrap_or(false) {
                                self.analyze_expr(item, scope, depth);
                            }
                        }
                        _ => {}
                    }
                }
                return;
            }
            _ => return,
        };
        match type_of(node) {
            "Identifier" => {
                self.ref_(str_field(node, "name"), scope, depth);
            }
            "FunctionExpression" => {
                self.analyze_function(node, scope, depth, false);
            }
            "TableConstructor" => {
                for f in arr_req(node, "fields") {
                    if str_field(f, "kind") == "index" {
                        self.analyze_expr(child(f, "index"), scope, depth);
                    }
                    self.analyze_expr(child(f, "value"), scope, depth);
                }
            }
            "StringInterpolation" => {
                for part in arr_req(node, "parts") {
                    if !part.is_string() {
                        self.analyze_expr(part, scope, depth);
                    }
                }
            }
            "TypeAssertion" => {
                self.analyze_expr(child(node, "expression"), scope, depth);
                self.analyze_type(child(node, "assertedType"), scope, depth);
            }
            _ => {
                for (k, v) in map.iter() {
                    if k == "loc" {
                        continue;
                    }
                    match v {
                        Value::Array(items) => {
                            for item in items {
                                self.analyze_expr(item, scope, depth);
                            }
                        }
                        Value::Object(_) => {
                            if get(v, "type").map(|t| t.is_string()).unwrap_or(false) {
                                self.analyze_expr(v, scope, depth);
                            }
                        }
                        _ => {}
                    }
                }
            }
        }
    }

    fn analyze_var(&mut self, node: &Value, scope: usize, depth: i64) {
        if type_of(node) == "Identifier" {
            self.ref_(str_field(node, "name"), scope, depth);
        } else {
            self.analyze_expr(node, scope, depth);
        }
    }

    fn analyze_stmt(&mut self, node: &Value, scope: usize, depth: i64) {
        match type_of(node) {
            "AssignmentStatement" => {
                for v in arr_req(node, "values") {
                    self.analyze_expr(v, scope, depth);
                }
                for v in arr_req(node, "vars") {
                    self.analyze_var(v, scope, depth);
                }
            }
            "CompoundAssignmentStatement" => {
                self.analyze_var(child(node, "var"), scope, depth);
                self.analyze_expr(child(node, "value"), scope, depth);
            }
            "FunctionCallStatement" => {
                self.analyze_expr(child(node, "call"), scope, depth);
            }
            "DoStatement" => {
                self.analyze_block(arr_or_empty(node, "body"), scope, depth);
            }
            "WhileStatement" => {
                self.analyze_expr(child(node, "condition"), scope, depth);
                self.analyze_block(arr_or_empty(node, "body"), scope, depth);
            }
            "RepeatStatement" => {
                let inner = self.child_scope(Some(scope));
                for s in arr_or_empty(node, "body") {
                    self.analyze_stmt(s, inner, depth);
                }
                self.analyze_expr(child(node, "condition"), inner, depth);
            }
            "IfStatement" => {
                self.analyze_expr(child(node, "condition"), scope, depth);
                self.analyze_block(arr_or_empty(node, "thenBody"), scope, depth);
                for c in arr_or_empty(node, "elseifClauses") {
                    self.analyze_expr(child(c, "condition"), scope, depth);
                    self.analyze_block(arr_or_empty(c, "body"), scope, depth);
                }
                if truthy(get(node, "elseBody")) {
                    self.analyze_block(arr_or_empty(node, "elseBody"), scope, depth);
                }
            }
            "ForNumericStatement" => {
                self.analyze_expr(child(node, "start"), scope, depth);
                self.analyze_expr(child(node, "end"), scope, depth);
                if truthy(get(node, "step")) {
                    self.analyze_expr(child(node, "step"), scope, depth);
                }
                let inner = self.child_scope(Some(scope));
                let var = child(node, "var");
                self.scopes[inner].vars.insert(
                    str_field(var, "name").to_string(),
                    (node_id(var), depth),
                );
                self.analyze_block(arr_or_empty(node, "body"), inner, depth);
            }
            "ForInStatement" => {
                for e in arr_req(node, "iter") {
                    self.analyze_expr(e, scope, depth);
                }
                let inner = self.child_scope(Some(scope));
                for v in arr_req(node, "vars") {
                    self.scopes[inner].vars.insert(
                        str_field(v, "name").to_string(),
                        (node_id(v), depth),
                    );
                }
                self.analyze_block(arr_or_empty(node, "body"), inner, depth);
            }
            "FunctionStatement" => {
                let name = child(node, "name");
                self.analyze_var(child(name, "base"), scope, depth);
                let is_method = truthy(get(name, "method"));
                self.analyze_function(node, scope, depth, is_method);
            }
            "LocalFunctionStatement" => {
                self.scopes[scope].vars.insert(
                    str_field(node, "name").to_string(),
                    (node_id(node), depth),
                );
                self.analyze_function(node, scope, depth, false);
            }
            "LocalStatement" => {
                for v in arr_or_empty(node, "values") {
                    self.analyze_expr(v, scope, depth);
                }
                for v in arr_req(node, "vars") {
                    if let Some(t) = get(v, "type") {
                        if truthy(Some(t)) {
                            self.analyze_type(t, scope, depth);
                        }
                    }
                    self.scopes[scope].vars.insert(
                        str_field(v, "name").to_string(),
                        (node_id(v), depth),
                    );
                }
            }
            "TypeStatement" | "ExportTypeStatement" => {
                self.analyze_type(child(node, "value"), scope, depth);
            }
            "TypeFunctionStatement" | "ExportTypeFunctionStatement" => {
                self.analyze_function(node, scope, depth, false);
            }
            "ReturnStatement" => {
                for v in arr_or_empty(node, "values") {
                    self.analyze_expr(v, scope, depth);
                }
            }
            _ => {}
        }
    }
}

fn analyze_captures(ast: &Value) -> FastSet<usize> {
    let mut analyzer = CaptureAnalyzer {
        captured: FastSet::default(),
        scopes: Vec::new(),
    };
    let root = analyzer.child_scope(None);
    let body = arr_or_empty(ast, "body");
    analyzer.analyze_block(body, root, 0);
    analyzer.captured
}

fn is_boolean_valued(node: &Value) -> bool {
    let mut node = node;
    while type_of(node) == "ParenExpression" || type_of(node) == "TypeAssertion" {
        node = child(node, "expression");
    }
    match type_of(node) {
        "BooleanLiteral" => true,
        "UnaryExpression" => str_field(node, "operator") == "not",
        "BinaryExpression" => {
            let op = str_field(node, "operator");
            if matches!(op, "==" | "~=" | "<" | ">" | "<=" | ">=") {
                return true;
            }
            if op == "and" || op == "or" {
                return is_boolean_valued(child(node, "left"))
                    && is_boolean_valued(child(node, "right"));
            }
            false
        }
        _ => false,
    }
}

fn direct_assign_safe(node: &Value) -> bool {
    match type_of(node) {
        "NilLiteral" | "BooleanLiteral" | "NumberLiteral" | "StringLiteral"
        | "Identifier" | "VarargExpression" | "UnaryExpression"
        | "IndexExpression" | "MemberExpression" | "CallExpression"
        | "MethodCallExpression" | "FunctionExpression" | "StringInterpolation" => true,
        "ParenExpression" | "TypeAssertion" => direct_assign_safe(child(node, "expression")),
        "BinaryExpression" => {
            let op = str_field(node, "operator");
            op != "and" && op != "or"
        }
        _ => false,
    }
}

#[derive(Clone, Copy)]
struct Binding {
    reg: i64,
    captured: bool,
}

struct LoopCtx {
    breaks: Vec<i64>,
    continues: Vec<i64>,
    continue_target: Option<i64>,
}

struct FuncCtx {
    parent: Option<usize>,
    k: Vec<Value>,
    k_index: FastMap<String, i64>,
    k_index_str: FastMap<String, i64>,
    k_index_num: FastMap<u64, i64>,
    k_null: Option<i64>,
    k_true: Option<i64>,
    k_false: Option<i64>,
    code: Vec<i64>,
    protos: Vec<Value>,
    upvalues: Vec<(i64, i64)>,
    upvalue_by_name: FastMap<String, i64>,

    scopes: Vec<FastMap<String, Binding>>,

    used: Vec<bool>,
    max_regs: i64,
    n_params: i64,
    is_vararg: bool,
    uses_vararg: bool,
    loops: Vec<LoopCtx>,
}

impl FuncCtx {
    fn new(parent: Option<usize>) -> Self {
        FuncCtx {
            parent,
            k: Vec::new(),
            k_index: FastMap::default(),
            k_index_str: FastMap::default(),
            k_index_num: FastMap::default(),
            k_null: None,
            k_true: None,
            k_false: None,
            code: Vec::new(),
            protos: Vec::new(),
            upvalues: Vec::new(),
            upvalue_by_name: FastMap::default(),
            scopes: Vec::new(),
            used: Vec::new(),
            max_regs: 0,
            n_params: 0,
            is_vararg: false,
            uses_vararg: false,
            loops: Vec::new(),
        }
    }
}

enum Resolved {
    Local(Binding),
    Upvalue(i64),
    Global,
}

#[derive(Clone, Copy)]
struct Rk {
    rk: i64,
    reg: Option<i64>,
    temp: bool,
}

enum Prepared {
    Name,
    Table {
        obj: i64,
        key_rk: i64,
        key_temp: Option<Rk>,
    },
}

struct Compiler {
    ctxs: Vec<FuncCtx>,
    captured: FastSet<usize>,
}

impl Compiler {
    fn emit(&mut self, ctx: usize, op: i64, a: i64, b: i64, c: i64) -> i64 {
        let f = &mut self.ctxs[ctx];
        if op == RegOp::VARARG {
            f.uses_vararg = true;
        }
        f.code.push(op);
        f.code.push(a);
        f.code.push(b);
        f.code.push(c);
        (f.code.len() / 4 - 1) as i64
    }

    fn pc(&self, ctx: usize) -> i64 {
        (self.ctxs[ctx].code.len() / 4) as i64
    }

    fn patch_c(&mut self, ctx: usize, idx: i64, value: i64) {
        self.ctxs[ctx].code[(idx * 4 + 3) as usize] = value;
    }

    fn patch_jump_to_here(&mut self, ctx: usize, idx: i64) {
        let here = self.pc(ctx);
        self.patch_c(ctx, idx, here - (idx + 1));
    }

    fn patch_jumps_to_here(&mut self, ctx: usize, idxs: &[i64]) {
        for &i in idxs {
            self.patch_jump_to_here(ctx, i);
        }
    }

    fn const_index(&mut self, ctx: usize, value: Value) -> i64 {

        match value {
            Value::Null => {
                let f = &mut self.ctxs[ctx];
                if let Some(idx) = f.k_null {
                    return idx;
                }
                let idx = f.k.len() as i64;
                f.k.push(Value::Null);
                f.k_null = Some(idx);
                idx
            }
            Value::Bool(b) => {
                let f = &mut self.ctxs[ctx];
                let slot = if b { &mut f.k_true } else { &mut f.k_false };
                if let Some(idx) = *slot {
                    return idx;
                }
                let idx = f.k.len() as i64;
                f.k.push(Value::Bool(b));
                let slot = if b { &mut f.k_true } else { &mut f.k_false };
                *slot = Some(idx);
                idx
            }
            Value::String(s) => self.const_index_string(ctx, s),
            other => {
                let key = match &other {
                    Value::Number(n) => {
                        format!("number:{}", js_number_to_string(n.as_f64().unwrap_or(0.0)))
                    }
                    _ => format!("object:{}", js_string(&other)),
                };
                self.const_index_keyed(ctx, key, other)
            }
        }
    }

    fn const_index_string(&mut self, ctx: usize, s: String) -> i64 {
        let f = &mut self.ctxs[ctx];
        if let Some(&idx) = f.k_index_str.get(&s) {
            return idx;
        }
        let idx = f.k.len() as i64;
        f.k.push(Value::String(s.clone()));
        f.k_index_str.insert(s, idx);
        idx
    }

    fn const_index_keyed(&mut self, ctx: usize, key: String, value: Value) -> i64 {
        let f = &mut self.ctxs[ctx];
        if let Some(&idx) = f.k_index.get(&key) {
            return idx;
        }
        let idx = f.k.len() as i64;
        f.k.push(value);
        f.k_index.insert(key, idx);
        idx
    }

    fn const_index_num(&mut self, ctx: usize, n: f64) -> i64 {

        let bits = if n == 0.0 {
            0
        } else if n.is_nan() {
            u64::MAX
        } else {
            n.to_bits()
        };
        let f = &mut self.ctxs[ctx];
        if let Some(&idx) = f.k_index_num.get(&bits) {
            return idx;
        }
        let idx = f.k.len() as i64;
        f.k.push(num_value(n));
        f.k_index_num.insert(bits, idx);
        idx
    }

    fn const_index_str(&mut self, ctx: usize, s: &str) -> i64 {
        let f = &mut self.ctxs[ctx];
        if let Some(&idx) = f.k_index_str.get(s) {
            return idx;
        }
        let idx = f.k.len() as i64;
        f.k.push(Value::String(s.to_string()));
        f.k_index_str.insert(s.to_string(), idx);
        idx
    }

    fn alloc(&mut self, ctx: usize) -> i64 {
        let f = &mut self.ctxs[ctx];
        let mut r = 0usize;
        while r < f.used.len() && f.used[r] {
            r += 1;
        }
        if r == f.used.len() {
            f.used.push(true);
        } else {
            f.used[r] = true;
        }
        let r = r as i64;
        if r + 1 > f.max_regs {
            f.max_regs = r + 1;
        }
        r
    }

    fn alloc_block_counted(&mut self, ctx: usize, n: i64, counted: i64) -> i64 {
        let f = &mut self.ctxs[ctx];
        let n = n.max(0) as usize;
        let mut base = 0usize;
        loop {
            let mut ok = true;
            for i in 0..n {
                if base + i < f.used.len() && f.used[base + i] {
                    ok = false;
                    break;
                }
            }
            if ok {
                break;
            }
            base += 1;
        }
        if base + n > f.used.len() {
            f.used.resize(base + n, false);
        }
        for i in 0..n {
            f.used[base + i] = true;
        }
        let base = base as i64;
        if base + counted > f.max_regs {
            f.max_regs = base + counted;
        }
        base
    }

    fn alloc_block(&mut self, ctx: usize, n: i64) -> i64 {
        self.alloc_block_counted(ctx, n, n)
    }

    fn free(&mut self, ctx: usize, r: i64) {
        if r >= 0 && (r as usize) < self.ctxs[ctx].used.len() {
            self.ctxs[ctx].used[r as usize] = false;
        }
    }

    fn free_block(&mut self, ctx: usize, base: i64, n: i64) {
        for i in 0..n {
            self.free(ctx, base + i);
        }
    }

    fn reserve(&mut self, ctx: usize, r: i64) {
        let f = &mut self.ctxs[ctx];
        if r >= 0 {
            if (r as usize) >= f.used.len() {
                f.used.resize(r as usize + 1, false);
            }
            f.used[r as usize] = true;
        }
        if r + 1 > f.max_regs {
            f.max_regs = r + 1;
        }
    }

    fn push_scope(&mut self, ctx: usize) {
        self.ctxs[ctx].scopes.push(FastMap::default());
    }

    fn pop_scope(&mut self, ctx: usize) {
        let scope = self.ctxs[ctx].scopes.pop().unwrap_or_default();
        for (_, binding) in scope {
            self.free(ctx, binding.reg);
        }
    }

    fn declare(&mut self, ctx: usize, name: &str, reg: i64, captured: bool) -> Binding {
        let binding = Binding { reg, captured };
        let scope = self.ctxs[ctx].scopes.last_mut().expect("declare: no scope");
        if let Some(slot) = scope.get_mut(name) {
            *slot = binding;
        } else {
            scope.insert(name.to_string(), binding);
        }
        binding
    }

    fn lookup_local(&self, ctx: usize, name: &str) -> Option<Binding> {
        for scope in self.ctxs[ctx].scopes.iter().rev() {
            if let Some(b) = scope.get(name) {
                return Some(*b);
            }
        }
        None
    }

    fn resolve(&mut self, ctx: usize, name: &str) -> Resolved {
        if let Some(local) = self.lookup_local(ctx, name) {
            return Resolved::Local(local);
        }
        if let Some(parent) = self.ctxs[ctx].parent {
            if let Some(parent_res) = self.resolve_for_upvalue(parent, name) {
                let f = &mut self.ctxs[ctx];
                if let Some(&idx) = f.upvalue_by_name.get(name) {
                    return Resolved::Upvalue(idx);
                }
                let idx = f.upvalues.len() as i64;
                f.upvalues.push(parent_res);
                f.upvalue_by_name.insert(name.to_string(), idx);
                return Resolved::Upvalue(idx);
            }
        }
        Resolved::Global
    }

    fn resolve_for_upvalue(&mut self, ctx: usize, name: &str) -> Option<(i64, i64)> {
        if let Some(local) = self.lookup_local(ctx, name) {
            return Some((0, local.reg));
        }
        if let Some(parent) = self.ctxs[ctx].parent {
            if let Some(parent_res) = self.resolve_for_upvalue(parent, name) {
                let f = &mut self.ctxs[ctx];
                if let Some(&idx) = f.upvalue_by_name.get(name) {
                    return Some((1, idx));
                }
                let idx = f.upvalues.len() as i64;
                f.upvalues.push(parent_res);
                f.upvalue_by_name.insert(name.to_string(), idx);
                return Some((1, idx));
            }
        }
        None
    }

    fn load_name(&mut self, ctx: usize, name: &str, target: i64) {
        match self.resolve(ctx, name) {
            Resolved::Local(binding) => {
                if binding.captured {
                    self.emit(ctx, RegOp::GETCELL, target, binding.reg, 0);
                } else if target != binding.reg {
                    self.emit(ctx, RegOp::MOVE, target, binding.reg, 0);
                }
            }
            Resolved::Upvalue(index) => {

                self.emit(ctx, RegOp::GETUPVAL, target, index, 0);
            }
            Resolved::Global => {
                let k = self.const_index_str(ctx, name);
                self.emit(ctx, RegOp::GETGLOBAL, target, k, 0);
            }
        }
    }

    fn store_name(&mut self, ctx: usize, name: &str, value_reg: i64) {
        match self.resolve(ctx, name) {
            Resolved::Local(binding) => {
                if binding.captured {
                    self.emit(ctx, RegOp::SETCELL, binding.reg, value_reg, 0);
                } else if value_reg != binding.reg {
                    self.emit(ctx, RegOp::MOVE, binding.reg, value_reg, 0);
                }
            }
            Resolved::Upvalue(index) => {
                self.emit(ctx, RegOp::SETUPVAL, value_reg, index, 0);
            }
            Resolved::Global => {
                let k = self.const_index_str(ctx, name);
                self.emit(ctx, RegOp::SETGLOBAL, value_reg, k, 0);
            }
        }
    }

    fn rk_operand(&mut self, ctx: usize, node: &Value) -> Option<i64> {
        match type_of(node) {
            "NumberLiteral" => {
                let v = parse_number_literal(child(node, "value"));
                Some(RK_OFFSET + self.const_index_num(ctx, v))
            }
            "StringLiteral" => {
                let v = child(node, "value").clone();
                Some(RK_OFFSET + self.const_index(ctx, v))
            }
            "BooleanLiteral" => {
                let v = child(node, "value").clone();
                Some(RK_OFFSET + self.const_index(ctx, v))
            }
            "NilLiteral" => Some(RK_OFFSET + self.const_index(ctx, Value::Null)),
            _ => None,
        }
    }

    fn expr_rk(&mut self, ctx: usize, node: &Value) -> Rk {
        if let Some(rk) = self.rk_operand(ctx, node) {
            return Rk {
                rk,
                reg: None,
                temp: false,
            };
        }
        if type_of(node) == "Identifier" {
            if let Some(binding) = self.lookup_local(ctx, str_field(node, "name")) {
                if !binding.captured {
                    return Rk {
                        rk: binding.reg,
                        reg: Some(binding.reg),
                        temp: false,
                    };
                }
            }
        }
        let reg = self.alloc(ctx);
        self.compile_expr(ctx, node, reg);
        Rk {
            rk: reg,
            reg: Some(reg),
            temp: true,
        }
    }

    fn object_reg(&mut self, ctx: usize, node: &Value) -> (i64, bool) {
        if type_of(node) == "Identifier" {
            if let Some(binding) = self.lookup_local(ctx, str_field(node, "name")) {
                if !binding.captured {
                    return (binding.reg, false);
                }
            }
        }
        let reg = self.alloc(ctx);
        self.compile_expr(ctx, node, reg);
        (reg, true)
    }

    fn free_rk(&mut self, ctx: usize, o: &Rk) {
        if o.temp {
            if let Some(reg) = o.reg {
                self.free(ctx, reg);
            }
        }
    }

    fn compile_expr_list_to_base(
        &mut self,
        ctx: usize,
        values: &[Value],
        base: i64,
        want_count: i64,
        open_ended: bool,
    ) -> bool {
        let mut open = false;
        for (i, value) in values.iter().enumerate() {
            let i = i as i64;
            let is_last = i as usize == values.len() - 1;
            let vt = type_of(value);
            let is_multi = vt == "CallExpression"
                || vt == "MethodCallExpression"
                || vt == "VarargExpression";
            if is_last && is_multi {
                if open_ended {
                    let n = self.compile_multi_at(ctx, value, base + i);
                    if n < 0 {
                        open = true;
                    }
                } else {
                    let want = (want_count - i).max(0);
                    if vt == "VarargExpression" {
                        self.emit(ctx, RegOp::VARARG, base + i, want + 1, 0);
                    } else if want == 0 {
                        let tmp = self.alloc(ctx);
                        self.compile_call_to_base(ctx, value, tmp, -1);
                        self.free(ctx, tmp);
                    } else {
                        self.compile_call_to_base(ctx, value, base + i, want);
                    }
                }
            } else {
                self.compile_expr(ctx, value, base + i);
            }
        }
        if !open {
            let last_multi = values.last().map(|v| {
                let vt = type_of(v);
                vt == "CallExpression" || vt == "MethodCallExpression" || vt == "VarargExpression"
            }).unwrap_or(false);
            if !last_multi {
                let mut j = values.len() as i64;
                while j < want_count {
                    self.emit(ctx, RegOp::LOADNIL, base + j, 1, 0);
                    j += 1;
                }
            }
        }
        open
    }

    fn compile_multi(&mut self, ctx: usize, node: &Value, base: i64) -> i64 {
        match type_of(node) {
            "VarargExpression" => {
                self.emit(ctx, RegOp::VARARG, base, 0, 0);
                -1
            }
            "CallExpression" | "MethodCallExpression" => self.compile_multi_at(ctx, node, base),
            _ => {
                self.compile_expr(ctx, node, base);
                1
            }
        }
    }

    fn deferrable_callee(&self, ctx: usize, node: &Value) -> bool {
        if type_of(node) != "CallExpression" {
            return false;
        }
        let callee = child(node, "callee");
        if type_of(callee) != "Identifier" {
            return false;
        }
        match self.lookup_local(ctx, str_field(callee, "name")) {
            Some(binding) => !binding.captured,
            None => false,
        }
    }

    fn compile_call_to_base(
        &mut self,
        ctx: usize,
        node: &Value,
        result_base: i64,
        n_results: i64,
    ) -> i64 {
        let is_method = type_of(node) == "MethodCallExpression";
        let args = arr_req(node, "args");
        let arg_count = args.len() as i64 + if is_method { 1 } else { 0 };
        let base = self.alloc_block_counted(ctx, arg_count + 64, arg_count + 1);
        let defer_callee = self.deferrable_callee(ctx, node);
        if is_method {

            self.compile_expr(ctx, child(node, "object"), base + 1);
        } else if !defer_callee {
            self.compile_expr(ctx, child(node, "callee"), base);
        }
        let args_base = base + 1 + if is_method { 1 } else { 0 };
        let mut open = false;
        for (i, arg) in args.iter().enumerate() {
            let is_last = i == args.len() - 1;
            let at = type_of(arg);
            if is_last
                && (at == "CallExpression"
                    || at == "MethodCallExpression"
                    || at == "VarargExpression")
            {
                let n = self.compile_multi(ctx, arg, args_base + i as i64);
                if n < 0 {
                    open = true;
                }
            } else {
                self.compile_expr(ctx, arg, args_base + i as i64);
            }
        }
        if defer_callee {
            self.compile_expr(ctx, child(node, "callee"), base);
        }
        if is_method {
            let k = self.const_index_str(ctx, str_field(node, "method"));
            self.emit(ctx, RegOp::SELF, base, base + 1, RK_OFFSET + k);
        }
        let nargs = if open { 0 } else { arg_count + 1 };
        self.emit(
            ctx,
            RegOp::CALL,
            base,
            nargs,
            if n_results == 0 { 0 } else { n_results + 1 },
        );

        let move_count = if n_results <= 0 { 0 } else { n_results };
        if result_base != base {
            if n_results == 0 {

                panic!("internal: open call result must stay at base");
            }
            for i in 0..move_count {
                if result_base + i != base + i {
                    self.emit(ctx, RegOp::MOVE, result_base + i, base + i, 0);
                }
            }
        }
        self.free_block(ctx, base, arg_count + 64);
        base
    }

    fn compile_expr(&mut self, ctx: usize, node: &Value, target: i64) {
        match type_of(node) {
            "NilLiteral" => {
                self.emit(ctx, RegOp::LOADNIL, target, 1, 0);
            }
            "BooleanLiteral" => {
                let v = if truthy(get(node, "value")) { 1 } else { 0 };
                self.emit(ctx, RegOp::LOADBOOL, target, v, 0);
            }
            "NumberLiteral" => {
                let v = parse_number_literal(child(node, "value"));
                let k = self.const_index_num(ctx, v);
                self.emit(ctx, RegOp::LOADK, target, k, 0);
            }
            "StringLiteral" => {
                let v = child(node, "value").clone();
                let k = self.const_index(ctx, v);
                self.emit(ctx, RegOp::LOADK, target, k, 0);
            }
            "Identifier" => {
                self.load_name(ctx, str_field(node, "name"), target);
            }
            "VarargExpression" => {
                self.emit(ctx, RegOp::VARARG, target, 2, 0);
            }
            "ParenExpression" | "TypeAssertion" => {
                self.compile_expr(ctx, child(node, "expression"), target);
            }
            "UnaryExpression" => {
                let operator = str_field(node, "operator");
                if operator == "~" {
                    self.compile_helper_call(ctx, "_bn4p8hw3", &[child(node, "argument")], target);
                    return;
                }
                let op = match operator {
                    "-" => RegOp::UNM,
                    "not" => RegOp::NOT,
                    "#" => RegOp::LEN,
                    _ => panic!("compile: unknown unary {}", operator),
                };
                let a = self.expr_rk(ctx, child(node, "argument"));

                if a.rk >= RK_OFFSET {
                    let reg = self.alloc(ctx);
                    self.compile_expr(ctx, child(node, "argument"), reg);
                    self.emit(ctx, op, target, reg, 0);
                    self.free(ctx, reg);
                } else {
                    self.emit(ctx, op, target, a.reg.unwrap_or(0), 0);
                    self.free_rk(ctx, &a);
                }
            }
            "BinaryExpression" => {
                self.compile_binary(ctx, node, target);
            }
            "CallExpression" | "MethodCallExpression" => {
                self.compile_call_to_base(ctx, node, target, 1);
            }
            "IndexExpression" => {
                let (obj_reg, obj_temp) = self.object_reg(ctx, child(node, "object"));
                let key = self.expr_rk(ctx, child(node, "index"));
                self.emit(ctx, RegOp::GETTABLE, target, obj_reg, key.rk);
                self.free_rk(ctx, &key);
                if obj_temp {
                    self.free(ctx, obj_reg);
                }
            }
            "MemberExpression" => {
                let (obj_reg, obj_temp) = self.object_reg(ctx, child(node, "object"));
                let k = self.const_index_str(ctx, str_field(node, "property"));
                self.emit(ctx, RegOp::GETTABLE, target, obj_reg, RK_OFFSET + k);
                if obj_temp {
                    self.free(ctx, obj_reg);
                }
            }
            "TableConstructor" => {
                self.compile_table(ctx, node, target);
            }
            "FunctionExpression" => {
                let proto = self.compile_function(ctx, node, false);
                let proto_idx = self.ctxs[ctx].protos.len() as i64;
                self.ctxs[ctx].protos.push(proto);
                self.emit(ctx, RegOp::CLOSURE, target, proto_idx, 0);
            }
            "IfElseExpression" => {
                let mut end_jumps: Vec<i64> = Vec::new();
                let clauses = arr_or_empty(node, "elseifClauses");

                let jump_else = self.compile_condition_jump_false(ctx, child(node, "condition"));
                self.compile_expr(ctx, child(node, "thenExp"), target);
                end_jumps.push(self.emit(ctx, RegOp::JMP, 0, 0, 0));
                self.patch_jumps_to_here(ctx, &jump_else);
                for clause in clauses {
                    let j = self.compile_condition_jump_false(ctx, child(clause, "condition"));
                    self.compile_expr(ctx, child(clause, "value"), target);
                    end_jumps.push(self.emit(ctx, RegOp::JMP, 0, 0, 0));
                    self.patch_jumps_to_here(ctx, &j);
                }
                self.compile_expr(ctx, child(node, "elseExp"), target);
                self.patch_jumps_to_here(ctx, &end_jumps);
            }
            "StringInterpolation" => {
                let parts = arr_req(node, "parts");
                if parts.is_empty() {
                    let k = self.const_index_str(ctx, "");
                    self.emit(ctx, RegOp::LOADK, target, k, 0);
                    return;
                }
                let base = self.alloc_block(ctx, parts.len() as i64);
                for (i, part) in parts.iter().enumerate() {
                    let slot = base + i as i64;
                    if let Value::String(s) = part {
                        let k = self.const_index_str(ctx, s);
                        self.emit(ctx, RegOp::LOADK, slot, k, 0);
                    } else if type_of(part) == "StringLiteral" {
                        self.compile_expr(ctx, part, slot);
                    } else {
                        self.compile_helper_call(ctx, "_ts5q8mw3", &[part], slot);
                    }
                }
                if parts.len() == 1 {
                    if target != base {
                        self.emit(ctx, RegOp::MOVE, target, base, 0);
                    }
                } else {
                    self.emit(ctx, RegOp::CONCAT, target, base, base + parts.len() as i64 - 1);
                }
                self.free_block(ctx, base, parts.len() as i64);
            }
            other => {
                panic!("compile: unknown expression {}", other);
            }
        }
    }

    fn compile_helper_call(&mut self, ctx: usize, name: &str, arg_nodes: &[&Value], target: i64) {
        let base = self.alloc_block(ctx, arg_nodes.len() as i64 + 1);
        let k = self.const_index_str(ctx, name);
        self.emit(ctx, RegOp::GETGLOBAL, base, k, 0);
        for (i, a) in arg_nodes.iter().enumerate() {
            self.compile_expr(ctx, a, base + 1 + i as i64);
        }
        self.emit(ctx, RegOp::CALL, base, arg_nodes.len() as i64 + 1, 2);
        if target != base {
            self.emit(ctx, RegOp::MOVE, target, base, 0);
        }
        self.free_block(ctx, base, arg_nodes.len() as i64 + 1);
    }

    fn compile_binary(&mut self, ctx: usize, node: &Value, target: i64) {
        let op = str_field(node, "operator");
        if op == "and" || op == "or" {

            if is_boolean_valued(child(node, "left")) {
                if op == "and" {
                    let jump_false =
                        self.compile_condition_jump_false(ctx, child(node, "left"));
                    self.compile_expr(ctx, child(node, "right"), target);
                    let jump_end = self.emit(ctx, RegOp::JMP, 0, 0, 0);
                    self.patch_jumps_to_here(ctx, &jump_false);
                    self.emit(ctx, RegOp::LOADBOOL, target, 0, 0);
                    self.patch_jump_to_here(ctx, jump_end);
                } else {
                    let jump_true = self.compile_condition_jump_true(ctx, child(node, "left"));
                    self.compile_expr(ctx, child(node, "right"), target);
                    let jump_end = self.emit(ctx, RegOp::JMP, 0, 0, 0);
                    self.patch_jumps_to_here(ctx, &jump_true);
                    self.emit(ctx, RegOp::LOADBOOL, target, 1, 0);
                    self.patch_jump_to_here(ctx, jump_end);
                }
                return;
            }
            self.compile_expr(ctx, child(node, "left"), target);

            self.emit(ctx, RegOp::TEST, target, if op == "and" { 1 } else { 0 }, 0);
            let jump_end = self.emit(ctx, RegOp::JMP, 0, 0, 0);
            self.compile_expr(ctx, child(node, "right"), target);
            self.patch_jump_to_here(ctx, jump_end);
            return;
        }
        if op == ".." {
            fn collect<'a>(n: &'a Value, out: &mut Vec<&'a Value>) {
                if type_of(n) == "BinaryExpression" && str_field(n, "operator") == ".." {
                    collect(child(n, "left"), out);
                    collect(child(n, "right"), out);
                } else {
                    out.push(n);
                }
            }
            let mut operands: Vec<&Value> = Vec::new();
            collect(node, &mut operands);
            let base = self.alloc_block(ctx, operands.len() as i64);
            for (i, o) in operands.iter().enumerate() {
                self.compile_expr(ctx, o, base + i as i64);
            }
            self.emit(ctx, RegOp::CONCAT, target, base, base + operands.len() as i64 - 1);
            self.free_block(ctx, base, operands.len() as i64);
            return;
        }
        let arith = match op {
            "+" => Some(RegOp::ADD),
            "-" => Some(RegOp::SUB),
            "*" => Some(RegOp::MUL),
            "/" => Some(RegOp::DIV),
            "%" => Some(RegOp::MOD),
            "^" => Some(RegOp::POW),
            "//" => Some(RegOp::IDIV),
            _ => None,
        };
        if let Some(arith) = arith {
            let left = self.expr_rk(ctx, child(node, "left"));
            let right = self.expr_rk(ctx, child(node, "right"));
            self.emit(ctx, arith, target, left.rk, right.rk);
            self.free_rk(ctx, &right);
            self.free_rk(ctx, &left);
            return;
        }
        let bitwise = match op {
            "&" => Some("_bq7x2kd9"),
            "|" => Some("_br3k9pw2"),
            "~" => Some("_bx9m4zq7"),
            "<<" => Some("_bs6w3kd8"),
            ">>" => Some("_bh2z9mq4"),
            _ => None,
        };
        if let Some(bitwise) = bitwise {
            self.compile_helper_call(
                ctx,
                bitwise,
                &[child(node, "left"), child(node, "right")],
                target,
            );
            return;
        }

        let cmp = match op {
            "==" => Some((RegOp::EQ, 0i64, false)),
            "~=" => Some((RegOp::EQ, 1, false)),
            "<" => Some((RegOp::LT, 0, false)),
            ">" => Some((RegOp::LT, 0, true)),
            "<=" => Some((RegOp::LE, 0, false)),
            ">=" => Some((RegOp::LE, 0, true)),
            _ => None,
        };
        if let Some((cmp_op, flag, swap)) = cmp {
            let (l_node, r_node) = if swap {
                (child(node, "right"), child(node, "left"))
            } else {
                (child(node, "left"), child(node, "right"))
            };
            let left = self.expr_rk(ctx, l_node);
            let right = self.expr_rk(ctx, r_node);
            self.emit(ctx, cmp_op, flag, left.rk, right.rk);
            self.free_rk(ctx, &right);
            self.free_rk(ctx, &left);
            let jump_false = self.emit(ctx, RegOp::JMP, 0, 0, 0);
            self.emit(ctx, RegOp::LOADBOOL, target, 1, 1);
            self.patch_jump_to_here(ctx, jump_false);
            self.emit(ctx, RegOp::LOADBOOL, target, 0, 0);
            return;
        }
        panic!("compile: unknown binary {}", op);
    }

    fn compile_binary_cur(
        &mut self,
        ctx: usize,
        operator: &str,
        right: &Value,
        target: i64,
        left_reg_override: i64,
    ) {
        let arith = match operator {
            "+" => Some(RegOp::ADD),
            "-" => Some(RegOp::SUB),
            "*" => Some(RegOp::MUL),
            "/" => Some(RegOp::DIV),
            "%" => Some(RegOp::MOD),
            "^" => Some(RegOp::POW),
            "//" => Some(RegOp::IDIV),
            _ => None,
        };
        if let Some(arith) = arith {
            let right_rk = self.expr_rk(ctx, right);
            self.emit(ctx, arith, target, left_reg_override, right_rk.rk);
            self.free_rk(ctx, &right_rk);
            return;
        }
        if operator == ".." {
            let base = self.alloc_block(ctx, 2);
            self.emit(ctx, RegOp::MOVE, base, left_reg_override, 0);
            self.compile_expr(ctx, right, base + 1);
            self.emit(ctx, RegOp::CONCAT, target, base, base + 1);
            self.free_block(ctx, base, 2);
            return;
        }

        let synth = {
            let mut left = Map::new();
            left.insert("type".to_string(), Value::String("Identifier".into()));
            left.insert("name".to_string(), Value::String("\0cur".into()));
            let mut node = Map::new();
            node.insert("type".to_string(), Value::String("BinaryExpression".into()));
            node.insert("operator".to_string(), Value::String(operator.into()));
            node.insert("left".to_string(), Value::Object(left));
            node.insert("right".to_string(), right.clone());
            Value::Object(node)
        };
        self.compile_binary(ctx, &synth, target);
    }

    fn compile_condition_jump_false(&mut self, ctx: usize, cond: &Value) -> Vec<i64> {
        self.compile_condition_jump(ctx, cond, false)
    }

    fn compile_condition_jump_true(&mut self, ctx: usize, cond: &Value) -> Vec<i64> {
        self.compile_condition_jump(ctx, cond, true)
    }

    fn compile_condition_jump(&mut self, ctx: usize, cond: &Value, jump_on_true: bool) -> Vec<i64> {
        let mut cond = cond;
        while type_of(cond) == "ParenExpression" || type_of(cond) == "TypeAssertion" {
            cond = child(cond, "expression");
        }
        if type_of(cond) == "BinaryExpression" {
            let operator = str_field(cond, "operator");
            if operator == "and" {
                if !jump_on_true {
                    let mut j1 = self.compile_condition_jump(ctx, child(cond, "left"), false);
                    let j2 = self.compile_condition_jump(ctx, child(cond, "right"), false);
                    j1.extend(j2);
                    return j1;
                }
                let j_false = self.compile_condition_jump(ctx, child(cond, "left"), false);
                let j_true = self.compile_condition_jump(ctx, child(cond, "right"), true);
                self.patch_jumps_to_here(ctx, &j_false);
                return j_true;
            }
            if operator == "or" {
                if jump_on_true {
                    let mut j1 = self.compile_condition_jump(ctx, child(cond, "left"), true);
                    let j2 = self.compile_condition_jump(ctx, child(cond, "right"), true);
                    j1.extend(j2);
                    return j1;
                }
                let j_true = self.compile_condition_jump(ctx, child(cond, "left"), true);
                let j_false = self.compile_condition_jump(ctx, child(cond, "right"), false);
                self.patch_jumps_to_here(ctx, &j_true);
                return j_false;
            }
            let cmp = match operator {
                "==" => Some((RegOp::EQ, 0i64, false)),
                "~=" => Some((RegOp::EQ, 1, false)),
                "<" => Some((RegOp::LT, 0, false)),
                ">" => Some((RegOp::LT, 0, true)),
                "<=" => Some((RegOp::LE, 0, false)),
                ">=" => Some((RegOp::LE, 0, true)),
                _ => None,
            };
            if let Some((cmp_op, flag, swap)) = cmp {
                let (l_node, r_node) = if swap {
                    (child(cond, "right"), child(cond, "left"))
                } else {
                    (child(cond, "left"), child(cond, "right"))
                };
                let left = self.expr_rk(ctx, l_node);
                let right = self.expr_rk(ctx, r_node);

                self.emit(
                    ctx,
                    cmp_op,
                    if jump_on_true { flag ^ 1 } else { flag },
                    left.rk,
                    right.rk,
                );
                self.free_rk(ctx, &right);
                self.free_rk(ctx, &left);
                return vec![self.emit(ctx, RegOp::JMP, 0, 0, 0)];
            }
        }
        if type_of(cond) == "UnaryExpression" && str_field(cond, "operator") == "not" {
            return self.compile_condition_jump(ctx, child(cond, "argument"), !jump_on_true);
        }
        if type_of(cond) == "Identifier" {
            if let Some(binding) = self.lookup_local(ctx, str_field(cond, "name")) {
                if !binding.captured {

                    self.emit(
                        ctx,
                        RegOp::TEST,
                        binding.reg,
                        if jump_on_true { 0 } else { 1 },
                        0,
                    );
                    return vec![self.emit(ctx, RegOp::JMP, 0, 0, 0)];
                }
            }
        }
        let reg = self.alloc(ctx);
        self.compile_expr(ctx, cond, reg);
        self.emit(ctx, RegOp::TEST, reg, if jump_on_true { 0 } else { 1 }, 0);
        self.free(ctx, reg);
        vec![self.emit(ctx, RegOp::JMP, 0, 0, 0)]
    }

    #[allow(unused_assignments)]
    fn compile_table(&mut self, ctx: usize, node: &Value, target: i64) {

        let table_reg = target;
        let target_was_used = target >= 0 && (target as usize) < self.ctxs[ctx].used.len() && self.ctxs[ctx].used[target as usize];
        if !target_was_used {
            self.reserve(ctx, target);
        }

        let fields = arr_or_empty(node, "fields");
        let array_fields = fields
            .iter()
            .filter(|f| str_field(f, "kind") == "value")
            .count() as i64;
        let cap_hint = if array_fields >= 2 { array_fields } else { 0 };
        self.emit(ctx, RegOp::NEWTABLE, table_reg, cap_hint, 0);
        let mut array_index: i64 = 1;
        let mut run_start: i64 = 1;
        let mut run_regs: Option<i64> = None;
        let mut run_count: i64 = 0;
        let mut run_capacity: i64 = 0;

        macro_rules! flush_run {
            () => {
                if run_count > 0 {
                    self.emit(ctx, RegOp::SETLIST, table_reg, run_start, run_count);
                    self.emit(ctx, RegOp::EXTRAARG, run_regs.unwrap(), cap_hint, 0);
                    self.free_block(ctx, run_regs.unwrap(), run_capacity);
                    run_regs = None;
                    run_count = 0;
                    run_capacity = 0;
                }
            };
        }
        let fields = arr_req(node, "fields");
        for (fi, field) in fields.iter().enumerate() {
            let is_last = fi == fields.len() - 1;
            if str_field(field, "kind") == "value" {
                let value = child(field, "value");
                let vt = type_of(value);
                if is_last
                    && (vt == "CallExpression"
                        || vt == "MethodCallExpression"
                        || vt == "VarargExpression")
                {
                    flush_run!();
                    let base = self.alloc_block_counted(ctx, 64, 4);
                    let n = self.compile_multi_at(ctx, value, base);
                    self.emit(
                        ctx,
                        RegOp::SETLIST,
                        table_reg,
                        array_index,
                        if n < 0 { 0 } else { n },
                    );
                    self.emit(ctx, RegOp::EXTRAARG, base, cap_hint, 0);
                    self.free_block(ctx, base, 64);
                    array_index += if n < 0 { 0 } else { n };
                    continue;
                }
                if run_regs.is_none() {

                    run_capacity = fields[fi..]
                        .iter()
                        .filter(|f| str_field(f, "kind") == "value")
                        .count() as i64;
                    run_regs = Some(self.alloc_block(ctx, run_capacity));
                    run_start = array_index;
                    run_count = 0;
                }
                self.compile_expr(ctx, value, run_regs.unwrap() + run_count);
                run_count += 1;
                array_index += 1;
                continue;
            }
            flush_run!();
            if str_field(field, "kind") == "named" {
                let val = self.expr_rk(ctx, child(field, "value"));
                let k = self.const_index_str(ctx, str_field(field, "name"));
                self.emit(ctx, RegOp::SETTABLE, table_reg, RK_OFFSET + k, val.rk);
                self.free_rk(ctx, &val);
            } else {
                let key = self.expr_rk(ctx, child(field, "index"));
                let val = self.expr_rk(ctx, child(field, "value"));
                self.emit(ctx, RegOp::SETTABLE, table_reg, key.rk, val.rk);
                self.free_rk(ctx, &val);
                self.free_rk(ctx, &key);
            }
        }
        flush_run!();
        if !target_was_used {
            self.free(ctx, table_reg);
        }
    }

    fn compile_multi_at(&mut self, ctx: usize, node: &Value, base: i64) -> i64 {
        if type_of(node) == "VarargExpression" {
            self.emit(ctx, RegOp::VARARG, base, 0, 0);
            return -1;
        }
        let is_method = type_of(node) == "MethodCallExpression";
        let args = arr_req(node, "args");
        let arg_count = args.len() as i64 + if is_method { 1 } else { 0 };
        let call_base = self.alloc_block_counted(ctx, arg_count + 64, arg_count + 1);
        let defer_callee = self.deferrable_callee(ctx, node);
        if is_method {
            self.compile_expr(ctx, child(node, "object"), call_base + 1);
        } else if !defer_callee {
            self.compile_expr(ctx, child(node, "callee"), call_base);
        }
        let args_base = call_base + 1 + if is_method { 1 } else { 0 };
        let mut open = false;
        for (i, arg) in args.iter().enumerate() {
            let is_last = i == args.len() - 1;
            let at = type_of(arg);
            if is_last
                && (at == "CallExpression"
                    || at == "MethodCallExpression"
                    || at == "VarargExpression")
            {
                let m = self.compile_multi_at(ctx, arg, args_base + i as i64);
                if m < 0 {
                    open = true;
                }
            } else {
                self.compile_expr(ctx, arg, args_base + i as i64);
            }
        }
        if defer_callee {
            self.compile_expr(ctx, child(node, "callee"), call_base);
        }
        if is_method {
            let k = self.const_index_str(ctx, str_field(node, "method"));
            self.emit(ctx, RegOp::SELF, call_base, call_base + 1, RK_OFFSET + k);
        }
        self.emit(
            ctx,
            RegOp::CALL,
            call_base,
            if open { 0 } else { arg_count + 1 },
            0,
        );
        if call_base != base {
            self.emit(ctx, RegOp::PCALL, base, call_base, 0);
        }
        self.free_block(ctx, call_base, arg_count + 64);
        -1
    }

    fn compile_tail_call(&mut self, ctx: usize, node: &Value) {
        let is_method = type_of(node) == "MethodCallExpression";
        let args = arr_req(node, "args");
        let arg_count = args.len() as i64 + if is_method { 1 } else { 0 };
        let base = self.alloc_block_counted(ctx, arg_count + 64, arg_count + 1);
        let defer_callee = self.deferrable_callee(ctx, node);
        if is_method {

            self.compile_expr(ctx, child(node, "object"), base + 1);
        } else if !defer_callee {
            self.compile_expr(ctx, child(node, "callee"), base);
        }
        let args_base = base + 1 + if is_method { 1 } else { 0 };
        let mut open = false;
        for (i, arg) in args.iter().enumerate() {
            let is_last = i == args.len() - 1;
            let at = type_of(arg);
            if is_last
                && (at == "CallExpression"
                    || at == "MethodCallExpression"
                    || at == "VarargExpression")
            {
                let n = self.compile_multi_at(ctx, arg, args_base + i as i64);
                if n < 0 {
                    open = true;
                }
            } else {
                self.compile_expr(ctx, arg, args_base + i as i64);
            }
        }
        if defer_callee {
            self.compile_expr(ctx, child(node, "callee"), base);
        }
        if is_method {
            let k = self.const_index_str(ctx, str_field(node, "method"));
            self.emit(ctx, RegOp::SELF, base, base + 1, RK_OFFSET + k);
        }
        self.emit(
            ctx,
            RegOp::TAILCALL,
            base,
            if open { 0 } else { arg_count + 1 },
            0,
        );
        self.free_block(ctx, base, arg_count + 64);
    }

    fn compile_block(&mut self, ctx: usize, stmts: &[Value]) {
        self.push_scope(ctx);
        for stmt in stmts {
            self.compile_stmt(ctx, stmt);
        }
        self.pop_scope(ctx);
    }

    fn compile_stmt(&mut self, ctx: usize, node: &Value) {
        match type_of(node) {
            "AssignmentStatement" => {
                let vars = arr_req(node, "vars");
                let values = arr_req(node, "values");

                if vars.len() == 1
                    && values.len() == 1
                    && type_of(&vars[0]) == "Identifier"
                {
                    if let Some(binding) =
                        self.lookup_local(ctx, str_field(&vars[0], "name"))
                    {
                        if !binding.captured && direct_assign_safe(&values[0]) {
                            self.compile_expr(ctx, &values[0], binding.reg);
                            return;
                        }
                    }
                }
                let count = (vars.len().max(values.len()).max(1)) as i64;
                let prepared: Vec<Prepared> =
                    vars.iter().map(|v| self.prepare_target(ctx, v)).collect();
                let base = self.alloc_block(ctx, count);
                self.compile_expr_list_to_base(ctx, values, base, vars.len() as i64, false);
                for (i, v) in vars.iter().enumerate() {
                    self.store_prepared(ctx, &prepared[i], v, base + i as i64);
                }
                self.free_block(ctx, base, count);
                for p in &prepared {
                    self.free_prepared(ctx, p);
                }
            }
            "CompoundAssignmentStatement" => {
                self.compile_compound(ctx, node);
            }
            "FunctionCallStatement" => {
                let tmp = self.alloc(ctx);
                self.compile_call_to_base(ctx, child(node, "call"), tmp, -1);
                self.free(ctx, tmp);
            }
            "DoStatement" => {
                self.compile_block(ctx, arr_or_empty(node, "body"));
            }
            "WhileStatement" => {
                let loop_start = self.pc(ctx);
                let jump_end = self.compile_condition_jump_false(ctx, child(node, "condition"));
                self.ctxs[ctx].loops.push(LoopCtx {
                    breaks: Vec::new(),
                    continues: Vec::new(),
                    continue_target: Some(loop_start),
                });
                self.compile_block(ctx, arr_or_empty(node, "body"));
                let loop_ctx = self.ctxs[ctx].loops.pop().unwrap();
                let back = loop_start - (self.pc(ctx) + 1);
                self.emit(ctx, RegOp::JMP, 0, 0, back);
                self.patch_jumps_to_here(ctx, &jump_end);
                self.patch_jumps_to_here(ctx, &loop_ctx.breaks);
            }
            "RepeatStatement" => {
                let loop_start = self.pc(ctx);
                self.ctxs[ctx].loops.push(LoopCtx {
                    breaks: Vec::new(),
                    continues: Vec::new(),
                    continue_target: None,
                });
                self.push_scope(ctx);
                for s in arr_or_empty(node, "body") {
                    self.compile_stmt(ctx, s);
                }
                let cond_start = self.pc(ctx);
                let jump_back = self.compile_condition_jump_false(ctx, child(node, "condition"));

                for &jb in &jump_back {
                    self.patch_c(ctx, jb, loop_start - (jb + 1));
                }
                self.pop_scope(ctx);
                let loop_ctx = self.ctxs[ctx].loops.pop().unwrap();
                for &c in &loop_ctx.continues {
                    self.patch_c(ctx, c, cond_start - (c + 1));
                }
                self.patch_jumps_to_here(ctx, &loop_ctx.breaks);
            }
            "IfStatement" => {
                let mut end_jumps: Vec<i64> = Vec::new();
                let jump_else = self.compile_condition_jump_false(ctx, child(node, "condition"));
                self.compile_block(ctx, arr_or_empty(node, "thenBody"));
                end_jumps.push(self.emit(ctx, RegOp::JMP, 0, 0, 0));
                self.patch_jumps_to_here(ctx, &jump_else);
                for clause in arr_or_empty(node, "elseifClauses") {
                    let j = self.compile_condition_jump_false(ctx, child(clause, "condition"));
                    self.compile_block(ctx, arr_or_empty(clause, "body"));
                    end_jumps.push(self.emit(ctx, RegOp::JMP, 0, 0, 0));
                    self.patch_jumps_to_here(ctx, &j);
                }
                if truthy(get(node, "elseBody")) {
                    self.compile_block(ctx, arr_or_empty(node, "elseBody"));
                }
                self.patch_jumps_to_here(ctx, &end_jumps);
            }
            "ForNumericStatement" => {
                self.compile_for_numeric(ctx, node);
            }
            "ForInStatement" => {
                self.compile_for_in(ctx, node);
            }
            "FunctionStatement" => {
                let name = child(node, "name");
                let method = get(name, "method").cloned();
                let is_method = truthy(method.as_ref());
                let proto = self.compile_function(ctx, node, is_method);
                let proto_idx = self.ctxs[ctx].protos.len() as i64;
                self.ctxs[ctx].protos.push(proto);
                let base_node = child(name, "base");
                if !is_method && type_of(base_node) == "Identifier" {
                    if let Some(binding) =
                        self.lookup_local(ctx, str_field(base_node, "name"))
                    {
                        if !binding.captured {
                            self.emit(ctx, RegOp::CLOSURE, binding.reg, proto_idx, 0);
                            return;
                        }
                    }
                }
                let tmp = self.alloc(ctx);
                self.emit(ctx, RegOp::CLOSURE, tmp, proto_idx, 0);
                if is_method {

                    let mut target = Map::new();
                    target.insert(
                        "type".to_string(),
                        Value::String("MemberExpression".into()),
                    );
                    target.insert("object".to_string(), base_node.clone());
                    target.insert(
                        "property".to_string(),
                        method.unwrap_or(Value::Null),
                    );
                    let target = Value::Object(target);
                    self.store_var(ctx, &target, tmp);
                } else {
                    self.store_var(ctx, base_node, tmp);
                }
                self.free(ctx, tmp);
            }
            "LocalFunctionStatement" => {
                let reg = self.alloc(ctx);
                let is_captured = self.captured.contains(&node_id(node));
                self.declare(ctx, str_field(node, "name"), reg, is_captured);
                if is_captured {
                    self.emit(ctx, RegOp::NEWTABLE, reg, 0, 0);
                }
                let proto = self.compile_function(ctx, node, false);
                let proto_idx = self.ctxs[ctx].protos.len() as i64;
                self.ctxs[ctx].protos.push(proto);
                if is_captured {
                    let tmp = self.alloc(ctx);
                    self.emit(ctx, RegOp::CLOSURE, tmp, proto_idx, 0);
                    self.emit(ctx, RegOp::SETCELL, reg, tmp, 0);
                    self.free(ctx, tmp);
                } else {
                    self.emit(ctx, RegOp::CLOSURE, reg, proto_idx, 0);
                }
            }
            "LocalStatement" => {
                let vars = arr_req(node, "vars");
                let values = arr_or_empty(node, "values");
                let count = vars.len().max(values.len()).max(1) as i64;
                let base = self.alloc_block(ctx, count);
                if !values.is_empty() {
                    self.compile_expr_list_to_base(
                        ctx,
                        values,
                        base,
                        vars.len() as i64,
                        false,
                    );
                } else {
                    for i in 0..vars.len() {
                        self.emit(ctx, RegOp::LOADNIL, base + i as i64, 1, 0);
                    }
                }
                if !vars.iter().any(|v| self.captured.contains(&node_id(v))) {

                    for (i, v) in vars.iter().enumerate() {
                        self.declare(ctx, str_field(v, "name"), base + i as i64, false);
                    }
                    let mut i = vars.len() as i64;
                    while i < count {
                        self.free(ctx, base + i);
                        i += 1;
                    }
                    return;
                }
                for (i, v) in vars.iter().enumerate() {
                    let reg = self.alloc(ctx);
                    let is_captured = self.captured.contains(&node_id(v));
                    self.declare(ctx, str_field(v, "name"), reg, is_captured);
                    if is_captured {
                        self.emit(ctx, RegOp::NEWTABLE, reg, 0, 0);
                        self.emit(ctx, RegOp::SETCELL, reg, base + i as i64, 0);
                    } else {
                        self.emit(ctx, RegOp::MOVE, reg, base + i as i64, 0);
                    }
                }
                self.free_block(ctx, base, count);
            }
            "TypeStatement" | "ExportTypeStatement" | "TypeFunctionStatement"
            | "ExportTypeFunctionStatement" => {}
            "ReturnStatement" => {
                let values = arr_or_empty(node, "values");
                if values.len() == 1
                    && (type_of(&values[0]) == "CallExpression"
                        || type_of(&values[0]) == "MethodCallExpression")
                {
                    self.compile_tail_call(ctx, &values[0]);
                    return;
                }
                if values.is_empty() {
                    self.emit(ctx, RegOp::RETURN, 0, 1, 0);
                    return;
                }
                let base = self.alloc_block_counted(ctx, values.len() as i64 + 64, values.len() as i64 + 1);
                let open = self.compile_expr_list_to_base(
                    ctx,
                    values,
                    base,
                    values.len() as i64,
                    true,
                );
                self.emit(
                    ctx,
                    RegOp::RETURN,
                    base,
                    if open { 0 } else { values.len() as i64 + 1 },
                    0,
                );
                self.free_block(ctx, base, values.len() as i64 + 64);
            }
            "BreakStatement" => {
                let idx = self.emit(ctx, RegOp::JMP, 0, 0, 0);
                if let Some(loop_ctx) = self.ctxs[ctx].loops.last_mut() {
                    loop_ctx.breaks.push(idx);
                }
            }
            "ContinueStatement" => {
                let continue_target = self
                    .ctxs[ctx]
                    .loops
                    .last()
                    .and_then(|l| l.continue_target);

                let has_loop = !self.ctxs[ctx].loops.is_empty();
                if has_loop && continue_target.is_some() {
                    let target = continue_target.unwrap();
                    let back = target - (self.pc(ctx) + 1);
                    self.emit(ctx, RegOp::JMP, 0, 0, back);
                } else {
                    let idx = self.emit(ctx, RegOp::JMP, 0, 0, 0);
                    if let Some(loop_ctx) = self.ctxs[ctx].loops.last_mut() {
                        loop_ctx.continues.push(idx);
                    }
                }
            }
            other => {
                panic!("compile: unknown statement {}", other);
            }
        }
    }

    fn prepare_target(&mut self, ctx: usize, node: &Value) -> Prepared {
        match type_of(node) {
            "Identifier" => Prepared::Name,
            "MemberExpression" => {
                let obj = self.alloc(ctx);
                self.compile_expr(ctx, child(node, "object"), obj);
                let k = self.const_index_str(ctx, str_field(node, "property"));
                Prepared::Table {
                    obj,
                    key_rk: RK_OFFSET + k,
                    key_temp: None,
                }
            }
            "IndexExpression" => {
                let obj = self.alloc(ctx);
                self.compile_expr(ctx, child(node, "object"), obj);
                let key = self.expr_rk(ctx, child(node, "index"));
                if !key.temp && key.rk < RK_OFFSET {

                    let tmp = self.alloc(ctx);
                    self.emit(ctx, RegOp::MOVE, tmp, key.rk, 0);
                    return Prepared::Table {
                        obj,
                        key_rk: tmp,
                        key_temp: Some(Rk {
                            rk: tmp,
                            reg: Some(tmp),
                            temp: true,
                        }),
                    };
                }
                Prepared::Table {
                    obj,
                    key_rk: key.rk,
                    key_temp: Some(key),
                }
            }
            other => panic!("compile: invalid assignment target {}", other),
        }
    }

    fn store_prepared(&mut self, ctx: usize, prepared: &Prepared, node: &Value, value_reg: i64) {
        match prepared {
            Prepared::Name => {
                self.store_name(ctx, str_field(node, "name"), value_reg);
            }
            Prepared::Table { obj, key_rk, .. } => {
                self.emit(ctx, RegOp::SETTABLE, *obj, *key_rk, value_reg);
            }
        }
    }

    fn free_prepared(&mut self, ctx: usize, prepared: &Prepared) {
        if let Prepared::Table {
            obj, key_temp, ..
        } = prepared
        {
            if let Some(key_temp) = key_temp {
                self.free_rk(ctx, key_temp);
            }
            self.free(ctx, *obj);
        }
    }

    fn store_var(&mut self, ctx: usize, node: &Value, value_reg: i64) {
        match type_of(node) {
            "Identifier" => {
                self.store_name(ctx, str_field(node, "name"), value_reg);
            }
            "MemberExpression" => {
                let obj = self.alloc(ctx);
                self.compile_expr(ctx, child(node, "object"), obj);
                let k = self.const_index_str(ctx, str_field(node, "property"));
                self.emit(ctx, RegOp::SETTABLE, obj, RK_OFFSET + k, value_reg);
                self.free(ctx, obj);
            }
            "IndexExpression" => {
                let obj = self.alloc(ctx);
                self.compile_expr(ctx, child(node, "object"), obj);
                let key = self.expr_rk(ctx, child(node, "index"));
                self.emit(ctx, RegOp::SETTABLE, obj, key.rk, value_reg);
                self.free_rk(ctx, &key);
                self.free(ctx, obj);
            }
            other => panic!("compile: invalid assignment target {}", other),
        }
    }

    fn compile_compound(&mut self, ctx: usize, node: &Value) {
        let operator = str_field(node, "operator");
        let bin_op = match operator {
            "+=" => "+",
            "-=" => "-",
            "*=" => "*",
            "/=" => "/",
            "//=" => "//",
            "%=" => "%",
            "^=" => "^",
            "..=" => "..",
            _ => panic!("compile: unknown compound {}", operator),
        };
        let var = child(node, "var");
        let value = child(node, "value");
        if type_of(var) == "Identifier" {
            if let Some(binding) = self.lookup_local(ctx, str_field(var, "name")) {
                if !binding.captured {

                    self.compile_binary_cur(ctx, bin_op, value, binding.reg, binding.reg);
                    return;
                }
            }
            let current = self.alloc(ctx);
            self.load_name(ctx, str_field(var, "name"), current);
            self.compile_binary_cur(ctx, bin_op, value, current, current);
            self.store_name(ctx, str_field(var, "name"), current);
            self.free(ctx, current);
            return;
        }
        let current = self.alloc(ctx);

        let obj = self.alloc(ctx);
        self.compile_expr(ctx, child(var, "object"), obj);
        let (key_rk, key_temp) = if type_of(var) == "MemberExpression" {
            let k = self.const_index_str(ctx, str_field(var, "property"));
            (RK_OFFSET + k, None)
        } else {
            let key = self.expr_rk(ctx, child(var, "index"));
            (key.rk, Some(key))
        };
        self.emit(ctx, RegOp::GETTABLE, current, obj, key_rk);
        self.compile_binary_cur(ctx, bin_op, value, current, current);
        self.emit(ctx, RegOp::SETTABLE, obj, key_rk, current);
        if let Some(key_temp) = key_temp {
            self.free_rk(ctx, &key_temp);
        }
        self.free(ctx, obj);
        self.free(ctx, current);
    }

    fn compile_for_numeric(&mut self, ctx: usize, node: &Value) {
        let base = self.alloc_block(ctx, 4);
        self.compile_expr(ctx, child(node, "start"), base);
        self.compile_expr(ctx, child(node, "end"), base + 1);
        if truthy(get(node, "step")) {
            self.compile_expr(ctx, child(node, "step"), base + 2);
        } else {
            let k = self.const_index_num(ctx, 1.0);
            self.emit(ctx, RegOp::LOADK, base + 2, k, 0);
        }
        let jump_end = self.emit(ctx, RegOp::FORPREP, base, 0, 0);
        let loop_start = self.pc(ctx);
        self.push_scope(ctx);
        let var = child(node, "var");
        let is_captured = self.captured.contains(&node_id(var));
        if is_captured {
            let var_reg = self.alloc(ctx);
            self.declare(ctx, str_field(var, "name"), var_reg, true);
            self.emit(ctx, RegOp::NEWTABLE, var_reg, 0, 0);
            self.emit(ctx, RegOp::SETCELL, var_reg, base + 3, 0);
        } else {

            self.reserve(ctx, base + 3);
            self.declare(ctx, str_field(var, "name"), base + 3, false);
        }
        self.ctxs[ctx].loops.push(LoopCtx {
            breaks: Vec::new(),
            continues: Vec::new(),
            continue_target: None,
        });
        for s in arr_or_empty(node, "body") {
            self.compile_stmt(ctx, s);
        }
        let loop_ctx = self.ctxs[ctx].loops.pop().unwrap();
        let for_loop_idx = self.pc(ctx);
        for &c in &loop_ctx.continues {
            self.patch_c(ctx, c, for_loop_idx - (c + 1));
        }
        let back = loop_start - (self.pc(ctx) + 1);
        self.emit(ctx, RegOp::FORLOOP, base, 0, back);
        self.patch_c(ctx, jump_end, for_loop_idx - (jump_end + 1));
        self.patch_jumps_to_here(ctx, &loop_ctx.breaks);
        self.pop_scope(ctx);
        self.free_block(ctx, base, 4);
    }

    fn compile_for_in(&mut self, ctx: usize, node: &Value) {
        let vars = arr_req(node, "vars");
        let nvars = vars.len() as i64;
        let base = self.alloc_block(ctx, 3 + nvars);

        let iter = arr_req(node, "iter");
        if iter.len() == 1
            && matches!(
                type_of(&iter[0]),
                "CallExpression" | "MethodCallExpression" | "VarargExpression"
            )
        {
            if type_of(&iter[0]) == "VarargExpression" {
                self.emit(ctx, RegOp::VARARG, base, 4, 0);
            } else {
                self.compile_call_to_base(ctx, &iter[0], base, 3);
            }
        } else {
            self.compile_expr_list_to_base(ctx, iter, base, 3, false);
        }
        self.emit(ctx, RegOp::ITERPREP, base, 0, 0);
        let loop_start = self.pc(ctx);
        let jump_end = self.emit(ctx, RegOp::TFORLOOP, base, nvars, 0);
        self.push_scope(ctx);
        for (i, v) in vars.iter().enumerate() {
            let i = i as i64;
            let is_captured = self.captured.contains(&node_id(v));
            if is_captured {
                let reg = self.alloc(ctx);
                self.declare(ctx, str_field(v, "name"), reg, true);
                self.emit(ctx, RegOp::NEWTABLE, reg, 0, 0);
                self.emit(ctx, RegOp::SETCELL, reg, base + 3 + i, 0);
            } else {
                self.reserve(ctx, base + 3 + i);
                self.declare(ctx, str_field(v, "name"), base + 3 + i, false);
            }
        }
        self.ctxs[ctx].loops.push(LoopCtx {
            breaks: Vec::new(),
            continues: Vec::new(),
            continue_target: Some(loop_start),
        });
        for s in arr_or_empty(node, "body") {
            self.compile_stmt(ctx, s);
        }
        let loop_ctx = self.ctxs[ctx].loops.pop().unwrap();
        let back = loop_start - (self.pc(ctx) + 1);
        self.emit(ctx, RegOp::JMP, 0, 0, back);
        self.patch_jump_to_here(ctx, jump_end);
        self.patch_jumps_to_here(ctx, &loop_ctx.breaks);

        self.pop_scope(ctx);
        self.free_block(ctx, base, 3 + nvars);
    }

    fn finish(&mut self, ctx: usize) -> Value {
        self.emit(ctx, RegOp::RETURN, 0, 1, 0);
        let f = &self.ctxs[ctx];
        let mut out = Map::new();
        out.insert("K".to_string(), Value::Array(f.k.clone()));
        out.insert(
            "code".to_string(),
            Value::Array(f.code.iter().map(|&n| Value::from(n)).collect()),
        );
        out.insert(
            "nInstructions".to_string(),
            Value::from((f.code.len() / 4) as i64),
        );
        out.insert(
            "maxRegs".to_string(),
            Value::from(f.max_regs.max(f.n_params).min(128)),
        );
        out.insert("nParams".to_string(), Value::from(f.n_params));
        out.insert("isVararg".to_string(), Value::Bool(f.is_vararg));
        out.insert("usesVararg".to_string(), Value::Bool(f.uses_vararg));
        out.insert("protos".to_string(), Value::Array(f.protos.clone()));
        out.insert(
            "upvalues".to_string(),
            Value::Array(
                f.upvalues
                    .iter()
                    .map(|&(kind, index)| {
                        Value::Array(vec![Value::from(kind), Value::from(index)])
                    })
                    .collect(),
            ),
        );
        Value::Object(out)
    }

    fn compile_function(&mut self, parent_ctx: usize, node: &Value, is_method: bool) -> Value {
        self.ctxs.push(FuncCtx::new(Some(parent_ctx)));
        let ctx = self.ctxs.len() - 1;

        let mut params: Vec<(String, usize)> = Vec::new();
        if is_method {
            params.push(("self".to_string(), node_id(node)));
        }
        for p in arr_or_empty(node, "params") {
            if truthy(get(p, "variadic")) || str_field(p, "name") == "..." {
                self.ctxs[ctx].is_vararg = true;
            } else {
                params.push((str_field(p, "name").to_string(), node_id(p)));
            }
        }
        self.ctxs[ctx].n_params = params.len() as i64;
        self.push_scope(ctx);
        for (i, (name, key)) in params.iter().enumerate() {
            let i = i as i64;
            self.reserve(ctx, i);
            let is_captured = self.captured.contains(key);
            self.declare(ctx, name, i, is_captured);
        }

        for (i, (_, key)) in params.iter().enumerate() {
            let i = i as i64;
            if self.captured.contains(key) {
                let tmp = self.alloc(ctx);
                self.emit(ctx, RegOp::NEWTABLE, tmp, 0, 0);
                self.emit(ctx, RegOp::SETCELL, tmp, i, 0);
                self.emit(ctx, RegOp::MOVE, i, tmp, 0);
                self.free(ctx, tmp);
            }
        }
        for stmt in arr_or_empty(node, "body") {
            self.compile_stmt(ctx, stmt);
        }
        self.pop_scope(ctx);
        self.finish(ctx)
    }
}

pub fn reg_compile(ast: &Value) -> Value {
    let _t = std::time::Instant::now();
    let captured = analyze_captures(ast);
    if std::env::var("DT_ENGINE_TIMING").is_ok() {
        eprintln!("[timing] reg_compile.analyze {:?}", _t.elapsed());
    }
    let mut compiler = Compiler {
        ctxs: vec![FuncCtx::new(None)],
        captured,
    };
    let ctx = 0usize;
    compiler.ctxs[ctx].is_vararg = true;
    compiler.ctxs[ctx].n_params = 0;
    compiler.push_scope(ctx);
    for stmt in arr_or_empty(ast, "body") {
        compiler.compile_stmt(ctx, stmt);
    }
    compiler.pop_scope(ctx);
    compiler.finish(ctx)
}
