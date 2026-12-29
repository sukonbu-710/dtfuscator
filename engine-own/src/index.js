export { lex, Lexer } from "./lexer.js";
export { parse, parseWithErrors, Parser } from "./parser.js";
export { validate } from "./validate.js";
export { obfuscate } from "./rename.js";
export { encodeStrings } from "./string-encode.js";
export { scrambleControlFlow } from "./scramble.js";
export { perfHarden } from "./perf-harden.js";
export { scrubSurface } from "./surface.js";
export { printChunk, printChunkOneLine, printExpression } from "./printer.js";
export {
  KEYWORDS,
  SOFT_KEYWORDS,
  TYPE_KEYWORDS,
  MULTI_CHAR_OPERATORS,
  SINGLE_CHAR_OPERATORS,
} from "./tokens.js";
export { regCompile, RegOp, REG_OPCODE_COUNT, RK_OFFSET } from "./reg-compile.js";
export { generateRegVM, buildGenericInterpreter } from "./reg-vm-gen.js";
export { stripLocations } from "./ast-util.js";
