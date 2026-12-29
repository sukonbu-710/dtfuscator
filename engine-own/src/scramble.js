import { cloneAst, makeRng, rngInt } from "./ast-util.js";

const LOC = { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: 0, offset: 0 } };
const num = (n) => ({ type: "NumberLiteral", value: String(n), raw: String(n), loc: LOC });
const bin = (operator, left, right) => ({ type: "BinaryExpression", operator, left, right, loc: LOC });
const paren = (expression) => ({ type: "ParenExpression", expression, loc: LOC });

export function scrambleControlFlow(ast, options = {}) {
  const out = options.inPlace ? ast : cloneAst(ast);
  if (options.enabled === false) return out;
  const rng = makeRng(options.seed);

  function opaqueTrue() {
    const form = rngInt(rng, 6);
    const a = 3 + rngInt(rng, 40);
    const b = 3 + rngInt(rng, 40);
    switch (form) {
      case 0: return paren(bin("==", bin("*", num(a), num(a)), num(a * a)));
      case 1: return paren(bin("==", bin("+", num(a), num(b)), bin("+", num(b), num(a))));
      case 2: return paren(bin("==", bin("%", bin("*", num(a), num(a)), num(a)), num(0)));
      case 3: return paren(bin("<", num(a), num(a + 1)));
      case 4: return paren(bin("==", bin("-", bin("+", num(a), num(b)), num(b)), num(a)));
      default: return paren(bin("==", bin("*", num(a), num(b)), num(a * b)));
    }
  }

  function wrapCondition(node) {
    if (rngInt(rng, 2) === 0) {
      node.condition = bin("and", opaqueTrue(), node.condition);
      processExpr(node.condition.right);
    } else {
      node.condition = bin("and", node.condition, opaqueTrue());
      processExpr(node.condition.left);
    }
  }

  function processBlock(stmts) {
    if (!stmts) return stmts;
    for (const stmt of stmts) processStmt(stmt);
    return stmts;
  }

  function processExpr(node) {
    if (!node || typeof node !== "object") return;
    if (node.type === "FunctionExpression") {
      node.body = processBlock(node.body);
      return;
    }
    if (node.type === "IfElseExpression") {

      wrapCondition(node);
      processExpr(node.thenExp);
      for (const c of node.elseifClauses || []) {
        wrapCondition(c);
        processExpr(c.value);
      }
      processExpr(node.elseExp);
      return;
    }
    for (const k of Object.keys(node)) {
      if (k === "loc") continue;
      const v = node[k];
      if (Array.isArray(v)) for (const item of v) processExpr(item);
      else if (v && typeof v === "object") processExpr(v);
    }
  }

  function processStmt(node) {
    switch (node.type) {
      case "IfStatement":
        wrapCondition(node);
        node.thenBody = processBlock(node.thenBody);
        for (const c of node.elseifClauses || []) {
          wrapCondition(c);
          c.body = processBlock(c.body);
        }
        if (node.elseBody) node.elseBody = processBlock(node.elseBody);
        return;
      case "WhileStatement":
        wrapCondition(node);
        node.body = processBlock(node.body);
        return;
      case "RepeatStatement":
        node.body = processBlock(node.body);
        processExpr(node.condition);
        return;
      case "DoStatement":
      case "ForNumericStatement":
      case "ForInStatement":
        node.body = processBlock(node.body);
        return;
      case "FunctionStatement":
      case "LocalFunctionStatement":
        node.body = processBlock(node.body);
        return;
      case "TypeFunctionStatement":
      case "ExportTypeFunctionStatement":
        return;
      default:

        for (const k of Object.keys(node)) {
          if (k === "loc") continue;
          const v = node[k];
          if (Array.isArray(v)) for (const item of v) processExpr(item);
          else if (v && typeof v === "object") processExpr(v);
        }
        return;
    }
  }

  out.body = processBlock(out.body);
  return out;
}
