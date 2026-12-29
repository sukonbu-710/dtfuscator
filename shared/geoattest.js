export const GEO_VECTOR = { dot: -45, cross: [-19, -11, 1] };

export const GEO_VECTOR2 = { dot: -61, cross: [-33, 18, 57], dot2: -9, cross2: [-48, -20, -8] };

export const GEO_MIDPOINT = [0.546875, 0, 0.578125, 0];

export const GEO_QUARTER = [0.330078125, 0, 0.396484375, 0];

export const GEO_MIDPOINT_TOLERANCE = 1e-3;

export const GEO_CFRAME = [-29, 24, -74, 1, 0, 0, 0, 1, 0, 0, 0, 1];

export const GEO_CFRAME_TOLERANCE = 1e-6;

export const GEO_CFRAME2 = [
  5, -3, 2, 0, 0, 1, 0, 1, 0, -1, 0, 0,
  -1, 7, 3, 1, 0, 0, 0, -1, 0, 0, 0, -1,
  2, 3, 4, 1, 0, 0, 0, 1, 0, 0, 0, 1,
];

export const GEO_CFRAME2_TOLERANCE = 1e-4;

export const GEO_UDIM2 = [0.5, 8, 0.375, 34, 0.25, -42, 0.875, 50];

export const GEO_COLOR = [196 / 255, 40 / 255, 28 / 255, 1, 0, 0, 0, 1, 1, 0.25, 0.5, 0.75];

export const GEO_COLOR_TOLERANCE = 1e-5;

export const GEO_RANDOM_FRAGMENTS = [
  { id: "f1", intRange: [-3228070226665390, -3228070225677651], numRange: [-5750, 5038] },
  { id: "f2", intRange: [1000000000000000, 1000000999999999], numRange: [0, 1] },
  { id: "f3", intRange: [-999999999999999, -999999000000000], numRange: [100000, 200000] },
  { id: "f4", intRange: [0, 4294967295], numRange: [-1, 1] },
];

export const GEO_RANDOM_INT_RANGE = GEO_RANDOM_FRAGMENTS[0].intRange;
export const GEO_RANDOM_NUM_RANGE = GEO_RANDOM_FRAGMENTS[0].numRange;

const FLOAT = "[^,;|]+";
const FRAG = `(-?\\d+),(-?\\d+),(${FLOAT}),(${FLOAT}),(\\d+),(\\d+)`;
const GEO_RE = new RegExp(
  "^v=(-?\\d+),(-?\\d+),(-?\\d+),(-?\\d+)" +
  `(?:;v2=(-?\\d+),(-?\\d+),(-?\\d+),(-?\\d+),(-?\\d+),(-?\\d+),(-?\\d+),(-?\\d+))?` +
  `(?:;p=(${FLOAT}),(${FLOAT}),(${FLOAT}),(${FLOAT}))?` +
  `(?:;p2=(${FLOAT}),(${FLOAT}),(${FLOAT}),(${FLOAT}))?` +
  `(?:;c=((?:${FLOAT},){11}${FLOAT}))?` +
  `(?:;c2=((?:${FLOAT},){35}${FLOAT}))?` +
  `(?:;r=${FRAG})?` +
  `(?:;r2=${FRAG}\\|${FRAG}\\|${FRAG})?` +
  `(?:;u=((?:${FLOAT},){7}${FLOAT}))?` +
  `(?:;col=((?:${FLOAT},){11}${FLOAT}))?$`
);

function doubleWords(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x, true);
  return [view.getUint32(0, true), view.getUint32(4, true)];
}

function approxList(actual, expected, tolerance) {
  if (actual.length !== expected.length) return false;
  for (let i = 0; i < expected.length; i++) {
    if (!Number.isFinite(actual[i])) return false;
    if (Math.abs(actual[i] - expected[i]) > tolerance) return false;
  }
  return true;
}

function validateFragment(f, def, oracleEntry) {
  if (!Number.isFinite(f.intA) || !Number.isFinite(f.intB)) return false;
  if (!Number.isFinite(f.numA) || !Number.isFinite(f.numB)) return false;
  if (oracleEntry) {

    if (f.intA !== f.intB || f.numA !== f.numB) return false;
    if (f.intA !== oracleEntry.int) return false;
    if (f.numA !== oracleEntry.num) return false;
  } else {

    if (f.intA !== f.intB) return false;
    if (f.numA !== f.numB) return false;
    if (f.intA < def.intRange[0] || f.intA > def.intRange[1]) return false;
    if (f.numA < def.numRange[0] || f.numA > def.numRange[1]) return false;
  }
  const [expectLo, expectHi] = doubleWords(f.numA);
  if (f.lo !== expectLo || f.hi !== expectHi) return false;
  return true;
}

function fragmentFrom(groups, offset) {
  return {
    intA: Number(groups[offset]),
    intB: Number(groups[offset + 1]),
    numA: Number(groups[offset + 2]),
    numB: Number(groups[offset + 3]),
    lo: Number(groups[offset + 4]),
    hi: Number(groups[offset + 5]),
  };
}

export function validateGeoAttest(raw, oracle = null) {
  if (typeof raw !== "string" || raw === "") return false;
  const m = GEO_RE.exec(raw);
  if (!m) return false;
  const g = (i) => m[i];
  const dot = Number(g(1));
  const cross = [Number(g(2)), Number(g(3)), Number(g(4))];
  if (dot !== GEO_VECTOR.dot) return false;
  for (let i = 0; i < 3; i++) {
    if (cross[i] !== GEO_VECTOR.cross[i]) return false;
  }
  if (g(5) !== undefined) {
    const vals = [Number(g(5)), Number(g(6)), Number(g(7)), Number(g(8)),
      Number(g(9)), Number(g(10)), Number(g(11)), Number(g(12))];
    const exp = [GEO_VECTOR2.dot, ...GEO_VECTOR2.cross, GEO_VECTOR2.dot2, ...GEO_VECTOR2.cross2];
    for (let i = 0; i < 8; i++) {
      if (vals[i] !== exp[i]) return false;
    }
  }
  if (g(13) !== undefined) {
    const vals = [13, 14, 15, 16].map((i) => Number(g(i)));
    if (!approxList(vals, GEO_MIDPOINT, GEO_MIDPOINT_TOLERANCE)) return false;
  }
  if (g(17) !== undefined) {
    const vals = [17, 18, 19, 20].map((i) => Number(g(i)));
    if (!approxList(vals, GEO_QUARTER, GEO_MIDPOINT_TOLERANCE)) return false;
  }
  if (g(21) !== undefined) {
    const comps = g(21).split(",").map(Number);
    if (!approxList(comps, GEO_CFRAME, GEO_CFRAME_TOLERANCE)) return false;
  }
  if (g(22) !== undefined) {
    const comps = g(22).split(",").map(Number);
    if (!approxList(comps, GEO_CFRAME2, GEO_CFRAME2_TOLERANCE)) return false;
  }
  const oracleRandom = oracle && typeof oracle === "object" ? oracle.random : null;

  if (g(23) !== undefined) {
    if (!validateFragment(fragmentFrom(m, 23), GEO_RANDOM_FRAGMENTS[0],
      oracleRandom ? oracleRandom.f1 : undefined)) return false;
  } else if (oracleRandom && oracleRandom.f1) {
    return false;
  }

  if (g(29) !== undefined) {
    for (let k = 0; k < 3; k++) {
      const def = GEO_RANDOM_FRAGMENTS[k + 1];
      if (!validateFragment(fragmentFrom(m, 29 + k * 6), def,
        oracleRandom ? oracleRandom[def.id] : undefined)) return false;
    }
  } else if (oracleRandom && (oracleRandom.f2 || oracleRandom.f3 || oracleRandom.f4)) {
    return false;
  }
  if (g(47) !== undefined) {
    const vals = g(47).split(",").map(Number);
    if (!approxList(vals, GEO_UDIM2, 1e-9)) return false;
  }
  if (g(48) !== undefined) {
    const vals = g(48).split(",").map(Number);
    if (!approxList(vals, GEO_COLOR, GEO_COLOR_TOLERANCE)) return false;
  }
  return true;
}

export function canonicalGeoAttest() {
  const v = `v=${GEO_VECTOR.dot},${GEO_VECTOR.cross.join(",")}`;
  const v2 = `v2=${GEO_VECTOR2.dot},${GEO_VECTOR2.cross.join(",")},${GEO_VECTOR2.dot2},${GEO_VECTOR2.cross2.join(",")}`;
  const p = `p=${GEO_MIDPOINT.join(",")}`;
  const p2 = `p2=${GEO_QUARTER.join(",")}`;
  const c = `c=${GEO_CFRAME.join(",")}`;
  const c2 = `c2=${GEO_CFRAME2.join(",")}`;
  const frag = (intSample, numSample) => {
    const [lo, hi] = doubleWords(numSample);
    return `${intSample},${intSample},${numSample},${numSample},${lo},${hi}`;
  };
  const r = `r=${frag(-3228070226123456, 0.5)}`;
  const r2 = `r2=${frag(1000000123456789, 0.25)}|${frag(-999999500000000, 150000)}|${frag(123456789, 0)}`;
  const u = `u=${GEO_UDIM2.join(",")}`;
  const col = `col=${GEO_COLOR.join(",")}`;
  return `${v};${v2};${p};${p2};${c};${c2};${r};${r2};${u};${col}`;
}

export function vectorOnlyGeoAttest() {
  return `v=${GEO_VECTOR.dot},${GEO_VECTOR.cross.join(",")}`;
}
