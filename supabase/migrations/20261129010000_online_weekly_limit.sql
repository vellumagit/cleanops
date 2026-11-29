-- How many visits a company lets its booking page book straight away in one
-- week (src/lib/online-week-limit.ts).
--
-- Brian, 2026-11-28: with the booking link on a website, a company that
-- books straight away has no say in how much extra work arrives. "I can take
-- like 10 extra bookings per week, booked directly without my approval."
--
-- The limit counts every visit booked online for that week, Monday to Sunday
-- on the company's calendar, cancelled ones aside. From then on a booking
-- for that week is saved Pending: the time is held, and it waits for the
-- office, exactly as when a company confirms each one. Empty means no limit,
-- which is how every page stays until its owner sets one.
--
-- The count is taken under the same lock as the save
-- (insert_online_booking_if_room), so visitors pressing at the same moment
-- can't share the last place.
--
-- Additive: the function the live code calls is unchanged. Run BEFORE the
-- push. Safe to run twice.

begin;

alter table public.booking_pages
  add column if not exists instant_per_week integer;

alter table public.booking_pages
  drop constraint if exists booking_pages_instant_per_week_check;
alter table public.booking_pages
  add constraint booking_pages_instant_per_week_check
  check (instant_per_week is null or instant_per_week between 1 and 500);

comment on column public.booking_pages.instant_per_week is
  'How many visits a week can be booked online without the office confirming them. Null: no limit. Only read when time_booking is instant.';

create or replace function public.insert_online_booking(
  p_row jsonb,
  p_end timestamptz,
  p_free integer,
  p_need integer,
  p_gap_minutes integer,
  p_shares boolean,
  p_week_from timestamptz,
  p_week_to timestamptz,
  p_week_limit integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_org uuid := (p_row->>'organization_id')::uuid;
  v_row jsonb := p_row;
  v_taken integer;
  v_id uuid;
begin
  if v_org is null then
    raise exception 'Invalid online booking' using errcode = '22023';
  end if;

  -- The lock the save itself takes (it is re-entrant), taken before the
  -- count so the count and the insert are one step.
  perform pg_advisory_xact_lock(hashtextextended(v_org::text, 1618033988));

  if p_week_limit is not null and p_row->>'status' = 'confirmed' then
    select count(*) into v_taken
      from public.bookings b
     where b.organization_id = v_org
       and b.booked_online_at is not null
       and b.status <> 'cancelled'
       and b.scheduled_at >= p_week_from
       and b.scheduled_at < p_week_to;
    if v_taken >= p_week_limit then
      v_row := jsonb_set(p_row, '{status}', '"pending"'::jsonb);
    end if;
  end if;

  v_id := public.insert_online_booking_if_room(v_row, p_end, p_free, p_need, p_gap_minutes, p_shares);
  if v_id is null then
    return null;
  end if;
  return jsonb_build_object('id', v_id, 'status', v_row->>'status');
end;
$$;

revoke all on function public.insert_online_booking(jsonb, timestamptz, integer, integer, integer, boolean, timestamptz, timestamptz, integer)
  from public, anon, authenticated;
grant execute on function public.insert_online_booking(jsonb, timestamptz, integer, integer, integer, boolean, timestamptz, timestamptz, integer)
  to service_role;

commit;

notify pgrst, 'reload schema';
