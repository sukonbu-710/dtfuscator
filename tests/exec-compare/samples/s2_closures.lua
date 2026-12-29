local function fib(n) if n < 2 then return n end return fib(n - 1) + fib(n - 2) end
print("fib", fib(20))
local function isEven(n) if n == 0 then return true end return isOdd(n - 1) end
function isOdd(n) if n == 0 then return false end return isEven(n - 1) end
print("even10", isEven(10), "odd7", isOdd(7))
local function counter(start)
  local v = start
  return function(step) v = v + (step or 1) return v end, function() return v end
end
local inc, get = counter(100)
inc() inc(5) inc(-3)
print("counter", get())
local depth = 0
local function nest(level)
  if level == 0 then return depth end
  depth = depth + 1
  local r = (function(a) return (function(b) return nest(level - 1) + a + b end)(level * 2) end)(level)
  depth = depth - 1
  return r
end
print("nest", nest(6))
local apply = function(f, x) return f(x) end
print("apply", apply(function(x) return x * x end, 9))
local memo = {}
local function mfib(n)
  if memo[n] then return memo[n] end
  local r = n < 2 and n or (mfib(n - 1) + mfib(n - 2))
  memo[n] = r
  return r
end
print("mfib", mfib(25))
