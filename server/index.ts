import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { Server as SocketServer, type Socket } from 'socket.io';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, renameSync, chmodSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { resolve, join, basename } from 'node:path';
import { networkInterfaces } from 'node:os';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { Store } from './store';
import { commandSchema, joinSchema, loginSchema, metadataSchema, scenarioSchema } from '../shared/schema';
import { createGame, applyCommand, currentQuestion, viewFor } from '../engine/index';
import { defaultScenario } from './content';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { Actor, AuthSession, CommandEnvelope, CommandResult, GameState, GameView, MediaRecord, Scenario, ServerHealth } from '../shared/model';

type Session = Omit<AuthSession, 'token'>;
type AuthRequest = express.Request & { session: Session };
const sessionOf = (req: express.Request): Session => (req as unknown as AuthRequest).session;
interface Options { dataDir?: string; port?: number; quiet?: boolean; adminPassword?: string; hostPassword?: string; tvPassword?: string; joinCode?: string; tickMs?: number }
const trusted = (role: string) => role === 'admin' || role === 'host';
const secureEqual = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const captureError = (error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : 'Не удалось выполнить действие.', code: (error as { code?: string })?.code || 'INVALID_ACTION' });
const undoable = new Set(['answer', 'adjustScore', 'hint', 'next', 'skip', 'replay', 'ability', 'special', 'scene', 'setTeam', 'assignCaptain', 'finale', 'start']);
function sniff(data: Buffer): { mime: string; kind: MediaRecord['kind'] } | null {
  if (data.subarray(0, 3).toString() === 'ID3' || (data[0] === 255 && (data[1] & 224) === 224)) return { mime: 'audio/mpeg', kind: 'audio' };
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WAVE') return { mime: 'audio/wav', kind: 'audio' };
  if (data.subarray(0, 4).toString() === 'fLaC') return { mime: 'audio/flac', kind: 'audio' };
  if (data.subarray(0, 4).toString() === 'OggS') return { mime: 'audio/ogg', kind: 'audio' };
  if (data.subarray(4, 8).toString() === 'ftyp') return { mime: 'audio/mp4', kind: 'audio' };
  if (data.subarray(0, 8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return { mime: 'image/png', kind: 'image' };
  if (data[0] === 255 && data[1] === 216 && data[2] === 255) return { mime: 'image/jpeg', kind: 'image' };
  if (data.subarray(0, 4).toString() === 'RIFF' && data.subarray(8, 12).toString() === 'WEBP') return { mime: 'image/webp', kind: 'image' };
  return null;
}
function recycle(path: string, dataDir: string) {
  if (!existsSync(path)) return;
  if (process.platform === 'darwin' && existsSync('/usr/bin/trash')) { execFileSync('/usr/bin/trash', [path]); return; }
  const trash = join(dataDir, 'trash'); mkdirSync(trash, { recursive: true }); renameSync(path, join(trash, `${Date.now()}-${basename(path)}`));
}

export function createShowServer(options: Options = {}) {
  const dataDir = resolve(options.dataDir || process.env.NYB_DATA_DIR || '.local');
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const mediaDir = join(dataDir, 'media'); mkdirSync(mediaDir, { recursive: true, mode: 0o700 });
  const credentialsFile = join(dataDir, 'access.json');
  const saved = existsSync(credentialsFile) ? JSON.parse(readFileSync(credentialsFile, 'utf8')) : {};
  const credentials = {
    admin: options.adminPassword || process.env.NYB_ADMIN_PASSWORD || saved.admin || randomBytes(9).toString('base64url'),
    host: options.hostPassword || process.env.NYB_HOST_PASSWORD || saved.host || randomBytes(9).toString('base64url'),
    tv: options.tvPassword || process.env.NYB_TV_PASSWORD || saved.tv || randomBytes(9).toString('base64url'),
    join: options.joinCode || process.env.NYB_JOIN_CODE || saved.join || String(100000 + randomBytes(4).readUInt32BE() % 900000),
  };
  writeFileSync(credentialsFile, JSON.stringify(credentials, null, 2), { mode: 0o600 }); chmodSync(credentialsFile, 0o600);
  const store = new Store(join(dataDir, 'show.sqlite'));
  const games = new Map<string, { state: GameState; scenario: Scenario }>();
  for (const [id, mode, scenario] of [['live', 'live', defaultScenario], ['rehearsal', 'rehearsal', rehearsalScenario]] as const) {
    const savedGame = store.load(id); const game = savedGame || { state: createGame(structuredClone(scenario), mode, id), scenario: structuredClone(scenario) };
    game.state.teams.forEach(team => team.members.forEach(member => { member.connected = false; }));
    game.state.audioReady = false;
    if (['playing', 'buzz-open'].includes(game.state.phase)) { game.state.resumePhase = 'question-ready'; game.state.phase = 'technical-pause'; game.state.deadline = null; }
    games.set(id, game); store.save(game.state, game.scenario);
  }
  const app = express(); const server = createServer(app); let address = '';
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', ...Object.values(networkInterfaces()).flat().filter(Boolean).map(n => n!.address)]);
  const extraOrigins = (process.env.NYB_ALLOWED_ORIGINS || 'https://valorin777.github.io').split(',').map(o => o.trim());
  function originAllowed(origin: string | undefined) {
    if (!origin) return true;
    try { const u = new URL(origin); return localHosts.has(u.hostname) || extraOrigins.includes(u.origin); } catch { return false; }
  }
  app.disable('x-powered-by');
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false, crossOriginResourcePolicy: { policy: 'cross-origin' } }));
  app.use((req, res, next) => {
    const origin = req.headers.origin;
    if (!originAllowed(origin)) { res.status(403).json({ error: 'Этот источник подключения не разрешён.' }); return; }
    if (origin) { res.setHeader('Access-Control-Allow-Origin', origin); res.setHeader('Vary', 'Origin'); }
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; } next();
  });
  app.use(express.json({ limit: '2mb' }));
  const io = new SocketServer(server, { maxHttpBufferSize: 64 * 1024, cors: { origin: (origin, cb) => cb(null, originAllowed(origin)) }, perMessageDeflate: false });
  const primaryTV = new Map<string, string>();
  const runtimeActor = (session: Session): Actor => {
    const actor = { ...session.actor };
    if (actor.teamId) actor.role = games.get(session.gameId)?.state.teams.find(t => t.id === actor.teamId)?.captainId === actor.id ? 'captain' : 'spectator';
    return actor;
  };
  const socketsFor = (id: string) => [...io.sockets.sockets.values()].filter(s => s.data.session?.gameId === id);
  function health(id: string, actor?: Actor): ServerHealth {
    const game = games.get(id)!; const sockets = socketsFor(id); const questions = game.scenario.rounds.flatMap(r => r.questions).filter(q => q.enabled);
    const readyQuestions = questions.filter(q => q.kind === 'quote' && !!q.phrase || game.state.mode === 'rehearsal' || q.mediaId && store.getMedia(q.mediaId)?.record.valid).length;
    return { online: true, tvConnected: sockets.some(s => s.data.session.actor.role === 'tv' && !s.data.preview), tvAudioReady: game.state.audioReady, hostCount: new Set(sockets.filter(s => trusted(s.data.session.actor.role)).map(s => s.data.session.actor.id)).size, captainCount: game.state.teams.filter(t => t.members.some(m => m.id === t.captainId && m.connected)).length, serverTime: Date.now(), serverUrl: address, ...(actor && (trusted(actor.role) || actor.role === 'tv') ? { joinCode: credentials.join } : {}), missingMedia: questions.length - readyQuestions, readyQuestions, totalQuestions: questions.length };
  }
  function getView(session: Session): GameView {
    const actor = runtimeActor(session); const game = games.get(session.gameId)!;
    const view = viewFor(game.state, game.scenario, actor, health(session.gameId, actor));
    const q = currentQuestion(game.state, game.scenario);
    if (view.question && q) view.question.mediaReady = q.kind === 'quote' || game.state.mode === 'rehearsal' || !!q.mediaId && !!store.getMedia(q.mediaId)?.record.valid;
    return view;
  }
  function broadcast(id: string) { for (const socket of socketsFor(id)) socket.emit('view', getView(socket.data.session)); }
  function persist(id: string) { const g = games.get(id)!; store.save(g.state, g.scenario); }
  function connected(session: Session, value: boolean) {
    const game = games.get(session.gameId)!; let changed = false;
    for (const team of game.state.teams) for (const m of team.members) if (m.id === session.actor.id && m.connected !== value) { m.connected = value; changed = true; }
    if (changed) { game.state.revision++; persist(session.gameId); }
  }
  function processCommand(session: Session, raw: unknown, socket?: Socket): CommandResult {
    const parsed = commandSchema.safeParse(raw);
    if (!parsed.success) return { ok: false, code: 'INVALID_INPUT', error: 'Команда имеет неверный формат.' };
    const packet: CommandEnvelope = parsed.data;
    const game = games.get(session.gameId)!; const actor = runtimeActor(session);
    if (store.command(session.gameId, actor.id, packet.id)) return { ok: true, duplicate: true, view: getView(session) };
    if (packet.command.type === 'tick') return { ok: false, code: 'FORBIDDEN', error: 'Таймером управляет сервер.' };
    if (packet.expectedRevision !== undefined && packet.expectedRevision !== game.state.revision && !['buzz', 'reaction', 'audioReady', 'audioEnded', 'ready'].includes(packet.command.type)) return { ok: false, code: 'CONFLICT', error: 'Состояние уже изменил другой ведущий. Экран обновлён — повторите действие.', view: getView(session) };
    if (packet.command.type === 'audioReady' || packet.command.type === 'audioEnded') {
      if (actor.role !== 'tv' || socket?.data.preview) return { ok: false, code: 'FORBIDDEN', error: 'Аудио подтверждает только эфирный телевизор.' };
      const current = primaryTV.get(session.gameId);
      if (current && current !== actor.id && socketsFor(session.gameId).some(s => s.data.session.actor.id === current)) return { ok: false, code: 'TV_BUSY', error: 'Аудио уже воспроизводит другой телевизор.' };
      if (packet.command.ready !== false) primaryTV.set(session.gameId, actor.id);
    }
    if (packet.command.type === 'play' && game.state.mode === 'live') {
      const q = currentQuestion(game.state, game.scenario);
      if (q && q.kind !== 'quote') {
        const media = q.mediaId ? store.getMedia(q.mediaId) : null;
        if (!media || !media.record.valid || !existsSync(media.path)) return { ok: false, code: 'MEDIA_MISSING', error: 'Для этого задания нет проверенного аудио. Загрузите файл в медиатеку или пропустите задание.', view: getView(session) };
        if (media.record.duration && q.start + Math.max(...q.durations) * q.playbackRate > media.record.duration + .05) return { ok: false, code: 'CLIP_RANGE', error: 'Фрагмент выходит за границы записи. Исправьте начало в аудиоредакторе.' };
      }
    }
    const before = structuredClone(game.state);
    try {
      store.transaction(() => {
        if (packet.command.type === 'undo') {
          if (!trusted(actor.role)) throw new Error('Отменять действия может только ведущий.');
          const previous = store.popUndo(game.state.id); if (!previous) throw new Error('Нет действий для отмены.');
          previous.revision = game.state.revision + 1; previous.audioReady = false;
          previous.teams.forEach(t => { const latest = game.state.teams.find(x => x.id === t.id); if (latest) t.members = latest.members; });
          previous.events.push({ id: randomUUID(), at: Date.now(), type: 'undo', text: 'Ведущий отменил последнее действие.' });
          game.state = previous;
        } else {
          game.state = applyCommand(game.state, packet.command, actor, game.scenario, Date.now());
          if (undoable.has(packet.command.type)) store.pushUndo(before);
        }
        persist(session.gameId); store.recordCommand(session.gameId, actor.id, packet.id, { ok: true });
        if (game.state.phase === 'results' && game.state.startedAt) store.archive(game.state, game.scenario);
      });
      broadcast(session.gameId); return { ok: true, view: getView(session) };
    } catch (error) { game.state = before; return { ...captureError(error), view: getView(session) }; }
  }
  const auth: express.RequestHandler = (req, res, next) => {
    const token = req.headers.authorization?.replace(/^Bearer\s+/i, '') || '';
    const session = store.authenticate(token);
    if (!session || !games.has(session.gameId)) { res.status(401).json({ error: 'Сессия истекла или доступ отозван.' }); return; }
    (req as AuthRequest).session = session; res.setHeader('Cache-Control', 'no-store'); next();
  };
  const staff: express.RequestHandler = (req, res, next) => { if (!trusted(runtimeActor((req as AuthRequest).session).role)) { res.status(403).json({ error: 'Требуется доступ ведущего.' }); return; } next(); };
  const admin: express.RequestHandler = (req, res, next) => { if ((req as AuthRequest).session.actor.role !== 'admin') { res.status(403).json({ error: 'Требуется доступ администратора.' }); return; } next(); };
  const getGame = (req: express.Request) => games.get((req as AuthRequest).session.gameId)!;
  const loginLimit = rateLimit({ windowMs: 10 * 60_000, limit: 30, standardHeaders: true, legacyHeaders: false, message: { error: 'Слишком много попыток. Подождите несколько минут.' } });
  app.get('/api/health', (_req, res) => res.json(health('live')));
  app.get('/api/lobby', (_req, res) => { const g = games.get('live')!; res.json({ title: g.scenario.title, teams: g.state.teams.map(t => ({ id: t.id, name: t.name, color: t.color, emblem: t.emblem, ready: t.ready, captainId: t.captainId, memberCount: t.members.length })) }); });
  app.post('/api/login', loginLimit, (req, res) => {
    const data = loginSchema.safeParse(req.body); if (!data.success) { res.status(400).json({ error: 'Проверьте роль, имя и код доступа.' }); return; }
    if (!secureEqual(data.data.password, credentials[data.data.role])) { res.status(401).json({ error: 'Неверный код доступа.' }); return; }
    res.json(store.session({ id: randomUUID(), role: data.data.role, name: data.data.name }, data.data.mode));
  });
  app.post('/api/join', loginLimit, (req, res) => {
    const data = joinSchema.safeParse(req.body); if (!data.success) { res.status(400).json({ error: 'Введите имя, код игры и выберите команду.' }); return; }
    if (!secureEqual(data.data.code, credentials.join)) { res.status(401).json({ error: 'Неверный код игры. Посмотрите код на телевизоре.' }); return; }
    const game = games.get(data.data.mode)!; const team = game.state.teams.find(t => t.id === data.data.teamId);
    if (!team || team.members.length >= 30) { res.status(400).json({ error: 'Команда недоступна или уже заполнена.' }); return; }
    const id = randomUUID(); const role = data.data.captain && !team.captainId ? 'captain' : 'spectator';
    store.transaction(() => { team.members.push({ id, name: data.data.name, role, connected: false }); if (role === 'captain') team.captainId = id; game.state.revision++; persist(game.state.id); });
    const session = store.session({ id, role, name: data.data.name, teamId: team.id }, game.state.id);
    broadcast(game.state.id); res.json(session);
  });
  app.get('/api/session', auth, (req, res) => { const session = (req as AuthRequest).session; res.json({ ...session, actor: runtimeActor(session) }); });
  app.get('/api/view', auth, (req, res) => res.json(getView((req as AuthRequest).session)));
  app.post('/api/command', auth, (req, res) => res.json(processCommand((req as AuthRequest).session, req.body)));
  app.post('/api/tv-session', auth, staff, (req, res) => res.json(store.session({ id: randomUUID(), role: 'tv', name: 'Эфирный экран' }, (req as AuthRequest).session.gameId)));
  app.get('/api/media/:id', auth, (req, res) => {
    const session = (req as AuthRequest).session; const media = store.getMedia(String(req.params.id));
    if (!media) { res.status(404).json({ error: 'Файл не найден.' }); return; }
    const actor = runtimeActor(session);
    if (media.record.kind === 'audio' && !trusted(actor.role) && actor.role !== 'tv') { res.status(403).json({ error: 'Аудио доступно только телевизору и ведущим.' }); return; }
    res.setHeader('Content-Type', media.record.mime); res.setHeader('X-Content-Type-Options', 'nosniff'); res.sendFile(media.path);
  });
  app.use('/api/admin', auth, admin);
  app.get('/api/admin/scenario', (req, res) => res.json(getGame(req).scenario));
  function replaceScenario(req: express.Request, scenario: unknown) {
    const game = getGame(req); const parsed = scenarioSchema.parse(scenario) as Scenario;
    if (!['intro', 'lobby', 'paused', 'technical-pause', 'break', 'results'].includes(game.state.phase)) throw new Error('Поставьте игру на паузу перед изменением сценария.');
    store.backup(game.state, game.scenario); game.scenario = parsed; game.state.settings = structuredClone(parsed.settings);
    game.state.roundIndex = Math.min(game.state.roundIndex, parsed.rounds.length - 1); game.state.questionIndex = Math.min(game.state.questionIndex, parsed.rounds[game.state.roundIndex].questions.length - 1);
    game.state.audioReady = false; game.state.audioCueId = randomUUID(); game.state.revision++; persist(game.state.id); broadcast(game.state.id); return parsed;
  }
  app.put('/api/admin/scenario', (req, res) => res.json(replaceScenario(req, req.body.scenario ?? req.body)));
  app.post('/api/admin/import', (req, res) => res.json(replaceScenario(req, req.body.scenario ?? req.body)));
  app.get('/api/admin/export', (req, res) => res.json(getGame(req).scenario));
  app.get('/api/admin/media', (_req, res) => res.json(store.media()));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 96 * 1024 * 1024, files: 1, fields: 5 } });
  const uploadImage = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 3 } });
  function acceptUpload(file: Express.Multer.File | undefined, imageOnly = false) {
    if (!file) throw new Error('Выберите файл.');
    const detected = sniff(file.buffer); if (!detected || imageOnly && detected.kind !== 'image') throw new Error('Формат файла не поддерживается. Используйте MP3, WAV, FLAC, OGG, M4A, JPEG, PNG или WebP.');
    const id = randomUUID(); const path = join(mediaDir, id);
    const record: MediaRecord = { id, name: basename(file.originalname).replace(/[\x00-\x1f]/g, '').slice(0, 160), mime: detected.mime, kind: detected.kind, bytes: file.buffer.length, duration: null, peaks: [], createdAt: Date.now(), valid: detected.kind === 'image' };
    writeFileSync(path, file.buffer, { mode: 0o600 }); store.putMedia(record, path); return record;
  }
  app.post('/api/admin/media', upload.single('file'), (req, res) => { const record = acceptUpload(req.file); broadcast((req as AuthRequest).session.gameId); res.json(record); });
  app.post('/api/avatar', auth, uploadImage.single('file'), (req, res) => { const role = runtimeActor((req as AuthRequest).session).role; if (!trusted(role) && role !== 'captain') { res.status(403).json({ error: 'Загрузить аватар может капитан.' }); return; } res.json(acceptUpload(req.file, true)); });
  app.patch('/api/admin/media/:id', (req, res) => {
    const media = store.getMedia(String(req.params.id)); if (!media) { res.status(404).json({ error: 'Файл не найден.' }); return; }
    const data = metadataSchema.parse(req.body); const record = { ...media.record, ...data }; store.putMedia(record, media.path); broadcast(sessionOf(req).gameId); res.json(record);
  });
  app.delete('/api/admin/media/:id', (req, res) => {
    const id = String(req.params.id); const media = store.getMedia(id);
    if (!media) { res.sendStatus(204); return; }
    if ([...games.values()].some(g => currentQuestion(g.state, g.scenario)?.mediaId === id && !['intro', 'lobby', 'paused', 'technical-pause', 'results'].includes(g.state.phase))) { res.status(409).json({ error: 'Этот файл используется в эфире. Сначала поставьте шоу на паузу.' }); return; }
    recycle(media.path, dataDir); store.removeMedia(id); broadcast(sessionOf(req).gameId); res.sendStatus(204);
  });
  app.post('/api/admin/backup', (req, res) => { const g = getGame(req); res.json(store.backup(g.state, g.scenario)); });
  app.get('/api/admin/backups', (req, res) => res.json(store.backups((req as AuthRequest).session.gameId)));
  app.post('/api/admin/restore', (req, res) => {
    const g = getGame(req); const backup = store.restore(g.state.id, String(req.body.id)); if (!backup) { res.status(404).json({ error: 'Резервная копия не найдена.' }); return; }
    store.backup(g.state, g.scenario); backup.state.revision = g.state.revision + 1; backup.state.audioReady = false;
    if (['playing', 'buzz-open', 'answering'].includes(backup.state.phase)) { backup.state.resumePhase = 'question-ready'; backup.state.phase = 'technical-pause'; backup.state.deadline = null; }
    games.set(g.state.id, backup); persist(g.state.id); broadcast(g.state.id); res.json(getView((req as AuthRequest).session));
  });
  app.get('/api/admin/history', (_req, res) => res.json(store.history()));
  app.post('/api/admin/revoke', (req, res) => {
    const id = String(req.body.memberId); const g = getGame(req); store.revoke(id);
    for (const t of g.state.teams) { t.members = t.members.filter(m => m.id !== id); if (t.captainId === id) { t.captainId = null; t.ready = false; } }
    for (const s of socketsFor(g.state.id)) if (s.data.session.actor.id === id) { s.emit('revoked'); s.disconnect(); }
    g.state.revision++; persist(g.state.id); broadcast(g.state.id); res.json({ ok: true });
  });
  app.get('/api/admin/package', async (req, res) => {
    const g = getGame(req); const records = store.media(); const zip = new JSZip();
    zip.file('manifest.json', JSON.stringify({ schemaVersion: 1, scenario: g.scenario, media: records }, null, 2));
    for (const record of records) { const media = store.getMedia(record.id)!; if (existsSync(media.path)) zip.file(`media/${record.id}`, await readFile(media.path)); }
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', 'attachment; filename="new-year-battle-mediapack.zip"');
    zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'STORE' }).on('error', () => res.destroy()).pipe(res);
  });
  app.post('/api/admin/package', upload.single('file'), async (req, res) => {
    if (!req.file) throw new Error('Выберите ZIP-пакет.');
    const zip = await JSZip.loadAsync(req.file.buffer, { checkCRC32: false });
    if (Object.keys(zip.files).length > 250) throw new Error('В пакете слишком много файлов.');
    const manifestFile = zip.file('manifest.json'); if (!manifestFile) throw new Error('В пакете нет manifest.json.');
    const manifestText = await limitedZipFile(manifestFile, 2 * 1024 * 1024);
    const manifest = JSON.parse(manifestText.toString()); const scenario = scenarioSchema.parse(manifest.scenario) as Scenario;
    const imported: { record: MediaRecord; path: string; data: Buffer; oldId: string }[] = []; let total = 0;
    if (!Array.isArray(manifest.media) || manifest.media.length > 200) throw new Error('Неверный список медиа.');
    for (const old of manifest.media) {
      if (typeof old.id !== 'string' || !/^[\w-]{1,100}$/.test(old.id)) throw new Error('Неверный идентификатор медиа.');
      const file = zip.file(`media/${old.id}`); if (!file) throw new Error('В пакете отсутствует медиафайл.');
      const data = await limitedZipFile(file, 96 * 1024 * 1024); total += data.length; if (total > 256 * 1024 * 1024) throw new Error('Распакованный пакет больше 256 МБ.');
      const format = sniff(data); if (!format) throw new Error('В пакете есть неподдерживаемый медиафайл.');
      const id = randomUUID(); const record: MediaRecord = { id, name: String(old.name).slice(0, 160), mime: format.mime, kind: format.kind, bytes: data.length, duration: typeof old.duration === 'number' ? old.duration : null, peaks: Array.isArray(old.peaks) ? old.peaks.slice(0, 4000).map((n: unknown) => Math.min(1, Math.max(0, Number(n) || 0))) : [], valid: !!old.valid, createdAt: Date.now() };
      imported.push({ record, path: join(mediaDir, id), data, oldId: old.id });
    }
    const mapping = new Map(imported.map(x => [x.oldId, x.record.id]));
    for (const q of [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers]) if (q.mediaId) q.mediaId = mapping.get(q.mediaId) || null;
    const written: string[] = [];
    try {
      for (const item of imported) { writeFileSync(item.path, item.data, { mode: 0o600 }); written.push(item.path); }
      store.transaction(() => { for (const item of imported) store.putMedia(item.record, item.path); replaceScenario(req, scenario); });
    } catch (error) { for (const path of written) recycle(path, dataDir); throw error; }
    res.json({ scenario, imported: imported.length });
  });
  app.post('/api/rehearsal/simulate', auth, staff, (req, res) => {
    const session = (req as AuthRequest).session;
    if (session.gameId !== 'rehearsal') { res.status(403).json({ error: 'Симуляция доступна только в отдельной репетиции.' }); return; }
    const g = getGame(req); const action = String(req.body.action); const teamId = String(req.body.teamId || g.state.teams[0].id);
    if (action === 'connect') { for (const t of g.state.teams) { const id = `bot-${t.id}`; if (!t.members.some(m => m.id === id)) t.members.push({ id, name: 'Виртуальный капитан', role: 'captain', connected: true }); t.captainId = id; t.ready = true; } g.state.revision++; persist(g.state.id); broadcast(g.state.id); res.json(getView(session)); return; }
    if (action === 'disconnect' || action === 'reconnect') { const t = g.state.teams.find(t => t.id === teamId); t?.members.forEach(m => { m.connected = action === 'reconnect'; }); g.state.revision++; persist(g.state.id); broadcast(g.state.id); res.json(getView(session)); return; }
    if (action === 'buzz' || action === 'simultaneous') {
      const teams = action === 'simultaneous' ? g.state.teams : g.state.teams.filter(t => t.id === teamId);
      for (const t of teams) processCommand({ ...session, actor: { id: t.captainId || `bot-${t.id}`, name: t.name, role: 'captain', teamId: t.id } }, { id: randomUUID(), command: { type: 'buzz', teamId: t.id } });
      res.json(getView(session)); return;
    }
    res.status(400).json({ error: 'Неизвестный сценарий репетиции.' });
  });
  io.use((socket, next) => { const token = typeof socket.handshake.auth.token === 'string' ? socket.handshake.auth.token : ''; const session = store.authenticate(token); if (!session || !games.has(session.gameId)) { next(new Error('AUTH_REQUIRED')); return; } socket.data.session = session; socket.data.preview = socket.handshake.auth.preview === true; next(); });
  io.on('connection', socket => {
    const session: Session = socket.data.session; let windowStart = Date.now(); let count = 0;
    connected(session, true); broadcast(session.gameId);
    socket.on('command', (packet: unknown, ack: (result: CommandResult) => void) => {
      if (typeof ack !== 'function') return;
      if (!store.authenticate(String(socket.handshake.auth.token))) { ack({ ok: false, code: 'AUTH_REQUIRED', error: 'Доступ отозван.' }); socket.disconnect(); return; }
      if (Date.now() - windowStart > 1000) { windowStart = Date.now(); count = 0; }
      if (++count > 20) { ack({ ok: false, code: 'RATE_LIMIT', error: 'Слишком много действий. Подождите секунду.' }); return; }
      ack(processCommand(session, packet, socket));
    });
    socket.on('disconnect', () => {
      const others = socketsFor(session.gameId).filter(s => s.id !== socket.id);
      if (!others.some(s => s.data.session.actor.id === session.actor.id)) connected(session, false);
      if (session.actor.role === 'tv' && primaryTV.get(session.gameId) === session.actor.id && !others.some(s => s.data.session.actor.id === session.actor.id && !s.data.preview)) {
        primaryTV.delete(session.gameId); const g = games.get(session.gameId)!; g.state.audioReady = false;
        if (['playing', 'buzz-open'].includes(g.state.phase)) { g.state.resumePhase = 'question-ready'; g.state.phase = 'technical-pause'; g.state.deadline = null; g.state.revision++; g.state.events.push({ id: randomUUID(), at: Date.now(), type: 'technical-pause', text: 'Телевизор потерял связь. Восстановите эфир и повторите фрагмент.' }); }
        persist(session.gameId);
      }
      broadcast(session.gameId);
    });
  });
  const tick = setInterval(() => {
    for (const [id, g] of games) try {
      const next = applyCommand(g.state, { type: 'tick' }, { id: 'server', role: 'admin', name: 'Сервер' }, g.scenario, Date.now());
      if (next.revision !== g.state.revision) { g.state = next; persist(id); broadcast(id); }
    } catch (error) { if (!options.quiet) console.error('Ошибка таймера:', error instanceof Error ? error.message : error); }
  }, options.tickMs || 250); tick.unref();
  const dist = resolve('dist');
  app.use(express.static(dist, { index: 'index.html', maxAge: 0 }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Такого действия нет.' }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => { res.status(400).json({ error: error instanceof Error ? error.message.slice(0, 500) : 'Не удалось обработать запрос.' }); });
  return {
    app, server, io, store, games, credentials,
    async start(port = options.port ?? Number(process.env.PORT || 2027), host = '0.0.0.0') {
      await new Promise<void>(resolve => server.listen(port, host, resolve));
      const actualPort = (server.address() as { port: number }).port;
      const lan = Object.values(networkInterfaces()).flat().find(n => n && n.family === 'IPv4' && !n.internal)?.address || '127.0.0.1';
      address = process.env.NYB_PUBLIC_URL || `http://${lan}:${actualPort}`;
      if (!options.quiet) console.log(`\nПолярный сигнал · NEW YEAR BATTLE 2027\nТелефоны и телевизор: ${address}\nНа этом ноутбуке: http://localhost:${actualPort}\nАдминистратор: ${credentials.admin}\nВедущие: ${credentials.host}\nТелевизор: ${credentials.tv}\nКод команд: ${credentials.join}\nКоды сохранены только локально: ${credentialsFile}\n`);
      return { port: actualPort, url: `http://127.0.0.1:${actualPort}`, lanUrl: address };
    },
    async close() { clearInterval(tick); await new Promise<void>(resolve => io.close(() => resolve())); if (server.listening) await new Promise<void>(resolve => server.close(() => resolve())); store.close(); },
  };
}
async function limitedZipFile(file: JSZip.JSZipObject, max: number): Promise<Buffer> {
  return await new Promise((resolve, reject) => {
    const chunks: Buffer[] = []; let length = 0; const stream = file.nodeStream('nodebuffer') as import('node:stream').Readable;
    stream.on('data', chunk => { length += chunk.length; if (length > max) { stream.destroy(new Error('Файл в архиве слишком большой.')); return; } chunks.push(chunk); });
    stream.on('end', () => resolve(Buffer.concat(chunks))); stream.on('error', reject);
  });
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const show = createShowServer(); await show.start();
  const stop = async () => { await show.close(); process.exit(0); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
