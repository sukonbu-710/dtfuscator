local Vec = {}
Vec.__index = Vec
function Vec.new(x, y) return setmetatable({ x = x, y = y }, Vec) end
function Vec:len2() return self.x * self.x + self.y * self.y end
Vec.__add = function(a, b) return Vec.new(a.x + b.x, a.y + b.y) end
Vec.__tostring = function(v) return "(" .. v.x .. "," .. v.y .. ")" end
local v1, v2 = Vec.new(3, 4), Vec.new(1, 2)
print(v1:len2(), tostring(v1 + v2))
local proxy = setmetatable({}, {
  __index = function(_, k) return "dyn:" .. k end,
  __newindex = function(t, k, v) rawset(t, "stored_" .. k, v) end,
})
proxy.foo = 1
print(proxy.bar, proxy.stored_foo)
local ok, err = pcall(function() error("boom", 0) end)
print(ok, err)
local ok2, res = pcall(function() return 42 end)
print(ok2, res)
print(type(v1), getmetatable(v1) == Vec)
