import { get } from "./config.js";

const requested = String(get("ENGINE", "own")).trim().toLowerCase();
if (requested === "legacy") {
  throw new Error("ENGINE=legacy: the legacy engine has been removed (2026-12-11); unset ENGINE or set ENGINE=own");
}

export const ENGINE_KIND = "own";

const impl = await import("../engine-own/src/index.js");

export const lex = impl.lex;
export const parseWithErrors = impl.parseWithErrors;
export const obfuscate = impl.obfuscate;
export const encodeStrings = impl.encodeStrings;
export const scrambleControlFlow = impl.scrambleControlFlow;
export const perfHarden = impl.perfHarden;
export const scrubSurface = impl.scrubSurface;
export const printChunk = impl.printChunk;
export const printChunkOneLine = impl.printChunkOneLine;
export const regCompile = impl.regCompile;
export const generateRegVM = impl.generateRegVM;
export const buildGenericInterpreter = impl.buildGenericInterpreter;
export const validate = impl.validate;
export const stripLocations = impl.stripLocations;
