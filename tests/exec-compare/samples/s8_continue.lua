local out = {}

local s1 = 0
for i = 1, 10 do
  if i % 3 == 0 then continue end
  s1 += i
end
out[#out + 1] = s1

local s2 = 0
for _, v in ipairs({ 5, 10, 15, 20 }) do
  if v == 15 then continue end
  s2 += v
end
out[#out + 1] = s2

local s3, i = 0, 0
while i < 6 do
  i += 1
  if i == 3 then continue end
  s3 += i
end
out[#out + 1] = s3

local s4, j = 0, 0
repeat
  j += 1
  if j < 3 then continue end
  s4 += j
until j >= 5
out[#out + 1] = s4

local s5 = 0
for a = 1, 3 do
  for b = 1, 3 do
    if b == 2 then continue end
    s5 += a * b
  end
end
out[#out + 1] = s5

local fns = {}
for k = 1, 4 do
  local v = k * 10
  if k == 2 then continue end
  fns[#fns + 1] = function() return v end
end
local caps = {}
for _, f in ipairs(fns) do caps[#caps + 1] = f() end
out[#out + 1] = table.concat(caps, ",")

local s6 = 0
for k = 1, 3 do
  s6 += k
  continue
end
out[#out + 1] = s6

local s7 = 0
for k = 1, 100 do
  if k % 2 == 0 then continue end
  if k > 7 then break end
  s7 += k
end
out[#out + 1] = s7

print(table.concat(out, "|"))
