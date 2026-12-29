use serde_json::{json, Value};
use crate::FastSet;

use crate::ast_util::{assign_stmt, bin, call, collect_names, id, local_stmt, num, rng_int};
use crate::{get, get_str, type_of, Rng};

fn paren(expr: Value) -> Value {
    json!({ "type": "ParenExpression", "expression": expr })
}

fn split_integer_core(n: i64, rng: &mut Rng) -> Value {

    if n < 100 {
        return match rng_int(rng, 4) {
            0 => {
                let m = 201 + rng_int(rng, 700) as i64;
                let q = 5 + rng_int(rng, 45) as i64;
                paren(bin("%", num(q * m + n), num(m)))
            }
            1 => {
                let a = 1000 + rng_int(rng, 9000) as i64;
                paren(bin("-", num(a + n), num(a)))
            }
            3 => {

                let a = 1000 + rng_int(rng, 9000) as i64;
                let m = n + a + 1 + rng_int(rng, 9000) as i64;
                paren(bin("-", bin("%", num(n + a), num(m)), num(a)))
            }
            _ => {

                let a = 1000 + rng_int(rng, 9000) as i64;
                paren(bin("-", num(a), num(a - n)))
            }
        };
    }
    match rng_int(rng, 4) {
        0 => {
            let a = 1 + rng_int(rng, 100000) as i64;
            paren(bin("-", num(n + a), num(a)))
        }
        3 if n < 281474976710656 => {

            let a = 1 + rng_int(rng, 100000) as i64;
            let m = n + a + 1 + rng_int(rng, 100000) as i64;
            paren(bin("-", bin("%", num(n + a), num(m)), num(a)))
        }
        1 => {
            let a = n + 1 + rng_int(rng, 100000) as i64;
            paren(bin("-", num(a), num(a - n)))
        }
        _ => {
            let d = 7 + rng_int(rng, 91) as i64;
            let q = n / d;
            let rem = n - q * d;
            let a = 1000 + rng_int(rng, 90000) as i64;
            let core = if rem == 0 {
                bin("*", num(q), num(d))
            } else {
                bin("+", bin("*", num(q), num(d)), num(rem))
            };
            paren(bin("-", bin("+", core, num(a)), num(a)))
        }
    }
}

fn split_integer(n: i64, rng: &mut Rng) -> Value {
    let core = split_integer_core(n, rng);
    if n < 1000 || n > 9007199254440991 {
        return core;
    }
    let a = 1000 + rng_int(rng, 90000) as i64;
    match rng_int(rng, 3) {
        0 => {
            let m = n + a + 1 + rng_int(rng, 90000) as i64;
            paren(bin("-", bin("%", bin("+", core, num(a)), num(m)), num(a)))
        }
        1 => paren(bin("-", bin("+", core, split_integer_core(a, rng)), num(a))),
        _ => paren(bin("+", bin("-", core, num(a)), split_integer_core(a, rng))),
    }
}

struct Anchor {
    name: String,
    value: i64,
    stmt: Value,
}

fn short_name(rng: &mut Rng, used: &mut FastSet<String>) -> String {
    const START: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
    const PART: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_0123456789";
    loop {
        let mut name = String::new();
        name.push(START[rng_int(rng, START.len())] as char);
        let len = 1 + rng_int(rng, 2);
        for _ in 0..len {
            name.push(PART[rng_int(rng, PART.len())] as char);
        }

        const KEYWORDS: &[&str] = &[
            "and", "break", "continue", "do", "else", "elseif", "end",
            "export", "false", "for", "function", "goto", "if", "in",
            "local", "nil", "not", "or", "repeat", "return", "then",
            "true", "type", "typeof", "until", "while",
        ];
        if !used.contains(&name) && !KEYWORDS.contains(&name.as_str()) {
            used.insert(name.clone());
            return name;
        }
    }
}

fn make_anchors(ast: &Value, rng: &mut Rng) -> Vec<Anchor> {
    let body = match get(ast, "body") {
        Some(Value::Array(b)) => b,
        _ => return Vec::new(),
    };
    let mut top_locals = 0usize;
    for stmt in body {
        match type_of(stmt) {
            "LocalStatement" => {
                if let Some(Value::Array(vars)) = get(stmt, "vars") {
                    top_locals += vars.len();
                }
            }
            "LocalFunctionStatement" => top_locals += 1,
            _ => {}
        }
    }

    if top_locals > 180 {
        return Vec::new();
    }
    let mut used = collect_names(ast);
    let mut anchors = Vec::new();
    for _ in 0..3 {
        let name = short_name(rng, &mut used);
        let seed = 1000 + rng_int(rng, 999000) as i64;
        let mul = 33 + 2 * rng_int(rng, 240) as i64;
        let coef = 7 + rng_int(rng, 991) as i64;
        let add = rng_int(rng, 10000) as i64;
        let modulus = 900001 + rng_int(rng, 99999) as i64;
        let iter = 61 + rng_int(rng, 113) as i64;
        let mut state = seed;
        for j in 1..=iter {
            state = (state * mul + j * coef + add) % modulus;
        }
        let value = 10000 + (state % 90000);
        let stmt = local_stmt(
            &name,
            Some(call(
                paren(json!({
                    "type": "FunctionExpression",
                    "params": [],
                    "body": [
                        local_stmt("s", Some(num(seed))),
                        {
                            "type": "ForNumericStatement",
                            "var": id("i"),
                            "start": num(1),
                            "end": num(iter),
                            "body": [
                                assign_stmt(id("s"), bin("%",
                                    bin("+", bin("+", bin("*", id("s"), num(mul)),
                                        bin("*", id("i"), num(coef))), num(add)),
                                    num(modulus))),
                            ],
                        },
                        {
                            "type": "ReturnStatement",
                            "values": [bin("+", num(10000), bin("%", id("s"), num(90000)))],
                        },
                    ],
                })),
                Vec::new(),
            )),
        );
        anchors.push(Anchor { name, value, stmt });
    }
    anchors
}

fn anchor_expr(n: i64, anchors: &[Anchor], rng: &mut Rng) -> Value {
    if anchors.is_empty() || n > 9007199253740991 {
        return split_integer(n, rng);
    }
    let a = &anchors[rng_int(rng, anchors.len())];
    let p = 2 + rng_int(rng, 4) as i64;
    let digits = (n as f64 + 1.0).log10().ceil() as i32;
    let bucket = 10i64.pow(digits.max(3) as u32);
    let m = bucket + 7 + rng_int(rng, (2 * bucket) as usize) as i64;
    if rng_int(rng, 2) == 0 {
        let q = 1 + rng_int(rng, 2) as i64;
        if let Some(c) = n
            .checked_add(p * a.value)
            .and_then(|v| v.checked_add(q * m))
        {
            if c <= 9007199254740991 {
                return paren(bin(
                    "%",
                    bin("-", num(c), bin("*", num(p), id(&a.name))),
                    num(m),
                ));
            }
        }
    } else {
        let q = (p * a.value) / m + 1 + rng_int(rng, 2) as i64;
        if let Some(c) = n
            .checked_sub(p * a.value)
            .and_then(|v| v.checked_add(q * m))
        {
            if c > 0 && c <= 9007199254740991 {
                return paren(bin(
                    "%",
                    bin("+", num(c), bin("*", num(p), id(&a.name))),
                    num(m),
                ));
            }
        }
    }

    let b = &anchors[rng_int(rng, anchors.len())];
    let q = 2 + rng_int(rng, 4) as i64;
    if let Some(c) = n
        .checked_add(p * a.value)
        .and_then(|v| v.checked_sub(q * b.value))
    {
        if c > 0 && c <= 9007199254740991 {
            return paren(bin(
                "+",
                bin("-", num(c), bin("*", num(p), id(&a.name))),
                bin("*", num(q), id(&b.name)),
            ));
        }
    }
    split_integer(n, rng)
}

fn parse_int_literal(raw: &str) -> Option<i64> {
    let cleaned: String = raw.chars().filter(|c| *c != '_').collect();
    let n: i64 = if let Some(hex) = cleaned
        .strip_prefix("0x")
        .or_else(|| cleaned.strip_prefix("0X"))
    {
        if hex.is_empty() || !hex.chars().all(|c| c.is_ascii_hexdigit()) {
            return None;
        }
        i64::from_str_radix(hex, 16).ok()?
    } else {
        if cleaned.is_empty() || !cleaned.chars().all(|c| c.is_ascii_digit()) {
            return None;
        }
        cleaned.parse().ok()?
    };

    if n.unsigned_abs() > 9007199254740991 {
        return None;
    }
    Some(n)
}

fn parse_decimal_literal(raw: &str) -> Option<(i64, usize)> {
    let cleaned: String = raw.chars().filter(|c| *c != '_').collect();
    let (int_part, frac_part) = cleaned.split_once('.')?;
    if int_part.is_empty() && frac_part.is_empty() {
        return None;
    }
    if !int_part.chars().all(|c| c.is_ascii_digit())
        || !frac_part.chars().all(|c| c.is_ascii_digit())
    {
        return None;
    }
    let frac = frac_part.trim_end_matches('0');
    if frac.is_empty() {
        return None;
    }
    let k = frac.len();
    if k > 22 {
        return None;
    }
    let digits = format!("{}{}", int_part, frac);
    let digits = digits.trim_start_matches('0');
    if digits.is_empty() || digits.len() > 16 {
        return None;
    }
    let numerator: i64 = digits.parse().ok()?;
    if numerator > (1i64 << 53) - 1 - 100000 {
        return None;
    }
    Some((numerator, k))
}

fn split_float(
    mut numerator: i64,
    mut k: usize,
    rng: &mut Rng,
    anchors: &[Anchor],
    cold: bool,
) -> Value {

    while numerator < 1000 && k < 22 && numerator * 10 < 9007199254740992 {
        numerator *= 10;
        k += 1;
    }
    let original = numerator as f64 / 10f64.powi(k as i32);
    let mut denom_value: Option<i64> = if k <= 18 {
        Some(10i64.pow(k as u32))
    } else {
        None
    };
    if let Some(d) = denom_value {
        let factors = [3i64, 7, 9, 11, 13, 17, 19, 21, 27, 31];
        for _ in 0..4 {
            let f = factors[rng_int(rng, factors.len())];
            if numerator * f <= 4503599627370496
                && d.checked_mul(f).map(|v| v <= 4503599627370496).unwrap_or(false)
                && (numerator * f) as f64 / (d * f) as f64 == original
            {
                numerator *= f;
                denom_value = Some(d * f);
                break;
            }
        }
    }
    let encode = |v: i64, rng: &mut Rng| -> Value {
        if cold && !anchors.is_empty() {
            anchor_expr(v, anchors, rng)
        } else {
            split_integer(v, rng)
        }
    };
    let num_expr = encode(numerator, rng);
    let den_expr = match denom_value {
        Some(d) if d >= 2 && d <= 9007199254440991 => encode(d, rng),
        _ => {
            let s = format!("1{}", "0".repeat(k));
            json!({ "type": "NumberLiteral", "value": s, "raw": s })
        }
    };
    paren(bin("/", num_expr, den_expr))
}

fn split_numbers(
    node: &mut Value,
    rng: &mut Rng,
    anchors: &[Anchor],
    loop_depth: usize,
) -> Option<Value> {
    match node {
        Value::Array(items) => {
            for item in items.iter_mut() {
                if let Some(replaced) = split_numbers(item, rng, anchors, loop_depth) {
                    *item = replaced;
                }
            }
            None
        }
        Value::Object(_) => {
            let kind = type_of(node).to_string();
            if kind == "NumberLiteral" {
                let raw = match get(node, "raw") {
                    Some(Value::String(s)) => s.clone(),
                    _ => get_str(node, "value").unwrap_or("").to_string(),
                };
                let cold = loop_depth == 0;
                if let Some(n) = parse_int_literal(&raw) {
                    if n < 2 || n > 9007199254440991 {
                        return None;
                    }
                    return Some(if cold && !anchors.is_empty() {
                        anchor_expr(n, anchors, rng)
                    } else {
                        split_integer(n, rng)
                    });
                }
                let (numerator, k) = parse_decimal_literal(&raw)?;
                return Some(split_float(numerator, k, rng, anchors, cold));
            }
            if kind == "TypeofType" {
                if let Some(expr) = node.as_object_mut().and_then(|o| o.get_mut("expression")) {
                    if let Some(replaced) = split_numbers(expr, rng, anchors, loop_depth) {
                        *expr = replaced;
                    }
                }
                return None;
            }
            if kind.ends_with("Type") {
                return None;
            }

            if kind == "IndexExpression"
                && get(node, "index").map(|i| type_of(i) == "NumberLiteral").unwrap_or(false)
            {
                if let Some(obj) = node.as_object_mut().and_then(|o| o.get_mut("object")) {
                    if let Some(replaced) = split_numbers(obj, rng, anchors, loop_depth) {
                        *obj = replaced;
                    }
                }
                return None;
            }

            let loop_fields: Option<(&[&str], &[&str])> = match kind.as_str() {
                "ForNumericStatement" => Some((&["start", "end", "step"], &["body"])),
                "ForInStatement" => Some((&["iter"], &["body"])),
                "WhileStatement" | "RepeatStatement" => {
                    Some((&[], &["condition", "body"]))
                }
                _ => None,
            };
            if let Some((cold_fields, hot_fields)) = loop_fields {
                for key in cold_fields {
                    if let Some(child) =
                        node.as_object_mut().and_then(|o| o.get_mut(*key))
                    {
                        if let Some(replaced) =
                            split_numbers(child, rng, anchors, loop_depth)
                        {
                            *child = replaced;
                        }
                    }
                }
                for key in hot_fields {
                    if let Some(child) =
                        node.as_object_mut().and_then(|o| o.get_mut(*key))
                    {
                        if let Some(replaced) =
                            split_numbers(child, rng, anchors, loop_depth + 1)
                        {
                            *child = replaced;
                        }
                    }
                }
                return None;
            }
            if let Value::Object(map) = node {
                for (k, child) in map.iter_mut() {
                    if k != "loc" {
                        if let Some(replaced) =
                            split_numbers(child, rng, anchors, loop_depth)
                        {
                            *child = replaced;
                        }
                    }
                }
            }
            None
        }
        _ => None,
    }
}

fn is_pure(node: &Value) -> bool {
    match type_of(node) {
        "Identifier" | "NumberLiteral" | "StringLiteral" | "BooleanLiteral"
        | "NilLiteral" | "FunctionExpression" => true,
        "ParenExpression" => get(node, "expression").map(is_pure).unwrap_or(false),
        "UnaryExpression" => {
            matches!(get_str(node, "operator"), Some("-" | "not"))
                && get(node, "argument").map(is_pure).unwrap_or(false)
        }
        "IndexExpression" => {

            get(node, "object").map(|o| type_of(o) == "Identifier").unwrap_or(false)
                && get(node, "index").map(|i| type_of(i) == "NumberLiteral").unwrap_or(false)
        }
        "TableConstructor" => match get(node, "fields") {
            Some(Value::Array(fields)) => fields.iter().all(|f| {
                (get_str(f, "kind") != Some("index")
                    || get(f, "index").map(is_pure).unwrap_or(false))
                    && get(f, "value").map(is_pure).unwrap_or(false)
            }),
            _ => false,
        },
        "BinaryExpression" => {

            matches!(
                get_str(node, "operator"),
                Some("==" | "~=" | "<" | "<=" | ">" | ">=" | "and" | "or"
                    | "+" | "-" | "*" | "%" | "^")
            ) && get(node, "left").map(is_pure).unwrap_or(false)
                && get(node, "right").map(is_pure).unwrap_or(false)
        }
        _ => false,
    }
}

fn is_boolean_valued(node: &Value) -> bool {
    match type_of(node) {
        "BooleanLiteral" => true,
        "ParenExpression" => get(node, "expression").map(is_boolean_valued).unwrap_or(false),
        "UnaryExpression" => get_str(node, "operator") == Some("not"),
        "BinaryExpression" => match get_str(node, "operator") {
            Some("==" | "~=" | "<" | "<=" | ">" | ">=") => true,
            Some("and" | "or") => {
                get(node, "left").map(is_boolean_valued).unwrap_or(false)
                    && get(node, "right").map(is_boolean_valued).unwrap_or(false)
            }
            _ => false,
        },
        _ => false,
    }
}

fn stir_expressions(node: &mut Value, rng: &mut Rng) {
    match node {
        Value::Array(items) => {
            for item in items.iter_mut() {
                stir_expressions(item, rng);
            }
        }
        Value::Object(_) => {
            let kind = type_of(node).to_string();
            if kind.ends_with("Type") && kind != "TypeofType" {
                return;
            }
            if kind == "IfStatement" {
                let no_elseif = match get(node, "elseifClauses") {
                    Some(Value::Array(c)) => c.is_empty(),
                    _ => true,
                };
                let has_else = match get(node, "elseBody") {
                    Some(Value::Array(b)) => !b.is_empty(),
                    _ => false,
                };
                if no_elseif && has_else && rng_int(rng, 2) == 0 {
                    if let Value::Object(map) = node {
                        let then_body = map.remove("thenBody");
                        let else_body = map.remove("elseBody");
                        if let (Some(t), Some(e)) = (then_body, else_body) {
                            map.insert("thenBody".to_string(), e);
                            map.insert("elseBody".to_string(), t);
                        }
                        if let Some(cond) = map.remove("condition") {
                            map.insert(
                                "condition".to_string(),
                                json!({
                                    "type": "UnaryExpression",
                                    "operator": "not",
                                    "argument": paren(cond),
                                }),
                            );
                        }
                    }
                }
            }
            if kind == "BinaryExpression" {

                let op = get_str(node, "operator").unwrap_or("").to_string();
                let swap_ok = match op.as_str() {
                    "==" | "~=" => {
                        get(node, "left").map(is_pure).unwrap_or(false)
                            && get(node, "right").map(is_pure).unwrap_or(false)
                    }
                    "and" | "or" => {
                        get(node, "left").map(is_boolean_valued).unwrap_or(false)
                            && get(node, "right").map(is_boolean_valued).unwrap_or(false)
                            && get(node, "left").map(is_pure).unwrap_or(false)
                            && get(node, "right").map(is_pure).unwrap_or(false)
                    }
                    _ => false,
                };
                if swap_ok && rng_int(rng, 2) == 0 {
                    if let Value::Object(map) = node {
                        let left = map.remove("left");
                        let right = map.remove("right");
                        if let (Some(l), Some(r)) = (left, right) {
                            map.insert("left".to_string(), r);
                            map.insert("right".to_string(), l);
                        }
                    }
                }
                let flipped = match get_str(node, "operator") {
                    Some("<") => Some(">"),
                    Some("<=") => Some(">="),
                    Some(">") => Some("<"),
                    Some(">=") => Some("<="),
                    _ => None,
                };
                if let Some(op) = flipped {
                    let pure = get(node, "left").map(is_pure).unwrap_or(false)
                        && get(node, "right").map(is_pure).unwrap_or(false);
                    if pure && rng_int(rng, 2) == 0 {
                        if let Value::Object(map) = node {
                            let left = map.remove("left");
                            let right = map.remove("right");
                            if let (Some(l), Some(r)) = (left, right) {
                                map.insert("left".to_string(), r);
                                map.insert("right".to_string(), l);
                            }
                            map.insert("operator".to_string(), json!(op));
                        }
                    }
                }
            }
            if let Value::Object(map) = node {
                for (k, child) in map.iter_mut() {
                    if k != "loc" {
                        stir_expressions(child, rng);
                    }
                }
            }
        }
        _ => {}
    }
}

fn collect_idents(node: &Value, out: &mut FastSet<String>) {
    match node {
        Value::Array(items) => {
            for item in items {
                collect_idents(item, out);
            }
        }
        Value::Object(map) => {
            if type_of(node) == "Identifier" {
                if let Some(name) = get_str(node, "name") {
                    if !out.contains(name) {
                        out.insert(name.to_string());
                    }
                }
            }
            for (k, child) in map {
                if k != "loc" {
                    collect_idents(child, out);
                }
            }
        }
        _ => {}
    }
}

fn flatten_chunk(ast: &mut Value, rng: &mut Rng, anchors: &[Anchor]) -> bool {
    let body_all = match get(ast, "body") {
        Some(Value::Array(b)) => b,
        _ => return false,
    };

    let mut prefix_count = 0usize;
    while prefix_count < body_all.len() {
        let stmt = &body_all[prefix_count];
        let is_anchor = type_of(stmt) == "LocalStatement"
            && match get(stmt, "vars") {
                Some(Value::Array(vars)) => {
                    vars.len() == 1
                        && get_str(&vars[0], "name")
                            .map(|n| anchors.iter().any(|a| a.name == n))
                            .unwrap_or(false)
                }
                _ => false,
            };
        if !is_anchor {
            break;
        }
        prefix_count += 1;
    }
    let body = &body_all[prefix_count..];
    let body_len = body.len();
    if body_len < 8 {
        return false;
    }

    let mut top_locals: Vec<String> = Vec::new();
    let mut seen: FastSet<String> = FastSet::default();
    let mut decl_index: crate::FastMap<String, usize> = crate::FastMap::default();
    for (i, stmt) in body.iter().enumerate() {
        match type_of(stmt) {
            "TypeStatement" | "ExportTypeStatement" | "TypeFunctionStatement"
            | "ExportTypeFunctionStatement" => return false,
            _ => {}
        }
        let names: Vec<String> = match type_of(stmt) {
            "LocalStatement" => match get(stmt, "vars") {
                Some(Value::Array(vars)) => vars
                    .iter()
                    .filter_map(|v| get_str(v, "name").map(|s| s.to_string()))
                    .collect(),
                _ => Vec::new(),
            },
            "LocalFunctionStatement" => match get_str(stmt, "name") {
                Some(n) => vec![n.to_string()],
                None => Vec::new(),
            },
            _ => Vec::new(),
        };

        if type_of(stmt) == "LocalStatement" {
            if let Some(Value::Array(vars)) = get(stmt, "vars") {
                if vars.len() != names.len() {
                    return false;
                }
            }
        }
        for name in names {
            if seen.contains(&name) {
                return false;
            }
            seen.insert(name.clone());
            decl_index.insert(name.clone(), i);
            top_locals.push(name);
        }
    }
    if top_locals.len() > 170 {
        return false;
    }

    for (i, stmt) in body.iter().enumerate() {
        let mut refs: FastSet<String> = FastSet::default();
        collect_idents(stmt, &mut refs);
        for name in &refs {
            if let Some(&at) = decl_index.get(name) {
                if at >= i && type_of(stmt) != "LocalFunctionStatement" {
                    return false;
                }
                if at > i {
                    return false;
                }
            }
        }
    }

    let fine = body_len <= 600;
    let mut group_sizes: Vec<usize> = Vec::new();
    let mut remaining = body_len;
    while remaining > 0 {
        let size = (if fine { 2 + rng_int(rng, 4) } else { 4 + rng_int(rng, 7) }).min(remaining);
        group_sizes.push(size);
        remaining -= size;
    }
    if group_sizes.len() < 3 {
        return false;
    }

    let mut used = collect_names(ast);
    let state_name = short_name(rng, &mut used);
    drop(used);

    let mut states: FastSet<i64> = FastSet::default();
    let mut state_of: Vec<i64> = Vec::new();
    for _ in 0..group_sizes.len() {
        let mut v;
        loop {
            v = 1000 + rng_int(rng, 900000) as i64;
            if !states.contains(&v) {
                break;
            }
        }
        states.insert(v);
        state_of.push(v);
    }
    let mut terminal;
    loop {
        terminal = 1000 + rng_int(rng, 900000) as i64;
        if !states.contains(&terminal) {
            break;
        }
    }

    let split_state = |v: i64, rng: &mut Rng| -> Value {
        if !anchors.is_empty() {
            return anchor_expr(v, anchors, rng);
        }
        let a = 1 + rng_int(rng, 50000) as i64;
        match rng_int(rng, 3) {
            0 => bin("-", num(v + a), num(a)),
            1 => bin("+", num(a), num(v - a)),
            _ => {

                let m = v + a + 1 + rng_int(rng, 50000) as i64;
                paren(bin("-", bin("%", num(v + a), num(m)), num(a)))
            }
        }
    };

    let mut body_owned: Vec<Value> = match ast.as_object_mut().and_then(|o| o.get_mut("body")) {
        Some(Value::Array(b)) => std::mem::take(b),
        _ => return false,
    };
    let prefix_owned: Vec<Value> = body_owned.drain(..prefix_count).collect();
    let mut groups: Vec<Vec<Value>> = Vec::new();
    for size in &group_sizes {
        groups.push(body_owned.drain(..*size).collect());
    }

    let mut branches: Vec<Option<(i64, Vec<Value>)>> = Vec::new();
    for (gi, group) in groups.into_iter().enumerate() {
        let next = if gi + 1 < state_of.len() { state_of[gi + 1] } else { terminal };
        let mut stmts: Vec<Value> = Vec::new();
        let mut has_return = false;
        for mut stmt in group {
            match type_of(&stmt) {
                "LocalStatement" => {
                    let values = crate::take(&mut stmt, "values");
                    if let Some(Value::Array(values)) = values {
                        if !values.is_empty() {
                            let vars: Vec<Value> = match get(&stmt, "vars") {
                                Some(Value::Array(vars)) => vars
                                    .iter()
                                    .filter_map(|v| get_str(v, "name").map(id))
                                    .collect(),
                                _ => Vec::new(),
                            };
                            stmts.push(json!({
                                "type": "AssignmentStatement",
                                "vars": vars,
                                "values": values,
                            }));
                        }
                    }
                }
                "LocalFunctionStatement" => {
                    let name = get_str(&stmt, "name").unwrap_or("").to_string();
                    let mut func = serde_json::Map::new();
                    func.insert("type".into(), json!("FunctionExpression"));
                    for key in ["params", "body", "generics", "returnType", "attributes"] {
                        if let Some(v) = crate::take(&mut stmt, key) {
                            func.insert(key.into(), v);
                        }
                    }
                    stmts.push(assign_stmt(id(&name), Value::Object(func)));
                }
                _ => {

                    let is_return = type_of(&stmt) == "ReturnStatement";
                    stmts.push(stmt);
                    if is_return {
                        has_return = true;
                        break;
                    }
                }
            }
        }
        if !has_return {
            stmts.push(assign_stmt(id(&state_name), split_state(next, rng)));
        }
        branches.push(Some((state_of[gi], stmts)));
    }

    let dummy_count = (group_sizes.len() / 8).clamp(1, 24);
    for _ in 0..dummy_count {
        let mut v;
        loop {
            v = 1000 + rng_int(rng, 900000) as i64;
            if !states.contains(&v) && v != terminal {
                break;
            }
        }
        states.insert(v);
        let target = state_of[rng_int(rng, state_of.len())];
        branches.push(Some((
            v,
            vec![assign_stmt(id(&state_name), split_state(target, rng))],
        )));
    }

    let mut order: Vec<usize> = (0..branches.len()).collect();
    for i in (1..order.len()).rev() {
        let j = rng_int(rng, i + 1);
        order.swap(i, j);
    }

    let mut dispatch: Option<Value> = None;
    for &bi in order.iter().rev() {
        let (state, stmts) = branches[bi].take().unwrap();
        let condition = bin("==", id(&state_name), split_state(state, rng));
        match dispatch {
            None => {
                dispatch = Some(json!({
                    "type": "IfStatement",
                    "condition": condition,
                    "thenBody": stmts,
                    "elseifClauses": [],
                    "elseBody": [{ "type": "BreakStatement" }],
                }));
            }
            Some(mut d) => {
                if let Some(Value::Array(clauses)) =
                    d.as_object_mut().and_then(|o| o.get_mut("elseifClauses"))
                {
                    clauses.insert(
                        0,
                        json!({ "condition": condition, "body": stmts }),
                    );
                }
                dispatch = Some(d);
            }
        }
    }

    let mut new_body: Vec<Value> = prefix_owned;
    if !top_locals.is_empty() {
        let vars: Vec<Value> = top_locals
            .iter()
            .map(|name| json!({ "name": name }))
            .collect();
        new_body.push(json!({
            "type": "LocalStatement",
            "vars": vars,
            "values": [],
        }));
    }
    new_body.push(json!({
        "type": "LocalStatement",
        "vars": [{ "name": state_name }],
        "values": [split_state(state_of[0], rng)],
    }));
    new_body.push(json!({
        "type": "WhileStatement",
        "condition": { "type": "BooleanLiteral", "value": true },
        "body": [dispatch.unwrap()],
    }));
    if let Some(Value::Array(b)) = ast.as_object_mut().and_then(|o| o.get_mut("body")) {
        *b = new_body;
    }
    true
}

pub fn perf_harden(ast: &mut Value) {
    let mut rng = Rng::new(None);
    stir_expressions(ast, &mut rng);
    let anchors = make_anchors(ast, &mut rng);
    split_numbers(ast, &mut rng, &anchors, 0);
    if !anchors.is_empty() {

        if let Some(Value::Array(body)) =
            ast.as_object_mut().and_then(|o| o.get_mut("body"))
        {
            for (i, anchor) in anchors.iter().enumerate() {
                body.insert(i, anchor.stmt.clone());
            }
        }
    }
    flatten_chunk(ast, &mut rng, &anchors);
}
