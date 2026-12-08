// Real TV/Socket.IO integration: npx tsx tests/tv-audio.check.ts
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import { resolve, join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { chromium } from '@playwright/test';
import { createServer } from 'vite';
import { createShowServer } from '../server/index';
import { recycle } from '../server/recycle';
import { rehearsalScenario } from '../engine/rehearsal-content';
import { viewFor } from '../engine/index';
import type { GameCommand, GameView } from '../shared/model';

await mkdir('.local/audio-verification', { recursive: true });
const directory = await mkdtemp(resolve('.local/audio-verification/tv-check-'));
const revealOnly = process.argv.includes('--reveal-only');
const scenario = structuredClone(rehearsalScenario);
scenario.settings.autopilot = false; scenario.settings.answerSeconds = 1;
scenario.rounds[0].questions[0].durations = [3, 5, 8, 12, 18];
scenario.rounds[0].questions[0].start = 2.125;
const show = createShowServer({ port: 0, dataDir: join(directory, 'server'), quiet: true, scenario, adminPassword: 'audio-check', tvPassword: 'audio-tv' });
const address = (await show.start(0, '127.0.0.1')).url;
const vite = await createServer({ cacheDir: join(directory, 'vite'), server: { host: '127.0.0.1', port: 0, hmr: false } });
await vite.listen(); const front = vite.httpServer!.address(); assert(front && typeof front !== 'string');
const browser = await chromium.launch({ headless: true }); const context = await browser.newContext();
const page = await context.newPage();
const report: { checks: { name: string; pass: boolean }[]; errors: string[]; visibility: string; result?: unknown; error?: string } = { checks: [], errors: [], visibility: 'Simulated document.hidden + visibilitychange: headless pages remain visible even after bringToFront. AudioContext/Socket.IO/TV effects are real.' };
page.on('pageerror', error => report.errors.push(error.message));
const post = async (path: string, value: unknown, token?: string) => {
  const response = await fetch(address + path, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(value) });
  const result = await response.json(); assert(response.ok && result.ok !== false, result.error); return result;
};
const admin = await post('/api/login', { role: 'admin', password: 'audio-check', name: 'Проверка аудио' });
const tv = await post('/api/login', { role: 'tv', password: 'audio-tv', name: 'Телевизор' });
const command = (command: GameCommand) => post('/api/command', { id: randomUUID(), command }, admin.token);
const view = async (): Promise<GameView> => (await fetch(address + '/api/view', { headers: { Authorization: `Bearer ${admin.token}` } })).json();
const check = (name: string, condition: unknown) => { report.checks.push({ name, pass: Boolean(condition) }); assert(condition, name); };
const wait = async (condition: () => Promise<boolean>, name: string) => { const end = Date.now() + 15000; while (Date.now() < end) { if (await condition()) return; await new Promise(resolve => setTimeout(resolve, 50)); } throw new Error('Timeout: ' + name); };

try {
  const rate = 16000, frames = rate * 40, wav = Buffer.alloc(44 + frames * 2);
  wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8); wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22); wav.writeUInt32LE(rate, 24); wav.writeUInt32LE(rate * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34); wav.write('data', 36); wav.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) wav.writeInt16LE(Math.round(Math.sin(i / rate * Math.PI * 2 * 997) * 6500), 44 + i * 2);
  const form = new FormData(); form.append('file', new Blob([wav], { type: 'audio/wav' }), 'original-audio-check.wav');
  const mediaResponse = await fetch(address + '/api/admin/media', { method: 'POST', headers: { Authorization: `Bearer ${admin.token}` }, body: form });
  assert(mediaResponse.ok); const media = await mediaResponse.json();
  assert((await fetch(address + '/api/admin/media/' + media.id, { method: 'PATCH', headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ duration: 40, peaks: Array(256).fill(.2), valid: true }) })).ok);
  scenario.rounds[0].questions[0].mediaId = media.id;
  assert((await fetch(address + '/api/admin/scenario', { method: 'PUT', headers: { Authorization: `Bearer ${admin.token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ scenario }) })).ok);
  await page.addInitScript('window.__name = (fn) => fn;');
  await page.addInitScript(() => {
    (window as any).__audioContexts = []; (window as any).__music = []; (window as any).__hiddenForAudioTest = false;
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => (window as any).__hiddenForAudioTest });
    const Native = AudioContext;
    const makeAnalyser = Native.prototype.createAnalyser;
    Native.prototype.createAnalyser = function () { const analyser = makeAnalyser.call(this); (window as any).__musicAnalyser = analyser; return analyser; };
    (window as any).AudioContext = class extends Native { constructor(options?: AudioContextOptions) { super(options); (window as any).__audioContexts.push(this); } };
    const start = AudioBufferSourceNode.prototype.start, stop = AudioBufferSourceNode.prototype.stop;
    AudioBufferSourceNode.prototype.start = function (...args: Parameters<typeof start>) {
      if (this.buffer && this.buffer.duration > .1) { const item = { start: performance.now(), rate: this.playbackRate.value, sourceOffset: args[1], duration: args[2], stops: [] as { calledAt: number; scheduledFor: number | null }[], ended: null as number | null }; (window as any).__music.push(item); (this as any).__check = item; this.addEventListener('ended', () => { item.ended = performance.now(); }); }
      return start.apply(this, args);
    };
    AudioBufferSourceNode.prototype.stop = function (...args: Parameters<typeof stop>) { if ((this as any).__check) (this as any).__check.stops.push({ calledAt: performance.now(), scheduledFor: args[0] ?? null }); return stop.apply(this, args); };
  });
  await page.goto(`http://127.0.0.1:${front.port}/#/tv?token=${encodeURIComponent(tv.token)}&server=${encodeURIComponent(address)}`);
  await page.getByRole('button', { name: 'Включить звук', exact: true }).click();
  await command({ type: 'scene', phase: 'round-intro' }); await command({ type: 'next' });
  await wait(async () => (await view()).audioReady, 'prepared TV'); await command({ type: 'play' });
  await wait(async () => (await page.evaluate(() => (window as any).__music.length)) === 1, 'first clip');
  if (!revealOnly) {
  await page.waitForTimeout(600);
  await page.evaluate(() => { (window as any).__hiddenForAudioTest = true; document.dispatchEvent(new Event('visibilitychange')); });
  await wait(async () => (await view()).phase === 'technical-pause', 'hidden TV pauses server');
  check('hidden-stops-auto', !(await view()).settings.autopilot);
  check('hidden-stops-current-source', await page.evaluate(() => { const stops = (window as any).__music[0].stops; return stops.length >= 2 && stops.at(-1).scheduledFor === null; }));
  check('hidden-suspends-context', await page.evaluate(() => (window as any).__audioContexts.every((context: AudioContext) => context.state === 'suspended')));
  const oldCue = (await view()).question?.cue?.id;
  await page.evaluate(() => { (window as any).__hiddenForAudioTest = false; document.dispatchEvent(new Event('visibilitychange')); });
  await page.waitForTimeout(400);
  check('visibility-does-not-resume-old-clip', await page.evaluate(() => (window as any).__music.length === 1));
  await command({ type: 'resume' });
  await wait(async () => (await page.evaluate(() => (window as any).__music.length)) === 2, 'one-click resume starts auto');
  check('resume-uses-new-cue', (await view()).question?.cue?.id !== oldCue);
  check('no-second-audio-gesture', await page.locator('.tv-audio-gate').count() === 0);
  await page.waitForTimeout(1500);
  const middle = await view(); check('auto-does-not-truncate-three-second-clip', middle.hintIndex === 0 && middle.audioEndedAt == null && middle.phase === 'buzz-open');
  await wait(async () => (await page.evaluate(() => (window as any).__music.length)) === 3, 'automatic next hint');
  const next = await view(); check('next-hint-is-five-seconds', next.hintIndex === 1 && next.question?.duration === 5);
  const starts = await page.evaluate(() => (window as any).__music);
  check('ordinary-music-remains-one-times', starts.every((item: { rate: number }) => item.rate === 1));
  check('resume-and-hint-use-requested-wall-duration', starts[1].duration === 3 && starts[2].duration === 5);
  check('single-user-audio-gesture-through-hints', await page.locator('.tv-audio-gate').count() === 0);
  report.result = { starts, state: { phase: next.phase, hintIndex: next.hintIndex, auto: next.settings.autopilot } };
  }
  // An authorized pending reveal view can be received after restoration/reconnection.
  // It must start its fresh answer cue without requiring a question-ready phase.
  const game = show.games.get('live')!;
  game.state.settings.autopilot = false; game.state.phase = 'reveal'; game.state.resolved = true;
  game.state.capturedTeamId = null; game.state.audioCueId = 'answer-fixture:' + randomUUID();
  game.state.audioReady = false; game.state.audioStartedAt = null; game.state.audioEndedAt = null; game.state.deadline = null; game.state.revision++;
  const expectedCue = game.state.audioCueId;
  const before = await page.evaluate(() => (window as any).__music.length);
  const health = (await view()).health;
  for (const socket of show.io.sockets.sockets.values()) socket.emit('view', viewFor(game.state, game.scenario, socket.data.session.actor, health));
  await page.waitForFunction(count => (window as any).__music.length === count + 1, before, { timeout: 5000 });
  check('fresh-reveal-cue-starts-without-ready-phase', true);
  await wait(async () => (await view()).audioStartedAt !== null, 'reveal start ack');
  await page.waitForTimeout(300);
  const audible = await page.evaluate(() => { const analyser = (window as any).__musicAnalyser as AnalyserNode; const samples = new Float32Array(analyser.fftSize); analyser.getFloatTimeDomainData(samples); return Math.max(...samples.map(Math.abs)); });
  check('reveal-produces-rendered-music', audible > .01);
  check('reveal-does-not-open-buzzers', (await view()).phase === 'reveal' && (await view()).resolved);
  check('reveal-stays-on-fresh-cue', (await view()).audioCueId === expectedCue);
  const end = Date.now() + 23000; while (Date.now() < end && (await view()).audioEndedAt == null) await page.waitForTimeout(100);
  check('reveal-confirms-natural-audio-end', (await view()).audioEndedAt != null);
  check('reveal-end-does-not-trigger-technical-pause', (await view()).phase === 'reveal');
  check('reveal-is-not-started-twice', await page.evaluate(count => (window as any).__music.length === count + 1, before));
  report.result = { prior: report.result, reveal: { cue: expectedCue, renderedPeak: audible, starts: await page.evaluate(() => (window as any).__music), ended: (await view()).audioEndedAt } };
  check('no-page-errors', report.errors.length === 0);
} catch (error) { report.error = String(error); process.exitCode = 1; }
finally {
  await context.close(); await browser.close(); await vite.close(); await show.close();
  await writeFile(resolve('.local/audio-verification/tv-flow.json'), JSON.stringify(report, null, 2), { mode: 0o600 });
  recycle(directory, resolve('.local'));
  console.log(JSON.stringify(report, null, 2));
}
