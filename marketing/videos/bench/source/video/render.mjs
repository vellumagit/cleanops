// Renders a video page frame by frame with the system Chrome (same method as the Syna³ brag video).
//   node render.mjs <page.html> <duration-s> stills 0.5 3 5.8 ...   -> stills[-v]/<page>-t-<time>.png
//   node render.mjs <page.html> <duration-s> frames                 -> frames-<page>[-v]/f-00000.png ...
//   BRAG_VERTICAL=1 for the 1080x1920 layout.
import puppeteer from 'file:///C:/Users/Brian/Documents/BPMMEDIACODESKTOP/cleanops/node_modules/puppeteer-core/lib/esm/puppeteer/puppeteer-core.js';
import { mkdirSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const EDGE = 'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe';
const FPS = 30;
const [pageFile, durS, mode, ...rest] = process.argv.slice(2);
const DUR = +durS;
const V = process.env.BRAG_VERTICAL === '1';
const W = V ? 1080 : 1920, H = V ? 1920 : 1080, SUF = V ? '-v' : '';
const name = path.basename(pageFile, '.html');

const browser = await puppeteer.launch({
  executablePath: EDGE, headless: true,
  args: ['--force-color-profile=srgb', '--hide-scrollbars', '--allow-file-access-from-files', '--font-render-hinting=none'],
});
const page = await browser.newPage();
await page.setViewport({ width: W, height: H, deviceScaleFactor: 1 });
await page.goto(pathToFileURL(path.join(here, pageFile)).href + (V ? '?v=1' : ''), { waitUntil: 'networkidle0' });
await page.evaluate(() => window.ready);

async function shot(t, file) {
  await page.evaluate(tt => window.render(tt), t);
  await page.evaluate(() => new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r))));
  await page.screenshot({ path: file, type: 'png', omitBackground: false });
}

if (mode === 'stills') {
  const dir = path.join(here, 'stills' + SUF); mkdirSync(dir, { recursive: true });
  for (const s of rest) { const t = +s; await shot(t, path.join(dir, `${name}-t-${t.toFixed(2)}.png`)); }
} else {
  const dir = path.join(here, `frames-${name}${SUF}`); mkdirSync(dir, { recursive: true });
  const N = Math.round(FPS * DUR);
  for (let f = 0; f < N; f++) {
    await shot(f / FPS, path.join(dir, `f-${String(f).padStart(5, '0')}.png`));
    if (f % 90 === 0) console.log(`frame ${f}/${N}`);
  }
}
await browser.close();
