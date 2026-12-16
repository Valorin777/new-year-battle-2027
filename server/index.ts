import { restoreAnswerClock } from '../shared/answer-clock';
import express from 'express';
import helmet from 'helmet';
import multer from 'multer';
import { rateLimit } from 'express-rate-limit';
import { Server as SocketServer, type Socket } from 'socket.io';
import { createServer } from 'node:http';
import { randomBytes, randomUUID, timingSafeEqual, createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync, chmodSync, createReadStream, createWriteStream } from 'node:fs';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { resolve, join, basename } from 'node:path';
import { networkInterfaces } from 'node:os';
import { pathToFileURL } from 'node:url';
import JSZip from 'jszip';
import { ZodError } from 'zod';
import { Store } from './store';
import { chooseLanAddress } from './network';
import { recycle } from './recycle';
import { commandSchema, joinSchema, loginSchema, metadataSchema, scenarioSchema, validateSnapshot } from '../shared/schema';
import { createGame, applyCommand, currentQuestion, viewFor } from '../engine/index';
import { defaultScenario } from './content';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { Actor, AuthSession, CommandEnvelope, CommandResult, GameState, GameView, MediaRecord, Question, Scenario, ServerHealth } from '../shared/model';

type Session = Omit<AuthSession, 'token'>;
type AuthRequest = express.Request & { session: Session };
const sessionOf = (req: express.Request): Session => (req as unknown as AuthRequest).session;
interface Options { dataDir?: string; port?: number; quiet?: boolean; adminPassword?: string; hostPassword?: string; tvPassword?: string; joinCode?: string; tickMs?: number; scenario?: Scenario }
const trusted = (role: string) => role === 'admin' || role === 'host';
const secureEqual = (a: string, b: string) => timingSafeEqual(createHash('sha256').update(a).digest(), createHash('sha256').update(b).digest());
const captureError = (error: unknown) => ({ ok: false as const, error: error instanceof Error ? error.message : 'Не удалось выполнить действие.', code: (error as { code?: string })?.code || 'INVALID_ACTION' });
const undoable = new Set(['buzz', 'answer', 'adjustScore', 'hint', 'next', 'skip', 'replay', 'ability', 'special', 'scene', 'setTeam', 'assignCaptain', 'finale', 'start']);
const MAX_MEDIA_BYTES = 96 * 1024 * 1024;
const MAX_PACKAGE_BYTES = 512 * 1024 * 1024;
const MAX_PACKAGE_MEDIA_BYTES = 500 * 1024 * 1024;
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
function safeMediaName(name: unknown): string {
  if (typeof name !== 'string') throw new Error('В медиапакете отсутствует имя файла.');
  let value = name;
  if (/^[\u0000-\u00ff]+$/.test(value) && /[\u00c2-\u00f4]/.test(value)) {
    const decoded = Buffer.from(value, 'latin1').toString('utf8'); if (!decoded.includes('\ufffd')) value = decoded;
  }
  return basename(value.replace(/\\/g, '/')).normalize('NFC').replace(/[\x00-\x1f]/g, '').slice(0, 160) || 'Без названия';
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
  for (const [id, mode, scenario] of [['live', 'live', options.scenario || defaultScenario], ['rehearsal', 'rehearsal', rehearsalScenario]] as const) {
    const savedGame = store.load(id); const game = savedGame || { state: createGame(structuredClone(scenario), mode, id), scenario: structuredClone(scenario) };
    game.state.teams.forEach(team => team.members.forEach(member => { member.connected = false; }));
    game.state.audioReady = false;
    if (savedGame && !['intro','lobby','results','paused','technical-pause'].includes(game.state.phase)) {
      const state = game.state; const target = ['playing','buzz-open'].includes(state.phase) || state.phase === 'reveal' && state.audioEndedAt == null ? 'question-ready' : state.phase;
      state.resumePhase = target; state.phase = 'technical-pause'; state.deadline = target === 'question-ready' || state.deadline === null ? null : Math.max(0,state.deadline-Date.now()); state.settings.autopilot = false;
      if (target === 'question-ready') { state.capturedTeamId = null; state.audioStartedAt = null; state.audioEndedAt = null; state.audioCueId = randomUUID(); }
    }
    if (savedGame) game.state.revision++;
    game.scenario.settings=structuredClone(game.state.settings);
    games.set(id, game); store.save(game.state, game.scenario);
  }
  const app = express(); const server = createServer(app); let address = '';
  const localHosts = new Set(['localhost', '127.0.0.1', '::1', ...Object.values(networkInterfaces()).flat().filter(Boolean).map(n => n!.address)]);
  const extraOrigins = (process.env.NYB_ALLOWED_ORIGINS || 'https://valorin777.github.io').split(',').map(o => o.trim());
  if (process.env.NYB_PUBLIC_URL) { try { const url = new URL(process.env.NYB_PUBLIC_URL); if (!['http:', 'https:'].includes(url.protocol)) throw new Error(); extraOrigins.push(url.origin); } catch { throw new Error('В NYB_PUBLIC_URL должен быть полный адрес http:// или https://.'); } }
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
    res.setHeader('Access-Control-Allow-Headers', 'Authorization,Content-Type,X-Show-Client,X-Show-Preview,If-None-Match,apikey,Range'); res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,PATCH,DELETE,OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'ETag,Content-Length,Content-Range,Accept-Ranges');
    if (req.method === 'OPTIONS') { res.sendStatus(204); return; } next();
  });
  app.use(express.json({ limit: '2mb' }));
  const io = new SocketServer(server, { maxHttpBufferSize: 64 * 1024, cors: { origin: (origin, cb) => cb(null, originAllowed(origin)) }, allowRequest: (request, callback) => callback(null, originAllowed(request.headers.origin)), perMessageDeflate: false });
  const primaryTV = new Map<string, string>();
  const commandRates = new Map<string, { started: number; count: number }>();
  const runtimeActor = (session: Session): Actor => {
    const actor = { ...session.actor };
    if (actor.teamId) actor.role = games.get(session.gameId)?.state.teams.find(t => t.id === actor.teamId)?.captainId === actor.id ? 'captain' : 'spectator';
    return actor;
  };
  const socketsFor = (id: string) => [...io.sockets.sockets.values()].filter(s => s.data.session?.gameId === id);
  const needsAudio = (q: Question) => !q.image && q.kind !== 'quote' || !!q.mediaId;
  function mediaProblem(q: Question | null, gameId: string): string | null {
    if (!q || !needsAudio(q)) return null;
    const media = q.mediaId ? store.getMedia(q.mediaId, gameId) : null;
    if (!media || media.record.kind !== 'audio' || !media.record.valid || !existsSync(media.path) || !media.record.duration) return 'Для этого задания нет проверенного аудио. Загрузите файл в медиатеку или пропустите задание.';
    if (q.start + Math.max(...q.durations) * q.playbackRate > media.record.duration + .05) return 'Фрагмент выходит за границы записи. Исправьте начало в аудиоредакторе.';
    return null;
  }
  function health(id: string, actor?: Actor): ServerHealth {
    const game = games.get(id)!; const sockets = socketsFor(id); const questions = game.scenario.rounds.flatMap(r => r.questions).filter(q => q.enabled);
    const readyQuestions = questions.filter(q => game.state.mode === 'rehearsal' && !q.mediaId || !mediaProblem(q, id)).length;
    return { online: true, tvConnected: sockets.some(s => s.data.session.actor.role === 'tv' && !s.data.preview), tvAudioReady: game.state.audioReady, hostCount: new Set(sockets.filter(s => trusted(s.data.session.actor.role)).map(s => s.data.session.actor.id)).size, captainCount: game.state.teams.filter(t => t.members.some(m => m.id === t.captainId && m.connected)).length, serverTime: Date.now(), serverUrl: address, ...(actor && (trusted(actor.role) || actor.role === 'tv') ? { joinCode: credentials.join } : {}), missingMedia: questions.length - readyQuestions, readyQuestions, totalQuestions: questions.length };
  }
  function getView(session: Session): GameView {
    const actor = runtimeActor(session); const game = games.get(session.gameId)!;
    const view = viewFor(game.state, game.scenario, actor, health(session.gameId, actor));
    const q = currentQuestion(game.state, game.scenario);
    if (view.question && q) {
      view.question.mediaReady = game.state.mode === 'rehearsal' && !q.mediaId || !mediaProblem(q, session.gameId);
      if (view.question.cue?.answerReveal && q.mediaId) {
        const duration = store.getMedia(q.mediaId, session.gameId)?.record.duration;
        if (duration) view.question.cue.duration = Math.max(.1, Math.min(view.question.cue.duration, (duration - q.start) / q.playbackRate));
      }
    }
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
    if (packet.command.type !== 'audioClaim' && store.command(session.gameId, actor.id, packet.id)) return { ok: true, duplicate: true, view: getView(session) };
    const rateKey = session.gameId + ':' + actor.id;
    const rate = commandRates.get(rateKey);
    if (!rate || Date.now() - rate.started > 1000) commandRates.set(rateKey, { started: Date.now(), count: 1 });
    else if (++rate.count > (trusted(actor.role) || actor.role === 'tv' ? 60 : 20)) return { ok: false, code: 'RATE_LIMIT', error: 'Слишком много действий. Подождите секунду.' };
    if (packet.command.type === 'tick') return { ok: false, code: 'FORBIDDEN', error: 'Таймером управляет сервер.' };
    if (packet.expectedRevision !== undefined && packet.expectedRevision !== game.state.revision && !['buzz', 'submitAnswer', 'reaction', 'audioClaim', 'audioReady', 'audioEnded', 'ready', 'pause'].includes(packet.command.type)) return { ok: false, code: 'CONFLICT', error: 'Состояние уже изменил другой ведущий. Экран обновлён — повторите действие.', view: getView(session) };
    if (['audioClaim','audioReady','audioEnded'].includes(packet.command.type)) {
      if (actor.role !== 'tv' || !socket || socket.data.preview) return { ok: false, code: 'FORBIDDEN', error: 'Аудио подтверждает только подключённый эфирный телевизор.' };
      if (!packet.command.cueId || packet.command.cueId !== game.state.audioCueId) return { ok: false, code: 'STALE_CUE', error: 'Подтверждение относится к другому аудиофрагменту.', view: getView(session) };
      if (packet.command.type === 'audioClaim' && !['question-ready','playing',...(game.state.resolved?['reveal']:[])].includes(game.state.phase)) return { ok: false, code: 'INVALID_PHASE', error: 'Этот аудиофрагмент уже не ожидает запуска.', view: getView(session) };
      const current = primaryTV.get(session.gameId);
      if (current && current !== socket.id && io.sockets.sockets.has(current)) return { ok: false, code: 'TV_BUSY', error: 'Аудио уже воспроизводит другой телевизор.' };
      if (packet.command.type === 'audioClaim') { primaryTV.set(session.gameId, socket.id); return { ok: true, view: getView(session) }; }
      if (packet.command.ready !== false && ['question-ready', 'playing'].includes(game.state.phase)) primaryTV.set(session.gameId, socket.id);
    }
    if (packet.command.type === 'setTeam' && packet.command.avatarId) {
      const avatar = store.getMedia(packet.command.avatarId, session.gameId);
      if (!avatar || avatar.record.kind !== 'image') return { ok: false, code: 'INVALID_AVATAR', error: 'Выберите загруженное изображение команды.' };
    }
    if (packet.command.type === 'play' && (game.state.mode === 'live' || currentQuestion(game.state, game.scenario)?.mediaId)) {
      const q = currentQuestion(game.state, game.scenario);
      const problem = mediaProblem(q, session.gameId);
      if (problem) return { ok: false, code: 'MEDIA_MISSING', error: problem, view: getView(session) };
    }
    const before = structuredClone(game.state);
    const beforeScenario = structuredClone(game.scenario);
    try {
      store.transaction(() => {
        if (packet.command.type === 'undo') {
          if (!trusted(actor.role)) throw new Error('Отменять действия может только ведущий.');
          const entry = store.popUndo(game.state.id); if (!entry) throw new Error('Нет действий для отмены.');
          const previous = entry.state;
          previous.revision = game.state.revision + 1;
          previous.teams.forEach(t => { const latest = game.state.teams.find(x => x.id === t.id); if (latest) { t.members = structuredClone(latest.members); if (entry.commandType !== 'assignCaptain') t.captainId = latest.captainId; t.members.forEach(m => { m.role = m.id === t.captainId ? 'captain' : 'spectator'; }); } });
          if (previous.deadline !== null && previous.phase === 'answering') previous.deadline = Date.now() + previous.settings.answerSeconds * 1000;
          if (previous.phase === 'playing') { previous.phase = 'question-ready'; previous.audioReady = false; previous.audioCueId = randomUUID(); previous.deadline = null; }
          previous.events = [...previous.events.slice(-159), { id: randomUUID(), at: Date.now(), type: 'undo', text: 'Ведущий отменил последнее действие.' }];
          game.state = previous;
        } else {
          game.state = applyCommand(game.state, packet.command, actor, game.scenario, Date.now());
          if (packet.command.type === 'reset') {
            store.backup(before, beforeScenario);
            store.clearUndo(session.gameId);
            if (packet.command.clearPlayers) for (const team of before.teams) for (const member of team.members) store.revoke(member.id);
          }
          if (undoable.has(packet.command.type) && game.state.revision !== before.revision) store.pushUndo(before, packet.command.type);
        }
        game.scenario.settings = structuredClone(game.state.settings);
        persist(session.gameId); store.recordCommand(session.gameId, actor.id, packet.id, { ok: true, actor: { id: actor.id, role: actor.role, name: actor.name }, command: packet.command, event: game.state.events.at(-1) });
        if (game.state.phase === 'results' && game.state.startedAt) store.archive(game.state, game.scenario);
      });
      if (packet.command.type === 'reset' && packet.command.clearPlayers) {
        for (const s of socketsFor(session.gameId)) if (s.data.session.actor.teamId) { s.emit('revoked'); s.disconnect(); }
      }
      broadcast(session.gameId); return { ok: true, view: getView(session) };
    } catch (error) { game.state = before; game.scenario = beforeScenario; return { ...captureError(error), view: getView(session) }; }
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
  app.get('/api/tour/scenario', auth, staff, (req, res) => res.json(getGame(req).scenario));
  app.post('/api/command', auth, (req, res) => res.json(processCommand((req as AuthRequest).session, req.body)));
  app.post('/api/tv-session', auth, staff, (req, res) => res.json(store.session({ id: randomUUID(), role: 'tv', name: 'Эфирный экран' }, (req as AuthRequest).session.gameId)));
  app.post('/api/rehearsal/session', auth, staff, (req, res) => {
    const session = sessionOf(req); if (session.gameId !== 'rehearsal') { res.status(403).json({ error: 'Виртуальные капитаны доступны только в репетиции.' }); return; }
    const game = getGame(req); const team = game.state.teams.find(t => t.id === req.body?.teamId);
    if (!team) { res.status(400).json({ error: 'Выберите команду из репетиции.' }); return; }
    if (!team.captainId) { team.captainId = `virtual-${team.id}`; team.members.push({ id: team.captainId, name: 'Виртуальный капитан', role: 'captain', connected: false }); game.state.revision++; persist(game.state.id); }
    const name = team.members.find(m => m.id === team.captainId)?.name || 'Виртуальный капитан';
    res.json(store.session({ id: team.captainId, role: 'captain', teamId: team.id, name }, game.state.id));
  });
  app.get('/api/media/:id', auth, (req, res) => {
    const session = (req as AuthRequest).session; const media = store.getMedia(String(req.params.id), session.gameId);
    if (!media) { res.status(404).json({ error: 'Файл не найден.' }); return; }
    const actor = runtimeActor(session);
    if (media.record.kind === 'audio' && !trusted(actor.role) && actor.role !== 'tv') { res.status(403).json({ error: 'Аудио доступно только телевизору и ведущим.' }); return; }
    res.setHeader('Content-Type', media.record.mime); res.setHeader('X-Content-Type-Options', 'nosniff'); res.sendFile(media.path, { dotfiles: 'allow' });
  });
  app.use('/api/admin', auth, admin);
  app.get('/api/admin/scenario', (req, res) => res.json(getGame(req).scenario));
  app.get('/api/admin/audit', (req, res) => res.json(store.audit(sessionOf(req).gameId)));
  function replaceScenario(req: express.Request, scenario: unknown, resolveImportedIds = false) {
    const game = getGame(req); const parsed = scenarioSchema.parse(scenario) as Scenario;
    if (req.body?.expectedRevision !== undefined && req.body.expectedRevision !== game.state.revision) throw Object.assign(new Error('Сценарий уже изменился на другом устройстве. Обновите данные сервера перед сохранением.'), { status: 409 });
    if (!['intro', 'lobby', 'paused', 'technical-pause', 'break', 'results'].includes(game.state.phase)) throw new Error('Поставьте игру на паузу перед изменением сценария.');
    if (resolveImportedIds) for (const q of [...parsed.rounds.flatMap(r => r.questions), ...parsed.reserves, ...parsed.tieBreakers]) if (q.mediaId) q.mediaId = store.resolveMediaId(game.state.id, q.mediaId);
    const state = structuredClone(game.state);
    state.settings = structuredClone(parsed.settings);
    state.roundIndex = Math.min(state.roundIndex, parsed.rounds.length - 1);
    state.questionIndex = Math.min(state.questionIndex, parsed.rounds[state.roundIndex].questions.filter(q => q.enabled).length - 1);
    state.tieBreakerIndex = state.tieBreakerIndex === null || parsed.tieBreakers[state.tieBreakerIndex] ? state.tieBreakerIndex : null;
    state.audioReady = false; state.audioCueId = randomUUID(); state.revision++;
    if (['paused', 'technical-pause'].includes(state.phase)) { state.resumePhase = 'question-ready'; state.capturedTeamId = null; state.audioStartedAt = null; state.deadline = null; }
    store.transaction(() => { store.backup(game.state, game.scenario); store.save(state, parsed); store.recordCommand(state.id, sessionOf(req).actor.id, randomUUID(), { ok: true, actor: sessionOf(req).actor, command: { type: 'saveScenario' }, event: { text: 'Администратор сохранил сценарий', at: Date.now() } }); });
    game.scenario = parsed; game.state = state; return parsed;
  }
  app.put('/api/admin/scenario', (req, res) => { const scenario = replaceScenario(req, req.body.scenario ?? req.body); broadcast(sessionOf(req).gameId); res.json(scenario); });
  app.post('/api/admin/import', (req, res) => { const scenario = replaceScenario(req, req.body.scenario ?? req.body, true); broadcast(sessionOf(req).gameId); res.json(scenario); });
  app.get('/api/admin/export', (req, res) => res.json(getGame(req).scenario));
  app.get('/api/admin/snapshot', (req, res) => { const game = getGame(req); res.json({ schemaVersion: 1, exportedAt: Date.now(), scenario: game.scenario, state: game.state }); });
  app.post('/api/admin/snapshot', (req, res) => {
    const game = getGame(req); const snapshot = validateSnapshot(req.body.snapshot ?? req.body);
    if (req.body.expectedRevision !== undefined && req.body.expectedRevision !== game.state.revision) { res.status(409).json({ error: 'Состояние уже изменилось. Обновите игру перед восстановлением.' }); return; }
    const state = snapshot.state; restoreAnswerClock(state, Date.now(), snapshot.exportedAt); state.id = game.state.id; state.mode = game.state.mode; state.revision = game.state.revision + 1;
    for (const q of [...snapshot.scenario.rounds.flatMap(r => r.questions), ...snapshot.scenario.reserves, ...snapshot.scenario.tieBreakers]) if (q.mediaId) q.mediaId = store.resolveMediaId(game.state.id, q.mediaId);
    state.teams.forEach(t => { if (t.avatarId) t.avatarId = store.resolveMediaId(game.state.id, t.avatarId); });
    state.teams.forEach(team => { const current = game.state.teams.find(t => t.id === team.id)!; team.members = structuredClone(current.members); team.captainId = current.captainId; team.ready = current.ready; });
    const target = state.phase === 'paused' || state.phase === 'technical-pause' ? state.resumePhase ?? 'question-ready' : state.phase;
    state.resumePhase = ['playing', 'buzz-open'].includes(target) ? 'question-ready' : target; state.phase = 'technical-pause'; state.audioReady = false; state.audioStartedAt = null; state.audioCueId = randomUUID(); state.settings.autopilot = false;
    state.deadline = state.resumePhase === 'answering' ? state.settings.answerSeconds * 1000 : state.resumePhase === 'break' ? state.settings.breakSeconds * 1000 : ['countdown', 'final-countdown'].includes(state.resumePhase) ? state.settings.countdownSeconds * 1000 : null;
    if (state.resumePhase === 'question-ready') state.capturedTeamId = null;
    state.events = [...state.events.slice(-159), { id: randomUUID(), at: Date.now(), type: 'restore', text: 'Восстановлен снимок игры. Проверьте звук и команды перед продолжением.' }];
    snapshot.scenario.settings = structuredClone(state.settings);
    store.transaction(() => { store.backup(game.state, game.scenario); store.save(state, snapshot.scenario); store.recordCommand(state.id, sessionOf(req).actor.id, randomUUID(), { ok: true, actor: sessionOf(req).actor, command: { type: 'restoreSnapshot' }, event: state.events.at(-1) }); });
    games.set(state.id, { state, scenario: snapshot.scenario }); broadcast(state.id); res.json(getView(sessionOf(req)));
  });
  app.get('/api/admin/media', (req, res) => res.json(store.media(sessionOf(req).gameId)));
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_MEDIA_BYTES, files: 1, fields: 5 } });
  const packageUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PACKAGE_BYTES, files: 1, fields: 5 } });
  const uploadImage = multer({ storage: multer.memoryStorage(), limits: { fileSize: 8 * 1024 * 1024, files: 1, fields: 3 } });
  const avatarLimit = rateLimit({ windowMs: 60_000, limit: req => trusted(runtimeActor(sessionOf(req)).role) ? 30 : 6, keyGenerator: req => sessionOf(req).actor.id, standardHeaders: true, legacyHeaders: false, message: { error: 'Слишком много загрузок аватара. Подождите минуту.' } });
  function acceptUpload(file: Express.Multer.File | undefined, gameId: string, imageOnly = false) {
    if (!file) throw new Error('Выберите файл.');
    const detected = sniff(file.buffer); if (!detected || imageOnly && detected.kind !== 'image') throw new Error('Формат файла не поддерживается. Используйте MP3, WAV, FLAC, OGG, M4A, JPEG, PNG или WebP.');
    const id = randomUUID(); const path = join(mediaDir, id);
    const record: MediaRecord = { id, name: safeMediaName(file.originalname), mime: detected.mime, kind: detected.kind, bytes: file.buffer.length, duration: null, peaks: [], createdAt: Date.now(), valid: detected.kind === 'image' };
    writeFileSync(path, file.buffer, { mode: 0o600 });
    try { store.putMedia(record, path, gameId); } catch (error) { recycle(path, dataDir); throw error; }
    return record;
  }
  app.post('/api/admin/media', upload.single('file'), (req, res) => { const record = acceptUpload(req.file, sessionOf(req).gameId); broadcast(sessionOf(req).gameId); res.json(record); });
  app.post('/api/avatar', auth, (req, res, next) => { const role = runtimeActor(sessionOf(req)).role; if (!trusted(role) && role !== 'captain') { res.status(403).json({ error: 'Загрузить аватар может капитан.' }); return; } next(); }, avatarLimit, uploadImage.single('file'), (req, res) => res.json(acceptUpload(req.file, sessionOf(req).gameId, true)));
  app.patch('/api/admin/media/:id', (req, res) => {
    const gameId = sessionOf(req).gameId; const media = store.getMedia(String(req.params.id), gameId); if (!media) { res.status(404).json({ error: 'Файл не найден.' }); return; }
    if (media.record.kind !== 'audio') { res.status(400).json({ error: 'Аудиометаданные применяются только к звуковым файлам.' }); return; }
    const data = metadataSchema.parse(req.body); const record = { ...media.record, ...data }; store.putMedia(record, media.path, gameId); broadcast(gameId); res.json(record);
  });
  app.delete('/api/admin/media/:id', (req, res) => {
    const id = String(req.params.id); const media = store.getMedia(id, sessionOf(req).gameId);
    if (!media) { res.sendStatus(204); return; }
    if ([...games.values()].some(g => { const q = currentQuestion(g.state, g.scenario); return q?.mediaId && store.getMedia(q.mediaId, g.state.id)?.record.id === media.record.id && !['intro', 'lobby', 'paused', 'technical-pause', 'results'].includes(g.state.phase); })) { res.status(409).json({ error: 'Этот файл используется в эфире. Сначала поставьте шоу на паузу.' }); return; }
    recycle(media.path, dataDir); store.removeMedia(media.record.id); broadcast(sessionOf(req).gameId); res.sendStatus(204);
  });
  app.post('/api/admin/backup', (req, res) => { const g = getGame(req); res.json(store.backup(g.state, g.scenario)); });
  app.get('/api/admin/backups', (req, res) => res.json(store.backups((req as AuthRequest).session.gameId)));
  app.post('/api/admin/restore', (req, res) => {
    const g = getGame(req); const backup = store.restore(g.state.id, String(req.body.id)); if (!backup) { res.status(404).json({ error: 'Резервная копия не найдена.' }); return; }
    const state=backup.state; restoreAnswerClock(state, Date.now(), backup.at); state.revision=g.state.revision+1; state.audioReady=false; state.audioStartedAt=null; state.audioEndedAt=null; state.audioCueId=randomUUID(); state.settings.autopilot=false;
    const target=['paused','technical-pause'].includes(state.phase)?state.resumePhase??'question-ready':state.phase;
    state.resumePhase=['playing','buzz-open'].includes(target)?'question-ready':target; state.phase='technical-pause';
    state.deadline=state.resumePhase==='answering'?state.settings.answerSeconds*1000:state.resumePhase==='break'?state.settings.breakSeconds*1000:['countdown','final-countdown'].includes(state.resumePhase)?state.settings.countdownSeconds*1000:null;
    if(state.resumePhase==='question-ready')state.capturedTeamId=null;
    backup.state.teams.forEach(t => { const latest = g.state.teams.find(x => x.id === t.id); if (latest) { t.members = latest.members; t.captainId = latest.captainId; t.ready=latest.ready; } });
    backup.scenario.settings=structuredClone(state.settings);
    store.transaction(() => { store.backup(g.state, g.scenario); store.save(backup.state, backup.scenario); });
    games.set(g.state.id, backup); broadcast(g.state.id); res.json(getView((req as AuthRequest).session));
  });
  app.get('/api/admin/history', (req, res) => res.json(store.history(sessionOf(req).gameId)));
  app.post('/api/admin/revoke', (req, res) => {
    const id = String(req.body.memberId); const g = getGame(req);
    if (!g.state.teams.some(t => t.members.some(m => m.id === id))) { res.status(404).json({ error: 'Участник не найден в этой игре.' }); return; }
    store.revoke(id);
    for (const t of g.state.teams) { t.members = t.members.filter(m => m.id !== id); if (t.captainId === id) { t.captainId = null; t.ready = false; } }
    for (const s of socketsFor(g.state.id)) if (s.data.session.actor.id === id) { s.emit('revoked'); s.disconnect(); }
    g.state.revision++; persist(g.state.id); broadcast(g.state.id); res.json({ ok: true });
  });
  app.get('/api/admin/package', async (req, res) => {
    const g = getGame(req); const records = store.media(g.state.id); const zip = new JSZip();
    if (records.length > 200 || records.reduce((sum, record) => sum + record.bytes, 0) > MAX_PACKAGE_MEDIA_BYTES) throw new Error('В один пакет помещается до 200 файлов и 500 МБ медиа. Уберите ненужные файлы или экспортируйте сценарий отдельно.');
    zip.file('manifest.json', JSON.stringify({ schemaVersion: 1, scenario: g.scenario, media: records }, null, 2));
    for (const record of records) { const media = store.getMedia(record.id, g.state.id)!; if (!existsSync(media.path)) throw new Error('Часть медиа отсутствует на диске. Восстановите файл перед экспортом.'); zip.file(`media/${record.id}`, createReadStream(media.path)); }
    res.setHeader('Content-Type', 'application/zip'); res.setHeader('Content-Disposition', 'attachment; filename="new-year-battle-mediapack.zip"');
    zip.generateNodeStream({ type: 'nodebuffer', streamFiles: true, compression: 'STORE' }).on('error', () => res.destroy()).pipe(res);
  });
  app.post('/api/admin/package', packageUpload.single('file'), async (req, res) => {
    if (!req.file) throw new Error('Выберите ZIP-пакет.');
    const zip = await JSZip.loadAsync(req.file.buffer, { checkCRC32: false });
    if (Object.keys(zip.files).length > 250) throw new Error('В пакете слишком много файлов.');
    const manifestFile = zip.file('manifest.json'); if (!manifestFile) throw new Error('В пакете нет manifest.json.');
    const manifestText = await limitedZipFile(manifestFile, 2 * 1024 * 1024);
    const manifest = JSON.parse(manifestText.toString()); const scenario = scenarioSchema.parse(manifest.scenario) as Scenario;
    const imported: { record: MediaRecord; path: string; oldId: string }[] = []; let total = 0;
    if (!Array.isArray(manifest.media) || manifest.media.length > 200) throw new Error('Неверный список медиа.');
    const oldIds = new Set<string>(); const written: string[] = [];
    try { for (const old of manifest.media) {
      if (typeof old.id !== 'string' || !/^[\w-]{1,100}$/.test(old.id)) throw new Error('Неверный идентификатор медиа.');
      if (oldIds.has(old.id)) throw new Error('В пакете повторяется идентификатор медиа.'); oldIds.add(old.id);
      const file = zip.file(`media/${old.id}`); if (!file) throw new Error('В пакете отсутствует медиафайл.');
      const id = randomUUID(); const path = join(mediaDir, id); written.push(path);
      const data = await zipFileToDisk(file, path, Math.min(MAX_MEDIA_BYTES, MAX_PACKAGE_MEDIA_BYTES - total)); total += data.bytes;
      const format = sniff(data.head); if (!format) throw new Error('В пакете есть неподдерживаемый медиафайл.');
      const duration = typeof old.duration === 'number' && Number.isFinite(old.duration) && old.duration > 0 && old.duration <= 86400 ? old.duration : null;
      const record: MediaRecord = { id, name: safeMediaName(old.name), mime: format.mime, kind: format.kind, bytes: data.bytes, duration, peaks: Array.isArray(old.peaks) ? old.peaks.slice(0, 4000).map((n: unknown) => Math.min(1, Math.max(0, Number(n) || 0))) : [], valid: format.kind === 'image' || !!old.valid && duration !== null, createdAt: Date.now() };
      imported.push({ record, path, oldId: old.id });
    }
    const mapping = new Map(imported.map(x => [x.oldId, x.record.id]));
    for (const q of [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers]) if (q.mediaId) q.mediaId = mapping.get(q.mediaId) || null;
      store.transaction(() => { for (const item of imported) { store.putMedia(item.record, item.path, sessionOf(req).gameId); store.aliasMedia(sessionOf(req).gameId, item.oldId, item.record.id); } replaceScenario(req, scenario); });
    } catch (error) { for (const path of written) recycle(path, dataDir); const saved = store.load(sessionOf(req).gameId); if (saved) games.set(saved.state.id, saved); throw error; }
    broadcast(sessionOf(req).gameId); res.json({ scenario, imported: imported.length });
  });
  app.post('/api/rehearsal/simulate', auth, staff, (req, res) => {
    const session = (req as AuthRequest).session;
    if (session.gameId !== 'rehearsal') { res.status(403).json({ error: 'Симуляция доступна только в отдельной репетиции.' }); return; }
    const g = getGame(req); const action = String(req.body.action); const teamId = String(req.body.teamId || g.state.teams[0].id);
    const before = structuredClone(g.state);
    const actor: Actor = { id: 'simulation', role: 'admin', name: 'Симулятор репетиции' };
    const virtualTV: Actor = { id: 'virtual-tv', role: 'tv', name: 'Виртуальный телевизор' };
    const run = (command: CommandEnvelope['command'], who = actor) => { g.state = applyCommand(g.state, command, who, g.scenario); };
    if (action === 'connect') { for (const t of g.state.teams) { const id = t.captainId || `bot-${t.id}`; if (!t.members.some(m => m.id === id)) t.members.push({ id, name: 'Виртуальный капитан', role: 'captain', connected: true }); t.captainId = id; t.ready = true; t.members.forEach(m => { m.connected = true; m.role = m.id === id ? 'captain' : 'spectator'; }); } g.state.revision++; persist(g.state.id); broadcast(g.state.id); res.json(getView(session)); return; }
    if (action === 'disconnect' || action === 'reconnect') { const t = g.state.teams.find(t => t.id === teamId); t?.members.forEach(m => { m.connected = action === 'reconnect'; }); g.state.revision++; persist(g.state.id); broadcast(g.state.id); res.json(getView(session)); return; }
    if (action === 'buzz' || action === 'simultaneous') {
      const teams = action === 'simultaneous' ? g.state.teams : g.state.teams.filter(t => t.id === teamId);
      for (const t of teams) { try { run({ type: 'buzz', teamId: t.id }, action === 'simultaneous' ? { id: t.captainId || `bot-${t.id}`, name: t.name, role: 'captain', teamId: t.id } : actor); } catch (error) { if (action !== 'simultaneous') { g.state = before; throw error; } } }
      persist(g.state.id); broadcast(g.state.id);
      res.json(getView(session)); return;
    }
    try {
      if (action === 'correct' || action === 'wrong') run({ type: 'answer', correct: action === 'correct' });
      else if (action === 'ability') { if (!['double', 'second', 'joker'].includes(req.body.ability)) throw new Error('Выберите способность из списка.'); run({ type: 'ability', teamId, ability: req.body.ability }); }
      else if (action === 'tie') { const score = Math.max(...g.state.teams.map(t => t.score)); g.state.teams.forEach(t => { t.score = score; }); run({ type: 'finale' }); }
      else if (action === 'reset') { const revision = g.state.revision; g.state = createGame(g.scenario, 'rehearsal', g.state.id); g.state.revision = revision + 1; }
      else if (action === 'full') {
        const revision = g.state.revision; g.state = createGame(g.scenario, 'rehearsal', g.state.id); g.state.revision = revision + 1; g.state.settings.autopilot = false;
        let steps = 0;
        while (g.state.phase !== 'results' && steps++ < 1000) {
          if (g.state.phase === 'question-ready') { run({ type: 'audioReady', cueId: g.state.audioCueId || undefined }, virtualTV); run({ type: 'play' }); }
          else if (g.state.phase === 'playing') run({ type: 'audioReady', cueId: g.state.audioCueId || undefined }, virtualTV);
          else if (g.state.phase === 'buzz-open') run({ type: 'buzz', teamId: g.state.tieBreakerIndex !== null ? g.state.tiedTeamIds[0] : g.state.teams[g.state.questionIndex % 3].id });
          else if (g.state.phase === 'answering') run({ type: 'answer', correct: true });
          else if (['paused', 'technical-pause'].includes(g.state.phase)) run({ type: 'resume' });
          else run({ type: 'next' });
        }
        if (steps >= 1000) throw new Error('Симуляция остановлена: превышено число переходов.');
      } else { res.status(400).json({ error: 'Неизвестный сценарий репетиции.' }); return; }
      store.transaction(() => { persist(g.state.id); if (g.state.phase === 'results' && g.state.startedAt) store.archive(g.state, g.scenario); });
      broadcast(g.state.id); res.json(getView(session)); return;
    } catch (error) { g.state = before; throw error; }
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
      if (session.actor.role === 'tv' && !socket.data.preview && (primaryTV.get(session.gameId) === socket.id || !others.some(s=>s.data.session.actor.role==='tv'&&!s.data.preview))) {
        if (primaryTV.get(session.gameId) === socket.id) primaryTV.delete(session.gameId);
        const g = games.get(session.gameId)!; g.state.audioReady = false;
        if (!['intro','lobby','question-ready','results','paused','technical-pause'].includes(g.state.phase)) {
          const state=g.state; const target=['playing','buzz-open'].includes(state.phase)||state.phase==='reveal'&&state.audioEndedAt==null?'question-ready':state.phase;
          state.resumePhase=target; state.phase='technical-pause'; state.deadline=target==='question-ready'||state.deadline===null?null:Math.max(0,state.deadline-Date.now()); state.settings.autopilot=false;
          if(target==='question-ready'){state.capturedTeamId=null;state.audioStartedAt=null;state.audioEndedAt=null;state.audioCueId=randomUUID();}
          state.revision++; state.events=[...state.events.slice(-159),{id:randomUUID(),at:Date.now(),type:'technical-pause',text:'Телевизор потерял связь. Восстановите эфир и продолжите шоу.'}];
        }
        persist(session.gameId);
      }
      broadcast(session.gameId);
    });
  });
  const tick = setInterval(() => {
    for (const [id, g] of games) try {
      const next = applyCommand(g.state, { type: 'tick' }, { id: 'server', role: 'admin', name: 'Сервер' }, g.scenario, Date.now());
      if (next.revision !== g.state.revision) {
        if (next.phase === 'playing' && (next.mode === 'live' || currentQuestion(next, g.scenario)?.mediaId)) {
          const problem = mediaProblem(currentQuestion(next, g.scenario), id);
          if (problem) { next.phase = 'technical-pause'; next.resumePhase = 'question-ready'; next.deadline = null; next.audioReady = false; next.settings.autopilot = false; next.events = [...next.events.slice(-159), { id: randomUUID(), at: Date.now(), type: 'technical-pause', text: problem }]; }
        }
        const before = g.state; const beforeScenario = structuredClone(g.scenario);
        try { store.transaction(() => { g.state = next; g.scenario.settings = structuredClone(next.settings); persist(id); if (next.phase === 'results' && next.startedAt) store.archive(next, g.scenario); }); }
        catch (error) { g.state = before; g.scenario = beforeScenario; throw error; }
        broadcast(id);
      }
      for (const [key, rate] of commandRates) if (Date.now() - rate.started > 60_000) commandRates.delete(key);
    } catch (error) { if (!options.quiet) console.error('Ошибка таймера:', error instanceof Error ? error.message : error); }
  }, options.tickMs || 250); tick.unref();
  const dist = resolve('dist');
  app.use(express.static(dist, { index: 'index.html', maxAge: 0 }));
  app.use('/api', (_req, res) => res.status(404).json({ error: 'Такого действия нет.' }));
  app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    const status = (error as { status?: number })?.status;
    let message = 'Не удалось обработать файл или запрос. Проверьте формат данных.';
    if (error instanceof ZodError) message = error.issues.find(issue => issue.code === 'custom')?.message || 'В данных есть неверные или незаполненные поля. Проверьте сценарий и настройки.';
    else if (error instanceof multer.MulterError) message = error.code === 'LIMIT_FILE_SIZE' ? 'Файл слишком большой. Лимиты: аудио — 96 МБ, аватар — 8 МБ, ZIP-пакет — 512 МБ.' : 'Загружайте по одному файлу через поле выбора файла.';
    else if ((error as { type?: string })?.type === 'entity.parse.failed') message = 'Не удалось прочитать JSON. Проверьте формат файла.';
    else if ((error as { code?: string })?.code === 'ENOENT') message = 'Файл недоступен. Проверьте медиатеку или восстановите запись.';
    else if (error instanceof Error && /[А-Яа-яЁё]/.test(error.message)) message = error.message.slice(0, 500);
    res.status(status && status >= 400 && status < 500 ? status : 400).json({ error: message });
  });
  return {
    app, server, io, store, games, credentials,
    async start(port = options.port ?? Number(process.env.PORT || 2027), host = '0.0.0.0') {
      await new Promise<void>((resolve, reject) => { const fail = (error: Error) => reject(error); server.once('error', fail); server.listen(port, host, () => { server.off('error', fail); resolve(); }); });
      const actualPort = (server.address() as { port: number }).port;
      const lan = chooseLanAddress(networkInterfaces());
      address = process.env.NYB_PUBLIC_URL || `http://${lan}:${actualPort}`;
      if (!options.quiet) console.log(`\nЁлки, это баттл! · NEW YEAR BATTLE 2027\nТелефоны и телевизор: ${address}\nНа этом ноутбуке: http://localhost:${actualPort}\nАдминистратор: ${credentials.admin}\nВедущие: ${credentials.host}\nТелевизор: ${credentials.tv}\nКод команд: ${credentials.join}\nКоды сохранены только локально: ${credentialsFile}\n`);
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
async function zipFileToDisk(file: JSZip.JSZipObject, path: string, max: number): Promise<{ bytes: number; head: Buffer }> {
  let bytes = 0; const prefix: Buffer[] = []; let prefixBytes = 0;
  const limiter = new Transform({ transform(chunk: Buffer, _encoding, callback) {
    bytes += chunk.length;
    if (bytes > max) { callback(new Error('Распакованный файл превышает лимит 96 МБ или весь медиапакет превышает 500 МБ.')); return; }
    if (prefixBytes < 65536) { const part = chunk.subarray(0, 65536 - prefixBytes); prefix.push(part); prefixBytes += part.length; }
    callback(null, chunk);
  } });
  await pipeline(file.nodeStream('nodebuffer') as Readable, limiter, createWriteStream(path, { mode: 0o600, flags: 'wx' }));
  return { bytes, head: Buffer.concat(prefix) };
}
if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const show = createShowServer(); await show.start();
  const stop = async () => { await show.close(); process.exit(0); };
  process.once('SIGINT', stop); process.once('SIGTERM', stop);
}
