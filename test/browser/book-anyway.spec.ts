/**
 * "Book anyway", pressed in a real browser.
 *
 * Svitlana, 2026-11-26: Carmen North's visit, two days before and already
 * Completed, ran 45 minutes over into Veronika's 1 PM job. She made it
 * longer, was refused with the clash named, pressed Book anyway, and was
 * refused again, five times. The server ignored the press for a Completed
 * visit (fixed in 5b04abfa; test/db/book-anyway.api.test.ts holds the
 * server side). This holds the whole path: the button on the edit page
 * posts the key, and the visit saves.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { click, expectNoCrash, fill, getStack, openAs, says, setValue, visit, type Stack } from "./stack";
import { company, daysFromNow, job, one } from "./world";

let stack: Stack;
beforeAll(async () => {
  stack = await getStack();
});

describe("Book anyway", () => {
  it("a Completed visit made longer into the cleaner's next job saves on the press", async () => {
    const c = await company(stack, "BookAnyway");
    const day = new Date(daysFromNow(-2));
    /** UTC hour and minute, two days ago. The company is UTC-6 all year. */
    const at = (h: number, m: number) => {
      const d = new Date(day);
      d.setUTCHours(h, m, 0, 0);
      return d.toISOString();
    };
    // 8:30 AM for four hours, done; her next job at 1 PM, done too.
    const visitId = await job(stack, c, { at: at(14, 30), minutes: 240, status: "completed", crew: [c.anna] });
    const next = await job(stack, c, { at: at(19, 0), minutes: 180, status: "completed", crew: [c.anna] });
    await stack.api.sql("update public.bookings set closed_at = now() where id = any($1::uuid[])", [[visitId, next]]);
    const minutes = () => one<number>(stack, "select duration_minutes from public.bookings where id = $1", [visitId]);

    const owner = await openAs(stack, c.owner);
    try {
      await visit(stack, owner.page, `/app/bookings/${visitId}/edit`);
      // Four hours forty-five: 8:30 to 1:15, into the 1 PM job.
      await fill(owner.page, "input[aria-label='Minutes']", "45");
      await click(owner.page, "Save changes");
      await says(owner.page, /Anna Cleaner is already booked then/);
      expect(await minutes(), "the refusal saved nothing").toBe(240);

      await click(owner.page, "Book anyway", { selector: "[data-testid='book-anyway']" });
      await expect.poll(minutes, { timeout: 30_000 }).toBe(285);
      const [row] = await stack.api.sql<{ status: string; at: string }>(
        "select status::text, scheduled_at as at from public.bookings where id = $1",
        [visitId],
      );
      expect(row.status, "still Completed").toBe("completed");
      expect(new Date(row.at).toISOString(), "still 8:30").toBe(at(14, 30));
      // Written just after the save commits, so it may land a moment later.
      await expect
        .poll(
          () =>
            one<number>(
              stack,
              "select count(*)::int from public.audit_log where entity_id = $1 and after->>'via' = 'book_anyway'",
              [visitId],
            ),
          { timeout: 15_000, message: "the press is on record" },
        )
        .toBe(1);
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });

  /**
   * Svitlana, 2026-12-04: two upcoming Confirmed visits, each refused three
   * times running with Book anyway on screen. Sylvia Gillespie's visit in
   * the Change crew pop-up (Olha was on Bonnie's job then), and Amanda SJ's
   * on the edit page, moved from noon to 9 AM onto Leslie Saumer's job.
   */
  const crewOf = (id: string) =>
    stack.api
      .sql<{ membership_id: string }>("select membership_id from public.booking_assignees where booking_id = $1 order by membership_id", [id])
      .then((rows) => rows.map((r) => r.membership_id));
  const kept = (id: string, via: string) =>
    one<number>(stack, "select count(*)::int from public.audit_log where entity_id = $1 and after->>'via' = $2", [id, via]);

  it("the Change crew pop-up: one busy cleaner in place of the one on it, refused, then saved on the press", async () => {
    const c = await company(stack, "PopUp");
    const eight = new Date(daysFromNow(5));
    eight.setUTCHours(14, 0, 0, 0); // 8:00 AM company time
    const eleven = new Date(eight.getTime() + 180 * 60_000);
    const visitId = await job(stack, c, { at: eight.toISOString(), minutes: 240, crew: [c.bea] });
    await job(stack, c, { at: eleven.toISOString(), minutes: 240, crew: [c.anna] });

    const owner = await openAs(stack, c.owner);
    try {
      await visit(stack, owner.page, `/app/bookings/${visitId}`);
      await click(owner.page, "Change crew");
      await says(owner.page, "Assign cleaners");
      await click(owner.page, /Bea Cleaner/, { within: "[role='dialog']" });
      await click(owner.page, /Anna Cleaner/, { within: "[role='dialog']" });
      await click(owner.page, "Save", { within: "[role='dialog']" });
      await says(owner.page, /Anna Cleaner is already booked then/);
      expect(await crewOf(visitId), "the refusal changed nothing").toEqual([c.bea.membershipId]);

      await click(owner.page, "Book anyway", { selector: "[role='dialog'] [data-testid='book-anyway']" });
      await expect.poll(() => crewOf(visitId), { timeout: 30_000 }).toEqual([c.anna.membershipId]);
      await expect.poll(() => kept(visitId, "book_anyway_crew"), { timeout: 15_000 }).toBe(1);
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });

  /**
   * The pop-up's Book anyway was a submit button carrying the key as its
   * own value. A browser from before spring 2023 does not send the pressed
   * button with a form React submits, so the press arrived as a plain Save
   * and was refused again with the same words, every time.
   */
  it("the Change crew pop-up in an older browser, which does not send the pressed button", async () => {
    const c = await company(stack, "OldBrowser");
    const eight = new Date(daysFromNow(5));
    eight.setUTCHours(14, 0, 0, 0);
    const eleven = new Date(eight.getTime() + 180 * 60_000);
    const visitId = await job(stack, c, { at: eight.toISOString(), minutes: 240, crew: [c.bea] });
    await job(stack, c, { at: eleven.toISOString(), minutes: 240, crew: [c.anna] });

    const owner = await openAs(stack, c.owner, { oldBrowser: true });
    try {
      await visit(stack, owner.page, `/app/bookings/${visitId}`);
      await click(owner.page, "Change crew");
      await says(owner.page, "Assign cleaners");
      await click(owner.page, /Bea Cleaner/, { within: "[role='dialog']" });
      await click(owner.page, /Anna Cleaner/, { within: "[role='dialog']" });
      await click(owner.page, "Save", { within: "[role='dialog']" });
      await says(owner.page, /Anna Cleaner is already booked then/);

      await click(owner.page, "Book anyway", { selector: "[role='dialog'] [data-testid='book-anyway']" });
      await expect.poll(() => crewOf(visitId), { timeout: 30_000 }).toEqual([c.anna.membershipId]);
      await expect.poll(() => kept(visitId, "book_anyway_crew"), { timeout: 15_000 }).toBe(1);
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });

  it("the edit page: a visit moved onto the cleaner's other job, refused, then saved on the press", async () => {
    const c = await company(stack, "Moved");
    const nine = new Date(daysFromNow(5));
    nine.setUTCHours(15, 0, 0, 0); // 9:00 AM company time
    const noon = new Date(nine.getTime() + 180 * 60_000);
    const localInput = (d: Date) => new Date(d.getTime() - 6 * 3_600_000).toISOString().slice(0, 16);
    const visitId = await job(stack, c, { at: noon.toISOString(), minutes: 240, crew: [c.anna] });
    await job(stack, c, { at: nine.toISOString(), minutes: 120, crew: [c.anna] });
    const at = () => one<string>(stack, "select scheduled_at from public.bookings where id = $1", [visitId]).then((v) => new Date(v).toISOString());

    const owner = await openAs(stack, c.owner);
    try {
      await visit(stack, owner.page, `/app/bookings/${visitId}/edit`);
      await setValue(owner.page, "#scheduled_at", localInput(nine));
      await click(owner.page, "Save changes");
      // A moved time asks first whether the client should hear.
      await click(owner.page, "Save without notifying");
      await says(owner.page, /Anna Cleaner is already booked then/);
      expect(await at(), "the refusal moved nothing").toBe(noon.toISOString());

      await click(owner.page, "Book anyway", { selector: "[data-testid='book-anyway']" });
      await click(owner.page, "Save without notifying");
      await expect.poll(at, { timeout: 30_000 }).toBe(nine.toISOString());
      await expect.poll(() => kept(visitId, "book_anyway"), { timeout: 15_000 }).toBe(1);
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });

  /**
   * The third kind of button: the one inside the red message, which a
   * refused drag on the board and a refused status change both show.
   */
  it("bringing a cancelled visit back onto the cleaner's other job: the message's own Book anyway", async () => {
    const c = await company(stack, "BroughtBack");
    const nine = new Date(daysFromNow(5));
    nine.setUTCHours(15, 0, 0, 0);
    const visitId = await job(stack, c, { at: nine.toISOString(), minutes: 180, status: "cancelled", crew: [c.anna] });
    await job(stack, c, { at: new Date(nine.getTime() + 60 * 60_000).toISOString(), minutes: 180, crew: [c.anna] });
    const status = () => one<string>(stack, "select status::text from public.bookings where id = $1", [visitId]);

    const owner = await openAs(stack, c.owner);
    try {
      await visit(stack, owner.page, "/app/bookings");
      await owner.page.waitForSelector("select[aria-label='Booking status']", { visible: true });
      const picked = await owner.page.evaluate(() => {
        const select = [...document.querySelectorAll<HTMLSelectElement>("select[aria-label='Booking status']")].find(
          (s) => s.value === "cancelled" && s.getBoundingClientRect().width > 0,
        );
        if (!select) return false;
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")?.set;
        setter?.call(select, "confirmed");
        select.dispatchEvent(new Event("change", { bubbles: true }));
        return true;
      });
      expect(picked, "the cancelled visit has a status picker").toBe(true);
      await says(owner.page, /Anna Cleaner is already booked then/);
      expect(await status(), "the refusal changed nothing").toBe("cancelled");

      await click(owner.page, "Book anyway", { selector: "[data-sonner-toast] button" });
      await expect.poll(status, { timeout: 30_000 }).toBe("confirmed");
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });

  it("the same pop-up opened from the scheduling board, on a visit of a recurring series", async () => {
    const c = await company(stack, "Board");
    const eight = new Date(daysFromNow(5));
    eight.setUTCHours(14, 0, 0, 0); // 8:00 AM company time
    const eleven = new Date(eight.getTime() + 180 * 60_000);
    const visitId = await job(stack, c, { at: eight.toISOString(), minutes: 240, crew: [c.bea] });
    const [series] = await stack.api.sql<{ id: string }>(
      `insert into public.booking_series (organization_id, client_id, pattern, start_time, starts_at, duration_minutes)
       values ($1, $2, 'weekly', '08:00', current_date, 240) returning id`,
      [c.org, c.client],
    );
    await stack.api.sql("update public.bookings set series_id = $2 where id = $1", [visitId, series.id]);
    await job(stack, c, { at: eleven.toISOString(), minutes: 240, crew: [c.anna] });
    // The Monday of that week, on the company's calendar (UTC-6).
    const local = new Date(eight.getTime() - 6 * 3_600_000);
    local.setUTCDate(local.getUTCDate() - ((local.getUTCDay() + 6) % 7));
    const monday = local.toISOString().slice(0, 10);

    const owner = await openAs(stack, c.owner);
    try {
      await visit(stack, owner.page, `/app/scheduling?view=week&week=${monday}`);
      await click(owner.page, /8:00 AM · 240m/, { selector: "[role='button']" });
      await click(owner.page, "Assign");
      await says(owner.page, "Assign cleaners");
      await says(owner.page, /Just this booking/);
      await click(owner.page, /^Bea Cleaner/, { selector: "[role='dialog'] form button" });
      await click(owner.page, /^Anna Cleaner/, { selector: "[role='dialog'] form button" });
      await click(owner.page, "Save", { selector: "[role='dialog'] form button[type='submit']" });
      await says(owner.page, /Anna Cleaner is already booked then/);
      expect(await crewOf(visitId), "the refusal changed nothing").toEqual([c.bea.membershipId]);

      await click(owner.page, "Book anyway", { selector: "[role='dialog'] [data-testid='book-anyway']" });
      await expect.poll(() => crewOf(visitId), { timeout: 30_000 }).toEqual([c.anna.membershipId]);
      await expect.poll(() => kept(visitId, "book_anyway_crew"), { timeout: 15_000 }).toBe(1);
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });
});
