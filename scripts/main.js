/**
 * NYAHR Tactical UI — Main Entry Lifecycle
 * Foundry VTT v14 + PF2e 8.7+ / SF2e Compatible (Zero Deprecated Hooks)
 */

import { MODULE_ID, SOUND_KINDS } from "./constants.js";
import {
  registerSettings,
  setSettingsMenuLauncher,
  applyBodyClasses,
  getUiState,
  getActiveThemePalette,
  invalidateUiSettingsCache,
  getUiSettingsCacheStats
} from "./settings.js";
import { openTacticalUiSettingsPanel } from "./settings-panel-spec.js";
import { getSubsystemColorRegistry, THEME_PALETTES } from "./theme-palette.js";
import { playUiSound, getAudioStats, installAudioGestureUnlock } from "./audio-engine.js";
import {
  triggerWindowReveal,
  markWindowClosed,
  triggerTabReveal,
  triggerChatReveal,
  syncPauseOverlay,
  getMotionStats
} from "./motion-director.js";
import {
  installCommandDeck,
  refreshCommandDeck,
  getCommandDeckStats
} from "./command-deck.js";
import {
  installTimeTracker,
  syncTimeTracker,
  getTimeTrackerStats
} from "./hud-time-tracker.js";
import {
  installTokenIntel,
  syncTokenIntel,
  getTokenIntelStats
} from "./hud-token-intel.js";
import {
  installXcomTargetOverlay,
  syncXcomOverlay,
  dismissXcomOverlay,
  getXcomTargetStats
} from "./hud-xcom-target.js";
import {
  installSkillCounter,
  syncSkillCounter,
  tallySkillProficiencies,
  getSkillCounterStats
} from "./sheet-skill-counter.js";
import {
  installChatTacticalDock,
  getChatDockStats
} from "./chat-tactical-dock.js";
import {
  installAutoHideChrome,
  syncAutoHideChrome,
  toggleAutoHidePinned,
  setAutoHidePinned,
  getAutoHideStats
} from "./auto-hide-chrome.js";
import {
  installProgressClocks,
  syncProgressClocks,
  setClocksDrawerCollapsed,
  getProgressClocksStats
} from "./hud-progress-clocks.js";
import {
  installChatPopout,
  syncChatPopout,
  pushChatPopoutCard,
  clearChatPopout,
  getChatPopoutStats
} from "./hud-chat-popout.js";
import {
  installBossBar,
  syncBossBars,
  openBossConfigDialog,
  addControlledTokenAsBoss,
  mutateBossBarEntry,
  clearAllBossBars,
  getBossBarStats
} from "./hud-boss-bar.js";
import { installSettingsOrganizer } from "./settings-organizer.js";

const IGNORED_APP_IDS = new Set([
  "sidebar",
  "chat",
  "combat",
  "scenes",
  "actors",
  "items",
  "journal",
  "tables",
  "cards",
  "macros",
  "playlists",
  "compendium",
  "settings",
  "hotbar",
  "scene-controls",
  "scene-navigation",
  "players",
  "pause",
  "notifications",
  "chat-notifications",
  "camera-views"
]);

const EXEMPT_WINDOW_CLASSES = new Set([
  "nyahr-tp-window",
  "nyahr-gunsmith-window",
  "nvm-sheet-app",
  "nyahr-holo-sandtable-app",
  "nyahr-holo-director-app",
  "nyahr-arm-app",
  "nyahr-ar-studio-window",
  "nyahr-st-app",
  "nyahr-mkt-app",
  "nyahr-ai-config-window",
  "nyahr-tactical-window",
  "nyahr-hub-app",
  "nyahr-cond-director-app",
  "nyahr-rts-app",
  "nyahr-netrunner-app",
  "nyahr-loot-app",
  "nyahr-trauma-app",
  "nyahr-crew-app",
  "nyahr-auto-resolve-app",
  "nyahr-patrol-app"
]);

const CHARACTER_SHEET_TARGET_WIDTH = 860;
const CHARACTER_SHEET_TARGET_HEIGHT = 820;
const CHARACTER_SHEET_MIN_FLOOR = 750;

let readyTimestampMs = 0;
let listenersBound = false;
let hooksRegistered = false;
const sizedCharacterSheets = new WeakSet();

function isExemptWindowElement(el) {
  if (!el?.classList) return false;
  for (const cls of EXEMPT_WINDOW_CLASSES) {
    if (el.classList.contains(cls)) return true;
  }
  return false;
}

/**
 * Compute a comfortable, viewport-clamped initial size for freshly opened PF2e
 * character sheets so 15+ nav tabs, XP header, and sidebar vitals/saves fit on
 * first open without manual dragging. Returns null when no expansion is needed.
 */
export function computeComfortableCharacterSheetPosition(pos = {}, viewport = {}) {
  const curW = Number(pos?.width);
  const curH = Number(pos?.height);
  if (!Number.isFinite(curW) || !Number.isFinite(curH) || curW <= 0 || curH <= 0) return null;

  const vw = Number(viewport?.width) > 0 ? Number(viewport.width) : 1920;
  const vh = Number(viewport?.height) > 0 ? Number(viewport.height) : 1080;

  const maxSafeW = Math.max(CHARACTER_SHEET_MIN_FLOOR, Math.floor(vw - 360));
  const maxSafeH = Math.max(CHARACTER_SHEET_MIN_FLOOR, Math.floor(vh - 64));
  const targetW = Math.min(CHARACTER_SHEET_TARGET_WIDTH, maxSafeW);
  const targetH = Math.min(CHARACTER_SHEET_TARGET_HEIGHT, maxSafeH);

  const nextW = curW < targetW ? targetW : curW;
  const nextH = curH < targetH ? targetH : curH;
  if (nextW === curW && nextH === curH) return null;

  const next = { width: nextW, height: nextH };
  const curLeft = Number(pos?.left);
  if (Number.isFinite(curLeft)) {
    const maxLeft = Math.max(64, Math.floor(vw - 320 - nextW));
    if (curLeft > maxLeft) next.left = maxLeft;
  }
  const curTop = Number(pos?.top);
  if (Number.isFinite(curTop)) {
    const maxTop = Math.max(16, Math.floor(vh - 16 - nextH));
    if (curTop > maxTop) next.top = maxTop;
  }
  return next;
}

function ensureComfortableCharacterSheetSize(app, el) {
  if (!app || typeof app.setPosition !== "function" || sizedCharacterSheets.has(app)) return false;
  const state = getUiState();
  if (!state.enabled) return false;
  sizedCharacterSheets.add(app);

  const rect = typeof el?.getBoundingClientRect === "function" ? el.getBoundingClientRect() : null;
  const curPos = {
    width: Number(app.position?.width) || Number(rect?.width) || 0,
    height: Number(app.position?.height) || Number(rect?.height) || 0,
    left: Number.isFinite(Number(app.position?.left)) ? Number(app.position.left) : rect?.left,
    top: Number.isFinite(Number(app.position?.top)) ? Number(app.position.top) : rect?.top
  };
  const nextPos = computeComfortableCharacterSheetPosition(curPos, {
    width: globalThis.window?.innerWidth,
    height: globalThis.window?.innerHeight
  });
  if (!nextPos) return false;

  try {
    app.setPosition(nextPos);
    return true;
  } catch {
    return false;
  }
}

function resolveDomElement(htmlOrElement) {
  if (!htmlOrElement) return null;
  if (typeof globalThis.HTMLElement !== "undefined" && htmlOrElement instanceof globalThis.HTMLElement) {
    return htmlOrElement;
  }
  if (htmlOrElement[0] && typeof htmlOrElement[0].querySelector === "function") {
    return htmlOrElement[0];
  }
  if (typeof htmlOrElement.querySelector === "function") {
    return htmlOrElement;
  }
  return null;
}

function isEligibleWindow(app, el) {
  if (!el?.classList) return false;
  const appId = String(app?.id || el.id || "");
  if (IGNORED_APP_IDS.has(appId)) return false;
  if (isExemptWindowElement(el)) return false;
  return (
    el.classList.contains("application") ||
    el.classList.contains("window-app") ||
    el.classList.contains("sheet") ||
    el.classList.contains("dialog")
  );
}

function classifyWindow(app, el) {
  const cls = el.classList;
  const isCharacterSheet = cls.contains("character") && cls.contains("actor");
  const isSheet =
    cls.contains("sheet") ||
    cls.contains("actor") ||
    cls.contains("item") ||
    cls.contains("journal-sheet") ||
    cls.contains("journal-entry") ||
    cls.contains("compendium-browser");
  const windowId = String(app?.id || el.id || app?.appId || "");
  return { windowId, isSheet, isCharacterSheet };
}

function handleWindowRender(app, htmlOrEl) {
  const el = resolveDomElement(htmlOrEl) || resolveDomElement(app?.element);
  if (!isEligibleWindow(app, el)) return;
  const meta = classifyWindow(app, el);
  if (meta.isCharacterSheet) {
    ensureComfortableCharacterSheetSize(app, el);
  }
  const revealed = triggerWindowReveal(el, meta);
  if (revealed && Date.now() - readyTimestampMs > 1200) {
    playUiSound(SOUND_KINDS.WINDOW_OPEN);
  }
}

function handleWindowClose(app, htmlOrEl) {
  const el = resolveDomElement(htmlOrEl) || resolveDomElement(app?.element);
  const windowId = String(app?.id || el?.id || app?.appId || "");
  if (!windowId || IGNORED_APP_IDS.has(windowId)) return;
  markWindowClosed(windowId);
  if (Date.now() - readyTimestampMs > 1200) {
    playUiSound(SOUND_KINDS.WINDOW_CLOSE);
  }
}

function bindDelegatedInteractions() {
  if (listenersBound || typeof globalThis.document === "undefined") return;
  listenersBound = true;

  globalThis.document.addEventListener(
    "pointerdown",
    (ev) => {
      if (ev.button !== 0) return;
      const target = ev.target;
      if (!target || typeof target.closest !== "function") return;
      if (!globalThis.document.body?.classList?.contains("nyahr-ui-active")) return;

      if (target.closest(".nyahr-tp-root, .nyahr-gunsmith-root, .nvm-shell, .nyahr-shd-backdrop")) {
        return;
      }

      if (target.closest("#hotbar #action-bar .slot.full")) {
        playUiSound(SOUND_KINDS.MACRO_FIRE);
        return;
      }

      const tabBtn = target.closest(
        "#sidebar-tabs button[data-action='tab'], nav.sheet-navigation .item, nav.sheet-tabs a.item, nav.sub-nav a, .app.pf2e.item.sheet form > nav a"
      );
      if (tabBtn) {
        playUiSound(SOUND_KINDS.TAB);
        const sheetRoot = tabBtn.closest(".sheet, .application, .window-app");
        if (sheetRoot) {
          globalThis.requestAnimationFrame?.(() => {
            const activeTab = sheetRoot.querySelector(".tab.active");
            if (activeTab) triggerTabReveal(activeTab);
          });
        }
        return;
      }

      if (
        target.closest(
          "#scene-controls .ui-control, #scene-navigation .ui-control, #pf2e-hud-dice a.die, #pf2e-hud-time .controls a, .roll-modifiers-dialog button, .check-modifiers-dialog button, .damage-modifier-dialog button, .dialog button, dialog.application button, .app.actor.sheet button.variant-strike, .app.actor.sheet button.damage, .app.actor.sheet button.use-action, .app.actor.npc.sheet .button-group button"
        )
      ) {
        playUiSound(SOUND_KINDS.CLICK);
      }
    },
    { passive: true, capture: true }
  );

  globalThis.document.addEventListener(
    "pointerover",
    (ev) => {
      const target = ev.target;
      if (!target || typeof target.closest !== "function") return;
      const state = getUiState();
      if (!state.enabled || !state.enableAudio || !state.enableHoverTick) return;

      const ctl = target.closest(
        "#scene-controls .ui-control, #sidebar-tabs .ui-control, #hotbar #action-bar .slot.full"
      );
      if (ctl && !ctl.contains(ev.relatedTarget)) {
        playUiSound(SOUND_KINDS.HOVER);
      }
    },
    { passive: true }
  );
}

function registerHooks() {
  if (hooksRegistered) return;
  const H = globalThis.Hooks;
  if (!H?.on) return;
  hooksRegistered = true;

  H.on("renderApplicationV2", (app, element) => handleWindowRender(app, element));
  H.on("closeApplicationV2", (app) => handleWindowClose(app, app?.element));

  H.on("renderActorSheet", (app, html) => handleWindowRender(app, html));
  H.on("closeActorSheet", (app, html) => handleWindowClose(app, html));
  H.on("renderItemSheet", (app, html) => handleWindowRender(app, html));
  H.on("closeItemSheet", (app, html) => handleWindowClose(app, html));
  H.on("renderDialog", (app, html) => handleWindowRender(app, html));
  H.on("closeDialog", (app, html) => handleWindowClose(app, html));

  // Incoming Live Chat Messages & Critical Success Lock-On Cue
  H.on("renderChatMessageHTML", (message, html) => {
    if (Date.now() - readyTimestampMs < 1500) return;
    const msgEl = resolveDomElement(html);
    const createdAt = Number(message?.timestamp || 0);
    if (createdAt && Date.now() - createdAt > 6000) return;

    triggerChatReveal(msgEl);
    pushChatPopoutCard(message, msgEl, {
      state: getUiState(),
      readyTimestampMs
    });

    const outcome = message?.flags?.pf2e?.context?.outcome;
    if (outcome === "criticalSuccess") {
      playUiSound(SOUND_KINDS.CRIT_LOCK);
    } else {
      playUiSound(SOUND_KINDS.COMMS_PING);
    }
  });

  // Pause Game Overlay
  H.on("renderGamePause", () => {
    syncPauseOverlay();
  });

  H.on("pauseGame", (paused) => {
    syncPauseOverlay();
    if (Date.now() - readyTimestampMs > 1200) {
      playUiSound(SOUND_KINDS.PAUSE_INTERLOCK);
    }
    if (!paused) {
      syncPauseOverlay();
    }
  });

  // Combat Turn Transition Cue
  H.on("combatTurnChange", () => {
    if (Date.now() - readyTimestampMs > 1500) {
      playUiSound(SOUND_KINDS.TURN_ALERT);
    }
  });
}

export function buildHealthCheck() {
  const state = getUiState();
  const audio = getAudioStats();
  const motion = getMotionStats();
  const commandDeck = getCommandDeckStats();
  const tacticalHud = {
    timeTracker: getTimeTrackerStats(),
    tokenIntel: getTokenIntelStats(),
    xcomTarget: getXcomTargetStats(),
    skillCounter: getSkillCounterStats(state),
    chatDock: getChatDockStats(state),
    progressClocks: getProgressClocksStats(state),
    chatLeftPopout: getChatPopoutStats(state),
    bossBar: getBossBarStats(state),
    autoHideChrome: getAutoHideStats(state)
  };

  return {
    ok: true,
    moduleId: MODULE_ID,
    version: globalThis.game?.modules?.get?.(MODULE_ID)?.version || "1.2.1",
    activeTickers: 0,
    webglContexts: 0,
    cacheStats: {
      cachedAudioBuffers: audio.cachedBuffers,
      activeAudioVoices: audio.activeVoices,
      activeBootVideos: motion.activeBootVideos,
      sweptSceneControls: commandDeck.sweptCount,
      settingsCache: getUiSettingsCacheStats()
    },
    theme: {
      enabled: state.enabled,
      accent: state.accent,
      tone: "dark",
      motion: state.motion,
      syncSiblingThemes: state.syncSiblingThemes
    },
    tacticalHud,
    warnings: []
  };
}

function syncAllRuntimeSystems(state = getUiState()) {
  syncPauseOverlay(globalThis.document, state);
  refreshCommandDeck();
  syncTimeTracker(state);
  syncTokenIntel(state);
  syncXcomOverlay(state);
  syncSkillCounter(state);
  syncProgressClocks(state);
  syncChatPopout(state);
  syncBossBars(state);
  syncAutoHideChrome(state);
}

if (typeof globalThis.Hooks !== "undefined") {
  globalThis.Hooks.once("init", () => {
    setSettingsMenuLauncher(() => openTacticalUiSettingsPanel(null));
    registerSettings((state) => {
      syncAllRuntimeSystems(state);
    });
    applyBodyClasses();
  });

  globalThis.Hooks.once("ready", () => {
    readyTimestampMs = Date.now();
    const state = getUiState();
    applyBodyClasses(globalThis.document, state);

    syncPauseOverlay(globalThis.document, state);
    installAudioGestureUnlock();
    bindDelegatedInteractions();
    registerHooks();

    installCommandDeck({
      onOpenControlRoom: () => openTacticalUiSettingsPanel(null)
    });
    installChatTacticalDock({
      onReattach: () => {
        const cur = getUiState();
        syncTimeTracker(cur);
        syncProgressClocks(cur);
      }
    });
    installTimeTracker();
    installProgressClocks();
    installChatPopout();
    installBossBar();
    installSettingsOrganizer();
    installTokenIntel();
    installXcomTargetOverlay();
    installSkillCounter();
    installAutoHideChrome();

    const publicApi = Object.freeze({
      moduleId: MODULE_ID,
      version: globalThis.game?.modules?.get?.(MODULE_ID)?.version || "1.2.1",
      getState: getUiState,
      getThemePalette: () => getActiveThemePalette(getUiState()),
      getAvailablePalettes: () => THEME_PALETTES,
      getSubsystemColors: getSubsystemColorRegistry,
      openControlRoom: (tabId = null) => openTacticalUiSettingsPanel(tabId),
      refreshTheme: () => {
        invalidateUiSettingsCache();
        const cur = getUiState();
        const classes = applyBodyClasses(globalThis.document, cur);
        syncAllRuntimeSystems(cur);
        globalThis.Hooks?.callAll?.("nyahrUi.themeChanged", getActiveThemePalette(cur));
        return classes;
      },
      playSound: playUiSound,
      getAudioStats,
      getMotionStats,
      getCommandDeckStats,
      tacticalHud: Object.freeze({
        getTimeTrackerStats,
        getTokenIntelStats,
        getXcomTargetStats,
        getSkillCounterStats,
        getChatDockStats,
        getProgressClocksStats,
        setClocksDrawerCollapsed,
        getChatPopoutStats,
        clearChatPopout,
        getBossBarStats,
        openBossConfigDialog,
        addControlledTokenAsBoss,
        mutateBossBarEntry,
        clearAllBossBars,
        getAutoHideStats,
        toggleAutoHidePinned,
        setAutoHidePinned,
        tallySkillProficiencies,
        syncAll: () => {
          const cur = getUiState();
          syncTimeTracker(cur);
          syncProgressClocks(cur);
          syncChatPopout(cur);
          syncBossBars(cur);
          syncTokenIntel(cur);
          syncXcomOverlay(cur);
          syncSkillCounter(cur);
          syncAutoHideChrome(cur);
        },
        dismissXcom: () => dismissXcomOverlay()
      }),
      mcp: Object.freeze({
        healthCheck: buildHealthCheck
      })
    });

    globalThis.NYAHR_TACTICAL_UI = publicApi;
    const mod = globalThis.game?.modules?.get?.(MODULE_ID);
    if (mod) {
      mod.api = publicApi;
    }

    globalThis.Hooks?.callAll?.("nyahrUi.themeChanged", getActiveThemePalette(state));

    console.info(`[${MODULE_ID}] NYAHR Tactical UI v${publicApi.version} initialized.`);
  });
}
