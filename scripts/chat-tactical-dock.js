/**
 * NYAHR Tactical UI — Unified Chat Tactical Dock (#nyahr-chat-tactical-dock)
 *
 * When `dockWidgetsToChat` is enabled, consolidates floating top-right tactical
 * widgets (World Clock and Progress Clocks drawer) into a single compact,
 * collapsible header stack docked at the top of `#chat`
 * so the tactical canvas stays 100% unobstructed.
 *
 * Pure DOM host with zero timers and zero WebGL overhead.
 */

import { SOUND_KINDS } from "./constants.js";
import { getUiState } from "./settings.js";
import { playUiSound } from "./audio-engine.js";
import { localize } from "./i18n.js";

export const CHAT_DOCK_ID = "nyahr-chat-tactical-dock";
const COLLAPSE_STORAGE_KEY = "nyahr-chat-dock-collapsed";

let trayCollapsed = false;
let initialized = false;
let onSyncCallback = null;

function readCollapsedPref() {
  try {
    return globalThis.localStorage?.getItem?.(COLLAPSE_STORAGE_KEY) === "1";
  } catch {
    return false;
  }
}

function writeCollapsedPref(val) {
  try {
    globalThis.localStorage?.setItem?.(COLLAPSE_STORAGE_KEY, val ? "1" : "0");
  } catch {
    /* ignore */
  }
}

export function isDockWidgetsToChatActive(state = getUiState(), doc = globalThis.document) {
  if (!state?.enabled || state.dockWidgetsToChat !== true) return false;
  return Boolean(doc?.getElementById?.("chat"));
}

function shouldMountChatDockShell(state = getUiState(), doc = globalThis.document) {
  if (!state?.enabled) return false;
  if (state.dockWidgetsToChat !== true && state.hudClocksEnabled !== true) return false;
  return Boolean(doc?.getElementById?.("chat"));
}

export function getChatDockContainer(doc = globalThis.document) {
  return doc?.getElementById?.(CHAT_DOCK_ID) || null;
}

/**
 * Ensure `#nyahr-chat-tactical-dock` is mounted at the top of `#chat` and return its slot map.
 */
export function ensureChatTacticalDock(state = getUiState(), doc = globalThis.document) {
  const existing = getChatDockContainer(doc);
  if (!shouldMountChatDockShell(state, doc)) {
    if (existing) existing.remove();
    return null;
  }

  const chatEl = doc.getElementById("chat");
  if (!chatEl) return null;

  let root = existing;
  if (!root) {
    root = doc.createElement("section");
    root.id = CHAT_DOCK_ID;
    root.className = "nyahr-chat-dock";
    root.setAttribute("aria-label", "NYAHR Tactical Chat Dock");
    root.innerHTML = `
      <div class="nyahr-chat-dock__top">
        <div class="nyahr-chat-dock__slot nyahr-chat-dock__slot--brand" data-dock-slot="brand"></div>
        <button type="button" class="nyahr-chat-dock__collapse" title="${localize("NYAHR_UI.ChatDock.Toggle", "Toggle chat toolbar")}" aria-label="${localize("NYAHR_UI.ChatDock.Toggle", "Toggle chat toolbar")}">
          <i class="fa-solid fa-chevron-up" aria-hidden="true"></i>
        </button>
      </div>
      <div class="nyahr-chat-dock__body">
        <div class="nyahr-chat-dock__slot nyahr-chat-dock__slot--dock" data-dock-slot="dock"></div>
        <div class="nyahr-chat-dock__slot nyahr-chat-dock__slot--clock" data-dock-slot="clock"></div>
        <div class="nyahr-chat-dock__slot nyahr-chat-dock__slot--clocks" data-dock-slot="clocks"></div>
      </div>
    `;
    const toggleBtn = root.querySelector(".nyahr-chat-dock__collapse");
    toggleBtn?.addEventListener("click", () => {
      trayCollapsed = !trayCollapsed;
      writeCollapsedPref(trayCollapsed);
      playUiSound(SOUND_KINDS.TAB);
      applyCollapseState(root);
    });
  }

  if (root.parentElement !== chatEl || chatEl.firstElementChild !== root) {
    chatEl.prepend(root);
  }
  applyCollapseState(root);

  return {
    root,
    brandSlot: root.querySelector('[data-dock-slot="brand"]'),
    dockSlot: root.querySelector('[data-dock-slot="dock"]'),
    clockSlot: root.querySelector('[data-dock-slot="clock"]'),
    clocksSlot: root.querySelector('[data-dock-slot="clocks"]')
  };
}

function applyCollapseState(root) {
  if (!root) return;
  root.classList.toggle("is-collapsed", trayCollapsed);
  const body = root.querySelector(".nyahr-chat-dock__body");
  if (body) body.hidden = trayCollapsed;
  const icon = root.querySelector(".nyahr-chat-dock__collapse i");
  if (icon) {
    icon.className = trayCollapsed ? "fa-solid fa-chevron-down" : "fa-solid fa-chevron-up";
  }
  const btn = root.querySelector(".nyahr-chat-dock__collapse");
  if (btn) btn.setAttribute("aria-expanded", trayCollapsed ? "false" : "true");
}

/**
 * Remove the chat dock shell if empty or disabled; hide unused slots cleanly.
 */
export function pruneChatTacticalDock(doc = globalThis.document) {
  const root = getChatDockContainer(doc);
  if (!root) return false;
  const slots = [
    root.querySelector('[data-dock-slot="brand"]'),
    root.querySelector('[data-dock-slot="dock"]'),
    root.querySelector('[data-dock-slot="clock"]'),
    root.querySelector('[data-dock-slot="clocks"]')
  ];
  let totalChildren = 0;
  for (const s of slots) {
    if (!s) continue;
    const count = s.childElementCount ?? s.children?.length ?? 0;
    s.hidden = count === 0;
    totalChildren += count;
  }
  const topRow = root.querySelector(".nyahr-chat-dock__top");
  const brandCount = slots[0]?.childElementCount ?? slots[0]?.children?.length ?? 0;
  if (topRow) {
    topRow.classList.toggle("is-compact-only", brandCount === 0);
  }
  if (totalChildren === 0) {
    root.remove();
    return false;
  }
  return true;
}

export function installChatTacticalDock({ onReattach } = {}) {
  onSyncCallback = onReattach || null;
  if (initialized) return false;
  initialized = true;
  trayCollapsed = readCollapsedPref();

  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("renderChatLog", () => {
      if (typeof onSyncCallback === "function") onSyncCallback();
    });
  }
  return true;
}

export function getChatDockStats(state = getUiState(), doc = globalThis.document) {
  const root = getChatDockContainer(doc);
  return {
    enabled: Boolean(state?.enabled && state.dockWidgetsToChat === true),
    mounted: Boolean(root && root.isConnected),
    collapsed: trayCollapsed
  };
}
