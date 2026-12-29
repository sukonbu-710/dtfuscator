use std::cell::RefCell;
use crate::FastSet;
use std::rc::Rc;

use serde_json::Value;

use crate::lexer::lex;
use crate::parser::{parse_with_errors, props, push_field};
use crate::printer::print_chunk;

const KNOWN_GLOBALS: &[&str] = &[
    "print", "warn", "error", "assert", "pcall", "xpcall", "tostring",
    "tonumber", "type", "typeof", "select", "next", "pairs", "ipairs",
    "rawget", "rawset", "rawequal", "rawlen", "getmetatable",
    "setmetatable", "getfenv", "setfenv", "loadstring",
    "math", "string", "table", "bit32", "buffer", "coroutine", "task",
    "debug", "os", "utf8",
    "game", "workspace", "script", "plugin", "shared", "_G", "_VERSION",
    "newproxy", "tick", "time", "wait", "spawn", "delay",
    "settings", "UserSettings", "Instance", "Vector3", "Vector2",
    "CFrame", "Color3", "BrickColor", "UDim", "UDim2", "Rect",
    "Region3", "Enum", "Random", "DateTime", "TweenInfo", "NumberRange",
    "NumberSequence", "ColorSequence",
    "PhysicalProperties", "Axes", "Faces", "CatalogSearchParams",
    "RaycastParams", "OverlapParams",
    "getgenv", "getrenv", "gethui", "identifyexecutor", "checkcaller",
    "iscclosure", "require", "self",
];

struct Scope {
    parent: Option<Rc<Scope>>,
    names: RefCell<FastSet<String>>,
}

impl Scope {
    fn new(parent: Option<Rc<Scope>>) -> Rc<Scope> {
        Rc::new(Scope {
            parent,
            names: RefCell::new(FastSet::default()),
        })
    }
    fn declare(&self, name: Option<&Value>) {
        self.names.borrow_mut().insert(name_key(name));
    }
    fn has(&self, name: Option<&Value>) -> bool {
        let key = name_key(name);
        let mut cur: Option<&Scope> = Some(self);
        while let Some(scope) = cur {
            if scope.names.borrow().contains(&key) {
                return true;
            }
            cur = scope.parent.as_deref();
        }
        false
    }
}

fn name_key(name: Option<&Value>) -> String {
    match name {
        None => "undefined".into(),
        Some(Value::String(s)) => format!("s:{}", s),
        Some(v) => format!("j:{}", crate::parser::json_stringify(v)),
    }
}

fn arr<'a>(node: &'a Value, key: &str) -> &'a [Value] {
    match crate::get(node, key) {
        Some(Value::Array(items)) => items,
        _ => &[],
    }
}

struct Walker {
    statements: u64,
    functions: u64,
    locals: u64,
    globals: Vec<Value>,
    global_set: FastSet<String>,
    features: Vec<String>,
    feature_set: FastSet<String>,
    feature_suppressed: usize,
}

impl Walker {
    fn add_feature(&mut self, f: &str) {
        if self.feature_suppressed > 0 {
            return;
        }
        if self.feature_set.insert(f.to_string()) {
            self.features.push(f.to_string());
        }
    }

    fn add_stmt_feature(&mut self, f: &str, count_stmts: bool) {
        if count_stmts {
            self.add_feature(f);
        }
    }

    fn add_global(&mut self, name: Option<&Value>, scope: &Scope) {
        if scope.has(name) {
            return;
        }
        if self.global_set.insert(name_key(name)) {

            self.globals.push(name.cloned().unwrap_or(Value::Null));
        }
    }

    fn walk_type(&mut self, t: &Value, scope: &Rc<Scope>) {
        if !t.is_object() {
            return;
        }
        if crate::type_of(t) == "TypeofType" {
            if let Some(expr) = crate::get(t, "expression") {
                self.walk_expr(expr, scope, false);
            }
        }
        if let Value::Object(fields) = t {
            for (k, v) in fields {
                if k == "loc" || k == "expression" {
                    continue;
                }
                match v {
                    Value::Array(items) => {
                        for item in items {
                            self.walk_type(item, scope);
                        }
                    }
                    Value::Object(_) => self.walk_type(v, scope),
                    _ => {}
                }
            }
        }
    }

    fn walk_function(
        &mut self,
        node: &Value,
        scope: &Rc<Scope>,
        count_as_function: bool,
    ) {
        if count_as_function {
            self.functions += 1;
        }
        if !arr(node, "attributes").is_empty() {
            self.add_stmt_feature("attributes", count_as_function);
        }
        let inner = Scope::new(Some(scope.clone()));
        for p in arr(node, "params") {
            let variadic = crate::truthy(crate::get(p, "variadic"))
                || crate::get_str(p, "name") == Some("...");
            if !variadic {
                inner.declare(crate::get(p, "name"));
            }
            if let Some(annotation) = crate::get(p, "typeAnnotation") {
                if crate::truthy(Some(annotation)) {
                    self.walk_type(annotation, scope);
                }
            }
        }
        if let Some(return_type) = crate::get(node, "returnType") {
            if crate::truthy(Some(return_type)) {
                self.walk_type(return_type, scope);
            }
        }
        self.walk_block(arr(node, "body"), &inner, count_as_function);
    }

    fn walk_expr(&mut self, node: &Value, scope: &Rc<Scope>, in_table: bool) {
        if !node.is_object() {
            return;
        }
        match crate::type_of(node) {
            "Identifier" => {
                self.add_global(crate::get(node, "name"), scope);
            }
            "VarargExpression" => {
                self.add_feature("varargs");
            }
            "BinaryExpression" => {
                if let Some(left) = crate::get(node, "left") {
                    self.walk_expr(left, scope, in_table);
                }
                if let Some(right) = crate::get(node, "right") {
                    self.walk_expr(right, scope, in_table);
                }
            }
            "UnaryExpression" => {
                if let Some(argument) = crate::get(node, "argument") {
                    self.walk_expr(argument, scope, in_table);
                }
            }
            "ParenExpression" => {
                if let Some(expression) = crate::get(node, "expression") {
                    self.walk_expr(expression, scope, in_table);
                }
            }
            "CallExpression" => {
                if let Some(callee) = crate::get(node, "callee") {
                    self.walk_expr(callee, scope, false);
                }
                for a in arr(node, "args") {
                    self.walk_expr(a, scope, false);
                }
            }
            "MethodCallExpression" => {
                self.add_feature("method-calls");
                if let Some(object) = crate::get(node, "object") {
                    self.walk_expr(object, scope, false);
                }
                for a in arr(node, "args") {
                    self.walk_expr(a, scope, false);
                }
            }
            "IndexExpression" => {
                if let Some(object) = crate::get(node, "object") {
                    self.walk_expr(object, scope, false);
                }
                if let Some(index) = crate::get(node, "index") {
                    self.walk_expr(index, scope, false);
                }
            }
            "MemberExpression" => {
                if let Some(object) = crate::get(node, "object") {
                    self.walk_expr(object, scope, false);
                }
            }
            "TableConstructor" => {
                for f in arr(node, "fields") {
                    if crate::get_str(f, "kind") == Some("index") {
                        if let Some(index) = crate::get(f, "index") {
                            self.walk_expr(index, scope, in_table);
                        }
                    }
                    if let Some(value) = crate::get(f, "value") {
                        self.walk_expr(value, scope, true);
                    }
                }
            }
            "FunctionExpression" => {
                if !in_table {
                    self.add_feature("anonymous-functions");
                }

                let inner = Scope::new(Some(scope.clone()));
                for p in arr(node, "params") {
                    let variadic = crate::truthy(crate::get(p, "variadic"))
                        || crate::get_str(p, "name") == Some("...");
                    if !variadic {
                        inner.declare(crate::get(p, "name"));
                    }
                }
                if in_table {
                    self.feature_suppressed += 1;
                }
                self.walk_block(arr(node, "body"), &inner, false);
                if in_table {
                    self.feature_suppressed -= 1;
                }
            }
            "TypeAssertion" => {
                self.add_feature("type-assertion");
                if let Some(expression) = crate::get(node, "expression") {
                    self.walk_expr(expression, scope, false);
                }
                if let Some(asserted) = crate::get(node, "assertedType") {
                    self.walk_type(asserted, scope);
                }
            }
            "IfElseExpression" => {
                self.add_feature("if-else-expression");
                if let Some(condition) = crate::get(node, "condition") {
                    self.walk_expr(condition, scope, false);
                }
                if let Some(then_exp) = crate::get(node, "thenExp") {
                    self.walk_expr(then_exp, scope, false);
                }
                for c in arr(node, "elseifClauses") {
                    if let Some(condition) = crate::get(c, "condition") {
                        self.walk_expr(condition, scope, false);
                    }
                    if let Some(value) = crate::get(c, "value") {
                        self.walk_expr(value, scope, false);
                    }
                }
                if let Some(else_exp) = crate::get(node, "elseExp") {
                    self.walk_expr(else_exp, scope, false);
                }
            }
            "StringInterpolation" => {
                let mut has_expr = false;
                for part in arr(node, "parts") {
                    if !part.is_string() {
                        has_expr = true;
                        self.walk_expr(part, scope, false);
                    }
                }
                if has_expr {
                    self.add_feature("string-interpolation");
                }
            }
            _ => {}
        }
    }

    fn walk_var(&mut self, node: &Value, scope: &Rc<Scope>) {
        if crate::type_of(node) == "Identifier" {
            self.add_global(crate::get(node, "name"), scope);
        } else {
            self.walk_expr(node, scope, false);
        }
    }

    fn walk_block(
        &mut self,
        stmts: &[Value],
        scope: &Rc<Scope>,
        count_stmts: bool,
    ) {
        for stmt in stmts {
            self.walk_stmt(stmt, scope, count_stmts);
        }
    }

    fn walk_stmt(&mut self, node: &Value, scope: &Rc<Scope>, count_stmts: bool) {
        if count_stmts {
            self.statements += 1;
        }
        match crate::type_of(node) {
            "AssignmentStatement" => {
                for v in arr(node, "vars") {
                    self.walk_var(v, scope);
                }
                for v in arr(node, "values") {
                    self.walk_expr(v, scope, false);
                }
            }
            "CompoundAssignmentStatement" => {
                self.add_stmt_feature("compound-assignment", count_stmts);
                if let Some(var) = crate::get(node, "var") {
                    self.walk_var(var, scope);
                }
                if let Some(value) = crate::get(node, "value") {
                    self.walk_expr(value, scope, false);
                }
            }
            "FunctionCallStatement" => {
                if let Some(call) = crate::get(node, "call") {
                    self.walk_expr(call, scope, false);
                }
            }
            "DoStatement" => {
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block(arr(node, "body"), &inner, count_stmts);
            }
            "WhileStatement" => {
                if let Some(condition) = crate::get(node, "condition") {
                    self.walk_expr(condition, scope, false);
                }
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block(arr(node, "body"), &inner, count_stmts);
            }
            "RepeatStatement" => {
                self.add_stmt_feature("repeat-until", count_stmts);
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block(arr(node, "body"), &inner, count_stmts);

                if let Some(condition) = crate::get(node, "condition") {
                    self.walk_expr(condition, scope, false);
                }
            }
            "IfStatement" => {
                if let Some(condition) = crate::get(node, "condition") {
                    self.walk_expr(condition, scope, false);
                }
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block(arr(node, "thenBody"), &inner, count_stmts);
                for c in arr(node, "elseifClauses") {
                    if let Some(condition) = crate::get(c, "condition") {
                        self.walk_expr(condition, scope, false);
                    }
                    let inner = Scope::new(Some(scope.clone()));
                    self.walk_block(arr(c, "body"), &inner, count_stmts);
                }
                if crate::get(node, "elseBody").is_some() {
                    let inner = Scope::new(Some(scope.clone()));
                    self.walk_block(arr(node, "elseBody"), &inner, count_stmts);
                }
            }
            "ForNumericStatement" => {
                self.add_stmt_feature("for-numeric", count_stmts);
                if let Some(start) = crate::get(node, "start") {
                    self.walk_expr(start, scope, false);
                }
                if let Some(end) = crate::get(node, "end") {
                    self.walk_expr(end, scope, false);
                }
                if let Some(step) = crate::get(node, "step") {
                    if crate::truthy(Some(step)) {
                        self.walk_expr(step, scope, false);
                    }
                }
                let inner = Scope::new(Some(scope.clone()));
                inner.declare(
                    crate::get(node, "var")
                        .and_then(|v| crate::get(v, "name")),
                );
                self.walk_block(arr(node, "body"), &inner, count_stmts);
            }
            "ForInStatement" => {
                self.add_stmt_feature("for-in", count_stmts);
                for e in arr(node, "iter") {
                    self.walk_expr(e, scope, false);
                }
                let inner = Scope::new(Some(scope.clone()));
                for v in arr(node, "vars") {
                    inner.declare(crate::get(v, "name"));
                }
                self.walk_block(arr(node, "body"), &inner, count_stmts);
            }
            "FunctionStatement" => {

                self.walk_function(node, scope, count_stmts);
            }
            "LocalFunctionStatement" => {
                scope.declare(crate::get(node, "name"));
                self.walk_function(node, scope, count_stmts);
            }
            "LocalStatement" => {
                for v in arr(node, "values") {
                    self.walk_expr(v, scope, false);
                }
                for v in arr(node, "vars") {
                    if let Some(ty) = crate::get(v, "type") {
                        if crate::truthy(Some(ty)) {
                            self.walk_type(ty, scope);
                        }
                    }
                    scope.declare(crate::get(v, "name"));
                    if count_stmts {
                        self.locals += 1;
                    }
                }
            }
            "TypeStatement" | "ExportTypeStatement" => {
                self.add_stmt_feature("type-annotations", count_stmts);
                if let Some(value) = crate::get(node, "value") {
                    self.walk_type(value, scope);
                }
            }
            "TypeFunctionStatement" | "ExportTypeFunctionStatement" => {
                self.add_stmt_feature("type-functions", count_stmts);
                self.walk_function(node, scope, count_stmts);
            }
            "ReturnStatement" => {
                for v in arr(node, "values") {
                    self.walk_expr(v, scope, false);
                }
            }
            "ContinueStatement" => {
                self.add_stmt_feature("continue", count_stmts);
            }
            _ => {}
        }
    }
}

fn is_js_whitespace(ch: u16) -> bool {
    matches!(
        ch,
        0x0009 | 0x000a | 0x000b | 0x000c | 0x000d | 0x0020 | 0x00a0
            | 0x1680 | 0x2000..=0x200a | 0x2028 | 0x2029 | 0x202f | 0x205f
            | 0x3000 | 0xfeff
    )
}

fn is_word_char(ch: u16) -> bool {
    (b'a' as u16..=b'z' as u16).contains(&ch)
        || (b'A' as u16..=b'Z' as u16).contains(&ch)
        || (b'0' as u16..=b'9' as u16).contains(&ch)
        || ch == b'_' as u16
}

fn ends_with_call_paren(trimmed: &[u16]) -> bool {
    let n = trimmed.len();
    n >= 2
        && trimmed[n - 1] == b'(' as u16
        && (is_word_char(trimmed[n - 2])
            || trimmed[n - 2] == b')' as u16
            || trimmed[n - 2] == b']' as u16)
}

fn incomplete_for_header(trimmed: &[u16]) -> bool {
    let n = trimmed.len();

    for i in 0..n.saturating_sub(2) {
        if trimmed[i..i + 3] != [b'f' as u16, b'o' as u16, b'r' as u16] {
            continue;
        }

        let mut j = i;
        let mut anchored = false;
        while j > 0 && is_js_whitespace(trimmed[j - 1]) {
            j -= 1;
            if trimmed[j] == b'\n' as u16 {
                anchored = true;
            }
        }
        if j == 0 {
            anchored = true;
        }
        if !anchored {
            continue;
        }
        let mut p = i + 3;

        if p >= n || !is_js_whitespace(trimmed[p]) {
            continue;
        }
        while p < n && is_js_whitespace(trimmed[p]) {
            p += 1;
        }

        if p >= n
            || !((b'a' as u16..=b'z' as u16).contains(&trimmed[p])
                || (b'A' as u16..=b'Z' as u16).contains(&trimmed[p])
                || trimmed[p] == b'_' as u16)
        {
            continue;
        }
        p += 1;
        while p < n && is_word_char(trimmed[p]) {
            p += 1;
        }

        while p < n && is_js_whitespace(trimmed[p]) {
            p += 1;
        }
        if p >= n || trimmed[p] != b'=' as u16 {
            continue;
        }
        p += 1;

        if p == n {
            return true;
        }
        if trimmed[n - 1] == b',' as u16
            && !trimmed[p..n - 1].contains(&(b'=' as u16))
        {
            return true;
        }
    }
    false
}

fn format_parse_message(
    message: &str,
    source: &[u16],
    trimmed_len: usize,
    offset: usize,
) -> String {
    let mut msg = message.to_string();

    if let Some(rest) = msg.strip_prefix("Expected \"") {
        if let Some(inner) = rest.strip_suffix('"') {
            if !inner.is_empty() && !inner.contains('"') {
                msg = format!("Expected {}", inner);
            }
        }
    }

    for kind in ["Keyword", "Punctuator", "Number", "Identifier", "String"] {
        let prefix = format!("Unexpected {} \"", kind);
        if let Some(rest) = msg.strip_prefix(&prefix) {
            if let Some(inner) = rest.strip_suffix('"') {
                if !inner.contains(['\n', '\r', '\u{2028}', '\u{2029}']) {
                    msg = format!("Unexpected {}", kind);
                }
            }
            break;
        }
    }
    if msg == "Attributes must precede 'function' or 'local function'" {
        msg = "Attributes must precede 'function'".into();
    }
    if msg.starts_with("Expected ") && !msg.contains(", got ") {
        if offset >= trimmed_len {
            msg += ", got EOF";
        } else if offset < source.len() {

            let mut end = offset;
            while end < source.len() && !is_js_whitespace(source[end]) {
                end += 1;
            }
            if end > offset {
                let mut cut = end;
                for (idx, &ch) in source[offset..end].iter().enumerate() {
                    if matches!(
                        ch,
                        x if x == b'(' as u16
                            || x == b')' as u16
                            || x == b',' as u16
                            || x == b';' as u16
                    ) {
                        cut = offset + idx;
                        break;
                    }
                }
                msg += ", got ";
                msg += &String::from_utf16_lossy(&source[offset..cut]);
            }
        }
    }
    msg
}

fn error_entry(message: String, loc: Option<&Value>) -> Value {
    let start = loc.and_then(|l| crate::get(l, "start"));
    let mut fields: Vec<(&str, Value)> = vec![("message", Value::from(message))];
    push_field(
        &mut fields,
        "line",
        start.and_then(|s| crate::get(s, "line")).cloned(),
    );
    push_field(
        &mut fields,
        "column",
        start.and_then(|s| crate::get(s, "column")).cloned(),
    );
    fields.push(("severity", Value::from("error")));
    props(fields)
}

pub fn validate(source: &str) -> Value {
    let mut errors: Vec<Value> = Vec::new();
    let (tokens, lex_errors) = lex(source);
    for e in &lex_errors {
        let message = crate::get_str(e, "message").unwrap_or("").to_string();
        errors.push(error_entry(message, crate::get(e, "loc")));
    }
    let token_count = tokens.len() as u64;
    let mut parsed = parse_with_errors(tokens);
    let mut ast = crate::take(&mut parsed, "ast").unwrap_or(Value::Null);
    let parse_errors = arr(&parsed, "errors").to_vec();

    let units: Vec<u16> = source.encode_utf16().collect();
    let mut trimmed_len = units.len();
    while trimmed_len > 0 && is_js_whitespace(units[trimmed_len - 1]) {
        trimmed_len -= 1;
    }
    let trimmed = &units[..trimmed_len];
    let offset_of = |e: &Value| -> usize {
        crate::get(e, "loc")
            .and_then(|l| crate::get(l, "start"))
            .and_then(|s| crate::get(s, "offset"))
            .and_then(|o| o.as_f64())
            .map(|f| if f > 0.0 { f as usize } else { 0 })
            .unwrap_or(0)
    };
    let is_eof = |e: &Value| offset_of(e) >= trimmed_len;

    let ends_call_paren = ends_with_call_paren(trimmed);

    let incomplete_for = incomplete_for_header(trimmed);
    for e in &parse_errors {
        let message = crate::get_str(e, "message").unwrap_or("");
        let offset = offset_of(e);
        let next_char = units.get(offset).copied();
        let expected_expr_or_type = message.starts_with("Expected expression")
            || message.starts_with("Expected type");
        if expected_expr_or_type
            && ((is_eof(e) && !ends_call_paren)
                || next_char == Some(b'=' as u16)
                || next_char == Some(b')' as u16))
        {
            continue;
        }
        if message == "Expected \"}\"" && is_eof(e) {
            continue;
        }
        if message == "Expected \")\""
            && is_eof(e)
            && trimmed.last() == Some(&(b'(' as u16))
        {
            continue;
        }
        if incomplete_for && is_eof(e) {
            continue;
        }
        errors.push(error_entry(
            format_parse_message(message, &units, trimmed_len, offset),
            crate::get(e, "loc"),
        ));
    }

    let mut walker = Walker {
        statements: 0,
        functions: 0,
        locals: 0,
        globals: Vec::new(),
        global_set: FastSet::default(),
        features: Vec::new(),
        feature_set: FastSet::default(),
        feature_suppressed: 0,
    };
    let root_scope = Scope::new(None);
    walker.walk_block(arr(&ast, "body"), &root_scope, true);

    for name in &walker.globals {
        let known = name
            .as_str()
            .map(|s| KNOWN_GLOBALS.contains(&s))
            .unwrap_or(false);
        if !known {
            let shown = match name {
                Value::String(s) => s.clone(),
                Value::Null => "undefined".into(),
                v => crate::parser::json_stringify(v),
            };
            errors.push(props(vec![
                (
                    "message",
                    Value::from(format!(
                        "Unbekannte globale Variable: '{}' (möglicherweise Tippfehler)",
                        shown
                    )),
                ),
                ("severity", Value::from("warning")),
            ]));
        }
    }

    let stats = props(vec![
        ("tokens", Value::from(token_count)),
        ("statements", Value::from(walker.statements)),
        ("functions", Value::from(walker.functions)),
        ("locals", Value::from(walker.locals)),
        ("globals", Value::Array(walker.globals.clone())),
        (
            "features",
            Value::Array(
                walker
                    .features
                    .iter()
                    .map(|f| Value::from(f.clone()))
                    .collect(),
            ),
        ),
    ]);

    let output = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
        print_chunk(&ast)
    }))
    .ok();

    let valid = !errors
        .iter()
        .any(|e| crate::get_str(e, "severity") == Some("error"));
    let mut fields: Vec<(&str, Value)> = vec![
        ("valid", Value::Bool(valid)),
        ("errors", Value::Array(errors)),
    ];

    push_field(&mut fields, "output", output.map(Value::from));

    fn expand_locs(node: &mut Value) {
        match node {
            Value::Array(items) => {
                for item in items {
                    expand_locs(item);
                }
            }
            Value::Object(map) => {
                for (k, v) in map.iter_mut() {
                    if k == "loc" && v.is_array() {
                        *v = crate::loc_to_object(Some(v));
                    } else {
                        expand_locs(v);
                    }
                }
            }
            _ => {}
        }
    }
    expand_locs(&mut ast);
    fields.push(("ast", ast));
    fields.push(("stats", stats));
    props(fields)
}
