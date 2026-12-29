import { collectNames, makeRng, rngInt } from "./ast-util.js";

const LOC = { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: 0, offset: 0 } };
const id = (name) => ({ type: "Identifier", name, loc: LOC });
const num = (n) => ({ type: "NumberLiteral", value: String(n), raw: String(n), loc: LOC });
const bin = (operator, left, right) => ({ type: "BinaryExpression", operator, left, right, loc: LOC });
const paren = (expression) => ({ type: "ParenExpression", expression, loc: LOC });

function splitIntegerCore(n, rng) {

  if (n < 100) {
    const form = rngInt(rng, 4);
    if (form === 0) {
      const m = 201 + rngInt(rng, 700);
      const q = 5 + rngInt(rng, 45);
      return paren(bin("%", num(q * m + n), num(m)));
    }
    const a = 1000 + rngInt(rng, 9000);
    if (form === 1) return paren(bin("-", num(a + n), num(a)));
    if (form === 3) {

      const m = n + a + 1 + rngInt(rng, 9000);
      return paren(bin("-", bin("%", num(n + a), num(m)), num(a)));
    }

    return paren(bin("-", num(a), num(a - n)));
  }
  const form = rngInt(rng, 4);
  if (form === 0) {
    const a = 1 + rngInt(rng, 100000);
    return paren(bin("-", num(n + a), num(a)));
  }
  if (form === 3 && n < 281474976710656) {

    const a = 1 + rngInt(rng, 100000);
    const m = n + a + 1 + rngInt(rng, 100000);
    if ((n + a) % m - a === n) {
      return paren(bin("-", bin("%", num(n + a), num(m)), num(a)));
    }
  }
  if (form === 1) {
    const a = n + 1 + rngInt(rng, 100000);
    return paren(bin("-", num(a), num(a - n)));
  }
  const d = 7 + rngInt(rng, 91);
  const q = Math.floor(n / d);
  const rem = n - q * d;
  const a = 1000 + rngInt(rng, 90000);
  const core = rem === 0
    ? bin("*", num(q), num(d))
    : bin("+", bin("*", num(q), num(d)), num(rem));
  return paren(bin("-", bin("+", core, num(a)), num(a)));
}

function splitInteger(n, rng) {
  const core = splitIntegerCore(n, rng);
  if (n < 1000 || n > 9007199254440991) return core;
  const form = rngInt(rng, 3);
  const a = 1000 + rngInt(rng, 90000);
  if (form === 0) {
    const m = n + a + 1 + rngInt(rng, 90000);
    return paren(bin("-", bin("%", bin("+", core, num(a)), num(m)), num(a)));
  }
  if (form === 1) {
    return paren(bin("-", bin("+", core, splitIntegerCore(a, rng)), num(a)));
  }
  return paren(bin("+", bin("-", core, num(a)), splitIntegerCore(a, rng)));
}

const KEYWORDS = new Set([
  "and", "break", "continue", "do", "else", "elseif", "end",
  "export", "false", "for", "function", "goto", "if", "in",
  "local", "nil", "not", "or", "repeat", "return", "then",
  "true", "type", "typeof", "until", "while",
]);
function shortName(rng, used) {
  const start = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
  const part = start + "0123456789";
  for (;;) {
    let name = start[rngInt(rng, start.length)];
    const len = 1 + rngInt(rng, 2);
    for (let i = 0; i < len; i++) name += part[rngInt(rng, part.length)];
    if (!used.has(name) && !KEYWORDS.has(name)) {
      used.add(name);
      return name;
    }
  }
}

function makeAnchors(ast, rng) {
  if (!Array.isArray(ast.body)) return [];
  let topLocals = 0;
  for (const stmt of ast.body) {
    if (stmt.type === "LocalStatement") topLocals += stmt.vars.length;
    else if (stmt.type === "LocalFunctionStatement") topLocals += 1;
  }

  if (topLocals > 180) return [];
  const used = collectNames(ast);
  const anchors = [];
  for (let i = 0; i < 3; i++) {
    const name = shortName(rng, used);
    const seed = 1000 + rngInt(rng, 999000);
    const mul = 33 + 2 * rngInt(rng, 240);
    const coef = 7 + rngInt(rng, 991);
    const add = rngInt(rng, 10000);
    const mod = 900001 + rngInt(rng, 99999);
    const iter = 61 + rngInt(rng, 113);
    let s = seed;
    for (let j = 1; j <= iter; j++) s = (s * mul + j * coef + add) % mod;
    const value = 10000 + (s % 90000);
    const stmt = {
      type: "LocalStatement",
      vars: [{ name }],
      values: [{
        type: "CallExpression",
        callee: paren({
          type: "FunctionExpression",
          params: [],
          body: [
            { type: "LocalStatement", vars: [{ name: "s" }], values: [num(seed)], loc: LOC },
            {
              type: "ForNumericStatement",
              var: id("i"), start: num(1), end: num(iter),
              body: [{
                type: "AssignmentStatement",
                vars: [id("s")],
                values: [bin("%",
                  bin("+", bin("+", bin("*", id("s"), num(mul)),
                    bin("*", id("i"), num(coef))), num(add)),
                  num(mod))],
                loc: LOC,
              }],
              loc: LOC,
            },
            {
              type: "ReturnStatement",
              values: [bin("+", num(10000), bin("%", id("s"), num(90000)))],
              loc: LOC,
            },
          ],
          loc: LOC,
        }),
        args: [],
        loc: LOC,
      }],
      loc: LOC,
    };
    anchors.push({ name, value, stmt });
  }
  return anchors;
}

function anchorExpr(n, anchors, rng) {
  if (!anchors || anchors.length === 0 || n > 9007199253740991) {
    return splitInteger(n, rng);
  }
  const a = anchors[rngInt(rng, anchors.length)];
  const p = 2 + rngInt(rng, 4);

  const bucket = 10 ** Math.max(3, Math.ceil(Math.log10(n + 1)));
  const m = bucket + 7 + rngInt(rng, 2 * bucket);
  if (rngInt(rng, 2) === 0) {
    const q = 1 + rngInt(rng, 2);
    const c = n + p * a.value + q * m;
    if (Number.isSafeInteger(c)) {
      return paren(bin("%",
        bin("-", num(c), bin("*", num(p), id(a.name))), num(m)));
    }
  } else {
    const q = Math.floor((p * a.value) / m) + 1 + rngInt(rng, 2);
    const c = n - p * a.value + q * m;
    if (c > 0 && Number.isSafeInteger(c)) {
      return paren(bin("%",
        bin("+", num(c), bin("*", num(p), id(a.name))), num(m)));
    }
  }

  const b = anchors[rngInt(rng, anchors.length)];
  const q = 2 + rngInt(rng, 4);
  const c = n + p * a.value - q * b.value;
  if (Number.isSafeInteger(c) && c > 0) {
    return paren(bin("+",
      bin("-", num(c), bin("*", num(p), id(a.name))),
      bin("*", num(q), id(b.name))));
  }
  return splitInteger(n, rng);
}

function splitFloat(raw, rng, anchors, cold) {
  const m = /^(\d[\d_]*)?\.(\d[\d_]*)$/.exec(raw);
  if (!m) return null;
  const intPart = (m[1] || "0").replace(/_/g, "");
  let fracPart = m[2].replace(/_/g, "");

  fracPart = fracPart.replace(/0+$/, "");
  if (fracPart === "") return null;
  let k = fracPart.length;
  if (k > 22) return null;
  let numerator = Number(intPart + fracPart);

  if (!Number.isSafeInteger(numerator) || numerator === 0 ||
      numerator > 9007199254640991) return null;

  while (numerator < 1000 && k < 22 && numerator * 10 < 9007199254740992) {
    numerator *= 10;
    k++;
  }
  const original = Number(raw.replace(/_/g, ""));
  if (numerator / 10 ** k !== original) return null;

  let denominatorValue = 10 ** k;
  const factors = [3, 7, 9, 11, 13, 17, 19, 21, 27, 31];
  for (let t = 0; t < 4; t++) {
    const f = factors[rngInt(rng, factors.length)];
    if (numerator * f <= 4503599627370496 &&
        Number.isSafeInteger(denominatorValue * f) &&
        denominatorValue * f <= 4503599627370496 &&
        (numerator * f) / (denominatorValue * f) === original) {
      numerator *= f;
      denominatorValue *= f;
      break;
    }
  }
  const encode = (v) => (cold && anchors && anchors.length > 0
    ? anchorExpr(v, anchors, rng)
    : splitInteger(v, rng));
  const denominator = Number.isSafeInteger(denominatorValue) &&
      denominatorValue >= 2 && denominatorValue <= 9007199254440991
    ? encode(denominatorValue)
    : num("1" + "0".repeat(k));
  return paren(bin("/", encode(numerator), denominator));
}

function splitNumbers(node, rng, ctx) {
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const replaced = splitNumbers(node[i], rng, ctx);
      if (replaced) node[i] = replaced;
    }
    return null;
  }
  if (!node || typeof node !== "object") return null;
  const kind = node.type;
  if (kind === "NumberLiteral") {
    const raw = String(node.raw !== undefined ? node.raw : node.value);
    const cold = ctx.loopDepth === 0;
    if (/^(0[xX][0-9a-fA-F_]+|\d[\d_]*)$/.test(raw)) {
      const n = Number(raw.replace(/_/g, ""));
      if (!Number.isSafeInteger(n) || n < 2 || n > 9007199254440991) return null;
      return cold && ctx.anchors.length > 0
        ? anchorExpr(n, ctx.anchors, rng)
        : splitInteger(n, rng);
    }
    return splitFloat(raw, rng, ctx.anchors, cold);
  }

  if (kind === "TypeofType") {
    const replaced = splitNumbers(node.expression, rng, ctx);
    if (replaced) node.expression = replaced;
    return null;
  }
  if (typeof kind === "string" && kind.endsWith("Type")) return null;

  if (kind === "IndexExpression" && node.index &&
      node.index.type === "NumberLiteral") {
    const replaced = splitNumbers(node.object, rng, ctx);
    if (replaced) node.object = replaced;
    return null;
  }
  const hot = { anchors: ctx.anchors, loopDepth: ctx.loopDepth + 1 };
  const coldCtx = ctx;
  const visit = (child, c) => {
    const replaced = splitNumbers(child, rng, c);
    return replaced || child;
  };
  if (kind === "ForNumericStatement") {
    node.start = visit(node.start, coldCtx);
    node.end = visit(node.end, coldCtx);
    if (node.step) node.step = visit(node.step, coldCtx);
    node.body = visit(node.body, hot);
    return null;
  }
  if (kind === "ForInStatement") {
    node.iter = visit(node.iter, coldCtx);
    node.body = visit(node.body, hot);
    return null;
  }
  if (kind === "WhileStatement" || kind === "RepeatStatement") {
    node.condition = visit(node.condition, hot);
    node.body = visit(node.body, hot);
    return null;
  }
  for (const key of Object.keys(node)) {
    if (key === "loc") continue;
    const replaced = splitNumbers(node[key], rng, ctx);
    if (replaced) node[key] = replaced;
  }
  return null;
}

function isPure(node) {
  if (!node || typeof node !== "object") return false;
  switch (node.type) {
    case "Identifier":
    case "NumberLiteral":
    case "StringLiteral":
    case "BooleanLiteral":
    case "NilLiteral":
      return true;
    case "ParenExpression":
      return isPure(node.expression);
    case "IndexExpression":

      return node.object.type === "Identifier" &&
        node.index.type === "NumberLiteral";
    case "UnaryExpression":
      return (node.operator === "-" || node.operator === "not") &&
        isPure(node.argument);
    case "TableConstructor":
      return node.fields.every((f) =>
        (f.kind !== "index" || isPure(f.index)) && isPure(f.value));
    case "FunctionExpression":
      return true;
    case "BinaryExpression":

      return ["==", "~=", "<", "<=", ">", ">=", "and", "or",
        "+", "-", "*", "%", "^"].includes(node.operator) &&
        isPure(node.left) && isPure(node.right);
    default:
      return false;
  }
}

function isBooleanValued(node) {
  if (!node || typeof node !== "object") return false;
  switch (node.type) {
    case "BooleanLiteral":
      return true;
    case "ParenExpression":
      return isBooleanValued(node.expression);
    case "UnaryExpression":
      return node.operator === "not";
    case "BinaryExpression":
      if (["==", "~=", "<", "<=", ">", ">="].includes(node.operator)) return true;
      if (node.operator === "and" || node.operator === "or") {
        return isBooleanValued(node.left) && isBooleanValued(node.right);
      }
      return false;
    default:
      return false;
  }
}

const FLIP_OP = { "<": ">", "<=": ">=", ">": "<", ">=": "<=" };

function stirExpressions(node, rng) {
  if (Array.isArray(node)) {
    for (const item of node) stirExpressions(item, rng);
    return;
  }
  if (!node || typeof node !== "object") return;
  const kind = node.type;
  if (typeof kind === "string" && kind.endsWith("Type") && kind !== "TypeofType") return;

  if (kind === "IfStatement" &&
      (!node.elseifClauses || node.elseifClauses.length === 0) &&
      Array.isArray(node.elseBody) && node.elseBody.length > 0 &&
      rngInt(rng, 2) === 0) {
    const thenBody = node.thenBody;
    node.thenBody = node.elseBody;
    node.elseBody = thenBody;
    node.condition = {
      type: "UnaryExpression", operator: "not",
      argument: paren(node.condition), loc: LOC,
    };
  }

  if (kind === "BinaryExpression" && FLIP_OP[node.operator] &&
      isPure(node.left) && isPure(node.right) && rngInt(rng, 2) === 0) {
    const left = node.left;
    node.left = node.right;
    node.right = left;
    node.operator = FLIP_OP[node.operator];
  }

  if (kind === "BinaryExpression" &&
      (node.operator === "==" || node.operator === "~=") &&
      isPure(node.left) && isPure(node.right) && rngInt(rng, 2) === 0) {
    const left = node.left;
    node.left = node.right;
    node.right = left;
  }

  if (kind === "BinaryExpression" &&
      (node.operator === "and" || node.operator === "or") &&
      isBooleanValued(node.left) && isBooleanValued(node.right) &&
      isPure(node.left) && isPure(node.right) && rngInt(rng, 2) === 0) {
    const left = node.left;
    node.left = node.right;
    node.right = left;
  }
  for (const key of Object.keys(node)) {
    if (key === "loc") continue;
    stirExpressions(node[key], rng);
  }
}

function collectIdents(node, out) {
  if (Array.isArray(node)) {
    for (const item of node) collectIdents(item, out);
    return;
  }
  if (!node || typeof node !== "object") return;
  if (node.type === "Identifier" && typeof node.name === "string") out.add(node.name);
  for (const key of Object.keys(node)) {
    if (key === "loc") continue;
    collectIdents(node[key], out);
  }
}

function flattenChunk(ast, rng, anchors) {
  if (!Array.isArray(ast.body)) return false;

  const anchorNames = new Set((anchors || []).map((a) => a.name));
  let prefixCount = 0;
  while (prefixCount < ast.body.length &&
      ast.body[prefixCount].type === "LocalStatement" &&
      ast.body[prefixCount].vars.length === 1 &&
      anchorNames.has(ast.body[prefixCount].vars[0].name)) {
    prefixCount++;
  }
  const prefix = ast.body.slice(0, prefixCount);
  const body = ast.body.slice(prefixCount);
  if (body.length < 8) return false;

  const topLocals = [];
  const seen = new Set();
  const declIndex = new Map();
  for (let i = 0; i < body.length; i++) {
    const stmt = body[i];
    if (stmt.type === "TypeStatement" || stmt.type === "ExportTypeStatement" ||
        stmt.type === "TypeFunctionStatement" || stmt.type === "ExportTypeFunctionStatement") {
      return false;
    }
    const names = stmt.type === "LocalStatement"
      ? stmt.vars.map((v) => v.name)
      : stmt.type === "LocalFunctionStatement" ? [stmt.name] : [];
    for (const name of names) {
      if (typeof name !== "string" || seen.has(name)) return false;
      seen.add(name);
      topLocals.push(name);
      declIndex.set(name, i);
    }
  }

  if (topLocals.length > 170) return false;

  for (let i = 0; i < body.length; i++) {
    const refs = new Set();
    collectIdents(body[i], refs);
    for (const name of refs) {
      const at = declIndex.get(name);
      if (at !== undefined && at >= i && body[i].type !== "LocalFunctionStatement") {
        return false;
      }
      if (at !== undefined && at > i) return false;
    }
  }

  const groups = [];
  const fine = body.length <= 600;
  for (let i = 0; i < body.length;) {
    const size = fine ? 2 + rngInt(rng, 4) : 4 + rngInt(rng, 7);
    groups.push(body.slice(i, i + size));
    i += size;
  }
  if (groups.length < 3) return false;

  const used = collectNames(ast);
  const stateName = shortName(rng, used);

  const states = new Set();
  const stateOf = groups.map(() => {
    let v;
    do { v = 1000 + rngInt(rng, 900000); } while (states.has(v));
    states.add(v);
    return v;
  });
  let terminal;
  do { terminal = 1000 + rngInt(rng, 900000); } while (states.has(terminal));

  const splitState = (v) => {

    if (anchors && anchors.length > 0) return anchorExpr(v, anchors, rng);
    const a = 1 + rngInt(rng, 50000);
    const form = rngInt(rng, 3);
    if (form === 0) return bin("-", num(v + a), num(a));
    if (form === 1) return bin("+", num(a), num(v - a));

    const m = v + a + 1 + rngInt(rng, 50000);
    return paren(bin("-", bin("%", num(v + a), num(m)), num(a)));
  };

  const branches = groups.map((group, gi) => {
    const next = gi + 1 < groups.length ? stateOf[gi + 1] : terminal;
    const stmts = [];
    let hasReturn = false;
    for (const stmt of group) {
      if (stmt.type === "LocalStatement") {
        if (stmt.values && stmt.values.length > 0) {
          stmts.push({
            type: "AssignmentStatement",
            vars: stmt.vars.map((v) => id(v.name)),
            values: stmt.values,
            loc: LOC,
          });
        }

      } else if (stmt.type === "LocalFunctionStatement") {
        stmts.push({
          type: "AssignmentStatement",
          vars: [id(stmt.name)],
          values: [{
            type: "FunctionExpression",
            params: stmt.params,
            body: stmt.body,
            generics: stmt.generics,
            returnType: stmt.returnType,
            attributes: stmt.attributes,
            loc: LOC,
          }],
          loc: LOC,
        });
      } else {
        stmts.push(stmt);

        if (stmt.type === "ReturnStatement") { hasReturn = true; break; }
      }
    }
    if (!hasReturn) stmts.push({
      type: "AssignmentStatement",
      vars: [id(stateName)],
      values: [splitState(next)],
      loc: LOC,
    });
    return { state: stateOf[gi], stmts };
  });

  const dummyCount = Math.min(24, Math.max(1, Math.floor(groups.length / 8)));
  for (let d = 0; d < dummyCount; d++) {
    let v;
    do { v = 1000 + rngInt(rng, 900000); } while (states.has(v) || v === terminal);
    states.add(v);
    const target = stateOf[rngInt(rng, stateOf.length)];
    branches.push({
      state: v,
      stmts: [{
        type: "AssignmentStatement",
        vars: [id(stateName)],
        values: [splitState(target)],
        loc: LOC,
      }],
    });
  }

  const order = branches.map((_, i) => i);
  for (let i = order.length - 1; i > 0; i--) {
    const j = rngInt(rng, i + 1);
    [order[i], order[j]] = [order[j], order[i]];
  }

  let dispatch = null;
  for (let k = order.length - 1; k >= 0; k--) {
    const branch = branches[order[k]];
    const clause = {
      condition: bin("==", id(stateName), splitState(branch.state)),
      body: branch.stmts,
      loc: LOC,
    };
    if (dispatch === null) {
      dispatch = {
        type: "IfStatement",
        condition: clause.condition,
        thenBody: clause.body,
        elseifClauses: [],
        elseBody: [{ type: "BreakStatement", loc: LOC }],
        loc: LOC,
      };
    } else {
      dispatch.elseifClauses.unshift(clause);
    }
  }

  const newBody = [];
  if (topLocals.length > 0) {
    newBody.push({
      type: "LocalStatement",
      vars: topLocals.map((name) => ({ name })),
      values: [],
      loc: LOC,
    });
  }
  newBody.push({
    type: "LocalStatement",
    vars: [{ name: stateName }],
    values: [splitState(stateOf[0])],
    loc: LOC,
  });
  newBody.push({
    type: "WhileStatement",
    condition: { type: "BooleanLiteral", value: true, loc: LOC },
    body: [dispatch],
    loc: LOC,
  });
  ast.body = [...prefix, ...newBody];
  return true;
}

export function perfHarden(ast) {
  const rng = makeRng(undefined);
  stirExpressions(ast, rng);
  const anchors = makeAnchors(ast, rng);
  splitNumbers(ast, rng, { anchors, loopDepth: 0 });
  if (anchors.length > 0 && Array.isArray(ast.body)) {

    ast.body.unshift(...anchors.map((a) => a.stmt));
  }
  flattenChunk(ast, rng, anchors);
  return ast;
}
