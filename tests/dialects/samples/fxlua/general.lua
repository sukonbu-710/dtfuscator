local entities = {}
local function spawn(name, hp)
  local e = { name = name, hp = hp, alive = true }
  entities[#entities + 1] = e
  return e
end
local a = spawn("alpha", 50)
local b = spawn("bravo", 80)
local function damage(e, amount)
  e.hp = e.hp - amount
  if e.hp <= 0 then e.alive = false end
  return e.alive
end
print(damage(a, 20), a.hp)
print(damage(a, 40), a.hp, a.alive)
local names = {}
for _, e in ipairs(entities) do names[#names + 1] = e.name .. ":" .. e.hp end
print(table.concat(names, " "))
local co = coroutine.wrap(function()
  for i = 1, 2 do coroutine.yield("tick" .. i) end
end)
print(co(), co())
