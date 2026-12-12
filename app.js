import {
  DEFAULT_PRODUCTS,
  DEFAULT_SETTINGS,
  OperationType,
  auth,
  db,
  collection,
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
  query,
  resolveProductImageUrl,
  serverTimestamp,
  setDoc,
  signInWithGoogle,
  syncUserProfile,
  updateDoc,
  where,
  writeBatch
} from "/firebase-client.js";

let products = [...DEFAULT_PRODUCTS];
let storeSettings = { ...DEFAULT_SETTINGS };
let currentUser = null;
let currentProfile = null;
let currentIsAdmin = false;
let activeCategory = "All";
const cartItems = new Map();
const wishlist = new Set();
let toastTimer;

const grid = document.getElementById("productGrid");
const searchInput = document.getElementById("searchInput");
const cartCount = document.getElementById("cartCount");
const toast = document.getElementById("toast");
const cartDialog = document.getElementById("cartDialog");
const cartLines = document.getElementById("cartLines");
const cartTotal = document.getElementById("cartTotal");
const checkoutForm = document.getElementById("checkoutForm");
const checkoutAuthBox = document.getElementById("checkoutAuthBox");
const checkoutMessage = document.getElementById("checkoutMessage");
const placeOrderButton = document.getElementById("placeOrderButton");
const accountDialog = document.getElementById("accountDialog");
const accountError = document.getElementById("accountError");
const accountTitle = document.getElementById("accountTitle");
const accountSubtitle = document.getElementById("accountSubtitle");
const authPane = document.getElementById("authPane");
const signedInPanel = document.getElementById("signedInPanel");
const profileButton = document.getElementById("profileButton");
const openAdminConsoleLink = document.getElementById("openAdminConsoleLink");
const myOrdersList = document.getElementById("myOrdersList");

function showToast(message) {
  toast.textContent = message;
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), 2600);
}

function updateAccountButton() {
  const label = profileButton.querySelector(".label");
  const displayName = currentProfile?.name || currentUser?.displayName || "Account";
  label.textContent = currentUser ? `Hi, ${displayName.split(" ")[0]}` : "Account";
  profileButton.setAttribute(
    "aria-label",
    currentUser ? `Your account, signed in as ${displayName}` : "Your account"
  );
}

function syncCheckoutAuthState() {
  const hasItems = cartItems.size > 0;
  const signedIn = Boolean(currentUser);
  const codEnabled = Boolean(storeSettings.codEnabled);

  checkoutAuthBox.hidden = !hasItems || signedIn;
  checkoutForm.hidden = !hasItems || !signedIn;
  placeOrderButton.disabled = !codEnabled;

  const codBox = document.getElementById("codChoiceBox");
  if (codEnabled) {
    codBox.innerHTML = "<strong>Payment: Cash on Delivery</strong>Pay in cash when your order arrives.";
  } else {
    codBox.innerHTML = "<strong>Checkout Temporarily Paused</strong>Cash on Delivery orders are currently paused by the store.";
  }

  if (signedIn && !checkoutForm.elements.name.value) {
    checkoutForm.elements.name.value = currentProfile?.name || currentUser.displayName || "";
  }
}

async function loadStorefrontCatalog() {
  try {
    const snap = await getDocs(
      query(collection(db, "products"), where("active", "==", true), limit(60))
    );
    if (!snap.empty) {
      products = snap.docs.map(d => ({ id: d.id, ...d.data() }));
    } else {
      products = [...DEFAULT_PRODUCTS];
    }
  } catch (error) {
    console.warn("Using default storefront catalog:", error);
    products = [...DEFAULT_PRODUCTS];
  }
  renderProducts();
}

async function loadStoreSettings() {
  try {
    const snap = await getDoc(doc(db, "settings", "store"));
    if (snap.exists()) {
      storeSettings = { ...DEFAULT_SETTINGS, ...snap.data() };
      const banner = document.getElementById("topNoteBanner");
      if (banner && storeSettings.announcementText) {
        banner.textContent = storeSettings.announcementText;
      }
    }
  } catch (error) {
    console.warn("Using default store settings:", error);
  }
  syncCheckoutAuthState();
}

async function loadMyOrders() {
  if (!currentUser) return;
  myOrdersList.innerHTML = `<div class="cart-empty">Loading your orders...</div>`;
  try {
    const snap = await getDocs(
      query(collection(db, "orders"), where("userId", "==", currentUser.uid), limit(25))
    );
    const orders = snap.docs
      .map(d => ({ id: d.id, ...d.data() }))
      .sort((a, b) => {
        const ta = typeof a.createdAt?.toMillis === "function" ? a.createdAt.toMillis() : 0;
        const tb = typeof b.createdAt?.toMillis === "function" ? b.createdAt.toMillis() : 0;
        return tb - ta;
      });

    if (!orders.length) {
      myOrdersList.innerHTML = `<div class="cart-empty">No orders placed yet.</div>`;
      return;
    }

    myOrdersList.innerHTML = orders.map(order => `
      <div class="my-order-card">
        <div class="my-order-head">
          <span>${escapeHtml(order.orderNumber)}</span>
          <span>${escapeHtml(formatInr(order.total))} · ${escapeHtml(order.status)}</span>
        </div>
        <div class="my-order-meta">
          ${escapeHtml(order.itemsSummary)}<br>
          ${escapeHtml(formatDateTime(order.createdAt))} · ${escapeHtml(order.customerCity)}
        </div>
        ${order.status === "placed"
          ? `<button class="my-order-cancel" type="button" data-cancel-order="${escapeHtml(order.id)}">Cancel order</button>`
          : ""}
      </div>
    `).join("");
  } catch (error) {
    myOrdersList.innerHTML = `<div class="cart-empty">Could not load your orders.</div>`;
    handleFirestoreError(error, OperationType.LIST, "orders");
  }
}

async function openAccountDialog() {
  accountError.textContent = "";
  authPane.hidden = Boolean(currentUser);
  signedInPanel.hidden = !currentUser;
  if (currentUser) {
    const name = currentProfile?.name || currentUser.displayName || "Customer";
    accountTitle.textContent = `Hello, ${name}`;
    accountSubtitle.textContent = currentIsAdmin
      ? "Signed in with Store Administrator access."
      : "Signed in to your jwelforyou account.";
    document.getElementById("signedInMessage").textContent =
      `Signed in as ${currentUser.email}${currentProfile?.status === "suspended" ? " (Account suspended)" : ""}.`;
    openAdminConsoleLink.hidden = !currentIsAdmin;
    accountDialog.showModal();
    await loadMyOrders();
  } else {
    accountTitle.textContent = "Your account";
    accountSubtitle.textContent = "Sign in with Google to place orders and track your jewellery.";
    openAdminConsoleLink.hidden = true;
    accountDialog.showModal();
  }
}

function updateCartCount() {
  const count = Array.from(cartItems.values()).reduce((total, quantity) => total + quantity, 0);
  cartCount.textContent = count;
  return count;
}

function renderCart() {
  const entries = Array.from(cartItems.entries()).filter(([id]) => products.some(p => p.id === id));
  const subtotal = entries.reduce((total, [id, quantity]) => {
    const product = products.find(item => item.id === id);
    return total + (product ? product.price * quantity : 0);
  }, 0);

  cartTotal.textContent = formatInr(subtotal);
  syncCheckoutAuthState();

  if (!entries.length) {
    cartLines.innerHTML = '<div class="cart-empty">Your bag is empty. Add a jewellery piece to get started.</div>';
    return;
  }

  cartLines.innerHTML = entries.map(([id, quantity]) => {
    const product = products.find(item => item.id === id);
    return `
      <div class="cart-line">
        <div>
          <div class="cart-line-name">${escapeHtml(product.name)}</div>
          <div class="cart-line-price">${escapeHtml(formatInr(product.price))} each · ${escapeHtml(formatInr(product.price * quantity))} total</div>
        </div>
        <div class="cart-line-actions">
          <div class="quantity-control">
            <button type="button" data-quantity-id="${escapeHtml(id)}" data-quantity-change="-1" aria-label="Decrease ${escapeHtml(product.name)} quantity">−</button>
            <span>${escapeHtml(String(quantity))}</span>
            <button type="button" data-quantity-id="${escapeHtml(id)}" data-quantity-change="1" aria-label="Increase ${escapeHtml(product.name)} quantity">+</button>
          </div>
          <button class="remove-item" type="button" data-remove-id="${escapeHtml(id)}" aria-label="Remove ${escapeHtml(product.name)}">Remove</button>
        </div>
      </div>`;
  }).join("");
}

function renderProducts() {
  const queryText = searchInput.value.trim().toLowerCase();
  const threshold = Number(storeSettings.lowStockThreshold ?? 5);
  const deliveryLabel = storeSettings.freeDeliveryNote || "Free delivery";

  const visibleProducts = products.filter(product => {
    const categoryMatch = activeCategory === "All" || product.category === activeCategory;
    const searchMatch = `${product.name} ${product.category}`.toLowerCase().includes(queryText);
    return categoryMatch && searchMatch;
  });

  if (!visibleProducts.length) {
    grid.innerHTML = '<div class="empty-state">No finds just yet. Try another search or browse all categories.</div>';
    return;
  }

  grid.innerHTML = visibleProducts.map(product => {
    const imgUrl = resolveProductImageUrl(product.image);
    const stock = Number(product.stock ?? 10);
    const outOfStock = stock <= 0;
    const lowStock = stock > 0 && stock <= threshold;
    const discountPct = product.oldPrice > product.price
      ? Math.round((1 - product.price / product.oldPrice) * 100)
      : 0;
    const liked = wishlist.has(product.id);

    return `
      <article class="product-card">
        <div class="product-image">
          ${imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" referrerpolicy="no-referrer">`
            : ""}
          ${product.badge ? `<span class="badge">${escapeHtml(product.badge)}</span>` : ""}
          <button class="wish ${liked ? "liked" : ""}" aria-label="Save ${escapeHtml(product.name)}" data-wish="${escapeHtml(product.id)}">${liked ? "♥" : "♡"}</button>
        </div>
        <div class="product-info">
          <div class="product-title" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</div>
          <div class="product-meta">
            <span class="price">₹${escapeHtml(String(product.price))}</span>
            ${product.oldPrice > product.price ? `<span class="old-price">₹${escapeHtml(String(product.oldPrice))}</span>` : ""}
            ${discountPct > 0 ? `<span class="discount">${escapeHtml(String(discountPct))}% off</span>` : ""}
          </div>
          <span class="delivery">${escapeHtml(deliveryLabel)}</span>
          <span class="rating">★ ${escapeHtml(product.rating || "4.8")}</span>
          ${outOfStock
            ? `<span class="stock-note out">Currently out of stock</span>`
            : lowStock
              ? `<span class="stock-note">Only ${escapeHtml(String(stock))} left</span>`
              : ""}
          <button class="add-to-bag" data-bag="${escapeHtml(product.id)}" ${outOfStock ? "disabled" : ""}>
            ${outOfStock ? "Out of stock" : "Add to bag"}
          </button>
        </div>
      </article>`;
  }).join("");
}

function selectCategory(category, scroll = true) {
  activeCategory = category;
  document.querySelectorAll(".category-nav button").forEach(button => {
    button.classList.toggle("active", button.dataset.category === category);
  });
  renderProducts();
  document.getElementById("featuredTitle").textContent = category === "All" ? "Today’s jewellery picks" : `${category} for you`;
  if (scroll) {
    document.getElementById("featured").scrollIntoView({ behavior: "smooth", block: "start" });
  }
}

document.querySelector(".category-nav").addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (button) selectCategory(button.dataset.category);
});

document.querySelector(".category-grid").addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (button) selectCategory(button.dataset.category);
});

document.querySelectorAll("[data-show-all]").forEach(button => {
  button.addEventListener("click", () => selectCategory("All"));
});

searchInput.addEventListener("input", renderProducts);

grid.addEventListener("click", event => {
  const wishButton = event.target.closest("[data-wish]");
  if (wishButton) {
    const id = wishButton.dataset.wish;
    if (wishlist.has(id)) {
      wishlist.delete(id);
      wishButton.classList.remove("liked");
      wishButton.textContent = "♡";
      showToast("Removed from your favourites");
    } else {
      wishlist.add(id);
      wishButton.classList.add("liked");
      wishButton.textContent = "♥";
      showToast("Saved to your favourites");
    }
    return;
  }

  const bagButton = event.target.closest("[data-bag]");
  if (bagButton) {
    const product = products.find(item => item.id === bagButton.dataset.bag);
    if (!product || Number(product.stock ?? 10) <= 0) {
      showToast("This item is currently out of stock");
      return;
    }
    const quantity = cartItems.get(product.id) || 0;
    const maxAllowed = Math.min(10, Number(product.stock ?? 10));
    if (quantity >= maxAllowed) {
      showToast(`You can order up to ${maxAllowed} of this item`);
      return;
    }
    cartItems.set(product.id, quantity + 1);
    updateCartCount();
    showToast(`${product.name} added to your bag`);
  }
});

document.getElementById("shopNow").addEventListener("click", () => {
  document.getElementById("featured").scrollIntoView({ behavior: "smooth" });
});

document.getElementById("cartButton").addEventListener("click", () => {
  checkoutMessage.textContent = "";
  renderCart();
  cartDialog.showModal();
});
document.getElementById("closeCart").addEventListener("click", () => cartDialog.close());

cartLines.addEventListener("click", event => {
  const removeButton = event.target.closest("[data-remove-id]");
  if (removeButton) {
    cartItems.delete(removeButton.dataset.removeId);
  } else {
    const quantityButton = event.target.closest("[data-quantity-id]");
    if (!quantityButton) return;
    const id = quantityButton.dataset.quantityId;
    const product = products.find(p => p.id === id);
    const maxAllowed = Math.min(10, Number(product?.stock ?? 10));
    const nextQuantity = (cartItems.get(id) || 0) + Number(quantityButton.dataset.quantityChange);
    if (nextQuantity <= 0) cartItems.delete(id);
    else if (nextQuantity <= maxAllowed) cartItems.set(id, nextQuantity);
    else {
      showToast(`Only ${maxAllowed} available to order`);
      return;
    }
  }
  updateCartCount();
  renderCart();
});

async function handleGoogleSignIn(errorTarget) {
  if (errorTarget) errorTarget.textContent = "";
  try {
    await signInWithGoogle();
  } catch (error) {
    const msg = error instanceof Error ? error.message : "Google sign-in could not be completed.";
    if (errorTarget) errorTarget.textContent = msg;
    else showToast(msg);
  }
}

document.getElementById("googleSignInBtn").addEventListener("click", () => handleGoogleSignIn(accountError));
document.getElementById("checkoutSignInBtn").addEventListener("click", () => handleGoogleSignIn(checkoutMessage));

checkoutForm.addEventListener("submit", async event => {
  event.preventDefault();
  checkoutMessage.textContent = "";
  if (!checkoutForm.reportValidity()) return;

  if (!currentUser) {
    checkoutMessage.textContent = "Please sign in with Google to place your order.";
    syncCheckoutAuthState();
    return;
  }

  if (currentProfile?.status === "suspended") {
    checkoutMessage.textContent = "Your account is currently suspended and cannot place new orders.";
    return;
  }

  if (!storeSettings.codEnabled) {
    checkoutMessage.textContent = "Cash on Delivery checkout is currently paused.";
    return;
  }

  const entries = Array.from(cartItems.entries())
    .map(([id, quantity]) => ({ product: products.find(p => p.id === id), quantity }))
    .filter(entry => entry.product);

  if (!entries.length) {
    checkoutMessage.textContent = "Your bag is empty.";
    return;
  }

  placeOrderButton.disabled = true;
  const formData = new FormData(checkoutForm);
  const rawPhone = String(formData.get("phone") || "").replace(/\D/g, "");
  const phoneDigits = rawPhone.length === 12 && rawPhone.startsWith("91") ? rawPhone.slice(2) : rawPhone;
  if (!/^[6-9]\d{9}$/.test(phoneDigits)) {
    checkoutMessage.textContent = "Enter a valid 10-digit Indian mobile number.";
    placeOrderButton.disabled = false;
    return;
  }
  const pincode = String(formData.get("pincode") || "").trim();
  if (!/^\d{6}$/.test(pincode)) {
    checkoutMessage.textContent = "Enter a valid 6-digit PIN code.";
    placeOrderButton.disabled = false;
    return;
  }

  const orderDocRef = doc(collection(db, "orders"));
  const orderNumber = `JWL-${Date.now().toString().slice(-6)}`;
  const itemsCount = entries.reduce((sum, e) => sum + e.quantity, 0);
  const total = entries.reduce((sum, e) => sum + Number(e.product.price) * e.quantity, 0);
  const itemsSummary = entries
    .map(e => `${e.product.name} × ${e.quantity}`)
    .join(", ")
    .slice(0, 300);

  const batch = writeBatch(db);
  batch.set(orderDocRef, {
    orderNumber,
    userId: currentUser.uid,
    userEmail: currentUser.email,
    status: "placed",
    paymentMethod: "Cash on Delivery",
    stockDeducted: false,
    customerName: String(formData.get("name") || "").trim().slice(0, 80),
    customerPhone: `+91${phoneDigits}`,
    customerAddress: String(formData.get("address") || "").trim().slice(0, 300),
    customerCity: String(formData.get("city") || "").trim().slice(0, 60),
    customerState: String(formData.get("state") || "").trim().slice(0, 60),
    customerPincode: pincode,
    itemsSummary,
    itemsCount,
    total,
    notes: "",
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  });

  for (const entry of entries) {
    const itemRef = doc(collection(db, "orders", orderDocRef.id, "items"));
    batch.set(itemRef, {
      orderId: orderDocRef.id,
      userId: currentUser.uid,
      productId: entry.product.id,
      name: String(entry.product.name).slice(0, 80),
      unitPrice: Number(entry.product.price),
      quantity: entry.quantity,
      createdAt: serverTimestamp()
    });
  }

  try {
    await batch.commit();
  } catch (error) {
    placeOrderButton.disabled = false;
    checkoutMessage.textContent = "Could not save order to database. Please try again.";
    handleFirestoreError(error, OperationType.WRITE, `orders/${orderDocRef.id}`);
    return;
  }

  // Best-effort notification to server.js for local backup log + SMTP email if configured
  let emailNotice = "";
  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        orderId: orderDocRef.id,
        orderNumber,
        customer: {
          name: String(formData.get("name") || "").trim(),
          phone: phoneDigits,
          address: String(formData.get("address") || "").trim(),
          city: String(formData.get("city") || "").trim(),
          state: String(formData.get("state") || "").trim(),
          pincode
        },
        items: entries.map(e => ({
          id: e.product.id,
          name: e.product.name,
          unitPrice: Number(e.product.price),
          quantity: e.quantity
        })),
        paymentMethod: "cod"
      })
    });
    if (res.ok) {
      const result = await res.json();
      if (result.emailSent) emailNotice = " Store email notification sent.";
    }
  } catch {
    // Non-blocking notification failure
  }

  cartItems.clear();
  updateCartCount();
  renderCart();
  checkoutForm.reset();
  cartDialog.close();
  placeOrderButton.disabled = false;
  showToast(`Order ${orderNumber} placed! Pay ${formatInr(total)} by cash on delivery.${emailNotice}`);
});

profileButton.addEventListener("click", openAccountDialog);
document.getElementById("closeAccount").addEventListener("click", () => accountDialog.close());
accountDialog.addEventListener("click", event => {
  if (event.target === accountDialog) accountDialog.close();
});

myOrdersList.addEventListener("click", async event => {
  const btn = event.target.closest("[data-cancel-order]");
  if (!btn) return;
  const orderId = btn.dataset.cancelOrder;
  btn.disabled = true;
  try {
    await updateDoc(doc(db, "orders", orderId), {
      status: "cancelled",
      updatedAt: serverTimestamp()
    });
    showToast("Order cancelled");
    await loadMyOrders();
  } catch (error) {
    btn.disabled = false;
    handleFirestoreError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
});

document.getElementById("signOutButton").addEventListener("click", async () => {
  try {
    await logOutUser();
    accountDialog.close();
    showToast("You’ve signed out");
  } catch (error) {
    accountError.textContent = error instanceof Error ? error.message : "Couldn’t sign out.";
  }
});

document.getElementById("subscribeForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const emailInput = form.querySelector('input[type="email"]');
  const email = (emailInput?.value || "").trim().toLowerCase();
  if (!email) return;

  try {
    if (currentUser) {
      await setDoc(doc(db, "subscribers", currentUser.uid), {
        email,
        userId: currentUser.uid,
        status: "active",
        createdAt: serverTimestamp()
      });
    }
    await fetch("/api/subscribers", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email })
    });
    showToast("You’re on the list — lovely things are on their way!");
    form.reset();
  } catch (error) {
    showToast("Could not subscribe right now. Please try again.");
    if (currentUser) {
      handleFirestoreError(error, OperationType.WRITE, `subscribers/${currentUser.uid}`);
    }
  }
});

onAuthStateChanged(auth, async user => {
  currentUser = user;
  if (!user) {
    currentProfile = null;
    currentIsAdmin = false;
    updateAccountButton();
    syncCheckoutAuthState();
    return;
  }
  try {
    const { profile, isAdmin } = await syncUserProfile(user);
    currentProfile = profile;
    currentIsAdmin = isAdmin;
    updateAccountButton();
    syncCheckoutAuthState();
    if (accountDialog.open) {
      openAccountDialog();
    }
  } catch (error) {
    console.error("Auth sync failed:", error);
    updateAccountButton();
    syncCheckoutAuthState();
  }
});

document.getElementById("year").textContent = new Date().getFullYear();

const params = new URLSearchParams(window.location.search);
const initialQuery = params.get("q");
const initialCategory = params.get("category");
if (initialQuery) {
  searchInput.value = initialQuery;
}
if (initialCategory && ["All", "Necklaces", "Earrings", "Rings", "Bracelets", "Sets", "Anklets"].includes(initialCategory)) {
  selectCategory(initialCategory, false);
}

loadStoreSettings();
loadStorefrontCatalog();
