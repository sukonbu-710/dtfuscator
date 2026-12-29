import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-fpsbench-"));

const { obfuscateRaw, stripEngineWatermark } = await import(join(root, "shared", "obfuscate.js"));
const { resolveOptions } = await import(join(root, "shared", "presets.js"));
const { encryptForDelivery } = await import(join(root, "shared", "wrap.js"));
const { newChaChaMaterial } = await import(join(root, "shared", "chacha.js"));
const { generateBootstrapLoader, BOOTSTRAP_HEADER } = await import(join(root, "shared", "loader.js"));
const { encryptGuard, guardTicketLines } = await import(join(root, "shared", "guard.js"));
const { formatVmPackage } = await import(join(root, "shared", "vm-package.js"));
const { randomBytes } = await import("node:crypto");

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(file, timeoutMs = 300000) {
  try {
    const out = execFileSync(LUAU, [file], { timeout: timeoutMs, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { status: "OK", out };
  } catch (e) {
    return { status: "ERR", out: (e.stdout || "") + "\n" + String(e.stderr || "") };
  }
}
function put(name, content) {
  const p = join(work, name);
  writeFileSync(p, content);
  return p;
}
const luaStr = (s) => '"' + [...s].map((ch) => {
  const c = ch.codePointAt(0);
  if (ch === '"') return '\\"';
  if (ch === '\\') return '\\\\';
  if (c < 32 || (c >= 127 && c <= 255)) return '\\' + String(c).padStart(3, '0');
  if (c > 255) return '\\u{' + c.toString(16) + '}';
  return ch;
}).join('') + '"';
const field = (out, key) => {
  const m = out.match(new RegExp(key + "\\s+(\\S+)"));
  return m ? m[1] : null;
};

const { options } = resolveOptions({});
for (const name of ["bench_a", "bench_b", "bench_c", "bench_d", "bench_e", "bench_f", "bench_g"]) {
  const src = readFileSync(join(here, `${name}.lua`), "utf8");
  const rawRun = runLuau(put(`${name}_raw.lua`, src));
  const vm = stripEngineWatermark(obfuscateRaw(src, options));
  const vmRun = runLuau(put(`${name}_vm.lua`, vm));
  const rawParts = rawRun.out.trim().split(/\s+/);
  const vmParts = vmRun.out.trim().split(/\s+/);
  const same = rawRun.status === "OK" && vmRun.status === "OK" && rawParts.slice(2).join(" ") === vmParts.slice(2).join(" ");
  check(`${name} output matches raw`, same);
  const rt = parseFloat(rawParts[1]), vt = parseFloat(vmParts[1]);
  console.log(`INFO  ${name}: raw ${rt}s vs vm ${vt}s (x${(vt / rt).toFixed(1)})`);
}

const mock = readFileSync(join(here, "mock_h.lua"), "utf8");
const hub = readFileSync(join(here, "hub.lua"), "utf8");
const driver = readFileSync(join(here, "driver.lua"), "utf8");
const emptyMock = mock.replace("\n__ROUTES__\n", () => "\n");
const vmPayload = stripEngineWatermark(obfuscateRaw(hub, options));
const vmDirect = vmPayload.replace(/^return /, "local _vmret = ");

const cases = {
  H0: emptyMock + "\n" + driver,
  H1: emptyMock + "\n" + hub + "\n" + driver,
  H2: emptyMock + "\n" + vmDirect + "\n" + driver,
  H3: emptyMock + "\n" + vmDirect + "\n" + driver,
};
{

  const token = "TESTTOKEN1234567";
  const pkgOf = (src) => {
    const o = { ...options, _parts: true };
    return formatVmPackage(obfuscateRaw(src, o));
  };
  const payloadBody = pkgOf(hub) + token;
  const material = newChaChaMaterial();
  const enc = encryptForDelivery(payloadBody, material, `dtfuscator-delivery-v2|${token}`, { rawBody: true });
  const nonceHex = material.nonce.toString("hex");
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const localHex = localShare.toString("hex");
  const shareHex = serverShare.toString("hex");
  const stampHex = "cd".repeat(32);
  const goodPayload = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${shareHex}\n--SKNONCE:${nonceHex}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n${enc.body}`;
  const attestStub = pkgOf(`if type(_mzq4x8kv2n) == "table" then _mzq4x8kv2n.mask = 0 _mzq4x8kv2n.total = 27 _mzq4x8kv2n.done = true end`);
  const guardLines = guardTicketLines(encryptGuard(attestStub, localShare, stampHex));
  const ticketText = `--SKTICKET:/x/test1\n--SKKEY:${localHex}\n--SKNONCE:${nonceHex}\n--SKCHAL:0123456789abcdeffedcba9876543210\n--SKSTAMP:${stampHex}\n${guardLines.join("\n")}`;
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://example.invalid" });
  const routes = [
    `    ["/api/loader/gate"] = ${luaStr("--SKGATE:1700000000000." + "a".repeat(64))},`,
    `    ["/api/loader/ticket"] = ${luaStr(ticketText)},`,
    `    ["/x/test1"] = ${luaStr(goodPayload)},`,
  ].join("\n");
  const mockR = mock.replace("\n__ROUTES__\n", () => "\n" + routes + "\n");
  const boot = "script_key = \"testscriptid0001\"\n" +
    (bootstrap.startsWith(BOOTSTRAP_HEADER + "\n\n") ? bootstrap.slice(BOOTSTRAP_HEADER.length + 2) : bootstrap).replace("_G.__SK_TOKEN = _tok", "__SK_TOKEN = _tok");
  cases.H4a = mockR + "\n" + boot + "\n" + driver;
  cases.H4b = mockR + "\ndo\n" + boot + "\nend\n" + driver;
}
let accRef = null;
for (const [name, content] of Object.entries(cases)) {
  const r = runLuau(put(`${name}.lua`, content), 120000);
  const heap = field(r.out, "HEAP_KB_AFTER_LOAD");
  const frames = field(r.out, "FRAME3600_SEC");
  const acc = field(r.out, "ACC");
  console.log(`INFO  ${name}: heapAfterLoad=${heap}KB frame3600=${frames}s acc=${acc}`);
  if (name === "H1") accRef = acc;
  if (name !== "H0") check(`${name} hub produced identical result`, r.status === "OK" && acc !== null && acc === accRef, `acc=${acc}`);
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
