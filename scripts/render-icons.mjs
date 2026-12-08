// Renders the flask mark (assets/icon/flask-mark.svg) to every PNG the
// website, the Android app and the Play Store listing need.
//   node scripts/render-icons.mjs            → assets/logo.png + play-store/icon-512.png
//   node scripts/render-icons.mjs --android  → also android/app/src/main/res mipmaps
import { chromium } from 'playwright';
import { readFileSync, mkdirSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = readFileSync(join(root, 'assets/icon/flask-mark.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');

// shape: 'square' (full bleed) | 'rounded' (squircle-ish) | 'circle'
// scale: size of the 108-unit art relative to the canvas (adaptive icons are
// cropped to the central ~72 units, so legacy icons zoom in by 108/72).
function page(size, shape, zoom) {
  const radius = shape === 'circle' ? '50%' : shape === 'rounded' ? '22%' : '0';
  const view = 108 / zoom, off = (108 - view) / 2;
  return `<!doctype html><html><body style="margin:0;background:transparent">
    <div style="width:${size}px;height:${size}px;border-radius:${radius};overflow:hidden">
      <svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="${off} ${off} ${view} ${view}">${inner}</svg>
    </div></body></html>`;
}

const jobs = [
  { out: 'assets/logo.png', size: 512, shape: 'rounded', zoom: 108 / 80 },
  { out: 'play-store/icon-512.png', size: 512, shape: 'square', zoom: 108 / 80 }
];

if (process.argv.includes('--android')) {
  const res = join('android/app/src/main/res');
  const dens = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
  for (const [d, px] of Object.entries(dens)) {
    jobs.push({ out: `${res}/mipmap-${d}/ic_launcher.png`, size: px, shape: 'rounded', zoom: 108 / 72 });
    jobs.push({ out: `${res}/mipmap-${d}/ic_launcher_round.png`, size: px, shape: 'circle', zoom: 108 / 72 });
  }
}

const browser = await chromium.launch();
const ctx = await browser.newContext({ deviceScaleFactor: 1 });
const p = await ctx.newPage();
for (const j of jobs) {
  const out = join(root, j.out);
  if (!existsSync(dirname(out))) mkdirSync(dirname(out), { recursive: true });
  await p.setViewportSize({ width: j.size, height: j.size });
  await p.setContent(page(j.size, j.shape, j.zoom));
  await p.locator('div').first().screenshot({ path: out, omitBackground: true });
  console.log('wrote', j.out, `${j.size}px`);
}
await browser.close();
