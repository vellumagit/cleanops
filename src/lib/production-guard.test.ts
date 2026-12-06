import { describe, expect, it } from "vitest";
import { assertPreviewIsNotProduction, isProductionRef, productionProblems, projectRef, refOfKey } from "./production-guard";

const REF = "abcdefghijklmnopqrst";
const jwt = (ref: string) => `x.${Buffer.from(JSON.stringify({ ref })).toString("base64url")}.y`;

describe("projectRef", () => {
  it.each([
    [`https://${REF}.supabase.co`, REF],
    [`https://${REF}.supabase.co/rest/v1`, REF],
    [`postgresql://postgres:pw@db.${REF}.supabase.co:5432/postgres`, REF],
    [`postgresql://postgres.${REF}:p%40w@aws-0-us-west-2.pooler.supabase.com:5432/postgres`, REF],
    ["http://127.0.0.1:54321", null],
    ["https://example.com", null],
    ["not a url", null],
    [undefined, null],
  ])("%s", (url, ref) => expect(projectRef(url)).toBe(ref));
});

describe("refOfKey", () => {
  it("reads a legacy key and shrugs at the new kind", () => {
    expect(refOfKey(jwt(REF))).toBe(REF);
    expect(refOfKey("sb_secret_abc")).toBeNull();
    expect(refOfKey("a.b.c")).toBeNull();
  });
});

describe("productionProblems", () => {
  it("passes a dev project with test keys", () => {
    expect(
      productionProblems({
        NEXT_PUBLIC_SUPABASE_URL: `https://${REF}.supabase.co`,
        SUPABASE_SERVICE_ROLE_KEY: jwt(REF),
        STRIPE_SECRET_KEY: "sk_test_1",
        NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_test_1",
      }),
    ).toEqual([]);
    expect(isProductionRef(REF)).toBe(false);
    expect(isProductionRef(null)).toBe(false);
  });

  it("names live Stripe keys", () => {
    expect(productionProblems({ STRIPE_SECRET_KEY: "sk_live_1" })).toEqual(["STRIPE_SECRET_KEY is a live Stripe key"]);
    expect(productionProblems({ STRIPE_SECRET_KEY: "rk_live_1" })).toHaveLength(1);
    expect(productionProblems({ NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY: "pk_live_1" })).toHaveLength(1);
  });
});

describe("assertPreviewIsNotProduction", () => {
  const live = { STRIPE_SECRET_KEY: "sk_live_1" };
  it("stops a preview", () => {
    expect(() => assertPreviewIsNotProduction({ ...live, VERCEL_ENV: "preview" })).toThrow(/not built/);
  });
  it("never touches a production build, a local build or dev", () => {
    for (const VERCEL_ENV of ["production", "development", "", undefined]) {
      expect(() => assertPreviewIsNotProduction({ ...live, VERCEL_ENV })).not.toThrow();
    }
  });
});
