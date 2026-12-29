local score = 10
score += 5
score -= 3
score *= 4
score /= 2
print(score)
local t = { hp = 100, name = "npc" }
t.hp -= 30
t.hp += 5
print(t.hp, t.name)
local arr = { 1, 2, 3 }
arr[2] += 40
print(arr[1], arr[2], arr[3])
local s = "ab"
s ..= "cd"
print(s)
local n = 2
n ^= 3
print(n)
