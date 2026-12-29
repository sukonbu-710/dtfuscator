local out = {}
local counts = {}
for i = 1, 300 do
  local a = "PlayerGui"
  local b = "This is a longer literal string used repeatedly!"
  local c = "An even longer literal string that definitely exceeds eighty bytes in total length for sure!!"
  counts[a] = (counts[a] or 0) + 1
  counts[b] = (counts[b] or 0) + 1
  if a == "PlayerGui" and #b == 48 and #c == 93 then
    out[#out + 1] = a .. ":" .. i
  end
  local t = { name = "ItemTemplate", desc = "Short" }
  out[#out + 1] = t.name .. "/" .. t.desc .. "/" .. `idx={i}`
end
local acc = 0
for k, v in pairs(counts) do acc += v * #k end
print("S12", #out, out[1], out[2], out[#out], acc)
