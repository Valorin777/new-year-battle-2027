import { expect, it } from 'vitest';
import { restoreAnswerClock } from '../shared/answer-clock';
import { createGame } from '../engine';
import { rehearsalScenario } from '../engine/rehearsal-content';

it('uses the pause instant, preserves receipts and excludes time paused before export', () => {
  const state = createGame(rehearsalScenario, 'rehearsal');
  Object.assign(state.settings, { answerMode: 'automatic' });
  Object.assign(state, { answerOpenedAt: 1000, answerPausedAt: 1200, phase: 'paused', resumePhase: 'buzz-open' });
  restoreAnswerClock(state, 20000, 5000);
  expect(state.answerOpenedAt).toBe(19800); expect(state.answerPausedAt).toBe(20000);
});

it('starts an old snapshot with no known receipt at zero elapsed and ignores future source clocks', () => {
  for (const exportedAt of [undefined, 50000]) {
    const state = createGame(rehearsalScenario, 'rehearsal'); state.settings.answerMode = 'automatic'; state.answerOpenedAt = 1000;
    restoreAnswerClock(state, 20000, exportedAt);
    expect(state.answerOpenedAt).toBe(20000); expect(state.answerPausedAt).toBe(20000);
  }
});

it('keeps completed results and legacy host games unchanged', () => {
  for (const resolved of [false, true]) {
    const state = createGame(rehearsalScenario, 'rehearsal');
    if (resolved) state.settings.answerMode = 'automatic';
    state.resolved = resolved; state.answerOpenedAt = 1000;
    const before = structuredClone(state); restoreAnswerClock(state, 20000, 2000);
    expect(state).toEqual(before);
  }
});
