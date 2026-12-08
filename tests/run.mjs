// End-to-end test of the app build (www/) in Playwright's headless Chromium.
//   npm run build && npm test
// Checks, at 360×780 and 412×915: name screen, all 9 experiments, all quizzes,
// saving reports, Progress, Settings, deleting data, the old-data upgrade, plus:
// no JavaScript errors, no sideways scrolling, no requests to the internet.
// Screenshots go to tests/screenshots/ (not committed).
import { chromium } from 'playwright';
import { mkdirSync, rmSync, existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { serve } from './server.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const wwwDir = join(root, 'www');
const shots = join(here, 'screenshots');
if (!existsSync(join(wwwDir, 'index.html'))) { console.error('Run "npm run build" first.'); process.exit(1); }
rmSync(shots, { recursive: true, force: true });
mkdirSync(shots, { recursive: true });

const VIEWPORTS = [
  { name: '360x780', width: 360, height: 780, motion: 'no-preference' },
  { name: '412x915', width: 412, height: 915, motion: 'reduce', theme: 'light' }
];
const EXPERIMENTS = ['e_pendulum', 'e_ohm', 'e_titration', 'e_projectile', 'e_magnetic', 'e_lens', 'e_ph', 'e_refraction', 'e_flame'];

let failures = 0, passes = 0;
const log = (ok, msg) => { ok ? passes++ : failures++; console.log(`${ok ? '  ✔' : '  ✖'} ${msg}`); };
const check = (cond, msg) => log(!!cond, msg);

const { server, url: origin } = await serve(wwwDir);
const browser = await chromium.launch();

async function newPage(vp, problems) {
  const ctx = await browser.newContext({
    viewport: { width: vp.width, height: vp.height }, deviceScaleFactor: 2,
    isMobile: true, hasTouch: true, reducedMotion: vp.motion, serviceWorkers: 'block'
  });
  // Anything that is not our own local server counts as an external request and is blocked.
  await ctx.route('**/*', route => {
    const u = route.request().url();
    if (u.startsWith(origin) || u.startsWith('data:') || u.startsWith('blob:')) return route.continue();
    problems.external.push(u);
    return route.abort();
  });
  const page = await ctx.newPage();
  page.on('pageerror', e => problems.errors.push(e.message));
  page.on('console', m => { if (m.type() === 'error') problems.errors.push('console.error: ' + m.text()); });
  return { ctx, page };
}

async function noSideScroll(page, label, problems) {
  const over = await page.evaluate(() => {
    const w = window.innerWidth;
    return Math.max(document.documentElement.scrollWidth, document.body.scrollWidth) - w;
  });
  if (over > 1) problems.sideways.push(`${label} (+${over}px)`);
}

// Scroll down and up so scroll-reveal animations have run before a screenshot.
async function revealAll(page) {
  await page.evaluate(async () => {
    const step = Math.max(200, window.innerHeight * 0.6);
    for (let y = 0; y <= document.documentElement.scrollHeight; y += step) { window.scrollTo(0, y); await new Promise(r => setTimeout(r, 60)); }
    window.scrollTo(0, 0);
  });
  await page.waitForTimeout(700);
}

async function shot(page, vp, name, fullPage = true) {
  await revealAll(page);
  await page.screenshot({ path: join(shots, `${vp.name}-${name}.png`), fullPage });
}

const store = (page) => page.evaluate(() => JSON.parse(localStorage.getItem('vl.v1') || '{}'));
const go = async (page, hash) => { await page.evaluate(h => { location.hash = h; }, hash); await page.waitForTimeout(450); };

for (const vp of VIEWPORTS) {
  console.log(`\n=== ${vp.name} (motion: ${vp.motion}) ===`);
  const problems = { errors: [], external: [], sideways: [] };
  const { ctx, page } = await newPage(vp, problems);

  // ---------- Name screen ----------
  await page.goto(origin + '/index.html');
  if (vp.theme) {   // start this run in a fixed theme so both themes get screenshots
    await page.evaluate(t => localStorage.setItem('vl.v1', JSON.stringify({ __version: 2, theme: t })), vp.theme);
    await page.reload();
  }
  await page.waitForSelector('#welcome-form');
  check(page.url().endsWith('#/welcome'), 'fresh start opens the name screen');
  check(await page.locator('text=What\'s your name?').isVisible(), 'asks "What\'s your name?"');
  check(await page.locator('input[type=email], input[type=password]').count() === 0, 'no email or password fields');
  await noSideScroll(page, 'welcome', problems);
  await shot(page, vp, '01-welcome', false);
  await page.click('#start-btn');
  check(await page.locator('#on-name-err').isVisible(), 'empty name shows an error');
  await page.fill('#on-name', '  Aarav   Sharma ');
  await page.click('#start-btn');
  await page.waitForURL(/#\/home$/);
  await page.waitForTimeout(vp.motion === 'reduce' ? 300 : 2600);
  check((await store(page)).profile?.name === 'Aarav Sharma', 'name saved (spaces tidied)');
  check((await page.locator('.hero-name').innerText()).includes('Aarav Sharma'), 'home greets by name');
  check(await page.locator('#tabbar .tabbar__item').count() === 5, 'bottom bar has 5 tabs incl. Settings');
  await noSideScroll(page, 'home', problems);
  await shot(page, vp, '02-home', false);

  // ---------- Experiments list ----------
  await go(page, '#/experiments');
  await page.waitForSelector('.exp-card3d');
  check(await page.locator('.exp-card3d').count() === 9, 'experiments list shows all 9');
  await noSideScroll(page, 'experiments', problems);
  await shot(page, vp, '03-experiments');

  // ---------- All 9 experiments ----------
  for (const [i, id] of EXPERIMENTS.entries()) {
    await go(page, '#/experiments/' + id);
    await page.waitForSelector('#sim-stage svg', { timeout: 5000 }).catch(() => {});
    const hasSim = await page.locator('#sim-stage svg').count() > 0;
    const save = page.locator('#save-report');
    const disabledAtStart = await save.isDisabled();
    // Try to force-save an empty report: remove "disabled" and click.
    await page.evaluate(() => { const b = document.querySelector('#save-report'); b.disabled = false; b.click(); });
    await page.waitForTimeout(150);
    const afterForced = (await store(page)).reports?.filter(r => r.experimentId === id).length || 0;

    // Two readings, moving the first slider between them.
    await page.click('#record-reading');
    await page.evaluate(() => {
      const r = document.querySelector('#sim-controls input[type=range]');
      if (r) { r.value = String((Number(r.min) + Number(r.max)) / 2 + Number(r.step || 0)); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); }
    });
    await page.click('#record-reading');
    const rows = await page.locator('#obs-body tr').count();
    const points = await page.locator('#plot circle.point').count();
    check(hasSim && rows === 2 && points >= 1 && disabledAtStart && afterForced === 0,
      `${id}: simulator ok, 2 readings, graph drawn, empty report can't be saved`);
    if (i === 0) {
      await noSideScroll(page, 'experiment page', problems);
      await shot(page, vp, '04-experiment-' + id);
      // Edit-reading dialog opens and Escape closes it.
      await page.locator('[data-act="edit"]').first().click();
      const opened = await page.locator('.modal.open').count() === 1;
      await page.keyboard.press('Escape');
      check(opened && await page.locator('.modal.open').count() === 0, 'edit-reading dialog opens and closes');
    }

    await page.fill('#conclusion', 'The readings follow the theory closely and the graph is a straight line.');
    await page.waitForTimeout(100);
    check(!(await save.isDisabled()), `${id}: Save report enabled after readings + conclusion`);
    check((await save.innerText()).includes('Save report'), `${id}: button says "Save report"`);
    await save.click();
    await page.waitForURL(/#\/progress$/, { timeout: 4000 }).catch(() => {});
    const s = await store(page);
    check(s.reports?.filter(r => r.experimentId === id).length === 1 && !s.drafts?.[id], `${id}: report saved, draft cleared`);
  }

  // ---------- Quizzes ----------
  await go(page, '#/quizzes');
  const quizCount = await page.locator('a[href^="#/quiz/"]').count();
  check(quizCount === 9, `quizzes list shows 9 quizzes (found ${quizCount})`);
  await shot(page, vp, '05-quizzes');
  const answerKey = await page.evaluate(() => Object.fromEntries(VL.EXPERIMENTS.map(e => [e.id, e.quiz.map(q => q.correct)])));
  for (const [i, id] of EXPERIMENTS.entries()) {
    await go(page, '#/quiz/' + id);
    await page.waitForSelector('.quiz__q');
    const key = answerKey[id];
    for (let q = 0; q < key.length; q++) {
      // Get the first question wrong in the second quiz, everything else right.
      const pick = (i === 1 && q === 0) ? (key[q] + 1) % 2 : key[q];
      await page.locator(`.quiz__opt[data-q="${q}"][data-o="${pick}"]`).click();
    }
    if (i === 0) { await noSideScroll(page, 'quiz', problems); await shot(page, vp, '06-quiz-answered', false); }
    await page.click('#submit-quiz');
    await page.waitForURL(/#\/quizzes$/, { timeout: 4000 }).catch(() => {});
    const r = (await store(page)).quizResults?.[id];
    const expect = i === 1 ? key.length - 1 : key.length;
    check(r && r.score === expect && r.total === key.length, `${id}: quiz scored ${r?.score}/${r?.total}`);
  }
  // Retake starts fresh.
  await go(page, '#/quiz/e_pendulum');
  check(await page.locator('.quiz__opt[disabled]').count() === 0, 'retaking a quiz starts with no answers locked');
  const s1 = await store(page);
  check((s1.reports || []).length === 9, 'quizzes never create reports');

  // ---------- Progress ----------
  await go(page, '#/progress');
  await page.waitForTimeout(1100);
  const progressText = await page.locator('#view').innerText();
  check(progressText.includes('100%') && progressText.includes('9 of 9 done'), 'progress: 9 of 9 experiments completed');
  check(!/teacher|graded|review|submit|grade/i.test(progressText), 'progress: no teacher/grading/submit wording');
  check(!/print/i.test(progressText), 'progress: no Print report');
  check(await page.locator('.badge:not(.locked)').count() >= 3, 'progress: First / Five reports / Perfect quiz badges unlocked');
  await noSideScroll(page, 'progress', problems);
  await shot(page, vp, '07-progress');
  await page.locator('[data-view-report]').first().click();
  const reportOpen = await page.locator('.modal.open .obs-table tbody tr').count();
  await page.screenshot({ path: join(shots, `${vp.name}-08-report-dialog.png`) });
  await page.locator('.modal.open [data-close]').last().click();
  check(reportOpen === 2 && await page.locator('.modal.open').count() === 0, 'saved report opens read-only and closes');

  // ---------- Settings ----------
  await go(page, '#/settings');
  await page.waitForSelector('#set-name');
  check(await page.locator('#app-version').innerText() === '1.0.0', 'settings: shows app version 1.0.0');
  const privacy = await page.locator('#privacy-link').getAttribute('href');
  check(/^https:\/\//.test(privacy), 'settings: privacy policy link present');
  await page.fill('#set-name', 'Riya');
  await page.click('#name-form button[type=submit]');
  await page.waitForTimeout(200);
  check((await store(page)).profile?.name === 'Riya', 'settings: name changed');
  await page.locator('.segmented__btn[data-mode="dark"]').click();
  await page.waitForTimeout(700);
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'dark' && (await store(page)).theme === 'dark', 'settings: dark theme');
  await noSideScroll(page, 'settings', problems);
  await shot(page, vp, '09-settings-dark', false);
  for (const h of ['#/home', '#/experiments', '#/experiments/e_lens', '#/progress']) {
    await go(page, h); await page.waitForTimeout(500);
    await noSideScroll(page, 'dark ' + h, problems);
    await shot(page, vp, '10-dark-' + h.replace(/[#/]+/g, '-').replace(/^-/, ''), h !== '#/home');
  }
  await go(page, '#/settings');
  await page.locator('.segmented__btn[data-mode="light"]').click();
  await page.waitForTimeout(700);
  check(await page.evaluate(() => document.documentElement.dataset.theme) === 'light', 'settings: light theme');
  await page.locator('.segmented__btn[data-mode="auto"]').click();
  check((await store(page)).theme === 'auto', 'settings: auto theme');

  // ---------- Old addresses ----------
  for (const h of ['#/admin', '#/admin/submissions']) {
    await go(page, h);
    check((await page.locator('#view').innerText()).includes("That page isn't here"), `${h} no longer exists`);
  }
  await go(page, '#/signin');
  check(page.url().endsWith('#/home'), '#/signin now leads home');

  // ---------- Delete all data ----------
  await go(page, '#/settings');
  await page.click('#delete-all');
  check(await page.locator('.modal.open #confirm-delete').isVisible(), 'delete: asks for confirmation in the app');
  await page.screenshot({ path: join(shots, `${vp.name}-11-delete-confirm.png`) });
  await page.locator('.modal.open [data-close]').last().click();
  check(((await store(page)).reports || []).length === 9, 'delete: Cancel keeps everything');
  await page.click('#delete-all');
  await page.click('#confirm-delete');
  await page.waitForURL(/#\/welcome$/, { timeout: 4000 }).catch(() => {});
  const after = await store(page);
  check(JSON.stringify(after) === '{"__version":2}' && page.url().endsWith('#/welcome'), 'delete: everything removed, back to the name screen');
  check(await page.evaluate(() => sessionStorage.length) === 0, 'delete: session storage cleared');

  // ---------- Upgrade from the old version ----------
  await page.evaluate(() => {
    localStorage.setItem('vl.v1', JSON.stringify({
      __version: 1, __seeded: true,
      users: [{ id: 'u_admin', role: 'admin', name: 'Dr. Meera Iyer', email: 'meera@lab.edu' },
              { id: 'u_x', role: 'student', name: 'Old User', email: 'old@x.com', passwordHash: 'abc123hash' }],
      session: { id: 'u_x', role: 'student', name: 'Old User', email: 'old@x.com' },
      submissions: [{ id: 's1', studentId: 'u_x', experimentId: 'e_ohm', experimentTitle: 'Ohm', submittedAt: 5, readings: [{ V: 1, R: 1, I: 1 }, { V: 2, R: 1, I: 2 }], answers: {}, quizScore: 0, quizTotal: 3, conclusion: 'Works as the theory says it should.', status: 'graded', score: 9, feedback: 'ok' }],
      drafts: {}, studentDays: { u_x: {} }, batches: [{ id: 'b' }]
    }));
  });
  await page.goto(origin + '/index.html');
  await page.waitForTimeout(600);
  const mig = await store(page);
  const migRaw = JSON.stringify(mig);
  check(mig.profile?.name === 'Old User' && mig.reports?.length === 1 && page.url().endsWith('#/home'), 'upgrade: old progress kept, goes straight home');
  check(!/@|abc123hash|Iyer|passwordHash|email|batches|users|session/.test(migRaw), 'upgrade: emails, password hashes and teacher data deleted');

  // ---------- Problems seen during this run ----------
  check(problems.errors.length === 0, `no JavaScript errors${problems.errors.length ? ': ' + problems.errors.slice(0, 5).join(' | ') : ''}`);
  check(problems.external.length === 0, `no external requests${problems.external.length ? ': ' + problems.external.slice(0, 5).join(', ') : ''}`);
  check(problems.sideways.length === 0, `no sideways scrolling${problems.sideways.length ? ': ' + problems.sideways.join(', ') : ''}`);
  await ctx.close();
}

// The website (repo root index.html, without the app runtime) must still work.
{
  console.log('\n=== website (index.html at repo root) ===');
  const site = await serve(root);
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 } });
  const page = await ctx.newPage();
  const errs = [], ext = [];
  page.on('pageerror', e => errs.push(e.message));
  page.on('console', m => { if (m.type() === 'error') errs.push(m.text()); });
  await ctx.route('**/*', r => { const u = r.request().url(); if (u.startsWith(site.url) || u.startsWith('data:')) return r.continue(); ext.push(u); return r.abort(); });
  await page.goto(site.url + '/index.html');
  await page.fill('#on-name', 'Web User');
  await page.click('#start-btn');
  await page.waitForURL(/#\/home$/);
  await go(page, '#/experiments/e_pendulum');
  await page.waitForSelector('#sim-stage svg');
  await page.screenshot({ path: join(shots, 'desktop-website-experiment.png') });
  check(await page.locator('#sidebar').isVisible(), 'website: desktop sidebar visible');
  check(errs.length === 0 && ext.length === 0, `website: no errors, no external requests ${errs.concat(ext).join(' | ')}`);
  await ctx.close(); site.server.close();
}

await browser.close();
server.close();
console.log(`\n${passes} passed, ${failures} failed. Screenshots: tests/screenshots/`);
process.exit(failures ? 1 : 0);
