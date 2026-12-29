local Vec = {} Vec.__index = Vec
function Vec.new(x, y) return setmetatable({ x = x, y = y }, Vec) end
function Vec:__add(o) return Vec.new(self.x + o.x, self.y + o.y) end
function Vec:__tostring() return "(" .. self.x .. "," .. self.y .. ")" end
function Vec:__eq(o) return self.x == o.x and self.y == o.y end
local a, b = Vec.new(1, 2), Vec.new(3, 4)
print("vec", a + b, a == Vec.new(1, 2), a == b)
local t = { 10, 20, 30, name = "tbl", [true] = "yes" }
print("t", #t, t.name, t[true])
table.insert(t, 40) print("ins", #t, t[4])
table.remove(t, 1) print("rem", #t, t[1])
local keys = {}
for k in pairs({ a = 1, b = 2, c = 3 }) do keys[#keys + 1] = k end
table.sort(keys) print("keys", table.concat(keys, ""))
local nums = { 5, 3, 8, 1, 9, 2 } table.sort(nums) print("sort", table.concat(nums, ","))
local producer = coroutine.create(function()
  for i = 1, 5 do coroutine.yield(i * i) end
  return "done"
end)
local out = {}
while coroutine.status(producer) ~= "dead" do
  local ok, v = coroutine.resume(producer)
  if ok and v ~= nil then out[#out + 1] = v end
end
print("co", table.concat(out, ","))
local function iter(t2)
  local i = 0
  return function() i = i + 1 return t2[i] end
end
local sum = 0
for v in iter({ 4, 8, 15, 16, 23, 42 }) do sum = sum + v end
print("iter", sum)
local proxy = setmetatable({}, { __index = function(_, k) return "missing:" .. k end })
print("proxy", proxy.foo, proxy.bar)
local frozen = setmetatable({}, { __newindex = function() error("frozen") end })
print("frozen", (pcall(function() frozen.x = 1 end)))
print("raw", rawget({ a = 5 }, "a"), rawlen({ 1, 2, 3 }))
