local classParents = {
    ScreenGui = "GuiObject", Frame = "GuiObject", TextLabel = "GuiObject",
    TextButton = "GuiObject", TextBox = "GuiObject", PlayerGui = "Instance",
    CoreGui = "Instance", Player = "Instance", UIPadding = "Instance",
    UIListLayout = "Instance", UICorner = "Instance", UIStroke = "Instance",
    UIScale = "Instance",
}
local methods = {}
local mt = {}
local function isA(self, class)
    local c = self.ClassName
    while c do
        if c == class then return true end
        c = classParents[c]
    end
    return false
end
methods.IsA = isA
function methods.FindFirstChild(self, name)
    for _, ch in ipairs(self._children) do
        if ch.Name == name then return ch end
    end
    return nil
end
function methods.FindFirstChildOfClass(self, class)
    for _, ch in ipairs(self._children) do
        if ch.ClassName == class then return ch end
    end
    return nil
end
function methods.WaitForChild(self, name)
    return self:FindFirstChild(name)
end
function methods.GetChildren(self)
    local out = {}
    for i, ch in ipairs(self._children) do out[i] = ch end
    return out
end
function methods.GetDescendants(self)
    local out = {}
    local function walk(node)
        for _, ch in ipairs(node._children) do
            out[#out + 1] = ch
            walk(ch)
        end
    end
    walk(self)
    return out
end
function methods.IsDescendantOf(self, ancestor)
    local node = self.Parent
    while node do
        if node == ancestor then return true end
        node = node.Parent
    end
    return false
end
function methods.Destroy(self)
    self._destroyed = true
    local p = rawget(self, "_parent")
    if p then
        for i, ch in ipairs(p._children) do
            if ch == self then table.remove(p._children, i) break end
        end
        rawset(self, "_parent", nil)
    end
end
mt.__index = function(self, key)
    if key == "Parent" then return rawget(self, "_parent") end
    local m = methods[key]
    if m then return m end
    local child = methods.FindFirstChild(self, key)
    if child then return child end
    return nil
end
mt.__newindex = function(self, key, value)
    if key == "Parent" then
        local old = rawget(self, "_parent")
        if old then
            for i, ch in ipairs(old._children) do
                if ch == self then table.remove(old._children, i) break end
            end
        end
        rawset(self, "_parent", value)
        if value then value._children[#value._children + 1] = self end
    else
        rawset(self, key, value)
    end
end
local function newInst(class, name)
    local o = setmetatable({}, mt)
    rawset(o, "ClassName", class)
    rawset(o, "Name", name or class)
    rawset(o, "_children", {})
    rawset(o, "_parent", nil)
    rawset(o, "Visible", true)
    rawset(o, "Enabled", true)
    rawset(o, "Text", "")
    rawset(o, "Size", UDim2.new(0, 0, 0, 0))
    rawset(o, "Position", UDim2.new(0, 0, 0, 0))
    rawset(o, "AbsoluteSize", Vector2.new(0, 0))
    rawset(o, "AbsolutePosition", Vector2.new(0, 0))
    rawset(o, "LayoutOrder", 0)
    return o
end
Instance = { new = function(class) return newInst(class) end }
UDim = { new = function(s, o) return { Scale = s, Offset = o } end }
UDim2 = { new = function(xs, xo, ys, yo)
    return { X = { Scale = xs, Offset = xo }, Y = { Scale = ys, Offset = yo } }
end }
Vector2 = { new = function(x, y) return { X = x, Y = y } end }
Color3 = { fromRGB = function(r, g, b) return { r, g, b } end }
Enum = setmetatable({}, { __index = function(_, k)
    return setmetatable({}, { __index = function(_, k2) return k .. "." .. k2 end })
end })
task = {
    wait = function() return 0 end,
    spawn = function(f, ...) return coroutine.wrap(f)(...) end,
    defer = function(f, ...) return coroutine.wrap(f)(...) end,
    delay = function(_, f) return coroutine.wrap(f)() end,
}
local function mk(class, name, parent, text, sizeY)
    local o = newInst(class, name)
    if text then o.Text = text end
    if sizeY then o.Size = UDim2.new(1, 0, 0, sizeY) end
    o.Parent = parent
    return o
end

local playerGui = newInst("PlayerGui", "PlayerGui")
local coreGui = newInst("CoreGui", "CoreGui")
local irish = mk("ScreenGui", "Irish", playerGui)
local frame = mk("Frame", "Frame", irish)
frame.Size = UDim2.new(0, 230, 0, 356)
local header = mk("Frame", "Frame", frame, nil, 60)
local title = mk("TextLabel", "TextLabel", header, "Irish DNS Lagger", 20)
local madeBy = mk("TextLabel", "TextLabel", header, "Made By: Certz/Cuffem", 14)
mk("Frame", "Frame", header, nil, 1)
local tab = mk("Frame", "Frame", frame, nil, 34)
local mainTab = mk("TextButton", "TextButton", tab, "Main", 26)
local settingsTab = mk("TextButton", "TextButton", tab, "Settings", 26)
local pages = mk("Frame", "Frame", frame)
local mainPage = mk("Frame", "Frame", pages)
local pad1 = mk("UIPadding", "UIPadding", mainPage)
pad1.PaddingTop = UDim.new(0, 10)
pad1.PaddingBottom = UDim.new(0, 10)
local layout1 = mk("UIListLayout", "UIListLayout", mainPage)
layout1.Padding = UDim.new(0, 8)
layout1.AbsoluteContentSize = Vector2.new(206, 100)
local zeroSection = mk("Frame", "Frame", mainPage, nil, 32)
local zeroLabel = mk("TextLabel", "TextLabel", zeroSection, "0.00", 32)
local inactive = mk("TextButton", "TextButton", mainPage, "INACTIVE", 42)
local autoSection = mk("Frame", "Frame", mainPage, nil, 76)
local autoLeft = mk("TextButton", "TextButton", autoSection, "", 76)
mk("TextLabel", "TextLabel", autoLeft, "auto left", 18)
local autoRight = mk("TextButton", "TextButton", autoSection, "", 76)
mk("TextLabel", "TextLabel", autoRight, "auto right", 18)
local tp = mk("TextButton", "TextButton", mainPage, "TP", 34)
local settingsPage = mk("Frame", "Frame", pages)
settingsPage.Visible = false
local pad2 = mk("UIPadding", "UIPadding", settingsPage)
pad2.PaddingTop = UDim.new(0, 10)
pad2.PaddingBottom = UDim.new(0, 10)
local layout2 = mk("UIListLayout", "UIListLayout", settingsPage)
layout2.Padding = UDim.new(0, 8)
layout2.AbsoluteContentSize = Vector2.new(206, 100)
local keybinds = mk("Frame", "Frame", settingsPage, nil, 32)
mk("TextLabel", "TextLabel", keybinds, "Keybinds", 32)
local divider1 = mk("Frame", "Frame", settingsPage, nil, 1)
local scaleRow = mk("Frame", "Frame", settingsPage, nil, 32)
mk("TextLabel", "TextLabel", scaleRow, "Scale", 32)
local speedSection = mk("Frame", "Frame", settingsPage, nil, 32)
local speedLabel = mk("TextLabel", "TextLabel", speedSection, "Speed", 32)
local divider2 = mk("Frame", "Frame", settingsPage, nil, 1)
local autoPlay = mk("Frame", "Frame", settingsPage, nil, 32)
mk("TextLabel", "TextLabel", autoPlay, "Auto Play Speeds", 32)

local me = newInst("Player", "Tester")
me.UserId = 424242
playerGui.Parent = me
local players = { LocalPlayer = me }
local services = { Players = players, CoreGui = coreGui }
local httpLog = {}
game = {
    PlaceId = 123456,
    JobId = "mock-job-id",
    GetService = function(self, name) return services[name] end,
    HttpGet = function(self, url)
        httpLog[#httpLog + 1] = tostring(url)
        if tostring(url):find("secret.txt", 1, true) then return "true" end
        if __mockHttp then
            local r = __mockHttp(tostring(url))
            if r ~= nil then return r end
        end
        error("no route: " .. tostring(url))
    end,
}
workspace = {}
gethui = function() return coreGui end
local _realTypeof = typeof
typeof = function(v)
    if v == game then return "Instance" end
    return _realTypeof(v)
end
__KEYSHARE_MOCK__
function __assertIrish()
    local checks = {}
    local function c(name, ok) checks[#checks + 1] = name .. "=" .. tostring(ok == true) end
    c("title", title.Text == "Private Lagger")
    c("madeByGone", madeBy._destroyed == true)
    c("mainTab", mainTab.Text == "メイン")
    c("settingsTab", settingsTab.Text == "設定")
    c("autoGone", autoSection._destroyed == true)
    c("tpGone", tp._destroyed == true)
    c("zeroKept", zeroSection._destroyed ~= true and zeroLabel.Text == "0.00")
    c("inactiveKept", inactive._destroyed ~= true)
    c("keybindsGone", keybinds._destroyed == true)
    c("scaleGone", scaleRow._destroyed == true)
    c("autoPlayGone", autoPlay._destroyed == true)
    c("dividersGone", divider1._destroyed == true and divider2._destroyed == true)
    c("speedKept", speedSection._destroyed ~= true and speedLabel.Text == "Speed")
    c("width", frame.Size.X.Offset == 250)
    c("height", frame.Size.Y.Offset == 196)
    c("enabled", irish.Enabled == true)
    print("RESULT " .. table.concat(checks, " "))
    print("HTTP " .. table.concat(httpLog, " | "))
end
