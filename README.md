# jwelforyou

A static storefront and admin console backed entirely by Supabase. There is no Node server: host the files on Netlify, Vercel or GitHub Pages.

| Job | Where it runs |
| --- | --- |
| Accounts, products, orders, reviews, settings | Supabase database (`supabase/migrations/`) |
| Prices, stock and order checks | `place_order()` in the database, never the browser |
| Product photos | Supabase Storage bucket `product-images` |
| Newsletter sign-ups without an account | `subscribe_newsletter()` → `newsletter_signups` |
| Email to the store for each new order | Edge Function `supabase/functions/order-notify` |

## One-time Supabase setup

1. Apply the migrations in order (SQL Editor, or `npx supabase link --project-ref zpcjudbztnspdtpsebfk` then `npm run deploy:db`):
   `20261213000000_init.sql`, `20261213000100_store_owners.sql`, `20261213000200_serverless.sql`.
2. Set the order-email secrets and deploy the function (Gmail: use an App Password; Supabase blocks ports 25 and 587, so use 465):

   ```powershell
   npx supabase secrets set --project-ref zpcjudbztnspdtpsebfk SMTP_HOST=smtp.gmail.com SMTP_PORT=465 SMTP_USER=you@gmail.com SMTP_PASS="app password" ORDER_EMAIL_TO=orders@example.com
   npm run deploy:functions
   ```
3. In **Authentication → URL Configuration**, set **Site URL** to the live address and add it to **Redirect URLs** (plus `http://localhost:3000` for testing). On GitHub Pages include the repository folder, e.g. `https://user.github.io/Shopping/`.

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

Customers sign in, fill their bag, and enter delivery details (Indian mobile number and 6-digit PIN code) for a Cash on Delivery order. `place_order()` takes only product IDs and quantities, then reads names, prices and stock from the database. After the order is saved, the storefront asks `order-notify` to email the store. Each order is emailed at most once, and only the customer who placed it can trigger it. If the email fails, the order is still saved and is visible in the admin console.
