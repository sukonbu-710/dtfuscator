import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const stub = join(here, "stub-child.mjs");

const { superviseBot } = await import(join(here, "..", "..", "shared", "bot-supervisor.js"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitFor(fn, timeoutMs = 8_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (fn()) return true;
    await sleep(10);
  }
  return fn();
}

function makeSup(overrides, stubEnv) {
  const logs = [];
  const sup = superviseBot({
    command: process.execPath,
    args: [stub],
    cwd: here,
    env: { ...process.env, ...stubEnv },
    log: (msg) => logs.push({ t: Date.now(), msg }),
    ...overrides,
  });

  const spawnTimes = () => logs.filter((l) => l.msg.includes("（起動")).map((l) => l.t);
  return { sup, logs, spawnTimes };
}

console.log("== Phase 1: crash loop, backoff 60ms -> x2 -> cap 240ms ==");
{
  const { sup, logs, spawnTimes } = makeSup(
    { baseDelayMs: 60, maxDelayMs: 240, stableMs: 400, killGraceMs: 300 },
    { STUB_LIFE_MS: "25", STUB_EXIT_CODE: "1" }
  );
  const ok = await waitFor(() => sup.attempts >= 5);
  check("P1: child is restarted repeatedly", ok, `attempts=${sup.attempts}`);
  const times = spawnTimes();
  const gaps = times.slice(1).map((t, i) => t - times[i]);

  check("P1: backoff grows (gap2 > gap1)", gaps.length >= 2 && gaps[1] > gaps[0] + 25, `gaps=${gaps.join(",")}`);
  check("P1: backoff grows (gap3 > gap2)", gaps.length >= 3 && gaps[2] > gaps[1] + 50, `gaps=${gaps.join(",")}`);
  check(
    "P1: backoff is capped (gap4 ~= gap3)",
    gaps.length >= 4 && gaps[3] <= gaps[2] + 90 && gaps[3] >= 190,
    `gaps=${gaps.join(",")}`
  );
  check(
    "P1: exits logged with code and attempt counts",
    logs.some((l) => l.msg.includes("code=1")) && logs.some((l) => l.msg.includes("起動 3 回目")),
    ""
  );
  check(
    "P1: restarts logged with schedule",
    logs.filter((l) => l.msg.includes("再起動します")).length >= 3,
    ""
  );
  await sup.stop();
}

console.log("== Phase 2: stable run (>=stableMs) resets backoff ==");
{
  const { sup, spawnTimes } = makeSup(
    { baseDelayMs: 100, maxDelayMs: 800, stableMs: 300, killGraceMs: 300 },
    { STUB_LIFE_MS: "500", STUB_EXIT_CODE: "1" }
  );
  const ok = await waitFor(() => sup.attempts >= 3, 6_000);
  check("P2: stable child also restarts", ok, `attempts=${sup.attempts}`);
  const times = spawnTimes();
  const gaps = times.slice(1).map((t, i) => t - times[i]);

  check(
    "P2: delay returns to base after stable run (gap2 ~= gap1)",
    gaps.length >= 2 && gaps[1] <= gaps[0] + 50,
    `gaps=${gaps.join(",")}`
  );
  await sup.stop();
}

console.log("== Phase 3: stop() terminates a running child, no restart ==");
{
  const { sup } = makeSup(
    { baseDelayMs: 60, maxDelayMs: 240, stableMs: 400, killGraceMs: 1_000 },
    { STUB_LIFE_MS: "60000", STUB_EXIT_CODE: "1" }
  );
  await waitFor(() => sup.attempts >= 1);
  await sleep(120);
  check("P3: child is running before stop", sup.childPid !== null, `pid=${sup.childPid}`);
  await sup.stop();
  check("P3: child is down after stop", sup.childPid === null);
  await sleep(500);
  check("P3: no restart after stop", sup.attempts === 1, `attempts=${sup.attempts}`);
}

console.log("== Phase 4: stop() cancels a pending restart ==");
{
  const { sup, logs } = makeSup(
    { baseDelayMs: 900, maxDelayMs: 900, stableMs: 400, killGraceMs: 300 },
    { STUB_LIFE_MS: "25", STUB_EXIT_CODE: "1" }
  );
  const exited = await waitFor(() => logs.some((l) => l.msg.includes("再起動します")));
  check("P4: restart was scheduled", exited);
  await sup.stop();
  await sleep(1_100);
  check("P4: pending restart never fired", sup.attempts === 1, `attempts=${sup.attempts}`);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
