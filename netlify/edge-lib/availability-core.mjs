// Website availability at the edge. Runs on Netlify Edge Functions (Deno) for "/" only, i.e. the storefront
// and every shop address (?product=, ?category=, #pages all live on "/"). Privacy, terms, the admin console,
// images, scripts, robots.txt, the sitemap and Google's verification file are never touched.
//
// For each page request:
//   live         -> the shop, unchanged (plus a short-lived "ss_gate=live" cookie so the page needn't check again)
//   maintenance  -> availability.html with HTTP 503 + Retry-After (search engines keep the shop's listing)
//   coming_soon  -> availability.html with HTTP 200 (a real home page: links to the privacy policy and terms,
//                   which Google's OAuth homepage verification needs)
// Store administrators get the shop in every mode. They're recognised only by the "ss_admin_preview" cookie
// holding a Supabase access token that Supabase itself confirms with is_admin(); nothing in the address,
// no password and no client-side flag can open the shop.
//
// The mode is read from Supabase (get_site_availability) and cached for a few seconds per edge instance, so a
// change in the admin console reaches every visitor within about 10 seconds, without a redeploy.
// If Supabase can't be reached: the last answer is used for up to 10 minutes; after that the shop is shown
// ("open", the default, as orders are still refused by the database while the store is closed) or, with
// failMode "closed", the maintenance page.
//
// This file uses only web-standard APIs (fetch, Request, Response, crypto.subtle) so it can be tested in Node.

export const GATE_COOKIE = "ss_gate";
export const ADMIN_COOKIE = "ss_admin_preview";
const MODES = new Set(["live", "coming_soon", "maintenance"]);
const JWT = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/;

const FALLBACK_PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="UTF-8">
<meta name="viewport" content="width=device-width, initial-scale=1.0"><title>ShinningStones — Jewellery</title>
<link rel="stylesheet" href="/availability.css"><!--SS_AVAILABILITY_DATA--></head>
<body><div id="av-root"><div style="max-width:560px;margin:15vh auto;padding:0 24px;text-align:center;font-family:Georgia,serif;color:#282432">
<h1 style="font-weight:400">ShinningStones</h1><p style="font-family:system-ui,sans-serif;line-height:1.6">Our jewellery store is closed for a short while. Please check back soon.</p>
<p style="font-family:system-ui,sans-serif;font-size:14px"><a href="/privacy">Privacy Policy</a> · <a href="/terms">Terms of Service</a></p></div></div>
<script type="module" src="/availability.js"></script></body></html>`;

function readCookie(header, name) {
  for (const part of String(header || "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0 && part.slice(0, i).trim() === name) return part.slice(i + 1).trim();
  }
  return "";
}

function jwtExpiry(token) {
  try {
    const b64 = token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/");
    const json = JSON.parse(atob(b64 + "=".repeat((4 - (b64.length % 4)) % 4)));
    return typeof json.exp === "number" ? json.exp * 1000 : 0;
  } catch {
    return 0;
  }
}

async function sha256(text) {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
}

/** The settings as JSON that is safe inside a <script> element. */
export function scriptJson(value) {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029");
}

/** Seconds a crawler should wait: until the expected reopening (2 minutes to 1 day), else 1 hour. */
export function retryAfterSeconds(state, nowMs) {
  const reopen = Date.parse(state?.reopensAt || "");
  if (Number.isNaN(reopen) || reopen <= nowMs) return 3600;
  return Math.min(86400, Math.max(120, Math.ceil((reopen - nowMs) / 1000)));
}

export function createAvailabilityHandler({
  supabaseUrl,
  supabaseKey,
  fetchImpl = (...args) => fetch(...args),
  now = () => Date.now(),
  cacheMs = 10000,
  staleMs = 10 * 60000,
  adminCacheMs = 60000,
  timeoutMs = 2500,
  failMode = "open",
  pagePath = "/availability.html",
  log = (...args) => console.warn(...args)
}) {
  const base = String(supabaseUrl || "").replace(/\/+$/, "");
  let cached = null;      // { state, at }
  let inflight = null;
  const adminCache = new Map(); // sha256(token) -> { ok, until }
  let page = null;        // { html, at }

  function supabaseHeaders(token) {
    const headers = { apikey: supabaseKey, "Content-Type": "application/json" };
    if (token) headers.Authorization = `Bearer ${token}`;
    else if (String(supabaseKey).startsWith("eyJ")) headers.Authorization = `Bearer ${supabaseKey}`;
    return headers;
  }

  async function callRpc(name, token) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetchImpl(`${base}/rest/v1/rpc/${name}`, {
        method: "POST",
        headers: supabaseHeaders(token),
        body: "{}",
        signal: controller.signal
      });
      if (!res.ok) throw new Error(`${name} answered HTTP ${res.status}`);
      return await res.json();
    } finally {
      clearTimeout(timer);
    }
  }

  async function fetchState() {
    const data = await callRpc("get_site_availability");
    if (!data || !MODES.has(data.mode)) throw new Error("Unexpected answer from get_site_availability");
    return data;
  }

  /** The current availability: { mode, ... }. Never throws. */
  async function getState() {
    const t = now();
    if (cached && t - cached.at < cacheMs) return cached.state;
    if (!inflight) {
      inflight = fetchState()
        .then(state => {
          cached = { state, at: now() };
          return state;
        })
        .catch(error => {
          log("Website availability: Supabase check failed:", error?.message || error);
          if (cached && now() - cached.at < staleMs) return cached.state;
          return failMode === "closed" ? { mode: "maintenance", content: {}, fallback: true } : { mode: "live", fallback: true };
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }

  /** True only if Supabase confirms the token belongs to a store administrator. */
  async function isAdminToken(token) {
    if (!token || token.length > 4096 || !JWT.test(token)) return false;
    const t = now();
    if (jwtExpiry(token) <= t) return false;
    const key = await sha256(token);
    const hit = adminCache.get(key);
    if (hit && hit.until > t) return hit.ok;
    let ok = false;
    try {
      ok = (await callRpc("is_admin", token)) === true;
    } catch (error) {
      log("Website availability: admin check failed:", error?.message || error);
      return false; // not cached: try again on the next request
    }
    if (adminCache.size > 500) adminCache.clear();
    adminCache.set(key, { ok, until: Math.min(t + adminCacheMs, jwtExpiry(token)) });
    return ok;
  }

  async function loadPage(requestUrl) {
    const t = now();
    if (page && t - page.at < 60000) return page.html;
    try {
      const res = await fetchImpl(new URL(pagePath, requestUrl).href, { headers: { Accept: "text/html" } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const html = await res.text();
      if (!html.includes("<!--SS_AVAILABILITY_DATA-->")) throw new Error("placeholder missing");
      page = { html, at: t };
      return html;
    } catch (error) {
      log("Website availability: couldn't load the page, using the built-in one:", error?.message || error);
      return FALLBACK_PAGE;
    }
  }

  function withHeaders(response, extra) {
    const out = new Response(response.body, response);
    for (const [name, value] of Object.entries(extra)) {
      if (name === "Set-Cookie") out.headers.append(name, value);
      else out.headers.set(name, value);
    }
    return out;
  }

  const gateCookie = (value, secure) => `${GATE_COOKIE}=${value}; Path=/; Max-Age=60; SameSite=Lax${secure ? "; Secure" : ""}`;

  return async function handle(request, context) {
    if (request.method !== "GET" && request.method !== "HEAD") return context.next();
    const url = new URL(request.url);
    const secure = url.protocol === "https:";
    const state = await getState();

    if (state.mode === "live") {
      return withHeaders(await context.next(), { "Set-Cookie": gateCookie("live", secure) });
    }

    if (await isAdminToken(readCookie(request.headers.get("cookie"), ADMIN_COOKIE))) {
      return withHeaders(await context.next(), {
        "Cache-Control": "private, no-store",
        "X-Robots-Tag": "noindex",
        "Set-Cookie": gateCookie("preview", secure)
      });
    }

    const publicState = {
      mode: state.mode,
      serverTime: state.serverTime || new Date(now()).toISOString(),
      reopensAt: state.reopensAt || null,
      showCountdown: Boolean(state.showCountdown),
      content: state.content && typeof state.content === "object" ? state.content : {}
    };
    const html = (await loadPage(request.url)).replace(
      "<!--SS_AVAILABILITY_DATA-->",
      `<script id="ss-availability-data" type="application/json">${scriptJson(publicState)}</script>`
    );
    const headers = {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, max-age=0",
      "X-Site-Availability": state.mode
    };
    if (state.mode === "maintenance") headers["Retry-After"] = String(retryAfterSeconds(state, now()));
    return new Response(request.method === "HEAD" ? null : html, {
      status: state.mode === "maintenance" ? 503 : 200,
      headers
    });
  };
}
