# Sollos 3 payroll brag video: "Payroll in four steps"

Made Sat 2026-11-28, the third in the set with the bench videos (`../bench/`). Same method and specs:
an HTML page animated by `render(t)`, rendered frame by frame in headless Chrome, a soundtrack
synthesised in Node, muxed with ffmpeg. 30 fps, H.264 + AAC 48 kHz, on-screen text with music, no voiceover.

| File | Size | Length |
|---|---|---|
| `payroll.mp4` | 1920×1080 | 21.0 s |
| `payroll-vertical.mp4` | 1080×1920 | 21.0 s |

Posters (`*.jpg`) and the caption (`share-copy.txt`) sit beside them. The source is in `../bench/source/`
(`video/payroll.html`, `capture/shoot-payroll.ts`; `music.mjs payroll`).

## Footage and privacy
- Every app screen is a real Sollos screen, captured from the **throwaway test stack** (in-memory database),
  never production. Each button in the video was really pressed there, in this order.
- The invented "Northbank Cleaning Co." from `scripts/seed-demo-org.ts`, clock faked to **Monday Nov 16, 2026,
  6:40 AM** (Regina time): the morning after the Nov 1–15 period closed. The seed leaves one shift in that
  period capped (Aisha never clocked out of her Nov 9 visit), which holds the period back. That's the
  shift approved in the video.
- Set-up done before filming so the screens show a business that is up to date, not seed noise:
  - Grace's missing pay rate set.
  - The seed's older periods (Sep 16–30, Oct 1–15) prepared with the real **Prepare** buttons and marked paid.
  - Its 300-odd "+time" overrun flags confirmed.
  - Jordan's pending time-off request approved.
- The receipt is drawn as a phone lock-screen notification. Its subject ("You were paid $605.34") and preview
  ("$605.34 on Nov 16, 2026") are what `employeePayrollPaidEmail` produces for Aisha's line of this run. The
  sender name is the app's default, "Sollos".

## Script and shot list (21 s; cuts at 3.5, 7.5, 11.5, 17.0 on the 120 BPM beat)

| # | Time | On screen | Text |
|---|---|---|---|
| 1 Hook | 0–3.5 | Four of the app's own buttons pop in on the beat, numbered: **Looks good · Start this run → · Finalize · Mark as paid**. | PAYDAY / **Payroll in four steps.** |
| 2 Approve | 3.5–7.5 | Real **Timesheets**, Pay period Nov 1 – Nov 15: the banner "1 shift needs review · 3.6h" (highlighted). The camera moves to Aisha's row (REVIEW tag, 8:56 AM → 12:30 PM, capped), then across to **Looks good**. Click at 6.0. The page turns to "All flagged shifts in this range are resolved." | 01 APPROVE / **Approve the hours.** / Missed clock-outs get flagged, never guessed into pay. |
| 3 Prepare | 7.5–11.5 | Real **Payroll**: Up next, Pay period Nov 1 → Nov 15, Unpaid hours 159h 08m, Wages waiting $3,544.01, People 6. Click **Start this run** (8.6). The period page appears (Employees $3,544.01, draft, six people). Click **Review & finalize** (10.4). | 02 PREPARE / **Prepare the period.** / Every shift at the rate it was worked. Or Sollos prepares it the morning after. |
| 4 Pay | 11.5–17.0 | The real run: six cleaners, hours, regular, bonus, PTO, total, PDF. Click **Finalize** (12.6), then **Mark as paid** (13.8). The **paid** badge is ringed. Aisha's phone lights up: Mail · Sollos · "You were paid $605.34". | 03 · 04 PAY / **Finalize. Mark as paid.** / Every cleaner on one page. Each one gets a receipt. |
| 5 Outro | 17.0–21.0 | Sollos 3 logo, headline, black pill button, URL line. | **Payroll in minutes, not at midnight.** / Start 14-day free trial → / sollos3.com · The back office for cleaning companies |

"Four steps", not "four clicks": going from **Start this run** to **Finalize** passes through the period page's
**Review & finalize** link, which the video shows.

## Every claim, checked against the app
- REVIEW shifts hold payroll and **Looks good** clears them without changing the minutes:
  help `timesheets-and-payroll.ts`, `confirmTimeEntryAction` in `src/app/app/timesheets/actions.ts`.
- "At the rate it was worked": the rate is stamped on each shift at clock-in (same help article).
- "Sollos prepares it the morning after": `src/lib/payroll-autodraft.ts`, once a pay schedule is set. It
  never finalizes or pays by itself.
- Each cleaner gets a receipt when the run is marked paid, if the **Payroll paid receipt** automation is on
  (Settings → Automations): `employeePayrollPaidEmail` in `src/lib/email-templates.ts`.
- Sollos records pay, it doesn't move money. The video never says it sends money.
- "Payroll runs in minutes" is the home page's own claim.
