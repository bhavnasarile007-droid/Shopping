// The page customers see while the store is in Coming soon or Maintenance mode.
// On Netlify the edge function serves it in place of the shop (with the current settings already in the page,
// so nothing flashes); elsewhere the shop sends visitors to /availability.html. Either way this script:
//   * draws the page from get_site_availability() (only the public fields; see the site_availability migration),
//   * checks again every minute and when the countdown ends, and returns visitors to the shop once it's live,
//   * saves newsletter sign-ups through subscribe_newsletter(),
//   * keeps sign-in and password-reset links working, and lets store administrators through to the shop.
// It deliberately loads no campaigns, popups or tracking.
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "./supabase-config.js";
import { MODES, renderAvailability } from "./availability-render.js";

const root = document.getElementById("av-root");
const POLL_MS = 60000;
const RETURN_KEY = "ss:availability-return"; // the shop address a visitor was sent here from
const HOME_AT_KEY = "ss:availability-home-at"; // when we last sent the visitor back to the shop
let shown = "";
let view = null;

function storage(fn, fallback = null) {
  try { return fn(window.sessionStorage); } catch { return fallback; }
}

/** The settings the edge function put in the page, if it did. */
function injectedState() {
  const node = document.getElementById("ss-availability-data");
  if (!node) return null;
  try {
    const data = JSON.parse(node.textContent);
    return data && typeof data.mode === "string" ? data : null;
  } catch {
    return null;
  }
}

async function rpc(name, body = {}, timeoutMs = 6000) {
  const headers = { apikey: SUPABASE_ANON_KEY, "Content-Type": "application/json" };
  if (SUPABASE_ANON_KEY.startsWith("eyJ")) headers.Authorization = `Bearer ${SUPABASE_ANON_KEY}`; // legacy JWT keys
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
    signal: typeof AbortSignal.timeout === "function" ? AbortSignal.timeout(timeoutMs) : undefined
  });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { /* not JSON */ }
  if (!res.ok) throw new Error(data?.message || "Something went wrong. Please try again.");
  return data;
}

/** Back to the shop, at most once every 20 seconds so a stale answer somewhere can never cause a reload loop. */
function goToShop() {
  const last = Number(storage(s => s.getItem(HOME_AT_KEY), 0)) || 0;
  const wait = last + 20000 - Date.now();
  if (wait > 0) {
    setTimeout(goToShop, wait);
    return;
  }
  storage(s => s.setItem(HOME_AT_KEY, String(Date.now())));
  if (window.location.pathname !== "/availability.html") {
    window.location.reload();
    return;
  }
  const saved = storage(s => s.getItem(RETURN_KEY), "") || "";
  storage(s => s.removeItem(RETURN_KEY));
  let target = "/";
  try {
    const url = new URL(saved, window.location.origin);
    if (url.origin === window.location.origin && url.pathname !== "/availability.html") target = url.pathname + url.search + url.hash;
  } catch { /* keep "/" */ }
  window.location.replace(target);
}

function show(data) {
  if (data.mode === "live") {
    goToShop();
    return;
  }
  const key = JSON.stringify([data.mode, data.reopensAt, data.showCountdown, data.content]);
  if (key === shown) return;
  shown = key;
  view?.destroy();
  view = renderAvailability(root, data, {
    onSubscribe: email => rpc("subscribe_newsletter", { p_email: email }),
    onCountdownEnd: () => setTimeout(refresh, 1500)
  });
  const words = MODES[data.mode] || MODES.maintenance;
  document.title = `ShinningStones — ${words.label}`;
  const bg = data.content?.backgroundColor;
  if (/^#[0-9a-f]{6}$/i.test(bg || "")) document.querySelector('meta[name="theme-color"]')?.setAttribute("content", bg);
}

async function refresh() {
  try {
    show(await rpc("get_site_availability"));
  } catch (error) {
    // Supabase didn't answer: keep showing what we have, and try again at the next check.
    console.warn("Couldn't check the store's availability:", error?.message || error);
  }
}

// ---------- Signed-in visitors: sign-in links, password resets and administrators ----------

function showAdminBar(mode) {
  if (document.querySelector(".av-admin-bar")) return;
  const bar = document.createElement("div");
  bar.className = "av-admin-bar";
  bar.setAttribute("role", "region");
  bar.setAttribute("aria-label", "Administrator tools");
  const note = document.createElement("span");
  note.textContent = `You're a store administrator. Customers see this ${(MODES[mode] || MODES.maintenance).label.toLowerCase()} page.`;
  const shop = document.createElement("a");
  shop.href = "/";
  shop.textContent = "Preview the shop";
  const admin = document.createElement("a");
  admin.href = "/admin.html#availability";
  admin.textContent = "Admin console";
  bar.append(note, shop, admin);
  document.body.append(bar);
}

function showPasswordDialog(client) {
  const dialog = document.createElement("dialog");
  dialog.className = "av-dialog";
  dialog.innerHTML = `
    <form method="dialog">
      <h2>Choose a new password</h2>
      <p>You followed a password reset link. Our store is closed for a short while, but you can set your new password now.</p>
      <label for="avNewPassword" class="av-subscribe-label">New password</label>
      <input id="avNewPassword" type="password" autocomplete="new-password" maxlength="72" required>
      <ul class="av-rules"></ul>
      <p class="av-subscribe-status" role="status" aria-live="polite"></p>
      <div class="av-dialog-actions">
        <button value="cancel" type="submit" formnovalidate>Later</button>
        <button value="save" type="submit">Save password</button>
      </div>
    </form>`;
  document.body.append(dialog);
  const input = dialog.querySelector("input");
  const rules = dialog.querySelector(".av-rules");
  const status = dialog.querySelector(".av-subscribe-status");
  const renderRules = () => {
    rules.replaceChildren(...client.checkPasswordPolicy(input.value).results.map(r => {
      const li = document.createElement("li");
      li.textContent = r.label;
      li.className = r.met ? "met" : "";
      return li;
    }));
  };
  input.addEventListener("input", renderRules);
  renderRules();
  dialog.querySelector("form").addEventListener("submit", async event => {
    if (event.submitter?.value !== "save") return;
    event.preventDefault();
    if (!client.checkPasswordPolicy(input.value).ok) {
      status.textContent = "Your password doesn't meet all the rules yet.";
      return;
    }
    try {
      await client.updatePassword(input.value);
      status.textContent = "Your password has been changed.";
      setTimeout(() => dialog.close(), 1200);
    } catch (error) {
      status.textContent = client.friendlyAuthError(error);
    }
  });
  dialog.showModal();
}

async function handleSignedInVisitor() {
  let hasSession = false;
  try {
    hasSession = Object.keys(window.localStorage).some(key => /^sb-.+-auth-token$/.test(key));
  } catch { /* storage blocked */ }
  const authInUrl = /(?:access_token|type=recovery|error_description)=/.test(window.location.hash);
  if (!hasSession && !authInUrl) return;
  // Loading the Supabase client finishes any sign-in or confirmation link in the address (detectSessionInUrl).
  const client = await import("./supabase-client.js");
  client.onPasswordRecovery(() => showPasswordDialog(client));
  if (await client.isAdminSession().catch(() => false)) {
    await client.setAdminPreviewCookie();
    showAdminBar(injectedState()?.mode || JSON.parse(shown || "[]")[0]);
  }
}

// ---------- Start ----------

const initial = injectedState();
if (initial) {
  show(initial);
} else {
  try {
    show(await rpc("get_site_availability"));
  } catch {
    // Can't reach Supabase and nothing was put in the page: show a general "closed for a moment" page
    // rather than sending the visitor back to a shop that may be closed.
    show({ mode: "maintenance", content: {} });
  }
}
setInterval(refresh, POLL_MS);
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") refresh();
});
handleSignedInVisitor().catch(error => console.warn("Sign-in check failed:", error?.message || error));
