local _lead = 0;
local x: number = 41;
local y: string = "typed"
local z: { a: number, b: string? } = { a = 1, b = "s" }

type Point = { x: number, y: number }
export type Vec = { x: number, y: number }
type Fn = (number, string) -> boolean
type Maybe<T> = T | nil
type Pair<T, U> = { first: T, second: U }

local function add(a: number, b: number): number
  return a + b
end

local function identity<T>(v: T): T
  return v
end

local M = {}
function M:double(n: number): number
  return n * 2
end

local pt: Point = { x = 3, y = 4 }
local asserted = (pt.x :: number) + 1
local tof: string = typeof(pt)

local holder = {}
holder.export = 99
local export = holder.export + 1
local tbl = { export = 7, type = 8 }
local function getExport(): number
  return holder.export
end
function holder:export(): number
  return 5
end

local sum1 = 0
for _, v in { 10, 20, 30 } do sum1 += v end
local sum2 = 0
for _, v in pairs({ 1, 2, 3 }) do sum2 += v end
local sum3 = 0
for _, v in ipairs({ 4, 5, 6 }) do sum3 += v end
local kt = { a = 1, b = 2 }
local sum4 = 0
for _, v in next, kt do sum4 += v end
local function iter(state, ctrl)
  local n = (ctrl or 0) + 1
  if n <= 3 then return n, n * n end
  return nil
end
local sum5 = 0
for _, v in iter, nil do sum5 += v end

local bin = 0b1010
local sep = 1_000_000
local hexsep = 0xFF_FF

print("types", x + add(1, 2), y, z.a, z.b, asserted, tof, identity("id"), M:double(21))
print("export", export, tbl.export, tbl.type, type(getExport()), holder:export())
print("iter", sum1, sum2, sum3, sum4, sum5)
print("nums", bin, sep, hexsep);
