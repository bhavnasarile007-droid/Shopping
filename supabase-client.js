import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

// Who is a store owner or admin is decided only by Supabase (public.store_owners,
// public.admins and is_admin()). No admin emails are kept in browser code.

export const DEFAULT_SETTINGS = {
  announcementText: "A little sparkle for you — free delivery on every order",
  codEnabled: true,
  freeDeliveryNote: "Free delivery",
  lowStockThreshold: 5,
  supportEmail: "naruto.kuuunnnn@gmail.com"
};

// The categories the shop started with (20261220000000_categories.sql seeds the same rows). Used until the
// real list arrives from the database, and to put back any the default products need when they're seeded.
export const DEFAULT_CATEGORIES = [
  { slug: "Necklaces", name: "Necklaces", description: "", image: "photo-1599643478518-a784e5dc4c8f", sortOrder: 10, visible: true },
  { slug: "Earrings", name: "Earrings", description: "", image: "photo-1535632066927-ab7c9ab60908", sortOrder: 20, visible: true },
  { slug: "Rings", name: "Rings", description: "", image: "photo-1605100804763-247f67b3557e", sortOrder: 30, visible: true },
  { slug: "Bracelets", name: "Bracelets", description: "", image: "photo-1611591437281-460bfbe1220a", sortOrder: 40, visible: true },
  { slug: "Sets", name: "Jewellery sets", description: "", image: "photo-1617038220319-276d3cfab638", sortOrder: 50, visible: true },
  { slug: "Anklets", name: "Anklets", description: "", image: "photo-1630019852942-f89202989a59", sortOrder: 60, visible: true }
];

/** A category's key as stored in products.category and used in links (/?category=Rings). */
export const CATEGORY_SLUG = /^[A-Za-z0-9_-]{1,40}$/;

/** The menu list the storefront remembers between visits, so the header never flashes the wrong categories. */
export const CATEGORY_CACHE_KEY = "ss-categories";

export const DEFAULT_PRODUCTS = [
  {
    id: "kundan-set",
    sku: "JWL-KND-001",
    name: "Floral kundan necklace set",
    category: "Sets",
    price: 899,
    oldPrice: 1799,
    rating: "4.8",
    badge: "Bestseller",
    image: "photo-1617038220319-276d3cfab638",
    stock: 18,
    active: true
  },
  {
    id: "pearl-drops",
    sku: "JWL-PRL-002",
    name: "Pearl drop earrings",
    category: "Earrings",
    price: 249,
    oldPrice: 499,
    rating: "4.7",
    badge: "Just in",
    image: "photo-1535632066927-ab7c9ab60908",
    stock: 24,
    active: true
  },
  {
    id: "dainty-chain",
    sku: "JWL-CHN-003",
    name: "Dainty gold-plated chain",
    category: "Necklaces",
    price: 399,
    oldPrice: 799,
    rating: "4.6",
    badge: "Top rated",
    image: "photo-1599643478518-a784e5dc4c8f",
    stock: 15,
    active: true
  },
  {
    id: "crystal-ring",
    sku: "JWL-RNG-004",
    name: "Classic crystal ring",
    category: "Rings",
    price: 299,
    oldPrice: 599,
    rating: "4.9",
    badge: "Loved",
    image: "photo-1605100804763-247f67b3557e",
    stock: 4,
    active: true
  },
  {
    id: "charm-bracelet",
    sku: "JWL-BRC-005",
    name: "Layered charm bracelet",
    category: "Bracelets",
    price: 349,
    oldPrice: 699,
    rating: "4.5",
    badge: "Great value",
    image: "photo-1611591437281-460bfbe1220a",
    stock: 19,
    active: true
  },
  {
    id: "ruby-choker-set",
    sku: "JWL-RBY-006",
    name: "Festive ruby-tone choker set",
    category: "Sets",
    price: 1199,
    oldPrice: 2399,
    rating: "4.8",
    badge: "New",
    image: "photo-1611652022419-a9419f74343d",
    stock: 3,
    active: true
  },
  {
    id: "gold-hoops",
    sku: "JWL-HPS-007",
    name: "Everyday gold hoops",
    category: "Earrings",
    price: 199,
    oldPrice: 399,
    rating: "4.6",
    badge: "Bestseller",
    image: "photo-1630019852942-f89202989a59",
    stock: 32,
    active: true
  },
  {
    id: "gold-anklet-pair",
    sku: "JWL-ANK-008",
    name: "Minimal gold anklet pair",
    category: "Anklets",
    price: 279,
    oldPrice: 549,
    rating: "4.7",
    badge: "Just in",
    image: "photo-1611652022419-a9419f74343d",
    stock: 11,
    active: true
  }
];

export const OperationType = Object.freeze({
  CREATE: "create",
  UPDATE: "update",
  DELETE: "delete",
  LIST: "list",
  GET: "get",
  WRITE: "write"
});

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error("Supabase is not configured. Fill in supabase-config.js.");
}

// Implicit flow (the default) so email links work even when opened in a different browser or device,
// e.g. a password reset sent by an admin, or a sign-up confirmed on a phone.
export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true }
});

// Remember a password-reset arrival even if it happens before the page subscribes.
let arrivedForPasswordRecovery = /type=recovery/.test(window.location.hash);
supabase.auth.onAuthStateChange(event => {
  if (event === "PASSWORD_RECOVERY") arrivedForPasswordRecovery = true;
});

// ---------- Website availability: admin preview cookie ----------
// While the store is in Coming soon or Maintenance mode, the Netlify edge function (netlify/edge-functions/
// site-availability.js) shows customers the availability page instead of the shop. It lets a request through
// only if this cookie holds a Supabase access token for which the database's is_admin() returns true; the token
// is checked by Supabase on every use, so the cookie can't be faked, and it expires with the token (an hour at
// most). The token is the same one this page already keeps in localStorage. It's only set for administrators
// (setAdminPreviewCookie), kept fresh when Supabase renews the token, and removed on sign-out.

export const ADMIN_PREVIEW_COOKIE = "ss_admin_preview";

function readCookie(name) {
  const match = document.cookie.match(new RegExp(`(?:^|;\\s*)${name}=([^;]*)`));
  return match ? match[1] : "";
}

function writePreviewCookie(session) {
  const token = session?.access_token || "";
  const secondsLeft = Math.floor((session?.expires_at || 0) - Date.now() / 1000);
  if (!/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/.test(token) || secondsLeft < 30) {
    clearAdminPreviewCookie();
    return false;
  }
  const secure = window.location.protocol === "https:" ? "; Secure" : "";
  document.cookie = `${ADMIN_PREVIEW_COOKIE}=${token}; Path=/; Max-Age=${Math.min(secondsLeft, 3600)}; SameSite=Lax${secure}`;
  return true;
}

export function clearAdminPreviewCookie() {
  if (readCookie(ADMIN_PREVIEW_COOKIE)) document.cookie = `${ADMIN_PREVIEW_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax`;
}

/** Lets this administrator see the shop while it's closed to customers. Call only after is_admin() said yes. */
export async function setAdminPreviewCookie() {
  const { data } = await supabase.auth.getSession();
  return writePreviewCookie(data.session);
}

/** True when the visitor is signed in as a store administrator (checked by the database). */
export async function isAdminSession() {
  const { data } = await supabase.auth.getSession();
  if (!data.session) return false;
  const { data: admin, error } = await supabase.rpc("is_admin");
  return !error && admin === true;
}

/**
 * The store's availability right now, from get_site_availability(): { mode: "live" | "coming_soon" | "maintenance",
 * reopensAt, showCountdown, content }. Throws if Supabase doesn't answer within `timeoutMs`.
 */
export async function getSiteAvailability(timeoutMs = 4000) {
  let call = supabase.rpc("get_site_availability");
  if (typeof AbortSignal?.timeout === "function") call = call.abortSignal(AbortSignal.timeout(timeoutMs));
  const data = unwrap(await call);
  if (!data || !["live", "coming_soon", "maintenance"].includes(data.mode)) throw new Error("Unexpected availability answer.");
  return data;
}

supabase.auth.onAuthStateChange((event, session) => {
  if (event === "SIGNED_OUT") clearAdminPreviewCookie();
  else if (event === "TOKEN_REFRESHED" && readCookie(ADMIN_PREVIEW_COOKIE)) writePreviewCookie(session);
});

/** Turns a Supabase `{ data, error }` result into data, or throws a normal Error. */
export function unwrap(result) {
  if (result.error) {
    const err = new Error(result.error.message || "Database request failed.");
    err.code = result.error.code;
    err.details = result.error.details;
    throw err;
  }
  return result.data;
}

const PROVIDER_IDS = { email: "password", google: "google.com", github: "github.com" };

/** Shapes a Supabase user like the user object the rest of the app expects. */
function toAppUser(user) {
  if (!user) return null;
  const meta = user.user_metadata || {};
  const providers = user.app_metadata?.providers || (user.app_metadata?.provider ? [user.app_metadata.provider] : []);
  return {
    uid: user.id,
    email: user.email || "",
    emailVerified: Boolean(user.email_confirmed_at),
    // display_name is the name the customer chose in Settings; Google/GitHub refresh the others at each sign-in.
    displayName: meta.display_name || meta.full_name || meta.name || "",
    photoURL: meta.avatar_url || meta.picture || "",
    providerData: providers.map(p => ({ providerId: PROVIDER_IDS[p] || p }))
  };
}

/**
 * Calls `callback(user | null)` when someone signs in or out (and once on page load).
 * Token refreshes are ignored, so pages don't reload their data every hour.
 */
export function onAuthStateChanged(callback) {
  let lastKey;
  const { data } = supabase.auth.onAuthStateChange((event, session) => {
    if (event === "TOKEN_REFRESHED" || event === "PASSWORD_RECOVERY") return;
    const user = toAppUser(session?.user);
    const key = user ? `${user.uid}|${user.emailVerified}|${user.displayName}` : "signed-out";
    if (key === lastKey) return;
    lastKey = key;
    // Run outside Supabase's auth lock so the callback can make database calls.
    setTimeout(() => callback(user), 0);
  });
  return () => data.subscription.unsubscribe();
}

/** Calls `callback()` when the visitor arrives from a "reset your password" email link. */
export function onPasswordRecovery(callback) {
  let shown = false;
  const show = () => {
    if (shown) return;
    shown = true;
    setTimeout(callback, 0);
  };
  if (arrivedForPasswordRecovery) show();
  supabase.auth.onAuthStateChange(event => {
    if (event === "PASSWORD_RECOVERY") show();
  });
}

export async function getAccessToken() {
  const { data } = await supabase.auth.getSession();
  return data.session?.access_token || null;
}

/** Logs database failures with who was signed in, for debugging. Never throws. */
export async function logDbError(error, operationType, path) {
  const { data } = await supabase.auth.getSession().catch(() => ({ data: {} }));
  const user = data?.session?.user;
  console.error("Database error:", JSON.stringify({
    error: error instanceof Error ? error.message : String(error?.message || error),
    code: error?.code ?? null,
    operationType,
    path,
    authInfo: { userId: user?.id ?? null, email: user?.email ?? null, emailVerified: Boolean(user?.email_confirmed_at) }
  }));
}

export function escapeHtml(value) {
  return String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

export function resolveProductImageUrl(imageValue) {
  const raw = String(imageValue ?? "").trim();
  if (!raw) return "";
  if (/^photo-[a-zA-Z0-9-]+$/.test(raw)) {
    return `https://images.unsplash.com/${raw}?auto=format&fit=crop&w=700&q=80`;
  }
  try {
    const parsed = new URL(raw, window.location.origin);
    if (parsed.protocol === "https:" || parsed.protocol === "http:") {
      return parsed.href;
    }
  } catch {
    return "";
  }
  return "";
}

export function formatInr(amount) {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 0
  }).format(Number(amount) || 0);
}

/** Milliseconds since 1970 for a database timestamp, or 0. */
export function toMillis(value) {
  const ms = value ? Date.parse(value) : NaN;
  return Number.isNaN(ms) ? 0 : ms;
}

export function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  }).format(date);
}

/** The storefront's home page, also when the site lives in a sub-folder (e.g. GitHub Pages). */
function siteUrl() {
  return new URL("./", window.location.href).href.replace(/admin\/?$/, "");
}

/** Sends the visitor to Google, then back to the current page signed in. */
export async function signInWithGoogle() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: window.location.href.split("#")[0], queryParams: { prompt: "select_account" } }
  });
  if (error) throw error;
}

/** Sends the visitor to GitHub, then back to the current page signed in. */
export async function signInWithGithub() {
  const { error } = await supabase.auth.signInWithOAuth({
    provider: "github",
    options: { redirectTo: window.location.href.split("#")[0], scopes: "read:user user:email" }
  });
  if (error) throw error;
}

/** Signs out this browser only. The default ("global") would also end the user's sessions in other tabs and devices. */
export async function logOutUser() {
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw error;
}

/**
 * Calls the "order-notify" Edge Function (order emails and pushes) for one order.
 * A guest can pass this browser's OneSignal subscription ID to get the order's status pushes.
 * A 401 means the login session behind the current token has ended on the server (for example, signed out
 * elsewhere). Then the session is refreshed and the call retried once; if the session cannot be refreshed,
 * this browser is signed out so the page shows it. Returns { data, error, sessionEnded }.
 */
export async function notifyOrder(orderId, guestKey = "", pushSubscriptionId = "") {
  const body = guestKey ? { orderId, guestKey, ...(pushSubscriptionId ? { pushSubscriptionId } : {}) } : { orderId };
  const call = () => supabase.functions.invoke("order-notify", { body });
  let { data, error } = await call();
  if (guestKey) return { data, error, sessionEnded: false };
  if (error?.context?.status !== 401) return { data, error, sessionEnded: false };

  const { error: refreshError } = await supabase.auth.refreshSession();
  if (refreshError) {
    await supabase.auth.signOut({ scope: "local" }).catch(() => {});
    return { data: null, error, sessionEnded: true };
  }
  ({ data, error } = await call());
  return { data, error, sessionEnded: false };
}

// ---------- Web push (OneSignal) ----------
// The OneSignal SDK is loaded by the page's <head> snippet. These helpers wait for it, but give up after a
// few seconds (pages without the snippet, blockers, unsupported browsers), so nothing ever hangs on push.

/** Runs `fn(OneSignal)` once the SDK is ready; resolves to its result, or `fallback` if the SDK never loads. */
function withOneSignal(fn, fallback = null, waitMs = 4000) {
  return new Promise(resolve => {
    const timer = setTimeout(() => resolve(fallback), waitMs);
    window.OneSignalDeferred = window.OneSignalDeferred || [];
    window.OneSignalDeferred.push(async OneSignal => {
      try {
        resolve(await fn(OneSignal));
      } catch (error) {
        console.warn("OneSignal:", error);
        resolve(fallback);
      } finally {
        clearTimeout(timer);
      }
    });
  });
}

const SUBSCRIPTION_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** This browser's OneSignal subscription ID if it gets pushes, otherwise "". */
export function getPushSubscriptionId() {
  return withOneSignal(OneSignal => {
    const sub = OneSignal.User.PushSubscription;
    return sub.optedIn && SUBSCRIPTION_ID.test(sub.id || "") ? sub.id : "";
  }, "");
}

/** Calls `callback(subscriptionId)` when this browser starts getting pushes (or gets a new ID). */
export function onPushSubscribed(callback) {
  withOneSignal(OneSignal => {
    OneSignal.User.PushSubscription.addEventListener("change", event => {
      const { id, optedIn } = event.current || {};
      if (optedIn && SUBSCRIPTION_ID.test(id || "")) callback(id);
    });
  }, null, 30000);
}

/** Shows OneSignal's "get notifications" prompt if this browser supports push and hasn't allowed it yet. */
export function offerPushNotifications() {
  return withOneSignal(async OneSignal => {
    if (!OneSignal.Notifications.isPushSupported() || OneSignal.Notifications.permission) return;
    await OneSignal.Slidedown.promptPush();
  });
}

/**
 * Links this browser's push subscription to the signed-in customer, for their order status pushes.
 * Returns the linked subscription ID, or "" if there was nothing to link.
 */
export async function linkPushToAccount(subscriptionId = "") {
  const id = subscriptionId || await getPushSubscriptionId();
  if (!id) return "";
  const { error } = await supabase.rpc("claim_push_subscription", { p_subscription_id: id });
  if (error) {
    console.warn("Couldn't link push notifications to the account:", error.message);
    return "";
  }
  return id;
}

/** Unlinks a subscription that linkPushToAccount() linked. Call before signing out. */
export async function unlinkPushFromAccount(subscriptionId) {
  if (!subscriptionId) return;
  const { error } = await supabase.rpc("release_push_subscription", { p_subscription_id: subscriptionId });
  if (error) console.warn("Couldn't unlink push notifications:", error.message);
}

// ---------- Input sanitizing and password rules ----------

// Control characters, zero-width / bidi characters and other invisible code points.
const INVISIBLE_CHARS = /[\u0000-\u001F\u007F-\u009F­​-‏‪-‮⁠-⁤﻿]/g;

/** Trims, lower-cases and strips invisible characters from an email. Returns "" if it is not a valid address. */
export function sanitizeEmail(value) {
  const email = String(value ?? "").normalize("NFKC").replace(INVISIBLE_CHARS, "").trim().toLowerCase();
  if (email.length > 254) return "";
  // local@domain.tld — no spaces, quotes, angle brackets or commas; domain labels may not start/end with "-".
  const valid = /^[a-z0-9.!#$%&'*+/=?^_`{|}~-]{1,64}@(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/.test(email);
  if (!valid || email.startsWith(".") || email.includes("..") || email.split("@")[0].endsWith(".")) return "";
  return email;
}

/** Strips markup characters and invisible characters from a display name, collapses spaces, max 80 chars. */
export function sanitizeName(value) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(INVISIBLE_CHARS, "")
    .replace(/[<>"'`\\{}]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 80);
}

/** Promo codes: 4–32 of A–Z, 0–9 and single dashes, starting and ending with a letter or number. */
export const PROMO_CODE_PATTERN = /^[A-Z0-9][A-Z0-9-]{2,30}[A-Z0-9]$/;

/**
 * Upper-cases a typed promo code and removes spaces and invisible characters, as the database does.
 * Returns "" if what is left can't be a promo code, so nothing else is ever sent.
 */
export function sanitizePromoCode(value) {
  const code = String(value ?? "")
    .slice(0, 64)
    .normalize("NFKC")
    .replace(INVISIBLE_CHARS, "")
    .replace(/\s+/g, "")
    .toUpperCase();
  return PROMO_CODE_PATTERN.test(code) && !code.includes("--") ? code : "";
}

/** Collapses spaces and strips invisible characters from free text typed by an admin, max `max` chars. */
export function sanitizeText(value, max) {
  return String(value ?? "")
    .normalize("NFKC")
    .replace(/\s+/g, " ")
    .replace(INVISIBLE_CHARS, "")
    .trim()
    .slice(0, max);
}

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 72; // Supabase (bcrypt) ignores anything past 72 bytes.

/**
 * The rules a new password must meet. Each rule's `test(password, email)` returns true when met.
 * Passwords are never altered: anything not allowed is rejected so the user knows what they typed.
 */
export const PASSWORD_RULES = [
  { id: "length", label: `${PASSWORD_MIN_LENGTH}–${PASSWORD_MAX_LENGTH} characters`,
    test: p => p.length >= PASSWORD_MIN_LENGTH && new TextEncoder().encode(p).length <= PASSWORD_MAX_LENGTH },
  { id: "lower", label: "A lowercase letter (a–z)", test: p => /[a-z]/.test(p) },
  { id: "upper", label: "An uppercase letter (A–Z)", test: p => /[A-Z]/.test(p) },
  { id: "number", label: "A number (0–9)", test: p => /[0-9]/.test(p) },
  { id: "symbol", label: "A symbol (e.g. ! @ # $ %)", test: p => /[^A-Za-z0-9\s]/.test(p) },
  { id: "clean", label: "No spaces or hidden characters",
    test: p => p.length > 0 && !/\s/.test(p) && !new RegExp(INVISIBLE_CHARS.source).test(p) },
  { id: "personal", label: "Doesn't contain your email name",
    test: (p, email) => {
      const local = String(email || "").split("@")[0].toLowerCase();
      return p.length > 0 && (local.length < 3 || !p.toLowerCase().includes(local));
    } }
];

/** Returns `{ ok, results: [{ id, label, met }] }` for a candidate new password. */
export function checkPasswordPolicy(password, email = "") {
  const p = String(password ?? "");
  const results = PASSWORD_RULES.map(rule => ({ id: rule.id, label: rule.label, met: rule.test(p, email) }));
  return { ok: results.every(r => r.met), results };
}

export const TERMS_VERSION = "2026-12-16";

export async function signInWithEmail(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return toAppUser(data.user);
}

/**
 * Creates an email + password account and sends the confirmation email.
 * Returns `{ user, needsConfirmation }`; until the link is clicked there is no session.
 */
export async function createEmailAccount(name, email, password, { termsAccepted = false } = {}) {
  const cleanEmail = sanitizeEmail(email);
  if (!cleanEmail) throw Object.assign(new Error("Invalid email"), { code: "email_address_invalid" });
  if (!termsAccepted) throw Object.assign(new Error("Terms not accepted"), { code: "terms_not_accepted" });
  if (!checkPasswordPolicy(password, cleanEmail).ok) {
    throw Object.assign(new Error("Weak password"), { code: "weak_password" });
  }
  const { data, error } = await supabase.auth.signUp({
    email: cleanEmail,
    password,
    options: {
      data: {
        full_name: sanitizeName(name),
        terms_version: TERMS_VERSION,
        terms_accepted_at: new Date().toISOString()
      },
      emailRedirectTo: siteUrl()
    }
  });
  if (error) throw error;
  // With email confirmation on, Supabase hides "already registered" by returning a user with no identities.
  if (data.user && Array.isArray(data.user.identities) && data.user.identities.length === 0) {
    const err = new Error("User already registered");
    err.code = "user_already_exists";
    throw err;
  }
  return { user: toAppUser(data.user), needsConfirmation: !data.session };
}

export async function resendVerificationEmail(email) {
  const { error } = await supabase.auth.resend({
    type: "signup",
    email,
    options: { emailRedirectTo: siteUrl() }
  });
  if (error) throw error;
}

/** Reloads the signed-in user so a just-confirmed email is recognised. */
export async function refreshCurrentUser() {
  await supabase.auth.refreshSession().catch(() => null);
  const { data, error } = await supabase.auth.getUser();
  if (error) throw error;
  return toAppUser(data.user);
}

/** Emails a password reset link. Works for customers and for admins resetting a customer. */
export async function sendResetEmail(email) {
  const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo: siteUrl() });
  if (error) throw error;
}

/**
 * Changes the signed-in customer's name (never their email). Saved in the account itself, so the
 * next sign-in keeps it, and in their profile, which the store sees.
 */
export async function updateDisplayName(name) {
  const clean = sanitizeName(name);
  if (clean.length < 2) throw Object.assign(new Error("Name too short"), { code: "name_too_short" });
  const { data, error } = await supabase.auth.updateUser({ data: { display_name: clean } });
  if (error) throw error;
  unwrap(await supabase.from("profiles").update({ name: clean }).eq("uid", data.user.id));
  return clean;
}

/** Sets a new password for the signed-in user (after following a reset link). */
export async function updatePassword(password) {
  const { error } = await supabase.auth.updateUser({ password });
  if (error) throw error;
}

/** Turns Supabase Auth errors into plain-language messages. */
export function friendlyAuthError(error) {
  const code = error?.code || "";
  const message = String(error?.message || "");
  const messages = {
    email_address_invalid: "That email address doesn't look right.",
    validation_failed: "Please check your email and password.",
    weak_password: `Choose a stronger password: ${PASSWORD_MIN_LENGTH}+ characters with upper and lowercase letters, a number and a symbol.`,
    terms_not_accepted: "Please read and agree to the Terms & Conditions to create an account.",
    user_already_exists: "An account with this email already exists. Try signing in, or use \"Forgot password?\".",
    email_exists: "An account with this email already exists. Try signing in, or use \"Forgot password?\".",
    invalid_credentials: "Email or password is incorrect.",
    email_not_confirmed: "Please confirm your email first — click the link we sent you, then sign in. Check your spam folder if you can't find it.",
    user_banned: "This account has been disabled. Please contact the store.",
    over_request_rate_limit: "Too many attempts. Please wait a few minutes and try again.",
    over_email_send_rate_limit: "Too many emails sent. Please wait a few minutes and try again.",
    signup_disabled: "New sign-ups are switched off for this store right now.",
    email_provider_disabled: "Email sign-in isn't switched on for this store yet. Please use Google sign-in.",
    provider_disabled: "This sign-in method isn't switched on for this store yet.",
    same_password: "Your new password must be different from your old one."
  };
  if (messages[code]) return messages[code];
  if (/failed to fetch|network/i.test(message)) return "No internet connection. Check your network and try again.";
  return message || "Something went wrong. Please try again.";
}

const MAX_UPLOAD_EDGE = 1600;

const PRODUCT_IMAGE_BUCKET = "product-images";
const PROMOTION_IMAGE_BUCKET = "promotion-images";

/** Shrinks a photo in the browser (max 1600px, JPEG) and uploads it to Supabase Storage. Admin only. */
export function uploadProductImage(file) {
  return uploadImage(file, PRODUCT_IMAGE_BUCKET, "products");
}

/** The same for promotional campaign images (bucket "promotion-images"). Admin only. */
export function uploadPromotionImage(file) {
  return uploadImage(file, PROMOTION_IMAGE_BUCKET, "promotions");
}

async function uploadImage(file, bucket, folder) {
  if (!(await getAccessToken())) throw new Error("Sign in again to upload photos.");
  if (!file || !/^image\/(jpeg|png|webp|gif|heic|heif)$/i.test(file.type)) {
    throw new Error(`"${file?.name || "File"}" is not a photo. Use JPG, PNG or WebP.`);
  }
  const bitmap = await createImageBitmap(file).catch(() => {
    throw new Error(`"${file.name}" could not be read. Try saving it as JPG or PNG first.`);
  });
  const scale = Math.min(1, MAX_UPLOAD_EDGE / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close?.();
  const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/jpeg", 0.86));
  if (!blob) throw new Error("The photo could not be prepared for upload.");

  if (blob.size > 5 * 1024 * 1024) throw new Error("Photos must be smaller than 5 MB.");

  const path = `${folder}/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(bucket).upload(path, blob, {
    contentType: "image/jpeg",
    cacheControl: "31536000",
    upsert: false
  });
  if (error) {
    throw new Error(/row-level security|unauthorized|403/i.test(error.message)
      ? "Only store administrators can upload photos."
      : `Upload failed: ${error.message}`);
  }
  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

/**
 * Makes sure the signed-in user has a profile row, records the sign-in,
 * and reports whether they are a store administrator.
 */
export async function syncUserProfile(user) {
  if (!user) return { profile: null, isAdmin: false };

  const safeName = (user.displayName || user.email?.split("@")[0] || "Customer").trim().slice(0, 80);
  const safePhoto = (user.photoURL || "").trim().slice(0, 500);
  const providers = (user.providerData || [])
    .map(p => p.providerId)
    .filter(id => typeof id === "string" && id.length <= 40)
    .slice(0, 5);

  let profile = unwrap(await supabase.from("profiles").select("*").eq("uid", user.uid).maybeSingle());

  if (!profile) {
    // Normally created by the database when the account is made; this is a fallback.
    const created = await supabase.from("profiles").insert({
      uid: user.uid,
      name: safeName,
      email: (user.email || "").trim().slice(0, 254),
      photoURL: safePhoto,
      role: "customer",
      status: "active",
      providers,
      lastLoginAt: new Date().toISOString()
    }).select("*").maybeSingle();
    profile = created.data || unwrap(await supabase.from("profiles").select("*").eq("uid", user.uid).maybeSingle());
  } else {
    // Record the sign-in so admins can see when a customer was last active.
    const needsSync =
      (safeName && profile.name !== safeName) ||
      (safePhoto && profile.photoURL !== safePhoto) ||
      JSON.stringify(profile.providers || []) !== JSON.stringify(providers) ||
      Date.now() - toMillis(profile.lastLoginAt) > 60 * 60 * 1000;
    if (needsSync) {
      const updated = await supabase.from("profiles").update({
        name: safeName || profile.name,
        photoURL: safePhoto || profile.photoURL,
        providers,
        lastLoginAt: new Date().toISOString()
      }).eq("uid", user.uid).select("*").maybeSingle();
      if (updated.data) profile = updated.data;
    }
  }

  let isAdmin = false;
  if (user.emailVerified) {
    const { data, error } = await supabase.rpc("is_admin");
    isAdmin = !error && data === true;
  }

  return { profile: profile ? { id: profile.uid, ...profile } : null, isAdmin };
}
