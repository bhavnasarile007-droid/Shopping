// Storefront promotional campaigns: decides which campaign (if any) to show, when, and to whom.
// Loaded by app.js only after the page has finished loading and the browser is idle, so it never slows
// down the first paint. If Supabase is unreachable, nothing is shown and the shop works as usual.
//
// What visitors see is only what get_live_promotions() returns: published campaigns inside their
// schedule. Admin previews (?promo_preview=<id>) go through admin_preview_promotion(), which answers
// administrators only, and are never tracked.
//
// Rules that protect the shopping experience:
//   * Nothing appears over the bag / checkout, the UPI payment screen or the sign-in windows. A campaign
//     that triggers while one of them is open waits until it is closed.
//   * One popup at a time; at most 3 popups per visit, and none within 2 minutes of the previous one.
//     When several campaigns trigger together, the highest priority wins.
//   * Every popup closes with its × button, the Escape key or a click on the backdrop, and focus returns
//     to where the visitor was. Motion follows the visitor's reduced-motion setting.

import { supabase } from "./supabase-client.js";
import { animateOut, normaliseCampaign, renderPromotion } from "./promotion-render.js";

const MEMORY_KEY = "ss:promos:v1";          // localStorage: visitor id, visit count, per-campaign history
const SESSION_KEY = "ss:promos-session:v1"; // sessionStorage: session id, products viewed, what was shown
const OVERLAY_GAP_MS = 2 * 60 * 1000;
const MAX_OVERLAYS_PER_SESSION = 3;
const FETCH_TIMEOUT_MS = 8000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const mobileQuery = window.matchMedia("(max-width: 767px), (hover: none) and (pointer: coarse)");

let host = null;
let campaigns = [];
let memory = null;
let session = null;
let overlay = null;          // { campaign, root, restoreFocus } while a popup / slide-in is showing
let bar = null;              // { campaign, root, hiddenNote }
let banner = null;           // { campaign, root }
let waiting = [];            // campaigns that triggered while the bag / checkout was open
let candidates = [];         // campaigns that triggered in the same moment (highest priority wins)
let flushTimer = 0;
let previewMode = false;
let orderedThisPage = false; // no popups right after a purchase
const shownThisPage = new Set();
const armed = new Set();

// ---------- Visitor memory (no personal data: random ids and counters only) ----------

function readJson(storage, key) {
  try { return JSON.parse(storage.getItem(key) || "null"); } catch { return null; }
}
function writeJson(storage, key, value) {
  try { storage.setItem(key, JSON.stringify(value)); } catch { /* private mode or full storage */ }
}

function loadMemory() {
  const stored = readJson(localStorage, MEMORY_KEY);
  memory = stored && UUID.test(stored.v || "") && typeof stored.c === "object"
    ? stored
    : { v: crypto.randomUUID(), visits: 0, c: {} };
  const storedSession = readJson(sessionStorage, SESSION_KEY);
  if (storedSession && UUID.test(storedSession.s || "")) {
    session = storedSession;
  } else {
    session = { s: crypto.randomUUID(), views: 0, seen: [], overlays: 0, overlayAt: 0 };
    memory.visits = (Number(memory.visits) || 0) + 1;
  }
  // Forget campaigns not seen for 180 days, so the memory stays small.
  const cutoff = Date.now() - 180 * 86400000;
  for (const [id, entry] of Object.entries(memory.c)) {
    if (!entry || (Number(entry.last) || 0) < cutoff) delete memory.c[id];
  }
  saveMemory();
}

function saveMemory() {
  writeJson(localStorage, MEMORY_KEY, memory);
  writeJson(sessionStorage, SESSION_KEY, session);
}

function historyOf(id) {
  if (!memory.c[id]) memory.c[id] = { n: 0, last: 0, dis: false, clk: false };
  return memory.c[id];
}

// ---------- Analytics ----------

function track(campaign, event) {
  if (previewMode || campaign.preview) return;
  supabase.rpc("track_promotion_event", {
    p_campaign_id: campaign.id,
    p_event: event,
    p_visitor_id: memory.v,
    p_session_id: session.s,
    p_device: mobileQuery.matches ? "mobile" : "desktop"
  }).then(({ error }) => {
    if (error) console.debug("Campaign event not recorded:", error.message);
  }, () => {});
}

// ---------- Who, where and how often ----------

function pathMatches(pattern) {
  const here = `${location.pathname}${location.search}${location.hash}`;
  const target = pattern.startsWith("#") ? location.hash
    : pattern.startsWith("?") ? `${location.search}${location.hash}` : here;
  if (!pattern.includes("*")) return target === pattern || target.startsWith(pattern);
  const regex = new RegExp(`^${pattern.split("*").map(part => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}`);
  return regex.test(target);
}

function pageMatches(campaign, kind) {
  const pages = campaign.rules?.pages || {};
  if (kind === "cart") return Boolean(pages.cart);
  if (pages.all) return true;
  if (pages[{ home: "home", collection: "collections", product: "products", info: "info" }[kind]]) return true;
  return Array.isArray(pages.paths) && pages.paths.some(p => typeof p === "string" && p && pathMatches(p));
}

function audienceMatches(campaign, ctx) {
  const a = campaign.rules?.audience || {};
  const returning = (Number(memory.visits) || 0) > 1;
  if (a.visitors === "new" && returning) return false;
  if (a.visitors === "returning" && !returning) return false;
  if (a.account === "signed_in" && !ctx.signedIn) return false;
  if (a.account === "signed_out" && ctx.signedIn) return false;
  if (a.device === "mobile" && !mobileQuery.matches) return false;
  if (a.device === "desktop" && mobileQuery.matches) return false;
  if (a.cart === "has_items" && !(ctx.cartCount > 0)) return false;
  if (a.cart === "empty" && ctx.cartCount > 0) return false;
  return true;
}

function frequencyAllows(campaign) {
  const f = campaign.frequency || {};
  const h = memory.c[campaign.id];
  if (shownThisPage.has(campaign.id)) return false;
  if (!h) return true;
  if (f.hideAfterDismiss !== false && h.dis) return false;
  if (f.hideAfterClick !== false && h.clk) return false;
  if (Number(f.maxImpressions) > 0 && h.n >= Number(f.maxImpressions)) return false;
  if (f.mode === "visitor" && h.n > 0) return false;
  if ((f.mode === "session" || !f.mode) && session.seen.includes(campaign.id)) return false;
  if (f.mode === "interval" && h.last && Date.now() - h.last < (Number(f.intervalHours) || 24) * 3600000) return false;
  return true;
}

function eligible(campaign, ctx, kind = ctx.kind) {
  if (campaign.endsAt && Date.parse(campaign.endsAt) <= Date.now()) return false;
  return frequencyAllows(campaign) && audienceMatches(campaign, ctx) && pageMatches(campaign, kind);
}

function overlayAllowedNow() {
  if (overlay) return false;
  if (session.overlays >= MAX_OVERLAYS_PER_SESSION) return false;
  return !session.overlayAt || Date.now() - session.overlayAt >= OVERLAY_GAP_MS;
}

// ---------- Choosing and showing ----------

/** A campaign's trigger fired. `kind` overrides the page (used for the bag). */
function request(campaign, kind) {
  candidates.push({ campaign, kind });
  clearTimeout(flushTimer);
  flushTimer = setTimeout(flush, 60);
}

function flush() {
  if (orderedThisPage) {
    candidates = [];
    return;
  }
  const ctx = host.getContext();
  const batch = candidates;
  candidates = [];
  const ready = batch
    .filter(({ campaign, kind }) => eligible(campaign, ctx, kind || ctx.kind))
    .sort((a, b) => b.campaign.priority - a.campaign.priority);
  if (!ready.length) return;
  // Bag, checkout, payment and sign-in windows are never covered: wait for them to close.
  const wait = item => {
    if (!waiting.some(w => w.campaign.id === item.campaign.id)) {
      waiting.push({ campaign: item.campaign, kind: item.kind || ctx.kind });
    }
  };
  if (ctx.blocked) {
    ready.forEach(wait);
    return;
  }
  // Product details is a window too: only centered and full-screen popups can show on top of it.
  // Slide-ins meant for it wait until it is closed.
  const choices = ctx.kind === "product"
    ? ready.filter(({ campaign }) => campaign.format === "modal" || campaign.format === "fullscreen")
    : ready;
  if (ctx.kind === "product") ready.filter(item => !choices.includes(item)).forEach(wait);
  if (choices.length && overlayAllowedNow()) showOverlay(choices[0].campaign);
}

/** A storefront window closed: show what was waiting for it. */
function releaseWaiting() {
  if (!waiting.length) return;
  const ctx = host.getContext();
  if (ctx.blocked) return;
  const batch = waiting;
  waiting = [];
  // Each keeps the page it was triggered on, so a campaign meant for product pages still qualifies.
  for (const item of batch) request(item.campaign, item.kind);
}

function preloadImage(url) {
  if (!url) return Promise.resolve();
  return new Promise(resolve => {
    const img = new Image();
    const done = () => resolve();
    img.onload = done;
    img.onerror = done;
    img.src = url;
    setTimeout(done, 2500);
  });
}

function recordShown(campaign, { isOverlay = false } = {}) {
  shownThisPage.add(campaign.id);
  if (previewMode) return;
  const h = historyOf(campaign.id);
  h.n += 1;
  h.last = Date.now();
  if (!session.seen.includes(campaign.id)) session.seen.push(campaign.id);
  if (isOverlay) {
    session.overlays += 1;
    session.overlayAt = Date.now();
  }
  saveMemory();
  track(campaign, "impression");
}

async function showOverlay(campaign) {
  overlay = { campaign, root: null, restoreFocus: document.activeElement };
  await preloadImage(normaliseCampaign(campaign).content.imageUrl);
  if (!previewMode && host.getContext().blocked) {
    // The bag was opened while the image loaded: wait instead.
    overlay = null;
    waiting.push({ campaign, kind: host.getContext().kind });
    return;
  }
  const built = renderPromotion(campaign);
  overlay.root = built.root;
  wire(built, () => hideOverlay());
  document.body.append(built.root);
  if (built.root.tagName === "DIALOG") {
    built.root.addEventListener("cancel", event => {
      event.preventDefault(); // play the exit animation instead of closing at once
      dismiss(campaign);
      hideOverlay();
    });
    // If the browser closes it some other way, tidy up.
    built.root.addEventListener("close", () => {
      if (overlay?.root === built.root) {
        overlay = null;
        built.root.remove();
      }
    });
    built.root.showModal();
    (built.focusTarget || built.root).focus({ preventScroll: true });
  }
  recordShown(campaign, { isOverlay: true });
}

async function hideOverlay() {
  if (!overlay?.root) return;
  const { root, restoreFocus } = overlay;
  overlay = null;
  await animateOut(root, { reducedMotion: reducedMotion.matches });
  if (root.open) root.close();
  root.remove();
  if (restoreFocus && document.contains(restoreFocus) && typeof restoreFocus.focus === "function") {
    restoreFocus.focus({ preventScroll: true });
  }
  if (waiting.length) setTimeout(releaseWaiting, 400);
}

function showBar(campaign) {
  const built = renderPromotion(campaign);
  const position = built.campaign.design.position;
  const note = document.getElementById("topNoteBanner");
  let hiddenNote = null;
  if (position === "top" && note) {
    // Takes the place of the store's announcement line, at least as tall, so the page doesn't jump.
    built.root.style.minHeight = `${note.offsetHeight}px`;
    built.card.style.minHeight = "inherit";
    note.before(built.root);
    note.hidden = true;
    hiddenNote = note;
  } else if (position === "top") {
    document.body.prepend(built.root);
  } else {
    document.body.append(built.root);
    requestAnimationFrame(() => {
      document.body.style.paddingBottom = `${built.root.offsetHeight}px`;
    });
  }
  bar = { campaign, root: built.root, hiddenNote };
  wire(built, () => hideBar());
  recordShown(campaign);
}

async function hideBar() {
  if (!bar) return;
  const { root, hiddenNote } = bar;
  bar = null;
  await animateOut(root, { reducedMotion: reducedMotion.matches });
  root.remove();
  if (hiddenNote) hiddenNote.hidden = false;
  document.body.style.paddingBottom = "";
}

function showBanner(campaign) {
  const slot = document.getElementById("promoBannerSlot");
  if (!slot) return;
  const built = renderPromotion(campaign);
  const img = built.root.querySelector(".promo-media img");
  if (img) img.loading = "lazy";
  slot.append(built.root);
  banner = { campaign, root: built.root };
  wire(built, () => hideBanner());
  // Counted when the visitor actually scrolls it into view.
  const observer = new IntersectionObserver(entries => {
    if (entries.some(e => e.isIntersecting)) {
      observer.disconnect();
      recordShown(campaign);
    }
  }, { threshold: 0.4 });
  observer.observe(built.root);
}

async function hideBanner() {
  if (!banner) return;
  const { root } = banner;
  banner = null;
  await animateOut(root, { reducedMotion: reducedMotion.matches });
  root.remove();
}

function dismiss(campaign) {
  if (previewMode) return;
  historyOf(campaign.id).dis = true;
  saveMemory();
  track(campaign, "dismiss");
}

function engaged(campaign) {
  if (previewMode) return;
  historyOf(campaign.id).clk = true;
  saveMemory();
}

/** Close, copy and button behaviour for one rendered campaign. */
function wire(built, close) {
  const campaign = built.campaign;
  built.root.addEventListener("click", async event => {
    const dismissEl = event.target.closest("[data-promo-dismiss]");
    if (dismissEl) {
      dismiss(campaign);
      close();
      return;
    }

    const copyEl = event.target.closest("[data-promo-copy]");
    if (copyEl) {
      const code = copyEl.dataset.promoCopy;
      let copied = false;
      try {
        await navigator.clipboard.writeText(code);
        copied = true;
      } catch {
        // Clipboard blocked: select the code so the visitor can copy it themselves.
        const codeEl = built.root.querySelector(".promo-coupon-code");
        if (codeEl) window.getSelection()?.selectAllChildren(codeEl);
      }
      copyEl.textContent = copied ? "Copied!" : "Select & copy";
      copyEl.classList.toggle("copied", copied);
      host.rememberCode?.(code);
      track(campaign, "copy");
      engaged(campaign);
      return;
    }

    const action = event.target.closest("[data-promo-action]");
    if (!action) return;
    const dest = action.dataset.promoDest || "";
    track(campaign, action.dataset.promoAction === "primary" ? "click" : "secondary_click");
    if (!dest) {
      // A button without a destination ("Maybe later") closes the campaign like ×.
      event.preventDefault();
      if (action.dataset.promoAction === "secondary") dismiss(campaign);
      else engaged(campaign);
      close();
      return;
    }
    engaged(campaign);
    if (previewMode) {
      event.preventDefault();
      host.showToast?.(`Preview: this button leads to "${dest}".`);
      return;
    }
    if (dest === "apply-coupon") {
      event.preventDefault();
      track(campaign, "apply");
      close();
      if (campaign.coupon?.code) host.applyCoupon(campaign.coupon.code);
      return;
    }
    // Places in the shop open without reloading the page; other addresses load normally.
    if (!event.metaKey && !event.ctrlKey && !event.shiftKey && event.button === 0 && host.navigate(dest)) {
      event.preventDefault();
    }
    close();
  });
  // Slide-ins and bars aren't modal, so Escape is handled here (when focus is inside them).
  if (built.root.tagName !== "DIALOG") {
    built.root.addEventListener("keydown", event => {
      if (event.key === "Escape" && built.closeButtons.length) {
        dismiss(campaign);
        close();
      }
    });
  }
}

// ---------- Triggers ----------

function arm(campaign) {
  if (armed.has(campaign.id)) return;
  armed.add(campaign.id);
  const trigger = campaign.rules?.trigger || {};
  switch (trigger.type) {
    case "load":
      request(campaign);
      break;
    case "delay":
      setTimeout(() => {
        campaign._delayDone = true;
        request(campaign);
      }, (Number(trigger.delaySeconds) || 5) * 1000);
      break;
    case "scroll":
    case "exit":
    case "product_views":
    case "add_to_cart":
      // Handled by the listeners below.
      break;
    default:
      request(campaign);
  }
}

function overlayCampaigns(type) {
  return campaigns.filter(c => c.overlay && c.rules?.trigger?.type === type);
}

let scrollTicking = false;
function onScroll() {
  if (scrollTicking) return;
  scrollTicking = true;
  requestAnimationFrame(() => {
    scrollTicking = false;
    const doc = document.documentElement;
    const scrollable = Math.max(1, doc.scrollHeight - window.innerHeight);
    const percent = Math.min(100, (window.scrollY / scrollable) * 100);
    for (const c of overlayCampaigns("scroll")) {
      if (percent >= (Number(c.rules.trigger.scrollPercent) || 50)) request(c);
    }
  });
}

function onExitIntent(event) {
  // Desktop only: the pointer leaves through the top of the window (towards the tabs / address bar).
  if (mobileQuery.matches || event.relatedTarget || event.clientY > 0) return;
  for (const c of overlayCampaigns("exit")) request(c);
}

/** Things that happen in the shop, sent by app.js. */
export function signal(type, detail = {}) {
  if (!host || previewMode) return;
  if (type === "product_view") {
    session.views = (Number(session.views) || 0) + 1;
    saveMemory();
    for (const c of overlayCampaigns("product_views")) {
      if (session.views >= (Number(c.rules.trigger.productViews) || 1)) request(c);
    }
  } else if (type === "add_to_cart") {
    for (const c of overlayCampaigns("add_to_cart")) request(c);
  } else if (type === "bag_closed") {
    // Shoppers who leave their bag with items in it, never while they are checking out.
    if (detail.hasItems && !detail.ordered) {
      for (const c of campaigns.filter(c => c.overlay && c.rules?.pages?.cart)) request(c, "cart");
    }
    setTimeout(releaseWaiting, 300);
  } else if (type === "route") {
    refreshPageCampaigns();
    // "On load" and finished "after a delay" campaigns get another chance on the new page.
    for (const c of campaigns) {
      const t = c.rules?.trigger?.type;
      if (c.overlay && (t === "load" || (t === "delay" && c._delayDone))) request(c);
    }
  } else if (type === "dialog_closed") {
    setTimeout(releaseWaiting, 300);
  } else if (type === "order_placed" && detail.id && UUID.test(detail.id)) {
    orderedThisPage = true;
    waiting = [];
    supabase.rpc("record_promotion_conversion", {
      p_order_id: detail.id,
      p_visitor_id: memory.v,
      p_guest_key: UUID.test(detail.guestKey || "") ? detail.guestKey : null
    }).then(() => {}, () => {});
  }
}

/** Shows or hides the bar and banner for the page the visitor is on now. */
function refreshPageCampaigns() {
  const ctx = host.getContext();
  const pageKind = ctx.pageKind; // the page under any open window

  if (banner) banner.root.hidden = pageKind !== "home";
  else if (pageKind === "home") {
    const next = campaigns
      .filter(c => c.format === "banner" && eligible(c, ctx, "home"))
      .sort((a, b) => b.priority - a.priority)[0];
    if (next) showBanner(next);
  }

  if (bar) {
    // Kept for the visit and hidden on pages it isn't meant for (until the visitor closes it).
    const show = pageMatches(bar.campaign, pageKind);
    bar.root.hidden = !show;
    if (bar.hiddenNote) bar.hiddenNote.hidden = show;
    if (bar.root.classList.contains("pos-bottom")) document.body.style.paddingBottom = show ? `${bar.root.offsetHeight}px` : "";
  } else {
    const next = campaigns
      .filter(c => c.format === "bar" && eligible(c, ctx, pageKind))
      .sort((a, b) => b.priority - a.priority)[0];
    if (next) showBar(next);
  }
}

// ---------- Start ----------

/** Loads promotions.css the first time there is something to show. */
let stylesReady = null;
function ensureStyles() {
  if (stylesReady) return stylesReady;
  stylesReady = new Promise(resolve => {
    if (document.querySelector('link[data-promo-styles]')) return resolve();
    const link = document.createElement("link");
    link.rel = "stylesheet";
    link.href = new URL("./promotions.css", import.meta.url).href;
    link.dataset.promoStyles = "";
    link.onload = () => resolve();
    link.onerror = () => resolve();
    document.head.append(link);
    setTimeout(resolve, 4000);
  });
  return stylesReady;
}

function withTimeout(promise, ms) {
  return Promise.race([promise, new Promise((_, reject) => setTimeout(() => reject(new Error("timeout")), ms))]);
}

async function startPreview(id) {
  previewMode = true;
  const { data, error } = await withTimeout(supabase.rpc("admin_preview_promotion", { p_id: id }), FETCH_TIMEOUT_MS);
  if (error || !data) {
    host.showToast?.(error?.code === "42501"
      ? "Campaign previews are only visible to signed-in store administrators."
      : "This campaign preview couldn't be loaded.");
    return;
  }
  await ensureStyles();
  const campaign = { ...data, overlay: data.format !== "bar" && data.format !== "banner" };
  if (data.couponProblem) host.showToast?.(data.couponProblem);
  if (campaign.format === "bar") showBar(campaign);
  else if (campaign.format === "banner") {
    showBanner(campaign);
    banner?.root.scrollIntoView({ behavior: "smooth", block: "center" });
  } else showOverlay(campaign);
}

/**
 * Starts campaigns on the storefront. `storeHost` is provided by app.js:
 *   getContext()      -> { kind, pageKind, blocked, signedIn, cartCount }
 *   navigate(dest)    -> true when it opened the destination inside the page
 *   applyCoupon(code) -> puts the code in the bag (checked by the database as usual)
 *   rememberCode(code), showToast(message)
 */
export async function initPromotions(storeHost, { previewId = "" } = {}) {
  host = storeHost;
  loadMemory();
  document.addEventListener("close", event => {
    if (event.target instanceof HTMLDialogElement && !event.target.classList.contains("promo")) signal("dialog_closed");
  }, true);

  if (previewId) {
    if (UUID.test(previewId)) await startPreview(previewId).catch(() => {});
    return;
  }

  let list;
  try {
    const { data, error } = await withTimeout(supabase.rpc("get_live_promotions"), FETCH_TIMEOUT_MS);
    if (error) throw error;
    list = Array.isArray(data) ? data : [];
  } catch (error) {
    console.debug("Campaigns unavailable:", error?.message || error);
    return; // The shop works as usual without them.
  }

  campaigns = list
    .filter(c => c && UUID.test(String(c.id || "")))
    .map(c => ({
      ...c,
      priority: Number(c.priority) || 0,
      overlay: c.format === "modal" || c.format === "fullscreen" || c.format === "slide_in"
    }));
  if (!campaigns.length) return;

  await ensureStyles();
  refreshPageCampaigns();
  for (const c of campaigns) if (c.overlay) arm(c);
  if (overlayCampaigns("scroll").length) window.addEventListener("scroll", onScroll, { passive: true });
  if (overlayCampaigns("exit").length) document.documentElement.addEventListener("mouseout", onExitIntent);
}
