-- The same-day reminder text (src/lib/same-day-text.ts).
--
-- Holds the START TIME the text was last handled for, not a yes/no. A visit
-- moved to another time no longer matches its own stamp, so it is texted
-- about again without every place that moves a visit having to clear this.
--
-- Nullable; nothing existing changes. Run before deploying the code that
-- reads it: until then the same-day texts cron fails and sends nothing.

alter table public.bookings
  add column if not exists same_day_text_for timestamptz;

comment on column public.bookings.same_day_text_for is
  'The scheduled_at the same-day reminder text was last handled for. Set before the text goes out, so a visit is texted about at most once per start time.';
