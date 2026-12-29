local failures = {}
local passed = 0
local checkResults = {}
local function fail(message)
	error(tostring(message), 0)
end
local function expect(condition, message)
	if not condition then
		fail(message)
	end
end
local function check(name, callback)
	local ok, result = xpcall(callback, function(message)
		return tostring(message)
	end)
	if ok then
		print("GAPCHECK_PASS: " .. name)
	else
		print("GAPCHECK_FAIL: " .. name .. " -> " .. tostring(result))
	end
end
