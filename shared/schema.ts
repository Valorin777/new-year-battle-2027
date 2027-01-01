import { z } from 'zod';
import type { GameState, Scenario } from './model';
const short = z.string().trim().min(1).max(100);
const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/).refine(value => !['__proto__', 'prototype', 'constructor', 'toString', 'hasOwnProperty'].includes(value), 'Недопустимый идентификатор');
// Legacy catalogue IDs include soft/hard signs; keep existing IDs compatible with open clients.
const answerIdentifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_ьъ-]{0,100}$/u).refine(value => !['__proto__', 'prototype', 'constructor', 'toString', 'hasOwnProperty'].includes(value), 'Недопустимый идентификатор');
const seconds = z.number().finite().min(0).max(24 * 3600);
export const settingsSchema = z.object({
  teamPaced: z.boolean().optional(),
  answerMode: z.enum(['automatic', 'host']).optional(),
  answerSeconds: z.number().finite().min(1).max(900), countdownSeconds: z.number().finite().min(1).max(30), breakSeconds: z.number().finite().min(1).max(900), revealSeconds: z.number().finite().min(1).max(60),
  autopilot: z.boolean(), lowGraphics: z.boolean(), motion: z.number().min(0).max(1), abilities: z.boolean(), golden: z.boolean(),
  musicVolume: z.number().min(0).max(1), effectsVolume: z.number().min(0).max(1), ambienceVolume: z.number().min(0).max(1), transitionsVolume: z.number().min(0).max(1), finaleVolume: z.number().min(0).max(1),
  durationMinutes: z.number().min(15).max(120), holidayActions: z.array(z.string().max(250)).max(30), hotkeys: z.record(z.string().max(30), z.string().max(30)),
}).strict();
export const questionSchema = z.object({ id: identifier, kind: z.enum(['song', 'film', 'quote', 'speed', 'sound', 'cartoon', 'game', 'instrumental', 'voice']), label: short, answer: z.string().trim().min(1).max(500), alternatives: z.array(z.string().max(500)).max(30), joker: z.string().max(500), phrase: z.string().max(500).optional(), mediaId: identifier.nullable(), start: seconds, durations: z.array(z.number().finite().min(.1).max(60)).min(1).max(5), pointsByHint: z.array(z.number().int().min(1).max(20)).min(1).max(5).optional(), revealAnimation: z.enum(['ribbon', 'burst', 'flip']).optional(), image: z.string().max(400).regex(/^assets\/figures\/[a-zA-Z0-9_-]+\.(?:webp|png|jpg)$/).optional(), playbackRate: z.number().finite().min(.25).max(4), volume: z.number().finite().min(0).max(4), enabled: z.boolean(), reserve: z.boolean().optional(), goldenEligible: z.boolean(), difficulty: z.enum(['easy', 'medium', 'hard']), source: z.string().max(2048).optional() }).strict().superRefine((q, ctx) => {
  if (q.kind === 'quote' && !q.phrase?.trim() && !q.mediaId) ctx.addIssue({ code: 'custom', message: 'У задания с цитатой нужна фраза или аудиофайл.' });
  if (q.durations.some((value, i) => i > 0 && value <= q.durations[i - 1])) ctx.addIssue({ code: 'custom', message: 'Длительности должны строго возрастать.' });
});
export const roundSchema = z.object({ id: identifier, title: short, subtitle: z.string().max(200), description: z.string().max(1500), instructions: z.array(z.string().max(500)).min(1).max(8), hostNotes: z.string().max(2000), multiplier: z.number().int().min(1).max(4), introSeconds: z.number().finite().min(2).max(60).optional(), transition: z.enum(['ribbon', 'cut', 'sweep']).optional(), questions: z.array(questionSchema).min(1).max(100) }).strict();
export const scenarioSchema = z.object({ schemaVersion: z.literal(1), title: short, date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), rounds: z.array(roundSchema).min(1).max(15), reserves: z.array(questionSchema).max(100), tieBreakers: z.array(questionSchema).max(20), settings: settingsSchema }).strict().superRefine((scenario, ctx) => {
  const rounds = scenario.rounds.map(r => r.id); const ids = [...scenario.rounds.flatMap(r => r.questions), ...scenario.reserves, ...scenario.tieBreakers].map(q => q.id);
  if (new Set(ids).size !== ids.length || new Set(rounds).size !== rounds.length) ctx.addIssue({ code: 'custom', message: 'Идентификаторы раундов и заданий должны быть уникальны.' });
  for (const round of scenario.rounds) if (!round.questions.some(q => q.enabled)) ctx.addIssue({ code: 'custom', message: 'В каждом раунде должно остаться включённое задание.' });
});
export const commandSchema = z.object({ id: z.string().min(8).max(100), expectedRevision: z.number().int().nonnegative().optional(), command: z.object({
  type: z.enum(['start', 'next', 'skipIntro', 'ready', 'play', 'audioClaim', 'audioReady', 'audioEnded', 'buzz', 'answer', 'submitAnswer', 'hint', 'reveal', 'pause', 'resume', 'skip', 'replay', 'undo', 'adjustScore', 'ability', 'setTeam', 'assignCaptain', 'special', 'scene', 'autopilot', 'reset', 'finale', 'reaction', 'setSettings', 'tick']),
  decision: z.enum(['more','pass']).optional(), questionId: identifier.optional(), answerId: answerIdentifier.optional(), hintIndex: z.number().int().min(0).max(4).optional(), text: z.string().trim().min(1).max(500).optional(),
  cueId: z.string().max(300).optional(), teamId: identifier.optional(), correct: z.boolean().optional(), delta: z.number().int().min(-1000).max(1000).optional(), ability: z.enum(['double', 'second', 'joker']).optional(), name: z.string().trim().min(1).max(40).optional(), color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(), emblem: z.string().max(30).optional(), avatarId: identifier.optional(), memberId: short.optional(), clearPlayers: z.boolean().optional(), ready: z.boolean().optional(), phase: z.enum(['intro', 'lobby', 'rules', 'countdown', 'round-intro', 'question-ready', 'playing', 'buzz-open', 'answering', 'correct', 'wrong', 'reveal', 'question-results', 'round-results', 'break', 'final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner', 'results', 'paused', 'technical-pause']).optional(), enabled: z.boolean().optional(), reaction: z.enum(['applause', 'clap', 'signal', 'fire', 'wow', 'heart']).optional(), settings: settingsSchema.partial().optional(),
}).strict() }).strict().superRefine((packet, ctx) => {
  if (packet.command.type === 'submitAnswer') {
    if (!packet.command.questionId) ctx.addIssue({ code: 'custom', message: 'Укажите задание для ответа.' });
    if (packet.command.decision && (packet.command.hintIndex === undefined || packet.command.answerId || packet.command.text)) ctx.addIssue({code:'custom',message:'Укажите только решение и номер подсказки.'});
    if (!packet.command.decision && !packet.command.answerId && !packet.command.text) ctx.addIssue({ code: 'custom', message: 'Выберите вариант или напишите ответ.' });
  }
});
export const loginSchema = z.object({ role: z.enum(['admin', 'host', 'tv']), password: z.string().min(1).max(200), name: z.string().trim().min(1).max(40).default('Ведущий'), mode: z.enum(['live', 'rehearsal']).default('live') }).strict();
export const joinSchema = z.object({ code: z.string().min(4).max(20), name: z.string().trim().min(1).max(40), teamId: short, captain: z.boolean().default(true), mode: z.enum(['live', 'rehearsal']).default('live') }).strict();
export const metadataSchema = z.object({ duration: z.number().finite().min(.1).max(24 * 3600), peaks: z.array(z.number().finite().min(0).max(1)).min(16).max(4000), valid: z.boolean() }).strict();
const phaseSchema = z.enum(['intro', 'lobby', 'rules', 'countdown', 'round-intro', 'question-ready', 'playing', 'buzz-open', 'answering', 'correct', 'wrong', 'reveal', 'question-results', 'round-results', 'break', 'final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner', 'results', 'paused', 'technical-pause']);
const teamIdSchema = z.enum(['polar', 'citrus', 'midnight']);
const instant = z.number().finite().min(0).max(1e15);
const score = z.number().int().min(-1_000_000).max(1_000_000);
const memberSchema = z.object({ id: short, name: z.string().min(1).max(40), role: z.enum(['captain', 'spectator']), connected: z.boolean() }).strict();
const teamSchema = z.object({
  id: teamIdSchema, name: z.string().trim().min(2).max(32), color: z.string().regex(/^#[0-9a-f]{6}$/i), emblem: z.string().min(1).max(30), avatarId: identifier.optional(),
  score, members: z.array(memberSchema).max(90), captainId: short.nullable(), ready: z.boolean(),
  abilities: z.object({ double: z.boolean(), second: z.boolean(), joker: z.boolean() }).strict(), doubleArmed: z.boolean(), secondArmed: z.boolean(),
  jokerUsedOn: identifier.nullable(), correctAnswers: z.number().int().min(0).max(100_000), wrongAnswers: z.number().int().min(0).max(1_000_000).optional(),
  fastestBuzz: z.number().finite().min(0).max(86_400_000).nullable(), roundScores: z.record(identifier, score),
}).strict();
const eventSchema = z.object({ id: short, at: instant, type: short, text: z.string().max(1000), teamId: teamIdSchema.optional(), delta: score.optional(), roundId: identifier.optional(), questionId: identifier.optional(), reaction: z.string().max(20).optional() }).strict();
const answerSubmissionSchema = z.object({
  decision: z.enum(['more','pass']).optional(),
  questionId: identifier, teamId: teamIdSchema, answerId: answerIdentifier.optional(), text: z.string().min(1).max(500),
  receivedAt: instant, elapsedMs: instant, order: z.number().int().min(1).max(15), correct: z.boolean(), points: z.number().int().min(0).max(80),
  rank: z.number().int().min(1).max(3).optional(), hintIndex: z.number().int().min(0).max(4), basePoints: z.number().int().min(1).max(80), doubled: z.boolean().optional(), wrongAttempts: z.number().int().min(0).max(5).optional(), awarded: z.boolean().optional(),
}).strict();
export const gameStateSchema = z.object({
  id: short, mode: z.enum(['live', 'rehearsal']), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER), phase: phaseSchema, resumePhase: phaseSchema.nullable(),
  roundIndex: z.number().int().min(0).max(14), questionIndex: z.number().int().min(0).max(99), hintIndex: z.number().int().min(0).max(4), teams: z.array(teamSchema).length(3),
  capturedTeamId: teamIdSchema.nullable(), blockedTeamIds: z.array(teamIdSchema).max(3), resolved: z.boolean(), audioReady: z.boolean(), audioCueId: z.string().max(300).nullable(), audioStartedAt: instant.nullable(), audioEndedAt: instant.nullable().optional(),
  deadline: instant.nullable(), goldenQuestionId: identifier.nullable(), tieBreakerIndex: z.number().int().min(0).max(19).nullable(), tiedTeamIds: z.array(teamIdSchema).max(3),
  events: z.array(eventSchema).max(160), achievements: z.array(z.object({ id: short, title: z.string().max(150), description: z.string().max(500), teamId: teamIdSchema }).strict()).max(100),
  holidayAction: z.string().max(500).nullable(), startedAt: instant.nullable(), settings: settingsSchema, winnerIds: z.array(teamIdSchema).max(3), lastCorrectTeamId: teamIdSchema.nullable(), questionScores: z.record(identifier, z.string().max(500)),
  questionStartScores: z.record(teamIdSchema, score).optional(),
  answerOpenedAt: instant.nullable().optional(), answerPausedAt: instant.nullable().optional(), answerHintIndex: z.number().int().min(0).max(4).optional(),
  answerEligibleTeamIds: z.array(teamIdSchema).max(3).optional(), answerSubmissions: z.array(answerSubmissionSchema).max(15).optional(),
  automaticScores: z.record(identifier, z.array(answerSubmissionSchema).max(3)).refine(value => Object.keys(value).length <= 1600).optional(),
}).strict().superRefine((state, ctx) => {
  if (new Set(state.teams.map(t => t.id)).size !== 3) ctx.addIssue({ code: 'custom', message: 'В снимке должны быть три разные команды.' });
  if (state.answerEligibleTeamIds && new Set(state.answerEligibleTeamIds).size !== state.answerEligibleTeamIds.length) ctx.addIssue({ code: 'custom', message: 'Команды в очереди ответов не должны повторяться.' });
  const seenAttempts = new Set<string>(); const correctTeams = new Set<string>();
  for (const [index, attempt] of (state.answerSubmissions ?? []).entries()) {
    const key = `${attempt.teamId}:${attempt.hintIndex}`;
    if (attempt.decision && (attempt.correct || attempt.answerId || attempt.points) || attempt.order !== index + 1 || seenAttempts.has(key) || correctTeams.has(attempt.teamId) || state.answerEligibleTeamIds && !state.answerEligibleTeamIds.includes(attempt.teamId) || attempt.hintIndex > (state.answerHintIndex ?? state.hintIndex)) {
      ctx.addIssue({ code: 'custom', message: 'В снимке нарушена последовательность попыток ответа.' }); break;
    }
    seenAttempts.add(key); if (attempt.correct || attempt.decision === 'pass') correctTeams.add(attempt.teamId);
  }
  for (const [questionId, awards] of Object.entries(state.automaticScores ?? {})) {
    if (new Set(awards.map(item => item.teamId)).size !== awards.length || awards.some(item => item.questionId !== questionId || !item.correct && item.points !== 0 || item.points > item.basePoints)) {
      ctx.addIssue({ code: 'custom', message: 'В снимке некорректная история автоматической проверки.' }); break;
    }
  }
  for (const encoded of Object.values(state.questionScores)) {
    try { const award = JSON.parse(encoded); if (!teamIdSchema.safeParse(award.teamId).success || !Number.isInteger(award.points) || award.points < 1 || award.points > 80 || award.doubled !== undefined && typeof award.doubled !== 'boolean') throw new Error(); }
    catch { ctx.addIssue({ code: 'custom', message: 'В снимке некорректная история начисления баллов.' }); break; }
  }
});
export const snapshotSchema = z.object({ schemaVersion: z.literal(1), exportedAt: instant.optional(), scenario: scenarioSchema, state: gameStateSchema }).strict().superRefine((snapshot, ctx) => {
  const { state, scenario } = snapshot;
  const round = scenario.rounds[state.roundIndex];
  const questions = state.tieBreakerIndex === null ? round?.questions.filter(q => q.enabled) : scenario.tieBreakers;
  const index = state.tieBreakerIndex ?? state.questionIndex;
  if (!round || !questions?.[index]) ctx.addIssue({ code: 'custom', message: 'Текущее задание снимка отсутствует в сценарии.' });
  if (questions?.[index] && state.answerSubmissions?.some(item => item.questionId !== questions[index]!.id)) ctx.addIssue({ code: 'custom', message: 'Сохранённые ответы относятся к другому заданию.' });
});
export function validateSnapshot(value: unknown): { schemaVersion: 1; exportedAt?: number; scenario: Scenario; state: GameState } { return snapshotSchema.parse(value) as { schemaVersion: 1; exportedAt?: number; scenario: Scenario; state: GameState }; }
