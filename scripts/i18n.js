/**
 * NYAHR Tactical UI — Shared Localization Helper
 * Pure ES module with safe English fallbacks for headless environments.
 */

export function localize(key, fallback = key, data = null) {
  try {
    const i18n = globalThis.game?.i18n;
    if (i18n) {
      if (data && typeof i18n.format === "function") {
        const hasKey = typeof i18n.has === "function" ? i18n.has(key) : true;
        if (hasKey) {
          const formatted = i18n.format(key, data);
          if (formatted && formatted !== key) return formatted;
        }
      } else if (typeof i18n.localize === "function") {
        const val = i18n.localize(key);
        if (val && val !== key) return val;
      }
    }
  } catch {
    /* fallback below */
  }
  let out = String(fallback ?? key);
  if (data && typeof data === "object") {
    for (const [k, v] of Object.entries(data)) {
      out = out.replaceAll(`{${k}}`, String(v ?? ""));
    }
  }
  return out;
}

const HEALTH_TIER_I18N_KEYS = Object.freeze({
  dead: "NYAHR_UI.HealthTier.Dead",
  critical: "NYAHR_UI.HealthTier.Critical",
  bloodied: "NYAHR_UI.HealthTier.Bloodied",
  wounded: "NYAHR_UI.HealthTier.Wounded",
  scratched: "NYAHR_UI.HealthTier.Scratched",
  unharmed: "NYAHR_UI.HealthTier.Unharmed"
});

export function localizeHealthTier(health) {
  if (!health) return "";
  const lang = String(globalThis.game?.i18n?.lang || "").toLowerCase();
  const isZh = lang.startsWith("zh") || lang === "cn";
  const fallback = isZh ? (health.labelZh || health.labelEn) : (health.labelEn || health.labelZh);
  const key = HEALTH_TIER_I18N_KEYS[health.id];
  return key ? localize(key, fallback) : String(fallback || "");
}
