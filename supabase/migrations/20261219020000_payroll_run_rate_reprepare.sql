alter table public.payroll_runs
  add column if not exists needs_reprepare boolean not null default false;

comment on column public.payroll_runs.needs_reprepare is
  'TRUE when an effective pay-rate change repriced underlying shift snapshots after this draft was prepared. The draft amounts remain unchanged and it must be deleted and prepared again before finalizing.';

notify pgrst, 'reload schema';
