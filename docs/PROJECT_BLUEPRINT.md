# ShinningStones: Project Blueprint

**What this document is for**

1. It explains in plain language how this online jewellery store works. You don't need to know how to code.
2. It lists every service, API and account the store depends on.
3. It gives you **ready-to-paste prompts** for AI coding tools (Claude Code, Cursor, Copilot, Lovable, Bolt and similar). With them you can rebuild this store in a few days instead of weeks, or reuse its ideas in a different project.

> **How to use the prompts:** copy a prompt from a grey box, paste it into your coding tool, and replace anything in `<ANGLE_BRACKETS>` with your own details. Do the phases **in order**, and check that each one works before you start the next.

---

## Contents

1. [The store in one page](#1-the-store-in-one-page)
2. [How the pieces fit together](#2-how-the-pieces-fit-together)
3. [Services and third-party APIs](#3-services-and-third-party-apis)
4. [Glossary for non-coders](#4-glossary-for-non-coders)
5. [What every file does](#5-what-every-file-does)
6. [The database explained](#6-the-database-explained)
7. [Feature list](#7-feature-list)
8. [The security ideas that matter](#8-the-security-ideas-that-matter)
9. [Rebuild playbook: accounts to create first](#9-rebuild-playbook-accounts-to-create-first)
10. [Rebuild playbook: phase-by-phase prompts](#10-rebuild-playbook-phase-by-phase-prompts)
11. [The one-shot master prompt](#11-the-one-shot-master-prompt)
12. [Reusable concept prompts for other projects](#12-reusable-concept-prompts-for-other-projects)
13. [Turning this into a different business](#13-turning-this-into-a-different-business)
14. [Prompting tips that save hours](#14-prompting-tips-that-save-hours)
15. [Going live checklist](#15-going-live-checklist)
16. [Troubleshooting](#16-troubleshooting)
17. [Running costs](#17-running-costs)

---

## 1. The store in one page

**ShinningStones** is an online jewellery shop for customers in India. It has two parts:

| Part | Who uses it | Address |
| --- | --- | --- |
| **Storefront** | Customers | `/` (`index.html`) |
| **Admin console** | Store owners and staff | `/admin.html` |

**On the storefront, customers can:**
- browse, search and filter jewellery (necklaces, earrings, rings, bracelets, sets, anklets)
- save favourites and fill a shopping bag (the bag is kept even if they close the page)
- sign in with email and password, Google or GitHub, or check out as a guest
- type a 6-digit PIN code and have the city and state filled in for them
- pay by **UPI** (with a QR code or a "pay in app" button) or **Cash on Delivery**
- apply promo codes, write reviews, join the newsletter and get order updates by email and browser notification
- switch between light and dark mode

**In the admin console, the owners can:**
- see what needs attention: new orders, reviews to approve, low stock
- add and edit products, upload photos, change stock and prices, and change many products at once
- confirm, ship, deliver or cancel orders (the customer is emailed and notified automatically)
- approve or reply to reviews
- manage customers and other admins
- create discount campaigns and promo codes
- design popups, bars and banners with scheduling, targeting and results tracking
- export CSV files for Excel or Google Sheets

**The key design decision:** *there is no server of our own.* The website is plain files (HTML, CSS and JavaScript) placed on a free host. Everything that needs to be secure (prices, stock, who is an admin, order totals) is handled inside the **Supabase** database. That makes the store cheap to run, fast, and hard to tamper with.

---

## 2. How the pieces fit together

```
                         ┌──────────────────────────────┐
   Customer's browser    │  Netlify / Vercel (hosting)  │   Plain files: HTML, CSS, JS, images.
   or phone  ───────────▶│  index.html  admin.html ...  │   No server code runs here.
                         └──────────────┬───────────────┘
                                        │ the page's JavaScript talks directly to:
         ┌──────────────────────────────┼─────────────────────────────────────┐
         ▼                              ▼                                     ▼
┌──────────────────┐         ┌───────────────────────┐            ┌──────────────────────┐
│ SUPABASE         │         │ India Post PIN API    │            │ OneSignal (browser)  │
│ • Auth (logins)  │         │ api.postalpincode.in  │            │ asks "Allow          │
│ • Postgres DB    │         │ PIN → city/state      │            │ notifications?"      │
│ • Storage(photos)│         └───────────────────────┘            └──────────────────────┘
│ • Edge Function  │
│   "order-notify" │────────▶ Resend API  (sends order emails)
│                  │────────▶ OneSignal REST API  (sends order pushes)
└──────────────────┘
        ▲
        │ Sign-in with Google / GitHub goes through Supabase Auth
```

**What happens when a customer places an order:**

1. The browser sends **only product IDs and quantities** to the database function `place_order()`. It never sends prices.
2. The database looks up the real prices, checks stock, applies any promo code, adds the delivery charge, and saves the order. All of this happens in one step, so it either fully succeeds or nothing is saved.
3. The browser then calls the **Edge Function** `order-notify`.
4. That function emails the store and the customer through **Resend**. It records each email in the database so the same email is never sent twice.
5. When an admin later changes the order to confirmed, shipped, delivered or cancelled, the same function emails the customer and sends a browser push through **OneSignal**.

---

## 3. Services and third-party APIs

### Core services (the store needs these to work)

| Service | What it does here | Free plan? | Where it's set up | Keys and secrets |
| --- | --- | --- | --- | --- |
| **[Supabase](https://supabase.com)** | Database (Postgres), logins, photo storage and serverless functions. It's the whole "backend". | Yes (2 free projects; they pause after a week with no activity) | `supabase-config.js`, `supabase/migrations/*.sql`, `supabase/functions/order-notify/` | Project URL and **publishable (anon) key**: safe to publish. **Service role key**: secret, and only ever used inside the Edge Function. |
| **[Netlify](https://netlify.com)** (or **[Vercel](https://vercel.com)**) | Hosts the website files and runs `npm run build` on every push to GitHub. | Yes | `netlify.toml`, `vercel.json` | None |
| **[GitHub](https://github.com)** | Stores the code. Netlify/Vercel deploy from it. Also an optional sign-in method. | Yes | — | OAuth App Client ID and Secret (entered in Supabase) |

### Third-party APIs

| API | Used for | Called from | Key needed? | Docs |
| --- | --- | --- | --- | --- |
| **Supabase JS SDK** (`@supabase/supabase-js@2`, loaded from the jsDelivr CDN) | Every database, login and storage call from the browser | `supabase-client.js` | Publishable key | supabase.com/docs/reference/javascript |
| **Supabase Auth: Email** | Email + password sign-up, email confirmation, password reset | `supabase-client.js` | — | supabase.com/docs/guides/auth |
| **Google OAuth** (via Supabase) | "Continue with Google" | Supabase dashboard + Google Cloud Console | Google Client ID and Secret | console.cloud.google.com → APIs & Services → Credentials |
| **GitHub OAuth** (via Supabase) | "Continue with GitHub" | Supabase dashboard + GitHub Developer settings | GitHub Client ID and Secret | github.com/settings/developers |
| **[Resend](https://resend.com)** (`POST https://api.resend.com/emails`) | Order emails: new-order notice to the store; confirmation and status updates to customers | Edge Function `order-notify` | `RESEND_API_KEY` (secret) plus a **verified sending domain** | resend.com/docs |
| **[OneSignal](https://onesignal.com)**, web SDK v16 (`cdn.onesignal.com`) | Asks visitors to allow notifications and registers their browser | `<head>` of `index.html`, plus `OneSignalSDKWorker.js` | OneSignal **App ID** (public) | documentation.onesignal.com |
| **OneSignal REST API** (`POST https://api.onesignal.com/notifications`) | Sends order-status pushes to customers | Edge Function `order-notify` | `ONESIGNAL_REST_API_KEY` (secret) | documentation.onesignal.com/reference |
| **India Post PIN code API** (`GET https://api.postalpincode.in/pincode/<PIN>`) | Fills in city/district and state from a 6-digit PIN code at checkout | `app.js` | No (free, public) | api.postalpincode.in |
| **UPI deep link** (`upi://pay?pa=...&am=...`) | The "Open UPI app" button on phones (PhonePe, GPay, Paytm...) | `app.js` | No. It's a standard link format, not an API. | NPCI UPI linking spec |
| **Unsplash images** (`images.unsplash.com`) | Sample product and hero photos for the starter catalog | `app.js`, seed data | No | unsplash.com/license |
| **Google Search Console** | Proves site ownership for Google search (the `google….html` file) | Root folder | No | search.google.com/search-console |

### Developer tools (only used while building)

| Tool | Purpose |
| --- | --- |
| **Node.js 20+** | Runs the build script and tests on your computer |
| **`serve`** (npm) | Local web server: `npm run dev` → http://localhost:3000 |
| **Supabase CLI** (`supabase` npm package) | Pushes database changes and deploys the Edge Function |
| **PGlite** (`@electric-sql/pglite`) | A Postgres database that runs on your computer, used by the security tests (`npm run test:db`) |

### Secrets: where each one lives

| Secret | Lives in | Never put it in |
| --- | --- | --- |
| Supabase **service role** key | Supplied to the Edge Function by Supabase automatically | Any website file, GitHub |
| `RESEND_API_KEY`, `EMAIL_FROM`, `ORDER_EMAIL_TO`, `REPLY_TO`, `SITE_URL` | Supabase secrets (`npx supabase secrets set ...`) | Website files |
| `ONESIGNAL_REST_API_KEY` | Supabase secrets | Website files |
| Google / GitHub OAuth secrets | Supabase dashboard → Authentication → Providers | Anywhere else |
| Supabase URL + **publishable** key | `supabase-config.js` (public on purpose) | — |

---

## 4. Glossary for non-coders

| Word | Plain meaning |
| --- | --- |
| **Static site** | A website made only of files. The host just hands them out, and no program runs on the host. Cheap and fast. |
| **Backend** | The behind-the-scenes part that stores data and enforces rules. Here, that's Supabase. |
| **Supabase** | A hosted service that gives you a database, logins, file storage and small server functions, all in one. |
| **Postgres / SQL** | The database and the language used to describe its tables and rules. |
| **Migration** | A numbered SQL file that changes the database, such as "add a carts table". They're run in date order, so anyone can rebuild the same database from scratch. |
| **RLS (Row Level Security)** | Rules inside the database such as "a customer can only see their own orders". The browser can't get around them. |
| **RPC / database function** | A named action stored in the database (for example `place_order`) that the website calls. It runs with the database's rules, not the browser's. |
| **Trigger** | A rule that runs automatically when data changes, for example "set `updatedAt` to now on every edit". |
| **Edge Function** | A small piece of server code hosted by Supabase. Used here to send emails and pushes with secret keys the browser must never see. |
| **API** | A way for one program to ask another for something, for example "send this email" or "what city is PIN 400001?". |
| **API key / secret** | A password for an API. Publishable keys can be public; secret keys must never appear in website files. |
| **OAuth** | "Sign in with Google/GitHub". The provider confirms who the person is, so you never handle their password. |
| **Publishable (anon) key** | A Supabase key that's safe to publish because RLS decides what it can do. |
| **Service role key** | A Supabase master key that skips all the rules. It's used only inside the Edge Function. |
| **Idempotent** | Doing it twice has the same effect as doing it once. Order emails are idempotent: each is sent at most once. |
| **Hash route** | Page addresses like `/#favourites`. One HTML file shows different "pages" without reloading. |
| **Service worker** | A small script the browser keeps running in the background. OneSignal uses one to show notifications. |
| **CORS** | A browser safety rule about which websites may call an API. The Edge Function allows the shop to call it. |
| **CDN** | A worldwide network that serves files (like the Supabase library) quickly. |
| **Build** | Preparing files for publishing. Here it only checks the scripts for mistakes and copies the needed files into `dist/`. |
| **Deploy** | Publishing the built files to the live website. |

---

## 5. What every file does

### Website (published)

| File | What it does |
| --- | --- |
| `index.html` | Storefront layout: header, hero, categories, product grid, bag drawer, checkout, account, info pages. It also sets up OneSignal. |
| `app.js` | Storefront logic: product list, search, filters, bag, favourites, checkout, UPI screen, PIN lookup, reviews, newsletter, page switching. |
| `styles.css` | Storefront look, including dark mode and phone layouts. |
| `theme.js` | Light/dark toggle, remembered in the browser. |
| `hero-particles.js` | Sparkle animation in the top banner, drawn on an HTML canvas. |
| `supabase-config.js` | The public Supabase URL and publishable key. |
| `supabase-client.js` | Shared helper used by both the shop and the admin console: sign-in, sign-up, sign-out, data reads/writes, photo uploads, Edge Function calls. |
| `promotions.js` | Decides **when** and **to whom** popups, bars and banners appear (timing, targeting, frequency caps), and records views and clicks. |
| `promotion-render.js` | Draws a campaign (popup, bar, banner, corner card, full screen). Used by the shop and by the admin preview. |
| `promotions.css` | Campaign styles. |
| `admin.html` | Admin console layout with tabs: Overview, Inventory, Orders, Reviews, Users, Promo codes, Campaigns, Settings. |
| `admin.js` | Admin console logic: dashboard, products, bulk edits, photos, orders, reviews, users, promo codes, CSV exports. |
| `admin-promotions.js` | The 8-step campaign builder, preview, publish checklist and results. |
| `admin.css` | Admin console styles. |
| `admin-availability.js` | Settings → Website availability: mode, schedule, page editor, live computer/phone previews, change history. |
| `availability.html`, `availability.js`, `availability.css`, `availability-render.js` | The Coming soon / Maintenance page customers see while the shop is closed (the renderer is shared with the admin preview). |
| `404.html`, `privacy.html`, `terms.html` | Error page and legal pages. |
| `OneSignalSDKWorker.js` | One-line service worker required by OneSignal. |
| `upi-qr.jpg`, `logo.png`, `favicon-*.png`, `apple-touch-icon.png`, `icon-512.png`, `og-image.png` | Images: UPI QR code, logo, browser icons, and the preview image for shared links. |
| `google0a513683fdd39370.html` | Google Search Console ownership check. |

### Behind the scenes (not published)

| File | What it does |
| --- | --- |
| `supabase/migrations/*.sql` | The full database, built up in 15 steps (see section 6). |
| `supabase/functions/order-notify/index.ts` | Edge Function: order emails (Resend) and pushes (OneSignal). |
| `supabase/tests/security.test.mjs` | Automated "try to hack it" tests that run against a local copy of the database. |
| `scripts/build.mjs` | Checks the scripts, copies the site into `dist/`, and writes `robots.txt` and `sitemap.xml`. |
| `netlify/edge-functions/site-availability.js` + `netlify/edge-lib/availability-core.mjs` | Netlify Edge Function on `/` only: serves the availability page (503 + Retry-After for maintenance) while the shop is closed, and lets verified admins through. |
| `tests/edge-availability.test.mjs` | Tests for the edge function (`npm run test:edge`). |
| `netlify.toml`, `vercel.json` | Hosting settings: build command, `/privacy` and `/terms` addresses, and keeping `/admin` out of Google. |
| `package.json` | Commands: `dev`, `build`, `test:db`, `deploy:db`, `deploy:functions`. |
| `README.md`, `ADMIN_GUIDE.md`, `security_spec.md` | Setup notes, the owners' manual and the security rules. |

---

## 6. The database explained

### Tables (where the data lives)

| Table | Holds | Who can see it |
| --- | --- | --- |
| `profiles` | Each account's name, email, role (customer/admin), status (active/suspended), admin note | The person themselves and admins |
| `store_owners` | Owner email addresses (always admins) | **No one** from a browser, only the database itself |
| `admins` | Other admin accounts | Admins |
| `products` | Name, category, price, old price, stock, photos, visible/hidden, rating | Everyone sees visible products; admins see all |
| `categories` | Slug (link key), name, description, picture, order, shown in menu | Everyone reads; admins change. Products point at a category |
| `orders` / `order_items` | Orders and their line items | The customer who ordered and admins |
| `carts` | Each signed-in customer's saved bag | The customer |
| `saved_addresses` | Delivery addresses | The customer |
| `reviews` | One review per customer per product, pending/approved/hidden, store reply | Everyone sees approved; the author and admins see the rest |
| `settings` | Store settings (COD on/off, delivery charge, free-delivery threshold...) | Everyone reads; admins write |
| `subscribers`, `newsletter_signups` | Newsletter sign-ups (with and without an account) | Admins |
| `order_emails` | Log of every email and push sent per order, so nothing is sent twice | The Edge Function |
| `push_subscriptions`, `order_push_subscriptions` | Which browsers get order pushes | The Edge Function |
| `campaigns`, `promo_codes`, `promo_redemptions`, `promo_attempts` | Discount offers, their codes, uses, and failed-guess counts | Admins (attempts: no one) |
| `promotional_campaigns`, `…_events`, `…_event_limits` | Popups/bars/banners, their analytics, and rate limits | Admins |
| `site_availability`, `site_availability_log` | Website mode (Live / Coming soon / Maintenance), its schedule and page; audit log of changes | Admins (visitors only through `get_site_availability()`) |

### Storage buckets (where files live)

| Bucket | Holds | Rules |
| --- | --- | --- |
| `product-images` | Product photos | Anyone can view; only admins can upload. JPEG/PNG/WebP up to 5 MB. |
| `promotion-images` | Campaign pictures | Same as above |

### The most important database functions

| Function | What it does |
| --- | --- |
| `place_order()` / `place_guest_order()` | Creates an order using **database prices**. It checks stock, quantity limits, the promo code and delivery charge, all in one step. |
| `admin_confirm_order()` | Confirms an order and reduces stock exactly once. |
| `is_admin()` | True only for confirmed accounts listed as owners or admins. |
| `admin_set_role()` | Grants or removes admin access. Refuses changes to owners and to yourself. |
| `check_promo_code()` | Tells a customer whether a code works, with the same message for every bad code and a limit on guesses. |
| `admin_save_campaign`, `admin_start_campaign`, `admin_close_campaign`, `admin_issue_promo_codes`, `admin_revoke_promo_code` | The life of a discount offer: draft → active → closed. |
| `get_live_promotions()` | Gives visitors only the popups that are live right now. |
| `get_site_availability()` / `admin_save_site_availability()` | The website mode visitors see right now; the admin-only way to change it (validated, audited). |
| `track_promotion_event()`, `record_promotion_conversion()` | Records campaign views, clicks and orders, with protection against faked numbers. |
| `subscribe_newsletter()` | Lets guests join the newsletter without being able to see who else has. |
| `claim_push_subscription()` | Links a browser to an account for order pushes. |

### Migration history (the order to run them in)

| # | File | Adds |
| --- | --- | --- |
| 1 | `20261213000000_init.sql` | Core tables, security rules, ordering, reviews, 8 starter products |
| 2 | `…000100_store_owners.sql` | Owner list hidden from browsers |
| 3 | `…000200_serverless.sql` | Photo storage bucket and rules |
| 4 | `20261216000000_carts.sql` | Saved bags |
| 5 | `…000100_saved_addresses.sql` | Saved addresses |
| 6 | `…000200_delivery_charge.sql` | Delivery charges |
| 7 | `…000300_order_emails.sql` | Email log (send once) |
| 8 | `…000400_promo_campaigns.sql` | Discount campaigns and promo codes |
| 9 | `…000500_free_delivery.sql` | Free-delivery threshold |
| 10 | `…000600_upi_payments.sql` | UPI payment method |
| 11 | `…000700_confirm_needs_stock.sql` | Can't confirm without stock |
| 12 | `20261217000000_guest_checkout.sql` | Ordering without an account |
| 13 | `…000100_push_notifications.sql` | Order pushes |
| 14 | `20261218000000_promotional_campaigns.sql` | Popups, bars, banners, analytics |
| 15 | `…000100_site_availability.sql` | Website availability modes, audit log, no orders while closed |

---

## 7. Feature list

Use this as a checklist when rebuilding, or to pick features for another project.

**Storefront**
- [ ] Product grid with categories, search, sort, sale badges (old price vs price)
- [ ] Product detail with photo gallery and approved reviews with star rating
- [ ] Favourites (saved in the browser)
- [ ] Bag drawer; the bag is kept in the database for signed-in customers
- [ ] Checkout: name, Indian mobile number check, 6-digit PIN with automatic city/state, saved addresses
- [ ] Payment: UPI (QR + `upi://pay` link + order number in the payment note) or Cash on Delivery (can be switched off)
- [ ] Delivery charge with a free-delivery threshold
- [ ] Promo code box
- [ ] Guest checkout
- [ ] Account: sign in with email/password, Google or GitHub; order history; cancel a placed order
- [ ] Reviews (one per product per customer; wait for approval)
- [ ] Newsletter sign-up
- [ ] Browser notifications for order updates
- [ ] Dark mode with no flash of the wrong colours
- [ ] Popups, bars and banners driven by the database
- [ ] SEO: meta tags, link-preview image, robots.txt, sitemap.xml, admin hidden from search
- [ ] Privacy and terms pages, 404 page

**Admin console**
- [ ] "Needs your attention" overview
- [ ] Inventory: inline stock editing, show/hide, copy product, bulk actions (stock, category, % price change, delete), CSV export
- [ ] Photo upload (resized in the browser, up to 8 per product, choose the main photo, reorder)
- [ ] Orders: status flow placed → confirmed → shipped → delivered / cancelled, stock check before confirming, notes, CSV export
- [ ] Reviews: approve, hide, reply, delete
- [ ] Users: view account, make inactive, password reset email, make/revoke admin, private notes
- [ ] Promo codes: campaigns, shared or random codes, revoke, close, usage limits
- [ ] Marketing campaigns: 8-step builder, templates, targeting, scheduling (IST), frequency caps, preview, results
- [ ] Settings: COD switch, delivery charges, subscriber list
- [ ] Website availability: Live / Coming soon / Maintenance with scheduling, page editor, previews, admin bypass, audit log

---

## 8. The security ideas that matter

These are the ideas that make the project safe. Ask for them by name in any project.

1. **Never trust the browser with money.** The browser sends *what* and *how many*. The database works out *how much*.
2. **Rules live in the database (RLS), not in the page.** Hiding a button is not security. The database refuses the action whatever the page does.
3. **Admins are decided by the database.** Owner emails sit in a table the browser can't read, and the account's email must be confirmed.
4. **Only listed functions can change sensitive data.** Customers can't insert orders directly; they can only call `place_order()`.
5. **Guard triggers stop field tampering.** For example, a customer can change an order only from "placed" to "cancelled", and a review edit always goes back to "pending".
6. **Secrets stay on the server.** Email and push keys exist only in the Edge Function.
7. **Each side effect happens once.** Emails are logged before sending, so retries never spam anyone.
8. **Guess limits.** Promo codes give the same answer for every bad code and lock out after 10 failures in 15 minutes.
9. **Clean everything an admin types.** Campaign text is stripped of HTML, colours must be `#rrggbb`, images must be `https`, and buttons may only link inside the site.
10. **CSV injection protection.** Exported cells that start with `= + - @` are made safe for Excel.
11. **Automated attack tests.** `npm run test:db` tries 29 attacks against a local database and expects each one to fail.

The full list is in `security_spec.md`.

---

## 9. Rebuild playbook: accounts to create first

Do this before you write any code. It takes about an hour.

1. **GitHub**: create an empty repository.
2. **Supabase**: create a project. Note the **Project URL**, **publishable key** and **project ref** (the part before `.supabase.co`).
3. **Netlify** (or Vercel): connect it to the GitHub repository. You'll finish this in Phase 8.
4. **Resend**: create an account, add and **verify your domain** (you need a domain you own; Resend shows you the DNS records to add), and create an API key.
5. **OneSignal**: create a "Web" app with your site's address. Note the **App ID** and the **REST API key**.
6. **Google Cloud Console**: create an OAuth Client ID (type "Web application"). Add `https://<PROJECT_REF>.supabase.co/auth/v1/callback` as the redirect URI.
7. *(Optional)* **GitHub OAuth App**: same callback URL.
8. **UPI**: your merchant UPI ID and a QR code image from your payments app.
9. Install **Node.js 20+** and your AI coding tool.

---

## 10. Rebuild playbook: phase-by-phase prompts

Each phase is one prompt. Paste it, let the tool work, then **test what it built** before moving on. Start every new chat session with the "Context" prompt.

### Phase 0: Context (paste at the start of every session)

```text
You are helping me build an online store called <STORE_NAME> that sells <PRODUCTS> to customers in <COUNTRY>.
I am not a programmer, so explain anything I need to do by hand step by step, and do everything else yourself.

Architecture (do not change it without asking me):
- A static website: plain HTML, CSS and JavaScript ES modules. No React, no bundler, no Node server.
- Supabase does everything on the server side: Postgres with Row Level Security, Auth, Storage, and one Edge Function.
- The browser loads @supabase/supabase-js@2 from https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2/+esm.
- Hosting: Netlify (publish folder "dist", built by "node scripts/build.mjs").
- Every database change goes in a new, dated SQL file in supabase/migrations/. Never edit an old migration.
- Security rule: the browser never decides prices, totals, stock, or who is an admin. The database does.
- Secrets (service role key, email and push API keys) live only in Supabase secrets, never in website files.

Files: index.html + app.js + styles.css (storefront), admin.html + admin.js + admin.css (admin console),
supabase-client.js (shared Supabase helper), supabase-config.js (public URL + publishable key).
```

### Phase 1: Project skeleton and storefront look

```text
Create the project skeleton:
- package.json with scripts: "dev" (npx serve on port 3000), "build" (node scripts/build.mjs),
  "test:db", "deploy:db" (supabase db push), "deploy:functions" (supabase functions deploy order-notify).
- scripts/build.mjs: run `node --check` on every site .js file, copy only the website files into dist/,
  and write robots.txt and sitemap.xml using SITE_URL, or Netlify's URL, or Vercel's VERCEL_PROJECT_PRODUCTION_URL.
  On preview deploys, robots.txt must block everything.
- netlify.toml and vercel.json: build command, publish "dist", /privacy → /privacy.html, /terms → /terms.html,
  X-Robots-Tag noindex on /admin*.
- index.html storefront with: announcement bar, header (logo, search, dark-mode toggle, favourites, account, bag),
  hero section, category buttons (<CATEGORIES>), product grid, footer, and hash-routed info pages
  (#shipping, #returns, #about, #favourites).
- styles.css: an elegant <STYLE e.g. "soft pastel, premium jewellery"> look, mobile first, with light and dark themes
  using CSS variables. Set the theme in a tiny inline <head> script so the page never flashes the wrong colours.
- theme.js for the toggle (saved in localStorage, defaults to the system setting).
- For now, show 8 sample products from a JavaScript array, using Unsplash photo URLs.
- 404.html, privacy.html, terms.html.
Then tell me how to run it locally.
```

**Check:** `npm run dev`, open http://localhost:3000, try phone width and dark mode.

### Phase 2: Database core and security

```text
Write supabase/migrations/<DATE>000000_init.sql for Supabase Postgres:

Tables: profiles (id = auth user id, name, email, photoURL, role customer|admin, status active|suspended,
adminNote, providers, lastLoginAt, createdAt, updatedAt), admins, store_owners (email, kept lower-case),
products (id slug, name, category from a fixed list, price, oldPrice >= price, stock, images text[],
description, active boolean, rating, reviewCount), orders (orderNumber like "<PREFIX>-XXXXXXXX", userId,
customer name/phone/address/city/state/pincode, total, status placed|confirmed|shipped|delivered|cancelled,
stockDeducted, notes, paymentMethod), order_items, reviews (id = productId_userId, rating 1-5, text,
status pending|approved|hidden, adminReply), settings (key/value), subscribers.

Rules:
- Enable RLS on every table. store_owners: RLS on, no policies, no grants (invisible to browsers).
- is_admin(): true only if the user's email is confirmed AND (the email is in store_owners OR they have an admins row).
- Profile is created by a trigger on sign-up. Customers may only change name/photoURL/providers;
  role, status and adminNote are admin-only (enforce with a BEFORE UPDATE guard trigger).
- createdAt/updatedAt are always set by triggers; ignore values sent by the browser.
- No INSERT policy on orders. Orders are created only by a SECURITY DEFINER function
  place_order(items jsonb [{productId, quantity}], delivery details) that reads prices from products,
  checks visible + in stock + quantity 1-10 + user verified and active, and writes the order and items in one transaction.
- Customers may only change their own order from placed → cancelled (guard trigger). Admins may change status and notes.
- admin_confirm_order(order_id) deducts stock exactly once.
- Reviews: new reviews and author edits are forced to pending; authors can't set adminReply;
  admins can only change status and adminReply; the public sees only approved; a trigger keeps
  products.rating and reviewCount in step.
- Column CHECK constraints for Indian phone (10 digits starting 6-9), 6-digit PIN code, text lengths.
- admin_set_role(user_id, role) that refuses changes to owners and to yourself.
- Seed 8 products and default settings.

Also write supabase/tests/security.test.mjs that loads the migrations into @electric-sql/pglite
(fake the auth schema and auth.uid()) and proves each of these attacks FAILS: customer edits product,
customer makes self admin, customer reads other profiles, customer inserts order directly, tampered price,
ordering hidden product or > stock, customer changes total, self-approved review, unconfirmed owner email.
```

**Check:** in Supabase → SQL Editor, paste and run the migration (or `npm run deploy:db`), then run `npm run test:db`.

### Phase 3: Logins

```text
Create supabase-config.js (SUPABASE_URL, SUPABASE_ANON_KEY exports) and supabase-client.js, which exports:
getSession, onAuthStateChange, signInWithEmail, signUp (with email confirmation), resetPasswordForEmail,
signInWithGoogle and signInWithGithub (signInWithOAuth, redirect back to the current page), signOut,
and getProfile. In the storefront, add an Account panel: sign-in / sign-up / forgot-password forms,
"Continue with Google", "Continue with GitHub", and the user's name and orders once signed in.
Then give me exact click-by-click steps for: Supabase Auth URL configuration (Site URL + Redirect URLs including
localhost:3000 and admin.html), enabling Google (Google Cloud Console OAuth client, callback
https://<PROJECT_REF>.supabase.co/auth/v1/callback) and GitHub providers, and setting a custom SMTP sender for auth emails.
```

### Phase 4: Real products, bag and checkout

```text
Switch the storefront from the sample array to the products table. Add:
- Product modal with photo gallery and approved reviews; write-a-review form (signed-in only).
- Favourites in localStorage.
- Bag drawer. Signed-in customers' bags are saved in a new `carts` table (new migration, RLS: own row only);
  guests use localStorage; merge them on sign-in.
- Checkout form with saved addresses (new `saved_addresses` table). When a 6-digit PIN is typed, call
  https://api.postalpincode.in/pincode/<PIN> (8-second timeout, ignore failures) and fill the city/district and state,
  preferring post offices whose DeliveryStatus is "Delivery". Clean the returned text before using it.
- Delivery charge and free-delivery threshold stored in settings and applied inside place_order().
- Payment choice: Cash on Delivery (admin can switch it off in settings) or UPI.
  For UPI, after the order is saved show: the amount, an "Open UPI app" button using
  upi://pay?pa=<UPI_ID>&pn=<STORE_NAME>&am=<TOTAL>&cu=INR&tn=<ORDER_NUMBER>, the QR image upi-qr.jpg,
  and an instruction to write the order number in the payment note. The admin confirms the payment manually.
- Guest checkout through place_guest_order() returning a secret guestKey the browser keeps to view that order.
- Order history in the account panel; customers may cancel "placed" orders.
Put every database change in new migration files.
```

### Phase 5: Admin console

```text
Build admin.html + admin.js + admin.css: a separate admin console that only works for is_admin() users
(check with the database, not just the page). Tabs:
- Overview: "Needs your attention" bar (new orders, pending reviews, low stock) and sales numbers.
- Inventory: table with inline stock editing (Enter to save, −/+ buttons), Visible/Hidden toggle, Copy (copy starts hidden),
  Edit/Add product form, checkbox bulk bar (show/hide, set/add stock, change category, change price by %, delete), Export CSV.
- Photos: upload several, resize in the browser to max 1600px WebP/JPEG, store in a public Supabase Storage bucket
  "product-images" under random UUID names (bucket rules: anyone reads, only is_admin() writes, JPEG/PNG/WebP up to 5 MB),
  up to 8 photos, choose the main photo, reorder, remove. Nothing changes until Save.
- Orders: filter by status, view items and address, change status, refuse confirm/ship/deliver if stock is short
  (say which item), notes, Export CSV.
- Reviews: approve, hide, reply, delete.
- Users: view account (sign-in methods, orders, total spent), make inactive/active, send password reset,
  make/revoke admin, private admin note. Owners and yourself can't be changed.
- Settings: COD on/off, delivery charge, free-delivery threshold, newsletter subscribers.
Every CSV export must protect against formula injection (prefix ' to cells starting with = + - @ unless a plain number).
Add <meta name="robots" content="noindex">.
```

### Phase 6: Order emails (Resend) and push notifications (OneSignal)

```text
Create the Supabase Edge Function supabase/functions/order-notify/index.ts (Deno, npm:@supabase/supabase-js@2).
Input: { orderId } (+ guestKey for guests). Behaviour:
- Verify the caller's access token. Only the order's own customer (or a guest with the right guestKey) or an admin may call it.
- Look at the order's CURRENT status and decide what is due: on "placed", email the store (ORDER_EMAIL_TO) and the customer;
  on confirmed/shipped/delivered/cancelled, email the customer (plus the store if the customer cancelled).
- Before sending, insert a row in an order_emails table (orderId, kind) with a unique constraint, so each email is sent at most once
  even if the function is called many times. If sending fails, delete the claim so a retry works.
- Send with Resend: POST https://api.resend.com/emails with Bearer RESEND_API_KEY, from EMAIL_FROM, reply_to REPLY_TO.
  Build nice HTML + plain-text emails: order number, items, discount, delivery, total, address, and UPI instructions for UPI orders.
- Push: on admin status changes, POST https://api.onesignal.com/notifications?c=push with "Key <ONESIGNAL_REST_API_KEY>",
  targeting the customer's subscription IDs from push_subscriptions / order_push_subscriptions. Log it as 'push-<status>'.
- CORS headers for the browser, JSON responses, never crash the order if email fails.
On the website: add the OneSignal v16 page SDK snippet to index.html <head> with my App ID, add OneSignalSDKWorker.js at the site root,
offer notifications right after an order is placed, and link the browser to the account with claim_push_subscription().
Call supabase.functions.invoke("order-notify") after placing an order and after every admin status change.
Give me the exact `npx supabase secrets set` command and the deploy command.
```

### Phase 7: Promo codes, then popups and banners (optional, advanced)

```text
Part A, promo codes (new migration):
Tables campaigns, promo_codes, promo_redemptions, promo_attempts, readable only by admins and writable by no one from the browser.
Admin-only SECURITY DEFINER functions: admin_save_campaign, admin_start_campaign, admin_close_campaign,
admin_issue_promo_codes (one shared custom code with a total use limit, or up to 500 random codes like K7QF2-MZ9RA),
admin_revoke_promo_code. Campaign lifecycle: draft → active → closed (closing revokes every code, permanently).
Discount: percent 1-90% with an optional cap, or fixed amount with minimum order > discount. Per-customer use limit, end date.
check_promo_code() for customers; place_order(..., p_promo_code) applies it with rows locked FOR UPDATE.
Every unusable code returns the same message; 10 failures in 15 minutes locks the account for 15 minutes.
Cancelling an order gives the use back. Add a Promo codes tab in admin and a code box in the bag.

Part B, marketing popups (new migration + promotions.js + promotion-render.js + admin-promotions.js):
promotional_campaigns with format (popup, top/bottom bar, home banner, corner card, full screen), content, design,
targeting rules (trigger: on load / delay / scroll % / exit intent / after N product views / after add-to-bag;
audience: new/returning, signed in or not, device, bag empty or not; pages), schedule in IST, frequency
(once per visit / once ever / every N hours / every page), max views, priority 0-100, an optional linked shared promo code.
A promotion_clean() function rebuilds every saved object from a whitelist (strip < >, #rrggbb colours, https images only,
in-site links only). Visitors read only get_live_promotions(). Analytics via track_promotion_event() (deduped per session,
rate-limited per visitor and IP hash, no user id) and record_promotion_conversion() (own order only, within 1 hour, once).
Storefront rules: never cover the bag, checkout or payment; at most 3 popups per visit, 2 minutes apart, none after ordering;
render text with textContent only. Admin: an 8-step builder (Format, Template, Content, Appearance, Who & where, Schedule,
Preview on desktop/phone in light/dark, Publish checklist), statuses Draft/Scheduled/Active/Paused/Expired/Archived,
Duplicate, and Results (views, unique visitors, clicks, CTR, closes, code copies, orders and revenue within 7 days).
```

### Phase 8: SEO, polish and launch

```text
Finish for launch:
- index.html: title, description, Open Graph tags (og-image.png 1200×630, made a full URL at build time), favicons,
  apple-touch-icon, theme-color.
- Make sure robots.txt and sitemap.xml are generated from SITE_URL and blocked on preview deploys.
- Accessibility: labels on every button and input, keyboard focus styles, alt text.
- Run `npm run build` and fix any errors. Run `npm run test:db`.
- Write README.md (setup + deploy) and ADMIN_GUIDE.md (a plain-language manual for the store owner).
Then list exactly what I must click in Netlify, Supabase (Site URL / Redirect URLs to the live address),
Resend (domain verified), OneSignal (site URL) and Google Search Console.
```

---

## 11. The one-shot master prompt

Use this with an agentic tool (Claude Code, Cursor Agent and similar) to get a working first version in one long session. You'll still need to do the manual account steps in section 9. Expect to follow up with fixes.

```text
Build a complete, production-ready online store called <STORE_NAME> selling <PRODUCTS> in <COUNTRY/CURRENCY>.

STACK (fixed): static HTML/CSS/vanilla JS ES modules (no framework, no bundler) hosted on Netlify from a dist/ folder
built by scripts/build.mjs; Supabase for Postgres + Row Level Security + Auth (email/password with confirmation, Google, GitHub)
+ Storage + one Edge Function "order-notify"; Resend for transactional email; OneSignal for web push;
api.postalpincode.in for PIN → city/state; UPI deep link + QR and Cash on Delivery for payment.
My Supabase URL: <URL>. Publishable key: <KEY>. OneSignal App ID: <APP_ID>. UPI ID: <UPI_ID>. Owner emails: <EMAILS>.

SECURITY (non-negotiable):
1. Browser sends product IDs + quantities only; a SECURITY DEFINER place_order() computes prices, discount, delivery and total.
2. RLS on every table; no direct INSERT on orders; guard triggers stop customers changing role/status/total/review status.
3. is_admin() = confirmed email AND (in a hidden store_owners table OR in admins).
4. Secrets only in Supabase secrets. Emails sent at most once (order_emails log with unique key).
5. Promo codes: same error for every bad code, 10 failures/15 min lockout, rows locked during redemption.
6. All admin-entered marketing content sanitised in the database; storefront uses textContent only.
7. CSV exports protected against formula injection.
8. A pglite-based test file proving each attack fails.

FEATURES: storefront (catalog, categories, search, product gallery, reviews with approval, favourites, persistent bag,
guest + account checkout, saved addresses, PIN autofill, delivery charge + free-delivery threshold, promo codes, UPI/COD,
order history + cancel, newsletter, dark mode, order push opt-in, popups/bars/banners), admin console (attention overview,
inventory with bulk edits and photo upload to Storage, orders with stock-checked status flow, reviews, users and roles,
promo code campaigns, an 8-step popup campaign builder with targeting/scheduling/preview/analytics, settings, CSV exports),
SEO (meta, OG image, robots + sitemap generated at build, admin noindex), privacy/terms/404 pages.

PROCESS: work in the phases skeleton → database + tests → auth → catalog/bag/checkout → admin → emails/push →
promotions → SEO/docs. Put each schema change in a new dated migration. After each phase run `npm run build`
and `npm run test:db` and fix failures before continuing. At the end, write README.md, ADMIN_GUIDE.md (for a
non-technical owner) and security_spec.md, and give me a click-by-click checklist of manual dashboard steps.
```

---

## 12. Reusable concept prompts for other projects

Each block is one idea from this store that you can drop into **any** project. Replace the words in angle brackets.

### 12.1 "Serverless" app on Supabase (no backend to maintain)
```text
Use a static frontend (plain HTML/JS or <FRAMEWORK>) talking directly to Supabase with the publishable key.
All security must come from Postgres Row Level Security policies and SECURITY DEFINER functions, never from frontend checks.
Put each schema change in a dated file in supabase/migrations/. Explain each policy in a SQL comment.
```

### 12.2 Server-side pricing / trusted calculations
```text
The client must never send prices, totals, scores or balances. Create a SECURITY DEFINER Postgres function
<create_booking/place_order/submit_quiz>(...) that receives only IDs and quantities, reads the authoritative values
from the database, validates everything (availability, limits, user status), and writes all rows in one transaction.
Remove INSERT policies on the target tables so this function is the only way in. Revoke execute from anon if login is required.
```

### 12.3 Hidden owner list + admin roles
```text
Create a store_owners (or super_admins) table with RLS enabled and NO policies or grants, so no browser can read it.
is_admin() returns true only when auth.users.email_confirmed_at is set AND the lower-cased email is in that table
or the user has a row in admins. admin_set_role() must refuse to modify owners or the caller themselves.
```

### 12.4 Guard triggers against field tampering
```text
Add BEFORE UPDATE triggers on <TABLE> that compare OLD and NEW and raise an exception if a non-admin changes
any column other than <ALLOWED_COLUMNS>, or moves status other than <ALLOWED_TRANSITION>. Force createdAt/updatedAt from now().
```

### 12.5 Send-once notifications (idempotent side effects)
```text
Create an Edge Function that sends <email/SMS/WhatsApp/push> for <EVENT>. Before sending, insert (entity_id, kind)
into a log table with a unique constraint; if the insert conflicts, skip. If the provider call fails, delete the claim so a retry works.
Decide what is due from the entity's current state, so calling the function repeatedly is always safe.
Verify the caller's JWT and that they own the entity or are an admin.
```

### 12.6 Transactional email with Resend
```text
Send email from a Supabase Edge Function with fetch("https://api.resend.com/emails", { method: "POST",
headers: { Authorization: `Bearer ${RESEND_API_KEY}`, "Content-Type": "application/json" },
body: JSON.stringify({ from, to, reply_to, subject, html, text }) }). Escape all user data in the HTML.
Keep secrets in `supabase secrets`. Tell me how to verify my domain in Resend (SPF/DKIM DNS records).
```

### 12.7 Web push with OneSignal
```text
Add OneSignal Web SDK v16 to the <head> (OneSignalDeferred.push(OneSignal => OneSignal.init({ appId }))) and put
OneSignalSDKWorker.js (importScripts the v16 sw) at the site root. Ask for permission only after a meaningful action
(<after ordering/after booking>), not on page load. Save OneSignal.User.PushSubscription.id against the user in a table via an RPC.
Send from the server with POST https://api.onesignal.com/notifications?c=push and include_subscription_ids.
```

### 12.8 Indian address autofill (PIN code)
```text
When the user enters a 6-digit PIN code, fetch https://api.postalpincode.in/pincode/<PIN> with an 8-second AbortController
timeout. If Status is "Success", fill District and State from the first PostOffice (prefer DeliveryStatus "Delivery").
Strip control characters and < >, cap at 60 chars. If the API fails, let the user type it manually. Never block checkout.
```

### 12.9 UPI payments without a payment gateway
```text
After the order is saved, show the amount, an "Open UPI app" button with
upi://pay?pa=<UPI_ID>&pn=<NAME>&am=<AMOUNT>&cu=INR&tn=<ORDER_NUMBER> (only on mobile), and a static QR image.
Ask the customer to put the order number in the payment note. Orders stay "placed" until an admin confirms the payment manually.
(Upgrade path: Razorpay/Cashfree/PhonePe PG with a webhook Edge Function that marks the order paid.)
```

### 12.10 Social login via Supabase
```text
Add "Continue with Google" and "Continue with GitHub" with supabase.auth.signInWithOAuth({ provider, options: { redirectTo: location.href } }).
Also email/password with confirmation and reset. Give me click-by-click setup for Google Cloud Console and GitHub OAuth Apps
with the callback https://<PROJECT_REF>.supabase.co/auth/v1/callback, and Supabase Site URL / Redirect URLs.
```

### 12.11 Admin photo uploads to Supabase Storage
```text
Create a public bucket <BUCKET> limited to image/jpeg, image/png, image/webp, 5 MB, where only is_admin() may insert/update/delete.
In the admin UI, resize images in the browser with a canvas (max <1600>px) before uploading, name them with crypto.randomUUID(),
allow multiple photos with reorder and "main photo", and only save the URLs to the record when the user clicks Save.
```

### 12.12 Promo codes that can't be abused
```text
Build a discount system: campaigns (draft → active → closed, closing is permanent and revokes all codes), shared or random codes
(50 bits of randomness, unambiguous alphabet), per-code and per-customer limits, end dates, percent (capped) or fixed (min order > discount).
Codes are checked and applied only inside the order function with FOR UPDATE locks. Same message for every unusable code,
and an attempt limit of 10 per 15 minutes per account. Cancelling releases the use. Discount columns are immutable after ordering.
```

### 12.13 No-code popups, banners and announcement bars
```text
Let admins create on-site campaigns stored in the database (format, content, design, targeting, schedule, frequency, priority)
with a step-by-step builder and live preview. Sanitise everything server-side with a whitelist function. The public reads only
a get_live_promotions() RPC. The frontend engine decides when to show (delay, scroll, exit intent, page rules, device,
new vs returning) with frequency caps in localStorage, never covers checkout, and renders with textContent only.
Track impressions/clicks via a rate-limited RPC and attribute orders within 7 days.
```

### 12.14 Database security tests without a cloud database
```text
Write a Node test file that loads every supabase/migrations/*.sql into @electric-sql/pglite, creates a stub auth schema
(auth.users, auth.uid() reading a session setting, roles anon/authenticated), and for each attack in security_spec.md switches to
that user and asserts the query fails. Run with `npm run test:db`.
```

### 12.15 Static-site SEO build step
```text
Write scripts/build.mjs that syntax-checks all JS with `node --check`, copies only public files to dist/, writes robots.txt
(block everything on preview deploys using Netlify CONTEXT / VERCEL_ENV) and sitemap.xml with lastmod from git log,
and rewrites og:image to an absolute URL using SITE_URL / URL / VERCEL_PROJECT_PRODUCTION_URL. Add noindex headers for /admin.
```

### 12.16 Dark mode with no flash
```text
Implement light/dark themes with CSS variables on [data-theme]. Put a tiny inline script in <head>, before the stylesheet,
that reads localStorage (falling back to prefers-color-scheme) and sets document.documentElement.dataset.theme, so there's no flash.
Add an accessible toggle (aria-pressed) that saves the choice.
```

### 12.17 Plain-language documentation for owners
```text
Write ADMIN_GUIDE.md for a non-technical store owner: one section per admin tab, short numbered steps,
bold the exact button names, explain what customers will see, and add a "One-time setup" section for whoever manages the accounts.
```

---

## 13. Turning this into a different business

Most of this project carries over. Here's what to change for common ideas. Start with the Phase 0 context prompt and edit its first line.

| New project | Keep | Change |
| --- | --- | --- |
| **Clothing / cosmetics / handicrafts store** | Everything | Categories, add size/colour variants (`product_variants` table with its own stock) |
| **Restaurant / cloud kitchen ordering** | Auth, place_order, UPI/COD, emails, push, admin orders | Menu instead of products, time slots, "preparing → out for delivery" statuses, delivery radius by PIN |
| **Appointment booking (salon, clinic, tutor)** | Auth, server-side function pattern, emails, push, admin | `services` + `slots` tables; `book_slot()` locks the slot `FOR UPDATE` so it can't be double-booked |
| **Course / digital downloads** | Auth, promo codes, emails, campaigns | Private Storage bucket + signed URLs given only after a paid order |
| **Event tickets** | place_order (as `buy_tickets`), promo codes, emails | Seat/ticket capacity, QR ticket in the email, check-in admin tab |
| **Lead-gen / landing page** | Popups engine, newsletter RPC, analytics, SEO build | Drop the catalog and checkout |
| **Internal tool (inventory, CRM)** | Admin console, RLS roles, CSV export, bulk edits | No storefront; more roles (`staff`, `manager`) |

**Prompt to adapt:**
```text
Here is the architecture and security model of an existing project: <paste sections 2, 3 and 8 of PROJECT_BLUEPRINT.md>.
Build a <NEW_PROJECT_DESCRIPTION> using the same stack and the same security principles.
Map each concept to the new domain (e.g. products → <X>, orders → <Y>, place_order → <Z>) and show me the mapping first.
Then proceed phase by phase.
```

---

## 14. Prompting tips that save hours

1. **One phase per prompt.** Big "build everything" prompts produce more bugs. The one-shot prompt works best with agentic tools that can run commands.
2. **Paste the context prompt every session.** Tools forget. The context keeps them from adding React or a server "to help".
3. **Say "new migration file", always.** Editing old migrations breaks databases that already exist.
4. **Ask for the test, not only the feature:** "…and add a case to security.test.mjs proving a customer can't do X."
5. **Ask for manual steps as a checklist:** "List every dashboard click I need to make, with the exact menu names."
6. **Paste errors in full.** Copy the whole red message from the browser console (F12 → Console) or terminal.
7. **When something breaks, ask for diagnosis first:** "Don't change code yet. Tell me why this happens and how you'd fix it."
8. **Ask for a review before launch:** "Review this project for security problems a customer could exploit. Check the RLS policies and every SECURITY DEFINER function."
9. **Keep the docs current:** "Update README.md and ADMIN_GUIDE.md to match what you just changed."
10. **Commit after every working phase** (`git commit`), so you can always go back.

---

## 15. Going live checklist

- [ ] All migrations run on the live Supabase project, in date order
- [ ] `supabase-config.js` has the live URL and **publishable** key, not the service role key
- [ ] Supabase → Authentication → URL Configuration: Site URL = live address; Redirect URLs include the live address, `/admin.html` and `http://localhost:3000`
- [ ] Google and GitHub providers switched on, with the callback URL added in Google/GitHub
- [ ] Custom SMTP set for Supabase auth emails (the built-in sender only allows a few per hour)
- [ ] Owner emails inserted into `store_owners`
- [ ] Resend domain verified; secrets set: `RESEND_API_KEY`, `EMAIL_FROM`, `ORDER_EMAIL_TO`, `SITE_URL` (`REPLY_TO` is optional)
- [ ] OneSignal site URL set to the live address; `ONESIGNAL_REST_API_KEY` secret set
- [ ] `npm run deploy:functions` run after setting the secrets
- [ ] UPI ID matches in `app.js` and `order-notify/index.ts`; `upi-qr.jpg` is replaced with your QR code
- [ ] Netlify: `SITE_URL` environment variable set (or rely on Netlify's `URL`)
- [ ] `npm run build` and `npm run test:db` pass
- [ ] Test order with COD and with UPI → store email, customer email, admin confirm → status email + push
- [ ] Sitemap submitted in Google Search Console
- [ ] Privacy and terms pages updated with your business details

---

## 16. Troubleshooting

| Symptom | Likely cause | Fix |
| --- | --- | --- |
| Sign-in with Google returns to the wrong site or errors | Address missing from Supabase Redirect URLs, or wrong callback in Google | Add both (section 15) |
| "Email not confirmed" / can't order | Customer hasn't clicked the confirmation link | Resend it; check the SMTP sender |
| Admin console says "not authorised" | Email not confirmed or not in `store_owners` / `admins` | Run `insert into public.store_owners (email) values ('…');` |
| Orders save but no emails | Resend secrets missing, domain not verified, or function not deployed | Check Supabase → Edge Functions → order-notify → Logs |
| Emails only reach you | Using Resend's test sender `onboarding@resend.dev` | Verify your domain and set `EMAIL_FROM` |
| No push notifications | `ONESIGNAL_REST_API_KEY` missing, customer didn't allow notifications, or OneSignal site URL wrong | Set the key, redeploy, check the OneSignal dashboard |
| A tab shows "error" in admin | A migration hasn't been run | Run the missing migration (section 6 order) |
| City/state don't fill | India Post API down or slow | Customer types it; nothing to fix |
| Supabase project "paused" | Free plan pauses after inactivity | Restore it in the dashboard, or move to the paid plan |
| Netlify build fails | A JS syntax error, or a file listed in `build.mjs` is missing | Read the build log; the file name is shown |

---

## 17. Running costs

| Service | Free plan covers | When you'd pay |
| --- | --- | --- |
| Supabase | 500 MB database, 1 GB storage, 50k monthly active users, Edge Functions | Pro plan (~$25/month) for no pausing, backups and more storage |
| Netlify / Vercel | Personal sites with moderate traffic | High traffic or team features |
| Resend | ~3,000 emails/month (100/day) | Higher volume |
| OneSignal | Unlimited web push subscribers on the free plan | Advanced segmentation or analytics |
| India Post PIN API | Free | — |
| Domain name | — | ~₹800–1,500/year (needed for Resend) |
| UPI | Free for personal/merchant UPI (no gateway fees) | Only if you move to a payment gateway (~2%) |

*Free plan limits change over time; check each provider's pricing page.*

---

*Generated from the codebase on 18 Dec 2026. When the project changes, ask your coding tool: "Update docs/PROJECT_BLUEPRINT.md to match the current code."*
