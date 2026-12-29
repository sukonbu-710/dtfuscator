import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { genSource } from "../large-input/gen.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const work = mkdtempSync(join(tmpdir(), "sk-perf-test-"));
const dataDir = join(work, "data");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

{
  const samples = [
    join(root, "tests", "exec-compare", "samples", "s1_strings.lua"),
    join(root, "tests", "exec-compare", "samples", "s5_composite.lua"),
  ];
  const genFile = join(work, "gen60k.lua");
  writeFileSync(genFile, genSource(60_000, 1234));
  samples.push(genFile);
  for (const sample of samples) {
    try {
      const out = execFileSync(process.execPath, [join(here, "equality-child.mjs"), sample], {
        encoding: "utf8",
        timeout: 300_000,
        env: { ...process.env, SK_JOB_TEST_SEED: "perf-equality-seed", SK_DATA_DIR: dataDir },
      });
      const v = JSON.parse(out.trim().split("\n").pop());
      check(`equality ${sample.split("/").pop()}`, v.equal === true, `child=${v.childHash} local=${v.localHash} len=${v.childLen}`);
    } catch (e) {
      check(`equality ${sample.split("/").pop()}`, false, String(e.stdout || e.message).slice(0, 200));
    }
  }
}

const jobs = await import(join(root, "shared", "jobs.js"));

{
  const order = [];
  let maxActive = 0;
  const poller = setInterval(() => {
    const s = jobs.jobStats();
    if (s.active > maxActive) maxActive = s.active;
  }, 10);
  const mk = (label, code) =>
    jobs.obfuscate({ code }, { skipWrap: true }).then(() => order.push(label));
  const pA = mk("A", genSource(300_000, 7));
  const pB = mk("B", 'print("b")');
  const pC = mk("C", 'print("c")');
  await Promise.all([pA, pB, pC]);
  clearInterval(poller);
  check("queue: at most one active job", maxActive === 1, `maxActive=${maxActive}`);
  check("queue: FIFO completion order", order.join(",") === "A,B,C", order.join(","));
}

{
  let err = null;
  try {
    await jobs.obfuscate({ code: "local s = [[unterminated" }, { skipWrap: true });
  } catch (e) {
    err = e;
  }
  check("error parity: LEX_ERROR propagates", Boolean(err) && err.code === "LEX_ERROR", err ? `${err.code}: ${err.message}` : "no error");
  check("error parity: details preserved", Boolean(err) && Array.isArray(err.details) && err.details.length > 0);
}

{
  const code = 'print("cache-me")';
  const t0 = Date.now();
  const r1 = await jobs.obfuscate({ code }, { skipWrap: true });
  const firstMs = Date.now() - t0;
  const t1 = Date.now();
  const r2 = await jobs.obfuscate({ code }, { skipWrap: true });
  const secondMs = Date.now() - t1;
  check("cache: payload result identical", r1.output === r2.output);
  check("cache: payload second call is a hit", secondMs < 50 && secondMs < firstMs, `first=${firstMs}ms second=${secondMs}ms`);
  check("cache: result cache populated", jobs.jobStats().resultCacheEntries >= 1);

  const o1 = await jobs.obfuscate({ code }, { baseUrl: "http://127.0.0.1", ownerId: "u1" });
  const o2 = await jobs.obfuscate({ code }, { baseUrl: "http://127.0.0.1", ownerId: "u2" });

  check(
    "cache: one-off direct-VM outputs are per-request",
    Boolean(!o1.fileKey && !o2.fileKey && o1.wrapped === false && o2.wrapped === false &&
      !o1.output.includes("loadstring") && o1.output !== o2.output),
    `wrapped=${o1.wrapped}/${o2.wrapped}`
  );
  check("cache: result cache populated by payload path", jobs.jobStats().resultCacheEntries >= 1);

  const jobsSrc = readFileSync(join(root, "shared", "jobs.js"), "utf8");
  check(
    "cache: stamp invalidation wiring present",
    jobsSrc.includes("payloadStamp") && jobsSrc.includes("resultCache.clear()") && jobsSrc.includes("rawCache.clear()")
  );
}

{
  const bigFile = join(work, "gen1mb.lua");
  writeFileSync(bigFile, genSource(1_000_000, 99));
  try {
    const out = execFileSync(process.execPath, [join(here, "failure-child.mjs"), bigFile], {
      encoding: "utf8",
      timeout: 300_000,
      env: { ...process.env, SK_JOB_MAX_OLD_SPACE_MB: "128", SK_DATA_DIR: dataDir },
    });
    const v = JSON.parse(out.trim().split("\n").pop());
    check("child failure: clean JOB_FAILED error, no hang", Boolean(v.failure) && v.failure.code === "JOB_FAILED", JSON.stringify(v.failure).slice(0, 140));
    check("child failure: worker recovers for next job", v.recovered === true);
  } catch (e) {
    check("child failure: clean JOB_FAILED error, no hang", false, String(e.stdout || e.message).slice(0, 200));
    check("child failure: worker recovers for next job", false, "helper failed");
  }
}

{
  const port = 3461;
  const env = {
    ...process.env,
    PORT: String(port),
    HOST: "127.0.0.1",
    SK_DATA_DIR: join(work, "server-data"),
    ALLOW_DEMO_LOGIN: "true",
    BASE_URL: `http://127.0.0.1:${port}`,
    SESSION_SECRET: "perf-test-secret",
    SK_KEY_SECRET: "perf-test-key-secret",
    FILEKEY_MODE: "online",
  };
  delete env.MAX_SOURCE_BYTES;
  const server = spawn(process.execPath, ["server.js"], { cwd: root, env, stdio: ["ignore", "pipe", "pipe"] });
  let serverLog = "";
  server.stdout.on("data", (d) => (serverLog += d));
  server.stderr.on("data", (d) => (serverLog += d));
  try {
    let up = false;
    for (let i = 0; i < 60 && !up; i++) {
      try {
        const r = await fetch(`http://127.0.0.1:${port}/api/status`);
        up = r.ok;
      } catch {  }
      if (!up) await sleep(250);
    }
    check("server: boots", up, up ? "" : serverLog.slice(-300));

    const lexRes = await fetch(`http://127.0.0.1:${port}/api/obfuscate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: "local s = [[unterminated" }),
    });
    const lexBody = await lexRes.json().catch(() => null);
    check(
      "server: LEX error maps to 400 + details",
      lexRes.status === 400 && lexBody && lexBody.error === "字句解析エラー" && Array.isArray(lexBody.details),
      `status=${lexRes.status} body=${JSON.stringify(lexBody).slice(0, 120)}`
    );

    const medium = genSource(600_000, 555);
    const lat = [];
    const jobPromise = fetch(`http://127.0.0.1:${port}/api/obfuscate`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ code: medium }),
    }).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));
    const probe = setInterval(() => {
      const t = Date.now();
      fetch(`http://127.0.0.1:${port}/api/status`)
        .then((r) => { if (r.ok) lat.push(Date.now() - t); })
        .catch(() => {});
    }, 200);
    const job = await jobPromise;
    clearInterval(probe);
    await sleep(300);
    check("server: medium job succeeds via child", job.status === 200 && Boolean(job.body && job.body.output), `status=${job.status}`);
    const maxLat = lat.length ? Math.max(...lat) : Infinity;
    check("server: /api/status stays responsive during job", lat.length >= 3 && maxLat < 1500, `n=${lat.length} max=${maxLat}ms`);
  } finally {
    server.kill("SIGKILL");
  }
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
