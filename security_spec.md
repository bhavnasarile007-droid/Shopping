# Database Security Specification (`ShinningStones`, Supabase)

The database schema, row-level security (RLS) policies, guard triggers and server-side functions are in
`supabase/migrations/20261213000000_init.sql`. The checks below are run by `npm run test:db`
(`supabase/tests/security.test.mjs`).

## 1. Data invariants

1. **Product integrity:** only verified administrators can create, update or delete `products`. Hidden products (`active = false`) are invisible to everyone except admins. Column checks enforce price ranges, `oldPrice >= price`, ID format and text lengths, and a foreign key ties `category` to an existing row of `categories`. **Categories** are readable by everyone and changed only by administrators; their slug, name, description and picture are checked (letters/digits/`-`/`_` slugs, no `<` `>` in text, pictures only `https://` or Unsplash IDs). A category that still has products can't be deleted; `admin_delete_category()` moves them to another category in the same transaction.
2. **PII and role isolation:** `profiles` (name, email) are readable only by the owner or an admin. A profile is created automatically on sign-up as `customer` / `active`. Customers can change only `name`, `photoURL`, `providers` and `lastLoginAt` (always set to the server time). `role`, `status` and `adminNote` are admin-only.
3. **Trusted admin grants:** `is_admin()` is true only for a confirmed email that is listed in `store_owners` or has a row in `admins`. Owner emails (`bhavnasarile007@gmail.com`, `dynoaryan@gmail.com`) live only in the `store_owners` table: RLS is on with no policies and no grants, so browsers can neither read nor change it, and emails are stored trimmed and lower-cased. No admin email is kept in browser code; the admin console learns which accounts are owners from `admin_owner_uids()`, which only admins can call. `admins` rows are written only by `admin_set_role()`, which refuses changes to owners and to yourself. Owners and your own account cannot be made inactive, have their role changed, or be deleted.
4. **Orders are server-priced:** there is no insert policy on `orders` or `order_items`. Orders are created only by `place_order()`, which takes the bag (product IDs and quantities) and delivery details, reads names and prices from `products`, checks that each product is visible and in stock, checks quantities (1–10) and that the account is verified and active and COD is enabled, then writes the order and its line items in one transaction.
5. **Order immutability:** customers can only change their own order's `status` from `placed` to `cancelled`. Admins can only change `status`, `stockDeducted` and `notes`. `admin_confirm_order()` deducts stock exactly once.
6. **Line items:** readable only by the order owner or an admin. They are deleted together with their order.
7. **Reviews:** one review per customer per product (`id = productId_userId`, enforced). New reviews and author edits always become `pending`, and authors can't set `adminReply`. Admins can only change `status` and `adminReply`. The public sees only `approved` reviews. Inactive customers can't write or edit reviews. A trigger keeps each product's `rating` and `reviewCount` in step with its approved reviews.
8. **Photo uploads (Storage bucket `product-images`):** the bucket is public to read, limited to JPEG, PNG and WebP files up to 5 MB, and only `is_admin()` may insert, update or delete objects in it (`20261213000200_serverless.sql`). The browser shrinks photos and stores them under random UUID names.
8a. **Guest newsletter:** `newsletter_signups` has no grants for anonymous visitors. They can only call `subscribe_newsletter(email)`, which validates and lower-cases the address, ignores duplicates, and returns nothing, so it can't be used to check who is subscribed. Only admins can read or delete the list.
8b. **Order emails (`order-notify` Edge Function):** it checks the caller's access token, then claims the order by setting `notifiedAt` only where `userId` is the caller and `notifiedAt` is null. Each order is emailed at most once, and no one can trigger email for someone else's order. Customers and admins can't change `notifiedAt` themselves.
8c. **Promo campaigns and codes** (`20261216000400_promo_campaigns.sql`): `campaigns`, `promo_codes` and `promo_redemptions` are readable only by admins and writable by nobody from the browser; `promo_attempts` has no grants at all. Every change goes through `admin_save_campaign`, `admin_start_campaign`, `admin_close_campaign`, `admin_issue_promo_codes` and `admin_revoke_promo_code`, which check `is_admin()`, clean free text (control, zero-width and bidi characters removed, whitespace collapsed) and validate every value. A campaign moves only `draft → active → closed`; closing revokes all its active codes in the same transaction and can't be undone. Revocation is permanent and a code string is unique forever. Random codes take 50 bits from `gen_random_uuid()` without bias. A running campaign's discount rule can't be changed.
8d. **Redeeming a code:** customers can only call `check_promo_code()` (signed in, verified, active) and `place_order(..., p_promo_code)`. `place_order()` reads the code with the campaign and code rows locked (`for update`, campaign first, the same order as closing), counts uses (per code and per customer per campaign) and works out the discount from the campaign. The browser's numbers are never used. Percent discounts are capped at 90% and fixed discounts need a minimum order above the discount, so the total stays positive. Unknown, revoked, closed, expired and used-up codes all return the same message; after 10 such failures in 15 minutes the account is refused for 15 minutes (failures are recorded by returning `{ promoError }` instead of raising, so the count isn't rolled back). Internal ids and campaign names are never returned to customers. Cancelling an order releases its redemption; a cancelled order that used a code can't be reopened. `orders.discount` and `orders."promoCode"` can't be changed by anyone after the order is placed.
8e. **Promotional campaigns** (`20261218000000_promotional_campaigns.sql`):
   - **Who can read and write:** `promotional_campaigns`, `promotional_campaign_events` and `promotional_event_limits` are readable only by admins. Nobody has write grants.
   - **Admin changes:** go through `admin_*` functions that check `is_admin()` and record who made each change.
   - **Stored content:** `promotion_clean()` rebuilds every content, design, rule and frequency object from a whitelist. Text has `<` and `>` removed and lengths capped. Colours must be `#rrggbb` and image URLs must be `https`. Button destinations can only be in-site routes or `/paths` (never `//`).
   - **Linked promo codes:** must be shared and currently usable.
   - **What visitors get:** only `get_live_promotions()`, which returns published, in-window campaigns whose linked code is still usable. It omits campaign names and admin details. Drafts can be previewed only through `admin_preview_promotion()`, which is admin-only.
   - **Analytics events:** accepted only through `track_promotion_event()`, for live campaigns and known event types. Events are deduplicated per session and rate-limited per visitor and per IP hash. No user id is stored.
   - **Order credit:** conversions are recorded only through `record_promotion_conversion()`, for the caller's own order (or a guest order with its `guestKey`), within an hour of ordering. Each order is credited once, and revenue comes from the order row, never from the browser.
   - **Discounts:** the storefront applies a campaign's code through the normal `check_promo_code()` and `place_order()` checks.
9. **Settings and subscribers:** `settings` is public to read and admin-only to write. `subscribers` can be inserted only by the signed-in customer for themselves, and only admins can list, change or remove them.
10. **Server timestamps:** `createdAt`, `updatedAt` and `lastLoginAt` are always set by database triggers; values sent by the browser are ignored.

## 2. Attack payloads (all rejected; see `npm run test:db`)

1. Customer inserts or edits a product → RLS: `is_admin()`.
2. Unconfirmed account using the owner's email → `is_admin()` requires `email_confirmed_at`.
3. Customer sets own `role = 'admin'` or writes `adminNote` → `guard_profile_update`.
4. Customer lists other profiles → RLS returns only their own row.
5. Customer inserts an order directly, or with someone else's `userId` → no insert policy; only `place_order()`.
6. Tampered prices or total → `place_order()` ignores client prices and uses `products`.
7. Ordering hidden or unknown products, more than in stock, or more than 10 → rejected by `place_order()`.
8. Customer changes `total`, or cancels a confirmed order → `guard_order_update`.
9. Bad product ID, bad phone or PIN code, oversized text → column `CHECK` constraints.
10. Inactive (`suspended`) customer orders or edits a review → `is_active_user()`.
11. Self-approved review (`status = 'approved'` on insert) → forced to `pending`.
12. Review written under another customer's ID → RLS `id = productId || '_' || auth.uid()`.
13. Author sets the store reply → `guard_review_write`.
14. Admin rewrites a customer's review text → `guard_review_write`.
15. Guest reads pending reviews → RLS shows only `approved`.
16. Non-admin calls `admin_set_role` / `admin_confirm_order` → rejected inside the function; `anon` has no execute grant.
17. A new admin revokes the store owner → `admin_set_role()` refuses.
18. Unauthenticated photo upload → `requireAdmin()` returns 401/403.
19. Customer creates a campaign, issues or revokes codes, or reads codes/campaigns/redemptions → admin check in each function; RLS; no write grants.
20. Customer sends their own discount or total → `place_order()` computes it from the database.
21. Reusing a single-use code, using an offer more often than allowed, or using a draft, closed, expired or revoked code → refused by `promo_evaluate()` with the campaign row locked.
22. Guessing codes → identical answer for every unusable code, and a 10-per-15-minutes failure limit per account.
23. Re-enabling a revoked code or restarting a closed campaign → no write grants; `admin_start_campaign()` refuses closed campaigns.
24. Removing the discount from (or adding one to) a placed order → `guard_order_update`, `orders_discount_check`.
25. Formula cells in admin CSV exports (CSV injection) → cells starting with `= + - @` get a leading `'` unless they are plain numbers.
26. Script or HTML in campaign text, `javascript:`/external links in buttons, or `http:` images → stripped or rejected by `promotion_clean()`. The storefront also sets text with `textContent` only.
27. Visitor reads draft, paused, scheduled or expired campaigns → `get_live_promotions()` returns only live ones; tables have admin-only RLS.
28. Faking impressions, clicks or order credit → live campaign required, per-session dedupe, rate limits, own-order/guestKey check, one credit per order.
29. Linking a single-use, revoked or expired code to a popup → `admin_save_promotion()` refuses; a code that later stops working hides the campaign.
30. Customer or visitor switches the store into (or out of) Maintenance / Coming soon, or edits its page → no write grants on `site_availability`; only `admin_save_site_availability()`, which checks `is_admin()`. Every change is written to `site_availability_log` by a trigger (who, when, from/to mode, schedule).
31. Visitor reads a planned closure or the admin fields → `site_availability` is admin-only (RLS); `get_site_availability()` returns only the mode in force now and, while closed, the page content.
32. Ordering while the store is closed (including by calling `place_order()` / `place_guest_order()` directly) → `orders_require_open_store` BEFORE INSERT trigger refuses every new order unless the caller is an admin or the service role.
33. Bypassing the closed page with `?admin=1`, a made-up cookie or a client flag → the edge function only lets a request through when `ss_admin_preview` holds an unexpired Supabase access token that Supabase itself confirms with `is_admin()`.
34. Script or HTML in the availability page's text, `javascript:`/`http:` pictures or links, bad colours → stripped or rejected by `site_availability_clean()`; the page renders text with `textContent` only and the edge function escapes the embedded JSON.
