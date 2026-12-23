// Colours of the live shop, chosen in the admin console (Website availability → Live shop colours) and saved in
// settings."storeColors" (supabase/migrations/20261219000000_store_colors.sql).
// They are applied as --ss-* custom properties on <html> plus a data-store-colors attribute; styles.css derives
// the shop's palette from them. The last colours seen are remembered in localStorage so the small script in each
// page's <head> can apply them before the first paint (no flash of the standard colours).

export const STORE_COLOR_FIELDS = [
  { key: "accent", prop: "--ss-accent", label: "Accent (buttons and links)" },
  { key: "text", prop: "--ss-text", label: "Text" },
  { key: "background", prop: "--ss-bg", label: "Page background" },
  { key: "bar", prop: "--ss-bar", label: "Announcement bar" },
  { key: "barText", prop: "--ss-bar-text", label: "Announcement bar text" }
];

/** The shop's standard look (styles.css). Saving exactly these stores null. */
export const DEFAULT_STORE_COLORS = {
  accent: "#72b8e6",
  text: "#282432",
  background: "#ffffff",
  bar: "#244b66",
  barText: "#ffffff"
};

const CACHE_KEY = "ss-store-colors";
const HEX = /^#[0-9a-f]{6}$/;

/** Five valid lower-case #rrggbb colours, or null. */
export function cleanStoreColors(value) {
  if (!value || typeof value !== "object") return null;
  const out = {};
  for (const { key } of STORE_COLOR_FIELDS) {
    const color = String(value[key] ?? "").trim().toLowerCase();
    if (!HEX.test(color)) return null;
    out[key] = color;
  }
  return out;
}

export function isDefaultStoreColors(colors) {
  return Boolean(colors) && STORE_COLOR_FIELDS.every(({ key }) => colors[key] === DEFAULT_STORE_COLORS[key]);
}

/** Applies the colours (or the standard ones for null) to `root` and remembers them for the next page load. */
export function applyStoreColors(value, { root = document.documentElement, remember = true } = {}) {
  const colors = cleanStoreColors(value);
  for (const { key, prop } of STORE_COLOR_FIELDS) {
    if (colors) root.style.setProperty(prop, colors[key]);
    else root.style.removeProperty(prop);
  }
  root.toggleAttribute("data-store-colors", Boolean(colors));
  if (remember) {
    try {
      if (colors) localStorage.setItem(CACHE_KEY, JSON.stringify(colors));
      else localStorage.removeItem(CACHE_KEY);
    } catch { /* private mode: colours still apply on this page */ }
  }
  return colors;
}

/** WCAG contrast ratio of two #rrggbb colours. */
export function contrastRatio(a, b) {
  const lum = hex => {
    const [r, g, bl] = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}
