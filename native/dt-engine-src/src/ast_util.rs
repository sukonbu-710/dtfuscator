use serde_json::Value;
use crate::FastSet;

use crate::{get, get_str, truthy, Rng};

pub fn clone_ast(node: &Value) -> Value {
    node.clone()
}

const STATEMENT_LIST_KEYS: [&str; 3] = ["body", "thenBody", "elseBody"];

pub fn walk<F>(node: &Value, visit: &mut F, parent: Option<&Value>, key: Option<&str>)
where
    F: FnMut(&Value, Option<&Value>, Option<&str>) -> bool,
{
    match node {
        Value::Array(arr) => {
            for child in arr {
                if child.is_object() || child.is_array() {
                    walk(child, visit, parent, key);
                }
            }
        }
        Value::Object(map) => {
            if get_str(node, "type").is_some() {
                if !visit(node, parent, key) {
                    return;
                }
            }
            for (k, child) in map {
                if k == "loc" {
                    continue;
                }
                if child.is_object() || child.is_array() {
                    walk(child, visit, Some(node), Some(k.as_str()));
                }
            }
        }
        _ => {}
    }
}

pub fn is_statement_list_key(key: &str) -> bool {
    STATEMENT_LIST_KEYS.contains(&key)
}

pub fn js_to_uint32(n: f64) -> u32 {
    if !n.is_finite() {
        return 0;
    }
    let t = n.trunc() % 4294967296.0;
    let t = if t < 0.0 { t + 4294967296.0 } else { t };
    t as u32
}

pub fn js_to_number(v: &Value) -> f64 {
    match v {
        Value::Null => 0.0,
        Value::Bool(b) => {
            if *b {
                1.0
            } else {
                0.0
            }
        }
        Value::Number(n) => n.as_f64().unwrap_or(f64::NAN),
        Value::String(s) => js_to_number_str(s),
        _ => f64::NAN,
    }
}

pub fn js_to_number_str(s: &str) -> f64 {
    let t = s.trim();
    if t.is_empty() {
        return 0.0;
    }
    if let Some(hex) = t.strip_prefix("0x").or_else(|| t.strip_prefix("0X")) {
        return u64::from_str_radix(hex, 16).map(|v| v as f64).unwrap_or(f64::NAN);
    }
    if let Some(bin) = t.strip_prefix("0b").or_else(|| t.strip_prefix("0B")) {
        return u64::from_str_radix(bin, 2).map(|v| v as f64).unwrap_or(f64::NAN);
    }
    if let Some(oct) = t.strip_prefix("0o").or_else(|| t.strip_prefix("0O")) {
        return u64::from_str_radix(oct, 8).map(|v| v as f64).unwrap_or(f64::NAN);
    }
    match t {
        "Infinity" | "+Infinity" => f64::INFINITY,
        "-Infinity" => f64::NEG_INFINITY,
        _ => t.parse::<f64>().unwrap_or(f64::NAN),
    }
}

pub fn make_rng(seed: Option<&Value>) -> Rng {
    match seed {
        None | Some(Value::Null) => Rng::new(None),
        Some(v) => Rng::new(Some(js_to_uint32(js_to_number(v)))),
    }
}

pub fn rng_int(rng: &mut Rng, n: usize) -> usize {
    rng.int(n)
}

const IDENT_PART: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789";

pub fn fresh_name(rng: &mut Rng, used: &mut FastSet<String>, prefix: &str) -> String {
    loop {
        let mut name = String::from(prefix);
        let len = 5 + rng_int(rng, 4);
        for _ in 0..len {
            name.push(IDENT_PART[rng_int(rng, IDENT_PART.len())] as char);
        }
        if !used.contains(&name) {
            used.insert(name.clone());
            return name;
        }
    }
}

pub fn collect_names(ast: &Value) -> FastSet<String> {
    let mut names = FastSet::default();
    walk(
        ast,
        &mut |node, _, _| {
            match get_str(node, "type").unwrap_or("") {
                "Identifier" => {
                    if let Some(n) = get_str(node, "name") {
                        if !names.contains(n) { names.insert(n.to_string()); }
                    }
                }
                "MemberExpression" => {
                    if let Some(n) = get_str(node, "property") {
                        if !names.contains(n) { names.insert(n.to_string()); }
                    }
                }
                "MethodCallExpression" => {
                    if let Some(n) = get_str(node, "method") {
                        if !names.contains(n) { names.insert(n.to_string()); }
                    }
                }
                "LocalStatement" | "ForInStatement" => {
                    if let Some(Value::Array(vars)) = get(node, "vars") {
                        for v in vars {
                            if let Some(n) = get_str(v, "name") {
                                if !names.contains(n) { names.insert(n.to_string()); }
                            }
                        }
                    }
                }
                "LocalFunctionStatement" | "Param" => {
                    if let Some(n) = get_str(node, "name") {
                        if !names.contains(n) { names.insert(n.to_string()); }
                    }
                }
                "ForNumericStatement" => {
                    if let Some(var) = get(node, "var") {
                        if let Some(n) = get_str(var, "name") {
                            if !names.contains(n) { names.insert(n.to_string()); }
                        }
                    }
                }
                _ => {}
            }
            true
        },
        None,
        None,
    );
    names
}

pub fn strip_locations(root: &mut Value) {
    let mut stack: Vec<&mut Value> = vec![root];
    while let Some(node) = stack.pop() {
        match node {
            Value::Array(arr) => {
                for child in arr.iter_mut() {
                    stack.push(child);
                }
            }
            Value::Object(map) => {
                if truthy(map.get("loc")) {
                    map.shift_remove("loc");
                }
                for (k, child) in map.iter_mut() {
                    if k == "loc" {
                        continue;
                    }
                    if child.is_object() || child.is_array() {
                        stack.push(child);
                    }
                }
            }
            _ => {}
        }
    }
}

fn node_map(cap: usize, ty: &str) -> serde_json::Map<String, Value> {
    let mut o = serde_json::Map::with_capacity(cap);
    o.insert("type".to_string(), Value::String(ty.to_string()));
    o
}

pub(crate) fn id(name: &str) -> Value {
    let mut o = node_map(2, "Identifier");
    o.insert("name".to_string(), Value::String(name.to_string()));
    Value::Object(o)
}

pub(crate) fn num(n: i64) -> Value {
    let s = n.to_string();
    let mut o = node_map(3, "NumberLiteral");
    o.insert("value".to_string(), Value::String(s.clone()));
    o.insert("raw".to_string(), Value::String(s));
    Value::Object(o)
}

pub(crate) fn str_lit(v: &str) -> Value {
    let mut o = node_map(2, "StringLiteral");
    o.insert("value".to_string(), Value::String(v.to_string()));
    Value::Object(o)
}

pub(crate) fn str_lit_owned(v: String) -> Value {
    let mut o = node_map(2, "StringLiteral");
    o.insert("value".to_string(), Value::String(v));
    Value::Object(o)
}

pub(crate) fn call(callee: Value, args: Vec<Value>) -> Value {
    let mut o = node_map(3, "CallExpression");
    o.insert("callee".to_string(), callee);
    o.insert("args".to_string(), Value::Array(args));
    Value::Object(o)
}

pub(crate) fn index_expr(object: Value, index: Value) -> Value {
    let mut o = node_map(3, "IndexExpression");
    o.insert("object".to_string(), object);
    o.insert("index".to_string(), index);
    Value::Object(o)
}

pub(crate) fn bin(operator: &str, left: Value, right: Value) -> Value {
    let mut o = node_map(4, "BinaryExpression");
    o.insert("operator".to_string(), Value::String(operator.to_string()));
    o.insert("left".to_string(), left);
    o.insert("right".to_string(), right);
    Value::Object(o)
}

pub(crate) fn local_stmt(name: &str, value: Option<Value>) -> Value {
    let values: Vec<Value> = match value {
        Some(v) => vec![v],
        None => Vec::new(),
    };
    let mut var = serde_json::Map::with_capacity(1);
    var.insert("name".to_string(), Value::String(name.to_string()));
    let mut o = node_map(3, "LocalStatement");
    o.insert("vars".to_string(), Value::Array(vec![Value::Object(var)]));
    o.insert("values".to_string(), Value::Array(values));
    Value::Object(o)
}

pub(crate) fn assign_stmt(target: Value, value: Value) -> Value {
    let mut o = node_map(3, "AssignmentStatement");
    o.insert("vars".to_string(), Value::Array(vec![target]));
    o.insert("values".to_string(), Value::Array(vec![value]));
    Value::Object(o)
}

pub(crate) fn param(name: &str) -> Value {
    let mut o = node_map(2, "Param");
    o.insert("name".to_string(), Value::String(name.to_string()));
    Value::Object(o)
}

pub(crate) fn js_string(v: &Value) -> String {
    match v {
        Value::Null => "null".to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Number(n) => crate::js_num_to_string(n.as_f64().unwrap_or(f64::NAN)),
        Value::String(s) => s.clone(),
        Value::Array(arr) => arr
            .iter()
            .map(|e| match e {
                Value::Null => String::new(),
                other => js_string(other),
            })
            .collect::<Vec<_>>()
            .join(","),
        Value::Object(_) => "[object Object]".to_string(),
    }
}

pub(crate) fn str_field(v: &Value, k: &str) -> String {
    match get(v, k) {
        Some(Value::String(s)) => s.clone(),
        Some(other) => js_string(other),
        None => "undefined".to_string(),
    }
}
