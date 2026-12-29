export const SAMPLE_CODE = `local function greet(name)
    local message = "Hello, " .. name .. "!"
    print(message)
    return message
end

local total = 0
for i = 1, 5 do
    total = total + i
end

greet("SK")
print("total =", total)
`;
