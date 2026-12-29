use serde_json::Value;
use std::cell::RefCell;
use crate::{FastMap, FastSet};
use std::rc::Rc;

use crate::ast_util::collect_names;
use crate::{get, get_str, kind_of, set, truthy, type_of, Kind};

const KEYWORDS: [&str; 22] = [
    "and", "break", "do", "else", "elseif", "end", "export", "false", "for", "function", "if",
    "in", "local", "nil", "not", "or", "repeat", "return", "then", "true", "until", "while",
];

struct Scope {
    parent: Option<Rc<RefCell<Scope>>>,
    bindings: FastMap<String, String>,
}

impl Scope {
    fn new(parent: Option<Rc<RefCell<Scope>>>) -> Rc<RefCell<Scope>> {
        Rc::new(RefCell::new(Scope { parent, bindings: FastMap::default() }))
    }
    fn declare(scope: &Rc<RefCell<Scope>>, name: &str, new_name: &str) {
        scope.borrow_mut().bindings.insert(name.to_string(), new_name.to_string());
    }
    fn lookup(scope: &Rc<RefCell<Scope>>, name: &str) -> Option<String> {
        let mut cur = Some(scope.clone());
        while let Some(s) = cur {
            let (found, parent) = {
                let borrowed = s.borrow();
                (borrowed.bindings.get(name).cloned(), borrowed.parent.clone())
            };
            if found.is_some() {
                return found;
            }
            cur = parent;
        }
        None
    }
}

const NAME_HEAD: &[u8] = b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
const NAME_CHARS: &[u8] =
    b"abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_";

struct Renamer {
    reserved: FastSet<String>,
    rng: crate::MathRandom,
}

impl Renamer {

    fn next_name(&mut self) -> String {
        let roll = self.rng.next_f64();
        let mut len = if roll < 0.3 {
            7
        } else if roll < 0.8 {
            9
        } else {
            12
        };
        let mut tries = 0usize;
        loop {
            let mut name = String::with_capacity(len);
            name.push(NAME_HEAD[self.rng.int(NAME_HEAD.len())] as char);
            for _ in 1..len {
                name.push(NAME_CHARS[self.rng.int(NAME_CHARS.len())] as char);
            }
            if !name.bytes().any(|b| b.is_ascii_digit())
                || !name.bytes().any(|b| b.is_ascii_uppercase())
            {
                tries += 1;
                if tries >= 64 {
                    len += 1;
                    tries = 0;
                }
                continue;
            }
            if !self.reserved.contains(&name) {
                self.reserved.insert(name.clone());
                return name;
            }
            tries += 1;
            if tries >= 64 {
                len += 1;
                tries = 0;
            }
        }
    }

    fn rename_ident(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) {
        if let Some(name) = get_str(node, "name") {
            if let Some(new_name) = Scope::lookup(scope, name) {
                set(node, "name", Value::String(new_name));
            }
        }
    }

    fn walk_type(&mut self, t: &mut Value, scope: &Rc<RefCell<Scope>>) {
        if !t.is_object() {
            return;
        }
        if type_of(t) == "TypeofType" {
            if let Some(expr) = crate::get_mut(t, "expression") {
                self.walk_expr(expr, scope);
            }
        }

        if let Value::Object(map) = t {
            for (k, v) in map.iter_mut() {
                if k == "loc" || k == "expression" {
                    continue;
                }
                match v {
                    Value::Array(items) => {
                        for item in items.iter_mut() {
                            self.walk_type(item, scope);
                        }
                    }
                    Value::Object(_) => self.walk_type(v, scope),
                    _ => {}
                }
            }
        }
    }

    fn walk_function(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>, is_method: bool) {
        let inner = Scope::new(Some(scope.clone()));
        if is_method {
            Scope::declare(&inner, "self", "self");
        }
        if let Some(Value::Array(params)) = crate::get_mut(node, "params") {
            for p in params.iter_mut() {
                if let Some(ann) = crate::get_mut(p, "typeAnnotation") {
                    if ann.is_object() {
                        self.walk_type(ann, scope);
                    }
                }
                if truthy(get(p, "variadic")) || get_str(p, "name") == Some("...") {
                    continue;
                }
                if let Some(name) = get_str(p, "name").map(|s| s.to_string()) {
                    let new_name = self.next_name();
                    Scope::declare(&inner, &name, &new_name);
                    set(p, "name", Value::String(new_name));
                }
            }
        }
        if let Some(rt) = crate::get_mut(node, "returnType") {
            if rt.is_object() {
                self.walk_type(rt, scope);
            }
        }
        if let Some(Value::Array(body)) = crate::get_mut(node, "body") {
            self.walk_block(body, &inner);
        }
    }

    fn walk_expr_field(&mut self, node: &mut Value, key: &str, scope: &Rc<RefCell<Scope>>) {
        if let Some(child) = crate::get_mut(node, key) {
            self.walk_expr(child, scope);
        }
    }

    fn walk_expr_array(&mut self, node: &mut Value, key: &str, scope: &Rc<RefCell<Scope>>) {
        if let Some(Value::Array(items)) = crate::get_mut(node, key) {
            for item in items.iter_mut() {
                self.walk_expr(item, scope);
            }
        }
    }

    fn walk_expr(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) {
        if !node.is_object() {
            return;
        }
        match kind_of(node) {
            Kind::Identifier => self.rename_ident(node, scope),
            Kind::BinaryExpression => {
                self.walk_expr_field(node, "left", scope);
                self.walk_expr_field(node, "right", scope);
            }
            Kind::UnaryExpression | Kind::ParenExpression => {

                let key = if truthy(get(node, "argument")) {
                    "argument"
                } else {
                    "expression"
                };
                self.walk_expr_field(node, key, scope);
            }
            Kind::CallExpression => {
                self.walk_expr_field(node, "callee", scope);
                self.walk_expr_array(node, "args", scope);
            }
            Kind::MethodCallExpression => {
                self.walk_expr_field(node, "object", scope);
                self.walk_expr_array(node, "args", scope);
            }
            Kind::IndexExpression => {
                self.walk_expr_field(node, "object", scope);
                self.walk_expr_field(node, "index", scope);
            }
            Kind::MemberExpression => {
                self.walk_expr_field(node, "object", scope);
            }
            Kind::TableConstructor => {
                if let Some(Value::Array(fields)) =
                    crate::get_mut(node, "fields")
                {
                    for f in fields.iter_mut() {
                        if get_str(f, "kind") == Some("index") {
                            self.walk_expr_field(f, "index", scope);
                        }
                        self.walk_expr_field(f, "value", scope);
                    }
                }
            }
            Kind::FunctionExpression => self.walk_function(node, scope, false),
            Kind::TypeAssertion => {
                self.walk_expr_field(node, "expression", scope);
                if let Some(t) = crate::get_mut(node, "assertedType") {
                    self.walk_type(t, scope);
                }
            }
            Kind::IfElseExpression => {
                self.walk_expr_field(node, "condition", scope);
                self.walk_expr_field(node, "thenExp", scope);
                if let Some(Value::Array(clauses)) =
                    crate::get_mut(node, "elseifClauses")
                {
                    for c in clauses.iter_mut() {
                        self.walk_expr_field(c, "condition", scope);
                        self.walk_expr_field(c, "value", scope);
                    }
                }
                self.walk_expr_field(node, "elseExp", scope);
            }
            Kind::StringInterpolation => {
                if let Some(Value::Array(parts)) =
                    crate::get_mut(node, "parts")
                {
                    for part in parts.iter_mut() {
                        if !part.is_string() {
                            self.walk_expr(part, scope);
                        }
                    }
                }
            }
            _ => {}
        }
    }

    fn walk_var(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) {
        if type_of(node) == "Identifier" {
            self.rename_ident(node, scope);
        } else {
            self.walk_expr(node, scope);
        }
    }

    fn walk_block(&mut self, stmts: &mut [Value], scope: &Rc<RefCell<Scope>>) {
        for stmt in stmts.iter_mut() {
            self.walk_stmt(stmt, scope);
        }
    }

    fn walk_block_field(&mut self, node: &mut Value, key: &str, scope: &Rc<RefCell<Scope>>) {
        if let Some(Value::Array(body)) = crate::get_mut(node, key) {
            self.walk_block(body, scope);
        }
    }

    fn walk_stmt(&mut self, node: &mut Value, scope: &Rc<RefCell<Scope>>) {
        match kind_of(node) {
            Kind::AssignmentStatement => {
                self.walk_expr_array(node, "values", scope);
                if let Some(Value::Array(vars)) =
                    crate::get_mut(node, "vars")
                {
                    for v in vars.iter_mut() {
                        self.walk_var(v, scope);
                    }
                }
            }
            Kind::CompoundAssignmentStatement => {
                if let Some(var) = crate::get_mut(node, "var") {
                    self.walk_var(var, scope);
                }
                self.walk_expr_field(node, "value", scope);
            }
            Kind::FunctionCallStatement => {
                self.walk_expr_field(node, "call", scope);
            }
            Kind::DoStatement => {
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block_field(node, "body", &inner);
            }
            Kind::WhileStatement => {
                self.walk_expr_field(node, "condition", scope);
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block_field(node, "body", &inner);
            }
            Kind::RepeatStatement => {
                let inner = Scope::new(Some(scope.clone()));
                self.walk_block_field(node, "body", &inner);
                self.walk_expr_field(node, "condition", &inner);
            }
            Kind::IfStatement => {
                self.walk_expr_field(node, "condition", scope);
                let then_scope = Scope::new(Some(scope.clone()));
                self.walk_block_field(node, "thenBody", &then_scope);
                if let Some(Value::Array(clauses)) =
                    crate::get_mut(node, "elseifClauses")
                {
                    for c in clauses.iter_mut() {
                        self.walk_expr_field(c, "condition", scope);
                        let inner = Scope::new(Some(scope.clone()));
                        self.walk_block_field(c, "body", &inner);
                    }
                }
                if truthy(get(node, "elseBody")) {
                    let inner = Scope::new(Some(scope.clone()));
                    self.walk_block_field(node, "elseBody", &inner);
                }
            }
            Kind::ForNumericStatement => {
                self.walk_expr_field(node, "start", scope);
                self.walk_expr_field(node, "end", scope);
                if truthy(get(node, "step")) {
                    self.walk_expr_field(node, "step", scope);
                }
                let inner = Scope::new(Some(scope.clone()));
                if let Some(var) = crate::get_mut(node, "var") {
                    if let Some(name) = get_str(var, "name").map(|s| s.to_string()) {
                        let new_name = self.next_name();
                        Scope::declare(&inner, &name, &new_name);
                        set(var, "name", Value::String(new_name));
                    }
                }
                self.walk_block_field(node, "body", &inner);
            }
            Kind::ForInStatement => {
                self.walk_expr_array(node, "iter", scope);
                let inner = Scope::new(Some(scope.clone()));
                if let Some(Value::Array(vars)) =
                    crate::get_mut(node, "vars")
                {
                    for v in vars.iter_mut() {
                        if let Some(name) = get_str(v, "name").map(|s| s.to_string()) {
                            let new_name = self.next_name();
                            Scope::declare(&inner, &name, &new_name);
                            set(v, "name", Value::String(new_name));
                        }
                    }
                }
                self.walk_block_field(node, "body", &inner);
            }
            Kind::FunctionStatement => {
                let is_method = get(node, "name")
                    .map(|n| truthy(get(n, "method")))
                    .unwrap_or(false);
                if let Some(base) = node
                    .as_object_mut()
                    .and_then(|o| o.get_mut("name"))
                    .and_then(|n| n.as_object_mut())
                    .and_then(|o| o.get_mut("base"))
                {
                    self.walk_var(base, scope);
                }
                self.walk_function(node, scope, is_method);
            }
            Kind::LocalFunctionStatement => {
                if let Some(name) = get_str(node, "name").map(|s| s.to_string()) {
                    let new_name = self.next_name();
                    Scope::declare(scope, &name, &new_name);
                    set(node, "name", Value::String(new_name));
                }
                self.walk_function(node, scope, false);
            }
            Kind::LocalStatement => {
                self.walk_expr_array(node, "values", scope);
                if let Some(Value::Array(vars)) =
                    crate::get_mut(node, "vars")
                {
                    for v in vars.iter_mut() {
                        if let Some(t) = crate::get_mut(v, "type") {
                            if t.is_object() {
                                self.walk_type(t, scope);
                            }
                        }
                        if let Some(name) = get_str(v, "name").map(|s| s.to_string()) {
                            let new_name = self.next_name();
                            Scope::declare(scope, &name, &new_name);
                            set(v, "name", Value::String(new_name));
                        }
                    }
                }
            }
            Kind::TypeStatement | Kind::ExportTypeStatement => {
                if let Some(t) = crate::get_mut(node, "value") {
                    self.walk_type(t, scope);
                }
            }
            Kind::TypeFunctionStatement | Kind::ExportTypeFunctionStatement => {
                self.walk_function(node, scope, false);
            }
            Kind::ReturnStatement => {
                self.walk_expr_array(node, "values", scope);
            }
            _ => {}
        }
    }
}

pub fn obfuscate(mut ast: Value, opts: &Value) -> Value {
    if get(opts, "renameLocals") == Some(&Value::Bool(false)) {
        return ast;
    }

    let mut reserved = collect_names(&ast);
    for k in KEYWORDS {
        reserved.insert(k.to_string());
    }
    reserved.insert("self".to_string());
    let mut renamer = Renamer { reserved, rng: crate::MathRandom::new() };

    let root_scope = Scope::new(None);
    if let Some(Value::Array(body)) = crate::get_mut(&mut ast, "body") {
        renamer.walk_block(body, &root_scope);
    }
    drop(renamer);
    drop(root_scope);
    ast
}
