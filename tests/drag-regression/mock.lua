local _typeof = typeof
local _type = type
local _tostring = tostring

local _now = 0
local _seq = 0
local _queue = {}
local _cancelled = {}

local function _schedule(co, delay, ...)
	_seq += 1
	table.insert(_queue, { time = _now + (delay or 0), seq = _seq, co = co, args = table.pack(...) })
end

local function _resume(co, ...)
	if _cancelled[co] then return end
	local ok, yielded = coroutine.resume(co, ...)
	if not ok then
		error(yielded, 0)
	end
	if coroutine.status(co) == "suspended" then

		if _type(yielded) == "table" and yielded.delay then
			_schedule(co, yielded.delay)
		elseif _type(yielded) == "number" then
			_schedule(co, yielded)
		end
	end
end

local function _runDue(upto)
	while true do
		local best, bestIdx = nil, nil
		for i, item in ipairs(_queue) do
			if item.time <= upto and (best == nil or item.time < best.time or (item.time == best.time and item.seq < best.seq)) then
				best, bestIdx = item, i
			end
		end
		if not best then break end
		table.remove(_queue, bestIdx)
		if best.time > _now then _now = best.time end
		_resume(best.co, table.unpack(best.args, 1, best.args.n))
	end
end

task = {
	spawn = function(fn, ...)
		local co = coroutine.create(fn)
		_resume(co, ...)
		return co
	end,
	defer = function(fn, ...)
		local co = coroutine.create(fn)
		_schedule(co, 0, ...)
		return co
	end,
	delay = function(sec, fn, ...)
		local co = coroutine.create(fn)
		_schedule(co, sec or 0, ...)
		return co
	end,
	wait = function(sec)
		local co, isMain = coroutine.running()
		if isMain then

			local target = _now + (sec or 0)
			_runDue(target)
			_now = target
			return sec or 0
		end
		local start = _now
		coroutine.yield({ delay = math.max(sec or 0, 1 / 60) })
		return _now - start
	end,
	cancel = function(co)
		_cancelled[co] = true
	end,
}

spawn = function(fn, ...) return task.spawn(fn, ...) end
delay = function(sec, fn, ...) return task.delay(sec, fn, ...) end
wait = function(sec) return task.wait(sec) end

local Signal = {}
Signal.__index = Signal
local Connection = {}
Connection.__index = Connection

local function newSignal()
	return setmetatable({ _handlers = {}, _isSignal = true }, Signal)
end

function Signal:Connect(fn)
	local conn = setmetatable({ Connected = true, _fn = fn, _signal = self, _isConnection = true }, Connection)
	table.insert(self._handlers, conn)
	return conn
end
function Signal:Once(fn)
	local conn
	conn = self:Connect(function(...)
		conn:Disconnect()
		fn(...)
	end)
	return conn
end
function Signal:Wait()
	local co, isMain = coroutine.running()
	assert(not isMain, "Signal:Wait from main thread in mock")
	local conn
	conn = self:Connect(function(...)
		conn:Disconnect()
		_schedule(co, 0, ...)
	end)
	return coroutine.yield({ signal = true })
end
function Signal:_fire(...)
	local handlers = {}
	for _, conn in ipairs(self._handlers) do
		if conn.Connected then table.insert(handlers, conn) end
	end
	for _, conn in ipairs(handlers) do
		if conn.Connected then

			local co = coroutine.create(conn._fn)
			_resume(co, ...)
		end
	end
end
function Connection:Disconnect()
	self.Connected = false
end

local function datatype(name, fields, mt)
	mt = mt or {}
	mt.__typeName = name
	mt.__index = function(self, k)
		if fields and fields[k] ~= nil then
			local v = fields[k]
			if _type(v) == "function" then return v(self) end
			return v
		end
		if mt._methods and mt._methods[k] then return mt._methods[k] end
		return nil
	end
	return mt
end

local Vector2MT
local function newVector2(x, y)
	return setmetatable({ X = x or 0, Y = y or 0 }, Vector2MT)
end
Vector2MT = datatype("Vector2", {
	Magnitude = function(s) return math.sqrt(s.X * s.X + s.Y * s.Y) end,
	Unit = function(s)
		local m = math.sqrt(s.X * s.X + s.Y * s.Y)
		if m == 0 then return newVector2(0, 0) end
		return newVector2(s.X / m, s.Y / m)
	end,
}, {
	__add = function(a, b) return newVector2(a.X + b.X, a.Y + b.Y) end,
	__sub = function(a, b) return newVector2(a.X - b.X, a.Y - b.Y) end,
	__mul = function(a, b)
		if _type(a) == "number" then return newVector2(a * b.X, a * b.Y) end
		if _type(b) == "number" then return newVector2(a.X * b, a.Y * b) end
		return newVector2(a.X * b.X, a.Y * b.Y)
	end,
	__div = function(a, b)
		if _type(b) == "number" then return newVector2(a.X / b, a.Y / b) end
		return newVector2(a.X / b.X, a.Y / b.Y)
	end,
	__unm = function(a) return newVector2(-a.X, -a.Y) end,
	__eq = function(a, b) return a.X == b.X and a.Y == b.Y end,
	__tostring = function(a) return string.format("%g, %g", a.X, a.Y) end,
	_methods = {
		Lerp = function(s, goal, alpha) return newVector2(s.X + (goal.X - s.X) * alpha, s.Y + (goal.Y - s.Y) * alpha) end,
		Dot = function(s, o) return s.X * o.X + s.Y * o.Y end,
		Cross = function(s, o) return s.X * o.Y - s.Y * o.X end,
	},
})
Vector2 = {
	new = function(x, y) return newVector2(tonumber(x) or 0, tonumber(y) or 0) end,
	zero = newVector2(0, 0),
	one = newVector2(1, 1),
	xAxis = newVector2(1, 0),
	yAxis = newVector2(0, 1),
}

local Vector3MT
local function newVector3(x, y, z)
	return setmetatable({ X = x or 0, Y = y or 0, Z = z or 0 }, Vector3MT)
end
Vector3MT = datatype("Vector3", {
	Magnitude = function(s) return math.sqrt(s.X * s.X + s.Y * s.Y + s.Z * s.Z) end,
	Unit = function(s)
		local m = math.sqrt(s.X * s.X + s.Y * s.Y + s.Z * s.Z)
		if m == 0 then return newVector3(0, 0, 0) end
		return newVector3(s.X / m, s.Y / m, s.Z / m)
	end,
}, {
	__add = function(a, b) return newVector3(a.X + b.X, a.Y + b.Y, a.Z + b.Z) end,
	__sub = function(a, b) return newVector3(a.X - b.X, a.Y - b.Y, a.Z - b.Z) end,
	__mul = function(a, b)
		if _type(a) == "number" then return newVector3(a * b.X, a * b.Y, a * b.Z) end
		if _type(b) == "number" then return newVector3(a.X * b, a.Y * b, a.Z * b) end
		return newVector3(a.X * b.X, a.Y * b.Y, a.Z * b.Z)
	end,
	__div = function(a, b)
		if _type(b) == "number" then return newVector3(a.X / b, a.Y / b, a.Z / b) end
		return newVector3(a.X / b.X, a.Y / b.Y, a.Z / b.Z)
	end,
	__unm = function(a) return newVector3(-a.X, -a.Y, -a.Z) end,
	__eq = function(a, b) return a.X == b.X and a.Y == b.Y and a.Z == b.Z end,
	__tostring = function(a) return string.format("%g, %g, %g", a.X, a.Y, a.Z) end,
	_methods = {
		Lerp = function(s, goal, alpha)
			return newVector3(s.X + (goal.X - s.X) * alpha, s.Y + (goal.Y - s.Y) * alpha, s.Z + (goal.Z - s.Z) * alpha)
		end,
		Dot = function(s, o) return s.X * o.X + s.Y * o.Y + s.Z * o.Z end,
		Cross = function(s, o)
			return newVector3(s.Y * o.Z - s.Z * o.Y, s.Z * o.X - s.X * o.Z, s.X * o.Y - s.Y * o.X)
		end,
	},
})
Vector3 = {
	new = function(x, y, z) return newVector3(tonumber(x) or 0, tonumber(y) or 0, tonumber(z) or 0) end,
	zero = newVector3(0, 0, 0),
	one = newVector3(1, 1, 1),
	xAxis = newVector3(1, 0, 0),
	yAxis = newVector3(0, 1, 0),
	zAxis = newVector3(0, 0, 1),
}

local UDimMT
local function newUDim(scale, offset)
	return setmetatable({ Scale = scale or 0, Offset = offset or 0 }, UDimMT)
end
UDimMT = datatype("UDim", nil, {
	__add = function(a, b) return newUDim(a.Scale + b.Scale, a.Offset + b.Offset) end,
	__sub = function(a, b) return newUDim(a.Scale - b.Scale, a.Offset - b.Offset) end,
	__eq = function(a, b) return a.Scale == b.Scale and a.Offset == b.Offset end,
	__tostring = function(a) return string.format("{%g, %g}", a.Scale, a.Offset) end,
})
UDim = { new = function(s, o) return newUDim(tonumber(s) or 0, tonumber(o) or 0) end }

local UDim2MT
local function newUDim2(xs, xo, ys, yo)
	return setmetatable({ X = newUDim(xs, xo), Y = newUDim(ys, yo) }, UDim2MT)
end
UDim2MT = datatype("UDim2", {
	Width = function(s) return s.X end,
	Height = function(s) return s.Y end,
}, {
	__add = function(a, b)
		return newUDim2(a.X.Scale + b.X.Scale, a.X.Offset + b.X.Offset, a.Y.Scale + b.Y.Scale, a.Y.Offset + b.Y.Offset)
	end,
	__sub = function(a, b)
		return newUDim2(a.X.Scale - b.X.Scale, a.X.Offset - b.X.Offset, a.Y.Scale - b.Y.Scale, a.Y.Offset - b.Y.Offset)
	end,
	__eq = function(a, b)
		return a.X.Scale == b.X.Scale and a.X.Offset == b.X.Offset and a.Y.Scale == b.Y.Scale and a.Y.Offset == b.Y.Offset
	end,
	__tostring = function(a)
		return string.format("{%g, %g}, {%g, %g}", a.X.Scale, a.X.Offset, a.Y.Scale, a.Y.Offset)
	end,
	_methods = {
		Lerp = function(s, goal, alpha)
			return newUDim2(
				s.X.Scale + (goal.X.Scale - s.X.Scale) * alpha,
				s.X.Offset + (goal.X.Offset - s.X.Offset) * alpha,
				s.Y.Scale + (goal.Y.Scale - s.Y.Scale) * alpha,
				s.Y.Offset + (goal.Y.Offset - s.Y.Offset) * alpha)
		end,
	},
})
UDim2 = {
	new = function(a, b, c, d)
		if _typeof(a) == "UDim" or (_type(a) == "table" and a.Scale ~= nil) then
			return newUDim2(a.Scale, a.Offset, b.Scale, b.Offset)
		end
		return newUDim2(tonumber(a) or 0, tonumber(b) or 0, tonumber(c) or 0, tonumber(d) or 0)
	end,
	fromOffset = function(x, y) return newUDim2(0, x or 0, 0, y or 0) end,
	fromScale = function(x, y) return newUDim2(x or 0, 0, y or 0, 0) end,
}

local Color3MT
local function newColor3(r, g, b)
	return setmetatable({ R = r or 0, G = g or 0, B = b or 0 }, Color3MT)
end
Color3MT = datatype("Color3", nil, {
	__eq = function(a, b) return a.R == b.R and a.G == b.G and a.B == b.B end,
	__tostring = function(a) return string.format("%g, %g, %g", a.R, a.G, a.B) end,
	_methods = {
		Lerp = function(s, goal, alpha)
			return newColor3(s.R + (goal.R - s.R) * alpha, s.G + (goal.G - s.G) * alpha, s.B + (goal.B - s.B) * alpha)
		end,
		ToHex = function(s)
			return string.format("%02x%02x%02x", math.floor(s.R * 255 + 0.5), math.floor(s.G * 255 + 0.5), math.floor(s.B * 255 + 0.5))
		end,
	},
})
Color3 = {
	new = function(r, g, b) return newColor3(tonumber(r) or 0, tonumber(g) or 0, tonumber(b) or 0) end,
	fromRGB = function(r, g, b) return newColor3((tonumber(r) or 0) / 255, (tonumber(g) or 0) / 255, (tonumber(b) or 0) / 255) end,
	fromHSV = function(h, s, v)
		h, s, v = tonumber(h) or 0, tonumber(s) or 0, tonumber(v) or 0
		local i = math.floor(h * 6)
		local f = h * 6 - i
		local p, q, t = v * (1 - s), v * (1 - f * s), v * (1 - (1 - f) * s)
		local r, g, b
		local m = i % 6
		if m == 0 then r, g, b = v, t, p
		elseif m == 1 then r, g, b = q, v, p
		elseif m == 2 then r, g, b = p, v, t
		elseif m == 3 then r, g, b = p, q, v
		elseif m == 4 then r, g, b = t, p, v
		else r, g, b = v, p, q end
		return newColor3(r, g, b)
	end,
	fromHex = function(hex)
		hex = tostring(hex):gsub("#", "")
		return newColor3(tonumber(hex:sub(1, 2), 16) / 255, tonumber(hex:sub(3, 4), 16) / 255, tonumber(hex:sub(5, 6), 16) / 255)
	end,
}

local TweenInfoMT = datatype("TweenInfo", nil, {
	__tostring = function(a) return string.format("TweenInfo(%g)", a.Time) end,
})
TweenInfo = {
	new = function(time, style, direction, repeatCount, reverses, delayTime)
		return setmetatable({
			Time = time or 1, EasingStyle = style, EasingDirection = direction,
			RepeatCount = repeatCount or 0, Reverses = reverses or false, DelayTime = delayTime or 0,
		}, TweenInfoMT)
	end,
}

local RectMT = datatype("Rect", {
	Width = function(s) return s.Max.X - s.Min.X end,
	Height = function(s) return s.Max.Y - s.Min.Y end,
}, {
	__tostring = function(a) return string.format("%g, %g, %g, %g", a.Min.X, a.Min.Y, a.Max.X, a.Max.Y) end,
})
Rect = {
	new = function(a, b, c, d)
		if _type(a) == "table" and a.X ~= nil then
			return setmetatable({ Min = a, Max = b }, RectMT)
		end
		return setmetatable({ Min = newVector2(a or 0, b or 0), Max = newVector2(c or 0, d or 0) }, RectMT)
	end,
}

local CFrameMT
local function newCFrame(x, y, z)
	return setmetatable({ Position = newVector3(x or 0, y or 0, z or 0), X = x or 0, Y = y or 0, Z = z or 0 }, CFrameMT)
end
CFrameMT = datatype("CFrame", {
	LookVector = function() return newVector3(0, 0, -1) end,
	RightVector = function() return newVector3(1, 0, 0) end,
	UpVector = function() return newVector3(0, 1, 0) end,
}, {
	__mul = function(a, b)
		if _typeof(b) == "Vector3" or (_type(b) == "table" and b.Z ~= nil and b.Position == nil) then
			return newVector3(a.X + b.X, a.Y + b.Y, a.Z + b.Z)
		end
		return newCFrame(a.X + b.X, a.Y + b.Y, a.Z + b.Z)
	end,
	__add = function(a, b) return newCFrame(a.X + b.X, a.Y + b.Y, a.Z + b.Z) end,
	__sub = function(a, b) return newCFrame(a.X - b.X, a.Y - b.Y, a.Z - b.Z) end,
	__eq = function(a, b) return a.X == b.X and a.Y == b.Y and a.Z == b.Z end,
	__tostring = function(a) return string.format("%g, %g, %g", a.X, a.Y, a.Z) end,
	_methods = {
		Inverse = function(s) return newCFrame(-s.X, -s.Y, -s.Z) end,
		Lerp = function(s, goal, alpha)
			return newCFrame(s.X + (goal.X - s.X) * alpha, s.Y + (goal.Y - s.Y) * alpha, s.Z + (goal.Z - s.Z) * alpha)
		end,
		PointToWorldSpace = function(s, v) return newVector3(s.X + v.X, s.Y + v.Y, s.Z + v.Z) end,
		PointToObjectSpace = function(s, v) return newVector3(v.X - s.X, v.Y - s.Y, v.Z - s.Z) end,
		GetComponents = function(s) return s.X, s.Y, s.Z, 1, 0, 0, 0, 1, 0, 0, 0, 1 end,
	},
})
CFrame = {
	new = function(a, b, c)
		if _type(a) == "table" and a.X ~= nil then return newCFrame(a.X, a.Y, a.Z) end
		return newCFrame(tonumber(a) or 0, tonumber(b) or 0, tonumber(c) or 0)
	end,
	Angles = function() return newCFrame(0, 0, 0) end,
	lookAt = function(eye) return newCFrame(eye.X, eye.Y, eye.Z) end,
	identity = newCFrame(0, 0, 0),
}

BrickColor = {
	new = function(v)
		if _type(v) == "number" then return { Number = v, Name = "Bright red", Color = newColor3(1, 0, 0) } end
		return { Number = 1, Name = _tostring(v), Color = newColor3(1, 1, 1) }
	end,
}
Random = {
	new = function(seed)
		local state = seed or 12345
		local rng = {}
		function rng:NextNumber(min, max)
			state = (state * 1103515245 + 12345) % 2147483648
			local v = state / 2147483648
			if min then return min + v * ((max or 1) - min) end
			return v
		end
		function rng:NextInteger(min, max)
			return math.floor(self:NextNumber(min, (max or min) + 1 - 1e-9))
		end
		return rng
	end,
}

local EnumItemMT = {
	__typeName = "EnumItem",
	__tostring = function(a) return "Enum." .. a.EnumType._name .. "." .. a.Name end,
}
local function makeEnumType(name, items)
	local t = { _name = name, _items = {} }
	for i, itemName in ipairs(items) do
		local item = setmetatable({ Name = itemName, Value = i - 1, EnumType = t }, EnumItemMT)
		t[itemName] = item
		table.insert(t._items, item)
	end
	function t:GetEnumItems() return self._items end
	return setmetatable(t, {
		__typeName = "Enum",
		__tostring = function() return "Enum." .. name end,
		__index = function(_, k)
			if k == "GetEnumItems" then return t.GetEnumItems end
			error(k .. " is not a valid member of Enum." .. name, 2)
		end,
	})
end

local ENUM_DEFS = {
	UserInputType = { "None", "MouseButton1", "MouseButton2", "MouseButton3", "MouseWheel", "MouseMovement", "Touch", "Keyboard", "Focus", "Accelerometer", "Gyro", "Gamepad1", "Gamepad2", "TextInput", "InputMethod" },
	UserInputState = { "None", "Begin", "Change", "End", "Cancel" },
	KeyCode = { "Unknown", "Backspace", "Tab", "Clear", "Return", "Pause", "Escape", "Space", "LeftShift", "RightShift", "LeftControl", "RightControl", "LeftAlt", "RightAlt", "A", "B", "C", "D", "E", "F", "G", "H", "I", "J", "K", "L", "M", "N", "O", "P", "Q", "R", "S", "T", "U", "V", "W", "X", "Y", "Z", "Zero", "One", "Two", "Three", "F1", "F2", "F3", "F4", "F5", "F6", "F7", "F8", "F9", "F10", "F11", "F12", "Left", "Right", "Up", "Down", "Delete", "Home", "End", "PageUp", "PageDown", "Insert", "Minus", "Equals", "LeftBracket", "RightBracket", "Semicolon", "Quote", "Backquote", "Comma", "Period", "Slash", "BackSlash" },
	EasingStyle = { "Linear", "Sine", "Back", "Quad", "Quart", "Quint", "Bounce", "Elastic", "Exponential", "Circular", "Cubic" },
	EasingDirection = { "In", "Out", "InOut" },
	Font = { "Legacy", "Arial", "ArialBold", "SourceSans", "SourceSansBold", "SourceSansSemibold", "Gotham", "GothamBold", "GothamSemibold", "Code", "Roboto", "RobotoCondensed" },
	TextXAlignment = { "Left", "Center", "Right" },
	TextYAlignment = { "Top", "Center", "Bottom" },
	SortOrder = { "Name", "Custom", "LayoutOrder" },
	NormalId = { "Right", "Top", "Back", "Left", "Bottom", "Front" },
	CameraType = { "Fixed", "Attach", "Watch", "Track", "Follow", "Custom", "Scriptable", "Orbital" },
	Material = { "Plastic", "SmoothPlastic", "Neon", "Wood", "Metal", "Glass", "ForceField" },
	FillDirection = { "Horizontal", "Vertical" },
	HorizontalAlignment = { "Center", "Left", "Right" },
	VerticalAlignment = { "Center", "Top", "Bottom" },
	ApplyStrokeMode = { "Contextual", "Border" },
	LineJoinMode = { "Round", "Bevel", "Miter" },
	BorderMode = { "Outline", "Middle", "Inset" },
	AutomaticSize = { "None", "X", "Y", "XY" },
	SizeConstraint = { "RelativeXY", "RelativeXX", "RelativeYY" },
	ZIndexBehavior = { "Global", "Sibling" },
	ScreenInsets = { "None", "DeviceSafeInsets", "CoreUISafeInsets", "TopbarSafeInsets" },
	SafeAreaCompatibility = { "None", "FullscreenExtension" },
	DragDetectorDragStyle = { "TranslateLine", "TranslatePlane", "Rotate", "BestForDevice" },
	DragDetectorResponseStyle = { "Physical", "Custom" },
	PlaybackState = { "Begin", "Delayed", "Playing", "Paused", "Completed", "Cancelled" },
	TweenStatus = { "Canceled", "Completed" },
	RenderPriority = { "First", "Input", "Camera", "Character", "Last" },
	HumanoidStateType = { "None", "Running", "Jumping", "Freefall", "Landed", "Dead", "Physics", "Seated", "Swimming" },
	MembershipType = { "None", "BuildersClub", "TurboBuildersClub", "OutrageousBuildersClub", "Premium" },
	CreatorType = { "User", "Group" },
	Genre = { "All", "TownAndCity", "Fantasy" },
	DevCameraOcclusionMode = { "Zoom", "Invisicam" },
	DevMovementMode = { "UserChoice", "KeyboardMouse", "ClickToMove", "Scriptable" },
	DevComputerMovementMode = { "UserChoice", "KeyboardMouse", "ClickToMove" },
	DevTouchMovementMode = { "UserChoice", "Thumbstick", "DPad", "Thumbpad", "ClickToMove" },
	DevComputerCameraMovementMode = { "UserChoice", "Classic", "Follow", "Orbital" },
	DevTouchCameraMovementMode = { "UserChoice", "Classic", "Follow", "Orbital" },
	DevEnableMouseLock = { "UserChoice", "On", "Off" },
	AvatarJointUpgrade = { "Default", "Disabled", "Enabled" },
}
Enum = setmetatable({}, {
	__index = function(_, k)
		local def = ENUM_DEFS[k]
		if def then
			local t = makeEnumType(k, def)
			rawset(Enum, k, t)
			return t
		end
		error(k .. " is not a valid member of Enum", 2)
	end,
	__tostring = function() return "Enum" end,
})
function Enum:GetEnums()
	local out = {}
	for name in pairs(ENUM_DEFS) do table.insert(out, Enum[name]) end
	return out
end

local EVENT_NAMES = {}
for _, n in ipairs({
	"InputBegan", "InputChanged", "InputEnded", "MouseButton1Down", "MouseButton1Up",
	"MouseButton2Down", "MouseButton2Up", "MouseEnter", "MouseLeave", "MouseMoved",
	"Activated", "Changed", "ChildAdded", "ChildRemoved", "DescendantAdded",
	"DescendantRemoving", "AncestryChanged", "Destroying", "DragStart", "DragContinue",
	"DragEnd", "Event", "Completed", "Touched", "TouchEnded", "Heartbeat", "RenderStepped",
	"Stepped", "JumpRequest", "WindowFocused", "WindowFocusReleased", "TextBoxFocused",
	"TextBoxFocusReleased", "LastInputTypeChanged", "CharacterAdded", "CharacterRemoving",
	"PlayerAdded", "PlayerRemoving", "Focused", "FocusLost", "SelectionGained", "SelectionLost",
	"MouseWheelForward", "MouseWheelBackward", "Button1Down", "Button1Up", "Button2Down",
	"Button2Up", "Move", "KeyDown", "KeyUp", "Idle", "Died", "HealthChanged", "Running",
	"Jumping", "FreeFalling", "StateChanged", "OnClientEvent", "OnServerEvent",
}) do EVENT_NAMES[n] = true end

local CLASS_DEFAULTS = {
	Frame = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = false, Draggable = false, BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, BorderColor3 = "color3", ZIndex = 1, LayoutOrder = 0, ClipsDescendants = false, Rotation = 0, AutomaticSize = "enumAutomaticSize" },
	TextLabel = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = false, Text = "", TextColor3 = "color3", TextSize = 14, Font = "enumFont", BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, ZIndex = 1, LayoutOrder = 0, TextXAlignment = "enumTextX", TextYAlignment = "enumTextY", TextScaled = false, RichText = false, Rotation = 0 },
	TextButton = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = true, Text = "", TextColor3 = "color3", TextSize = 14, Font = "enumFont", BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, ZIndex = 1, LayoutOrder = 0, AutoButtonColor = true, Modal = false, Selected = false, TextXAlignment = "enumTextX", Rotation = 0 },
	TextBox = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = true, Text = "", PlaceholderText = "", TextColor3 = "color3", TextSize = 14, Font = "enumFont", BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, ZIndex = 1, ClearTextOnFocus = true, MultiLine = false },
	ImageLabel = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = false, Image = "", ImageColor3 = "color3", ImageTransparency = 0, BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, ZIndex = 1, LayoutOrder = 0 },
	ImageButton = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = true, Image = "", ImageColor3 = "color3", BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, ZIndex = 1, AutoButtonColor = true },
	ScreenGui = { Enabled = true, ResetOnSpawn = true, IgnoreGuiInset = false, DisplayOrder = 0, ZIndexBehavior = "enumZIndex" },
	ScrollingFrame = { Position = "udim2", Size = "udim2", AnchorPoint = "vector2", Visible = true, Active = true, CanvasSize = "udim2", CanvasPosition = "vector2", ScrollBarThickness = 12, BackgroundColor3 = "color3", BackgroundTransparency = 0, BorderSizePixel = 1, ZIndex = 1, ClipsDescendants = true },
	UICorner = { CornerRadius = "udim" },
	UIStroke = { Color = "color3", Thickness = 1, Transparency = 0, ApplyStrokeMode = "enumStrokeMode" },
	UIPadding = { PaddingLeft = "udim", PaddingRight = "udim", PaddingTop = "udim", PaddingBottom = "udim" },
	UIListLayout = { Padding = "udim", FillDirection = "enumFill", HorizontalAlignment = "enumHAlign", VerticalAlignment = "enumVAlign", SortOrder = "enumSort" },
	UIGridLayout = { CellSize = "udim2", CellPadding = "udim2", FillDirection = "enumFill", SortOrder = "enumSort" },
	UIScale = { Scale = 1 },
	UIAspectRatioConstraint = { AspectRatio = 1 },
	UISizeConstraint = { MinSize = "vector2", MaxSize = "vector2big" },
	DragDetector = { Enabled = true, DragStyle = "enumDragStyle", ResponseStyle = "enumDragResponse", MaxDragAngle = 0, MaxDragTranslation = "vector3", MinDragAngle = 0, MinDragTranslation = "vector3", ReferenceInstance = nil },
	BindableEvent = {},
	BindableFunction = {},
	Folder = {},
	Model = { PrimaryPart = nil },
	Part = { Anchored = false, CanCollide = true, Position = "vector3", Size = "vector3one", CFrame = "cframe", Transparency = 0, Color = "color3", Material = "enumMaterial", BrickColor = "brickcolor" },
	Humanoid = { Health = 100, MaxHealth = 100, WalkSpeed = 16, JumpPower = 50, DisplayName = "" },
	LocalScript = { Disabled = false },
	Script = { Disabled = false },
	Sound = { SoundId = "", Volume = 0.5, Playing = false, Looped = false },
	RemoteEvent = {},
	RemoteFunction = {},
	NumberValue = { Value = 0 },
	StringValue = { Value = "" },
	BoolValue = { Value = false },
	ObjectValue = { Value = nil },
	IntValue = { Value = 0 },
	Camera = { CameraType = "enumCamera", CFrame = "cframe", FieldOfView = 70, ViewportSize = "vector2screen" },
	Player = { UserId = 424242, DisplayName = "Tester", MembershipType = "enumMembership", AccountAge = 100 },
}

local function defaultValue(kind)
	if kind == "udim2" then return newUDim2(0, 0, 0, 0)
	elseif kind == "udim" then return newUDim(0, 0)
	elseif kind == "vector2" then return newVector2(0, 0)
	elseif kind == "vector2big" then return newVector2(100000, 100000)
	elseif kind == "vector2screen" then return newVector2(800, 600)
	elseif kind == "vector3" then return newVector3(0, 0, 0)
	elseif kind == "vector3one" then return newVector3(4, 1, 2)
	elseif kind == "color3" then return newColor3(1, 1, 1)
	elseif kind == "cframe" then return newCFrame(0, 0, 0)
	elseif kind == "brickcolor" then return BrickColor.new(1)
	elseif kind == "enumAutomaticSize" then return Enum.AutomaticSize.None
	elseif kind == "enumFont" then return Enum.Font.Legacy
	elseif kind == "enumTextX" then return Enum.TextXAlignment.Center
	elseif kind == "enumTextY" then return Enum.TextYAlignment.Center
	elseif kind == "enumZIndex" then return Enum.ZIndexBehavior.Sibling
	elseif kind == "enumStrokeMode" then return Enum.ApplyStrokeMode.Contextual
	elseif kind == "enumFill" then return Enum.FillDirection.Vertical
	elseif kind == "enumHAlign" then return Enum.HorizontalAlignment.Center
	elseif kind == "enumVAlign" then return Enum.VerticalAlignment.Center
	elseif kind == "enumSort" then return Enum.SortOrder.Name
	elseif kind == "enumDragStyle" then return Enum.DragDetectorDragStyle.BestForDevice
	elseif kind == "enumDragResponse" then return Enum.DragDetectorResponseStyle.Physical
	elseif kind == "enumMaterial" then return Enum.Material.Plastic
	elseif kind == "enumCamera" then return Enum.CameraType.Custom
	elseif kind == "enumMembership" then return Enum.MembershipType.None
	end
	return kind
end

local InstanceMT
local function newInstance(className)
	local self = {
		_isInstance = true,
		ClassName = className,
		Name = className,
		_props = {},
		_children = {},
		_parent = nil,
		_events = {},
		_attributes = {},
		_destroyed = false,
	}
	local defaults = CLASS_DEFAULTS[className] or {}
	for k, kind in pairs(defaults) do
		self._props[k] = defaultValue(kind)
	end
	return setmetatable(self, InstanceMT)
end

local function absoluteSize(self)
	if self.ClassName == "ScreenGui" then return newVector2(800, 600) end
	local size = self._props.Size
	if not size then return newVector2(800, 600) end
	local parentSize = self._parent and absoluteSize(self._parent) or newVector2(800, 600)
	return newVector2(size.X.Scale * parentSize.X + size.X.Offset, size.Y.Scale * parentSize.Y + size.Y.Offset)
end
local function absolutePosition(self)
	local pos = self._props.Position
	if not pos or _typeof(pos) ~= "UDim2" then return newVector2(0, 0) end
	local parentPos = self._parent and absolutePosition(self._parent) or newVector2(0, 0)
	local parentSize = self._parent and absoluteSize(self._parent) or newVector2(800, 600)
	local size = absoluteSize(self)
	local anchor = self._props.AnchorPoint or newVector2(0, 0)
	return newVector2(
		parentPos.X + pos.X.Scale * parentSize.X + pos.X.Offset - anchor.X * size.X,
		parentPos.Y + pos.Y.Scale * parentSize.Y + pos.Y.Offset - anchor.Y * size.Y)
end

local InstanceMethods = {}
function InstanceMethods:Destroy()
	self._destroyed = true
	if self._events.Destroying then self._events.Destroying:_fire() end
	if self._parent then
		local siblings = self._parent._children
		for i, c in ipairs(siblings) do
			if c == self then table.remove(siblings, i) break end
		end
		self._parent = nil
	end
	for _, c in ipairs(table.clone(self._children)) do c:Destroy() end
end
function InstanceMethods:Clone()
	local copy = newInstance(self.ClassName)
	copy.Name = self.Name
	for k, v in pairs(self._props) do copy._props[k] = v end
	for _, c in ipairs(self._children) do
		local cc = c:Clone()
		cc.Parent = copy
	end
	return copy
end
function InstanceMethods:FindFirstChild(name, recursive)
	for _, c in ipairs(self._children) do
		if c.Name == name then return c end
	end
	if recursive then
		for _, c in ipairs(self._children) do
			local found = c:FindFirstChild(name, true)
			if found then return found end
		end
	end
	return nil
end
function InstanceMethods:FindFirstChildWhichIsA(className, recursive)
	for _, c in ipairs(self._children) do
		if c:IsA(className) then return c end
	end
	if recursive then
		for _, c in ipairs(self._children) do
			local found = c:FindFirstChildWhichIsA(className, true)
			if found then return found end
		end
	end
	return nil
end
function InstanceMethods:FindFirstChildOfClass(className)
	return self:FindFirstChildWhichIsA(className)
end
function InstanceMethods:WaitForChild(name, _timeout)
	local child = self:FindFirstChild(name)
	if child then return child end
	error("WaitForChild timed out (mock): " .. _tostring(name), 2)
end
function InstanceMethods:GetChildren()
	return table.clone(self._children)
end
function InstanceMethods:GetDescendants()
	local out = {}
	local function walk(inst)
		for _, c in ipairs(inst._children) do
			table.insert(out, c)
			walk(c)
		end
	end
	walk(self)
	return out
end
local CLASS_PARENTS = {
	Frame = "GuiObject", TextLabel = "GuiObject", TextButton = "GuiButton", TextBox = "GuiObject",
	ImageLabel = "GuiObject", ImageButton = "GuiButton", ScrollingFrame = "GuiObject",
	GuiButton = "GuiObject", GuiObject = "Instance", ScreenGui = "Instance",
	Part = "BasePart", BasePart = "Instance", DragDetector = "Instance",
}
function InstanceMethods:IsA(className)
	local c = self.ClassName
	while c do
		if c == className then return true end
		c = CLASS_PARENTS[c] or (c ~= "Instance" and "Instance" or nil)
	end
	return false
end
function InstanceMethods:GetPropertyChangedSignal(prop)
	local key = "_prop_" .. prop
	if not self._events[key] then self._events[key] = newSignal() end
	return self._events[key]
end
function InstanceMethods:GetAttribute(name) return self._attributes[name] end
function InstanceMethods:SetAttribute(name, value) self._attributes[name] = value end
function InstanceMethods:GetAttributes() return table.clone(self._attributes) end
function InstanceMethods:Fire(...)
	if self._events.Event then self._events.Event:_fire(...) end
end
function InstanceMethods:Invoke(...)
	if self._props.OnInvoke then return self._props.OnInvoke(...) end
	return nil
end
function InstanceMethods:FireServer(...) self._lastFireServer = table.pack(...) end
function InstanceMethods:InvokeServer(...) return nil end
function InstanceMethods:TweenPosition(goal, _dir, _style, _time, _override, callback)
	self._props.Position = goal
	if callback then task.defer(callback, Enum.TweenStatus.Completed) end
	return true
end
function InstanceMethods:TweenSize(goal, _dir, _style, _time, _override, callback)
	self._props.Size = goal
	if callback then task.defer(callback, Enum.TweenStatus.Completed) end
	return true
end
function InstanceMethods:TweenSizeAndPosition(size, pos, _dir, _style, _time, _override, callback)
	self._props.Size = size
	self._props.Position = pos
	if callback then task.defer(callback, Enum.TweenStatus.Completed) end
	return true
end
function InstanceMethods:GetFullName()
	local parts = { self.Name }
	local p = self._parent
	while p do
		table.insert(parts, 1, p.Name)
		p = p._parent
	end
	return table.concat(parts, ".")
end
function InstanceMethods:ClearAllChildren()
	for _, c in ipairs(table.clone(self._children)) do c:Destroy() end
end
function InstanceMethods:FindFirstAncestor(name)
	local p = self._parent
	while p do
		if p.Name == name then return p end
		p = p._parent
	end
	return nil
end
function InstanceMethods:FindFirstAncestorWhichIsA(className)
	local p = self._parent
	while p do
		if p:IsA(className) then return p end
		p = p._parent
	end
	return nil
end
function InstanceMethods:IsDescendantOf(ancestor)
	local p = self._parent
	while p do
		if p == ancestor then return true end
		p = p._parent
	end
	return false
end
function InstanceMethods:GetService(name)
	if self.ClassName == "DataModel" then return _services[name] end
	error("GetService is not a valid member of " .. self.ClassName, 2)
end
function InstanceMethods:HttpGet(_url)
	error("HttpGet not available in drag mock", 2)
end
function InstanceMethods:IsLoaded() return true end
function InstanceMethods:GetMouse()
	return _mouse
end
function InstanceMethods:Kick(_msg) end
function InstanceMethods:LoadCharacter() end
function InstanceMethods:GetState() return Enum.HumanoidStateType.Running end
function InstanceMethods:TakeDamage(amount) self._props.Health = (self._props.Health or 100) - amount end

InstanceMT = {
	__typeName = "Instance",
	__tostring = function(self) return self.Name end,
	__index = function(self, k)
		if k == "Parent" then return self._parent end
		if k == "AbsolutePosition" then return absolutePosition(self) end
		if k == "AbsoluteSize" then return absoluteSize(self) end
		if k == "AbsoluteRotation" then return self._props.Rotation or 0 end
		if InstanceMethods[k] then return InstanceMethods[k] end
		if self._props[k] ~= nil then return self._props[k] end

		for _, c in ipairs(self._children) do
			if c.Name == k then return c end
		end
		if EVENT_NAMES[k] then
			if not self._events[k] then self._events[k] = newSignal() end
			return self._events[k]
		end

		return nil
	end,
	__newindex = function(self, k, v)
		if k == "Parent" then
			if self._parent then
				local siblings = self._parent._children
				for i, c in ipairs(siblings) do
					if c == self then table.remove(siblings, i) break end
				end
				if self._parent._events.ChildRemoved then self._parent._events.ChildRemoved:_fire(self) end
			end
			self._parent = v
			if v then
				table.insert(v._children, self)
				if v._events.ChildAdded then v._events.ChildAdded:_fire(self) end
			end
			if self._events.AncestryChanged then self._events.AncestryChanged:_fire(self, v) end
			return
		end
		if k == "Name" then rawset(self, "Name", v) return end
		self._props[k] = v
		local sig = self._events["_prop_" .. k]
		if sig then sig:_fire() end
		if self._events.Changed then self._events.Changed:_fire(k) end
	end,
}

Instance = {
	new = function(className, parent)
		local inst = newInstance(className)
		if parent then inst.Parent = parent end
		return inst
	end,
}

local function makeService(name)
	local inst = newInstance(name)
	inst.Name = name
	return inst
end

local _mousePos = newVector2(0, 0)
_mouse = {
	X = 0, Y = 0, Target = nil, Hit = newCFrame(0, 0, 0),
	Move = newSignal(), Button1Down = newSignal(), Button1Up = newSignal(),
	Button2Down = newSignal(), Button2Up = newSignal(),
	WheelForward = newSignal(), WheelBackward = newSignal(),
	KeyDown = newSignal(), KeyUp = newSignal(), Idle = newSignal(),
}
setmetatable(_mouse, { __typeName = "Mouse" })

local _uis = makeService("UserInputService")
_uis._props.TouchEnabled = true
_uis._props.MouseEnabled = true
_uis._props.KeyboardEnabled = true
_uis._props.GamepadEnabled = false
_uis._props.AccelerometerEnabled = false
_uis._props.GyroscopeEnabled = false
_uis._props.VREnabled = false
for _, ev in ipairs({ "InputBegan", "InputChanged", "InputEnded", "JumpRequest", "WindowFocused", "WindowFocusReleased", "TextBoxFocused", "TextBoxFocusReleased", "LastInputTypeChanged", "TouchStarted", "TouchMoved", "TouchEnded", "TouchTap", "TouchLongPress", "TouchPinch", "TouchRotate", "TouchSwipe", "GamepadConnected", "GamepadDisconnected" }) do
	EVENT_NAMES[ev] = true
	_uis._events[ev] = newSignal()
end
local _keysDown = {}
local _mouseButtonsDown = {}
_uis._props.GetMouseLocation = function(_self) return _mousePos end
_uis._props.GetMouseDelta = function(_self) return newVector2(0, 0) end
_uis._props.IsKeyDown = function(_self, keyCode) return _keysDown[keyCode] == true end
_uis._props.IsMouseButtonPressed = function(_self, button) return _mouseButtonsDown[button] == true end
_uis._props.GetKeysPressed = function(_self) return {} end
_uis._props.GetMouseButtonsPressed = function(_self) return {} end
_uis._props.GetFocusedTextBox = function(_self) return nil end
_uis._props.GetLastInputType = function(_self) return Enum.UserInputType.MouseButton1 end

local _runService = makeService("RunService")
for _, ev in ipairs({ "Heartbeat", "RenderStepped", "Stepped" }) do
	_runService._events[ev] = newSignal()
end
local _renderBindings = {}
_runService._props.IsStudio = function(_self) return false end
_runService._props.IsClient = function(_self) return true end
_runService._props.IsServer = function(_self) return false end
_runService._props.IsRunning = function(_self) return true end
_runService._props.BindToRenderStep = function(_self, name, _priority, fn)
	_renderBindings[name] = fn
end
_runService._props.UnbindFromRenderStep = function(_self, name)
	_renderBindings[name] = nil
end

local _tweenService = makeService("TweenService")
_tweenService._props.Create = function(_self, inst, info, goals)
	local tween = {
		Instance = inst, TweenInfo = info, _goals = goals,
		Completed = newSignal(), PlaybackState = Enum.PlaybackState.Begin,
	}
	function tween:Play()
		for k, v in pairs(self._goals) do self.Instance[k] = v end
		self.PlaybackState = Enum.PlaybackState.Playing
		task.defer(function()
			self.PlaybackState = Enum.PlaybackState.Completed
			self.Completed:_fire(Enum.PlaybackState.Completed)
		end)
	end
	function tween:Cancel()
		self.PlaybackState = Enum.PlaybackState.Cancelled
	end
	function tween:Pause() self.PlaybackState = Enum.PlaybackState.Paused end
	setmetatable(tween, { __typeName = "Tween" })
	return tween
end
_tweenService._props.GetValue = function(_self, alpha) return alpha end

local _players = makeService("Players")
local _localPlayer = newInstance("Player")
_localPlayer.Name = "Tester"
_localPlayer._props.UserId = 424242
_localPlayer.Parent = _players
local _playerGui = makeService("PlayerGui")
_playerGui.Parent = _localPlayer
local _backpack = makeService("Backpack")
_backpack.Parent = _localPlayer
local _character = newInstance("Model")
_character.Name = "Tester"
local _humanoid = newInstance("Humanoid")
_humanoid.Parent = _character
local _rootPart = newInstance("Part")
_rootPart.Name = "HumanoidRootPart"
_rootPart.Parent = _character
_localPlayer._props.Character = _character
_players._props.LocalPlayer = _localPlayer
_players._props.GetPlayers = function(_self) return { _localPlayer } end
_players._props.GetPlayerFromCharacter = function(_self, _char) return _localPlayer end

local _coreGui = makeService("CoreGui")
local _starterGui = makeService("StarterGui")
_starterGui._props.SetCore = function(_self, _name, _value) end
_starterGui._props.GetCore = function(_self, _name) return false end
local _guiService = makeService("GuiService")
_guiService._props.GetGuiInset = function(_self) return newVector2(0, 36), newVector2(0, 0) end
_guiService._props.SelectedObject = nil
local _httpService = makeService("HttpService")
_httpService._props.GenerateGUID = function(_self) return "11111111-2222-4333-a444-555555555555" end
_httpService._props.JSONEncode = function(_self, v) return _tostring(v) end
_httpService._props.JSONDecode = function(_self, _s) return {} end
local _collection = makeService("CollectionService")
_collection._props.GetTagged = function(_self, _tag) return {} end
_collection._props.HasTag = function(_self, _inst, _tag) return false end
_collection._props.AddTag = function(_self, _inst, _tag) end
_collection._props.RemoveTag = function(_self, _inst, _tag) end
_collection._props.GetTags = function(_self, _inst) return {} end
local _contextAction = makeService("ContextActionService")
_contextAction._props.BindAction = function(_self, ...) end
_contextAction._props.UnbindAction = function(_self, _name) end
local _workspace = makeService("Workspace")
_workspace._props.CurrentCamera = newInstance("Camera")
local _lighting = makeService("Lighting")
local _replicated = makeService("ReplicatedStorage")
local _soundService = makeService("SoundService")
local _textService = makeService("TextService")
_textService._props.GetTextSize = function(_self, text, size)
	return newVector2(#_tostring(text) * (size or 14) * 0.5, size or 14)
end

_services = {
	UserInputService = _uis,
	RunService = _runService,
	TweenService = _tweenService,
	Players = _players,
	CoreGui = _coreGui,
	StarterGui = _starterGui,
	GuiService = _guiService,
	HttpService = _httpService,
	CollectionService = _collection,
	ContextActionService = _contextAction,
	Workspace = _workspace,
	Lighting = _lighting,
	ReplicatedStorage = _replicated,
	SoundService = _soundService,
	TextService = _textService,
}

game = newInstance("DataModel")
game.Name = "game"
game._props.PlaceId = 123456
game._props.JobId = "mock-job-id"
game._props.CreatorId = 1
game._props.CreatorType = Enum.CreatorType.User
workspace = _workspace
script = newInstance("LocalScript")
script.Name = "LocalScript"

local _genv = {}
function getgenv() return _genv end
function gethui() return _coreGui end
syn = { protect_gui = function(_gui) end, request = nil }
gethui = gethui
function identifyexecutor() return "MockExecutor", "1.0" end
function getexecutorname() return "MockExecutor" end
function isrbxactive() return true end
function mousemoveabs(x, y) _mousePos = newVector2(x, y) end
function mouse1press() end
function mouse1release() end
function mouse1click() end
function keypress(_code) end
function keyrelease(_code) end

Drawing = {
	new = function(kind)
		local obj = { _kind = kind, Visible = false, Position = newVector2(0, 0), Size = newVector2(0, 0), Text = "", Color = newColor3(1, 1, 1), Thickness = 1, Transparency = 0, Filled = false, Radius = 0 }
		function obj:Remove() self.Visible = false self._removed = true end
		function obj:Destroy() self:Remove() end
		return setmetatable(obj, { __typeName = "Drawing" })
	end,
}
function cleardrawcache() end
function isrenderobj(obj) return type(obj) == "table" and obj._kind ~= nil end

typeof = function(v)
	local mt = getmetatable(v)
	if _type(mt) == "table" and mt.__typeName then return mt.__typeName end
	return _typeof(v)
end

local InputObjectMT = { __typeName = "InputObject" }
local function makeInput(inputType, state, x, y, dx, dy)
	local input = {
		UserInputType = inputType,
		UserInputState = state or Enum.UserInputState.Begin,
		Position = newVector3(x or 0, y or 0, 0),
		Delta = newVector3(dx or 0, dy or 0, 0),
		KeyCode = Enum.KeyCode.Unknown,
		Changed = newSignal(),
	}
	return setmetatable(input, InputObjectMT)
end

__mock = {}
__mock.uis = _uis
__mock.runService = _runService
__mock.players = _players
__mock.localPlayer = _localPlayer
__mock.playerGui = _playerGui
__mock.coreGui = _coreGui
__mock.mouse = _mouse
__mock.now = function() return _now end

function __mock.makeInput(inputType, state, x, y, dx, dy)
	return makeInput(inputType, state, x, y, dx, dy)
end

function __mock.uisInput(eventName, input)
	if input.UserInputType == Enum.UserInputType.MouseButton1
		or input.UserInputType == Enum.UserInputType.MouseButton2
		or input.UserInputType == Enum.UserInputType.Touch then
		if eventName == "InputBegan" then _mouseButtonsDown[input.UserInputType] = true end
		if eventName == "InputEnded" then _mouseButtonsDown[input.UserInputType] = false end
	end
	_mousePos = newVector2(input.Position.X, input.Position.Y)
	_mouse.X, _mouse.Y = input.Position.X, input.Position.Y
	_uis._events[eventName]:_fire(input, false)
end

function __mock.guiInput(inst, eventName, input)
	_mousePos = newVector2(input.Position.X, input.Position.Y)
	_mouse.X, _mouse.Y = input.Position.X, input.Position.Y
	if inst._events[eventName] then inst._events[eventName]:_fire(input) end
end

function __mock.setMouse(x, y)
	local dx, dy = x - _mouse.X, y - _mouse.Y
	_mousePos = newVector2(x, y)
	_mouse.X, _mouse.Y = x, y
	_mouse.Move:_fire()
	return dx, dy
end

function __mock.pump(seconds)
	local target = _now + (seconds or 0)
	while _now < target do
		local step = math.min(1 / 60, target - _now)
		_now += step
		_runDue(_now)
		for _name, fn in pairs(_renderBindings) do
			local co = coroutine.create(fn)
			_resume(co, step)
		end
		if _runService._events.RenderStepped then _runService._events.RenderStepped:_fire(step) end
		if _runService._events.Stepped then _runService._events.Stepped:_fire(_now, step) end
		if _runService._events.Heartbeat then _runService._events.Heartbeat:_fire(step) end
		_runDue(_now)
	end
	_runDue(target)
end

function __mock.frame(n)
	__mock.pump((n or 1) / 60)
end

function __mock.run(fn, drainSeconds)
	local co = coroutine.create(fn)
	_resume(co)
	__mock.pump(drainSeconds or 0.5)
end
