local Players = game:GetService("Players")
local me = Players.LocalPlayer
local okFetch, body = pcall(function()
    return game:HttpGet("https://sk-konbu.site/status/secret.txt")
end)
local enabled = okFetch and type(body) == "string" and string.lower(string.match(body, "^%s*(.-)%s*$") or "") == "true"
if not enabled then
    local gui = Instance.new("ScreenGui")
    gui.Name = "StatusGui"
    gui.ResetOnSpawn = false
    gui.IgnoreGuiInset = true
    local label = Instance.new("TextLabel")
    label.AnchorPoint = Vector2.new(0.5, 0.5)
    label.Position = UDim2.new(0.5, 0, 0.5, 0)
    label.Size = UDim2.new(0, 280, 0, 48)
    label.BackgroundColor3 = Color3.fromRGB(20, 24, 38)
    label.BackgroundTransparency = 0.1
    label.TextColor3 = Color3.fromRGB(255, 255, 255)
    label.Font = Enum.Font.GothamBold
    label.TextSize = 16
    label.Text = "現在はご利用いただけません"
    label.Parent = gui
    local corner = Instance.new("UICorner")
    corner.CornerRadius = UDim.new(0, 10)
    corner.Parent = label
    local parent = nil
    if gethui then
        local okH, h = pcall(gethui)
        if okH and h then
            parent = h
        end
    end
    if not parent then
        parent = me:FindFirstChildOfClass("PlayerGui")
    end
    gui.Parent = parent
    task.wait(3)
    gui:Destroy()
    return
end
local function main()
local function findIrish()
    local pg = me:FindFirstChildOfClass("PlayerGui")
    if pg and pg:FindFirstChild("Irish") then
        return pg.Irish
    end
    local ok, cg = pcall(function()
        return game:GetService("CoreGui")
    end)
    if ok and cg and cg:FindFirstChild("Irish") then
        return cg.Irish
    end
    if gethui then
        local ok2, h = pcall(gethui)
        if ok2 and h and h:FindFirstChild("Irish") then
            return h.Irish
        end
    end
    return nil
end
local irish = findIrish()
while not irish do
    task.wait(0.25)
    irish = findIrish()
end
local frame = irish:WaitForChild("Frame", 5)
if not frame then
    return
end
local wasEnabled = nil
if irish:IsA("ScreenGui") then
    wasEnabled = irish.Enabled
    irish.Enabled = false
else
    frame.Visible = false
end
local function findByText(root, text)
    for _, v in ipairs(root:GetDescendants()) do
        if (v:IsA("TextLabel") or v:IsA("TextButton") or v:IsA("TextBox")) and v.Text == text then
            return v
        end
    end
    return nil
end
local function findByTextContains(root, part)
    for _, v in ipairs(root:GetDescendants()) do
        if (v:IsA("TextLabel") or v:IsA("TextButton") or v:IsA("TextBox")) and string.find(v.Text, part, 1, true) then
            return v
        end
    end
    return nil
end
local function directChildOf(page, obj)
    local node = obj
    while node and node.Parent ~= page do
        node = node.Parent
    end
    return node
end
local title = findByTextContains(frame, "Irish")
if title then
    title.Text = "Private Lagger"
end
local madeBy = findByTextContains(frame, "Made By")
if madeBy then
    madeBy:Destroy()
end
local mainTab = findByText(frame, "Main")
if mainTab then
    mainTab.Text = "メイン"
end
local settingsTab = findByText(frame, "Settings")
if settingsTab then
    settingsTab.Text = "設定"
end
local function pageOf(obj)
    local node = obj
    while node and node.Parent and node.Parent.Parent ~= frame do
        node = node.Parent
    end
    return node
end
local autoLabel = findByText(frame, "auto left")
local mainPage = nil
if autoLabel then
    mainPage = pageOf(autoLabel)
end
local keybindsLabel = findByText(frame, "Keybinds")
local settingsPage = nil
if keybindsLabel then
    settingsPage = pageOf(keybindsLabel)
end
local keep = {}
if mainPage then
    local zero = findByText(mainPage, "0.00")
    if zero then
        keep[directChildOf(mainPage, zero)] = true
    end
    local inactive = nil
    for _, v in ipairs(mainPage:GetDescendants()) do
        if v:IsA("TextButton") and v.Text == "INACTIVE" then
            inactive = v
            break
        end
    end
    if inactive then
        keep[inactive] = true
    end
end
if settingsPage then
    local speed = findByText(settingsPage, "Speed")
    if speed then
        keep[directChildOf(settingsPage, speed)] = true
    end
end
local deleted = 0
local function del(obj, label)
    if obj and (obj == frame or obj == irish or obj == mainPage or obj == settingsPage or keep[obj]) then
        return
    end
    if obj then
        for k in pairs(keep) do
            if k:IsDescendantOf(obj) then
                return
            end
        end
    end
    if obj then
        deleted = deleted + 1
        obj:Destroy()
    else
    end
end
if mainPage then
    if autoLabel then
        del(directChildOf(mainPage, autoLabel), "auto left / auto right")
    end
    local tp = findByText(mainPage, "TP")
    del(tp, "TP")
end
if settingsPage then
    local autoPlay = findByText(settingsPage, "Auto Play Speeds")
    if autoPlay then
        del(directChildOf(settingsPage, autoPlay), "Auto Play Speeds")
    end
    local keybinds = findByText(settingsPage, "Keybinds")
    if keybinds then
        del(directChildOf(settingsPage, keybinds), "Keybinds")
    end
    local scale = findByText(settingsPage, "Scale")
    if scale then
        del(directChildOf(settingsPage, scale), "Scale")
    end
    for _, child in ipairs(settingsPage:GetChildren()) do
        if child:IsA("Frame") and #child:GetChildren() == 0 and child.Size.Y.Scale == 0 and child.Size.Y.Offset <= 2 then
            del(child, "区切り線")
        end
    end
end
task.wait(0.1)
local headerH = 60
local tabH = 34
if title then
    local node = title
    while node and node.Parent ~= frame do
        node = node.Parent
    end
    if node and node:IsA("GuiObject") then
        headerH = node.Size.Y.Offset > 0 and node.Size.Y.Offset or node.AbsoluteSize.Y
    end
end
if mainTab then
    local node = mainTab
    while node and node.Parent ~= frame do
        node = node.Parent
    end
    if node and node:IsA("GuiObject") then
        tabH = node.Size.Y.Offset > 0 and node.Size.Y.Offset or node.AbsoluteSize.Y
    end
end
local contentH = 0
if mainPage then
    local layout = mainPage:FindFirstChildOfClass("UIListLayout")
    local padTop, padBottom = 0, 0
    local padding = mainPage:FindFirstChildOfClass("UIPadding")
    if padding then
        padTop = padding.PaddingTop.Offset
        padBottom = padding.PaddingBottom.Offset
    end
    if layout then
        local sum = 0
        local count = 0
        for _, child in ipairs(mainPage:GetChildren()) do
            if child:IsA("GuiObject") and child.Visible then
                sum = sum + child.Size.Y.Offset
                count = count + 1
            end
        end
        if count > 0 then
            contentH = sum + layout.Padding.Offset * (count - 1) + padTop + padBottom
        else
            contentH = layout.AbsoluteContentSize.Y + padTop + padBottom
        end
    end
end
if contentH > 0 then
    local s = frame.Size
    frame.Size = UDim2.new(s.X.Scale, s.X.Offset + 20, 0, headerH + tabH + contentH)
end
if irish:IsA("ScreenGui") then
    irish.Enabled = wasEnabled ~= false
else
    frame.Visible = true
end
end
pcall(main)
