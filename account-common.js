// Shared by the shop (app.js) and the account pages (account-pages.js):
// delivery-address checks, the PIN code lookup, the store's UPI details and small display helpers.
import { resolveProductImageUrl } from "./supabase-client.js";

export const ADDRESS_FIELDS = ["name", "phone", "pincode", "address", "city", "state"];

// ---------- UPI payment ----------
// The store's UPI account (from its PhonePe QR code, upi-qr.jpg). The payment happens in the customer's
// UPI app; the store checks it has arrived before confirming the order.
export const UPI_ID = "7666493759-ldae@ibl";
export const UPI_PAYEE = "BHAVNA ANIL SARILE";

/** A upi://pay link that opens the customer's UPI app with the amount and order number filled in. */
export function generateUPILink(amount, orderId) {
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


// ---------- PIN code lookup: shows the detected area under a PIN code box ----------

const pincodeCache = new Map();

/** Looks up a PIN code with India Post. Returns { found, district, state, areas } or null if the lookup failed. */
export async function lookupPincode(pincode, signal) {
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
export function attachPincodeLookup(form) {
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


/** Removes control/invisible characters and markup brackets, collapses spaces, and limits length. */
export function cleanText(value, max) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2060-\u2064\uFEFF<>]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, max);
}

/** Reads and checks a delivery address from a form. Returns { address } or { error }. */
export function readAddressForm(form) {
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


export function fillAddressForm(form, address) {
  for (const field of ADDRESS_FIELDS) {
    form.elements[field].value = field === "phone" ? String(address[field] || "").replace(/^\+91/, "") : address[field] || "";
  }
}


export function productPhotos(product) {
  const list = Array.isArray(product.images) && product.images.length ? product.images : [product.image];
  return list.map(resolveProductImageUrl).filter(Boolean);
}

export function stars(rating) {
  const n = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
  return "★".repeat(n) + "☆".repeat(5 - n);
}
