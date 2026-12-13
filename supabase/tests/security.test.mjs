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

console.log("\nOrders");
const customer = { name: "Cust Two", phone: "+919876543210", address: "12 MG Road, Indiranagar", city: "Bengaluru", state: "Karnataka", pincode: "560038" };
let orderId;
await expectOk("customer places order; total from DB prices", async () => {
  const r = await cust(() => q(`select public.place_order($1,$2) o`, [customer,
    [{ productId: "kundan-set", quantity: 2 }, { productId: "pearl-drops", quantity: 1 }, { productId: "kundan-set", quantity: 1 }]]));
  orderId = r.rows[0].o.id; return r;
}, r => Number(r.rows[0].o.total) === 899 * 3 + 249 && r.rows[0].o.itemsCount === 4);
await expectOk("order has 2 merged line items", () => owner(() => q(`select * from public.order_items where "orderId"=$1`, [orderId])), r => r.rows.length === 2);
await expectDenied("order hidden product", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "gold-hoops", quantity: 1 }]])));
await expectDenied("order more than stock", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "ruby-choker-set", quantity: 5 }]])));
await expectDenied("order quantity 11", () => cust(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 11 }]])));
await expectDenied("order bad phone", () => cust(() => q(`select public.place_order($1,$2)`, [{ ...customer, phone: "+911234" }, [{ productId: "dainty-chain", quantity: 1 }]])));
await expectDenied("unverified user orders", () => as(UNVERIFIED, "new@example.com", () => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 1 }]])));
await expectDenied("anon orders", () => anon(() => q(`select public.place_order($1,$2)`, [customer, [{ productId: "dainty-chain", quantity: 1 }]])));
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

console.log(`\n${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
