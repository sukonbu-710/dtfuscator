import { lex } from "./lexer.js";
import { parseWithErrors } from "./parser.js";
import { printChunk } from "./printer.js";

const KNOWN_GLOBALS = new Set((
  "print warn error assert pcall xpcall tostring tonumber type typeof select next pairs ipairs " +
  "rawget rawset rawequal rawlen getmetatable setmetatable getfenv setfenv loadstring " +
  "math string table bit32 buffer coroutine task debug os utf8 " +
  "game workspace script plugin shared _G _VERSION newproxy tick time wait spawn delay " +
  "settings UserSettings Instance Vector3 Vector2 CFrame Color3 BrickColor UDim UDim2 Rect " +
  "Region3 Enum Random DateTime TweenInfo NumberRange NumberSequence ColorSequence " +
  "PhysicalProperties Axes Faces CatalogSearchParams RaycastParams OverlapParams " +
  "getgenv getrenv gethui identifyexecutor checkcaller iscclosure require self"
).split(" "));

class Scope {
  constructor(parent) {
    this.parent = parent;
    this.names = new Set();
  }
  declare(name) { this.names.add(name); }
  has(name) {
    for (let s = this; s; s = s.parent) if (s.names.has(name)) return true;
    return false;
  }
}

export function validate(source) {
  const errors = [];
  const { tokens, errors: lexErrors } = lex(source);
  for (const e of lexErrors) {
    errors.push({
      message: e.message,
      line: e.loc?.start?.line,
      column: e.loc?.start?.column,
      severity: "error",
    });
  }
  const parsed = parseWithErrors(tokens);
  const ast = parsed.ast;

  const trimmedLen = source.replace(/\s+$/, "").length;
  const isEof = (e) => (e.loc?.start?.offset ?? 0) >= trimmedLen;
  const trimmed = source.slice(0, trimmedLen);

  const endsWithCallParen = /[\w)\]]\($/.test(trimmed);
  const hasEofExprError = !endsWithCallParen && parsed.errors.some(
    (e) => /^Expected (expression|type)/.test(e.message) && isEof(e));

  const incompleteForHeader = /(?:^|\n)\s*for\s+[A-Za-z_]\w*\s*=(?:[^=]*,)?$/.test(trimmed);
  for (const e of parsed.errors) {
    const offset = e.loc?.start?.offset ?? 0;
    const nextChar = source[offset];
    if (/^Expected (expression|type)/.test(e.message) &&
        ((isEof(e) && !endsWithCallParen) || nextChar === "=" || nextChar === ")")) continue;
    if (e.message === 'Expected "}"' && isEof(e)) continue;
    if (e.message === 'Expected ")"' && isEof(e) &&
        source.slice(0, trimmedLen).endsWith("(")) continue;
    if (incompleteForHeader && isEof(e)) continue;
    errors.push({
      message: formatParseMessage(e, source, trimmedLen),
      line: e.loc?.start?.line,
      column: e.loc?.start?.column,
      severity: "error",
    });
  }

  const stats = {
    tokens: tokens.length,
    statements: 0,
    functions: 0,
    locals: 0,
    globals: [],
    features: [],
  };
  const globalSet = new Set();
  const featureSet = new Set();
  let featureSuppressed = 0;
  const addStmtFeature = (f, countStmts) => { if (countStmts) addFeature(f); };
  const addFeature = (f) => {
    if (featureSuppressed > 0) return;
    if (!featureSet.has(f)) {
      featureSet.add(f);
      stats.features.push(f);
    }
  };
  const addGlobal = (name, scope) => {
    if (scope.has(name)) return;
    if (!globalSet.has(name)) {
      globalSet.add(name);
      stats.globals.push(name);
    }
  };

  function walkType(t, scope) {
    if (!t || typeof t !== "object") return;
    if (t.type === "TypeofType") walkExpr(t.expression, scope);
    for (const k of Object.keys(t)) {
      if (k === "loc" || k === "expression") continue;
      const v = t[k];
      if (Array.isArray(v)) for (const item of v) walkType(item, scope);
      else if (v && typeof v === "object") walkType(v, scope);
    }
  }

  function walkFunction(node, scope, countAsFunction) {
    if (countAsFunction) stats.functions++;
    if (node.attributes && node.attributes.length) addStmtFeature("attributes", countAsFunction);
    const inner = new Scope(scope);
    for (const p of node.params || []) {
      if (!(p.variadic || p.name === "...")) inner.declare(p.name);
      if (p.typeAnnotation) walkType(p.typeAnnotation, scope);
    }
    if (node.returnType) walkType(node.returnType, scope);
    walkBlock(node.body, inner, countAsFunction);
  }

  function walkExpr(node, scope, inTable = false) {
    if (!node || typeof node !== "object") return;
    switch (node.type) {
      case "Identifier":
        addGlobal(node.name, scope);
        return;
      case "VarargExpression":
        addFeature("varargs");
        return;
      case "BinaryExpression":
        walkExpr(node.left, scope, inTable);
        walkExpr(node.right, scope, inTable);
        return;
      case "UnaryExpression":
        walkExpr(node.argument, scope, inTable);
        return;
      case "ParenExpression":
        walkExpr(node.expression, scope, inTable);
        return;
      case "CallExpression":
        walkExpr(node.callee, scope);
        for (const a of node.args) walkExpr(a, scope);
        return;
      case "MethodCallExpression":
        addFeature("method-calls");
        walkExpr(node.object, scope);
        for (const a of node.args) walkExpr(a, scope);
        return;
      case "IndexExpression":
        walkExpr(node.object, scope);
        walkExpr(node.index, scope);
        return;
      case "MemberExpression":
        walkExpr(node.object, scope);
        return;
      case "TableConstructor":
        for (const f of node.fields) {
          if (f.kind === "index") walkExpr(f.index, scope, inTable);
          walkExpr(f.value, scope, true);
        }
        return;
      case "FunctionExpression": {
        if (!inTable) addFeature("anonymous-functions");

        const inner = new Scope(scope);
        for (const p of node.params || []) {
          if (!(p.variadic || p.name === "...")) inner.declare(p.name);
        }
        if (inTable) featureSuppressed++;
        walkBlock(node.body, inner, false);
        if (inTable) featureSuppressed--;
        return;
      }
      case "TypeAssertion":
        addFeature("type-assertion");
        walkExpr(node.expression, scope);
        walkType(node.assertedType, scope);
        return;
      case "IfElseExpression":
        addFeature("if-else-expression");
        walkExpr(node.condition, scope);
        walkExpr(node.thenExp, scope);
        for (const c of node.elseifClauses || []) {
          walkExpr(c.condition, scope);
          walkExpr(c.value, scope);
        }
        walkExpr(node.elseExp, scope);
        return;
      case "StringInterpolation": {
        let hasExpr = false;
        for (const part of node.parts) {
          if (typeof part !== "string") {
            hasExpr = true;
            walkExpr(part, scope);
          }
        }
        if (hasExpr) addFeature("string-interpolation");
        return;
      }
      default:
        return;
    }
  }

  function walkVar(node, scope) {
    if (node.type === "Identifier") addGlobal(node.name, scope);
    else walkExpr(node, scope);
  }

  function walkBlock(stmts, scope, countStmts) {
    for (const stmt of stmts || []) walkStmt(stmt, scope, countStmts);
  }

  function walkStmt(node, scope, countStmts) {
    if (countStmts) stats.statements++;
    switch (node.type) {
      case "AssignmentStatement":
        for (const v of node.vars) walkVar(v, scope);
        for (const v of node.values) walkExpr(v, scope);
        return;
      case "CompoundAssignmentStatement":
        addStmtFeature("compound-assignment", countStmts);
        walkVar(node.var, scope);
        walkExpr(node.value, scope);
        return;
      case "FunctionCallStatement":
        walkExpr(node.call, scope);
        return;
      case "DoStatement":
        walkBlock(node.body, new Scope(scope), countStmts);
        return;
      case "WhileStatement":
        walkExpr(node.condition, scope);
        walkBlock(node.body, new Scope(scope), countStmts);
        return;
      case "RepeatStatement": {
        addStmtFeature("repeat-until", countStmts);
        walkBlock(node.body, new Scope(scope), countStmts);

        walkExpr(node.condition, scope);
        return;
      }
      case "IfStatement":
        walkExpr(node.condition, scope);
        walkBlock(node.thenBody, new Scope(scope), countStmts);
        for (const c of node.elseifClauses || []) {
          walkExpr(c.condition, scope);
          walkBlock(c.body, new Scope(scope), countStmts);
        }
        if (node.elseBody) walkBlock(node.elseBody, new Scope(scope), countStmts);
        return;
      case "ForNumericStatement": {
        addStmtFeature("for-numeric", countStmts);
        walkExpr(node.start, scope);
        walkExpr(node.end, scope);
        if (node.step) walkExpr(node.step, scope);
        const inner = new Scope(scope);
        inner.declare(node.var.name);
        walkBlock(node.body, inner, countStmts);
        return;
      }
      case "ForInStatement": {
        addStmtFeature("for-in", countStmts);
        for (const e of node.iter) walkExpr(e, scope);
        const inner = new Scope(scope);
        for (const v of node.vars) inner.declare(v.name);
        walkBlock(node.body, inner, countStmts);
        return;
      }
      case "FunctionStatement":

        walkFunction(node, scope, countStmts);
        return;
      case "LocalFunctionStatement":
        scope.declare(node.name);
        walkFunction(node, scope, countStmts);
        return;
      case "LocalStatement": {
        for (const v of node.values || []) walkExpr(v, scope);
        for (const v of node.vars) {
          if (v.type) walkType(v.type, scope);
          scope.declare(v.name);
          if (countStmts) stats.locals++;
        }
        return;
      }
      case "TypeStatement":
      case "ExportTypeStatement":
        addStmtFeature("type-annotations", countStmts);
        walkType(node.value, scope);
        return;
      case "TypeFunctionStatement":
      case "ExportTypeFunctionStatement":
        addStmtFeature("type-functions", countStmts);
        walkFunction(node, scope, countStmts);
        return;
      case "ReturnStatement":
        for (const v of node.values || []) walkExpr(v, scope);
        return;
      case "ContinueStatement":
        addStmtFeature("continue", countStmts);
        return;
      default:
        return;
    }
  }

  walkBlock(ast.body, new Scope(null), true);

  for (const name of stats.globals) {
    if (!KNOWN_GLOBALS.has(name)) {
      errors.push({
        message: `Unbekannte globale Variable: '${name}' (möglicherweise Tippfehler)`,
        severity: "warning",
      });
    }
  }

  let output;
  try {
    output = printChunk(ast);
  } catch {
    output = undefined;
  }

  return {
    valid: !errors.some((e) => e.severity === "error"),
    errors,
    output,
    ast,
    stats,
  };
}

function formatParseMessage(e, source, trimmedLen) {
  let msg = e.message;

  msg = msg.replace(/^Expected "([^"]+)"$/, "Expected $1");
  msg = msg.replace(/^Unexpected (Keyword|Punctuator|Number|Identifier|String) ".*"$/, "Unexpected $1");
  if (msg === "Attributes must precede 'function' or 'local function'") {
    msg = "Attributes must precede 'function'";
  }
  if (/^Expected /.test(msg) && !/, got /.test(msg)) {
    const offset = e.loc?.start?.offset ?? 0;
    if (offset >= trimmedLen) msg += ", got EOF";
    else {
      const m = source.slice(offset).match(/^[^\s]+/);
      if (m) msg += ", got " + m[0].replace(/[(),;].*$/, "");
    }
  }
  return msg;
}
