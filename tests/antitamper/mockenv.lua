local _type = type
local _typeof = typeof
local _realDebugInfo = debug.info
local _realTraceback = debug.traceback
local _realSetfenv = setfenv
local _realGetfenv = getfenv
local _osTime = os.time
local _pcall = pcall
local _error = error

AT_MOCK_CFG = AT_MOCK_CFG or { permissive = false }
local CFG = AT_MOCK_CFG

local CREG = {}
local function regC(name, fn)
	CREG[fn] = name
	return fn
end

local function infoShim(fn, what)
	local name = CREG[fn]
	if name == nil then
		return _realDebugInfo(fn, what)
	end
	local outs = {}
	for i = 1, #what do
		local c = what:sub(i, i)
		if c == "s" then
			outs[#outs + 1] = "[C]"
		elseif c == "l" then
			outs[#outs + 1] = -1
		elseif c == "n" then
			outs[#outs + 1] = name
		elseif c == "a" then
			outs[#outs + 1] = 0
			outs[#outs + 1] = true
		elseif c == "f" then
			outs[#outs + 1] = fn
		else
			outs[#outs + 1] = nil
		end
	end
	return table.unpack(outs)
end
regC("info", infoShim)
local tracebackShim = regC("traceback", function(...)
	return _realTraceback(...)
end)
debug = table.freeze({ info = infoShim, traceback = tracebackShim })

local function typeShim(v)
	if _type(v) == "table" and v._isUserdata then
		return "userdata"
	end
	return _type(v)
end
regC("type", typeShim)
type = typeShim

local function typeofShim(v)
	if _type(v) == "table" and v._mockTypeof then
		return v._mockTypeof
	end
	if _type(v) == "vector" then
		return "Vector3"
	end
	return _typeof(v)
end
regC("typeof", typeofShim)
typeof = typeofShim

local function setfenvShim(target, env)
	if CREG[target] ~= nil then
		_error("'setfenv' cannot change environment of given object", 2)
	end
	return _realSetfenv(target, env)
end
regC("setfenv", setfenvShim)
setfenv = setfenvShim

local _realGetmetatable = getmetatable
local function getmetatableShim(v)

	if _type(v) == "string" or (_type(v) == "table" and rawget(v, "_isUserdata")) then
		return "The metatable is locked"
	end
	return _realGetmetatable(v)
end
regC("getmetatable", getmetatableShim)
getmetatable = getmetatableShim

local GENV = {}
function getgenv()
	return GENV
end

warn = regC("warn", function(...) end)

version = regC("version", function()
	return "0.743.0.7430000"
end)
tick = regC("tick", function()
	return _osTime() + 0.5
end)

SecurityCapabilities = {
	fromCurrent = regC("fromCurrent", function()
		return { _isUserdata = true, _mockTypeof = "SecurityCapabilities" }
	end),
}

local function ctorNum(fname, i, v)
	if v ~= nil and _type(v) ~= "number" then
		_error(string.format("invalid argument #%d to '%s' (number expected, got %s)", i, fname, _type(v)), 2)
	end
end

local function ctorCoerce(fname, i, v)
	if _type(v) == "number" then return v end
	if _type(v) == "string" then return tonumber(v) or 0 end
	return 0
end
local function newUDim(scale, offset)
	return { _isUserdata = true, _mockTypeof = "UDim", Scale = scale or 0, Offset = offset or 0 }
end

local UDim2MT = {
	__add = function(a, b)
		return UDim2.new(a.X.Scale + b.X.Scale, a.X.Offset + b.X.Offset, a.Y.Scale + b.Y.Scale, a.Y.Offset + b.Y.Offset)
	end,
	__sub = function(a, b)
		return UDim2.new(a.X.Scale - b.X.Scale, a.X.Offset - b.X.Offset, a.Y.Scale - b.Y.Scale, a.Y.Offset - b.Y.Offset)
	end,
}
local function newUDim2(xs, xo, ys, yo)
	local v = { _isUserdata = true, _mockTypeof = "UDim2", X = newUDim(xs, xo), Y = newUDim(ys, yo) }
	return setmetatable(v, UDim2MT)
end
UDim = { new = regC("new", function(s, o)
	s = ctorCoerce("new", 1, s)
	o = ctorCoerce("new", 2, o)
	return newUDim(s, o)
end) }
UDim2 = {
	new = regC("new", function(xs, xo, ys, yo)

		if _type(xs) == "table" and xs._mockTypeof == "UDim" then
			local v = { _isUserdata = true, _mockTypeof = "UDim2", X = xs, Y = xo }
			return setmetatable(v, UDim2MT)
		end
		xs = ctorCoerce("new", 1, xs)
		xo = ctorCoerce("new", 2, xo)
		ys = ctorCoerce("new", 3, ys)
		yo = ctorCoerce("new", 4, yo)
		return newUDim2(xs, xo, ys, yo)
	end),
	fromOffset = regC("fromOffset", function(x, y)
		x = ctorCoerce("fromOffset", 1, x)
		y = ctorCoerce("fromOffset", 2, y)
		return newUDim2(0, x, 0, y)
	end),
	fromScale = regC("fromScale", function(x, y)
		x = ctorCoerce("fromScale", 1, x)
		y = ctorCoerce("fromScale", 2, y)
		return newUDim2(x, 0, y, 0)
	end),
}

local VectorMT = {
	__index = function(self, k)
		if k == "Magnitude" then
			local z = self.Z or 0
			return math.sqrt(self.X * self.X + self.Y * self.Y + z * z)
		end
		if k == "Unit" then
			local m = math.sqrt(self.X * self.X + self.Y * self.Y + (self.Z or 0) * (self.Z or 0))
			if m == 0 then return self._ctor(0, 0, self.Z and 0) end
			return self._ctor(self.X / m, self.Y / m, self.Z and ((self.Z or 0) / m))
		end
		if k == "Lerp" then
			return function(self2, other, alpha)
				return self2._ctor(
					self2.X + (other.X - self2.X) * alpha,
					self2.Y + (other.Y - self2.Y) * alpha,
					self2.Z and ((self2.Z or 0) + ((other.Z or 0) - (self2.Z or 0)) * alpha))
			end
		end
		if k == "Angle" then
			return function(self2, other)
				local d = self2.X * other.X + self2.Y * other.Y + (self2.Z or 0) * (other.Z or 0)
				local m = self2.Magnitude * other.Magnitude
				if m == 0 then return 0 end
				local c = d / m
				if c > 1 then c = 1 elseif c < -1 then c = -1 end
				return math.acos(c)
			end
		end
		if k == "Dot" then
			return function(self2, other)
				return self2.X * other.X + self2.Y * other.Y + (self2.Z or 0) * (other.Z or 0)
			end
		end
		if k == "Cross" then
			return function(self2, other)
				local az, bz = self2.Z or 0, other.Z or 0
				return self2._ctor(self2.Y * bz - az * other.Y, az * other.X - self2.X * bz, self2.X * other.Y - self2.Y * other.X)
			end
		end
		return nil
	end,
	__add = function(a, b) return a._ctor(a.X + b.X, a.Y + b.Y, a.Z and (a.Z + (b.Z or 0))) end,
	__sub = function(a, b) return a._ctor(a.X - b.X, a.Y - b.Y, a.Z and (a.Z - (b.Z or 0))) end,
	__eq = function(a, b)
		return _type(b) == "table" and a.X == b.X and a.Y == b.Y and (a.Z or 0) == (b.Z or 0)
	end,
}
local function newVector3(x, y, z)
	local v = { _isUserdata = true, _mockTypeof = "Vector3", X = x or 0, Y = y or 0, Z = z or 0 }
	v._ctor = function(nx, ny, nz) return newVector3(nx, ny, nz) end
	return setmetatable(v, VectorMT)
end
local function newVector2(x, y)
	local v = { _isUserdata = true, _mockTypeof = "Vector2", X = x or 0, Y = y or 0 }
	v._ctor = function(nx, ny) return newVector2(nx, ny) end
	return setmetatable(v, VectorMT)
end
Vector3 = { new = regC("new", function(x, y, z)

	return newVector3(tonumber(x) or 0, tonumber(y) or 0, tonumber(z) or 0)
end) }
Vector2 = { new = regC("new", function(x, y)
	x = ctorCoerce("new", 1, x)
	y = ctorCoerce("new", 2, y)
	return newVector2(x, y)
end) }

local Color3MT = {
	__eq = function(a, b)
		return _type(b) == "table" and a.R == b.R and a.G == b.G and a.B == b.B
	end,
	__index = function(self, k)
		if k == "Lerp" then
			return function(self2, other, alpha)
				if _type(other) ~= "table" or other._mockTypeof ~= "Color3" then
					_error(string.format("Unable to cast %s to Color3", _type(other)), 2)
				end
				local a = tonumber(alpha) or 0
				return newColor3(
					self2.R + (other.R - self2.R) * a,
					self2.G + (other.G - self2.G) * a,
					self2.B + (other.B - self2.B) * a)
			end
		end
		if k == "ToHex" then
			return function(self2)
				return string.format("%02x%02x%02x",
					math.floor(self2.R * 255 + 0.5),
					math.floor(self2.G * 255 + 0.5),
					math.floor(self2.B * 255 + 0.5))
			end
		end
		if k == "ToHSV" then
			return function(self2)
				local r, g, b = self2.R, self2.G, self2.B
				local mx = math.max(r, g, b)
				local mn = math.min(r, g, b)
				local d = mx - mn
				local h = 0
				if d > 0 then
					if mx == r then
						h = ((g - b) / d) % 6
					elseif mx == g then
						h = (b - r) / d + 2
					else
						h = (r - g) / d + 4
					end
					h /= 6

					if h == 0 then h = 1 end
				end
				local s = mx == 0 and 0 or d / mx
				return h, s, mx
			end
		end
		return nil
	end,
}
local function newColor3(r, g, b)
	local v = { _isUserdata = true, _mockTypeof = "Color3", R = r or 0, G = g or 0, B = b or 0 }
	return setmetatable(v, Color3MT)
end
Color3 = {
	new = regC("new", function(r, g, b)
		r = ctorCoerce("new", 1, r)
		g = ctorCoerce("new", 2, g)
		b = ctorCoerce("new", 3, b)
		return newColor3(r, g, b)
	end),
	fromRGB = regC("fromRGB", function(r, g, b)
		r = ctorCoerce("fromRGB", 1, r)
		g = ctorCoerce("fromRGB", 2, g)
		b = ctorCoerce("fromRGB", 3, b)
		return newColor3((r or 0) / 255, (g or 0) / 255, (b or 0) / 255)
	end),
	fromHSV = regC("fromHSV", function(h, s, v)
		h = ctorCoerce("fromHSV", 1, h)
		s = ctorCoerce("fromHSV", 2, s)
		v = ctorCoerce("fromHSV", 3, v)
		h, s, v = h or 0, s or 0, v or 0
		local i = math.floor(h * 6) % 6
		local f = h * 6 - math.floor(h * 6)
		local p = v * (1 - s)
		local q = v * (1 - f * s)
		local t = v * (1 - (1 - f) * s)
		if i == 0 then return newColor3(v, t, p)
		elseif i == 1 then return newColor3(q, v, p)
		elseif i == 2 then return newColor3(p, v, t)
		elseif i == 3 then return newColor3(p, q, v)
		elseif i == 4 then return newColor3(t, p, v)
		else return newColor3(v, p, q) end
	end),
	fromHex = regC("fromHex", function(hex)
		local str = tostring(hex):gsub("^#", "")
		if #str ~= 6 or str:find("[^%x]") then
			_error("Unable to convert characters to hex value", 2)
		end
		return newColor3(
			(tonumber(str:sub(1, 2), 16) or 0) / 255,
			(tonumber(str:sub(3, 4), 16) or 0) / 255,
			(tonumber(str:sub(5, 6), 16) or 0) / 255)
	end),
}

local CFrameMT = {}
local function newCFrame(px, py, pz, rot)
	local v = {
		_isUserdata = true, _mockTypeof = "CFrame",
		Position = newVector3(px or 0, py or 0, pz or 0),
		_rot = rot or { 1, 0, 0, 0, 1, 0, 0, 0, 1 },
	}
	return setmetatable(v, CFrameMT)
end
local function rotMul(ar, br)
	local rot = {}
	for i = 1, 3 do
		for j = 1, 3 do
			rot[(i - 1) * 3 + j] = ar[(i - 1) * 3 + 1] * br[j]
				+ ar[(i - 1) * 3 + 2] * br[3 + j]
				+ ar[(i - 1) * 3 + 3] * br[6 + j]
		end
	end
	return rot
end
CFrameMT.__index = function(self, k)
	if k == "Inverse" then
		return function(self2)
			local r, p = self2._rot, self2.Position
			local inv = { r[1], r[4], r[7], r[2], r[5], r[8], r[3], r[6], r[9] }
			return newCFrame(
				-(inv[1] * p.X + inv[2] * p.Y + inv[3] * p.Z),
				-(inv[4] * p.X + inv[5] * p.Y + inv[6] * p.Z),
				-(inv[7] * p.X + inv[8] * p.Y + inv[9] * p.Z),
				inv
			)
		end
	end
	if k == "GetComponents" then
		return function(self2)
			local p, r = self2.Position, self2._rot
			return p.X, p.Y, p.Z, r[1], r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9]
		end
	end
	return nil
end
CFrameMT.__mul = function(a, b)
	local ar, br = a._rot, b._rot
	local bp = b.Position
	return newCFrame(
		a.Position.X + ar[1] * bp.X + ar[2] * bp.Y + ar[3] * bp.Z,
		a.Position.Y + ar[4] * bp.X + ar[5] * bp.Y + ar[6] * bp.Z,
		a.Position.Z + ar[7] * bp.X + ar[8] * bp.Y + ar[9] * bp.Z,
		rotMul(ar, br)
	)
end
CFrame = {
	new = regC("new", function(x, y, z)
		return newCFrame(x or 0, y or 0, z or 0)
	end),
	Angles = regC("Angles", function(rx, ry, rz)
		local cx, sx = math.cos(rx or 0), math.sin(rx or 0)
		local cy, sy = math.cos(ry or 0), math.sin(ry or 0)
		local cz, sz = math.cos(rz or 0), math.sin(rz or 0)
		local rotX = { 1, 0, 0, 0, cx, -sx, 0, sx, cx }
		local rotY = { cy, 0, sy, 0, 1, 0, -sy, 0, cy }
		local rotZ = { cz, -sz, 0, sz, cz, 0, 0, 0, 1 }
		return newCFrame(0, 0, 0, rotMul(rotMul(rotX, rotY), rotZ))
	end),
	lookAt = regC("lookAt", function(eye, target)
		local zx, zy, zz = eye.X - target.X, eye.Y - target.Y, eye.Z - target.Z
		local zl = math.sqrt(zx * zx + zy * zy + zz * zz)
		if zl == 0 then zl = 1 end
		zx, zy, zz = zx / zl, zy / zl, zz / zl
		local xx, xy, xz = zz, 0, -zx
		local xl = math.sqrt(xx * xx + xy * xy + xz * xz)
		if xl == 0 then xx, xy, xz, xl = 1, 0, 0, 1 end
		xx, xy, xz = xx / xl, xy / xl, xz / xl
		local yx, yy, yz = zy * xz - zz * xy, zz * xx - zx * xz, zx * xy - zy * xx
		return newCFrame(eye.X, eye.Y, eye.Z, { xx, yx, zx, xy, yy, zy, xz, yz, zz })
	end),
}
Ray = {
	new = regC("new", function(origin, direction)
		return { _isUserdata = true, _mockTypeof = "Ray", Origin = origin, Direction = direction }
	end),
}

local enumTypes = {}
local EnumItemMT = {
	__tostring = function(self)
		return "Enum." .. self.EnumType._typeName .. "." .. self.Name
	end,
}
local function makeEnumType(typeName, items)
	local byName, byValue = {}, {}
	local enumType = { _isUserdata = true, _mockTypeof = "Enum", _typeName = typeName }
	for itemName, value in pairs(items) do
		local item = { _isUserdata = true, _mockTypeof = "EnumItem", Name = itemName, Value = value, EnumType = enumType }
		setmetatable(item, EnumItemMT)
		byName[itemName] = item
		byValue[value] = item
	end
	setmetatable(enumType, {
		__index = function(self, k)
			if k == "GetEnumItems" then
				return regC("GetEnumItems", function(self2)
					if self2 ~= enumType then _error("GetEnumItems called without the EnumType receiver", 2) end
					local items = {}
					for _, item in pairs(byName) do items[#items + 1] = item end
					table.sort(items, function(a, b) return a.Value < b.Value end)
					return items
				end)
			end
			if k == "FromName" then
				return regC("FromName", function(self2, name)
					if self2 ~= enumType then _error("FromName called without the EnumType receiver", 2) end
					return byName[name]
				end)
			elseif k == "FromValue" then
				return regC("FromValue", function(self2, value)
					if self2 ~= enumType then _error("FromValue called without the EnumType receiver", 2) end
					return byValue[value]
				end)
			end
			local item = byName[k]
			if item == nil then

				_error(string.format("%s is not a valid member of %s", tostring(k), typeName), 2)
			end
			return item
		end,
	})
	enumTypes[typeName] = enumType
	return enumType
end
makeEnumType("HumanoidStateType", { FallingDown = 0, Running = 1, Jumping = 2, Swimming = 3, Flying = 8, Dead = 15 })
makeEnumType("Material", { Plastic = 256, SmoothPlastic = 272, Neon = 288, Wood = 512, WoodPlanks = 528, Marble = 784, Basalt = 788, Slate = 800, CrackedLava = 804, Concrete = 816, Limestone = 820, Granite = 832, Pavement = 836, Brick = 848, Pebble = 864, Cobblestone = 880, Rock = 896, Sandstone = 912, CorrodedMetal = 1040, DiamondPlate = 1056, Foil = 1072, Metal = 1088, Grass = 1280, LeafyGrass = 1284, Sand = 1296, Fabric = 1312, Snow = 1328, Mud = 1344, Ground = 1360, Asphalt = 1376, Salt = 1392, Ice = 1536, Glacier = 1552, Glass = 1568, ForceField = 1584, Air = 1792, Water = 2048, Cardboard = 2304, Carpet = 2305, CeramicTiles = 2306, ClayRoofTiles = 2307, RoofShingles = 2308, Leather = 2309, Plaster = 2310, Rubber = 2311 })
makeEnumType("PlaybackState", { Begin = 0, Delayed = 1, Playing = 2, Paused = 3, Completed = 4, Cancelled = 5 })
makeEnumType("CameraType", { Fixed = 0, Attach = 1, Watch = 2, Track = 3, Follow = 4, Custom = 5, Scriptable = 6, Orbital = 7 })
makeEnumType("CameraMode", { Classic = 0, Follow = 1, Orbital = 2, LockFirstPerson = 3, Custom = 4 })
makeEnumType("TextXAlignment", { Left = 0, Center = 1, Right = 2 })
makeEnumType("TextYAlignment", { Top = 0, Center = 1, Bottom = 2 })
makeEnumType("NameOcclusion", { NoOcclusion = 0, EnemyOcclusion = 1, OccludeAll = 2 })
makeEnumType("RollOffMode", { Inverse = 0, Linear = 1, LinearSquare = 2, InverseTapered = 3 })
makeEnumType("Font", { Legacy = 0, Arial = 1, SourceSans = 3, Gotham = 14 })
makeEnumType("MembershipType", { None = 0, BuildersClub = 1, TurboBuildersClub = 2, OutrageousBuildersClub = 3, Premium = 4 })
makeEnumType("CompressionAlgorithm", { Zstd = 0 })
makeEnumType("KeyCode", { Unknown = 0, Return = 13, Space = 32, A = 97, B = 98 })
makeEnumType("ZIndexBehavior", { Global = 0, Sibling = 1 })
makeEnumType("NormalId", { Right = 0, Top = 1, Back = 2, Left = 3, Bottom = 4, Front = 5 })
makeEnumType("SortOrder", { Name = 0, LayoutOrder = 1, Custom = 2 })

local EnumRegistryNames = "AccessModifierType AccessoryType ActionOnAutoResumeSync ActionOnStopSync ActionType ActivePayerStatus ActuatorRelativeTo ActuatorType AdAvailabilityResult AdEventType AdFormat AdShape AdTeleportMethod AdUIEventType AdUIType AdUnitStatus AdornCullingMode AdornShading AgeCheckStatus AlignType AlphaMode AnalyticsCustomFieldKeys AnalyticsEconomyAction AnalyticsEconomyFlowType AnalyticsEconomyTransactionType AnalyticsLogLevel AnalyticsProgressionStatus AnalyticsProgressionType AnimatedImagePlaybackState AnimatedImageScaleType AnimationClipFromVideoStatus AnimationNodeBlend2DInputMode AnimationNodeBlendMode AnimationNodeInterruptible AnimationNodePhaseSync AnimationNodePlayMode AnimationNodeTransitionType AnimationNodeTransitionWhen AnimationNodeType AnimationNodeWaitFor AnimationPriority AnimationValueNodeType AnimatorRetargetingMode AnnotationChannelContentPreference AnnotationEditingMode AnnotationPlaceContentPreference AnnotationRequestStatus AnnotationRequestType AntiAliasing AppLifecycleManagerState AppShellActionType AppShellFeature AppUpdateStatus ApplyShadowMode ApplyStrokeMode AspectType AssetCreatorType AssetFetchStatus AssetRepresentation AssetType AssetTypeVerification AudioApiRollout AudioCaptureMode AudioChannelLayout AudioFilterType AudioPositionType AudioSampleFormat AudioSimulationFidelity AudioSubType AudioWindowSize AuthorityMode AutoIndentRule AutomaticSize AvatarAssetType AvatarChatServiceFeature AvatarContextMenuOption AvatarGenerationError AvatarItemType AvatarPromptResult AvatarSettingsAccessoryLimitMethod AvatarSettingsAccessoryMode AvatarSettingsAnimationClipsMode AvatarSettingsAnimationPacksMode AvatarSettingsAppearanceMode AvatarSettingsBuildMode AvatarSettingsCharacterControllerMode AvatarSettingsClothingMode AvatarSettingsCollisionMode AvatarSettingsCustomAccessoryMode AvatarSettingsCustomBodyType AvatarSettingsCustomClothingMode AvatarSettingsHitAndTouchDetectionMode AvatarSettingsJumpMode AvatarSettingsLegacyCollisionMode AvatarSettingsScaleMode AvatarThumbnailCustomizationType AvatarUnificationMode Axis BasicMeshPartShape BenefitType BinType BodyPart BodyPartR15 BorderMode BorderStrokePosition BranchStatus BreakReason BreakpointRemoveReason BulkMoveMode BundleType Button ButtonStyle CageType CameraMode CameraNavigationModel CameraPanMode CameraSpeedAdjustBinding CameraType CanCollaborateError CaptureGalleryPermission CaptureType CatalogCategoryFilter CatalogSortAggregation CatalogSortType CellBlock CellMaterial CellOrientation CenterDialogType CharacterControlMode ChatCallbackType ChatColor ChatMode ChatPrivacyMode ChatRestrictionStatus ChatStyle ChatVersion ClientAnimatorThrottlingMode CloseReason CollaboratorStatus CollisionFidelity CommandPermission CompileTarget CompletionAcceptanceBehavior CompletionItemKind CompletionItemTag CompletionTriggerKind CompositeValueCurveType CompressionAlgorithm ComputerCameraMovementMode ComputerMovementMode ConfigSnapshotErrorState ConnectionError ConnectionState ContentSourceType ContextActionPriority ContextActionResult ControlMode CoreGuiType CreateAssetResult CreateContentResult CreateOutfitFailure CreatorType CreatorTypeFilter CurrencyType CustomCameraMode DataModelChangeType DataModelExtractorFileType DataStoreRequestType DebugBreakModeType DebuggerEndReason DebuggerExceptionBreakMode DebuggerFrameType DebuggerPauseReason DebuggerResumeType DebuggerStatus DefaultScriptSyncFileType DevCameraOcclusionMode DevComputerCameraMovementMode DevComputerMovementMode DevTouchCameraMovementMode DevTouchMovementMode DeveloperMemoryTag DeviceFeatureType DeviceForm DeviceLevel DeviceSimulatorScalingMode DeviceType DialogBehaviorType DialogPurpose DialogTone DigitsRigDescriptionSide DiscountType DisplayScalingMode DisplaySize DistanceAttenuationMode DomainType DominantAxis DraftStatusCode DragDetectorDragStyle DragDetectorPermissionPolicy DragDetectorResponseStyle DraggerCoordinateSpace DraggerMovementMode DraggingScrollBar EasingDirection EasingStyle EditableStatus ElasticBehavior EmitterPositionType EngagementLevel EngineFolder EnviromentalPhysicsThrottle ExperienceActivationStatus ExperienceAuthScope ExperienceEventStatus ExperienceStateCaptureSelectionMode ExperienceStateRecordingLoadMode ExperienceStateRecordingLoadSourceType ExperienceStateRecordingPlaybackMode ExplosionType ExternalEditorMode FACSDataLod FacialAgeEstimationResultType FacialAnimationStreamingState FacsActionUnit FeatureRestrictionAbuseVector FeedbackType FieldOfViewMode FillDirection FilterErrorType FilterResult FilterType FinishRecordingOperation FluidFidelity FluidForces Font FontSize FontStyle FontWeight ForceLimitMode FormFactor FrameStyle FramerateManagerMode FriendRequestEvent FriendStatus FrustumStreamingMode FunctionalTestResult GameAvatarType GamepadType GearGenreSetting GearType GenerateMomentTextResult Genre GradientTileMode GradientType GraphicsMode GraphicsOptimizationMode GroupMembershipStatus GuiState GuiType HandlesStyle HapticEffectType HashAlgorithm HighlightDepthMode HorizontalAlignment HoverAnimateSpeed HttpCachePolicy HttpCompression HttpContentType HttpError HttpRequestType HumanoidCollisionType HumanoidDisplayDistanceType HumanoidHealthDisplayType HumanoidRigType HumanoidStateType IKCollisionsMode IKControlConstraintSupport IKControlType IXPLoadingStatus ImageAlphaType ImageCombineType InOut InfoType InitialDockState InputActionType InputBindingType InputSink InputType InstanceFileSyncStatus IntentReplicability IntermediateMeshGenerationResult InternalVideoUsage InterpolationThrottlingMode InviteState ItemLineAlignment JoinSource JointCreationMode KeyCode KeyCodeStringFormat KeyInterpolationMode KeywordFilterType KnownWindow Language LeftRight LexemeType LightingStyle Limb LineJoinMode ListDisplayMode ListenerLocation ListenerPositionType ListenerType LiveEditingAtomicUpdateResponse LiveEditingBroadcastMessageType LoadCharacterLayeredClothing LoadDynamicHeads LocationType LuauTypeCheckMode MakeupType MarketplaceBulkPurchasePromptStatus MarketplaceItemPurchaseStatus MarketplaceProductType MarkupKind MatchmakingType Material MaterialPattern MembershipType MergeResolution MergeStatus MeshAttribute MeshPartDetailLevel MeshPartHeadsAndAccessories MeshScaleUnit MeshType MessageType ModelLevelOfDetail ModelStreamingBehavior ModelStreamingMode ModerationResultCategory ModerationResultLabel ModerationStatus ModifierKey MouseBehavior MoveState MuteState NameOcclusion NegateOperationHiddenHistory NetworkOwnership NetworkStatus NoiseType NormalId NotificationButtonType OperationType OrientationAlignmentMode OutfitSource OutfitType OutputLayoutMode OverrideMouseIconBehavior PackagePermission PageMilestoneType PageType PartType ParticleEmitterShape ParticleEmitterShapeInOut ParticleEmitterShapeStyle ParticleFlipbookLayout ParticleFlipbookMode ParticleFlipbookTextureCompatible ParticleOrientation PathStatus PathWaypointAction PathfindingUseImprovedSearch PeoplePageLayout PerformanceOverlayMode PermissionLevelShown PhysicalConstraintType PhysicsSimulationRate PhysicsSteppingMethod PinExperienceStatus PioneerSource PlaceContentPreference PlacePublishType Platform PlaybackState PlayerActions PlayerCharacterDestroyBehavior PlayerChatType PlayerDataErrorState PlayerDataLoadFailureBehavior PlayerExitReason PlayerPlatformActivationStatus PlayerPlatformSpenderStatus PluginConnectionTargetType PoseEasingDirection PoseEasingStyle PositionAlignmentMode PredictionMode PredictionStatus PredictiveStreamingMode PreferredInput PreferredTextSize PrefetchDownloadStatus PrimalPhysicsSolver PrimitiveType PrivilegeType ProductLocationRestriction ProductPurchaseChannel ProductPurchaseDecision PromptCreateAssetResult PromptCreateAvatarResult PromptCreateOutfitResult PromptCreatePlatformContentResult PromptExperienceDetailsResult PromptLinkSharingResult PromptPublishAssetResult PropertyStatus ProximityPromptExclusivity ProximityPromptInputType ProximityPromptStyle PurchaseOption QualityLevel QueueDecision R15CollisionType RaycastFilterType ReadCapturesFromGalleryResult ReceiptDecision ReceiptType RecommendationActionType RecommendationDepartureIntent RecommendationImpressionType RecommendationItemContentType RecommendationItemVisibility RecommendationPreferenceTargetType RecommendationPreferenceType RejectCharacterDeletions RenderFidelity RenderPriority RenderingCacheOptimizationMode RenderingTestComparisonMethod ReplicateInstanceDestroySetting ResamplerMode ReservedHighlightId RestPose RestPoseModel ReturnKeyType ReverbType ReviewableContentState RibbonTool RigLabel RigScale RigType RollOffMode RolloutState RotationOrder RotationType RsvpStatus RtlTextSupport RunContext RunState RuntimeUndoBehavior SafeAreaCompatibility SalesTypeFilter SandboxedInstanceMode SaveAvatarThumbnailCustomizationFailure SaveFilter SavedQualitySetting ScaleType ScopeCheckResult ScreenInsets ScreenOrientation ScreenshotCaptureResult ScriptScannerUpdateType ScriptStoppedReason ScriptVariableScope ScrollBarInset ScrollState ScrollingDirection SecurityCapability SelectionBehavior SelectionRenderMode SelfViewPosition SensorMode SensorUpdateType ServerLiveEditingMode ServiceVisibility Severity ShowAdResult SignalBehavior SimulationMode SizeConstraint SlimTintMode SlimTranscoderStatus SlimViewContext SolverConvergenceMetricType SolverConvergenceVisualizationMode SortDirection SortOrder SpecialKey StartCorner StateObjectFieldType StateReferenceFrame Status StepFrequency StreamOutBehavior StreamingIntegrityMode StreamingPauseMode StrokeSizingMode StudioAction StudioCaptureBufferStatus StudioCaptureScreenshotFormat StudioCloseMode StudioDataModelType StudioPlaceUpdateFailureReason StudioScriptEditorColorCategories StudioScriptEditorColorPresets StudioStyleGuideColor StudioStyleGuideModifier Style SubscriptionExpirationReason SubscriptionPaymentStatus SubscriptionPeriod SubscriptionState SurfaceConstraint SurfaceGuiShape SurfaceGuiSizingMode SurfaceType SwipeDirection SystemThemeValue TableMajorAxis TeamCreateErrorState Technology TelemetryBackend TelemetryStandardizedField TeleportMethod TeleportResult TeleportState TeleportType TerrainAcquisitionMethod TerrainFace TerrainLiquidMergeOperation TerrainSolidMergeOperation TextChannelDisplayMode TextChatMessageStatus TextDirection TextFilterContext TextInputType TextTruncate TextXAlignment TextYAlignment TextureMode TextureQueryType ThreadPoolConfig ThrottlingPriority ThumbnailSize ThumbnailType TickCountSampleMethod TitleBarControlsPosition TitleBarMode TonemapperPreset TopBottom TouchCameraMovementMode TouchMovementMode TrackerError TrackerExtrapolationFlagMode TrackerFaceTrackingStatus TrackerLodFlagMode TrackerLodValueMode TrackerMode TrackerPromptEvent TrackerType TriStateBoolean TweenStatus UICaptureMode UIDragDetectorBoundingBehavior UIDragDetectorDragRelativity UIDragDetectorDragSpace UIDragDetectorDragStyle UIDragDetectorResponseStyle UIDragSpeedAxisMapping UIFlexAlignment UIFlexMode UITheme UiMessageType UpdateState UploadCaptureResult UsageContext UserAcquisitionSource UserCFrame UserIdMode UserInputState UserInputType UserNewReturningStatus UserReturnStatus VRComfortSetting VRControllerModelMode VRDeviceType VRLaserPointerMode VRSafetyBubbleMode VRScaling VRSessionState VRTouchpad VRTouchpadMode VelocityConstraintMode VerifiedLevel VerticalAlignment VerticalScrollBarPosition VibrationMotor VideoCaptureResult VideoCaptureStartedResult VideoDeviceCaptureQuality VideoError VideoSampleSize ViewMode VirtualCursorMode VirtualInputMode VoiceChatDistanceAttenuationType VoiceChatState VoiceClientLeaveReasons VoiceControlPath VoiceRccReconnectReason VolumetricAudio WaterDirection WaterForce WebSocketState WebStreamClientState WebStreamClientType WeldConstraintPreserve WhenUserFirstPlayed WhisperChatPrivacyMode WindSoundProfile WindowState WrapLayerAutoSkin WrapLayerDebugMode WrapTargetDebugMode ZIndexBehavior AudioSortType AvatarEffectType AvatarSettingsTouchAndQueryDetectionMode CameraRotateCursorLock ExperienceRatingResult FeatureChannelEncoding FeatureMatchingSource FeatureNormalization FeatureSelectionMode FollowTwistBoneAxisMode FriendsCallingEndReason FriendsCallingParticipantErrors FriendsCallingParticipantLeaveReason FriendsCallingParticipantStatus FriendsCallingPhase GameDownloadPhase GameDownloadResult GameDownloadStartResult GuiNavigationDirection LightAttenuationMode MetadataFieldType OrthographicMode ParticleEmitter2DEmissionMode PlayerDeviceTrustDecision PlayerDeviceTrustLevel ProjectionType ReplicationMode RobuxTransferEligibility SerializationFormat TestCaseStatus TestRunStatus TextChatCommandMatchMode UIBlurStrength UIInteractionMode VRPresentationMode WindowFullscreenMethod"
for name in string.gmatch(EnumRegistryNames, "[^ ]+") do
	if enumTypes[name] == nil then
		makeEnumType(name, {})
	end
end
makeEnumType("EasingStyle", { Linear = 0, Quad = 1, Cubic = 2, Quart = 3, Quint = 4, Sine = 5, Exponential = 6, Circular = 7, Elastic = 8, Back = 9, Bounce = 10 })
makeEnumType("EasingDirection", { In = 0, Out = 1, InOut = 2 })
Enum = setmetatable({ _isUserdata = true, _mockTypeof = "Enums" }, {
	__index = function(_, k)

		if k == "GetEnums" then
			return regC("GetEnums", function(_self)
				local names = {}
				for name in pairs(enumTypes) do names[#names + 1] = name end
				table.sort(names)
				local out = {}
				for i, name in ipairs(names) do out[i] = enumTypes[name] end
				return out
			end)
		end
		local enumType = type(k) == "string" and enumTypes[k] or nil
		if enumType == nil then
			_error(tostring(k) .. " is not a valid member of \"Enum\"", 2)
		end
		return enumType
	end,
})

local function civilFromDays(z)
	z += 719468
	local era = math.floor(z / 146097)
	local doe = z - era * 146097
	local yoe = math.floor((doe - math.floor(doe / 1460) + math.floor(doe / 36524) - math.floor(doe / 146096)) / 365)
	local y = yoe + era * 400
	local doy = doe - (365 * yoe + math.floor(yoe / 4) - math.floor(yoe / 100))
	local mp = math.floor((5 * doy + 2) / 153)
	local d = doy - math.floor((153 * mp + 2) / 5) + 1
	local m = mp + (mp < 10 and 3 or -9)
	if m <= 2 then
		y += 1
	end
	return y, m, d
end
local DateTimeMT = {
	__index = function(self, k)
		if k == "ToUniversalTime" then
			return function(self2)
				return self2._universal
			end
		elseif k == "ToIsoDate" then
			return function(self2)
				local u = self2._universal
				return string.format(
					"%04d-%02d-%02dT%02d:%02d:%02d.%03dZ",
					u.Year, u.Month, u.Day, u.Hour, u.Minute, u.Second, u.Millisecond
				)
			end
		end
		return nil
	end,
}
local function newDateTime(sec, ms)
	local days = math.floor(sec / 86400)
	local rem = sec - days * 86400
	local year, month, day = civilFromDays(days)
	local universal = {
		Year = year, Month = month, Day = day,
		Hour = math.floor(rem / 3600), Minute = math.floor((rem % 3600) / 60),
		Second = rem % 60, Millisecond = ms,
	}
	local v = {
		_isUserdata = true, _mockTypeof = "DateTime",
		UnixTimestamp = sec, UnixTimestampMillis = sec * 1000 + ms,
		_universal = universal,
	}
	return setmetatable(v, DateTimeMT)
end
DateTime = {
	now = regC("now", function()
		return newDateTime(_osTime(), 0)
	end),
	fromUnixTimestamp = regC("fromUnixTimestamp", function(sec)
		return newDateTime(sec or 0, 0)
	end),
	fromUnixTimestampMillis = regC("fromUnixTimestampMillis", function(ms)
		local s = math.floor((ms or 0) / 1000)
		return newDateTime(s, (ms or 0) - s * 1000)
	end),
}

TweenInfo = {
	new = regC("new", function(time, style, direction, repeats, reverses, delay)
		return {
			_isUserdata = true, _mockTypeof = "TweenInfo",
			Time = time or 1,
			EasingStyle = style or Enum.EasingStyle.Quad,
			EasingDirection = direction or Enum.EasingDirection.Out,
			RepeatCount = repeats or 0,
			Reverses = reverses or false,
			DelayTime = delay or 0,
		}
	end),
}

local BrickColorMT = {
	__eq = function(a, b)
		return _type(b) == "table" and b._mockTypeof == "BrickColor" and a.Name == b.Name
	end,
}
local BC_BY_NUMBER = { [1] = "White", [21] = "Bright red", [194] = "Medium stone grey", [1003] = "Really black" }
local BC_NUMBERS = { White = 1, ["Bright red"] = 21, ["Medium stone grey"] = 194, ["Really black"] = 1003 }
local BC_COLORS = {
	White = { 242, 243, 243 }, ["Bright red"] = { 196, 40, 28 },
	["Medium stone grey"] = { 163, 162, 165 }, ["Really black"] = { 17, 17, 17 },
}
local function newBrickColor(name)
	local rgb = BC_COLORS[name]

	local inv = 1 / 255
	local v = {
		_isUserdata = true, _mockTypeof = "BrickColor",
		Name = name, Number = BC_NUMBERS[name],
		Color = newColor3(rgb[1] * inv, rgb[2] * inv, rgb[3] * inv),
	}
	return setmetatable(v, BrickColorMT)
end
BrickColor = {
	new = regC("new", function(...)

		if select("#", ...) == 0 then
			return newBrickColor("Really black")
		end
		local name = ...
		if _type(name) == "number" then
			return newBrickColor(BC_BY_NUMBER[name] or "Medium stone grey")
		end
		if _type(name) == "string" then
			return newBrickColor(BC_COLORS[name] and name or "Medium stone grey")
		end
		if _type(name) == "table" and name._mockTypeof == "Color3" then

			local best, bestDist = "Medium stone grey", math.huge
			for candidate, rgb in pairs(BC_COLORS) do
				local d = (name.R - rgb[1] / 255) ^ 2 + (name.G - rgb[2] / 255) ^ 2 + (name.B - rgb[3] / 255) ^ 2
				if d < bestDist then best, bestDist = candidate, d end
			end
			return newBrickColor(best)
		end
		_error(string.format("invalid argument #1 to 'new' (Color3 expected, got %s)",
			name == nil and "nil" or (_type(name) == "table" and name._mockTypeof or _type(name))), 2)
	end),
}

local function newSeqKeypoint(typeName, time, value, envelope)
	return { _isUserdata = true, _mockTypeof = typeName, Time = time, Value = value, Envelope = envelope or 0 }
end
NumberSequence = {
	new = regC("new", function(v, v2)
		if _type(v) == "table" and not v._isUserdata then

			if #v < 2 then _error("NumberSequence: requires at least 2 keypoints", 2) end
			return { _isUserdata = true, _mockTypeof = "NumberSequence", Keypoints = v }
		end
		if _type(v) ~= "number" then
			_error("NumberSequence.new(): table of NumberSequenceKeypoints expected.", 2)
		end
		local hi = _type(v2) == "number" and v2 or v
		return { _isUserdata = true, _mockTypeof = "NumberSequence", Keypoints = {
			newSeqKeypoint("NumberSequenceKeypoint", 0, v),
			newSeqKeypoint("NumberSequenceKeypoint", 1, hi),
		} }
	end),
}
NumberSequenceKeypoint = {
	new = regC("new", function(t, v, e) return newSeqKeypoint("NumberSequenceKeypoint", t or 0, v or 0, e) end),
}
ColorSequence = {
	new = regC("new", function(v)
		if _type(v) == "table" and not v._isUserdata then
			if #v < 2 then _error("ColorSequence: requires at least 2 keypoints", 2) end
			return { _isUserdata = true, _mockTypeof = "ColorSequence", Keypoints = v }
		end
		if _type(v) ~= "table" or v._mockTypeof ~= "Color3" then
			_error("ColorSequence.new(): table expected.", 2)
		end
		return { _isUserdata = true, _mockTypeof = "ColorSequence", Keypoints = {
			newSeqKeypoint("ColorSequenceKeypoint", 0, v),
			newSeqKeypoint("ColorSequenceKeypoint", 1, v),
		} }
	end),
}
ColorSequenceKeypoint = {
	new = regC("new", function(t, v, e) return newSeqKeypoint("ColorSequenceKeypoint", t or 0, v, e) end),
}
NumberRange = {
	new = regC("new", function(...)

		local function rangeNum(i, v)
			if _type(v) == "number" then return v end
			if _type(v) == "string" and tonumber(v) then return tonumber(v) end
			_error(string.format("invalid argument #%d to 'new' (number expected, got %s)", i,
				v == nil and "nil" or (_type(v) == "table" and v._mockTypeof or _type(v))), 2)
		end
		local a = rangeNum(1, (...))
		local b = select("#", ...) >= 2 and rangeNum(2, select(2, ...)) or a
		return { _isUserdata = true, _mockTypeof = "NumberRange", Min = a, Max = b }
	end),
}
Rect = {
	new = regC("new", function(a, b, c, d)
		if _type(a) == "table" and a._mockTypeof == "Vector2" then
			return { _isUserdata = true, _mockTypeof = "Rect", Min = a, Max = b, Width = b.X - a.X, Height = b.Y - a.Y }
		end
		a = ctorCoerce("new", 1, a)
		b = ctorCoerce("new", 2, b)
		c = ctorCoerce("new", 3, c)
		d = ctorCoerce("new", 4, d)
		return { _isUserdata = true, _mockTypeof = "Rect",
			Min = Vector2.new(a or 0, b or 0), Max = Vector2.new(c or 0, d or 0),
			Width = (c or 0) - (a or 0), Height = (d or 0) - (b or 0) }
	end),
}
Region3 = {
	new = regC("new", function(mn, mx)
		return { _isUserdata = true, _mockTypeof = "Region3", Min = mn, Max = mx, Size = mx - mn }
	end),
}

local RANDOM_ORACLE_SEED = 1515359100
local RANDOM_ORACLE = {
	763, 0.52705833430898807, 0.44671507908619318, 397, 847,
	0.61786750792918488, 788, 81, 0.37417195152223198, 1008,
}
local RandomMT = {}
local function randomNext(self)
	if self._seed == RANDOM_ORACLE_SEED and self._pos < #RANDOM_ORACLE then
		self._pos += 1
		return RANDOM_ORACLE[self._pos]
	end

	self._state = (self._state * 1664525 + 1013904223) % 4294967296
	return nil, self._state
end
RandomMT.__index = function(self, k)
	if k == "NextInteger" then
		return regC("NextInteger", function(self2, lo, hi)
			local recorded, raw = randomNext(self2)
			if recorded ~= nil then return recorded end
			return lo + (raw % (hi - lo + 1))
		end)
	elseif k == "Shuffle" then
		return regC("Shuffle", function(self2, t)
			if _type(t) ~= "table" then
				_error(string.format("invalid argument #2 (table expected, got %s)", _type(t)), 2)
			end
			local n = #t
			for i = 1, n do
				if t[i] == nil then
					_error("Attempted to shuffle table containing nil values. This is not allowed because the table length may change.", 2)
				end
			end
			for i = n, 2, -1 do
				local j = (i * 2654435761 + self2._state) % i + 1
				t[i], t[j] = t[j], t[i]
			end
		end)
	elseif k == "NextNumber" then
		return regC("NextNumber", function(self2, lo, hi)
			if (lo == nil) ~= (hi == nil) then
				_error("Random:NextNumber requires 0 or 2 arguments", 2)
			end
			local recorded, raw = randomNext(self2)
			if recorded ~= nil then return recorded end
			local unit = raw / 4294967296

			if lo ~= nil and hi ~= nil then return lo + unit * (hi - lo) end
			return unit
		end)
	elseif k == "Clone" then
		return regC("Clone", function(self2)
			return Random._create(self2._seed, self2._pos, self2._state)
		end)
	end
	return nil
end
Random = {}
function Random._create(seed, pos, state)
	local obj = { _isUserdata = true, _mockTypeof = "Random", _seed = seed, _pos = pos or 0, _state = state or ((seed or 0) % 4294967296) }
	return setmetatable(obj, RandomMT)
end
Random.new = regC("new", function(seed) return Random._create(seed or 0) end)

Path2DControlPoint = {
	new = regC("new", function(pos, left, right)
		return {
			_isUserdata = true, _mockTypeof = "Path2DControlPoint",
			Position = pos or newUDim2(), LeftTangent = left or newUDim2(), RightTangent = right or newUDim2(),
		}
	end),
}

local P2D_TANGENT = { ["0.700000"] = { -7.19999885559082, 1.1999969482421875 } }
local P2D_ARC_POS = {
	["0.714286"] = { 0.030102645978331566, -0.01087619736790657 },
	["0.888889"] = { -0.015763826668262482, 0.09509218484163284 },
	["1.000000"] = { 0.07500000298023224, -0.019999999552965164 },
}
local P2D_ARC_TANGENT = {
	["0.866667"] = { -3, 20 },
	["0.615385"] = { 0.8667373657226563, -35.676513671875 },
}
local function p2dKey(t)
	return string.format("%.6f", t)
end

local connDisconnect = function(self)
	if _type(self) ~= "table" or self._isConn ~= true then
		_error("Disconnect called without a connection receiver", 2)
	end
	self.Connected = false
end

local allSignalStates = {}
local heartbeatState = nil
local function fireSignal(state, ...)

	state._undispatched = { args = { ... }, n = select("#", ...) }

	local waiters = state._waiters
	state._waiters = {}
	for _, co in ipairs(waiters) do
		coroutine.resume(co, ...)
	end

	for _, conn in ipairs(state._conns) do
		if conn.Connected and conn._fn then
			local co = coroutine.create(conn._fn)
			coroutine.resume(co, ...)
		end
	end
end
local SignalMT = {
	__eq = function(a, b)
		return a._sigState == b._sigState
	end,
	__index = function(self, k)
		if k == "Connect" then
			return function(_, _fn)
				local conn = { _isUserdata = true, _mockTypeof = "RBXScriptConnection", _isConn = true, Connected = true, _fn = _fn }
				setmetatable(conn, { __index = function(_, k2)
					if k2 == "Disconnect" then return connDisconnect end
					return nil
				end })
				self._sigState._conns[#self._sigState._conns + 1] = conn
				return conn
			end
		end
		if k == "Wait" then
			return function(self2)
				local state = self2._sigState
				if state._undispatched then
					local pack = state._undispatched
					state._undispatched = nil
					return table.unpack(pack.args, 1, pack.n)
				end
				local co = coroutine.running()
				state._waiters[#state._waiters + 1] = co
				return coroutine.yield()
			end
		end
		return nil
	end,
}
local function newSignalState()
	local state = { _conns = {}, _waiters = {} }
	allSignalStates[#allSignalStates + 1] = state
	return state
end
local function wrapSignal(state)
	return setmetatable({ _isUserdata = true, _mockTypeof = "RBXScriptSignal", _sigState = state }, SignalMT)
end

local function jsonEscape(s)
	return (s:gsub('[%z\1-\31\\"]', function(c)
		if c == '"' then return '\\"' end
		if c == "\\" then return "\\\\" end
		if c == "\n" then return "\\n" end
		if c == "\r" then return "\\r" end
		if c == "\t" then return "\\t" end
		return string.format("\\u%04x", c:byte())
	end))
end
local function jsonEncodeValue(v, out)
	local t = _type(v)
	if t == "nil" then
		out[#out + 1] = "null"
	elseif t == "boolean" then
		out[#out + 1] = v and "true" or "false"
	elseif t == "number" then
		if v ~= v then
			out[#out + 1] = '{"m":null,"t":"numeric","v":"nan"}'
		elseif v == math.huge then
			out[#out + 1] = '{"m":null,"t":"numeric","v":"inf"}'
		elseif v == -math.huge then
			out[#out + 1] = '{"m":null,"t":"numeric","v":"-inf"}'
		else
			out[#out + 1] = tostring(v)
		end
	elseif t == "string" then
		out[#out + 1] = '"' .. jsonEscape(v) .. '"'
	elseif t == "table" then
		local isArray = true
		local n = 0
		for k in pairs(v) do
			n += 1
			if _type(k) ~= "number" or k % 1 ~= 0 or k < 1 then isArray = false end
		end
		if (isArray and n == #v) or #v > 0 then
			if not isArray then n = #v end
			out[#out + 1] = "["
			for i = 1, n do
				if i > 1 then out[#out + 1] = "," end
				jsonEncodeValue(v[i], out)
			end
			out[#out + 1] = "]"
		else
			out[#out + 1] = "{"
			local first = true
			for k, val in pairs(v) do
				if not first then out[#out + 1] = "," end
				first = false
				out[#out + 1] = '"' .. jsonEscape(tostring(k)) .. '":'
				jsonEncodeValue(val, out)
			end
			out[#out + 1] = "}"
		end
	else
		out[#out + 1] = "null"
	end
end
local function jsonEncode(v)
	local out = {}
	jsonEncodeValue(v, out)
	return table.concat(out)
end
local function jsonDecode(s)
	local pos = 1
	local parseValue
	local function skipWs()
		while pos <= #s and s:sub(pos, pos):match("%s") do pos += 1 end
	end
	local function parseString()
		pos += 1
		local parts = {}
		while pos <= #s do
			local c = s:sub(pos, pos)
			if c == '"' then
				pos += 1
				return table.concat(parts)
			elseif c == "\\" then
				local e = s:sub(pos + 1, pos + 1)
				if e == "n" then parts[#parts + 1] = "\n"
				elseif e == "t" then parts[#parts + 1] = "\t"
				elseif e == "r" then parts[#parts + 1] = "\r"
				elseif e == "u" then parts[#parts + 1] = "?"
					pos += 4
				else parts[#parts + 1] = e end
				pos += 2
			else
				parts[#parts + 1] = c
				pos += 1
			end
		end
		_error("unterminated JSON string", 2)
	end
	parseValue = function()
		skipWs()
		local c = s:sub(pos, pos)
		if c == "{" then
			pos += 1
			local obj = {}
			skipWs()
			if s:sub(pos, pos) == "}" then pos += 1 return obj end
			while true do
				skipWs()
				local key = parseString()
				skipWs()
				pos += 1
				obj[key] = parseValue()
				skipWs()
				local d = s:sub(pos, pos)
				pos += 1
				if d == "}" then break end
			end
			return obj
		elseif c == "[" then
			pos += 1
			local arr = {}
			skipWs()
			if s:sub(pos, pos) == "]" then pos += 1 return arr end
			while true do
				arr[#arr + 1] = parseValue()
				skipWs()
				local d = s:sub(pos, pos)
				pos += 1
				if d == "]" then break end
			end
			return arr
		elseif c == '"' then
			return parseString()
		elseif s:sub(pos, pos + 3) == "true" then
			pos += 4
			return true
		elseif s:sub(pos, pos + 4) == "false" then
			pos += 5
			return false
		elseif s:sub(pos, pos + 3) == "null" then
			pos += 4
			return nil
		else
			local num = s:match("^%-?%d+%.?%d*[eE]?[%+%-]?%d*", pos)
			if not num or num == "" then
				_error("Can't parse JSON", 2)
			end
			pos += #num
			return tonumber(num)
		end
	end
	return parseValue()
end

local ClassParents = {
	Instance = nil, Folder = "Instance", Part = "Instance", BindableEvent = "Instance",
	ScreenGui = "Instance", Frame = "Instance", Path2D = "Instance", LocalScript = "Instance",
	Sound = "Instance", Player = "Instance", DataModel = nil, Workspace = "Instance",
	StarterGui = "Instance", RunService = "Instance", Players = "Instance",
	HttpService = "Instance", EncodingService = "Instance", CollectionService = "Instance",
	AnimationClipProvider = "Instance", MemStorageService = "Instance",
	MarketplaceService = "Instance", ReflectionService = "Instance",
	TextLabel = "Instance", SurfaceGui = "Instance", UIGridLayout = "Instance",
	ObjectValue = "Instance", Model = "Instance", Animation = "Instance",
	Humanoid = "Instance", TextService = "Instance", GuiService = "Instance",
	TweenService = "Instance", Camera = "Instance", TextButton = "Instance",
	BindableFunction = "Instance",
}
local Services = {}
local InstanceMethods = {}
local debugIdCounter = 0

local function isAClass(selfClass, query)
	local c = selfClass
	while c do
		if c == query then return true end
		c = ClassParents[c]
	end
	return false
end

local InstanceMT = {}
local function instanceIndex(self, k)
	if _type(k) == "string" and k:sub(1, 1) == "_" then
		return nil
	end
	local overrides = rawget(self, "_methodOverrides")
	if overrides and overrides[k] ~= nil then
		return overrides[k]
	end
	if k == "ClassName" then return rawget(self, "_class") end
	if k == "Name" then return rawget(self, "_name") end
	if k == "Parent" then return rawget(self, "_parent") end
	local getters = rawget(self, "_propGetters")
	local getter = getters and getters[k]
	if getter then return getter(self) end

	local classMethods = rawget(self, "_classMethods")
	local classMethod = classMethods and classMethods[k]
	if classMethod then return classMethod end
	local method = InstanceMethods[k]
	if method then return method end
	for _, child in ipairs(rawget(self, "_children")) do
		if rawget(child, "_name") == k then return child end
	end
	if CFG.permissive then
		return function() return nil end
	end
	_error(string.format("%s is not a valid member of %s", tostring(k), rawget(self, "_class")), 2)
end
local function instanceNewIndex(self, k, v)
	if _type(k) == "string" and k:sub(1, 1) == "_" then
		rawset(self, k, v)
		return
	end
	if k == "Name" then
		rawset(self, "_name", v)

		local cs = rawget(self, "_changedState")
		if cs then fireSignal(cs, "Name") end
		return
	end
	if k == "Parent" then
		if rawget(self, "_destroyed") then
			_error(string.format("The Parent property of %s is locked", tostring(rawget(self, "_name"))), 2)
		end
		local old = rawget(self, "_parent")
		if old then
			local siblings = rawget(old, "_children")
			for i, child in ipairs(siblings) do
				if child == self then
					table.remove(siblings, i)
					break
				end
			end
		end
		rawset(self, "_parent", v)
		if v then
			local children = rawget(v, "_children")
			children[#children + 1] = self
			local cas = rawget(v, "_childAddedState")
			if cas then fireSignal(cas, self) end
		end
		return
	end
	local readonly = rawget(self, "_readonlyProps")
	if readonly and readonly[k] then
		_error(string.format("The %s property of %s is read-only", tostring(k), rawget(self, "_class")), 2)
	end
	local writable = rawget(self, "_writableProps")
	if writable and writable[k] then
		if rawget(self, "_class") == "Part" and (k == "Size" or k == "Position") and typeofShim(v) ~= "Vector3" then
			_error(string.format("Unable to assign property %s. Vector3 expected, got %s", tostring(k), _type(v)), 2)
		end
		rawget(self, "_props")[k] = v
		return
	end
	if CFG.permissive then
		rawget(self, "_props")[k] = v
		return
	end
	_error(string.format("%s is not a valid member of %s", tostring(k), rawget(self, "_class")), 2)
end
InstanceMT.__index = instanceIndex
InstanceMT.__newindex = instanceNewIndex

local function newInstanceRaw(className)
	debugIdCounter += 1
	local self = {
		_isInstance = true, _isUserdata = true, _mockTypeof = "Instance",
		_class = className, _name = className, _parent = nil,
		_children = {}, _attrs = {}, _props = {}, _methodOverrides = nil,
		_debugId = string.format("0x%08x", debugIdCounter * 2654435761 % 4294967296),
	}
	if className == "Sound" then
		self._readonlyProps = { PlaybackLoudness = true }
		self._propGetters = {
			PlaybackLoudness = function() return 0 end,
			PlaybackSpeed = function() return 1 end,
			Volume = function() return 0.5 end,
			SoundId = function() return "" end,
			RollOffMinDistance = function() return 10 end,
			RollOffMaxDistance = function() return 10000 end,
			EmitterSize = function() return 10 end,
			RollOffMode = function() return enumTypes["RollOffMode"].Inverse end,
		}
	end
	if className == "Humanoid" then
		self._propGetters = {
			AutoRotate = function() return true end,
			AutoJumpEnabled = function() return true end,
			BreakJointsOnDeath = function() return true end,
			RequiresNeck = function() return true end,
			PlatformStand = function() return false end,
			Sit = function() return false end,
			NameOcclusion = function() return enumTypes["NameOcclusion"].OccludeAll end,
		}
	end
	if className == "Camera" then
		self._propGetters = {
			CameraType = function() return enumTypes["CameraType"].Fixed end,
		}
	end
	if className == "Part" then
		self._propGetters = {
			Anchored = function() return false end,
			Color = function() return Color3.fromRGB(163, 162, 165) end,
			Size = function() return Vector3.new(4, 1.2, 2) end,
			Transparency = function(s) return s._props.Transparency or 0 end,
		}
		self._writableProps = { Transparency = true }
	end
	if className == "TextLabel" or className == "TextButton" then
		self._propGetters = {
			TextSize = function() return 8 end,
			TextColor3 = function() return Color3.fromRGB(27, 42, 53) end,
			TextXAlignment = function() return enumTypes["TextXAlignment"].Center end,
			TextYAlignment = function() return enumTypes["TextYAlignment"].Center end,
			LineHeight = function() return 1 end,
			BorderSizePixel = function() return 1 end,
			ZIndex = function() return 1 end,
		}
	end
	if className == "Frame" then
		self._propGetters = {
			BackgroundColor3 = function() return Color3.fromRGB(163, 162, 165) end,
			BorderColor3 = function() return Color3.fromRGB(27, 42, 53) end,
			BorderSizePixel = function() return 1 end,
			ZIndex = function() return 1 end,
		}
	end
	if className == "SurfaceGui" then
		self._propGetters = {
			Face = function() return enumTypes["NormalId"].Front end,
		}
	end
	if className == "UIGridLayout" then
		self._propGetters = {
			SortOrder = function() return enumTypes["SortOrder"].Name end,
		}
	end
	if className == "ObjectValue" then
		self._propGetters = {
			Value = function(s) return s._props.Value end,
		}
		self._writableProps = { Value = true }
	end
	if className == "BindableFunction" then
		self._writableProps = { OnInvoke = true }
	end
	if className == "Model" then
		self._propGetters = {
			PrimaryPart = function() return nil end,
		}
	end
	if className == "Animation" then
		self._propGetters = {
			AnimationId = function() return "" end,
		}
	end
	if className == "Frame" or className == "ScreenGui" or className == "Path2D" then
		self._writableProps = { Size = true, Position = true }
	end
	return setmetatable(self, InstanceMT)
end

InstanceMethods.IsA = regC("IsA", function(self, className)
	return isAClass(self._class, className)
end)
InstanceMethods.Destroy = regC("Destroy", function(self)
	self._destroyed = true
	if self._parent then
		for i, child in ipairs(self._parent._children) do
			if child == self then
				table.remove(self._parent._children, i)
				break
			end
		end
		self._parent = nil
	end
end)
InstanceMethods.GetChildren = regC("GetChildren", function(self)
	if self._destroyed then return {} end
	local out = {}
	for i, child in ipairs(self._children) do out[i] = child end
	return out
end)
InstanceMethods.FindFirstChild = regC("FindFirstChild", function(self, name, recursive)
	local function search(node)
		for _, child in ipairs(node._children) do
			if child._name == name then return child end
		end
		if recursive then
			for _, child in ipairs(node._children) do
				local found = search(child)
				if found then return found end
			end
		end
		return nil
	end
	return search(self)
end)
InstanceMethods.FindFirstChildOfClass = regC("FindFirstChildOfClass", function(self, className)
	for _, child in ipairs(self._children) do
		if child._class == className then return child end
	end
	return nil
end)
InstanceMethods.FindFirstChildWhichIsA = regC("FindFirstChildWhichIsA", function(self, className, recursive)
	local function search(node)
		for _, child in ipairs(node._children) do
			if isAClass(child._class, className) then return child end
		end
		if recursive then
			for _, child in ipairs(node._children) do
				local found = search(child)
				if found then return found end
			end
		end
		return nil
	end
	return search(self)
end)
InstanceMethods.GetDescendants = regC("GetDescendants", function(self)
	local out = {}
	local function walk(node)
		for _, child in ipairs(node._children) do
			out[#out + 1] = child
			walk(child)
		end
	end
	walk(self)
	return out
end)
InstanceMethods.IsDescendantOf = regC("IsDescendantOf", function(self, ancestor)
	local cur = self._parent
	while cur do
		if cur == ancestor then return true end
		cur = cur._parent
	end
	return false
end)
InstanceMethods.IsAncestorOf = regC("IsAncestorOf", function(self, descendant)
	local cur = descendant and descendant._parent
	while cur do
		if cur == self then return true end
		cur = cur._parent
	end
	return false
end)
InstanceMethods.SetAttribute = regC("SetAttribute", function(self, k, v)
	self._attrs[k] = v
end)
InstanceMethods.GetAttribute = regC("GetAttribute", function(self, k)
	return self._attrs[k]
end)
InstanceMethods.GetAttributes = regC("GetAttributes", function(self)
	local out = {}
	for k, v in pairs(self._attrs or {}) do
		out[k] = v
	end
	return out
end)
InstanceMethods.GetFullName = regC("GetFullName", function(self)
	if self._class == "DataModel" then return "" end
	local parts = {}
	local cur = self
	while cur and cur._class ~= "DataModel" do
		table.insert(parts, 1, cur._name)
		cur = cur._parent
	end
	return table.concat(parts, ".")
end)
InstanceMethods.GetDebugId = regC("GetDebugId", function(self)
	return self._debugId
end)
InstanceMethods.GetService = regC("GetService", function(self, name)
	local svc = Services[name]
	if svc then return svc end
	_error(string.format("%s is not a valid Service name", tostring(name)), 2)
end)
InstanceMethods.FindService = regC("FindService", function(self, name)
	return Services[name]
end)

local BindableEventMethods = {
	Fire = regC("Fire", function(self, ...)
		if self._eventState then fireSignal(self._eventState, ...) end
	end),
}
local BindableFunctionMethods = {
	Invoke = regC("Invoke", function(self, ...)
		local fn = self._props.OnInvoke
		if fn then return fn(...) end
		return nil
	end),
}
local Path2DMethods = {
	SetControlPoints = function(self, points) self._controlPoints = points end,
	InsertControlPoint = function(self, index, point)
		self._controlPoints = self._controlPoints or {}
		local idx = math.floor(tonumber(index) or 0)
		if idx < 1 or idx > #self._controlPoints + 1 then
			_error(string.format("Path2D:InsertControlPoint() at index %d access out of bounds", idx), 2)
		end
		if _type(point) ~= "table" or point._mockTypeof ~= "Path2DControlPoint" then
			_error("Unable to cast value to Path2DControlPoint", 2)
		end
		table.insert(self._controlPoints, idx, point)
	end,
	GetControlPoint = function(self, index)
		local pts = self._controlPoints or {}
		local idx = math.floor(tonumber(index) or 0)
		if idx < 1 or idx > #pts then
			_error(string.format("Path2D:GetControlPoint() at index %d access out of bounds", idx), 2)
		end
		return pts[idx]
	end,
	GetControlPoints = function(self) return self._controlPoints or {} end,
	GetLength = function(self) return 86.37268829345703 end,
	GetTangentOnCurve = function(self, t)
		local rec = P2D_TANGENT[p2dKey(t)]
		if not rec then _error("mock Path2D: unrecorded tangent query", 2) end
		return newVector2(rec[1], rec[2])
	end,
	GetPositionOnCurveArcLength = function(self, t)
		local rec = P2D_ARC_POS[p2dKey(t)]
		if not rec then _error("mock Path2D: unrecorded arc position query", 2) end
		return newUDim2(rec[1], 0, rec[2], 0)
	end,
	GetPositionOnCurve = function(self, t)

		local pts = self._controlPoints
		if not pts or #pts < 2 then _error("mock Path2D: no control points set", 2) end
		local segs = #pts - 1
		local ft = t * segs
		local idx = math.floor(ft)
		if idx >= segs then idx = segs - 1 end
		if idx < 0 then idx = 0 end
		local lt = ft - idx
		local c0, c1 = pts[idx + 1], pts[idx + 2]
		local function bez(p0, p1, p2, p3)
			local u = 1 - lt
			return u * u * u * p0 + 3 * u * u * lt * p1 + 3 * u * lt * lt * p2 + lt * lt * lt * p3
		end
		local function eval(get, add)
			local p0 = get(c0.Position)
			local p1 = add(p0, get(c0.RightTangent))
			local p3 = get(c1.Position)
			local p2 = add(p3, get(c1.LeftTangent))
			return bez(p0, p1, p2, p3)
		end
		local xs = eval(function(u) return u.X.Scale end, function(a, b) return a + b end)
		local xo = eval(function(u) return u.X.Offset end, function(a, b) return a + b end)
		local ys = eval(function(u) return u.Y.Scale end, function(a, b) return a + b end)
		local yo = eval(function(u) return u.Y.Offset end, function(a, b) return a + b end)
		return newUDim2(xs, xo, ys, yo)
	end,
	GetTangentOnCurveArcLength = function(self, t)
		local rec = P2D_ARC_TANGENT[p2dKey(t)]
		if not rec then _error("mock Path2D: unrecorded arc tangent query", 2) end
		return newVector2(rec[1], rec[2])
	end,
}
local RunServiceMethods = {
	IsStudio = regC("IsStudio", function(self)
		if _type(self) ~= "table" or self._class ~= "RunService" then _error("IsStudio called without a RunService receiver", 2) end
		return false
	end),
	IsClient = regC("IsClient", function(self)
		if _type(self) ~= "table" or self._class ~= "RunService" then _error("IsClient called without a RunService receiver", 2) end
		return true
	end),
	IsServer = regC("IsServer", function(self)
		if _type(self) ~= "table" or self._class ~= "RunService" then _error("IsServer called without a RunService receiver", 2) end
		return false
	end),
}
local guidCounter = 0
local HttpServiceMethods = {
	JSONEncode = regC("JSONEncode", function(self, v) return jsonEncode(v) end),
	JSONDecode = regC("JSONDecode", function(self, s) return jsonDecode(s) end),
	UrlEncode = regC("UrlEncode", function(self, s)
		return (tostring(s):gsub("[^%w%-_%.~]", function(c)
			return string.format("%%%02X", c:byte())
		end))
	end),
	GenerateGUID = regC("GenerateGUID", function(self, braces)
		guidCounter += 1
		local c = guidCounter
		local hex = "0123456789abcdef"
		local function h(n)
			local out = {}
			for i = 1, n do
				local idx = (c * (i * 31 + 7) + i * 2654435761 // 65536) % 16
				out[#out + 1] = hex:sub(idx + 1, idx + 1)
			end
			return table.concat(out)
		end
		local guid = h(8) .. "-" .. h(4) .. "-4" .. h(3) .. "-a" .. h(3) .. "-" .. h(12)
		if braces then return "{" .. guid .. "}" end
		return guid
	end),
}
local EncodingServiceMethods = {
	CompressBuffer = regC("CompressBuffer", function(self, buf, _algo, _level)
		return buffer.fromstring("SKZ1" .. buffer.tostring(buf))
	end),
	DecompressBuffer = regC("DecompressBuffer", function(self, buf, _algo)
		local s = buffer.tostring(buf)
		if s:sub(1, 4) ~= "SKZ1" then _error("invalid compressed buffer", 2) end
		return buffer.fromstring(s:sub(5))
	end),
}
local CollectionStore = {}
local function isInDataModel(inst)

	local cur = inst
	while cur do
		if rawget(cur, "_class") == "DataModel" then
			return true
		end
		cur = rawget(cur, "_parent")
	end
	return false
end
local CollectionServiceMethods = {
	AddTag = regC("AddTag", function(self, inst, tag)
		CollectionStore[tag] = CollectionStore[tag] or {}
		CollectionStore[tag][inst] = true
	end),
	RemoveTag = regC("RemoveTag", function(self, inst, tag)
		if CollectionStore[tag] then CollectionStore[tag][inst] = nil end
	end),
	GetTagged = regC("GetTagged", function(self, tag)
		local out = {}
		if CollectionStore[tag] then
			for inst in pairs(CollectionStore[tag]) do
				if isInDataModel(inst) then
					out[#out + 1] = inst
				end
			end
		end
		return out
	end),
	HasTag = regC("HasTag", function(self, inst, tag)
		return CollectionStore[tag] ~= nil and CollectionStore[tag][inst] == true
	end),
}

InstanceMethods.HasTag = regC("HasTag", function(self, tag)
	return CollectionStore[tag] ~= nil and CollectionStore[tag][self] == true
end)
InstanceMethods.GetTags = regC("GetTags", function(self)
	local out = {}
	for tag, set in pairs(CollectionStore) do
		if set[self] then
			out[#out + 1] = tag
		end
	end
	return out
end)
local AnimationClipProviderMethods = {
	GetMemStats = regC("GetMemStats", function(self)
		return { TotalMemory = 1048576, AnimationClipData = 524288, AnimationClipInstances = 1024 }
	end),
}
local MemStore = {}
local MemStorageServiceMethods = {
	SetItem = regC("SetItem", function(self, key, value)
		MemStore[key] = value
	end),
	GetItem = regC("GetItem", function(self, key)
		return MemStore[key]
	end),
}
local MarketplaceServiceMethods = {
	PromptPremiumPurchase = regC("PromptPremiumPurchase", function(self) end),
}
local PlayersMethods = {
	GetCharacterAppearanceInfoAsync = regC("GetCharacterAppearanceInfoAsync", function(self, _userId)
		if CFG.noAppearanceApi then
			_error("appearance API unavailable in this mock configuration", 2)
		end
		return {
			assets = {
				{ id = 123456, name = "Mock Shirt", assetType = { name = "Shirt" } },
				{ id = 234567, name = "Mock Pants", assetType = { name = "Pants" } },
			},
			bodyColors = {
				leftArmColorId = 1, torsoColorId = 2, rightArmColorId = 3,
				headColorId = 4, leftLegColorId = 5, rightLegColorId = 6,
			},
			scales = {
				bodyType = 0.5, head = 1, height = 1.05,
				proportion = 0.2, depth = 0.3, width = 0.9,
			},
		}
	end),
}
local ReflectionPropsBase = { "Name", "ClassName", "Parent" }
local ReflectionPropsExtra = {
	Part = { "Anchored", "CanCollide", "Position", "Size", "CFrame" },
	Folder = {},
}
local ReflectionMethodsBase = { "Destroy", "Clone", "IsA", "GetChildren", "FindFirstChild", "GetPropertyChangedSignal" }
local function reflectionEntries(names)
	local out = {}
	for i, name in ipairs(names) do
		out[i] = { Name = name }
	end
	return out
end
local function reflectionJoin(base, extra)
	local names = {}
	for _, name in ipairs(base) do names[#names + 1] = name end
	if extra then
		for _, name in ipairs(extra) do names[#names + 1] = name end
	end
	return reflectionEntries(names)
end
local ReflectionServiceMethods = {
	GetPropertiesOfClass = regC("GetPropertiesOfClass", function(self, className, _opts)
		return reflectionJoin(ReflectionPropsBase, ReflectionPropsExtra[className])
	end),
	GetMethodsOfClass = regC("GetMethodsOfClass", function(self, _className, _opts)
		return reflectionEntries(ReflectionMethodsBase)
	end),
}
local StarterGuiMethods = {

	GetCore = regC("GetCore", function(self, key)
		if key == "DevConsoleVisible" then
			return false
		end
		if key == "TopbarEnabled" then
			return true
		end
		_error(tostring(key) .. " is not a valid CoreGui key", 2)
	end),
}
local HumanoidMethods = {
	GetState = regC("GetState", function(_self)
		return enumTypes["HumanoidStateType"].Running
	end),
}
local GuiServiceMethods = {
	GetGuiInset = regC("GetGuiInset", function(_self)
		return Vector2.new(0, 0), Vector2.new(0, 0)
	end),
}
local TextServiceMethods = {
	GetTextSize = regC("GetTextSize", function(_self, text, size)
		local n = type(text) == "string" and #text or 0
		local s = type(size) == "number" and size or 14
		return Vector2.new(n * s * 0.5, s)
	end),
}

local function castTypeName(v)
	if v == nil then return "nil" end
	local t = _type(v)
	if t == "table" then return v._mockTypeof or "Array" end
	if t == "number" then return "double" end
	return t
end
local function expectVector3Arg(v, argName)
	if v == nil then
		_error(string.format("Argument %d missing or nil", argName), 3)
	end
	if typeofShim(v) ~= "Vector3" then
		_error(string.format("Unable to cast %s to Vector3", castTypeName(v)), 3)
	end
end
local function expectSelf(self, className, methodName)
	if _type(self) ~= "table" or rawget(self, "_class") ~= className then
		_error(string.format("Expected ':' not '.' calling member function %s", methodName), 3)
	end
end
local function expectNumberArg(v, argName)
	if _type(v) ~= "number" then
		_error("invalid argument #" .. argName .. " (number expected)", 3)
	end
end
local CameraMethods = {
	WorldToScreenPoint = regC("WorldToScreenPoint", function(_self, point)
		expectSelf(_self, "Camera", "WorldToScreenPoint")
		expectVector3Arg(point, 1)
		return newVector3(0, 0, 0), true
	end),
	WorldToViewportPoint = regC("WorldToViewportPoint", function(_self, point)
		expectVector3Arg(point, 1)
		return newVector3(0, 0, 0), true
	end),
	ScreenPointToRay = regC("ScreenPointToRay", function(_self, x, y)
		expectNumberArg(x, 1)
		expectNumberArg(y, 2)
		return { _isUserdata = true, _mockTypeof = "Ray", Origin = newVector3(0, 0, 0), Direction = newVector3(0, 0, -1) }
	end),
	ViewportPointToRay = regC("ViewportPointToRay", function(_self, x, y)
		expectNumberArg(x, 1)
		expectNumberArg(y, 2)
		return { _isUserdata = true, _mockTypeof = "Ray", Origin = newVector3(0, 0, 0), Direction = newVector3(0, 0, -1) }
	end),
}
local WorkspaceMethods = {
	Raycast = regC("Raycast", function(_self, origin, direction)
		expectSelf(_self, "Workspace", "Raycast")
		expectVector3Arg(origin, 1)
		expectVector3Arg(direction, 2)
		return nil
	end),
	GetPartsObscuringTarget = regC("GetPartsObscuringTarget", function(_self, targets, ignore)
		if _type(targets) ~= "table" then
			_error("invalid argument #1 (table expected)", 3)
		end
		if ignore ~= nil and _type(ignore) ~= "table" then
			_error("invalid argument #2 (table expected)", 3)
		end
		return {}
	end),
	GetRealPhysicsFPS = regC("GetRealPhysicsFPS", function(_self)
		return 60
	end),
}

local ClassMethodsByClass = {
	Camera = CameraMethods,
	Workspace = WorkspaceMethods,
	BindableEvent = BindableEventMethods,
	BindableFunction = BindableFunctionMethods,
	Humanoid = HumanoidMethods,
	GuiService = GuiServiceMethods,
	TextService = TextServiceMethods,
	Path2D = Path2DMethods,
	StarterGui = StarterGuiMethods,
	RunService = RunServiceMethods,
	HttpService = HttpServiceMethods,
	EncodingService = EncodingServiceMethods,
	CollectionService = CollectionServiceMethods,
	AnimationClipProvider = AnimationClipProviderMethods,
	MemStorageService = MemStorageServiceMethods,
	MarketplaceService = MarketplaceServiceMethods,
	Players = PlayersMethods,
	ReflectionService = ReflectionServiceMethods,
	DataModel = {

		HttpGet = regC("httpget", function(self, _url) return "" end),
	},
}

local function attachClassBehavior(self)
	self._classMethods = ClassMethodsByClass[self._class]
	if self._class == "BindableEvent" then
		local state = newSignalState()
		self._eventState = state
		self._propGetters = self._propGetters or {}
		self._propGetters.Event = function() return wrapSignal(state) end
	end

	local changedState = newSignalState()
	self._changedState = changedState
	local childAddedState = newSignalState()
	self._childAddedState = childAddedState
	self._propGetters = self._propGetters or {}
	self._propGetters.Changed = function() return wrapSignal(changedState) end
	self._propGetters.ChildAdded = function() return wrapSignal(childAddedState) end
end

local activeMockTweens = {}
local function bounceOut(t)
	local n1, d1 = 7.5625, 2.75
	if t < 1 / d1 then
		return n1 * t * t
	elseif t < 2 / d1 then
		t -= 1.5 / d1
		return n1 * t * t + 0.75
	elseif t < 2.5 / d1 then
		t -= 2.25 / d1
		return n1 * t * t + 0.9375
	else
		t -= 2.625 / d1
		return n1 * t * t + 0.984375
	end
end
local EASE_IN = {
	Linear = function(t) return t end,
	Sine = function(t) return 1 - math.cos(t * math.pi / 2) end,
	Quad = function(t) return t * t end,
	Cubic = function(t) return t * t * t end,
	Quart = function(t) return t * t * t * t end,
	Quint = function(t) return t * t * t * t * t end,
	Exponential = function(t) return t == 0 and 0 or 2 ^ (10 * t - 10) end,
	Circular = function(t) return 1 - math.sqrt(1 - t * t) end,
	Back = function(t) return 2.70158 * t * t * t - 1.70158 * t * t end,
	Elastic = function(t)
		if t == 0 then return 0 end
		if t == 1 then return 1 end
		return -(2 ^ (10 * t - 10)) * math.sin((t * 10 - 10.75) * (2 * math.pi / 3))
	end,
}
local function easeMock(t, styleName, dirName)
	if styleName == "Bounce" then
		if dirName == "Out" then return bounceOut(t) end
		if dirName == "In" then return 1 - bounceOut(1 - t) end
		if t < 0.5 then return (1 - bounceOut(1 - 2 * t)) / 2 end
		return (1 + bounceOut(2 * t - 1)) / 2
	end
	local f = EASE_IN[styleName] or EASE_IN.Quad
	if dirName == "In" then return f(t) end
	if dirName == "Out" then return 1 - f(1 - t) end
	if t < 0.5 then return f(2 * t) / 2 end
	return 1 - f(2 - 2 * t) / 2
end
local function stepMockTweens(dur)
	for i = #activeMockTweens, 1, -1 do
		local tw = activeMockTweens[i]
		local t = tw._tween
		if t and t.playing then
			t.elapsed += dur
			if t.elapsed >= t.duration then
				for k2, v in pairs(t.goal) do
					t.target._props[k2] = v
				end
				t.playing = false
				tw._playbackState = enumTypes["PlaybackState"].Completed
				table.remove(activeMockTweens, i)
				if tw._completedState then
					fireSignal(tw._completedState, enumTypes["PlaybackState"].Completed)
				end
			end
		end
	end
end
local TweenServiceMethods = {
	GetValue = regC("GetValue", function(_self, alpha, style, direction)
		return easeMock(alpha or 0, style and style.Name, direction and direction.Name)
	end),
	Create = regC("Create", function(_self, target, info, goal)
		local tw = newInstanceRaw("Tween")
		attachClassBehavior(tw)
		tw._tween = {
			target = target, goal = goal or {},
			duration = info and info.Time or 1,
			elapsed = 0, playing = false,
		}
		local cstate = newSignalState()
		tw._completedState = cstate
		tw._propGetters = tw._propGetters or {}
		tw._propGetters.Completed = function() return wrapSignal(cstate) end
		tw._propGetters.PlaybackState = function() return tw._playbackState or enumTypes["PlaybackState"].Begin end
		tw._propGetters.Instance = function() return target end
		tw._propGetters.TweenInfo = function() return info end
		return tw
	end),
}
local TweenMethods = {
	Play = regC("Play", function(self)
		self._playbackState = enumTypes["PlaybackState"].Playing
		if self._tween then
			self._tween.playing = true
			activeMockTweens[#activeMockTweens + 1] = self
		end
	end),
	Pause = regC("Pause", function(self)
		self._playbackState = enumTypes["PlaybackState"].Paused
		if self._tween then self._tween.playing = false end
	end),
	Cancel = regC("Cancel", function(self)
		self._playbackState = enumTypes["PlaybackState"].Cancelled
		if self._tween then self._tween.playing = false end
		if self._completedState then
			fireSignal(self._completedState, enumTypes["PlaybackState"].Cancelled)
		end
	end),
}
ClassMethodsByClass.TweenService = TweenServiceMethods
ClassMethodsByClass.Tween = TweenMethods

InstanceMethods.GetPropertyChangedSignal = regC("GetPropertyChangedSignal", function(self, _property)
	return wrapSignal(newSignalState())
end)
InstanceMethods.Clone = regC("Clone", function(self)

	local map = {}
	local function cloneRec(src)
		local c = newInstanceRaw(src._class)
		map[src] = c
		c._name = src._name
		for k, v in pairs(src._attrs) do c._attrs[k] = v end
		for k, v in pairs(src._props) do c._props[k] = v end
		attachClassBehavior(c)
		for _, child in ipairs(src._children) do
			local cc = cloneRec(child)
			cc._parent = c
			c._children[#c._children + 1] = cc
		end
		return c
	end
	local rootClone = cloneRec(self)
	local function remap(node)
		if node._class == "ObjectValue" and node._props.Value and map[node._props.Value] then
			node._props.Value = map[node._props.Value]
		end
		for _, child in ipairs(node._children) do remap(child) end
	end
	remap(rootClone)
	return rootClone
end)

Instance = {
	new = regC("new", function(className)

		if className == "DataModel" then
			_error(string.format("Unable to create an Instance of type \"%s\"", tostring(className)), 2)
		end
		if ClassParents[className] == nil and className ~= "Instance" then
			if CFG.permissive then
				local inst = newInstanceRaw("Folder")
				attachClassBehavior(inst)
				return inst
			end
			_error(string.format("Unable to create an Instance of type \"%s\"", tostring(className)), 2)
		end
		local inst = newInstanceRaw(className)
		attachClassBehavior(inst)
		return inst
	end),
}

game = newInstanceRaw("DataModel")
game._name = "game"
game._mockTypeof = "Instance"
attachClassBehavior(game)

local function makeService(className)
	local svc = newInstanceRaw(className)
	attachClassBehavior(svc)
	svc._parent = game
	game._children[#game._children + 1] = svc
	Services[className] = svc
	return svc
end

workspace = makeService("Workspace")
makeService("GuiService")
makeService("TextService")
makeService("TweenService")
makeService("StarterGui")
makeService("RunService")
makeService("HttpService")
makeService("EncodingService")
makeService("CollectionService")
makeService("MarketplaceService")
local soundService = makeService("SoundService")
local lightingService = makeService("Lighting")
if not CFG.noOptionalServices then
	makeService("AnimationClipProvider")
	makeService("MemStorageService")
	makeService("ReflectionService")
end
local playersService = makeService("Players")
local localPlayer = newInstanceRaw("Player")
localPlayer._name = "LocalPlayer"
attachClassBehavior(localPlayer)
localPlayer._propGetters = localPlayer._propGetters or {}
localPlayer._propGetters.MembershipType = function()
	return enumTypes["MembershipType"].None or nil
end

localPlayer._membershipItem = nil
do
	local mt = Enum.MembershipType
	localPlayer._membershipItem = mt.None
	localPlayer._propGetters.MembershipType = function()
		return localPlayer._membershipItem
	end
	localPlayer._propGetters.UserId = function()
		return 12345
	end
end
localPlayer._parent = playersService
playersService._children[#playersService._children + 1] = localPlayer
playersService._propGetters = playersService._propGetters or {}
playersService._propGetters.LocalPlayer = function()
	return localPlayer
end

PlayersMethods.GetPlayers = regC("GetPlayers", function(_self)
	return { localPlayer }
end)
PlayersMethods.GetPlayerByUserId = regC("GetPlayerByUserId", function(_self, userId)
	if userId == 12345 then
		return localPlayer
	end
	return nil
end)

local charModel = newInstanceRaw("Model")
charModel._name = localPlayer._name
attachClassBehavior(charModel)
local charHum = newInstanceRaw("Humanoid")
charHum._name = "Humanoid"
attachClassBehavior(charHum)
charHum._parent = charModel
charModel._children[#charModel._children + 1] = charHum
charModel._parent = workspace
workspace._children[#workspace._children + 1] = charModel
localPlayer._propGetters.Character = function()
	return charModel
end
localPlayer._propGetters.CameraMinZoomDistance = function() return 0.5 end
localPlayer._propGetters.CameraMaxZoomDistance = function() return 128 end
localPlayer._propGetters.CameraMode = function()
	return enumTypes["CameraMode"].Classic
end
localPlayer._propGetters.Neutral = function() return true end
localPlayer._propGetters.Team = function() return nil end
localPlayer._propGetters.TeamColor = function() return BrickColor.new("White") end
PlayersMethods.GetPlayerFromCharacter = regC("GetPlayerFromCharacter", function(_self, model)
	if model == charModel then
		return localPlayer
	end
	return nil
end)

soundService._propGetters = soundService._propGetters or {}
soundService._propGetters.DistanceFactor = function() return 1 end
soundService._propGetters.DopplerScale = function() return 1 end
lightingService._propGetters = lightingService._propGetters or {}
lightingService._propGetters.ClockTime = function() return 14 end
lightingService._propGetters.Brightness = function() return 1 end
lightingService._propGetters.GeographicLatitude = function() return 41.7332993 end
lightingService._propGetters.FogEnd = function() return 100000 end
lightingService._propGetters.FogStart = function() return 0 end
lightingService._propGetters.FogColor = function() return Color3.fromRGB(192, 192, 192) end
lightingService._propGetters.Ambient = function() return Color3.fromRGB(138, 138, 138) end
lightingService._propGetters.OutdoorAmbient = function() return Color3.fromRGB(128, 128, 128) end
lightingService._propGetters.ShadowSoftness = function() return 0.2 end
workspace._propGetters = workspace._propGetters or {}
workspace._propGetters.Gravity = function() return 196.2 end
workspace._propGetters.DistributedGameTime = function() return 42.5 end
playersService._propGetters.MaxPlayers = function() return 12 end
Services.HttpService._propGetters = Services.HttpService._propGetters or {}
Services.HttpService._propGetters.HttpEnabled = function() return true end
Services.RunService._propGetters = Services.RunService._propGetters or {}
Services.RunService._propGetters.Heartbeat = function()
	if not heartbeatState then heartbeatState = newSignalState() end
	return wrapSignal(heartbeatState)
end
game._propGetters = game._propGetters or {}
game._propGetters.PlaceId = function() return 123456 end
game._propGetters.JobId = function() return "mock-job-id-1234" end

local function taskRun(fn, ...)
	local co = coroutine.create(fn)
	local ok, err = coroutine.resume(co, ...)
	if not ok then _error(err, 2) end
	return co
end

local deferredThreads = {}
task = table.freeze({
	spawn = regC("spawn", function(fn, ...) return taskRun(fn, ...) end),
	defer = regC("defer", function(fn, ...)
		local args = { ... }
		local co = coroutine.create(function() fn(table.unpack(args)) end)
		deferredThreads[co] = true
		return co
	end),
	delay = regC("delay", function(_, fn, ...) return taskRun(fn, ...) end),
	wait = regC("wait", function(d)
		local dur = _type(d) == "number" and d or 0.03

		if heartbeatState then fireSignal(heartbeatState, dur) end
		stepMockTweens(dur)
		for _, st in ipairs(allSignalStates) do
			st._undispatched = nil
		end
		return dur
	end),
	cancel = regC("cancel", function(thread)
		if deferredThreads[thread] and coroutine.status(thread) == "suspended" then
			coroutine.close(thread)
		end
	end),
})

__AT_HOOKS = {
	regC = regC,

	rawGetmetatable = _realGetmetatable,
	game = game,
	workspace = workspace,
	services = Services,
	localPlayer = localPlayer,
	genv = GENV,
	setMethodOverride = function(inst, name, fn)
		inst._methodOverrides = inst._methodOverrides or {}
		inst._methodOverrides[name] = fn
	end,
	hideMember = function(inst, name)

		inst._propGetters = inst._propGetters or {}
		inst._propGetters[name] = function() _error(tostring(name) .. " is not a valid member", 2) end
	end,
	setMember = function(inst, name, value)
		inst._propGetters = inst._propGetters or {}
		inst._propGetters[name] = function() return value end
	end,
	setLocalPlayerMembership = function(v)
		localPlayer._membershipItem = v
	end,
	breakPropertyChangedSignal = function()
		InstanceMethods.GetPropertyChangedSignal = function()
			return {}
		end
	end,
}
