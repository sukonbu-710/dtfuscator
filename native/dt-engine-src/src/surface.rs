use serde_json::{json, Value};
use std::cell::RefCell;
use crate::{FastMap, FastSet};
use std::rc::Rc;

use crate::ast_util::{
    assign_stmt, bin, call, collect_names, id, index_expr, js_string, js_to_number_str,
    local_stmt, make_rng, num, rng_int, str_lit,
};
use crate::{get, get_str, kind_of, set, truthy, type_of, Kind, Rng};

fn if_stmt(condition: Value, then_body: Vec<Value>, else_body: Option<Vec<Value>>) -> Value {

    let mut node = json!({
        "type": "IfStatement",
        "condition": condition,
        "thenBody": then_body,
        "elseifClauses": [],
    });
    if let Some(else_body) = else_body {
        set(&mut node, "elseBody", Value::Array(else_body));
    }
    node
}

fn func_expr(params: &[&str], body: Vec<Value>) -> Value {
    let params: Vec<Value> = params
        .iter()
        .map(|name| {
            if *name == "..." {
                json!({ "type": "Param", "name": "...", "variadic": true })
            } else {
                json!({ "type": "Param", "name": name })
            }
        })
        .collect();
    json!({ "type": "FunctionExpression", "params": params, "body": body })
}

const KEEP_GLOBALS: [&str; 3] = ["_G", "_ENV", "self"];

struct Scope {
    parent: Option<Rc<RefCell<Scope>>>,
    names: FastSet<String>,
}

impl Scope {
    fn new(parent: Option<Rc<RefCell<Scope>>>) -> Rc<RefCell<Scope>> {
        Rc::new(RefCell::new(Scope { parent, names: FastSet::default() }))
    }
    fn declare(scope: &Rc<RefCell<Scope>>, name: &str) {
        let mut borrowed = scope.borrow_mut();
        if !borrowed.names.contains(name) {
            borrowed.names.insert(name.to_string());
        }
    }
    fn has(scope: &Rc<RefCell<Scope>>, name: &str) -> bool {
        let mut cur = Some(scope.clone());
        while let Some(s) = cur {
            let (found, parent) = {
                let borrowed = s.borrow();
                (borrowed.names.contains(name), borrowed.parent.clone())
            };
            if found {
                return true;
            }
            cur = parent;
        }
        false
    }
}

#[derive(Default)]
struct OrderedSet {
    order: Vec<String>,
    set: FastSet<String>,
}

impl OrderedSet {
    fn add(&mut self, name: &str) {
        if !self.set.contains(name) {
            self.set.insert(name.to_string());
            self.order.push(name.to_string());
        }
    }
    fn has(&self, name: &str) -> bool {
        self.set.contains(name)
    }
    fn is_empty(&self) -> bool {
        self.order.is_empty()
    }
}

struct Scrubber {
    rng: Rng,
    used: FastSet<String>,

    global_reads: OrderedSet,
    global_writes: OrderedSet,
    uses_method: bool,

    resolve_name: String,
    write_name: String,
    method_name: String,
    alias_of: FastMap<String, String>,
}

impl Scrubber {
    fn fresh(&mut self, prefix: &str) -> String {
        const CHARS: &[u8] =
            b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
        loop {
            let mut name = String::from(prefix);
            for _ in 0..3 {
                name.push(CHARS[rng_int(&mut self.rng, CHARS.len())] as char);
            }
            if !self.used.contains(&name) {
                self.used.insert(name.clone());
                return name;
            }
        }
    }

    fn collect_expr(&mut self, node: &Value, scope: &Rc<RefCell<Scope>>) {
        if !node.is_object() {
            return;
        }
        match kind_of(node) {
            Kind::Identifier => {
                if let Some(name) = get_str(node, "name") {
                    if !Scope::has(scope, name) && !KEEP_GLOBALS.contains(&name) {
                        self.global_reads.add(name);
                    }
                }
            }
            Kind::MemberExpression => {
                if let Some(obj) = get(node, "object") {
                    self.collect_expr(obj, scope);
                }
            }
            Kind::IndexExpression => {
                if let Some(obj) = get(node, "object") {
                    self.collect_expr(obj, scope);
                }
                if let Some(idx) = get(node, "index") {
                    self.collect_expr(idx, scope);
                }
            }
            Kind::MethodCallExpression => {
                self.uses_method = true;
                if let Some(obj) = get(node, "object") {
                    self.collect_expr(obj, scope);
                }
                if let Some(Value::Array(args)) = get(node, "args") {
                    for a in args {
                        self.collect_expr(a, scope);
                    }
                }
            }
            Kind::CallExpression => {
                if let Some(callee) = get(node, "callee") {
                    self.collect_expr(callee, scope);
                }
                if let Some(Value::Array(args)) = get(node, "args") {
                    for a in args {
                        self.collect_expr(a, scope);
                    }
                }
            }
            Kind::BinaryExpression => {
                if let Some(left) = get(node, "left") {
                    self.collect_expr(left, scope);
                }
                if let Some(right) = get(node, "right") {
                    self.collect_expr(right, scope);
                }
            }
            Kind::UnaryExpression | Kind::ParenExpression => {

                let child = match get(node, "argument") {
                    Some(a) if truthy(Some(a)) => Some(a),
                    _ => get(node, "expression"),
                };
                if let Some(child) = child {
                    self.collect_expr(child, scope);
                }
            }
            Kind::TableConstructor => {
                if let Some(Value::Array(fields)) = get(node, "fields") {
                    for f in fields {
                        if get_str(f, "kind") == Some("index") {
                            if let Some(idx) = get(f, "index") {
                                self.collect_expr(idx, scope);
                            }
                        }
                        if let Some(value) = get(f, "value") {
                            self.collect_expr(value, scope);
                        }
                    }
                }
            }
            Kind::FunctionExpression => self.collect_function(node, scope, false),
            Kind::TypeAssertion => {
                if let Some(e) = get(node, "expression") {
                    self.collect_expr(e, scope);
                }
            }
            Kind::IfElseExpression => {
                for key in ["condition", "thenExp"] {
                    if let Some(e) = get(node, key) {
                        self.collect_expr(e, scope);
                    }
                }
                if let Some(Value::Array(clauses)) = get(node, "elseifClauses") {
                    for c in clauses {
                        if let Some(e) = get(c, "condition") {
                            self.collect_expr(e, scope);
                        }
                        if let Some(e) = get(c, "value") {
                            self.collect_expr(e, scope);
                        }
                    }
                }
                if let Some(e) = get(node, "elseExp") {
                    self.collect_expr(e, scope);
                }
            }
            Kind::StringInterpolation => {
                if let Some(Value::Array(parts)) = get(node, "parts") {
                    for p in parts {
                        if !p.is_string() {
                            self.collect_expr(p, scope);
                        }
                    }
                }
            }
            _ => {}
        }
    }

    fn collect_function(&mut self, node: &Value, scope: &Rc<RefCell<Scope>>, is_method: bool) {
        let inner = Scope::new(Some(scope.clone()));
        if is_method {
            Scope::declare(&inner, "self");
        }
        if let Some(Value::Array(params)) = get(node, "params") {
            for p in params {
                if truthy(get(p, "variadic")) || get_str(p, "name") == Some("...") {
                    continue;
                }
                if let Some(name) = get_str(p, "name") {
                    Scope::declare(&inner, name);
                }
            }
        }
        if let Some(Value::Array(body)) = get(node, "body") {
            self.collect_block(body, &inner);
        }
    }

    fn collect_var_target(&mut self, node: &Value, scope: &Rc<RefCell<Scope>>) {
        if type_of(node) == "Identifier" {
            if let Some(name) = get_str(node, "name") {
                if !Scope::has(scope, name) && !KEEP_GLOBALS.contains(&name) {
                    self.global_writes.add(name);
                }
            }
        } else {
            self.collect_expr(node, scope);
        }
    }

    fn collect_block(&mut self, stmts: &[Value], scope: &Rc<RefCell<Scope>>) {
        for s in stmts {
            self.collect_stmt(s, scope);
        }
    }

    fn collect_block_field(&mut self, node: &Value, key: &str, scope: &Rc<RefCell<Scope>>) {
        if let Some(Value::Array(body)) = get(node, key) {
            self.collect_block(body, scope);
        }
    }

    fn collect_stmt(&mut self, node: &Value, scope: &Rc<RefCell<Scope>>) {
        match kind_of(node) {
            Kind::AssignmentStatement => {
                if let Some(Value::Array(values)) = get(node, "values") {
                    for v in values {
                        self.collect_expr(v, scope);
                    }
                }
                if let Some(Value::Array(vars)) = get(node, "vars") {
                    for v in vars {
                        self.collect_var_target(v, scope);
                    }
                }
            }
            Kind::CompoundAssignmentStatement => {
                let var = get(node, "var");
                let var_name = var.and_then(|v| get_str(v, "name"));
                if var.map(|v| type_of(v)) == Some("Identifier")
                    && var_name
                        .map(|n| !Scope::has(scope, n) && !KEEP_GLOBALS.contains(&n))
                        .unwrap_or(false)
                {
                    let name = var_name.unwrap();
                    self.global_reads.add(name);
                    self.global_writes.add(name);
                } else if let Some(var) = var {
                    self.collect_expr(var, scope);
                }
                if let Some(value) = get(node, "value") {
                    self.collect_expr(value, scope);
                }
            }
            Kind::FunctionCallStatement => {
                if let Some(call) = get(node, "call") {
                    self.collect_expr(call, scope);
                }
            }
            Kind::DoStatement => {
                let inner = Scope::new(Some(scope.clone()));
                self.collect_block_field(node, "body", &inner);
            }
            Kind::WhileStatement => {
                if let Some(cond) = get(node, "condition") {
                    self.collect_expr(cond, scope);
                }
                let inner = Scope::new(Some(scope.clone()));
                self.collect_block_field(node, "body", &inner);
            }
            Kind::RepeatStatement => {
                let inner = Scope::new(Some(scope.clone()));
                self.collect_block_field(node, "body", &inner);
                if let Some(cond) = get(node, "condition") {
                    self.collect_expr(cond, &inner);
                }
            }
            Kind::IfStatement => {
                if let Some(cond) = get(node, "condition") {
                    self.collect_expr(cond, scope);
                }
                let then_scope = Scope::new(Some(scope.clone()));
                self.collect_block_field(node, "thenBody", &then_scope);
                if let Some(Value::Array(clauses)) = get(node, "elseifClauses") {
                    for c in clauses {
                        if let Some(cond) = get(c, "condition") {
                            self.collect_expr(cond, scope);
                        }
                        let inner = Scope::new(Some(scope.clone()));
                        self.collect_block_field(c, "body", &inner);
                    }
                }
                if truthy(get(node, "elseBody")) {
                    let inner = Scope::new(Some(scope.clone()));
                    self.collect_block_field(node, "elseBody", &inner);
                }
            }
            Kind::ForNumericStatement => {
                for key in ["start", "end", "step"] {
                    if key == "step" && !truthy(get(node, "step")) {
                        continue;
                    }
                    if let Some(e) = get(node, key) {
                        self.collect_expr(e, scope);
                    }
                }
                let inner = Scope::new(Some(scope.clone()));
                if let Some(name) = get(node, "var").and_then(|v| get_str(v, "name")) {
                    Scope::declare(&inner, name);
                }
                self.collect_block_field(node, "body", &inner);
            }
            Kind::ForInStatement => {
                if let Some(Value::Array(iter)) = get(node, "iter") {
                    for e in iter {
                        self.collect_expr(e, scope);
                    }
                }
                let inner = Scope::new(Some(scope.clone()));
                if let Some(Value::Array(vars)) = get(node, "vars") {
                    for v in vars {
                        if let Some(name) = get_str(v, "name") {
                            Scope::declare(&inner, name);
                        }
                    }
                }
                self.collect_block_field(node, "body", &inner);
            }
            Kind::FunctionStatement => {
                let name_node = get(node, "name");
                let is_method = name_node.map(|n| truthy(get(n, "method"))).unwrap_or(false);
                if let Some(base) = name_node.and_then(|n| get(n, "base")) {
                    if is_method {
                        self.collect_expr(base, scope);
                    } else {
                        self.collect_var_target(base, scope);
                    }
                }
                self.collect_function(node, scope, is_method);
            }
            Kind::LocalFunctionStatement => {
                if let Some(name) = get_str(node, "name") {
                    Scope::declare(scope, name);
                }
                self.collect_function(node, scope, false);
            }
            Kind::LocalStatement => {
                if let Some(Value::Array(values)) = get(node, "values") {
                    for v in values {
                        self.collect_expr(v, scope);
                    }
                }
                if let Some(Value::Array(vars)) = get(node, "vars") {
                    for v in vars {
                        if let Some(name) = get_str(v, "name") {
                            Scope::declare(scope, name);
                        }
                    }
                }
            }
            Kind::ReturnStatement => {
                if let Some(Value::Array(values)) = get(node, "values") {
                    for v in values {
                        self.collect_expr(v, scope);
                    }
                }
            }
            _ => {}
        }
    }

    fn tx_expr(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) -> Option<Value> {
        if !node.is_object() {
            return None;
        }
        match kind_of(node) {
            Kind::Identifier => {
                let name = get_str(node, "name")?;
                if Scope::has(scope, name) || KEEP_GLOBALS.contains(&name) {
                    return None;
                }
                if let Some(alias) = self.alias_of.get(name) {
                    return Some(id(alias));
                }
                Some(call(id(&self.resolve_name), vec![str_lit(name)]))
            }
            Kind::MemberExpression => {
                let property = crate::ast_util::str_field(node, "property");
                let object = self.tx_child(node, "object", scope);
                Some(index_expr(object, str_lit(&property)))
            }
            Kind::IndexExpression => {
                self.tx_field_in_place(node, "object", scope);
                self.tx_field_in_place(node, "index", scope);
                None
            }
            Kind::MethodCallExpression => {
                let method = crate::ast_util::str_field(node, "method");
                let object = self.tx_child(node, "object", scope);
                let mut args = vec![object, str_lit(&method)];
                if let Some(Value::Array(orig_args)) =
                    crate::take(node, "args")
                {
                    for mut a in orig_args {
                        if let Some(replacement) = self.tx_expr(&mut a, scope) {
                            a = replacement;
                        }
                        args.push(a);
                    }
                }
                Some(call(id(&self.method_name), args))
            }
            Kind::CallExpression => {
                self.tx_field_in_place(node, "callee", scope);
                self.tx_array_field(node, "args", scope, false);
                None
            }
            Kind::BinaryExpression => {
                self.tx_field_in_place(node, "left", scope);
                self.tx_field_in_place(node, "right", scope);
                None
            }
            Kind::UnaryExpression => {
                self.tx_field_in_place(node, "argument", scope);
                None
            }
            Kind::ParenExpression => {
                self.tx_field_in_place(node, "expression", scope);
                None
            }
            Kind::TableConstructor => {
                if let Some(Value::Array(fields)) =
                    crate::get_mut(node, "fields")
                {
                    for f in fields.iter_mut() {
                        match get_str(f, "kind") {
                            Some("named") => {

                                let name = crate::ast_util::str_field(f, "name");
                                set(f, "kind", Value::String("index".to_string()));
                                if let Value::Object(map) = f {
                                    map.shift_remove("name");
                                }
                                set(f, "index", str_lit(&name));
                            }
                            Some("index") => {
                                self.tx_field_in_place(f, "index", scope);
                            }
                            _ => {}
                        }
                        self.tx_field_in_place(f, "value", scope);
                    }
                }
                None
            }
            Kind::FunctionExpression => {
                self.tx_function(node, scope, false);
                None
            }
            Kind::TypeAssertion => {
                self.tx_field_in_place(node, "expression", scope);
                None
            }
            Kind::IfElseExpression => {
                self.tx_field_in_place(node, "condition", scope);
                self.tx_field_in_place(node, "thenExp", scope);
                if let Some(Value::Array(clauses)) =
                    crate::get_mut(node, "elseifClauses")
                {
                    for c in clauses.iter_mut() {
                        self.tx_field_in_place(c, "condition", scope);
                        self.tx_field_in_place(c, "value", scope);
                    }
                }
                self.tx_field_in_place(node, "elseExp", scope);
                None
            }
            Kind::StringInterpolation => {
                if let Some(Value::Array(parts)) =
                    crate::get_mut(node, "parts")
                {
                    for p in parts.iter_mut() {
                        if !p.is_string() {
                            if let Some(replacement) = self.tx_expr(p, scope) {
                                *p = replacement;
                            }
                        }
                    }
                }
                None
            }
            Kind::NumberLiteral => {
                let raw: std::borrow::Cow<str> = match get(node, "raw") {
                    Some(Value::String(s)) => std::borrow::Cow::Borrowed(s.as_str()),
                    Some(v) => std::borrow::Cow::Owned(js_string(v)),
                    None => match get(node, "value") {
                        Some(Value::String(s)) => std::borrow::Cow::Borrowed(s.as_str()),
                        Some(v) => std::borrow::Cow::Owned(js_string(v)),
                        None => std::borrow::Cow::Borrowed("undefined"),
                    },
                };
                let cleaned: std::borrow::Cow<str> = if raw.contains('_') {
                    std::borrow::Cow::Owned(raw.replace('_', ""))
                } else {
                    raw
                };
                let n = js_to_number_str(&cleaned);
                if n.fract() == 0.0 && n.is_finite() && n >= 1000.0 && n <= 2147483647.0 {
                    let n = n as i64;
                    let a = 1 + rng_int(&mut self.rng, (n - 2) as usize) as i64;
                    return Some(bin("+", num(a), num(n - a)));
                }
                None
            }
            _ => None,
        }
    }

    fn tx_child(&mut self, node: &mut Value, key: &str, scope: &Rc<RefCell<Scope>>) -> Value {
        let mut child = crate::take(node, key).unwrap_or(Value::Null);
        if let Some(replacement) = self.tx_expr(&mut child, scope) {
            child = replacement;
        }
        child
    }

    fn tx_field_in_place(&mut self, node: &mut Value, key: &str, scope: &Rc<RefCell<Scope>>) {
        if let Some(child) = crate::get_mut(node, key) {
            if let Some(replacement) = self.tx_expr(child, scope) {
                *child = replacement;
            }
        }
    }

    fn tx_array_field(
        &mut self,
        node: &mut Value,
        key: &str,
        scope: &Rc<RefCell<Scope>>,
        ensure: bool,
    ) {
        match crate::get_mut(node, key) {
            Some(Value::Array(items)) => {
                for item in items.iter_mut() {
                    if let Some(replacement) = self.tx_expr(item, scope) {
                        *item = replacement;
                    }
                }
            }
            Some(other) => {

                if !truthy(Some(other)) && ensure {
                    *other = Value::Array(Vec::new());
                }
            }
            None => {
                if ensure {
                    set(node, key, Value::Array(Vec::new()));
                }
            }
        }
    }

    fn tx_function(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>, is_method: bool) {
        let inner = Scope::new(Some(scope.clone()));
        if is_method {
            Scope::declare(&inner, "self");
        }
        if let Some(Value::Array(params)) = get(node, "params") {
            for p in params {
                if truthy(get(p, "variadic")) || get_str(p, "name") == Some("...") {
                    continue;
                }
                if let Some(name) = get_str(p, "name") {
                    Scope::declare(&inner, name);
                }
            }
        }
        self.tx_block_field(node, "body", &inner);
    }

    fn tx_var_target(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) {
        if type_of(node) == "Identifier" {
            return;
        }
        if let Some(replacement) = self.tx_expr(node, scope) {
            *node = replacement;
        }
    }

    fn is_global_target(&self, node: &Value, scope: &Rc<RefCell<Scope>>) -> bool {
        type_of(node) == "Identifier"
            && get_str(node, "name")
                .map(|n| !Scope::has(scope, n) && !KEEP_GLOBALS.contains(&n))
                .unwrap_or(false)
    }

    fn tx_block(&mut self, stmts: &mut [Value], scope: &Rc<RefCell<Scope>>) {
        for stmt in stmts.iter_mut() {
            if let Some(replacement) = self.tx_stmt(stmt, scope) {
                *stmt = replacement;
            }
        }
    }

    fn tx_block_field(&mut self, node: &mut Value, key: &str, scope: &Rc<RefCell<Scope>>) {
        match crate::get_mut(node, key) {
            Some(Value::Array(body)) => self.tx_block(body, scope),
            Some(other) => {
                if !truthy(Some(other)) {
                    *other = Value::Array(Vec::new());
                }
            }
            None => set(node, key, Value::Array(Vec::new())),
        }
    }

    fn tx_stmt(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) -> Option<Value> {
        match kind_of(node) {
            Kind::AssignmentStatement => {

                self.tx_array_field(node, "values", scope, false);
                let has_global = match get(node, "vars") {
                    Some(Value::Array(vars)) => {
                        vars.iter().any(|v| self.is_global_target(v, scope))
                    }
                    _ => false,
                };
                if !has_global {
                    if let Some(Value::Array(vars)) =
                        crate::get_mut(node, "vars")
                    {
                        for v in vars.iter_mut() {
                            self.tx_var_target(v, scope);
                        }
                    }
                    return None;
                }
                let values: Vec<Value> =
                    match crate::take(node, "values") {
                        Some(Value::Array(values)) => values,
                        _ => Vec::new(),
                    };
                let vars_snapshot: Vec<Value> = match crate::take(node, "vars") {
                    Some(Value::Array(vars)) => vars,
                    _ => Vec::new(),
                };
                if vars_snapshot.len() == 1 && values.len() == 1 {
                    let name = get_str(&vars_snapshot[0], "name").unwrap_or("").to_string();
                    let value = values.into_iter().next().unwrap();
                    return Some(json!({
                        "type": "FunctionCallStatement",
                        "call": call(id(&self.write_name),
                            vec![str_lit(&name), value]),
                    }));
                }
                let temps: Vec<String> =
                    vars_snapshot.iter().map(|_| self.fresh("_t")).collect();
                let mut body: Vec<Value> = vec![json!({
                    "type": "LocalStatement",
                    "vars": temps.iter().map(|name| json!({ "name": name })).collect::<Vec<_>>(),
                    "values": values,
                })];
                for (i, mut v) in vars_snapshot.into_iter().enumerate() {
                    if self.is_global_target(&v, scope) {
                        let name = get_str(&v, "name").unwrap_or("").to_string();
                        body.push(json!({
                            "type": "FunctionCallStatement",
                            "call": call(id(&self.write_name),
                                vec![str_lit(&name), id(&temps[i])]),
                        }));
                    } else {
                        self.tx_var_target(&mut v, scope);
                        body.push(assign_stmt(v, id(&temps[i])));
                    }
                }
                Some(json!({ "type": "DoStatement", "body": body }))
            }
            Kind::CompoundAssignmentStatement => {

                self.tx_field_in_place(node, "value", scope);
                let var_is_global = get(node, "var")
                    .map(|v| self.is_global_target(v, scope))
                    .unwrap_or(false);
                if var_is_global {
                    let value = crate::take(node, "value").unwrap_or(Value::Null);
                    let name = get(node, "var")
                        .and_then(|v| get_str(v, "name"))
                        .unwrap_or("")
                        .to_string();

                    let operator = crate::ast_util::str_field(node, "operator");
                    let op = operator.strip_suffix('=').unwrap_or(&operator).to_string();
                    return Some(json!({
                        "type": "FunctionCallStatement",
                        "call": call(id(&self.write_name), vec![
                            str_lit(&name),
                            bin(&op,
                                call(id(&self.resolve_name), vec![str_lit(&name)]),
                                value),
                        ]),
                    }));
                }
                if let Some(var) = crate::get_mut(node, "var") {
                    self.tx_var_target(var, scope);
                }
                None
            }
            Kind::FunctionCallStatement => {
                self.tx_field_in_place(node, "call", scope);
                None
            }
            Kind::DoStatement => {
                let inner = Scope::new(Some(scope.clone()));
                self.tx_block_field(node, "body", &inner);
                None
            }
            Kind::WhileStatement => {
                self.tx_field_in_place(node, "condition", scope);
                let inner = Scope::new(Some(scope.clone()));
                self.tx_block_field(node, "body", &inner);
                None
            }
            Kind::RepeatStatement => {
                let inner = Scope::new(Some(scope.clone()));
                self.tx_block_field(node, "body", &inner);
                self.tx_field_in_place(node, "condition", &inner);
                None
            }
            Kind::IfStatement => {
                self.tx_field_in_place(node, "condition", scope);
                let then_scope = Scope::new(Some(scope.clone()));
                self.tx_block_field(node, "thenBody", &then_scope);
                if let Some(Value::Array(clauses)) =
                    crate::get_mut(node, "elseifClauses")
                {
                    for c in clauses.iter_mut() {
                        self.tx_field_in_place(c, "condition", scope);
                        let inner = Scope::new(Some(scope.clone()));
                        self.tx_block_field(c, "body", &inner);
                    }
                }
                if truthy(get(node, "elseBody")) {
                    let inner = Scope::new(Some(scope.clone()));
                    self.tx_block_field(node, "elseBody", &inner);
                }
                None
            }
            Kind::ForNumericStatement => {
                self.tx_field_in_place(node, "start", scope);
                self.tx_field_in_place(node, "end", scope);
                if truthy(get(node, "step")) {
                    self.tx_field_in_place(node, "step", scope);
                }
                let inner = Scope::new(Some(scope.clone()));
                if let Some(name) = get(node, "var").and_then(|v| get_str(v, "name")) {
                    Scope::declare(&inner, name);
                }
                self.tx_block_field(node, "body", &inner);
                None
            }
            Kind::ForInStatement => {
                self.tx_array_field(node, "iter", scope, false);
                let inner = Scope::new(Some(scope.clone()));
                if let Some(Value::Array(vars)) = get(node, "vars") {
                    for v in vars {
                        if let Some(name) = get_str(v, "name") {
                            Scope::declare(&inner, name);
                        }
                    }
                }
                self.tx_block_field(node, "body", &inner);
                None
            }
            Kind::FunctionStatement => {
                let mut name_node = crate::take(node, "name").unwrap_or(Value::Null);
                let is_method = truthy(get(&name_node, "method"));

                let mut params: Vec<Value> = Vec::new();
                if is_method {
                    params.push(json!({ "type": "Param", "name": "self" }));
                }
                if let Some(Value::Array(orig_params)) = crate::take(node, "params") {
                    params.extend(orig_params);
                }
                let body = crate::take(node, "body").unwrap_or(Value::Null);
                let mut fn_node = json!({
                    "type": "FunctionExpression",
                    "params": params,
                    "body": body,
                });

                for key in ["generics", "returnType", "attributes"] {
                    if truthy(get(node, key)) {
                        let v = crate::take(node, key).unwrap();
                        set(&mut fn_node, key, v);
                    }
                }
                self.tx_function(&mut fn_node, scope, is_method);
                let mut base = crate::take(&mut name_node, "base").unwrap_or(Value::Null);
                if is_method {
                    let method = crate::ast_util::str_field(&name_node, "method");
                    if let Some(replacement) = self.tx_expr(&mut base, scope) {
                        base = replacement;
                    }
                    return Some(assign_stmt(index_expr(base, str_lit(&method)), fn_node));
                }
                if self.is_global_target(&base, scope) {
                    let name = get_str(&base, "name").unwrap_or("").to_string();
                    return Some(json!({
                        "type": "FunctionCallStatement",
                        "call": call(id(&self.write_name),
                            vec![str_lit(&name), fn_node]),
                    }));
                }
                self.tx_var_target(&mut base, scope);
                Some(assign_stmt(base, fn_node))
            }
            Kind::LocalFunctionStatement => {
                if let Some(name) = get_str(node, "name") {
                    Scope::declare(scope, name);
                }
                self.tx_function(node, scope, false);
                None
            }
            Kind::LocalStatement => {
                self.tx_array_field(node, "values", scope, true);
                if let Some(Value::Array(vars)) = get(node, "vars") {
                    for v in vars {
                        if let Some(name) = get_str(v, "name") {
                            Scope::declare(scope, name);
                        }
                    }
                }
                None
            }
            Kind::ReturnStatement => {
                self.tx_array_field(node, "values", scope, true);
                None
            }
            _ => None,
        }
    }
}

pub fn scrub_surface(mut ast: Value, opts: &Value) -> Value {
    let rng = make_rng(get(opts, "seed"));
    let used = collect_names(&ast);
    let mut scrubber = Scrubber {
        rng,
        used,
        global_reads: OrderedSet::default(),
        global_writes: OrderedSet::default(),
        uses_method: false,
        resolve_name: String::new(),
        write_name: String::new(),
        method_name: String::new(),
        alias_of: FastMap::default(),
    };

    if let Some(Value::Array(body)) = get(&ast, "body") {
        scrubber.collect_block(body, &Scope::new(None));
    }

    let aliasable: Vec<String> = if get(opts, "aliasGlobals") == Some(&Value::Bool(false)) {
        Vec::new()
    } else {
        scrubber
            .global_reads
            .order
            .iter()
            .filter(|n| !scrubber.global_writes.has(n))
            .cloned()
            .collect()
    };
    let need_resolver =
        !scrubber.global_reads.is_empty() || !scrubber.global_writes.is_empty();

    let env_name = scrubber.fresh("_e");
    let genv_name = scrubber.fresh("_g");
    scrubber.resolve_name = scrubber.fresh("_r");
    scrubber.write_name = scrubber.fresh("_w");
    scrubber.method_name = scrubber.fresh("_m");
    let resolve_name = scrubber.resolve_name.clone();
    let write_name = scrubber.write_name.clone();
    let method_name = scrubber.method_name.clone();
    let mut alias_pairs: Vec<(String, String)> = Vec::new();
    for name in &aliasable {
        let alias = scrubber.fresh("_a");
        scrubber.alias_of.insert(name.clone(), alias.clone());
        alias_pairs.push((name.clone(), alias));
    }

    match crate::get_mut(&mut ast, "body") {
        Some(Value::Array(body)) => scrubber.tx_block(body, &Scope::new(None)),
        Some(other) => {
            if !truthy(Some(other)) {
                *other = Value::Array(Vec::new());
            }
        }
        None => set(&mut ast, "body", Value::Array(Vec::new())),
    }

    let mut prelude: Vec<Value> = Vec::new();
    if need_resolver {
        let tmp_e = scrubber.fresh("_x");
        let tmp_gg = scrubber.fresh("_x");
        let tmp_g = scrubber.fresh("_x");
        prelude.push(local_stmt(&env_name, Some(id("_G"))));
        prelude.push(local_stmt(&genv_name, None));
        prelude.push(json!({
            "type": "DoStatement",
            "body": [
                local_stmt(&tmp_e, None),

                local_stmt(&tmp_gg, Some(id("getfenv"))),
                if_stmt(id(&tmp_gg), vec![
                    assign_stmt(id(&tmp_e), call(id(&tmp_gg), vec![num(0)])),
                ], None),
                if_stmt(
                    bin("and", id(&tmp_e),
                        bin("~=", index_expr(id(&tmp_e), str_lit("string")), id("nil"))),
                    vec![assign_stmt(id(&env_name), id(&tmp_e))],
                    None),
                {
                    "type": "LocalStatement",
                    "vars": [{ "name": tmp_gg }],
                    "values": [bin("or",
                        index_expr(id(&env_name), str_lit("getgenv")),
                        bin("and", id("_G"), index_expr(id("_G"), str_lit("getgenv"))))],
                },
                if_stmt(id(&tmp_gg), vec![
                    local_stmt(&tmp_g, Some(call(id(&tmp_gg), vec![]))),
                    if_stmt(id(&tmp_g), vec![
                        assign_stmt(id(&genv_name), id(&tmp_g)),
                    ], None),
                ], None),
            ],
        }));
        prelude.push(local_stmt(
            &resolve_name,
            Some(func_expr(&["_n"], vec![
                local_stmt("_v", None),
                if_stmt(id(&genv_name), vec![
                    assign_stmt(id("_v"), index_expr(id(&genv_name), id("_n"))),
                ], None),
                if_stmt(bin("==", id("_v"), id("nil")), vec![
                    assign_stmt(id("_v"), index_expr(id(&env_name), id("_n"))),
                ], None),
                if_stmt(
                    bin("and", bin("==", id("_v"), id("nil")),
                        bin("and", id("_G"), bin("~=", id("_G"), id(&env_name)))),
                    vec![assign_stmt(id("_v"), index_expr(id("_G"), id("_n")))],
                    None),
                json!({ "type": "ReturnStatement", "values": [id("_v")] }),
            ])),
        ));
        prelude.push(local_stmt(
            &write_name,
            Some(func_expr(&["_n", "_v"], vec![
                if_stmt(
                    id(&genv_name),
                    vec![assign_stmt(index_expr(id(&genv_name), id("_n")), id("_v"))],
                    Some(vec![assign_stmt(index_expr(id(&env_name), id("_n")), id("_v"))]),
                ),
            ])),
        ));
        for (name, alias) in &alias_pairs {
            prelude.push(local_stmt(
                alias,
                Some(call(id(&resolve_name), vec![str_lit(name)])),
            ));
        }
    }
    if scrubber.uses_method {
        prelude.push(local_stmt(
            &method_name,
            Some(func_expr(&["_o", "_k", "..."], vec![
                json!({
                    "type": "ReturnStatement",
                    "values": [call(index_expr(id("_o"), id("_k")),
                        vec![id("_o"), id("...")])],
                }),
            ])),
        ));
    }
    if let Some(Value::Array(body)) = crate::get_mut(&mut ast, "body") {
        let mut new_body = prelude;
        new_body.append(body);
        *body = new_body;
    }
    drop(scrubber);
    ast
}
