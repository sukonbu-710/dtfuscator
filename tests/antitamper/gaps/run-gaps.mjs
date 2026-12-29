import { spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..", "..");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-gaps-"));

function findBin(envName, candidates) {
	for (const c of [process.env[envName], ...candidates]) {
		if (c && fs.existsSync(c)) return c;
	}
	return null;
}
const LUAU = findBin("LUAU", ["/tmp/luau", path.join(os.homedir(), "workspace/env-logger-bot/bin/luau")]);
const LUNE = findBin("LUNE", [path.join(os.homedir(), "workspace/env-logger-bot/bin/lune")]);

const antitamper = fs.readFileSync(path.join(ROOT, "assets", "antitamper.lua"), "utf8");
const begin = antitamper.indexOf("-- [GAPCHECK:BEGIN]");
const end = antitamper.indexOf("-- [GAPCHECK:END]");
if (begin < 0 || end < 0 || end <= begin) {
	console.error("GAPCHECK markers not found in assets/antitamper.lua");
	process.exit(1);
}
const chunk = antitamper.slice(begin, end);
const prelude = fs.readFileSync(path.join(HERE, "prelude.lua"), "utf8");
const mockenv = fs.readFileSync(path.join(ROOT, "tests", "antitamper", "mockenv.lua"), "utf8");
const scaffold = fs.readFileSync(path.join(HERE, "lune_scaffold.luau"), "utf8");

function writeCase(name, parts) {
	const file = path.join(TMP, name);
	fs.writeFileSync(file, parts.join("\n"));
	return file;
}
function run(cmd, args) {
	const r = spawnSync(cmd, args, { encoding: "utf8", timeout: 30000 });
	return { status: r.status, stdout: r.stdout || "", stderr: r.stderr || "", error: r.error };
}

let failures = 0;
function verdict(label, ok, detail) {
	console.log(`${ok ? "PASS" : "FAIL"} ${label}${detail ? " -- " + detail : ""}`);
	if (!ok) failures++;
}
function info(label, detail) {
	console.log(`INFO ${label}${detail ? " -- " + detail : ""}`);
}

if (LUAU) {
	const f = writeCase("case_stock.lua", [prelude, mockenv, chunk]);
	const r = run(LUAU, [f]);
	verdict("stock Luau + SK mock passes", r.stdout.includes("GAPCHECK_PASS: c28"), r.stdout.trim().split("\n").pop());
} else {
	info("stock Luau case skipped", "no luau binary found");
	failures++;
}

if (LUNE) {
	const f = writeCase("case_lune.luau", [prelude, scaffold, chunk]);
	const r = run(LUNE, ["run", f]);
	const failLine = r.stdout.split("\n").find((l) => l.includes("GAPCHECK_FAIL")) || "";
	verdict("Lune + @lune/roblox wiring fails", failLine.includes("c28"), failLine.trim());
} else {
	info("Lune case skipped", "no lune binary found");
	failures++;
}

if (LUNE) {
	const f = writeCase("case_lune_mock.luau", [prelude, mockenv, chunk]);
	const r = run(LUNE, ["run", f]);
	const line = r.stdout.trim().split("\n").find((l) => l.includes("GAPCHECK")) || (r.stderr.trim().split("\n")[0] || "no output");
	info("Lune + SK mock (replay limit, informational)", line.trim());
}

const wasmoonDir = path.join(HERE, "wasmoon");
if (fs.existsSync(path.join(wasmoonDir, "node_modules", "wasmoon"))) {
	const f = writeCase("case_wasmoon.lua", [prelude, chunk]);
	const r = run("node", [path.join(wasmoonDir, "run-gap.js"), f]);
	const failLine = r.stdout.split("\n").find((l) => l.includes("GAPCHECK_FAIL")) || "";
	verdict("Wasmoon (empty env) fails", failLine.includes("c28"), failLine.trim() || r.stdout.trim().split("\n")[0]);
} else {
	info("Wasmoon case skipped", "wasmoon not installed under gaps/wasmoon (npm i there to enable)");
}

console.log(failures ? `\n${failures} gap assertion(s) failed` : "\nall gap assertions held");
process.exit(failures ? 1 : 0);
