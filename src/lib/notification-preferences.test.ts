import { describe, it, expect } from "vitest";
import {
  resolveClientChannels,
  summarizeClientChannels,
  actualClientChannels,
  CATEGORY_CHANNELS,
  NOTIFICATION_EVENTS,
  type ResolveInput,
} from "./notification-preferences";

const base: ResolveInput = {
  orgDefault: "email",
  clientPref: "inherit",
  overrides: {},
  category: "booking",
  hasEmail: true,
  smsOptedIn: false,
};

describe("resolveClientChannels — do not contact", () => {
  it("sends nothing regardless of everything else", () => {
    const r = resolveClientChannels({
      ...base,
      clientPref: "do_not_contact",
      orgDefault: "both",
      hasEmail: true,
      smsOptedIn: true,
    });
    expect(r).toEqual({ email: false, sms: false, reason: "do_not_contact" });
  });
});

describe("resolveClientChannels — inherit org default", () => {
  it("email default → email (client has email)", () => {
    expect(resolveClientChannels(base)).toMatchObject({ email: true, sms: false, reason: "ok" });
  });
  it("none default → nothing", () => {
    expect(resolveClientChannels({ ...base, orgDefault: "none" })).toMatchObject({
      email: false,
      sms: false,
      reason: "category_off",
    });
  });
  it("both default, opted in → email + sms", () => {
    expect(
      resolveClientChannels({ ...base, orgDefault: "both", smsOptedIn: true }),
    ).toMatchObject({ email: true, sms: true, reason: "ok" });
  });
});

describe("resolveClientChannels — consent gating (no fallback)", () => {
  it("sms preference but NOT opted in → nothing, reason sms_not_opted_in", () => {
    expect(
      resolveClientChannels({ ...base, orgDefault: "sms", smsOptedIn: false }),
    ).toEqual({ email: false, sms: false, reason: "sms_not_opted_in" });
  });
  it("sms preference AND opted in → sms only (no email even if present)", () => {
    expect(
      resolveClientChannels({ ...base, orgDefault: "sms", smsOptedIn: true, hasEmail: true }),
    ).toMatchObject({ email: false, sms: true, reason: "ok" });
  });
  it("both preference but no sms opt-in → email only, still reason ok", () => {
    expect(
      resolveClientChannels({ ...base, orgDefault: "both", smsOptedIn: false }),
    ).toMatchObject({ email: true, sms: false, reason: "ok" });
  });
  it("email preference but no email address → nothing, reason no_email_address", () => {
    expect(
      resolveClientChannels({ ...base, orgDefault: "email", hasEmail: false }),
    ).toEqual({ email: false, sms: false, reason: "no_email_address" });
  });
  it("both preference, no email AND no sms opt-in → nothing, no_reachable_channel", () => {
    expect(
      resolveClientChannels({ ...base, orgDefault: "both", hasEmail: false, smsOptedIn: false }),
    ).toEqual({ email: false, sms: false, reason: "no_reachable_channel" });
  });
});

describe("resolveClientChannels — custom per-category overrides", () => {
  const custom: ResolveInput = {
    ...base,
    clientPref: "custom",
    smsOptedIn: true,
    hasEmail: true,
    overrides: { booking: "sms", billing: "email", growth: "off" },
  };
  it("booking → sms", () => {
    expect(resolveClientChannels({ ...custom, category: "booking" })).toMatchObject({ email: false, sms: true });
  });
  it("billing → email", () => {
    expect(resolveClientChannels({ ...custom, category: "billing" })).toMatchObject({ email: true, sms: false });
  });
  it("growth → off (nothing)", () => {
    expect(resolveClientChannels({ ...custom, category: "growth" })).toMatchObject({
      email: false,
      sms: false,
      reason: "category_off",
    });
  });
  it("a category with no override falls back to org default", () => {
    expect(
      resolveClientChannels({
        ...custom,
        overrides: { booking: "sms" }, // billing/growth unset
        category: "billing",
        orgDefault: "email",
      }),
    ).toMatchObject({ email: true, sms: false });
  });
  it("explicit 'inherit' override resolves to org default", () => {
    expect(
      resolveClientChannels({
        ...custom,
        overrides: { booking: "inherit" },
        category: "booking",
        orgDefault: "both",
      }),
    ).toMatchObject({ email: true, sms: true });
  });
});

describe("resolveClientChannels — advanced per-message mutes", () => {
  const base_: ResolveInput = {
    ...base,
    clientPref: "custom",
    overrides: { booking: "email", muted_events: ["reminder"] },
    hasEmail: true,
    smsOptedIn: false,
  };
  it("mutes only the muted event", () => {
    expect(
      resolveClientChannels({ ...base_, category: "booking", event: "reminder" }),
    ).toEqual({ email: false, sms: false, reason: "muted_by_client" });
  });
  it("sibling events in the same category still send", () => {
    expect(
      resolveClientChannels({ ...base_, category: "booking", event: "confirmation" }),
    ).toMatchObject({ email: true, reason: "ok" });
  });
  it("no event supplied → mutes cannot apply", () => {
    expect(
      resolveClientChannels({ ...base_, category: "booking" }),
    ).toMatchObject({ email: true, reason: "ok" });
  });
  it("do_not_contact still wins over everything", () => {
    expect(
      resolveClientChannels({
        ...base_,
        clientPref: "do_not_contact",
        category: "booking",
        event: "confirmation",
      }),
    ).toMatchObject({ reason: "do_not_contact" });
  });
});

describe("channel capability — which messages exist on which channel", () => {
  it("every event can be an email, except the same-day reminder, which is a text by nature", () => {
    const textOnly = NOTIFICATION_EVENTS.filter((ev) => !ev.channels.includes("email"));
    expect(textOnly.map((ev) => ev.id)).toEqual(["same_day_reminder"]);
  });
  it("booking reaches both channels; billing and growth are email-only", () => {
    expect(CATEGORY_CHANNELS.booking).toEqual({ email: true, sms: true });
    expect(CATEGORY_CHANNELS.billing).toEqual({ email: true, sms: true });
    expect(CATEGORY_CHANNELS.growth).toEqual({ email: true, sms: false });
  });
});

describe("actualClientChannels — capability + org-SMS intersection", () => {
  const smsClient: ResolveInput = {
    ...base,
    clientPref: "custom",
    smsOptedIn: true,
    overrides: { booking: "sms", billing: "sms", growth: "both" },
    category: "booking",
  };
  it("booking text passes through untouched", () => {
    expect(actualClientChannels(smsClient)).toMatchObject({
      sms: true,
      email: false,
      reason: "ok",
    });
  });
  it("billing text delivers — billing is a two-channel category", () => {
    expect(
      actualClientChannels({ ...smsClient, category: "billing" }),
    ).toMatchObject({ email: false, sms: true, reason: "ok" });
  });
  it("growth text → channel_not_available (review asks are email-only)", () => {
    expect(
      actualClientChannels({
        ...smsClient,
        category: "growth",
        overrides: { growth: "sms" },
      }),
    ).toEqual({ email: false, sms: false, reason: "channel_not_available" });
  });
  it("growth 'both' degrades to email only", () => {
    expect(
      actualClientChannels({ ...smsClient, category: "growth" }),
    ).toMatchObject({ email: true, sms: false, reason: "ok" });
  });
  it("org SMS off kills booking texts → channel_not_available", () => {
    expect(
      actualClientChannels(smsClient, { smsAvailable: false }),
    ).toEqual({ email: false, sms: false, reason: "channel_not_available" });
  });
  it("preference blocks pass through with their original reason", () => {
    expect(
      actualClientChannels({ ...smsClient, smsOptedIn: false }),
    ).toMatchObject({ reason: "sms_not_opted_in" });
    expect(
      actualClientChannels({ ...base, clientPref: "do_not_contact" }),
    ).toMatchObject({ reason: "do_not_contact" });
  });
});

describe("summarizeClientChannels — the 'what sends' preview", () => {
  it("returns a resolution for all three categories", () => {
    const s = summarizeClientChannels({
      orgDefault: "email",
      clientPref: "custom",
      overrides: { booking: "sms", billing: "email", growth: "off" },
      hasEmail: true,
      smsOptedIn: true,
    });
    expect(s.booking).toMatchObject({ sms: true, email: false });
    expect(s.billing).toMatchObject({ email: true, sms: false });
    expect(s.growth.reason).toBe("category_off");
  });
});
