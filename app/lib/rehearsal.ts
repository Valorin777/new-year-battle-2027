import { restoreAnswerClock } from '../../shared/answer-clock';
import type { Actor, AuthSession, CommandResult, ConnectionState, GameCommand, GameState, GameView, MediaRecord, Scenario, ShowClient } from '../../shared/model';
import { applyCommand, createGame, currentQuestion, viewFor } from '../../engine/index';
import { rehearsalScenario } from '../../engine/rehearsal-content';
import { metadataSchema, scenarioSchema, validateSnapshot } from '../../shared/schema';
import JSZip from 'jszip';
import { randomId } from '../../shared/id';

interface Saved { state: GameState; scenario: Scenario; undo: GameState[]; undoTypes?: string[]; backups: { id: string; at: number; state: GameState; scenario: Scenario }[]; history: { id: string; startedAt: number; [key: string]: unknown }[]; mediaAliases?: Record<string, string> }
interface LocalMedia { record: MediaRecord; blob: Blob; deletedAt?: number }
const MAX_FILE = 96 * 1024 * 1024; const MAX_MEDIA = 500 * 1024 * 1024;
const editable = (s: Saved) => { if (!['intro','lobby','paused','technical-pause','break','results'].includes(s.state.phase)) throw new Error('Перед изменением сценария поставьте репетицию на паузу.'); };
const backup = (s: Saved, id = randomId(), at = Date.now()) => { s.backups = [...s.backups.slice(-49), { id, at, state: structuredClone(s.state), scenario: structuredClone(s.scenario) }]; return { id, at }; };
const clearUndo = (s: Saved) => { s.undo = []; s.undoTypes = []; };
const resolveMedia = (s: Saved, id: string) => { const seen = new Set<string>(); while (s.mediaAliases?.[id] && !seen.has(id)) { seen.add(id); id = s.mediaAliases[id]; } return id; };
const remapScenario = (s: Saved, scenario: Scenario) => { for (const q of [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers]) if (q.mediaId) q.mediaId = resolveMedia(s, q.mediaId); };
function restore(s: Saved, state: GameState, scenario: Scenario, imported = false, savedAt?: number) {
  const restored = structuredClone(state); restoreAnswerClock(restored, Date.now(), savedAt); const pack = structuredClone(scenario);
  if (imported) { remapScenario(s, pack); for (const t of restored.teams) if (t.avatarId) t.avatarId = resolveMedia(s, t.avatarId); }
  restored.id = s.state.id; restored.mode = 'rehearsal'; restored.revision = s.state.revision + 1;
  for (const team of restored.teams) { const current = s.state.teams.find(t => t.id === team.id)!; team.members = structuredClone(current.members); team.captainId = current.captainId; team.ready = current.ready; }
  const target = ['paused','technical-pause'].includes(restored.phase) ? restored.resumePhase ?? 'question-ready' : restored.phase;
  restored.resumePhase = ['playing','buzz-open'].includes(target) ? 'question-ready' : target;
  restored.phase = 'technical-pause'; restored.audioReady = false; restored.audioStartedAt = null; restored.audioCueId = randomId(); restored.settings.autopilot = false;
  restored.deadline = restored.resumePhase === 'answering' ? restored.settings.answerSeconds * 1000 : restored.resumePhase === 'break' ? restored.settings.breakSeconds * 1000 : ['countdown','final-countdown'].includes(restored.resumePhase) ? restored.settings.countdownSeconds * 1000 : null;
  if (restored.resumePhase === 'question-ready') restored.capturedTeamId = null;
  restored.events = [...restored.events.slice(-159), { id: randomId(), at: Date.now(), type: 'restore', text: 'Восстановлена копия игры. Проверьте звук и команды перед продолжением.' }];
  backup(s); s.state = restored; pack.settings = structuredClone(restored.settings); s.scenario = pack; clearUndo(s);
}
function replaceScenario(s: Saved, scenario: Scenario, expectedRevision?: number) {
  if (expectedRevision !== undefined && expectedRevision !== s.state.revision) throw Object.assign(new Error('Сценарий уже изменился. Обновите данные перед сохранением.'), { code: 'REVISION_CONFLICT', status: 409 });
  editable(s); backup(s); s.scenario = structuredClone(scenario); s.state.settings = structuredClone(scenario.settings);
  s.state.roundIndex = Math.min(s.state.roundIndex, scenario.rounds.length - 1); s.state.questionIndex = Math.min(s.state.questionIndex, scenario.rounds[s.state.roundIndex].questions.filter(q => q.enabled).length - 1);
  if (s.state.tieBreakerIndex !== null && !scenario.tieBreakers[s.state.tieBreakerIndex]) s.state.tieBreakerIndex = null;
  s.state.audioReady = false; s.state.audioCueId = randomId(); s.state.revision++;
  if (['paused','technical-pause'].includes(s.state.phase)) { s.state.resumePhase = 'question-ready'; s.state.capturedTeamId = null; s.state.audioStartedAt = null; s.state.deadline = null; }
  clearUndo(s);
}
let database: Promise<IDBDatabase> | undefined;
function db() {
  return database ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('polar-signal-rehearsal-v1', 1);
    request.onupgradeneeded = () => { request.result.createObjectStore('data'); request.result.createObjectStore('media'); };
    request.onsuccess = () => { request.result.onversionchange = () => { request.result.close(); database = undefined; }; resolve(request.result); }; request.onerror = () => { database = undefined; reject(new Error('Браузер не разрешил локальное сохранение репетиции.')); };
  });
}
async function read<T>(store: string, key: string): Promise<T | undefined> {
  const database = await db(); return await new Promise((resolve, reject) => { const r = database.transaction(store).objectStore(store).get(key); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });
}
async function mediaAll(): Promise<LocalMedia[]> { const database = await db(); return await new Promise((resolve, reject) => { const r = database.transaction('media').objectStore('media').getAll(); r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); }); }
const fresh = (): Saved => { const scenario = structuredClone(rehearsalScenario); return { state: createGame(scenario, 'rehearsal', 'browser-rehearsal'), scenario, undo: [], backups: [], history: [] }; };
const virtualTV: Actor = { id: 'virtual-tv', role: 'tv', name: 'Виртуальный эфир' };
const undoable = new Set(['buzz', 'answer', 'adjustScore', 'hint', 'next', 'skip', 'replay', 'ability', 'special', 'scene', 'setTeam', 'assignCaptain', 'finale', 'start']);
const localActor = (token = 'rehearsal:admin'): Actor => token.includes(':captain:') ? { id: `virtual-${token.split(':').at(-1)}`, role: 'captain', teamId: token.split(':').at(-1), name: 'Виртуальный капитан' } : { id: token.endsWith(':tv') ? 'local-tv' : 'local-admin', role: token.endsWith(':tv') ? 'tv' : 'admin', name: token.endsWith(':tv') ? 'Телевизионный экран репетиции' : 'Режиссёр репетиции' };

export class LocalShowClient implements ShowClient {
  private listeners = new Set<() => void>(); private channel = new BroadcastChannel('polar-signal-rehearsal-v1');
  private cached: GameView; private media = new Map<string, LocalMedia>(); private urls = new Map<string, string>();
  private timer: ReturnType<typeof setInterval>; private actor: Actor; private closed = false;
  private instance = randomId(); private peers = new Map<string, { role: string; preview: boolean; at: number }>();
  private heartbeat: ReturnType<typeof setInterval>;
  private connection: ConnectionState = { status: 'rehearsal', error: null };
  private constructor(private saved: Saved, private token: string, media: LocalMedia[], private preview: boolean) {
    this.actor = localActor(token); media.forEach(m => this.media.set(m.record.id, m)); this.cached = this.project();
    this.channel.onmessage = async event => {
      if (event.data?.type === 'presence') {
        const fresh = !this.peers.has(event.data.id); this.peers.set(event.data.id, { role: event.data.role, preview: event.data.preview, at: Date.now() });
        if (fresh) { this.presence(); this.update(); } return;
      }
      if (event.data?.type === 'goodbye') { this.peers.delete(event.data.id); this.update(); return; }
      const latest = await read<Saved>('data', 'game'); if (this.closed || !latest) return; this.saved = latest;
      if (event.data?.media) { const all = await mediaAll(); this.urls.forEach(url => URL.revokeObjectURL(url)); this.urls.clear(); this.media = new Map(all.map(m => [m.record.id, m])); }
      this.update();
    };
    this.heartbeat = setInterval(() => { this.presence(); for (const [id, peer] of this.peers) if (Date.now() - peer.at > 3500) { this.peers.delete(id); this.update(); } }, 1000);
    this.presence();
    this.timer = setInterval(() => {
      const state = this.saved.state;
      const timed = state.deadline !== null && Date.now() >= state.deadline && !['paused','technical-pause'].includes(state.phase);
      const virtualAudio = !this.hasRealTV() && (state.phase === 'question-ready' && !state.audioReady || state.phase === 'playing');
      if (this.closed || this.actor.role !== 'admin' || !timed && !virtualAudio || state.phase === 'question-ready' && this.mediaProblem(currentQuestion(state, this.saved.scenario))) return;
      this.mutate(saved => {
      if (saved.state.phase === 'question-ready' && this.mediaProblem(currentQuestion(saved.state, saved.scenario))) return false;
      let next = applyCommand(saved.state, { type: 'tick' }, this.actor, saved.scenario);
      if (!this.hasRealTV() && next.phase === 'question-ready' && !next.audioReady) next = applyCommand(next, { type: 'audioReady', ready: true, cueId: next.audioCueId || undefined }, virtualTV, saved.scenario);
      if (!this.hasRealTV() && next.phase === 'playing') next = applyCommand(next, { type: 'audioReady', ready: true, cueId: next.audioCueId || undefined }, virtualTV, saved.scenario);
      if (next.revision === saved.state.revision) return false; saved.state = next;
    }).catch(() => {}); }, 300);
  }
  private presence() { if (!this.closed) this.channel.postMessage({ type: 'presence', id: this.instance, role: this.actor.role, preview: this.preview }); }
  private hasRealTV() { return this.actor.role === 'tv' && !this.preview || [...this.peers.values()].some(p => p.role === 'tv' && !p.preview && Date.now() - p.at < 3500); }
  static async create(token = 'rehearsal:admin', preview = false) {
    const database = await db();
    const saved = await new Promise<Saved>((resolve, reject) => {
      const tx = database.transaction(['data', 'media'], 'readwrite'); const data = tx.objectStore('data'); let value: Saved; let failure: unknown;
      const request = data.get('game'); request.onsuccess = () => { try { value = request.result || fresh(); validateSnapshot({ schemaVersion: 1, state: value.state, scenario: value.scenario }); if (!request.result) data.put(value, 'game'); } catch { failure = new Error('Сохранённая репетиция повреждена. Данные сохранены в браузере для восстановления из копии.'); tx.abort(); } };
      // Older versions kept another full Blob under every trash key. Move each
      // into the media store once, retaining recoverability without duplicates.
      const cursor = data.openCursor(IDBKeyRange.bound('trash-media-', 'trash-media-\uffff'));
      cursor.onsuccess = () => { const c = cursor.result; if (!c) return; const item = c.value as LocalMedia; const r = tx.objectStore('media').get(item.record.id); r.onsuccess = () => { if (!r.result) tx.objectStore('media').put({ ...item, deletedAt: Date.now() }, item.record.id); c.delete(); c.continue(); }; };
      tx.oncomplete = () => resolve(value); tx.onerror = tx.onabort = () => reject(failure || tx.error || new Error('Не удалось открыть сохранённую репетицию.'));
    });
    return new LocalShowClient(saved, token, await mediaAll(), preview);
  }
  private project() {
    const s = this.saved; const total = s.scenario.rounds.flatMap(r => r.questions).filter(q => q.enabled).length;
    const ready = s.scenario.rounds.flatMap(r => r.questions).filter(q => q.enabled && this.mediaProblem(q) === null).length;
    const realTV = this.hasRealTV();
    const view = viewFor(s.state, s.scenario, this.actor, { online: true, tvConnected: true, virtualTV: !realTV, tvAudioReady: s.state.audioReady, hostCount: (this.actor.role === 'admin' ? 1 : 0) + [...this.peers.values()].filter(p => p.role === 'admin').length, captainCount: s.state.teams.filter(t => t.members.some(m => m.id === t.captainId && m.connected)).length, serverTime: Date.now(), missingMedia: total - ready, readyQuestions: ready, totalQuestions: total, joinCode: 'REHEARSAL', serverUrl: location.href.split('#')[0] });
    if (view.question) view.question.mediaReady = this.mediaProblem(currentQuestion(s.state, s.scenario)) === null;
    return view;
  }
  private mediaProblem(q: ReturnType<typeof currentQuestion>): string | null {
    if (!q?.mediaId) return null; // Original rehearsal tasks intentionally use generated tones.
    const item = this.media.get(q.mediaId); if (!item || item.record.kind !== 'audio' || !item.record.valid || item.record.duration === null) return 'Аудиофайл отсутствует или ещё не проверен. Загрузите файл и дождитесь анализа.';
    if (q.start + Math.max(...q.durations) * q.playbackRate > item.record.duration + .02) return 'Фрагмент выходит за границы аудиофайла. Проверьте начало и длительность.';
    return null;
  }
  private update() { if (this.actor.teamId) this.actor.role = this.saved.state.teams.find(t => t.id === this.actor.teamId)?.captainId === this.actor.id ? 'captain' : 'spectator'; this.cached = this.project(); for (const l of this.listeners) l(); }
  private async mutate(fn: (saved: Saved) => void | false, mediaChanges: LocalMedia[] = []) {
    const database = await db();
    const saved = await new Promise<Saved | null>((resolve, reject) => {
      const tx = database.transaction(mediaChanges.length ? ['data','media'] : ['data'], 'readwrite'); const store = tx.objectStore('data'); const request = store.get('game');
      let updated: Saved | null = null; let failure: unknown;
      if (mediaChanges.length) { const all = tx.objectStore('media').getAll(); all.onsuccess = () => { const items = new Map((all.result as LocalMedia[]).map(item => [item.record.id, item])); for (const item of mediaChanges) items.set(item.record.id, item); if (items.size > 200 || [...items.values()].reduce((sum, item) => sum + item.blob.size, 0) > MAX_MEDIA) { failure = new Error('В браузере можно хранить до 200 файлов общим размером 500 МБ, включая удалённые файлы для восстановления. Сохраните ZIP и начните репетицию в другом профиле браузера.'); tx.abort(); } }; }
      request.onsuccess = () => { try { const value: Saved = request.result || fresh(); if (this.actor.teamId) this.actor.role = value.state.teams.find(t => t.id === this.actor.teamId)?.captainId === this.actor.id ? 'captain' : 'spectator'; if (fn(value) !== false) { value.scenario.settings = structuredClone(value.state.settings); updated = value; store.put(value, 'game'); for (const item of mediaChanges) tx.objectStore('media').put(item, item.record.id); } } catch (error) { failure = error; tx.abort(); } };
      tx.oncomplete = () => resolve(updated); tx.onabort = tx.onerror = () => reject(failure || new Error(tx.error?.name === 'QuotaExceededError' ? 'В браузере закончилось место. Действие отменено, предыдущая репетиция сохранена. Экспортируйте копию или освободите место.' : 'Не удалось сохранить репетицию. Предыдущие данные сохранены.'));
    });
    if (!saved || this.closed) return; this.saved = saved; for (const item of mediaChanges) { this.media.set(item.record.id, item); const url = this.urls.get(item.record.id); if (url) URL.revokeObjectURL(url); this.urls.delete(item.record.id); } this.update(); this.channel.postMessage({ revision: saved.state.revision, media: mediaChanges.length > 0 });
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
    if (this.preview && ['audioClaim', 'audioReady', 'audioEnded'].includes(command.type)) return { ok: false, error: 'Предпросмотр не управляет звуком.' };
    try {
      if (command.type === 'audioClaim') { const saved = await read<Saved>('data', 'game'); if (!saved) throw new Error('Репетиция ещё не создана.'); applyCommand(saved.state, command, this.actor, saved.scenario); return { ok: true, view: this.cached }; }
      await this.mutate(saved => {
        if (command.type === 'undo') {
          if (!['admin', 'host'].includes(this.actor.role)) throw new Error('Отмена доступна ведущему.');
          const previous = saved.undo.pop(); if (!previous) throw new Error('Нет действий для отмены.');
          const type = saved.undoTypes?.pop();
          previous.revision = saved.state.revision + 1; previous.audioReady = false; previous.audioCueId = randomId();
          previous.teams.forEach(t => { const current = saved.state.teams.find(c => c.id === t.id); if (current) { t.members = structuredClone(current.members); if (type !== 'assignCaptain') t.captainId = current.captainId; if (!t.members.some(m => m.id === t.captainId)) t.captainId = null; t.members.forEach(m => { m.role = m.id === t.captainId ? 'captain' : 'spectator'; }); } });
          if (['playing','buzz-open'].includes(previous.phase)) { previous.phase = 'question-ready'; previous.deadline = null; }
          if (previous.phase === 'answering') previous.deadline = Date.now() + previous.settings.answerSeconds * 1000;
          previous.events = [...previous.events.slice(-159), { id: randomId(), at: Date.now(), type: 'undo', text: 'Ведущий отменил последнее действие.' }];
          saved.state = previous;
        } else {
          if (command.type === 'play') { const problem = this.mediaProblem(currentQuestion(saved.state, saved.scenario)); if (problem) throw new Error(problem); }
          const before = saved.state; const next = applyCommand(saved.state, command, this.actor, saved.scenario);
          if (next === before) return false;
          if (command.type === 'reset') { backup(saved); clearUndo(saved); }
          if (undoable.has(command.type)) { saved.undo = [...saved.undo.slice(-99), structuredClone(before)]; saved.undoTypes = [...(saved.undoTypes || []).slice(-99), command.type]; }
          saved.state = next;
          if (next.phase === 'results' && next.startedAt) saved.history = [...saved.history.filter(h => h.id !== next.id || h.startedAt !== next.startedAt).slice(-49), { id: next.id, startedAt: next.startedAt, title: saved.scenario.title, winnerIds: next.winnerIds, scores: next.teams.map(t => ({ name: t.name, score: t.score })) }];
        }
      });
      return { ok: true, view: this.cached };
    } catch (error) { return { ok: false, error: error instanceof Error ? error.message : 'Не удалось выполнить действие.', code: (error as { code?: string }).code, view: this.cached }; }
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if (path.startsWith('/api/admin') && this.actor.role !== 'admin') throw new Error('Требуется доступ администратора репетиции.');
    if (path === '/api/rehearsal/simulate' && !['admin', 'host'].includes(this.actor.role)) throw new Error('Симуляцией управляет ведущий.');
    const method = init.method || 'GET'; const body = typeof init.body === 'string' ? JSON.parse(init.body) : init.body;
    if (path === '/api/admin/media' && method === 'GET') return [...this.media.values()].filter(m => !m.deletedAt).map(m => m.record) as T;
    if (path === '/api/admin/media-trash' && method === 'GET') return [...this.media.values()].filter(m => m.deletedAt).map(m => ({ ...m.record, deletedAt: m.deletedAt })) as T;
    if (path === '/api/admin/scenario' && method === 'GET' || path === '/api/admin/export') return structuredClone(this.saved.scenario) as T;
    if (path === '/api/tv-session') return { token: 'rehearsal:tv', actor: localActor('rehearsal:tv'), gameId: 'browser-rehearsal', expiresAt: Date.now() + 86400_000 } as T;
    if (path === '/api/admin/history') return this.saved.history as T;
    if (path === '/api/admin/snapshot' && method === 'GET') return { schemaVersion: 1, exportedAt: Date.now(), scenario: structuredClone(this.saved.scenario), state: structuredClone(this.saved.state) } as T;
    if (path === '/api/admin/snapshot' && method === 'POST') {
      const snapshot = validateSnapshot(body.snapshot ?? body);
      await this.mutate(s => {
        if (body.expectedRevision !== undefined && body.expectedRevision !== s.state.revision) throw Object.assign(new Error('Состояние уже изменилось. Обновите игру перед восстановлением.'), { status: 409 });
        restore(s, snapshot.state, snapshot.scenario, true, snapshot.exportedAt);
      });
      return this.cached as T;
    }
    if (path === '/api/admin/backups') return this.saved.backups.map(({ id, at }) => ({ id, at })) as T;
    if (path === '/api/admin/backup') { const id = randomId(); const at = Date.now(); await this.mutate(s => { backup(s, id, at); }); return { id, at } as T; }
    if (path === '/api/admin/restore') { await this.mutate(s => { const b = s.backups.find(b => b.id === body.id); if (!b) throw new Error('Копия не найдена.'); restore(s, b.state, b.scenario, false, b.at); }); return this.cached as T; }
    if ((path === '/api/admin/scenario' && method === 'PUT') || path === '/api/admin/import') { const scenario = scenarioSchema.parse(body.scenario ?? body) as Scenario; await this.mutate(s => { if (path.endsWith('/import')) remapScenario(s, scenario); replaceScenario(s, scenario, body.expectedRevision); }); return scenario as T; }
    if ((path === '/api/admin/media' || path === '/api/avatar') && method === 'POST') {
      const file = (body as FormData).get('file'); if (!(file instanceof File) || !file.size || file.size > MAX_FILE) throw new Error('Выберите непустой файл размером до 96 МБ.');
      const format = sniff(new Uint8Array(await file.slice(0, 16).arrayBuffer()));
      if (!format || path === '/api/avatar' && format.kind !== 'image') throw new Error('Выберите поддерживаемый аудиофайл или растровое изображение.');
      const record: MediaRecord = { id: randomId(), name: safeName(file.name), ...format, bytes: file.size, duration: null, peaks: [], createdAt: Date.now(), valid: format.kind === 'image' };
      const item = { record, blob: file }; await this.mutate(() => {}, [item]); return record as T;
    }
    if (/^\/api\/admin\/media\/[^/]+\/restore$/.test(path) && method === 'POST') { const id = decodeURIComponent(path.split('/').at(-2)!); const item = this.media.get(id); if (!item) throw new Error('Файл не найден.'); await this.mutate(() => {}, [{ record: item.record, blob: item.blob }]); return item.record as T; }
    if (path.startsWith('/api/admin/media/')) {
      const id = decodeURIComponent(path.split('/').at(-1)!); const item = this.media.get(id); if (!item) throw new Error('Файл не найден.');
      if (method === 'PATCH') { const updated = { ...item, record: { ...item.record, ...metadataSchema.parse(body) } }; await this.mutate(() => {}, [updated]); return updated.record as T; }
      if (method === 'DELETE') { await this.mutate(s => { if (currentQuestion(s.state, s.scenario)?.mediaId === id && !['intro','lobby','paused','technical-pause','results'].includes(s.state.phase)) throw new Error('Этот файл используется в эфире. Сначала поставьте шоу на паузу.'); }, [{ ...item, deletedAt: Date.now() }]); return undefined as T; }
    }
    if (path === '/api/admin/revoke') { await this.mutate(s => { for (const t of s.state.teams) { t.members = t.members.filter(m => m.id !== body.memberId); if (t.captainId === body.memberId) { t.captainId = null; t.ready = false; } } s.state.revision++; }); return { ok: true } as T; }
    if (path === '/api/admin/package' && method === 'GET') {
      const zip = new JSZip(); const media = [...this.media.values()]; if (media.reduce((sum, m) => sum + m.blob.size, 0) > MAX_FILE - 2 * 1024 * 1024) throw new Error('Для ZIP в браузере нужно не больше 94 МБ медиа. Для большой библиотеки используйте локальный сервер.'); zip.file('manifest.json', JSON.stringify({ schemaVersion: 1, scenario: this.saved.scenario, media: media.map(m => m.record) }, null, 2));
      for (const item of media) zip.file(`media/${item.record.id}`, item.blob);
      return await zip.generateAsync({ type: 'blob', compression: 'STORE' }) as T;
    }
    if (path === '/api/admin/package' && method === 'POST') {
      const file = (body as FormData).get('file'); if (!(file instanceof Blob) || !file.size || file.size > MAX_FILE) throw new Error('Выберите ZIP-пакет размером до 96 МБ. Для больших пакетов используйте локальный сервер.');
      const zip = await JSZip.loadAsync(file); if (Object.keys(zip.files).length > 250) throw new Error('Слишком много файлов.');
      const entry = zip.file('manifest.json'); if (!entry) throw new Error('Нет manifest.json.'); const manifest = JSON.parse(new TextDecoder().decode(await limitedEntry(entry, 2 * 1024 * 1024))); const scenario = scenarioSchema.parse(manifest.scenario) as Scenario;
      if (!Array.isArray(manifest.media) || manifest.media.length > 200) throw new Error('Неверный список медиа.');
      let total = 0; const pending: LocalMedia[] = []; const mapping = new Map<string, string>();
      for (const old of manifest.media as MediaRecord[]) {
        if (!old || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/.test(old.id) || ['constructor','prototype'].includes(old.id) || mapping.has(old.id)) throw new Error('Неверные или повторяющиеся идентификаторы медиа в пакете.');
        const f = zip.file(`media/${old.id}`); if (!f) throw new Error('В пакете не хватает медиа.'); const bytes = await limitedEntry(f, MAX_FILE - total); total += bytes.byteLength;
        const format = sniff(bytes); if (!format) throw new Error('В пакете есть неподдерживаемый медиафайл.');
        const duration = typeof old.duration === 'number' && Number.isFinite(old.duration) && old.duration > 0 && old.duration <= 86400 ? old.duration : null;
        const id = randomId(); mapping.set(old.id, id);
        const record: MediaRecord = { id, name: safeName(old.name), ...format, bytes: bytes.byteLength, duration, peaks: Array.isArray(old.peaks) ? old.peaks.slice(0, 4000).map(n => Math.min(1, Math.max(0, Number(n) || 0))) : [], valid: format.kind === 'image' || !!old.valid && duration !== null, createdAt: Date.now() };
        pending.push({ record, blob: new Blob([bytes], { type: record.mime }) });
      }
      for (const q of [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers]) if (q.mediaId) q.mediaId = mapping.get(q.mediaId) || null;
      await this.mutate(s => { replaceScenario(s, scenario); s.mediaAliases = { ...s.mediaAliases, ...Object.fromEntries(mapping) }; }, pending); return { scenario, imported: pending.length } as T;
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
        case 'ability': if (!['double','second','joker'].includes(body.ability || 'double')) throw new Error('Выберите способность из списка.'); run({ type: 'ability', teamId: team.id, ability: (body.ability || 'double') as 'double' }); break;
        case 'tie': { const max = Math.max(...s.state.teams.map(t => t.score)); s.state.teams.forEach(t => { t.score = max; }); s.state.revision++; run({ type: 'finale' }); break; }
        case 'reset': { backup(s); const revision = s.state.revision; s.state = createGame(s.scenario, 'rehearsal', s.state.id); s.state.revision = revision + 1; clearUndo(s); break; }
        case 'full': case 'full-game': {
          backup(s); clearUndo(s); const revision = s.state.revision; s.state = createGame(s.scenario, 'rehearsal', s.state.id); s.state.revision = revision + 1; s.state.settings.autopilot = false; let steps = 0;
          while (s.state.phase !== 'results' && steps++ < 700) {
            if (s.state.phase === 'question-ready') { run({ type: 'audioReady' }, virtualTV); run({ type: 'play' }); }
            else if (s.state.phase === 'playing') run({ type: 'audioReady' }, virtualTV);
            else if (s.state.phase === 'buzz-open') run({ type: 'buzz', teamId: s.state.tieBreakerIndex !== null ? s.state.tiedTeamIds[0] : s.state.teams[s.state.questionIndex % 3].id });
            else if (s.state.phase === 'answering') run({ type: 'answer', correct: true });
            else if (s.state.phase === 'paused' || s.state.phase === 'technical-pause') run({ type: 'resume' });
            else run({ type: 'next' });
          }
          if (steps >= 700) throw new Error('Симуляция остановлена: превышено число переходов.');
          if (s.state.startedAt) s.history = [...s.history.filter(h => h.id !== s.state.id || h.startedAt !== s.state.startedAt).slice(-49), { id: s.state.id, startedAt: s.state.startedAt, title: s.scenario.title, winnerIds: s.state.winnerIds, scores: s.state.teams.map(t => ({ name: t.name, score: t.score })) }];
          break;
        }
        default: throw new Error('Неизвестный сценарий репетиции.');
      }
    });
  }
  disconnect() { if (this.closed) return; this.channel.postMessage({ type: 'goodbye', id: this.instance }); this.closed = true; clearInterval(this.timer); clearInterval(this.heartbeat); this.channel.close(); this.urls.forEach(url => URL.revokeObjectURL(url)); this.listeners.clear(); }
}

async function limitedEntry(entry: JSZip.JSZipObject, max: number): Promise<Uint8Array<ArrayBuffer>> {
  if (max <= 0) throw new Error('Медиапакет больше 96 МБ. Для больших пакетов используйте локальный сервер.');
  return await new Promise((resolve, reject) => {
    interface ZipStream { on(event: 'data', fn: (bytes: Uint8Array) => void): ZipStream; on(event: 'end', fn: () => void): ZipStream; on(event: 'error', fn: (error: Error) => void): ZipStream; pause(): void; resume(): void }
    const chunks: Uint8Array[] = []; let length = 0; const stream = (entry as unknown as { internalStream(type: 'uint8array'): ZipStream }).internalStream('uint8array');
    stream.on('data', data => { length += data.byteLength; if (length > max) { stream.pause(); reject(new Error('Файл в архиве слишком большой.')); return; } chunks.push(data); });
    stream.on('error', reject); stream.on('end', () => { const bytes = new Uint8Array(length); let offset = 0; for (const c of chunks) { bytes.set(c, offset); offset += c.length; } resolve(bytes); }); stream.resume();
  });
}

function safeName(name: unknown): string { if (typeof name !== 'string') throw new Error('В медиапакете отсутствует имя файла.'); return name.replace(/\\/g, '/').split('/').at(-1)!.normalize('NFC').replace(/[\x00-\x1f]/g, '').slice(0, 160) || 'Без названия'; }
function sniff(data: Uint8Array): { mime: string; kind: MediaRecord['kind'] } | null {
  const text = (start: number, end: number) => new TextDecoder().decode(data.subarray(start, end));
  if (text(0, 3) === 'ID3' || data[0] === 255 && (data[1] & 224) === 224) return { mime: 'audio/mpeg', kind: 'audio' };
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WAVE') return { mime: 'audio/wav', kind: 'audio' };
  if (text(0, 4) === 'fLaC') return { mime: 'audio/flac', kind: 'audio' };
  if (text(0, 4) === 'OggS') return { mime: 'audio/ogg', kind: 'audio' };
  if (text(4, 8) === 'ftyp') return { mime: 'audio/mp4', kind: 'audio' };
  if ([137,80,78,71,13,10,26,10].every((n, i) => data[i] === n)) return { mime: 'image/png', kind: 'image' };
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return { mime: 'image/jpeg', kind: 'image' };
  if (text(0, 4) === 'RIFF' && text(8, 12) === 'WEBP') return { mime: 'image/webp', kind: 'image' };
  return null;
}
