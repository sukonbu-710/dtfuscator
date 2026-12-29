pub mod ast_util;
pub mod lexer;
pub mod parser;
pub mod printer;
pub mod reg_compile;
pub mod reg_vm_gen;
pub mod perf_harden;
pub mod pipeline;
pub mod rename;
pub mod shared_gen;
pub mod scramble;
pub mod string_encode;
pub mod surface;
pub mod tokens;
pub mod types;
pub mod validate;
pub mod vm_runtime;

use serde_json::{Map, Value};

pub type Obj = Map<String, Value>;

pub fn obj() -> Value {
    Value::Object(Map::new())
}

pub fn obj_cap(cap: usize) -> Value {
    Value::Object(Map::with_capacity(cap))
}

const LINEAR_MAX: usize = 16;

pub fn get<'a>(v: &'a Value, k: &str) -> Option<&'a Value> {
    let o = v.as_object()?;
    if o.len() <= LINEAR_MAX {
        o.iter().find(|(key, _)| key.as_str() == k).map(|(_, val)| val)
    } else {
        o.get(k)
    }
}

pub fn get_mut<'a>(v: &'a mut Value, k: &str) -> Option<&'a mut Value> {
    let o = v.as_object_mut()?;
    if o.len() <= LINEAR_MAX {
        o.iter_mut().find(|(key, _)| key.as_str() == k).map(|(_, val)| val)
    } else {
        o.get_mut(k)
    }
}

pub fn take(v: &mut Value, k: &str) -> Option<Value> {
    v.as_object_mut().and_then(|o| o.remove(k))
}

pub fn get_str<'a>(v: &'a Value, k: &str) -> Option<&'a str> {
    get(v, k).and_then(|x| x.as_str())
}

pub fn type_of(v: &Value) -> &str {
    get_str(v, "type").unwrap_or("")
}

pub fn set(v: &mut Value, k: &str, val: Value) {
    if let Value::Object(o) = v {

        if o.len() <= LINEAR_MAX {
            if let Some((_, slot)) = o.iter_mut().find(|(key, _)| key.as_str() == k) {
                *slot = val;
                return;
            }
        } else if let Some(slot) = o.get_mut(k) {
            *slot = val;
            return;
        }
        o.insert(k.to_string(), val);
    }
}

pub fn del(v: &mut Value, k: &str) {
    if let Value::Object(o) = v {
        o.remove(k);
    }
}

pub fn truthy(v: Option<&Value>) -> bool {
    match v {
        None => false,
        Some(Value::Null) => false,
        Some(Value::Bool(b)) => *b,
        Some(Value::Number(n)) => n.as_f64().map(|f| f != 0.0 && !f.is_nan()).unwrap_or(false),
        Some(Value::String(s)) => !s.is_empty(),
        Some(_) => true,
    }
}

pub struct Rng {
    s: u32,
}

impl Rng {
    pub fn new(seed: Option<u32>) -> Self {
        let s = match seed {
            Some(v) => v,
            None => entropy_u32(),
        };
        Rng { s: if s == 0 { 0x9e3779b9 } else { s } }
    }
    pub fn next_f64(&mut self) -> f64 {
        self.s = self.s.wrapping_add(0x6d2b79f5);
        let mut t = self.s;
        t = (t ^ (t >> 15)).wrapping_mul(t | 1);
        t ^= t.wrapping_add((t ^ (t >> 7)).wrapping_mul(t | 61));
        ((t ^ (t >> 14)) as f64) / 4294967296.0
    }
    pub fn int(&mut self, n: usize) -> usize {
        (self.next_f64() * n as f64) as usize
    }
    pub fn state(&self) -> u32 {
        self.s
    }
    pub fn set_state(&mut self, v: u32) {
        self.s = v;
    }
}

pub struct MathRandom {
    s0: u64,
    s1: u64,
}

impl MathRandom {
    pub fn new() -> Self {
        let a = entropy_u64();
        let b = entropy_u64() ^ 0x9e3779b97f4a7c15;
        MathRandom { s0: if a == 0 { 0x2545f4914f6cdd1d } else { a }, s1: b }
    }
    pub fn next_f64(&mut self) -> f64 {
        let mut x = self.s0;
        let y = self.s1;
        self.s0 = y;
        x ^= x << 23;
        self.s1 = x ^ y ^ (x >> 17) ^ (y >> 26);
        let r = self.s1.wrapping_add(y);
        ((r >> 11) as f64) / 9007199254740992.0
    }
    pub fn int(&mut self, n: usize) -> usize {
        (self.next_f64() * n as f64) as usize
    }
    pub fn u32(&mut self) -> u32 {
        (self.next_f64() * 4294967296.0) as u32
    }
}

impl Default for MathRandom {
    fn default() -> Self {
        Self::new()
    }
}

pub fn entropy_u64() -> u64 {
    use std::time::{SystemTime, UNIX_EPOCH};
    let t = SystemTime::now().duration_since(UNIX_EPOCH).unwrap_or_default();
    let mut x = (t.as_nanos() as u64) ^ ((std::process::id() as u64) << 32);

    x ^= (&x as *const u64) as u64;
    x = x.wrapping_add(0x9e3779b97f4a7c15);
    x = (x ^ (x >> 30)).wrapping_mul(0xbf58476d1ce4e5b9);
    x = (x ^ (x >> 27)).wrapping_mul(0x94d049bb133111eb);
    x ^ (x >> 31)
}

pub fn entropy_u32() -> u32 {
    entropy_u64() as u32
}

pub fn js_num_to_string(n: f64) -> String {
    if n.is_nan() {
        return "NaN".into();
    }
    if n.is_infinite() {
        return if n > 0.0 { "Infinity".into() } else { "-Infinity".into() };
    }
    if n == 0.0 {
        return "0".into();
    }
    if n == n.trunc() && n.abs() < 1e21 {
        return format!("{}", n as i64);
    }
    let s = format!("{}", n);
    s
}

pub struct FxHasher {
    hash: u64,
}

const FX_SEED: u64 = 0x51_7c_c1_b7_27_22_0a_95;

impl FxHasher {
    #[inline]
    fn add(&mut self, w: u64) {
        self.hash = (self.hash.rotate_left(5) ^ w).wrapping_mul(FX_SEED);
    }
}

impl std::hash::Hasher for FxHasher {
    #[inline]
    fn finish(&self) -> u64 {
        self.hash
    }
    #[inline]
    fn write(&mut self, bytes: &[u8]) {
        let mut chunks = bytes.chunks_exact(8);
        for c in &mut chunks {
            self.add(u64::from_le_bytes(c.try_into().unwrap()));
        }
        let rem = chunks.remainder();
        if rem.len() >= 4 {
            self.add(u32::from_le_bytes(rem[..4].try_into().unwrap()) as u64);
            let rem = &rem[4..];
            for &b in rem {
                self.add(b as u64);
            }
        } else {
            for &b in rem {
                self.add(b as u64);
            }
        }
    }
    #[inline]
    fn write_u8(&mut self, n: u8) {
        self.add(n as u64);
    }
    #[inline]
    fn write_u32(&mut self, n: u32) {
        self.add(n as u64);
    }
    #[inline]
    fn write_u64(&mut self, n: u64) {
        self.add(n);
    }
    #[inline]
    fn write_usize(&mut self, n: usize) {
        self.add(n as u64);
    }
}

pub type FxBuildHasher = std::hash::BuildHasherDefault<FxHasher>;
pub type FastMap<K, V> = std::collections::HashMap<K, V, FxBuildHasher>;
pub type FastSet<T> = std::collections::HashSet<T, FxBuildHasher>;

impl Default for FxHasher {
    fn default() -> Self {
        FxHasher { hash: 0 }
    }
}

#[derive(Clone, Copy, PartialEq, Eq, Debug)]
pub enum Kind {
    AssignmentStatement,
    BinaryExpression,
    BreakStatement,
    CallExpression,
    CompoundAssignmentStatement,
    ContinueStatement,
    DoStatement,
    ExportTypeFunctionStatement,
    ExportTypeStatement,
    ForInStatement,
    ForNumericStatement,
    FunctionCallStatement,
    FunctionExpression,
    FunctionStatement,
    Identifier,
    IfElseExpression,
    IfStatement,
    IndexExpression,
    LocalFunctionStatement,
    LocalStatement,
    MemberExpression,
    MethodCallExpression,
    NumberLiteral,
    ParenExpression,
    RepeatStatement,
    ReturnStatement,
    StringInterpolation,
    StringLiteral,
    TableConstructor,
    TypeAssertion,
    TypeFunctionStatement,
    TypeStatement,
    UnaryExpression,
    WhileStatement,
    Other,
}

pub fn kind_of(v: &Value) -> Kind {
    match type_of(v) {
        "AssignmentStatement" => Kind::AssignmentStatement,
        "BinaryExpression" => Kind::BinaryExpression,
        "BreakStatement" => Kind::BreakStatement,
        "CallExpression" => Kind::CallExpression,
        "CompoundAssignmentStatement" => Kind::CompoundAssignmentStatement,
        "ContinueStatement" => Kind::ContinueStatement,
        "DoStatement" => Kind::DoStatement,
        "ExportTypeFunctionStatement" => Kind::ExportTypeFunctionStatement,
        "ExportTypeStatement" => Kind::ExportTypeStatement,
        "ForInStatement" => Kind::ForInStatement,
        "ForNumericStatement" => Kind::ForNumericStatement,
        "FunctionCallStatement" => Kind::FunctionCallStatement,
        "FunctionExpression" => Kind::FunctionExpression,
        "FunctionStatement" => Kind::FunctionStatement,
        "Identifier" => Kind::Identifier,
        "IfElseExpression" => Kind::IfElseExpression,
        "IfStatement" => Kind::IfStatement,
        "IndexExpression" => Kind::IndexExpression,
        "LocalFunctionStatement" => Kind::LocalFunctionStatement,
        "LocalStatement" => Kind::LocalStatement,
        "MemberExpression" => Kind::MemberExpression,
        "MethodCallExpression" => Kind::MethodCallExpression,
        "NumberLiteral" => Kind::NumberLiteral,
        "ParenExpression" => Kind::ParenExpression,
        "RepeatStatement" => Kind::RepeatStatement,
        "ReturnStatement" => Kind::ReturnStatement,
        "StringInterpolation" => Kind::StringInterpolation,
        "StringLiteral" => Kind::StringLiteral,
        "TableConstructor" => Kind::TableConstructor,
        "TypeAssertion" => Kind::TypeAssertion,
        "TypeFunctionStatement" => Kind::TypeFunctionStatement,
        "TypeStatement" => Kind::TypeStatement,
        "UnaryExpression" => Kind::UnaryExpression,
        "WhileStatement" => Kind::WhileStatement,
        _ => Kind::Other,
    }
}

pub fn loc_array(sl: u64, sc: u64, so: u64, el: u64, ec: u64, eo: u64) -> Value {
    Value::Array(vec![
        Value::from(sl),
        Value::from(sc),
        Value::from(so),
        Value::from(el),
        Value::from(ec),
        Value::from(eo),
    ])
}

pub fn loc_parts(loc: Option<&Value>) -> [Value; 6] {
    let d = |v: Option<&Value>, fallback: u64| v.cloned().unwrap_or_else(|| Value::from(fallback));
    match loc {
        Some(Value::Array(a)) if a.len() >= 6 => [
            a[0].clone(),
            a[1].clone(),
            a[2].clone(),
            a[3].clone(),
            a[4].clone(),
            a[5].clone(),
        ],
        Some(obj @ Value::Object(_)) => {
            let start = get(obj, "start");
            let end = get(obj, "end");
            let sl = d(start.and_then(|s| get(s, "line")), 1);
            let sc = d(start.and_then(|s| get(s, "column")), 0);
            let so = d(start.and_then(|s| get(s, "offset")), 0);
            match end {
                Some(e) => [
                    sl,
                    sc,
                    so,
                    d(get(e, "line"), 1),
                    d(get(e, "column"), 0),
                    d(get(e, "offset"), 0),
                ],
                None => [sl.clone(), sc.clone(), so.clone(), sl, sc, so],
            }
        }
        _ => [
            Value::from(1),
            Value::from(0),
            Value::from(0),
            Value::from(1),
            Value::from(0),
            Value::from(0),
        ],
    }
}

pub fn loc_to_object(loc: Option<&Value>) -> Value {
    if let Some(Value::Object(_)) = loc {
        return loc.unwrap().clone();
    }
    let p = loc_parts(loc);
    let pos = |line: Value, column: Value, offset: Value| {
        let mut o = Map::with_capacity(3);
        o.insert("line".to_string(), line);
        o.insert("column".to_string(), column);
        o.insert("offset".to_string(), offset);
        Value::Object(o)
    };
    let [sl, sc, so, el, ec, eo] = p;
    let mut o = Map::with_capacity(2);
    o.insert("start".to_string(), pos(sl, sc, so));
    o.insert("end".to_string(), pos(el, ec, eo));
    Value::Object(o)
}
