local function countDown(n, acc)
	if n == 0 then return acc end
	return countDown(n - 1, acc + n)
end
local function fib(n)
	if n < 2 then return n end
	return fib(n - 1) + fib(n - 2)
end

local sum = 0
local frames = 3600
local t0 = os.clock()
for frame = 1, frames do
	sum += countDown(50, 0) % 97
	for i = 1, 40 do
		local v = i * 2 + 1
		v = v * 3 - 5
		v = v / 2 + 10
		if v > 50 then v = v - 25 end
		sum += v
	end
	if frame % 600 == 0 then sum += fib(18) end
end
local dt = os.clock() - t0
print("bench_g", string.format("%.3f", dt), string.format("%.4f", sum))
