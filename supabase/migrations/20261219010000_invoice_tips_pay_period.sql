alter table public.invoice_tips
  add column if not exists paid_period_start date,
  add column if not exists paid_period_end date;

alter table public.invoice_tips
  drop constraint if exists invoice_tips_paid_period_pair_check;

alter table public.invoice_tips
  add constraint invoice_tips_paid_period_pair_check
  check (
    (paid_period_start is null and paid_period_end is null)
    or (
      paid_period_start is not null
      and paid_period_end is not null
      and paid_period_end >= paid_period_start
      and paid_out_at is not null
      and kept_by_business = false
    )
  );

create index if not exists invoice_tips_paid_period_idx
  on public.invoice_tips (organization_id, paid_period_start, paid_period_end)
  where paid_period_start is not null and kept_by_business = false;

comment on column public.invoice_tips.paid_period_start is
  'Start date of the payroll period the tip was handed over in; legacy paid tips remain NULL until explicitly assigned.';

comment on column public.invoice_tips.paid_period_end is
  'End date of the payroll period the tip was handed over in; paired with paid_period_start.';

notify pgrst, 'reload schema';
