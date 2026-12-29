local function add(a, b) return a + b end
local function clamp(v, lo, hi)
	if v < lo then return lo end
	if v > hi then return hi end
	return v
end
local function lerp(a, b, t) return a + (b - a) * t end
local function pair(x) return x, x * 2 end
local function tick() return 1 end

local sum = 0
local frames = 3600
local t0 = os.clock()
for frame = 1, frames do
	for i = 1, 50 do
		local v = add(i, frame % 7)
		v = clamp(v, 0, 40)
		v = lerp(v, 100, 0.1)
		local a, b = pair(v)
		sum += a + b + tick()
	end
end
local dt = os.clock() - t0
print("bench_d", string.format("%.3f", dt), string.format("%.4f", sum))
