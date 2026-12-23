-- Store owners are kept only in the database.
--
-- Before: one owner email was written into the SQL, the browser code and the Node server.
-- Now:    owner emails live in public.store_owners, which no browser can read or change
--         (RLS on, no policies, no grants). Every admin decision goes through is_admin(),
--         is_owner_email() and is_owner_uid(), which run inside Supabase.
--
-- To add or remove an owner later, run in the SQL editor (service role):
--   insert into public.store_owners (email) values ('someone@example.com');
--   delete from public.store_owners where email = 'someone@example.com';
-- Emails are stored trimmed and in lower case, whatever you type.

create table if not exists public.store_owners (
  email       text primary key
              check (char_length(email) between 3 and 254
                     and email = lower(btrim(email))
                     and email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$'),
  "createdAt" timestamptz not null default now()
);

-- Normalise whatever is typed before the checks above run.
create or replace function public.normalise_owner_email()
returns trigger language plpgsql as $$
begin
  new.email := lower(btrim(new.email));
  return new;
end;
$$;
drop trigger if exists a_normalise on public.store_owners;
create trigger a_normalise before insert or update on public.store_owners
  for each row execute function public.normalise_owner_email();

alter table public.store_owners enable row level security;
revoke all on public.store_owners from public, anon, authenticated;

insert into public.store_owners (email) values
  ('bhavnasarile007@gmail.com'),
  ('dynoaryan@gmail.com')
on conflict (email) do nothing;

-- True when the email belongs to a store owner.
create or replace function public.is_owner_email(p_email text)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.store_owners o
    where o.email = lower(btrim(coalesce(p_email, '')))
  );
$$;

-- True when the account belongs to a store owner. Answers only for admins
-- (it is used in admin-only checks), so customers can't probe who the owners are.
create or replace function public.is_owner_uid(p_uid uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select (auth.uid() is null or public.is_admin()) and exists (
    select 1 from auth.users u
    where u.id = p_uid and public.is_owner_email(u.email)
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
        public.is_owner_email(u.email)
        or exists (select 1 from public.admins a where a.uid = u.id)
      )
  );
$$;

-- Admin console: which accounts are owners (ids only, never the owner email list).
create or replace function public.admin_owner_uids()
returns setof uuid language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only store administrators can do this.' using errcode = '42501';
  end if;
  return query
    select u.id from auth.users u where public.is_owner_email(u.email);
end;
$$;

-- The old single-email helper is no longer used anywhere.
drop function if exists public.bootstrap_admin_email();

-- ---------------------------------------------------------------------------
-- Functions that used the old helper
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
    if ('status' = any(changed) or 'role' = any(changed))
       and (old.uid = auth.uid() or public.is_owner_uid(old.uid)) then
      raise exception 'A store owner''s account and your own account cannot be changed this way.' using errcode = '42501';
    end if;
    return new;
  end if;
  if not changed <@ array['name', 'photoURL', 'providers', 'lastLoginAt'] then
    raise exception 'You can only change your name and photo.' using errcode = '42501';
  end if;
  return new;
end;
$$;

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
      case when public.is_owner_email(new.email) then 'admin' else 'customer' end,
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
  if public.is_owner_uid(p_uid) then
    raise exception 'A store owner''s admin access can''t be changed.' using errcode = '42501';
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

-- Owners' accounts can't be deleted from the admin console either.
drop policy if exists profiles_admin_delete on public.profiles;
create policy profiles_admin_delete on public.profiles for delete to authenticated
  using (public.is_admin() and uid <> auth.uid() and not public.is_owner_uid(uid));

-- Owners who already signed up before this migration show as admins.
update public.profiles p set role = 'admin'
where p.role <> 'admin' and public.is_owner_uid(p.uid);

-- ---------------------------------------------------------------------------
-- Grants
-- ---------------------------------------------------------------------------

revoke execute on function public.is_owner_email(text) from public, anon, authenticated;
revoke execute on function public.is_owner_uid(uuid) from public, anon;
grant execute on function public.is_owner_uid(uuid) to authenticated; -- used by RLS and guard triggers
revoke execute on function public.admin_owner_uids() from public, anon;
grant execute on function public.admin_owner_uids() to authenticated;
