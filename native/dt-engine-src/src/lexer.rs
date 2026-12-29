use std::collections::HashMap;
use std::rc::Rc;

use serde_json::Value;

use crate::tokens::{KEYWORDS, SINGLE_CHAR_OPERATORS};

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum TokTy {
    Keyword,
    Identifier,
    Number,
    String,
    InterpPart,
    Punctuator,
    Eof,
}

impl TokTy {
    pub fn as_str(self) -> &'static str {
        match self {
            TokTy::Keyword => "Keyword",
            TokTy::Identifier => "Identifier",
            TokTy::Number => "Number",
            TokTy::String => "String",
            TokTy::InterpPart => "InterpPart",
            TokTy::Punctuator => "Punctuator",
            TokTy::Eof => "EOF",
        }
    }
}

#[derive(Clone)]
pub enum TokVal {
    Static(&'static str),
    Shared(Rc<str>),
    Owned(Box<str>),
}

impl TokVal {
    pub fn as_str(&self) -> &str {
        match self {
            TokVal::Static(s) => s,
            TokVal::Shared(s) => s,
            TokVal::Owned(s) => s,
        }
    }
}

#[derive(Clone)]
pub struct Token {
    pub ty: TokTy,
    pub value: Option<TokVal>,

    pub raw: Option<Box<str>>,

    pub loc: [u32; 6],
}

impl Token {
    pub fn value_str(&self) -> Option<&str> {
        self.value.as_ref().map(|v| v.as_str())
    }

    pub fn loc_value(&self) -> Value {
        Value::Array(self.loc.iter().map(|&n| Value::from(n)).collect())
    }
}

#[derive(Default)]
struct FxHasher {
    hash: u64,
}

impl std::hash::Hasher for FxHasher {
    fn write(&mut self, bytes: &[u8]) {
        for &b in bytes {
            self.hash = (self.hash.rotate_left(5) ^ b as u64)
                .wrapping_mul(0x517cc1b727220a95);
        }
    }
    fn finish(&self) -> u64 {
        self.hash
    }
}

type FxBuild = std::hash::BuildHasherDefault<FxHasher>;

#[derive(Clone, Copy)]
struct Pos {
    line: u64,
    column: u64,
    offset: u64,
}

impl Pos {
    fn to_value(self) -> Value {
        let mut o = serde_json::Map::with_capacity(3);
        o.insert("line".to_string(), Value::from(self.line));
        o.insert("column".to_string(), Value::from(self.column));
        o.insert("offset".to_string(), Value::from(self.offset));
        Value::Object(o)
    }
}

fn loc6(start: Pos, end: Pos) -> [u32; 6] {
    let c = |n: u64| n.min(u32::MAX as u64) as u32;
    [
        c(start.line),
        c(start.column),
        c(start.offset),
        c(end.line),
        c(end.column),
        c(end.offset),
    ]
}

fn loc_object(start: Pos, end: Pos) -> Value {
    let mut o = serde_json::Map::with_capacity(2);
    o.insert("start".to_string(), start.to_value());
    o.insert("end".to_string(), end.to_value());
    Value::Object(o)
}

fn is_digit(ch: u16) -> bool {
    (b'0' as u16..=b'9' as u16).contains(&ch)
}

fn is_hex_digit(ch: u16) -> bool {
    is_digit(ch)
        || (b'a' as u16..=b'f' as u16).contains(&ch)
        || (b'A' as u16..=b'F' as u16).contains(&ch)
}

fn is_name_start(ch: u16) -> bool {
    (b'a' as u16..=b'z' as u16).contains(&ch)
        || (b'A' as u16..=b'Z' as u16).contains(&ch)
        || ch == b'_' as u16
}

fn is_whitespace(ch: u16) -> bool {
    matches!(ch, 0x20 | 0x09 | 0x0a | 0x0d | 0x0b | 0x0c)
}

fn simple_escape(ch: u16) -> Option<u16> {
    Some(match ch {
        x if x == b'a' as u16 => 0x0007,
        x if x == b'b' as u16 => 0x0008,
        x if x == b'f' as u16 => 0x000c,
        x if x == b'n' as u16 => 0x000a,
        x if x == b'r' as u16 => 0x000d,
        x if x == b't' as u16 => 0x0009,
        x if x == b'v' as u16 => 0x000b,
        x if x == b'\\' as u16 => b'\\' as u16,
        x if x == b'"' as u16 => b'"' as u16,
        x if x == b'\'' as u16 => b'\'' as u16,
        _ => return None,
    })
}

struct Lexer {
    source: Vec<u16>,
    pos: usize,
    line: u64,
    column: u64,
    tokens: Vec<Token>,
    errors: Vec<Value>,
    intern: HashMap<Box<str>, Rc<str>, FxBuild>,
}

impl Lexer {
    fn new(source: &str) -> Self {
        let units: Vec<u16> = if source.is_ascii() {
            source.bytes().map(|b| b as u16).collect()
        } else {
            source.encode_utf16().collect()
        };
        Lexer {
            tokens: Vec::with_capacity(units.len() / 4 + 16),
            source: units,
            pos: 0,
            line: 1,
            column: 1,
            errors: Vec::new(),
            intern: HashMap::default(),
        }
    }

    fn run(mut self) -> (Vec<Token>, Vec<Value>) {
        loop {
            self.skip_trivia();
            if self.at_end() {
                break;
            }
            self.scan_token();
        }
        let here = self.position();
        self.tokens.push(Token {
            ty: TokTy::Eof,
            value: None,
            raw: None,
            loc: loc6(here, here),
        });
        (self.tokens, self.errors)
    }

    fn at_end(&self) -> bool {
        self.pos >= self.source.len()
    }

    fn peek(&self, ahead: usize) -> u16 {
        self.source.get(self.pos + ahead).copied().unwrap_or(0)
    }

    fn position(&self) -> Pos {
        Pos {
            line: self.line,
            column: self.column,
            offset: self.pos as u64,
        }
    }

    fn advance(&mut self) -> u16 {
        let ch = self.source[self.pos];
        if ch == b'\r' as u16 {
            self.pos += if self.peek(1) == b'\n' as u16 { 2 } else { 1 };
            self.line += 1;
            self.column = 1;
        } else if ch == b'\n' as u16 {
            self.pos += 1;
            self.line += 1;
            self.column = 1;
        } else {
            self.pos += 1;
            self.column += 1;
        }
        ch
    }

    fn slice_str(&self, from: usize, to: usize) -> String {
        let units = &self.source[from..to];
        if units.iter().all(|&u| u < 128) {

            let bytes: Vec<u8> = units.iter().map(|&u| u as u8).collect();

            String::from_utf8(bytes).unwrap_or_default()
        } else {
            String::from_utf16_lossy(units)
        }
    }

    fn emit(
        &mut self,
        ty: TokTy,
        start: Pos,
        value: Option<TokVal>,
        raw: Option<Box<str>>,
    ) {
        let loc = loc6(start, self.position());
        self.tokens.push(Token { ty, value, raw, loc });
    }

    fn intern(&mut self, word: &str) -> Rc<str> {
        if let Some(rc) = self.intern.get(word) {
            return Rc::clone(rc);
        }
        let rc: Rc<str> = Rc::from(word);
        self.intern.insert(Box::from(word), Rc::clone(&rc));
        rc
    }

    fn error(&mut self, message: String, start: Pos) {
        let end = self.position();
        let mut e = serde_json::Map::with_capacity(2);
        e.insert("message".to_string(), Value::from(message));
        e.insert("loc".to_string(), loc_object(start, end));
        self.errors.push(Value::Object(e));
    }

    fn skip_trivia(&mut self) {
        loop {
            let mut pos = self.pos;
            while pos < self.source.len() {
                let c = self.source[pos];
                if c == 32 || c == 9 || c == 11 || c == 12 {
                    pos += 1;
                    self.column += 1;
                } else if c == 10 {
                    pos += 1;
                    self.line += 1;
                    self.column = 1;
                } else if c == 13 {
                    pos += if self.source.get(pos + 1) == Some(&10) {
                        2
                    } else {
                        1
                    };
                    self.line += 1;
                    self.column = 1;
                } else {
                    break;
                }
            }
            self.pos = pos;
            if self.peek(0) == b'-' as u16 && self.peek(1) == b'-' as u16 {
                self.scan_comment();
                continue;
            }
            return;
        }
    }

    fn long_bracket_open(&self, at: usize) -> Option<(usize, usize)> {
        if self.source.get(at) != Some(&(b'[' as u16)) {
            return None;
        }
        let mut i = at + 1;
        while self.source.get(i) == Some(&(b'=' as u16)) {
            i += 1;
        }
        if self.source.get(i) != Some(&(b'[' as u16)) {
            return None;
        }
        Some((i - at - 1, i - at + 1))
    }

    fn consume_long_bracket_body(&mut self, level: usize) -> bool {
        let mut close: Vec<u16> = vec![b']' as u16];
        close.extend(std::iter::repeat(b'=' as u16).take(level));
        close.push(b']' as u16);

        let start = self.pos;
        let mut i = start;
        let mut found = false;
        while i < self.source.len() {
            if self.source[i] == b']' as u16 && self.source[i..].starts_with(&close) {
                found = true;
                break;
            }
            i += 1;
        }
        let seg_end = if found { i + close.len() } else { self.source.len() };
        let mut j = start;
        while j < seg_end {
            let c = self.source[j];
            if c == b'\r' as u16 {
                j += if j + 1 < seg_end && self.source[j + 1] == b'\n' as u16 {
                    2
                } else {
                    1
                };
                self.line += 1;
                self.column = 1;
            } else if c == b'\n' as u16 {
                j += 1;
                self.line += 1;
                self.column = 1;
            } else {
                j += 1;
                self.column += 1;
            }
        }
        self.pos = seg_end;
        found
    }

    fn scan_comment(&mut self) {
        let start = self.position();
        self.advance();
        self.advance();
        if let Some((level, length)) = self.long_bracket_open(self.pos) {
            for _ in 0..length {
                self.advance();
            }
            if !self.consume_long_bracket_body(level) {
                self.error("Unterminated block comment".into(), start);
            }
            return;
        }

        let mut end = self.pos;
        while end < self.source.len()
            && self.source[end] != b'\r' as u16
            && self.source[end] != b'\n' as u16
        {
            end += 1;
        }
        self.column += (end - self.pos) as u64;
        self.pos = end;
    }

    fn scan_token(&mut self) {
        let start = self.position();
        let ch = self.peek(0);

        if is_name_start(ch) {
            self.scan_name(start);
            return;
        }
        if is_digit(ch) || (ch == b'.' as u16 && is_digit(self.peek(1))) {
            self.scan_number(start);
            return;
        }
        if ch == b'"' as u16 || ch == b'\'' as u16 {
            self.scan_short_string(start);
            return;
        }
        if ch == b'`' as u16 {
            self.scan_interpolated_string(start);
            return;
        }
        if ch == b'[' as u16 {
            if let Some(open) = self.long_bracket_open(self.pos) {
                self.scan_long_string(start, open);
                return;
            }

        }
        self.scan_punctuator(start);
    }

    fn scan_name(&mut self, start: Pos) {
        let from = self.pos;
        let mut pos = from;
        while pos < self.source.len() {
            let c = self.source[pos];
            if (97..=122).contains(&c)
                || (65..=90).contains(&c)
                || (48..=57).contains(&c)
                || c == 95
            {
                pos += 1;
            } else {
                break;
            }
        }
        self.column += (pos - from) as u64;
        self.pos = pos;
        let word = self.slice_str(from, pos);

        match KEYWORDS.binary_search(&word.as_str()) {
            Ok(i) => self.emit(
                TokTy::Keyword,
                start,
                Some(TokVal::Static(KEYWORDS[i])),
                None,
            ),
            Err(_) => {
                let name = self.intern(&word);
                self.emit(
                    TokTy::Identifier,
                    start,
                    Some(TokVal::Shared(name)),
                    None,
                );
            }
        }
    }

    fn scan_punctuator(&mut self, start: Pos) {

        let ch = self.peek(0);
        let c1 = self.peek(1);
        let c2 = self.peek(2);
        let eq = b'=' as u16;
        let op: Option<&'static str> = if ch == b'/' as u16 && c1 == b'/' as u16 && c2 == eq {
            Some("//=")
        } else if ch == b'.' as u16 && c1 == b'.' as u16 && c2 == eq {
            Some("..=")
        } else if ch == b'.' as u16 && c1 == b'.' as u16 && c2 == b'.' as u16 {
            Some("...")
        } else if c1 == eq && "+-*/%^<>~=".contains(char::from_u32(ch as u32).unwrap_or('\0'))
            && ch < 128
        {

            Some(match ch as u8 {
                b'+' => "+=",
                b'-' => "-=",
                b'*' => "*=",
                b'/' => "/=",
                b'%' => "%=",
                b'^' => "^=",
                b'<' => "<=",
                b'>' => ">=",
                b'~' => "~=",
                _ => "==",
            })
        } else if ch == b'/' as u16 && c1 == b'/' as u16 {
            Some("//")
        } else if ch == b'.' as u16 && c1 == b'.' as u16 {
            Some("..")
        } else if ch == b'-' as u16 && c1 == b'>' as u16 {
            Some("->")
        } else if ch == b':' as u16 && c1 == b':' as u16 {
            Some("::")
        } else {
            None
        };
        if let Some(op) = op {
            self.pos += op.len();
            self.column += op.len() as u64;
            self.emit(
                TokTy::Punctuator,
                start,
                Some(TokVal::Static(op)),
                None,
            );
            return;
        }
        if ch < 128 && SINGLE_CHAR_OPERATORS.contains(ch as u8 as char) {
            self.pos += 1;
            self.column += 1;
            let op: &'static str = match ch as u8 {
                b'+' => "+",
                b'-' => "-",
                b'*' => "*",
                b'/' => "/",
                b'%' => "%",
                b'^' => "^",
                b'<' => "<",
                b'>' => ">",
                b'=' => "=",
                b'.' => ".",
                b',' => ",",
                b';' => ";",
                b':' => ":",
                b'(' => "(",
                b')' => ")",
                b'[' => "[",
                b']' => "]",
                b'{' => "{",
                b'}' => "}",
                b'|' => "|",
                b'&' => "&",
                b'?' => "?",
                b'@' => "@",
                b'#' => "#",
                _ => "~",
            };
            self.emit(
                TokTy::Punctuator,
                start,
                Some(TokVal::Static(op)),
                None,
            );
            return;
        }

        let bad_len = if (0xd800..=0xdbff).contains(&ch)
            && (0xdc00..=0xdfff).contains(&self.peek(1))
        {
            2
        } else {
            1
        };
        let bad = self.slice_str(self.pos, self.pos + bad_len);
        for _ in 0..bad_len {
            self.advance();
        }
        self.error(format!("Unexpected character: \"{}\"", bad), start);
    }

    fn scan_number(&mut self, start: Pos) {
        let from = self.pos;

        if self.peek(0) == b'0' as u16
            && (self.peek(1) == b'x' as u16 || self.peek(1) == b'X' as u16)
        {
            self.advance();
            self.advance();
            self.consume_run(is_hex_digit);

            if self.peek(0) == b'.' as u16 && is_hex_digit(self.peek(1)) {
                self.advance();
                self.consume_run(is_hex_digit);
            }
            if self.peek(0) == b'p' as u16 || self.peek(0) == b'P' as u16 {
                self.consume_exponent();
            }
        } else if self.peek(0) == b'0' as u16
            && (self.peek(1) == b'b' as u16 || self.peek(1) == b'B' as u16)
        {
            self.advance();
            self.advance();
            self.consume_run(|ch| ch == b'0' as u16 || ch == b'1' as u16);
        } else {
            self.consume_run(is_digit);
            if self.peek(0) == b'.' as u16 && is_digit(self.peek(1)) {
                self.advance();
                self.consume_run(is_digit);
            }
            if self.peek(0) == b'e' as u16 || self.peek(0) == b'E' as u16 {
                self.consume_exponent();
            }
        }

        let raw = self.slice_str(from, self.pos);
        let value = raw.replace('_', "");

        let raw = if raw == value {
            None
        } else {
            Some(raw.into_boxed_str())
        };
        self.emit(
            TokTy::Number,
            start,
            Some(TokVal::Owned(value.into_boxed_str())),
            raw,
        );
    }

    fn consume_run(&mut self, is_digit_like: fn(u16) -> bool) -> bool {
        let mut saw_digit = false;
        loop {
            let ch = self.peek(0);
            if !self.at_end() && is_digit_like(ch) {
                saw_digit = true;
                self.advance();
            } else if !self.at_end() && ch == b'_' as u16 {
                self.advance();
            } else {
                return saw_digit;
            }
        }
    }

    fn consume_exponent(&mut self) -> bool {
        self.advance();
        if self.peek(0) == b'+' as u16 || self.peek(0) == b'-' as u16 {
            self.advance();
        }
        self.consume_run(is_digit)
    }

    fn scan_short_string(&mut self, start: Pos) {
        let from = self.pos;
        let quote = self.advance();
        let mut value: Vec<u16> = Vec::new();
        let mut hit_newline = false;
        while !self.at_end() {

            let run_start = self.pos;
            let mut i = run_start;
            while i < self.source.len() {
                let c = self.source[i];
                if c == quote || c == b'\\' as u16 || c == b'\n' as u16 || c == b'\r' as u16 {
                    break;
                }
                i += 1;
            }
            if i > run_start {
                value.extend_from_slice(&self.source[run_start..i]);
                self.column += (i - run_start) as u64;
                self.pos = i;
                continue;
            }
            let ch = self.peek(0);
            if ch == quote {
                self.advance();
                break;
            }
            if ch == b'\n' as u16 || ch == b'\r' as u16 {
                hit_newline = true;
                break;
            }

            self.decode_escape_into(&mut value);
        }

        if hit_newline {
            self.error("Unterminated string".into(), start);
        }
        let raw = self.slice_str(from, self.pos);
        self.emit(
            TokTy::String,
            start,
            Some(TokVal::Owned(
                String::from_utf16_lossy(&value).into_boxed_str(),
            )),
            Some(raw.into_boxed_str()),
        );
    }

    fn scan_long_string(&mut self, start: Pos, open: (usize, usize)) {
        let (level, length) = open;
        let from = self.pos;
        for _ in 0..length {
            self.advance();
        }
        let body_from = self.pos;
        let closed = self.consume_long_bracket_body(level);
        let close_length = level + 2;
        let body_end = if closed {
            self.pos - close_length
        } else {
            self.pos
        };
        let mut units = &self.source[body_from..body_end];

        if units.starts_with(&[b'\r' as u16, b'\n' as u16]) {
            units = &units[2..];
        } else if units.starts_with(&[b'\n' as u16])
            || units.starts_with(&[b'\r' as u16])
        {
            units = &units[1..];
        }
        let value = String::from_utf16_lossy(units);
        if !closed {
            self.error("Unterminated long string".into(), start);
        }
        let raw = self.slice_str(from, self.pos);
        self.emit(
            TokTy::String,
            start,
            Some(TokVal::Owned(value.into_boxed_str())),
            Some(raw.into_boxed_str()),
        );
    }

    fn decode_escape_into(&mut self, out: &mut Vec<u16>) {
        let start = self.position();
        self.advance();
        if self.at_end() {
            self.error("Unterminated escape sequence".into(), start);
            return;
        }
        let ch = self.peek(0);

        if ch == b'\n' as u16 || ch == b'\r' as u16 {
            self.advance();
            out.push(b'\n' as u16);
            return;
        }
        if let Some(decoded) = simple_escape(ch) {
            self.advance();
            out.push(decoded);
            return;
        }
        if ch == b'z' as u16 {

            self.advance();
            while !self.at_end() && is_whitespace(self.peek(0)) {
                self.advance();
            }
            return;
        }
        if ch == b'x' as u16 {
            self.advance();
            let hex = &self.source[self.pos..usize::min(self.pos + 2, self.source.len())];
            if hex.len() == 2 && hex.iter().all(|&c| is_hex_digit(c)) {
                let code = hex
                    .iter()
                    .fold(0u16, |acc, &c| acc * 16 + hex_val(c));
                self.advance();
                self.advance();
                out.push(code);
                return;
            }
            self.error("Invalid escape sequence: \\x".into(), start);
            return;
        }
        if ch == b'u' as u16 {
            self.decode_unicode_escape(start, out);
            return;
        }
        if is_digit(ch) {
            let mut digits = 0usize;
            let mut code: u32 = 0;
            while digits < 3 && !self.at_end() && is_digit(self.peek(0)) {
                code = code * 10 + (self.advance() - b'0' as u16) as u32;
                digits += 1;
            }
            if code > 255 {
                self.error("Decimal escape sequence too large".into(), start);
                out.push((code % 256) as u16);
                return;
            }
            out.push(code as u16);
            return;
        }

        self.advance();
        out.push(ch);
    }

    fn decode_unicode_escape(&mut self, start: Pos, out: &mut Vec<u16>) {
        self.advance();
        if self.peek(0) != b'{' as u16 || self.at_end() {
            self.error("Invalid escape sequence: \\u".into(), start);
            return;
        }
        self.advance();
        let mut hex_len = 0usize;
        let mut code: u64 = 0;
        while !self.at_end() && is_hex_digit(self.peek(0)) {

            code = (code * 16 + hex_val(self.peek(0)) as u64).min(0x11_0000);
            self.advance();
            hex_len += 1;
        }
        if self.at_end() || self.peek(0) != b'}' as u16 || hex_len == 0 {

            while !self.at_end()
                && self.peek(0) != b'}' as u16
                && self.peek(0) != b'\n' as u16
            {
                self.advance();
            }
            if !self.at_end() && self.peek(0) == b'}' as u16 {
                self.advance();
            }
            self.error("Invalid unicode escape sequence".into(), start);
            return;
        }
        self.advance();
        if code > 0x10ffff || (0xd800..=0xdfff).contains(&code) {
            self.error("Unicode escape sequence out of range".into(), start);
            out.push(0xfffd);
            return;
        }
        let mut buf = [0u16; 2];
        let encoded = char::from_u32(code as u32)
            .unwrap_or('\u{fffd}')
            .encode_utf16(&mut buf);
        out.extend_from_slice(encoded);
    }

    fn scan_interpolated_string(&mut self, start: Pos) {
        let from = self.pos;
        self.advance();
        let mut part_start = start;
        let mut interpolated = false;
        loop {
            let mut value: Vec<u16> = Vec::new();
            #[derive(PartialEq)]
            enum Outcome {
                Eof,
                Closed,
                Expression,
            }
            let mut outcome = Outcome::Eof;
            while !self.at_end() {
                let ch = self.peek(0);
                if ch == b'`' as u16 {
                    self.advance();
                    outcome = Outcome::Closed;
                    break;
                }
                if ch == b'{' as u16 {
                    outcome = Outcome::Expression;
                    break;
                }
                if ch == b'\\' as u16 {
                    self.decode_escape_into(&mut value);
                    continue;
                }
                value.push(ch);
                self.advance();
            }

            if outcome != Outcome::Expression {
                if !interpolated {
                    let raw = self.slice_str(from, self.pos);
                    self.emit(
                        TokTy::String,
                        start,
                        Some(TokVal::Owned(
                            String::from_utf16_lossy(&value).into_boxed_str(),
                        )),
                        Some(raw.into_boxed_str()),
                    );
                } else if !value.is_empty() {
                    self.emit(
                        TokTy::InterpPart,
                        part_start,
                        Some(TokVal::Owned(
                            String::from_utf16_lossy(&value).into_boxed_str(),
                        )),
                        None,
                    );
                }

                if outcome == Outcome::Eof {
                    self.error("Unterminated interpolated string".into(), start);
                }
                return;
            }


            // matching '}'.
            interpolated = true;
            self.emit(
                TokTy::InterpPart,
                part_start,
                Some(TokVal::Owned(
                    String::from_utf16_lossy(&value).into_boxed_str(),
                )),
                None,
            );
            let brace_start = self.position();
            self.advance();
            self.emit(
                TokTy::Punctuator,
                brace_start,
                Some(TokVal::Static("{")),
                None,
            );
            if !self.scan_interpolation_expression() {
                self.error("Unterminated interpolated string".into(), start);
                return;
            }
            part_start = self.position();
        }
    }

    fn scan_interpolation_expression(&mut self) -> bool {
        let mut depth: i64 = 0;
        loop {
            self.skip_trivia();
            if self.at_end() {
                return false;
            }
            let ch = self.peek(0);
            if ch == b'}' as u16 && depth == 0 {
                let brace_start = self.position();
                self.advance();
                self.emit(
                    TokTy::Punctuator,
                    brace_start,
                    Some(TokVal::Static("}")),
                    None,
                );
                return true;
            }
            if ch == b'{' as u16 {
                depth += 1;
            } else if ch == b'}' as u16 {
                depth -= 1;
            }
            self.scan_token();
        }
    }
}

fn hex_val(ch: u16) -> u16 {
    match ch {
        c if is_digit(c) => c - b'0' as u16,
        c if (b'a' as u16..=b'f' as u16).contains(&c) => c - b'a' as u16 + 10,
        c => c - b'A' as u16 + 10,
    }
}

pub fn lex(code: &str) -> (Vec<Token>, Vec<Value>) {
    Lexer::new(code).run()
}
