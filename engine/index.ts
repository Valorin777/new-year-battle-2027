import { randomId } from '../shared/id';
import type { Actor, Achievement, AnswerReceipt, AnswerSubmission, AuditEvent, GameCommand, GameState, GameView, Mode, Phase, Question, Round, Scenario, ServerHealth, Team } from '../shared/model';
import { answerMatches, findAnswerOption } from '../shared/answer-catalog';

export class GameError extends Error {
  constructor(public code: string, message: string) { super(message); this.name = 'GameError'; }
}
function fail(code: string, message: string): never { throw new GameError(code, message); }
const isHost = (actor: Actor) => actor.role === 'host' || actor.role === 'admin';
const clone = <T>(value: T): T => structuredClone(value);
const playable = (round: Round | undefined) => round?.questions.filter(q => q.enabled) ?? [];
const activePhases: Phase[] = ['question-ready', 'playing', 'buzz-open', 'answering', 'correct', 'wrong', 'reveal', 'question-results'];
const hiddenAnswerPhases: Phase[] = ['reveal', 'question-results', 'round-results', 'break', 'final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner', 'results'];
const hostOnly = new Set(['start', 'next', 'skipIntro', 'play', 'answer', 'hint', 'reveal', 'pause', 'resume', 'skip', 'replay', 'undo', 'adjustScore', 'assignCaptain', 'special', 'scene', 'autopilot', 'reset', 'finale', 'setSettings', 'tick']);
const wordsFor = (question: Question) => question.phrase?.trim().split(/\s+/).filter(Boolean) ?? [];
const automaticAnswers = (state: GameState) => state.settings.answerMode === 'automatic';
const silentQuestion = (question: Question | null) => Boolean(question && !question.mediaId && (question.kind === 'quote' || question.image));
const answerWindowPhases: Phase[] = ['question-ready', 'playing', 'buzz-open'];
function openAutomaticAnswers(state: GameState, now: number) {
  if (!automaticAnswers(state) || state.resolved) return;
  if (state.answerOpenedAt == null) {
    state.answerOpenedAt = now;
    state.answerEligibleTeamIds = state.teams.filter(team => team.captainId && (state.tieBreakerIndex === null || state.tiedTeamIds.includes(team.id))).map(team => team.id);
  }
  state.answerHintIndex = state.hintIndex;
}
function receiptFor(answer: AnswerSubmission): AnswerReceipt {
  return { ...(answer.decision ? { decision: answer.decision } : {}), ...(answer.answerId ? { answerId: answer.answerId } : {}), text: answer.text, receivedAt: answer.receivedAt, elapsedMs: answer.elapsedMs, order: answer.order, correct: answer.correct, hintIndex: answer.hintIndex };
}
function pauseAutomaticAnswers(state: GameState, now: number) {
  if (automaticAnswers(state) && state.answerOpenedAt != null && state.answerPausedAt == null && !state.resolved) state.answerPausedAt = now;
}
function correctAnswerLabel(value: number) { const n = Math.abs(value) % 100; return n >= 11 && n <= 14 ? 'правильных ответов' : n % 10 === 1 ? 'правильный ответ' : n % 10 >= 2 && n % 10 <= 4 ? 'правильных ответа' : 'правильных ответов'; }

export function currentRound(state: GameState, scenario: Scenario): Round | null {
  if (state.tieBreakerIndex !== null) return {
    id: 'tie-break', title: 'Решающая частота', subtitle: 'Один точный ответ решает всё',
    description: 'Играют только команды с одинаковым наибольшим счётом. Первый правильный ответ приносит один решающий балл.',
    instructions: ['Отвечают только команды с равным первым счётом.', 'Один правильный ответ — один решающий балл.', 'Способности и множители здесь не действуют.'],
    hostNotes: 'Ведущий принимает узнаваемую формулировку. Если три резервных задания не разрешили ничью, объявляется общая победа.',
    multiplier: 1, questions: scenario.tieBreakers,
  };
  return scenario.rounds[state.roundIndex] ?? null;
}
export function currentQuestion(state: GameState, scenario: Scenario): Question | null {
  if (state.tieBreakerIndex !== null) return scenario.tieBreakers[state.tieBreakerIndex] ?? null;
  return playable(scenario.rounds[state.roundIndex])[state.questionIndex] ?? null;
}
export function calculatePoints(state: GameState, scenario: Scenario, teamId?: string): number {
  if (state.tieBreakerIndex !== null) return 1;
  const q = currentQuestion(state, scenario);
  const round = currentRound(state, scenario);
  const team = state.teams.find(t => t.id === teamId);
  const base = q?.pointsByHint?.[Math.min(state.hintIndex, q.pointsByHint.length - 1)] ?? Math.max(1, 5 - state.hintIndex);
  const multiplier = Math.min(4, (round?.multiplier ?? 1) * (q && q.id === state.goldenQuestionId && state.settings.golden ? 2 : 1) * (team?.doubleArmed ? 2 : 1));
  return base * multiplier;
}
function makeTeam(id: string, name: string, color: string, emblem: string, rehearsal: boolean): Team {
  const captainId = rehearsal ? `virtual-${id}` : null;
  return { id, name, color, emblem, score: 0, captainId, ready: rehearsal,
    members: rehearsal ? [{ id: captainId!, name: `Капитан ${name}`, role: 'captain', connected: true }] : [],
    abilities: { double: true, second: true, joker: true }, doubleArmed: false, secondArmed: false,
    jokerUsedOn: null, correctAnswers: 0, wrongAnswers: 0, fastestBuzz: null, roundScores: {} };
}
export function createGame(scenario: Scenario, mode: Mode, id: string = randomId()): GameState {
  const candidates = scenario.rounds.flatMap(round => playable(round).filter(q => q.goldenEligible && q.kind !== 'quote'));
  const golden = scenario.settings.golden && candidates.length ? candidates[Math.floor(Math.random() * candidates.length)]!.id : null;
  return { id, mode, revision: 0, phase: 'intro', resumePhase: null, roundIndex: 0, questionIndex: 0, hintIndex: 0,
    teams: [makeTeam('polar', 'Снежный движ', '#193C4A', 'diamond', mode === 'rehearsal'), makeTeam('citrus', 'Мандарины', '#C84A28', 'citrus', mode === 'rehearsal'), makeTeam('midnight', 'После полуночи', '#486C62', 'midnight', mode === 'rehearsal')],
    capturedTeamId: null, blockedTeamIds: [], resolved: false, audioReady: false, audioCueId: null,
    audioStartedAt: null, audioEndedAt: null, deadline: null, goldenQuestionId: golden, tieBreakerIndex: null, tiedTeamIds: [],
    events: [], achievements: [], holidayAction: null, startedAt: null, settings: clone(scenario.settings),
    winnerIds: [], lastCorrectTeamId: null, questionScores: {}, answerOpenedAt: null, answerHintIndex: 0, answerEligibleTeamIds: [], answerSubmissions: [], automaticScores: {} };
}
function addEvent(state: GameState, command: GameCommand, now: number, text: string, extra: Partial<AuditEvent> = {}) {
  state.events.push({ id: randomId(), at: now, type: command.type, text, ...extra });
  if (state.events.length > 160) state.events.splice(0, state.events.length - 160);
}
function prepare(state: GameState, scenario: Scenario) {
  state.questionStartScores = Object.fromEntries(state.teams.map(t=>[t.id,t.score]));
  state.phase = 'question-ready'; state.hintIndex = 0; state.capturedTeamId = null; state.blockedTeamIds = [];
  state.resolved = false; state.audioReady = false; state.audioStartedAt = null; state.audioEndedAt = null; state.deadline = null;
  state.lastCorrectTeamId = null; state.holidayAction = null;
  state.answerOpenedAt = null; state.answerPausedAt = null; state.answerHintIndex = 0; state.answerEligibleTeamIds = []; state.answerSubmissions = [];
  const question = currentQuestion(state, scenario);
  if (!question) fail('NO_QUESTION', 'В этом раунде нет включённых заданий. Проверьте сценарий.');
  state.audioCueId = `${state.id}:${question.id}:${state.revision + 1}:${randomId()}`;
  for (const team of state.teams) { team.secondArmed = false; team.jokerUsedOn = null; }
}
function requireQuestion(state: GameState, scenario: Scenario): Question {
  const question = currentQuestion(state, scenario);
  if (!question) return fail('NO_QUESTION', 'Сейчас нет активного задания.');
  return question;
}
function requirePhase(state: GameState, allowed: Phase[]) {
  if (!allowed.includes(state.phase)) fail('INVALID_PHASE', 'Это действие сейчас недоступно. Следуйте подсказке в пульте.');
}
function resolveTeam(state: GameState, actor: Actor, teamId: string | undefined, captainOnly = false): Team {
  const id = isHost(actor) ? teamId ?? actor.teamId : actor.teamId;
  if (!id || (teamId && teamId !== id)) return fail('FORBIDDEN', 'У вас нет права управлять этой командой.');
  const team = state.teams.find(t => t.id === id);
  if (!team) return fail('TEAM_NOT_FOUND', 'Команда не найдена.');
  if (!isHost(actor) && (actor.role !== 'captain' || team.captainId !== actor.id)) return fail('CAPTAIN_REQUIRED', 'Нажимать и управлять командой может только её капитан.');
  if (captainOnly && !isHost(actor) && actor.role !== 'captain') return fail('CAPTAIN_REQUIRED', 'Эта кнопка доступна капитану.');
  return team;
}
function nextHint(state: GameState, scenario: Scenario) {
  const q = requireQuestion(state, scenario);
  if (state.hintIndex >= Math.min(4, q.durations.length - 1)) fail('LAST_HINT', 'Это последняя подсказка. Покажите ответ или примите ответ команды.');
  state.hintIndex++; state.phase = 'question-ready'; state.capturedTeamId = null; state.blockedTeamIds = [];
  state.audioReady = false; state.audioStartedAt = null; state.audioEndedAt = null; state.deadline = null;
  state.audioCueId = `${state.id}:${q.id}:${state.revision + 1}:${randomId()}`;
  for (const team of state.teams) team.secondArmed = false;
}
function awardAchievements(state: GameState, scenario: Scenario): Achievement[] {
  const out: Achievement[] = [];
  const add = (id: string, title: string, description: string, team: Team | undefined) => { if (team) out.push({ id, title, description, teamId: team.id }); };
  const best = (fn: (t: Team) => number) => [...state.teams].sort((a,b) => fn(b)-fn(a))[0];
  const leader = best(t => t.score);
  if (leader && leader.score > 0) add('disco', 'Короли новогодней дискотеки', 'Самый высокий итоговый счёт', leader);
  const accuracy = best(t => t.correctAnswers);
  if (accuracy && accuracy.correctAnswers > 0) add('ear', 'Абсолютный слух', `${accuracy.correctAnswers} ${correctAnswerLabel(accuracy.correctAnswers)}`, accuracy);
  const fast = [...state.teams].filter(t => t.fastestBuzz !== null).sort((a,b) => a.fastestBuzz! - b.fastestBuzz!)[0];
  if (fast) add('fast', 'Самые быстрые пальцы', `Самый быстрый сигнал: ${(fast.fastestBuzz! / 1000).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} с`, fast);
  for (const [roundId, title, id] of [['cinema', 'Киноман года', 'cinema'], ['childhood', 'Машина времени', 'time']] as const) {
    const round = scenario.rounds.find(r => r.id === roundId);
    const team = round ? best(t => t.roundScores[roundId] ?? 0) : undefined;
    if (team && (team.roundScores[roundId] ?? 0) > 0) add(id, title, `Лучший счёт в раунде «${round!.title}»`, team);
  }
  const finalRound = scenario.rounds.at(-1);
  const comeback = finalRound ? state.teams.find(team => {
    const before = team.score - (team.roundScores[finalRound.id] ?? 0);
    return team.id === leader?.id && state.teams.some(other => other.score - (other.roundScores[finalRound.id] ?? 0) > before);
  }) : undefined;
  add('comeback', 'Камбэк года', 'Вышли в лидеры в финальном раунде', comeback);
  const near = state.teams.map(t => ({ t, wrong: t.wrongAnswers ?? state.events.filter(e => e.teamId === t.id && e.type === 'answer' && !e.delta).length })).sort((a,b) => b.wrong-a.wrong)[0];
  if (near && near.wrong > 0) add('almost', 'Почти угадали', 'Не сдавались и пробовали снова', near.t);
  return out;
}
function startFinale(state: GameState, scenario: Scenario, now: number, allowTie = true) {
  const max = Math.max(...state.teams.map(t => t.score));
  const leaders = state.teams.filter(t => t.score === max).map(t => t.id);
  if (allowTie && leaders.length > 1 && scenario.tieBreakers.length > 0) {
    state.tieBreakerIndex = 0; state.tiedTeamIds = leaders; state.questionIndex = 0; state.phase = 'round-intro';
    state.capturedTeamId = null; state.resolved = false; state.audioReady = false; state.audioCueId = null;
    return;
  }
  state.winnerIds = leaders; state.tiedTeamIds = leaders.length > 1 ? leaders : [];
  state.achievements = awardAchievements(state, scenario);
  state.phase = 'final-countdown'; state.deadline = now + state.settings.countdownSeconds * 1000;
  state.capturedTeamId = null; state.audioCueId = null; state.audioReady = false;
}
function advanceAfterReveal(state: GameState, scenario: Scenario, now: number) {
  if (state.tieBreakerIndex !== null) {
    const max = Math.max(...state.teams.map(t => t.score));
    const leaders = state.teams.filter(t => t.score === max);
    if (leaders.length === 1) { startFinale(state, scenario, now, false); return; }
    if (state.tieBreakerIndex + 1 < scenario.tieBreakers.length) {
      state.tieBreakerIndex++; prepare(state, scenario); return;
    }
    startFinale(state, scenario, now, false); return;
  }
  const questions = playable(scenario.rounds[state.roundIndex]);
  if (state.questionIndex + 1 < questions.length) { state.questionIndex++; prepare(state, scenario); return; }
  state.phase = 'round-results'; state.audioCueId = null; state.audioReady = false; state.deadline = null;
  const actions = state.settings.holidayActions;
  state.holidayAction = actions.length ? actions[Math.floor(Math.random() * actions.length)]! : null;
}
function settleAutomaticAnswers(state: GameState, scenario: Scenario, now: number, award = true) {
  if (!automaticAnswers(state) || state.resolved) return;
  const q = requireQuestion(state, scenario); const roundId = currentRound(state, scenario)?.id ?? '';
  const submissions = state.answerSubmissions ?? [];
  const results = state.teams.flatMap(team => {
    const attempts = submissions.filter(item => item.teamId === team.id);
    const result = attempts.find(item => item.correct) ?? attempts.at(-1);
    return result ? [{ ...result, wrongAttempts: award ? attempts.filter(item => !item.correct && !item.decision).length : 0, awarded: award }] : [];
  }).sort((a, b) => a.order - b.order);
  let correctRank = 0;
  for (const result of results) {
    const team = state.teams.find(item => item.id === result.teamId)!;
    if (result.correct) {
      result.rank = ++correctRank;
      result.points = !award ? 0 : state.tieBreakerIndex !== null ? (correctRank === 1 ? 1 : 0) : state.settings.teamPaced ? result.basePoints : Math.max(1, Math.round(result.basePoints * [1, .75, .5][Math.min(2, correctRank - 1)]!));
      if (award) {
        team.score += result.points; team.correctAnswers++;
        team.roundScores[roundId] = (team.roundScores[roundId] ?? 0) + result.points;
        team.doubleArmed = false;
        team.fastestBuzz = team.fastestBuzz === null ? result.elapsedMs : Math.min(team.fastestBuzz, result.elapsedMs);
      }
      if (correctRank === 1 && award) state.lastCorrectTeamId = team.id;
    }
    if (award) {
      team.wrongAnswers = (team.wrongAnswers ?? 0) + result.wrongAttempts;
      addEvent(state, { type: 'submitAnswer' }, now, result.correct ? `${team.name}: верный ответ, +${result.points}` : result.decision === 'pass' ? `${team.name}: пропуск` : `${team.name}: ответ не совпал`, { teamId: team.id, questionId: q.id, roundId, delta: result.points });
    }
  }
  state.automaticScores ??= {}; state.automaticScores[q.id] = results;
}

function beginReveal(state: GameState, scenario: Scenario, now: number, playAudio = true, awardAnswers = true) {
  settleAutomaticAnswers(state, scenario, now, awardAnswers);
  const q = requireQuestion(state, scenario); state.resolved = true; state.capturedTeamId = null; state.deadline = null;
  if (state.settings.autopilot && playAudio && !silentQuestion(q)) {
    state.phase = 'playing'; state.audioReady = false; state.audioStartedAt = null; state.audioEndedAt = null;
    state.audioCueId = `${state.id}:${q.id}:answer:${state.revision + 1}:${randomId()}`; state.deadline = now + 8000;
  } else { state.phase = 'reveal'; state.audioCueId = null; state.audioEndedAt = now; }
}
function next(state: GameState, scenario: Scenario, now: number) {
  switch (state.phase) {
    case 'intro': state.phase = 'lobby'; break;
    case 'lobby':
      if (state.teams.some(t => !t.ready)) fail('TEAMS_NOT_READY', 'Подтвердите готовность всех трёх команд. Без телефонов ведущий может отметить их вручную.');
      state.phase = 'rules'; state.startedAt ??= now; state.deadline=null; break;
    case 'rules': state.phase = 'countdown'; state.deadline = now + state.settings.countdownSeconds * 1000; break;
    case 'countdown': state.phase = 'round-intro'; state.deadline = null; break;
    case 'round-intro': prepare(state, scenario); break;
    case 'correct': beginReveal(state, scenario, now); break;
    case 'wrong': {
      const eligible = state.teams.some(t => !state.blockedTeamIds.includes(t.id) && (!state.tiedTeamIds.length || state.tiedTeamIds.includes(t.id)));
      if (eligible) { state.phase = 'buzz-open'; state.deadline = null; }
      else if (state.hintIndex < Math.min(4, (currentQuestion(state, scenario)?.durations.length ?? 5) - 1)) nextHint(state, scenario);
      else beginReveal(state, scenario, now);
      break;
    }
    case 'reveal': state.phase='question-results'; state.audioCueId=null; state.audioReady=false; state.deadline=null; break;
    case 'question-results': advanceAfterReveal(state, scenario, now); break;
    case 'round-results':
      if (state.roundIndex + 1 < scenario.rounds.length) { state.phase = 'break'; state.deadline = now + state.settings.breakSeconds * 1000; }
      else startFinale(state, scenario, now);
      break;
    case 'break': state.roundIndex++; state.questionIndex = 0; state.phase = 'round-intro'; state.deadline = null; state.holidayAction = null; break;
    case 'final-countdown': state.phase = 'nominations'; state.deadline = null; break;
    case 'nominations': state.phase = 'podium-third'; break;
    case 'podium-third': state.phase = 'podium-second'; break;
    case 'podium-second': state.phase = 'winner'; break;
    case 'winner': state.phase = 'results'; break;
    default: fail('DECISION_REQUIRED', 'Сначала завершите текущее действие: примите ответ, откройте подсказку или покажите ответ.');
  }
}
function play(state: GameState, scenario: Scenario, now: number) {
  requirePhase(state, ['question-ready', 'buzz-open', 'wrong', 'correct', 'reveal']);
  const q = requireQuestion(state, scenario);
  if (silentQuestion(q)) {
    if (state.resolved) { state.phase = 'reveal'; return; }
    state.phase = 'buzz-open'; state.audioReady = true; state.audioStartedAt = now; state.audioEndedAt = now; state.deadline = null; openAutomaticAnswers(state, now); return;
  }
  if (state.mode === 'live' && !q.mediaId) fail('MEDIA_MISSING', 'Для задания не загружено аудио. Выберите файл в медиатеке или пропустите задание.');
  if (!state.audioReady) fail('AUDIO_NOT_READY', 'Телевизор ещё готовит звук. Включите звук на ТВ и дождитесь готовности.');
  if (state.phase !== 'question-ready') state.audioCueId = `${state.id}:${q.id}:${state.revision + 1}:${randomId()}`;
  state.phase = 'playing'; state.audioReady = false; state.audioStartedAt = null; state.audioEndedAt = null; state.deadline = now + 8000;
}
function replay(state: GameState, scenario: Scenario) {
  requirePhase(state, activePhases);
  const q = requireQuestion(state, scenario);
  const automaticAwards = state.automaticScores?.[q.id];
  if (automaticAwards) {
    const roundId = currentRound(state, scenario)?.id ?? '';
    for (const award of automaticAwards) {
      const team = state.teams.find(item => item.id === award.teamId);
      if (!team) continue;
      if (award.awarded === false) continue;
      if (award.correct) {
        team.score -= award.points; team.correctAnswers = Math.max(0, team.correctAnswers - 1);
        team.roundScores[roundId] = (team.roundScores[roundId] ?? 0) - award.points;
        if (award.doubled) team.doubleArmed = true;
      }
      team.wrongAnswers = Math.max(0, (team.wrongAnswers ?? 0) - (award.wrongAttempts ?? 0));
    }
    delete state.automaticScores![q.id];
  }
  const encoded = state.questionScores[q.id];
  if (encoded) {
    try {
      const award = JSON.parse(encoded) as { teamId: string; points: number; doubled?: boolean };
      const team = state.teams.find(t => t.id === award.teamId);
      if (team && Number.isFinite(award.points)) {
        team.score -= award.points; team.correctAnswers = Math.max(0, team.correctAnswers - 1);
        const roundId = currentRound(state, scenario)?.id ?? '';
        team.roundScores[roundId] = (team.roundScores[roundId] ?? 0) - award.points;
        if (award.doubled) team.doubleArmed = true;
      }
    } catch { /* A skipped question has no award to reverse. */ }
    delete state.questionScores[q.id];
  }
  prepare(state, scenario);
}
function scheduleAutomaticScene(state: GameState, scenario: Scenario, now: number) {
  if (!state.settings.autopilot || state.deadline !== null) return;
  const seconds: Partial<Record<Phase, number>> = {
    rules: 12, 'round-intro': currentRound(state, scenario)?.introSeconds ?? 8, correct: 2.5, wrong: 2.5,
    'question-results': 6, 'round-results': 10,
    nominations: Math.max(8, state.achievements.length * 2.5), 'podium-third': 4,
    'podium-second': 4, winner: 12,
  };
  if (state.phase === 'buzz-open' || state.phase === 'reveal') {
    const q = currentQuestion(state, scenario);
    const audioPlaying = q && !silentQuestion(q) && state.audioStartedAt !== null && state.audioEndedAt == null;
    // During playback the deadline guards a missing audio acknowledgement only.
    if (state.phase === 'buzz-open' && automaticAnswers(state) && state.settings.teamPaced && !audioPlaying) return;
    const length = q?.durations[Math.min(state.hintIndex, q.durations.length - 1)] ?? .5;
    state.deadline = audioPlaying ? state.audioStartedAt! + ((state.resolved ? Math.max(length, 16) : length) + 8) * 1000 : now + (state.phase === 'reveal' ? state.settings.revealSeconds : automaticAnswers(state) && silentQuestion(q) && q?.durations.length === 1 ? length : state.settings.answerSeconds) * 1000;
  } else if (state.phase === 'question-ready') {
    const question = currentQuestion(state, scenario);
    if (silentQuestion(question) || state.audioReady) state.deadline = now + 3000;
  } else if (seconds[state.phase] !== undefined) state.deadline = now + seconds[state.phase]! * 1000;
}

export function applyCommand(input: GameState, command: GameCommand, actor: Actor, scenario: Scenario, now = Date.now()): GameState {
  if (command.type === 'audioClaim') {
    if (actor.role !== 'tv') fail('TV_REQUIRED', 'Управлять звуком может телевизионный экран.');
    if (!command.cueId || command.cueId !== input.audioCueId) fail('STALE_CUE', 'Подтверждение относится к другому аудиофрагменту.');
    requirePhase(input, input.resolved ? ['question-ready','playing','reveal'] : ['question-ready','playing']); return input;
  }
  if (hostOnly.has(command.type) && !isHost(actor)) fail('FORBIDDEN', 'Это действие доступно только ведущему.');
  if (command.type === 'reset' && actor.role !== 'admin') fail('ADMIN_REQUIRED', 'Полный сброс доступен администратору.');
  if (['paused', 'technical-pause'].includes(input.phase) && !['resume', 'pause', 'adjustScore', 'setTeam', 'assignCaptain', 'setSettings', 'autopilot', 'reset', 'scene', 'reaction', 'undo', 'tick'].includes(command.type)) fail('PAUSED', 'Шоу на паузе. Дождитесь продолжения.');
  const state = clone(input);
  const q = currentQuestion(state, scenario);
  const round = currentRound(state, scenario);
  let text = '';
  let eventExtra: Partial<AuditEvent> = {};
  switch (command.type) {
    case 'skipIntro': requirePhase(state, ['intro']); state.phase = 'lobby'; text = 'Лобби открыто'; break;
    case 'start': {
      requirePhase(state, ['intro','lobby']); state.settings.autopilot = command.enabled ?? true; state.phase = 'lobby'; state.deadline=null;
      if (!state.settings.autopilot && state.teams.some(t => !t.ready)) fail('TEAMS_NOT_READY', 'Подтвердите готовность всех трёх команд.');
      state.startedAt ??= now;
      if (state.teams.every(t => t.ready)) { next(state, scenario, now); text = 'Шоу началось. Объясняем правила'; }
      else text = 'Шоу готово к запуску. Ждём готовности трёх команд';
      break;
    }
    case 'next': next(state, scenario, now); text = 'Следующая сцена'; break;
    case 'ready': {
      requirePhase(state, ['intro', 'lobby']);
      const team = resolveTeam(state, actor, command.teamId, true); team.ready = command.ready ?? true;
      text = team.ready ? `Команда «${team.name}» готова к игре` : `Команда «${team.name}» готовится`; eventExtra.teamId = team.id;
      if (state.phase === 'lobby' && state.startedAt !== null && state.settings.autopilot && state.teams.every(t => t.ready)) { next(state, scenario, now); text += '. Все готовы, начинаем правила'; }
      break;
    }
    case 'play': play(state, scenario, now); text = q?.kind === 'quote' && !q.mediaId ? 'Слова открыты. Буззеры доступны' : 'Телевизор запускает фрагмент'; break;
    case 'audioReady': {
      if (!isHost(actor) && actor.role !== 'tv') fail('TV_REQUIRED', 'Подтверждать звук может телевизионный экран.');
      if ('cueId' in command && command.cueId !== undefined && command.cueId !== state.audioCueId) return input;
      if (command.ready === false) {
        if (activePhases.includes(state.phase)) {
          pauseAutomaticAnswers(state, now);
          const target = ['playing','buzz-open'].includes(state.phase) || state.phase === 'reveal' && state.audioEndedAt == null ? 'question-ready' : state.phase;
          state.resumePhase = target; state.phase = 'technical-pause'; state.deadline = target === 'question-ready' || state.deadline === null ? null : Math.max(0, state.deadline - now); state.settings.autopilot = false;
        }
        state.audioReady = false; text = 'Телевизор не готов к воспроизведению'; break;
      }
      if (state.phase === 'question-ready') { state.audioReady = true; text = 'Звук на телевизоре готов'; }
      else if (state.phase === 'playing') {
        state.audioReady = true; state.audioStartedAt = now; state.audioEndedAt = null; state.deadline = null;
        state.phase = state.resolved ? 'reveal' : 'buzz-open'; openAutomaticAnswers(state, now); text = state.resolved ? 'Фрагмент ответа запущен' : 'Фрагмент запущен. Буззеры открыты';
      } else if (state.phase === 'reveal' && state.resolved && state.audioEndedAt == null) {
        state.audioReady = true; state.audioStartedAt = now; state.deadline = null; text = 'Фрагмент ответа запущен';
      } else return input;
      break;
    }
    case 'audioEnded':
      if (!isHost(actor) && actor.role !== 'tv') fail('TV_REQUIRED', 'Это событие телевизионного экрана.');
      if ('cueId' in command && command.cueId !== undefined && command.cueId !== state.audioCueId) return input;
      if (!['buzz-open', 'answering', 'correct', 'wrong', 'reveal'].includes(state.phase)) return input;
      if (state.audioEndedAt != null) return input;
      state.audioEndedAt = now;
      if (state.phase === 'buzz-open' || state.phase === 'reveal') state.deadline = null;
      text = 'Фрагмент завершён'; break;
    case 'buzz': {
      if (automaticAnswers(state)) fail('AUTOMATIC_ANSWERS', 'Напишите ответ на телефоне. Сайт проверит его автоматически.');
      const manual = isHost(actor);
      requirePhase(state, manual ? ['question-ready', 'playing', 'buzz-open', 'wrong', 'answering'] : ['buzz-open']);
      if (state.resolved || state.capturedTeamId && !manual) fail('BUZZ_CLOSED', 'Право ответа уже захвачено или задание завершено.');
      if (!manual && !state.audioReady) fail('AUDIO_NOT_READY', 'Дождитесь начала фрагмента.');
      const team = resolveTeam(state, actor, command.teamId, true);
      if (state.tieBreakerIndex !== null && !state.tiedTeamIds.includes(team.id)) fail('TIE_TEAM_ONLY', 'В решающем задании участвуют только команды с равным первым счётом.');
      if (state.blockedTeamIds.includes(team.id) && !manual) fail('TEAM_BLOCKED', 'На этой подсказке вы уже отвечали. Следующий шанс — после новой подсказки.');
      if (manual) state.blockedTeamIds = state.blockedTeamIds.filter(id => id !== team.id);
      state.capturedTeamId = team.id; state.phase = 'answering'; state.deadline = now + state.settings.answerSeconds * 1000;
      state.audioEndedAt = now; // The TV intentionally stops the clue on capture.
      if (!manual && state.audioStartedAt !== null) {
        const elapsed = Math.max(0, now - state.audioStartedAt);
        team.fastestBuzz = team.fastestBuzz === null ? elapsed : Math.min(team.fastestBuzz, elapsed);
      }
      text = manual ? `Ведущий передал право ответа команде «${team.name}»` : `Команда «${team.name}» отвечает первой`; eventExtra.teamId = team.id; break;
    }
    case 'submitAnswer': {
      if (!automaticAnswers(state)) fail('ANSWER_MODE', 'В этом режиме ответ принимает ведущий.');
      const hostPass = isHost(actor) && command.decision === 'pass' && !!command.teamId &&
        !command.text && !command.answerId && command.hintIndex !== undefined && state.settings.teamPaced;
      if (actor.role !== 'captain' && !hostPass) fail('CAPTAIN_REQUIRED', 'Отправлять ответ может только капитан команды.');
      if (hostPass && (!command.cueId || command.cueId !== state.audioCueId)) fail('STALE_CUE', 'Подсказка уже сменилась. Пропуск не применён.');
      if (!q || command.questionId !== q.id) fail('STALE_QUESTION', 'Это ответ на предыдущее задание. Посмотрите новое задание.');
      requirePhase(state, answerWindowPhases);
      if (state.resolved || state.answerOpenedAt == null) fail('ANSWER_CLOSED', 'Ответы ещё не открыты или задание уже завершено.');
      if (state.phase === 'buzz-open' && state.deadline !== null && now >= state.deadline) fail('ANSWER_CLOSED', 'Время этой подсказки закончилось. Дождитесь обновления задания.');
      const team = resolveTeam(state, actor, command.teamId, true);
      if (!state.answerEligibleTeamIds?.includes(team.id)) fail('TEAM_NOT_ELIGIBLE', 'Ваша команда сможет ответить со следующего задания.');
      const hintIndex = state.answerHintIndex ?? state.hintIndex;
      if (command.hintIndex !== undefined && command.hintIndex !== hintIndex) fail('STALE_HINT', 'Уже началась следующая подсказка. Послушайте её и отправьте ответ снова.');
      const submissions = state.answerSubmissions ??= [];
      if (submissions.some(item => item.teamId === team.id && item.correct)) fail('ALREADY_CORRECT', 'Ваша команда уже ответила верно. Ждём остальные команды.');
      if (submissions.some(item => item.teamId === team.id && item.hintIndex === hintIndex)) fail('ALREADY_ANSWERED', 'Попытка уже использована. Следующий шанс появится с новой подсказкой.');
      const decision = command.decision;
      if (submissions.some(item => item.teamId === team.id && item.decision === 'pass')) fail('SKIPPED', 'Вы пропустили это задание.');
      if (decision && (!state.settings.teamPaced || command.hintIndex === undefined || command.answerId || command.text || state.phase !== 'buzz-open')) fail('INVALID_DECISION','Дождитесь открытия подсказки.');
      if (decision === 'more' && hintIndex >= q.durations.length - 1) fail('LAST_HINT','Подсказок больше нет. Ответьте или нажмите «Не знаю».');
      const option = command.answerId ? findAnswerOption(command.answerId) : undefined;
      if (command.answerId && !option) fail('ANSWER_NOT_FOUND', 'Такого варианта нет в списке. Выберите другой или напишите ответ.');
      const answerText = decision === 'pass' ? 'Не знаю' : decision === 'more' ? 'Нужно продолжение' : option ? [option.title, option.artist].filter(Boolean).join(' — ') : command.text?.trim();
      if (!answerText || answerText.length > 500) fail('INVALID_ANSWER', 'Выберите вариант или напишите ответ длиной до 500 символов.');
      const receivedAt = Math.max(now, submissions.at(-1)?.receivedAt ?? state.answerOpenedAt);
      submissions.push({ questionId: q.id, teamId: team.id, ...(decision ? { decision } : {}), ...(option ? { answerId: option.id } : {}), text: answerText, receivedAt,
        elapsedMs: Math.max(0, receivedAt - state.answerOpenedAt), order: submissions.length + 1, hintIndex,
        correct: !decision && answerMatches(q, option ? { answerId: option.id } : { text: answerText }), points: 0,
        basePoints: calculatePoints({ ...state, hintIndex }, scenario, team.id), doubled: team.doubleArmed });
      eventExtra.teamId = team.id; text = `Команда «${team.name}» отправила ответ`;
      const eligible = state.answerEligibleTeamIds;
      if (decision) text = hostPass ? `Ведущий отметил «Не знаю» за команду «${team.name}»` : `${team.name} — ${answerText}`;
      const finished = (item: AnswerSubmission) => item.correct || item.decision === 'pass';
      const allFinished = eligible.every(id => submissions.some(item => item.teamId === id && finished(item)));
      const allAttempted = eligible.every(id => submissions.some(item => item.teamId === id && (item.correct || item.decision === 'pass' || item.hintIndex === hintIndex)));
      if (allFinished || allAttempted && hintIndex >= Math.min(4, q.durations.length - 1)) {
        beginReveal(state, scenario, now); text = 'Все команды закончили отвечать. Показываем результат';
      } else if (allAttempted && state.hintIndex === hintIndex) {
        nextHint(state, scenario); text = 'Все команды попробовали ответить. Готовим следующую подсказку';
      }
      break;
    }
    case 'answer': {
      requirePhase(state, ['answering']);
      if (!state.capturedTeamId || state.resolved || !q) fail('NO_ANSWER', 'Сейчас нет команды, ожидающей решения.');
      const team = state.teams.find(t => t.id === state.capturedTeamId)!;
      if (typeof command.correct !== 'boolean') fail('INVALID_COMMAND', 'Укажите, принят ли ответ.');
      state.deadline = null; eventExtra = { teamId: team.id, questionId: q.id, roundId: round?.id };
      if (command.correct) {
        if (state.questionScores[q.id]) fail('ALREADY_SCORED', 'Баллы за это задание уже начислены.');
        const points = calculatePoints(state, scenario, team.id);
        const doubled = team.doubleArmed;
        team.score += points; team.correctAnswers++; team.roundScores[round?.id ?? ''] = (team.roundScores[round?.id ?? ''] ?? 0) + points;
        state.questionScores[q.id] = JSON.stringify({ teamId: team.id, points, doubled }); team.doubleArmed = false;
        state.phase = 'correct'; state.resolved = true; state.lastCorrectTeamId = team.id;
        eventExtra.delta = points; text = `${team.name}: верный ответ, +${points}`;
      } else {
        team.wrongAnswers = (team.wrongAnswers ?? 0) + 1;
        if (team.secondArmed) team.secondArmed = false;
        else state.blockedTeamIds = [...new Set([...state.blockedTeamIds, team.id])];
        state.capturedTeamId = null; state.phase = 'wrong'; eventExtra.delta = 0; text = `${team.name}: ответ не принят`;
        const eligible = state.teams.some(t=>!state.blockedTeamIds.includes(t.id)&&(!state.tiedTeamIds.length||state.tiedTeamIds.includes(t.id)));
        if (!eligible) {
          if (state.hintIndex < Math.min(4,q.durations.length-1)) { nextHint(state,scenario); text += '. Готовим следующую подсказку'; }
          else { beginReveal(state,scenario,now); text += '. Все команды ответили. Показываем правильный ответ'; }
        }
      }
      break;
    }
    case 'hint': requirePhase(state, ['question-ready', 'buzz-open', 'wrong']); nextHint(state, scenario); text = 'Подготовлена следующая подсказка'; break;
    case 'reveal': requirePhase(state, activePhases.filter(phase => phase !== 'answering')); beginReveal(state, scenario, now); text = 'Правильный ответ раскрыт'; break;
    case 'skip': requirePhase(state, activePhases); beginReveal(state, scenario, now, false, false); text = 'Задание пропущено без начисления баллов'; break;
    case 'replay': replay(state, scenario); text = 'Задание переигрывается. Предыдущее начисление за него отменено'; break;
    case 'pause':
      if (['paused', 'technical-pause'].includes(state.phase)) return input;
      pauseAutomaticAnswers(state, now);
      state.resumePhase = state.phase; state.phase = 'paused'; state.deadline = state.deadline === null ? null : Math.max(0, state.deadline - now); state.settings.autopilot = false; text = 'Шоу на паузе. Автопилот остановлен'; break;
    case 'resume': {
      requirePhase(state, ['paused', 'technical-pause']);
      if (state.answerPausedAt != null && state.answerOpenedAt != null) state.answerOpenedAt += Math.max(0, now - state.answerPausedAt);
      state.answerPausedAt = null;
      const target = state.resumePhase ?? 'question-ready';
      state.settings.autopilot = command.enabled ?? true;
      state.phase = target; state.resumePhase = null; state.deadline = state.deadline === null ? null : now + state.deadline;
      if (['playing','buzz-open','question-ready'].includes(target) || target === 'reveal' && state.audioStartedAt !== null && state.audioEndedAt == null) {
        state.phase = 'question-ready'; state.audioReady = false; state.audioStartedAt = null; state.audioEndedAt = null;
        state.audioCueId = `${state.id}:${q?.id}:${state.revision + 1}:${randomId()}`; state.deadline = null; state.capturedTeamId = null;
      }
      if (state.settings.autopilot && ['intro','lobby'].includes(target)) { state.phase='lobby'; state.startedAt??=now; if(state.teams.every(t=>t.ready))next(state,scenario,now); }
      text = 'Шоу продолжается'; break;
    }
    case 'adjustScore': {
      const team = resolveTeam(state, actor, command.teamId);
      if (!Number.isInteger(command.delta) || Math.abs(command.delta!) > 1000) fail('INVALID_SCORE', 'Корректировка должна быть целым числом от −1000 до 1000.');
      team.score += command.delta!;
      const finalPhases: Phase[] = ['final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner', 'results'];
      const effectivePhase = ['paused','technical-pause'].includes(state.phase) ? state.resumePhase : state.phase;
      if (effectivePhase && finalPhases.includes(effectivePhase)) {
        const highest = Math.max(...state.teams.map(t => t.score));
        state.winnerIds = state.teams.filter(t => t.score === highest).map(t => t.id);
        state.tiedTeamIds = state.winnerIds.length > 1 ? [...state.winnerIds] : [];
        state.achievements = awardAchievements(state, scenario);
      }
      eventExtra = { teamId: team.id, delta: command.delta }; text = `${team.name}: ручная корректировка ${command.delta! >= 0 ? '+' : ''}${command.delta}`; break;
    }
    case 'ability': {
      const team = resolveTeam(state, actor, command.teamId, true);
      if (automaticAnswers(state) || !state.settings.abilities || state.tieBreakerIndex !== null) fail('ABILITY_DISABLED', 'Способности отключены для этого режима.');
      const ability = command.ability;
      if (!ability || !team.abilities[ability]) fail('ABILITY_USED', 'Эта способность уже использована.');
      if (!q || !activePhases.includes(state.phase) || state.resolved) fail('ABILITY_PHASE', 'Выберите способность во время активного задания.');
      if (ability === 'double') {
        requirePhase(state, ['question-ready']); team.doubleArmed = true; text = `Команда «${team.name}» готовит двойной удар`;
      } else if (ability === 'second') {
        requirePhase(state, ['question-ready', 'buzz-open', 'wrong']);
        if (state.blockedTeamIds.includes(team.id)) { state.blockedTeamIds = state.blockedTeamIds.filter(id => id !== team.id); team.secondArmed = false; }
        else team.secondArmed = true;
        if (state.phase === 'wrong') state.phase = 'buzz-open';
        text = `Команда «${team.name}» получает второй шанс`;
      } else { team.jokerUsedOn = q.id; text = `Команда «${team.name}» использует личную подсказку`; }
      team.abilities[ability] = false; eventExtra.teamId = team.id; break;
    }
    case 'setTeam': {
      const team = resolveTeam(state, actor, command.teamId, true);
      if (!isHost(actor)) requirePhase(state, ['intro', 'lobby']);
      if (command.name !== undefined) { const name = command.name.trim(); if (name.length < 2 || name.length > 32) fail('INVALID_NAME', 'Название команды должно содержать от 2 до 32 символов.'); team.name = name; }
      if (command.color !== undefined) { if (!/^#[a-fA-F0-9]{6}$/.test(command.color)) fail('INVALID_COLOR', 'Выберите корректный цвет команды.'); team.color = command.color; }
      if (command.emblem !== undefined) { if (!['diamond', 'citrus', 'midnight', 'star', 'bolt', 'wave', 'mountain', 'orbit'].includes(command.emblem)) fail('INVALID_EMBLEM', 'Выберите эмблему из набора.'); team.emblem = command.emblem; }
      if (command.avatarId !== undefined) { if (command.avatarId.length > 100) fail('INVALID_AVATAR', 'Некорректное изображение.'); team.avatarId = command.avatarId; }
      text = `Оформление команды «${team.name}» сохранено`; eventExtra.teamId = team.id; break;
    }
    case 'assignCaptain': {
      const team = resolveTeam(state, actor, command.teamId);
      const member = team.members.find(m => m.id === command.memberId);
      if (!member) fail('MEMBER_NOT_FOUND', 'Этот участник не состоит в команде.');
      team.members.forEach(m => { m.role = m.id === member!.id ? 'captain' : 'spectator'; }); team.captainId = member!.id;
      text = `У команды «${team.name}» новый капитан`; eventExtra.teamId = team.id; break;
    }
    case 'special': {
      const actions = state.settings.holidayActions;
      state.holidayAction = actions.length ? actions[Math.floor(Math.random() * actions.length)]! : null;
      text = state.holidayAction ? 'Выбрано праздничное действие' : 'Праздничные действия отключены'; break;
    }
    case 'scene': {
      const allowed: Phase[] = ['intro', 'lobby', 'rules', 'break', 'round-intro', 'technical-pause'];
      if (!command.phase || !allowed.includes(command.phase)) fail('INVALID_SCENE', 'Эту сцену переключайте последовательными игровыми действиями.');
      if (command.phase === 'technical-pause') { pauseAutomaticAnswers(state, now); state.resumePhase = state.phase; state.deadline = state.deadline === null ? null : Math.max(0, state.deadline - now); state.settings.autopilot = false; }
      else { state.audioCueId = null; state.capturedTeamId = null; state.deadline = command.phase === 'break' ? now + state.settings.breakSeconds * 1000 : null; }
      state.phase = command.phase; text = 'Эфирная сцена переключена'; break;
    }
    case 'autopilot': state.settings.autopilot = command.enabled ?? !state.settings.autopilot; if (!state.settings.autopilot && !['countdown', 'break', 'final-countdown', 'answering', 'playing', 'paused', 'technical-pause'].includes(state.phase)) state.deadline = null; text = state.settings.autopilot ? 'Полуавтоматический режим включён' : 'Режиссёрский режим включён'; break;
    case 'setSettings': {
      if (!command.settings) fail('INVALID_SETTINGS', 'Настройки не переданы.');
      const settings = { ...state.settings, ...command.settings };
      if (settings.answerMode !== undefined && !['automatic', 'host'].includes(settings.answerMode)) fail('INVALID_SETTINGS', 'Выберите автоматическую проверку или ответы ведущему.');
      if ((settings.answerMode ?? 'host') !== (state.settings.answerMode ?? 'host') && !['intro', 'lobby', 'results'].includes(state.phase)) fail('ANSWER_MODE_LOCKED', 'Меняйте способ проверки до начала игры или после финала.');
      for (const key of ['musicVolume', 'effectsVolume', 'ambienceVolume', 'transitionsVolume', 'finaleVolume', 'motion'] as const) if (!Number.isFinite(settings[key]) || settings[key] < 0 || settings[key] > 1) fail('INVALID_SETTINGS', 'Громкость и интенсивность задаются от 0 до 1.');
      for (const key of ['answerSeconds', 'countdownSeconds', 'breakSeconds', 'revealSeconds'] as const) if (!Number.isFinite(settings[key]) || settings[key] < 1 || settings[key] > 900) fail('INVALID_SETTINGS', 'Время должно быть от 1 до 900 секунд.');
      state.settings = clone(settings); text = 'Настройки шоу сохранены'; break;
    }
    case 'finale': startFinale(state, scenario, now); text = 'Начинается финальная церемония'; break;
    case 'reaction':
      if (!['captain', 'spectator'].includes(actor.role) || !actor.teamId) fail('TEAM_REQUIRED', 'Реакции доступны участникам команды.');
      if (!['clap', 'fire', 'wow', 'signal', 'applause', 'heart', '⚡', '👏', '🔥'].includes(command.reaction ?? '')) fail('INVALID_REACTION', 'Выберите реакцию из набора.');
      text = 'Команда поддерживает игру'; eventExtra = { teamId: actor.teamId, reaction: command.reaction }; break;
    case 'reset': {
      const fresh = createGame(scenario, state.mode, state.id); fresh.revision = state.revision + 1;
      fresh.settings.autopilot = true;
      fresh.teams.forEach((team, index) => { const old = state.teams[index]!; if (!command.clearPlayers) { team.members = old.members; team.captainId = old.captainId; } team.name = old.name; team.color = old.color; team.emblem = old.emblem; });
      addEvent(fresh, command, now, 'Игровые результаты сброшены администратором'); return fresh;
    }
    case 'undo': return fail('UNDO_RUNTIME', 'Отмена выполняется сервером по сохранённому предыдущему состоянию.');
    case 'tick': {
      if (state.phase === 'playing' && state.deadline !== null && now >= state.deadline) {
        pauseAutomaticAnswers(state, now);
        state.resumePhase = 'question-ready'; state.phase = 'technical-pause'; state.deadline = null; state.audioReady = false; state.settings.autopilot = false;
        text = 'Нет подтверждения старта звука. Шоу на технической паузе'; break;
      }
      if (state.settings.autopilot && state.phase === 'lobby' && state.startedAt !== null && state.teams.every(t=>t.ready)) { next(state, scenario, now); text = 'Все команды готовы. Начинаем правила'; break; }
      if (!state.settings.autopilot || state.deadline === null || now < state.deadline || ['paused', 'technical-pause', 'answering'].includes(state.phase)) return input;
      if (['buzz-open','reveal'].includes(state.phase) && q && !silentQuestion(q) && state.audioStartedAt !== null && state.audioEndedAt == null) {
        pauseAutomaticAnswers(state, now);
        state.resumePhase = 'question-ready'; state.phase = 'technical-pause'; state.deadline = null; state.audioReady = false; state.settings.autopilot = false;
        text = 'Телевизор не подтвердил завершение фрагмента. Проверьте звук и продолжите шоу'; break;
      }
      if (['rules', 'countdown', 'round-intro', 'correct', 'wrong', 'reveal', 'question-results', 'round-results', 'break', 'final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner'].includes(state.phase)) {
        state.deadline = null; next(state, scenario, now); text = 'Автопилот переключил сцену';
      } else if (state.phase === 'question-ready') {
        state.deadline = null; play(state, scenario, now); text = 'Автопилот запустил подготовленное задание';
      } else if (state.phase === 'buzz-open') {
        state.deadline = null;
        if (state.hintIndex < Math.min(4, (q?.durations.length ?? 5) - 1)) { nextHint(state, scenario); text = 'Время ожидания закончилось. Готовим следующую подсказку'; }
        else { beginReveal(state, scenario, now); text = 'Подсказки закончились. Показываем правильный ответ'; }
      } else return input;
      break;
    }
    default: return fail('UNKNOWN_COMMAND', 'Неизвестная команда. Обновите страницу.');
  }
  scheduleAutomaticScene(state, scenario, now);
  state.revision = input.revision + 1;
  addEvent(state, command, now, text, { roundId: round?.id, questionId: q?.id, ...eventExtra });
  return state;
}

export function viewFor(state: GameState, scenario: Scenario, actor: Actor, health: ServerHealth): GameView {
  const { questionScores: _ledger, goldenQuestionId: _goldenId, answerOpenedAt: _openedAt, answerPausedAt: _pausedAt, answerHintIndex: _answerHint, answerEligibleTeamIds: _eligible, answerSubmissions: _submissions, automaticScores: _automaticScores, ...publicState } = clone(state);
  const q = currentQuestion(state, scenario);
  const round = currentRound(state, scenario);
  const showQuestion = q && activePhases.includes(state.phase) || q && ['paused', 'technical-pause'].includes(state.phase) && state.resumePhase && activePhases.includes(state.resumePhase);
  const total = scenario.rounds.reduce((sum, r) => sum + playable(r).length, 0);
  const current = scenario.rounds.slice(0, state.roundIndex).reduce((sum, r) => sum + playable(r).length, 0) + state.questionIndex + 1;
  const duration = q?.durations[Math.min(state.hintIndex, q.durations.length - 1)] ?? .5;
  const question = showQuestion && q ? {
    id: q.id, kind: q.kind, label: q.label, revealAnimation: q.revealAnimation, ...(q.image ? { image: q.image } : {}),
    ...(automaticAnswers(state) && q.kind === 'quote' && !q.mediaId && (state.settings.teamPaced ? state.hintIndex > 0 : q.durations.length === 1) && state.phase === 'buzz-open' ? { quoteContext: q.joker } : {}),
    words: q.kind === 'quote' && !q.mediaId ? wordsFor(q).slice(0, hiddenAnswerPhases.includes(state.phase) || automaticAnswers(state) && state.settings.teamPaced && state.answerOpenedAt != null ? undefined : state.audioStartedAt === null ? state.hintIndex : Math.min(wordsFor(q).length, state.hintIndex === q.durations.length - 1 ? wordsFor(q).length : state.hintIndex + 1)) : [],
    duration, durations:[...q.durations], points: calculatePoints(state, scenario), mediaReady: silentQuestion(q) || state.mode === 'rehearsal' || q.mediaId !== null,
    ...(hiddenAnswerPhases.includes(state.phase) ? { answer: q.answer } : {}),
    ...((actor.role === 'tv' || isHost(actor)) && state.audioCueId && !(q.image && !q.mediaId) ? { cue: {
      id: state.audioCueId, mediaId: q.mediaId, start: q.start, duration: state.resolved ? Math.max(duration, 16) : duration,
      playbackRate: q.playbackRate, volume: q.volume, ...(state.mode === 'rehearsal' && !q.mediaId && q.kind !== 'quote' ? { testFrequency: 220 + (state.roundIndex * 7 + state.questionIndex) * 32 } : {}),
      ...(state.resolved ? { answerReveal: true } : {}),
    } } : {}),
  } : null;
  const view: GameView = {
    ...publicState,
    round: round ? { id: round.id, title: round.title, subtitle: round.subtitle, description: round.description, instructions: [...round.instructions], multiplier: round.multiplier, introSeconds: round.introSeconds, transition: round.transition,
      number: state.tieBreakerIndex === null ? state.roundIndex + 1 : scenario.rounds.length + 1, total: scenario.rounds.length + (state.tieBreakerIndex === null ? 0 : 1), questionCount: playable(round).length } : null,
    question, golden: Boolean(q && q.id === state.goldenQuestionId && state.settings.golden && showQuestion),
    progress: { current: state.tieBreakerIndex !== null || ['final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner', 'results'].includes(state.phase) ? total : Math.min(total, Math.max(0, current)), total }, health: clone(health),
  };
  if (automaticAnswers(state) && q && showQuestion) {
    const submissions = state.answerSubmissions ?? [];
    const hintIndex = state.answerHintIndex ?? state.hintIndex;
    const ownAttempts = actor.teamId ? submissions.filter(item => item.teamId === actor.teamId) : [];
    const own = ownAttempts.find(item => item.correct) ?? ownAttempts.at(-1);
    const eligible = state.answerOpenedAt == null
      ? state.teams.filter(team => team.captainId && (state.tieBreakerIndex === null || state.tiedTeamIds.includes(team.id))).map(team => team.id)
      : state.answerEligibleTeamIds ?? [];
    view.answerStatus = {
      ...(state.settings.teamPaced ? {
        waitingForHint: submissions.filter(item => item.decision === 'more' && item.hintIndex === hintIndex).map(item=>item.teamId),
        passedTeamIds: submissions.filter(item => item.decision === 'pass').map(item=>item.teamId),
      } : {}),
      questionId: q.id, hintIndex, open: !state.resolved && state.answerOpenedAt != null && answerWindowPhases.includes(state.phase),
      eligibleTeamIds: [...eligible], submittedTeamIds: eligible.filter(id => submissions.some(item => item.teamId === id && (item.correct || item.decision === 'pass' || item.hintIndex === hintIndex))),
      ...(own ? { ownAnswer: receiptFor(own), ownAttemptHistory: ownAttempts.map(receiptFor) } : {}),
      ...(state.resolved ? { results: (state.automaticScores?.[q.id] ?? []).map(item => ({ ...receiptFor(item), teamId: item.teamId, points: item.points, ...(item.rank ? { rank: item.rank } : {}) })) } : {}),
    };
  }
  if (actor.role === 'captain' && q) {
    const ownTeam = state.teams.find(t => t.id === actor.teamId && t.captainId === actor.id);
    if (ownTeam?.jokerUsedOn === q.id) view.jokerHint = q.joker;
  }
  if (isHost(actor)) {
    view.privateQuestion = q ? clone(q) : null;
    const nextQuestions = playable(scenario.rounds[state.roundIndex]);
    view.nextQuestion = clone(state.tieBreakerIndex !== null ? scenario.tieBreakers[state.tieBreakerIndex + 1] ?? null : nextQuestions[state.questionIndex + 1] ?? playable(scenario.rounds[state.roundIndex + 1])[0] ?? null);
    view.scenario = clone(scenario);
  }
  return view;
}
