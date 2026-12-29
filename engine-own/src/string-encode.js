import { cloneAst, collectNames, freshName, makeRng, rngInt } from "./ast-util.js";

const LOC = { start: { line: 0, column: 0, offset: 0 }, end: { line: 0, column: 0, offset: 0 } };
const id = (name) => ({ type: "Identifier", name, loc: LOC });
const num = (n) => ({ type: "NumberLiteral", value: String(n), raw: String(n), loc: LOC });
const str = (v) => ({ type: "StringLiteral", value: v, loc: LOC });
const call = (callee, args) => ({ type: "CallExpression", callee, args, loc: LOC });
const member = (object, property) => ({ type: "MemberExpression", object, property, loc: LOC });
const index = (object, idx) => ({ type: "IndexExpression", object, index: idx, loc: LOC });
const bin = (operator, left, right) => ({ type: "BinaryExpression", operator, left, right, loc: LOC });
const localStmt = (name, value) => ({
  type: "LocalStatement", vars: [{ name }], values: value ? [value] : [], loc: LOC,
});
const assignStmt = (target, value) => ({
  type: "AssignmentStatement", vars: [target], values: [value], loc: LOC,
});

const parenStr = (v) => ({
  type: "ParenExpression", expression: str(v), loc: LOC,
});
const escStr = (v) => ({
  type: "StringLiteral", value: v,
  escaped: [...v].map((c) => "\\" + c.charCodeAt(0)).join(""), loc: LOC,
});

function utf8Bytes(s) {
  const bytes = [];
  for (let i = 0; i < s.length; i++) {
    let cp = s.codePointAt(i);
    if (cp > 0xffff) i++;
    if (cp >= 0xd800 && cp <= 0xdfff) cp = 0xfffd;
    if (cp < 0x80) bytes.push(cp);
    else if (cp < 0x800) bytes.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    else if (cp < 0x10000) bytes.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    else bytes.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
  }
  return bytes;
}

function base85(bytes) {
  const padded = [...bytes];
  while (padded.length % 4 !== 0) padded.push(0);
  let out = "";
  for (let i = 0; i < padded.length; i += 4) {
    let v = padded[i] * 16777216 + padded[i + 1] * 65536 + padded[i + 2] * 256 + padded[i + 3];
    const chars = new Array(5);
    for (let j = 4; j >= 0; j--) {
      chars[j] = String.fromCharCode(33 + (v % 85));
      v = Math.floor(v / 85);
    }
    out += chars.join("");
  }
  return out;
}

function frameBytes(bytes, rng) {
  let pad = 4 + rngInt(rng, 17);
  pad += (4 - ((bytes.length + pad + 1) % 4)) % 4;
  const out = [...bytes];
  for (let i = 0; i < pad; i++) out.push(rngInt(rng, 256));
  out.push(pad);
  return out;
}

function chacha20Crypt(data, key, nonce) {
  const rotl = (x, n) => ((x << n) | (x >>> (32 - n))) >>> 0;
  const qr = (x, a, b, c, d) => {
    x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl(x[d] ^ x[a], 16);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl(x[b] ^ x[c], 12);
    x[a] = (x[a] + x[b]) >>> 0; x[d] = rotl(x[d] ^ x[a], 8);
    x[c] = (x[c] + x[d]) >>> 0; x[b] = rotl(x[b] ^ x[c], 7);
  };
  const rd = (bytes, i) =>
    (bytes[i] | (bytes[i + 1] << 8) | (bytes[i + 2] << 16) | (bytes[i + 3] << 24)) >>> 0;
  const out = new Array(data.length);
  for (let off = 0, ctr = 0; off < data.length; off += 64, ctr++) {
    const state = [
      0x61707865, 0x3320646e, 0x79622d32, 0x6b206574,
      rd(key, 0), rd(key, 4), rd(key, 8), rd(key, 12),
      rd(key, 16), rd(key, 20), rd(key, 24), rd(key, 28),
      ctr >>> 0, rd(nonce, 0), rd(nonce, 4), rd(nonce, 8),
    ];
    const x = [...state];
    for (let r = 0; r < 10; r++) {
      qr(x, 0, 4, 8, 12); qr(x, 1, 5, 9, 13); qr(x, 2, 6, 10, 14); qr(x, 3, 7, 11, 15);
      qr(x, 0, 5, 10, 15); qr(x, 1, 6, 11, 12); qr(x, 2, 7, 8, 13); qr(x, 3, 4, 9, 14);
    }
    const n = Math.min(64, data.length - off);
    for (let i = 0; i < n; i++) {
      const w = (x[i >> 2] + state[i >> 2]) >>> 0;
      out[off + i] = data[off + i] ^ ((w >>> ((i & 3) * 8)) & 0xff);
    }
  }
  return out;
}

export function encodeStrings(ast, options = {}) {
  const out = options.inPlace ? ast : cloneAst(ast);
  if (options.enabled === false) return out;

  const rng = makeRng(options.key !== undefined ? options.key * 2654435761 : undefined);
  const used = collectNames(out);
  const decName = freshName(rng, used, "_d");
  const tabName = freshName(rng, used, "_s");
  const byteName = freshName(rng, used, "_b");
  const charName = freshName(rng, used, "_c");
  const bxorName = freshName(rng, used, "_x");
  const concatName = freshName(rng, used, "_t");
  const floorName = freshName(rng, used, "_f");
  const subName = freshName(rng, used, "_u");

  const lazy = options.lazy === true;
  const encName = lazy ? freshName(rng, used, "_e") : null;
  const rawName = lazy ? freshName(rng, used, "_r") : null;
  const metaName = lazy ? freshName(rng, used, "_m") : null;
  const envName = lazy ? freshName(rng, used, "_v") : null;

  const metaArrName = lazy ? freshName(rng, used, "_k") : null;
  const leftName = lazy ? freshName(rng, used, "_l") : null;

  let shareKey = null;
  if (options.stringShareKeyHex !== undefined && options.stringShareKeyHex !== null) {
    const hex = options.stringShareKeyHex;
    if (typeof hex !== "string" || !/^[0-9a-fA-F]{64}$/.test(hex)) {
      throw new Error("stringShareKeyHex must be 64 hex characters");
    }
    shareKey = [];
    for (let i = 0; i < 64; i += 2) shareKey.push(parseInt(hex.slice(i, i + 2), 16));
  }
  const shareGlobal = shareKey
    ? (typeof options.stringShareName === "string" && /^_[a-z][a-z0-9]*$/.test(options.stringShareName)
        ? options.stringShareName
        : "_qzx8kv2nmp")
    : null;
  const ksName = shareKey ? freshName(rng, used, "_q") : null;
  const shareDecName = shareKey ? freshName(rng, used, "_h") : null;
  const kwName = shareKey ? freshName(rng, used, "_w") : null;
  const bxName = shareKey ? freshName(rng, used, "_y") : null;
  const btName = shareKey ? freshName(rng, used, "_g") : null;
  const tpName = shareKey ? freshName(rng, used, "_p") : null;
  const qrName = shareKey ? freshName(rng, used, "_j") : null;
  const cfA = 1 + 2 * rngInt(rng, 128);
  const cfB = rngInt(rng, 256);
  const cfE = 1 + 2 * rngInt(rng, 128);
  const cfM = [33, 65, 97, 129, 193][rngInt(rng, 5)];

  let startIndex = 0;
  if (options.skipUntilLocal) {
    const idx = out.body.findIndex((s) =>
      (s.type === "LocalStatement" && s.vars.some((v) => v.name === options.skipUntilLocal)) ||
      (s.type === "LocalFunctionStatement" && s.name === options.skipUntilLocal));
    if (idx >= 0) startIndex = idx + 1;
  }

  const table = new Map();
  const entries = [];

  function slotFor(value) {
    let slot = table.get(value);
    if (slot !== undefined) return slot;
    if (shareKey) {

      slot = entries.length + 1;
      entries.push({ encoded: "", key: 0, step: 0, value });
      table.set(value, slot);
      return slot;
    }
    const key = 1 + rngInt(rng, 255);
    const step = 1 + rngInt(rng, 254);
    const bytes = frameBytes(utf8Bytes(value), rng);
    let state = (key * cfE + step) & 0xff;
    const encoded = bytes.map((b, idx) => {
      const i = idx + 1;
      const ks = (state + cfA * i * i + step * i) & 0xff;
      const cipher = b ^ ks;
      state = (state * cfM + cipher + cfB) & 0xff;
      return cipher;
    });
    entries.push({ encoded: base85(encoded), key, step });
    slot = entries.length;
    table.set(value, slot);
    return slot;
  }

  function transform(node) {
    if (!node || typeof node !== "object") return node;
    if (Array.isArray(node)) return node.map(transform);
    if (node.type === "StringLiteral" && node.value.length > 0) {

      if (options.skipOpaque && node.value.length > 12 &&
          !/[A-Za-z]{4,}/.test(node.value)) {
        const symbols = (node.value.match(/[^A-Za-z0-9 _\-.\/:|\n\t]/g) || []).length;
        if (symbols > Math.max(4, node.value.length * 0.15)) return node;
      }
      return index(id(tabName), num(slotFor(node.value)));
    }

    if (node.type === "TypeofType") {
      node.expression = transform(node.expression);
      return node;
    }
    if (typeof node.type === "string" && node.type.endsWith("Type")) return node;
    for (const k of Object.keys(node)) {
      if (k === "loc") continue;
      node[k] = transform(node[k]);
    }
    return node;
  }

  for (let i = startIndex; i < out.body.length; i++) {
    out.body[i] = transform(out.body[i]);
  }
  if (shareKey && entries.length > 0) {

    if (entries.length > 1) {
      const order = entries.map((_, i) => i);
      for (let i = order.length - 1; i > 0; i--) {
        const j = rngInt(rng, i + 1);
        [order[i], order[j]] = [order[j], order[i]];
      }
      const remap = new Array(entries.length);
      const shuffled = order.map((oldIdx, newPos) => {
        remap[oldIdx] = newPos + 1;
        return entries[oldIdx];
      });
      entries.length = 0;
      entries.push(...shuffled);
      const rewrite = (node) => {
        if (!node || typeof node !== "object") return;
        if (Array.isArray(node)) { node.forEach(rewrite); return; }
        if (node.type === "IndexExpression" &&
            node.object && node.object.type === "Identifier" &&
            node.object.name === tabName &&
            node.index && node.index.type === "NumberLiteral") {
          const mapped = remap[Number(node.index.value) - 1];
          if (mapped !== undefined) {
            node.index.value = String(mapped);
            node.index.raw = String(mapped);
          }
          return;
        }
        for (const k of Object.keys(node)) {
          if (k !== "loc") rewrite(node[k]);
        }
      };
      rewrite(out.body);
    }
    entries.forEach((e, i) => {
      const slot = i + 1;
      const nonce = [0x44, 0x54, 0x4b, 0x53,
        slot & 0xff, (slot >> 8) & 0xff, (slot >> 16) & 0xff, (slot >> 24) & 0xff,
        0, 0, 0, 0];
      e.encoded = base85(chacha20Crypt(frameBytes(utf8Bytes(e.value), rng), shareKey, nonce));
      delete e.value;
    });
  }
  if (entries.length === 0) {

    if (shareKey) {
      out.body.splice(0, 0,
        localStmt(ksName, id(shareGlobal)),
        assignStmt(id(shareGlobal), { type: "NilLiteral", loc: LOC }));
    }
    return out;
  }

  const compound = (name, _operator, value) =>
    assignStmt(id(name), bin("+", id(name), value));

  const lenOf = (name) => ({ type: "UnaryExpression", operator: "#", argument: id(name), loc: LOC });
  const trimReturn = () => [
    localStmt("all", call(id(concatName), [id("o")])),
    {
      type: "ReturnStatement",
      values: [call(id(subName), [id("all"), num(1),
        bin("-", bin("-", lenOf("all"), num(1)),
          call(id(byteName), [id("all"), lenOf("all")]))])],
      loc: LOC,
    },
  ];
  const decoder = {
    type: "FunctionExpression",
    params: ["s", "pk"].map((name) => ({ type: "Param", name, loc: LOC })),
    body: [
      localStmt("o", { type: "TableConstructor", fields: [], loc: LOC }),
      localStmt("acc", num(0)),
      localStmt("n", num(0)),
      localStmt("pos", num(0)),
      localStmt("k", call(id(floorName), [bin("/", id("pk"), num(256))])),
      localStmt("st", bin("%", id("pk"), num(256))),
      localStmt("state", bin("%", bin("+", bin("*", id("k"), num(cfE)), id("st")), num(256))),
      {
        type: "ForNumericStatement",
        var: id("i"),
        start: num(1),
        end: { type: "UnaryExpression", operator: "#", argument: id("s"), loc: LOC },
        body: [
          assignStmt(id("acc"), bin("+", bin("*", id("acc"), num(85)),
            bin("-", call(id(byteName), [id("s"), id("i")]), num(33)))),
          compound("n", "+=", num(1)),
          {
            type: "IfStatement",
            condition: bin("==", id("n"), num(5)),
            thenBody: [
              {
                type: "ForNumericStatement",
                var: id("j"), start: num(3), end: num(0), step: num(-1),
                body: [
                  compound("pos", "+=", num(1)),
                  localStmt("cb",
                    bin("%", call(id(floorName), [bin("/", id("acc"), bin("^", num(256), id("j")))]), num(256))),
                  assignStmt(index(id("o"), id("pos")),
                    call(id(charName), [
                      call(id(bxorName), [
                        id("cb"),
                        bin("%", bin("+", bin("+", id("state"),
                          bin("*", bin("*", num(cfA), id("pos")), id("pos"))),
                          bin("*", id("st"), id("pos"))), num(256)),
                      ]),
                    ])),
                  assignStmt(id("state"),
                    bin("%", bin("+", bin("+", bin("*", id("state"), num(cfM)), id("cb")), num(cfB)), num(256))),
                ],
                loc: LOC,
              },
              assignStmt(id("acc"), num(0)),
              assignStmt(id("n"), num(0)),
            ],
            elseifClauses: [],
            loc: LOC,
          },
        ],
        loc: LOC,
      },
      ...trimReturn(),
    ],
    loc: LOC,
  };

  const splitNum = (n) => {
    const a = 1 + rngInt(rng, 400);
    return rngInt(rng, 2) === 0
      ? bin("-", num(n + a), num(a))
      : bin("+", num(a), num(n - a));
  };

  function encodeNameCall(name) {
    const key = 1 + rngInt(rng, 255);
    const step = 1 + rngInt(rng, 254);
    const bytes = frameBytes(utf8Bytes(name), rng);
    let state = (key * cfE + step) & 0xff;
    const encoded = bytes.map((b, idx) => {
      const i = idx + 1;
      const ks = (state + cfA * i * i + step * i) & 0xff;
      const cipher = b ^ ks;
      state = (state * cfM + cipher + cfB) & 0xff;
      return cipher;
    });
    return call(id(decName), [str(base85(encoded)), splitNum(key * 256 + step)]);
  }

  function shareInject() {
    const paren = (expression) => ({ type: "ParenExpression", expression, loc: LOC });
    const nilLit = () => ({ type: "NilLiteral", loc: LOC });
    const envExpr = () => bin("or",
      paren(bin("and", id("getfenv"), call(id("getfenv"), [num(0)]))),
      id("_G"));
    const envLookup = (name) => bin("or",
      index(envExpr(), encodeNameCall(name)),
      index(id("_G"), encodeNameCall(name)));
    const M = 4294967296;
    const modM = (e) => bin("%", e, num(M));
    const rotl = (name, mul, div) => bin("+",
      modM(bin("*", id(name), num(mul))),
      call(id(floorName), [bin("/", id(name), num(div))]));
    const qrStep = (a, b, c, d) => [
      assignStmt(id(a), modM(bin("+", id(a), id(b)))),
      assignStmt(id(d), modM(call(id(bxName), [id(d), id(a)]))),
      assignStmt(id(d), rotl(d, 65536, 65536)),
      assignStmt(id(c), modM(bin("+", id(c), id(d)))),
      assignStmt(id(b), modM(call(id(bxName), [id(b), id(c)]))),
      assignStmt(id(b), rotl(b, 4096, 1048576)),
      assignStmt(id(a), modM(bin("+", id(a), id(b)))),
      assignStmt(id(d), modM(call(id(bxName), [id(d), id(a)]))),
      assignStmt(id(d), rotl(d, 256, 16777216)),
      assignStmt(id(c), modM(bin("+", id(c), id(d)))),
      assignStmt(id(b), modM(call(id(bxName), [id(b), id(c)]))),
      assignStmt(id(b), rotl(b, 128, 33554432)),
    ];
    const xNames = Array.from({ length: 16 }, (_, i) => "x" + i);
    const stateValues = () => [
      num(1634760805), num(857760878), num(2036477234), num(1797285236),
      ...Array.from({ length: 8 }, (_, i) => index(id(kwName), num(i + 1))),
      id("cc"), num(1397445700), id("slot"), num(0),
    ];
    const qrCall = (a, b, c, d) => ({
      type: "AssignmentStatement",
      vars: [id(a), id(b), id(c), id(d)],
      values: [call(id(qrName), [id(a), id(b), id(c), id(d)])],
      loc: LOC,
    });
    const shareDecoder = {
      type: "FunctionExpression",
      params: ["s", "slot"].map((name) => ({ type: "Param", name, loc: LOC })),
      body: [
        localStmt("o", { type: "TableConstructor", fields: [], loc: LOC }),
        localStmt("cb", { type: "TableConstructor", fields: [], loc: LOC }),
        localStmt("acc", num(0)),
        localStmt("n", num(0)),
        localStmt("pos", num(0)),
        {
          type: "ForNumericStatement",
          var: id("i"), start: num(1),
          end: { type: "UnaryExpression", operator: "#", argument: id("s"), loc: LOC },
          body: [
            assignStmt(id("acc"), bin("+", bin("*", id("acc"), num(85)),
              bin("-", call(id(byteName), [id("s"), id("i")]), num(33)))),
            compound("n", "+=", num(1)),
            {
              type: "IfStatement",
              condition: bin("==", id("n"), num(5)),
              thenBody: [
                {
                  type: "ForNumericStatement",
                  var: id("j"), start: num(3), end: num(0), step: num(-1),
                  body: [
                    compound("pos", "+=", num(1)),
                    assignStmt(index(id("cb"), id("pos")),
                      bin("%", call(id(floorName),
                        [bin("/", id("acc"), bin("^", num(256), id("j")))]), num(256))),
                  ],
                  loc: LOC,
                },
                assignStmt(id("acc"), num(0)),
                assignStmt(id("n"), num(0)),
              ],
              elseifClauses: [], loc: LOC,
            },
          ],
          loc: LOC,
        },
        localStmt("ctr", num(0)),
        {
          type: "ForNumericStatement",
          var: id("base"), start: num(1), end: lenOf("cb"), step: num(64),
          body: [
            localStmt("cc", id("ctr")),
            assignStmt(id("ctr"), bin("+", id("ctr"), num(1))),
            {
              type: "LocalStatement",
              vars: xNames.map((name) => ({ name })),
              values: stateValues(),
              loc: LOC,
            },
            {
              type: "ForNumericStatement",
              var: id("r"), start: num(1), end: num(10),
              body: [
                qrCall("x0", "x4", "x8", "x12"),
                qrCall("x1", "x5", "x9", "x13"),
                qrCall("x2", "x6", "x10", "x14"),
                qrCall("x3", "x7", "x11", "x15"),
                qrCall("x0", "x5", "x10", "x15"),
                qrCall("x1", "x6", "x11", "x12"),
                qrCall("x2", "x7", "x8", "x13"),
                qrCall("x3", "x4", "x9", "x14"),
              ],
              loc: LOC,
            },
            localStmt("xt", {
              type: "TableConstructor", loc: LOC,
              fields: xNames.map((name) => ({ kind: "value", value: id(name), loc: LOC })),
            }),
            localStmt("st", {
              type: "TableConstructor", loc: LOC,
              fields: stateValues().map((value) => ({ kind: "value", value, loc: LOC })),
            }),
            {
              type: "ForNumericStatement",
              var: id("wi"), start: num(1), end: num(16),
              body: [
                localStmt("w", modM(bin("+",
                  index(id("xt"), id("wi")), index(id("st"), id("wi"))))),
                {
                  type: "ForNumericStatement",
                  var: id("k"), start: num(0), end: num(3),
                  body: [
                    localStmt("idx", bin("+", bin("+", id("base"),
                      bin("*", bin("-", id("wi"), num(1)), num(4))), id("k"))),
                    {
                      type: "IfStatement",
                      condition: bin("<=", id("idx"), lenOf("cb")),
                      thenBody: [
                        assignStmt(index(id("o"), id("idx")),
                          call(id(charName), [
                            bin("%", call(id(bxName), [
                              index(id("cb"), id("idx")),
                              bin("%", call(id(floorName),
                                [bin("/", id("w"), bin("^", num(256), id("k")))]), num(256)),
                            ]), num(256)),
                          ])),
                      ],
                      elseifClauses: [], loc: LOC,
                    },
                  ],
                  loc: LOC,
                },
              ],
              loc: LOC,
            },
          ],
          loc: LOC,
        },
        ...trimReturn(),
      ],
      loc: LOC,
    };
    const nibbleClause = (lo, hi, sub) => ({
      condition: bin("and",
        bin(">=", id("c"), num(lo)), bin("<=", id("c"), num(hi))),
      body: [assignStmt(id("v"), bin("-", id("c"), num(sub)))],
      loc: LOC,
    });
    return [
      localStmt(btName, envLookup("bit32")),
      localStmt(tpName, envLookup("type")),
      localStmt(bxName, bin("or",
        paren(bin("and", id(btName), index(id(btName), encodeNameCall("bxor")))),
        id(bxorName))),
      localStmt(kwName, nilLit()),
      {
        type: "IfStatement",
        condition: bin("and",
          bin("==", call(id(tpName), [id(ksName)]), escStr("string")),
          bin("==", { type: "UnaryExpression", operator: "#", argument: id(ksName), loc: LOC }, num(64))),
        thenBody: [
          assignStmt(id(kwName), {
            type: "TableConstructor", loc: LOC,
            fields: Array.from({ length: 8 }, () => ({ kind: "value", value: num(0), loc: LOC })),
          }),
          {
            type: "ForNumericStatement",
            var: id("i"), start: num(1), end: num(64),
            body: [
              localStmt("c", call(id(byteName), [id(ksName), id("i")])),
              localStmt("v", num(-1)),
              {
                type: "IfStatement",
                condition: nibbleClause(48, 57, 48).condition,
                thenBody: nibbleClause(48, 57, 48).body,
                elseifClauses: [nibbleClause(97, 102, 87), nibbleClause(65, 70, 55)],
                loc: LOC,
              },
              {
                type: "IfStatement",
                condition: bin("<", id("v"), num(0)),
                thenBody: [
                  assignStmt(id(kwName), nilLit()),
                  { type: "BreakStatement", loc: LOC },
                ],
                elseifClauses: [], loc: LOC,
              },
              localStmt("bi", call(id(floorName), [bin("/", bin("-", id("i"), num(1)), num(2))])),
              localStmt("wi", bin("+",
                call(id(floorName), [bin("/", id("bi"), num(4))]), num(1))),
              assignStmt(index(id(kwName), id("wi")),
                bin("+", index(id(kwName), id("wi")),
                  bin("*", bin("*", id("v"),
                    bin("^", num(16), bin("-", num(1), bin("%", bin("-", id("i"), num(1)), num(2))))),
                    bin("^", num(256), bin("%", id("bi"), num(4)))))),
            ],
            loc: LOC,
          },
        ],
        elseifClauses: [], loc: LOC,
      },
      assignStmt(id(ksName), nilLit()),
      {
        type: "IfStatement",
        condition: bin("==", id(kwName), nilLit()),
        thenBody: [{
          type: "FunctionCallStatement",
          call: call(paren(nilLit()), []),
          loc: LOC,
        }],
        elseifClauses: [], loc: LOC,
      },
      localStmt(qrName, {
        type: "FunctionExpression",
        params: ["a", "b", "c", "d"].map((name) => ({ type: "Param", name, loc: LOC })),
        body: [
          ...qrStep("a", "b", "c", "d"),
          { type: "ReturnStatement", values: [id("a"), id("b"), id("c"), id("d")], loc: LOC },
        ],
        loc: LOC,
      }),
      localStmt(shareDecName, shareDecoder),
    ];
  }
  function lazyInject() {

    const paren = (expression) => ({ type: "ParenExpression", expression, loc: LOC });
    return [
      localStmt(encName, { type: "TableConstructor", fields: [], loc: LOC }),
      localStmt(metaArrName, { type: "TableConstructor", fields: [], loc: LOC }),
      localStmt(leftName, num(entries.length)),
      localStmt(envName, bin("or",
        paren(bin("and", id("getfenv"), call(id("getfenv"), [num(0)]))),
        id("_G"))),
      localStmt(rawName, bin("or",
        index(id(envName), encodeNameCall("rawset")),
        index(id("_G"), encodeNameCall("rawset")))),
      localStmt(metaName, bin("or",
        index(id(envName), encodeNameCall("setmetatable")),
        index(id("_G"), encodeNameCall("setmetatable")))),
      assignStmt(id(tabName), call(id(metaName), [
        { type: "TableConstructor", fields: [], loc: LOC },
        { type: "TableConstructor", loc: LOC, fields: [{
          kind: "index", index: encodeNameCall("__index"), loc: LOC,
          value: {
            type: "FunctionExpression",
            params: ["t", "k"].map((name) => ({ type: "Param", name, loc: LOC })),
            body: [
              localStmt("e", index(id(encName), id("k"))),
              { type: "IfStatement", condition: bin("==", id("e"), { type: "NilLiteral", loc: LOC }),
                thenBody: [{ type: "ReturnStatement", values: [{ type: "NilLiteral", loc: LOC }], loc: LOC }],
                elseifClauses: [], loc: LOC },
              assignStmt(index(id(encName), id("k")), { type: "NilLiteral", loc: LOC }),
              localStmt("m", index(id(metaArrName), id("k"))),
              assignStmt(index(id(metaArrName), id("k")), { type: "NilLiteral", loc: LOC }),
              localStmt("v", shareKey
                ? call(id(shareDecName), [id("e"), id("k")])
                : call(id(decName), [id("e"), id("m")])),
              { type: "FunctionCallStatement",
                call: call(id(rawName), [id("t"), id("k"), id("v")]), loc: LOC },
              assignStmt(id(leftName), bin("-", id(leftName), num(1))),
              { type: "IfStatement", condition: bin("==", id(leftName), num(0)),
                thenBody: [{ type: "FunctionCallStatement",
                  call: call(id(metaName), [id("t"), { type: "NilLiteral", loc: LOC }]), loc: LOC }],
                elseifClauses: [], loc: LOC },
              { type: "ReturnStatement", values: [id("v")], loc: LOC },
            ],
            loc: LOC,
          },
        }] },
      ])),
      ...entries.flatMap((e, i) => [
        assignStmt(index(id(encName), num(i + 1)), str(e.encoded)),
        assignStmt(index(id(metaArrName), num(i + 1)),

          splitNum(shareKey ? rngInt(rng, 65536) : e.key * 256 + e.step)),
      ]),
    ];
  }

  function nativeUpgrade() {
    const paren = (expression) => ({ type: "ParenExpression", expression, loc: LOC });
    const envExpr = () => bin("or",
      paren(bin("and", id("getfenv"), call(id("getfenv"), [num(0)]))),
      id("_G"));
    const lookup = (lib, field, target) => [
      localStmt("lib", bin("or",
        index(envExpr(), encodeNameCall(lib)),
        index(id("_G"), encodeNameCall(lib)))),
      localStmt("fn", bin("and", id("lib"),
        index(id("lib"), encodeNameCall(field)))),
      { type: "IfStatement", condition: id("fn"),
        thenBody: [assignStmt(id(target), id("fn"))],
        elseifClauses: [], loc: LOC },
    ];
    return [{
      type: "IfStatement", condition: id("pcall"),
      thenBody: [{
        type: "FunctionCallStatement",
        call: call(id("pcall"), [{
          type: "FunctionExpression", params: [], loc: LOC,
          body: [
            ...lookup("bit32", "bxor", bxorName),
            ...lookup("table", "concat", concatName),
            ...lookup("math", "floor", floorName),
          ],
        }]),
        loc: LOC,
      }],
      elseifClauses: [], loc: LOC,
    }];
  }
  const injected = [
    localStmt(tabName),
    {
      type: "DoStatement",
      body: [
        localStmt(byteName, index(parenStr(""), escStr("byte"))),
        localStmt(charName, index(parenStr(""), escStr("char"))),
        localStmt(bxorName, {
          type: "FunctionExpression",
          params: ["a", "b"].map((name) => ({ type: "Param", name, loc: LOC })),
          body: [
            localStmt("r", num(0)),
            localStmt("m", num(1)),
            {
              type: "WhileStatement",
              condition: bin("or", bin(">", id("a"), num(0)), bin(">", id("b"), num(0))),
              body: [
                localStmt("x", bin("%", id("a"), num(2))),
                localStmt("y", bin("%", id("b"), num(2))),
                {
                  type: "IfStatement",
                  condition: bin("~=", id("x"), id("y")),
                  thenBody: [assignStmt(id("r"), bin("+", id("r"), id("m")))],
                  elseifClauses: [], loc: LOC,
                },
                assignStmt(id("a"), bin("/", bin("-", id("a"), id("x")), num(2))),
                assignStmt(id("b"), bin("/", bin("-", id("b"), id("y")), num(2))),
                assignStmt(id("m"), bin("*", id("m"), num(2))),
              ],
              loc: LOC,
            },
            { type: "ReturnStatement", values: [id("r")], loc: LOC },
          ],
          loc: LOC,
        }),
        localStmt(concatName, {
          type: "FunctionExpression",
          params: [{ type: "Param", name: "t", loc: LOC }],
          body: [
            localStmt("s", str("")),
            {
              type: "ForNumericStatement",
              var: { name: "i" }, start: num(1),
              end: { type: "UnaryExpression", operator: "#", argument: id("t"), loc: LOC },
              body: [assignStmt(id("s"), bin("..", id("s"), index(id("t"), id("i"))))],
              loc: LOC,
            },
            { type: "ReturnStatement", values: [id("s")], loc: LOC },
          ],
          loc: LOC,
        }),
        localStmt(floorName, {
          type: "FunctionExpression",
          params: [{ type: "Param", name: "v", loc: LOC }],
          body: [
            { type: "ReturnStatement", values: [bin("-", id("v"), bin("%", id("v"), num(1)))], loc: LOC },
          ],
          loc: LOC,
        }),
        localStmt(subName, index(parenStr(""), escStr("sub"))),
        localStmt(decName, decoder),
        ...nativeUpgrade(),
        ...(shareKey ? shareInject() : []),
        ...(lazy ? lazyInject() : [
          assignStmt(id(tabName), { type: "TableConstructor", fields: [], loc: LOC }),
          ...entries.map((e, i) =>
            assignStmt(index(id(tabName), num(i + 1)),
              shareKey
                ? call(id(shareDecName), [str(e.encoded), num(i + 1)])
                : call(id(decName), [str(e.encoded), splitNum(e.key * 256 + e.step)]))),
        ]),
      ],
      loc: LOC,
    },
  ];
  out.body.splice(startIndex, 0, ...injected);
  if (shareKey) {

    out.body.splice(0, 0,
      localStmt(ksName, id(shareGlobal)),
      assignStmt(id(shareGlobal), { type: "NilLiteral", loc: LOC }));
  }
  return out;
}
