import { validate } from "../../dist/compiler/LuauCompiler.js";

const cases = [
  "a:b()", "a.b()", "a()", "(a)()", "a.b:c()", "a[1]()", "a()()",
  "local x = (", "local x = (1", "type T =", "local x: = 1", "local x: number",
  "function f(", "function f()", "if a then", "do", "while a do", "for i=1,2 do",
  "repeat", "local", "local x", "return", "break", "continue",
  "print(`x`)", "print(`x{y}`)", "print(`{y}`)", "local x: number = 1",
  "type T = number", "local function f(x: number): string return '' end",
  "local x = a :: number", "local x = a :: any",
  "x = 1", "x.y = 1", "x[1] = 1", "local x = ...", "function f(...) return ... end",
  "local t = {}", "local t = {1,2}", "print(1+2)", "print(a and b)", "print(not a)",
  "print(#t)", "print(a..b)", "print(a==b)", "if a then end", "do end",
  "local function f() end", "function f() end", "local f = function() end",
  "export type T = number", "type function F() return nil end",
  "@native function f() end", "local x <const> = 1",
  "for i=1,2 do continue end", "while true do break end",
  "local x = if a then 1 else 2", "x += 1", "x ..= 'a'",
  "game:GetService('Players')", "print(game.Players)",
  "local a = 1\nlocal b = a\nprint(b, c)",
  "function a.b:c() return self end",
  "local t = {m = function(self) return self end}",
  "repeat local q = 1 until q",
  "do local q = 1 end print(q)",
  "for i=1,2 do print(i) end print(i)",
  "local function f(x) return x + y end",
];
for (const src of cases) {
  const r = validate(src);
  console.log(JSON.stringify(src), "valid", r.valid, "feat", JSON.stringify(r.stats.features),
    "stmt", r.stats.statements, "fn", r.stats.functions, "locals", r.stats.locals,
    "globals", JSON.stringify(r.stats.globals), "err", JSON.stringify(r.errors.map(e => e.severity + ":" + e.message)));
}

const candidates = ("print warn error assert pcall xpcall tostring tonumber type typeof select next pairs ipairs " +
  "rawget rawset rawequal rawlen getmetatable setmetatable getfenv setfenv loadstring " +
  "math string table bit32 buffer coroutine task debug os utf8 vector " +
  "game workspace script plugin shared _G _VERSION gcinfo collectgarbage newproxy " +
  "tick time wait spawn delay defer elapsedTime settings UserSettings " +
  "Instance Vector3 Vector2 CFrame Color3 BrickColor UDim UDim2 Rect Region3 Enum " +
  "Random DateTime TweenInfo NumberRange NumberSequence ColorSequence PhysicalProperties " +
  "Axes Faces CatalogSearchParams RaycastParams OverlapParams Path2DControlPoint " +
  "getgenv getrenv gethui identifyexecutor checkcaller iscclosure clonefunction " +
  "require module exports typeof2 bit32x").split(" ");
const known = [], unknown = [];
for (const name of candidates) {
  const r = validate(`print(${name})`);
  const warned = r.errors.some(e => e.message.includes("'" + name + "'"));
  (warned ? unknown : known).push(name);
}
console.log("KNOWN", known.join(" "));
console.log("UNKNOWN", unknown.join(" "));
