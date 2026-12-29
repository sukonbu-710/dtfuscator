local flags = 0x0F
local masked = flags & 0x03
local raised = masked | 0x10
local flipped = raised ~ 0x1F
print(masked, raised, flipped)
print(100 // 7, 100 % 7, 3 << 5, 256 >> 2)
print(~5)
local acc = 0
for i = 1, 10 do acc = acc + (i & 1) end
print(acc)
