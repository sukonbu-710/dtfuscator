local acc = 0
local bag = {}
local t0 = os.clock()
for i = 1, 30000 do
  local a = "PlayerGui"
  local b = "This is a longer literal string used repeatedly in the loop!"
  local c = bag[a] or "DefaultProfileName"
  bag[a] = c
  acc += #a + #b + #c
  if a .. "/" .. c == "PlayerGui/DefaultProfileName" then acc += 1 end
end
print("BENCH_C", string.format("%.6f", os.clock() - t0), acc)
