export const FNV_OFFSET = 2166136261;
export const FNV_PRIME = 16777619;
const MOD = 4294967296;

export function fnv1a32(data) {
  const buf = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  let h = FNV_OFFSET;
  for (let i = 0; i < buf.length; i++) {
    h = (((h ^ buf[i]) >>> 0) * FNV_PRIME) % MOD;
  }
  return h;
}

export function fnv1a32Hex(data) {
  return fnv1a32(data).toString(16).padStart(8, "0");
}

export function fnvLuaSource(fnName) {
  return [
    `local function ${fnName}(s)`,
    `    local h = ${FNV_OFFSET}`,
    `    for i = 1, #s do`,
    `        h = (bit32.bxor(h, string.byte(s, i)) * ${FNV_PRIME}) % ${MOD}`,
    `    end`,
    `    local hex = "0123456789abcdef"`,
    `    local out = ""`,
    `    for _ = 1, 8 do`,
    `        local d = h % 16`,
    `        out = string.sub(hex, d + 1, d + 1) .. out`,
    `        h = (h - d) / 16`,
    `    end`,
    `    return out`,
    `end`,
  ].join("\n");
}
