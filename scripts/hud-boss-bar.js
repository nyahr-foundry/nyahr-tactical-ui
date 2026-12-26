/**
 * NYAHR Tactical UI — Tactical Multi-Layer Boss Bar HUD (#nyahr-boss-bar-stage)
 *
 * Absorbs and upgrades legacy boss bar modules into a high-contrast slanted Raid Boss HUD:
 * - Circular crimson-framed Boss portrait + "BATTLE BOSS" emblem banner
 * - Slanted ATG charge gauge (Pips or continuous Bar) with GM manual controls
 *   (-1 / +1 / MAX / Release) AND automatic charge rules (Combat Round / Boss Turn / On Damage)
 * - Slanted multi-layer HP bar (`xN`) in 4 tactical color presets:
 *   Blue, Yellow, Red, and Purple
 * - Smooth 650ms delayed ghost damage trail, TempHP overlay, one-shot 360ms hit recoil
 * - Optional secondary stagger gauge
 * - Visible global Buffs/Conditions strip strictly synchronized with `nyahr-effects-halo`
 *   visibility rules (hidden / mystery ?xN / full / inherit) — zero player info leak!
 *
 * Zero setInterval, zero backdrop-filter, zero infinite CSS animations.
 */

import { MODULE_ID, SETTINGS, SOUND_KINDS } from "./constants.js";
import { getUiState, readSetting, invalidateUiSettingsCache, getUiSettingsCacheEpoch } from "./settings.js";
import { playUiSound } from "./audio-engine.js";
import { isCinemaModeActive } from "./auto-hide-chrome.js";
import { localize } from "./i18n.js";

export const BOSS_BAR_STAGE_ID = "nyahr-boss-bar-stage";
export const HALO_FLAG_SCOPE = "nyahr-effects-halo";

export const BOSS_BAR_COLORS = Object.freeze({
  blue: Object.freeze({
    id: "blue",
    labelKey: "NYAHR_UI.BossBar.Colors.blue",
    label: "Blue",
    fill: "linear-gradient(180deg, #5cc7ff 0%, #2794e6 52%, #1974c2 100%)",
    under: "linear-gradient(180deg, #164978 0%, #0e3154 100%)",
    border: "#6cd3ff",
    accent: "#38bdf8"
  }),
  yellow: Object.freeze({
    id: "yellow",
    labelKey: "NYAHR_UI.BossBar.Colors.yellow",
    label: "Yellow",
    fill: "linear-gradient(180deg, #ffe066 0%, #e6a817 52%, #c48408 100%)",
    under: "linear-gradient(180deg, #6e4a06 0%, #4d3203 100%)",
    border: "#ffd64d",
    accent: "#f5b82e"
  }),
  red: Object.freeze({
    id: "red",
    labelKey: "NYAHR_UI.BossBar.Colors.red",
    label: "Red",
    fill: "linear-gradient(180deg, #e35d78 0%, #c83856 52%, #a32541 100%)",
    under: "linear-gradient(180deg, #691b2e 0%, #4b1120 100%)",
    border: "#ff6b85",
    accent: "#ef4444"
  }),
  purple: Object.freeze({
    id: "purple",
    labelKey: "NYAHR_UI.BossBar.Colors.purple",
    label: "Purple",
    fill: "linear-gradient(180deg, #db8cff 0%, #b359e0 52%, #8e38bd 100%)",
    under: "linear-gradient(180deg, #551f7a 0%, #3a1357 100%)",
    border: "#d58eff",
    accent: "#c084fc"
  })
});

export const BOSS_HP_MODES = Object.freeze({
  INHERIT: "inherit",
  EXACT: "exact",
  PERCENT: "percent",
  HIDDEN: "hidden"
});

export const BOSS_CHARGE_STYLES = Object.freeze({
  PIPS: "pips",
  BAR: "bar",
  OFF: "off"
});

export const BOSS_AUTO_CHARGE_MODES = Object.freeze({
  MANUAL: "manual",
  COMBAT_ROUND: "combatRound",
  BOSS_TURN: "bossTurn",
  ON_DAMAGE: "onDamage"
});

export const DEFAULT_PHYSICAL_SLUGS = Object.freeze(new Set([
  "prone",
  "dying",
  "unconscious",
  "grabbed",
  "restrained",
  "blinded",
  "paralyzed",
  "petrified",
  "immobilized",
  "persistent-damage",
  "dead"
]));

const LEGACY_BOSS_MOD_IDS = Object.freeze(["bossbar", "pf2e-mmo-bossbar"]);

let installed = false;
let stageEl = null;
let bodyObserver = null;
let lastCombatRound = null;
let lastCombatTurnKey = "";
const lastHpByUuid = new Map();
const ghostTrailByUuid = new Map(); // uuid -> { pct, timerId }

export function detectLegacyBossBarMods(gameObj = globalThis.game) {
  const active = [];
  for (const id of LEGACY_BOSS_MOD_IDS) {
    if (gameObj?.modules?.get?.(id)?.active === true) active.push(id);
  }
  return active;
}

export function isBossBarYieldingToLegacy(state = getUiState(), gameObj = globalThis.game) {
  if (state?.bossBarOverrideLegacy === true) return false;
  return detectLegacyBossBarMods(gameObj).length > 0;
}

export function normalizeBossEntry(raw, fallbackUuid = "", defaultColor = "purple") {
  const src = raw && typeof raw === "object" ? raw : {};
  const uuid = String(src.uuid || fallbackUuid || "").trim();
  const colorRaw = String(src.color || defaultColor || "purple").toLowerCase();
  const color = BOSS_BAR_COLORS[colorRaw] ? colorRaw : "purple";

  const hpModeRaw = String(src.hpMode || BOSS_HP_MODES.INHERIT).toLowerCase();
  const hpMode = Object.values(BOSS_HP_MODES).includes(hpModeRaw) ? hpModeRaw : BOSS_HP_MODES.INHERIT;

  const chargeStyleRaw = String(src.chargeStyle || BOSS_CHARGE_STYLES.PIPS).toLowerCase();
  const chargeStyle = Object.values(BOSS_CHARGE_STYLES).includes(chargeStyleRaw)
    ? chargeStyleRaw
    : BOSS_CHARGE_STYLES.PIPS;

  const autoModeRaw = String(src.autoChargeMode || BOSS_AUTO_CHARGE_MODES.MANUAL);
  const autoChargeMode = Object.values(BOSS_AUTO_CHARGE_MODES).includes(autoModeRaw)
    ? autoModeRaw
    : BOSS_AUTO_CHARGE_MODES.MANUAL;

  const rawLayer = Number(src.hpPerLayer);
  const hpPerLayer = Number.isFinite(rawLayer) && rawLayer > 0 ? Math.max(1, Math.round(rawLayer)) : 0;

  const maxCap = chargeStyle === BOSS_CHARGE_STYLES.PIPS ? 12 : 100;
  const rawCMax = Number(src.chargeMax);
  const chargeMax = Number.isFinite(rawCMax)
    ? Math.max(1, Math.min(maxCap, Math.round(rawCMax)))
    : (chargeStyle === BOSS_CHARGE_STYLES.PIPS ? 3 : 100);
  const rawCVal = Number(src.chargeValue);
  const chargeValue = Number.isFinite(rawCVal)
    ? Math.max(0, Math.min(chargeMax, Math.round(rawCVal)))
    : 0;

  const rawStep = Number(src.autoChargeStep);
  const autoChargeStep = Number.isFinite(rawStep) ? Math.max(1, Math.min(25, Math.round(rawStep))) : 1;

  const rawGMax = Number(src.groggyMax);
  const groggyMax = Number.isFinite(rawGMax) ? Math.max(1, Math.min(1000, Math.round(rawGMax))) : 100;
  const rawGVal = Number(src.groggyValue);
  const groggyValue = Number.isFinite(rawGVal) ? Math.max(0, Math.min(groggyMax, Math.round(rawGVal))) : 0;

  const portraitSource = src.portraitSource === "token" ? "token" : "actor";
  const rawPScale = Number(src.portraitScale);
  const portraitScale = Number.isFinite(rawPScale)
    ? Math.max(0.5, Math.min(3, Math.round(rawPScale * 100) / 100))
    : 1.22;
  const rawPX = Number(src.portraitOffsetX);
  const portraitOffsetX = Number.isFinite(rawPX) ? Math.max(-80, Math.min(80, Math.round(rawPX))) : 0;
  const rawPY = Number(src.portraitOffsetY);
  const portraitOffsetY = Number.isFinite(rawPY) ? Math.max(-80, Math.min(80, Math.round(rawPY))) : -6;

  return {
    uuid,
    tokenId: String(src.tokenId || "").trim(),
    sceneId: String(src.sceneId || "").trim(),
    name: String(src.name || "").trim().slice(0, 64),
    badgeText: (String(src.badgeText || "BATTLE BOSS").trim().slice(0, 24)) || "BATTLE BOSS",
    color,
    hpPerLayer,
    hpMode,
    chargeStyle,
    chargeValue,
    chargeMax,
    chargeLabel: (String(src.chargeLabel || "ATG").trim().slice(0, 14)) || "ATG",
    autoChargeMode,
    autoChargeStep,
    groggyEnabled: Boolean(src.groggyEnabled),
    groggyValue,
    groggyMax,
    groggyLabel: (String(src.groggyLabel || localize("NYAHR_UI.BossBar.GroggyLabel", "Stagger")).trim().slice(0, 12)) || localize("NYAHR_UI.BossBar.GroggyLabel", "Stagger"),
    portraitSource,
    portraitScale,
    portraitOffsetX,
    portraitOffsetY,
    portraitPopout: src.portraitPopout !== false,
    showBuffs: src.showBuffs !== false,
    hidden: Boolean(src.hidden),
    order: Number.isFinite(Number(src.order)) ? Number(src.order) : 0
  };
}

export function normalizeBossBarsMap(rawMap, defaultColor = "purple") {
  if (!rawMap || typeof rawMap !== "object") return {};
  const out = {};
  let idx = 0;
  for (const [key, item] of Object.entries(rawMap)) {
    if (!item || typeof item !== "object") continue;
    const entry = normalizeBossEntry({ order: idx, ...item }, key, defaultColor);
    if (!entry.uuid) continue;
    out[entry.uuid] = entry;
    idx += 1;
  }
  return out;
}

/**
 * Pure multi-layer HP calculator supporting exact, percent, and hidden player modes.
 */
export function computeBossLayerMetrics({
  hp = 0,
  maxHp = 1,
  tempHp = 0,
  hpPerLayer = 0,
  hpMode = BOSS_HP_MODES.PERCENT,
  isGM = false
} = {}) {
  const safeMax = Math.max(1, Math.round(Number(maxHp) || 1));
  const safeHp = Math.max(0, Math.round(Number(hp) || 0));
  const safeTemp = Math.max(0, Math.round(Number(tempHp) || 0));
  const layerSize = Number(hpPerLayer) > 0 && Number(hpPerLayer) < safeMax
    ? Math.round(Number(hpPerLayer))
    : safeMax;

  const isMultiLayer = layerSize < safeMax;
  const maxLayers = Math.max(1, Math.ceil(safeMax / layerSize));
  const layers = safeHp <= 0 ? 0 : Math.ceil(safeHp / layerSize);
  const currentLayerHp = safeHp <= 0 ? 0 : (((safeHp - 1) % layerSize) + 1);
  const layerPercent = safeHp <= 0 ? 0 : Math.max(0, Math.min(100, (currentLayerHp / layerSize) * 100));
  const totalPercent = Math.max(0, Math.min(100, (safeHp / safeMax) * 100));
  const tempPercent = Math.max(0, Math.min(100, (safeTemp / layerSize) * 100));

  const effectiveMode = isGM ? BOSS_HP_MODES.EXACT : (hpMode || BOSS_HP_MODES.PERCENT);
  let hpText = "";
  if (effectiveMode === BOSS_HP_MODES.EXACT) {
    hpText = `${safeHp.toLocaleString("en-US")} / ${safeMax.toLocaleString("en-US")}` +
      (safeTemp > 0 ? ` (+${safeTemp.toLocaleString("en-US")})` : "");
  } else if (effectiveMode === BOSS_HP_MODES.PERCENT) {
    hpText = `${totalPercent.toFixed(1)}%` + (safeTemp > 0 ? " +SHD" : "");
  }

  return {
    hp: safeHp,
    maxHp: safeMax,
    tempHp: safeTemp,
    layerSize,
    isMultiLayer,
    layers,
    maxLayers,
    hasUnderLayer: layers > 1,
    currentLayerHp,
    layerPercent,
    totalPercent,
    tempPercent,
    hpText
  };
}

/**
 * Pure ATG charge mutation helper.
 */
export function stepBossCharge(entry, delta = 1) {
  const norm = normalizeBossEntry(entry, entry?.uuid);
  if (delta === "release" || delta === "reset") {
    return { ...norm, chargeValue: 0 };
  }
  if (delta === "max" || delta === "full") {
    return { ...norm, chargeValue: norm.chargeMax };
  }
  const nextVal = Math.max(0, Math.min(norm.chargeMax, norm.chargeValue + (Number(delta) || 0)));
  return { ...norm, chargeValue: nextVal };
}

/**
 * Pure auto-charge evaluator for combatRound / bossTurn / onDamage hooks.
 */
export function evaluateAutoCharge(entry, triggerType) {
  const norm = normalizeBossEntry(entry, entry?.uuid);
  if (norm.chargeStyle === BOSS_CHARGE_STYLES.OFF) return null;
  if (norm.autoChargeMode !== triggerType) return null;
  if (norm.chargeValue >= norm.chargeMax) return null;
  const nextVal = Math.min(norm.chargeMax, norm.chargeValue + norm.autoChargeStep);
  if (nextVal === norm.chargeValue) return null;
  return { ...norm, chargeValue: nextVal };
}

function parseSlugList(raw) {
  if (raw instanceof Set) return raw;
  if (Array.isArray(raw)) return new Set(raw.map((s) => String(s || "").trim().toLowerCase()).filter(Boolean));
  if (typeof raw === "string") {
    const items = raw.split(/[,;\s]+/).map((s) => s.trim().toLowerCase()).filter(Boolean);
    if (items.length > 0) return new Set(items);
  }
  return DEFAULT_PHYSICAL_SLUGS;
}

function readHaloConfig(gameObj = globalThis.game) {
  try {
    const mod = gameObj?.modules?.get?.(HALO_FLAG_SCOPE);
    if (mod?.active && typeof mod.api?.getConfig === "function") {
      return mod.api.getConfig();
    }
  } catch {
    /* ignore */
  }
  return {
    defaultNonAllyVisibility: "mystery",
    maskScope: "effects-only",
    physicalConditionSlugs: [...DEFAULT_PHYSICAL_SLUGS],
    hideMysteryCount: false,
    maskUnidentifiedOnAllies: true
  };
}

/**
 * Strictly synchronized with `nyahr-effects-halo` visibility rules:
 * - Reads `flags["nyahr-effects-halo"].visibility` (Token > Actor > Halo default)
 * - Always strips `flags.pf2e.hidden` / `flags["nyahr-effects-halo"].hidden` for non-GM
 * - Non-GM in `hidden` mode receives ZERO items and ZERO mystery badge
 * - Non-GM in `mystery` mode sees ONLY visible physical/whitelist items and folds all
 *   other buffs/spells into `mysteryCount` (zero real names in player DOM!)
 */
export function collectVisibleBossBuffs(
  actor,
  token = null,
  {
    isGM = false,
    haloConfig = null,
    gameObj = globalThis.game
  } = {}
) {
  const empty = {
    mode: "mystery",
    visibleItems: [],
    mysteryCount: 0,
    hideMysteryCount: false,
    gmHiddenItems: []
  };
  if (!actor) return empty;

  const cfg = haloConfig || readHaloConfig(gameObj);
  const physicalSlugs = parseSlugList(cfg.physicalConditionSlugs);
  const maskScope = String(cfg.maskScope || "effects-only");

  const tokenVis = token?.document?.flags?.[HALO_FLAG_SCOPE]?.visibility
    ?? token?.flags?.[HALO_FLAG_SCOPE]?.visibility;
  const actorVis = actor?.flags?.[HALO_FLAG_SCOPE]?.visibility;
  const rawOverride = (tokenVis && tokenVis !== "inherit")
    ? tokenVis
    : (actorVis && actorVis !== "inherit")
      ? actorVis
      : "inherit";

  const disposition = Number(token?.document?.disposition ?? token?.disposition ?? actor?.prototypeToken?.disposition ?? -1);
  const isFriendly = actor?.type === "character" || disposition >= 1;
  const effectivePlayerMode = rawOverride !== "inherit"
    ? rawOverride
    : (isFriendly ? "full" : String(cfg.defaultNonAllyVisibility || "mystery"));

  // Gather active PF2e conditions & effects cleanly
  const rawItems = [];
  const seenIds = new Set();
  const pushItem = (item, sourceType) => {
    if (!item) return;
    if (item.isExpired === true) return;
    if (item.system?.active === false) return;
    const id = String(item.id || item._id || item.slug || item.name || "");
    if (!id || seenIds.has(id)) return;
    seenIds.add(id);

    const slug = String(item.slug || item.system?.slug || "").toLowerCase();
    const isHidden = Boolean(
      item.flags?.pf2e?.hidden === true ||
      item.flags?.[HALO_FLAG_SCOPE]?.hidden === true
    );
    const isUnidentified = Boolean(item.system?.unidentified === true || item.isUnidentified === true);
    const badgeVal = item.badge?.value ?? item.system?.value?.value ?? null;
    const badgeLabel = badgeVal !== null && badgeVal !== undefined && Number.isFinite(Number(badgeVal))
      ? String(badgeVal)
      : "";
    const durationVal = item.remainingDuration?.label || "";

    rawItems.push({
      id,
      slug,
      sourceType,
      name: String(item.name || slug || "Effect"),
      img: String(item.img || "icons/svg/aura.svg"),
      badge: badgeLabel,
      duration: String(durationVal || ""),
      isHidden,
      isUnidentified,
      isPhysical: sourceType === "condition" && physicalSlugs.has(slug)
    });
  };

  const conditions = actor?.itemTypes?.condition ?? actor?.conditions?.active ?? [];
  for (const c of conditions) pushItem(c, "condition");
  const effects = actor?.itemTypes?.effect ?? [];
  for (const e of effects) pushItem(e, "effect");

  // Hard strip isHidden for non-GM viewers before any counting
  const eligible = isGM ? rawItems : rawItems.filter((it) => !it.isHidden);

  if (effectivePlayerMode === "hidden") {
    if (!isGM) {
      return {
        mode: "hidden",
        visibleItems: [],
        mysteryCount: 0,
        hideMysteryCount: Boolean(cfg.hideMysteryCount),
        gmHiddenItems: []
      };
    }
    return {
      mode: "hidden",
      visibleItems: [],
      mysteryCount: eligible.length,
      hideMysteryCount: Boolean(cfg.hideMysteryCount),
      gmHiddenItems: eligible
    };
  }

  if (effectivePlayerMode === "full") {
    const visibleItems = [];
    const folded = [];
    for (const it of eligible) {
      if (it.isHidden || (!isGM && cfg.maskUnidentifiedOnAllies && it.isUnidentified)) {
        folded.push(it);
      } else {
        visibleItems.push(it);
      }
    }
    return {
      mode: "full",
      visibleItems,
      mysteryCount: folded.length,
      hideMysteryCount: Boolean(cfg.hideMysteryCount),
      gmHiddenItems: isGM ? folded : []
    };
  }

  // Default "mystery" mode: reveal visible physical conditions (or non-unidentified conditions in effects-only mode)
  const visibleItems = [];
  const folded = [];
  for (const it of eligible) {
    if (it.isHidden || it.isUnidentified) {
      folded.push(it);
      continue;
    }
    const revealInMystery = maskScope === "all"
      ? it.isPhysical
      : (it.sourceType === "condition" || it.isPhysical);
    if (revealInMystery) {
      visibleItems.push(it);
    } else {
      folded.push(it);
    }
  }

  return {
    mode: "mystery",
    visibleItems,
    mysteryCount: folded.length,
    hideMysteryCount: Boolean(cfg.hideMysteryCount),
    gmHiddenItems: isGM ? folded : []
  };
}

let cachedBossSettingsObj = null;
let cachedBossRawValue = undefined;
let cachedBossDefaultColor = "";
let cachedBossEpoch = -1;
let cachedBossBarsMap = null;

function invalidateBossBarsCache() {
  cachedBossSettingsObj = null;
  cachedBossRawValue = undefined;
  cachedBossDefaultColor = "";
  cachedBossEpoch = -1;
  cachedBossBarsMap = null;
}

function getCachedWorldBossBars(state = getUiState(), gameObj = globalThis.game) {
  const defaultColor = state?.bossBarDefaultColor || "purple";
  const settingsObj = gameObj?.settings || null;
  const cacheEpoch = getUiSettingsCacheEpoch();
  try {
    const fullKey = `${MODULE_ID}.${SETTINGS.BOSS_BAR_DATA}`;
    if (!settingsObj?.settings?.has?.(fullKey)) {
      return {};
    }
    const raw =
      gameObj === globalThis.game
        ? readSetting(SETTINGS.BOSS_BAR_DATA)
        : settingsObj.get(MODULE_ID, SETTINGS.BOSS_BAR_DATA);
    if (
      cachedBossBarsMap &&
      settingsObj === cachedBossSettingsObj &&
      raw === cachedBossRawValue &&
      defaultColor === cachedBossDefaultColor &&
      cacheEpoch === cachedBossEpoch
    ) {
      return cachedBossBarsMap;
    }
    const normalized = Object.freeze(normalizeBossBarsMap(raw, defaultColor));
    cachedBossSettingsObj = settingsObj;
    cachedBossRawValue = raw;
    cachedBossDefaultColor = defaultColor;
    cachedBossEpoch = cacheEpoch;
    cachedBossBarsMap = normalized;
    return normalized;
  } catch {
    /* ignore */
  }
  return {};
}

function readWorldBossBars(state = getUiState(), gameObj = globalThis.game) {
  return { ...getCachedWorldBossBars(state, gameObj) };
}

async function writeWorldBossBars(nextMap, gameObj = globalThis.game) {
  if (!gameObj?.settings?.set) return false;
  if (!gameObj.settings.settings?.has?.(`${MODULE_ID}.${SETTINGS.BOSS_BAR_DATA}`)) return false;
  try {
    await gameObj.settings.set(MODULE_ID, SETTINGS.BOSS_BAR_DATA, normalizeBossBarsMap(nextMap));
  } finally {
    invalidateBossBarsCache();
    invalidateUiSettingsCache(SETTINGS.BOSS_BAR_DATA);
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

function resolveBossActorAndToken(entry) {
  let token = null;
  let actor = null;

  if (entry.tokenId && globalThis.canvas?.tokens?.get) {
    token = globalThis.canvas.tokens.get(entry.tokenId) || null;
    if (token?.actor) actor = token.actor;
  }

  if (!actor && entry.uuid && typeof globalThis.fromUuidSync === "function") {
    try {
      const doc = globalThis.fromUuidSync(entry.uuid);
      if (doc?.documentName === "Token" || doc?.actor) {
        token = token || doc.object || null;
        actor = doc.actor || null;
      } else if (doc?.documentName === "Actor" || doc?.system?.attributes?.hp) {
        actor = doc;
      }
    } catch {
      /* ignore async/unindexed UUID */
    }
  }

  if (!token && actor && globalThis.canvas?.tokens?.placeables) {
    token = globalThis.canvas.tokens.placeables.find((t) => t.actor?.uuid === actor.uuid || t.actor?.id === actor.id) || null;
  }

  return { actor, token };
}

function ensureStageElement(doc = globalThis.document) {
  if (!doc?.body) return null;
  if (stageEl && stageEl.isConnected) return stageEl;
  const existing = doc.getElementById?.(BOSS_BAR_STAGE_ID);
  if (existing) {
    stageEl = existing;
    return stageEl;
  }
  stageEl = doc.createElement("section");
  stageEl.id = BOSS_BAR_STAGE_ID;
  stageEl.className = "nyahr-raid-stage";
  stageEl.setAttribute("aria-label", localize("NYAHR_UI.BossBar.AriaLabel", "Boss HP Bar"));
  doc.body.appendChild(stageEl);
  return stageEl;
}

function removeStageElement(doc = globalThis.document) {
  const el = stageEl || doc?.getElementById?.(BOSS_BAR_STAGE_ID);
  el?.remove?.();
  stageEl = null;
}

function triggerHitRecoil(cardEl) {
  if (!cardEl?.classList) return;
  cardEl.classList.remove("is-hit");
  void cardEl.offsetWidth;
  cardEl.classList.add("is-hit");
  globalThis.setTimeout(() => {
    cardEl.classList?.remove?.("is-hit");
  }, 380);
}

function updateGhostTrail(uuid, prevPct, nextPct, cardEl) {
  const existing = ghostTrailByUuid.get(uuid);
  if (existing?.timerId) globalThis.clearTimeout?.(existing.timerId);

  if (nextPct >= prevPct) {
    ghostTrailByUuid.set(uuid, { pct: nextPct, timerId: null });
    const ghostEl = cardEl?.querySelector?.(".nyahr-raid-hp__ghost");
    if (ghostEl) ghostEl.style.width = `${nextPct.toFixed(2)}%`;
    return;
  }

  const startPct = Math.max(prevPct, existing?.pct ?? prevPct);
  const ghostEl = cardEl?.querySelector?.(".nyahr-raid-hp__ghost");
  if (ghostEl) ghostEl.style.width = `${startPct.toFixed(2)}%`;

  const timerId = globalThis.setTimeout(() => {
    const liveCard = stageEl?.querySelector?.(`[data-boss-uuid="${CSS.escape(uuid)}"]`);
    const liveGhost = liveCard?.querySelector?.(".nyahr-raid-hp__ghost");
    if (liveGhost) liveGhost.style.width = `${nextPct.toFixed(2)}%`;
    ghostTrailByUuid.set(uuid, { pct: nextPct, timerId: null });
  }, 45);
  ghostTrailByUuid.set(uuid, { pct: startPct, timerId });
}

function renderAtgTrayHtml(entry) {
  if (entry.chargeStyle !== BOSS_CHARGE_STYLES.PIPS) return "";
  const isReady = entry.chargeValue >= entry.chargeMax;
  const pipsCount = Math.min(12, Math.max(1, entry.chargeMax));
  let pipsHtml = "";
  for (let i = 0; i < pipsCount; i += 1) {
    pipsHtml += `<span class="nyahr-raid-atg__pip ${i < entry.chargeValue ? "is-filled" : ""}"></span>`;
  }
  const readyTag = isReady
    ? `<span class="nyahr-raid-atg__alert" title="${escapeHtml(localize("NYAHR_UI.BossBar.ChargeMaxTitle", "Charge full"))}">MAX</span>`
    : "";
  return `
    <div class="nyahr-raid-atg-tray ${isReady ? "is-ready" : ""}" title="${escapeHtml(entry.chargeLabel)} ${entry.chargeValue}/${entry.chargeMax}">
      <div class="nyahr-raid-atg__pips">${pipsHtml}</div>
      ${readyTag}
    </div>
  `;
}

function renderBuffsHtml(buffResult, isGM) {
  const { visibleItems, mysteryCount, hideMysteryCount, gmHiddenItems } = buffResult;
  if (visibleItems.length === 0 && mysteryCount === 0) return '<div class="nyahr-raid-buffs"></div>';

  const maxDirect = 8;
  const shown = visibleItems.slice(0, maxDirect);
  const overflow = Math.max(0, visibleItems.length - shown.length);
  const parts = [];
  for (const it of shown) {
    const tip = it.duration ? `${it.name}（${it.duration}）` : it.name;
    const badge = it.badge ? `<span class="nyahr-raid-buff__val">×${escapeHtml(it.badge)}</span>` : "";
    parts.push(`
      <span class="nyahr-raid-buff nyahr-raid-buff--${it.sourceType}" title="${escapeHtml(tip)}">
        <span class="nyahr-raid-buff__frame">
          <img src="${escapeHtml(it.img)}" alt="" loading="lazy" />
        </span>
        ${badge}
      </span>
    `);
  }

  if (mysteryCount > 0) {
    if (isGM && gmHiddenItems.length > 0) {
      // GM sees compact mystery indicator with full X-Ray tooltip (zero leak to player clients!)
      const gmNames = gmHiddenItems.map((g) => g.name).join(", ");
      const countText = hideMysteryCount ? "?" : `?×${mysteryCount}`;
      parts.push(`
        <span class="nyahr-raid-buff nyahr-raid-buff--mystery is-gm-preview" title="${escapeHtml(localize("NYAHR_UI.BossBar.HiddenBuffsGm", "Hidden from players ({count}): {names}", { count: mysteryCount, names: gmNames }))}">
          <span class="nyahr-raid-buff__q">${countText}</span>
        </span>
      `);
    } else {
      // HARD ZERO-LEAK INVARIANT: generic label only for non-GM clients
      const countText = hideMysteryCount ? "?" : (mysteryCount > 1 ? `?×${mysteryCount}` : "?");
      parts.push(`
        <span class="nyahr-raid-buff nyahr-raid-buff--mystery" title="${escapeHtml(localize("NYAHR_UI.BossBar.UnknownBuff", "Unknown status"))}">
          <span class="nyahr-raid-buff__q">${countText}</span>
        </span>
      `);
    }
  }

  if (overflow > 0) {
    parts.push(`<span class="nyahr-raid-buff__more" title="${escapeHtml(localize("NYAHR_UI.BossBar.MoreBuffs", "{count} more visible statuses", { count: overflow }))}">…</span>`);
  }

  return `<div class="nyahr-raid-buffs">${parts.join("")}</div>`;
}

/**
 * Resolve the preferred portrait image for the Boss medallion:
 * Defaults to the Monster Sheet portrait (`actor.img`) for clean pop-out art,
 * falling back to token texture if actor.img is missing or default mystery-man.
 */
export function resolveBossPortraitSrc(entry, actor, token) {
  const actorImg = String(actor?.img || "").trim();
  const tokenImg = String(token?.document?.texture?.src || actor?.prototypeToken?.texture?.src || "").trim();
  const isDefaultActor = !actorImg || /mystery-man\.svg$/i.test(actorImg);
  if (entry?.portraitSource === "token") {
    return tokenImg || actorImg || "icons/svg/skull.svg";
  }
  return (!isDefaultActor ? actorImg : (tokenImg || actorImg)) || "icons/svg/skull.svg";
}

function buildPortraitMedallionHtml(portraitSrc, displayName, entry, { interactiveTitle = "" } = {}) {
  const popoutCls = entry.portraitPopout !== false ? "is-popout" : "";
  const titleAttr = interactiveTitle ? ` title="${escapeHtml(interactiveTitle)}"` : "";
  const styleVars = `--nyahr-px:${entry.portraitOffsetX ?? 0}px;--nyahr-py:${entry.portraitOffsetY ?? -6}px;--nyahr-ps:${entry.portraitScale ?? 1.22};`;
  return `
    <div class="nyahr-raid-portrait ${popoutCls}" style="${styleVars}"${titleAttr}>
      <div class="nyahr-raid-portrait__ring" aria-hidden="true">
        <div class="nyahr-raid-portrait__dish"></div>
      </div>
      <div class="nyahr-raid-portrait__stage ${popoutCls}">
        <img class="nyahr-raid-portrait__img" src="${escapeHtml(portraitSrc)}" alt="${escapeHtml(displayName)}" draggable="false" />
      </div>
    </div>
  `;
}

function bindPortraitDragAndZoom(portraitEl, initial, { onChange, onCommit, dragDivisor = 1 } = {}) {
  if (!portraitEl) return;
  let state = {
    x: Number(initial.portraitOffsetX) || 0,
    y: Number(initial.portraitOffsetY) || 0,
    scale: Number(initial.portraitScale) || 1.22
  };
  let dragging = false;
  let startClientX = 0;
  let startClientY = 0;
  let startX = 0;
  let startY = 0;
  let wheelTimer = null;

  const applyVars = () => {
    portraitEl.style.setProperty("--nyahr-px", `${state.x}px`);
    portraitEl.style.setProperty("--nyahr-py", `${state.y}px`);
    portraitEl.style.setProperty("--nyahr-ps", String(state.scale));
    onChange?.({ portraitOffsetX: state.x, portraitOffsetY: state.y, portraitScale: state.scale });
  };

  portraitEl.addEventListener("pointerdown", (ev) => {
    if (ev.button !== 0) return;
    ev.preventDefault();
    ev.stopPropagation();
    dragging = true;
    startClientX = ev.clientX;
    startClientY = ev.clientY;
    startX = state.x;
    startY = state.y;
    portraitEl.classList.add("is-dragging");
    portraitEl.setPointerCapture?.(ev.pointerId);
  });

  portraitEl.addEventListener("pointermove", (ev) => {
    if (!dragging) return;
    const dx = (ev.clientX - startClientX) / (dragDivisor || 1);
    const dy = (ev.clientY - startClientY) / (dragDivisor || 1);
    state.x = Math.max(-80, Math.min(80, Math.round(startX + dx)));
    state.y = Math.max(-80, Math.min(80, Math.round(startY + dy)));
    applyVars();
  });

  const endDrag = (ev) => {
    if (!dragging) return;
    dragging = false;
    portraitEl.classList.remove("is-dragging");
    portraitEl.releasePointerCapture?.(ev.pointerId);
    onCommit?.({ portraitOffsetX: state.x, portraitOffsetY: state.y, portraitScale: state.scale });
  };
  portraitEl.addEventListener("pointerup", endDrag);
  portraitEl.addEventListener("pointercancel", endDrag);

  portraitEl.addEventListener("wheel", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    const delta = ev.deltaY < 0 ? 0.08 : -0.08;
    state.scale = Math.max(0.5, Math.min(3, Math.round((state.scale + delta) * 100) / 100));
    applyVars();
    if (wheelTimer) globalThis.clearTimeout?.(wheelTimer);
    wheelTimer = globalThis.setTimeout(() => {
      wheelTimer = null;
      onCommit?.({ portraitOffsetX: state.x, portraitOffsetY: state.y, portraitScale: state.scale });
    }, 280);
  }, { passive: false });

  portraitEl.addEventListener("dblclick", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    state = { x: 0, y: -6, scale: 1.22 };
    applyVars();
    onCommit?.({ portraitOffsetX: state.x, portraitOffsetY: state.y, portraitScale: state.scale });
  });

  return {
    syncFromExternal(next) {
      state = {
        x: Math.max(-80, Math.min(80, Math.round(Number(next.portraitOffsetX) || 0))),
        y: Math.max(-80, Math.min(80, Math.round(Number(next.portraitOffsetY) || 0))),
        scale: Math.max(0.5, Math.min(3, Math.round((Number(next.portraitScale) || 1.22) * 100) / 100))
      };
      applyVars();
    }
  };
}

export async function openBossConfigDialog({ uuid = "", token = null, existing = null } = {}) {
  const DialogV2 = globalThis.foundry?.applications?.api?.DialogV2;
  if (!DialogV2?.wait) return null;

  const state = getUiState();
  const actor = token?.actor || (uuid ? globalThis.fromUuidSync?.(uuid) : null);
  const resolvedUuid = uuid || actor?.uuid || "";
  if (!resolvedUuid) return null;

  const maxHp = Number(actor?.system?.attributes?.hp?.max) || 100;
  const defaultLayer = maxHp >= 120 ? Math.max(20, Math.round(maxHp / 5 / 10) * 10) : 0;

  const init = existing
    ? normalizeBossEntry(existing, resolvedUuid, state.bossBarDefaultColor)
    : normalizeBossEntry({
        uuid: resolvedUuid,
        tokenId: token?.id || "",
        sceneId: token?.scene?.id || globalThis.canvas?.scene?.id || "",
        name: token?.name || actor?.name || "BOSS",
        color: state.bossBarDefaultColor,
        hpPerLayer: defaultLayer,
        chargeStyle: BOSS_CHARGE_STYLES.PIPS,
        chargeMax: 3,
        chargeValue: 0
      }, resolvedUuid, state.bossBarDefaultColor);

  const previewSrc = resolveBossPortraitSrc(init, actor, token);
  const actorSrc = resolveBossPortraitSrc({ ...init, portraitSource: "actor" }, actor, token);
  const tokenSrc = resolveBossPortraitSrc({ ...init, portraitSource: "token" }, actor, token);

  const colorRadios = Object.values(BOSS_BAR_COLORS).map((c) => `
    <label class="nyahr-raid-swatch">
      <input type="radio" name="color" value="${c.id}" ${c.id === init.color ? "checked" : ""} />
      <span class="nyahr-raid-swatch__chip" style="background:${c.fill}"></span>
      <span>${escapeHtml(localize(c.labelKey, c.label))}</span>
    </label>
  `).join("");

  const content = `
    <div class="nyahr-raid-dialog">
      <div class="nyahr-raid-portrait-editor">
        <div class="nyahr-raid-portrait-editor__stage" title="${escapeHtml(localize("NYAHR_UI.BossBar.PortraitDragTitle", "Drag to align X/Y · Scroll to zoom · Double-click to reset"))}">
          <div class="nyahr-raid-portrait-editor__zoomwrap">
            ${buildPortraitMedallionHtml(previewSrc, init.name || actor?.name || "BOSS", init)}
            <div class="nyahr-raid-badge nyahr-raid-editor-badge">${escapeHtml(init.badgeText)}</div>
          </div>
        </div>
        <div class="nyahr-raid-portrait-editor__controls">
          <div class="nyahr-raid-portrait-editor__hint">${escapeHtml(localize("NYAHR_UI.BossBar.PortraitHint", "Drag portrait to align X/Y, scroll or use slider to zoom."))}</div>
          <div class="nyahr-raid-inline">
            <select name="portraitSource">
              <option value="actor" ${init.portraitSource === "actor" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.PortraitActor", "Actor Portrait"))}</option>
              <option value="token" ${init.portraitSource === "token" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.PortraitToken", "Token Image"))}</option>
            </select>
            <label class="nyahr-raid-check-inline">
              <input type="checkbox" name="portraitPopout" ${init.portraitPopout ? "checked" : ""} />
              <span>${escapeHtml(localize("NYAHR_UI.BossBar.PortraitPopout", "Top Pop-out"))}</span>
            </label>
            <button type="button" class="nyahr-raid-reset-portrait" data-action="reset-portrait">${escapeHtml(localize("NYAHR_UI.BossBar.ResetPortrait", "Reset"))}</button>
          </div>
          <div class="nyahr-raid-inline">
            <label>${escapeHtml(localize("NYAHR_UI.BossBar.Scale", "Scale"))}</label>
            <input type="range" name="portraitScale" min="0.5" max="3" step="0.02" value="${init.portraitScale}" />
            <output class="nyahr-raid-scale-out">${Math.round(init.portraitScale * 100)}%</output>
            <label>X</label>
            <input type="number" name="portraitOffsetX" min="-80" max="80" step="1" value="${init.portraitOffsetX}" />
            <label>Y</label>
            <input type="number" name="portraitOffsetY" min="-80" max="80" step="1" value="${init.portraitOffsetY}" />
          </div>
        </div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldName", "Boss Name"))}</label>
        <input type="text" name="name" value="${escapeHtml(init.name || actor?.name || "")}" maxlength="64" />
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldBadge", "Badge Text"))}</label>
        <input type="text" name="badgeText" value="${escapeHtml(init.badgeText)}" maxlength="24" />
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldColor", "Bar Color"))}</label>
        <div class="nyahr-raid-swatches">${colorRadios}</div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldHpPerLayer", "HP per Layer (0 = single bar)"))}</label>
        <input type="number" name="hpPerLayer" value="${init.hpPerLayer}" min="0" step="10" />
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldHpMode", "Player HP Display"))}</label>
        <select name="hpMode">
          <option value="inherit" ${init.hpMode === "inherit" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.HpModeInherit", "Use World Default"))}</option>
          <option value="exact" ${init.hpMode === "exact" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.HpModeExact", "Exact HP"))}</option>
          <option value="percent" ${init.hpMode === "percent" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.HpModePercent", "Percent Only"))}</option>
          <option value="hidden" ${init.hpMode === "hidden" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.HpModeHidden", "Hide Numbers"))}</option>
        </select>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldCharge", "Charge Style & Value"))}</label>
        <div class="nyahr-raid-inline">
          <select name="chargeStyle">
            <option value="pips" ${init.chargeStyle === "pips" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.ChargePips", "Segments (Pips)"))}</option>
            <option value="bar" ${init.chargeStyle === "bar" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.ChargeBar", "Bar"))}</option>
            <option value="off" ${init.chargeStyle === "off" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.ChargeOff", "Off"))}</option>
          </select>
          <input type="number" name="chargeValue" value="${init.chargeValue}" min="0" max="100" title="${escapeHtml(localize("NYAHR_UI.BossBar.ChargeValueTitle", "Current Charge"))}" />
          <span>/</span>
          <input type="number" name="chargeMax" value="${init.chargeMax}" min="1" max="100" title="${escapeHtml(localize("NYAHR_UI.BossBar.ChargeMaxFieldTitle", "Max Charge"))}" />
        </div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldAutoCharge", "Auto-Charge Rule & Step"))}</label>
        <div class="nyahr-raid-inline">
          <select name="autoChargeMode">
            <option value="manual" ${init.autoChargeMode === "manual" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.AutoChargeManual", "Manual Only (GM)"))}</option>
            <option value="combatRound" ${init.autoChargeMode === "combatRound" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.AutoChargeRound", "Each Combat Round"))}</option>
            <option value="bossTurn" ${init.autoChargeMode === "bossTurn" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.AutoChargeTurn", "Start of Boss Turn"))}</option>
            <option value="onDamage" ${init.autoChargeMode === "onDamage" ? "selected" : ""}>${escapeHtml(localize("NYAHR_UI.BossBar.AutoChargeDamage", "When Damaged"))}</option>
          </select>
          <input type="number" name="autoChargeStep" value="${init.autoChargeStep}" min="1" max="25" title="${escapeHtml(localize("NYAHR_UI.BossBar.AutoChargeStepTitle", "Charge step"))}" />
        </div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldGroggy", "Show Stagger Bar"))}</label>
        <div class="nyahr-raid-inline">
          <input type="checkbox" name="groggyEnabled" ${init.groggyEnabled ? "checked" : ""} />
          <input type="number" name="groggyValue" value="${init.groggyValue}" min="0" max="1000" title="${escapeHtml(localize("NYAHR_UI.BossBar.GroggyValueTitle", "Current stagger"))}" />
          <span>/</span>
          <input type="number" name="groggyMax" value="${init.groggyMax}" min="1" max="1000" title="${escapeHtml(localize("NYAHR_UI.BossBar.GroggyMaxTitle", "Max stagger"))}" />
        </div>
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldShowBuffs", "Show Visible Status Strip"))}</label>
        <input type="checkbox" name="showBuffs" ${init.showBuffs ? "checked" : ""} />
      </div>
      <div class="form-group">
        <label>${escapeHtml(localize("NYAHR_UI.BossBar.FieldSceneScoped", "Limit to Current Scene"))}</label>
        <input type="checkbox" name="sceneScoped" ${init.sceneId ? "checked" : ""} />
      </div>
    </div>
  `;

  const buttons = [
    {
      action: "save",
      label: existing
        ? localize("NYAHR_UI.BossBar.SaveBtn", "Save Boss Bar")
        : localize("NYAHR_UI.BossBar.CreateBtn", "Enable Boss Bar"),
      icon: "fa-solid fa-crown",
      default: true,
      callback: async (_ev, btn) => {
        const form = btn?.form;
        if (!form) return false;
        const fd = new globalThis.FormData(form);
        const bosses = readWorldBossBars();
        const nextEntry = normalizeBossEntry({
          ...init,
          name: fd.get("name"),
          badgeText: fd.get("badgeText"),
          color: fd.get("color"),
          hpPerLayer: Number(fd.get("hpPerLayer")),
          hpMode: fd.get("hpMode"),
          chargeStyle: fd.get("chargeStyle"),
          chargeValue: Number(fd.get("chargeValue")),
          chargeMax: Number(fd.get("chargeMax")),
          autoChargeMode: fd.get("autoChargeMode"),
          autoChargeStep: Number(fd.get("autoChargeStep")),
          groggyEnabled: fd.get("groggyEnabled") === "on",
          groggyValue: Number(fd.get("groggyValue")),
          groggyMax: Number(fd.get("groggyMax")),
          portraitSource: fd.get("portraitSource") || "actor",
          portraitPopout: fd.get("portraitPopout") === "on",
          portraitScale: Number(fd.get("portraitScale")),
          portraitOffsetX: Number(fd.get("portraitOffsetX")),
          portraitOffsetY: Number(fd.get("portraitOffsetY")),
          showBuffs: fd.get("showBuffs") === "on",
          sceneId: fd.get("sceneScoped") === "on"
            ? (init.sceneId || token?.scene?.id || globalThis.canvas?.scene?.id || "")
            : ""
        }, resolvedUuid, state.bossBarDefaultColor);
        bosses[nextEntry.uuid] = nextEntry;
        await writeWorldBossBars(bosses);
        return true;
      }
    }
  ];

  if (existing) {
    buttons.push({
      action: "remove",
      label: localize("NYAHR_UI.BossBar.RemoveBtn", "Remove Bar"),
      icon: "fa-solid fa-trash",
      callback: async () => {
        const bosses = readWorldBossBars();
        delete bosses[resolvedUuid];
        await writeWorldBossBars(bosses);
        return true;
      }
    });
  }

  buttons.push({
    action: "cancel",
    label: localize("NYAHR_UI.BossBar.CancelBtn", "Cancel"),
    icon: "fa-solid fa-xmark"
  });

  return DialogV2.wait({
    window: { title: localize("NYAHR_UI.BossBar.DialogTitle", "Boss Bar Settings · {name}", { name: init.name || actor?.name || "BOSS" }) },
    content,
    buttons,
    rejectClose: false,
    render: (_ev, dialog) => {
      const dlgEl = dialog?.element || _ev?.target?.element;
      if (!dlgEl) return;
      const previewPortrait = dlgEl.querySelector(".nyahr-raid-portrait-editor .nyahr-raid-portrait");
      const previewStage = dlgEl.querySelector(".nyahr-raid-portrait-editor .nyahr-raid-portrait__stage");
      const previewImg = dlgEl.querySelector(".nyahr-raid-portrait-editor .nyahr-raid-portrait__img");
      const scaleInput = dlgEl.querySelector('input[name="portraitScale"]');
      const scaleOut = dlgEl.querySelector(".nyahr-raid-scale-out");
      const xInput = dlgEl.querySelector('input[name="portraitOffsetX"]');
      const yInput = dlgEl.querySelector('input[name="portraitOffsetY"]');
      const srcSelect = dlgEl.querySelector('select[name="portraitSource"]');
      const popoutChk = dlgEl.querySelector('input[name="portraitPopout"]');
      const resetBtn = dlgEl.querySelector(".nyahr-raid-reset-portrait");
      const badgeInput = dlgEl.querySelector('input[name="badgeText"]');
      const previewBadge = dlgEl.querySelector(".nyahr-raid-editor-badge");

      const controller = bindPortraitDragAndZoom(previewPortrait, init, {
        dragDivisor: 1.45,
        onChange: (vals) => {
          if (xInput) xInput.value = String(vals.portraitOffsetX);
          if (yInput) yInput.value = String(vals.portraitOffsetY);
          if (scaleInput) scaleInput.value = String(vals.portraitScale);
          if (scaleOut) scaleOut.textContent = `${Math.round(vals.portraitScale * 100)}%`;
        }
      });

      const syncFromInputs = () => {
        const next = {
          portraitOffsetX: Number(xInput?.value || 0),
          portraitOffsetY: Number(yInput?.value || 0),
          portraitScale: Number(scaleInput?.value || 1.22)
        };
        if (scaleOut) scaleOut.textContent = `${Math.round(next.portraitScale * 100)}%`;
        controller?.syncFromExternal(next);
      };

      scaleInput?.addEventListener("input", syncFromInputs);
      xInput?.addEventListener("input", syncFromInputs);
      yInput?.addEventListener("input", syncFromInputs);
      srcSelect?.addEventListener("change", () => {
        if (previewImg) previewImg.src = srcSelect.value === "token" ? tokenSrc : actorSrc;
      });
      popoutChk?.addEventListener("change", () => {
        const on = Boolean(popoutChk.checked);
        previewPortrait?.classList?.toggle("is-popout", on);
        previewStage?.classList?.toggle("is-popout", on);
      });
      badgeInput?.addEventListener("input", () => {
        if (previewBadge) previewBadge.textContent = badgeInput.value.trim() || "BATTLE BOSS";
      });
      resetBtn?.addEventListener("click", (ev) => {
        ev.preventDefault();
        if (xInput) xInput.value = "0";
        if (yInput) yInput.value = "-6";
        if (scaleInput) scaleInput.value = "1.22";
        syncFromInputs();
      });
    }
  });
}

export async function addControlledTokenAsBoss() {
  if (!isUserGM()) return false;
  const tok = globalThis.canvas?.tokens?.controlled?.[0];
  if (!tok?.actor) {
    globalThis.ui?.notifications?.warn?.(localize("NYAHR_UI.BossBar.SelectTokenFirst", "Select a token on the canvas first."));
    return false;
  }
  const bosses = readWorldBossBars();
  const existing = bosses[tok.actor.uuid] || null;
  await openBossConfigDialog({ uuid: tok.actor.uuid, token: tok, existing });
  return true;
}

export async function mutateBossBarEntry(uuid, mutator) {
  if (!isUserGM() || !uuid || typeof mutator !== "function") return false;
  const bosses = readWorldBossBars();
  const cur = bosses[uuid];
  if (!cur) return false;
  const next = mutator(cur);
  if (next === null) {
    delete bosses[uuid];
  } else {
    bosses[uuid] = normalizeBossEntry(next, uuid);
  }
  return writeWorldBossBars(bosses);
}

export async function clearAllBossBars() {
  if (!isUserGM()) return false;
  return writeWorldBossBars({});
}

export function syncBossBars(state = getUiState(), doc = globalThis.document) {
  if (!doc) return false;
  const overrideLegacy = Boolean(state?.enabled && state.bossBarOverrideLegacy === true);
  doc.body?.classList?.toggle?.("nyahr-bossbar-override-legacy", overrideLegacy);

  const enabled = Boolean(state?.enabled && state.bossBarEnabled !== false);
  const yielding = isBossBarYieldingToLegacy(state);
  if (!enabled || yielding || isCinemaModeActive(doc)) {
    removeStageElement(doc);
    return false;
  }

  const gm = isUserGM();
  const currentSceneId = globalThis.canvas?.scene?.id || "";
  const allEntries = Object.values(getCachedWorldBossBars(state))
    .sort((a, b) => a.order - b.order);

  const visibleEntries = allEntries.filter((entry) => {
    if (entry.sceneId && currentSceneId && entry.sceneId !== currentSceneId) return false;
    if (entry.hidden && !gm) return false;
    return true;
  });

  if (visibleEntries.length === 0) {
    removeStageElement(doc);
    lastHpByUuid.clear();
    return false;
  }

  const stage = ensureStageElement(doc);
  if (!stage) return false;
  stage.classList.toggle("is-multi", visibleEntries.length > 1);

  const activeUuids = new Set();
  const frag = doc.createDocumentFragment();

  for (const entry of visibleEntries) {
    const { actor, token } = resolveBossActorAndToken(entry);
    if (!actor) continue;
    activeUuids.add(entry.uuid);

    const hpObj = actor.system?.attributes?.hp || { value: 0, max: 1, temp: 0 };
    const effectiveHpMode = entry.hpMode === BOSS_HP_MODES.INHERIT
      ? (state.bossBarPlayerHpMode || BOSS_HP_MODES.PERCENT)
      : entry.hpMode;
    const metrics = computeBossLayerMetrics({
      hp: hpObj.value,
      maxHp: hpObj.max,
      tempHp: hpObj.temp || 0,
      hpPerLayer: entry.hpPerLayer,
      hpMode: effectiveHpMode,
      isGM: gm
    });

    const palette = BOSS_BAR_COLORS[entry.color] || BOSS_BAR_COLORS.purple;
    const displayName = entry.name || token?.name || actor.name || "BOSS";
    const portraitSrc = resolveBossPortraitSrc(entry, actor, token);

    const buffHtml = (state.bossBarShowBuffs !== false && entry.showBuffs !== false)
      ? renderBuffsHtml(collectVisibleBossBuffs(actor, token, { isGM: gm }), gm)
      : '<div class="nyahr-raid-buffs"></div>';

    // Integrated lower 6px orange-gold bar inside the metallic chassis:
    // Drives continuous ATG Bar when chargeStyle === "bar", otherwise Groggy/Stagger bar.
    const isSubChargeBar = entry.chargeStyle === BOSS_CHARGE_STYLES.BAR;
    const subTrackPct = isSubChargeBar
      ? Math.max(0, Math.min(100, (entry.chargeValue / entry.chargeMax) * 100))
      : (entry.groggyEnabled
        ? Math.max(0, Math.min(100, (entry.groggyValue / entry.groggyMax) * 100))
        : 0);
    const subTrackReady = isSubChargeBar && entry.chargeValue >= entry.chargeMax;
    const subTrackTitle = isSubChargeBar
      ? `${entry.chargeLabel} ${entry.chargeValue}/${entry.chargeMax}`
      : (entry.groggyEnabled ? `${entry.groggyLabel} ${entry.groggyValue}/${entry.groggyMax}` : "");

    const gmControlsHtml = gm
      ? `
        <div class="nyahr-raid-gm-bar">
          ${entry.chargeStyle !== BOSS_CHARGE_STYLES.OFF ? `
            <button type="button" class="nyahr-raid-gm-btn" data-raid-action="charge-dec" title="${escapeHtml(localize("NYAHR_UI.BossBar.ChargeDecTitle", "Charge -1"))}">-1</button>
            <button type="button" class="nyahr-raid-gm-btn is-accent" data-raid-action="charge-inc" title="${escapeHtml(localize("NYAHR_UI.BossBar.ChargeIncTitle", "Charge +1"))}">+1</button>
            <button type="button" class="nyahr-raid-gm-btn is-warn" data-raid-action="charge-release" title="${escapeHtml(localize("NYAHR_UI.BossBar.ChargeReleaseTitle", "Clear charge"))}"><i class="fa-solid fa-bolt" aria-hidden="true"></i></button>
          ` : ""}
          ${entry.groggyEnabled ? `
            <button type="button" class="nyahr-raid-gm-btn" data-raid-action="groggy-inc" title="${escapeHtml(localize("NYAHR_UI.BossBar.GroggyIncTitle", "Stagger +10"))}">${escapeHtml(localize("NYAHR_UI.BossBar.GroggyIncLabel", "+Stagger"))}</button>
          ` : ""}
          <button type="button" class="nyahr-raid-gm-btn" data-raid-action="config" title="${escapeHtml(localize("NYAHR_UI.BossBar.ConfigTitle", "Configure boss bar"))}"><i class="fa-solid fa-sliders" aria-hidden="true"></i></button>
          <button type="button" class="nyahr-raid-gm-btn" data-raid-action="toggle-hide" title="${escapeHtml(entry.hidden ? localize("NYAHR_UI.BossBar.ShowToPlayers", "Show to players") : localize("NYAHR_UI.BossBar.HideFromPlayers", "Hide from players"))}"><i class="fa-solid ${entry.hidden ? "fa-eye-slash" : "fa-eye"}" aria-hidden="true"></i></button>
          <button type="button" class="nyahr-raid-gm-btn is-danger" data-raid-action="remove" title="${escapeHtml(localize("NYAHR_UI.BossBar.RemoveBtn", "Remove Bar"))}"><i class="fa-solid fa-xmark" aria-hidden="true"></i></button>
        </div>
      `
      : "";

    const card = doc.createElement("article");
    card.className = `nyahr-raid-card nyahr-raid-card--${palette.id}${entry.hidden ? " is-gm-hidden" : ""}${metrics.hp <= 0 ? " is-defeated" : ""}`;
    card.dataset.bossUuid = entry.uuid;
    card.style.setProperty("--nyahr-raid-fill", palette.fill);
    card.style.setProperty("--nyahr-raid-under", palette.under);
    card.style.setProperty("--nyahr-raid-border", palette.border);
    card.style.setProperty("--nyahr-raid-accent", palette.accent);

    const prevState = lastHpByUuid.get(entry.uuid);
    const prevPct = prevState ? prevState.layerPercent : metrics.layerPercent;

    card.innerHTML = `
      <div class="nyahr-raid-emblem">
        ${buildPortraitMedallionHtml(portraitSrc, displayName, entry, {
          interactiveTitle: gm ? localize("NYAHR_UI.BossBar.PortraitDragTitle", "Drag to align X/Y · Scroll to zoom · Double-click to reset") : displayName
        })}
        <div class="nyahr-raid-badge">${escapeHtml(entry.badgeText)}</div>
      </div>
      <div class="nyahr-raid-main">
        <div class="nyahr-raid-top">
          ${buffHtml}
          <span class="nyahr-raid-name" title="${escapeHtml(displayName)}">${escapeHtml(displayName)}</span>
        </div>
        <div class="nyahr-raid-chassis">
          <div class="nyahr-raid-hp">
            <div class="nyahr-raid-hp__under" style="width:${metrics.hasUnderLayer ? "100%" : "0%"}"></div>
            <div class="nyahr-raid-hp__ghost" style="width:${prevPct.toFixed(2)}%"></div>
            <div class="nyahr-raid-hp__fill" style="width:${metrics.layerPercent.toFixed(2)}%"></div>
            ${metrics.tempPercent > 0 ? `<div class="nyahr-raid-hp__temp" style="width:${metrics.tempPercent.toFixed(2)}%"></div>` : ""}
            <div class="nyahr-raid-hp__ticks"></div>
            ${metrics.hpText ? `<div class="nyahr-raid-hp__text">${escapeHtml(metrics.hpText)}</div>` : ""}
            ${metrics.isMultiLayer ? `<span class="nyahr-raid-layers"><span class="nyahr-raid-layers__x">×</span>${metrics.layers}</span>` : ""}
          </div>
          <div class="nyahr-raid-subtrack ${subTrackReady ? "is-ready" : ""}"${subTrackTitle ? ` title="${escapeHtml(subTrackTitle)}"` : ""}>
            <div class="nyahr-raid-subtrack__fill" style="width:${subTrackPct.toFixed(1)}%"></div>
          </div>
        </div>
        <div class="nyahr-raid-bottom">
          ${gmControlsHtml}
          ${renderAtgTrayHtml(entry)}
        </div>
      </div>
    `;

    if (gm) {
      const livePortrait = card.querySelector(".nyahr-raid-portrait");
      if (livePortrait) {
        livePortrait.classList.add("is-gm-draggable");
        bindPortraitDragAndZoom(livePortrait, entry, {
          onCommit: (vals) => {
            mutateBossBarEntry(entry.uuid, (cur) => ({ ...cur, ...vals }));
          }
        });
      }

      card.addEventListener("click", async (ev) => {
        const btn = ev.target?.closest?.("[data-raid-action]");
        if (!btn) return;
        ev.preventDefault();
        ev.stopPropagation();
        const act = btn.dataset.raidAction;
        playUiSound(act === "charge-release" ? SOUND_KINDS.CRIT_LOCK : SOUND_KINDS.CLICK);
        if (act === "charge-inc") {
          await mutateBossBarEntry(entry.uuid, (cur) => stepBossCharge(cur, 1));
        } else if (act === "charge-dec") {
          await mutateBossBarEntry(entry.uuid, (cur) => stepBossCharge(cur, -1));
        } else if (act === "charge-release") {
          await mutateBossBarEntry(entry.uuid, (cur) => stepBossCharge(cur, "release"));
        } else if (act === "groggy-inc") {
          await mutateBossBarEntry(entry.uuid, (cur) => ({
            ...cur,
            groggyValue: cur.groggyValue >= cur.groggyMax ? 0 : Math.min(cur.groggyMax, cur.groggyValue + 10)
          }));
        } else if (act === "toggle-hide") {
          await mutateBossBarEntry(entry.uuid, (cur) => ({ ...cur, hidden: !cur.hidden }));
        } else if (act === "remove") {
          await mutateBossBarEntry(entry.uuid, () => null);
        } else if (act === "config") {
          await openBossConfigDialog({ uuid: entry.uuid, token, existing: entry });
        }
      });
    }

    frag.appendChild(card);

    if (prevState && metrics.hp < prevState.hp) {
      globalThis.requestAnimationFrame?.(() => {
        triggerHitRecoil(card);
        updateGhostTrail(entry.uuid, prevState.layerPercent, metrics.layerPercent, card);
      });
    } else {
      ghostTrailByUuid.set(entry.uuid, { pct: metrics.layerPercent, timerId: null });
    }
    lastHpByUuid.set(entry.uuid, { hp: metrics.hp, layerPercent: metrics.layerPercent });
  }

  stage.innerHTML = "";
  stage.appendChild(frag);

  for (const k of [...lastHpByUuid.keys()]) {
    if (!activeUuids.has(k)) {
      lastHpByUuid.delete(k);
      const tr = ghostTrailByUuid.get(k);
      if (tr?.timerId) globalThis.clearTimeout?.(tr.timerId);
      ghostTrailByUuid.delete(k);
    }
  }

  if (activeUuids.size === 0) {
    removeStageElement(doc);
    return false;
  }
  return true;
}

async function handleAutoChargeTrigger(triggerType, targetUuid = null) {
  if (!isUserGM()) return false;
  const state = getUiState();
  if (!state?.enabled || state.bossBarEnabled === false) return false;
  const bosses = readWorldBossBars(state);
  let mutated = false;
  for (const [uuid, entry] of Object.entries(bosses)) {
    if (targetUuid && uuid !== targetUuid) continue;
    const next = evaluateAutoCharge(entry, triggerType);
    if (next) {
      bosses[uuid] = next;
      mutated = true;
    }
  }
  if (mutated) {
    await writeWorldBossBars(bosses);
  }
  return mutated;
}

function injectBossBarTokenHudButton(hud, html) {
  if (!isUserGM()) return;
  const state = getUiState();
  if (!state?.enabled || state.bossBarEnabled === false || isBossBarYieldingToLegacy(state)) return;

  const actor = hud?.object?.actor || hud?.actor;
  const token = hud?.object || null;
  if (!actor || actor.type === "loot" || actor.type === "party") return;

  const root = html instanceof globalThis.HTMLElement ? html : (html?.[0] ?? html);
  const colLeft = root?.querySelector?.(".col.left");
  if (!colLeft || colLeft.querySelector('[data-action="nyahr-raid-boss"]')) return;

  const bosses = getCachedWorldBossBars(state);
  const existing = bosses[actor.uuid] || null;

  const btn = globalThis.document.createElement("button");
  btn.type = "button";
  btn.className = `control-icon nyahr-raid-hud-btn${existing ? " active" : ""}`;
  btn.dataset.action = "nyahr-raid-boss";
  btn.title = existing
    ? localize("NYAHR_UI.BossBar.HudBtnEdit", "Boss Bar (Left-click: edit · Right-click: toggle visibility)")
    : localize("NYAHR_UI.BossBar.HudBtnAdd", "Add to Boss Bar");
  btn.innerHTML = '<i class="fa-solid fa-crown" aria-hidden="true"></i>';

  btn.addEventListener("click", (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    playUiSound(SOUND_KINDS.CLICK);
    openBossConfigDialog({ uuid: actor.uuid, token, existing: readWorldBossBars()[actor.uuid] || null });
  });

  btn.addEventListener("contextmenu", async (ev) => {
    const cur = readWorldBossBars()[actor.uuid];
    if (!cur) return;
    ev.preventDefault();
    ev.stopPropagation();
    playUiSound(SOUND_KINDS.TAB);
    await mutateBossBarEntry(actor.uuid, (c) => ({ ...c, hidden: !c.hidden }));
  });

  colLeft.appendChild(btn);
}

export function installBossBar(doc = globalThis.document) {
  if (installed) {
    syncBossBars(getUiState(), doc);
    return false;
  }
  installed = true;

  const H = globalThis.Hooks;
  if (H?.on) {
    H.on("updateActor", (actor, changes) => {
      const bosses = getCachedWorldBossBars();
      const entry = bosses[actor?.uuid];
      if (!entry) return;
      const hpChanged = globalThis.foundry?.utils?.hasProperty?.(changes, "system.attributes.hp")
        || changes?.system?.attributes?.hp !== undefined;
      if (hpChanged) {
        const prev = lastHpByUuid.get(actor.uuid);
        const nextHp = Number(actor?.system?.attributes?.hp?.value ?? 0);
        syncBossBars(getUiState(), doc);
        if (prev && nextHp < prev.hp && entry.autoChargeMode === BOSS_AUTO_CHARGE_MODES.ON_DAMAGE) {
          handleAutoChargeTrigger(BOSS_AUTO_CHARGE_MODES.ON_DAMAGE, actor.uuid);
        }
      } else if (changes?.flags?.[HALO_FLAG_SCOPE] !== undefined || changes?.name !== undefined || changes?.img !== undefined) {
        syncBossBars(getUiState(), doc);
      }
    });

    const onItemDelta = (item) => {
      const actorUuid = item?.parent?.uuid;
      if (!actorUuid) return;
      if (getCachedWorldBossBars()[actorUuid]) {
        syncBossBars(getUiState(), doc);
      }
    };
    H.on("createItem", onItemDelta);
    H.on("updateItem", onItemDelta);
    H.on("deleteItem", onItemDelta);

    H.on("updateToken", (tokenDoc, changes) => {
      const actorUuid = tokenDoc?.actor?.uuid;
      if (!actorUuid || !getCachedWorldBossBars()[actorUuid]) return;
      if (changes?.flags?.[HALO_FLAG_SCOPE] !== undefined || changes?.name !== undefined || changes?.texture !== undefined) {
        syncBossBars(getUiState(), doc);
      }
    });

    H.on("updateCombat", (combat, changes) => {
      if (!combat?.started) return;
      const roundNum = Number(combat.round) || 0;
      if (changes?.round !== undefined && roundNum > (lastCombatRound ?? 0)) {
        lastCombatRound = roundNum;
        handleAutoChargeTrigger(BOSS_AUTO_CHARGE_MODES.COMBAT_ROUND);
      }
      const turnKey = `${roundNum}:${combat.turn}`;
      if ((changes?.turn !== undefined || changes?.round !== undefined) && turnKey !== lastCombatTurnKey) {
        lastCombatTurnKey = turnKey;
        const activeUuid = combat.combatant?.actor?.uuid;
        if (activeUuid) {
          handleAutoChargeTrigger(BOSS_AUTO_CHARGE_MODES.BOSS_TURN, activeUuid);
        }
      }
    });

    H.on("canvasReady", () => syncBossBars(getUiState(), doc));
    H.on("renderTokenHUD", (hud, html) => injectBossBarTokenHudButton(hud, html));
    H.on("updateSetting", (settingDoc) => {
      const k = settingDoc?.key || "";
      if (k === `${MODULE_ID}.${SETTINGS.BOSS_BAR_DATA}` || k.startsWith(`${HALO_FLAG_SCOPE}.`)) {
        if (k === `${MODULE_ID}.${SETTINGS.BOSS_BAR_DATA}`) {
          invalidateBossBarsCache();
          invalidateUiSettingsCache(SETTINGS.BOSS_BAR_DATA);
        }
        syncBossBars(getUiState(), doc);
      }
    });
  }

  if (typeof globalThis.MutationObserver === "function" && doc?.body) {
    bodyObserver = new globalThis.MutationObserver(() => {
      if (isCinemaModeActive(doc)) {
        removeStageElement(doc);
      } else if (!stageEl && Object.keys(getCachedWorldBossBars()).length > 0) {
        syncBossBars(getUiState(), doc);
      }
    });
    bodyObserver.observe(doc.body, { attributes: true, attributeFilter: ["class"] });
  }

  syncBossBars(getUiState(), doc);
  return true;
}

export function getBossBarStats(state = getUiState(), doc = globalThis.document) {
  const bosses = getCachedWorldBossBars(state);
  const legacyMods = detectLegacyBossBarMods();
  const stage = stageEl || doc?.getElementById?.(BOSS_BAR_STAGE_ID);
  return {
    installed,
    enabled: Boolean(state?.enabled && state.bossBarEnabled !== false),
    mounted: Boolean(stage && stage.isConnected),
    bossCount: Object.keys(bosses).length,
    legacyMods,
    yieldingToLegacy: isBossBarYieldingToLegacy(state)
  };
}

export function resetBossBarForTests(doc = globalThis.document) {
  removeStageElement(doc);
  bodyObserver?.disconnect?.();
  bodyObserver = null;
  invalidateBossBarsCache();
  lastHpByUuid.clear();
  for (const tr of ghostTrailByUuid.values()) {
    if (tr?.timerId) globalThis.clearTimeout?.(tr.timerId);
  }
  ghostTrailByUuid.clear();
  lastCombatRound = null;
  lastCombatTurnKey = "";
  installed = false;
}
