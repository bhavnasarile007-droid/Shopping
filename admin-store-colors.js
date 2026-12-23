// Admin console: Website availability → Live shop colours.
// Saves settings."storeColors" (supabase/migrations/20261219000000_store_colors.sql): null for the standard look,
// or five #rrggbb colours. The storefront applies them on its next page load (store-colors.js + styles.css).

import { OperationType, escapeHtml, logDbError, supabase, unwrap } from "./supabase-client.js";
import {
  DEFAULT_STORE_COLORS,
  STORE_COLOR_FIELDS,
  cleanStoreColors,
  contrastRatio,
  isDefaultStoreColors
} from "./store-colors.js";

const PRESETS = [
  { name: "Sky blue (standard)", ...DEFAULT_STORE_COLORS },
  { name: "Rose gold", accent: "#b76e79", text: "#3a2a2a", background: "#fffaf8", bar: "#5a3038", barText: "#ffffff" },
  { name: "Royal gold", accent: "#a8843a", text: "#2b2620", background: "#fbf8f1", bar: "#121c26", barText: "#f3efe6" },
  { name: "Emerald", accent: "#1f7a5c", text: "#1f2a26", background: "#ffffff", bar: "#0f2a24", barText: "#f1ede4" },
  { name: "Plum", accent: "#7b4b94", text: "#2a2230", background: "#ffffff", bar: "#3b2348", barText: "#ffffff" }
];

let ui;
let form;
const st = { saved: null, available: true, saving: false };
const $ = id => document.getElementById(id);

const field = key => form.elements.namedItem(key);

function readForm() {
  return Object.fromEntries(STORE_COLOR_FIELDS.map(({ key }) => [key, String(field(key).value || "").trim().toLowerCase()]));
}

function fillForm(colors) {
  const c = colors || DEFAULT_STORE_COLORS;
  for (const { key } of STORE_COLOR_FIELDS) field(key).value = c[key];
  $("scFormError").textContent = "";
  sync();
}

/** What would be saved: null for the standard colours. */
function valueToSave(colors) {
  return isDefaultStoreColors(colors) ? null : colors;
}

function isDirty() {
  const now = cleanStoreColors(readForm());
  if (!now) return true;
  return JSON.stringify(valueToSave(now)) !== JSON.stringify(st.saved);
}

function sync() {
  const raw = readForm();
  const preview = $("scPreview");
  for (const { key, prop } of STORE_COLOR_FIELDS) {
    const valid = /^#[0-9a-f]{6}$/.test(raw[key]);
    const color = valid ? raw[key] : DEFAULT_STORE_COLORS[key];
    const picker = form.querySelector(`[data-sc-color="${key}"]`);
    if (picker.value !== color) picker.value = color;
    preview.style.setProperty(prop, color);
  }

  const colors = cleanStoreColors(raw);
  const hint = $("scContrastHint");
  if (!colors) {
    hint.textContent = "Colours are written like #1a2b3c.";
    hint.dataset.state = "warn";
  } else {
    const warnings = [];
    if (contrastRatio(colors.text, colors.background) < 4.5) warnings.push("the text may be hard to read on the page background");
    if (contrastRatio(colors.accent, "#ffffff") < 2.5) warnings.push("white button text may be hard to read on the accent colour (choose a darker accent)");
    if (contrastRatio(colors.bar, colors.barText) < 4.5) warnings.push("the announcement text may be hard to read on its bar");
    hint.textContent = warnings.length ? `Heads up: ${warnings.join("; ")}.` : "";
    hint.dataset.state = warnings.length ? "warn" : "";
  }

  const custom = Boolean(st.saved);
  $("scStatus").textContent = st.available ? (custom ? "Customers see your custom colours" : "Customers see the standard colours") : "";
  $("scStatus").dataset.custom = String(custom);
  const dirty = st.available && isDirty();
  $("scDirtyNote").hidden = !dirty;
  $("scDiscardBtn").disabled = !dirty || st.saving;
  $("scSaveBtn").disabled = !st.available || st.saving;
}

async function save(event) {
  event.preventDefault();
  if (st.saving || !st.available) return;
  const colors = cleanStoreColors(readForm());
  if (!colors) {
    $("scFormError").textContent = "Every colour must look like #1a2b3c.";
    return;
  }
  const value = valueToSave(colors);
  st.saving = true;
  sync();
  try {
    const rows = unwrap(await supabase.from("settings").update({ storeColors: value }).eq("id", "store").select("id"));
    if (!rows?.length) throw new Error("The store settings are missing. Save the store settings once (Newsletter & Settings), then try again.");
    st.saved = value;
    $("scFormError").textContent = "";
    ui.showToast(value
      ? "Shop colours saved. Customers see them the next time a page loads."
      : "Standard shop colours restored.");
  } catch (error) {
    $("scFormError").textContent = ui.friendlyError(error);
    logDbError(error, OperationType.UPDATE, "settings/store.storeColors");
  } finally {
    st.saving = false;
    sync();
  }
}

/** Called with the "store" settings row each time the admin data loads. Keeps unsaved edits. */
export function loadStoreColorsAdmin(settingsRow) {
  const wasDirty = st.available && form && isDirty();
  // Without the migration the column isn't in the row at all.
  st.available = Boolean(settingsRow) && Object.prototype.hasOwnProperty.call(settingsRow, "storeColors");
  st.saved = st.available ? cleanStoreColors(settingsRow.storeColors) : null;
  $("scMigrationNote").hidden = st.available;
  form.querySelectorAll("input, button").forEach(el => { el.disabled = !st.available; });
  if (!wasDirty) fillForm(st.saved);
  else sync();
}

/** Wires up the card. `deps` from admin.js: showToast, friendlyError. */
export function initStoreColorsAdmin(deps) {
  ui = deps;
  form = $("scForm");

  $("scFields").innerHTML = STORE_COLOR_FIELDS.map(({ key, label }) => `
    <label>${escapeHtml(label)}<span class="color-pair">
      <input type="color" data-sc-color="${key}" aria-label="${escapeHtml(label)} colour">
      <input class="admin-input" name="${key}" maxlength="7" spellcheck="false" autocomplete="off">
    </span></label>`).join("");

  $("scPresets").innerHTML = PRESETS.map((p, i) => `
    <button class="av-preset" type="button" data-sc-preset="${i}" title="${escapeHtml(p.name)}">
      <span style="background:${p.background}"><i style="background:${p.accent}"></i><b style="background:${p.bar}"></b></span>
      ${escapeHtml(p.name)}
    </button>`).join("");

  form.addEventListener("click", event => {
    const btn = event.target.closest("[data-sc-preset]");
    if (!btn) return;
    const preset = PRESETS[Number(btn.dataset.scPreset)];
    for (const { key } of STORE_COLOR_FIELDS) field(key).value = preset[key];
    sync();
  });
  form.addEventListener("input", event => {
    const picker = event.target.closest("[data-sc-color]");
    if (picker) field(picker.dataset.scColor).value = picker.value;
    sync();
  });
  form.addEventListener("submit", save);
  $("scResetBtn").addEventListener("click", () => fillForm(null));
  $("scDiscardBtn").addEventListener("click", () => fillForm(st.saved));

  fillForm(null);
}
