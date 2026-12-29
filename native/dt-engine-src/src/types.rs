use serde_json::Value;

use crate::lexer::Token;
use crate::parser::{
    describe_token, name_field, props, push_field, string_value, tok_type,
    tok_value, tok_value_field, Parser,
};

const TYPE_TERMINATORS: &[&str] = &[
    ",", ")", "}", "]", ">", ">>", ">=", "|", "&", ":", ";", "=", "->",
    "...",
];

fn is_name_token(tok: &Token) -> bool {
    tok_type(tok) == "Identifier" || tok_type(tok) == "Keyword"
}

fn is_punct(tok: &Token, value: &str) -> bool {
    tok_type(tok) == "Punctuator" && tok_value(tok) == Some(value)
}

pub fn parse_type(ctx: &mut Parser) -> Value {
    parse_union(ctx)
}

pub fn parse_type_or_pack(ctx: &mut Parser) -> Value {
    if ctx.check_punct("...") {
        let start = ctx.advance_token();
        let inner = parse_postfix_optional(ctx);
        return ctx.make(
            "VariadicTypePack",
            props(vec![("inner", inner)]),
            &start,
            None,
        );
    }
    parse_union(ctx)
}

pub fn parse_generic_type_list(ctx: &mut Parser) -> Value {
    let start = ctx.advance_token();
    let mut params = Vec::new();
    if !ctx.check_punct(">")
        && !ctx.check_punct(">>")
        && !ctx.check_punct(">=")
    {
        loop {
            let before = ctx.pos();
            let name_tok = ctx.expect_identifier();

            let mut entry_name: Option<Value> = name_field(name_tok.as_ref());
            if ctx.match_punct("...") {
                let base = match &entry_name {
                    Some(Value::String(s)) => s.clone(),
                    Some(v) => crate::parser::json_stringify(v),
                    None => "undefined".into(),
                };
                entry_name = Some(Value::from(format!("{}...", base)));
            }
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(&mut fields, "name", entry_name);
            if ctx.match_punct("=") {
                let default = parse_type_or_pack(ctx);
                fields.push(("default", default));
            }
            params.push(props(fields));
            if ctx.match_punct(",") {
                if ctx.check_punct(">")
                    || ctx.check_punct(">>")
                    || ctx.check_punct(">=")
                {
                    break;
                }
                continue;
            }
            if ctx.pos() == before {
                ctx.advance();
            }
            break;
        }
    }
    ctx.expect_greater_than();
    ctx.make(
        "GenericTypeListWithDefaults",
        props(vec![("params", Value::Array(params))]),
        &start,
        None,
    )
}

pub fn parse_function_generics(ctx: &mut Parser) -> Vec<Value> {
    ctx.advance();
    let mut generics = Vec::new();
    if !ctx.check_punct(">")
        && !ctx.check_punct(">>")
        && !ctx.check_punct(">=")
    {
        loop {
            let before = ctx.pos();
            let name_tok = ctx.expect_identifier();
            let mut name: Option<Value> = name_field(name_tok.as_ref());
            if ctx.match_punct("...") {
                let base = match &name {
                    Some(Value::String(s)) => s.clone(),
                    Some(v) => crate::parser::json_stringify(v),
                    None => "undefined".into(),
                };
                name = Some(Value::from(format!("{}...", base)));
            }
            if ctx.match_punct("=") {

                parse_type_or_pack(ctx);
            }
            generics.push(name.unwrap_or(Value::Null));
            if ctx.match_punct(",") {
                if ctx.check_punct(">")
                    || ctx.check_punct(">>")
                    || ctx.check_punct(">=")
                {
                    break;
                }
                continue;
            }
            if ctx.pos() == before {
                ctx.advance();
            }
            break;
        }
    }
    ctx.expect_greater_than();
    generics
}

fn parse_union(ctx: &mut Parser) -> Value {
    let start = ctx.current().clone();
    let first = parse_intersection(ctx);
    if !ctx.check_punct("|") {
        return first;
    }
    let mut elements = vec![to_union_element(first)];
    while ctx.match_punct("|") {
        let next = parse_intersection(ctx);
        elements.push(to_union_element(next));
    }
    ctx.make(
        "UnionType",
        props(vec![("types", Value::Array(elements))]),
        &start,
        None,
    )
}

fn to_union_element(node: Value) -> Value {
    if crate::type_of(&node) == "UnionType" {
        if let Some(Value::Array(types)) = crate::get(&node, "types") {
            if types.len() == 1 && crate::truthy(crate::get(&types[0], "optional")) {
                let inner = crate::get(&types[0], "type")
                    .cloned()
                    .unwrap_or(Value::Null);
                return props(vec![
                    ("type", inner),
                    ("optional", Value::Bool(true)),
                ]);
            }
        }
    }
    props(vec![
        ("type", node),
        ("optional", Value::Bool(false)),
    ])
}

fn parse_intersection(ctx: &mut Parser) -> Value {
    let start = ctx.current().clone();
    let first = parse_postfix_optional(ctx);
    if !ctx.check_punct("&") {
        return first;
    }
    let mut types = vec![first];
    while ctx.match_punct("&") {
        types.push(parse_postfix_optional(ctx));
    }
    ctx.make(
        "IntersectionType",
        props(vec![("types", Value::Array(types))]),
        &start,
        None,
    )
}

fn parse_postfix_optional(ctx: &mut Parser) -> Value {
    let start = ctx.current().clone();
    let mut node = parse_type_atom(ctx);
    while ctx.check_punct("?") {
        ctx.advance();
        node = ctx.make(
            "UnionType",
            props(vec![(
                "types",
                Value::Array(vec![props(vec![
                    ("type", node),
                    ("optional", Value::Bool(true)),
                ])]),
            )]),
            &start,
            None,
        );
    }
    node
}

pub fn parse_type_atom(ctx: &mut Parser) -> Value {
    let tok = ctx.current().clone();

    if ctx.check_keyword("nil") {
        ctx.advance();
        return ctx.make("NilType", props(vec![]), &tok, None);
    }
    if ctx.check_keyword("true") || ctx.check_keyword("false") {
        ctx.advance();
        return ctx.make(
            "SingletonType",
            props(vec![(
                "value",
                Value::Bool(tok_value(&tok) == Some("true")),
            )]),
            &tok,
            None,
        );
    }
    if tok_type(&tok) == "String" {
        ctx.advance();
        return ctx.make(
            "SingletonType",
            props(vec![("value", string_value(&tok))]),
            &tok,
            None,
        );
    }
    if ctx.check_punct("{") {
        return parse_table_type(ctx);
    }
    if ctx.check_punct("(") {
        return parse_paren_or_function_type(ctx, None, None);
    }
    if ctx.check_punct("...") {
        ctx.advance();
        let inner = parse_postfix_optional(ctx);
        return ctx.make(
            "VariadicTypePack",
            props(vec![("inner", inner)]),
            &tok,
            None,
        );
    }
    if ctx.check_punct("<") {

        let generics = parse_function_generics(ctx);
        if ctx.check_punct("(") {
            return parse_paren_or_function_type(ctx, Some(generics), Some(tok));
        }
        ctx.error("Expected \"(\" after generic type parameters".into());
        let cur = ctx.current().clone();
        let nil = ctx.make("NilType", props(vec![]), &cur, Some(&cur));
        return ctx.make(
            "FunctionType",
            props(vec![
                ("generics", Value::Array(generics)),
                ("params", Value::Array(vec![])),
                ("returnType", nil),
            ]),
            &tok,
            None,
        );
    }
    if tok_type(&tok) == "Identifier" {
        if tok_value(&tok) == Some("typeof") && is_punct(ctx.peek(1), "(") {
            return parse_typeof(ctx);
        }
        return parse_identifier_type(ctx);
    }
    if ctx.check_keyword("export") {
        return parse_identifier_type(ctx);
    }

    ctx.error_at("Expected type".into(), &tok);
    if tok_type(&tok) != "EOF"
        && !(tok_type(&tok) == "Punctuator"
            && tok_value(&tok)
                .map(|v| TYPE_TERMINATORS.contains(&v))
                .unwrap_or(false))
        && tok_type(&tok) != "Keyword"
    {
        ctx.advance();
    }
    ctx.make("NilType", props(vec![]), &tok, Some(&tok))
}

fn parse_typeof(ctx: &mut Parser) -> Value {
    let start = ctx.advance_token();
    ctx.expect_punct("(");
    let expression = ctx.parse_expression();
    ctx.expect_punct(")");
    ctx.make(
        "TypeofType",
        props(vec![("expression", expression)]),
        &start,
        None,
    )
}

fn parse_identifier_type(ctx: &mut Parser) -> Value {
    let start = ctx.advance_token();

    let mut name: Option<Value> = tok_value_field(&start);
    let mut module: Option<Value> = None;
    if ctx.match_punct(".") {
        module = name.clone();
        let member_tok = ctx.current().clone();
        if is_name_token(&member_tok) {
            ctx.advance();
            name = tok_value_field(&member_tok);
        } else {
            ctx.error("Expected Identifier after \".\"".into());
            name = Some(Value::from(""));
        }
    }

    if ctx.check_punct("<") {
        ctx.advance();
        let mut type_params = Vec::new();
        if !ctx.check_punct(">")
            && !ctx.check_punct(">>")
            && !ctx.check_punct(">=")
        {
            loop {
                let before = ctx.pos();
                type_params.push(parse_type_or_pack(ctx));
                if ctx.match_punct(",") {
                    continue;
                }
                if ctx.pos() == before {
                    ctx.advance();
                }
                break;
            }
        }
        ctx.expect_greater_than();
        let mut fields: Vec<(&str, Value)> = Vec::new();
        push_field(&mut fields, "name", name);
        push_field(&mut fields, "module", module);
        fields.push(("typeParams", Value::Array(type_params)));
        return ctx.make("IdentifierType", props(fields), &start, None);
    }

    if ctx.check_punct("...") {
        ctx.advance();
        let mut fields: Vec<(&str, Value)> = Vec::new();
        push_field(&mut fields, "name", name);
        push_field(&mut fields, "module", module);
        return ctx.make("GenericTypePack", props(fields), &start, None);
    }

    let mut fields: Vec<(&str, Value)> = Vec::new();
    push_field(&mut fields, "name", name);
    push_field(&mut fields, "module", module);
    ctx.make("IdentifierType", props(fields), &start, None)
}

struct RawEntry {
    kind: &'static str,
    node: Value,
    bound: Value,
}

fn parse_paren_or_function_type(
    ctx: &mut Parser,
    generics: Option<Vec<Value>>,
    start_tok: Option<Token>,
) -> Value {
    let node_start = start_tok.unwrap_or_else(|| ctx.current().clone());
    ctx.expect_punct("(");
    let mut params: Vec<Value> = Vec::new();
    let mut raw: Vec<RawEntry> = Vec::new();

    fn is_name_start(tok: &Token) -> bool {
        tok_type(tok) == "Identifier"
            || (tok_type(tok) == "Keyword" && tok_value(tok) == Some("export"))
    }

    if !ctx.check_punct(")") {
        loop {
            let before = ctx.pos();
            let entry_start = ctx.current().clone();
            let entry = if ctx.match_punct("...") {
                let inner = parse_postfix_optional(ctx);
                let bound = ctx.make(
                    "VariadicTypePack",
                    props(vec![("inner", inner)]),
                    &entry_start,
                    None,
                );
                RawEntry {
                    kind: "variadic",
                    node: bound.clone(),
                    bound,
                }
            } else if is_name_start(ctx.current()) && is_punct(ctx.peek(1), ":") {
                let name_tok = ctx.advance_token();
                ctx.advance();
                let annotation = parse_type(ctx);
                let mut fields: Vec<(&str, Value)> = Vec::new();
                push_field(
                    &mut fields,
                    "name",
                    tok_value_field(&name_tok),
                );
                fields.push(("type", annotation.clone()));
                RawEntry {
                    kind: "named",
                    node: annotation,
                    bound: props(fields),
                }
            } else if is_name_start(ctx.current()) && is_punct(ctx.peek(1), "...") {
                let name_tok = ctx.advance_token();
                ctx.advance();
                let mut fields: Vec<(&str, Value)> = Vec::new();
                push_field(
                    &mut fields,
                    "name",
                    tok_value_field(&name_tok),
                );
                let bound =
                    ctx.make("GenericTypePack", props(fields), &entry_start, None);
                RawEntry {
                    kind: "variadic",
                    node: bound.clone(),
                    bound,
                }
            } else {
                let node = parse_type(ctx);
                let bound = props(vec![("type", node.clone())]);
                RawEntry {
                    kind: "plain",
                    node,
                    bound,
                }
            };
            params.push(entry.bound.clone());
            raw.push(entry);
            if ctx.match_punct(",") {
                if ctx.check_punct(")") {
                    break;
                }
                continue;
            }
            if ctx.pos() == before {
                ctx.advance();
            }
            break;
        }
    }
    ctx.expect_punct(")");

    if ctx.match_punct("->") {
        let return_type = parse_type_or_pack(ctx);
        let mut fields: Vec<(&str, Value)> = Vec::new();
        if let Some(generics) = generics {
            fields.push(("generics", Value::Array(generics)));
        }
        fields.push(("params", Value::Array(params)));
        fields.push(("returnType", return_type));
        return ctx.make("FunctionType", props(fields), &node_start, None);
    }

    if generics.is_some() {
        ctx.error("Expected \"->\" in generic function type".into());
    }
    if raw.len() == 1 && raw[0].kind == "plain" {
        let inner = raw.into_iter().next().unwrap().node;
        return ctx.make(
            "ParenType",
            props(vec![("inner", inner)]),
            &node_start,
            None,
        );
    }
    let types: Vec<Value> = raw
        .into_iter()
        .map(|entry| {
            if entry.kind == "plain" {
                entry.node
            } else {

                entry.bound
            }
        })
        .collect();
    ctx.make(
        "TypePack",
        props(vec![("types", Value::Array(types))]),
        &node_start,
        None,
    )
}

fn parse_table_type(ctx: &mut Parser) -> Value {
    let start = ctx.advance_token();
    let mut table_props: Vec<Value> = Vec::new();
    let mut array_type: Option<Value> = None;

    while !ctx.check_punct("}") && tok_type(ctx.current()) != "EOF" {
        let before = ctx.pos();

        let mut read_only = false;
        let mut write_only = false;
        let mut has_modifier = false;
        while (ctx.check_identifier(Some("read"))
            || ctx.check_identifier(Some("write")))
            && is_prop_start_after_modifier(ctx.peek(1))
        {
            if tok_value(ctx.current()) == Some("read") {
                read_only = true;
            } else {
                write_only = true;
            }
            has_modifier = true;
            ctx.advance();
        }

        let modifier_fields: Vec<(&str, Value)> = if has_modifier {
            vec![
                ("readOnly", Value::Bool(read_only)),
                ("writeOnly", Value::Bool(write_only)),
            ]
        } else {
            Vec::new()
        };

        let field_start = ctx.current().clone();
        if ctx.check_punct("[") {
            ctx.advance();
            let index_type = parse_type(ctx);
            ctx.expect_punct("]");
            ctx.expect_punct(":");
            let value_type = parse_type(ctx);
            let mut fields: Vec<(&str, Value)> = vec![
                ("indexType", index_type),
                ("valueType", value_type),
            ];
            fields.extend(modifier_fields);
            table_props.push(ctx.make(
                "TableIndexerType",
                props(fields),
                &field_start,
                None,
            ));
        } else if is_name_token(ctx.current())
            && (is_punct(ctx.peek(1), ":")
                || (is_punct(ctx.peek(1), "?") && is_punct(ctx.peek(2), ":")))
        {
            let name_tok = ctx.advance_token();
            let mut optional_prop = false;
            if ctx.match_punct("?") {
                optional_prop = true;
            }
            ctx.expect_punct(":");
            let mut prop_type = parse_type(ctx);
            if optional_prop && crate::type_of(&prop_type) != "UnionType" {
                prop_type = ctx.make(
                    "UnionType",
                    props(vec![(
                        "types",
                        Value::Array(vec![props(vec![
                            ("type", prop_type),
                            ("optional", Value::Bool(true)),
                        ])]),
                    )]),
                    &field_start,
                    None,
                );
            }
            let mut fields: Vec<(&str, Value)> = Vec::new();
            push_field(
                &mut fields,
                "name",
                tok_value_field(&name_tok),
            );
            fields.push(("propType", prop_type));
            fields.extend(modifier_fields);
            table_props.push(ctx.make(
                "TablePropType",
                props(fields),
                &field_start,
                None,
            ));
        } else if tok_type(ctx.current()) == "String" && is_punct(ctx.peek(1), ":") {
            let name_tok = ctx.advance_token();
            ctx.advance();
            let prop_type = parse_type(ctx);
            let mut fields: Vec<(&str, Value)> =
                vec![("name", string_value(&name_tok))];
            fields.push(("propType", prop_type));
            fields.extend(modifier_fields);
            table_props.push(ctx.make(
                "TablePropType",
                props(fields),
                &field_start,
                None,
            ));
        } else {

            if read_only || write_only {
                ctx.error_at(
                    "read/write modifier requires a property or indexer".into(),
                    &field_start,
                );
            }
            let element = parse_type(ctx);
            if array_type.is_none() && table_props.is_empty() {
                array_type = Some(element);
            } else {
                ctx.error_at("Unexpected type in table type".into(), &field_start);
                if array_type.is_none() {
                    array_type = Some(element);
                }
            }
        }

        if ctx.match_punct(",") || ctx.match_punct(";") {
            continue;
        }
        if ctx.check_punct("}") {
            break;
        }
        if ctx.pos() == before {
            let tok = ctx.current().clone();
            ctx.error(format!(
                "Unexpected {} in table type",
                describe_token(&tok)
            ));
            ctx.advance();
        } else if tok_type(ctx.current()) != "EOF" {
            ctx.error("Expected \",\" or \";\" in table type".into());

        }
    }
    ctx.expect_punct("}");

    let mut fields: Vec<(&str, Value)> = Vec::new();
    if let Some(array_type) = array_type {
        fields.push(("arrayType", array_type));
        if !table_props.is_empty() {
            fields.push(("props", Value::Array(table_props)));
        }
    } else {
        fields.push(("props", Value::Array(table_props)));
    }
    ctx.make("TableType", props(fields), &start, None)
}

fn is_prop_start_after_modifier(tok: &Token) -> bool {
    tok_type(tok) == "Identifier"
        || tok_type(tok) == "Keyword"
        || tok_type(tok) == "String"
        || is_punct(tok, "[")
}
