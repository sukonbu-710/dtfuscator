import { cloneAst, collectNames } from "./ast-util.js";
import { KEYWORDS } from "./tokens.js";

class Scope {
  constructor(parent) {
    this.parent = parent;
    this.bindings = new Map();
  }
  declare(name, newName) {
    const binding = { name, newName };
    this.bindings.set(name, binding);
    return binding;
  }
  lookup(name) {
    for (let s = this; s; s = s.parent) {
      const b = s.bindings.get(name);
      if (b) return b;
    }
    return null;
  }
}

const NAME_HEAD = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
const NAME_CHARS = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_";

export function obfuscate(ast, options = {}) {
  const out = options.inPlace ? ast : cloneAst(ast);
  if (options.renameLocals === false) return out;

  const reserved = collectNames(out);
  for (const k of KEYWORDS) reserved.add(k);
  reserved.add("self");

  const nextName = () => {
    const roll = Math.random();
    let len = roll < 0.3 ? 7 : roll < 0.8 ? 9 : 12;
    for (;;) {
      for (let tries = 0; tries < 32; tries++) {
        let name = NAME_HEAD[Math.floor(Math.random() * NAME_HEAD.length)];
        for (let i = 1; i < len; i++) {
          name += NAME_CHARS[Math.floor(Math.random() * NAME_CHARS.length)];
        }
        if (!/[0-9]/.test(name) || !/[A-Z]/.test(name)) continue;
        if (!reserved.has(name)) {
          reserved.add(name);
          return name;
        }
      }
      len++;
    }
  };

  function renameIdent(node, scope) {
    const b = scope.lookup(node.name);
    if (b) node.name = b.newName;
  }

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

  function walkFunction(node, scope, isMethod) {
    const inner = new Scope(scope);
    if (isMethod) inner.declare("self", "self");
    for (const p of node.params || []) {
      if (p.typeAnnotation) walkType(p.typeAnnotation, scope);
      if (p.variadic || p.name === "...") continue;
      const binding = inner.declare(p.name, nextName());
      p.name = binding.newName;
    }
    if (node.returnType) walkType(node.returnType, scope);
    walkBlock(node.body, inner);
  }

  function walkExpr(node, scope) {
    if (!node || typeof node !== "object") return;
    switch (node.type) {
      case "Identifier":
        renameIdent(node, scope);
        return;
      case "BinaryExpression":
        walkExpr(node.left, scope);
        walkExpr(node.right, scope);
        return;
      case "UnaryExpression":
      case "ParenExpression":
        walkExpr(node.argument || node.expression, scope);
        return;
      case "CallExpression":
        walkExpr(node.callee, scope);
        for (const a of node.args) walkExpr(a, scope);
        return;
      case "MethodCallExpression":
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
          if (f.kind === "index") walkExpr(f.index, scope);
          walkExpr(f.value, scope);
        }
        return;
      case "FunctionExpression":
        walkFunction(node, scope, false);
        return;
      case "TypeAssertion":
        walkExpr(node.expression, scope);
        walkType(node.assertedType, scope);
        return;
      case "IfElseExpression":
        walkExpr(node.condition, scope);
        walkExpr(node.thenExp, scope);
        for (const c of node.elseifClauses || []) {
          walkExpr(c.condition, scope);
          walkExpr(c.value, scope);
        }
        walkExpr(node.elseExp, scope);
        return;
      case "StringInterpolation":
        for (const part of node.parts) {
          if (typeof part !== "string") walkExpr(part, scope);
        }
        return;
      default:
        return;
    }
  }

  function walkVar(node, scope) {
    if (node.type === "Identifier") renameIdent(node, scope);
    else walkExpr(node, scope);
  }

  function walkBlock(stmts, scope) {
    for (const stmt of stmts || []) walkStmt(stmt, scope);
  }

  function walkStmt(node, scope) {
    switch (node.type) {
      case "AssignmentStatement":
        for (const v of node.values) walkExpr(v, scope);
        for (const v of node.vars) walkVar(v, scope);
        return;
      case "CompoundAssignmentStatement":
        walkVar(node.var, scope);
        walkExpr(node.value, scope);
        return;
      case "FunctionCallStatement":
        walkExpr(node.call, scope);
        return;
      case "DoStatement":
        walkBlock(node.body, new Scope(scope));
        return;
      case "WhileStatement":
        walkExpr(node.condition, scope);
        walkBlock(node.body, new Scope(scope));
        return;
      case "RepeatStatement": {
        const inner = new Scope(scope);
        walkBlock(node.body, inner);
        walkExpr(node.condition, inner);
        return;
      }
      case "IfStatement":
        walkExpr(node.condition, scope);
        walkBlock(node.thenBody, new Scope(scope));
        for (const c of node.elseifClauses || []) {
          walkExpr(c.condition, scope);
          walkBlock(c.body, new Scope(scope));
        }
        if (node.elseBody) walkBlock(node.elseBody, new Scope(scope));
        return;
      case "ForNumericStatement": {
        walkExpr(node.start, scope);
        walkExpr(node.end, scope);
        if (node.step) walkExpr(node.step, scope);
        const inner = new Scope(scope);
        const binding = inner.declare(node.var.name, nextName());
        node.var.name = binding.newName;
        walkBlock(node.body, inner);
        return;
      }
      case "ForInStatement": {
        for (const e of node.iter) walkExpr(e, scope);
        const inner = new Scope(scope);
        for (const v of node.vars) {
          const binding = inner.declare(v.name, nextName());
          v.name = binding.newName;
        }
        walkBlock(node.body, inner);
        return;
      }
      case "FunctionStatement": {
        walkVar(node.name.base, scope);
        walkFunction(node, scope, !!node.name.method);
        return;
      }
      case "LocalFunctionStatement": {
        const binding = scope.declare(node.name, nextName());
        node.name = binding.newName;
        walkFunction(node, scope, false);
        return;
      }
      case "LocalStatement": {
        for (const v of node.values || []) walkExpr(v, scope);
        for (const v of node.vars) {
          if (v.type) walkType(v.type, scope);
          const binding = scope.declare(v.name, nextName());
          v.name = binding.newName;
        }
        return;
      }
      case "TypeStatement":
      case "ExportTypeStatement":
        walkType(node.value, scope);
        return;
      case "TypeFunctionStatement":
      case "ExportTypeFunctionStatement":
        walkFunction(node, scope, false);
        return;
      case "ReturnStatement":
        for (const v of node.values || []) walkExpr(v, scope);
        return;
      default:
        return;
    }
  }

  walkBlock(out.body, new Scope(null));
  return out;
}
