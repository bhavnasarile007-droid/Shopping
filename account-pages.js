// The customer's account pages: /settings (settings.html) and /orders, the "Menu" (orders.html).
// Each is its own page. The bag and the sign-in forms live on the shop page, so these link there:
// /?signin=<page> to sign in and come back, /?reorder=<order id> to refill the bag, /?bag=open.
import {
  OperationType,
  escapeHtml,
  formatDateTime,
  formatInr,
  friendlyAuthError,
  getPushSubscriptionId,
  logDbError,
  logOutUser,
  notifyOrder,
  onAuthStateChanged,
  sanitizeName,
  sendResetEmail,
  supabase,
  unlinkPushFromAccount,
  unwrap,
  updateDisplayName
} from "./supabase-client.js";
import { applyStoreColors } from "./store-colors.js";
import {
  ADDRESS_FIELDS,
  attachPincodeLookup,
  fillAddressForm,
  generateUPILink,
  productPhotos,
  readAddressForm,
  stars,
  UPI_ID
} from "./account-common.js";

const PAGE = document.body.dataset.accountPage; // "settings" | "orders"
const pageLoading = document.getElementById("pageLoading");
const pageSignIn = document.getElementById("pageSignIn");
const pageBody = document.getElementById("pageBody");
const toast = document.getElementById("toast");

let currentUser = null;
let currentProfile = null; // { name, status }
let toastTimer;

function showToast(message, isError = false) {
  toast.textContent = message;
  toast.classList.toggle("toast-error", isError);
  toast.classList.add("show");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove("show"), isError ? 6000 : 2600);
}

function displayName() {
  return currentProfile?.name || currentUser?.displayName || currentUser?.email?.split("@")[0] || "Customer";
}

function isInactive() {
  return currentProfile?.status === "suspended";
}

// ---------- Signed in or not ----------

function showState(state, message = "") {
  pageLoading.hidden = state !== "loading";
  pageSignIn.hidden = state !== "signed-out";
  pageBody.hidden = state !== "signed-in";
  if (message) document.getElementById("pageSignInText").textContent = message;
  document.getElementById("inactiveNotice").hidden = !(state === "signed-in" && isInactive());
  document.getElementById("pageSignOutBtn").hidden = state !== "signed-in";
  // The shared header (site-chrome.js) greets the customer as the shop page does.
  const account = document.getElementById("profileButton");
  account.querySelector(".label").textContent = state === "signed-in" ? `Hi, ${displayName().split(" ")[0]}` : "Account";
  account.setAttribute("aria-label", state === "signed-in" ? `Your account, signed in as ${displayName()}` : "Your account");
}

async function handleUser(user) {
  const usesPassword = (user?.providerData || []).some(p => p.providerId === "password");
  if (!user || (usesPassword && !user.emailVerified)) {
    currentUser = null;
    currentProfile = null;
    showState("signed-out", user ? "Please verify your email first: open the link we sent you, then sign in." : "");
    return;
  }
  const firstLoad = currentUser?.uid !== user.uid;
  currentUser = user;
  try {
    currentProfile = unwrap(await supabase.from("profiles").select("name,status").eq("uid", user.uid).maybeSingle());
  } catch (error) {
    console.warn("Could not load your profile:", error.message || error);
  }
  if (currentUser?.uid !== user.uid) return;
  showState("signed-in");
  if (PAGE === "settings") renderSettings(firstLoad);
  else if (firstLoad) loadOrders();
}

onAuthStateChanged(user => handleUser(user));

document.getElementById("pageSignOutBtn").addEventListener("click", async () => {
  try {
    // Stop this account's order pushes going to this browser once someone else can use it.
    const pushId = await getPushSubscriptionId();
    if (pushId) await unlinkPushFromAccount(pushId);
    await logOutUser();
    window.location.assign("/");
  } catch (error) {
    showToast("Couldn't sign out. Please try again.", true);
  }
});

// Keep the shop's colours and announcement current (the page started with the last ones seen).
supabase.from("settings").select('"storeColors","announcementText"').eq("id", "store").maybeSingle()
  .then(({ data }) => {
    if (!data) return;
    applyStoreColors(data.storeColors ?? null);
    if (data.announcementText) document.getElementById("topNoteBanner").textContent = data.announcementText;
  }, () => {});

// ---------- Settings: name, phone number and address (not the email) ----------

let savedAddress = null;

async function renderSettings(firstLoad) {
  const form = document.getElementById("profileForm");
  form.elements.name.value = displayName();
  form.elements.email.value = currentUser.email || "";
  document.getElementById("changePasswordBtn").hidden =
    !(currentUser.providerData || []).some(p => p.providerId === "password");
  if (!firstLoad) return;
  try {
    const row = unwrap(await supabase.from("saved_addresses").select("*").eq("uid", currentUser.uid).maybeSingle());
    savedAddress = row ? Object.fromEntries(ADDRESS_FIELDS.map(f => [f, row[f]])) : null;
  } catch (error) {
    console.warn("Could not load your saved address:", error.message || error);
  }
  renderSavedAddress();
}

if (PAGE === "settings") {
  const profileForm = document.getElementById("profileForm");
  const addressForm = document.getElementById("addressForm");
  const addressPincode = attachPincodeLookup(addressForm);

  profileForm.addEventListener("submit", async event => {
    event.preventDefault();
    const errorEl = document.getElementById("profileError");
    errorEl.textContent = "";
    const name = sanitizeName(profileForm.elements.name.value);
    if (name.length < 2) {
      errorEl.textContent = "Please enter your name (at least 2 characters).";
      return;
    }
    if (name === currentProfile?.name) {
      showToast("Your name is already up to date");
      return;
    }
    const button = document.getElementById("saveProfileBtn");
    button.disabled = true;
    try {
      const saved = await updateDisplayName(name);
      currentProfile = { ...currentProfile, name: saved };
      profileForm.elements.name.value = saved;
      showState("signed-in");
      showToast("Your name was updated");
    } catch (error) {
      errorEl.textContent = "Could not save your name. Please try again.";
      logDbError(error, OperationType.UPDATE, "profiles");
    } finally {
      button.disabled = false;
    }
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

  const showAddressForm = show => {
    document.getElementById("addressView").hidden = show;
    addressForm.hidden = !show;
    document.getElementById("addressError").textContent = "";
    if (!show) return;
    addressForm.reset();
    if (savedAddress) fillAddressForm(addressForm, savedAddress);
    else addressForm.elements.name.value = displayName();
    addressPincode.check();
    addressForm.elements[savedAddress ? "address" : "phone"].focus();
  };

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
      unwrap(await supabase.from("saved_addresses").upsert({ uid: currentUser.uid, ...address }));
      savedAddress = { ...address };
      showAddressForm(false);
      renderSavedAddress();
      showToast("Phone number and address saved");
    } catch (err) {
      errorEl.textContent = "Could not save your address. Please try again.";
      logDbError(err, OperationType.WRITE, "saved_addresses");
    } finally {
      button.disabled = false;
    }
  });

  document.getElementById("removeAddressBtn").addEventListener("click", async () => {
    if (!savedAddress || !currentUser) return;
    if (!confirm("Remove your saved phone number and delivery address?")) return;
    try {
      unwrap(await supabase.from("saved_addresses").delete().eq("uid", currentUser.uid));
      savedAddress = null;
      renderSavedAddress();
      showToast("Saved address removed");
    } catch (err) {
      showToast("Could not remove your address. Please try again.", true);
      logDbError(err, OperationType.DELETE, "saved_addresses");
    }
  });
}

function renderSavedAddress() {
  const card = document.getElementById("addressCard");
  document.getElementById("addressLoading")?.remove();
  document.getElementById("addressEmpty").hidden = Boolean(savedAddress);
  card.hidden = !savedAddress;
  document.getElementById("removeAddressBtn").hidden = !savedAddress;
  document.getElementById("editAddressBtn").textContent = savedAddress ? "Edit phone & address" : "Add phone & address";
  card.replaceChildren();
  if (!savedAddress) return;
  const a = savedAddress;
  const phone = a.phone.replace(/^\+91(\d{5})(\d{5})$/, "+91 $1 $2");
  for (const [text, strong] of [[a.name, true], [a.address], [`${a.city}, ${a.state} – ${a.pincode}`], [`📞 ${phone}`]]) {
    const line = document.createElement(strong ? "strong" : "span");
    line.textContent = text;
    card.append(line);
  }
}

// ---------- Menu: orders, their status, ratings and reorder ----------

const ORDER_STEPS = ["placed", "confirmed", "shipped", "delivered"];
const STATUS_LABELS = {
  placed: "Order placed", confirmed: "Confirmed", shipped: "Shipped", delivered: "Delivered", cancelled: "Cancelled"
};
const ordersList = document.getElementById("myOrdersList");
let productsById = new Map();
let myOrdersById = new Map();
let myReviews = new Map(); // productId -> { rating, comment, status }
let itemNames = new Map(); // productId -> name as ordered

function progressHtml(status) {
  if (status === "cancelled") return `<p class="order-cancelled-note">This order was cancelled.</p>`;
  const reached = ORDER_STEPS.indexOf(status);
  return `<ol class="order-progress" aria-label="Order status: ${escapeHtml(STATUS_LABELS[status] || status)}">
    ${ORDER_STEPS.map((step, i) => `
      <li class="${i <= reached ? "done" : ""}${i === reached ? " current" : ""}"${i === reached ? ` aria-current="step"` : ""}>
        <span class="order-progress-dot" aria-hidden="true"></span>${escapeHtml(STATUS_LABELS[step])}
      </li>`).join("")}
  </ol>`;
}

function ratingHtml(order, item) {
  const mine = myReviews.get(item.productId);
  if (mine) {
    const note = mine.status === "pending" ? "Awaiting approval" : mine.status === "hidden" ? "Not shown on the store" : "Published";
    return `<button class="order-item-rating" type="button" data-rate="${escapeHtml(item.productId)}"
        aria-label="Your rating: ${escapeHtml(String(mine.rating))} out of 5. Edit your review">
        <span class="review-stars" aria-hidden="true">${stars(mine.rating)}</span><span>${note} · Edit</span>
      </button>`;
  }
  if (order.status === "delivered" && productsById.has(item.productId)) {
    return `<button class="order-item-rate" type="button" data-rate="${escapeHtml(item.productId)}">☆ Rate this item</button>`;
  }
  return "";
}

function itemHtml(order, item) {
  const product = productsById.get(item.productId);
  const photo = product ? productPhotos(product)[0] : "";
  return `
    <li class="order-item" data-item="${escapeHtml(item.productId)}">
      ${photo
        ? `<img class="order-item-photo" src="${escapeHtml(photo)}" alt="" loading="lazy" referrerpolicy="no-referrer">`
        : `<span class="order-item-photo" aria-hidden="true"></span>`}
      <div class="order-item-info">
        ${product
          ? `<a class="order-item-name" href="/?product=${encodeURIComponent(item.productId)}">${escapeHtml(item.name)}</a>`
          : `<span class="order-item-name">${escapeHtml(item.name)}</span>`}
        <span class="order-item-meta">${escapeHtml(String(item.quantity))} × ${escapeHtml(formatInr(item.unitPrice))}</span>
        ${ratingHtml(order, item)}
      </div>
    </li>`;
}

function upiHtml(order) {
  return `
    <div class="order-upi">
      <strong>Pay ${escapeHtml(formatInr(order.total))} by UPI</strong>
      <span>UPI ID: <code>${escapeHtml(UPI_ID)}</code>
        <button class="text-link" type="button" data-copy-upi>Copy</button></span>
      <span>Add <strong>${escapeHtml(order.orderNumber)}</strong> as the payment note. We confirm your order once the payment reaches us.</span>
      <a class="my-order-pay" href="${escapeHtml(generateUPILink(order.total, order.orderNumber))}">Open UPI app</a>
    </div>`;
}

const RAZORPAY_METHOD_LABELS = {
  upi: "UPI", card: "Card", netbanking: "Netbanking",
  wallet: "Wallet", paylater: "Pay Later", emi: "EMI"
};

function orderHtml(order, items) {
  const isRazorpay = order.paymentMethod === "Razorpay";
  const paidLabel = RAZORPAY_METHOD_LABELS[String(order.razorpayMethod ?? "").toLowerCase()]
    ? `Paid · ${RAZORPAY_METHOD_LABELS[String(order.razorpayMethod).toLowerCase()]}`
    : "Paid";
  const paymentStatusBadge = isRazorpay && ["pending", "paid"].includes(order.paymentStatus)
    ? `<span class="payment-status-badge payment-status-${escapeHtml(order.paymentStatus)}">${order.paymentStatus === "paid" ? escapeHtml(paidLabel) : "Payment pending"}</span>`
    : "";
  const canReorder = items.some(item => {
    const product = productsById.get(item.productId);
    return product && Number(product.stock ?? 10) > 0;
  });
  return `
    <article class="my-order-card" id="order-${escapeHtml(order.orderNumber)}">
      <div class="my-order-head">
        <span>${escapeHtml(order.orderNumber)}</span>
        <span class="order-status-badge status-${escapeHtml(order.status)}">${escapeHtml(STATUS_LABELS[order.status] || order.status)}</span>
        ${paymentStatusBadge}
      </div>
      ${progressHtml(order.status)}
      ${items.length
        ? `<ul class="order-items">${items.map(item => itemHtml(order, item)).join("")}</ul>`
        : `<div class="my-order-meta">${escapeHtml(order.itemsSummary)}</div>`}
      <div class="my-order-meta">
        <strong class="my-order-total">${escapeHtml(formatInr(order.total))}</strong>
        ${Number(order.deliveryCharge) > 0 ? ` · includes ${escapeHtml(formatInr(order.deliveryCharge))} delivery` : ""}
        ${Number(order.discount) > 0 ? `<br><span class="my-order-saving">Saved ${escapeHtml(formatInr(order.discount))} with ${escapeHtml(order.promoCode)}</span>` : ""}
        <br>${escapeHtml(formatDateTime(order.createdAt))} · ${escapeHtml(order.customerCity)} · ${escapeHtml(order.paymentMethod || "Cash on Delivery")}
      </div>
      ${order.status === "placed" && order.paymentMethod === "UPI" ? upiHtml(order) : ""}
      <div class="my-order-actions">
        ${canReorder ? `<a class="my-order-reorder" href="/?reorder=${encodeURIComponent(order.id)}">↻ Reorder</a>` : ""}
        ${isRazorpay && order.paymentStatus === "pending" && order.status === "placed"
          ? `<button class="my-order-pay" type="button" data-pay-razorpay="${escapeHtml(order.id)}">Pay now</button>`
          : ""}
        ${order.status === "placed"
          ? `<button class="my-order-cancel" type="button" data-cancel-order="${escapeHtml(order.id)}">Cancel order</button>`
          : ""}
      </div>
    </article>`;
}

async function loadOrders() {
  if (!currentUser) return;
  const uid = currentUser.uid;
  ordersList.innerHTML = `<div class="loading-state" role="status">Loading your orders…</div>`;
  try {
    const orders = unwrap(await supabase.from("orders").select("*")
      .eq("userId", uid).order("createdAt", { ascending: false }).limit(50));
    myOrdersById = new Map(orders.map(order => [order.id, order]));
    if (!orders.length) {
      ordersList.innerHTML = `<div class="cart-empty account-empty">
        <p>No orders yet. When you place one, you can follow it here.</p>
        <a class="primary-btn" href="/#featured">Start shopping</a></div>`;
      return;
    }
    // The items, the products (photos, stock) and the customer's own reviews. If any of these
    // can't be loaded, the orders are still shown.
    const [itemsResult, reviewsResult] = await Promise.all([
      supabase.from("order_items").select('"orderId","productId",name,"unitPrice",quantity').in("orderId", orders.map(o => o.id)),
      supabase.from("reviews").select('"productId",rating,comment,status').eq("userId", uid)
    ]);
    const items = itemsResult.data || [];
    const productIds = [...new Set(items.map(i => i.productId))];
    const productsResult = productIds.length
      ? await supabase.from("products").select("*").in("id", productIds).eq("active", true)
      : { data: [] };
    if (currentUser?.uid !== uid) return;
    productsById = new Map((productsResult.data || []).map(p => [p.id, p]));
    myReviews = new Map((reviewsResult.data || []).map(r => [r.productId, r]));
    itemNames = new Map(items.map(i => [i.productId, i.name]));
    const byOrder = new Map();
    for (const item of items) {
      if (!byOrder.has(item.orderId)) byOrder.set(item.orderId, []);
      byOrder.get(item.orderId).push(item);
    }
    ordersList.innerHTML = orders.map(order => orderHtml(order, byOrder.get(order.id) || [])).join("");
    // /orders#order-SS1234 (e.g. from an order email) scrolls to that order.
    if (location.hash) document.getElementById(decodeURIComponent(location.hash.slice(1)))?.scrollIntoView({ block: "start" });
  } catch (error) {
    ordersList.innerHTML = `<div class="cart-empty">Could not load your orders. Please refresh the page.</div>`;
    logDbError(error, OperationType.LIST, "orders");
  }
}

/** The review form under an item, opened from "Rate this item" / "Edit". */
function openReviewForm(itemEl, productId) {
  ordersList.querySelectorAll(".order-review-form").forEach(form => form.remove());
  const mine = myReviews.get(productId);
  const rating = mine?.rating || 5;
  const key = `${productId}-${Math.random().toString(36).slice(2, 7)}`;
  itemEl.insertAdjacentHTML("afterend", `
    <li class="order-review-row">
      <form class="review-form order-review-form" data-product="${escapeHtml(productId)}">
        <h4>${mine ? "Your review" : "Rate this item"}</h4>
        ${mine ? `<p class="review-status-note">Editing your review sends it to the store for approval again.</p>` : ""}
        <fieldset class="star-picker">
          <legend>Your rating</legend>
          ${[5, 4, 3, 2, 1].map(n => `
            <input type="radio" id="star-${key}-${n}" name="rating" value="${n}" ${n === rating ? "checked" : ""}>
            <label for="star-${key}-${n}" title="${n} star${n === 1 ? "" : "s"}">★</label>`).join("")}
        </fieldset>
        <textarea name="comment" required minlength="3" maxlength="1000" placeholder="What did you love? How was the quality and fit?">${escapeHtml(mine?.comment || "")}</textarea>
        <div class="review-form-actions">
          <button class="primary-btn" type="submit">${mine ? "Update review" : "Submit review"}</button>
          ${mine ? `<button class="sign-out-button" type="button" data-delete-review>Delete review</button>` : ""}
          <button class="text-link" type="button" data-close-review>Cancel</button>
        </div>
      </form>
    </li>`);
  const form = itemEl.nextElementSibling.querySelector("form");
  form.querySelector('input[name="rating"]:checked').focus();
}

if (PAGE === "orders") {
  async function notifyPaidRazorpayOrder(orderId) {
    try {
      const { data, error } = await notifyOrder(orderId);
      if (error) console.error("Could not send the Razorpay order notification:", error);
      return data?.customerEmailed === true;
    } catch (error) {
      console.error("Could not send the Razorpay order notification:", error);
      return false;
    }
  }

  function showPendingRazorpayOrder(order) {
    const customer = {
      name: order.customerName,
      email: order.userEmail,
      phone: order.customerPhone
    };
    window.showRazorpayPendingDialog({
      orderNumber: order.orderNumber,
      amount: order.total,
      onRetry: () => window.payRazorpay(order.id, customer),
      onPaid: () => notifyPaidRazorpayOrder(order.id),
      onSuccess: () => loadOrders()
    });
  }

  ordersList.addEventListener("click", async event => {
    const payBtn = event.target.closest("[data-pay-razorpay]");
    if (payBtn) {
      const order = myOrdersById.get(payBtn.dataset.payRazorpay);
      if (!order) return;
      payBtn.disabled = true;
      const customer = {
        name: order.customerName,
        email: order.userEmail,
        phone: order.customerPhone
      };
      let paid = false;
      try {
        paid = await window.payRazorpay(order.id, customer);
      } catch (error) {
        console.error("Could not complete Razorpay payment:", error);
      }
      if (paid) {
        const emailSent = await notifyPaidRazorpayOrder(order.id);
        window.showRazorpaySuccessDialog({
          orderNumber: order.orderNumber,
          amount: order.total,
          emailSent
        });
        await loadOrders();
      } else {
        payBtn.disabled = false;
        showPendingRazorpayOrder(order);
      }
      return;
    }
    const rateBtn = event.target.closest("[data-rate]");
    if (rateBtn) {
      if (isInactive()) {
        showToast("Your account is inactive, so you can't write reviews right now.", true);
        return;
      }
      openReviewForm(rateBtn.closest(".order-item"), rateBtn.dataset.rate);
      return;
    }
    if (event.target.closest("[data-close-review]")) {
      event.target.closest(".order-review-row").remove();
      return;
    }
    if (event.target.closest("[data-delete-review]")) {
      const form = event.target.closest("form");
      if (!confirm("Delete your review of this item?")) return;
      try {
        unwrap(await supabase.from("reviews").delete().eq("id", `${form.dataset.product}_${currentUser.uid}`));
        showToast("Your review was deleted");
        loadOrders();
      } catch (error) {
        showToast("Couldn't delete your review. Please try again.", true);
      }
      return;
    }
    if (event.target.closest("[data-copy-upi]")) {
      try {
        await navigator.clipboard.writeText(UPI_ID);
        showToast("UPI ID copied");
      } catch {
        showToast(`UPI ID: ${UPI_ID}`);
      }
      return;
    }
    const cancelBtn = event.target.closest("[data-cancel-order]");
    if (cancelBtn) {
      if (!confirm("Cancel this order?")) return;
      const orderId = cancelBtn.dataset.cancelOrder;
      cancelBtn.disabled = true;
      try {
        unwrap(await supabase.from("orders").update({ status: "cancelled" }).eq("id", orderId));
        showToast("Order cancelled");
        // Cancellation email to the customer and a note to the store. Not blocking.
        notifyOrder(orderId).catch(() => {});
        loadOrders();
      } catch (error) {
        cancelBtn.disabled = false;
        showToast("This order can no longer be cancelled.", true);
        logDbError(error, OperationType.UPDATE, `orders/${orderId}`);
      }
    }
  });

  ordersList.addEventListener("submit", async event => {
    const form = event.target.closest(".order-review-form");
    if (!form) return;
    event.preventDefault();
    if (!form.reportValidity() || !currentUser) return;
    const productId = form.dataset.product;
    const rating = Number.parseInt(new FormData(form).get("rating"), 10);
    const comment = form.elements.comment.value.trim().slice(0, 1000);
    if (!(rating >= 1 && rating <= 5) || comment.length < 3) {
      showToast("Choose a star rating and write a few words.", true);
      return;
    }
    const reviewId = `${productId}_${currentUser.uid}`;
    const userName = displayName().slice(0, 80);
    const submitBtn = form.querySelector('button[type="submit"]');
    submitBtn.disabled = true;
    try {
      if (myReviews.has(productId)) {
        unwrap(await supabase.from("reviews")
          .update({ rating, comment, userName, status: "pending" }).eq("id", reviewId));
      } else {
        const name = productsById.get(productId)?.name || itemNames.get(productId) || "Item";
        unwrap(await supabase.from("reviews").insert({
          id: reviewId,
          productId,
          productName: String(name).slice(0, 80),
          userId: currentUser.uid,
          userName,
          rating,
          comment,
          status: "pending",
          adminReply: ""
        }));
      }
      showToast("Thank you! Your review will appear once the store approves it.");
      loadOrders();
    } catch (error) {
      submitBtn.disabled = false;
      showToast("Couldn't save your review. Please try again.", true);
      console.error("Review save failed:", error);
    }
  });
}
