// Soundtracks for the Sollos bench videos. Same engine and tempo as the Syna³ brag video
// (120 BPM, one beat = 0.5 s, one bar = 2 s, I–vi–IV–V), moved to E major.
//   node music.mjs hero   -> music-hero.wav (21 s)
//   node music.mjs tap    -> music-tap.wav  (12 s)
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const which = process.argv[2] ?? 'hero';
const SPECS = {
  hero: { DUR: 21, FULL: 4.0, LIGHT: 2.0, END: 20.0, PROG: ['E', 'Cm', 'A', 'B', 'E', 'Cm', 'A', 'B', 'A', 'B', 'Eend'], cuts: [4, 8.5, 13, 17] },
  tap: { DUR: 12, FULL: 3.0, LIGHT: 1.0, END: 11.0, PROG: ['E', 'Cm', 'A', 'B', 'A', 'Eend'], cuts: [3, 7, 9.5] },
  payroll: { DUR: 21, FULL: 3.5, LIGHT: 0.5, END: 20.0, PROG: ['E', 'Cm', 'A', 'B', 'E', 'Cm', 'A', 'B', 'A', 'B', 'Eend'], cuts: [3.5, 7.5, 11.5, 17] },
};
const S = SPECS[which];
const SR = 48000, DUR = S.DUR, N = SR * DUR;
const BEAT = 0.5, BAR = 2;
const L = new Float32Array(N), R = new Float32Array(N);
const VL = new Float32Array(N), VR = new Float32Array(N);
const SC = new Float32Array(N).fill(1);
const mtof = m => 440 * Math.pow(2, (m - 69) / 12);
const db = d => Math.pow(10, d / 20);
let seed = 11; const rnd = () => ((seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296) * 2 - 1;
function add(i, l, r, send = 0) { if (i < 0 || i >= N) return; L[i] += l; R[i] += r; VL[i] += l * send; VR[i] += r * send; }

// E major: Emaj7 · C#m9 · Amaj7 · B6 (the Syna³ voicings, up a whole step)
const CH = {
  E: { notes: [64, 68, 71, 75], root: 52 },
  Cm: { notes: [61, 64, 68, 71, 75], root: 49 },
  A: { notes: [57, 61, 64, 68], root: 45 },
  B: { notes: [59, 63, 66, 68], root: 47 },
  Eend: { notes: [64, 68, 71, 75, 78], root: 52 },
};
const PROG = S.PROG;
const LASTBAR = PROG.length - 1;
const chordAt = t => CH[PROG[Math.min(LASTBAR, Math.floor(t / BAR))]];
const { FULL, END } = S;

function pad() {
  let zl = 0, zr = 0; const phase = new Map();
  for (let i = 0; i < N; i++) {
    const t = i / SR, bar = Math.floor(t / BAR), ch = chordAt(t), tb = t - bar * BAR;
    const floor = bar === 0 ? 0 : 0.7;
    const env = Math.min(1, floor + (1 - floor) * tb / 0.3) * (tb > 1.6 ? 1 - 0.3 * (tb - 1.6) / 0.4 : 1) * (t < END ? 1 : Math.max(0, 1 - (t - END) / 1.0));
    let sl = 0, sr = 0;
    ch.notes.forEach((m, k) => {
      for (const [det, pan] of [[-0.06, 0.25], [0.06, 0.75]]) {
        const key = `${bar}-${k}-${det}`, f = mtof(m + det);
        let ph = phase.get(key) || 0; ph += f / SR; phase.set(key, ph);
        let s = 0; for (let h = 1; h <= 6; h++) s += Math.sin(2 * Math.PI * ph * h) / (h * h * 0.9);
        sl += s * (1 - pan); sr += s * pan;
      }
    });
    const cut = t < FULL ? 1400 : 2500, a = 1 - Math.exp(-2 * Math.PI * cut / SR);
    zl += a * (sl - zl); zr += a * (sr - zr);
    const g = db(-25) * env * (0.75 + 0.25 * SC[i]);
    add(i, zl * g, zr * g, 0.55);
  }
}
function pluck(t0, m, gain, pan = 0.5, dec = 0.28, send = 0.5, bright = 0.5) {
  const f = mtof(m), n = Math.floor(SR * dec * 5), i0 = Math.round(t0 * SR);
  for (let j = 0; j < n; j++) {
    const t = j / SR, e = Math.exp(-t / dec) * Math.min(1, t / 0.002);
    const s = Math.sin(2 * Math.PI * f * t) + bright * 0.5 * Math.sin(4 * Math.PI * f * t) * Math.exp(-t / (dec * 0.4)) + 0.15 * Math.sin(6 * Math.PI * f * t) * Math.exp(-t / (dec * 0.2));
    add(i0 + j, s * e * gain * (1 - pan), s * e * gain * pan, send);
  }
}
function bell(t0, m, gain, pan = 0.5) {
  const f = mtof(m), n = SR * 2.5, i0 = Math.round(t0 * SR);
  for (let j = 0; j < n; j++) {
    const t = j / SR, e = Math.exp(-t / 0.7) * Math.min(1, t / 0.004);
    const mod = 1.2 * Math.exp(-t / 0.25) * Math.sin(2 * Math.PI * f * 3.5 * t);
    const s = Math.sin(2 * Math.PI * f * t + mod) * 0.8 + 0.2 * Math.sin(2 * Math.PI * f * 2 * t) * Math.exp(-t / 0.3);
    add(i0 + j, s * e * gain * (1 - pan), s * e * gain * pan, 0.8);
  }
}
function kick(t0, gain) {
  const i0 = Math.round(t0 * SR), n = SR * 0.5; let ph = 0;
  for (let j = 0; j < n; j++) {
    const t = j / SR, f = 46 + 90 * Math.exp(-t / 0.035); ph += f / SR;
    const e = Math.exp(-t / 0.22) * Math.min(1, t / 0.001);
    const s = Math.tanh(1.6 * Math.sin(2 * Math.PI * ph)) * e + 0.12 * rnd() * Math.exp(-t / 0.004);
    add(i0 + j, s * gain, s * gain, 0);
  }
  for (let j = 0; j < SR * 0.4; j++) { const k = i0 + j; if (k < N) SC[k] = Math.min(SC[k], 1 - 0.45 * Math.exp(-j / SR / 0.12)); }
}
function noiseHit(t0, gain, dec, hp, lp, pan = 0.5, send = 0.3) {
  const i0 = Math.round(t0 * SR), n = Math.floor(SR * dec * 6);
  let y1 = 0, x1 = 0, z = 0;
  const ah = Math.exp(-2 * Math.PI * hp / SR), al = 1 - Math.exp(-2 * Math.PI * lp / SR);
  for (let j = 0; j < n; j++) {
    const t = j / SR, x = rnd();
    const h = ah * (y1 + x - x1); x1 = x; y1 = h; z += al * (h - z);
    const e = Math.exp(-t / dec) * Math.min(1, t / 0.0015);
    add(i0 + j, z * e * gain * (1 - pan) * 2, z * e * gain * pan * 2, send);
  }
}
function swell(tCut, len, gain) {
  const i0 = Math.round((tCut - len) * SR), n = Math.round(len * SR); let z1 = 0, z2 = 0;
  for (let j = 0; j < n; j++) {
    const p = j / n, cut = 300 + 5000 * p * p, a = 1 - Math.exp(-2 * Math.PI * cut / SR);
    const x = rnd(); z1 += a * (x - z1); z2 += a * (z1 - z2);
    const e = p * p * (1 - Math.pow(p, 30));
    add(i0 + j, z2 * e * gain, z2 * e * gain * 0.9, 0.6);
  }
}
/** A phone on vibrate: two short low bursts. */
function vibrate(t0, gain) {
  for (const [a, len] of [[0, 0.16], [0.24, 0.16]]) {
    const i0 = Math.round((t0 + a) * SR), n = Math.round(len * SR);
    for (let j = 0; j < n; j++) {
      const t = j / SR, e = Math.min(1, t / 0.01) * Math.min(1, (len - t) / 0.02);
      const s = Math.tanh(2.2 * Math.sin(2 * Math.PI * 165 * t)) * (0.7 + 0.3 * Math.sin(2 * Math.PI * 31 * t));
      add(i0 + j, s * e * gain, s * e * gain, 0.05);
    }
  }
}
const tap = (t, g = -27) => { noiseHit(t, db(g), 0.012, 2500, 9000, 0.55, 0.15); pluck(t, 83, db(g + 1), 0.55, 0.16, 0.6, 0.3); };

// ---------- arrangement ----------
pad();
const beats = Math.round(DUR / BEAT);
for (let b = 0; b < beats * 2; b++) {
  const t = b * BEAT / 2; if (t >= END) break;
  const ns = chordAt(t).notes, k = b % 8, idx = k < 4 ? k : 7 - k;
  const g = (t < FULL ? db(-28) : db(-24)) * (b % 2 ? 0.75 : 1);
  pluck(t, ns[idx % ns.length] + 12, g, b % 2 ? 0.35 : 0.65, 0.22, 0.45, 0.4);
}
for (let beat = Math.round(S.LIGHT / BEAT); beat < Math.round(END / BEAT); beat++) {
  const t = beat * BEAT;
  if (t < FULL) { if (beat % 2 === 0) kick(t, db(-15)); continue; }
  const pos = beat % 4;
  if (pos === 0 || pos === 2) kick(t, db(-9));
  if (pos === 1) kick(t + BEAT / 2, db(-15));
}
for (let beat = Math.round(FULL / BEAT); beat < Math.round(END / BEAT); beat++) {
  const t = beat * BEAT;
  if (beat % 2 === 1) noiseHit(t, db(-25), 0.06, 900, 3200, 0.5, 0.5);
  noiseHit(t + BEAT / 2, db(-35), 0.022, 7000, 11000, 0.62, 0.1);
  noiseHit(t, db(-40), 0.016, 8000, 11000, 0.62, 0.05);
}
for (let beat = Math.round(FULL / BEAT); beat < Math.round(END / BEAT); beat++) {
  const t = beat * BEAT, r = chordAt(t).root - 12, pos = beat % 4;
  const hits = pos === 0 ? [[0, 0]] : pos === 1 ? [[0.5, 0]] : pos === 2 ? [[0, 0]] : [[0, 0], [0.5, 12]];
  for (const [off, oct] of hits) {
    const t0 = t + off * BEAT, f = mtof(r + oct), i0 = Math.round(t0 * SR), n = SR * 0.42;
    for (let j = 0; j < n; j++) {
      const tt = j / SR, e = Math.exp(-tt / 0.2) * Math.min(1, tt / 0.004);
      const s = Math.sin(2 * Math.PI * f * tt) + 0.25 * Math.sin(4 * Math.PI * f * tt) + 0.08 * Math.sin(6 * Math.PI * f * tt);
      const k = i0 + j; if (k < N) add(k, s * e * db(-13) * SC[k], s * e * db(-13) * SC[k], 0);
    }
  }
}

// ---------- effects, in key, matched to each video's timeline ----------
if (which === 'hero') {
  vibrate(0.95, db(-20)); bell(0.95, 80, db(-23), 0.6);            // Emily's text lands
  pluck(4.65, 80, db(-30), 0.4, 0.14, 0.6, 0.2); pluck(4.9, 83, db(-30), 0.6, 0.14, 0.6, 0.2); // Replacing, pay
  pluck(5.95, 85, db(-30), 0.5, 0.14, 0.6, 0.2);                    // the bench list
  tap(7.5, -25);                                                      // Send to 5 recipients
  [[9.0, 83], [9.15, 88], [9.3, 92]].forEach(([t, m], i) => { bell(t, m, db(-24), [0.5, 0.3, 0.7][i]); vibrate(t, db(-30)); });
  tap(9.9); tap(10.62);
  bell(10.75, 88, db(-20), 0.45); bell(10.75, 95, db(-27), 0.55);   // You got it
  pluck(11.0, 64, db(-27), 0.3, 0.2, 0.5, 0.2); pluck(11.2, 64, db(-27), 0.7, 0.2, 0.5, 0.2); // already claimed
  for (let i = 0; i < 7; i++) noiseHit(13.15 + i * 0.09, db(-33), 0.008, 3000, 10000, 0.5, 0.1); // the clock runs
  vibrate(14.5, db(-28)); bell(14.5, 80, db(-23), 0.6);             // Emily: you're off
  bell(END, 88, db(-20), 0.45); bell(END, 95, db(-27), 0.55); kick(END, db(-10));
} else if (which === 'payroll') {
  [[0.5, 76], [1.0, 80], [1.5, 83], [2.0, 88]].forEach(([t, m], i) => pluck(t, m, db(-24), [0.35, 0.45, 0.55, 0.65][i], 0.3, 0.6, 0.45)); // the four steps
  pluck(4.0, 80, db(-30), 0.4, 0.14, 0.6, 0.2);                     // the flag banner
  pluck(4.9, 83, db(-30), 0.6, 0.14, 0.6, 0.2);                     // the flagged row
  tap(6.0); bell(6.15, 88, db(-22), 0.5);                           // Looks good, resolved
  tap(8.6); pluck(8.8, 85, db(-29), 0.5, 0.14, 0.6, 0.2);           // Start this run
  tap(10.4);                                                          // Review & finalize
  tap(12.6); pluck(12.8, 83, db(-28), 0.5, 0.16, 0.6, 0.2);         // Finalize
  tap(13.8); bell(13.95, 88, db(-20), 0.45); bell(13.95, 95, db(-27), 0.55); // Mark as paid
  vibrate(15.4, db(-26)); bell(15.4, 80, db(-23), 0.6);             // the receipt
  bell(END, 88, db(-20), 0.45); bell(END, 95, db(-27), 0.55); kick(END, db(-10));
} else {
  vibrate(0.6, db(-20)); bell(0.6, 83, db(-22), 0.55);              // the offer text lands
  tap(3.3); tap(4.5);
  bell(4.65, 88, db(-20), 0.45); bell(4.65, 95, db(-27), 0.55);     // You got it
  bell(7.6, 80, db(-24), 0.5); pluck(7.85, 85, db(-29), 0.55, 0.14, 0.6, 0.2); // pay lands
  bell(END, 88, db(-20), 0.45); bell(END, 95, db(-27), 0.55); kick(END, db(-10));
}
S.cuts.forEach(c => swell(c, 0.75, db(c === S.cuts[0] ? -21 : -25)));

// ---------- reverb ----------
function reverb(inp, delays, ap) {
  const out = new Float32Array(N);
  for (const d0 of delays) {
    const d = Math.round(d0 * SR / 1000), buf = new Float32Array(d); let p = 0, lp = 0;
    for (let i = 0; i < N; i++) { const y = buf[p]; lp = y * 0.7 + lp * 0.3; buf[p] = inp[i] + lp * 0.8; p = (p + 1) % d; out[i] += y * 0.25; }
  }
  for (const a0 of ap) {
    const d = Math.round(a0 * SR / 1000), buf = new Float32Array(d); let p = 0;
    for (let i = 0; i < N; i++) { const b = buf[p], x = out[i], y = -0.5 * x + b; buf[p] = x + 0.5 * y; p = (p + 1) % d; out[i] = y; }
  }
  return out;
}
const rl = reverb(VL, [29.7, 37.1, 41.1, 43.7], [5.0, 1.7]);
const rr = reverb(VR, [30.9, 35.3, 40.3, 45.1], [5.3, 1.9]);

let peak = 0;
const ML = new Float32Array(N), MR = new Float32Array(N);
for (let i = 0; i < N; i++) { ML[i] = L[i] + rl[i] * 0.32; MR[i] = R[i] + rr[i] * 0.32; peak = Math.max(peak, Math.abs(ML[i]), Math.abs(MR[i])); }
const pre = 0.95 / peak * 1.5;
const out = Buffer.alloc(44 + N * 4);
out.write('RIFF', 0); out.writeUInt32LE(36 + N * 4, 4); out.write('WAVE', 8); out.write('fmt ', 12);
out.writeUInt32LE(16, 16); out.writeUInt16LE(1, 20); out.writeUInt16LE(2, 22); out.writeUInt32LE(SR, 24);
out.writeUInt32LE(SR * 4, 28); out.writeUInt16LE(4, 32); out.writeUInt16LE(16, 34); out.write('data', 36); out.writeUInt32LE(N * 4, 40);
for (let i = 0; i < N; i++) {
  const t = i / SR, fade = Math.min(1, t / 0.01) * Math.min(1, (DUR - t) / 0.35);
  const l = Math.tanh(ML[i] * pre) * 0.94 * fade, r = Math.tanh(MR[i] * pre) * 0.94 * fade;
  out.writeInt16LE(Math.round(l * 32767), 44 + i * 4); out.writeInt16LE(Math.round(r * 32767), 46 + i * 4);
}
const here = path.dirname(fileURLToPath(import.meta.url));
writeFileSync(path.join(here, `music-${which}.wav`), out);
console.log(`music-${which}.wav written, raw peak ${peak.toFixed(3)}`);
