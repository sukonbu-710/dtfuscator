import { readFileSync, writeFileSync, existsSync, mkdtempSync } from "node:fs";
import { execFileSync } from "node:child_process";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..", "..");
const LUAU = process.env.LUAU || (existsSync("/tmp/luau") ? "/tmp/luau" : "luau");
const work = mkdtempSync(join(tmpdir(), "sk-irish-perf-"));
const mockTpl = readFileSync(join(here, "mock.lua"), "utf8");
const src = readFileSync(join(here, "irish-edit.lua"), "utf8");
const mockenv = readFileSync(join(root, "tests", "antitamper", "mockenv.lua"), "utf8");

const { obfuscateRequest } = await import(join(root, "shared", "obfuscate.js"));
const ks = await import(join(root, "shared", "keyshare.js"));

const MASTER = "test-master-for-irish-repro-0123456789";
const FILE_ID = "0123456789abcdef01234567";
const TOKEN = "0123456789abcdef0123456789abcdef";
const KIND = "oneoff-perf";
const N = 4;

let failures = 0;
function check(name, ok, detail = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
}
function runLuau(name, code) {
  const file = join(work, name + ".lua");
  writeFileSync(file, code);
  try {
    return { ok: true, out: execFileSync(LUAU, [file], { encoding: "utf8", timeout: 60000, maxBuffer: 64 * 1024 * 1024 }) };
  } catch (e) {
    return { ok: false, out: (e.stdout || "") + "\n" + String(e.stderr || "").split("\n").slice(0, 3).join("\n") };
  }
}
function keyshareMockLua() {
  const rows = [];
  for (let s = 0; s < N; s++) {
    const nonce = (s + 1).toString(16).padStart(32, "0");
    const chal = `9999999999.${nonce}.${"ab".repeat(16)}`;
    const share = ks.buildShareResponse(
      { kind: KIND, id: FILE_ID, secret: TOKEN, nonce, hwid: "424242", uid: "424242", jobId: "mock-job-id", placeId: "123456", segIndex: s, segCount: N },
      MASTER,
    );
    const shareBody = `--SKSHARE:${share.maskedHex}\n--SKCHECK:${share.check}` + (share.next ? `\n--SKNEXT:${share.next}` : "");
    rows.push(`[${s}] = { chal = ${JSON.stringify("--SKCHAL:" + chal)}, share = ${JSON.stringify(shareBody)} }`);
  }
  return `
local _ksResp = { ${rows.join(", ")} }
__mockHttp = function(url)
    local s = tonumber(url:match("[?&]s=(%d+)")) or 0
    local row = _ksResp[s]
    if not row then return nil end
    if url:find("m=c", 1, true) then return row.chal end
    if url:find("m=f", 1, true) then return row.share end
    return nil
end`;
}
const mockOnline = mockTpl.replace("__KEYSHARE_MOCK__", keyshareMockLua());
const mockPlain = mockTpl.replace("__KEYSHARE_MOCK__", "");
const ALL_TRUE = "title=true madeByGone=true mainTab=true settingsTab=true autoGone=true tpGone=true zeroKept=true inactiveKept=true keybindsGone=true scaleGone=true autoPlayGone=true dividersGone=true speedKept=true width=true height=true enabled=true";

function editCase(name, code, mock) {
  const r = runLuau(name, mock + "\n" + code + "\n__assertIrish()\n");
  check(name, r.ok && r.out.includes("RESULT " + ALL_TRUE), r.out.trim().split("\n").slice(-2).join(" | ").slice(0, 200));
}

editCase("plain irish edit", src, mockPlain);
for (const offline of [true, false]) {
  const r = obfuscateRequest(
    { code: src, preset: "performance", antiTamper: false, offline },
    { keyshareMaster: MASTER, fileId: FILE_ID, token: TOKEN, endpoints: ["https://mock.local"] },
  );
  check(`perf AT OFF ${offline ? "offline" : "online"} no loadstring`, !r.output.includes("loadstring"));
  editCase(`perf AT OFF ${offline ? "offline" : "online"} irish edit`, r.output, offline ? mockPlain : mockOnline);
}

{
  const r = obfuscateRequest({ code: 'print("PAYLOAD_OK")', preset: "performance", antiTamper: true, offline: true }, {});
  const wrapped = mockenv + "\nlocal _f = loadstring([==[\n" + r.output + "\n]==])\nprint(\"LOAD\", _f ~= nil)\nif _f then local ok, err = pcall(_f) print(\"RUN\", ok, err) end\n";
  const run = runLuau("perf_aton_mockenv", wrapped);
  check("perf AT ON offline clean mock passes + payload", run.ok && run.out.includes("ok 53") && run.out.includes("PAYLOAD_OK"), run.out.trim().split("\n").slice(-3).join(" | "));
}
console.log(failures === 0 ? "ALL PASS" : `${failures} FAILURES`);
process.exit(failures === 0 ? 0 : 1);
