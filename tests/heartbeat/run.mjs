import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { randomBytes } from "node:crypto";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LUAU = process.env.LUAU || "/tmp/luau";
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-heartbeat-"));

let failures = 0;
const check = (name, ok, detail = "") => {
  console.log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
  if (!ok) failures++;
};

const S2 = await import(path.join(ROOT, "shared", "stage2.js"));
const { fnv1a32Hex } = await import(path.join(ROOT, "shared", "hash.js"));
const proof = (id, hwid, chain) => fnv1a32Hex(`${id}|${hwid}|${chain}`);

{
  const sess = S2.createStage2Session({ scriptId: "hb-a", keyId: "kA", stamp: "stampA", hwid: "hwA", stage1Mask: 0 });
  const chain0 = S2.computeStage2Chain("stampA", sess.nonce, 0);

  const early = S2.validateStage2Report({ id: sess.id, mask: "0", chain: S2.computeBeatChain(chain0, sess.nonce, 1), hwid: "hwA", proof: proof(sess.id, "hwA", S2.computeBeatChain(chain0, sess.nonce, 1)), beat: "1" });
  check("A: beat before stage2 ignored", early.outcome === "ignored", early.outcome);

  const r0 = S2.validateStage2Report({ id: sess.id, mask: "0", chain: chain0, hwid: "hwA", proof: proof(sess.id, "hwA", chain0), codes: "" });
  check("A: stage2 ok", r0.outcome === "ok", r0.outcome);

  const r0d = S2.validateStage2Report({ id: sess.id, mask: "0", chain: chain0, hwid: "hwA", proof: proof(sess.id, "hwA", chain0) });
  check("A: stage2 duplicate", r0d.outcome === "duplicate", r0d.outcome);

  const c1 = S2.computeBeatChain(chain0, sess.nonce, 1);
  const r1 = S2.validateStage2Report({ id: sess.id, mask: "0", chain: c1, hwid: "hwA", proof: proof(sess.id, "hwA", c1), beat: "1", codes: "" });
  check("A: beat1 ok (chain continuity)", r1.outcome === "beat-ok", r1.outcome);

  const r1d = S2.validateStage2Report({ id: sess.id, mask: "0", chain: c1, hwid: "hwA", proof: proof(sess.id, "hwA", c1), beat: "1" });
  check("A: beat1 duplicate ignored", r1d.outcome === "duplicate", r1d.outcome);

  const c3 = S2.computeBeatChain(chain0, sess.nonce, 3);
  const r3 = S2.validateStage2Report({ id: sess.id, mask: "0", chain: c3, hwid: "hwA", proof: proof(sess.id, "hwA", c3), beat: "3" });
  check("A: missed beat tolerated (gap ok)", r3.outcome === "beat-ok", r3.outcome);

  const badChain = "12345";
  const r4 = S2.validateStage2Report({ id: sess.id, mask: "0", chain: badChain, hwid: "hwA", proof: proof(sess.id, "hwA", badChain), beat: "4" });
  check("A: wrong chain beat recorded as fail", r4.outcome === "fail", r4.outcome);

  const r4b = S2.validateStage2Report({ id: sess.id, mask: "0", chain: S2.computeBeatChain(chain0, sess.nonce, 4), hwid: "hwA", proof: "deadbeef", beat: "4" });
  check("A: bad proof beat ignored", r4b.outcome === "ignored", r4b.outcome);

  const c4 = S2.computeBeatChain(chain0, sess.nonce, 4);
  const r4c = S2.validateStage2Report({ id: sess.id, mask: "0", chain: c4, hwid: "hwA", proof: proof(sess.id, "hwA", c4), beat: "4" });
  check("A: beat4 ok after fail", r4c.outcome === "beat-ok", r4c.outcome);

  const rU = S2.validateStage2Report({ id: "f".repeat(64), mask: "0", chain: "0", hwid: "x", proof: "y" });
  check("A: unknown session", rU.outcome === "unknown", rU.outcome);

  const sess2 = S2.createStage2Session({ scriptId: "hb-b", keyId: "kB", stamp: "stampB", hwid: "hwB", stage1Mask: 0 });
  const chainB = S2.computeStage2Chain("stampB", sess2.nonce, 0);
  const logBefore = S2.attestationLog().length;
  const rf = S2.validateStage2Report({ id: sess2.id, mask: "3", chain: chainB, hwid: "hwB", proof: proof(sess2.id, "hwB", chainB), codes: "hook,bogus,canary,hook" });
  check("A: nonzero mask stage2 is fail", rf.outcome === "fail", rf.outcome);
  const entries = S2.attestationLog().slice(logBefore);
  check("A: reason codes recorded, unknown filtered",
    entries.length === 1 && entries[0].codes.includes("hook") && entries[0].codes.includes("canary") && !entries[0].codes.includes("bogus"),
    JSON.stringify(entries[0] && entries[0].codes));

  const rb = S2.validateStage2Report({ id: sess2.id, mask: "0", chain: S2.computeBeatChain(chainB, sess2.nonce, 1), hwid: "hwB", proof: proof(sess2.id, "hwB", S2.computeBeatChain(chainB, sess2.nonce, 1)), beat: "1" });
  check("A: beat to closed session ignored", rb.outcome === "ignored", rb.outcome);
}

const MOCK = fs.readFileSync(path.join(ROOT, "tests", "antitamper", "mockenv.lua"), "utf8");
const GSHIM = `
do
    local _origG = _G
    local _side = {}
    _G = setmetatable({}, {
        __index = function(_, k) local v = _side[k] if v ~= nil then return v end return _origG[k] end,
        __newindex = function(_, k, v) _side[k] = v end,
    })
end
`;
function runLuau(source, timeoutMs) {
  return new Promise((resolve) => {
    const file = path.join(TMP, `case-${Math.random().toString(36).slice(2)}.lua`);
    fs.writeFileSync(file, source);
    const child = spawn(LUAU, [file], { stdio: ["ignore", "pipe", "pipe"] });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (d) => { stdout += d; });
    child.stderr.on("data", (d) => { stderr += d; });
    const timer = setTimeout(() => child.kill("SIGKILL"), timeoutMs);
    child.on("close", (code) => { clearTimeout(timer); resolve({ code, stdout, stderr }); });
    child.on("error", (err) => { clearTimeout(timer); resolve({ code: -1, stdout, stderr: String(err) }); });
  });
}

const { computeRawOutput, getGuardPackage } = await import(path.join(ROOT, "shared", "obfuscate.js"));
const { generateBootstrapLoader } = await import(path.join(ROOT, "shared", "loader.js"));
const { encryptForDelivery } = await import(path.join(ROOT, "shared", "wrap.js"));
const { newChaChaMaterial } = await import(path.join(ROOT, "shared", "chacha.js"));
const { encryptGuard, guardTicketLines } = await import(path.join(ROOT, "shared", "guard.js"));
const { payloadStamp } = await import(path.join(ROOT, "shared", "stamp.js"));

async function buildCase(tamperLua, maxReqs = 4, payloadLua = "", routerHook = "") {
  const sess = S2.createStage2Session({ scriptId: "hb-e2e", keyId: "kE", stamp: payloadStamp(), hwid: "12345", stage1Mask: 0 });
  const { raw } = computeRawOutput({ code: `${payloadLua}\nprint("HB_PAYLOAD_RAN")` }, { package: true });
  const token = "HBTOKEN123456789";
  const body = raw + token;
  const material = newChaChaMaterial();
  const enc = encryptForDelivery(body, material, `dtfuscator-delivery-v2|${token}`, { rawBody: true });
  const localShare = randomBytes(32);
  const serverShare = Buffer.alloc(32);
  for (let i = 0; i < 32; i++) serverShare[i] = material.key[i] ^ localShare[i];
  const genc = encryptGuard(getGuardPackage(), localShare, payloadStamp());
  const guardLines = guardTicketLines(genc);
  const ticketText = `--SKTICKET:/x/hb\n--SKKEY:${localShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCHAL:${"ab".repeat(16)}\n--SKSTAMP:${payloadStamp()}\n${guardLines.join("\n")}`;
  const payloadText = `--SKTOKEN:${token}\n--SKTAG:${enc.tagHex}\n--SKSHARE:${serverShare.toString("hex")}\n--SKNONCE:${material.nonce.toString("hex")}\n--SKCLEN:${enc.cipherLen}\n--SKPLEN:${enc.plainLen}\n--SKSTAGE2:${sess.id}:${sess.nonce}\n${enc.body}`;
  const bootstrap = generateBootstrapLoader({ baseUrl: "https://bench.test" });
  const J = (s) => JSON.stringify(s);

  const lua = `${MOCK}
${GSHIM}
local _gateBody = ${J("--SKGATE:1700000000000." + "a".repeat(64))}
local _ticketBody = ${J(ticketText)}
local _payloadBody = ${J(payloadText)}
local _s2reqs = {}
local _router = __AT_HOOKS.regC("httpget", function(self, url)
    local u = tostring(url)
    if u:find("/api/loader/gate", 1, true) then return _gateBody end
    if u:find("/api/loader/ticket", 1, true) then return _ticketBody end
    if u:find("/x/hb", 1, true) then
        ${tamperLua || ""}
        return _payloadBody
    end
    if u:find("/api/loader/stage2", 1, true) then
        ${routerHook}
        if #_s2reqs >= ${maxReqs} then error("stop beats") end
        _s2reqs[#_s2reqs + 1] = u
        print("S2REQ " .. u)
        return "--SKOK"
    end
    error("no route: " .. u)
end)
__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "HttpGet", _router)
script_key = "hbscript1"
local _fnB, _errB = loadstring(${J(bootstrap)})
if _fnB and setfenv then setfenv(_fnB, getfenv()) end
if not _fnB then print("BOOTSTRAP_COMPILE_ERROR " .. tostring(_errB)) return end
local _ok, _err = pcall(_fnB)
print("BOOTSTRAP_OK=" .. tostring(_ok) .. " ERR=" .. tostring(_err))
print("S2COUNT=" .. #_s2reqs)
`;
  const r = await runLuau(lua, 120_000);
  const reqs = [];
  for (const line of r.stdout.split("\n")) {
    const m = line.match(/^S2REQ (.+)$/);
    if (m) {
      const u = new URL(m[1]);
      reqs.push(Object.fromEntries(u.searchParams.entries()));
    }
  }
  return { r, reqs, sess };
}

function validateSeq(sess, reqs) {
  return reqs.map((q) => S2.validateStage2Report({
    id: q.id, mask: q.mask, chain: q.chain, hwid: q.hwid, proof: q.proof, beat: q.beat, codes: q.codes,
  }).outcome);
}

{
  const { r, reqs, sess } = await buildCase("");
  check("B: payload executed", r.stdout.includes("HB_PAYLOAD_RAN"), r.stdout.slice(0, 200));
  check("B: 4 reports sent (stage2 + 3 beats)", reqs.length === 4, `count=${reqs.length} out=${r.stdout.slice(0, 300)} err=${r.stderr.slice(0, 200)}`);
  const outcomes = validateSeq(sess, reqs);
  check("B: outcomes ok,beat-ok,beat-ok,beat-ok",
    JSON.stringify(outcomes) === JSON.stringify(["ok", "beat-ok", "beat-ok", "beat-ok"]),
    outcomes.join(","));
  check("B: clean env reports carry no codes", reqs.every((q) => !q.codes), JSON.stringify(reqs.map((q) => q.codes)));
}

{

  const tamperVer = `
version = function() return 123 end
`;
  const c1 = await buildCase(tamperVer);
  const logBefore1 = S2.attestationLog().length;
  const out1 = validateSeq(c1.sess, c1.reqs.slice(0, 1));
  const entries1 = S2.attestationLog().slice(logBefore1);
  check("C1: broken version -> stage2 fail with code ver",
    out1[0] === "fail" && entries1.length === 1 && entries1[0].codes.includes("ver"),
    `outcome=${out1[0]} entries=${JSON.stringify(entries1.map((e) => e.codes))}`);

  const tamperCanary = `
do
    local _genv = getgenv()
    for _k in pairs(_genv) do
        if type(_k) == "string" and _k:match("^__SK%d+Q$") then _genv[_k] = {} end
    end
end
`;
  const c2 = await buildCase(tamperCanary);
  const logBefore2 = S2.attestationLog().length;
  const out2 = validateSeq(c2.sess, c2.reqs.slice(0, 1));
  const entries2 = S2.attestationLog().slice(logBefore2);
  check("C2: canary alone -> mask stays 0, code canary recorded, outcome ok",
    out2[0] === "ok" && c2.reqs[0] && c2.reqs[0].mask === "0" && entries2.length === 1 && entries2[0].codes.includes("canary"),
    `outcome=${out2[0]} mask=${c2.reqs[0] && c2.reqs[0].mask} codes=${JSON.stringify(entries2.map((e) => e.codes))} reqs=${c2.reqs.length}`);

  const c3 = await buildCase(tamperCanary + tamperVer);
  const out3 = validateSeq(c3.sess, c3.reqs.slice(0, 1));
  check("C3: canary + other probe -> bit32 joins mask, fail",
    out3[0] === "fail" && c3.reqs[0] && c3.reqs[0].mask === "34",
    `outcome=${out3[0]} mask=${c3.reqs[0] && c3.reqs[0].mask}`);
}

{

  const mk = (sid) => S2.createStage2Session({ scriptId: sid, keyId: "kD", stamp: "stampD", hwid: "hwD", stage1Mask: 0 });
  const rep = (sess, chain0, beat, mask = "0") => {
    const chain = beat === 0 ? chain0 : S2.computeBeatChain(chain0, sess.nonce, beat);
    return S2.validateStage2Report({ id: sess.id, mask, chain, hwid: "hwD", proof: proof(sess.id, "hwD", chain), ...(beat === 0 ? {} : { beat: String(beat) }) });
  };
  const s1 = mk("hb-d1");
  const c01 = S2.computeStage2Chain("stampD", s1.nonce, 0);
  rep(s1, c01, 0);
  const d1 = rep(s1, c01, 1);
  check("D: beat1 ok, no missed failure", d1.outcome === "beat-ok" && !d1.missedFailure, JSON.stringify(d1));
  const d5 = rep(s1, c01, 5);
  check("D: 3 consecutive missed beats -> exactly one missedFailure",
    d5.outcome === "beat-ok" && d5.missedFailure === true, JSON.stringify(d5));
  const d6 = rep(s1, c01, 6);
  check("D: on-time beat after the streak -> no further missed failure",
    d6.outcome === "beat-ok" && !d6.missedFailure, JSON.stringify(d6));
  const d10 = rep(s1, c01, 10);
  check("D: a new 3-miss streak counts again", d10.outcome === "beat-ok" && d10.missedFailure === true, JSON.stringify(d10));
  const entriesD = S2.attestationLog().filter((e) => e.kind === "missed" && e.scriptId === "hb-d1");
  check("D: missed streaks are written to the attestation log", entriesD.length === 2, `entries=${entriesD.length}`);

  const s2 = mk("hb-d2");
  const c02 = S2.computeStage2Chain("stampD", s2.nonce, 0);
  rep(s2, c02, 0);
  const e4 = rep(s2, c02, 4);
  check("D: gap before the first successful beat is not counted",
    e4.outcome === "beat-ok" && !e4.missedFailure, JSON.stringify(e4));
  const e8 = rep(s2, c02, 8);
  check("D: gap after counting started is counted", e8.outcome === "beat-ok" && e8.missedFailure === true, JSON.stringify(e8));

  const s3 = mk("hb-d3");
  const c03 = S2.computeStage2Chain("stampD", s3.nonce, 0);
  rep(s3, c03, 0);
  rep(s3, c03, 1);
  const f4 = rep(s3, c03, 4);
  check("D: 2 missed beats alone do not count", f4.outcome === "beat-ok" && !f4.missedFailure, JSON.stringify(f4));
  const f7 = rep(s3, c03, 7);
  check("D: accumulated misses across arrivals count once the streak reaches 3",
    f7.outcome === "beat-ok" && f7.missedFailure === true, JSON.stringify(f7));

  const rot = await buildCase(`\nversion = function() return 123 end\n`, 7);
  check("D: rotation run sends stage2 + 6 beats", rot.reqs.length === 7, `count=${rot.reqs.length}`);
  const masks = rot.reqs.map((q) => q.mask);
  check("D: version tamper visible only at stage2 (all) and beat2 (ver family)",
    JSON.stringify(masks) === JSON.stringify(["2", "0", "2", "0", "0", "0", "0"]),
    masks.join(","));
  check("D: no family repeats back-to-back in the beat masks",
    masks.slice(1).every((m, i, a) => i === 0 || m !== a[i - 1] || m === "0"),
    masks.join(","));

  const natHook = `if u:find("beat=2", 1, true) then local _rb = string.byte string = setmetatable({ byte = function(...) return _rb(...) end }, { __index = string }) end`;
  const nat = await buildCase("", 7, "", natHook);
  const natMasks = nat.reqs.map((q) => q.mask);
  check("D: wrapped string.byte trips the nat spot at beat4 (mask 64, code nat)",
    natMasks[4] === "64" && String(nat.reqs[4].codes || "").includes("nat"),
    `masks=${natMasks.join(",")} codes4=${nat.reqs[4] && nat.reqs[4].codes}`);
  check("D: nat spot does not fire before the tamper or on other families",
    natMasks.every((m, i) => i === 4 || m === "0"),
    natMasks.join(","));
}

console.log(failures === 0 ? "\nALL PASS" : `\n${failures} FAILURE(S)`);
process.exit(failures === 0 ? 0 : 1);
