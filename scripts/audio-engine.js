/**
 * NYAHR Tactical UI — Low-Latency WebAudio OGG SFX Engine
 *
 * Design invariants:
 * - Lazy AudioContext creation after first real user gesture (zero Chromium autoplay warnings).
 * - Decodes local Ogg Vorbis buffers once and caches them in memory.
 * - Strict per-kind cooldown window + max voice cap prevents clipping on rapid UI bursts.
 * - Respects Foundry's core globalInterfaceVolume and client audio settings.
 */

import { SOUND_KINDS, SOUND_ASSETS } from "./constants.js";
import { getUiState } from "./settings.js";

const COOLDOWN_MS = Object.freeze({
  [SOUND_KINDS.CLICK]: 45,
  [SOUND_KINDS.TAB]: 75,
  [SOUND_KINDS.HOVER]: 65,
  [SOUND_KINDS.WINDOW_OPEN]: 140,
  [SOUND_KINDS.WINDOW_CLOSE]: 120,
  [SOUND_KINDS.COMMS_PING]: 160,
  [SOUND_KINDS.MACRO_FIRE]: 90,
  [SOUND_KINDS.TURN_ALERT]: 260,
  [SOUND_KINDS.CRIT_LOCK]: 300,
  [SOUND_KINDS.PAUSE_INTERLOCK]: 220
});

const SFX_CACHE_VERSION = "3";

const GAIN_PRESETS = Object.freeze({
  [SOUND_KINDS.CLICK]: 0.68,
  [SOUND_KINDS.TAB]: 0.72,
  [SOUND_KINDS.HOVER]: 0.28,
  [SOUND_KINDS.WINDOW_OPEN]: 0.78,
  [SOUND_KINDS.WINDOW_CLOSE]: 0.72,
  [SOUND_KINDS.COMMS_PING]: 0.52,
  [SOUND_KINDS.MACRO_FIRE]: 0.78,
  [SOUND_KINDS.TURN_ALERT]: 0.72,
  [SOUND_KINDS.CRIT_LOCK]: 0.85,
  [SOUND_KINDS.PAUSE_INTERLOCK]: 0.78
});

const MAX_CONCURRENT_VOICES = 6;

let audioCtx = null;
let masterGain = null;
let activeVoices = 0;
const bufferCache = new Map();
const pendingLoads = new Map();
const lastPlayedAt = new Map();

function nowMs() {
  try {
    if (globalThis.performance?.now) return globalThis.performance.now();
  } catch {
    /* ignore */
  }
  return Date.now();
}

let cachedInterfaceVolSettingsObj = null;
let cachedInterfaceVolGetFn = null;
let cachedInterfaceVolume = null;
const audioBoundHooks = new WeakSet();

export function invalidateInterfaceVolumeCache() {
  cachedInterfaceVolSettingsObj = null;
  cachedInterfaceVolGetFn = null;
  cachedInterfaceVolume = null;
}

function ensureInterfaceVolumeHook() {
  const H = globalThis.Hooks;
  if (!H?.on || audioBoundHooks.has(H)) return;
  audioBoundHooks.add(H);
  const onSettingDelta = (keyOrDoc) => {
    const key = typeof keyOrDoc === "string" ? keyOrDoc : keyOrDoc?.key;
    if (key === "core.globalInterfaceVolume") {
      invalidateInterfaceVolumeCache();
    }
  };
  H.on("updateSetting", onSettingDelta);
  H.on("clientSettingChanged", onSettingDelta);
}

export function getFoundryInterfaceVolume() {
  ensureInterfaceVolumeHook();
  const settingsObj = globalThis.game?.settings || null;
  const getFn = typeof settingsObj?.get === "function" ? settingsObj.get : null;
  if (
    cachedInterfaceVolume !== null &&
    settingsObj === cachedInterfaceVolSettingsObj &&
    getFn === cachedInterfaceVolGetFn
  ) {
    return cachedInterfaceVolume;
  }
  try {
    const v = Number(getFn?.call(settingsObj, "core", "globalInterfaceVolume"));
    if (Number.isFinite(v)) {
      const clamped = Math.min(1, Math.max(0, v));
      cachedInterfaceVolSettingsObj = settingsObj;
      cachedInterfaceVolGetFn = getFn;
      cachedInterfaceVolume = clamped;
      return clamped;
    }
  } catch {
    /* ignore */
  }
  return 0.8;
}

/**
 * Pure gate helper (unit-testable): determines whether a sound kind may play now.
 */
export function canPlaySound(kind, state, timestampMs = nowMs(), lastMap = lastPlayedAt) {
  if (!kind || !SOUND_ASSETS[kind]) return false;
  if (!state?.enabled || !state?.enableAudio) return false;
  if (kind === SOUND_KINDS.HOVER && !state.enableHoverTick) return false;
  if ((state.audioVolume ?? 0) <= 0.001) return false;

  const cooldown = COOLDOWN_MS[kind] ?? 60;
  const prev = lastMap.get(kind) ?? -Infinity;
  if (timestampMs - prev < cooldown) return false;
  return true;
}

let userGestureUnlocked = false;
const gestureBoundTargets = new WeakSet();
const GESTURE_UNLOCK_EVENTS = Object.freeze(["pointerdown", "keydown", "touchstart"]);

/**
 * Install one-shot capture listeners to mark audio unlocked after the first real user gesture,
 * avoiding Chromium AudioContext autoplay warnings during page load or background hooks.
 */
export function installAudioGestureUnlock() {
  const target = globalThis.window || globalThis.document;
  if (!target?.addEventListener || gestureBoundTargets.has(target)) return false;
  gestureBoundTargets.add(target);
  const onFirstGesture = () => {
    userGestureUnlocked = true;
    try {
      if (audioCtx && audioCtx.state === "suspended") {
        audioCtx.resume().catch(() => {});
      }
    } catch {
      /* ignore */
    }
    for (const evt of GESTURE_UNLOCK_EVENTS) {
      try {
        target.removeEventListener?.(evt, onFirstGesture, true);
      } catch {
        /* ignore */
      }
    }
  };
  for (const evt of GESTURE_UNLOCK_EVENTS) {
    try {
      target.addEventListener(evt, onFirstGesture, { capture: true, passive: true, once: true });
    } catch {
      /* ignore */
    }
  }
  return true;
}

export function isAudioUnlockedByUserGesture() {
  if (userGestureUnlocked) return true;
  try {
    if (globalThis.navigator?.userActivation?.hasBeenActive === true) {
      userGestureUnlocked = true;
      return true;
    }
  } catch {
    /* ignore */
  }
  return false;
}

function ensureContext() {
  if (typeof globalThis.window === "undefined") return null;
  installAudioGestureUnlock();
  if (!isAudioUnlockedByUserGesture()) return null;
  const Ctor = globalThis.window.AudioContext || globalThis.window.webkitAudioContext;
  if (!Ctor) return null;
  try {
    if (!audioCtx || audioCtx.state === "closed") {
      audioCtx = new Ctor();
      masterGain = audioCtx.createGain();
      masterGain.gain.value = 0.8;
      masterGain.connect(audioCtx.destination);
    }
    if (audioCtx.state === "suspended") {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

async function loadUrlBuffer(ctx, cacheKey, url) {
  if (bufferCache.has(cacheKey)) return bufferCache.get(cacheKey);
  if (pendingLoads.has(cacheKey)) return pendingLoads.get(cacheKey);
  if (!url || typeof globalThis.fetch !== "function") return null;

  const task = (async () => {
    try {
      const res = await globalThis.fetch(`${url}?v=${SFX_CACHE_VERSION}`);
      if (!res.ok) return null;
      const arr = await res.arrayBuffer();
      const decoded = await ctx.decodeAudioData(arr);
      bufferCache.set(cacheKey, decoded);
      return decoded;
    } catch {
      return null;
    } finally {
      pendingLoads.delete(cacheKey);
    }
  })();

  pendingLoads.set(cacheKey, task);
  return task;
}

function playProceduralFallback(ctx, kind, level) {
  try {
    const t0 = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    const isLow = kind === SOUND_KINDS.WINDOW_CLOSE || kind === SOUND_KINDS.PAUSE_INTERLOCK;
    const isBright = kind === SOUND_KINDS.CRIT_LOCK || kind === SOUND_KINDS.TURN_ALERT;

    osc.type = isBright ? "triangle" : "sine";
    const fStart = isLow ? 420 : isBright ? 1046 : kind === SOUND_KINDS.HOVER ? 2200 : 1280;
    const fEnd = isLow ? 140 : isBright ? 1568 : kind === SOUND_KINDS.HOVER ? 1800 : 620;
    const dur = kind === SOUND_KINDS.HOVER ? 0.028 : isBright ? 0.16 : 0.075;

    osc.frequency.setValueAtTime(fStart, t0);
    osc.frequency.exponentialRampToValueAtTime(Math.max(40, fEnd), t0 + dur);

    g.gain.setValueAtTime(0.0001, t0);
    g.gain.linearRampToValueAtTime(Math.max(0.002, level * 0.28), t0 + 0.005);
    g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);

    osc.connect(g);
    g.connect(masterGain || ctx.destination);
    activeVoices++;
    osc.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      try {
        osc.disconnect();
        g.disconnect();
      } catch {
        /* ignore */
      }
    };
    osc.start(t0);
    osc.stop(t0 + dur + 0.01);
  } catch {
    /* ignore */
  }
}

function dispatchBuffer(ctx, buffer, level, playbackRate = 1) {
  try {
    const src = ctx.createBufferSource();
    const g = ctx.createGain();
    src.buffer = buffer;
    if (Number.isFinite(playbackRate) && playbackRate > 0) {
      src.playbackRate.value = playbackRate;
    }
    g.gain.value = level;
    src.connect(g);
    g.connect(masterGain || ctx.destination);
    activeVoices++;
    src.onended = () => {
      activeVoices = Math.max(0, activeVoices - 1);
      try {
        src.disconnect();
        g.disconnect();
      } catch {
        /* ignore */
      }
    };
    src.start(0);
  } catch {
    activeVoices = Math.max(0, activeVoices - 1);
  }
}

/**
 * Play a tactical UI sound cue from the local OGG sound bank (with WebAudio procedural fallback).
 * @param {string} kind - One of SOUND_KINDS
 * @returns {boolean} True if playback was dispatched
 */
export function playUiSound(kind) {
  const state = getUiState();
  const ts = nowMs();
  if (!canPlaySound(kind, state, ts, lastPlayedAt)) return false;
  if (activeVoices >= MAX_CONCURRENT_VOICES) return false;

  const ctx = ensureContext();
  if (!ctx || ctx.state === "closed") return false;

  const sysVol = getFoundryInterfaceVolume();
  const level = Math.min(1, Math.max(0, (GAIN_PRESETS[kind] ?? 0.45) * state.audioVolume * sysVol));
  if (level <= 0.001) return false;

  lastPlayedAt.set(kind, ts);

  const cached = bufferCache.get(kind);
  if (cached) {
    dispatchBuffer(ctx, cached, level);
    return true;
  }

  loadUrlBuffer(ctx, kind, SOUND_ASSETS[kind]).then((buf) => {
    if (buf && ctx.state === "running" && activeVoices < MAX_CONCURRENT_VOICES) {
      dispatchBuffer(ctx, buf, level);
    } else if (!buf) {
      playProceduralFallback(ctx, kind, level);
    }
  });
  return true;
}

export function getAudioStats() {
  return {
    initialized: Boolean(audioCtx),
    gestureUnlocked: isAudioUnlockedByUserGesture(),
    state: audioCtx?.state || "uninitialized",
    cachedBuffers: bufferCache.size,
    activeVoices
  };
}

export function resetAudioEngineForTests() {
  try {
    audioCtx?.close?.();
  } catch {
    /* ignore */
  }
  audioCtx = null;
  masterGain = null;
  activeVoices = 0;
  userGestureUnlocked = false;
  bufferCache.clear();
  pendingLoads.clear();
  lastPlayedAt.clear();
  invalidateInterfaceVolumeCache();
}
