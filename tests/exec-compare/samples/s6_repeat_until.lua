local i = 0
repeat
  i = i + 1
  local doubled = i * 2
until doubled >= 10
print(i)
local j = 0
repeat
  j = j + 1
  local a = j * 2
  local b = 100
until b >= 10
print(j)
local d = 999
local k = 0
repeat
  k = k + 1
  local d = k * 2
until d >= 6
print(k, d)
local m = 0
repeat
  m = m + 1
  local s = "v" .. m
until s == "v3"
print(m)
local total = 0
local n = 0
while n < 5 do
  n = n + 1
  total = total + n
  if n == 3 then break end
end
print(total)
