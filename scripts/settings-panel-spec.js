/**
 * NYAHR Tactical UI — Grouped Settings Panel Spec & Zero-Dependency Fallback
 *
 * Groups all 32 user-configurable settings across 5 concise tabs while leaving
 * only 3 core controls (`enabled`, `accentPreset`, `motionQuality`) visible on
 * Foundry's native Module Settings page plus 1 `registerMenu` button.
 *
 * Soft-integrates with `nyahr-hub`'s shared ApplicationV2 grouped settings panel
 * (`openGroupedSettingsPanel`) when active, and falls back seamlessly to a
 * self-contained zero-dependency `ApplicationV2` panel when `nyahr-hub` is absent.
 */

import { MODULE_ID, SETTINGS } from "./constants.js";
import { DEFAULTS } from "./settings.js";

export const SETTINGS_PANEL_ID = "nyahr-tactical-ui-settings";

function loc(key, fallback, i18nRef = null) {
  const i18n = i18nRef || globalThis.game?.i18n;
  if (i18n && typeof i18n.localize === "function") {
    const val = i18n.localize(key);
    if (val && val !== key) return val;
  }
  return fallback;
}

export const SETTINGS_PANEL_TABS = Object.freeze([
  Object.freeze({
    id: "theme",
    label: "NYAHR_UI.SettingsPanel.Tabs.Theme",
    icon: "fa-solid fa-palette",
    description: "NYAHR_UI.SettingsPanel.TabDesc.Theme",
    columns: 2,
    sections: Object.freeze([
      Object.freeze({
        id: "core-theme",
        title: "NYAHR_UI.SettingsPanel.Sections.CoreTheme",
        items: Object.freeze([
          { key: SETTINGS.ENABLED },
          { key: SETTINGS.ACCENT_PRESET },
          { key: SETTINGS.MOTION_QUALITY },
          { key: SETTINGS.GRID_BACKDROP },
          { key: SETTINGS.CUSTOM_LOGO },
          { key: SETTINGS.CUSTOM_PAUSE },
          { key: SETTINGS.SYNC_SIBLING_THEMES },
          { key: SETTINGS.CONSOLIDATE_CONTROLS }
        ])
      })
    ])
  }),
  Object.freeze({
    id: "audio",
    label: "NYAHR_UI.SettingsPanel.Tabs.Audio",
    icon: "fa-solid fa-volume-high",
    description: "NYAHR_UI.SettingsPanel.TabDesc.Audio",
    columns: 2,
    sections: Object.freeze([
      Object.freeze({
        id: "audio",
        title: "NYAHR_UI.SettingsPanel.Sections.Audio",
        items: Object.freeze([
          { key: SETTINGS.ENABLE_AUDIO },
          { key: SETTINGS.ENABLE_HOVER_TICK },
          {
            key: SETTINGS.AUDIO_VOLUME,
            unit: "%",
            span: 2,
            formatValue: (v) => `${Math.round(Number(v) * 100)}%`
          }
        ])
      })
    ])
  }),
  Object.freeze({
    id: "hud-clock",
    label: "NYAHR_UI.SettingsPanel.Tabs.HudClock",
    icon: "fa-solid fa-clock",
    description: "NYAHR_UI.SettingsPanel.TabDesc.HudClock",
    columns: 2,
    sections: Object.freeze([
      Object.freeze({
        id: "tactical-hud",
        title: "NYAHR_UI.SettingsPanel.Sections.TacticalHud",
        items: Object.freeze([
          { key: SETTINGS.HUD_TIME_ENABLED },
          { key: SETTINGS.HUD_DISTANCE_ENABLED },
          { key: SETTINGS.HUD_HEALTH_ENABLED },
          { key: SETTINGS.HUD_OVERRIDE_PF2E_HUD },
          { key: SETTINGS.SHEET_SKILL_COUNTER_ENABLED },
          { key: SETTINGS.HUD_CLOCKS_ENABLED }
        ])
      })
    ])
  }),
  Object.freeze({
    id: "odds-boss",
    label: "NYAHR_UI.SettingsPanel.Tabs.OddsBoss",
    icon: "fa-solid fa-crosshairs",
    description: "NYAHR_UI.SettingsPanel.TabDesc.OddsBoss",
    columns: 2,
    sections: Object.freeze([
      Object.freeze({
        id: "hit-odds",
        title: "NYAHR_UI.SettingsPanel.Sections.HitOdds",
        items: Object.freeze([
          { key: SETTINGS.XCOM_TARGET_ENABLED },
          { key: SETTINGS.XCOM_HIDE_EXACT_ODDS },
          { key: SETTINGS.XCOM_ANTI_REVERSE_JITTER },
          { key: SETTINGS.XCOM_GM_SEE_EXACT },
          {
            key: SETTINGS.XCOM_FUZZY_BAND_WIDTH,
            unit: "%",
            span: 2,
            formatValue: (v) => `${v}% (+/-${Math.round(Number(v) / 2)}%)`
          }
        ])
      }),
      Object.freeze({
        id: "boss-bar",
        title: "NYAHR_UI.SettingsPanel.Sections.BossBar",
        items: Object.freeze([
          { key: SETTINGS.BOSS_BAR_ENABLED },
          { key: SETTINGS.BOSS_BAR_SHOW_BUFFS },
          { key: SETTINGS.BOSS_BAR_DEFAULT_COLOR },
          { key: SETTINGS.BOSS_BAR_PLAYER_HP_MODE },
          { key: SETTINGS.BOSS_BAR_OVERRIDE_LEGACY }
        ])
      })
    ])
  }),
  Object.freeze({
    id: "chat-autohide",
    label: "NYAHR_UI.SettingsPanel.Tabs.ChatAutoHide",
    icon: "fa-solid fa-table-columns",
    description: "NYAHR_UI.SettingsPanel.TabDesc.ChatAutoHide",
    columns: 2,
    sections: Object.freeze([
      Object.freeze({
        id: "chat-layout",
        title: "NYAHR_UI.SettingsPanel.Sections.ChatLayout",
        items: Object.freeze([
          { key: SETTINGS.DOCK_WIDGETS_TO_CHAT },
          { key: SETTINGS.CHAT_LEFT_POPOUT },
          {
            key: SETTINGS.CHAT_LEFT_POPOUT_SEC,
            unit: "s",
            span: 2,
            formatValue: (v) => `${v}s`
          },
          { key: SETTINGS.AUTO_HIDE_CHROME },
          {
            key: SETTINGS.AUTO_HIDE_DELAY_MS,
            unit: "s",
            span: 2,
            formatValue: (v) => `${(Number(v) / 1000).toFixed(1)}s`
          }
        ])
      })
    ])
  })
]);

/**
 * Build the spec object passed to `nyahr-hub.api.openGroupedSettingsPanel(spec)`
 * or the standalone fallback panel.
 */
export function buildTacticalUiSettingsPanelSpec(options = {}) {
  return {
    id: SETTINGS_PANEL_ID,
    moduleId: MODULE_ID,
    title: "NYAHR_UI.SettingsMenu.WindowTitle",
    subtitle: "NYAHR_UI.SettingsMenu.WindowSubtitle",
    icon: "fa-solid fa-sliders",
    layout: "sidebar",
    columns: 2,
    width: 900,
    height: 640,
    initialTab: options.initialTab || "theme",
    gameRef: options.gameRef || undefined,
    onSettingChanged: options.onSettingChanged || undefined,
    tabs: SETTINGS_PANEL_TABS
  };
}

/**
 * Collect every setting key referenced by the grouped settings panel spec.
 */
export function getPanelCoveredSettingKeys() {
  const keys = [];
  for (const tab of SETTINGS_PANEL_TABS) {
    for (const sec of tab.sections || []) {
      for (const item of sec.items || []) {
        if (item?.key) keys.push(item.key);
      }
    }
  }
  return keys;
}

const TAB_ALIAS_MAP = Object.freeze({
  appearance: "theme",
  theme: "theme",
  audio: "audio",
  tacticalHud: "hud-clock",
  "hud-clock": "hud-clock",
  "odds-boss": "odds-boss",
  "chat-autohide": "chat-autohide"
});

/* ---------- Zero-Dependency Standalone Fallback Panel (when nyahr-hub is inactive) ---------- */

class FallbackApplicationV2 {
  constructor(options = {}) {
    this.options = options;
    this.rendered = false;
    this.element = null;
  }
  render() {
    this.rendered = true;
    return this;
  }
  async close() {
    this.rendered = false;
    this.element = null;
    return this;
  }
  bringToFront() {}
}

let activeFallbackPanel = null;

function readSettingCfg(gameRef, key) {
  const map = gameRef?.settings?.settings;
  if (!map) return null;
  const fullKey = `${MODULE_ID}.${key}`;
  return typeof map.get === "function" ? (map.get(fullKey) || null) : (map[fullKey] || null);
}

function readSettingVal(gameRef, key, fallback) {
  try {
    if (typeof gameRef?.settings?.get === "function") {
      const val = gameRef.settings.get(MODULE_ID, key);
      if (val !== undefined) return val;
    }
  } catch {
    /* ignore pre-init read */
  }
  return fallback;
}

function canEditSetting(cfg, gameRef) {
  const scope = cfg?.scope ?? "client";
  if (scope === "world") return Boolean(gameRef?.user?.isGM);
  return true;
}

function isSettingValueDifferent(a, b) {
  if (Object.is(a, b)) return false;
  if (a && b && typeof a === "object" && typeof b === "object") {
    try {
      return JSON.stringify(a) !== JSON.stringify(b);
    } catch {
      return true;
    }
  }
  return true;
}

function formatRangeReadout(item, rawVal) {
  if (typeof item?.formatValue === "function") {
    try {
      return String(item.formatValue(rawVal));
    } catch {
      /* fallback below */
    }
  }
  return String(rawVal ?? "");
}

/**
 * Render the standalone zero-dependency grouped settings UI into `containerEl`.
 */
export function renderStandaloneSettingsDOM(
  containerEl,
  spec = buildTacticalUiSettingsPanelSpec(),
  options = {}
) {
  const doc = options.doc || containerEl?.ownerDocument || globalThis.document;
  const gameRef = options.gameRef || spec.gameRef || globalThis.game;
  if (!containerEl || !doc) return null;

  const tabs = Array.isArray(spec.tabs) ? spec.tabs : SETTINGS_PANEL_TABS;
  const state = options.state || { activeTab: options.activeTab || spec.initialTab || tabs[0].id };
  if (typeof state.isResetting !== "boolean") state.isResetting = false;
  if (!tabs.some((t) => t.id === state.activeTab)) state.activeTab = tabs[0].id;
  const i18nRef = gameRef?.i18n;
  const controlBindings = new Map();

  const el = (tag, cls = "", text = undefined) => {
    const n = doc.createElement(tag);
    if (cls) n.className = cls;
    if (text !== undefined) n.textContent = text;
    return n;
  };

  const rerender = () => renderStandaloneSettingsDOM(containerEl, spec, { ...options, doc, gameRef, state });

  const syncControlsInPlace = (keys) => {
    for (const key of keys) {
      const binding = controlBindings.get(key);
      if (!binding) continue;
      const val = readSettingVal(gameRef, key, binding.defaultVal);
      if (binding.kind === "select") {
        const strVal = String(val ?? "");
        binding.input.value = strVal;
        for (const opt of binding.input.children || []) {
          opt.selected = String(opt.value) === strVal;
        }
      } else if (binding.kind === "boolean") {
        binding.input.checked = Boolean(val);
      } else if (binding.kind === "number") {
        const strVal = String(val ?? binding.defaultVal ?? 0);
        binding.input.value = strVal;
        if (binding.out) binding.out.textContent = formatRangeReadout(binding.item, val);
      } else {
        binding.input.value = String(val ?? "");
      }
    }
  };

  const shell = el("div", "nyahr-ui-gsp-shell");
  const nav = el("nav", "nyahr-ui-gsp-nav");
  nav.setAttribute("role", "tablist");
  for (const tab of tabs) {
    const active = tab.id === state.activeTab;
    const btn = el("button", `nyahr-ui-gsp-tab${active ? " is-active" : ""}`);
    btn.type = "button";
    btn.dataset.tabId = tab.id;
    btn.setAttribute("role", "tab");
    btn.setAttribute("aria-selected", active ? "true" : "false");
    if (tab.icon) {
      const icon = el("i", tab.icon);
      icon.setAttribute("aria-hidden", "true");
      btn.appendChild(icon);
    }
    btn.appendChild(el("span", "nyahr-ui-gsp-tab-label", loc(tab.label, tab.id, i18nRef)));
    btn.addEventListener("click", () => {
      if (state.activeTab === tab.id) return;
      state.activeTab = tab.id;
      rerender();
    });
    nav.appendChild(btn);
  }

  const pane = el("div", "nyahr-ui-gsp-pane");
  pane.setAttribute("role", "tabpanel");
  const activeTab = tabs.find((t) => t.id === state.activeTab) || tabs[0];
  if (activeTab.description) {
    pane.appendChild(el("p", "nyahr-ui-gsp-desc", loc(activeTab.description, "", i18nRef)));
  }

  for (const sec of activeTab.sections || []) {
    const secEl = el("section", "nyahr-ui-gsp-section");
    if (sec.title) {
      secEl.appendChild(el("h3", "nyahr-ui-gsp-section-title", loc(sec.title, sec.id, i18nRef)));
    }
    const grid = el("div", "nyahr-ui-gsp-grid");
    for (const item of sec.items || []) {
      const cfg = readSettingCfg(gameRef, item.key);
      const defaultVal = cfg?.default !== undefined ? cfg.default : DEFAULTS[item.key];
      const currentVal = readSettingVal(gameRef, item.key, defaultVal);
      const editable = canEditSetting(cfg, gameRef);
      const row = el("div", `nyahr-ui-gsp-row${item.span === 2 ? " is-span-2" : ""}${editable ? "" : " is-locked"}`);
      row.dataset.settingKey = item.key;

      const labelText = loc(cfg?.name || `NYAHR_UI.Settings.${item.key}.Name`, item.key, i18nRef);
      const hintText = loc(cfg?.hint || "", "", i18nRef);
      const inputId = `nyahr-ui-gsp-${item.key}`;
      const label = el("label", "nyahr-ui-gsp-label", labelText);
      label.setAttribute("for", inputId);
      row.appendChild(label);
      if (hintText) {
        row.appendChild(el("p", "nyahr-ui-gsp-hint", hintText));
      }

      const write = async (val) => {
        if (!canEditSetting(cfg, gameRef)) return false;
        if (typeof gameRef?.settings?.set === "function") {
          await gameRef.settings.set(MODULE_ID, item.key, val);
          spec.onSettingChanged?.(item.key, val);
          return true;
        }
        return false;
      };

      const choices = cfg?.choices;
      if (choices && typeof choices === "object") {
        const select = doc.createElement("select");
        select.id = inputId;
        select.className = "nyahr-ui-gsp-select";
        select.disabled = !editable;
        for (const [val, lbl] of Object.entries(choices)) {
          const opt = doc.createElement("option");
          opt.value = val;
          opt.textContent = loc(lbl, val, i18nRef);
          opt.selected = String(currentVal) === String(val);
          select.appendChild(opt);
        }
        select.addEventListener("change", () => write(select.value));
        controlBindings.set(item.key, { kind: "select", input: select, out: null, defaultVal, item });
        row.appendChild(select);
      } else if (cfg?.type === Boolean || typeof defaultVal === "boolean") {
        const input = doc.createElement("input");
        input.type = "checkbox";
        input.id = inputId;
        input.className = "nyahr-ui-gsp-check";
        input.checked = Boolean(currentVal);
        input.disabled = !editable;
        input.addEventListener("change", () => write(Boolean(input.checked)));
        controlBindings.set(item.key, { kind: "boolean", input, out: null, defaultVal, item });
        row.appendChild(input);
      } else if (cfg?.type === Number || typeof defaultVal === "number") {
        const input = doc.createElement("input");
        input.type = cfg?.range ? "range" : "number";
        input.id = inputId;
        input.className = cfg?.range ? "nyahr-ui-gsp-range" : "nyahr-ui-gsp-input";
        input.disabled = !editable;
        if (cfg?.range) {
          input.min = String(cfg.range.min);
          input.max = String(cfg.range.max);
          input.step = String(cfg.range.step);
        }
        input.value = String(currentVal ?? defaultVal ?? 0);
        const out = cfg?.range ? el("output", "nyahr-ui-gsp-out", formatRangeReadout(item, input.value)) : null;
        if (out) {
          input.addEventListener("input", () => { out.textContent = formatRangeReadout(item, input.value); });
        }
        input.addEventListener("change", () => {
          const parsed = Number(input.value);
          if (Number.isFinite(parsed)) write(parsed);
        });
        controlBindings.set(item.key, { kind: "number", input, out, defaultVal, item });
        if (out) {
          const wrap = el("div", "nyahr-ui-gsp-range-wrap");
          wrap.appendChild(input);
          wrap.appendChild(out);
          row.appendChild(wrap);
        } else {
          row.appendChild(input);
        }
      } else {
        const input = doc.createElement("input");
        input.type = "text";
        input.id = inputId;
        input.className = "nyahr-ui-gsp-input";
        input.value = String(currentVal ?? "");
        input.disabled = !editable;
        if (item.placeholder) {
          input.placeholder = loc(item.placeholder, "", i18nRef);
        }
        input.addEventListener("change", () => write(input.value.trim()));
        controlBindings.set(item.key, { kind: "text", input, out: null, defaultVal, item });
        row.appendChild(input);
      }

      grid.appendChild(row);
    }
    secEl.appendChild(grid);
    pane.appendChild(secEl);
  }

  const footer = el("footer", "nyahr-ui-gsp-footer");
  const resetTabBtn = el("button", "nyahr-ui-gsp-btn", loc("NYAHR_UI.ControlRoom.ResetTab", "Reset Tab", i18nRef));
  resetTabBtn.type = "button";
  const resetAllBtn = el("button", "nyahr-ui-gsp-btn", loc("NYAHR_UI.ControlRoom.ResetAll", "Reset All", i18nRef));
  resetAllBtn.type = "button";

  const runReset = async (targetKeys) => {
    if (state.isResetting || typeof gameRef?.settings?.set !== "function") return;
    state.isResetting = true;
    resetTabBtn.disabled = true;
    resetAllBtn.disabled = true;
    const changedKeys = [];
    try {
      for (const key of targetKeys) {
        const cfg = readSettingCfg(gameRef, key);
        if (!canEditSetting(cfg, gameRef)) continue;
        const def = cfg?.default !== undefined ? cfg.default : DEFAULTS[key];
        if (def === undefined) continue;
        const cur = readSettingVal(gameRef, key, def);
        if (!isSettingValueDifferent(cur, def)) continue;
        await gameRef.settings.set(MODULE_ID, key, def);
        spec.onSettingChanged?.(key, def);
        changedKeys.push(key);
      }
      if (changedKeys.length > 0) {
        syncControlsInPlace(changedKeys);
      }
    } finally {
      state.isResetting = false;
      resetTabBtn.disabled = false;
      resetAllBtn.disabled = false;
    }
  };

  resetTabBtn.addEventListener("click", () => {
    const keys = [];
    for (const sec of activeTab.sections || []) {
      for (const item of sec.items || []) {
        if (item?.key) keys.push(item.key);
      }
    }
    return runReset(keys);
  });

  resetAllBtn.addEventListener("click", () => runReset(getPanelCoveredSettingKeys()));

  const closeBtn = el("button", "nyahr-ui-gsp-btn is-primary", loc("NYAHR_UI.ControlRoom.Done", "Done", i18nRef));
  closeBtn.type = "button";
  closeBtn.addEventListener("click", () => options.onClose?.());

  footer.appendChild(resetTabBtn);
  footer.appendChild(resetAllBtn);
  if (typeof options.onClose === "function") footer.appendChild(closeBtn);

  const body = el("div", "nyahr-ui-gsp-body");
  body.appendChild(nav);
  body.appendChild(pane);
  shell.appendChild(body);
  shell.appendChild(footer);

  containerEl.replaceChildren(shell);
  return shell;
}

function createStandaloneSettingsAppClass(spec) {
  const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? FallbackApplicationV2;
  const i18nRef = spec.gameRef?.i18n;
  return class NyahrTacticalUiStandaloneSettingsApp extends Base {
    static DEFAULT_OPTIONS = {
      id: `${SETTINGS_PANEL_ID}-standalone`,
      classes: ["nyahr-ui-gsp-app"],
      tag: "div",
      position: { width: spec.width || 900, height: spec.height || 640 },
      window: {
        resizable: true,
        minimizable: true,
        icon: "fa-solid fa-sliders",
        title: loc(spec.title, "NYAHR UI Settings", i18nRef)
      }
    };

    constructor(options = {}) {
      super(options);
      this.spec = spec;
      this.uiState = { activeTab: options.tab || spec.initialTab || "theme" };
    }

    async _prepareContext() {
      return { spec: this.spec, uiState: this.uiState };
    }

    async _renderHTML() {
      const host = globalThis.document.createElement("div");
      host.className = "nyahr-ui-gsp-root";
      renderStandaloneSettingsDOM(host, this.spec, {
        state: this.uiState,
        gameRef: this.spec.gameRef,
        onClose: () => this.close()
      });
      return host;
    }

    _replaceHTML(result, content) {
      content.replaceChildren(result);
    }

    async close(options) {
      if (activeFallbackPanel === this) activeFallbackPanel = null;
      return super.close(options);
    }
  };
}

/**
 * Open the NYAHR Tactical UI settings panel:
 * prefers `nyahr-hub`'s shared grouped settings panel when active,
 * otherwise opens the self-contained zero-dependency fallback panel.
 */
export function openTacticalUiSettingsPanel(tabId = null, options = {}) {
  const g = options.gameRef || globalThis.game;
  const mappedTab = tabId ? (TAB_ALIAS_MAP[tabId] || "theme") : (activeFallbackPanel?.uiState?.activeTab || "theme");
  const spec = buildTacticalUiSettingsPanelSpec({
    initialTab: mappedTab,
    gameRef: g,
    onSettingChanged: options.onSettingChanged
  });

  const hubMod = g?.modules?.get?.("nyahr-hub");
  const hubOpen = hubMod?.active ? hubMod?.api?.openGroupedSettingsPanel : null;
  if (typeof hubOpen === "function") {
    return hubOpen(spec, { tab: tabId ? mappedTab : undefined });
  }

  if (typeof options.fallbackOpen === "function") {
    return options.fallbackOpen(mappedTab);
  }

  if (!activeFallbackPanel) {
    const AppClass = createStandaloneSettingsAppClass(spec);
    activeFallbackPanel = new AppClass({ tab: mappedTab });
  } else {
    activeFallbackPanel.spec = spec;
    if (tabId) {
      activeFallbackPanel.uiState.activeTab = mappedTab;
    }
  }

  const panel = activeFallbackPanel;
  let renderPromise;
  try {
    renderPromise = Promise.resolve(panel.render({ force: true }));
  } catch {
    renderPromise = Promise.resolve(panel.render(true));
  }
  renderPromise
    .then(() => {
      try {
        if (panel?.element) panel.bringToFront?.();
      } catch {
        /* ignore focus errors */
      }
    })
    .catch(() => {
      /* ignore render errors */
    });
  return panel;
}
