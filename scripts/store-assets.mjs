// Makes the Play Store graphics in play-store/ from the real app:
//   feature-graphic.png  1024x500
//   screenshots/01..06   1080x1920 phone screenshots (360x640 at 3x)
// Run after `npm run build` (it serves www/):  node scripts/store-assets.mjs
import { chromium } from 'playwright';
import { readFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from '../tests/server.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const outDir = join(root, 'play-store');
mkdirSync(join(outDir, 'screenshots'), { recursive: true });

const svg = readFileSync(join(root, 'assets/icon/flask-mark.svg'), 'utf8');
const inner = svg.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '');
const browser = await chromium.launch();
const { server, url } = await serve(join(root, 'www'));

// ---------- Feature graphic ----------
{
  const p = await browser.newPage({ viewport: { width: 1024, height: 500 } });
  const html = `<!doctype html><html><head><meta charset="utf-8"><link rel="stylesheet" href="css/fonts.css"><style>
    body{margin:0;width:1024px;height:500px;overflow:hidden;font-family:Inter,system-ui,sans-serif;
      background:radial-gradient(900px 500px at 85% 20%,#5AA9FF 0%,transparent 60%),linear-gradient(135deg,#0A84FF 0%,#0057B8 100%);color:#fff;
      display:flex;align-items:center;gap:56px;padding:0 80px;box-sizing:border-box;position:relative}
    .icon{width:220px;height:220px;border-radius:52px;overflow:hidden;flex:none;box-shadow:0 30px 60px rgba(0,30,80,.35),inset 0 0 0 2px rgba(255,255,255,.25)}
    h1{font-size:76px;font-weight:800;letter-spacing:-2px;margin:0 0 14px}
    p{font-size:30px;font-weight:500;margin:0;opacity:.92;line-height:1.3}
    .f{position:absolute;font-weight:700;opacity:.09;font-size:54px}
  </style></head><body>
    <span class="f" style="left:40px;top:20px">V = IR</span>
    <span class="f" style="right:60px;bottom:24px">T = 2π√(L/g)</span>
    <span class="f" style="right:40px;top:20px">n₁sinθ₁ = n₂sinθ₂</span>
    <div class="icon"><svg width="220" height="220" viewBox="14 14 80 80">${inner}</svg></div>
    <div><h1>Virtual Lab</h1><p>Practise 9 physics and chemistry<br>experiments on your phone.</p></div>
  </body></html>`;
  // Serve the page from the app's own folder so it can use the bundled Inter font.
  await p.route(url + '/__feature.html', r => r.fulfill({ body: html, contentType: 'text/html; charset=utf-8' }));
  await p.goto(url + '/__feature.html');
  await p.evaluate(() => document.fonts.ready);
  if (!(await p.evaluate(() => document.fonts.check('800 76px Inter')))) throw new Error('Inter did not load');
  await p.screenshot({ path: join(outDir, 'feature-graphic.png') });
  await p.close();
  console.log('wrote play-store/feature-graphic.png');
}

// ---------- Phone screenshots ----------
const ctx = await browser.newContext({ viewport: { width: 360, height: 640 }, deviceScaleFactor: 3, reducedMotion: 'reduce', isMobile: true, hasTouch: true });
const page = await ctx.newPage();
const errors = [];
page.on('pageerror', e => errors.push(e.message));
await page.route(u => !u.href.startsWith(url), r => { errors.push('external: ' + r.request().url()); r.abort(); });

const go = async (hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(700); };
const hideToasts = () => page.addStyleTag({ content: '.toast-region{display:none!important}' });
const setTheme = (t) => page.evaluate(t => { const s = JSON.parse(localStorage.getItem('vl.v1')); s.theme = t; localStorage.setItem('vl.v1', JSON.stringify(s)); }, t);
let n = 0;
const shot = async (name) => {
  n++; await page.waitForTimeout(500);
  // The header must sit at the very top; anything else means the page got nudged.
  const top = await page.evaluate(() => document.querySelector('#topbar').getBoundingClientRect().top);
  if (top !== 0) errors.push(`${name}: header is at ${top}px, not 0`); await page.screenshot({ path: join(outDir, 'screenshots', `${String(n).padStart(2, '0')}-${name}.png`) }); console.log('wrote screenshot', n, name); };

// Fresh start in light theme, name entered through the real name screen.
await page.goto(url + '/index.html');
await page.evaluate(() => localStorage.setItem('vl.v1', JSON.stringify({ __version: 2, theme: 'light' })));
await page.reload();
await page.waitForSelector('#welcome-form');
await page.fill('#on-name', 'Aarav');
await page.click('#start-btn');
await page.waitForURL(/#\/home$/);

// Do some real work so Progress has something to show.
async function doExperiment(id, steps) {
  await go('#/experiments/' + id);
  for (let i = 0; i < steps; i++) {
    await page.evaluate((f) => {
      const r = document.querySelector('#sim-controls input[type=range]');
      if (r) { const min = +r.min, max = +r.max; r.value = String(min + (max - min) * f); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); }
    }, 0.25 + i * 0.15);
    await page.click('#record-reading');
  }
}
for (const id of ['e_ohm', 'e_refraction', 'e_titration']) {
  await doExperiment(id, 3);
  await page.fill('#conclusion', 'The readings follow the theory closely and the graph is a straight line.');
  await page.click('#save-report');
  await page.waitForURL(/#\/progress$/);
}
const key = await page.evaluate(() => Object.fromEntries(VL.EXPERIMENTS.map(e => [e.id, e.quiz.map(q => q.correct)])));
for (const id of ['e_ohm', 'e_refraction', 'e_titration', 'e_lens']) {
  await go('#/quiz/' + id);
  for (let q = 0; q < key[id].length; q++) {
    const pick = (id === 'e_lens' && q === 1) ? (key[id][q] + 1) % 2 : key[id][q];
    await page.locator(`.quiz__opt[data-q="${q}"][data-o="${pick}"]`).click();
  }
  await page.click('#submit-quiz');
  await page.waitForURL(/#\/quizzes$/);
}
await hideToasts();

// 1. Home
await go('#/home'); await page.evaluate(() => scrollTo(0, 0));
await shot('home');
// 2. Experiments list
await go('#/experiments');
await page.locator('.exp-card3d').first().evaluate(el => scrollTo(0, el.getBoundingClientRect().top + scrollY - 70));
await shot('experiments');
// 3. Pendulum simulator, mid-experiment
await doExperiment('e_pendulum', 4);
// Scroll the window only (scrollIntoView would also nudge overflow:hidden wrappers).
const scrollToEl = (sel, gap) => page.locator(sel).first().evaluate((el, gap) => scrollTo(0, el.getBoundingClientRect().top + scrollY - gap), gap);
await scrollToEl('#sim-stage', 125);
await shot('simulator');
// 4. Observations + live graph
await scrollToEl('#sec-obs', 122);
await shot('observations');
// 5. Quiz in dark mode
await setTheme('dark'); await page.reload(); await hideToasts();
await go('#/quiz/e_pendulum');
for (let q = 0; q < 2; q++) await page.locator(`.quiz__opt[data-q="${q}"][data-o="${key.e_pendulum[q]}"]`).click();
await page.evaluate(() => scrollTo(0, 0));
await shot('quiz-dark');
// 6. Progress
await setTheme('light'); await page.reload(); await hideToasts();
await go('#/progress'); await page.evaluate(() => scrollTo(0, 0));
await shot('progress');

await browser.close();
server.close();
if (errors.length) { console.error('Problems:', errors); process.exit(1); }
