import assert from "node:assert";
import { Parser, parse, parseWithErrors } from "../src/parser.js";

const KEYWORDS = new Set(
  "and break do else elseif end export false for function if in local nil not or repeat return then true until while".split(" "),
);
const PUNCTS = [
  "...", "..=", "//=", "+=", "-=", "*=", "/=", "%=", "^=",
  "==", "~=", "<=", ">=", "..", "//", "->", "::",
  "+", "-", "*", "/", "%", "^", "#", "=", "<", ">",
  "(", ")", "{", "}", "[", "]", ";", ":", ",", ".", "|", "&", "~", "?", "@",
];

function lex(src) {
  const tokens = [];
  let i = 0, line = 1, col = 0;
  const pos = () => ({ line, column: col, offset: i });
  const adv = (n = 1) => {
    for (let k = 0; k < n; k++) {
      if (src[i] === "\n") { line++; col = 0; } else col++;
      i++;
    }
  };
  const push = (type, value, start, raw) =>
    tokens.push({ type, value, ...(raw !== undefined ? { raw } : {}), loc: { start, end: pos() } });

  const interpStack = [];

  function lexInterpBody(isFirst) {

    const start = pos();
    let text = "";
    while (i < src.length) {
      const c = src[i];
      if (c === "`") {
        adv();
        if (isFirst) push("String", text, start);
        else if (text !== "") push("InterpPart", text, start);
        return;
      }
      if (c === "{") {
        push("InterpPart", text, start);
        const s = pos(); adv(); push("Punctuator", "{", s);
        interpStack.push(0);
        return;
      }
      if (c === "\\" && i + 1 < src.length) { text += src[i + 1]; adv(2); continue; }
      text += c; adv();
    }
    push(isFirst ? "String" : "InterpPart", text, start);
  }

  while (i < src.length) {
    const c = src[i];
    if (/\s/.test(c)) { adv(); continue; }
    if (src.startsWith("--[[", i)) {
      const end = src.indexOf("]]", i + 4);
      adv((end === -1 ? src.length : end + 2) - i); continue;
    }
    if (src.startsWith("--", i)) {
      while (i < src.length && src[i] !== "\n") adv();
      continue;
    }
    const start = pos();
    if (c === "`") { adv(); lexInterpBody(true); continue; }
    if (c === '"' || c === "'") {
      adv();
      let text = "";
      while (i < src.length && src[i] !== c) {
        if (src[i] === "\\" && i + 1 < src.length) { text += src[i + 1]; adv(2); }
        else { text += src[i]; adv(); }
      }
      adv();
      push("String", text, start);
      continue;
    }
    if (/[0-9]/.test(c) || (c === "." && /[0-9]/.test(src[i + 1] || ""))) {
      const m = /^(0[xX][0-9a-fA-F_]+|0[bB][01_]+|[0-9][0-9_]*(\.[0-9_]*)?([eE][+-]?[0-9]+)?|\.[0-9]+([eE][+-]?[0-9]+)?)/.exec(src.slice(i));
      adv(m[0].length);

      push("Number", m[0].replace(/_/g, ""), start, m[0]);
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(src.slice(i));
      adv(m[0].length);
      push(KEYWORDS.has(m[0]) ? "Keyword" : "Identifier", m[0], start);
      continue;
    }
    const punct = PUNCTS.find((p) => src.startsWith(p, i));
    if (punct) {
      adv(punct.length);
      push("Punctuator", punct, start);
      if (interpStack.length) {
        const top = interpStack.length - 1;
        if (punct === "{") interpStack[top]++;
        else if (punct === "}") {
          if (interpStack[top] === 0) { interpStack.pop(); lexInterpBody(false); }
          else interpStack[top]--;
        }
      }
      continue;
    }
    adv();
  }
  const eof = pos();
  tokens.push({ type: "EOF", loc: { start: eof, end: eof } });
  return tokens;
}

function parseSrc(src) {
  return parseWithErrors(lex(src));
}
function ok(src) {
  const { ast, errors } = parseSrc(src);
  assert.deepStrictEqual(errors, [], `errors for ${JSON.stringify(src)}: ${JSON.stringify(errors)}`);
  return ast;
}
function simplify(node) {
  if (Array.isArray(node)) return node.map(simplify);
  if (node && typeof node === "object") {
    const out = {};
    for (const [k, v] of Object.entries(node)) {
      if (k === "loc") continue;
      out[k] = simplify(v);
    }
    return out;
  }
  return node;
}
const body0 = (src) => simplify(ok(src).body[0]);
const exprOf = (src) => simplify(ok(`local _ = ${src}`).body[0].values[0]);

let passed = 0;
function check(name, fn) {
  fn();
  passed++;
  console.log(`ok - ${name}`);
}

check("precedence: or/and/compare/add/mul", () => {
  assert.deepStrictEqual(exprOf("a or b and c == d + e * f"), {
    type: "BinaryExpression", operator: "or",
    left: { type: "Identifier", name: "a" },
    right: {
      type: "BinaryExpression", operator: "and",
      left: { type: "Identifier", name: "b" },
      right: {
        type: "BinaryExpression", operator: "==",
        left: { type: "Identifier", name: "c" },
        right: {
          type: "BinaryExpression", operator: "+",
          left: { type: "Identifier", name: "d" },
          right: { type: "BinaryExpression", operator: "*", left: { type: "Identifier", name: "e" }, right: { type: "Identifier", name: "f" } },
        },
      },
    },
  });
});
check("precedence: bitwise | ~ & <<", () => {
  const e = exprOf("a | b ~ c & d << e");
  assert.strictEqual(e.operator, "|");
  assert.strictEqual(e.right.operator, "~");
  assert.strictEqual(e.right.right.operator, "&");
  assert.strictEqual(e.right.right.right.operator, "<<");
});
check("concat right-assoc, lower than +", () => {
  const e = exprOf("a .. b .. c + d");
  assert.strictEqual(e.operator, "..");
  assert.strictEqual(e.right.operator, "..");
  assert.strictEqual(e.right.right.operator, "+");
});
check("pow right-assoc, stronger than unary", () => {
  const e = exprOf("-2^2");
  assert.strictEqual(e.type, "UnaryExpression");
  assert.strictEqual(e.argument.operator, "^");
  const e2 = exprOf("2^3^2");
  assert.strictEqual(e2.right.operator, "^");
  const e3 = exprOf("2^-2 * 3");
  assert.strictEqual(e3.operator, "*");
  assert.strictEqual(e3.left.right.type, "UnaryExpression");
});
check("unary not/#/-/~", () => {
  assert.strictEqual(exprOf("not a == b").operator, "==");
  assert.strictEqual(exprOf("#t + 1").left.operator, "#");
  assert.strictEqual(exprOf("~x").operator, "~");
});
check("calls: paren/string/table/interp args, method, index, member", () => {
  assert.strictEqual(exprOf("f(1, 2)").type, "CallExpression");
  assert.strictEqual(exprOf('f "hi"').args[0].type, "StringLiteral");
  assert.strictEqual(exprOf("f{1}").args[0].type, "TableConstructor");
  assert.strictEqual(exprOf("f`hi {x}`").args[0].type, "StringInterpolation");
  const m = exprOf("obj:m(1).field[2]:n()");
  assert.strictEqual(m.type, "MethodCallExpression");
  assert.strictEqual(m.method, "n");
  assert.strictEqual(m.object.type, "IndexExpression");
  assert.strictEqual(m.object.object.type, "MemberExpression");
});
check("table constructor fields", () => {
  const t = exprOf('{1, x = 2; ["y"] = 3, [k] = 4,}');
  assert.deepStrictEqual(t.fields.map((f) => f.kind), ["value", "named", "index", "index"]);
  assert.strictEqual(t.fields[1].name, "x");
});
check("string interpolation parts", () => {
  const s = exprOf("`a {x + 1} b {y} c`");
  assert.strictEqual(s.type, "StringInterpolation");
  assert.strictEqual(s.parts[0], "a ");
  assert.strictEqual(s.parts[1].operator, "+");
  assert.strictEqual(s.parts[2], " b ");
  assert.strictEqual(s.parts[4], " c");

  assert.deepStrictEqual(exprOf("`plain`"), { type: "StringLiteral", value: "plain" });

  const t1 = exprOf("`a{x}`");
  assert.strictEqual(t1.parts.length, 2);
  assert.strictEqual(t1.parts[0], "a");
  assert.strictEqual(t1.parts[1].name, "x");
  const t2 = exprOf("`{x}b`");
  assert.deepStrictEqual([t2.parts[0], t2.parts[1].name, t2.parts[2]], ["", "x", "b"]);
  const t3 = exprOf("`{x}`");
  assert.strictEqual(t3.parts.length, 2);
  assert.strictEqual(t3.parts[0], "");
});
check("if-else expression", () => {
  const e = exprOf("if a then 1 elseif b then 2 else 3");
  assert.strictEqual(e.type, "IfElseExpression");
  assert.strictEqual(e.elseifClauses.length, 1);
  assert.strictEqual(e.elseExp.value, "3");
});
check("type assertion binds strongly (postfix)", () => {
  const e = exprOf("a + b :: number");
  assert.strictEqual(e.type, "BinaryExpression");
  assert.strictEqual(e.operator, "+");
  assert.strictEqual(e.right.type, "TypeAssertion");
  assert.strictEqual(e.right.expression.name, "b");
  const e3 = exprOf("x :: number + 1");
  assert.strictEqual(e3.operator, "+");
  assert.strictEqual(e3.left.type, "TypeAssertion");
  const e2 = exprOf("(x :: any).y");
  assert.strictEqual(e2.type, "MemberExpression");
  assert.strictEqual(e2.object.expression.type, "TypeAssertion");
});
check("literals and vararg", () => {
  assert.deepStrictEqual(exprOf("nil"), { type: "NilLiteral" });
  assert.deepStrictEqual(exprOf("true"), { type: "BooleanLiteral", value: true });
  assert.deepStrictEqual(exprOf("0xFF"), { type: "NumberLiteral", value: "0xFF", raw: "0xFF" });
  assert.deepStrictEqual(exprOf("0"), { type: "NumberLiteral", value: "0", raw: "0" });
  assert.deepStrictEqual(exprOf("1e308"), { type: "NumberLiteral", value: "1e308", raw: "1e308" });

  assert.deepStrictEqual(exprOf("1_000"), { type: "NumberLiteral", value: "1000", raw: "1_000" });
  assert.strictEqual(exprOf("...").type, "VarargExpression");
  assert.strictEqual(exprOf("(a)").type, "ParenExpression");
});

check("assignment and compound assignment", () => {
  const a = body0("a, b.c, d[1] = 1, 2, 3");
  assert.strictEqual(a.type, "AssignmentStatement");
  assert.strictEqual(a.vars.length, 3);
  for (const op of ["+=", "-=", "*=", "/=", "//=", "%=", "^=", "..="]) {
    const c = body0(`x ${op} 1`);
    assert.strictEqual(c.type, "CompoundAssignmentStatement");
    assert.strictEqual(c.operator, op);
  }
});
check("local with types and dropped var attributes", () => {
  const { ast, errors, droppedVarAttributes } = parseSrc(
    "local x <const>: number = 1\nlocal y <close> = f()\nlocal z: string, w",
  );
  assert.deepStrictEqual(errors, []);
  assert.deepStrictEqual(droppedVarAttributes, ["const", "close"]);
  assert.strictEqual(ast.body[0].vars[0].type.type, "IdentifierType");
  assert.strictEqual(ast.body[2].vars[0].name, "z");
  assert.strictEqual(ast.body[2].values, undefined);
});
check("function statement names incl. method", () => {
  const f = body0("function a.b.c:m(x) return x end");
  assert.strictEqual(f.type, "FunctionStatement");
  assert.strictEqual(f.name.type, "FuncName");
  assert.strictEqual(f.name.method, "m");
  assert.strictEqual(f.name.base.type, "MemberExpression");
  assert.strictEqual(f.name.base.object.type, "MemberExpression");
  assert.strictEqual(f.name.base.object.object.name, "a");
});
check("local function / function expression with generics and types", () => {
  const f = body0("local function id<T>(x: T, ...: number): T return x end");
  assert.strictEqual(f.type, "LocalFunctionStatement");
  assert.deepStrictEqual(f.generics, ["T"]);
  assert.strictEqual(f.params[0].typeAnnotation.name, "T");
  assert.strictEqual(f.params[1].variadic, true);
  assert.strictEqual(f.returnType.name, "T");

  const vf = body0("function f(a: string, ...: number) end");
  assert.deepStrictEqual(vf.params[1], {
    type: "Param", name: "...",
    typeAnnotation: { type: "IdentifierType", name: "number" },
    variadic: true,
  });
  const g = exprOf("function(x: number): (number, string) return x, '' end");
  assert.strictEqual(g.type, "FunctionExpression");
  assert.strictEqual(g.returnType.type, "TypePack");
  assert.strictEqual(g.returnType.types.length, 2);
});
check("control flow statements", () => {
  const ast = ok(`
    do local a = 1 end
    while x do x = false end
    repeat x = true until x
    if a then b() elseif c then d() else e() end
    for i = 1, 10, 2 do print(i) end
    for k, v in pairs(t) do print(k) end
    for i in iter do break end
    while true do continue end
  `);
  assert.deepStrictEqual(ast.body.map((s) => s.type), [
    "DoStatement", "WhileStatement", "RepeatStatement", "IfStatement",
    "ForNumericStatement", "ForInStatement", "ForInStatement", "WhileStatement",
  ]);
  assert.strictEqual(ast.body[4].step.value, "2");
  assert.strictEqual(ast.body[5].vars[1].name, "v");
  assert.strictEqual(ast.body[7].body[0].type, "ContinueStatement");
});
check("return / break / semicolons / empty statements", () => {
  const ast = ok(";; local a = 1;;\nreturn a, 2;");
  assert.strictEqual(ast.body.length, 2);
  assert.strictEqual(ast.body[1].type, "ReturnStatement");
  assert.strictEqual(ast.body[1].values.length, 2);
  assert.strictEqual(ok("return").body[0].values, undefined);
});
check("continue as variable vs statement", () => {
  assert.strictEqual(body0("continue = 1").type, "AssignmentStatement");
  assert.strictEqual(body0("continue()").type, "FunctionCallStatement");
  assert.strictEqual(body0("continue += 1").type, "CompoundAssignmentStatement");
  const ast = ok("while true do continue end");
  assert.strictEqual(ast.body[0].body[0].type, "ContinueStatement");
  assert.strictEqual(body0("local continue = 1").type, "LocalStatement");
});
check("type as variable vs type statement", () => {
  assert.strictEqual(body0("type = 1").type, "AssignmentStatement");
  assert.strictEqual(body0("type(x)").type, "FunctionCallStatement");
  assert.strictEqual(body0("type Foo = number").type, "TypeStatement");
});
check("attributes", () => {
  const f = body0('@native @deprecated("use g") local function f() end');
  assert.deepStrictEqual(f.attributes, [{ name: "native" }, { name: "deprecated", args: ["use g"] }]);
  const g = body0("@native function a.b() end");
  assert.strictEqual(g.type, "FunctionStatement");
  const h = exprOf("@native function() end");
  assert.strictEqual(h.type, "FunctionExpression");
  assert.strictEqual(h.attributes[0].name, "native");
  const bad = parseSrc("@native local x = 1");
  assert.ok(bad.errors.some((e) => e.message === "Attributes must precede 'function' or 'local function'"));
  assert.strictEqual(bad.ast.body[0].type, "LocalStatement");
});

const typeOf = (src) => simplify(ok(`type _T = ${src}`).body[0].value);
check("basic and singleton types", () => {
  assert.strictEqual(typeOf("nil").type, "NilType");
  assert.deepStrictEqual(typeOf('"lit"'), { type: "SingletonType", value: "lit" });
  assert.deepStrictEqual(typeOf("true"), { type: "SingletonType", value: true });
  assert.deepStrictEqual(typeOf("mod.Type"), { type: "IdentifierType", name: "Type", module: "mod" });
});
check("union / optional / intersection", () => {
  const u = typeOf("number | string?");
  assert.strictEqual(u.type, "UnionType");
  assert.deepStrictEqual(u.types.map((t) => t.optional), [false, true]);
  const abc = typeOf("A & B | C");
  assert.strictEqual(abc.type, "UnionType");
  assert.strictEqual(abc.types[0].type.type, "IntersectionType");
  assert.deepStrictEqual(abc.types.map((t) => t.optional), [false, false]);
  const o = typeOf("number?");
  assert.strictEqual(o.type, "UnionType");
  assert.strictEqual(o.types[0].optional, true);
  assert.strictEqual(o.types[0].type.name, "number");
  const i = typeOf("A & B & C");
  assert.strictEqual(i.type, "IntersectionType");
  assert.strictEqual(i.types.length, 3);
  const mixed = typeOf("A | B & C");
  assert.strictEqual(mixed.types[1].type.type, "IntersectionType");
});
check("type arguments incl. nested >> splitting", () => {
  const t = typeOf("Array<Array<number>>");
  assert.strictEqual(t.typeParams[0].typeParams[0].name, "number");
  const m = typeOf("Map<string, number>");
  assert.strictEqual(m.typeParams.length, 2);
  const p = typeOf("Foo<...number>");
  assert.strictEqual(p.typeParams[0].type, "VariadicTypePack");
  const q = typeOf("Foo<T...>");
  assert.strictEqual(q.typeParams[0].type, "GenericTypePack");
});
check("table types: props, indexer, array, read/write", () => {
  const t = typeOf("{ x: number, read y: string, write [string]: boolean }");
  assert.strictEqual(t.props[0].type, "TablePropType");

  assert.ok(!("readOnly" in t.props[0]) && !("writeOnly" in t.props[0]));
  assert.deepStrictEqual([t.props[1].readOnly, t.props[1].writeOnly], [true, false]);
  assert.strictEqual(t.props[2].type, "TableIndexerType");
  assert.deepStrictEqual([t.props[2].readOnly, t.props[2].writeOnly], [false, true]);
  const t2 = typeOf("{ write z: number, [string]: boolean, read [number]: string }");
  assert.deepStrictEqual([t2.props[0].readOnly, t2.props[0].writeOnly], [false, true]);
  assert.strictEqual(t2.props[1].type, "TableIndexerType");
  assert.ok(!("readOnly" in t2.props[1]) && !("writeOnly" in t2.props[1]));
  assert.deepStrictEqual([t2.props[2].readOnly, t2.props[2].writeOnly], [true, false]);
  const arr = typeOf("{ number }");
  assert.strictEqual(arr.arrayType.name, "number");
  assert.strictEqual(arr.props, undefined);
  const empty = typeOf("{}");
  assert.deepStrictEqual(empty.props, []);
  const named = typeOf("{ read: number }");
  assert.strictEqual(named.props[0].name, "read");
  assert.ok(!("readOnly" in named.props[0]) && !("writeOnly" in named.props[0]));
});
check("function types, packs, typeof, paren", () => {
  const f = typeOf("(x: number, string, ...boolean) -> (number, string)");
  assert.strictEqual(f.type, "FunctionType");

  assert.strictEqual(f.params[0].name, "x");
  assert.strictEqual(f.params[0].type.type, "IdentifierType");
  assert.strictEqual(f.params[0].type.name, "number");
  assert.deepStrictEqual(Object.keys(f.params[1]), ["type"]);
  assert.strictEqual(f.params[1].type.name, "string");

  assert.strictEqual(f.params[2].type, "VariadicTypePack");
  assert.strictEqual(f.params[2].inner.name, "boolean");
  assert.strictEqual(f.returnType.type, "TypePack");
  const ex = typeOf("(x: number, ...string) -> (boolean, string)");
  assert.strictEqual(ex.params[0].name, "x");
  assert.strictEqual(ex.params[1].type, "VariadicTypePack");
  assert.strictEqual(ex.params[1].inner.name, "string");
  assert.strictEqual(ex.returnType.type, "TypePack");
  assert.deepStrictEqual(ex.returnType.types.map((t) => t.name), ["boolean", "string"]);
  const g = typeOf("<T>(T) -> T");
  assert.deepStrictEqual(g.generics, ["T"]);
  assert.strictEqual(typeOf("typeof(game.Workspace)").type, "TypeofType");
  assert.strictEqual(typeOf("(number)").type, "ParenType");
  assert.strictEqual(typeOf("() -> ()").returnType.type, "TypePack");
  assert.strictEqual(typeOf("...number").type, "VariadicTypePack");
  assert.strictEqual(typeOf("T...").type, "GenericTypePack");
});
check("type / export type / type function with defaults", () => {
  const a = body0("type Pair<T, U = string> = { first: T, second: U }");
  assert.strictEqual(a.type, "TypeStatement");
  assert.strictEqual(a.generics.type, "GenericTypeListWithDefaults");
  assert.strictEqual(a.generics.params[1].default.name, "string");
  const pk = body0("type F<T, U = number, V...> = T");
  assert.deepStrictEqual(pk.generics.params.map((e) => e.name), ["T", "U", "V..."]);
  assert.strictEqual(pk.generics.params[1].default.name, "number");
  assert.strictEqual(pk.generics.params[2].variadic, undefined);
  assert.deepStrictEqual(body0("type function id<T>(t: T): T return t end").generics, ["T"]);
  assert.deepStrictEqual(exprOf("function<T>(x: T): T return x end").generics, ["T"]);
  assert.deepStrictEqual(body0("function f<T, U...>(x: T) end").generics, ["T", "U..."]);
  assert.strictEqual(body0("export type Foo = number").type, "ExportTypeStatement");
  const tf = body0("type function id(t: type): type return t end");
  assert.strictEqual(tf.type, "TypeFunctionStatement");
  assert.strictEqual(body0("export type function id(t) return t end").type, "ExportTypeFunctionStatement");

  assert.strictEqual(body0("type X<T>=Array<T>").type, "TypeStatement");
});

check("goto and labels are errors", () => {
  const g = parseSrc("goto skip\nlocal a = 1");
  assert.ok(g.errors.length >= 1);
  assert.strictEqual(g.ast.body[0].type, "LocalStatement");
  const l = parseSrc("::skip::\nlocal a = 1");
  assert.ok(l.errors.length >= 1);
  assert.strictEqual(l.ast.body[0].type, "LocalStatement");

  assert.deepStrictEqual(parseSrc("goto = 1").errors, []);
});
check("syntax errors recover with partial AST", () => {
  const cases = [
    "local = 1",
    "if then end",
    "function (",
    "a + b",
    "f() = 1",
    "end",
    "local x: = 1",
    "type X = ",
    "return 1 local x = 2",
    "for do end",
    "{",
    "x = {1,,2}",
    "@",
    "local function",
  ];
  for (const src of cases) {
    const { ast, errors } = parseSrc(src);
    assert.strictEqual(ast.type, "Chunk", src);
    assert.ok(errors.length >= 1, `expected error for ${JSON.stringify(src)}`);
    for (const e of errors) {
      assert.strictEqual(typeof e.message, "string");
      assert.ok(e.loc && e.loc.start && e.loc.end, src);
    }
  }

  const r = parseSrc("local = 1\nlocal good = 2");
  assert.ok(r.ast.body.some((s) => s.type === "LocalStatement" && s.vars[0].name === "good"));
});
check("error recovery: nameless function / local <number>", () => {

  const nf = parseSrc("function (");
  assert.ok(nf.errors.length >= 1);
  assert.deepStrictEqual(nf.ast.body, []);
  const nf2 = parseSrc("function () end\nlocal good = 1");
  assert.ok(nf2.errors.length >= 1);
  assert.deepStrictEqual(nf2.ast.body.map((s) => s.type), ["LocalStatement"]);

  const rec = parseSrc("local 1x = 2");
  assert.strictEqual(rec.errors.length, 2);
  assert.strictEqual(rec.ast.body.length, 1);
  assert.deepStrictEqual(simplify(rec.ast.body[0]), {
    type: "AssignmentStatement",
    vars: [{ type: "Identifier", name: "x" }],
    values: [{ type: "NumberLiteral", value: "2", raw: "2" }],
  });
});
check("every node carries loc", () => {
  const ast = ok("local function f<T>(x: T): T\n return x :: T\nend\nf(1)");
  const seen = [];
  (function walk(n) {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n && typeof n === "object") {
      if (typeof n.type === "string" && n.type !== "IdentifierType") seen.push(n);
      Object.values(n).forEach(walk);
    }
  })(ast);
  assert.ok(seen.length > 5);
  for (const n of seen) {
    assert.ok(n.loc && n.loc.start && n.loc.end, JSON.stringify(n.type));
  }
});
check("Parser class + parse() entry points", () => {
  const p = new Parser(lex("local x <const> = 1"));
  assert.strictEqual(p.parse().type, "Chunk");
  assert.deepStrictEqual(p.getErrors(), []);
  assert.deepStrictEqual(p.getDroppedVarAttributes(), ["const"]);
  assert.strictEqual(parse(lex("return 1")).body[0].type, "ReturnStatement");
  assert.strictEqual(parse([]).type, "Chunk");
});
check("larger program", () => {
  ok(`
    export type Config = { name: string, tags: { string }, opts: { [string]: any }? }
    local Players = game:GetService("Players")
    @native local function greet<T>(who: T, count: number?): string
      local msg = \`hello {who} x{count or 1}\`
      if count and count > 3 then
        return msg .. "!"
      elseif count == 0 then
        return "none"
      end
      return msg
    end
    local total = 0
    for i, p in ipairs(Players:GetPlayers()) do
      if p.Name == "x" then continue end
      total += #p.Name
    end
    local cfg: Config = { name = "a", tags = {} }
    print(greet(cfg.name :: string, total), if total > 0 then "y" else "n")
    return cfg
  `);
});
check("fuzz: random token soup never throws or hangs", () => {
  const pieces = ["local", "function", "end", "if", "then", "else", "x", "1", '"s"',
    "(", ")", "{", "}", ",", "=", "+", "::", "<", ">", ":", ".", "...", "@",
    "type", "continue", "return", ";", "|", "&", "?", "->", "`t{u}`", "for", "in", "do"];
  let seed = 42;
  const rand = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648;
  for (let iter = 0; iter < 500; iter++) {
    const n = 1 + Math.floor(rand() * 40);
    const src = Array.from({ length: n }, () => pieces[Math.floor(rand() * pieces.length)]).join(" ");
    const { ast } = parseSrc(src);
    assert.strictEqual(ast.type, "Chunk");
  }
});

check("extra constructs", () => {
  ok("local x: number, y: string = 1, 'a'");
  ok("function a:m<T>(x: T): T... return x end");
  ok("local f = function(...): ...number return ... end");
  ok("f(x :: Array<number>, y)");
  ok("local t = { a = 1 :: number, b = 2 }");
  ok("type F = <T>(T) -> T");
  ok('type S = "a" | "b" | nil');
  ok("type T = { x: number } & { y: string }");
  ok("type T = (number | string)?");
  ok("type T = typeof(f(1))");
  ok("type T = { read write [string]: number, type: string, continue: boolean }");
  ok("local t = { type = 1, continue = 2 } print(t.type, t.continue)");
  ok("for type, continue in pairs(t) do print(type) end");
  ok("repeat local done = check() until done");
  ok("a.b:c().d = 1");
  ok("x = `outer {`inner {y}`} end`");
  ok("x = `t {{1, 2}}`");
  const u = typeOf("Foo<(number, string), boolean>");
  assert.strictEqual(u.typeParams[0].type, "TypePack");
  const v = typeOf("(T...) -> T...");
  assert.strictEqual(v.params[0].type, "GenericTypePack");
  assert.strictEqual(v.params[0].name, "T");
  assert.strictEqual(v.returnType.type, "GenericTypePack");
});
check("tokens with raw instead of value", () => {
  const loc = { start: { line: 1, column: 0, offset: 0 }, end: { line: 1, column: 1, offset: 1 } };
  const toks = [
    { type: "Keyword", raw: "local", loc },
    { type: "Identifier", raw: "x", loc },
    { type: "Punctuator", raw: "=", loc },
    { type: "Number", raw: "1_000", loc },
    { type: "EOF", loc },
  ];
  const { ast, errors } = parseWithErrors(toks);
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(ast.body[0].values[0].value, "1_000");
  assert.strictEqual(ast.body[0].values[0].raw, "1_000");
});

check("export as ordinary name vs export type", () => {
  assert.strictEqual(body0("export = 1").type, "AssignmentStatement");
  assert.strictEqual(body0("export()").type, "FunctionCallStatement");
  assert.strictEqual(body0("export.x = 1").type, "AssignmentStatement");
  assert.strictEqual(body0("export += 1").type, "CompoundAssignmentStatement");
  assert.strictEqual(exprOf("export").name, "export");
  assert.strictEqual(body0("local x = export").values[0].name, "export");
  assert.strictEqual(body0("local export = 1").vars[0].name, "export");
  assert.strictEqual(body0("holder.export = 99").type, "AssignmentStatement");
  assert.strictEqual(body0("function holder:export() return 5 end").name.method, "export");
  assert.strictEqual(exprOf("{ export = 7 }").fields[0].name, "export");
  assert.strictEqual(body0("export type Vec = { x: number }").type, "ExportTypeStatement");
  assert.strictEqual(body0("export type function id(t) return t end").type, "ExportTypeFunctionStatement");
  ok(`
    local holder = {}
    holder.export = 99
    local export = holder.export + 1
    local tbl = { export = 7, type = 8 }
    function holder:export(): number return 5 end
    print(export, tbl.export, holder:export())
  `);
});
check("for-in annotation is an error, numeric annotation ok", () => {
  const bad = parseSrc("for k: string in pairs(t) do end");
  assert.ok(bad.errors.length >= 1);
  const bad2 = parseSrc("for k, v: number in pairs(t) do end");
  assert.ok(bad2.errors.length >= 1);
  assert.deepStrictEqual(parseSrc("for i: number = 1, 10 do end").errors, []);
});
check("shift operators from single-char punctuators", () => {
  assert.strictEqual(exprOf("a << b").operator, "<<");
  assert.strictEqual(exprOf("a >> b").operator, ">>");
  const e = exprOf("a << b + c >> d");
  assert.strictEqual(e.operator, ">>");
  assert.strictEqual(e.left.operator, "<<");
  assert.strictEqual(exprOf("a < b").operator, "<");
  assert.strictEqual(exprOf("a > b").operator, ">");

  assert.strictEqual(typeOf("Array<Array<number>>").typeParams[0].typeParams[0].name, "number");
});
check("missing local values tolerated", () => {
  const { ast, errors } = parseSrc("local x =");
  assert.deepStrictEqual(errors, []);
  assert.strictEqual(ast.body[0].type, "LocalStatement");
  assert.deepStrictEqual(ast.body[0].vars, [{ name: "x" }]);
  assert.deepStrictEqual(ast.body[0].values, []);
});

console.log(`\n${passed} checks passed`);
