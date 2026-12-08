import { createHash } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import ffmpeg from 'ffmpeg-static';
import type { MediaRecord, Scenario } from '../shared/model';

const access = JSON.parse(readFileSync('.local/live-access.json', 'utf8'));
const token = access.sessions.find((s: { actor: { role: string } }) => s.actor.role === 'admin').token;
const server = process.env.NYB_SERVER_URL || 'http://127.0.0.1:2027';
const headers = { Authorization: `Bearer ${token}`, 'X-Show-Client': 'operator-audio-import' };
async function api<T>(path: string, method = 'GET', body?: unknown): Promise<T> {
  const form = body instanceof FormData;
  const response = await fetch(server + path, { method, headers: { ...headers, ...(form || body === undefined ? {} : { 'Content-Type': 'application/json' }) }, ...(body === undefined ? {} : { body: form ? body : JSON.stringify(body) }), signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(`${path}: HTTP ${response.status}`);
  return response.status === 204 ? undefined as T : await response.json() as T;
}
type Clip = { qid: string; path: string; trimStart?: number; durations?: number[]; sourcePage?: string; sourceOffset?: number };
type Imported = { id: string; sha256: string; duration: number; sourcePath: string };
const clips: Clip[] = JSON.parse(readFileSync('.local/acquired-audio.json', 'utf8')).items;
const imported: Record<string, Imported> = existsSync('.local/imported-audio.json') ? JSON.parse(readFileSync('.local/imported-audio.json', 'utf8')) : {};
const scenario = JSON.parse(readFileSync('.local/private-scenario.json', 'utf8')) as Scenario;
const questions = [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers];
const medias = await api<MediaRecord[]>('/api/admin/media');
for (const clip of clips) {
  const question = questions.find(q => q.id === clip.qid);
  if (!question) throw new Error(`Unknown question: ${clip.qid}`);
  const bytes = readFileSync(clip.path);
  const digest = createHash('sha256').update(bytes).digest('hex');
  let saved = imported[clip.qid];
  if (!saved || saved.sha256 !== digest || !medias.some(m => m.id === saved.id && m.valid)) {
    const result = spawnSync(ffmpeg!, ['-v', 'error', '-i', clip.path, '-ac', '1', '-ar', '8000', '-f', 'f32le', 'pipe:1'], { maxBuffer: 8 * 1024 * 1024 });
    if (result.status !== 0) throw new Error(`Cannot decode: ${clip.qid}`);
    const data = result.stdout; const samples = data.length / 4; const duration = samples / 8000;
    const peaks = Array.from({ length: 256 }, (_, slot) => {
      let peak = 0;
      for (let i = Math.floor(slot * samples / 256); i < Math.floor((slot + 1) * samples / 256); i++) peak = Math.max(peak, Math.abs(data.readFloatLE(i * 4)));
      return Math.min(1, peak);
    });
    if (Math.max(...peaks) < .02 || peaks.slice(0, 30).filter(p => p > .005).length < 8) throw new Error(`Silent or unrecognizable opening: ${clip.qid}`);
    const durations = clip.durations || question.durations;
    if ((clip.trimStart || 0) + Math.max(...durations) * question.playbackRate > duration + .02) throw new Error(`Clip too short: ${clip.qid}`);
    const form = new FormData(); form.append('file', new Blob([bytes], { type: 'audio/mpeg' }), clip.qid + '.mp3');
    const record = await api<MediaRecord>('/api/admin/media', 'POST', form);
    await api('/api/admin/media/' + record.id, 'PATCH', { duration, peaks, valid: true });
    saved = imported[clip.qid] = { id: record.id, sha256: digest, duration, sourcePath: clip.path };
    writeFileSync('.local/imported-audio.json', JSON.stringify(imported, null, 2) + '\n', { mode: 0o600 });
    console.log(`Validated and imported ${clip.qid}: ${duration.toFixed(2)} s`);
  }
  question.mediaId = saved.id; question.start = clip.trimStart || 0;
  if (clip.durations) question.durations = [...clip.durations];
  question.source = `Фрагмент подготовлен с отметки ${clip.sourceOffset ?? 0} с исходной записи. ${clip.sourcePage || ''}`.trim();
}
await api('/api/admin/scenario', 'PUT', { scenario });
writeFileSync('.local/private-scenario.json', JSON.stringify(scenario, null, 2) + '\n', { mode: 0o600 });
chmodSync('.local/private-scenario.json', 0o600);
console.log(`Imported ${clips.length}/${questions.filter(q => q.kind !== 'quote' || q.mediaId).length} audio questions. Private scenario updated.`);
