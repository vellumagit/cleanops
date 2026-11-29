# Re-rendering the bench videos

Everything here runs from Git Bash on this machine. Nothing touches production.

## 1. Capture (only if the app's screens change)

`capture/stack.ts` starts the throwaway stack: in-process Postgres + PostgREST (`test/db/api`), the invented
Northbank Cleaning Co. (`capture/seed-copy.ts`, a copy of `scripts/seed-demo-org.ts` with absolute imports),
five invented bench contacts, and `next dev` on :3100 with every secret blanked. Its clock is faked to
Wed Nov 25, 2026, 6:52 AM Regina time (`TARGET`). The date must not be in the future: the database refuses
"completed" visits ahead of its own clock. Edit the `HERE` path inside both scripts first.

```bash
cd ~/Documents/BPMMEDIACODESKTOP/cleanops
node node_modules/tsx/dist/cli.mjs --tsconfig scripts/tsconfig.json <capture>/stack.ts   # leave running
node node_modules/tsx/dist/cli.mjs <capture>/shoot.ts offer
node node_modules/tsx/dist/cli.mjs <capture>/shoot.ts sent
node node_modules/tsx/dist/cli.mjs <capture>/shoot.ts claim
node node_modules/tsx/dist/cli.mjs <capture>/shoot.ts office
MSYS_NO_PATHCONV=1 node node_modules/tsx/dist/cli.mjs <capture>/shoot.ts pay "/app/payroll/periods/2026-11-16_2026-11-30"
```

`shoot.ts` drives the real flow: fills **Offer this shift** (Replacing Emily, subcontractors unticked,
$90), sends it, claims as Maya on a phone-sized page, then photographs the office side. The database
stamps rows with its real clock, so the script moves this run's timestamps onto the fake one. Screens
land in `raw/`. `video/src/` holds the crops actually used (see the ffmpeg crops in the session notes,
or crop again by eye).

### The payroll video (`../payroll/`)

Same stack with `TARGET=2026-11-16T06:40:00-06:00` (the morning after the Nov 1–15 period, before anyone
clocks in). Then:

```bash
node node_modules/tsx/dist/cli.mjs <capture>/shoot-payroll.ts setup   # settle older periods, confirm +time flags, approve Jordan's time off
node node_modules/tsx/dist/cli.mjs <capture>/shoot-payroll.ts ts      # Timesheets: Nov 1–15, flagged only, Looks good
node node_modules/tsx/dist/cli.mjs <capture>/shoot-payroll.ts run     # Start this run → Review & finalize → Finalize → Mark as paid
```

Each step can only run once per stack (it presses the real buttons); restart the stack to re-shoot.
Screens land in `raw-payroll/`; `video/src/ts-*.png` and `pr-*.png` are crops of them (x 540, y 40;
2250 wide for Timesheets and the run, 1880 for Payroll and the period page).

## 2. Render

```bash
cd video
node music.mjs hero && node music.mjs tap
node render.mjs hero.html 21 frames && BRAG_VERTICAL=1 node render.mjs hero.html 21 frames
node render.mjs tap.html 12 frames  && BRAG_VERTICAL=1 node render.mjs tap.html 12 frames
bash mux.sh hero music-hero.wav <out-dir> 324
bash mux.sh tap  music-tap.wav  <out-dir> 165
node music.mjs payroll
node render.mjs payroll.html 21 frames && BRAG_VERTICAL=1 node render.mjs payroll.html 21 frames
# then the same ffmpeg line as mux.sh, from frames-payroll[-v] + music-payroll.wav (poster frame 78, the four steps)
```

`render.mjs <page> <seconds> stills 2.5 7.5 …` renders single frames for checking. About 0.6 s per frame
in one headless Chrome; nothing runs in parallel.
