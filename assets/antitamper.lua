local failures = {}
local passed = 0

local checkResults = {}

local checkNames = {}

local function fail(message)
    local text = tostring(message)
    local h = 5381
    for i = 1, #text do
        h = (h * 33 + string.byte(text, i)) % 2147483647
    end
    error(tostring(100000 + (h % 900000)), 0)
end

local probeTag = (function()
    local ok, guid = pcall(function()
        return game:GetService("HttpService"):GenerateGUID(false)
    end)
    if ok and type(guid) == "string" and #guid >= 8 then
        return (guid:gsub("-", ""):lower())
    end
    local t = 0
    pcall(function() t = os.clock() end)
    return string.format("%x", math.floor(t * 1000000) % 4294967296)
end)()

local function expect(condition, message)
    if not condition then
        fail(message)
    end
end

local function exact(label, actual, expected)
    if actual ~= expected then
        fail(string.format("%s %.17g %.17g", label, expected, actual))
    end
end

local function exactUDim2(label, actual, xScale, xOffset, yScale, yOffset)
    exact(label .. ".X.Scale", actual.X.Scale, xScale)
    exact(label .. ".X.Offset", actual.X.Offset, xOffset)
    exact(label .. ".Y.Scale", actual.Y.Scale, yScale)
    exact(label .. ".Y.Offset", actual.Y.Offset, yOffset)
end

local function exactVector2(label, actual, x, y)
    exact(label .. ".X", actual.X, x)
    exact(label .. ".Y", actual.Y, y)
end

local function approx(label, actual, expected)
    if math.abs(actual - expected) > 1e-6 then
        fail(string.format("%s %.17g %.17g", label, expected, actual))
    end
end

local function approxUDim2(label, actual, xScale, xOffset, yScale, yOffset)
    approx(label .. ".X.Scale", actual.X.Scale, xScale)
    approx(label .. ".X.Offset", actual.X.Offset, xOffset)
    approx(label .. ".Y.Scale", actual.Y.Scale, yScale)
    approx(label .. ".Y.Offset", actual.Y.Offset, yOffset)
end

local function approxVector2(label, actual, x, y)
    approx(label .. ".X", actual.X, x)
    approx(label .. ".Y", actual.Y, y)
end

local checkRolling = 5381
local CHECK_ROLLING_ALL_PASS = 828706662

local atYieldClock = nil
local atYieldWait = nil
local atYieldLast = 0
pcall(function()
    if type(os) == "table" and type(os.clock) == "function" then
        atYieldClock = os.clock
        atYieldLast = os.clock()
    end
    if type(task) == "table" and type(task.wait) == "function" then
        atYieldWait = task.wait
    end
end)
local function atYield()
    if atYieldClock == nil or atYieldWait == nil then
        return
    end
    local okNow, now = pcall(atYieldClock)
    if not okNow or type(now) ~= "number" then
        return
    end
    if now - atYieldLast >= 0.064 then
        atYieldLast = now
        pcall(atYieldWait)
        local okAfter, after = pcall(atYieldClock)
        if okAfter and type(after) == "number" then
            atYieldLast = after
        end
    end
end

local function check(name, callback)
    local ok, result = xpcall(callback, function(message)
        return tostring(message)
    end)

    checkResults[#checkResults + 1] = ok
    checkNames[#checkNames + 1] = name
    checkRolling = (checkRolling * 33 + #checkResults * 2 + (ok and 1 or 0)) % 2147483647
    if ok then
        passed += 1
    else
        table.insert(failures, name .. ": " .. result)
    end
    atYield()
end

local FAMILY_CLASS = {
    k7q2 = "h",
    k9x4 = "h",
}

local SOFT_DELTA_CHECKS = {
    ["c28"] = true,
}

local CANARY_LINE_DISTANCE = 12
local function canarySiteA()
    error(probeTag .. "a", 1)
end

local function canarySiteB()
    error(probeTag .. "b", 1)
end
local function canaryLineOf(fn)
    local ok, err = pcall(fn)
    if ok or type(err) ~= "string" then
        return nil
    end
    local line = string.match(err, ":(%d+):")
    return line and tonumber(line) or nil
end
local function canaryOk()
    local a = canaryLineOf(canarySiteA)
    local b = canaryLineOf(canarySiteB)
    if a == nil or b == nil then
        return nil
    end
    if a == b then

        return nil
    end

    return b > a
end

local function nativeShapeOk(fn, expectedName)
    if type(fn) ~= "function" then
        return false
    end
    local ok, source, line, name = pcall(debug.info, fn, "sln")
    if not ok then
        return false
    end
    return source == "[C]" and line == -1 and type(name) == "string"
        and string.lower(name) == string.lower(expectedName)
end

local function checkCMetadata(label, callback, expectedName)
    local source, line, name, argumentCount, isVariadic, identity = debug.info(callback, "slnaf")
    expect(source == "[C]", label .. "m1" .. tostring(source))
    expect(line == -1, label .. "m2" .. tostring(line))

    expect(
        type(name) == "string" and string.lower(name) == string.lower(expectedName),
        label .. "m3" .. tostring(name)
    )
    expect(argumentCount == 0, label .. "m4" .. tostring(argumentCount))
    expect(isVariadic == true, label .. "m5")
    expect(rawequal(identity, callback), label .. "m6")
end

check("c01", function()
    expect(type(game) == "userdata", "m7")
    expect(type(workspace) == "userdata", "m8")
    expect(rawequal(game:GetService("Workspace"), workspace), "m9")
    expect(type(Instance) == "table" and type(Instance.new) == "function", "m10")
    expect(type(task) == "table", "m11")
    expect(type(buffer) == "table", "m12")
    expect(type(debug) == "table" and type(debug.info) == "function", "m13")
end)

check("c02", function()
    for _, callback in {
        assert, error, getmetatable, ipairs, next, pairs, pcall, rawequal, rawget, rawset, select, setmetatable,
        tonumber, tostring, type, typeof, xpcall,
    } do
        expect(type(callback) == "function", "m14")
    end
    for _, name in { "create", "pack", "unpack", "move", "freeze", "isfrozen", "clear", "clone" } do
        expect(type(table[name]) == "function", "table." .. name .. "m15")
    end
    for _, name in { "byte", "char", "find", "format", "gmatch", "gsub", "len", "lower", "match", "rep", "reverse", "sub", "upper" } do
        expect(type(string[name]) == "function", "string." .. name .. "m16")
    end
    for _, name in { "band", "bnot", "bor", "bxor", "lshift", "rshift", "arshift", "extract", "replace" } do
        expect(type(bit32[name]) == "function", "bit32." .. name .. "m17")
    end

    local protected, first, second, third = pcall(function()
        return 17, nil, 29
    end)
    expect(protected and first == 17 and second == nil and third == 29, "m18")
    local xprotected, transformed = xpcall(function()
        error(probeTag, 0)
    end, function(message)
        return "caught:" .. tostring(message)
    end)
    expect(not xprotected and transformed == "caught:" .. probeTag, "m19")

    local packed = table.pack("a", nil, "c")
    expect(packed.n == 3 and packed[1] == "a" and packed[2] == nil and packed[3] == "c", "m20")
    local created = table.create(3, 7)
    expect(#created == 3 and created[1] == 7 and created[3] == 7, "m21")
    expect(not pcall(table.create, -1), "m22")
    local frozen = table.freeze({ marker = true })
    expect(table.isfrozen(frozen), "m23")
    expect(not pcall(function()
        frozen.marker = false
    end), "m24")

    local substituted, replacements = string.gsub("u-v-w", "[uvw]", { u = "1", v = "2", w = "3" })
    expect(substituted == "1-2-3" and replacements == 3, "m25")
    expect(bit32.bxor(0x12345678, 0xFFFFFFFF) == 0xEDCBA987, "m26")
    expect(rawequal(string.byte, ("A").byte), "m27")
    expect(tostring({}) ~= tostring({}), "m28")

    local batteryFails = 0
    local function batterySection(fn)
        if not pcall(fn) then
            batteryFails += 1
        end
    end

    batterySection(function()
    local mmHits = { eq = 0, index = 0, newindex = 0 }
    local mmMt = {
        __eq = function(a, b) mmHits.eq += 1 return a.v == b.v end,
        __lt = function(a, b) return a.v < b.v end,
        __le = function(a, b) return a.v <= b.v end,
        __len = function() return 42 end,
        __call = function(self, x) return self.v + x end,
        __concat = function(a, b) return tostring(a.v) .. "|" .. tostring(b) end,
        __unm = function(a) return -a.v end,
        __add = function(a, b) return a.v + b end,
        __tostring = function(a) return "V" .. a.v end,
    }
    local mmA = setmetatable({ v = 3 }, mmMt)
    local mmB = setmetatable({ v = 3 }, mmMt)
    local mmC = setmetatable({ v = 5 }, mmMt)
    expect(mmA == mmB and mmHits.eq == 1, "m29")
    expect(mmA < mmC and mmA <= mmB and not (mmC < mmA), "m30")
    expect(#mmA == 42, "m31")
    expect(mmA(4) == 7, "m32")
    expect((mmA .. "x") == "3|x", "m33")
    expect(-mmA == -3 and mmA + 2 == 5, "m34")
    expect(tostring(mmA) == "V3", "m35")
    local proxyMt = {
        __index = function(_, k) mmHits.index += 1 return "idx:" .. k end,
        __newindex = function(t, k, v) mmHits.newindex += 1 rawset(t, k, v) end,
    }
    local proxy = setmetatable({}, proxyMt)
    expect(proxy.missing == "idx:missing" and mmHits.index == 1, "m36")
    proxy.stored = 9
    expect(mmHits.newindex == 1 and rawget(proxy, "stored") == 9, "m37")
    expect(rawget(proxy, "missing") == nil and mmHits.index == 1, "m38")
    rawset(proxy, "direct", 1)
    expect(mmHits.newindex == 1 and proxy.direct == 1, "m39")
    local locked = setmetatable({}, { __metatable = "locked" })
    expect(getmetatable(locked) == "locked", "m40")
    expect(not pcall(setmetatable, locked, {}), "m41")
    end)

    batterySection(function()
    local cloneSrc = setmetatable({ nested = { 1 } }, proxyMt)
    local cloned = table.clone(cloneSrc)
    expect(rawequal(cloned.nested, cloneSrc.nested), "m42")
    expect(rawequal(getmetatable(cloned), proxyMt), "m43")
    local moved = { 1, 2, 3, 4 }
    table.move(moved, 2, 4, 1)
    expect(table.concat(moved, ",") == "2,3,4,4", "m44")
    local cleared = setmetatable({ 1, 2 }, proxyMt)
    table.clear(cleared)
    expect(#cleared == 0 and rawequal(getmetatable(cleared), proxyMt), "m45")
    expect(table.find({ 10, 20, 30, 20 }, 20) == 2, "m46")
    expect(table.find({ 10, 20 }, 99) == nil, "m47")
    end)

    batterySection(function()
    expect(type(utf8) == "table" and type(utf8.len) == "function", "m48")
    expect(utf8.len("héllo") == 5, "m49")
    expect(utf8.codepoint("é") == 233, "m50")
    expect(utf8.char(0x3042) == "あ", "m51")
    expect(utf8.offset("aé b", 3) == 4, "m52")
    local badLen, badPos = utf8.len(string.char(97, 255, 98))
    expect(badLen == nil and badPos == 2, "m53")
    local codeSum = 0
    for _, code in utf8.codes("aé") do
        codeSum += code
    end
    expect(codeSum == 330, "m54")
    end)

    expect(batteryFails < 2, "m55" .. batteryFails)
end)

check("c03", function()
    checkCMetadata("UDim2.new", UDim2.new, "new")
    checkCMetadata("Instance.new", Instance.new, "new")
    checkCMetadata("Random.new", Random.new, "new")
end)

check("c04", function()
    expect(type(getfenv) == "function", "m56")
    expect(type(setfenv) == "function", "m57")
    local globalEnvironment = getfenv(UDim2.new)
    expect(type(globalEnvironment) == "table", "m58")

    local changedC = pcall(setfenv, UDim2.new, {})
    expect(not changedC, "m59")

    local function localClosure()
        return true
    end
    local privateEnvironment = { marker = "private" }
    setfenv(localClosure, privateEnvironment)
    expect(rawequal(getfenv(localClosure), privateEnvironment), "m60")

    local nativeEnv = getfenv(print)
    local envAnomalies = 0
    for _, fn in { print, pcall, xpcall, type, tostring, string.byte, string.char,
        table.concat, table.insert, math.floor, math.abs, bit32.bxor, debug.info } do
        local fnEnv = getfenv(fn)
        if not rawequal(fnEnv, nativeEnv) then
            envAnomalies += 1
        end
        if pcall(setfenv, fn, {}) then
            envAnomalies += 1
        elseif not rawequal(getfenv(fn), fnEnv) then
            envAnomalies += 1
        end
    end
    expect(envAnomalies < 2, "m61" .. envAnomalies)
end)

check("c05", function()
    local environment = if type(getgenv) == "function" then getgenv() else getfenv(0)
    local rawMetatable = rawget(environment, "getrawmetatable")
    if type(rawMetatable) ~= "function" then
        return
    end

    local okMt, metatable = pcall(rawMetatable, game)
    if not okMt or type(metatable) ~= "table" then
        return
    end
    if type(metatable.__index) == "function" then
        local okIdx, indexed = pcall(metatable.__index, game, "Workspace")
        if okIdx then
            expect(rawequal(indexed, workspace), "m62")
        end
    end

    local isCClosure = rawget(environment, "iscclosure")
    if type(isCClosure) == "function" then
        local okC1, c1 = pcall(isCClosure, metatable.__index)
        if okC1 then
            expect(c1, "m63")
        end
        local okC2, c2 = pcall(isCClosure, metatable.__namecall)
        if okC2 then
            expect(c2, "m64")
        end
    end

    local getScriptClosure = rawget(environment, "getscriptclosure")
    if type(getScriptClosure) == "function" then
        local scriptObject = Instance.new("LocalScript")
        local okClosure, result = pcall(getScriptClosure, scriptObject)
        scriptObject:Destroy()
        if okClosure then
            expect(result == nil, "m65")
        end
    end
end)

check("c06", function()
    local environment = if type(getgenv) == "function" then getgenv() else getfenv(0)
    local legacyWait = rawget(environment, "wait")
    local legacySpawn = rawget(environment, "spawn")
    local legacyDelay = rawget(environment, "delay")
    local legacyDefer = rawget(environment, "defer")

    if legacyWait ~= nil then
        expect(type(legacyWait) == "function", "m66")
        expect(not rawequal(legacyWait, task.wait), "m67")
    end
    if legacySpawn ~= nil then
        expect(type(legacySpawn) == "function", "m68")
        expect(not rawequal(legacySpawn, task.spawn), "m69")
    end
    if legacyDelay ~= nil then
        expect(type(legacyDelay) == "function", "m70")
        expect(not rawequal(legacyDelay, task.delay), "m71")
    end

    if legacyDefer ~= nil then
        expect(type(legacyDefer) == "function", "m72")
        expect(not rawequal(legacyDefer, task.defer), "m73")
    end
end)

check("c07", function()
    checkCMetadata("task.spawn", task.spawn, "spawn")
    checkCMetadata("task.defer", task.defer, "defer")
    checkCMetadata("task.delay", task.delay, "delay")
    checkCMetadata("task.wait", task.wait, "wait")
    checkCMetadata("task.cancel", task.cancel, "cancel")
end)

check("c08", function()
    for _, name in {
        "create", "fromstring", "tostring", "len", "readu8", "readu16", "readi16", "readi32", "readu32",
        "readf32", "readf64", "readstring", "writeu8", "writeu16", "writei16", "writei32", "writeu32",
        "writef32", "writef64", "writestring", "fill", "copy",
    } do
        expect(type(buffer[name]) == "function", "buffer." .. name .. "m74")
    end

    for _, name in { "close", "isyieldable", "running", "status", "create", "resume", "yield" } do
        expect(type(coroutine[name]) == "function", "coroutine." .. name .. "m75")
    end

    local bytes = buffer.create(40)
    buffer.writeu8(bytes, 0, 0xFE)
    buffer.writeu16(bytes, 1, 0xBEEF)
    buffer.writei16(bytes, 3, -1234)
    buffer.writei32(bytes, 5, -123456789)
    buffer.writeu32(bytes, 9, 0x89ABCDEF)
    buffer.writef32(bytes, 13, 1.5)
    buffer.writef64(bytes, 17, math.pi)
    buffer.writestring(bytes, 25, "LPH}")
    expect(buffer.len(bytes) == 40, "m76")
    expect(buffer.readu8(bytes, 0) == 0xFE, "m77")
    expect(buffer.readu16(bytes, 1) == 0xBEEF, "m78")
    expect(buffer.readi16(bytes, 3) == -1234, "m79")
    expect(buffer.readi32(bytes, 5) == -123456789, "m80")
    expect(buffer.readu32(bytes, 9) == 0x89ABCDEF, "m81")
    exact("m82", buffer.readf32(bytes, 13), 1.5)
    exact("m83", buffer.readf64(bytes, 17), math.pi)
    expect(buffer.readstring(bytes, 25, 4) == "LPH}", "m84")

    local source = buffer.fromstring("LPH}")
    local destination = buffer.create(4)
    buffer.copy(destination, 0, source, 0, 4)
    expect(buffer.tostring(destination) == "LPH}", "m85")
    buffer.fill(destination, 0, string.byte("A"), 4)
    expect(buffer.tostring(destination) == "AAAA", "m86")
end)

check("c09", function()
    expect(type(vector) == "table" and type(vector.create) == "function", "m87")
    local nativeVector = vector.create(1.25, -2.5, 3.75)
    expect(typeof(nativeVector) == "Vector3", "m88")
    exact("vector.x", nativeVector.x, 1.25)
    exact("vector.y", nativeVector.y, -2.5)
    exact("vector.z", nativeVector.z, 3.75)

    local vector2Value = Vector2.new(3, 4)
    local vector3Value = Vector3.new(1, 2, 3)
    exact("m89", vector2Value.Magnitude, 5)
    exactVector2("m90", vector2Value + Vector2.new(2, -1), 5, 3)
    expect(vector3Value.X == 1 and vector3Value.Y == 2 and vector3Value.Z == 3, "m91")

    local dotA = Vector3.new(1, 2, 3)
    local dotB = Vector3.new(4, 5, 6)
    exact("m92", dotA:Dot(dotB), 32)
    local cross = dotA:Cross(dotB)
    expect(cross.X == -3 and cross.Y == 6 and cross.Z == -3, "m93")

    local red = Color3.fromRGB(255, 0, 0)
    expect(red.R == 1 and red.G == 0 and red.B == 0, "m94")
    local color = Color3.new(0.5, 0.6, 0.7)
    approx("m95", color.R, 0.5)
    approx("m96", color.G, 0.6)
    approx("m97", color.B, 0.7)

    local cframe = CFrame.new(1, 2, 3)
    expect(cframe.Position.X == 1 and cframe.Position.Y == 2 and cframe.Position.Z == 3, "m98")
    local identityFrame = cframe * cframe:Inverse()
    approx("m99", identityFrame.Position.X, 0)
    approx("m100", identityFrame.Position.Y, 0)
    approx("m101", identityFrame.Position.Z, 0)

    local ray = Ray.new(Vector3.new(0, 0, 0), Vector3.new(1, 0, 0))
    expect(ray.Origin.X == 0 and ray.Origin.Y == 0 and ray.Direction.X == 1, "m102")
end)

check("c10", function()
    local random = Random.new(1515359100)
    local expected = {
        763,
        0.52705833430898807,
        0.44671507908619318,
        397,
        847,
        0.61786750792918488,
        788,
        81,
        0.37417195152223198,
        1008,
    }
    local actual = {
        random:NextInteger(532, 1117),
        random:NextNumber(),
        random:NextNumber(),
        random:NextInteger(299, 786),
        random:NextInteger(784, 1062),
        random:NextNumber(),
        random:NextInteger(695, 1094),
        random:NextInteger(30, 107),
        random:NextNumber(),
        random:NextInteger(999, 1013),
    }
    for index, expectedValue in expected do
        exact("Random[" .. index .. "]", actual[index], expectedValue)
    end

    local clone = random:Clone()
    exact("m103", clone:NextInteger(-1000000, 1000000), random:NextInteger(-1000000, 1000000))
    exact("m104", clone:NextNumber(), random:NextNumber())

    local extremeA = Random.new(1961185056763816)
    local extremeB = Random.new(1961185056763816)
    local negA = extremeA:NextInteger(-3228070226665390, -3228070225677651)
    local negB = extremeB:NextInteger(-3228070226665390, -3228070225677651)
    exact("m105", negA, negB)
    expect(
        negA >= -3228070226665390 and negA <= -3228070225677651,
        "m106"
    )
    local posA = extremeA:NextInteger(3853901737229939, 3853901737834669)
    local posB = extremeB:NextInteger(3853901737229939, 3853901737834669)
    exact("m107", posA, posB)
    expect(
        posA >= 3853901737229939 and posA <= 3853901737834669,
        "m108"
    )
    local rangedA = extremeA:NextNumber(-5750, 5038)
    local rangedB = extremeB:NextNumber(-5750, 5038)
    exact("m109", rangedA, rangedB)
    expect(rangedA >= -5750 and rangedA <= 5038, "m110")
    if type(string.pack) == "function" and type(string.unpack) == "function" then
        local packed = string.pack("<d", rangedA)
        expect(#packed == 8, "m111")
        local lo, hi = string.unpack("<I4I4", packed)
        expect(
            type(lo) == "number" and type(hi) == "number",
            "m112"
        )
        exact(
            "m113",
            string.unpack("<d", string.pack("<I4I4", lo, hi)),
            rangedA
        )
    end
end)

check("c11", function()
    local event = Instance.new("BindableEvent")
    local first = event.Event
    local second = event.Event
    expect(first == second, "m114")
    expect(not rawequal(first, second), "m115")
    expect(typeof(first) == "RBXScriptSignal", "m116")

    local connection = first:Connect(function() end)
    expect(connection.Connected == true, "m117")
    local missingSelf = pcall(connection.Disconnect)
    expect(not missingSelf, "m118")
    expect(connection.Connected == true, "m119")
    connection:Disconnect()
    expect(connection.Connected == false, "m120")
    connection:Disconnect()
    event:Destroy()

    local signalPart = Instance.new("Part")
    local propertySignal = signalPart:GetPropertyChangedSignal("Name")
    expect(typeof(propertySignal) == "RBXScriptSignal", "m121")
    signalPart:Destroy()
end)

check("c12", function()
    local runService = game:GetService("RunService")
    checkCMetadata("RunService.IsStudio", runService.IsStudio, "IsStudio")
    checkCMetadata("RunService.IsClient", runService.IsClient, "IsClient")
    checkCMetadata("RunService.IsServer", runService.IsServer, "IsServer")
    local isStudio = runService:IsStudio()
    local isClient = runService:IsClient()
    local isServer = runService:IsServer()
    expect(type(isStudio) == "boolean", "m122")
    expect(type(isClient) == "boolean", "m123")
    expect(type(isServer) == "boolean", "m124")
    expect(not (isClient and isServer), "m125")
    expect(not pcall(runService.IsStudio), "m126")
    expect(not pcall(runService.IsClient), "m127")
    expect(not pcall(runService.IsServer), "m128")
end)

check("c13", function()
    local enumType = Enum.HumanoidStateType
    checkCMetadata("EnumType.FromName", enumType.FromName, "FromName")
    checkCMetadata("EnumType.FromValue", enumType.FromValue, "FromValue")
    expect(not rawequal(enumType.FromName, enumType.FromName), "m129")
    expect(not rawequal(enumType.FromValue, enumType.FromValue), "m130")
    expect(enumType:FromName("X") == nil, "m131")
    expect(enumType:FromValue(0) == Enum.HumanoidStateType.FallingDown, "m132")
    expect(typeof(Enum.HumanoidStateType.FallingDown) == "EnumItem", "m133")
    expect(not pcall(enumType.FromName), "m134")
    expect(not pcall(enumType.FromValue), "m135")
end)

check("c14", function()
    local folder = Instance.new("Folder")
    checkCMetadata("Instance.IsA", folder.IsA, "IsA")
    checkCMetadata("Instance.Destroy", folder.Destroy, "Destroy")
    checkCMetadata("Instance.GetChildren", folder.GetChildren, "GetChildren")
    checkCMetadata("DataModel.GetService", game.GetService, "GetService")
    folder.Name = probeTag
    expect(folder:IsA("Folder"), "m136")
    expect(folder:IsA("Instance"), "m137")
    expect(not folder:IsA("Part"), "m138")
    folder:SetAttribute(probeTag .. "m", 17)

    folder:SetAttribute(probeTag .. "p", -7178851930551460)
    expect(
        folder:GetAttribute(probeTag .. "p") == -7178851930551460,
        "m139"
    )
    local gaOk, gaTable = pcall(function()
        return folder:GetAttributes()
    end)
    if gaOk and type(gaTable) == "table" then
        expect(
            gaTable[probeTag .. "p"] == -7178851930551460,
            "m140"
        )
    end
    local clone = folder:Clone()
    expect(not rawequal(clone, folder), "m141")
    expect(clone.ClassName == "Folder", "m142")
    expect(clone.Name == probeTag, "m143")
    expect(clone.Parent == nil, "m144")
    expect(clone:GetAttribute(probeTag .. "m") == 17, "m145")
    clone:Destroy()
    folder:Destroy()
    expect(folder.Parent == nil, "m146")
    expect(folder.Name == probeTag, "m147")
    expect(folder:GetAttribute(probeTag .. "m") == 17, "m148")
    expect(#folder:GetChildren() == 0, "m149")
end)

check("c15", function()
    local holder = Instance.new("ScreenGui")
    holder.Name = probeTag
    holder.Parent = game:GetService("StarterGui")
    local frame = Instance.new("Frame")
    frame.Size = UDim2.fromOffset(100, 100)
    frame.Parent = holder
    local path = Instance.new("Path2D")
    path.Parent = frame
    local zero = UDim2.new()

    local ok, result = pcall(function()
        path:SetControlPoints({
            Path2DControlPoint.new(UDim2.new(0.125, -5, 0, -2), UDim2.new(0, 4, 0, 7), zero),
            Path2DControlPoint.new(UDim2.new(0, -9, 0.1875, 1), zero, UDim2.new(0, 7, 0, 6)),
            Path2DControlPoint.new(UDim2.new(0, 3, 0.25, -8), UDim2.new(0, 4, 0, -2), zero),
            Path2DControlPoint.new(UDim2.new(0, 0, 0, -1), UDim2.new(0, 5, 0, -7), zero),
            Path2DControlPoint.new(UDim2.new(0, -3, 0.25, -6), zero, zero),
        })
        return {
            length = path:GetLength(),
            tangent = path:GetTangentOnCurve(0.699999988079071),
            arcPositionA = path:GetPositionOnCurveArcLength(0.7142857313156128),
            arcPositionB = path:GetPositionOnCurveArcLength(0.8888888955116272),
            arcTangentA = path:GetTangentOnCurveArcLength(0.8666666746139526),
            arcTangentB = path:GetTangentOnCurveArcLength(0.6153846383094788),
            endpoint = path:GetPositionOnCurveArcLength(1),
        }
    end)

    holder:Destroy()
    expect(ok, result)
    approx("m150", result.length, 86.37268829345703)
    approxVector2("m151", result.tangent, -7.19999885559082, 1.1999969482421875)
    approxUDim2("m152", result.arcPositionA, 0.030102645978331566, 0, -0.01087619736790657, 0)
    approxUDim2("m153", result.arcPositionB, -0.015763826668262482, 0, 0.09509218484163284, 0)
    approxVector2("m154", result.arcTangentA, -3, 20)
    approxVector2("m155", result.arcTangentB, 0.8667373657226563, -35.676513671875)
    approxUDim2("m156", result.endpoint, 0.07500000298023224, 0, -0.019999999552965164, 0)
end)

local function deepEqual(a, b)
    if rawequal(a, b) then
        return true
    end
    if type(a) ~= "table" or type(b) ~= "table" then
        return false
    end
    for key, value in pairs(a) do
        if not deepEqual(value, b[key]) then
            return false
        end
    end
    for key in pairs(b) do
        if a[key] == nil then
            return false
        end
    end
    return true
end

check("c16", function()

    checkCMetadata("print", print, "print")
    checkCMetadata("warn", warn, "warn")
    checkCMetadata("error", error, "error")
    checkCMetadata("pcall", pcall, "pcall")
    checkCMetadata("xpcall", xpcall, "xpcall")
    checkCMetadata("tostring", tostring, "tostring")
    checkCMetadata("tonumber", tonumber, "tonumber")
    checkCMetadata("type", type, "type")
    checkCMetadata("typeof", typeof, "typeof")
    checkCMetadata("select", select, "select")
    checkCMetadata("next", next, "next")
    checkCMetadata("pairs", pairs, "pairs")
    checkCMetadata("ipairs", ipairs, "ipairs")
    checkCMetadata("assert", assert, "assert")
    checkCMetadata("rawget", rawget, "rawget")
    checkCMetadata("rawset", rawset, "rawset")
    checkCMetadata("rawequal", rawequal, "rawequal")
    checkCMetadata("getmetatable", getmetatable, "getmetatable")
    checkCMetadata("setmetatable", setmetatable, "setmetatable")
    checkCMetadata("getfenv", getfenv, "getfenv")
    checkCMetadata("setfenv", setfenv, "setfenv")
    checkCMetadata("debug.info", debug.info, "info")
    checkCMetadata("debug.traceback", debug.traceback, "traceback")
    checkCMetadata("string.byte", string.byte, "byte")
    checkCMetadata("string.char", string.char, "char")
    checkCMetadata("string.sub", string.sub, "sub")
    checkCMetadata("string.format", string.format, "format")
    checkCMetadata("table.insert", table.insert, "insert")
    checkCMetadata("table.concat", table.concat, "concat")
    checkCMetadata("game.HttpGet", game.HttpGet, "HttpGet")
    if type(table.isfrozen) == "function" then
        expect(
            table.isfrozen(string)
                and table.isfrozen(table)
                and table.isfrozen(math)
                and table.isfrozen(bit32)
                and table.isfrozen(debug)
                and table.isfrozen(task),
            "m157"
        )
    end
end)

check("c17", function()

    local httpService = game:GetService("HttpService")
    local probe = { t = true, n = 17, s = probeTag, a = { 1, 2, 3 }, nested = { ok = false } }
    local roundtripped = httpService:JSONDecode(httpService:JSONEncode(probe))
    expect(deepEqual(probe, roundtripped), "m158")

    local guidA = httpService:GenerateGUID(false)
    local guidB = httpService:GenerateGUID(false)
    expect(type(guidA) == "string" and #guidA == 36, "m159")
    expect(
        guidA:sub(9, 9) == "-" and guidA:sub(14, 14) == "-" and guidA:sub(19, 19) == "-" and guidA:sub(24, 24) == "-",
        "m160"
    )
    expect(guidA ~= guidB, "m161")

    local okEncoding, encodingService = pcall(function()
        return game:GetService("EncodingService")
    end)
    if okEncoding and encodingService ~= nil then
        local restored = encodingService:DecompressBuffer(
            encodingService:CompressBuffer(buffer.fromstring("sk-antitamper-probe"), Enum.CompressionAlgorithm.Zstd),
            Enum.CompressionAlgorithm.Zstd
        )
        expect(
            typeof(restored) == "buffer" and buffer.tostring(restored) == "sk-antitamper-probe",
            "m162"
        )
    end

    local collectionService = game:GetService("CollectionService")
    local folder = Instance.new("Folder")
    collectionService:AddTag(folder, probeTag .. "t")
    expect(
        collectionService:HasTag(folder, probeTag .. "t"),
        "m163"
    )
    expect(folder:HasTag(probeTag .. "t"), "m164")
    local listed = false
    for _, tag in ipairs(folder:GetTags()) do
        if tag == probeTag .. "t" then
            listed = true
        end
    end
    expect(listed, "m165")
    collectionService:RemoveTag(folder, probeTag .. "t")
    expect(
        not collectionService:HasTag(folder, probeTag .. "t"),
        "m166"
    )
    expect(not folder:HasTag(probeTag .. "t"), "m167")
    folder:Destroy()
end)

check("c18", function()
    expect(game.ClassName == "DataModel", "m168")
    expect(workspace.ClassName == "Workspace", "m169")
    expect(workspace:GetFullName() == "Workspace", "m170")
    expect(rawequal(workspace.Parent, game), "m171")
    expect(rawequal(game:FindService("Players"), game:GetService("Players")), "m172")

    local players = game:GetService("Players")
    local localPlayer = players.LocalPlayer

    if localPlayer ~= nil then
        local membership = localPlayer.MembershipType
        expect(typeof(membership) == "EnumItem", "m173")
        expect(rawequal(membership.EnumType, Enum.MembershipType), "m174")
    end

    expect(typeof(game.Changed) == "RBXScriptSignal", "m175")
    expect(typeof(workspace.Changed) == "RBXScriptSignal", "m176")

    local gameId = game:GetDebugId()
    local workspaceId = workspace:GetDebugId()
    expect(type(gameId) == "string" and #gameId > 0, "m177")
    expect(type(workspaceId) == "string" and #workspaceId > 0, "m178")
    expect(gameId ~= workspaceId, "m179")

    local marketplace = game:GetService("MarketplaceService")
    expect(
        typeof(marketplace.PromptPremiumPurchase) == "function",
        "m180"
    )
end)

check("c19", function()

    local markerKeys = { "__sandbox", "__mock", "__wrapped", "__intercept", "__HOOKED__", "_real_env" }
    local environments = {}
    if type(getgenv) == "function" then
        local ok, genv = pcall(getgenv)
        if ok and type(genv) == "table" then
            environments[#environments + 1] = genv
        end
    end
    if type(_G) == "table" then
        environments[#environments + 1] = _G
    end
    local topEnvironment = getfenv(0)
    if type(topEnvironment) == "table" then
        environments[#environments + 1] = topEnvironment
    end
    for _, environment in ipairs(environments) do
        for _, key in ipairs(markerKeys) do
            expect(rawget(environment, key) == nil, "m181" .. key)
        end
    end
end)

check("c20", function()

    local sentinel = {}
    local ok, err = pcall(function()
        error(sentinel, 0)
    end)
    expect(not ok, "m182")
    expect(rawequal(err, sentinel), "m183")

    local plainOk, plainErr = pcall(function()
        error(probeTag, 0)
    end)
    expect(not plainOk, "m184")
    expect(plainErr == probeTag, "m185")

    local handlerValue
    local handledOk = xpcall(function()
        error(sentinel, 0)
    end, function(value)
        handlerValue = value
        return value
    end)
    expect(not handledOk, "m186")
    expect(rawequal(handlerValue, sentinel), "m187")
end)

check("c21", function()

    local created = pcall(Instance.new, probeTag .. "c")
    expect(not created, "m188")

    local serviceOk = pcall(function()
        return game:GetService(probeTag .. "s")
    end)
    expect(not serviceOk, "m189")

    local folder = Instance.new("Folder")
    local memberOk = pcall(function()
        return folder[probeTag .. "x"]
    end)
    expect(not memberOk, "m190")
    expect(folder:FindFirstChild(probeTag .. "f") == nil, "m191")

    local sound = Instance.new("Sound")
    local assignOk = pcall(function()
        sound.PlaybackLoudness = 100
    end)
    expect(not assignOk, "m192")

    folder:Destroy()
    sound:Destroy()
end)

check("c22", function()

    local registry = {
        { "Material", { "Plastic", "SmoothPlastic", "Wood" } },
        { "HumanoidStateType", { "FallingDown", "Running", "Dead" } },
        { "MembershipType", { "None", "BuildersClub", "Premium" } },
        { "KeyCode", { "Unknown", "Space", "A" } },
        { "ZIndexBehavior", { "Global", "Sibling" } },
    }
    local mismatches = {}
    local function note(detail)
        mismatches[#mismatches + 1] = detail
    end
    for _, entry in ipairs(registry) do
        local typeName, itemNames = entry[1], entry[2]
        local enumType = Enum[typeName]
        if enumType ~= nil then
            for _, itemName in ipairs(itemNames) do
                local item = enumType[itemName]
                if item ~= nil then
                    local sentinel = itemName == "Unknown"
                    if typeof(item) ~= "EnumItem" then
                        note(typeName .. "." .. itemName .. "m193")
                    end
                    if not sentinel and item.Name ~= itemName then
                        note(typeName .. "." .. itemName .. "m194")
                    end
                    if type(item.Value) ~= "number" then
                        note(typeName .. "." .. itemName .. "m195")
                    end
                    if not rawequal(item.EnumType, enumType) then
                        note(typeName .. "." .. itemName .. "m196")
                    end
                    if not sentinel and tostring(item) ~= "Enum." .. typeName .. "." .. itemName then
                        note(typeName .. "." .. itemName .. "m197")
                    end
                    if enumType:FromName(itemName) ~= item then
                        note(typeName .. "." .. itemName .. "m198")
                    end
                    if enumType:FromValue(item.Value) ~= item then
                        note(typeName .. "." .. itemName .. "m199")
                    end
                end
            end
        end
    end
    local material = Enum.Material
    if material ~= nil and material.Plastic ~= nil and material.Plastic.Value ~= 256 then
        note("m200")
    end
    if #mismatches >= 2 then
        fail("m201" .. #mismatches .. "): " .. table.concat(mismatches, "; "))
    end
end)

check("c23", function()

    local ok, provider = pcall(function()
        return game:GetService("AnimationClipProvider")
    end)
    if not ok or provider == nil then
        return
    end
    local statsOk, stats = pcall(function()
        return provider:GetMemStats()
    end)
    if not statsOk or stats == nil then
        return
    end
    expect(type(stats) == "table", "m202")
    local entries = 0
    for key, value in pairs(stats) do
        expect(type(key) == "string", "m203")
        expect(type(value) == "number", "m204")
        entries += 1
    end
    expect(entries > 0, "m205")
end)

check("c24", function()

    local ok, storage = pcall(function()
        return game:GetService("MemStorageService")
    end)
    if not ok or storage == nil then
        return
    end
    local probeNumber = math.pi * 12345.6789
    local probeText = tostring(probeNumber)
    local setOk = pcall(function()
        storage:SetItem("sk-antitamper-probe", probeText)
    end)
    if not setOk then
        return
    end
    local getOk, back = pcall(function()
        return storage:GetItem("sk-antitamper-probe")
    end)
    if not getOk then
        return
    end
    expect(back == probeText, "m206")
    expect(tonumber(back) == probeNumber, "m207")
end)

check("c25", function()

    local players = game:GetService("Players")
    local localPlayer = players.LocalPlayer
    if localPlayer == nil then
        return
    end
    local userId = localPlayer.UserId
    if type(userId) ~= "number" then
        return
    end
    local ok, data = pcall(function()
        return players:GetCharacterAppearanceInfoAsync(userId)
    end)
    if not ok or data == nil then
        return
    end
    expect(type(data) == "table", "m208")
    expect(type(data.assets) == "table", "m209")
    expect(type(data.bodyColors) == "table", "m210")
    expect(type(data.scales) == "table", "m211")
    for _, field in ipairs({ "bodyType", "head", "height", "proportion", "depth", "width" }) do
        expect(type(data.scales[field]) == "number", "m212" .. field .. "m213")
    end
    for _, field in ipairs({ "leftArmColorId", "torsoColorId", "rightArmColorId", "headColorId", "leftLegColorId", "rightLegColorId" }) do
        expect(type(data.bodyColors[field]) == "number", "m214" .. field .. "m215")
    end
    for _, asset in ipairs(data.assets) do
        expect(type(asset.id) == "number", "m216")
        expect(type(asset.name) == "string", "m217")
        expect(
            type(asset.assetType) == "table" and type(asset.assetType.name) == "string",
            "m218"
        )
    end
end)

check("c26", function()

    local ok, reflection = pcall(function()
        return game:GetService("ReflectionService")
    end)
    if not ok or reflection == nil then
        return
    end
    local function query(method, className)
        local callOk, result = pcall(function()
            if type(SecurityCapabilities) == "table" and type(SecurityCapabilities.fromCurrent) == "function" then
                return reflection[method](reflection, className, { Security = SecurityCapabilities.fromCurrent() })
            end
            return reflection[method](reflection, className)
        end)
        if not callOk then
            return nil
        end
        return result
    end
    local partProps = query("GetPropertiesOfClass", "Part")
    local folderProps = query("GetPropertiesOfClass", "Folder")
    local partMethods = query("GetMethodsOfClass", "Part")
    if partProps == nil or folderProps == nil or partMethods == nil then
        return
    end
    local function nameSet(list)
        expect(type(list) == "table", "m219")
        local set = {}
        for _, entry in ipairs(list) do
            expect(
                type(entry) == "table" and type(entry.Name) == "string",
                "m220"
            )
            set[entry.Name] = true
        end
        return set
    end
    local partPropSet = nameSet(partProps)
    local folderPropSet = nameSet(folderProps)
    local partMethodSet = nameSet(partMethods)
    expect(partPropSet.Name == true and partPropSet.Parent == true, "m221")
    expect(partPropSet.Anchored == true, "m222")
    expect(folderPropSet.Name == true and folderPropSet.Parent == true, "m223")
    expect(folderPropSet.Anchored == nil, "m224")
    expect(partMethodSet.Destroy == true and partMethodSet.Clone == true, "m225")
end)

check("c27", function()

    local failed = {}
    local function probe(label, reader, expectedType)
        local ok, value = pcall(reader)
        if not ok or typeof(value) ~= expectedType then
            failed[#failed + 1] = label
        end
    end
    local function service(name)
        local ok, svc = pcall(function()
            return game:GetService(name)
        end)
        if ok then
            return svc
        end
        return nil
    end
    local sound = service("SoundService")
    local lighting = service("Lighting")
    local players = service("Players")
    local http = service("HttpService")
    local runService = service("RunService")
    probe("SoundService.DistanceFactor", function() return sound.DistanceFactor end, "number")
    probe("SoundService.DopplerScale", function() return sound.DopplerScale end, "number")
    probe("Lighting.ClockTime", function() return lighting.ClockTime end, "number")
    probe("Lighting.Brightness", function() return lighting.Brightness end, "number")
    probe("Workspace.Gravity", function() return workspace.Gravity end, "number")
    probe("Workspace.DistributedGameTime", function() return workspace.DistributedGameTime end, "number")
    probe("Players.MaxPlayers", function() return players.MaxPlayers end, "number")
    probe("HttpService.HttpEnabled", function() return http.HttpEnabled end, "boolean")
    probe("RunService.Heartbeat", function() return runService.Heartbeat end, "RBXScriptSignal")
    probe("DataModel.PlaceId", function() return game.PlaceId end, "number")
    probe("DataModel.JobId", function() return game.JobId end, "string")
    probe("Part.Anchored", function() return Instance.new("Part").Anchored end, "boolean")
    if #failed >= 2 then
        fail("m226" .. table.concat(failed, ", "))
    end
end)

check("c28", function()

    local anomalies = {}
    local function probe(label, fn)
        local ok, res = pcall(fn)
        if not ok or not res then
            anomalies[#anomalies + 1] = label
        end
    end
    local function nativeLoose(fn, expectedName)

        if type(fn) ~= "function" then
            return false
        end
        local ok, source, line, name = pcall(debug.info, fn, "sln")
        if not ok then
            return false
        end
        return source == "[C]" and line == -1 and type(name) == "string"
            and string.lower(name) == string.lower(expectedName)
    end
    probe("version", function()
        if not nativeLoose(version, "version") then
            return false
        end
        local v = version()
        if type(v) ~= "string" then
            return false
        end
        return v:match("^%d+%.%d+%.%d+$") ~= nil or v:match("^%d+%.%d+%.%d+%.%d+$") ~= nil
    end)
    probe("tick", function()

        if not nativeLoose(tick, "tick") then
            return false
        end
        return type(tick()) == "number"
    end)
    probe("DateTime", function()

        if type(DateTime) ~= "table" or type(DateTime.fromUnixTimestamp) ~= "function" then
            return false
        end
        local dt = DateTime.fromUnixTimestamp(1234567890)
        if type(dt) ~= "userdata" or typeof(dt) ~= "DateTime" then
            return false
        end
        return type(dt.UnixTimestamp) == "number"
    end)
    probe("TweenInfo", function()
        if type(TweenInfo) ~= "table" or type(TweenInfo.new) ~= "function" then
            return false
        end
        local ti = TweenInfo.new(1.5, Enum.EasingStyle.Quad, Enum.EasingDirection.Out, 2, true, 0.25)
        if typeof(ti) ~= "TweenInfo" then
            return false
        end
        return ti.Time == 1.5 and ti.EasingStyle == Enum.EasingStyle.Quad
            and ti.EasingDirection == Enum.EasingDirection.Out and ti.RepeatCount == 2
            and ti.Reverses == true and ti.DelayTime == 0.25
    end)
    probe("Path2DControlPoint", function()
        if type(Path2DControlPoint) ~= "table" or type(Path2DControlPoint.new) ~= "function" then
            return false
        end
        local cp = Path2DControlPoint.new(UDim2.new(0.5, 10, 0.25, -4), UDim2.new(), UDim2.new())
        return typeof(cp) == "Path2DControlPoint" and typeof(cp.Position) == "UDim2"
    end)
    probe("BrickColor", function()
        if type(BrickColor) ~= "table" or type(BrickColor.new) ~= "function" then
            return false
        end
        return typeof(BrickColor.new("Bright red")) == "BrickColor"
    end)
    probe("m227", function()
        if type(os) ~= "table" then
            return false
        end
        return os.execute == nil and os.getenv == nil
    end)
    probe("m228", function()
        return io == nil
    end)

    probe("m229", function()
        if type(task) ~= "table" or type(task.defer) ~= "function" or type(task.cancel) ~= "function" then
            return false
        end
        local ran = false
        local thread = task.defer(function() ran = true end)
        if type(thread) ~= "thread" then
            return false
        end
        if coroutine.status(thread) ~= "suspended" then
            return false
        end
        task.cancel(thread)
        if coroutine.status(thread) ~= "dead" then
            return false
        end
        return ran == false
    end)

    probe("m230", function()
        local starterGui = game:GetService("StarterGui")
        if starterGui == nil then
            return false
        end
        local ok, value = pcall(function() return starterGui:GetCore("DevConsoleVisible") end)
        if not ok then
            return false
        end
        return type(value) == "boolean"
    end)

    probe("m231", function()
        local ok = pcall(function() return game[8] end)
        return not ok
    end)
    probe("m232", function()
        local ok = pcall(function() return Enum[59] end)
        return not ok
    end)

    do
        local nativeFails = 0
        local function nativeProbe(lib, field)
            local ok, res = pcall(function()
                if type(lib) ~= "table" then
                    return false
                end
                return nativeLoose(lib[field], field)
            end)
            if not ok or not res then
                nativeFails = nativeFails + 1
            end
        end
        local function probeLib(lib, fields)
            for i = 1, #fields do
                nativeProbe(lib, fields[i])
            end
        end
        probeLib(bit32, { "band", "bor", "bxor", "bnot", "lshift", "rshift", "arshift", "btest", "extract", "replace", "countlz", "countrz", "byteswap" })
        probeLib(buffer, { "create", "fromstring", "tostring", "len", "readu8", "readu16", "readi32", "readu32", "readf32", "readf64", "writeu8", "writeu16", "writeu32", "writef64", "readstring", "writestring", "copy", "fill" })
        probeLib(string, { "byte", "char", "sub", "len", "rep", "format", "find", "match", "gsub", "split", "lower", "upper", "reverse", "gmatch", "pack", "unpack", "packsize" })
        probeLib(table, { "concat", "insert", "remove", "sort", "unpack", "pack", "create", "clear", "freeze", "isfrozen", "clone", "move", "find" })
        probeLib(coroutine, { "create", "resume", "yield", "status", "wrap", "close", "isyieldable", "running" })

        probeLib(math, { "abs", "ceil", "floor", "sqrt", "sin", "cos", "min", "max", "clamp", "sign", "exp", "log", "random" })
        probeLib(os, { "clock", "time", "date", "difftime" })
        probeLib(utf8, { "char", "codepoint", "len", "offset", "codes" })
        probeLib(vector, { "create" })
        if nativeFails >= 2 then
            anomalies[#anomalies + 1] = "m233"
        end
    end

    do
        local sinkC = nil
        local okB, bare = pcall(function() return _mzq4x8kv2n end)
        if okB and type(bare) == "table" then
            sinkC = bare
        end
        if type(sinkC) ~= "table" and type(getgenv) == "function" then
            local okG, genv = pcall(getgenv)
            if okG and type(genv) == "table" then
                sinkC = rawget(genv, "_mzq4x8kv2n")
            end
        end
        if type(sinkC) ~= "table" and type(_G) == "table" then
            pcall(function() sinkC = rawget(_G, "_mzq4x8kv2n") end)
        end
        if type(sinkC) == "table" and sinkC.canaryBad == true then
            anomalies[#anomalies + 1] = "m234"
        end
    end
    if #anomalies >= 2 then
        fail("m235" .. #anomalies .. "): " .. table.concat(anomalies, ", "))
    end
end)

check("c29", function()

    local core = {
        { string, "byte" }, { string, "char" }, { string, "sub" }, { string, "len" },
        { string, "format" }, { string, "find" },
        { table, "insert" }, { table, "concat" }, { table, "pack" }, { table, "unpack" },
        { table, "create" }, { table, "freeze" },
        { bit32, "band" }, { bit32, "bxor" }, { bit32, "lshift" }, { bit32, "rshift" },
        { buffer, "create" }, { buffer, "tostring" }, { buffer, "readu8" }, { buffer, "writeu8" },
        { coroutine, "create" }, { coroutine, "status" }, { coroutine, "wrap" },
        { task, "spawn" }, { task, "defer" }, { task, "wait" }, { task, "cancel" },
        { math, "floor" }, { math, "random" },
        { debug, "info" },
    }
    local coreFails = {}
    for _, entry in ipairs(core) do
        local lib, field = entry[1], entry[2]
        local ok, res = pcall(function()
            if type(lib) ~= "table" then
                return false
            end
            return nativeShapeOk(lib[field], field)
        end)
        if not ok or not res then
            coreFails[#coreFails + 1] = field
        end
    end
    local threshold = FAMILY_CLASS.k7q2 == "h" and 1 or 2
    if #coreFails >= threshold then
        fail("m236" .. #coreFails .. "): " .. table.concat(coreFails, ", "))
    end
end)

check("c30", function()

    local echoName = "x" .. tostring(math.random(100000000, 999999999))
    local echoFails = 0
    local function echoProbe(fn)
        local ok, err = pcall(fn)
        if ok or type(err) ~= "string" or not string.find(err, echoName, 1, true) then
            echoFails = echoFails + 1
        end
    end
    echoProbe(function() return game:GetService(echoName) end)
    echoProbe(function() return game[echoName] end)
    echoProbe(function() return workspace[echoName] end)
    echoProbe(function() return Enum.Material[echoName] end)
    echoProbe(function() return Enum.Font[echoName] end)

    local function chainedIndex(value, key)
        return value[key][key][key][key]
    end
    local function directIndex()
        local value = nil
        local key = nil
        return value[key]
    end
    local chainedOk, chainedErr = pcall(chainedIndex, {})
    local directOk, directErr = pcall(directIndex)
    if chainedOk or directOk or chainedErr == directErr then
        echoFails = echoFails + 1
    end

    local function badArgProbe(fn)
        local ok = pcall(fn)
        if ok then
            echoFails = echoFails + 1
        end
    end
    badArgProbe(function() return game:GetService("RunService").IsStudio() end)
    badArgProbe(function() return game:GetService("RunService").IsClient() end)
    badArgProbe(function() return Enum.HumanoidStateType.FromValue() end)
    badArgProbe(function() return Enum.HumanoidStateType.FromName() end)
    local threshold = FAMILY_CLASS.k9x4 == "h" and 2 or 4
    if echoFails >= threshold then
        fail("m237" .. echoFails .. " of 10)")
    end
end)

check("c31", function()

    local okPlayer, player = pcall(Instance.new, "Player")
    expect(okPlayer and typeof(player) == "Instance" and player.ClassName == "Player",
        "m238")
    if okPlayer then
        player:Destroy()
    end
    expect(not pcall(Instance.new, "DataModel"), "m239")
    expect(not pcall(Instance.new, "SkNoSuchClass987654"), "m240")

    expect(typeof(Enum) == "Enums", "m241")
    expect(not pcall(function() return Enum.GetEnumItems end), "m242")
    expect(not pcall(function() return Enum.SkNoSuchEnum987654 end), "m243")
    local enumTypes = Enum:GetEnums()
    expect(type(enumTypes) == "table" and #enumTypes > 100, "m244")
    expect(typeof(enumTypes[1]) == "Enum", "m245")
end)

check("c32", function()

    local part = Instance.new("Part")
    approx("Part.Color.R", part.Color.R, 163 / 255)
    approx("Part.Color.G", part.Color.G, 162 / 255)
    approx("Part.Color.B", part.Color.B, 165 / 255)
    approx("Part.Size.X", part.Size.X, 4)
    approx("Part.Size.Y", part.Size.Y, 1.2)
    approx("Part.Size.Z", part.Size.Z, 2)
    local label = Instance.new("TextLabel")
    expect(label.TextSize == 8, "m246")
    approx("TextColor3.R", label.TextColor3.R, 27 / 255)
    approx("TextColor3.G", label.TextColor3.G, 42 / 255)
    approx("TextColor3.B", label.TextColor3.B, 53 / 255)
    local frame = Instance.new("Frame")
    approx("BackgroundColor3.R", frame.BackgroundColor3.R, 163 / 255)
    approx("BackgroundColor3.G", frame.BackgroundColor3.G, 162 / 255)
    approx("BackgroundColor3.B", frame.BackgroundColor3.B, 165 / 255)
    approx("BorderColor3.R", frame.BorderColor3.R, 27 / 255)
    approx("BorderColor3.G", frame.BorderColor3.G, 42 / 255)
    approx("BorderColor3.B", frame.BorderColor3.B, 53 / 255)
    local sound = Instance.new("Sound")
    expect(sound.PlaybackSpeed == 1, "m247")
    expect(sound.Volume == 0.5, "m248")

    local clockTime = game:GetService("Lighting").ClockTime
    expect(type(clockTime) == "number" and clockTime >= 0 and clockTime <= 24,
        "m249")
    expect(Instance.new("SurfaceGui").Face == Enum.NormalId.Front, "m250")
    expect(Instance.new("UIGridLayout").SortOrder == Enum.SortOrder.Name, "m251")

    expect(Instance.new("ObjectValue").Value == nil, "m252")
    expect(Instance.new("Model").PrimaryPart == nil, "m253")
end)

check("c33", function()

    local players = game:GetService("Players")
    local list = players:GetPlayers()
    expect(type(list) == "table" and #list >= 1, "m254")
    local found = false
    for _, p in ipairs(list) do
        if p == players.LocalPlayer then
            found = true
        end
    end
    expect(found, "m255")
    expect(players:GetPlayerByUserId(players.LocalPlayer.UserId) == players.LocalPlayer,
        "m256")
    expect(players:GetPlayerByUserId(987654321) == nil, "m257")

    local insetA, insetB = game:GetService("GuiService"):GetGuiInset()
    expect(typeof(insetA) == "Vector2" and typeof(insetB) == "Vector2", "m258")

    local rs = game:GetService("RunService")
    expect(rs:IsClient() == true and rs:IsServer() == false and rs:IsStudio() == false,
        "m259")
end)

check("c34", function()

    expect(getmetatable("") == "The metatable is locked",
        "m260")
    expect(("x").byte == string.byte, "m261")
    expect(("x").sub == string.sub and ("x").rep == string.rep, "m262")

    local lockAnomalies = 0
    if getmetatable(game) ~= "The metatable is locked" then lockAnomalies += 1 end
    if getmetatable(workspace) ~= "The metatable is locked" then lockAnomalies += 1 end
    local lockProbe = Instance.new("Folder")
    local lockMt = getmetatable(lockProbe)
    lockProbe:Destroy()
    if lockMt ~= "The metatable is locked" then lockAnomalies += 1 end
    if getmetatable(Enum.Font) ~= "The metatable is locked" then lockAnomalies += 1 end
    if getmetatable(Enum.Font.Legacy) ~= "The metatable is locked" then lockAnomalies += 1 end
    expect(lockAnomalies < 2, "m263" .. lockAnomalies)
end)

check("c35", function()

    expect(debug.info(game.GetService, "n") == "GetService", "m264")
    expect(debug.info(game.GetService, "s") == "[C]", "m265")
    expect(debug.info(Instance.new, "s") == "[C]", "m266")
    local guid = game:GetService("HttpService"):GenerateGUID(false)
    expect(type(guid) == "string" and #guid == 36, "m267")
end)

check("c36", function()

    local measured = game:GetService("TextService"):GetTextSize("hello", 14, Enum.Font.Legacy, Vector2.new(1000, 1000))
    expect(typeof(measured) == "Vector2", "m268")
    local state = Instance.new("Humanoid"):GetState()
    expect(typeof(state) == "EnumItem" and state.EnumType == Enum.HumanoidStateType,
        "m269")
    expect(Instance.new("Animation").AnimationId == "", "m270")
    expect(Instance.new("Sound").SoundId == "", "m271")
end)

check("c37", function()

    local lighting = game:GetService("Lighting")
    expect(type(lighting.GeographicLatitude) == "number"
        and lighting.GeographicLatitude >= -90 and lighting.GeographicLatitude <= 90,
        "m272")
    expect(type(lighting.FogEnd) == "number" and lighting.FogEnd >= 0, "m273")
    expect(type(lighting.FogStart) == "number" and lighting.FogStart >= 0, "m274")
    expect(typeof(lighting.FogColor) == "Color3", "m275")
    expect(typeof(lighting.Ambient) == "Color3", "m276")
    expect(typeof(lighting.OutdoorAmbient) == "Color3", "m277")
    expect(type(lighting.ShadowSoftness) == "number"
        and lighting.ShadowSoftness >= 0 and lighting.ShadowSoftness <= 1,
        "m278")
    local hum = Instance.new("Humanoid")
    expect(hum.AutoRotate == true, "m279")
    expect(hum.AutoJumpEnabled == true, "m280")
    expect(hum.BreakJointsOnDeath == true, "m281")
    expect(hum.RequiresNeck == true, "m282")
    expect(hum.PlatformStand == false and hum.Sit == false, "m283")
    expect(hum.NameOcclusion == Enum.NameOcclusion.OccludeAll, "m284")
    expect(Instance.new("Camera").CameraType == Enum.CameraType.Fixed, "m285")
    local sound = Instance.new("Sound")
    expect(sound.RollOffMinDistance == 10, "m286")
    expect(sound.RollOffMaxDistance == 10000, "m287")
    expect(sound.EmitterSize == 10, "m288")
    expect(sound.RollOffMode == Enum.RollOffMode.Inverse, "m289")
end)

check("c38", function()

    local label = Instance.new("TextLabel")
    expect(label.TextXAlignment == Enum.TextXAlignment.Center, "m290")
    expect(label.TextYAlignment == Enum.TextYAlignment.Center, "m291")
    expect(label.LineHeight == 1, "m292")
    expect(label.BorderSizePixel == 1, "m293")
    expect(label.ZIndex == 1, "m294")
    local frame = Instance.new("Frame")
    expect(frame.BorderSizePixel == 1 and frame.ZIndex == 1, "m295")
    expect(Instance.new("TextButton").TextXAlignment == Enum.TextXAlignment.Center,
        "m296")
end)

check("c39", function()

    local be = Instance.new("BindableEvent")
    local got1, got2, done = nil, nil, false
    task.spawn(function()
        got1, got2 = be.Event:Wait()
        done = true
    end)
    task.wait(0.05)
    expect(done == false, "m297")
    be:Fire(4242, "second")
    task.wait(0.05)
    expect(done == true, "m298")
    expect(got1 == 4242 and got2 == "second", "m299")

    local payload = Instance.new("Part")
    local gotObj = nil
    task.spawn(function()
        gotObj = be.Event:Wait()
    end)
    task.wait(0.05)
    be:Fire(payload)
    task.wait(0.05)
    expect(gotObj == payload, "m300")

    local part = Instance.new("Part")
    local changedName = nil
    task.spawn(function()
        changedName = part.Changed:Wait()
    end)
    task.wait(0.05)
    part.Name = probeTag
    task.wait(0.05)
    expect(changedName == "Name", "m301")

    local be3 = Instance.new("BindableEvent")
    be3:Fire("stale")
    task.wait(0.1)
    local staleDone = false
    task.spawn(function()
        be3.Event:Wait()
        staleDone = true
    end)
    task.wait(0.1)
    expect(staleDone == false, "m302")
end)

check("c40", function()

    local players = game:GetService("Players")
    local lp = players.LocalPlayer
    expect(lp ~= nil and typeof(lp) == "Instance", "m303")
    expect(players:GetPlayerFromCharacter(lp.Character) == lp,
        "m304")
    expect(players:GetPlayerFromCharacter(Instance.new("Model")) == nil,
        "m305")
    expect(lp.Character.Name == lp.Name, "m306")
    expect(lp.Character:FindFirstChildOfClass("Humanoid") ~= nil, "m307")
    expect(lp.Parent == players, "m308")

    expect(type(lp.CameraMinZoomDistance) == "number" and lp.CameraMinZoomDistance >= 0,
        "m309")
    expect(type(lp.CameraMaxZoomDistance) == "number"
        and lp.CameraMaxZoomDistance >= lp.CameraMinZoomDistance,
        "m310")
    expect(typeof(lp.CameraMode) == "EnumItem" and lp.CameraMode.EnumType == Enum.CameraMode,
        "m311")
    expect(type(lp.Neutral) == "boolean", "m312")
    expect(lp.Team == nil or typeof(lp.Team) == "Instance", "m313")
    expect(typeof(lp.TeamColor) == "BrickColor", "m314")

    expect(game.Workspace == workspace and game:GetService("Workspace") == workspace,
        "m315")
    expect(game.Players == players and game:GetService("Lighting") == game.Lighting,
        "m316")
end)

check("c41", function()

    local ts = game:GetService("TweenService")
    approx("m317", ts:GetValue(0.5, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), 0.75)
    approx("m318", ts:GetValue(0.5, Enum.EasingStyle.Quad, Enum.EasingDirection.In), 0.25)
    approx("m319", ts:GetValue(0.25, Enum.EasingStyle.Linear, Enum.EasingDirection.InOut), 0.25)
    approx("m320", ts:GetValue(0, Enum.EasingStyle.Sine, Enum.EasingDirection.Out), 0)
    approx("m321", ts:GetValue(1, Enum.EasingStyle.Bounce, Enum.EasingDirection.Out), 1)
    local part = Instance.new("Part")
    local tween = ts:Create(part, TweenInfo.new(0.2), { Transparency = 1 })
    expect(typeof(tween) == "Instance" and tween.ClassName == "Tween", "m322")
    expect(tween.Instance == part, "m323")
    local completed = false
    tween.Completed:Connect(function()
        completed = true
    end)
    tween:Play()
    expect(tween.PlaybackState == Enum.PlaybackState.Playing, "m324")
    task.wait(0.5)
    approx("m325", part.Transparency, 1)
    expect(completed == true, "m326")
    expect(tween.PlaybackState == Enum.PlaybackState.Completed, "m327")
end)

check("c42", function()

    approx("m328", Vector3.new(1, 0, 0):Angle(Vector3.new(0, 1, 0)), math.pi / 2)
    local lerped = Vector3.new(0, 0, 0):Lerp(Vector3.new(10, 0, 0), 0.25)
    approx("m329", lerped.X, 2.5)
    approx("m330", Vector3.new(3, 4, 0).Unit.Magnitude, 1)
    local sum = UDim2.new(0.1, 10, 0.2, 20) + UDim2.new(0.1, 5, 0.2, 5)
    approx("m331", sum.X.Scale, 0.2)
    expect(sum.X.Offset == 15 and sum.Y.Offset == 25, "m332")

    local hsv = Color3.fromRGB(255, 0, 0):ToHSV()
    approx("m333", hsv, 1)
    expect(Color3.fromHSV(0, 1, 1) == Color3.fromRGB(255, 0, 0), "m334")
    expect(Color3.fromHSV(1, 1, 1) == Color3.fromRGB(255, 0, 0), "m335")
    local bc = BrickColor.new("Bright red")
    expect(bc.Name == "Bright red", "m336")
    expect(bc.Number == 21, "m337")

    approx("BrickColor.Color.R", bc.Color.R, 196 / 255)
    approx("BrickColor.Color.G", bc.Color.G, 40 / 255)
    approx("BrickColor.Color.B", bc.Color.B, 28 / 255)
    expect(BrickColor.new(21) == bc, "m338")
    local ns = NumberSequence.new(0.5)
    expect(#ns.Keypoints == 2 and ns.Keypoints[1].Time == 0 and ns.Keypoints[2].Time == 1
        and ns.Keypoints[1].Value == 0.5 and ns.Keypoints[2].Value == 0.5, "m339")
    local cs = ColorSequence.new(Color3.new(1, 0, 0))
    expect(#cs.Keypoints == 2 and cs.Keypoints[1].Value == Color3.new(1, 0, 0)
        and cs.Keypoints[2].Value == Color3.new(1, 0, 0), "m340")
    local rect = Rect.new(0, 0, 10, 20)
    expect(rect.Width == 10 and rect.Height == 20, "m341")
    local region = Region3.new(Vector3.new(0, 0, 0), Vector3.new(4, 4, 4))
    expect(region.Size == Vector3.new(4, 4, 4), "m342")
end)

check("c43", function()

    local root = Instance.new("Folder")
    local mid = Instance.new("Folder")
    mid.Name = probeTag .. "d"
    mid.Parent = root
    local leaf = Instance.new("Part")
    leaf.Name = probeTag .. "l"
    leaf.Parent = mid
    expect(root:FindFirstChild(probeTag .. "l", true) == leaf, "m343")
    expect(root:FindFirstChild(probeTag .. "l") == nil, "m344")
    local desc = root:GetDescendants()
    expect(#desc == 2 and desc[1] == mid and desc[2] == leaf, "m345")
    expect(leaf:IsDescendantOf(root) and root:IsAncestorOf(leaf), "m346")
    expect(leaf:IsDescendantOf(leaf) == false, "m347")
    local holder = Instance.new("Folder")
    local target = Instance.new("Part")
    target.Parent = holder
    local ov = Instance.new("ObjectValue")
    ov.Value = target
    ov.Parent = holder
    local clone = holder:Clone()
    expect(clone:FindFirstChildOfClass("ObjectValue").Value == clone:FindFirstChildOfClass("Part"),
        "m348")

    root:SetAttribute(probeTag .. "e", 7)
    local attrs = root:GetAttributes()
    attrs.Score = 99
    expect(root:GetAttribute(probeTag .. "e") == 7, "m349")
    root:SetAttribute(probeTag .. "e", nil)
    expect(root:GetAttribute(probeTag .. "e") == nil, "m350")

    local dead = Instance.new("Part")
    dead:Destroy()
    expect(pcall(function()
        dead.Parent = root
    end) == false, "m351")

    local watched = Instance.new("Folder")
    local added = nil
    watched.ChildAdded:Connect(function(c)
        added = c
    end)
    local kid = Instance.new("Part")
    kid.Parent = watched
    task.wait()
    expect(added == kid, "m352")

    local cs = game:GetService("CollectionService")
    local tag = probeTag .. game:GetService("HttpService"):GenerateGUID(false)
    local tagged = Instance.new("Part")
    tagged.Parent = workspace
    cs:AddTag(tagged, tag)
    expect(cs:HasTag(tagged, tag) == true, "m353")
    local found = cs:GetTagged(tag)
    local contains = false
    for _, inst in ipairs(found) do
        if inst == tagged then
            contains = true
        end
    end
    cs:RemoveTag(tagged, tag)
    tagged:Destroy()
    expect(contains, "m354")
end)

check("c44", function()

    expect(typeof(Enum) == "Enums", "m355")
    expect(typeof(Enum.Material.Plastic) == "EnumItem", "m356")
    expect(typeof(coroutine.create(function() end)) == "thread", "m357")
    expect(typeof(buffer.create(4)) == "buffer", "m358")
    expect(typeof(Instance.new("Part")) == "Instance", "m359")
    expect(typeof(Instance.new("BindableEvent").Event) == "RBXScriptSignal", "m360")
    expect(typeof(TweenInfo.new()) == "TweenInfo", "m361")
    expect(typeof(DateTime.now()) == "DateTime", "m362")
    expect(typeof(BrickColor.new(1)) == "BrickColor", "m363")
    expect(typeof(NumberRange.new(1, 2)) == "NumberRange", "m364")
    expect(Enum.KeyCode.Space.Value == 32, "m365")
    expect(Enum.KeyCode.Return.Value == 13, "m366")
    local mats = Enum.Material:GetEnumItems()
    expect(#mats == 45, "m367")
    expect(mats[1] == Enum.Material.Plastic and mats[1].Value == 256, "m368")
    for i = 2, #mats do
        expect(mats[i].Value > mats[i - 1].Value, "m369")
    end
end)

check("c45", function()

    local ran = false
    local th = task.spawn(function()
        ran = true
    end)
    expect(ran == true, "m370")
    expect(typeof(th) == "thread", "m371")
    local bf = Instance.new("BindableFunction")
    bf.OnInvoke = function(x)
        return x * 2
    end
    expect(bf:Invoke(21) == 42, "m372")
    local elapsed = task.wait(0.05)
    expect(type(elapsed) == "number" and elapsed > 0, "m373")
    local beats = 0
    local conn = game:GetService("RunService").Heartbeat:Connect(function()
        beats += 1
    end)
    task.wait(0.1)
    conn:Disconnect()
    expect(beats >= 1, "m374")
end)

check("c46", function()

    local hs = game:GetService("HttpService")
    expect(hs:UrlEncode("a b") == "a%20b", "m375")
    expect(hs:UrlEncode("a+b") == "a%2Bb", "m376")
    expect(hs:UrlEncode("a/b") == "a%2Fb", "m377")
    local guid = hs:GenerateGUID(true)
    expect(#guid == 38 and guid:sub(1, 1) == "{" and guid:sub(38, 38) == "}", "m378")
    local decoded = hs:JSONDecode('{"a": [1, 2], "b": null}')
    expect(decoded.a[2] == 2 and decoded.b == nil, "m380")
    expect(hs:JSONEncode({}) == "[]", "m381")
    expect(hs:JSONEncode({ s = 'a"b' }) == '{"s":"a\\"b"}', "m382")
    local parts = string.split("a,b,,c", ",")
    expect(#parts == 4 and parts[3] == "" and parts[4] == "c", "m383")
    local chars = string.split("abc", "")
    expect(#chars == 3 and chars[2] == "b", "m384")
end)

check("c47", function()

    local function errors(f)
        return pcall(f) == false
    end
    expect(UDim2.new({}, 0, 0, 0).X.Scale == 0, "m385")
    expect(UDim.new({}, 0).Scale == 0, "m386")
    expect(Color3.new({}, 0, 0).R == 0, "m387")
    expect(Color3.fromRGB({}, 0, 0).R == 0, "m388")
    expect(Color3.fromHSV({}, 0, 0) == Color3.new(0, 0, 0), "m389")
    expect(Rect.new({}, 0, 0, 0).Width == 0, "m390")
    expect(UDim2.fromScale({}, 0).X.Scale == 0, "m391")
    expect(UDim2.fromOffset({}, 0).X.Offset == 0, "m392")
    expect(Vector3.new(nil, 0, 0).X == 0, "m393")
    expect(Vector3.new(true, 0, 0).X == 0, "m394")
    expect(Vector3.new({}, 0, 0).X == 0, "m395")
    expect(Vector2.new(nil, 0).X == 0, "m396")
    expect(Vector2.new(true, 0).X == 0, "m397")
    expect(Vector2.new({}, 0).X == 0, "m398")
    expect(UDim.new(nil, 0).Scale == 0, "m399")
    expect(UDim.new(true, 0).Scale == 0, "m400")
    expect(UDim2.new(nil, 0, 0, 0).X.Scale == 0, "m401")
    expect(UDim2.new(true, 0, 0, 0).X.Scale == 0, "m402")
    expect(UDim2.fromScale(nil, 0).X.Scale == 0, "m403")
    expect(UDim2.fromOffset(true, 0).X.Offset == 0, "m404")
    expect(Color3.new(nil, 0, 0).R == 0, "m405")
    expect(Color3.new(true, 0, 0).R == 0, "m406")
    expect(Color3.fromRGB(nil, 0, 0).R == 0, "m407")
    expect(Color3.fromHSV(true, 0, 0) == Color3.new(0, 0, 0), "m408")
    expect(Rect.new(nil, 0, 0, 0).Width == 0, "m409")
    expect(Rect.new(true, 0, 0, 0).Width == 0, "m410")
    expect(UDim2.new(Vector3.new(1, 2, 3), 0, 0, 0).X.Scale == 0,
        "m411")
    expect(Rect.new(UDim.new(0, 0), 0, 0, 0).Width == 0,
        "m412")
    expect(Vector3.new(Instance.new("Part"), 0, 0).X == 0,
        "m413")

    expect(errors(function() return NumberRange.new({}) end), "m414")
    expect(errors(function() return NumberRange.new("x") end), "m415")
    expect(errors(function() return NumberRange.new(nil) end), "m416")
    expect(errors(function() return NumberRange.new(true) end), "m417")
    expect(errors(function() return NumberRange.new(Vector3.new(1, 2, 3)) end), "m418")
    expect(NumberRange.new("5").Min == 5 and NumberRange.new("5").Max == 5,
        "m419")
    expect(errors(function() return BrickColor.new({}) end), "m420")
    expect(errors(function() return BrickColor.new(nil) end), "m421")
    expect(errors(function() return BrickColor.new(true) end), "m422")
    expect(errors(function() return BrickColor.new(Vector3.new(1, 2, 3)) end), "m423")
    expect(BrickColor.new("x").Number == 194, "m424")
    expect(BrickColor.new().Number == 1003 and BrickColor.new().Name == "Really black",
        "m425")
    expect(BrickColor.new(Color3.fromRGB(196, 40, 28)).Number == 21,
        "m426")
    expect(errors(function() return NumberSequence.new(Vector3.new(1, 2, 3)) end), "m427")
    expect(errors(function() return NumberSequence.new("x") end), "m428")
    expect(errors(function() return NumberSequence.new(nil) end), "m429")
    expect(errors(function() return NumberSequence.new(true) end), "m430")
    expect(errors(function() return NumberSequence.new({}) end), "m431")
    expect(errors(function() return ColorSequence.new(5) end), "m432")
    expect(errors(function() return ColorSequence.new("x") end), "m433")
    expect(errors(function() return ColorSequence.new(nil) end), "m434")
    expect(errors(function() return ColorSequence.new(true) end), "m435")
    expect(errors(function() return ColorSequence.new({}) end), "m436")
    expect(Vector3.new("5", 0, 0).X == 5, "m437")
    expect(Vector3.new("x", 0, 0).X == 0, "m438")
    expect(Vector2.new("5", 0).X == 5, "m439")
    expect(Vector2.new("x", 0).X == 0, "m440")
    expect(UDim.new("x", 0).Scale == 0, "m441")
    expect(UDim2.new("x", 0, 0, 0).X.Scale == 0, "m442")
    expect(UDim2.fromScale("x", 0).X.Scale == 0, "m443")
    expect(Color3.new("x", 0, 0).R == 0, "m444")
    expect(Color3.fromRGB("x", 255, 0).R == 0, "m445")
    expect(Color3.fromHSV("x", 1, 1) == Color3.fromRGB(255, 0, 0),
        "m446")
    expect(Rect.new("x", 0, 10, 20).Width == 10, "m447")

    expect(Vector3.new().Magnitude == 0, "m448")
    expect(BrickColor.new(21).Name == "Bright red", "m449")
    expect(UDim2.new(UDim.new(0.5, 0), UDim.new(0.5, 0)).X.Scale == 0.5, "m450")
    expect(Rect.new(Vector2.new(0, 0), Vector2.new(3, 4)).Width == 3, "m451")
end)

check("c48", function()
    local anomalies = 0
    local function mustError(fn)
        local ok = pcall(fn)
        if ok then anomalies += 1 end
    end
    local camera
    local okCam, liveCam = pcall(function() return workspace.CurrentCamera end)
    if okCam and typeof(liveCam) == "Instance" then
        camera = liveCam
    else
        local okNew, detached = pcall(Instance.new, "Camera")
        if okNew and typeof(detached) == "Instance" then camera = detached end
    end
    if camera ~= nil then
        mustError(function() return camera:WorldToScreenPoint({}) end)
        mustError(function() return camera:WorldToViewportPoint(probeTag) end)
        mustError(function() return camera:ScreenPointToRay({}, {}) end)
        mustError(function() return camera:ViewportPointToRay(probeTag, probeTag) end)
        local okShape, point, onScreen = pcall(function()
            return camera:WorldToScreenPoint(Vector3.new(0, 0, 0))
        end)
        if not okShape or typeof(point) ~= "Vector3" or type(onScreen) ~= "boolean" then
            anomalies += 1
        end
        local okRay, ray = pcall(function() return camera:ScreenPointToRay(0, 0) end)
        if not okRay or typeof(ray) ~= "Ray" then
            anomalies += 1
        end
        if camera ~= liveCam then
            pcall(function() camera:Destroy() end)
        end
    end

    mustError(function() return workspace:Raycast({}, {}) end)
    mustError(function() return workspace:GetPartsObscuringTarget(probeTag, {}) end)
    mustError(function() return game:GetService({}) end)
    mustError(function() return Instance.new({}) end)
    local okCast, hit = pcall(function()
        return workspace:Raycast(Vector3.new(0, 100000, 0), Vector3.new(0, -1, 0))
    end)
    if not okCast or (hit ~= nil and typeof(hit) ~= "RaycastResult") then
        anomalies += 1
    end

    local okParts, parts = pcall(function()
        return workspace:GetPartsObscuringTarget({ Vector3.new(0, 0, 0) }, {})
    end)
    if okParts and type(parts) ~= "table" then
        anomalies += 1
    end
    expect(anomalies < 3, "m452" .. anomalies)
end)

check("c49", function()
    local probes = {
        { "attempt to index", function() local t = nil return t.x end },
        { "attempt to perform arithmetic", function() local t = nil return t + 1 end },
        { "attempt to call", function() local t = nil return t() end },
        { "attempt to get length", function() return #1 end },
        { "attempt to compare", function() return 1 < probeTag end },
    }
    local missing = 0
    for _, probe in ipairs(probes) do
        local ok, err = pcall(probe[2])
        if ok or type(err) ~= "string" or err:find(probe[1], 1, true) == nil then
            missing += 1
        end
    end
    expect(missing < 2, "m453" .. missing)
end)

check("c50", function()
    local anomalies = 0
    local function expectErrorContains(needle, fn)
        local ok, err = pcall(fn)
        if ok or type(err) ~= "string" or err:find(needle, 1, true) == nil then
            anomalies += 1
        end
    end
    local function expectValue(cond)
        if not cond then anomalies += 1 end
    end
    local random = Random.new(7)
    expectErrorContains("shuffle table containing nil", function()
        random:Shuffle({ 1, nil, 3 })
    end)
    expectErrorContains("invalid argument #2", function()
        random:Shuffle(probeTag)
    end)
    expectErrorContains("requires 0 or 2 arguments", function()
        return random:NextNumber(1)
    end)
    local shuffled = { 1, 2, 3, 4, 5 }
    local shuffleRet = select("#", random:Shuffle(shuffled))
    expectValue(shuffleRet == 0)
    table.sort(shuffled)
    expectValue(table.concat(shuffled, "-") == "1-2-3-4-5")
    expectErrorContains("hex", function()
        return Color3.fromHex("zz")
    end)
    local hexColor = Color3.fromHex("ff0080")
    expectValue(typeof(hexColor) == "Color3" and hexColor.R == 1 and hexColor.G == 0)
    expectErrorContains("Unable to cast", function()
        return Color3.new(1, 0, 0):Lerp(probeTag, 0.5)
    end)
    local holder = Instance.new("ScreenGui")
    local frame = Instance.new("Frame")
    frame.Parent = holder
    local path = Instance.new("Path2D")
    path.Parent = frame
    local okPath = pcall(function()
        path:SetControlPoints({
            Path2DControlPoint.new(UDim2.fromOffset(0, 0)),
            Path2DControlPoint.new(UDim2.fromOffset(100, 0)),
            Path2DControlPoint.new(UDim2.fromOffset(100, 100)),
        })
        path:InsertControlPoint(1, Path2DControlPoint.new(UDim2.fromOffset(10, 10)))
        local first = path:GetControlPoint(1)
        local second = path:GetControlPoint(2)
        expectValue(first.Position.X.Offset == 10 and first.Position.Y.Offset == 10)
        expectValue(second.Position.X.Offset == 0 and second.Position.Y.Offset == 0)
    end)
    if not okPath then anomalies += 1 end
    expectErrorContains("out of bounds", function()
        path:InsertControlPoint(0, Path2DControlPoint.new(UDim2.fromOffset(1, 1)))
    end)
    expectErrorContains("out of bounds", function()
        return path:GetControlPoint(99)
    end)
    holder:Destroy()
    local thread = coroutine.create(function()
        coroutine.yield(1)
        return 2
    end)
    expectValue(coroutine.status(thread) == "suspended")
    local okResume, yielded = coroutine.resume(thread)
    expectValue(okResume and yielded == 1 and coroutine.status(thread) == "suspended")
    local okResume2, returned = coroutine.resume(thread)
    expectValue(okResume2 and returned == 2 and coroutine.status(thread) == "dead")
    local okDead, deadErr = coroutine.resume(thread)
    expectValue(not okDead and type(deadErr) == "string"
        and deadErr:find("cannot resume dead coroutine", 1, true) ~= nil)
    local httpService = game:GetService("HttpService")
    local okJsonFn, jsonFn = pcall(function()
        return httpService:JSONEncode({ f = function() end })
    end)
    expectValue(okJsonFn and type(jsonFn) == "string"
        and jsonFn:find("null", 1, true) ~= nil)
    local okJsonMixed, jsonMixed = pcall(function()
        return httpService:JSONEncode({ "a", b = 2 })
    end)
    expectValue(okJsonMixed and jsonMixed == "[\"a\"]")
    local okJsonNan, jsonNan = pcall(function()
        return httpService:JSONEncode({ n = 0 / 0 })
    end)
    expectValue(okJsonNan and type(jsonNan) == "string"
        and jsonNan:find("nan", 1, true) ~= nil)
    expectErrorContains("parse JSON", function()
        return httpService:JSONDecode("{bad")
    end)
    expectErrorContains("invalid value", function()
        return table.concat({ "a", nil, "c" })
    end)
    expect(anomalies < 2, "m457" .. anomalies)
end)

check("c51", function()
    local anomalies = 0
    local function expectErrorContains(needle, fn)
        local ok, err = pcall(fn)
        if ok or type(err) ~= "string" or err:find(needle, 1, true) == nil then
            anomalies += 1
        end
    end
    expectErrorContains("Unable to cast", function()
        return workspace:Raycast({}, Vector3.new(0, -1, 0))
    end)
    expectErrorContains("Unable to cast", function()
        return workspace:Raycast(Vector3.new(0, 0, 0), probeTag)
    end)
    expectErrorContains("Expected ':' not '.'", function()
        return workspace.Raycast(Vector3.new(0, 0, 0), Vector3.new(0, -1, 0))
    end)
    expectErrorContains("Unable to create an Instance of type", function()
        return Instance.new("SkNoSuchClassXYZ")
    end)
    expectErrorContains("is not a valid member", function()
        return Enum.CameraType.SkNoSuchMember
    end)
    expectErrorContains("Unable to assign property", function()
        local part = Instance.new("Part")
        part.Size = probeTag
        part:Destroy()
    end)
    local okCam, camera = pcall(function() return workspace.CurrentCamera end)
    if okCam and typeof(camera) == "Instance" then
        expectErrorContains("missing or nil", function()
            return camera:WorldToScreenPoint(nil)
        end)
        expectErrorContains("Unable to cast", function()
            return camera:WorldToScreenPoint({})
        end)
    end
    expect(anomalies < 2, "m459" .. anomalies)
end)

check("c52", function()
    local anomalies = 0
    local function expectValue(cond)
        if not cond then anomalies += 1 end
    end
    local okV, v = pcall(Vector3.new, "1", "2", "3")
    expectValue(okV and typeof(v) == "Vector3" and v.X == 1 and v.Y == 2 and v.Z == 3)
    local okC, c = pcall(Color3.fromRGB, "255", 0, 0)
    expectValue(okC and typeof(c) == "Color3" and c.R == 1 and c.G == 0 and c.B == 0)
    local okU, u = pcall(UDim2.new, probeTag)
    expectValue(okU and typeof(u) == "UDim2"
        and u.X.Scale == 0 and u.X.Offset == 0 and u.Y.Scale == 0 and u.Y.Offset == 0)
    local okI, inserted = pcall(function()
        local t = { 1, 2 }
        table.insert(t, 1.9, 9)
        return table.concat(t, "-")
    end)
    expectValue(okI and inserted == "9-1-2")
    local okS, subbed = pcall(string.sub, "abcdef", 1.9, 3.9)
    expectValue(okS and subbed == "abc")
    local okF, floored = pcall(math.floor, "1.5")
    expectValue(okF and floored == 1)
    expect(anomalies < 2, "m460" .. anomalies)
end)

local attestSinkSeen = false

local attestMask = 0
local attestSilent = false

local attestSinkRef = nil
local attestDelta0 = 0
local attestTotal0 = 0

do
    local sink = nil
    local okBare, bare = pcall(function() return _mzq4x8kv2n end)
    if okBare and type(bare) == "table" then
        sink = bare
    end
    if type(sink) ~= "table" and type(getgenv) == "function" then
        local okG, genv = pcall(getgenv)
        if okG and type(genv) == "table" then
            sink = rawget(genv, "_mzq4x8kv2n")
        end
    end
    if type(sink) ~= "table" and type(_G) == "table" then
        pcall(function() sink = rawget(_G, "_mzq4x8kv2n") end)
    end
    if type(sink) ~= "table" and type(getfenv) == "function" then
        local okF, fenv = pcall(getfenv, 0)
        if okF and type(fenv) == "table" then
            sink = rawget(fenv, "_mzq4x8kv2n")
        end
    end
    if type(sink) == "table" then
        attestSinkSeen = true
        local mask = 0
        local bit = 1
        for _, okOne in ipairs(checkResults) do
            if not okOne then
                mask += bit
            end
            bit *= 2
        end
        attestMask = mask
        attestSilent = sink.silent == true

        local delta = 0
        local dbit = 1
        for i, okOne in ipairs(checkResults) do
            if not okOne and not SOFT_DELTA_CHECKS[checkNames[i]] then
                delta += dbit
            end
            dbit *= 2
        end

        local canaryVerdict = canaryOk()
        if canaryVerdict == false then
            delta += 4503599627370496
        end

        if #failures == 0 and checkRolling ~= CHECK_ROLLING_ALL_PASS then
            delta += 9007199254740992
        end
        sink.delta = delta
        attestSinkRef = sink
        attestDelta0 = delta
        attestTotal0 = #checkResults
        sink.mask = mask
        sink.total = #checkResults
        sink.passed = passed
        sink.done = true

        local geoOk, geo = pcall(function()
            local vecA = Vector3.new(3, -5, 2)
            local vecB = Vector3.new(-4, 7, 1)
            local function geoInt(value)
                if value == math.floor(value) then
                    return string.format("%d", value)
                end
                return string.format("%.17g", value)
            end
            local cross = vecA:Cross(vecB)
            local text = "v=" .. geoInt(vecA:Dot(vecB))
                .. "," .. geoInt(cross.X) .. "," .. geoInt(cross.Y) .. "," .. geoInt(cross.Z)

            local vecC = Vector3.new(7, -3, 5)
            local vecD = Vector3.new(-2, 9, -4)
            local cross2 = vecC:Cross(vecD)
            local vecE = Vector3.new(1, 0, -6)
            local vecF = Vector3.new(3, -8, 2)
            local cross3 = vecE:Cross(vecF)
            text = text .. ";v2=" .. geoInt(vecC:Dot(vecD))
                .. "," .. geoInt(cross2.X) .. "," .. geoInt(cross2.Y) .. "," .. geoInt(cross2.Z)
                .. "," .. geoInt(vecE:Dot(vecF))
                .. "," .. geoInt(cross3.X) .. "," .. geoInt(cross3.Y) .. "," .. geoInt(cross3.Z)
            local midOk, mid, midQ = pcall(function()
                local holder = Instance.new("ScreenGui")
                holder.Name = probeTag
                holder.Parent = game:GetService("StarterGui")
                local frame = Instance.new("Frame")
                frame.Size = UDim2.fromOffset(100, 100)
                frame.Parent = holder
                local path = Instance.new("Path2D")
                path.Parent = frame
                local zero = UDim2.new()
                path:SetControlPoints({
                    Path2DControlPoint.new(UDim2.new(0.125, 0, 0.25, 0), zero, UDim2.new(0.25, 0, 0.125, 0)),
                    Path2DControlPoint.new(UDim2.new(0.875, 0, 0.625, 0), UDim2.new(-0.125, 0, 0.25, 0), zero),
                })
                local position = path:GetPositionOnCurve(0.5)
                local positionQ = path:GetPositionOnCurve(0.25)
                holder:Destroy()
                return position, positionQ
            end)
            if midOk and mid ~= nil then
                local function geoFloat(value)
                    return string.format("%.10g", value)
                end
                text = text .. ";p=" .. geoFloat(mid.X.Scale) .. "," .. geoFloat(mid.X.Offset)
                    .. "," .. geoFloat(mid.Y.Scale) .. "," .. geoFloat(mid.Y.Offset)

                if midQ ~= nil then
                    text = text .. ";p2=" .. geoFloat(midQ.X.Scale) .. "," .. geoFloat(midQ.X.Offset)
                        .. "," .. geoFloat(midQ.Y.Scale) .. "," .. geoFloat(midQ.Y.Offset)
                end
            end

            local cfOk, cfText = pcall(function()
                local comps = { (CFrame.new(-25, 36, -48) * CFrame.new(-4, -12, -26)):GetComponents() }
                if #comps ~= 12 then
                    return nil
                end
                local parts = {}
                for i = 1, 12 do
                    parts[i] = string.format("%.10g", comps[i])
                end
                return table.concat(parts, ",")
            end)
            if cfOk and cfText ~= nil then
                text = text .. ";c=" .. cfText
            end

            local cf2Ok, cf2Text = pcall(function()
                local function comps(cf)
                    local list = { cf:GetComponents() }
                    if #list ~= 12 then
                        return nil
                    end
                    local parts = {}
                    for i = 1, 12 do
                        parts[i] = string.format("%.10g", list[i])
                    end
                    return table.concat(parts, ",")
                end
                local a = comps(CFrame.new(5, -3, 2) * CFrame.Angles(0, math.pi / 2, 0))
                if not a then return nil end
                local b = comps(CFrame.new(-1, 7, 3) * CFrame.Angles(math.pi, 0, 0))
                if not b then return nil end
                local c = comps(CFrame.lookAt(Vector3.new(2, 3, 4), Vector3.new(2, 3, -6)))
                if not c then return nil end
                return a .. "," .. b .. "," .. c
            end)
            if cf2Ok and cf2Text ~= nil then
                text = text .. ";c2=" .. cf2Text
            end
            local rndOk, rndText = pcall(function()
                if type(string.pack) ~= "function" or type(string.unpack) ~= "function" then
                    return nil
                end
                local rngA = Random.new(1961185056763816)
                local rngB = Random.new(1961185056763816)
                local intA = rngA:NextInteger(-3228070226665390, -3228070225677651)
                local intB = rngB:NextInteger(-3228070226665390, -3228070225677651)
                local numA = rngA:NextNumber(-5750, 5038)
                local numB = rngB:NextNumber(-5750, 5038)
                local lo, hi = string.unpack("<I4I4", string.pack("<d", numA))
                local function geoNum(value)
                    return string.format("%.17g", value)
                end
                return geoInt(intA) .. "," .. geoInt(intB)
                    .. "," .. geoNum(numA) .. "," .. geoNum(numB)
                    .. "," .. geoInt(lo) .. "," .. geoInt(hi)
            end)
            if rndOk and rndText ~= nil then
                text = text .. ";r=" .. rndText
            end

            local rnd2Ok, rnd2Text = pcall(function()
                if type(string.pack) ~= "function" or type(string.unpack) ~= "function" then
                    return nil
                end
                local frags = {
                    { 777000111222333, 1000000000000000, 1000000999999999, 0, 1 },
                    { 42424242424242, -999999999999999, -999999000000000, 100000, 200000 },
                    { 9007199254740991, 0, 4294967295, -1, 1 },
                }
                local function geoNum(value)
                    return string.format("%.17g", value)
                end
                local out = {}
                for i, f in ipairs(frags) do
                    local rngA = Random.new(f[1])
                    local rngB = Random.new(f[1])
                    local intA = rngA:NextInteger(f[2], f[3])
                    local intB = rngB:NextInteger(f[2], f[3])
                    local numA = rngA:NextNumber(f[4], f[5])
                    local numB = rngB:NextNumber(f[4], f[5])
                    local lo, hi = string.unpack("<I4I4", string.pack("<d", numA))
                    out[i] = geoInt(intA) .. "," .. geoInt(intB)
                        .. "," .. geoNum(numA) .. "," .. geoNum(numB)
                        .. "," .. geoInt(lo) .. "," .. geoInt(hi)
                end
                return table.concat(out, "|")
            end)
            if rnd2Ok and rnd2Text ~= nil then
                text = text .. ";r2=" .. rnd2Text
            end

            local udOk, udText = pcall(function()
                local a = UDim2.new(0.375, -17, 0.625, 42)
                local b = UDim2.new(0.125, 25, -0.25, -8)
                local s = a + b
                local d = a - b
                local function geoNum(value)
                    return string.format("%.17g", value)
                end
                return geoNum(s.X.Scale) .. "," .. geoInt(s.X.Offset)
                    .. "," .. geoNum(s.Y.Scale) .. "," .. geoInt(s.Y.Offset)
                    .. "," .. geoNum(d.X.Scale) .. "," .. geoInt(d.X.Offset)
                    .. "," .. geoNum(d.Y.Scale) .. "," .. geoInt(d.Y.Offset)
            end)
            if udOk and udText ~= nil then
                text = text .. ";u=" .. udText
            end

            local colOk, colText = pcall(function()
                local function comps(c)
                    return string.format("%.10g", c.R) .. ","
                        .. string.format("%.10g", c.G) .. ","
                        .. string.format("%.10g", c.B)
                end
                return comps(Color3.fromRGB(196, 40, 28)) .. ","
                    .. comps(Color3.fromHSV(0, 1, 1)) .. ","
                    .. comps(Color3.fromHSV(0.5, 1, 1)) .. ","
                    .. comps(Color3.new(0.25, 0.5, 0.75))
            end)
            if colOk and colText ~= nil then
                text = text .. ";col=" .. colText
            end
            return text
        end)
        if geoOk and type(geo) == "string" then
            sink.geo = geo
        end

        local efpOk, efpText = pcall(function()
            local function efpHash(s)
                local h = 2166136261
                for i = 1, #s do
                    h = (bit32.bxor(h, string.byte(s, i)) * 16777619) % 4294967296
                end
                local hex = "0123456789abcdef"
                local out = ""
                for _ = 1, 8 do
                    local d = h % 16
                    out = string.sub(hex, d + 1, d + 1) .. out
                    h = (h - d) / 16
                end
                return out
            end
            local function efpNormalize(msg)
                if type(msg) ~= "string" then
                    return nil
                end
                local s = msg:gsub("^[^:]+:%d+:%s*", "")
                s = s:gsub("%s+", " ")
                s = s:gsub("^%s+", ""):gsub("%s+$", "")
                if s == "" then
                    return nil
                end
                return s
            end
            local probes = {
                { "member", function() return game.SkOracleProbe end },
                { "service", function() return game:GetService("SkOracleProbe") end },
                { "enum", function() return Enum.Material.SkOracleProbe end },
                { "class", function() return Instance.new("SkOracleProbeClass") end },
                { "nilidx", function() local v = nil return v[1] end },
                { "badfmt", function() return string.format("%d", {}) end },
            }
            local parts = {}
            for _, probe in ipairs(probes) do
                local ok, err = pcall(probe[2])
                if not ok then
                    local norm = efpNormalize(err)
                    if norm ~= nil then
                        parts[#parts + 1] = probe[1] .. "=" .. efpHash(norm)
                    end
                end
            end
            return table.concat(parts, ",")
        end)
        if efpOk and type(efpText) == "string" and efpText ~= "" then
            sink.efp = efpText
        end
    end
end

check("c53", function()
  local function spyText(s)
    if type(s) ~= "string" then return false end
    local l = s:lower()
    return l:find("httpspy", 1, true) ~= nil or l:find("http spy", 1, true) ~= nil or l:find("http_spy", 1, true) ~= nil
  end
  if type(gethui) == "function" then
    local ok, hui = pcall(gethui)
    if ok and typeof(hui) == "Instance" then
      local okD, descs = pcall(function() return hui:GetDescendants() end)
      if okD then
        for _, d in ipairs(descs) do
          if spyText(d.Name) then fail("http spy gui present") end
        end
      end
    end
  end
  for _, n in ipairs({ "HttpSpy", "httpspy", "HTTPSpy", "HTTPSPY", "http_spy", "HttpSpyLoaded", "HttpSpy_Loaded" }) do
    if rawget(_G, n) ~= nil then fail("http spy global present") end
    if type(shared) == "table" and rawget(shared, n) ~= nil then fail("http spy shared present") end
  end
  local fns = {}
  if type(request) == "function" then fns[#fns + 1] = request end
  if type(http_request) == "function" then fns[#fns + 1] = http_request end
  if type(syn) == "table" and type(syn.request) == "function" then fns[#fns + 1] = syn.request end
  if type(http) == "table" and type(http.request) == "function" then fns[#fns + 1] = http.request end
  for _, fn in ipairs(fns) do
    local ok, src = pcall(debug.info, fn, "s")
    if ok and spyText(src) then fail("http spy request source") end
  end
end)

local analysisNoticeShown = false
local function showAnalysisNotice()
    if analysisNoticeShown then
        return
    end
    analysisNoticeShown = true
    pcall(print, "Don't supported your using executor")
end

if #failures == 0 and attestSinkRef ~= nil then
    local sink = attestSinkRef
    local POISON_WORD = 9007199254740992
    local captured = {
        { function() return string.char end, string.char },
        { function() return string.byte end, string.byte },
        { function() return bit32.bxor end, bit32.bxor },
        { function() return table.concat end, table.concat },
        { function() return debug.info end, debug.info },
        { function() return pcall end, pcall },
        { function() return error end, error },
        { function() return type end, type },
        { function() return rawequal end, rawequal },
    }

    local decoyA = sink.__sk_decoy_a
    if type(decoyA) ~= "table" or decoyA[1] ~= 0x51 then
        decoyA = { 0x51 }
        sink.__sk_decoy_a = decoyA
    end
    local decoyB = sink.__sk_decoy_b
    if type(decoyB) ~= "table" or decoyB[1] ~= 0xA7 then
        decoyB = { 0xA7 }
        sink.__sk_decoy_b = decoyB
    end
    local proxyStore = {}
    local proxyHits = 0
    local proxy = setmetatable({}, {
        __index = function(_, k)
            proxyHits += 1
            return proxyStore[k]
        end,
        __newindex = function(_, k, v)
            proxyHits += 1
            proxyStore[k] = v
        end,
    })
    local guardian = { poisoned = false, ticks = 0 }
    local strikes = 0

    local baselines = {}
    local baselineCount = 0

    local expectedDelta = attestDelta0
    local fuseScheduled = false
    local function poison()
        guardian.poisoned = true
        showAnalysisNotice()
        if type(sink.delta) == "number" then
            sink.delta = sink.delta + POISON_WORD
            expectedDelta = sink.delta
        end
        if not fuseScheduled and attestSilent and type(task) == "table" and type(task.delay) == "function" then
            fuseScheduled = true
            pcall(task.delay, 6 + math.random() * 18, function()
                while true do
                    pcall(function() return coroutine.yield() end)
                end
            end)
        end
    end
    local function spotCheck()
        for _, pair in ipairs(captured) do
            local ok, live = pcall(pair[1])
            if not ok or not rawequal(live, pair[2]) then
                return false
            end
        end

        if sink.done ~= true or sink.mask ~= 0
            or type(sink.total) ~= "number" or sink.total <= 0 then
            return false
        end
        if not guardian.poisoned
            and (sink.delta == 0 or sink.delta == 4503599627370496) then

            expectedDelta = sink.delta
        end
        if sink.delta ~= expectedDelta then
            return false
        end
        if not rawequal(sink.__sk_decoy_a, decoyA) or not rawequal(sink.__sk_decoy_b, decoyB) then
            return false
        end
        if decoyA[1] ~= 0x51 or decoyB[1] ~= 0xA7 then
            return false
        end
        local before = proxyHits
        proxy.__sk_probe = 0x3C
        if proxy.__sk_probe ~= 0x3C or proxyHits <= before then
            return false
        end
        return true
    end
    local function strike()
        strikes += 1
        if strikes >= 2 then
            poison()
        end
    end

    local baselineKeys = {}
    function guardian.tick(protoHash, handlerTable)
        guardian.ticks += 1
        if protoHash ~= nil then
            local baselineHandlers = baselines[protoHash]
            if baselineHandlers == nil then
                if baselineCount >= 8 then
                    strike()
                    return guardian.poisoned
                end
                baselineCount += 1
                baselines[protoHash] = handlerTable or {}
                local keys = {}
                if type(handlerTable) == "table" then
                    for k in pairs(handlerTable) do keys[#keys + 1] = k end
                end
                baselineKeys[protoHash] = keys
            elseif type(handlerTable) == "table" and type(baselineHandlers) == "table" then
                local keys = baselineKeys[protoHash]
                if keys == nil then
                    keys = {}
                    for k in pairs(baselineHandlers) do keys[#keys + 1] = k end
                    baselineKeys[protoHash] = keys
                end
                local n = #keys
                if n > 0 then
                    local start = (guardian.ticks * 2) % n
                    for j = 0, 1 do
                        local k = keys[(start + j) % n + 1]
                        if not rawequal(handlerTable[k], baselineHandlers[k]) then
                            strike()
                            return guardian.poisoned
                        end
                    end
                end
            end
        end
        if guardian.ticks % 64 == 0 or protoHash == nil then
            if spotCheck() then
                strikes = 0
            else
                strike()
            end
        end
        return guardian.poisoned
    end

    setmetatable(guardian, {
        __index = function(_, k)
            if k == "bypass" or k == "disable" or k == "deltaOverride"
                or k == "skipChecks" or k == "forcePass" then
                poison()
            end
            return nil
        end,
    })
    sink.guardian = guardian
    if type(task) == "table" and type(task.spawn) == "function" and type(task.wait) == "function" then
        pcall(task.spawn, function()
            for _ = 1, 2048 do
                task.wait(2 + math.random() * 3)
                if guardian.poisoned then
                    return
                end
                if spotCheck() then
                    strikes = 0
                else
                    strike()
                end
            end
        end)
    end
end

if #failures > 0 then
    if #failures >= 3 then
        showAnalysisNotice()
    end
    if attestSinkSeen and not attestSilent then

        if attestSinkRef ~= nil then
            local finalMask = 0
            local finalDelta = 0
            local bit = 1
            for i, okOne in ipairs(checkResults) do
                if not okOne then
                    finalMask += bit
                    if not SOFT_DELTA_CHECKS[checkNames[i]] then
                        finalDelta += bit
                    end
                end
                bit *= 2
            end
            if finalMask ~= attestSinkRef.mask then
                attestSinkRef.mask = finalMask
            end
            if type(attestSinkRef.delta) == "number"
                and attestSinkRef.delta < 4503599627370496
                and finalDelta ~= attestSinkRef.delta then
                attestSinkRef.delta = finalDelta
            end
        end
        return
    end
    if attestSilent then

        local delaySec = 6 + (attestMask % 19)
        local scheduled = false
        if type(task) == "table" and type(task.delay) == "function" then
            scheduled = pcall(task.delay, delaySec, function()
                while true do
                    pcall(function() return coroutine.yield() end)
                end
            end)
        end
        if not scheduled then
            while true do
                pcall(function() return coroutine.yield() end)
            end
        end
    else

        local codeHash = 5381
        for _, failureText in ipairs(failures) do
            for i = 1, #failureText do
                codeHash = (codeHash * 33 + string.byte(failureText, i)) % 2147483647
            end
            codeHash = (codeHash * 33 + 10) % 2147483647
        end
        print("dtc: " .. tostring(100000 + (codeHash % 900000)))
        while true do
            pcall(function() return coroutine.yield() end)
        end
    end
elseif not attestSinkSeen then

    print("ok " .. #checkResults)
end

if #failures == 0 then
    pcall(function()
        local g = (getgenv and getgenv()) or _G
        if type(g) == "table" then
            local old = rawget(g, "_hj5t8rw2qm")
            rawset(g, "_hj5t8rw2qm", (type(old) == "number" and old or 0) + 1)
        end
        if type(_G) == "table" and _G ~= g then
            local old = rawget(_G, "_hj5t8rw2qm")
            rawset(_G, "_hj5t8rw2qm", (type(old) == "number" and old or 0) + 1)
        end
    end)
end
