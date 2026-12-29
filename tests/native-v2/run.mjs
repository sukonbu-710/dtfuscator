import { spawnSync } from "node:child_process";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

delete process.env.SK_RUST_LZ;
const gen = await import(join(root, "engine-own/src/reg-vm-gen.js"));
const nat = await import(join(root, "engine-own/src/native.js"));
const { obfuscateRequest } = await import(join(root, "shared/obfuscate.js"));

function lcg(n, seed) {
  let s = seed >>> 0; const out = Buffer.alloc(n);
  for (let i = 0; i < n; i++) { s = (s * 1664525 + 1013904223) >>> 0; out[i] = s >>> 24; }
  return out;
}
const inputs = [
  Buffer.alloc(0), Buffer.from("hello world"), Buffer.alloc(100000),
  lcg(200000, 42), Buffer.from("local function f(x) return x*31+7 end\n".repeat(4000)),
];
for (const seed of [0, 1, 12345, 0xdeadbeef]) {
  const fmt = gen.deriveFmt(seed);
  const key = Array.from({ length: 32 }, (_, i) => (i * 7 + seed) & 255);
  const nonce = Array.from({ length: 12 }, (_, i) => (i * 13) & 255);
  for (const [idx, data] of inputs.entries()) {
    const params = Buffer.alloc(53);
    params[0] = 1; params[1] = fmt.T; params[2] = fmt.offSwap ? 1 : 0;
    params.writeUInt16LE(fmt.offXor, 3); params.writeUInt32LE(seed >>> 0, 5);
    Buffer.from(key).copy(params, 9); Buffer.from(nonce).copy(params, 41);
    const res = nat.runNativeOp(2, params, data, data.length * 2 + 4096);
    const compressed = gen.sklzCompress(data, fmt);
    let enc = gen.chacha20(key, nonce, compressed);
    const encLen = enc.length;
    enc = gen.chainTransform(enc, seed, 0xB10BCAFE);

    const total = enc.length + ((4 - (enc.length % 4)) % 4);
    let blob = "";
    for (let i = 0; i < total; i += 4) {
      let v = (enc[i] || 0) * 16777216 + (enc[i + 1] || 0) * 65536 + (enc[i + 2] || 0) * 256 + (enc[i + 3] || 0);
      const g = [];
      for (let j = 4; j >= 0; j--) { g[j] = String.fromCharCode(33 + (v % 85)); v = Math.floor(v / 85); }
      blob += g.join("");
    }
    check(`op2 seed=${seed} input=${idx}`,
      !!res && res.output.toString("latin1") === blob && res.params.readUInt32LE(4) === encLen);
  }
}

process.env.SK_RUST_ENGINE = "off";
const r = obfuscateRequest({ code: 'print("hello")', preset: "maximum", target: "luau" });

const { obfuscateRaw: _rawFmt2 } = await import(join(root, "shared/obfuscate.js"));
const { resolveOptions: _resolveFmt2 } = await import(join(root, "shared/presets.js"));
const { options: _optsFmt2 } = _resolveFmt2({});
_optsFmt2.fmt3 = false;
_rawFmt2(Array.from({length:2000},(_,i)=>`local v${i} = ${i} * 31 + 7`).join("\n") + "\nprint(v1999)", _optsFmt2);
delete process.env.SK_RUST_ENGINE;
check("e2e maximum output", String(r.output).length > 100000 && !String(r.output).includes("loadstring"));
check("op2 verified", nat.nativeOpState(2) === "ok", nat.nativeOpState(2));
check("op3 verified", nat.nativeOpState(3) === "ok", nat.nativeOpState(3));

const child = spawnSync(process.execPath, ["-e", `
  const { obfuscateRequest } = await import(${JSON.stringify(join(root, "shared/obfuscate.js"))});
  const r = obfuscateRequest({ code: 'print("hello")', preset: "maximum", target: "luau" });
  console.log(String(r.output).length);
`], { env: { ...process.env, SK_RUST_LZ_PATH: "/nonexistent/sk-lz" }, encoding: "utf8", timeout: 120000 });
check("fallback missing binary", child.status === 0 && Number(child.stdout.trim()) > 100000,
  `status=${child.status} out=${child.stdout.trim()} err=${(child.stderr || "").slice(0, 200)}`);

console.log(failures ? `${failures} FAILURES` : "ALL PASS");
process.exit(failures ? 1 : 0);
