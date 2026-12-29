local cases = {}
local function case(name, fn)
	cases[#cases + 1] = { name = name, fn = fn }
end

local function fmtUDim2(u)
	return string.format("{%g,%g},{%g,%g}", u.X.Scale, u.X.Offset, u.Y.Scale, u.Y.Offset)
end
local function fmtV2(v)
	return string.format("%g,%g", v.X, v.Y)
end
local function fmtV3(v)
	return string.format("%g,%g,%g", v.X, v.Y, v.Z)
end

local UIS = game:GetService("UserInputService")
local RunService = game:GetService("RunService")
local TweenService = game:GetService("TweenService")
local Players = game:GetService("Players")

local function makeGui()
	local gui = Instance.new("ScreenGui")
	gui.Name = "TestGui"
	gui.Parent = Players.LocalPlayer:WaitForChild("PlayerGui")
	local frame = Instance.new("Frame")
	frame.Name = "Main"
	frame.Size = UDim2.fromOffset(200, 120)
	frame.Position = UDim2.fromOffset(100, 80)
	frame.Parent = gui
	return gui, frame
end

case("drag_inputbegan_uis_changed", function()

	local gui, frame = makeGui()
	local dragging = false
	local dragStart, startPos
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1
			or input.UserInputType == Enum.UserInputType.Touch then
			dragging = true
			dragStart = input.Position
			startPos = frame.Position
		end
	end)
	UIS.InputChanged:Connect(function(input)
		if dragging and (input.UserInputType == Enum.UserInputType.MouseMovement
			or input.UserInputType == Enum.UserInputType.Touch) then
			local delta = input.Position - dragStart
			frame.Position = UDim2.new(
				startPos.X.Scale, startPos.X.Offset + delta.X,
				startPos.Y.Scale, startPos.Y.Offset + delta.Y)
		end
	end)
	UIS.InputEnded:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1
			or input.UserInputType == Enum.UserInputType.Touch then
			dragging = false
		end
	end)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100))
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 190, 140, 40, 40))
	print("pos1", fmtUDim2(frame.Position), dragging)
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 170, 120, -20, -20))
	print("pos2", fmtUDim2(frame.Position))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 170, 120))
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 300, 300, 130, 180))
	print("pos3", fmtUDim2(frame.Position), dragging)
	gui:Destroy()
end)

case("drag_touch", function()
	local gui, frame = makeGui()
	local dragging, dragStart, startPos = false, nil, nil
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.Touch then
			dragging = true
			dragStart = input.Position
			startPos = frame.Position
		end
	end)
	UIS.InputChanged:Connect(function(input)
		if dragging and input.UserInputType == Enum.UserInputType.Touch then
			local d = input.Position - dragStart
			frame.Position = UDim2.fromOffset(startPos.X.Offset + d.X, startPos.Y.Offset + d.Y)
		end
	end)
	UIS.InputEnded:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.Touch then dragging = false end
	end)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.Touch, Enum.UserInputState.Begin, 120, 90))
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.Touch, Enum.UserInputState.Change, 160, 130, 40, 40))
	print("touchpos", fmtUDim2(frame.Position), dragging)
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.Touch, Enum.UserInputState.End, 160, 130))
	print("touchend", dragging)
	gui:Destroy()
end)

case("drag_input_changed_on_object", function()

	local gui, frame = makeGui()
	local dragging = false
	local dragInput, dragStart, startPos
	local function update(input)
		local delta = input.Position - dragStart
		frame.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
	end
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			dragStart = input.Position
			startPos = frame.Position
			input.Changed:Connect(function()
				if input.UserInputState == Enum.UserInputState.End then
					dragging = false
				end
			end)
		end
	end)
	frame.InputChanged:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseMovement then
			dragInput = input
		end
	end)
	UIS.InputChanged:Connect(function(input)
		if input == dragInput and dragging then
			update(input)
		end
	end)
	local began = __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100)
	__mock.guiInput(frame, "InputBegan", began)
	local move = __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 200, 160, 50, 60)
	__mock.guiInput(frame, "InputChanged", move)
	__mock.uisInput("InputChanged", move)
	print("pos", fmtUDim2(frame.Position), dragging)
	began.UserInputState = Enum.UserInputState.End
	began.Changed:_fire()
	print("afterEnd", dragging)
	gui:Destroy()
end)

case("drag_getmouselocation_renderstepped", function()
	local gui, frame = makeGui()
	local dragging = false
	local offset = Vector2.zero
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			local mouse = UIS:GetMouseLocation()
			offset = mouse - frame.AbsolutePosition
		end
	end)
	UIS.InputEnded:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then dragging = false end
	end)
	local conn = RunService.RenderStepped:Connect(function()
		if dragging then
			local mouse = UIS:GetMouseLocation()
			frame.Position = UDim2.fromOffset(mouse.X - offset.X, mouse.Y - offset.Y)
		end
	end)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 130, 110))
	__mock.setMouse(230, 210)
	__mock.frame(2)
	print("pos", fmtUDim2(frame.Position), fmtV2(frame.AbsolutePosition))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 230, 210))
	__mock.setMouse(400, 400)
	__mock.frame(2)
	print("pos2", fmtUDim2(frame.Position))
	conn:Disconnect()
	print("conn", conn.Connected)
	gui:Destroy()
end)

case("drag_heartbeat_anchorpoint", function()
	local gui, frame = makeGui()
	frame.AnchorPoint = Vector2.new(0.5, 0.5)
	frame.Position = UDim2.fromScale(0.5, 0.5)
	local dragging, dragStart, startPos = false, nil, nil
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			dragStart = Vector2.new(input.Position.X, input.Position.Y)
			startPos = frame.Position
		end
	end)
	RunService.Heartbeat:Connect(function()
		if dragging then
			local mouse = UIS:GetMouseLocation()
			local delta = mouse - dragStart
			frame.Position = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
		end
	end)
	UIS.InputEnded:Connect(function() dragging = false end)
	print("abs0", fmtV2(frame.AbsolutePosition), fmtV2(frame.AbsoluteSize))
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 400, 300))
	__mock.setMouse(450, 340)
	__mock.frame(3)
	print("pos", fmtUDim2(frame.Position), "abs", fmtV2(frame.AbsolutePosition))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 450, 340))
	gui:Destroy()
end)

case("drag_tween", function()
	local gui, frame = makeGui()
	local dragging, dragStart, startPos = false, nil, nil
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			dragStart = input.Position
			startPos = frame.Position
		end
	end)
	UIS.InputChanged:Connect(function(input)
		if dragging and input.UserInputType == Enum.UserInputType.MouseMovement then
			local delta = input.Position - dragStart
			local goal = UDim2.new(startPos.X.Scale, startPos.X.Offset + delta.X, startPos.Y.Scale, startPos.Y.Offset + delta.Y)
			local tween = TweenService:Create(frame, TweenInfo.new(0.1, Enum.EasingStyle.Quad, Enum.EasingDirection.Out), { Position = goal })
			tween:Play()
		end
	end)
	UIS.InputEnded:Connect(function() dragging = false end)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100))
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 210, 180, 60, 80))
	__mock.pump(0.3)
	print("tweenpos", fmtUDim2(frame.Position))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 210, 180))
	gui:Destroy()
end)

case("drag_detector", function()
	local gui, frame = makeGui()
	local detector = Instance.new("DragDetector")
	detector.Parent = frame
	local log = {}
	detector.DragStart:Connect(function(pos) log[#log + 1] = "start:" .. fmtV3(pos) end)
	detector.DragContinue:Connect(function(pos) log[#log + 1] = "cont:" .. fmtV3(pos) end)
	detector.DragEnd:Connect(function() log[#log + 1] = "end" end)
	detector.DragStart:_fire(Vector3.new(1, 2, 0))
	detector.DragContinue:_fire(Vector3.new(3, 4, 0))
	detector.DragEnd:_fire()
	print("detector", table.concat(log, " "), detector.Enabled, tostring(detector.DragStyle))
	gui:Destroy()
end)

case("drag_mousebutton_events", function()
	local gui, frame = makeGui()
	local button = Instance.new("TextButton")
	button.Name = "DragBar"
	button.Size = UDim2.fromOffset(200, 30)
	button.Parent = frame
	local dragging, dragStart, startPos = false, nil, nil
	button.MouseButton1Down:Connect(function(x, y)
		dragging = true
		dragStart = Vector2.new(x, y)
		startPos = frame.Position
	end)
	button.MouseButton1Up:Connect(function() dragging = false end)
	UIS.InputChanged:Connect(function(input)
		if dragging and input.UserInputType == Enum.UserInputType.MouseMovement then
			local delta = Vector2.new(input.Position.X, input.Position.Y) - dragStart
			frame.Position = UDim2.fromOffset(startPos.X.Offset + delta.X, startPos.Y.Offset + delta.Y)
		end
	end)
	button.MouseButton1Down:_fire(150, 95)
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 180, 125, 30, 30))
	print("pos", fmtUDim2(frame.Position), dragging)
	button.MouseButton1Up:_fire(180, 125)
	print("up", dragging)
	gui:Destroy()
end)

case("drag_mouse_object", function()
	local gui, frame = makeGui()
	local mouse = Players.LocalPlayer:GetMouse()
	local dragging, offsetX, offsetY = false, 0, 0
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			offsetX = mouse.X - frame.AbsolutePosition.X
			offsetY = mouse.Y - frame.AbsolutePosition.Y
		end
	end)
	mouse.Move:Connect(function()
		if dragging then
			frame.Position = UDim2.fromOffset(mouse.X - offsetX, mouse.Y - offsetY)
		end
	end)
	mouse.Button1Up:Connect(function() dragging = false end)
	__mock.setMouse(140, 100)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 140, 100))
	__mock.setMouse(240, 200)
	print("pos", fmtUDim2(frame.Position))
	mouse.Button1Up:_fire()
	__mock.setMouse(300, 300)
	print("pos2", fmtUDim2(frame.Position), dragging)
	gui:Destroy()
end)

case("draggable_property", function()
	local gui, frame = makeGui()
	frame.Active = true
	frame.Draggable = true
	print("draggable", frame.Active, frame.Draggable, frame.Visible)
	gui:Destroy()
end)

case("drag_delta_accumulate", function()

	local gui, frame = makeGui()
	local dragging = false
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then dragging = true end
	end)
	UIS.InputChanged:Connect(function(input)
		if dragging and input.UserInputType == Enum.UserInputType.MouseMovement then
			frame.Position = frame.Position + UDim2.fromOffset(input.Delta.X, input.Delta.Y)
		end
	end)
	UIS.InputEnded:Connect(function() dragging = false end)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100))
	for i = 1, 5 do
		__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 150 + i * 10, 100 + i * 6, 10, 6))
	end
	print("pos", fmtUDim2(frame.Position))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 200, 130))
	gui:Destroy()
end)

case("drag_disconnect_cleanup", function()
	local gui, frame = makeGui()
	local connections = {}
	local dragging, dragStart, startPos = false, nil, nil
	connections[#connections + 1] = frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			dragStart = input.Position
			startPos = frame.Position
		end
	end)
	connections[#connections + 1] = UIS.InputChanged:Connect(function(input)
		if dragging then
			local d = input.Position - dragStart
			frame.Position = UDim2.fromOffset(startPos.X.Offset + d.X, startPos.Y.Offset + d.Y)
		end
	end)
	local function cleanup()
		for _, conn in ipairs(connections) do conn:Disconnect() end
		table.clear(connections)
	end
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100))
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 170, 120, 20, 20))
	print("pos", fmtUDim2(frame.Position))
	cleanup()
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 300, 300, 130, 180))
	print("posAfterCleanup", fmtUDim2(frame.Position), #connections)
	gui:Destroy()
end)

case("drag_library_style", function()

	local gui, frame = makeGui()
	local function makeDraggable(obj)
		local state = { dragging = false, dragStart = nil, startPos = nil, target = obj.Position }
		obj.InputBegan:Connect(function(input)
			if input.UserInputType == Enum.UserInputType.MouseButton1 or input.UserInputType == Enum.UserInputType.Touch then
				state.dragging = true
				state.dragStart = input.Position
				state.startPos = obj.Position
			end
		end)
		UIS.InputChanged:Connect(function(input)
			if state.dragging and input.UserInputType == Enum.UserInputType.MouseMovement then
				local delta = input.Position - state.dragStart
				local x = math.clamp(state.startPos.X.Offset + delta.X, 0, 800 - obj.AbsoluteSize.X)
				local y = math.clamp(state.startPos.Y.Offset + delta.Y, 0, 600 - obj.AbsoluteSize.Y)
				state.target = UDim2.fromOffset(x, y)
			end
		end)
		UIS.InputEnded:Connect(function(input)
			if input.UserInputType == Enum.UserInputType.MouseButton1 then state.dragging = false end
		end)
		RunService.RenderStepped:Connect(function()
			if state.dragging then
				obj.Position = obj.Position:Lerp(state.target, 0.5)
			end
		end)
		return state
	end
	local state = makeDraggable(frame)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100))
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 250, 200, 100, 100))
	for _ = 1, 10 do __mock.frame(1) end
	print("lerppos", fmtUDim2(frame.Position), state.dragging)
	__mock.uisInput("InputChanged", __mock.makeInput(Enum.UserInputType.MouseMovement, Enum.UserInputState.Change, 2000, 2000, 1750, 1800))
	for _ = 1, 10 do __mock.frame(1) end
	print("clamped", fmtUDim2(frame.Position))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 2000, 2000))
	gui:Destroy()
end)

case("drag_while_loop_wait", function()

	local gui, frame = makeGui()
	local dragging = false
	frame.InputBegan:Connect(function(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then
			dragging = true
			local startMouse = UIS:GetMouseLocation()
			local startPos = frame.Position
			task.spawn(function()
				while dragging do
					local mouse = UIS:GetMouseLocation()
					local delta = mouse - startMouse
					frame.Position = UDim2.fromOffset(startPos.X.Offset + delta.X, startPos.Y.Offset + delta.Y)
					task.wait()
				end
				print("loopEnded", fmtUDim2(frame.Position))
			end)
		end
	end)
	UIS.InputEnded:Connect(function() dragging = false end)
	__mock.setMouse(150, 100)
	__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 150, 100))
	__mock.setMouse(200, 160)
	__mock.pump(0.2)
	print("pos", fmtUDim2(frame.Position))
	__mock.uisInput("InputEnded", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.End, 200, 160))
	__mock.pump(0.2)
	gui:Destroy()
end)

case("gui_build_library", function()

	local gui = Instance.new("ScreenGui")
	gui.Name = "Lib"
	gui.ResetOnSpawn = false
	gui.ZIndexBehavior = Enum.ZIndexBehavior.Sibling
	gui.Parent = gethui()
	local main = Instance.new("Frame")
	main.Name = "Main"
	main.AnchorPoint = Vector2.new(0.5, 0.5)
	main.Position = UDim2.fromScale(0.5, 0.5)
	main.Size = UDim2.fromOffset(320, 240)
	main.BackgroundColor3 = Color3.fromRGB(30, 30, 40)
	main.BorderSizePixel = 0
	main.Parent = gui
	local corner = Instance.new("UICorner")
	corner.CornerRadius = UDim.new(0, 8)
	corner.Parent = main
	local stroke = Instance.new("UIStroke")
	stroke.Color = Color3.fromRGB(80, 80, 100)
	stroke.Thickness = 1.5
	stroke.Parent = main
	local title = Instance.new("TextLabel")
	title.Text = "Window"
	title.Font = Enum.Font.GothamBold
	title.TextSize = 16
	title.TextColor3 = Color3.new(1, 1, 1)
	title.BackgroundTransparency = 1
	title.Size = UDim2.new(1, 0, 0, 32)
	title.Parent = main
	local toggleState = false
	local toggle = Instance.new("TextButton")
	toggle.Name = "Toggle"
	toggle.Text = "OFF"
	toggle.Size = UDim2.fromOffset(60, 24)
	toggle.Position = UDim2.fromOffset(12, 44)
	toggle.Parent = main
	toggle.MouseButton1Click = nil
	toggle.Activated:Connect(function()
		toggleState = not toggleState
		toggle.Text = toggleState and "ON" or "OFF"
	end)
	toggle.Activated:_fire()
	print("toggle", toggleState, toggle.Text)
	toggle.Activated:_fire()
	print("toggle2", toggleState, toggle.Text)
	print("abs", fmtV2(main.AbsolutePosition), fmtV2(main.AbsoluteSize), title.Text, tostring(title.Font))
	print("children", #main:GetChildren(), main:FindFirstChild("Toggle") == toggle, toggle:IsA("GuiButton"), toggle:IsA("Frame"))
	gui:Destroy()
	print("destroyed", gui.Parent)
end)

case("upvalue_shared_counter", function()
	local count = 0
	local function inc() count += 1 return count end
	local function get() return count end
	local function set(v) count = v end
	print(inc(), inc(), get())
	set(10)
	print(inc(), get())
	local fns = {}
	for i = 1, 3 do
		local captured = i * 10
		fns[i] = function() captured += 1 return captured end
	end
	print(fns[1](), fns[2](), fns[3](), fns[1]())
end)

case("upvalue_nested_deep", function()
	local x = 1
	local function outer()
		local y = 2
		return function()
			local z = 3
			return function()
				x += 10
				y += 20
				z += 30
				return x, y, z
			end
		end
	end
	local inner = outer()()
	print(inner())
	print(inner())
	print("x", x)
end)

case("varargs_multivalue", function()
	local function f(...) return select("#", ...), ... end
	print(f(1, nil, 3))
	local a, b, c = f("x", "y")
	print(a, b, c)
	local t = { f(10, 20, 30) }
	print(#t, t[1], t[2], t[3], t[4])
	local function g() return 1, 2, 3 end
	local function h(...) return g() end
	print(h())
	print((g()))
	local x, y = g(), 99
	print(x, y)
	print(table.unpack({ "a", "b", "c" }, 2, 3))
	local packed = table.pack(g())
	print(packed.n, packed[1], packed[3])
end)

case("method_calls_self", function()
	local obj = { value = 5 }
	function obj:add(n) self.value += n return self end
	function obj:get() return self.value end
	print(obj:add(3):add(4):get())
	local s = "hello world"
	print(s:sub(1, 5), s:upper(), ("x"):rep(3), string.format("%d-%s", 7, "z"))
	local mt = { __index = { greet = function(self) return "hi " .. self.name end } }
	local inst = setmetatable({ name = "bob" }, mt)
	print(inst:greet())
end)

case("typeof_type", function()
	local gui, frame = makeGui()
	print(typeof(frame), type(frame), typeof(UDim2.new()), typeof(Vector2.new()), typeof(Enum.UserInputType.Touch), typeof(frame.InputBegan), typeof(frame.InputBegan:Connect(function() end)))
	print(type(1), type("s"), type(nil), type(true), type({}), type(print), typeof(Color3.new()), typeof(TweenInfo.new(1)), typeof(CFrame.new()))
	print(typeof(game), typeof(workspace), typeof(UIS))
	gui:Destroy()
end)

case("task_spawn_defer_delay", function()
	local log = {}
	task.spawn(function(a, b) log[#log + 1] = "spawn" .. a .. b end, "1", "2")
	task.defer(function() log[#log + 1] = "defer" end)
	task.delay(0.1, function() log[#log + 1] = "delay" end)
	log[#log + 1] = "main"
	__mock.pump(0.05)
	log[#log + 1] = "mid"
	__mock.pump(0.2)
	print(table.concat(log, ","))
	local waited = 0
	task.spawn(function()
		task.wait(0.1)
		waited = 1
	end)
	__mock.pump(0.05)
	print("waited0", waited)
	__mock.pump(0.2)
	print("waited1", waited)
end)

case("pcall_xpcall", function()
	local ok, err = pcall(function() error("boom", 0) end)
	print(ok, err)
	local ok2, a, b = pcall(function() return 1, nil end)
	print(ok2, a, b)
	local ok3, msg = xpcall(function() error({ code = 42 }) end, function(e) return "caught:" .. tostring(e.code) end)
	print(ok3, msg)
	local ok4, res = pcall(function() return frame_missing_xyz.Position end)
	print(ok4, type(res))
	print(pcall(string.format, "%d", "notnum"))
end)

case("metatable_ops", function()
	local mt = {
		__index = function(t, k) return "idx:" .. k end,
		__newindex = function(t, k, v) rawset(t, k, v * 2) end,
		__call = function(t, x) return t.base + x end,
		__add = function(a, b) return a.base + b.base end,
		__tostring = function(t) return "obj<" .. t.base .. ">" end,
		__len = function(t) return t.base end,
		__eq = function(a, b) return a.base == b.base end,
		__lt = function(a, b) return a.base < b.base end,
	}
	local a = setmetatable({ base = 10 }, mt)
	local b = setmetatable({ base = 10 }, mt)
	a.x = 21
	print(a.missing, rawget(a, "x"), a(5), a + b, tostring(a), #a, a == b, a < b)
	local proxy = setmetatable({}, {
		__index = function(_, k) return k:upper() end,
		__newindex = function(t, k, v) rawset(t, k, v) end,
	})
	proxy.hello = "world"
	print(proxy.hello, proxy.other)
	print(getmetatable(a) == mt, rawequal(a, a))
end)

case("continue_compound_interp", function()
	local sum = 0
	for i = 1, 10 do
		if i % 2 == 0 then continue end
		sum += i
	end
	print("sum", sum)
	local s = "a"
	s ..= "b"
	local n = 100
	n -= 30
	n *= 2
	n /= 7
	n //= 3
	n %= 4
	n ^= 2
	print(s, n)
	local name, count = "drag", 3
	print(`{name} x{count} = {name:upper()} {count * 2 + 1}`)
	print(`nested {`inner {count}`} done`)
end)

case("generic_for", function()
	local t = { a = 1, b = 2 }
	local keys = {}
	for k, v in pairs(t) do keys[#keys + 1] = k .. v end
	table.sort(keys)
	print(table.concat(keys, ","))
	local arr = { 10, 20, 30 }
	local total = 0
	for i, v in ipairs(arr) do total += i * v end
	print(total)
	for v in arr do total += v end
	print(total)
	local function iter(state, ctrl)
		local nxt = (ctrl or 0) + 1
		if nxt > state then return nil end
		return nxt, nxt * nxt
	end
	local acc = {}
	for i, sq in iter, 4 do acc[#acc + 1] = i .. ":" .. sq end
	print(table.concat(acc, ","))
	for i = 10, 1, -3 do print(i) end
	print()
	local chars = {}
	for c in string.gmatch("a1b2c3", "%a") do chars[#chars + 1] = c end
	print(table.concat(chars))
end)

case("closures_recursion_tail", function()
	local function fib(n)
		if n < 2 then return n end
		return fib(n - 1) + fib(n - 2)
	end
	print(fib(15))
	local function count(n, acc)
		if n == 0 then return acc end
		return count(n - 1, acc + n)
	end
	print(count(1000, 0))
	local fact
	fact = function(n) if n <= 1 then return 1 end return n * fact(n - 1) end
	print(fact(10))
	local function even(n) if n == 0 then return true end return odd(n - 1) end
	function odd(n) if n == 0 then return false end return even(n - 1) end
	print(even(10), odd(7))
end)

case("short_circuit_and_or", function()
	local calls = 0
	local function side(v) calls += 1 return v end
	print(false and side(1), true or side(2), nil or "default", 0 and "zero-truthy", "" or "empty")
	print("calls", calls)
	local a = nil
	print(a and a.x or "fallback")
	local b = { x = 5 }
	print(b and b.x or "fallback")
	print(not nil, not false, not 0, not "")
end)

case("compare_arith_types", function()
	print(1 < 2, 2 <= 2, 3 > 4, 3 >= 3, 1 == 1.0, "a" < "b", 1 ~= 2)
	print(7 / 2, 7 // 2, -7 // 2, 7 % 3, -7 % 3, 2 ^ 10, 10 - 4 - 3, 2 * 3 + 4)
	print(0.1 + 0.2 == 0.3, math.floor(3.7), math.ceil(3.2), math.abs(-5), math.max(1, 9, 3), math.min(1, 9, 3), math.clamp(15, 0, 10))
	print("10" + 5, "3" * "4", tonumber("42"), tonumber("x"))
	print(1e3, 0xFF, 0b1010, 1_000_000)
	print(#"hello", #"", - -5, not not true)
end)

case("enum_compare", function()
	local t = Enum.UserInputType.MouseButton1
	print(t == Enum.UserInputType.MouseButton1, t ~= Enum.UserInputType.Touch, tostring(t), t.Name, t.Value)
	print(Enum.UserInputType.MouseButton1.Value < Enum.UserInputType.Touch.Value)
	local items = Enum.UserInputType:GetEnumItems()
	print(#items, items[2].Name)
	local function classify(input)
		if input.UserInputType == Enum.UserInputType.MouseButton1 then return "mouse"
		elseif input.UserInputType == Enum.UserInputType.Touch then return "touch"
		elseif input.UserInputType == Enum.UserInputType.Keyboard then return "key"
		else return "other" end
	end
	print(classify(__mock.makeInput(Enum.UserInputType.Touch)), classify(__mock.makeInput(Enum.UserInputType.Keyboard)), classify(__mock.makeInput(Enum.UserInputType.MouseWheel)))
end)

case("instance_props_events", function()
	local gui, frame = makeGui()
	frame.Name = "Renamed"
	frame.BackgroundColor3 = Color3.fromRGB(255, 0, 128)
	frame.BackgroundTransparency = 0.25
	frame.ZIndex = 5
	local label = Instance.new("TextLabel", frame)
	label.Text = "Hello"
	print(frame.Name, label.Parent == frame, frame:FindFirstChild("TextLabel") == label)
	print(frame.TextLabel == label)
	local changed = {}
	frame:GetPropertyChangedSignal("Position"):Connect(function() changed[#changed + 1] = "pos" end)
	frame.Position = UDim2.fromOffset(10, 10)
	print(table.concat(changed, ","), fmtUDim2(frame.Position))
	local added = {}
	gui.ChildAdded:Connect(function(c) added[#added + 1] = c.Name end)
	local extra = Instance.new("Frame")
	extra.Name = "Extra"
	extra.Parent = gui
	print(table.concat(added, ","))
	local clone = frame:Clone()
	print(clone.Name, clone.Parent, #clone:GetChildren())
	print(#gui:GetDescendants())
	frame:SetAttribute("Speed", 42)
	print(frame:GetAttribute("Speed"))
	gui:Destroy()
end)

case("getservice_waitforchild", function()
	print(game:GetService("UserInputService") == UIS, game:GetService("RunService") == RunService)
	local player = Players.LocalPlayer
	print(player.Name, player.UserId, player:WaitForChild("PlayerGui") == __mock.playerGui)
	print(typeof(game:GetService("TweenService")), game.PlaceId)
	local ok = pcall(function() return player:WaitForChild("NoSuchChild") end)
	print("waitfail", ok)
end)

case("signal_once_fire", function()
	local event = Instance.new("BindableEvent")
	local log = {}
	event.Event:Connect(function(a, b) log[#log + 1] = "conn:" .. a .. b end)
	event.Event:Once(function(a) log[#log + 1] = "once:" .. a end)
	event:Fire("x", "y")
	event:Fire("p", "q")
	print(table.concat(log, ","))
	local fn = Instance.new("BindableFunction")
	fn.OnInvoke = function(x) return x * 2 end
	print(fn:Invoke(21))
end)

case("string_ops", function()
	local s = "Drag,Window;Test"
	print(s:find(","), s:sub(6, 11), s:gsub(";", ":"))
	print(string.format("%05d|%.2f|%s|%x", 42, 3.14159, "hi", 255))
	local parts = string.split("a,b,c", ",")
	print(#parts, parts[1], parts[3])
	print(("  trim  "):match("^%s*(.-)%s*$"))
	print(string.byte("A"), string.char(66, 67))
	print(#"日本語", ("日本語"):sub(1, 3))
	local upper = {}
	for w in string.gmatch("one two three", "%w+") do upper[#upper + 1] = w:upper() end
	print(table.concat(upper, " "))
end)

case("table_ops", function()
	local t = { 5, 3, 8, 1 }
	table.sort(t)
	print(table.concat(t, ","))
	table.insert(t, 2, 99)
	print(table.concat(t, ","))
	print(table.remove(t), table.concat(t, ","))
	local m = { x = 1, y = 2 }
	local copy = table.clone(m)
	copy.x = 100
	print(m.x, copy.x)
	local frozen = table.freeze({ a = 1 })
	print(table.isfrozen(frozen), frozen.a)
	local created = table.create(3, 7)
	print(#created, created[1], created[3])
	local moved = {}
	table.move(t, 1, 2, 1, moved)
	print(table.concat(moved, ","))
	print(table.find(t, 99), table.find(t, 12345))
end)

case("while_repeat_ifexpr", function()
	local i, acc = 0, {}
	while i < 5 do
		i += 1
		if i == 3 then continue end
		acc[#acc + 1] = i
	end
	print(table.concat(acc, ","))
	local j = 0
	repeat
		j += 1
		local done = j >= 3
	until done
	print(j)
	local function label(n)
		return if n > 10 then "big" elseif n > 5 then "mid" else "small"
	end
	print(label(20), label(7), label(1))
	local x = 0
	while true do
		x += 1
		if x >= 4 then break end
	end
	print(x)
end)

case("shadowing_scopes", function()
	local x = 1
	do
		local x = 2
		print(x)
		do
			local x = 3
			print(x)
		end
		print(x)
	end
	print(x)
	local function f(x)
		local x = x + 10
		return x
	end
	print(f(5), x)
	for i = 1, 2 do
		local i = i * 100
		print(i)
	end
	local a, b = 1, 2
	a, b = b, a
	print(a, b)
end)

case("global_access", function()
	__drag_test_global = 123
	print(__drag_test_global, _G.__drag_test_global)
	getgenv().__drag_test_genv = 456
	print(getgenv().__drag_test_genv)
	__drag_test_global = nil
	getgenv().__drag_test_genv = nil
	print(__drag_test_global)
end)

case("coroutine_basic", function()
	local co = coroutine.create(function(a)
		local b = coroutine.yield(a + 1)
		local c = coroutine.yield(b + 1)
		return c + 1
	end)
	print(coroutine.resume(co, 10))
	print(coroutine.status(co))
	print(coroutine.resume(co, 20))
	print(coroutine.resume(co, 30))
	print(coroutine.status(co))
	local wrapped = coroutine.wrap(function(x)
		coroutine.yield(x * 2)
		return x * 3
	end)
	print(wrapped(5), wrapped())
end)

case("error_levels", function()
	local function inner() error("deep", 0) end
	local function middle() inner() end
	local ok, err = pcall(middle)
	print(ok, err)
	local ok2, err2 = pcall(function() local t = nil return t.x end)
	print(ok2, type(err2))
	local ok3 = pcall(assert, false, "assertmsg")
	print(ok3)
	print(assert(true, "unused"))
end)

case("large_table_constructor", function()
	local t = {}
	for i = 1, 100 do t[i] = i * i end
	local sum = 0
	for _, v in ipairs(t) do sum += v end
	print(sum, #t)
	local mixed = { 1, 2, x = "ex", [10] = "ten", 3, y = "why" }
	print(mixed[1], mixed[2], mixed[3], mixed[10], mixed.x, mixed.y)
	local nested = { { 1, 2 }, { 3, 4 }, name = "n" }
	print(nested[1][2], nested[2][1], nested.name)
	local function ret3() return 7, 8, 9 end
	local withMulti = { 1, ret3() }
	print(#withMulti, withMulti[2], withMulti[4])
	local withMultiMid = { ret3(), 99 }
	print(#withMultiMid, withMultiMid[1], withMultiMid[2])
end)

case("many_locals_registers", function()

	local a1, a2, a3, a4, a5, a6, a7, a8, a9, a10 = 1, 2, 3, 4, 5, 6, 7, 8, 9, 10
	local b1, b2, b3, b4, b5 = a1 + a2, a3 + a4, a5 + a6, a7 + a8, a9 + a10
	local function sum(...) local s = 0 for _, v in ipairs({ ... }) do s += v end return s end
	print(sum(a1, a2, a3, a4, a5, a6, a7, a8, a9, a10))
	print(b1 + b2 + b3 + b4 + b5)
	print(sum(sum(1, 2), sum(3, 4), sum(5, 6, 7)))
	local t = { a1, a2, a3, a4, a5, a6, a7, a8, a9, a10, b1, b2, b3, b4, b5 }
	print(#t, t[15])
end)

case("oop_class_pattern", function()
	local Window = {}
	Window.__index = Window
	function Window.new(title)
		local self = setmetatable({}, Window)
		self.Title = title
		self.Visible = true
		self._callbacks = {}
		return self
	end
	function Window:OnClose(fn) self._callbacks[#self._callbacks + 1] = fn end
	function Window:Close()
		self.Visible = false
		for _, fn in ipairs(self._callbacks) do fn(self.Title) end
	end
	function Window:Describe() return self.Title .. ":" .. tostring(self.Visible) end
	local w = Window.new("Main")
	local closed = {}
	w:OnClose(function(t) closed[#closed + 1] = t end)
	print(w:Describe())
	w:Close()
	print(w:Describe(), table.concat(closed, ","))
end)

case("event_handler_errors_isolated", function()
	local gui, frame = makeGui()
	local log = {}
	frame.InputBegan:Connect(function() error("handler boom", 0) end)
	frame.InputBegan:Connect(function() log[#log + 1] = "second" end)
	local ok = pcall(function()
		__mock.guiInput(frame, "InputBegan", __mock.makeInput(Enum.UserInputType.MouseButton1, Enum.UserInputState.Begin, 1, 1))
	end)
	print("fireok", ok, table.concat(log, ","))
	gui:Destroy()
end)

case("string_call_sugar", function()
	local function greet(name) return "hi " .. name end
	print(greet "bob", greet[[alice]])
	local obj = {}
	function obj:wrap(x) return "[" .. x .. "]" end
	print(obj:wrap "mid")
	print(("abc"):upper(), ("x,y,z"):split(",")[2])
	local t = { 1, 2, 3 }
	local function sum(tbl) local s = 0 for _, v in ipairs(tbl) do s += v end return s end
	print(sum { 10, 20, 30 })
end)

case("type_annotations", function()
	local x: number = 41
	local name: string = "drag"
	local function add(a: number, b: number): number
		return a + b
	end
	type Pair = { x: number, y: number }
	local p: Pair = { x = 1, y = 2 }
	print(add(x, 1), name, p.x + p.y)
	local v = (x :: number) + 1
	print(v)
end)

case("loop_capture_per_iteration", function()
	local fns = {}
	for i = 1, 3 do
		fns[i] = function() return i end
	end
	print(fns[1](), fns[2](), fns[3]())
	local gns = {}
	for k, v in ipairs({ "a", "b", "c" }) do
		gns[k] = function() return v end
	end
	print(gns[1](), gns[2](), gns[3]())
	local hns = {}
	local i = 0
	while i < 3 do
		i += 1
		local captured = i
		hns[i] = function() return captured end
	end
	print(hns[1](), hns[2](), hns[3]())
end)

case("coroutine_yield_in_closure", function()
	local function worker(n)
		local total = 0
		for i = 1, n do
			total += i
			coroutine.yield(total)
		end
		return total
	end
	local co = coroutine.create(worker)
	print(coroutine.resume(co, 4))
	print(coroutine.resume(co))
	print(coroutine.resume(co))
	print(coroutine.resume(co))
	print(coroutine.resume(co))
	print(coroutine.status(co))
end)

case("pcall_yield_task_wait", function()
	local log = {}
	task.spawn(function()
		local ok, res = pcall(function()
			task.wait(0.05)
			return "waited"
		end)
		log[#log + 1] = tostring(ok) .. ":" .. tostring(res)
	end)
	__mock.pump(0.2)
	print(table.concat(log, ","))
end)

case("bind_to_render_step", function()
	local gui, frame = makeGui()
	local steps = 0
	RunService:BindToRenderStep("DragTest", Enum.RenderPriority.Camera.Value, function(dt)
		steps += 1
		frame.Position = UDim2.fromOffset(100 + steps, 80)
	end)
	__mock.frame(3)
	print("steps", steps, fmtUDim2(frame.Position))
	RunService:UnbindFromRenderStep("DragTest")
	__mock.frame(3)
	print("steps2", steps)
	gui:Destroy()
end)

case("signal_wait", function()
	local event = Instance.new("BindableEvent")
	local log = {}
	task.spawn(function()
		local a, b = event.Event:Wait()
		log[#log + 1] = a .. b
	end)
	__mock.pump(0.05)
	event:Fire("x", "y")
	__mock.pump(0.05)
	print(table.concat(log, ","))
end)

case("drawing_api", function()
	local square = Drawing.new("Square")
	square.Visible = true
	square.Position = Vector2.new(10, 20)
	square.Size = Vector2.new(100, 50)
	square.Color = Color3.fromRGB(255, 0, 0)
	local text = Drawing.new("Text")
	text.Text = "hello"
	text.Visible = true
	print(square.Visible, fmtV2(square.Position), text.Text, isrenderobj(square))
	square:Remove()
	print(square.Visible)
end)

case("loadstring_user_code", function()
	local fn = loadstring("return function(a, b) return a + b end")
	print(type(fn), fn()(20, 22))
	local fn2 = loadstring("local x = ... return x * 2")
	print(fn2(21))
end)

case("global_function_and_shared", function()
	function DragTestGlobalFn(x) return x + 1 end
	print(DragTestGlobalFn(41), _G.DragTestGlobalFn == DragTestGlobalFn)
	getgenv().DragTestShared = { count = 1 }
	getgenv().DragTestShared.count += 1
	print(getgenv().DragTestShared.count)
	DragTestGlobalFn = nil
	getgenv().DragTestShared = nil
end)

case("compound_member_index", function()
	local gui, frame = makeGui()
	frame.Position += UDim2.fromOffset(10, 5)
	print(fmtUDim2(frame.Position))
	local t = { count = 10, items = { 1, 2, 3 } }
	t.count += 5
	t.items[2] *= 10
	local key = "count"
	t[key] -= 3
	print(t.count, t.items[2])
	local s = { text = "a" }
	s.text ..= "b"
	print(s.text)
	gui:Destroy()
end)

case("concat_numbers_multi", function()
	print("x" .. 1 .. "y" .. 2 .. "z")
	print(1 .. 2 .. 3)
	local parts = {}
	for i = 1, 5 do parts[i] = i end
	print(table.concat(parts, "-"))
end)

case("deep_tail_recursion", function()
	local function count(n, acc)
		if n == 0 then return acc end
		return count(n - 1, acc + 1)
	end
	print(count(5000, 0))
	local function isEven(n)
		if n == 0 then return true end
		return isOdd(n - 1)
	end
	function isOdd(n)
		if n == 0 then return false end
		return isEven(n - 1)
	end
	print(isEven(2000), isOdd(2001))
	isOdd = nil
end)

case("at_name_collision_globals", function()

	check = "user-check"
	passed = 777
	failures = "user-failures"
	local function handler() return check, passed, failures end
	print(handler())
	print(_G.check, _G.passed)
	check, passed, failures = nil, nil, nil
end)

for _, c in ipairs(cases) do
	print("CASE " .. c.name)
	local ok, err = pcall(c.fn)
	if not ok then
		print("ERROR " .. c.name .. " " .. type(err))
	end
	__mock.pump(0.05)
	print("END " .. c.name)
end
print("ALL_CASES_DONE " .. #cases)
