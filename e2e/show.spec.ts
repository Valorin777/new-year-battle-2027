import { test, expect, request as createRequest, type APIRequestContext, type BrowserContext, type Page } from '@playwright/test';
import { randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { GameView, Scenario } from '../shared/model';

const BASE = 'http://127.0.0.1:4267';
let api: APIRequestContext; let adminToken = '';
const headers = () => ({ Authorization: `Bearer ${adminToken}` });
async function view(): Promise<GameView> { return await (await api.get('/api/view', { headers: headers() })).json(); }
function audio() {
  const rate = 16000, length = rate * 24, buffer = Buffer.alloc(44 + length * 2);
  buffer.write('RIFF', 0); buffer.writeUInt32LE(buffer.length - 8, 4); buffer.write('WAVEfmt ', 8); buffer.writeUInt32LE(16, 16); buffer.writeUInt16LE(1, 20); buffer.writeUInt16LE(1, 22); buffer.writeUInt32LE(rate, 24); buffer.writeUInt32LE(rate * 2, 28); buffer.writeUInt16LE(2, 32); buffer.writeUInt16LE(16, 34); buffer.write('data', 36); buffer.writeUInt32LE(length * 2, 40);
  for (let i = 0; i < length; i++) buffer.writeInt16LE(Math.round(Math.sin(i / rate * 2 * Math.PI * 440) * 6500), 44 + i * 2);
  return buffer;
}
async function command(command: unknown) {
  const response = await api.post('/api/command', { headers: headers(), data: { id: randomUUID(), command } });
  const result = await response.json(); expect(result.ok, result.error).toBe(true); return result;
}
async function login(page: Page, role: 'host' | 'admin', name: string) {
  await page.goto('/'); await page.getByRole('button', { name: 'Организаторам', exact: true }).click();
  await page.getByRole('button', { name: role === 'admin' ? 'Администратор' : 'Ведущий', exact: true }).click();
  await page.getByLabel('Ваше имя', { exact: true }).fill(name);
  await page.getByLabel('Код доступа', { exact: true }).fill(role === 'admin' ? 'e2e-admin' : 'e2e-host');
  await page.getByRole('button', { name: 'Войти в пульт', exact: true }).click();
  await expect(page.locator('.production-shell')).toBeVisible();
}
async function next(page: Page) { const previous = (await view()).phase; await expect(page.locator('.production-next-button')).toBeEnabled(); await page.locator('.production-next-button').click(); await expect.poll(async () => (await view()).phase).not.toBe(previous); }

test.beforeAll(async () => {
  api = await createRequest.newContext({ baseURL: BASE });
  adminToken = (await (await api.post('/api/login', { data: { role: 'admin', password: 'e2e-admin', name: 'Технический прогон' } })).json()).token;
  await command({ type: 'reset' });
  const media = await (await api.post('/api/admin/media', { headers: headers(), multipart: { file: { name: 'original-technical-signal.wav', mimeType: 'audio/wav', buffer: audio() } } })).json();
  expect(media.id).toBeTruthy();
  expect((await api.patch(`/api/admin/media/${media.id}`, { headers: headers(), data: { duration: 24, peaks: Array.from({ length: 256 }, () => .1984), valid: true } })).ok()).toBe(true);
  const scenario: Scenario = structuredClone(rehearsalScenario); scenario.title = 'Ёлки, это баттл! — технический прогон'; scenario.settings.countdownSeconds = 1; scenario.settings.autopilot = false; scenario.settings.golden = true;
  for (const q of [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers]) if (q.kind !== 'quote') q.mediaId = media.id;
  const kinds = ['speed','speed','sound','cartoon','game','instrumental','voice','song'] as const;
  scenario.rounds[4].questions.forEach((q,i) => { q.kind = kinds[i]; q.playbackRate = i === 0 ? 1.35 : i === 1 ? .75 : 1; });
  expect((await api.put('/api/admin/scenario', { headers: headers(), data: { scenario } })).ok()).toBe(true);
  await mkdir('docs/verification', { recursive: true });
});
test.afterAll(async () => { await api.dispose(); });

test('complete live browser show: three phones, TV, two hosts, actual Web Audio and 36 tasks', async ({ browser }) => {
  const contexts: BrowserContext[] = []; const errors: string[] = [];
  const make = async (mobile = false) => {
    const c = await browser.newContext({ viewport: mobile ? { width: 393, height: 852 } : { width: 1440, height: 1000 }, isMobile: mobile, hasTouch: mobile, reducedMotion: 'reduce' }); contexts.push(c);
    const p = await c.newPage(); p.on('pageerror', e => errors.push(e.message)); return p;
  };
  try {
    const host = await make(), host2 = await make(); await login(host, 'host', 'Ведущий один'); await login(host2, 'host', 'Елисей');
    const phones: Page[] = [];
    for (let i = 0; i < 3; i++) {
      const phone = await make(true); phones.push(phone); await phone.goto('/#/join?code=202727');
      await expect(phone.locator('.show-team-choice')).toHaveCount(3);
      await phone.getByLabel('Как вас зовут?', { exact: true }).fill(`Капитан ${i + 1}`);
      await phone.locator('.show-team-choice').nth(i).click();
      await phone.getByRole('button', { name: 'Войти в команду', exact: true }).click();
      await expect(phone.getByRole('button', { name: 'Команда готова', exact: true })).toBeVisible();
      await phone.getByRole('button', { name: 'Команда готова', exact: true }).click();
      await expect(phone.getByRole('button', { name: 'Мы готовы · изменить', exact: true })).toBeVisible();
    }
    const savedHost = await host.evaluate(() => localStorage.getItem('nyb2027.session.v1'));
    await host.getByRole('button', { name: 'Подключить ТВ и предпросмотр', exact: true }).click();
    const popup = host.waitForEvent('popup');
    await host.getByRole('link', { name: 'Открыть ТВ отдельно', exact: true }).click();
    const tv = await popup; tv.on('pageerror', e => errors.push(e.message));
    await tv.setViewportSize({ width: 1920, height: 1080 });
    await tv.getByRole('button', { name: 'Включить звук', exact: true }).click();
    await expect(tv.locator('.tv-audio-gate')).toHaveCount(0);
    expect(await host.evaluate(() => localStorage.getItem('nyb2027.session.v1'))).toBe(savedHost);
    await host.reload(); await expect(host.locator('.production-shell')).toBeVisible();
    expect(await host.evaluate(() => JSON.parse(localStorage.getItem('nyb2027.session.v1') || '{}').actor.role)).toBe('host');
    await tv.screenshot({ path: 'docs/verification/tv-intro.png' });
    let completed = 0, wrongTested = false, reloaded = false, textWaited = false, duplicateChecked = false, steps = 0;
    const rounds = new Set<string>();
    while ((await view()).phase !== 'results' && steps++ < 280) {
      const s = await view();
      if (s.phase === 'round-intro' && s.round && !rounds.has(s.round.id)) {
        rounds.add(s.round.id); await expect(tv.locator('.tv-stage')).toHaveAttribute('data-phase', s.phase);
        await tv.screenshot({ path: `docs/verification/round-${s.round.id}-rules.png` });
      }
      if (s.phase === 'question-ready') {
        if (s.question?.kind !== 'quote') await expect.poll(async () => (await view()).audioReady).toBe(true);
        if (!duplicateChecked) {
          const secondTV = await host.context().newPage();
          secondTV.on('pageerror', e => errors.push(e.message));
          await secondTV.addInitScript(() => {
            const starts: number[] = []; Object.assign(window, { __testMusicStarts: starts });
            const original = AudioContext.prototype.createBufferSource;
            AudioContext.prototype.createBufferSource = function() {
              const source = original.call(this); const start = source.start.bind(source);
              source.start = (...args: [number?, number?, number?]) => { if (source.buffer && source.buffer.duration > .1) starts.push(source.buffer.duration); start(...args); };
              return source;
            };
          });
          await secondTV.goto('/#/tv'); await secondTV.getByRole('button', { name: 'Включить звук', exact: true }).click();
          await expect(secondTV.locator('.tv-audio-error')).toContainText('другой телевизор');
          await next(host); await expect.poll(async () => (await view()).phase).toBe('buzz-open');
          expect(await secondTV.evaluate(() => (window as unknown as { __testMusicStarts: number[] }).__testMusicStarts)).toEqual([]);
          await secondTV.close(); duplicateChecked = true; continue;
        }
        if (completed === 1) { const power = phones[0].getByRole('button', { name: /Двойной удар/ }); if (await power.isEnabled()) await power.click(); }
        await next(host);
      } else if (s.phase === 'playing') {
        await expect.poll(async () => (await view()).phase).toBe('buzz-open');
      } else if (s.phase === 'buzz-open') {
        if (s.question?.kind === 'quote' && !textWaited) {
          await tv.waitForTimeout(1200);
          expect((await view()).phase).toBe('buzz-open');
          await expect(tv.locator('.tv-audio-error')).toHaveCount(0);
          textWaited = true;
        }
        if (!reloaded && completed === 2) { await phones[0].reload(); await expect(phones[0].locator('.show-real-buzzer')).toBeEnabled(); reloaded = true; }
        const index = s.blockedTeamIds.includes('polar') ? 1 : 0;
        if (completed === 0 && !wrongTested) { await expect(phones[index].locator('.show-real-buzzer')).toBeEnabled(); await phones[index].screenshot({ path: 'docs/verification/phone-buzzer.png', fullPage: true }); }
        await expect(phones[index].locator('.show-real-buzzer')).toBeEnabled(); await phones[index].locator('.show-real-buzzer').click();
        await expect.poll(async () => (await view()).capturedTeamId).toBe(index === 0 ? 'polar' : 'citrus');
        await expect(phones[(index + 1) % 3].locator('.show-real-buzzer')).toBeDisabled();
      } else if (s.phase === 'answering') {
        if (!wrongTested) { await expect(host.getByRole('button', { name: /Отклонить/ })).toBeVisible(); await host.screenshot({ path: 'docs/verification/host-answering.png', fullPage: true }); await host.getByRole('button', { name: /Отклонить/ }).click(); wrongTested = true; await expect(phones[0].locator('.show-real-buzzer')).toBeDisabled(); }
        else { await host.getByRole('button', { name: /Принять ответ/ }).click(); await expect.poll(async () => (await view()).phase).toBe('correct'); completed++; }
      } else {
        if (s.phase === 'reveal' && completed === 1) { await expect(tv.locator('.tv-stage')).toHaveAttribute('data-phase', s.phase); await tv.screenshot({ path: 'docs/verification/tv-answer.png' }); }
        if (s.phase === 'round-results') { await expect(tv.locator('.tv-stage')).toHaveAttribute('data-phase', s.phase); await tv.screenshot({ path: `docs/verification/round-${s.round?.id}-results.png` }); }
        if (s.phase === 'winner') { await expect(tv.locator('.tv-stage')).toHaveAttribute('data-phase', s.phase); await tv.screenshot({ path: 'docs/verification/tv-winner.png' }); }
        await next(host);
      }
    }
    const result = await view(); expect(result.phase).toBe('results'); expect(completed).toBe(36); expect(rounds.size).toBe(5); expect(reloaded).toBe(true); expect(result.winnerIds).toEqual(['polar']);
    await expect(tv.locator('.tv-stage')).toHaveAttribute('data-phase', 'results');
    await host2.getByRole('link', { name: 'Пульт', exact: true }).click(); await expect(host2.locator('.production-shell')).toBeVisible();
    await phones[0].screenshot({ path: 'docs/verification/phone-finish.png', fullPage: true });
    await host.screenshot({ path: 'docs/verification/host-finish.png', fullPage: true });
    await tv.screenshot({ path: 'docs/verification/tv-results.png' });
    expect(textWaited).toBe(true); expect(duplicateChecked).toBe(true); await expect(tv.locator('.tv-audio-error')).toHaveCount(0);
    expect(errors).toEqual([]);
  } finally { for (const c of contexts) await c.close(); }
});

test('static rehearsal completes independently and preserves saved real host access', async ({ page }) => {
  await login(page, 'admin', 'Организатор'); const liveSession = await page.evaluate(() => localStorage.getItem('nyb2027.session.v1'));
  await page.goto('/#/rehearsal');
  const expand = page.getByRole('button', { name: 'Показать симулятор', exact: true }); await expect(expand).toBeVisible(); await expand.click();
  await expect(page.getByRole('button', { name: 'Прогнать всё шоу', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Прогнать всё шоу', exact: true }).click();
  await expect(page.getByText('Итоги шоу', { exact: true }).first()).toBeVisible();
  expect(await page.evaluate(() => localStorage.getItem('nyb2027.session.v1'))).toBe(liveSession);
  await page.goto('/#/results'); await expect(page.locator('.show-results')).toBeVisible();
  const download = page.waitForEvent('download'); await page.getByRole('button', { name: /PNG|карточк/ }).first().click(); expect((await download).suggestedFilename()).toMatch(/\.png$/);
});
