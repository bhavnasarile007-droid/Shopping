import {
  DEFAULT_PRODUCTS,
  DEFAULT_SETTINGS,
  OperationType,
  createEmailAccount,
  escapeHtml,
  friendlyAuthError,
  formatDateTime,
  formatInr,
  getAccessToken,
  logDbError,
  logOutUser,
  onAuthStateChanged,
  onPasswordRecovery,
  refreshCurrentUser,
  resendVerificationEmail,
  resolveProductImageUrl,
  sendResetEmail,
  signInWithEmail,
  signInWithGoogle,
  supabase,
  syncUserProfile,
  unwrap,
  updatePassword
} from "/supabase-client.js";

let products = [...DEFAULT_PRODUCTS];
let storeSettings = { ...DEFAULT_SETTINGS };
let currentUser = null;
let currentProfile = null;
let currentIsAdmin = false;
let needsEmailVerification = false;
let catalogFromDatabase = false;
let authMode = "signin";
let pendingVerificationEmail = "";
let openProductId = null;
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
const verifyPanel = document.getElementById("verifyPanel");
const accountNotice = document.getElementById("accountNotice");
const emailAuthForm = document.getElementById("emailAuthForm");
const productDetailDialog = document.getElementById("productDetailDialog");

function isSignedInAndVerified() {
  return Boolean(currentUser) && !needsEmailVerification;
}

function isAccountInactive() {
  return currentProfile?.status === "suspended";
}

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

function updateAccountButton() {
  const label = profileButton.querySelector(".label");
  const displayName = currentProfile?.name || currentUser?.displayName || currentUser?.email?.split("@")[0] || "Account";
  label.textContent = isSignedInAndVerified() ? `Hi, ${displayName.split(" ")[0]}` : "Account";
  profileButton.setAttribute(
    "aria-label",
    currentUser ? `Your account, signed in as ${displayName}` : "Your account"
  );
}

function syncCheckoutAuthState() {
  const hasItems = cartItems.size > 0;
  const signedIn = isSignedInAndVerified();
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
    const rows = unwrap(await supabase.from("products").select("*").eq("active", true).order("name").limit(60));
    if (rows.length) {
      products = rows;
      catalogFromDatabase = true;
    } else {
      products = [...DEFAULT_PRODUCTS];
      catalogFromDatabase = false;
    }
  } catch (error) {
    console.warn("Using default storefront catalog:", error);
    products = [...DEFAULT_PRODUCTS];
    catalogFromDatabase = false;
  }
  renderProducts();
}

async function loadStoreSettings() {
  try {
    const row = unwrap(await supabase.from("settings").select("*").eq("id", "store").maybeSingle());
    if (row) {
      storeSettings = { ...DEFAULT_SETTINGS, ...row };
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
    const orders = unwrap(await supabase
      .from("orders")
      .select("*")
      .eq("userId", currentUser.uid)
      .order("createdAt", { ascending: false })
      .limit(25));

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
    logDbError(error, OperationType.LIST, "orders");
  }
}

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  const reset = mode === "reset";
  document.getElementById("emailNameField").hidden = !signup;
  document.getElementById("emailPasswordField").hidden = reset;
  emailAuthForm.elements.password.autocomplete = signup ? "new-password" : "current-password";
  document.getElementById("emailAuthSubmit").textContent = signup ? "Create account" : reset ? "Email me a reset link" : "Sign in";
  document.getElementById("forgotPasswordLink").textContent = reset ? "Back to sign in" : "Forgot password?";
  document.getElementById("toggleAuthModeLink").hidden = reset;
  document.getElementById("toggleAuthModeLink").textContent = signup
    ? "Already have an account? Sign in"
    : "New here? Create an account";
  accountError.textContent = "";
  accountNotice.textContent = "";
}

async function openAccountDialog() {
  accountError.textContent = "";
  accountNotice.textContent = "";
  authPane.hidden = Boolean(currentUser);
  verifyPanel.hidden = !(currentUser && needsEmailVerification);
  signedInPanel.hidden = !isSignedInAndVerified();
  openAdminConsoleLink.hidden = true;

  if (currentUser && needsEmailVerification) {
    accountTitle.textContent = "Verify your email";
    accountSubtitle.textContent = "One last step before you can order.";
    document.getElementById("verifyMessage").textContent =
      `We've sent a verification link to ${currentUser.email}. Click the link in that email, then press "I've verified my email". Check your spam folder if you can't find it.`;
    if (!accountDialog.open) accountDialog.showModal();
    return;
  }

  if (currentUser) {
    const name = currentProfile?.name || currentUser.displayName || "Customer";
    accountTitle.textContent = `Hello, ${name}`;
    accountSubtitle.textContent = currentIsAdmin
      ? "Signed in with Store Administrator access."
      : "Signed in to your jwelforyou account.";
    document.getElementById("signedInMessage").textContent = `Signed in as ${currentUser.email}.`;
    document.getElementById("inactiveNotice").hidden = !isAccountInactive();
    document.getElementById("changePasswordBtn").hidden =
      !(currentUser.providerData || []).some(p => p.providerId === "password");
    openAdminConsoleLink.hidden = !currentIsAdmin;
    if (!accountDialog.open) accountDialog.showModal();
    await loadMyOrders();
  } else {
    accountTitle.textContent = "Your account";
    accountSubtitle.textContent = "Sign in to place orders, track your jewellery and write reviews.";
    if (!accountDialog.open) accountDialog.showModal();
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
          <button class="product-open" type="button" data-open-product="${escapeHtml(product.id)}" aria-label="View ${escapeHtml(product.name)} details and reviews">
          ${imgUrl
            ? `<img src="${escapeHtml(imgUrl)}" alt="${escapeHtml(product.name)}" loading="lazy" referrerpolicy="no-referrer">`
            : ""}
          </button>
          ${product.badge ? `<span class="badge">${escapeHtml(product.badge)}</span>` : ""}
          <button class="wish ${liked ? "liked" : ""}" aria-label="Save ${escapeHtml(product.name)}" data-wish="${escapeHtml(product.id)}">${liked ? "♥" : "♡"}</button>
        </div>
        <div class="product-info">
          <button class="product-title product-open" type="button" data-open-product="${escapeHtml(product.id)}" title="${escapeHtml(product.name)}">${escapeHtml(product.name)}</button>
          <div class="product-meta">
            <span class="price">₹${escapeHtml(String(product.price))}</span>
            ${product.oldPrice > product.price ? `<span class="old-price">₹${escapeHtml(String(product.oldPrice))}</span>` : ""}
            ${discountPct > 0 ? `<span class="discount">${escapeHtml(String(discountPct))}% off</span>` : ""}
          </div>
          <span class="delivery">${escapeHtml(deliveryLabel)}</span>
          <button class="rating rating-link" type="button" data-open-product="${escapeHtml(product.id)}">★ ${escapeHtml(product.rating || "4.8")}${product.reviewCount ? ` <span class="rating-count">(${escapeHtml(String(product.reviewCount))} review${product.reviewCount === 1 ? "" : "s"})</span>` : ""}</button>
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
  const openBtn = event.target.closest("[data-open-product]");
  if (openBtn) {
    openProductDetail(openBtn.dataset.openProduct);
    return;
  }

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
  if (bagButton) addToBag(bagButton.dataset.bag);
});

function addToBag(productId) {
  const product = products.find(item => item.id === productId);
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
document.getElementById("checkoutEmailSignInBtn").addEventListener("click", () => {
  cartDialog.close();
  setAuthMode("signin");
  openAccountDialog();
});

document.getElementById("toggleAuthModeLink").addEventListener("click", () => {
  setAuthMode(authMode === "signup" ? "signin" : "signup");
});

document.getElementById("forgotPasswordLink").addEventListener("click", () => {
  setAuthMode(authMode === "reset" ? "signin" : "reset");
});

emailAuthForm.addEventListener("submit", async event => {
  event.preventDefault();
  accountError.textContent = "";
  accountNotice.textContent = "";
  const email = emailAuthForm.elements.email.value.trim();
  const password = emailAuthForm.elements.password.value;
  const name = emailAuthForm.elements.name.value.trim();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    accountError.textContent = "Please enter a valid email address.";
    return;
  }
  if (authMode !== "reset" && password.length < 6) {
    accountError.textContent = "Your password needs at least 6 characters.";
    return;
  }
  if (authMode === "signup" && name.length < 1) {
    accountError.textContent = "Please tell us your name.";
    return;
  }
  const submitBtn = document.getElementById("emailAuthSubmit");
  submitBtn.disabled = true;
  try {
    if (authMode === "reset") {
      await sendResetEmail(email);
      accountNotice.textContent = `If an account exists for ${email}, a password reset link is on its way. Check your inbox and spam folder.`;
    } else if (authMode === "signup") {
      const { needsConfirmation } = await createEmailAccount(name, email, password);
      emailAuthForm.reset();
      if (needsConfirmation) {
        pendingVerificationEmail = email;
        setAuthMode("signin");
        accountNotice.textContent =
          `Almost done! We've sent a confirmation link to ${email}. Click it to finish creating your account, then sign in here. Check your spam folder if you can't find it.`;
      }
    } else {
      await signInWithEmail(email, password);
      emailAuthForm.reset();
    }
  } catch (error) {
    accountError.textContent = friendlyAuthError(error);
    if (error?.code === "email_not_confirmed") pendingVerificationEmail = email;
  } finally {
    submitBtn.disabled = false;
  }
});

document.getElementById("verifyDoneBtn").addEventListener("click", async () => {
  accountError.textContent = "";
  try {
    const user = await refreshCurrentUser();
    if (user?.emailVerified) {
      await handleAuthUser(user);
      showToast("Email verified — welcome!");
    } else {
      showToast("We couldn't see the verification yet. Click the link in the email, then try again.", true);
    }
  } catch (error) {
    showToast(friendlyAuthError(error), true);
  }
});

document.getElementById("verifyResendBtn").addEventListener("click", async () => {
  try {
    const email = currentUser?.email || pendingVerificationEmail;
    if (!email) throw new Error("Enter your email and try signing in first.");
    await resendVerificationEmail(email);
    showToast("Verification email sent again");
  } catch (error) {
    showToast(friendlyAuthError(error), true);
  }
});

document.getElementById("verifySignOutBtn").addEventListener("click", async () => {
  await logOutUser();
  accountDialog.close();
});

document.getElementById("changePasswordBtn").addEventListener("click", async () => {
  if (!currentUser?.email) return;
  try {
    await sendResetEmail(currentUser.email);
    showToast(`We've emailed a link to ${currentUser.email} to change your password`);
  } catch (error) {
    showToast(friendlyAuthError(error), true);
  }
});

checkoutForm.addEventListener("submit", async event => {
  event.preventDefault();
  checkoutMessage.textContent = "";
  if (!checkoutForm.reportValidity()) return;

  if (!isSignedInAndVerified()) {
    checkoutMessage.textContent = "Please sign in (and verify your email) to place your order.";
    syncCheckoutAuthState();
    return;
  }

  if (currentProfile?.status === "suspended") {
    checkoutMessage.textContent = "Your account is currently inactive and can't place new orders. Please contact the store.";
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

  let placed;
  try {
    placed = unwrap(await supabase.rpc("place_order", {
      p_customer: {
        name: String(formData.get("name") || "").trim().slice(0, 80),
        phone: `+91${phoneDigits}`,
        address: String(formData.get("address") || "").trim().slice(0, 300),
        city: String(formData.get("city") || "").trim().slice(0, 60),
        state: String(formData.get("state") || "").trim().slice(0, 60),
        pincode
      },
      p_items: entries.map(e => ({ productId: e.product.id, quantity: e.quantity }))
    }));
  } catch (error) {
    placeOrderButton.disabled = false;
    checkoutMessage.textContent = ["P0001", "42501"].includes(error?.code)
      ? error.message
      : "Could not save your order. Please try again.";
    logDbError(error, OperationType.WRITE, "place_order");
    return;
  }
  const orderNumber = placed.orderNumber;
  const total = Number(placed.total);

  // Best-effort notification to server.js for local backup log + SMTP email if configured
  let emailNotice = "";
  try {
    const idToken = await getAccessToken();
    const res = await fetch("/api/orders", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${idToken}`
      },
      body: JSON.stringify({
        orderId: placed.id,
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
    unwrap(await supabase.from("orders").update({ status: "cancelled" }).eq("id", orderId));
    showToast("Order cancelled");
    await loadMyOrders();
  } catch (error) {
    btn.disabled = false;
    showToast("This order can no longer be cancelled.", true);
    logDbError(error, OperationType.UPDATE, `orders/${orderId}`);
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
    if (isSignedInAndVerified()) {
      unwrap(await supabase.from("subscribers").upsert(
        { id: currentUser.uid, email, userId: currentUser.uid, status: "active" },
        { onConflict: "id", ignoreDuplicates: true }
      ));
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
    if (isSignedInAndVerified()) {
      logDbError(error, OperationType.WRITE, `subscribers/${currentUser.uid}`);
    }
  }
});

async function handleAuthUser(user) {
  currentUser = user;
  const usesPassword = (user?.providerData || []).some(p => p.providerId === "password");
  needsEmailVerification = Boolean(user && usesPassword && !user.emailVerified);

  if (!user || needsEmailVerification) {
    currentProfile = null;
    currentIsAdmin = false;
    updateAccountButton();
    syncCheckoutAuthState();
    if (needsEmailVerification || accountDialog.open) openAccountDialog();
    refreshOpenProductReviews();
    return;
  }
  try {
    const { profile, isAdmin } = await syncUserProfile(user);
    currentProfile = profile;
    currentIsAdmin = isAdmin;
  } catch (error) {
    console.error("Auth sync failed:", error);
  }
  updateAccountButton();
  syncCheckoutAuthState();
  if (accountDialog.open) openAccountDialog();
  refreshOpenProductReviews();
}

onAuthStateChanged(user => {
  handleAuthUser(user);
});

// Arrived from a "reset your password" email: ask for the new password.
onPasswordRecovery(() => {
  const dialog = document.getElementById("newPasswordDialog");
  document.getElementById("newPasswordError").textContent = "";
  if (!dialog.open) dialog.showModal();
});

document.getElementById("newPasswordForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const errorEl = document.getElementById("newPasswordError");
  const password = form.elements.password.value;
  if (password.length < 6) {
    errorEl.textContent = "Your password needs at least 6 characters.";
    return;
  }
  if (password !== form.elements.confirm.value) {
    errorEl.textContent = "The two passwords don't match.";
    return;
  }
  const button = form.querySelector('button[type="submit"]');
  button.disabled = true;
  try {
    await updatePassword(password);
    form.reset();
    document.getElementById("newPasswordDialog").close();
    showToast("Your new password is saved. You're signed in.");
  } catch (error) {
    errorEl.textContent = friendlyAuthError(error);
  } finally {
    button.disabled = false;
  }
});
document.getElementById("closeNewPassword").addEventListener("click", () => {
  document.getElementById("newPasswordDialog").close();
});

// ---------- Product details, photos and reviews ----------

function productPhotos(product) {
  const list = Array.isArray(product.images) && product.images.length ? product.images : [product.image];
  return list.map(resolveProductImageUrl).filter(Boolean);
}

function stars(rating) {
  const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return "★".repeat(n) + "☆".repeat(5 - n);
}

function openProductDetail(productId) {
  const product = products.find(p => p.id === productId);
  if (!product) return;
  openProductId = productId;
  const photos = productPhotos(product);
  const mainImg = document.getElementById("productDetailMainImg");
  mainImg.src = photos[0] || "";
  mainImg.alt = product.name;
  mainImg.hidden = !photos.length;
  document.getElementById("productDetailThumbs").innerHTML = photos.length > 1
    ? photos.map((url, i) => `
        <button class="thumb-btn ${i === 0 ? "active" : ""}" type="button" data-photo-url="${escapeHtml(url)}" aria-label="Show photo ${i + 1}">
          <img src="${escapeHtml(url)}" alt="" loading="lazy" referrerpolicy="no-referrer">
        </button>`).join("")
    : "";

  document.getElementById("productDetailTitle").textContent = product.name;
  document.getElementById("productDetailSubtitle").textContent =
    `${product.category} · ★ ${product.rating || "4.8"}${product.reviewCount ? ` from ${product.reviewCount} review${product.reviewCount === 1 ? "" : "s"}` : ""}`;
  const discountPct = product.oldPrice > product.price ? Math.round((1 - product.price / product.oldPrice) * 100) : 0;
  document.getElementById("productDetailPrice").innerHTML = `
    <span class="price">₹${escapeHtml(String(product.price))}</span>
    ${product.oldPrice > product.price ? `<span class="old-price">₹${escapeHtml(String(product.oldPrice))}</span>` : ""}
    ${discountPct > 0 ? `<span class="discount">${escapeHtml(String(discountPct))}% off</span>` : ""}`;
  document.getElementById("productDetailDescription").textContent = product.description || "";
  const stock = Number(product.stock ?? 10);
  const threshold = Number(storeSettings.lowStockThreshold ?? 5);
  document.getElementById("productDetailStock").innerHTML = stock <= 0
    ? `<span class="stock-note out">Currently out of stock</span>`
    : stock <= threshold ? `<span class="stock-note">Only ${escapeHtml(String(stock))} left</span>` : "";
  const addBtn = document.getElementById("productDetailAddBtn");
  addBtn.disabled = stock <= 0;
  addBtn.textContent = stock <= 0 ? "Out of stock" : "Add to bag";

  if (!productDetailDialog.open) productDetailDialog.showModal();
  loadProductReviews(product);
}

function refreshOpenProductReviews() {
  if (!productDetailDialog.open || !openProductId) return;
  const product = products.find(p => p.id === openProductId);
  if (product) loadProductReviews(product);
}

async function loadProductReviews(product) {
  const list = document.getElementById("productReviewsList");
  if (!catalogFromDatabase) {
    list.innerHTML = `<div class="cart-empty">Reviews will appear here once the store catalog is set up.</div>`;
    document.getElementById("reviewFormBox").innerHTML = "";
    return;
  }
  list.innerHTML = `<div class="cart-empty">Loading reviews…</div>`;
  try {
    const reviews = unwrap(await supabase
      .from("reviews")
      .select("*")
      .eq("productId", product.id)
      .eq("status", "approved")
      .order("createdAt", { ascending: false })
      .limit(50));
    if (openProductId !== product.id) return;
    list.innerHTML = reviews.length
      ? reviews.map(r => `
          <article class="review-item">
            <div class="review-head">
              <span class="review-stars" aria-label="${escapeHtml(String(r.rating))} out of 5 stars">${stars(r.rating)}</span>
              <strong>${escapeHtml(r.userName)}</strong>
              <span class="review-date">${escapeHtml(formatDateTime(r.createdAt))}</span>
            </div>
            <p>${escapeHtml(r.comment)}</p>
            ${r.adminReply ? `<div class="review-reply"><strong>jwelforyou replied:</strong> ${escapeHtml(r.adminReply)}</div>` : ""}
          </article>`).join("")
      : `<div class="cart-empty">No reviews yet. Be the first to share your thoughts!</div>`;
  } catch (error) {
    console.warn("Could not load reviews:", error);
    list.innerHTML = `<div class="cart-empty">Reviews couldn't be loaded right now.</div>`;
  }
  await renderReviewForm(product);
}

async function renderReviewForm(product) {
  const box = document.getElementById("reviewFormBox");
  if (!currentUser) {
    box.innerHTML = `<div class="review-cta"><p>Bought this piece? Sign in to write a review.</p>
      <button class="primary-btn" type="button" data-review-signin>Sign in to review</button></div>`;
    return;
  }
  if (needsEmailVerification) {
    box.innerHTML = `<div class="review-cta"><p>Verify your email to write a review.</p></div>`;
    return;
  }
  if (isAccountInactive()) {
    box.innerHTML = `<div class="review-cta"><p>Your account is inactive, so you can't write reviews right now.</p></div>`;
    return;
  }

  const reviewId = `${product.id}_${currentUser.uid}`;
  let mine = null;
  try {
    mine = unwrap(await supabase.from("reviews").select("*").eq("id", reviewId).maybeSingle());
  } catch (error) {
    console.warn("Could not load your review:", error);
  }
  if (openProductId !== product.id) return;

  const statusNote = !mine ? ""
    : mine.status === "pending" ? `<p class="review-status-note">Your review is waiting for approval by the store.</p>`
    : mine.status === "hidden" ? `<p class="review-status-note">Your review isn't shown on the store. You can edit it and send it for approval again.</p>`
    : `<p class="review-status-note">Your review is live. Editing it sends it for approval again.</p>`;
  const rating = mine?.rating || 5;
  box.innerHTML = `
    <form class="review-form" id="reviewForm" data-review-id="${escapeHtml(reviewId)}" data-existing="${mine ? "1" : ""}">
      <h4>${mine ? "Your review" : "Write a review"}</h4>
      ${statusNote}
      <fieldset class="star-picker">
        <legend>Your rating</legend>
        ${[5, 4, 3, 2, 1].map(n => `
          <input type="radio" id="star${n}" name="rating" value="${n}" ${n === rating ? "checked" : ""}>
          <label for="star${n}" title="${n} star${n === 1 ? "" : "s"}">★</label>`).join("")}
      </fieldset>
      <textarea name="comment" required minlength="3" maxlength="1000" placeholder="What did you love? How was the quality and fit?">${escapeHtml(mine?.comment || "")}</textarea>
      <div class="review-form-actions">
        <button class="primary-btn" type="submit">${mine ? "Update review" : "Submit review"}</button>
        ${mine ? `<button class="sign-out-button" type="button" data-delete-my-review>Delete my review</button>` : ""}
      </div>
    </form>`;
}

document.getElementById("closeProductDetail").addEventListener("click", () => productDetailDialog.close());
productDetailDialog.addEventListener("close", () => {
  openProductId = null;
});
productDetailDialog.addEventListener("click", async event => {
  if (event.target === productDetailDialog) {
    productDetailDialog.close();
    return;
  }
  const thumb = event.target.closest("[data-photo-url]");
  if (thumb) {
    document.getElementById("productDetailMainImg").src = thumb.dataset.photoUrl;
    productDetailDialog.querySelectorAll(".thumb-btn").forEach(b => b.classList.toggle("active", b === thumb));
    return;
  }
  if (event.target.closest("#productDetailAddBtn")) {
    if (openProductId) addToBag(openProductId);
    return;
  }
  if (event.target.closest("[data-review-signin]")) {
    productDetailDialog.close();
    setAuthMode("signin");
    openAccountDialog();
    return;
  }
  if (event.target.closest("[data-delete-my-review]")) {
    const form = document.getElementById("reviewForm");
    if (!form) return;
    try {
      unwrap(await supabase.from("reviews").delete().eq("id", form.dataset.reviewId));
      showToast("Your review was deleted");
      refreshOpenProductReviews();
    } catch (error) {
      showToast("Couldn't delete your review. Please try again.", true);
      console.error(error);
    }
  }
});

productDetailDialog.addEventListener("submit", async event => {
  const form = event.target.closest("#reviewForm");
  if (!form) return;
  event.preventDefault();
  if (!form.reportValidity()) return;
  const product = products.find(p => p.id === openProductId);
  if (!product || !isSignedInAndVerified()) return;
  const rating = Number.parseInt(new FormData(form).get("rating"), 10);
  const comment = form.elements.comment.value.trim().slice(0, 1000);
  if (!(rating >= 1 && rating <= 5) || comment.length < 3) {
    showToast("Choose a star rating and write a few words.", true);
    return;
  }
  const userName = (currentProfile?.name || currentUser.displayName || currentUser.email.split("@")[0] || "Customer").slice(0, 80);
  const reviewId = form.dataset.reviewId;
  const submitBtn = form.querySelector('button[type="submit"]');
  submitBtn.disabled = true;
  try {
    if (form.dataset.existing) {
      unwrap(await supabase.from("reviews")
        .update({ rating, comment, userName, status: "pending" })
        .eq("id", reviewId));
    } else {
      unwrap(await supabase.from("reviews").insert({
        id: reviewId,
        productId: product.id,
        productName: String(product.name).slice(0, 80),
        userId: currentUser.uid,
        userName,
        rating,
        comment,
        status: "pending",
        adminReply: ""
      }));
    }
    showToast("Thank you! Your review will appear once the store approves it.");
    refreshOpenProductReviews();
  } catch (error) {
    submitBtn.disabled = false;
    showToast("Couldn't save your review. Please try again.", true);
    console.error("Review save failed:", error);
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
