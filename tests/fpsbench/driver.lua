collectgarbage("collect")
collectgarbage("collect")
print("HEAP_KB_AFTER_LOAD", string.format("%.1f", collectgarbage("count")))
local t0 = os.clock()
for i = 1, 3600 do __fireHeartbeat(1 / 60) end
local dt = os.clock() - t0
collectgarbage("collect")
collectgarbage("collect")
print("FRAME3600_SEC", string.format("%.6f", dt))
print("HEAP_KB_AFTER_FRAMES", string.format("%.1f", collectgarbage("count")))
print("ACC", string.format("%.4f", (__hubAcc and __hubAcc()) or game.__acc or -1))
print("GLOBALS", __globalKeys())
print("ATTEST", type(_mzq4x8kv2n), "TOKEN", type(__SK_TOKEN))
