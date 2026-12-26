/**
 * NYAHR Tactical UI — Tactical Target Lock & Hit-Odds Callout Panel
 *
 * When the local user targets a token (pressing `T` or clicking Target), renders a
 * persistent, reusable SVG corner-bracket reticle + 45-degree elbow laser
 * leader line anchored beside the target token, listing executable vs-AC Strikes
 * and Attack Spells with live PF2e hit probabilities, MAP selector, range and
 * concealment awareness, click-to-roll execution, and GM-configurable fuzzy privacy
 * intervals (default 40% band width with deterministic anti-reverse-engineering
 * jitter).
 *
 * Strictly zero idle rAF / setInterval, zero SVG innerHTML rebuilds on pan or
 * refreshToken, and zero extra WebGL contexts.
 */

import { SOUND_KINDS } from "./constants.js";
import { getUiState } from "./settings.js";
import { playUiSound } from "./audio-engine.js";
import { localize, localizeHealthTier } from "./i18n.js";
import {
  classifyTokenHealth,
  computeFuzzyOddsBand,
  computePf2eAttackOdds,
  evaluateActionRange,
  isHelperSubTokenDoc,
  parseSpellRangeFt
} from "./tactical-hud-math.js";
import { renderTokenIntel, setXcomActiveTargetProvider } from "./hud-token-intel.js";

const OVERLAY_ID = "nyahr-xcom-overlay";
const SVG_NS = "http://www.w3.org/2000/svg";
const MAX_VISIBLE_ACTIONS = 10;
const LOCK_ANIM_SETTLE_MS = 420;

let installed = false;
let overlayEl = null;
let svgEl = null;
let svgNodes = null;
let cardEl = null;
let activeTargetToken = null;
let activeAttackerToken = null;
let selectedMapIndex = 0; // 0 = MAP 0, 1 = 2nd attack, 2 = 3rd attack
let lastActions = [];
let lastGeometrySig = "";
let lastCardSig = "";
let lockAnimTimer = null;

// Runtime observability counters for tests and health checks
let svgRebuildCount = 0;
let geometryUpdateCount = 0;
let cardRenderCount = 0;

// Registered listeners tracked for clean teardown in tests
let registeredHooks = [];
let resizeHandler = null;
let keydownHandler = null;

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function normalizeFuzzyBandWidth(value) {
  const n = Number(value);
  return Number.isFinite(n) ? Math.max(10, Math.min(80, Math.round(n / 5) * 5)) : 40;
}

function clearLockAnimTimer() {
  if (lockAnimTimer !== null) {
    globalThis.clearTimeout?.(lockAnimTimer);
    lockAnimTimer = null;
  }
}

function triggerOneShotLockAnimation(wrap, state) {
  clearLockAnimTimer();
  if (!wrap) return;

  const motionOff =
    state?.motion === "off" ||
    Boolean(globalThis.document?.body?.classList?.contains?.("nyahr-ui-motion-off"));

  if (motionOff) {
    wrap.classList.remove("is-locked");
    return;
  }

  wrap.classList.remove("is-locked");
  // Trigger reflow once so a genuine switch to a new target restarts the one-shot lock cue
  void wrap.offsetWidth;
  wrap.classList.add("is-locked");

  lockAnimTimer = globalThis.setTimeout(() => {
    lockAnimTimer = null;
    if (overlayEl) {
      overlayEl.classList.remove("is-locked");
    }
  }, LOCK_ANIM_SETTLE_MS);
}

function getActiveTargetId() {
  if (!activeTargetToken || activeTargetToken.destroyed || !overlayEl || overlayEl.hidden) {
    return null;
  }
  return activeTargetToken.id;
}

function isTokenEligibleTarget(token) {
  if (!token || token.destroyed || !token.visible) return false;
  if (isHelperSubTokenDoc(token)) return false;
  if (token.document?.hidden && !globalThis.game?.user?.isGM) return false;
  if (!token.actor) return false;
  const ac = token.actor.armorClass?.value ?? token.actor.system?.attributes?.ac?.value;
  return Number.isFinite(Number(ac));
}

function resolveAttackerToken(targetToken) {
  const isCandidate = (t) =>
    Boolean(t && !t.destroyed && t.id !== targetToken?.id && !isHelperSubTokenDoc(t) && t.actor);

  const tokens = globalThis.canvas?.tokens;
  if (tokens?.controlled?.length) {
    const controlled = tokens.controlled.find(isCandidate);
    if (controlled) return controlled;
  }

  const userChar = globalThis.game?.user?.character;
  if (userChar?.getActiveTokens) {
    const owned = userChar.getActiveTokens(true).find(isCandidate);
    if (owned) return owned;
  }

  const combatantToken = globalThis.game?.combat?.combatant?.token?.object;
  if (isCandidate(combatantToken) && combatantToken.actor?.isOwner) {
    return combatantToken;
  }

  return null;
}

function measureDistanceFt(attackerToken, targetToken) {
  if (!attackerToken || !targetToken || attackerToken.destroyed || targetToken.destroyed) return null;
  if (attackerToken.id === targetToken.id) return null;
  try {
    if (typeof attackerToken.distanceTo === "function") {
      const dist = Number(attackerToken.distanceTo(targetToken));
      if (Number.isFinite(dist) && dist >= 0) return Math.round(dist);
    }
  } catch {
    /* fallback below */
  }
  try {
    const gridDist = Number(globalThis.canvas?.scene?.grid?.distance) || 5;
    const gridSize = Number(globalThis.canvas?.scene?.grid?.size) || 100;
    const ax = Number(attackerToken.center?.x);
    const ay = Number(attackerToken.center?.y);
    const tx = Number(targetToken.center?.x);
    const ty = Number(targetToken.center?.y);
    if (Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(tx) && Number.isFinite(ty)) {
      const dx = Math.abs(tx - ax) / gridSize;
      const dy = Math.abs(ty - ay) / gridSize;
      const diag = Math.min(dx, dy);
      const straight = Math.max(dx, dy) - diag;
      const approxSquares = straight + Math.floor(diag * 1.5);
      return Math.round(approxSquares * gridDist);
    }
  } catch {
    /* ignore */
  }
  return null;
}

function getTargetDisplayName(token) {
  const g = globalThis.game;
  if (g?.user?.isGM || token?.actor?.isOwner) {
    return String(token?.document?.name || token?.name || token?.actor?.name || "Target");
  }
  const M = globalThis.CONST?.TOKEN_DISPLAY_MODES;
  const mode = token?.document?.displayName;
  // Strictly allow only public display modes (ALWAYS / HOVER); never leak OWNER_HOVER / OWNER names
  if (M && (mode === M.ALWAYS || mode === M.HOVER)) {
    return String(token?.document?.name || token?.name || localize("NYAHR_UI.Xcom.UnknownTarget", "Unknown Target"));
  }
  return localize("NYAHR_UI.Xcom.UnknownTarget", "Unknown Target");
}

function getTargetFlatCheck(targetActor) {
  try {
    const active = Array.from(targetActor?.conditions?.active || []);
    const slugs = new Set(active.map((c) => String(c?.slug || "").toLowerCase()));
    if (slugs.has("undetected") || slugs.has("hidden")) {
      return { dc: 11, label: localize("NYAHR_UI.Xcom.HiddenDc11", "Hidden DC11") };
    }
    if (slugs.has("concealed")) {
      return { dc: 5, label: localize("NYAHR_UI.Xcom.ConcealedDc5", "Concealed DC5") };
    }
  } catch {
    /* ignore */
  }
  return { dc: 0, label: "" };
}

function getTargetStatusTags(targetActor) {
  const tags = [];
  try {
    const active = Array.from(targetActor?.conditions?.active || []);
    const slugs = new Set(active.map((c) => String(c?.slug || "").toLowerCase()));
    if (slugs.has("off-guard") || slugs.has("flat-footed")) {
      tags.push(localize("NYAHR_UI.Xcom.OffGuard", "Off-Guard"));
    }
  } catch {
    /* ignore */
  }
  return tags;
}

function parseSlotRank(slotKey) {
  const m = String(slotKey || "").match(/^slot(\d+)$/i);
  return m ? Number(m[1]) : null;
}

function listPreparedEntries(slotGroup) {
  const preparedMap = slotGroup?.prepared;
  if (!preparedMap || typeof preparedMap !== "object") return [];
  return Array.isArray(preparedMap) ? preparedMap : Object.values(preparedMap);
}

/**
 * Inspect whether a spell in a PF2e spellcasting entry is currently castable,
 * and resolve its highest available rank (e.g. heightened prepared/signature slot).
 */
function resolveSpellAvailability(entry, spell, actor) {
  if (!entry || !spell) return { available: false, effectiveRank: 0 };
  if (entry.isRitual) return { available: false, effectiveRank: 0 };

  const baseRank = Number(spell.baseRank ?? spell.rank ?? 0) || 0;
  const spellRank = Number(spell.rank ?? baseRank) || 0;

  // Focus pool entries: focus cantrips are free; ranked focus spells require >= 1 focus point
  if (entry.isFocusPool) {
    if (spell.isCantrip) return { available: true, effectiveRank: spellRank };
    const focusVal = entry.actor?.system?.resources?.focus?.value ?? actor?.system?.resources?.focus?.value;
    const hasFocus = !Number.isFinite(Number(focusVal)) || Number(focusVal) > 0;
    return { available: hasFocus, effectiveRank: spellRank };
  }

  if (typeof entry.canCast === "function") {
    try {
      if (entry.canCast(spell) === false) return { available: false, effectiveRank: spellRank };
    } catch {
      /* continue with slot inspection */
    }
  }

  // Innate spells: cantrips and at-will spells are always ready; limited uses must have value > 0
  if (entry.isInnate) {
    if (spell.isCantrip || spell.atWill) return { available: true, effectiveRank: spellRank };
    const uses = spell.system?.location?.uses;
    if (uses && Number.isFinite(Number(uses.max)) && Number(uses.max) > 0) {
      return { available: Number(uses.value) > 0, effectiveRank: spellRank };
    }
    return { available: true, effectiveRank: spellRank };
  }

  const slots = entry.system?.slots;

  // Flexible prepared casters: cantrips ready; ranked spells require prepared collection + available slot
  if (entry.isPrepared && entry.isFlexible) {
    if (spell.isCantrip) return { available: true, effectiveRank: spellRank };
    if (slots && typeof slots === "object") {
      let bestRank = 0;
      for (const [slotKey, slotGroup] of Object.entries(slots)) {
        const rank = parseSlotRank(slotKey);
        if (rank === null || rank === 0 || rank < Math.max(1, baseRank)) continue;
        if (Number(slotGroup?.value ?? 0) > 0 && rank > bestRank) {
          bestRank = rank;
        }
      }
      if (bestRank > 0) return { available: true, effectiveRank: bestRank };
      return { available: false, effectiveRank: spellRank };
    }
    return { available: true, effectiveRank: spellRank };
  }

  // Standard Vancian prepared casters (Wizard / Cleric / Druid / Witch)
  if (entry.isPrepared) {
    if (slots && typeof slots === "object") {
      if (spell.isCantrip) {
        const cantripSlot = slots.slot0;
        const preparedCantrips = listPreparedEntries(cantripSlot);
        // If cantrip preparation slots are populated, only show actually prepared cantrips
        if (preparedCantrips.length > 0) {
          const isPrepped = preparedCantrips.some((p) => p?.id === spell.id && !p.expended);
          return { available: isPrepped, effectiveRank: spellRank };
        }
        return { available: true, effectiveRank: spellRank };
      }

      let bestRank = 0;
      let foundPrepared = false;
      for (const [slotKey, slotGroup] of Object.entries(slots)) {
        const rank = parseSlotRank(slotKey);
        if (rank === 0) continue;
        const list = listPreparedEntries(slotGroup);
        for (const p of list) {
          if (p?.id === spell.id && !p.expended) {
            foundPrepared = true;
            if (rank !== null && rank > bestRank) bestRank = rank;
          }
        }
      }
      return { available: foundPrepared, effectiveRank: bestRank || spellRank };
    }
    return { available: Boolean(spell.isCantrip), effectiveRank: spellRank };
  }

  // Spontaneous casters (Sorcerer / Bard / Psychic / Oracle)
  if (entry.isSpontaneous) {
    if (spell.isCantrip) return { available: true, effectiveRank: spellRank };
    if (slots && typeof slots === "object") {
      const isSignature = Boolean(spell.system?.location?.signature);
      if (isSignature) {
        let bestRank = 0;
        for (const [slotKey, slotGroup] of Object.entries(slots)) {
          const rank = parseSlotRank(slotKey);
          if (rank === null || rank === 0 || rank < Math.max(1, baseRank)) continue;
          if (Number(slotGroup?.value ?? 0) > 0 && rank > bestRank) {
            bestRank = rank;
          }
        }
        return { available: bestRank > 0, effectiveRank: bestRank || spellRank };
      }
      const exactSlot = slots[`slot${spellRank}`];
      if (exactSlot && Number.isFinite(Number(exactSlot.max)) && Number(exactSlot.max) > 0) {
        return { available: Number(exactSlot.value ?? 0) > 0, effectiveRank: spellRank };
      }
    }
    return { available: true, effectiveRank: spellRank };
  }

  // Fallback for item/wand/staff or custom entries
  if (spell.isCantrip) return { available: true, effectiveRank: spellRank };
  const uses = spell.system?.location?.uses;
  if (uses && Number.isFinite(Number(uses.max)) && Number(uses.max) > 0) {
    return { available: Number(uses.value) > 0, effectiveRank: spellRank };
  }
  return { available: true, effectiveRank: spellRank };
}

function normalizeTraits(rawTraits) {
  if (!rawTraits) return [];
  const list = Array.isArray(rawTraits)
    ? rawTraits
    : typeof rawTraits[Symbol.iterator] === "function"
      ? Array.from(rawTraits)
      : [];
  return list
    .map((t) => String(typeof t === "string" ? t : t?.name || t?.value || "").toLowerCase())
    .filter(Boolean);
}

function extractStrikeMapPenalties(strike, isAgile) {
  const defaultMaps = isAgile ? [0, -4, -8] : [0, -5, -10];
  const variants = Array.isArray(strike?.variants) ? strike.variants : [];
  return [0, 1, 2].map((idx) => {
    const rawPenalty = Number(variants[idx]?.penalty);
    if (Number.isFinite(rawPenalty)) return rawPenalty;
    if (idx > 0 && typeof variants[idx]?.label === "string") {
      const m = variants[idx].label.match(/MAP\s*(-\d+)/i);
      if (m) {
        const parsed = Number(m[1]);
        if (Number.isFinite(parsed)) return parsed;
      }
    }
    return defaultMaps[idx];
  });
}

function buildStrikeActionEntry({
  strikeObj,
  actor,
  targetAc,
  distanceFt,
  flatCheck,
  isAltUsage = false,
  altIdx = 0,
  hasThrownAltUsage = false,
  baseLabel = ""
}) {
  const baseMod = Number(strikeObj?.totalModifier);
  if (!Number.isFinite(baseMod)) return null;

  const item = strikeObj.item || null;
  const traits = normalizeTraits(strikeObj.traits?.length ? strikeObj.traits : item?.traits);
  const isAgile = traits.includes("agile");
  const mapPenalties = extractStrikeMapPenalties(strikeObj, isAgile);

  let traitReach = 0;
  let traitThrownInc = null;
  let traitRangeInc = null;
  let traitRangeMax = null;
  for (const tr of traits) {
    const rm = tr.match(/^reach-(\d+)$/);
    if (rm) traitReach = Math.max(traitReach, Number(rm[1]) || 0);
    const tm = tr.match(/^thrown-(\d+)$/);
    if (tm) traitThrownInc = Number(tm[1]) || null;
    const im = tr.match(/^range-increment-(\d+)$/);
    if (im) traitRangeInc = Number(im[1]) || null;
    const mm = tr.match(/^range-(\d+)$/);
    if (mm) traitRangeMax = Number(mm[1]) || null;
  }

  const rawReach = item && typeof actor.getReach === "function"
    ? Number(actor.getReach({ action: "attack", weapon: item })) || 5
    : 5;
  const reachFt = Math.max(5, rawReach, traitReach);

  const itemRangeInc = Number(item?.range?.increment || 0) || null;
  const itemRangeMax = Number(item?.range?.max || 0) || null;

  const isThrownUsage = Boolean(
    item?.isThrown ||
    (isAltUsage && (item?.isRanged || Boolean(traitThrownInc))) ||
    (!item?.isMelee && Boolean(traitThrownInc))
  );
  const isMeleeRaw = item?.isMelee !== undefined ? Boolean(item.isMelee) : !(itemRangeInc || traitRangeInc || traitRangeMax);
  const isRangedRaw = item?.isRanged !== undefined ? Boolean(item.isRanged) : Boolean(itemRangeInc || traitRangeInc || traitRangeMax || isThrownUsage);

  // If this is the primary melee strike and a dedicated thrown altUsage exists, keep primary strictly melee
  const suppressThrownOnPrimary = Boolean(!isAltUsage && hasThrownAltUsage && isMeleeRaw && !isRangedRaw);
  const rangeIncrementFt = suppressThrownOnPrimary
    ? null
    : (itemRangeInc || traitRangeInc || traitThrownInc || null);
  const maxRangeFt = suppressThrownOnPrimary ? null : (itemRangeMax || traitRangeMax || null);
  const isMelee = isThrownUsage && isAltUsage ? false : isMeleeRaw;
  const isRanged = suppressThrownOnPrimary
    ? false
    : Boolean(isRangedRaw || (isThrownUsage && isAltUsage) || (!isMelee && Boolean(rangeIncrementFt)));

  const rangeEval = evaluateActionRange({
    distanceFt,
    isMelee,
    isRanged,
    reachFt,
    rangeIncrementFt,
    maxRangeFt,
    traits
  });

  const mapPenalty = mapPenalties[selectedMapIndex] ?? mapPenalties[0] ?? 0;
  const effectiveMod = baseMod + mapPenalty + rangeEval.penalty;
  const odds = computePf2eAttackOdds({
    modifier: effectiveMod,
    targetAc,
    flatCheckDc: flatCheck.dc
  });

  const usingThrownMode = Boolean(
    (isThrownUsage && !isMelee) ||
    (!isRangedRaw && Boolean(rangeIncrementFt) && distanceFt !== null && distanceFt > reachFt)
  );

  let displayLabel = String(strikeObj.label || item?.name || baseLabel || "Strike");
  if (isAltUsage && baseLabel && displayLabel === baseLabel) {
    const modeSuffix = usingThrownMode
      ? localize("NYAHR_UI.Xcom.ModeThrown", "Thrown")
      : isRanged
        ? localize("NYAHR_UI.Xcom.ModeRanged", "Ranged")
        : localize("NYAHR_UI.Xcom.ModeMelee", "Melee");
    displayLabel = `${displayLabel} (${modeSuffix})`;
  }

  const rangeKindLabel = usingThrownMode
    ? localize("NYAHR_UI.Xcom.ModeThrown", "Thrown")
    : isRanged
      ? localize("NYAHR_UI.Xcom.ModeRanged", "Ranged")
      : localize("NYAHR_UI.Xcom.ModeMelee", "Melee");
  const subTag = rangeEval.rangeTag ? `${rangeKindLabel} ${rangeEval.rangeTag}` : rangeKindLabel;

  const baseKey = `strike:${strikeObj.slug || strikeObj.label || item?.name || "strike"}${item?.id ? `:${item.id}` : ""}`;
  const key = isAltUsage ? `${baseKey}:alt${altIdx}:${usingThrownMode ? "thrown" : isRanged ? "ranged" : "melee"}` : baseKey;

  return {
    key,
    kind: "strike",
    label: displayLabel,
    icon: String(strikeObj.imageUrl || item?.img || "icons/svg/sword.svg"),
    subTag,
    isAgile,
    mapPenalties,
    rangeEval,
    odds,
    flatCheck,
    roll: (event, mapIdx = selectedMapIndex) => {
      const variant = strikeObj.variants?.[mapIdx] || strikeObj.variants?.[0];
      if (typeof variant?.roll === "function") {
        return variant.roll({ event });
      }
      if (typeof strikeObj.attack === "function") {
        return strikeObj.attack({ event });
      }
      return null;
    }
  };
}

function collectExecutableAttackActions(attackerToken, targetToken, distanceFt) {
  const actor = attackerToken?.actor;
  const targetActor = targetToken?.actor;
  if (!actor || !targetActor) return [];

  const targetAc = Number(targetActor.armorClass?.value ?? targetActor.system?.attributes?.ac?.value);
  if (!Number.isFinite(targetAc)) return [];

  const flatCheck = getTargetFlatCheck(targetActor);
  const actions = [];
  const seenKeys = new Set();

  // 1. Strikes (vs AC), including thrown & combination altUsages
  const rawStrikes = Array.isArray(actor.system?.actions) ? actor.system.actions : [];
  const readyStrikes = rawStrikes.filter(
    (s) => s && s.visible !== false && (s.ready !== false || s.slug === "basic-unarmed")
  );
  const strikePool = readyStrikes.length > 0 ? readyStrikes : rawStrikes.filter((s) => s && s.visible !== false);

  for (const strike of strikePool) {
    const primaryIsMelee = strike.item?.isMelee !== undefined
      ? Boolean(strike.item.isMelee)
      : !Number(strike.item?.range?.increment || 0);
    const altUsages = Array.isArray(strike.altUsages)
      ? strike.altUsages.filter((alt) => {
          if (!alt || alt.visible === false || alt.ready === false) return false;
          const altTraits = normalizeTraits(alt.traits?.length ? alt.traits : alt.item?.traits);
          const altIsThrown = Boolean(alt.item?.isThrown || altTraits.some((t) => /^thrown-\d+$/.test(t)));
          const altIsRanged = Boolean(alt.item?.isRanged || Number(alt.item?.range?.increment || 0) > 0 || altIsThrown);
          const altIsMelee = alt.item?.isMelee !== undefined ? Boolean(alt.item.isMelee) : !altIsRanged;
          return altIsThrown || altIsMelee !== primaryIsMelee;
        })
      : [];
    const hasThrownAltUsage = altUsages.some((alt) => {
      const altTraits = normalizeTraits(alt.traits?.length ? alt.traits : alt.item?.traits);
      return Boolean(
        alt.item?.isThrown ||
        alt.item?.isRanged ||
        Number(alt.item?.range?.increment || 0) > 0 ||
        altTraits.some((t) => /^thrown-\d+$/.test(t))
      );
    });

    const primaryEntry = buildStrikeActionEntry({
      strikeObj: strike,
      actor,
      targetAc,
      distanceFt,
      flatCheck,
      isAltUsage: false,
      hasThrownAltUsage
    });
    if (primaryEntry && !seenKeys.has(primaryEntry.key)) {
      seenKeys.add(primaryEntry.key);
      actions.push(primaryEntry);
    }

    for (let i = 0; i < altUsages.length; i++) {
      const altEntry = buildStrikeActionEntry({
        strikeObj: altUsages[i],
        actor,
        targetAc,
        distanceFt,
        flatCheck,
        isAltUsage: true,
        altIdx: i,
        baseLabel: String(strike.label || strike.item?.name || "")
      });
      if (altEntry && !seenKeys.has(altEntry.key)) {
        seenKeys.add(altEntry.key);
        actions.push(altEntry);
      }
    }
  }

  // 2. Attack Spells (vs AC only, strictly per user spec)
  const meleeReachFt = typeof actor.getReach === "function" ? Number(actor.getReach({ action: "attack" })) || 5 : 5;
  const seenSpells = new Map();
  const entries = actor.spellcasting?.contents || [];

  for (const entry of entries) {
    if (!entry || entry.isRitual) continue;

    for (const spell of entry.spells?.contents || []) {
      if (!spell) continue;

      const passiveDefenseStat = String(spell.system?.defense?.passive?.statistic || "").toLowerCase();
      if (passiveDefenseStat && passiveDefenseStat !== "ac") continue;

      const isAttack = Boolean(
        spell.isAttack ||
        spell.traits?.has?.("attack") ||
        passiveDefenseStat === "ac"
      );
      if (!isAttack) continue;

      const atkMod = Number(spell.statistic?.check?.mod ?? entry.statistic?.check?.mod);
      if (!Number.isFinite(atkMod)) continue;

      const availability = resolveSpellAvailability(entry, spell, actor);
      if (!availability.available) continue;

      const effectiveRank = availability.effectiveRank || Number(spell.rank || 0);
      const dedupKey = `${spell.slug || spell.name}`;
      const existing = seenSpells.get(dedupKey);
      if (existing && (existing.rank || 0) >= effectiveRank) continue;

      const parsedRange = parseSpellRangeFt(spell.system?.range?.value, meleeReachFt);
      const rangeEval = evaluateActionRange({
        distanceFt,
        isMelee: parsedRange.isTouch,
        isRanged: !parsedRange.isTouch,
        reachFt: meleeReachFt,
        maxRangeFt: parsedRange.maxFt
      });

      const isAgile = Boolean(spell.traits?.has?.("agile"));
      const mapPenalties = isAgile ? [0, -4, -8] : [0, -5, -10];
      const effectiveMod = atkMod + (mapPenalties[selectedMapIndex] ?? 0);
      const odds = computePf2eAttackOdds({
        modifier: effectiveMod,
        targetAc,
        flatCheckDc: flatCheck.dc
      });

      const rankTag = spell.isCantrip
        ? localize("NYAHR_UI.Xcom.Cantrip", "Cantrip")
        : localize("NYAHR_UI.Xcom.SpellRank", "Rank {rank}", { rank: effectiveRank });

      seenSpells.set(dedupKey, {
        key: `spell:${spell.slug || spell.id}`,
        kind: "spell",
        rank: effectiveRank,
        isCantrip: Boolean(spell.isCantrip),
        label: String(spell.name || "Spell Attack"),
        icon: String(spell.img || "icons/svg/lightning.svg"),
        subTag: `${rankTag}${rangeEval.rangeTag ? ` · ${rangeEval.rangeTag}` : ""}`,
        isAgile,
        mapPenalties,
        rangeEval,
        odds,
        flatCheck,
        roll: (event, mapIdx = selectedMapIndex) => {
          const attackNumber = mapIdx + 1;
          if (typeof spell.rollAttack === "function") {
            return spell.rollAttack(event, attackNumber);
          }
          if (typeof spell.statistic?.check?.roll === "function") {
            return spell.statistic.check.roll({ event, item: spell, attackNumber });
          }
          if (typeof entry.statistic?.check?.roll === "function") {
            return entry.statistic.check.roll({ event, item: spell, attackNumber });
          }
          return null;
        }
      });
    }
  }

  for (const spAction of seenSpells.values()) {
    actions.push(spAction);
  }

  // Sort: in-range first, then highest hit probability, then strikes before spells
  actions.sort((a, b) => {
    if (a.rangeEval.inRange !== b.rangeEval.inRange) return a.rangeEval.inRange ? -1 : 1;
    if (b.odds.hitPct !== a.odds.hitPct) return b.odds.hitPct - a.odds.hitPct;
    if (a.kind !== b.kind) return a.kind === "strike" ? -1 : 1;
    return a.label.localeCompare(b.label);
  });

  return actions.slice(0, MAX_VISIBLE_ACTIONS);
}

function getConfidenceTier(pct) {
  if (pct >= 65) return "high";
  if (pct >= 35) return "mid";
  return "low";
}

function computeTokenScreenBounds(token) {
  const stage = globalThis.canvas?.stage;
  if (!token || token.destroyed || !stage?.worldTransform) return null;

  const x = Number(token.x ?? token.document?.x ?? 0);
  const y = Number(token.y ?? token.document?.y ?? 0);
  const gridSize = Number(globalThis.canvas?.scene?.grid?.size) || 100;
  const w = Number(token.w ?? 0) || Number(token.document?.width || 1) * gridSize;
  const h = Number(token.h ?? 0) || Number(token.document?.height || 1) * gridSize;

  const wt = stage.worldTransform;
  const tl = wt.apply({ x, y });
  const br = wt.apply({ x: x + w, y: y + h });

  const canvasEl = globalThis.canvas?.app?.view || globalThis.document?.getElementById?.("board");
  const offset = canvasEl?.getBoundingClientRect?.() || { left: 0, top: 0 };

  const rawLeft = offset.left + Math.min(tl.x, br.x);
  const rawRight = offset.left + Math.max(tl.x, br.x);
  const rawTop = offset.top + Math.min(tl.y, br.y);
  const rawBottom = offset.top + Math.max(tl.y, br.y);

  if (
    !Number.isFinite(rawLeft) ||
    !Number.isFinite(rawRight) ||
    !Number.isFinite(rawTop) ||
    !Number.isFinite(rawBottom)
  ) {
    return null;
  }

  const left = Math.round(rawLeft);
  const right = Math.round(rawRight);
  const top = Math.round(rawTop);
  const bottom = Math.round(rawBottom);

  return {
    left,
    right,
    top,
    bottom,
    w: Math.max(24, right - left),
    h: Math.max(24, bottom - top),
    cx: Math.round((left + right) / 2),
    cy: Math.round((top + bottom) / 2)
  };
}

function createSvgElement(doc, tag, className = "") {
  const el = typeof doc.createElementNS === "function"
    ? doc.createElementNS(SVG_NS, tag)
    : doc.createElement(tag);
  if (className) el.setAttribute("class", className);
  return el;
}

function buildPersistentSvgNodes(doc, svg) {
  const ringGroup = createSvgElement(doc, "g", "nyahr-xcom-ring-group");
  const ringGlow = createSvgElement(doc, "circle", "nyahr-xcom-ring-glow");
  const ringOuter = createSvgElement(doc, "circle", "nyahr-xcom-ring-outer");
  const ringInner = createSvgElement(doc, "circle", "nyahr-xcom-ring-inner");
  ringGroup.appendChild(ringGlow);
  ringGroup.appendChild(ringOuter);
  ringGroup.appendChild(ringInner);

  const reticleGroup = createSvgElement(doc, "g", "nyahr-xcom-reticle");
  const bracketGlows = [0, 1, 2, 3].map(() => {
    const p = createSvgElement(doc, "path", "nyahr-xcom-bracket-glow");
    reticleGroup.appendChild(p);
    return p;
  });
  const brackets = [0, 1, 2, 3].map(() => {
    const p = createSvgElement(doc, "path", "nyahr-xcom-bracket");
    reticleGroup.appendChild(p);
    return p;
  });
  const ticks = [0, 1, 2, 3].map(() => {
    const line = createSvgElement(doc, "line", "nyahr-xcom-tick");
    reticleGroup.appendChild(line);
    return line;
  });
  const reticleTag = createSvgElement(doc, "text", "nyahr-xcom-reticle-tag");
  reticleTag.setAttribute("text-anchor", "middle");
  reticleGroup.appendChild(reticleTag);

  const leaderGroup = createSvgElement(doc, "g", "nyahr-xcom-leader");
  const lineGlow = createSvgElement(doc, "polyline", "nyahr-xcom-line-glow");
  lineGlow.setAttribute("pathLength", "100");
  const lineMain = createSvgElement(doc, "polyline", "nyahr-xcom-line");
  lineMain.setAttribute("pathLength", "100");
  const lineSub = createSvgElement(doc, "polyline", "nyahr-xcom-line-sub");
  const diamond = createSvgElement(doc, "polygon", "nyahr-xcom-diamond");
  const chevron = createSvgElement(doc, "path", "nyahr-xcom-chevron");
  leaderGroup.appendChild(lineGlow);
  leaderGroup.appendChild(lineMain);
  leaderGroup.appendChild(lineSub);
  leaderGroup.appendChild(diamond);
  leaderGroup.appendChild(chevron);

  svg.appendChild(ringGroup);
  svg.appendChild(reticleGroup);
  svg.appendChild(leaderGroup);

  svgRebuildCount++;

  return {
    ringGroup,
    ringGlow,
    ringOuter,
    ringInner,
    reticleGroup,
    bracketGlows,
    brackets,
    ticks,
    reticleTag,
    leaderGroup,
    lineGlow,
    lineMain,
    lineSub,
    diamond,
    chevron
  };
}

function setTransformOrigin(el, cx, cy) {
  const origin = `${cx}px ${cy}px`;
  if (el?.style) {
    el.style.transformOrigin = origin;
  } else if (typeof el?.setAttribute === "function") {
    el.setAttribute("style", `transform-origin:${origin};`);
  }
}

function bindCardDelegatedClicks(card) {
  card.addEventListener("click", async (event) => {
    const target = event?.target;
    if (!target || typeof target.closest !== "function") return;

    const closeBtn = target.closest(".nyahr-xcom-close");
    if (closeBtn) {
      playUiSound(SOUND_KINDS.CLICK);
      dismissXcomOverlay();
      return;
    }

    const mapBtn = target.closest(".nyahr-xcom-map-btn");
    if (mapBtn) {
      const nextMap = Number(mapBtn.dataset?.map);
      if (Number.isFinite(nextMap) && nextMap >= 0 && nextMap <= 2 && nextMap !== selectedMapIndex) {
        selectedMapIndex = nextMap;
        playUiSound(SOUND_KINDS.TAB);
        renderXcomOverlay();
      }
      return;
    }

    const rowBtn = target.closest(".nyahr-xcom-row");
    if (rowBtn) {
      const idx = Number(rowBtn.dataset?.xcomIdx);
      const action = Number.isInteger(idx) ? lastActions[idx] : null;
      if (!action || typeof action.roll !== "function") return;
      playUiSound(SOUND_KINDS.CLICK);
      try {
        await action.roll(event, selectedMapIndex);
      } catch (err) {
        console.warn("[nyahr-tactical-ui] Failed to trigger XCOM attack roll", err);
      }
    }
  });
}

function ensureOverlayElements() {
  const doc = globalThis.document;
  if (!doc?.body) return null;
  if (overlayEl && overlayEl.isConnected && svgEl && svgNodes && cardEl) return overlayEl;

  const existing = doc.getElementById(OVERLAY_ID);
  if (existing) existing.remove();

  const wrap = doc.createElement("div");
  wrap.id = OVERLAY_ID;
  wrap.className = "nyahr-xcom-overlay";
  wrap.hidden = true;

  const svg = createSvgElement(doc, "svg", "nyahr-xcom-svg");
  svg.setAttribute("aria-hidden", "true");
  const nodes = buildPersistentSvgNodes(doc, svg);

  const card = doc.createElement("section");
  card.className = "nyahr-xcom-card";
  card.setAttribute("role", "dialog");
  card.setAttribute("aria-label", "Tactical Target Odds");
  bindCardDelegatedClicks(card);

  wrap.appendChild(svg);
  wrap.appendChild(card);
  doc.body.appendChild(wrap);

  overlayEl = wrap;
  svgEl = svg;
  svgNodes = nodes;
  cardEl = card;
  lastGeometrySig = "";
  lastCardSig = "";
  return wrap;
}

function updateOverlayGeometry() {
  if (!overlayEl || overlayEl.hidden || !svgEl || !svgNodes || !cardEl || !activeTargetToken || activeTargetToken.destroyed) {
    return false;
  }

  // Hide gracefully if target momentarily loses sight / visibility on refreshToken
  if (!activeTargetToken.visible) {
    overlayEl.classList.add("is-offscreen");
    return false;
  }

  const bounds = computeTokenScreenBounds(activeTargetToken);
  if (!bounds) {
    dismissXcomOverlay();
    return false;
  }

  const vw = Math.round(globalThis.window?.innerWidth || 1920);
  const vh = Math.round(globalThis.window?.innerHeight || 1080);

  // Hide gracefully if target panned completely off-screen
  if (bounds.right < -60 || bounds.left > vw + 60 || bounds.bottom < -60 || bounds.top > vh + 60) {
    overlayEl.classList.add("is-offscreen");
    return false;
  }
  overlayEl.classList.remove("is-offscreen");

  const sidebar = globalThis.document?.querySelector?.("#sidebar");
  const sidebarRect = sidebar?.getBoundingClientRect?.();
  const safeRightEdge = sidebarRect && sidebarRect.left > vw * 0.55 ? Math.round(sidebarRect.left) - 14 : vw - 14;
  const safeLeftEdge = 68;

  const cardRect = cardEl.getBoundingClientRect?.() || { width: 312, height: 220 };
  const cardW = Math.max(256, Math.ceil(cardRect.width) || 312);
  const cardH = Math.max(96, Math.ceil(cardRect.height) || 220);

  const elbowGap = 38;
  const preferRight = bounds.right + elbowGap + cardW <= safeRightEdge;
  const side = preferRight ? "right" : (bounds.left - elbowGap - cardW >= safeLeftEdge ? "left" : "right");

  let rawCardLeft = side === "right" ? bounds.right + elbowGap : bounds.left - elbowGap - cardW;
  const cardLeft = Math.round(Math.max(safeLeftEdge, Math.min(safeRightEdge - cardW, rawCardLeft)));

  let rawCardTop = bounds.cy - Math.min(cardH * 0.42, 92);
  const cardTop = Math.round(Math.max(54, Math.min(vh - cardH - 54, rawCardTop)));

  // Center reticle on bounds.cx/cy even when zoomed far out (bounds.w/h clamped to 24px)
  const pad = Math.max(8, Math.min(14, Math.round(bounds.w * 0.14)));
  const rx = Math.round(bounds.cx - bounds.w / 2) - pad;
  const ry = Math.round(bounds.cy - bounds.h / 2) - pad;
  const rw = bounds.w + pad * 2;
  const rh = bounds.h + pad * 2;

  const distLabel = (() => {
    const d = measureDistanceFt(activeAttackerToken, activeTargetToken);
    if (d === null) return "LOCKED";
    const u = String(globalThis.canvas?.scene?.grid?.units || "ft").trim() || "ft";
    return `LOCK // ${d}${u.toUpperCase()}`;
  })();

  const geomSig = `${vw}|${vh}|${bounds.cx}|${bounds.cy}|${rx}|${ry}|${rw}|${rh}|${cardLeft}|${cardTop}|${cardW}|${cardH}|${side}|${distLabel}`;
  if (geomSig === lastGeometrySig) {
    return true;
  }
  lastGeometrySig = geomSig;
  geometryUpdateCount++;

  cardEl.style.left = `${cardLeft}px`;
  cardEl.style.top = `${cardTop}px`;
  if (cardEl.dataset) cardEl.dataset.side = side;

  // Update persistent SVG attributes in place (zero innerHTML churn, zero animation restart)
  const corner = Math.max(12, Math.min(22, Math.round(Math.min(rw, rh) * 0.25)));
  const chamfer = Math.max(4, Math.round(corner * 0.32));

  const outerR = Math.round(Math.max(bounds.w, bounds.h) * 0.5 + pad * 0.65);
  const innerR = Math.max(12, outerR - 6);
  const arcDash = Math.max(14, Math.round((2 * Math.PI * outerR) / 12));
  const arcGap = Math.max(10, Math.round((2 * Math.PI * outerR) / 16));
  const innerDash = Math.max(6, Math.round((2 * Math.PI * innerR) / 24));

  const startX = side === "right" ? rx + rw + 2 : rx - 2;
  const startY = bounds.cy;
  const endX = side === "right" ? cardLeft : cardLeft + cardW;
  const endY = Math.round(Math.max(cardTop + 20, Math.min(cardTop + cardH - 20, cardTop + 26)));
  const dir = side === "right" ? 1 : -1;
  const midX = Math.round(startX + dir * Math.min(20, Math.max(10, Math.abs(endX - startX) * 0.44)));

  const secStartX = startX;
  const secStartY = startY + 6;
  const secMidX = midX + dir * 3;
  const secEndY = endY + 6;

  const bracketPaths = [
    `M ${rx} ${ry + corner} L ${rx} ${ry + chamfer} L ${rx + chamfer} ${ry} L ${rx + corner} ${ry}`,
    `M ${rx + rw - corner} ${ry} L ${rx + rw - chamfer} ${ry} L ${rx + rw} ${ry + chamfer} L ${rx + rw} ${ry + corner}`,
    `M ${rx} ${ry + rh - corner} L ${rx} ${ry + rh - chamfer} L ${rx + chamfer} ${ry + rh} L ${rx + corner} ${ry + rh}`,
    `M ${rx + rw - corner} ${ry + rh} L ${rx + rw - chamfer} ${ry + rh} L ${rx + rw} ${ry + rh - chamfer} L ${rx + rw} ${ry + rh - corner}`
  ];

  const tickCoords = [
    [bounds.cx, ry - 8, bounds.cx, ry + 1],
    [bounds.cx, ry + rh - 1, bounds.cx, ry + rh + 8],
    [rx - 8, bounds.cy, rx + 1, bounds.cy],
    [rx + rw - 1, bounds.cy, rx + rw + 8, bounds.cy]
  ];

  const primaryPoints = `${startX},${startY} ${midX},${endY} ${endX},${endY}`;
  const secondaryPoints = `${secStartX},${secStartY} ${secMidX},${secEndY} ${endX},${secEndY}`;
  const diamondPoints = `${startX},${startY - 4.5} ${startX + 4.5},${startY} ${startX},${startY + 4.5} ${startX - 4.5},${startY}`;
  const chevronPath = side === "right"
    ? `M ${endX - 6} ${endY - 4} L ${endX - 1} ${endY} L ${endX - 6} ${endY + 4}`
    : `M ${endX + 6} ${endY - 4} L ${endX + 1} ${endY} L ${endX + 6} ${endY + 4}`;

  svgEl.setAttribute("viewBox", `0 0 ${vw} ${vh}`);

  setTransformOrigin(svgNodes.ringGroup, bounds.cx, bounds.cy);
  setTransformOrigin(svgNodes.reticleGroup, bounds.cx, bounds.cy);

  const outerDashAttr = `${arcDash} ${arcGap}`;
  const innerDashAttr = `${innerDash} ${innerDash}`;

  for (const ring of [svgNodes.ringGlow, svgNodes.ringOuter]) {
    ring.setAttribute("cx", String(bounds.cx));
    ring.setAttribute("cy", String(bounds.cy));
    ring.setAttribute("r", String(outerR));
    ring.setAttribute("stroke-dasharray", outerDashAttr);
  }
  svgNodes.ringInner.setAttribute("cx", String(bounds.cx));
  svgNodes.ringInner.setAttribute("cy", String(bounds.cy));
  svgNodes.ringInner.setAttribute("r", String(innerR));
  svgNodes.ringInner.setAttribute("stroke-dasharray", innerDashAttr);

  for (let i = 0; i < 4; i++) {
    svgNodes.bracketGlows[i].setAttribute("d", bracketPaths[i]);
    svgNodes.brackets[i].setAttribute("d", bracketPaths[i]);
    const [x1, y1, x2, y2] = tickCoords[i];
    svgNodes.ticks[i].setAttribute("x1", String(x1));
    svgNodes.ticks[i].setAttribute("y1", String(y1));
    svgNodes.ticks[i].setAttribute("x2", String(x2));
    svgNodes.ticks[i].setAttribute("y2", String(y2));
  }

  svgNodes.reticleTag.setAttribute("x", String(bounds.cx));
  svgNodes.reticleTag.setAttribute("y", String(ry + rh + 19));
  if (svgNodes.reticleTag.textContent !== distLabel) {
    svgNodes.reticleTag.textContent = distLabel;
  }

  svgNodes.lineGlow.setAttribute("points", primaryPoints);
  svgNodes.lineMain.setAttribute("points", primaryPoints);
  svgNodes.lineSub.setAttribute("points", secondaryPoints);
  svgNodes.diamond.setAttribute("points", diamondPoints);
  svgNodes.chevron.setAttribute("d", chevronPath);

  return true;
}

export function dismissXcomOverlay({ silent = false } = {}) {
  clearLockAnimTimer();
  const prevTarget = activeTargetToken;
  activeTargetToken = null;
  activeAttackerToken = null;
  selectedMapIndex = 0;
  lastActions = [];
  lastGeometrySig = "";
  lastCardSig = "";
  if (overlayEl) {
    overlayEl.hidden = true;
    overlayEl.classList.remove("is-locked", "is-offscreen");
  }
  // Keep persistent svgNodes intact inside hidden svgEl; only clear card content
  if (cardEl) cardEl.innerHTML = "";
  if (!silent && prevTarget) {
    renderTokenIntel();
  }
}

export function renderXcomOverlay(state = getUiState(), { freshLock = false } = {}) {
  if (!state?.enabled || !state?.xcomTargetEnabled || !isTokenEligibleTarget(activeTargetToken)) {
    dismissXcomOverlay({ silent: true });
    return false;
  }

  const wrap = ensureOverlayElements();
  if (!wrap) return false;

  activeAttackerToken = resolveAttackerToken(activeTargetToken);
  const distanceFt = measureDistanceFt(activeAttackerToken, activeTargetToken);
  const units = String(globalThis.canvas?.scene?.grid?.units || "ft").trim() || "ft";

  const targetName = getTargetDisplayName(activeTargetToken);
  const hp = activeTargetToken.actor?.hitPoints || activeTargetToken.actor?.system?.attributes?.hp;
  const health = hp && Number(hp.max) > 0
    ? classifyTokenHealth({
        value: Number(hp.value ?? 0),
        max: Number(hp.max ?? 0),
        temp: Number(hp.temp ?? 0),
        isDead: Boolean(activeTargetToken.actor?.isDead)
      })
    : null;

  const isGM = Boolean(globalThis.game?.user?.isGM);
  const canSeeExactHp = Boolean(isGM || activeTargetToken.actor?.isOwner);
  const fuzzyBandWidth = normalizeFuzzyBandWidth(state.xcomFuzzyBandWidth);
  const antiReverseJitter = state.xcomAntiReverseJitter !== false;
  const hideExactForUser = Boolean(state.xcomHideExactOdds && !(isGM && state.xcomGmSeeExact));
  const showGmCompareTag = Boolean(isGM && state.xcomGmSeeExact && state.xcomHideExactOdds);

  const flatCheck = getTargetFlatCheck(activeTargetToken.actor);
  const statusTags = getTargetStatusTags(activeTargetToken.actor);

  const actions = activeAttackerToken
    ? collectExecutableAttackActions(activeAttackerToken, activeTargetToken, distanceFt)
    : [];
  // Always refresh roll closures even when visual card signature is unchanged
  lastActions = actions;

  const sceneId = globalThis.canvas?.scene?.id || "scene";
  const attackerName = activeAttackerToken
    ? String(activeAttackerToken.name || activeAttackerToken.actor?.name || "")
    : "";

  const refElev = Number(activeAttackerToken?.document?.elevation || 0);
  const tgtElev = Number(activeTargetToken?.document?.elevation || 0);
  const elevDelta = distanceFt !== null ? Math.round(tgtElev - refElev) : 0;

  const actionViewModels = actions.map((act) => {
    const seed = `${sceneId}|${activeTargetToken.id}|${act.key}|${selectedMapIndex}`;
    const fuzzy = computeFuzzyOddsBand({
      exactPct: act.odds.hitPct,
      bandWidth: fuzzyBandWidth,
      antiReverseJitter,
      seed
    });
    const tier = getConfidenceTier(hideExactForUser ? fuzzy.midpoint : act.odds.hitPct);
    const oddsText = hideExactForUser ? fuzzy.label : `${act.odds.hitPct}%`;
    const critPctVisible = !hideExactForUser && act.odds.critPct > 0 ? act.odds.critPct : 0;
    const gmPlLabel = showGmCompareTag ? fuzzy.label : "";
    const barStyle = hideExactForUser
      ? `left:${fuzzy.low}%;width:${Math.max(4, fuzzy.high - fuzzy.low)}%;`
      : `left:0%;width:${act.odds.hitPct}%;`;

    return {
      act,
      fuzzy,
      tier,
      oddsText,
      critPctVisible,
      gmPlLabel,
      barStyle
    };
  });

  // Compute deterministic render signature covering every visible field in cardEl
  const healthLabel = health ? localizeHealthTier(health) : "";
  const healthSig = health
    ? `${health.id}:${healthLabel}:${canSeeExactHp ? `${health.value}/${health.max}` : ""}`
    : "";
  const actionsSig = actionViewModels
    .map(
      (vm) =>
        `${vm.act.key}|${vm.act.kind}|${vm.act.label}|${vm.act.icon}|${vm.act.subTag}|${vm.act.rangeEval.inRange ? 1 : 0}|${vm.act.rangeEval.penalty}|${vm.act.rangeEval.outOfRangeReason}|${vm.tier}|${vm.oddsText}|${vm.critPctVisible}|${vm.gmPlLabel}|${vm.barStyle}`
    )
    .join(";;");
  const cardSig = [
    sceneId,
    activeTargetToken.id,
    activeAttackerToken?.id || "",
    targetName,
    attackerName,
    distanceFt ?? "",
    units,
    elevDelta,
    healthSig,
    `${flatCheck.dc}:${flatCheck.label}`,
    statusTags.join(","),
    selectedMapIndex,
    hideExactForUser ? 1 : 0,
    showGmCompareTag ? 1 : 0,
    fuzzyBandWidth,
    actionsSig
  ].join("##");

  if (cardSig !== lastCardSig) {
    // Prevent header sweep replay if content changes during an active non-lock update
    if (!freshLock && wrap.classList.contains("is-locked")) {
      clearLockAnimTimer();
      wrap.classList.remove("is-locked");
    }

    const metaChips = [];
    if (distanceFt !== null) {
      const elevStr = elevDelta > 0 ? ` ▲+${elevDelta}` : elevDelta < 0 ? ` ▼${elevDelta}` : "";
      metaChips.push(
        `<span class="nyahr-xcom-meta nyahr-xcom-meta--dist"><i class="fa-solid fa-crosshairs" aria-hidden="true"></i>${distanceFt}${escapeHtml(units)}${elevStr}</span>`
      );
    }
    if (health) {
      const exactHpStr = canSeeExactHp ? ` ${health.value}/${health.max}` : "";
      metaChips.push(
        `<span class="nyahr-xcom-meta nyahr-xcom-meta--health nyahr-ti-tier--${health.id}"><span class="nyahr-ti-dot"></span>${escapeHtml(healthLabel)}${exactHpStr}</span>`
      );
    }
    if (flatCheck.dc > 0) {
      metaChips.push(`<span class="nyahr-xcom-meta nyahr-xcom-meta--warn">${escapeHtml(flatCheck.label)}</span>`);
    }
    for (const tag of statusTags) {
      metaChips.push(`<span class="nyahr-xcom-meta nyahr-xcom-meta--tag">${escapeHtml(tag)}</span>`);
    }

    let bodyHtml = "";
    if (!activeAttackerToken) {
      bodyHtml = `<div class="nyahr-xcom-empty">${escapeHtml(localize("NYAHR_UI.Xcom.SelectAttacker", "Select your token to preview hit odds"))}</div>`;
    } else if (actionViewModels.length === 0) {
      bodyHtml = `<div class="nyahr-xcom-empty">${escapeHtml(localize("NYAHR_UI.Xcom.NoActions", "No strikes or attack spells available"))}</div>`;
    } else {
      bodyHtml = `<div class="nyahr-xcom-list">${actionViewModels
        .map((vm, idx) => {
          const { act, tier, oddsText, critPctVisible, gmPlLabel, barStyle } = vm;
          const critSub = critPctVisible > 0
            ? `<span class="nyahr-xcom-crit">${escapeHtml(localize("NYAHR_UI.Xcom.CritShort", "Crit {pct}%", { pct: critPctVisible }))}</span>`
            : "";
          const gmPlSub = gmPlLabel
            ? `<span class="nyahr-xcom-gm-pl" title="${escapeHtml(localize("NYAHR_UI.Xcom.GmPlayerBandTitle", "Range shown to players"))}">PL ${escapeHtml(gmPlLabel)}</span>`
            : "";

          const rangeWarn = !act.rangeEval.inRange
            ? `<span class="nyahr-xcom-badge nyahr-xcom-badge--oor">${escapeHtml(act.rangeEval.outOfRangeReason)}</span>`
            : act.rangeEval.penalty < 0
              ? `<span class="nyahr-xcom-badge nyahr-xcom-badge--pen">${escapeHtml(localize("NYAHR_UI.Xcom.RangePenalty", "Range {pen}", { pen: act.rangeEval.penalty }))}</span>`
              : "";

          const kindBadge = act.kind === "spell"
            ? `<span class="nyahr-xcom-kind nyahr-xcom-kind--spell">${escapeHtml(localize("NYAHR_UI.Xcom.KindSpell", "Spell"))}</span>`
            : `<span class="nyahr-xcom-kind nyahr-xcom-kind--strike">${escapeHtml(localize("NYAHR_UI.Xcom.KindStrike", "Strike"))}</span>`;

          return `
          <button type="button"
            class="nyahr-xcom-row nyahr-xcom-row--${tier} ${act.rangeEval.inRange ? "" : "is-oor"}"
            data-xcom-idx="${idx}"
            title="${escapeHtml(localize("NYAHR_UI.Xcom.RollTitle", "Click to roll {label} (Shift/Ctrl for dialog)", { label: act.label }))}">
            <img class="nyahr-xcom-icon" src="${escapeHtml(act.icon)}" alt="" loading="lazy" />
            <div class="nyahr-xcom-info">
              <div class="nyahr-xcom-title-line">
                ${kindBadge}
                <span class="nyahr-xcom-name">${escapeHtml(act.label)}</span>
              </div>
              <div class="nyahr-xcom-sub-line">
                <span class="nyahr-xcom-range">${escapeHtml(act.subTag)}</span>
                ${rangeWarn}
                ${gmPlSub}
              </div>
              <div class="nyahr-xcom-bar-track ${hideExactForUser ? "is-fuzzy" : ""}">
                <span class="nyahr-xcom-bar-fill" style="${barStyle}"></span>
              </div>
            </div>
            <div class="nyahr-xcom-odds">
              <span class="nyahr-xcom-pct">${escapeHtml(oddsText)}</span>
              ${critSub}
            </div>
          </button>
        `;
        })
        .join("")}</div>`;
    }

    const attackerLabel = attackerName
      ? `<span class="nyahr-xcom-attacker" title="${escapeHtml(localize("NYAHR_UI.Xcom.AttackerTitle", "Active attacker"))}">${escapeHtml(attackerName)}</span>`
      : "";

    const modeBadge = hideExactForUser
      ? `<span class="nyahr-xcom-mode-chip" title="${escapeHtml(localize("NYAHR_UI.Xcom.FuzzyChipTitle", "Fuzzy odds enabled by GM"))}">${escapeHtml(localize("NYAHR_UI.Xcom.FuzzyChip", "Range +/-{half}%", { half: Math.round(fuzzyBandWidth / 2) }))}</span>`
      : `<span class="nyahr-xcom-mode-chip is-exact">${escapeHtml(localize("NYAHR_UI.Xcom.ExactChip", "Exact"))}</span>`;

    const prevScrollTop = cardEl.querySelector?.(".nyahr-xcom-body")?.scrollTop || 0;

    cardEl.innerHTML = `
    <header class="nyahr-xcom-head">
      <div class="nyahr-xcom-head-top">
        <span class="nyahr-xcom-kicker">TARGET LOCK // T</span>
        ${modeBadge}
        <button type="button" class="nyahr-xcom-close" title="${escapeHtml(localize("NYAHR_UI.Xcom.CloseTitle", "Close target lock (Esc)"))}" aria-label="Close">
          <i class="fa-solid fa-xmark" aria-hidden="true"></i>
        </button>
      </div>
      <div class="nyahr-xcom-target-row">
        <strong class="nyahr-xcom-target-name">${escapeHtml(targetName)}</strong>
        ${attackerLabel}
      </div>
      <div class="nyahr-xcom-meta-row">${metaChips.join("")}</div>
      <div class="nyahr-xcom-map-bar" role="tablist" aria-label="Multiple Attack Penalty">
        <button type="button" role="tab" aria-selected="${selectedMapIndex === 0}" class="nyahr-xcom-map-btn ${selectedMapIndex === 0 ? "is-active" : ""}" data-map="0">1st · MAP 0</button>
        <button type="button" role="tab" aria-selected="${selectedMapIndex === 1}" class="nyahr-xcom-map-btn ${selectedMapIndex === 1 ? "is-active" : ""}" data-map="1">2nd · -5/-4</button>
        <button type="button" role="tab" aria-selected="${selectedMapIndex === 2}" class="nyahr-xcom-map-btn ${selectedMapIndex === 2 ? "is-active" : ""}" data-map="2">3rd · -10/-8</button>
      </div>
    </header>
    <div class="nyahr-xcom-body">${bodyHtml}</div>
  `;

    if (prevScrollTop > 0) {
      const nextBody = cardEl.querySelector?.(".nyahr-xcom-body");
      if (nextBody) nextBody.scrollTop = prevScrollTop;
    }

    lastCardSig = cardSig;
    cardRenderCount++;
  }

  wrap.hidden = false;
  const geomReady = updateOverlayGeometry();

  if (freshLock && geomReady && !wrap.hidden && !wrap.classList.contains("is-offscreen")) {
    triggerOneShotLockAnimation(wrap, state);
  }

  renderTokenIntel();
  return true;
}

export function syncXcomOverlay(state = getUiState()) {
  if (!state?.enabled || !state?.xcomTargetEnabled) {
    dismissXcomOverlay({ silent: true });
    return false;
  }
  if (activeTargetToken) {
    return renderXcomOverlay(state, { freshLock: false });
  }
  return false;
}

function registerHook(eventName, fn) {
  const H = globalThis.Hooks;
  if (!H?.on) return;
  H.on(eventName, fn);
  registeredHooks.push({ eventName, fn });
}

function handleEmbeddedItemMutation(item) {
  if (!activeTargetToken || !item) return;
  const parentId = item.parent?.id || item.actor?.id;
  if (!parentId) return;
  if (parentId === activeTargetToken.actor?.id || parentId === activeAttackerToken?.actor?.id) {
    renderXcomOverlay(getUiState(), { freshLock: false });
  }
}

export function installXcomTargetOverlay() {
  setXcomActiveTargetProvider(getActiveTargetId);
  if (installed) {
    syncXcomOverlay();
    return;
  }
  installed = true;

  if (globalThis.Hooks?.on) {
    registerHook("targetToken", (user, token, targeted) => {
      const localId = globalThis.game?.user?.id;
      if (localId && user?.id && user.id !== localId) return;

      const state = getUiState();
      if (!state.enabled || !state.xcomTargetEnabled) {
        dismissXcomOverlay({ silent: true });
        return;
      }

      if (targeted && isTokenEligibleTarget(token)) {
        const prevActiveId = getActiveTargetId();
        const isNewTarget = prevActiveId !== token.id;
        activeTargetToken = token;
        if (isNewTarget) {
          selectedMapIndex = 0;
          playUiSound(SOUND_KINDS.CLICK);
        }
        renderXcomOverlay(state, { freshLock: isNewTarget });
      } else if (!targeted && activeTargetToken?.id === token?.id) {
        const remaining = Array.from(globalThis.game?.user?.targets || []).filter(
          (t) => t && t.id !== token?.id && isTokenEligibleTarget(t)
        );
        if (remaining.length > 0) {
          const nextTarget = remaining[remaining.length - 1];
          const isNewTarget = nextTarget.id !== activeTargetToken?.id;
          activeTargetToken = nextTarget;
          if (isNewTarget) selectedMapIndex = 0;
          renderXcomOverlay(state, { freshLock: isNewTarget });
        } else {
          dismissXcomOverlay();
        }
      }
    });

    registerHook("controlToken", () => {
      if (activeTargetToken) renderXcomOverlay(getUiState(), { freshLock: false });
    });

    registerHook("canvasPan", () => {
      if (activeTargetToken) updateOverlayGeometry();
    });

    registerHook("refreshToken", (token) => {
      if (!activeTargetToken || !token) return;
      if (token.id === activeTargetToken.id || token.id === activeAttackerToken?.id) {
        updateOverlayGeometry();
      }
    });

    registerHook("updateToken", (doc) => {
      if (!activeTargetToken || !doc) return;
      if (doc.id === activeTargetToken.id || doc.id === activeAttackerToken?.id) {
        renderXcomOverlay(getUiState(), { freshLock: false });
      }
    });

    registerHook("updateActor", (actor) => {
      if (!activeTargetToken || !actor) return;
      if (actor.id === activeTargetToken.actor?.id || actor.id === activeAttackerToken?.actor?.id) {
        renderXcomOverlay(getUiState(), { freshLock: false });
      }
    });

    registerHook("createItem", handleEmbeddedItemMutation);
    registerHook("updateItem", handleEmbeddedItemMutation);
    registerHook("deleteItem", handleEmbeddedItemMutation);

    registerHook("deleteToken", (doc) => {
      if (!activeTargetToken || !doc) return;
      if (doc.id === activeTargetToken.id) {
        dismissXcomOverlay();
      } else if (doc.id === activeAttackerToken?.id) {
        activeAttackerToken = null;
        renderXcomOverlay(getUiState(), { freshLock: false });
      }
    });

    registerHook("collapseSidebar", () => {
      if (activeTargetToken) updateOverlayGeometry();
    });

    registerHook("canvasTearDown", () => {
      dismissXcomOverlay({ silent: true });
    });
  }

  resizeHandler = () => {
    if (activeTargetToken) updateOverlayGeometry();
  };
  globalThis.window?.addEventListener?.("resize", resizeHandler);

  keydownHandler = (ev) => {
    if (ev.key !== "Escape" || !activeTargetToken) return;
    const tag = String(ev.target?.tagName || "").toLowerCase();
    if (tag === "input" || tag === "textarea" || ev.target?.isContentEditable) return;
    dismissXcomOverlay();
  };
  globalThis.document?.addEventListener?.("keydown", keydownHandler);
}

export function getXcomTargetStats() {
  return {
    installed,
    active: Boolean(overlayEl && !overlayEl.hidden && activeTargetToken),
    targetId: activeTargetToken?.id || null,
    attackerId: activeAttackerToken?.id || null,
    actionCount: lastActions.length,
    selectedMapIndex,
    svgRebuildCount,
    geometryUpdateCount,
    cardRenderCount,
    isLockAnimating: Boolean(overlayEl?.classList?.contains?.("is-locked"))
  };
}

export function resetXcomTargetStateForTests() {
  dismissXcomOverlay({ silent: true });
  const H = globalThis.Hooks;
  if (H?.off) {
    for (const { eventName, fn } of registeredHooks) {
      H.off(eventName, fn);
    }
  }
  registeredHooks = [];

  if (resizeHandler) {
    globalThis.window?.removeEventListener?.("resize", resizeHandler);
    resizeHandler = null;
  }
  if (keydownHandler) {
    globalThis.document?.removeEventListener?.("keydown", keydownHandler);
    keydownHandler = null;
  }

  if (overlayEl && typeof overlayEl.remove === "function") {
    overlayEl.remove();
  }
  overlayEl = null;
  svgEl = null;
  svgNodes = null;
  cardEl = null;
  installed = false;
  svgRebuildCount = 0;
  geometryUpdateCount = 0;
  cardRenderCount = 0;
}
