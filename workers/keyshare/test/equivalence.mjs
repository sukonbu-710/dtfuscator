import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..", "..");
const ks = await import(join(root, "shared", "keyshare.js"));
const worker = (await import(join(here, "..", "src", "index.js"))).default;

const MASTER = "worker-equivalence-dummy-master-0123456789";
const ID = "0123456789abcdef01234567";
const TOKEN = "fedcba9876543210fedcba9876543210";
const CTX = { hwid: "hw-dummy", uid: "12345", jobId: "job-dummy", placeId: "98765" };
const env = { SK_KEY_SECRET: MASTER };
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

async function call(path, headers = { "User-Agent": "Roblox/WinInet" }) {
  const res = await worker.fetch(new Request(`https://worker.example${path}`, { headers }), env);
  return { status: res.status, text: await res.text() };
}

function enc(obj) {
  return Object.entries(obj).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join("&");
}

for (const kind of ["oneoff-max", "oneoff-perf"]) {
  const seg = ks.pathSegment({ kind, id: ID }, MASTER);
  let prev = "";
  let pn = "";
  for (let s = 0; s < 4; s++) {
    const c = await call(`/r/${seg}?m=c&${enc({ kind, id: ID, s, n: 4 })}`);
    const chal = (c.text.match(/--SKCHAL:(\S+)/) || [])[1] || "";
    check(`${kind} s=${s} challenge`, c.status === 200 && /^\d+\.[a-f0-9]{32}\.[a-f0-9]{32}$/.test(chal));
    const nonce = chal.split(".")[1];
    const proof = ks.proofHex({ nonce, ...CTX, segIndex: s, segCount: 4 });
    const f = await call(`/r/${seg}?m=f&${enc({
      kind, id: ID, token: TOKEN, ...CTX, chal, proof, key: "", s, n: 4, prev, pn,
    })}`);
    const maskedHex = (f.text.match(/--SKSHARE:([a-f0-9]{64})/) || [])[1] || "";
    const checkHex = (f.text.match(/--SKCHECK:([a-f0-9]{16})/) || [])[1] || "";
    const next = (f.text.match(/--SKNEXT:([a-f0-9]{32})/) || [])[1] || "";
    const expected = ks.buildShareResponse(
      { kind, id: ID, secret: TOKEN, nonce, ...CTX, segIndex: s, segCount: 4, bindChainNonce: true },
      MASTER
    );
    check(`${kind} s=${s} maskedHex等価`, maskedHex === expected.maskedHex);
    check(`${kind} s=${s} check等価`, checkHex === expected.check);
    check(`${kind} s=${s} next等価`, (next || null) === expected.next);
    const replay = await call(`/r/${seg}?m=f&${enc({
      kind, id: ID, token: TOKEN, ...CTX, chal, proof, key: "", s, n: 4, prev, pn,
    })}`);
    check(`${kind} s=${s} リプレイ拒否`, replay.status === 404 && !replay.text.includes("SKSHARE"));
    prev = next;
    pn = nonce;
  }
}

{
  const kind = "oneoff-max";
  const seg = ks.pathSegment({ kind, id: ID }, MASTER);
  const badSeg = await call(`/r/0000000000000000?m=c&${enc({ kind, id: ID, s: 0, n: 4 })}`);
  check("seg不一致拒否", badSeg.status === 404);
  const noUa = await call(`/r/${seg}?m=c&${enc({ kind, id: ID, s: 0, n: 4 })}`, { "User-Agent": "curl/8" });
  check("UAゲート拒否", noUa.status === 404);
  const loaderSeg = ks.pathSegment({ kind: "loader-perf", id: ID }, MASTER);
  const loader = await call(`/r/${loaderSeg}?m=c&${enc({ kind: "loader-perf", id: ID, s: 0, n: 4 })}`);
  check("loader-perfはWorkers対象外で拒否", loader.status === 404);
  const c = await call(`/r/${seg}?m=c&${enc({ kind, id: ID, s: 1, n: 4 })}`);
  const chal = (c.text.match(/--SKCHAL:(\S+)/) || [])[1] || "";
  const nonce = chal.split(".")[1];
  const proof = ks.proofHex({ nonce, ...CTX, segIndex: 1, segCount: 4 });
  const skip = await call(`/r/${seg}?m=f&${enc({
    kind, id: ID, token: TOKEN, ...CTX, chal, proof, key: "", s: 1, n: 4, prev: "", pn: "",
  })}`);
  check("連鎖なし順序飛ばし拒否", skip.status === 404);
  const c0 = await call(`/r/${seg}?m=c&${enc({ kind, id: ID, s: 0, n: 4 })}`);
  const chal0 = (c0.text.match(/--SKCHAL:(\S+)/) || [])[1] || "";
  const nonce0 = chal0.split(".")[1];
  const badProof = await call(`/r/${seg}?m=f&${enc({
    kind, id: ID, token: TOKEN, ...CTX, chal: chal0, proof: "00000000", key: "", s: 0, n: 4, prev: "", pn: "",
  })}`);
  check("proof改変拒否", badProof.status === 404);
  const tampered = chal0.slice(0, -1) + (chal0.endsWith("0") ? "1" : "0");
  const proof0 = ks.proofHex({ nonce: nonce0, ...CTX, segIndex: 0, segCount: 4 });
  const badChal = await call(`/r/${seg}?m=f&${enc({
    kind, id: ID, token: TOKEN, ...CTX, chal: tampered, proof: proof0, key: "", s: 0, n: 4, prev: "", pn: "",
  })}`);
  check("challenge改変拒否", badChal.status === 404);
  const noSecret = await worker.fetch(
    new Request(`https://worker.example/r/${seg}?m=c&${enc({ kind, id: ID, s: 0, n: 4 })}`,
      { headers: { "User-Agent": "Roblox/WinInet" } }),
    {}
  );
  check("secret未設定fail-closed", noSecret.status === 404);
}

{
  const kind = "oneoff-perf";
  const seg = ks.pathSegment({ kind, id: ID }, MASTER);
  const nodeChal = ks.issueChallenge({ kind, id: ID, segIndex: 0, segCount: 4 }, { master: MASTER });
  const nodeNonce = nodeChal.split(".")[1];
  const nodeProof = ks.proofHex({ nonce: nodeNonce, ...CTX, segIndex: 0, segCount: 4 });
  const cross = await call(`/r/${seg}?m=f&${enc({
    kind, id: ID, token: TOKEN, ...CTX, chal: nodeChal, proof: nodeProof, key: "", s: 0, n: 4, prev: "", pn: "",
  })}`);
  const crossMasked = (cross.text.match(/--SKSHARE:([a-f0-9]{64})/) || [])[1] || "";
  const crossExpected = ks.buildShareResponse(
    { kind, id: ID, secret: TOKEN, nonce: nodeNonce, ...CTX, segIndex: 0, segCount: 4, bindChainNonce: true },
    MASTER
  );
  check("相互互換: Node発行challengeをWorkerが受理し同一応答", crossMasked === crossExpected.maskedHex);
  const c = await call(`/r/${seg}?m=c&${enc({ kind, id: ID, s: 0, n: 4 })}`);
  const workerChal = (c.text.match(/--SKCHAL:(\S+)/) || [])[1] || "";
  const v = ks.verifyChallenge(workerChal, { kind, id: ID, segIndex: 0, segCount: 4 }, { master: MASTER });
  check("相互互換: Worker発行challengeをNodeが検証成功", v.ok === true);
  const plain = await call(`/api/keyshare/challenge?${enc({ kind, id: ID })}`);
  const plainChal = (plain.text.match(/--SKCHAL:(\S+)/) || [])[1] || "";
  const plainNonce = plainChal.split(".")[1];
  const plainProof = ks.proofHex({ nonce: plainNonce, ...CTX });
  const plainFetch = await call(`/api/keyshare?${enc({
    kind, id: ID, token: TOKEN, ...CTX, chal: plainChal, proof: plainProof,
  })}`);
  const plainMasked = (plainFetch.text.match(/--SKSHARE:([a-f0-9]{64})/) || [])[1] || "";
  const plainExpected = ks.buildShareResponse(
    { kind, id: ID, secret: TOKEN, nonce: plainNonce, ...CTX },
    MASTER
  );
  check("非セグメント互換経路も等価", plainMasked === plainExpected.maskedHex &&
    plainFetch.text.includes(`--SKCHECK:${plainExpected.check}`));
}

{
  const w = "https://dt-keyshare.example.workers.dev";
  check("endpoints: oneoffはWorker先頭",
    JSON.stringify(ks.endpointsList("dt", "https://obfuscator.jp", "", { kind: "oneoff-max", workerEndpoint: w })) ===
    JSON.stringify([w, "https://obfuscator.jp", "https://sk-obfuscator-16865-9mn2i.puratya.com", "https://api.luarmor.fun"]));
  check("endpoints: loader-perfはWorkerなし",
    !ks.endpointsList("dt", null, "", { kind: "loader-perf", workerEndpoint: w }).includes(w));
  check("endpoints: Worker未設定は現行どおり",
    JSON.stringify(ks.endpointsList("dt", null, "", { kind: "oneoff-perf", workerEndpoint: "" })) ===
    JSON.stringify(["https://obfuscator.jp", "https://sk-obfuscator-16865-9mn2i.puratya.com", "https://api.luarmor.fun"]));
  check("endpoints: luarmor oneoffもWorker先頭・既存順維持",
    JSON.stringify(ks.endpointsList("luarmor", null, "", { kind: "oneoff-perf", workerEndpoint: w })) ===
    JSON.stringify([w, "https://api.luarmor.fun", "https://obfuscator.jp", "https://sk-obfuscator-16865-9mn2i.puratya.com"]));
}

{
  const kind = "oneoff-max";
  const seg = ks.pathSegment({ kind, id: ID }, MASTER);
  const N = 300;
  const times = [];
  for (let i = 0; i < N; i++) {
    const t0 = performance.now();
    const c = await call(`/r/${seg}?m=c&${enc({ kind, id: ID, s: 0, n: 4 })}`);
    const chal = (c.text.match(/--SKCHAL:(\S+)/) || [])[1] || "";
    const nonce = chal.split(".")[1];
    const proof = ks.proofHex({ nonce, ...CTX, segIndex: 0, segCount: 4 });
    await call(`/r/${seg}?m=f&${enc({
      kind, id: ID, token: TOKEN, ...CTX, chal, proof, key: "", s: 0, n: 4, prev: "", pn: "",
    })}`);
    times.push(performance.now() - t0);
  }
  times.sort((a, b) => a - b);
  const median = times[Math.floor(N / 2)];
  const p95 = times[Math.floor(N * 0.95)];
  console.log(`BENCH challenge+fetch 1セグメント分 中央値=${median.toFixed(3)}ms p95=${p95.toFixed(3)}ms (n=${N}, ローカルNode)`);
  check("bench: 1往復処理が無料枠CPU 10ms/req級に収まる", median / 2 < 10);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
