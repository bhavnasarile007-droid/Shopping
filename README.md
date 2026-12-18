# ShinningStones

A static storefront and admin console backed entirely by Supabase. There is no Node server: host the files on Netlify, Vercel or GitHub Pages.

| Job | Where it runs |
| --- | --- |
| Accounts, products, orders, reviews, settings | Supabase database (`supabase/migrations/`) |
| Prices, stock and order checks | `place_order()` in the database, never the browser |
| Product photos | Supabase Storage bucket `product-images` |
| Newsletter sign-ups without an account | `subscribe_newsletter()` → `newsletter_signups` |
| Order emails (store notice + customer confirmation and status updates), sent with Resend | Edge Function `supabase/functions/order-notify` |
| Web push sign-up (OneSignal snippet in the pages' `<head>`, service worker `OneSignalSDKWorker.js`) | Browser + OneSignal |
| Order status pushes to customers who allowed notifications | Edge Function `supabase/functions/order-notify`, via OneSignal |

## One-time Supabase setup

1. Apply the migrations in order (SQL Editor, or `npx supabase link --project-ref zpcjudbztnspdtpsebfk` then `npm run deploy:db`):
   every file in `supabase/migrations/`, oldest first (the newest, `20261218000000_promotional_campaigns.sql`, adds popups, bars and banners).
2. Set up order emails with [Resend](https://resend.com): create an API key, and verify your shop's domain under **Domains** so emails can go to any customer (without a verified domain, Resend only delivers to your own Resend account address). Then set the secrets and deploy the function:

   ```powershell
   npx supabase secrets set --project-ref zpcjudbztnspdtpsebfk RESEND_API_KEY=re_xxx EMAIL_FROM="ShinningStones <orders@yourdomain.in>" ORDER_EMAIL_TO=bhavnasarile007@gmail.com SITE_URL=https://your-site.netlify.app
   npm run deploy:functions
   ```

   `REPLY_TO` is optional (customer replies go to `ORDER_EMAIL_TO` by default). The old `SMTP_*` secrets are no longer used.
3. Set up order status pushes with [OneSignal](https://onesignal.com): copy the **REST API key** from **Settings → Keys & IDs**, then set it and redeploy:

   ```powershell
   npx supabase secrets set --project-ref zpcjudbztnspdtpsebfk ONESIGNAL_REST_API_KEY=os_v2_app_xxx
   npm run deploy:functions
   ```

   Without the key, everything else works and no pushes are sent. The app ID is already in the pages and the function (override it with `ONESIGNAL_APP_ID` if the OneSignal app changes; change the pages' snippet too).
4. In **Authentication → URL Configuration**, set **Site URL** to the live address and add it to **Redirect URLs** (plus `http://localhost:3000` for testing). On GitHub Pages include the repository folder, e.g. `https://user.github.io/Shopping/`.

The rest (Google sign-in, store owners) is in `ADMIN_GUIDE.md`.

## Run locally

```powershell
npm.cmd install
npm.cmd run dev
```

Then open `http://localhost:3000`. `npm.cmd run test:db` checks the database security rules.

## Deploy

`npm run build` checks the scripts and copies only the website files (`index.html`, `admin.html`, `404.html`, `*.css`, the site's `*.js`) into `dist/`. Nothing is compiled.

- **Netlify / Vercel:** import the repository. `netlify.toml` and `vercel.json` already set the build command (`npm run build`) and the publish folder (`dist`).
- **GitHub Pages:** Settings → Pages → Deploy from a branch → root folder.

`supabase-config.js` holds the project URL and the publishable key. Both are meant to be public; the database rules protect the data. Never put the `service_role` / secret key in any file here.

## Checkout

Customers sign in, fill their bag, and enter delivery details (Indian mobile number and 6-digit PIN code) for an order paid by UPI or Cash on Delivery. UPI is paid in the customer's own UPI app (a `upi://pay` link or the store's QR code); the store checks the payment arrived before confirming the order. `place_order()` takes only product IDs and quantities, then reads names, prices and stock from the database. After the order is saved, the storefront asks `order-notify` to email the store and send the customer an order confirmation. When an admin confirms, ships, delivers or cancels the order, the admin console asks it to email the customer about the new status; when a customer cancels, both the customer and the store are emailed. Each email is sent at most once per order (recorded in `order_emails`), and only the order's customer or an admin can trigger it. If an email fails, the order is still saved and the change still applies; calling the function again retries it.
