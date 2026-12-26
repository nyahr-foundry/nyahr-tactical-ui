/**
 * NYAHR Tactical UI — Zero-Idle Dynamic Motion & Pause Overlay Director
 *
 * Performance Invariant:
 * - Tracks open window IDs so in-place re-renders (HP edits, checkbox toggles,
 *   drag-sort) NEVER replay window open animations or boot-scan video overlays.
 * - Boot-scan <video> plays once (~850ms) on freshly opened sheets, immediately
 *   pauses, clears src, and detaches from DOM so idle GPU decode = 0.00%.
 */

import { MOTION_MODES, VIDEO_ASSETS, IMAGE_ASSETS } from "./constants.js";
import { getUiState } from "./settings.js";

const BOOT_SCAN_SAFETY_MS = 1050;
const WINDOW_ANIM_MS = 360;
const LOGO_GLITCH_MS = 460;
const TAB_ANIM_MS = 190;
const CHAT_ANIM_MS = 230;

const openWindowIds = new Set();
let activeBootVideos = 0;
let activeCssAnimations = 0;
const pauseListeners = new Set();

function prefersReducedMotion() {
  try {
    return globalThis.window?.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true;
  } catch {
    return false;
  }
}

export function getEffectiveMotionMode(state = getUiState()) {
  if (!state?.enabled) return MOTION_MODES.OFF;
  if (prefersReducedMotion()) return MOTION_MODES.OFF;
  return state.motion || MOTION_MODES.FULL;
}

export function markWindowClosed(windowId) {
  if (!windowId) return;
  openWindowIds.delete(String(windowId));
}

export function isWindowFreshOpen(windowId) {
  if (!windowId) return true;
  const key = String(windowId);
  if (openWindowIds.has(key)) return false;
  openWindowIds.add(key);
  return true;
}

export function onPauseOverlaySync(listener) {
  if (typeof listener !== "function") return () => {};
  pauseListeners.add(listener);
  return () => pauseListeners.delete(listener);
}

/**
 * Play one-shot GPU reveal on freshly opened windows and optional boot-scan video on sheets.
 */
export function triggerWindowReveal(rootEl, { windowId = "", isSheet = false, isCharacterSheet = false } = {}) {
  if (!rootEl?.classList) return false;
  const state = getUiState();
  const mode = getEffectiveMotionMode(state);
  if (mode === MOTION_MODES.OFF) return false;

  const isFresh = isWindowFreshOpen(windowId);
  if (!isFresh) return false;

  // 1. Snappy GPU-composited window unfold
  rootEl.classList.remove("nui-anim-window-open");
  void rootEl.offsetWidth;
  rootEl.classList.add("nui-anim-window-open");
  activeCssAnimations++;

  let cleaned = false;
  const cleanupAnim = () => {
    if (cleaned) return;
    cleaned = true;
    rootEl.classList.remove("nui-anim-window-open");
    activeCssAnimations = Math.max(0, activeCssAnimations - 1);
  };
  rootEl.addEventListener("animationend", cleanupAnim, { once: true });
  globalThis.setTimeout(cleanupAnim, WINDOW_ANIM_MS);

  // 2. Character sheet logo signal lock-in & boot-scan video in Full motion tier
  if (mode === MOTION_MODES.FULL && isCharacterSheet && state.customLogo) {
    const logo = rootEl.querySelector?.("aside .logo");
    if (logo?.classList) {
      logo.classList.remove("nui-anim-logo-glitch");
      void logo.offsetWidth;
      logo.classList.add("nui-anim-logo-glitch");
      globalThis.setTimeout(() => logo.classList.remove("nui-anim-logo-glitch"), LOGO_GLITCH_MS);
    }
  }

  if (mode === MOTION_MODES.FULL && isSheet) {
    playOneShotBootScan(rootEl);
  }

  return true;
}

/**
 * Mounts an ephemeral 11KB VP9 WebM scanline sweep inside a sheet's window shell,
 * plays it once, and immediately tears down video decoding on finish.
 */
export function playOneShotBootScan(containerEl) {
  if (!containerEl || typeof globalThis.document === "undefined") return false;
  if (activeBootVideos >= 2) return false;

  const host = containerEl.querySelector?.(".window-content") || containerEl;
  if (!host) return false;

  const computedPos = globalThis.getComputedStyle?.(host)?.position;
  if (computedPos === "static") {
    host.style.position = "relative";
  }

  const video = globalThis.document.createElement("video");
  video.className = "nyahr-ui-boot-scan-video";
  video.muted = true;
  video.playsInline = true;
  video.autoplay = true;
  video.loop = false;
  video.preload = "auto";
  video.setAttribute("aria-hidden", "true");
  video.src = VIDEO_ASSETS.BOOT_SCAN;

  let disposed = false;
  const dispose = () => {
    if (disposed) return;
    disposed = true;
    activeBootVideos = Math.max(0, activeBootVideos - 1);
    try {
      video.pause();
      video.removeAttribute("src");
      video.load();
    } catch {
      /* ignore */
    }
    video.remove();
  };

  activeBootVideos++;
  video.addEventListener("ended", dispose, { once: true });
  video.addEventListener("error", dispose, { once: true });
  host.appendChild(video);

  const playPromise = video.play?.();
  if (playPromise && typeof playPromise.catch === "function") {
    playPromise.catch(dispose);
  }
  globalThis.setTimeout(dispose, BOOT_SCAN_SAFETY_MS);
  return true;
}

/**
 * Subtle one-shot horizontal slide on newly activated sheet tab panel.
 */
export function triggerTabReveal(tabPanelEl) {
  if (!tabPanelEl?.classList) return false;
  if (getEffectiveMotionMode() === MOTION_MODES.OFF) return false;

  tabPanelEl.classList.remove("nui-anim-tab-enter");
  void tabPanelEl.offsetWidth;
  tabPanelEl.classList.add("nui-anim-tab-enter");
  globalThis.setTimeout(() => tabPanelEl.classList.remove("nui-anim-tab-enter"), TAB_ANIM_MS);
  return true;
}

/**
 * Subtle one-shot comms packet slide for newly rendered live chat messages.
 */
export function triggerChatReveal(msgEl) {
  if (!msgEl?.classList) return false;
  if (getEffectiveMotionMode() === MOTION_MODES.OFF) return false;

  msgEl.classList.add("nui-anim-chat-new");
  globalThis.setTimeout(() => msgEl.classList.remove("nui-anim-chat-new"), CHAT_ANIM_MS);
  return true;
}

/**
 * Idempotently enhance Foundry's #pause element with the tactical standby wordmark.
 */
export function syncPauseOverlay(doc = globalThis.document, stateOverride = null) {
  const pauseEl = doc?.getElementById?.("pause");
  const state = stateOverride || getUiState();
  const isPaused = Boolean(pauseEl?.classList?.contains?.("paused") || globalThis.game?.paused);
  const pauseTextActive = Boolean(globalThis.game?.modules?.get?.("pause-text")?.active);
  const showingPauseLogo = Boolean(pauseEl && state.enabled && state.customPause && !pauseTextActive);

  if (pauseEl) {
    const existingLogo = pauseEl.querySelector(".nyahr-pause-logo");
    const existingMeta = pauseEl.querySelector(".nyahr-pause-meta");

    if (!showingPauseLogo) {
      existingLogo?.remove();
      existingMeta?.remove();
    } else {
      const expectedSrc = IMAGE_ASSETS.LOGO_BANNER;
      const expectedAlt = "NYAHR Tactical UI";
      const i18n = globalThis.game?.i18n;
      const expectedMeta = i18n?.has?.("NYAHR_UI.Pause.Subtitle")
        ? i18n.localize("NYAHR_UI.Pause.Subtitle")
        : "PAUSED // STANDBY";

      if (!existingLogo) {
        const logoImg = doc.createElement("img");
        logoImg.className = "nyahr-pause-logo";
        logoImg.src = expectedSrc;
        logoImg.alt = expectedAlt;
        pauseEl.appendChild(logoImg);
      } else {
        if (existingLogo.src !== expectedSrc) existingLogo.src = expectedSrc;
        if (existingLogo.alt !== expectedAlt) existingLogo.alt = expectedAlt;
      }

      if (!existingMeta) {
        const meta = doc.createElement("div");
        meta.className = "nyahr-pause-meta";
        meta.textContent = expectedMeta;
        pauseEl.appendChild(meta);
      } else if (existingMeta.textContent !== expectedMeta) {
        existingMeta.textContent = expectedMeta;
      }
    }
  }

  for (const fn of pauseListeners) {
    try {
      fn({ isPaused, showingPauseLogo, state });
    } catch {
      /* isolate listener errors */
    }
  }
}

export function getMotionStats() {
  return {
    trackedOpenWindows: openWindowIds.size,
    activeBootVideos,
    activeCssAnimations,
    effectiveMode: getEffectiveMotionMode()
  };
}

export function resetMotionStateForTests() {
  openWindowIds.clear();
  activeBootVideos = 0;
  activeCssAnimations = 0;
}
