# Sternes: show how a Razorpay order was actually paid (UPI / card / netbanking / wallet / paylater)

Prepared 25 Dec 2026. Nothing committed, nothing deployed. The PC does not let
Muse edit `.js` files directly, so the change is delivered as
`razorpay-method.patch` next to this file — one `git apply` puts it in.

## Files changed (in the patch)

- `admin.js` — paid Razorpay badge/detail now read e.g. "Paid · UPI name@bank",
  "Paid · Card Visa ••1234", "Paid · Netbanking HDFC"; falls back to
  "Paid · Razorpay" when the method was never recorded. Pending unchanged.
- `account-pages.js` — customer orders badge: "Paid · UPI" / "Paid · Card" / …
  (method name only, no VPA or card digits).
- `supabase/functions/order-notify/index.ts` — customer email: "Paid via UPI" /
  "Paid by card", placed message "your payment of ₹X is complete via UPI";
  store email Payment line: "Paid via UPI — name@bank — ₹220". Fallbacks keep
  the old "Paid online via Razorpay" wording for older orders.
- `supabase/functions/verify-razorpay-payment/index.ts` — **new local file.**
  This function was not in `C:\Users\Max\Shopping\supabase\functions\` (only
  `order-notify` is), so it was recreated from the setup code plus the method
  lookup: after signature verification it fetches
  `GET https://api.razorpay.com/v1/payments/{id}` (Basic auth from
  `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET`), records `razorpayMethod` +
  `razorpayMethodDetail` in the same update that marks the order paid, and
  still marks paid (method left null) if that fetch fails. Card detail is
  network + last4 only. CORS allows sternes.app, www.sternes.app and
  localhost:3000. **Before deploying, compare it once with the version in the
  Supabase dashboard** — if the dashboard version has anything extra, patch
  that version instead of replacing it.

Admin and customer order lists already `select("*")`, so the new columns flow
through with no query changes.

## 1. SQL (run first, in the Supabase SQL editor)

```sql
alter table public.orders add column if not exists "razorpayMethod" text;
alter table public.orders add column if not exists "razorpayMethodDetail" text;
```

Nullable, no check constraint (Razorpay may add methods). Run this before
deploying the verify function so the first new payment records its method.
(The function also falls back to marking paid without the method if the
columns are missing, so a payment can never break on this.)

## 2. Apply the patch

```powershell
cd C:\Users\Max\Shopping
git apply --check razorpay-method.patch
git apply razorpay-method.patch
npm run build
git diff
```

`git diff` shows `admin.js` + `account-pages.js`; the two Edge Functions are
under gitignored `/supabase/`, so they will not appear there — the patch file
itself is the full diff.

## 3. Deploy (your hand, after approving)

```powershell
npx --yes supabase functions deploy verify-razorpay-payment --project-ref zpcjudbztnspdtpsebfk
npx --yes supabase functions deploy order-notify --project-ref zpcjudbztnspdtpsebfk
npm run build
netlify deploy --prod --dir=dist
```

`create-razorpay-order` is unchanged — no redeploy needed.

## 4. Test

1. Localhost test payment by UPI (`success@razorpay`) and one by card.
2. Orders table: `paymentStatus` paid, `razorpayMethod` = `upi` / `card`,
   `razorpayMethodDetail` = `UPI · …` / `Card · Visa ••…`.
3. Admin console: badge reads "Paid · UPI …" / "Paid · Card Visa ••…".
4. Store email Payment line and customer email total label show the method.
5. Customer orders page badge: "Paid · UPI".
6. An older paid order (method null) still reads "Paid · Razorpay" /
   "Paid online via Razorpay" everywhere.

Note: only payments made after this deploy get a recorded method; already-paid
orders stay on the fallback wording.
