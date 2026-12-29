local bit = require("bit")
print(bit.band(12, 10), bit.bor(12, 10), bit.bxor(12, 10))
print(bit.lshift(1, 20), bit.rshift(0xFF00, 8), bit.bnot(0))
print(bit.rol(0x12345678, 8), bit.bswap(0x12345678))
print(bit.tohex(0xABCD, 4), bit.tobit(0xFFFFFFFF))
local t = {}
for i = 1, 100 do t[i] = bit.bxor(i, 0x5A) end
local s = 0
for i = 1, 100 do s = s + t[i] end
print(s)
