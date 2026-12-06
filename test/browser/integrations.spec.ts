/**
 * Settings → Integrations shows the company's connections, not a person's.
 *
 * Brian, 2026-12-05, on Velluma: Disconnect on Google Calendar "is not
 * doing anything". The company's calendar had disconnected on the first
 * press. The card was showing his own calendar, the one connected from his
 * profile, as the company's, and Disconnect rightly leaves that one alone.
 */
import { beforeAll, describe, expect, it } from "vitest";
import { click, expectNoCrash, getStack, openAs, read, says, visit, type Stack } from "./stack";
import { company } from "./world";

let stack: Stack;
beforeAll(async () => {
  stack = await getStack();
});

describe("the integrations page", () => {
  it("a person's own calendar is not shown as the company's connection", async () => {
    const c = await company(stack, "Integrations");
    await stack.api.sql(
      `insert into public.integration_connections
         (organization_id, provider, external_account_id, external_account_label, status, membership_id, metadata)
       values ($1, 'google_calendar', 'olivia.own@example.test', 'olivia.own@example.test (Google Calendar)', 'active', $2, '{}'::jsonb)`,
      [c.org, c.owner.membershipId],
    );
    const owner = await openAs(stack, c.owner);
    try {
      await visit(stack, owner.page, "/app/settings/integrations");
      await says(owner.page, "Google Calendar");
      expect(await read(owner.page), "her own calendar is hers, on her profile").not.toMatch(/olivia\.own@example\.test/);
      await expectNoCrash(owner);

      // With the company's own calendar connected, Disconnect takes that
      // one off, the card says so, and her calendar is left as it was.
      await stack.api.sql(
        `insert into public.integration_connections
           (organization_id, provider, external_account_id, external_account_label, status, metadata)
         values ($1, 'google_calendar', 'office@example.test', 'office@example.test (Google Calendar)', 'active', '{}'::jsonb)`,
        [c.org],
      );
      await visit(stack, owner.page, "/app/settings/integrations");
      await says(owner.page, "office@example.test");
      await click(owner.page, "Disconnect");
      const statuses = () =>
        stack.api
          .sql<{ who: string; status: string }>(
            `select case when membership_id is null then 'company' else 'own' end as who, status::text
               from public.integration_connections where organization_id = $1 order by 1`,
            [c.org],
          )
          .then((rows) => rows.map((r) => `${r.who}:${r.status}`).join(","));
      await expect.poll(statuses, { timeout: 30_000 }).toBe("company:disconnected,own:active");
      await expect
        .poll(async () => /office@example\.test|olivia\.own@example\.test/.test(await read(owner.page)), { timeout: 20_000 })
        .toBe(false);
      await expectNoCrash(owner);
    } finally {
      await owner.close();
    }
  });
});
