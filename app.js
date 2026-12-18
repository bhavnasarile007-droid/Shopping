import {
  DEFAULT_SETTINGS,
  OperationType,
  PASSWORD_MAX_LENGTH,
  checkPasswordPolicy,
  createEmailAccount,
  escapeHtml,
  friendlyAuthError,
  formatDateTime,
  formatInr,
  logDbError,
  getPushSubscriptionId,
  linkPushToAccount,
  logOutUser,
  notifyOrder,
  offerPushNotifications,
  onPushSubscribed,
  unlinkPushFromAccount,
  onAuthStateChanged,
  onPasswordRecovery,
  refreshCurrentUser,
  resendVerificationEmail,
  resolveProductImageUrl,
  sanitizeEmail,
  sanitizeName,
  sanitizePromoCode,
  sendResetEmail,
  signInWithEmail,
  signInWithGithub,
  signInWithGoogle,
  supabase,
  syncUserProfile,
  unwrap,
  updatePassword
} from "./supabase-client.js";

// The catalogue is only ever what the database returns: no demo/fallback products are shown.
let products = [];
let catalogState = "loading"; // "loading" | "ready" | "error"
let storeSettings = { ...DEFAULT_SETTINGS };
let currentUser = null;
// Web push (OneSignal) for order status updates. See "Order status pushes" further down.
let pushSubscriptionId = "";       // this browser's subscription ID, once it allows notifications
let linkedPush = { uid: "", id: "" }; // what we last linked to the signed-in account
let latestGuestOrder = null;       // { id, guestKey } of a guest order placed on this page
let offerPushOnUpiClose = false;
let currentProfile = null;
let currentIsAdmin = false;
let needsEmailVerification = false;
let catalogFromDatabase = false;
let authMode = "signin";
let termsAccepted = false;
let pendingVerificationEmail = "";
let openProductId = null;
let activeCategory = "All";
let linkedProductOpened = false;
const promoQueue = [];   // shop events waiting for promotions.js to load
let promoModule = null;  // promotions.js, once loaded
// Storage keys keep the shop's old name, so bags and favourites saved before the rename aren't lost.
const CART_KEY = "jwellforyou:cart";
const CART_META_KEY = "jwellforyou:cart-meta"; // { owner: uid of the account this bag is linked to, dirty: unsaved changes }
const CART_ID_PATTERN = /^[a-zA-Z0-9_-]{1,128}$/;
let cartSyncUid = null;        // account whose saved bag we are keeping in step with
let cartRetryUid = null;       // account whose saved bag failed to load; retried when the tab is shown again
let cartSyncTimer;
let cartVersion = 0;           // bumps on every local change, so an older save can't mark newer changes as saved
let cartServerUpdatedAt = "";
const cartItems = new Map(readSavedCart());
const FAVOURITES_KEY = "jwellforyou:favourites";
const wishlist = new Set(readSavedFavourites());
let toastTimer;
let searchScrollTimer;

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
const shopView = document.getElementById("shopView");
const favouritesGrid = document.getElementById("favouritesGrid");
const resultsCount = document.getElementById("resultsCount");
const promoForm = document.getElementById("promoForm");
const promoInput = document.getElementById("promoInput");
const promoMessage = document.getElementById("promoMessage");
const promoApplyBtn = document.getElementById("promoApplyBtn");

// The promo code applied in the bag: { code, label, discountType, discountValue, maxDiscount, minOrderValue }.
// Only used to show the discount; place_order() checks the code and works out the discount again.
let appliedPromo = null;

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

// ---------- UPI payment ----------
// The store's UPI account (from its PhonePe QR code, upi-qr.jpg). The payment happens in the customer's
// UPI app; the store checks it has arrived before confirming the order.
const UPI_ID = "7666493759-ldae@ibl";
const UPI_PAYEE = "BHAVNA ANIL SARILE";
const upiPayDialog = document.getElementById("upiPayDialog");

/** A upi://pay link that opens the customer's UPI app with the amount and order number filled in. */
function generateUPILink(amount, orderId) {
  const params = new URLSearchParams({
    pa: UPI_ID,
    pn: UPI_PAYEE,
    am: Number(amount).toFixed(2),
    cu: "INR",
    tr: orderId,
    tn: `Order ${orderId}`
  });
  return `upi://pay?${params.toString().replace(/\+/g, "%20")}`;
}

function openUpiPay(orderNumber, amount) {
  const total = formatInr(amount);
  document.getElementById("upiPaySubtitle").textContent = `Order ${orderNumber} is saved. Pay ${total} to complete it.`;
  document.getElementById("upiPayAmount").textContent = total;
  document.getElementById("upiPayAmountNote").textContent = total;
  document.getElementById("upiPayOrderNote").textContent = orderNumber;
  document.getElementById("upiIdText").textContent = UPI_ID;
  const link = document.getElementById("upiPayLink");
  link.href = generateUPILink(amount, orderNumber);
  link.textContent = `Open UPI app to pay ${total}`;
  if (!upiPayDialog.open) upiPayDialog.showModal();
}

document.getElementById("copyUpiIdBtn").addEventListener("click", async () => {
  try {
    await navigator.clipboard.writeText(UPI_ID);
    showToast("UPI ID copied");
  } catch {
    showToast(`UPI ID: ${UPI_ID}`);
  }
});
document.getElementById("closeUpiPay").addEventListener("click", () => upiPayDialog.close());
// The push prompt can't be clicked while this modal is open, so it waits until it closes.
upiPayDialog.addEventListener("close", () => {
  if (!offerPushOnUpiClose) return;
  offerPushOnUpiClose = false;
  offerPushNotifications();
});
document.getElementById("upiPayDoneBtn").addEventListener("click", () => upiPayDialog.close());
upiPayDialog.addEventListener("click", event => {
  if (event.target === upiPayDialog) upiPayDialog.close();
});

function selectedPaymentMethod() {
  return checkoutForm.elements.paymentMethod.value === "Cash on Delivery" ? "Cash on Delivery" : "UPI";
}

function syncCheckoutAuthState() {
  const hasItems = cartItems.size > 0;
  const signedIn = isSignedInAndVerified();
  const codEnabled = Boolean(storeSettings.codEnabled);

  // Not signed in: the form is still shown, for a guest order (email needed for the confirmation).
  checkoutAuthBox.hidden = !hasItems || signedIn;
  checkoutForm.hidden = !hasItems;
  const guestEmail = checkoutForm.elements.email;
  document.getElementById("guestEmailField").hidden = signedIn;
  guestEmail.required = !signedIn;
  if (!signedIn && !guestEmail.value && currentUser?.email) guestEmail.value = currentUser.email;
  document.getElementById("saveAddressField").hidden = !signedIn;

  // The store's COD switch pauses Cash on Delivery only; UPI stays available.
  const codInput = checkoutForm.querySelector('input[name="paymentMethod"][value="Cash on Delivery"]');
  codInput.disabled = !codEnabled;
  if (!codEnabled && codInput.checked) checkoutForm.querySelector('input[name="paymentMethod"][value="UPI"]').checked = true;
  document.getElementById("codOptionText").textContent = codEnabled
    ? "Pay in cash when your order arrives."
    : "Paused by the store right now. Please pay with UPI.";

  if (signedIn && !checkoutForm.elements.name.value) {
    checkoutForm.elements.name.value = currentProfile?.name || currentUser.displayName || "";
  }
  if (signedIn) prefillCheckout();
}

const CATALOG_TIMEOUT_MS = 20000;

async function loadStorefrontCatalog() {
  catalogState = "loading";
  renderProducts();
  renderFavourites();
  try {
    let query = supabase.from("products").select("*").eq("active", true).order("name").limit(60);
    if (typeof AbortSignal !== "undefined" && typeof AbortSignal.timeout === "function") {
      query = query.abortSignal(AbortSignal.timeout(CATALOG_TIMEOUT_MS));
    }
    products = unwrap(await query);
    catalogFromDatabase = true;
    catalogState = "ready";
    pruneFavourites();
    pruneCart();
    openLinkedProduct();
  } catch (error) {
    console.warn("Could not load the catalogue:", error);
    products = [];
    catalogFromDatabase = false;
    catalogState = "error";
  }
  renderProducts();
  renderFavourites();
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
  // Delivery label and low-stock threshold on the cards come from the settings.
  if (catalogState === "ready") {
    renderProducts();
    if (currentPage() === "favourites") renderFavourites();
  }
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
          ${Number(order.deliveryCharge) > 0 ? `Includes ${escapeHtml(formatInr(order.deliveryCharge))} delivery<br>` : ""}
          ${Number(order.discount) > 0 ? `<span class="my-order-saving">Saved ${escapeHtml(formatInr(order.discount))} with ${escapeHtml(order.promoCode)}</span><br>` : ""}
          ${escapeHtml(formatDateTime(order.createdAt))} · ${escapeHtml(order.customerCity)} · ${escapeHtml(order.paymentMethod || "Cash on Delivery")}
        </div>
        ${order.status === "placed" && order.paymentMethod === "UPI"
          ? `<button class="my-order-pay" type="button" data-pay-order="${escapeHtml(order.orderNumber)}" data-pay-amount="${escapeHtml(String(order.total))}">UPI payment details</button>`
          : ""}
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

// ---------- Password show/hide, password rules and terms ----------

// Any button with data-toggle-password shows or hides the password input next to it.
document.addEventListener("click", event => {
  const toggle = event.target.closest("[data-toggle-password]");
  if (!toggle) return;
  const input = toggle.parentElement.querySelector("input");
  const show = input.type === "password";
  input.type = show ? "text" : "password";
  toggle.textContent = show ? "Hide" : "Show";
  toggle.setAttribute("aria-label", show ? "Hide password" : "Show password");
  toggle.setAttribute("aria-pressed", String(show));
  input.focus({ preventScroll: true });
});

/** Puts every password field back to hidden, e.g. after a form is submitted or the dialog closes. */
function hideAllPasswords(root = document) {
  root.querySelectorAll("[data-toggle-password]").forEach(toggle => {
    const input = toggle.parentElement.querySelector("input");
    input.type = "password";
    toggle.textContent = "Show";
    toggle.setAttribute("aria-label", "Show password");
    toggle.setAttribute("aria-pressed", "false");
  });
}

/** Draws the live checklist of password rules. Returns true when every rule is met. */
function renderPasswordRules(list, password, email) {
  const { ok, results } = checkPasswordPolicy(password, sanitizeEmail(email) || email);
  list.innerHTML = results.map(r =>
    `<li class="${r.met ? "met" : ""}"><span aria-hidden="true">${r.met ? "✓" : "•"}</span> ${escapeHtml(r.label)}<span class="visually-hidden">${r.met ? " (done)" : " (needed)"}</span></li>`
  ).join("");
  return ok;
}

const termsDialog = document.getElementById("termsDialog");
const termsCheckbox = document.getElementById("termsCheckbox");
const termsText = document.getElementById("termsText");
const termsAgreeBtn = document.getElementById("termsAgreeBtn");

function setTermsAccepted(accepted) {
  termsAccepted = accepted;
  termsCheckbox.checked = accepted;
  document.getElementById("termsField").classList.toggle("accepted", accepted);
  document.getElementById("emailAuthSubmit").disabled = authMode === "signup" && !accepted;
}

/** The Agree button unlocks only once the terms have been scrolled to the end. */
function updateTermsReadState() {
  const atEnd = termsText.scrollTop + termsText.clientHeight >= termsText.scrollHeight - 8;
  if (atEnd) termsAgreeBtn.disabled = false;
  document.getElementById("termsScrollHint").textContent = termsAgreeBtn.disabled
    ? "Scroll to the end to continue."
    : "Thanks for reading. Click \u201cI agree\u201d to accept.";
}

function openTermsDialog() {
  termsText.scrollTop = 0;
  termsAgreeBtn.disabled = !termsAccepted;
  termsDialog.showModal();
  updateTermsReadState();
}

termsText.addEventListener("scroll", updateTermsReadState);

// Ticking the box opens the terms; it only becomes checked after "I agree". Unticking just unticks.
termsCheckbox.addEventListener("click", event => {
  if (termsCheckbox.checked) {
    event.preventDefault();
    openTermsDialog();
  } else {
    setTermsAccepted(false);
  }
});
document.getElementById("openTermsLink").addEventListener("click", openTermsDialog);

termsAgreeBtn.addEventListener("click", () => {
  setTermsAccepted(true);
  accountError.textContent = "";
  termsDialog.close();
});

document.getElementById("termsDeclineBtn").addEventListener("click", () => {
  setTermsAccepted(false);
  termsDialog.close();
  accountError.textContent =
    "You need to agree to the Terms & Conditions to create an account.";
});

document.getElementById("closeTermsDialog").addEventListener("click", () => termsDialog.close());

const signupPasswordRules = () => renderPasswordRules(
  document.getElementById("passwordRules"), emailAuthForm.elements.password.value, emailAuthForm.elements.email.value);
emailAuthForm.elements.password.addEventListener("input", () => { if (authMode === "signup") signupPasswordRules(); });
emailAuthForm.elements.email.addEventListener("input", () => { if (authMode === "signup") signupPasswordRules(); });

function setAuthMode(mode) {
  authMode = mode;
  const signup = mode === "signup";
  const reset = mode === "reset";
  document.getElementById("emailNameField").hidden = !signup;
  document.getElementById("emailPasswordField").hidden = reset;
  document.getElementById("passwordRules").hidden = !signup;
  document.getElementById("termsField").hidden = !signup;
  emailAuthForm.elements.password.autocomplete = signup ? "new-password" : "current-password";
  emailAuthForm.elements.password.placeholder = signup ? "Choose a strong password" : "Your password";
  setTermsAccepted(false);
  renderPasswordRules(document.getElementById("passwordRules"), emailAuthForm.elements.password.value, emailAuthForm.elements.email.value);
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
      : "Signed in to your ShinningStones account.";
    document.getElementById("signedInMessage").textContent = `Signed in as ${currentUser.email}.`;
    document.getElementById("inactiveNotice").hidden = !isAccountInactive();
    document.getElementById("changePasswordBtn").hidden =
      !(currentUser.providerData || []).some(p => p.providerId === "password");
    openAdminConsoleLink.hidden = !currentIsAdmin;
    if (addressForm.hidden) renderSavedAddress();
    if (!accountDialog.open) accountDialog.showModal();
    await loadMyOrders();
  } else {
    accountTitle.textContent = "Your account";
    accountSubtitle.textContent = "Sign in to track your orders, use promo codes and write reviews. You can also check out as a guest.";
    if (!accountDialog.open) accountDialog.showModal();
  }
}

// ---------- Bag: saved in this browser, and in the customer's account when signed in ----------
//
// Guests: the bag lives only in this browser.
// Signed in: every change is also saved to public.carts, so the bag follows the account across devices.
//   - On sign-in, a guest bag is merged into the account's bag (larger quantity wins).
//   - A bag already linked to this account takes the account's copy, unless it has unsaved changes.
//   - On sign-out the bag is cleared from this browser (it stays saved in the account).
//   - When the tab becomes visible again, changes made on another device are pulled in.

/** Turns stored bag data into clean [id, quantity] pairs: valid ids, whole quantities 1–10, at most 50 items. */
function cleanCartEntries(value) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return [];
  return Object.entries(value)
    .filter(([id, qty]) => CART_ID_PATTERN.test(id) && Number.isInteger(qty) && qty > 0)
    .map(([id, qty]) => [id, Math.min(qty, 10)])
    .slice(0, 50);
}

function readSavedCart() {
  try {
    return cleanCartEntries(JSON.parse(localStorage.getItem(CART_KEY) || "{}"));
  } catch {
    return [];
  }
}

function writeLocalCart() {
  try {
    if (cartItems.size) localStorage.setItem(CART_KEY, JSON.stringify(Object.fromEntries(cartItems)));
    else localStorage.removeItem(CART_KEY);
  } catch {
    // Storage can be unavailable (e.g. private mode); the bag then lasts for this visit only.
  }
}

function readCartMeta() {
  try {
    const meta = JSON.parse(localStorage.getItem(CART_META_KEY) || "{}");
    return { owner: typeof meta.owner === "string" ? meta.owner : null, dirty: meta.dirty === true };
  } catch {
    return { owner: null, dirty: false };
  }
}

function writeCartMeta(meta) {
  try {
    if (meta.owner) localStorage.setItem(CART_META_KEY, JSON.stringify(meta));
    else localStorage.removeItem(CART_META_KEY);
  } catch {
    // ignore
  }
}

function replaceCart(entries) {
  cartItems.clear();
  for (const [id, qty] of entries) cartItems.set(id, qty);
}

/** Saves a change: always in this browser, and to the account (shortly after) when signed in. */
function saveCart() {
  writeLocalCart();
  cartVersion++;
  if (!cartSyncUid) return;
  writeCartMeta({ owner: cartSyncUid, dirty: true });
  clearTimeout(cartSyncTimer);
  cartSyncTimer = setTimeout(pushCartToAccount, 600);
}

async function pushCartToAccount() {
  const uid = cartSyncUid;
  if (!uid) return;
  const version = cartVersion;
  const { data, error } = await supabase.from("carts")
    .upsert({ uid, items: Object.fromEntries(cartItems) })
    .select("*")
    .maybeSingle();
  if (error) {
    // Stays marked as unsaved; tried again on the next change or when the tab is shown again.
    console.warn("Could not save your bag to your account:", error.message);
    return;
  }
  if (cartSyncUid !== uid) return;
  cartServerUpdatedAt = data?.updatedAt || "";
  if (version === cartVersion) writeCartMeta({ owner: uid, dirty: false });
}

async function fetchAccountCart(uid) {
  return unwrap(await supabase.from("carts").select("*").eq("uid", uid).maybeSingle());
}

/** Shows a bag that came from the account (or another tab) without treating it as a new change. */
function showSyncedCart(entries) {
  replaceCart(entries);
  writeLocalCart();
  updateCartCount(false);
  if (catalogState === "ready") pruneCart();
  if (cartDialog.open) renderCart();
}

/** Called whenever who is signed in changes. `uid` is null when signed out. */
async function syncCartWithAccount(uid) {
  if (!uid) {
    clearTimeout(cartSyncTimer);
    cartSyncUid = null;
    cartRetryUid = null;
    cartServerUpdatedAt = "";
    if (readCartMeta().owner) {
      // Signed out: this was the account's bag, so don't leave it behind on this device.
      writeCartMeta({ owner: null });
      showSyncedCart([]);
    }
    return;
  }
  if (cartSyncUid === uid) return;
  cartSyncUid = null; // don't save anything until the account's bag has loaded
  cartRetryUid = null;
  const versionBeforeLoad = cartVersion;

  let row;
  try {
    row = await fetchAccountCart(uid);
  } catch (error) {
    console.warn("Could not load the bag saved in your account:", error.message || error);
    if (currentUser?.uid === uid) cartRetryUid = uid;
    return;
  }
  if (currentUser?.uid !== uid) return; // signed out (or switched account) meanwhile

  const meta = readCartMeta();
  const local = [...cartItems];
  const saved = cleanCartEntries(row?.items);
  let next = saved;
  let needsSave = false;

  if (meta.owner === uid) {
    // This browser's bag is already linked to this account: keep unsaved changes
    // (including ones made while the saved bag was loading), otherwise take the account's copy.
    if (meta.dirty || cartVersion !== versionBeforeLoad) {
      next = local;
      needsSave = true;
    }
  } else if (!meta.owner && local.length) {
    // A bag filled while signed out: add it to the account's bag.
    const merged = new Map(saved);
    for (const [id, qty] of local) merged.set(id, Math.min(10, Math.max(qty, merged.get(id) || 0)));
    next = [...merged].slice(0, 50);
    needsSave = JSON.stringify(Object.fromEntries(next)) !== JSON.stringify(Object.fromEntries(saved));
    if (saved.some(([id]) => !cartItems.has(id))) showToast("Items saved in your account were added to your bag");
  }
  // (A bag linked to a different account is replaced by this account's bag.)

  cartSyncUid = uid;
  cartServerUpdatedAt = row?.updatedAt || "";
  writeCartMeta({ owner: uid, dirty: needsSave });
  showSyncedCart(next);
  if (needsSave) saveCart();
}

/** Pulls in changes made on another device, when this tab is shown again. */
async function refreshCartFromAccount() {
  if (cartRetryUid) {
    syncCartWithAccount(cartRetryUid);
    return;
  }
  const uid = cartSyncUid;
  if (!uid) return;
  if (readCartMeta().dirty) {
    pushCartToAccount();
    return;
  }
  let row;
  try {
    row = await fetchAccountCart(uid);
  } catch {
    return;
  }
  if (cartSyncUid !== uid || readCartMeta().dirty) return;
  if ((row?.updatedAt || "") === cartServerUpdatedAt) return;
  cartServerUpdatedAt = row?.updatedAt || "";
  showSyncedCart(cleanCartEntries(row?.items));
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refreshCartFromAccount();
});

/** Once the catalogue has loaded: drops products that are gone or sold out, and caps quantities at stock. */
function pruneCart() {
  let changed = false;
  for (const [id, quantity] of cartItems) {
    const product = products.find(p => p.id === id);
    const maxAllowed = product ? Math.min(10, Number(product.stock ?? 10)) : 0;
    if (maxAllowed <= 0) {
      cartItems.delete(id);
      changed = true;
    } else if (quantity > maxAllowed) {
      cartItems.set(id, maxAllowed);
      changed = true;
    }
  }
  if (changed) updateCartCount();
}

// Keep the bag in step when it changes in another tab (that tab saves it to the account).
window.addEventListener("storage", event => {
  if (event.key !== CART_KEY) return;
  replaceCart(readSavedCart());
  updateCartCount(false);
  if (cartDialog.open) renderCart();
});

function updateCartCount(save = true) {
  if (save) saveCart();
  const count = Array.from(cartItems.values()).reduce((total, quantity) => total + quantity, 0);
  cartCount.textContent = count;
  return count;
}

// Delivery is free on every order. The database agrees: public.delivery_charge() returns 0
// (supabase/migrations/20261216000500_free_delivery.sql).

// Promo discount rule. The database applies the same rule in public.promo_discount()
// (supabase/migrations/20261216000400_promo_campaigns.sql) — keep the two in step.
function promoDiscountFor(subtotal, promo = appliedPromo) {
  if (!promo || subtotal <= 0 || subtotal < promo.minOrderValue) return 0;
  if (promo.discountType === "percent") {
    const off = Math.floor(subtotal * promo.discountValue / 100 + 1e-9);
    return promo.maxDiscount ? Math.min(off, promo.maxDiscount) : off;
  }
  return Math.min(promo.discountValue, Math.floor(subtotal));
}

function setPromoMessage(text, isError = false) {
  promoMessage.textContent = text;
  promoMessage.classList.toggle("error", isError && Boolean(text));
}

/** Shows the code entry box, or the applied code with its "Remove" button. */
function renderPromo(subtotal) {
  document.getElementById("promoEntry").hidden = Boolean(appliedPromo);
  document.getElementById("promoApplied").hidden = !appliedPromo;
  if (!appliedPromo) return;
  document.getElementById("promoAppliedCode").textContent = appliedPromo.code;
  document.getElementById("promoAppliedLabel").textContent = appliedPromo.label;
  const short = appliedPromo.minOrderValue - subtotal;
  if (short > 0) {
    setPromoMessage(`Add ${formatInr(Math.ceil(short))} more to your bag to use ${appliedPromo.code}.`);
  } else if (!promoMessage.classList.contains("error")) {
    setPromoMessage("");
  }
}

function clearPromo(message = "", isError = false) {
  appliedPromo = null;
  promoInput.value = "";
  setPromoMessage(message, isError);
}

function bagEntriesForServer() {
  return Array.from(cartItems.entries())
    .filter(([id]) => products.some(p => p.id === id))
    .map(([productId, quantity]) => ({ productId, quantity }));
}

function renderCart() {
  const entries = Array.from(cartItems.entries()).filter(([id]) => products.some(p => p.id === id));
  const subtotal = entries.reduce((total, [id, quantity]) => {
    const product = products.find(item => item.id === id);
    return total + (product ? product.price * quantity : 0);
  }, 0);
  const discount = entries.length ? promoDiscountFor(subtotal) : 0;
  document.getElementById("cartDiscountRow").hidden = discount <= 0;
  document.getElementById("cartDiscountLabel").textContent = appliedPromo ? `Promo ${appliedPromo.code}` : "Promo code";
  document.getElementById("cartDiscount").textContent = `−${formatInr(discount)}`;
  renderPromo(subtotal);

  document.getElementById("cartSubtotal").textContent = formatInr(subtotal);
  document.getElementById("cartDelivery").textContent = "Free";
  document.getElementById("cartDeliveryHint").textContent = "Delivery is free on every order.";
  cartTotal.textContent = formatInr(subtotal - discount);
  syncCheckoutAuthState();
  document.getElementById("cartSummary").hidden = !entries.length;
  document.getElementById("cartSubtitle").hidden = !entries.length;

  if (!entries.length) {
    cartLines.innerHTML = `
      <div class="cart-empty">Your bag is empty. Add a jewellery piece to get started.</div>
      <div class="cart-empty-actions"><button class="primary-btn" type="button" data-continue-shopping>Continue shopping</button></div>`;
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

const SKELETON_CARD = `
  <article class="product-card skeleton-card" aria-hidden="true">
    <div class="skeleton-block skeleton-image"></div>
    <div class="product-info">
      <span class="skeleton-block skeleton-line"></span>
      <span class="skeleton-block skeleton-line short"></span>
      <span class="skeleton-block skeleton-button"></span>
    </div>
  </article>`;

/** Placeholder cards shown while the real catalogue loads. */
function skeletonCardsHtml(count = 8) {
  return `<span class="visually-hidden" role="status">Loading products…</span>${SKELETON_CARD.repeat(count)}`;
}

function catalogErrorHtml() {
  return `<div class="empty-state catalog-error" role="alert">
    <p>We couldn't load our jewellery right now. Please check your connection and try again.</p>
    <button class="primary-btn" type="button" data-retry-catalog>Try again</button>
  </div>`;
}

function productCardHtml(product, { inFavourites = false } = {}) {
  const threshold = Number(storeSettings.lowStockThreshold ?? 5);
  const deliveryLabel = storeSettings.freeDeliveryNote || "Free delivery";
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
          <button class="wish ${liked ? "liked" : ""}" aria-label="${liked ? "Remove" : "Save"} ${escapeHtml(product.name)} ${liked ? "from" : "to"} favourites" aria-pressed="${liked}" data-wish="${escapeHtml(product.id)}">${liked ? "♥" : "♡"}</button>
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
          ${outOfStock
            ? `<button class="add-to-bag" type="button" disabled>Out of stock</button>`
            : `<div class="buy-actions">
                <button class="add-to-bag" type="button" data-bag="${escapeHtml(product.id)}">Add to bag</button>
                <button class="buy-now" type="button" data-buy="${escapeHtml(product.id)}">Buy now</button>
              </div>`}
          ${inFavourites
            ? `<button class="text-link remove-favourite" type="button" data-wish="${escapeHtml(product.id)}">Remove from favourites</button>`
            : ""}
        </div>
      </article>`;
}

function renderProducts() {
  const queryText = searchInput.value.trim().toLowerCase();
  grid.setAttribute("aria-busy", String(catalogState === "loading"));

  if (catalogState === "loading") {
    resultsCount.hidden = true;
    grid.innerHTML = skeletonCardsHtml();
    return;
  }
  if (catalogState === "error") {
    resultsCount.hidden = true;
    grid.innerHTML = catalogErrorHtml();
    return;
  }

  const visibleProducts = products.filter(product => {
    const categoryMatch = activeCategory === "All" || product.category === activeCategory;
    const searchMatch = `${product.name} ${product.category}`.toLowerCase().includes(queryText);
    return categoryMatch && searchMatch;
  });

  resultsCount.hidden = !queryText;
  if (queryText) {
    const n = visibleProducts.length;
    resultsCount.textContent = `${n} product${n === 1 ? "" : "s"} found for “${searchInput.value.trim()}”`;
  }

  if (!products.length) {
    grid.innerHTML = '<div class="empty-state">New pieces are on their way. Please check back soon.</div>';
    return;
  }

  if (!visibleProducts.length) {
    grid.innerHTML = '<div class="empty-state">No finds just yet. Try another search or browse all categories.</div>';
    return;
  }

  grid.innerHTML = visibleProducts.map(product => productCardHtml(product)).join("");
}

// ---------- Favourites (saved in this browser) ----------

function readSavedFavourites() {
  try {
    const saved = JSON.parse(localStorage.getItem(FAVOURITES_KEY) || "[]");
    return Array.isArray(saved) ? saved.filter(id => typeof id === "string").slice(0, 200) : [];
  } catch {
    return [];
  }
}

function saveFavourites() {
  try {
    localStorage.setItem(FAVOURITES_KEY, JSON.stringify([...wishlist]));
  } catch {
    // Storage can be unavailable (e.g. private mode); favourites then last for this visit only.
  }
}

/** Drops saved ids of products that are no longer in the catalogue. */
function pruneFavourites() {
  let changed = false;
  for (const id of wishlist) {
    if (!products.some(p => p.id === id)) {
      wishlist.delete(id);
      changed = true;
    }
  }
  if (changed) saveFavourites();
  updateFavouritesCount();
}

function updateFavouritesCount() {
  const count = wishlist.size;
  document.getElementById("favouritesCount").textContent = count;
  document.getElementById("favouritesLink").setAttribute("aria-label", `Your favourites, ${count} saved`);
}

function renderFavourites() {
  favouritesGrid.setAttribute("aria-busy", String(catalogState === "loading"));
  if (catalogState === "loading") {
    favouritesGrid.innerHTML = wishlist.size ? skeletonCardsHtml(Math.min(wishlist.size, 4)) : "";
    if (wishlist.size) return;
  } else if (catalogState === "error") {
    favouritesGrid.innerHTML = catalogErrorHtml();
    return;
  }
  const saved = products.filter(p => wishlist.has(p.id));
  if (!saved.length) {
    favouritesGrid.innerHTML = `<div class="empty-state">
      <p>No favourites yet. Tap the ♡ on any piece to save it here.</p>
      <a class="primary-btn" href="#featured">Back to the shop</a>
    </div>`;
    return;
  }
  favouritesGrid.innerHTML = saved.map(product => productCardHtml(product, { inFavourites: true })).join("");
}

function toggleFavourite(id) {
  const product = products.find(p => p.id === id);
  if (wishlist.has(id)) {
    wishlist.delete(id);
    showToast("Removed from your favourites");
  } else {
    wishlist.add(id);
    showToast("Saved to your favourites");
  }
  saveFavourites();
  updateFavouritesCount();
  const liked = wishlist.has(id);
  grid.querySelectorAll(`[data-wish="${CSS.escape(id)}"]`).forEach(button => {
    button.classList.toggle("liked", liked);
    button.textContent = liked ? "♥" : "♡";
    button.setAttribute("aria-pressed", String(liked));
    if (product) button.setAttribute("aria-label", `${liked ? "Remove" : "Save"} ${product.name} ${liked ? "from" : "to"} favourites`);
  });
  if (currentPage() === "favourites") renderFavourites();
}

// ---------- Simple pages: #about, #shipping, #returns, #favourites ----------

const PAGE_TITLES = {
  about: "About",
  shipping: "Shipping & COD",
  returns: "Returns & Exchange",
  favourites: "Your favourites"
};
const SHOP_TITLE = document.title;

function currentPage() {
  const hash = window.location.hash.slice(1);
  return Object.prototype.hasOwnProperty.call(PAGE_TITLES, hash) ? hash : null;
}

function showRoute() {
  const page = currentPage();
  shopView.hidden = Boolean(page);
  document.querySelectorAll("[data-page]").forEach(section => {
    section.hidden = section.dataset.page !== page;
  });
  document.title = page ? `${PAGE_TITLES[page]} — ShinningStones` : SHOP_TITLE;
  if (page) {
    if (page === "favourites") renderFavourites();
    window.scrollTo({ top: 0 });
  } else if (window.location.hash === "#featured") {
    document.getElementById("featured").scrollIntoView({ block: "start" });
  }
  promoSignal("route");
}

/** Leaves a policy/favourites page (if one is open) so the product grid is visible. */
function showShop() {
  if (!currentPage()) return;
  history.pushState(null, "", `${window.location.pathname}${window.location.search}`);
  showRoute();
}

function scrollToProducts(behavior = "smooth") {
  document.getElementById("featured").scrollIntoView({ behavior, block: "start" });
}

window.addEventListener("hashchange", showRoute);

function selectCategory(category, scroll = true) {
  showShop();
  activeCategory = category;
  document.querySelectorAll(".category-nav button").forEach(button => {
    button.classList.toggle("active", button.dataset.category === category);
  });
  renderProducts();
  document.getElementById("featuredTitle").textContent = category === "All" ? "Today’s jewellery picks" : `${category} for you`;
  if (scroll) scrollToProducts();
  promoSignal("route");
}

/** Shows every product again: clears the search text and the selected category. */
function showAllProducts() {
  searchInput.value = "";
  selectCategory("All");
}

document.querySelector(".category-nav").addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (!button) return;
  if (button.dataset.category === "All") showAllProducts();
  else selectCategory(button.dataset.category);
});

document.querySelector(".category-grid").addEventListener("click", event => {
  const button = event.target.closest("[data-category]");
  if (button) selectCategory(button.dataset.category);
});

document.querySelectorAll("[data-show-all]").forEach(button => {
  button.addEventListener("click", showAllProducts);
});

searchInput.addEventListener("input", () => {
  showShop();
  renderProducts();
  // Bring the results into view once the visitor pauses typing.
  clearTimeout(searchScrollTimer);
  if (searchInput.value.trim()) searchScrollTimer = setTimeout(() => scrollToProducts(), 350);
});

function handleProductGridClick(event) {
  if (event.target.closest("[data-retry-catalog]")) {
    loadStorefrontCatalog();
    return;
  }

  const openBtn = event.target.closest("[data-open-product]");
  if (openBtn) {
    openProductDetail(openBtn.dataset.openProduct);
    return;
  }

  const wishButton = event.target.closest("[data-wish]");
  if (wishButton) {
    toggleFavourite(wishButton.dataset.wish);
    return;
  }

  const bagButton = event.target.closest("[data-bag]");
  if (bagButton) {
    addToBag(bagButton.dataset.bag);
    return;
  }

  const buyButton = event.target.closest("[data-buy]");
  if (buyButton) buyNow(buyButton.dataset.buy);
}

grid.addEventListener("click", handleProductGridClick);
favouritesGrid.addEventListener("click", handleProductGridClick);

function openCheckout() {
  checkoutMessage.textContent = "";
  renderCart();
  if (!cartDialog.open) cartDialog.showModal();
}

/** Puts the product in the bag (once — not again if it's already there) and opens checkout. */
function buyNow(productId) {
  if (!cartItems.has(productId) && !addToBag(productId, { quiet: true })) return;
  if (productDetailDialog.open) productDetailDialog.close();
  openCheckout();
}

/** Adds one of the product to the bag. Returns true if it was added. */
function addToBag(productId, { quiet = false } = {}) {
  const product = products.find(item => item.id === productId);
  if (!product || Number(product.stock ?? 10) <= 0) {
    showToast("This item is currently out of stock");
    return false;
  }
  const quantity = cartItems.get(product.id) || 0;
  const maxAllowed = Math.min(10, Number(product.stock ?? 10));
  if (quantity >= maxAllowed) {
    showToast(`You can order up to ${maxAllowed} of this item`);
    return false;
  }
  cartItems.set(product.id, quantity + 1);
  updateCartCount();
  if (!quiet) {
    showToast(`${product.name} added to your bag`);
    promoSignal("add_to_cart");
  }
  return true;
}

document.getElementById("shopNow").addEventListener("click", () => scrollToProducts());

document.getElementById("cartButton").addEventListener("click", openCheckout);
document.getElementById("closeCart").addEventListener("click", () => cartDialog.close());
cartDialog.addEventListener("close", () => {
  promoSignal("bag_closed", { hasItems: cartItems.size > 0, ordered: false });
});

cartLines.addEventListener("click", event => {
  if (event.target.closest("[data-continue-shopping]")) {
    cartDialog.close();
    showShop();
    scrollToProducts();
    return;
  }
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

async function handleOAuthSignIn(signIn, providerName, errorTarget) {
  if (errorTarget) errorTarget.textContent = "";
  try {
    await signIn();
  } catch (error) {
    const msg = error instanceof Error ? error.message : `${providerName} sign-in could not be completed.`;
    if (errorTarget) errorTarget.textContent = msg;
    else showToast(msg);
  }
}

document.getElementById("googleSignInBtn").addEventListener("click", () => handleOAuthSignIn(signInWithGoogle, "Google", accountError));
document.getElementById("githubSignInBtn").addEventListener("click", () => handleOAuthSignIn(signInWithGithub, "GitHub", accountError));
document.getElementById("checkoutSignInBtn").addEventListener("click", () => handleOAuthSignIn(signInWithGoogle, "Google", checkoutMessage));
document.getElementById("checkoutGithubSignInBtn").addEventListener("click", () => handleOAuthSignIn(signInWithGithub, "GitHub", checkoutMessage));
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
  const email = sanitizeEmail(emailAuthForm.elements.email.value);
  const password = emailAuthForm.elements.password.value;
  const name = sanitizeName(emailAuthForm.elements.name.value);
  if (!email) {
    accountError.textContent = "Please enter a valid email address.";
    return;
  }
  emailAuthForm.elements.email.value = email;
  if (authMode === "signin" && (!password || password.length > PASSWORD_MAX_LENGTH * 4)) {
    accountError.textContent = "Please enter your password.";
    return;
  }
  if (authMode === "signup") {
    if (name.length < 1) {
      accountError.textContent = "Please tell us your name.";
      return;
    }
    emailAuthForm.elements.name.value = name;
    if (!signupPasswordRules()) {
      accountError.textContent = "Your password doesn't meet all the rules below yet.";
      emailAuthForm.elements.password.focus();
      return;
    }
    if (!termsAccepted) {
      accountError.textContent = "Please read and agree to the Terms & Conditions to create an account.";
      termsCheckbox.focus();
      return;
    }
  }
  const submitBtn = document.getElementById("emailAuthSubmit");
  submitBtn.disabled = true;
  try {
    if (authMode === "reset") {
      await sendResetEmail(email);
      accountNotice.textContent = `If an account exists for ${email}, a password reset link is on its way. Check your inbox and spam folder.`;
    } else if (authMode === "signup") {
      const { needsConfirmation } = await createEmailAccount(name, email, password, { termsAccepted });
      emailAuthForm.reset();
      hideAllPasswords(emailAuthForm);
      if (needsConfirmation) {
        pendingVerificationEmail = email;
        setAuthMode("signin");
        accountNotice.textContent =
          `Almost done! We've sent a confirmation link to ${email}. Click it to finish creating your account, then sign in here. Check your spam folder if you can't find it.`;
      }
    } else {
      await signInWithEmail(email, password);
      emailAuthForm.reset();
      hideAllPasswords(emailAuthForm);
    }
  } catch (error) {
    accountError.textContent = friendlyAuthError(error);
    if (error?.code === "email_not_confirmed") pendingVerificationEmail = email;
  } finally {
    submitBtn.disabled = authMode === "signup" && !termsAccepted;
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

// ---------- PIN code lookup: shows the detected area under a PIN code box ----------

const pincodeCache = new Map();

/** Looks up a PIN code with India Post. Returns { found, district, state, areas } or null if the lookup failed. */
async function lookupPincode(pincode, signal) {
  if (pincodeCache.has(pincode)) return pincodeCache.get(pincode);
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 8000);
  signal?.addEventListener("abort", () => controller.abort(), { once: true });
  try {
    const response = await fetch(`https://api.postalpincode.in/pincode/${pincode}`, { signal: controller.signal });
    if (!response.ok) return null;
    const [data] = await response.json();
    const offices = Array.isArray(data?.PostOffice) ? data.PostOffice : [];
    const clean = v => String(v ?? "").replace(/[\u0000-\u001F<>]/g, "").trim().slice(0, 60);
    let result = { found: false };
    if (data?.Status === "Success" && offices.length) {
      const sorted = [...offices].sort((a, b) => (b.DeliveryStatus === "Delivery") - (a.DeliveryStatus === "Delivery"));
      result = {
        found: true,
        district: clean(sorted[0].District),
        state: clean(sorted[0].State),
        areas: [...new Set(sorted.map(o => clean(o.Name)).filter(Boolean))]
      };
    }
    pincodeCache.set(pincode, result);
    return result;
  } catch {
    return null;
  } finally {
    clearTimeout(timeout);
  }
}

/**
 * Wires up a form's PIN code box: digits only, shows the detected area underneath,
 * and fills City/State (never overwriting what the customer typed themselves).
 */
function attachPincodeLookup(form) {
  const input = form.elements.pincode;
  const status = form.querySelector(".pincode-status");
  const autoFilled = { city: "", state: "" };
  let timer;
  let request;

  function show(kind, text, detail = "") {
    status.hidden = !text;
    status.className = `pincode-status ${kind}`;
    status.replaceChildren();
    if (!text) return;
    const main = document.createElement("strong");
    main.textContent = text;
    status.append(main);
    if (detail) {
      const sub = document.createElement("span");
      sub.textContent = detail;
      status.append(sub);
    }
  }

  function autoFill(field, value) {
    const target = form.elements[field];
    if (!value) return;
    if (!target.value.trim() || target.value.trim() === autoFilled[field]) {
      target.value = value;
      autoFilled[field] = value;
    }
  }

  async function check() {
    const pincode = input.value;
    request?.abort();
    if (pincode.length < 6) {
      show("", "");
      return;
    }
    if (!/^[1-9]\d{5}$/.test(pincode)) {
      show("error", "This doesn't look like a valid PIN code.");
      return;
    }
    show("loading", "Finding your area…");
    request = new AbortController();
    const result = await lookupPincode(pincode, request.signal);
    if (input.value !== pincode) return; // the customer kept typing
    if (!result) {
      show("muted", "We couldn't check this PIN code right now.", "You can still continue.");
    } else if (!result.found) {
      show("error", "We couldn't find this PIN code.", "Please check the number, or enter your city and state below.");
    } else {
      const areas = result.areas.slice(0, 4).join(", ") + (result.areas.length > 4 ? ` +${result.areas.length - 4} more` : "");
      show("found", `📍 ${result.district}, ${result.state}`, areas ? `Areas: ${areas}` : "");
      autoFill("city", result.district);
      autoFill("state", result.state);
    }
  }

  input.addEventListener("input", () => {
    const digits = input.value.replace(/\D/g, "").slice(0, 6);
    if (digits !== input.value) input.value = digits;
    clearTimeout(timer);
    timer = setTimeout(check, 250);
  });

  form.addEventListener("reset", () => {
    clearTimeout(timer);
    request?.abort();
    autoFilled.city = autoFilled.state = "";
    show("", "");
  });

  return { check };
}

const checkoutPincode = attachPincodeLookup(checkoutForm);

// ---------- Default delivery address (saved in the account, fills in checkout) ----------

const addressForm = document.getElementById("addressForm");
const addressPincode = attachPincodeLookup(addressForm);
const ADDRESS_FIELDS = ["name", "phone", "pincode", "address", "city", "state"];
let savedAddress = null;       // { name, phone: "+91…", address, city, state, pincode } or null
let savedAddressUid = null;    // account the saved address was loaded for
let checkoutPrefilled = false; // the checkout form has been filled from the saved address once

/** Removes control/invisible characters and markup brackets, collapses spaces, and limits length. */
function cleanText(value, max) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Reads and checks a delivery address from a form. Returns { address } or { error }. */
function readAddressForm(form) {
  const get = name => form.elements[name].value;
  const rawPhone = get("phone").replace(/\D/g, "");
  const phone = rawPhone.length === 12 && rawPhone.startsWith("91") ? rawPhone.slice(2) : rawPhone;
  const address = {
    name: cleanText(get("name"), 80),
    phone: `+91${phone}`,
    address: cleanText(get("address"), 300),
    city: cleanText(get("city"), 60),
    state: cleanText(get("state"), 60),
    pincode: get("pincode").replace(/\D/g, "")
  };
  if (address.name.length < 2) return { error: "Please enter the name for delivery." };
  if (!/^[6-9]\d{9}$/.test(phone)) return { error: "Enter a valid 10-digit Indian mobile number." };
  if (!/^[1-9]\d{5}$/.test(address.pincode)) return { error: "Enter a valid 6-digit PIN code." };
  if (address.address.length < 10) return { error: "Please enter your full address (house number, street, area)." };
  if (address.city.length < 2) return { error: "Please enter your city." };
  if (address.state.length < 2) return { error: "Please enter your state." };
  return { address };
}

/** Turns an orders check-constraint error (23514) into a message the customer can act on. */
function orderCheckMessage(error) {
  const text = `${error?.message || ""} ${error?.details || ""}`;
  if (text.includes("customerAddress")) return "Please enter your full address (at least 10 characters: house number, street, area).";
  if (text.includes("customerName")) return "Please enter the name for delivery (at least 2 characters).";
  if (text.includes("customerPhone")) return "Enter a valid 10-digit Indian mobile number.";
  if (text.includes("customerPincode")) return "Enter a valid 6-digit PIN code.";
  if (text.includes("customerCity")) return "Please enter your city.";
  if (text.includes("customerState")) return "Please enter your state.";
  return "Some delivery details look incomplete. Please check them and try again.";
}

function fillAddressForm(form, address) {
  for (const field of ADDRESS_FIELDS) {
    form.elements[field].value = field === "phone" ? String(address[field] || "").replace(/^\+91/, "") : address[field] || "";
  }
}

function sameAddress(a, b) {
  return Boolean(a && b) && ADDRESS_FIELDS.every(field => a[field] === b[field]);
}

async function loadSavedAddress(uid) {
  savedAddressUid = uid;
  savedAddress = null;
  if (!uid) return;
  try {
    const row = unwrap(await supabase.from("saved_addresses").select("*").eq("uid", uid).maybeSingle());
    if (savedAddressUid !== uid) return;
    savedAddress = row ? Object.fromEntries(ADDRESS_FIELDS.map(f => [f, row[f]])) : null;
  } catch (error) {
    console.warn("Could not load your saved address:", error.message || error);
  }
}

async function saveDefaultAddress(address) {
  const uid = currentUser?.uid;
  if (!uid) throw new Error("Please sign in again.");
  unwrap(await supabase.from("saved_addresses").upsert({ uid, ...address }));
  if (currentUser?.uid === uid) savedAddress = { ...address };
}

/** Shows the saved address (or "none yet") in the account panel. */
function renderSavedAddress() {
  const card = document.getElementById("addressCard");
  document.getElementById("addressEmpty").hidden = Boolean(savedAddress);
  card.hidden = !savedAddress;
  document.getElementById("removeAddressBtn").hidden = !savedAddress;
  document.getElementById("editAddressBtn").textContent = savedAddress ? "Edit address" : "Add address";
  card.replaceChildren();
  if (!savedAddress) return;
  const a = savedAddress;
  const phone = a.phone.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2");
  for (const [text, strong] of [[a.name, true], [a.address], [`${a.city}, ${a.state} – ${a.pincode}`], [phone]]) {
    const line = document.createElement(strong ? "strong" : "span");
    line.textContent = text;
    card.append(line);
  }
}

function showAddressForm(show) {
  document.getElementById("addressView").hidden = show;
  addressForm.hidden = !show;
  document.getElementById("addressError").textContent = "";
  if (!show) return;
  addressForm.reset();
  if (savedAddress) fillAddressForm(addressForm, savedAddress);
  else addressForm.elements.name.value = currentProfile?.name || currentUser?.displayName || "";
  addressPincode.check();
  addressForm.elements[savedAddress ? "address" : "phone"].focus();
}

document.getElementById("editAddressBtn").addEventListener("click", () => showAddressForm(true));
document.getElementById("cancelAddressBtn").addEventListener("click", () => showAddressForm(false));

addressForm.addEventListener("submit", async event => {
  event.preventDefault();
  const errorEl = document.getElementById("addressError");
  errorEl.textContent = "";
  const { address, error } = readAddressForm(addressForm);
  if (error) {
    errorEl.textContent = error;
    return;
  }
  const button = document.getElementById("saveAddressBtn");
  button.disabled = true;
  try {
    await saveDefaultAddress(address);
    showAddressForm(false);
    renderSavedAddress();
    resetCheckoutPrefill();
    showToast("Default address saved");
  } catch (err) {
    errorEl.textContent = "Could not save your address. Please try again.";
    logDbError(err, OperationType.WRITE, "saved_addresses");
  } finally {
    button.disabled = false;
  }
});

document.getElementById("removeAddressBtn").addEventListener("click", async () => {
  if (!savedAddress || !currentUser) return;
  if (!confirm("Remove your default delivery address?")) return;
  try {
    unwrap(await supabase.from("saved_addresses").delete().eq("uid", currentUser.uid));
    savedAddress = null;
    renderSavedAddress();
    updateSaveAddressOption();
    showToast("Default address removed");
  } catch (err) {
    showToast("Could not remove your address. Please try again.", true);
    logDbError(err, OperationType.DELETE, "saved_addresses");
  }
});

/** The checkout checkbox: "Save as default" when there's none yet, "Update default" when there is one. */
function updateSaveAddressOption() {
  const checkbox = document.getElementById("saveAddressCheckbox");
  const label = document.getElementById("saveAddressLabel");
  const next = savedAddress ? "Update my default address with these details" : "Save as my default address";
  if (label.textContent !== next) {
    label.textContent = next;
    checkbox.checked = !savedAddress;
  }
}

/** Fills an empty checkout form from the saved address, once. */
function prefillCheckout() {
  updateSaveAddressOption();
  if (checkoutPrefilled || !savedAddress) return;
  const blank = ["phone", "pincode", "address", "city", "state"].every(f => !checkoutForm.elements[f].value.trim());
  checkoutPrefilled = true;
  if (!blank) return;
  fillAddressForm(checkoutForm, {
    ...savedAddress,
    name: checkoutForm.elements.name.value.trim() || savedAddress.name
  });
  checkoutPincode.check();
}

function resetCheckoutPrefill() {
  checkoutPrefilled = false;
  if (cartDialog.open) syncCheckoutAuthState();
}

checkoutForm.addEventListener("reset", () => {
  checkoutPrefilled = false;
  // Let the reset finish, then show the right checkbox state again.
  setTimeout(updateSaveAddressOption, 0);
});

checkoutForm.addEventListener("submit", async event => {
  event.preventDefault();
  checkoutMessage.textContent = "";
  if (!checkoutForm.reportValidity()) return;

  // Not signed in (or email not verified yet): order as a guest.
  const isGuest = !isSignedInAndVerified();
  const guestEmail = isGuest ? sanitizeEmail(checkoutForm.elements.email.value) : "";
  if (isGuest && !guestEmail) {
    checkoutMessage.textContent = "Enter a valid email address so we can send your order details.";
    return;
  }
  if (isGuest && appliedPromo) {
    clearPromo();
    renderCart();
    checkoutMessage.textContent = "Promo codes are for signed-in customers. The code was removed — check your total and place the order again.";
    return;
  }

  if (!isGuest && currentProfile?.status === "suspended") {
    checkoutMessage.textContent = "Your account is currently inactive and can't place new orders. Please contact the store.";
    return;
  }

  const paymentMethod = selectedPaymentMethod();
  if (paymentMethod === "Cash on Delivery" && !storeSettings.codEnabled) {
    checkoutMessage.textContent = "Cash on Delivery is currently paused. Please pay with UPI.";
    return;
  }

  const entries = Array.from(cartItems.entries())
    .map(([id, quantity]) => ({ product: products.find(p => p.id === id), quantity }))
    .filter(entry => entry.product);

  if (!entries.length) {
    checkoutMessage.textContent = "Your bag is empty.";
    return;
  }

  const itemsSubtotal = entries.reduce((total, e) => total + e.product.price * e.quantity, 0);
  if (appliedPromo && promoDiscountFor(itemsSubtotal) <= 0) {
    checkoutMessage.textContent = `Your bag is below the minimum order for ${appliedPromo.code}. Add more items or remove the code.`;
    return;
  }

  // Same limits as the orders table. Browsers skip minlength on values filled in by script
  // (e.g. a saved address), so check here rather than relying on the form.
  const { address: customer, error: addressError } = readAddressForm(checkoutForm);
  if (addressError) {
    checkoutMessage.textContent = addressError;
    return;
  }
  placeOrderButton.disabled = true;
  const wantsDefault = !isGuest && document.getElementById("saveAddressCheckbox").checked;

  let placed;
  try {
    const args = {
      p_customer: isGuest ? { ...customer, email: guestEmail, paymentMethod } : { ...customer, paymentMethod },
      p_items: entries.map(e => ({ productId: e.product.id, quantity: e.quantity }))
    };
    // Only sent with a code, so ordering without one never depends on the promo migration.
    if (appliedPromo && !isGuest) args.p_promo_code = appliedPromo.code;
    placed = unwrap(await supabase.rpc(isGuest ? "place_guest_order" : "place_order", args));
  } catch (error) {
    placeOrderButton.disabled = false;
    checkoutMessage.textContent = ["P0001", "42501"].includes(error?.code)
      ? error.message
      : error?.code === "23514"
        ? orderCheckMessage(error)
        : "Could not save your order. Please try again.";
    logDbError(error, OperationType.WRITE, isGuest ? "place_guest_order" : "place_order");
    return;
  }
  if (placed?.promoError) {
    // Nothing was saved. Drop the code so the bag shows the real total before the customer tries again.
    placeOrderButton.disabled = false;
    clearPromo(String(placed.promoError), true);
    renderCart();
    checkoutMessage.textContent = `${placed.promoError} The code was removed — check your total and place the order again.`;
    return;
  }
  const orderNumber = placed.orderNumber;
  const total = Number(placed.total);
  const saved = Number(placed.discount) > 0 ? ` You saved ${formatInr(placed.discount)}.` : "";

  // Best-effort emails to the store and the customer (Edge Function "order-notify", via Resend).
  // The order is already saved, so a failed email never blocks it.
  let emailNotice = "";
  try {
    const guestKey = isGuest ? String(placed.guestKey || "") : "";
    if (guestKey) latestGuestOrder = { id: placed.id, guestKey };
    const { data, sessionEnded } = await notifyOrder(placed.id, guestKey, guestKey ? pushSubscriptionId : "");
    if (data?.customerEmailed) emailNotice = isGuest
      ? ` A confirmation email is on its way to ${guestEmail}.`
      : " A confirmation email is on its way.";
    else if (sessionEnded) emailNotice = " Your sign-in had expired, so no confirmation email was sent. Please sign in again.";
  } catch {
    // Non-blocking: the order is in the database and visible in the admin console.
  }

  // Save the address for next time, if asked. Not blocking: the order is already placed.
  if (wantsDefault && !sameAddress(customer, savedAddress) && readAddressForm(checkoutForm).address) {
    saveDefaultAddress(customer).catch(err => logDbError(err, OperationType.WRITE, "saved_addresses"));
  }

  promoSignal("order_placed", { id: placed.id, guestKey: isGuest ? String(placed.guestKey || "") : "" });
  cartItems.clear();
  clearPromo();
  updateCartCount();
  renderCart();
  checkoutForm.reset();
  cartDialog.close();
  placeOrderButton.disabled = false;
  if (placed.paymentMethod === "UPI") {
    openUpiPay(orderNumber, total);
    showToast(`Order ${orderNumber} placed! Pay ${formatInr(total)} by UPI to complete it.${saved}${emailNotice}`);
  } else {
    showToast(`Order ${orderNumber} placed! Pay ${formatInr(total)} by cash on delivery.${saved}${emailNotice}`);
  }
  // A good moment to offer order status pushes (once the UPI dialog is out of the way).
  if (!pushSubscriptionId) {
    if (upiPayDialog.open) offerPushOnUpiClose = true;
    else offerPushNotifications();
  }
});

promoForm.addEventListener("submit", async event => {
  event.preventDefault();
  if (promoApplyBtn.disabled) return;
  if (!isSignedInAndVerified()) {
    setPromoMessage("Please sign in (and verify your email) to use a promo code.", true);
    return;
  }
  const code = sanitizePromoCode(promoInput.value);
  if (!code) {
    setPromoMessage("That doesn't look like a promo code. Codes use letters, numbers and dashes.", true);
    return;
  }
  const items = bagEntriesForServer();
  if (!items.length) {
    setPromoMessage("Add something to your bag first.", true);
    return;
  }

  promoApplyBtn.disabled = true;
  setPromoMessage("Checking…");
  try {
    const result = unwrap(await supabase.rpc("check_promo_code", { p_code: code, p_items: items }));
    const subtotal = items.reduce((t, i) => t + (products.find(p => p.id === i.productId)?.price || 0) * i.quantity, 0);
    const belowMinimum = subtotal < (Number(result?.minOrderValue) || 0);
    if (!result?.ok || (!result.eligible && !belowMinimum)) {
      // Not usable (e.g. already used by this account). Only "add more to your bag" keeps the code applied.
      clearPromo(String(result?.message || "This promo code isn't valid or has expired."), true);
      promoInput.value = code;
    } else {
      // Keep only the fields the bag uses, as plain numbers and text.
      appliedPromo = {
        code: sanitizePromoCode(result.code) || code,
        label: String(result.label || "").slice(0, 120),
        discountType: result.discountType === "fixed" ? "fixed" : "percent",
        discountValue: Number(result.discountValue) || 0,
        maxDiscount: Number(result.maxDiscount) || 0,
        minOrderValue: Number(result.minOrderValue) || 0
      };
      promoInput.value = "";
      setPromoMessage(result.eligible ? "" : String(result.message || ""));
      if (result.eligible) showToast(`${appliedPromo.code} applied: ${appliedPromo.label}`);
    }
  } catch (error) {
    setPromoMessage(["P0001", "42501"].includes(error?.code)
      ? error.message
      : "Could not check this code. Please try again.", true);
    logDbError(error, OperationType.GET, "check_promo_code");
  } finally {
    promoApplyBtn.disabled = false;
    renderCart();
  }
});

document.getElementById("promoRemoveBtn").addEventListener("click", () => {
  clearPromo();
  renderCart();
  promoInput.focus();
});

promoInput.addEventListener("input", () => {
  if (promoMessage.classList.contains("error")) setPromoMessage("");
});

profileButton.addEventListener("click", openAccountDialog);
document.getElementById("closeAccount").addEventListener("click", () => accountDialog.close());
accountDialog.addEventListener("close", () => hideAllPasswords(accountDialog));
document.getElementById("newPasswordDialog").addEventListener("close", event => hideAllPasswords(event.currentTarget));

accountDialog.addEventListener("click", event => {
  if (event.target === accountDialog) accountDialog.close();
});

myOrdersList.addEventListener("click", async event => {
  const payBtn = event.target.closest("[data-pay-order]");
  if (payBtn) {
    openUpiPay(payBtn.dataset.payOrder, Number(payBtn.dataset.payAmount));
    return;
  }
  const btn = event.target.closest("[data-cancel-order]");
  if (!btn) return;
  const orderId = btn.dataset.cancelOrder;
  btn.disabled = true;
  try {
    unwrap(await supabase.from("orders").update({ status: "cancelled" }).eq("id", orderId));
    showToast("Order cancelled");
    // Cancellation email to the customer and a note to the store. Not blocking.
    notifyOrder(orderId).catch(() => {});
    await loadMyOrders();
  } catch (error) {
    btn.disabled = false;
    showToast("This order can no longer be cancelled.", true);
    logDbError(error, OperationType.UPDATE, `orders/${orderId}`);
  }
});

document.getElementById("signOutButton").addEventListener("click", async () => {
  try {
    // Stop this account's order pushes going to this browser once someone else can use it.
    if (linkedPush.uid === currentUser?.uid) await unlinkPushFromAccount(linkedPush.id);
    linkedPush = { uid: "", id: "" };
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
    unwrap(await supabase.rpc("subscribe_newsletter", { p_email: email }));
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
  if (!needsEmailVerification) syncCartWithAccount(user?.uid || null);

  if (!user || needsEmailVerification) {
    currentProfile = null;
    currentIsAdmin = false;
    if (appliedPromo || promoMessage.textContent) {
      clearPromo();
      renderCart();
    }
    if (savedAddressUid) {
      // Signed out: don't leave this account's address in the forms on a shared device.
      loadSavedAddress(null);
      checkoutForm.reset();
      addressForm.reset();
      showAddressForm(false);
    }
    updateAccountButton();
    syncCheckoutAuthState();
    if (needsEmailVerification || accountDialog.open) openAccountDialog();
    refreshOpenProductReviews();
    return;
  }
  syncPushLink();
  const addressLoad = savedAddressUid === user.uid ? null : loadSavedAddress(user.uid);
  try {
    const { profile, isAdmin } = await syncUserProfile(user);
    currentProfile = profile;
    currentIsAdmin = isAdmin;
  } catch (error) {
    console.error("Auth sync failed:", error);
  }
  await addressLoad;
  if (currentUser?.uid !== user.uid) return;
  updateAccountButton();
  syncCheckoutAuthState();
  if (accountDialog.open) openAccountDialog();
  refreshOpenProductReviews();
}

onAuthStateChanged(user => {
  handleAuthUser(user);
});

// ---------- Order status pushes ----------
// The store's pushes are sent by the order-notify Edge Function to browsers linked to the customer:
// signed-in customers link this browser through claim_push_subscription(); guests link it to their
// order by passing it to order-notify with the order's guestKey.

/** Links this browser's push subscription to the signed-in, verified customer (once per account + ID). */
async function syncPushLink() {
  const user = currentUser;
  if (!pushSubscriptionId || !user || needsEmailVerification) return;
  if (linkedPush.uid === user.uid && linkedPush.id === pushSubscriptionId) return;
  const id = await linkPushToAccount(pushSubscriptionId);
  if (id && currentUser?.uid === user.uid) linkedPush = { uid: user.uid, id };
}

function setPushSubscription(id) {
  if (!id || id === pushSubscriptionId) return;
  pushSubscriptionId = id;
  syncPushLink();
  // A guest who just ordered and then allowed notifications: link this browser to that order.
  if (!currentUser && latestGuestOrder) {
    notifyOrder(latestGuestOrder.id, latestGuestOrder.guestKey, id).catch(() => {});
  }
}

getPushSubscriptionId().then(setPushSubscription);
onPushSubscribed(setPushSubscription);

// Arrived from a "reset your password" email: ask for the new password.
onPasswordRecovery(() => {
  const dialog = document.getElementById("newPasswordDialog");
  document.getElementById("newPasswordError").textContent = "";
  renderPasswordRules(document.getElementById("newPasswordRules"), "", currentUser?.email || "");
  if (!dialog.open) dialog.showModal();
});

document.getElementById("newPasswordInput").addEventListener("input", event => {
  renderPasswordRules(document.getElementById("newPasswordRules"), event.target.value, currentUser?.email || "");
});

document.getElementById("newPasswordForm").addEventListener("submit", async event => {
  event.preventDefault();
  const form = event.currentTarget;
  const errorEl = document.getElementById("newPasswordError");
  const password = form.elements.password.value;
  if (!renderPasswordRules(document.getElementById("newPasswordRules"), password, currentUser?.email || "")) {
    errorEl.textContent = "Your new password doesn't meet all the rules yet.";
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
    hideAllPasswords(form);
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
  document.getElementById("productDetailBuyBtn").hidden = stock <= 0;

  if (!productDetailDialog.open) productDetailDialog.showModal();
  promoSignal("product_view");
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
            ${r.adminReply ? `<div class="review-reply"><strong>ShinningStones replied:</strong> ${escapeHtml(r.adminReply)}</div>` : ""}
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
  if (event.target.closest("#productDetailBuyBtn")) {
    if (openProductId) buyNow(openProductId);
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

updateFavouritesCount();
showRoute();
loadStoreSettings();
updateCartCount(false);
loadStorefrontCatalog();

// ---------- Promotional campaigns (popups, bars, banners: promotions.js) ----------
// Loaded only once the page has finished loading and the browser is idle, so they never slow down the
// shop. Until then, things that happen (product views, add to bag, orders) are queued for it.

function promoSignal(type, detail = {}) {
  if (promoModule) promoModule.signal(type, detail);
  else if (promoQueue.length < 40) promoQueue.push([type, detail]);
}

/** Where the visitor is, for campaign targeting. Never reveals anything about other visitors. */
function promoContext() {
  const page = currentPage();
  const pageKind = page ? "info"
    : activeCategory !== "All" ? "collection"
      : searchInput.value.trim() ? "search" : "home";
  // The bag / checkout, payment and sign-in windows are never covered by a campaign.
  const blocked = [cartDialog, upiPayDialog, accountDialog, termsDialog, document.getElementById("newPasswordDialog")]
    .some(dialog => dialog?.open);
  let cartCount = 0;
  for (const quantity of cartItems.values()) cartCount += quantity;
  return {
    kind: productDetailDialog.open ? "product" : pageKind,
    pageKind,
    blocked,
    signedIn: Boolean(currentUser) && !needsEmailVerification,
    cartCount
  };
}

/** Opens a campaign button's destination inside the page. Returns false to let the link load normally. */
function openPromoDestination(dest) {
  if (dest === "home") {
    if (productDetailDialog.open) productDetailDialog.close();
    searchInput.value = "";
    if (currentPage()) showShop();
    selectCategory("All", false);
    window.scrollTo({ top: 0, behavior: "smooth" });
    return true;
  }
  if (dest.startsWith("collection:")) {
    const category = dest.slice(11);
    if (!["Necklaces", "Earrings", "Rings", "Bracelets", "Sets", "Anklets"].includes(category)) return false;
    if (productDetailDialog.open) productDetailDialog.close();
    searchInput.value = "";
    selectCategory(category);
    return true;
  }
  if (dest.startsWith("product:")) {
    const id = dest.slice(8);
    if (!products.some(p => p.id === id)) return false;
    openProductDetail(id);
    return true;
  }
  if (dest.startsWith("page:")) {
    if (productDetailDialog.open) productDetailDialog.close();
    window.location.hash = dest.slice(5);
    return true;
  }
  return false;
}

/**
 * A campaign's "apply code" button. The code is only filled in and checked through the normal promo form,
 * so the database (check_promo_code / place_order) decides whether it works and what it takes off.
 */
function applyPromoFromCampaign(code) {
  const clean = sanitizePromoCode(code);
  if (!clean) return;
  rememberPromoCode(clean);
  if (!cartItems.size) {
    showToast(`Code ${clean} is saved for your bag. Add something you love, then check out.`);
    return;
  }
  openCheckout();
  if (!isSignedInAndVerified()) {
    setPromoMessage(`Sign in to use ${clean}: it's filled in for you below.`);
    return;
  }
  if (!appliedPromo || appliedPromo.code !== clean) promoForm.requestSubmit();
}

/** Puts a campaign's code into the bag's promo field (unless a code is already applied). */
function rememberPromoCode(code) {
  const clean = sanitizePromoCode(code);
  if (clean && !appliedPromo) promoInput.value = clean;
}

/** ?product=<id> (from a campaign button or a shared link) opens that product once the catalogue loads. */
function openLinkedProduct() {
  if (linkedProductOpened) return;
  linkedProductOpened = true;
  const id = params.get("product");
  if (id && /^[a-zA-Z0-9_-]{1,128}$/.test(id) && products.some(p => p.id === id)) openProductDetail(id);
}

function loadPromotions() {
  const previewId = params.get("promo_preview") || "";
  import("./promotions.js")
    .then(module => module.initPromotions({
      getContext: promoContext,
      navigate: openPromoDestination,
      applyCoupon: applyPromoFromCampaign,
      rememberCode: rememberPromoCode,
      showToast
    }, { previewId }).then(() => {
      promoModule = module;
      for (const [type, detail] of promoQueue.splice(0)) module.signal(type, detail);
    }))
    .catch(error => console.debug("Campaigns not loaded:", error?.message || error));
}

function whenIdle(fn) {
  const run = () => ("requestIdleCallback" in window ? requestIdleCallback(fn, { timeout: 4000 }) : setTimeout(fn, 1500));
  if (document.readyState === "complete") run();
  else window.addEventListener("load", run, { once: true });
}
whenIdle(loadPromotions);
