import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import { chromium, webkit } from '@playwright/test';

const root = resolve('dist');
const basePath = '/new-year-battle-2027/';
const types = { '.html': 'text/html', '.css': 'text/css', '.js': 'application/javascript', '.woff2': 'font/woff2', '.svg': 'image/svg+xml', '.txt': 'text/plain' };
const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url, 'http://localhost');
    if (!url.pathname.startsWith(basePath)) { res.writeHead(404).end(); return; }
    const relative = decodeURIComponent(url.pathname.slice(basePath.length)) || 'index.html';
    const file = resolve(root, relative);
    if (!file.startsWith(`${root}${sep}`)) { res.writeHead(403).end(); return; }
    const data = await readFile(file);
    res.writeHead(200, { 'Content-Type': types[extname(file)] || 'application/octet-stream' });
    res.end(data);
  } catch { res.writeHead(404).end(); }
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const url = `http://127.0.0.1:${server.address().port}${basePath}`;
const errors = [];
let assertions = 0;
const checks = [];
function check(value, description) { assert.ok(value, description); assertions++; }
function track(page) {
  page.on('pageerror', error => errors.push(error.message));
  page.on('response', response => { if (response.status() >= 400) errors.push(`${response.status()} ${response.url()}`); });
}
const browser = await chromium.launch();
await mkdir('docs/previews', { recursive: true });
let safari;
try {
  const page = await browser.newPage({ viewport: { width: 1600, height: 1000 }, reducedMotion: 'reduce' });
  track(page);
  await page.goto(url);
  await page.evaluate(() => document.fonts.ready);
  check(await page.title() === 'NEW YEAR BATTLE 2027 — выбор дизайна', 'Production gallery title');
  check(await page.locator('.direction.active').count() === 1, 'Only one selected direction');
  check(await page.locator('#motion').isDisabled(), 'OS reduced motion has truthful disabled toggle');
  await page.locator('#tab-chrome').focus();
  await page.keyboard.press('ArrowRight');
  check(await page.locator('#tab-gala').evaluate(el => el === document.activeElement), 'Keyboard tabs retain correct focus');
  checks.push('Клавиатурная навигация, единственный выбранный вариант, системное reduced motion');

  for (const design of ['chrome', 'gala', 'signal']) {
    await page.goto(`${url}?design=${design}&surface=tv&scene=intro`);
    const frame = page.frameLocator('#preview');
    await frame.locator('body').waitFor();
    await frame.locator(design === 'signal' ? '#tv-surface' : '.intro').waitFor({ state: 'visible' });
    await frame.locator('body').evaluate(() => document.fonts.ready);
    for (const scene of ['round', 'winner', 'intro']) {
      await page.locator(`[data-scene="${scene}"]`).click();
      await frame.locator(design === 'signal' ? `[data-scene="${scene}"]` : `.${scene}`).waitFor({ state: 'visible' });
      check(await frame.locator(design === 'signal' ? `[data-scene="${scene}"]` : `.${scene}`).isVisible(), `${design} ${scene} scene works`);
    }
    await page.locator('[data-surface="phone"]').click();
    await frame.locator(design === 'signal' ? '#phone-buzzer' : '#buzzer').waitFor({ state: 'visible' });
    check(await page.locator('.scene-tabs').isHidden(), 'TV scene controls hidden on phone');
    if (design === 'signal') {
      await frame.locator('#phone-buzzer').click();
      check(await frame.locator('#phone-buzzer').isDisabled(), 'Signal buzzer locks after capture');
      await frame.locator('#phone-reset').click();
      check(await frame.locator('#phone-buzzer').isEnabled(), 'Signal buzzer resets');
      await frame.locator('[data-power="double"]').click();
      check(await frame.locator('[data-power="double"]').isDisabled(), 'Signal ability shows used state');
    } else {
      await frame.locator('#buzzer').focus();
      await page.keyboard.press('Enter');
      check(await frame.locator('#buzzer.captured').count() === 1, `${design} buzzer capture`);
      check(await frame.locator('#buzzer').evaluate(el => el === document.activeElement), `${design} buzzer keeps keyboard focus`);
      await page.keyboard.press('Enter');
      check(await frame.locator('#buzzer.captured').count() === 0, `${design} buzzer resets`);
      await frame.locator('[data-ability="double"]').click();
      check(await frame.locator('[data-ability="double"]').getAttribute('aria-pressed') === 'true', `${design} ability selection`);
    }
    await page.locator('[data-surface="host"]').click();
    await frame.locator(design === 'signal' ? '#host-capture' : '#open-buzzers').waitFor({ state: 'visible' });
    if (design === 'signal') {
      await frame.locator('#host-capture').click();
      await frame.locator('#host-correct').click();
      check(await frame.locator('#host-polar-score').textContent() === '29', 'Signal example score updates once');
      check(await frame.locator('#host-correct').isDisabled(), 'Signal accepted answer cannot double-score');
      await frame.locator('#host-pause').click();
      check(await frame.locator('#host-play').isDisabled(), 'Signal pause blocks playback command');
    } else {
      await frame.locator('#open-buzzers').click();
      await frame.locator('#correct').click();
      check(await frame.locator('.host-team b').first().textContent() === '29', `${design} example score +5`);
      await frame.locator('#correct').click();
      check(await frame.locator('.host-team b').first().textContent() === '29', `${design} no duplicate score`);
      await frame.locator('#pause').click();
      check(await frame.locator('#play-sound').isDisabled(), `${design} pause blocks sound`);
      await frame.locator('#pause').click();
      await frame.locator('#next-hint').click();
      check(await frame.locator('[data-level="1"]').getAttribute('aria-pressed') === 'true', `${design} hint selection matches state`);
    }
    checks.push(`${design}: три TV-сцены, буззер/сброс, способность, пульт, однократное начисление и пауза`);
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(url);
  check(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'Gallery has no horizontal overflow at 390px');
  await page.locator('[data-surface="phone"]').click();
  await page.frameLocator('#preview').locator('#buzzer').waitFor();
  await page.frameLocator('#preview').locator('#buzzer').click();
  check(await page.frameLocator('#preview').locator('#buzzer').getAttribute('class').then(x => x.includes('captured')), 'Phone interaction works inside narrow gallery');
  checks.push('Галерея 390×844: отсутствие горизонтального переполнения, работающий телефон в iframe');

  const capture = await browser.newPage({ viewport: { width: 1920, height: 1080 }, reducedMotion: 'reduce' });
  track(capture);
  for (const design of ['chrome', 'gala', 'signal']) {
    for (const view of [{ surface: 'tv', scene: 'intro', key: 'tv' }, { surface: 'tv', scene: 'round', key: 'round' }, { surface: 'tv', scene: 'winner', key: 'winner' }, { surface: 'phone', scene: 'intro', key: 'phone' }, { surface: 'host', scene: 'intro', key: 'host' }]) {
      await capture.goto(`${url}concepts/${design}.html?surface=${view.surface}&scene=${view.scene}&motion=reduced`);
      await capture.evaluate(() => document.fonts.ready);
      if (design === 'signal') await capture.addStyleTag({ content: '.demo-tools{display:none!important}.tv-wrap{width:100%;}' });
      await capture.screenshot({ path: `docs/previews/${design}-${view.key}.png` });
      check(await capture.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${design} ${view.key} no horizontal overflow`);
    }
    await capture.setViewportSize({ width: 3840, height: 2160 });
    await capture.goto(`${url}concepts/${design}.html?scene=round&motion=reduced`);
    check(await capture.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${design} TV layout at 4K`);
    await capture.setViewportSize({ width: 1920, height: 1080 });
  }
  checks.push('15 скриншотов в 1920×1080; три TV-направления дополнительно открыты в 3840×2160');
  await page.setViewportSize({ width: 1600, height: 1000 });
  await page.goto(url);
  await page.frameLocator('#preview').locator('.intro').waitFor({ state: 'visible' });
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: 'docs/previews/gallery.png', fullPage: true });

  const motionPage = await browser.newPage({ viewport: { width: 1440, height: 900 }, reducedMotion: 'no-preference' });
  track(motionPage);
  await motionPage.goto(url);
  await motionPage.frameLocator('#preview').locator('.metal-year .front').waitFor();
  await motionPage.waitForFunction(() => {
    const doc = document.querySelector('#preview').contentDocument;
    return doc?.querySelector('.metal-year .front') && getComputedStyle(doc.querySelector('.metal-year .front')).animationName !== 'none';
  });
  await motionPage.locator('#motion').click();
  await motionPage.frameLocator('#preview').locator('body.reduced').waitFor();
  check(await motionPage.frameLocator('#preview').locator('.metal-year .front').evaluate(el => getComputedStyle(el).animationName === 'none'), 'Manual reduced motion stops animation');
  await motionPage.locator('#motion').click();
  await motionPage.frameLocator('#preview').locator('body:not(.reduced)').waitFor();
  check(await motionPage.frameLocator('#preview').locator('.metal-year .front').evaluate(el => getComputedStyle(el).animationName !== 'none'), 'Manual motion toggle enables animation when OS permits');
  checks.push('Настоящая CSS-анимация и ручная остановка/возобновление движения');

  safari = await webkit.launch();
  const iphone = await safari.newPage({ viewport: { width: 393, height: 852 }, deviceScaleFactor: 3, isMobile: true, hasTouch: true, reducedMotion: 'reduce' });
  track(iphone);
  for (const design of ['chrome', 'gala', 'signal']) {
    await iphone.goto(`${url}concepts/${design}.html?surface=phone&motion=reduced`);
    const button = iphone.locator(design === 'signal' ? '#phone-buzzer' : '#buzzer');
    await button.tap();
    check(await button.getAttribute('class').then(x => x.includes('captured')), `${design} WebKit touch buzzer`);
    check(await iphone.evaluate(() => document.documentElement.scrollWidth <= innerWidth), `${design} WebKit no horizontal overflow`);
  }
  checks.push('WebKit: 393×852, touch-буззер и отсутствие горизонтального переполнения во всех трёх концепциях');
  check(errors.length === 0, `No JS or HTTP errors: ${errors.join('; ')}`);
  await writeFile('docs/design-verification.json', JSON.stringify({ checkedAt: new Date().toISOString(), scope: 'Дизайн-примеры, не полная игра', assertions, checks, errors, browsers: ['Chromium', 'WebKit'], source: 'production dist at /new-year-battle-2027/' }, null, 2) + '\n');
  console.log(JSON.stringify({ result: 'passed', assertions, checks, errors }, null, 2));
} finally {
  await safari?.close();
  await browser.close();
  await new Promise(resolve => server.close(resolve));
}
