/**
 * NYAHR Tactical UI — Pure Tactical HUD & XCOM Odds Math Engine
 *
 * Zero DOM / zero Foundry runtime dependencies so every PF2e d20 calculation,
 * range penalty, fuzzy privacy band, health classifier, world clock jump, and
 * pf2e-hud yield rule is deterministically unit-testable in Node.js.
 */

export const HEALTH_TIERS = Object.freeze([
  { id: "dead", maxRatio: 0, labelZh: "已倒下", labelEn: "Defeated" },
  { id: "critical", maxRatio: 0.25, labelZh: "濒死危殆", labelEn: "Critical" },
  { id: "bloodied", maxRatio: 0.5, labelZh: "重伤流血", labelEn: "Bloodied" },
  { id: "wounded", maxRatio: 0.75, labelZh: "轻伤挂彩", labelEn: "Wounded" },
  { id: "scratched", maxRatio: 0.9999, labelZh: "微损擦伤", labelEn: "Scratched" },
  { id: "unharmed", maxRatio: 1, labelZh: "完好无损", labelEn: "Unharmed" }
]);

const MOD_AC_BOUND = 1_000_000;

let pf2eHudCacheEpoch = 0;
const pf2eHudSettingsCache = new WeakMap();
const pf2eHudBoundHooks = new WeakSet();

/**
 * Invalidate cached `pf2e-hud` yield settings (triggered automatically on `updateSetting`).
 */
export function invalidatePf2eHudYieldCache() {
  pf2eHudCacheEpoch += 1;
}

function ensurePf2eHudUpdateSettingHook() {
  const H = globalThis.Hooks;
  if (!H?.on || pf2eHudBoundHooks.has(H)) return;
  pf2eHudBoundHooks.add(H);
  const onSettingDelta = (keyOrDoc) => {
    const key = String(typeof keyOrDoc === "string" ? keyOrDoc : keyOrDoc?.key || "");
    if (key.startsWith("pf2e-hud.")) {
      invalidatePf2eHudYieldCache();
    }
  };
  H.on("updateSetting", onSettingDelta);
  H.on("clientSettingChanged", onSettingDelta);
}

function toFiniteNumber(value) {
  if (value === null || value === undefined || value === "" || typeof value === "boolean") {
    return NaN;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : NaN;
}

function isHudFeatureSettingActive(raw) {
  if (raw === null || raw === undefined || raw === false || raw === 0) return false;
  if (raw === true) return true;
  if (typeof raw === "string") {
    const norm = raw.trim().toLowerCase();
    return norm !== "" && norm !== "disabled" && norm !== "none" && norm !== "false" && norm !== "off" && norm !== "0";
  }
  return Boolean(raw);
}

/**
 * Convert a numeric distance from scene grid units (ft, m, yd, sq, mi, km, 尺/英尺/米/码/格)
 * into PF2e canonical feet.
 */
export function convertDistanceToFt(distance, units = "ft") {
  const val = toFiniteNumber(distance);
  if (!Number.isFinite(val)) return NaN;
  const u = String(units || "ft").trim().toLowerCase();
  if (!u || /^(?:feet|foot|ft\.?|英尺|呎|尺)$/.test(u)) return val;
  if (/^(?:miles?|mi\.?|英里)$/.test(u)) return val * 5280;
  if (/^(?:kilometers?|kilometres?|km\.?|公里|千米)$/.test(u)) return val * 3280.84;
  if (/^(?:meters?|metres?|m\.?|米|公尺)$/.test(u)) return (val / 1.5) * 5;
  if (/^(?:yards?|yds?\.?|码)$/.test(u)) return val * 3;
  if (/^(?:squares?|sq\.?|hex(?:es)?|格)$/.test(u)) return val * 5;
  return val;
}

/**
 * Check whether a Token or TokenDocument is an internal NYAHR helper sub-token
 * (vehicle turret, tactical terrain target, ceiling target, or spell wall).
 */
export function isHelperSubTokenDoc(tokenOrDoc) {
  const doc = tokenOrDoc?.document || tokenOrDoc;
  const flags = doc?.flags;
  if (!flags || typeof flags !== "object") return false;
  if (flags["nyahr-vehicles-mechs"]?.isTurretSubToken) return true;
  if (flags["nyahr-tactical-terrain"]?.isTerrainTargetToken) return true;
  if (flags["nyahr-tactical-terrain"]?.isCeilingTargetToken) return true;
  if (flags["nyahr-spell-walls"]?.isWallTarget) return true;
  return false;
}

/**
 * Determine whether a built-in HUD feature should automatically yield to pf2e-hud
 * while pf2e-hud is still enabled with that specific sub-feature active.
 *
 * @param {"time" | "distance" | "health"} feature
 * @param {{ gameRef?: any, forceOverride?: boolean }} [options]
 */
export function shouldYieldToPf2eHud(feature, options = {}) {
  const { gameRef = globalThis.game, forceOverride = false } = options || {};
  if (forceOverride) return false;
  const pf2eHud = gameRef?.modules?.get?.("pf2e-hud");
  if (!pf2eHud?.active) return false;

  ensurePf2eHudUpdateSettingHook();

  const settingsObj = gameRef?.settings;
  const getFn = typeof settingsObj?.get === "function" ? settingsObj.get : null;
  const registry = settingsObj?.settings;
  const regSize = typeof registry?.size === "number" ? registry.size : -1;
  let bucket = settingsObj && typeof settingsObj === "object" ? pf2eHudSettingsCache.get(settingsObj) : null;
  if (
    !bucket ||
    bucket.epoch !== pf2eHudCacheEpoch ||
    bucket.getFn !== getFn ||
    bucket.registry !== registry ||
    bucket.regSize !== regSize
  ) {
    bucket = { epoch: pf2eHudCacheEpoch, getFn, registry, regSize, values: new Map() };
    if (settingsObj && typeof settingsObj === "object") {
      pf2eHudSettingsCache.set(settingsObj, bucket);
    }
  }

  const readHud = (key, fallback) => {
    if (bucket.values.has(key)) return bucket.values.get(key);
    try {
      if (getFn && registry?.has?.(`pf2e-hud.${key}`)) {
        const val = getFn.call(settingsObj, "pf2e-hud", key);
        bucket.values.set(key, val);
        return val;
      }
    } catch {
      /* ignore unreadable setting */
    }
    return fallback;
  };

  const feat = String(feature || "").trim().toLowerCase();
  if (feat === "time") {
    return isHudFeatureSettingActive(readHud("time.enabled", false));
  }
  if (feat === "distance") {
    return isHudFeatureSettingActive(readHud("tooltip.distance", "disabled"));
  }
  if (feat === "health") {
    return isHudFeatureSettingActive(readHud("tooltip.status", false));
  }
  return false;
}

/**
 * Exact PF2e d20 attack probability calculation against target AC.
 * Accounts for +-10 critical shift, Natural 20 / Natural 1 degree shift,
 * and optional concealed (DC 5) / hidden (DC 11) flat checks.
 */
export function computePf2eAttackOdds(params = {}) {
  const { modifier = 0, targetAc = 10, flatCheckDc = 0 } = params || {};
  const rawMod = toFiniteNumber(modifier);
  const rawAc = toFiniteNumber(targetAc);
  const rawFlat = toFiniteNumber(flatCheckDc);

  const mod = Number.isFinite(rawMod)
    ? Math.max(-MOD_AC_BOUND, Math.min(MOD_AC_BOUND, Math.trunc(rawMod)))
    : 0;
  const ac = Number.isFinite(rawAc)
    ? Math.max(-MOD_AC_BOUND, Math.min(MOD_AC_BOUND, Math.trunc(rawAc)))
    : 10;
  const flatDc = Number.isFinite(rawFlat)
    ? Math.max(0, Math.min(21, Math.trunc(rawFlat)))
    : 0;

  let crits = 0;
  let hits = 0;
  let fails = 0;
  let critFails = 0;
  let neededRoll = 21;

  for (let d = 1; d <= 20; d++) {
    const total = d + mod;
    let degree = 1;
    if (total >= ac + 10) degree = 3;
    else if (total >= ac) degree = 2;
    else if (total <= ac - 10) degree = 0;
    else degree = 1;

    if (d === 20) degree = Math.min(3, degree + 1);
    else if (d === 1) degree = Math.max(0, degree - 1);

    if (degree >= 2 && d < neededRoll) neededRoll = d;
    if (degree === 3) {
      crits++;
      hits++;
    } else if (degree === 2) {
      hits++;
    } else if (degree === 1) {
      fails++;
    } else {
      critFails++;
    }
  }

  const rawHitPct = (hits / 20) * 100;
  const rawCritPct = (crits / 20) * 100;
  const flatPassFactor = flatDc >= 21 ? 0 : flatDc >= 2 ? (21 - flatDc) / 20 : 1;

  const hitPct = Math.round(rawHitPct * flatPassFactor);
  const critPct = Math.round(rawCritPct * flatPassFactor);
  const missPct = Math.max(0, 100 - hitPct);
  const critFailPct = Math.round((critFails / 20) * 100 * flatPassFactor);

  return {
    hitPct,
    critPct,
    missPct,
    critFailPct,
    rawHitPct,
    rawCritPct,
    flatPassPct: Math.round(flatPassFactor * 100),
    neededRoll: flatPassFactor > 0 && neededRoll <= 20 ? neededRoll : null
  };
}

/**
 * Parse a PF2e weapon or spell range string (e.g. "touch", "30 feet", "60 ft", "120英尺",
 * "9 meters", "10 yards", "6 squares", "1 mile") into numeric foot bounds.
 */
export function parseSpellRangeFt(rangeStr, meleeReachFt = 5) {
  const raw = String(rangeStr ?? "").trim().toLowerCase();
  if (!raw) return { maxFt: null, incrementFt: null, isTouch: false };

  const rawReach = toFiniteNumber(meleeReachFt);
  const safeReach = Number.isFinite(rawReach) && rawReach > 0 ? Math.max(5, rawReach) : 5;

  if (/\b(touch|melee)\b/.test(raw) || raw.includes("接触") || raw.includes("触及")) {
    return { maxFt: safeReach, incrementFt: null, isTouch: true };
  }

  const parseNum = (str) => Number(String(str).replace(/,/g, ""));

  const mileMatch = raw.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:miles?|mi\.?(?![a-z])|英里)/i);
  if (mileMatch) {
    const val = parseNum(mileMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { maxFt: Math.round(val * 5280), incrementFt: null, isTouch: false };
    }
  }

  const kmMatch = raw.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:kilometers?|kilometres?|km\.?(?![a-z])|公里|千米)/i);
  if (kmMatch) {
    const val = parseNum(kmMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { maxFt: Math.round(val * 3280.84), incrementFt: null, isTouch: false };
    }
  }

  const ftMatch = raw.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:feet|foot|ft\.?(?![a-z])|英尺|呎|尺)/i);
  if (ftMatch) {
    const val = parseNum(ftMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { maxFt: Math.round(val), incrementFt: null, isTouch: false };
    }
  }

  const ydMatch = raw.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:yards?|yds?\.?(?![a-z])|码)/i);
  if (ydMatch) {
    const val = parseNum(ydMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { maxFt: Math.round(val * 3), incrementFt: null, isTouch: false };
    }
  }

  const meterMatch = raw.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:meters?|metres?|m\.?(?![a-z])|米|公尺)/i);
  if (meterMatch) {
    const val = parseNum(meterMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { maxFt: Math.round((val / 1.5) * 5), incrementFt: null, isTouch: false };
    }
  }

  const sqMatch = raw.match(/(\d[\d,]*(?:\.\d+)?)\s*(?:squares?|sq\.?(?![a-z])|格)/i);
  if (sqMatch) {
    const val = parseNum(sqMatch[1]);
    if (Number.isFinite(val) && val > 0) {
      return { maxFt: Math.round(val * 5), incrementFt: null, isTouch: false };
    }
  }

  return { maxFt: null, incrementFt: null, isTouch: false };
}

/**
 * Extract PF2e volley minimum distance in feet from trait strings/objects (e.g. "volley-30").
 */
export function extractVolleyDistanceFt(traits = []) {
  if (!traits || typeof traits === "string" || typeof traits[Symbol.iterator] !== "function") return 0;
  let best = 0;
  for (const raw of traits) {
    const slug = String(
      typeof raw === "string" ? raw : raw?.slug || raw?.name || raw?.value || ""
    ).trim().toLowerCase();
    const m = slug.match(/^volley[-\s]?(\d+)(?:\s*ft\.?)?$/);
    if (m) {
      const val = Number(m[1]);
      if (Number.isFinite(val) && val > best) best = val;
    }
  }
  return best;
}

/**
 * Evaluate PF2e reach, ranged increment penalty (-2 per increment past 1st),
 * max range (6 increments), and volley minimum-range penalty (-2).
 */
export function evaluateActionRange(params = {}) {
  const {
    distanceFt = null,
    distanceUnits = "ft",
    isMelee = false,
    isRanged = false,
    reachFt = 5,
    rangeIncrementFt = null,
    maxRangeFt = null,
    traits = []
  } = params || {};

  const rawDist = toFiniteNumber(distanceFt);
  const dist = Number.isFinite(rawDist) ? convertDistanceToFt(rawDist, distanceUnits) : NaN;
  const rawReach = toFiniteNumber(reachFt);
  const reach = Number.isFinite(rawReach) && rawReach > 0 ? rawReach : 5;
  const rawInc = toFiniteNumber(rangeIncrementFt);
  const inc = Number.isFinite(rawInc) && rawInc > 0 ? rawInc : null;
  const rawMax = toFiniteNumber(maxRangeFt);
  const explicitMax = Number.isFinite(rawMax) && rawMax > 0 ? rawMax : null;

  if (!Number.isFinite(dist) || dist < 0) {
    const tag = isMelee && inc
      ? `${reach}ft/${inc}ft`
      : inc
        ? `${inc}ft`
        : explicitMax
          ? `${explicitMax}ft`
          : isMelee
            ? `${reach}ft`
            : "";
    return { inRange: true, penalty: 0, incBeyond: 0, volleyPenalty: 0, rangeTag: tag, outOfRangeReason: "" };
  }

  // Melee or thrown/combination weapon within melee reach: strike directly without ranged/volley penalty
  if (isMelee && dist <= reach + 1e-9) {
    return {
      inRange: true,
      penalty: 0,
      incBeyond: 0,
      volleyPenalty: 0,
      rangeTag: inc ? `${reach}ft/${inc}ft` : `${reach}ft`,
      outOfRangeReason: ""
    };
  }

  // Ranged or thrown weapon with range increment
  if (inc && (isRanged || !isMelee || dist > reach + 1e-9)) {
    const cap = explicitMax || inc * 6;
    if (dist > cap + 1e-9) {
      const maxIncrements = Math.max(1, Math.ceil(cap / inc - 1e-9));
      return {
        inRange: false,
        penalty: -2 * Math.max(1, maxIncrements - 1),
        incBeyond: maxIncrements,
        volleyPenalty: 0,
        rangeTag: `${inc}ft`,
        outOfRangeReason: `Out of range (${cap}ft)`
      };
    }
    const incBeyond = dist <= inc + 1e-9 ? 0 : Math.max(0, Math.ceil(dist / inc - 1e-9) - 1);
    const volleyFt = extractVolleyDistanceFt(traits);
    const volleyPenalty = volleyFt > 0 && dist <= volleyFt + 1e-9 ? -2 : 0;
    const penalty = -2 * incBeyond + volleyPenalty;
    return {
      inRange: true,
      penalty,
      incBeyond,
      volleyPenalty,
      rangeTag: `${inc}ft`,
      outOfRangeReason: ""
    };
  }

  // Pure melee strike (already checked dist <= reach above)
  if (isMelee) {
    return {
      inRange: false,
      penalty: 0,
      incBeyond: 0,
      volleyPenalty: 0,
      rangeTag: `${reach}ft`,
      outOfRangeReason: `Out of reach (${reach}ft)`
    };
  }

  // Fixed max range (attack spell or fixed-range weapon)
  if (explicitMax) {
    const inRange = dist <= explicitMax + 1e-9;
    const volleyFt = isRanged ? extractVolleyDistanceFt(traits) : 0;
    const volleyPenalty = inRange && volleyFt > 0 && dist <= volleyFt + 1e-9 ? -2 : 0;
    return {
      inRange,
      penalty: volleyPenalty,
      incBeyond: 0,
      volleyPenalty,
      rangeTag: `${explicitMax}ft`,
      outOfRangeReason: inRange ? "" : `Out of range (${explicitMax}ft)`
    };
  }

  return { inRange: true, penalty: 0, incBeyond: 0, volleyPenalty: 0, rangeTag: "", outOfRangeReason: "" };
}

/**
 * Deterministic 32-bit FNV-1a hash for stable anti-reverse-engineering jitter.
 */
function hashStringFnv1a(input) {
  let h = 0x811c9dc5;
  const str = String(input || "");
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/**
 * Compute blurred hit-chance interval for hidden-data mode.
 *
 * - Default bandWidth = 40 -> symmetric mode turns 60% into 40%~80%.
 * - With antiReverseJitter = true, applies a deterministic per-seed offset within
 *   [-bandWidth/4, +bandWidth/4] (snapped to 5%) so the true hit% is ALWAYS inside
 *   [low, high] and stays stable across repeated targeting, while preventing players
 *   from averaging (low + high) / 2 to back-calculate exact AC.
 */
export function computeFuzzyOddsBand(params = {}) {
  const {
    exactPct = 50,
    bandWidth = 40,
    antiReverseJitter = true,
    seed = ""
  } = params || {};

  const rawExact = toFiniteNumber(exactPct);
  const exact = Number.isFinite(rawExact) ? Math.max(0, Math.min(100, Math.round(rawExact))) : 0;
  const rawWidth = toFiniteNumber(bandWidth);
  const clampedWidth = Number.isFinite(rawWidth)
    ? Math.max(10, Math.min(80, Math.round(rawWidth / 5) * 5))
    : 40;
  const half = clampedWidth / 2;

  let shift = 0;
  if (antiReverseJitter) {
    const maxShiftSteps = Math.max(1, Math.floor((clampedWidth * 0.25) / 5));
    const bucketCount = maxShiftSteps * 2 + 1;
    const hash = hashStringFnv1a(seed);
    const stepOffset = (hash % bucketCount) - maxShiftSteps;
    shift = stepOffset * 5;
  }

  let low = Math.round((exact + shift - half) / 5) * 5;
  let high = low + clampedWidth;

  if (low < 0) {
    low = 0;
    high = Math.min(100, clampedWidth);
  }
  if (high > 100) {
    high = 100;
    low = Math.max(0, 100 - clampedWidth);
  }

  // Strictly guarantee true exactPct lies inside [low, high] while preserving clampedWidth
  if (exact < low) {
    low = Math.max(0, Math.floor(exact / 5) * 5);
    high = Math.min(100, low + clampedWidth);
  }
  if (exact > high) {
    high = Math.min(100, Math.ceil(exact / 5) * 5);
    low = Math.max(0, high - clampedWidth);
  }

  low = low || 0;
  high = high || 0;

  return {
    low,
    high,
    bandWidth: high - low,
    midpoint: Math.round((low + high) / 2),
    label: `${low}%~${high}%`
  };
}

/**
 * Classify token HP into 6 semantic health tiers without leaking exact monster HP.
 */
export function classifyTokenHealth(params = {}) {
  const { value = 0, max = 0, temp = 0, isDead = false } = params || {};
  const cur = toFiniteNumber(value);
  const maxHp = toFiniteNumber(max);
  const rawTemp = toFiniteNumber(temp);
  const tempHp = Number.isFinite(rawTemp) ? Math.max(0, Math.trunc(rawTemp)) : 0;

  if (isDead || (Number.isFinite(cur) && cur <= 0 && Number.isFinite(maxHp) && maxHp > 0)) {
    return {
      ...HEALTH_TIERS[0],
      ratio: 0,
      pct: 0,
      value: Math.max(0, Number.isFinite(cur) ? cur : 0),
      max: Math.max(0, Number.isFinite(maxHp) ? maxHp : 0),
      temp: tempHp
    };
  }

  if (!Number.isFinite(maxHp) || maxHp <= 0 || !Number.isFinite(cur)) {
    return {
      ...HEALTH_TIERS[5],
      ratio: 1,
      pct: 100,
      value: 0,
      max: 0,
      temp: tempHp
    };
  }

  const ratio = Math.max(0, Math.min(1, cur / maxHp));
  const pct = Math.round(ratio * 100);
  let tier;
  if (ratio >= 1) {
    tier = HEALTH_TIERS[5];
  } else if (ratio > 0.75) {
    tier = HEALTH_TIERS[4];
  } else {
    tier = HEALTH_TIERS.find((t) => ratio <= t.maxRatio) || HEALTH_TIERS[4];
  }

  return {
    ...tier,
    ratio,
    pct,
    value: cur,
    max: maxHp,
    temp: tempHp
  };
}

function isHourInWrappedWindow(hour, startHour, endHour) {
  const h = ((hour % 24) + 24) % 24;
  const s = ((startHour % 24) + 24) % 24;
  const e = ((endHour % 24) + 24) % 24;
  if (s === e) return false;
  if (s < e) return h >= s && h < e;
  return h >= s || h < e;
}

/**
 * Determine coarse time-of-day phase for world clock icon & badge rendering.
 */
export function getTimeOfDayPhase(hour, dawnHour = 8, duskHour = 19) {
  const rawHour = toFiniteNumber(hour);
  const h = Number.isFinite(rawHour) ? ((rawHour % 24) + 24) % 24 : 0;
  const rawDawn = toFiniteNumber(dawnHour);
  const rawDusk = toFiniteNumber(duskHour);
  const dawn = Number.isFinite(rawDawn) ? ((rawDawn % 24) + 24) % 24 : 8;
  const dusk = Number.isFinite(rawDusk) ? ((rawDusk % 24) + 24) % 24 : 19;

  if (isHourInWrappedWindow(h, dawn - 1, dawn + 2)) {
    return { id: "dawn", icon: "fa-solid fa-sun-haze", fallbackIcon: "fa-solid fa-cloud-sun", labelZh: "黎明", labelEn: "Dawn" };
  }
  if (isHourInWrappedWindow(h, dusk - 1, dusk + 2)) {
    return { id: "dusk", icon: "fa-solid fa-cloud-sun", fallbackIcon: "fa-solid fa-cloud-sun", labelZh: "黄昏", labelEn: "Dusk" };
  }
  if (dusk > dawn + 3 && h >= dawn + 2 && h < dusk - 1) {
    return { id: "day", icon: "fa-solid fa-sun", fallbackIcon: "fa-solid fa-sun", labelZh: "白昼", labelEn: "Day" };
  }
  return { id: "night", icon: "fa-solid fa-moon", fallbackIcon: "fa-solid fa-moon", labelZh: "黑夜", labelEn: "Night" };
}

/**
 * Compute strictly positive forward delta seconds (1..86400) from current clock time
 * to the next occurrence of targetHour:targetMinute.
 */
export function computeNextTimeOfDayDeltaSec(params = {}) {
  const {
    currentHour = 0,
    currentMinute = 0,
    currentSecond = 0,
    targetHour = 8,
    targetMinute = 0
  } = params || {};

  const normHour = (v, fb = 0) => {
    const n = toFiniteNumber(v);
    const val = Number.isFinite(n) ? Math.trunc(n) : fb;
    return ((val % 24) + 24) % 24;
  };
  const normSexagesimal = (v) => {
    const n = toFiniteNumber(v);
    return Number.isFinite(n) ? Math.max(0, Math.min(59, Math.trunc(n))) : 0;
  };

  const curSec =
    normHour(currentHour, 0) * 3600 +
    normSexagesimal(currentMinute) * 60 +
    normSexagesimal(currentSecond);
  const tgtSec =
    normHour(targetHour, 8) * 3600 +
    normSexagesimal(targetMinute) * 60;

  let delta = tgtSec - curSec;
  if (delta <= 0) delta += 86400;
  return delta;
}
