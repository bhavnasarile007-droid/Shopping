-- jwelforyou: initial Supabase schema.
-- Replaces the old Firestore collections and firestore.rules.
-- Run once in the Supabase SQL editor (or with `supabase db push`).
--
-- Columns keep the camelCase names the storefront and admin console already use,
-- so they are quoted ("createdAt"). Timestamps are always set by the database.
--
-- Store owners: see 20261213000100_store_owners.sql, which replaces bootstrap_admin_email()
-- with the public.store_owners table. Owners are administrators as soon as their email is
-- confirmed, without a row in public.admins.

-- ---------------------------------------------------------------------------
-- Tables
-- ---------------------------------------------------------------------------

create table public.products (
  id            text primary key check (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  sku           text not null check (char_length(sku) between 1 and 40),
  name          text not null check (char_length(name) between 2 and 80),
  category      text not null check (category in ('Necklaces', 'Earrings', 'Rings', 'Bracelets', 'Sets', 'Anklets')),
  price         numeric(12, 2) not null check (price > 0 and price <= 1000000),
  "oldPrice"    numeric(12, 2) not null check ("oldPrice" <= 2000000),
  rating        text not null default '4.8' check (char_length(rating) between 1 and 8),
  badge         text not null default '' check (char_length(badge) <= 32),
  image         text not null check (char_length(image) between 1 and 500),
  images        text[] not null default '{}' check (cardinality(images) <= 8),
  description   text not null default '' check (char_length(description) <= 1000),
  "reviewCount" integer not null default 0 check ("reviewCount" between 0 and 1000000),
  stock         integer not null default 0 check (stock between 0 and 100000),
  active        boolean not null default true,
  "createdAt"   timestamptz not null default now(),
  "updatedAt"   timestamptz not null default now(),
  check ("oldPrice" >= price)
);

create table public.profiles (
  uid           uuid primary key references auth.users (id) on delete cascade,
  name          text not null check (char_length(name) between 1 and 80),
  email         text not null check (char_length(email) between 3 and 254),
  "photoURL"    text not null default '' check (char_length("photoURL") <= 500),
  role          text not null default 'customer' check (role in ('customer', 'admin')),
  status        text not null default 'active' check (status in ('active', 'suspended')),
  providers     text[] not null default '{}' check (cardinality(providers) <= 5),
  "adminNote"   text check (char_length("adminNote") <= 500),
  "lastLoginAt" timestamptz,
  "createdAt"   timestamptz not null default now(),
  "updatedAt"   timestamptz not null default now()
);

create table public.admins (
  uid         uuid primary key references auth.users (id) on delete cascade,
  email       text not null check (char_length(email) between 3 and 254),
  "grantedBy" uuid references auth.users (id) on delete set null,
  "createdAt" timestamptz not null default now()
);

create table public.orders (
  id                uuid primary key default gen_random_uuid(),
  "orderNumber"     text not null unique check (char_length("orderNumber") between 4 and 40),
  "userId"          uuid not null, -- no FK: order history is kept if a customer account is deleted
  "userEmail"       text not null check (char_length("userEmail") between 3 and 254),
  status            text not null default 'placed' check (status in ('placed', 'confirmed', 'shipped', 'delivered', 'cancelled')),
  "paymentMethod"   text not null default 'Cash on Delivery' check ("paymentMethod" = 'Cash on Delivery'),
  "stockDeducted"   boolean not null default false,
  "customerName"    text not null check (char_length("customerName") between 2 and 80),
  "customerPhone"   text not null check ("customerPhone" ~ '^\+91[6-9][0-9]{9}$'),
  "customerAddress" text not null check (char_length("customerAddress") between 10 and 300),
  "customerCity"    text not null check (char_length("customerCity") between 2 and 60),
  "customerState"   text not null check (char_length("customerState") between 2 and 60),
  "customerPincode" text not null check ("customerPincode" ~ '^[0-9]{6}$'),
  "itemsSummary"    text not null check (char_length("itemsSummary") between 1 and 300),
  "itemsCount"      integer not null check ("itemsCount" between 1 and 200),
  total             numeric(12, 2) not null check (total > 0 and total <= 10000000),
  notes             text not null default '' check (char_length(notes) <= 300),
  "createdAt"       timestamptz not null default now(),
  "updatedAt"       timestamptz not null default now()
);
create index orders_user_idx on public.orders ("userId", "createdAt" desc);
create index orders_created_idx on public.orders ("createdAt" desc);

create table public.order_items (
  id          uuid primary key default gen_random_uuid(),
  "orderId"   uuid not null references public.orders (id) on delete cascade,
  "userId"    uuid not null,
  "productId" text not null check ("productId" ~ '^[a-zA-Z0-9_-]{1,128}$'),
  name        text not null check (char_length(name) between 1 and 80),
  "unitPrice" numeric(12, 2) not null check ("unitPrice" > 0 and "unitPrice" <= 1000000),
  quantity    integer not null check (quantity between 1 and 10),
  "createdAt" timestamptz not null default now()
);
create index order_items_order_idx on public.order_items ("orderId");

-- One review per customer per product: id is `${productId}_${userId}`.
create table public.reviews (
  id            text primary key check (id ~ '^[a-zA-Z0-9_-]{1,200}$'),
  "productId"   text not null references public.products (id) on delete cascade,
  "productName" text not null check (char_length("productName") between 1 and 80),
  "userId"      uuid not null references auth.users (id) on delete cascade,
  "userName"    text not null check (char_length("userName") between 1 and 80),
  rating        integer not null check (rating between 1 and 5),
  comment       text not null check (char_length(comment) between 3 and 1000),
  status        text not null default 'pending' check (status in ('pending', 'approved', 'hidden')),
  "adminReply"  text not null default '' check (char_length("adminReply") <= 500),
  "createdAt"   timestamptz not null default now(),
  "updatedAt"   timestamptz not null default now(),
  check (id = "productId" || '_' || "userId"::text)
);
create index reviews_product_idx on public.reviews ("productId", status);
create index reviews_created_idx on public.reviews ("createdAt" desc);

-- One subscription per signed-in customer: id is the user's id.
create table public.subscribers (
  id          uuid primary key,
  email       text not null check (char_length(email) between 3 and 254),
  "userId"    uuid not null references auth.users (id) on delete cascade,
  status      text not null default 'active' check (status in ('active', 'unsubscribed')),
  "createdAt" timestamptz not null default now(),
  check (id = "userId")
);

create table public.settings (
  id                  text primary key check (id ~ '^[a-zA-Z0-9_-]{1,128}$'),
  "announcementText"  text not null check (char_length("announcementText") between 1 and 160),
  "codEnabled"        boolean not null default true,
  "freeDeliveryNote"  text not null check (char_length("freeDeliveryNote") between 1 and 100),
  "lowStockThreshold" integer not null default 5 check ("lowStockThreshold" between 0 and 1000),
  "supportEmail"      text not null check (char_length("supportEmail") between 3 and 254),
  "updatedAt"         timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Helper functions
-- ---------------------------------------------------------------------------

create or replace function public.bootstrap_admin_email()
returns text language sql immutable as $$ select 'bhavnasarile007@gmail.com'::text $$;

-- Signed in with a confirmed email address.
create or replace function public.is_verified()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid() and u.email_confirmed_at is not null
  );
$$;

-- Confirmed email AND (store owner OR listed in public.admins).
create or replace function public.is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.users u
    where u.id = auth.uid()
      and u.email_confirmed_at is not null
      and (
        lower(u.email) = public.bootstrap_admin_email()
        or exists (select 1 from public.admins a where a.uid = u.id)
      )
  );
$$;

-- Customers marked inactive ("suspended") can browse but not order or review.
create or replace function public.is_active_user()
returns boolean language sql stable security definer set search_path = '' as $$
  select not exists (
    select 1 from public.profiles p where p.uid = auth.uid() and p.status <> 'active'
  );
$$;

-- Keys whose value differs between two rows (as jsonb).
create or replace function public.changed_keys(old_row jsonb, new_row jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(n.key), '{}')
  from jsonb_each(new_row) n
  where n.value is distinct from (old_row -> n.key);
$$;

-- Maps Supabase provider names to the labels the admin console shows.
create or replace function public.provider_labels(app_meta jsonb)
returns text[] language sql immutable as $$
  select coalesce(array_agg(
    case p when 'email' then 'password' when 'google' then 'google.com' else p end
  ), '{}')
  from (
    select jsonb_array_elements_text(coalesce(app_meta -> 'providers', '[]'::jsonb)) as p limit 5
  ) s;
$$;

-- ---------------------------------------------------------------------------
-- Timestamp triggers (clients never set createdAt / updatedAt)
-- ---------------------------------------------------------------------------

create or replace function public.set_timestamps()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new."createdAt" := now();
  else
    new."createdAt" := old."createdAt";
  end if;
  new."updatedAt" := now();
  return new;
end;
$$;

create or replace function public.set_created_at()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new."createdAt" := now();
  else
    new."createdAt" := old."createdAt";
  end if;
  return new;
end;
$$;

create or replace function public.set_updated_at()
returns trigger language plpgsql as $$
begin
  new."updatedAt" := now();
  return new;
end;
$$;

create trigger z_timestamps before insert or update on public.products    for each row execute function public.set_timestamps();
create trigger z_timestamps before insert or update on public.profiles    for each row execute function public.set_timestamps();
create trigger z_timestamps before insert or update on public.orders      for each row execute function public.set_timestamps();
create trigger z_timestamps before insert or update on public.reviews     for each row execute function public.set_timestamps();
create trigger z_timestamps before insert or update on public.admins      for each row execute function public.set_created_at();
create trigger z_timestamps before insert or update on public.order_items for each row execute function public.set_created_at();
create trigger z_timestamps before insert or update on public.subscribers for each row execute function public.set_created_at();
create trigger z_timestamps before insert or update on public.settings    for each row execute function public.set_updated_at();

-- ---------------------------------------------------------------------------
-- Guard triggers: which columns each kind of user may change
-- (Row-level security decides WHO may touch a row; these decide WHAT changes.)
-- ---------------------------------------------------------------------------

create or replace function public.guard_profile_update()
returns trigger language plpgsql as $$
declare
  changed text[] := array_remove(public.changed_keys(to_jsonb(old), to_jsonb(new)), 'updatedAt');
begin
  if 'uid' = any(changed) or 'email' = any(changed) or 'createdAt' = any(changed) then
    raise exception 'Account id, email and creation date cannot be changed.' using errcode = '42501';
  end if;
  if 'lastLoginAt' = any(changed) then
    new."lastLoginAt" := now();
  end if;
  if auth.uid() is null then
    return new; -- service role / SQL editor
  end if;
  if public.is_admin() then
    if 'status' = any(changed)
       and (old.uid = auth.uid() or lower(old.email) = public.bootstrap_admin_email()) then
      raise exception 'The store owner and your own account cannot be made inactive.' using errcode = '42501';
    end if;
    return new;
  end if;
  if not changed <@ array['name', 'photoURL', 'providers', 'lastLoginAt'] then
    raise exception 'You can only change your name and photo.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger a_guard before update on public.profiles for each row execute function public.guard_profile_update();

create or replace function public.guard_order_update()
returns trigger language plpgsql as $$
declare
  changed text[] := array_remove(public.changed_keys(to_jsonb(old), to_jsonb(new)), 'updatedAt');
begin
  if auth.uid() is null then
    return new;
  end if;
  if public.is_admin() then
    if not changed <@ array['status', 'stockDeducted', 'notes'] then
      raise exception 'Admins can only change an order''s status, stock flag and notes.' using errcode = '42501';
    end if;
    return new;
  end if;
  -- Customers may only cancel their own order while it is still "placed".
  if old."userId" <> auth.uid()
     or old.status <> 'placed'
     or new.status <> 'cancelled'
     or not changed <@ array['status'] then
    raise exception 'This order can no longer be cancelled.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger a_guard before update on public.orders for each row execute function public.guard_order_update();

create or replace function public.guard_review_write()
returns trigger language plpgsql as $$
declare
  changed text[];
begin
  if auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    if public.is_admin() then
      return new;
    end if;
    new.status := 'pending';
    new."adminReply" := '';
    return new;
  end if;

  changed := array_remove(public.changed_keys(to_jsonb(old), to_jsonb(new)), 'updatedAt');
  if 'productId' = any(changed) or 'userId' = any(changed) or 'createdAt' = any(changed) or 'id' = any(changed) then
    raise exception 'A review cannot be moved to another product or customer.' using errcode = '42501';
  end if;

  if old."userId" = auth.uid() and changed && array['rating', 'comment', 'userName'] then
    -- The author edited their review: it goes back for approval, and they can't set the store reply.
    if not changed <@ array['rating', 'comment', 'userName', 'status'] then
      raise exception 'You can only change your rating and comment.' using errcode = '42501';
    end if;
    if not public.is_active_user() then
      raise exception 'Your account is inactive, so you can''t edit reviews.' using errcode = '42501';
    end if;
    new.status := 'pending';
    return new;
  end if;

  if public.is_admin() then
    if not changed <@ array['status', 'adminReply'] then
      raise exception 'Admins can only approve, hide or reply to reviews.' using errcode = '42501';
    end if;
    return new;
  end if;

  raise exception 'Not allowed.' using errcode = '42501';
end;
$$;
create trigger a_guard before insert or update on public.reviews for each row execute function public.guard_review_write();

create or replace function public.guard_subscriber_update()
returns trigger language plpgsql as $$
begin
  if auth.uid() is not null
     and not (public.changed_keys(to_jsonb(old), to_jsonb(new)) <@ array['status']) then
    raise exception 'Only the subscription status can be changed.' using errcode = '42501';
  end if;
  return new;
end;
$$;
create trigger a_guard before update on public.subscribers for each row execute function public.guard_subscriber_update();

-- Keeps each product's star rating and review count in step with its approved reviews.
create or replace function public.refresh_product_rating()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  pid text := coalesce(new."productId", old."productId");
  approved_count integer;
  approved_avg numeric;
begin
  select count(*), avg(r.rating) into approved_count, approved_avg
  from public.reviews r
  where r."productId" = pid and r.status = 'approved';

  update public.products p
  set "reviewCount" = approved_count,
      rating = case when approved_count > 0 then to_char(round(approved_avg, 1), 'FM0.0') else p.rating end
  where p.id = pid
    and (p."reviewCount" is distinct from approved_count
         or (approved_count > 0 and p.rating is distinct from to_char(round(approved_avg, 1), 'FM0.0')));
  return null;
end;
$$;
create trigger z_refresh_rating after insert or update or delete on public.reviews
  for each row execute function public.refresh_product_rating();

-- Creates a profile for every new sign-up (Google or email).
create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  begin
    insert into public.profiles (uid, name, email, "photoURL", role, status, providers, "lastLoginAt")
    values (
      new.id,
      left(coalesce(
        nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
        nullif(trim(new.raw_user_meta_data ->> 'name'), ''),
        nullif(split_part(coalesce(new.email, ''), '@', 1), ''),
        'Customer'), 80),
      coalesce(new.email, ''),
      left(coalesce(new.raw_user_meta_data ->> 'avatar_url', new.raw_user_meta_data ->> 'picture', ''), 500),
      case when lower(new.email) = public.bootstrap_admin_email() then 'admin' else 'customer' end,
      'active',
      public.provider_labels(new.raw_app_meta_data),
      now()
    )
    on conflict (uid) do nothing;
  exception when others then
    -- Never block a sign-up because of the profile row; the app creates it on first sign-in instead.
    raise warning 'handle_new_user: could not create profile for %: %', new.id, sqlerrm;
  end;
  return new;
end;
$$;
create trigger on_auth_user_created after insert on auth.users
  for each row execute function public.handle_new_user();

-- ---------------------------------------------------------------------------
-- Server-side actions (each runs as one transaction)
-- ---------------------------------------------------------------------------

-- Bag contents [{productId, quantity}] merged per product.
create or replace function public.cart_lines(p_items jsonb)
returns table (product_id text, quantity integer) language sql immutable set search_path = '' as $$
  select i ->> 'productId', sum((i ->> 'quantity')::integer)::integer
  from jsonb_array_elements(p_items) i
  group by 1;
$$;

-- Places a Cash on Delivery order. Prices, names and the total come from the
-- products table, never from the browser.
create or replace function public.place_order(p_customer jsonb, p_items jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_order_id uuid := gen_random_uuid();
  v_order_number text := 'JWL-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 8));
  v_total numeric := 0;
  v_count integer := 0;
  v_summary text;
  v_missing text;
  v_short record;
begin
  if v_uid is null then
    raise exception 'Please sign in to place your order.' using errcode = '42501';
  end if;
  select u.email into v_email from auth.users u where u.id = v_uid and u.email_confirmed_at is not null;
  if v_email is null then
    raise exception 'Please verify your email before ordering.' using errcode = '42501';
  end if;
  if not public.is_active_user() then
    raise exception 'Your account is currently inactive and can''t place new orders. Please contact the store.' using errcode = '42501';
  end if;
  if exists (select 1 from public.settings s where s.id = 'store' and not s."codEnabled") then
    raise exception 'Cash on Delivery checkout is currently paused.';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) not between 1 and 20 then
    raise exception 'Choose at least one product to order.';
  end if;

  if exists (select 1 from public.cart_lines(p_items) where product_id is null or quantity is null or quantity not between 1 and 10) then
    raise exception 'You can order between 1 and 10 of each product.';
  end if;

  select string_agg(c.product_id, ', ') into v_missing
  from public.cart_lines(p_items) c left join public.products p on p.id = c.product_id and p.active
  where p.id is null;
  if v_missing is not null then
    raise exception 'Some items in your bag are no longer available (%). Please remove them and try again.', v_missing;
  end if;

  select p.name, p.stock into v_short
  from public.cart_lines(p_items) c join public.products p on p.id = c.product_id
  where p.stock < c.quantity limit 1;
  if found then
    raise exception 'Only % of "%" left in stock. Please reduce the quantity.', v_short.stock, v_short.name;
  end if;

  select sum(p.price * c.quantity), sum(c.quantity),
         left(string_agg(p.name || ' × ' || c.quantity, ', ' order by p.name), 300)
    into v_total, v_count, v_summary
  from public.cart_lines(p_items) c join public.products p on p.id = c.product_id;

  insert into public.orders (
    id, "orderNumber", "userId", "userEmail", status, "paymentMethod", "stockDeducted",
    "customerName", "customerPhone", "customerAddress", "customerCity", "customerState", "customerPincode",
    "itemsSummary", "itemsCount", total, notes
  ) values (
    v_order_id, v_order_number, v_uid, v_email, 'placed', 'Cash on Delivery', false,
    left(trim(p_customer ->> 'name'), 80),
    p_customer ->> 'phone',
    left(trim(p_customer ->> 'address'), 300),
    left(trim(p_customer ->> 'city'), 60),
    left(trim(p_customer ->> 'state'), 60),
    trim(p_customer ->> 'pincode'),
    v_summary, v_count, v_total, ''
  );

  insert into public.order_items ("orderId", "userId", "productId", name, "unitPrice", quantity)
  select v_order_id, v_uid, p.id, left(p.name, 80), p.price, c.quantity
  from public.cart_lines(p_items) c join public.products p on p.id = c.product_id;

  return jsonb_build_object(
    'id', v_order_id,
    'orderNumber', v_order_number,
    'total', v_total,
    'itemsCount', v_count,
    'itemsSummary', v_summary
  );
end;
$$;

-- Admin: marks an order confirmed and deducts its quantities from inventory, once.
create or replace function public.admin_confirm_order(p_order_id uuid, p_notes text default null)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_order public.orders;
begin
  if not public.is_admin() then
    raise exception 'Only store administrators can do this.' using errcode = '42501';
  end if;
  select * into v_order from public.orders where id = p_order_id for update;
  if not found then
    raise exception 'Order not found.';
  end if;
  if v_order."stockDeducted" then
    raise exception 'Stock was already deducted for this order.';
  end if;

  update public.products p
  set stock = greatest(0, p.stock - i.qty)
  from (
    select "productId", sum(quantity) as qty
    from public.order_items where "orderId" = p_order_id group by "productId"
  ) i
  where p.id = i."productId";

  update public.orders
  set "stockDeducted" = true,
      status = case when status = 'placed' then 'confirmed' else status end,
      notes = coalesce(left(trim(p_notes), 300), notes)
  where id = p_order_id;
end;
$$;

-- Admin: grants or revokes admin access. The owner and yourself can't be changed.
create or replace function public.admin_set_role(p_uid uuid, p_role text)
returns void language plpgsql security definer set search_path = '' as $$
declare
  v_email text;
begin
  if not public.is_admin() then
    raise exception 'Only store administrators can do this.' using errcode = '42501';
  end if;
  if p_role not in ('customer', 'admin') then
    raise exception 'Unknown role.';
  end if;
  if p_uid = auth.uid() then
    raise exception 'You can''t change your own admin access.' using errcode = '42501';
  end if;
  select email into v_email from public.profiles where uid = p_uid;
  if v_email is null then
    raise exception 'That account''s profile could not be found.';
  end if;
  if lower(v_email) = public.bootstrap_admin_email() then
    raise exception 'The store owner''s admin access can''t be changed.' using errcode = '42501';
  end if;

  update public.profiles set role = p_role where uid = p_uid;
  if p_role = 'admin' then
    insert into public.admins (uid, email, "grantedBy") values (p_uid, v_email, auth.uid())
    on conflict (uid) do nothing;
  else
    delete from public.admins where uid = p_uid;
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- Row-level security
-- ---------------------------------------------------------------------------

alter table public.products    enable row level security;
alter table public.profiles    enable row level security;
alter table public.admins      enable row level security;
alter table public.orders      enable row level security;
alter table public.order_items enable row level security;
alter table public.reviews     enable row level security;
alter table public.subscribers enable row level security;
alter table public.settings    enable row level security;

-- Products: everyone sees visible products; admins see and change everything.
create policy products_read on public.products for select
  using (active or public.is_admin());
create policy products_admin_insert on public.products for insert to authenticated
  with check (public.is_admin());
create policy products_admin_update on public.products for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy products_admin_delete on public.products for delete to authenticated
  using (public.is_admin());

-- Profiles hold personal details: owner or admin only.
create policy profiles_read on public.profiles for select to authenticated
  using (uid = auth.uid() or public.is_admin());
create policy profiles_self_insert on public.profiles for insert to authenticated
  with check (
    public.is_admin()
    or (
      uid = auth.uid()
      and email = coalesce(auth.jwt() ->> 'email', '')
      and role = 'customer'
      and status = 'active'
      and "adminNote" is null
    )
  );
create policy profiles_update on public.profiles for update to authenticated
  using (uid = auth.uid() or public.is_admin())
  with check (uid = auth.uid() or public.is_admin());
create policy profiles_admin_delete on public.profiles for delete to authenticated
  using (public.is_admin() and uid <> auth.uid());

-- Admin grants: readable by the admin themselves or other admins. Written only by admin_set_role().
create policy admins_read on public.admins for select to authenticated
  using (uid = auth.uid() or public.is_admin());

-- Orders: created only through place_order(). Owners read and cancel their own.
create policy orders_read on public.orders for select to authenticated
  using ("userId" = auth.uid() or public.is_admin());
create policy orders_update on public.orders for update to authenticated
  using ("userId" = auth.uid() or public.is_admin())
  with check ("userId" = auth.uid() or public.is_admin());
create policy orders_admin_delete on public.orders for delete to authenticated
  using (public.is_admin());

create policy order_items_read on public.order_items for select to authenticated
  using ("userId" = auth.uid() or public.is_admin());
create policy order_items_admin_delete on public.order_items for delete to authenticated
  using (public.is_admin());

-- Reviews: public sees approved ones; authors manage their own; admins moderate.
create policy reviews_read on public.reviews for select
  using (status = 'approved' or "userId" = auth.uid() or public.is_admin());
create policy reviews_insert on public.reviews for insert to authenticated
  with check (
    "userId" = auth.uid()
    and id = "productId" || '_' || auth.uid()::text
    and public.is_verified()
    and public.is_active_user()
  );
create policy reviews_update on public.reviews for update to authenticated
  using ("userId" = auth.uid() or public.is_admin())
  with check ("userId" = auth.uid() or public.is_admin());
create policy reviews_delete on public.reviews for delete to authenticated
  using ("userId" = auth.uid() or public.is_admin());

-- Newsletter: signed-in customers subscribe themselves; admins manage the list.
create policy subscribers_read on public.subscribers for select to authenticated
  using ("userId" = auth.uid() or public.is_admin());
create policy subscribers_self_insert on public.subscribers for insert to authenticated
  with check ("userId" = auth.uid() and id = auth.uid() and status = 'active' and public.is_verified());
create policy subscribers_admin_update on public.subscribers for update to authenticated
  using (public.is_admin()) with check (public.is_admin());
create policy subscribers_admin_delete on public.subscribers for delete to authenticated
  using (public.is_admin());

-- Store settings: public read, admin write, never deleted.
create policy settings_read on public.settings for select using (true);
create policy settings_admin_insert on public.settings for insert to authenticated
  with check (public.is_admin());
create policy settings_admin_update on public.settings for update to authenticated
  using (public.is_admin()) with check (public.is_admin());

-- ---------------------------------------------------------------------------
-- Grants (RLS above still applies to every row)
-- ---------------------------------------------------------------------------

grant usage on schema public to anon, authenticated;
grant select on public.products, public.reviews, public.settings to anon;
grant select, insert, update, delete on
  public.products, public.profiles, public.orders, public.order_items,
  public.reviews, public.subscribers, public.settings
  to authenticated;
grant select on public.admins to authenticated;

revoke execute on function public.place_order(jsonb, jsonb) from public, anon;
revoke execute on function public.admin_confirm_order(uuid, text) from public, anon;
revoke execute on function public.admin_set_role(uuid, text) from public, anon;
grant execute on function public.place_order(jsonb, jsonb) to authenticated;
grant execute on function public.admin_confirm_order(uuid, text) to authenticated;
grant execute on function public.admin_set_role(uuid, text) to authenticated;
grant execute on function public.is_admin() to authenticated;

-- ---------------------------------------------------------------------------
-- Starting data: store settings and the 8 default jewellery products
-- ---------------------------------------------------------------------------

insert into public.settings (id, "announcementText", "codEnabled", "freeDeliveryNote", "lowStockThreshold", "supportEmail")
values ('store', 'A little sparkle for you — free delivery on your first jewellery order', true, 'Free delivery', 5, 'naruto.kuuunnnn@gmail.com')
on conflict (id) do nothing;

insert into public.products (id, sku, name, category, price, "oldPrice", rating, badge, image, images, stock, active) values
  ('kundan-set',       'JWL-KND-001', 'Floral kundan necklace set',   'Sets',      899,  1799, '4.8', 'Bestseller',  'photo-1617038220319-276d3cfab638', '{photo-1617038220319-276d3cfab638}', 18, true),
  ('pearl-drops',      'JWL-PRL-002', 'Pearl drop earrings',          'Earrings',  249,  499,  '4.7', 'Just in',     'photo-1535632066927-ab7c9ab60908', '{photo-1535632066927-ab7c9ab60908}', 24, true),
  ('dainty-chain',     'JWL-CHN-003', 'Dainty gold-plated chain',     'Necklaces', 399,  799,  '4.6', 'Top rated',   'photo-1599643478518-a784e5dc4c8f', '{photo-1599643478518-a784e5dc4c8f}', 15, true),
  ('crystal-ring',     'JWL-RNG-004', 'Classic crystal ring',         'Rings',     299,  599,  '4.9', 'Loved',       'photo-1605100804763-247f67b3557e', '{photo-1605100804763-247f67b3557e}', 4,  true),
  ('charm-bracelet',   'JWL-BRC-005', 'Layered charm bracelet',       'Bracelets', 349,  699,  '4.5', 'Great value', 'photo-1611591437281-460bfbe1220a', '{photo-1611591437281-460bfbe1220a}', 19, true),
  ('ruby-choker-set',  'JWL-RBY-006', 'Festive ruby-tone choker set', 'Sets',      1199, 2399, '4.8', 'New',         'photo-1611652022419-a9419f74343d', '{photo-1611652022419-a9419f74343d}', 3,  true),
  ('gold-hoops',       'JWL-HPS-007', 'Everyday gold hoops',          'Earrings',  199,  399,  '4.6', 'Bestseller',  'photo-1630019852942-f89202989a59', '{photo-1630019852942-f89202989a59}', 32, true),
  ('gold-anklet-pair', 'JWL-ANK-008', 'Minimal gold anklet pair',     'Anklets',   279,  549,  '4.7', 'Just in',     'photo-1611652022419-a9419f74343d', '{photo-1611652022419-a9419f74343d}', 11, true)
on conflict (id) do nothing;
