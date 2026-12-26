/**
 * NYAHR Tactical UI — Client Settings & Deterministic Body Class Controller
 */

import {
  MODULE_ID,
  SETTINGS,
  ACCENT_PRESETS,
  DEFAULT_THEME,
  MOTION_MODES,
  BODY_CLASSES,
  ALL_ACCENT_CLASSES,
  ALL_MOTION_CLASSES
} from "./constants.js";
import { getPaletteById } from "./theme-palette.js";

export const DEFAULTS = Object.freeze({
  [SETTINGS.ENABLED]: true,
  [SETTINGS.ACCENT_PRESET]: DEFAULT_THEME,
  [SETTINGS.MOTION_QUALITY]: MOTION_MODES.FULL,
  [SETTINGS.ENABLE_AUDIO]: true,
  [SETTINGS.AUDIO_VOLUME]: 0.55,
  [SETTINGS.ENABLE_HOVER_TICK]: false,
  [SETTINGS.CUSTOM_LOGO]: true,
  [SETTINGS.CUSTOM_PAUSE]: true,
  [SETTINGS.GRID_BACKDROP]: true,
  [SETTINGS.CONSOLIDATE_CONTROLS]: true,
  [SETTINGS.SYNC_SIBLING_THEMES]: true,
  [SETTINGS.HUD_TIME_ENABLED]: true,
  [SETTINGS.HUD_DISTANCE_ENABLED]: true,
  [SETTINGS.HUD_HEALTH_ENABLED]: true,
  [SETTINGS.HUD_OVERRIDE_PF2E_HUD]: false,
  [SETTINGS.XCOM_TARGET_ENABLED]: true,
  [SETTINGS.XCOM_HIDE_EXACT_ODDS]: true,
  [SETTINGS.XCOM_FUZZY_BAND_WIDTH]: 40,
  [SETTINGS.XCOM_ANTI_REVERSE_JITTER]: true,
  [SETTINGS.XCOM_GM_SEE_EXACT]: true,
  [SETTINGS.SHEET_SKILL_COUNTER_ENABLED]: true,
  [SETTINGS.DOCK_WIDGETS_TO_CHAT]: true,
  [SETTINGS.HUD_CLOCKS_ENABLED]: true,
  [SETTINGS.HUD_CLOCKS_DATA]: {},
  [SETTINGS.CHAT_LEFT_POPOUT]: true,
  [SETTINGS.CHAT_LEFT_POPOUT_SEC]: 8,
  [SETTINGS.AUTO_HIDE_CHROME]: true,
  [SETTINGS.AUTO_HIDE_DELAY_MS]: 2600,
  [SETTINGS.BOSS_BAR_ENABLED]: true,
  [SETTINGS.BOSS_BAR_DEFAULT_COLOR]: "purple",
  [SETTINGS.BOSS_BAR_PLAYER_HP_MODE]: "percent",
  [SETTINGS.BOSS_BAR_SHOW_BUFFS]: true,
  [SETTINGS.BOSS_BAR_OVERRIDE_LEGACY]: false,
  [SETTINGS.BOSS_BAR_DATA]: {}
});

let boundSettingsObj = null;
let boundSettingsGet = null;
let boundSettingsRegistry = null;
let boundRegistrySize = -1;
const settingValueCache = new Map();
let cachedUiState = null;
let lastReadHadError = false;
let cacheHits = 0;
let cacheMisses = 0;
let stateHits = 0;
let stateMisses = 0;
let cacheInvalidations = 0;
const boundHooks = new WeakSet();

function syncCacheBinding(g) {
  const settingsObj = g?.settings || null;
  const getFn = typeof settingsObj?.get === "function" ? settingsObj.get : null;
  const registry = settingsObj?.settings || null;
  const regSize = typeof registry?.size === "number" ? registry.size : -1;
  if (
    settingsObj !== boundSettingsObj ||
    getFn !== boundSettingsGet ||
    registry !== boundSettingsRegistry ||
    regSize !== boundRegistrySize
  ) {
    settingValueCache.clear();
    cachedUiState = null;
    boundSettingsObj = settingsObj;
    boundSettingsGet = getFn;
    boundSettingsRegistry = registry;
    boundRegistrySize = regSize;
  }
}

/**
 * Explicitly invalidate cached settings (single key or all keys) and the derived UI state snapshot.
 */
export function invalidateUiSettingsCache(key = null) {
  cacheInvalidations += 1;
  cachedUiState = null;
  if (key !== null && key !== undefined) {
    settingValueCache.delete(String(key));
  } else {
    settingValueCache.clear();
  }
}

export function getUiSettingsCacheEpoch() {
  return cacheInvalidations;
}

export function getUiSettingsCacheStats() {
  return {
    hits: cacheHits,
    misses: cacheMisses,
    stateHits,
    stateMisses,
    invalidations: cacheInvalidations,
    cachedKeys: settingValueCache.size,
    stateCached: Boolean(cachedUiState)
  };
}

export function readSetting(key) {
  const g = globalThis.game;
  syncCacheBinding(g);

  if (settingValueCache.has(key)) {
    cacheHits += 1;
    return settingValueCache.get(key);
  }

  try {
    if (boundSettingsGet && boundSettingsRegistry?.has?.(`${MODULE_ID}.${key}`)) {
      const value = boundSettingsGet.call(boundSettingsObj, MODULE_ID, key);
      settingValueCache.set(key, value);
      cacheMisses += 1;
      return value;
    }
  } catch {
    /* fallback to defaults before registration or on transient read failure */
    lastReadHadError = true;
  }
  return DEFAULTS[key];
}

export async function writeSetting(key, value) {
  const g = globalThis.game;
  if (!g?.settings?.set) return false;
  if (!g.settings.settings?.has?.(`${MODULE_ID}.${key}`)) return false;
  try {
    await g.settings.set(MODULE_ID, key, value);
  } finally {
    invalidateUiSettingsCache(key);
  }
  return true;
}

export function getUiState() {
  const g = globalThis.game;
  syncCacheBinding(g);

  if (cachedUiState) {
    stateHits += 1;
    return cachedUiState;
  }

  lastReadHadError = false;
  const accentRaw = String(readSetting(SETTINGS.ACCENT_PRESET) || DEFAULT_THEME);
  const accent = Object.values(ACCENT_PRESETS).includes(accentRaw)
    ? accentRaw
    : DEFAULT_THEME;

  const motionRaw = String(readSetting(SETTINGS.MOTION_QUALITY) || MOTION_MODES.FULL);
  const motion = Object.values(MOTION_MODES).includes(motionRaw)
    ? motionRaw
    : MOTION_MODES.FULL;

  const rawVol = Number(readSetting(SETTINGS.AUDIO_VOLUME));
  const audioVolume = Number.isFinite(rawVol) ? Math.min(1, Math.max(0, rawVol)) : DEFAULTS[SETTINGS.AUDIO_VOLUME];

  const rawFuzzyWidth = Number(readSetting(SETTINGS.XCOM_FUZZY_BAND_WIDTH));
  const xcomFuzzyBandWidth = Number.isFinite(rawFuzzyWidth)
    ? Math.max(10, Math.min(80, Math.round(rawFuzzyWidth / 5) * 5))
    : DEFAULTS[SETTINGS.XCOM_FUZZY_BAND_WIDTH];

  const rawHideDelay = Number(readSetting(SETTINGS.AUTO_HIDE_DELAY_MS));
  const autoHideDelayMs = Number.isFinite(rawHideDelay)
    ? Math.max(600, Math.min(6000, Math.round(rawHideDelay / 200) * 200))
    : DEFAULTS[SETTINGS.AUTO_HIDE_DELAY_MS];

  const rawPopoutSec = Number(readSetting(SETTINGS.CHAT_LEFT_POPOUT_SEC));
  const chatLeftPopoutSec = Number.isFinite(rawPopoutSec)
    ? Math.max(3, Math.min(20, Math.round(rawPopoutSec)))
    : DEFAULTS[SETTINGS.CHAT_LEFT_POPOUT_SEC];

  const rawBossColor = String(readSetting(SETTINGS.BOSS_BAR_DEFAULT_COLOR) || "purple").toLowerCase();
  const bossBarDefaultColor = ["blue", "yellow", "red", "purple"].includes(rawBossColor) ? rawBossColor : "purple";

  const rawBossHpMode = String(readSetting(SETTINGS.BOSS_BAR_PLAYER_HP_MODE) || "percent").toLowerCase();
  const bossBarPlayerHpMode = ["exact", "percent", "hidden"].includes(rawBossHpMode) ? rawBossHpMode : "percent";

  const nextState = Object.freeze({
    enabled: readSetting(SETTINGS.ENABLED) !== false,
    accent,
    isLight: false,
    motion,
    enableAudio: readSetting(SETTINGS.ENABLE_AUDIO) !== false,
    audioVolume,
    enableHoverTick: readSetting(SETTINGS.ENABLE_HOVER_TICK) === true,
    customLogo: readSetting(SETTINGS.CUSTOM_LOGO) !== false,
    customPause: readSetting(SETTINGS.CUSTOM_PAUSE) !== false,
    gridBackdrop: readSetting(SETTINGS.GRID_BACKDROP) !== false,
    consolidateControls: readSetting(SETTINGS.CONSOLIDATE_CONTROLS) !== false,
    syncSiblingThemes: readSetting(SETTINGS.SYNC_SIBLING_THEMES) !== false,
    hudTimeEnabled: readSetting(SETTINGS.HUD_TIME_ENABLED) !== false,
    hudDistanceEnabled: readSetting(SETTINGS.HUD_DISTANCE_ENABLED) !== false,
    hudHealthEnabled: readSetting(SETTINGS.HUD_HEALTH_ENABLED) !== false,
    hudOverridePf2eHud: readSetting(SETTINGS.HUD_OVERRIDE_PF2E_HUD) === true,
    xcomTargetEnabled: readSetting(SETTINGS.XCOM_TARGET_ENABLED) !== false,
    xcomHideExactOdds: readSetting(SETTINGS.XCOM_HIDE_EXACT_ODDS) !== false,
    xcomFuzzyBandWidth,
    xcomAntiReverseJitter: readSetting(SETTINGS.XCOM_ANTI_REVERSE_JITTER) !== false,
    xcomGmSeeExact: readSetting(SETTINGS.XCOM_GM_SEE_EXACT) !== false,
    sheetSkillCounterEnabled: readSetting(SETTINGS.SHEET_SKILL_COUNTER_ENABLED) !== false,
    dockWidgetsToChat: readSetting(SETTINGS.DOCK_WIDGETS_TO_CHAT) !== false,
    hudClocksEnabled: readSetting(SETTINGS.HUD_CLOCKS_ENABLED) !== false,
    chatLeftPopout: readSetting(SETTINGS.CHAT_LEFT_POPOUT) !== false,
    chatLeftPopoutSec,
    autoHideChrome: readSetting(SETTINGS.AUTO_HIDE_CHROME) !== false,
    autoHideDelayMs,
    bossBarEnabled: readSetting(SETTINGS.BOSS_BAR_ENABLED) !== false,
    bossBarDefaultColor,
    bossBarPlayerHpMode,
    bossBarShowBuffs: readSetting(SETTINGS.BOSS_BAR_SHOW_BUFFS) !== false,
    bossBarOverrideLegacy: readSetting(SETTINGS.BOSS_BAR_OVERRIDE_LEGACY) === true
  });
  if (!lastReadHadError) {
    cachedUiState = nextState;
  }
  stateMisses += 1;
  return nextState;
}

/**
 * Pure helper computing the exact set of body classes for a given UI state.
 * @param {ReturnType<typeof getUiState>} state
 * @returns {string[]}
 */
export function computeBodyClasses(state) {
  if (!state || !state.enabled) return [];
  const rawAccent = state.accent || DEFAULT_THEME;
  const accentId = Object.values(ACCENT_PRESETS).includes(rawAccent) ? rawAccent : DEFAULT_THEME;
  const classes = [
    BODY_CLASSES.ACTIVE,
    `${BODY_CLASSES.ACCENT_PREFIX}${accentId}`,
    `${BODY_CLASSES.MOTION_PREFIX}${state.motion || MOTION_MODES.FULL}`,
    BODY_CLASSES.TONE_DARK
  ];
  if (state.customLogo) classes.push(BODY_CLASSES.CUSTOM_LOGO);
  if (state.customPause) classes.push(BODY_CLASSES.CUSTOM_PAUSE);
  if (state.gridBackdrop) classes.push(BODY_CLASSES.GRID);
  if (state.syncSiblingThemes !== false) classes.push(BODY_CLASSES.SYNC_SIBLINGS);
  return classes;
}

const MANAGED_CLASSES = Object.freeze([
  BODY_CLASSES.ACTIVE,
  BODY_CLASSES.CUSTOM_LOGO,
  BODY_CLASSES.CUSTOM_PAUSE,
  BODY_CLASSES.GRID,
  BODY_CLASSES.SYNC_SIBLINGS,
  BODY_CLASSES.TONE_DARK,
  ...ALL_ACCENT_CLASSES,
  ...ALL_MOTION_CLASSES
]);

/**
 * Apply or remove managed NYAHR UI classes and data-nyahr-theme / data-nyahr-tone on document.body cleanly.
 */
export function applyBodyClasses(doc = globalThis.document, state = getUiState()) {
  const body = doc?.body;
  if (!body?.classList) return [];
  for (const cls of MANAGED_CLASSES) {
    body.classList.remove(cls);
  }
  const active = computeBodyClasses(state);
  for (const cls of active) {
    body.classList.add(cls);
  }
  if (body.dataset) {
    if (state?.enabled) {
      const rawAccent = state.accent || DEFAULT_THEME;
      const accentId = Object.values(ACCENT_PRESETS).includes(rawAccent) ? rawAccent : DEFAULT_THEME;
      body.dataset.nyahrTheme = accentId;
      body.dataset.nyahrTone = "dark";
    } else {
      delete body.dataset.nyahrTheme;
      delete body.dataset.nyahrTone;
    }
  }
  return active;
}

/**
 * Build the active theme palette payload for ecosystem sibling modules and Hooks.
 */
export function getActiveThemePalette(state = getUiState()) {
  const palette = getPaletteById(state?.accent);
  return Object.freeze({
    ...palette,
    enabled: Boolean(state?.enabled),
    syncSiblingThemes: state?.syncSiblingThemes !== false
  });
}

const FALLBACK_APP_V2 = class FallbackSettingsMenuApp {
  constructor(options = {}) { this.options = options; this.rendered = false; }
  render() { this.rendered = true; return this; }
  close() { this.rendered = false; return Promise.resolve(this); }
};

let menuLauncherFn = null;

/**
 * Configure the callback invoked when the user clicks the Settings menu button.
 * Avoids circular imports between settings.js and UI panel modules.
 */
export function setSettingsMenuLauncher(fn) {
  menuLauncherFn = typeof fn === "function" ? fn : null;
}

function createSettingsMenuAppClass() {
  const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? FALLBACK_APP_V2;
  return class NyahrUiSettingsMenuApp extends Base {
    static DEFAULT_OPTIONS = {
      id: "nyahr-tactical-ui-settings-menu",
      classes: ["nyahr-ui-settings-menu-launcher"],
      tag: "div"
    };

    render(options) {
      if (typeof menuLauncherFn === "function") {
        return Promise.resolve(menuLauncherFn(options)).then(() => this);
      }
      import("./settings-panel-spec.js")
        .then((specMod) => specMod.openTacticalUiSettingsPanel(null, { gameRef: globalThis.game }))
        .catch((err) => console.warn(`[${MODULE_ID}] Failed to open settings panel`, err));
      return Promise.resolve(this);
    }
  };
}

/**
 * Register all Foundry VTT client and world settings for nyahr-tactical-ui.
 * @param {(state: ReturnType<typeof getUiState>) => void} onStateChange
 */
export function registerSettings(onStateChange) {
  const g = globalThis.game;
  if (!g?.settings?.register) return;

  invalidateUiSettingsCache();

  const H = globalThis.Hooks;
  if (H?.on && !boundHooks.has(H)) {
    boundHooks.add(H);
    const onSettingDelta = (keyOrDoc) => {
      const fullKey = String(typeof keyOrDoc === "string" ? keyOrDoc : keyOrDoc?.key || "");
      if (fullKey.startsWith(`${MODULE_ID}.`)) {
        invalidateUiSettingsCache(fullKey.slice(MODULE_ID.length + 1));
      }
    };
    H.on("updateSetting", onSettingDelta);
    H.on("clientSettingChanged", onSettingDelta);
  }

  const notify = () => {
    try {
      const state = getUiState();
      applyBodyClasses(globalThis.document, state);
      if (typeof onStateChange === "function") onStateChange(state);
      globalThis.Hooks?.callAll?.("nyahrUi.themeChanged", getActiveThemePalette(state));
    } catch (err) {
      console.warn(`[${MODULE_ID}] Failed to refresh UI state after setting change`, err);
    }
  };

  const reg = (key, spec) => {
    g.settings.register(MODULE_ID, key, {
      ...spec,
      onChange: () => {
        invalidateUiSettingsCache(key);
        notify();
      }
    });
  };

  reg(SETTINGS.ENABLED, {
    name: "NYAHR_UI.Settings.Enabled.Name",
    hint: "NYAHR_UI.Settings.Enabled.Hint",
    scope: "client",
    config: true,
    type: Boolean,
    default: DEFAULTS[SETTINGS.ENABLED]
  });

  reg(SETTINGS.ACCENT_PRESET, {
    name: "NYAHR_UI.Settings.AccentPreset.Name",
    hint: "NYAHR_UI.Settings.AccentPreset.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      [ACCENT_PRESETS.ARKENSTAR]: "NYAHR_UI.Settings.AccentPreset.Choices.arkenstar",
      [ACCENT_PRESETS.FIELD_OLIVE]: "NYAHR_UI.Settings.AccentPreset.Choices.field-olive",
      [ACCENT_PRESETS.CRIMSON_OPS]: "NYAHR_UI.Settings.AccentPreset.Choices.crimson-ops",
      [ACCENT_PRESETS.CYBER_NETRUNNER]: "NYAHR_UI.Settings.AccentPreset.Choices.cyber-netrunner",
      [ACCENT_PRESETS.BASTION_ABYSS]: "NYAHR_UI.Settings.AccentPreset.Choices.bastion-abyss",
      [ACCENT_PRESETS.ARCANE_ASTRAL]: "NYAHR_UI.Settings.AccentPreset.Choices.arcane-astral"
    },
    default: DEFAULTS[SETTINGS.ACCENT_PRESET]
  });

  reg(SETTINGS.MOTION_QUALITY, {
    name: "NYAHR_UI.Settings.MotionQuality.Name",
    hint: "NYAHR_UI.Settings.MotionQuality.Hint",
    scope: "client",
    config: true,
    type: String,
    choices: {
      [MOTION_MODES.FULL]: "NYAHR_UI.Settings.MotionQuality.Choices.full",
      [MOTION_MODES.LITE]: "NYAHR_UI.Settings.MotionQuality.Choices.lite",
      [MOTION_MODES.OFF]: "NYAHR_UI.Settings.MotionQuality.Choices.off"
    },
    default: DEFAULTS[SETTINGS.MOTION_QUALITY]
  });

  reg(SETTINGS.ENABLE_AUDIO, {
    name: "NYAHR_UI.Settings.EnableAudio.Name",
    hint: "NYAHR_UI.Settings.EnableAudio.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.ENABLE_AUDIO]
  });

  reg(SETTINGS.AUDIO_VOLUME, {
    name: "NYAHR_UI.Settings.AudioVolume.Name",
    hint: "NYAHR_UI.Settings.AudioVolume.Hint",
    scope: "client",
    config: false,
    type: Number,
    range: { min: 0, max: 1, step: 0.05 },
    default: DEFAULTS[SETTINGS.AUDIO_VOLUME]
  });

  reg(SETTINGS.ENABLE_HOVER_TICK, {
    name: "NYAHR_UI.Settings.EnableHoverTick.Name",
    hint: "NYAHR_UI.Settings.EnableHoverTick.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.ENABLE_HOVER_TICK]
  });

  reg(SETTINGS.CUSTOM_LOGO, {
    name: "NYAHR_UI.Settings.CustomLogo.Name",
    hint: "NYAHR_UI.Settings.CustomLogo.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.CUSTOM_LOGO]
  });

  reg(SETTINGS.CUSTOM_PAUSE, {
    name: "NYAHR_UI.Settings.CustomPause.Name",
    hint: "NYAHR_UI.Settings.CustomPause.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.CUSTOM_PAUSE]
  });

  reg(SETTINGS.GRID_BACKDROP, {
    name: "NYAHR_UI.Settings.GridBackdrop.Name",
    hint: "NYAHR_UI.Settings.GridBackdrop.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.GRID_BACKDROP]
  });

  reg(SETTINGS.CONSOLIDATE_CONTROLS, {
    name: "NYAHR_UI.Settings.ConsolidateControls.Name",
    hint: "NYAHR_UI.Settings.ConsolidateControls.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.CONSOLIDATE_CONTROLS]
  });

  reg(SETTINGS.SYNC_SIBLING_THEMES, {
    name: "NYAHR_UI.Settings.SyncSiblingThemes.Name",
    hint: "NYAHR_UI.Settings.SyncSiblingThemes.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.SYNC_SIBLING_THEMES]
  });

  // ---- Built-in Tactical HUD (Time / Distance / Health) & Target Odds ----
  reg(SETTINGS.HUD_TIME_ENABLED, {
    name: "NYAHR_UI.Settings.HudTimeEnabled.Name",
    hint: "NYAHR_UI.Settings.HudTimeEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.HUD_TIME_ENABLED]
  });

  reg(SETTINGS.HUD_DISTANCE_ENABLED, {
    name: "NYAHR_UI.Settings.HudDistanceEnabled.Name",
    hint: "NYAHR_UI.Settings.HudDistanceEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.HUD_DISTANCE_ENABLED]
  });

  reg(SETTINGS.HUD_HEALTH_ENABLED, {
    name: "NYAHR_UI.Settings.HudHealthEnabled.Name",
    hint: "NYAHR_UI.Settings.HudHealthEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.HUD_HEALTH_ENABLED]
  });

  reg(SETTINGS.HUD_OVERRIDE_PF2E_HUD, {
    name: "NYAHR_UI.Settings.HudOverridePf2eHud.Name",
    hint: "NYAHR_UI.Settings.HudOverridePf2eHud.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.HUD_OVERRIDE_PF2E_HUD]
  });

  reg(SETTINGS.XCOM_TARGET_ENABLED, {
    name: "NYAHR_UI.Settings.XcomTargetEnabled.Name",
    hint: "NYAHR_UI.Settings.XcomTargetEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.XCOM_TARGET_ENABLED]
  });

  reg(SETTINGS.XCOM_HIDE_EXACT_ODDS, {
    name: "NYAHR_UI.Settings.XcomHideExactOdds.Name",
    hint: "NYAHR_UI.Settings.XcomHideExactOdds.Hint",
    scope: "world",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.XCOM_HIDE_EXACT_ODDS]
  });

  reg(SETTINGS.XCOM_FUZZY_BAND_WIDTH, {
    name: "NYAHR_UI.Settings.XcomFuzzyBandWidth.Name",
    hint: "NYAHR_UI.Settings.XcomFuzzyBandWidth.Hint",
    scope: "world",
    config: false,
    type: Number,
    range: { min: 10, max: 80, step: 5 },
    default: DEFAULTS[SETTINGS.XCOM_FUZZY_BAND_WIDTH]
  });

  reg(SETTINGS.XCOM_ANTI_REVERSE_JITTER, {
    name: "NYAHR_UI.Settings.XcomAntiReverseJitter.Name",
    hint: "NYAHR_UI.Settings.XcomAntiReverseJitter.Hint",
    scope: "world",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.XCOM_ANTI_REVERSE_JITTER]
  });

  reg(SETTINGS.XCOM_GM_SEE_EXACT, {
    name: "NYAHR_UI.Settings.XcomGmSeeExact.Name",
    hint: "NYAHR_UI.Settings.XcomGmSeeExact.Hint",
    scope: "world",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.XCOM_GM_SEE_EXACT]
  });

  reg(SETTINGS.SHEET_SKILL_COUNTER_ENABLED, {
    name: "NYAHR_UI.Settings.SheetSkillCounterEnabled.Name",
    hint: "NYAHR_UI.Settings.SheetSkillCounterEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.SHEET_SKILL_COUNTER_ENABLED]
  });

  reg(SETTINGS.DOCK_WIDGETS_TO_CHAT, {
    name: "NYAHR_UI.Settings.DockWidgetsToChat.Name",
    hint: "NYAHR_UI.Settings.DockWidgetsToChat.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.DOCK_WIDGETS_TO_CHAT]
  });

  reg(SETTINGS.HUD_CLOCKS_ENABLED, {
    name: "NYAHR_UI.Settings.HudClocksEnabled.Name",
    hint: "NYAHR_UI.Settings.HudClocksEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.HUD_CLOCKS_ENABLED]
  });

  reg(SETTINGS.HUD_CLOCKS_DATA, {
    name: "NYAHR_UI.Settings.HudClocksData.Name",
    hint: "NYAHR_UI.Settings.HudClocksData.Hint",
    scope: "world",
    config: false,
    type: Object,
    default: DEFAULTS[SETTINGS.HUD_CLOCKS_DATA]
  });

  reg(SETTINGS.CHAT_LEFT_POPOUT, {
    name: "NYAHR_UI.Settings.ChatLeftPopout.Name",
    hint: "NYAHR_UI.Settings.ChatLeftPopout.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.CHAT_LEFT_POPOUT]
  });

  reg(SETTINGS.CHAT_LEFT_POPOUT_SEC, {
    name: "NYAHR_UI.Settings.ChatLeftPopoutSec.Name",
    hint: "NYAHR_UI.Settings.ChatLeftPopoutSec.Hint",
    scope: "client",
    config: false,
    type: Number,
    range: { min: 3, max: 20, step: 1 },
    default: DEFAULTS[SETTINGS.CHAT_LEFT_POPOUT_SEC]
  });

  reg(SETTINGS.AUTO_HIDE_CHROME, {
    name: "NYAHR_UI.Settings.AutoHideChrome.Name",
    hint: "NYAHR_UI.Settings.AutoHideChrome.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.AUTO_HIDE_CHROME]
  });

  reg(SETTINGS.AUTO_HIDE_DELAY_MS, {
    name: "NYAHR_UI.Settings.AutoHideDelayMs.Name",
    hint: "NYAHR_UI.Settings.AutoHideDelayMs.Hint",
    scope: "client",
    config: false,
    type: Number,
    range: { min: 600, max: 6000, step: 200 },
    default: DEFAULTS[SETTINGS.AUTO_HIDE_DELAY_MS]
  });

  reg(SETTINGS.BOSS_BAR_ENABLED, {
    name: "NYAHR_UI.Settings.BossBarEnabled.Name",
    hint: "NYAHR_UI.Settings.BossBarEnabled.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.BOSS_BAR_ENABLED]
  });

  reg(SETTINGS.BOSS_BAR_DEFAULT_COLOR, {
    name: "NYAHR_UI.Settings.BossBarDefaultColor.Name",
    hint: "NYAHR_UI.Settings.BossBarDefaultColor.Hint",
    scope: "world",
    config: false,
    type: String,
    choices: {
      blue: "NYAHR_UI.Settings.BossBarDefaultColor.Choices.blue",
      yellow: "NYAHR_UI.Settings.BossBarDefaultColor.Choices.yellow",
      red: "NYAHR_UI.Settings.BossBarDefaultColor.Choices.red",
      purple: "NYAHR_UI.Settings.BossBarDefaultColor.Choices.purple"
    },
    default: DEFAULTS[SETTINGS.BOSS_BAR_DEFAULT_COLOR]
  });

  reg(SETTINGS.BOSS_BAR_PLAYER_HP_MODE, {
    name: "NYAHR_UI.Settings.BossBarPlayerHpMode.Name",
    hint: "NYAHR_UI.Settings.BossBarPlayerHpMode.Hint",
    scope: "world",
    config: false,
    type: String,
    choices: {
      exact: "NYAHR_UI.Settings.BossBarPlayerHpMode.Choices.exact",
      percent: "NYAHR_UI.Settings.BossBarPlayerHpMode.Choices.percent",
      hidden: "NYAHR_UI.Settings.BossBarPlayerHpMode.Choices.hidden"
    },
    default: DEFAULTS[SETTINGS.BOSS_BAR_PLAYER_HP_MODE]
  });

  reg(SETTINGS.BOSS_BAR_SHOW_BUFFS, {
    name: "NYAHR_UI.Settings.BossBarShowBuffs.Name",
    hint: "NYAHR_UI.Settings.BossBarShowBuffs.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.BOSS_BAR_SHOW_BUFFS]
  });

  reg(SETTINGS.BOSS_BAR_OVERRIDE_LEGACY, {
    name: "NYAHR_UI.Settings.BossBarOverrideLegacy.Name",
    hint: "NYAHR_UI.Settings.BossBarOverrideLegacy.Hint",
    scope: "client",
    config: false,
    type: Boolean,
    default: DEFAULTS[SETTINGS.BOSS_BAR_OVERRIDE_LEGACY]
  });

  reg(SETTINGS.BOSS_BAR_DATA, {
    name: "NYAHR_UI.Settings.BossBarData.Name",
    hint: "NYAHR_UI.Settings.BossBarData.Hint",
    scope: "world",
    config: false,
    type: Object,
    default: DEFAULTS[SETTINGS.BOSS_BAR_DATA]
  });

  if (typeof g.settings.registerMenu === "function") {
    g.settings.registerMenu(MODULE_ID, "settingsMenu", {
      name: "NYAHR_UI.SettingsMenu.Name",
      label: "NYAHR_UI.SettingsMenu.Label",
      hint: "NYAHR_UI.SettingsMenu.Hint",
      icon: "fa-solid fa-sliders",
      type: createSettingsMenuAppClass(),
      restricted: false
    });
  }

  invalidateUiSettingsCache();
}
