import { fork } from "node:child_process";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

import { get as configGet, getNumber } from "./config.js";
import { payloadStamp } from "./stamp.js";
import { normalizeTarget } from "./targets.js";

const here = dirname(fileURLToPath(import.meta.url));
const RUNNER_PATH = join(here, "job-runner.js");
const PROJECT_ROOT = join(here, "..");

const JOB_HEAP_MB = Math.max(128, Math.floor(getNumber("SK_JOB_MAX_OLD_SPACE_MB", 512)));
const JOB_TIMEOUT_MS = Math.max(10_000, Math.floor(getNumber("SK_JOB_TIMEOUT_MS", 240_000)));

const RECYCLE_INPUT_BYTES = 256 * 1024;
const RECYCLE_HWM_KB = 192 * 1024;
const RECYCLE_JOB_COUNT = 25;

const CACHE_MAX_ENTRIES = 2;
const CACHE_MAX_CHARS = 2 * 1024 * 1024;

let worker = null;

function spawnWorker() {
  const child = fork(RUNNER_PATH, [], {
    cwd: PROJECT_ROOT,
    execArgv: ["--optimize-for-size", `--max-old-space-size=${JOB_HEAP_MB}`, "--max-semi-space-size=4", "--expose-gc"],
    env: { ...process.env, MALLOC_ARENA_MAX: process.env.MALLOC_ARENA_MAX || "1" },
    serialization: "advanced",
  });
  const w = { child, jobsServed: 0, active: null };
  child.on("message", (msg) => {
    const act = w.active;
    if (!act) return;
    w.active = null;
    clearTimeout(act.timer);
    unrefWorker(w);
    if (msg && msg.ok) act.resolve(msg.result);
    else act.reject(reviveError(msg && msg.error));
    maybeRecycle(w, act.inputBytes);
  });
  child.on("exit", (code, signal) => {
    if (worker === w) worker = null;
    const act = w.active;
    if (act) {
      w.active = null;
      clearTimeout(act.timer);
      const err = new Error(`難読化ジョブが異常終了しました（exit=${code} signal=${signal || "none"}）`);
      err.code = "JOB_FAILED";
      act.reject(err);
    }
  });
  child.on("error", () => {   });
  child.unref();
  if (child.channel) child.channel.unref();
  worker = w;
  return w;
}

function refWorker(w) {
  try {
    w.child.ref();
    if (w.child.channel) w.child.channel.ref();
  } catch {  }
}

function unrefWorker(w) {
  try {
    w.child.unref();
    if (w.child.channel) w.child.channel.unref();
  } catch {  }
}

function workerPeakKb(w) {
  try {
    const s = readFileSync(`/proc/${w.child.pid}/status`, "utf8");
    const m = s.match(/VmHWM:\s+(\d+) kB/);
    return m ? Number(m[1]) : null;
  } catch {
    return null;
  }
}

function maybeRecycle(w, inputBytes) {
  if (worker !== w) return;
  let recycle = inputBytes >= RECYCLE_INPUT_BYTES || w.jobsServed >= RECYCLE_JOB_COUNT;
  if (!recycle) {
    const hwm = workerPeakKb(w);
    recycle = hwm !== null && hwm > RECYCLE_HWM_KB;
  }
  if (recycle) {
    worker = null;
    try { w.child.kill("SIGKILL"); } catch {  }
  }
}

function reviveError(info) {
  const err = new Error(info && info.message ? info.message : "難読化ジョブが失敗しました");
  if (info && info.code) err.code = info.code;
  if (info && info.details != null) err.details = info.details;
  return err;
}

function runInWorker(job, inputBytes) {
  return new Promise((resolve, reject) => {
    const w = worker && !worker.child.killed && worker.child.exitCode === null ? worker : spawnWorker();
    refWorker(w);
    const timer = setTimeout(() => {

      if (worker === w) worker = null;
      w.active = null;
      try { w.child.kill("SIGKILL"); } catch {  }
      unrefWorker(w);
      const err = new Error(`難読化ジョブがタイムアウトしました（${Math.round(JOB_TIMEOUT_MS / 1000)}秒）`);
      err.code = "JOB_TIMEOUT";
      reject(err);
    }, JOB_TIMEOUT_MS);
    w.active = { resolve, reject, timer, inputBytes };
    w.jobsServed++;
    try {
      w.child.send(job);
    } catch (err) {
      clearTimeout(timer);
      w.active = null;
      unrefWorker(w);
      reject(err);
    }
  });
}

let queueChain = Promise.resolve();
let queueActive = 0;
let queueWaiting = 0;

const JOB_QUEUE_MAX = Math.max(1, Math.floor(getNumber("SK_JOB_QUEUE_MAX", 4)) || 6);

function enqueue(task) {
  if (queueActive + queueWaiting >= JOB_QUEUE_MAX) {
    const err = new Error("難読化ジョブのキューが満杯です");
    err.code = "QUEUE_FULL";
    return Promise.reject(err);
  }
  queueWaiting++;
  const run = queueChain.then(() => {
    queueWaiting--;
    queueActive++;
    return task();
  });

  queueChain = run.then(
    () => { queueActive--; },
    () => { queueActive--; }
  );
  return run;
}

function jobInputBytes(job) {
  let n = 0;
  if (job.body && typeof job.body.code === "string") n = Math.max(n, Buffer.byteLength(job.body.code, "utf8"));
  if (job.rawInfo && typeof job.rawInfo.raw === "string") n = Math.max(n, job.rawInfo.raw.length);
  return n;
}

function runJob(job) {
  return enqueue(() => runInWorker(job, jobInputBytes(job)));
}

let cacheStamp = null;
const resultCache = new Map();
const rawCache = new Map();
let resultCacheChars = 0;
let rawCacheChars = 0;

function syncCacheStamp() {
  const stamp = payloadStamp();
  if (cacheStamp !== stamp) {
    cacheStamp = stamp;
    resultCache.clear();
    rawCache.clear();
    resultCacheChars = 0;
    rawCacheChars = 0;
    guardCache = null;
    guardPackageCache = null;
  }
  return stamp;
}

function cacheKey(stamp, code) {
  return createHash("sha256").update(stamp).update("\n").update(code).digest("hex");
}

function cachePut(map, key, value, chars) {
  if (chars > CACHE_MAX_CHARS) return;
  const prev = map.get(key);
  if (prev) {
    if (map === resultCache) resultCacheChars -= prev.chars; else rawCacheChars -= prev.chars;
    map.delete(key);
  }
  map.set(key, { value, chars });
  let total = (map === resultCache ? resultCacheChars : rawCacheChars) + chars;
  while (map.size > CACHE_MAX_ENTRIES || total > CACHE_MAX_CHARS) {
    const oldestKey = map.keys().next().value;
    if (oldestKey === undefined) break;
    total -= map.get(oldestKey).chars;
    map.delete(oldestKey);
  }
  if (map === resultCache) resultCacheChars = total; else rawCacheChars = total;
}

function cacheGet(map, key) {
  const entry = map.get(key);
  if (!entry) return null;

  map.delete(key);
  map.set(key, entry);
  return entry.value;
}

let guardCache = null;
let guardPackageCache = null;

export async function guardPlain() {
  const stamp = syncCacheStamp();
  if (guardCache && guardCache.stamp === stamp) return guardCache.plain;
  const plain = await runJob({ kind: "guard" });
  guardCache = { stamp, plain };
  return plain;
}

export async function guardPackage() {
  const stamp = syncCacheStamp();
  if (guardPackageCache && guardPackageCache.stamp === stamp) return guardPackageCache.pkg;
  const pkg = await runJob({ kind: "guard-package" });
  guardPackageCache = { stamp, pkg };
  return pkg;
}

export async function obfuscate(body = {}, opts = {}) {
  const stamp = syncCacheStamp();
  const code = body && typeof body.code === "string" ? body.code : null;

  const variantSuffix = `\ntarget:${normalizeTarget(body && body.target)}\npreset:${String(body && body.preset ? body.preset : "maximum")}\ncontext:${body && body.contextPlaceId ? String(body.contextPlaceId) : ""}\nbrand:${opts.brand || ""}\nantiTamper:${body && body.antiTamper === false ? "0" : "1"}\nantiAi:1\nonlineKey:${opts.onlineKey === false || body?.offline === true ? "0" : "1"}\npackage:${opts.package ? "1" : "0"}\nkeyShare:${opts.keyShareId ? String(opts.keyShareId) : ""}`;

  const perGenerationShare = opts.onlineKey !== false && opts.package === true &&
    !opts.keyShareId && !(body && body.contextPlaceId) &&
    String(body && body.preset ? body.preset : "maximum") === "performance";

  if (opts.skipWrap && !perGenerationShare) {
    if (code) {

      const padSuffix = (Number.isInteger(opts.vmDeltaPad) && opts.vmDeltaPad > 0 ? `\npad:${opts.vmDeltaPad >>> 0}` : "") + (opts.package ? "\npackage:2" : "");
      const key = cacheKey(stamp, code + padSuffix + variantSuffix);
      const hit = cacheGet(resultCache, key);
      if (hit) return hit;
      const { output } = await runJob({ kind: "obfuscate", body, opts });
      cachePut(resultCache, key, output, output.output ? output.output.length : 0);
      return output;
    }
    const { output } = await runJob({ kind: "obfuscate", body, opts });
    return output;
  }

  const { output } = await runJob({ kind: "obfuscate", body, opts });
  return output;
}

export function jobStats() {
  syncCacheStamp();
  return {
    active: queueActive,
    waiting: queueWaiting,
    queueMax: JOB_QUEUE_MAX,
    resultCacheEntries: resultCache.size,
    rawCacheEntries: rawCache.size,
    guardCached: Boolean(guardCache),
    workerAlive: Boolean(worker),
    workerJobsServed: worker ? worker.jobsServed : 0,
    heapMb: JOB_HEAP_MB,
    timeoutMs: JOB_TIMEOUT_MS,
  };
}
