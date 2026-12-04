create table if not exists public.customer_auth_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  event_type text not null
    check (event_type in ('signup', 'login', 'logout')),
  email text,
  full_name text,
  phone text,
  user_role text not null default 'customer',
  occurred_at timestamptz not null default now()
);

create index if not exists customer_auth_activity_occurred_at_idx
  on public.customer_auth_activity (occurred_at desc);

alter table public.customer_auth_activity enable row level security;

revoke all on public.customer_auth_activity from anon, authenticated;
grant insert on public.customer_auth_activity to authenticated;

drop policy if exists "Users can record their own auth activity"
  on public.customer_auth_activity;
create policy "Users can record their own auth activity"
  on public.customer_auth_activity
  for insert
  to authenticated
  with check (
    auth.uid() = user_id
    and event_type in ('login', 'logout')
    and user_role = coalesce(auth.jwt() -> 'app_metadata' ->> 'role', 'customer')
  );

create or replace function public.log_new_auth_user_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.customer_auth_activity (
    user_id,
    event_type,
    email,
    full_name,
    phone,
    user_role
  )
  values (
    new.id,
    'signup',
    new.email,
    coalesce(
      new.raw_user_meta_data ->> 'full_name',
      new.raw_user_meta_data ->> 'name'
    ),
    new.raw_user_meta_data ->> 'phone',
    coalesce(new.raw_app_meta_data ->> 'role', 'customer')
  );

  return new;
end;
$$;

revoke all on function public.log_new_auth_user_activity()
  from public, anon, authenticated;

drop trigger if exists on_auth_user_created_activity on auth.users;
create trigger on_auth_user_created_activity
  after insert on auth.users
  for each row execute function public.log_new_auth_user_activity();
