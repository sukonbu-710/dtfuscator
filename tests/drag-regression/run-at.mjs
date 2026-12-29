import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || "luau";
const mockenv = readFileSync(join(root, "tests", "antitamper", "mockenv.lua"), "utf8");
const { computeRawOutput, getGuardPlain } = await import(join(root, "shared", "obfuscate.js"));

const userCode = `
local frame = { Position = { X = 100, Y = 80 } }
local dragging = false
local function onDrag(dx, dy)
    if dragging then
        frame.Position.X = frame.Position.X + dx
        frame.Position.Y = frame.Position.Y + dy
    end
    return frame.Position.X, frame.Position.Y, "dragged"
end
dragging = true
getgenv().__onDrag = onDrag
print("USER_RAN", onDrag(40, 60))
`;

function luaString(s) {
  return "[==[" + s + "]==]";
}

const scenarios = [];

{
  const guard = getGuardPlain();
  const payload = computeRawOutput({ code: userCode, preset: "maximum" }).raw;
  scenarios.push({
    name: "loader_guard_then_payload_maximum",
    lua: `
local sink = { stamp = "test" }
getgenv()._mzq4x8kv2n = sink
runChunk(${luaString(guard)})
local guardian1 = sink.guardian
print("AFTER_GUARD", sink.mask, sink.delta, type(guardian1))
runChunk(${luaString(payload)})
print("AFTER_PAYLOAD", sink.mask, sink.delta)
for _ = 1, 3 do guardian1.tick() end
for _ = 1, 3 do sink.guardian.tick() end
print("AFTER_TICKS", sink.delta, guardian1.poisoned)
print("DRAG_AFTER_TICKS", getgenv().__onDrag(0, 0))
`,
    expect: ["AFTER_GUARD\t0\t0\ttable", "USER_RAN\t140\t140\tdragged",
      "AFTER_PAYLOAD\t0\t0", "AFTER_TICKS\t0\tfalse", "DRAG_AFTER_TICKS\t140\t140\tdragged"],
  });
}

{
  const guard = getGuardPlain();
  const payload = computeRawOutput({ code: userCode, preset: "performance" }).raw;
  scenarios.push({
    name: "loader_guard_then_payload_performance",
    lua: `
local sink = { stamp = "test" }
getgenv()._mzq4x8kv2n = sink
runChunk(${luaString(guard)})
local guardian1 = sink.guardian
runChunk(${luaString(payload)})
print("AFTER_PAYLOAD", sink.mask, sink.delta)
for _ = 1, 3 do guardian1.tick() end
for _ = 1, 3 do sink.guardian.tick() end
print("AFTER_TICKS", sink.delta, guardian1.poisoned)
print("DRAG_AFTER_TICKS", getgenv().__onDrag(0, 0))
`,
    expect: ["USER_RAN\t140\t140\tdragged", "AFTER_PAYLOAD\t0\t0",
      "AFTER_TICKS\t0\tfalse", "DRAG_AFTER_TICKS\t140\t140\tdragged"],
  });
}

{
  const guard = getGuardPlain();
  const payload1 = computeRawOutput({ code: userCode, preset: "maximum" }).raw;
  const payload2 = computeRawOutput({ code: userCode, preset: "maximum" }).raw;
  scenarios.push({
    name: "leftover_sink_second_script_maximum",
    lua: `
local sink = { stamp = "test" }
getgenv()._mzq4x8kv2n = sink
runChunk(${luaString(guard)})
local guardian1 = sink.guardian
runChunk(${luaString(payload1)})
local guardian2 = sink.guardian
runChunk(${luaString(payload2)})
print("AFTER_SECOND", sink.mask, sink.delta)
for _ = 1, 3 do guardian1.tick() end
for _ = 1, 3 do guardian2.tick() end
for _ = 1, 3 do sink.guardian.tick() end
print("AFTER_TICKS", sink.delta)
print("DRAG_AFTER_TICKS", getgenv().__onDrag(0, 0))
`,
    expect: ["AFTER_SECOND\t0\t0", "AFTER_TICKS\t0", "DRAG_AFTER_TICKS\t140\t140\tdragged"],
  });
}

{
  const guard = getGuardPlain();
  scenarios.push({
    name: "guardian_concurrent_chunk_hashes",
    lua: `
local sink = { stamp = "test" }
getgenv()._mzq4x8kv2n = sink
runChunk(${luaString(guard)})
local g = sink.guardian
for _ = 1, 5 do
    g.tick(111111, {})
    g.tick(222222, {})
    g.tick(333333, {})
end
print("CONCURRENT", sink.delta, g.poisoned)
`,
    expect: ["CONCURRENT\t0\tfalse"],
  });
}

{
  const guard = getGuardPlain();
  scenarios.push({
    name: "guardian_tamper_still_poisons",
    lua: `
local sink = { stamp = "test" }
getgenv()._mzq4x8kv2n = sink
runChunk(${luaString(guard)})
local g = sink.guardian
sink.delta = 12345
g.tick()
g.tick()
print("TAMPER", g.poisoned, sink.delta > 12345)
`,
    expect: ["TAMPER\ttrue\ttrue"],
  });
}

for (const preset of ["performance", "maximum"]) {
  const code = `
local function handler() return check, passed, failures end
print("BEFORE", type(check), passed, type(failures))
passed = 777
failures = "user-failures"
print("HANDLER", handler())
`;
  const payload = computeRawOutput({ code, preset }).raw;
  scenarios.push({
    name: `at_name_collision_${preset}`,
    lua: `
check = "preset-global"
passed = 555
failures = "preset-failures"
runChunk(${luaString(payload)})
print("GLOBALS", check, passed, failures)
`,
    expect: ["BEFORE\tstring\t555\tstring", "HANDLER\tpreset-global\t777\tuser-failures",
      preset === "performance"
        ? "GLOBALS\tpreset-global\t777\tuser-failures"
        : "GLOBALS\tpreset-global\t555\tpreset-failures"],
  });
}

const driverPrelude = `
local function runChunk(code)
    local fn = loadstring(code)
    setfenv(fn, getfenv(1))
    return fn()
end
`;
const dir = mkdtempSync(join(tmpdir(), "sk-drag-at-"));
let failures = 0;
for (const sc of scenarios) {
  const file = join(dir, sc.name + ".lua");
  writeFileSync(file, mockenv + "\n" + driverPrelude + sc.lua);
  let out = "";
  try {
    out = execFileSync(LUAU, [file], { timeout: 120000, encoding: "utf8" });
  } catch (e) {
    out = (e.stdout || "") + "\n[stderr] " + (e.stderr || e.message);
  }
  const missing = sc.expect.filter((line) => !out.includes(line));
  if (missing.length === 0) {
    console.log(`PASS  ${sc.name}`);
  } else {
    failures++;
    console.log(`FAIL  ${sc.name}`);
    for (const line of missing) console.log(`        missing: ${JSON.stringify(line)}`);
    console.log("        output tail: " + out.trim().split("\n").slice(-6).join(" | "));
  }
}
console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
