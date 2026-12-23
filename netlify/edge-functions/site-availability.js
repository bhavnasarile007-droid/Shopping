// Netlify Edge Function: shows the Coming soon / Maintenance page in place of the shop while the store is
// closed, with HTTP 503 + Retry-After for maintenance. All the logic is in ../edge-lib/availability-core.mjs.
// Runs only for the storefront ("/"); everything else on the site is served as usual.
//
// Optional Netlify environment variable:
//   AVAILABILITY_FAIL_MODE=closed   if Supabase can't be reached (and no recent answer is known), show the
//                                   maintenance page instead of the shop. Default: show the shop.
import { createAvailabilityHandler } from "../edge-lib/availability-core.mjs";
import { SUPABASE_URL, SUPABASE_ANON_KEY } from "../../supabase-config.js";

function env(name) {
  try {
    return globalThis.Netlify?.env?.get(name) || "";
  } catch {
    return "";
  }
}

const handler = createAvailabilityHandler({
  supabaseUrl: SUPABASE_URL,
  supabaseKey: SUPABASE_ANON_KEY,
  failMode: env("AVAILABILITY_FAIL_MODE") === "closed" ? "closed" : "open"
});

export default handler;

export const config = {
  path: ["/", "/index.html", "/index"],
  // If this function itself fails, serve the shop normally (orders are still refused by the database).
  onError: "bypass"
};
