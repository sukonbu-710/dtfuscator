local a = 17 // 5
local b = 17 % 5
local c = (6 & 3) | (8 ~ 5)
local d = 1 << 10
local e = 0xFF00 >> 4
local f = ~0x0F
local g = -7 // 2
local h = 2 ^ 10
local i = 100 / 8
print(a, b, c, d, e, f, g, h, i)
local big = 123456789 * 987
print(big, big // 1000, big % 1000)
local x = 5
x = x * 3 + 1
print(x, x // 3, -x // 3)
print(10 // 3 * 3 + 10 % 3)
print((1 << 31) - 1, (255 & 0x0F) << 2)
