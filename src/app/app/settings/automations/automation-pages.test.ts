/**
 * The Automations pages are sorted by who an automation reaches. That sorting
 * is data (automation-pages.ts); the engine has its own idea of each key's
 * audience (lib/automation-defaults.ts). These must agree, or a switch ends
 * up on a page whose title misdescribes it, which is how the settings got
 * confusing in the first place (Brian, 2026-12-02).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { automationAudience } from "@/lib/automation-defaults";
import { AUTOMATION_PAGES, CLIENT_FEATURES, TEAM_FEATURES, pageKeys, pageOf } from "./automation-pages";

/** Every key the save action accepts (VALID_AUTOMATION_KEYS in actions.ts). */
function validKeys(): string[] {
  const src = readFileSync(join(__dirname, "actions.ts"), "utf8");
  const block = src.slice(src.indexOf("const VALID_AUTOMATION_KEYS"), src.indexOf("]);", src.indexOf("const VALID_AUTOMATION_KEYS")));
  return [...block.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]);
}

describe("the Automations pages", () => {
  it("hold every automation exactly once, with the feature switches on How the team works and What clients can see", () => {
    const onPages = AUTOMATION_PAGES.flatMap((p) => pageKeys(p.id));
    const all = [...onPages, ...TEAM_FEATURES.map((f) => f.key), ...CLIENT_FEATURES.map((f) => f.key)];
    expect(new Set(all).size).toBe(all.length);
    expect([...all].sort()).toEqual([...validKeys()].sort());
  });

  it("put each automation on the page of the people it reaches, as the engine sees it", () => {
    const expected = { clients: "client", crew: "team", office: "team", "done-for-you": "background" } as const;
    for (const page of AUTOMATION_PAGES) {
      const wrong = pageKeys(page.id).filter((k) => automationAudience(k) !== expected[page.id]);
      expect(wrong, `${page.title} holds switches that reach someone else`).toEqual([]);
    }
  });

  it("keep the feature switches off the automation pages", () => {
    for (const f of [...TEAM_FEATURES, ...CLIENT_FEATURES]) expect(pageOf(f.key)).toBeNull();
  });

  it("offer Turn all of these on only where nothing reaches a client or changes money", () => {
    expect(AUTOMATION_PAGES.filter((p) => p.bundle).map((p) => p.id)).toEqual(["crew", "office"]);
  });
});
