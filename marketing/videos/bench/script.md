# Sollos 3 bench brag videos: script and shot list

Made Sat 2026-11-28. Two short videos about the **subcontractor bench** (in the app: *On-call pool* plus
*Offer shift*). Same method and specs as the Syna³ brag video in `motion-lite/brag-output/`:
an HTML page animated by `render(t)`, rendered frame by frame in headless Chrome, a soundtrack synthesised
in Node, muxed with ffmpeg. 30 fps, H.264 + AAC 48 kHz, on-screen text with music, no voiceover.

| File | Size | Length |
|---|---|---|
| `bench-hero.mp4` | 1920×1080 | 21.0 s |
| `bench-hero-vertical.mp4` | 1080×1920 | 21.0 s |
| `bench-tap.mp4` | 1920×1080 | 12.0 s |
| `bench-tap-vertical.mp4` | 1080×1920 | 12.0 s |

Posters (`*.jpg`) and captions (`share-copy.txt`) sit beside them. `source/` holds everything needed to
re-render.

## Look and sound
- The sollos3.com home page's look: white stage, the soft indigo glow and dot grid from the hero,
  Inter 800 headlines with tight tracking, indigo → violet → pink accent words, the black Sollos 3 knot.
- 120 BPM, E major, Emaj7 · C#m9 · Amaj7 · B6 (the Syna³ progression a whole step up). Every cut lands on
  a beat. Phone buzzes, taps and in-key bells sit on the action.

## Footage and privacy
- Every app screen is a real Sollos screen, captured from the **throwaway test stack** (in-memory
  database), never production or `cleanops-dev`. The offer was really sent and really claimed there.
- The company is the invented "Northbank Cleaning Co." from `scripts/seed-demo-org.ts`. The bench
  (Maya Lindqvist, Tomás Reyes, Keisha Grant, Owen Fraser, Hana Sato), the client (Sunita Varma) and the
  cleaners are invented, with fictional 555-01xx numbers. No Svit data.
- The app's clock was faked to Wednesday Nov 25, 2026, ~7 AM (Regina time).
- Lock screens and text bubbles are drawn in HTML. The offer text is the exact wording `composeOfferSms`
  produced for this shift. Emily's push shows the real notification's title and its last sentence.
- Test-stack-only bits were hidden in the captures: the "Twilio is disabled" notice and the floating
  quick-add buttons.

## Video 1: "7:02 AM" (21 s)

| # | Time | On screen | Text |
|---|---|---|---|
| 1 Hook | 0–4.0 | Owner's phone, lock screen 7:02. A text from Emily Tran drops in with a buzz: "So sorry, I woke up sick. I can't make the 8:30 at the Varmas' today." | WEDNESDAY MORNING / **7:02 AM. Your 8:30 just called out.** |
| 2 Send | 4.0–8.5 | The real **Offer this shift** page in a browser frame. The camera zooms to *Replacing: Emily Tran* and *On-call pay $90* (highlighted), glides down to the **On-call pool (5 of 5)** list, then to the text preview. A cursor clicks **Send to 5 recipients** at 7.5. | 01 OFFER THE SHIFT / **Text your whole bench. Once.** / Pick who's out, set the pay, send. |
| 3 Claim | 8.5–13.0 | Three bench phones buzz with the offer text. Maya's opens her link (the real claim page), taps **I can do this shift**, and gets **You got it: Nice, Maya! The shift is yours.** with address, client phone and notes. The two other phones flip to **Already claimed**. | 02 CLAIM / **First to tap gets it.** / No app. No login. Everyone else sees it's taken. |
| 4 Covered | 13.0–17.0 | The headline clock runs 7:02 → 7:09. The real **Shift claimed** notification ("Maya Lindqvist claimed the Standard shift… They've taken Emily Tran's spot, and Emily Tran is off the job."). Emily's phone rises with **You're off this shift: You don't need to go.** | 03 COVERED / **Covered by 7:09.** / You get the ping. Emily's told she's off. Maya gets the address. |
| 5 Outro | 17.0–21.0 | Sollos 3 logo, headline, black pill button, URL line. | **Someone called out? Covered before coffee.** / Start 14-day free trial → / sollos3.com · The back office for cleaning companies |

## Video 2: "No app. No login. One tap." (12 s)

The same story from the bench cleaner's side, for social.

| # | Time | On screen | Text |
|---|---|---|---|
| 1 Text | 0–3.0 | Maya's phone, lock screen 7:04. The offer text lands with a buzz. | SUBCONTRACTOR BENCH / **A shift, by text.** / Pay, time and area, right in the message. |
| 2 Tap | 3.0–7.0 | She taps the text: the claim page (area only, $90, **I can do this shift**). Tap. **You got it**, with the full address, client phone, job and client notes. | ONE TAP / **No app. No login. One tap.** / The address and notes appear once it's theirs. |
| 3 Pay | 7.0–9.5 | The real pay period page: **Pay period Nov 16 → Nov 30**, **On-call bench $90.00**, Maya Lindqvist · 1 job · $90.00 (total ringed). | PAY / **Paid the flat rate. Tracked for you.** / Each finished shift adds up in the pay period. |
| 4 Outro | 9.5–12.0 | Logo, headline, button, URL. | **Your bench, one text away.** / Start 14-day free trial → / sollos3.com |

## Every claim, checked against the app
- One send texts every ticked person; first claim wins; others see *Already claimed*:
  `src/app/app/freelancers/actions.ts` (`createJobOfferAction`), `src/app/claim/[token]/page.tsx`.
- No login, no app: the claim link is token-only (help article `shift-offers.ts`).
- Address and client details only after claiming: `GotItState` in `src/app/claim/[token]/page.tsx`.
- Replacing swaps the person out and tells them: `src/app/claim/[token]/actions.ts` ("You're off this shift").
- Owner and cleaner alerts are in-app plus push: `notify` → `sendPushToMembership` / `sendPushToOrgAdmins`.
- Flat bench pay shows in the pay period once the job is completed: `src/app/app/payroll/periods/[range]/page.tsx`.
- "Start 14-day free trial" is the home page's own button text.

## Re-rendering
See `source/README.md`.
