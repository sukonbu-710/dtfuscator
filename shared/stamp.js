import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { SERVICE_MODE } from "./mode.js";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");

let cachedPayloadStamp = null;

export function payloadStamp() {
  if (cachedPayloadStamp) return cachedPayloadStamp;
  const hash = createHash("sha256");
  hash.update("sk-stamp-v7/2026-11-25");

  hash.update(`service-mode:${SERVICE_MODE}`);
  try {
    hash.update(readFileSync(join(root, "assets", "antitamper.lua")));
  } catch {

  }
  for (const rel of ["shared/obfuscate.js", "shared/engine.js", "shared/wrap.js", "shared/loader.js", "shared/reversal.js", "shared/hash.js", "shared/chacha.js", "shared/guard.js", "shared/aead.js", "shared/geoattest.js", "shared/stage2.js", "shared/mode.js", "shared/watermark.txt", "shared/loader-page.html", "shared/loader-page-dt.html"]) {
    try {
      hash.update(readFileSync(join(root, rel)));
    } catch {

    }
  }

  try {
    const engineFiles = [];
    const walk = (dir) => {
      for (const ent of readdirSync(dir, { withFileTypes: true })) {
        const p = join(dir, ent.name);
        if (ent.isDirectory()) walk(p);
        else if (ent.name.endsWith(".js")) engineFiles.push(p);
      }
    };
    walk(join(root, "engine-own", "src"));
    engineFiles.sort();
    for (const p of engineFiles) {
      try { hash.update(readFileSync(p)); } catch {   }
    }
  } catch {

  }
  cachedPayloadStamp = hash.digest("hex");
  return cachedPayloadStamp;
}
