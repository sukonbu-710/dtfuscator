import {
  KEYWORDS,
  MULTI_CHAR_OPERATORS,
  SINGLE_CHAR_OPERATORS,
} from "./tokens.js";

const OPERATORS_BY_LENGTH = [...MULTI_CHAR_OPERATORS].sort(
  (a, b) => b.length - a.length,
);

const SIMPLE_ESCAPES = {
  a: "\u0007",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
  v: "\v",
  "\\": "\\",
  '"': '"',
  "'": "'",
};

function isDigit(ch) {
  return ch >= "0" && ch <= "9";
}

function isHexDigit(ch) {
  return (
    isDigit(ch) ||
    (ch >= "a" && ch <= "f") ||
    (ch >= "A" && ch <= "F")
  );
}

function isNameStart(ch) {
  return (
    (ch >= "a" && ch <= "z") ||
    (ch >= "A" && ch <= "Z") ||
    ch === "_"
  );
}

function isNameChar(ch) {
  return isNameStart(ch) || isDigit(ch);
}

function isWhitespace(ch) {
  return (
    ch === " " ||
    ch === "\t" ||
    ch === "\n" ||
    ch === "\r" ||
    ch === "\v" ||
    ch === "\f"
  );
}

export class Lexer {
  constructor(source) {
    this.source = String(source);
    this.pos = 0;
    this.line = 1;
    this.column = 1;
    this.tokens = [];
    this.errors = [];
  }

  lex() {
    for (;;) {
      this.skipTrivia();
      if (this.atEnd()) break;
      this.scanToken();
    }
    const here = this.position();
    this.tokens.push({
      type: "EOF",
      loc: { start: here, end: { ...here } },
    });
    return { tokens: this.tokens, errors: this.errors };
  }

  atEnd() {
    return this.pos >= this.source.length;
  }

  peek(ahead = 0) {
    return this.source[this.pos + ahead] ?? "";
  }

  position() {
    return { line: this.line, column: this.column, offset: this.pos };
  }

  advance() {
    const ch = this.source[this.pos];
    if (ch === "\r") {
      this.pos += this.source[this.pos + 1] === "\n" ? 2 : 1;
      this.line += 1;
      this.column = 1;
    } else if (ch === "\n") {
      this.pos += 1;
      this.line += 1;
      this.column = 1;
    } else {
      this.pos += 1;
      this.column += 1;
    }
    return ch;
  }

  emit(type, start, fields = {}) {
    const token = { type, loc: { start, end: this.position() } };
    Object.assign(token, fields);
    this.tokens.push(token);
  }

  error(message, start, end = this.position()) {
    this.errors.push({ message, loc: { start, end } });
  }

  skipTrivia() {

    const src = this.source;
    for (;;) {
      let pos = this.pos;
      while (pos < src.length) {
        const c = src.charCodeAt(pos);
        if (c === 32 || c === 9 || c === 11 || c === 12) {
          pos++; this.column++;
        } else if (c === 10) {
          pos++; this.line++; this.column = 1;
        } else if (c === 13) {
          pos += src.charCodeAt(pos + 1) === 10 ? 2 : 1;
          this.line++; this.column = 1;
        } else break;
      }
      this.pos = pos;
      if (src[pos] === "-" && src[pos + 1] === "-") {
        this.scanComment();
        continue;
      }
      return;
    }
  }

  longBracketOpen(at) {
    if (this.source[at] !== "[") return null;
    let i = at + 1;
    while (this.source[i] === "=") i += 1;
    if (this.source[i] !== "[") return null;
    return { level: i - at - 1, length: i - at + 1 };
  }

  consumeLongBracketBody(level) {
    const close = "]" + "=".repeat(level) + "]";
    while (!this.atEnd()) {
      if (this.source.startsWith(close, this.pos)) {
        for (let i = 0; i < close.length; i += 1) this.advance();
        return true;
      }
      this.advance();
    }
    return false;
  }

  scanComment() {
    const start = this.position();
    this.advance();
    this.advance();
    const open = this.longBracketOpen(this.pos);
    if (open) {
      for (let i = 0; i < open.length; i += 1) this.advance();
      if (!this.consumeLongBracketBody(open.level)) {
        this.error("Unterminated block comment", start);
      }
      return;
    }

    const re = /[\r\n]/g;
    re.lastIndex = this.pos;
    const m = re.exec(this.source);
    const end = m ? m.index : this.source.length;
    this.column += end - this.pos;
    this.pos = end;
  }

  scanToken() {
    const start = this.position();
    const ch = this.peek();

    if (isNameStart(ch)) {
      this.scanName(start);
      return;
    }
    if (isDigit(ch) || (ch === "." && isDigit(this.peek(1)))) {
      this.scanNumber(start);
      return;
    }
    if (ch === '"' || ch === "'") {
      this.scanShortString(start);
      return;
    }
    if (ch === "`") {
      this.scanInterpolatedString(start);
      return;
    }
    if (ch === "[") {
      const open = this.longBracketOpen(this.pos);
      if (open) {
        this.scanLongString(start, open);
        return;
      }

    }
    this.scanPunctuator(start);
  }

  scanName(start) {
    const from = this.pos;
    const src = this.source;
    let pos = from;
    while (pos < src.length) {
      const c = src.charCodeAt(pos);
      if ((c >= 97 && c <= 122) || (c >= 65 && c <= 90) ||
          (c >= 48 && c <= 57) || c === 95) pos++;
      else break;
    }
    this.column += pos - from;
    this.pos = pos;
    const word = src.slice(from, pos);

    this.emit(KEYWORDS.has(word) ? "Keyword" : "Identifier", start, {
      value: word,
    });
  }

  scanPunctuator(start) {

    const src = this.source;
    const ch = src[this.pos];
    const c1 = src[this.pos + 1];
    const c2 = src[this.pos + 2];
    let op = null;
    if (ch === "/" && c1 === "/" && c2 === "=") op = "//=";
    else if (ch === "." && c1 === "." && c2 === "=") op = "..=";
    else if (ch === "." && c1 === "." && c2 === ".") op = "...";
    else if (c1 === "=" && "+-*/%^<>~=".includes(ch)) op = ch + "=";
    else if (ch === "/" && c1 === "/") op = "//";
    else if (ch === "." && c1 === ".") op = "..";
    else if (ch === "-" && c1 === ">") op = "->";
    else if (ch === ":" && c1 === ":") op = "::";
    if (op !== null) {
      this.pos += op.length;
      this.column += op.length;
      this.emit("Punctuator", start, { value: op });
      return;
    }
    if (SINGLE_CHAR_OPERATORS.includes(ch)) {
      this.pos += 1;
      this.column += 1;
      this.emit("Punctuator", start, { value: ch });
      return;
    }

    const bad = String.fromCodePoint(this.source.codePointAt(this.pos));
    for (let i = 0; i < bad.length; i += 1) this.advance();
    this.error(`Unexpected character: "${bad}"`, start);
  }

  scanNumber(start) {
    const from = this.pos;

    if (this.peek() === "0" && (this.peek(1) === "x" || this.peek(1) === "X")) {
      this.advance();
      this.advance();
      this.consumeRun(isHexDigit);

      if (this.peek() === "." && isHexDigit(this.peek(1))) {
        this.advance();
        this.consumeRun(isHexDigit);
      }
      if (this.peek() === "p" || this.peek() === "P") {
        this.consumeExponent();
      }
    } else if (
      this.peek() === "0" &&
      (this.peek(1) === "b" || this.peek(1) === "B")
    ) {
      this.advance();
      this.advance();
      const isBinary = (ch) => ch === "0" || ch === "1";
      this.consumeRun(isBinary);
    } else {
      this.consumeRun(isDigit);
      if (this.peek() === "." && isDigit(this.peek(1))) {
        this.advance();
        this.consumeRun(isDigit);
      }
      if (this.peek() === "e" || this.peek() === "E") {
        this.consumeExponent();
      }
    }

    const raw = this.source.slice(from, this.pos);
    this.emit("Number", start, { value: raw.replace(/_/g, ""), raw });
  }

  consumeRun(isDigitLike) {
    let sawDigit = false;
    for (;;) {
      const ch = this.peek();
      if (isDigitLike(ch)) {
        sawDigit = true;
        this.advance();
      } else if (ch === "_") {
        this.advance();
      } else {
        return sawDigit;
      }
    }
  }

  consumeExponent() {
    this.advance();
    if (this.peek() === "+" || this.peek() === "-") this.advance();
    return this.consumeRun(isDigit);
  }

  scanShortString(start) {
    const from = this.pos;
    const quote = this.advance();
    let value = "";
    let hitNewline = false;
    while (!this.atEnd()) {
      const ch = this.peek();
      if (ch === quote) {
        this.advance();
        break;
      }
      if (ch === "\n" || ch === "\r") {
        hitNewline = true;
        break;
      }
      if (ch === "\\") {
        value += this.decodeEscape();
        continue;
      }
      value += ch;
      this.advance();
    }

    if (hitNewline) {
      this.error("Unterminated string", start);
    }
    this.emit("String", start, {
      value,
      raw: this.source.slice(from, this.pos),
    });
  }

  scanLongString(start, open) {
    const from = this.pos;
    for (let i = 0; i < open.length; i += 1) this.advance();
    const bodyFrom = this.pos;
    const closed = this.consumeLongBracketBody(open.level);
    const closeLength = open.level + 2;
    let value = this.source.slice(
      bodyFrom,
      closed ? this.pos - closeLength : this.pos,
    );

    if (value.startsWith("\r\n")) value = value.slice(2);
    else if (value.startsWith("\n") || value.startsWith("\r")) {
      value = value.slice(1);
    }
    if (!closed) {
      this.error("Unterminated long string", start);
    }
    this.emit("String", start, {
      value,
      raw: this.source.slice(from, this.pos),
    });
  }

  decodeEscape() {
    const start = this.position();
    this.advance();
    if (this.atEnd()) {
      this.error("Unterminated escape sequence", start);
      return "";
    }
    const ch = this.peek();

    if (ch === "\n" || ch === "\r") {
      this.advance();
      return "\n";
    }
    if (Object.hasOwn(SIMPLE_ESCAPES, ch)) {
      this.advance();
      return SIMPLE_ESCAPES[ch];
    }
    if (ch === "z") {

      this.advance();
      while (isWhitespace(this.peek())) this.advance();
      return "";
    }
    if (ch === "x") {
      this.advance();
      const hex = this.source.slice(this.pos, this.pos + 2);
      if (hex.length === 2 && [...hex].every(isHexDigit)) {
        this.advance();
        this.advance();
        return String.fromCharCode(parseInt(hex, 16));
      }
      this.error("Invalid escape sequence: \\x", start);
      return "";
    }
    if (ch === "u") {
      return this.decodeUnicodeEscape(start);
    }
    if (isDigit(ch)) {
      let digits = "";
      while (digits.length < 3 && isDigit(this.peek())) {
        digits += this.advance();
      }
      const code = parseInt(digits, 10);
      if (code > 255) {
        this.error("Decimal escape sequence too large", start);
        return String.fromCharCode(code % 256);
      }
      return String.fromCharCode(code);
    }

    this.advance();
    return ch;
  }

  decodeUnicodeEscape(start) {
    this.advance();
    if (this.peek() !== "{") {
      this.error("Invalid escape sequence: \\u", start);
      return "";
    }
    this.advance();
    let hex = "";
    while (isHexDigit(this.peek())) hex += this.advance();
    if (this.peek() !== "}" || hex === "") {

      while (!this.atEnd() && this.peek() !== "}" && this.peek() !== "\n") {
        this.advance();
      }
      if (this.peek() === "}") this.advance();
      this.error("Invalid unicode escape sequence", start);
      return "";
    }
    this.advance();
    const code = parseInt(hex, 16);
    if (code > 0x10ffff || (code >= 0xd800 && code <= 0xdfff)) {
      this.error("Unicode escape sequence out of range", start);
      return "\uFFFD";
    }
    return String.fromCodePoint(code);
  }

  scanInterpolatedString(start) {
    const from = this.pos;
    this.advance();
    let partStart = start;
    let interpolated = false;
    for (;;) {
      let value = "";
      let outcome = "eof";
      while (!this.atEnd()) {
        const ch = this.peek();
        if (ch === "`") {
          this.advance();
          outcome = "closed";
          break;
        }
        if (ch === "{") {
          outcome = "expression";
          break;
        }
        if (ch === "\\") {
          value += this.decodeEscape();
          continue;
        }
        value += ch;
        this.advance();
      }

      if (outcome !== "expression") {
        if (!interpolated) {
          this.emit("String", start, {
            value,
            raw: this.source.slice(from, this.pos),
          });
        } else if (value !== "") {
          this.emit("InterpPart", partStart, { value });
        }

        if (outcome === "eof") {
          this.error("Unterminated interpolated string", start);
        }
        return;
      }

      interpolated = true;
      this.emit("InterpPart", partStart, { value });
      const braceStart = this.position();
      this.advance();
      this.emit("Punctuator", braceStart, { value: "{" });
      if (!this.scanInterpolationExpression()) {
        this.error("Unterminated interpolated string", start);
        return;
      }
      partStart = this.position();
    }
  }

  scanInterpolationExpression() {
    let depth = 0;
    for (;;) {
      this.skipTrivia();
      if (this.atEnd()) return false;
      const ch = this.peek();
      if (ch === "}" && depth === 0) {
        const braceStart = this.position();
        this.advance();
        this.emit("Punctuator", braceStart, { value: "}" });
        return true;
      }
      if (ch === "{") depth += 1;
      else if (ch === "}") depth -= 1;
      this.scanToken();
    }
  }
}

export function lex(source) {
  return new Lexer(source).lex();
}
