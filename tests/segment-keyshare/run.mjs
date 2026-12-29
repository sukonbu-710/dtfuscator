import { execFileSync } from "node:child_process";
import { mkdtempSync, writeFileSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { obfuscateRequest } from "../../shared/obfuscate.js";
import {
  issueChallenge, buildShareResponse, proofHex, pathSegment,
  verifyChainToken, chainToken,
} from "../../shared/keyshare.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const LUAU = process.env.LUAU || join(root, "..", "hosting", "env-logger", "bin", "luau");
const MASTER = "segment-test-master-0123456789abcdef";
const MARKER = "SEG_E2E_MARKER_20261222";
const code = `local s = 0 for i = 1, 4 do s = s + i end print("${MARKER}:" .. s)`;
let failures = 0;
function check(name, ok, extra = "") {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${extra ? " — " + extra : ""}`);
  if (!ok) failures++;
}
const dir = mkdtempSync(join(tmpdir(), "seg-ks-"));
function runLuau(name, src) {
  const file = join(dir, name);
  writeFileSync(file, src);
  try {
    const out = execFileSync(LUAU, [file], { encoding: "utf8", timeout: 60000 });
    return { out, err: "" };
  } catch (e) {
    return { out: String(e.stdout || ""), err: String(e.stderr || e.message) };
  }
}
const MOCK_HEAD = `
local _routes = __ROUTES__
local _realTypeof = typeof
local _players = { LocalPlayer = { UserId = 424242, Name = "Tester" } }
local _services = {
    RunService = { IsStudio = function() return false end },
    Players = _players,
}
game = {
    PlaceId = 123456,
    JobId = "mock-job-id",
    GetService = function(self, name) return _services[name] end,
    HttpGet = function(self, url)
        local r = _routes[tostring(url)]
        if r == nil then error("no route") end
        return r
    end,
}
typeof = function(v)
    if v == game then return "Instance" end
    return _realTypeof(v)
end
function gethwid() return "mock-hwid-1" end
`;
function mockWith(routes) {
  const entries = Object.entries(routes)
    .map(([k, v]) => `    [${JSON.stringify(k)}] = ${JSON.stringify(v)},`).join("\n");
  return MOCK_HEAD.replace("__ROUTES__", `{\n${entries}\n}`);
}
const enc = encodeURIComponent;

function onlineCase(preset, segCount) {
  const fileId = "0123456789abcdef01234567";
  const token = "fedcba9876543210fedcba9876543210";
  const kind = preset === "maximum" ? "oneoff-max" : "oneoff-perf";
  const r = obfuscateRequest(
    { code, preset, antiTamper: false },
    { keyshareMaster: MASTER, fileId, token, endpoints: ["https://example.invalid"] });
  const seg = pathSegment({ kind, id: fileId }, MASTER);
  const base = `https://example.invalid/r/${seg}`;
  const routes = {};
  let prev = "";
  let pn = "";
  for (let i = 0; i < segCount; i++) {
    const chal = issueChallenge({ kind, id: fileId, segIndex: i, segCount }, { master: MASTER });
    const [exp, nonce] = chal.split(".");
    routes[`${base}?m=c&kind=${kind}&id=${fileId}&s=${i}&n=${segCount}`] =
      `--SKCHAL:${chal}\n`;
    const proof = proofHex({ nonce, hwid: "mock-hwid-1", uid: "424242", jobId: "mock-job-id", segIndex: i, segCount });
    const resp = buildShareResponse({
      kind, id: fileId, secret: token, nonce,
      hwid: "mock-hwid-1", uid: "424242", jobId: "mock-job-id",
      placeId: "123456", segIndex: i, segCount,
    }, MASTER);
    const q = `${base}?m=f&kind=${kind}&id=${fileId}&token=${token}` +
      `&hwid=mock-hwid-1&uid=424242&uname=Tester&jobId=mock-job-id` +
      `&placeId=123456&chal=${enc(chal)}&proof=${proof}&key=&s=${i}&n=${segCount}` +
      `&prev=${enc(prev)}&pn=${enc(pn)}`;
    routes[q] = `--SKSHARE:${resp.maskedHex}\n--SKCHECK:${resp.check}\n` +
      (resp.next ? `--SKNEXT:${resp.next}\n` : "");
    prev = resp.next || prev;
    pn = nonce;
  }
  return { output: r.output, routes };
}

{
  const { output, routes } = onlineCase("maximum", 4);
  const run = runLuau("on-max.lua", mockWith(routes) + "\n" + output);
  check("online maximum segmented executes", run.out.includes(MARKER + ":10"), (run.out + run.err).slice(0, 160));
  check("online maximum no plaintext marker", !output.includes(MARKER));
  check("online maximum no loadstring", !output.includes("loadstring"));

  const at = output.indexOf('="') + 40;
  const tampered = output.slice(0, at) + (output[at] === "A" ? "B" : "A") + output.slice(at + 1);
  const bad = runLuau("on-max-tamper.lua", mockWith(routes) + "\n" + tampered);
  check("tampered segment does NOT execute", !bad.out.includes(MARKER));

  const badRoutes = { ...routes };
  const fk = Object.keys(badRoutes).find((k) => k.includes("m=f"));
  badRoutes[fk] = badRoutes[fk].replace(/--SKCHECK:[0-9a-f]/,
    (m) => m.slice(0, -1) + (m.endsWith("0") ? "1" : "0"));
  const bad2 = runLuau("on-max-resp-tamper.lua", mockWith(badRoutes) + "\n" + output);
  check("tampered share response does NOT execute", !bad2.out.includes(MARKER));
}
{
  const { output, routes } = onlineCase("performance", 4);
  const run = runLuau("on-perf.lua", mockWith(routes) + "\n" + output);
  check("online performance split-share executes", run.out.includes(MARKER + ":10"), (run.out + run.err).slice(0, 160));
  check("online performance no plaintext marker", !output.includes(MARKER));
}
{

  const good = chainToken({ kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 0, segCount: 4 }, MASTER);
  check("chain token valid for next segment",
    verifyChainToken(good, { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 1, segCount: 4 }, MASTER));
  check("chain token rejected for skipped segment",
    !verifyChainToken(good, { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 2, segCount: 4 }, MASTER));
  check("chain token rejected when forged",
    !verifyChainToken("0".repeat(32), { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 1, segCount: 4 }, MASTER));

  const bound = chainToken({ kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 0, segCount: 4, nonce: "a".repeat(32) }, MASTER);
  check("nonce-bound chain token valid with same nonce",
    verifyChainToken(bound, { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 1, segCount: 4, prevNonce: "a".repeat(32) }, MASTER));
  check("nonce-bound chain token rejected cross-session",
    !verifyChainToken(bound, { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 1, segCount: 4, prevNonce: "b".repeat(32) }, MASTER));
  check("nonce-bound chain token rejected without pn",
    !verifyChainToken(bound, { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 1, segCount: 4 }, MASTER));

  const legacyResp = buildShareResponse({
    kind: "oneoff-max", id: "0123456789abcdef01234567",
    secret: "fedcba9876543210fedcba9876543210", nonce: "c".repeat(32),
    segIndex: 0, segCount: 4, bindChainNonce: false,
  }, MASTER);
  check("legacy next token verifies without pn",
    verifyChainToken(legacyResp.next, { kind: "oneoff-max", id: "0123456789abcdef01234567", segIndex: 1, segCount: 4 }, MASTER));
}
{

  const { output, routes } = onlineCase("maximum", 4);
  const partial = {};
  for (const [k, v] of Object.entries(routes)) {
    if (/[?&]s=[01]&/.test(k)) partial[k] = v;
  }
  const run = runLuau("on-max-partial.lua", mockWith(partial) + "\n" + output);
  check("partial segment fetch does NOT execute", !run.out.includes(MARKER));
}
for (const preset of ["maximum", "performance"]) {
  const r = obfuscateRequest({ code, preset, antiTamper: false, offline: true }, {});
  check(`offline ${preset} flagged offline`, r.offline === true);
  check(`offline ${preset} no endpoint`, !r.output.includes("puratya") &&
    !r.output.includes("luarmor.fun") && !r.output.includes("HttpGet"));
  const run = runLuau(`off-${preset}.lua`, r.output);
  check(`offline ${preset} executes without network`, run.out.includes(MARKER + ":10"), (run.out + run.err).slice(0, 160));
  if (preset === "maximum") {
    const at = r.output.indexOf('="') + 40;
    const tampered = r.output.slice(0, at) + (r.output[at] === "A" ? "B" : "A") + r.output.slice(at + 1);
    const bad = runLuau("off-max-tamper.lua", tampered);
    check("offline tampered segment does NOT execute", !bad.out.includes(MARKER));
  }
}
console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
