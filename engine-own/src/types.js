const TYPE_TERMINATORS = new Set([
  ",", ")", "}", "]", ">", ">>", ">=", "|", "&", ":", ";", "=", "->", "...",
]);

function isNameToken(ctx, tok) {
  return tok && (tok.type === "Identifier" || tok.type === "Keyword");
}

export function parseType(ctx) {
  return parseUnion(ctx);
}

export function parseTypeOrPack(ctx) {
  if (ctx.checkPunct("...")) {
    const start = ctx.advance();
    const inner = parsePostfixOptional(ctx);
    return ctx.make("VariadicTypePack", { inner }, start);
  }
  return parseUnion(ctx);
}

export function parseGenericTypeList(ctx) {
  const start = ctx.advance();
  const params = [];
  if (!ctx.checkPunct(">") && !ctx.checkPunct(">>") && !ctx.checkPunct(">=")) {
    for (;;) {
      const before = ctx.pos;
      const nameTok = ctx.expectIdentifier();
      const entry = { name: nameTok ? nameTok.value : "" };
      if (ctx.matchPunct("...")) entry.name += "...";
      if (ctx.matchPunct("=")) {
        entry.default = parseTypeOrPack(ctx);
      }
      params.push(entry);
      if (ctx.matchPunct(",")) {
        if (ctx.checkPunct(">") || ctx.checkPunct(">>") || ctx.checkPunct(">=")) break;
        continue;
      }
      if (ctx.pos === before) ctx.advance();
      break;
    }
  }
  ctx.expectGreaterThan();
  return ctx.make("GenericTypeListWithDefaults", { params }, start);
}

export function parseFunctionGenerics(ctx) {
  ctx.advance();
  const generics = [];
  if (!ctx.checkPunct(">") && !ctx.checkPunct(">>") && !ctx.checkPunct(">=")) {
    for (;;) {
      const before = ctx.pos;
      const nameTok = ctx.expectIdentifier();
      let name = nameTok ? nameTok.value : "";
      if (ctx.matchPunct("...")) name += "...";
      if (ctx.matchPunct("=")) {

        parseTypeOrPack(ctx);
      }
      generics.push(name);
      if (ctx.matchPunct(",")) {
        if (ctx.checkPunct(">") || ctx.checkPunct(">>") || ctx.checkPunct(">=")) break;
        continue;
      }
      if (ctx.pos === before) ctx.advance();
      break;
    }
  }
  ctx.expectGreaterThan();
  return generics;
}

function parseUnion(ctx) {
  const start = ctx.current();
  const first = parseIntersection(ctx);
  if (!ctx.checkPunct("|")) return first;
  const elements = [toUnionElement(first)];
  while (ctx.matchPunct("|")) {
    elements.push(toUnionElement(parseIntersection(ctx)));
  }
  return ctx.make("UnionType", { types: elements }, start);
}

function toUnionElement(node) {
  if (
    node.type === "UnionType" &&
    node.types.length === 1 &&
    node.types[0].optional
  ) {
    return { type: node.types[0].type, optional: true };
  }
  return { type: node, optional: false };
}

function parseIntersection(ctx) {
  const start = ctx.current();
  const first = parsePostfixOptional(ctx);
  if (!ctx.checkPunct("&")) return first;
  const types = [first];
  while (ctx.matchPunct("&")) {
    types.push(parsePostfixOptional(ctx));
  }
  return ctx.make("IntersectionType", { types }, start);
}

function parsePostfixOptional(ctx) {
  const start = ctx.current();
  let node = parseTypeAtom(ctx);
  while (ctx.checkPunct("?")) {
    ctx.advance();
    node = ctx.make(
      "UnionType",
      { types: [{ type: node, optional: true }] },
      start,
    );
  }
  return node;
}

export function parseTypeAtom(ctx) {
  const tok = ctx.current();

  if (ctx.checkKeyword("nil")) {
    ctx.advance();
    return ctx.make("NilType", {}, tok);
  }
  if (ctx.checkKeyword("true") || ctx.checkKeyword("false")) {
    ctx.advance();
    return ctx.make("SingletonType", { value: tok.value === "true" }, tok);
  }
  if (tok.type === "String") {
    ctx.advance();
    return ctx.make("SingletonType", { value: stringValue(tok) }, tok);
  }
  if (ctx.checkPunct("{")) return parseTableType(ctx);
  if (ctx.checkPunct("(")) return parseParenOrFunctionType(ctx, null);
  if (ctx.checkPunct("...")) {
    ctx.advance();
    const inner = parsePostfixOptional(ctx);
    return ctx.make("VariadicTypePack", { inner }, tok);
  }
  if (ctx.checkPunct("<")) {

    const generics = parseFunctionGenerics(ctx);
    if (ctx.checkPunct("(")) return parseParenOrFunctionType(ctx, generics, tok);
    ctx.error('Expected "(" after generic type parameters');
    return ctx.make(
      "FunctionType",
      {
        generics,
        params: [],
        returnType: ctx.make("NilType", {}, ctx.current(), ctx.current()),
      },
      tok,
    );
  }
  if (tok.type === "Identifier") {
    if (tok.value === "typeof" && ctx.peek(1) && isPunct(ctx.peek(1), "(")) {
      return parseTypeof(ctx);
    }
    return parseIdentifierType(ctx);
  }
  if (ctx.checkKeyword("export")) {
    return parseIdentifierType(ctx);
  }

  ctx.error("Expected type", tok);
  if (
    tok.type !== "EOF" &&
    !(tok.type === "Punctuator" && TYPE_TERMINATORS.has(tok.value)) &&
    tok.type !== "Keyword"
  ) {
    ctx.advance();
  }
  return ctx.make("NilType", {}, tok, tok);
}

function parseTypeof(ctx) {
  const start = ctx.advance();
  ctx.expectPunct("(");
  const expression = ctx.parseExpression();
  ctx.expectPunct(")");
  return ctx.make("TypeofType", { expression }, start);
}

function parseIdentifierType(ctx) {
  const start = ctx.advance();
  let name = start.value;
  let module;
  if (ctx.matchPunct(".")) {
    module = name;
    const memberTok = ctx.current();
    if (isNameToken(ctx, memberTok)) {
      ctx.advance();
      name = memberTok.value;
    } else {
      ctx.error("Expected Identifier after \".\"");
      name = "";
    }
  }

  if (ctx.checkPunct("<")) {
    ctx.advance();
    const typeParams = [];
    if (!ctx.checkPunct(">") && !ctx.checkPunct(">>") && !ctx.checkPunct(">=")) {
      for (;;) {
        const before = ctx.pos;
        typeParams.push(parseTypeOrPack(ctx));
        if (ctx.matchPunct(",")) continue;
        if (ctx.pos === before) ctx.advance();
        break;
      }
    }
    ctx.expectGreaterThan();
    const ordered = { name };
    if (module !== undefined) ordered.module = module;
    ordered.typeParams = typeParams;
    return ctx.make("IdentifierType", ordered, start);
  }

  if (ctx.checkPunct("...")) {
    ctx.advance();
    const props = { name };
    if (module !== undefined) props.module = module;
    return ctx.make("GenericTypePack", props, start);
  }

  const props = { name };
  if (module !== undefined) props.module = module;
  return ctx.make("IdentifierType", props, start);
}

function parseParenOrFunctionType(ctx, generics, startTok) {
  const nodeStart = startTok || ctx.current();
  ctx.expectPunct("(");
  const params = [];
  const raw = [];

  const isNameStart = (tok) =>
    tok &&
    (tok.type === "Identifier" ||
      (tok.type === "Keyword" && tok.value === "export"));

  if (!ctx.checkPunct(")")) {
    for (;;) {
      const before = ctx.pos;
      const entryStart = ctx.current();
      let bound;
      if (ctx.matchPunct("...")) {
        const inner = parsePostfixOptional(ctx);
        bound = ctx.make("VariadicTypePack", { inner }, entryStart);
        raw.push({ kind: "variadic", node: bound, bound });
      } else if (isNameStart(ctx.current()) && isPunct(ctx.peek(1), ":")) {
        const nameTok = ctx.advance();
        ctx.advance();
        const annotation = parseType(ctx);
        bound = { name: nameTok.value, type: annotation };
        raw.push({ kind: "named", node: annotation, bound });
      } else if (isNameStart(ctx.current()) && isPunct(ctx.peek(1), "...")) {
        const nameTok = ctx.advance();
        ctx.advance();
        bound = ctx.make(
          "GenericTypePack",
          { name: nameTok.value },
          entryStart,
        );
        raw.push({ kind: "variadic", node: bound, bound });
      } else {
        const node = parseType(ctx);
        bound = { type: node };
        raw.push({ kind: "plain", node, bound });
      }
      params.push(bound);
      if (ctx.matchPunct(",")) {
        if (ctx.checkPunct(")")) break;
        continue;
      }
      if (ctx.pos === before) ctx.advance();
      break;
    }
  }
  ctx.expectPunct(")");

  if (ctx.matchPunct("->")) {
    const returnType = parseTypeOrPack(ctx);
    const props = {};
    if (generics) props.generics = generics;
    props.params = params;
    props.returnType = returnType;
    return ctx.make("FunctionType", props, nodeStart);
  }

  if (generics) {
    ctx.error('Expected "->" in generic function type');
  }
  if (raw.length === 1 && raw[0].kind === "plain") {
    return ctx.make("ParenType", { inner: raw[0].node }, nodeStart);
  }
  const types = raw.map((entry) => {
    if (entry.kind === "plain") return entry.node;

    return entry.bound;
  });
  return ctx.make("TypePack", { types }, nodeStart);
}

function parseTableType(ctx) {
  const start = ctx.advance();
  const props = [];
  let arrayType;

  while (!ctx.checkPunct("}") && ctx.current().type !== "EOF") {
    const before = ctx.pos;

    let readOnly = false;
    let writeOnly = false;
    let hasModifier = false;
    while (
      (ctx.checkIdentifier("read") || ctx.checkIdentifier("write")) &&
      isPropStartAfterModifier(ctx.peek(1))
    ) {
      if (ctx.current().value === "read") readOnly = true;
      else writeOnly = true;
      hasModifier = true;
      ctx.advance();
    }

    const modifierProps = hasModifier ? { readOnly, writeOnly } : {};

    const fieldStart = ctx.current();
    if (ctx.checkPunct("[")) {
      ctx.advance();
      const indexType = parseType(ctx);
      ctx.expectPunct("]");
      ctx.expectPunct(":");
      const valueType = parseType(ctx);
      const prop = { indexType, valueType, ...modifierProps };
      props.push(ctx.make("TableIndexerType", prop, fieldStart));
    } else if (
      isNameToken(ctx, ctx.current()) &&
      (isPunct(ctx.peek(1), ":") ||
        (isPunct(ctx.peek(1), "?") && isPunct(ctx.peek(2), ":")))
    ) {
      const nameTok = ctx.advance();
      let optionalProp = false;
      if (ctx.matchPunct("?")) optionalProp = true;
      ctx.expectPunct(":");
      let propType = parseType(ctx);
      if (optionalProp && propType.type !== "UnionType") {
        propType = ctx.make(
          "UnionType",
          { types: [{ type: propType, optional: true }] },
          fieldStart,
        );
      }
      const prop = { name: nameTok.value, propType, ...modifierProps };
      props.push(ctx.make("TablePropType", prop, fieldStart));
    } else if (
      ctx.current().type === "String" &&
      isPunct(ctx.peek(1), ":")
    ) {
      const nameTok = ctx.advance();
      ctx.advance();
      const propType = parseType(ctx);
      const prop = { name: stringValue(nameTok), propType, ...modifierProps };
      props.push(ctx.make("TablePropType", prop, fieldStart));
    } else {

      if (readOnly || writeOnly) {
        ctx.error("read/write modifier requires a property or indexer", fieldStart);
      }
      const element = parseType(ctx);
      if (arrayType === undefined && props.length === 0) {
        arrayType = element;
      } else {
        ctx.error("Unexpected type in table type", fieldStart);
        if (arrayType === undefined) arrayType = element;
      }
    }

    if (ctx.matchPunct(",") || ctx.matchPunct(";")) continue;
    if (ctx.checkPunct("}")) break;
    if (ctx.pos === before) {
      ctx.error(`Unexpected ${describe(ctx.current())} in table type`);
      ctx.advance();
    } else if (ctx.current().type !== "EOF") {
      ctx.error('Expected "," or ";" in table type');

    }
  }
  ctx.expectPunct("}");

  const nodeProps = {};
  if (arrayType !== undefined) nodeProps.arrayType = arrayType;
  if (props.length > 0 || arrayType === undefined) nodeProps.props = props;
  return ctx.make("TableType", nodeProps, start);
}

function isPropStartAfterModifier(tok) {
  if (!tok) return false;
  return (
    tok.type === "Identifier" ||
    tok.type === "Keyword" ||
    tok.type === "String" ||
    isPunct(tok, "[")
  );
}

function isPunct(tok, value) {
  return !!tok && tok.type === "Punctuator" && tok.value === value;
}

function stringValue(tok) {
  if (tok.value !== undefined) return tok.value;
  if (typeof tok.raw === "string" && tok.raw.length >= 2) {
    return tok.raw.slice(1, -1);
  }
  return "";
}

function describe(tok) {
  if (!tok || tok.type === "EOF") return "end of input";
  return `${tok.type} ${JSON.stringify(tok.value ?? tok.raw ?? "")}`;
}
