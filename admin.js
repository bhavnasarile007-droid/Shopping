import {
  BOOTSTRAP_ADMIN_EMAIL,
  DEFAULT_PRODUCTS,
  DEFAULT_SETTINGS,
  OperationType,
  auth,
  db,
  collection,
  deleteDoc,
  doc,
  escapeHtml,
  formatDateTime,
  formatInr,
  getDoc,
  getDocs,
  handleFirestoreError,
  limit,
  logOutUser,
  onAuthStateChanged,
  orderBy,
  query,
  resolveProductImageUrl,
  serverTimestamp,
  setDoc,
  signInWithGoogle,
  syncUserProfile,
  updateDoc,
  writeBatch
} from "/firebase-client.js";

const state = {
  user: null,
  profile: null,
  isAdmin: false,
  activeTab: "overview",
  orders: [],
  products: [],
  users: [],
  subscribers: [],
  settings: { ...DEFAULT_SETTINGS },
  orderStatusFilter: "All",
  selectedOrder: null,
  selectedOrderItems: [],
  editingProductId: null
};

const TAB_TITLES = {
  overview: { crumb: "Admin / Overview", title: "Store Overview" },
  orders: { crumb: "Admin / Orders", title: "Orders Administration" },
  inventory: { crumb: "Admin / Inventory", title: "Inventory & Catalog" },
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

let toastTimer;
let confirmResolve = null;

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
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

document.querySelectorAll("[data-jump-tab]").forEach(btn => {
  btn.addEventListener("click", () => switchTab(btn.dataset.jumpTab));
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
    const ordersSnap = await getDocs(query(collection(db, "orders"), orderBy("createdAt", "desc"), limit(150)));
    state.orders = ordersSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "orders");
  }

  try {
    const productsSnap = await getDocs(query(collection(db, "products"), limit(150)));
    state.products = productsSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => a.name.localeCompare(b.name));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "products");
  }

  try {
    const usersSnap = await getDocs(query(collection(db, "users"), limit(150)));
    state.users = usersSnap.docs.map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => (a.email || "").localeCompare(b.email || ""));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "users");
  }

  try {
    const subsSnap = await getDocs(query(collection(db, "subscribers"), limit(200)));
    state.subscribers = subsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, "subscribers");
  }

  try {
    const settingsSnap = await getDoc(doc(db, "settings", "store"));
    state.settings = settingsSnap.exists()
      ? { ...DEFAULT_SETTINGS, ...settingsSnap.data() }
      : { ...DEFAULT_SETTINGS };
  } catch (error) {
    handleFirestoreError(error, OperationType.GET, "settings/store");
  }

  renderAll();
}

function renderNavCounts() {
  document.getElementById("navOrdersCount").textContent = String(state.orders.length);
  document.getElementById("navProductsCount").textContent = String(state.products.length);
  document.getElementById("navUsersCount").textContent = String(state.users.length);
  document.getElementById("navSubsCount").textContent = String(state.subscribers.length);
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
        <p>Your Firestore catalog is currently empty.</p>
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
        <p>No products in Firestore yet. Seed the 8 default jewellery items or add a new product.</p>
        <button class="primary-btn" type="button" id="emptySeedBtn">Seed default 8 items</button>
      </div>`;
    document.getElementById("emptySeedBtn")?.addEventListener("click", seedDefaultProducts);
    return;
  }

  if (!filtered.length) {
    wrap.innerHTML = `<div class="admin-empty"><p>No products match the selected filters.</p></div>`;
    return;
  }

  wrap.innerHTML = `
    <table class="admin-table">
      <thead>
        <tr>
          <th>Product</th>
          <th>Category</th>
          <th class="num">Price</th>
          <th>Stock</th>
          <th>Visibility</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(p => {
          const imgUrl = resolveProductImageUrl(p.image);
          const stockClass = p.stock <= 0 ? "status-out" : p.stock <= threshold ? "status-low" : "status-active";
          const stockLabel = p.stock <= 0 ? "Out of stock" : p.stock <= threshold ? "Low stock" : "In stock";
          return `
            <tr>
              <td>
                <div class="product-cell">
                  ${imgUrl
                    ? `<img class="product-thumb" src="${escapeHtml(imgUrl)}" alt="${escapeHtml(p.name)}" referrerpolicy="no-referrer">`
                    : `<div class="product-thumb"></div>`}
                  <div>
                    <div class="cell-main">${escapeHtml(p.name)}</div>
                    <div class="cell-sub">${escapeHtml(p.sku)} · ${escapeHtml(p.badge || "Standard")}</div>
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
                  <span>${escapeHtml(String(p.stock))}</span>
                  <button type="button" data-stock-delta="1" data-product-id="${escapeHtml(p.id)}" aria-label="Increase stock">+</button>
                </div>
                <div class="cell-sub ${stockClass}">${stockLabel}</div>
              </td>
              <td>
                <button class="btn-xs" type="button" data-toggle-active="${escapeHtml(p.id)}">
                  ${p.active ? "Active" : "Hidden"}
                </button>
              </td>
              <td class="num">
                <div class="table-actions">
                  <button class="btn-xs" type="button" data-edit-product="${escapeHtml(p.id)}">Edit</button>
                  <button class="btn-xs danger" type="button" data-delete-product="${escapeHtml(p.id)}">Delete</button>
                </div>
              </td>
            </tr>`;
        }).join("")}
      </tbody>
    </table>`;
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
          <th>Account Status</th>
          <th>Joined</th>
          <th class="num">Actions</th>
        </tr>
      </thead>
      <tbody>
        ${filtered.map(u => {
          const isSelf = u.uid === state.user?.uid;
          const isOwner = u.email === BOOTSTRAP_ADMIN_EMAIL;
          const lockControls = isSelf || isOwner;
          return `
            <tr>
              <td>
                <div class="cell-main">${escapeHtml(u.name)}</div>
                <div class="cell-sub">${escapeHtml(u.email)}</div>
              </td>
              <td><span class="cell-main">${escapeHtml(u.role === "admin" ? "Administrator" : "Customer")}</span></td>
              <td><span class="status-text status-${escapeHtml(u.status)}">${escapeHtml(u.status)}</span></td>
              <td><span class="cell-sub">${escapeHtml(formatDateTime(u.createdAt))}</span></td>
              <td class="num">
                <div class="table-actions">
                  ${lockControls
                    ? `<span class="cell-sub">${isOwner ? "Primary owner" : "Current session"}</span>`
                    : `
                      <button class="btn-xs" type="button" data-toggle-role="${escapeHtml(u.uid)}">
                        ${u.role === "admin" ? "Revoke admin" : "Make admin"}
                      </button>
                      <button class="btn-xs ${u.status === "active" ? "danger" : ""}" type="button" data-toggle-user-status="${escapeHtml(u.uid)}">
                        ${u.status === "active" ? "Suspend" : "Activate"}
                      </button>
                    `}
                </div>
              </td>
            </tr>`;
        }).join("")}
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
    wrap.innerHTML = `<div class="admin-empty"><p>No signed-in newsletter subscribers recorded yet.</p></div>`;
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
            <td><span class="status-text status-${sub.status === "active" ? "active" : "cancelled"}">${escapeHtml(sub.status)}</span></td>
            <td><span class="cell-sub">${escapeHtml(formatDateTime(sub.createdAt))}</span></td>
            <td class="num">
              <div class="table-actions">
                <button class="btn-xs" type="button" data-toggle-sub="${escapeHtml(sub.id)}">
                  ${sub.status === "active" ? "Unsubscribe" : "Reactivate"}
                </button>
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
  renderOverview();
  renderOrdersTable();
  renderInventoryTable();
  renderUsersTable();
  renderSettingsAndSubscribers();
}

async function seedDefaultProducts() {
  const missing = DEFAULT_PRODUCTS.filter(def => !state.products.some(p => p.id === def.id));
  if (!missing.length) {
    showToast("All 8 default products already exist");
    return;
  }
  const batch = writeBatch(db);
  for (const item of missing) {
    const { id, ...rest } = item;
    batch.set(doc(db, "products", id), {
      ...rest,
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp()
    });
  }
  try {
    await batch.commit();
    showToast(`Seeded ${missing.length} default jewellery items`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "products");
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
    const itemsSnap = await getDocs(query(collection(db, "orders", orderId, "items"), limit(50)));
    state.selectedOrderItems = itemsSnap.docs.map(d => ({ id: d.id, ...d.data() }));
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
    handleFirestoreError(error, OperationType.LIST, `orders/${orderId}/items`);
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
    await updateDoc(doc(db, "orders", orderId), {
      status: nextStatus,
      notes: nextNotes,
      updatedAt: serverTimestamp()
    });
    orderDetailDialog.close();
    showToast(`Order ${state.selectedOrder.orderNumber} updated to ${nextStatus}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
});

document.getElementById("deductStockBtn").addEventListener("click", async () => {
  const order = state.selectedOrder;
  if (!order || order.stockDeducted) return;
  const ok = await askConfirmation(
    "Confirm order & deduct stock",
    `Mark ${order.orderNumber} as confirmed and deduct ordered quantities from Firestore inventory?`,
    "Confirm & deduct"
  );
  if (!ok) return;

  const batch = writeBatch(db);
  for (const item of state.selectedOrderItems) {
    const product = state.products.find(p => p.id === item.productId);
    if (product) {
      const nextStock = Math.max(0, Number(product.stock) - Number(item.quantity));
      batch.update(doc(db, "products", product.id), {
        stock: nextStock,
        updatedAt: serverTimestamp()
      });
    }
  }
  batch.update(doc(db, "orders", order.id), {
    status: order.status === "placed" ? "confirmed" : order.status,
    stockDeducted: true,
    notes: document.getElementById("orderNotesInput").value.trim().slice(0, 300),
    updatedAt: serverTimestamp()
  });

  try {
    await batch.commit();
    orderDetailDialog.close();
    showToast(`Inventory updated for ${order.orderNumber}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `orders/${order.id}`);
  }
});

document.getElementById("deleteOrderBtn").addEventListener("click", async () => {
  const order = state.selectedOrder;
  if (!order) return;
  const ok = await askConfirmation(
    "Delete order permanently",
    `Delete ${order.orderNumber} and its line items from Firestore? This cannot be undone.`,
    "Delete order"
  );
  if (!ok) return;

  const batch = writeBatch(db);
  for (const item of state.selectedOrderItems) {
    batch.delete(doc(db, "orders", order.id, "items", item.id));
  }
  batch.delete(doc(db, "orders", order.id));
  try {
    await batch.commit();
    orderDetailDialog.close();
    showToast(`Deleted order ${order.orderNumber}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `orders/${order.id}`);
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

function openProductEditor(product = null) {
  const form = document.getElementById("productForm");
  form.reset();
  document.getElementById("productFormError").textContent = "";
  state.editingProductId = product ? product.id : null;
  document.getElementById("productDialogTitle").textContent = product ? `Edit ${product.name}` : "Add New Jewellery Product";
  const idInput = document.getElementById("prodId");
  idInput.readOnly = Boolean(product);

  if (product) {
    document.getElementById("prodName").value = product.name;
    idInput.value = product.id;
    document.getElementById("prodCategory").value = product.category;
    document.getElementById("prodSku").value = product.sku;
    document.getElementById("prodPrice").value = String(product.price);
    document.getElementById("prodOldPrice").value = String(product.oldPrice);
    document.getElementById("prodStock").value = String(product.stock);
    document.getElementById("prodRating").value = product.rating;
    document.getElementById("prodBadge").value = product.badge || "";
    document.getElementById("prodActive").checked = Boolean(product.active);
    document.getElementById("prodImage").value = product.image;
  } else {
    document.getElementById("prodStock").value = "15";
    document.getElementById("prodRating").value = "4.8";
    document.getElementById("prodActive").checked = true;
    document.getElementById("prodSku").value = `JWL-${String(state.products.length + 1).padStart(3, "0")}`;
    document.getElementById("prodImage").value = "photo-1617038220319-276d3cfab638";
  }

  productDialog.showModal();
}

document.getElementById("prodName").addEventListener("input", event => {
  if (!state.editingProductId) {
    document.getElementById("prodId").value = slugifyId(event.target.value);
  }
});

document.querySelectorAll("[data-preset-img]").forEach(btn => {
  btn.addEventListener("click", () => {
    document.getElementById("prodImage").value = btn.dataset.presetImg;
  });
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
  const image = document.getElementById("prodImage").value.trim();

  if (!/^[a-zA-Z0-9_-]{1,128}$/.test(id)) {
    errEl.textContent = "Product ID can only contain letters, numbers, hyphens, and underscores.";
    return;
  }
  if (oldPrice < price) {
    errEl.textContent = "Original MRP must be greater than or equal to selling price.";
    return;
  }
  if (!resolveProductImageUrl(image)) {
    errEl.textContent = "Enter a valid Unsplash photo ID or http/https image URL.";
    return;
  }

  try {
    if (state.editingProductId) {
      await updateDoc(doc(db, "products", state.editingProductId), {
        name,
        category,
        sku,
        price,
        oldPrice,
        stock,
        rating,
        badge,
        active,
        image,
        updatedAt: serverTimestamp()
      });
      showToast(`Updated ${name}`);
    } else {
      await setDoc(doc(db, "products", id), {
        name,
        category,
        sku,
        price,
        oldPrice,
        stock,
        rating,
        badge,
        active,
        image,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp()
      });
      showToast(`Added ${name} to catalog`);
    }
    productDialog.close();
    await loadAllAdminData();
  } catch (error) {
    errEl.textContent = error instanceof Error ? error.message : "Could not save product.";
    handleFirestoreError(error, state.editingProductId ? OperationType.UPDATE : OperationType.CREATE, `products/${id}`);
  }
});

async function adjustStock(productId, delta) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  const nextStock = Math.max(0, Number(product.stock) + delta);
  try {
    await updateDoc(doc(db, "products", productId), {
      stock: nextStock,
      updatedAt: serverTimestamp()
    });
    showToast(`${product.name} stock: ${nextStock}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

async function toggleProductVisibility(productId) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  try {
    await updateDoc(doc(db, "products", productId), {
      active: !product.active,
      updatedAt: serverTimestamp()
    });
    showToast(`${product.name} is now ${!product.active ? "visible" : "hidden"}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `products/${productId}`);
  }
}

async function deleteProductById(productId) {
  const product = state.products.find(p => p.id === productId);
  if (!product) return;
  const ok = await askConfirmation(
    "Delete product",
    `Remove "${product.name}" (${product.sku}) from Firestore inventory?`,
    "Delete"
  );
  if (!ok) return;
  try {
    await deleteDoc(doc(db, "products", productId));
    showToast(`Deleted ${product.name}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, `products/${productId}`);
  }
}

async function toggleUserRole(uid) {
  const target = state.users.find(u => u.uid === uid);
  if (!target || target.email === BOOTSTRAP_ADMIN_EMAIL || target.uid === state.user?.uid) return;
  const nextRole = target.role === "admin" ? "customer" : "admin";
  const ok = await askConfirmation(
    nextRole === "admin" ? "Grant admin privileges" : "Revoke admin privileges",
    `${nextRole === "admin" ? "Allow" : "Remove"} ${target.email} access to the Admin Console?`,
    nextRole === "admin" ? "Grant admin" : "Revoke admin"
  );
  if (!ok) return;

  const batch = writeBatch(db);
  batch.update(doc(db, "users", uid), {
    role: nextRole,
    updatedAt: serverTimestamp()
  });
  if (nextRole === "admin") {
    batch.set(doc(db, "admins", uid), {
      uid: target.uid,
      email: target.email,
      grantedBy: state.user.uid,
      createdAt: serverTimestamp()
    });
  } else {
    batch.delete(doc(db, "admins", uid));
  }

  try {
    await batch.commit();
    showToast(`${target.email} is now ${nextRole}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `users/${uid}`);
  }
}

async function toggleUserStatus(uid) {
  const target = state.users.find(u => u.uid === uid);
  if (!target || target.email === BOOTSTRAP_ADMIN_EMAIL || target.uid === state.user?.uid) return;
  const nextStatus = target.status === "active" ? "suspended" : "active";
  try {
    await updateDoc(doc(db, "users", uid), {
      status: nextStatus,
      updatedAt: serverTimestamp()
    });
    showToast(`${target.email} marked ${nextStatus}`);
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.UPDATE, `users/${uid}`);
  }
}

document.getElementById("storeSettingsForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const payload = {
    announcementText: form.elements.announcementText.value.trim(),
    freeDeliveryNote: form.elements.freeDeliveryNote.value.trim(),
    lowStockThreshold: Number.parseInt(form.elements.lowStockThreshold.value, 10) || 5,
    supportEmail: form.elements.supportEmail.value.trim(),
    codEnabled: Boolean(form.elements.codEnabled.checked),
    updatedAt: serverTimestamp()
  };

  try {
    await setDoc(doc(db, "settings", "store"), payload);
    showToast("Store settings saved to Firestore");
    await loadAllAdminData();
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, "settings/store");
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
      await updateDoc(doc(db, "subscribers", sub.id), { status: nextStatus });
      showToast(`${sub.email} marked ${nextStatus}`);
      await loadAllAdminData();
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, `subscribers/${sub.id}`);
    }
    return;
  }

  const delSubBtn = event.target.closest("[data-delete-sub]");
  if (delSubBtn) {
    const sub = state.subscribers.find(s => s.id === delSubBtn.dataset.deleteSub);
    if (!sub) return;
    try {
      await deleteDoc(doc(db, "subscribers", sub.id));
      showToast(`Removed ${sub.email}`);
      await loadAllAdminData();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, `subscribers/${sub.id}`);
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
document.getElementById("userRoleFilter").addEventListener("change", renderUsersTable);
document.getElementById("userStatusFilter").addEventListener("change", renderUsersTable);
document.getElementById("refreshAllBtn").addEventListener("click", async () => {
  await loadAllAdminData();
  showToast("Data refreshed");
});

onAuthStateChanged(auth, async user => {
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
        `Signed in as ${user.email}, which does not have store admin privileges. Ask an existing administrator (${BOOTSTRAP_ADMIN_EMAIL}) to grant access.`,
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
