export const RegOp = {
  NOP: 0, LOADK: 1, LOADNIL: 2, LOADBOOL: 3, MOVE: 4, GETGLOBAL: 5,
  SETGLOBAL: 6, GETTABLE: 7, SETTABLE: 8, NEWTABLE: 9, ADD: 10, SUB: 11,
  MUL: 12, DIV: 13, MOD: 14, POW: 15, IDIV: 16, UNM: 17, NOT: 18, LEN: 19,
  CONCAT: 20, JMP: 21, EQ: 22, LT: 23, LE: 24, TEST: 25, TESTSET: 26,
  CALL: 27, TAILCALL: 28, RETURN: 29, FORPREP: 30, FORLOOP: 31,
  TFORLOOP: 32, SETLIST: 33, CLOSURE: 34, VARARG: 35, SELF: 36,
  GETUPVAL: 37, SETUPVAL: 38, CLOSEUPVAL: 39, PCALL: 40, XPCALL: 41,
  ITERPREP: 42, LOADKX: 43, EXTRAARG: 44,
  FUSED_TEST_JMP: 45, FUSED_EQ_JMP: 46, FUSED_LT_JMP: 47, FUSED_LE_JMP: 48,
  FUSED_TESTSET_JMP: 49, FUSED_GGET: 50, FUSED_LOADKK: 51, FUSED_MOVE_MOVE: 52,
  FUSED_SELF_CALL: 53, FUSED_GGET_CALL: 54, FUSED_LOADK_RET: 55,
  FUSED_MOVE_RET: 56, FUSED_LOADK_MOVE: 57, FUSED_GETTABLE_MOVE: 58,
  FUSED_ADD_MOVE: 59, FUSED_SUB_MOVE: 60, FUSED_MUL_MOVE: 61,
  FUSED_DIV_MOVE: 62, FUSED_MOD_MOVE: 63, FUSED_POW_MOVE: 64,
  FUSED_IDIV_MOVE: 65, FUSED_UNM_MOVE: 66, FUSED_NOT_MOVE: 67,
  FUSED_LEN_MOVE: 68, FUSED_GETTABLE_GETTABLE: 69,
  FUSED_SETTABLE_SETTABLE: 70, FUSED_MUL_ADD: 71,

  GETCELL: 72, SETCELL: 73,
  FUSED_GETUPVAL_MOVE: 74, FUSED_GETCELL_MOVE: 75, FUSED_CALL_MOVE: 76,
  FUSED_MUL_EQ_JMP: 77,

  GETTABLE_K: 78, SETTABLE_KR: 79, SETTABLE_KK: 80,
  ADD_K: 81, SUB_K: 82, MUL_K: 83, DIV_K: 84, MOD_K: 85, POW_K: 86,
  IDIV_K: 87, EQ_K: 88, LT_K: 89, LE_K: 90,

  FUSED_MOVE_CALL: 91, FUSED_GETUPVAL_CALL: 92, FUSED_GETCELL_CALL: 93,
  FUSED_GETTABLE_CALL: 94, FUSED_BINOP_RET: 95,
  FUSED_GETTABLE_BINOP: 96, FUSED_GETUPVAL_BINOP: 97,
  FUSED_GETCELL_BINOP: 98, FUSED_BINOP_BINOP: 99,
  FUSED_GGET_TABLE_CALL: 100, FUSED_MOVE_SELF_CALL: 101,
  FUSED_BINOP_FORLOOP: 102, FUSED_BINOP_JMP: 103, FUSED_MOVE_JMP: 104,
  FUSED_SETTABLE_JMP: 105, FUSED_CALL_JMP: 106,
  FUSED_NEWTABLE_SETTABLE: 107,
};
export const REG_OPCODE_COUNT = 108;
export const RK_OFFSET = 4096;

export function parseNumberLiteral(value) {
  const s = String(value).replace(/_/g, "");
  let m;
  if ((m = s.match(/^0[xX]([0-9a-fA-F]+)(?:\.([0-9a-fA-F]*))?(?:[pP]([+-]?\d+))?$/))) {
    let v = parseInt(m[1], 16);
    if (m[2]) {
      let frac = 0, scale = 1;
      for (const ch of m[2]) { scale /= 16; frac += parseInt(ch, 16) * scale; }
      v += frac;
    }
    if (m[3]) v *= Math.pow(2, parseInt(m[3], 10));
    return v;
  }
  if ((m = s.match(/^0[bB]([01]+)$/))) return parseInt(m[1], 2);
  const v = Number(s);
  return Number.isNaN(v) ? 0 : v;
}

function analyzeCaptures(ast) {
  const captured = new WeakSet();

  const childScope = (parent) => ({ parent, vars: new Map() });
  function analyzeBlock(stmts, scope, depth) {
    const inner = childScope(scope);
    for (const stmt of stmts || []) analyzeStmt(stmt, inner, depth);
  }
  function ref(name, scope, depth) {
    for (let sc = scope; sc; sc = sc.parent) {
      const decl = sc.vars.get(name);
      if (decl) {
        if (decl.depth < depth) captured.add(decl.key);
        return;
      }
    }
  }
  function analyzeType(t, scope, depth) {
    if (!t || typeof t !== "object") return;
    if (t.type === "TypeofType") analyzeExpr(t.expression, scope, depth);
    for (const k of Object.keys(t)) {
      if (k === "loc" || k === "expression") continue;
      const v = t[k];
      if (Array.isArray(v)) for (const item of v) analyzeType(item, scope, depth);
      else if (v && typeof v === "object") analyzeType(v, scope, depth);
    }
  }
  function analyzeFunction(node, scope, depth, isMethod) {
    const inner = childScope(scope);
    if (isMethod) inner.vars.set("self", { key: node, depth: depth + 1 });
    for (const p of node.params || []) {
      if (p.typeAnnotation) analyzeType(p.typeAnnotation, scope, depth);
      if (p.variadic || p.name === "...") continue;
      inner.vars.set(p.name, { key: p, depth: depth + 1 });
    }
    if (node.returnType) analyzeType(node.returnType, scope, depth);
    analyzeBlock(node.body, inner, depth + 1);
  }
  function analyzeExpr(node, scope, depth) {
    if (!node || typeof node !== "object") return;
    switch (node.type) {
      case "Identifier": ref(node.name, scope, depth); return;
      case "FunctionExpression": analyzeFunction(node, scope, depth, false); return;
      case "TableConstructor":
        for (const f of node.fields) {
          if (f.kind === "index") analyzeExpr(f.index, scope, depth);
          analyzeExpr(f.value, scope, depth);
        }
        return;
      case "StringInterpolation":
        for (const part of node.parts) if (typeof part !== "string") analyzeExpr(part, scope, depth);
        return;
      case "TypeAssertion":
        analyzeExpr(node.expression, scope, depth);
        analyzeType(node.assertedType, scope, depth);
        return;
      default:
        for (const k of Object.keys(node)) {
          if (k === "loc") continue;
          const v = node[k];
          if (Array.isArray(v)) for (const item of v) analyzeExpr(item, scope, depth);
          else if (v && typeof v === "object" && typeof v.type === "string") analyzeExpr(v, scope, depth);
        }
        return;
    }
  }
  function analyzeVar(node, scope, depth) {
    if (node.type === "Identifier") ref(node.name, scope, depth);
    else analyzeExpr(node, scope, depth);
  }
  function analyzeStmt(node, scope, depth) {
    switch (node.type) {
      case "AssignmentStatement":
        for (const v of node.values) analyzeExpr(v, scope, depth);
        for (const v of node.vars) analyzeVar(v, scope, depth);
        return;
      case "CompoundAssignmentStatement":
        analyzeVar(node.var, scope, depth);
        analyzeExpr(node.value, scope, depth);
        return;
      case "FunctionCallStatement": analyzeExpr(node.call, scope, depth); return;
      case "DoStatement": analyzeBlock(node.body, scope, depth); return;
      case "WhileStatement":
        analyzeExpr(node.condition, scope, depth);
        analyzeBlock(node.body, scope, depth);
        return;
      case "RepeatStatement": {
        const inner = childScope(scope);
        for (const s of node.body || []) analyzeStmt(s, inner, depth);
        analyzeExpr(node.condition, inner, depth);
        return;
      }
      case "IfStatement":
        analyzeExpr(node.condition, scope, depth);
        analyzeBlock(node.thenBody, scope, depth);
        for (const c of node.elseifClauses || []) {
          analyzeExpr(c.condition, scope, depth);
          analyzeBlock(c.body, scope, depth);
        }
        if (node.elseBody) analyzeBlock(node.elseBody, scope, depth);
        return;
      case "ForNumericStatement": {
        analyzeExpr(node.start, scope, depth);
        analyzeExpr(node.end, scope, depth);
        if (node.step) analyzeExpr(node.step, scope, depth);
        const inner = childScope(scope);
        inner.vars.set(node.var.name, { key: node.var, depth });
        analyzeBlock(node.body, inner, depth);
        return;
      }
      case "ForInStatement": {
        for (const e of node.iter) analyzeExpr(e, scope, depth);
        const inner = childScope(scope);
        for (const v of node.vars) inner.vars.set(v.name, { key: v, depth });
        analyzeBlock(node.body, inner, depth);
        return;
      }
      case "FunctionStatement":
        analyzeVar(node.name.base, scope, depth);
        analyzeFunction(node, scope, depth, !!node.name.method);
        return;
      case "LocalFunctionStatement":
        scope.vars.set(node.name, { key: node, depth });
        analyzeFunction(node, scope, depth, false);
        return;
      case "LocalStatement": {
        for (const v of node.values || []) analyzeExpr(v, scope, depth);
        for (const v of node.vars) {
          if (v.type) analyzeType(v.type, scope, depth);
          scope.vars.set(v.name, { key: v, depth });
        }
        return;
      }
      case "TypeStatement":
      case "ExportTypeStatement":
        analyzeType(node.value, scope, depth);
        return;
      case "TypeFunctionStatement":
      case "ExportTypeFunctionStatement":
        analyzeFunction(node, scope, depth, false);
        return;
      case "ReturnStatement":
        for (const v of node.values || []) analyzeExpr(v, scope, depth);
        return;
      default:
        return;
    }
  }
  analyzeBlock(ast.body, { parent: null, vars: new Map() }, 0);
  return captured;
}

function isBooleanValued(node) {
  while (node && (node.type === "ParenExpression" || node.type === "TypeAssertion")) {
    node = node.expression;
  }
  if (!node) return false;
  if (node.type === "BooleanLiteral") return true;
  if (node.type === "UnaryExpression" && node.operator === "not") return true;
  if (node.type === "BinaryExpression") {
    if (["==", "~=", "<", ">", "<=", ">="].includes(node.operator)) return true;
    if (node.operator === "and" || node.operator === "or") {
      return isBooleanValued(node.left) && isBooleanValued(node.right);
    }
  }
  return false;
}

function directAssignSafe(node) {
  switch (node.type) {
    case "NilLiteral": case "BooleanLiteral": case "NumberLiteral":
    case "StringLiteral": case "Identifier": case "VarargExpression":
    case "UnaryExpression": case "IndexExpression": case "MemberExpression":
    case "CallExpression": case "MethodCallExpression":
    case "FunctionExpression": case "StringInterpolation":
      return true;
    case "ParenExpression": case "TypeAssertion":
      return directAssignSafe(node.expression);
    case "BinaryExpression":
      return node.operator !== "and" && node.operator !== "or";
    default:
      return false;
  }
}

class FuncCtx {
  constructor(parent, captured) {
    this.parent = parent;
    this.captured = captured;
    this.K = [];
    this.kIndex = new Map();
    this.code = [];
    this.protos = [];
    this.upvalues = [];
    this.upvalueByName = new Map();
    this.scopes = [];
    this.used = new Set();
    this.maxRegs = 0;
    this.nParams = 0;
    this.isVararg = false;
    this.usesVararg = false;
    this.loops = [];
  }

  emit(op, A = 0, B = 0, C = 0) {
    if (op === RegOp.VARARG) this.usesVararg = true;
    this.code.push(op, A, B, C);
    return this.code.length / 4 - 1;
  }
  pc() { return this.code.length / 4; }
  patchC(idx, value) { this.code[idx * 4 + 3] = value; }
  patchJumpToHere(idx) {
    if (Array.isArray(idx)) { for (const i of idx) this.patchJumpToHere(i); return; }
    this.patchC(idx, this.pc() - (idx + 1));
  }

  constIndex(value) {
    const key = value === null ? "null" : typeof value + ":" + String(value);
    let idx = this.kIndex.get(key);
    if (idx === undefined) {
      idx = this.K.length;
      this.K.push(value);
      this.kIndex.set(key, idx);
    }
    return idx;
  }

  alloc() {
    let r = 0;
    while (this.used.has(r)) r++;
    this.used.add(r);
    if (r + 1 > this.maxRegs) this.maxRegs = r + 1;
    return r;
  }

  allocBlock(n, counted = n) {
    let base = 0;
    for (;;) {
      let ok = true;
      for (let i = 0; i < n; i++) if (this.used.has(base + i)) { ok = false; break; }
      if (ok) break;
      base++;
    }
    for (let i = 0; i < n; i++) this.used.add(base + i);
    if (base + counted > this.maxRegs) this.maxRegs = base + counted;
    return base;
  }
  free(r) { this.used.delete(r); }
  freeBlock(base, n) { for (let i = 0; i < n; i++) this.used.delete(base + i); }
  reserve(r) {
    this.used.add(r);
    if (r + 1 > this.maxRegs) this.maxRegs = r + 1;
  }

  pushScope() { this.scopes.push(new Map()); }
  popScope() {
    const scope = this.scopes.pop();
    for (const binding of scope.values()) this.free(binding.reg);
  }
  declare(name, reg, captured) {
    const binding = { name, reg, captured: !!captured };
    this.scopes[this.scopes.length - 1].set(name, binding);
    return binding;
  }
  lookupLocal(name) {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const b = this.scopes[i].get(name);
      if (b) return b;
    }
    return null;
  }

  resolve(name) {
    const local = this.lookupLocal(name);
    if (local) return { kind: "local", binding: local };
    if (this.parent) {
      const parentRes = this.parent.resolveForUpvalue(name);
      if (parentRes) {
        let idx = this.upvalueByName.get(name);
        if (idx === undefined) {
          idx = this.upvalues.length;
          this.upvalues.push(parentRes);
          this.upvalueByName.set(name, idx);
        }
        return { kind: "upvalue", index: idx };
      }
    }
    return { kind: "global" };
  }
  resolveForUpvalue(name) {
    const local = this.lookupLocal(name);
    if (local) return [0, local.reg];
    if (this.parent) {
      const parentRes = this.parent.resolveForUpvalue(name);
      if (parentRes) {
        let idx = this.upvalueByName.get(name);
        if (idx === undefined) {
          idx = this.upvalues.length;
          this.upvalues.push(parentRes);
          this.upvalueByName.set(name, idx);
        }
        return [1, idx];
      }
    }
    return null;
  }

  loadName(name, target) {
    const res = this.resolve(name);
    if (res.kind === "local") {
      if (res.binding.captured) {
        this.emit(RegOp.GETCELL, target, res.binding.reg, 0);
      } else if (target !== res.binding.reg) {
        this.emit(RegOp.MOVE, target, res.binding.reg, 0);
      }
    } else if (res.kind === "upvalue") {

      this.emit(RegOp.GETUPVAL, target, res.index, 0);
    } else {
      this.emit(RegOp.GETGLOBAL, target, this.constIndex(name), 0);
    }
  }
  storeName(name, valueReg) {
    const res = this.resolve(name);
    if (res.kind === "local") {
      if (res.binding.captured) {
        this.emit(RegOp.SETCELL, res.binding.reg, valueReg, 0);
      } else if (valueReg !== res.binding.reg) {
        this.emit(RegOp.MOVE, res.binding.reg, valueReg, 0);
      }
    } else if (res.kind === "upvalue") {
      this.emit(RegOp.SETUPVAL, valueReg, res.index, 0);
    } else {
      this.emit(RegOp.SETGLOBAL, valueReg, this.constIndex(name), 0);
    }
  }

  rkOperand(node) {
    switch (node.type) {
      case "NumberLiteral":
        return RK_OFFSET + this.constIndex(parseNumberLiteral(node.value));
      case "StringLiteral":
        return RK_OFFSET + this.constIndex(node.value);
      case "BooleanLiteral":
        return RK_OFFSET + this.constIndex(node.value);
      case "NilLiteral":
        return RK_OFFSET + this.constIndex(null);
      default:
        return null;
    }
  }

  exprRK(node) {
    const rk = this.rkOperand(node);
    if (rk !== null) return { rk };
    if (node.type === "Identifier") {
      const binding = this.lookupLocal(node.name);
      if (binding && !binding.captured) return { rk: binding.reg, reg: binding.reg };
    }
    const reg = this.alloc();
    this.compileExpr(node, reg);
    return { rk: reg, reg, temp: true };
  }

  objectReg(node) {
    if (node.type === "Identifier") {
      const binding = this.lookupLocal(node.name);
      if (binding && !binding.captured) return { reg: binding.reg, temp: false };
    }
    const reg = this.alloc();
    this.compileExpr(node, reg);
    return { reg, temp: true };
  }
  freeRK(o) { if (o.temp) this.free(o.reg); }

  compileExprListToBase(values, base, wantCount, openEnded = false) {
    let open = false;
    for (let i = 0; i < values.length; i++) {
      const isLast = i === values.length - 1;
      const isMulti = values[i].type === "CallExpression" ||
        values[i].type === "MethodCallExpression" ||
        values[i].type === "VarargExpression";
      if (isLast && isMulti) {
        if (openEnded) {
          const n = this.compileMultiAt(values[i], base + i);
          if (n < 0) open = true;
        } else {
          const want = Math.max(wantCount - i, 0);
          if (values[i].type === "VarargExpression") {
            this.emit(RegOp.VARARG, base + i, want + 1, 0);
          } else if (want === 0) {
            const tmp = this.alloc();
            this.compileCallToBase(values[i], tmp, -1);
            this.free(tmp);
          } else {
            this.compileCallToBase(values[i], base + i, want);
          }
        }
      } else {
        this.compileExpr(values[i], base + i);
      }
    }
    if (!open) {
      const lastMulti = values.length > 0 &&
        (values[values.length - 1].type === "CallExpression" ||
         values[values.length - 1].type === "MethodCallExpression" ||
         values[values.length - 1].type === "VarargExpression");
      if (!lastMulti) {
        for (let j = values.length; j < wantCount; j++) this.emit(RegOp.LOADNIL, base + j, 1, 0);
      }
    }
    return open;
  }

  compileMulti(node, base) {
    if (node.type === "VarargExpression") {
      this.emit(RegOp.VARARG, base, 0, 0);
      return -1;
    }
    if (node.type === "CallExpression" || node.type === "MethodCallExpression") {
      return this.compileMultiAt(node, base);
    }
    this.compileExpr(node, base);
    return 1;
  }

  deferrableCallee(node) {
    if (node.type !== "CallExpression" || node.callee.type !== "Identifier") {
      return false;
    }
    const binding = this.lookupLocal(node.callee.name);
    return !!binding && !binding.captured;
  }

  compileCallToBase(node, resultBase, nResults) {
    const isMethod = node.type === "MethodCallExpression";
    const argCount = node.args.length + (isMethod ? 1 : 0);
    const base = this.allocBlock(argCount + 64, argCount + 1);
    const deferCallee = this.deferrableCallee(node);
    if (isMethod) {

      this.compileExpr(node.object, base + 1);
    } else if (!deferCallee) {
      this.compileExpr(node.callee, base);
    }
    const argsBase = base + 1 + (isMethod ? 1 : 0);
    let open = false;
    for (let i = 0; i < node.args.length; i++) {
      const isLast = i === node.args.length - 1;
      if (isLast && (node.args[i].type === "CallExpression" ||
                     node.args[i].type === "MethodCallExpression" ||
                     node.args[i].type === "VarargExpression")) {
        const n = this.compileMulti(node.args[i], argsBase + i);
        if (n < 0) open = true;
      } else {
        this.compileExpr(node.args[i], argsBase + i);
      }
    }
    if (deferCallee) this.compileExpr(node.callee, base);
    if (isMethod) {
      this.emit(RegOp.SELF, base, base + 1, RK_OFFSET + this.constIndex(node.method));
    }
    const nargs = open ? 0 : argCount + 1;
    this.emit(RegOp.CALL, base, nargs, nResults === 0 ? 0 : nResults + 1);

    const moveCount = nResults <= 0 ? 0 : nResults;
    if (resultBase !== base) {
      if (nResults === 0) {

        throw new Error("internal: open call result must stay at base");
      }
      for (let i = 0; i < moveCount; i++) {
        if (resultBase + i !== base + i) this.emit(RegOp.MOVE, resultBase + i, base + i, 0);
      }
    }
    this.freeBlock(base, argCount + 64);
    return base;
  }

  compileExpr(node, target) {
    switch (node.type) {
      case "NilLiteral":
        this.emit(RegOp.LOADNIL, target, 1, 0);
        return;
      case "BooleanLiteral":
        this.emit(RegOp.LOADBOOL, target, node.value ? 1 : 0, 0);
        return;
      case "NumberLiteral":
        this.emit(RegOp.LOADK, target, this.constIndex(parseNumberLiteral(node.value)), 0);
        return;
      case "StringLiteral":
        this.emit(RegOp.LOADK, target, this.constIndex(node.value), 0);
        return;
      case "Identifier":
        this.loadName(node.name, target);
        return;
      case "VarargExpression":
        this.emit(RegOp.VARARG, target, 2, 0);
        return;
      case "ParenExpression":
        this.compileExpr(node.expression, target);
        return;
      case "TypeAssertion":
        this.compileExpr(node.expression, target);
        return;
      case "UnaryExpression": {
        if (node.operator === "~") {
          this.compileHelperCall("_bn4p8hw3", [node.argument], target);
          return;
        }
        const op = node.operator === "-" ? RegOp.UNM
          : node.operator === "not" ? RegOp.NOT
          : node.operator === "#" ? RegOp.LEN : null;
        if (op === null) throw new Error("compile: unknown unary " + node.operator);
        const a = this.exprRK(node.argument);

        let reg = a.reg;
        if (a.rk >= RK_OFFSET) {
          reg = this.alloc();
          this.compileExpr(node.argument, reg);
          this.emit(op, target, reg, 0);
          this.free(reg);
        } else {
          this.emit(op, target, reg, 0);
          this.freeRK(a);
        }
        return;
      }
      case "BinaryExpression":
        this.compileBinary(node, target);
        return;
      case "CallExpression":
      case "MethodCallExpression":
        this.compileCallToBase(node, target, 1);
        return;
      case "IndexExpression": {
        const obj = this.objectReg(node.object);
        const key = this.exprRK(node.index);
        this.emit(RegOp.GETTABLE, target, obj.reg, key.rk);
        this.freeRK(key);
        if (obj.temp) this.free(obj.reg);
        return;
      }
      case "MemberExpression": {
        const obj = this.objectReg(node.object);
        this.emit(RegOp.GETTABLE, target, obj.reg, RK_OFFSET + this.constIndex(node.property));
        if (obj.temp) this.free(obj.reg);
        return;
      }
      case "TableConstructor":
        this.compileTable(node, target);
        return;
      case "FunctionExpression": {
        const proto = compileFunction(this, node, false);
        const protoIdx = this.protos.length;
        this.protos.push(proto);
        this.emit(RegOp.CLOSURE, target, protoIdx, 0);
        return;
      }
      case "IfElseExpression": {
        const endJumps = [];
        const compileBranch = (cond, value, next) => {
          const jumpElse = this.compileConditionJumpFalse(cond);
          this.compileExpr(value, target);
          endJumps.push(this.emit(RegOp.JMP, 0, 0, 0));
          this.patchJumpToHere(jumpElse);
          next();
        };
        const clauses = node.elseifClauses || [];
        const step = (i) => {
          if (i < clauses.length) {
            compileBranch(clauses[i].condition, clauses[i].value, () => step(i + 1));
          } else {
            this.compileExpr(node.elseExp, target);
          }
        };
        compileBranch(node.condition, node.thenExp, () => step(0));
        for (const j of endJumps) this.patchJumpToHere(j);
        return;
      }
      case "StringInterpolation": {
        const parts = node.parts;
        if (parts.length === 0) {
          this.emit(RegOp.LOADK, target, this.constIndex(""), 0);
          return;
        }
        const base = this.allocBlock(parts.length);
        parts.forEach((part, i) => {
          if (typeof part === "string") {
            this.emit(RegOp.LOADK, base + i, this.constIndex(part), 0);
          } else if (part.type === "StringLiteral") {
            this.compileExpr(part, base + i);
          } else {
            this.compileHelperCall("_ts5q8mw3", [part], base + i);
          }
        });
        if (parts.length === 1) {
          if (target !== base) this.emit(RegOp.MOVE, target, base, 0);
        } else {
          this.emit(RegOp.CONCAT, target, base, base + parts.length - 1);
        }
        this.freeBlock(base, parts.length);
        return;
      }
      default:
        throw new Error("compile: unknown expression " + node.type);
    }
  }

  compileHelperCall(name, argNodes, target) {
    const base = this.allocBlock(argNodes.length + 1);
    this.emit(RegOp.GETGLOBAL, base, this.constIndex(name), 0);
    argNodes.forEach((a, i) => this.compileExpr(a, base + 1 + i));
    this.emit(RegOp.CALL, base, argNodes.length + 1, 2);
    if (target !== base) this.emit(RegOp.MOVE, target, base, 0);
    this.freeBlock(base, argNodes.length + 1);
  }

  compileBinary(node, target) {
    const op = node.operator;
    if (op === "and" || op === "or") {

      if (isBooleanValued(node.left)) {
        if (op === "and") {
          const jumpFalse = this.compileConditionJumpFalse(node.left);
          this.compileExpr(node.right, target);
          const jumpEnd = this.emit(RegOp.JMP, 0, 0, 0);
          this.patchJumpToHere(jumpFalse);
          this.emit(RegOp.LOADBOOL, target, 0, 0);
          this.patchJumpToHere(jumpEnd);
        } else {
          const jumpTrue = this.compileConditionJumpTrue(node.left);
          this.compileExpr(node.right, target);
          const jumpEnd = this.emit(RegOp.JMP, 0, 0, 0);
          this.patchJumpToHere(jumpTrue);
          this.emit(RegOp.LOADBOOL, target, 1, 0);
          this.patchJumpToHere(jumpEnd);
        }
        return;
      }
      this.compileExpr(node.left, target);

      this.emit(RegOp.TEST, target, op === "and" ? 1 : 0, 0);
      const jumpEnd = this.emit(RegOp.JMP, 0, 0, 0);
      this.compileExpr(node.right, target);
      this.patchJumpToHere(jumpEnd);
      return;
    }
    if (op === "..") {
      const operands = [];
      const collect = (n) => {
        if (n.type === "BinaryExpression" && n.operator === "..") {
          collect(n.left);
          collect(n.right);
        } else operands.push(n);
      };
      collect(node);
      const base = this.allocBlock(operands.length);
      operands.forEach((o, i) => this.compileExpr(o, base + i));
      this.emit(RegOp.CONCAT, target, base, base + operands.length - 1);
      this.freeBlock(base, operands.length);
      return;
    }
    const arith = {
      "+": RegOp.ADD, "-": RegOp.SUB, "*": RegOp.MUL, "/": RegOp.DIV,
      "%": RegOp.MOD, "^": RegOp.POW, "//": RegOp.IDIV,
    }[op];
    if (arith !== undefined) {
      const left = this.exprRK(node.left);
      const right = this.exprRK(node.right);
      this.emit(arith, target, left.rk, right.rk);
      this.freeRK(right);
      this.freeRK(left);
      return;
    }
    const bitwise = { "&": "_bq7x2kd9", "|": "_br3k9pw2", "~": "_bx9m4zq7", "<<": "_bs6w3kd8", ">>": "_bh2z9mq4" }[op];
    if (bitwise) {
      this.compileHelperCall(bitwise, [node.left, node.right], target);
      return;
    }

    const cmp = {
      "==": [RegOp.EQ, 0, false], "~=": [RegOp.EQ, 1, false],
      "<": [RegOp.LT, 0, false], ">": [RegOp.LT, 0, true],
      "<=": [RegOp.LE, 0, false], ">=": [RegOp.LE, 0, true],
    }[op];
    if (cmp) {
      const [cmpOp, flag, swap] = cmp;
      const left = this.exprRK(swap ? node.right : node.left);
      const right = this.exprRK(swap ? node.left : node.right);
      this.emit(cmpOp, flag, left.rk, right.rk);
      this.freeRK(right);
      this.freeRK(left);
      const jumpFalse = this.emit(RegOp.JMP, 0, 0, 0);
      this.emit(RegOp.LOADBOOL, target, 1, 1);
      this.patchJumpToHere(jumpFalse);
      this.emit(RegOp.LOADBOOL, target, 0, 0);
      return;
    }
    throw new Error("compile: unknown binary " + op);
  }

  compileConditionJumpFalse(cond) {
    return this.compileConditionJump(cond, false);
  }
  compileConditionJumpTrue(cond) {
    return this.compileConditionJump(cond, true);
  }
  compileConditionJump(cond, jumpOnTrue) {
    while (cond.type === "ParenExpression" || cond.type === "TypeAssertion") {
      cond = cond.type === "ParenExpression" ? cond.expression : cond.expression;
    }
    if (cond.type === "BinaryExpression") {
      if (cond.operator === "and") {
        if (!jumpOnTrue) {
          const j1 = this.compileConditionJump(cond.left, false);
          const j2 = this.compileConditionJump(cond.right, false);
          return [...j1, ...j2];
        }
        const jFalse = this.compileConditionJump(cond.left, false);
        const jTrue = this.compileConditionJump(cond.right, true);
        this.patchJumpToHere(jFalse);
        return jTrue;
      }
      if (cond.operator === "or") {
        if (jumpOnTrue) {
          const j1 = this.compileConditionJump(cond.left, true);
          const j2 = this.compileConditionJump(cond.right, true);
          return [...j1, ...j2];
        }
        const jTrue = this.compileConditionJump(cond.left, true);
        const jFalse = this.compileConditionJump(cond.right, false);
        this.patchJumpToHere(jTrue);
        return jFalse;
      }
      const cmp = {
        "==": [RegOp.EQ, 0, false], "~=": [RegOp.EQ, 1, false],
        "<": [RegOp.LT, 0, false], ">": [RegOp.LT, 0, true],
        "<=": [RegOp.LE, 0, false], ">=": [RegOp.LE, 0, true],
      }[cond.operator];
      if (cmp) {
        const [cmpOp, flag, swap] = cmp;
        const left = this.exprRK(swap ? cond.right : cond.left);
        const right = this.exprRK(swap ? cond.left : cond.right);

        this.emit(cmpOp, jumpOnTrue ? flag ^ 1 : flag, left.rk, right.rk);
        this.freeRK(right);
        this.freeRK(left);
        return [this.emit(RegOp.JMP, 0, 0, 0)];
      }
    }
    if (cond.type === "UnaryExpression" && cond.operator === "not") {
      return this.compileConditionJump(cond.argument, !jumpOnTrue);
    }
    if (cond.type === "Identifier") {
      const binding = this.lookupLocal(cond.name);
      if (binding && !binding.captured) {

        this.emit(RegOp.TEST, binding.reg, jumpOnTrue ? 0 : 1, 0);
        return [this.emit(RegOp.JMP, 0, 0, 0)];
      }
    }
    const reg = this.alloc();
    this.compileExpr(cond, reg);
    this.emit(RegOp.TEST, reg, jumpOnTrue ? 0 : 1, 0);
    this.free(reg);
    return [this.emit(RegOp.JMP, 0, 0, 0)];
  }

  compileTable(node, target) {

    const tableReg = target;
    const targetWasUsed = this.used.has(target);
    if (!targetWasUsed) this.reserve(target);

    const arrayFields = (node.fields || []).filter((f) => f.kind === "value").length;
    const capHint = arrayFields >= 2 ? arrayFields : 0;
    this.emit(RegOp.NEWTABLE, tableReg, capHint, 0);
    let arrayIndex = 1;
    let runStart = 1;
    let runRegs = null;
    let runCount = 0;
    let runCapacity = 0;
    const flushRun = () => {
      if (runCount > 0) {
        this.emit(RegOp.SETLIST, tableReg, runStart, runCount);
        this.emit(RegOp.EXTRAARG, runRegs, capHint, 0);
        this.freeBlock(runRegs, runCapacity);
        runRegs = null;
        runCount = 0;
        runCapacity = 0;
      }
    };
    const fields = node.fields;
    fields.forEach((field, fi) => {
      const isLast = fi === fields.length - 1;
      if (field.kind === "value") {
        if (isLast && (field.value.type === "CallExpression" ||
                       field.value.type === "MethodCallExpression" ||
                       field.value.type === "VarargExpression")) {
          flushRun();
          const base = this.allocBlock(64, 4);
          const n = this.compileMultiAt(field.value, base);
          this.emit(RegOp.SETLIST, tableReg, arrayIndex, n < 0 ? 0 : n);
          this.emit(RegOp.EXTRAARG, base, capHint, 0);
          this.freeBlock(base, 64);
          arrayIndex += n < 0 ? 0 : n;
          return;
        }
        if (runRegs === null) {

          runCapacity = fields.slice(fi).filter((f) => f.kind === "value").length;
          runRegs = this.allocBlock(runCapacity);
          runStart = arrayIndex;
          runCount = 0;
        }
        this.compileExpr(field.value, runRegs + runCount);
        runCount++;
        arrayIndex++;
        return;
      }
      flushRun();
      if (field.kind === "named") {
        const val = this.exprRK(field.value);
        this.emit(RegOp.SETTABLE, tableReg, RK_OFFSET + this.constIndex(field.name), val.rk);
        this.freeRK(val);
      } else {
        const key = this.exprRK(field.index);
        const val = this.exprRK(field.value);
        this.emit(RegOp.SETTABLE, tableReg, key.rk, val.rk);
        this.freeRK(val);
        this.freeRK(key);
      }
    });
    flushRun();
    if (!targetWasUsed) this.free(tableReg);
  }

  compileMultiAt(node, base) {
    if (node.type === "VarargExpression") {
      this.emit(RegOp.VARARG, base, 0, 0);
      return -1;
    }
    const isMethod = node.type === "MethodCallExpression";
    const argCount = node.args.length + (isMethod ? 1 : 0);
    const callBase = this.allocBlock(argCount + 64, argCount + 1);
    const deferCallee = this.deferrableCallee(node);
    if (isMethod) {
      this.compileExpr(node.object, callBase + 1);
    } else if (!deferCallee) {
      this.compileExpr(node.callee, callBase);
    }
    const argsBase = callBase + 1 + (isMethod ? 1 : 0);
    let open = false;
    node.args.forEach((arg, i) => {
      const isLast = i === node.args.length - 1;
      if (isLast && (arg.type === "CallExpression" || arg.type === "MethodCallExpression" || arg.type === "VarargExpression")) {
        const m = this.compileMultiAt(arg, argsBase + i);
        if (m < 0) open = true;
      } else {
        this.compileExpr(arg, argsBase + i);
      }
    });
    if (deferCallee) this.compileExpr(node.callee, callBase);
    if (isMethod) {
      this.emit(RegOp.SELF, callBase, callBase + 1, RK_OFFSET + this.constIndex(node.method));
    }
    this.emit(RegOp.CALL, callBase, open ? 0 : argCount + 1, 0);
    if (callBase !== base) {
      this.emit(RegOp.PCALL, base, callBase, 0);
    }
    this.freeBlock(callBase, argCount + 64);
    return -1;
  }

  compileTailCall(node) {
    const isMethod = node.type === "MethodCallExpression";
    const argCount = node.args.length + (isMethod ? 1 : 0);
    const base = this.allocBlock(argCount + 64, argCount + 1);
    const deferCallee = this.deferrableCallee(node);
    if (isMethod) {

      this.compileExpr(node.object, base + 1);
    } else if (!deferCallee) {
      this.compileExpr(node.callee, base);
    }
    const argsBase = base + 1 + (isMethod ? 1 : 0);
    let open = false;
    node.args.forEach((arg, i) => {
      const isLast = i === node.args.length - 1;
      if (isLast && (arg.type === "CallExpression" || arg.type === "MethodCallExpression" || arg.type === "VarargExpression")) {
        const n = this.compileMultiAt(arg, argsBase + i);
        if (n < 0) open = true;
      } else {
        this.compileExpr(arg, argsBase + i);
      }
    });
    if (deferCallee) this.compileExpr(node.callee, base);
    if (isMethod) {
      this.emit(RegOp.SELF, base, base + 1, RK_OFFSET + this.constIndex(node.method));
    }
    this.emit(RegOp.TAILCALL, base, open ? 0 : argCount + 1, 0);
    this.freeBlock(base, argCount + 64);
  }

  compileBlock(stmts) {
    this.pushScope();
    for (const stmt of stmts || []) this.compileStmt(stmt);
    this.popScope();
  }

  compileStmt(node) {
    switch (node.type) {
      case "AssignmentStatement": {

        if (node.vars.length === 1 && node.values.length === 1 &&
            node.vars[0].type === "Identifier") {
          const binding = this.lookupLocal(node.vars[0].name);
          if (binding && !binding.captured && directAssignSafe(node.values[0])) {
            this.compileExpr(node.values[0], binding.reg);
            return;
          }
        }
        const count = Math.max(node.vars.length, node.values.length, 1);
        const prepared = node.vars.map((v) => this.prepareTarget(v));
        const base = this.allocBlock(count);
        this.compileExprListToBase(node.values, base, node.vars.length);
        node.vars.forEach((v, i) => this.storePrepared(prepared[i], v, base + i));
        this.freeBlock(base, count);
        for (const p of prepared) this.freePrepared(p);
        return;
      }
      case "CompoundAssignmentStatement":
        this.compileCompound(node);
        return;
      case "FunctionCallStatement": {
        const tmp = this.alloc();
        this.compileCallToBase(node.call, tmp, -1);
        this.free(tmp);
        return;
      }
      case "DoStatement":
        this.compileBlock(node.body);
        return;
      case "WhileStatement": {
        const loopStart = this.pc();
        const jumpEnd = this.compileConditionJumpFalse(node.condition);
        this.loops.push({ breaks: [], continues: [], continueTarget: loopStart });
        this.compileBlock(node.body);
        const loop = this.loops.pop();
        this.emit(RegOp.JMP, 0, 0, loopStart - (this.pc() + 1));
        this.patchJumpToHere(jumpEnd);
        for (const b of loop.breaks) this.patchJumpToHere(b);
        return;
      }
      case "RepeatStatement": {
        const loopStart = this.pc();
        this.loops.push({ breaks: [], continues: [], continueTarget: null });
        this.pushScope();
        for (const s of node.body || []) this.compileStmt(s);
        const condStart = this.pc();
        const jumpBack = this.compileConditionJumpFalse(node.condition);

        for (const jb of jumpBack) this.patchC(jb, loopStart - (jb + 1));
        this.popScope();
        const loop = this.loops.pop();
        for (const c of loop.continues) this.patchC(c, condStart - (c + 1));
        for (const b of loop.breaks) this.patchJumpToHere(b);
        return;
      }
      case "IfStatement": {
        const endJumps = [];
        const jumpElse = this.compileConditionJumpFalse(node.condition);
        this.compileBlock(node.thenBody);
        endJumps.push(this.emit(RegOp.JMP, 0, 0, 0));
        this.patchJumpToHere(jumpElse);
        for (const clause of node.elseifClauses || []) {
          const j = this.compileConditionJumpFalse(clause.condition);
          this.compileBlock(clause.body);
          endJumps.push(this.emit(RegOp.JMP, 0, 0, 0));
          this.patchJumpToHere(j);
        }
        if (node.elseBody) this.compileBlock(node.elseBody);
        for (const j of endJumps) this.patchJumpToHere(j);
        return;
      }
      case "ForNumericStatement":
        this.compileForNumeric(node);
        return;
      case "ForInStatement":
        this.compileForIn(node);
        return;
      case "FunctionStatement": {
        const proto = compileFunction(this, node, !!node.name.method);
        const protoIdx = this.protos.length;
        this.protos.push(proto);
        if (!node.name.method && node.name.base.type === "Identifier") {
          const binding = this.lookupLocal(node.name.base.name);
          if (binding && !binding.captured) {
            this.emit(RegOp.CLOSURE, binding.reg, protoIdx, 0);
            return;
          }
        }
        const tmp = this.alloc();
        this.emit(RegOp.CLOSURE, tmp, protoIdx, 0);
        if (node.name.method) {
          const target = {
            type: "MemberExpression", object: node.name.base, property: node.name.method,
          };
          this.storeVar(target, tmp);
        } else {
          this.storeVar(node.name.base, tmp);
        }
        this.free(tmp);
        return;
      }
      case "LocalFunctionStatement": {
        const reg = this.alloc();
        const isCaptured = this.captured.has(node);
        const binding = this.declare(node.name, reg, isCaptured);
        if (isCaptured) this.emit(RegOp.NEWTABLE, reg, 0, 0);
        const proto = compileFunction(this, node, false);
        const protoIdx = this.protos.length;
        this.protos.push(proto);
        if (isCaptured) {
          const tmp = this.alloc();
          this.emit(RegOp.CLOSURE, tmp, protoIdx, 0);
          this.emit(RegOp.SETCELL, reg, tmp, 0);
          this.free(tmp);
        } else {
          this.emit(RegOp.CLOSURE, reg, protoIdx, 0);
        }
        void binding;
        return;
      }
      case "LocalStatement": {
        const values = node.values || [];
        const count = Math.max(node.vars.length, values.length, 1);
        const base = this.allocBlock(count);
        if (values.length) this.compileExprListToBase(values, base, node.vars.length);
        else for (let i = 0; i < node.vars.length; i++) this.emit(RegOp.LOADNIL, base + i, 1, 0);
        if (!node.vars.some((v) => this.captured.has(v))) {

          node.vars.forEach((v, i) => this.declare(v.name, base + i, false));
          for (let i = node.vars.length; i < count; i++) this.free(base + i);
          return;
        }
        node.vars.forEach((v, i) => {
          const reg = this.alloc();
          const isCaptured = this.captured.has(v);
          this.declare(v.name, reg, isCaptured);
          if (isCaptured) {
            this.emit(RegOp.NEWTABLE, reg, 0, 0);
            this.emit(RegOp.SETCELL, reg, base + i, 0);
          } else {
            this.emit(RegOp.MOVE, reg, base + i, 0);
          }
        });
        this.freeBlock(base, count);
        return;
      }
      case "TypeStatement":
      case "ExportTypeStatement":
      case "TypeFunctionStatement":
      case "ExportTypeFunctionStatement":
        return;
      case "ReturnStatement": {
        const values = node.values || [];
        if (values.length === 1 &&
            (values[0].type === "CallExpression" || values[0].type === "MethodCallExpression")) {
          this.compileTailCall(values[0]);
          return;
        }
        if (values.length === 0) {
          this.emit(RegOp.RETURN, 0, 1, 0);
          return;
        }
        const base = this.allocBlock(values.length + 64, values.length + 1);
        const open = this.compileExprListToBase(values, base, values.length, true);
        this.emit(RegOp.RETURN, base, open ? 0 : values.length + 1, 0);
        this.freeBlock(base, values.length + 64);
        return;
      }
      case "BreakStatement": {
        const loop = this.loops[this.loops.length - 1];
        const idx = this.emit(RegOp.JMP, 0, 0, 0);
        if (loop) loop.breaks.push(idx);
        return;
      }
      case "ContinueStatement": {
        const loop = this.loops[this.loops.length - 1];
        if (loop && loop.continueTarget !== null && loop.continueTarget !== undefined) {
          this.emit(RegOp.JMP, 0, 0, loop.continueTarget - (this.pc() + 1));
        } else {
          const idx = this.emit(RegOp.JMP, 0, 0, 0);
          if (loop) loop.continues.push(idx);
        }
        return;
      }
      default:
        throw new Error("compile: unknown statement " + node.type);
    }
  }

  prepareTarget(node) {
    if (node.type === "Identifier") return { kind: "name" };
    if (node.type === "MemberExpression") {
      const obj = this.alloc();
      this.compileExpr(node.object, obj);
      return { kind: "table", obj, keyRk: RK_OFFSET + this.constIndex(node.property), keyTemp: null };
    }
    if (node.type === "IndexExpression") {
      const obj = this.alloc();
      this.compileExpr(node.object, obj);
      const key = this.exprRK(node.index);
      if (!key.temp && key.rk < RK_OFFSET) {

        const tmp = this.alloc();
        this.emit(RegOp.MOVE, tmp, key.rk, 0);
        return { kind: "table", obj, keyRk: tmp, keyTemp: { rk: tmp, reg: tmp, temp: true } };
      }
      return { kind: "table", obj, keyRk: key.rk, keyTemp: key };
    }
    throw new Error("compile: invalid assignment target " + node.type);
  }
  storePrepared(prepared, node, valueReg) {
    if (prepared.kind === "name") {
      this.storeName(node.name, valueReg);
    } else {
      this.emit(RegOp.SETTABLE, prepared.obj, prepared.keyRk, valueReg);
    }
  }
  freePrepared(prepared) {
    if (prepared.kind === "table") {
      if (prepared.keyTemp) this.freeRK(prepared.keyTemp);
      this.free(prepared.obj);
    }
  }

  storeVar(node, valueReg) {
    if (node.type === "Identifier") {
      this.storeName(node.name, valueReg);
      return;
    }
    if (node.type === "MemberExpression") {
      const obj = this.alloc();
      this.compileExpr(node.object, obj);
      this.emit(RegOp.SETTABLE, obj, RK_OFFSET + this.constIndex(node.property), valueReg);
      this.free(obj);
      return;
    }
    if (node.type === "IndexExpression") {
      const obj = this.alloc();
      this.compileExpr(node.object, obj);
      const key = this.exprRK(node.index);
      this.emit(RegOp.SETTABLE, obj, key.rk, valueReg);
      this.freeRK(key);
      this.free(obj);
      return;
    }
    throw new Error("compile: invalid assignment target " + node.type);
  }

  compileCompound(node) {
    const opMap = {
      "+=": "+", "-=": "-", "*=": "*", "/=": "/", "//=": "//",
      "%=": "%", "^=": "^", "..=": "..",
    };
    const binOp = opMap[node.operator];
    if (!binOp) throw new Error("compile: unknown compound " + node.operator);
    if (node.var.type === "Identifier") {
      const binding = this.lookupLocal(node.var.name);
      if (binding && !binding.captured) {

        this.compileBinary({ type: "BinaryExpression", operator: binOp, left: { type: "Identifier", name: "\0cur" }, right: node.value }, binding.reg, binding.reg);
        return;
      }
      const current = this.alloc();
      this.loadName(node.var.name, current);
      this.compileBinary({ type: "BinaryExpression", operator: binOp, left: { type: "Identifier", name: "\0cur" }, right: node.value }, current, current);
      this.storeName(node.var.name, current);
      this.free(current);
      return;
    }
    const current = this.alloc();

    const obj = this.alloc();
    this.compileExpr(node.var.object, obj);
    let keyRk;
    let keyTemp = null;
    if (node.var.type === "MemberExpression") {
      keyRk = RK_OFFSET + this.constIndex(node.var.property);
    } else {
      const key = this.exprRK(node.var.index);
      keyRk = key.rk;
      keyTemp = key;
    }
    this.emit(RegOp.GETTABLE, current, obj, keyRk);
    this.compileBinary({ type: "BinaryExpression", operator: binOp, left: { type: "Identifier", name: "\0cur" }, right: node.value }, current, current);
    this.emit(RegOp.SETTABLE, obj, keyRk, current);
    if (keyTemp) this.freeRK(keyTemp);
    this.free(obj);
    this.free(current);
  }

  compileForNumeric(node) {
    const base = this.allocBlock(4);
    this.compileExpr(node.start, base);
    this.compileExpr(node.end, base + 1);
    if (node.step) this.compileExpr(node.step, base + 2);
    else this.emit(RegOp.LOADK, base + 2, this.constIndex(1), 0);
    const jumpEnd = this.emit(RegOp.FORPREP, base, 0, 0);
    const loopStart = this.pc();
    this.pushScope();
    const isCaptured = this.captured.has(node.var);
    if (isCaptured) {
      const varReg = this.alloc();
      this.declare(node.var.name, varReg, true);
      this.emit(RegOp.NEWTABLE, varReg, 0, 0);
      this.emit(RegOp.SETCELL, varReg, base + 3, 0);
    } else {

      this.reserve(base + 3);
      this.declare(node.var.name, base + 3, false);
    }
    this.loops.push({ breaks: [], continues: [], continueTarget: null });
    for (const s of node.body || []) this.compileStmt(s);
    const loop = this.loops.pop();
    const forLoopIdx = this.pc();
    for (const c of loop.continues) this.patchC(c, forLoopIdx - (c + 1));
    this.emit(RegOp.FORLOOP, base, 0, loopStart - (this.pc() + 1));
    this.patchC(jumpEnd, forLoopIdx - (jumpEnd + 1));
    for (const b of loop.breaks) this.patchJumpToHere(b);
    this.popScope();
    this.freeBlock(base, 4);
  }

  compileForIn(node) {
    const nvars = node.vars.length;
    const base = this.allocBlock(3 + nvars);

    if (node.iter.length === 1 &&
        (node.iter[0].type === "CallExpression" || node.iter[0].type === "MethodCallExpression" ||
         node.iter[0].type === "VarargExpression")) {
      if (node.iter[0].type === "VarargExpression") {
        this.emit(RegOp.VARARG, base, 4, 0);
      } else {
        this.compileCallToBase(node.iter[0], base, 3);
      }
    } else {
      this.compileExprListToBase(node.iter, base, 3);
    }
    this.emit(RegOp.ITERPREP, base, 0, 0);
    const loopStart = this.pc();
    const jumpEnd = this.emit(RegOp.TFORLOOP, base, nvars, 0);
    this.pushScope();
    node.vars.forEach((v, i) => {
      const isCaptured = this.captured.has(v);
      if (isCaptured) {
        const reg = this.alloc();
        this.declare(v.name, reg, true);
        this.emit(RegOp.NEWTABLE, reg, 0, 0);
        this.emit(RegOp.SETCELL, reg, base + 3 + i, 0);
      } else {
        this.reserve(base + 3 + i);
        this.declare(v.name, base + 3 + i, false);
      }
    });
    this.loops.push({ breaks: [], continues: [], continueTarget: loopStart });
    for (const s of node.body || []) this.compileStmt(s);
    const loop = this.loops.pop();
    this.emit(RegOp.JMP, 0, 0, loopStart - (this.pc() + 1));
    this.patchJumpToHere(jumpEnd);
    for (const b of loop.breaks) this.patchJumpToHere(b);

    this.popScope();
    this.freeBlock(base, 3 + nvars);
  }

  finish() {
    this.emit(RegOp.RETURN, 0, 1, 0);
    return {
      K: this.K,
      code: this.code,
      nInstructions: this.code.length / 4,

      maxRegs: Math.min(Math.max(this.maxRegs, this.nParams), 128),
      nParams: this.nParams,
      isVararg: this.isVararg,
      usesVararg: this.usesVararg,
      protos: this.protos,
      upvalues: this.upvalues,
    };
  }
}

const origCompileBinary = FuncCtx.prototype.compileBinary;
FuncCtx.prototype.compileBinary = function (node, target, leftRegOverride) {
  if (leftRegOverride !== undefined && node.left && node.left.name === "\0cur") {
    const arith = {
      "+": RegOp.ADD, "-": RegOp.SUB, "*": RegOp.MUL, "/": RegOp.DIV,
      "%": RegOp.MOD, "^": RegOp.POW, "//": RegOp.IDIV,
    }[node.operator];
    if (arith !== undefined) {
      const right = this.exprRK(node.right);
      this.emit(arith, target, leftRegOverride, right.rk);
      this.freeRK(right);
      return;
    }
    if (node.operator === "..") {
      const base = this.allocBlock(2);
      this.emit(RegOp.MOVE, base, leftRegOverride, 0);
      this.compileExpr(node.right, base + 1);
      this.emit(RegOp.CONCAT, target, base, base + 1);
      this.freeBlock(base, 2);
      return;
    }
  }
  return origCompileBinary.call(this, node, target);
};

function compileFunction(parentCtx, node, isMethod) {
  const ctx = new FuncCtx(parentCtx, parentCtx.captured);
  const params = [];
  if (isMethod) params.push({ name: "self", key: node });
  for (const p of node.params || []) {
    if (p.variadic || p.name === "...") ctx.isVararg = true;
    else params.push({ name: p.name, key: p });
  }
  ctx.nParams = params.length;
  ctx.pushScope();
  params.forEach((p, i) => {
    ctx.reserve(i);
    const isCaptured = ctx.captured.has(p.key);
    ctx.declare(p.name, i, isCaptured);
  });

  params.forEach((p, i) => {
    if (ctx.captured.has(p.key)) {
      const tmp = ctx.alloc();
      ctx.emit(RegOp.NEWTABLE, tmp, 0, 0);
      ctx.emit(RegOp.SETCELL, tmp, i, 0);
      ctx.emit(RegOp.MOVE, i, tmp, 0);
      ctx.free(tmp);
    }
  });
  for (const stmt of node.body || []) ctx.compileStmt(stmt);
  ctx.popScope();
  return ctx.finish();
}

export function regCompile(ast) {
  const captured = analyzeCaptures(ast);
  const ctx = new FuncCtx(null, captured);
  ctx.isVararg = true;
  ctx.nParams = 0;
  ctx.pushScope();
  for (const stmt of ast.body || []) ctx.compileStmt(stmt);
  ctx.popScope();
  return ctx.finish();
}
