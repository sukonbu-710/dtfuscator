local dragging = false
local dragX, dragY = 0, 0
local startX, startY = 100, 80
local posX, posY = 100, 80
local counter = 0

local function onBegan(x, y)
	dragging = true
	dragX, dragY = x, y
	startX, startY = posX, posY
end
local function onChanged(x, y)
	if dragging then
		posX = startX + (x - dragX)
		posY = startY + (y - dragY)
		counter += 1
	end
end
local function onEnded()
	dragging = false
end
local function makeAdder(n)
	local acc = n
	return function(x)
		acc += x
		return acc
	end
end
local adder = makeAdder(0)

local sum = 0
local frames = 3600
local t0 = os.clock()
for frame = 1, frames do
	onBegan(150, 100)
	for i = 1, 40 do
		onChanged(150 + i, 100 + i)
		sum += adder(1)
	end
	onEnded()
	sum += posX + posY + counter % 10
end
local dt = os.clock() - t0
print("bench_f", string.format("%.3f", dt), string.format("%.4f", sum))
