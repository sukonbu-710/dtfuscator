local function counter(start)
  local n = start
  return function(step)
    n = n + (step or 1)
    return n
  end
end
local c1, c2 = counter(0), counter(100)
print(c1(), c1(), c1(10), c2())
local function fib(n)
  if n < 2 then return n end
  return fib(n - 1) + fib(n - 2)
end
print(fib(15))
local function varargs(...)
  local args = { ... }
  local sum = 0
  for i = 1, select("#", ...) do sum = sum + (args[i] or 0) end
  return select("#", ...), sum
end
print(varargs(1, 2, 3))
print(varargs(10, nil, 30))
local function multi() return 1, 2, 3 end
local a, b, c = multi()
print(a, b, c)
print((multi()))
local fns = {}
for i = 1, 3 do fns[i] = function() return i * 100 end end
print(fns[1](), fns[2](), fns[3]())
