import { execFileSync } from "node:child_process";
import { readFileSync, readdirSync, writeFileSync, mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";

import { obfuscateRequest } from "../../shared/obfuscate.js";
import { prologueFor } from "../../shared/targets.js";

const here = dirname(fileURLToPath(import.meta.url));
const INTERP_DIR = join(process.env.HOME, "workspace", "tools", "interpreters");

const TARGET_RUNTIME = {
  lua54: { interp: "lua54", presets: ["maximum", "performance"] },
  lua51: { interp: "lua51", presets: ["maximum", "performance"] },
  luajit: { interp: "luajit", presets: ["maximum", "performance"] },
  fxlua: { interp: "lua54", presets: ["maximum"] },
};

const scratch = join(tmpdir(), "sk-dialect-tests");
mkdirSync(scratch, { recursive: true });

function runScript(interp, code, tag) {
  const file = join(scratch, tag + ".lua");
  writeFileSync(file, code);
  try {
    const out = execFileSync(join(INTERP_DIR, interp), [file], {
      encoding: "utf8",
      timeout: 30000,
      stdio: ["ignore", "pipe", "pipe"],
    });
    return { code: 0, out };
  } catch (e) {
    return {
      code: typeof e.status === "number" ? e.status : -1,
      out: (e.stdout || "") + "",
      err: ((e.stderr || "") + "").split("\n").slice(0, 2).join(" | "),
    };
  }
}

function desugarCompoundForTest(src) {
  return src.replace(
    /^(\s*)([A-Za-z_][\w]*(?:\.[A-Za-z_][\w]*|\[[^\]]+\])?)\s*(\+|-|\*|\/|%|\^|\.\.)=\s*(.+)$/gm,
    (_, indent, lhs, op, rhs) => `${indent}${lhs} = ${lhs} ${op} (${rhs})`,
  );
}

let pass = 0;
let fail = 0;
const failures = [];

for (const [target, cfg] of Object.entries(TARGET_RUNTIME)) {
  const dir = join(here, "samples", target);
  const files = readdirSync(dir).filter((f) => f.endsWith(".lua")).sort();
  for (const file of files) {
    const name = `${target}/${file}`;
    const original = readFileSync(join(dir, file), "utf8");
    const usePrologueOriginal = original.startsWith("-- @prologue-original");

    let expectedSrc = original;
    if (target === "fxlua") expectedSrc = desugarCompoundForTest(original);
    if (usePrologueOriginal) expectedSrc = prologueFor(target) + expectedSrc;
    const expected = runScript(cfg.interp, expectedSrc, "expected");
    if (expected.code !== 0) {
      fail++;
      failures.push(`${name}: 元スクリプトが実行エラー (code=${expected.code}) ${expected.err || ""}`);
      continue;
    }

    for (const preset of cfg.presets) {
      let result;
      try {
        result = obfuscateRequest({ code: original, preset, target }, { skipWrap: true });
      } catch (e) {
        fail++;
        failures.push(`${name} [${preset}]: 難読化エラー ${e.code || e.message} ${JSON.stringify(e.details || "").slice(0, 200)}`);
        continue;
      }
      const got = runScript(cfg.interp, result.output, "got");
      if (got.code === expected.code && got.out === expected.out) {
        pass++;
        console.log(`PASS ${name} [${preset}]`);
      } else {
        fail++;
        failures.push(
          `${name} [${preset}]: 不一致 code ${expected.code}->${got.code}\n  expected: ${JSON.stringify(expected.out.slice(0, 300))}\n  got:      ${JSON.stringify((got.out || "").slice(0, 300))} ${got.err || ""}`,
        );
      }
    }
  }
}

console.log(`\n${pass} passed, ${fail} failed`);
for (const f of failures) console.log("FAIL " + f);
process.exit(fail > 0 ? 1 : 0);
