// Security checks for the Supabase database (replaces the old Firestore rules tests).
// Runs every migration in an in-memory Postgres (PGlite) with a small stand-in for
// Supabase's `auth` schema, then tries allowed and forbidden actions as different users.
// Run with: npm run test:db
import { PGlite } from "@electric-sql/pglite";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

const migrationsDir = join(import.meta.dirname, "..", "migrations");
const migration = readdirSync(migrationsDir)
  .filter(name => name.endsWith(".sql"))
  .sort()
  .map(name => readFileSync(join(migrationsDir, name), "utf8"))
  .join("\n");
const db = new PGlite();

await db.exec(`
  create role anon nologin;
  create role authenticated nologin;
  create schema auth;
  create table auth.users (
    id uuid primary key,
    email text,
    email_confirmed_at timestamptz,
    raw_user_meta_data jsonb default '{}',
    raw_app_meta_data jsonb default '{}'
  );
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub', '')::uuid $$;
  create function auth.jwt() returns jsonb language sql stable as
    $$ select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
  grant usage on schema auth to anon, authenticated;
  grant execute on all functions in schema auth to anon, authenticated;

  -- Minimal stand-in for Supabase Storage.
  create schema storage;
  create table storage.buckets (
    id text primary key, name text not null, public boolean default false,
    file_size_limit bigint, allowed_mime_types text[]
  );
  create table storage.objects (
    id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets (id),
    name text not null, owner uuid default auth.uid()
  );
  alter table storage.objects enable row level security;
  grant usage on schema storage to anon, authenticated;
  grant select on storage.buckets to anon, authenticated;
  grant select, insert, update, delete on storage.objects to anon, authenticated;
  create policy public_bucket_read on storage.objects for select
    using (exists (select 1 from storage.buckets b where b.id = bucket_id and b.public));
`);
await db.exec(migration);
console.log("Migration applied OK\n");

const OWNER = "00000000-0000-0000-0000-000000000001";
const CUST = "00000000-0000-0000-0000-000000000002";
const OTHER = "00000000-0000-0000-0000-000000000003";
const UNVERIFIED = "00000000-0000-0000-0000-000000000004";

async function signUp(id, email, confirmed = true, provider = "google") {
  await db.query(
    `insert into auth.users (id, email, email_confirmed_at, raw_user_meta_data, raw_app_meta_data)
     values ($1, $2, $3, $4, $5)`,
    [id, email, confirmed ? new Date().toISOString() : null,
     { full_name: email.split("@")[0] }, { provider, providers: [provider] }]
  );
}
await signUp(OWNER, "bhavnasarile007@gmail.com");
await signUp(CUST, "cust@example.com", true, "email");
await signUp(OTHER, "other@example.com");
await signUp(UNVERIFIED, "new@example.com", false, "email");

async function as(uid, email, fn) {
  await db.exec("reset role");
  if (uid) {
    await db.query("select set_config('request.jwt.claims', $1, false)", [JSON.stringify({ sub: uid, email })]);
    await db.exec("set role authenticated");
  } else {
    await db.query("select set_config('request.jwt.claims', '', false)");
    await db.exec("set role anon");
  }
  try {
    return await fn();
  } finally {
    await db.exec("reset role");
  }
}
const owner = fn => as(OWNER, "bhavnasarile007@gmail.com", fn);
const cust = fn => as(CUST, "cust@example.com", fn);
const other = fn => as(OTHER, "other@example.com", fn);
const anon = fn => as(null, null, fn);
const q = (sql, params) => db.query(sql, params);

let pass = 0, fail = 0;
async function expectOk(name, fn, check) {
  try {
    const r = await fn();
    if (check && !check(r)) throw new Error("check failed: " + JSON.stringify(r?.rows ?? r));
    pass++; console.log("  ok    ", name);
  } catch (e) { fail++; console.log("  FAIL  ", name, "->", e.message); }
}
async function expectDenied(name, fn, check) {
  try {
    const r = await fn();
    if (check && check(r)) { pass++; console.log("  ok    ", name, "(no rows affected)"); return; }
    fail++; console.log("  FAIL  ", name, "-> was allowed", JSON.stringify(r?.rows ?? r));
  } catch (e) { pass++; console.log("  ok    ", name, "->", e.message.split("\n")[0]); }
}
const none = r => r.affectedRows === 0 || r.rows?.length === 0;

console.log("Profiles & admin");
await expectOk("owner profile auto-created as admin", () => q(`select role, providers from public.profiles where uid=$1`, [OWNER]),
  r => r.rows[0]?.role === "admin" && r.rows[0].providers[0] === "google.com");
await expectOk("email customer provider label is 'password'", () => q(`select providers from public.profiles where uid=$1`, [CUST]),
  r => r.rows[0]?.providers[0] === "password");
await expectOk("owner is_admin() = true", () => owner(() => q("select public.is_admin() a")), r => r.rows[0].a === true);
await expectOk("customer is_admin() = false", () => cust(() => q("select public.is_admin() a")), r => r.rows[0].a === false);
await expectDenied("customer makes self admin", () => cust(() => q(`update public.profiles set role='admin' where uid=$1`, [CUST])));
await expectDenied("customer writes own adminNote", () => cust(() => q(`update public.profiles set "adminNote"='VIP' where uid=$1`, [CUST])));
await expectOk("customer renames self + lastLoginAt forced to now()", () => cust(() =>
  q(`update public.profiles set name='Cust Two', "lastLoginAt"='2000-01-01' where uid=$1 returning "lastLoginAt"`, [CUST])),
  r => new Date(r.rows[0].lastLoginAt).getFullYear() > 2020);
await expectOk("customer lists profiles -> only own", () => cust(() => q(`select uid from public.profiles`)), r => r.rows.length === 1);
await expectOk("admin lists all profiles", () => owner(() => q(`select uid from public.profiles`)), r => r.rows.length === 4);
await expectOk("admin writes adminNote", () => owner(() => q(`update public.profiles set "adminNote"='VIP' where uid=$1`, [CUST])), r => r.affectedRows === 1);
await expectDenied("admin makes owner inactive", () => owner(() => q(`update public.profiles set status='suspended' where uid=$1`, [OWNER])));
await expectDenied("customer calls admin_set_role", () => cust(() => q(`select public.admin_set_role($1,'admin')`, [CUST])));

console.log("\nProducts");
await expectDenied("customer creates product", () => cust(() => q(`insert into public.products (id,sku,name,category,price,"oldPrice",image) values ('x','X','Hack','Rings',1,1,'i')`)));
await expectDenied("customer changes price", () => cust(() => q(`update public.products set price=1 where id='kundan-set'`)), none);
await expectOk("anon sees 8 active products", () => anon(() => q(`select id from public.products`)), r => r.rows.length === 8);
await expectOk("admin hides product", () => owner(() => q(`update public.products set active=false where id='gold-hoops'`)), r => r.affectedRows === 1);
await expectOk("anon no longer sees hidden product", () => anon(() => q(`select id from public.products`)), r => r.rows.length === 7);
await expectDenied("admin sets oldPrice below price", () => owner(() => q(`update public.products set "oldPrice"=1 where id='kundan-set'`)));
await expectDenied("admin creates product with bad id", () => owner(() => q(`insert into public.products (id,sku,name,category,price,"oldPrice",image) values ('bad id!','X','Name','Rings',1,1,'i')`)));

console.log("\nCategories");
const addCategory = (slug, name, extra = "") => q(`insert into public.categories (slug, name${extra ? ", image" : ""}) values ($1, $2${extra ? ", $3" : ""})`, extra ? [slug, name, extra] : [slug, name]);
await expectOk("anon reads the 6 starting categories", () => anon(() => q(`select slug from public.categories order by "sortOrder"`)),
  r => r.rows.map(c => c.slug).join() === "Necklaces,Earrings,Rings,Bracelets,Sets,Anklets");
await expectDenied("customer creates a category", () => cust(() => addCategory("Hack", "Hack")));
await expectDenied("anon creates a category", () => anon(() => addCategory("Hack", "Hack")));
await expectDenied("customer renames a category", () => cust(() => q(`update public.categories set name='Hacked' where slug='Rings'`)), none);
await expectDenied("customer deletes a category", () => cust(() => q(`delete from public.categories where slug='Rings'`)), none);
await expectOk("admin creates a category", () => owner(() => addCategory("Toe-rings", "Toe rings")), r => r.affectedRows === 1);
await expectOk("admin creates a second category", () => owner(() => addCategory("Brooches", "Brooches", "https://images.example.com/b.jpg")), r => r.affectedRows === 1);
await expectDenied("admin creates a category with a bad slug", () => owner(() => addCategory("toe rings!", "Toe rings 2")));
await expectDenied("admin creates a category with a name already used (any case)", () => owner(() => addCategory("Rings2", " rings ")));
await expectDenied("admin creates a category with an empty name", () => owner(() => addCategory("Blank", "   ")));
await expectDenied("admin sets a javascript: category picture", () => owner(() => addCategory("Js", "Js", "javascript:alert(1)")));
await expectDenied("admin sets an http category picture", () => owner(() => addCategory("Http", "Http", "http://images.example.com/a.jpg")));
await expectDenied("admin puts HTML in a category name", () => owner(() => addCategory("Html", "<b>Bold</b>")));
await expectOk("admin adds a product to the new category", () => owner(() =>
  q(`insert into public.products (id,sku,name,category,price,"oldPrice",image) values ('toe-ring-1','TR-1','Silver toe ring','Toe-rings',99,99,'i')`)),
  r => r.affectedRows === 1);
await expectDenied("admin adds a product to a category that doesn't exist", () => owner(() =>
  q(`insert into public.products (id,sku,name,category,price,"oldPrice",image) values ('watch-1','W-1','Watch','Watches',99,99,'i')`)));
await expectDenied("a category with products can't be deleted directly", () => owner(() => q(`delete from public.categories where slug='Toe-rings'`)));
await expectDenied("customer calls admin_delete_category", () => cust(() => q(`select public.admin_delete_category('Brooches')`)));
await expectDenied("deleting a category with products needs somewhere to move them", () => owner(() => q(`select public.admin_delete_category('Toe-rings')`)));
await expectDenied("products can't be moved into the category being deleted", () => owner(() => q(`select public.admin_delete_category('Toe-rings', 'Toe-rings')`)));
await expectDenied("products can't be moved into a category that doesn't exist", () => owner(() => q(`select public.admin_delete_category('Toe-rings', 'Watches')`)));
await expectOk("admin deletes a category, moving its products", async () => {
  const r = await owner(() => q(`select public.admin_delete_category('Toe-rings', 'Rings') n`));
  const p = await q(`select category from public.products where id='toe-ring-1'`);
  const c = await q(`select count(*)::int n from public.categories where slug='Toe-rings'`);
  return r.rows[0].n === 1 && p.rows[0].category === "Rings" && c.rows[0].n === 0;
}, ok => ok);
await q(`delete from public.products where id='toe-ring-1'`);
await expectDenied("customer reorders categories", () => cust(() => q(`select public.admin_reorder_categories(array['Rings'])`)));
await expectOk("admin reorders categories", async () => {
  await owner(() => q(`select public.admin_reorder_categories(array['Brooches','Rings','Necklaces','Earrings','Bracelets','Sets','Anklets'])`));
  return anon(() => q(`select slug from public.categories order by "sortOrder"`));
}, r => r.rows.map(c => c.slug).join() === "Brooches,Rings,Necklaces,Earrings,Bracelets,Sets,Anklets");
await expectOk("admin hides a category from the menu", () => owner(() => q(`update public.categories set visible=false where slug='Brooches'`)), r => r.affectedRows === 1);
await expectOk("anon still reads a hidden category (its products and links still work)", () => anon(() => q(`select visible from public.categories where slug='Brooches'`)),
  r => r.rows[0]?.visible === false);

console.log("\nOrders");
const customer = { name: "Cust Two", phone: "+919876543210", address: "12 MG Road, Indiranagar", city: "Bengaluru", state: "Karnataka", pincode: "560038" };
let orderId;
await expectOk("customer places order; total from DB prices", async () => {
  const r = await cust(() => q(`select public.place_order($1,$2) o`, [customer,
    [{ productId: "kundan-set", quantity: 2 }, { productId: "pearl-drops", quantity: 1 }, { productId: "kundan-set", quantity: 1 }]]));
  orderId = r.rows[0].o.id; return r;
}, r => Number(r.rows[0].o.total) === 899 * 3 + 249 && r.rows[0].o.itemsCount === 4 && Number(r.rows[0].o.deliveryCharge) === 0);
await expectOk("delivery is free on every order", () => anon(() => q(`select public.delivery_charge(799) a, public.delivery_charge(799.01) b, public.delivery_charge(100) c`)),
  r => Number(r.rows[0].a) === 0 && Number(r.rows[0].b) === 0 && Number(r.rows[0].c) === 0);
await expectOk("order has 2 merged line items", () => owner(() => q(`select * from public.order_items where "orderId"=$1`, [orderId])), r => r.rows.length === 2);
await expectDenied("order hidden product", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "gold-hoops", quantity: 1 }]])));
await expectDenied("order more than stock", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "ruby-choker-set", quantity: 5 }]])));
await expectDenied("order quantity 11", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 11 }]])));
await expectDenied("order bad phone", () => cust(() => q(`select public.place_order($1,$2)`, [{ ...customer, phone: "+911234" }, [{ productId: "dainty-chain", quantity: 1 }]])));
await expectDenied("unverified user orders", () => as(UNVERIFIED, "new@example.com", () => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 1 }]])));
await expectDenied("anon orders", () => anon(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 1 }]])));
const guest = { ...customer, email: "Guest@Example.com", paymentMethod: "UPI" };
let guestOrder;
await expectOk("guest places order without an account", async () => {
  const r = await anon(() => q(`select public.place_guest_order($1,$2) o`, [guest, [{ productId: "pearl-drops", quantity: 1 }]]));
  guestOrder = r.rows[0].o; return r;
}, r => Number(r.rows[0].o.total) === 249 && r.rows[0].o.guestKey && Number(r.rows[0].o.discount) === 0);
await expectOk("guest order has no user and a lower-cased email", () => owner(() => q(`select "userId","userEmail","paymentMethod" from public.orders where id=$1`, [guestOrder.id])),
  r => r.rows[0].userId === null && r.rows[0].userEmail === "guest@example.com" && r.rows[0].paymentMethod === "UPI");
await expectOk("anon can't read the guest order", () => anon(() => q(`select id from public.orders`)).catch(() => ({ rows: [] })), r => r.rows.length === 0);
await expectOk("customers can't see guest orders", () => other(() => q(`select id from public.orders where id=$1`, [guestOrder.id])), r => r.rows.length === 0);
await expectOk("customer can't cancel a guest order", () => other(() => q(`update public.orders set status='cancelled' where id=$1`, [guestOrder.id])), r => r.affectedRows === 0);
await expectDenied("guest order with bad email", () => anon(() => q(`select public.place_guest_order($1,$2)`, [{ ...guest, email: "not-an-email" }, [{ productId: "pearl-drops", quantity: 1 }]])));
await expectDenied("guest order with bad phone", () => anon(() => q(`select public.place_guest_order($1,$2)`, [{ ...guest, phone: "+911234", email: "g2@example.com" }, [{ productId: "pearl-drops", quantity: 1 }]])));
await expectDenied("guest order more than stock", () => anon(() => q(`select public.place_guest_order($1,$2)`, [guest, [{ productId: "ruby-choker-set", quantity: 5 }]])));
await expectOk("guest places 2nd and 3rd orders", async () => {
  await anon(() => q(`select public.place_guest_order($1,$2)`, [guest, [{ productId: "pearl-drops", quantity: 1 }]]));
  return anon(() => q(`select public.place_guest_order($1,$2)`, [guest, [{ productId: "pearl-drops", quantity: 1 }]]));
});
await expectDenied("guest's 4th open order in a day", () => anon(() => q(`select public.place_guest_order($1,$2)`, [guest, [{ productId: "pearl-drops", quantity: 1 }]])));
await expectOk("admin cancels the test guest orders", () => owner(() => q(`update public.orders set status='cancelled' where "userId" is null`)), r => r.affectedRows === 3);
await expectDenied("customer inserts order directly", () => cust(() => q(`insert into public.orders ("orderNumber","userId","userEmail","customerName","customerPhone","customerAddress","customerCity","customerState","customerPincode","itemsSummary","itemsCount",total) values ('JWL-1',$1,'c','Cu','+919876543210','1234567890','Ci','St','560038','x',1,1)`, [CUST])));
await expectOk("other customer can't see the order", () => other(() => q(`select id from public.orders`)), r => r.rows.length === 0);
await expectDenied("customer changes order total", () => cust(() => q(`update public.orders set total=1 where id=$1`, [orderId])));
await expectOk("admin confirms order & deducts stock", () => owner(() => q(`select public.admin_confirm_order($1, 'Packed')`, [orderId])));
await expectOk("stock deducted (18-3, 24-1)", () => owner(() => q(`select id, stock from public.products where id in ('kundan-set','pearl-drops') order by id`)),
  r => r.rows[0].stock === 15 && r.rows[1].stock === 23);
await expectDenied("deduct twice", () => owner(() => q(`select public.admin_confirm_order($1)`, [orderId])));
await expectDenied("customer cancels confirmed order", () => cust(() => q(`update public.orders set status='cancelled' where id=$1`, [orderId])));
let order2;
await expectOk("customer places 2nd order", async () => {
  const r = await cust(() => q(`select public.place_order($1,$2) o`, [customer, [{ productId: "crystal-ring", quantity: 1 }]]));
  order2 = r.rows[0].o.id; return r;
});
await expectOk("small order has free delivery", () => cust(() => q(`select total, "deliveryCharge" from public.orders where id=$1`, [order2])),
  r => Number(r.rows[0].deliveryCharge) === 0 && Number(r.rows[0].total) === 299);
await expectDenied("customer adds a delivery charge", () => cust(() => q(`update public.orders set "deliveryCharge"=1 where id=$1`, [order2])));
await expectOk("server records an order email once", async () => {
  await q(`insert into public.order_emails ("orderId", kind) values ($1, 'customer-placed')`, [order2]);
  return q(`select count(*)::int n from public.order_emails where "orderId"=$1`, [order2]);
}, r => r.rows[0].n === 1);
await expectDenied("same order email can't be recorded twice", () => q(`insert into public.order_emails ("orderId", kind) values ($1, 'customer-placed')`, [order2]));
await expectDenied("order email kind must be known", () => q(`insert into public.order_emails ("orderId", kind) values ($1, 'hack')`, [order2]));
await expectDenied("customer reads order email log", () => cust(() => q(`select * from public.order_emails`)));
await expectDenied("customer fakes order email record", () => cust(() => q(`insert into public.order_emails ("orderId", kind) values ($1, 'customer-shipped')`, [order2])));
await expectDenied("admin reads order email log", () => owner(() => q(`select * from public.order_emails`)));
await expectOk("customer cancels placed order", () => cust(() => q(`update public.orders set status='cancelled' where id=$1`, [order2])), r => r.affectedRows === 1);
await expectDenied("other customer cancels it", () => other(() => q(`update public.orders set status='cancelled' where id=$1`, [order2])), none);
await expectOk("admin deletes order; items cascade", async () => {
  await owner(() => q(`delete from public.orders where id=$1`, [order2]));
  return owner(() => q(`select count(*)::int n from public.order_items where "orderId"=$1`, [order2]));
}, r => r.rows[0].n === 0);

console.log("\nReviews");
const rid = `kundan-set_${CUST}`;
await expectOk("customer writes review; 'approved' forced to pending", () => cust(() =>
  q(`insert into public.reviews (id,"productId","productName","userId","userName",rating,comment,status) values ($1,'kundan-set','Kundan',$2,'Cust',5,'Lovely!','approved') returning status`, [rid, CUST])),
  r => r.rows[0].status === "pending");
await expectDenied("review under another user's id", () => other(() =>
  q(`insert into public.reviews (id,"productId","productName","userId","userName",rating,comment) values ($1,'kundan-set','Kundan',$2,'X',1,'Bad!')`, [rid, CUST])));
await expectOk("anon can't see pending review", () => anon(() => q(`select id from public.reviews`)), r => r.rows.length === 0);
await expectDenied("author sets store reply", () => cust(() => q(`update public.reviews set "adminReply"='Official!' where id=$1`, [rid])));
await expectOk("admin approves review", () => owner(() => q(`update public.reviews set status='approved' where id=$1`, [rid])), r => r.affectedRows === 1);
await expectOk("product reviewCount=1, rating=5.0", () => anon(() => q(`select rating, "reviewCount" from public.products where id='kundan-set'`)),
  r => r.rows[0].reviewCount === 1 && r.rows[0].rating === "5.0");
await expectOk("anon sees approved review", () => anon(() => q(`select id from public.reviews`)), r => r.rows.length === 1);
await expectOk("admin replies", () => owner(() => q(`update public.reviews set "adminReply"='Thank you!' where id=$1`, [rid])), r => r.affectedRows === 1);
await expectDenied("admin edits customer's comment", () => owner(() => q(`update public.reviews set comment='Edited by admin' where id=$1`, [rid])));
await expectOk("author edits -> back to pending, count 0", async () => {
  await cust(() => q(`update public.reviews set rating=3, comment='Okay actually', status='approved' where id=$1`, [rid]));
  return owner(() => q(`select r.status, p."reviewCount" from public.reviews r join public.products p on p.id=r."productId" where r.id=$1`, [rid]));
}, r => r.rows[0].status === "pending" && r.rows[0].reviewCount === 0);

console.log("\nSubscribers, settings, suspension, roles");
await expectOk("customer subscribes (upsert, ignore dup)", () => cust(() =>
  q(`insert into public.subscribers (id,email,"userId",status) values ($1,'c@x.com',$1,'active') on conflict (id) do nothing`, [CUST])));
await expectOk("re-subscribe is a no-op, not an error", () => cust(() =>
  q(`insert into public.subscribers (id,email,"userId",status) values ($1,'c@x.com',$1,'active') on conflict (id) do nothing`, [CUST])));
await expectOk("customer can't list other subscribers", () => other(() => q(`select * from public.subscribers`)), r => r.rows.length === 0);
await expectDenied("customer changes settings", () => cust(() => q(`update public.settings set "codEnabled"=false`)), none);
await expectOk("anon reads settings", () => anon(() => q(`select * from public.settings`)), r => r.rows.length === 1);
await expectOk("admin suspends customer", () => owner(() => q(`update public.profiles set status='suspended' where uid=$1`, [CUST])), r => r.affectedRows === 1);
await expectDenied("suspended customer orders", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 1 }]])));
await expectDenied("suspended customer edits review", () => cust(() => q(`update public.reviews set comment='Again edited' where id=$1`, [rid])));
await expectOk("admin grants admin to other", () => owner(() => q(`select public.admin_set_role($1,'admin')`, [OTHER])));
await expectOk("other is now admin", () => other(() => q("select public.is_admin() a")), r => r.rows[0].a === true);
await expectDenied("new admin revokes owner", () => other(() => q(`select public.admin_set_role($1,'customer')`, [OWNER])));
await expectOk("owner revokes other", () => owner(() => q(`select public.admin_set_role($1,'customer')`, [OTHER])));
await expectOk("other no longer admin", () => other(() => q("select public.is_admin() a")), r => r.rows[0].a === false);
await expectOk("admin pauses COD", () => owner(() => q(`update public.settings set "codEnabled"=false where id='store'`)), r => r.affectedRows === 1);
await expectDenied("order while COD paused", () => other(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 1 }]])));
await expectDenied("unknown payment method", () => other(() => q(`select public.place_order($1,$2)`, [{ ...customer, paymentMethod: "Card" }, [{ productId: "dainty-chain", quantity: 1 }]])));
let upiOrder;
await expectOk("UPI order still works while COD is paused", async () => {
  const r = await other(() => q(`select public.place_order($1,$2) o`, [{ ...customer, paymentMethod: "UPI" }, [{ productId: "dainty-chain", quantity: 1 }]]));
  upiOrder = r.rows[0].o.id; return r;
}, r => r.rows[0].o.paymentMethod === "UPI");
await expectOk("UPI order is saved as UPI", () => owner(() => q(`select "paymentMethod" from public.orders where id=$1`, [upiOrder])), r => r.rows[0].paymentMethod === "UPI");
await expectDenied("customer switches the order to cash", () => other(() => q(`update public.orders set "paymentMethod"='Cash on Delivery' where id=$1`, [upiOrder])));
await expectOk("customer cancels the UPI order", () => other(() => q(`update public.orders set status='cancelled' where id=$1`, [upiOrder])), r => r.affectedRows === 1);

console.log("\nStore owners (kept only in the database)");
const OWNER2 = "00000000-0000-0000-0000-000000000005";
await signUp(OWNER2, "DynoAryan@gmail.com"); // case differs on purpose: emails are compared normalised
const owner2 = fn => as(OWNER2, "dynoaryan@gmail.com", fn);
await expectOk("second owner profile auto-created as admin", () => q(`select role from public.profiles where uid=$1`, [OWNER2]),
  r => r.rows[0]?.role === "admin");
await expectOk("second owner is_admin() = true", () => owner2(() => q("select public.is_admin() a")), r => r.rows[0].a === true);
await expectDenied("customer reads store_owners", () => cust(() => q(`select * from public.store_owners`)));
await expectDenied("customer adds self to store_owners", () => cust(() => q(`insert into public.store_owners (email) values ('cust@example.com')`)));
await expectDenied("admin adds owner from the browser", () => owner(() => q(`insert into public.store_owners (email) values ('x@example.com')`)));
await expectDenied("customer probes is_owner_email", () => cust(() => q(`select public.is_owner_email('dynoaryan@gmail.com')`)));
await expectOk("customer gets no answer from is_owner_uid", () => cust(() => q(`select public.is_owner_uid($1) a`, [OWNER2])), r => r.rows[0].a === false);
await expectDenied("customer lists owner ids", () => cust(() => q(`select * from public.admin_owner_uids()`)));
await expectOk("admin lists owner ids", () => owner(() => q(`select * from public.admin_owner_uids() id`)),
  r => r.rows.length === 2 && r.rows.some(x => x.id === OWNER2));
await expectDenied("owner revokes the other owner", () => owner(() => q(`select public.admin_set_role($1,'customer')`, [OWNER2])));
await expectDenied("owner makes the other owner inactive", () => owner(() => q(`update public.profiles set status='suspended' where uid=$1`, [OWNER2])));
await expectDenied("owner deletes the other owner's profile", () => owner(() => q(`delete from public.profiles where uid=$1`, [OWNER2])), none);
await signUp("00000000-0000-0000-0000-000000000006", "dynoaryan@gmail.com.evil.test", false);
await expectOk("look-alike unconfirmed email is not admin", () => as("00000000-0000-0000-0000-000000000006", "dynoaryan@gmail.com.evil.test",
  () => q("select public.is_admin() a")), r => r.rows[0].a === false);
await expectOk("table normalises typed emails", () => q(`insert into public.store_owners (email) values ('  New.Owner@Example.com ') returning email`),
  r => r.rows[0].email === "new.owner@example.com");

console.log("\nProduct photos (Storage)");
await expectOk("product-images bucket is public, 5 MB, images only", () => q(`select public, file_size_limit, allowed_mime_types from storage.buckets where id='product-images'`),
  r => r.rows[0]?.public === true && Number(r.rows[0].file_size_limit) === 5242880 && r.rows[0].allowed_mime_types.length === 3);
await expectOk("admin uploads a photo", () => owner(() => q(`insert into storage.objects (bucket_id, name) values ('product-images', 'products/a.jpg')`)), r => r.affectedRows === 1);
await expectDenied("customer uploads a photo", () => other(() => q(`insert into storage.objects (bucket_id, name) values ('product-images', 'products/b.jpg')`)));
await expectDenied("anon uploads a photo", () => anon(() => q(`insert into storage.objects (bucket_id, name) values ('product-images', 'products/c.jpg')`)));
await expectDenied("customer deletes a photo", () => other(() => q(`delete from storage.objects where name='products/a.jpg'`)), none);
await expectDenied("customer overwrites a photo", () => other(() => q(`update storage.objects set name='products/x.jpg' where name='products/a.jpg'`)), none);
await expectOk("anon can see the photo", () => anon(() => q(`select name from storage.objects where bucket_id='product-images'`)), r => r.rows.length === 1);
await expectOk("admin deletes a photo", () => owner(() => q(`delete from storage.objects where name='products/a.jpg'`)), r => r.affectedRows === 1);

console.log("\nNewsletter (guests)");
await expectOk("anon subscribes", () => anon(() => q(`select public.subscribe_newsletter('  Guest@Example.com ')`)));
await expectOk("anon subscribes twice (ignored)", () => anon(() => q(`select public.subscribe_newsletter('guest@example.com')`)));
await expectDenied("anon subscribes a bad email", () => anon(() => q(`select public.subscribe_newsletter('not-an-email')`)));
await expectDenied("anon reads the signup list", () => anon(() => q(`select * from public.newsletter_signups`)));
await expectDenied("anon inserts directly", () => anon(() => q(`insert into public.newsletter_signups (email) values ('x@example.com')`)));
await expectOk("customer can't read the signup list", () => other(() => q(`select * from public.newsletter_signups`)), r => r.rows.length === 0);
await expectOk("admin reads one normalised signup", () => owner(() => q(`select email from public.newsletter_signups`)),
  r => r.rows.length === 1 && r.rows[0].email === "guest@example.com");
await expectDenied("customer deletes a signup", () => other(() => q(`delete from public.newsletter_signups`)), none);
await expectOk("admin removes a signup", () => owner(() => q(`delete from public.newsletter_signups where email='guest@example.com'`)), r => r.affectedRows === 1);

console.log("\nOrder email bookkeeping");
await expectDenied("customer marks own order as emailed", () => cust(() => q(`update public.orders set "notifiedAt"=now() where id=$1`, [orderId])));
await expectDenied("admin marks order as emailed", () => owner(() => q(`update public.orders set "notifiedAt"=now() where id=$1`, [orderId])));
await expectOk("service role (Edge Function) marks order as emailed", async () => {
  await q("select set_config('request.jwt.claims', '', false)"); // service role: no signed-in user
  return q(`update public.orders set "notifiedAt"=now() where id=$1 and "notifiedAt" is null`, [orderId]);
}, r => r.affectedRows === 1);

console.log("\nSaved bags (carts)");
const upsertCart = items => q(
  `insert into public.carts (items) values ($1) on conflict (uid) do update set items = excluded.items returning *`, [items]);
await expectOk("customer saves own bag", () => cust(() => upsertCart({ "kundan-set": 2, "pearl-drops": 1 })),
  r => r.rows[0]?.uid === CUST);
await expectOk("customer updates own bag (upsert)", () => cust(() => upsertCart({ "kundan-set": 3 })),
  r => r.rows[0]?.items["kundan-set"] === 3 && !("pearl-drops" in r.rows[0].items));
await expectOk("customer reads own bag", () => cust(() => q(`select items from public.carts`)),
  r => r.rows.length === 1 && r.rows[0].items["kundan-set"] === 3);
await expectOk("other customer can't see it", () => other(() => q(`select * from public.carts`)), r => r.rows.length === 0);
await expectOk("admin can't see it", () => owner(() => q(`select * from public.carts`)), r => r.rows.length === 0);
await expectDenied("other customer changes it", () => other(() => q(`update public.carts set items='{}' where uid=$1`, [CUST])), none);
await expectDenied("other customer deletes it", () => other(() => q(`delete from public.carts where uid=$1`, [CUST])), none);
await expectDenied("other customer writes a bag for someone else", () => other(() =>
  q(`insert into public.carts (uid, items) values ($1, '{}')`, [CUST])));
await expectDenied("customer moves own bag to another account", () => cust(() => q(`update public.carts set uid=$1`, [OTHER])));
await expectDenied("anon reads bags", () => anon(() => q(`select * from public.carts`)));
await expectDenied("anon saves a bag", () => anon(() => q(`insert into public.carts (uid, items) values ($1, '{}')`, [CUST])));
for (const [label, items] of [
  ["quantity 11", { "kundan-set": 11 }],
  ["quantity 0", { "kundan-set": 0 }],
  ["quantity 1.5", { "kundan-set": 1.5 }],
  ["quantity as text", { "kundan-set": "2" }],
  ["bad product id", { "bad id!": 1 }],
  ["a list instead of an object", [1, 2]],
  ["51 products", Object.fromEntries(Array.from({ length: 51 }, (_, i) => [`p${i}`, 1]))]
]) {
  await expectDenied(`bag with ${label}`, () => cust(() => upsertCart(items)));
}
await expectOk("updatedAt set by the database", () => cust(() =>
  q(`update public.carts set "updatedAt"='2000-01-01' returning "updatedAt"`)),
  r => new Date(r.rows[0].updatedAt).getFullYear() > 2020);
await expectOk("customer empties own bag", () => cust(() => upsertCart({})), r => Object.keys(r.rows[0].items).length === 0);

console.log("\nDefault delivery address");
const home = { name: "Cust Two", phone: "+919876543210", address: "12 MG Road, Indiranagar", city: "Bengaluru", state: "Karnataka", pincode: "560038" };
const saveAddress = a => q(
  `insert into public.saved_addresses (name, phone, address, city, state, pincode) values ($1,$2,$3,$4,$5,$6)
   on conflict (uid) do update set name=excluded.name, phone=excluded.phone, address=excluded.address,
     city=excluded.city, state=excluded.state, pincode=excluded.pincode returning *`,
  [a.name, a.phone, a.address, a.city, a.state, a.pincode]);
await expectOk("customer saves default address", () => cust(() => saveAddress(home)), r => r.rows[0]?.uid === CUST);
await expectOk("customer updates it (upsert)", () => cust(() => saveAddress({ ...home, city: "Mysuru" })),
  r => r.rows[0]?.city === "Mysuru");
await expectOk("customer reads own address", () => cust(() => q(`select city from public.saved_addresses`)),
  r => r.rows.length === 1 && r.rows[0].city === "Mysuru");
await expectOk("other customer can't see it", () => other(() => q(`select * from public.saved_addresses`)), r => r.rows.length === 0);
await expectOk("admin can't see it", () => owner(() => q(`select * from public.saved_addresses`)), r => r.rows.length === 0);
await expectDenied("other customer changes it", () => other(() => q(`update public.saved_addresses set city='X' where uid=$1`, [CUST])), none);
await expectDenied("other customer deletes it", () => other(() => q(`delete from public.saved_addresses where uid=$1`, [CUST])), none);
await expectDenied("other customer saves one for someone else", () => other(() =>
  q(`insert into public.saved_addresses (uid,name,phone,address,city,state,pincode) values ($1,$2,$3,$4,$5,$6,$7)`,
    [CUST, home.name, home.phone, home.address, home.city, home.state, home.pincode])));
await expectDenied("anon reads addresses", () => anon(() => q(`select * from public.saved_addresses`)));
for (const [label, a] of [
  ["a bad phone", { ...home, phone: "12345" }],
  ["a phone without +91", { ...home, phone: "9876543210" }],
  ["a short address", { ...home, address: "short" }],
  ["a 5-digit PIN code", { ...home, pincode: "56003" }],
  ["a PIN code starting with 0", { ...home, pincode: "056003" }],
  ["a 1-letter name", { ...home, name: "A" }]
]) {
  await expectDenied(`address with ${label}`, () => cust(() => saveAddress(a)));
}
await expectOk("customer removes own address", () => cust(() => q(`delete from public.saved_addresses`)), r => r.affectedRows === 1);

console.log("\nPromo campaigns and codes");
// Earlier sections paused COD and made the customer inactive; undo that as the service role.
const service = async fn => { await db.exec("reset role"); await q("select set_config('request.jwt.claims', '', false)"); return fn(); };
await service(() => q(`update public.settings set "codEnabled"=true where id='store'`));
await service(() => q(`update public.profiles set status='active' where uid=$1`, [CUST]));
const owner2Customer = owner2; // a second verified account that can shop
const saveCampaign = (id, c) => q(`select public.admin_save_campaign($1, $2) id`, [id, c]);
const issue = (cid, count, max, code = null) => q(`select * from public.admin_issue_promo_codes($1,$2,$3,$4) code`, [cid, count, max, code]);
const check = (code, items) => q(`select public.check_promo_code($1,$2) r`, [code, items]);
const order = (items, code) => q(`select public.place_order($1,$2,$3) o`, [customer, items, code]);
const kundan1 = [{ productId: "kundan-set", quantity: 1 }];
const diwali = { name: "  Diwali​   Sale\n", description: "Festive <b>offer</b>", discountType: "percent",
  discountValue: 10, maxDiscount: 200, minOrderValue: 500, perCustomerLimit: 1 };
let campId;

await expectDenied("customer creates a campaign", () => cust(() => saveCampaign(null, diwali)));
await expectDenied("anon creates a campaign", () => anon(() => saveCampaign(null, diwali)));
await expectDenied("admin inserts a campaign directly", () => owner(() =>
  q(`insert into public.campaigns (name, "discountType", "discountValue", status, "startedAt") values ('Hack','percent',90,'active',now())`)));
for (const [label, c] of [
  ["95% off", { ...diwali, discountValue: 95 }],
  ["0% off", { ...diwali, discountValue: 0 }],
  ["a fractional percent", { ...diwali, discountValue: 10.5 }],
  ["a text discount", { ...diwali, discountValue: "ten" }],
  ["a fixed discount above the minimum order", { ...diwali, discountType: "fixed", discountValue: 500, minOrderValue: 500 }],
  ["an unknown discount type", { ...diwali, discountType: "free" }],
  ["a 1-letter name", { ...diwali, name: "A" }],
  ["a name of invisible characters", { ...diwali, name: "​​​" }],
  ["an end date in the past", { ...diwali, endsAt: "2001-01-01T00:00:00Z" }],
  ["a bad end date", { ...diwali, endsAt: "tomorrow-ish" }],
  ["200 uses per customer", { ...diwali, perCustomerLimit: 200 }],
  ["not an object", [1, 2]]
]) {
  await expectDenied(`campaign with ${label}`, () => owner(() => saveCampaign(null, c)));
}
await expectOk("admin creates a draft campaign; name cleaned", async () => {
  const r = await owner(() => saveCampaign(null, diwali));
  campId = r.rows[0].id;
  return owner(() => q(`select name, status from public.campaigns where id=$1`, [campId]));
}, r => r.rows[0].name === "Diwali Sale" && r.rows[0].status === "draft");
await expectOk("customer can't see campaigns", () => cust(() => q(`select * from public.campaigns`)), r => r.rows.length === 0);
await expectDenied("customer changes a campaign directly", () => cust(() => q(`update public.campaigns set "discountValue"=90`)));

await expectOk("admin issues a named code (normalised)", () => owner(() => issue(campId, 1, 2, " diwali 25 ")),
  r => r.rows.length === 1 && r.rows[0].code === "DIWALI25");
await expectDenied("same code can't be issued twice", () => owner(() => issue(campId, 1, 5, "Diwali25")));
for (const bad of ["A!B@C", "AB", "-ABCD", "AB--CD", "X'; drop table orders;--", "A".repeat(33)]) {
  await expectDenied(`code "${bad.slice(0, 20)}" is refused`, () => owner(() => issue(campId, 1, 1, bad)));
}
await expectDenied("0 uses per code", () => owner(() => issue(campId, 1, 0, "ZEROUSE")));
await expectDenied("501 codes at once", () => owner(() => issue(campId, 501, 1)));
let randomCodes;
await expectOk("admin issues 5 random single-use codes", async () => {
  const r = await owner(() => issue(campId, 5, 1));
  randomCodes = r.rows.map(x => x.code);
  return r;
}, r => r.rows.length === 5 && new Set(randomCodes).size === 5
  && randomCodes.every(c => /^[A-HJ-NP-Z2-9]{5}-[A-HJ-NP-Z2-9]{5}$/.test(c)));
await expectDenied("customer issues codes", () => cust(() => issue(campId, 1, 100, "FREEBIE")));
await expectDenied("customer inserts a code directly", () => cust(() =>
  q(`insert into public.promo_codes ("campaignId", code) values ($1, 'HACKED')`, [campId])));
await expectOk("customer can't see codes", () => cust(() => q(`select * from public.promo_codes`)), r => r.rows.length === 0);
await expectDenied("customer calls the internal checker", () => cust(() => q(`select public.promo_evaluate('DIWALI25', $1, 1000, false)`, [CUST])));
await expectDenied("customer calls the code generator", () => cust(() => q(`select public.generate_promo_code()`)));

await expectOk("code of a draft campaign doesn't work", () => cust(() => check("DIWALI25", kundan1)),
  r => r.rows[0].r.ok === false && /isn't valid/.test(r.rows[0].r.message));
await expectDenied("customer starts the campaign", () => cust(() => q(`select public.admin_start_campaign($1)`, [campId])));
await expectOk("admin starts the campaign", () => owner(() => q(`select public.admin_start_campaign($1)`, [campId])));
await expectDenied("start it twice", () => owner(() => q(`select public.admin_start_campaign($1)`, [campId])));

await expectOk("customer checks the code: 10% of ₹899 = ₹89, no internal ids", () => cust(() => check("diwali25", kundan1)), r => {
  const x = r.rows[0].r;
  return x.ok && x.eligible && Number(x.discount) === 89 && x.code === "DIWALI25"
    && x.label === "10% off (up to ₹200) on orders of ₹500 or more" && !("codeId" in x) && !("campaignId" in x);
});
await expectOk("small bag: code valid but below the minimum", () => cust(() => check("DIWALI25", [{ productId: "pearl-drops", quantity: 1 }])),
  r => r.rows[0].r.ok && r.rows[0].r.eligible === false && /Add ₹251 more/.test(r.rows[0].r.message));
await expectOk("a 64+ character code gets the same answer", () => cust(() => check("A".repeat(500), kundan1)), r => r.rows[0].r.ok === false);
await expectDenied("anon checks a code", () => anon(() => check("DIWALI25", kundan1)));
await expectDenied("unverified account checks a code", () => as(UNVERIFIED, "new@example.com", () => check("DIWALI25", kundan1)));

let promoOrder;
await expectOk("order with the code: total from the database", async () => {
  const r = await cust(() => order(kundan1, " diwali25 "));
  promoOrder = r.rows[0].o.id; return r;
}, r => Number(r.rows[0].o.discount) === 89 && Number(r.rows[0].o.total) === 899 - 89 && r.rows[0].o.promoCode === "DIWALI25");
await expectOk("order row keeps the code and discount", () => cust(() => q(`select discount, "promoCode", total from public.orders where id=$1`, [promoOrder])),
  r => Number(r.rows[0].discount) === 89 && r.rows[0].promoCode === "DIWALI25");
const countOrders = () => service(() => q(`select count(*)::int n from public.orders`));
const before = (await countOrders()).rows[0].n;
await expectOk("same customer can't use the offer twice; nothing saved", async () => {
  const r = await cust(() => order(kundan1, "DIWALI25"));
  const after = (await countOrders()).rows[0].n;
  if (after !== before) throw new Error("an order was saved");
  return r;
}, r => /already used this offer/.test(r.rows[0].o.promoError) && !r.rows[0].o.id);
await expectDenied("customer removes the discount from the order", () => cust(() => q(`update public.orders set discount=0, "promoCode"=null where id=$1`, [promoOrder])));
await expectDenied("admin changes the discount on an order", () => owner(() => q(`update public.orders set discount=500 where id=$1`, [promoOrder])));
await expectDenied("discount without a code is refused by the table", () => service(() => q(`update public.orders set "promoCode"=null where id=$1`, [promoOrder])));

await expectOk("another customer uses the code (2nd of 2 uses); delivery is free", () =>
  other(() => order([{ productId: "dainty-chain", quantity: 2 }], "DIWALI25")),
  r => Number(r.rows[0].o.discount) === 79 && Number(r.rows[0].o.deliveryCharge) === 0 && Number(r.rows[0].o.total) === 798 - 79);
await expectOk("code used up: same answer as an unknown code", () => owner2Customer(() => order(kundan1, "DIWALI25")),
  r => /isn't valid/.test(r.rows[0].o.promoError));
await expectOk("customer cancels the promo order", () => cust(() => q(`update public.orders set status='cancelled' where id=$1`, [promoOrder])), r => r.affectedRows === 1);
await expectOk("cancelling gave the use back", () => owner2Customer(() => order(kundan1, "DIWALI25")),
  r => Number(r.rows[0].o.discount) === 89);
await expectDenied("admin reopens the cancelled promo order", () => owner(() => q(`update public.orders set status='placed' where id=$1`, [promoOrder])));
await expectOk("both uses of the shared code are taken again", () => cust(() => check("DIWALI25", kundan1)),
  r => r.rows[0].r.ok === false);
await expectOk("after cancelling, the customer may use the offer again (single-use code)", () => cust(() => order(kundan1, randomCodes[0])),
  r => Number(r.rows[0].o.discount) === 89);
await expectOk("single-use code can't be used by someone else", () => other(() => check(randomCodes[0], kundan1)),
  r => r.rows[0].r.ok === false);

await expectOk("admin sees stats", () => owner(() => q(`select * from public.admin_campaign_stats() where "campaignId"=$1`, [campId])),
  r => r.rows[0].codesIssued === 6 && r.rows[0].codesActive === 6 && r.rows[0].redemptions === 3 && Number(r.rows[0].discountGiven) === 89 + 79 + 89);
await expectDenied("customer reads stats", () => cust(() => q(`select * from public.admin_campaign_stats()`)));
await expectOk("admin lists codes with uses", () => owner(() => q(`select * from public.admin_campaign_codes($1)`, [campId])),
  r => r.rows.length === 6 && r.rows.find(x => x.code === "DIWALI25").used === 2);
await expectDenied("customer lists codes", () => cust(() => q(`select * from public.admin_campaign_codes($1)`, [campId])));

const codeId = c => service(() => q(`select id from public.promo_codes where code=$1`, [c])).then(r => r.rows[0].id);
const revokeMe = await codeId(randomCodes[1]);
await expectDenied("customer revokes a code", () => cust(() => q(`select public.admin_revoke_promo_code($1)`, [revokeMe])));
await expectOk("admin revokes a code with a cleaned reason", async () => {
  await owner(() => q(`select public.admin_revoke_promo_code($1, $2)`, [revokeMe, " Leaked‮ on   social "]));
  return owner(() => q(`select status, "revokeReason", "revokedAt" from public.promo_codes where id=$1`, [revokeMe]));
}, r => r.rows[0].status === "revoked" && r.rows[0].revokeReason === "Leaked on social" && r.rows[0].revokedAt);
await expectDenied("revoke it twice", () => owner(() => q(`select public.admin_revoke_promo_code($1)`, [revokeMe])));
await expectOk("revoked code doesn't work", () => other(() => check(randomCodes[1], kundan1)), r => r.rows[0].r.ok === false);
await expectDenied("admin un-revokes a code directly", () => owner(() => q(`update public.promo_codes set status='active', "revokedAt"=null where id=$1`, [revokeMe])));

await expectDenied("change the discount of a running campaign", () => owner(() => saveCampaign(campId, { ...diwali, discountValue: 50 })));
await expectOk("rename a running campaign", () => owner(() => saveCampaign(campId, { ...diwali, name: "Diwali Sale 2026" })));

await expectDenied("customer closes the campaign", () => cust(() => q(`select public.admin_close_campaign($1)`, [campId])));
await expectOk("admin closes the campaign; its 5 active codes are revoked", () => owner(() => q(`select public.admin_close_campaign($1, 'Festival over') n`, [campId])),
  r => r.rows[0].n === 5);
await expectOk("all its codes are now revoked", () => owner(() => q(`select count(*)::int n from public.promo_codes where "campaignId"=$1 and status='active'`, [campId])),
  r => r.rows[0].n === 0);
await expectOk("closed campaign's code doesn't work", () => other(() => order(kundan1, randomCodes[2])), r => /isn't valid/.test(r.rows[0].o.promoError));
await expectDenied("close it twice", () => owner(() => q(`select public.admin_close_campaign($1)`, [campId])));
await expectDenied("restart a closed campaign", () => owner(() => q(`select public.admin_start_campaign($1)`, [campId])));
await expectDenied("issue codes for a closed campaign", () => owner(() => issue(campId, 1, 1)));
await expectDenied("edit a closed campaign", () => owner(() => saveCampaign(campId, diwali)));
await expectOk("orders placed before closing keep their discount", () => cust(() => q(`select discount from public.orders where "promoCode"=$1`, [randomCodes[0]])),
  r => Number(r.rows[0].discount) === 89);

let flatId;
await expectOk("fixed ₹100 off orders of ₹1000+", async () => {
  flatId = (await owner(() => saveCampaign(null, { name: "Flat 100", discountType: "fixed", discountValue: 100, maxDiscount: 999, minOrderValue: 1000 }))).rows[0].id;
  await owner(() => q(`select public.admin_start_campaign($1)`, [flatId]));
  await owner(() => issue(flatId, 1, 100, "FLAT100"));
  return other(() => order([{ productId: "kundan-set", quantity: 2 }], "flat100"));
}, r => Number(r.rows[0].o.discount) === 100 && Number(r.rows[0].o.total) === 1798 - 100);
await expectOk("fixed campaign ignores a largest-discount cap", () => owner(() => q(`select "maxDiscount" from public.campaigns where id=$1`, [flatId])),
  r => r.rows[0].maxDiscount === null);
await expectOk("campaign past its end date stops working", async () => {
  await service(() => q(`update public.campaigns set "endsAt"=now() - interval '1 minute' where id=$1`, [flatId]));
  return owner2Customer(() => check("FLAT100", [{ productId: "kundan-set", quantity: 2 }]));
}, r => r.rows[0].r.ok === false);

await service(() => q(`delete from public.promo_attempts`));
await expectOk("10 wrong codes are answered normally", async () => {
  let r;
  for (let i = 0; i < 10; i++) r = await other(() => check(`WRONG${i}X`, kundan1));
  return r;
}, r => /isn't valid/.test(r.rows[0].r.message));
await expectOk("11th try: told to wait", () => other(() => check("WRONGXX", kundan1)), r => /Too many/.test(r.rows[0].r.message));
await expectOk("checkout with a code is also refused while locked out", () => other(() => order(kundan1, "ANYCODE")),
  r => /Too many/.test(r.rows[0].o.promoError));
await expectOk("other customers aren't affected", () => cust(() => check("WRONG1X", kundan1)), r => /isn't valid/.test(r.rows[0].r.message));
await expectOk("checkout without a code still works while locked out", () => other(() => order(kundan1, null)),
  r => Number(r.rows[0].o.discount) === 0 && r.rows[0].o.promoCode === null);
await expectDenied("customer clears own attempt count", () => other(() => q(`delete from public.promo_attempts`)));
await expectDenied("customer reads redemptions", () => cust(() => q(`select * from public.promo_redemptions`)), none);

console.log("\nConfirming needs stock");
await service(() => q(`insert into public.products (id,sku,name,category,price,"oldPrice",image,stock,active) values ('last-one','LAST-1','Last One','Rings',1,1,'i',1,true)`));
const lastOne = [{ productId: "last-one", quantity: 1 }];
const firstOrder = (await cust(() => order(lastOne, null))).rows[0].o.id;
const secondOrder = (await other(() => order(lastOne, null))).rows[0].o.id;
await expectOk("both customers ordered the last piece", () => q(`select count(*)::int n from public.orders where id in ($1,$2)`, [firstOrder, secondOrder]), r => r.rows[0].n === 2);
await expectOk("first order confirmed; stock now 0", async () => {
  await owner(() => q(`select public.admin_confirm_order($1)`, [firstOrder]));
  return q(`select stock from public.products where id='last-one'`);
}, r => r.rows[0].stock === 0);
await expectDenied("second order can't be confirmed without stock", () => owner(() => q(`select public.admin_confirm_order($1)`, [secondOrder])));
await expectDenied("second order can't be marked confirmed directly", () => owner(() => q(`update public.orders set status='confirmed' where id=$1`, [secondOrder])));
await expectDenied("second order can't be marked shipped directly", () => owner(() => q(`update public.orders set status='shipped' where id=$1`, [secondOrder])));
await expectDenied("admin can't set the stock flag by hand", () => owner(() => q(`update public.orders set "stockDeducted"=true where id=$1`, [secondOrder])));
await expectOk("stock unchanged and order still placed after refusals", () => q(`select (select stock from public.products where id='last-one') s, (select status from public.orders where id=$1) st`, [secondOrder]),
  r => r.rows[0].s === 0 && r.rows[0].st === "placed");
await expectOk("admin can still change notes on a placed order", () => owner(() => q(`update public.orders set notes='waiting for stock' where id=$1`, [secondOrder])), r => r.affectedRows === 1);
await expectOk("after restocking, the second order confirms", async () => {
  await owner(() => q(`update public.products set stock=1 where id='last-one'`));
  await owner(() => q(`select public.admin_confirm_order($1)`, [secondOrder]));
  return q(`select (select stock from public.products where id='last-one') s, (select status from public.orders where id=$1) st`, [secondOrder]);
}, r => r.rows[0].s === 0 && r.rows[0].st === "confirmed");
await expectOk("confirmed order can then be shipped", () => owner(() => q(`update public.orders set status='shipped' where id=$1`, [secondOrder])), r => r.affectedRows === 1);
const cancelledOrder = (await cust(() => order([{ productId: "kundan-set", quantity: 1 }], null))).rows[0].o.id;
await cust(() => q(`update public.orders set status='cancelled' where id=$1`, [cancelledOrder]));
await expectDenied("a cancelled order can't be confirmed", () => owner(() => q(`select public.admin_confirm_order($1)`, [cancelledOrder])));

console.log("\nPush subscriptions");
const SUB1 = "11111111-1111-4111-8111-111111111111";
const ownerOf = id => q(`select "userId" from public.push_subscriptions where "subscriptionId"=$1`, [id]);
await expectDenied("guest can't claim a push subscription", () => anon(() => q(`select public.claim_push_subscription($1)`, [SUB1])));
await expectOk("customer links this browser", async () => {
  await cust(() => q(`select public.claim_push_subscription($1)`, [SUB1]));
  return ownerOf(SUB1);
}, r => r.rows[0]?.userId === CUST);
await expectDenied("customer can't read push subscriptions", () => cust(() => q(`select * from public.push_subscriptions`)));
await expectDenied("admin can't read push subscriptions", () => owner(() => q(`select * from public.push_subscriptions`)));
await expectDenied("customer can't write push subscriptions directly", () => other(() => q(`insert into public.push_subscriptions values ($1,$2)`, ["22222222-2222-4222-8222-222222222222", CUST])));
await expectOk("another customer's release leaves it linked", async () => {
  await other(() => q(`select public.release_push_subscription($1)`, [SUB1]));
  return ownerOf(SUB1);
}, r => r.rows[0]?.userId === CUST);
await expectOk("signing in as someone else on the same browser moves it to them", async () => {
  await other(() => q(`select public.claim_push_subscription($1)`, [SUB1]));
  return ownerOf(SUB1);
}, r => r.rows.length === 1 && r.rows[0].userId === OTHER);
await expectOk("signing out releases it", async () => {
  await other(() => q(`select public.release_push_subscription($1)`, [SUB1]));
  return ownerOf(SUB1);
}, r => r.rows.length === 0);
await expectDenied("guest can't link a browser to an order directly", () => anon(() => q(`insert into public.order_push_subscriptions ("orderId","subscriptionId") values ($1,$2)`, [guestOrder.id, SUB1])));
await expectDenied("customer can't read order push links", () => cust(() => q(`select * from public.order_push_subscriptions`)));
await expectOk("order_emails accepts push records", () => q(`insert into public.order_emails ("orderId", kind) values ($1, 'push-shipped')`, [guestOrder.id]), r => r.affectedRows === 1);
await expectDenied("order_emails still refuses unknown kinds", () => q(`insert into public.order_emails ("orderId", kind) values ($1, 'sms-shipped')`, [guestOrder.id]));

console.log("\nPromotional campaigns (popups, bars, banners)");
await service(() => q(`delete from public.promo_attempts`));
// A running coupon campaign with one shared code, one single-use code, and a draft coupon campaign's code.
const sparkleCamp = (await owner(() => saveCampaign(null, { name: "Sparkle", discountType: "percent", discountValue: 20, minOrderValue: 0, perCustomerLimit: 5 }))).rows[0].id;
await owner(() => q(`select public.admin_start_campaign($1)`, [sparkleCamp]));
await owner(() => issue(sparkleCamp, 1, 100, "SPARKLE20"));
const [singleUse] = (await owner(() => issue(sparkleCamp, 1, 1))).rows.map(r => r.code);
const draftCamp = (await owner(() => saveCampaign(null, { name: "Not started", discountType: "percent", discountValue: 5, minOrderValue: 0 }))).rows[0].id;
await owner(() => issue(draftCamp, 1, 50, "LATER5"));
const promoCodeIdOf = async code => (await q(`select id from public.promo_codes where code=$1`, [code])).rows[0].id;
const SHARED = await promoCodeIdOf("SPARKLE20"), SINGLE = await promoCodeIdOf(singleUse), DRAFTCODE = await promoCodeIdOf("LATER5");

const promoBase = {
  name: "Festive popup", format: "modal", template: "festive", priority: 60, couponCodeId: SHARED,
  content: { headline: "Festive <script>alert(1)</script> Sale", subheading: "Up to 20% off", description: "On every set",
    discountText: "20% OFF", imageUrl: "https://images.unsplash.com/photo-1611652022419-a9419f74343d?auto=format&w=900",
    imageAlt: "Gold set", primaryText: "Shop sets", primaryLink: "collection:Sets", secondaryText: "Maybe later",
    secondaryLink: "", showCoupon: true, showClose: false, onclick: "alert(1)" },
  design: { bgColor: "#3B0A1E", bgColor2: "#7A1F3D", textColor: "#FFF3E0", style: "position:fixed" },
  rules: { trigger: { type: "delay", delaySeconds: 3 }, audience: { visitors: "all" }, pages: { all: true } },
  frequency: { mode: "session" },
  hacker: true
};
const savePromo = (id, c) => q(`select public.admin_save_promotion($1, $2) id`, [id, c]);
const setPromo = (id, action) => q(`select public.admin_set_promotion_status($1, $2) s`, [id, action]);
const live = () => q(`select public.get_live_promotions() l`).then(r => r.rows[0].l);
const promoRow = id => service(() => q(`select * from public.promotional_campaigns where id=$1`, [id])).then(r => r.rows[0]);
const track = (id, event, visitor, session) => q(`select public.track_promotion_event($1,$2,$3,$4,'mobile')`, [id, event, visitor, session]);
const eventCount = (id, event) => service(() => q(`select count(*)::int n from public.promotional_campaign_events where "campaignId"=$1 and event=$2`, [id, event])).then(r => r.rows[0].n);
const uuid = () => crypto.randomUUID();
let promoId;

await expectDenied("anon creates a promotion", () => anon(() => savePromo(null, promoBase)));
await expectDenied("customer creates a promotion", () => cust(() => savePromo(null, promoBase)));
await expectDenied("customer inserts a promotion directly", () => cust(() =>
  q(`insert into public.promotional_campaigns (name, format, status, "publishedAt") values ('Hack','modal','published',now())`)));
await expectDenied("admin inserts a promotion directly", () => owner(() =>
  q(`insert into public.promotional_campaigns (name, format) values ('Hack','modal')`)));
await expectOk("admin saves a draft", async () => {
  const r = await owner(() => savePromo(null, promoBase));
  promoId = r.rows[0].id; return promoRow(promoId);
}, r => r.status === "draft" && r.createdBy === OWNER && r.updatedBy === OWNER);
await expectOk("markup characters are stripped from text", () => promoRow(promoId),
  r => r.content.headline === "Festive scriptalert(1)/script Sale");
await expectOk("unknown keys are dropped and colours normalised", () => promoRow(promoId),
  r => !("onclick" in r.content) && !("style" in r.design) && r.design.bgColor === "#3b0a1e" && r.design.textColor === "#fff3e0");
await expectOk("popups always keep their close button", () => promoRow(promoId), r => r.content.showClose === true);
await expectDenied("customer updates a promotion directly", () => cust(() => q(`update public.promotional_campaigns set status='published'`)), none);
await expectDenied("admin updates a promotion directly", () => owner(() => q(`update public.promotional_campaigns set status='published' where id=$1`, [promoId])));
await expectDenied("customer deletes a promotion directly", () => cust(() => q(`delete from public.promotional_campaigns`)), none);
await expectOk("customer can't read promotions", () => cust(() => q(`select id from public.promotional_campaigns`)), r => r.rows.length === 0);
await expectDenied("anon can't read promotions", () => anon(() => q(`select id from public.promotional_campaigns`)));
await expectOk("admin reads promotions", () => owner(() => q(`select id from public.promotional_campaigns`)), r => r.rows.length === 1);

for (const [label, change] of [
  ["a javascript: button", { content: { ...promoBase.content, primaryLink: "javascript:alert(1)" } }],
  ["an external button link", { content: { ...promoBase.content, primaryLink: "https://evil.example" } }],
  ["a protocol-relative path", { content: { ...promoBase.content, primaryLink: "path://evil.example" } }],
  ["a path with a quote", { content: { ...promoBase.content, primaryLink: "path:/x\"onmouseover=1" } }],
  ["an unknown category", { content: { ...promoBase.content, primaryLink: "collection:Watches" } }],
  ["a javascript: image", { content: { ...promoBase.content, imageUrl: "javascript:alert(1)" } }],
  ["an http image", { content: { ...promoBase.content, imageUrl: "http://images.example.com/a.jpg" } }],
  ["an image URL that breaks out of CSS", { content: { ...promoBase.content, imageUrl: "https://a.example.com/a.jpg);background:url(x" } }],
  ["a 91-character headline", { content: { ...promoBase.content, headline: "x".repeat(91) } }],
  ["a named colour", { design: { bgColor: "red" } }],
  ["a CSS expression as colour", { design: { textColor: "#fff;position:fixed" } }],
  ["a zero-second delay", { rules: { ...promoBase.rules, trigger: { type: "delay", delaySeconds: 0 } } }],
  ["an unknown trigger", { rules: { ...promoBase.rules, trigger: { type: "always" } } }],
  ["an unknown format", { format: "takeover" }],
  ["a single-use promo code", { couponCodeId: SINGLE }],
  ["an end before the start", { startsAt: "2030-01-02T00:00:00Z", endsAt: "2030-01-01T00:00:00Z" }],
  ["11 extra page addresses", { rules: { ...promoBase.rules, pages: { paths: Array(11).fill("/x") } } }],
  ["a protocol-relative page address", { rules: { ...promoBase.rules, pages: { paths: ["//evil.example"] } } }]
]) {
  await expectDenied(`admin saves ${label}`, () => owner(() => savePromo(null, { ...promoBase, ...change })));
}
await expectOk("same-site paths are allowed", () => owner(() => savePromo(null, {
  ...promoBase, name: "Path test", content: { ...promoBase.content, primaryLink: "path:/?category=Rings#featured" } })),
  r => Boolean(r.rows[0].id));
await service(() => q(`delete from public.promotional_campaigns where name='Path test'`));
await expectOk("a button can lead to a category added in the console", () => owner(() => savePromo(null, {
  ...promoBase, name: "New category test", content: { ...promoBase.content, primaryLink: "collection:Brooches" } })),
  r => Boolean(r.rows[0].id));
await service(() => q(`delete from public.promotional_campaigns where name='New category test'`));

await expectOk("drafts are not served to visitors", () => anon(live), l => Array.isArray(l) && l.length === 0);
await expectOk("events for a draft are ignored", async () => {
  await anon(() => track(promoId, "impression", uuid(), uuid()));
  return eventCount(promoId, "impression");
}, n => n === 0);
await expectDenied("customer publishes a promotion", () => cust(() => setPromo(promoId, "publish")));
await expectDenied("anon publishes a promotion", () => anon(() => setPromo(promoId, "publish")));
await expectDenied("publishing with a code from a coupon campaign that hasn't started", async () => {
  const id = (await owner(() => savePromo(null, { ...promoBase, name: "Draft coupon", couponCodeId: DRAFTCODE }))).rows[0].id;
  try { return await owner(() => setPromo(id, "publish")); } finally { await service(() => q(`delete from public.promotional_campaigns where id=$1`, [id])); }
});
await expectDenied("publishing without a headline", async () => {
  const id = (await owner(() => savePromo(null, { ...promoBase, name: "No headline", content: { ...promoBase.content, headline: "" } }))).rows[0].id;
  try { return await owner(() => setPromo(id, "publish")); } finally { await service(() => q(`delete from public.promotional_campaigns where id=$1`, [id])); }
});
await expectDenied("publishing 'apply coupon' without a code", async () => {
  const id = (await owner(() => savePromo(null, { ...promoBase, name: "No code", couponCodeId: null,
    content: { ...promoBase.content, showCoupon: false, primaryLink: "apply-coupon" } }))).rows[0].id;
  try { return await owner(() => setPromo(id, "publish")); } finally { await service(() => q(`delete from public.promotional_campaigns where id=$1`, [id])); }
});
await expectOk("admin publishes: it is active", () => owner(() => setPromo(promoId, "publish")), r => r.rows[0].s === "active");
await expectOk("publisher is recorded", () => promoRow(promoId), r => r.publishedBy === OWNER && r.publishedAt);
await expectOk("visitors get the live campaign without internal details", () => anon(live), l =>
  l.length === 1 && l[0].id === promoId && !("name" in l[0]) && !("createdBy" in l[0]) && !("publishedBy" in l[0])
  && l[0].coupon?.code === "SPARKLE20" && /20% off/.test(l[0].coupon.terms));
await expectOk("signed-in customers get it too", () => cust(live), l => l.length === 1);
await expectDenied("published campaign can't be saved into a broken state", () =>
  owner(() => savePromo(promoId, { ...promoBase, content: { ...promoBase.content, headline: "" } })));
await expectDenied("save is refused when someone else changed it meanwhile", () =>
  owner(() => savePromo(promoId, { ...promoBase, expectedUpdatedAt: "2001-01-01T00:00:00Z" })));
await expectOk("save with the current version works", async () => {
  const row = await promoRow(promoId);
  return owner(() => savePromo(promoId, { ...promoBase, priority: 70, expectedUpdatedAt: row.updatedAt.toISOString() }));
}, r => r.rows[0].id === promoId);

let laterId;
await expectOk("a campaign starting tomorrow is scheduled, not shown", async () => {
  laterId = (await owner(() => savePromo(null, { ...promoBase, name: "Later", format: "bar", priority: 90,
    startsAt: new Date(Date.now() + 86400000).toISOString() }))).rows[0].id;
  const r = await owner(() => setPromo(laterId, "publish"));
  const l = await anon(live);
  return { state: r.rows[0].s, ids: l.map(x => x.id) };
}, r => r.state === "scheduled" && !r.ids.includes(laterId));
await expectOk("once its start time passes it is shown, highest priority first (no scheduled job needed)", async () => {
  await service(() => q(`update public.promotional_campaigns set "startsAt"=now() - interval '1 minute' where id=$1`, [laterId]));
  return anon(live);
}, l => l.length === 2 && l[0].id === laterId && l[1].id === promoId);
await expectOk("bars ignore triggers and can't follow visitors into products or the bag", () => promoRow(laterId),
  r => r.rules.trigger.type === "load" && r.rules.pages.products === false && r.rules.pages.cart === false);
await expectOk("once its end time passes it stops showing and reads as expired", async () => {
  await service(() => q(`update public.promotional_campaigns set "endsAt"=now() - interval '1 second', "startsAt"=now() - interval '1 day' where id=$1`, [laterId]));
  const l = await anon(live);
  const list = await owner(() => q(`select public.admin_list_promotions() l`));
  return { ids: l.map(x => x.id), state: list.rows[0].l.find(x => x.id === laterId).state };
}, r => !r.ids.includes(laterId) && r.state === "expired");
await expectOk("events for an expired campaign are ignored", async () => {
  await anon(() => track(laterId, "impression", uuid(), uuid()));
  return eventCount(laterId, "impression");
}, n => n === 0);

await expectOk("banners only go on the home page and show on load", async () => {
  const id = (await owner(() => savePromo(null, { ...promoBase, name: "Banner", format: "banner",
    rules: { trigger: { type: "exit" }, pages: { all: true, products: true } } }))).rows[0].id;
  const row = await promoRow(id);
  await service(() => q(`delete from public.promotional_campaigns where id=$1`, [id]));
  return row;
}, r => r.rules.pages.home === true && r.rules.pages.all === false && r.rules.pages.products === false && r.rules.trigger.type === "load");

console.log("\nPromotional campaign analytics");
const V1 = uuid(), S1 = uuid(), V2 = uuid(), S2 = uuid();
await expectOk("visitor's impression is recorded once per session", async () => {
  await anon(() => track(promoId, "impression", V1, S1));
  await anon(() => track(promoId, "impression", V1, S1));
  return eventCount(promoId, "impression");
}, n => n === 1);
await expectOk("a new session counts again", async () => {
  await anon(() => track(promoId, "impression", V1, uuid()));
  await cust(() => track(promoId, "impression", V2, S2));
  return eventCount(promoId, "impression");
}, n => n === 3);
await expectOk("events store no account, name or email (data minimisation)", () =>
  service(() => q(`select column_name from information_schema.columns where table_schema='public' and table_name='promotional_campaign_events'`)),
  r => !r.rows.some(c => /user|email|name|ip/i.test(c.column_name)));
await expectOk("unknown events and fake conversions are ignored", async () => {
  await anon(() => q(`select public.track_promotion_event($1,'conversion',$2,$3)`, [promoId, V1, S1]));
  await anon(() => q(`select public.track_promotion_event($1,'purchase',$2,$3)`, [promoId, V1, S1]));
  return service(() => q(`select count(*)::int n from public.promotional_campaign_events where event not in ('impression')`));
}, r => r.rows[0].n === 0);
await expectDenied("visitor writes events directly", () => anon(() =>
  q(`insert into public.promotional_campaign_events ("campaignId", event, "visitorId", "sessionId") values ($1,'impression',$2,$3)`, [promoId, uuid(), uuid()])));
await expectDenied("customer writes events directly", () => cust(() =>
  q(`insert into public.promotional_campaign_events ("campaignId", event, "visitorId", "sessionId") values ($1,'click',$2,$3)`, [promoId, uuid(), uuid()])));
await expectOk("customer can't read events", () => cust(() => q(`select * from public.promotional_campaign_events`)), r => r.rows.length === 0);
await expectDenied("customer reads the rate-limit table", () => cust(() => q(`select * from public.promotional_event_limits`)));
await expectOk("one browser can't flood the analytics (120 events an hour)", async () => {
  const flooder = uuid();
  for (let i = 0; i < 130; i++) await anon(() => track(promoId, "dismiss", flooder, uuid()));
  return service(() => q(`select count(*)::int n from public.promotional_campaign_events where "visitorId"=$1`, [flooder]));
}, r => r.rows[0].n === 120);
await service(() => q(`delete from public.promotional_campaign_events where event='dismiss'`));

const pearl3 = [{ productId: "pearl-drops", quantity: 3 }];
let campaignOrder;
await expectOk("customer clicks, then orders with the campaign's code", async () => {
  await cust(() => track(promoId, "click", V2, S2));
  await cust(() => track(promoId, "copy", V2, S2));
  const r = await cust(() => order(pearl3, "SPARKLE20"));
  campaignOrder = r.rows[0].o; return r;
}, r => Number(r.rows[0].o.discount) === 149 && r.rows[0].o.promoCode === "SPARKLE20");
const convert = (orderId, visitor, guestKey = null) => q(`select public.record_promotion_conversion($1,$2,$3)`, [orderId, visitor, guestKey]);
await expectOk("another customer can't claim the order", async () => {
  await other(() => convert(campaignOrder.id, V2));
  return eventCount(promoId, "conversion");
}, n => n === 0);
await expectOk("anon can't claim a customer's order", async () => {
  await anon(() => convert(campaignOrder.id, V2));
  return eventCount(promoId, "conversion");
}, n => n === 0);
await expectOk("a browser that never clicked gets no credit", async () => {
  await cust(() => convert(campaignOrder.id, uuid()));
  return eventCount(promoId, "conversion");
}, n => n === 0);
await expectOk("the customer's order is credited to the clicked campaign, once", async () => {
  await cust(() => convert(campaignOrder.id, V2));
  await cust(() => convert(campaignOrder.id, V2));
  return eventCount(promoId, "conversion");
}, n => n === 1);
await expectOk("a guest order needs its guestKey", async () => {
  const V3 = uuid();
  await anon(() => track(promoId, "click", V3, uuid()));
  const g = (await anon(() => q(`select public.place_guest_order($1,$2) o`, [{ ...guest, email: "promo.guest@example.com" }, [{ productId: "dainty-chain", quantity: 1 }]]))).rows[0].o;
  await anon(() => convert(g.id, V3, uuid()));
  const before = await eventCount(promoId, "conversion");
  await anon(() => convert(g.id, V3, g.guestKey));
  return [before, await eventCount(promoId, "conversion")];
}, ([before, after]) => before === 1 && after === 2);
await expectDenied("customer reads campaign stats", () => cust(() => q(`select * from public.admin_promotion_stats()`)));
await expectDenied("anon reads campaign stats", () => anon(() => q(`select * from public.admin_promotion_stats()`)));
await expectOk("admin stats: impressions, visitors, clicks, orders and revenue from the orders table", () =>
  owner(() => q(`select * from public.admin_promotion_stats() where "campaignId"=$1`, [promoId])), r => {
    const s = r.rows[0];
    return s.impressions === 3 && s.uniqueVisitors === 2 && s.clicks === 2 && s.copies === 1 && s.orders === 2
      && Number(s.revenue) === Number(campaignOrder.total) + 399 && s.couponOrders === 1 && s.codeUses === 1;
  });
await expectOk("a cancelled order no longer counts", async () => {
  await cust(() => q(`update public.orders set status='cancelled' where id=$1`, [campaignOrder.id]));
  return owner(() => q(`select orders, revenue, "couponOrders" from public.admin_promotion_stats() where "campaignId"=$1`, [promoId]));
}, r => r.rows[0].orders === 1 && Number(r.rows[0].revenue) === 399 && r.rows[0].couponOrders === 0);
await expectOk("date filter excludes earlier events", () =>
  owner(() => q(`select impressions from public.admin_promotion_stats(now() + interval '1 minute', null) where "campaignId"=$1`, [promoId])),
  r => r.rows[0].impressions === 0);
await expectOk("daily breakdown for one campaign", () => owner(() => q(`select * from public.admin_promotion_daily($1)`, [promoId])),
  r => r.rows.length === 1 && r.rows[0].impressions === 3);

console.log("\nPromotional campaign lifecycle");
await expectOk("revoking the campaign's code hides the campaign from visitors", async () => {
  await owner(() => q(`select public.admin_revoke_promo_code($1)`, [SHARED]));
  return anon(live);
}, l => l.length === 0);
await expectOk("the admin list flags the dead code", () => owner(() => q(`select public.admin_list_promotions() l`)),
  r => r.rows[0].l.find(x => x.id === promoId).couponValid === false);
await expectOk("admin sees who created the campaign", () => owner(() => q(`select public.admin_list_promotions() l`)),
  r => r.rows[0].l.find(x => x.id === promoId).createdByEmail === "bhavnasarile007@gmail.com");
await expectDenied("customer lists promotions through the admin function", () => cust(() => q(`select public.admin_list_promotions()`)));
await expectOk("admin pauses a campaign", async () => {
  await owner(() => savePromo(promoId, { ...promoBase, couponCodeId: null, content: { ...promoBase.content, showCoupon: false } }).catch(() => null));
  return owner(() => setPromo(promoId, "pause"));
}, r => r.rows[0].s === "paused");
await expectDenied("pausing twice", () => owner(() => setPromo(promoId, "pause")));
await expectDenied("customer previews a draft on the storefront", () => cust(() => q(`select public.admin_preview_promotion($1)`, [promoId])));
await expectDenied("anon previews a draft on the storefront", () => anon(() => q(`select public.admin_preview_promotion($1)`, [promoId])));
await expectOk("admin previews a paused campaign", () => owner(() => q(`select public.admin_preview_promotion($1) p`, [promoId])),
  r => r.rows[0].p.preview === true && r.rows[0].p.state === "paused");
let copyId;
await expectOk("admin duplicates a campaign as a draft without its schedule", async () => {
  copyId = (await owner(() => q(`select public.admin_duplicate_promotion($1) id`, [laterId]))).rows[0].id;
  return promoRow(copyId);
}, r => r.status === "draft" && r.name === "Later (copy)" && r.startsAt === null && r.endsAt === null);
await expectDenied("customer duplicates a campaign", () => cust(() => q(`select public.admin_duplicate_promotion($1)`, [laterId])));
await expectOk("admin archives a campaign", () => owner(() => setPromo(copyId, "archive")), r => r.rows[0].s === "archived");
await expectDenied("archived campaigns can't be edited", () => owner(() => savePromo(copyId, promoBase)));
await expectOk("admin restores it as a draft", () => owner(() => setPromo(copyId, "restore")), r => r.rows[0].s === "draft");
await expectDenied("customer deletes a campaign", () => cust(() => q(`select public.admin_delete_promotion($1)`, [copyId])));
let liveId;
await expectDenied("a live campaign can't be deleted", async () => {
  liveId = (await owner(() => savePromo(null, { ...promoBase, name: "Live", couponCodeId: null,
    content: { ...promoBase.content, showCoupon: false } }))).rows[0].id;
  await owner(() => setPromo(liveId, "publish"));
  return owner(() => q(`select public.admin_delete_promotion($1)`, [liveId]));
});
await expectOk("a paused campaign is deleted with its analytics", async () => {
  await anon(() => track(liveId, "impression", uuid(), uuid()));
  await owner(() => setPromo(liveId, "pause"));
  await owner(() => q(`select public.admin_delete_promotion($1)`, [liveId]));
  return service(() => q(`select (select count(*)::int from public.promotional_campaigns where id=$1) c,
    (select count(*)::int from public.promotional_campaign_events where "campaignId"=$1) e`, [liveId]));
}, r => r.rows[0].c === 0 && r.rows[0].e === 0);
await expectDenied("customer lists promo codes for campaigns", () => cust(() => q(`select * from public.admin_promotion_coupon_options()`)));
await expectOk("admin lists only shared, unrevoked codes for campaigns", () => owner(() => q(`select * from public.admin_promotion_coupon_options()`)),
  r => r.rows.some(x => x.code === "LATER5" && x.ready === false) && !r.rows.some(x => x.code === "SPARKLE20" || x.code === singleUse));
await expectOk("promotion-images bucket is public, 5 MB, images only", () => q(`select public, file_size_limit from storage.buckets where id='promotion-images'`),
  r => r.rows[0]?.public === true && Number(r.rows[0].file_size_limit) === 5242880);
await expectOk("admin uploads a campaign image", () => owner(() => q(`insert into storage.objects (bucket_id, name) values ('promotion-images', 'promotions/a.jpg')`)), r => r.affectedRows === 1);
await expectDenied("customer uploads a campaign image", () => cust(() => q(`insert into storage.objects (bucket_id, name) values ('promotion-images', 'promotions/b.jpg')`)));
await expectDenied("anon uploads a campaign image", () => anon(() => q(`insert into storage.objects (bucket_id, name) values ('promotion-images', 'promotions/c.jpg')`)));
await expectDenied("customer deletes a campaign image", () => cust(() => q(`delete from storage.objects where name='promotions/a.jpg'`)), none);
await expectDenied("internal helpers can't be called from the browser", () => anon(() => q(`select public.promotion_coupon($1)`, [SHARED])));
await expectDenied("customer calls the rate limiter", () => cust(() => q(`select public.promotion_rate_ok('x', 1)`)));

console.log("\nWebsite availability (live / coming soon / maintenance)");
await service(() => q(`update public.profiles set status='active' where uid=$1`, [CUST]));
const availability = () => anon(() => q(`select public.get_site_availability() a`)).then(r => r.rows[0].a);
const saveAvailability = (p, base = null) => q(`select public.admin_save_site_availability($1, $2) s`, [p, base]);
const siteRow = () => service(() => q(`select * from public.site_availability where id='site'`)).then(r => r.rows[0]);
/** The error message a call fails with, or "allowed". */
const errorOf = async fn => { try { await fn(); return "allowed"; } catch (e) { return e.message; } };
const availContent = {
  headline: "Back <script>alert(1)</script> soon", message: "Polishing things up.",
  backgroundColor: "#102030", textColor: "#FFFFFF", accentColor: "#c9a86a",
  social: { instagram: "https://instagram.com/shinningstones" },
  contactEmail: "Help@Example.com", contactPhone: "+91 98765 43210",
  subscribeEnabled: true, unknownKey: "dropped"
};
const smallOrder = [{ productId: "dainty-chain", quantity: 1 }];
const availGuest = { ...customer, phone: "+919812345678", email: "avail@example.com", paymentMethod: "UPI" };

await expectOk("anon: store is live by default, nothing else revealed", availability,
  a => a.mode === "live" && Object.keys(a).sort().join() === "mode,serverTime");
await expectDenied("anon reads the settings table", () => anon(() => q(`select * from public.site_availability`)));
await expectOk("customer reads the settings table -> no rows", () => cust(() => q(`select * from public.site_availability`)), r => r.rows.length === 0);
await expectOk("customer reads the audit log -> no rows", () => cust(() => q(`select * from public.site_availability_log`)), r => r.rows.length === 0);
await expectDenied("customer updates the settings table", () => cust(() => q(`update public.site_availability set mode='maintenance'`)));
await expectDenied("anon updates the settings table", () => anon(() => q(`update public.site_availability set mode='maintenance'`)));
await expectDenied("admin updates the table directly (must use the function)", () => owner(() => q(`update public.site_availability set mode='maintenance'`)));
await expectDenied("customer writes the audit log", () => cust(() => q(`insert into public.site_availability_log ("toMode") values ('live')`)));
await expectDenied("customer switches on maintenance", () => cust(() => saveAvailability({ mode: "maintenance", content: {} })));
await expectDenied("anon switches on maintenance", () => anon(() => saveAvailability({ mode: "maintenance", content: {} })));
await expectDenied("unverified account switches on maintenance", () => as(UNVERIFIED, "new@example.com", () => saveAvailability({ mode: "maintenance", content: {} })));
await expectDenied("internal helpers can't be called from the browser", () => anon(() => q(`select public.site_current_mode()`)));
await expectDenied("admin: javascript: picture refused", () => owner(() => saveAvailability({ mode: "maintenance", content: { imageUrl: "javascript:alert(1)" } })));
await expectDenied("admin: http (not https) social link refused", () => owner(() => saveAvailability({ mode: "maintenance", content: { social: { facebook: "http://fb.com/x" } } })));
await expectDenied("admin: colour that isn't #rrggbb refused", () => owner(() => saveAvailability({ mode: "maintenance", content: { textColor: "red;background:url(x)" } })));
await expectDenied("admin: unknown mode refused", () => owner(() => saveAvailability({ mode: "closed", content: {} })));
await expectDenied("admin: reopening time in the past refused", () => owner(() => saveAvailability({ mode: "maintenance", endsAt: "2001-01-01T00:00:00Z", content: {} })));
await expectOk("still live after the refused saves", availability, a => a.mode === "live");

let custOpenOrder;
await expectOk("customer orders while live (control)", async () => {
  const r = await cust(() => q(`select public.place_order($1,$2) o`, [customer, smallOrder]));
  custOpenOrder = r.rows[0].o.id; return r;
}, r => Boolean(r.rows[0].o.id));

let availSaved;
await expectOk("admin switches on maintenance; content cleaned", async () => {
  const r = await owner(() => saveAvailability({ mode: "maintenance", showCountdown: true,
    reopensAt: new Date(Date.now() + 2 * 3600e3).toISOString(), content: availContent }));
  availSaved = r.rows[0].s; return availSaved;
}, s => s.modeNow === "maintenance" && s.content.headline === "Back scriptalert(1)/script soon"
  && s.content.textColor === "#ffffff" && s.content.contactEmail === "help@example.com"
  && !("unknownKey" in s.content) && s.content.social.instagram.startsWith("https://") && s.updatedBy === OWNER);
await expectOk("anon sees maintenance + page content + countdown, but not the schedule fields", availability,
  a => a.mode === "maintenance" && a.content.headline.startsWith("Back") && a.showCountdown === true && a.reopensAt
    && !("startsAt" in a) && !("endsAt" in a) && !("updatedBy" in a));
await expectOk("audit log records who switched it on", () => owner(() => q(`select * from public.site_availability_log order by id desc limit 1`)),
  r => r.rows[0]?.changedBy === OWNER && r.rows[0].changedByEmail === "bhavnasarile007@gmail.com"
    && r.rows[0].fromMode === "live" && r.rows[0].toMode === "maintenance" && r.rows[0].changes.includes("mode"));
await expectOk("customer order refused during maintenance", () => errorOf(() => cust(() => q(`select public.place_order($1,$2)`, [customer, smallOrder]))),
  m => /closed for maintenance/.test(m));
await expectOk("guest order refused during maintenance", () => errorOf(() => anon(() => q(`select public.place_guest_order($1,$2)`, [availGuest, smallOrder]))),
  m => /closed for maintenance/.test(m));
await expectOk("customer can still cancel an open order during maintenance", () => cust(() => q(`update public.orders set status='cancelled' where id=$1`, [custOpenOrder])),
  r => r.affectedRows === 1);
await expectOk("customer's saved bag still works during maintenance", () => cust(() => q(
  `insert into public.carts (items) values ($1) on conflict (uid) do update set items = excluded.items returning uid`, [{ "pearl-drops": 2 }])),
  r => r.rows.length === 1);
await expectOk("admin can still place a test order during maintenance", async () => {
  const r = await owner(() => q(`select public.place_order($1,$2) o`, [customer, smallOrder]));
  await owner(() => q(`update public.orders set status='cancelled' where id=$1`, [r.rows[0].o.id]));
  return r;
}, r => Boolean(r.rows[0].o.id));
await expectDenied("a save based on an out-of-date copy is refused", () => owner(() => saveAvailability({ mode: "live", content: {} }, "2001-01-01T00:00:00Z")));

await expectOk("admin switches to Coming soon (based on the current copy)", async () => {
  const r = await owner(() => saveAvailability({ mode: "coming_soon", content: availContent }, availSaved.updatedAt));
  return r.rows[0].s;
}, s => s.modeNow === "coming_soon");
await expectOk("anon sees coming soon", availability, a => a.mode === "coming_soon");
await expectOk("customer order refused while coming soon", () => errorOf(() => cust(() => q(`select public.place_order($1,$2)`, [customer, smallOrder]))),
  m => /isn't open for orders yet/.test(m));

await expectOk("scheduled maintenance that hasn't started: store live, schedule not revealed", async () => {
  await owner(() => saveAvailability({ mode: "maintenance", startsAt: new Date(Date.now() + 3600e3).toISOString(),
    endsAt: new Date(Date.now() + 7200e3).toISOString(), content: availContent }));
  return availability();
}, a => a.mode === "live" && Object.keys(a).sort().join() === "mode,serverTime");
await expectOk("customer can order before the scheduled start", async () => {
  const r = await cust(() => q(`select public.place_order($1,$2) o`, [customer, smallOrder]));
  await cust(() => q(`update public.orders set status='cancelled' where id=$1`, [r.rows[0].o.id]));
  return r;
}, r => Boolean(r.rows[0].o.id));
await expectOk("scheduled maintenance starts at its start time", async () => {
  await service(() => q(`update public.site_availability set "startsAt"=now() - interval '1 minute', "endsAt"=now() + interval '1 hour'`));
  return availability();
}, a => a.mode === "maintenance" && a.reopensAt);
await expectOk("store reopens by itself at the end time", async () => {
  await service(() => q(`update public.site_availability set "startsAt"=now() - interval '2 hours', "endsAt"=now() - interval '1 minute'`));
  return availability();
}, a => a.mode === "live");
await expectOk("start time in the past means 'now'", async () => {
  const r = await owner(() => saveAvailability({ mode: "maintenance", startsAt: "2001-01-01T00:00:00Z", content: {} }));
  return r.rows[0].s;
}, s => s.startsAt === null && s.modeNow === "maintenance");
await expectOk("defaults fill an empty page", availability,
  a => a.content.backgroundColor === "#f7fbfe" && a.content.imageLayout === "background" && a.content.subscribeEnabled === false);
await expectOk("admin switches back to live; schedule cleared", async () => {
  const r = await owner(() => saveAvailability({ mode: "live", startsAt: new Date(Date.now() + 3600e3).toISOString(), content: availContent }));
  return r.rows[0].s;
}, s => s.modeNow === "live" && s.startsAt === null && s.endsAt === null);
await expectOk("audit log has an entry per change", () => owner(() => q(`select count(*)::int n from public.site_availability_log`)), r => r.rows[0].n >= 6);
await expectOk("customer orders again once live", async () => {
  const r = await cust(() => q(`select public.place_order($1,$2) o`, [customer, smallOrder]));
  await cust(() => q(`update public.orders set status='cancelled' where id=$1`, [r.rows[0].o.id]));
  return r;
}, r => Boolean(r.rows[0].o.id));

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
