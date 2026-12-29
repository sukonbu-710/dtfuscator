local function fib(n)
  if n < 2 then return n end
  return fib(n - 1) + fib(n - 2)
end
local t0 = os.clock()
local acc = 0
local tbl = {}
for i = 1, 200000 do
  tbl[i % 512 + 1] = i * 1.5
  acc = acc + tbl[i % 512 + 1] * 2 - i / 3
  if acc > 1e15 then acc = acc % 1000 end
end
local f = fib(22)
print("BENCH_A", string.format("%.6f", os.clock() - t0), string.format("%.4f", acc), f)
