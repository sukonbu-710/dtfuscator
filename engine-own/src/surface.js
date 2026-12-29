import { cloneAst, collectNames, makeRng, rngInt } from "./ast-util.js";

const LOC = { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: 0, offset: 0 } };
const id = (name) => ({ type: "Identifier", name, loc: LOC });
const num = (n) => ({ type: "NumberLiteral", value: String(n), raw: String(n), loc: LOC });
const str = (v) => ({ type: "StringLiteral", value: v, loc: LOC });
const call = (callee, args) => ({ type: "CallExpression", callee, args, loc: LOC });
const index = (object, idx) => ({ type: "IndexExpression", object, index: idx, loc: LOC });
const bin = (operator, left, right) => ({ type: "BinaryExpression", operator, left, right, loc: LOC });
const localStmt = (name, value) => ({
  type: "LocalStatement", vars: [{ name }], values: value ? [value] : [], loc: LOC,
});
const assignStmt = (target, value) => ({
  type: "AssignmentStatement", vars: [target], values: [value], loc: LOC,
});
const ifStmt = (condition, thenBody, elseBody) => ({
  type: "IfStatement", condition, thenBody, elseifClauses: [],
  ...(elseBody ? { elseBody } : {}), loc: LOC,
});
const funcExpr = (params, body, extra = {}) => ({
  type: "FunctionExpression",
  params: params.map((name) => (name === "..."
    ? { type: "Param", name: "...", variadic: true, loc: LOC }
    : { type: "Param", name, loc: LOC })),
  body, loc: LOC, ...extra,
});

const KEEP_GLOBALS = new Set(["_G", "_ENV", "self"]);

class Scope {
  constructor(parent) { this.parent = parent; this.names = new Set(); }
  declare(name) { this.names.add(name); }
  has(name) {
    for (let s = this; s; s = s.parent) if (s.names.has(name)) return true;
    return false;
  }
}

export function scrubSurface(ast, options = {}) {
  const out = options.inPlace ? ast : cloneAst(ast);
  const rng = makeRng(options.seed);
  const used = collectNames(out);
  const fresh = (prefix) => {
    for (;;) {
      let name = prefix;
      const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      for (let i = 0; i < 3; i++) name += chars[rngInt(rng, chars.length)];
      if (!used.has(name)) { used.add(name); return name; }
    }
  };

  const globalReads = new Set();
  const globalWrites = new Set();
  let usesMethod = false;

  function collectExpr(node, scope) {
    if (!node || typeof node !== "object") return;
    switch (node.type) {
      case "Identifier":
        if (!scope.has(node.name) && !KEEP_GLOBALS.has(node.name)) globalReads.add(node.name);
        return;
      case "MemberExpression": collectExpr(node.object, scope); return;
      case "IndexExpression": collectExpr(node.object, scope); collectExpr(node.index, scope); return;
      case "MethodCallExpression":
        usesMethod = true;
        collectExpr(node.object, scope);
        for (const a of node.args) collectExpr(a, scope);
        return;
      case "CallExpression":
        collectExpr(node.callee, scope);
        for (const a of node.args) collectExpr(a, scope);
        return;
      case "BinaryExpression": collectExpr(node.left, scope); collectExpr(node.right, scope); return;
      case "UnaryExpression": case "ParenExpression":
        collectExpr(node.argument || node.expression, scope); return;
      case "TableConstructor":
        for (const f of node.fields) {
          if (f.kind === "index") collectExpr(f.index, scope);
          collectExpr(f.value, scope);
        }
        return;
      case "FunctionExpression": collectFunction(node, scope, false); return;
      case "TypeAssertion": collectExpr(node.expression, scope); return;
      case "IfElseExpression":
        collectExpr(node.condition, scope); collectExpr(node.thenExp, scope);
        for (const c of node.elseifClauses || []) { collectExpr(c.condition, scope); collectExpr(c.value, scope); }
        collectExpr(node.elseExp, scope);
        return;
      case "StringInterpolation":
        for (const p of node.parts) if (typeof p !== "string") collectExpr(p, scope);
        return;
      default: return;
    }
  }
  function collectFunction(node, scope, isMethod) {
    const inner = new Scope(scope);
    if (isMethod) inner.declare("self");
    for (const p of node.params || []) {
      if (p.variadic || p.name === "...") continue;
      inner.declare(p.name);
    }
    collectBlock(node.body, inner);
  }
  function collectVarTarget(node, scope) {
    if (node.type === "Identifier") {
      if (!scope.has(node.name) && !KEEP_GLOBALS.has(node.name)) globalWrites.add(node.name);
    } else collectExpr(node, scope);
  }
  function collectBlock(stmts, scope) {
    for (const s of stmts || []) collectStmt(s, scope);
  }
  function collectStmt(node, scope) {
    switch (node.type) {
      case "AssignmentStatement":
        for (const v of node.values) collectExpr(v, scope);
        for (const v of node.vars) collectVarTarget(v, scope);
        return;
      case "CompoundAssignmentStatement":
        if (node.var.type === "Identifier" && !scope.has(node.var.name) && !KEEP_GLOBALS.has(node.var.name)) {
          globalReads.add(node.var.name); globalWrites.add(node.var.name);
        } else collectExpr(node.var, scope);
        collectExpr(node.value, scope);
        return;
      case "FunctionCallStatement": collectExpr(node.call, scope); return;
      case "DoStatement": collectBlock(node.body, new Scope(scope)); return;
      case "WhileStatement":
        collectExpr(node.condition, scope); collectBlock(node.body, new Scope(scope)); return;
      case "RepeatStatement": {
        const inner = new Scope(scope);
        collectBlock(node.body, inner); collectExpr(node.condition, inner); return;
      }
      case "IfStatement":
        collectExpr(node.condition, scope);
        collectBlock(node.thenBody, new Scope(scope));
        for (const c of node.elseifClauses || []) {
          collectExpr(c.condition, scope); collectBlock(c.body, new Scope(scope));
        }
        if (node.elseBody) collectBlock(node.elseBody, new Scope(scope));
        return;
      case "ForNumericStatement": {
        collectExpr(node.start, scope); collectExpr(node.end, scope);
        if (node.step) collectExpr(node.step, scope);
        const inner = new Scope(scope); inner.declare(node.var.name);
        collectBlock(node.body, inner); return;
      }
      case "ForInStatement": {
        for (const e of node.iter) collectExpr(e, scope);
        const inner = new Scope(scope);
        for (const v of node.vars) inner.declare(v.name);
        collectBlock(node.body, inner); return;
      }
      case "FunctionStatement":
        if (node.name.method) collectExpr(node.name.base, scope);
        else collectVarTarget(node.name.base, scope);
        collectFunction(node, scope, !!node.name.method);
        return;
      case "LocalFunctionStatement":
        scope.declare(node.name); collectFunction(node, scope, false); return;
      case "LocalStatement":
        for (const v of node.values || []) collectExpr(v, scope);
        for (const v of node.vars) scope.declare(v.name);
        return;
      case "ReturnStatement":
        for (const v of node.values || []) collectExpr(v, scope);
        return;
      default: return;
    }
  }
  collectBlock(out.body, new Scope(null));

  const aliasable = options.aliasGlobals === false
    ? []
    : [...globalReads].filter((n) => !globalWrites.has(n));
  const needResolver = globalReads.size > 0 || globalWrites.size > 0;
  if (!needResolver && !usesMethod) {

  }

  const envName = fresh("_e");
  const genvName = fresh("_g");
  const resolveName = fresh("_r");
  const writeName = fresh("_w");
  const methodName = fresh("_m");
  const aliasOf = new Map(aliasable.map((n) => [n, fresh("_a")]));

  function txExpr(node, scope) {
    if (!node || typeof node !== "object") return node;
    switch (node.type) {
      case "Identifier": {
        if (scope.has(node.name) || KEEP_GLOBALS.has(node.name)) return node;
        const alias = aliasOf.get(node.name);
        if (alias) return id(alias);
        return call(id(resolveName), [str(node.name)]);
      }
      case "MemberExpression":
        return index(txExpr(node.object, scope), str(node.property));
      case "IndexExpression":
        node.object = txExpr(node.object, scope);
        node.index = txExpr(node.index, scope);
        return node;
      case "MethodCallExpression":
        return call(id(methodName), [
          txExpr(node.object, scope), str(node.method),
          ...node.args.map((a) => txExpr(a, scope)),
        ]);
      case "CallExpression":
        node.callee = txExpr(node.callee, scope);
        node.args = node.args.map((a) => txExpr(a, scope));
        return node;
      case "BinaryExpression":
        node.left = txExpr(node.left, scope);
        node.right = txExpr(node.right, scope);
        return node;
      case "UnaryExpression":
        node.argument = txExpr(node.argument, scope);
        return node;
      case "ParenExpression":
        node.expression = txExpr(node.expression, scope);
        return node;
      case "TableConstructor":
        for (const f of node.fields) {
          if (f.kind === "named") {
            f.kind = "index"; f.index = str(f.name); delete f.name;
          } else if (f.kind === "index") {
            f.index = txExpr(f.index, scope);
          }
          f.value = txExpr(f.value, scope);
        }
        return node;
      case "FunctionExpression":
        txFunction(node, scope, false);
        return node;
      case "TypeAssertion":
        node.expression = txExpr(node.expression, scope);
        return node;
      case "IfElseExpression":
        node.condition = txExpr(node.condition, scope);
        node.thenExp = txExpr(node.thenExp, scope);
        for (const c of node.elseifClauses || []) {
          c.condition = txExpr(c.condition, scope);
          c.value = txExpr(c.value, scope);
        }
        node.elseExp = txExpr(node.elseExp, scope);
        return node;
      case "StringInterpolation":
        node.parts = node.parts.map((p) => (typeof p === "string" ? p : txExpr(p, scope)));
        return node;
      case "NumberLiteral": {
        const raw = String(node.raw !== undefined ? node.raw : node.value).replace(/_/g, "");
        const n = Number(raw);
        if (Number.isInteger(n) && n >= 1000 && n <= 2147483647) {
          const a = 1 + rngInt(rng, n - 2);
          return bin("+", num(a), num(n - a));
        }
        return node;
      }
      default:
        return node;
    }
  }
  function txFunction(node, scope, isMethod) {
    const inner = new Scope(scope);
    if (isMethod) inner.declare("self");
    for (const p of node.params || []) {
      if (p.variadic || p.name === "...") continue;
      inner.declare(p.name);
    }
    node.body = txBlock(node.body, inner);
  }
  function txVarTarget(node, scope) {

    if (node.type === "Identifier") return node;
    return txExpr(node, scope);
  }
  function isGlobalTarget(node, scope) {
    return node.type === "Identifier" && !scope.has(node.name) && !KEEP_GLOBALS.has(node.name);
  }
  function txBlock(stmts, scope) {
    return (stmts || []).map((s) => txStmt(s, scope));
  }
  function txStmt(node, scope) {
    switch (node.type) {
      case "AssignmentStatement": {
        const values = node.values.map((v) => txExpr(v, scope));
        if (!node.vars.some((v) => isGlobalTarget(v, scope))) {
          node.vars = node.vars.map((v) => txVarTarget(v, scope));
          node.values = values;
          return node;
        }
        if (node.vars.length === 1 && values.length === 1) {
          return {
            type: "FunctionCallStatement",
            call: call(id(writeName), [str(node.vars[0].name), values[0]]),
            loc: LOC,
          };
        }
        const temps = node.vars.map(() => fresh("_t"));
        const body = [{
          type: "LocalStatement",
          vars: temps.map((name) => ({ name })),
          values, loc: LOC,
        }];
        node.vars.forEach((v, i) => {
          if (isGlobalTarget(v, scope)) {
            body.push({
              type: "FunctionCallStatement",
              call: call(id(writeName), [str(v.name), id(temps[i])]),
              loc: LOC,
            });
          } else {
            body.push(assignStmt(txVarTarget(v, scope), id(temps[i])));
          }
        });
        return { type: "DoStatement", body, loc: LOC };
      }
      case "CompoundAssignmentStatement": {
        const value = txExpr(node.value, scope);
        if (isGlobalTarget(node.var, scope)) {
          const op = String(node.operator).replace(/=$/, "");
          return {
            type: "FunctionCallStatement",
            call: call(id(writeName), [
              str(node.var.name),
              bin(op, call(id(resolveName), [str(node.var.name)]), value),
            ]),
            loc: LOC,
          };
        }
        node.var = txVarTarget(node.var, scope);
        node.value = value;
        return node;
      }
      case "FunctionCallStatement":
        node.call = txExpr(node.call, scope);
        return node;
      case "DoStatement":
        node.body = txBlock(node.body, new Scope(scope));
        return node;
      case "WhileStatement":
        node.condition = txExpr(node.condition, scope);
        node.body = txBlock(node.body, new Scope(scope));
        return node;
      case "RepeatStatement": {
        const inner = new Scope(scope);
        node.body = txBlock(node.body, inner);
        node.condition = txExpr(node.condition, inner);
        return node;
      }
      case "IfStatement":
        node.condition = txExpr(node.condition, scope);
        node.thenBody = txBlock(node.thenBody, new Scope(scope));
        for (const c of node.elseifClauses || []) {
          c.condition = txExpr(c.condition, scope);
          c.body = txBlock(c.body, new Scope(scope));
        }
        if (node.elseBody) node.elseBody = txBlock(node.elseBody, new Scope(scope));
        return node;
      case "ForNumericStatement": {
        node.start = txExpr(node.start, scope);
        node.end = txExpr(node.end, scope);
        if (node.step) node.step = txExpr(node.step, scope);
        const inner = new Scope(scope); inner.declare(node.var.name);
        node.body = txBlock(node.body, inner);
        return node;
      }
      case "ForInStatement": {
        node.iter = node.iter.map((e) => txExpr(e, scope));
        const inner = new Scope(scope);
        for (const v of node.vars) inner.declare(v.name);
        node.body = txBlock(node.body, inner);
        return node;
      }
      case "FunctionStatement": {
        const isMethod = !!node.name.method;
        const fn = funcExpr([], [], {
          params: [
            ...(isMethod ? [{ type: "Param", name: "self", loc: LOC }] : []),
            ...(node.params || []),
          ],
          body: node.body,
          ...(node.generics ? { generics: node.generics } : {}),
          ...(node.returnType ? { returnType: node.returnType } : {}),
          ...(node.attributes ? { attributes: node.attributes } : {}),
        });
        txFunction(fn, scope, isMethod);
        if (isMethod) {
          return assignStmt(
            index(txExpr(node.name.base, scope), str(node.name.method)), fn);
        }
        if (isGlobalTarget(node.name.base, scope)) {
          return {
            type: "FunctionCallStatement",
            call: call(id(writeName), [str(node.name.base.name), fn]),
            loc: LOC,
          };
        }
        return assignStmt(txVarTarget(node.name.base, scope), fn);
      }
      case "LocalFunctionStatement":
        scope.declare(node.name);
        txFunction(node, scope, false);
        return node;
      case "LocalStatement":
        node.values = (node.values || []).map((v) => txExpr(v, scope));
        for (const v of node.vars) scope.declare(v.name);
        return node;
      case "ReturnStatement":
        node.values = (node.values || []).map((v) => txExpr(v, scope));
        return node;
      default:
        return node;
    }
  }

  out.body = txBlock(out.body, new Scope(null));

  const prelude = [];
  if (needResolver) {
    const tmpE = fresh("_x");
    const tmpGg = fresh("_x");
    const tmpG = fresh("_x");
    prelude.push(
      localStmt(envName, id("_G")),
      localStmt(genvName),
      {
        type: "DoStatement",
        body: [
          localStmt(tmpE),

          localStmt(tmpGg, id("getfenv")),
          ifStmt(id(tmpGg), [
            assignStmt(id(tmpE), call(id(tmpGg), [num(0)])),
          ]),
          ifStmt(
            bin("and", id(tmpE),
              bin("~=", index(id(tmpE), str("string")), id("nil"))),
            [assignStmt(id(envName), id(tmpE))]),
          {
            type: "LocalStatement",
            vars: [{ name: tmpGg }],
            values: [bin("or",
              index(id(envName), str("getgenv")),
              bin("and", id("_G"), index(id("_G"), str("getgenv"))))],
            loc: LOC,
          },
          ifStmt(id(tmpGg), [
            localStmt(tmpG, call(id(tmpGg), [])),
            ifStmt(id(tmpG), [assignStmt(id(genvName), id(tmpG))]),
          ]),
        ],
        loc: LOC,
      },
      localStmt(resolveName, funcExpr(["_n"], [
        localStmt("_v"),
        ifStmt(id(genvName), [assignStmt(id("_v"), index(id(genvName), id("_n")))]),
        ifStmt(bin("==", id("_v"), id("nil")),
          [assignStmt(id("_v"), index(id(envName), id("_n")))]),
        ifStmt(bin("and", bin("==", id("_v"), id("nil")),
          bin("and", id("_G"), bin("~=", id("_G"), id(envName)))),
          [assignStmt(id("_v"), index(id("_G"), id("_n")))]),
        { type: "ReturnStatement", values: [id("_v")], loc: LOC },
      ])),
      localStmt(writeName, funcExpr(["_n", "_v"], [
        ifStmt(id(genvName),
          [assignStmt(index(id(genvName), id("_n")), id("_v"))],
          [assignStmt(index(id(envName), id("_n")), id("_v"))]),
      ])),
    );
    for (const [name, alias] of aliasOf) {
      prelude.push(localStmt(alias, call(id(resolveName), [str(name)])));
    }
  }
  if (usesMethod) {
    prelude.push(localStmt(methodName, funcExpr(["_o", "_k", "..."], [
      {
        type: "ReturnStatement",
        values: [call(index(id("_o"), id("_k")), [id("_o"), id("...")])],
        loc: LOC,
      },
    ])));
  }
  out.body = [...prelude, ...out.body];
  return out;
}
