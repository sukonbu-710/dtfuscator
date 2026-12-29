local producer = coroutine.wrap(function()
  for i = 1, 3 do coroutine.yield(i * i) end
  return "done"
end)
print(producer(), producer(), producer())
local co = coroutine.create(function(a, b)
  local c = coroutine.yield(a + b)
  return c * 2
end)
print(coroutine.status(co))
local ok, v = coroutine.resume(co, 3, 4)
print(ok, v, coroutine.status(co))
local ok2, v2 = coroutine.resume(co, 21)
print(ok2, v2, coroutine.status(co))
local acc = coroutine.wrap(function()
  local sum = 0
  while true do
    local x = coroutine.yield(sum)
    if x == nil then return end
    sum = sum + x
  end
end)
acc()
print(acc(5))
print(acc(7))
