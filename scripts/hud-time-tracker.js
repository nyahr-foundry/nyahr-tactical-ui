/**
 * NYAHR Tactical UI — Built-in PF2e World Clock Time Tracker
 *
 * Compact draggable top-right pill with Golarion AR calendar date, 24h/12h clock,
 * day/night phase icon, and GM quick-advance (+1 round / +1m / +10m / +1h / +1d
 * plus Dawn / Noon / Dusk / Midnight jumps). Purely event-driven (zero setInterval,
 * zero rAF, zero extra WebGL), auto-yielding when pf2e-hud's time tracker is active.
 */

import { SOUND_KINDS } from "./constants.js";
import { getUiState } from "./settings.js";
import { playUiSound } from "./audio-engine.js";
import { ensureChatTacticalDock, pruneChatTacticalDock } from "./chat-tactical-dock.js";
import { localize } from "./i18n.js";
import {
  computeNextTimeOfDayDeltaSec,
  getTimeOfDayPhase,
  invalidatePf2eHudYieldCache,
  shouldYieldToPf2eHud
} from "./tactical-hud-math.js";

const ROOT_ID = "nyahr-hud-time";
const POS_STORAGE_KEY = "nyahr-tactical-ui.timeTrackerPos.v1";
const EXPAND_STORAGE_KEY = "nyahr-tactical-ui.timeTrackerExpanded.v1";
const DRAG_THRESHOLD_PX = 4;
const KNOWN_ERA_CODES = new Set(["AR", "IC", "CE", "AD", "AG"]);

const QUICK_STEPS = Object.freeze([
  { id: "-10m", delta: -600, labelKey: "NYAHR_UI.TimeTracker.StepBack10m", label: "-10m", titleKey: "NYAHR_UI.TimeTracker.StepBack10mTitle", title: "Go back 10 minutes" },
  { id: "+6s", delta: 6, labelKey: "NYAHR_UI.TimeTracker.Step6s", label: "+1R", titleKey: "NYAHR_UI.TimeTracker.Step6sTitle", title: "Advance 1 round (6 seconds)" },
  { id: "+1m", delta: 60, labelKey: "NYAHR_UI.TimeTracker.Step1m", label: "+1m", titleKey: "NYAHR_UI.TimeTracker.Step1mTitle", title: "Advance 1 minute" },
  { id: "+10m", delta: 600, labelKey: "NYAHR_UI.TimeTracker.Step10m", label: "+10m", titleKey: "NYAHR_UI.TimeTracker.Step10mTitle", title: "Advance 10 minutes" },
  { id: "+1h", delta: 3600, labelKey: "NYAHR_UI.TimeTracker.Step1h", label: "+1h", titleKey: "NYAHR_UI.TimeTracker.Step1hTitle", title: "Advance 1 hour" },
  { id: "+1d", delta: 86400, labelKey: "NYAHR_UI.TimeTracker.Step1d", label: "+1d", titleKey: "NYAHR_UI.TimeTracker.Step1dTitle", title: "Advance 1 day (24 hours)" }
]);

let installed = false;
let rootEl = null;
let controlsExpanded = false;
let advancing = false;
let repositionRaf1 = null;
let repositionRaf2 = null;
let settleTimerId = null;
let resizeHandler = null;
let sidebarTransitionEl = null;
let sidebarTransitionHandler = null;

function readStorageJson(key) {
  try {
    const raw = globalThis.localStorage?.getItem?.(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeStorageJson(key, val) {
  try {
    if (val === null) globalThis.localStorage?.removeItem?.(key);
    else globalThis.localStorage?.setItem?.(key, JSON.stringify(val));
  } catch {
    /* ignore storage errors */
  }
}

let cachedWorldClockSettingsObj = null;
let cachedWorldClockGetFn = null;
let cachedWorldClockConfig = null;
const worldClockBoundHooks = new WeakSet();

function invalidateWorldClockConfigCache() {
  cachedWorldClockSettingsObj = null;
  cachedWorldClockGetFn = null;
  cachedWorldClockConfig = null;
}

function ensureWorldClockSettingHook() {
  const H = globalThis.Hooks;
  if (!H?.on || worldClockBoundHooks.has(H)) return;
  worldClockBoundHooks.add(H);
  const onClockSettingDelta = (keyOrDoc) => {
    const key = String(typeof keyOrDoc === "string" ? keyOrDoc : keyOrDoc?.key || "");
    if (key.startsWith("pf2e.worldClock")) {
      invalidateWorldClockConfigCache();
    }
  };
  H.on("updateSetting", onClockSettingDelta);
  H.on("clientSettingChanged", onClockSettingDelta);
}

function getWorldClockConfig() {
  ensureWorldClockSettingHook();
  const settingsObj = globalThis.game?.settings || null;
  const getFn = typeof settingsObj?.get === "function" ? settingsObj.get : null;
  if (
    cachedWorldClockConfig &&
    settingsObj === cachedWorldClockSettingsObj &&
    getFn === cachedWorldClockGetFn
  ) {
    return cachedWorldClockConfig;
  }
  try {
    const cfg = getFn?.call(settingsObj, "pf2e", "worldClock");
    if (cfg && typeof cfg === "object") {
      cachedWorldClockSettingsObj = settingsObj;
      cachedWorldClockGetFn = getFn;
      cachedWorldClockConfig = cfg;
      return cfg;
    }
  } catch {
    /* ignore */
  }
  return {
    playersCanView: true,
    dateTheme: "AR",
    timeConvention: 24,
    dawnTime: { hour: 8, minute: 0 },
    duskTime: { hour: 19, minute: 0 }
  };
}

function shouldShowTimeTracker(state = getUiState()) {
  const g = globalThis.game;
  if (!state?.enabled || !state?.hudTimeEnabled) return false;
  if (shouldYieldToPf2eHud("time", { gameRef: g, forceOverride: state.hudOverridePf2eHud })) {
    return false;
  }
  const cfg = getWorldClockConfig();
  if (!g?.user?.isGM && cfg.playersCanView === false) return false;
  return true;
}

function formatClockDisplay(hour, minute, timeConvention = 24) {
  const pad = (n) => String(Math.max(0, Math.trunc(n))).padStart(2, "0");
  const h24 = ((Math.trunc(hour) % 24) + 24) % 24;
  const m = Math.max(0, Math.min(59, Math.trunc(minute)));
  if (Number(timeConvention) === 12) {
    const period = h24 >= 12 ? "PM" : "AM";
    const h12 = h24 % 12 || 12;
    return `${pad(h12)}:${pad(m)} ${period}`;
  }
  return `${pad(h24)}:${pad(m)}`;
}

const CJK_CHAR_RE = /[\u3400-\u9fff\uf900-\ufaff]/;
const EN_GREGORIAN_MONTHS = Object.freeze([
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December"
]);
const EN_GREGORIAN_WEEKDAYS = Object.freeze([
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"
]);
const EN_GOLARION_MONTHS = Object.freeze([
  "Abadius", "Calistril", "Pharast", "Gozran", "Desnus", "Sarenith",
  "Erastus", "Arodus", "Rova", "Lamashan", "Neth", "Kuthona"
]);
const EN_GOLARION_WEEKDAYS = Object.freeze([
  "Moonday", "Toilday", "Wealday", "Oathday", "Fireday", "Starday", "Sunday"
]);

let cachedReverseCalendarMaps = null;

function getReverseCalendarMaps() {
  if (cachedReverseCalendarMaps) return cachedReverseCalendarMaps;
  const monthMap = new Map();
  const weekdayMap = new Map();
  for (const locale of ["zh-CN", "zh-TW", "ja-JP", "en-US"]) {
    for (const style of ["long", "short"]) {
      try {
        const mFmt = new Intl.DateTimeFormat(locale, { month: style, timeZone: "UTC" });
        for (let m = 1; m <= 12; m += 1) {
          const label = mFmt.format(new Date(Date.UTC(2024, m - 1, 15))).trim().toLowerCase();
          if (label && !monthMap.has(label)) monthMap.set(label, m);
        }
      } catch {
        /* ignore unsupported Intl locale */
      }
      try {
        const wFmt = new Intl.DateTimeFormat(locale, { weekday: style, timeZone: "UTC" });
        // 2024-01-01 UTC is Monday (weekday=1) through 2024-01-07 UTC Sunday (weekday=7)
        for (let d = 1; d <= 7; d += 1) {
          const label = wFmt.format(new Date(Date.UTC(2024, 0, d))).trim().toLowerCase();
          if (label && !weekdayMap.has(label)) weekdayMap.set(label, d);
        }
      } catch {
        /* ignore unsupported Intl locale */
      }
    }
  }
  for (let m = 1; m <= 12; m += 1) {
    monthMap.set(EN_GOLARION_MONTHS[m - 1].toLowerCase(), m);
    monthMap.set(EN_GREGORIAN_MONTHS[m - 1].toLowerCase(), m);
  }
  for (let d = 1; d <= 7; d += 1) {
    weekdayMap.set(EN_GOLARION_WEEKDAYS[d - 1].toLowerCase(), d);
    weekdayMap.set(EN_GREGORIAN_WEEKDAYS[d - 1].toLowerCase(), d);
  }
  cachedReverseCalendarMaps = { monthMap, weekdayMap };
  return cachedReverseCalendarMaps;
}

function getActiveCalendarLocale() {
  const raw = String(globalThis.game?.i18n?.lang || "en").trim();
  const lower = raw.toLowerCase();
  const isZh = lower.startsWith("zh") || lower === "cn";
  const bcp47 = isZh ? "zh-CN" : (raw || "en-US");
  return { raw, isZh, bcp47 };
}

function resolveMonthIndex(wt, monthVal) {
  const fromWt = Number(wt?.month);
  if (Number.isFinite(fromWt) && Math.trunc(fromWt) >= 1 && Math.trunc(fromWt) <= 12) {
    return Math.trunc(fromWt);
  }
  if (typeof monthVal === "number" && Number.isFinite(monthVal)) {
    const n = Math.trunc(monthVal);
    if (n >= 1 && n <= 12) return n;
  }
  if (typeof monthVal === "string") {
    const trimmed = monthVal.trim();
    const numeric = Number(trimmed);
    if (trimmed && Number.isFinite(numeric) && Math.trunc(numeric) >= 1 && Math.trunc(numeric) <= 12) {
      return Math.trunc(numeric);
    }
    const mapped = getReverseCalendarMaps().monthMap.get(trimmed.toLowerCase());
    if (mapped) return mapped;
  }
  if (typeof wt?.toJSDate === "function") {
    try {
      const dt = wt.toJSDate();
      if (dt instanceof Date && Number.isFinite(dt.getTime())) {
        return dt.getUTCMonth() + 1;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

function resolveWeekdayIndex(wt, weekdayStr) {
  const fromWt = Number(wt?.weekday);
  if (Number.isFinite(fromWt) && Math.trunc(fromWt) >= 1 && Math.trunc(fromWt) <= 7) {
    return Math.trunc(fromWt);
  }
  if (typeof weekdayStr === "string" && weekdayStr.trim()) {
    const mapped = getReverseCalendarMaps().weekdayMap.get(weekdayStr.trim().toLowerCase());
    if (mapped) return mapped;
  }
  if (typeof wt?.toJSDate === "function") {
    try {
      const dt = wt.toJSDate();
      if (dt instanceof Date && Number.isFinite(dt.getTime())) {
        const day = dt.getUTCDay();
        return day === 0 ? 7 : day;
      }
    } catch {
      /* ignore */
    }
  }
  return null;
}

function formatLocalizedMonth(monthVal, wt, eraCode, locale) {
  const monthIdx = resolveMonthIndex(wt, monthVal);
  const rawStr = typeof monthVal === "string" ? monthVal.trim() : "";

  if (locale.isZh) {
    if (rawStr) return rawStr;
    if (monthIdx) {
      return localize("NYAHR_UI.TimeTracker.MonthFormat", "Month {month}", { month: monthIdx });
    }
    return "";
  }

  // Non-Chinese locale (e.g. EN): preserve clean non-CJK labels, re-localize any OS-leaked CJK or numeric month
  if (rawStr && !CJK_CHAR_RE.test(rawStr)) {
    return rawStr;
  }
  if (monthIdx) {
    if (eraCode === "AR" || eraCode === "IC") {
      const golarionEn = EN_GOLARION_MONTHS[monthIdx - 1];
      const sysLocalized = globalThis.game?.i18n?.localize?.(`PF2E.WorldClock.AR.Months.${golarionEn}`);
      if (
        typeof sysLocalized === "string" &&
        sysLocalized &&
        sysLocalized !== `PF2E.WorldClock.AR.Months.${golarionEn}` &&
        !CJK_CHAR_RE.test(sysLocalized)
      ) {
        return sysLocalized;
      }
      return golarionEn;
    }
    try {
      const formatted = new Intl.DateTimeFormat(locale.bcp47, { month: "long", timeZone: "UTC" })
        .format(new Date(Date.UTC(2024, monthIdx - 1, 15)))
        .trim();
      if (formatted && !CJK_CHAR_RE.test(formatted)) return formatted;
    } catch {
      /* fallback to English table */
    }
    return EN_GREGORIAN_MONTHS[monthIdx - 1];
  }
  return "";
}

function formatLocalizedWeekday(weekdayStr, wt, eraCode, locale) {
  if (!weekdayStr) return "";
  if (locale.isZh) return weekdayStr;
  if (!CJK_CHAR_RE.test(weekdayStr)) return weekdayStr;

  const weekdayIdx = resolveWeekdayIndex(wt, weekdayStr);
  if (weekdayIdx) {
    if (eraCode === "AR" || eraCode === "IC") {
      const golarionEn = EN_GOLARION_WEEKDAYS[weekdayIdx - 1];
      const sysLocalized = globalThis.game?.i18n?.localize?.(`PF2E.WorldClock.AR.Weekdays.${golarionEn}`);
      if (
        typeof sysLocalized === "string" &&
        sysLocalized &&
        sysLocalized !== `PF2E.WorldClock.AR.Weekdays.${golarionEn}` &&
        !CJK_CHAR_RE.test(sysLocalized)
      ) {
        return sysLocalized;
      }
      return golarionEn;
    }
    try {
      const formatted = new Intl.DateTimeFormat(locale.bcp47, { weekday: "long", timeZone: "UTC" })
        .format(new Date(Date.UTC(2024, 0, weekdayIdx)))
        .trim();
      if (formatted && !CJK_CHAR_RE.test(formatted)) return formatted;
    } catch {
      /* fallback to English table */
    }
    return EN_GREGORIAN_WEEKDAYS[weekdayIdx - 1];
  }
  return "";
}

function normalizeBoundedInt(val, min, max, fallback) {
  if (val === null || val === undefined || val === "" || typeof val === "boolean") return fallback;
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.trunc(n)));
}

/**
 * Pure helper to format PF2e/SF2e WorldClock or fallback Foundry worldTime into
 * displayable clock/date strings and phase metadata.
 */
export function formatWorldClockSnapshot({
  worldClock = null,
  worldTimeSec = 0,
  config = null
} = {}) {
  const cfg = config && typeof config === "object" ? config : {};
  const dawnHour = normalizeBoundedInt(cfg?.dawnTime?.hour, 0, 23, 8);
  const dawnMinute = normalizeBoundedInt(cfg?.dawnTime?.minute, 0, 59, 0);
  const duskHour = normalizeBoundedInt(cfg?.duskTime?.hour, 0, 23, 19);
  const duskMinute = normalizeBoundedInt(cfg?.duskTime?.minute, 0, 59, 0);

  let timeConvention = Number(cfg?.timeConvention) === 12 ? 12 : 24;
  let hour = 12;
  let minute = 0;
  let second = 0;
  let dateStr = "";
  let usedWorldClock = false;

  if (worldClock) {
    try {
      const wt = worldClock.worldTime;
      if (wt && typeof wt === "object") {
        const rawH = Number(wt.hour);
        const rawM = Number(wt.minute);
        const rawS = Number(wt.second);
        if (Number.isFinite(rawH) && Number.isFinite(rawM)) {
          hour = ((Math.trunc(rawH) % 24) + 24) % 24;
          minute = Math.max(0, Math.min(59, Math.trunc(rawM)));
          second = Number.isFinite(rawS) ? Math.max(0, Math.min(59, Math.trunc(rawS))) : 0;
          if (Number(worldClock.timeConvention) === 12) timeConvention = 12;
          else if (Number(worldClock.timeConvention) === 24) timeConvention = 24;
          usedWorldClock = true;

          const yearRaw = worldClock.year ?? wt.year;
          const yearNum = Number(yearRaw);
          const hasYear = yearRaw !== null && yearRaw !== undefined && yearRaw !== "" && Number.isFinite(yearNum);
          const monthVal = worldClock.month ?? wt.month;
          const dayRaw = wt.day;
          const dayNum = Number(dayRaw);
          const hasDay = dayRaw !== null && dayRaw !== undefined && dayRaw !== "" && Number.isFinite(dayNum) && dayNum > 0;
          const rawWeekdayStr = typeof worldClock.weekday === "string" ? worldClock.weekday.trim() : "";

          const rawEra = String(worldClock.era || worldClock.dateTheme || cfg.dateTheme || "").trim().toUpperCase();
          const eraCode = KNOWN_ERA_CODES.has(rawEra) ? rawEra : "";
          const calLocale = getActiveCalendarLocale();
          const monthText = formatLocalizedMonth(monthVal, wt, eraCode, calLocale);
          const weekdayStr = formatLocalizedWeekday(rawWeekdayStr, wt, eraCode, calLocale);

          if (monthText && hasDay) {
            const parts = [];
            if (hasYear) {
              parts.push(eraCode
                ? `${Math.trunc(yearNum)} ${eraCode}`
                : localize("NYAHR_UI.TimeTracker.YearFormat", "Year {year}", { year: Math.trunc(yearNum) }));
            }
            const dayText = localize("NYAHR_UI.TimeTracker.DayOfMonthFormat", "{day}", { day: Math.trunc(dayNum) });
            const needsSpace = monthText && /[A-Za-z0-9]$/.test(monthText);
            parts.push(`${monthText}${needsSpace ? " " : ""}${dayText}`);
            if (weekdayStr) parts.push(weekdayStr);
            dateStr = parts.join(" · ");
          } else if (
            typeof worldClock.dateAsString === "string" &&
            worldClock.dateAsString.trim() &&
            (calLocale.isZh || !CJK_CHAR_RE.test(worldClock.dateAsString))
          ) {
            dateStr = worldClock.dateAsString.trim();
          } else if (
            typeof worldClock.date === "string" &&
            worldClock.date.trim() &&
            (calLocale.isZh || !CJK_CHAR_RE.test(worldClock.date))
          ) {
            dateStr = worldClock.date.trim();
          } else if (hasYear) {
            dateStr = eraCode
              ? `${Math.trunc(yearNum)} ${eraCode}`
              : localize("NYAHR_UI.TimeTracker.YearFormat", "Year {year}", { year: Math.trunc(yearNum) });
          }
        }
      }
    } catch {
      usedWorldClock = false;
    }
  }

  if (!usedWorldClock) {
    const rawTotal = Number(worldTimeSec);
    const totalSec = Number.isFinite(rawTotal) ? Math.trunc(rawTotal) : 0;
    const daySec = ((totalSec % 86400) + 86400) % 86400;
    hour = Math.floor(daySec / 3600);
    minute = Math.floor((daySec % 3600) / 60);
    second = daySec % 60;
    const dayIndex = Math.floor(totalSec / 86400) + 1;
    dateStr = localize("NYAHR_UI.TimeTracker.DayNumber", "Day {day}", { day: dayIndex });
  }

  const timeStr = formatClockDisplay(hour, minute, timeConvention);
  const phase = getTimeOfDayPhase(hour, dawnHour, duskHour);

  return {
    hour,
    minute,
    second,
    timeStr,
    dateStr,
    phase,
    dawnHour,
    dawnMinute,
    duskHour,
    duskMinute
  };
}

function readClockSnapshot() {
  const g = globalThis.game;
  const cfg = getWorldClockConfig();
  return formatWorldClockSnapshot({
    worldClock: g?.pf2e?.worldClock || null,
    worldTimeSec: g?.time?.worldTime ?? 0,
    config: cfg
  });
}

function measurePillSize(el) {
  const rect = el?.getBoundingClientRect?.();
  const w = rect && rect.width > 40 ? Math.ceil(rect.width) : 280;
  const h = rect && rect.height > 20 ? Math.ceil(rect.height) : 44;
  return { w, h };
}

function detectSidebarExpanded(doc, collapsedHint = null) {
  if (collapsedHint !== null) return !collapsedHint;
  const sidebar = doc?.querySelector?.("#sidebar");
  if (sidebar?.classList?.contains?.("collapsed")) return false;
  if (typeof globalThis.ui?.sidebar?.expanded === "boolean") {
    return globalThis.ui.sidebar.expanded;
  }
  if (sidebar?.classList?.contains?.("expanded")) return true;
  return false;
}

export function applySavedOrDefaultPosition(el, collapsedHint = null) {
  if (!el) return;
  const doc = el.ownerDocument || globalThis.document;
  const vw = globalThis.window?.innerWidth || 1920;
  const vh = globalThis.window?.innerHeight || 1080;
  const { w: pillW, h: pillH } = measurePillSize(el);
  const saved = readStorageJson(POS_STORAGE_KEY);

  if (saved && Number.isFinite(Number(saved.left)) && Number.isFinite(Number(saved.top))) {
    const maxLeft = Math.max(8, vw - pillW - 8);
    const maxTop = Math.max(8, vh - pillH - 8);
    const left = Math.max(8, Math.min(maxLeft, Number(saved.left)));
    const top = Math.max(8, Math.min(maxTop, Number(saved.top)));
    el.style.left = `${Math.round(left)}px`;
    el.style.top = `${Math.round(top)}px`;
    el.style.right = "auto";
    return;
  }

  // Default: sleek top-right dock clearing #sidebar, #sidebar-content, and #effects-panel
  const isSidebarExpanded = detectSidebarExpanded(doc, collapsedHint);
  const sidebar = doc?.querySelector?.("#sidebar");
  const sidebarTabs = doc?.querySelector?.("#sidebar-tabs");
  const sidebarContent = doc?.querySelector?.("#sidebar-content");

  let occupiedRight = 0;
  const measureRightEdge = (node) => {
    const r = node?.getBoundingClientRect?.();
    if (!r || r.width <= 0 || r.height <= 0) return;
    if (vw > 0 && r.left < vw) {
      occupiedRight = Math.max(occupiedRight, vw - r.left);
    }
    occupiedRight = Math.max(occupiedRight, r.width);
  };

  if (isSidebarExpanded) {
    measureRightEdge(sidebar);
    measureRightEdge(sidebarTabs);
    measureRightEdge(sidebarContent);
    if (occupiedRight < 100) occupiedRight = 352;
  } else {
    measureRightEdge(sidebarTabs);
    const sRect = sidebar?.getBoundingClientRect?.();
    if (sRect && sRect.width > 0 && sRect.width <= 84) {
      measureRightEdge(sidebar);
    }
    occupiedRight = occupiedRight > 0 ? Math.min(72, occupiedRight) : 48;
  }

  // Measure PF2e's top-right #effects-panel and its active .effect-item icons
  const effectsPanel = doc?.querySelector?.("#effects-panel");
  if (effectsPanel) {
    let hasVisibleEffects = false;
    const items = effectsPanel.querySelectorAll?.(".effect-item, .icon") || [];
    for (const item of items) {
      const ir = item.getBoundingClientRect?.();
      if (ir && ir.width > 12 && ir.height > 12 && ir.top < 260) {
        hasVisibleEffects = true;
        measureRightEdge(item);
      }
    }
    if (hasVisibleEffects) {
      measureRightEdge(effectsPanel);
    }
  }

  const rightPx = Math.min(
    Math.max(60, Math.ceil(occupiedRight) + 16),
    Math.max(60, vw - pillW - 12)
  );
  const topOffset = 12;

  if (el?.classList?.contains?.("is-chat-docked")) return;
  el.style.left = "auto";
  el.style.right = `${Math.round(rightPx)}px`;
  el.style.top = `${Math.min(Math.max(12, topOffset), Math.max(12, vh - pillH - 12))}px`;
}

function clearPendingRepositions() {
  if (repositionRaf1 !== null && typeof globalThis.cancelAnimationFrame === "function") {
    globalThis.cancelAnimationFrame(repositionRaf1);
  }
  if (repositionRaf2 !== null && typeof globalThis.cancelAnimationFrame === "function") {
    globalThis.cancelAnimationFrame(repositionRaf2);
  }
  repositionRaf1 = null;
  repositionRaf2 = null;
}

function scheduleDefaultReposition(collapsedHint = null) {
  if (!rootEl || !rootEl.isConnected || rootEl.classList.contains("is-chat-docked")) return;
  if (readStorageJson(POS_STORAGE_KEY)) return;

  const raf = globalThis.requestAnimationFrame;
  if (typeof raf !== "function") {
    applySavedOrDefaultPosition(rootEl, collapsedHint);
    return;
  }

  clearPendingRepositions();
  // Two-frame settle guarantees clean layout measurement after sidebar transitions
  repositionRaf1 = raf(() => {
    repositionRaf1 = null;
    if (!rootEl || !rootEl.isConnected || readStorageJson(POS_STORAGE_KEY)) return;
    applySavedOrDefaultPosition(rootEl, collapsedHint);
    repositionRaf2 = raf(() => {
      repositionRaf2 = null;
      if (!rootEl || !rootEl.isConnected || readStorageJson(POS_STORAGE_KEY)) return;
      applySavedOrDefaultPosition(rootEl, collapsedHint);
    });
  });
}

function attachSidebarTransitionListener(doc = globalThis.document) {
  if (sidebarTransitionEl && sidebarTransitionEl.isConnected) return;
  if (sidebarTransitionEl && sidebarTransitionHandler) {
    sidebarTransitionEl.removeEventListener("transitionend", sidebarTransitionHandler);
    sidebarTransitionEl = null;
  }
  const sidebar = doc?.querySelector?.("#sidebar");
  if (!sidebar) return;
  sidebarTransitionEl = sidebar;
  sidebarTransitionHandler = () => scheduleDefaultReposition();
  sidebar.addEventListener("transitionend", sidebarTransitionHandler, { passive: true });
}

function bindDragBehavior(el, gripEl) {
  if (!el || !gripEl) return;
  let activePointerId = null;
  let moved = false;
  let startX = 0;
  let startY = 0;
  let origLeft = 0;
  let origTop = 0;

  gripEl.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0 || activePointerId !== null) return;
    ev.preventDefault();
    ev.stopPropagation();
    const rect = el.getBoundingClientRect();
    activePointerId = ev.pointerId;
    moved = false;
    startX = ev.clientX;
    startY = ev.clientY;
    origLeft = rect.left;
    origTop = rect.top;
    try {
      gripEl.setPointerCapture?.(ev.pointerId);
    } catch {
      /* ignore capture errors */
    }
  });

  gripEl.addEventListener("pointermove", (ev) => {
    if (activePointerId === null || ev.pointerId !== activePointerId) return;
    const dx = ev.clientX - startX;
    const dy = ev.clientY - startY;
    if (!moved) {
      if (Math.abs(dx) < DRAG_THRESHOLD_PX && Math.abs(dy) < DRAG_THRESHOLD_PX) return;
      moved = true;
      el.classList.add("is-dragging");
    }
    const vw = globalThis.window?.innerWidth || 1920;
    const vh = globalThis.window?.innerHeight || 1080;
    const rect = el.getBoundingClientRect();
    const nextLeft = Math.max(8, Math.min(vw - rect.width - 8, origLeft + dx));
    const nextTop = Math.max(8, Math.min(vh - rect.height - 8, origTop + dy));
    el.style.left = `${Math.round(nextLeft)}px`;
    el.style.top = `${Math.round(nextTop)}px`;
    el.style.right = "auto";
  });

  const endDrag = (ev) => {
    if (activePointerId === null) return;
    if (ev && ev.pointerId !== undefined && ev.pointerId !== activePointerId) return;
    const releasedId = activePointerId;
    const didMove = moved;
    activePointerId = null;
    moved = false;
    el.classList.remove("is-dragging");
    try {
      if (gripEl.hasPointerCapture?.(releasedId)) {
        gripEl.releasePointerCapture(releasedId);
      }
    } catch {
      /* ignore capture release errors */
    }
    if (didMove) {
      const rect = el.getBoundingClientRect();
      writeStorageJson(POS_STORAGE_KEY, { left: Math.round(rect.left), top: Math.round(rect.top) });
    }
  };

  gripEl.addEventListener("pointerup", endDrag);
  gripEl.addEventListener("pointercancel", endDrag);
  gripEl.addEventListener("lostpointercapture", endDrag);

  gripEl.addEventListener("dblclick", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    writeStorageJson(POS_STORAGE_KEY, null);
    applySavedOrDefaultPosition(el);
    playUiSound(SOUND_KINDS.CLICK);
  });
}

function syncActionButtonsState(el = rootEl) {
  if (!el) return;
  const isGM = Boolean(globalThis.game?.user?.isGM);
  const disable = !isGM || advancing;
  el.classList.toggle("is-advancing", advancing);
  const btns = el.querySelectorAll?.(".nyahr-hud-time__btn") || [];
  for (const btn of btns) {
    btn.disabled = disable;
  }
}

export async function advanceWorldTime(deltaSec) {
  if (advancing || !globalThis.game?.user?.isGM) return false;
  if (typeof globalThis.game?.time?.advance !== "function") return false;
  const rawDelta = Number(deltaSec);
  const delta = Number.isFinite(rawDelta) ? Math.trunc(rawDelta) : 0;
  if (delta === 0) return false;

  advancing = true;
  syncActionButtonsState();
  try {
    playUiSound(SOUND_KINDS.CLICK);
    await globalThis.game.time.advance(delta);
    return true;
  } catch (err) {
    console.warn("[nyahr-tactical-ui] Failed to advance world time", err);
    return false;
  } finally {
    advancing = false;
    syncActionButtonsState();
    if (rootEl) renderTimeTracker();
  }
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function ensureElement() {
  const doc = globalThis.document;
  if (!doc?.body) return null;
  if (rootEl && rootEl.isConnected) return rootEl;

  const existing = doc.getElementById(ROOT_ID);
  if (existing) existing.remove();

  const el = doc.createElement("aside");
  el.id = ROOT_ID;
  el.className = "nyahr-hud-time";
  el.setAttribute("aria-label", localize("NYAHR_UI.TimeTracker.AriaLabel", "World Clock"));

  el.innerHTML = `
    <div class="nyahr-hud-time__main">
      <button type="button" class="nyahr-hud-time__grip" title="${escapeHtml(localize("NYAHR_UI.TimeTracker.DragHint", "Drag to move; double-click to reset position"))}" aria-label="${escapeHtml(localize("NYAHR_UI.TimeTracker.DragAria", "Move clock"))}">
        <i class="fa-solid fa-grip-vertical" aria-hidden="true"></i>
      </button>
      <button type="button" class="nyahr-hud-time__readout" title="${escapeHtml(localize("NYAHR_UI.TimeTracker.OpenClock", "Open PF2e world clock"))}">
        <span class="nyahr-hud-time__phase-icon"><i class="fa-solid fa-sun" aria-hidden="true"></i></span>
        <span class="nyahr-hud-time__clock">12:00</span>
        <span class="nyahr-hud-time__date"></span>
      </button>
      <button type="button" class="nyahr-hud-time__toggle" title="${escapeHtml(localize("NYAHR_UI.TimeTracker.ToggleControls", "Toggle GM time controls"))}" aria-label="${escapeHtml(localize("NYAHR_UI.TimeTracker.ToggleControls", "Toggle GM time controls"))}">
        <i class="fa-solid fa-chevron-down" aria-hidden="true"></i>
      </button>
    </div>
    <div class="nyahr-hud-time__drawer" hidden>
      <div class="nyahr-hud-time__steps"></div>
      <div class="nyahr-hud-time__jumps"></div>
    </div>
  `;

  const grip = el.querySelector(".nyahr-hud-time__grip");
  bindDragBehavior(el, grip);

  el.querySelector(".nyahr-hud-time__readout")?.addEventListener("click", () => {
    const cfg = getWorldClockConfig();
    if (!globalThis.game?.user?.isGM && cfg.playersCanView === false) return;
    playUiSound(SOUND_KINDS.CLICK);
    try {
      const wc = globalThis.game?.pf2e?.worldClock;
      if (typeof wc?.render === "function") wc.render(true);
    } catch {
      /* ignore if worldClock unavailable */
    }
  });

  el.querySelector(".nyahr-hud-time__toggle")?.addEventListener("click", () => {
    if (!globalThis.game?.user?.isGM) return;
    controlsExpanded = !controlsExpanded;
    writeStorageJson(EXPAND_STORAGE_KEY, controlsExpanded);
    playUiSound(SOUND_KINDS.TAB);
    renderTimeTracker();
    applySavedOrDefaultPosition(el);
  });

  const stepsWrap = el.querySelector(".nyahr-hud-time__steps");
  for (const step of QUICK_STEPS) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "nyahr-hud-time__btn";
    btn.textContent = localize(step.labelKey, step.label);
    btn.title = localize(step.titleKey, step.title);
    btn.addEventListener("click", () => {
      if (advancing || !globalThis.game?.user?.isGM) return;
      advanceWorldTime(step.delta);
    });
    stepsWrap.appendChild(btn);
  }

  const jumpsWrap = el.querySelector(".nyahr-hud-time__jumps");
  const jumpSpecs = [
    { id: "dawn", label: localize("NYAHR_UI.TimeTracker.Dawn", "Dawn"), icon: "fa-solid fa-sun", getTarget: (s) => [s.dawnHour, s.dawnMinute] },
    { id: "noon", label: localize("NYAHR_UI.TimeTracker.Noon", "Noon"), icon: "fa-solid fa-sun", getTarget: () => [12, 0] },
    { id: "dusk", label: localize("NYAHR_UI.TimeTracker.Dusk", "Dusk"), icon: "fa-solid fa-cloud-sun", getTarget: (s) => [s.duskHour, s.duskMinute] },
    { id: "midnight", label: localize("NYAHR_UI.TimeTracker.Midnight", "Midnight"), icon: "fa-solid fa-moon", getTarget: () => [0, 0] }
  ];
  for (const jump of jumpSpecs) {
    const btn = doc.createElement("button");
    btn.type = "button";
    btn.className = "nyahr-hud-time__btn nyahr-hud-time__btn--jump";
    btn.title = localize("NYAHR_UI.TimeTracker.JumpTo", "Advance to next {target}", { target: jump.label });
    btn.innerHTML = `<i class="${jump.icon}" aria-hidden="true"></i><span>${jump.label}</span>`;
    btn.addEventListener("click", () => {
      if (advancing || !globalThis.game?.user?.isGM) return;
      const snap = readClockSnapshot();
      const [th, tm] = jump.getTarget(snap);
      const delta = computeNextTimeOfDayDeltaSec({
        currentHour: snap.hour,
        currentMinute: snap.minute,
        currentSecond: snap.second,
        targetHour: th,
        targetMinute: tm
      });
      advanceWorldTime(delta);
    });
    jumpsWrap.appendChild(btn);
  }

  doc.body.appendChild(el);
  rootEl = el;
  applySavedOrDefaultPosition(el);
  return el;
}

export function renderTimeTracker(state = getUiState()) {
  if (!shouldShowTimeTracker(state)) {
    clearPendingRepositions();
    if (settleTimerId !== null && typeof globalThis.clearTimeout === "function") {
      globalThis.clearTimeout(settleTimerId);
      settleTimerId = null;
    }
    if (rootEl) {
      rootEl.remove();
      rootEl = null;
    }
    pruneChatTacticalDock(globalThis.document);
    return false;
  }

  const el = ensureElement();
  if (!el) return false;

  const doc = el.ownerDocument || globalThis.document;
  const chatDock = ensureChatTacticalDock(state, doc);
  if (chatDock?.clockSlot) {
    el.classList.add("is-chat-docked");
    el.style.left = "";
    el.style.top = "";
    el.style.right = "";
    el.style.bottom = "";
    if (el.parentElement !== chatDock.clockSlot) {
      chatDock.clockSlot.appendChild(el);
    }
  } else {
    el.classList.remove("is-chat-docked");
    if (doc?.body && el.parentElement !== doc.body) {
      doc.body.appendChild(el);
    }
  }
  pruneChatTacticalDock(doc);

  const isGM = Boolean(globalThis.game?.user?.isGM);
  const snap = readClockSnapshot();

  el.dataset.phase = snap.phase.id;
  el.classList.toggle("is-gm", isGM);
  el.classList.toggle("is-expanded", isGM && controlsExpanded);

  const iconEl = el.querySelector(".nyahr-hud-time__phase-icon i");
  if (iconEl) iconEl.className = snap.phase.fallbackIcon;

  const clockEl = el.querySelector(".nyahr-hud-time__clock");
  if (clockEl) clockEl.textContent = snap.timeStr;

  const dateEl = el.querySelector(".nyahr-hud-time__date");
  if (dateEl) dateEl.textContent = snap.dateStr;

  const toggleBtn = el.querySelector(".nyahr-hud-time__toggle");
  if (toggleBtn) toggleBtn.hidden = !isGM;

  const drawer = el.querySelector(".nyahr-hud-time__drawer");
  if (drawer) drawer.hidden = !(isGM && controlsExpanded);

  syncActionButtonsState(el);
  return true;
}

export function syncTimeTracker(state = getUiState()) {
  const shown = renderTimeTracker(state);
  if (shown && rootEl && !rootEl.classList.contains("is-chat-docked")) {
    attachSidebarTransitionListener(rootEl.ownerDocument);
    applySavedOrDefaultPosition(rootEl);
    scheduleDefaultReposition();
  }
  return shown;
}

export function installTimeTracker() {
  if (installed) {
    syncTimeTracker();
    return;
  }
  installed = true;

  const savedExpanded = readStorageJson(EXPAND_STORAGE_KEY);
  controlsExpanded = savedExpanded === true;

  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("updateWorldTime", () => renderTimeTracker());
    const onExternalSettingDelta = (keyOrDoc) => {
      const key = String(typeof keyOrDoc === "string" ? keyOrDoc : keyOrDoc?.key || "");
      if (key.startsWith("pf2e.worldClock") || key.startsWith("pf2e-hud.")) {
        if (key.startsWith("pf2e.worldClock")) invalidateWorldClockConfigCache();
        if (key.startsWith("pf2e-hud.")) invalidatePf2eHudYieldCache();
        syncTimeTracker();
      }
    };
    H.on("updateSetting", onExternalSettingDelta);
    H.on("clientSettingChanged", onExternalSettingDelta);
    H.on("collapseSidebar", (_sidebar, collapsed) => {
      if (rootEl && !readStorageJson(POS_STORAGE_KEY)) {
        const isCollapsed = Boolean(collapsed);
        applySavedOrDefaultPosition(rootEl, isCollapsed);
        scheduleDefaultReposition(isCollapsed);
      }
    });
    H.on("renderEffectsPanel", () => {
      scheduleDefaultReposition();
    });
    H.on("controlToken", () => {
      scheduleDefaultReposition();
    });
    H.on("canvasReady", () => {
      syncTimeTracker();
    });
    H.on("nyahrUi.themeChanged", () => {
      scheduleDefaultReposition();
    });
  }

  if (typeof globalThis.window?.addEventListener === "function") {
    resizeHandler = () => {
      if (rootEl && !rootEl.classList.contains("is-chat-docked")) applySavedOrDefaultPosition(rootEl);
    };
    globalThis.window.addEventListener("resize", resizeHandler, { passive: true });
  }

  syncTimeTracker();

  // Single one-shot post-startup settle pass (zero idle timers)
  if (typeof globalThis.setTimeout === "function") {
    settleTimerId = globalThis.setTimeout(() => {
      settleTimerId = null;
      if (!rootEl || !rootEl.isConnected || rootEl.classList.contains("is-chat-docked")) return;
      attachSidebarTransitionListener(rootEl.ownerDocument);
      applySavedOrDefaultPosition(rootEl);
    }, 520);
  }
}

export function getTimeTrackerStats() {
  const state = getUiState();
  return {
    installed,
    mounted: Boolean(rootEl && rootEl.isConnected),
    advancing,
    yieldedToPf2eHud: shouldYieldToPf2eHud("time", { forceOverride: state.hudOverridePf2eHud }),
    expanded: Boolean(globalThis.game?.user?.isGM && controlsExpanded)
  };
}
