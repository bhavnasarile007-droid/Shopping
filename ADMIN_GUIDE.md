# jwelforyou admin guide

Open the admin console at `admin.html` on the store's address (for example `http://localhost:3000/admin.html`) and sign in with an administrator account.

The **Overview** page shows a "Needs your attention" bar. Click any item in it (new orders, reviews waiting for approval, low stock) to jump straight to it.

## Inventory

- **Change stock:** type the new number in the product's **Stock** box and press Enter. The − and + buttons change it by one.
- **Show or hide a product:** click the green **Visible** or red **Hidden** button. Hidden products stay saved but customers can't see them.
- **Change many products at once:** tick the boxes next to the products. A bar appears where you can show or hide them, set or add stock, change category, change price by a percentage (for example `-20` for a 20% sale), or delete them.
- **Add a similar product quickly:** click **Copy** on an existing product. The copy starts hidden, so you can edit it before customers see it.
- **Export CSV** downloads the whole catalog for Excel or Google Sheets.

## Photos

In **Edit** (or **Add product**):

1. Click **Upload photos** and choose one or more pictures from your computer or phone. They are resized automatically.
2. The first photo is the **main photo** shown in the shop. Click **★ Main** on another photo to swap it in, or use ← → to reorder.
3. Click **✕** to remove a photo. You can have up to 8 photos.
4. Click **Save product**. Nothing changes in the shop until you save.

Customers see all photos when they click a product.

## Reviews

Customers can review products after signing in. New reviews wait in **Reviews → Waiting for approval** and are not shown in the shop yet.

- **Approve** puts the review on the shop. The product's star rating and review count update automatically.
- **Hide** takes it off the shop but keeps it.
- **Reply** adds a public answer from the store under the review.
- **Delete** removes it for good.

If a customer edits their review, it goes back to "Waiting for approval".

## Users

Click **View account** to see a customer's details: how they sign in, when they last signed in, their orders, total spent, reviews and newsletter status.

- **Make inactive / Make active:** inactive customers can still sign in and browse, but can't place orders or write reviews.
- **Send password reset email:** emails the customer a secure link to choose a new password. You never see their password. Customers who sign in with Google manage their password with Google; the email lets them add a separate password for email sign-in.
- **Make admin / Revoke admin access:** controls who can open this console.
- **Private admin note:** notes only admins can see, such as delivery preferences.

The primary owner account and your own account can't be made inactive or lose admin access from here.

---

## One-time setup (for whoever manages Supabase)

The store uses the Supabase project `zpcjudbztnspdtpsebfk` (`https://zpcjudbztnspdtpsebfk.supabase.co`).

1. **Create the database.** In the Supabase dashboard, open **SQL Editor**, paste the whole of `supabase/migrations/20261213000000_init.sql` and click **Run**, then do the same with `supabase/migrations/20261213000100_store_owners.sql` and `supabase/migrations/20261213000200_serverless.sql`. This creates the tables and security rules, and adds the store settings and the 8 default products. (With the Supabase CLI you can run `supabase link --project-ref zpcjudbztnspdtpsebfk` and then `supabase db push` instead.)
2. **Connect the website.** In **Project Settings → API**, copy the project URL and the **anon / publishable** key into `supabase-config.js`. Both are safe to publish. Never put the `service_role` / secret key in the website.
3. **Set the website address.** In **Authentication → URL Configuration**, set **Site URL** to your store's address (for example `http://localhost:3000` while testing). Add the same address to **Redirect URLs**, plus `admin.html` (for example `http://localhost:3000/admin.html`). On GitHub Pages, include the repository folder, for example `https://user.github.io/Shopping/`. Sign-in, confirmation and password-reset emails only send people back to addresses on this list.
4. **Turn on Google sign-in.** In **Authentication → Sign In / Providers → Google**, switch it on and enter a Google OAuth Client ID and Secret. In the Google Cloud console, add `https://zpcjudbztnspdtpsebfk.supabase.co/auth/v1/callback` as an authorized redirect URI for that client.
5. **Email sign-in** is on by default (**Authentication → Sign In / Providers → Email**). Leave **Confirm email** on: customers must click the link in their email before they can sign in and order. For real customers, set up your own email sender under **Authentication → Emails → SMTP Settings**. Supabase's built-in sender is only for testing and sends just a few emails per hour.
6. **Store owners.** `bhavnasarile007@gmail.com` and `dynoaryan@gmail.com` are always administrators once signed in (with Google, or with a confirmed email account). The list is kept only in Supabase, in the `store_owners` table, which the website cannot read or change. To add or remove an owner, run `insert into public.store_owners (email) values ('name@example.com');` or `delete from public.store_owners where email = 'name@example.com';` in the Supabase **SQL Editor**. Other admins are added from **Users → Make admin**.
7. **Photos** uploaded in the admin console are stored in Supabase Storage, in the public `product-images` bucket. Only administrators can add or remove them.
8. **Order emails** are sent by the `order-notify` Edge Function. Set its SMTP secrets and deploy it as described in `README.md`. If email isn't set up, orders are still saved and appear under **Orders**.
9. **Newsletter.** Visitors who join without an account appear under **Settings → Subscribers** marked `guest`.
