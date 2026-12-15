import { partyQuiz } from '../../shared/quiz';
import { applyCommand, createGame, currentQuestion, viewFor } from '../../engine';
import type { Actor, CommandResult, ConnectionState, GameCommand, GameState, GameView, Scenario, ShowClient } from '../../shared/model';

const director: Actor = { id: 'tour-director', role: 'admin', name: 'Ведущий просмотра' };
const television: Actor = { id: 'tour-tv', role: 'tv', name: 'Телевизор просмотра' };
const sampleNames: Record<string, string> = { polar: 'Лена', citrus: 'Саша', midnight: 'Миша' };
const captain = (teamId: string): Actor => ({ id: 'tour-' + teamId, role: 'captain', teamId, name: sampleNames[teamId] || 'Капитан' });
const winners = ['polar', 'midnight', 'citrus', 'midnight', 'polar'];

/** An isolated full programme or sampler. Real recordings and question settings are retained. */
export function createTourScenario(source: Scenario, roundId?: string, full = false): Scenario {
  const scenario = source.settings.answerMode === 'automatic' && source.rounds.some(r => r.id === 'classics' && r.questions.some(q => q.id === 'classics-01'))
    ? partyQuiz(source) : structuredClone(source);
  if (roundId) scenario.rounds = scenario.rounds.filter(round => round.id === roundId);
  scenario.rounds = scenario.rounds.map(round => ({
    ...round, introSeconds: 2,
    questions: round.questions.filter(question => question.enabled).slice(0, full ? undefined : 1),
  })).filter(round => round.questions.length > 0);
  if (!scenario.rounds.length) throw new Error('В сценарии пока нет заданий для просмотра.');
  scenario.reserves = []; scenario.tieBreakers = [];
  Object.assign(scenario.settings, { autopilot: true, golden: false, countdownSeconds: 3, breakSeconds: 2, revealSeconds: 2 });
  return scenario;
}

/** In-memory game only. No command, player or score is ever sent to the source. */
export class TourController {
  readonly scenario: Scenario;
  private state: GameState;
  private listeners = new Set<() => void>();
  private clients = new Map<string, ShowClient>();
  private snapshots = new Map<string, GameView>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private connection: ConnectionState = { status: 'online', error: null };
  private closed = false;
  private manualTeam: string | null = null;
  setManualTeam(id: string | null) { this.manualTeam = id; }
  private started = false;
  private phaseKey = '';
  private phaseSince: number;
  private wrongQuestions = new Set<string>();
  private error: string | null = null;
  private readonly now: () => number;

  constructor(sourceScenario: Scenario, private source: ShowClient, options: { now?: () => number; autoClock?: boolean; roundId?: string; full?: boolean } = {}) {
    this.now = options.now || Date.now;
    this.scenario = createTourScenario(sourceScenario, options.roundId, options.full);
    this.state = this.fresh(); this.phaseSince = this.now(); this.markPhase(this.phaseSince);
    if (options.autoClock !== false) this.timer = setInterval(() => this.tick(), 120);
  }
  private fresh() {
    const state = createGame(this.scenario, 'live', 'tour-' + Math.random().toString(36).slice(2));
    for (const team of state.teams) {
      team.captainId = captain(team.id).id; team.ready = true;
      team.members = [{ id: team.captainId, name: captain(team.id).name, role: 'captain', connected: true }];
    }
    return state;
  }
  private markPhase(now: number) {
    const key = [this.state.phase, this.state.audioCueId, this.state.capturedTeamId].join(':');
    if (key !== this.phaseKey) { this.phaseKey = key; this.phaseSince = now; }
  }
  private publish(now: number) {
    this.markPhase(now); this.snapshots.clear();
    if (!this.closed) this.listeners.forEach(listener => listener());
  }
  private dispatch(command: GameCommand, actor: Actor, now = this.now()): CommandResult {
    if (this.closed) return { ok: false, code: 'CLOSED', error: 'Просмотр уже закрыт.' };
    try {
      const before = this.state;
      this.state = applyCommand(before, command, actor, this.scenario, now);
      if (this.state !== before) {
        // Only the non-musical interludes are shortened for this guided view.
        if (before.phase !== this.state.phase) {
          const short: Partial<Record<GameState['phase'], number>> = { rules: 6, 'round-results': 3.5, nominations: 8, winner: 8 };
          const seconds = short[this.state.phase];
          if (seconds !== undefined && this.state.deadline !== null) this.state.deadline = Math.min(this.state.deadline, now + seconds * 1000);
        }
        this.publish(now);
      }
      return { ok: true, view: this.project(actor) };
    } catch (reason) {
      const exception = reason as { code?: string; message?: string };
      return { ok: false, code: exception.code || 'INVALID_ACTION', error: exception.message || 'Не удалось продолжить просмотр.' };
    }
  }
  private project(actor: Actor) {
    let view = this.snapshots.get(actor.id);
    if (!view) {
      const questions = this.scenario.rounds.flatMap(round => round.questions);
      view = viewFor(this.state, this.scenario, actor, {
        online: true, tvConnected: true, tvAudioReady: this.state.audioReady,
        hostCount: 1, captainCount: 3, serverTime: this.now(), readyQuestions: questions.length,
        totalQuestions: questions.length, missingMedia: 0,
      });
      const question = currentQuestion(this.state, this.scenario);
      if (view.question?.cue?.answerReveal && question) {
        // The validated hint ladder guarantees this much real source audio.
        // A short spoken line must not inherit the normal sixteen-second reveal.
        view.question.cue.duration = Math.min(view.question.cue.duration, Math.max(...question.durations));
      }
      this.snapshots.set(actor.id, view);
    }
    return view;
  }
  private roleClient(actor: Actor): ShowClient {
    let client = this.clients.get(actor.id);
    if (!client) {
      client = {
        getView: () => this.project(actor), getActor: () => actor,
        getConnection: () => this.connection, subscribe: this.subscribe,
        command: async command => this.dispatch(command, actor),
        request: async <T>(path: string, init: RequestInit = {}): Promise<T> => {
          if (!['GET', 'HEAD'].includes((init.method || 'GET').toUpperCase())) throw new Error('В этом просмотре используются только примеры. Загрузки и изменения доступны в настоящей игре.');
          return this.source.request<T>(path, init);
        },
        mediaUrl: id => this.source.mediaUrl(id),
        getToken: () => actor.role === 'tv' ? this.source.getToken() : null,
        getServerUrl: () => this.source.getServerUrl(), disconnect() {},
      };
      this.clients.set(actor.id, client);
    }
    return client;
  }
  getTVClient = () => this.roleClient(television);
  getCaptainClient = (teamId: string) => this.roleClient(captain(teamId));
  getView = () => this.project(television);
  getError = () => this.error;
  hasStarted = () => this.started;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };

  start() {
    if (this.closed || this.started) return;
    this.started = true; this.error = null;
    this.dispatch({ type: 'start' }, director);
  }
  pause() { this.dispatch({ type: 'pause' }, director); }
  resume() {
    if (!['paused', 'technical-pause'].includes(this.state.phase)) return;
    const result = this.dispatch({ type: 'resume' }, director);
    if (result.ok) { this.error = null; this.dispatch({ type: 'autopilot', enabled: true }, director); }
  }
  restart() {
    const running = this.started;
    this.state = this.fresh(); this.wrongQuestions.clear(); this.phaseKey = ''; this.started = false; this.error = null;
    this.publish(this.now());
    if (running) this.start();
  }
  tick(now = this.now()) {
    if (this.closed || !this.started || ['paused', 'technical-pause', 'results'].includes(this.state.phase)) return;
    const tick = this.dispatch({ type: 'tick' }, director, now);
    if (!tick.ok) { this.error = tick.error || 'Просмотр остановился.'; this.pause(); return; }
    const state = this.state; const question = currentQuestion(state, this.scenario);
    if (!question) return;
    if (state.settings.answerMode === 'automatic') {
      if (state.phase !== 'buzz-open' || state.resolved || state.audioEndedAt == null) return;
      // Let the audience see the phrase grow before the virtual teams guess.
      if (!state.settings.teamPaced && question.kind === 'quote' && !question.mediaId && state.hintIndex < Math.min(2, question.durations.length - 1)) return;
      const start = Math.max(state.audioEndedAt, this.phaseSince);
      if (question.id === 'words-05' && question.kind === 'quote' && question.durations.length === 1 && now < start + 12000) return;
      const first = winners[(state.roundIndex + state.questionIndex) % winners.length];
      const order = [first, ...state.teams.map(team => team.id).filter(id => id !== first)];
      for (let index = 0; index < order.length; index++) {
        const teamId = order[index];
        if (teamId === this.manualTeam) continue;
        const status = this.project(captain(teamId)).answerStatus;
        if (!status?.open || status.ownAnswer?.decision === 'pass' || status.ownAnswer?.correct || status.ownAnswer?.hintIndex === status.hintIndex || now < start + 1400 + index * 1100) continue;
        const more = state.settings.teamPaced && (
          (question.id === 'classics-01' && teamId === 'midnight' && state.hintIndex < 3) ||
          (question.id === 'words-05' && state.hintIndex === 0) ||
          (question.mediaId && state.questionIndex % 3 === 1 && state.hintIndex === 0 && teamId !== first)
        );
        const pass = state.settings.teamPaced && question.id === 'classics-03' && teamId === 'citrus';
        const wrong = state.roundIndex === 1 && state.questionIndex === 0 && status.hintIndex === 0;
        this.dispatch({ type: 'submitAnswer', questionId: question.id, hintIndex: status.hintIndex, ...(pass ? { decision: 'pass' } : more ? { decision: 'more' } : { text: wrong ? 'Совсем другая история' : question.answer }) }, captain(teamId), now);
        break;
      }
      return;
    }
    if (state.phase === 'buzz-open' && !state.resolved) {
      const ended = state.audioEndedAt;
      if (ended == null || now < Math.max(ended, this.phaseSince) + 1000) return;
      if (question.kind === 'quote' && !question.mediaId && state.hintIndex < 2) {
        this.dispatch({ type: 'hint' }, director, now); return;
      }
      const wrongFirst = state.roundIndex === 1 && !this.wrongQuestions.has(question.id);
      const teamId = wrongFirst ? 'citrus' : winners[(state.roundIndex + state.questionIndex) % winners.length];
      const target = state.teams.find(team => team.id === teamId && !state.blockedTeamIds.includes(team.id)) || state.teams.find(team => !state.blockedTeamIds.includes(team.id));
      if (target) this.dispatch({ type: 'buzz', teamId: target.id, cueId: state.audioCueId || undefined }, captain(target.id), now);
    } else if (state.phase === 'answering' && now >= this.phaseSince + 1600) {
      const wrong = state.roundIndex === 1 && !this.wrongQuestions.has(question.id) && state.capturedTeamId === 'citrus';
      if (wrong) this.wrongQuestions.add(question.id);
      this.dispatch({ type: 'answer', correct: !wrong, teamId: state.capturedTeamId || undefined, cueId: state.audioCueId || undefined }, director, now);
    }
  }
  disconnect() {
    if (this.closed) return;
    this.closed = true; if (this.timer) clearInterval(this.timer); this.timer = null;
    this.listeners.clear(); this.snapshots.clear(); this.clients.clear();
  }
}
