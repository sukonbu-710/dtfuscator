local Window = {}
Window.__index = Window
function Window.new(x, y)
	return setmetatable({ x = x, y = y, w = 200, h = 120, visible = true }, Window)
end
function Window:moveTo(x, y)
	self.x = x
	self.y = y
end
function Window:contains(px, py)
	return px >= self.x and px <= self.x + self.w and py >= self.y and py <= self.y + self.h
end
function Window:center()
	return self.x + self.w / 2, self.y + self.h / 2
end
function Window:describe()
	return self.x .. "," .. self.y
end

local win = Window.new(100, 80)
local sum = 0
local frames = 3600
local t0 = os.clock()
for frame = 1, frames do
	for i = 1, 30 do
		win:moveTo(100 + i, 80 + (frame % 5))
		if win:contains(150, 100) then sum += 1 end
		local cx, cy = win:center()
		sum += cx + cy
		if i == 30 then sum += #win:describe() end
	end
end
local dt = os.clock() - t0
print("bench_e", string.format("%.3f", dt), string.format("%.4f", sum))
