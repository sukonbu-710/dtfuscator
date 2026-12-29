import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { get } from "./config.js";
import { IS_LUARMOR_MODE, normalizeBrand } from "./mode.js";

const here = dirname(fileURLToPath(import.meta.url));

function dtWatermark() {
  return readFileSync(join(here, "watermark.txt"), "utf8").replace(/\r\n/g, "\n").replace(/\n+$/, "");
}

function luarmorWatermark() {
  const base = (get("BASE_URL", "") || "").replace(/\/+$/, "");
  return [
    "--[[",
    "        Luarmor V4 protected script. ",
    " this script is protected & encrypted with Luarmor and must be executed as-is.",
    `        ${base}/`,
    "",
    "]]",
  ].join("\n");
}

export const WATERMARK = IS_LUARMOR_MODE ? luarmorWatermark() : dtWatermark();

const watermarkCache = new Map();
export function watermarkFor(brand) {
  const b = normalizeBrand(brand);
  if (!watermarkCache.has(b)) {
    watermarkCache.set(b, b === "luarmor" ? luarmorWatermark() : dtWatermark());
  }
  return watermarkCache.get(b);
}

export function addWatermark(output, brand) {
  if (typeof output !== "string") throw new TypeError("output must be a string");
  const wm = brand === undefined ? WATERMARK : watermarkFor(brand);
  if (output.startsWith(wm)) return output;
  return `${wm}\n${output}`;
}

export function stripWatermark(output) {
  if (typeof output === "string") {
    for (const wm of [WATERMARK, watermarkFor("dt"), watermarkFor("luarmor")]) {
      if (output.startsWith(wm)) return output.slice(wm.length).replace(/^\n/, "");
    }
  }
  return output;
}
