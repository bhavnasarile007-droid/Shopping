# Database Security Specification (`jwelforyou`, Supabase)

The database schema, row-level security (RLS) policies, guard triggers and server-side functions are in
`supabase/migrations/20261213000000_init.sql`. The checks below are run by `npm run test:db`
(`supabase/tests/security.test.mjs`).

## 1. Data invariants

1. **Product integrity:** only verified administrators can create, update or delete `products`. Hidden products (`active = false`) are invisible to everyone except admins. Column checks enforce the category list, price ranges, `oldPrice >= price`, ID format and text lengths.
2. **PII and role isolation:** `profiles` (name, email) are readable only by the owner or an admin. A profile is created automatically on sign-up as `customer` / `active`. Customers can change only `name`, `photoURL`, `providers` and `lastLoginAt` (always set to the server time). `role`, `status` and `adminNote` are admin-only.
3. **Trusted admin grants:** `is_admin()` is true only for a confirmed email that is listed in `store_owners` or has a row in `admins`. Owner emails (`bhavnasarile007@gmail.com`, `dynoaryan@gmail.com`) live only in the `store_owners` table: RLS is on with no policies and no grants, so browsers can neither read nor change it, and emails are stored trimmed and lower-cased. No admin email is kept in browser code; the admin console learns which accounts are owners from `admin_owner_uids()`, which only admins can call. `admins` rows are written only by `admin_set_role()`, which refuses changes to owners and to yourself. Owners and your own account cannot be made inactive, have their role changed, or be deleted.
4. **Orders are server-priced:** there is no insert policy on `orders` or `order_items`. Orders are created only by `place_order()`, which takes the bag (product IDs and quantities) and delivery details, reads names and prices from `products`, checks that each product is visible and in stock, checks quantities (1–10) and that the account is verified and active and COD is enabled, then writes the order and its line items in one transaction.
5. **Order immutability:** customers can only change their own order's `status` from `placed` to `cancelled`. Admins can only change `status`, `stockDeducted` and `notes`. `admin_confirm_order()` deducts stock exactly once.
6. **Line items:** readable only by the order owner or an admin. They are deleted together with their order.
7. **Reviews:** one review per customer per product (`id = productId_userId`, enforced). New reviews and author edits always become `pending`, and authors can't set `adminReply`. Admins can only change `status` and `adminReply`. The public sees only `approved` reviews. Inactive customers can't write or edit reviews. A trigger keeps each product's `rating` and `reviewCount` in step with its approved reviews.
8. **Photo uploads (Storage bucket `product-images`):** the bucket is public to read, limited to JPEG, PNG and WebP files up to 5 MB, and only `is_admin()` may insert, update or delete objects in it (`20261213000200_serverless.sql`). The browser shrinks photos and stores them under random UUID names.
8a. **Guest newsletter:** `newsletter_signups` has no grants for anonymous visitors. They can only call `subscribe_newsletter(email)`, which validates and lower-cases the address, ignores duplicates, and returns nothing, so it can't be used to check who is subscribed. Only admins can read or delete the list.
8b. **Order emails (`order-notify` Edge Function):** it checks the caller's access token, then claims the order by setting `notifiedAt` only where `userId` is the caller and `notifiedAt` is null. Each order is emailed at most once, and no one can trigger email for someone else's order. Customers and admins can't change `notifiedAt` themselves.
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
