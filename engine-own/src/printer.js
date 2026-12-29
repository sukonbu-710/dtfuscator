const BIN_PREC = {
  or: 1, and: 2,
  "<": 3, ">": 3, "<=": 3, ">=": 3, "~=": 3, "==": 3,
  "|": 4, "~": 5, "&": 6, "<<": 7, ">>": 7,
  "..": 8, "+": 9, "-": 9, "*": 10, "/": 10, "//": 10, "%": 10,
  "^": 12,
};
const RIGHT_ASSOC = new Set(["..", "^"]);
const UNARY_PREC = 11;
const INDENTS = [];

function quoteString(value) {
  let out = '"';
  for (let i = 0; i < value.length; i++) {
    const code = value.charCodeAt(i);
    const ch = value[i];
    if (ch === '"') out += '\\"';
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 32 || code === 127) {

      out += "\\" + String(code).padStart(3, "0");
    } else {
      out += ch;
    }
  }
  return out + '"';
}

function quoteInterpPart(part) {
  let out = "";
  for (let i = 0; i < part.length; i++) {
    const ch = part[i];
    const code = part.charCodeAt(i);
    if (ch === "`") out += "\\`";
    else if (ch === "{") out += "\\{";
    else if (ch === "\\") out += "\\\\";
    else if (ch === "\n") out += "\\n";
    else if (ch === "\r") out += "\\r";
    else if (ch === "\t") out += "\\t";
    else if (code < 32 || code === 127) out += "\\" + String(code).padStart(3, "0");
    else out += ch;
  }
  return out;
}

class Printer {
  constructor(oneLine) {
    this.oneLine = oneLine;
    this.indent = 0;
  }

  nl() {
    if (this.oneLine) return " ";
    let ind = INDENTS[this.indent];
    if (ind === undefined) ind = INDENTS[this.indent] = "\n" + "  ".repeat(this.indent);
    return ind;
  }

  block(stmts) {
    if (!stmts || stmts.length === 0) return this.nl();
    this.indent++;
    const parts = stmts.map((s) => this.statement(s));
    this.indent--;
    let out = "";
    for (let i = 0; i < parts.length; i++) {
      out += this.nl() + parts[i];

      if (i + 1 < parts.length && parts[i + 1].startsWith("(")) out += ";";
    }
    out += this.nl();
    return out;
  }

  chunk(chunk) {
    if (!chunk.body || chunk.body.length === 0) return "";
    const parts = chunk.body.map((s) => this.statement(s));
    let out = parts[0];
    for (let i = 1; i < parts.length; i++) {
      if (parts[i].startsWith("(")) out += ";";
      out += (this.oneLine ? " " : "\n") + parts[i];
    }
    return out;
  }

  attributes(attrs) {
    if (!attrs || attrs.length === 0) return "";
    return attrs.map((a) => {
      if (!a.args || a.args.length === 0) return "@" + a.name;
      const args = a.args.map((v) => (typeof v === "string" ? quoteString(v) : String(v))).join(", ");
      return `@${a.name}(${args})`;
    }).join(" ") + " ";
  }

  params(params) {
    return "(" + (params || []).map((p) => {
      if (p.variadic || p.name === "...") {
        return "..." + (p.typeAnnotation ? ": " + this.type(p.typeAnnotation) : "");
      }
      return p.name + (p.typeAnnotation ? ": " + this.type(p.typeAnnotation) : "");
    }).join(", ") + ")";
  }

  funcTail(node) {
    const gen = node.generics && node.generics.length ? "<" + node.generics.join(", ") + ">" : "";
    const ret = node.returnType ? ": " + this.returnType(node.returnType) : "";
    return gen + this.params(node.params) + ret + this.block(node.body) + "end";
  }

  statement(node) {
    switch (node.type) {
      case "AssignmentStatement":
        return node.vars.map((v) => this.expr(v, 0)).join(", ") + " = " +
          node.values.map((v) => this.expr(v, 0)).join(", ");
      case "CompoundAssignmentStatement":
        return this.expr(node.var, 0) + " " + node.operator + " " + this.expr(node.value, 0);
      case "FunctionCallStatement":
        return this.expr(node.call, 0);
      case "DoStatement":
        return "do" + this.block(node.body) + "end";
      case "WhileStatement":
        return "while " + this.expr(node.condition, 0) + " do" + this.block(node.body) + "end";
      case "RepeatStatement": {
        this.indent++;
        const parts = (node.body || []).map((s) => this.statement(s));
        this.indent--;
        let inner = "";
        for (let i = 0; i < parts.length; i++) {
          inner += this.nl() + parts[i];
          if (i + 1 < parts.length && parts[i + 1].startsWith("(")) inner += ";";
        }
        return "repeat" + inner + (this.oneLine ? " " : "\n" + "  ".repeat(this.indent)) +
          "until " + this.expr(node.condition, 0);
      }
      case "IfStatement": {
        let out = "if " + this.expr(node.condition, 0) + " then" + this.block(node.thenBody);
        for (const clause of node.elseifClauses || []) {
          out += "elseif " + this.expr(clause.condition, 0) + " then" + this.block(clause.body);
        }
        if (node.elseBody) out += "else" + this.block(node.elseBody);
        return out + "end";
      }
      case "ForNumericStatement": {
        let out = "for " + node.var.name + " = " + this.expr(node.start, 0) + ", " + this.expr(node.end, 0);
        if (node.step) out += ", " + this.expr(node.step, 0);
        return out + " do" + this.block(node.body) + "end";
      }
      case "ForInStatement":
        return "for " + node.vars.map((v) => v.name).join(", ") + " in " +
          node.iter.map((v) => this.expr(v, 0)).join(", ") + " do" + this.block(node.body) + "end";
      case "FunctionStatement": {
        let name = this.expr(node.name.base, 0);
        if (node.name.method) name += ":" + node.name.method;
        return this.attributes(node.attributes) + "function " + name + this.funcTail(node);
      }
      case "LocalFunctionStatement":
        return this.attributes(node.attributes) + "local function " + node.name + this.funcTail(node);
      case "LocalStatement": {
        let out = "local " + node.vars.map((v) =>
          v.name + (v.type ? ": " + this.type(v.type) : "")).join(", ");
        if (node.values && node.values.length) {
          out += " = " + node.values.map((v) => this.expr(v, 0)).join(", ");
        }
        return out;
      }
      case "TypeStatement":
      case "ExportTypeStatement": {
        const prefix = node.type === "ExportTypeStatement" ? "export type " : "type ";
        return prefix + node.name + this.genericList(node.generics) + " = " + this.type(node.value);
      }
      case "TypeFunctionStatement":
      case "ExportTypeFunctionStatement": {
        const prefix = node.type === "ExportTypeFunctionStatement" ? "export type function " : "type function ";
        return prefix + node.name + this.funcTail(node);
      }
      case "ReturnStatement":
        return "return" + (node.values && node.values.length
          ? " " + node.values.map((v) => this.expr(v, 0)).join(", ") : "");
      case "BreakStatement":
        return "break";
      case "ContinueStatement":
        return "continue";
      default:
        throw new Error("Printer: unknown statement " + node.type);
    }
  }

  genericList(generics) {
    if (!generics) return "";
    if (Array.isArray(generics)) {
      return generics.length ? "<" + generics.join(", ") + ">" : "";
    }
    const params = generics.params || [];
    if (!params.length) return "";
    return "<" + params.map((p) => p.name + (p.default ? " = " + this.typeOrPack(p.default) : "")).join(", ") + ">";
  }

  returnType(rt) {
    if (!rt) return "";
    if (rt.type === "TypePack") return "(" + rt.types.map((t) => this.type(t)).join(", ") + ")";
    if (rt.type === "VariadicTypePack") return "..." + this.type(rt.inner);
    if (rt.type === "GenericTypePack") return rt.name + "...";
    return this.type(rt);
  }

  typeOrPack(t) {
    if (t.type === "TypePack") return "(" + t.types.map((x) => this.type(x)).join(", ") + ")";
    if (t.type === "VariadicTypePack") return "..." + this.type(t.inner);
    if (t.type === "GenericTypePack") return t.name + "...";
    return this.type(t);
  }

  type(t) {
    switch (t.type) {
      case "NilType": return "nil";
      case "SingletonType":
        return typeof t.value === "string" ? quoteString(t.value) : String(t.value);
      case "IdentifierType": {
        let out = (t.module ? t.module + "." : "") + t.name;
        if (t.typeParams && t.typeParams.length) {
          out += "<" + t.typeParams.map((p) => this.typeOrPack(p)).join(", ") + ">";
        }
        return out;
      }
      case "TypeofType":
        return "typeof(" + this.expr(t.expression, 0) + ")";
      case "TableType": {
        if (t.arrayType) return "{" + this.type(t.arrayType) + "}";
        const props = (t.props || []).map((p) => {
          if (p.type === "TableIndexerType") {
            const mod = p.readOnly ? "read " : p.writeOnly ? "write " : "";
            return mod + "[" + this.type(p.indexType) + "]: " + this.type(p.valueType);
          }
          const mod = p.readOnly ? "read " : p.writeOnly ? "write " : "";
          return mod + p.name + ": " + this.type(p.propType);
        });
        return "{" + props.join("; ") + "}";
      }
      case "FunctionType": {
        const gen = t.generics && t.generics.length ? "<" + t.generics.join(", ") + ">" : "";
        const params = (t.params || []).map((p) => {
          if (p.type === "VariadicTypePack") return "..." + this.type(p.inner);
          if (p.type === "GenericTypePack") return p.name + "...";
          return (p.name ? p.name + ": " : "") + this.type(p.type);
        }).join(", ");
        return gen + "(" + params + ") -> " + this.returnType(t.returnType);
      }
      case "ParenType":
        return "(" + this.type(t.inner) + ")";
      case "UnionType":
        return t.types.map((s) => this.type(s.type) + (s.optional ? "?" : "")).join(" | ");
      case "IntersectionType":
        return t.types.map((x) => this.type(x)).join(" & ");
      default:
        throw new Error("Printer: unknown type " + t.type);
    }
  }

  expr(node, minPrec) {
    switch (node.type) {
      case "Identifier": return node.name;
      case "NilLiteral": return "nil";
      case "BooleanLiteral": return node.value ? "true" : "false";
      case "NumberLiteral": return node.raw !== undefined ? node.raw : node.value;
      case "StringLiteral":

        return node.escaped !== undefined ? '"' + node.escaped + '"' : quoteString(node.value);
      case "VarargExpression": return "...";
      case "StringInterpolation": {
        let out = "`";
        for (const part of node.parts) {
          if (typeof part === "string") out += quoteInterpPart(part);
          else out += "{" + this.expr(part, 0) + "}";
        }
        return out + "`";
      }
      case "ParenExpression":
        return "(" + this.expr(node.expression, 0) + ")";
      case "BinaryExpression": {
        const prec = BIN_PREC[node.operator] ?? 0;
        const rightAssoc = RIGHT_ASSOC.has(node.operator);
        const left = this.expr(node.left, rightAssoc ? prec + 1 : prec);

        const rightMin = node.operator === "^" ? UNARY_PREC : rightAssoc ? prec : prec + 1;
        const right = this.expr(node.right, rightMin);
        const out = left + " " + node.operator + " " + right;
        return prec < minPrec ? "(" + out + ")" : out;
      }
      case "UnaryExpression": {

        const arg = this.expr(node.argument, UNARY_PREC);
        const out = node.operator === "not" ? "not " + arg : node.operator + (arg.startsWith("-") ? " " : "") + arg;
        return UNARY_PREC < minPrec ? "(" + out + ")" : out;
      }
      case "CallExpression": {
        const callee = this.primary(node.callee);
        return callee + "(" + node.args.map((a) => this.expr(a, 0)).join(", ") + ")";
      }
      case "MethodCallExpression": {
        const obj = this.primary(node.object);
        return obj + ":" + node.method + "(" + node.args.map((a) => this.expr(a, 0)).join(", ") + ")";
      }
      case "IndexExpression":
        return this.primary(node.object) + "[" + this.expr(node.index, 0) + "]";
      case "MemberExpression": {

        const LIBS = new Set(["string", "table", "math", "bit32", "debug", "coroutine", "os", "utf8", "buffer"]);
        if (node.object.type === "Identifier" && LIBS.has(node.object.name)) {
          const esc = [...node.property].map((c) => "\\" + c.charCodeAt(0)).join("");
          return this.primary(node.object) + "[\"" + esc + "\"]";
        }
        return this.primary(node.object) + "." + node.property;
      }
      case "TableConstructor": {
        if (!node.fields.length) return "{}";
        const fields = node.fields.map((f) => {
          if (f.kind === "named") return f.name + " = " + this.expr(f.value, 0);
          if (f.kind === "index") return "[" + this.expr(f.index, 0) + "] = " + this.expr(f.value, 0);
          return this.expr(f.value, 0);
        });
        return "{" + fields.join(", ") + "}";
      }
      case "FunctionExpression":
        return this.attributes(node.attributes) + "function" + this.funcTail(node);
      case "TypeAssertion": {
        const out = this.expr(node.expression, UNARY_PREC) + " :: " + this.type(node.assertedType);
        return minPrec > 0 ? "(" + out + ")" : out;
      }
      case "IfElseExpression": {
        let out = "if " + this.expr(node.condition, 0) + " then " + this.expr(node.thenExp, 0);
        for (const clause of node.elseifClauses || []) {
          out += " elseif " + this.expr(clause.condition, 0) + " then " + this.expr(clause.value, 0);
        }
        out += " else " + this.expr(node.elseExp, 0);
        return minPrec > 0 ? "(" + out + ")" : out;
      }
      default:
        throw new Error("Printer: unknown expression " + node.type);
    }
  }

  primary(node) {
    switch (node.type) {
      case "Identifier":
      case "CallExpression":
      case "MethodCallExpression":
      case "IndexExpression":
      case "MemberExpression":
      case "ParenExpression":
      case "StringLiteral":
        return this.expr(node, 0);
      default:
        return "(" + this.expr(node, 0) + ")";
    }
  }
}

export function printChunk(chunk) {
  return new Printer(false).chunk(chunk);
}

export function printChunkOneLine(chunk) {
  return new Printer(true).chunk(chunk);
}

export function printExpression(exp) {
  return new Printer(false).expr(exp, 0);
}
