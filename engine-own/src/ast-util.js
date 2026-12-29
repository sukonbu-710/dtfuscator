export function cloneAst(node) {
  if (Array.isArray(node)) return node.map(cloneAst);
  if (node && typeof node === "object") {
    const out = {};
    for (const k of Object.keys(node)) {

      out[k] = k === "loc" ? node[k] : cloneAst(node[k]);
    }
    return out;
  }
  return node;
}

const STATEMENT_LIST_KEYS = ["body", "thenBody", "elseBody"];

export function walk(node, visit, parent = null, key = null) {
  if (!node || typeof node !== "object") return;
  if (Array.isArray(node)) {
    for (let i = 0; i < node.length; i++) {
      const child = node[i];
      if (child && typeof child === "object") walk(child, visit, parent, key);
    }
    return;
  }
  if (typeof node.type === "string") {
    if (visit(node, parent, key) === false) return;
  }
  for (const k in node) {
    if (k === "loc") continue;
    const child = node[k];
    if (child && typeof child === "object") walk(child, visit, node, k);
  }
}

export function isStatementListKey(key) {
  return STATEMENT_LIST_KEYS.includes(key);
}

export function makeRng(seed) {
  let s = (seed === undefined || seed === null
    ? (Math.random() * 0xffffffff) >>> 0
    : seed >>> 0) || 0x9e3779b9;
  const rng = function () {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  rng.getState = () => s >>> 0;
  rng.setState = (v) => { s = v >>> 0; };
  return rng;
}

export function rngInt(rng, n) {
  return Math.floor(rng() * n);
}

const IDENT_START = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ_";
const IDENT_PART = IDENT_START + "0123456789";

export function freshName(rng, used, prefix = "_") {
  for (;;) {
    let name = prefix;
    const len = 5 + rngInt(rng, 4);
    for (let i = 0; i < len; i++) {
      name += IDENT_PART[rngInt(rng, IDENT_PART.length)];
    }
    if (!used.has(name)) {
      used.add(name);
      return name;
    }
  }
}

export function collectNames(ast) {
  const names = new Set();
  walk(ast, (node) => {
    if (node.type === "Identifier") names.add(node.name);
    if (node.type === "MemberExpression") names.add(node.property);
    if (node.type === "MethodCallExpression") names.add(node.method);
    if (node.type === "LocalStatement") for (const v of node.vars) names.add(v.name);
    if (node.type === "LocalFunctionStatement") names.add(node.name);
    if (node.type === "Param") names.add(node.name);
    if (node.type === "ForNumericStatement") names.add(node.var.name);
    if (node.type === "ForInStatement") for (const v of node.vars) names.add(v.name);
  });
  return names;
}

const SHARED_LOC = Object.freeze({
  start: Object.freeze({ line: 1, column: 0, offset: 0 }),
  end: Object.freeze({ line: 1, column: 0, offset: 0 }),
});

export function stripLocations(root) {
  const stack = [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== "object") continue;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) stack.push(node[i]);
      continue;
    }
    if (node.loc) node.loc = SHARED_LOC;
    for (const k in node) {
      if (k === "loc") continue;
      const child = node[k];
      if (child && typeof child === "object") stack.push(child);
    }
  }
  return root;
}
