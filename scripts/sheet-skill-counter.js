/**
 * NYAHR Tactical UI — Built-In PF2e/SF2e Character Sheet Skill Proficiencies Budget Counter
 *
 * Points-based skill proficiency accounting model adapted from MIT-licensed
 * `pf2e-dual-class-items` (Copyright (c) 2026 Bryan H), redesigned as a
 * standalone single-class-ready dark tactical sheet
 * component that automatically yields/disables whenever `pf2e-dual-class-items`
 * is active in the world.
 *
 * Pure ES module with zero timers, zero WebGL, and zero side effects on import.
 */

import { getUiState } from "./settings.js";

export const SKILL_COUNTER_PANEL_CLASS = "nyahr-skill-budget";
export const EXTERNAL_DUAL_CLASS_MODULE_IDS = Object.freeze(["pf2e-dual-class-items"]);

const MASTER_LEVEL = 7;
const LEGENDARY_LEVEL = 15;

/**
 * PF2e feats and class features granting additional skill increases without rule elements.
 */
export const EXTRA_SKILL_INCREASE_FEATS = Object.freeze({
  "additional-lore": Object.freeze([3, 7, 15]),
  "stylish-tricks": Object.freeze([3, 7, 15]),
  "thaumaturgic-expertise": Object.freeze([9]),
  "thaumaturgic-mastery": Object.freeze([17])
});

let installed = false;
let lastRenderCount = 0;

function t(key, fallback, data = null) {
  try {
    const i18n = globalThis.game?.i18n;
    if (i18n?.has?.(key)) {
      return data ? i18n.format(key, data) : i18n.localize(key);
    }
  } catch {
    /* ignore localization lookup failure */
  }
  if (!data) return fallback;
  return String(fallback).replace(/\{(\w+)\}/g, (_m, k) => (data[k] !== undefined ? String(data[k]) : `{${k}}`));
}

function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function sluggifyFallback(name) {
  const fn = globalThis.game?.pf2e?.system?.sluggify || globalThis.game?.sf2e?.system?.sluggify;
  if (typeof fn === "function") return fn(String(name || ""));
  return String(name || "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
}

function resolveCoreSkillsMap(configObj = globalThis.CONFIG) {
  return configObj?.PF2E?.skills || configObj?.SF2E?.skills || {};
}

function resolveRankLabel(rank, configObj = globalThis.CONFIG) {
  const levels = configObj?.PF2E?.proficiencyLevels || configObj?.SF2E?.proficiencyLevels;
  const key = levels?.[rank];
  if (key) {
    try {
      const i18n = globalThis.game?.i18n;
      if (i18n?.has?.(key)) return i18n.localize(key);
    } catch {
      /* fallback below */
    }
  }
  const fallbackNames = {
    0: t("NYAHR_UI.SkillCounter.Rank0", "Untrained"),
    1: t("NYAHR_UI.SkillCounter.Rank1", "Trained"),
    2: t("NYAHR_UI.SkillCounter.Rank2", "Expert"),
    3: t("NYAHR_UI.SkillCounter.Rank3", "Master"),
    4: t("NYAHR_UI.SkillCounter.Rank4", "Legendary")
  };
  return fallbackNames[rank] ?? String(rank);
}

function resolveSkillLabel(slug, coreSkillsMap) {
  const key = coreSkillsMap?.[slug]?.label;
  if (key) {
    try {
      const i18n = globalThis.game?.i18n;
      if (i18n?.has?.(key)) return i18n.localize(key);
    } catch {
      /* fallback below */
    }
    return String(key);
  }
  return String(slug);
}

/**
 * Detect whether a known external Dual-Class module (`pf2e-dual-class-items`) is active.
 * When active, this built-in counter yields cleanly and turns itself off.
 */
export function isDualClassModActive(gameObj = globalThis.game) {
  const modules = gameObj?.modules;
  if (!modules?.get) return false;
  for (const modId of EXTERNAL_DUAL_CLASS_MODULE_IDS) {
    if (modules.get(modId)?.active === true) return true;
  }
  return false;
}

/**
 * Determine whether the built-in Skill Proficiencies Counter should render.
 */
export function shouldRenderSkillCounter(state = getUiState(), gameObj = globalThis.game) {
  if (!state?.enabled) return false;
  if (state.sheetSkillCounterEnabled === false) return false;
  if (isDualClassModActive(gameObj)) return false;
  return true;
}

/**
 * Collect class items on the character (works natively for single-class PCs
 * and safely handles multiple class items if present).
 */
export function getCountedClasses(actor) {
  if (!actor || actor.type !== "character") return [];
  const list = Array.isArray(actor.itemTypes?.class)
    ? actor.itemTypes.class.filter(Boolean)
    : [];
  if (list.length > 0) return list;
  return actor.class ? [actor.class] : [];
}

/**
 * Scan ActiveEffectLike rule elements on actor items that grant core skill ranks.
 */
export function extractGrantedByRules(actor, coreSkillsMap = resolveCoreSkillsMap()) {
  const granted = [];
  const items = actor?.items ? Array.from(actor.items) : [];
  const skillPath = /^system\.skills\.(.+)\.rank$/;
  const selectionFlag = /rulesSelections\.([A-Za-z0-9_.]+)\}?$/;
  const wholePathFlag = /^\{item\|flags\.[A-Za-z0-9_.]*rulesSelections\.([A-Za-z0-9_.]+)\}$/;

  const resolveFlag = (item, dotted) => {
    let cur = item?.flags?.pf2e?.rulesSelections ?? item?.flags?.sf2e?.rulesSelections;
    for (const part of dotted.split(".")) cur = cur?.[part];
    return typeof cur === "string" ? cur : null;
  };

  const conferredRank = (rule) => {
    const raw = rule?.value;
    if (typeof raw === "number" && Number.isFinite(raw)) return raw;
    try {
      if (typeof rule?.resolveValue === "function") {
        const resolved = Number(rule.resolveValue(raw));
        if (Number.isFinite(resolved)) return resolved;
      }
    } catch {
      /* ignore unresolvable expression */
    }
    const flat = Number(raw);
    return Number.isFinite(flat) ? flat : 1;
  };

  for (const item of items) {
    const rules = Array.isArray(item?.rules) && item.rules.length
      ? item.rules
      : Array.isArray(item?.system?.rules)
        ? item.system.rules
        : [];
    for (const rule of rules) {
      if (rule?.key !== "ActiveEffectLike" || typeof rule.path !== "string") continue;

      let path = rule.path;
      if (path.startsWith("{")) {
        const flag = wholePathFlag.exec(path);
        const resolved = flag ? resolveFlag(item, flag[1]) : null;
        if (!resolved) continue;
        path = resolved;
      }

      const match = skillPath.exec(path);
      if (!match) continue;

      let slug = match[1];
      if (slug.startsWith("{")) {
        const flag = selectionFlag.exec(slug);
        slug = flag ? resolveFlag(item, flag[1]) : null;
      }

      if (typeof slug !== "string" || !(slug in coreSkillsMap)) continue;
      granted.push({
        skill: slug,
        source: item?.name || slug,
        rank: Math.max(1, Math.floor(conferredRank(rule)))
      });
    }
  }
  return granted;
}

/**
 * Fold granted skill sources into rank-points:
 * - First grant to a skill pays its full conferred rank.
 * - A higher upgrade grant adds +1 point for the step above prior grant.
 * - A duplicate rank-1 training redirects into a free trained pick (+1 point, redirected +1).
 */
export function foldSkillGrants(grants = []) {
  const perSkill = new Map();
  let points = 0;
  let redirected = 0;

  const sorted = [...grants].sort((a, b) => (a.rank ?? 1) - (b.rank ?? 1));
  for (const grant of sorted) {
    const rank = Math.max(1, Number(grant.rank) || 1);
    const held = perSkill.get(grant.skill) ?? 0;
    if (held === 0) {
      points += rank;
      perSkill.set(grant.skill, rank);
    } else if (rank > held) {
      points += 1;
      perSkill.set(grant.skill, rank);
    } else if (rank === 1) {
      points += 1;
      redirected += 1;
    }
  }

  return { points, redirected, perSkill };
}

/**
 * Collect character Lore skills.
 */
export function extractLoreSkills(actor) {
  const skills = actor?.system?.skills ?? {};
  return Object.entries(skills)
    .filter(([, skill]) => Boolean(skill?.lore))
    .map(([slug, skill]) => ({
      slug,
      label: skill?.label || slug,
      rank: Math.max(0, Number(skill?.rank) || 0)
    }))
    .sort((a, b) => String(a.label).localeCompare(String(b.label)));
}

/**
 * Collect extra skill increases from known feats/features at or below character level.
 */
export function extractExtraSkillIncreases(actor) {
  const found = [];
  const level = Math.max(0, Number(actor?.level ?? actor?.system?.details?.level?.value) || 0);
  const feats = Array.isArray(actor?.itemTypes?.feat)
    ? actor.itemTypes.feat
    : Array.from(actor?.items ?? []).filter((i) => i?.type === "feat");

  for (const item of feats) {
    const slug = item?.slug || sluggifyFallback(item?.name);
    const levels = EXTRA_SKILL_INCREASE_FEATS[slug];
    if (!levels) continue;
    const count = levels.filter((lvl) => lvl <= level).length;
    if (count > 0) found.push({ source: item.name || slug, slug, count });
  }
  return found;
}

/**
 * Detect core or Lore skills whose proficiency rank exceeds the character's level cap.
 */
export function computeRankCapViolations(actor, coreSkills, increaseLevels, lores, configObj = globalThis.CONFIG) {
  const level = Math.max(0, Number(actor?.level ?? actor?.system?.details?.level?.value) || 0);
  const coreSkillsMap = resolveCoreSkillsMap(configObj);
  const expertFrom = increaseLevels.length ? increaseLevels[0] : Infinity;
  const needed = { 2: expertFrom, 3: MASTER_LEVEL, 4: LEGENDARY_LEVEL };

  const checked = [
    ...coreSkills.map((slug) => ({
      slug,
      label: resolveSkillLabel(slug, coreSkillsMap),
      rank: Math.max(0, Number(actor?.system?.skills?.[slug]?.rank) || 0)
    })),
    ...lores.map((lore) => ({
      slug: lore.slug,
      label: lore.label,
      rank: lore.rank
    }))
  ];

  const violations = [];
  for (const entry of checked) {
    const needs = needed[entry.rank];
    if (needs !== undefined && level < needs) {
      violations.push({
        slug: entry.slug,
        label: entry.label,
        rank: entry.rank,
        rankLabel: resolveRankLabel(entry.rank, configObj),
        needs
      });
    }
  }
  return violations;
}

/**
 * Pure points-model tally of a character's skill proficiencies.
 * Works natively on single-class characters (and multi-class if present).
 */
export function tallySkillProficiencies(actor, { configObj = globalThis.CONFIG } = {}) {
  const classes = getCountedClasses(actor);
  const coreSkillsMap = resolveCoreSkillsMap(configObj);
  const coreSkills = Object.keys(coreSkillsMap);
  const level = Math.max(0, Number(actor?.level ?? actor?.system?.details?.level?.value) || 0);

  const automatic = classes.flatMap((c) => {
    const vals = c?.system?.trainedSkills?.value;
    return Array.isArray(vals) ? vals : [];
  });
  const additional = classes.reduce((max, c) => {
    const val = Number(c?.system?.trainedSkills?.additional) || 0;
    return val > max ? val : max;
  }, 0);

  const intMod = Number(actor?.system?.abilities?.int?.mod) || 0;
  const free = Math.max(0, additional + intMod);

  const bgVals = actor?.background?.system?.trainedSkills?.value;
  const background = Array.isArray(bgVals) ? bgVals : [];
  const grantedRules = extractGrantedByRules(actor, coreSkillsMap);

  const grants = [
    ...automatic.map((skill) => ({ skill, rank: 1 })),
    ...background.map((skill) => ({ skill, rank: 1 })),
    ...grantedRules.map((g) => ({ skill: g.skill, rank: g.rank }))
  ];
  const folded = foldSkillGrants(grants);
  const expected = folded.points + free;

  const actual = coreSkills.filter((slug) => (Number(actor?.system?.skills?.[slug]?.rank) || 0) >= 1).length;
  const lores = extractLoreSkills(actor);
  const loreSpent = lores.reduce((sum, lore) => sum + Math.max(0, lore.rank - 1), 0);
  const spent = coreSkills.reduce(
    (sum, slug) => sum + Math.max(0, Number(actor?.system?.skills?.[slug]?.rank) || 0),
    0
  ) + loreSpent;

  const increaseLevels = [
    ...new Set(
      classes.flatMap((c) => {
        const lvls = c?.system?.skillIncreaseLevels?.value;
        return Array.isArray(lvls) ? lvls : [];
      })
    )
  ].sort((a, b) => a - b);
  const increases = increaseLevels.filter((lvl) => lvl <= level).length;

  const extras = extractExtraSkillIncreases(actor);
  const extraCount = extras.reduce((sum, e) => sum + e.count, 0);
  const budget = expected + increases + extraCount;
  const unspent = budget - spent;

  const coveredSet = new Set([...automatic, ...background, ...grantedRules.map((g) => g.skill)]);
  const everySkillGranted = coreSkills.length > 0 && coreSkills.every((slug) => coveredSet.has(slug));
  const caps = computeRankCapViolations(actor, coreSkills, increaseLevels, lores, configObj);

  const state = everySkillGranted
    ? "all-trained"
    : unspent < 0
      ? "over"
      : unspent > 0
        ? "unspent"
        : "ok";

  const granted = [...folded.perSkill.entries()]
    .map(([skill, points]) => ({
      skill,
      label: resolveSkillLabel(skill, coreSkillsMap),
      points
    }))
    .sort((a, b) => a.label.localeCompare(b.label));

  return {
    classes: classes.map((c) => c?.name || ""),
    automatic,
    background,
    granted,
    grantPoints: folded.points,
    directGrantPoints: folded.points - folded.redirected,
    redirected: folded.redirected,
    additional,
    intMod,
    free,
    expected,
    actual,
    spent,
    increases,
    extras,
    extraCount,
    budget,
    unspent,
    lores,
    loreSpent,
    caps,
    coreCount: coreSkills.length,
    everySkillGranted,
    state
  };
}

/**
 * Build compact, dual-mode DOM card for the Character Sheet Proficiencies tab.
 */
export function buildSkillCounterElement(tally, doc = globalThis.document) {
  const card = doc.createElement("section");
  card.className = SKILL_COUNTER_PANEL_CLASS;
  card.dataset.state = tally.state;

  // 1. Header row: Title + numeric count + status badge
  const head = doc.createElement("div");
  head.className = "nyahr-skill-budget__head";

  const titleWrap = doc.createElement("div");
  titleWrap.className = "nyahr-skill-budget__title-wrap";
  const icon = doc.createElement("i");
  icon.className = "fa-solid fa-graduation-cap nyahr-skill-budget__icon";
  icon.setAttribute("aria-hidden", "true");
  const title = doc.createElement("span");
  title.className = "nyahr-skill-budget__title";
  title.textContent = t("NYAHR_UI.SkillCounter.Header", "Skill Proficiencies Budget");
  titleWrap.append(icon, title);

  const metrics = doc.createElement("div");
  metrics.className = "nyahr-skill-budget__metrics";

  const ratioEl = doc.createElement("span");
  ratioEl.className = "nyahr-skill-budget__ratio";
  if (tally.everySkillGranted) {
    ratioEl.innerHTML = t(
      "NYAHR_UI.SkillCounter.AllTrainedRatio",
      "<strong>{actual}</strong> / {total} core skills trained",
      { actual: tally.actual, total: tally.coreCount }
    );
  } else {
    ratioEl.innerHTML = t(
      "NYAHR_UI.SkillCounter.PointsRatio",
      "<strong>{spent}</strong> / {budget} pts spent",
      { spent: tally.spent, budget: tally.budget }
    );
  }

  const statusBadge = doc.createElement("span");
  statusBadge.className = `nyahr-skill-budget__badge nyahr-skill-budget__badge--${tally.state}`;
  if (tally.state === "all-trained") {
    statusBadge.textContent = t("NYAHR_UI.SkillCounter.BadgeAllTrained", "All Trained");
  } else if (tally.state === "over") {
    statusBadge.textContent = t("NYAHR_UI.SkillCounter.BadgeOver", "{count} Over Budget", { count: -tally.unspent });
  } else if (tally.state === "unspent") {
    statusBadge.textContent = t("NYAHR_UI.SkillCounter.BadgeUnspent", "{count} Unspent", { count: tally.unspent });
  } else {
    statusBadge.textContent = t("NYAHR_UI.SkillCounter.BadgeOk", "Balanced");
  }

  metrics.append(ratioEl, statusBadge);
  head.append(titleWrap, metrics);
  card.append(head);

  if (tally.everySkillGranted) {
    const why = doc.createElement("p");
    why.className = "nyahr-skill-budget__note";
    why.textContent = t(
      "NYAHR_UI.SkillCounter.AllTrainedWhy",
      "This build already trains every core skill, so class free picks are not tallied separately."
    );
    card.append(why);
    return card;
  }

  // 2. Slim progress bar
  const pct = tally.budget > 0 ? Math.min(100, Math.round((tally.spent / tally.budget) * 100)) : 100;
  const bar = doc.createElement("div");
  bar.className = "nyahr-skill-budget__bar";
  const fill = doc.createElement("div");
  fill.className = "nyahr-skill-budget__bar-fill";
  fill.style.width = `${pct}%`;
  bar.append(fill);
  card.append(bar);

  // 3. Over-cap alert (only if any skill exceeds level cap)
  if (tally.caps.length > 0) {
    const warn = doc.createElement("div");
    warn.className = "nyahr-skill-budget__alert";
    const listHtml = tally.caps
      .map((c) => t(
        "NYAHR_UI.SkillCounter.CapItem",
        "<strong>{skill}</strong> ({rank}, needs Lv.{level})",
        { skill: escapeHtml(c.label), rank: escapeHtml(c.rankLabel), level: c.needs }
      ))
      .join(", ");
    warn.innerHTML = `<i class="fa-solid fa-triangle-exclamation" aria-hidden="true"></i> <span>${t(
      "NYAHR_UI.SkillCounter.OverCapPrefix",
      "Above Level Cap: "
    )}${listHtml}</span>`;
    card.append(warn);
  }

  // 4. Compact breakdown chips
  const chips = doc.createElement("div");
  chips.className = "nyahr-skill-budget__chips";

  const addChip = (html, titleAttr = "") => {
    const chip = doc.createElement("span");
    chip.className = "nyahr-skill-budget__chip";
    chip.innerHTML = html;
    if (titleAttr) chip.title = titleAttr;
    chips.append(chip);
  };

  if (tally.granted.length > 0) {
    const skillText = tally.granted.map((g) => `${g.label} ${g.points}`).join(", ");
    addChip(
      t("NYAHR_UI.SkillCounter.ChipGranted", "Granted <strong>{count}</strong> ({list})", {
        count: tally.directGrantPoints,
        list: escapeHtml(skillText)
      })
    );
  }
  if (tally.redirected > 0) {
    addChip(
      t("NYAHR_UI.SkillCounter.ChipRedirected", "Redirected <strong>{count}</strong>", {
        count: tally.redirected
      }),
      t("NYAHR_UI.SkillCounter.RedirectedHint", "Duplicate trained grants automatically become free trained skill picks")
    );
  }
  const intText = tally.intMod >= 0 ? `+${tally.intMod}` : String(tally.intMod);
  addChip(
    t("NYAHR_UI.SkillCounter.ChipFree", "Free Picks <strong>{count}</strong> ({additional} + Int {int})", {
      count: tally.free,
      additional: tally.additional,
      int: intText
    })
  );
  addChip(
    t("NYAHR_UI.SkillCounter.ChipIncreases", "Skill Increases <strong>{count}</strong>", {
      count: tally.increases
    })
  );
  if (tally.extraCount > 0) {
    const extraList = tally.extras.map((e) => `${e.source} ${e.count}`).join(", ");
    addChip(
      t("NYAHR_UI.SkillCounter.ChipExtra", "Feat Increases <strong>{count}</strong> ({list})", {
        count: tally.extraCount,
        list: escapeHtml(extraList)
      })
    );
  }
  if (tally.lores.length > 0) {
    const loreList = tally.lores
      .map((l) => (l.rank > 1 ? `${l.label} (${resolveRankLabel(l.rank)})` : l.label))
      .join(", ");
    addChip(
      t("NYAHR_UI.SkillCounter.ChipLore", "Lores <strong>{count}</strong>: {list} (<strong>{spent}</strong> counted)", {
        count: tally.lores.length,
        list: escapeHtml(loreList),
        spent: tally.loreSpent
      })
    );
  }
  card.append(chips);

  // 5. Collapsible rules & Lore notes drawer (keeps sheet clean by default)
  const details = doc.createElement("details");
  details.className = "nyahr-skill-budget__details";
  const summary = doc.createElement("summary");
  summary.textContent = t("NYAHR_UI.SkillCounter.RulesSummary", "Scoring & Lore Notes");
  const ruleLine = doc.createElement("p");
  ruleLine.textContent = t(
    "NYAHR_UI.SkillCounter.HowCounted",
    "Trained 1 · Expert 2 · Master 3 · Legendary 4. Each granted source counts by conferred rank; each skill increase counts as 1."
  );
  details.append(summary, ruleLine);
  if (tally.lores.length > 0) {
    const loreNote = doc.createElement("p");
    loreNote.textContent = t(
      "NYAHR_UI.SkillCounter.LoreNote",
      "Trained Lore is not counted (may come from background, feat, or GM); ranks above Trained count as regular skill increases."
    );
    details.append(loreNote);
  }
  card.append(details);

  return card;
}

function resolveSheetRoot(htmlOrEl) {
  if (!htmlOrEl) return null;
  if (typeof globalThis.HTMLElement !== "undefined" && htmlOrEl instanceof globalThis.HTMLElement) {
    return htmlOrEl;
  }
  if (htmlOrEl[0] && typeof htmlOrEl[0].querySelector === "function") return htmlOrEl[0];
  if (typeof htmlOrEl.querySelector === "function") return htmlOrEl;
  return null;
}

function findProficienciesTab(root) {
  return root?.querySelector?.(
    'section[data-tab="proficiencies"], .tab[data-tab="proficiencies"]'
  ) || null;
}

/**
 * Render or remove the skill counter on a single Character Sheet DOM root.
 */
export function renderSkillCounterOnSheet(sheet, htmlOrEl, state = getUiState(), gameObj = globalThis.game) {
  const root = resolveSheetRoot(htmlOrEl) || resolveSheetRoot(sheet?.element);
  if (!root) return false;

  const existing = root.querySelector?.(`.${SKILL_COUNTER_PANEL_CLASS}`);
  const actor = sheet?.actor || sheet?.document;

  if (!shouldRenderSkillCounter(state, gameObj) || actor?.type !== "character") {
    existing?.remove?.();
    return false;
  }

  const classes = getCountedClasses(actor);
  if (classes.length === 0) {
    existing?.remove?.();
    return false;
  }

  const tab = findProficienciesTab(root);
  if (!tab) return false;

  // Never render alongside an already-mounted external dual-class counter element.
  if (tab.querySelector?.(".pf2edc-skill-count")) {
    existing?.remove?.();
    return false;
  }

  const tally = tallySkillProficiencies(actor);
  const card = buildSkillCounterElement(tally, root.ownerDocument || globalThis.document);
  if (existing) {
    existing.replaceWith(card);
  } else {
    tab.prepend(card);
  }
  lastRenderCount += 1;
  return true;
}

function collectOpenCharacterSheets() {
  const out = [];
  const seen = new Set();
  const add = (app) => {
    if (!app || seen.has(app)) return;
    const actor = app.actor || app.document;
    if (actor?.type !== "character") return;
    seen.add(app);
    out.push(app);
  };
  if (globalThis.ui?.windows) {
    for (const app of Object.values(globalThis.ui.windows)) add(app);
  }
  if (globalThis.foundry?.applications?.instances) {
    for (const app of globalThis.foundry.applications.instances.values()) add(app);
  }
  return out;
}

/**
 * Sync all currently open character sheets (mount when active, strip cleanly when disabled or yielded).
 */
export function syncSkillCounter(state = getUiState(), gameObj = globalThis.game) {
  const active = shouldRenderSkillCounter(state, gameObj);
  if (!active) {
    const doc = globalThis.document;
    if (doc?.querySelectorAll) {
      for (const el of doc.querySelectorAll(`.${SKILL_COUNTER_PANEL_CLASS}`)) {
        el.remove();
      }
    }
    return { active: false, updated: 0 };
  }

  let updated = 0;
  for (const sheet of collectOpenCharacterSheets()) {
    if (renderSkillCounterOnSheet(sheet, sheet.element, state, gameObj)) {
      updated += 1;
    }
  }
  return { active: true, updated };
}

/**
 * Register Character Sheet render hooks idempotently.
 */
export function installSkillCounter() {
  if (installed) return false;
  const H = globalThis.Hooks;
  if (!H?.on) return false;
  installed = true;

  const handler = (sheet, htmlOrEl) => {
    renderSkillCounterOnSheet(sheet, htmlOrEl);
  };
  H.on("renderCharacterSheetPF2e", handler);
  H.on("renderActorSheetPF2e", handler);

  syncSkillCounter(getUiState());
  return true;
}

export function getSkillCounterStats(state = getUiState(), gameObj = globalThis.game) {
  const dualClassModActive = isDualClassModActive(gameObj);
  const enabled = Boolean(state?.enabled && state.sheetSkillCounterEnabled !== false);
  const mountedCount = typeof globalThis.document?.querySelectorAll === "function"
    ? globalThis.document.querySelectorAll(`.${SKILL_COUNTER_PANEL_CLASS}`).length
    : 0;
  return {
    installed,
    enabled,
    dualClassModActive,
    yieldedToDualClass: enabled && dualClassModActive,
    mountedCount,
    renderCount: lastRenderCount
  };
}
