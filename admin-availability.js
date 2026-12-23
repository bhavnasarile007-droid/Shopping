// Admin console: Settings → Website availability (Live / Coming soon / Maintenance).
// Saves go through admin_save_site_availability() (supabase/migrations/20261218000100_site_availability.sql),
// which checks that the user is an administrator and cleans every value again. The previews are drawn with the
// same code as the customer page (availability-render.js), in iframes sized like a computer and a phone.
// The change is live for customers within about 10 seconds (the edge function's cache), with no redeploy.

import {
  OperationType,
  escapeHtml,
  formatDateTime,
  logDbError,
  setAdminPreviewCookie,
  supabase,
  unwrap,
  uploadPromotionImage
} from "./supabase-client.js";
import {
  DEFAULT_CONTENT,
  MODES,
  SOCIAL_NETWORKS,
  cleanContent,
  formatReopening,
  renderAvailability,
  safeColor,
  safeHttpsUrl
} from "./availability-render.js";

const IST_OFFSET_MS = 330 * 60000;
const MODE_LABELS = { live: "Live", coming_soon: "Coming soon", maintenance: "Maintenance" };
const PRESETS = [
  { name: "Pearl", backgroundColor: "#f7fbfe", textColor: "#282432", accentColor: "#438fc4" },
  { name: "Midnight gold", backgroundColor: "#121c26", textColor: "#f3efe6", accentColor: "#c9a86a" },
  { name: "Rose gold", backgroundColor: "#fbf3ef", textColor: "#3a2a2a", accentColor: "#b76e79" },
  { name: "Emerald", backgroundColor: "#0f2a24", textColor: "#f1ede4", accentColor: "#d4b26a" },
  { name: "Ivory", backgroundColor: "#fbf8f1", textColor: "#2b2620", accentColor: "#9a7b4f" }
];
const DEVICES = [
  { frame: "avDesktopFrame", stage: "avDesktopStage", width: 1280, height: 800 },
  { frame: "avPhoneFrame", stage: "avPhoneStage", width: 390, height: 780 }
];

let ui;
const st = {
  row: null,             // the saved settings, as last loaded
  baseUpdatedAt: null,   // "updatedAt" of the row the form was filled from (to catch someone else's save)
  savedSnapshot: "",
  previewMode: "maintenance",
  log: [],
  available: true,
  saving: false,
  views: []
};
let form;
let previewTimer;

const $ = id => document.getElementById(id);

// ---------- Times (the admin types India time) ----------

function isoToIstInput(iso) {
  const ms = Date.parse(iso || "");
  return Number.isNaN(ms) ? "" : new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 16);
}
function istInputToIso(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value || "")) return null;
  const ms = Date.parse(`${value}:00Z`) - IST_OFFSET_MS;
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}

// ---------- Form ----------

function field(name) {
  return form.elements.namedItem(name);
}

function readForm() {
  const mode = form.querySelector('input[name="mode"]:checked')?.value || "live";
  const value = name => String(field(name)?.value || "").trim();
  return {
    mode,
    startsAt: istInputToIso(value("startsAt")),
    endsAt: istInputToIso(value("endsAt")),
    reopensAt: istInputToIso(value("reopensAt")),
    showCountdown: field("showCountdown").checked,
    content: {
      headline: value("headline"),
      message: value("message"),
      logoUrl: value("logoUrl"),
      imageUrl: value("imageUrl"),
      imageLayout: form.querySelector('input[name="imageLayout"]:checked')?.value || "background",
      overlay: Number(field("overlay").value),
      backgroundColor: value("backgroundColor").toLowerCase(),
      textColor: value("textColor").toLowerCase(),
      accentColor: value("accentColor").toLowerCase(),
      social: Object.fromEntries(SOCIAL_NETWORKS.map(([key]) => [key, value(`social.${key}`)])),
      contactEmail: value("contactEmail"),
      contactPhone: value("contactPhone"),
      subscribeEnabled: field("subscribeEnabled").checked,
      subscribeText: value("subscribeText")
    }
  };
}

function fillForm(row) {
  const c = { ...DEFAULT_CONTENT, ...(row?.content || {}) };
  const social = { ...DEFAULT_CONTENT.social, ...(c.social || {}) };
  const mode = MODE_LABELS[row?.mode] ? row.mode : "live";
  form.querySelectorAll('input[name="mode"]').forEach(input => { input.checked = input.value === mode; });
  field("startsAt").value = isoToIstInput(row?.startsAt);
  field("endsAt").value = isoToIstInput(row?.endsAt);
  field("reopensAt").value = isoToIstInput(row?.reopensAt);
  field("showCountdown").checked = Boolean(row?.showCountdown);
  for (const name of ["headline", "message", "logoUrl", "imageUrl", "backgroundColor", "textColor", "accentColor", "contactEmail", "contactPhone", "subscribeText"]) {
    field(name).value = c[name] ?? "";
  }
  form.querySelectorAll('input[name="imageLayout"]').forEach(input => { input.checked = input.value === (c.imageLayout || "background"); });
  field("overlay").value = String(c.overlay ?? DEFAULT_CONTENT.overlay);
  field("subscribeEnabled").checked = Boolean(c.subscribeEnabled);
  for (const [key] of SOCIAL_NETWORKS) field(`social.${key}`).value = social[key] || "";
  if (mode !== "live") st.previewMode = mode;
  st.baseUpdatedAt = row?.updatedAt || null;
  syncDerivedFields();
  st.savedSnapshot = JSON.stringify(readForm());
  updateDirty();
}

/** Colour swatches, picture thumbnails, the shading readout and which fields apply. */
function syncDerivedFields() {
  for (const picker of form.querySelectorAll("[data-color-for]")) {
    const text = field(picker.dataset.colorFor);
    const color = safeColor(text.value, DEFAULT_CONTENT[picker.dataset.colorFor]);
    if (picker.value !== color) picker.value = color;
  }
  $("avOverlayOut").textContent = `${field("overlay").value}%`;
  const logo = safeHttpsUrl(field("logoUrl").value);
  $("avLogoThumb").src = logo || "logo.png";
  const image = safeHttpsUrl(field("imageUrl").value);
  $("avImageThumb").hidden = !image;
  if (image) $("avImageThumb").src = image;
  const mode = readForm().mode;
  $("avScheduleCard").classList.toggle("is-disabled", mode === "live");
  form.querySelectorAll("#avScheduleCard input").forEach(input => { input.disabled = mode === "live"; });
  $("avPreviewModeSwitch").hidden = mode !== "live";
  form.querySelectorAll("[data-preview-mode]").forEach(btn => btn.classList.toggle("active", btn.dataset.previewMode === st.previewMode));
  renderModeHint(mode);
  renderContrastHint();
}

function renderModeHint(mode) {
  const hints = {
    live: "Customers can browse and order. The preview shows how the closed page would look.",
    coming_soon: "Customers see the launch page instead of the shop, and new orders are refused. Your home page stays a normal page (HTTP 200), with links to your Privacy Policy and Terms, so Google sign-in verification keeps working.",
    maintenance: "Customers see the \"back shortly\" page and new orders are refused. Search engines get HTTP 503 (\"temporarily unavailable\") so your Google listing is kept. Keep maintenance short: a few hours to a day or two."
  };
  $("avModeHint").textContent = hints[mode] || "";
}

function contrastRatio(a, b) {
  const lum = hex => {
    const [r, g, bl] = [1, 3, 5].map(i => Number.parseInt(hex.slice(i, i + 2), 16) / 255)
      .map(c => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * bl;
  };
  const [x, y] = [lum(a), lum(b)].sort((m, n) => n - m);
  return (x + 0.05) / (y + 0.05);
}

function renderContrastHint() {
  const bg = safeColor(field("backgroundColor").value, "");
  const text = safeColor(field("textColor").value, "");
  const hint = $("avContrastHint");
  if (!bg || !text) {
    hint.textContent = "Colours are written like #1a2b3c.";
    hint.dataset.state = "warn";
    return;
  }
  const ratio = contrastRatio(bg, text);
  hint.textContent = ratio < 4.5
    ? `The text may be hard to read on this background (contrast ${ratio.toFixed(1)}:1; aim for at least 4.5:1).`
    : "";
  hint.dataset.state = ratio < 4.5 ? "warn" : "";
}

function isDirty() {
  return JSON.stringify(readForm()) !== st.savedSnapshot;
}

function updateDirty() {
  const dirty = st.available && isDirty();
  $("avDirtyNote").hidden = !dirty;
  $("avDiscardBtn").disabled = !dirty || st.saving;
}

/** Plain-language problems with the form, or [] if it can be saved. */
function problems(v) {
  const out = [];
  const now = Date.now();
  const c = v.content;
  for (const [name, label] of [["startsAt", "close time"], ["endsAt", "reopening time"], ["reopensAt", "expected reopening"]]) {
    if (field(name).value && !v[name]) out.push(`The ${label} isn't a valid date and time.`);
  }
  if (v.mode !== "live") {
    if (v.endsAt && Date.parse(v.endsAt) <= now) out.push("The automatic reopening time has already passed. Choose a later time or clear it.");
    if (v.startsAt && v.endsAt && Date.parse(v.endsAt) <= Date.parse(v.startsAt)) out.push("The reopening time must be after the close time.");
  }
  if (v.showCountdown && !v.reopensAt && !v.endsAt && v.mode !== "live") out.push("Add an expected or automatic reopening time to show the countdown.");
  for (const [name, label] of [["logoUrl", "logo"], ["imageUrl", "picture"]]) {
    if (c[name] && !safeHttpsUrl(c[name])) out.push(`The ${label} must be uploaded or be an https:// address.`);
  }
  for (const [name, label] of [["backgroundColor", "background"], ["textColor", "text"], ["accentColor", "accent"]]) {
    if (!safeColor(c[name], "")) out.push(`The ${label} colour must look like #1a2b3c.`);
  }
  for (const [key, label] of SOCIAL_NETWORKS) {
    if (c.social[key] && !safeHttpsUrl(c.social[key], 300)) out.push(`The ${label} link must be a full https:// address.`);
  }
  if (c.contactEmail && !cleanContent({ contactEmail: c.contactEmail }).contactEmail) out.push("The contact email doesn't look right.");
  if (c.contactPhone && !cleanContent({ contactPhone: c.contactPhone }).contactPhone) out.push("The contact phone may only contain numbers, spaces, ( ) - and a leading +.");
  return out;
}

// ---------- Status ----------

/** What's true right now for a saved row: { state: live | scheduled | closed | ended, mode }. */
function describe(row) {
  const now = Date.now();
  const mode = MODE_LABELS[row?.mode] ? row.mode : "live";
  if (mode === "live") return { state: "live", mode };
  if (row.startsAt && Date.parse(row.startsAt) > now) return { state: "scheduled", mode };
  if (row.endsAt && Date.parse(row.endsAt) <= now) return { state: "ended", mode };
  return { state: "closed", mode };
}

const istLabel = iso => formatReopening(iso);

function renderStatus() {
  const row = st.row;
  const { state, mode } = describe(row);
  const label = MODE_LABELS[mode];
  let title, text;
  if (!st.available) {
    title = "Not set up yet";
    text = "Run the database migration to use website availability.";
  } else if (state === "live") {
    title = "Live: the shop is open";
    text = "Customers can browse and place orders.";
  } else if (state === "scheduled") {
    title = `Live until ${istLabel(row.startsAt)}`;
    text = `${label} is scheduled: customers will see the ${label.toLowerCase()} page from then${row.endsAt ? `, and the shop reopens by itself on ${istLabel(row.endsAt)}` : ""}.`;
  } else if (state === "ended") {
    title = "Live: the scheduled closure has ended";
    text = `The ${label.toLowerCase()} period ended on ${istLabel(row.endsAt)}. Customers can shop and order again.`;
  } else {
    title = `${label}: the shop is closed to customers`;
    text = `Customers see the ${label.toLowerCase()} page and new orders are refused. You and other admins can still use the shop and this console.${row.endsAt ? ` Reopens by itself on ${istLabel(row.endsAt)}.` : " It stays closed until you switch back to Live."}`;
  }
  const card = $("avStatusCard");
  card.dataset.state = state === "closed" ? mode : state;
  $("avStatusTitle").textContent = title;
  $("avStatusText").textContent = text;
  $("avOpenPublicBtn").hidden = state !== "closed";

  const nav = $("navAvailabilityStatus");
  nav.textContent = state === "closed" ? label : state === "scheduled" ? "Scheduled" : "Live";
  nav.dataset.state = state === "closed" ? mode : state;

  const strip = $("availabilityStrip");
  strip.hidden = state !== "closed" && state !== "scheduled";
  $("availabilityStripText").textContent = state === "closed"
    ? `The storefront is in ${label} mode: customers can't see the shop or place orders.`
    : state === "scheduled" ? `The storefront is scheduled to switch to ${label} on ${istLabel(row.startsAt)}.` : "";
  strip.dataset.state = state;
}

function renderLog() {
  const wrap = $("avLogWrap");
  if (!st.log.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>No changes recorded yet.</p></div>`;
    return;
  }
  const what = entry => {
    const parts = [];
    if (entry.changes.includes("mode")) parts.push(`${MODE_LABELS[entry.fromMode] || entry.fromMode} → <strong>${escapeHtml(MODE_LABELS[entry.toMode] || entry.toMode)}</strong>`);
    if (entry.changes.includes("schedule")) {
      const bits = [];
      if (entry.startsAt) bits.push(`closes ${escapeHtml(istLabel(entry.startsAt))}`);
      if (entry.endsAt) bits.push(`reopens ${escapeHtml(istLabel(entry.endsAt))}`);
      parts.push(`Schedule${bits.length ? `: ${bits.join(", ")}` : " cleared"}`);
    }
    if (entry.changes.includes("content")) parts.push("Page content or look");
    return parts.join("<br>");
  };
  wrap.innerHTML = `
    <table class="admin-table">
      <thead><tr><th>When</th><th>Who</th><th>What changed</th></tr></thead>
      <tbody>
        ${st.log.map(entry => `
          <tr>
            <td><span class="cell-sub">${escapeHtml(formatDateTime(entry.changedAt))}</span></td>
            <td><div class="cell-main">${escapeHtml(entry.changedByEmail || (entry.changedBy ? "Removed account" : "System"))}</div></td>
            <td>${what(entry)}</td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

// ---------- Previews ----------

function setupFrames() {
  const base = escapeHtml(new URL("./", window.location.href).href);
  for (const device of DEVICES) {
    const frame = $(device.frame);
    const stage = $(device.stage);
    device.ready = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
    frame.srcdoc = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
      <meta name="viewport" content="width=device-width, initial-scale=1"><base href="${base}">
      <link rel="stylesheet" href="availability.css"></head><body><div id="av-root"></div></body></html>`;
    new ResizeObserver(() => layoutFrame(device)).observe(stage);
  }
}

function layoutFrame(device) {
  const frame = $(device.frame);
  const stage = $(device.stage);
  const width = stage.clientWidth;
  if (!width) return;
  const scale = width / device.width;
  frame.style.width = `${device.width}px`;
  frame.style.height = `${device.height}px`;
  frame.style.transform = `scale(${scale})`;
  stage.style.height = `${Math.round(device.height * scale)}px`;
}

function schedulePreview(immediate = false) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreviews, immediate ? 0 : 120);
}

async function renderPreviews() {
  const v = readForm();
  const mode = v.mode === "live" ? st.previewMode : v.mode;
  const reopensAt = v.reopensAt || v.endsAt;
  const data = {
    mode,
    serverTime: new Date().toISOString(),
    reopensAt,
    showCountdown: v.showCountdown && Boolean(reopensAt),
    content: v.content
  };
  st.views.forEach(view => view.destroy());
  st.views = [];
  for (const device of DEVICES) {
    await device.ready;
    const doc = $(device.frame).contentDocument;
    const root = doc?.getElementById("av-root");
    if (!root) continue;
    st.views.push(renderAvailability(root, data, { preview: true }));
    layoutFrame(device);
  }
}

// ---------- Saving ----------

async function confirmSave(v) {
  const before = describe(st.row);
  const label = MODE_LABELS[v.mode];
  const wasOpen = before.state === "live" || before.state === "ended" || before.state === "scheduled";
  const scheduleChanged = v.startsAt !== (st.row?.startsAt ? new Date(st.row.startsAt).toISOString() : null)
    || v.endsAt !== (st.row?.endsAt ? new Date(st.row.endsAt).toISOString() : null);

  if (v.mode === "live") {
    if (before.state !== "closed" && before.state !== "scheduled") return true;
    return ui.askConfirmation(
      "Open the shop to customers?",
      before.state === "scheduled"
        ? "This cancels the scheduled closure. The shop stays open."
        : "Customers will see the shop and can place orders again within about 10 seconds.",
      "Go live"
    );
  }
  if (!wasOpen && v.mode === before.mode && !scheduleChanged) return true; // only the page's words or look changed
  if (v.startsAt) {
    return ui.askConfirmation(
      `Schedule ${label} mode?`,
      `From ${istLabel(v.startsAt)}, customers will see the ${label.toLowerCase()} page instead of the shop and new orders will be refused` +
        `${v.endsAt ? ` until ${istLabel(v.endsAt)}` : " until you switch back to Live"}. ` +
        "You and other admins keep full access. Customers' bags, accounts and existing orders are kept.",
      `Schedule ${label}`
    );
  }
  return ui.askConfirmation(
    wasOpen ? "Close the shop to customers?" : `Switch to ${label} mode?`,
    `As soon as you save (within about 10 seconds everywhere), customers will see the ${label.toLowerCase()} page instead of the shop, ` +
      `and new orders will be refused${v.endsAt ? ` until ${istLabel(v.endsAt)}` : " until you switch back to Live"}. ` +
      "You and other admins keep full access to the shop and this console. Customers' bags, accounts and existing orders are kept.",
    `Yes, switch to ${label}`
  );
}

async function save(event) {
  event.preventDefault();
  if (st.saving || !st.available) return;
  const v = readForm();
  const errors = problems(v);
  $("avFormError").textContent = errors.join(" ");
  if (errors.length) return;
  if (!(await confirmSave(v))) return;

  st.saving = true;
  $("avSaveBtn").disabled = true;
  updateDirty();
  try {
    const saved = unwrap(await supabase.rpc("admin_save_site_availability", { p: v, p_base_updated_at: st.baseUpdatedAt }));
    st.row = saved;
    fillForm(saved);
    renderStatus();
    schedulePreview(true);
    await loadLog();
    const now = describe(saved);
    ui.showToast(now.state === "closed"
      ? `Saved: the shop is now in ${MODE_LABELS[now.mode]} mode for customers (everywhere within ~10 seconds).`
      : now.state === "scheduled" ? "Saved: the closure is scheduled." : "Saved: the shop is live.");
  } catch (error) {
    $("avFormError").textContent = ui.friendlyError(error);
    logDbError(error, OperationType.WRITE, "admin_save_site_availability");
  } finally {
    st.saving = false;
    $("avSaveBtn").disabled = false;
    updateDirty();
  }
}

async function loadLog() {
  try {
    st.log = unwrap(await supabase.from("site_availability_log").select("*").order("changedAt", { ascending: false }).limit(25));
  } catch (error) {
    st.log = [];
    logDbError(error, OperationType.LIST, "site_availability_log");
  }
  renderLog();
}

// ---------- Uploads ----------

async function uploadInto(input, fieldName) {
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const label = input.closest("label");
  label.classList.add("is-busy");
  try {
    const url = await uploadPromotionImage(file);
    field(fieldName).value = url;
    onFormChange();
    ui.showToast("Picture uploaded. Save to use it.");
  } catch (error) {
    ui.showToast(error instanceof Error ? error.message : "Upload failed.", true);
  } finally {
    label.classList.remove("is-busy");
  }
}

function onFormChange() {
  syncDerivedFields();
  updateDirty();
  schedulePreview();
}

// ---------- Public API ----------

/** Loads the saved settings and the change history. Keeps unsaved edits in the form. */
export async function loadAvailabilityAdmin() {
  try {
    st.row = unwrap(await supabase.from("site_availability").select("*").eq("id", "site").maybeSingle()) || { mode: "live", content: {} };
    st.available = true;
  } catch (error) {
    st.available = false;
    st.row = { mode: "live", content: {} };
    logDbError(error, OperationType.GET, "site_availability");
  }
  $("avMigrationNote").hidden = st.available;
  form.querySelectorAll("input, textarea, button").forEach(el => { el.disabled = !st.available; });
  if (!st.savedSnapshot || !isDirty()) fillForm(st.row);
  syncDerivedFields();
  updateDirty();
  renderStatus();
  schedulePreview(true);
  if (st.available) await loadLog();
  else renderLog();
}

/** Wires up the tab. `deps` from admin.js: showToast, askConfirmation, friendlyError. */
export function initAvailabilityAdmin(deps) {
  ui = deps;
  form = $("avForm");

  $("avPresets").innerHTML = PRESETS.map((p, i) => `
    <button class="av-preset" type="button" data-preset="${i}" title="${escapeHtml(p.name)}">
      <span style="background:${p.backgroundColor}"><i style="background:${p.accentColor}"></i><b style="background:${p.textColor}"></b></span>
      ${escapeHtml(p.name)}
    </button>`).join("");
  $("avPresets").addEventListener("click", event => {
    const btn = event.target.closest("[data-preset]");
    if (!btn) return;
    const preset = PRESETS[Number(btn.dataset.preset)];
    for (const key of ["backgroundColor", "textColor", "accentColor"]) field(key).value = preset[key];
    onFormChange();
  });

  form.addEventListener("input", event => {
    const picker = event.target.closest("[data-color-for]");
    if (picker) field(picker.dataset.colorFor).value = picker.value;
    onFormChange();
  });
  form.addEventListener("change", event => {
    const upload = event.target.closest("[data-upload]");
    if (upload) {
      uploadInto(upload, upload.dataset.upload);
      return;
    }
    onFormChange();
  });
  form.addEventListener("click", event => {
    const clear = event.target.closest("[data-clear]");
    if (clear) {
      field(clear.dataset.clear).value = "";
      onFormChange();
      return;
    }
    const previewMode = event.target.closest("[data-preview-mode]");
    if (previewMode) {
      st.previewMode = previewMode.dataset.previewMode;
      syncDerivedFields();
      schedulePreview(true);
    }
  });
  form.addEventListener("submit", save);
  $("avDiscardBtn").addEventListener("click", () => {
    fillForm(st.row);
    $("avFormError").textContent = "";
    schedulePreview(true);
  });

  // The real shop in a new tab. Administrators always get the shop, whatever the mode (edge function + cookie).
  $("avPreviewStoreBtn").addEventListener("click", async () => {
    const tab = window.open("about:blank", "_blank");
    if (tab) tab.opener = null;
    await setAdminPreviewCookie().catch(() => false);
    if (tab) tab.location.href = new URL("./", window.location.href).href;
    else window.location.href = new URL("./", window.location.href).href;
  });

  window.addEventListener("beforeunload", event => {
    if (st.available && st.savedSnapshot && isDirty()) {
      event.preventDefault();
      event.returnValue = "";
    }
  });

  // Keep the status, countdown-driven labels and the "scheduled" state current while the console is open.
  setInterval(() => { if (st.row) renderStatus(); }, 30000);

  setupFrames();
  fillForm({ mode: "live", content: {} });
  st.savedSnapshot = "";
  schedulePreview(true);
}
