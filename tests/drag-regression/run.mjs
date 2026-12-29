import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-drag-regression-"));

const { obfuscateRaw, buildSource } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));

const mock = readFileSync(join(here, "mock.lua"), "utf8");
const cases = readFileSync(join(here, "cases.lua"), "utf8");

const onlyArg = process.argv.find((a) => a.startsWith("--only="));
const only = onlyArg ? onlyArg.slice("--only=".length) : null;
const variantsArg = process.argv.find((a) => a.startsWith("--variants="));
const wanted = variantsArg ? variantsArg.slice("--variants=".length).split(",") : null;

function runLuau(name, source, timeoutMs = 120000) {
  const file = join(work, name + ".lua");
  writeFileSync(file, source);
  try {
    const out = execFileSync(LUAU, [file], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + "\n[stderr] " + String(e.stderr || "").split("\n").slice(0, 5).join("\n") };
  }
}

function sections(out) {
  const map = new Map();
  let current = "(prelude)";
  map.set(current, []);
  for (const line of out.split("\n")) {
    const m = line.match(/^CASE (.+)$/);
    if (m) {
      current = m[1];
      if (!map.has(current)) map.set(current, []);
    }
    map.get(current).push(line);
  }
  return map;
}

function buildVariants() {
  const perfOpts = resolveOptions({ preset: "performance" }).options;
  const maxOpts = resolveOptions({ preset: "maximum" }).options;
  const perfRaw = obfuscateRaw(cases, perfOpts);
  const maxRaw = obfuscateRaw(cases, maxOpts);
  const variants = {
    raw: mock + "\n" + cases,
    performance: mock + "\n" + perfRaw,
    maximum: mock + "\n" + maxRaw,
    "wrap-performance": mock + "\n" + perfRaw,
    "wrap-maximum": mock + "\n" + maxRaw,
    "performance-at": mock + "\n" + obfuscateRaw(buildSource(cases), { ...perfOpts, atBoundaryName: "_bnd7q2x9k" }),
    "maximum-at": mock + "\n" + obfuscateRaw(buildSource(cases), { ...maxOpts, atMix: true, atBoundaryName: "_bnd7q2x9k" }),
  };
  return variants;
}

const variants = buildVariants();
const defaultVariants = ["performance", "maximum", "wrap-performance", "wrap-maximum"];
const toRun = wanted || defaultVariants;

const rawRun = runLuau("raw", variants.raw);
if (rawRun.status !== "OK" || !rawRun.out.includes("ALL_CASES_DONE")) {
  console.log("FAIL  raw corpus did not complete");
  console.log(rawRun.out.split("\n").slice(-20).join("\n"));
  process.exit(1);
}
const rawSections = sections(rawRun.out);
console.log(`raw: OK (${[...rawSections.keys()].length - 1} cases)`);

let failures = 0;
for (const name of toRun) {
  if (!variants[name]) {
    console.log(`SKIP  unknown variant ${name}`);
    continue;
  }
  const run = runLuau(name.replace(/[^a-z0-9-]/gi, "_"), variants[name]);
  const secs = sections(run.out);
  let bad = 0;
  for (const [caseName, lines] of rawSections) {
    if (caseName === "(prelude)") continue;
    if (only && caseName !== only) continue;
    const expected = lines.join("\n");
    const actual = (secs.get(caseName) || ["<missing>"]).join("\n");
    if (expected !== actual) {
      bad++;
      failures++;
      console.log(`FAIL  ${name} :: ${caseName}`);
      const expLines = expected.split("\n");
      const actLines = actual.split("\n");
      for (let i = 0; i < Math.max(expLines.length, actLines.length); i++) {
        if (expLines[i] !== actLines[i]) {
          console.log(`        expected: ${JSON.stringify(expLines[i])}`);
          console.log(`        actual:   ${JSON.stringify(actLines[i])}`);
          break;
        }
      }
    }
  }
  if (run.status !== "OK") {
    console.log(`FAIL  ${name} exited with error`);
    console.log(run.out.split("\n").slice(-10).join("\n"));
    failures++;
  } else if (bad === 0) {
    console.log(`PASS  ${name} (all cases identical to raw)`);
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
