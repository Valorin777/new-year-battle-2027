import type { Actor, AuthSession, CommandResult, ConnectionState, GameCommand, GameState, GameView, MediaRecord, Scenario, ShowClient } from '../../shared/model';
import { applyCommand, createGame, currentQuestion, viewFor } from '../../engine/index';
import { rehearsalScenario } from '../../engine/rehearsal-content';
import { scenarioSchema } from '../../shared/schema';
import JSZip from 'jszip';

interface Saved { state: GameState; scenario: Scenario; undo: GameState[]; backups: { id: string; at: number; state: GameState; scenario: Scenario }[]; history: unknown[] }
interface LocalMedia { record: MediaRecord; blob: Blob }
let database: Promise<IDBDatabase> | undefined;
function db() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('polar-signal-rehearsal-v1', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('data'); request.result.createObjectStore('media'); };
    request.onsuccess = () => resolve(request.result); request.onerror = () => reject(new Error('Браузер не разрешил локальное сохранение репетиции.'));
  });
}
async function read<T>(store: string, key: string): Promise<T | undefined> {
  const database = await db(); return await new Promise((resolve, reject) => { const r = database.transaction(store).objectStore(store).get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
async function write(store: string, key: string, value: unknown) {
  const database = await db(); await new Promise<void>((resolve, reject) => { const tx = database.transaction(store, 'readwrite'); tx.objectStore(store).put(value, key); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); tx.onabort = () => reject(tx.error); });
}
async function mediaAll(): Promise<LocalMedia[]> { const database = await db(); return await new Promise((resolve, reject) => { const r = database.transaction('media').objectStore('media').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
async function removeMedia(id: string) { const database = await db(); await new Promise<void>((resolve, reject) => { const tx = database.transaction('media', 'readwrite'); tx.objectStore('media').delete(id); tx.oncomplete = () => resolve(); tx.onerror = () => reject(tx.error); }); }
const fresh = (): Saved => { const scenario = structuredClone(rehearsalScenario); return { state: createGame(scenario, 'rehearsal', 'browser-rehearsal'), scenario, undo: [], backups: [], history: [] }; };
const virtualTV: Actor = { id: 'virtual-tv', role: 'tv', name: 'Виртуальный эфир' };
const undoable = new Set(['answer', 'adjustScore', 'hint', 'next', 'skip', 'replay', 'ability', 'special', 'scene', 'setTeam', 'assignCaptain', 'finale', 'start']);
const localActor = (token = 'rehearsal:admin'): Actor => token.includes(':captain:') ? { id: `virtual-${token.split(':').at(-1)}`, role: 'captain', teamId: token.split(':').at(-1), name: 'Виртуальный капитан' } : { id: token.endsWith(':tv') ? 'local-tv' : 'local-admin', role: token.endsWith(':tv') ? 'tv' : 'admin', name: token.endsWith(':tv') ? 'Телевизионный экран репетиции' : 'Режиссёр репетиции' };

export class LocalShowClient implements ShowClient {
  private listeners = new Set<() => void>(); private channel = new BroadcastChannel('polar-signal-rehearsal-v1');
  private cached: GameView; private media = new Map<string, LocalMedia>(); private urls = new Map<string, string>();
  private timer: ReturnType<typeof setInterval>; private actor: Actor; private closed = false;
  private connection: ConnectionState = { status: 'rehearsal', error: null };
  private constructor(private saved: Saved, private token: string, media: LocalMedia[], private preview: boolean) {
    this.actor = localActor(token); media.forEach(m => this.media.set(m.record.id, m)); this.cached = this.project();
    this.channel.onmessage = async () => { const latest = await read<Saved>('data', 'game'); if (this.closed || !latest) return; this.saved = latest; const all = await mediaAll(); this.media = new Map(all.map(m => [m.record.id, m])); this.update(); };
    this.timer = setInterval(() => { if (!this.closed && this.actor.role === 'admin') this.mutate(saved => {
      let next = applyCommand(saved.state, { type: 'tick' }, this.actor, saved.scenario);
      if (next.phase === 'question-ready' && !next.audioReady) next = applyCommand(next, { type: 'audioReady', ready: true }, virtualTV, saved.scenario);
      if (next.phase === 'playing') next = applyCommand(next, { type: 'audioReady', ready: true }, virtualTV, saved.scenario);
      if (next.revision === saved.state.revision) return false; saved.state = next;
    }).catch(() => {}); }, 300);
  }
  static async create(token = 'rehearsal:admin', preview = false) {
    let saved = await read<Saved>('data', 'game');
    if (!saved) { saved = fresh(); await write('data', 'game', saved); }
    return new LocalShowClient(saved, token, await mediaAll(), preview);
  }
  private project() {
    const s = this.saved; const total = s.scenario.rounds.flatMap(r => r.questions).filter(q => q.enabled).length;
    return viewFor(s.state, s.scenario, this.actor, { online: true, tvConnected: true, tvAudioReady: s.state.audioReady, hostCount: 1, captainCount: s.state.teams.filter(t => t.ready).length, serverTime: Date.now(), missingMedia: 0, readyQuestions: total, totalQuestions: total, joinCode: 'REHEARSAL', serverUrl: location.href.split('#')[0] });
  }
  private update() { if (this.actor.teamId) this.actor.role = this.saved.state.teams.find(t => t.id === this.actor.teamId)?.captainId === this.actor.id ? 'captain' : 'spectator'; this.cached = this.project(); for (const l of this.listeners) l(); }
  private async mutate(fn: (saved: Saved) => void | false | Promise<void | false>) {
    const run = async () => { const saved = await read<Saved>('data', 'game') || fresh(); const result = await fn(saved); if (result === false) return; await write('data', 'game', saved); this.saved = saved; this.update(); this.channel.postMessage({ revision: saved.state.revision }); };
    if (navigator.locks) await navigator.locks.request('polar-signal-rehearsal-write', run); else await run();
  }
  getView = () => this.cached; getActor = () => this.actor; getConnection = () => this.connection;
  getToken = () => this.token; getServerUrl = () => location.origin;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  mediaUrl = (id: string) => {
    if (this.urls.has(id)) return this.urls.get(id)!;
    const item = this.media.get(id); if (!item) return '';
    const url = URL.createObjectURL(item.blob); this.urls.set(id, url); return url;
  };
  async command(command: GameCommand): Promise<CommandResult> {
    if (this.preview && ['audioReady', 'audioEnded'].includes(command.type)) return { ok: false, error: 'Предпросмотр не управляет звуком.' };
    try {
      await this.mutate(saved => {
        if (command.type === 'undo') {
          if (!['admin', 'host'].includes(this.actor.role)) throw new Error('Отмена доступна ведущему.');
          const previous = saved.undo.pop(); if (!previous) throw new Error('Нет действий для отмены.'); previous.revision = saved.state.revision + 1; saved.state = previous;
        } else {
          const before = saved.state; const next = applyCommand(saved.state, command, this.actor, saved.scenario);
          if (next === before) return false;
          if (undoable.has(command.type)) saved.undo = [...saved.undo.slice(-99), structuredClone(before)];
          saved.state = next;
          if (next.phase === 'results' && next.startedAt) saved.history = [...saved.history.slice(-49), { id: next.id, startedAt: next.startedAt, title: saved.scenario.title, winnerIds: next.winnerIds, scores: next.teams.map(t => ({ name: t.name, score: t.score })) }];
        }
      });
      return { ok: true, view: this.cached };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Не удалось выполнить действие.', code: (error as { code?: string }).code, view: this.cached }; }
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const method = init.method || 'GET'; const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    if (path === '/api/admin/media' && method === 'GET') return [...this.media.values()].map(m => m.record) as T;
    if (path === '/api/admin/scenario' && method === 'GET' || path === '/api/admin/export') return structuredClone(this.saved.scenario) as T;
    if (path === '/api/tv-session') return { token: 'rehearsal:tv', actor: localActor('rehearsal:tv'), gameId: 'browser-rehearsal', expiresAt: Date.now() + 86400_000 } as T;
    if (path === '/api/admin/history') return this.saved.history as T;
    if (path === '/api/admin/backups') return this.saved.backups.map(({ id, at }) => ({ id, at })) as T;
    if (path === '/api/admin/backup') { const id = crypto.randomUUID(); const at = Date.now(); await this.mutate(s => { s.backups = [...s.backups.slice(-49), { id, at, state: structuredClone(s.state), scenario: structuredClone(s.scenario) }]; }); return { id, at } as T; }
    if (path === '/api/admin/restore') { await this.mutate(s => { const b = s.backups.find(b => b.id === body.id); if (!b) throw new Error('Копия не найдена.'); s.state = { ...structuredClone(b.state), revision: s.state.revision + 1 }; s.scenario = structuredClone(b.scenario); }); return this.cached as T; }
    if ((path === '/api/admin/scenario' && method === 'PUT') || path === '/api/admin/import') { const scenario = scenarioSchema.parse(body.scenario ?? body) as Scenario; await this.mutate(s => { s.scenario = scenario; s.state.settings = structuredClone(scenario.settings); s.state.roundIndex = Math.min(s.state.roundIndex, scenario.rounds.length - 1); s.state.questionIndex = 0; s.state.phase = 'lobby'; s.state.revision++; }); return scenario as T; }
    if ((path === '/api/admin/media' || path === '/api/avatar') && method === 'POST') {
      const file = (body as FormData).get('file'); if (!(file instanceof File) || file.size > 96 * 1024 * 1024) throw new Error('Выберите файл меньше 96 МБ.');
      const kind = file.type.startsWith('image/') ? 'image' : file.type.startsWith('audio/') || /\.(mp3|wav|flac|ogg|m4a|aac)$/i.test(file.name) ? 'audio' : null;
      if (!kind || file.type.includes('svg')) throw new Error('Выберите аудио или растровое изображение.');
      const record: MediaRecord = { id: crypto.randomUUID(), name: file.name, mime: file.type || 'audio/mpeg', bytes: file.size, kind, duration: null, peaks: [], createdAt: Date.now(), valid: kind === 'image' };
      const item = { record, blob: file }; await write('media', record.id, item); this.media.set(record.id, item); this.channel.postMessage({ media: true }); this.update(); return record as T;
    }
    if (path.startsWith('/api/admin/media/')) {
      const id = decodeURIComponent(path.split('/').at(-1)!); const item = this.media.get(id); if (!item) throw new Error('Файл не найден.');
      if (method === 'PATCH') { item.record = { ...item.record, ...body }; await write('media', id, item); this.update(); return item.record as T; }
      if (method === 'DELETE') { await write('data', `trash-media-${id}`, item); await removeMedia(id); this.media.delete(id); if (this.urls.has(id)) URL.revokeObjectURL(this.urls.get(id)!); this.urls.delete(id); this.channel.postMessage({ media: true }); this.update(); return undefined as T; }
    }
    if (path === '/api/admin/revoke') { await this.mutate(s => { for (const t of s.state.teams) { t.members = t.members.filter(m => m.id !== body.memberId); if (t.captainId === body.memberId) t.captainId = null; } s.state.revision++; }); return { ok: true } as T; }
    if (path === '/api/admin/package' && method === 'GET') {
      const zip = new JSZip(); const media = [...this.media.values()]; zip.file('manifest.json', JSON.stringify({ schemaVersion: 1, scenario: this.saved.scenario, media: media.map(m => m.record) }, null, 2));
      for (const item of media) zip.file(`media/${item.record.id}`, item.blob);
      return await zip.generateAsync({ type: 'blob', compression: 'STORE' }) as T;
    }
    if (path === '/api/admin/package' && method === 'POST') {
      const file = (body as FormData).get('file'); if (!(file instanceof Blob) || file.size > 96 * 1024 * 1024) throw new Error('Выберите ZIP-пакет меньше 96 МБ.');
      const zip = await JSZip.loadAsync(file); if (Object.keys(zip.files).length > 250) throw new Error('Слишком много файлов.');
      const entry = zip.file('manifest.json'); if (!entry) throw new Error('Нет manifest.json.'); const manifest = JSON.parse(await entry.async('string')); const scenario = scenarioSchema.parse(manifest.scenario) as Scenario;
      if (!Array.isArray(manifest.media) || manifest.media.length > 200) throw new Error('Неверный список медиа.');
      let total = 0; for (const record of manifest.media as MediaRecord[]) { const f = zip.file(`media/${record.id}`); if (!f) throw new Error('В пакете не хватает медиа.'); const blob = await f.async('blob'); total += blob.size; if (total > 256 * 1024 * 1024) throw new Error('Пакет больше 256 МБ.'); await write('media', record.id, { record, blob }); this.media.set(record.id, { record, blob }); }
      await this.mutate(s => { s.scenario = scenario; s.state = createGame(scenario, 'rehearsal', s.state.id); }); return { scenario, imported: manifest.media.length } as T;
    }
    if (path === '/api/rehearsal/simulate') { await this.simulate(body); return this.cached as T; }
    throw new Error('Это действие пока недоступно в браузерной репетиции. Для живого шоу запустите локальный сервер.');
  }
  private async simulate(body: { action: string; teamId?: string; ability?: string }) {
    await this.mutate(s => {
      const team = s.state.teams.find(t => t.id === body.teamId) || s.state.teams[0]; const staff: Actor = { id: 'simulation', role: 'admin', name: 'Симулятор' };
      const run = (c: GameCommand, actor = staff) => { s.state = applyCommand(s.state, c, actor, s.scenario); };
      switch (body.action) {
        case 'connect': case 'connect-all': for (const t of s.state.teams) { t.ready = true; if (!t.captainId) { t.captainId = `virtual-${t.id}`; t.members.push({ id: t.captainId, name: 'Виртуальный капитан', role: 'captain', connected: true }); } t.members.forEach(m => { m.connected = true; }); } s.state.revision++; break;
        case 'disconnect': case 'reconnect': team.members.forEach(m => { m.connected = body.action === 'reconnect'; }); s.state.revision++; break;
        case 'buzz': run({ type: 'buzz', teamId: team.id }); break;
        case 'simultaneous': for (const t of s.state.teams) { try { run({ type: 'buzz', teamId: t.id }, { id: t.captainId!, role: 'captain', teamId: t.id, name: t.name }); } catch { /* The authoritative first valid command wins. */ } } break;
        case 'correct': case 'wrong': run({ type: 'answer', correct: body.action === 'correct' }); break;
        case 'ability': run({ type: 'ability', teamId: team.id, ability: (body.ability || 'double') as 'double' }); break;
        case 'tie': { const max = Math.max(...s.state.teams.map(t => t.score)); s.state.teams.forEach(t => { t.score = max; }); s.state.revision++; run({ type: 'finale' }); break; }
        case 'reset': s.state = createGame(s.scenario, 'rehearsal', s.state.id); s.undo = []; break;
        case 'full': case 'full-game': {
          s.state = createGame(s.scenario, 'rehearsal', s.state.id); let steps = 0;
          while (s.state.phase !== 'results' && steps++ < 700) {
            if (s.state.phase === 'question-ready') { run({ type: 'audioReady' }, virtualTV); run({ type: 'play' }); }
            else if (s.state.phase === 'playing') run({ type: 'audioReady' }, virtualTV);
            else if (s.state.phase === 'buzz-open') run({ type: 'buzz', teamId: s.state.teams[s.state.questionIndex % 3].id });
            else if (s.state.phase === 'answering') run({ type: 'answer', correct: true });
            else if (s.state.phase === 'paused' || s.state.phase === 'technical-pause') run({ type: 'resume' });
            else run({ type: 'next' });
          }
          if (steps >= 700) throw new Error('Симуляция остановлена: превышено число переходов.');
          break;
        }
        default: throw new Error('Неизвестный сценарий репетиции.');
      }
    });
  }
  disconnect() { this.closed = true; clearInterval(this.timer); this.channel.close(); this.urls.forEach(url => URL.revokeObjectURL(url)); this.listeners.clear(); }
}
