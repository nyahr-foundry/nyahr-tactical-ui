/**
 * NYAHR Tactical UI — Left-Flank Live Chat Message Popout (#nyahr-chat-left-popout)
 *
 * Whenever a live chat message arrives, pops a crisp, theme-matched floating card
 * just to the LEFT of the right sidebar (or near the right viewport edge when
 * `autoHideChrome` is collapsed) so players and GMs can read incoming rolls,
 * damage cards, and messages comfortably even when the Chat sidebar tab is tight.
 *
 * Anti-clutter & performance guarantees:
 * - Zero history spam on world load (ignores messages <1.5s after ready or >6s old)
 * - Auto-deduplicates against Foundry's native `#chat-notifications` when visible
 * - Capped at 3 visible cards max; hover pauses countdown cleanly
 * - Forwards clicks on PF2e interactive buttons back to the live `#chat` card
 * - Yields automatically to `nyahr-cinematic-view` cinema mode
 * - Zero setInterval, zero backdrop-filter, pure GPU transform/opacity transitions
 */

import { getUiState } from "./settings.js";
import { AUTO_HIDE_BODY_CLASS, isCinemaModeActive } from "./auto-hide-chrome.js";
import { localize } from "./i18n.js";

export const CHAT_POPOUT_ID = "nyahr-chat-left-popout";
export const DEFAULT_POPOUT_SEC = 8;
export const MIN_POPOUT_SEC = 3;
export const MAX_POPOUT_SEC = 20;
export const MAX_VISIBLE_CARDS = 3;
const RESUME_GRACE_MS = 1200;
const FADE_OUT_MS = 220;

let installed = false;
let hostEl = null;
let resizeHandler = null;
let bodyObserver = null;
const activeCards = new Map(); // messageId -> { el, timerId, remainingMs, startedAt, paused, fadeTimerId }

export function getChatPopoutDurationMs(state = getUiState()) {
  const rawSec = Number(state?.chatLeftPopoutSec);
  const sec = Number.isFinite(rawSec)
    ? Math.max(MIN_POPOUT_SEC, Math.min(MAX_POPOUT_SEC, Math.round(rawSec)))
    : DEFAULT_POPOUT_SEC;
  return sec * 1000;
}

function isNativeChatNotificationsShowingMessage(messageId, doc = globalThis.document) {
  if (!messageId || !doc?.querySelector) return false;
  const nativeBox = doc.getElementById?.("chat-notifications");
  if (!nativeBox) return false;
  // If auto-hide currently hides the right zone off-screen, native #chat-notifications is invisible
  const autoHidden = Boolean(
    doc.body?.classList?.contains?.(AUTO_HIDE_BODY_CLASS) &&
    !doc.body?.classList?.contains?.("nyahr-reveal-right")
  );
  if (autoHidden) return false;
  return Boolean(nativeBox.querySelector(`.chat-message[data-message-id="${messageId}"]`));
}

/**
 * Pure predicate deciding whether a rendered chat message should pop a left-flank card.
 */
export function shouldPushChatPopout({
  state = getUiState(),
  message = null,
  readyTimestampMs = 0,
  now = Date.now(),
  doc = globalThis.document
} = {}) {
  if (!state?.enabled || state.chatLeftPopout !== true) return false;
  if (isCinemaModeActive(doc)) return false;
  if (!message) return false;
  if (message.visible === false) return false;
  if (readyTimestampMs > 0 && now - readyTimestampMs < 1500) return false;

  const createdAt = Number(message.timestamp || 0);
  if (createdAt > 0 && now - createdAt > 6000) return false;

  const msgId = String(message.id || message._id || "");
  if (!msgId) return false;
  if (isNativeChatNotificationsShowingMessage(msgId, doc)) return false;
  return true;
}

function ensurePopoutHost(doc = globalThis.document) {
  if (!doc?.body) return null;
  if (hostEl && hostEl.isConnected) return hostEl;
  const existing = doc.getElementById?.(CHAT_POPOUT_ID);
  if (existing) {
    hostEl = existing;
    return hostEl;
  }
  hostEl = doc.createElement("aside");
  hostEl.id = CHAT_POPOUT_ID;
  hostEl.className = "nyahr-chat-popout";
  hostEl.setAttribute("aria-live", "polite");
  hostEl.setAttribute("aria-label", localize("NYAHR_UI.ChatPopout.AriaLabel", "Live chat popout messages"));
  doc.body.appendChild(hostEl);
  syncChatPopoutPosition(doc);
  return hostEl;
}

/**
 * Keep the left-flank popout anchored neatly just outside the visible right sidebar
 * (or near the viewport right edge when auto-hide collapses the sidebar).
 */
export function syncChatPopoutPosition(doc = globalThis.document) {
  const container = hostEl || doc?.getElementById?.(CHAT_POPOUT_ID);
  if (!container) return;

  const bodyCls = doc?.body?.classList;
  const isRightAutoHidden = Boolean(
    bodyCls?.contains?.(AUTO_HIDE_BODY_CLASS) &&
    !bodyCls?.contains?.("nyahr-reveal-right")
  );

  let rightOffsetPx = 16;
  if (!isRightAutoHidden) {
    const sidebar = doc.getElementById?.("sidebar");
    const rect = typeof sidebar?.getBoundingClientRect === "function"
      ? sidebar.getBoundingClientRect()
      : null;
    const vw = Number(globalThis.window?.innerWidth) || 0;
    if (rect && rect.width > 0 && vw > 0 && rect.left < vw) {
      rightOffsetPx = Math.max(16, Math.round(vw - rect.left + 12));
    } else {
      rightOffsetPx = 360;
    }
  }

  if (typeof container.style?.setProperty === "function") {
    container.style.setProperty("--nyahr-popout-right", `${rightOffsetPx}px`);
  }
  container.classList?.toggle?.("is-edge-docked", isRightAutoHidden);
}

function clearCardTimers(record) {
  if (!record) return;
  if (record.timerId != null) {
    globalThis.clearTimeout?.(record.timerId);
    record.timerId = null;
  }
  if (record.fadeTimerId != null) {
    globalThis.clearTimeout?.(record.fadeTimerId);
    record.fadeTimerId = null;
  }
}

export function dismissPopoutCard(messageId, { immediate = false } = {}) {
  const key = String(messageId || "");
  const record = activeCards.get(key);
  if (!record) return false;
  clearCardTimers(record);
  activeCards.delete(key);

  if (immediate || !record.el?.classList) {
    record.el?.remove?.();
    return true;
  }
  record.el.classList.add("is-leaving");
  record.fadeTimerId = globalThis.setTimeout(() => {
    record.el?.remove?.();
  }, FADE_OUT_MS);
  return true;
}

function armCardDismissTimer(messageId, record) {
  clearCardTimers(record);
  if (record.paused) return;
  record.startedAt = Date.now();
  const wait = Math.max(400, Number(record.remainingMs) || 400);
  record.timerId = globalThis.setTimeout(() => {
    dismissPopoutCard(messageId);
  }, wait);
}

function forwardInteractiveClick(ev, messageId, cardEl, doc = globalThis.document) {
  const btn = ev.target?.closest?.("button, a[data-action], a.content-link, .dice-roll");
  if (!btn || btn.closest(".nyahr-chat-popout__close")) return;

  const liveMsg = doc?.querySelector?.(`#chat .chat-message[data-message-id="${messageId}"]`);
  if (!liveMsg) return;

  // Toggle inline dice tooltip locally when clicking dice roll header
  if (btn.classList?.contains?.("dice-roll")) {
    const tip = btn.querySelector?.(".dice-tooltip");
    if (tip) {
      tip.classList.toggle("expanded");
      tip.style.display = tip.classList.contains("expanded") ? "block" : "";
    }
    return;
  }

  // Forward action button click to the real live chat message card in #chat
  const action = btn.dataset?.action;
  let targetBtn = null;
  if (action) {
    const sameActionAll = [...(cardEl.querySelectorAll(`[data-action="${action}"]`) || [])];
    const idx = sameActionAll.indexOf(btn);
    const liveAll = [...(liveMsg.querySelectorAll(`[data-action="${action}"]`) || [])];
    targetBtn = liveAll[idx] || liveAll[0] || null;
  }
  if (!targetBtn) {
    const allCardBtns = [...(cardEl.querySelectorAll("button:not(.nyahr-chat-popout__close)") || [])];
    const idx = allCardBtns.indexOf(btn);
    const allLiveBtns = [...(liveMsg.querySelectorAll("button:not(.message-delete)") || [])];
    if (idx >= 0 && allLiveBtns[idx]) targetBtn = allLiveBtns[idx];
  }
  if (targetBtn && typeof targetBtn.click === "function") {
    ev.preventDefault();
    ev.stopPropagation();
    targetBtn.click();
  }
}

function buildPopoutCardElement(messageId, sourceEl, doc = globalThis.document) {
  const wrapper = doc.createElement("div");
  wrapper.className = "nyahr-chat-popout__item";
  wrapper.dataset.popoutMessageId = messageId;

  const closeBtn = doc.createElement("button");
  closeBtn.type = "button";
  closeBtn.className = "nyahr-chat-popout__close";
  closeBtn.title = localize("NYAHR_UI.ChatPopout.Close", "Dismiss popout message");
  closeBtn.setAttribute("aria-label", localize("NYAHR_UI.ChatPopout.Close", "Dismiss popout message"));
  closeBtn.innerHTML = '<i class="fa-solid fa-xmark" aria-hidden="true"></i>';
  closeBtn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    dismissPopoutCard(messageId);
  });

  const cloned = typeof sourceEl?.cloneNode === "function" ? sourceEl.cloneNode(true) : null;
  if (cloned) {
    // Strip delete button so users never accidentally delete log entries from a toast
    cloned.querySelectorAll?.(".message-delete")?.forEach?.((n) => n.remove());
    cloned.classList?.add?.("nyahr-chat-popout__card");
    wrapper.appendChild(cloned);
  }
  wrapper.appendChild(closeBtn);
  return wrapper;
}

/**
 * Push a live chat message into the left-flank popout stream.
 */
export function pushChatPopoutCard(
  message,
  sourceEl,
  {
    state = getUiState(),
    doc = globalThis.document,
    now = Date.now(),
    readyTimestampMs = 0
  } = {}
) {
  if (!shouldPushChatPopout({ state, message, readyTimestampMs, now, doc })) return false;
  if (!sourceEl) return false;

  const container = ensurePopoutHost(doc);
  if (!container) return false;
  syncChatPopoutPosition(doc);

  const msgId = String(message.id || message._id);
  const durationMs = getChatPopoutDurationMs(state);

  // Replace existing popout card for same message id (e.g. edited roll/damage)
  if (activeCards.has(msgId)) {
    dismissPopoutCard(msgId, { immediate: true });
  }

  // Enforce max visible card cap (evict oldest)
  while (activeCards.size >= MAX_VISIBLE_CARDS) {
    const oldestId = activeCards.keys().next().value;
    if (!oldestId) break;
    dismissPopoutCard(oldestId, { immediate: true });
  }

  const cardEl = buildPopoutCardElement(msgId, sourceEl, doc);
  const record = {
    el: cardEl,
    timerId: null,
    fadeTimerId: null,
    remainingMs: durationMs,
    startedAt: now,
    paused: false
  };

  cardEl.addEventListener?.("pointerenter", () => {
    if (record.paused) return;
    record.paused = true;
    const elapsed = Date.now() - record.startedAt;
    record.remainingMs = Math.max(RESUME_GRACE_MS, record.remainingMs - elapsed);
    clearCardTimers(record);
  });

  cardEl.addEventListener?.("pointerleave", () => {
    if (!record.paused || !activeCards.has(msgId)) return;
    record.paused = false;
    record.remainingMs = Math.max(RESUME_GRACE_MS, record.remainingMs);
    armCardDismissTimer(msgId, record);
  });

  cardEl.addEventListener?.("click", (ev) => {
    forwardInteractiveClick(ev, msgId, cardEl, doc);
  });

  activeCards.set(msgId, record);
  container.appendChild(cardEl);
  armCardDismissTimer(msgId, record);
  return true;
}

export function clearChatPopout(doc = globalThis.document) {
  for (const id of [...activeCards.keys()]) {
    dismissPopoutCard(id, { immediate: true });
  }
  const existing = hostEl || doc?.getElementById?.(CHAT_POPOUT_ID);
  if (existing) existing.remove();
  hostEl = null;
}

export function syncChatPopout(state = getUiState(), doc = globalThis.document) {
  if (!state?.enabled || state.chatLeftPopout !== true || isCinemaModeActive(doc)) {
    clearChatPopout(doc);
    return false;
  }
  syncChatPopoutPosition(doc);
  return true;
}

export function installChatPopout(doc = globalThis.document) {
  if (installed) {
    syncChatPopout(getUiState(), doc);
    return false;
  }
  installed = true;

  resizeHandler = () => syncChatPopoutPosition(doc);
  globalThis.window?.addEventListener?.("resize", resizeHandler, { passive: true });

  if (typeof globalThis.MutationObserver === "function" && doc?.body) {
    bodyObserver = new globalThis.MutationObserver(() => {
      if (isCinemaModeActive(doc)) {
        clearChatPopout(doc);
      } else {
        syncChatPopoutPosition(doc);
      }
    });
    bodyObserver.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  }

  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("collapseSidebar", () => {
      globalThis.requestAnimationFrame?.(() => syncChatPopoutPosition(doc));
    });
    H.on("deleteChatMessage", (msg) => {
      if (msg?.id) dismissPopoutCard(msg.id);
    });
  }

  return true;
}

export function getChatPopoutStats(state = getUiState(), doc = globalThis.document) {
  const container = hostEl || doc?.getElementById?.(CHAT_POPOUT_ID);
  return {
    installed,
    enabled: Boolean(state?.enabled && state.chatLeftPopout === true),
    mounted: Boolean(container && container.isConnected),
    activeCards: activeCards.size,
    durationMs: getChatPopoutDurationMs(state)
  };
}

export function resetChatPopoutForTests(doc = globalThis.document) {
  clearChatPopout(doc);
  if (resizeHandler) {
    globalThis.window?.removeEventListener?.("resize", resizeHandler);
    resizeHandler = null;
  }
  bodyObserver?.disconnect?.();
  bodyObserver = null;
  installed = false;
}
