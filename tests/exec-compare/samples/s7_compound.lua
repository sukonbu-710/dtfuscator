local log = {}
local function rec(s) log[#log + 1] = s end

local a = 10
a += 5
a -= 3
a *= 4
a /= 8
a %= 4
a ^= 3
a //= 2
print("arith", a)

local s = "x"
s ..= "y"
s ..= "z"
print("concat", s)

local calls = 0
local t = { v = 100 }
local function idx() calls += 1 return "v" end
local function rhs() rec("rhs") return 23 end
t[idx()] += rhs()
print("index-once", calls, t.v)

local order = {}
local function objf() order[#order + 1] = "obj" return t end
local function idxf() order[#order + 1] = "idx" return "v" end
local function valf() order[#order + 1] = "val" return 1 end
objf()[idxf()] += valf()
print("order", table.concat(order, ","), t.v)

local m = { n = 7 }
m.n *= 6
print("member", m.n)

local up = 1
local function bump() up += 10 end
bump()
bump()
print("upvalue", up)

G7 = 5
G7 += 2
print("global", G7)
G7 = nil

local acc = 0
for i = 1, 5 do
  acc += i * 2
end
print("loop", acc)
print("log", table.concat(log, ","))
