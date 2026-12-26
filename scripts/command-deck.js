/**
 * NYAHR Tactical UI — Dedicated Left Scene Controls Command Deck
 *
 * When nyahr-tactical-ui is active and ConsolidateControls is enabled, creates
 * a dedicated "nyahr-command" primary control layer on the left toolbar and
 * automatically sweeps NYA HR module buttons into it without mutating any
 * standalone NYAHR module. Also exposes the Theme Control Room tool.
 */

import { MODULE_ID, COMMAND_DECK_CONTROL_ID, CONTROL_ROOM_TOOL_NAME } from "./constants.js";
import { getUiState } from "./settings.js";

const KNOWN_NYAHR_TOOL_KEYS = new Set([
  "clusterInitiative"
]);

const EXACT_TOOL_ORDER = Object.freeze({
  // 05: Ecosystem Hub & Theme Control Room
  "nyahr-hub-open": 5,
  [CONTROL_ROOM_TOOL_NAME]: 6,
  // 10: Holo Map & 3D Sandtable
  "nyahr-holo-minimap": 10,
  "nyahr-holo-sandtable": 11,
  "nyahr-holo-director": 12,
  // 15: Market, Armory & Loot Economy
  "nyahr-mkt-flea": 15,
  "nyahr-mkt-quicksell": 16,
  "nyahr-mkt-gm-config": 17,
  // 30: Shields & Arcane / Spell Walls
  "nyahr-shields-deploy": 30,
  "nyahr-shields-manager": 31,
  "nyahr-shields-clear-all": 32,
  "nyahr-spell-walls-manager": 36,
  // 40: Stratagems, Gear & Crew Weapons
  "nyahr-stratagems-callin": 40,
  "nyahr-stratagems-gm-manager": 41,
  "nyahr-stratagems-deployable-config": 42,
  "nyahr-stratagems-clear": 43,
  // 50: Terrain, RTS & Auto-Resolve
  "nyahr-terrain-palette": 50,
  "nyahr-terrain-manager": 51,
  "nyahr-terrain-clear": 52,
  // 60: Cluster Initiative & Tactical AI
  "clusterInitiative": 60
});

const PREFIX_ORDER_BUCKETS = Object.freeze([
  ["nyahr-hub-", 6],
  ["nyahr-ui-", 7],
  ["nyahr-holo-", 13],
  ["nyahr-mkt-", 18],
  ["nyahr-armory-", 19],
  ["nyahr-inv-", 20],
  ["nyahr-loot-", 22],
  ["nyahr-rations-", 25],
  ["nyahr-survival-", 26],
  ["nyahr-trauma-", 27],
  ["nyahr-med-", 28],
  ["nyahr-shields-", 33],
  ["nyahr-arcane-", 35],
  ["nyahr-spell-walls-", 37],
  ["nyahr-focus-", 38],
  ["nyahr-stratagems-", 44],
  ["nyahr-gear-", 46],
  ["nyahr-crew-", 48],
  ["nyahr-terrain-", 53],
  ["nyahr-ds-", 54],
  ["nyahr-rts-", 56],
  ["nyahr-auto-resolve-", 58],
  ["nyahr-ai-", 62],
  ["nyahr-tactical-ai-", 63],
  ["nyahr-netrunner-", 70],
  ["nyahr-hack-", 71],
  ["nyahr-patrol-", 74],
  ["nyahr-cond-", 80],
  ["nyahr-condition-", 81],
  ["nyahr-fxm-", 82],
  ["nyahr-th-", 85],
  ["nyahr-", 90],
  ["nyahr_", 90]
]);

/**
 * Defer consolidation cleanly if nyahr-hub is active and explicitly owns scene control consolidation.
 */
export function isHubConsolidatingControls(gameRef = globalThis.game) {
  try {
    const hubMod = gameRef?.modules?.get?.("nyahr-hub");
    if (!hubMod?.active) return false;
    if (gameRef?.settings?.settings?.has?.("nyahr-hub.consolidateSceneControls")) {
      return Boolean(gameRef.settings.get("nyahr-hub", "consolidateSceneControls"));
    }
  } catch {
    /* ignore */
  }
  return false;
}

const MAX_AUTO_RESWEEPS = 4;

let installed = false;
let hookFn = null;
let registerToolHookFn = null;
let renderHookFn = null;
let controlRoomOpener = null;
let autoResweepCount = 0;
let lastSweepStats = {
  active: false,
  sweptCount: 0,
  tools: [],
  sources: {},
  deferredToHub: false
};

/**
 * Pure predicate: determines whether a SceneControlTool belongs to the NYA HR suite.
 * Never sweeps non-button / non-toggle core canvas drawing tools unless explicitly opted in.
 */
export function isNyahrControlTool(toolKey, tool) {
  if (!tool || typeof tool !== "object") return false;
  if (tool.visible === false) return false;
  if (tool.nyahrCommand === false) return false;

  const isExplicit = tool.nyahrCommand === true;
  if (!isExplicit && !tool.button && !tool.toggle) return false;

  const key = String(toolKey || "");
  const name = String(tool.name || "");
  const title = String(tool.title || "");

  if (isExplicit) return true;
  if (KNOWN_NYAHR_TOOL_KEYS.has(key) || KNOWN_NYAHR_TOOL_KEYS.has(name)) return true;
  if (/^nyahr[-_]/i.test(key) || /^nyahr[-_]/i.test(name)) return true;
  if (/\bnyahr\b/i.test(title)) return true;
  return false;
}

/**
 * Compute deterministic subsystem ordering inside the NYAHR Command Deck.
 */
export function getNyahrToolOrder(toolKey, fallbackIndex = 0) {
  const key = String(toolKey || "");
  if (Object.prototype.hasOwnProperty.call(EXACT_TOOL_ORDER, key)) {
    return EXACT_TOOL_ORDER[key];
  }
  const low = key.toLowerCase();
  for (const [prefix, base] of PREFIX_ORDER_BUCKETS) {
    if (low.startsWith(prefix)) {
      return base + fallbackIndex * 0.01;
    }
  }
  return 80 + fallbackIndex * 0.01;
}

/**
 * Pure consolidation transformer for Foundry v14 SceneControls records.
 * Mutates `controls` in-place when enabled; no-op when disabled or empty.
 */
export function consolidateSceneControls(controls, state = getUiState(), options = {}) {
  const emptyStats = { active: false, sweptCount: 0, tools: [], sources: {}, deferredToHub: false };
  if (!controls || Array.isArray(controls) || typeof controls !== "object") {
    return emptyStats;
  }
  if (!state?.enabled || !state?.consolidateControls) {
    return emptyStats;
  }
  const hubOwns = options.hubConsolidating ?? isHubConsolidatingControls();
  if (hubOwns) {
    return { ...emptyStats, deferredToHub: true };
  }

  const collected = {};
  const sources = {};
  const existingDeck = controls[COMMAND_DECK_CONTROL_ID];
  if (existingDeck?.tools && typeof existingDeck.tools === "object") {
    for (const [k, t] of Object.entries(existingDeck.tools)) {
      if (t && t.visible !== false) {
        collected[k] = t;
        sources[k] = COMMAND_DECK_CONTROL_ID;
      }
    }
  }

  let seq = 0;
  for (const [controlId, control] of Object.entries(controls)) {
    if (controlId === COMMAND_DECK_CONTROL_ID) continue;
    if (!control?.tools || typeof control.tools !== "object") continue;

    for (const [toolKey, tool] of Object.entries(control.tools)) {
      if (!isNyahrControlTool(toolKey, tool)) continue;

      const destKey = Object.prototype.hasOwnProperty.call(collected, toolKey)
        ? `${controlId}-${toolKey}`
        : toolKey;

      const migrated = {
        ...tool,
        name: destKey,
        order: getNyahrToolOrder(toolKey, seq++)
      };

      collected[destKey] = migrated;
      sources[destKey] = controlId;
      delete control.tools[toolKey];
    }
  }

  const toolKeys = Object.keys(collected);
  if (toolKeys.length === 0) {
    return emptyStats;
  }

  let idx = 0;
  for (const key of toolKeys) {
    const t = collected[key];
    if (typeof t.order !== "number" || !Number.isFinite(t.order)) {
      t.order = getNyahrToolOrder(key, idx);
    }
    idx++;
  }

  controls[COMMAND_DECK_CONTROL_ID] = {
    name: COMMAND_DECK_CONTROL_ID,
    title: "NYAHR_UI.CommandDeck.Title",
    icon: "fa-solid fa-crosshairs nyahr-cmd-crest",
    order: 8.5,
    visible: true,
    tools: collected,
    onChange: (_event, active) => {
      if (!active) return;
      try {
        const canvasRef = globalThis.canvas;
        if (canvasRef?.ready && canvasRef.tokens && canvasRef.activeLayer !== canvasRef.tokens) {
          canvasRef.tokens.activate();
        }
      } catch {
        /* ignore canvas layer switch errors */
      }
    }
  };

  return {
    active: true,
    sweptCount: toolKeys.length,
    tools: toolKeys,
    sources,
    deferredToHub: false
  };
}

function registerControlRoomTool(controls) {
  if (!controls || Array.isArray(controls) || typeof controls !== "object") return;
  const tokenGroup = controls.tokens || controls.token;
  if (!tokenGroup?.tools || typeof tokenGroup.tools !== "object") return;
  if (tokenGroup.tools[CONTROL_ROOM_TOOL_NAME]) return;
  if (controls[COMMAND_DECK_CONTROL_ID]?.tools?.[CONTROL_ROOM_TOOL_NAME]) return;

  tokenGroup.tools[CONTROL_ROOM_TOOL_NAME] = {
    name: CONTROL_ROOM_TOOL_NAME,
    title: "NYAHR_UI.ControlRoom.ToolTitle",
    icon: "fa-solid fa-sliders",
    button: true,
    visible: true,
    nyahrCommand: true,
    order: EXACT_TOOL_ORDER[CONTROL_ROOM_TOOL_NAME],
    onChange: () => {
      try {
        controlRoomOpener?.();
      } catch (err) {
        console.warn(`[${MODULE_ID}] Failed to open UI Control Room`, err);
      }
    }
  };
}

function moveHookToTail() {
  try {
    const list = globalThis.Hooks?.events?.getSceneControlButtons;
    if (!Array.isArray(list) || !hookFn) return false;
    const idx = list.findIndex((entry) => entry?.fn === hookFn);
    if (idx < 0 || idx === list.length - 1) return false;
    const [entry] = list.splice(idx, 1);
    list.push(entry);
    return true;
  } catch {
    return false;
  }
}

function hasUnsweptNyahrTools(uiControls) {
  const allControls = uiControls?.controls;
  if (!allControls || typeof allControls !== "object") return false;
  for (const [controlId, control] of Object.entries(allControls)) {
    if (controlId === COMMAND_DECK_CONTROL_ID) continue;
    if (!control?.tools) continue;
    for (const [toolKey, tool] of Object.entries(control.tools)) {
      if (isNyahrControlTool(toolKey, tool)) return true;
    }
  }
  return false;
}

export function refreshCommandDeck({ isAutoResweep = false } = {}) {
  if (!isAutoResweep) {
    autoResweepCount = 0;
  }
  const controlsApp = globalThis.ui?.controls;
  if (!controlsApp || typeof controlsApp.render !== "function") return false;

  const state = getUiState();
  const shouldBeActive = Boolean(state.enabled && state.consolidateControls && !isHubConsolidatingControls());
  if (shouldBeActive) {
    moveHookToTail();
  }

  const currentControl = controlsApp.control?.name;
  const renderOpts = { reset: true };
  if (!shouldBeActive && currentControl === COMMAND_DECK_CONTROL_ID) {
    renderOpts.control = "tokens";
  }

  try {
    controlsApp.render(renderOpts);
    return true;
  } catch (err) {
    console.warn(`[${MODULE_ID}] Failed to refresh SceneControls command deck`, err);
    return false;
  }
}

/**
 * Install the late-running SceneControls sweeper once during Foundry ready.
 * @param {{ onOpenControlRoom?: () => void }} [options]
 */
export function installCommandDeck(options = {}) {
  if (typeof options.onOpenControlRoom === "function") {
    controlRoomOpener = options.onOpenControlRoom;
  }
  if (installed) return;
  const H = globalThis.Hooks;
  if (!H?.on) return;
  installed = true;
  autoResweepCount = 0;

  registerToolHookFn = (controls) => {
    registerControlRoomTool(controls);
  };

  hookFn = (controls) => {
    registerControlRoomTool(controls);
    lastSweepStats = consolidateSceneControls(controls, getUiState());
  };

  H.on("getSceneControlButtons", registerToolHookFn);
  H.on("getSceneControlButtons", hookFn);
  const initialState = getUiState();
  if (initialState.enabled && initialState.consolidateControls && !isHubConsolidatingControls()) {
    moveHookToTail();
  }

  renderHookFn = (app) => {
    const state = getUiState();
    if (!state.enabled || !state.consolidateControls || isHubConsolidatingControls()) {
      autoResweepCount = 0;
      return;
    }
    if (!hasUnsweptNyahrTools(app)) {
      autoResweepCount = 0;
      return;
    }
    if (autoResweepCount >= MAX_AUTO_RESWEEPS) return;
    autoResweepCount++;
    moveHookToTail();
    if (typeof globalThis.queueMicrotask === "function") {
      globalThis.queueMicrotask(() => {
        refreshCommandDeck({ isAutoResweep: true });
      });
    } else {
      refreshCommandDeck({ isAutoResweep: true });
    }
  };
  H.on("renderSceneControls", renderHookFn);

  const scheduleInitialRefresh = () => {
    const state = getUiState();
    if (isHubConsolidatingControls()) {
      autoResweepCount = 0;
      return;
    }
    if (state.enabled && state.consolidateControls) {
      moveHookToTail();
    }
    if (globalThis.ui?.controls?.rendered) {
      refreshCommandDeck();
    }
  };

  if (typeof globalThis.queueMicrotask === "function") {
    globalThis.queueMicrotask(scheduleInitialRefresh);
  } else {
    scheduleInitialRefresh();
  }
}

export function uninstallCommandDeck() {
  const H = globalThis.Hooks;
  if (H?.off) {
    if (registerToolHookFn) H.off("getSceneControlButtons", registerToolHookFn);
    if (hookFn) H.off("getSceneControlButtons", hookFn);
    if (renderHookFn) H.off("renderSceneControls", renderHookFn);
  }
  installed = false;
  registerToolHookFn = null;
  hookFn = null;
  renderHookFn = null;
  autoResweepCount = 0;
  lastSweepStats = {
    active: false,
    sweptCount: 0,
    tools: [],
    sources: {},
    deferredToHub: false
  };
}

export function getCommandDeckStats() {
  return {
    installed,
    active: lastSweepStats.active,
    sweptCount: lastSweepStats.sweptCount,
    tools: [...lastSweepStats.tools],
    sources: { ...lastSweepStats.sources },
    deferredToHub: Boolean(lastSweepStats.deferredToHub),
    autoResweepCount
  };
}
