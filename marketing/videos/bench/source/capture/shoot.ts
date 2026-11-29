/**
 * Drives the real bench flow on the throwaway stack (stack.ts) and screenshots
 * each state for the bench brag videos.
 *   node tsx shoot.ts offer|claim|office|pay
 */
import puppeteer, { type Page, type BrowserContext } from "C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const HERE = "C:/Users/Brian/AppData/Local/Temp/claude/9cdb8e74734e9c75/dfcb7766-f005-4e7e-8f56-772b57ee9c2f/scratchpad/bench";
const S = JSON.parse(readFileSync(`${HERE}/session.json`, "utf8"));
const OUT = `${HERE}/raw`;
mkdirSync(OUT, { recursive: true });
const STATE = `${HERE}/state.json`;
const state: Record<string, unknown> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
const fakeClock = readFileSync(`${HERE}/fake-clock.cjs`, "utf8").replace(/process\.env\.FAKE_CLOCK_OFFSET_MS \|\| 0/, String(S.offset));
const bookingId: string = S.target[0].id;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function rest(path: string, init: RequestInit = {}) {
  const res = await fetch(`${S.api}/rest/v1/${path}`, {
    ...init,
    headers: { apikey: S.serviceKey, Authorization: `Bearer ${S.serviceKey}`, "Content-Type": "application/json", Prefer: "return=representation", ...(init.headers ?? {}) },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`${res.status} ${text}`);
  return text ? JSON.parse(text) : null;
}

async function prep(page: Page, phone: boolean) {
  if (phone) {
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await page.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1");
  } else {
    await page.setViewport({ width: 1440, height: 900, deviceScaleFactor: 2 });
  }
  await page.emulateTimezone("America/Regina");
  await page.evaluateOnNewDocument(fakeClock);
  await page.evaluateOnNewDocument(() => {
    try { localStorage.setItem("sollos_pwa_dismissed", String(Date.now())); } catch {}
  });
}

async function settle(page: Page) {
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 20_000 }).catch(() => {});
  await page.addStyleTag({ content: `nextjs-portal{display:none!important} [data-sonner-toaster]{display:none!important}` });
  await page.evaluate(() => document.fonts?.ready);
  await page.evaluate(() => {
    // Test-stack-only notice (Twilio is off here; production texts for real).
    for (const p of document.querySelectorAll("p")) {
      if (p.textContent?.trim() === "Twilio is disabled.") (p.parentElement as HTMLElement).style.display = "none";
    }
    // Floating quick-add / assistant buttons in the corner.
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.left > innerWidth - 200 && r.top > innerHeight - 260) el.style.display = "none";
    }
  });
  await sleep(1000);
}

/** The database stamps rows with its real clock; move this run's rows onto the fake one. */
async function shiftTimes(table: string, cols: string[]) {
  const since = new Date(Date.now() - 3 * 3600_000).toISOString();
  for (const col of cols) {
    const rows = await rest(`${table}?select=id,${col}&${col}=gte.${since}`);
    for (const r of rows) {
      const v = new Date(new Date(r[col]).getTime() + S.offset).toISOString();
      await rest(`${table}?id=eq.${r.id}`, { method: "PATCH", body: JSON.stringify({ [col]: v }) });
    }
    if (rows.length) console.log(`  shifted ${rows.length} ${table}.${col}`);
  }
}

async function shot(page: Page, name: string, fullPage = false) {
  await page.screenshot({ path: `${OUT}/${name}.png` as `${string}.png`, fullPage });
  console.log(`✓ ${name} (${new URL(page.url()).pathname})`);
}

async function owner(ctx: BrowserContext) {
  const c = S.session.riley;
  const page = await ctx.newPage();
  await prep(page, false);
  await page.setCookie({ name: c.name, value: c.value, domain: "localhost", path: "/" });
  return page;
}

async function go(page: Page, path: string) {
  await page.goto(`${S.app}${path}`, { waitUntil: "load", timeout: 180_000 });
  await settle(page);
}

async function clickText(page: Page, selector: string, text: string) {
  const ok = await page.evaluate((sel, t) => {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => e.textContent?.trim().includes(t));
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.click();
    return true;
  }, selector, text);
  if (!ok) throw new Error(`no ${selector} with "${text}"`);
}

/** Bounding boxes (CSS px, page coordinates) of interesting elements, for the cursor and zooms. */
async function boxes(page: Page, name: string, finders: Record<string, [string, string]>) {
  const out = await page.evaluate((f) => {
    const r: Record<string, { x: number; y: number; w: number; h: number } | null> = {};
    for (const [k, [sel, t]] of Object.entries(f)) {
      const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => !t || e.textContent?.trim().includes(t));
      if (!el) { r[k] = null; continue; }
      const b = el.getBoundingClientRect();
      r[k] = { x: b.x + scrollX, y: b.y + scrollY, w: b.width, h: b.height };
    }
    return r;
  }, finders);
  state[`boxes:${name}`] = out;
  save();
  console.log(`  boxes ${name}: ${JSON.stringify(out)}`);
}

async function main() {
  const mode = process.argv[2];
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    headless: true,
    args: ["--hide-scrollbars", "--disable-notifications", "--force-color-profile=srgb"],
  });
  try {
    if (mode === "offer") {
      const ctx = await browser.createBrowserContext();
      const page = await owner(ctx);
      await go(page, `/app/bookings/${bookingId}`);
      await shot(page, "booking-before");
      await page.setViewport({ width: 1440, height: 1320, deviceScaleFactor: 2 });
      await go(page, `/app/bookings/${bookingId}/offer`);
      await shot(page, "offer-empty", true);
      // Replacing: Emily (the only crew on the job).
      await page.evaluate(() => {
        const sel = document.querySelector<HTMLSelectElement>("#replaces_membership_id");
        if (!sel) return;
        const opt = [...sel.options].find((o) => o.textContent?.includes("Emily"));
        if (!opt) return;
        const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value")!.set!;
        setter.call(sel, opt.value);
        sel.dispatchEvent(new Event("change", { bubbles: true }));
      });
      await sleep(400);
      await shot(page, "offer-replacing", true);
      // Everyone starts ticked; untick our own subcontractors so this goes to the on-call bench.
      await page.evaluate(() => {
        const btn = [...document.querySelectorAll("button")].find(
          (b) => b.textContent?.trim() === "Deselect all" && b.parentElement?.textContent?.trim().startsWith("Your subcontractors"),
        );
        btn?.click();
      });
      await sleep(500);
      const pay = await page.$('input[name="pay_dollars"]');
      if (pay) { await pay.click({ clickCount: 3 }); await pay.type("90"); }
      await sleep(600);
      await boxes(page, "offer-ready", {
        replacing: ["#replaces_membership_id", ""],
        pay: ['input[name="pay_dollars"]', ""],
        pool: ["div", "On-call pool"],
        preview: ["div", "SMS to on-call cleaners"],
        send: ["button", "Send to"],
      });
      await shot(page, "offer-ready", true);
      await clickText(page, "button", "Send to");
      await page.waitForFunction(() => location.pathname.includes("/app/freelancers/offers/"), { timeout: 60_000 });
      await shiftTimes("job_offers", ["created_at"]);
      await shiftTimes("job_offer_dispatches", ["sent_at"]);
      await page.reload({ waitUntil: "load" });
      await settle(page);
      await shot(page, "offer-sent", true);
      state.offerUrl = new URL(page.url()).pathname;
      save();
    }

    if (mode === "sent") {
      const [offer] = await rest(`job_offers?select=id&order=created_at.desc&limit=1`);
      await shiftTimes("job_offer_dispatches", ["sent_at"]);
      state.offerUrl = `/app/freelancers/offers/${offer.id}`;
      save();
      const ctx = await browser.createBrowserContext();
      const page = await owner(ctx);
      await go(page, String(state.offerUrl));
      await shot(page, "offer-sent", true);
    }

    if (mode === "claim") {
      const disp = await rest(`job_offer_dispatches?select=claim_token,contact:freelancer_contacts(full_name)&contact_id=not.is.null`);
      const tok = (n: string) => disp.find((d: { contact: { full_name: string } }) => d.contact.full_name.startsWith(n))?.claim_token;
      state.tokens = disp; save();
      const ctx = await browser.createBrowserContext();
      const page = await ctx.newPage();
      await prep(page, true);
      await go(page, `/claim/${tok("Maya")}`);
      await boxes(page, "claim-open", { button: ["button", "I can do this shift"] });
      await shot(page, "claim-open", true);
      await clickText(page, "button", "I can do this shift");
      await page.waitForFunction(() => document.body.textContent?.includes("You got it"), { timeout: 60_000 });
      await settle(page);
      await shot(page, "claim-got", true);
      for (const [t, cols] of [["notifications", ["created_at"]], ["job_offer_dispatches", ["responded_at"]], ["job_offer_claims", ["created_at"]], ["job_offers", ["updated_at"]], ["audit_events", ["created_at"]], ["booking_assignees", ["created_at", "responded_at"]]] as const) {
        await shiftTimes(t, [...cols]).catch((e) => console.log(`  (skip ${t}: ${String(e).slice(0, 120)})`));
      }
      const p2 = await ctx.newPage();
      await prep(p2, true);
      await go(p2, `/claim/${tok("Tom")}`);
      await shot(p2, "claim-filled-tomas", true);
      await go(p2, `/claim/${tok("Keisha")}`);
      await shot(p2, "claim-filled-keisha", true);
    }

    if (mode === "office") {
      const ctx = await browser.createBrowserContext();
      const page = await owner(ctx);
      await go(page, `/app/notifications`);
      await shot(page, "notifications");
      await go(page, `/app/bookings/${bookingId}`);
      await shot(page, "booking", true);
      if (state.offerUrl) { await go(page, String(state.offerUrl)); await shot(page, "offer-claimed", true); }
      await go(page, `/app/freelancers`);
      await shot(page, "pool", true);
      await go(page, `/app/bookings`);
      await shot(page, "bookings");
    }

    if (mode === "pay") {
      // The job gets done: completed, so the flat on-call pay is owed.
      await rest(`bookings?id=eq.${bookingId}`, { method: "PATCH", body: JSON.stringify({ status: "completed" }) });
      const ctx = await browser.createBrowserContext();
      const page = await owner(ctx);
      for (const p of (process.argv[3] ?? "/app/freelancers/payables").split(",")) {
        await go(page, p);
        await shot(page, `pay-${p.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`, true);
      }
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
