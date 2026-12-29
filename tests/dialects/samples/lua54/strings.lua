local s = "hello, world"
print(s:upper(), s:sub(1, 5), #s)
print(string.format("%05d|%.2f|%x", 42, 3.14159, 255))
print(("abc"):rep(3))
print(s:gsub("o", "0"))
print(string.byte("A"), string.char(66, 67))
for w in ("one two three"):gmatch("%a+") do io.write(w, ";") end
print()
local t = {}
for i = 1, 4 do t[#t + 1] = string.char(96 + i) end
print(table.concat(t, "-"))
print(("x=42;y=7"):match("x=(%d+)"))
print(string.find("hello", "ll"))
print(("  trim  "):gsub("^%s+", ""):gsub("%s+$", ""))
