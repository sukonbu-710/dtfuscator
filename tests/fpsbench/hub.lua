local RunService = game:GetService("RunService")
local acc = 0
local state = { n = 0, pos = { x = 0, y = 0 } }
local function onFrame(dt)
    state.n = state.n + 1
    state.pos.x = state.pos.x + dt * 16
    state.pos.y = math.sin(state.pos.x * 0.1) * 5
    acc = acc + dt * state.n + state.pos.y
    if acc > 1e12 then acc = 0 end
    game.__acc = acc
end
RunService.Heartbeat:Connect(onFrame)
__hubAcc = function() return acc end
