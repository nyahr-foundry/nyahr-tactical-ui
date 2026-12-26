/**
 * NYAHR Tactical UI — Full-Canvas Immersion Auto-Hide Chrome Controller
 *
 * Collapses all 5 screen-edge HUD chrome zones (Left Controls, Bottom-Left Players,
 * Bottom Hotbar, Right Sidebar/Chat/Effects/Radar, Top Floating Strip) into subtle
 * 3px translucent edge indicators when idle, smoothly revealing any zone on mouse
 * proximity/hover with a configurable grace hide delay (default 2.6s) + bounding-box
 * keepalive hysteresis and anti-annoyance locks:
 * - Never hides a zone while typing inside an input/textarea/contenteditable
 * - Never hides while dragging (pointerdown / dragstart)
 * - Never affects open Character/NPC/Item sheets, dialogs, or ApplicationV2 windows
 * - Supports Alt+U hotkey to temporarily pin/unpin all UI chrome
 * - Automatically yields when `nyahr-cinematic-view` cinema mode is active
 *
 * Zero setInterval, zero idle rAF loops, pure GPU transform + opacity transitions.
 */

import { getUiState } from "./settings.js";
import { localize } from "./i18n.js";

export const AUTO_HIDE_ZONES = Object.freeze(["left", "bottom-left", "bottom", "right", "top"]);
export const AUTO_HIDE_BODY_CLASS = "nyahr-auto-hide";
export const AUTO_HIDE_EDGES_ID = "nyahr-autohide-edges";

const EDGE_TRIGGER_PX = 36;
export const DEFAULT_HIDE_DELAY_MS = 2600;
export const MIN_HIDE_DELAY_MS = 600;
export const MAX_HIDE_DELAY_MS = 6000;
const REVEALED_BOX_PADDING_PX = 18;

export function getAutoHideDelayMs(state = getUiState()) {
  const raw = Number(state?.autoHideDelayMs);
  if (!Number.isFinite(raw)) return DEFAULT_HIDE_DELAY_MS;
  return Math.max(MIN_HIDE_DELAY_MS, Math.min(MAX_HIDE_DELAY_MS, Math.round(raw)));
}

const ZONE_SELECTORS = Object.freeze({
  left: "#scene-controls, #scene-navigation, #ui-left-column-2",
  "bottom-left": "#players",
  bottom: "#hotbar",
  right: "#sidebar, #sidebar-tabs, #sidebar-content, #chat-notifications, #effects-panel, #nyahr-holo-minimap-hud",
  top: "#ui-top, #nyahr-hud-time:not(.is-chat-docked)"
});

let installed = false;
let pinned = false;
let pointerDownActive = false;
let draggingActive = false;
const revealedZones = new Set();
const hideTimers = new Map();
let edgesEl = null;
let bodyObserver = null;
let pointerMoveHandler = null;
let pointerDownHandler = null;
let pointerUpHandler = null;
let dragStartHandler = null;
let dragEndHandler = null;
let focusInHandler = null;
let focusOutHandler = null;
let keyDownHandler = null;
let mouseLeaveHandler = null;

export function isCinemaModeActive(doc = globalThis.document) {
  return Boolean(doc?.body?.classList?.contains?.("nyahr-cv-cinema-active"));
}

/**
 * Pure helper computing which edge zones the pointer at (x, y) is near.
 */
export function detectPointerEdgeZones({ x, y, width, height }) {
  const zones = [];
  if (!Number.isFinite(x) || !Number.isFinite(y) || width <= 0 || height <= 0) return zones;

  // Bottom-left corner (#players)
  if (x <= 240 && y >= height - 104) {
    zones.push("bottom-left");
  }
  // Left controls (#scene-controls / #scene-navigation)
  if (x <= EDGE_TRIGGER_PX && y < height - 96) {
    zones.push("left");
  }
  // Bottom center (#hotbar)
  if (y >= height - EDGE_TRIGGER_PX && x > 220 && x < width - 220) {
    zones.push("bottom");
  }
  // Right sidebar + chat + effects + radar
  if (x >= width - EDGE_TRIGGER_PX) {
    zones.push("right");
  }
  // Top strip / un-docked top widgets
  if (y <= 30 && x > 90 && x < width - 90) {
    zones.push("top");
  }
  return zones;
}

function isEditableElement(el) {
  if (!el || !el.tagName) return false;
  const tag = String(el.tagName).toUpperCase();
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true;
  return Boolean(el.isContentEditable);
}

function detectElementZone(el) {
  if (!el || typeof el.closest !== "function") return null;
  for (const zone of AUTO_HIDE_ZONES) {
    if (el.closest(ZONE_SELECTORS[zone])) return zone;
  }
  return null;
}

/**
 * Keepalive hysteresis: while a zone is already revealed, check whether the
 * pointer (x, y) stays within a slightly padded bounding box of any visible
 * element in that zone. Prevents premature hide countdowns when gliding across
 * small internal gaps (e.g. between #sidebar-tabs and #sidebar-content or
 * #scene-controls and #scene-navigation).
 */
export function isPointerInsideRevealedZoneBox(
  zone,
  x,
  y,
  doc = globalThis.document,
  paddingPx = REVEALED_BOX_PADDING_PX
) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return false;
  const selector = ZONE_SELECTORS[zone];
  if (!selector || typeof doc?.querySelectorAll !== "function") return false;
  const nodes = doc.querySelectorAll(selector);
  for (const node of nodes) {
    if (!node || typeof node.getBoundingClientRect !== "function") continue;
    const r = node.getBoundingClientRect();
    if (!r || r.width <= 0 || r.height <= 0) continue;
    if (
      x >= r.left - paddingPx &&
      x <= r.right + paddingPx &&
      y >= r.top - paddingPx &&
      y <= r.bottom + paddingPx
    ) {
      return true;
    }
  }
  return false;
}

function isZoneFocusLocked(zone, doc = globalThis.document) {
  const active = doc?.activeElement;
  if (!active || !isEditableElement(active)) return false;
  return detectElementZone(active) === zone;
}

function applyZoneClass(zone, visible, doc = globalThis.document) {
  const cls = `nyahr-reveal-${zone}`;
  doc?.body?.classList?.toggle?.(cls, Boolean(visible));
}

function clearHideTimer(zone) {
  const id = hideTimers.get(zone);
  if (id != null) {
    globalThis.clearTimeout?.(id);
    hideTimers.delete(zone);
  }
}

export function revealZone(zone, doc = globalThis.document) {
  if (!AUTO_HIDE_ZONES.includes(zone)) return;
  clearHideTimer(zone);
  if (!revealedZones.has(zone)) {
    revealedZones.add(zone);
    applyZoneClass(zone, true, doc);
  }
}

function scheduleHideZone(zone, doc = globalThis.document, delayMs = getAutoHideDelayMs()) {
  if (!revealedZones.has(zone)) return;
  if (hideTimers.has(zone)) return;
  if (pointerDownActive || draggingActive || isZoneFocusLocked(zone, doc)) return;

  const waitMs = Number.isFinite(delayMs)
    ? Math.max(MIN_HIDE_DELAY_MS, Math.min(MAX_HIDE_DELAY_MS, Math.round(delayMs)))
    : getAutoHideDelayMs();

  const timerId = globalThis.setTimeout(() => {
    hideTimers.delete(zone);
    if (pointerDownActive || draggingActive || isZoneFocusLocked(zone, doc)) return;
    revealedZones.delete(zone);
    applyZoneClass(zone, false, doc);
  }, waitMs);
  hideTimers.set(zone, timerId);
}

function ensureEdgeIndicators(doc = globalThis.document) {
  if (!doc?.body) return null;
  if (edgesEl && edgesEl.isConnected) return edgesEl;
  const existing = doc.getElementById?.(AUTO_HIDE_EDGES_ID);
  if (existing) {
    edgesEl = existing;
    return edgesEl;
  }
  edgesEl = doc.createElement("div");
  edgesEl.id = AUTO_HIDE_EDGES_ID;
  edgesEl.className = "nyahr-autohide-edges";
  edgesEl.setAttribute("aria-hidden", "true");
  edgesEl.innerHTML = `
    <span class="nyahr-edge-cue nyahr-edge-cue--left"></span>
    <span class="nyahr-edge-cue nyahr-edge-cue--bottom-left"></span>
    <span class="nyahr-edge-cue nyahr-edge-cue--bottom"></span>
    <span class="nyahr-edge-cue nyahr-edge-cue--right"></span>
  `;
  doc.body.appendChild(edgesEl);
  return edgesEl;
}

function removeEdgeIndicators(doc = globalThis.document) {
  const el = edgesEl || doc?.getElementById?.(AUTO_HIDE_EDGES_ID);
  el?.remove?.();
  edgesEl = null;
}

function clearAllReveals(doc = globalThis.document) {
  for (const zone of AUTO_HIDE_ZONES) {
    clearHideTimer(zone);
    revealedZones.delete(zone);
    applyZoneClass(zone, false, doc);
  }
}

export function isAutoHideEffective(state = getUiState(), doc = globalThis.document) {
  if (!state?.enabled || state.autoHideChrome !== true) return false;
  if (pinned) return false;
  if (isCinemaModeActive(doc)) return false;
  return true;
}

export function syncAutoHideChrome(state = getUiState(), doc = globalThis.document) {
  const effective = isAutoHideEffective(state, doc);
  if (!doc?.body?.classList) return effective;

  doc.body.classList.toggle(AUTO_HIDE_BODY_CLASS, effective);
  if (effective) {
    ensureEdgeIndicators(doc);
    // Keep any currently focused editable zone open immediately
    for (const zone of AUTO_HIDE_ZONES) {
      if (isZoneFocusLocked(zone, doc)) revealZone(zone, doc);
    }
  } else {
    clearAllReveals(doc);
    removeEdgeIndicators(doc);
  }
  return effective;
}

export function setAutoHidePinned(nextPinned, { notify = false, doc = globalThis.document } = {}) {
  pinned = Boolean(nextPinned);
  const effective = syncAutoHideChrome(getUiState(), doc);
  if (notify && globalThis.ui?.notifications?.info) {
    globalThis.ui.notifications.info(
      pinned
        ? localize("NYAHR_UI.AutoHide.PinnedNotify", "UI chrome pinned visible (press Alt+U to resume auto-hide).")
        : localize("NYAHR_UI.AutoHide.UnpinnedNotify", "Auto-hide resumed (hover screen edges to reveal, press Alt+U to pin).")
    );
  }
  return { pinned, effective };
}

export function toggleAutoHidePinned({ notify = true, doc = globalThis.document } = {}) {
  return setAutoHidePinned(!pinned, { notify, doc });
}

function handlePointerMove(ev, doc = globalThis.document) {
  if (!doc?.body?.classList?.contains?.(AUTO_HIDE_BODY_CLASS)) return;
  const win = globalThis.window;
  const vw = Number(win?.innerWidth) || 1920;
  const vh = Number(win?.innerHeight) || 1080;

  const activeZones = new Set(detectPointerEdgeZones({ x: ev.clientX, y: ev.clientY, width: vw, height: vh }));
  const targetZone = detectElementZone(ev.target);
  if (targetZone) activeZones.add(targetZone);

  for (const zone of revealedZones) {
    if (!activeZones.has(zone) && isPointerInsideRevealedZoneBox(zone, ev.clientX, ev.clientY, doc)) {
      activeZones.add(zone);
    }
  }

  const delayMs = getAutoHideDelayMs();
  for (const zone of AUTO_HIDE_ZONES) {
    if (activeZones.has(zone) || isZoneFocusLocked(zone, doc)) {
      revealZone(zone, doc);
    } else {
      scheduleHideZone(zone, doc, delayMs);
    }
  }
}

export function installAutoHideChrome(doc = globalThis.document) {
  if (installed) {
    syncAutoHideChrome(getUiState(), doc);
    return false;
  }
  if (!doc?.addEventListener) return false;
  installed = true;

  pointerMoveHandler = (ev) => handlePointerMove(ev, doc);
  pointerDownHandler = () => { pointerDownActive = true; };
  pointerUpHandler = () => { pointerDownActive = false; };
  dragStartHandler = () => { draggingActive = true; };
  dragEndHandler = () => { draggingActive = false; };
  mouseLeaveHandler = () => {
    if (!doc?.body?.classList?.contains?.(AUTO_HIDE_BODY_CLASS)) return;
    for (const zone of AUTO_HIDE_ZONES) scheduleHideZone(zone, doc);
  };
  focusInHandler = (ev) => {
    if (!doc?.body?.classList?.contains?.(AUTO_HIDE_BODY_CLASS)) return;
    if (!isEditableElement(ev.target)) return;
    const zone = detectElementZone(ev.target);
    if (zone) revealZone(zone, doc);
  };
  focusOutHandler = () => {
    if (!doc?.body?.classList?.contains?.(AUTO_HIDE_BODY_CLASS)) return;
    for (const zone of AUTO_HIDE_ZONES) {
      if (!isZoneFocusLocked(zone, doc)) scheduleHideZone(zone, doc);
    }
  };
  keyDownHandler = (ev) => {
    if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
    if (String(ev.code || "").toLowerCase() !== "keyu" && String(ev.key || "").toLowerCase() !== "u") return;
    if (isEditableElement(ev.target)) return;
    const state = getUiState();
    if (!state?.enabled || state.autoHideChrome !== true) return;
    ev.preventDefault();
    toggleAutoHidePinned({ notify: true, doc });
  };

  doc.addEventListener("pointermove", pointerMoveHandler, { passive: true });
  doc.addEventListener("pointerdown", pointerDownHandler, { passive: true });
  doc.addEventListener("pointerup", pointerUpHandler, { passive: true });
  doc.addEventListener("dragstart", dragStartHandler, { passive: true });
  doc.addEventListener("dragend", dragEndHandler, { passive: true });
  doc.addEventListener("focusin", focusInHandler, { passive: true });
  doc.addEventListener("focusout", focusOutHandler, { passive: true });
  doc.addEventListener("keydown", keyDownHandler);
  doc.documentElement?.addEventListener?.("mouseleave", mouseLeaveHandler, { passive: true });

  if (typeof globalThis.MutationObserver === "function" && doc.body) {
    bodyObserver = new globalThis.MutationObserver(() => {
      const shouldBeActive = isAutoHideEffective(getUiState(), doc);
      const hasCls = doc.body.classList.contains(AUTO_HIDE_BODY_CLASS);
      if (shouldBeActive !== hasCls) {
        syncAutoHideChrome(getUiState(), doc);
      }
    });
    bodyObserver.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  }

  syncAutoHideChrome(getUiState(), doc);
  return true;
}

export function getAutoHideStats(state = getUiState(), doc = globalThis.document) {
  return {
    installed,
    enabled: Boolean(state?.enabled && state.autoHideChrome === true),
    effective: isAutoHideEffective(state, doc),
    pinned,
    cinemaModeYielded: isCinemaModeActive(doc),
    hideDelayMs: getAutoHideDelayMs(state),
    revealedZones: [...revealedZones]
  };
}

export function resetAutoHideForTests(doc = globalThis.document) {
  clearAllReveals(doc);
  removeEdgeIndicators(doc);
  bodyObserver?.disconnect?.();
  bodyObserver = null;
  if (doc?.removeEventListener) {
    if (pointerMoveHandler) doc.removeEventListener("pointermove", pointerMoveHandler);
    if (pointerDownHandler) doc.removeEventListener("pointerdown", pointerDownHandler);
    if (pointerUpHandler) doc.removeEventListener("pointerup", pointerUpHandler);
    if (dragStartHandler) doc.removeEventListener("dragstart", dragStartHandler);
    if (dragEndHandler) doc.removeEventListener("dragend", dragEndHandler);
    if (focusInHandler) doc.removeEventListener("focusin", focusInHandler);
    if (focusOutHandler) doc.removeEventListener("focusout", focusOutHandler);
    if (keyDownHandler) doc.removeEventListener("keydown", keyDownHandler);
    if (mouseLeaveHandler) doc.documentElement?.removeEventListener?.("mouseleave", mouseLeaveHandler);
  }
  doc?.body?.classList?.remove?.(AUTO_HIDE_BODY_CLASS);
  installed = false;
  pinned = false;
  pointerDownActive = false;
  draggingActive = false;
}
