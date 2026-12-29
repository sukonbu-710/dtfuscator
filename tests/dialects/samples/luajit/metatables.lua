local Vec = {}
Vec.__index = Vec
function Vec.new(x, y) return setmetatable({ x = x, y = y }, Vec) end
function Vec:len2() return self.x * self.x + self.y * self.y end
Vec.__add = function(a, b) return Vec.new(a.x + b.x, a.y + b.y) end
Vec.__tostring = function(v) return "(" .. v.x .. "," .. v.y .. ")" end
local v1, v2 = Vec.new(3, 4), Vec.new(1, 2)
print(v1:len2(), tostring(v1 + v2))
local ok, err = pcall(function() error("boom", 0) end)
print(ok, err)
print(jit and jit.version or "no-jit")
