/**
 * The pages a client sees before they are in (2026-11-22): type an email,
 * get told to check it; the emailed link's landing with its one button; and
 * the door on the marketing site.
 *
 * The test stack has no auth server, so the email with the button is never
 * really sent here and a real token can't be spent. Those rules are tested
 * in test/db/client-sign-in.api.test.ts. This is the screens: that they
 * render, say the right thing, fit a phone, and fail in words.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { click, expectNoCrash, fill, getStack, openAs, says, visit, type Stack } from "./stack";
import { company, daysFromNow, job } from "./world";

let stack: Stack;
beforeAll(async () => {
  stack = await getStack();
});

async function signedOut() {
  const context = await stack.browser.createBrowserContext();
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  return { page, errors, close: () => context.close() };
}
const overflow = (page: Awaited<ReturnType<typeof signedOut>>["page"]) =>
  page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

describe("the client's way in", () => {
  it("the sign-in page asks for an email and nothing else, and answers the same for any address", async () => {
    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      await visit(stack, s.page, "/client/login");
      const text = await says(s.page, "See your cleans");
      expect(text).toContain("No password.");
      // One field, one main button; no password box until it is asked for.
      expect(await s.page.$("input[type='password']")).toBeNull();
      expect(await overflow(s.page), "no sideways scroll on a phone").toBeLessThanOrEqual(1);

      await fill(s.page, "#email", "nobody-we-know@example.test");
      await click(s.page, "Email me a link");
      const sent = await says(s.page, "Check your email.");
      expect(sent).toContain("nobody-we-know@example.test");
      expect(sent).toMatch(/Open my cleans/);
      expect(sent).toContain("Look in your junk or spam folder.");
      expect(sent).not.toContain("Type your email and");
      expect(await overflow(s.page)).toBeLessThanOrEqual(1);
      // Asked again, it answers the same.
      await click(s.page, "Send it again");
      await says(s.page, "Check your email.");

      // An address whose inbox we know gets a button straight to it.
      await click(s.page, "Use a different email");
      await fill(s.page, "#email", "somebody@gmail.com");
      await click(s.page, "Email me a link");
      await says(s.page, "Open Gmail");
      expect(await s.page.$eval("a[href='https://mail.google.com/']", (a) => a.getAttribute("rel"))).toBe("noopener noreferrer");

      // Back to the form, and the password route is there for those who have one.
      await click(s.page, "Use a different email");
      await click(s.page, "I have a password");
      await s.page.waitForSelector("input[type='password']", { visible: true });
      await click(s.page, "Email me a link instead");
      expect(await s.page.$("input[type='password']")).toBeNull();
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("the emailed link lands on one button; a link that no longer works says so and offers a new one", async () => {
    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      await visit(stack, s.page, "/client/enter?t=not-a-real-token-0123456789");
      await says(s.page, "You're almost in");
      expect(await overflow(s.page)).toBeLessThanOrEqual(1);
      await click(s.page, "Open my cleans");
      const text = await says(s.page, /already been used, or is more than an hour old/);
      expect(text).toContain("See your cleans");
      expect(new URL(s.page.url()).pathname).toBe("/client/login");
      // No link at all goes straight to the sign-in page.
      await visit(stack, s.page, "/client/enter");
      await says(s.page, "See your cleans");
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("on the wrong sign-in page, the right one is one press away, both directions", async () => {
    const s = await signedOut();
    try {
      for (const width of [320, 390, 1280]) {
        await s.page.setViewport({ width, height: 844 });
        await visit(stack, s.page, "/login");
        await says(s.page, "Welcome back");
        expect(await overflow(s.page), `team sign-in at ${width}`).toBeLessThanOrEqual(1);
        await click(s.page, "I’m a client");
        await says(s.page, "Email me a link");
        expect(new URL(s.page.url()).pathname).toBe("/client/login");
        expect(await overflow(s.page), `client sign-in at ${width}`).toBeLessThanOrEqual(1);
        expect(await s.page.$eval("a[aria-current='page']", (a) => (a as HTMLElement).innerText)).toContain("I’m a client");
        await click(s.page, "I’m on the team");
        await says(s.page, "Welcome back");
        expect(new URL(s.page.url()).pathname).toBe("/login");
      }
      // Someone following a team invite has already said which they are.
      await visit(stack, s.page, "/login?invite=not-a-real-invite-00000000");
      await says(s.page, "You've been invited to join a team");
      expect(await s.page.$("nav[aria-label='Who is signing in?']")).toBeNull();
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("every public page names both sign-ins at the top, and the addresses people guess all lead to the client's", async () => {
    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 1280, height: 800 });
      await visit(stack, s.page, "/pricing");
      const header = await s.page.$eval("header", (el) => (el as HTMLElement).innerText);
      expect(header).toContain("Client sign-in");
      expect(header).toContain("Team sign-in");
      const footer = await s.page.$eval("footer", (el) => (el as HTMLElement).innerText);
      expect(footer).toContain("Here to see your cleaner?");
      // Nothing pushed off the side where the menu takes over from the links.
      for (const width of [640, 768, 1023, 1024]) {
        await s.page.setViewport({ width, height: 800 });
        expect(await overflow(s.page), `header at ${width}`).toBeLessThanOrEqual(1);
      }

      // On a phone it is the bar across the top.
      await s.page.setViewport({ width: 390, height: 844 });
      await visit(stack, s.page, "/pricing");
      await says(s.page, "Here about your cleaning?");
      await click(s.page, /Here about your cleaning/);
      await says(s.page, "Email me a link");

      // The bar takes the press on every kind of public page, not only where
      // nothing lies over it.
      for (const path of ["/", "/help", "/blog", "/house-cleaning-software"]) {
        await visit(stack, s.page, path);
        const hit = await s.page.evaluate(() => document.elementFromPoint(195, 22)?.closest("a")?.getAttribute("href") ?? null);
        expect(hit, path).toBe("/client/login");
      }

      for (const path of ["/clients", "/my", "/portal", "/client-login", "/customers"]) {
        await s.page.goto(`${stack.base}${path}`, { waitUntil: "domcontentloaded" });
        expect(new URL(s.page.url()).pathname, path).toBe("/client/login");
      }
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("the password pages wear the same frame and fit a phone", async () => {
    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      for (const [path, words] of [
        ["/forgot-password", "Reset your password"],
        ["/reset-password", "Set new password"],
        ["/client/reset", "Set a new password"],
      ]) {
        await visit(stack, s.page, path);
        await says(s.page, words);
        expect(await overflow(s.page), path).toBeLessThanOrEqual(1);
      }
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });
});

describe("the invite page", () => {
  it("a made-up invite says so, with no password box anywhere", async () => {
    const s = await signedOut();
    try {
      await visit(stack, s.page, "/client/claim/not-a-real-invite-token-0000");
      await says(s.page, "Your cleaner invited you");
      expect(await s.page.$("input[type='password']")).toBeNull();
      await click(s.page, "Open my cleans");
      await says(s.page, "Invalid or expired link.");
      await expectNoCrash({ page: s.page, errors: s.errors, close: s.close } as never);
    } finally {
      await s.close();
    }
  });
});

/**
 * The button in a booking email: one visit, no sign-in. The client sees
 * when it is and who is coming, and can ask to move it or cancel it.
 */
describe("the private link to one visit", () => {
  it("shows the visit under the company's name, takes a request to move it, then cancels it", async () => {
    const c = await company(stack, "VisitLink");
    const when = new Date(daysFromNow(5));
    when.setUTCHours(16, 0, 0, 0); // 10:00 AM company time
    const id = await job(stack, c, { at: when.toISOString(), minutes: 120, crew: [c.anna] });
    const token = "visitlinktoken0123456789ab";
    await stack.api.sql("update public.bookings set manage_token = $2 where id = $1", [id, token]);
    const [{ name: companyName }] = await stack.api.sql<{ name: string }>("select name from public.organizations where id = $1", [c.org]);

    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      await visit(stack, s.page, `/v/${token}`);
      const text = await says(s.page, "Your clean");
      expect(text).toContain(companyName);
      expect(text).toContain("10:00 AM");
      expect(text).toContain("12 Test Street");
      expect(text).toMatch(/Your cleaner\s+Anna/);
      expect(await overflow(s.page), "no sideways scroll on a phone").toBeLessThanOrEqual(1);

      // Their way to everything else: one button, nothing to type. The test
      // stack has no auth server to make the link, so here it says so in
      // words; that it sends is test/db/client-sign-in.api.test.ts.
      expect(text).toContain("We’ll email you a button. No password.");
      await click(s.page, "See all my cleans and invoices");
      await says(s.page, "That didn't send. Wait a minute and try again.");
      // The office opening its client's link is not offered it.
      const office = await openAs(stack, c.owner);
      try {
        await office.page.goto(`${stack.base}/v/${token}`, { waitUntil: "domcontentloaded" });
        expect(await says(office.page, "Your clean")).not.toContain("See all my cleans and invoices");
      } finally {
        await office.close();
      }

      // Ask to move it: a request, and the visit stays.
      await click(s.page, /^Ask to move this visit/);
      await fill(s.page, "#visit-move", "Any morning next week");
      await click(s.page, "Ask to move it");
      await says(s.page, /They.ll be in touch about a new time/);
      const asked = await stack.api.sql<{ body: string; status: string }>(
        "select body, status from public.client_job_requests where booking_id = $1",
        [id],
      );
      expect(asked).toHaveLength(1);
      expect(asked[0].status).toBe("open");
      expect(asked[0].body).toContain("Any morning next week");
      expect(await overflow(s.page)).toBeLessThanOrEqual(1);

      // Cancel it: five days out, so it happens at once.
      await click(s.page, /^Cancel this visit/);
      await says(s.page, "This cancels this one visit.");
      await click(s.page, "Yes, cancel this visit");
      // The page reloads into the cancelled visit, which is the confirmation.
      await says(s.page, /It will not go ahead, and .+ knows\./);
      const [{ status }] = await stack.api.sql<{ status: string }>("select status::text as status from public.bookings where id = $1", [id]);
      expect(status).toBe("cancelled");

      // Opened again, the page says so and offers nothing to press.
      await visit(stack, s.page, `/v/${token}`);
      await says(s.page, "This visit was cancelled");
      expect(await s.page.$("#visit-move")).toBeNull();
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("a link that isn't one says so and points to the sign-in page", async () => {
    const s = await signedOut();
    try {
      await visit(stack, s.page, "/v/not-a-real-visit-link-0000");
      await says(s.page, "This link has stopped working");
      await click(s.page, "See my cleans");
      await says(s.page, "Email me a link");
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });
});

/**
 * Inside, once signed in: the cleaner's name on top, a client's own words on
 * the tabs, and the same three things to do about a visit.
 */
describe("the client area, signed in", () => {
  it("reads in plain words at phone width, and a visit can be asked to move", async () => {
    const c = await company(stack, "Inside");
    await stack.api.sql("update public.organizations set contact_phone = '(780) 555-0199' where id = $1", [c.org]);
    const [{ name: companyName }] = await stack.api.sql<{ name: string }>("select name from public.organizations where id = $1", [c.org]);
    const [user] = await stack.api.sql<{ id: string }>(
      "insert into auth.users (email, raw_user_meta_data) values ($1, '{}'::jsonb) returning id",
      [`inside.${Date.now()}@example.test`],
    );
    await stack.api.sql("update public.clients set profile_id = $2 where id = $1", [c.client, user.id]);
    const when = new Date(daysFromNow(5));
    when.setUTCHours(16, 0, 0, 0);
    const id = await job(stack, c, { at: when.toISOString(), minutes: 120, crew: [c.anna] });

    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      for (const cookie of stack.api.sessionCookies(user.id, "inside@example.test")) {
        await s.page.setCookie({ name: cookie.name, value: cookie.value, url: stack.base });
      }
      await visit(stack, s.page, "/client");
      const home = await says(s.page, "Your next cleans, and anything there is to pay.");
      expect(home).toContain(companyName);
      expect(home).not.toMatch(/client portal|dashboard|account/i);
      for (const tab of ["Home", "My cleans", "New clean", "Invoices"]) expect(home).toContain(tab);
      expect(home).toContain("(780) 555-0199");
      expect(await overflow(s.page), "no sideways scroll on a phone").toBeLessThanOrEqual(1);

      await visit(stack, s.page, `/client/jobs/${id}`);
      await click(s.page, "Ask to move this visit");
      await fill(s.page, "textarea[name='wish']", "Friday afternoon instead");
      await click(s.page, "Ask to move it");
      await says(s.page, /The office will be in touch about a new time/);
      const asked = await stack.api.sql<{ body: string; status: string }>(
        "select body, status from public.client_job_requests where booking_id = $1",
        [id],
      );
      expect(asked).toHaveLength(1);
      expect(asked[0]).toMatchObject({ status: "open" });
      expect(asked[0].body).toContain("Friday afternoon instead");
      expect(await overflow(s.page)).toBeLessThanOrEqual(1);
      // Said back in their own words, not as the office's record of them.
      const told = await says(s.page, "You asked to move it");
      expect(told).toContain("Friday afternoon instead");
      expect(told).toContain("Waiting on the office");
      expect(told).not.toContain("their visit on");

      for (const path of ["/client/jobs", "/client/request", "/client/invoices"]) {
        await visit(stack, s.page, path);
        expect(await overflow(s.page), path).toBeLessThanOrEqual(1);
      }
      expect(s.errors).toEqual([]);

      // The crew isn't told of a request nobody has answered.
      const anna = await openAs(stack, c.anna, { phone: true });
      try {
        await visit(stack, anna.page, `/field/jobs/${id}`);
        const job = await says(anna.page, "12 Test Street");
        expect(job).not.toContain("Friday afternoon instead");
      } finally {
        await anna.close();
      }
    } finally {
      await s.close();
    }
  });

  /**
   * Brian, 2026-11-28: the second note wouldn't go, and there was no way to
   * change the first. The form shut itself as soon as it was opened.
   */
  it("more than one note can be left, changed and taken back without reloading the page", async () => {
    const c = await company(stack, "Notes");
    const [user] = await stack.api.sql<{ id: string }>(
      "insert into auth.users (email, raw_user_meta_data) values ($1, '{}'::jsonb) returning id",
      [`notes.${Date.now()}@example.test`],
    );
    await stack.api.sql("update public.clients set profile_id = $2 where id = $1", [c.client, user.id]);
    const id = await job(stack, c, { at: daysFromNow(5), minutes: 120, crew: [c.anna] });
    const bodies = async () =>
      (
        await stack.api.sql<{ body: string }>("select body from public.client_job_requests where booking_id = $1 order by created_at", [id])
      ).map((r) => r.body);

    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      for (const cookie of stack.api.sessionCookies(user.id, "notes@example.test")) {
        await s.page.setCookie({ name: cookie.name, value: cookie.value, url: stack.base });
      }
      await visit(stack, s.page, `/client/jobs/${id}`);
      for (const note of ["No dog today", "The side gate is open", "Skip the basement"]) {
        await click(s.page, "Leave a note for this visit");
        await fill(s.page, "textarea[name='body']", note);
        await click(s.page, "Send to my cleaner");
        await says(s.page, /Your note is with your cleaner and the office/);
        await says(s.page, note);
      }
      expect(await bodies()).toEqual(["No dog today", "The side gate is open", "Skip the basement"]);
      expect(await overflow(s.page)).toBeLessThanOrEqual(1);

      // Newest first, so the first Change is the last one written.
      await click(s.page, "Change");
      await fill(s.page, "textarea[aria-label='Your note']", "Skip the basement and the attic");
      expect(await overflow(s.page), "changing, on a phone").toBeLessThanOrEqual(1);
      await click(s.page, "Save my note");
      await says(s.page, "Skip the basement and the attic");
      await expect.poll(bodies, { timeout: 20_000 }).toEqual(["No dog today", "The side gate is open", "Skip the basement and the attic"]);

      await click(s.page, "Remove");
      await says(s.page, "Remove this note?");
      await click(s.page, "Remove it");
      await expect.poll(bodies, { timeout: 20_000 }).toEqual(["No dog today", "The side gate is open"]);

      // A card number is refused in words meant for them.
      await click(s.page, "Leave a note for this visit");
      await fill(s.page, "textarea[name='body']", "4242 4242 4242 4242");
      await click(s.page, "Send to my cleaner");
      const refused = await says(s.page, /Please don.t type a card number here/);
      expect(refused).not.toContain("Have the client pay");
      expect(await bodies()).toHaveLength(2);
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });

  it("My cleans: the next one first, ten at a time, the rest on one press", async () => {
    const c = await company(stack, "CleanList");
    const [user] = await stack.api.sql<{ id: string }>(
      "insert into auth.users (email, raw_user_meta_data) values ($1, '{}'::jsonb) returning id",
      [`list.${Date.now()}@example.test`],
    );
    await stack.api.sql("update public.clients set profile_id = $2 where id = $1", [c.client, user.id]);
    // A fortnightly series two years out, and a few behind.
    for (let i = 1; i <= 26; i++) await job(stack, c, { at: daysFromNow(i * 14), minutes: 60, crew: [] });
    for (let i = 1; i <= 12; i++) await job(stack, c, { at: daysFromNow(-i * 14), minutes: 60, status: "completed", crew: [] });
    // Pencilled in: not the client's business yet. Under way now: still to come.
    await job(stack, c, { at: daysFromNow(3), minutes: 60, status: "pending", crew: [] });
    const now = await job(stack, c, { at: new Date(Date.now() - 30 * 60_000).toISOString(), minutes: 120, status: "in_progress", crew: [c.anna] });

    const s = await signedOut();
    try {
      await s.page.setViewport({ width: 390, height: 844 });
      for (const cookie of stack.api.sessionCookies(user.id, "list@example.test")) {
        await s.page.setCookie({ name: cookie.name, value: cookie.value, url: stack.base });
      }
      await visit(stack, s.page, "/client/jobs");
      await says(s.page, "Your next clean is first.");
      const listed = (section: number, onlyShown: boolean) =>
        s.page.evaluate(
          (n: number, shown: boolean) =>
            [...document.querySelectorAll("main section")][n]
              ? [...[...document.querySelectorAll("main section")][n].querySelectorAll("li a[href^='/client/jobs/']")]
                  .filter((a) => !shown || a.checkVisibility())
                  .map((a) => a.getAttribute("href")!.split("/").pop()!)
              : [],
          section,
          onlyShown,
        );
      const order = async (ids: string[]) =>
        Promise.all(ids.map(async (v) => Date.parse((await stack.api.sql<{ at: string }>("select scheduled_at as at from public.bookings where id = $1", [v]))[0].at)));

      const first = await listed(0, true);
      expect(first).toHaveLength(10);
      expect(first[0], "the one under way is first").toBe(now);
      const times = await order(first);
      expect(times, "nearest first").toEqual([...times].sort((a, b) => a - b));
      expect(await overflow(s.page)).toBeLessThanOrEqual(1);

      await click(s.page, "Show 17 more");
      await expect.poll(async () => (await listed(0, true)).length, { timeout: 15_000 }).toBe(27);
      const all = await order(await listed(0, true));
      expect(all).toEqual([...all].sort((a, b) => a - b));
      expect(await overflow(s.page), "opened").toBeLessThanOrEqual(1);

      const past = await order(await listed(1, true));
      expect(past).toHaveLength(10);
      expect(past, "the last one first").toEqual([...past].sort((a, b) => b - a));
      await says(s.page, "Show 2 more");
      expect(s.errors).toEqual([]);
    } finally {
      await s.close();
    }
  });
});
