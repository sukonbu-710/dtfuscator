local function two() return 111, 222 end

local a = if 1 < 2 then "yes" else "no"
local b = if false then 1 elseif true then 2 else 3
local c = if false then 1 elseif false then 2 else 3
local d = if true then if false then "x" else "y" else "z"
print("ifexpr", a, b, c, d)

local p, q = if true then two() else two()
print("ifexpr-multi", p, q)

local function id(x) return x end
print("ifexpr-arg", id(if 2 > 1 then "T" else "F"))

local t = { if true then "in" else "out", n = if false then 1 else 2 }
print("ifexpr-table", t[1], t.n)

print("interp-nil", `{nil}`)
print("interp-bool", `{true}/{false}`)
print("interp-num", `{1.5}`, `{10}`)
print("interp-str", `pre-{"mid"}-post`)
local tv = setmetatable({}, { __tostring = function() return "TS!" end })
print("interp-table", `{tv}`)
print("interp-call", `{two()}`)
print("interp-nested", `a{`b{1 + 1}c`}d`)
print("interp-empty", ``)
local localRef = "LR"
print("interp-local", `val={localRef}`)
print("interp-expr", `sum={1 + 2 * 3}`)
