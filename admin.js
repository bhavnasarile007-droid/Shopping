import {
  DEFAULT_PRODUCTS,
  DEFAULT_SETTINGS,
  OperationType,
  escapeHtml,
  formatDateTime,
  formatInr,
  logDbError,
  logOutUser,
  onAuthStateChanged,
  resolveProductImageUrl,
  sendResetEmail,
  signInWithGoogle,
  supabase,
  syncUserProfile,
  unwrap,
  uploadProductImage
} from "./supabase-client.js";

const CATEGORIES = ["Necklaces", "Earrings", "Rings", "Bracelets", "Sets", "Anklets"];
const PROVIDER_LABELS = { "google.com": "Google", password: "Email & password" };
const MAX_PRODUCT_PHOTOS = 8;

const state = {
  user: null,
  profile: null,
  isAdmin: false,
  ownerUids: new Set(),
  activeTab: "overview",
  orders: [],
  products: [],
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
  replyingReviewId: null
};

const TAB_TITLES = {
  overview: { crumb: "Admin / Overview", title: "Store Overview" },
  orders: { crumb: "Admin / Orders", title: "Orders Administration" },
  inventory: { crumb: "Admin / Inventory", title: "Inventory & Catalog" },
  reviews: { crumb: "Admin / Reviews", title: "Customer Reviews" },
  users: { crumb: "Admin / Users & Roles", title: "Users & Role Access" },
  settings: { crumb: "Admin / Newsletter & Settings", title: "Newsletter & Store Settings" }
};

const adminGate = document.getElementById("adminGate");
const adminShell = document.getElementById("adminShell");
const gateTitle = document.getElementById("gateTitle");
const gateMessage = document.getElementById("gateMessage");
const gateActions = document.getElementById("gateActions");
const adminSidebar = document.getElementById("adminSidebar");
const toast = document.getElementById("toast");

const orderDetailDialog = document.getElementById("orderDetailDialog");
const productDialog = document.getElementById("productDialog");
const confirmDialog = document.getElementById("confirmDialog");
const userDetailDialog = document.getElementById("userDetailDialog");
const reviewReplyDialog = document.getElementById("reviewReplyDialog");
const inputDialog = document.getElementById("inputDialog");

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
  if (msg && msg.length < 160 && !msg.startsWith("{")) return msg;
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

/** A friendly replacement for window.prompt. Supports number and select fields. */
function askInput({ title, message = "", type = "number", value = "", min, max, options = [], okLabel = "Apply" }) {
  document.getElementById("inputDialogTitle").textContent = title;
  document.getElementById("inputDialogMessage").textContent = message;
  document.getElementById("inputDialogOk").textContent = okLabel;
  const field = document.getElementById("inputDialogField");
  if (type === "select") {
    field.innerHTML = `<select class="admin-select full" id="inputDialogValue">${options
      .map(o => `<option value="${escapeHtml(o)}">${escapeHtml(o)}</option>`).join("")}</select>`;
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
  adminSidebar.classList.remove("open");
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

document.getElementById("sidebarToggle").addEventListener("click", () => {
  adminSidebar.classList.toggle("open");
});

document.getElementById("adminSignOutBtn").addEventListener("click", async () => {
  await logOutUser();
  showToast("Signed out");
});

async function loadAllAdminData() {
  if (!state.isAdmin) return;

  try {
    state.orders = unwrap(await supabase.from("orders").select("*").order("createdAt", { ascending: false }).limit(150));
  } catch (error) {
    reportError(error, OperationType.LIST, "orders");
  }

  try {
    state.products = unwrap(await supabase.from("products").select("*").order("name").limit(500));
  } catch (error) {
    reportError(error, OperationType.LIST, "products");
  }

  try {
    state.users = unwrap(await supabase.from("profiles").select("*").order("email").limit(500))
      .map(u => ({ id: u.uid, ...u }));
  } catch (error) {
    reportError(error, OperationType.LIST, "users");
  }

  try {
    // Owner accounts come from Supabase, so their controls can be locked here.
    state.ownerUids = new Set(unwrap(await supabase.rpc("admin_owner_uids")) || []);
  } catch (error) {
    state.ownerUids = new Set();
    reportError(error, OperationType.LIST, "owners");
  }

  try {
    state.subscribers = unwrap(await supabase.from("subscribers").select("*").order("createdAt", { ascending: false }).limit(500));
  } catch (error) {
    reportError(error, OperationType.LIST, "subscribers");
  }

  try {
    // Visitors who joined the newsletter without an account.
    const known = new Set(state.subscribers.map(s => s.email.toLowerCase()));
    const guests = unwrap(await supabase.from("newsletter_signups").select("*").order("createdAt", { ascending: false }).limit(500));
    state.subscribers = state.subscribers.concat(
      guests
        .filter(g => !known.has(g.email))
        .map(g => ({ id: `guest:${g.email}`, email: g.email, status: "guest", createdAt: g.createdAt, guest: true }))
    );
  } catch (error) {
    reportError(error, OperationType.LIST, "newsletter_signups");
  }

  try {
    state.reviews = unwrap(await supabase.from("reviews").select("*").order("createdAt", { ascending: false }).limit(300));
  } catch (error) {
    state.reviews = [];
    reportError(error, OperationType.LIST, "reviews",
      "Reviews couldn't load. Make sure the Supabase migration has been run, then refresh.");
  }

  try {
    const row = unwrap(await supabase.from("settings").select("*").eq("id", "store").maybeSingle());
    state.settings = row ? { ...DEFAULT_SETTINGS, ...row } : { ...DEFAULT_SETTINGS };
  } catch (error) {
    reportError(error, OperationType.GET, "settings/store");
  }

  renderAll();
}

function renderNavCounts() {
  document.getElementById("navOrdersCount").textContent = String(state.orders.length);
  document.getElementById("navProductsCount").textContent = String(state.products.length);
  document.getElementById("navUsersCount").textContent = String(state.users.length);
  document.getElementById("navSubsCount").textContent = String(state.subscribers.length);
  const pendingReviews = state.reviews.filter(r => r.status === "pending").length;
  const reviewsBadge = document.getElementById("navReviewsCount");
  reviewsBadge.textContent = String(pendingReviews);
  reviewsBadge.classList.toggle("attention", pendingReviews > 0);
}

function renderAttentionStrip() {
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

  document.getElementById("kpiRevenue").textContent = formatInr(revenue);
  document.getElementById("kpiRevenueSub").textContent = `${activeOrders.length} active orders`;
  document.getElementById("kpiActiveOrders").textContent = String(pendingOrders.length);
  document.getElementById("kpiOrdersSub").textContent = `${state.orders.length} total orders`;
  document.getElementById("kpiLowStock").textContent = String(lowStockItems.length);
  document.getElementById("kpiStockSub").textContent = `${state.products.length} catalog products`;
  document.getElementById("kpiUsers").textContent = String(state.users.length);
  document.getElementById("kpiSubscribersSub").textContent = `${state.subscribers.length} newsletter subscribers`;

  const recent = state.orders.slice(0, 6);
  const ordersWrap = document.getElementById("overviewOrdersWrap");
  if (!recent.length) {
    ordersWrap.innerHTML = `<div class="admin-empty"><p>No customer orders yet. Orders placed on the storefront will appear here.</p></div>`;
  } else {
    ordersWrap.innerHTML = `
      <table class="admin-table">
        <thead>
          <tr>
            <th>Order</th>
            <th>Customer</th>
            <th>Status</th>
            <th class="num">Total</th>
            <th class="num">Action</th>
          </tr>
        </thead>
        <tbody>
          ${recent.map(order => `
            <tr>
              <td>
                <div class="cell-main">${escapeHtml(order.orderNumber)}</div>
                <div class="cell-sub">${escapeHtml(formatDateTime(order.createdAt))}</div>
              </td>
              <td>
                <div class="cell-main">${escapeHtml(order.customerName)}</div>
                <div class="cell-sub">${escapeHtml(order.customerCity)} · ${escapeHtml(String(order.itemsCount))} items</div>
              </td>
              <td><span class="status-text status-${escapeHtml(order.status)}">${escapeHtml(order.status)}</span></td>
              <td class="num"><strong>${escapeHtml(formatInr(order.total))}</strong></td>
              <td class="num"><button class="btn-xs" type="button" data-view-order="${escapeHtml(order.id)}">Manage</button></td>
            </tr>
          `).join("")}
        </tbody>
      </table>`;
  }

  const stockWrap = document.getElementById("overviewStockWrap");
  if (!state.products.length) {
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

function renderOrdersTable() {
  const queryText = document.getElementById("orderSearchInput").value.trim().toLowerCase();
  const filtered = state.orders.filter(order => {
    const statusMatch = state.orderStatusFilter === "All" || order.status === state.orderStatusFilter;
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
          <th>Status</th>
          <th>Stock</th>
          <th class="num">Total</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(order => `
          <tr>
            <td>
              <div class="cell-main">${escapeHtml(order.orderNumber)}</div>
              <div class="cell-sub">${escapeHtml(formatDateTime(order.createdAt))}</div>
            </td>
            <td>
              <div class="cell-main">${escapeHtml(order.customerName)}</div>
              <div class="cell-sub">${escapeHtml(order.customerPhone)} · ${escapeHtml(order.customerCity)} (${escapeHtml(order.customerPincode)})</div>
            </td>
            <td>
              <div class="cell-main">${escapeHtml(order.itemsSummary)}</div>
              <div class="cell-sub">${escapeHtml(String(order.itemsCount))} units · ${escapeHtml(order.paymentMethod)}</div>
            </td>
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

function renderInventoryTable() {
  const queryText = document.getElementById("inventorySearchInput").value.trim().toLowerCase();
  const catFilter = document.getElementById("inventoryCategoryFilter").value;
  const stockFilter = document.getElementById("inventoryStockFilter").value;
  const threshold = Number(state.settings.lowStockThreshold ?? 5);

  const filtered = state.products.filter(p => {
    const catOk = catFilter === "All" || p.category === catFilter;
    const textOk = !queryText || [p.name, p.sku, p.id, p.category].some(v => String(v || "").toLowerCase().includes(queryText));
    let stockOk = true;
    if (stockFilter === "in") stockOk = p.stock > threshold;
    else if (stockFilter === "low") stockOk = p.stock > 0 && p.stock <= threshold;
    else if (stockFilter === "out") stockOk = p.stock <= 0;
    else if (stockFilter === "hidden") stockOk = !p.active;
    return catOk && textOk && stockOk;
  });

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
              <td>${escapeHtml(p.category)}</td>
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

function renderSettingsAndSubscribers() {
  const form = document.getElementById("storeSettingsForm");
  form.elements.announcementText.value = state.settings.announcementText || DEFAULT_SETTINGS.announcementText;
  form.elements.freeDeliveryNote.value = state.settings.freeDeliveryNote || DEFAULT_SETTINGS.freeDeliveryNote;
  form.elements.lowStockThreshold.value = String(state.settings.lowStockThreshold ?? DEFAULT_SETTINGS.lowStockThreshold);
  form.elements.supportEmail.value = state.settings.supportEmail || DEFAULT_SETTINGS.supportEmail;
  form.elements.codEnabled.checked = Boolean(state.settings.codEnabled);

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

function renderAll() {
  renderNavCounts();
  renderAttentionStrip();
  renderOverview();
  renderOrdersTable();
  renderInventoryTable();
  renderReviewsTable();
  renderUsersTable();
  renderSettingsAndSubscribers();
  if (userDetailDialog.open && state.selectedUserUid) renderUserDetail(state.selectedUserUid);
}

async function seedDefaultProducts() {
  const missing = DEFAULT_PRODUCTS.filter(def => !state.products.some(p => p.id === def.id));
  if (!missing.length) {
    showToast("All 8 default products already exist");
    return;
  }
  try {
    unwrap(await supabase.from("products").insert(missing.map(item => ({ ...item, images: [item.image] }))));
    showToast(`Seeded ${missing.length} default jewellery items`);
    await loadAllAdminData();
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
  document.getElementById("orderDetailSubtitle").textContent = `Placed on ${formatDateTime(order.createdAt)} · ${order.paymentMethod}`;
  document.getElementById("orderMetaGrid").innerHTML = `
    <div><span>Customer</span><strong>${escapeHtml(order.customerName)}</strong><br>${escapeHtml(order.userEmail)}</div>
    <div><span>Phone</span><strong>${escapeHtml(order.customerPhone)}</strong></div>
    <div><span>Delivery Address</span>${escapeHtml(order.customerAddress)}<br>${escapeHtml(order.customerCity)}, ${escapeHtml(order.customerState)} — ${escapeHtml(order.customerPincode)}</div>
    <div><span>Summary</span>${escapeHtml(String(order.itemsCount))} item(s) · Status: <strong>${escapeHtml(order.status)}</strong></div>
  `;
  document.getElementById("orderDetailTotal").textContent = formatInr(order.total);
  document.getElementById("orderStatusSelect").value = order.status;
  document.getElementById("orderStockState").value = order.stockDeducted ? "Deducted from inventory" : "Not yet deducted";
  document.getElementById("orderNotesInput").value = order.notes || "";
  document.getElementById("deductStockBtn").disabled = Boolean(order.stockDeducted);
  document.getElementById("orderDetailItems").innerHTML = `<div class="cart-empty">Loading line items...</div>`;
  orderDetailDialog.showModal();

  try {
    state.selectedOrderItems = unwrap(await supabase.from("order_items").select("*").eq("orderId", orderId).limit(50));
    const itemsEl = document.getElementById("orderDetailItems");
    if (!state.selectedOrderItems.length) {
      itemsEl.innerHTML = `<div class="cart-empty">${escapeHtml(order.itemsSummary)}</div>`;
    } else {
      itemsEl.innerHTML = state.selectedOrderItems.map(item => `
        <div class="cart-line">
          <div>
            <div class="cart-line-name">${escapeHtml(item.name)}</div>
            <div class="cart-line-price">${escapeHtml(formatInr(item.unitPrice))} × ${escapeHtml(String(item.quantity))}</div>
          </div>
          <strong class="num">${escapeHtml(formatInr(item.unitPrice * item.quantity))}</strong>
        </div>
      `).join("");
    }
  } catch (error) {
    reportError(error, OperationType.LIST, `orders/${orderId}/items`);
  }
}

document.getElementById("closeOrderDetail").addEventListener("click", () => orderDetailDialog.close());

document.getElementById("orderUpdateForm").addEventListener("submit", async event => {
  event.preventDefault();
  if (!state.selectedOrder) return;
  const orderId = state.selectedOrder.id;
  const nextStatus = document.getElementById("orderStatusSelect").value;
  const nextNotes = document.getElementById("orderNotesInput").value.trim().slice(0, 300);

  try {
    unwrap(await supabase.from("orders").update({ status: nextStatus, notes: nextNotes }).eq("id", orderId));
    orderDetailDialog.close();
    showToast(`Order ${state.selectedOrder.orderNumber} updated to ${nextStatus}`);
    await loadAllAdminData();
  } catch (error) {
    reportError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
});

document.getElementById("deductStockBtn").addEventListener("click", async () => {
  const order = state.selectedOrder;
  if (!order || order.stockDeducted) return;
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
    showToast(`Inventory updated for ${order.orderNumber}`);
    await loadAllAdminData();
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
    await loadAllAdminData();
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

  if (product) {
    const name = duplicate ? `${product.name} (copy)`.slice(0, 80) : product.name;
    document.getElementById("prodName").value = name;
    idInput.value = duplicate ? slugifyId(name) : product.id;
    document.getElementById("prodCategory").value = product.category;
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
    await loadAllAdminData();
  } catch (error) {
    errEl.textContent = friendlyError(error);
    reportError(error, state.editingProductId ? OperationType.UPDATE : OperationType.CREATE, `products/${id}`, friendlyError(error));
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
    await loadAllAdminData();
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
    await loadAllAdminData();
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
    await loadAllAdminData();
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
    await loadAllAdminData();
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
    await loadAllAdminData();
  } catch (error) {
    reportError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

async function sendUserPasswordReset(uid) {
  const target = state.users.find(u => u.uid === uid);
  if (!target?.email) return;
  const googleOnly = !(target.providers || []).includes("password");
  const ok = await askConfirmation(
    "Send password reset email",
    googleOnly
      ? `${target.email} signs in with Google, so their Google password is managed by Google and can't be reset here. ` +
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

function openUserDetail(uid) {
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
    await loadAllAdminData();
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
    await loadAllAdminData();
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
    await loadAllAdminData();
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
    const value = await askInput({
      title: "Change category",
      message: `Move ${label} to this category:`,
      type: "select",
      options: CATEGORIES,
      value: selected[0].category
    });
    if (value === null || !CATEGORIES.includes(value)) return;
    updates = selected.map(p => ({ id: p.id, data: { category: value } }));
    doneMessage = `${label} moved to ${value}`;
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
    await loadAllAdminData();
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
    await loadAllAdminData();
  } catch (error) {
    reportError(error, OperationType.WRITE, "settings/store");
  }
});

function downloadCsv(filename, headers, rows) {
  const escapeCell = value => {
    const str = String(value ?? "");
    return /[",\n]/.test(str) ? `"${str.replace(/"/g, '""')}"` : str;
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

document.getElementById("exportOrdersCsvBtn").addEventListener("click", () => {
  downloadCsv(
    "jwelforyou-orders.csv",
    ["Order Number", "Status", "Customer", "Phone", "Email", "Address", "City", "State", "PIN", "Items", "Total INR", "Created At"],
    state.orders.map(o => [
      o.orderNumber,
      o.status,
      o.customerName,
      o.customerPhone,
      o.userEmail,
      o.customerAddress,
      o.customerCity,
      o.customerState,
      o.customerPincode,
      o.itemsSummary,
      o.total,
      formatDateTime(o.createdAt)
    ])
  );
  showToast("Orders CSV downloaded");
});

document.getElementById("exportInventoryCsvBtn").addEventListener("click", () => {
  downloadCsv(
    "jwelforyou-inventory.csv",
    ["Product ID", "Name", "SKU", "Category", "Price INR", "MRP INR", "Stock", "Visible", "Rating", "Reviews", "Badge"],
    state.products.map(p => [
      p.id, p.name, p.sku, p.category, p.price, p.oldPrice, p.stock,
      p.active ? "Yes" : "No", p.rating, p.reviewCount || 0, p.badge
    ])
  );
  showToast("Inventory CSV downloaded — open it in Excel or Google Sheets");
});

document.getElementById("exportSubscribersCsvBtn").addEventListener("click", () => {
  downloadCsv(
    "jwelforyou-subscribers.csv",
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
      await loadAllAdminData();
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
      await loadAllAdminData();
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
document.getElementById("inventorySearchInput").addEventListener("input", renderInventoryTable);
document.getElementById("inventoryCategoryFilter").addEventListener("change", renderInventoryTable);
document.getElementById("inventoryStockFilter").addEventListener("change", renderInventoryTable);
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
document.getElementById("refreshAllBtn").addEventListener("click", async () => {
  await loadAllAdminData();
  showToast("Data refreshed");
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
    document.getElementById("adminUserName").textContent = profile?.name || user.displayName || "Administrator";
    document.getElementById("adminUserEmail").textContent = user.email || "";
    await loadAllAdminData();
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
