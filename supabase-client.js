import { createClient } from "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";

// Who is a store owner or admin is decided only by Supabase (public.store_owners,
// public.admins and is_admin()). No admin emails are kept in browser code.

export const DEFAULT_SETTINGS = {
  announcementText: "A little sparkle for you — free delivery on your first jewellery order",
  codEnabled: true,
  freeDeliveryNote: "Free delivery",
  lowStockThreshold: 5,
  supportEmail: "naruto.kuuunnnn@gmail.com"
};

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

const PROVIDER_IDS = { email: "password", google: "google.com" };

/** Shapes a Supabase user like the user object the rest of the app expects. */
function toAppUser(user) {
  if (!user) return null;
  const meta = user.user_metadata || {};
  const providers = user.app_metadata?.providers || (user.app_metadata?.provider ? [user.app_metadata.provider] : []);
  return {
    uid: user.id,
    email: user.email || "",
    emailVerified: Boolean(user.email_confirmed_at),
    displayName: meta.full_name || meta.name || "",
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

export async function logOutUser() {
  const { error } = await supabase.auth.signOut();
  if (error) throw error;
}

export async function signInWithEmail(email, password) {
  const { data, error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw error;
  return toAppUser(data.user);
}

/**
 * Creates an email + password account and sends the confirmation email.
 * Returns `{ user, needsConfirmation }`; until the link is clicked there is no session.
 */
export async function createEmailAccount(name, email, password) {
  const { data, error } = await supabase.auth.signUp({
    email,
    password,
    options: {
      data: { full_name: (name || "").trim().slice(0, 80) },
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
    weak_password: "Choose a password with at least 6 characters.",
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

/** Shrinks a photo in the browser (max 1600px, JPEG) and uploads it to Supabase Storage. Admin only. */
export async function uploadProductImage(file) {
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

  const path = `products/${crypto.randomUUID()}.jpg`;
  const { error } = await supabase.storage.from(PRODUCT_IMAGE_BUCKET).upload(path, blob, {
    contentType: "image/jpeg",
    cacheControl: "31536000",
    upsert: false
  });
  if (error) {
    throw new Error(/row-level security|unauthorized|403/i.test(error.message)
      ? "Only store administrators can upload photos."
      : `Upload failed: ${error.message}`);
  }
  return supabase.storage.from(PRODUCT_IMAGE_BUCKET).getPublicUrl(path).data.publicUrl;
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
