import { spawn } from "node:child_process";

export function superviseBot(options) {
  const {
    command,
    args,
    cwd,
    env,
    baseDelayMs = 5_000,
    maxDelayMs = 60_000,
    stableMs = 5 * 60_000,
    killGraceMs = 5_000,
    log = (msg) => console.log(msg),
    label = "Bot",
  } = options;

  const ts = () => new Date().toISOString();

  let child = null;
  let startedAt = 0;
  let failures = 0;
  let attempts = 0;
  let restarts = 0;
  let timer = null;
  let stopping = false;
  let stopPromise = null;
  let stopResolve = null;
  let killTimer = null;

  function spawnChild() {
    attempts++;
    if (attempts > 1) restarts++;
    startedAt = Date.now();
    log(
      attempts === 1
        ? `[SK] ${ts()} ${label} プロセスを起動します（起動 ${attempts} 回目）。`
        : `[SK] ${ts()} ${label} プロセスを再起動します（起動 ${attempts} 回目 / 再起動 ${restarts} 回目）。`
    );
    const c = spawn(command, args, {
      cwd,
      env,
      stdio: "inherit",
    });
    child = c;
    let handled = false;
    const onGone = (code, signal, err) => {
      if (handled) return;
      handled = true;
      if (child === c) child = null;
      handleExit(code, signal, err);
    };
    c.on("exit", (code, signal) => onGone(code, signal, null));

    c.on("error", (err) => onGone(null, null, err));
  }

  function handleExit(code, signal, err) {
    const uptimeMs = Date.now() - startedAt;
    const uptimeSec = (uptimeMs / 1000).toFixed(1);
    if (err) {
      log(
        `[SK] ${ts()} ${label} プロセスを起動できませんでした（${err.message}、稼働 ${uptimeSec} 秒）。`
      );
    } else {
      log(
        `[SK] ${ts()} ${label} プロセスが終了しました（code=${code}, signal=${signal}, 稼働 ${uptimeSec} 秒）。`
      );
    }

    if (stopping) {

      if (killTimer) {
        clearTimeout(killTimer);
        killTimer = null;
      }
      if (stopResolve) {
        const resolve = stopResolve;
        stopResolve = null;
        resolve();
      }
      return;
    }

    if (uptimeMs >= stableMs) failures = 0;
    const delayMs = Math.min(baseDelayMs * 2 ** failures, maxDelayMs);
    failures++;
    log(
      `[SK] ${ts()} ${(delayMs / 1000).toFixed(delayMs % 1000 === 0 ? 0 : 1)} 秒後に ${label} を再起動します（連続失敗 ${failures} 回、上限 ${(maxDelayMs / 1000).toFixed(0)} 秒）。`
    );
    timer = setTimeout(() => {
      timer = null;
      if (!stopping) spawnChild();
    }, delayMs);

    if (typeof timer.unref === "function") timer.unref();
  }

  function stop() {
    if (stopPromise) return stopPromise;
    stopping = true;
    stopPromise = new Promise((resolve) => {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (!child) {
        resolve();
        return;
      }
      stopResolve = resolve;
      try {
        child.kill("SIGTERM");
      } catch {

      }
      killTimer = setTimeout(() => {
        killTimer = null;
        if (child) {
          try {
            child.kill("SIGKILL");
          } catch {

          }
        }
      }, killGraceMs);
      if (typeof killTimer.unref === "function") killTimer.unref();
    });
    return stopPromise;
  }

  spawnChild();

  return {
    stop,
    get attempts() {
      return attempts;
    },
    get restarts() {
      return restarts;
    },
    get childPid() {
      return child ? child.pid : null;
    },
  };
}
