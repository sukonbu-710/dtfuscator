print(bit32.band(12, 10), bit32.bor(12, 10), bit32.bxor(12, 10))
print(bit32.lshift(1, 20), bit32.rshift(0xFF00, 8), bit32.bnot(0))
print(bit32.lrotate(0x12345678, 8), bit32.extract(0xABCD, 4, 8))
print(bit32.replace(0, 0xF, 4, 4), bit32.countlz(1), bit32.byteswap(0x12345678))
