// Shared timeline helpers for the Sollos brag videos (same model as the Syna³ video: render(t) is pure).
const V = new URLSearchParams(location.search).get('v') === '1';
const W = V ? 1080 : 1920, H = V ? 1920 : 1080;
document.documentElement.style.width = document.body.style.width = W + 'px';
document.documentElement.style.height = document.body.style.height = H + 'px';
document.body.classList.add(V ? 'vert' : 'land');

const $ = id => document.getElementById(id);
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const lin = (t, a, b) => clamp((t - a) / (b - a));
const eo = x => 1 - Math.pow(1 - x, 4);
const eio = x => x < .5 ? 8 * x * x * x * x : 1 - Math.pow(-2 * x + 2, 4) / 2;
const ei = x => x * x * x;
const mix = (a, b, p) => a + (b - a) * p;

/** Rise in, slip out: one opacity/translate pair, composed after el.dataset.base. */
function riseIO(el, t, inA, inDur, outA, outDur = .3, dy = 26) {
  const i = eo(lin(t, inA, inA + inDur)), o = ei(lin(t, outA, outA + outDur));
  el.style.opacity = i * (1 - o);
  el.style.transform = (el.dataset.base || '') + ` translateY(${(1 - i) * dy - o * dy * .6}px)`;
  return i * (1 - o);
}
function show(id, t, a, b) { $(id).style.display = (t >= a && t < b) ? 'block' : 'none'; }

/** Put a 418 x 872 phone with its centre at (cx, cy), scaled k, plus any extra transform. */
function placePhone(el, cx, cy, k, extra = '') {
  el.style.left = (cx - 209) + 'px'; el.style.top = (cy - 436) + 'px';
  el.style.transform = `${extra} scale(${k})`;
}
/** A buzz: a quick rotation wobble that dies away. */
function buzz(t, a, amp = 2.2) {
  const p = lin(t, a, a + .38);
  return p > 0 && p < 1 ? Math.sin(p * Math.PI * 9) * amp * (1 - p) : 0;
}
/** Notification card dropping into a lock screen. */
function dropIn(el, t, a) {
  const p = eo(lin(t, a, a + .4));
  el.style.opacity = p;
  el.style.transform = `translateY(${(1 - p) * -40}px) scale(${.92 + .08 * p})`;
  return p;
}
/** Touch indicator inside a phone screen at CSS (x, y): fades in, presses at `at`. */
function touch(el, t, x, y, a, at, b) {
  if (t < a || t > b) { el.style.display = 'none'; return; }
  el.style.display = 'block';
  el.style.left = x + 'px'; el.style.top = y + 'px';
  const press = lin(t, at - .06, at) * (1 - lin(t, at + .08, at + .2));
  el.style.opacity = lin(t, a, a + .15) * (1 - lin(t, b - .15, b));
  el.style.transform = `scale(${1 - .25 * press})`;
}
function cursorTo(t, a, b, from, to, clickAt) {
  const cur = $('cursor'), ring = $('ring');
  if (t < a || t > b) { cur.style.display = 'none'; ring.style.display = 'none'; return; }
  const m = eio(lin(t, a, a + (clickAt - a) * .85));
  cur.style.display = 'block';
  cur.style.left = mix(from[0], to[0], m) + 'px'; cur.style.top = mix(from[1], to[1], m) + 'px';
  cur.style.opacity = lin(t, a, a + .2) * (1 - lin(t, b - .25, b));
  cur.style.transform = `scale(${t > clickAt - .05 && t < clickAt + .12 ? .86 : 1})`;
  const rp = lin(t, clickAt, clickAt + .45);
  ring.style.display = rp > 0 && rp < 1 ? 'block' : 'none';
  ring.style.left = to[0] + 'px'; ring.style.top = to[1] + 'px';
  ring.style.transform = `scale(${.4 + 1.2 * eo(rp)})`; ring.style.opacity = 1 - rp;
}
async function whenReady(render) {
  await Promise.all(['800 120px Inter', '700 60px Inter', '600 30px Inter', '400 24px Inter']
    .map(f => document.fonts.load(f, 'Sollos 7:02 AM')));
  await document.fonts.ready;
  await Promise.all([...document.images].map(i => i.decode().catch(() => {})));
  render(0);
  return true;
}
const SMS_ICON = '<svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 3C6.9 3 3 6.4 3 10.6c0 2.4 1.3 4.5 3.3 5.9L5.6 20l3.9-2.1c.8.2 1.6.3 2.5.3 5.1 0 9-3.4 9-7.6S17.1 3 12 3z" fill="#fff"/></svg>';
