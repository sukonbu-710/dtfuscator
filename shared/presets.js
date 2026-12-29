export function normalizeVmLevel(level) {
  if (level === "maximum") return "max";
  if (level === "debug" || level === "normal" || level === "max") return level;
  return "normal";
}

export const PRESETS = {
  light: {
    id: "light",
    label: "軽量 (Light)",
    description: "変数リネームのみ。VMなし",
    options: {
      noRename: false,
      noPreserve: false,
      encodeStrings: false,
      scramble: false,
      oneLine: false,
      vmType: "none",
      vmLevel: "normal",
    },
  },
  standard: {
    id: "standard",
    label: "標準 (Standard)",
    description: "変数リネーム + 文字列エンコード",
    options: {
      noRename: false,
      noPreserve: false,
      encodeStrings: true,
      scramble: false,
      oneLine: false,
      vmType: "none",
      vmLevel: "normal",
    },
  },
  strong: {
    id: "strong",
    label: "強力 (Strong)",
    description: "標準 + 制御フロー攪拌 (scramble)",
    options: {
      noRename: false,
      noPreserve: false,
      encodeStrings: true,
      scramble: true,
      oneLine: false,
      vmType: "none",
      vmLevel: "normal",
    },
  },
  maximum: {
    id: "maximum",
    label: "最大 (Maximum)",
    description: "Register VM 化（vmLevel: maximum）+ 文字列エンコード + 制御フロー攪拌",
    options: {
      noRename: false,
      noPreserve: false,
      encodeStrings: true,
      scramble: true,
      oneLine: false,
      vmType: "register",
      vmLevel: "maximum",
    },
  },
  performance: {
    id: "performance",
    label: "高速 (Performance)",
    description: "VMなし: 文字列遅延暗号化 + 制御フロー攪拌・平坦化 + 数値分割 + リネーム。実行時オーバーヘッド最小（毎フレーム処理向け）",
    options: {
      noRename: false,
      noPreserve: false,
      encodeStrings: true,
      scramble: true,
      perfHarden: true,
      oneLine: false,
      vmType: "none",
      vmLevel: "normal",
    },
  },
};

export const PRESET_IDS = Object.keys(PRESETS);

export const FORCED_PRESET_ID = "maximum";

export const SELECTABLE_PRESET_IDS = ["maximum", "performance"];

export function resolveOptions(body = {}) {
  const wanted = body && typeof body.preset === "string" ? body.preset : null;
  const id = wanted && SELECTABLE_PRESET_IDS.includes(wanted) ? wanted : FORCED_PRESET_ID;
  return { preset: id, options: { ...PRESETS[id].options } };
}
