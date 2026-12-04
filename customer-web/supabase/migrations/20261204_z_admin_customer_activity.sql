alter table public.bookings
  add column if not exists customer_email text;

create index if not exists bookings_customer_id_idx
  on public.bookings (customer_id)
  where customer_id is not null;

insert into public.customer_auth_activity (
  user_id,
  event_type,
  email,
  full_name,
  phone,
  user_role,
  occurred_at
)
select
  account.id,
  'signup',
  account.email,
  coalesce(
    account.raw_user_meta_data ->> 'full_name',
    account.raw_user_meta_data ->> 'name'
  ),
  account.raw_user_meta_data ->> 'phone',
  coalesce(account.raw_app_meta_data ->> 'role', 'customer'),
  account.created_at
from auth.users as account
where not exists (
  select 1
  from public.customer_auth_activity as activity
  where activity.user_id = account.id
    and activity.event_type = 'signup'
);

with account_phones as (
  select
    id as user_id,
    right(
      regexp_replace(coalesce(raw_user_meta_data ->> 'phone', ''), '\D', '', 'g'),
      10
    ) as phone
  from auth.users
  where length(
    regexp_replace(coalesce(raw_user_meta_data ->> 'phone', ''), '\D', '', 'g')
  ) >= 10
),
unique_account_phones as (
  select phone, min(user_id::text)::uuid as user_id
  from account_phones
  group by phone
  having count(*) = 1
)
update public.bookings as booking
set customer_id = account.user_id,
    customer_email = auth_user.email
from unique_account_phones as account
join auth.users as auth_user on auth_user.id = account.user_id
where booking.customer_id is null
  and right(
    regexp_replace(coalesce(booking.customer_phone, ''), '\D', '', 'g'),
    10
  ) = account.phone
  and length(
    regexp_replace(coalesce(booking.customer_phone, ''), '\D', '', 'g')
  ) >= 10;

create or replace view public.admin_customer_activity as
with booking_counts as (
  select customer_id as user_id, count(*)::bigint as booking_count
  from public.bookings
  where customer_id is not null
  group by customer_id
),
customer_events as (
  select
    activity.id,
    activity.user_id,
    activity.event_type,
    activity.email,
    activity.full_name,
    activity.phone,
    activity.occurred_at,
    min(activity.occurred_at) filter (
      where activity.event_type = 'signup'
    ) over (partition by activity.user_id) as account_created_at,
    count(*) filter (
      where activity.event_type = 'login'
    ) over (partition by activity.user_id) as login_count,
    count(*) filter (
      where activity.event_type = 'logout'
    ) over (partition by activity.user_id) as logout_count
  from public.customer_auth_activity as activity
  join auth.users as auth_user on auth_user.id = activity.user_id
  where activity.user_role = 'customer'
    and coalesce(auth_user.raw_app_meta_data ->> 'role', 'customer') = 'customer'
)
select
  customer_events.id,
  customer_events.user_id,
  customer_events.event_type,
  customer_events.email,
  customer_events.full_name,
  customer_events.phone,
  customer_events.occurred_at,
  customer_events.account_created_at,
  customer_events.login_count,
  customer_events.logout_count,
  coalesce(booking_counts.booking_count, 0)::bigint as booking_count
from customer_events
left join booking_counts using (user_id);

revoke all on public.admin_customer_activity from public, anon, authenticated;
grant select on public.admin_customer_activity to service_role;
