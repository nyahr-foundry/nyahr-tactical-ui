/**
 * NYAHR Tactical UI — Categorized Foundry Settings Organizer (`pf2e-toolbelt` style)
 *
 * Groups all visible `nyahr-tactical-ui` module settings inside Foundry v14's
 * `#settings-config` panel into 5 clear, scannable sections with bold headings
 * and per-setting reset-to-default (`↺`) triggers.
 *
 * Pure DOM post-processor on `renderSettingsConfig`; zero timers, zero overhead.
 */

import { MODULE_ID, SETTINGS } from "./constants.js";
import { DEFAULTS } from "./settings.js";
import { localize } from "./i18n.js";

export const SETTINGS_SECTIONS = Object.freeze([
  Object.freeze({
    id: "theme",
    titleKey: "NYAHR_UI.SettingsSections.Theme",
    title: "Theme & Display",
    icon: "fa-solid fa-palette",
    keys: Object.freeze([
      SETTINGS.ENABLED,
      SETTINGS.ACCENT_PRESET,
      SETTINGS.MOTION_QUALITY,
      SETTINGS.GRID_BACKDROP,
      SETTINGS.CUSTOM_LOGO,
      SETTINGS.CUSTOM_PAUSE,
      SETTINGS.SYNC_SIBLING_THEMES,
      SETTINGS.CONSOLIDATE_CONTROLS
    ])
  }),
  Object.freeze({
    id: "layout",
    titleKey: "NYAHR_UI.SettingsSections.Layout",
    title: "Chat Layout & Auto-Hide",
    icon: "fa-solid fa-table-columns",
    keys: Object.freeze([
      SETTINGS.DOCK_WIDGETS_TO_CHAT,
      SETTINGS.HUD_CLOCKS_ENABLED,
      SETTINGS.CHAT_LEFT_POPOUT,
      SETTINGS.CHAT_LEFT_POPOUT_SEC,
      SETTINGS.AUTO_HIDE_CHROME,
      SETTINGS.AUTO_HIDE_DELAY_MS
    ])
  }),
  Object.freeze({
    id: "tactical-hud",
    titleKey: "NYAHR_UI.SettingsSections.TacticalHud",
    title: "HUD, Skills & Hit Odds",
    icon: "fa-solid fa-crosshairs",
    keys: Object.freeze([
      SETTINGS.HUD_TIME_ENABLED,
      SETTINGS.HUD_DISTANCE_ENABLED,
      SETTINGS.HUD_HEALTH_ENABLED,
      SETTINGS.HUD_OVERRIDE_PF2E_HUD,
      SETTINGS.SHEET_SKILL_COUNTER_ENABLED,
      SETTINGS.XCOM_TARGET_ENABLED,
      SETTINGS.XCOM_HIDE_EXACT_ODDS,
      SETTINGS.XCOM_FUZZY_BAND_WIDTH,
      SETTINGS.XCOM_ANTI_REVERSE_JITTER,
      SETTINGS.XCOM_GM_SEE_EXACT
    ])
  }),
  Object.freeze({
    id: "boss-bar",
    titleKey: "NYAHR_UI.SettingsSections.BossBar",
    title: "Boss Bar",
    icon: "fa-solid fa-crown",
    keys: Object.freeze([
      SETTINGS.BOSS_BAR_ENABLED,
      SETTINGS.BOSS_BAR_DEFAULT_COLOR,
      SETTINGS.BOSS_BAR_PLAYER_HP_MODE,
      SETTINGS.BOSS_BAR_SHOW_BUFFS,
      SETTINGS.BOSS_BAR_OVERRIDE_LEGACY
    ])
  }),
  Object.freeze({
    id: "audio",
    titleKey: "NYAHR_UI.SettingsSections.Audio",
    title: "UI Sound Effects",
    icon: "fa-solid fa-volume-high",
    keys: Object.freeze([
      SETTINGS.ENABLE_AUDIO,
      SETTINGS.AUDIO_VOLUME,
      SETTINGS.ENABLE_HOVER_TICK
    ])
  })
]);

const KEY_TO_SECTION = (() => {
  const map = new Map();
  SETTINGS_SECTIONS.forEach((sec, secIdx) => {
    sec.keys.forEach((k, itemIdx) => {
      map.set(k, { secId: sec.id, secIdx, itemIdx });
    });
  });
  return map;
})();

let installed = false;

export function classifySettingKey(key) {
  return KEY_TO_SECTION.get(String(key || "")) || { secId: "other", secIdx: SETTINGS_SECTIONS.length, itemIdx: 999 };
}

export function isSettingValueDifferent(defaultVal, currentVal) {
  if (typeof defaultVal === "boolean") return Boolean(currentVal) !== defaultVal;
  if (typeof defaultVal === "number") {
    const num = Number(currentVal);
    return Number.isFinite(num) ? Math.abs(num - defaultVal) > 1e-6 : true;
  }
  return String(currentVal ?? "") !== String(defaultVal ?? "");
}

function readInputValue(inputEl) {
  if (!inputEl) return undefined;
  const tag = String(inputEl.tagName || "").toUpperCase();
  if (tag === "RANGE-PICKER") {
    const inner = inputEl.querySelector?.('input[type="range"], input[type="number"]');
    return inner ? Number(inner.value) : Number(inputEl.value);
  }
  if (inputEl.type === "checkbox") return Boolean(inputEl.checked);
  if (inputEl.type === "number" || inputEl.type === "range") return Number(inputEl.value);
  return inputEl.value;
}

function writeInputValue(inputEl, val) {
  if (!inputEl) return;
  const tag = String(inputEl.tagName || "").toUpperCase();
  if (tag === "RANGE-PICKER") {
    inputEl.value = val;
    const range = inputEl.querySelector?.('input[type="range"]');
    const num = inputEl.querySelector?.('input[type="number"]');
    if (range) range.value = String(val);
    if (num) num.value = String(val);
    inputEl.dispatchEvent?.(new Event("change", { bubbles: true }));
    return;
  }
  if (inputEl.type === "checkbox") {
    inputEl.checked = Boolean(val);
  } else {
    inputEl.value = String(val ?? "");
  }
  inputEl.dispatchEvent?.(new Event("input", { bubbles: true }));
  inputEl.dispatchEvent?.(new Event("change", { bubbles: true }));
}

function findModuleSettingsContainer(rootEl) {
  if (!rootEl?.querySelector) return null;
  const direct = rootEl.querySelector(
    `section[data-tab="${MODULE_ID}"], section[data-category="${MODULE_ID}"], .tab[data-tab="${MODULE_ID}"]:not(button):not(a)`
  );
  if (direct) return direct;
  const firstInput = rootEl.querySelector(`[name^="${MODULE_ID}."]`);
  return firstInput?.closest?.("section.tab, section.category, .tab, .category") || null;
}

/**
 * Group and reorder `nyahr-tactical-ui` setting rows inside `#settings-config`
 * with clear section titles and per-setting reset-to-default buttons.
 */
export function organizeModuleSettingsDom(rootEl, { defaults = DEFAULTS } = {}) {
  const container = findModuleSettingsContainer(rootEl);
  if (!container) return { organized: false, sectionCount: 0, itemCount: 0 };

  const doc = container.ownerDocument || globalThis.document;
  if (!doc) return { organized: false, sectionCount: 0, itemCount: 0 };

  // Remove any stale headings on re-render
  container.querySelectorAll?.(".nyahr-settings-group-heading")?.forEach?.((n) => n.remove());

  const prefix = `${MODULE_ID}.`;
  const formGroups = [...(container.querySelectorAll?.(".form-group") || [])];
  const buckets = new Map();
  const nonSettingNodes = [];

  for (const fg of formGroups) {
    const input = fg.querySelector?.(`[name^="${prefix}"]`);
    if (!input) {
      nonSettingNodes.push(fg);
      continue;
    }
    const rawName = String(input.getAttribute?.("name") || input.name || "");
    const key = rawName.startsWith(prefix) ? rawName.slice(prefix.length) : "";
    if (!key) {
      nonSettingNodes.push(fg);
      continue;
    }

    const meta = classifySettingKey(key);
    if (!buckets.has(meta.secId)) buckets.set(meta.secId, []);
    buckets.get(meta.secId).push({ fg, key, input, itemIdx: meta.itemIdx });

    // Attach crisp reset-to-default icon right next to label (pf2e-toolbelt style)
    const defaultVal = defaults[key];
    const labelEl = fg.querySelector?.(":scope > label") || fg.querySelector?.("label");
    if (defaultVal !== undefined && labelEl && !labelEl.querySelector?.(".nyahr-setting-reset")) {
      const resetBtn = doc.createElement("button");
      resetBtn.type = "button";
      resetBtn.className = "nyahr-setting-reset";
      const resetTitle = localize("NYAHR_UI.SettingsOrganizer.ResetItem", "Reset to default");
      resetBtn.title = resetTitle;
      resetBtn.setAttribute("aria-label", resetTitle);
      resetBtn.innerHTML = '<i class="fa-solid fa-rotate-left" aria-hidden="true"></i>';

      const syncModifiedState = () => {
        const cur = readInputValue(input);
        const dirty = isSettingValueDifferent(defaultVal, cur);
        resetBtn.classList.toggle("is-modified", dirty);
        resetBtn.disabled = !dirty;
      };

      resetBtn.addEventListener("click", (ev) => {
        ev.preventDefault();
        ev.stopPropagation();
        writeInputValue(input, defaultVal);
        syncModifiedState();
      });
      input.addEventListener?.("input", syncModifiedState);
      input.addEventListener?.("change", syncModifiedState);
      syncModifiedState();
      labelEl.appendChild(resetBtn);
    }
  }

  if (buckets.size === 0) return { organized: false, sectionCount: 0, itemCount: 0 };

  const parentHost = formGroups[0]?.parentElement || container;
  const frag = doc.createDocumentFragment();
  let sectionCount = 0;
  let itemCount = 0;

  // Preserve any top menu/header controls above grouped sections
  for (const n of nonSettingNodes) {
    if (n.parentElement === parentHost) frag.appendChild(n);
  }

  const orderedSections = [
    ...SETTINGS_SECTIONS,
    { id: "other", titleKey: "NYAHR_UI.SettingsSections.Other", title: "Other Settings", icon: "fa-solid fa-sliders", keys: [] }
  ];

  for (const sec of orderedSections) {
    const rows = buckets.get(sec.id);
    if (!rows || rows.length === 0) continue;
    rows.sort((a, b) => a.itemIdx - b.itemIdx);

    const heading = doc.createElement("h3");
    heading.className = "nyahr-settings-group-heading";
    heading.dataset.nyahrSettingsSection = sec.id;
    const secTitle = sec.titleKey ? localize(sec.titleKey, sec.title) : sec.title;
    heading.innerHTML = `<i class="${sec.icon}" aria-hidden="true"></i><span>${secTitle}</span>`;
    frag.appendChild(heading);
    sectionCount += 1;

    for (const row of rows) {
      row.fg.dataset.nyahrSettingsSection = sec.id;
      frag.appendChild(row.fg);
      itemCount += 1;
    }
  }

  parentHost.appendChild(frag);
  container.classList?.add?.("nyahr-settings-organized");
  return { organized: true, sectionCount, itemCount };
}

export function installSettingsOrganizer() {
  if (installed) return false;
  installed = true;
  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("renderSettingsConfig", (_app, htmlOrEl) => {
      const root = htmlOrEl instanceof globalThis.HTMLElement
        ? htmlOrEl
        : (htmlOrEl?.[0] ?? _app?.element ?? globalThis.document?.getElementById?.("settings-config"));
      if (root) organizeModuleSettingsDom(root);
    });
  }
  return true;
}
