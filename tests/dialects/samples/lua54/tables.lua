local t = { 10, 20, 30, name = "dt", [100] = "x" }
print(#t, t.name, t[100])
table.insert(t, 40)
table.insert(t, 2, 15)
print(table.concat(t, ",", 1, #t))
table.remove(t, 1)
print(table.concat(t, ",", 1, #t))
local keys = {}
for k in pairs(t) do if type(k) == "string" then keys[#keys + 1] = k end end
table.sort(keys)
print(table.concat(keys, ";"))
local nums = { 5, 3, 8, 1, 9, 2 }
table.sort(nums, function(a, b) return a > b end)
print(table.concat(nums, " "))
local m = {}
for i = 1, 3 do m[i] = {} for j = 1, 3 do m[i][j] = i * j end end
print(m[2][3], m[3][2])
local unpacked = table.pack(1, "a", true, nil, 5)
print(unpacked.n)
print(table.unpack({ 7, 8, 9 }))
