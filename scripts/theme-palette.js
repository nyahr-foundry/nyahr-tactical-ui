/**
 * NYAHR Tactical UI — Shared Ecosystem Theme Palette & Subsystem Color Registry
 *
 * Pure ES module with zero Foundry/DOM dependencies.
 * Provides structured hex/rgba/numeric color tables for:
 * 1. All 6 original dark tactical color presets
 * 2. All 15 NYAHR ecosystem subsystem telemetry colors
 */

import { ACCENT_PRESETS, DEFAULT_THEME } from "./constants.js";

function hexToInt(hex) {
  const clean = String(hex || "").replace(/^#/, "");
  return /^[0-9a-fA-F]{6}$/.test(clean) ? parseInt(clean, 16) : 0x38bdf8;
}

function freezePalette(entry) {
  return Object.freeze({
    ...entry,
    isLight: false,
    accentInt: hexToInt(entry.accent),
    accentBrightInt: hexToInt(entry.accentBright),
    brassInt: hexToInt(entry.brass),
    bgVoidInt: hexToInt(entry.bgVoid),
    bgChassisInt: hexToInt(entry.bgChassis),
    emeraldInt: hexToInt(entry.emerald),
    crimsonInt: hexToInt(entry.crimson),
    violetInt: hexToInt(entry.violet)
  });
}

export const THEME_PALETTES = Object.freeze({
  [ACCENT_PRESETS.ARKENSTAR]: freezePalette({
    id: ACCENT_PRESETS.ARKENSTAR,
    tone: "tactical-holo",
    isLight: false,
    bgVoid: "#070b11",
    bgDeep: "#0b1017",
    bgChassis: "#0f151f",
    bgPanel: "#131b26",
    bgElevated: "#182230",
    bgHover: "#1f2b3d",
    bgInput: "#090e15",
    bgGlass: "rgba(10, 15, 23, 0.90)",
    borderSubtle: "#1c2635",
    border: "#27364a",
    borderStrong: "#394e6a",
    inkBright: "#f3f7fc",
    inkPrimary: "#e4ecf6",
    inkSecondary: "#9fb0c5",
    inkMuted: "#697b92",
    accent: "#38bdf8",
    accentBright: "#7dd3fc",
    accentDim: "rgba(56, 189, 248, 0.14)",
    accentBorder: "rgba(56, 189, 248, 0.48)",
    accentGlow: "rgba(56, 189, 248, 0.28)",
    brass: "#e0a43b",
    brassBright: "#f2c56b",
    emerald: "#34d399",
    crimson: "#ef4444",
    violet: "#a78bfa"
  }),
  [ACCENT_PRESETS.FIELD_OLIVE]: freezePalette({
    id: ACCENT_PRESETS.FIELD_OLIVE,
    tone: "military-field",
    isLight: false,
    bgVoid: "#0a0c0e",
    bgDeep: "#0f1316",
    bgChassis: "#13171b",
    bgPanel: "#181d22",
    bgElevated: "#1f262d",
    bgHover: "#28313a",
    bgInput: "#0c0f12",
    bgGlass: "rgba(13, 17, 20, 0.92)",
    borderSubtle: "#232a31",
    border: "#303942",
    borderStrong: "#46535f",
    inkBright: "#f2f5f2",
    inkPrimary: "#e1e8e2",
    inkSecondary: "#9caea1",
    inkMuted: "#6c7c71",
    accent: "#4ca969",
    accentBright: "#6ee794",
    accentDim: "rgba(76, 169, 105, 0.15)",
    accentBorder: "rgba(76, 169, 105, 0.50)",
    accentGlow: "rgba(76, 169, 105, 0.28)",
    brass: "#d49a3a",
    brassBright: "#ecc06f",
    emerald: "#34d399",
    crimson: "#ef4444",
    violet: "#a78bfa"
  }),
  [ACCENT_PRESETS.CRIMSON_OPS]: freezePalette({
    id: ACCENT_PRESETS.CRIMSON_OPS,
    tone: "breach-alert",
    isLight: false,
    bgVoid: "#0a090d",
    bgDeep: "#100f15",
    bgChassis: "#15141c",
    bgPanel: "#1b1923",
    bgElevated: "#23202d",
    bgHover: "#2d293a",
    bgInput: "#0d0c11",
    bgGlass: "rgba(14, 13, 20, 0.92)",
    borderSubtle: "#272333",
    border: "#362f45",
    borderStrong: "#4f4463",
    inkBright: "#f7f4f9",
    inkPrimary: "#eae4ef",
    inkSecondary: "#aba1b8",
    inkMuted: "#746b82",
    accent: "#e05252",
    accentBright: "#fb7185",
    accentDim: "rgba(224, 82, 82, 0.16)",
    accentBorder: "rgba(224, 82, 82, 0.52)",
    accentGlow: "rgba(224, 82, 82, 0.30)",
    brass: "#e5a93c",
    brassBright: "#f4c872",
    emerald: "#34d399",
    crimson: "#ef4444",
    violet: "#a78bfa"
  }),
  [ACCENT_PRESETS.CYBER_NETRUNNER]: freezePalette({
    id: ACCENT_PRESETS.CYBER_NETRUNNER,
    tone: "neon-netrunner",
    isLight: false,
    bgVoid: "#05070e",
    bgDeep: "#080b14",
    bgChassis: "#0b0e17",
    bgPanel: "#101524",
    bgElevated: "#161d31",
    bgHover: "#1e2742",
    bgInput: "#070a12",
    bgGlass: "rgba(8, 11, 22, 0.92)",
    borderSubtle: "#192238",
    border: "#223252",
    borderStrong: "#2f4a75",
    inkBright: "#eefaff",
    inkPrimary: "#dcf2fa",
    inkSecondary: "#8eb2cc",
    inkMuted: "#5c7a94",
    accent: "#00f0ff",
    accentBright: "#7df9ff",
    accentDim: "rgba(0, 240, 255, 0.14)",
    accentBorder: "rgba(0, 240, 255, 0.52)",
    accentGlow: "rgba(0, 240, 255, 0.30)",
    brass: "#ff2a6d",
    brassBright: "#ff6b9d",
    emerald: "#05ffa1",
    crimson: "#ff2a6d",
    violet: "#b967ff"
  }),
  [ACCENT_PRESETS.BASTION_ABYSS]: freezePalette({
    id: ACCENT_PRESETS.BASTION_ABYSS,
    tone: "dark-fantasy",
    isLight: false,
    bgVoid: "#08070a",
    bgDeep: "#0e0c10",
    bgChassis: "#121014",
    bgPanel: "#18151b",
    bgElevated: "#211c24",
    bgHover: "#2b2430",
    bgInput: "#0b090d",
    bgGlass: "rgba(14, 11, 16, 0.93)",
    borderSubtle: "#252028",
    border: "#362d38",
    borderStrong: "#52434f",
    inkBright: "#f8f3eb",
    inkPrimary: "#ebe2d4",
    inkSecondary: "#b2a493",
    inkMuted: "#7d7064",
    accent: "#d8a348",
    accentBright: "#f3cb7d",
    accentDim: "rgba(216, 163, 72, 0.16)",
    accentBorder: "rgba(216, 163, 72, 0.52)",
    accentGlow: "rgba(216, 163, 72, 0.30)",
    brass: "#c83745",
    brassBright: "#ef6673",
    emerald: "#4ca97a",
    crimson: "#dc2626",
    violet: "#a77bfa"
  }),
  [ACCENT_PRESETS.ARCANE_ASTRAL]: freezePalette({
    id: ACCENT_PRESETS.ARCANE_ASTRAL,
    tone: "arcane-astral",
    isLight: false,
    bgVoid: "#080610",
    bgDeep: "#0d0a18",
    bgChassis: "#110e1b",
    bgPanel: "#171326",
    bgElevated: "#201a34",
    bgHover: "#2a2245",
    bgInput: "#0a0814",
    bgGlass: "rgba(13, 10, 24, 0.92)",
    borderSubtle: "#241d3a",
    border: "#342a52",
    borderStrong: "#4e3f78",
    inkBright: "#f6f2ff",
    inkPrimary: "#e8e0fa",
    inkSecondary: "#ab9ec9",
    inkMuted: "#776b94",
    accent: "#a855f7",
    accentBright: "#d8b4fe",
    accentDim: "rgba(168, 85, 247, 0.16)",
    accentBorder: "rgba(168, 85, 247, 0.52)",
    accentGlow: "rgba(168, 85, 247, 0.32)",
    brass: "#fbbf24",
    brassBright: "#fde68a",
    emerald: "#34d399",
    crimson: "#f43f5e",
    violet: "#c084fc"
  })
});

/**
 * Canonical NYAHR Ecosystem 15-family subsystem color registry.
 * Shared across Command Deck left ticks, nyahr-hub module cards, and holo overlays.
 */
export const SUBSYSTEM_COLORS = Object.freeze({
  hub: Object.freeze({ id: "hub", label: "Module Hub", color: "#e2e8f0", prefixes: ["nyahr-hub-", "nyahr-ui-"] }),
  holoMap: Object.freeze({ id: "holoMap", label: "Holo Map & Sandtable", color: "#22d3ee", prefixes: ["nyahr-holo-"] }),
  economy: Object.freeze({ id: "economy", label: "Market & Armory", color: "#e0a43b", prefixes: ["nyahr-mkt-", "nyahr-armory-", "nyahr-inv-"] }),
  loot: Object.freeze({ id: "loot", label: "Loot Containers", color: "#f59e0b", prefixes: ["nyahr-loot-"] }),
  survival: Object.freeze({ id: "survival", label: "Survival & Rations", color: "#fbbf24", prefixes: ["nyahr-rations-", "nyahr-survival-"] }),
  trauma: Object.freeze({ id: "trauma", label: "Tactical Trauma & Med", color: "#ef4444", prefixes: ["nyahr-trauma-", "nyahr-med-"] }),
  shields: Object.freeze({ id: "shields", label: "Energy Shields", color: "#38bdf8", prefixes: ["nyahr-shields-"] }),
  arcane: Object.freeze({ id: "arcane", label: "Arcane & Spell Walls", color: "#a78bfa", prefixes: ["nyahr-spell-walls-", "nyahr-arcane-", "nyahr-focus-"] }),
  stratagems: Object.freeze({ id: "stratagems", label: "Stratagems & Fire Support", color: "#f87171", prefixes: ["nyahr-stratagems-"] }),
  gearCrew: Object.freeze({ id: "gearCrew", label: "Tactical Gear & Crew Weapons", color: "#fb923c", prefixes: ["nyahr-gear-", "nyahr-crew-"] }),
  terrain: Object.freeze({ id: "terrain", label: "Tactical Terrain", color: "#34d399", prefixes: ["nyahr-terrain-"] }),
  rtsAuto: Object.freeze({ id: "rtsAuto", label: "RTS Commander & Auto-Resolve", color: "#84cc16", prefixes: ["nyahr-rts-", "nyahr-auto-resolve-"] }),
  combatAi: Object.freeze({ id: "combatAi", label: "Tactical AI & Cluster Initiative", color: "#60a5fa", prefixes: ["nyahr-ai-", "nyahr-tactical-ai-", "clusterInitiative"] }),
  netrunnerPatrol: Object.freeze({ id: "netrunnerPatrol", label: "Netrunner & Tactical Patrol", color: "#00f0ff", prefixes: ["nyahr-netrunner-", "nyahr-hack-", "nyahr-patrol-"] }),
  conditionFx: Object.freeze({ id: "conditionFx", label: "Condition FX", color: "#e879f9", prefixes: ["nyahr-cond-", "nyahr-condition-"] })
});

export function getPaletteById(accentId) {
  return THEME_PALETTES[accentId] || THEME_PALETTES[DEFAULT_THEME];
}

export function getSubsystemColorRegistry() {
  return SUBSYSTEM_COLORS;
}
