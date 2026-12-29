use crate::shared_gen;
use crate::{get, truthy};
use serde_json::{json, Value};

pub struct EngineError {
    pub code: String,
    pub message: String,
    pub details: Value,
}

fn err(code: &str, message: &str, details: Value) -> EngineError {
    EngineError { code: code.into(), message: message.into(), details }
}

fn shift_error_lines(details: Vec<Value>, line_offset: i64, char_offset: i64) -> Vec<Value> {
    if line_offset == 0 && char_offset == 0 {
        return details;
    }
    details
        .into_iter()
        .map(|mut d| {
            if let Some(loc) = d.get_mut("loc") {
                for end in ["start", "end"] {
                    if let Some(p) = loc.get_mut(end) {
                        if let Some(l) = p.get("line").and_then(|v| v.as_i64()) {
                            p["line"] = json!((l - line_offset).max(1));
                        }
                        if let Some(o) = p.get("offset").and_then(|v| v.as_i64()) {
                            p["offset"] = json!((o - char_offset).max(0));
                        }
                    }
                }
            }
            d
        })
        .collect()
}

fn goto_hint(code: &str) -> bool {

    if code.contains("::") {
        return true;
    }
    let b = code.as_bytes();
    let mut i = 0;
    while i + 4 <= b.len() {
        if &b[i..i + 4] == b"goto" {
            let prev_ok = i == 0 || !(b[i - 1] == b':' || b[i - 1].is_ascii_alphanumeric() || b[i - 1] == b'_');
            let next_ok = i + 4 >= b.len()
                || !(b[i + 4] == b':' || b[i + 4].is_ascii_alphanumeric() || b[i + 4] == b'_');
            if prev_ok && next_ok {
                return true;
            }
        }
        i += 1;
    }
    false
}

fn dialect_candidate(code: &str) -> bool {

    let b = code.as_bytes();
    for i in 0..b.len() {
        match b[i] {
            b'&' | b'|' => return true,
            b'~' => {
                if b.get(i + 1) != Some(&b'=') {
                    return true;
                }
            }
            b'<' => {
                if b.get(i + 1) == Some(&b'<') {
                    return true;
                }
            }
            b'>' => {
                if b.get(i + 1) == Some(&b'>') {
                    return true;
                }
            }
            _ => {}
        }
    }
    false
}

fn timing(label: &str, t: &mut std::time::Instant) {
    if std::env::var("DT_ENGINE_TIMING").is_ok() {
        let hwm = std::fs::read_to_string("/proc/self/status").unwrap_or_default()
            .lines().find(|l| l.starts_with("VmHWM")).unwrap_or("").to_string();
        eprintln!("[timing] {} {:?} {}", label, t.elapsed(), hwm);
        *t = std::time::Instant::now();
    }
}

pub fn obfuscate_raw(code: &str, engine_options: &Value) -> Result<Value, EngineError> {
    let mut _t = std::time::Instant::now();
    let target = shared_gen::normalize_target(get(engine_options, "target"));
    let no_rename = truthy(get(engine_options, "noRename"));
    let no_preserve = truthy(get(engine_options, "noPreserve"));
    let encode = truthy(get(engine_options, "encodeStrings"));
    let scramble = truthy(get(engine_options, "scramble"));
    let one_line = truthy(get(engine_options, "oneLine"));
    let vm_type = crate::get_str(engine_options, "vmType").unwrap_or("none").to_string();
    let _vm_level = shared_gen::normalize_vm_level(get(engine_options, "vmLevel"));

    let line_offset = get(engine_options, "_lineOffset").and_then(|v| v.as_i64()).unwrap_or(0);
    let char_offset = get(engine_options, "_charOffset").and_then(|v| v.as_i64()).unwrap_or(0);

    let (tokens, lex_errors) = crate::lexer::lex(code);
    if !lex_errors.is_empty() {
        return Err(err(
            "LEX_ERROR",
            "Lexer error",
            Value::Array(shift_error_lines(lex_errors, line_offset, char_offset)),
        ));
    }
    timing("lex", &mut _t);
    let mut parsed = crate::parser::parse_with_errors(tokens);
    let parse_errors: Vec<Value> = match crate::take(&mut parsed, "errors") {
        Some(Value::Array(a)) => a,
        _ => Vec::new(),
    };
    if !parse_errors.is_empty() {
        let mut details = shift_error_lines(parse_errors, line_offset, char_offset);
        if goto_hint(code) {
            let loc = details.first().and_then(|d| get(d, "loc")).cloned().unwrap_or(Value::Null);
            details.push(json!({
                "message": "goto / labels (::) are not supported (cannot be accepted for any target)",
                "loc": loc
            }));
        }
        return Err(err("PARSE_ERROR", "Parse error", Value::Array(details)));
    }
    timing("parse", &mut _t);
    let mut ast = crate::take(&mut parsed, "ast").unwrap_or(Value::Null);
    let dropped = crate::take(&mut parsed, "droppedVarAttributes").unwrap_or(Value::Null);

    let dialect_scan = crate::get_str(engine_options, "_dialectScanCode").unwrap_or(code);
    let is_luau = shared_gen::is_luau_target(Some(&Value::String(target.to_string())));
    let dropped_nonempty = dropped.as_array().map(|a| !a.is_empty()).unwrap_or(false);
    let skip_walk = is_luau && !dropped_nonempty && !dialect_candidate(dialect_scan);
    let violations: Vec<String> = if skip_walk {
        Vec::new()
    } else {
        let info = json!({ "droppedVarAttributes": dropped });
        shared_gen::validate_dialect(&ast, Some(&Value::String(target.to_string())), &info)
    };
    if !violations.is_empty() {
        let details: Vec<Value> = violations
            .into_iter()
            .map(|v| {
                if line_offset != 0 {

                    if let Some(rest) = v.strip_prefix("Line ") {
                        if let Some(colon) = rest.find(':') {
                            if let Ok(n) = rest[..colon].parse::<i64>() {
                                return Value::String(format!(
                                    "Line {}:{}",
                                    (n - line_offset).max(1),
                                    &rest[colon + 1..]
                                ));
                            }
                        }
                    }
                }
                Value::String(v)
            })
            .collect();
        return Err(err("DIALECT_ERROR", "Dialect error", Value::Array(details)));
    }

    timing("dialect", &mut _t);
    shared_gen::desugar_dialect(&mut ast, Some(&Value::String(target.to_string())));

    crate::ast_util::strip_locations(&mut ast);
    timing("desugar/strip", &mut _t);
    if vm_type != "register" {
        ast = crate::surface::scrub_surface(ast, &json!({ "inPlace": true }));
    }
    timing("scrub", &mut _t);
    if encode {

        let mut opts = json!({ "enabled": true, "skipOpaque": true, "inPlace": true,
            "lazy": truthy(get(engine_options, "perfHarden")) || vm_type == "register" });

        match get(engine_options, "stringShareKeyHex") {
            None | Some(Value::Null) => {}
            Some(Value::String(hex))
                if hex.len() == 64 && hex.bytes().all(|b| b.is_ascii_hexdigit()) =>
            {
                opts["stringShareKeyHex"] = Value::String(hex.clone());
                if let Some(name) = crate::get_str(engine_options, "stringShareName") {
                    opts["stringShareName"] = Value::String(name.to_string());
                }
            }
            Some(_) => {
                return Err(err(
                    "INVALID_OPTION",
                    "stringShareKeyHex must be 64 hex characters",
                    Value::Null,
                ));
            }
        }
        if vm_type == "register" {
            if let Some(name) = crate::get_str(engine_options, "atBoundaryName") {
                opts["skipUntilLocal"] = json!(name);
            }
        }
        ast = crate::string_encode::encode_strings(ast, &opts);
    }
    timing("encode", &mut _t);
    if scramble {
        ast = crate::scramble::scramble_control_flow(ast, &json!({ "enabled": true, "inPlace": true }));
    }

    timing("scramble", &mut _t);
    let rename_opts = json!({
        "renameLocals": !no_rename,
        "preserveGlobals": !no_preserve,
        "inPlace": true
    });

    if vm_type == "register" {
        let obfuscated = crate::rename::obfuscate(ast, &rename_opts);
        timing("rename", &mut _t);
        let chunk = crate::reg_compile::reg_compile(&obfuscated);
        timing("reg_compile", &mut _t);
        let seed = (crate::entropy_u32()) ^ ((std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .map(|d| d.as_millis() as u32)
            .unwrap_or(0)));
        let mut gen_opts = json!({
            "level": "debug",
            "executorGlobals": true,
            "strictEnv": is_luau,
            "debugTrace": false,
            "polymorphicSeed": seed,
            "disableFeatures": ["controlFlowFlattening"],
            "forceFeatures": ["opcodeShuffle", "streamCipher", "dispatchHardening", "stringEncoding", "opcodeFusion"],
            "forceBlob": true,
            "vmDeltaPad": get(engine_options, "vmDeltaPad").and_then(|v| v.as_u64()).unwrap_or(0) as u32,
            "contextPlaceId": get(engine_options, "contextPlaceId").cloned().unwrap_or(Value::Null),
            "diag": truthy(get(engine_options, "diag")),
            "_noWatermark": true,
            "_parts": truthy(get(engine_options, "_parts")),
            "fmt3": !matches!(get(engine_options, "fmt3"), Some(Value::Bool(false)))
        });
        if truthy(get(engine_options, "atMix")) {
            gen_opts["atMarker"] = json!([305419896u32, 2246822519u32, 2654435761u32]);
        }
        let out = crate::reg_vm_gen::generate_reg_vm(&chunk, &gen_opts);
        timing("reg_vm_gen", &mut _t);
        drop(chunk);
        drop(obfuscated);
        return Ok(out);
    }

    let mut obfuscated = crate::rename::obfuscate(ast, &rename_opts);
    timing("rename", &mut _t);
    if truthy(get(engine_options, "perfHarden")) {
        crate::perf_harden::perf_harden(&mut obfuscated);
        timing("perf_harden", &mut _t);
    }
    let out = if one_line {
        crate::printer::print_chunk_one_line(&obfuscated)
    } else {
        crate::printer::print_chunk(&obfuscated)
    };
    timing("print", &mut _t);
    drop(obfuscated);
    Ok(Value::String(out))
}

pub fn obfuscate_decoy_source(source: &str) -> Result<String, String> {
    let (tokens, lex_errors) = crate::lexer::lex(source);
    if !lex_errors.is_empty() {
        return Err("decoy lex error".into());
    }
    let parsed = crate::parser::parse_with_errors(tokens);
    let parse_errors = get(&parsed, "errors").and_then(|v| v.as_array()).map(|a| a.len()).unwrap_or(0);
    if parse_errors > 0 {
        return Err("decoy parse error".into());
    }
    let mut parsed = parsed;
    let mut ast = crate::take(&mut parsed, "ast").unwrap_or(Value::Null);
    ast = crate::surface::scrub_surface(ast, &json!({ "inPlace": true }));
    shared_gen::numeric_strings(&mut ast);
    ast = crate::scramble::scramble_control_flow(ast, &json!({ "enabled": true, "inPlace": true }));
    ast = crate::rename::obfuscate(
        ast,
        &json!({ "renameLocals": true, "preserveGlobals": true, "inPlace": true }),
    );
    Ok(crate::printer::print_chunk_one_line(&ast))
}

pub fn wrap_with_decoy(code: &str, fingerprint_id: Option<&str>) -> Result<Value, String> {
    shared_gen::wrap_with_decoy(code, fingerprint_id, &|src| obfuscate_decoy_source(src))
}

pub fn obfuscated_prologue(target: &str) -> Result<String, String> {
    let plain = shared_gen::prologue_for(Some(&Value::String(target.to_string())));
    if plain.is_empty() {
        return Ok(plain);
    }
    let uncommented: Vec<&str> = plain
        .lines()
        .filter(|l| {
            let t = l.trim_start();
            !t.starts_with("--")
        })
        .collect();
    let uncommented = uncommented.join("\n");
    let (tokens, lex_errors) = crate::lexer::lex(&uncommented);
    if !lex_errors.is_empty() {
        return Err("prologue lex error".into());
    }
    let parsed = crate::parser::parse_with_errors(tokens);
    if get(&parsed, "errors").and_then(|v| v.as_array()).map(|a| !a.is_empty()).unwrap_or(false) {
        return Err("prologue parse error".into());
    }
    let mut parsed = parsed;
    let mut ast = crate::take(&mut parsed, "ast").unwrap_or(Value::Null);
    ast = crate::surface::scrub_surface(ast, &json!({ "inPlace": true }));
    ast = crate::string_encode::encode_strings(
        ast,
        &json!({ "enabled": true, "inPlace": true, "skipOpaque": true }),
    );
    ast = crate::rename::obfuscate(
        ast,
        &json!({ "renameLocals": true, "preserveGlobals": true, "inPlace": true }),
    );
    Ok(crate::printer::print_chunk_one_line(&ast) + "\n")
}
