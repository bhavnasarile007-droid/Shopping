import {
  CATEGORY_SLUG,
  DEFAULT_CATEGORIES,
  DEFAULT_PRODUCTS,
  DEFAULT_SETTINGS,
  OperationType,
  escapeHtml,
  formatDateTime,
  formatInr,
  logDbError,
  logOutUser,
  notifyOrder,
  onAuthStateChanged,
  resolveProductImageUrl,
  sanitizePromoCode,
  sanitizeText,
  sendResetEmail,
  setAdminPreviewCookie,
  signInWithGoogle,
  supabase,
  syncUserProfile,
  toMillis,
  unwrap,
  uploadProductImage
} from "./supabase-client.js";
import { initPromotionsAdmin, loadPromotionsAdmin } from "./admin-promotions.js";
import { initAvailabilityAdmin, loadAvailabilityAdmin } from "./admin-availability.js";
import { initStoreColorsAdmin, loadStoreColorsAdmin } from "./admin-store-colors.js";

const PROVIDER_LABELS = { "google.com": "Google", "github.com": "GitHub", github: "GitHub", password: "Email & password" };
const MAX_PRODUCT_PHOTOS = 8;

const state = {
  user: null,
  profile: null,
  isAdmin: false,
  ownerUids: new Set(),
  activeTab: "overview",
  orders: [],
  products: [],
  categories: [],
  editingCategorySlug: null,
  users: [],
  subscribers: [],
  reviews: [],
  settings: { ...DEFAULT_SETTINGS },
  orderStatusFilter: "All",
  reviewStatusFilter: "pending",
  selectedOrder: null,
  selectedOrderItems: [],
  editingProductId: null,
  editingImages: [],
  selectedProductIds: new Set(),
  selectedUserUid: null,
  replyingReviewId: null,
  campaigns: [],
  campaignStats: new Map(),
  campaignStatusFilter: "All",
  editingCampaignId: null,
  codesCampaignId: null,
  codes: [],
  codeStatusFilter: "All",
  newCodes: []
};

const TAB_TITLES = {
  overview: { crumb: "Admin / Overview", title: "Store Overview" },
  orders: { crumb: "Admin / Orders", title: "Orders Administration" },
  inventory: { crumb: "Admin / Inventory", title: "Inventory & Catalog" },
  categories: { crumb: "Admin / Categories", title: "Product Categories" },
  reviews: { crumb: "Admin / Reviews", title: "Customer Reviews" },
  promotions: { crumb: "Admin / Marketing / Campaigns", title: "Promotional Campaigns" },
  campaigns: { crumb: "Admin / Marketing / Promo codes", title: "Promo Codes & Discounts" },
  users: { crumb: "Admin / Users & Roles", title: "Users & Role Access" },
  settings: { crumb: "Admin / Newsletter & Settings", title: "Newsletter & Store Settings" },
  availability: { crumb: "Admin / Settings / Website availability", title: "Website Availability" }
};

const adminGate = document.getElementById("adminGate");
const adminShell = document.getElementById("adminShell");
const gateTitle = document.getElementById("gateTitle");
const gateMessage = document.getElementById("gateMessage");
const gateActions = document.getElementById("gateActions");
const gateSpinner = document.getElementById("gateSpinner");
const adminSidebar = document.getElementById("adminSidebar");
const sidebarToggle = document.getElementById("sidebarToggle");
const sidebarBackdrop = document.getElementById("sidebarBackdrop");
const toast = document.getElementById("toast");

const orderDetailDialog = document.getElementById("orderDetailDialog");
const productDialog = document.getElementById("productDialog");
const confirmDialog = document.getElementById("confirmDialog");
const userDetailDialog = document.getElementById("userDetailDialog");
const reviewReplyDialog = document.getElementById("reviewReplyDialog");
const inputDialog = document.getElementById("inputDialog");
const campaignDialog = document.getElementById("campaignDialog");
const campaignForm = document.getElementById("campaignForm");
const codesDialog = document.getElementById("codesDialog");
const issueCodesForm = document.getElementById("issueCodesForm");

let toastTimer;
let confirmResolve = null;

/** Re-shows the toast in the browser's top layer so it appears above any open dialog. */
function bringToastToFront() {
  if (typeof toast.showPopover !== "function") return;
  if (!toast.hasAttribute("popover")) toast.setAttribute("popover", "manual");
  if (toast.matches(":popover-open")) toast.hidePopover();
  toast.showPopover();
}

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle("toast-error", isError);
  bringToastToFront();
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), isError ? 6000 : 2600);
}

function friendlyError(error) {
  const msg = String(error?.message || error || "");
  if (/permission|insufficient|row-level security|42501/i.test(msg) || error?.code === "42501") {
    return "Not allowed. Your admin access may have changed. Try signing out and back in.";
  }
  if (/offline|network|unavailable|failed to fetch/i.test(msg)) {
    return "You appear to be offline. Check your internet connection and try again.";
  }
  if (/products_category_fkey/.test(msg)) {
    return /RESTRICT|update or delete/i.test(msg)
      ? "That category still has products. Move them to another category first."
      : "That category no longer exists. Refresh the page and choose another one.";
  }
  if (/categories_name_key/.test(msg)) return "Another category already has that name.";
  if (/categories_pkey/.test(msg)) return "Another category already uses that link name.";
  if (/categories_image_check/.test(msg)) return "The picture must be an https:// link or an Unsplash photo ID.";
  if (msg && msg.length < 240 && !msg.startsWith("{")) return msg;
  return "Something went wrong. Please try again.";
}

/** Shows a plain-language message to the admin and keeps the technical details in the console. */
function reportError(error, operation, path, message) {
  showToast(message || friendlyError(error), true);
  logDbError(error, operation, path);
}

function askConfirmation(title, message, proceedLabel = "Confirm") {
  document.getElementById("confirmTitle").textContent = title;
  document.getElementById("confirmMessage").textContent = message;
  document.getElementById("confirmProceedBtn").textContent = proceedLabel;
  confirmDialog.showModal();
  return new Promise(resolve => {
    confirmResolve = resolve;
  });
}

function closeConfirmation(result) {
  if (confirmDialog.open) confirmDialog.close();
  if (confirmResolve) {
    const fn = confirmResolve;
    confirmResolve = null;
    fn(result);
  }
}

document.getElementById("closeConfirmDialog").addEventListener("click", () => closeConfirmation(false));
document.getElementById("confirmCancelBtn").addEventListener("click", () => closeConfirmation(false));
document.getElementById("confirmProceedBtn").addEventListener("click", () => closeConfirmation(true));

let inputResolve = null;

/** A friendly replacement for window.prompt. Supports number, text (max = max length) and select fields.
 *  Select options are strings, or [value, label] pairs. */
function askInput({ title, message = "", type = "number", value = "", min, max, options = [], okLabel = "Apply" }) {
  document.getElementById("inputDialogTitle").textContent = title;
  document.getElementById("inputDialogMessage").textContent = message;
  document.getElementById("inputDialogOk").textContent = okLabel;
  const field = document.getElementById("inputDialogField");
  if (type === "select") {
    // Each option is a string, or a [value, label] pair.
    field.innerHTML = `<select class="admin-select full" id="inputDialogValue">${options
      .map(o => (Array.isArray(o) ? o : [o, o]))
      .map(([v, label]) => `<option value="${escapeHtml(v)}">${escapeHtml(label)}</option>`).join("")}</select>`;
  } else if (type === "text") {
    field.innerHTML = `<input class="admin-input full" id="inputDialogValue" type="text" autocomplete="off"
      maxlength="${Number(max) || 200}">`;
  } else {
    field.innerHTML = `<input class="admin-input full" id="inputDialogValue" type="number" required
      ${min !== undefined ? `min="${Number(min)}"` : ""} ${max !== undefined ? `max="${Number(max)}"` : ""}>`;
  }
  const input = document.getElementById("inputDialogValue");
  input.value = String(value);
  inputDialog.showModal();
  input.focus();
  input.select?.();
  return new Promise(resolve => {
    inputResolve = resolve;
  });
}

function closeInput(result) {
  if (inputDialog.open) inputDialog.close();
  if (inputResolve) {
    const fn = inputResolve;
    inputResolve = null;
    fn(result);
  }
}

document.getElementById("inputDialogForm").addEventListener("submit", event => {
  event.preventDefault();
  const input = document.getElementById("inputDialogValue");
  if (!input.reportValidity()) return;
  closeInput(input.value);
});
document.getElementById("inputDialogCancel").addEventListener("click", () => closeInput(null));
document.getElementById("closeInputDialog").addEventListener("click", () => closeInput(null));
inputDialog.addEventListener("cancel", () => closeInput(null));
confirmDialog.addEventListener("cancel", () => closeConfirmation(false));

function setGate(title, message, buttons = []) {
  adminShell.hidden = true;
  adminGate.hidden = false;
  gateSpinner.hidden = true;
  gateTitle.textContent = title;
  gateMessage.textContent = message;
  gateActions.innerHTML = "";
  buttons.forEach(btn => {
    const el = document.createElement(btn.href ? "a" : "button");
    el.className = btn.primary ? "primary-btn" : "secondary-btn";
    el.textContent = btn.label;
    if (btn.href) {
      el.href = btn.href;
    } else {
      el.type = "button";
      el.addEventListener("click", btn.onClick);
    }
    gateActions.appendChild(el);
  });
}

function switchTab(tabName) {
  state.activeTab = tabName;
  document.querySelectorAll(".admin-nav-btn[data-tab]").forEach(btn => {
    btn.classList.toggle("active", btn.dataset.tab === tabName);
  });
  document.querySelectorAll(".admin-tab-panel").forEach(panel => {
    panel.hidden = panel.id !== `tab-${tabName}`;
  });
  const meta = TAB_TITLES[tabName] || TAB_TITLES.overview;
  document.getElementById("adminBreadcrumb").textContent = meta.crumb;
  document.getElementById("adminPageTitle").textContent = meta.title;
  setSidebarOpen(false);
  loadSection(tabName);
}

function setSidebarOpen(isOpen) {
  const wasOpen = adminSidebar.classList.contains("open");
  adminSidebar.classList.toggle("open", isOpen);
  sidebarBackdrop.hidden = !isOpen;
  sidebarBackdrop.classList.toggle("visible", isOpen);
  sidebarToggle.setAttribute("aria-expanded", String(isOpen));
  if (wasOpen && !isOpen) {
    sidebarToggle.focus();
  }
}

document.querySelectorAll(".admin-nav-btn[data-tab]").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

document.body.addEventListener("click", event => {
  const btn = event.target.closest("[data-jump-tab]");
  if (!btn) return;
  if (btn.dataset.stockFilter) {
    document.getElementById("inventoryStockFilter").value = btn.dataset.stockFilter;
    renderInventoryTable();
  }
  switchTab(btn.dataset.jumpTab);
});

initPromotionsAdmin({
  showToast,
  askConfirmation,
  friendlyError,
  reportError,
  getProducts: () => state.products,
  getCategories: () => categoryOptions(),
  onCountsChanged: activeCount => {
    document.getElementById("navPromotionsCount").textContent = String(activeCount);
  }
});

initAvailabilityAdmin({ showToast, askConfirmation, friendlyError });
initStoreColorsAdmin({ showToast, friendlyError });

sidebarToggle.addEventListener("click", () => {
  setSidebarOpen(!adminSidebar.classList.contains("open"));
});
sidebarBackdrop.addEventListener("click", () => setSidebarOpen(false));
document.addEventListener("keydown", event => {
  if (event.key === "Escape" && adminSidebar.classList.contains("open")) {
    setSidebarOpen(false);
  }
});

document.getElementById("adminSignOutBtn").addEventListener("click", async () => {
  await logOutUser();
  showToast("Signed out");
});

// ---------- Loading data, a section at a time ----------
// Each kind of data is loaded on its own and in parallel with the others, and only once a section that shows it
// is opened, so the open section appears as soon as its own data is in. Each part of the page is drawn as soon
// as the data it needs has arrived (until then it keeps its loading circle). Once the open section is ready, the
// rest is loaded in the background, so the sidebar counts fill in and other sections open straight away.
// After a change, only the data that the change affects is loaded again (refreshData).

const DATASETS = {
  async settings() {
    try {
      const row = unwrap(await supabase.from("settings").select("*").eq("id", "store").maybeSingle());
      state.settings = row ? { ...DEFAULT_SETTINGS, ...row } : { ...DEFAULT_SETTINGS };
      loadStoreColorsAdmin(row);
    } catch (error) {
      reportError(error, OperationType.GET, "settings/store");
    }
  },

  async orders() {
    try {
      state.orders = unwrap(await supabase.from("orders").select("*").order("createdAt", { ascending: false }).limit(150));
    } catch (error) {
      reportError(error, OperationType.LIST, "orders");
    }
    // The orders are shown straight away; their product photos follow when this arrives.
    loadDataset("orderThumbs", true);
  },

  orderThumbs: () => loadOrderItemProducts(),

  async products() {
    try {
      state.products = unwrap(await supabase.from("products").select("*").order("name").limit(500));
    } catch (error) {
      reportError(error, OperationType.LIST, "products");
    }
  },

  async categories() {
    try {
      state.categories = unwrap(await supabase.from("categories").select("*").order("sortOrder").order("name"));
    } catch (error) {
      state.categories = [];
      reportError(error, OperationType.LIST, "categories",
        "Categories couldn't load. Make sure the Supabase migration 20261220000000_categories.sql has been run, then refresh.");
    }
  },

  async users() {
    const [profiles, owners] = await Promise.all([
      supabase.from("profiles").select("*").order("email").limit(500),
      supabase.rpc("admin_owner_uids")
    ]);
    try {
      state.users = unwrap(profiles).map(u => ({ id: u.uid, ...u }));
    } catch (error) {
      reportError(error, OperationType.LIST, "users");
    }
    try {
      // Owner accounts come from Supabase, so their controls can be locked here.
      state.ownerUids = new Set(unwrap(owners) || []);
    } catch (error) {
      state.ownerUids = new Set();
      reportError(error, OperationType.LIST, "owners");
    }
  },

  async subscribers() {
    const [accounts, guests] = await Promise.all([
      supabase.from("subscribers").select("*").order("createdAt", { ascending: false }).limit(500),
      supabase.from("newsletter_signups").select("*").order("createdAt", { ascending: false }).limit(500)
    ]);
    let list = state.subscribers.filter(s => !s.guest);
    try {
      list = unwrap(accounts);
    } catch (error) {
      reportError(error, OperationType.LIST, "subscribers");
    }
    try {
      // Visitors who joined the newsletter without an account.
      const known = new Set(list.map(s => s.email.toLowerCase()));
      list = list.concat(
        unwrap(guests)
          .filter(g => !known.has(g.email))
          .map(g => ({ id: `guest:${g.email}`, email: g.email, status: "guest", createdAt: g.createdAt, guest: true }))
      );
    } catch (error) {
      reportError(error, OperationType.LIST, "newsletter_signups");
    }
    state.subscribers = list;
  },

  async reviews() {
    try {
      state.reviews = unwrap(await supabase.from("reviews").select("*").order("createdAt", { ascending: false }).limit(300));
    } catch (error) {
      state.reviews = [];
      reportError(error, OperationType.LIST, "reviews",
        "Reviews couldn't load. Make sure the Supabase migration has been run, then refresh.");
    }
  },

  campaigns: () => loadCampaigns({ render: false }),
  promotions: () => loadPromotionsAdmin(),
  availability: () => loadAvailabilityAdmin()
};

/** The data each section needs. Settings (one small row: the low-stock threshold, shop colours) goes with all. */
const TAB_DATA = {
  overview: ["settings", "orders", "products", "reviews", "users", "subscribers"],
  orders: ["settings", "orders", "products"],
  inventory: ["settings", "products", "categories"],
  categories: ["settings", "categories", "products"],
  reviews: ["settings", "reviews"],
  promotions: ["settings", "promotions", "products", "categories"],
  campaigns: ["settings", "campaigns"],
  users: ["settings", "users", "orders"],
  settings: ["settings", "subscribers"],
  availability: ["settings", "availability"]
};

/** The parts of the page and the data they show; each is drawn again when that data (re)loads. */
const SECTIONS = [
  [renderNavCounts, ["orders", "products", "categories", "reviews", "campaigns", "users", "subscribers"]],
  [renderOverview, ["orders", "orderThumbs", "products", "settings", "users", "subscribers"]],
  [renderAttentionStrip, ["orders", "products", "reviews", "settings"]],
  [renderOrdersTable, ["orders", "orderThumbs", "products"]],
  [renderInventoryTable, ["products", "settings", "categories"]],
  [renderCategoriesTable, ["categories", "products"]],
  [renderReviewsTable, ["reviews"]],
  [renderUsersTable, ["users", "orders"]],
  [renderStoreSettings, ["settings"]],
  [renderSubscribersTable, ["subscribers"]],
  [renderCampaignsTable, ["campaigns"]],
  [renderOpenUserDetail, ["users", "orders", "reviews", "subscribers"]]
];

const dataLoaded = new Set();
const dataInFlight = new Map();
let dataLoadedFor = null; // the administrator the loaded data was fetched for

/** True once all the named data has loaded (render functions keep their loading circle until then). */
const ready = (...names) => names.every(name => dataLoaded.has(name));

function loadDataset(name, force = false) {
  if (!state.isAdmin) return Promise.resolve();
  const running = dataInFlight.get(name);
  if (running && !force) return running;
  if (!force && dataLoaded.has(name)) return Promise.resolve();
  // A forced reload waits for one already running, so the newest data is the one kept.
  const run = (running || Promise.resolve())
    .then(() => DATASETS[name]())
    .catch(error => reportError(error, OperationType.LIST, name))
    .then(() => {
      dataLoaded.add(name);
      for (const [render, deps] of SECTIONS) if (deps.includes(name)) render();
    })
    .finally(() => {
      if (dataInFlight.get(name) === run) dataInFlight.delete(name);
    });
  dataInFlight.set(name, run);
  return run;
}

/** Loads whichever of this data isn't loaded yet. */
function ensureData(names) {
  return Promise.all(names.map(name => loadDataset(name)));
}

/** Loads this data again, e.g. after a change to it. */
function refreshData(names) {
  return Promise.all(names.map(name => loadDataset(name, true)));
}

function loadSection(tabName) {
  return ensureData(TAB_DATA[tabName] || TAB_DATA.overview);
}

/** Everything not loaded yet, when the browser has a moment: fills the sidebar counts, makes tabs open instantly. */
function prefetchOtherSections() {
  const later = window.requestIdleCallback || (fn => setTimeout(fn, 300));
  later(() => ensureData(Object.keys(DATASETS)));
}

/** Which products each loaded order contains, so order lists can show thumbnails. */
async function loadOrderItemProducts() {
  const byOrder = new Map();
  const ids = state.orders.map(o => o.id);
  if (ids.length) {
    try {
      const rows = unwrap(await supabase.from("order_items").select("orderId,productId").in("orderId", ids).limit(2000));
      for (const row of rows) {
        if (!byOrder.has(row.orderId)) byOrder.set(row.orderId, []);
        const list = byOrder.get(row.orderId);
        if (!list.includes(row.productId)) list.push(row.productId);
      }
    } catch (error) {
      logDbError(error, OperationType.LIST, "order_items");
      return; // keep the photos already shown
    }
  }
  state.orderProductIds = byOrder;
}

/** Up to 3 small product photos for an order row, plus "+N" for the rest. */
function orderThumbs(order) {
  const productIds = state.orderProductIds?.get(order.id) || [];
  if (!productIds.length) return `<div class="order-thumbs"><div class="product-thumb" aria-hidden="true"></div></div>`;
  const shown = productIds.slice(0, 3).map(pid => {
    const product = state.products.find(p => p.id === pid);
    const url = product ? resolveProductImageUrl(product.image) : "";
    return url
      ? `<img class="product-thumb" src="${escapeHtml(url)}" alt="${escapeHtml(product.name)}" title="${escapeHtml(product.name)}" loading="lazy" referrerpolicy="no-referrer">`
      : `<div class="product-thumb" aria-hidden="true"></div>`;
  }).join("");
  const more = productIds.length > 3 ? `<span class="order-thumbs-more">+${productIds.length - 3}</span>` : "";
  return `<div class="order-thumbs">${shown}${more}</div>`;
}

/** Campaigns and their code / use counts. Renders the campaigns tab unless told not to. */
async function loadCampaigns({ render = true } = {}) {
  try {
    state.campaigns = unwrap(await supabase.from("campaigns").select("*").order("createdAt", { ascending: false }).limit(200));
    const stats = unwrap(await supabase.rpc("admin_campaign_stats")) || [];
    state.campaignStats = new Map(stats.map(s => [s.campaignId, s]));
  } catch (error) {
    state.campaigns = [];
    state.campaignStats = new Map();
    reportError(error, OperationType.LIST, "campaigns",
      "Campaigns couldn't load. Make sure the promo campaigns migration has been run, then refresh.");
  }
  dataLoaded.add("campaigns");
  if (render) {
    renderNavCounts();
    renderCampaignsTable();
  }
}

function renderNavCounts() {
  const setCount = (id, dataset, count) => {
    if (ready(dataset)) document.getElementById(id).textContent = String(count());
  };
  setCount("navCampaignsCount", "campaigns", () => state.campaigns.filter(c => campaignDisplayStatus(c).key === "active").length);
  setCount("navOrdersCount", "orders", () => state.orders.length);
  setCount("navProductsCount", "products", () => state.products.length);
  setCount("navCategoriesCount", "categories", () => state.categories.length);
  setCount("navUsersCount", "users", () => state.users.length);
  setCount("navSubsCount", "subscribers", () => state.subscribers.length);
  if (!ready("reviews")) return;
  const pendingReviews = state.reviews.filter(r => r.status === "pending").length;
  const reviewsBadge = document.getElementById("navReviewsCount");
  reviewsBadge.textContent = String(pendingReviews);
  reviewsBadge.classList.toggle("attention", pendingReviews > 0);
}

function renderAttentionStrip() {
  if (!ready("orders", "products", "reviews", "settings")) return;
  const threshold = Number(state.settings.lowStockThreshold ?? 5);
  const items = [];
  const newOrders = state.orders.filter(o => o.status === "placed").length;
  const pendingReviews = state.reviews.filter(r => r.status === "pending").length;
  const outOfStock = state.products.filter(p => p.active && Number(p.stock) <= 0).length;
  const lowStock = state.products.filter(p => p.active && Number(p.stock) > 0 && Number(p.stock) <= threshold).length;
  if (newOrders) items.push({ tab: "orders", text: `${newOrders} new order${newOrders === 1 ? "" : "s"} to confirm` });
  if (pendingReviews) items.push({ tab: "reviews", text: `${pendingReviews} review${pendingReviews === 1 ? "" : "s"} waiting for approval` });
  if (outOfStock) items.push({ tab: "inventory", filter: "out", text: `${outOfStock} product${outOfStock === 1 ? "" : "s"} out of stock` });
  if (lowStock) items.push({ tab: "inventory", filter: "low", text: `${lowStock} product${lowStock === 1 ? "" : "s"} running low` });

  const strip = document.getElementById("attentionStrip");
  strip.innerHTML = items.length
    ? `<span class="attention-label">Needs your attention:</span>${items.map(item => `
        <button class="attention-chip" type="button" data-jump-tab="${item.tab}" ${item.filter ? `data-stock-filter="${item.filter}"` : ""}>${escapeHtml(item.text)} →</button>`).join("")}`
    : `<span class="attention-label">All caught up — nothing needs your attention right now.</span>`;
}

function renderOverview() {
  const threshold = Number(state.settings.lowStockThreshold ?? 5);
  const activeOrders = state.orders.filter(o => o.status !== "cancelled");
  const pendingOrders = state.orders.filter(o => ["placed", "confirmed", "shipped"].includes(o.status));
  const revenue = activeOrders.reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const lowStockItems = state.products.filter(p => Number(p.stock) <= threshold || !p.active);

  if (ready("orders")) {
    document.getElementById("kpiRevenue").textContent = formatInr(revenue);
    document.getElementById("kpiRevenueSub").textContent = `${activeOrders.length} active orders`;
    document.getElementById("kpiActiveOrders").textContent = String(pendingOrders.length);
    document.getElementById("kpiOrdersSub").textContent = `${state.orders.length} total orders`;
  }
  if (ready("products", "settings")) {
    document.getElementById("kpiLowStock").textContent = String(lowStockItems.length);
    document.getElementById("kpiStockSub").textContent = `${state.products.length} catalog products`;
  }
  if (ready("users")) document.getElementById("kpiUsers").textContent = String(state.users.length);
  if (ready("subscribers")) {
    document.getElementById("kpiSubscribersSub").textContent = `${state.subscribers.length} newsletter subscribers`;
  }

  const recent = state.orders.slice(0, 6);
  const ordersWrap = document.getElementById("overviewOrdersWrap");
  if (!ready("orders", "products")) {
    // Still loading: the loading circle stays.
  } else if (!recent.length) {
    ordersWrap.innerHTML = `<div class="admin-empty"><p>No customer orders yet. Orders placed on the storefront will appear here.</p></div>`;
  } else {
    ordersWrap.innerHTML = `
      <table class="admin-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th>Payment</th>
            <th>Status</th>
            <th class="num">Total</th>
            <th class="num">Action</th>
          </tr>
        </thead>
        <tbody>
          ${recent.map(order => `
            <tr class="${order.paymentMethod === "Razorpay" && order.paymentStatus === "pending" ? "payment-pending-row" : ""}">
              <td>
                <div class="product-cell">
                  ${orderThumbs(order)}
                  <div>
                    <div class="cell-main">${escapeHtml(order.orderNumber)}</div>
                    <div class="cell-sub">${escapeHtml(formatDateTime(order.createdAt))}</div>
                  </div>
                </div>
              </td>
              <td>
                <div class="cell-main">${escapeHtml(order.customerName)}</div>
                <div class="cell-sub">${escapeHtml(order.customerCity)} · ${escapeHtml(String(order.itemsCount))} items</div>
              </td>
              <td>${paymentBadge(order)}<br>${paymentStatusBadge(order)}</td>
              <td><span class="status-text status-${escapeHtml(order.status)}">${escapeHtml(order.status)}</span></td>
              <td class="num"><strong>${escapeHtml(formatInr(order.total))}</strong></td>
              <td class="num"><button class="btn-xs" type="button" data-view-order="${escapeHtml(order.id)}">Manage</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>`;
  }

  const stockWrap = document.getElementById("overviewStockWrap");
  if (!ready("products", "settings")) {
    // Still loading: the loading circle stays.
  } else if (!state.products.length) {
    stockWrap.innerHTML = `
      <div class="admin-empty">
        <p>Your store catalog is currently empty.</p>
        <button class="primary-btn" type="button" id="inlineSeedBtn">Seed default 8 products</button>
      </div>`;
    document.getElementById("inlineSeedBtn")?.addEventListener("click", seedDefaultProducts);
  } else if (!lowStockItems.length) {
    stockWrap.innerHTML = `<div class="admin-empty"><p>All ${state.products.length} products are well stocked above ${threshold} units.</p></div>`;
  } else {
    stockWrap.innerHTML = `
      <div class="watchlist-list">
        ${lowStockItems.slice(0, 6).map(item => `
          <div class="watchlist-item">
            <div>
              <div class="cell-main">${escapeHtml(item.name)}</div>
              <div class="cell-sub">
                ${escapeHtml(item.sku)} ·
                <span class="${item.stock <= 0 ? "status-out" : "status-low"}">
                  ${item.stock <= 0 ? "Out of stock" : `${item.stock} left`}
                </span>
                ${item.active ? "" : " · Hidden"}
              </div>
            </div>
            <button class="btn-xs" type="button" data-quick-restock="${escapeHtml(item.id)}">+5 stock</button>
          </div>
        `).join("")}
      </div>`;
  }
}

/** The recorded payment method (orders from before UPI have no other value). */
function paymentOf(order) {
  return ["Razorpay", "UPI"].includes(order.paymentMethod) ? order.paymentMethod : "Cash on Delivery";
}

/** A small payment-method badge for order lists. */
function paymentBadge(order) {
  const method = paymentOf(order);
  const className = method === "UPI" ? "payment-upi" : method === "Razorpay" ? "payment-razorpay" : "payment-cod";
  const title = method === "UPI" ? "Paid by UPI — check it arrived before confirming"
    : method === "Razorpay" ? "Payment processed online by Razorpay"
    : "Cash on Delivery";
  return `<span class="payment-badge ${className}" title="${title}">${method === "Cash on Delivery" ? "COD" : escapeHtml(method)}</span>`;
}

const RAZORPAY_METHOD_LABELS = {
  upi: "UPI", card: "Card", netbanking: "Netbanking",
  wallet: "Wallet", paylater: "Pay Later", emi: "EMI"
};

/** How a paid Razorpay order was actually paid, e.g. "Paid · Card Visa ••1234".
 *  Falls back to "Paid · Razorpay" for orders from before the method was recorded. */
function razorpayPaidLabel(order) {
  const detail = String(order.razorpayMethodDetail ?? "").trim();
  if (detail) return `Paid · ${detail.replace(" · ", " ")}`;
  const label = RAZORPAY_METHOD_LABELS[String(order.razorpayMethod ?? "").toLowerCase()];
  return label ? `Paid · ${label}` : "Paid · Razorpay";
}

function paymentStatusBadge(order) {
  const status = ["paid", "pending", "failed", "refunded"].includes(order.paymentStatus)
    ? order.paymentStatus
    : "unknown";
  const label = {
    paid: paymentOf(order) === "Razorpay" ? razorpayPaidLabel(order) : "Paid",
    pending: "Payment pending",
    failed: "Payment failed",
    refunded: "Refunded",
    unknown: "Payment status unavailable"
  }[status];
  return `<span class="payment-state-badge payment-state-${status}">${escapeHtml(label)}</span>`;
}

function renderOrdersTable() {
  if (!ready("orders", "products")) return;
  const queryText = document.getElementById("orderSearchInput").value.trim().toLowerCase();
  const filtered = state.orders.filter(order => {
    const statusMatch = state.orderStatusFilter === "All" || order.status === state.orderStatusFilter;
    const paymentFilter = document.getElementById("orderPaymentFilter").value;
    if (paymentFilter !== "All" && paymentOf(order) !== paymentFilter) return false;
    const textMatch = !queryText || [
      order.orderNumber,
      order.customerName,
      order.customerPhone,
      order.userEmail,
      order.customerCity,
      order.itemsSummary
    ].some(v => String(v || "").toLowerCase().includes(queryText));
    return statusMatch && textMatch;
  });

  const wrap = document.getElementById("ordersTableWrap");
  if (!filtered.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>No orders match the current filter.</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>Order</th>
          <th>Customer</th>
          <th>Items</th>
          <th>Payment</th>
          <th>Status</th>
          <th>Stock</th>
          <th class="num">Total</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(order => `
          <tr class="${order.paymentMethod === "Razorpay" && order.paymentStatus === "pending" ? "payment-pending-row" : ""}">
            <td>
              <div class="cell-main">${escapeHtml(order.orderNumber)}</div>
              <div class="cell-sub">${escapeHtml(formatDateTime(order.createdAt))}</div>
            </td>
            <td>
              <div class="cell-main">${escapeHtml(order.customerName)}</div>
              <div class="cell-sub">${escapeHtml(order.customerPhone)} · ${escapeHtml(order.customerCity)} (${escapeHtml(order.customerPincode)})</div>
            </td>
            <td>
              <div class="product-cell">
                ${orderThumbs(order)}
                <div>
                  <div class="cell-main">${escapeHtml(order.itemsSummary)}</div>
                  <div class="cell-sub">${escapeHtml(String(order.itemsCount))} units</div>
                </div>
              </div>
            </td>
            <td>${paymentBadge(order)}<br>${paymentStatusBadge(order)}</td>
            <td><span class="status-text status-${escapeHtml(order.status)}">${escapeHtml(order.status)}</span></td>
            <td><span class="cell-sub">${order.stockDeducted ? "Deducted" : "Pending"}</span></td>
            <td class="num"><strong>${escapeHtml(formatInr(order.total))}</strong></td>
            <td class="num">
              <div class="table-actions">
                <button class="btn-xs" type="button" data-view-order="${escapeHtml(order.id)}">Details</button>
              </div>
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>`;
}

// ---------- Category lists used across the console ----------

/** Categories to choose from: the database list, or (if it couldn't load) the ones the products already use. */
function categoryOptions() {
  if (state.categories.length) return state.categories;
  return [...new Set(state.products.map(p => p.category).filter(Boolean))]
    .map(slug => DEFAULT_CATEGORIES.find(c => c.slug === slug) || { slug, name: slug, visible: true });
}

/** What customers see for a category key ("Jewellery sets" for Sets). */
function categoryName(slug) {
  return categoryOptions().find(c => c.slug === slug)?.name || String(slug || "");
}

/** Fills a category <select>, keeping its choice (or `keep`) when that category still exists. */
function fillCategorySelect(select, { withAll = false, keep } = {}) {
  const wanted = keep ?? select.value;
  select.innerHTML = (withAll ? `<option value="All">All categories</option>` : "") + categoryOptions()
    .map(c => `<option value="${escapeHtml(c.slug)}">${escapeHtml(c.name)}${c.visible === false ? " (hidden)" : ""}</option>`)
    .join("");
  if ([...select.options].some(o => o.value === wanted)) select.value = wanted;
}

const INVENTORY_SORTS = {
  name: (a, b) => String(a.name).localeCompare(String(b.name)),
  newest: (a, b) => toMillis(b.createdAt) - toMillis(a.createdAt),
  "price-asc": (a, b) => Number(a.price) - Number(b.price),
  "price-desc": (a, b) => Number(b.price) - Number(a.price),
  "stock-asc": (a, b) => Number(a.stock) - Number(b.stock),
  category: (a, b) => {
    const order = slug => {
      const i = categoryOptions().findIndex(c => c.slug === slug);
      return i < 0 ? Infinity : i;
    };
    return order(a.category) - order(b.category) || String(a.name).localeCompare(String(b.name));
  }
};

function renderInventoryTable() {
  if (!ready("products", "settings", "categories")) return;
  const catSelect = document.getElementById("inventoryCategoryFilter");
  fillCategorySelect(catSelect, { withAll: true });
  const queryText = document.getElementById("inventorySearchInput").value.trim().toLowerCase();
  const catFilter = catSelect.value;
  const stockFilter = document.getElementById("inventoryStockFilter").value;
  const sorter = INVENTORY_SORTS[document.getElementById("inventorySort").value] || INVENTORY_SORTS.name;
  const threshold = Number(state.settings.lowStockThreshold ?? 5);

  const filtered = state.products.filter(p => {
    const catOk = catFilter === "All" || p.category === catFilter;
    const textOk = !queryText || [p.name, p.sku, p.id, p.category, categoryName(p.category)]
      .some(v => String(v || "").toLowerCase().includes(queryText));
    let stockOk = true;
    if (stockFilter === "in") stockOk = p.stock > threshold;
    else if (stockFilter === "low") stockOk = p.stock > 0 && p.stock <= threshold;
    else if (stockFilter === "out") stockOk = p.stock <= 0;
    else if (stockFilter === "hidden") stockOk = !p.active;
    return catOk && textOk && stockOk;
  }).sort(sorter);

  const wrap = document.getElementById("inventoryTableWrap");
  if (!state.products.length) {
    wrap.innerHTML = `
      <div class="admin-empty">
        <p>No products in the catalog yet. Seed the 8 default jewellery items or add a new product.</p>
        <button class="primary-btn" type="button" id="emptySeedBtn">Seed default 8 items</button>
      </div>`;
    document.getElementById("emptySeedBtn")?.addEventListener("click", seedDefaultProducts);
    return;
  }

  if (!filtered.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>No products match the selected filters.</p></div>`;
    return;
  }

  // Drop selections for products that no longer exist.
  for (const id of state.selectedProductIds) {
    if (!state.products.some(p => p.id === id)) state.selectedProductIds.delete(id);
  }
  const allVisibleSelected = filtered.every(p => state.selectedProductIds.has(p.id));

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th class="select-col"><input type="checkbox" id="selectAllProducts" aria-label="Select all shown products" ${allVisibleSelected ? "checked" : ""}></th>
          <th>Product</th>
          <th>Category</th>
          <th class="num">Price</th>
          <th>Stock</th>
          <th>On store?</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(p => {
          const imgUrl = resolveProductImageUrl(p.image);
          const stockClass = p.stock <= 0 ? "status-out" : p.stock <= threshold ? "status-low" : "status-active";
          const stockLabel = p.stock <= 0 ? "Out of stock" : p.stock <= threshold ? "Low stock" : "In stock";
          const photoCount = Array.isArray(p.images) && p.images.length ? p.images.length : 1;
          const reviewInfo = p.reviewCount ? ` · ★ ${escapeHtml(p.rating)} (${escapeHtml(String(p.reviewCount))})` : "";
          return `
            <tr class="${state.selectedProductIds.has(p.id) ? "row-selected" : ""}">
              <td class="select-col"><input type="checkbox" data-select-product="${escapeHtml(p.id)}" aria-label="Select ${escapeHtml(p.name)}" ${state.selectedProductIds.has(p.id) ? "checked" : ""}></td>
              <td>
                <div class="product-cell">
                  ${imgUrl
                    ? `<img class="product-thumb" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(p.name)}" referrerpolicy="no-referrer">`
                    : `<div class="product-thumb"></div>`}
                  <div>
                    <div class="cell-main">${escapeHtml(p.name)}</div>
                    <div class="cell-sub">${escapeHtml(p.sku)} · ${escapeHtml(p.badge || "Standard")} · ${photoCount} photo${photoCount === 1 ? "" : "s"}${reviewInfo}</div>
                  </div>
                </div>
              </td>
              <td>${escapeHtml(categoryName(p.category))}</td>
              <td class="num">
                <div class="cell-main">${escapeHtml(formatInr(p.price))}</div>
                <div class="cell-sub" style="text-decoration: line-through;">${escapeHtml(formatInr(p.oldPrice))}</div>
              </td>
              <td>
                <div class="stock-stepper">
                  <button type="button" data-stock-delta="-1" data-product-id="${escapeHtml(p.id)}" aria-label="Decrease stock">−</button>
                  <input class="stock-input" type="number" min="0" max="100000" value="${escapeHtml(String(p.stock))}" data-stock-input="${escapeHtml(p.id)}" aria-label="Stock for ${escapeHtml(p.name)}">
                  <button type="button" data-stock-delta="1" data-product-id="${escapeHtml(p.id)}" aria-label="Increase stock">+</button>
                </div>
                <div class="cell-sub ${stockClass}">${stockLabel}</div>
              </td>
              <td>
                <button class="toggle-pill ${p.active ? "on" : ""}" type="button" data-toggle-active="${escapeHtml(p.id)}" aria-pressed="${p.active ? "true" : "false"}"
                  title="${p.active ? "Customers can see this. Click to hide it." : "Hidden from customers. Click to show it."}">
                  ${p.active ? "Visible" : "Hidden"}
                </button>
              </td>
              <td class="num">
                <div class="table-actions">
                  <button class="btn-xs" type="button" data-edit-product="${escapeHtml(p.id)}">Edit</button>
                  <button class="btn-xs" type="button" data-duplicate-product="${escapeHtml(p.id)}" title="Make a copy to quickly add a similar item">Copy</button>
                  <button class="btn-xs danger" type="button" data-delete-product="${escapeHtml(p.id)}">Delete</button>
                </div>
              </td>
            </tr>`;
        }).join("")}
      </tbody>
    </table>`;
  renderBulkBar();
}

function renderBulkBar() {
  const count = state.selectedProductIds.size;
  document.getElementById("inventoryBulkBar").hidden = count === 0;
  document.getElementById("bulkSelectedCount").textContent = `${count} selected`;
}

function providerLabel(user) {
  const list = Array.isArray(user.providers) ? user.providers : [];
  if (!list.length) return "Google";
  return list.map(id => PROVIDER_LABELS[id] || id).join(" + ");
}

function statusLabel(status) {
  return status === "active" ? "Active" : "Inactive";
}

function renderUsersTable() {
  if (!ready("users", "orders")) return;
  const queryText = document.getElementById("userSearchInput").value.trim().toLowerCase();
  const roleFilter = document.getElementById("userRoleFilter").value;
  const statusFilter = document.getElementById("userStatusFilter").value;

  const filtered = state.users.filter(u => {
    const roleOk = roleFilter === "All" || u.role === roleFilter;
    const statusOk = statusFilter === "All" || u.status === statusFilter;
    const textOk = !queryText || [u.name, u.email, u.uid].some(v => String(v || "").toLowerCase().includes(queryText));
    return roleOk && statusOk && textOk;
  });

  const wrap = document.getElementById("usersTableWrap");
  if (!filtered.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>No user accounts match the current filter.</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>User</th>
          <th>Role</th>
          <th>Account</th>
          <th>Orders</th>
          <th>Last sign-in</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(u => {
          const isSelf = u.uid === state.user?.uid;
          const isOwner = state.ownerUids.has(u.uid);
          const lockControls = isSelf || isOwner;
          const orderCount = state.orders.filter(o => o.userId === u.uid).length;
          return `
            <tr>
              <td>
                <div class="cell-main">${escapeHtml(u.name)}</div>
                <div class="cell-sub">${escapeHtml(u.email)} · ${escapeHtml(providerLabel(u))}</div>
              </td>
              <td><span class="cell-main">${escapeHtml(u.role === "admin" ? "Administrator" : "Customer")}</span></td>
              <td><span class="status-text status-${escapeHtml(u.status)}">${escapeHtml(statusLabel(u.status))}</span></td>
              <td><span class="cell-sub">${orderCount}</span></td>
              <td><span class="cell-sub">${escapeHtml(formatDateTime(u.lastLoginAt || u.updatedAt))}</span></td>
              <td class="num">
                <div class="table-actions">
                  <button class="btn-xs" type="button" data-view-user="${escapeHtml(u.uid)}">View account</button>
                  ${lockControls
                    ? `<span class="cell-sub">${isOwner ? "Store owner" : "You"}</span>`
                    : `<button class="btn-xs ${u.status === "active" ? "danger" : ""}" type="button" data-toggle-user-status="${escapeHtml(u.uid)}">
                        ${u.status === "active" ? "Make inactive" : "Make active"}
                      </button>`}
                </div>
              </td>
            </tr>`;
        }).join("")}
      </tbody>
    </table>`;
}

function starText(rating) {
  const n = Math.max(0, Math.min(5, Number(rating) || 0));
  return "★".repeat(n) + "☆".repeat(5 - n);
}

function renderReviewsTable() {
  if (!ready("reviews")) return;
  const queryText = document.getElementById("reviewSearchInput").value.trim().toLowerCase();
  const ratingFilter = document.getElementById("reviewRatingFilter").value;
  const filtered = state.reviews.filter(r => {
    const statusOk = state.reviewStatusFilter === "All" || r.status === state.reviewStatusFilter;
    const ratingOk = ratingFilter === "All" || String(r.rating) === ratingFilter;
    const textOk = !queryText || [r.productName, r.userName, r.comment, r.adminReply]
      .some(v => String(v || "").toLowerCase().includes(queryText));
    return statusOk && ratingOk && textOk;
  });

  const wrap = document.getElementById("reviewsTableWrap");
  if (!filtered.length) {
    const emptyText = state.reviewStatusFilter === "pending"
      ? "No reviews are waiting for approval. New customer reviews will show up here."
      : "No reviews match the current filter.";
    wrap.innerHTML = `<div class="admin-empty"><p>${emptyText}</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>Product</th>
          <th>Customer</th>
          <th>Review</th>
          <th>Status</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(r => `
          <tr>
            <td>
              <div class="cell-main">${escapeHtml(r.productName)}</div>
              <div class="cell-sub">${escapeHtml(formatDateTime(r.createdAt))}</div>
            </td>
            <td>
              <div class="cell-main">${escapeHtml(r.userName)}</div>
              <button class="link-btn" type="button" data-view-user="${escapeHtml(r.userId)}">View account</button>
            </td>
            <td class="review-cell">
              <div class="review-stars" aria-label="${escapeHtml(String(r.rating))} out of 5 stars">${starText(r.rating)}</div>
              <div class="review-text">${escapeHtml(r.comment)}</div>
              ${r.adminReply ? `<div class="review-reply"><strong>Your reply:</strong> ${escapeHtml(r.adminReply)}</div>` : ""}
            </td>
            <td><span class="status-text review-status-${escapeHtml(r.status)}">${escapeHtml(r.status === "pending" ? "Waiting" : r.status === "approved" ? "Approved" : "Hidden")}</span></td>
            <td class="num">
              <div class="table-actions wrap">
                ${r.status !== "approved" ? `<button class="btn-xs approve" type="button" data-review-action="approve" data-review-id="${escapeHtml(r.id)}">Approve</button>` : ""}
                ${r.status !== "hidden" ? `<button class="btn-xs" type="button" data-review-action="hide" data-review-id="${escapeHtml(r.id)}">Hide</button>` : ""}
                <button class="btn-xs" type="button" data-review-action="reply" data-review-id="${escapeHtml(r.id)}">${r.adminReply ? "Edit reply" : "Reply"}</button>
                <button class="btn-xs danger" type="button" data-review-action="delete" data-review-id="${escapeHtml(r.id)}">Delete</button>
              </div>
            </td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

function renderStoreSettings() {
  if (!ready("settings")) return;
  const form = document.getElementById("storeSettingsForm");
  form.elements.announcementText.value = state.settings.announcementText || DEFAULT_SETTINGS.announcementText;
  form.elements.freeDeliveryNote.value = state.settings.freeDeliveryNote || DEFAULT_SETTINGS.freeDeliveryNote;
  form.elements.lowStockThreshold.value = String(state.settings.lowStockThreshold ?? DEFAULT_SETTINGS.lowStockThreshold);
  form.elements.supportEmail.value = state.settings.supportEmail || DEFAULT_SETTINGS.supportEmail;
  form.elements.codEnabled.checked = Boolean(state.settings.codEnabled);
}

function renderSubscribersTable() {
  if (!ready("subscribers")) return;
  const wrap = document.getElementById("subscribersTableWrap");
  if (!state.subscribers.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>No newsletter subscribers recorded yet.</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>Email</th>
          <th>Status</th>
          <th>Joined</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${state.subscribers.map(sub => `
          <tr>
            <td><div class="cell-main">${escapeHtml(sub.email)}</div></td>
            <td><span class="status-text status-${sub.status === "active" || sub.guest ? "active" : "cancelled"}">${escapeHtml(sub.status)}</span></td>
            <td><span class="cell-sub">${escapeHtml(formatDateTime(sub.createdAt))}</span></td>
            <td class="num">
              <div class="table-actions">
                ${sub.guest ? "" : `<button class="btn-xs" type="button" data-toggle-sub="${escapeHtml(sub.id)}">
                  ${sub.status === "active" ? "Unsubscribe" : "Reactivate"}
                </button>`}
                <button class="btn-xs danger" type="button" data-delete-sub="${escapeHtml(sub.id)}">Remove</button>
              </div>
            </td>
          </tr>
        `).join("")}
      </tbody>
    </table>`;
}

// ---------- Promo campaigns ----------

/** e.g. "10% off (up to ₹200) · orders of ₹999+" */
function campaignTerms(c) {
  const off = c.discountType === "percent"
    ? `${c.discountValue}% off${c.maxDiscount ? ` (up to ${formatInr(c.maxDiscount)})` : ""}`
    : `${formatInr(c.discountValue)} off`;
  return Number(c.minOrderValue) > 0 ? `${off} · orders of ${formatInr(c.minOrderValue)}+` : off;
}

/** A running campaign past its end date shows as "Ended": its codes no longer work. */
function campaignDisplayStatus(c) {
  if (c.status === "active" && c.endsAt && toMillis(c.endsAt) <= Date.now()) return { key: "ended", label: "Ended" };
  return { draft: { key: "draft", label: "Draft" }, active: { key: "active", label: "Running" }, closed: { key: "closed", label: "Closed" } }[c.status]
    || { key: "draft", label: String(c.status) };
}

function renderCampaignsTable() {
  if (!ready("campaigns")) return;
  const queryText = document.getElementById("campaignSearchInput").value.trim().toLowerCase();
  const filtered = state.campaigns.filter(c => {
    const shown = campaignDisplayStatus(c).key;
    const statusOk = state.campaignStatusFilter === "All" || shown === state.campaignStatusFilter
      || (state.campaignStatusFilter === "closed" && shown === "ended");
    const textOk = !queryText || [c.name, c.description].some(v => String(v || "").toLowerCase().includes(queryText));
    return statusOk && textOk;
  });

  const wrap = document.getElementById("campaignsTableWrap");
  if (!filtered.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>${state.campaigns.length
      ? "No campaigns match the current filter."
      : "No campaigns yet. Choose <strong>New campaign</strong> to set up your first discount."}</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>Campaign</th>
          <th>Discount</th>
          <th>Status</th>
          <th class="num">Codes</th>
          <th class="num">Used</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(c => {
          const stats = state.campaignStats.get(c.id) || { codesIssued: 0, codesActive: 0, redemptions: 0, discountGiven: 0 };
          const shown = campaignDisplayStatus(c);
          const id = escapeHtml(c.id);
          const when = c.status === "closed"
            ? `Closed ${formatDateTime(c.closedAt)}${c.closeReason ? ` · ${c.closeReason}` : ""}`
            : c.status === "active"
              ? `Started ${formatDateTime(c.startedAt)}${c.endsAt ? ` · ends ${formatDateTime(c.endsAt)}` : ""}`
              : c.endsAt ? `Ends ${formatDateTime(c.endsAt)}` : "Not started";
          return `
          <tr>
            <td>
              <div class="cell-main">${escapeHtml(c.name)}</div>
              <div class="cell-sub">${escapeHtml(c.description || `Created ${formatDateTime(c.createdAt)}`)}</div>
            </td>
            <td class="campaign-terms">
              <div class="cell-main">${escapeHtml(campaignTerms(c))}</div>
              <div class="cell-sub">${escapeHtml(String(c.perCustomerLimit))} use${c.perCustomerLimit === 1 ? "" : "s"} per customer</div>
            </td>
            <td>
              <span class="status-text status-${escapeHtml(shown.key)}">${escapeHtml(shown.label)}</span>
              <div class="cell-sub">${escapeHtml(when)}</div>
            </td>
            <td class="num">
              <div class="cell-main">${escapeHtml(String(stats.codesActive))} active</div>
              <div class="cell-sub">${escapeHtml(String(stats.codesIssued))} issued</div>
            </td>
            <td class="num">
              <div class="cell-main">${escapeHtml(String(stats.redemptions))} order${stats.redemptions === 1 ? "" : "s"}</div>
              <div class="cell-sub">${escapeHtml(formatInr(stats.discountGiven))} off</div>
            </td>
            <td class="num">
              <div class="table-actions wrap">
                <button class="btn-xs" type="button" data-campaign-action="codes" data-campaign-id="${id}">Codes</button>
                ${c.status !== "closed" ? `<button class="btn-xs" type="button" data-campaign-action="edit" data-campaign-id="${id}">Edit</button>` : ""}
                ${c.status === "draft" ? `<button class="btn-xs approve" type="button" data-campaign-action="start" data-campaign-id="${id}">Start</button>` : ""}
                ${c.status !== "closed" ? `<button class="btn-xs danger" type="button" data-campaign-action="close" data-campaign-id="${id}">Close</button>` : ""}
              </div>
            </td>
          </tr>`;
        }).join("")}
      </tbody>
    </table>`;
}

/** An ISO time as the value of a datetime-local input (local time, to the minute). */
function toLocalInputValue(iso) {
  const ms = toMillis(iso);
  if (!ms) return "";
  return new Date(ms - new Date(ms).getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function updateCampaignTypeFields() {
  const f = campaignForm.elements;
  const percent = f.discountType.value === "percent";
  document.getElementById("campaignValueLabel").textContent = percent ? "Discount (%)" : "Discount (₹)";
  f.discountValue.max = percent ? "90" : "100000";
  document.getElementById("campaignMaxField").hidden = !percent;
  document.getElementById("campaignMinHint").textContent = percent
    ? "Items total."
    : "Items total. Must be more than the discount.";
}

function openCampaignEditor(campaign = null) {
  state.editingCampaignId = campaign?.id || null;
  campaignForm.reset();
  const f = campaignForm.elements;
  document.getElementById("campaignFormError").textContent = "";
  document.getElementById("campaignDialogTitle").textContent = campaign ? `Edit ${campaign.name}` : "New campaign";
  document.getElementById("campaignDialogSubtitle").textContent = campaign
    ? `${campaignDisplayStatus(campaign).label} · ${campaignTerms(campaign)}`
    : "New campaigns start as drafts: their codes don't work until you start the campaign.";
  if (campaign) {
    f.name.value = campaign.name;
    f.description.value = campaign.description || "";
    f.discountType.value = campaign.discountType;
    f.discountValue.value = String(campaign.discountValue);
    f.maxDiscount.value = campaign.maxDiscount ? String(campaign.maxDiscount) : "";
    f.minOrderValue.value = String(campaign.minOrderValue);
    f.perCustomerLimit.value = String(campaign.perCustomerLimit);
    f.endsAt.value = toLocalInputValue(campaign.endsAt);
  } else {
    f.discountType.value = "percent";
    f.discountValue.value = "10";
  }
  // A running campaign keeps its discount; the database refuses changes to it anyway.
  const locked = campaign?.status === "active";
  ["discountType", "discountValue", "maxDiscount", "minOrderValue", "perCustomerLimit"].forEach(name => { f[name].disabled = locked; });
  document.getElementById("campaignLockedNote").hidden = !locked;
  updateCampaignTypeFields();
  campaignDialog.showModal();
  f.name.focus();
}

/** "" -> null, digits -> number, anything else -> NaN. */
function wholeNumberOrNull(value) {
  const text = String(value ?? "").trim();
  if (!text) return null;
  return /^\d{1,9}$/.test(text) ? Number(text) : NaN;
}

function inRange(n, min, max) {
  return Number.isInteger(n) && n >= min && n <= max;
}

campaignForm.elements.discountType.addEventListener("change", updateCampaignTypeFields);
document.getElementById("openNewCampaignBtn").addEventListener("click", () => openCampaignEditor(null));
document.getElementById("closeCampaignDialog").addEventListener("click", () => campaignDialog.close());
document.getElementById("cancelCampaignBtn").addEventListener("click", () => campaignDialog.close());

campaignForm.addEventListener("submit", async event => {
  event.preventDefault();
  const errorEl = document.getElementById("campaignFormError");
  const saveBtn = document.getElementById("saveCampaignBtn");
  const f = campaignForm.elements;
  errorEl.textContent = "";

  const name = sanitizeText(f.name.value, 80);
  const description = sanitizeText(f.description.value, 300);
  const discountType = f.discountType.value === "fixed" ? "fixed" : "percent";
  const discountValue = wholeNumberOrNull(f.discountValue.value);
  const maxDiscount = discountType === "percent" ? wholeNumberOrNull(f.maxDiscount.value) : null;
  const minOrderValue = wholeNumberOrNull(f.minOrderValue.value) ?? 0;
  const perCustomerLimit = wholeNumberOrNull(f.perCustomerLimit.value) ?? 1;
  const endsAtDate = f.endsAt.value ? new Date(f.endsAt.value) : null;
  const existing = state.campaigns.find(c => c.id === state.editingCampaignId);
  const endsChanged = (endsAtDate ? endsAtDate.getTime() : 0) !== toMillis(existing?.endsAt);

  const problem =
    name.length < 2 ? "Give the campaign a name of 2–80 characters." :
    discountType === "percent" && !inRange(discountValue, 1, 90) ? "A percentage discount must be a whole number from 1 to 90." :
    discountType === "fixed" && !inRange(discountValue, 1, 100000) ? "A fixed discount must be a whole number from ₹1 to ₹100000." :
    maxDiscount !== null && !inRange(maxDiscount, 1, 100000) ? "The largest discount must be from ₹1 to ₹100000, or left empty." :
    !inRange(minOrderValue, 0, 1000000) ? "The minimum order must be a whole number from ₹0 to ₹1000000." :
    discountType === "fixed" && minOrderValue <= discountValue ? "For a fixed-amount discount, the minimum order must be more than the discount." :
    !inRange(perCustomerLimit, 1, 100) ? "Uses per customer must be from 1 to 100." :
    endsAtDate && Number.isNaN(endsAtDate.getTime()) ? "Enter a valid end date." :
    endsAtDate && endsChanged && endsAtDate.getTime() <= Date.now() ? "The end date must be in the future." :
    "";
  if (problem) {
    errorEl.textContent = problem;
    return;
  }

  saveBtn.disabled = true;
  try {
    const id = unwrap(await supabase.rpc("admin_save_campaign", {
      p_id: state.editingCampaignId,
      p_campaign: {
        name, description, discountType, discountValue, maxDiscount, minOrderValue, perCustomerLimit,
        endsAt: endsAtDate ? endsAtDate.toISOString() : null
      }
    }));
    const isNew = !state.editingCampaignId;
    campaignDialog.close();
    showToast(isNew ? `Saved "${name}" as a draft. Now issue its codes.` : `Saved "${name}"`);
    await loadCampaigns();
    if (isNew && id) openCodesDialog(id);
  } catch (error) {
    errorEl.textContent = friendlyError(error);
    logDbError(error, OperationType.WRITE, "admin_save_campaign");
  } finally {
    saveBtn.disabled = false;
  }
});

async function handleCampaignAction(action, campaignId) {
  const c = state.campaigns.find(item => item.id === campaignId);
  if (!c) return;
  if (action === "codes") return openCodesDialog(c.id);
  if (action === "edit") return openCampaignEditor(c);

  if (action === "start") {
    const stats = state.campaignStats.get(c.id);
    const ok = await askConfirmation(
      `Start "${c.name}"?`,
      `${stats?.codesActive ? `Its ${stats.codesActive} active code${stats.codesActive === 1 ? "" : "s"} will` : "Codes you issue will"} work at checkout straight away (${campaignTerms(c)}). Once running, the discount can't be changed.`,
      "Start campaign");
    if (!ok) return;
    try {
      unwrap(await supabase.rpc("admin_start_campaign", { p_id: c.id }));
      showToast(`"${c.name}" is running`);
      await loadCampaigns();
    } catch (error) {
      reportError(error, OperationType.UPDATE, `campaigns/${c.id}/start`);
    }
    return;
  }

  if (action === "close") {
    const stats = state.campaignStats.get(c.id);
    const active = stats?.codesActive || 0;
    const reason = await askInput({
      title: `Close "${c.name}"?`,
      message: `This is permanent: ${active ? `all ${active} active code${active === 1 ? "" : "s"} will be revoked and ` : ""}the campaign can't be started again. Orders already placed keep their discount. Reason (optional, for your records):`,
      type: "text",
      max: 200,
      okLabel: "Close campaign"
    });
    if (reason === null) return;
    try {
      const revoked = unwrap(await supabase.rpc("admin_close_campaign", { p_id: c.id, p_reason: sanitizeText(reason, 200) || null }));
      showToast(`"${c.name}" closed · ${Number(revoked) || 0} code${Number(revoked) === 1 ? "" : "s"} revoked`);
      await loadCampaigns();
      if (codesDialog.open && state.codesCampaignId === c.id) openCodesDialog(c.id);
    } catch (error) {
      reportError(error, OperationType.UPDATE, `campaigns/${c.id}/close`);
    }
  }
}

// ---------- Promo codes of one campaign ----------

function updateIssueModeFields() {
  const custom = issueCodesForm.elements.mode.value === "custom";
  document.getElementById("issueCodeField").hidden = !custom;
  document.getElementById("issueCountField").hidden = custom;
}

async function openCodesDialog(campaignId) {
  const c = state.campaigns.find(item => item.id === campaignId);
  if (!c) return;
  const sameCampaign = state.codesCampaignId === campaignId && codesDialog.open;
  state.codesCampaignId = campaignId;
  if (!sameCampaign) {
    state.codes = [];
    state.newCodes = [];
    state.codeStatusFilter = "All";
    document.querySelectorAll("#codeStatusFilters button").forEach(b => b.classList.toggle("active", b.dataset.codeStatus === "All"));
    document.getElementById("codeSearchInput").value = "";
    document.getElementById("newCodesBox").hidden = true;
    issueCodesForm.reset();
    updateIssueModeFields();
    document.getElementById("codesTableWrap").innerHTML = `<div class="loading-state" role="status">Loading codes…</div>`;
  }
  document.getElementById("issueCodesError").textContent = "";
  document.getElementById("codesDialogTitle").textContent = `Codes · ${c.name}`;
  document.getElementById("codesDialogSubtitle").textContent = `${campaignDisplayStatus(c).label} · ${campaignTerms(c)}${
    c.status === "draft" ? " · Codes start working when you start the campaign." : ""}`;
  issueCodesForm.hidden = c.status === "closed";
  if (!codesDialog.open) codesDialog.showModal();
  await loadCodes();
}

async function loadCodes() {
  const campaignId = state.codesCampaignId;
  if (!campaignId) return;
  try {
    const rows = unwrap(await supabase.rpc("admin_campaign_codes", { p_campaign_id: campaignId })) || [];
    if (state.codesCampaignId !== campaignId) return;
    state.codes = rows;
  } catch (error) {
    reportError(error, OperationType.LIST, `campaigns/${campaignId}/codes`);
  }
  renderCodesTable();
}

const MAX_CODE_ROWS = 500;

function renderCodesTable() {
  const queryText = sanitizeText(document.getElementById("codeSearchInput").value, 64).toUpperCase().replace(/\s+/g, "");
  const filtered = state.codes.filter(code =>
    (state.codeStatusFilter === "All" || code.status === state.codeStatusFilter)
    && (!queryText || code.code.includes(queryText)));

  const wrap = document.getElementById("codesTableWrap");
  if (!filtered.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>${state.codes.length ? "No codes match the current filter." : "No codes issued yet."}</p></div>`;
    return;
  }
  const shown = filtered.slice(0, MAX_CODE_ROWS);
  wrap.innerHTML = `
    ${filtered.length > shown.length ? `<p class="help-tip">Showing the newest ${shown.length} of ${filtered.length} codes. Search for a code, or export them all as CSV.</p>` : ""}
    <table class="admin-table">
      <thead>
        <tr>
          <th>Code</th>
          <th>Status</th>
          <th class="num">Used</th>
          <th>Issued</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${shown.map(code => `
          <tr>
            <td><span class="code-text">${escapeHtml(code.code)}</span></td>
            <td>
              <span class="status-text status-${code.status === "active" ? "active" : "revoked"}">${code.status === "active" ? "Active" : "Revoked"}</span>
              ${code.revokedAt ? `<div class="cell-sub">${escapeHtml(formatDateTime(code.revokedAt))}${code.revokeReason ? ` · ${escapeHtml(code.revokeReason)}` : ""}</div>` : ""}
            </td>
            <td class="num">${escapeHtml(String(code.used))} / ${escapeHtml(String(code.maxRedemptions))}</td>
            <td><span class="cell-sub">${escapeHtml(formatDateTime(code.createdAt))}</span></td>
            <td class="num">
              <div class="table-actions">
                <button class="btn-xs" type="button" data-copy-code="${escapeHtml(code.code)}">Copy</button>
                ${code.status === "active" ? `<button class="btn-xs danger" type="button" data-revoke-code="${escapeHtml(code.id)}">Revoke</button>` : ""}
              </div>
            </td>
          </tr>`).join("")}
      </tbody>
    </table>`;
}

issueCodesForm.elements.mode.addEventListener("change", () => {
  updateIssueModeFields();
  // A chosen code is usually shared by many customers; random codes are one per customer.
  issueCodesForm.elements.maxRedemptions.value = issueCodesForm.elements.mode.value === "custom" ? "100" : "1";
});

issueCodesForm.addEventListener("submit", async event => {
  event.preventDefault();
  const errorEl = document.getElementById("issueCodesError");
  const btn = document.getElementById("issueCodesBtn");
  const f = issueCodesForm.elements;
  const c = state.campaigns.find(item => item.id === state.codesCampaignId);
  errorEl.textContent = "";
  if (!c || c.status === "closed") return;

  const custom = f.mode.value === "custom";
  const code = custom ? sanitizePromoCode(f.code.value) : null;
  const count = custom ? 1 : wholeNumberOrNull(f.count.value);
  const maxRedemptions = wholeNumberOrNull(f.maxRedemptions.value);
  const problem =
    custom && !code ? "Codes use 4–32 letters, numbers and single dashes, and start and end with a letter or number." :
    !custom && !inRange(count, 1, 500) ? "Issue from 1 to 500 codes at a time." :
    !inRange(maxRedemptions, 1, 100000) ? "Uses per code must be from 1 to 100000." :
    "";
  if (problem) {
    errorEl.textContent = problem;
    return;
  }

  btn.disabled = true;
  try {
    const rows = unwrap(await supabase.rpc("admin_issue_promo_codes", {
      p_campaign_id: c.id, p_count: count, p_max_redemptions: maxRedemptions, p_code: code
    })) || [];
    // setof text comes back as plain strings; keep only well-formed codes.
    state.newCodes = rows
      .map(row => (typeof row === "string" ? row : Object.values(row || {})[0]))
      .map(value => sanitizePromoCode(value))
      .filter(Boolean);
    state.newCodesUses = maxRedemptions;
    document.getElementById("newCodesTitle").textContent =
      `${state.newCodes.length} new code${state.newCodes.length === 1 ? "" : "s"} · ${maxRedemptions} use${maxRedemptions === 1 ? "" : "s"} each`;
    document.getElementById("newCodesOutput").value = state.newCodes.join("\n");
    document.getElementById("newCodesBox").hidden = false;
    f.code.value = "";
    showToast(`Issued ${state.newCodes.length} code${state.newCodes.length === 1 ? "" : "s"}${c.status === "draft" ? " (they work once you start the campaign)" : ""}`);
    await Promise.all([loadCodes(), loadCampaigns()]);
  } catch (error) {
    errorEl.textContent = friendlyError(error);
    logDbError(error, OperationType.WRITE, "admin_issue_promo_codes");
  } finally {
    btn.disabled = false;
  }
});

async function revokePromoCode(codeId) {
  const code = state.codes.find(item => item.id === codeId);
  if (!code || code.status !== "active") return;
  const reason = await askInput({
    title: `Revoke ${code.code}?`,
    message: "It stops working straight away and can't be made active again. Orders already placed with it keep their discount. Reason (optional, for your records):",
    type: "text",
    max: 200,
    okLabel: "Revoke code"
  });
  if (reason === null) return;
  try {
    unwrap(await supabase.rpc("admin_revoke_promo_code", { p_code_id: code.id, p_reason: sanitizeText(reason, 200) || null }));
    showToast(`${code.code} revoked`);
    await Promise.all([loadCodes(), loadCampaigns()]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `promo_codes/${code.id}/revoke`);
  }
}

function copyText(text, label) {
  if (!navigator.clipboard) {
    showToast("Copying isn't available in this browser. Select the text and copy it instead.", true);
    return;
  }
  navigator.clipboard.writeText(text)
    .then(() => showToast(`${label} copied`))
    .catch(() => showToast("Couldn't copy. Select the text and copy it instead.", true));
}

function codesFileName(c) {
  const slug = String(c?.name || "campaign").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 40) || "campaign";
  return `Sternes-codes-${slug}.csv`;
}

document.getElementById("closeCodesDialog").addEventListener("click", () => codesDialog.close());
codesDialog.addEventListener("close", () => {
  state.codesCampaignId = null;
  state.newCodes = [];
  document.getElementById("newCodesOutput").value = "";
});
document.getElementById("copyNewCodesBtn").addEventListener("click", () => {
  if (state.newCodes.length) copyText(state.newCodes.join("\n"), state.newCodes.length === 1 ? "Code" : "Codes");
});
document.getElementById("downloadNewCodesBtn").addEventListener("click", () => {
  const c = state.campaigns.find(item => item.id === state.codesCampaignId);
  if (!state.newCodes.length) return;
  downloadCsv(codesFileName(c), ["Code", "Uses per code", "Campaign", "Discount"],
    state.newCodes.map(code => [code, state.newCodesUses, c?.name, c ? campaignTerms(c) : ""]));
});
document.getElementById("exportCodesCsvBtn").addEventListener("click", () => {
  const c = state.campaigns.find(item => item.id === state.codesCampaignId);
  if (!state.codes.length) {
    showToast("No codes to export yet.");
    return;
  }
  downloadCsv(codesFileName(c), ["Code", "Status", "Used", "Uses per code", "Issued", "Revoked", "Revoke reason"],
    state.codes.map(code => [code.code, code.status, code.used, code.maxRedemptions, formatDateTime(code.createdAt),
      code.revokedAt ? formatDateTime(code.revokedAt) : "", code.revokeReason || ""]));
  showToast("Codes CSV downloaded");
});
document.getElementById("codeStatusFilters").addEventListener("click", event => {
  const btn = event.target.closest("[data-code-status]");
  if (!btn) return;
  state.codeStatusFilter = btn.dataset.codeStatus;
  document.querySelectorAll("#codeStatusFilters button").forEach(b => b.classList.toggle("active", b === btn));
  renderCodesTable();
});
document.getElementById("codeSearchInput").addEventListener("input", renderCodesTable);
document.getElementById("campaignSearchInput").addEventListener("input", renderCampaignsTable);
document.getElementById("campaignStatusFilters").addEventListener("click", event => {
  const btn = event.target.closest("[data-campaign-status]");
  if (!btn) return;
  state.campaignStatusFilter = btn.dataset.campaignStatus;
  document.querySelectorAll("#campaignStatusFilters button").forEach(b => b.classList.toggle("active", b === btn));
  renderCampaignsTable();
});

async function seedDefaultProducts() {
  await ensureData(["products"]);
  const missing = DEFAULT_PRODUCTS.filter(def => !state.products.some(p => p.id === def.id));
  if (!missing.length) {
    showToast("All 8 default products already exist");
    return;
  }
  try {
    // Their categories first, in case any of the starting six were deleted.
    await ensureData(["categories"]);
    const needed = new Set(missing.map(item => item.category));
    const missingCategories = DEFAULT_CATEGORIES.filter(c => needed.has(c.slug) && !state.categories.some(x => x.slug === c.slug));
    if (missingCategories.length) {
      unwrap(await supabase.from("categories").upsert(missingCategories, { onConflict: "slug", ignoreDuplicates: true }));
    }
    unwrap(await supabase.from("products").insert(missing.map(item => ({ ...item, images: [item.image] }))));
    showToast(`Seeded ${missing.length} default jewellery items`);
    await refreshData(missingCategories.length ? ["products", "categories"] : ["products"]);
  } catch (error) {
    reportError(error, OperationType.WRITE, "products");
  }
}

document.getElementById("seedDefaultsBtn").addEventListener("click", seedDefaultProducts);
document.getElementById("seedDefaultsOverviewBtn").addEventListener("click", seedDefaultProducts);

async function openOrderDetail(orderId) {
  const order = state.orders.find(o => o.id === orderId);
  if (!order) return;
  state.selectedOrder = order;
  state.selectedOrderItems = [];

  document.getElementById("orderDetailTitle").textContent = `Order ${order.orderNumber}`;
  document.getElementById("orderDetailSubtitle").textContent = `Placed on ${formatDateTime(order.createdAt)} · ${paymentOf(order)}`;
  document.getElementById("orderMetaGrid").innerHTML = `
    <div><span>Customer${order.userId ? "" : " (guest, no account)"}</span><strong>${escapeHtml(order.customerName)}</strong><br>${escapeHtml(order.userEmail)}</div>
    <div><span>Phone</span><strong>${escapeHtml(order.customerPhone)}</strong></div>
    <div><span>Payment</span>${paymentBadge(order)} <strong>${escapeHtml(paymentOf(order))}</strong><br>${paymentStatusBadge(order)}<br>${
      paymentOf(order) === "Razorpay"
        ? order.paymentStatus === "paid"
          ? `${escapeHtml(razorpayPaidLabel(order))} — ${escapeHtml(formatInr(order.total))}.`
          : order.paymentStatus === "pending"
            ? "Payment is pending. Do not confirm or ship until payment is complete."
            : "Check the recorded Razorpay payment status before fulfillment."
        : paymentOf(order) === "UPI"
          ? `Check your UPI app for ${escapeHtml(formatInr(order.total))} with note ${escapeHtml(order.orderNumber)} before confirming.`
          : `Collect ${escapeHtml(formatInr(order.total))} in cash on delivery.`}</div>
    <div><span>Delivery Address</span>${escapeHtml(order.customerAddress)}<br>${escapeHtml(order.customerCity)}, ${escapeHtml(order.customerState)} — ${escapeHtml(order.customerPincode)}</div>
    <div><span>Summary</span>${escapeHtml(String(order.itemsCount))} item(s) · Status: <strong>${escapeHtml(order.status)}</strong><br>Items ${escapeHtml(formatInr(Number(order.total) - (Number(order.deliveryCharge) || 0) + (Number(order.discount) || 0)))}${
      Number(order.discount) > 0 ? ` − promo <strong>${escapeHtml(order.promoCode)}</strong> ${escapeHtml(formatInr(order.discount))}` : ""} + delivery ${escapeHtml(Number(order.deliveryCharge) > 0 ? formatInr(order.deliveryCharge) : "free")}</div>
  `;
  document.getElementById("orderDetailTotal").textContent = formatInr(order.total);
  document.getElementById("orderStatusSelect").value = order.status;
  document.getElementById("orderStockState").value = order.stockDeducted ? "Deducted from inventory" : "Not yet deducted";
  document.getElementById("orderNotesInput").value = order.notes || "";
  document.getElementById("deductStockBtn").disabled = Boolean(order.stockDeducted);
  document.getElementById("orderDetailItems").innerHTML = `<div class="loading-state" role="status">Loading line items…</div>`;
  orderDetailDialog.showModal();

  try {
    state.selectedOrderItems = unwrap(await supabase.from("order_items").select("*").eq("orderId", orderId).limit(50));
    const itemsEl = document.getElementById("orderDetailItems");
    if (!state.selectedOrderItems.length) {
      itemsEl.innerHTML = `<div class="cart-empty">${escapeHtml(order.itemsSummary)}</div>`;
    } else {
      itemsEl.innerHTML = state.selectedOrderItems.map(item => {
        const product = state.products.find(p => p.id === item.productId);
        const imgUrl = product ? resolveProductImageUrl(product.image) : "";
        return `
        <div class="cart-line order-item-line">
          ${imgUrl
            ? `<img class="product-thumb" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(item.name)}" loading="lazy" referrerpolicy="no-referrer">`
            : `<div class="product-thumb" aria-hidden="true"></div>`}
          <div class="order-item-info">
            <div class="cart-line-name">${escapeHtml(item.name)}</div>
            <div class="cart-line-price">${escapeHtml(formatInr(item.unitPrice))} × ${escapeHtml(String(item.quantity))}</div>
          </div>
          <strong class="num">${escapeHtml(formatInr(item.unitPrice * item.quantity))}</strong>
        </div>
      `;
      }).join("");
    }
  } catch (error) {
    reportError(error, OperationType.LIST, `orders/${orderId}/items`);
  }
}

document.getElementById("closeOrderDetail").addEventListener("click", () => orderDetailDialog.close());

/**
 * Tells the customer about the order's current status (Edge Function "order-notify": email via Resend,
 * and a web push via OneSignal if they allowed notifications). Each status is sent at most once,
 * so calling this after a notes-only change sends nothing.
 * Returns a short note for the toast.
 */
async function emailCustomerAboutOrder(orderId) {
  try {
    const { data, error, sessionEnded } = await notifyOrder(orderId);
    if (sessionEnded) return " (customer not emailed: your sign-in has ended, please sign in again)";
    if (error) return " (customer email failed — check the order-notify logs)";
    const told = [data?.customerEmailed && "emailed", data?.customerPushed && "sent a push"].filter(Boolean);
    return told.length ? ` · customer ${told.join(" and ")}` : "";
  } catch {
    return " (customer email failed)";
  }
}

async function confirmPendingRazorpayFulfillment(order, nextStatus) {
  if (order.paymentMethod !== "Razorpay" || order.paymentStatus !== "pending" ||
      !["confirmed", "shipped", "delivered"].includes(nextStatus)) return true;
  return askConfirmation(
    "Razorpay payment pending",
    `Payment for ${order.orderNumber} is still pending. Do not confirm or ship it until payment is complete. Continue anyway?`,
    "Continue anyway"
  );
}

document.getElementById("orderUpdateForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!state.selectedOrder) return;
  const orderId = state.selectedOrder.id;
  const nextStatus = document.getElementById("orderStatusSelect").value;
  const nextNotes = document.getElementById("orderNotesInput").value.trim().slice(0, 300);
  if (!await confirmPendingRazorpayFulfillment(state.selectedOrder, nextStatus)) return;

  // Confirmed, shipped and delivered orders must have their stock taken out first. The database refuses
  // if there isn't enough stock left (for example, the last piece went to an order confirmed earlier).
  const needsStock = ["confirmed", "shipped", "delivered"].includes(nextStatus) && !state.selectedOrder.stockDeducted;

  try {
    if (needsStock) {
      unwrap(await supabase.rpc("admin_confirm_order", { p_order_id: orderId, p_notes: nextNotes }));
    }
    if (!needsStock || nextStatus !== "confirmed") {
      unwrap(await supabase.from("orders").update({ status: nextStatus, notes: nextNotes }).eq("id", orderId));
    }
    const orderNumber = state.selectedOrder.orderNumber;
    orderDetailDialog.close();
    const emailNote = await emailCustomerAboutOrder(orderId);
    showToast(`Order ${orderNumber} updated to ${nextStatus}${emailNote}`);
    await refreshData(["orders", "products"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `orders/${orderId}`);
    // The stock step may have gone through before the status change failed: show what was saved.
    if (needsStock) await refreshData(["orders", "products"]);
  }
});

document.getElementById("deductStockBtn").addEventListener("click", async () => {
  const order = state.selectedOrder;
  if (!order || order.stockDeducted) return;
  if (!await confirmPendingRazorpayFulfillment(order, "confirmed")) return;
  const ok = await askConfirmation(
    "Confirm order & deduct stock",
    `Mark ${order.orderNumber} as confirmed and deduct ordered quantities from inventory?`,
    "Confirm & deduct"
  );
  if (!ok) return;

  try {
    unwrap(await supabase.rpc("admin_confirm_order", {
      p_order_id: order.id,
      p_notes: document.getElementById("orderNotesInput").value.trim().slice(0, 300)
    }));
    orderDetailDialog.close();
    const emailNote = await emailCustomerAboutOrder(order.id);
    showToast(`Inventory updated for ${order.orderNumber}${emailNote}`);
    await refreshData(["orders", "products"]);
  } catch (error) {
    reportError(error, OperationType.WRITE, `orders/${order.id}`);
  }
});

document.getElementById("deleteOrderBtn").addEventListener("click", async () => {
  const order = state.selectedOrder;
  if (!order) return;
  const ok = await askConfirmation(
    "Delete order permanently",
    `Delete ${order.orderNumber} and its line items? This cannot be undone.`,
    "Delete order"
  );
  if (!ok) return;

  try {
    // Line items are removed with the order (ON DELETE CASCADE).
    unwrap(await supabase.from("orders").delete().eq("id", order.id));
    orderDetailDialog.close();
    showToast(`Deleted order ${order.orderNumber}`);
    await refreshData(["orders", "products"]);
  } catch (error) {
    reportError(error, OperationType.DELETE, `orders/${order.id}`);
  }
});

function slugifyId(name) {
  return String(name || "")
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 80);
}

function productPhotos(product) {
  if (Array.isArray(product?.images) && product.images.length) return [...product.images];
  return product?.image ? [product.image] : [];
}

function renderPhotoGrid() {
  const grid = document.getElementById("prodPhotoGrid");
  if (!state.editingImages.length) {
    grid.innerHTML = `<div class="photo-empty">No photos yet. Click <strong>Upload photos</strong> to add some from your computer or phone.</div>`;
    return;
  }
  grid.innerHTML = state.editingImages.map((img, index) => {
    const url = resolveProductImageUrl(img);
    return `
      <figure class="photo-tile ${index === 0 ? "main" : ""}">
        ${url ? `<img src="${escapeHtml(url)}" alt="Product photo ${index + 1}" referrerpolicy="no-referrer">` : `<div class="photo-broken">Can't show</div>`}
        ${index === 0 ? `<span class="photo-main-tag">Main photo</span>` : ""}
        <figcaption>
          ${index > 0 ? `<button class="btn-xs" type="button" data-photo-main="${index}" title="Use as main photo">★ Main</button>` : ""}
          ${index > 0 ? `<button class="btn-xs" type="button" data-photo-left="${index}" aria-label="Move photo earlier">←</button>` : ""}
          ${index < state.editingImages.length - 1 ? `<button class="btn-xs" type="button" data-photo-right="${index}" aria-label="Move photo later">→</button>` : ""}
          <button class="btn-xs danger" type="button" data-photo-remove="${index}" aria-label="Remove photo">✕</button>
        </figcaption>
      </figure>`;
  }).join("");
}

function addEditingPhoto(value) {
  const clean = String(value || "").trim();
  const status = document.getElementById("prodPhotoStatus");
  if (!clean) return false;
  if (clean.length > 500 || !resolveProductImageUrl(clean)) {
    status.textContent = "That link doesn't look like a photo address. It should start with https://";
    return false;
  }
  if (state.editingImages.includes(clean)) {
    status.textContent = "That photo is already added.";
    return false;
  }
  if (state.editingImages.length >= MAX_PRODUCT_PHOTOS) {
    status.textContent = `You can add up to ${MAX_PRODUCT_PHOTOS} photos per product. Remove one first.`;
    return false;
  }
  state.editingImages.push(clean);
  status.textContent = "";
  renderPhotoGrid();
  return true;
}

function openProductEditor(product = null, { duplicate = false } = {}) {
  const form = document.getElementById("productForm");
  form.reset();
  document.getElementById("productFormError").textContent = "";
  document.getElementById("prodPhotoStatus").textContent = "";
  const isEdit = Boolean(product) && !duplicate;
  state.editingProductId = isEdit ? product.id : null;
  state.editingImages = product ? productPhotos(product) : [];
  document.getElementById("productDialogTitle").textContent = isEdit
    ? `Edit ${product.name}`
    : duplicate ? `Copy of ${product.name}` : "Add New Jewellery Product";
  const idInput = document.getElementById("prodId");
  idInput.readOnly = isEdit;
  // New products start in the category the inventory list is showing, if one is chosen.
  const listCategory = document.getElementById("inventoryCategoryFilter").value;
  fillCategorySelect(document.getElementById("prodCategory"), {
    keep: product?.category ?? (listCategory !== "All" ? listCategory : undefined)
  });

  if (product) {
    const name = duplicate ? `${product.name} (copy)`.slice(0, 80) : product.name;
    document.getElementById("prodName").value = name;
    idInput.value = duplicate ? slugifyId(name) : product.id;
    document.getElementById("prodSku").value = duplicate ? `${product.sku}-B`.slice(0, 40) : product.sku;
    document.getElementById("prodPrice").value = String(product.price);
    document.getElementById("prodOldPrice").value = String(product.oldPrice);
    document.getElementById("prodStock").value = String(product.stock);
    document.getElementById("prodRating").value = product.rating;
    document.getElementById("prodBadge").value = product.badge || "";
    document.getElementById("prodActive").checked = duplicate ? false : Boolean(product.active);
    document.getElementById("prodDescription").value = product.description || "";
  } else {
    document.getElementById("prodStock").value = "15";
    document.getElementById("prodRating").value = "4.8";
    document.getElementById("prodActive").checked = true;
    document.getElementById("prodSku").value = `JWL-${String(state.products.length + 1).padStart(3, "0")}`;
  }

  renderPhotoGrid();
  productDialog.showModal();
}

document.getElementById("prodName").addEventListener("input", event => {
  if (!state.editingProductId) {
    document.getElementById("prodId").value = slugifyId(event.target.value);
  }
});

document.querySelectorAll("[data-preset-img]").forEach(btn => {
  btn.addEventListener("click", () => addEditingPhoto(btn.dataset.presetImg));
});

document.getElementById("addImageLinkBtn").addEventListener("click", () => {
  const input = document.getElementById("prodImageLink");
  if (addEditingPhoto(input.value)) input.value = "";
});

document.getElementById("prodImageLink").addEventListener("keydown", event => {
  if (event.key === "Enter") {
    event.preventDefault();
    document.getElementById("addImageLinkBtn").click();
  }
});

document.getElementById("prodPhotoUpload").addEventListener("change", async event => {
  const input = event.currentTarget;
  const files = Array.from(input.files || []);
  input.value = "";
  if (!files.length) return;
  const status = document.getElementById("prodPhotoStatus");
  const saveBtn = document.getElementById("saveProductBtn");
  const room = MAX_PRODUCT_PHOTOS - state.editingImages.length;
  if (room <= 0) {
    status.textContent = `You can add up to ${MAX_PRODUCT_PHOTOS} photos per product. Remove one first.`;
    return;
  }
  const toUpload = files.slice(0, room);
  saveBtn.disabled = true;
  let done = 0;
  const failures = [];
  for (const file of toUpload) {
    status.textContent = `Uploading photo ${done + 1} of ${toUpload.length}…`;
    try {
      const url = await uploadProductImage(file);
      state.editingImages.push(url);
      renderPhotoGrid();
    } catch (error) {
      failures.push(error instanceof Error ? error.message : String(error));
    }
    done += 1;
  }
  saveBtn.disabled = false;
  const skipped = files.length - toUpload.length;
  status.textContent = [
    failures.length ? failures.join(" ") : `${toUpload.length} photo${toUpload.length === 1 ? "" : "s"} uploaded. Remember to click Save product.`,
    skipped ? `${skipped} photo(s) skipped — the limit is ${MAX_PRODUCT_PHOTOS}.` : ""
  ].filter(Boolean).join(" ");
});

document.getElementById("prodPhotoGrid").addEventListener("click", event => {
  const btn = event.target.closest("button");
  if (!btn) return;
  const imgs = state.editingImages;
  if (btn.dataset.photoRemove !== undefined) {
    imgs.splice(Number(btn.dataset.photoRemove), 1);
  } else if (btn.dataset.photoMain !== undefined) {
    const [img] = imgs.splice(Number(btn.dataset.photoMain), 1);
    imgs.unshift(img);
  } else if (btn.dataset.photoLeft !== undefined) {
    const i = Number(btn.dataset.photoLeft);
    [imgs[i - 1], imgs[i]] = [imgs[i], imgs[i - 1]];
  } else if (btn.dataset.photoRight !== undefined) {
    const i = Number(btn.dataset.photoRight);
    [imgs[i + 1], imgs[i]] = [imgs[i], imgs[i + 1]];
  }
  renderPhotoGrid();
});

document.getElementById("openNewProductBtn").addEventListener("click", () => openProductEditor(null));
document.getElementById("closeProductDialog").addEventListener("click", () => productDialog.close());
document.getElementById("cancelProductBtn").addEventListener("click", () => productDialog.close());

document.getElementById("productForm").addEventListener("submit", async event => {
  event.preventDefault();
  const errEl = document.getElementById("productFormError");
  errEl.textContent = "";

  const id = document.getElementById("prodId").value.trim();
  const name = document.getElementById("prodName").value.trim();
  const category = document.getElementById("prodCategory").value;
  const sku = document.getElementById("prodSku").value.trim();
  const price = Number(document.getElementById("prodPrice").value);
  const oldPrice = Number(document.getElementById("prodOldPrice").value);
  const stock = Number.parseInt(document.getElementById("prodStock").value, 10);
  const rating = document.getElementById("prodRating").value.trim();
  const badge = document.getElementById("prodBadge").value.trim();
  const active = document.getElementById("prodActive").checked;
  const description = document.getElementById("prodDescription").value.trim().slice(0, 1000);
  const images = state.editingImages.filter(img => resolveProductImageUrl(img)).slice(0, MAX_PRODUCT_PHOTOS);
  const image = images[0] || "";

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    errEl.textContent = "Product ID can only contain letters, numbers, hyphens, and underscores.";
    return;
  }
  if (!category) {
    errEl.textContent = "Add a category first (Categories, in the menu on the left), then choose it here.";
    return;
  }
  if (!state.editingProductId && state.products.some(p => p.id === id)) {
    errEl.textContent = `A product with the ID "${id}" already exists. Change the name or the Product ID.`;
    return;
  }
  if (oldPrice < price) {
    errEl.textContent = "Original MRP must be greater than or equal to selling price.";
    return;
  }
  if (!image) {
    errEl.textContent = "Add at least one photo so customers can see the product.";
    return;
  }

  const fields = { name, category, sku, price, oldPrice, stock, rating, badge, active, image, images, description };
  try {
    if (state.editingProductId) {
      unwrap(await supabase.from("products").update(fields).eq("id", state.editingProductId));
      showToast(`Updated ${name}`);
    } else {
      unwrap(await supabase.from("products").insert({ id, ...fields, reviewCount: 0 }));
      showToast(`Added ${name} to catalog`);
    }
    productDialog.close();
    await refreshData(["products"]);
  } catch (error) {
    errEl.textContent = friendlyError(error);
    reportError(error, state.editingProductId ? OperationType.UPDATE : OperationType.CREATE, `products/${id}`, friendlyError(error));
  }
});

// ---------- Categories tab ----------

const categoryDialog = document.getElementById("categoryDialog");
const categoryForm = document.getElementById("categoryForm");
let categorySlugEdited = false; // the admin typed their own link name, so the name no longer fills it in
let categoryUploading = false;
let categoryForProduct = false; // opened from the product editor: the new category is chosen there once saved

function categoryProductCounts() {
  const counts = new Map();
  for (const p of state.products) {
    const c = counts.get(p.category) || { total: 0, hidden: 0 };
    c.total += 1;
    if (!p.active) c.hidden += 1;
    counts.set(p.category, c);
  }
  return counts;
}

const initialOf = name => escapeHtml(String(name || "?").trim().charAt(0).toUpperCase() || "?");

function renderCategoriesTable() {
  if (!ready("categories", "products")) return;
  const wrap = document.getElementById("categoriesTableWrap");
  const list = state.categories;
  if (!list.length) {
    wrap.innerHTML = `
      <div class="admin-empty">
        <p>No categories yet. Add one, then sort products into it from the product editor.</p>
        <button class="primary-btn" type="button" data-new-category>Add category</button>
      </div>`;
    return;
  }
  const counts = categoryProductCounts();
  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>Order</th>
          <th>Category</th>
          <th class="num">Products</th>
          <th>In shop menu?</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${list.map((c, i) => {
          const slug = escapeHtml(c.slug);
          const name = escapeHtml(c.name);
          const ownPicture = resolveProductImageUrl(c.image);
          const picture = ownPicture || resolveProductImageUrl(state.products.find(p => p.category === c.slug)?.image);
          const n = counts.get(c.slug) || { total: 0, hidden: 0 };
          return `
            <tr>
              <td>
                <div class="order-arrows">
                  <button class="btn-xs" type="button" data-category-move="-1" data-category="${slug}" aria-label="Move ${name} up" ${i === 0 ? "disabled" : ""}>↑</button>
                  <button class="btn-xs" type="button" data-category-move="1" data-category="${slug}" aria-label="Move ${name} down" ${i === list.length - 1 ? "disabled" : ""}>↓</button>
                </div>
              </td>
              <td>
                <div class="product-cell">
                  ${picture
                    ? `<img class="product-thumb" src="${escapeHtml(picture)}" alt="" referrerpolicy="no-referrer">`
                    : `<div class="product-thumb category-thumb-blank" aria-hidden="true">${initialOf(c.name)}</div>`}
                  <div>
                    <div class="cell-main">${name}</div>
                    <div class="cell-sub">/?category=${slug}${ownPicture || !picture ? "" : " · picture from a product"}</div>
                    ${c.description ? `<div class="cell-sub">${escapeHtml(c.description)}</div>` : ""}
                  </div>
                </div>
              </td>
              <td class="num">
                <div class="cell-main">${n.total}</div>
                ${n.hidden ? `<div class="cell-sub">${n.hidden} hidden</div>` : ""}
              </td>
              <td>
                <button class="toggle-pill ${c.visible ? "on" : ""}" type="button" data-category-visible="${slug}" aria-pressed="${c.visible ? "true" : "false"}"
                  title="${c.visible ? "In the shop menu. Click to hide it from the menu." : "Not in the shop menu. Click to show it."}">
                  ${c.visible ? "Shown" : "Hidden"}
                </button>
              </td>
              <td class="num">
                <div class="table-actions">
                  <button class="btn-xs" type="button" data-category-products="${slug}" ${n.total ? "" : "disabled"} title="See these products in Inventory">View products</button>
                  <button class="btn-xs" type="button" data-edit-category="${slug}">Edit</button>
                  <button class="btn-xs danger" type="button" data-delete-category="${slug}">Delete</button>
                </div>
              </td>
            </tr>`;
        }).join("")}
      </tbody>
    </table>`;
}

/** "Nose pins" → "Nose-pins": letters and numbers only, joined by hyphens. */
function slugifyCategory(name) {
  return String(name || "")
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .replace(/[^A-Za-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function renderCategoryImagePreview() {
  const url = resolveProductImageUrl(document.getElementById("catImage").value.trim());
  document.getElementById("catImagePreview").innerHTML = url
    ? `<img src="${escapeHtml(url)}" alt="" referrerpolicy="no-referrer">`
    : `<span aria-hidden="true">${initialOf(document.getElementById("catName").value)}</span>`;
}

const CATEGORY_IMAGE_HINT = "Without a picture, the first product photo in the category is used.";

function openCategoryEditor(category = null, { forProduct = false } = {}) {
  categoryForProduct = forProduct && !category;
  categoryForm.reset();
  document.getElementById("categoryFormError").textContent = "";
  document.getElementById("catImageStatus").textContent = CATEGORY_IMAGE_HINT;
  state.editingCategorySlug = category?.slug || null;
  categorySlugEdited = Boolean(category);
  document.getElementById("categoryDialogTitle").textContent = category ? `Edit ${category.name}` : "Add category";
  document.getElementById("catName").value = category?.name || "";
  const slugInput = document.getElementById("catSlug");
  slugInput.value = category?.slug || "";
  slugInput.readOnly = Boolean(category);
  document.getElementById("catSlugHint").textContent = category
    ? `Links to this category use /?category=${category.slug}. This can't be changed, so those links keep working.`
    : "Used in links such as /?category=Nose-pins. It can't be changed later, so links keep working.";
  document.getElementById("catDescription").value = category?.description || "";
  document.getElementById("catImage").value = category?.image || "";
  document.getElementById("catVisible").checked = category ? Boolean(category.visible) : true;
  renderCategoryImagePreview();
  categoryDialog.showModal();
  document.getElementById("catName").focus();
}

document.getElementById("catName").addEventListener("input", event => {
  if (!state.editingCategorySlug && !categorySlugEdited) {
    document.getElementById("catSlug").value = slugifyCategory(event.target.value);
  }
  renderCategoryImagePreview();
});
document.getElementById("catSlug").addEventListener("input", event => {
  categorySlugEdited = event.target.value.trim() !== "";
});
document.getElementById("catImage").addEventListener("input", renderCategoryImagePreview);
document.getElementById("catImageClear").addEventListener("click", () => {
  document.getElementById("catImage").value = "";
  document.getElementById("catImageStatus").textContent = CATEGORY_IMAGE_HINT;
  renderCategoryImagePreview();
});

document.getElementById("catImageUpload").addEventListener("change", async event => {
  const input = event.currentTarget;
  const file = input.files?.[0];
  input.value = "";
  if (!file) return;
  const status = document.getElementById("catImageStatus");
  const saveBtn = document.getElementById("saveCategoryBtn");
  categoryUploading = true;
  saveBtn.disabled = true;
  status.textContent = "Uploading picture…";
  try {
    document.getElementById("catImage").value = await uploadProductImage(file);
    status.textContent = "Picture uploaded. Remember to click Save category.";
    renderCategoryImagePreview();
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : "The picture couldn't be uploaded. Please try again.";
  } finally {
    categoryUploading = false;
    saveBtn.disabled = false;
  }
});

categoryForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (categoryUploading) return;
  const errEl = document.getElementById("categoryFormError");
  errEl.textContent = "";
  const editing = state.editingCategorySlug;
  const name = document.getElementById("catName").value.trim().replace(/\s+/g, " ");
  const slug = editing || document.getElementById("catSlug").value.trim();
  const description = document.getElementById("catDescription").value.trim().slice(0, 160);
  const image = document.getElementById("catImage").value.trim();
  const visible = document.getElementById("catVisible").checked;

  if (!name || name.length > 40 || /[<>]/.test(name)) {
    errEl.textContent = "Give the category a name of up to 40 characters (without < or >).";
    return;
  }
  if (/[<>]/.test(description)) {
    errEl.textContent = "The description can't contain < or >.";
    return;
  }
  if (!CATEGORY_SLUG.test(slug)) {
    errEl.textContent = "The link name can only use letters, numbers, hyphens and underscores (up to 40).";
    return;
  }
  if (image && !(/^photo-[a-zA-Z0-9-]+$/.test(image) || /^https:\/\/[^\s"'<>]+$/.test(image))) {
    errEl.textContent = "The picture must be an https:// link or an Unsplash photo ID (photo-…).";
    return;
  }
  if (state.categories.some(c => c.slug !== editing && c.name.trim().toLowerCase() === name.toLowerCase())) {
    errEl.textContent = `There's already a category called “${name}”.`;
    return;
  }
  if (!editing && state.categories.some(c => c.slug.toLowerCase() === slug.toLowerCase())) {
    errEl.textContent = `The link name “${slug}” is already used by another category. Choose a different one.`;
    return;
  }

  const saveBtn = document.getElementById("saveCategoryBtn");
  const forProduct = categoryForProduct;
  saveBtn.disabled = true;
  try {
    if (editing) {
      unwrap(await supabase.from("categories").update({ name, description, image, visible }).eq("slug", editing));
      showToast(`Updated ${name}`);
    } else {
      const sortOrder = Math.min(100000, state.categories.reduce((max, c) => Math.max(max, Number(c.sortOrder) || 0), 0) + 10);
      unwrap(await supabase.from("categories").insert({ slug, name, description, image, visible, sortOrder }));
      showToast(`Added ${name}`);
    }
    categoryDialog.close();
    await refreshData(["categories"]);
    if (forProduct && !editing && productDialog.open) {
      fillCategorySelect(document.getElementById("prodCategory"), { keep: slug });
    }
  } catch (error) {
    errEl.textContent = friendlyError(error);
    reportError(error, editing ? OperationType.UPDATE : OperationType.CREATE, `categories/${slug}`, friendlyError(error));
  } finally {
    saveBtn.disabled = false;
  }
});

async function toggleCategoryVisibility(slug) {
  const category = state.categories.find(c => c.slug === slug);
  if (!category) return;
  try {
    unwrap(await supabase.from("categories").update({ visible: !category.visible }).eq("slug", slug));
    showToast(category.visible ? `${category.name} is hidden from the shop menu` : `${category.name} is back in the shop menu`);
    await refreshData(["categories"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `categories/${slug}`);
  }
}

async function moveCategory(slug, step) {
  const list = state.categories.slice();
  const from = list.findIndex(c => c.slug === slug);
  const to = from + step;
  if (from < 0 || to < 0 || to >= list.length) return;
  [list[from], list[to]] = [list[to], list[from]];
  // Shown straight away; the database is updated in the background.
  state.categories = list.map((c, i) => ({ ...c, sortOrder: (i + 1) * 10 }));
  renderCategoriesTable();
  try {
    unwrap(await supabase.rpc("admin_reorder_categories", { p_slugs: list.map(c => c.slug) }));
  } catch (error) {
    reportError(error, OperationType.UPDATE, "categories/order");
    await refreshData(["categories"]);
  }
}

async function deleteCategory(slug) {
  const category = state.categories.find(c => c.slug === slug);
  if (!category) return;
  await ensureData(["products"]);
  const count = state.products.filter(p => p.category === slug).length;
  const pieces = `${count} product${count === 1 ? "" : "s"}`;
  let moveTo = null;
  if (count) {
    const others = state.categories.filter(c => c.slug !== slug);
    if (!others.length) {
      showToast(`Add another category first, so the ${pieces} in ${category.name} have somewhere to go.`, true);
      return;
    }
    moveTo = await askInput({
      title: `Delete ${category.name}`,
      message: `${category.name} has ${pieces}. Choose the category to move ${count === 1 ? "it" : "them"} to; then ${category.name} is deleted.`,
      type: "select",
      options: others.map(c => [c.slug, c.name]),
      value: others[0].slug,
      okLabel: "Move and delete"
    });
    if (moveTo === null || !others.some(c => c.slug === moveTo)) return;
  } else {
    const ok = await askConfirmation(
      `Delete ${category.name}?`,
      `It has no products. Links to /?category=${slug} will show all jewellery instead.`,
      "Delete category"
    );
    if (!ok) return;
  }
  try {
    const moved = unwrap(await supabase.rpc("admin_delete_category", { p_slug: slug, p_move_to: moveTo }));
    showToast(moved ? `Deleted ${category.name}. ${pieces} moved to ${categoryName(moveTo)}.` : `Deleted ${category.name}`);
    await refreshData(moved ? ["categories", "products"] : ["categories"]);
  } catch (error) {
    reportError(error, OperationType.DELETE, `categories/${slug}`);
  }
}

document.getElementById("openNewCategoryBtn").addEventListener("click", () => openCategoryEditor(null));
document.getElementById("prodNewCategoryBtn").addEventListener("click", async () => {
  await ensureData(["categories"]);
  openCategoryEditor(null, { forProduct: true });
});
categoryDialog.addEventListener("close", () => {
  categoryForProduct = false;
});
document.getElementById("closeCategoryDialog").addEventListener("click", () => categoryDialog.close());
document.getElementById("cancelCategoryBtn").addEventListener("click", () => categoryDialog.close());

document.getElementById("categoriesTableWrap").addEventListener("click", event => {
  const btn = event.target.closest("button");
  if (!btn || btn.disabled) return;
  if (btn.hasAttribute("data-new-category")) openCategoryEditor(null);
  else if (btn.dataset.categoryMove) moveCategory(btn.dataset.category, Number(btn.dataset.categoryMove));
  else if (btn.dataset.categoryVisible) toggleCategoryVisibility(btn.dataset.categoryVisible);
  else if (btn.dataset.editCategory) openCategoryEditor(state.categories.find(c => c.slug === btn.dataset.editCategory));
  else if (btn.dataset.deleteCategory) deleteCategory(btn.dataset.deleteCategory);
  else if (btn.dataset.categoryProducts) {
    fillCategorySelect(document.getElementById("inventoryCategoryFilter"), { withAll: true, keep: btn.dataset.categoryProducts });
    document.getElementById("inventoryStockFilter").value = "All";
    document.getElementById("inventorySearchInput").value = "";
    switchTab("inventory");
    renderInventoryTable();
  }
});

async function adjustStock(productId, delta) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  await setStock(productId, Number(product.stock) + delta);
}

async function setStock(productId, value) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  const nextStock = Math.min(100000, Math.max(0, Math.round(Number(value) || 0)));
  if (nextStock === Number(product.stock)) {
    renderInventoryTable();
    return;
  }
  try {
    unwrap(await supabase.from("products").update({ stock: nextStock }).eq("id", productId));
    showToast(`${product.name} stock: ${nextStock}`);
    await refreshData(["products"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

async function toggleProductVisibility(productId) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  try {
    unwrap(await supabase.from("products").update({ active: !product.active }).eq("id", productId));
    showToast(`${product.name} is now ${!product.active ? "visible" : "hidden"}`);
    await refreshData(["products"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

async function deleteProductById(productId) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  const ok = await askConfirmation(
    "Delete product",
    `Remove "${product.name}" (${product.sku}) from inventory?`,
    "Delete"
  );
  if (!ok) return;
  try {
    unwrap(await supabase.from("products").delete().eq("id", productId));
    showToast(`Deleted ${product.name}`);
    await refreshData(["products"]);
  } catch (error) {
    reportError(error, OperationType.DELETE, `products/${productId}`);
  }
}

async function toggleUserRole(uid) {
  const target = state.users.find(u => u.uid === uid);
  if (!target || state.ownerUids.has(uid) || target.uid === state.user?.uid) return;
  const nextRole = target.role === "admin" ? "customer" : "admin";
  const ok = await askConfirmation(
    nextRole === "admin" ? "Grant admin privileges" : "Revoke admin privileges",
    `${nextRole === "admin" ? "Allow" : "Remove"} ${target.email} access to the Admin Console?`,
    nextRole === "admin" ? "Grant admin" : "Revoke admin"
  );
  if (!ok) return;

  try {
    unwrap(await supabase.rpc("admin_set_role", { p_uid: uid, p_role: nextRole }));
    showToast(`${target.email} is now ${nextRole}`);
    await refreshData(["users"]);
  } catch (error) {
    reportError(error, OperationType.WRITE, `users/${uid}`);
  }
}

async function toggleUserStatus(uid) {
  const target = state.users.find(u => u.uid === uid);
  if (!target || state.ownerUids.has(uid) || target.uid === state.user?.uid) return;
  const nextStatus = target.status === "active" ? "suspended" : "active";
  const ok = await askConfirmation(
    nextStatus === "active" ? "Make account active" : "Make account inactive",
    nextStatus === "active"
      ? `${target.email} will be able to place orders and write reviews again.`
      : `${target.email} can still sign in and browse, but won't be able to place orders or write reviews until you make the account active again.${target.role === "admin" ? " Their admin access is not affected; use \"Revoke admin\" for that." : ""}`,
    nextStatus === "active" ? "Make active" : "Make inactive"
  );
  if (!ok) return;
  try {
    unwrap(await supabase.from("profiles").update({ status: nextStatus }).eq("uid", uid));
    showToast(`${target.email} is now ${statusLabel(nextStatus).toLowerCase()}`);
    await refreshData(["users"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

async function sendUserPasswordReset(uid) {
  const target = state.users.find(u => u.uid === uid);
  if (!target?.email) return;
  const socialOnly = !(target.providers || []).includes("password");
  const via = providerLabel(target);
  const ok = await askConfirmation(
    "Send password reset email",
    socialOnly
      ? `${target.email} signs in with ${via}, so that password is managed by ${via} and can't be reset here. ` +
        "This email lets them create a separate password for signing in with email instead. Send it?"
      : `Email ${target.email} a secure link to choose a new password? You will never see their password.`,
    "Send email"
  );
  if (!ok) return;
  try {
    await sendResetEmail(target.email);
    showToast(`Password reset email sent to ${target.email}`);
  } catch (error) {
    const code = error?.code || "";
    showToast(
      /rate_limit/.test(code)
        ? "Too many emails sent recently. Wait a few minutes and try again."
        : `Couldn't send the email: ${friendlyError(error)}`,
      true
    );
    console.error("Password reset failed:", error);
  }
}

function renderUserDetail(uid) {
  const u = state.users.find(x => x.uid === uid);
  if (!u) {
    if (userDetailDialog.open) userDetailDialog.close();
    return;
  }
  const isSelf = u.uid === state.user?.uid;
  const isOwner = state.ownerUids.has(u.uid);
  const orders = state.orders.filter(o => o.userId === uid);
  const reviews = state.reviews.filter(r => r.userId === uid);
  const spent = orders.filter(o => o.status !== "cancelled").reduce((sum, o) => sum + (Number(o.total) || 0), 0);
  const subscriber = state.subscribers.find(s => s.userId === uid);

  document.getElementById("userDetailTitle").textContent = u.name || u.email;
  document.getElementById("userDetailSubtitle").textContent =
    `${u.role === "admin" ? "Administrator" : "Customer"} · ${statusLabel(u.status)} account`;
  document.getElementById("userMetaGrid").innerHTML = `
    <div><span>Email</span><strong>${escapeHtml(u.email)}</strong></div>
    <div><span>Signs in with</span><strong>${escapeHtml(providerLabel(u))}</strong></div>
    <div><span>Account status</span><strong class="status-${escapeHtml(u.status)}">${escapeHtml(statusLabel(u.status))}</strong></div>
    <div><span>Joined</span>${escapeHtml(formatDateTime(u.createdAt))}</div>
    <div><span>Last sign-in</span>${escapeHtml(formatDateTime(u.lastLoginAt || u.updatedAt))}</div>
    <div><span>Orders</span>${orders.length} order${orders.length === 1 ? "" : "s"} · ${escapeHtml(formatInr(spent))} spent</div>
    <div><span>Reviews</span>${reviews.length}</div>
    <div><span>Newsletter</span>${subscriber ? escapeHtml(subscriber.status === "active" ? "Subscribed" : "Unsubscribed") : "Not subscribed"}</div>
  `;

  const actions = [];
  if (isSelf || isOwner) {
    actions.push(`<p class="cell-sub">${isOwner ? "This is a store owner account. Its status and role can't be changed here." : "This is your own account. Ask another admin to change your status or role."}</p>`);
  } else {
    actions.push(`<button class="btn-xs ${u.status === "active" ? "danger" : "approve"}" type="button" data-toggle-user-status="${escapeHtml(u.uid)}">${u.status === "active" ? "Make inactive" : "Make active"}</button>`);
    actions.push(`<button class="btn-xs" type="button" data-toggle-role="${escapeHtml(u.uid)}">${u.role === "admin" ? "Revoke admin access" : "Make admin"}</button>`);
  }
  actions.push(`<button class="btn-xs" type="button" data-reset-password="${escapeHtml(u.uid)}">Send password reset email</button>`);
  document.getElementById("userActions").innerHTML = actions.join("");

  const noteInput = document.getElementById("userAdminNote");
  if (document.activeElement !== noteInput) noteInput.value = u.adminNote || "";

  document.getElementById("userOrdersWrap").innerHTML = orders.length
    ? `<table class="admin-table compact"><tbody>${orders.map(o => `
        <tr>
          <td><div class="cell-main">${escapeHtml(o.orderNumber)}</div><div class="cell-sub">${escapeHtml(formatDateTime(o.createdAt))}</div></td>
          <td><div class="cell-sub">${escapeHtml(o.itemsSummary)}</div></td>
          <td>${paymentBadge(o)}</td>
          <td><span class="status-text status-${escapeHtml(o.status)}">${escapeHtml(o.status)}</span></td>
          <td class="num"><strong>${escapeHtml(formatInr(o.total))}</strong></td>
          <td class="num"><button class="btn-xs" type="button" data-user-open-order="${escapeHtml(o.id)}">Open</button></td>
        </tr>`).join("")}</tbody></table>`
    : `<div class="admin-empty"><p>No orders yet.</p></div>`;

  document.getElementById("userReviewsWrap").innerHTML = reviews.length
    ? reviews.map(r => `
        <div class="user-review">
          <div><strong>${escapeHtml(r.productName)}</strong> <span class="review-stars">${starText(r.rating)}</span>
            <span class="status-text review-status-${escapeHtml(r.status)}">${escapeHtml(r.status === "pending" ? "Waiting" : r.status === "approved" ? "Approved" : "Hidden")}</span></div>
          <div class="review-text">${escapeHtml(r.comment)}</div>
        </div>`).join("")
    : `<div class="admin-empty"><p>No reviews yet.</p></div>`;
}

function renderOpenUserDetail() {
  if (userDetailDialog.open && state.selectedUserUid) renderUserDetail(state.selectedUserUid);
}

async function openUserDetail(uid) {
  await ensureData(["users", "orders", "reviews", "subscribers"]);
  if (!state.users.some(u => u.uid === uid)) {
    showToast("That account's profile could not be found.", true);
    return;
  }
  state.selectedUserUid = uid;
  document.getElementById("userAdminNote").value = "";
  renderUserDetail(uid);
  if (!userDetailDialog.open) userDetailDialog.showModal();
}

document.getElementById("closeUserDetail").addEventListener("click", () => userDetailDialog.close());
userDetailDialog.addEventListener("close", () => {
  state.selectedUserUid = null;
});

document.getElementById("saveUserNoteBtn").addEventListener("click", async () => {
  const uid = state.selectedUserUid;
  if (!uid) return;
  const note = document.getElementById("userAdminNote").value.trim().slice(0, 500);
  try {
    unwrap(await supabase.from("profiles").update({ adminNote: note }).eq("uid", uid));
    showToast("Note saved");
    document.getElementById("userAdminNote").blur();
    await refreshData(["users"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `users/${uid}`);
  }
});

// ---------- Reviews ----------

/** Approves, hides or deletes a review. The database recalculates the product's rating and review count. */
async function commitReviewChange(review, change) {
  const request = change === "delete"
    ? supabase.from("reviews").delete().eq("id", review.id)
    : supabase.from("reviews").update(change).eq("id", review.id);
  unwrap(await request);
}

async function handleReviewAction(action, reviewId) {
  const review = state.reviews.find(r => r.id === reviewId);
  if (!review) return;

  if (action === "reply") {
    state.replyingReviewId = reviewId;
    document.getElementById("reviewReplyQuote").textContent = `${starText(review.rating)}  “${review.comment}” — ${review.userName}`;
    document.getElementById("reviewReplyInput").value = review.adminReply || "";
    reviewReplyDialog.showModal();
    return;
  }

  if (action === "delete") {
    const ok = await askConfirmation(
      "Delete review",
      `Permanently delete ${review.userName}'s review of "${review.productName}"? If you only want to remove it from the store, use Hide instead.`,
      "Delete review"
    );
    if (!ok) return;
  }

  const change = action === "approve" ? { status: "approved" }
    : action === "hide" ? { status: "hidden" }
    : "delete";
  try {
    await commitReviewChange(review, change);
    showToast(action === "approve" ? "Review approved — it's now on the store"
      : action === "hide" ? "Review hidden from the store"
      : "Review deleted");
    await refreshData(["reviews", "products"]);
  } catch (error) {
    reportError(error, OperationType.WRITE, `reviews/${reviewId}`);
  }
}

document.getElementById("closeReviewReply").addEventListener("click", () => reviewReplyDialog.close());
document.getElementById("cancelReviewReply").addEventListener("click", () => reviewReplyDialog.close());
document.getElementById("saveReviewReply").addEventListener("click", async () => {
  const review = state.reviews.find(r => r.id === state.replyingReviewId);
  if (!review) return;
  const reply = document.getElementById("reviewReplyInput").value.trim().slice(0, 500);
  try {
    unwrap(await supabase.from("reviews").update({ adminReply: reply }).eq("id", review.id));
    reviewReplyDialog.close();
    showToast(reply ? "Reply saved" : "Reply removed");
    await refreshData(["reviews"]);
  } catch (error) {
    reportError(error, OperationType.UPDATE, `reviews/${review.id}`);
  }
});

// ---------- Bulk inventory ----------

async function commitProductBatch(updates) {
  // Products getting the same change are updated together in one request.
  const groups = new Map();
  for (const { id, data } of updates) {
    const key = data === "delete" ? "delete" : JSON.stringify(data);
    if (!groups.has(key)) groups.set(key, { data, ids: [] });
    groups.get(key).ids.push(id);
  }
  for (const { data, ids } of groups.values()) {
    const request = data === "delete"
      ? supabase.from("products").delete().in("id", ids)
      : supabase.from("products").update(data).in("id", ids);
    unwrap(await request);
  }
}

async function handleBulkAction(action) {
  const selected = state.products.filter(p => state.selectedProductIds.has(p.id));
  if (action === "clear") {
    state.selectedProductIds.clear();
    renderInventoryTable();
    return;
  }
  if (!selected.length) return;
  const n = selected.length;
  const label = `${n} product${n === 1 ? "" : "s"}`;
  let updates = [];
  let doneMessage = "";

  if (action === "show" || action === "hide") {
    updates = selected.map(p => ({ id: p.id, data: { active: action === "show" } }));
    doneMessage = `${label} ${action === "show" ? "now visible on the store" : "hidden from the store"}`;
  } else if (action === "set-stock" || action === "add-stock") {
    const value = await askInput({
      title: action === "set-stock" ? "Set stock" : "Add stock",
      message: action === "set-stock"
        ? `Set the stock of ${label} to this number of units:`
        : `Add this many units to each of the ${label} (use a minus number to remove units):`,
      value: action === "set-stock" ? "10" : "5",
      min: action === "set-stock" ? 0 : -100000,
      max: 100000
    });
    if (value === null) return;
    const num = Math.round(Number(value));
    updates = selected.map(p => ({
      id: p.id,
      data: { stock: Math.min(100000, Math.max(0, action === "set-stock" ? num : Number(p.stock) + num)) }
    }));
    doneMessage = `Stock updated for ${label}`;
  } else if (action === "category") {
    await ensureData(["categories"]);
    const options = categoryOptions();
    const value = await askInput({
      title: "Change category",
      message: `Move ${label} to this category:`,
      type: "select",
      options: options.map(c => [c.slug, c.name]),
      value: selected[0].category
    });
    if (value === null || !options.some(c => c.slug === value)) return;
    updates = selected.map(p => ({ id: p.id, data: { category: value } }));
    doneMessage = `${label} moved to ${categoryName(value)}`;
  } else if (action === "price") {
    const value = await askInput({
      title: "Change price by percent",
      message: `Raise or lower the selling price of ${label}. Use 10 for +10%, or -20 for a 20% discount. The MRP is raised if needed so it's never below the price.`,
      value: "-10",
      min: -90,
      max: 500
    });
    if (value === null) return;
    const pct = Number(value);
    updates = selected.map(p => {
      const price = Math.min(1000000, Math.max(1, Math.round(Number(p.price) * (1 + pct / 100))));
      return { id: p.id, data: { price, oldPrice: Math.min(2000000, Math.max(Number(p.oldPrice), price)) } };
    });
    doneMessage = `Prices changed by ${pct > 0 ? "+" : ""}${pct}% for ${label}`;
  } else if (action === "delete") {
    const ok = await askConfirmation(
      "Delete products",
      `Permanently delete ${label}? Past orders keep their details, but these products disappear from the store. To remove them temporarily, use "Hide from store" instead.`,
      `Delete ${label}`
    );
    if (!ok) return;
    updates = selected.map(p => ({ id: p.id, data: "delete" }));
    doneMessage = `Deleted ${label}`;
  } else {
    return;
  }

  try {
    await commitProductBatch(updates);
    if (action === "delete") state.selectedProductIds.clear();
    showToast(doneMessage);
    await refreshData(["products"]);
  } catch (error) {
    reportError(error, OperationType.WRITE, "products");
  }
}

document.getElementById("inventoryBulkBar").addEventListener("click", event => {
  const btn = event.target.closest("[data-bulk]");
  if (btn) handleBulkAction(btn.dataset.bulk);
});

document.getElementById("inventoryTableWrap").addEventListener("change", event => {
  const target = event.target;
  if (target.id === "selectAllProducts") {
    const rows = target.closest("table").querySelectorAll("[data-select-product]");
    rows.forEach(cb => {
      if (target.checked) state.selectedProductIds.add(cb.dataset.selectProduct);
      else state.selectedProductIds.delete(cb.dataset.selectProduct);
    });
    renderInventoryTable();
  } else if (target.dataset.selectProduct) {
    if (target.checked) state.selectedProductIds.add(target.dataset.selectProduct);
    else state.selectedProductIds.delete(target.dataset.selectProduct);
    target.closest("tr")?.classList.toggle("row-selected", target.checked);
    renderBulkBar();
  } else if (target.dataset.stockInput) {
    setStock(target.dataset.stockInput, target.value);
  }
});

document.getElementById("inventoryTableWrap").addEventListener("keydown", event => {
  if (event.key === "Enter" && event.target.dataset?.stockInput) {
    event.preventDefault();
    event.target.blur();
  }
});

document.getElementById("storeSettingsForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = {
    announcementText: form.elements.announcementText.value.trim(),
    freeDeliveryNote: form.elements.freeDeliveryNote.value.trim(),
    lowStockThreshold: Number.parseInt(form.elements.lowStockThreshold.value, 10) || 5,
    supportEmail: form.elements.supportEmail.value.trim(),
    codEnabled: Boolean(form.elements.codEnabled.checked)
  };

  try {
    unwrap(await supabase.from("settings").upsert({ id: "store", ...payload }));
    showToast("Store settings saved");
    await refreshData(["settings"]);
  } catch (error) {
    reportError(error, OperationType.WRITE, "settings/store");
  }
});

function downloadCsv(filename, headers, rows) {
  const escapeCell = value => {
    let str = String(value ?? "");
    // Spreadsheet apps run cells starting with = + - @ as formulas (CSV injection). Customer-typed text
    // (names, addresses) can start with them, so such cells get a leading ' unless they are plain numbers.
    if (/^[=+\-@\t\r]/.test(str) && !/^[+-]?\d+(\.\d+)?$/.test(str)) str = `'${str}`;
    return /[",\n\r]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
  };
  const csv = [
    headers.map(escapeCell).join(","),
    ...rows.map(row => row.map(escapeCell).join(","))
  ].join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
}

document.getElementById("exportOrdersCsvBtn").addEventListener("click", async () => {
  await ensureData(["orders"]);
  downloadCsv(
    "Sternes-orders.csv",
    ["Order Number", "Status", "Payment", "Customer", "Phone", "Email", "Address", "City", "State", "PIN", "Items", "Promo Code", "Discount INR", "Total INR", "Created At"],
    state.orders.map(o => [
      o.orderNumber,
      o.status,
      paymentOf(o),
      o.customerName,
      o.customerPhone,
      o.userEmail,
      o.customerAddress,
      o.customerCity,
      o.customerState,
      o.customerPincode,
      o.itemsSummary,
      o.promoCode || "",
      o.discount || 0,
      o.total,
      formatDateTime(o.createdAt)
    ])
  );
  showToast("Orders CSV downloaded");
});

document.getElementById("exportInventoryCsvBtn").addEventListener("click", async () => {
  await ensureData(["products"]);
  downloadCsv(
    "Sternes-inventory.csv",
    ["Product ID", "Name", "SKU", "Category", "Price INR", "MRP INR", "Stock", "Visible", "Rating", "Reviews", "Badge"],
    state.products.map(p => [
      p.id, p.name, p.sku, p.category, p.price, p.oldPrice, p.stock,
      p.active ? "Yes" : "No", p.rating, p.reviewCount || 0, p.badge
    ])
  );
  showToast("Inventory CSV downloaded — open it in Excel or Google Sheets");
});

document.getElementById("exportSubscribersCsvBtn").addEventListener("click", async () => {
  await ensureData(["subscribers"]);
  downloadCsv(
    "Sternes-subscribers.csv",
    ["Email", "Status", "Subscribed At"],
    state.subscribers.map(s => [s.email, s.status, formatDateTime(s.createdAt)])
  );
  showToast("Subscribers CSV downloaded");
});

// Event delegations
document.body.addEventListener("click", async event => {
  const viewOrderBtn = event.target.closest("[data-view-order]");
  if (viewOrderBtn) return openOrderDetail(viewOrderBtn.dataset.viewOrder);

  const restockBtn = event.target.closest("[data-quick-restock]");
  if (restockBtn) return adjustStock(restockBtn.dataset.quickRestock, 5);

  const stockBtn = event.target.closest("[data-stock-delta]");
  if (stockBtn) return adjustStock(stockBtn.dataset.productId, Number(stockBtn.dataset.stockDelta));

  const activeBtn = event.target.closest("[data-toggle-active]");
  if (activeBtn) return toggleProductVisibility(activeBtn.dataset.toggleActive);

  const editProdBtn = event.target.closest("[data-edit-product]");
  if (editProdBtn) {
    const product = state.products.find(p => p.id === editProdBtn.dataset.editProduct);
    if (product) openProductEditor(product);
    return;
  }

  const delProdBtn = event.target.closest("[data-delete-product]");
  if (delProdBtn) return deleteProductById(delProdBtn.dataset.deleteProduct);

  const dupProdBtn = event.target.closest("[data-duplicate-product]");
  if (dupProdBtn) {
    const product = state.products.find(p => p.id === dupProdBtn.dataset.duplicateProduct);
    if (product) openProductEditor(product, { duplicate: true });
    return;
  }

  const viewUserBtn = event.target.closest("[data-view-user]");
  if (viewUserBtn) return openUserDetail(viewUserBtn.dataset.viewUser);

  const resetBtn = event.target.closest("[data-reset-password]");
  if (resetBtn) return sendUserPasswordReset(resetBtn.dataset.resetPassword);

  const userOrderBtn = event.target.closest("[data-user-open-order]");
  if (userOrderBtn) {
    userDetailDialog.close();
    return openOrderDetail(userOrderBtn.dataset.userOpenOrder);
  }

  const campaignBtn = event.target.closest("[data-campaign-action]");
  if (campaignBtn) return handleCampaignAction(campaignBtn.dataset.campaignAction, campaignBtn.dataset.campaignId);

  const revokeBtn = event.target.closest("[data-revoke-code]");
  if (revokeBtn) return revokePromoCode(revokeBtn.dataset.revokeCode);

  const copyBtn = event.target.closest("[data-copy-code]");
  if (copyBtn) return copyText(copyBtn.dataset.copyCode, copyBtn.dataset.copyCode);

  const reviewBtn = event.target.closest("[data-review-action]");
  if (reviewBtn) return handleReviewAction(reviewBtn.dataset.reviewAction, reviewBtn.dataset.reviewId);

  const roleBtn = event.target.closest("[data-toggle-role]");
  if (roleBtn) return toggleUserRole(roleBtn.dataset.toggleRole);

  const userStatusBtn = event.target.closest("[data-toggle-user-status]");
  if (userStatusBtn) return toggleUserStatus(userStatusBtn.dataset.toggleUserStatus);

  const toggleSubBtn = event.target.closest("[data-toggle-sub]");
  if (toggleSubBtn) {
    const sub = state.subscribers.find(s => s.id === toggleSubBtn.dataset.toggleSub);
    if (!sub) return;
    const nextStatus = sub.status === "active" ? "unsubscribed" : "active";
    try {
      unwrap(await supabase.from("subscribers").update({ status: nextStatus }).eq("id", sub.id));
      showToast(`${sub.email} marked ${nextStatus}`);
      await refreshData(["subscribers"]);
    } catch (error) {
      reportError(error, OperationType.UPDATE, `subscribers/${sub.id}`);
    }
    return;
  }

  const delSubBtn = event.target.closest("[data-delete-sub]");
  if (delSubBtn) {
    const sub = state.subscribers.find(s => s.id === delSubBtn.dataset.deleteSub);
    if (!sub) return;
    try {
      unwrap(sub.guest
        ? await supabase.from("newsletter_signups").delete().eq("email", sub.email)
        : await supabase.from("subscribers").delete().eq("id", sub.id));
      showToast(`Removed ${sub.email}`);
      await refreshData(["subscribers"]);
    } catch (error) {
      reportError(error, OperationType.DELETE, `subscribers/${sub.id}`);
    }
  }
});

document.getElementById("orderStatusFilters").addEventListener("click", event => {
  const btn = event.target.closest("[data-status]");
  if (!btn) return;
  state.orderStatusFilter = btn.dataset.status;
  document.querySelectorAll("#orderStatusFilters button").forEach(b => {
    b.classList.toggle("active", b === btn);
  });
  renderOrdersTable();
});

document.getElementById("orderSearchInput").addEventListener("input", renderOrdersTable);
document.getElementById("orderPaymentFilter").addEventListener("change", renderOrdersTable);
document.getElementById("inventorySearchInput").addEventListener("input", renderInventoryTable);
document.getElementById("inventoryCategoryFilter").addEventListener("change", renderInventoryTable);
document.getElementById("inventoryStockFilter").addEventListener("change", renderInventoryTable);
document.getElementById("inventorySort").addEventListener("change", renderInventoryTable);
document.getElementById("userSearchInput").addEventListener("input", renderUsersTable);
document.getElementById("reviewSearchInput").addEventListener("input", renderReviewsTable);
document.getElementById("reviewRatingFilter").addEventListener("change", renderReviewsTable);
document.getElementById("reviewStatusFilters").addEventListener("click", event => {
  const btn = event.target.closest("[data-review-status]");
  if (!btn) return;
  state.reviewStatusFilter = btn.dataset.reviewStatus;
  document.querySelectorAll("#reviewStatusFilters button").forEach(b => {
    b.classList.toggle("active", b === btn);
  });
  renderReviewsTable();
});
document.getElementById("userRoleFilter").addEventListener("change", renderUsersTable);
document.getElementById("userStatusFilter").addEventListener("change", renderUsersTable);
document.getElementById("refreshAllBtn").addEventListener("click", async event => {
  const btn = event.currentTarget;
  btn.disabled = true;
  btn.classList.add("is-loading");
  try {
    // Everything already loaded, plus whatever the open section needs (orders bring their photos with them).
    const names = new Set([...dataLoaded, ...(TAB_DATA[state.activeTab] || [])]);
    names.delete("orderThumbs");
    await refreshData([...names]);
    showToast("Data refreshed");
  } finally {
    btn.disabled = false;
    btn.classList.remove("is-loading");
  }
});

onAuthStateChanged(async user => {
  state.user = user;
  if (!user) {
    state.profile = null;
    state.isAdmin = false;
    setGate(
      "Admin sign-in required",
      "Sign in with an authorized Google administrator account to manage orders, inventory, and users.",
      [
        {
          label: "Sign in with Google",
          primary: true,
          onClick: async () => {
            try {
              await signInWithGoogle();
            } catch (error) {
              showToast(error instanceof Error ? error.message : "Sign-in cancelled");
            }
          }
        },
        { label: "Return to storefront", href: "/" }
      ]
    );
    return;
  }

  try {
    const { profile, isAdmin } = await syncUserProfile(user);
    state.profile = profile;
    state.isAdmin = isAdmin;

    if (!isAdmin) {
      setGate(
        "Administrator access required",
        `Signed in as ${user.email}, which does not have store admin privileges. Ask the store owner or an existing administrator to grant access.`,
        [
          {
            label: "Sign out",
            primary: true,
            onClick: async () => {
              await logOutUser();
            }
          },
          { label: "Return to storefront", href: "/" }
        ]
      );
      return;
    }

    adminGate.hidden = true;
    adminShell.hidden = false;
    if (dataLoadedFor !== user.uid) {
      dataLoadedFor = user.uid;
      dataLoaded.clear();
    }
    // Lets this administrator keep using the shop while it's closed to customers (Website availability).
    setAdminPreviewCookie().catch(() => {});
    if (window.location.hash === "#availability") switchTab("availability");
    document.getElementById("adminUserName").textContent = profile?.name || user.displayName || "Administrator";
    document.getElementById("adminUserEmail").textContent = user.email || "";
    // The open section first, then the rest in the background.
    await loadSection(state.activeTab);
    prefetchOtherSections();
  } catch (error) {
    setGate(
      "Could not verify admin session",
      error instanceof Error ? error.message : "Database verification failed.",
      [
        { label: "Retry", primary: true, onClick: () => window.location.reload() },
        { label: "Return to storefront", href: "/" }
      ]
    );
  }
});
