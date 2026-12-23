// Admin console: Marketing → Campaigns (promotional popups, bars, banners, slide-ins, full-screen offers).
// Every change goes through the admin_* functions in 20261218000000_promotional_campaigns.sql, which check
// that the user is an administrator and validate every value again. The editor's preview is built with the
// same code the storefront uses (promotion-render.js), inside an iframe sized like a computer or a phone.
// Nothing an admin previews here is ever shown to customers.

import {
  OperationType,
  escapeHtml,
  formatInr,
  logDbError,
  sanitizeText,
  supabase,
  unwrap,
  uploadPromotionImage
} from "./supabase-client.js";
import {
  FORMATS,
  INFO_PAGES,
  animateOut,
  describeDestination,
  renderPromotion,
  safeImageUrl
} from "./promotion-render.js";

// ---------- Constants ----------

const IST = "Asia/Kolkata";
const IST_OFFSET_MS = 330 * 60000;
const istFormat = new Intl.DateTimeFormat("en-IN", {
  timeZone: IST, day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit"
});
const istDay = new Intl.DateTimeFormat("en-IN", { timeZone: "UTC", day: "2-digit", month: "short", year: "numeric" });

const STATES = {
  draft: { label: "Draft", hint: "Not visible to customers" },
  scheduled: { label: "Scheduled", hint: "Published; starts later" },
  active: { label: "Active", hint: "Showing on the store" },
  paused: { label: "Paused", hint: "Hidden until resumed" },
  expired: { label: "Expired", hint: "Its end date has passed" },
  archived: { label: "Archived", hint: "Kept for its results" }
};

const FORMAT_DETAILS = {
  modal: "A window in the middle of the screen. Best for your main offer.",
  bar: "A slim strip at the top or bottom of the page. Best for short news like free delivery.",
  banner: "A large banner on the home page, under the highlights. Never interrupts anyone.",
  slide_in: "A small card that slides into a corner while visitors keep shopping.",
  fullscreen: "Covers the whole screen. Keep it for big launches."
};

const POSITIONS = {
  modal: [["center", "Centre of the screen"], ["bottom", "Bottom of the screen"]],
  slide_in: [["bottom-right", "Bottom right"], ["bottom-left", "Bottom left"], ["top-right", "Top right"], ["top-left", "Top left"]],
  bar: [["top", "Top of the page"], ["bottom", "Fixed to the bottom of the screen"]],
  banner: [["center", "Home page, under the highlights"]],
  fullscreen: [["center", "Whole screen"]]
};

const IMG = id => `https://images.unsplash.com/${id}?auto=format&fit=crop&w=1200&q=80`;

/** Ready-made looks and wording. Everything is editable afterwards. */
const TEMPLATES = {
  festive: {
    label: "Festive sale",
    blurb: "Deep wine and gold for Diwali, weddings and festivals.",
    content: {
      discountText: "Up to 30% off", headline: "The Festive Sparkle Sale", subheading: "Celebrate in gold-toned jewellery",
      description: "Handpicked sets, earrings and bangles for every celebration, for a limited time.",
      imageUrl: IMG("photo-1611652022419-a9419f74343d"), imageAlt: "Gold-toned festive jewellery",
      primaryText: "Shop the sale", primaryLink: "collection:Sets", secondaryText: "Maybe later", secondaryLink: ""
    },
    design: {
      bgColor: "#3b0a1e", bgColor2: "#6d1532", gradientAngle: 150, textColor: "#fff4e3", accentColor: "#e9c46a",
      buttonBg: "#e9c46a", buttonText: "#2a0a14", buttonStyle: "pill", font: "elegant", headlineSize: 34,
      imagePlacement: "left", width: 760, radius: 20, animationIn: "zoom", backdropOpacity: 60
    }
  },
  first_order: {
    label: "First-order discount",
    blurb: "A soft welcome for first-time visitors, in the store's own blues.",
    content: {
      discountText: "10% off", headline: "A little welcome gift", subheading: "Your first order, made sweeter",
      description: "Use this code at checkout on your first ShinningStones order.", showCoupon: true,
      imageUrl: "", primaryText: "Apply to my bag", primaryLink: "apply-coupon", secondaryText: "No thanks", secondaryLink: ""
    },
    design: {
      bgColor: "#eff8fe", bgColor2: "#d7edfc", gradientAngle: 160, textColor: "#282432", accentColor: "#438fc4",
      buttonBg: "#282432", buttonText: "#ffffff", buttonStyle: "solid", font: "serif", headlineSize: 32,
      imagePlacement: "none", width: 460, radius: 22, animationIn: "slide-up"
    },
    rules: { trigger: { type: "delay", delaySeconds: 8 }, audience: { visitors: "new" } },
    frequency: { mode: "visitor" }
  },
  new_arrivals: {
    label: "New arrivals",
    blurb: "Ivory and antique gold, quietly elegant.",
    content: {
      discountText: "Just in", headline: "New this week", subheading: "Fresh designs to fall for",
      description: "Delicate chains, pearl drops and everyday rings, newly added.",
      imageUrl: IMG("photo-1535632066927-ab7c9ab60908"), imageAlt: "Pearl drop earrings",
      primaryText: "See what's new", primaryLink: "home", secondaryText: "", secondaryLink: ""
    },
    design: {
      bgColor: "#fbf7f0", bgColor2: "", textColor: "#1f1d24", accentColor: "#b08d57", buttonBg: "#1f1d24",
      buttonText: "#fbf7f0", buttonStyle: "outline", font: "elegant", headlineSize: 28, imagePlacement: "top",
      width: 400, radius: 14, animationIn: "slide-side"
    },
    rules: { trigger: { type: "scroll", scrollPercent: 40 } }
  },
  limited_time: {
    label: "Limited-time offer",
    blurb: "Black and gold with a clear end date.",
    content: {
      discountText: "48 hours only", headline: "Flash offer on bestsellers", subheading: "Ends soon: don't miss out",
      description: "Our most-loved pieces at their best price, for two days only.",
      imageUrl: IMG("photo-1617038220319-276d3cfab638"), imageAlt: "Kundan necklace set",
      primaryText: "Shop bestsellers", primaryLink: "home", secondaryText: "Maybe later", secondaryLink: ""
    },
    design: {
      bgColor: "#111111", bgColor2: "#2a2418", gradientAngle: 135, textColor: "#f5efe3", accentColor: "#d4af37",
      buttonBg: "#d4af37", buttonText: "#111111", buttonStyle: "solid", font: "modern", headlineSize: 32,
      imagePlacement: "right", width: 720, radius: 10, animationIn: "fade", backdropOpacity: 65
    }
  },
  clearance: {
    label: "Clearance sale",
    blurb: "Blush and rose for last-chance pieces.",
    content: {
      discountText: "Last pieces", headline: "The clearance edit", subheading: "Final stock at special prices",
      description: "When they're gone, they're gone. Find your favourite before someone else does.",
      imageUrl: IMG("photo-1611591437281-460bfbe1220a"), imageAlt: "Layered charm bracelet",
      primaryText: "Shop clearance", primaryLink: "home", secondaryText: "", secondaryLink: ""
    },
    design: {
      bgColor: "#fff1f2", bgColor2: "#ffe4e6", gradientAngle: 120, textColor: "#3f0d1a", accentColor: "#be123c",
      buttonBg: "#be123c", buttonText: "#ffffff", buttonStyle: "pill", font: "serif", headlineSize: 32,
      imagePlacement: "top", width: 480, radius: 18, animationIn: "slide-up"
    }
  },
  free_delivery: {
    label: "Free delivery",
    blurb: "Fresh mint and teal. Lovely as a bar.",
    content: {
      discountText: "Free delivery", headline: "Free delivery on every order", subheading: "Pay by UPI or cash on delivery",
      description: "", imageUrl: "", primaryText: "Shop now", primaryLink: "home", secondaryText: "", secondaryLink: ""
    },
    design: {
      bgColor: "#ecfdf5", bgColor2: "", textColor: "#064e3b", accentColor: "#0f766e", buttonBg: "#0f766e",
      buttonText: "#ffffff", buttonStyle: "pill", font: "sans", headlineSize: 26, imagePlacement: "none",
      width: 460, radius: 16, animationIn: "slide-down"
    },
    frequency: { mode: "session" }
  },
  product_launch: {
    label: "Product launch",
    blurb: "Midnight blue and champagne for a big reveal.",
    content: {
      discountText: "Introducing", headline: "The Celeste collection", subheading: "Inspired by the night sky",
      description: "Starry crystals and moonlit silver tones, made to be noticed.",
      imageUrl: IMG("photo-1605100804763-247f67b3557e"), imageAlt: "Crystal ring",
      primaryText: "Discover the collection", primaryLink: "home", secondaryText: "Not now", secondaryLink: ""
    },
    design: {
      bgColor: "#0b1324", bgColor2: "#1e2a4a", gradientAngle: 160, textColor: "#f3ead8", accentColor: "#f1d7a7",
      buttonBg: "#f1d7a7", buttonText: "#0b1324", buttonStyle: "outline", font: "elegant", headlineSize: 44,
      imagePlacement: "left", width: 820, radius: 0, animationIn: "fade", backdropOpacity: 80
    },
    frequency: { mode: "visitor" }
  }
};

function blankCampaign() {
  return {
    id: null, updatedAt: null, status: "draft", state: "draft",
    name: "", format: "modal", template: "custom", priority: 50, startsAt: null, endsAt: null, couponCodeId: "",
    content: {
      headline: "", subheading: "", description: "", discountText: "", imageUrl: "", imageAlt: "",
      primaryText: "Shop now", primaryLink: "home", secondaryText: "", secondaryLink: "", showCoupon: false, showClose: true
    },
    design: {
      theme: "fixed", bgColor: "#ffffff", bgColor2: "", gradientAngle: 135, textColor: "#282432", accentColor: "#438fc4",
      buttonBg: "#282432", buttonText: "#ffffff", buttonStyle: "solid", font: "serif", headlineSize: 30, bodySize: 15,
      textAlign: "center", radius: 18, width: 520, position: "center", imagePlacement: "top", animationIn: "fade",
      animationOut: "fade", backdropOpacity: 55
    },
    rules: {
      trigger: { type: "delay", delaySeconds: 5, scrollPercent: 50, productViews: 2 },
      audience: { visitors: "all", account: "any", device: "any", cart: "any" },
      pages: { all: true, home: false, collections: false, products: false, cart: false, info: false, paths: [] }
    },
    frequency: { mode: "session", intervalHours: 24, maxImpressions: 0, hideAfterDismiss: true, hideAfterClick: true }
  };
}

const clamp = (n, min, max) => Math.min(max, Math.max(min, Number(n) || min));

/** Sensible sizes when a campaign changes format (e.g. a bar needs small text). */
function fitDesignToFormat(design, format) {
  const d = { ...design };
  if (!POSITIONS[format].some(([value]) => value === d.position)) d.position = POSITIONS[format][0][0];
  if (format === "bar") {
    d.headlineSize = Math.min(d.headlineSize, 16);
    d.bodySize = Math.min(d.bodySize, 14);
    if (!["fade", "slide-down", "none"].includes(d.animationIn)) d.animationIn = "slide-down";
  } else if (format === "slide_in") {
    d.width = clamp(d.width, 300, 420);
    d.headlineSize = Math.min(d.headlineSize, 26);
    if (d.imagePlacement === "left" || d.imagePlacement === "right") d.imagePlacement = "top";
  } else if (format === "banner") {
    d.width = 1100;
    if (d.imagePlacement === "top") d.imagePlacement = "right";
  } else if (format === "fullscreen") {
    d.width = clamp(d.width, 560, 900);
    d.headlineSize = Math.max(d.headlineSize, 36);
  } else {
    d.width = clamp(d.width, 360, 860);
    d.headlineSize = Math.max(d.headlineSize, 22);
  }
  return d;
}

// ---------- IST helpers ----------

/** ISO time -> "YYYY-MM-DDTHH:MM" in IST for a datetime-local input. */
function isoToIstInput(iso) {
  const ms = Date.parse(iso || "");
  return Number.isNaN(ms) ? "" : new Date(ms + IST_OFFSET_MS).toISOString().slice(0, 16);
}
/** "YYYY-MM-DDTHH:MM" typed as IST -> ISO time, or null. */
function istInputToIso(value) {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value || "")) return null;
  const ms = Date.parse(`${value}:00+05:30`);
  return Number.isNaN(ms) ? null : new Date(ms).toISOString();
}
function formatIst(iso) {
  const ms = Date.parse(iso || "");
  return Number.isNaN(ms) ? "—" : `${istFormat.format(new Date(ms))} IST`;
}
/** Today's date in IST as YYYY-MM-DD, shifted by `days`. */
function istDate(days = 0) {
  return new Date(Date.now() + IST_OFFSET_MS + days * 86400000).toISOString().slice(0, 10);
}

// ---------- Module state ----------

let ui = null; // { showToast, askConfirmation, friendlyError, getProducts, getCategories, onCountsChanged }
const st = {
  rows: [],
  stats: new Map(),
  couponOptions: [],
  filter: "all",
  rangeDays: 30,
  draft: null,
  step: 1,
  dirty: false,
  device: "desktop",
  previewTheme: "light",
  saving: false
};

const $ = id => document.getElementById(id);
let editor, form, frame, stage, scaler, frameReady, previewTimer;

const getPath = (obj, path) => path.split(".").reduce((o, k) => (o == null ? undefined : o[k]), obj);
function setPath(obj, path, value) {
  const keys = path.split(".");
  const last = keys.pop();
  let target = obj;
  for (const k of keys) {
    if (typeof target[k] !== "object" || target[k] === null) target[k] = {};
    target = target[k];
  }
  target[last] = value;
}

// ---------- Loading ----------

function rangeBounds() {
  const from = $("promoRangeFrom").value;
  const to = $("promoRangeTo").value;
  return {
    from: /^\d{4}-\d{2}-\d{2}$/.test(from) ? new Date(`${from}T00:00:00+05:30`).toISOString() : null,
    to: /^\d{4}-\d{2}-\d{2}$/.test(to) ? new Date(Date.parse(`${to}T00:00:00+05:30`) + 86400000).toISOString() : null
  };
}

async function loadList() {
  st.rows = unwrap(await supabase.rpc("admin_list_promotions")) || [];
}

async function loadStats() {
  const { from, to } = rangeBounds();
  const rows = unwrap(await supabase.rpc("admin_promotion_stats", { p_from: from, p_to: to })) || [];
  st.stats = new Map(rows.map(r => [r.campaignId, r]));
}

async function loadCouponOptions() {
  try {
    st.couponOptions = unwrap(await supabase.rpc("admin_promotion_coupon_options")) || [];
  } catch (error) {
    st.couponOptions = [];
    logDbError(error, OperationType.LIST, "admin_promotion_coupon_options");
  }
}

/** Loads campaigns and their results. Called by admin.js with the rest of the console's data. */
export async function loadPromotionsAdmin() {
  try {
    await Promise.all([loadList(), loadStats()]);
  } catch (error) {
    st.rows = [];
    st.stats = new Map();
    ui.reportError(error, OperationType.LIST, "promotional_campaigns",
      "Campaigns couldn't load. Make sure the promotional campaigns migration has been run, then refresh.");
  }
  renderTab();
}

// ---------- The campaigns tab ----------

function statsFor(id) {
  return st.stats.get(id) || {
    impressions: 0, uniqueVisitors: 0, clicks: 0, secondaryClicks: 0, copies: 0, applies: 0,
    dismissals: 0, orders: 0, revenue: 0, couponOrders: 0, codeUses: 0
  };
}
const pct = (part, whole) => (whole > 0 ? `${((part / whole) * 100).toFixed(1)}%` : "—");
const num = n => new Intl.NumberFormat("en-IN").format(Number(n) || 0);

function kpiCards(totals) {
  const clicks = totals.clicks + totals.secondaryClicks;
  const cards = [
    ["Impressions", num(totals.impressions), "Visits that saw a campaign"],
    ["Unique visitors", num(totals.uniqueVisitors), "Different browsers"],
    ["Button clicks", num(clicks), `${num(totals.copies)} codes copied`],
    ["Click-through rate", pct(clicks, totals.impressions), "Clicks ÷ impressions"],
    ["Dismissals", num(totals.dismissals), pct(totals.dismissals, totals.impressions) + " closed it"],
    ["Promo code orders", num(totals.couponOrders), "Orders that used the campaign's code"],
    ["Orders", num(totals.orders), "Completed after a click"],
    ["Revenue", formatInr(totals.revenue), "From those orders"]
  ];
  return cards.map(([label, value, sub]) => `
    <article class="kpi-card">
      <div class="kpi-label">${escapeHtml(label)}</div>
      <div class="kpi-value">${escapeHtml(value)}</div>
      <div class="kpi-sub">${escapeHtml(sub)}</div>
    </article>`).join("");
}

function windowsOverlap(a, b) {
  const aStart = Date.parse(a.startsAt || "") || -Infinity, aEnd = Date.parse(a.endsAt || "") || Infinity;
  const bStart = Date.parse(b.startsAt || "") || -Infinity, bEnd = Date.parse(b.endsAt || "") || Infinity;
  return aStart < bEnd && bStart < aEnd;
}
function pagesOverlap(a, b) {
  const pa = a.rules?.pages || {}, pb = b.rules?.pages || {};
  if (pa.all || pb.all) return true;
  return ["home", "collections", "products", "cart", "info"].some(k => pa[k] && pb[k])
    || ((pa.paths || []).length > 0 && (pb.paths || []).length > 0);
}
const slotOf = row => (FORMATS[row.format]?.overlay ? "popup" : row.format);

/** Live or scheduled campaigns that compete for the same place with the same priority. */
function conflicts() {
  const live = st.rows.filter(r => r.state === "active" || r.state === "scheduled");
  const found = [];
  for (let i = 0; i < live.length; i++) {
    for (let j = i + 1; j < live.length; j++) {
      const a = live[i], b = live[j];
      if (slotOf(a) !== slotOf(b) || a.priority !== b.priority) continue;
      if (windowsOverlap(a, b) && pagesOverlap(a, b)) found.push([a, b]);
    }
  }
  return found;
}

function stateBadge(row) {
  const s = STATES[row.state] || STATES.draft;
  return `<span class="promo-state promo-state--${escapeHtml(row.state)}" title="${escapeHtml(s.hint)}">${escapeHtml(s.label)}</span>`;
}

function scheduleText(row) {
  if (row.state === "scheduled") return `Starts ${formatIst(row.startsAt)}${row.endsAt ? ` · ends ${formatIst(row.endsAt)}` : ""}`;
  if (row.state === "expired") return `Ended ${formatIst(row.endsAt)}`;
  if (row.state === "active") return row.endsAt ? `Until ${formatIst(row.endsAt)}` : "No end date";
  if (row.startsAt || row.endsAt) {
    return [row.startsAt ? `From ${formatIst(row.startsAt)}` : "", row.endsAt ? `until ${formatIst(row.endsAt)}` : ""].filter(Boolean).join(" ");
  }
  return "No schedule";
}

function rowActions(row) {
  const id = escapeHtml(row.id);
  const btn = (action, label, cls = "") => `<button class="btn-xs ${cls}" type="button" data-promo-action="${action}" data-promo-id="${id}">${label}</button>`;
  const list = [];
  if (row.state !== "archived") list.push(btn("edit", "Edit"));
  list.push(btn("preview", "Preview"));
  if (row.state !== "draft") list.push(btn("stats", "Results"));
  if (row.state === "draft" || row.state === "paused") list.push(btn("publish", row.state === "paused" ? "Resume" : "Publish", "approve"));
  if (row.state === "active" || row.state === "scheduled") list.push(btn("pause", "Pause"));
  list.push(btn("duplicate", "Duplicate"));
  if (row.state === "archived") list.push(btn("restore", "Restore"));
  else list.push(btn("archive", "Archive"));
  if (row.state !== "active" && row.state !== "scheduled") list.push(btn("delete", "Delete", "danger"));
  return list.join("");
}

function renderTab() {
  if (!ui) return;
  const query = $("promotionSearchInput").value.trim().toLowerCase();
  const rows = st.rows.filter(r =>
    (st.filter === "all" || r.state === st.filter)
    && (!query || [r.name, r.content?.headline, FORMATS[r.format]?.label].some(v => String(v || "").toLowerCase().includes(query))));

  const totals = { impressions: 0, uniqueVisitors: 0, clicks: 0, secondaryClicks: 0, copies: 0, dismissals: 0, orders: 0, revenue: 0, couponOrders: 0 };
  for (const s of st.stats.values()) for (const k of Object.keys(totals)) totals[k] += Number(s[k]) || 0;
  $("promoKpis").innerHTML = kpiCards(totals);

  const clashes = conflicts();
  $("promoConflicts").innerHTML = clashes.length ? `
    <div class="promo-warning" role="note">
      <strong>Campaigns competing for the same spot</strong>
      <ul>${clashes.map(([a, b]) => `<li>“${escapeHtml(a.name)}” and “${escapeHtml(b.name)}” can show on the same pages at the same time with the same priority (${escapeHtml(String(a.priority))}). Visitors see one at a time: the most recently published wins. Give the one that matters more a higher priority.</li>`).join("")}</ul>
    </div>` : "";

  const wrap = $("promotionsTableWrap");
  if (!rows.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>${st.rows.length
      ? "No campaigns match this filter."
      : "No campaigns yet. Choose <strong>New campaign</strong> to create a popup, bar or banner in a few steps."}</p></div>`;
  } else {
    wrap.innerHTML = `
      <table class="admin-table promo-table">
        <thead><tr>
          <th>Campaign</th><th>Status</th><th class="num">Priority</th><th class="num">Seen</th>
          <th class="num">Clicks</th><th class="num">Orders</th><th class="num">Actions</th>
        </tr></thead>
        <tbody>${rows.map(r => {
          const s = statsFor(r.id);
          const clicks = Number(s.clicks) + Number(s.secondaryClicks);
          const warn = !r.couponValid && r.state !== "archived"
            ? `<div class="cell-warn">Its promo code ${escapeHtml(r.couponCode || "")} can't be used right now, so visitors don't see this campaign.</div>` : "";
          return `<tr>
            <td>
              <div class="cell-main">${escapeHtml(r.name)}</div>
              <div class="cell-sub">${escapeHtml(FORMATS[r.format]?.label || r.format)}${r.template !== "custom" ? ` · ${escapeHtml(TEMPLATES[r.template]?.label || r.template)}` : ""}${r.couponCode ? ` · code ${escapeHtml(r.couponCode)}` : ""}</div>
              <div class="cell-sub">By ${escapeHtml(r.createdByEmail || "a former admin")}${r.updatedByEmail && r.updatedByEmail !== r.createdByEmail ? ` · last changed by ${escapeHtml(r.updatedByEmail)}` : ""}</div>
              ${warn}
            </td>
            <td>${stateBadge(r)}<div class="cell-sub">${escapeHtml(scheduleText(r))}</div></td>
            <td class="num">${escapeHtml(String(r.priority))}</td>
            <td class="num"><div class="cell-main">${num(s.impressions)}</div><div class="cell-sub">${num(s.uniqueVisitors)} visitors</div></td>
            <td class="num"><div class="cell-main">${num(clicks)}</div><div class="cell-sub">${pct(clicks, s.impressions)} CTR</div></td>
            <td class="num"><div class="cell-main">${num(s.orders)}</div><div class="cell-sub">${escapeHtml(formatInr(s.revenue))}</div></td>
            <td class="num"><div class="table-actions wrap">${rowActions(r)}</div></td>
          </tr>`;
        }).join("")}</tbody>
      </table>`;
  }
  ui.onCountsChanged(st.rows.filter(r => r.state === "active").length);
}

// ---------- Row actions ----------

async function runAction(action, id) {
  const row = st.rows.find(r => r.id === id);
  if (!row) return;
  try {
    if (action === "edit") return openEditor(row);
    if (action === "preview") return openOnStore(row.id);
    if (action === "stats") return openStats(row);
    if (action === "duplicate") {
      const newId = unwrap(await supabase.rpc("admin_duplicate_promotion", { p_id: row.id }));
      ui.showToast(`Copied as a draft: “${row.name} (copy)”`);
      await loadPromotionsAdmin();
      const copy = st.rows.find(r => r.id === newId);
      if (copy) openEditor(copy);
      return;
    }
    if (action === "publish") {
      const starts = Date.parse(row.startsAt || "");
      const later = starts > Date.now();
      const ok = await ui.askConfirmation(
        `${row.state === "paused" ? "Resume" : "Publish"} “${row.name}”?`,
        later
          ? `It will appear on the store from ${formatIst(row.startsAt)}.`
          : "It will start appearing on the store straight away, to the visitors and pages you chose.",
        later ? "Schedule" : "Publish now");
      if (!ok) return;
      const state = unwrap(await supabase.rpc("admin_set_promotion_status", { p_id: row.id, p_action: "publish" }));
      ui.showToast(state === "scheduled" ? `“${row.name}” is scheduled` : `“${row.name}” is live`);
    } else if (action === "pause") {
      unwrap(await supabase.rpc("admin_set_promotion_status", { p_id: row.id, p_action: "pause" }));
      ui.showToast(`“${row.name}” is paused. Visitors won't see it until you resume it.`);
    } else if (action === "archive") {
      const ok = await ui.askConfirmation(`Archive “${row.name}”?`,
        "It stops showing (if it was live) and moves to Archived, with its results kept. You can restore it later as a draft.", "Archive");
      if (!ok) return;
      unwrap(await supabase.rpc("admin_set_promotion_status", { p_id: row.id, p_action: "archive" }));
      ui.showToast(`“${row.name}” archived`);
    } else if (action === "restore") {
      unwrap(await supabase.rpc("admin_set_promotion_status", { p_id: row.id, p_action: "restore" }));
      ui.showToast(`“${row.name}” restored as a draft`);
    } else if (action === "delete") {
      const ok = await ui.askConfirmation(`Delete “${row.name}” for good?`,
        "The campaign and all of its results are removed. This can't be undone. (Archive it instead to keep its results.)", "Delete");
      if (!ok) return;
      unwrap(await supabase.rpc("admin_delete_promotion", { p_id: row.id }));
      ui.showToast(`“${row.name}” deleted`);
    }
    await loadPromotionsAdmin();
  } catch (error) {
    ui.reportError(error, OperationType.UPDATE, `promotional_campaigns/${id}/${action}`);
  }
}

function openOnStore(id) {
  const url = new URL("./", window.location.href);
  url.searchParams.set("promo_preview", id);
  window.open(url.href, "_blank", "noopener");
}

// ---------- Results dialog ----------

async function openStats(row) {
  const dialog = $("promoStatsDialog");
  const { from, to } = rangeBounds();
  const s = statsFor(row.id);
  $("promoStatsTitle").textContent = row.name;
  $("promoStatsSubtitle").textContent = `${STATES[row.state]?.label || row.state} · ${FORMATS[row.format]?.label || ""} · ${from ? `${$("promoRangeFrom").value} to ${$("promoRangeTo").value || "today"} (IST)` : "All time"}`;
  $("promoStatsKpis").innerHTML = kpiCards({ ...s, revenue: Number(s.revenue) || 0 })
    + `<article class="kpi-card"><div class="kpi-label">All uses of its code</div><div class="kpi-value">${num(s.codeUses)}</div><div class="kpi-sub">Including orders not credited to this campaign</div></article>`;
  $("promoStatsDaily").innerHTML = `<div class="loading-state" role="status">Loading daily activity…</div>`;
  if (!dialog.open) dialog.showModal();
  try {
    const days = unwrap(await supabase.rpc("admin_promotion_daily", { p_id: row.id, p_from: from, p_to: to })) || [];
    if (!days.length) {
      $("promoStatsDaily").innerHTML = `<div class="admin-empty"><p>No activity in this period yet.</p></div>`;
      return;
    }
    const peak = Math.max(1, ...days.map(d => d.impressions));
    $("promoStatsDaily").innerHTML = `
      <table class="admin-table compact">
        <thead><tr><th>Day (IST)</th><th>Impressions</th><th class="num">Clicks</th><th class="num">CTR</th><th class="num">Dismissals</th><th class="num">Orders</th><th class="num">Revenue</th></tr></thead>
        <tbody>${days.map(d => `<tr>
          <td>${escapeHtml(istDay.format(new Date(`${d.day}T00:00:00Z`)))}</td>
          <td><div class="promo-bar-cell"><span style="width:${Math.round((d.impressions / peak) * 100)}%"></span><b>${num(d.impressions)}</b></div></td>
          <td class="num">${num(d.clicks)}</td>
          <td class="num">${pct(d.clicks, d.impressions)}</td>
          <td class="num">${num(d.dismissals)}</td>
          <td class="num">${num(d.orders)}</td>
          <td class="num">${escapeHtml(formatInr(d.revenue))}</td>
        </tr>`).join("")}</tbody>
      </table>`;
  } catch (error) {
    $("promoStatsDaily").innerHTML = `<div class="admin-empty"><p>${escapeHtml(ui.friendlyError(error))}</p></div>`;
    logDbError(error, OperationType.LIST, "admin_promotion_daily");
  }
}

// ---------- Editor ----------

function renderChoiceCards() {
  $("promoFormatChoices").innerHTML = Object.entries(FORMATS).map(([value, f]) => `
    <label class="choice-card">
      <input type="radio" name="promoFormat" data-k="format" value="${value}">
      <span class="fmt-art fmt-${value}" aria-hidden="true"><i></i></span>
      <strong>${escapeHtml(f.label)}</strong>
      <span>${escapeHtml(FORMAT_DETAILS[value])}</span>
    </label>`).join("");
  $("promoTemplateChoices").innerHTML = `
    <label class="choice-card">
      <input type="radio" name="promoTemplate" value="custom">
      <span class="tpl-swatch" style="background:#ffffff"><i style="background:#282432"></i><i style="background:#438fc4"></i></span>
      <strong>Start from scratch</strong><span>Your current design, in the store's own style.</span>
    </label>` + Object.entries(TEMPLATES).map(([key, t]) => `
    <label class="choice-card">
      <input type="radio" name="promoTemplate" value="${key}">
      <span class="tpl-swatch" style="background:linear-gradient(135deg, ${t.design.bgColor}, ${t.design.bgColor2 || t.design.bgColor})"><i style="background:${t.design.accentColor}"></i><i style="background:${t.design.buttonBg}"></i></span>
      <strong>${escapeHtml(t.label)}</strong><span>${escapeHtml(t.blurb)}</span>
    </label>`).join("");
}

function destinationField(kind) {
  const box = form.querySelector(`[data-dest="${kind}"]`);
  box.insertAdjacentHTML("beforeend", `
    <div class="dest-row">
      <select class="admin-select" data-dest-type="${kind}" aria-label="${kind === "primary" ? "Main" : "Second"} button destination">
        <option value="">Just close the campaign</option>
        <option value="home">Home page</option>
        <option value="collection">A collection</option>
        <option value="product">A product</option>
        <option value="page">An information page</option>
        <option value="apply-coupon">Apply the promo code to the bag</option>
        <option value="path">Another address on this site</option>
      </select>
      <select class="admin-select" data-dest-choice="${kind}" hidden aria-label="Which one"></select>
      <input class="admin-input" data-dest-path="${kind}" type="text" maxlength="200" placeholder="/?category=Rings" hidden aria-label="Address on this site">
    </div>`);
}

function fillDestination(kind) {
  const dest = st.draft.content[`${kind}Link`] || "";
  const type = dest.includes(":") ? dest.split(":")[0] : dest;
  const value = dest.includes(":") ? dest.slice(dest.indexOf(":") + 1) : "";
  const typeEl = form.querySelector(`[data-dest-type="${kind}"]`);
  const choiceEl = form.querySelector(`[data-dest-choice="${kind}"]`);
  const pathEl = form.querySelector(`[data-dest-path="${kind}"]`);
  typeEl.value = type;
  const options = type === "collection" ? ui.getCategories().map(c => [c.slug, `${c.name}${c.visible === false ? " (hidden)" : ""}`])
    : type === "product" ? ui.getProducts().slice().sort((a, b) => a.name.localeCompare(b.name)).map(p => [p.id, `${p.name}${p.active ? "" : " (hidden)"}`])
      : type === "page" ? Object.entries(INFO_PAGES) : [];
  choiceEl.hidden = !options.length;
  choiceEl.innerHTML = options.map(([v, label]) => `<option value="${escapeHtml(v)}">${escapeHtml(label)}</option>`).join("");
  if (options.length) choiceEl.value = options.some(([v]) => v === value) ? value : options[0][0];
  pathEl.hidden = type !== "path";
  if (type === "path") pathEl.value = value;
}

function readDestination(kind) {
  const type = form.querySelector(`[data-dest-type="${kind}"]`).value;
  if (!type || type === "home" || type === "apply-coupon") return type;
  if (type === "path") {
    let path = form.querySelector(`[data-dest-path="${kind}"]`).value.trim();
    if (path && !path.startsWith("/")) path = `/${path}`;
    return `path:${path || "/"}`;
  }
  const choice = form.querySelector(`[data-dest-choice="${kind}"]`).value;
  return choice ? `${type}:${choice}` : "";
}

function fillCouponSelect() {
  const select = $("promoCouponSelect");
  const current = st.draft.couponCodeId || "";
  const options = st.couponOptions.map(o => [o.id, `${o.code} — ${o.terms}${o.ready ? "" : " · coupon campaign not running"}`]);
  if (current && !options.some(([id]) => id === current)) {
    const row = st.rows.find(r => r.id === st.draft.id);
    options.unshift([current, `${row?.couponCode || "Previous code"} — no longer available`]);
  }
  select.innerHTML = `<option value="">No promo code</option>` + options
    .map(([id, label]) => `<option value="${escapeHtml(id)}">${escapeHtml(label)}</option>`).join("");
  select.value = current;
  updateCouponHint();
}

function couponOption(id) {
  return st.couponOptions.find(o => o.id === id) || null;
}

function updateCouponHint() {
  const id = st.draft.couponCodeId;
  const option = couponOption(id);
  $("promoCouponHint").textContent = !id
    ? (st.couponOptions.length
      ? "Optional. Discounts are always worked out at checkout, never by the campaign."
      : "No shared promo codes yet. Create one under Marketing → Promo codes (a code that can be used more than once).")
    : !option ? "This code can no longer be used. Choose another code or none."
      : option.ready ? `Visitors see ${option.code} (${option.terms}). It's checked again at checkout.`
        : `The coupon campaign “${option.campaignName}” isn't running. Start it under Marketing → Promo codes before publishing.`;
}

function fillForm() {
  const d = st.draft;
  for (const el of form.querySelectorAll("[data-k]")) {
    const value = getPath(d, el.dataset.k);
    if (el.type === "checkbox") el.checked = Boolean(value);
    else if (el.type === "radio") el.checked = el.value === value;
    else if (el.type === "color") el.value = /^#[0-9a-f]{6}$/i.test(value || "") ? value : (el.dataset.k === "design.bgColor2" ? d.design.bgColor : "#ffffff");
    else if (el.id !== "promoCouponSelect") el.value = value ?? "";
  }
  for (const el of form.querySelectorAll("[data-hex-for]")) el.value = getPath(d, el.dataset.hexFor) || "";
  $("promoGradientToggle").checked = Boolean(d.design.bgColor2);
  for (const radio of form.querySelectorAll('input[name="promoTemplate"]')) radio.checked = radio.value === d.template;
  $("promoPathsInput").value = (d.rules.pages.paths || []).join("\n");
  $("promoStartsAt").value = isoToIstInput(d.startsAt);
  $("promoEndsAt").value = isoToIstInput(d.endsAt);
  fillDestination("primary");
  fillDestination("secondary");
  fillCouponSelect();
  syncDependentFields();
}

/** Shows only the fields that apply to the chosen format and options. */
function syncDependentFields() {
  const d = st.draft;
  const overlay = FORMATS[d.format].overlay;
  const select = $("promoPositionSelect");
  select.innerHTML = POSITIONS[d.format].map(([v, label]) => `<option value="${v}">${escapeHtml(label)}</option>`).join("");
  select.value = d.design.position;
  $("promoPositionField").hidden = POSITIONS[d.format].length < 2;
  $("promoWidthField").hidden = d.format === "bar" || d.format === "banner";
  $("promoBackdropField").hidden = !(d.format === "modal" || d.format === "fullscreen");
  $("promoImagePlacementField").hidden = d.format === "bar";
  $("promoShowCloseField").hidden = overlay;
  $("promoTriggerSection").hidden = !overlay;
  $("promoTriggerNote").hidden = overlay;
  $("promoPagesSection").hidden = d.format === "banner";
  $("promoBannerPagesNote").hidden = d.format !== "banner";
  form.querySelectorAll("[data-overlay-only]").forEach(el => { el.hidden = !overlay; });
  const all = Boolean(d.rules.pages.all);
  form.querySelectorAll("[data-page-option]").forEach(el => {
    el.disabled = all;
    el.closest("label")?.classList.toggle("is-disabled", all);
  });
  $("promoGradientColor").disabled = !d.design.bgColor2;
  $("promoGradientAngleField").hidden = !d.design.bgColor2;
  for (const out of form.querySelectorAll("[data-out-for]")) {
    out.textContent = `${getPath(d, out.dataset.outFor)}${out.dataset.unit || "°"}`;
  }
  const thumb = $("promoImageThumb");
  const url = safeImageUrl(d.content.imageUrl);
  thumb.hidden = !url;
  if (url) thumb.src = url;
  $("promoImageRemove").hidden = !d.content.imageUrl;
  const start = $("promoStartsAt").value, end = $("promoEndsAt").value;
  $("promoScheduleSummary").textContent = start || end
    ? `Visitors can see it ${start ? `from ${formatIst(istInputToIso(start))}` : "as soon as it's published"}${end ? ` until ${formatIst(istInputToIso(end))}` : ", with no end date"}. It starts and stops on its own.`
    : "Shows as soon as it's published, until you pause or archive it.";
  $("promoOpenOnStoreBtn").disabled = !d.id;
  $("promoOpenOnStoreHint").textContent = !d.id ? "Save the campaign first."
    : st.dirty ? "You have unsaved changes: the store preview shows the last saved version." : "";
}

function onFieldChange(el) {
  const d = st.draft;
  if (el.name === "promoTemplate") {
    applyTemplate(el.value);
    return;
  }
  if (el.dataset.k) {
    let value;
    if (el.type === "checkbox") value = el.checked;
    else if (el.type === "radio") {
      if (!el.checked) return;
      value = el.value;
    } else if (el.dataset.type === "int") {
      value = el.value === "" ? null : Number.parseInt(el.value, 10);
      if (Number.isNaN(value)) value = null;
    } else value = el.value;
    setPath(d, el.dataset.k, value);
    if (el.dataset.k === "format") d.design = fitDesignToFormat(d.design, d.format);
    if (el.type === "color") {
      const hex = form.querySelector(`[data-hex-for="${el.dataset.k}"]`);
      if (hex) hex.value = value;
    }
    if (el.dataset.k === "couponCodeId") updateCouponHint();
  } else if (el.dataset.hexFor) {
    const hex = el.value.trim().toLowerCase();
    if (/^#[0-9a-f]{6}$/.test(hex)) {
      setPath(d, el.dataset.hexFor, hex);
      const picker = form.querySelector(`input[type="color"][data-k="${el.dataset.hexFor}"]`);
      if (picker) picker.value = hex;
      if (el.dataset.hexFor === "design.bgColor2") $("promoGradientToggle").checked = true;
    }
  } else if (el.id === "promoGradientToggle") {
    d.design.bgColor2 = el.checked ? ($("promoGradientColor").value || d.design.accentColor) : "";
    form.querySelector('[data-hex-for="design.bgColor2"]').value = d.design.bgColor2;
  } else if (el.id === "promoPathsInput") {
    d.rules.pages.paths = el.value.split(/\n|,/).map(s => s.trim()).filter(Boolean).slice(0, 10);
  } else if (el.id === "promoStartsAt") {
    d.startsAt = istInputToIso(el.value);
  } else if (el.id === "promoEndsAt") {
    d.endsAt = istInputToIso(el.value);
  } else if (el.dataset.destType || el.dataset.destChoice || el.dataset.destPath !== undefined) {
    const kind = el.dataset.destType || el.dataset.destChoice || el.dataset.destPath;
    if (el.dataset.destType) {
      d.content[`${kind}Link`] = el.value === "collection" || el.value === "product" || el.value === "page" ? `${el.value}:` : el.value === "path" ? "path:/" : el.value;
      fillDestination(kind);
    }
    d.content[`${kind}Link`] = readDestination(kind);
    if (d.content[`${kind}Link`] === "apply-coupon" && !d.couponCodeId) {
      $("promoEditorError").textContent = "Choose the promo code to apply (above), so this button can work.";
    }
  } else {
    return;
  }
  markDirty();
  if (el.dataset.k === "format" || el.id === "promoGradientToggle") fillForm();
  else syncDependentFields();
  schedulePreview();
}

async function applyTemplate(key) {
  const d = st.draft;
  if (key === d.template) return;
  if (key === "custom") {
    d.template = "custom";
    markDirty();
    return;
  }
  const t = TEMPLATES[key];
  if (!t) return;
  if (d.content.headline.trim() && d.template !== "custom") {
    const ok = await ui.askConfirmation(`Use the “${t.label}” template?`,
      "Its wording and colours replace the current ones. You can edit everything afterwards.", "Use template");
    if (!ok) {
      for (const radio of form.querySelectorAll('input[name="promoTemplate"]')) radio.checked = radio.value === d.template;
      return;
    }
  }
  const blank = blankCampaign();
  d.template = key;
  d.content = { ...blank.content, ...t.content, showCoupon: Boolean(t.content.showCoupon) };
  // A template that applies the code still needs one picked; until then the button just closes.
  if (d.content.primaryLink === "apply-coupon" && !d.couponCodeId) {
    const ready = st.couponOptions.find(o => o.ready);
    if (ready) d.couponCodeId = ready.id;
    else d.content.primaryLink = "home";
  }
  d.design = fitDesignToFormat({ ...blank.design, ...t.design }, d.format);
  if (t.rules?.trigger) d.rules.trigger = { ...d.rules.trigger, ...t.rules.trigger };
  if (t.rules?.audience) d.rules.audience = { ...d.rules.audience, ...t.rules.audience };
  if (t.frequency) d.frequency = { ...d.frequency, ...t.frequency };
  if (!d.name.trim()) d.name = `${t.label} — ${istDate().slice(0, 7)}`;
  markDirty();
  fillForm();
  schedulePreview();
  ui.showToast(`“${t.label}” applied. Change the wording in the next step.`);
}

function markDirty() {
  st.dirty = true;
  updateHeader();
}

function updateHeader() {
  const d = st.draft;
  const state = STATES[d.state] || STATES.draft;
  $("promoEditorTitle").textContent = d.id ? `Edit “${d.name || "Untitled campaign"}”` : "New campaign";
  $("promoEditorSubtitle").textContent = `${state.label} · ${state.hint}${st.dirty ? " · unsaved changes" : ""}`;
  const isLive = d.status === "published";
  $("promoSaveDraftBtn").textContent = isLive ? "Save changes" : "Save draft";
  $("promoPublishBtn").textContent = isLive ? "Save & keep live"
    : d.startsAt && Date.parse(d.startsAt) > Date.now() ? "Schedule" : d.status === "paused" ? "Resume" : "Publish now";
}

function goToStep(step) {
  st.step = clamp(step, 1, 8);
  form.querySelectorAll("[data-step-panel]").forEach(p => { p.hidden = Number(p.dataset.stepPanel) !== st.step; });
  $("promoSteps").querySelectorAll("[data-step]").forEach(b => {
    const n = Number(b.dataset.step);
    b.classList.toggle("active", n === st.step);
    b.classList.toggle("done", n < st.step);
    b.setAttribute("aria-current", n === st.step ? "step" : "false");
  });
  $("promoBackBtn").disabled = st.step === 1;
  $("promoNextBtn").hidden = st.step === 8;
  $("promoPublishBtn").hidden = st.step !== 8;
  editor.querySelector(".promo-editor-main").classList.toggle("preview-focus", st.step === 7);
  if (st.step === 8) renderSummary();
  form.querySelector(`[data-step-panel="${st.step}"] legend`)?.scrollIntoView({ block: "nearest" });
  requestAnimationFrame(layoutFrame);
}

/** What must be fixed before visitors can see it: [step, message]. The database checks the same things. */
function publishProblems(d) {
  const problems = [];
  const c = d.content;
  if (sanitizeText(d.name, 80).length < 2) problems.push([3, "Give the campaign a name (only admins see it)."]);
  if (!c.headline.trim()) problems.push([3, "Add a headline."]);
  if (c.primaryLink && !c.primaryText.trim()) problems.push([3, "Add the text of the main button."]);
  if (c.secondaryLink && !c.secondaryText.trim()) problems.push([3, "Add the text of the second button."]);
  if ((c.showCoupon || c.primaryLink === "apply-coupon" || c.secondaryLink === "apply-coupon") && !d.couponCodeId) {
    problems.push([3, "Choose the promo code to show, or turn the coupon off."]);
  } else if (d.couponCodeId && !couponOption(d.couponCodeId)?.ready) {
    problems.push([3, "The chosen promo code can't be used right now. Start its coupon campaign under Marketing → Promo codes, or choose another code."]);
  }
  if (c.imageUrl && !safeImageUrl(c.imageUrl)) problems.push([3, "The image address must start with https:// (or upload the image instead)."]);
  if (d.startsAt && d.endsAt && Date.parse(d.endsAt) <= Date.parse(d.startsAt)) problems.push([6, "The end must be after the start."]);
  if (d.endsAt && Date.parse(d.endsAt) <= Date.now()) problems.push([6, "The end date has passed. Choose a later end date."]);
  const p = d.rules.pages;
  if (d.format !== "banner" && !(p.all || p.home || p.collections || p.products || p.cart || p.info || (p.paths || []).length)) {
    problems.push([5, "Choose at least one page to show the campaign on."]);
  }
  return problems;
}

function summaryLines(d) {
  const t = d.rules.trigger, a = d.rules.audience, p = d.rules.pages, f = d.frequency;
  const overlay = FORMATS[d.format].overlay;
  const trigger = !overlay ? "As soon as the page loads"
    : { load: "As soon as the page loads", delay: `After ${t.delaySeconds} seconds`, scroll: `After scrolling ${t.scrollPercent}% of the page`,
      exit: "When the mouse heads to leave the page (computers)", product_views: `After viewing ${t.productViews} products`,
      add_to_cart: "Right after adding something to the bag" }[t.type];
  const who = [
    { all: "Everyone", new: "First-time visitors", returning: "Returning visitors" }[a.visitors],
    { any: "", signed_in: "signed in", signed_out: "not signed in" }[a.account],
    { any: "", mobile: "on phones", desktop: "on computers" }[a.device],
    { any: "", has_items: "with items in their bag", empty: "with an empty bag" }[a.cart]
  ].filter(Boolean).join(", ");
  const pages = d.format === "banner" ? "Home page" : p.all ? "Every page"
    : [p.home && "Home", p.collections && "Collections", p.products && "Product pages", p.cart && "Bag (after closing it)",
      p.info && "Info pages", ...(p.paths || [])].filter(Boolean).join(", ") || "None chosen";
  const how = { session: "Once per visit", visitor: "Only once per visitor", interval: `At most every ${f.intervalHours} hours`, every_page: "On every page" }[f.mode]
    + (f.maxImpressions ? `, never more than ${f.maxImpressions} times` : "")
    + (f.hideAfterDismiss ? "; not again after closing" : "") + (f.hideAfterClick ? "; not again after clicking" : "");
  const coupon = d.couponCodeId ? (couponOption(d.couponCodeId)?.code || "Selected code") + (d.content.showCoupon ? " (shown with Copy)" : "") : "None";
  return [
    ["Format", FORMATS[d.format].label],
    ["Headline", d.content.headline || "—"],
    ["Main button", d.content.primaryText ? `“${d.content.primaryText}” → ${describeDestination(d.content.primaryLink)}` : "None"],
    ["Promo code", coupon],
    ["Shows", trigger],
    ["To", who],
    ["On", pages],
    ["How often", how],
    ["Schedule", `${d.startsAt ? formatIst(d.startsAt) : "When published"} → ${d.endsAt ? formatIst(d.endsAt) : "no end date"}`],
    ["Priority", String(d.priority ?? 50)]
  ];
}

function renderSummary() {
  const d = st.draft;
  $("promoSummary").innerHTML = summaryLines(d)
    .map(([k, v]) => `<li><span>${escapeHtml(k)}</span><strong>${escapeHtml(v)}</strong></li>`).join("");
  const problems = publishProblems(d);
  $("promoChecklist").innerHTML = problems.length
    ? problems.map(([step, msg]) => `<li class="todo"><button class="link-btn" type="button" data-goto-step="${step}">Step ${step}</button> ${escapeHtml(msg)}</li>`).join("")
    : `<li class="ok">Everything's ready. ${d.status === "published" ? "Saving updates the live campaign right away." : "Publishing makes it visible to the visitors and pages you chose."}</li>`;
  updateHeader();
}

function savePayload() {
  const d = st.draft;
  return {
    name: sanitizeText(d.name, 80),
    format: d.format,
    template: d.template,
    priority: d.priority ?? 50,
    startsAt: d.startsAt,
    endsAt: d.endsAt,
    couponCodeId: d.couponCodeId || null,
    content: d.content,
    design: d.design,
    rules: d.rules,
    frequency: d.frequency,
    expectedUpdatedAt: d.updatedAt || null
  };
}

async function saveDraft({ announce = true } = {}) {
  const d = st.draft;
  const errorEl = $("promoEditorError");
  errorEl.textContent = "";
  if (sanitizeText(d.name, 80).length < 2) {
    errorEl.textContent = "Give the campaign a name of 2–80 characters (only admins see it).";
    goToStep(3);
    form.querySelector('[data-k="name"]').focus();
    return false;
  }
  if (d.status === "published" && announce) {
    const ok = await ui.askConfirmation("Update the live campaign?", "Visitors will see your changes on their next page view.", "Save changes");
    if (!ok) return false;
  }
  st.saving = true;
  setBusy(true);
  try {
    const id = unwrap(await supabase.rpc("admin_save_promotion", { p_id: d.id, p_campaign: savePayload() }));
    d.id = id;
    await loadList();
    const row = st.rows.find(r => r.id === id);
    if (row) Object.assign(d, { updatedAt: row.updatedAt, status: row.status, state: row.state });
    st.dirty = false;
    updateHeader();
    syncDependentFields();
    renderTab();
    if (announce) ui.showToast(d.status === "published" ? "Changes saved and live" : "Draft saved. Customers can't see it until you publish.");
    return true;
  } catch (error) {
    errorEl.textContent = ui.friendlyError(error);
    logDbError(error, OperationType.WRITE, "admin_save_promotion");
    return false;
  } finally {
    st.saving = false;
    setBusy(false);
  }
}

async function publishFromEditor() {
  const d = st.draft;
  const problems = publishProblems(d);
  if (problems.length) {
    renderSummary();
    $("promoEditorError").textContent = "Fix the items in the checklist first.";
    return;
  }
  if (d.status === "published") {
    if (await saveDraft()) closeEditor(true);
    return;
  }
  const later = d.startsAt && Date.parse(d.startsAt) > Date.now();
  const ok = await ui.askConfirmation(
    later ? `Schedule “${d.name}”?` : `Publish “${d.name}”?`,
    later ? `It will appear on the store from ${formatIst(d.startsAt)}${d.endsAt ? ` until ${formatIst(d.endsAt)}` : ""}.`
      : "It will start appearing on the store straight away, to the visitors and pages you chose.",
    later ? "Schedule" : "Publish now");
  if (!ok) return;
  if (!(await saveDraft({ announce: false }))) return;
  setBusy(true);
  try {
    const state = unwrap(await supabase.rpc("admin_set_promotion_status", { p_id: d.id, p_action: "publish" }));
    ui.showToast(state === "scheduled" ? `“${d.name}” is scheduled for ${formatIst(d.startsAt)}` : `“${d.name}” is live on the store`);
    closeEditor(true);
    await loadPromotionsAdmin();
  } catch (error) {
    $("promoEditorError").textContent = ui.friendlyError(error);
    logDbError(error, OperationType.UPDATE, "admin_set_promotion_status");
  } finally {
    setBusy(false);
  }
}

function setBusy(busy) {
  for (const id of ["promoSaveDraftBtn", "promoPublishBtn", "promoNextBtn", "promoBackBtn"]) $(id).disabled = busy;
  if (!busy) $("promoBackBtn").disabled = st.step === 1;
}

async function openEditor(row = null) {
  const blank = blankCampaign();
  st.draft = row ? {
    ...blank,
    id: row.id, updatedAt: row.updatedAt, status: row.status, state: row.state,
    name: row.name, format: row.format, template: row.template, priority: row.priority,
    startsAt: row.startsAt, endsAt: row.endsAt, couponCodeId: row.couponCodeId || "",
    content: { ...blank.content, ...row.content },
    design: { ...blank.design, ...row.design },
    rules: {
      trigger: { ...blank.rules.trigger, ...row.rules?.trigger },
      audience: { ...blank.rules.audience, ...row.rules?.audience },
      pages: { ...blank.rules.pages, ...row.rules?.pages }
    },
    frequency: { ...blank.frequency, ...row.frequency }
  } : blank;
  st.dirty = false;
  $("promoEditorError").textContent = "";
  await loadCouponOptions();
  fillForm();
  updateHeader();
  if (!editor.open) editor.showModal();
  goToStep(row ? 3 : 1);
  schedulePreview(true);
}

async function closeEditor(force = false) {
  if (!force && st.dirty) {
    const ok = await ui.askConfirmation("Close without saving?", "Your changes to this campaign will be lost.", "Discard changes");
    if (!ok) return;
  }
  st.dirty = false;
  if (editor.open) editor.close();
}

async function uploadImage(file) {
  const button = $("promoImageUpload").closest("label");
  button.classList.add("is-busy");
  try {
    const url = await uploadPromotionImage(file);
    st.draft.content.imageUrl = url;
    if (!st.draft.content.imageAlt) st.draft.content.imageAlt = sanitizeText(file.name.replace(/\.[a-z0-9]+$/i, "").replace(/[-_]+/g, " "), 140);
    if (st.draft.design.imagePlacement === "none") st.draft.design.imagePlacement = st.draft.format === "banner" ? "right" : "top";
    markDirty();
    fillForm();
    schedulePreview();
    ui.showToast("Image uploaded");
  } catch (error) {
    ui.showToast(error instanceof Error ? error.message : "Upload failed", true);
  } finally {
    button.classList.remove("is-busy");
    $("promoImageUpload").value = "";
  }
}

// ---------- Live preview (iframe, same renderer as the store) ----------

const MOCK_CSS = `
  *{box-sizing:border-box} body{margin:0;font-family:Inter,system-ui,-apple-system,"Segoe UI",sans-serif;color:#282432;background:#fff}
  [data-theme="dark"] body{background:#0e141b;color:#ece8f2}
  .top-note{padding:9px 16px;background:#244b66;color:#fff;text-align:center;font-size:12px;letter-spacing:.03em}
  [data-theme="dark"] .top-note{background:#0f2638}
  .m-head{display:flex;align-items:center;gap:20px;padding:14px 24px;border-bottom:1px solid #e4edf5}
  [data-theme="dark"] .m-head{border-color:#243140}
  .m-logo{height:40px;width:auto} [data-theme="dark"] .m-logo{filter:invert(1)}
  .m-search{flex:1;max-width:420px;height:38px;border-radius:999px;background:#eff8fe} [data-theme="dark"] .m-search{background:#151e28}
  .m-icons{margin-left:auto;display:flex;gap:10px}.m-icons i{width:30px;height:30px;border-radius:50%;background:#edf7ff} [data-theme="dark"] .m-icons i{background:#1a2532}
  main{max-width:1240px;margin:auto;padding:20px 24px}
  .m-hero{height:300px;border-radius:14px;background:linear-gradient(110deg,#eff9ff,#d7edfc);display:flex;flex-direction:column;justify-content:center;padding:0 48px;margin-bottom:24px}
  [data-theme="dark"] .m-hero{background:linear-gradient(110deg,#151e28,#1a2532)}
  .m-hero b{font:500 44px/1.05 Georgia,serif}.m-hero span{margin-top:10px;opacity:.7}
  .m-grid{display:grid;grid-template-columns:repeat(4,1fr);gap:18px}
  .m-card{border-radius:12px;overflow:hidden;border:1px solid #e4edf5} [data-theme="dark"] .m-card{border-color:#243140}
  .m-card i{display:block;aspect-ratio:1;background:#edf7ff} [data-theme="dark"] .m-card i{background:#1a2532}
  .m-card b{display:block;margin:10px 12px 4px;height:10px;width:70%;border-radius:4px;background:#e4edf5}
  .m-card s{display:block;margin:0 12px 14px;height:10px;width:35%;border-radius:4px;background:#cfe3f3}
  [data-theme="dark"] .m-card b,[data-theme="dark"] .m-card s{background:#243140}
  @media (max-width:640px){.m-search{display:none}.m-hero{height:220px;padding:0 22px}.m-hero b{font-size:30px}.m-grid{grid-template-columns:repeat(2,1fr)}main{padding:14px}}
`;
const MOCK_HTML = `
  <div class="top-note" id="topNoteBanner">A little sparkle for you — <strong>free delivery on every order</strong></div>
  <div class="m-head"><img class="m-logo" src="logo.png" alt=""><span class="m-search"></span><span class="m-icons"><i></i><i></i><i></i></span></div>
  <main>
    <div class="m-hero"><b>A little<br>more sparkle.</b><span>Your store's home page</span></div>
    <div class="promo-banner-slot" id="promoBannerSlot"></div>
    <div class="m-grid">${"<div class=\"m-card\"><i></i><b></b><s></s></div>".repeat(8)}</div>
  </main>`;

function setupFrame() {
  stage = $("promoPreviewStage");
  scaler = document.createElement("div");
  scaler.className = "promo-preview-scaler";
  stage.append(scaler);
  scaler.append(frame);
  const base = escapeHtml(new URL("./", window.location.href).href);
  frameReady = new Promise(resolve => frame.addEventListener("load", resolve, { once: true }));
  frame.srcdoc = `<!DOCTYPE html><html lang="en" data-theme="light"><head><meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1"><base href="${base}">
    <link rel="stylesheet" href="promotions.css"><style>${MOCK_CSS}</style></head><body>${MOCK_HTML}</body></html>`;
  new ResizeObserver(layoutFrame).observe(stage);
}

function layoutFrame() {
  if (!stage || !editor?.open) return;
  const [w, h] = st.device === "mobile" ? [390, 800] : [1280, 820];
  const box = stage.getBoundingClientRect();
  if (!box.width) return;
  const scale = Math.min(1, (box.width - 16) / w, (Math.max(box.height, 320) - 16) / h);
  frame.style.width = `${w}px`;
  frame.style.height = `${h}px`;
  frame.style.transform = `scale(${scale})`;
  scaler.style.width = `${Math.round(w * scale)}px`;
  scaler.style.height = `${Math.round(h * scale)}px`;
}

function schedulePreview(immediate = false) {
  clearTimeout(previewTimer);
  previewTimer = setTimeout(renderPreview, immediate ? 0 : 150);
}

function previewCampaign() {
  const d = st.draft;
  const option = couponOption(d.couponCodeId);
  return {
    id: d.id || "draft",
    format: d.format,
    content: d.content,
    design: d.design,
    coupon: d.couponCodeId ? { code: option?.code || "YOURCODE", terms: option?.terms || "" } : (d.content.showCoupon ? { code: "YOURCODE", terms: "Choose a promo code in step 3" } : null)
  };
}

async function renderPreview() {
  if (!st.draft) return;
  await frameReady;
  const doc = frame.contentDocument;
  if (!doc?.body) return;
  doc.documentElement.dataset.theme = st.previewTheme;
  doc.querySelectorAll(".promo").forEach(n => n.remove());
  const note = doc.getElementById("topNoteBanner");
  note.hidden = false;
  doc.body.style.paddingBottom = "";

  const built = renderPromotion(previewCampaign(), { doc, uid: "editor-preview" });
  const root = built.root;
  root.addEventListener("click", async event => {
    if (event.target.closest("a")) event.preventDefault();
    const copy = event.target.closest("[data-promo-copy]");
    if (copy) {
      copy.textContent = "Copied!";
      copy.classList.add("copied");
      return;
    }
    if (event.target.closest("[data-promo-dismiss], [data-promo-action]")) {
      await animateOut(root);
      root.remove();
      setTimeout(() => schedulePreview(true), 700);
    }
  });
  if (st.draft.format === "bar") {
    if (st.draft.design.position === "top") {
      root.style.minHeight = `${note.offsetHeight}px`;
      built.card.style.minHeight = "inherit";
      note.before(root);
      note.hidden = true;
    } else {
      doc.body.append(root);
      doc.body.style.paddingBottom = `${root.offsetHeight}px`;
    }
  } else if (st.draft.format === "banner") {
    doc.getElementById("promoBannerSlot").append(root);
  } else {
    doc.body.append(root);
    if (root.tagName === "DIALOG") root.show();
  }
  layoutFrame();
}

// ---------- Setup ----------

/**
 * Wires up the Campaigns tab. `deps` comes from admin.js:
 *   showToast, askConfirmation, friendlyError, reportError, getProducts, onCountsChanged(activeCount)
 */
export function initPromotionsAdmin(deps) {
  ui = deps;
  editor = $("promoEditorDialog");
  form = $("promoEditorForm");
  frame = $("promoPreviewFrame");
  renderChoiceCards();
  destinationField("primary");
  destinationField("secondary");
  setupFrame();

  $("promoRangeFrom").value = istDate(-29);
  $("promoRangeTo").value = istDate(0);

  $("newPromotionBtn").addEventListener("click", () => openEditor(null));
  $("promotionSearchInput").addEventListener("input", renderTab);
  $("promotionStatusFilters").addEventListener("click", event => {
    const btn = event.target.closest("[data-promo-filter]");
    if (!btn) return;
    st.filter = btn.dataset.promoFilter;
    $("promotionStatusFilters").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
    renderTab();
  });
  const reloadStats = async () => {
    try {
      await loadStats();
    } catch (error) {
      ui.reportError(error, OperationType.LIST, "admin_promotion_stats");
    }
    renderTab();
  };
  $("promoRangePresets").addEventListener("click", event => {
    const btn = event.target.closest("[data-range-days]");
    if (!btn) return;
    const days = Number(btn.dataset.rangeDays);
    $("promoRangeFrom").value = days ? istDate(-(days - 1)) : "";
    $("promoRangeTo").value = days ? istDate(0) : "";
    $("promoRangePresets").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
    reloadStats();
  });
  for (const id of ["promoRangeFrom", "promoRangeTo"]) {
    $(id).addEventListener("change", () => {
      $("promoRangePresets").querySelectorAll("button").forEach(b => b.classList.remove("active"));
      reloadStats();
    });
  }
  $("promotionsTableWrap").addEventListener("click", event => {
    const btn = event.target.closest("[data-promo-action]");
    if (btn) runAction(btn.dataset.promoAction, btn.dataset.promoId);
  });

  // Typing updates the preview as you go; choices (radios, boxes, lists, dates) update when they change.
  // Each field is handled by exactly one of the two events.
  const typed = el => el.tagName === "TEXTAREA" || ["text", "url", "number", "range", "color", "search"].includes(el.type);
  form.addEventListener("input", event => {
    if (typed(event.target)) onFieldChange(event.target);
  });
  form.addEventListener("change", event => {
    if (!typed(event.target)) onFieldChange(event.target);
  });
  form.addEventListener("submit", event => event.preventDefault());
  form.addEventListener("click", event => {
    const goto = event.target.closest("[data-goto-step]");
    if (goto) goToStep(Number(goto.dataset.gotoStep));
  });
  $("promoSteps").addEventListener("click", event => {
    const btn = event.target.closest("[data-step]");
    if (btn) goToStep(Number(btn.dataset.step));
  });
  $("promoBackBtn").addEventListener("click", () => goToStep(st.step - 1));
  $("promoNextBtn").addEventListener("click", () => {
    if (st.step === 3 && sanitizeText(st.draft.name, 80).length < 2) {
      $("promoEditorError").textContent = "Give the campaign a name (only admins see it).";
      form.querySelector('[data-k="name"]').focus();
      return;
    }
    $("promoEditorError").textContent = "";
    goToStep(st.step + 1);
  });
  $("promoSaveDraftBtn").addEventListener("click", () => saveDraft());
  $("promoPublishBtn").addEventListener("click", publishFromEditor);
  $("closePromoEditor").addEventListener("click", () => closeEditor());
  editor.addEventListener("cancel", event => {
    event.preventDefault();
    closeEditor();
  });
  $("promoOpenOnStoreBtn").addEventListener("click", () => {
    if (st.draft?.id) openOnStore(st.draft.id);
  });
  $("promoImageUpload").addEventListener("change", event => {
    const file = event.target.files?.[0];
    if (file) uploadImage(file);
  });
  $("promoImageRemove").addEventListener("click", () => {
    st.draft.content.imageUrl = "";
    markDirty();
    fillForm();
    schedulePreview();
  });
  $("promoDeviceToggle").addEventListener("click", event => {
    const btn = event.target.closest("[data-device]");
    if (!btn) return;
    st.device = btn.dataset.device;
    $("promoDeviceToggle").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
    layoutFrame();
    schedulePreview(true);
  });
  $("promoThemeToggle").addEventListener("click", event => {
    const btn = event.target.closest("[data-preview-theme]");
    if (!btn) return;
    st.previewTheme = btn.dataset.previewTheme;
    $("promoThemeToggle").querySelectorAll("button").forEach(b => b.classList.toggle("active", b === btn));
    schedulePreview(true);
  });
  $("promoReplayBtn").addEventListener("click", () => schedulePreview(true));
  $("closePromoStats").addEventListener("click", () => $("promoStatsDialog").close());
}
