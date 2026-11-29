// Draws source.html and saves it as the site's link preview picture.
//   node docs/link-preview/render.mjs [output.png]
// Needs Chrome (CHROME_PATH if it isn't found) and internet for the Inter font.
import puppeteer from "puppeteer-core";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const here = (p) => fileURLToPath(new URL(p, import.meta.url));
const chrome = [
  process.env.CHROME_PATH,
  "C:/Program Files/Google/Chrome/Application/chrome.exe",
  "C:/Program Files (x86)/Google/Chrome/Application/chrome.exe",
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
  "/usr/bin/google-chrome",
].find((p) => p && existsSync(p));
if (!chrome) throw new Error("Chrome not found: set CHROME_PATH");

const browser = await puppeteer.launch({ executablePath: chrome, args: ["--allow-file-access-from-files"] });
try {
  const page = await browser.newPage();
  await page.setViewport({ width: 1200, height: 630 });
  await page.goto(new URL("./source.html", import.meta.url).href, { waitUntil: "networkidle0" });
  // A missing font or screen must stop the render, not ship a wrong picture.
  const problems = await page.evaluate(async () => {
    await document.fonts.ready;
    const inter = [...document.fonts].some((f) => f.family === "Inter" && f.weight === "700" && f.status === "loaded");
    const broken = [...document.images].filter((i) => !i.naturalWidth).map((i) => i.src);
    return [...(inter ? [] : ["Inter bold did not load"]), ...broken.map((s) => `missing ${s}`)];
  });
  if (problems.length) throw new Error(problems.join("; "));
  const out = process.argv[2] ?? here("../../src/app/opengraph-image.png");
  await page.screenshot({ path: out, type: "png" });
  console.log("saved", out);
} finally {
  await browser.close();
}
