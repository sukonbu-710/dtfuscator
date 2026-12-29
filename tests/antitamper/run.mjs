import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { validateGeoAttest } from "../../shared/geoattest.js";

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, "..", "..");
const LUAU = process.env.LUAU || "/tmp/luau";
const MOCK = fs.readFileSync(path.join(HERE, "mockenv.lua"), "utf8");
const ANTITAMPER = fs.readFileSync(path.join(ROOT, "assets", "antitamper.lua"), "utf8");
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "sk-antitamper-"));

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
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, stdout, stderr });
		});
		child.on("error", (err) => {
			clearTimeout(timer);
			resolve({ code: -1, stdout, stderr: String(err) });
		});
	});
}

const CASES = [
	{
		name: "clean mock environment passes silently",
		expectDtc: null,
	},
	{
		name: "legacy wait present but distinct still passes (historical relaxation)",
		poison: `getgenv().wait = function() return 0 end`,
		expectDtc: null,
	},
	{
		name: "legacy wait aliased to task.wait is detected (existing check)",
		poison: `getgenv().wait = task.wait`,
		expectDtc: "c06",
	},
	{

		name: "Luau-level print hook is detected",
		poison: `print = function(...) end`,
		expectHang: true,
	},
	{
		name: "Luau-level game.HttpGet hook is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "HttpGet", function() return "" end)`,
		expectDtc: "c16",
	},
	{
		name: "behavior-empty JSONEncode stub is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.HttpService, "JSONEncode", __AT_HOOKS.regC("JSONEncode", function() return "{}" end))`,
		expectDtc: "c17",
	},
	{
		name: "constant GenerateGUID stub is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.HttpService, "GenerateGUID", __AT_HOOKS.regC("GenerateGUID", function() return "11111111-2222-4333-a444-555555555555" end))`,
		expectDtc: "c17",
	},
	{
		name: "behavior-empty CollectionService HasTag stub is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.CollectionService, "HasTag", __AT_HOOKS.regC("HasTag", function() return false end))`,
		expectDtc: "c17",
	},
	{
		name: "sandbox marker global is detected",
		poison: `getgenv().__sandbox = true`,
		expectDtc: "c19",
	},
	{
		name: "lenient (permissive) fake instances are detected",
		pre: `AT_MOCK_CFG = { permissive = true }`,
		expectDtc: "c21",
	},
	{
		name: "stringifying error() replacement is detected",
		poison: `
			local realError = error
			local shim = function(value, level)
				if type(value) ~= "string" then value = tostring(value) end
				realError(value, level)
			end
			__AT_HOOKS.regC("error", shim)
			error = shim
		`,
		expectDtc: "c20",
	},
	{
		name: "wrong LocalPlayer membership EnumItem is detected",
		poison: `__AT_HOOKS.setLocalPlayerMembership(Enum.Material.Plastic)`,
		expectDtc: "c18",
	},
	{
		name: "optional services unavailable still passes (guarded probes skip)",
		pre: `AT_MOCK_CFG = { noOptionalServices = true, noAppearanceApi = true }`,
		expectDtc: null,
	},
	{
		name: "renamed Enum item is detected",
		poison: `Enum.Material.Wood.Name = "Timber"`,
		expectDtc: "c22",
	},
	{

		name: "KeyCode sentinel Name quirk is tolerated (real-device relaxation)",
		poison: `Enum.KeyCode.Unknown.Name = "unknown"`,
		expectDtc: null,
	},
	{
		name: "sentinel quirk does not mask a real Enum rename",
		poison: `
			Enum.KeyCode.Unknown.Name = "unknown"
			Enum.Material.Wood.Name = "Timber"
		`,
		expectDtc: "c22",
	},
	{
		name: "empty GetMemStats stub is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.AnimationClipProvider, "GetMemStats", __AT_HOOKS.regC("GetMemStats", function() return {} end))`,
		expectDtc: "c23",
	},
	{
		name: "lossy MemStorageService read-back is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.MemStorageService, "GetItem", __AT_HOOKS.regC("GetItem", function() return "2" end))`,
		expectDtc: "c24",
	},
	{
		name: "shape-empty appearance info is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.Players, "GetCharacterAppearanceInfoAsync", __AT_HOOKS.regC("GetCharacterAppearanceInfoAsync", function() return { assets = {} } end))`,
		expectDtc: "c25",
	},
	{
		name: "undifferentiated reflection metadata is detected",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.ReflectionService, "GetPropertiesOfClass", __AT_HOOKS.regC("GetPropertiesOfClass", function() return { { Name = "Name" }, { Name = "Parent" }, { Name = "Anchored" } } end))`,
		expectDtc: "c26",
	},
	{
		name: "broken Color3.fromRGB is detected",
		poison: `Color3.fromRGB = function() return { R = 0, G = 0, B = 0 } end`,
		expectDtc: "c09",
	},
	{
		name: "broken GetPropertyChangedSignal is detected",
		poison: `__AT_HOOKS.breakPropertyChangedSignal()`,
		expectDtc: "c11",
	},
	{
		name: "missing MarketplaceService member is detected",
		poison: `rawget(__AT_HOOKS.services.MarketplaceService, "_classMethods").PromptPremiumPurchase = nil`,
		expectDtc: "c18",
	},
	{
		name: "single missing core property (DistanceFactor) is tolerated",
		poison: `__AT_HOOKS.hideMember(__AT_HOOKS.services.SoundService, "DistanceFactor")`,
		expectDtc: null,
	},
	{
		name: "two missing core properties are detected",
		poison: `
			__AT_HOOKS.hideMember(__AT_HOOKS.services.SoundService, "DistanceFactor")
			__AT_HOOKS.hideMember(__AT_HOOKS.workspace, "Gravity")
		`,
		expectDtc: "c27",
	},
	{
		name: "wrong-typed core properties are detected",
		poison: `
			__AT_HOOKS.setMember(__AT_HOOKS.services.SoundService, "DistanceFactor", "loud")
			__AT_HOOKS.setMember(__AT_HOOKS.services.Lighting, "ClockTime", true)
		`,
		expectDtc: "c27",
	},
	{
		name: "single wrong-typed core property is tolerated",
		poison: `__AT_HOOKS.setMember(__AT_HOOKS.services.HttpService, "HttpEnabled", 1)`,
		expectDtc: null,
	},
	{
		name: "single engine-surface anomaly (missing version) is tolerated",
		poison: `version = nil`,
		expectDtc: null,
	},
	{
		name: "single engine-surface anomaly (io present) is tolerated",
		poison: `io = { open = function() end }`,
		expectDtc: null,
	},
	{
		name: "two engine-surface anomalies (missing version + io) are detected",
		poison: `
			version = nil
			io = {}
		`,
		expectDtc: "c28",
	},
	{

		name: "single wrapped core function (buffer.tostring) trips the hard core check",
		poison: `
			local realBuffer = buffer
			local fakeBuffer = {}
			for k, v in pairs(realBuffer) do fakeBuffer[k] = v end
			fakeBuffer.tostring = function(...) return realBuffer.tostring(...) end
			buffer = fakeBuffer
		`,
		expectDtc: "c29",
	},
	{

		name: "breadth-only native wraps alone are tolerated",
		poison: `
			local realBuffer = buffer
			local fakeBuffer = {}
			for k, v in pairs(realBuffer) do fakeBuffer[k] = v end
			fakeBuffer.readf32 = function(...) return realBuffer.readf32(...) end
			buffer = fakeBuffer
			local realCo = coroutine
			local fakeCo = {}
			for k, v in pairs(realCo) do fakeCo[k] = v end
			fakeCo.isyieldable = function(...) return realCo.isyieldable(...) end
			coroutine = fakeCo
		`,
		expectDtc: null,
	},
	{

		name: "breadth vote plus missing version is detected as surface depth",
		poison: `
			local realBuffer = buffer
			local fakeBuffer = {}
			for k, v in pairs(realBuffer) do fakeBuffer[k] = v end
			fakeBuffer.readf32 = function(...) return realBuffer.readf32(...) end
			buffer = fakeBuffer
			local realCo = coroutine
			local fakeCo = {}
			for k, v in pairs(realCo) do fakeCo[k] = v end
			fakeCo.isyieldable = function(...) return realCo.isyieldable(...) end
			coroutine = fakeCo
			version = nil
		`,
		expectDtc: "c28",
	},
	{

		name: "eager task.defer (lifecycle vote) alone is tolerated",
		poison: `
			local realTask = task
			local eagerDefer = __AT_HOOKS.regC("defer", function(fn, ...)
				local co = coroutine.create(fn)
				coroutine.resume(co, ...)
				return co
			end)
			task = table.freeze({ spawn = realTask.spawn, defer = eagerDefer, delay = realTask.delay, wait = realTask.wait, cancel = realTask.cancel })
		`,
		expectDtc: null,
	},
	{

		name: "eager task.defer plus missing version is detected",
		poison: `
			local realTask = task
			local eagerDefer = __AT_HOOKS.regC("defer", function(fn, ...)
				local co = coroutine.create(fn)
				coroutine.resume(co, ...)
				return co
			end)
			task = table.freeze({ spawn = realTask.spawn, defer = eagerDefer, delay = realTask.delay, wait = realTask.wait, cancel = realTask.cancel })
			version = nil
		`,
		expectDtc: "c28",
	},
	{
		name: "unrestricted os library + io are detected",
		poison: `
			os = { time = os.time, clock = os.clock, execute = function() end, getenv = function() end }
			io = {}
		`,
		expectDtc: "c28",
	},
	{
		name: "broken DateTime + missing tick are detected",
		poison: `
			tick = nil
			DateTime.fromUnixTimestamp = function() return { UnixTimestamp = 0 } end
		`,
		expectDtc: "c28",
	},
	{

		name: "real-executor quirks (uptime tick + shifted DateTime conversion) are tolerated",
		poison: `
			tick = __AT_HOOKS.regC("tick", function() return 421.37 end)
			local realFromUnixTimestamp = DateTime.fromUnixTimestamp
			DateTime.fromUnixTimestamp = function(sec)
				local dt = realFromUnixTimestamp(sec)
				dt._universal.Hour = (dt._universal.Hour + 9) % 24
				return dt
			end
		`,
		expectDtc: null,
	},
	{

		name: "collection mode: clean mock produces all-pass bitmask",
		attest: true,
		expectMask: 0,
		expectDtc: null,
	},
	{

		name: "collection mode: poisoned check sets its bit, returns cleanly without dtc",
		attest: true,
		poison: `getgenv().__sandbox = true`,
		expectMask: 262144,
		expectDtc: "c19",
	},
	{

		name: "collection mode: tolerated single failure keeps mask at 0",
		attest: true,
		poison: `__AT_HOOKS.hideMember(__AT_HOOKS.services.SoundService, "DistanceFactor")`,
		expectMask: 0,
		expectDtc: null,
	},
	{

		name: "collection mode: enum rename sets bit 21",
		attest: true,
		poison: `Enum.Material.Wood.Name = "Timber"`,
		expectMask: 2097152,
		expectDtc: "c22",
	},
	{

		name: "collection mode: engine surface anomalies set bit 27",
		attest: true,
		poison: `
			version = nil
			io = {}
		`,
		expectMask: 134217728,
		expectDtc: "c28",
	},
	{

		name: "collection mode: clean mock reports exact geometry material",
		attest: true,
		expectMask: 0,
		expectGeoPrefix: "v=-45,-19,-11,1;v2=-61,-33,18,57,-9,-48,-20,-8;p=0.546875,0,0.578125,0;p2=0.330078125,0,0.396484375,0;c=-29,24,-74,1,0,0,0,1,0,0,0,1;c2=",
		expectGeoValid: true,
		expectDtc: null,
	},
	{

		name: "collection mode: shifted geometry reports non-canonical material",
		attest: true,
		poison: `
			local realCPNew = Path2DControlPoint.new
			Path2DControlPoint.new = function(pos, left, right)
				if pos then pos = UDim2.new(pos.X.Scale + 0.25, pos.X.Offset, pos.Y.Scale, pos.Y.Offset) end
				return realCPNew(pos, left, right)
			end
		`,
		expectMask: 0,
		expectGeoNot: "v=-45,-19,-11,1;p=0.546875,0,0.578125,0",
		expectGeoValid: false,
		expectDtc: null,
	},
	{

		name: "collection mode: missing GetPositionOnCurve omits midpoint only",
		attest: true,
		poison: `
			local probePath = Instance.new("Path2D")
			rawget(probePath, "_classMethods").GetPositionOnCurve = nil
		`,
		expectMask: 0,
		expectGeoPrefix: "v=-45,-19,-11,1;v2=-61,-33,18,57,-9,-48,-20,-8;c=",
		expectGeoAbsent: ";p=",
		expectGeoValid: true,
		expectDtc: null,
	},
	{

		name: "error echo: one non-echoing surface is tolerated",
		poison: `
			local realGS = __AT_HOOKS.game.GetService
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "GetService", __AT_HOOKS.regC("GetService", function(self, name)
				if type(name) == "string" and name:match("^x%d+$") ~= nil then error("service unavailable", 0) end
				return realGS(self, name)
			end))
		`,
		expectDtc: null,
	},
	{

		name: "error echo: non-echoing errors trip the promoted hard check",
		poison: `
			local realGS = __AT_HOOKS.game.GetService
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "GetService", __AT_HOOKS.regC("GetService", function(self, name)
				if type(name) == "string" and name:match("^x%d+$") ~= nil then error("service unavailable", 0) end
				return realGS(self, name)
			end))
			for _, typeName in ipairs({ "Material", "Font" }) do
				local mt = __AT_HOOKS.rawGetmetatable(Enum[typeName])
				local realIdx = mt.__index
				mt.__index = function(self, k)
					if type(k) == "string" and k:match("^x%d+$") ~= nil then error("enum unavailable", 0) end
					return realIdx(self, k)
				end
			end
		`,
		expectDtc: "c30",
	},
	{

		name: "error echo: hard check fires without any surface anomaly",
		poison: `
			version = nil
			local realGS = __AT_HOOKS.game.GetService
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "GetService", __AT_HOOKS.regC("GetService", function(self, name)
				if type(name) == "string" and name:match("^x%d+$") ~= nil then error("service unavailable", 0) end
				return realGS(self, name)
			end))
			for _, typeName in ipairs({ "Material", "Font" }) do
				local mt = __AT_HOOKS.rawGetmetatable(Enum[typeName])
				local realIdx = mt.__index
				mt.__index = function(self, k)
					if type(k) == "string" and k:match("^x%d+$") ~= nil then error("enum unavailable", 0) end
					return realIdx(self, k)
				end
			end
		`,
		expectDtc: "c30",
	},
	{

		name: "collection mode: canary vote alone keeps mask at 0",
		attest: true,
		sinkExtra: ", canaryBad = true",
		expectMask: 0,
		expectDtc: null,
	},
	{

		name: "collection mode: canary vote plus one anomaly sets bit 27",
		attest: true,
		sinkExtra: ", canaryBad = true",
		poison: `
			version = nil
		`,
		expectMask: 134217728,
		expectDtc: "c28",
	},
	{

		name: "GetCore non-boolean answer alone is tolerated",
		poison: `__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.StarterGui, "GetCore", __AT_HOOKS.regC("GetCore", function() return "yes" end))`,
		expectDtc: null,
	},
	{

		name: "GetCore non-boolean plus missing version is detected",
		poison: `
			version = nil
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.services.StarterGui, "GetCore", __AT_HOOKS.regC("GetCore", function() return "yes" end))
		`,
		expectDtc: "c28",
	},
	{

		name: "lenient Enum numeric index alone is tolerated",
		poison: `
			local enumMt = __AT_HOOKS.rawGetmetatable(Enum)
			local realEnumIndex = enumMt.__index
			enumMt.__index = function(self, k)
				if type(k) ~= "string" then return nil end
				return realEnumIndex(self, k)
			end
		`,
		expectDtc: null,
	},
	{

		name: "lenient Enum numeric index plus io is detected",
		poison: `
			local enumMt = __AT_HOOKS.rawGetmetatable(Enum)
			local realEnumIndex = enumMt.__index
			enumMt.__index = function(self, k)
				if type(k) ~= "string" then return nil end
				return realEnumIndex(self, k)
			end
			io = {}
		`,
		expectDtc: "c28",
	},
	{

		name: "collection mode: error echo failure sets bit 29",
		attest: true,
		poison: `
			local realGS = __AT_HOOKS.game.GetService
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.game, "GetService", __AT_HOOKS.regC("GetService", function(self, name)
				if type(name) == "string" and name:match("^x%d+$") ~= nil then error("service unavailable", 0) end
				return realGS(self, name)
			end))
			for _, typeName in ipairs({ "Material", "Font" }) do
				local mt = __AT_HOOKS.rawGetmetatable(Enum[typeName])
				local realIdx = mt.__index
				mt.__index = function(self, k)
					if type(k) == "string" and k:match("^x%d+$") ~= nil then error("enum unavailable", 0) end
					return realIdx(self, k)
				end
			end
		`,
		expectMask: 536870912,
		expectDtc: "c30",
	},
	{

		name: "collection mode: wrapped core function sets bit 28",
		attest: true,
		poison: `
			local realBuffer = buffer
			local fakeBuffer = {}
			for k, v in pairs(realBuffer) do fakeBuffer[k] = v end
			fakeBuffer.tostring = function(...) return realBuffer.tostring(...) end
			buffer = fakeBuffer
		`,
		expectMask: 268435456,
		expectDtc: "c29",
	},
	{

		name: "collection mode: clean mock reports all six error fingerprints",
		attest: true,
		expectMask: 0,
		expectEfpKeys: 6,
		expectDtc: null,
	},
	{

		name: "permissive member surface accepting wrong types is detected",
		poison: `
			local fakeCam = Instance.new("Camera")
			local realW2S = fakeCam.WorldToScreenPoint
			local realS2R = fakeCam.ScreenPointToRay
			__AT_HOOKS.setMethodOverride(fakeCam, "WorldToScreenPoint", __AT_HOOKS.regC("WorldToScreenPoint", function(self, point)
				if typeof(point) ~= "Vector3" then return Vector3.new(0, 0, 0), true end
				return realW2S(self, point)
			end))
			__AT_HOOKS.setMethodOverride(fakeCam, "WorldToViewportPoint", __AT_HOOKS.regC("WorldToViewportPoint", function(self, point)
				return Vector3.new(0, 0, 0), true
			end))
			__AT_HOOKS.setMethodOverride(fakeCam, "ScreenPointToRay", __AT_HOOKS.regC("ScreenPointToRay", function(self, x, y)
				if type(x) ~= "number" or type(y) ~= "number" then return realS2R(self, 0, 0) end
				return realS2R(self, x, y)
			end))
			__AT_HOOKS.setMethodOverride(fakeCam, "ViewportPointToRay", __AT_HOOKS.regC("ViewportPointToRay", function(self, x, y)
				return realS2R(self, 0, 0)
			end))
			__AT_HOOKS.setMember(__AT_HOOKS.workspace, "CurrentCamera", fakeCam)
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.workspace, "Raycast", __AT_HOOKS.regC("Raycast", function(self, origin, direction)
				return nil
			end))
			__AT_HOOKS.setMethodOverride(__AT_HOOKS.workspace, "GetPartsObscuringTarget", __AT_HOOKS.regC("GetPartsObscuringTarget", function(self, targets, ignore)
				return {}
			end))
		`,
		expectDtc: "c48",
	},
];

function attestSource(testCase) {

	return [
		testCase.pre || "",
		MOCK,
		testCase.poison || "",
		`_mzq4x8kv2n = { stamp = "attest-test-stamp"${testCase.sinkExtra || ""} }`,
		`if type(getgenv) == "function" then getgenv()._mzq4x8kv2n = _mzq4x8kv2n end`,
		`local _atco = coroutine.create(function()`,
		ANTITAMPER,
		`end)`,
		`local _atsteps = 0`,
		`while coroutine.status(_atco) ~= "dead" and _atsteps < 500 do`,
		`	local _atok = coroutine.resume(_atco)`,
		`	if not _atok then break end`,
		`	_atsteps += 1`,
		`end`,
		`print("ATTEST_MASK=" .. tostring(_mzq4x8kv2n.mask))`,
		`print("ATTEST_TOTAL=" .. tostring(_mzq4x8kv2n.total))`,
		`print("ATTEST_DONE=" .. tostring(_mzq4x8kv2n.done))`,
		`print("ATTEST_STAMP=" .. tostring(_mzq4x8kv2n.stamp))`,
		`print("ATTEST_GEO=" .. tostring(_mzq4x8kv2n.geo))`,
		`print("ATTEST_EFP=" .. tostring(_mzq4x8kv2n.efp))`,
		`print("ANTITAMPER_DONE")`,
	].join("\n");
}

const CHECK_ORDER = [...ANTITAMPER.matchAll(/^check\("([^"]+)"/gm)].map((m) => m[1]);
function dtcOpaqueOk(stdout, expectedName) {
	return /dtc: \d{6}\b/.test(stdout) && !stdout.includes(expectedName);
}
function maskBitOk(stdout, expectedName) {
	const idx = CHECK_ORDER.indexOf(expectedName);
	const mask = (stdout.match(/ATTEST_MASK=(\d+)/) || [])[1];
	return idx >= 0 && mask !== undefined
		&& (BigInt(mask) & (1n << BigInt(idx))) !== 0n;
}

let passed = 0;
const failures = [];
for (const testCase of CASES) {
	if (testCase.attest) {
		const { code, stdout, stderr } = await runLuau(attestSource(testCase), 8000);
		const mask = (stdout.match(/ATTEST_MASK=(\d+)/) || [])[1];
		const geo = (stdout.match(/ATTEST_GEO=(.*)/) || [])[1];
		const efp = (stdout.match(/ATTEST_EFP=(.*)/) || [])[1];
		const efpOk = testCase.expectEfpKeys === undefined
			|| (typeof efp === "string" && efp !== "nil" && efp.split(",").length === testCase.expectEfpKeys
				&& efp.split(",").every((kv) => /^[a-z]+=[0-9a-f]{8}$/.test(kv)));

		const dtcOk = !stdout.includes("dtc:");
		const geoOk = (testCase.expectGeo === undefined || geo === testCase.expectGeo)
			&& (testCase.expectGeoNot === undefined || geo !== testCase.expectGeoNot)
			&& (testCase.expectGeoPrefix === undefined || (geo || "").startsWith(testCase.expectGeoPrefix))
			&& (testCase.expectGeoAbsent === undefined || !(geo || "").includes(testCase.expectGeoAbsent))
			&& (testCase.expectGeoValid === undefined || validateGeoAttest(geo) === testCase.expectGeoValid);
		const ok = code === 0
			&& stdout.includes("ANTITAMPER_DONE")
			&& mask === String(testCase.expectMask)
			&& stdout.includes("ATTEST_TOTAL=52")
			&& stdout.includes("ATTEST_DONE=true")
			&& stdout.includes("ATTEST_STAMP=attest-test-stamp")
			&& geoOk
			&& efpOk
			&& dtcOk;
		if (ok) {
			passed++;
			console.log(`PASS ${testCase.name}`);
		} else {
			failures.push(testCase.name);
			console.log(`FAIL ${testCase.name}\n     exit=${code} mask=${mask} stdout=${JSON.stringify(stdout.slice(0, 300))} stderr=${JSON.stringify(stderr.slice(0, 200))}`);
		}
		continue;
	}

	const source = typeof testCase.expectDtc === "string" && !testCase.expectHang
		? attestSource(testCase)
		: [testCase.pre || "", MOCK, testCase.poison || "", ANTITAMPER, `print("ANTITAMPER_DONE")`].join("\n");
	const { code, stdout, stderr } = await runLuau(source, 8000);
	let ok;
	let detail = "";
	if (testCase.expectHang) {
		ok = code !== 0 && !stdout.includes("ANTITAMPER_DONE");
		detail = `exit=${code} stdout=${JSON.stringify(stdout.slice(0, 200))}`;
	} else if (testCase.expectDtc === null) {
		ok = code === 0 && stdout.includes("ANTITAMPER_DONE") && !stdout.includes("dtc:");
		detail = `exit=${code} stdout=${JSON.stringify(stdout.slice(0, 200))} stderr=${JSON.stringify(stderr.slice(0, 200))}`;
	} else {
		ok = !stdout.includes("dtc:")
			&& maskBitOk(stdout, testCase.expectDtc)
			&& stdout.includes("ANTITAMPER_DONE");
		detail = `stdout=${JSON.stringify(stdout.slice(0, 300))}`;
	}
	if (ok) {
		passed++;
		console.log(`PASS ${testCase.name}`);
	} else {
		failures.push(testCase.name);
		console.log(`FAIL ${testCase.name}\n     ${detail}`);
	}
}

{
	const standaloneHeader = "-- SK AntiTamper (standalone)\n";
	const cleanSrc = [MOCK, standaloneHeader + ANTITAMPER, `print("ANTITAMPER_DONE")`].join("\n");
	const clean = await runLuau(cleanSrc, 8000);
	const cleanOk = clean.code === 0
		&& clean.stdout.includes("ok 53")
		&& !clean.stdout.includes("dtc:")
		&& !clean.stdout.includes("Don't supported your using executor");
	if (cleanOk) { passed++; console.log("PASS standalone: clean mock prints the PASS line"); }
	else { failures.push("standalone clean"); console.log(`FAIL standalone clean\n     exit=${clean.code} stdout=${JSON.stringify(clean.stdout.slice(0, 300))}`); }

	const poisonSrc = [MOCK, `version = nil\nio = {}`, standaloneHeader + ANTITAMPER, `print("ANTITAMPER_DONE")`].join("\n");
	const poison = await runLuau(poisonSrc, 8000);
	const poisonOk = /dtc: \d{6}\b/.test(poison.stdout) && !poison.stdout.includes("ok 53")
		&& !poison.stdout.includes("Don't supported your using executor");
	if (poisonOk) { passed++; console.log("PASS standalone: poisoned mock prints dtc, no PASS line"); }
	else { failures.push("standalone poison"); console.log(`FAIL standalone poison\n     stdout=${JSON.stringify(poison.stdout.slice(0, 300))}`); }
}

{
	const NOTICE = "Don't supported your using executor";
	const noticeCount = (s) => s.split(NOTICE).length - 1;
	const twoPoison = `getgenv().__sandbox = true\nEnum.Material.Wood.Name = "Timber"`;
	const threePoison = twoPoison + `\ngetgenv().wait = task.wait`;

	const three = await runLuau(attestSource({ poison: threePoison }), 8000);
	const threeOk = three.code === 0 && noticeCount(three.stdout) === 1
		&& !three.stdout.includes("dtc:") && three.stdout.includes("ANTITAMPER_DONE");
	if (threeOk) { passed++; console.log("PASS analysis notice: 3 failures print the notice once"); }
	else { failures.push("analysis notice 3 failures"); console.log(`FAIL analysis notice 3 failures\n     exit=${three.code} stdout=${JSON.stringify(three.stdout.slice(0, 300))}`); }

	const two = await runLuau(attestSource({ poison: twoPoison }), 8000);
	const twoOk = two.code === 0 && noticeCount(two.stdout) === 0
		&& !two.stdout.includes("dtc:") && two.stdout.includes("ANTITAMPER_DONE");
	if (twoOk) { passed++; console.log("PASS analysis notice: 2 failures stay opaque, no notice"); }
	else { failures.push("analysis notice 2 failures"); console.log(`FAIL analysis notice 2 failures\n     exit=${two.code} stdout=${JSON.stringify(two.stdout.slice(0, 300))}`); }

	const silent = await runLuau(attestSource({ poison: threePoison, sinkExtra: ", silent = true" }), 8000);
	const silentOk = silent.code === 0 && noticeCount(silent.stdout) === 1
		&& !silent.stdout.includes("dtc:") && silent.stdout.includes("ANTITAMPER_DONE");
	if (silentOk) { passed++; console.log("PASS analysis notice: silent mode still prints the notice, no dtc"); }
	else { failures.push("analysis notice silent"); console.log(`FAIL analysis notice silent\n     exit=${silent.code} stdout=${JSON.stringify(silent.stdout.slice(0, 300))}`); }

	const guardianSrc = [
		MOCK,
		`_mzq4x8kv2n = { stamp = "attest-test-stamp" }`,
		`if type(getgenv) == "function" then getgenv()._mzq4x8kv2n = _mzq4x8kv2n end`,
		ANTITAMPER,
		`local _a = _mzq4x8kv2n.guardian.bypass`,
		`local _b = _mzq4x8kv2n.guardian.disable`,
		`print("ANTITAMPER_DONE")`,
	].join("\n");
	const guardian = await runLuau(guardianSrc, 8000);
	const guardianOk = guardian.code === 0 && noticeCount(guardian.stdout) === 1
		&& guardian.stdout.includes("ANTITAMPER_DONE");
	if (guardianOk) { passed++; console.log("PASS analysis notice: guardian honeypot prints the notice once"); }
	else { failures.push("analysis notice guardian"); console.log(`FAIL analysis notice guardian\n     exit=${guardian.code} stdout=${JSON.stringify(guardian.stdout.slice(0, 300))}`); }
}

console.log(`\n${passed}/${CASES.length + 6} antitamper cases passed`);
process.exit(failures.length ? 1 : 0);
