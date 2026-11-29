/**
 * Drives the real hours-to-paid flow on the throwaway stack (stack.ts, TARGET = Mon Nov 16 2026 9 AM)
 * and screenshots each state for the payroll brag video.
 *   node tsx shoot-payroll.ts look <path,path>   — plain screenshots
 *   node tsx shoot-payroll.ts ts                 — Timesheets: show flagged, Looks good
 *   node tsx shoot-payroll.ts run                — Payroll: Start this run, Review & finalize, Finalize, Mark as paid
 *   node tsx shoot-payroll.ts field <who>        — a cleaner's field pay page (phone)
 */
import puppeteer, { type Page, type BrowserContext } from "C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js";
import { mkdirSync, readFileSync, writeFileSync, existsSync } from "node:fs";

const HERE = "C:/Users/Brian/AppData/Local/Temp/claude/9cdb8e74734e9c75/dfcb7766-f005-4e7e-8f56-772b57ee9c2f/scratchpad/bench";
const S = JSON.parse(readFileSync(`${HERE}/session.json`, "utf8"));
const OUT = `${HERE}/raw-payroll`;
mkdirSync(OUT, { recursive: true });
const STATE = `${HERE}/state-payroll.json`;
const state: Record<string, unknown> = existsSync(STATE) ? JSON.parse(readFileSync(STATE, "utf8")) : {};
const save = () => writeFileSync(STATE, JSON.stringify(state, null, 2));
const fakeClock = readFileSync(`${HERE}/fake-clock.cjs`, "utf8").replace(/process\.env\.FAKE_CLOCK_OFFSET_MS \|\| 0/, String(S.offset));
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
/** The database stamps rows with its real clock; move this run's rows onto the fake one. */
async function shiftTimes(table: string, cols: string[]) {
  const since = new Date(Date.now() - 3 * 3600_000).toISOString();
  for (const col of cols) {
    try {
      const rows = await rest(`${table}?select=id,${col}&${col}=gte.${since}`);
      for (const r of rows) {
        const v = new Date(new Date(r[col]).getTime() + S.offset).toISOString();
        await rest(`${table}?id=eq.${r.id}`, { method: "PATCH", body: JSON.stringify({ [col]: v }) });
      }
      if (rows.length) console.log(`  shifted ${rows.length} ${table}.${col}`);
    } catch (e) { console.log(`  (skip ${table}.${col}: ${String(e).slice(0, 100)})`); }
  }
}

async function prep(page: Page, phone: boolean, h = 900) {
  if (phone) {
    await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
    await page.setUserAgent("Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1");
  } else {
    await page.setViewport({ width: 1440, height: h, deviceScaleFactor: 2 });
  }
  await page.emulateTimezone("America/Regina");
  await page.evaluateOnNewDocument(fakeClock);
  await page.evaluateOnNewDocument(() => { try { localStorage.setItem("sollos_pwa_dismissed", String(Date.now())); } catch {} });
  page.on("dialog", (d) => { console.log(`  dialog: ${d.message().slice(0, 120)}`); void d.accept(); });
}
async function settle(page: Page) {
  await page.waitForNetworkIdle({ idleTime: 800, timeout: 20_000 }).catch(() => {});
  await page.addStyleTag({ content: `nextjs-portal{display:none!important} [data-sonner-toaster]{display:none!important}` });
  await page.evaluate(() => document.fonts?.ready);
  await page.evaluate(() => {
    for (const el of document.querySelectorAll<HTMLElement>("body *")) {
      const cs = getComputedStyle(el);
      if (cs.position !== "fixed") continue;
      const r = el.getBoundingClientRect();
      if (r.left > innerWidth - 200 && r.top > innerHeight - 260) el.style.display = "none";
    }
  });
  await sleep(1000);
}
async function shot(page: Page, name: string, fullPage = false) {
  await page.screenshot({ path: `${OUT}/${name}.png` as `${string}.png`, fullPage });
  console.log(`✓ ${name} (${new URL(page.url()).pathname})`);
}
async function as(ctx: BrowserContext, who: string, phone = false, h = 900) {
  const c = S.session[who];
  const page = await ctx.newPage();
  await prep(page, phone, h);
  await page.setCookie({ name: c.name, value: c.value, domain: "localhost", path: "/" });
  return page;
}
async function go(page: Page, path: string) {
  await page.goto(`${S.app}${path}`, { waitUntil: "load", timeout: 180_000 });
  await settle(page);
}
async function clickText(page: Page, selector: string, text: string, exact = false) {
  const ok = await page.evaluate((sel, t, ex) => {
    const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => {
      const s = e.textContent?.trim() ?? "";
      return ex ? s === t : s.includes(t);
    });
    if (!el) return false;
    el.scrollIntoView({ block: "center" });
    el.click();
    return true;
  }, selector, text, exact);
  if (!ok) throw new Error(`no ${selector} with "${text}"`);
}
async function boxes(page: Page, name: string, finders: Record<string, [string, string]>) {
  const out = await page.evaluate((f) => {
    const r: Record<string, { x: number; y: number; w: number; h: number } | null> = {};
    for (const [k, [sel, t]] of Object.entries(f)) {
      const el = [...document.querySelectorAll<HTMLElement>(sel)].find((e) => !t || e.textContent?.trim() === t || e.textContent?.trim().startsWith(t));
      if (!el) { r[k] = null; continue; }
      const b = el.getBoundingClientRect();
      r[k] = { x: Math.round(b.x + scrollX), y: Math.round(b.y + scrollY), w: Math.round(b.width), h: Math.round(b.height) };
    }
    return r;
  }, finders);
  state[`boxes:${name}`] = out; save();
  console.log(`  boxes ${name}: ${JSON.stringify(out)}`);
}
/** Scroll the app's own scrolling container (main) to the top, so screenshots start at the page head. */
async function top(page: Page) {
  await page.evaluate(() => { scrollTo(0, 0); document.querySelectorAll("main, [data-scroll]").forEach((m) => (m.scrollTop = 0)); });
  await sleep(300);
}

async function main() {
  const [mode, arg] = process.argv.slice(2);
  const browser = await puppeteer.launch({
    executablePath: "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
    headless: true, args: ["--hide-scrollbars", "--disable-notifications", "--force-color-profile=srgb"],
  });
  try {
    const ctx = await browser.createBrowserContext();
    if (mode === "look") {
      const page = await as(ctx, "riley", false, Number(process.env.H ?? 900));
      for (const p of (arg ?? "/app/timesheets,/app/payroll").split(",")) {
        await go(page, p);
        await shot(page, `look-${p.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "")}`);
      }
    }
    if (mode === "setup") {
      // Settle the seed's older periods, so the books are current up to Nov 1–15.
      const page = await as(ctx, "riley", false, 1000);
      for (let i = 0; i < 4; i++) {
        await go(page, "/app/payroll");
        const has = await page.evaluate(() => [...document.querySelectorAll("button")].some((b) => b.textContent?.trim() === "Prepare"));
        if (!has) break;
        await clickText(page, "button", "Prepare", true);
        await page.waitForNetworkIdle({ idleTime: 1000, timeout: 60_000 }).catch(() => {});
        await sleep(1500);
        console.log(`  prepared one (${new URL(page.url()).pathname})`);
      }
      for (const t of ["payroll_runs", "subcontractor_pay_runs"]) {
        const rows = await rest(`${t}?select=id,period_end,status&period_end=lt.2026-11-01&status=neq.paid`);
        for (const r of rows) {
          await rest(`${t}?id=eq.${r.id}`, { method: "PATCH", body: JSON.stringify({ status: "paid", paid_at: `${r.period_end}T23:00:00Z` }) });
        }
        console.log(`  ${t}: marked ${rows.length} paid`);
      }
      await shiftTimes("payroll_runs", ["created_at", "updated_at", "finalized_at"]);
      await shiftTimes("subcontractor_pay_runs", ["created_at", "updated_at"]);
      // The seed's shifts mostly run a few minutes past their allotment (+time). A manager who confirms as they
      // go has none of those left; keep only the one capped REVIEW shift for the video.
      const fakeNow = new Date(Date.now() + S.offset).toISOString();
      const confirmed = await rest(`time_entries?needs_review=eq.false&over_confirmed_at=is.null`, { method: "PATCH", body: JSON.stringify({ over_confirmed_at: fakeNow }) });
      console.log(`  confirmed ${confirmed.length} +time shifts`);
      // Jordan's pending time-off request sits beside the flagged shift on Timesheets; decide it first
      // (the real Approve button) so the only thing waiting is the hours.
      await go(page, "/app/timesheets");
      await clickText(page, "button", "Approve", true).catch((e) => console.log(`  (no time-off to approve: ${e})`));
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 30_000 }).catch(() => {});
      await sleep(1000);
      await go(page, "/app/payroll");
      await shot(page, "setup-payroll");
    }
    if (mode === "ts") {
      const page = await as(ctx, "riley", false, 1000);
      await go(page, "/app/timesheets");
      await clickText(page, "a, button", "Nov 1 – Nov 15");
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 30_000 }).catch(() => {});
      await settle(page); await top(page);
      await shot(page, "ts-1");
      await clickText(page, "button", "Show only these");
      await sleep(700);
      await clickText(page, "button", "All entries", true);
      await sleep(900); await top(page);
      await page.setViewport({ width: 1440, height: 1300, deviceScaleFactor: 2 }); await sleep(600); await top(page);
      await boxes(page, "ts-2", { looks: ["button", "Looks good"], banner: ["div", "1 shift needs review"], review: ["span", "REVIEW"] });
      await shot(page, "ts-2");
      await clickText(page, "button", "Looks good", true);
      await page.waitForNetworkIdle({ idleTime: 800, timeout: 20_000 }).catch(() => {});
      await sleep(1500); await top(page);
      await shot(page, "ts-3");
      await go(page, "/app/timesheets");
      await clickText(page, "a, button", "Nov 1 – Nov 15");
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 30_000 }).catch(() => {});
      await settle(page); await top(page);
      await shot(page, "ts-4");
    }
    if (mode === "run") {
      const page = await as(ctx, "riley", false, 1000);
      await go(page, "/app/payroll");
      await boxes(page, "pr-1", { start: ["button", "Start this run"] });
      await shot(page, "pr-1");
      await clickText(page, "button", "Start this run");
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 60_000 }).catch(() => {});
      await sleep(1500); await settle(page); await top(page);
      await shiftTimes("payroll_runs", ["created_at", "updated_at"]);
      await shiftTimes("subcontractor_pay_runs", ["created_at", "updated_at"]);
      await page.reload({ waitUntil: "load" }); await settle(page);
      state.periodUrl = new URL(page.url()).pathname; save();
      await boxes(page, "pr-2", { review: ["a", "Review & finalize"], reviewBtn: ["button", "Review & finalize"] });
      await shot(page, "pr-2");
      const run = await rest(`payroll_runs?select=id,status,period_start,period_end,total_cents&order=period_start.desc&limit=1`);
      state.run = run[0]; save();
      await go(page, `/app/payroll/${run[0].id}`);
      await boxes(page, "pr-3", { finalize: ["button", "Finalize"] });
      await shot(page, "pr-3");
      await shot(page, "pr-3-full", true);
      await clickText(page, "button", "Finalize", true);
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 60_000 }).catch(() => {});
      await sleep(1200);
      await shiftTimes("payroll_runs", ["finalized_at"]);
      await go(page, `/app/payroll/${run[0].id}`);
      await boxes(page, "pr-4", { paid: ["button", "Mark as paid"] });
      await shot(page, "pr-4");
      await clickText(page, "button", "Mark as paid", true);
      await page.waitForNetworkIdle({ idleTime: 1000, timeout: 60_000 }).catch(() => {});
      await sleep(1200);
      await shiftTimes("payroll_runs", ["paid_at"]);
      await go(page, `/app/payroll/${run[0].id}`);
      await shot(page, "pr-5");
      const lines = await rest(`payroll_run_lines?select=*&payroll_run_id=eq.${run[0].id}`).catch((e) => String(e));
      state.lines = lines; save();
      console.log(`  lines: ${JSON.stringify(lines).slice(0, 600)}`);
    }
    if (mode === "field") {
      const page = await as(ctx, arg ?? "noah", true);
      await go(page, "/field/pay");
      await shot(page, `field-pay-${arg ?? "noah"}`);
      await shot(page, `field-pay-${arg ?? "noah"}-full`, true);
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => { console.error(e); process.exit(1); });
