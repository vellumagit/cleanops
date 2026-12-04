/**
 * The client portal, pressed as the people who press it, against a real
 * database behind the real PostgREST (and the stack's stand-ins for the
 * sign-in service's user list and create). Outbound email is caught.
 *
 *   the office invites a client      a link, emailed, good for 14 days
 *   (getting in from that link, or by email, is client-sign-in.api.test.ts)
 *   the client leaves a note         on their own visit; the crew is told
 *   the client asks for a booking    the office is told, and answers it
 *
 * A client writes only through these actions, never as themselves, so the
 * checks that matter are the ones the actions make: their own visit and
 * nobody else's, no card numbers stored, one login per link, and an
 * archived client locked out.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { hasPostgrest, startApi, type Api } from "./api";
import { addClient, addMember, addOrg, type Member } from "./harness";
import { request, settle } from "./next-stubs";

type Sent = { to: string; subject: string; text?: string; html?: string };
const outbox = vi.hoisted(() => ({ email: [] as Sent[] }));
vi.mock("next/headers", async () => (await import("./next-stubs")).nextHeaders());
vi.mock("next/cache", async () => (await import("./next-stubs")).nextCache());
vi.mock("next/navigation", async () => (await import("./next-stubs")).nextNavigation());
vi.mock("next/server", async (importOriginal) => ({
  ...(await importOriginal<typeof import("next/server")>()),
  ...(await import("./next-stubs")).nextServer(),
}));
vi.mock("@/lib/email", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/email")>()),
  sendEmail: async (a: Sent) => {
    outbox.email.push(a);
    return true;
  },
  sendOrgEmail: async (_o: string, a: Sent) => {
    outbox.email.push(a);
    return true;
  },
}));

let api: Api;
let restoreEnv: () => void;

beforeAll(async () => {
  if (!hasPostgrest) return;
  api = await startApi();
  restoreEnv = api.useAsSupabase();
}, 240_000);

afterAll(async () => {
  restoreEnv?.();
  await api?.stop();
});

beforeEach(() => {
  request.cookies = [];
  request.after = [];
  outbox.email.length = 0;
});

/** Signed in as this auth user (a client or a member); a redirect is an answer too. */
async function asUser<T>(userId: string | null, press: () => Promise<T>): Promise<T | { redirected: string }> {
  request.cookies = userId ? api.sessionCookies(userId) : [];
  try {
    return await press();
  } catch (err) {
    const m = /^redirected to (.*)$/.exec(err instanceof Error ? err.message : "");
    if (m) return { redirected: m[1] };
    throw err;
  } finally {
    await settle();
  }
}
const form = (fields: Record<string, string>) => {
  const f = new FormData();
  for (const [k, v] of Object.entries(fields)) f.set(k, v);
  return f;
};

type Company = { org: string; owner: Member; manager: Member; anna: Member };
async function company(): Promise<Company> {
  const org = await addOrg(api.sql, "Portal Co");
  await api.sql("update public.organizations set timezone = 'America/Regina', automations_enabled = true where id = $1", [org]);
  return {
    org,
    owner: await addMember(api.sql, org, "owner", "Svitlana"),
    manager: await addMember(api.sql, org, "manager", "Office"),
    anna: await addMember(api.sql, org, "employee", "Anna"),
  };
}

/** A client with a portal login already linked. */
async function portalClient(org: string, name: string): Promise<{ client: string; userId: string }> {
  const client = await addClient(api.sql, org, name);
  const email = `${name.toLowerCase().replace(/\W+/g, ".")}.${Date.now()}${Math.random().toString(36).slice(2, 6)}@example.test`;
  const [user] = await api.sql<{ id: string }>(
    "insert into auth.users (email, raw_user_meta_data) values ($1, '{}'::jsonb) returning id",
    [email],
  );
  await api.sql("update public.clients set profile_id = $2, email = $3 where id = $1", [client, user.id, email]);
  return { client, userId: user.id };
}

async function visit(org: string, client: string, daysOut: number, opts: { crew?: Member; status?: string } = {}): Promise<string> {
  const [b] = await api.sql<{ id: string }>(
    `insert into public.bookings (organization_id, client_id, scheduled_at, duration_minutes, service_type, status, assigned_to)
     values ($1, $2, now() + make_interval(days => $3), 120, 'standard', $4::public.booking_status, $5) returning id`,
    [org, client, daysOut, opts.status ?? "confirmed", opts.crew?.membershipId ?? null],
  );
  if (opts.crew) {
    await api.sql("insert into public.booking_assignees (organization_id, booking_id, membership_id) values ($1, $2, $3)", [org, b.id, opts.crew.membershipId]);
  }
  return b.id;
}

// ---------------------------------------------------------------------------

describe.skipIf(!hasPostgrest)("portal invite", { timeout: 120_000 }, () => {
  it("the office invites: a link by email, good for 14 days, with no password to set up; only its hash is kept", async () => {
    const { invitePortalAction } = await import("@/app/app/clients/portal-actions");
    const c = await company();
    const client = await addClient(api.sql, c.org, "Patricia Poohkay");
    const email = `patricia.${Date.now()}@example.test`;
    await api.sql("update public.clients set email = $2 where id = $1", [client, email]);
    const noEmail = await addClient(api.sql, c.org, "No Email");

    expect(await asUser(c.manager.userId, () => invitePortalAction(form({ client_id: client })))).toEqual({
      ok: false,
      error: "Only owners and admins can invite clients.",
    });
    expect(await asUser(c.owner.userId, () => invitePortalAction(form({ client_id: noEmail })))).toEqual({
      ok: false,
      error: "This client has no email on file. Add one first and try again.",
    });

    const invited = (await asUser(c.owner.userId, () => invitePortalAction(form({ client_id: client })))) as { ok: boolean; claimUrl?: string };
    expect(invited.ok, api.log().slice(-300)).toBe(true);
    const mail = outbox.email.find((e) => e.to === email);
    expect(mail).toBeDefined();
    const token = /\/client\/claim\/([A-Za-z0-9_-]+)/.exec(mail!.text ?? "")![1];
    // The office is handed the same link the email carries, to copy.
    expect(invited.claimUrl?.endsWith(`/client/claim/${token}`)).toBe(true);
    const [stored] = await api.sql<{ token: string; days: number }>(
      "select portal_invite_token as token, round(extract(epoch from portal_invite_expires_at - now()) / 86400)::int as days from public.clients where id = $1",
      [client],
    );
    expect(stored.token).not.toBe(token); // only its hash is kept
    expect(stored.days).toBe(14);

    expect(mail!.subject).toMatch(/^See your cleans with Portal Co \d+$/);
    expect(mail!.text).toContain("no password to set up");
    expect(mail!.text).not.toMatch(/set up your account|pick a password/i);
  });
});

describe.skipIf(!hasPostgrest)("a note on a visit, from the client", { timeout: 120_000 }, () => {
  it("can be put right or taken back until the visit starts, and the crew and office are told each time", async () => {
    const { leaveJobNoteAction, changeJobNoteAction, removeJobNoteAction } = await import("@/app/client/(portal)/jobs/[id]/actions");
    const c = await company();
    const me = await portalClient(c.org, "Joan Whitfield");
    const mine = await visit(c.org, me.client, 3, { crew: c.anna });
    const notes = () =>
      api.sql<{ id: string; body: string }>("select id, body from public.client_job_requests where booking_id = $1 order by created_at", [mine]);
    const heard = async (title: string) =>
      (
        await api.sql<{ r: string }>(
          "select recipient_membership_id as r from public.notifications where organization_id = $1 and title like $2",
          [c.org, title],
        )
      ).map((t) => t.r);
    const press = (action: typeof changeJobNoteAction, fields: Record<string, string>, who = me.userId) =>
      asUser(who, () => action({}, form({ booking_id: mine, ...fields })));

    // More than one can be left.
    for (const body of ["No dog", "Gate code 4412"]) {
      expect(await press(leaveJobNoteAction, { body })).toEqual({ ok: true });
    }
    const [dog, gate] = await notes();

    expect(await press(changeJobNoteAction, { note_id: dog.id, body: "  The dog is home after all  " }), api.log()).toEqual({ ok: true });
    expect((await notes()).map((n) => n.body)).toEqual(["The dog is home after all", "Gate code 4412"]);
    expect((await heard("Joan Whitfield% changed their note")).sort()).toEqual(
      [c.anna.membershipId, c.owner.membershipId, c.manager.membershipId].sort(),
    );
    // Saved with nothing changed: nobody is bothered again.
    expect(await press(changeJobNoteAction, { note_id: dog.id, body: "The dog is home after all" })).toEqual({ ok: true });
    expect(await heard("Joan Whitfield% changed their note")).toHaveLength(3);

    for (const [body, why] of [
      ["", /Write a note/],
      ["x".repeat(1001), /under 1000/],
      ["4242 4242 4242 4242", /don't type a card number/],
    ] as const) {
      expect(((await press(changeJobNoteAction, { note_id: dog.id, body })) as { error?: string }).error).toMatch(why);
    }

    expect(await press(removeJobNoteAction, { note_id: gate.id })).toEqual({ ok: true });
    expect((await notes()).map((n) => n.id)).toEqual([dog.id]);
    expect(await heard("Joan Whitfield% took back their note")).toContain(c.anna.membershipId);
    // Twice, or one that was never there.
    for (const note_id of [gate.id, "not-an-id", ""]) {
      expect(await press(removeJobNoteAction, { note_id })).toEqual({ error: "That note isn't there any more. Reload the page." });
    }

    // Once the visit has started it stands as it is.
    await api.sql("update public.bookings set scheduled_at = now() - interval '10 minutes', status = 'in_progress' where id = $1", [mine]);
    expect(((await press(changeJobNoteAction, { note_id: dog.id, body: "Too late" })) as { error?: string }).error).toBeTruthy();
    expect(((await press(removeJobNoteAction, { note_id: dog.id })) as { error?: string }).error).toBeTruthy();
    expect((await notes()).map((n) => n.body)).toEqual(["The dog is home after all"]);
  });

  it("only a note, and only their own: never another client's, the office's record of a call, a request to move or the record of a move", async () => {
    const { changeJobNoteAction, removeJobNoteAction } = await import("@/app/client/(portal)/jobs/[id]/actions");
    const { askedToMoveBody, movedBody } = await import("@/lib/client-job-requests");
    const c = await company();
    const me = await portalClient(c.org, "Pat Yates");
    const other = await portalClient(c.org, "Ken Hicks");
    const mine = await visit(c.org, me.client, 3);
    const mineToo = await visit(c.org, me.client, 4);
    const theirs = await visit(c.org, other.client, 3);
    const put = async (booking: string, client: string, body: string, opts: { by?: string; kind?: string } = {}) =>
      (
        await api.sql<{ id: string }>(
          `insert into public.client_job_requests (organization_id, client_id, booking_id, occurrence_date, kind, body, status, resolved_at, resolved_by)
           values ($1, $2, $3, current_date, $4, $5, 'resolved', now(), $6) returning id`,
          [c.org, client, booking, opts.kind ?? "job_note", body, opts.by ?? null],
        )
      )[0].id;
    const cases: Array<[string, string, string]> = [
      ["another client's note", mine, await put(theirs, other.client, "Theirs")],
      ["the same client's note on another visit", mine, await put(mineToo, me.client, "The other visit")],
      ["the office's record of a call", mine, await put(mine, me.client, "Phoned: skip the basement", { by: c.owner.membershipId })],
      ["a request to move", mine, await put(mine, me.client, askedToMoveBody("Dec 1, 2026 · 11:30 AM", "Friday"))],
      ["the record of a move", mine, await put(mine, me.client, movedBody("Dec 1", "Dec 2"))],
      ["a skip request", mine, await put(mine, me.client, "Away", { kind: "skip_occurrence" })],
    ];
    for (const [what, booking_id, note_id] of cases) {
      for (const action of [changeJobNoteAction, removeJobNoteAction]) {
        expect(await asUser(me.userId, () => action({}, form({ booking_id, note_id, body: "Changed" }))), what).toEqual({
          error: "That note isn't there any more. Reload the page.",
        });
      }
    }
    // Someone else's visit, and nobody signed in.
    for (const action of [changeJobNoteAction, removeJobNoteAction]) {
      expect(await asUser(me.userId, () => action({}, form({ booking_id: theirs, note_id: cases[0][2], body: "Changed" })))).toEqual({ error: "Job not found." });
      expect(await asUser(null, () => action({}, form({ booking_id: mine, note_id: cases[0][2], body: "Changed" })))).toHaveProperty("redirected");
    }
    expect(await api.sql("select 1 from public.client_job_requests where organization_id = $1 and body = 'Changed'", [c.org])).toEqual([]);
    expect(await api.sql("select 1 from public.client_job_requests where organization_id = $1", [c.org])).toHaveLength(6);
  });

  it("lands on their own upcoming visit and the crew and office are told; never on someone else's, a finished one, or with a card number", async () => {
    const { leaveJobNoteAction } = await import("@/app/client/(portal)/jobs/[id]/actions");
    const c = await company();
    const me = await portalClient(c.org, "Margaret Ann MacLeod");
    const someoneElse = await addClient(api.sql, c.org, "Ken Hicks");
    const mine = await visit(c.org, me.client, 3, { crew: c.anna });
    const theirs = await visit(c.org, someoneElse, 3);
    const finished = await visit(c.org, me.client, -3, { status: "completed" });

    const res = await asUser(me.userId, () => leaveJobNoteAction({}, form({ booking_id: mine, body: "The side gate code is 4412." })));
    expect((res as { error?: string }).error, JSON.stringify(res)).toBeUndefined();
    const [note] = await api.sql<{ kind: string; body: string; status: string }>(
      "select kind, body, status from public.client_job_requests where booking_id = $1",
      [mine],
    );
    expect(note).toEqual({ kind: "job_note", body: "The side gate code is 4412.", status: "resolved" });
    const told = await api.sql<{ r: string }>(
      "select recipient_membership_id as r from public.notifications where organization_id = $1 and title ilike '%note from%'",
      [c.org],
    );
    expect(told.map((t) => t.r)).toContain(c.anna.membershipId);
    expect(told.map((t) => t.r)).toContain(c.owner.membershipId);

    expect(await asUser(me.userId, () => leaveJobNoteAction({}, form({ booking_id: theirs, body: "hi" })))).toEqual({ error: "Job not found." });
    expect(await asUser(me.userId, () => leaveJobNoteAction({}, form({ booking_id: finished, body: "Thanks!" })))).toEqual({ error: "This visit is finished." });
    const card = (await asUser(me.userId, () => leaveJobNoteAction({}, form({ booking_id: mine, body: "Charge 4111 1111 1111 1111 please" })))) as { error?: string };
    // In words for the client, not the office's version about them.
    expect(card.error).toBe("Please don't type a card number here. You'll get a secure way to pay with your invoice.");
    expect(await api.sql("select 1 from public.client_job_requests where organization_id = $1", [c.org])).toHaveLength(1);

    // Archived: the portal is locked.
    await api.sql("update public.clients set archived_at = now() where id = $1", [me.client]);
    expect(await asUser(me.userId, () => leaveJobNoteAction({}, form({ booking_id: mine, body: "Still here?" })))).toEqual({ redirected: "/client/login" });
  });
});

describe.skipIf(!hasPostgrest)("a booking request, from the client", { timeout: 120_000 }, () => {
  it("is saved and the office told; the office schedules or declines it, and a decline tells the client", async () => {
    const { submitBookingRequestAction } = await import("@/app/client/(portal)/request/actions");
    const { updateRequestStatusAction } = await import("@/app/app/bookings/requests/actions");
    const c = await company();
    const me = await portalClient(c.org, "Hilda Daubner");

    const ok = await asUser(me.userId, () =>
      submitBookingRequestAction({}, form({ service_type: "Deep clean before guests arrive", preferred_date: "2026-12-18", preferred_time_window: "morning", notes: "Two bathrooms" })),
    );
    expect((ok as { error?: string }).error, JSON.stringify(ok)).toBeUndefined();
    const [req] = await api.sql<{ id: string; status: string; window: string }>(
      "select id, status, preferred_time_window as window from public.booking_requests where client_id = $1",
      [me.client],
    );
    expect(req).toMatchObject({ status: "pending", window: "morning" });
    expect(await api.sql("select 1 from public.notifications where organization_id = $1 and title = 'New booking request'", [c.org])).not.toHaveLength(0);

    expect(await asUser(me.userId, () => submitBookingRequestAction({}, form({ service_type: "" })))).toEqual({ error: "Please describe what you need cleaned." });
    expect(((await asUser(me.userId, () => submitBookingRequestAction({}, form({ service_type: "Clean", notes: "card 4111 1111 1111 1111" })))) as { error?: string }).error).toContain("(in notes)");
    expect(await asUser(me.userId, () => submitBookingRequestAction({}, form({ service_type: "Clean", preferred_time_window: "midnight" })))).toEqual({
      error: "Pick a preferred time of day, or leave it flexible.",
    });
    expect(await api.sql("select 1 from public.booking_requests where client_id = $1", [me.client])).toHaveLength(1);

    outbox.email.length = 0;
    await asUser(c.anna.userId, () => updateRequestStatusAction(form({ id: req.id, status: "declined" })));
    expect((await api.sql<{ s: string }>("select status as s from public.booking_requests where id = $1", [req.id]))[0].s).toBe("pending");
    await asUser(c.manager.userId, () => updateRequestStatusAction(form({ id: req.id, status: "declined" })));
    const [after] = await api.sql<{ s: string; by: string | null }>("select status as s, responded_by as by from public.booking_requests where id = $1", [req.id]);
    expect(after).toEqual({ s: "declined", by: c.manager.membershipId });
    const clientEmail = (await api.sql<{ e: string }>("select email as e from public.clients where id = $1", [me.client]))[0].e;
    expect(outbox.email.map((e) => e.to)).toContain(clientEmail);
  });
});

describe.skipIf(!hasPostgrest)("photos of a visit, for the client", { timeout: 120_000 }, () => {
  const jpeg = () => new File([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 16, 0x4a, 0x46, 0x49, 0x46, 0, 1, 1, 0, 0, 1, 0, 1, 0, 0])], "kitchen.jpg", { type: "image/jpeg" });

  it("are hidden until the owner turns them on; then a client sees their own visit's photos and nobody else's", async () => {
    const { uploadJobPhotoAction } = await import("@/app/field/jobs/[id]/photo-actions");
    const { toggleAutomationAction } = await import("@/app/app/settings/automations/actions");
    const { fetchClientVisitPhotos } = await import("@/lib/job-photos");
    const c = await company();
    const me = await portalClient(c.org, "Pia Host");
    const other = await portalClient(c.org, "Someone Else");
    const mine = await visit(c.org, me.client, -1, { crew: c.anna, status: "completed" });
    const theirs = await visit(c.org, other.client, -2, { crew: c.anna, status: "completed" });

    const add = async (booking: string, kind: string) => {
      const f = new FormData();
      f.set("booking_id", booking);
      f.set("kind", kind);
      f.set("photo", jpeg());
      const r = await asUser(c.anna.userId, () => uploadJobPhotoAction(f));
      expect(r, JSON.stringify(r)).toMatchObject({ ok: true });
    };
    await add(mine, "before");
    await add(mine, "after");
    await add(theirs, "after");

    const ask = (booking: string, client: string, org = c.org) => fetchClientVisitPhotos({ bookingId: booking, clientId: client, organizationId: org });

    // Off to start with: photos were staff-only before this existed.
    expect(await ask(mine, me.client)).toEqual([]);

    // A cleaner can't turn it on; the owner can.
    await asUser(c.anna.userId, () => toggleAutomationAction(form({ key: "client_job_photos", enabled: "true" })));
    expect(await ask(mine, me.client)).toEqual([]);
    await asUser(c.owner.userId, () => toggleAutomationAction(form({ key: "client_job_photos", enabled: "true" })));

    const seen = await ask(mine, me.client);
    expect(seen.map((p) => p.kind)).toEqual(["before", "after"]);
    for (const p of seen) {
      expect(p.signed_url).toContain(`job-photos/${c.org}/${mine}/`);
      expect(Number.isNaN(Date.parse(p.created_at))).toBe(false);
      // Nothing about who took it.
      expect(Object.keys(p).sort()).toEqual(["created_at", "id", "kind", "signed_url"]);
    }

    // Someone else's visit, asked for as me: nothing.
    expect(await ask(theirs, me.client)).toEqual([]);
    // My visit, asked for under another company: nothing.
    const elsewhere = await addOrg(api.sql, "Elsewhere Co");
    expect(await ask(mine, me.client, elsewhere)).toEqual([]);

    // Off again, and they are gone from the client's side; the team keeps them.
    await asUser(c.owner.userId, () => toggleAutomationAction(form({ key: "client_job_photos", enabled: "false" })));
    expect(await ask(mine, me.client)).toEqual([]);
    expect(await api.sql("select 1 from public.job_photos where booking_id = $1", [mine])).toHaveLength(2);
  });
});
