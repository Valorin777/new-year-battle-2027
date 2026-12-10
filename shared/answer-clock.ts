import type { GameState } from './model';

/** Restore logical answering time without charging teams for time spent in a saved file. */
export function restoreAnswerClock(state: GameState, now: number, savedAt?: number): void {
  if (state.settings.answerMode !== 'automatic' || state.answerOpenedAt == null || state.resolved) return;
  const lastReceipt = Math.max(0, ...(state.answerSubmissions ?? []).map(item => item.elapsedMs));
  // A paused snapshot stopped its clock before it was exported. Old snapshots
  // have no timestamp; their last receipt is the only known logical elapsed time.
  const reference = state.answerPausedAt ?? savedAt;
  const recordedElapsed = reference !== undefined && reference !== null && Number.isFinite(reference) && reference <= now
    ? Math.max(0, reference - state.answerOpenedAt) : 0;
  const elapsed = Math.min(now, Math.max(lastReceipt, recordedElapsed));
  state.answerOpenedAt = now - elapsed;
  state.answerPausedAt = now;
}
