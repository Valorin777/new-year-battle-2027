import { z } from 'zod';
import type { Scenario } from '../shared/model';

const identifier = z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,100}$/).refine(value => !['__proto__', 'prototype', 'constructor', 'toString', 'hasOwnProperty'].includes(value), 'Недопустимый идентификатор');
const finite = z.number().finite();
export const questionSchema = z.object({
  id: identifier, kind: z.enum(['song', 'film', 'quote', 'speed', 'sound', 'cartoon', 'game', 'instrumental', 'voice']),
  label: z.string().trim().min(1).max(120), answer: z.string().trim().min(1).max(300),
  alternatives: z.array(z.string().trim().min(1).max(300)).max(30), joker: z.string().max(500),
  phrase: z.string().trim().max(300).optional(), mediaId: identifier.nullable(),
  start: finite.min(0).max(86400), durations: z.array(finite.min(.1).max(60)).min(1).max(5),
  playbackRate: finite.min(.25).max(4), volume: finite.min(0).max(1),
  enabled: z.boolean(), reserve: z.boolean().optional(), goldenEligible: z.boolean(),
  difficulty: z.enum(['easy', 'medium', 'hard']), source: z.string().max(2048).optional(),
}).strict().superRefine((question, ctx) => {
  if (question.kind === 'quote' && !question.phrase && !question.mediaId) ctx.addIssue({ code: 'custom', message: 'У текстового задания нужна фраза или аудиофайл.', path: ['phrase'] });
  if (question.durations.some((value, i) => i > 0 && value <= question.durations[i - 1]!)) ctx.addIssue({ code: 'custom', message: 'Длительности должны строго возрастать.', path: ['durations'] });
});
export const settingsSchema = z.object({
  answerSeconds: finite.min(1).max(900), countdownSeconds: finite.min(1).max(30), breakSeconds: finite.min(1).max(900), revealSeconds: finite.min(1).max(60),
  autopilot: z.boolean(), lowGraphics: z.boolean(), motion: finite.min(0).max(1), abilities: z.boolean(), golden: z.boolean(),
  musicVolume: finite.min(0).max(1), effectsVolume: finite.min(0).max(1), ambienceVolume: finite.min(0).max(1), transitionsVolume: finite.min(0).max(1), finaleVolume: finite.min(0).max(1),
  durationMinutes: finite.min(15).max(180), holidayActions: z.array(z.string().trim().min(1).max(300)).max(50),
  hotkeys: z.record(z.string().max(30), z.string().max(30)),
}).strict();
export const roundSchema = z.object({
  id: identifier, title: z.string().trim().min(1).max(100), subtitle: z.string().max(180), description: z.string().max(800),
  instructions: z.array(z.string().min(1).max(300)).min(1).max(8), hostNotes: z.string().max(2000),
  multiplier: z.number().int().min(1).max(4), questions: z.array(questionSchema).min(1).max(200),
}).strict();
export const scenarioSchema = z.object({
  schemaVersion: z.literal(1), title: z.string().trim().min(1).max(100), date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  rounds: z.array(roundSchema).min(1).max(12), reserves: z.array(questionSchema).max(100), tieBreakers: z.array(questionSchema).max(20), settings: settingsSchema,
}).strict().superRefine((scenario, ctx) => {
  const roundIds = new Set<string>(); const questionIds = new Set<string>();
  scenario.rounds.forEach((round, roundIndex) => {
    if (roundIds.has(round.id)) ctx.addIssue({ code: 'custom', message: 'Идентификаторы раундов должны быть уникальны.', path: ['rounds', roundIndex, 'id'] });
    roundIds.add(round.id);
    if (!round.questions.some(question => question.enabled)) ctx.addIssue({ code: 'custom', message: 'В раунде должно остаться хотя бы одно включённое задание.', path: ['rounds', roundIndex, 'questions'] });
  });
  [...scenario.rounds.flatMap(round => round.questions), ...scenario.reserves, ...scenario.tieBreakers].forEach(question => {
    if (questionIds.has(question.id)) ctx.addIssue({ code: 'custom', message: `Повторяется идентификатор задания: ${question.id}` });
    questionIds.add(question.id);
  });
});
export function validateScenario(value: unknown): Scenario { return scenarioSchema.parse(value) as Scenario; }
