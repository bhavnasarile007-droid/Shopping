const SUPABASE_URL = "https://zpcjudbztnspdtpsebfk.supabase.co";
const SUPABASE_ANON_KEY = "sb_publishable_P_zvTwb7QXZmVMsYwfke-g_5mbM0yoj";

let paymentLoader;
let paymentLoaderTimer;
let paymentButtonStates = [];
let resultDialog;
let resultDialogReturnFocus;

function hideRazorpayLoader() {
  clearTimeout(paymentLoaderTimer);
  paymentLoaderTimer = undefined;
  paymentLoader?.remove();
  paymentLoader = null;
  for (const [button, wasDisabled] of paymentButtonStates) {
    if (button.isConnected) button.disabled = wasDisabled;
  }
  paymentButtonStates = [];
}

function showRazorpayLoader(message = "Opening secure payment…") {
  if (!paymentLoader) {
    paymentButtonStates = Array.from(document.querySelectorAll("#placeOrderButton, [data-pay-razorpay]"))
      .map(button => [button, button.disabled]);
    for (const [button] of paymentButtonStates) button.disabled = true;

    paymentLoader = document.createElement("div");
    paymentLoader.className = "razorpay-opening-loader";
    paymentLoader.setAttribute("role", "status");
    paymentLoader.setAttribute("aria-live", "polite");
    paymentLoader.setAttribute("aria-busy", "true");
    paymentLoader.innerHTML = `
      <span class="razorpay-opening-spinner" aria-hidden="true"></span>
      <strong>Opening secure payment…</strong>
      <small>Please wait — do not press back or refresh.</small>`;
    document.body.append(paymentLoader);
  }
  paymentLoader.querySelector("strong").textContent = message;
  clearTimeout(paymentLoaderTimer);
  paymentLoaderTimer = setTimeout(hideRazorpayLoader, 15000);
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, char => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
  })[char]);
}

function getResultDialog() {
  if (resultDialog) return resultDialog;
  resultDialog = document.createElement("dialog");
  resultDialog.className = "account-dialog razorpay-result-dialog";
  resultDialog.setAttribute("aria-labelledby", "razorpayResultTitle");
  resultDialog.addEventListener("keydown", event => {
    if (event.key === "Escape" && resultDialog.open) {
      event.preventDefault();
      resultDialog.close();
    }
  });
  resultDialog.addEventListener("close", () => {
    if (resultDialog.open) return;
    const target = resultDialogReturnFocus;
    resultDialogReturnFocus = null;
    if (target?.isConnected && target !== document.body && target !== document.documentElement
      && !resultDialog.contains(target) && !target.disabled && target.getClientRects().length) {
      target.focus();
      return;
    }
    const fallback = document.getElementById("cartButton")
      || document.querySelector("[data-account-page] main h1");
    if (fallback) {
      if (!fallback.hasAttribute("tabindex")) fallback.setAttribute("tabindex", "-1");
      fallback.focus();
    }
  });
  document.body.append(resultDialog);
  return resultDialog;
}

function showResultDialog(content) {
  const dialog = getResultDialog();
  resultDialogReturnFocus = document.activeElement;
  dialog.innerHTML = content;
  if (!dialog.open) dialog.showModal();
  return dialog;
}

function showRazorpaySuccessDialog({ orderNumber, amount, emailSent = false } = {}) {
  const dialog = showResultDialog(`
    <div class="account-content razorpay-result-content">
      <div class="razorpay-success-tick" aria-hidden="true">✓</div>
      <h2 id="razorpayResultTitle">Payment successful!</h2>
      <p class="razorpay-result-detail">Order number <strong>${escapeHtml(orderNumber ?? "")}</strong></p>
      <p class="razorpay-result-detail">Amount paid <strong>₹${Number(amount || 0).toLocaleString("en-IN")}</strong></p>
      <p class="razorpay-result-message">${emailSent
        ? "We've emailed your order details. You can track it in My Orders."
        : "You can track it in My Orders."}</p>
      <div class="razorpay-result-actions">
        <a class="primary-btn" href="/orders" aria-label="View my orders">View my orders</a>
        <button class="secondary-btn" type="button" data-razorpay-close aria-label="Continue shopping">Continue shopping</button>
      </div>
    </div>`);
  dialog.querySelector("[data-razorpay-close]").addEventListener("click", () => {
    dialog.close();
  });
}

function showRazorpayPendingDialog({ orderNumber, amount, onRetry, onPaid, onSuccess } = {}) {
  const dialog = showResultDialog(`
    <div class="account-content razorpay-result-content">
      <h2 id="razorpayResultTitle">Payment not completed</h2>
      <p class="razorpay-result-detail">Order number <strong>${escapeHtml(orderNumber ?? "")}</strong></p>
      <p class="razorpay-result-message">Your order is saved as payment pending. No money was taken. You can pay anytime from My Orders.</p>
      <div class="razorpay-result-actions">
        <button class="primary-btn" type="button" data-razorpay-retry aria-label="Pay now" ${typeof onRetry === "function" ? "" : "disabled"}>Pay now</button>
        <button class="secondary-btn" type="button" data-razorpay-close aria-label="Later">Later</button>
      </div>
    </div>`);

  dialog.querySelector("[data-razorpay-close]").addEventListener("click", () => dialog.close());
  dialog.querySelector("[data-razorpay-retry]").addEventListener("click", async event => {
    event.currentTarget.disabled = true;
    dialog.close();
    let paid = false;
    try {
      paid = await onRetry();
    } catch (error) {
      console.error("Could not retry Razorpay payment:", error);
    }
    if (!paid) {
      showRazorpayPendingDialog({ orderNumber, amount, onRetry, onPaid, onSuccess });
      return;
    }

    let emailSent = false;
    try {
      emailSent = await onPaid?.() === true;
    } catch (error) {
      console.error("Could not send the Razorpay order notification:", error);
    }
    showRazorpaySuccessDialog({ orderNumber, amount, emailSent });
    try {
      await onSuccess?.();
    } catch (error) {
      console.error("Could not refresh orders after Razorpay payment:", error);
    }
  });
}

async function payRazorpay(orderRowId, customer) {
  showRazorpayLoader();
  try {
    return await new Promise(resolve => {
      let completed = false;
      let opened = false;
      const controller = new AbortController();
      const startupTimer = setTimeout(() => {
        if (!opened) {
          controller.abort();
          finish(false);
        }
      }, 15000);
      const finish = paid => {
        if (completed) return;
        completed = true;
        clearTimeout(startupTimer);
        hideRazorpayLoader();
        resolve(paid);
      };
      void (async () => {
        try {
          if (typeof window.Razorpay !== "function") {
            throw new Error("Razorpay checkout could not be loaded.");
          }
          const res = await fetch(`${SUPABASE_URL}/functions/v1/create-razorpay-order`, {
            method: "POST",
            headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
            body: JSON.stringify({ orderId: orderRowId }),
            signal: controller.signal,
          });
          if (!res.ok) throw new Error(`Razorpay order request failed (${res.status}).`);
          const { orderId, amount, keyId, error } = await res.json();
          if (completed) return;
          if (error) throw new Error(error);

          let verifying = false;
          const rzp = new window.Razorpay({
            key: keyId,
            amount,
            currency: "INR",
            name: "Sternes Store",
            order_id: orderId,
            prefill: { name: customer.name, email: customer.email, contact: customer.phone },
            theme: { color: "#0f2a24" },
            modal: { ondismiss: () => { if (!verifying) finish(false); } },
            handler: async response => {
              verifying = true;
              showRazorpayLoader("Confirming your payment…");
              try {
                const verification = await fetch(`${SUPABASE_URL}/functions/v1/verify-razorpay-payment`, {
                  method: "POST",
                  headers: { "Content-Type": "application/json", apikey: SUPABASE_ANON_KEY },
                  body: JSON.stringify(response),
                });
                if (!verification.ok) throw new Error(`Payment verification failed (${verification.status}).`);
                const { valid } = await verification.json();
                finish(valid === true);
              } catch (error) {
                console.error("Could not verify Razorpay payment:", error);
                finish(false);
              }
            },
          });
          rzp.open();
          opened = true;
          clearTimeout(startupTimer);
        } catch (error) {
          if (!completed) console.error("Could not start Razorpay payment:", error);
          finish(false);
        }
      })();
    });
  } finally {
    hideRazorpayLoader();
  }
}

window.payRazorpay = payRazorpay;
window.showRazorpayLoader = showRazorpayLoader;
window.hideRazorpayLoader = hideRazorpayLoader;
window.showRazorpaySuccessDialog = showRazorpaySuccessDialog;
window.showRazorpayPendingDialog = showRazorpayPendingDialog;
