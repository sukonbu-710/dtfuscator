import { writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
const here = dirname(fileURLToPath(import.meta.url));
const S = (name, body) => writeFileSync(join(here, "samples", name), body);

{
  const lines = [];
  lines.push('local parts = {}');
  lines.push('local long = string.rep("abcdefghij", 40)');
  lines.push('parts[#parts+1] = #long');
  lines.push('parts[#parts+1] = string.sub(long, 1, 5) .. string.sub(long, -5)');
  lines.push('local esc = "a\\nb\\tc\\0d" .. string.char(255) .. "e\\\\f\\"g"');
  lines.push('parts[#parts+1] = #esc');
  lines.push('parts[#parts+1] = string.byte(esc, 4)');
  lines.push('parts[#parts+1] = string.byte(esc, 6)');
  lines.push('parts[#parts+1] = string.byte(esc, 8)');

  lines.push('local cp = "\\u{FF}\\u{1F513}"');
  lines.push('parts[#parts+1] = #cp');
  lines.push('parts[#parts+1] = string.byte(cp, 1) .. "," .. string.byte(cp, 3)');
  lines.push('local uni = "日本語テスト 🔓🔒 ⚙️ ▲ ✕ 👇 café"');
  lines.push('parts[#parts+1] = #uni');
  lines.push('parts[#parts+1] = string.format("%s|%d|%.2f|%x|%%|%05d", "fmt", 42, 3.14159, 255, 7)');
  lines.push('parts[#parts+1] = string.format("%q", "qu\\"ot\\ne")');
  for (let i = 0; i < 320; i++) {
    lines.push(`parts[#parts+1] = "str_${i}_" .. ${i}`);
  }
  lines.push('parts[#parts+1] = "str_7_7" == "str_7_" .. 7 and "eq" or "ne"');
  lines.push('print(table.concat(parts, ","))');
  S("s1_strings.lua", lines.join("\n") + "\n");
}

{
  const lines = [];
  lines.push('local M = {}');
  lines.push('local settings = { aimbot = true, fov = 120, smooth = 4.5, key = "Q", team = false }');
  lines.push('local names = {}');
  for (let i = 0; i < 130; i++) lines.push(`names[${i + 1}] = "Player_${i}_名前🔓"`);
  lines.push('local function clamp(v, a, b) if v < a then return a elseif v > b then return b end return v end');
  lines.push('local function lerp(a, b, t) return a + (b - a) * t end');
  lines.push('local Vec = {} Vec.__index = Vec');
  lines.push('function Vec.new(x, y) return setmetatable({ x = x, y = y }, Vec) end');
  lines.push('function Vec:mag() return math.sqrt(self.x * self.x + self.y * self.y) end');
  lines.push('function Vec:__add(o) return Vec.new(self.x + o.x, self.y + o.y) end');
  lines.push('local total = 0');
  lines.push('for i = 1, #names do local v = Vec.new(i % 17, i % 29) total = total + v:mag() end');
  lines.push('print("total", string.format("%.4f", total))');
  lines.push('local acc = 0');
  lines.push('for i = 1, 300 do acc = acc + clamp(lerp(i, i * 2, 0.25), 0, 500) end');
  lines.push('print("acc", acc)');
  lines.push('local co = coroutine.create(function(a) local s = 0 for i = 1, a do s = s + i coroutine.yield(s) end return s end)');
  lines.push('local last');
  lines.push('while true do local ok, v = coroutine.resume(co, 50) if not ok then break end last = v if coroutine.status(co) == "dead" then break end end');
  lines.push('print("co", last)');
  lines.push('print("set", settings.aimbot, settings.fov, settings.smooth, settings.key, settings.team)');
  lines.push('local blob = string.rep("データ", 120)');
  lines.push('print("blob", #blob, string.sub(blob, 1, 3) == "デ")');
  let body = lines.join("\n") + "\n";

  let n = 0;
  while (Buffer.byteLength(body, "utf8") < 21000) {
    body += `local pad${n} = "セクション${n}:" .. string.rep("x", ${20 + (n % 40)}) .. ${n}\n`;
    body += `print("pad", pad${n})\n`;
    n++;
  }
  S("s5_composite.lua", body);
}
console.log("samples generated");
