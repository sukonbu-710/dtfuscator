use serde_json::Value;

use crate::lexer::{TokTy, TokVal, Token};

use crate::types::{
    parse_function_generics, parse_generic_type_list, parse_type, parse_type_or_pack,
};

const BLOCK_TERMINATORS: &[&str] = &["end", "else", "elseif", "until"];

const COMPOUND_OPERATORS: &[&str] = &[
    "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=",
];

fn binary_precedence(op: &str) -> Option<i32> {
    Some(match op {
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
        _ => return None,
    })
}

const RIGHT_ASSOCIATIVE: &[&str] = &["..", "^"];
const UNARY_PRECEDENCE: i32 = 11;

const CONTINUE_VARIABLE_FOLLOWERS: &[&str] = &[
    "=", ",", ".", "[", ":", "(", "{", "::",
    "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=",
    "+", "-", "*", "/", "//", "%", "^", "..",
    "==", "~=", "<", ">", "<=", ">=", "|", "&", "~",
];

pub(crate) fn props(fields: Vec<(&str, Value)>) -> Value {
    let mut o = serde_json::Map::with_capacity(fields.len());
    for (k, v) in fields {
        o.insert(k.to_string(), v);
    }
    Value::Object(o)
}

pub(crate) fn tok_type(tok: &Token) -> &'static str {
    tok.ty.as_str()
}

pub(crate) fn tok_value(tok: &Token) -> Option<&str> {
    tok.value_str()
}

pub(crate) fn tok_value_field(tok: &Token) -> Option<Value> {
    tok.value_str().map(Value::from)
}

pub(crate) fn name_field(tok: Option<&Token>) -> Option<Value> {
    match tok {
        None => Some(Value::from("")),
        Some(t) => tok_value_field(t),
    }
}

pub(crate) fn push_field(fields: &mut Vec<(&str, Value)>, key: &'static str, val: Option<Value>) {
    if let Some(v) = val {
        fields.push((key, v));
    }
}

pub(crate) fn token_of_loc(node: &Value) -> Token {
    let p = crate::loc_parts(crate::get(node, "loc"));
    let n = |v: &Value| v.as_u64().unwrap_or(0).min(u32::MAX as u64) as u32;
    Token {
        ty: TokTy::Eof,
        value: None,
        raw: None,
        loc: [n(&p[0]), n(&p[1]), n(&p[2]), n(&p[3]), n(&p[4]), n(&p[5])],
    }
}

pub(crate) fn describe_token(tok: &Token) -> String {
    if tok.ty == TokTy::Eof {
        return "end of input".into();
    }

    let v = tok
        .value_str()
        .or_else(|| tok.raw.as_deref())
        .unwrap_or("");
    format!("{} {}", tok_type(tok), json_stringify(&Value::from(v)))
}

pub(crate) fn json_stringify(v: &Value) -> String {
    match v {
        Value::Number(n) => match n.as_f64() {
            Some(f) => crate::js_num_to_string(f),
            None => n.to_string(),
        },
        _ => serde_json::to_string(v).unwrap_or_else(|_| "null".into()),
    }
}

pub(crate) fn json_stringify_opt(v: Option<&Value>) -> String {
    match v {
        None => "undefined".into(),
        Some(v) => json_stringify(v),
    }
}

pub(crate) fn string_value(tok: &Token) -> Value {
    if let Some(v) = tok.value_str() {
        return Value::from(v);
    }
    if let Some(raw) = tok.raw.as_deref() {

        let units: Vec<u16> = raw.encode_utf16().collect();
        if units.len() >= 2 {
            return Value::from(String::from_utf16_lossy(
                &units[1..units.len() - 1],
            ));
        }
    }
    Value::from("")
}

fn number_value(tok: &Token) -> f64 {

    let text = tok.value_str().or_else(|| tok.raw.as_deref()).unwrap_or("");
    let n = js_number(&text.replace('_', ""));
    if n.is_nan() {
        0.0
    } else {
        n
    }
}

pub(crate) fn js_number(text: &str) -> f64 {
    let t = text.trim_matches(|c: char| {
        matches!(
            c,
            ' ' | '\t' | '\n' | '\u{000b}' | '\u{000c}' | '\r' | '\u{00a0}' | '\u{1680}'
                | '\u{2000}'..='\u{200a}' | '\u{2028}' | '\u{2029}' | '\u{202f}'
                | '\u{205f}' | '\u{3000}' | '\u{feff}'
        )
    });
    if t.is_empty() {
        return 0.0;
    }
    let (sign, rest) = if let Some(r) = t.strip_prefix('-') {
        (-1.0, r)
    } else if let Some(r) = t.strip_prefix('+') {
        (1.0, r)
    } else {
        (1.0, t)
    };
    if rest == "Infinity" {
        return sign * f64::INFINITY;
    }

    if sign < 0.0 || t.starts_with('+') {

    } else if let Some(hex) = rest.strip_prefix("0x").or_else(|| rest.strip_prefix("0X")) {
        return radix_number(hex, 16);
    } else if let Some(bin) = rest.strip_prefix("0b").or_else(|| rest.strip_prefix("0B")) {
        return radix_number(bin, 2);
    } else if let Some(oct) = rest.strip_prefix("0o").or_else(|| rest.strip_prefix("0O")) {
        return radix_number(oct, 8);
    }
    if is_js_decimal(rest) {

        let normalized = if let Some(r) = rest.strip_prefix('.') {
            format!("0.{}", r)
        } else {
            rest.to_string()
        };
        if let Ok(n) = normalized.parse::<f64>() {
            return sign * n;
        }
    }
    f64::NAN
}

fn radix_number(digits: &str, radix: u32) -> f64 {
    if digits.is_empty() || !digits.chars().all(|c| c.is_digit(radix)) {
        return f64::NAN;
    }
    let mut n = 0.0f64;
    for c in digits.chars() {
        n = n * radix as f64 + c.to_digit(radix).unwrap() as f64;
    }
    n
}

fn is_js_decimal(s: &str) -> bool {

    let bytes = s.as_bytes();
    let mut i = 0;
    let mut int_digits = 0;
    while i < bytes.len() && bytes[i].is_ascii_digit() {
        i += 1;
        int_digits += 1;
    }
    let mut frac_digits = 0;
    if i < bytes.len() && bytes[i] == b'.' {
        i += 1;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
            frac_digits += 1;
        }
    }
    if int_digits == 0 && frac_digits == 0 {
        return false;
    }
    if i < bytes.len() && (bytes[i] == b'e' || bytes[i] == b'E') {
        i += 1;
        if i < bytes.len() && (bytes[i] == b'+' || bytes[i] == b'-') {
            i += 1;
        }
        let mut exp_digits = 0;
        while i < bytes.len() && bytes[i].is_ascii_digit() {
            i += 1;
            exp_digits += 1;
        }
        if exp_digits == 0 {
            return false;
        }
    }
    i == bytes.len()
}

fn js_number_value(n: f64) -> Value {
    if n.is_nan() || n.is_infinite() {
        return Value::Null;
    }
    if n == n.trunc() && n.abs() < 1e21 {
        if n >= i64::MIN as f64 && n <= i64::MAX as f64 {
            return Value::from(n as i64);
        }
        if n >= 0.0 && n <= u64::MAX as f64 {
            return Value::from(n as u64);
        }
    }
    serde_json::Number::from_f64(n)
        .map(Value::Number)
        .unwrap_or(Value::Null)
}

fn is_assignable(node: &Value) -> bool {
    matches!(
        crate::type_of(node),
        "Identifier" | "MemberExpression" | "IndexExpression"
    )
}

pub struct Parser {
    tokens: Vec<Token>,
    pos: usize,
    errors: Vec<Value>,
    dropped_var_attributes: Vec<Value>,
}

impl Parser {
    pub fn new(mut tokens: Vec<Token>) -> Self {

        for tok in tokens.iter_mut() {
            if tok.value.is_none()
                && matches!(
                    tok.ty,
                    TokTy::Keyword | TokTy::Punctuator | TokTy::Identifier
                )
            {
                if let Some(raw) = &tok.raw {
                    tok.value = Some(TokVal::Owned(raw.clone()));
                }
            }
        }
        if tokens.last().map(|t| t.ty != TokTy::Eof).unwrap_or(true) {
            let loc = match tokens.last() {
                Some(last) => {
                    let l = last.loc;
                    [l[3], l[4], l[5], l[3], l[4], l[5]]
                }
                None => [1, 0, 0, 1, 0, 0],
            };
            tokens.push(Token {
                ty: TokTy::Eof,
                value: None,
                raw: None,
                loc,
            });
        }
        Parser {
            tokens,
            pos: 0,
            errors: Vec::new(),
            dropped_var_attributes: Vec::new(),
        }
    }

    pub fn get_errors(&self) -> &[Value] {
        &self.errors
    }

    pub fn get_dropped_var_attributes(&self) -> &[Value] {
        &self.dropped_var_attributes
    }

    pub fn pos(&self) -> usize {
        self.pos
    }

    pub fn current(&self) -> &Token {
        &self.tokens[usize::min(self.pos, self.tokens.len() - 1)]
    }

    pub fn peek(&self, offset: usize) -> &Token {
        let i = self.pos + offset;
        if i < self.tokens.len() {
            &self.tokens[i]
        } else {
            &self.tokens[self.tokens.len() - 1]
        }
    }

    pub fn prev(&self) -> &Token {
        &self.tokens[self.pos.saturating_sub(1)]
    }

    pub fn advance(&mut self) {
        if tok_type(self.current()) != "EOF" {
            self.pos += 1;
        }
    }

    pub fn advance_token(&mut self) -> Token {
        let tok = self.current().clone();
        self.advance();
        tok
    }

    pub fn at_eof(&self) -> bool {
        tok_type(self.current()) == "EOF"
    }

    pub fn check_punct(&self, value: &str) -> bool {
        let t = self.current();
        tok_type(t) == "Punctuator" && tok_value(t) == Some(value)
    }

    pub fn check_keyword(&self, value: &str) -> bool {
        let t = self.current();
        tok_type(t) == "Keyword" && tok_value(t) == Some(value)
    }

    pub fn check_identifier(&self, name: Option<&str>) -> bool {
        let t = self.current();
        tok_type(t) == "Identifier"
            && (name.is_none() || tok_value(t) == name)
    }

    pub fn match_punct(&mut self, value: &str) -> bool {
        if !self.check_punct(value) {
            return false;
        }
        self.advance();
        true
    }

    pub fn match_keyword(&mut self, value: &str) -> bool {
        if !self.check_keyword(value) {
            return false;
        }
        self.advance();
        true
    }

    pub fn match_identifier(&mut self, name: Option<&str>) -> bool {
        if !self.check_identifier(name) {
            return false;
        }
        self.advance();
        true
    }

    pub fn expect_punct(&mut self, value: &str) -> Option<Token> {
        if self.check_punct(value) {
            return Some(self.advance_token());
        }
        self.error(format!("Expected \"{}\"", value));
        None
    }

    pub fn expect_keyword(&mut self, value: &str) -> Option<Token> {
        if self.check_keyword(value) {
            return Some(self.advance_token());
        }
        self.error(format!("Expected \"{}\"", value));
        None
    }

    pub fn expect_identifier(&mut self) -> Option<Token> {
        if self.check_identifier(None) || self.check_keyword("export") {
            return Some(self.advance_token());
        }
        self.error("Expected Identifier".into());
        None
    }

    pub fn expect_name(&mut self) -> Option<Token> {
        let t = self.current();
        if tok_type(t) == "Identifier" || tok_type(t) == "Keyword" {
            return Some(self.advance_token());
        }
        self.error("Expected Identifier".into());
        None
    }

    pub fn expect_greater_than(&mut self) -> Option<Token> {
        if self.check_punct(">") {
            return Some(self.advance_token());
        }
        let t = self.current().clone();
        if t.ty == TokTy::Punctuator
            && matches!(tok_value(&t), Some(">>") | Some(">="))
        {
            let rest: &'static str = if tok_value(&t) == Some(">>") {
                ">"
            } else {
                "="
            };
            let p = t.loc;

            let mid = [p[0], p[1] + 1, p[2] + 1];
            self.tokens[self.pos] = Token {
                ty: TokTy::Punctuator,
                value: Some(TokVal::Static(rest)),
                raw: None,
                loc: [mid[0], mid[1], mid[2], p[3], p[4], p[5]],
            };
            return Some(Token {
                ty: TokTy::Punctuator,
                value: Some(TokVal::Static(">")),
                raw: None,
                loc: [p[0], p[1], p[2], mid[0], mid[1], mid[2]],
            });
        }
        self.error("Expected \">\"".into());
        None
    }

    pub fn error(&mut self, message: String) {
        let tok = self.current().clone();
        self.error_at(message, &tok);
    }

    pub fn error_at(&mut self, message: String, token: &Token) {

        let loc = crate::loc_to_object(Some(&token.loc_value()));
        self.errors.push(props(vec![
            ("message", Value::from(message)),
            ("loc", loc),
        ]));
    }

    pub fn make(
        &self,
        ty: &str,
        node_props: Value,
        start_token: &Token,
        end_token: Option<&Token>,
    ) -> Value {
        let end_tok = end_token.unwrap_or_else(|| self.prev());
        let sp = start_token.loc;
        let ep = end_tok.loc;
        let loc = Value::Array(vec![
            Value::from(sp[0]),
            Value::from(sp[1]),
            Value::from(sp[2]),
            Value::from(ep[3]),
            Value::from(ep[4]),
            Value::from(ep[5]),
        ]);
        let mut fields = match node_props {
            Value::Object(fields) => fields,
            _ => serde_json::Map::new(),
        };
        let mut node = serde_json::Map::with_capacity(fields.len() + 2);
        node.insert("type".to_string(), Value::from(ty));
        node.append(&mut fields);
        node.insert("loc".to_string(), loc);
        Value::Object(node)
    }

    pub fn parse(&mut self) -> Value {
        let start = self.current().clone();
        let mut body = self.parse_block();

        while !self.at_eof() {
            let tok = self.current().clone();
            self.error_at(format!("Unexpected {}", describe_token(&tok)), &tok);
            self.advance();
            body.extend(self.parse_block());
        }
        self.make(
            "Chunk",
            props(vec![("body", Value::Array(body))]),
            &start,
            None,
        )
    }

    fn parse_block(&mut self) -> Vec<Value> {
        let mut body = Vec::new();
        while !self.at_eof() && !self.is_block_terminator() {
            if self.match_punct(";") {
                continue;
            }
            let before = self.pos;
            let stmt = self.parse_statement();
            let is_return = stmt
                .as_ref()
                .map(|s| crate::type_of(s) == "ReturnStatement")
                .unwrap_or(false);
            if let Some(stmt) = stmt {
                body.push(stmt);
            }
            if self.pos == before {

                let tok = self.current().clone();
                self.error(format!("Unexpected {}", describe_token(&tok)));
                self.advance();
            }
            if is_return {
                self.match_punct(";");
                if !self.at_eof() && !self.is_block_terminator() {
                    self.error(
                        "Return statement must be the last statement in a block"
                            .into(),
                    );

                }
            }
        }
        body
    }

    fn is_block_terminator(&self) -> bool {
        let t = self.current();
        tok_type(t) == "Keyword"
            && tok_value(t)
                .map(|v| BLOCK_TERMINATORS.contains(&v))
                .unwrap_or(false)
    }

    fn parse_statement(&mut self) -> Option<Value> {
        let tok = self.current().clone();

        if self.check_punct("@") {
            return self.parse_attributed_statement();
        }
        if self.check_punct("::") {
            return self.parse_label_error();
        }

        if tok_type(&tok) == "Keyword" {
            return match tok_value(&tok) {
                Some("do") => Some(self.parse_do()),
                Some("while") => Some(self.parse_while()),
                Some("repeat") => Some(self.parse_repeat()),
                Some("if") => Some(self.parse_if_statement()),
                Some("for") => Some(self.parse_for()),
                Some("function") => self.parse_function_statement(None),
                Some("local") => self.parse_local(None),
                Some("return") => Some(self.parse_return()),
                Some("break") => {
                    let start = self.advance_token();
                    Some(self.make("BreakStatement", props(vec![]), &start, None))
                }
                Some("export") => {
                    if self.is_export_type_statement_start() {
                        self.parse_export()
                    } else {
                        self.parse_expression_statement()
                    }
                }
                _ => {
                    self.error_at(
                        format!(
                            "Unexpected Keyword {}",
                            tok.value_str().map(|v| json_stringify(&Value::from(v))).unwrap_or_else(|| "undefined".into())
                        ),
                        &tok,
                    );
                    self.advance();
                    None
                }
            };
        }

        if tok_type(&tok) == "Identifier" {
            if tok_value(&tok) == Some("type") && self.is_type_statement_start() {
                return Some(self.parse_type_statement(false));
            }
            if tok_value(&tok) == Some("continue") && !self.is_continue_variable_use()
            {
                let start = self.advance_token();
                return Some(self.make("ContinueStatement", props(vec![]), &start, None));
            }
            if tok_value(&tok) == Some("goto")
                && tok_type(self.peek(1)) == "Identifier"
            {
                self.error_at("goto is not supported".into(), &tok);
                self.advance();
                self.advance();
                return None;
            }
            return self.parse_expression_statement();
        }

        if self.can_start_prefix_expression() {
            return self.parse_expression_statement();
        }

        self.error_at(format!("Unexpected {}", describe_token(&tok)), &tok);
        self.advance();
        None
    }

    fn parse_label_error(&mut self) -> Option<Value> {
        let start = self.advance_token();
        self.error_at("Labels are not supported".into(), &start);
        if self.check_identifier(None) {
            self.advance();
        }
        self.match_punct("::");
        None
    }

    fn is_type_statement_start(&self) -> bool {
        let next = self.peek(1);
        if tok_type(next) == "Keyword" && tok_value(next) == Some("function") {
            return true;
        }
        if tok_type(next) != "Identifier" {
            return false;
        }
        let after = self.peek(2);
        tok_type(after) == "Punctuator"
            && matches!(tok_value(after), Some("=") | Some("<"))
    }

    fn is_export_type_statement_start(&self) -> bool {
        let type_tok = self.peek(1);
        if !(tok_type(type_tok) == "Identifier" && tok_value(type_tok) == Some("type"))
        {
            return false;
        }
        let after = self.peek(2);
        if tok_type(after) == "Keyword" && tok_value(after) == Some("function") {
            return true;
        }
        let is_name = tok_type(after) == "Identifier"
            || (tok_type(after) == "Keyword" && tok_value(after) == Some("export"));
        if !is_name {
            return false;
        }
        let tail = self.peek(3);
        tok_type(tail) == "Punctuator"
            && matches!(tok_value(tail), Some("=") | Some("<"))
    }

    fn is_continue_variable_use(&self) -> bool {
        let next = self.peek(1);
        if tok_type(next) == "String" || tok_type(next) == "InterpPart" {
            return true;
        }
        if tok_type(next) == "Keyword"
            && matches!(tok_value(next), Some("and") | Some("or"))
        {
            return true;
        }
        tok_type(next) == "Punctuator"
            && tok_value(next)
                .map(|v| CONTINUE_VARIABLE_FOLLOWERS.contains(&v))
                .unwrap_or(false)
    }

    fn parse_attributed_statement(&mut self) -> Option<Value> {
        let attributes = self.parse_attributes();
        if self.check_keyword("function")
            && tok_type(self.peek(1)) == "Identifier"
        {
            return self.parse_function_statement(Some(attributes));
        }
        if self.check_keyword("local")
            && tok_type(self.peek(1)) == "Keyword"
            && tok_value(self.peek(1)) == Some("function")
        {
            return self.parse_local(Some(attributes));
        }
        let cur = self.current().clone();
        self.error_at(
            "Attributes must precede 'function' or 'local function'".into(),
            &cur,
        );

        if self.at_eof() || self.is_block_terminator() {
            return None;
        }
        self.parse_statement()
    }

    fn parse_attributes(&mut self) -> Vec<Value> {
        let mut attributes = Vec::new();
        while self.check_punct("@") {
            self.advance();
            let name_tok = self.expect_identifier();
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(&mut fields, "name", name_field(name_tok.as_ref()));
            if self.match_punct("(") {
                let mut args = Vec::new();
                if !self.check_punct(")") {
                    loop {
                        if let Some(arg) = self.parse_attribute_argument() {
                            args.push(arg);
                        }
                        if !self.match_punct(",") {
                            break;
                        }
                    }
                }
                self.expect_punct(")");
                fields.push(("args", Value::Array(args)));
            }
            attributes.push(props(fields));
        }
        attributes
    }

    fn parse_attribute_argument(&mut self) -> Option<Value> {
        let tok = self.current().clone();
        if tok_type(&tok) == "String" {
            self.advance();
            return Some(string_value(&tok));
        }
        if tok_type(&tok) == "Number" {
            self.advance();
            return Some(js_number_value(number_value(&tok)));
        }
        if self.check_punct("-") && tok_type(self.peek(1)) == "Number" {
            self.advance();
            let num = self.advance_token();
            return Some(js_number_value(-number_value(&num)));
        }
        if self.check_keyword("true") || self.check_keyword("false") {
            self.advance();
            return Some(Value::Bool(tok_value(&tok) == Some("true")));
        }
        self.error_at("Expected attribute argument".into(), &tok);
        if !self.check_punct(")") && !self.check_punct(",") && !self.at_eof() {
            self.advance();
        }
        None
    }

    fn parse_do(&mut self) -> Value {
        let start = self.advance_token();
        let body = self.parse_block();
        self.expect_keyword("end");
        self.make(
            "DoStatement",
            props(vec![("body", Value::Array(body))]),
            &start,
            None,
        )
    }

    fn parse_while(&mut self) -> Value {
        let start = self.advance_token();
        let condition = self.parse_expression();
        self.expect_keyword("do");
        let body = self.parse_block();
        self.expect_keyword("end");
        self.make(
            "WhileStatement",
            props(vec![
                ("condition", condition),
                ("body", Value::Array(body)),
            ]),
            &start,
            None,
        )
    }

    fn parse_repeat(&mut self) -> Value {
        let start = self.advance_token();
        let body = self.parse_block();
        self.expect_keyword("until");
        let condition = self.parse_expression();
        self.make(
            "RepeatStatement",
            props(vec![
                ("body", Value::Array(body)),
                ("condition", condition),
            ]),
            &start,
            None,
        )
    }

    fn parse_if_statement(&mut self) -> Value {
        let start = self.advance_token();
        let condition = self.parse_expression();
        self.expect_keyword("then");
        let then_body = self.parse_block();
        let mut elseif_clauses = Vec::new();
        while self.check_keyword("elseif") {
            self.advance();
            let clause_condition = self.parse_expression();
            self.expect_keyword("then");
            let clause_body = self.parse_block();
            elseif_clauses.push(props(vec![
                ("condition", clause_condition),
                ("body", Value::Array(clause_body)),
            ]));
        }
        let mut fields: Vec<(&str, Value)> = vec![
            ("condition", condition),
            ("thenBody", Value::Array(then_body)),
            ("elseifClauses", Value::Array(elseif_clauses)),
        ];
        if self.match_keyword("else") {
            let else_body = self.parse_block();
            fields.push(("elseBody", Value::Array(else_body)));
        }
        self.expect_keyword("end");
        self.make("IfStatement", props(fields), &start, None)
    }

    fn parse_for(&mut self) -> Value {
        let start = self.advance_token();
        let first_tok = self.expect_identifier();
        let mut first_var = self.identifier_node(first_tok.as_ref());
        let first_annotation = self.parse_optional_type_annotation();
        if let Some(annotation) = &first_annotation {

            crate::set(&mut first_var, "typeAnnotation", annotation.clone());
        }

        if self.match_punct("=") {
            let start_value = self.parse_expression();
            self.expect_punct(",");
            let end_value = self.parse_expression();
            let mut fields: Vec<(&str, Value)> = vec![
                ("var", first_var),
                ("start", start_value),
                ("end", end_value),
            ];
            if self.match_punct(",") {
                let step = self.parse_expression();
                fields.push(("step", step));
            }
            self.expect_keyword("do");
            let body = self.parse_block();
            fields.push(("body", Value::Array(body)));
            self.expect_keyword("end");
            return self.make("ForNumericStatement", props(fields), &start, None);
        }

        if first_annotation.is_some() {
            crate::del(&mut first_var, "typeAnnotation");
            let tok = first_tok.clone().unwrap_or_else(|| self.current().clone());
            self.error_at(
                "Type annotations on for-in variables are not supported".into(),
                &tok,
            );
        }
        let mut vars = vec![first_var];
        while self.match_punct(",") {
            let var_tok = self.expect_identifier();
            let var_node = self.identifier_node(var_tok.as_ref());
            let annotation = self.parse_optional_type_annotation();
            if annotation.is_some() {
                let tok = var_tok.clone().unwrap_or_else(|| self.current().clone());
                self.error_at(
                    "Type annotations on for-in variables are not supported".into(),
                    &tok,
                );
            }
            vars.push(var_node);
        }
        self.expect_keyword("in");
        let iter = self.parse_expression_list();
        self.expect_keyword("do");
        let body = self.parse_block();
        self.expect_keyword("end");
        self.make(
            "ForInStatement",
            props(vec![
                ("vars", Value::Array(vars)),
                ("iter", Value::Array(iter)),
                ("body", Value::Array(body)),
            ]),
            &start,
            None,
        )
    }

    fn parse_return(&mut self) -> Value {
        let start = self.advance_token();
        if self.at_eof() || self.is_block_terminator() || self.check_punct(";") {
            return self.make("ReturnStatement", props(vec![]), &start, None);
        }
        let values = self.parse_expression_list();
        self.make(
            "ReturnStatement",
            props(vec![("values", Value::Array(values))]),
            &start,
            None,
        )
    }

    fn parse_export(&mut self) -> Option<Value> {
        let start = self.current().clone();
        self.advance();
        if self.check_identifier(Some("type")) {
            return Some(self.parse_type_statement(true));
        }
        self.error_at("Expected \"type\" after \"export\"".into(), &start);
        None
    }

    fn parse_type_statement(&mut self, exported: bool) -> Value {
        let start = self.advance_token();
        if self.match_keyword("function") {
            let name_tok = self.expect_identifier();
            let parts = self.parse_function_tail();
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(&mut fields, "name", name_field(name_tok.as_ref()));
            fields.extend(parts);
            return self.make(
                if exported {
                    "ExportTypeFunctionStatement"
                } else {
                    "TypeFunctionStatement"
                },
                props(fields),
                &start,
                None,
            );
        }
        let name_tok = self.expect_identifier();
        let mut fields: Vec<(&str, Value)> = Vec::new();
        push_field(&mut fields, "name", name_field(name_tok.as_ref()));
        if self.check_punct("<") {
            let generics = parse_generic_type_list(self);
            fields.push(("generics", generics));
        }
        self.expect_punct("=");
        let value = parse_type_or_pack(self);
        fields.push(("value", value));
        self.make(
            if exported {
                "ExportTypeStatement"
            } else {
                "TypeStatement"
            },
            props(fields),
            &start,
            None,
        )
    }

    fn parse_local(&mut self, attributes: Option<Vec<Value>>) -> Option<Value> {
        let start = self.advance_token();
        if self.match_keyword("function") {
            let name_tok = self.expect_identifier();
            let parts = self.parse_function_tail();
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(&mut fields, "name", name_field(name_tok.as_ref()));
            if let Some(attrs) = attributes {
                if !attrs.is_empty() {
                    fields.push(("attributes", Value::Array(attrs)));
                }
            }
            fields.extend(parts);
            return Some(self.make(
                "LocalFunctionStatement",
                props(fields),
                &start,
                None,
            ));
        }

        if tok_type(self.current()) == "Number" {

            let num_tok = self.advance_token();
            self.error_at("Expected Identifier".into(), &num_tok);
            self.error_at("Expected statement".into(), &num_tok);
            if self.at_eof() || self.is_block_terminator() {
                return None;
            }
            return self.parse_statement();
        }

        let mut vars = Vec::new();
        loop {
            let name_tok = self.expect_identifier();
            let mut entry_fields: Vec<(&str, Value)> = Vec::new();
            push_field(&mut entry_fields, "name", name_field(name_tok.as_ref()));
            if self.check_punct("<") {

                self.advance();
                let attr_tok = self.expect_identifier();

                let attr_name: Option<Value> = name_field(attr_tok.as_ref());
                self.expect_greater_than();
                match attr_name.as_ref().and_then(|v| v.as_str()) {
                    Some("const") | Some("close") => {
                        self.dropped_var_attributes
                            .push(attr_name.clone().unwrap());
                    }
                    _ => {
                        if crate::truthy(attr_name.as_ref()) {
                            let tok = attr_tok
                                .clone()
                                .unwrap_or_else(|| self.current().clone());
                            self.error_at(
                                format!(
                                    "Unexpected variable attribute {}",
                                    json_stringify_opt(attr_name.as_ref())
                                ),
                                &tok,
                            );
                        }
                    }
                }
            }
            if let Some(annotation) = self.parse_optional_type_annotation() {
                entry_fields.push(("type", annotation));
            }
            vars.push(props(entry_fields));
            if !self.match_punct(",") {
                break;
            }
        }

        let mut fields: Vec<(&str, Value)> = vec![("vars", Value::Array(vars))];
        if self.match_punct("=") {

            let values = if self.can_start_expression() {
                self.parse_expression_list()
            } else {
                Vec::new()
            };
            fields.push(("values", Value::Array(values)));
        }
        Some(self.make("LocalStatement", props(fields), &start, None))
    }

    fn parse_function_statement(
        &mut self,
        attributes: Option<Vec<Value>>,
    ) -> Option<Value> {
        let start = self.advance_token();

        let missing_name =
            !self.check_identifier(None) && !self.check_keyword("export");
        let name = self.parse_func_name();
        let parts = self.parse_function_tail();
        if missing_name {
            return None;
        }
        let mut fields: Vec<(&str, Value)> = vec![("name", name)];
        if let Some(attrs) = attributes {
            if !attrs.is_empty() {
                fields.push(("attributes", Value::Array(attrs)));
            }
        }
        fields.extend(parts);
        Some(self.make("FunctionStatement", props(fields), &start, None))
    }

    fn parse_func_name(&mut self) -> Value {
        let start = self.current().clone();
        let base_tok = self.expect_identifier();
        let mut base = self.identifier_node(base_tok.as_ref());
        while self.match_punct(".") {
            let member_start = if crate::get(&base, "loc").is_some() {
                token_of_loc(&base)
            } else {
                start.clone()
            };
            let prop_tok = self.expect_name();
            let mut fields: Vec<(&str, Value)> = vec![("object", base)];
            push_field(&mut fields, "property", name_field(prop_tok.as_ref()));
            base = self.make("MemberExpression", props(fields), &member_start, None);
        }
        let mut fields: Vec<(&str, Value)> = vec![("base", base)];
        if self.match_punct(":") {
            let method_tok = self.expect_name();
            push_field(&mut fields, "method", name_field(method_tok.as_ref()));
        }
        self.make("FuncName", props(fields), &start, None)
    }

    fn parse_function_tail(&mut self) -> Vec<(&'static str, Value)> {
        let mut parts: Vec<(&'static str, Value)> = Vec::new();
        if self.check_punct("<") {
            let generics = parse_function_generics(self);
            parts.push(("generics", Value::Array(generics)));
        }
        let params = self.parse_params();
        parts.push(("params", Value::Array(params)));
        if let Some(return_type) = self.parse_optional_return_type() {
            parts.push(("returnType", return_type));
        }
        let body = self.parse_block();
        parts.push(("body", Value::Array(body)));
        self.expect_keyword("end");
        parts
    }

    fn parse_params(&mut self) -> Vec<Value> {
        let mut params = Vec::new();
        self.expect_punct("(");
        if !self.check_punct(")") {
            loop {
                let param_start = self.current().clone();
                if self.check_punct("...") {
                    self.advance();
                    let mut fields: Vec<(&str, Value)> =
                        vec![("name", Value::from("..."))];
                    if self.match_punct(":") {
                        let annotation = parse_type_or_pack(self);
                        fields.push(("typeAnnotation", annotation));
                    }
                    fields.push(("variadic", Value::Bool(true)));
                    params.push(self.make("Param", props(fields), &param_start, None));

                    if self.check_punct(",") {
                        self.error(
                            "Variadic parameter must be the last parameter".into(),
                        );
                        while self.match_punct(",") {
                            if self.check_identifier(None) {
                                self.advance();
                            }
                            if self.match_punct(":") {
                                parse_type(self);
                            }
                        }
                    }
                    break;
                }
                let name_tok = self.expect_identifier();
                let mut fields: Vec<(&str, Value)> = Vec::new();
                push_field(&mut fields, "name", name_field(name_tok.as_ref()));
                if let Some(annotation) = self.parse_optional_type_annotation() {
                    fields.push(("typeAnnotation", annotation));
                }
                params.push(self.make("Param", props(fields), &param_start, None));
                if self.match_punct(",") {
                    if self.check_punct(")") {
                        break;
                    }
                    continue;
                }
                break;
            }
        }
        self.expect_punct(")");
        params
    }

    fn parse_optional_type_annotation(&mut self) -> Option<Value> {
        if !self.match_punct(":") {
            return None;
        }
        Some(parse_type(self))
    }

    fn parse_optional_return_type(&mut self) -> Option<Value> {
        if !self.match_punct(":") {
            return None;
        }
        Some(parse_type_or_pack(self))
    }

    fn parse_expression_statement(&mut self) -> Option<Value> {
        let start = self.current().clone();
        let first = self.parse_prefix_expression();

        if self.check_punct(",") || self.check_punct("=") {
            let mut vars = vec![first];
            while self.match_punct(",") {
                vars.push(self.parse_prefix_expression());
            }
            self.expect_punct("=");
            let values = if self.can_start_expression() {
                self.parse_expression_list()
            } else {
                Vec::new()
            };
            if !vars.iter().all(is_assignable) {
                self.error_at("Invalid assignment target".into(), &start);
                return None;
            }
            return Some(self.make(
                "AssignmentStatement",
                props(vec![
                    ("vars", Value::Array(vars)),
                    ("values", Value::Array(values)),
                ]),
                &start,
                None,
            ));
        }

        let tok = self.current().clone();
        if tok_type(&tok) == "Punctuator"
            && tok_value(&tok)
                .map(|v| COMPOUND_OPERATORS.contains(&v))
                .unwrap_or(false)
        {
            self.advance();
            let value = self.parse_expression();
            if !is_assignable(&first) {
                self.error_at("Invalid assignment target".into(), &start);
                return None;
            }
            return Some(self.make(
                "CompoundAssignmentStatement",
                props(vec![
                    ("var", first),
                    (
                        "operator",
                        Value::from(tok_value(&tok).unwrap_or("")),
                    ),
                    ("value", value),
                ]),
                &start,
                None,
            ));
        }

        if matches!(
            crate::type_of(&first),
            "CallExpression" | "MethodCallExpression"
        ) {
            return Some(self.make(
                "FunctionCallStatement",
                props(vec![("call", first)]),
                &start,
                None,
            ));
        }

        self.parse_expression_rest(Some(first), 0);
        self.error_at("Expected statement".into(), &start);
        None
    }

    fn parse_expression_list(&mut self) -> Vec<Value> {
        let mut list = vec![self.parse_expression()];
        while self.match_punct(",") {
            list.push(self.parse_expression());
        }
        list
    }

    pub fn parse_expression(&mut self) -> Value {
        self.parse_expression_rest(None, 0)
    }

    fn parse_expression_rest(
        &mut self,
        initial_left: Option<Value>,
        min_precedence: i32,
    ) -> Value {
        let mut left = if let Some(left) = initial_left {
            left
        } else if self.is_unary_operator() {
            let start = self.current().clone();
            let operator = self.advance_token();
            let argument = self.parse_expression_rest(None, UNARY_PRECEDENCE);
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(
                &mut fields,
                "operator",
                tok_value_field(&operator),
            );
            fields.push(("argument", argument));
            self.make("UnaryExpression", props(fields), &start, None)
        } else {
            self.parse_prefix_expression()
        };

        loop {
            let operator = match self.current_binary_operator() {
                Some(op) => op,
                None => break,
            };
            let precedence = binary_precedence(&operator).unwrap();
            if precedence < min_precedence {
                break;
            }
            self.advance();

            if (operator == "<<" && self.check_punct("<"))
                || (operator == ">>" && self.check_punct(">"))
            {
                self.advance();
            }
            let next_min = if RIGHT_ASSOCIATIVE.contains(&operator.as_str()) {
                precedence
            } else {
                precedence + 1
            };
            let right = self.parse_expression_rest(None, next_min);
            let start = token_of_loc(&left);
            left = self.make(
                "BinaryExpression",
                props(vec![
                    ("operator", Value::from(operator)),
                    ("left", left),
                    ("right", right),
                ]),
                &start,
                None,
            );
        }
        left
    }

    fn is_unary_operator(&self) -> bool {
        let t = self.current();
        if tok_type(t) == "Keyword" {
            return tok_value(t) == Some("not");
        }
        tok_type(t) == "Punctuator"
            && matches!(tok_value(t), Some("-") | Some("#") | Some("~"))
    }

    fn current_binary_operator(&self) -> Option<String> {
        let t = self.current();
        if tok_type(t) == "Keyword" && matches!(tok_value(t), Some("and") | Some("or"))
        {
            return tok_value(t).map(|v| v.to_string());
        }
        if tok_type(t) == "Punctuator" {
            if let Some(v) = tok_value(t) {
                if binary_precedence(v).is_some() {

                    if v == "<" || v == ">" {
                        let next = self.peek(1);
                        if tok_type(next) == "Punctuator" && tok_value(next) == Some(v)
                        {
                            return Some(format!("{}{}", v, v));
                        }
                    }
                    return Some(v.to_string());
                }
            }
        }
        None
    }

    fn can_start_expression(&self) -> bool {
        self.is_unary_operator() || self.can_start_prefix_expression()
    }

    fn can_start_prefix_expression(&self) -> bool {
        let t = self.current();
        if matches!(
            tok_type(t),
            "Identifier" | "Number" | "String" | "InterpPart"
        ) {
            return true;
        }
        if tok_type(t) == "Keyword" {
            return matches!(
                tok_value(t),
                Some("nil")
                    | Some("true")
                    | Some("false")
                    | Some("function")
                    | Some("if")
                    | Some("export")
            );
        }
        tok_type(t) == "Punctuator"
            && matches!(
                tok_value(t),
                Some("(") | Some("{") | Some("...") | Some("@")
            )
    }

    fn parse_prefix_expression(&mut self) -> Value {
        let mut node = self.parse_primary();
        if crate::type_of(&node) != "Identifier"
            && crate::type_of(&node) != "ParenExpression"
        {
            return node;
        }
        loop {
            let start = token_of_loc(&node);
            if self.match_punct(".") {
                let prop_tok = self.expect_name();
                let mut fields: Vec<(&str, Value)> = vec![("object", node)];
                push_field(&mut fields, "property", name_field(prop_tok.as_ref()));
                node = self.make("MemberExpression", props(fields), &start, None);
            } else if self.match_punct("[") {
                let index = self.parse_expression();
                self.expect_punct("]");
                node = self.make(
                    "IndexExpression",
                    props(vec![("object", node), ("index", index)]),
                    &start,
                    None,
                );
            } else if self.check_punct(":") {
                self.advance();
                let method_tok = self.expect_name();
                let args = self.parse_call_arguments(true);
                let mut fields: Vec<(&str, Value)> = vec![("object", node)];
                push_field(&mut fields, "method", name_field(method_tok.as_ref()));
                fields.push(("args", Value::Array(args)));
                node = self.make("MethodCallExpression", props(fields), &start, None);
            } else if self.can_start_call_arguments() {
                let args = self.parse_call_arguments(false);
                node = self.make(
                    "CallExpression",
                    props(vec![
                        ("callee", node),
                        ("args", Value::Array(args)),
                    ]),
                    &start,
                    None,
                );
            } else if self.check_punct("::") {

                self.advance();
                let asserted_type = parse_type_or_pack(self);
                node = self.make(
                    "TypeAssertion",
                    props(vec![
                        ("expression", node),
                        ("assertedType", asserted_type),
                    ]),
                    &start,
                    None,
                );
            } else {
                break;
            }
        }
        node
    }

    fn can_start_call_arguments(&self) -> bool {
        let t = self.current();
        (tok_type(t) == "Punctuator"
            && matches!(tok_value(t), Some("(") | Some("{")))
            || tok_type(t) == "String"
            || tok_type(t) == "InterpPart"
    }

    fn parse_call_arguments(&mut self, required: bool) -> Vec<Value> {
        let t = self.current().clone();
        if self.match_punct("(") {
            let args = if self.check_punct(")") {
                Vec::new()
            } else {
                self.parse_expression_list()
            };
            self.expect_punct(")");
            return args;
        }
        if tok_type(&t) == "String" {
            self.advance();
            return vec![self.make(
                "StringLiteral",
                props(vec![("value", string_value(&t))]),
                &t,
                None,
            )];
        }
        if tok_type(&t) == "InterpPart" {
            return vec![self.parse_string_interpolation()];
        }
        if self.check_punct("{") {
            return vec![self.parse_table_constructor()];
        }
        if required {
            self.error("Expected function call arguments".into());
        }
        Vec::new()
    }

    fn parse_primary(&mut self) -> Value {
        let tok = self.current().clone();

        if tok_type(&tok) == "Identifier" || self.check_keyword("export") {
            self.advance();
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(
                &mut fields,
                "name",
                tok_value_field(&tok),
            );
            return self.make("Identifier", props(fields), &tok, None);
        }
        if tok_type(&tok) == "Number" {
            self.advance();

            let value = tok
                .value_str()
                .or_else(|| tok.raw.as_deref())
                .unwrap_or("")
                .to_string();
            let raw = tok
                .raw
                .as_deref()
                .or_else(|| tok.value_str())
                .unwrap_or("")
                .to_string();
            return self.make(
                "NumberLiteral",
                props(vec![
                    ("value", Value::from(value)),
                    ("raw", Value::from(raw)),
                ]),
                &tok,
                None,
            );
        }
        if tok_type(&tok) == "String" {
            self.advance();
            return self.make(
                "StringLiteral",
                props(vec![("value", string_value(&tok))]),
                &tok,
                None,
            );
        }
        if tok_type(&tok) == "InterpPart" {
            return self.parse_string_interpolation();
        }
        if self.check_punct("...") {
            self.advance();
            return self.make("VarargExpression", props(vec![]), &tok, None);
        }
        if self.check_punct("@") {
            let attributes = self.parse_attributes();
            if self.check_keyword("function") {
                return self.parse_function_expression(Some(attributes));
            }
            let cur = self.current().clone();
            self.error_at(
                "Attributes must precede 'function' or 'local function'".into(),
                &cur,
            );
            return self.parse_primary();
        }
        if self.check_punct("(") {
            let start = self.advance_token();
            let expression = self.parse_expression();
            self.expect_punct(")");
            return self.make(
                "ParenExpression",
                props(vec![("expression", expression)]),
                &start,
                None,
            );
        }
        if self.check_punct("{") {
            return self.parse_table_constructor();
        }
        if tok_type(&tok) == "Keyword" {
            match tok_value(&tok) {
                Some("nil") => {
                    self.advance();
                    return self.make("NilLiteral", props(vec![]), &tok, None);
                }
                Some("true") | Some("false") => {
                    self.advance();
                    return self.make(
                        "BooleanLiteral",
                        props(vec![(
                            "value",
                            Value::Bool(tok_value(&tok) == Some("true")),
                        )]),
                        &tok,
                        None,
                    );
                }
                Some("function") => return self.parse_function_expression(None),
                Some("if") => return self.parse_if_else_expression(),
                _ => {}
            }
        }

        self.error_at("Expected expression".into(), &tok);
        if tok_type(&tok) != "EOF"
            && !self.is_block_terminator()
            && !(tok_type(&tok) == "Punctuator"
                && matches!(
                    tok_value(&tok),
                    Some(")") | Some("]") | Some("}") | Some(",") | Some(";")
                ))
            && !(tok_type(&tok) == "Keyword"
                && matches!(
                    tok_value(&tok),
                    Some("then")
                        | Some("do")
                        | Some("else")
                        | Some("elseif")
                        | Some("until")
                        | Some("end")
                ))
        {
            self.advance();
        }
        self.make("NilLiteral", props(vec![]), &tok, Some(&tok))
    }

    fn parse_function_expression(
        &mut self,
        attributes: Option<Vec<Value>>,
    ) -> Value {
        let start = self.advance_token();
        let parts = self.parse_function_tail();
        let mut fields: Vec<(&str, Value)> = Vec::new();
        if let Some(attrs) = attributes {
            if !attrs.is_empty() {
                fields.push(("attributes", Value::Array(attrs)));
            }
        }
        fields.extend(parts);
        self.make("FunctionExpression", props(fields), &start, None)
    }

    fn parse_if_else_expression(&mut self) -> Value {
        let start = self.advance_token();
        let condition = self.parse_expression();
        self.expect_keyword("then");
        let then_exp = self.parse_expression();
        let mut elseif_clauses = Vec::new();
        while self.check_keyword("elseif") {
            self.advance();
            let clause_condition = self.parse_expression();
            self.expect_keyword("then");
            let value = self.parse_expression();
            elseif_clauses.push(props(vec![
                ("condition", clause_condition),
                ("value", value),
            ]));
        }
        self.expect_keyword("else");
        let else_exp = self.parse_expression();
        self.make(
            "IfElseExpression",
            props(vec![
                ("condition", condition),
                ("thenExp", then_exp),
                ("elseifClauses", Value::Array(elseif_clauses)),
                ("elseExp", else_exp),
            ]),
            &start,
            None,
        )
    }

    fn parse_string_interpolation(&mut self) -> Value {
        let start = self.current().clone();
        let mut parts: Vec<Value> = Vec::new();
        let first = self.current().clone();
        if tok_type(&first) != "InterpPart" {
            self.error_at("Expected string interpolation part".into(), &first);
            return self.make(
                "StringInterpolation",
                props(vec![("parts", Value::Array(parts))]),
                &start,
                None,
            );
        }
        self.advance();
        parts.push(string_value(&first));
        while self.check_punct("{") {
            self.advance();
            parts.push(self.parse_expression());
            self.expect_punct("}");
            if tok_type(self.current()) == "InterpPart" {
                let part = self.advance_token();
                parts.push(string_value(&part));
            } else {
                break;
            }
        }
        self.make(
            "StringInterpolation",
            props(vec![("parts", Value::Array(parts))]),
            &start,
            None,
        )
    }

    fn parse_table_constructor(&mut self) -> Value {
        let start = self.advance_token();
        let mut fields = Vec::new();
        while !self.check_punct("}") && !self.at_eof() {
            let before = self.pos;
            fields.push(self.parse_table_field());
            if self.match_punct(",") || self.match_punct(";") {
                continue;
            }
            if self.check_punct("}") {
                break;
            }
            if self.pos == before {
                let tok = self.current().clone();
                self.error(format!(
                    "Unexpected {} in table constructor",
                    describe_token(&tok)
                ));
                self.advance();
            } else if !self.at_eof() {
                self.error(
                    "Expected \",\" or \";\" in table constructor".into(),
                );
            }
        }
        self.expect_punct("}");
        self.make(
            "TableConstructor",
            props(vec![("fields", Value::Array(fields))]),
            &start,
            None,
        )
    }

    fn parse_table_field(&mut self) -> Value {
        if self.check_punct("[") {
            self.advance();
            let index = self.parse_expression();
            self.expect_punct("]");
            self.expect_punct("=");
            let value = self.parse_expression();
            return props(vec![
                ("kind", Value::from("index")),
                ("index", index),
                ("value", value),
            ]);
        }
        let tok = self.current().clone();
        let next = self.peek(1).clone();
        if (tok_type(&tok) == "Identifier" || tok_type(&tok) == "Keyword")
            && tok_type(&next) == "Punctuator"
            && tok_value(&next) == Some("=")
        {
            self.advance();
            self.advance();
            let value = self.parse_expression();
            let mut fields: Vec<(&str, Value)> = vec![("kind", Value::from("named"))];
            push_field(
                &mut fields,
                "name",
                tok_value_field(&tok),
            );
            fields.push(("value", value));
            return props(fields);
        }
        let value = self.parse_expression();
        props(vec![
            ("kind", Value::from("value")),
            ("value", value),
        ])
    }

    fn identifier_node(&self, tok: Option<&Token>) -> Value {
        match tok {
            Some(tok) => {
                let mut fields: Vec<(&str, Value)> = Vec::new();
                push_field(
                    &mut fields,
                    "name",
                    tok_value_field(tok),
                );
                self.make("Identifier", props(fields), tok, Some(tok))
            }
            None => {
                let here = self.current().clone();
                self.make(
                    "Identifier",
                    props(vec![("name", Value::from(""))]),
                    &here,
                    Some(&here),
                )
            }
        }
    }
}

pub fn parse(tokens: Vec<Token>) -> Value {
    Parser::new(tokens).parse()
}

pub fn parse_with_errors(tokens: Vec<Token>) -> Value {
    let mut parser = Parser::new(tokens);
    let ast = parser.parse();
    props(vec![
        ("ast", ast),
        ("errors", Value::Array(parser.errors.clone())),
        (
            "droppedVarAttributes",
            Value::Array(parser.dropped_var_attributes.clone()),
        ),
    ])
}
