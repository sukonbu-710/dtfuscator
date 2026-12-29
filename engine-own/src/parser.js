import {
  parseType,
  parseTypeOrPack,
  parseGenericTypeList,
  parseFunctionGenerics,
} from "./types.js";

const BLOCK_TERMINATORS = new Set(["end", "else", "elseif", "until"]);

const COMPOUND_OPERATORS = new Set([
  "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=",
]);

const BINARY_PRECEDENCE = new Map([
  ["or", 1],
  ["and", 2],
  ["<", 3], [">", 3], ["<=", 3], [">=", 3], ["~=", 3], ["==", 3],
  ["|", 4],
  ["~", 5],
  ["&", 6],
  ["<<", 7], [">>", 7],
  ["..", 8],
  ["+", 9], ["-", 9],
  ["*", 10], ["/", 10], ["//", 10], ["%", 10],
  ["^", 12],
]);
const RIGHT_ASSOCIATIVE = new Set(["..", "^"]);
const UNARY_PRECEDENCE = 11;

const CONTINUE_VARIABLE_FOLLOWERS = new Set([
  "=", ",", ".", "[", ":", "(", "{", "::",
  "+=", "-=", "*=", "/=", "//=", "%=", "^=", "..=",
  "+", "-", "*", "/", "//", "%", "^", "..",
  "==", "~=", "<", ">", "<=", ">=", "|", "&", "~",
]);

export class Parser {
  constructor(tokens) {

    this.tokens = (Array.isArray(tokens) ? tokens : []).map((tok) => {
      const needsValue =
        tok.value === undefined &&
        typeof tok.raw === "string" &&
        (tok.type === "Keyword" ||
          tok.type === "Punctuator" ||
          tok.type === "Identifier");
      if (!needsValue && tok.loc) return tok;
      return {
        ...tok,
        ...(needsValue ? { value: tok.raw } : {}),
        loc: tok.loc || {
          start: { line: 1, column: 0, offset: 0 },
          end: { line: 1, column: 0, offset: 0 },
        },
      };
    });
    const last = this.tokens[this.tokens.length - 1];
    if (!last || last.type !== "EOF") {
      const loc = last
        ? { start: last.loc.end, end: last.loc.end }
        : {
            start: { line: 1, column: 0, offset: 0 },
            end: { line: 1, column: 0, offset: 0 },
          };
      this.tokens.push({ type: "EOF", loc });
    }
    this.pos = 0;
    this.errors = [];
    this.droppedVarAttributes = [];
  }

  getErrors() {
    return this.errors;
  }

  getDroppedVarAttributes() {
    return this.droppedVarAttributes;
  }

  current() {
    return this.tokens[Math.min(this.pos, this.tokens.length - 1)];
  }

  peek(offset = 1) {
    const i = this.pos + offset;
    return i < this.tokens.length ? this.tokens[i] : this.tokens[this.tokens.length - 1];
  }

  prev() {
    return this.tokens[Math.max(0, this.pos - 1)];
  }

  advance() {
    const tok = this.current();
    if (tok.type !== "EOF") this.pos += 1;
    return tok;
  }

  atEof() {
    return this.current().type === "EOF";
  }

  checkPunct(value) {
    const t = this.current();
    return t.type === "Punctuator" && t.value === value;
  }

  checkKeyword(value) {
    const t = this.current();
    return t.type === "Keyword" && t.value === value;
  }

  checkIdentifier(name) {
    const t = this.current();
    return t.type === "Identifier" && (name === undefined || t.value === name);
  }

  matchPunct(value) {
    if (!this.checkPunct(value)) return null;
    return this.advance();
  }

  matchKeyword(value) {
    if (!this.checkKeyword(value)) return null;
    return this.advance();
  }

  matchIdentifier(name) {
    if (!this.checkIdentifier(name)) return null;
    return this.advance();
  }

  expectPunct(value) {
    const tok = this.matchPunct(value);
    if (tok) return tok;
    this.error(`Expected "${value}"`);
    return null;
  }

  expectKeyword(value) {
    const tok = this.matchKeyword(value);
    if (tok) return tok;
    this.error(`Expected "${value}"`);
    return null;
  }

  expectIdentifier() {
    if (this.checkIdentifier() || this.checkKeyword("export")) {
      return this.advance();
    }
    this.error("Expected Identifier");
    return null;
  }

  expectName() {
    const t = this.current();
    if (t.type === "Identifier" || t.type === "Keyword") return this.advance();
    this.error("Expected Identifier");
    return null;
  }

  expectGreaterThan() {
    if (this.checkPunct(">")) return this.advance();
    const t = this.current();
    if (t.type === "Punctuator" && (t.value === ">>" || t.value === ">=")) {
      const rest = t.value.slice(1);
      const mid = {
        line: t.loc.start.line,
        column: t.loc.start.column + 1,
        offset: t.loc.start.offset + 1,
      };
      this.tokens[this.pos] = {
        type: "Punctuator",
        value: rest,
        loc: { start: mid, end: t.loc.end },
      };
      return {
        type: "Punctuator",
        value: ">",
        loc: { start: t.loc.start, end: mid },
      };
    }
    this.error('Expected ">"');
    return null;
  }

  error(message, token) {
    const tok = token || this.current();
    this.errors.push({ message, loc: cloneLoc(tok.loc) });
  }

  make(type, props, startToken, endToken) {
    const end = endToken || this.prev();
    return {
      type,
      ...props,
      loc: {
        start: { ...startToken.loc.start },
        end: { ...end.loc.end },
      },
    };
  }

  parse() {
    const start = this.current();
    const body = this.parseBlock();

    while (!this.atEof()) {
      const tok = this.current();
      this.error(`Unexpected ${describeToken(tok)}`, tok);
      this.advance();
      body.push(...this.parseBlock());
    }
    return this.make("Chunk", { body }, start, this.prev());
  }

  parseBlock() {
    const body = [];
    while (!this.atEof() && !this.isBlockTerminator()) {
      if (this.matchPunct(";")) continue;
      const before = this.pos;
      const stmt = this.parseStatement();
      if (stmt) body.push(stmt);
      if (this.pos === before) {

        this.error(`Unexpected ${describeToken(this.current())}`);
        this.advance();
      }
      if (stmt && stmt.type === "ReturnStatement") {
        this.matchPunct(";");
        if (!this.atEof() && !this.isBlockTerminator()) {
          this.error("Return statement must be the last statement in a block");

        }
      }
    }
    return body;
  }

  isBlockTerminator() {
    const t = this.current();
    return t.type === "Keyword" && BLOCK_TERMINATORS.has(t.value);
  }

  parseStatement() {
    const tok = this.current();

    if (this.checkPunct("@")) return this.parseAttributedStatement();
    if (this.checkPunct("::")) return this.parseLabelError();

    if (tok.type === "Keyword") {
      switch (tok.value) {
        case "do": return this.parseDo();
        case "while": return this.parseWhile();
        case "repeat": return this.parseRepeat();
        case "if": return this.parseIfStatement();
        case "for": return this.parseFor();
        case "function": return this.parseFunctionStatement(null);
        case "local": return this.parseLocal(null);
        case "return": return this.parseReturn();
        case "break": {
          const start = this.advance();
          return this.make("BreakStatement", {}, start);
        }
        case "export":
          if (this.isExportTypeStatementStart()) return this.parseExport();
          return this.parseExpressionStatement();
        default:
          this.error(`Unexpected Keyword ${JSON.stringify(tok.value)}`, tok);
          this.advance();
          return null;
      }
    }

    if (tok.type === "Identifier") {
      if (tok.value === "type" && this.isTypeStatementStart()) {
        return this.parseTypeStatement(false);
      }
      if (tok.value === "continue" && !this.isContinueVariableUse()) {
        const start = this.advance();
        return this.make("ContinueStatement", {}, start);
      }
      if (
        tok.value === "goto" &&
        this.peek(1).type === "Identifier"
      ) {
        this.error("goto is not supported", tok);
        this.advance();
        this.advance();
        return null;
      }
      return this.parseExpressionStatement();
    }

    if (this.canStartPrefixExpression()) {
      return this.parseExpressionStatement();
    }

    this.error(`Unexpected ${describeToken(tok)}`, tok);
    this.advance();
    return null;
  }

  parseLabelError() {
    const start = this.advance();
    this.error("Labels are not supported", start);
    if (this.checkIdentifier()) this.advance();
    this.matchPunct("::");
    return null;
  }

  isTypeStatementStart() {
    const next = this.peek(1);
    if (next.type === "Keyword" && next.value === "function") return true;
    if (next.type !== "Identifier") return false;
    const after = this.peek(2);
    return (
      after.type === "Punctuator" && (after.value === "=" || after.value === "<")
    );
  }

  isExportTypeStatementStart() {
    const typeTok = this.peek(1);
    if (!(typeTok.type === "Identifier" && typeTok.value === "type")) {
      return false;
    }
    const after = this.peek(2);
    if (after.type === "Keyword" && after.value === "function") return true;
    const isName =
      after.type === "Identifier" ||
      (after.type === "Keyword" && after.value === "export");
    if (!isName) return false;
    const tail = this.peek(3);
    return (
      tail.type === "Punctuator" && (tail.value === "=" || tail.value === "<")
    );
  }

  isContinueVariableUse() {
    const next = this.peek(1);
    if (next.type === "String" || next.type === "InterpPart") return true;
    if (next.type === "Keyword" && (next.value === "and" || next.value === "or")) {
      return true;
    }
    return next.type === "Punctuator" && CONTINUE_VARIABLE_FOLLOWERS.has(next.value);
  }

  parseAttributedStatement() {
    const attributes = this.parseAttributes();
    if (
      this.checkKeyword("function") &&
      this.peek(1).type === "Identifier"
    ) {
      return this.parseFunctionStatement(attributes);
    }
    if (
      this.checkKeyword("local") &&
      this.peek(1).type === "Keyword" &&
      this.peek(1).value === "function"
    ) {
      return this.parseLocal(attributes);
    }
    this.error(
      "Attributes must precede 'function' or 'local function'",
      this.current(),
    );

    if (this.atEof() || this.isBlockTerminator()) return null;
    return this.parseStatement();
  }

  parseAttributes() {
    const attributes = [];
    while (this.checkPunct("@")) {
      this.advance();
      const nameTok = this.expectIdentifier();
      const props = { name: nameTok ? nameTok.value : "" };
      if (this.matchPunct("(")) {
        const args = [];
        if (!this.checkPunct(")")) {
          for (;;) {
            const arg = this.parseAttributeArgument();
            if (arg !== undefined) args.push(arg);
            if (!this.matchPunct(",")) break;
          }
        }
        this.expectPunct(")");
        props.args = args;
      }
      attributes.push(props);
    }
    return attributes;
  }

  parseAttributeArgument() {
    const tok = this.current();
    if (tok.type === "String") {
      this.advance();
      return stringValue(tok);
    }
    if (tok.type === "Number") {
      this.advance();
      return numberValue(tok);
    }
    if (this.checkPunct("-") && this.peek(1).type === "Number") {
      this.advance();
      return -numberValue(this.advance());
    }
    if (this.checkKeyword("true") || this.checkKeyword("false")) {
      this.advance();
      return tok.value === "true";
    }
    this.error("Expected attribute argument", tok);
    if (!this.checkPunct(")") && !this.checkPunct(",") && !this.atEof()) {
      this.advance();
    }
    return undefined;
  }

  parseDo() {
    const start = this.advance();
    const body = this.parseBlock();
    this.expectKeyword("end");
    return this.make("DoStatement", { body }, start);
  }

  parseWhile() {
    const start = this.advance();
    const condition = this.parseExpression();
    this.expectKeyword("do");
    const body = this.parseBlock();
    this.expectKeyword("end");
    return this.make("WhileStatement", { condition, body }, start);
  }

  parseRepeat() {
    const start = this.advance();
    const body = this.parseBlock();
    this.expectKeyword("until");
    const condition = this.parseExpression();
    return this.make("RepeatStatement", { body, condition }, start);
  }

  parseIfStatement() {
    const start = this.advance();
    const condition = this.parseExpression();
    this.expectKeyword("then");
    const thenBody = this.parseBlock();
    const elseifClauses = [];
    while (this.checkKeyword("elseif")) {
      this.advance();
      const clauseCondition = this.parseExpression();
      this.expectKeyword("then");
      const clauseBody = this.parseBlock();
      elseifClauses.push({ condition: clauseCondition, body: clauseBody });
    }
    const props = { condition, thenBody, elseifClauses };
    if (this.matchKeyword("else")) {
      props.elseBody = this.parseBlock();
    }
    this.expectKeyword("end");
    return this.make("IfStatement", props, start);
  }

  parseFor() {
    const start = this.advance();
    const firstTok = this.expectIdentifier();
    const firstVar = this.identifierNode(firstTok);
    const firstAnnotation = this.parseOptionalTypeAnnotation();
    if (firstAnnotation) firstVar.typeAnnotation = firstAnnotation;

    if (this.matchPunct("=")) {
      const startValue = this.parseExpression();
      this.expectPunct(",");
      const endValue = this.parseExpression();
      const props = { var: firstVar, start: startValue, end: endValue };
      if (this.matchPunct(",")) props.step = this.parseExpression();
      this.expectKeyword("do");
      props.body = this.parseBlock();
      this.expectKeyword("end");
      return this.make("ForNumericStatement", props, start);
    }

    if (firstAnnotation) {
      delete firstVar.typeAnnotation;
      this.error("Type annotations on for-in variables are not supported", firstTok);
    }
    const vars = [firstVar];
    while (this.matchPunct(",")) {
      const varTok = this.expectIdentifier();
      const varNode = this.identifierNode(varTok);
      const annotation = this.parseOptionalTypeAnnotation();
      if (annotation) {
        this.error("Type annotations on for-in variables are not supported", varTok);
      }
      vars.push(varNode);
    }
    this.expectKeyword("in");
    const iter = this.parseExpressionList();
    this.expectKeyword("do");
    const body = this.parseBlock();
    this.expectKeyword("end");
    return this.make("ForInStatement", { vars, iter, body }, start);
  }

  parseReturn() {
    const start = this.advance();
    if (
      this.atEof() ||
      this.isBlockTerminator() ||
      this.checkPunct(";")
    ) {
      return this.make("ReturnStatement", {}, start);
    }
    const values = this.parseExpressionList();
    return this.make("ReturnStatement", { values }, start);
  }

  parseExport() {
    const start = this.current();
    this.advance();
    if (this.checkIdentifier("type")) {
      return this.parseTypeStatement(true);
    }
    this.error('Expected "type" after "export"', start);
    return null;
  }

  parseTypeStatement(exported) {
    const start = this.advance();
    if (this.matchKeyword("function")) {
      const nameTok = this.expectIdentifier();
      const parts = this.parseFunctionTail();
      return this.make(
        exported ? "ExportTypeFunctionStatement" : "TypeFunctionStatement",
        { name: nameTok ? nameTok.value : "", ...parts },
        start,
      );
    }
    const nameTok = this.expectIdentifier();
    const props = { name: nameTok ? nameTok.value : "" };
    if (this.checkPunct("<")) props.generics = parseGenericTypeList(this);
    this.expectPunct("=");
    props.value = parseTypeOrPack(this);
    return this.make(
      exported ? "ExportTypeStatement" : "TypeStatement",
      props,
      start,
    );
  }

  parseLocal(attributes) {
    const start = this.advance();
    if (this.matchKeyword("function")) {
      const nameTok = this.expectIdentifier();
      const parts = this.parseFunctionTail();
      const props = { name: nameTok ? nameTok.value : "" };
      if (attributes && attributes.length) props.attributes = attributes;
      Object.assign(props, parts);
      return this.make("LocalFunctionStatement", props, start);
    }

    if (this.current().type === "Number") {

      const numTok = this.advance();
      this.error("Expected Identifier", numTok);
      this.error("Expected statement", numTok);
      if (this.atEof() || this.isBlockTerminator()) return null;
      return this.parseStatement();
    }

    const vars = [];
    for (;;) {
      const nameTok = this.expectIdentifier();
      const entry = { name: nameTok ? nameTok.value : "" };
      if (this.checkPunct("<")) {

        this.advance();
        const attrTok = this.expectIdentifier();
        const attrName = attrTok ? attrTok.value : "";
        this.expectGreaterThan();
        if (attrName === "const" || attrName === "close") {
          this.droppedVarAttributes.push(attrName);
        } else if (attrName) {
          this.error(
            `Unexpected variable attribute ${JSON.stringify(attrName)}`,
            attrTok,
          );
        }
      }
      const annotation = this.parseOptionalTypeAnnotation();
      if (annotation) entry.type = annotation;
      vars.push(entry);
      if (!this.matchPunct(",")) break;
    }

    const props = { vars };
    if (this.matchPunct("=")) {

      props.values = this.canStartExpression()
        ? this.parseExpressionList()
        : [];
    }
    return this.make("LocalStatement", props, start);
  }

  parseFunctionStatement(attributes) {
    const start = this.advance();

    const missingName =
      !this.checkIdentifier() && !this.checkKeyword("export");
    const name = this.parseFuncName();
    const parts = this.parseFunctionTail();
    if (missingName) return null;
    const props = { name };
    if (attributes && attributes.length) props.attributes = attributes;
    Object.assign(props, parts);
    return this.make("FunctionStatement", props, start);
  }

  parseFuncName() {
    const start = this.current();
    const baseTok = this.expectIdentifier();
    let base = this.identifierNode(baseTok);
    while (this.matchPunct(".")) {
      const memberStart = base.loc ? tokenOfLoc(base.loc) : start;
      const propTok = this.expectName();
      base = this.make(
        "MemberExpression",
        { object: base, property: propTok ? propTok.value : "" },
        memberStart,
      );
    }
    const props = { base };
    if (this.matchPunct(":")) {
      const methodTok = this.expectName();
      props.method = methodTok ? methodTok.value : "";
    }
    return this.make("FuncName", props, start);
  }

  parseFunctionTail() {
    const parts = {};
    if (this.checkPunct("<")) parts.generics = parseFunctionGenerics(this);
    parts.params = this.parseParams();
    const returnType = this.parseOptionalReturnType();
    if (returnType) parts.returnType = returnType;
    parts.body = this.parseBlock();
    this.expectKeyword("end");
    return parts;
  }

  parseParams() {
    const params = [];
    this.expectPunct("(");
    if (!this.checkPunct(")")) {
      for (;;) {
        const paramStart = this.current();
        if (this.checkPunct("...")) {
          this.advance();
          const props = { name: "..." };
          if (this.matchPunct(":")) {
            props.typeAnnotation = parseTypeOrPack(this);
          }
          props.variadic = true;
          params.push(this.make("Param", props, paramStart));

          if (this.checkPunct(",")) {
            this.error("Variadic parameter must be the last parameter");
            while (this.matchPunct(",")) {
              if (this.checkIdentifier()) this.advance();
              if (this.matchPunct(":")) parseType(this);
            }
          }
          break;
        }
        const nameTok = this.expectIdentifier();
        const props = { name: nameTok ? nameTok.value : "" };
        const annotation = this.parseOptionalTypeAnnotation();
        if (annotation) props.typeAnnotation = annotation;
        params.push(this.make("Param", props, paramStart));
        if (this.matchPunct(",")) {
          if (this.checkPunct(")")) break;
          continue;
        }
        break;
      }
    }
    this.expectPunct(")");
    return params;
  }

  parseOptionalTypeAnnotation() {
    if (!this.matchPunct(":")) return null;
    return parseType(this);
  }

  parseOptionalReturnType() {
    if (!this.matchPunct(":")) return null;
    return parseTypeOrPack(this);
  }

  parseExpressionStatement() {
    const start = this.current();
    const first = this.parsePrefixExpression();

    if (this.checkPunct(",") || this.checkPunct("=")) {
      const vars = [first];
      while (this.matchPunct(",")) {
        vars.push(this.parsePrefixExpression());
      }
      this.expectPunct("=");
      const values = this.canStartExpression()
        ? this.parseExpressionList()
        : [];
      if (!vars.every(isAssignable)) {
        this.error("Invalid assignment target", start);
        return null;
      }
      return this.make("AssignmentStatement", { vars, values }, start);
    }

    const tok = this.current();
    if (tok.type === "Punctuator" && COMPOUND_OPERATORS.has(tok.value)) {
      this.advance();
      const value = this.parseExpression();
      if (!isAssignable(first)) {
        this.error("Invalid assignment target", start);
        return null;
      }
      return this.make(
        "CompoundAssignmentStatement",
        { var: first, operator: tok.value, value },
        start,
      );
    }

    if (first.type === "CallExpression" || first.type === "MethodCallExpression") {
      return this.make("FunctionCallStatement", { call: first }, start);
    }

    this.parseExpressionRest(first, 0);
    this.error("Expected statement", start);
    return null;
  }

  parseExpressionList() {
    const list = [this.parseExpression()];
    while (this.matchPunct(",")) {
      list.push(this.parseExpression());
    }
    return list;
  }

  parseExpression() {
    return this.parseExpressionRest(null, 0);
  }

  parseExpressionRest(initialLeft, minPrecedence) {
    let left;
    if (initialLeft) {
      left = initialLeft;
    } else if (this.isUnaryOperator()) {
      const start = this.current();
      const operator = this.advance().value;
      const argument = this.parseExpressionRest(null, UNARY_PRECEDENCE);
      left = this.make("UnaryExpression", { operator, argument }, start);
    } else {
      left = this.parsePrefixExpression();
    }

    for (;;) {
      const operator = this.currentBinaryOperator();
      if (!operator) break;
      const precedence = BINARY_PRECEDENCE.get(operator);
      if (precedence < minPrecedence) break;
      this.advance();

      if (
        (operator === "<<" && this.checkPunct("<")) ||
        (operator === ">>" && this.checkPunct(">"))
      ) {
        this.advance();
      }
      const nextMin = RIGHT_ASSOCIATIVE.has(operator)
        ? precedence
        : precedence + 1;
      const right = this.parseExpressionRest(null, nextMin);
      left = this.make(
        "BinaryExpression",
        { operator, left, right },
        tokenOfLoc(left.loc),
      );
    }
    return left;
  }

  isUnaryOperator() {
    const t = this.current();
    if (t.type === "Keyword") return t.value === "not";
    return (
      t.type === "Punctuator" &&
      (t.value === "-" || t.value === "#" || t.value === "~")
    );
  }

  currentBinaryOperator() {
    const t = this.current();
    if (t.type === "Keyword" && (t.value === "and" || t.value === "or")) {
      return t.value;
    }
    if (t.type === "Punctuator" && BINARY_PRECEDENCE.has(t.value)) {

      if (t.value === "<" || t.value === ">") {
        const next = this.peek(1);
        if (next.type === "Punctuator" && next.value === t.value) {
          return t.value + t.value;
        }
      }
      return t.value;
    }
    return null;
  }

  canStartExpression() {
    return this.isUnaryOperator() || this.canStartPrefixExpression();
  }

  canStartPrefixExpression() {
    const t = this.current();
    if (t.type === "Identifier" || t.type === "Number" || t.type === "String" || t.type === "InterpPart") {
      return true;
    }
    if (t.type === "Keyword") {
      return ["nil", "true", "false", "function", "if", "export"].includes(t.value);
    }
    return (
      t.type === "Punctuator" &&
      (t.value === "(" || t.value === "{" || t.value === "..." || t.value === "@")
    );
  }

  parsePrefixExpression() {
    let node = this.parsePrimary();
    if (node.type !== "Identifier" && node.type !== "ParenExpression") {
      return node;
    }
    for (;;) {
      const start = tokenOfLoc(node.loc);
      if (this.matchPunct(".")) {
        const propTok = this.expectName();
        node = this.make(
          "MemberExpression",
          { object: node, property: propTok ? propTok.value : "" },
          start,
        );
      } else if (this.matchPunct("[")) {
        const index = this.parseExpression();
        this.expectPunct("]");
        node = this.make("IndexExpression", { object: node, index }, start);
      } else if (this.checkPunct(":")) {
        this.advance();
        const methodTok = this.expectName();
        const args = this.parseCallArguments(true);
        node = this.make(
          "MethodCallExpression",
          { object: node, method: methodTok ? methodTok.value : "", args },
          start,
        );
      } else if (this.canStartCallArguments()) {
        const args = this.parseCallArguments(false);
        node = this.make("CallExpression", { callee: node, args }, start);
      } else if (this.checkPunct("::")) {

        this.advance();
        const assertedType = parseTypeOrPack(this);
        node = this.make(
          "TypeAssertion",
          { expression: node, assertedType },
          start,
        );
      } else {
        break;
      }
    }
    return node;
  }

  canStartCallArguments() {
    const t = this.current();
    return (
      (t.type === "Punctuator" && (t.value === "(" || t.value === "{")) ||
      t.type === "String" ||
      t.type === "InterpPart"
    );
  }

  parseCallArguments(required) {
    const t = this.current();
    if (this.matchPunct("(")) {
      const args = this.checkPunct(")") ? [] : this.parseExpressionList();
      this.expectPunct(")");
      return args;
    }
    if (t.type === "String") {
      this.advance();
      return [this.make("StringLiteral", { value: stringValue(t) }, t)];
    }
    if (t.type === "InterpPart") {
      return [this.parseStringInterpolation()];
    }
    if (this.checkPunct("{")) {
      return [this.parseTableConstructor()];
    }
    if (required) this.error("Expected function call arguments");
    return [];
  }

  parsePrimary() {
    const tok = this.current();

    if (tok.type === "Identifier" || this.checkKeyword("export")) {
      this.advance();
      return this.make("Identifier", { name: tok.value }, tok);
    }
    if (tok.type === "Number") {
      this.advance();

      const value = String(tok.value ?? tok.raw ?? "");
      const raw = String(tok.raw ?? tok.value ?? "");
      return this.make("NumberLiteral", { value, raw }, tok);
    }
    if (tok.type === "String") {
      this.advance();
      return this.make("StringLiteral", { value: stringValue(tok) }, tok);
    }
    if (tok.type === "InterpPart") {
      return this.parseStringInterpolation();
    }
    if (this.checkPunct("...")) {
      this.advance();
      return this.make("VarargExpression", {}, tok);
    }
    if (this.checkPunct("@")) {
      const attributes = this.parseAttributes();
      if (this.checkKeyword("function")) {
        return this.parseFunctionExpression(attributes);
      }
      this.error(
        "Attributes must precede 'function' or 'local function'",
        this.current(),
      );
      return this.parsePrimary();
    }
    if (this.checkPunct("(")) {
      const start = this.advance();
      const expression = this.parseExpression();
      this.expectPunct(")");
      return this.make("ParenExpression", { expression }, start);
    }
    if (this.checkPunct("{")) {
      return this.parseTableConstructor();
    }
    if (tok.type === "Keyword") {
      switch (tok.value) {
        case "nil":
          this.advance();
          return this.make("NilLiteral", {}, tok);
        case "true":
        case "false":
          this.advance();
          return this.make("BooleanLiteral", { value: tok.value === "true" }, tok);
        case "function":
          return this.parseFunctionExpression(null);
        case "if":
          return this.parseIfElseExpression();
        default:
          break;
      }
    }

    this.error("Expected expression", tok);
    if (
      tok.type !== "EOF" &&
      !this.isBlockTerminator() &&
      !(
        tok.type === "Punctuator" &&
        [")", "]", "}", ",", ";"].includes(tok.value)
      ) &&
      !(
        tok.type === "Keyword" &&
        ["then", "do", "else", "elseif", "until", "end"].includes(tok.value)
      )
    ) {
      this.advance();
    }
    return this.make("NilLiteral", {}, tok, tok);
  }

  parseFunctionExpression(attributes) {
    const start = this.advance();
    const parts = this.parseFunctionTail();
    const props = {};
    if (attributes && attributes.length) props.attributes = attributes;
    Object.assign(props, parts);
    return this.make("FunctionExpression", props, start);
  }

  parseIfElseExpression() {
    const start = this.advance();
    const condition = this.parseExpression();
    this.expectKeyword("then");
    const thenExp = this.parseExpression();
    const elseifClauses = [];
    while (this.checkKeyword("elseif")) {
      this.advance();
      const clauseCondition = this.parseExpression();
      this.expectKeyword("then");
      const value = this.parseExpression();
      elseifClauses.push({ condition: clauseCondition, value });
    }
    this.expectKeyword("else");
    const elseExp = this.parseExpression();
    return this.make(
      "IfElseExpression",
      { condition, thenExp, elseifClauses, elseExp },
      start,
    );
  }

  parseStringInterpolation() {
    const start = this.current();
    const parts = [];
    const first = this.current();
    if (first.type !== "InterpPart") {
      this.error("Expected string interpolation part", first);
      return this.make("StringInterpolation", { parts }, start);
    }
    this.advance();
    parts.push(stringValue(first));
    while (this.checkPunct("{")) {
      this.advance();
      parts.push(this.parseExpression());
      this.expectPunct("}");
      if (this.current().type === "InterpPart") {
        parts.push(stringValue(this.advance()));
      } else {
        break;
      }
    }
    return this.make("StringInterpolation", { parts }, start);
  }

  parseTableConstructor() {
    const start = this.advance();
    const fields = [];
    while (!this.checkPunct("}") && !this.atEof()) {
      const before = this.pos;
      fields.push(this.parseTableField());
      if (this.matchPunct(",") || this.matchPunct(";")) continue;
      if (this.checkPunct("}")) break;
      if (this.pos === before) {
        this.error(`Unexpected ${describeToken(this.current())} in table constructor`);
        this.advance();
      } else if (!this.atEof()) {
        this.error('Expected "," or ";" in table constructor');
      }
    }
    this.expectPunct("}");
    return this.make("TableConstructor", { fields }, start);
  }

  parseTableField() {
    if (this.checkPunct("[")) {
      this.advance();
      const index = this.parseExpression();
      this.expectPunct("]");
      this.expectPunct("=");
      const value = this.parseExpression();
      return { kind: "index", index, value };
    }
    const tok = this.current();
    const next = this.peek(1);
    if (
      (tok.type === "Identifier" || tok.type === "Keyword") &&
      next.type === "Punctuator" &&
      next.value === "="
    ) {
      this.advance();
      this.advance();
      const value = this.parseExpression();
      return { kind: "named", name: tok.value, value };
    }
    const value = this.parseExpression();
    return { kind: "value", value };
  }

  identifierNode(tok) {
    if (tok) return this.make("Identifier", { name: tok.value }, tok, tok);
    const here = this.current();
    return this.make("Identifier", { name: "" }, here, here);
  }
}

function isAssignable(node) {
  return (
    node.type === "Identifier" ||
    node.type === "MemberExpression" ||
    node.type === "IndexExpression"
  );
}

function cloneLoc(loc) {
  return { start: { ...loc.start }, end: { ...loc.end } };
}

function tokenOfLoc(loc) {
  return { loc };
}

function describeToken(tok) {
  if (!tok || tok.type === "EOF") return "end of input";
  return `${tok.type} ${JSON.stringify(tok.value ?? tok.raw ?? "")}`;
}

function stringValue(tok) {
  if (tok.value !== undefined) return tok.value;
  if (typeof tok.raw === "string" && tok.raw.length >= 2) {
    return tok.raw.slice(1, -1);
  }
  return "";
}

function numberValue(tok) {
  if (typeof tok.value === "number") return tok.value;
  const text = String(tok.value ?? tok.raw ?? "").replace(/_/g, "");
  const n = Number(text);
  return Number.isNaN(n) ? 0 : n;
}

export function parse(tokens) {
  return new Parser(tokens).parse();
}

export function parseWithErrors(tokens) {
  const parser = new Parser(tokens);
  const ast = parser.parse();
  return {
    ast,
    errors: parser.getErrors(),
    droppedVarAttributes: parser.getDroppedVarAttributes(),
  };
}
