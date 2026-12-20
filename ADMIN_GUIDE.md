# ShinningStones admin guide

Open the admin console at `admin.html` on the store's address (for example `http://localhost:3000/admin.html`) and sign in with an administrator account.

The **Overview** page shows a "Needs your attention" bar. Click any item in it (new orders, reviews waiting for approval, low stock) to jump straight to it.

## UPI payments

Customers choose **UPI** or **Cash on Delivery** at checkout. A UPI order shows `UPI` next to it under **Orders**.

- After placing a UPI order, the customer sees the amount, an **Open UPI app** button (on phones) and the store's QR code. They pay to `7666493759-ldae@ibl` and are asked to write the order number (for example `JWL-1A2B3C4D`) in the payment note.
- The website can't see UPI payments. Before you **confirm** a UPI order, check your PhonePe (or bank) app for a payment of the right amount with that order number. Cancel orders that are never paid.
- If a customer cancels an order they already paid for, refund it from your UPI app.
- **Settings → Enable Cash on Delivery** now pauses Cash on Delivery only. Customers can still order and pay by UPI while it is off.
- The UPI ID and QR code are in the website files: `UPI_ID` in `app.js`, the same ID in `supabase/functions/order-notify/index.ts`, and the picture `upi-qr.jpg`. Change all three together if the account changes.

## Inventory

- **Change stock:** type the new number in the product's **Stock** box and press Enter. The − and + buttons change it by one.
- **Show or hide a product:** click the green **Visible** or red **Hidden** button. Hidden products stay saved but customers can't see them.
- **Change many products at once:** tick the boxes next to the products. A bar appears where you can show or hide them, set or add stock, change category, change price by a percentage (for example `-20` for a 20% sale), or delete them.
- **Add a similar product quickly:** click **Copy** on an existing product. The copy starts hidden, so you can edit it before customers see it.
- **Find products:** search by name, SKU, ID or category, filter by category or stock, and sort by name, newest, price, stock or category.
- **Export CSV** downloads the whole catalog for Excel or Google Sheets.

## Categories

The **Categories** tab holds the groups customers shop by: the menu under the search bar, the picture cards under **Shop jewellery by type** on the home page, and the **Category** choice in the shop's filters.

- **Add a category:** click **Add category** and type its name. The **link name** fills itself in (for example `Nose-pins` for "Nose pins") and is used in links such as `/?category=Nose-pins`. It can't be changed later, so links you've shared keep working. Then open a product's **Edit** and choose the new category, or tick several products in **Inventory** and use **Change category…**.
- **Rename or describe it:** click **Edit**. The name can change at any time. The optional description appears under the heading when a customer opens the category.
- **Picture:** upload one, or paste an `https://` link. Without one, the card uses the first product photo in that category.
- **Order:** use the ↑ ↓ arrows. The menu and the home page cards follow this order.
- **Shown / Hidden:** a hidden category is left out of the menu and the home page cards. Its products still appear under **All jewellery** and in search, and a link to it still works, so you can use a hidden category for a collection that only a campaign button links to (Campaigns → button → **A collection**).
- **Delete:** if the category still has products, you choose which category they move to first. Nothing is ever left without a category.
- **View products** opens Inventory showing just that category.

### What customers can do

Under the products heading, customers can **sort** (newest, price, biggest discount, top rated) and open **Filters** to narrow by category, price (with ready-made price ranges taken from your own prices), star rating, in stock only and on sale only. Each filter in use shows as a chip they can remove with ×. The search box matches every word typed against the product's name, category, badge and description.

The address bar keeps the filters, so a link can open the shop already filtered. For example, a campaign button or social post can link to `/?category=Rings&sale=1&sort=price-asc` (rings on sale, cheapest first). The parts are `category`, `q` (search words), `min` and `max` (price in rupees), `rating` (`3`, `4` or `4.5`), `stock=1`, `sale=1`, and `sort` (`newest`, `price-asc`, `price-desc`, `discount`, `rating`).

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

## Marketing → Campaigns (popups, bars and banners)

**Marketing → Campaigns** shows offers on the shop: a popup, a strip across the top or bottom, a banner on the home page, a small card in the corner or a full-screen offer. You don't need a developer, and changes appear without redeploying the site.

**Make one:** click **New campaign** and follow the 8 steps. You can click any step at the top to jump back. **Save draft** keeps your work without showing it to anyone.

1. **Format:** how the offer appears.
2. **Template:** a ready-made design (festive, first order, new arrivals, limited time, clearance, free delivery, product launch), or start blank. You can change everything afterwards.
3. **Content:** the headline, text, picture (upload JPG, PNG or WebP up to 5 MB), the discount line and the buttons. A button can open the home page, a collection, a product, the shipping/returns/about pages or a page address on this site, or apply the offer's code. To show a code, link a **shared** promo code from **Promo codes**. The bag still checks the code the normal way, so an expired or used-up code is never applied, and a campaign whose code stops working hides itself.
4. **Appearance:** colours (or a gradient), font, sizes, button style, rounded corners, width, position, picture placement, animation and how dark the background behind a popup gets. **In dark mode** decides whether your colours stay as they are or follow the shop's dark theme.
5. **Who & where:**
   - **When it appears:** as the page opens, after a few seconds, after scrolling part of the page, when the visitor is about to leave (computers only), after viewing some products, or after adding to the bag.
   - **Who sees it:** everyone or new/returning visitors, signed in or not, phone or computer, with or without items in the bag.
   - **Which pages:** every page, or the home page, collections, products, the bag, the information pages or particular page addresses.
6. **Schedule:** start and end dates (India time, IST); leave them empty to start now and run until you stop it.
   - **How often:** once per visit, only once ever, at most once every N hours, or on every page.
   - **Limits:** the most times one visitor sees it, and whether it stops after they close it or click it.
   - **Priority:** 0–100. When two popups could appear together, only the higher priority one shows.
7. **Preview:** shows the campaign on a copy of the shop, as a computer or a phone, in light or dark mode. **Play again** replays the animation. Previews are never shown to customers.
8. **Publish:** a checklist shows anything missing. **Publish now** (or **Schedule**, if it starts later) makes it live.

**Status:**

- **Draft:** not published yet.
- **Scheduled:** published, starts later.
- **Active:** showing now.
- **Paused:** stopped by you. **Resume** to show it again.
- **Expired:** its end date has passed.
- **Archived:** put away. **Restore** to bring it back as a draft.

If a campaign's promo code stops working (it ends, runs out or is revoked), the campaign is hidden from visitors and its row shows a warning.

Campaigns start and end by themselves at the times you set; there's nothing to switch on. Active and scheduled campaigns can't be deleted. Pause or archive them first. **Duplicate** copies a campaign as a new draft. If two active popups could appear on the same page, the list shows a warning.

**Results:** the boxes at the top and the **Results** button on each campaign show, for the dates you choose:

- how often it was seen and by how many different visitors;
- clicks, click rate and how many people closed it;
- codes copied or applied;
- orders and revenue from visitors who clicked it, copied or applied its code within the 7 days before ordering (cancelled orders don't count);
- how many orders used its promo code.

A campaign is counted once per visit, and repeats are ignored.

**Built-in limits to protect shoppers:**

- Nothing ever covers the bag, checkout or payment. A campaign waits until they're closed.
- A visitor sees at most 3 popups per visit, at least 2 minutes apart, and none after they order.
- Text is shown as plain text, and buttons only go to pages on this shop.

## Promo codes and discounts

The **Promo codes** tab (under Marketing) is where discount offers and their codes live. A discount campaign is one discount offer, such as "10% off, up to ₹200, on orders of ₹999 or more". Customers type its promo code in their bag.

1. **New campaign:** choose a percentage (1–90%, with an optional largest discount) or a fixed amount off. Set the minimum order (the items total; for a fixed amount it must be more than the discount), how many times each customer may use the offer, and an optional end date. New campaigns are **drafts**: their codes don't work yet.
2. **Codes → Issue codes:** either one code you choose (for example `DIWALI25`, shared by many customers, with a total number of uses), or up to 500 random codes at a time (for example `K7QF2-MZ9RA`, usually one use each). Copy them or download them as CSV right away.
3. **Start:** the campaign's active codes work at checkout straight away. Once running, the discount can't be changed, but you can rename it, edit the notes or change the end date. You can keep issuing codes while it runs.
4. **Revoke** a single code (for example if it was shared somewhere it shouldn't be). It stops working at once.
5. **Close:** ends the campaign for good and revokes all its remaining codes at once. A closed campaign can't be restarted; create a new one instead.

Good to know:

- Revoking and closing are permanent, and a code can never be issued again, even after it is revoked.
- Orders already placed keep their discount. The order shows the code and the amount taken off, as do the order emails and the orders CSV.
- If a customer cancels an order that used a code, the use is given back. Such an order can't be reopened; the customer places a new order instead.
- A campaign past its end date shows as **Ended** and its codes stop working.
- To stop guessing, customers who type 10 wrong codes within 15 minutes must wait before trying again. A wrong, revoked, closed or used-up code always gets the same message.

## Users

Click **View account** to see a customer's details: how they sign in, when they last signed in, their orders, total spent, reviews and newsletter status.

- **Make inactive / Make active:** inactive customers can still sign in and browse, but can't place orders or write reviews.
- **Send password reset email:** emails the customer a secure link to choose a new password. You never see their password. Customers who sign in with Google manage their password with Google; the email lets them add a separate password for email sign-in.
- **Make admin / Revoke admin access:** controls who can open this console.
- **Private admin note:** notes only admins can see, such as delivery preferences.

The primary owner account and your own account can't be made inactive or lose admin access from here.

---

## Website availability (Live, Coming soon, Maintenance)

**Settings → Website availability** lets you close the shop to customers for a while without touching the website files. Your admin console, orders, products and campaigns keep working the whole time.

| Mode | What customers see | Orders |
| --- | --- | --- |
| **Live** | The shop, as normal | Open |
| **Coming soon** | A launch page, with an optional email sign-up and countdown | Refused |
| **Maintenance** | A "back shortly" page | Refused |

1. Choose a mode. The previews on the right show the page on a computer and a phone as you type.
2. *(Optional)* Under **When**, pick a time to close the shop and/or a time it reopens by itself (India time). Leave both empty to switch straight away. **Expected reopening** is the date shown to visitors and used for the countdown.
3. Write a headline and message (or keep the suggested text), choose colours (or a preset), and add a logo, a picture, contact details and social media links if you like.
4. Click **Save**. Before the shop closes you're asked to confirm. Customers see the change within about 10 seconds; no redeploy is needed.

Good to know:

- **You can still see the shop.** While you're signed in as an admin, the shop opens normally for you, with an orange "Admin preview" bar at the top. **Preview storefront** opens it in a new tab. Other admins get the same.
- **Customers lose nothing.** Bags, accounts, saved addresses and existing orders are kept. Customers can still cancel an order, and order emails keep going out. Only *new* orders are refused, and the database does that, so it works even if someone has the shop open in an old tab. Admins can still place a test order.
- **Privacy Policy and Terms stay online**, and the closed page links to them.
- **Google:** Maintenance tells search engines the shop is *temporarily* unavailable (HTTP 503), so your listing is kept. Keep maintenance to hours or a day or two; for a longer closure, use Coming soon. Coming soon is a normal home page that links to your Privacy Policy, so Google sign-in verification keeps working. Avoid Maintenance while Google is reviewing your sign-in app.
- **Popups and banners** never appear on the closed page.
- **Change history** at the bottom shows who changed what and when. A scheduled reopening happens by itself and isn't listed as a separate change.
- If two admins edit at the same time, the second save is refused with a message, so nobody overwrites the other by accident. Reload and try again.
- If Supabase can't be reached, the website remembers the last answer for 10 minutes and then shows the shop (orders still can't be placed while the database is down). To show the maintenance page instead, set `AVAILABILITY_FAIL_MODE=closed` in Netlify → Site configuration → Environment variables.

## One-time setup (for whoever manages Supabase)

The store uses the Supabase project `zpcjudbztnspdtpsebfk` (`https://zpcjudbztnspdtpsebfk.supabase.co`).

1. **Create the database.** In the Supabase dashboard, open **SQL Editor**, paste the whole of `supabase/migrations/20261213000000_init.sql` and click **Run**, then do the same with `supabase/migrations/20261213000100_store_owners.sql` and `supabase/migrations/20261213000200_serverless.sql`. This creates the tables and security rules, and adds the store settings and the 8 default products. (With the Supabase CLI you can run `supabase link --project-ref zpcjudbztnspdtpsebfk` and then `supabase db push` instead.)
2. **Connect the website.** In **Project Settings → API**, copy the project URL and the **anon / publishable** key into `supabase-config.js`. Both are safe to publish. Never put the `service_role` / secret key in the website.
3. **Set the website address.** In **Authentication → URL Configuration**, set **Site URL** to your store's address (for example `http://localhost:3000` while testing). Add the same address to **Redirect URLs**, plus `admin.html` (for example `http://localhost:3000/admin.html`). On GitHub Pages, include the repository folder, for example `https://user.github.io/Shopping/`. Sign-in, confirmation and password-reset emails only send people back to addresses on this list.
4. **Turn on Google sign-in.** In **Authentication → Sign In / Providers → Google**, switch it on and enter a Google OAuth Client ID and Secret. In the Google Cloud console, add `https://zpcjudbztnspdtpsebfk.supabase.co/auth/v1/callback` as an authorized redirect URI for that client.
   **Turn on GitHub sign-in.** In **Authentication → Sign In / Providers → GitHub**, switch it on and enter a GitHub OAuth App Client ID and Secret. Create the app at GitHub → Settings → Developer settings → OAuth Apps → New OAuth App, with the store address as **Homepage URL** and `https://zpcjudbztnspdtpsebfk.supabase.co/auth/v1/callback` as **Authorization callback URL**.
5. **Email sign-in** is on by default (**Authentication → Sign In / Providers → Email**). Leave **Confirm email** on: customers must click the link in their email before they can sign in and order. For real customers, set up your own email sender under **Authentication → Emails → SMTP Settings**. Supabase's built-in sender is only for testing and sends just a few emails per hour.
6. **Store owners.** `bhavnasarile007@gmail.com` and `dynoaryan@gmail.com` are always administrators once signed in (with Google, or with a confirmed email account). The list is kept only in Supabase, in the `store_owners` table, which the website cannot read or change. To add or remove an owner, run `insert into public.store_owners (email) values ('name@example.com');` or `delete from public.store_owners where email = 'name@example.com';` in the Supabase **SQL Editor**. Other admins are added from **Users → Make admin**.
7. **Photos** uploaded in the admin console are stored in Supabase Storage, in the public `product-images` bucket. Only administrators can add or remove them.
8. **Order emails** are sent through Resend by the `order-notify` Edge Function: a new-order notice to you, an order confirmation to the customer, and an email to the customer each time you change an order to confirmed, shipped, delivered or cancelled. The toast after saving says "customer emailed" when one went out. Changing only the notes, or setting a status the customer was already emailed about, sends nothing. Set its secrets and deploy it as described in `README.md`. If email isn't set up, orders are still saved and appear under **Orders**.
9. **Promo campaigns** need `supabase/migrations/20261216000400_promo_campaigns.sql` (run it like the others, or `npm run deploy:db`). Until it is run, the **Campaigns** tab shows an error and customers can't apply codes; ordering without a code still works.
10. **Order emails with discounts:** redeploy the `order-notify` function (`npm run deploy:functions`) so emails show the promo code line.
11. **Newsletter.** Visitors who join without an account appear under **Settings → Subscribers** marked `guest`.
12. **UPI payments** need `supabase/migrations/20261216000600_upi_payments.sql` (run it like the others, or `npm run deploy:db`), and the `order-notify` function redeployed (`npm run deploy:functions`) so emails show UPI instructions. Until the migration is run, orders where the customer picked UPI are saved as Cash on Delivery.
13. **Stock check on confirming** needs `supabase/migrations/20261216000700_confirm_needs_stock.sql` (run it like the others, or `npm run deploy:db`). After that, an order can only be confirmed, shipped or delivered when there is enough stock for it; otherwise the admin console says which item to restock.
14. **Order status pushes** need `supabase/migrations/20261217000100_push_notifications.sql` (run it like the others, or `npm run deploy:db`), the `ONESIGNAL_REST_API_KEY` secret (see `README.md`), and the `order-notify` function redeployed (`npm run deploy:functions`). After that, when you confirm, ship, deliver or cancel an order, a customer who allowed notifications on the website also gets a short push, and the toast says "customer sent a push". The shop offers notifications right after an order is placed. Signed-in customers get pushes on every browser where they allowed them; guests get them on the browser they ordered from.
15. **Popups, bars and banners** need `supabase/migrations/20261218000000_promotional_campaigns.sql` (run it like the others, or `npm run deploy:db`). It adds the campaign tables, the `promotion-images` storage bucket and their security rules, and changes nothing that exists. Until it is run, **Marketing → Campaigns** shows an error and the shop simply shows no campaigns.
16. **Categories** need `supabase/migrations/20261220000000_categories.sql` (run it like the others, or `npm run deploy:db`). It creates the categories table with the six categories the shop started with, links every product to it, and lets campaign buttons lead to any category. Until it is run, the shop keeps showing the six starting categories and the **Categories** tab shows an error.
