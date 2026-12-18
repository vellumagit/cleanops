-- A checklist explicitly attached to a recurring booking is part of the
-- series from then on, including visits generated after the current window.

create table if not exists public.booking_series_checklist_templates (
  organization_id uuid not null references public.organizations(id) on delete cascade,
  series_id uuid not null references public.booking_series(id) on delete cascade,
  template_id uuid not null references public.checklist_templates(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (series_id, template_id)
);

create index if not exists booking_series_checklist_templates_org_template_idx
  on public.booking_series_checklist_templates (organization_id, template_id);

alter table public.booking_series_checklist_templates enable row level security;

create or replace function public.attach_checklist_template_to_booking(
  p_organization_id uuid,
  p_booking_id uuid,
  p_template_id uuid
)
returns integer
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_series_id uuid;
  v_item_count integer;
  v_inserted integer;
begin
  if p_organization_id is null or p_booking_id is null or p_template_id is null then
    raise exception 'Missing template or booking id.' using errcode = '22023';
  end if;

  select b.series_id
    into v_series_id
    from public.bookings b
   where b.id = p_booking_id
     and b.organization_id = p_organization_id
   for update;

  if not found then
    raise exception 'Job not found.' using errcode = 'P0002';
  end if;

  if not exists (
    select 1
      from public.checklist_templates t
     where t.id = p_template_id
       and t.organization_id = p_organization_id
  ) then
    raise exception 'Template not found.' using errcode = 'P0002';
  end if;

  select count(*)
    into v_item_count
    from public.checklist_template_items ti
   where ti.template_id = p_template_id
     and ti.organization_id = p_organization_id;

  if v_item_count = 0 then
    raise exception 'Template has no items.' using errcode = '22023';
  end if;

  if v_series_id is not null then
    perform 1
      from public.booking_series s
     where s.id = v_series_id
       and s.organization_id = p_organization_id
     for update;

    if not found then
      raise exception 'Recurring series not found.' using errcode = 'P0002';
    end if;

    insert into public.booking_series_checklist_templates
      (organization_id, series_id, template_id)
    values
      (p_organization_id, v_series_id, p_template_id)
    on conflict (series_id, template_id) do nothing;
  end if;

  with eligible_bookings as (
    select b.id, b.organization_id
      from public.bookings b
     where b.organization_id = p_organization_id
       and (
         b.id = p_booking_id
         or (
           v_series_id is not null
           and b.series_id = v_series_id
           and b.scheduled_at >= now()
           and b.status in ('pending', 'confirmed', 'en_route')
         )
       )
  ),
  next_ordinals as (
    select b.id,
           b.organization_id,
           coalesce(max(x.ordinal) + 1, 0) as next_ordinal
      from eligible_bookings b
      left join public.booking_checklist_items x on x.booking_id = b.id
     group by b.id, b.organization_id
  )
  insert into public.booking_checklist_items
    (organization_id, booking_id, source_template_id, ordinal, title, phase, is_required, kind)
  select b.organization_id,
         b.id,
         ti.template_id,
         b.next_ordinal + row_number() over (partition by b.id order by ti.ordinal) - 1,
         ti.title,
         ti.phase,
         ti.is_required,
         ti.kind
    from next_ordinals b
    join public.checklist_template_items ti
      on ti.template_id = p_template_id
     and ti.organization_id = p_organization_id
   where not exists (
     select 1
       from public.booking_checklist_items x
      where x.booking_id = b.id
        and x.source_template_id = p_template_id
   )
   order by b.id, ti.ordinal;

  get diagnostics v_inserted = row_count;
  return v_inserted;
end;
$$;

create or replace function public.apply_series_checklist_on_booking()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.series_id is null then
    return new;
  end if;

  perform 1
    from public.booking_series s
   where s.id = new.series_id
     and s.organization_id = new.organization_id
   for update;

  if not found then
    return new;
  end if;

  with series_templates as (
    select t.id
      from public.booking_series_checklist_templates st
      join public.checklist_templates t
        on t.id = st.template_id
       and t.organization_id = st.organization_id
     where st.series_id = new.series_id
       and st.organization_id = new.organization_id
  ),
  next_ordinal as (
    select coalesce(max(x.ordinal) + 1, 0) as value
      from public.booking_checklist_items x
     where x.booking_id = new.id
  )
  insert into public.booking_checklist_items
    (organization_id, booking_id, source_template_id, ordinal, title, phase, is_required, kind)
  select new.organization_id,
         new.id,
         ti.template_id,
         n.value + row_number() over (order by t.name, ti.ordinal) - 1,
         ti.title,
         ti.phase,
         ti.is_required,
         ti.kind
    from series_templates st
    join public.checklist_templates t on t.id = st.id
    join public.checklist_template_items ti on ti.template_id = t.id
    cross join next_ordinal n
   where not exists (
     select 1
       from public.booking_checklist_items x
      where x.booking_id = new.id
        and x.source_template_id = t.id
   );

  return new;
end;
$$;

drop trigger if exists apply_series_checklist_after_booking_insert on public.bookings;
create trigger apply_series_checklist_after_booking_insert
  after insert on public.bookings
  for each row execute function public.apply_series_checklist_on_booking();

revoke all on function public.attach_checklist_template_to_booking(uuid, uuid, uuid)
  from public, anon, authenticated;
grant execute on function public.attach_checklist_template_to_booking(uuid, uuid, uuid)
  to service_role;

notify pgrst, 'reload schema';
