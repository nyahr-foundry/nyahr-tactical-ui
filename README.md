# NYAHR Tactical UI

A zero-dependency, zero-idle dark tactical UI overhaul and modular HUD suite for **Foundry VTT v14** (compatible with v13), designed for **Pathfinder 2e (PF2e 8.0+)** and **Starfinder 2e (SF2e)**.

## Features

- **6 Original Dark Tactical Themes**: Live theme switching without reload, complete with high-contrast PF2e damage type tokens, ApplicationV2 chrome, Character/NPC/Party/Item/Journal sheet overhauls, and Compendium Browser styling.
- **Tactical Target Lock & Hit-Odds Overlay (`T`)**: Reusable SVG reticle + leader callout showing executable strikes and attack spells vs AC, MAP selector (1st/2nd/3rd), range increments, concealment flat checks, and GM-configurable fuzzy privacy intervals with anti-reverse-engineering jitter.
- **Built-in Tactical HUD Widgets** (auto-yielding when `pf2e-hud` owns the same feature):
  - **World Clock Pill**: Draggable PF2e calendar & time readout with GM quick-step and time-of-day jumps (respects client locale cleanly).
  - **Hover Token Distance & Health Status**: 5-10-5 grid feet + elevation delta and 6-tier semantic health labels without leaking exact enemy HP.
  - **Character Sheet Skill Proficiencies Budget Counter**: Points-based skill accounting (auto-yields to `pf2e-dual-class-items`).
- **Multi-Layer Raid Boss Bar HUD**: Slanted portrait medallion with drag/zoom alignment, multi-layer HP counter (`xN`), delayed damage ghost trail, ATG charge pips/bar with auto-charge rules, optional stagger bar, and permission-safe status strip.
- **Progress Clocks & Counters Drawer**: Collapsed-by-default Chat header drawer supporting Points, Trackers, and SVG Pie Clocks (or docking `global-progress-clocks` when active).
- **Left-Flank Live Chat Popout & Auto-Hide Edge Chrome**: Transient chat cards next to the sidebar and proximity-revealed screen-edge panels (pin/unpin anytime with `Alt+U`).
- **Left Scene Controls Command Deck**: Consolidates compatible NYAHR toolbar buttons into one organized layer (yields cleanly to `nyahr-hub` when active).
- **Low-Latency WebAudio SFX Engine**: Gesture-unlocked OGG sound cues with per-kind cooldowns, voice capping, and Foundry interface volume integration.
- **Zero-Dependency Grouped Settings Panel**: Keeps Foundry's native settings uncluttered (3 core settings + 1 menu button) with a full 5-tab ApplicationV2 settings window (or seamlessly uses `nyahr-hub`'s shared panel when installed).

## Dark Tactical Themes

| Preset ID | Name | Primary Accent | Secondary Accent | Style |
| --- | --- | --- | --- | --- |
| `arkenstar` | Dark Blue (Default) | `#38bdf8` | `#e0a43b` | Gunmetal & holographic cyan |
| `field-olive` | Field Olive | `#4ca969` | `#d49a3a` | Tactical slate & field olive |
| `crimson-ops` | Crimson Ops | `#e05252` | `#e5a93c` | Obsidian & breach crimson |
| `cyber-netrunner` | Cyber Cyan | `#00f0ff` | `#ff2a6d` | Deep navy & neon cyan |
| `bastion-abyss` | Amber Forge | `#d8a348` | `#c83745` | Dark charcoal & aged amber |
| `arcane-astral` | Arcane Violet | `#a855f7` | `#fbbf24` | Deep indigo & astral violet |

Unrecognized saved theme values automatically fall back to `arkenstar` without error.

## Installation

1. Open Foundry VTT and navigate to **Add-on Modules** -> **Install Module**.
2. Paste the Manifest URL below into the **Manifest URL** field and click **Install**:

```text
https://github.com/nyahr-foundry/nyahr-tactical-ui/releases/latest/download/module.json
```

3. Enable **NYAHR Tactical UI** inside your PF2e or SF2e world.

## Compatibility

- **Foundry VTT**: Minimum `v13`, Verified `14.371`, Maximum `v14`
- **Game Systems**: `pf2e` (`8.0.0+`, verified `8.7.2`), `sf2e` (`0.1.0+`)
- **Zero Hard Dependencies**: Works 100% standalone; soft-integrates with `nyahr-hub`, `pf2e-hud`, `pf2e-dual-class-items`, `global-progress-clocks`, and `nyahr-effects-halo`.

## Public API & Hooks

Access the runtime API via `game.modules.get("nyahr-tactical-ui").api` or `globalThis.NYAHR_TACTICAL_UI`:

- `getState()`, `getThemePalette()`, `getAvailablePalettes()`, `getSubsystemColors()`
- `openControlRoom(tabId?)`, `refreshTheme()`, `playSound(kind)`
- `tacticalHud`: `syncAll()`, `dismissXcom()`, `setClocksDrawerCollapsed()`, `clearChatPopout()`, `openBossConfigDialog()`, `addControlledTokenAsBoss()`, `mutateBossBarEntry()`, `toggleAutoHidePinned()`, `tallySkillProficiencies()`
- `mcp.healthCheck()`: Diagnostics snapshot (`activeTickers: 0`, `webglContexts: 0`)
- **Hook**: `nyahrUi.themeChanged(palette)`

## License

Licensed under the [MIT License](LICENSE).
