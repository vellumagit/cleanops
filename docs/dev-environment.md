# Dev environment

A free Supabase project with made-up data, for local dev and Vercel previews.
Production is never used for either.

| Command | Runs on |
|---|---|
| `npm run dev` | the dev project (`.env.dev`); refuses if there isn't one |
| `npm run dev:live` | **production** (`.env.local`) |
| `npm run dev:db -- init` | sets up an empty dev project |
| `npm run dev:db -- push` | runs migrations added since |
| `npm run dev:db -- seed` | a made-up company dated from today; run again to rebuild it |
| `npm run dev:db -- status` | which migrations haven't run |
| `npm run dev:db -- reset --yes` | deletes everything in dev and starts over |
| `npm run wipe` | the dev project |
| `npm run seed` | **production**, for the Velluma demo company |

Anything `.env.dev` doesn't set is off, even if `.env.local` has a live value:
no email, texts, payments or calendars until a test key is added.

The scripts refuse the live project by its ref, refuse live Stripe keys, and
only touch a database that `init` marked (schema `sollos_dev`).

## Setting it up

1. In Supabase, make a **new organization on the Free plan**, then a project in
   it. Region: West US (Oregon), `us-west-2`, like production. Not inside the
   paid organization, where a second project costs money.
2. Copy `.env.dev.example` to `.env.dev` and fill in the four values:
   project URL, publishable (or anon) key, secret (or service_role) key, and
   Connect → **Session pooler** with the database password filled in. The direct
   connection needs IPv6, which most home networks don't have.
3. Authentication → URL Configuration: Site URL `http://localhost:3000`;
   redirect URLs `http://localhost:3000/**` and, for previews,
   `https://cleanops-*-vellumagits-projects.vercel.app/**`.
4. `npm run dev:db -- init`, then `npm run dev:db -- seed`, then `npm run dev`.
   The owner's email is printed; the password is `DEV_OWNER_PASSWORD` in `.env.dev`.

## Vercel previews

`next.config.ts` stops a preview build that would use the live database or live
Stripe keys (`src/lib/production-guard.ts`). Until the steps below are done,
**every preview build fails**, on purpose. Production builds are not affected.

In Vercel → cleanops → Settings → Environment Variables, most rows are shared
by Production and Preview:

1. For each row below, edit it and untick **Preview** (leave Production ticked).
   Never delete the row: that removes the production value too.
2. Add a new row with the same name, **Preview only**, with the dev value.

| Variables | Preview value |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY` | from `.env.dev` |
| `STRIPE_SECRET_KEY`, `NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY` | test keys, or none |
| `STRIPE_ENABLED` | `false`, or `true` with test keys |
| `STRIPE_WEBHOOK_SECRET`, `STRIPE_CONNECT_CLIENT_ID`, `STRIPE_CONNECT_WEBHOOK_SECRET`, `STRIPE_PRICE_*` | test values, or none |
| `RESEND_API_KEY`, `MAILERSEND_API_KEY`, `RESEND_WEBHOOK_SECRET` | none (seeded addresses would bounce) |
| `TWILIO_*` | none |
| `INTEGRATION_ENCRYPTION_KEY` | a new one (see `src/lib/crypto.ts`) |
| `CRON_SECRET` | a new one |
| `GOOGLE_CALENDAR_*`, `QUICKBOOKS_*`, `SQUARE_*`, `SAGE_*` | none |
| `UPSTASH_*`, `VAPID_PRIVATE_KEY`, `NEXT_PUBLIC_VAPID_PUBLIC_KEY` | none |
| `NEXT_PUBLIC_SITE_URL` | the preview address you use, e.g. a `dev` branch's `https://cleanops-git-dev-vellumagits-projects.vercel.app`. Left out, some links fall back to sollos3.com |

The guard checks only the Supabase and Stripe rows. The rest are yours to do.
Vercel doesn't run crons on previews; call one by hand with the preview's
`CRON_SECRET`.

## Good to know

- A free project pauses after a week without activity. Restore it from the
  Supabase dashboard.
- Run a new migration on dev first (`dev:db -- push`), then in production.
- Supabase's built-in email sends very few messages, and only to your team.
  Seeded people are already confirmed, so signing in needs none.
- Dev only holds made-up data. The seeded cleaners' password is in this public
  repo, so never put real client data in it.
