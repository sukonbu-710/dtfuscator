local fn = loadstring("return 40 + 2")
print(fn())
local chunk = loadstring("local t = {} for i=1,3 do t[i] = i*i end return table.concat(t, ',')")
print(chunk())
print(setfenv and "has-setfenv" or "no-setfenv")
local env = { x = 99 }
local f = loadstring("return x + 1")
setfenv(f, env)
print(f())
