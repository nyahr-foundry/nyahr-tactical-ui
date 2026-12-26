/**
 * NYAHR Tactical UI — Shared Constants
 * Pure ES module with zero side effects.
 */

export const MODULE_ID = "nyahr-tactical-ui";

export const SETTINGS = Object.freeze({
  ENABLED: "enabled",
  ACCENT_PRESET: "accentPreset",
  MOTION_QUALITY: "motionQuality",
  ENABLE_AUDIO: "enableAudio",
  AUDIO_VOLUME: "audioVolume",
  ENABLE_HOVER_TICK: "enableHoverTick",
  CUSTOM_LOGO: "customLogo",
  CUSTOM_PAUSE: "customPause",
  GRID_BACKDROP: "gridBackdrop",
  CONSOLIDATE_CONTROLS: "consolidateSceneControls",
  SYNC_SIBLING_THEMES: "syncSiblingModThemes",
  // Built-in Tactical HUD (Time / Distance / Health) & Target Lock Settings
  HUD_TIME_ENABLED: "hudTimeEnabled",
  HUD_DISTANCE_ENABLED: "hudDistanceEnabled",
  HUD_HEALTH_ENABLED: "hudHealthEnabled",
  HUD_OVERRIDE_PF2E_HUD: "hudOverridePf2eHud",
  XCOM_TARGET_ENABLED: "xcomTargetEnabled",
  XCOM_HIDE_EXACT_ODDS: "xcomHideExactOdds",
  XCOM_FUZZY_BAND_WIDTH: "xcomFuzzyBandWidth",
  XCOM_ANTI_REVERSE_JITTER: "xcomAntiReverseJitter",
  XCOM_GM_SEE_EXACT: "xcomGmSeeExact",
  // Built-in Character Sheet Skill Proficiencies Budget Counter (auto-yields to pf2e-dual-class-items)
  SHEET_SKILL_COUNTER_ENABLED: "sheetSkillCounterEnabled",
  // Unified Chat Tactical Dock, Integrated Clocks, Left Chat Popout & Auto-Hide Chrome
  DOCK_WIDGETS_TO_CHAT: "dockWidgetsToChat",
  HUD_CLOCKS_ENABLED: "hudClocksEnabled",
  HUD_CLOCKS_DATA: "worldProgressClocks",
  CHAT_LEFT_POPOUT: "chatLeftPopout",
  CHAT_LEFT_POPOUT_SEC: "chatLeftPopoutSec",
  AUTO_HIDE_CHROME: "autoHideChrome",
  AUTO_HIDE_DELAY_MS: "autoHideDelayMs",
  // Built-in Tactical Multi-Layer Boss Bar HUD (absorbs legacy boss bar modules)
  BOSS_BAR_ENABLED: "bossBarEnabled",
  BOSS_BAR_DEFAULT_COLOR: "bossBarDefaultColor",
  BOSS_BAR_PLAYER_HP_MODE: "bossBarPlayerHpMode",
  BOSS_BAR_SHOW_BUFFS: "bossBarShowBuffs",
  BOSS_BAR_OVERRIDE_LEGACY: "bossBarOverrideLegacy",
  BOSS_BAR_DATA: "worldBossBars"
});

export const COMMAND_DECK_CONTROL_ID = "nyahr-command";
export const CONTROL_ROOM_TOOL_NAME = "nyahr-ui-control-room";

export const ACCENT_PRESETS = Object.freeze({
  ARKENSTAR: "arkenstar",
  FIELD_OLIVE: "field-olive",
  CRIMSON_OPS: "crimson-ops",
  CYBER_NETRUNNER: "cyber-netrunner",
  BASTION_ABYSS: "bastion-abyss",
  ARCANE_ASTRAL: "arcane-astral"
});

export const DEFAULT_THEME = ACCENT_PRESETS.ARKENSTAR;

export const MOTION_MODES = Object.freeze({
  FULL: "full",
  LITE: "lite",
  OFF: "off"
});

export const SOUND_KINDS = Object.freeze({
  CLICK: "click",
  TAB: "tab",
  HOVER: "hover",
  WINDOW_OPEN: "windowOpen",
  WINDOW_CLOSE: "windowClose",
  COMMS_PING: "commsPing",
  MACRO_FIRE: "macroFire",
  TURN_ALERT: "turnAlert",
  CRIT_LOCK: "critLock",
  PAUSE_INTERLOCK: "pauseInterlock"
});

export const SOUND_ASSETS = Object.freeze({
  [SOUND_KINDS.CLICK]: `modules/${MODULE_ID}/assets/sounds/ui_click.ogg`,
  [SOUND_KINDS.TAB]: `modules/${MODULE_ID}/assets/sounds/ui_tab.ogg`,
  [SOUND_KINDS.HOVER]: `modules/${MODULE_ID}/assets/sounds/ui_hover.ogg`,
  [SOUND_KINDS.WINDOW_OPEN]: `modules/${MODULE_ID}/assets/sounds/ui_window_open.ogg`,
  [SOUND_KINDS.WINDOW_CLOSE]: `modules/${MODULE_ID}/assets/sounds/ui_window_close.ogg`,
  [SOUND_KINDS.COMMS_PING]: `modules/${MODULE_ID}/assets/sounds/ui_comms_ping.ogg`,
  [SOUND_KINDS.MACRO_FIRE]: `modules/${MODULE_ID}/assets/sounds/ui_macro_fire.ogg`,
  [SOUND_KINDS.TURN_ALERT]: `modules/${MODULE_ID}/assets/sounds/ui_turn_alert.ogg`,
  [SOUND_KINDS.CRIT_LOCK]: `modules/${MODULE_ID}/assets/sounds/ui_crit_lock.ogg`,
  [SOUND_KINDS.PAUSE_INTERLOCK]: `modules/${MODULE_ID}/assets/sounds/ui_pause_interlock.ogg`
});

export const VIDEO_ASSETS = Object.freeze({
  BOOT_SCAN: `modules/${MODULE_ID}/assets/videos/tactical_boot_scan.webm`
});

export const IMAGE_ASSETS = Object.freeze({
  LOGO: `modules/${MODULE_ID}/assets/img/tactical-wordmark.svg`,
  LOGO_BANNER: `modules/${MODULE_ID}/assets/img/tactical-wordmark.svg`,
  CREST: `modules/${MODULE_ID}/assets/img/tactical-crest.webp`
});

export const BODY_CLASSES = Object.freeze({
  ACTIVE: "nyahr-ui-active",
  CUSTOM_LOGO: "nyahr-ui-custom-logo",
  CUSTOM_PAUSE: "nyahr-ui-custom-pause",
  GRID: "nyahr-ui-grid",
  SYNC_SIBLINGS: "nyahr-ui-sync-siblings",
  TONE_DARK: "nyahr-ui-tone-dark",
  ACCENT_PREFIX: "nyahr-ui-accent-",
  MOTION_PREFIX: "nyahr-ui-motion-"
});

export const ALL_ACCENT_CLASSES = Object.freeze(
  Object.values(ACCENT_PRESETS).map((v) => `${BODY_CLASSES.ACCENT_PREFIX}${v}`)
);

export const ALL_MOTION_CLASSES = Object.freeze(
  Object.values(MOTION_MODES).map((v) => `${BODY_CLASSES.MOTION_PREFIX}${v}`)
);
