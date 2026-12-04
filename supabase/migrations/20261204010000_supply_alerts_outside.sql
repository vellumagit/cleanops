-- Supply alerts for someone outside the company (src/lib/stock-alerts.ts).
--
-- A cleaning company keeps supplies at a client's place: toilet paper and
-- detergent in a host's rental. When an item runs low the host wants to be
-- told, so they can send more. Two tables:
--
--   stock_contacts            a person outside the company who has been
--                             asked whether they want these alerts. Nothing
--                             is sent to them, apart from the one invitation,
--                             until THEY say yes on their own page, where
--                             they also choose email or text.
--   inventory_item_watchers   which items each person hears about.
--
-- There is no link token in either table. The person's page is opened with a
-- signed link the server computes (like review links), so nobody who can read
-- these rows, the office included, can open the page and say yes for them.
--
-- New tables only; nothing existing changes. Run before deploying the code
-- that reads them: until then the inventory item page fails to load.

create table if not exists public.stock_contacts (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  -- Set when the person was picked from the client list. Their details are
  -- copied here, so editing or archiving the client changes nothing.
  client_id        uuid references public.clients(id) on delete set null,
  name             text not null check (length(name) between 1 and 200),
  email            text check (email is null or length(email) between 3 and 320),
  phone            text check (phone is null or length(phone) between 7 and 20),
  -- How they chose to hear. Null until they answer.
  channel          text check (channel in ('email', 'sms')),
  status           text not null default 'invited' check (status in ('invited', 'active', 'stopped')),
  invited_by       uuid references public.memberships(id) on delete set null,
  invited_at       timestamptz,
  invite_via       text check (invite_via in ('email', 'sms')),
  responded_at     timestamptz,
  stopped_at       timestamptz,
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  constraint stock_contacts_reachable check (email is not null or phone is not null),
  constraint stock_contacts_active_has_channel check (status <> 'active' or channel is not null),
  constraint stock_contacts_channel_has_address check (
    channel is null
    or (channel = 'email' and email is not null)
    or (channel = 'sms' and phone is not null)
  )
);

create index if not exists stock_contacts_organization_id_idx on public.stock_contacts (organization_id);
-- One record per email address in a company: adding the same host to a
-- second item finds them, and never asks them twice.
create unique index if not exists stock_contacts_org_email_key
  on public.stock_contacts (organization_id, lower(email))
  where email is not null;

drop trigger if exists stock_contacts_set_updated_at on public.stock_contacts;
create trigger stock_contacts_set_updated_at
before update on public.stock_contacts
for each row execute function public.set_updated_at();

create table if not exists public.inventory_item_watchers (
  id               uuid primary key default gen_random_uuid(),
  organization_id  uuid not null references public.organizations(id) on delete cascade,
  item_id          uuid not null references public.inventory_items(id) on delete cascade,
  contact_id       uuid not null references public.stock_contacts(id) on delete cascade,
  -- When this person was last told this item was low.
  last_alert_at    timestamptz,
  created_by       uuid references public.memberships(id) on delete set null,
  created_at       timestamptz not null default now(),
  constraint inventory_item_watchers_once unique (item_id, contact_id)
);

create index if not exists inventory_item_watchers_organization_id_idx on public.inventory_item_watchers (organization_id);
create index if not exists inventory_item_watchers_contact_id_idx on public.inventory_item_watchers (contact_id);

-- The item, the person and the link must all belong to one company, whatever
-- wrote the row.
create or replace function public.inventory_item_watchers_same_org()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if not exists (select 1 from public.inventory_items i where i.id = new.item_id and i.organization_id = new.organization_id) then
    raise exception 'That item belongs to another company' using errcode = '23514';
  end if;
  if not exists (select 1 from public.stock_contacts c where c.id = new.contact_id and c.organization_id = new.organization_id) then
    raise exception 'That person belongs to another company' using errcode = '23514';
  end if;
  return new;
end;
$$;

drop trigger if exists inventory_item_watchers_same_org on public.inventory_item_watchers;
create trigger inventory_item_watchers_same_org
before insert or update on public.inventory_item_watchers
for each row execute function public.inventory_item_watchers_same_org();

-- Access: the office (owner, admin, manager), as for inventory itself.
-- Cleaners have no read: these are other people's contact details. The
-- person's own page and the alerts go through the server.
alter table public.stock_contacts enable row level security;
alter table public.stock_contacts force row level security;
alter table public.inventory_item_watchers enable row level security;
alter table public.inventory_item_watchers force row level security;

drop policy if exists "office reads stock_contacts" on public.stock_contacts;
create policy "office reads stock_contacts"
on public.stock_contacts for select
to authenticated
using (public.current_user_has_role(organization_id, array['owner','admin','manager']::public.membership_role[]));

drop policy if exists "office reads inventory_item_watchers" on public.inventory_item_watchers;
create policy "office reads inventory_item_watchers"
on public.inventory_item_watchers for select
to authenticated
using (public.current_user_has_role(organization_id, array['owner','admin','manager']::public.membership_role[]));

-- No insert, update or delete policy for signed-in users: every write goes
-- through a server action that checks the role and then writes as the server
-- (src/app/app/inventory/watcher-actions.ts). A person's answer (yes, email
-- or text, stop) is theirs alone to change, so the office gets no direct
-- write on status or channel.

comment on table public.stock_contacts is
  'A person outside the company invited to hear when supplies run low. Receives nothing but the invitation until status = active, which only they can set from their own signed link.';
comment on table public.inventory_item_watchers is
  'Which inventory items a stock_contacts person hears about.';
