/**
 * NYAHR Tactical UI — Unified Progress Clocks, Trackers & Points HUD
 *
 * Dual-mode right-sidebar integration (mounted inside `#nyahr-chat-tactical-dock`
 * as a compact drawer that starts COLLAPSED by default to preserve chat space):
 *
 * - Mode A (External Coexistence): When `global-progress-clocks` is active,
 *   seamlessly docks its `#clock-panel` into the right collapsible drawer and
 *   keeps the live item counter badge synchronized (zero duplicate panels).
 * - Mode B (Built-in Native Engine): When `global-progress-clocks` is disabled,
 *   renders a full native replacement supporting Points (`-99..99`), Trackers
 *   (`1..12` segmented bars), and Progress Clocks (`2..128` SVG pie wedges),
 *   persisted to world setting `worldProgressClocks` with automatic one-time
 *   migration from existing `global-progress-clocks` world records.
 *
 * Zero GSAP, zero setInterval, zero WebGL overhead.
 */

import { MODULE_ID, SETTINGS, SOUND_KINDS } from "./constants.js";
import { getUiState, readSetting, invalidateUiSettingsCache, getUiSettingsCacheEpoch } from "./settings.js";
import { playUiSound } from "./audio-engine.js";
import { ensureChatTacticalDock, pruneChatTacticalDock } from "./chat-tactical-dock.js";
import { localize } from "./i18n.js";

export const CLOCK_DRAWER_ID = "nyahr-hud-clocks";
export const EXTERNAL_CLOCKS_MOD_ID = "global-progress-clocks";
export const CLOCK_QUERY_KEY = `${MODULE_ID}.clockUpdate`;
const COLLAPSE_STORAGE_KEY = "nyahr-hud-clocks-collapsed";

export const CLOCK_TYPES = Object.freeze({
  POINTS: "points",
  TRACKER: "tracker",
  CLOCK: "clock"
});

export const DEFAULT_CLOCK_COLORS = Object.freeze([
  "#f59e0b",
  "#2caee3",
  "#138a57",
  "#d9464f",
  "#5a78a8",
  "#e07a22"
]);

let installed = false;
let drawerCollapsed = true;
let migrationAttempted = false;
let externalOriginalParent = null;

function readCollapsedPref() {
  try {
    const raw = globalThis.localStorage?.getItem?.(COLLAPSE_STORAGE_KEY);
    // Default COLLAPSED unless explicitly expanded ("0") by user
    if (raw === "0") return false;
    return true;
  } catch {
    return true;
  }
}

function writeCollapsedPref(val) {
  try {
    globalThis.localStorage?.setItem?.(COLLAPSE_STORAGE_KEY, val ? "1" : "0");
  } catch {
    /* ignore storage errors */
  }
}

export function isExternalClocksModActive(gameObj = globalThis.game) {
  return Boolean(gameObj?.modules?.get?.(EXTERNAL_CLOCKS_MOD_ID)?.active === true);
}

export function isClocksDrawerCollapsed() {
  return drawerCollapsed;
}

export function setClocksDrawerCollapsed(nextCollapsed, doc = globalThis.document) {
  drawerCollapsed = Boolean(nextCollapsed);
  writeCollapsedPref(drawerCollapsed);
  const drawer = doc?.getElementById?.(CLOCK_DRAWER_ID);
  if (drawer) applyDrawerCollapseState(drawer);
  return drawerCollapsed;
}

/**
 * Pure entry sanitizer compatible with both built-in records and
 * `global-progress-clocks` `activeClocks` entries.
 */
export function normalizeClockEntry(raw, fallbackId = "clk-1") {
  const src = raw && typeof raw === "object" ? raw : {};
  const rawType = String(src.type || CLOCK_TYPES.CLOCK).toLowerCase();
  const type = Object.values(CLOCK_TYPES).includes(rawType) ? rawType : CLOCK_TYPES.CLOCK;

  const maxCap = type === CLOCK_TYPES.POINTS ? 99 : type === CLOCK_TYPES.TRACKER ? 12 : 128;
  const minVal = type === CLOCK_TYPES.POINTS ? -99 : 0;
  const defaultMax = type === CLOCK_TYPES.POINTS ? 99 : 4;

  const parsedMax = Number(src.max);
  const max = Number.isFinite(parsedMax)
    ? Math.max(1, Math.min(maxCap, Math.round(parsedMax)))
    : defaultMax;

  const parsedVal = Number(src.value);
  const value = Number.isFinite(parsedVal)
    ? Math.max(minVal, Math.min(max, Math.round(parsedVal)))
    : 0;

  const colorRaw = String(src.color || "").trim();
  const color = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i.test(colorRaw) ? colorRaw : DEFAULT_CLOCK_COLORS[0];

  const id = String(src.id || fallbackId).trim() || String(fallbackId);
  const defaultName = localize("NYAHR_UI.Clocks.Untitled", "Untitled Counter");
  const name = String(src.name || defaultName).trim().slice(0, 64) || defaultName;

  return {
    id,
    type,
    name,
    value,
    max,
    color,
    private: Boolean(src.private)
  };
}

export function normalizeClocksMap(rawMap) {
  if (!rawMap || typeof rawMap !== "object") return {};
  const out = {};
  let idx = 1;
  for (const [key, item] of Object.entries(rawMap)) {
    if (!item || typeof item !== "object") continue;
    const entry = normalizeClockEntry(item, key || `clk-${idx}`);
    out[entry.id] = entry;
    idx += 1;
  }
  return out;
}

/**
 * Pure step calculation for left-click (+1) and right-click (-1).
 * Points clamp smoothly within [-99, max]; Trackers and Clocks wrap cleanly around [0, max].
 */
export function stepClockValue(entry, delta = 1) {
  const norm = normalizeClockEntry(entry, entry?.id);
  const step = Number(delta) || 0;
  if (norm.type === CLOCK_TYPES.POINTS) {
    return Math.max(-99, Math.min(norm.max, norm.value + step));
  }
  if (step > 0) {
    return norm.value >= norm.max ? 0 : Math.min(norm.max, norm.value + step);
  }
  if (step < 0) {
    return norm.value <= 0 ? norm.max : Math.max(0, norm.value + step);
  }
  return norm.value;
}

/**
 * Pure SVG pie clock renderer (zero GSAP, lightweight inline markup).
 */
export function buildClockSvgMarkup(value, max, color = DEFAULT_CLOCK_COLORS[0]) {
  const safeMax = Math.max(2, Math.min(128, Math.round(Number(max) || 4)));
  const safeVal = Math.max(0, Math.min(safeMax, Math.round(Number(value) || 0)));
  const r = 13;
  const cx = 15;
  const cy = 15;

  let fillMarkup = "";
  if (safeVal >= safeMax) {
    fillMarkup = `<circle cx="${cx}" cy="${cy}" r="${r}" fill="${color}" opacity="0.9" />`;
  } else if (safeVal > 0) {
    const angle = (safeVal / safeMax) * Math.PI * 2;
    const x = cx + r * Math.sin(angle);
    const y = cy - r * Math.cos(angle);
    const largeArc = angle > Math.PI ? 1 : 0;
    fillMarkup = `<path d="M ${cx} ${cy} L ${cx} ${cy - r} A ${r} ${r} 0 ${largeArc} 1 ${x.toFixed(2)} ${y.toFixed(2)} Z" fill="${color}" opacity="0.9" />`;
  }

  let spokes = "";
  if (safeMax <= 28) {
    for (let i = 0; i < safeMax; i += 1) {
      const a = (i / safeMax) * Math.PI * 2;
      const sx = cx + r * Math.sin(a);
      const sy = cy - r * Math.cos(a);
      spokes += `<line x1="${cx}" y1="${cy}" x2="${sx.toFixed(2)}" y2="${sy.toFixed(2)}" class="nyahr-clk-svg-spoke" />`;
    }
  }

  return `<svg class="nyahr-clk-svg" viewBox="0 0 30 30" width="28" height="28" aria-hidden="true">
    <circle cx="${cx}" cy="${cy}" r="${r}" class="nyahr-clk-svg-bg" />
    ${fillMarkup}
    ${spokes}
    <circle cx="${cx}" cy="${cy}" r="${r}" fill="none" class="nyahr-clk-svg-ring" />
  </svg>`;
}

/**
 * Read legacy `global-progress-clocks.activeClocks` if present in active settings
 * or Foundry world settings storage (even after the external mod is disabled!).
 */
export function extractLegacyExternalClocks(gameObj = globalThis.game) {
  try {
    if (gameObj?.settings?.settings?.has?.(`${EXTERNAL_CLOCKS_MOD_ID}.activeClocks`)) {
      const raw = gameObj.settings.get(EXTERNAL_CLOCKS_MOD_ID, "activeClocks");
      const norm = normalizeClocksMap(raw);
      if (Object.keys(norm).length > 0) return norm;
    }
  } catch {
    /* ignore */
  }
  try {
    const worldStorage = gameObj?.settings?.storage?.get?.("world");
    if (worldStorage && typeof worldStorage.values === "function") {
      for (const settingDoc of worldStorage.values()) {
        if (settingDoc?.key === `${EXTERNAL_CLOCKS_MOD_ID}.activeClocks` && settingDoc?.value) {
          const parsed = typeof settingDoc.value === "string"
            ? JSON.parse(settingDoc.value)
            : settingDoc.value;
          const norm = normalizeClocksMap(parsed);
          if (Object.keys(norm).length > 0) return norm;
        }
      }
    }
  } catch {
    /* ignore */
  }
  return {};
}

let cachedClocksSettingsObj = null;
let cachedClocksRawValue = undefined;
let cachedClocksEpoch = -1;
let cachedClocksMap = null;

function invalidateWorldClocksCache() {
  cachedClocksSettingsObj = null;
  cachedClocksRawValue = undefined;
  cachedClocksEpoch = -1;
  cachedClocksMap = null;
}

function getCachedWorldClocks(gameObj = globalThis.game) {
  const settingsObj = gameObj?.settings || null;
  const cacheEpoch = getUiSettingsCacheEpoch();
  try {
    const fullKey = `${MODULE_ID}.${SETTINGS.HUD_CLOCKS_DATA}`;
    if (!settingsObj?.settings?.has?.(fullKey)) return {};
    const raw =
      gameObj === globalThis.game
        ? readSetting(SETTINGS.HUD_CLOCKS_DATA)
        : settingsObj.get(MODULE_ID, SETTINGS.HUD_CLOCKS_DATA);
    if (
      cachedClocksMap &&
      settingsObj === cachedClocksSettingsObj &&
      raw === cachedClocksRawValue &&
      cacheEpoch === cachedClocksEpoch
    ) {
      return cachedClocksMap;
    }
    const normalized = Object.freeze(normalizeClocksMap(raw));
    cachedClocksSettingsObj = settingsObj;
    cachedClocksRawValue = raw;
    cachedClocksEpoch = cacheEpoch;
    cachedClocksMap = normalized;
    return normalized;
  } catch {
    /* ignore */
  }
  return {};
}

function readWorldClocks(gameObj = globalThis.game) {
  return { ...getCachedWorldClocks(gameObj) };
}

async function writeWorldClocks(nextMap, gameObj = globalThis.game) {
  if (!gameObj?.settings?.set) return false;
  if (!gameObj.settings.settings?.has?.(`${MODULE_ID}.${SETTINGS.HUD_CLOCKS_DATA}`)) return false;
  try {
    await gameObj.settings.set(MODULE_ID, SETTINGS.HUD_CLOCKS_DATA, normalizeClocksMap(nextMap));
  } finally {
    invalidateWorldClocksCache();
    invalidateUiSettingsCache(SETTINGS.HUD_CLOCKS_DATA);
  }
  return true;
}

function isUserGM(gameObj = globalThis.game) {
  return Boolean(gameObj?.user?.isGM);
}

function escapeHtml(text) {
  return String(text || "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function applyDrawerCollapseState(drawer) {
  if (!drawer) return;
  drawer.classList.toggle("is-collapsed", drawerCollapsed);
  const body = drawer.querySelector(".nyahr-clocks-drawer__body");
  if (body) body.hidden = drawerCollapsed;
  const headerBtn = drawer.querySelector(".nyahr-clocks-drawer__header");
  if (headerBtn) headerBtn.setAttribute("aria-expanded", drawerCollapsed ? "false" : "true");
  const chev = drawer.querySelector(".nyahr-clocks-drawer__chevron i");
  if (chev) {
    chev.className = drawerCollapsed ? "fa-solid fa-chevron-down" : "fa-solid fa-chevron-up";
  }
}

function updateDrawerCountBadge(drawer, count) {
  const badge = drawer?.querySelector?.(".nyahr-clocks-drawer__count");
  if (badge) badge.textContent = String(Math.max(0, Number(count) || 0));
}

function restoreExternalClockPanel(doc = globalThis.document) {
  const extPanel = doc?.getElementById?.("clock-panel");
  if (!extPanel) return;
  extPanel.classList.remove("is-nyahr-docked");
  const targetParent = (externalOriginalParent && externalOriginalParent.isConnected)
    ? externalOriginalParent
    : doc.getElementById("ui-right-column-1");
  if (targetParent && extPanel.parentElement !== targetParent) {
    targetParent.prepend(extPanel);
  }
}

function removeDrawer(doc = globalThis.document) {
  restoreExternalClockPanel(doc);
  const existing = doc?.getElementById?.(CLOCK_DRAWER_ID);
  if (existing) existing.remove();
  pruneChatTacticalDock(doc);
}

function ensureDrawerElement(slotEl, doc = globalThis.document) {
  let drawer = doc.getElementById(CLOCK_DRAWER_ID);
  if (!drawer) {
    drawer = doc.createElement("section");
    drawer.id = CLOCK_DRAWER_ID;
    drawer.className = "nyahr-clocks-drawer";
    drawer.setAttribute("aria-label", localize("NYAHR_UI.Clocks.AriaLabel", "Progress & Counters"));
    drawer.innerHTML = `
      <button type="button" class="nyahr-clocks-drawer__header" aria-expanded="false" title="${escapeHtml(localize("NYAHR_UI.Clocks.ToggleTitle", "Toggle progress and counters panel"))}">
        <span class="nyahr-clocks-drawer__title">
          <i class="fa-solid fa-chart-pie" aria-hidden="true"></i>
          <span>${escapeHtml(localize("NYAHR_UI.Clocks.Title", "Progress & Counters"))}</span>
        </span>
        <span class="nyahr-clocks-drawer__right">
          <span class="nyahr-clocks-drawer__count">0</span>
          <span class="nyahr-clocks-drawer__chevron"><i class="fa-solid fa-chevron-down" aria-hidden="true"></i></span>
        </span>
      </button>
      <div class="nyahr-clocks-drawer__body"></div>
    `;
    const headerBtn = drawer.querySelector(".nyahr-clocks-drawer__header");
    headerBtn?.addEventListener("click", () => {
      drawerCollapsed = !drawerCollapsed;
      writeCollapsedPref(drawerCollapsed);
      playUiSound(SOUND_KINDS.TAB);
      applyDrawerCollapseState(drawer);
    });
  }
  if (drawer.parentElement !== slotEl) {
    slotEl.appendChild(drawer);
  }
  applyDrawerCollapseState(drawer);
  return drawer;
}

async function openBuiltinClockDialog({ type = CLOCK_TYPES.POINTS, existing = null } = {}) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  const isEdit = Boolean(existing);
  const initEntry = existing
    ? normalizeClockEntry(existing, existing.id)
    : normalizeClockEntry({
        type,
        name: type === CLOCK_TYPES.POINTS
          ? localize("NYAHR_UI.Clocks.NewPoints", "New Points")
          : type === CLOCK_TYPES.TRACKER
            ? localize("NYAHR_UI.Clocks.NewTracker", "New Tracker")
            : localize("NYAHR_UI.Clocks.NewClock", "New Clock"),
        value: 0,
        max: type === CLOCK_TYPES.POINTS ? 99 : 4,
        color: DEFAULT_CLOCK_COLORS[0],
        private: false
      });

  const maxLimit = initEntry.type === CLOCK_TYPES.POINTS ? 99 : initEntry.type === CLOCK_TYPES.TRACKER ? 12 : 128;
  const minVal = initEntry.type === CLOCK_TYPES.POINTS ? -99 : 0;

  const swatches = DEFAULT_CLOCK_COLORS.map((hex) => `
    <label class="nyahr-clk-swatch">
      <input type="radio" name="color" value="${hex}" ${hex.toLowerCase() === initEntry.color.toLowerCase() ? "checked" : ""} />
      <span style="background:${hex}"></span>
    </label>
  `).join("");

  const content = `
    <div class="nyahr-clk-dialog">
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.Clocks.FieldName", "Name"))}</label>
        <input type="text" name="name" value="${escapeHtml(initEntry.name)}" maxlength="64" required />
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.Clocks.FieldType", "Type"))}</label>
        <select name="type">
          <option value="points" ${initEntry.type === "points" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.Clocks.TypePoints", "Points"))}</option>
          <option value="tracker" ${initEntry.type === "tracker" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.Clocks.TypeTracker", "Tracker"))}</option>
          <option value="clock" ${initEntry.type === "clock" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.Clocks.TypeClock", "Clock"))}</option>
        </select>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.Clocks.FieldValueMax", "Value / Max"))}</label>
        <div class="nyahr-clk-dialog__pair">
          <input type="number" name="value" value="${initEntry.value}" min="${minVal}" max="${maxLimit}" />
          <span>/</span>
          <input type="number" name="max" value="${initEntry.max}" min="1" max="${maxLimit}" />
        </div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.Clocks.FieldColor", "Color"))}</label>
        <div class="nyahr-clk-swatches">${swatches}</div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.Clocks.FieldPrivate", "GM Only"))}</label>
        <input type="checkbox" name="private" ${initEntry.private ? "checked" : ""} />
      </div>
    </div>
  `;

  const applyFormData = async (formEl) => {
    if (!formEl) return;
    const fd = new globalThis.FormData(formEl);
    const id = isEdit
      ? initEntry.id
      : (globalThis.foundry?.utils?.randomID?.() || `clk_${Date.now().toString(36)}`);
    const nextEntry = normalizeClockEntry({
      id,
      name: fd.get("name"),
      type: fd.get("type"),
      value: Number(fd.get("value")),
      max: Number(fd.get("max")),
      color: fd.get("color") || initEntry.color,
      private: fd.get("private") === "on"
    }, id);
    const clocks = readWorldClocks();
    clocks[nextEntry.id] = nextEntry;
    await writeWorldClocks(clocks);
  };

  if (DialogV2?.wait) {
    await DialogV2.wait({
      window: {
        title: isEdit
          ? localize("NYAHR_UI.Clocks.EditTitle", "Edit Counter")
          : localize("NYAHR_UI.Clocks.AddTitle", "Add Counter")
      },
      content,
      buttons: [
        {
          action: "save",
          label: isEdit
            ? localize("NYAHR_UI.Clocks.SaveBtn", "Save")
            : localize("NYAHR_UI.Clocks.CreateBtn", "Create"),
          icon: "fa-solid fa-check",
          default: true,
          callback: async (_ev, button) => {
            await applyFormData(button?.form);
          }
        },
        {
          action: "cancel",
          label: localize("NYAHR_UI.Clocks.CancelBtn", "Cancel"),
          icon: "fa-solid fa-xmark"
        }
      ],
      rejectClose: false
    });
  }
}

async function updateEntryValue(entryId, delta) {
  const clocks = readWorldClocks();
  const entry = clocks[entryId];
  if (!entry) return false;
  const nextVal = stepClockValue(entry, delta);
  if (nextVal === entry.value) return false;

  if (isUserGM()) {
    clocks[entryId] = { ...entry, value: nextVal };
    return writeWorldClocks(clocks);
  }
  const activeGm = globalThis.game?.users?.activeGM;
  if (activeGm?.query) {
    try {
      await activeGm.query(CLOCK_QUERY_KEY, { id: entryId, value: nextVal });
      return true;
    } catch {
      /* ignore */
    }
  }
  return false;
}

async function moveEntryOrder(entryId, dir) {
  if (!isUserGM()) return false;
  const list = Object.values(readWorldClocks());
  const idx = list.findIndex((c) => c.id === entryId);
  const nextIdx = idx + dir;
  if (idx < 0 || nextIdx < 0 || nextIdx >= list.length) return false;
  const [item] = list.splice(idx, 1);
  list.splice(nextIdx, 0, item);
  const reordered = Object.fromEntries(list.map((c) => [c.id, c]));
  return writeWorldClocks(reordered);
}

async function deleteEntry(entryId, skipConfirm = false) {
  if (!isUserGM()) return false;
  const clocks = readWorldClocks();
  const target = clocks[entryId];
  if (!target) return false;

  if (!skipConfirm && globalThis.foundry?.applications?.api?.DialogV2?.confirm) {
    const ok = await globalThis.foundry.applications.api.DialogV2.confirm({
      window: { title: localize("NYAHR_UI.Clocks.DeleteTitle", "Delete Counter") },
      content: `<p>${localize("NYAHR_UI.Clocks.DeleteConfirm", "Delete <strong>{name}</strong>?", { name: escapeHtml(target.name) })}</p>`,
      rejectClose: false
    });
    if (!ok) return false;
  }
  delete clocks[entryId];
  return writeWorldClocks(clocks);
}

function renderBuiltinClocksBody(bodyEl, drawer, doc = globalThis.document) {
  const gm = isUserGM();
  const allEntries = Object.values(readWorldClocks());
  const visibleEntries = allEntries.filter((e) => !e.private || gm);
  updateDrawerCountBadge(drawer, visibleEntries.length);

  bodyEl.innerHTML = "";

  const listEl = doc.createElement("div");
  listEl.className = "nyahr-clk-list";

  if (visibleEntries.length === 0) {
    const empty = doc.createElement("div");
    empty.className = "nyahr-clk-empty";
    empty.textContent = gm
      ? localize("NYAHR_UI.Clocks.EmptyGm", "No counters yet. Use the buttons below to add one.")
      : localize("NYAHR_UI.Clocks.EmptyPlayer", "No public counters yet.");
    listEl.appendChild(empty);
  } else {
    visibleEntries.forEach((entry, idx) => {
      const row = doc.createElement("div");
      row.className = `nyahr-clk-entry nyahr-clk-entry--${entry.type}`;
      row.dataset.clockId = entry.id;
      row.style.setProperty("--nyahr-clk-color", entry.color);

      const left = doc.createElement("div");
      left.className = "nyahr-clk-entry__info";
      const nameSpan = doc.createElement("span");
      nameSpan.className = "nyahr-clk-entry__name";
      nameSpan.textContent = entry.name;
      nameSpan.title = entry.name;
      left.appendChild(nameSpan);

      if (entry.private && gm) {
        const privIcon = doc.createElement("i");
        privIcon.className = "fa-solid fa-eye-slash nyahr-clk-entry__priv";
        privIcon.title = localize("NYAHR_UI.Clocks.FieldPrivate", "GM Only");
        left.appendChild(privIcon);
      }

      const right = doc.createElement("div");
      right.className = "nyahr-clk-entry__controls";

      if (entry.type === CLOCK_TYPES.POINTS) {
        const badge = doc.createElement("button");
        badge.type = "button";
        badge.className = "nyahr-clk-points";
        badge.textContent = String(entry.value);
        badge.title = gm ? localize("NYAHR_UI.Clocks.StepHint", "Left-click +1 · Right-click -1") : `${entry.name}: ${entry.value}`;
        if (gm) {
          badge.addEventListener("click", () => {
            playUiSound(SOUND_KINDS.CLICK);
            updateEntryValue(entry.id, 1);
          });
          badge.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            playUiSound(SOUND_KINDS.CLICK);
            updateEntryValue(entry.id, -1);
          });
        }
        right.appendChild(badge);
      } else if (entry.type === CLOCK_TYPES.TRACKER) {
        const trackBtn = doc.createElement("button");
        trackBtn.type = "button";
        trackBtn.className = "nyahr-clk-tracker";
        trackBtn.title = gm
          ? localize("NYAHR_UI.Clocks.ValueStepHint", "{value}/{max} (Left-click +1 · Right-click -1)", { value: entry.value, max: entry.max })
          : `${entry.value}/${entry.max}`;
        for (let i = 0; i < entry.max; i += 1) {
          const pip = doc.createElement("span");
          pip.className = i < entry.value ? "nyahr-clk-pip is-filled" : "nyahr-clk-pip";
          trackBtn.appendChild(pip);
        }
        if (gm) {
          trackBtn.addEventListener("click", () => {
            playUiSound(SOUND_KINDS.CLICK);
            updateEntryValue(entry.id, 1);
          });
          trackBtn.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            playUiSound(SOUND_KINDS.CLICK);
            updateEntryValue(entry.id, -1);
          });
        }
        right.appendChild(trackBtn);
      } else {
        const clockBtn = doc.createElement("button");
        clockBtn.type = "button";
        clockBtn.className = "nyahr-clk-wheel";
        clockBtn.title = gm
          ? localize("NYAHR_UI.Clocks.ValueStepHint", "{value}/{max} (Left-click +1 · Right-click -1)", { value: entry.value, max: entry.max })
          : `${entry.value}/${entry.max}`;
        clockBtn.innerHTML = buildClockSvgMarkup(entry.value, entry.max, entry.color);
        if (gm) {
          clockBtn.addEventListener("click", () => {
            playUiSound(SOUND_KINDS.CLICK);
            updateEntryValue(entry.id, 1);
          });
          clockBtn.addEventListener("contextmenu", (ev) => {
            ev.preventDefault();
            playUiSound(SOUND_KINDS.CLICK);
            updateEntryValue(entry.id, -1);
          });
        }
        right.appendChild(clockBtn);
      }

      if (gm) {
        const tools = doc.createElement("span");
        tools.className = "nyahr-clk-entry__tools";

        if (idx > 0) {
          const upBtn = doc.createElement("button");
          upBtn.type = "button";
          upBtn.className = "nyahr-clk-icon-btn";
          upBtn.title = localize("NYAHR_UI.Clocks.MoveUp", "Move up");
          upBtn.innerHTML = '<i class="fa-solid fa-angle-up" aria-hidden="true"></i>';
          upBtn.addEventListener("click", () => moveEntryOrder(entry.id, -1));
          tools.appendChild(upBtn);
        }

        const editBtn = doc.createElement("button");
        editBtn.type = "button";
        editBtn.className = "nyahr-clk-icon-btn";
        editBtn.title = localize("NYAHR_UI.Clocks.EditBtn", "Edit");
        editBtn.innerHTML = '<i class="fa-solid fa-pen-to-square" aria-hidden="true"></i>';
        editBtn.addEventListener("click", () => openBuiltinClockDialog({ type: entry.type, existing: entry }));
        tools.appendChild(editBtn);

        const delBtn = doc.createElement("button");
        delBtn.type = "button";
        delBtn.className = "nyahr-clk-icon-btn is-danger";
        delBtn.title = localize("NYAHR_UI.Clocks.DeleteBtnHint", "Delete (hold Shift to skip confirm)");
        delBtn.innerHTML = '<i class="fa-solid fa-trash" aria-hidden="true"></i>';
        delBtn.addEventListener("click", (ev) => deleteEntry(entry.id, ev.shiftKey));
        tools.appendChild(delBtn);

        right.appendChild(tools);
      }

      row.appendChild(left);
      row.appendChild(right);
      listEl.appendChild(row);
    });
  }

  bodyEl.appendChild(listEl);

  if (gm) {
    const actions = doc.createElement("div");
    actions.className = "nyahr-clk-actions";
    const defs = [
      { type: CLOCK_TYPES.TRACKER, label: localize("NYAHR_UI.Clocks.AddTracker", "+ Tracker") },
      { type: CLOCK_TYPES.POINTS, label: localize("NYAHR_UI.Clocks.AddPoints", "+ Points") },
      { type: CLOCK_TYPES.CLOCK, label: localize("NYAHR_UI.Clocks.AddClock", "+ Clock") }
    ];
    for (const def of defs) {
      const btn = doc.createElement("button");
      btn.type = "button";
      btn.className = "nyahr-clk-add-btn";
      btn.textContent = def.label;
      btn.addEventListener("click", () => {
        playUiSound(SOUND_KINDS.CLICK);
        openBuiltinClockDialog({ type: def.type });
      });
      actions.appendChild(btn);
    }
    bodyEl.appendChild(actions);
  }
}

async function maybeAutoMigrateLegacyClocks() {
  if (migrationAttempted || !isUserGM() || isExternalClocksModActive()) return false;
  migrationAttempted = true;
  const current = readWorldClocks();
  if (Object.keys(current).length > 0) return false;
  const legacy = extractLegacyExternalClocks();
  if (Object.keys(legacy).length === 0) return false;
  return writeWorldClocks(legacy);
}

/**
 * Mount or synchronize the right-side Progress Clocks & Counters drawer.
 */
export function syncProgressClocks(state = getUiState(), doc = globalThis.document) {
  if (!doc) return false;
  const wantEnabled = Boolean(state?.enabled && state.hudClocksEnabled !== false);
  if (!wantEnabled) {
    removeDrawer(doc);
    return false;
  }

  const chatHost = ensureChatTacticalDock(state, doc);
  const slot = chatHost?.clocksSlot;
  if (!slot) {
    restoreExternalClockPanel(doc);
    return false;
  }

  const drawer = ensureDrawerElement(slot, doc);
  const bodyEl = drawer.querySelector(".nyahr-clocks-drawer__body");
  if (!bodyEl) return false;

  if (isExternalClocksModActive()) {
    drawer.dataset.clocksMode = "external-docked";
    const extPanel = doc.getElementById("clock-panel");
    if (extPanel) {
      if (!externalOriginalParent && extPanel.parentElement && extPanel.parentElement !== bodyEl) {
        externalOriginalParent = extPanel.parentElement;
      }
      extPanel.classList.add("is-nyahr-docked");
      if (extPanel.parentElement !== bodyEl) {
        bodyEl.innerHTML = "";
        bodyEl.appendChild(extPanel);
      }
      const count = extPanel.querySelectorAll?.(".clock-entry")?.length ?? 0;
      updateDrawerCountBadge(drawer, count);
    } else {
      updateDrawerCountBadge(drawer, 0);
    }
  } else {
    drawer.dataset.clocksMode = "builtin";
    restoreExternalClockPanel(doc);
    renderBuiltinClocksBody(bodyEl, drawer, doc);
  }

  pruneChatTacticalDock(doc);
  return true;
}

export function installProgressClocks() {
  if (installed) {
    syncProgressClocks(getUiState());
    return false;
  }
  installed = true;
  drawerCollapsed = readCollapsedPref();

  // Register player -> GM query handler for built-in clocks
  if (globalThis.CONFIG?.queries) {
    globalThis.CONFIG.queries[CLOCK_QUERY_KEY] = async (data) => {
      if (!isUserGM() || !data?.id) return { ok: false };
      const clocks = readWorldClocks();
      const existing = clocks[data.id];
      if (!existing) return { ok: false };
      const next = normalizeClockEntry({ ...existing, value: data.value }, existing.id);
      clocks[existing.id] = next;
      await writeWorldClocks(clocks);
      return { ok: true };
    };
  }

  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("renderClockPanel", () => {
      globalThis.requestAnimationFrame?.(() => syncProgressClocks(getUiState()));
    });
    H.on("updateSetting", (settingDoc) => {
      const k = settingDoc?.key || "";
      if (k === `${MODULE_ID}.${SETTINGS.HUD_CLOCKS_DATA}` || k === `${EXTERNAL_CLOCKS_MOD_ID}.activeClocks`) {
        if (k === `${MODULE_ID}.${SETTINGS.HUD_CLOCKS_DATA}`) {
          invalidateWorldClocksCache();
          invalidateUiSettingsCache(SETTINGS.HUD_CLOCKS_DATA);
        }
        syncProgressClocks(getUiState());
      }
    });
  }

  maybeAutoMigrateLegacyClocks().then((migrated) => {
    if (migrated) syncProgressClocks(getUiState());
  });

  syncProgressClocks(getUiState());
  return true;
}

export function getProgressClocksStats(state = getUiState(), doc = globalThis.document) {
  const drawer = doc?.getElementById?.(CLOCK_DRAWER_ID);
  const enabled = Boolean(state?.enabled && state.hudClocksEnabled !== false);
  const external = isExternalClocksModActive();
  const mode = !enabled ? "off" : external ? "external-docked" : "builtin";
  let entryCount = 0;
  if (external) {
    entryCount = doc?.querySelectorAll?.("#clock-panel .clock-entry")?.length ?? 0;
  } else {
    entryCount = Object.keys(getCachedWorldClocks()).length;
  }
  return {
    installed,
    enabled,
    mode,
    mounted: Boolean(drawer && drawer.isConnected),
    collapsed: drawerCollapsed,
    entryCount
  };
}

export function resetProgressClocksForTests(doc = globalThis.document) {
  removeDrawer(doc);
  invalidateWorldClocksCache();
  installed = false;
  drawerCollapsed = true;
  migrationAttempted = false;
  externalOriginalParent = null;
}
