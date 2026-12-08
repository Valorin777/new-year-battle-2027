import { createServer } from 'node:http';
import { readFile, mkdir, writeFile } from 'node:fs/promises';
import { resolve, extname, sep } from 'node:path';
import assert from 'node:assert/strict';
import { chromium, webkit } from '@playwright/test';

const root = resolve('dist');
const prefix = '/new-year-battle-2027/';
const mime = { '.html':'text/html', '.js':'text/javascript', '.css':'text/css', '.svg':'image/svg+xml', '.woff2':'font/woff2' };
const server = createServer(async (req, res) => {
  try {
    const pathname = new URL(req.url, 'http://localhost').pathname;
    if (!pathname.startsWith(prefix)) { res.writeHead(404).end(); return; }
    const path = resolve(root, decodeURIComponent(pathname.slice(prefix.length)) || 'index.html');
    if (!path.startsWith(root + sep)) { res.writeHead(403).end(); return; }
    const bytes = await readFile(path); res.writeHead(200, { 'Content-Type': mime[extname(path)] || 'application/octet-stream' }); res.end(bytes);
  } catch { res.writeHead(404).end(); }
});
await new Promise(r => server.listen(0, '127.0.0.1', r));
const url = `http://127.0.0.1:${server.address().port}${prefix}`;
const report = { date: new Date().toISOString(), scope: 'Production static subpath, offline shell, Chromium/WebKit, controlled headless timing', browsers: [] };
await mkdir('docs/verification', { recursive: true });
try {
  for (const [name, type] of [['chromium', chromium], ['webkit', webkit]]) {
    console.log(`Checking static production in ${name}`);
    const browser = await type.launch(); const errors = [];
    try {
      const context = await browser.newContext({ viewport: name === 'webkit' ? { width: 393, height: 852 } : { width: 1920, height: 1080 }, reducedMotion: 'no-preference', ...(name === 'webkit' ? { isMobile: true, hasTouch: true } : {}) });
      const page = await context.newPage(); page.on('pageerror', e => errors.push(e.message));
      page.on('response', response => { if (response.status() >= 400) errors.push(`HTTP ${response.status()}: ${new URL(response.url()).pathname}`); });
      await page.goto(url); await page.locator('.show-home').waitFor(); await page.evaluate(() => document.fonts.ready);
      assert(await page.evaluate(() => [...document.fonts].filter(font => font.status === 'loaded').length >= 2), `${name}: local fonts must load`);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.screenshot({ path: `docs/verification/home-${name}.png`, fullPage: true });
      if (name === 'chromium') await page.keyboard.press('Tab');
      else await page.locator('.app-skip').focus();
      await page.keyboard.press('Enter');
      assert.equal(await page.evaluate(() => location.hash), '');
      assert.equal(await page.evaluate(() => document.activeElement?.id), 'app-screen', `${name}: skip link must focus content`);
      await page.getByRole('button', { name: 'Попробовать репетицию', exact: true }).click();
      await page.locator('.production-shell').waitFor();
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.reload(); await page.locator('.production-shell').waitFor();
      const offline = name === 'chromium';
      if (offline) {
        await page.evaluate(async () => { await navigator.serviceWorker.ready; if (!navigator.serviceWorker.controller) await new Promise(r => navigator.serviceWorker.addEventListener('controllerchange', r, { once: true })); });
        await context.setOffline(true); await page.reload(); await page.locator('.production-shell').waitFor();
      }
      await page.getByRole('button', { name: 'Показать симулятор', exact: true }).click();
      await page.getByRole('button', { name: 'Прогнать всё шоу', exact: true }).click();
      await page.getByText('Итоги шоу', { exact: true }).first().waitFor();
      await page.goto(url + '#/results'); await page.locator('.show-results').waitFor();
      const download = page.waitForEvent('download'); await page.getByRole('button', { name: /PNG|карточк/ }).first().click();
      assert.match((await download).suggestedFilename(), /\.png$/);
      assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false);
      await page.goto(url + '#/tv?token=rehearsal:tv'); await page.locator('.tv-stage').waitFor();
      await page.getByRole('button', { name: 'Включить звук', exact: true }).click();
      await page.locator('.tv-audio-gate').waitFor({ state: 'hidden' });
      const measuredPhase = await page.locator('.tv-stage').getAttribute('data-phase');
      const frames = await page.evaluate(async () => {
        const gaps = []; let previous; const start = performance.now();
        await new Promise(resolve => { const tick = now => { if (previous !== undefined) gaps.push(now - previous); previous = now; if (now - start < 3000) requestAnimationFrame(tick); else resolve(); }; requestAnimationFrame(tick); });
        const sorted = [...gaps].sort((a,b) => a-b);
        return { frames: gaps.length, medianMs: sorted[Math.floor(sorted.length*.5)], p95Ms: sorted[Math.floor(sorted.length*.95)], maxMs: Math.max(...gaps), gapsOver34ms: gaps.filter(n => n > 34).length };
      });
      await page.emulateMedia({ reducedMotion: 'reduce' });
      const runningAnimations = await page.evaluate(() => document.getAnimations().filter(a => a.playState === 'running').length);
      assert.equal(runningAnimations, 0);
      await page.screenshot({ path: `docs/verification/static-${name}.png`, fullPage: true });
      const podiumFixture = async phase => {
        await page.evaluate(async phase => {
          const database = await new Promise((resolve, reject) => { const r = indexedDB.open('polar-signal-rehearsal-v1', 1); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
          await new Promise((resolve, reject) => {
            const tx = database.transaction('data', 'readwrite'); const store = tx.objectStore('data'); const request = store.get('game');
            request.onsuccess = () => { const saved = request.result; saved.state.teams.forEach((team, i) => { team.score = i ? 50 : 100; }); saved.state.winnerIds = [saved.state.teams[0].id]; saved.state.phase = phase; saved.state.deadline = null; saved.state.audioCueId = null; saved.state.revision++; store.put(saved, 'game'); };
            tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
          });
          database.close();
        }, phase);
        await page.goto(url + '#/tv?token=rehearsal:tv&preview=1'); await page.reload();
      };
      await podiumFixture('podium-third');
      await page.getByRole('heading', { name: 'Двойное серебро!', exact: true }).waitFor();
      assert.equal(await page.locator('.tv-podium-rank').innerText(), '=');
      await podiumFixture('podium-second');
      await page.getByRole('heading', { name: 'Мандарины и После полуночи', exact: true }).waitFor();
      assert.deepEqual(errors, []);
      report.browsers.push({ name, subpath: true, reload: true, fullRehearsal: true, png: true, audioUnlocked: true, offline, overflow: false, reducedMotionRunningAnimations: runningAnimations, frameTiming: { phase: measuredPhase, ...frames }, pageErrors: errors });
      await context.close();
    } finally { await browser.close(); }
  }
  await writeFile('docs/verification/production-smoke.json', JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally { await new Promise(r => server.close(r)); }
