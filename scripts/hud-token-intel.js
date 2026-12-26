/**
 * NYAHR Tactical UI — Built-in Token Distance & Health Status Hover HUD
 *
 * Replaces pf2e-hud's hovered token distance (PF2e 5-10-5 grid feet + elevation delta)
 * and 6-tier semantic health status indicator. Purely event-driven (zero idle rAF,
 * zero setInterval), skips NYAHR helper sub-tokens, automatically yields to pf2e-hud
 * while pf2e-hud's corresponding tooltip features are enabled, and defers cleanly on
 * the currently XCOM-targeted token to prevent visual duplication.
 */

import { getUiState } from "./settings.js";
import { localizeHealthTier } from "./i18n.js";
import {
  classifyTokenHealth,
  invalidatePf2eHudYieldCache,
  isHelperSubTokenDoc,
  shouldYieldToPf2eHud
} from "./tactical-hud-math.js";

const ROOT_ID = "nyahr-hud-token-intel";

let installed = false;
let rootEl = null;
let hoveredToken = null;
let lastRefTokenId = null;
let lastHtmlSignature = "";
let lastPosSignature = "";
let lastOffscreen = false;
let domWriteCount = 0;
let resizeHandler = null;
let xcomTargetIdProvider = () => null;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function roundCleanDistance(value) {
  if (!Number.isFinite(value)) return null;
  const rounded = Math.round(value * 10) / 10;
  return Object.is(rounded, -0) ? 0 : rounded;
}

function isTokenHiddenFromUser(token) {
  if (!token || token.destroyed) return true;
  if (token.visible === false) return true;
  const isGM = Boolean(globalThis.game?.user?.isGM);
  if (!isGM && token.document?.hidden) return true;
  return false;
}

export function setXcomActiveTargetProvider(fn) {
  if (typeof fn === "function") xcomTargetIdProvider = fn;
}

function getReferenceToken(targetToken) {
  const tokens = globalThis.canvas?.tokens;
  if (!tokens) return null;

  const controlled = (tokens.controlled || []).filter(
    (t) => t && !t.destroyed && t.id !== targetToken?.id && !isHelperSubTokenDoc(t)
  );
  if (controlled.length > 0) return controlled[0];

  const charActor = globalThis.game?.user?.character;
  if (charActor?.getActiveTokens) {
    const owned = charActor
      .getActiveTokens(true)
      .find((t) => t && !t.destroyed && t.id !== targetToken?.id && !isHelperSubTokenDoc(t));
    if (owned) return owned;
  }

  return null;
}

function measureTokenDistanceFt(refToken, targetToken) {
  if (!refToken || !targetToken || refToken.id === targetToken.id) return null;
  try {
    if (typeof refToken.distanceTo === "function") {
      const d = Number(refToken.distanceTo(targetToken));
      if (Number.isFinite(d)) return roundCleanDistance(d);
    }
  } catch {
    /* fallback below */
  }
  try {
    const rawGridDist = Number(globalThis.canvas?.scene?.grid?.distance);
    const gridDist = Number.isFinite(rawGridDist) && rawGridDist > 0 ? rawGridDist : 5;
    const rawGridSize = Number(globalThis.canvas?.scene?.grid?.size);
    const gridSize = Number.isFinite(rawGridSize) && rawGridSize > 0 ? rawGridSize : 100;
    const dx = Math.abs((targetToken.center?.x || 0) - (refToken.center?.x || 0)) / gridSize;
    const dy = Math.abs((targetToken.center?.y || 0) - (refToken.center?.y || 0)) / gridSize;
    const diag = Math.min(dx, dy);
    const straight = Math.max(dx, dy) - diag;
    const approxSquares = straight + Math.floor(diag * 1.5);
    return roundCleanDistance(approxSquares * gridDist);
  } catch {
    return null;
  }
}

export function canPlayerSeeExactHp(token) {
  if (!token) return false;
  const g = globalThis.game;
  if (g?.user?.isGM) return true;

  const actor = token.actor;
  if (!actor) return false;
  if (actor.isOwner === true) return true;

  const doc = token.document;
  if (!doc) return false;

  const friendlyDisp = Number.isFinite(Number(globalThis.CONST?.TOKEN_DISPOSITIONS?.FRIENDLY))
    ? Number(globalThis.CONST.TOKEN_DISPOSITIONS.FRIENDLY)
    : 1;
  const disp = Number(doc.disposition ?? 0);
  if (!Number.isFinite(disp) || disp < friendlyDisp) return false;

  const M = globalThis.CONST?.TOKEN_DISPLAY_MODES;
  const mode = doc.displayBars;
  if (!M || typeof mode !== "number" || !Number.isFinite(mode)) return false;

  const barVisibleToAll =
    (typeof M.ALWAYS === "number" && mode === M.ALWAYS) ||
    (typeof M.HOVER === "number" && mode === M.HOVER);
  if (!barVisibleToAll) return false;

  // When bar attribute config is present on the document, confirm a bar actually displays HP
  if ("bar1" in doc || "bar2" in doc) {
    const b1 = String(doc.bar1?.attribute || "").toLowerCase();
    const b2 = String(doc.bar2?.attribute || "").toLowerCase();
    if (!b1.includes("hp") && !b2.includes("hp")) return false;
  }

  return true;
}

function readTokenHealth(token) {
  const actor = token?.actor;
  if (!actor) return null;
  const hp = actor.hitPoints || actor.system?.attributes?.hp;
  if (!hp || !Number.isFinite(Number(hp.max)) || Number(hp.max) <= 0) return null;

  return classifyTokenHealth({
    value: Number(hp.value ?? 0),
    max: Number(hp.max ?? 0),
    temp: Number(hp.temp ?? 0),
    isDead: Boolean(actor.isDead)
  });
}

function computeTokenScreenBounds(token) {
  const stage = globalThis.canvas?.stage;
  if (!token || !stage?.worldTransform) return null;

  const x = Number(token.x ?? token.document?.x ?? 0);
  const y = Number(token.y ?? token.document?.y ?? 0);
  const gridSize = Number(globalThis.canvas?.scene?.grid?.size) || 100;
  const w = Number(token.w ?? 0) || Number(token.document?.width || 1) * gridSize;
  const h = Number(token.h ?? 0) || Number(token.document?.height || 1) * gridSize;
  if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(w) || !Number.isFinite(h)) {
    return null;
  }

  const wt = stage.worldTransform;
  const tl = wt.apply({ x, y });
  const br = wt.apply({ x: x + w, y: y + h });
  if (!Number.isFinite(tl?.x) || !Number.isFinite(tl?.y) || !Number.isFinite(br?.x) || !Number.isFinite(br?.y)) {
    return null;
  }

  const canvasEl = globalThis.canvas?.app?.view || globalThis.document?.getElementById?.("board");
  const offset = canvasEl?.getBoundingClientRect?.() || { left: 0, top: 0 };

  return {
    left: offset.left + Math.min(tl.x, br.x),
    right: offset.left + Math.max(tl.x, br.x),
    top: offset.top + Math.min(tl.y, br.y),
    bottom: offset.top + Math.max(tl.y, br.y),
    cx: offset.left + (tl.x + br.x) / 2,
    cy: offset.top + (tl.y + br.y) / 2
  };
}

function ensureElement() {
  const doc = globalThis.document;
  if (!doc?.body) return null;
  if (rootEl && rootEl.isConnected) return rootEl;

  const existing = doc.getElementById(ROOT_ID);
  if (existing) existing.remove();

  const el = doc.createElement("div");
  el.id = ROOT_ID;
  el.className = "nyahr-hud-token-intel";
  el.setAttribute("aria-hidden", "true");
  el.hidden = true;
  doc.body.appendChild(el);
  rootEl = el;
  lastHtmlSignature = "";
  lastPosSignature = "";
  lastOffscreen = false;
  return el;
}

export function hideTokenIntel() {
  lastHtmlSignature = "";
  lastPosSignature = "";
  lastOffscreen = false;
  lastRefTokenId = null;
  if (rootEl) {
    if (!rootEl.hidden) rootEl.hidden = true;
    if (rootEl.style.visibility) rootEl.style.visibility = "";
    if (rootEl.innerHTML !== "") rootEl.innerHTML = "";
  }
}

/**
 * Lightweight screen-coordinate update used on canvasPan / refreshToken / resize.
 * Never rewrites innerHTML and only mutates style.left/top when rounded pixels change.
 */
export function updateIntelPosition(token = hoveredToken, precomputedBounds = null) {
  if (!rootEl || rootEl.hidden || !token) return false;

  if (isTokenHiddenFromUser(token) || isHelperSubTokenDoc(token)) {
    if (token.destroyed && hoveredToken?.id === token.id) hoveredToken = null;
    hideTokenIntel();
    return false;
  }

  if (xcomTargetIdProvider() === token.id) {
    hideTokenIntel();
    return false;
  }

  const bounds = precomputedBounds || computeTokenScreenBounds(token);
  if (!bounds) {
    hideTokenIntel();
    return false;
  }

  const vw = globalThis.window?.innerWidth || 1920;
  const vh = globalThis.window?.innerHeight || 1080;

  const offscreen = bounds.right < -40 || bounds.left > vw + 40 || bounds.bottom < -40 || bounds.top > vh + 40;
  if (offscreen) {
    if (!lastOffscreen) {
      rootEl.style.visibility = "hidden";
      lastOffscreen = true;
    }
    return false;
  }
  if (lastOffscreen) {
    rootEl.style.visibility = "";
    lastOffscreen = false;
  }

  const rect = rootEl.getBoundingClientRect?.() || { width: 120, height: 26 };
  const pillW = rect.width || 120;
  const pillH = rect.height || 26;
  const halfW = pillW / 2;
  const left = Math.max(10, Math.min(vw - pillW - 10, bounds.cx - halfW));
  let top = bounds.top - pillH - 10;
  if (top < 12) {
    top = Math.min(vh - pillH - 12, bounds.bottom + 10);
  }

  const rx = Math.round(left);
  const ry = Math.round(top);
  const posSig = `${rx},${ry}`;
  if (posSig !== lastPosSignature) {
    lastPosSignature = posSig;
    rootEl.style.left = `${rx}px`;
    rootEl.style.top = `${ry}px`;
  }
  return true;
}

export function renderTokenIntel(state = getUiState()) {
  if (!hoveredToken || isTokenHiddenFromUser(hoveredToken) || !state?.enabled) {
    if (hoveredToken?.destroyed) hoveredToken = null;
    hideTokenIntel();
    return false;
  }
  if (isHelperSubTokenDoc(hoveredToken)) {
    hideTokenIntel();
    return false;
  }

  // Defer cleanly when this exact token already has the XCOM targeting card active
  if (xcomTargetIdProvider() === hoveredToken.id) {
    hideTokenIntel();
    return false;
  }

  const g = globalThis.game;
  const showDistance =
    state.hudDistanceEnabled &&
    !shouldYieldToPf2eHud("distance", { gameRef: g, forceOverride: state.hudOverridePf2eHud });
  const showHealth =
    state.hudHealthEnabled &&
    !shouldYieldToPf2eHud("health", { gameRef: g, forceOverride: state.hudOverridePf2eHud });

  if (!showDistance && !showHealth) {
    hideTokenIntel();
    return false;
  }

  const chips = [];
  let nextRefId = null;

  if (showDistance) {
    const refToken = getReferenceToken(hoveredToken);
    nextRefId = refToken?.id || null;
    const distFt = measureTokenDistanceFt(refToken, hoveredToken);
    if (distFt !== null) {
      const units = String(globalThis.canvas?.scene?.grid?.units || "ft").trim() || "ft";
      const safeUnits = escapeHtml(units);
      const refElev = Number(refToken?.document?.elevation ?? 0);
      const tgtElev = Number(hoveredToken?.document?.elevation ?? 0);
      const elevDelta =
        Number.isFinite(refElev) && Number.isFinite(tgtElev)
          ? roundCleanDistance(tgtElev - refElev)
          : 0;
      const elevStr =
        elevDelta > 0
          ? ` ▲+${elevDelta}${safeUnits}`
          : elevDelta < 0
            ? ` ▼${elevDelta}${safeUnits}`
            : "";
      chips.push(
        `<span class="nyahr-ti-chip nyahr-ti-chip--dist"><i class="fa-solid fa-ruler-horizontal" aria-hidden="true"></i><span>${distFt} ${safeUnits}${elevStr}</span></span>`
      );
    }
  }
  lastRefTokenId = nextRefId;

  if (showHealth) {
    const health = readTokenHealth(hoveredToken);
    if (health) {
      const showExact = canPlayerSeeExactHp(hoveredToken);
      const exactPart = showExact ? ` <em class="nyahr-ti-hp-num">${health.value}/${health.max}</em>` : "";
      const tempPart = showExact && health.temp > 0 ? ` <em class="nyahr-ti-hp-temp">+${health.temp}</em>` : "";
      chips.push(
        `<span class="nyahr-ti-chip nyahr-ti-chip--health nyahr-ti-tier--${health.id}"><span class="nyahr-ti-dot"></span><span>${escapeHtml(localizeHealthTier(health))}</span>${exactPart}${tempPart}</span>`
      );
    }
  }

  if (chips.length === 0) {
    hideTokenIntel();
    return false;
  }

  const bounds = computeTokenScreenBounds(hoveredToken);
  if (!bounds) {
    hideTokenIntel();
    return false;
  }

  const el = ensureElement();
  if (!el) return false;

  const nextHtml = chips.join("");
  if (nextHtml !== lastHtmlSignature) {
    el.innerHTML = nextHtml;
    lastHtmlSignature = nextHtml;
    lastPosSignature = "";
    domWriteCount++;
  }
  if (el.hidden) {
    el.hidden = false;
  }

  return updateIntelPosition(hoveredToken, bounds);
}

export function syncTokenIntel(state = getUiState()) {
  if (!state?.enabled || (!state.hudDistanceEnabled && !state.hudHealthEnabled)) {
    hideTokenIntel();
    return false;
  }
  return renderTokenIntel(state);
}

export function installTokenIntel() {
  if (installed) {
    syncTokenIntel();
    return;
  }
  installed = true;

  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("hoverToken", (token, hovered) => {
      if (hovered) {
        hoveredToken = token;
        renderTokenIntel();
      } else if (hoveredToken && hoveredToken.id === token?.id) {
        hoveredToken = null;
        hideTokenIntel();
      }
    });

    H.on("canvasPan", () => {
      if (hoveredToken) updateIntelPosition();
    });

    H.on("refreshToken", (token) => {
      if (!hoveredToken || !token || token.id !== hoveredToken.id) return;
      if (isTokenHiddenFromUser(token)) {
        if (token.destroyed) hoveredToken = null;
        hideTokenIntel();
        return;
      }
      updateIntelPosition(token);
    });

    H.on("controlToken", () => {
      if (hoveredToken) renderTokenIntel();
    });

    H.on("targetToken", (user, token) => {
      const localId = globalThis.game?.user?.id;
      if (localId && user?.id && user.id !== localId) return;
      if (hoveredToken && token?.id === hoveredToken.id) {
        renderTokenIntel();
      }
    });

    H.on("updateToken", (doc) => {
      if (!hoveredToken || !doc) return;
      if (doc.id === hoveredToken.id) {
        if (isTokenHiddenFromUser(hoveredToken)) {
          hideTokenIntel();
        } else {
          renderTokenIntel();
        }
        return;
      }
      if (lastRefTokenId && doc.id === lastRefTokenId) {
        renderTokenIntel();
      }
    });

    H.on("deleteToken", (doc) => {
      if (!hoveredToken || !doc) return;
      if (doc.id === hoveredToken.id) {
        hoveredToken = null;
        hideTokenIntel();
        return;
      }
      if (lastRefTokenId && doc.id === lastRefTokenId) {
        renderTokenIntel();
      }
    });

    H.on("updateActor", (actor) => {
      if (hoveredToken && actor?.id && actor.id === hoveredToken.actor?.id) {
        renderTokenIntel();
      }
    });

    const onPf2eHudSettingDelta = (keyOrDoc) => {
      const key = String(typeof keyOrDoc === "string" ? keyOrDoc : keyOrDoc?.key || "");
      if (key.startsWith("pf2e-hud.")) {
        invalidatePf2eHudYieldCache();
        syncTokenIntel();
      }
    };
    H.on("updateSetting", onPf2eHudSettingDelta);
    H.on("clientSettingChanged", onPf2eHudSettingDelta);

    H.on("canvasTearDown", () => {
      hoveredToken = null;
      hideTokenIntel();
    });
  }

  if (typeof globalThis.window?.addEventListener === "function") {
    resizeHandler = () => {
      if (hoveredToken) updateIntelPosition();
    };
    globalThis.window.addEventListener("resize", resizeHandler, { passive: true });
  }
}

export function resetTokenIntelForTests() {
  installed = false;
  hoveredToken = null;
  lastRefTokenId = null;
  lastHtmlSignature = "";
  lastPosSignature = "";
  lastOffscreen = false;
  domWriteCount = 0;
  if (rootEl) {
    try {
      rootEl.remove?.();
    } catch {
      /* ignore */
    }
    rootEl = null;
  }
}

export function getTokenIntelStats() {
  const state = getUiState();
  return {
    installed,
    visible: Boolean(rootEl && !rootEl.hidden && !lastOffscreen),
    hoveredTokenId: hoveredToken?.id || null,
    domWriteCount,
    distanceYielded: shouldYieldToPf2eHud("distance", { forceOverride: state.hudOverridePf2eHud }),
    healthYielded: shouldYieldToPf2eHud("health", { forceOverride: state.hudOverridePf2eHud })
  };
}
