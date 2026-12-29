import { RegOp } from "./reg-compile.js";
import { runNativeOp, nativeOpVerified, markNativeOp } from "./native.js";

const NAME_POOL_2 = [];
const NAME_POOL_3 = [];
{
  const letters = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ";
  const tail = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  for (const c of letters) NAME_POOL_2.push("_" + c);
  for (const c of letters) for (const d of tail) NAME_POOL_3.push("_" + c + d);
}
function hardenRuntimeText(code, rng, frameMap, vmcMap) {
  const lines = code.split("\n").filter((l) => !l.trimStart().startsWith("--"));
  code = lines.join("\n");
  const shuffleSlots = (fields) => {
    const slots = fields.map((_, i) => i + 1);
    for (let i = slots.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [slots[i], slots[j]] = [slots[j], slots[i]];
    }
    const map = {};
    fields.forEach((f, i) => { map[f] = slots[i]; });
    return map;
  };
  const protoMap = shuffleSlots([
    "K", "Kdec", "cOp", "cA", "cB", "cC", "nParams", "maxRegs",
    "usesVararg", "childIds", "upvalues", "regionMode", "splitIndex",
    "minB", "minC", "cipherMod", "_mod", "_s0", "_k0", "_k1", "_k2",
    "hash", "nIns", "_frame", "id", "children", "isVararg", "_s1", "_s2",
    "encHash", "_dseed", "_kchk", "_dtab", "_deo", "_dinv", "_pre",
    "_busy", "_preBusy",
    "_segOff", "_segLen", "_segIdx", "_segHash", "_nk", "_kFill", "_reach",
  ]);
  const entryMap = shuffleSlots(["tag", "raw", "len"]);
  const fieldMap = { ...entryMap, ...protoMap };

  const segments = [];
  let buf = "", i = 0, inStr = null;
  while (i < code.length) {
    const ch = code[i];
    if (inStr) {
      buf += ch;
      if (ch === "\\") { buf += code[i + 1] || ""; i += 2; continue; }
      if (ch === inStr) { segments.push([buf, true]); buf = ""; inStr = null; }
      i++;
    } else if (ch === '"' || ch === "'") {
      if (buf) segments.push([buf, false]);
      buf = ch; inStr = ch; i++;
    } else { buf += ch; i++; }
  }
  if (buf) segments.push([buf, !!inStr]);
  const renamePlain = new Set([
    "op", "st", "pc", "proto", "upvals", "varargs", "top", "R", "A", "B", "C",
    "Kdec", "cOp", "cA", "cB", "cC", "i", "j",
    "args", "nargs", "callerR", "base",
  ]);
  const keep = new Set(["_G", "__mode", "__iter", "__index"]);
  const renameMap = new Map();

  const existing = new Set();
  const freq = new Map();
  for (const [seg, isStr] of segments) {
    if (isStr) continue;
    for (const m of seg.matchAll(/(^|[^A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*)/g)) {
      const name = m[2];
      existing.add(name);
      if (keep.has(name) || name.startsWith("__")) continue;
      if (!renamePlain.has(name) && !name.startsWith("_")) continue;
      freq.set(name, (freq.get(name) || 0) + 1);
    }

    for (const m of seg.matchAll(/[.:]([A-Za-z_][A-Za-z0-9_]*)/g)) existing.add(m[1]);
  }
  const poolTotal = NAME_POOL_2.length + NAME_POOL_3.length;
  const usedGen = new Set();
  const genName = () => {

    for (let tries = 0; tries < poolTotal * 4; tries++) {
      const idx = Math.floor(rng() * poolTotal);
      const nm = idx < NAME_POOL_2.length
        ? NAME_POOL_2[idx]
        : NAME_POOL_3[idx - NAME_POOL_2.length];
      if (!existing.has(nm) && !usedGen.has(nm)) {
        usedGen.add(nm);
        return nm;
      }
    }
    throw new Error("runtime name pool exhausted");
  };

  const assignOrder = [...freq.keys()].sort((a, b) => freq.get(b) - freq.get(a));
  for (let i = assignOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [assignOrder[i], assignOrder[j]] = [assignOrder[j], assignOrder[i]];
  }
  for (const name of assignOrder) {
    renameMap.set(name, genName());
  }
  const renameOf = (name) => {
    if (keep.has(name) || name.startsWith("__")) return name;
    if (!renamePlain.has(name) && !name.startsWith("_")) return name;
    if (!renameMap.has(name)) renameMap.set(name, genName());
    return renameMap.get(name);
  };

  const tokenRe = /\.([A-Za-z_][A-Za-z0-9_]*)|([{,]\s*)(id|tag|raw|len)(\s*=)|(^|[^A-Za-z0-9_.:])(_fr|_vm)\[(\d+)\]|(^|[^A-Za-z0-9_.:])([A-Za-z_][A-Za-z0-9_]*)/g;
  const out = segments.map(([seg, isStr]) => {
    if (isStr) return seg;
    return seg.replace(tokenRe, (m, field, ctorPre, ctorKey, ctorPost, frPre, frvm, frIdx, pre, name) => {
      if (field !== undefined) {
        return fieldMap[field] !== undefined ? `[${fieldMap[field]}]` : m;
      }
      if (ctorKey !== undefined) return `${ctorPre}[${fieldMap[ctorKey]}]${ctorPost}`;
      if (frvm !== undefined) {
        const map = frvm === "_fr" ? frameMap : vmcMap;
        return `${frPre}${renameOf(frvm)}[${map[Number(frIdx)]}]`;
      }
      return pre + renameOf(name);
    });
  });
  return out.join("");
}

export function buildRuntime(params) {
  const {
    blob, blobLen, checksum, maskedKey, nonce, seed, opId,
    streamCipher, stringEncoding, executorGlobals, atMix,
    hasDeltaPad, diag, debugTrace, rng, opFreq, external,
    strictEnv, expectedChash, contextBound, fmt2, fmt3,
  } = params;

  const seedExpr = external ? "_seed" : "_sd0";
  const seedModExpr = `${seedExpr} % 1024`;

  const dispatchShape = Math.floor(rng() * 5);

  const dispMul = [1, 3, 5, 7][Math.floor(rng() * 4)];
  const dispAdd = Math.floor(rng() * 100000);
  const trampShape = Math.floor(rng() * 3);
  const poolStrategy = Math.floor(rng() * 3);
  const operandArith = rng() < 0.4;
  const tickCap = [32, 64, 128][Math.floor(rng() * 3)];
  const decoyCount = 16 + Math.floor(rng() * 25);
  const wrapProb = [0, 0.3, 0.45, 0.6][Math.floor(rng() * 4)];

  const shapeVar = Math.floor(rng() * 64);

  const usedNames = new Set();
  const name = (hint) => {
    for (;;) {
      let n = "_" + hint;
      const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
      for (let i = 0; i < 4; i++) n += chars[Math.floor(rng() * chars.length)];
      if (!usedNames.has(n)) { usedNames.add(n); return n; }
    }
  };
  const N = {};
  for (const hint of ["env", "genv", "getg", "setg", "sink", "delta", "pack", "unpack",
    "byte", "char", "sub", "concat", "floor", "bxor", "band", "lrot", "type", "tostr",
    "tonum", "pcall", "error", "select", "pairs", "ipairs", "next", "rawget",
    "blob", "key", "nonce", "plain", "protos", "run", "tick", "handlers", "constv",
    "rk", "reader", "pos", "data", "chacha", "lz", "b85", "fnv", "guard", "chash",
    "sinkc", "deltac", "exec", "rargs", "vmc", "pool", "noc", "gtk", "sdl", "dcl", "pgt", "rn0", "rn3", "gcache", "se"]) {
    N[hint] = name(hint.slice(0, 2));
  }

  const P = {};
  for (const hint of ["dn", "rs", "rm", "ch", "ev", "gv", "sl", "tl", "ml",
    "bl", "dl", "cl", "ol", "bo", "bn", "ls", "rs2", "ip", "gm", "sm",
    "tc", "tcl", "hg", "mx"]) {
    P[hint] = name(hint.slice(0, 2));
  }

  const diagLine = (msg) => (diag ? `_dg("${msg}")\n` : "");
  const diagPrelude = diag
    ? `local _dgT0 = os.clock()\nlocal _dgLast = _dgT0\nlocal function _dg(m) local _n = os.clock() print("[SKDIAG] " .. m .. " " .. string.format("%.3f", _n - _dgLast) .. " total " .. string.format("%.3f", _n - _dgT0)) _dgLast = _n end\n`
    : "";

  const constFast = (dst, idxExpr) =>
    `local ${dst}=Kdec[${idxExpr}+1] if ${dst}==${N.noc} then ${dst}=${N.constv}(proto,${idxExpr}) end`;
  const rkStmt = (dst, operand) =>
    `local ${dst} if ${operand}>=_rkB then ${dst}=Kdec[${operand}-_rkB+1] if ${dst}==${N.noc} then ${dst}=${N.constv}(proto,${operand}-_rkB) end else ${dst}=R[${operand}] end`;
  const binOp = (expr) => (shapeVar & 2)
    ? `${rkStmt("_c", "C")} ${rkStmt("_b", "B")} R[A]=${expr}`
    : `${rkStmt("_b", "B")} ${rkStmt("_c", "C")} R[A]=${expr}`;
  const binOpMove = (expr) => `${nextA("_t")} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} local _v=${expr} R[_t]=_v R[A]=_v`;

  const loadkBody = (shapeVar & 4)
    ? `R[A]=Kdec[B+1] if R[A]==${N.noc} then R[A]=${N.constv}(proto,B) end`
    : `${constFast("_v", "B")} R[A] = _v`;
  const cmpOp = (op) => `${rkStmt("_b", "B")} ${rkStmt("_c", "C")} if (_b${op}_c)~=(A~=0) then pc=pc+1 ${chk} end`;

  const EO = "_eox";
  const EO_FALLBACK = external ? "_eo" : String(opId[RegOp.EXTRAARG]);

  const chk = ``;
  const extraCntSrc = [
    "SETLIST", "FUSED_EQ_JMP", "FUSED_LT_JMP", "FUSED_LE_JMP",
    "FUSED_TESTSET_JMP", "FUSED_GGET", "FUSED_LOADKK", "FUSED_MOVE_MOVE",
    "FUSED_SELF_CALL", "FUSED_GGET_CALL", "FUSED_GETTABLE_MOVE",
    "FUSED_ADD_MOVE", "FUSED_SUB_MOVE", "FUSED_MUL_MOVE", "FUSED_DIV_MOVE",
    "FUSED_MOD_MOVE", "FUSED_POW_MOVE", "FUSED_IDIV_MOVE",
    "FUSED_GETTABLE_GETTABLE", "FUSED_SETTABLE_SETTABLE", "FUSED_MUL_ADD",
    "FUSED_CALL_MOVE", "FUSED_MUL_EQ_JMP", "FUSED_MOVE_CALL",
    "FUSED_GETUPVAL_CALL", "FUSED_GETCELL_CALL", "FUSED_GETTABLE_CALL",
    "FUSED_BINOP_RET", "FUSED_GETTABLE_BINOP", "FUSED_GETUPVAL_BINOP",
    "FUSED_GETCELL_BINOP", "FUSED_BINOP_BINOP", "FUSED_GGET_TABLE_CALL",
    "FUSED_MOVE_SELF_CALL", "FUSED_BINOP_FORLOOP", "FUSED_BINOP_JMP",
    "FUSED_SETTABLE_JMP", "FUSED_CALL_JMP",
  ].map((n) => `[${RegOp[n] + 1}]=${n === "FUSED_MUL_EQ_JMP" ? 2 : 1}`).join(",");
  const nextA = (dst) => `local ${dst}=cA[pc] pc=pc+1`;
  const nextC = (dst) => `local ${dst}=cC[pc] pc=pc+1`;
  const nextAB = (dstA, dstB) =>
    `local ${dstA}=cA[pc] local ${dstB}=cB[pc] pc=pc+1`;
  const nextABC = (dstA, dstB, dstC) =>
    `local ${dstA}=cA[pc] local ${dstB}=cB[pc] local ${dstC}=cC[pc] pc=pc+1`;

  const binopStmt = (dst, kind, b, c) =>
    `local ${dst} if ${kind}==0 then ${dst}=${b}+${c} elseif ${kind}==1 then ${dst}=${b}*${c} elseif ${kind}==2 then ${dst}=${b}-${c} elseif ${kind}==3 then ${dst}=${b}%${c} elseif ${kind}==4 then ${dst}=${b}/${c} elseif ${kind}==5 then ${dst}=${N.floor}(${b}/${c}) else ${dst}=${b}^${c} end`;

  const loadBinopTail = `
      local _k = _kind % 8
      local _x, _y
      if _kind >= 16 then _x, _y = _p, _p elseif _kind >= 8 then _x, _y = _d, _p else _x, _y = _p, _d end
      if _k == 7 then R[A] = _x[_y] else ${binopStmt("_v", "_k", "_x", "_y")} R[A] = _v end`;
  const arithK = (expr) => `${constFast("_c", "C")} R[A]=${expr}`;
  const cmpK = (op) => `${constFast("_c", "C")} if (R[B]${op}_c)~=(A~=0) then pc=pc+1 ${chk} end`;

  const tickSync = `${N.tick}=${N.tick}+${tickCap / 16} if ${N.tick}>=16384 then ${N.tick}=${N.tick}-16384 ${N.gtk}() end`;
  const tickBack = (off) =>
    `if ${off}<0 then ${N.tick}=${N.tick}+${tickCap / 16} if ${N.tick}>=16384 then ${N.tick}=${N.tick}-16384 ${N.gtk}() end end`;

  const poolThresh = [64, 96, 128][poolStrategy];
  const poolRelease =
    `if _mr <= ${poolThresh} and _poolN < 64 then _clearR(R) _poolN = _poolN + 1 ${N.pool}[_poolN] = R end`;

  const sizedCreate = (maxExpr) =>
    `if ${P.tc} ~= nil then local _cap = ${maxExpr} if _cap > 128 then _cap = 128 end _nR = ${P.tc}(_cap) else _nR = {} end`;
  const poolPop = (maxExpr) => poolStrategy === 1
    ? `local _nR if ${maxExpr} <= ${poolThresh} and _poolN > 0 then _nR = ${N.pool}[_poolN] ${N.pool}[_poolN] = nil _poolN = _poolN - 1 else ${sizedCreate(maxExpr)} end`
    : `local _nR if ${maxExpr} <= ${poolThresh} and _poolN > 0 then _nR = ${N.pool}[_poolN] ${N.pool}[_poolN] = nil _poolN = _poolN - 1 else _nR = {} end`;

  const globalGet = (nameExpr) =>
    `local _g = ${N.gcache}[${nameExpr}] if _g == nil then if ${N.genv} ~= nil then _g = ${N.genv}[${nameExpr}] end if _g == nil then _g = ${N.env}[${nameExpr}] end if _g == nil then _g = ${N.getg}(${nameExpr}) end if _g ~= nil and ${N.se} then ${N.gcache}[${nameExpr}] = _g end end`;

  const callBody = (bExpr, cExpr, inline = true) => {

    const fastShape = (b, c) => {
      const args = Array.from({ length: b - 1 }, (_, jj) => `R[A + ${jj + 1}]`).join(", ");
      const call = `R[A](${args})`;
      return c === 1 ? `${call} top = A - 1`
        : c === 2 ? `R[A] = ${call} top = A`
        : `R[A], R[A + 1] = ${call} top = A + 1`;
    };
    const fastGroup = (c, bs) =>
      `elseif _cc == ${c} and _cb >= 1 and _cb <= 4 then ` +
      bs.map((b, i) => `${i === 0 ? "if" : "elseif"} _cb == ${b} then ${fastShape(b, c)}`).join(" ") +
      ` else ${fastShape(bs[bs.length - 1], c)} end`;
    const fast = [fastGroup(2, [2, 3, 1, 4]), fastGroup(1, [2, 1, 3, 4]),
      fastGroup(3, [2, 3, 1, 4])].join("\n      ");
    return `
      ${inline ? `local _cb, _cc = ${bExpr}, ${cExpr}` : ""}
      local _vm = ${N.vmc}[R[A]]
      if _vm ~= nil and _cb ~= 0 and _cc >= 1 and _cc <= 3 then
        local _np = _vm[1]
        ${poolPop("_vm[5]")}
        local _na = _cb - 1
        local _npar = _vm[4]
        local _lim = _npar
        if _na < _lim then _lim = _na end
        if _lim == 1 then _nR[0] = R[A + 1]
        elseif _lim == 2 then _nR[0] = R[A + 1] _nR[1] = R[A + 2]
        elseif _lim == 3 then _nR[0] = R[A + 1] _nR[1] = R[A + 2] _nR[2] = R[A + 3]
        elseif _lim > 3 then for i = 1, _lim do _nR[i - 1] = R[A + i] end end
        local _nvar = _empty
        if _vm[3] then
          local _nv = _na - _npar
          if _nv < 0 then _nv = 0 end
          _nvar = { n = _nv }
          for i = 1, _nv do _nvar[i] = R[A + _npar + i] end
        end
        if _cc == 2 then R[A] = ${N.exec}(_np, _vm[2], _nR, _nvar, _npar - 1, _vm[6]) top = A
        elseif _cc == 1 then ${N.exec}(_np, _vm[2], _nR, _nvar, _npar - 1, _vm[6]) top = A - 1
        else R[A], R[A + 1] = ${N.exec}(_np, _vm[2], _nR, _nvar, _npar - 1, _vm[6]) top = A + 1 end
      ${inline ? fast : ""}
      else
        local _nargs
        if _cb == 0 then _nargs = top - A else _nargs = _cb - 1 end
        local _res
        if _vm ~= nil then
          _res = ${N.pack}(${N.rargs}(_vm[1], _vm[2], R, A, _nargs))
        else
          _res = ${N.pack}(R[A](${N.unpack}(R, A + 1, A + _nargs)))
        end
        if _cc == 0 then
          for i = 1, _res.n do R[A + i - 1] = _res[i] end
          top = A + _res.n - 1
        else
          local _nres = _cc - 1
          for i = 1, _nres do R[A + i - 1] = _res[i] end
          top = A + _nres - 1
        end
      end
      ${inline ? "" : "return top"}`;
  };

  const permOf = (n) => {
    const order = Array.from({ length: n }, (_, i) => i + 1);
    for (let i = order.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [order[i], order[j]] = [order[j], order[i]];
    }
    const map = {};
    order.forEach((old, idx) => { map[old] = idx + 1; });
    return { order, map };
  };
  const framePerm = permOf(16);
  const vmcPerm = permOf(6);
  const frameElems = [
    "_proto.cOp", "_proto.cA", "_proto.cB", "_proto.cC", "_proto.K",
    "_proto.Kdec", "_proto.maxRegs", "_proto.minB", "_proto.minC", "_proto._mod",
    "_proto._s0", "_proto._k0", "_proto._k1", "_proto._k2", "_proto.nParams",
    "_proto.id",
  ];
  const frameCtor = "{ " + framePerm.order.map((old) => frameElems[old - 1]).join(", ") + " }";
  const vmcElems = [
    "_child", "_ups", "_child.usesVararg", "_child.nParams",
    "_child.maxRegs", "_fr",
  ];
  const vmcCtor = "{ " + vmcPerm.order.map((old) => vmcElems[old - 1]).join(", ") + " }";
  const handlers = {
    NOP: `local _j = A + B`,
    LOADK: loadkBody,
    LOADNIL: `if B == 1 then R[A] = nil elseif B == 2 then R[A] = nil R[A + 1] = nil elseif B == 3 then R[A] = nil R[A + 1] = nil R[A + 2] = nil else for i = 0, B - 1 do R[A + i] = nil end end`,
    LOADBOOL: `R[A] = B ~= 0 if C ~= 0 then pc = pc + 1 ${chk} end`,
    MOVE: (shapeVar & 1) ? `local _v = R[B] R[A] = _v` : `R[A] = R[B]`,
    GETGLOBAL: `${constFast("_n", "B")} ${globalGet("_n")} R[A] = _g`,
    SETGLOBAL: `${constFast("_n", "B")} ${N.gcache}[_n] = nil if ${N.genv} ~= nil then ${N.genv}[_n] = R[A] else ${N.env}[_n] = R[A] end`,
    GETTABLE: (shapeVar & 8) ? `${rkStmt("_c", "C")} local _v = R[B][_c] R[A] = _v` : `${rkStmt("_c", "C")} R[A] = R[B][_c]`,
    SETTABLE: (shapeVar & 16) ? `${rkStmt("_c", "C")} ${rkStmt("_b", "B")} R[A][_b] = _c` : `${rkStmt("_b", "B")} ${rkStmt("_c", "C")} R[A][_b] = _c`,
    NEWTABLE: `if B > 0 and ${P.tc} ~= nil then R[A] = ${P.tc}(B) else R[A] = {} end`,
    ADD: binOp(`_b + _c`),
    SUB: binOp(`_b - _c`),
    MUL: binOp(`_b * _c`),
    DIV: binOp(`_b / _c`),
    MOD: binOp(`_b % _c`),
    POW: binOp(`_b ^ _c`),
    IDIV: binOp(`${N.floor}(_b / _c)`),
    UNM: (shapeVar & 32) ? `local _v = -R[B] R[A] = _v` : `R[A] = -R[B]`,
    NOT: (shapeVar & 32) ? `local _v = not R[B] R[A] = _v` : `R[A] = not R[B]`,
    LEN: (shapeVar & 32) ? `local _v = #R[B] R[A] = _v` : `R[A] = #R[B]`,
    CONCAT: `if C - B == 2 then R[A] = R[B] .. R[B + 1] .. R[C] elseif C - B == 3 then R[A] = R[B] .. R[B + 1] .. R[B + 2] .. R[C] elseif C - B > 3 then R[A] = ${N.concat}(R, "", B, C) elseif C > B then R[A] = R[B] .. R[C] else R[A] = R[B] end`,
    JMP: `pc = pc + C ${tickBack("C")} ${chk}`,
    EQ: cmpOp("=="),
    LT: cmpOp("<"),
    LE: cmpOp("<="),
    TEST: `if (not R[A]) == (B == 0) then pc = pc + 1 ${chk} end`,
    TESTSET: `local _v = R[B] if (not _v) == (C == 0) then R[A] = _v else pc = pc + 1 ${chk} end`,
    CALL: callBody("B", "C"),
    TAILCALL: `
      ${tickSync}
      local _nargs
      if B == 0 then _nargs = top - A else _nargs = B - 1 end
      local _vm = ${N.vmc}[R[A]]
      if _vm ~= nil then
        local _np = _vm[1]
        ${poolPop("_vm[5]")}
        local _npar = _vm[4]
        local _lim = _npar
        if _nargs < _lim then _lim = _nargs end
        if _lim == 1 then _nR[0] = R[A + 1]
        elseif _lim == 2 then _nR[0] = R[A + 1] _nR[1] = R[A + 2]
        elseif _lim == 3 then _nR[0] = R[A + 1] _nR[1] = R[A + 2] _nR[2] = R[A + 3]
        elseif _lim > 3 then for i = 1, _lim do _nR[i - 1] = R[A + i] end end
        local _nvar = _empty
        if _vm[3] then
          local _nv = _nargs - _npar
          if _nv < 0 then _nv = 0 end
          _nvar = { n = _nv }
          for i = 1, _nv do _nvar[i] = R[A + _npar + i] end
        end
        ${poolRelease}
        proto = _np
        upvals = _vm[2]
        R = _nR
        varargs = _nvar
        top = _npar - 1
        local _fr = _vm[6] or _mat(_np)
        if not _np._pre then _predecode(_np) end
        cOp, cA, cB, cC, Kdec, _mr =
          _fr[1], _fr[2], _fr[3], _fr[4], _fr[6], _fr[7]
        pc = 1
      else
        return R[A](${N.unpack}(R, A + 1, A + _nargs))
      end`,
    RETURN: `
      if B == 2 then
        local _v = R[A]
        ${tickSync} ${poolRelease}
        return _v
      elseif B == 1 then
        ${tickSync} ${poolRelease}
        return
      elseif B == 3 then
        local _v1, _v2 = R[A], R[A + 1]
        ${tickSync} ${poolRelease}
        return _v1, _v2
      elseif B == 4 then
        local _v1, _v2, _v3 = R[A], R[A + 1], R[A + 2]
        ${tickSync} ${poolRelease}
        return _v1, _v2, _v3
      end
      ${tickSync}
      if B == 0 then return ${N.unpack}(R, A, top) end
      return ${N.unpack}(R, A, A + B - 2)`,
    FORPREP: `
      local _init = ${N.tonum}(R[A])
      local _limit = ${N.tonum}(R[A + 1])
      local _step = ${N.tonum}(R[A + 2])
      if _init == nil or _limit == nil or _step == nil then ${N.error}(_eF) end
      R[A] = _init - _step
      R[A + 1] = _limit
      R[A + 2] = _step
      pc = pc + C ${chk}`,
    FORLOOP: `
      local _step = R[A + 2]
      local _idx = R[A] + _step
      R[A] = _idx
      if (_step > 0 and _idx <= R[A + 1]) or (_step <= 0 and _idx >= R[A + 1]) then
        R[A + 3] = _idx
        pc = pc + C ${tickBack("C")} ${chk}
      end`,
    TFORLOOP: `
      ${tickSync}
      if B <= 3 then
        local _r1, _r2, _r3
        local _it = R[A]
        if _it == ${N.next} then
          _r1, _r2, _r3 = ${N.next}(R[A + 1], R[A + 2])
        else
          local _vm = ${N.vmc}[_it]
          if _vm ~= nil then
            ${poolPop("_vm[5]")}
            local _npar = _vm[4]
            if _npar >= 1 then _nR[0] = R[A + 1] end
            if _npar >= 2 then _nR[1] = R[A + 2] end
            local _nvar = _empty
            if _vm[3] and _npar < 2 then
              _nvar = { n = 2 - _npar }
              for i = 1, _nvar.n do _nvar[i] = R[A + _npar + i] end
            end
            _r1, _r2, _r3 = ${N.exec}(_vm[1], _vm[2], _nR, _nvar, _npar - 1, _vm[6])
          else
            _r1, _r2, _r3 = _it(R[A + 1], R[A + 2])
          end
        end
        if _r1 == nil then
          pc = pc + C ${chk}
        else
          R[A + 2] = _r1
          if B == 1 then R[A + 3] = _r1
          elseif B == 2 then R[A + 3] = _r1 R[A + 4] = _r2
          elseif B == 3 then R[A + 3] = _r1 R[A + 4] = _r2 R[A + 5] = _r3 end
        end
      else
        local _res = ${N.pack}(R[A](R[A + 1], R[A + 2]))
        if _res[1] == nil then
          pc = pc + C ${chk}
        else
          R[A + 2] = _res[1]
          for i = 1, B do R[A + 2 + i] = _res[i] end
        end
      end`,

    SETLIST: `
      ${nextAB("_base", "_cap")}
      local _count = C
      if _count == 0 then _count = top - _base + 1 end
      if _count > 1 and B + _count - 1 > _cap and ${P.tc} ~= nil then
        local _new = ${P.tc}(B + _count - 1)
        for _k, _v in ${N.pairs}(R[A]) do _new[_k] = _v end
        R[A] = _new
      end
      if _count == 1 then R[A][B] = R[_base]
      elseif _count == 2 then R[A][B] = R[_base] R[A][B + 1] = R[_base + 1]
      elseif _count == 3 then R[A][B] = R[_base] R[A][B + 1] = R[_base + 1] R[A][B + 2] = R[_base + 2]
      else for i = 1, _count do R[A][B + i - 1] = R[_base + i - 1] end end`,
    CLOSURE: `
      local _child = proto.children[B + 1]
      local _cup = _child.upvalues
      local _ups = _empty
      if #_cup > 0 then
        _ups = {}
        for i = 1, #_cup do
          local _uv = _cup[i]
          if _uv >= 0 then _ups[i] = R[_uv] else _ups[i] = upvals[-_uv] end
        end
      end
      local _fr = _child._frame
      local _fn
      if _child.usesVararg or _child.nParams > 3 then
        _fn = function(...) return ${N.run}(_child, _ups, ${N.pack}(...)) end
      elseif _child.nParams == 0 then
        _fn = function() return ${N.rn0}(_child, _ups, _fr) end
      else
        _fn = function(_a, _b, _c) return ${N.rn3}(_child, _ups, _fr, _a, _b, _c) end
      end
      ${N.vmc}[_fn] = ${vmcCtor}
      R[A] = _fn`,
    VARARG: `
      if B == 2 then R[A] = varargs[1] top = A
      elseif B == 3 then R[A] = varargs[1] R[A + 1] = varargs[2] top = A + 1
      elseif B == 4 then R[A] = varargs[1] R[A + 1] = varargs[2] R[A + 2] = varargs[3] top = A + 2
      elseif B == 0 then
        for i = 1, varargs.n do R[A + i - 1] = varargs[i] end
        top = A + varargs.n - 1
      else
        for i = 1, B - 1 do R[A + i - 1] = varargs[i] end
        top = A + B - 2
      end`,
    SELF: `local _c = Kdec[C - _rkB + 1] if _c == ${N.noc} then _c = ${N.constv}(proto, C - _rkB) end R[A] = R[B][_c]`,
    GETUPVAL: (shapeVar & 8) ? `local _v = upvals[B + 1][1] R[A] = _v` : `R[A] = upvals[B + 1][1]`,
    SETUPVAL: `upvals[B + 1][1] = R[A]`,
    CLOSEUPVAL: `local _j = A * 2 + B`,

    PCALL: `
      local _count = top - B + 1
      if _count < 0 then _count = 0 end
      if A > B then
        for i = _count, 1, -1 do R[A + i - 1] = R[B + i - 1] end
      else
        for i = 1, _count do R[A + i - 1] = R[B + i - 1] end
      end
      top = A + _count - 1`,
    XPCALL: `local _j = B - A`,
    ITERPREP: `
      local _it = R[A]
      local _itt = ${N.type}(_it)
      if _itt == _eTy1 then
        R[A] = ${N.next}
        R[A + 1] = _it
        R[A + 2] = nil
      elseif _itt ~= _eTy2 then
        local _mt = ${P.gm}(_it)
        if _mt ~= nil and _mt["\\95\\95\\105\\116\\101\\114"] ~= nil then
          local _a, _b, _c = _mt["\\95\\95\\105\\116\\101\\114"](_it)
          R[A] = _a
          R[A + 1] = _b
          R[A + 2] = _c
        end
      end`,
    LOADKX: loadkBody,
    EXTRAARG: `local _j = C + A`,
    FUSED_TEST_JMP: `if (not R[A]) ~= (B == 0) then pc = pc + C ${tickBack("C")} ${chk} end`,
    FUSED_EQ_JMP: `
      ${nextC("_off")}
      ${rkStmt("_b", "B")} ${rkStmt("_c", "C")}
      if (_b == _c) == (A ~= 0) then pc = pc + _off ${tickBack("_off")} ${chk} end`,
    FUSED_LT_JMP: `
      ${nextC("_off")}
      ${rkStmt("_b", "B")} ${rkStmt("_c", "C")}
      if (_b < _c) == (A ~= 0) then pc = pc + _off ${tickBack("_off")} ${chk} end`,
    FUSED_LE_JMP: `
      ${nextC("_off")}
      ${rkStmt("_b", "B")} ${rkStmt("_c", "C")}
      if (_b <= _c) == (A ~= 0) then pc = pc + _off ${tickBack("_off")} ${chk} end`,
    FUSED_TESTSET_JMP: `
      ${nextC("_off")}
      local _v = R[B] if (not _v) == (C == 0) then R[A] = _v pc = pc + _off ${tickBack("_off")} ${chk} end`,
    FUSED_GGET: `${nextA("_t")} ${constFast("_n", "B")} ${globalGet("_n")} R[_t] = _g ${rkStmt("_c", "C")} R[A] = _g[_c]`,
    FUSED_LOADKK: `${nextA("_k2")} ${constFast("_v", "B")} R[A] = _v ${constFast("_w", "_k2")} R[C] = _w`,
    FUSED_MOVE_MOVE: `
      ${nextA("_d")}
      R[A] = R[B]
      R[C] = R[_d]`,
    FUSED_SELF_CALL: `${nextABC("_cb0", "_cc0", "_dest")} local _c = Kdec[C - _rkB + 1] if _c == ${N.noc} then _c = ${N.constv}(proto, C - _rkB) end R[A] = R[B][_c] top = ${N.dcl}(R, A, _cb0, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end`,
    FUSED_GGET_CALL: `${nextABC("_cb0", "_cc0", "_dest")} ${constFast("_n", "B")} ${globalGet("_n")} R[A] = _g top = ${N.dcl}(R, A, _cb0, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end`,
    FUSED_LOADK_RET: `${constFast("_v", "B")} ${tickSync} ${poolRelease} return _v`,
    FUSED_MOVE_RET: `local _v = R[B] ${tickSync} ${poolRelease} return _v`,
    FUSED_LOADK_MOVE: `${constFast("_v", "B")} R[C] = _v R[A] = _v`,
    FUSED_GETTABLE_MOVE: `${nextA("_t")} ${rkStmt("_c", "C")} local _v = R[B][_c] R[_t] = _v R[A] = _v`,
    FUSED_ADD_MOVE: binOpMove(`_b + _c`),
    FUSED_SUB_MOVE: binOpMove(`_b - _c`),
    FUSED_MUL_MOVE: binOpMove(`_b * _c`),
    FUSED_DIV_MOVE: binOpMove(`_b / _c`),
    FUSED_MOD_MOVE: binOpMove(`_b % _c`),
    FUSED_POW_MOVE: binOpMove(`_b ^ _c`),
    FUSED_IDIV_MOVE: binOpMove(`${N.floor}(_b / _c)`),
    FUSED_UNM_MOVE: `local _v = -R[B] R[C] = _v R[A] = _v`,
    FUSED_NOT_MOVE: `local _v = not R[B] R[C] = _v R[A] = _v`,
    FUSED_LEN_MOVE: `local _v = #R[B] R[C] = _v R[A] = _v`,
    FUSED_GETTABLE_GETTABLE: `${nextAB("_k2", "_t")} ${rkStmt("_c", "C")} local _v = R[B][_c] R[_t] = _v ${rkStmt("_d", "_k2")} R[A] = _v[_d]`,
    FUSED_SETTABLE_SETTABLE: `${nextABC("_a2", "_b2", "_c2")} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} R[A][_b] = _c ${rkStmt("_d", "_b2")} ${rkStmt("_e", "_c2")} R[_a2][_d] = _e`,
    FUSED_MUL_ADD: `${nextAB("_e", "_t")} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} ${rkStmt("_d", "_e")} local _p = _b * _c R[_t] = _p R[A] = _p + _d`,
    GETCELL: (shapeVar & 8) ? `local _v = R[B][1] R[A] = _v` : `R[A] = R[B][1]`,
    SETCELL: `R[A][1] = R[B]`,
    FUSED_GETUPVAL_MOVE: `local _v = upvals[B + 1][1] R[C] = _v R[A] = _v`,
    FUSED_GETCELL_MOVE: `local _v = R[B][1] R[C] = _v R[A] = _v`,
    FUSED_MUL_EQ_JMP: `
      ${nextAB("_e", "_t")}
      ${nextC("_off")}
      ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} ${rkStmt("_d", "_e")}
      local _p = _b * _c
      R[_t] = _p
      if (_p == _d) == (A ~= 0) then pc = pc + _off ${tickBack("_off")} ${chk} end`,
    FUSED_CALL_MOVE: `${nextA("_dest")} top = ${N.dcl}(R, A, B, C, top) R[_dest] = R[A]`,
    GETTABLE_K: (shapeVar & 8) ? `${constFast("_c", "C")} local _v = R[B][_c] R[A] = _v` : `${constFast("_c", "C")} R[A] = R[B][_c]`,
    SETTABLE_KR: `${constFast("_b", "B")} R[A][_b] = R[C]`,
    SETTABLE_KK: (shapeVar & 16) ? `${constFast("_c", "C")} ${constFast("_b", "B")} R[A][_b] = _c` : `${constFast("_b", "B")} ${constFast("_c", "C")} R[A][_b] = _c`,
    ADD_K: arithK(`R[B] + _c`),
    SUB_K: arithK(`R[B] - _c`),
    MUL_K: arithK(`R[B] * _c`),
    DIV_K: arithK(`R[B] / _c`),
    MOD_K: arithK(`R[B] % _c`),
    POW_K: arithK(`R[B] ^ _c`),
    IDIV_K: arithK(`${N.floor}(R[B] / _c)`),
    EQ_K: cmpK("=="),
    LT_K: cmpK("<"),
    LE_K: cmpK("<="),
    FUSED_MOVE_CALL: `${nextAB("_cc0", "_dest")} R[A] = R[B] top = ${N.dcl}(R, A, C, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end`,
    FUSED_GETUPVAL_CALL: `${nextAB("_cc0", "_dest")} R[A] = upvals[B + 1][1] top = ${N.dcl}(R, A, C, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end`,
    FUSED_GETCELL_CALL: `${nextAB("_cc0", "_dest")} R[A] = R[B][1] top = ${N.dcl}(R, A, C, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end`,
    FUSED_GETTABLE_CALL: `${nextABC("_cb0", "_cc0", "_dest")} ${rkStmt("_c", "C")} R[A] = R[B][_c] top = ${N.dcl}(R, A, _cb0, _cc0, top) if _dest > 0 then R[_dest - 1] = R[A] end`,
    FUSED_BINOP_RET: `${nextA("_kind")} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} ${binopStmt("_v", "_kind", "_b", "_c")} ${tickSync} ${poolRelease} return _v`,
    FUSED_GETTABLE_BINOP: `
      ${nextABC("_e", "_t", "_kind")}
      ${rkStmt("_c", "C")}
      local _p = R[B][_c]
      if _t > 0 then R[_t - 1] = _p end
      ${rkStmt("_d", "_e")}
      ${loadBinopTail}`,
    FUSED_GETUPVAL_BINOP: `
      ${nextAB("_t", "_kind")}
      local _p = upvals[B + 1][1]
      if _t > 0 then R[_t - 1] = _p end
      ${rkStmt("_d", "C")}
      ${loadBinopTail}`,
    FUSED_GETCELL_BINOP: `
      ${nextAB("_t", "_kind")}
      local _p = R[B][1]
      if _t > 0 then R[_t - 1] = _p end
      ${rkStmt("_d", "C")}
      ${loadBinopTail}`,
    FUSED_BINOP_BINOP: `
      ${nextABC("_e", "_t", "_kind")}
      ${rkStmt("_b", "B")} ${rkStmt("_c", "C")}
      ${binopStmt("_p", "_kind % 8", "_b", "_c")}
      if _t > 0 then R[_t - 1] = _p end
      ${rkStmt("_d", "_e")}
      local _k2 = ${N.floor}(_kind / 8) % 8
      local _x, _y
      if _kind >= 128 then _x, _y = _p, _p elseif _kind >= 64 then _x, _y = _d, _p else _x, _y = _p, _d end
      ${binopStmt("_v", "_k2", "_x", "_y")}
      R[A] = _v`,
    FUSED_GGET_TABLE_CALL: `
      ${nextABC("_cb0", "_cc0", "_t")}
      ${constFast("_n", "B")} ${globalGet("_n")}
      if _t > 0 then R[_t - 1] = _g end
      ${rkStmt("_c", "C")}
      R[A] = _g[_c]
      top = ${N.dcl}(R, A, _cb0, _cc0, top)`,
    FUSED_BINOP_FORLOOP: `
      ${nextABC("_fb", "_kind", "_off")}
      ${rkStmt("_b", "B")} ${rkStmt("_c", "C")}
      ${binopStmt("_v", "_kind", "_b", "_c")}
      R[A] = _v
      local _step = R[_fb + 2]
      local _idx = R[_fb] + _step
      R[_fb] = _idx
      if (_step > 0 and _idx <= R[_fb + 1]) or (_step <= 0 and _idx >= R[_fb + 1]) then
        R[_fb + 3] = _idx
        pc = pc + _off ${tickBack("_off")} ${chk}
      end`,
    FUSED_BINOP_JMP: `${nextABC("_kind", "_x", "_off")} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} ${binopStmt("_v", "_kind", "_b", "_c")} R[A] = _v pc = pc + _off ${tickBack("_off")} ${chk}`,
    FUSED_MOVE_JMP: `R[A] = R[B] pc = pc + C ${tickBack("C")} ${chk}`,
    FUSED_SETTABLE_JMP: `${nextC("_off")} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} R[A][_b] = _c pc = pc + _off ${tickBack("_off")} ${chk}`,
    FUSED_CALL_JMP: `${nextC("_off")} top = ${N.dcl}(R, A, B, C, top) pc = pc + _off ${tickBack("_off")} ${chk}`,
    FUSED_NEWTABLE_SETTABLE: `R[A] = {} ${rkStmt("_b", "B")} ${rkStmt("_c", "C")} R[A][_b] = _c`,
    FUSED_MOVE_SELF_CALL: `
      ${nextABC("_cb0", "_cc0", "_dest")}
      local _c = Kdec[C - _rkB + 1] if _c == ${N.noc} then _c = ${N.constv}(proto, C - _rkB) end
      R[A + 1] = R[B]
      R[A] = R[B][_c]
      top = ${N.dcl}(R, A, _cb0, _cc0, top)
      if _dest > 0 then R[_dest - 1] = R[A] end`,
  };

  const shuffle = (arr) => {
    const a = [...arr];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  };
  const allOps = Object.keys(RegOp);
  let orderedOps;
  if (opFreq && Object.keys(opFreq).length > 0) {
    const total = Object.values(opFreq).reduce((s, v) => s + v, 0);
    const bands = [[], [], [], [], []];
    for (const opName of allOps) {
      const ratio = (opFreq[RegOp[opName]] || 0) / total;
      const band = ratio >= 0.05 ? 0 : ratio >= 0.01 ? 1
        : ratio >= 0.002 ? 2 : ratio >= 0.0004 ? 3 : 4;
      bands[band].push(opName);
    }

    const jitterSort = (band) => band
      .map((opName) => ({ opName, key: (opFreq[RegOp[opName]] || 0) * (0.8 + 0.4 * rng()) }))
      .sort((a, b) => b.key - a.key)
      .map((e) => e.opName);
    orderedOps = [
      ...jitterSort(bands[0]),
      ...jitterSort(bands[1]),
      ...jitterSort(bands[2]),
      ...shuffle(bands[3]),
      ...shuffle(bands[4]),
    ];
  } else {
    const hotOps = ["MOVE", "LOADK", "GETTABLE", "CALL", "ADD", "JMP", "TEST",
      "RETURN", "GETGLOBAL", "SETTABLE", "FUSED_TEST_JMP", "FUSED_EQ_JMP",
      "FUSED_LT_JMP", "FUSED_LE_JMP", "FORLOOP", "LOADNIL", "NEWTABLE", "CLOSURE"];
    const restOps = allOps.filter((o) => !hotOps.includes(o));
    orderedOps = [...shuffle(hotOps), ...shuffle(restOps)];
  }

  const treeCost = (nodes) => {
    const n = nodes.length;
    if (n <= 1) return 0;
    const prefix = [0];
    for (const nd of nodes) prefix.push(prefix[prefix.length - 1] + nd.w);

    const cost = Array.from({ length: n }, () => new Float64Array(n));
    const root = Array.from({ length: n }, () => new Int32Array(n));
    for (let i = 0; i < n; i++) root[i][i] = i;
    for (let len = 2; len <= n; len++) {
      for (let lo = 0; lo + len - 1 < n; lo++) {
        const hi = lo + len - 1;
        let best = Infinity, bestK = lo;
        const kLo = root[lo][hi - 1];
        const kHi = Math.min(root[lo + 1][hi], hi - 1);
        for (let k = kLo; k <= kHi; k++) {
          const c = cost[lo][k] + cost[k + 1][hi];
          if (c < best) { best = c; bestK = k; }
        }
        cost[lo][hi] = (prefix[hi + 1] - prefix[lo]) + best;
        root[lo][hi] = bestK;
      }
    }
    return cost[0][n - 1];
  };
  let HOT_K = 4;
  if (opFreq && Object.keys(opFreq).length > 0) {
    let bestCost = Infinity;
    const orderedW = orderedOps.map((opName) => opFreq[RegOp[opName]] || 0);
    for (let k = 1; k <= 10; k++) {
      const cold = orderedOps.slice(k)
        .map((opName) => ({ id: opId[RegOp[opName]], w: opFreq[RegOp[opName]] || 1 }))
        .sort((a, b) => a.id - b.id);
      let total = treeCost(cold);
      for (let i = 0; i < orderedW.length; i++) {
        total += orderedW[i] * (i < k ? i + 1 : k + 1);
      }
      if (total < bestCost) { bestCost = total; HOT_K = k; }
    }
  }
  const hotDispatchOps = orderedOps.slice(0, HOT_K);
  const coldOps = orderedOps.slice(HOT_K)
    .map((opName) => ({ opName, id: opId[RegOp[opName]], w: (opFreq && opFreq[RegOp[opName]]) || 1 }))
    .sort((a, b) => a.id - b.id);
  const maxOpId = Math.max(...allOps.map((o) => opId[RegOp[o]]));

  const stateByCanon = new Map();
  const stSeed = Math.floor(rng() * 4294967296) >>> 0 || 0x1234567;
  let stState = stSeed;
  const xs32 = (x) => {
    x = (x ^ ((x << 13) >>> 0)) >>> 0;
    x = (x ^ (x >>> 17)) >>> 0;
    x = (x ^ ((x << 5) >>> 0)) >>> 0;
    return x >>> 0;
  };
  const usedStates = new Set();
  const nextState = () => {
    for (;;) {
      stState = xs32(stState);
      const st = 100000 + (stState % 900000);
      if (!usedStates.has(st)) { usedStates.add(st); return st; }
    }
  };
  for (let canon = 0; canon < allOps.length; canon++) {
    stateByCanon.set(canon, nextState());
  }

  const dispXor = ((dispAdd ^ 0x5eed) * 40503) % 8388608;
  const stateOfCanon = (canon) =>
    (stateByCanon.get(canon) * dispMul + dispAdd) ^ dispXor;

  const stTab = new Array(maxOpId + 1).fill(0);
  for (const opName of allOps) {
    stTab[opId[RegOp[opName]]] = stateOfCanon(RegOp[opName]);
  }
  const stTabSrc = "";

  const stCanon = [];
  for (const opName of allOps) stCanon[RegOp[opName]] = stateOfCanon(RegOp[opName]);
  const stCanonSrc = "";
  const handlerBody = (opName, cold) => {
    let body = handlers[opName] || "";
    if (body === "") body = `local _j = A + B * ${1 + (RegOp[opName] % 7)} + C`;
    if (cold && rng() < wrapProb) body = `do ${body} end`;
    return body;
  };
  const decoyBodies = [
    `R[A] = R[B]`, `local _j = R[B] + R[C] R[A] = _j`,
    `local _j = R[B] * R[C] R[A] = _j`, `R[A] = {}`,
    `if R[A] then pc = pc + 1 end`, `local _j = #R[B] R[A] = _j`,
    `R[A] = not R[B]`, `local _j = R[B][R[C]] R[A] = _j`,
    `R[A] = -R[B]`, `local _j = R[B] .. R[C] R[A] = _j`,
    `R[A] = R[B] + 1`, `if R[B] == nil then R[A] = 0 end`,
    `local _j = R[B] + 0 R[A] = _j`,
    `R[A] = R[B] == R[C]`, `local _j = R[B] % 2 R[A] = _j`,
    `if R[A] ~= nil then R[A] = R[B] end`,

    `local _j = 0 for i = B, C do _j = _j + i end R[A] = _j`,
    `if top > A then R[A] = R[top] else R[A] = R[B] end`,
    `local _j = R[B] if _j ~= nil then R[A] = _j[C] else R[A] = nil end`,
    `R[A] = R[B] R[A + 1] = R[C] if R[A] == R[A + 1] then pc = pc + 0 end`,
    `local _j = { R[B], R[C] } R[A] = _j[1] top = top`,
    `if R[A] then R[B] = R[C] else R[C] = R[B] end`,
  ];
  const buildTree = (nodes) => {
    if (nodes.length === 1) return nodes[0].body;
    const n = nodes.length;
    const prefix = [0];
    for (const nd of nodes) prefix.push(prefix[prefix.length - 1] + nd.w);
    const cost = Array.from({ length: n }, () => new Float64Array(n));
    const split = Array.from({ length: n }, () => new Int32Array(n));
    for (let i = 0; i < n; i++) split[i][i] = i;
    for (let len = 2; len <= n; len++) {
      for (let lo = 0; lo + len - 1 < n; lo++) {
        const hi = lo + len - 1;
        let best = Infinity, bestK = lo;
        const kLo = split[lo][hi - 1];
        const kHi = Math.min(split[lo + 1][hi], hi - 1);
        for (let k = kLo; k <= kHi; k++) {
          const c = cost[lo][k] + cost[k + 1][hi];
          if (c < best) { best = c; bestK = k; }
        }
        cost[lo][hi] = (prefix[hi + 1] - prefix[lo]) + best;
        split[lo][hi] = bestK;
      }
    }
    const emit = (lo, hi) => {
      if (lo === hi) return nodes[lo].body;
      const k = split[lo][hi];
      return `if st < ${nodes[k + 1].state} then ${emit(lo, k)} else ${emit(k + 1, hi)} end`;
    };
    return emit(0, n - 1);
  };
  const coldNodes = coldOps.map((nd) => ({
    state: stateOfCanon(RegOp[nd.opName]), w: nd.w, body: handlerBody(nd.opName, true),
  }));
  const decoyStates = [];
  {
    for (let placed = 0; placed < decoyCount; placed++) {
      const st = (nextState() * dispMul + dispAdd) ^ dispXor;
      decoyStates.push(st);
      coldNodes.push({
        state: st, w: 1,
        body: decoyBodies[Math.floor(rng() * decoyBodies.length)],
      });
    }
    coldNodes.sort((a, b) => a.state - b.state);
  }
  const decoyStSrc = "";

  let coldDispatch;
  const bucketMod = [2, 4, 0, 3, 5][dispatchShape];
  if (bucketMod > 0) {

    const bucketByQuotient = dispAdd % 2 === 0;
    const bucketKey = (st) => bucketByQuotient
      ? Math.floor(st / bucketMod) % bucketMod
      : st % bucketMod;
    const bucketKeySrc = bucketByQuotient
      ? `((st - st % ${bucketMod}) / ${bucketMod}) % ${bucketMod}`
      : `st % ${bucketMod}`;
    const buckets = Array.from({ length: bucketMod }, (_, m) =>
      coldNodes.filter((nd) => bucketKey(nd.state) === m));
    if (buckets.every((b) => b.length > 0)) {

      const bucketOrder = buckets.map((_, m) => m);
      for (let i = bucketOrder.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [bucketOrder[i], bucketOrder[j]] = [bucketOrder[j], bucketOrder[i]];
      }
      coldDispatch = bucketOrder.map((m, pos) =>
        pos === bucketOrder.length - 1
          ? `else ${buildTree(buckets[m])} end`
          : `${pos === 0 ? "if" : "elseif"} ${bucketKeySrc} == ${m} then ${buildTree(buckets[m])}`
      ).join(" ");
    } else {
      coldDispatch = buildTree(coldNodes);
    }
  } else {
    coldDispatch = buildTree(coldNodes);
  }
  const hotBranches = hotDispatchOps.map((opName) =>
    `st == ${stateOfCanon(RegOp[opName])} then ${handlerBody(opName)}`);

  const dispatch = hotBranches.map((branch, i) =>
    `${i === 0 ? "if" : "elseif"} ${branch}`).join("\n      ")
    + `\n      elseif st == nil then ${N.error}(7919)`
    + `\n      else ${coldDispatch}`;

  const trampSrc = [
    `${N.rn0} = function(proto, upvals, _fr)
  _fr = _fr or _mat(proto)
  return ${N.exec}(proto, upvals, ${N.pgt}(_fr[7]), _empty, -1, _fr)
end
${N.rn3} = function(proto, upvals, _fr, _a, _b, _c)
  _fr = _fr or _mat(proto)
  local R = ${N.pgt}(_fr[7])
  R[0] = _a
  R[1] = _b
  R[2] = _c
  return ${N.exec}(proto, upvals, R, _empty, _fr[15] - 1, _fr)
end`,
    `${N.rn0} = function(proto, upvals, _fr)
  _fr = _fr or _mat(proto)
  local R = ${N.pgt}(proto.maxRegs)
  return ${N.exec}(proto, upvals, R, _empty, -1, _fr)
end
${N.rn3} = function(proto, upvals, _fr, _a, _b, _c)
  _fr = _fr or _mat(proto)
  local R = ${N.pgt}(proto.maxRegs)
  R[0], R[1], R[2] = _a, _b, _c
  return ${N.exec}(proto, upvals, R, _empty, proto.nParams - 1, _fr)
end`,
    `${N.rn0} = function(proto, upvals, _fr)
  local R = ${N.pgt}(proto.maxRegs)
  return ${N.exec}(proto, upvals, R, _empty, -1, _fr or proto._frame)
end
${N.rn3} = function(proto, upvals, _fr, _a, _b, _c)
  local R = ${N.pgt}(proto.maxRegs)
  local _args = { _a, _b, _c }
  for i = 1, 3 do R[i - 1] = _args[i] end
  return ${N.exec}(proto, upvals, R, _empty, proto.nParams - 1, _fr or proto._frame)
end`,
  ][trampShape];

  const strDecSrc = (nm, variant) => {
    const dByte = (posExpr) => variant === 0
      ? `${N.floor}(_d / 256 ^ ((${posExpr}) % 4)) % 256`
      : variant === 1
        ? `_db[((${posExpr}) % 4) + 1]`
        : `${N.floor}(_d / _dpw[(${posExpr}) % 4 + 1]) % 256`;
    const prelude = variant === 1
      ? `local _db = { _d % 256, ${N.floor}(_d / 256) % 256, ${N.floor}(_d / 65536) % 256, ${N.floor}(_d / 16777216) % 256 }`
      : variant === 2
        ? `local _dpw = { 1, 256, 65536, 16777216 }`
        : `local _db = nil`;
    return `
local function ${nm}(proto, _idx, _entry, _d, _isUser)
  ${prelude}
  local _raw = _entry.raw
  local _len = _entry.len
  local _tag = _entry.tag
  local _decoded
  if _tag == 7 then
    local _bytes = _decChunk(proto, _idx, _raw, 0, _len, 0)
    if _d ~= 0 and ${atMix ? "(_isUser or _tamper ~= 0)" : "true"} then
      for i = 1, _len do
        _bytes[i] = ${N.bxor}(_bytes[i], ${dByte("i - 1")})
      end
    end
    _decoded = _bytesStr(_bytes)
  else
    local _nChunks = ${N.floor}((_len + 63) / 64)
    local _permChunks = _chunkPerm(_nChunks, proto, _idx)
    local _parts = {}
    local _off = 0
    for _sIdx = 1, _nChunks do
      local _orig = _permChunks[_sIdx]
      local _clen = _len - _orig * 64
      if _clen > 64 then _clen = 64 end
      local _bytes = _decChunk(proto, _idx, _raw, _off, _clen, _orig)
      _off = _off + _clen
      if _d ~= 0 and ${atMix ? "(_isUser or _tamper ~= 0)" : "true"} then
        for i = 1, _clen do
          _bytes[i] = ${N.bxor}(_bytes[i], ${dByte("_orig * 64 + i - 1")})
        end
      end
      _parts[_orig + 1] = _bytesStr(_bytes)
    end
    _decoded = ${N.concat}(_parts)
  end
  if _d == ${N.deltac} and _tamper == 0 and _hb == 0 then proto.Kdec[_idx + 1] = _decoded end
  return _decoded
end`;
  };

  const ksByte = (i) => {

    let state = ((seed ^ 0x5eed1234) >>> 0) || 0x1234567;
    const idx = (i * 7) % 1024;
    for (let j = 0; j <= idx; j++) {
      state = (state ^ ((state << 13) >>> 0)) >>> 0;
      state = (state ^ (state >>> 17)) >>> 0;
      state = (state ^ ((state << 5) >>> 0)) >>> 0;
    }
    return state & 255;
  };
  const sharePair = (bytes) => {
    const a = bytes.map(() => Math.floor(rng() * 256));
    const b = bytes.map((v, i) => v ^ a[i] ^ ksByte(i));
    return [a, b];
  };
  const [keyShareA, keyShareB] = sharePair(maskedKey);
  const [nonceShareA, nonceShareB] = sharePair(nonce);
  const shareExprs = (arr) => arr.map((v) => {
    const a = 1 + Math.floor(rng() * 200);
    return `(${v + a * 256} % 256)`;
  }).join(",");

  const blobChunks = [];
  const decoyChunks = [];
  if (!external && blob && blob.length > 0) {
    const nChunks = 6 + Math.floor(rng() * 5);
    const cuts = new Set();
    while (cuts.size < nChunks - 1) cuts.add(1 + Math.floor(rng() * (blob.length - 1)));
    const bounds = [0, ...[...cuts].sort((a, b) => a - b), blob.length];
    for (let i = 0; i < nChunks; i++) {
      const start = bounds[i], end = bounds[i + 1];
      const salt = 1 + Math.floor(rng() * 84);

      const codes = new Uint16Array(end - start);
      for (let j = 0; j < codes.length; j++) {
        codes[j] = 33 + ((blob.charCodeAt(end - 1 - j) - 33 + salt) % 85);
      }
      let enc = "";
      for (let j = 0; j < codes.length; j += 8192) {
        enc += String.fromCharCode.apply(null, codes.subarray(j, j + 8192));
      }
      blobChunks.push({ name: name("q"), enc, salt });
    }
    for (let i = 0; i < 2; i++) {
      const len = 180 + Math.floor(rng() * 1600);
      let fake = "";
      for (let j = 0; j < len; j++) fake += String.fromCharCode(33 + Math.floor(rng() * 85));
      decoyChunks.push({ name: name("q"), enc: fake, salt: 1 + Math.floor(rng() * 84) });
    }
  }

  const chunkPlaceholders = [];
  const chunkDef = (c) => {
    const ph = `\u0001SKBLOB${chunkPlaceholders.length}\u0001`;
    chunkPlaceholders.push([ph, JSON.stringify(c.enc)]);
    return `local ${c.name} = ${JSON.stringify(ph)}`;
  };
  const chunkGroups = [[], [], [], []];
  blobChunks.forEach((c, i) => chunkGroups[i % 4].push(c));
  decoyChunks.forEach((c, i) => chunkGroups[(i * 2 + 1) % 4].push(c));
  const chunkGroupSrc = chunkGroups.map((g) => g.map(chunkDef).join("\n"));
  const assemblyOrder = blobChunks.map((c, i) => i);
  for (let i = assemblyOrder.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [assemblyOrder[i], assemblyOrder[j]] = [assemblyOrder[j], assemblyOrder[i]];
  }
  const blobAssembly = blobChunks.length
    ? "do local _bp = {} "
      + assemblyOrder.map((i) => `_bp[${i + 1}] = _unchunk(${blobChunks[i].name}, ${blobChunks[i].salt})`).join(" ")
      + ` ${N.blob} = ${N.concat}(_bp) end`
    : `local ${N.blob} = ${JSON.stringify(blob || "")}`;

  const decodeOperands = streamCipher && operandArith ? `
      A = A - _atab[_p1]
      B = (B - pc * _k1 - A - _sop) % _mod + _minB
      C = (C - pc * _k2 - (B - _minB)) % _mod + _minC` : streamCipher ? `
      A = A - _atab[_p1]
      if _kbtab then
        local _pm = pc % _mod + 1
        B = B - _kbtab[_pm] - A - _sop
        if B < 0 then B = B + _mod if B < 0 then B = B + _mod if B < 0 then B = B + _mod end end end
        B = B + _minB
        C = C - _kctab[_pm] - (B - _minB)
        if C < 0 then C = C + _mod if C < 0 then C = C + _mod if C < 0 then C = C + _mod end end end
        C = C + _minC
      else
        B = (B - pc * _k1 - A - _sop) % _mod + _minB
        C = (C - pc * _k2 - (B - _minB)) % _mod + _minC
      end` : `
      B = B + _minB
      C = C + _minC`;

  const oddByte = () => 1 + 2 * Math.floor(rng() * 128);
  const hdrMul = oddByte();
  let hdrInv = 1;
  while ((hdrMul * hdrInv) % 256 !== 1) hdrInv += 2;
  const hdrAdd = Math.floor(rng() * 256);
  const cfA = oddByte(), cfB = Math.floor(rng() * 256);
  const cfC = oddByte(), cfD = Math.floor(rng() * 256);
  const cfE = oddByte(), cfF = Math.floor(rng() * 256);
  const encName = (str) => {
    const salt = Math.floor(rng() * 256);
    const p = (salt * cfA + cfB) % 256;
    const q = (salt * cfC + cfD) % 256;
    let prev = (salt * cfE + cfF) % 256;
    const out = [(salt * hdrMul + hdrAdd) % 256];
    [...str].forEach((c, idx) => {
      const i = idx + 1;
      const ks = (p * i * i + q * i + prev) % 256;
      const enc = (c.charCodeAt(0) + ks) % 256;
      out.push(enc);
      prev = enc;
    });
    return "{" + out.join(",") + "}";
  };
  const aliasPrelude = `
local ${P.ch} = ("")[("\\99\\104") .. ("\\97\\114")]
local function ${P.dn}(_c)
  local _s0 = ((_c[1] - ${hdrAdd}) * ${hdrInv}) % 256
  local _p = (_s0 * ${cfA} + ${cfB}) % 256
  local _q = (_s0 * ${cfC} + ${cfD}) % 256
  local _v = (_s0 * ${cfE} + ${cfF}) % 256
  local _t = ""
  for i = 2, #_c do
    local _j = i - 1
    local _e = _c[i]
    _t = _t .. ${P.ch}((_e - (_p * _j * _j + _q * _j + _v)) % 256)
    _v = _e
  end
  return _t
end
local ${P.ev} = _G
do
  local _gf = getfenv
  local _e = _gf and _gf(0) or nil
  if _e ~= nil and _e[${P.dn}(${encName("string")})] ~= nil then ${P.ev} = _e end
end
local ${P.gv} = nil
do
  local _gg = ${P.ev}[${P.dn}(${encName("getgenv")})]
  if _gg == nil and _G ~= ${P.ev} then _gg = _G[${P.dn}(${encName("getgenv")})] end
  if _gg ~= nil then
    local _g = _gg()
    local _ty = ${P.ev}[${P.dn}(${encName("type")})]
    if _g ~= nil and (_ty == nil or _ty(_g) == ${P.dn}(${encName("table")})) then ${P.gv} = _g end
  end
end
local function ${P.rs}(_c)
  local _n = ${P.dn}(_c)
  local _v = ${P.ev}[_n]
  if _v == nil and ${P.gv} ~= nil then _v = ${P.gv}[_n] end
  if _v == nil and _G ~= ${P.ev} then _v = _G[_n] end
  return _v
end
local function ${P.rm}(_t, _c)
  if _t == nil then return nil end
  return _t[${P.dn}(_c)]
end
local ${P.sl} = ${P.rs}(${encName("string")})
local ${P.tl} = ${P.rs}(${encName("table")})
local ${P.ml} = ${P.rs}(${encName("math")})
local ${P.bl} = ${P.rs}(${encName("bit32")})
local ${P.dl} = ${P.rs}(${encName("debug")})
local ${P.cl} = ${P.rs}(${encName("coroutine")})
local ${P.ol} = ${P.rs}(${encName("os")})
local ${N.byte} = ${P.rm}(${P.sl}, ${encName("byte")}) or ("")[${P.dn}(${encName("byte")})]
local ${N.char} = ${P.rm}(${P.sl}, ${encName("char")}) or ${P.ch}
local ${N.sub} = ${P.rm}(${P.sl}, ${encName("sub")}) or ("")[${P.dn}(${encName("sub")})]
local ${N.concat} = ${P.rm}(${P.tl}, ${encName("concat")})
local ${N.floor} = ${P.rm}(${P.ml}, ${encName("floor")})
local ${N.bxor} = ${P.rm}(${P.bl}, ${encName("bxor")})
local ${N.band} = ${P.rm}(${P.bl}, ${encName("band")})
local ${N.lrot} = ${P.rm}(${P.bl}, ${encName("lrotate")})
local ${P.bo} = ${P.rm}(${P.bl}, ${encName("bor")})
local ${P.bn} = ${P.rm}(${P.bl}, ${encName("bnot")})
local ${P.ls} = ${P.rm}(${P.bl}, ${encName("lshift")})
local ${P.rs2} = ${P.rm}(${P.bl}, ${encName("rshift")})
local ${N.type} = ${P.rs}(${encName("type")})
local ${N.tostr} = ${P.rs}(${encName("tostring")})
local ${N.tonum} = ${P.rs}(${encName("tonumber")})
local ${N.pcall} = ${P.rs}(${encName("pcall")})
local ${N.error} = ${P.rs}(${encName("error")})
local ${N.select} = ${P.rs}(${encName("select")})
local ${N.next} = ${P.rs}(${encName("next")})
local ${N.rawget} = ${P.rs}(${encName("rawget")})
local ${N.pairs} = ${P.rs}(${encName("pairs")})
local ${P.ip} = ${P.rs}(${encName("ipairs")})
local ${P.gm} = ${P.rs}(${encName("getmetatable")})
local ${P.sm} = ${P.rs}(${encName("setmetatable")})
local ${P.tc} = ${P.rm}(${P.tl}, ${encName("create")})
local ${P.tcl} = ${P.rm}(${P.tl}, ${encName("clear")})
local ${P.hg} = ${P.rm}(${P.ml}, ${encName("huge")})
local ${P.mx} = ${P.rm}(${P.ml}, ${encName("max")})
local ${N.pack} = function(...) return { n = ${N.select}(${P.ch}(35), ...), ... } end
local ${N.unpack} = ${P.rm}(${P.tl}, ${encName("unpack")}) or ${P.rs}(${encName("unpack")})
`;

  const xorShare = (v) => {
    const a = (Math.imul((v >>> 0) ^ 0x9e3779b9, 2654435761) >>> 0);
    return [a, ((v >>> 0) ^ a) >>> 0];
  };
  const [seedShareA, seedShareB] = xorShare(seed);
  const [checksumShareA, checksumShareB] = xorShare(checksum);
  const [expectShareA, expectShareB] = xorShare(expectedChash || 0);
  const seedDefSrc = external
    ? "local _seed = _pkg[4]\nlocal _perm = _pkg[6]\nlocal _eo = _pkg[8]\n"
    : `local _sd0 = ${N.bxor}(${seedShareA}, ${seedShareB})\n`;

  const chPerm = [1,2,3,4,5,6,7,8,9,10,11,12,13,14,15,16];
  for (let i = 15; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [chPerm[i], chPerm[j]] = [chPerm[j], chPerm[i]];
  }
  const qrOrder = ["a", "b", "c", "d"];
  for (let i = 3; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [qrOrder[i], qrOrder[j]] = [qrOrder[j], qrOrder[i]];
  }
  const qrCall = (a, b, c, d) => {
    const m = { a: chPerm[a - 1], b: chPerm[b - 1], c: chPerm[c - 1], d: chPerm[d - 1] };
    return `_qr(${qrOrder.map((k) => m[k]).join(", ")})`;
  };
  const rkShare = 1500 + Math.floor(rng() * 2000);
  const chConsts = [0x61707865, 0x3320646e, 0x79622d32, 0x6b206574].map((v) => {
    const a = Math.floor(rng() * 4294967296) >>> 0;
    return [a, (v ^ a) >>> 0];
  });
  const code = `${external ? "return function(_pkg, ...)" : "return (function(...)"}
${diagPrelude}${aliasPrelude}${seedDefSrc}
local _rkB = ${rkShare} + ${4096 - rkShare}
${external ? "" : chunkGroupSrc[0]}
local function _unchunk(_s, _salt)
  local _rev = ${P.rm}(${P.sl}, ${encName("reverse")})
  local _parts = {}
  local _n = #_s
  for _i = 1, _n, 1024 do
    local _take = _n - _i + 1
    if _take > 1024 then _take = 1024 end
    local _chars = {}
    for _j = 0, _take - 1 do
      _chars[_j + 1] = ${N.char}(33 + (${N.byte}(_s, _i + _j) - 33 - _salt) % 85)
    end
    _parts[#_parts + 1] = ${N.concat}(_chars)
  end
  local _joined = ${N.concat}(_parts)
  if _rev ~= nil then return _rev(_joined) end
  local _out = {}
  for _i = #_joined, 1, -1 do _out[#_out + 1] = ${N.sub}(_joined, _i, _i) end
  return ${N.concat}(_out)
end
local _cvar = ${seedExpr} % 3
local _cmults = {37,73,111,149,197,233}
local _cinvs = {173,249,143,189,13,89}
local _eA = ${P.dn}(${encName("_mzq4x8kv2n")})
local _eV = ${P.dn}(${encName("_pw7n3kd9xq")})
local _eD = ${P.dn}(${encName("delta")})
local _eG = ${P.dn}(${encName("guardian")})
local _eT = ${P.dn}(${encName("tick")})
local _eF = ${P.dn}(${encName("'for' initial value must be a number")})
local _eS1 = ${P.dn}(${encName("_ts5q8mw3")})
local _eS2 = ${P.dn}(${encName("_bq7x2kd9")})
local _eS3 = ${P.dn}(${encName("_br3k9pw2")})
local _eS4 = ${P.dn}(${encName("_bx9m4zq7")})
local _eS5 = ${P.dn}(${encName("_bn4p8hw3")})
local _eS6 = ${P.dn}(${encName("_bs6w3kd8")})
local _eS7 = ${P.dn}(${encName("_bh2z9mq4")})
local _eS8 = ${P.dn}(${encName("_bd8v5pw7")})
local _eTy1 = ${P.dn}(${encName("table")})
local _eTy2 = ${P.dn}(${encName("function")})
local _eTy3 = ${P.dn}(${encName("number")})
local _eTy4 = ${P.dn}(${encName("string")})
local _eAtd = ${P.dn}(${encName("_hj5t8rw2qm")})
-- once per ~64ms of CPU work so a large payload initializes over
-- several frames instead of freezing the client (reported as a
-- scheduler-sensitive AT probes are never interrupted. pcall
local _yClock = ${P.rm}(${P.ol}, ${encName("clock")})
local _yWait = nil
do
  local _task = ${P.rs}(${encName("task")})
  if _task ~= nil then _yWait = ${P.rm}(_task, ${encName("wait")}) end
end
local _yInit = true
local _yLast = 0
if _yClock ~= nil then
  local _okY, _cvY = ${N.pcall}(_yClock)
  if _okY and ${N.type}(_cvY) == _eTy3 then _yLast = _cvY end
end
local function _yAtdVal()
  if ${P.gv} ~= nil and ${P.gv}[_eAtd] ~= nil then return ${P.gv}[_eAtd] end
  if ${P.ev} ~= nil and ${P.ev}[_eAtd] ~= nil then return ${P.ev}[_eAtd] end
  if _G ~= nil and _G[_eAtd] ~= nil then return _G[_eAtd] end
  return nil
end
local _yAtd0 = _yAtdVal()
local _yAtDone = false
local function _yld()
  if not _yInit or _yWait == nil or _yClock == nil then return end
  local _now = _yClock()
  if _now - _yLast >= 0.064 then
    _yLast = _now
    ${N.pcall}(_yWait)
    _yLast = _yClock()
  end
end
local function _yldUser()
  if not _yInit then return end
  if not _yAtDone then
    local _v = _yAtdVal()
    if _v == nil or _v == _yAtd0 then return end
    _yAtDone = true
  end
  _yld()
end
local _obsBack = ${P.sm}({}, { ["\\95\\95\\109\\111\\100\\101"] = "\\107" })
local _obsLen = function(_p) return #_obsBack[_p] end
local _obsToStr = function()
  _hb = 1
  _tamper = 1
  return ${P.dn}(${encName("table: 0x0")})
end
local _obsIter = function()
  _hb = 1
  _tamper = 1
  local _sent = false
  return function()
    if _sent then return nil end
    _sent = true
    return 1, 0
  end
end
local function _obsTable()
  local _backing = {}
  local _len = 0
  local _proxy = ${P.sm}({}, {
    [${P.dn}(${encName("__index")})] = _backing,
    [${P.dn}(${encName("__newindex")})] = _backing,
    [${P.dn}(${encName("__len")})] = _obsLen,
    [${P.dn}(${encName("__tostring")})] = _obsToStr,
    [${P.dn}(${encName("__iter")})] = _obsIter,
  })
  _obsBack[_proxy] = _backing
  return _proxy, function(_k, _v)
    _backing[_k] = _v
    if _k > _len then _len = _k end
  end
end
local _ks = {}
do
  local _state = ${N.bxor}(${seedExpr}, 1592594996)
  if _state == 0 then _state = 19088743 end
  for i = 1, 1024 do
    _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
    _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
    _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
    _ks[i] = _state % 256
  end
end
local _fmt3 = ${external ? "_pkg[12] == 3" : (fmt3 ? "true" : "false")}
local _fmt2 = ${external ? "_pkg[12] >= 2" : (fmt2 ? "true" : "false")}
local function _xs(_x)
  _x = ${N.bxor}(_x, (_x * 8192) % 4294967296)
  _x = ${N.bxor}(_x, ${N.floor}(_x / 131072))
  _x = ${N.bxor}(_x, (_x * 32) % 4294967296)
  return _x
end
local _lzT, _lzSwap, _lzXor, _viInv = 128, 0, 0, 1
if _fmt2 then
  local _fh = _xs(_xs(${N.bxor}(${seedExpr}, 1280982049)))
  _lzT = 96 + _fh % 49
  _lzSwap = ${N.floor}(_fh / 256) % 2
  _lzXor = ${N.floor}(_fh / 65536)
  local _odd = 1 + 2 * (${N.floor}(_fh / 32) % 128)
  for _oi = 1, 255, 2 do
    if (_odd * _oi) % 256 == 1 then _viInv = _oi break end
  end
end
local function _unmix(_v, _salt)
  if not _fmt2 then return _v end
  return ${N.bxor}(_v, _xs(_xs(${N.bxor}(${seedExpr}, _salt))))
end
local function _unchain(_t, _salt)
  if not _fmt2 then return _t end
  local _state = ${N.bxor}(${seedExpr}, _salt)
  if _state == 0 then _state = 19088743 end
  local _prev = ${N.floor}(${seedExpr} / 16777216) % 256
  for i = 1, #_t do
    _state = _xs(_state)
    if i % 8192 == 0 then _yld() end
    local _c = _t[i]
    _t[i] = ${N.bxor}(${N.bxor}(_c, _state % 256), _prev)
    _prev = _c
  end
  return _t
end
local _stCanon = {}
local _decoySt = {}
local _oldTab = {}
do
  local _ss = ${N.bxor}(${xorShare(stSeed)[0]}, ${xorShare(stSeed)[1]})
  local _seen = {}
  local function _nextSt()
    while true do
      _ss = _xs(_ss)
      local _v = 100000 + _ss % 900000
      if _seen[_v] == nil then _seen[_v] = 1 return ${N.bxor}(_v * ${dispMul} + ${dispAdd}, ${dispXor}) end
    end
  end
  for i = 1, ${allOps.length} do _stCanon[i] = _nextSt() end
  for i = 1, ${decoyCount} do _decoySt[i] = _nextSt() end
${external ? `  for i = 1, #_perm do
    local _canon = _perm[i]
    if _canon ~= nil then _oldTab[i] = _stCanon[_canon + 1] end
  end` : `  local _ord = {${opId.join(",")}}
  for i = 1, #_ord do _oldTab[_ord[i] + 1] = _stCanon[i] end`}
end
${external ? "" : chunkGroupSrc[1]}
${external ? "" : `local _kShareA = {${keyShareA.join(",")}}
local _nShareA = {${nonceShareA.join(",")}}`}
local _atab = {}
do
  local _s0v = ${seedExpr} % 1024
  for i = 0, 1023 do _atab[i + 1] = (_s0v + i * 567) % 1024 end
end
local _ksRot = {}
local function _ksFor(_ko)
  local _r = _ksRot[_ko]
  if _r then return _r end
  _r = {}
  for i = 0, 1023 do _r[i + 1] = _ks[(i + _ko) % 1024 + 1] end
  _ksRot[_ko] = _r
  return _r
end
local _kTabCache = {}
local function _kTabs(_mod)
  if _mod > 16384 then return nil, nil end
  local _e = _kTabCache[_mod]
  if _e then return _e[1], _e[2] end
  local _k1 = 2654435761 % _mod
  local _k2 = 2246822519 % _mod
  local _tb, _tc2 = {}, {}
  for i = 0, _mod - 1 do
    _tb[i + 1] = (i * _k1) % _mod
    _tc2[i + 1] = (i * _k2) % _mod
  end
  _kTabCache[_mod] = { _tb, _tc2 }
  return _tb, _tc2
end
local ${N.env} = ${P.ev}
local ${N.genv} = ${executorGlobals ? P.gv : "nil"}
local _hb = 0
local _tamper = 0
local _tp1, _tp2, _tp3 = 0, 0, 0
local _obsMt = {
  [${P.dn}(${encName("__tostring")})] = function()
    _hb = 1
    _tamper = 1
    _tp1 = 1
    return ${P.dn}(${encName("table: 0x0")})
  end,
  [${P.dn}(${encName("__pairs")})] = function()
    _hb = 1
    _tamper = 1
    local _sent = false
    return function()
      if _sent then return nil end
      _sent = true
      return 1, 0
    end
  end,
  [${P.dn}(${encName("__iter")})] = function()
    _hb = 1
    _tamper = 1
    local _sent = false
    return function()
      if _sent then return nil end
      _sent = true
      return 1, 0
    end
  end,
}
do
  local _di = ${P.rm}(${P.dl}, ${encName("info")})
  if _di == nil then
    ${strictEnv ? "_hb = 1" : ""}
  else
    for _, _f in ${P.ip}({ ${N.byte}, ${N.char}, ${N.sub}, ${N.concat}, ${N.floor},
      ${N.bxor}, ${N.band}, ${N.type}, ${N.tostr}, ${N.pcall}, ${N.error} }) do
      local _okI, _src = ${N.pcall}(_di, _f, ${P.dn}(${encName("s")}))
      if _okI and ${N.type}(_src) == _eTy4 and _src ~= "" and _src ~= ${P.dn}(${encName("[C]")}) and _src ~= ${P.dn}(${encName("C")}) then
        _hb = 1
      end
      local _okL, _ln = ${N.pcall}(_di, _f, ${P.dn}(${encName("l")}))
      if _okL and ${N.type}(_ln) == _eTy3 and _ln > 0 then _hb = 1 end
    end
    local _own = function() return 1 end
    local _okO, _osrc = ${N.pcall}(_di, _own, ${P.dn}(${encName("s")}))
    if not _okO or _osrc == ${P.dn}(${encName("[C]")}) or _osrc == ${P.dn}(${encName("C")}) then _hb = 1 end
    local _okOl, _oln = ${N.pcall}(_di, _own, ${P.dn}(${encName("l")}))
    if not _okOl or _oln == -1 then _hb = 1 end
    local _tb = ${P.rm}(${P.dl}, ${encName("traceback")})
    if _tb ~= nil then
      local _okT, _tv = ${N.pcall}(_tb)
      if not _okT or ${N.type}(_tv) ~= _eTy4 or #_tv == 0 then
        ${strictEnv ? "_hb = 1" : ""}
      end
    elseif ${strictEnv ? "true" : "false"} then
      _hb = 1
    end
  end
  -- Lua semantics that hold on a genuine executor.
  local _clk = ${P.rm}(${P.ol}, ${encName("clock")})
  local _nv = 0
  if _clk ~= nil then
    local _okC, _cv = ${N.pcall}(_clk)
    if _okC and ${N.type}(_cv) == _eTy3 then _nv = _cv end
  end
  local _n1 = ${N.floor}((_nv % 1) * 1000003) + (${seedExpr} % 9973)
  local _b1 = _n1 % 251 + 1
  local _b2 = (_n1 * 7) % 251 + 1
  local _canary = ${N.char}(_b1, _b2, 65 + _n1 % 26, 97 + (_n1 * 3) % 26)
  local _okE, _errE = ${N.pcall}(function() ${N.error}(_canary, 0) end)
  if _okE or _errE ~= _canary then _hb = 1 end
  if ${N.byte}(_canary, 1) ~= _b1 or ${N.byte}(_canary, 2) ~= _b2 then _hb = 1 end
  if ${N.bxor} ~= nil and ${N.bxor}(_n1, _n1) ~= 0 then _hb = 1 end
  if ${N.floor}(-1.5) ~= -2 then _hb = 1 end
  if ${N.select}(${P.ch}(35), ${N.pcall}(function(_a, _b) return _a, _b end, _n1)) ~= 3 then _hb = 1 end
  if ("")[${P.dn}(${encName("byte")})] ~= ${N.byte} then _hb = 1 end
  if ${P.rs}(${encName("type")}) ~= ${N.type} then _hb = 1 end
  if ${P.rs}(${encName("pcall")}) ~= ${N.pcall} then _hb = 1 end
  local _ccreate = ${P.rm}(${P.cl}, ${encName("create")})
  local _cresume = ${P.rm}(${P.cl}, ${encName("resume")})
  local _crunning = ${P.rm}(${P.cl}, ${encName("running")})
  if _ccreate ~= nil and _cresume ~= nil and _crunning ~= nil then
    local _co = _ccreate(function() return _crunning() end)
    local _okR, _rv = _cresume(_co)
    if not _okR or _rv ~= _co then _hb = 1 end
  elseif ${strictEnv ? "true" : "false"} then
    _hb = 1
  end
end
local function ${N.sink}()
  if ${N.genv} ~= nil and ${N.genv}[_eA] ~= nil then return ${N.genv}[_eA] end
  if ${N.env} ~= nil and ${N.env}[_eA] ~= nil then return ${N.env}[_eA] end
  if _G ~= nil and _G[_eA] ~= nil then return _G[_eA] end
  return nil
end
local ${N.sinkc} = nil
local ${N.deltac} = 0
local ${N.noc} = {}
local ${N.pool} = {}
local _poolN = 0
local _clearR = ${P.tcl}
if _clearR == nil then
  _clearR = function(_t) for _k in ${N.pairs}(_t) do _t[_k] = nil end end
end
local function ${N.pgt}(_mr)
  if _mr <= ${poolThresh} and _poolN > 0 then
    local _R = ${N.pool}[_poolN]
    ${N.pool}[_poolN] = nil
    _poolN = _poolN - 1
    return _R
  end
${poolStrategy === 1 ? `  if ${P.tc} ~= nil then
    local _cap = _mr
    if _cap > 128 then _cap = 128 end
    return ${P.tc}(_cap)
  end
` : ""}  return {}
end
local ${N.protos} = {}
local function ${N.sdl}(_v)
  if _v ~= ${N.deltac} then
    ${N.deltac} = _v
    for _pi = 1, #${N.protos} do
      local _kd = ${N.protos}[_pi].Kdec
      if _kd ~= nil then
        for _ki = 1, ${N.protos}[_pi]._nk or 0 do _kd[_ki] = ${N.noc} end
      end
    end
  end
end
local function ${N.delta}()
  local _s = ${N.sinkc}
  if _s == nil then
    _s = ${N.sink}()
    if _s ~= nil then ${N.sinkc} = _s end
  end
  if _s ~= nil and ${N.type}(_s[_eD]) == _eTy3 then
    ${N.sdl}(_s[_eD])
    return (_s[_eD] + (_hb + _tamper + _tp1 * 3 + _tp2 * 5 + _tp3 * 7) * 2246822519) % 4294967296
  end
  return (_hb + _tamper + _tp1 * 3 + _tp2 * 5 + _tp3 * 7) * 2246822519 % 4294967296
end
local _empty = { n = 0 }
local ${N.vmc} = ${P.sm}({}, { ["\\95\\95\\109\\111\\100\\101"] = "\\107" })
local ${N.handlers} = {
  ${name("h")} = ${N.pcall}, ${name("h")} = ${N.bxor}, ${name("h")} = ${N.concat},
  ${name("h")} = ${N.floor}, ${name("h")} = ${N.rawget},
}
local ${N.tick} = 0
local ${N.chash} = 0
local ${N.gcache} = {}
local ${N.se} = ${external ? "_pkg[13] ~= 1" : (params.staticEnv === false ? "false" : "true")}
local _rehashPi = 1
local _rehashIi = 1
local _rehashH = nil
local _wipePi = 1
local _wipeKi = 1
local function ${N.gtk}()
  _yldUser()
  ${N.gcache} = {}
  if #${N.protos} > 0 then
    local _budget = 24
    while _budget > 0 do
      local _p = ${N.protos}[_rehashPi]
      if _p.cOp == nil then
        _rehashPi = _rehashPi % #${N.protos} + 1
        _budget = _budget - 1
      elseif _rehashH == nil then
        local _h = 2166136261 % 2147483647
        _h = (_h * 31 + _p.nParams % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.maxRegs % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.minB % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.minC % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.nIns % 1000003 + 7) % 2147483647
        _h = (_h * 31 + (_p._nk or 0) % 1000003 + 7) % 2147483647
        _rehashH = _h
        _rehashIi = 1
      end
      if _p.cOp ~= nil then
      local _n = _p.nIns
      local _h = _rehashH
      while _budget > 0 and _rehashIi <= _n do
        local _i = _rehashIi
        _h = (_h * 31 + _p.cOp[_i] % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.cA[_i] % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.cB[_i] % 1000003 + 7) % 2147483647
        _h = (_h * 31 + _p.cC[_i] % 1000003 + 7) % 2147483647
        _rehashIi = _i + 1
        _budget = _budget - 1
      end
      _rehashH = _h
      if _rehashIi > _n then
        _h = (_h * 31 + _p.hash % 1000003 + 7) % 2147483647
        if _h ~= _p.encHash and _tamper == 0 then
          _tamper = 1
          _hb = 1
          _tp2 = 1
          for _pi2 = 1, #${N.protos} do
            local _kd = ${N.protos}[_pi2].Kdec
            if _kd ~= nil then
              for _ki2 = 1, ${N.protos}[_pi2]._nk or 0 do _kd[_ki2] = ${N.noc} end
            end
          end
        end
        _rehashH = nil
        _rehashPi = _rehashPi % #${N.protos} + 1
        _budget = _budget - 1
      end
      end
    end
    -- loop itself is bounded and the re-decode cost is paid only
    local _wb = 64
    while _wb > 0 do
      local _p = ${N.protos}[_wipePi]
      local _kd = _p.Kdec
      local _nk = _kd and (_p._nk or 0) or 0
      while _wb > 0 and _wipeKi <= _nk do
        _kd[_wipeKi] = ${N.noc}
        _wipeKi = _wipeKi + 1
        _wb = _wb - 1
      end
      if _wipeKi > _nk then
        _wipeKi = 1
        _wipePi = _wipePi % #${N.protos} + 1
        _wb = _wb - 1
      end
    end
  end
  local _s = ${N.sink}()
  if _s ~= nil then
    ${N.sinkc} = _s
${atMix ? `    if ${N.type}(_s[_eD]) == _eTy3 then ${N.sdl}(_s[_eD]) end
` : ``}    if ${N.type}(_s[_eG]) == _eTy1 and ${N.type}(_s[_eG][_eT]) == _eTy2 then
      local _passHash = ${N.chash}
      if _tamper ~= 0 or _tp2 ~= 0 then _passHash = (_passHash + 2246822519) % 4294967296 end
      ${N.pcall}(_s[_eG][_eT], _passHash, ${N.handlers})
    end
  end
end
${external ? "" : chunkGroupSrc[2]}
local function ${N.getg}(_name)
  if ${N.genv} ~= nil then
    local _v = ${N.genv}[_name]
    if _v ~= nil then return _v end
  end
  local _v = ${N.env}[_name]
  if _v ~= nil then return _v end
  if _G ~= nil then
    _v = _G[_name]
    if _v ~= nil then return _v end
  end
  if _name == _eS1 then return ${N.tostr} end
  if _name == _eS2 then return ${N.band} end
  if _name == _eS3 then return ${P.bo} end
  if _name == _eS4 then return ${N.bxor} end
  if _name == _eS5 then return ${P.bn} end
  if _name == _eS6 then return ${P.ls} end
  if _name == _eS7 then return ${P.rs2} end
  if _name == _eS8 then return function(a, b) return ${N.floor}(a / b) end end
  return nil
end
${external
  ? `local ${N.blob} = _pkg[1]
local ${N.key} = _pkg[2]
local ${N.nonce} = _pkg[3]`
  : `${chunkGroupSrc[3]}
local ${N.blob}
${blobAssembly}
local _kShareB = {${shareExprs(keyShareB)}}
local _nShareB = {${shareExprs(nonceShareB)}}
local ${N.key} = {}
local ${N.nonce} = {}
for i = 1, 32 do ${N.key}[i] = ${N.bxor}(${N.bxor}(_kShareA[i], _kShareB[i]), _ks[((i - 1) * 7) % 1024 + 1]) end
for i = 1, 12 do ${N.nonce}[i] = ${N.bxor}(${N.bxor}(_nShareA[i], _nShareB[i]), _ks[((i - 1) * 7) % 1024 + 1]) end
_kShareA = nil
_kShareB = nil
_nShareA = nil
_nShareB = nil`}
${hasDeltaPad ? `${external ? "if _pkg[9] ~= 0 then\n" : ""}do
  local _pad = 0
  if ${N.genv} ~= nil and ${N.type}(${N.genv}[_eV]) == _eTy3 then
    _pad = ${N.genv}[_eV]
  elseif ${N.type}(${N.env}[_eV]) == _eTy3 then
    _pad = ${N.env}[_eV]
  elseif _G ~= nil and ${N.type}(_G[_eV]) == _eTy3 then
    _pad = _G[_eV]
  end
  for i = 1, 32 do
    local _pb = ${N.floor}(_pad / 256 ^ ((i - 1) % 4)) % 256
    ${N.key}[i] = ${N.bxor}(${N.key}[i], _pb)
  end
end${external ? "\nend" : ""}` : ``}
_unchain(${N.key}, 1262836001)
_unchain(${N.nonce}, 1313820227)
${(external || contextBound) ? `${external ? "if _pkg[11] == 1 then\n" : ""}do
  local _ctxId = 0
  local _okCtx, _ctxVal = ${N.pcall}(function() return ${P.rs}(${encName("game")})[${P.dn}(${encName("PlaceId")})] end)
  if _okCtx and ${N.type}(_ctxVal) == _eTy3 then _ctxId = _ctxVal end
  if _ctxId == 0 then ${N.error}(104729) end
  local _ctxState = ${N.bxor}(${N.bxor}(_ctxId % 4294967296, (${N.floor}(_ctxId / 4294967296) * 2654435761) % 4294967296), 2654435769)
  if _ctxState == 0 then _ctxState = 305419896 end
  for i = 1, 32 do
    _ctxState = ${N.bxor}(_ctxState, (_ctxState * 8192) % 4294967296)
    _ctxState = ${N.bxor}(_ctxState, ${N.floor}(_ctxState / 131072))
    _ctxState = ${N.bxor}(_ctxState, (_ctxState * 32) % 4294967296)
    ${N.key}[i] = ${N.bxor}(${N.key}[i], _ctxState % 256)
  end
end${external ? "\nend" : ""}` : ``}
local function ${N.b85}(_s, _len)
  local _out = {}
  local _pos = 0
  local _sn = #_s
  local _groups = ${N.floor}(_sn / 5)
  for _g = 0, _groups - 1 do
    local _i = _g * 5 + 1
    local _a, _b, _c, _d, _e = ${N.byte}(_s, _i, _i + 4)
    local _acc = (((_a - 33) * 85 + (_b - 33)) * 85 + (_c - 33)) * 85 + (_d - 33)
    _acc = _acc * 85 + (_e - 33)
    _out[_pos + 4] = _acc % 256
    _acc = ${N.floor}(_acc / 256)
    _out[_pos + 3] = _acc % 256
    _acc = ${N.floor}(_acc / 256)
    _out[_pos + 2] = _acc % 256
    _out[_pos + 1] = ${N.floor}(_acc / 256)
    _pos = _pos + 4
    if _g % 8192 == 8191 then _yld() end
  end
  for i = _len + 1, _pos do _out[i] = nil end
  return _out
end
local function ${N.chacha}(_key, _nonce, _input)
  local _consts = { ${chConsts.map(([a,b]) => `${N.bxor}(${a}, ${b})`).join(", ")} }
  local function _word(_t, _i)
    return _t[_i] + _t[_i + 1] * 256 + _t[_i + 2] * 65536 + _t[_i + 3] * 16777216
  end
  local _out = {}
  local _counter = 0
  local _pos = 1
  local _inLen = #_input
  local _cpA = {${chPerm.slice(0,4).join(",")}}
  local _cpB = {${chPerm.slice(4,12).join(",")}}
  local _cpC = {${chPerm.slice(13,16).join(",")}}
  local _cpAll = {${chPerm.join(",")}}
  local _st = {}
  local _w = {}
  local function _qr(${qrOrder.join(", ")})
    _w[a] = (_w[a] + _w[b]) % 4294967296
    _w[d] = ${N.lrot}(${N.bxor}(_w[d], _w[a]), 16)
    _w[c] = (_w[c] + _w[d]) % 4294967296
    _w[b] = ${N.lrot}(${N.bxor}(_w[b], _w[c]), 12)
    _w[a] = (_w[a] + _w[b]) % 4294967296
    _w[d] = ${N.lrot}(${N.bxor}(_w[d], _w[a]), 8)
    _w[c] = (_w[c] + _w[d]) % 4294967296
    _w[b] = ${N.lrot}(${N.bxor}(_w[b], _w[c]), 7)
  end
  while _pos <= _inLen do
    for i = 1, 4 do _st[_cpA[i]] = _consts[i] end
    for i = 0, 7 do _st[_cpB[i + 1]] = _word(_key, i * 4 + 1) end
    _st[${chPerm[12]}] = _counter
    for i = 0, 2 do _st[_cpC[i + 1]] = _word(_nonce, i * 4 + 1) end
    for i = 1, 16 do _w[i] = _st[i] end
    for _round = 1, 10 do
      ${qrCall(1,5,9,13)}
      ${qrCall(2,6,10,14)}
      ${qrCall(3,7,11,15)}
      ${qrCall(4,8,12,16)}
      ${qrCall(1,6,11,16)}
      ${qrCall(2,7,12,13)}
      ${qrCall(3,8,9,14)}
      ${qrCall(4,5,10,15)}
    end
    for i = 1, 16 do
      local _slot = _cpAll[i]
      local _wordOut = (_w[_slot] + _st[_slot]) % 4294967296
      for j = 0, 3 do
        if _pos <= _inLen then
          _out[_pos] = ${N.bxor}(_input[_pos], _wordOut % 256)
          _pos = _pos + 1
        end
        _wordOut = ${N.floor}(_wordOut / 256)
      end
    end
    _counter = _counter + 1
    if _counter % 256 == 0 then _yld() end
  end
  return _out
end
local function ${N.lz}(_input)
  local _out = {}
  local _pos = 1
  local _i = 1
  local _inLen = #_input
  local _yTick = 0
  while _i <= _inLen do
    _yTick = _yTick + 1
    if _yTick % 8192 == 0 then _yld() end
    local _ctrl = _input[_i]
    _i = _i + 1
    if _ctrl < _lzT then
      local _len = _ctrl + 1
      for j = 1, _len do
        _out[_pos] = _input[_i]
        _pos = _pos + 1
        _i = _i + 1
      end
    else
      local _len = _ctrl - _lzT + 3
      local _ov = _lzSwap == 1 and (_input[_i + 1] * 256 + _input[_i]) or (_input[_i] * 256 + _input[_i + 1])
      local _off = ${N.bxor}(_ov, _lzXor)
      _i = _i + 2
      local _start = _pos - _off
      for j = 0, _len - 1 do
        _out[_pos] = _out[_start + j]
        _pos = _pos + 1
      end
    end
  end
  return _out
end

local _rawBytes = nil
local _segLeft = 0
local _rcPool = {}
local function _rcd(_data, _plainLen, _pid, _sid)
  local _state = ${N.bxor}(${seedExpr}, ${N.bxor}((_pid + 1) * 2654435761 % 4294967296, (_sid + 1) * 2246822507 % 4294967296))
  if _state == 0 then _state = 19088743 end
  local _pair = _rcPool[#_rcPool]
  _rcPool[#_rcPool] = nil
  if _pair == nil then _pair = { {}, {} } end
  local _prob = _pair[1]
  local _perm = _pair[2]
  for i = 1, 256 do
    _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
    _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
    _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
    _prob[i] = 192 + _state % 641
    _perm[i] = i
  end
  for i = 256, 2, -1 do
    _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
    _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
    _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
    local _j = _state % i + 1
    local _t = _perm[i]
    _perm[i] = _perm[_j]
    _perm[_j] = _t
  end
  local _ratePow = 2 ^ (4 + ${N.floor}(${seedExpr} / 2 ^ (_sid * 3)) % 3)
  local _range = 4294967295
  local _code = 0
  local _pos = 1
  for i = 1, 5 do
    _code = _code * 256 + (_data[_pos] or 0)
    _pos = _pos + 1
  end
  local _out = {}
  local _prevBase = 0
  for _i = 1, _plainLen do
    local _prefix = 1
    local _byte = 0
    for _bit = 1, 8 do
      local _ci = _perm[_prevBase + _prefix % 32 + 1]
      local _p = _prob[_ci]
      local _bound = ${N.floor}(_range / 1024) * _p
      local _b
      if _code >= _range - _bound then
        _b = 1
        _code = _code - (_range - _bound)
        _range = _bound
        _prob[_ci] = _p + ${N.floor}((1024 - _p) / _ratePow)
      else
        _b = 0
        _range = _range - _bound
        _prob[_ci] = _p - ${N.floor}(_p / _ratePow)
      end
      _byte = _byte * 2 + _b
      _prefix = _prefix * 2 + _b
      while _range < 16777216 do
        _range = _range * 256
        _code = (_code % 16777216) * 256 + (_data[_pos] or 0)
        _pos = _pos + 1
      end
    end
    _out[_i] = _byte
    _prevBase = ${N.floor}(_byte / 32) * 32
    if _i % 4096 == 0 then _yld() end
  end
  _rcPool[#_rcPool + 1] = _pair
  return _out
end
local function _segPlain(_off, _len, _segIdx)
  local _t = {}
  for i = 1, _len do _t[i] = _rawBytes[_off + i] end
  _t = _unchain(_t, ${N.bxor}(2970340094, _segIdx))
  local _ns = {}
  for i = 1, 12 do _ns[i] = ${N.nonce}[i] end
  for i = 0, 3 do
    _ns[9 + i] = ${N.bxor}(_ns[9 + i], ${N.floor}(_segIdx / 256 ^ i) % 256)
  end
  return ${N.chacha}(${N.key}, _ns, _t)
end
local function _mkReader(_data)
  local _pos = 1
  local function _rd()
    local _v = 0
    local _shift = 1
    while true do
      local _b = _data[_pos]
      if _fmt2 then _b = ${N.bxor}((_b * _viInv) % 256, _ks[(_pos - 1) % 1024 + 1]) end
      _pos = _pos + 1
      _v = _v + (_b % 128) * _shift
      if _b < 128 then break end
      _shift = _shift * 128
    end
    return _v
  end
  return _rd, function() return _pos end, function(_v) _pos = _v end
end
local function _fnvTab(_t)
  local _h = 2166136261
  for i = 1, #_t do
    if i % 16384 == 0 then _yld() end
    _h = ${N.bxor}(_h, _t[i])
    _h = ((_h % 65536) * 16777619 + (${N.floor}(_h / 65536) * 16777619 % 65536) * 65536) % 4294967296
  end
  return _h
end
${diagLine("wrap_b85")}_rawBytes = ${N.b85}(${N.blob}, ${external ? "_pkg[7]" : blobLen})
if _fmt3 then
  local _hrd = _mkReader(_rawBytes)
  local _indexOff = _hrd()
  local _indexLen = _hrd()
  local _indexCompLen = _hrd()
  local _nprotos = _hrd()
  ${diagLine("wrap_decrypt")}local _indexComp = _rcd(_segPlain(_indexOff, _indexLen, 0), _indexCompLen, 0, 9)
  local _indexPlain = ${N.lz}(_indexComp)
  ${diagLine("wrap_inflate")}
  ${N.fnv} = _fnvTab(_indexPlain)
  if ${N.bxor}(${N.fnv}, _unmix(${external ? "_pkg[5]" : `${N.bxor}(${checksumShareA}, ${checksumShareB})`}, 3320582708)) ~= 0 then _tamper = 1 _tp3 = 1 ${N.error}(104729) end
  ${diagLine("wrap_verify")}
  local ${N.data} = _indexPlain
  local ${N.pos} = 1
  local function ${N.reader}()
    local _v = 0
    local _shift = 1
    while true do
      local _b = ${N.data}[${N.pos}]
      _b = ${N.bxor}((_b * _viInv) % 256, _ks[(${N.pos} - 1) % 1024 + 1])
      ${N.pos} = ${N.pos} + 1
      _v = _v + (_b % 128) * _shift
      if _b < 128 then break end
      _shift = _shift * 128
    end
    return _v
  end
  local _nprotosIdx = ${N.reader}()
  for _pi = 1, _nprotosIdx do
    if _pi % 128 == 0 then _yld() end
    local _proto = { id = _pi - 1 }
    _proto.nParams = ${N.reader}()
    local _vflags = ${N.data}[${N.pos}]
    ${N.pos} = ${N.pos} + 1
    _proto.isVararg = _vflags % 2 == 1
    _proto.usesVararg = ${N.floor}(_vflags / 2) % 2 == 1
    _proto.maxRegs = ${N.reader}()
    _proto.regionMode = ${N.reader}()
    _proto.splitIndex = ${N.reader}()
    local _nk = ${N.reader}()
    _proto._nk = _nk
    -- allocate them. Guardian paths already nil-guard Kdec.
    ${P.sm}(_proto, _obsMt)
    _proto.cipherMod = ${N.reader}()
${streamCipher ? `    if _proto.cipherMod > 0 then
      _proto._mod = _proto.cipherMod
      _proto._s0 = ${seedExpr} % 1024
      _proto._k0 = 567
      _proto._s1 = ${seedExpr} % _proto._mod
      _proto._k1 = 2654435761 % _proto._mod
      _proto._s2 = (${seedExpr} * 31) % _proto._mod
      _proto._k2 = 2246822519 % _proto._mod
    else
      _proto._mod = 9007199254740992
      _proto._s0, _proto._k0, _proto._s1, _proto._k1, _proto._s2, _proto._k2 = ${seedExpr} % 1024, 567, 0, 0, 0, 0
    end
` : ``}    local _minB = ${N.reader}()
    if _minB % 2 == 0 then _proto.minB = _minB / 2 else _proto.minB = -(_minB + 1) / 2 end
    local _minC = ${N.reader}()
    if _minC % 2 == 0 then _proto.minC = _minC / 2 else _proto.minC = -(_minC + 1) / 2 end
    _proto.nIns = ${N.reader}()
    local _nchild = ${N.reader}()
    _proto.childIds = {}
    for _ci = 1, _nchild do _proto.childIds[_ci] = ${N.reader}() end
    local _nup = ${N.reader}()
    _proto.upvalues = {}
    for _ui = 1, _nup do
      local _uv = ${N.reader}()
      if _uv % 2 == 0 then _proto.upvalues[_ui] = _uv / 2
      else _proto.upvalues[_ui] = -(_uv + 1) / 2 end
    end
    _proto.hash = ${N.reader}()
    _proto.encHash = ${N.reader}()
    _proto._dseed = ${N.reader}()
    local _nchk = ${N.reader}()
    local _kchk = {}
    local _pcAcc = 0
    for _ci2 = 1, _nchk do
      _pcAcc = _pcAcc + ${N.reader}()
      _kchk[_pcAcc] = ${N.reader}()
    end
    _proto._kchk = _kchk
    _proto._segOff = _indexOff + _indexLen + ${N.reader}()
    _proto._segLen = ${N.reader}()
    _proto._segHash = ${N.reader}()
    _proto._segIdx = ${N.reader}()
    ${N.protos}[_pi] = _proto
  end
  for _pi = 1, _nprotosIdx do
    local _proto = ${N.protos}[_pi]
    _proto.children = {}
    for _ci = 1, #_proto.childIds do
      _proto.children[_ci] = ${N.protos}[_proto.childIds[_ci] + 1]
    end
    _proto.childIds = nil
  end
  -- (the old _segLeft = all protos) kept the container and key
  do
    local _stack = { ${N.protos}[1] }
    local _reach = 0
    while #_stack > 0 do
      local _p = _stack[#_stack]
      _stack[#_stack] = nil
      if _p ~= nil and _p._reach == nil then
        _p._reach = 1
        _reach = _reach + 1
        for _ci = 1, #_p.children do
          _stack[#_stack + 1] = _p.children[_ci]
        end
      end
    end
    _segLeft = _reach
  end
  for _pi = 1, _nprotosIdx do
    ${N.chash} = (${N.chash} * 31 + ${N.protos}[_pi].hash + ${N.protos}[_pi].nIns * 4) % 4294967296
  end
  local _expect = _unmix(${external ? "_pkg[10]" : `${N.bxor}(${expectShareA}, ${expectShareB})`}, 3850016886)
  if _expect ~= nil and _expect ~= 0 and _expect ~= ${N.chash} then
    _hb = 1
    _tamper = 1
    _tp2 = 1
  end
  for i = 1, #_indexPlain do _indexPlain[i] = 0 end
  _indexPlain = nil
  _indexComp = nil
else
local _encBytes = _unchain(_rawBytes, 2970340094)
${diagLine("wrap_b85")}local _compBytes = ${N.chacha}(${N.key}, ${N.nonce}, _encBytes)
${diagLine("wrap_decrypt")}local ${N.data} = ${N.lz}(_compBytes)
${diagLine("wrap_inflate")}
local ${N.fnv} = 2166136261
for i = 1, #${N.data} do
  local _db = ${N.data}[i]
  if _db == nil then ${N.error}(104729) end
  ${N.fnv} = ${N.bxor}(${N.fnv}, _db)
  ${N.fnv} = ((${N.fnv} % 65536) * 16777619 + ((${N.floor}(${N.fnv} / 65536) * 16777619) % 65536) * 65536) % 4294967296
end
if ${N.bxor}(${N.fnv}, _unmix(${external ? "_pkg[5]" : `${N.bxor}(${checksumShareA}, ${checksumShareB})`}, 3320582708)) ~= 0 then _tamper = 1 ${N.error}(104729) end
${diagLine("wrap_verify")}
local ${N.pos} = 1
local function ${N.reader}()
  local _v = 0
  local _shift = 1
  while true do
    local _b = ${N.data}[${N.pos}]
    if _fmt2 then _b = ${N.bxor}((_b * _viInv) % 256, _ks[(${N.pos} - 1) % 1024 + 1]) end
    ${N.pos} = ${N.pos} + 1
    _v = _v + (_b % 128) * _shift
    if _b < 128 then break end
    _shift = _shift * 128
  end
  return _v
end
local function _rawStr(_off, _len)
  if _len == 0 then return "" end
  if _len <= 1024 then
    return ${N.char}(${N.unpack}(${N.data}, _off, _off + _len - 1))
  end
  local _parts = {}
  local _p = _off
  local _remain = _len
  while _remain > 0 do
    local _take = _remain
    if _take > 1024 then _take = 1024 end
    _parts[#_parts + 1] = ${N.char}(${N.unpack}(${N.data}, _p, _p + _take - 1))
    _p = _p + _take
    _remain = _remain - _take
  end
  return ${N.concat}(_parts)
end
local _nprotos = ${N.reader}()
for _pi = 1, _nprotos do
  local _proto = { id = _pi - 1 }
  _proto.nParams = ${N.reader}()
  local _vflags = ${N.data}[${N.pos}]
  ${N.pos} = ${N.pos} + 1
  _proto.isVararg = _vflags % 2 == 1
  _proto.usesVararg = ${N.floor}(_vflags / 2) % 2 == 1
  _proto.maxRegs = ${N.reader}()
  _proto.regionMode = ${N.reader}()
  _proto.splitIndex = ${N.reader}()
  local _nk = ${N.reader}()
  _proto._nk = _nk
  local _kFill, _kdFill
  _proto.K, _kFill = _obsTable()
  _proto.Kdec, _kdFill = _obsTable()
  ${P.sm}(_proto, _obsMt)
  for _ki = 1, _nk do _kdFill(_ki, ${N.noc}) end
  for _ki = 1, _nk do
    local _tag = ${N.data}[${N.pos}]
    ${N.pos} = ${N.pos} + 1
    local _entry = { tag = _tag, raw = "", len = 0 }
    if _tag == 3 then
      _entry.len = 8
      _entry.raw = _rawStr(${N.pos}, 8)
      ${N.pos} = ${N.pos} + 8
    elseif _tag == 5 then
      local _p = ${N.reader}()
      local _q = ${N.reader}()
      if _p % 2 == 0 then _p = ${N.floor}(_p / 2) else _p = -${N.floor}((_p + 1) / 2) end
      if _q % 2 == 0 then _q = ${N.floor}(_q / 2) else _q = -${N.floor}((_q + 1) / 2) end
      _entry.raw = { _p, _q }
    elseif _tag >= 4 then
      _entry.len = ${N.reader}()
      _entry.raw = _rawStr(${N.pos}, _entry.len)
      ${N.pos} = ${N.pos} + _entry.len
    end
    _kFill(_ki, _entry)
  end
  _proto.cipherMod = ${N.reader}()
${streamCipher ? `  if _proto.cipherMod > 0 then
    _proto._mod = _proto.cipherMod
    _proto._s0 = ${seedExpr} % 1024
    _proto._k0 = 567
    _proto._s1 = ${seedExpr} % _proto._mod
    _proto._k1 = 2654435761 % _proto._mod
    _proto._s2 = (${seedExpr} * 31) % _proto._mod
    _proto._k2 = 2246822519 % _proto._mod
  else
    _proto._mod = 9007199254740992
    _proto._s0, _proto._k0, _proto._s1, _proto._k1, _proto._s2, _proto._k2 = ${seedExpr} % 1024, 567, 0, 0, 0, 0
  end
` : ``}  local _minB = ${N.reader}()
  if _minB % 2 == 0 then _proto.minB = _minB / 2 else _proto.minB = -(_minB + 1) / 2 end
  local _minC = ${N.reader}()
  if _minC % 2 == 0 then _proto.minC = _minC / 2 else _proto.minC = -(_minC + 1) / 2 end
  local _nins = ${N.reader}()
  _proto.nIns = _nins
  _proto.cOp = {}
  _proto.cA = {}
  _proto.cB = {}
  _proto.cC = {}
  for _ii = 1, _nins do
    _proto.cOp[_ii] = ${N.data}[${N.pos}]
    ${N.pos} = ${N.pos} + 1
    _proto.cA[_ii] = ${N.reader}()
${streamCipher ? `    _proto.cB[_ii] = ${N.reader}() - _proto._s1
    _proto.cC[_ii] = ${N.reader}() - _proto._s2` : `    _proto.cB[_ii] = ${N.reader}()
    _proto.cC[_ii] = ${N.reader}()`}
  end
  local _nchild = ${N.reader}()
  _proto.childIds = {}
  for _ci = 1, _nchild do _proto.childIds[_ci] = ${N.reader}() end
  local _nup = ${N.reader}()
  _proto.upvalues = {}
  for _ui = 1, _nup do
    local _uv = ${N.reader}()
    if _uv % 2 == 0 then _proto.upvalues[_ui] = _uv / 2
    else _proto.upvalues[_ui] = -(_uv + 1) / 2 end
  end
  _proto.hash = ${N.reader}()
  _proto.encHash = ${N.reader}()
  if _vflags >= 4 then
    _proto._dseed = ${N.reader}()
    local _nchk = ${N.reader}()
    local _kchk = {}
    local _pcAcc = 0
    for _ci2 = 1, _nchk do
      _pcAcc = _pcAcc + ${N.reader}()
      _kchk[_pcAcc] = ${N.reader}()
    end
    _proto._kchk = _kchk
  else
    _proto._dseed = 0
    _proto._kchk = {}
    _proto._dtab = _oldTab
  end
  _proto._frame = ${frameCtor}
  ${N.protos}[_pi] = _proto
end
for _pi = 1, _nprotos do
  local _proto = ${N.protos}[_pi]
  _proto.children = {}
  for _ci = 1, #_proto.childIds do
    _proto.children[_ci] = ${N.protos}[_proto.childIds[_ci] + 1]
  end
  _proto.childIds = nil
end
for _pi = 1, _nprotos do
  ${N.chash} = (${N.chash} * 31 + ${N.protos}[_pi].hash + ${N.protos}[_pi].nIns * 4) % 4294967296
end
do
  local _expect = _unmix(${external ? "_pkg[10]" : `${N.bxor}(${expectShareA}, ${expectShareB})`}, 3850016886)
  if _expect ~= nil and _expect ~= 0 and _expect ~= ${N.chash} then
    _hb = 1
    _tamper = 1
  end
  for i = 1, #${N.data} do ${N.data}[i] = 0 end
  ${N.data} = nil
  for i = 1, #_compBytes do _compBytes[i] = 0 end
  _compBytes = nil
  for i = 1, #_encBytes do _encBytes[i] = 0 end
  _encBytes = nil
  for i = 1, #${N.key} do ${N.key}[i] = 0 end
  ${N.key} = nil
  for i = 1, #${N.nonce} do ${N.nonce}[i] = 0 end
  ${N.nonce} = nil
  ${N.blob} = nil
end
end
${diagLine("wrap_compile")}${diagLine("vm_kdecoded")}

local _predecode
local function _mat(_proto)
  if _proto._frame then return _proto._frame end
  if _proto._busy then
    while _proto._frame == nil do _yld() end
    return _proto._frame
  end
  _proto._busy = true
  local _seg = _segPlain(_proto._segOff, _proto._segLen, _proto._segIdx)
  if _fnvTab(_seg) ~= _proto._segHash then
    _tamper = 1
    _hb = 1
    _tp3 = 1
  end
  local _rd, _getPos = _mkReader(_seg)
  local _lens = {}
  for _si = 1, 5 do
    _lens[_si] = { _rd(), _rd() }
  end
  local _constRawLen = _rd()
  local _pos = _getPos()
  local _order = { 0, 1, 2, 3, 4 }
  local _ostate = ${N.bxor}(${seedExpr}, (_proto.id + 7) * 668265261 % 4294967296)
  if _ostate == 0 then _ostate = 19088743 end
  for i = 5, 2, -1 do
    _ostate = _xs(_ostate)
    local _j = _ostate % i + 1
    local _t = _order[i]
    _order[i] = _order[_j]
    _order[_j] = _t
  end
  local _blockSize = 1024 + ${seedExpr} % 4 * 1024
  local _coded = { {}, {}, {}, {}, {} }
  local _offs = { 0, 0, 0, 0, 0 }
  local _remaining = 0
  for _si = 1, 5 do _remaining = _remaining + _lens[_si][1] end
  while _remaining > 0 do
    for _oi = 1, 5 do
      local _si = _order[_oi] + 1
      local _take = _lens[_si][1] - _offs[_si]
      if _take > _blockSize then _take = _blockSize end
      local _dst = _coded[_si]
      local _base = _offs[_si]
      for _j = 1, _take do
        _dst[_base + _j] = _seg[_pos]
        _pos = _pos + 1
      end
      _yld()
      _offs[_si] = _offs[_si] + _take
      _remaining = _remaining - _take
    end
  end
  for i = 1, #_seg do _seg[i] = 0 end
  _seg = nil
  local _constRaw = ${N.lz}(_rcd(_coded[1], _lens[1][2], _proto.id, 0))
  _coded[1] = nil
  local _crd, _cGetPos, _cSetPos = _mkReader(_constRaw)
  local function _rawStr2(_off, _len)
    if _len == 0 then return "" end
    if _len <= 1024 then
      return ${N.char}(${N.unpack}(_constRaw, _off, _off + _len - 1))
    end
    local _parts = {}
    local _p = _off
    local _remain = _len
    while _remain > 0 do
      local _take = _remain
      if _take > 1024 then _take = 1024 end
      _parts[#_parts + 1] = ${N.char}(${N.unpack}(_constRaw, _p, _p + _take - 1))
      _p = _p + _take
      _remain = _remain - _take
    end
    return ${N.concat}(_parts)
  end
  local _kFill, _kdFill
  _proto.K, _kFill = _obsTable()
  _proto.Kdec, _kdFill = _obsTable()
  local _cPos = _cGetPos()
  for _ki = 1, _proto._nk do
    _kdFill(_ki, ${N.noc})
    local _tag = _constRaw[_cPos]
    _cPos = _cPos + 1
    _cSetPos(_cPos)
    local _entry = { tag = _tag, raw = "", len = 0 }
    if _tag == 3 then
      _entry.len = 8
      _entry.raw = _rawStr2(_cPos, 8)
      _cPos = _cPos + 8
    elseif _tag == 5 then
      local _p = _crd()
      local _q = _crd()
      if _p % 2 == 0 then _p = ${N.floor}(_p / 2) else _p = -${N.floor}((_p + 1) / 2) end
      if _q % 2 == 0 then _q = ${N.floor}(_q / 2) else _q = -${N.floor}((_q + 1) / 2) end
      _entry.raw = { _p, _q }
      _cPos = _cGetPos()
    elseif _tag >= 4 then
      _entry.len = _crd()
      _cPos = _cGetPos()
      _entry.raw = _rawStr2(_cPos, _entry.len)
      _cPos = _cPos + _entry.len
    end
    _cSetPos(_cPos)
    _kFill(_ki, _entry)
    if _ki % 1024 == 0 then _yld() end
  end
  _constRaw = nil
  _proto.cOp = _rcd(_coded[2], _lens[2][2], _proto.id, 1)
  _coded[2] = nil
  local _streams = {}
  for _si = 3, 5 do
    local _plain = _rcd(_coded[_si], _lens[_si][2], _proto.id, _si - 1)
    _coded[_si] = nil
    local _arr = {}
    local _sPos = 1
    local _sub = 0
${streamCipher ? `    if _si == 4 then _sub = _proto._s1 elseif _si == 5 then _sub = _proto._s2 end
` : ``}    for _ii = 1, _proto.nIns do
      local _v = 0
      local _shift = 1
      while true do
        local _b = _plain[_sPos]
        if _fmt2 then _b = ${N.bxor}((_b * _viInv) % 256, _ks[(_sPos - 1) % 1024 + 1]) end
        _sPos = _sPos + 1
        _v = _v + (_b % 128) * _shift
        if _b < 128 then break end
        _shift = _shift * 128
      end
      _arr[_ii] = _v - _sub
      if _ii % 4096 == 0 then _yld() end
    end
    _streams[_si] = _arr
  end
  _proto.cA = _streams[3]
  _proto.cB = _streams[4]
  _proto.cC = _streams[5]
  _predecode(_proto)
  _proto._frame = ${frameCtor}
  _proto._segOff = nil
  _proto._segLen = nil
  _proto._segIdx = nil
  _proto._segHash = nil
  if _proto._reach ~= nil then
    _proto._reach = nil
    _segLeft = _segLeft - 1
  end
  if _segLeft <= 0 and _rawBytes ~= nil then
    _rawBytes = nil
    for i = 1, #${N.key} do ${N.key}[i] = 0 end
    ${N.key} = nil
    for i = 1, #${N.nonce} do ${N.nonce}[i] = 0 end
    ${N.nonce} = nil
    ${N.blob} = nil
  end
  _proto._busy = false
  return _proto._frame
end
local function _decChunk(proto, _idx, _raw, _off, _len, _chunkIdx)
  local _h = (${seedExpr} % 1000003 + (proto.id + 1) * 40503 +
    (_idx + 1) * 251 + _chunkIdx * 101) % 1000003
  local _p = _h % 251
  local _q = (_h * 7) % 251
  local _r = (_h * 13) % 251
  local _out = {}
  if _cvar == 0 then
    local _inv = _cinvs[_h % 6 + 1]
    for i = 1, _len do
      local _j = i - 1
      local _poly = (_p * _j * _j + _q * _j + _r) % 256
      _out[i] = ((${N.byte}(_raw, _off + i) - _poly) % 256 * _inv) % 256
    end
  else
    local _state = ${N.bxor}(${seedExpr}, ${N.bxor}((proto.id + 1) * 2654435761 % 4294967296, (_idx + 1) * 2246822507 % 4294967296))
    _state = ${N.bxor}(_state, (_chunkIdx + 1) * 668265263 % 4294967296)
    if _state == 0 then _state = 0x1234567 end
    local _rot = 1 + _h % 7
    for i = 1, _len do
      _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
      _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
      _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
      local _kb = _state % 256
      local _stored = ${N.byte}(_raw, _off + i)
      if _cvar == 1 then
        local _j = i - 1
        local _poly = (_p * _j * _j + _q * _j + _r) % 256
        _out[i] = (_stored - _kb - _poly) % 256
      else
        local _x = ${N.floor}(_stored / 2 ^ _rot) + (_stored % 2 ^ _rot) * 2 ^ (8 - _rot)
        _out[i] = ${N.bxor}(_x, _kb)
      end
    end
  end
  return _out
end
local function _chunkPerm(_n, proto, _idx)
  local _perm2 = {}
  for i = 1, _n do _perm2[i] = i - 1 end
  local _state = ${N.bxor}(${seedExpr}, ${N.bxor}((proto.id + 1) * 2654435761 % 4294967296, (_idx + 1) * 2246822507 % 4294967296))
  _state = ${N.bxor}(_state, 334515)
  if _state == 0 then _state = 0x1234567 end
  for i = _n, 2, -1 do
    _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
    _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
    _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
    local _j = _state % i + 1
    local _t = _perm2[i]
    _perm2[i] = _perm2[_j]
    _perm2[_j] = _t
  end
  return _perm2
end
local function _bytesStr(_bytes)
  local _n = #_bytes
  if _n == 0 then return "" end
  if _n <= 1024 then return ${N.char}(${N.unpack}(_bytes, 1, _n)) end
  local _parts = {}
  local _pos = 1
  while _pos <= _n do
    local _take = _n - _pos + 1
    if _take > 1024 then _take = 1024 end
    _parts[#_parts + 1] = ${N.char}(${N.unpack}(_bytes, _pos, _pos + _take - 1))
    _pos = _pos + _take
  end
  return ${N.concat}(_parts)
end
local function _buildDialect(proto)
  local _perm3 = {}
  for i = 1, 108 do _perm3[i] = i - 1 end
  local _state = ${N.bxor}(proto._dseed, 2654435769)
  if _state == 0 then _state = 19088743 end
  for i = 108, 2, -1 do
    _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
    _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
    _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
    local _j = _state % i + 1
    local _t = _perm3[i]
    _perm3[i] = _perm3[_j]
    _perm3[_j] = _t
  end
  local _tab = {}
  local _inv = {}
  for _canon = 0, 107 do
    _tab[_perm3[_canon + 1] + 1] = _stCanon[_canon + 1]
    _inv[_perm3[_canon + 1] + 1] = _canon
  end
  for i = 109, 128 do _tab[i] = _decoySt[(i + proto._dseed) % #_decoySt + 1] end
  proto._dtab = _tab
  proto._dinv = _inv
  proto._deo = _perm3[45]
  return _tab
end

-- into initialization (the Luraph shape: heavier start, light
-- recomputed over the decoded form so rotating re-hash still
-- detects in-memory patching. Checkpoint rows reset the scan key
-- and the EXTRAARG skip count, so dead regions cannot poison the
local _xcnt = {${extraCntSrc}}
${external ? "" : `local _legacyInv = {${(() => { const inv = new Array(opId.length); opId.forEach((sh, ca) => { inv[sh] = ca; }); return inv.join(","); })()}}`}
_predecode = function(_proto)
  if _proto._pre then return end
  if _proto._preBusy then
    while not _proto._pre do _yld() end
    return
  end
  _proto._preBusy = true
  local _dtab = _proto._dtab or _buildDialect(_proto)
  local _dinv = _proto._dinv
  if _dinv == nil then
    ${external ? `_dinv = _perm` : `_dinv = _legacyInv`}
  end
  local _eo = _proto._deo or ${EO_FALLBACK}
  local _ko = (_proto.id * 131 + ${seedExpr} % 1024) % 1024
  local _ksr = _ksFor(_ko)
  local _kchk = _proto._kchk or {}
  local _ekey = (_kchk[1] or 0) % 251
  local _ekon = _kchk[1] ~= nil
  local _mod, _k1, _k2 = _proto._mod, _proto._k1, _proto._k2
  local _minB, _minC = _proto.minB, _proto.minC
  local _cOp, _cA, _cB, _cC = _proto.cOp, _proto.cA, _proto.cB, _proto.cC
  local _skip = 0
  for pc = 1, _proto.nIns do
    local _aEnc = _cA[pc]
    ${streamCipher
      ? `local A = _aEnc - _atab[pc % 1024 + 1]`
      : `local A = _aEnc`}
    local _sop, _extra
    if _kchk[pc] ~= nil then
      _ekey = _kchk[pc] % 251
      _skip = 0
    end
    if _skip > 0 then
      _sop = _eo
      _extra = true
      _skip = _skip - 1
    else
      _sop = (_cOp[pc] - _ksr[pc % 1024 + 1]
        - (_aEnc < 251 and _aEnc or _aEnc % 251) - _ekey) % 256
    end
    ${streamCipher
      ? `local B = (_cB[pc] - pc * _k1 - A - _sop) % _mod + _minB
    local C = (_cC[pc] - pc * _k2 - (B - _minB)) % _mod + _minC`
      : `local B = _cB[pc] + _minB
    local C = _cC[pc] + _minC`}
    _cOp[pc] = _dtab[_sop + 1] or 0
    _cA[pc] = A
    _cB[pc] = B
    _cC[pc] = C
    if not _extra then
      if _ekon then
        _ekey = (_ekey * 33 + _sop * 131 + A * 3 + B + C + pc * 17) % 251
      end
      _skip = _xcnt[(_dinv[_sop + 1] or 0) + 1] or 0
    end
    if pc % 8192 == 0 then _yld() end
  end
  local _h = 2166136261 % 2147483647
  _h = (_h * 31 + _proto.nParams % 1000003 + 7) % 2147483647
  _h = (_h * 31 + _proto.maxRegs % 1000003 + 7) % 2147483647
  _h = (_h * 31 + _minB % 1000003 + 7) % 2147483647
  _h = (_h * 31 + _minC % 1000003 + 7) % 2147483647
  _h = (_h * 31 + _proto.nIns % 1000003 + 7) % 2147483647
  _h = (_h * 31 + (_proto._nk or 0) % 1000003 + 7) % 2147483647
  for i = 1, _proto.nIns do
    _h = (_h * 31 + _cOp[i] % 1000003 + 7) % 2147483647
    _h = (_h * 31 + _cA[i] % 1000003 + 7) % 2147483647
    _h = (_h * 31 + _cB[i] % 1000003 + 7) % 2147483647
    _h = (_h * 31 + _cC[i] % 1000003 + 7) % 2147483647
    if i % 8192 == 0 then _yld() end
  end
  _h = (_h * 31 + _proto.hash % 1000003 + 7) % 2147483647
  _proto.encHash = _h
  _proto._kchk = nil
  _proto._dtab = nil
  _proto._dinv = nil
  _proto._deo = nil
  _proto._pre = true
  _proto._preBusy = false
end
${strDecSrc('_sdecA', 0)}
${strDecSrc('_sdecB', 1)}
${strDecSrc('_sdecC', 2)}
local function ${N.constv}(proto, _idx)
  local _entry = proto.K[_idx + 1]
  local _tag = _entry.tag
  if _tag <= 2 then
    local _v
    if _tag == 2 then _v = true elseif _tag == 1 then _v = false end
    proto.Kdec[_idx + 1] = _v
    return _v
  end
  local _isUser = proto.regionMode == 1 or (proto.regionMode == 2 and _idx >= proto.splitIndex)
  if _tag == 3 or _tag == 5 or _tag == 6 then
    local _v
    if _tag == 5 then
      _v = _entry.raw[1] - _entry.raw[2]
    else
      local _b
      if _tag == 6 then
        _b = _decChunk(proto, _idx, _entry.raw, 0, 8, 0)
      else
        _b = {}
        for j = 1, 8 do _b[j] = ${N.byte}(_entry.raw, j) end
      end
      local _b8 = _b[8]
      local _sign = 1
      if _b8 >= 128 then _sign = -1 end
      local _exp = (_b8 % 128) * 16 + ${N.floor}(_b[7] / 16)
      local _mant = (_b[7] % 16) / 16
      local _scale = 1 / 256
      for j = 5, 0, -1 do
        _mant = _mant + _b[j + 1] * _scale / 16
        _scale = _scale / 256
      end
      if _exp == 0 then
        _v = _sign * _mant * 2 ^ -1022
      elseif _exp == 2047 then
        if _mant == 0 then _v = _sign * ${P.hg} else _v = 0 / 0 end
      else
        _v = _sign * (1 + _mant) * 2 ^ (_exp - 1023)
      end
      if _v == ${N.floor}(_v) and _v < 9007199254740992 and _v > -9007199254740992 then
        _v = ${N.floor}(_v)
      end
    end
    local _d = ${N.deltac}
    ${atMix ? `if _isUser then
      _d = ${N.delta}()
      if _d ~= 0 then _v = _v + (_d % 1000003) end
    end` : ``}
    if _tamper ~= 0 then _v = _v + 1000003 end
    if _d == ${N.deltac} and _tamper == 0 then proto.Kdec[_idx + 1] = _v end
    return _v
  end
  ${stringEncoding ? `
  local _d = ${atMix ? `${N.delta}()` : `((_hb + _tamper + _tp1 * 3 + _tp2 * 5 + _tp3 * 7) * 2246822519) % 4294967296`}
  local _raw = _entry.raw
  local _len = _entry.len
  if _tag == 7 or _tag == 8 then
    local _sel = (_idx + proto.id) % 3
    if _sel == 0 then return _sdecA(proto, _idx, _entry, _d, _isUser)
    elseif _sel == 1 then return _sdecB(proto, _idx, _entry, _d, _isUser)
    else return _sdecC(proto, _idx, _entry, _d, _isUser) end
  end
  local _state = ${N.bxor}(${seedExpr}, ${N.bxor}((proto.id + 1) * 2654435761 % 4294967296, (_idx + 1) * 2246822507 % 4294967296))
  if _state == 0 then _state = 0x1234567 end
  local _out = {}
  for i = 1, _len do
    _state = ${N.bxor}(_state, (_state * 8192) % 4294967296)
    _state = ${N.bxor}(_state, ${N.floor}(_state / 131072))
    _state = ${N.bxor}(_state, (_state * 32) % 4294967296)
    local _kb = _state % 256
    if _d ~= 0 and ${atMix ? "(_isUser or _tamper ~= 0)" : "true"} then
      _kb = ${N.bxor}(_kb, ${N.floor}(_d / 256 ^ ((i - 1) % 4)) % 256)
    end
    _out[i] = ${N.char}(${N.bxor}(${N.byte}(_raw, i), _kb))
  end
  local _decoded = ${N.concat}(_out)
  if _d == ${N.deltac} and _tamper == 0 and _hb == 0 then proto.Kdec[_idx + 1] = _decoded end
  return _decoded` : `
  local _chars = {}
  for i = 1, _entry.len do _chars[i] = ${N.char}(${N.byte}(_entry.raw, i)) end
  local _decoded = ${N.concat}(_chars)
  proto.Kdec[_idx + 1] = _decoded
  return _decoded`}
end
local ${N.run}, ${N.rargs}, ${N.dcl}, ${N.rn0}, ${N.rn3}
local function ${N.exec}(proto, upvals, R, varargs, top, _fr)
  if _fr == nil then _fr = _mat(proto) end
  if not proto._pre then _predecode(proto) end
  local pc = 1
  local cOp, cA, cB, cC, Kdec, _mr =
    _fr[1], _fr[2], _fr[3], _fr[4], _fr[6], _fr[7]
  while true do
    local st = cOp[pc]
    local A = cA[pc]
    local B = cB[pc]
    local C = cC[pc]
    pc = pc + 1
    ${debugTrace ? `print("[VM]", pc - 2, st, A, B, C)` : ``}
    ${dispatch}
    end
  end
end
${N.dcl} = function(R, A, _cb, _cc, top)
${callBody(null, null, false)}
end
${N.run} = function(proto, upvals, args)
  local R = ${N.pgt}(proto.maxRegs)
  for i = 1, proto.nParams do R[i - 1] = args[i] end
  local varargs = _empty
  if proto.usesVararg then
    varargs = { n = ${P.mx}(args.n - proto.nParams, 0) }
    for i = 1, varargs.n do varargs[i] = args[proto.nParams + i] end
  end
  return ${N.exec}(proto, upvals, R, varargs, proto.nParams - 1, proto._frame)
end
${N.rargs} = function(proto, upvals, callerR, base, nargs)
  local R = ${N.pgt}(proto.maxRegs)
  local _lim = proto.nParams
  if nargs < _lim then _lim = nargs end
  if _lim == 1 then R[0] = callerR[base + 1]
  elseif _lim == 2 then R[0] = callerR[base + 1] R[1] = callerR[base + 2]
  elseif _lim == 3 then R[0] = callerR[base + 1] R[1] = callerR[base + 2] R[2] = callerR[base + 3]
  elseif _lim > 3 then for i = 1, _lim do R[i - 1] = callerR[base + i] end end
  local varargs = _empty
  if proto.usesVararg then
    local _nv = nargs - proto.nParams
    if _nv < 0 then _nv = 0 end
    varargs = { n = _nv }
    for i = 1, _nv do varargs[i] = callerR[base + proto.nParams + i] end
  end
  return ${N.exec}(proto, upvals, R, varargs, proto.nParams - 1, proto._frame)
end
${trampSrc}
${diagLine("vm_main")}local _mainRes = ${N.pack}(${N.run}(${N.protos}[1], {}, ${N.pack}(...)))
_yInit = false
return ${N.unpack}(_mainRes, 1, _mainRes.n)
${external ? "end" : "end)(...)"}`;

  const trimmed = code.split("\n").map((line) => line.trim()).filter((line) => line !== "").join("\n");

  let hardened = null;
  if (code.length >= 8192 && typeof rng.getState === "function") {
    const params = Buffer.alloc(26);
    params.writeUInt32LE(rng.getState(), 0);
    for (let i = 0; i < 16; i++) params[4 + i] = framePerm.map[i + 1] ?? 0;
    for (let i = 0; i < 6; i++) params[20 + i] = vmcPerm.map[i + 1] ?? 0;
    const res = runNativeOp(3, params, Buffer.from(code, "utf8"), code.length * 2 + 4096);
    if (res && res.params.length === 4) {
      const cand = res.output.toString("utf8");
      const nextState = res.params.readUInt32LE(0);
      if (nativeOpVerified(3)) {
        hardened = cand;
        rng.setState(nextState);
      } else {
        const saved = rng.getState();
        const ref = hardenRuntimeText(trimmed, rng, framePerm.map, vmcPerm.map);
        const refState = rng.getState();
        const ok = cand === ref && nextState === refState;
        markNativeOp(3, ok);
        if (ok) {
          hardened = cand;
        } else {
          rng.setState(saved);
          hardened = hardenRuntimeText(trimmed, rng, framePerm.map, vmcPerm.map);
        }
      }
    }
  }
  if (hardened === null) {
    hardened = hardenRuntimeText(trimmed, rng, framePerm.map, vmcPerm.map);
  }
  for (const [ph, json] of chunkPlaceholders) {
    hardened = hardened.replace(JSON.stringify(ph), () => json);
  }
  return hardened;
}
