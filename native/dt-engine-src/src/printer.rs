use serde_json::Value;

use crate::ast_util::js_string;
use std::borrow::Cow;
use std::fmt::Write as _;

fn field_str<'a>(v: &'a Value, k: &str) -> Cow<'a, str> {
    match get(v, k) {
        Some(Value::String(s)) => Cow::Borrowed(s.as_str()),
        Some(other) => Cow::Owned(js_string(other)),
        None => Cow::Borrowed("undefined"),
    }
}
use crate::{get, get_str, truthy};

const NULL: Value = Value::Null;

fn bin_prec(op: &str) -> i32 {
    match op {
        "or" => 1,
        "and" => 2,
        "<" | ">" | "<=" | ">=" | "~=" | "==" => 3,
        "|" => 4,
        "~" => 5,
        "&" => 6,
        "<<" | ">>" => 7,
        ".." => 8,
        "+" | "-" => 9,
        "*" | "/" | "//" | "%" => 10,
        "^" => 12,
        _ => 0,
    }
}

const UNARY_PREC: i32 = 11;

fn write_quoted(out: &mut String, value: &str) {
    out.push('"');
    let bytes = value.as_bytes();
    let mut start = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        let esc: Option<&str> = match b {
            b'"' => Some("\\\""),
            b'\\' => Some("\\\\"),
            b'\n' => Some("\\n"),
            b'\r' => Some("\\r"),
            b'\t' => Some("\\t"),
            _ => None,
        };
        if let Some(e) = esc {
            out.push_str(&value[start..i]);
            out.push_str(e);
            start = i + 1;
        } else if b < 32 || b == 127 {

            out.push_str(&value[start..i]);
            let _ = write!(out, "\\{:03}", b);
            start = i + 1;
        }
    }
    out.push_str(&value[start..]);
    out.push('"');
}

fn write_quote_interp_part(out: &mut String, part: &str) {
    let bytes = part.as_bytes();
    let mut start = 0usize;
    for (i, &b) in bytes.iter().enumerate() {
        let esc: Option<&str> = match b {
            b'`' => Some("\\`"),
            b'{' => Some("\\{"),
            b'\\' => Some("\\\\"),
            b'\n' => Some("\\n"),
            b'\r' => Some("\\r"),
            b'\t' => Some("\\t"),
            _ => None,
        };
        if let Some(e) = esc {
            out.push_str(&part[start..i]);
            out.push_str(e);
            start = i + 1;
        } else if b < 32 || b == 127 {
            out.push_str(&part[start..i]);
            let _ = write!(out, "\\{:03}", b);
            start = i + 1;
        }
    }
    out.push_str(&part[start..]);
}

fn arr<'a>(v: &'a Value, k: &str) -> &'a [Value] {
    match get(v, k) {
        Some(Value::Array(a)) => a,
        _ => &[],
    }
}

fn expr_first_char(node: &Value, min_prec: i32) -> char {
    match crate::type_of(node) {
        "ParenExpression" => '(',
        "BinaryExpression" => {
            let op = field_str(node, "operator");
            let prec = bin_prec(&op);
            if prec < min_prec {
                '('
            } else {
                let right_assoc = op == ".." || op == "^";
                let left = get(node, "left").unwrap_or(&NULL);
                expr_first_char(left, if right_assoc { prec + 1 } else { prec })
            }
        }
        "UnaryExpression" => {
            if UNARY_PREC < min_prec {
                '('
            } else {
                field_str(node, "operator").chars().next().unwrap_or(' ')
            }
        }
        "CallExpression" => primary_first_char(get(node, "callee").unwrap_or(&NULL)),
        "MethodCallExpression" | "IndexExpression" | "MemberExpression" => {
            primary_first_char(get(node, "object").unwrap_or(&NULL))
        }
        "TypeAssertion" => {
            if min_prec > 0 {
                '('
            } else {
                expr_first_char(get(node, "expression").unwrap_or(&NULL), UNARY_PREC)
            }
        }
        "IfElseExpression" => {
            if min_prec > 0 {
                '('
            } else {
                'i'
            }
        }
        "Identifier" => field_str(node, "name").chars().next().unwrap_or(' '),
        "NumberLiteral" => match get(node, "raw") {
            Some(v) => js_string(v).chars().next().unwrap_or(' '),
            None => field_str(node, "value").chars().next().unwrap_or(' '),
        },
        "StringLiteral" | "StringInterpolation" => '"',
        "TableConstructor" => '{',
        "FunctionExpression" => {
            if arr(node, "attributes").is_empty() {
                'f'
            } else {
                '@'
            }
        }
        "NilLiteral" => 'n',
        "BooleanLiteral" => 't',
        "VarargExpression" => '.',
        _ => ' ',
    }
}

fn primary_first_char(node: &Value) -> char {
    match crate::type_of(node) {
        "Identifier"
        | "CallExpression"
        | "MethodCallExpression"
        | "IndexExpression"
        | "MemberExpression"
        | "ParenExpression"
        | "StringLiteral" => expr_first_char(node, 0),
        _ => '(',
    }
}

fn statement_starts_paren(node: &Value) -> bool {
    match crate::type_of(node) {
        "AssignmentStatement" => arr(node, "vars")
            .first()
            .map(|v| expr_first_char(v, 0) == '(')
            .unwrap_or(false),
        "CompoundAssignmentStatement" => {
            expr_first_char(get(node, "var").unwrap_or(&NULL), 0) == '('
        }
        "FunctionCallStatement" => {
            expr_first_char(get(node, "call").unwrap_or(&NULL), 0) == '('
        }
        _ => false,
    }
}

struct Printer {
    one_line: bool,
    indent: usize,
    out: String,
}

impl Printer {
    fn nl(&mut self) {
        if self.one_line {
            self.out.push(' ');
        } else {
            self.out.push('\n');
            for _ in 0..self.indent {
                self.out.push_str("  ");
            }
        }
    }

    fn block(&mut self, stmts: Option<&[Value]>) {
        let stmts = match stmts {
            Some(s) if !s.is_empty() => s,
            _ => {
                self.nl();
                return;
            }
        };
        self.indent += 1;
        for i in 0..stmts.len() {
            self.nl();
            self.statement(&stmts[i]);

            if i + 1 < stmts.len() && statement_starts_paren(&stmts[i + 1]) {
                self.out.push(';');
            }
        }
        self.indent -= 1;
        self.nl();
    }

    fn block_field(&mut self, node: &Value, k: &str) {
        match get(node, k) {
            Some(Value::Array(a)) => self.block(Some(a)),
            _ => self.block(None),
        }
    }

    fn chunk(&mut self, chunk: &Value) {
        let body = arr(chunk, "body");
        if body.is_empty() {
            return;
        }
        for i in 0..body.len() {
            if i > 0 {
                if statement_starts_paren(&body[i]) {
                    self.out.push(';');
                }
                self.out.push(if self.one_line { ' ' } else { '\n' });
            }
            self.statement(&body[i]);
        }
    }

    fn attributes(&mut self, node: &Value) {
        let attrs = arr(node, "attributes");
        if attrs.is_empty() {
            return;
        }
        for (i, a) in attrs.iter().enumerate() {
            if i > 0 {
                self.out.push(' ');
            }
            self.out.push('@');
            self.out.push_str(&field_str(a, "name"));
            let args = arr(a, "args");
            if !args.is_empty() {
                self.out.push('(');
                for (j, v) in args.iter().enumerate() {
                    if j > 0 {
                        self.out.push_str(", ");
                    }
                    match v {
                        Value::String(s) => write_quoted(&mut self.out, s),
                        other => self.out.push_str(&js_string(other)),
                    }
                }
                self.out.push(')');
            }
        }
        self.out.push(' ');
    }

    fn params(&mut self, node: &Value) {
        let params = arr(node, "params");
        self.out.push('(');
        for (i, p) in params.iter().enumerate() {
            if i > 0 {
                self.out.push_str(", ");
            }
            if truthy(get(p, "variadic")) || get_str(p, "name") == Some("...") {
                self.out.push_str("...");
            } else {
                self.out.push_str(&field_str(p, "name"));
            }
            if let Some(t) = get(p, "typeAnnotation") {
                if truthy(Some(t)) {
                    self.out.push_str(": ");
                    self.type_(t);
                }
            }
        }
        self.out.push(')');
    }

    fn func_tail(&mut self, node: &Value) {
        let generics = arr(node, "generics");
        if !generics.is_empty() {
            self.out.push('<');
            for (i, g) in generics.iter().enumerate() {
                if i > 0 {
                    self.out.push_str(", ");
                }
                self.out.push_str(&js_string(g));
            }
            self.out.push('>');
        }
        self.params(node);
        if let Some(rt) = get(node, "returnType") {
            if truthy(Some(rt)) {
                self.out.push_str(": ");
                self.return_type(rt);
            }
        }
        self.block_field(node, "body");
        self.out.push_str("end");
    }

    fn expr_list(&mut self, list: &[Value]) {
        for (i, v) in list.iter().enumerate() {
            if i > 0 {
                self.out.push_str(", ");
            }
            self.expr(v, 0);
        }
    }

    fn statement(&mut self, node: &Value) {
        match crate::type_of(node) {
            "AssignmentStatement" => {
                self.expr_list(arr(node, "vars"));
                self.out.push_str(" = ");
                self.expr_list(arr(node, "values"));
            }
            "CompoundAssignmentStatement" => {
                self.expr(get(node, "var").unwrap_or(&NULL), 0);
                self.out.push(' ');
                self.out.push_str(&field_str(node, "operator"));
                self.out.push(' ');
                self.expr(get(node, "value").unwrap_or(&NULL), 0);
            }
            "FunctionCallStatement" => {
                self.expr(get(node, "call").unwrap_or(&NULL), 0);
            }
            "DoStatement" => {
                self.out.push_str("do");
                self.block_field(node, "body");
                self.out.push_str("end");
            }
            "WhileStatement" => {
                self.out.push_str("while ");
                self.expr(get(node, "condition").unwrap_or(&NULL), 0);
                self.out.push_str(" do");
                self.block_field(node, "body");
                self.out.push_str("end");
            }
            "RepeatStatement" => {
                self.out.push_str("repeat");
                let body = arr(node, "body");
                self.indent += 1;
                for i in 0..body.len() {
                    self.nl();
                    self.statement(&body[i]);
                    if i + 1 < body.len() && statement_starts_paren(&body[i + 1]) {
                        self.out.push(';');
                    }
                }
                self.indent -= 1;
                self.nl();
                self.out.push_str("until ");
                self.expr(get(node, "condition").unwrap_or(&NULL), 0);
            }
            "IfStatement" => {
                self.out.push_str("if ");
                self.expr(get(node, "condition").unwrap_or(&NULL), 0);
                self.out.push_str(" then");
                self.block_field(node, "thenBody");
                for clause in arr(node, "elseifClauses") {
                    self.out.push_str("elseif ");
                    self.expr(get(clause, "condition").unwrap_or(&NULL), 0);
                    self.out.push_str(" then");
                    self.block_field(clause, "body");
                }
                if truthy(get(node, "elseBody")) {
                    self.out.push_str("else");
                    self.block_field(node, "elseBody");
                }
                self.out.push_str("end");
            }
            "ForNumericStatement" => {
                self.out.push_str("for ");
                match get(node, "var") {
                    Some(v) => self.out.push_str(&field_str(v, "name")),
                    None => self.out.push_str("undefined"),
                }
                self.out.push_str(" = ");
                self.expr(get(node, "start").unwrap_or(&NULL), 0);
                self.out.push_str(", ");
                self.expr(get(node, "end").unwrap_or(&NULL), 0);
                if truthy(get(node, "step")) {
                    self.out.push_str(", ");
                    self.expr(get(node, "step").unwrap_or(&NULL), 0);
                }
                self.out.push_str(" do");
                self.block_field(node, "body");
                self.out.push_str("end");
            }
            "ForInStatement" => {
                self.out.push_str("for ");
                for (i, v) in arr(node, "vars").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(", ");
                    }
                    self.out.push_str(&field_str(v, "name"));
                }
                self.out.push_str(" in ");
                self.expr_list(arr(node, "iter"));
                self.out.push_str(" do");
                self.block_field(node, "body");
                self.out.push_str("end");
            }
            "FunctionStatement" => {
                self.attributes(node);
                self.out.push_str("function ");
                let name_node = get(node, "name").unwrap_or(&NULL);
                self.expr(get(name_node, "base").unwrap_or(&NULL), 0);
                if truthy(get(name_node, "method")) {
                    self.out.push(':');
                    self.out.push_str(&field_str(name_node, "method"));
                }
                self.func_tail(node);
            }
            "LocalFunctionStatement" => {
                self.attributes(node);
                self.out.push_str("local function ");
                self.out.push_str(&field_str(node, "name"));
                self.func_tail(node);
            }
            "LocalStatement" => {
                self.out.push_str("local ");
                for (i, v) in arr(node, "vars").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(", ");
                    }
                    self.out.push_str(&field_str(v, "name"));
                    if let Some(t) = get(v, "type") {
                        if truthy(Some(t)) {
                            self.out.push_str(": ");
                            self.type_(t);
                        }
                    }
                }
                let values = arr(node, "values");
                if !values.is_empty() {
                    self.out.push_str(" = ");
                    self.expr_list(values);
                }
            }
            "TypeStatement" | "ExportTypeStatement" => {
                self.out.push_str(if crate::type_of(node) == "ExportTypeStatement" {
                    "export type "
                } else {
                    "type "
                });
                self.out.push_str(&field_str(node, "name"));
                self.generic_list(node);
                self.out.push_str(" = ");
                self.type_(get(node, "value").unwrap_or(&NULL));
            }
            "TypeFunctionStatement" | "ExportTypeFunctionStatement" => {
                self.out.push_str(
                    if crate::type_of(node) == "ExportTypeFunctionStatement" {
                        "export type function "
                    } else {
                        "type function "
                    },
                );
                self.out.push_str(&field_str(node, "name"));
                self.func_tail(node);
            }
            "ReturnStatement" => {
                let values = arr(node, "values");
                self.out.push_str("return");
                if !values.is_empty() {
                    self.out.push(' ');
                    self.expr_list(values);
                }
            }
            "BreakStatement" => self.out.push_str("break"),
            "ContinueStatement" => self.out.push_str("continue"),
            other => panic!("Printer: unknown statement {}", other),
        }
    }

    fn generic_list(&mut self, node: &Value) {
        match get(node, "generics") {
            None | Some(Value::Null) => {}
            Some(Value::Array(g)) => {
                if !g.is_empty() {
                    self.out.push('<');
                    for (i, v) in g.iter().enumerate() {
                        if i > 0 {
                            self.out.push_str(", ");
                        }
                        self.out.push_str(&js_string(v));
                    }
                    self.out.push('>');
                }
            }
            Some(g) => {
                let params = arr(g, "params");
                if params.is_empty() {
                    return;
                }
                self.out.push('<');
                for (i, p) in params.iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(", ");
                    }
                    self.out.push_str(&field_str(p, "name"));
                    if let Some(d) = get(p, "default") {
                        if truthy(Some(d)) {
                            self.out.push_str(" = ");
                            self.type_or_pack(d);
                        }
                    }
                }
                self.out.push('>');
            }
        }
    }

    fn return_type(&mut self, rt: &Value) {
        match crate::type_of(rt) {
            "TypePack" => {
                self.out.push('(');
                for (i, t) in arr(rt, "types").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(", ");
                    }
                    self.type_(t);
                }
                self.out.push(')');
            }
            "VariadicTypePack" => {
                self.out.push_str("...");
                self.type_(get(rt, "inner").unwrap_or(&NULL));
            }
            "GenericTypePack" => {
                self.out.push_str(&field_str(rt, "name"));
                self.out.push_str("...");
            }
            _ => self.type_(rt),
        }
    }

    fn type_or_pack(&mut self, t: &Value) {

        self.return_type(t)
    }

    fn type_(&mut self, t: &Value) {
        match crate::type_of(t) {
            "NilType" => self.out.push_str("nil"),
            "SingletonType" => match get(t, "value") {
                Some(Value::String(s)) => write_quoted(&mut self.out, s),
                Some(v) => self.out.push_str(&js_string(v)),
                None => self.out.push_str("undefined"),
            },
            "IdentifierType" => {
                if let Some(m) = get(t, "module") {
                    if truthy(Some(m)) {
                        self.out.push_str(&js_string(m));
                        self.out.push('.');
                    }
                }
                self.out.push_str(&field_str(t, "name"));
                let params = arr(t, "typeParams");
                if !params.is_empty() {
                    self.out.push('<');
                    for (i, p) in params.iter().enumerate() {
                        if i > 0 {
                            self.out.push_str(", ");
                        }
                        self.type_or_pack(p);
                    }
                    self.out.push('>');
                }
            }
            "TypeofType" => {
                self.out.push_str("typeof(");
                self.expr(get(t, "expression").unwrap_or(&NULL), 0);
                self.out.push(')');
            }
            "TableType" => {
                if truthy(get(t, "arrayType")) {
                    self.out.push('{');
                    self.type_(get(t, "arrayType").unwrap_or(&NULL));
                    self.out.push('}');
                    return;
                }
                self.out.push('{');
                for (i, p) in arr(t, "props").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str("; ");
                    }
                    if truthy(get(p, "readOnly")) {
                        self.out.push_str("read ");
                    } else if truthy(get(p, "writeOnly")) {
                        self.out.push_str("write ");
                    }
                    if crate::type_of(p) == "TableIndexerType" {
                        self.out.push('[');
                        self.type_(get(p, "indexType").unwrap_or(&NULL));
                        self.out.push_str("]: ");
                        self.type_(get(p, "valueType").unwrap_or(&NULL));
                    } else {
                        self.out.push_str(&field_str(p, "name"));
                        self.out.push_str(": ");
                        self.type_(get(p, "propType").unwrap_or(&NULL));
                    }
                }
                self.out.push('}');
            }
            "FunctionType" => {
                let generics = arr(t, "generics");
                if !generics.is_empty() {
                    self.out.push('<');
                    for (i, g) in generics.iter().enumerate() {
                        if i > 0 {
                            self.out.push_str(", ");
                        }
                        self.out.push_str(&js_string(g));
                    }
                    self.out.push('>');
                }
                self.out.push('(');
                for (i, p) in arr(t, "params").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(", ");
                    }
                    match crate::type_of(p) {
                        "VariadicTypePack" => {
                            self.out.push_str("...");
                            self.type_(get(p, "inner").unwrap_or(&NULL));
                        }
                        "GenericTypePack" => {
                            self.out.push_str(&field_str(p, "name"));
                            self.out.push_str("...");
                        }
                        _ => {
                            if let Some(n) = get(p, "name") {
                                if truthy(Some(n)) {
                                    self.out.push_str(&js_string(n));
                                    self.out.push_str(": ");
                                }
                            }
                            self.type_(get(p, "type").unwrap_or(&NULL));
                        }
                    }
                }
                self.out.push_str(") -> ");
                self.return_type(get(t, "returnType").unwrap_or(&NULL));
            }
            "ParenType" => {
                self.out.push('(');
                self.type_(get(t, "inner").unwrap_or(&NULL));
                self.out.push(')');
            }
            "UnionType" => {

                for (i, s) in arr(t, "types").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(" | ");
                    }
                    self.type_(get(s, "type").unwrap_or(&NULL));
                    if truthy(get(s, "optional")) {
                        self.out.push('?');
                    }
                }
            }
            "IntersectionType" => {
                for (i, x) in arr(t, "types").iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(" & ");
                    }
                    self.type_(x);
                }
            }
            other => panic!("Printer: unknown type {}", other),
        }
    }

    fn expr(&mut self, node: &Value, min_prec: i32) {
        match crate::type_of(node) {
            "Identifier" => self.out.push_str(&field_str(node, "name")),
            "NilLiteral" => self.out.push_str("nil"),
            "BooleanLiteral" => {
                self.out.push_str(if truthy(get(node, "value")) {
                    "true"
                } else {
                    "false"
                });
            }
            "NumberLiteral" => match get(node, "raw") {
                Some(v) => self.out.push_str(&js_string(v)),
                None => self.out.push_str(&field_str(node, "value")),
            },
            "StringLiteral" => match get(node, "escaped") {

                Some(v) => {
                    self.out.push('"');
                    self.out.push_str(&js_string(v));
                    self.out.push('"');
                }
                None => write_quoted(&mut self.out, &field_str(node, "value")),
            },
            "VarargExpression" => self.out.push_str("..."),
            "StringInterpolation" => {
                self.out.push('`');
                for part in arr(node, "parts") {
                    match part {
                        Value::String(s) => write_quote_interp_part(&mut self.out, s),
                        other => {
                            self.out.push('{');
                            self.expr(other, 0);
                            self.out.push('}');
                        }
                    }
                }
                self.out.push('`');
            }
            "ParenExpression" => {
                self.out.push('(');
                self.expr(get(node, "expression").unwrap_or(&NULL), 0);
                self.out.push(')');
            }
            "BinaryExpression" => {
                let op = field_str(node, "operator");
                let prec = bin_prec(&op);
                let right_assoc = op == ".." || op == "^";
                let paren = prec < min_prec;
                if paren {
                    self.out.push('(');
                }
                self.expr(
                    get(node, "left").unwrap_or(&NULL),
                    if right_assoc { prec + 1 } else { prec },
                );
                self.out.push(' ');
                self.out.push_str(&op);
                self.out.push(' ');

                let right_min = if op == "^" {
                    UNARY_PREC
                } else if right_assoc {
                    prec
                } else {
                    prec + 1
                };
                self.expr(get(node, "right").unwrap_or(&NULL), right_min);
                if paren {
                    self.out.push(')');
                }
            }
            "UnaryExpression" => {
                let paren = UNARY_PREC < min_prec;
                if paren {
                    self.out.push('(');
                }
                let op = field_str(node, "operator");
                let arg = get(node, "argument").unwrap_or(&NULL);
                if op == "not" {
                    self.out.push_str("not ");
                } else {
                    self.out.push_str(&op);

                    if expr_first_char(arg, UNARY_PREC) == '-' {
                        self.out.push(' ');
                    }
                }
                self.expr(arg, UNARY_PREC);
                if paren {
                    self.out.push(')');
                }
            }
            "CallExpression" => {
                self.primary(get(node, "callee").unwrap_or(&NULL));
                self.out.push('(');
                self.expr_list(arr(node, "args"));
                self.out.push(')');
            }
            "MethodCallExpression" => {
                self.primary(get(node, "object").unwrap_or(&NULL));
                self.out.push(':');
                self.out.push_str(&field_str(node, "method"));
                self.out.push('(');
                self.expr_list(arr(node, "args"));
                self.out.push(')');
            }
            "IndexExpression" => {
                self.primary(get(node, "object").unwrap_or(&NULL));
                self.out.push('[');
                self.expr(get(node, "index").unwrap_or(&NULL), 0);
                self.out.push(']');
            }
            "MemberExpression" => {

                const LIBS: [&str; 9] = [
                    "string", "table", "math", "bit32", "debug", "coroutine", "os", "utf8",
                    "buffer",
                ];
                let obj_node = get(node, "object").unwrap_or(&NULL);
                let property = field_str(node, "property");
                if crate::type_of(obj_node) == "Identifier"
                    && LIBS.contains(&get_str(obj_node, "name").unwrap_or(""))
                {

                    self.primary(obj_node);
                    self.out.push_str("[\"");
                    for c in property.chars() {
                        let mut buf = [0u16; 2];
                        let _ = write!(self.out, "\\{}", c.encode_utf16(&mut buf)[0]);
                    }
                    self.out.push_str("\"]");
                    return;
                }
                self.primary(obj_node);
                self.out.push('.');
                self.out.push_str(&property);
            }
            "TableConstructor" => {
                let fields = arr(node, "fields");
                self.out.push('{');
                for (i, f) in fields.iter().enumerate() {
                    if i > 0 {
                        self.out.push_str(", ");
                    }
                    let value = get(f, "value").unwrap_or(&NULL);
                    match get_str(f, "kind").unwrap_or("") {
                        "named" => {
                            self.out.push_str(&field_str(f, "name"));
                            self.out.push_str(" = ");
                            self.expr(value, 0);
                        }
                        "index" => {
                            self.out.push('[');
                            self.expr(get(f, "index").unwrap_or(&NULL), 0);
                            self.out.push_str("] = ");
                            self.expr(value, 0);
                        }
                        _ => self.expr(value, 0),
                    }
                }
                self.out.push('}');
            }
            "FunctionExpression" => {
                self.attributes(node);
                self.out.push_str("function");
                self.func_tail(node);
            }
            "TypeAssertion" => {
                let paren = min_prec > 0;
                if paren {
                    self.out.push('(');
                }
                self.expr(get(node, "expression").unwrap_or(&NULL), UNARY_PREC);
                self.out.push_str(" :: ");
                self.type_(get(node, "assertedType").unwrap_or(&NULL));
                if paren {
                    self.out.push(')');
                }
            }
            "IfElseExpression" => {
                let paren = min_prec > 0;
                if paren {
                    self.out.push('(');
                }
                self.out.push_str("if ");
                self.expr(get(node, "condition").unwrap_or(&NULL), 0);
                self.out.push_str(" then ");
                self.expr(get(node, "thenExp").unwrap_or(&NULL), 0);
                for clause in arr(node, "elseifClauses") {
                    self.out.push_str(" elseif ");
                    self.expr(get(clause, "condition").unwrap_or(&NULL), 0);
                    self.out.push_str(" then ");
                    self.expr(get(clause, "value").unwrap_or(&NULL), 0);
                }
                self.out.push_str(" else ");
                self.expr(get(node, "elseExp").unwrap_or(&NULL), 0);
                if paren {
                    self.out.push(')');
                }
            }
            other => panic!("Printer: unknown expression {}", other),
        }
    }

    fn primary(&mut self, node: &Value) {
        match crate::type_of(node) {
            "Identifier"
            | "CallExpression"
            | "MethodCallExpression"
            | "IndexExpression"
            | "MemberExpression"
            | "ParenExpression"
            | "StringLiteral" => self.expr(node, 0),
            _ => {
                self.out.push('(');
                self.expr(node, 0);
                self.out.push(')');
            }
        }
    }
}

pub fn print_chunk(ast: &Value) -> String {
    let mut p = Printer { one_line: false, indent: 0, out: String::with_capacity(4096) };
    p.chunk(ast);
    p.out
}

pub fn print_chunk_one_line(ast: &Value) -> String {
    let mut p = Printer { one_line: true, indent: 0, out: String::with_capacity(4096) };
    p.chunk(ast);
    p.out
}

pub fn print_expression(ast: &Value) -> String {
    let mut p = Printer { one_line: false, indent: 0, out: String::with_capacity(256) };
    p.expr(ast, 0);
    p.out
}
