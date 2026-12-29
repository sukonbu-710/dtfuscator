local _routes = {
__ROUTES__
}
local _realTypeof = typeof
local _realType = type
local _players = { LocalPlayer = { UserId = 424242, Name = "Tester" } }
local _services = {
    HttpService = {},
    RunService = { IsStudio = function() return false end },
    Players = _players,
}
game = {
    PlaceId = 123456,
    JobId = "mock-job-id",
    GetService = function(self, name) return _services[name] end,
    HttpGet = function(self, url)
        local path = tostring(url):gsub("^https?://[^/]+", ""):gsub("%?.*$", "")
        local r = _routes[path]
        if r == nil then error("no route: " .. path) end
        return r
    end,
}
workspace = {}
typeof = function(v)
    if v == game then return "Instance" end
    return _realTypeof(v)
end

local _realDebugInfo = debug.info
local _realTraceback = debug.traceback
local _nativeMock = {
    [game.HttpGet] = true,
    [game.GetService] = true,
    [typeof] = true,
}
debug = {
    info = function(target, what)
        if _nativeMock[target] then
            if what == "s" then return "[C]"
            elseif what == "l" then return -1 end
            return nil
        end
        return _realDebugInfo(target, what)
    end,
    traceback = _realTraceback,
}
task = {
    wait = function() return 0 end,
    spawn = function(f, ...) return coroutine.wrap(f)(...) end,
    defer = function(f, ...) return coroutine.wrap(f)(...) end,
    delay = function(_, f) return coroutine.wrap(f)() end,
}
