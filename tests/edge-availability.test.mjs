// Tests for the website-availability edge function (netlify/edge-lib/availability-core.mjs), with a fake
// Supabase and a fake Netlify context. Run with: npm run test:edge
import { createAvailabilityHandler, retryAfterSeconds, scriptJson } from "../netlify/edge-lib/availability-core.mjs";

let pass = 0, fail = 0;
async function test(name, fn) {
  try {
    await fn();
    pass++;
    console.log("  ok    ", name);
  } catch (e) {
    fail++;
    console.log("  FAIL  ", name, "->", e.message);
  }
}
function assert(cond, message) {
  if (!cond) throw new Error(message);
}

const SITE = "https://shop.example";
const SUPA = "https://proj.supabase.co";
const PAGE = `<!DOCTYPE html><html><head><title>t</title><!--SS_AVAILABILITY_DATA--></head><body><div id="av-root"></div><a href="/privacy">Privacy</a></body></html>`;

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64url");
}
function token(expInSeconds, sub = "admin") {
  return `${b64url({ alg: "HS256" })}.${b64url({ sub, exp: Math.floor(Date.parse("2026-12-18T10:00:00Z") / 1000) + expInSeconds })}.sig`;
}
const ADMIN_TOKEN = token(3600, "admin");
const CUSTOMER_TOKEN = token(3600, "customer");

/** A fake world: the Supabase answer, which tokens are admins, and a call log. */
function world({ state = { mode: "live" }, page = PAGE, failSupabase = false, failPage = false, opts = {} } = {}) {
  const calls = { state: 0, isAdmin: 0, page: 0, next: 0 };
  let clock = Date.parse("2026-12-18T10:00:00Z");
  const w = {
    state,
    failSupabase,
    calls,
    tick(ms) { clock += ms; },
    handler: null
  };
  const fetchImpl = async (url, init = {}) => {
    const u = String(url);
    if (u === `${SUPA}/rest/v1/rpc/get_site_availability`) {
      calls.state++;
      if (w.failSupabase) throw new Error("network down");
      return Response.json(w.state);
    }
    if (u === `${SUPA}/rest/v1/rpc/is_admin`) {
      calls.isAdmin++;
      if (w.failSupabase) throw new Error("network down");
      const auth = init.headers?.Authorization || "";
      if (auth === `Bearer ${ADMIN_TOKEN}`) return Response.json(true);
      if (auth === `Bearer ${CUSTOMER_TOKEN}`) return Response.json(false);
      return new Response('{"message":"JWT invalid"}', { status: 401 });
    }
    if (u === `${SITE}/availability.html`) {
      calls.page++;
      if (failPage) return new Response("nope", { status: 404 });
      return new Response(page, { headers: { "Content-Type": "text/html" } });
    }
    throw new Error(`unexpected fetch ${u}`);
  };
  w.handler = createAvailabilityHandler({
    supabaseUrl: SUPA, supabaseKey: "sb_publishable_test", fetchImpl, now: () => clock, log: () => {}, ...opts
  });
  w.request = async (path = "/", { method = "GET", cookie = "" } = {}) => {
    const headers = new Headers();
    if (cookie) headers.set("cookie", cookie);
    const context = {
      next: async () => {
        calls.next++;
        return new Response("<html>THE SHOP</html>", { headers: { "Content-Type": "text/html", "Cache-Control": "public, max-age=0, must-revalidate" } });
      }
    };
    return w.handler(new Request(`${SITE}${path}`, { method, headers }), context);
  };
  return w;
}

const maintenance = {
  mode: "maintenance",
  serverTime: "2026-12-18T10:00:00Z",
  reopensAt: "2026-12-18T12:00:00Z",
  showCountdown: true,
  content: { headline: "</script><script>alert(1)</script>", message: "Back soon" }
};

console.log("Live mode");
await test("live: the shop is served unchanged, with the gate cookie", async () => {
  const w = world();
  const res = await w.request("/?product=pearl-drops");
  assert(res.status === 200, `status ${res.status}`);
  assert((await res.text()).includes("THE SHOP"), "shop body");
  assert(/ss_gate=live/.test(res.headers.get("set-cookie") || ""), "gate cookie");
  assert(/Secure/.test(res.headers.get("set-cookie")), "secure cookie on https");
});
await test("live: POST requests are passed straight through", async () => {
  const w = world({ state: maintenance });
  const res = await w.request("/", { method: "POST" });
  assert((await res.text()).includes("THE SHOP") && w.calls.state === 0, "not checked");
});

console.log("\nMaintenance mode");
await test("maintenance: 503 + Retry-After until the reopening, no caching", async () => {
  const w = world({ state: maintenance });
  const res = await w.request("/");
  assert(res.status === 503, `status ${res.status}`);
  assert(res.headers.get("retry-after") === "7200", `retry-after ${res.headers.get("retry-after")}`);
  assert(/no-store/.test(res.headers.get("cache-control")), "no-store");
  assert(res.headers.get("content-type").startsWith("text/html"), "html");
  assert(w.calls.next === 0, "shop not served");
});
await test("maintenance: direct product and collection addresses get the page too", async () => {
  const w = world({ state: maintenance });
  for (const path of ["/?product=kundan-set", "/?category=Rings", "/index.html", "/index"]) {
    const res = await w.request(path);
    assert(res.status === 503, `${path}: ${res.status}`);
  }
  assert(w.calls.next === 0, "shop never served");
});
await test("maintenance: settings are embedded safely (no </script> breakout)", async () => {
  const w = world({ state: maintenance });
  const html = await (await w.request("/")).text();
  assert(html.includes('<script id="ss-availability-data" type="application/json">'), "data script");
  assert(!html.includes("</script><script>alert"), "breakout");
  const json = html.match(/application\/json">(.*?)<\/script>/)[1];
  const data = JSON.parse(json);
  assert(data.mode === "maintenance" && data.content.headline.startsWith("</script>"), "round trip");
  assert(html.includes('href="/privacy"'), "legal link kept");
});
await test("maintenance: HEAD gets the status and headers without a body", async () => {
  const w = world({ state: maintenance });
  const res = await w.request("/", { method: "HEAD" });
  assert(res.status === 503 && res.headers.get("retry-after") && (await res.text()) === "", "head");
});
await test("maintenance without a reopening time: Retry-After 1 hour", async () => {
  const w = world({ state: { ...maintenance, reopensAt: null } });
  assert((await w.request("/")).headers.get("retry-after") === "3600", "3600");
});

console.log("\nComing soon mode");
await test("coming soon: 200 landing page (homepage stays valid for Google), no Retry-After", async () => {
  const w = world({ state: { ...maintenance, mode: "coming_soon" } });
  const res = await w.request("/");
  assert(res.status === 200 && !res.headers.get("retry-after"), `status ${res.status}`);
  assert(/no-store/.test(res.headers.get("cache-control")), "no-store");
  assert((await res.text()).includes('"mode":"coming_soon"'), "mode embedded");
});

console.log("\nAdministrator preview");
await test("admin cookie confirmed by Supabase: the real shop, private + noindex", async () => {
  const w = world({ state: maintenance });
  const res = await w.request("/", { cookie: `foo=1; ss_admin_preview=${ADMIN_TOKEN}` });
  assert(res.status === 200 && (await res.text()).includes("THE SHOP"), `status ${res.status}`);
  assert(/private/.test(res.headers.get("cache-control")) && res.headers.get("x-robots-tag") === "noindex", "headers");
  assert(/ss_gate=preview/.test(res.headers.get("set-cookie")), "preview gate cookie");
});
await test("admin check is cached for a minute", async () => {
  const w = world({ state: maintenance });
  await w.request("/", { cookie: `ss_admin_preview=${ADMIN_TOKEN}` });
  await w.request("/", { cookie: `ss_admin_preview=${ADMIN_TOKEN}` });
  assert(w.calls.isAdmin === 1, `calls ${w.calls.isAdmin}`);
  w.tick(61000);
  await w.request("/", { cookie: `ss_admin_preview=${ADMIN_TOKEN}` });
  assert(w.calls.isAdmin === 2, `calls after expiry ${w.calls.isAdmin}`);
});
await test("customer's own token in the cookie: still the maintenance page", async () => {
  const w = world({ state: maintenance });
  const res = await w.request("/", { cookie: `ss_admin_preview=${CUSTOMER_TOKEN}` });
  assert(res.status === 503 && w.calls.next === 0, `status ${res.status}`);
});
await test("forged token (bad signature) is refused by Supabase", async () => {
  const w = world({ state: maintenance });
  const forged = ADMIN_TOKEN.replace(/sig$/, "forged");
  const res = await w.request("/", { cookie: `ss_admin_preview=${forged}` });
  assert(res.status === 503 && w.calls.isAdmin === 1, `status ${res.status}`);
});
await test("expired token: refused without asking Supabase", async () => {
  const w = world({ state: maintenance });
  const res = await w.request("/", { cookie: `ss_admin_preview=${token(-10)}` });
  assert(res.status === 503 && w.calls.isAdmin === 0, `status ${res.status}, calls ${w.calls.isAdmin}`);
});
await test("junk cookie values, ?admin=1 and ss_gate=live cookies don't open the shop", async () => {
  const w = world({ state: maintenance });
  for (const [path, cookie] of [["/", "ss_admin_preview=true"], ["/", "ss_admin_preview=admin"], ["/?admin=1&preview=1", ""], ["/", "ss_gate=live"], ["/", "ss_gate=preview"]]) {
    const res = await w.request(path, { cookie });
    assert(res.status === 503, `${path} ${cookie}: ${res.status}`);
  }
  assert(w.calls.isAdmin === 0 && w.calls.next === 0, "never reached the shop");
});
await test("admin check fails (Supabase down): treated as not admin, not cached", async () => {
  const w = world({ state: maintenance });
  await w.request("/"); // cache the state first
  w.failSupabase = true;
  const res = await w.request("/", { cookie: `ss_admin_preview=${ADMIN_TOKEN}` });
  assert(res.status === 503, `status ${res.status}`);
  w.failSupabase = false;
  const again = await w.request("/", { cookie: `ss_admin_preview=${ADMIN_TOKEN}` });
  assert(again.status === 200, "retried and allowed");
});

console.log("\nCaching and propagation");
await test("the mode is cached for 10 s, then read again (changes reach visitors quickly)", async () => {
  const w = world({ state: { mode: "live" } });
  await w.request("/");
  w.state = maintenance;
  assert((await w.request("/")).status === 200, "still cached live");
  assert(w.calls.state === 1, "one call");
  w.tick(10001);
  assert((await w.request("/")).status === 503, "now maintenance");
  w.state = { mode: "live" };
  w.tick(10001);
  assert((await w.request("/")).status === 200, "live again");
});
await test("concurrent requests share one Supabase call", async () => {
  const w = world({ state: maintenance });
  await Promise.all(Array.from({ length: 20 }, () => w.request("/")));
  assert(w.calls.state === 1, `calls ${w.calls.state}`);
});
await test("the page file is fetched once a minute at most", async () => {
  const w = world({ state: maintenance });
  await w.request("/"); await w.request("/");
  assert(w.calls.page === 1, `page calls ${w.calls.page}`);
});

console.log("\nSupabase unavailable");
await test("Supabase down: the last answer is used for up to 10 minutes", async () => {
  const w = world({ state: maintenance });
  await w.request("/");
  w.failSupabase = true;
  w.tick(5 * 60000);
  assert((await w.request("/")).status === 503, "stale maintenance used");
});
await test("Supabase down for longer (default 'open'): the shop is served", async () => {
  const w = world({ state: maintenance });
  await w.request("/");
  w.failSupabase = true;
  w.tick(11 * 60000);
  const res = await w.request("/");
  assert(res.status === 200 && (await res.text()).includes("THE SHOP"), `status ${res.status}`);
});
await test("Supabase down with failMode 'closed': the maintenance page", async () => {
  const w = world({ failSupabase: true, opts: { failMode: "closed" } });
  const res = await w.request("/");
  assert(res.status === 503 && res.headers.get("retry-after") === "3600", `status ${res.status}`);
});
await test("Supabase answers nonsense: treated as unavailable", async () => {
  const w = world({ state: { mode: "party" } });
  assert((await w.request("/")).status === 200, "fail open");
});
await test("availability.html can't be fetched: built-in page with legal links", async () => {
  const w = world({ state: maintenance, failPage: true });
  const res = await w.request("/");
  const html = await res.text();
  assert(res.status === 503 && html.includes('href="/privacy"') && html.includes('href="/terms"') && html.includes("ss-availability-data"), "fallback");
});

console.log("\nHelpers");
await test("retryAfterSeconds is clamped to 2 minutes … 1 day", async () => {
  const t = Date.parse("2026-12-18T10:00:00Z");
  assert(retryAfterSeconds({ reopensAt: "2026-12-18T10:00:30Z" }, t) === 120, "min");
  assert(retryAfterSeconds({ reopensAt: "2026-12-25T10:00:00Z" }, t) === 86400, "max");
  assert(retryAfterSeconds({ reopensAt: "2026-12-18T09:00:00Z" }, t) === 3600, "past");
  assert(retryAfterSeconds({}, t) === 3600, "none");
});
await test("scriptJson escapes markup and line separators", async () => {
  const out = scriptJson({ a: "</script><!-- & \u2028" });
  assert(!/[<>&\u2028]/.test(out) && JSON.parse(out).a === "</script><!-- & \u2028", out);
});

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
