-- Nov 30 2026 security fix (Sarah approved): an outside attacker has been making accounts straight against Supabase
-- auth since Nov 28 and probing the app (e.g. weekly_budget = 'notanint', a "victim" account). No paid upgrade or data
-- access was found. This migration closes what the Nov 10 lock (039) left open.

-- 1. The Nov 10 lock, widened. A signed-in (or signed-out) write keeps the old value of every server-only column.
--    New: created_at, the old Kroger token columns, and the server-only keys inside settings (promos = which free
--    grants were given, isTest = test-account flag, campaigns = which campaign emails went out, emailBounce = the
--    address bounced so we stop mailing it, recipesEmailed = recipe emails already sent). The rest of
--    settings stays editable by the family (the Settings page saves the whole object).
--    The role check now also looks at the database role, so a missing JWT claim can't skip it.
create or replace function public.protect_profile_server_columns()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  k text;
begin
  if coalesce(auth.role(), '') in ('authenticated', 'anon') or current_user in ('authenticated', 'anon') then
    new.id                      := old.id;
    new.created_at              := old.created_at;
    new.email                   := old.email;
    new.subscription_status     := old.subscription_status;
    new.is_beta_member          := old.is_beta_member;
    new.family_until            := old.family_until;
    new.trial_starts_at         := old.trial_starts_at;
    new.trial_ends_at           := old.trial_ends_at;
    new.stripe_customer_id      := old.stripe_customer_id;
    new.household_id            := old.household_id;
    new.referral_code           := old.referral_code;
    new.referred_by             := old.referred_by;
    new.email_sequence_sent     := old.email_sequence_sent;
    new.signup_source           := old.signup_source;
    new.calendar_token          := old.calendar_token;
    new.kroger_access_token     := old.kroger_access_token;
    new.kroger_refresh_token    := old.kroger_refresh_token;
    new.kroger_token_expires_at := old.kroger_token_expires_at;
    if new.settings is null or jsonb_typeof(new.settings) <> 'object' then
      new.settings := old.settings;
    elsif new.settings is distinct from old.settings then
      foreach k in array array['promos', 'isTest', 'campaigns', 'emailBounce', 'recipesEmailed'] loop
        if old.settings ? k then
          new.settings := jsonb_set(new.settings, array[k], old.settings -> k, true);
        else
          new.settings := new.settings - k;
        end if;
      end loop;
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function public.protect_profile_server_columns() from public, anon, authenticated;

-- 2. Profile fields the family types in: the server checks them too (lib/profile-validate.ts), and the database
--    refuses anything outside these shapes, so a direct REST write can't store junk like 'notanint'.
update public.profiles set weekly_budget = '$150' where weekly_budget !~ '^\$[0-9]{1,4}\+?$';
alter table public.profiles
  add constraint profiles_weekly_budget_shape check (weekly_budget ~ '^\$[0-9]{1,4}\+?$') not valid,
  add constraint profiles_family_size_range check (family_size between 1 and 20) not valid,
  add constraint profiles_max_cook_time_range check (max_cook_time between 5 and 240) not valid,
  add constraint profiles_subscription_status_enum check (subscription_status in
    ('free', 'active', 'trialing', 'past_due', 'canceled', 'incomplete', 'incomplete_expired', 'unpaid', 'paused')) not valid,
  add constraint profiles_full_name_len check (char_length(full_name) <= 120) not valid,
  add constraint profiles_preferred_store_len check (char_length(preferred_store) <= 40) not valid,
  add constraint profiles_cuisine_len check (char_length(cuisine_preference) <= 300) not valid,
  add constraint profiles_timezone_shape check (timezone ~ '^[A-Za-z_]+(/[A-Za-z0-9_+-]+){0,2}$' and char_length(timezone) <= 64) not valid,
  add constraint profiles_dietary_count check (cardinality(dietary_needs) <= 30) not valid,
  add constraint profiles_settings_object check (jsonb_typeof(settings) = 'object' and pg_column_size(settings) <= 131072) not valid;
alter table public.profiles validate constraint profiles_weekly_budget_shape;
alter table public.profiles validate constraint profiles_family_size_range;
alter table public.profiles validate constraint profiles_max_cook_time_range;
alter table public.profiles validate constraint profiles_subscription_status_enum;
alter table public.profiles validate constraint profiles_full_name_len;
alter table public.profiles validate constraint profiles_preferred_store_len;
alter table public.profiles validate constraint profiles_cuisine_len;
alter table public.profiles validate constraint profiles_timezone_shape;
alter table public.profiles validate constraint profiles_dietary_count;
alter table public.profiles validate constraint profiles_settings_object;

-- 3. Cross-household writes. list_items and weekly_sales let a signed-in user insert a row tagged with ANOTHER
--    family's user_id or household_id (the check was "mine OR my household", per column), so it would show up in that
--    family's list. Now a row must belong to the writer: their own user_id, or a member of their own household, and a
--    household_id (if any) that is their own. No such rows exist (checked Nov 30 2026).
drop policy if exists "list_items: own insert" on public.list_items;
drop policy if exists "list_items: household update" on public.list_items;
create policy "list_items: own insert" on public.list_items for insert with check (
  (household_id is null or household_id = my_household_id())
  and (user_id = auth.uid() or (household_id = my_household_id()
       and user_id in (select p.id from public.profiles p where p.household_id = my_household_id())))
);
create policy "list_items: household update" on public.list_items for update
  using ((user_id = auth.uid()) or (household_id = my_household_id()))
  with check (
    (household_id is null or household_id = my_household_id())
    and (user_id = auth.uid() or (household_id = my_household_id()
         and user_id in (select p.id from public.profiles p where p.household_id = my_household_id())))
  );
alter table public.list_items add constraint list_items_link_https check (link_url is null or link_url ~* '^https://') not valid;
alter table public.list_items validate constraint list_items_link_https;

drop policy if exists "weekly_sales: own" on public.weekly_sales;
create policy "weekly_sales: own" on public.weekly_sales for all
  using ((user_id = auth.uid()) or (household_id = my_household_id()))
  with check (user_id = auth.uid() and (household_id is null or household_id = my_household_id()));

-- 4. Per-user rate limits for the AI routes (lib/rate-limit.ts). Fixed windows; only the server (service role) can
--    touch the table or call the function.
create table if not exists public.rate_limits (
  user_id uuid not null,
  bucket text not null,
  window_start timestamptz not null,
  hits integer not null default 0,
  primary key (user_id, bucket, window_start)
);
alter table public.rate_limits enable row level security;
revoke all on public.rate_limits from anon, authenticated;

create or replace function public.hit_rate_limit(p_user uuid, p_bucket text, p_limit integer, p_window_seconds integer)
returns table (allowed boolean, hits integer, retry_after integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  ws timestamptz := to_timestamp(floor(extract(epoch from now()) / p_window_seconds) * p_window_seconds);
  n integer;
begin
  insert into public.rate_limits as r (user_id, bucket, window_start, hits) values (p_user, p_bucket, ws, 1)
  on conflict (user_id, bucket, window_start) do update set hits = r.hits + 1
  returning r.hits into n;
  if random() < 0.01 then
    delete from public.rate_limits where window_start < now() - interval '2 days';
  end if;
  return query select n <= p_limit, n,
    greatest(1, ceil(extract(epoch from (ws + make_interval(secs => p_window_seconds) - now()))))::integer;
end;
$$;
revoke execute on function public.hit_rate_limit(uuid, text, integer, integer) from public, anon, authenticated;
grant execute on function public.hit_rate_limit(uuid, text, integer, integer) to service_role;
