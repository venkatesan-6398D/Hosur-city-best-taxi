alter table public.bookings
  add column if not exists created_at timestamptz,
  add column if not exists status_updated_at timestamptz,
  add column if not exists is_archived boolean not null default false,
  add column if not exists archived_at timestamptz,
  add column if not exists archived_by uuid references auth.users (id) on delete set null;

create index if not exists bookings_archive_created_at_idx
  on public.bookings (is_archived, created_at desc);

create or replace function public.set_booking_timestamps()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_at := coalesce(new.created_at, now());
    new.status_updated_at := coalesce(new.status_updated_at, now());
  elsif new.status is distinct from old.status then
    new.status_updated_at := now();
  end if;

  return new;
end;
$$;

revoke all on function public.set_booking_timestamps()
  from public, anon, authenticated;

drop trigger if exists set_booking_timestamps on public.bookings;
create trigger set_booking_timestamps
  before insert or update on public.bookings
  for each row execute function public.set_booking_timestamps();

notify pgrst, 'reload schema';
