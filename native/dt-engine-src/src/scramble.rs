use serde_json::Value;

use crate::ast_util::{bin, make_rng, num, rng_int};
use crate::{get, get_mut, kind_of, type_of, Kind, Rng};

fn paren(expression: Value) -> Value {
    let mut o = serde_json::Map::with_capacity(2);
    o.insert("type".to_string(), Value::String("ParenExpression".to_string()));
    o.insert("expression".to_string(), expression);
    Value::Object(o)
}

struct Scrambler {
    rng: Rng,
}

impl Scrambler {

    fn opaque_true(&mut self) -> Value {
        let form = rng_int(&mut self.rng, 6);
        let a = 3 + rng_int(&mut self.rng, 40) as i64;
        let b = 3 + rng_int(&mut self.rng, 40) as i64;
        match form {
            0 => paren(bin("==", bin("*", num(a), num(a)), num(a * a))),
            1 => paren(bin("==", bin("+", num(a), num(b)), bin("+", num(b), num(a)))),
            2 => paren(bin("==", bin("%", bin("*", num(a), num(a)), num(a)), num(0))),
            3 => paren(bin("<", num(a), num(a + 1))),
            4 => paren(bin("==", bin("-", bin("+", num(a), num(b)), num(b)), num(a))),
            _ => paren(bin("==", bin("*", num(a), num(b)), num(a * b))),
        }
    }

    fn process_block(&mut self, stmts: &mut [Value]) {
        for stmt in stmts.iter_mut() {
            self.process_stmt(stmt);
        }
    }

    fn process_block_field(&mut self, node: &mut Value, key: &str) {
        if let Some(Value::Array(body)) = get_mut(node, key) {
            self.process_block(body);
        }
    }

    fn wrap_condition(&mut self, node: &mut Value) {

        let opaque_first = rng_int(&mut self.rng, 2) == 0;
        let opaque = self.opaque_true();
        if let Some(cond) = get_mut(node, "condition") {
            let original = std::mem::replace(cond, Value::Null);
            if opaque_first {
                *cond = bin("and", opaque, original);
                if let Some(right) = get_mut(cond, "right") {
                    self.process_expr(right);
                }
            } else {
                *cond = bin("and", original, opaque);
                if let Some(left) = get_mut(cond, "left") {
                    self.process_expr(left);
                }
            }
        }
    }

    fn process_expr(&mut self, node: &mut Value) {
        if !node.is_object() && !node.is_array() {
            return;
        }
        if node.is_object() && type_of(node) == "FunctionExpression" {
            self.process_block_field(node, "body");
            return;
        }
        if node.is_object() && type_of(node) == "IfElseExpression" {

            self.wrap_condition(node);
            if let Some(then_exp) = get_mut(node, "thenExp") {
                self.process_expr(then_exp);
            }
            if let Some(Value::Array(clauses)) = get_mut(node, "elseifClauses") {
                for c in clauses.iter_mut() {
                    self.wrap_condition(c);
                    if let Some(value) = get_mut(c, "value") {
                        self.process_expr(value);
                    }
                }
            }
            if let Some(else_exp) = get_mut(node, "elseExp") {
                self.process_expr(else_exp);
            }
            return;
        }
        self.process_children(node);
    }

    fn process_children(&mut self, node: &mut Value) {
        match node {
            Value::Array(items) => {
                for item in items.iter_mut() {
                    self.process_expr(item);
                }
            }
            Value::Object(map) => {
                for (k, v) in map.iter_mut() {
                    if k == "loc" {
                        continue;
                    }
                    match v {
                        Value::Array(items) => {
                            for item in items.iter_mut() {
                                self.process_expr(item);
                            }
                        }
                        Value::Object(_) => self.process_expr(v),
                        _ => {}
                    }
                }
            }
            _ => {}
        }
    }

    fn process_stmt(&mut self, node: &mut Value) {
        match kind_of(node) {
            Kind::IfStatement => {
                self.wrap_condition(node);
                self.process_block_field(node, "thenBody");
                if let Some(Value::Array(clauses)) =
                    get_mut(node, "elseifClauses")
                {
                    for c in clauses.iter_mut() {
                        self.wrap_condition(c);
                        self.process_block_field(c, "body");
                    }
                }
                if crate::truthy(get(node, "elseBody")) {
                    self.process_block_field(node, "elseBody");
                }
            }
            Kind::WhileStatement => {
                self.wrap_condition(node);
                self.process_block_field(node, "body");
            }
            Kind::RepeatStatement => {
                self.process_block_field(node, "body");
                if let Some(cond) = get_mut(node, "condition") {
                    self.process_expr(cond);
                }
            }
            Kind::DoStatement | Kind::ForNumericStatement | Kind::ForInStatement => {
                self.process_block_field(node, "body");
            }
            Kind::FunctionStatement | Kind::LocalFunctionStatement => {
                self.process_block_field(node, "body");
            }
            Kind::TypeFunctionStatement | Kind::ExportTypeFunctionStatement => {}
            _ => {

                self.process_children(node);
            }
        }
    }
}

pub fn scramble_control_flow(mut ast: Value, opts: &Value) -> Value {
    if get(opts, "enabled") == Some(&Value::Bool(false)) {
        return ast;
    }
    let rng = make_rng(get(opts, "seed"));
    let mut scrambler = Scrambler { rng };

    if let Some(Value::Array(body)) = get_mut(&mut ast, "body") {
        scrambler.process_block(body);
    }

    ast
}
