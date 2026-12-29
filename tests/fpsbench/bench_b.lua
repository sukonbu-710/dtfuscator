local state = { pos = { x = 0, y = 0, z = 0 }, targets = {}, speed = 16, enabled = true }
for i = 1, 32 do
  state.targets[i] = { x = i * 3.5, y = i % 7, z = -i * 2.25, hp = 100 - i }
end
local function dist2(a, b)
  local dx = a.x - b.x
  local dy = a.y - b.y
  local dz = a.z - b.z
  return dx * dx + dy * dy + dz * dz
end
local function onFrame(dt)
  state.pos.x = state.pos.x + state.speed * dt
  state.pos.y = math.sin(state.pos.x * 0.1) * 5
  local best, bd = nil, 1e18
  for i = 1, #state.targets do
    local t = state.targets[i]
    if t.hp > 0 then
      local d = dist2(state.pos, t)
      if d < bd then bd = d best = t end
    end
  end
  if best then best.hp = best.hp - dt * 10 end
  return bd
end
local t0 = os.clock()
local acc = 0
for frame = 1, 3600 do
  acc = acc + onFrame(1 / 60)
end
print("BENCH_B", string.format("%.6f", os.clock() - t0), string.format("%.4f", acc))
