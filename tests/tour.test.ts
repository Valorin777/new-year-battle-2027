import { existsSync, readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { GameView, Scenario, ShowClient } from '../shared/model';
import { createTourScenario, TourController } from '../app/lib/tour-client';

function fixture(configure?: (scenario: Scenario) => void, full = false) {
  const scenario = structuredClone(rehearsalScenario);
  for (const q of scenario.rounds.flatMap(r => r.questions)) {
    q.durations = [3, 5, 8, 12, 18];
    if (q.kind !== 'quote') q.mediaId = 'audio-' + q.id;
  }
  scenario.rounds[4].questions[0].playbackRate = 1.35;
  configure?.(scenario);
  const sourceCommand = vi.fn(async () => ({ ok: true }));
  const sourceRequest = vi.fn(async () => scenario);
  const source: ShowClient = {
    getView: () => null,
    getActor: () => ({ id: 'real-organizer', role: 'admin', name: 'Организатор' }),
    getConnection: () => ({ status: 'online', error: null }),
    subscribe: () => () => {},
    command: sourceCommand,
    request: sourceRequest as ShowClient['request'],
    mediaUrl: id => 'https://show.example/api/media/' + id,
    getToken: () => 'fixture-only-media-access',
    getServerUrl: () => 'https://show.example',
    disconnect: vi.fn(),
  };
  let now = 1000;
  const controller = new TourController(scenario, source, { now: () => now, autoClock: false, full });
  return { scenario, source, sourceCommand, sourceRequest, controller, now: () => now, advance: (ms = 200) => { now += ms; controller.tick(now); } };
}

async function acknowledgeAudio(f: ReturnType<typeof fixture>) {
  const client = f.controller.getTVClient();
  let view = f.controller.getView();
  const isAudio = (v: GameView) => Boolean(v.question?.cue && (v.question.kind !== 'quote' || v.question.cue.mediaId));
  if (view.phase === 'question-ready' && isAudio(view) && !view.audioReady) {
    expect((await client.command({ type: 'audioClaim', cueId: view.audioCueId! })).ok).toBe(true);
    expect((await client.command({ type: 'audioReady', cueId: view.audioCueId!, ready: true })).ok).toBe(true);
  }
  view = f.controller.getView();
  if (view.phase === 'playing' && isAudio(view)) {
    expect((await client.command({ type: 'audioClaim', cueId: view.audioCueId! })).ok).toBe(true);
    expect((await client.command({ type: 'audioReady', cueId: view.audioCueId!, ready: true })).ok).toBe(true);
  }
  view = f.controller.getView();
  if (isAudio(view) && view.audioStartedAt !== null && view.audioEndedAt == null && f.now() >= view.audioStartedAt + view.question!.cue!.duration * 1000) {
    expect((await client.command({ type: 'audioEnded', cueId: view.audioCueId! })).ok).toBe(true);
  }
}

describe('isolated automatic show tour', () => {
  it('demonstrates typed answers, a longer clue after mistakes and a silent figurine round without live writes', async () => {
    const f = fixture(scenario => {
      scenario.settings.answerMode = 'automatic';
      scenario.rounds.push({ id: 'figures', title: 'Кино в миниатюре', subtitle: 'Фигурки', description: 'Узнайте историю', instructions: ['Выберите фильм'], hostNotes: '', multiplier: 1, questions: [{ ...scenario.rounds[0].questions[0], id: 'tour-figure', kind: 'film', answer: 'Гарри Поттер', alternatives: ['Harry Potter'], image: 'assets/figures/fixture.png', mediaId: null, durations: [20] }] });
    });
    const rounds = new Set<string>(); let retried = false; let received = false;
    try {
      f.controller.start();
      for (let i = 0; i < 4000; i++) {
        await acknowledgeAudio(f); const view = f.controller.getView();
        if (view.round) rounds.add(view.round.id);
        const status = f.controller.getCaptainClient('citrus').getView()?.answerStatus;
        received ||= !!status?.ownAnswer;
        retried ||= !!status?.ownAttemptHistory?.some(answer => !answer.correct) && !!status?.ownAnswer?.correct;
        if (view.phase === 'results') break;
        f.advance(200);
      }
      expect(f.controller.getView().phase).toBe('results'); expect(rounds.size).toBe(6);
      expect(received).toBe(true); expect(retried).toBe(true);
      expect(f.controller.getView().teams.every(team => team.score > 0)).toBe(true);
      expect(f.sourceCommand).not.toHaveBeenCalled(); expect(f.sourceRequest).not.toHaveBeenCalled();
    } finally { f.controller.disconnect(); }
  });
  it('selects one enabled question from each round without replacing media or changing the source pack', () => {
    const f = fixture();
    try {
      f.scenario.rounds[0].questions[0].enabled = false;
      const before = structuredClone(f.scenario);
      const tour = createTourScenario(f.scenario);
      expect(tour.rounds.map(r => r.questions.length)).toEqual([1, 1, 1, 1, 1]);
      expect(tour.rounds[0].questions[0].id).toBe(f.scenario.rounds[0].questions[1].id);
      expect(tour.rounds[4].questions[0].mediaId).toBe(f.scenario.rounds[4].questions[0].mediaId);
      expect(tour.rounds[4].questions[0].playbackRate).toBe(1.35);
      expect(tour.rounds[0].questions[0].durations).toEqual([3, 5, 8, 12, 18]);
      expect(tour.tieBreakers).toEqual([]);
      expect(tour.reserves).toEqual([]);
      expect(f.scenario).toEqual(before);
    } finally { f.controller.disconnect(); }
  });

  it('plays all five rounds, a wrong answer, scoring boards and ceremony without sending live commands', async () => {
    const f = fixture();
    const before = structuredClone(f.scenario);
    const phases = new Set<string>(); const rounds = new Set<string>(); const boards = new Map<string, { firstSeen: number; deadline: number }>();
    const completedBoards = new Set<string>();
    try {
      await f.controller.start();
      for (let i = 0; i < 3000 && f.controller.getView().phase !== 'results'; i++) {
        await acknowledgeAudio(f);
        const view = f.controller.getView(); phases.add(view.phase);
        if (view.phase === 'round-intro' && view.round) rounds.add(view.round.id);
        const key = String(view.roundIndex);
        if (view.phase === 'question-results' && !boards.has(key)) {
          expect(view.deadline).not.toBeNull();
          boards.set(key, { firstSeen: f.now(), deadline: view.deadline! });
        }
        for (const [round, board] of boards) if (round !== key || view.phase !== 'question-results') {
          if (!completedBoards.has(round)) {
            expect(f.now()).toBeGreaterThanOrEqual(board.deadline);
            expect(f.now() - board.firstSeen).toBeGreaterThanOrEqual(5800);
            completedBoards.add(round);
          }
        }
        f.advance();
      }
      const result = f.controller.getView();
      expect(result.phase).toBe('results');
      expect(rounds.size).toBe(5);
      expect(boards.size).toBe(5);
      for (const phase of ['buzz-open', 'answering', 'wrong', 'correct', 'reveal', 'question-results', 'final-countdown', 'nominations', 'podium-third', 'podium-second', 'winner']) expect(phases.has(phase), phase).toBe(true);
      expect(result.teams.every(team => team.score > 0)).toBe(true);
      expect(result.winnerIds).toHaveLength(1);
      expect(f.sourceCommand).not.toHaveBeenCalled();
      expect(f.sourceRequest).not.toHaveBeenCalled();
      expect(f.scenario).toEqual(before);
    } finally { f.controller.disconnect(); }
  });

  it('keeps phone views private and blocks writes through the delegated source client', async () => {
    const f = fixture();
    try {
      await f.controller.start();
      for (let i = 0; i < 200 && f.controller.getView().phase !== 'question-ready'; i++) f.advance();
      const phone = f.controller.getCaptainClient('polar'); const view = phone.getView();
      expect(view?.question).not.toBeNull();
      expect(view?.question?.cue).toBeUndefined();
      expect(view?.question?.answer).toBeUndefined();
      expect(view?.privateQuestion).toBeUndefined(); expect(view?.scenario).toBeUndefined();
      await expect(phone.request('/api/admin/backup', { method: 'POST', body: '{}' })).rejects.toThrow();
      expect(f.sourceCommand).not.toHaveBeenCalled(); expect(f.sourceRequest).not.toHaveBeenCalled();
    } finally { f.controller.disconnect(); }
  });

  it('keeps answer-reveal audio inside the verified length of a short recording', async () => {
    const f = fixture(scenario => { scenario.rounds[1].questions[0].durations = [3, 4, 5, 6, 8]; });
    try {
      f.controller.start(); let reveal: GameView | null = null;
      for (let i = 0; i < 1500; i++) {
        const view = f.controller.getView();
        if (view.roundIndex === 1 && ['playing', 'reveal'].includes(view.phase) && view.question?.cue?.answerReveal) { reveal = view; break; }
        await acknowledgeAudio(f); f.advance();
      }
      expect(reveal?.question?.cue).toBeDefined();
      expect(reveal!.question!.cue!.duration).toBeLessThanOrEqual(8);
      expect(f.sourceCommand).not.toHaveBeenCalled();
    } finally { f.controller.disconnect(); }
  });

  it('pauses, resumes and restarts only its virtual state, and releases its timer on disconnect', async () => {
    const f = fixture();
    try {
      await f.controller.start(); f.advance(1000);
      await f.controller.pause(); const revision = f.controller.getView().revision;
      f.advance(30_000);
      expect(f.controller.getView().phase).toBe('paused'); expect(f.controller.getView().revision).toBe(revision);
      await f.controller.resume(); expect(f.controller.getView().phase).not.toBe('paused');
      await f.controller.restart();
      expect(f.controller.getView().teams.map(t => t.score)).toEqual([0, 0, 0]);
      expect(f.controller.getView().roundIndex).toBe(0);
      expect(f.sourceCommand).not.toHaveBeenCalled();
    } finally { f.controller.disconnect(); }
    vi.useFakeTimers();
    try {
      const controller = new TourController(f.scenario, f.source); await controller.start();
      expect(vi.getTimerCount()).toBeGreaterThan(0);
      controller.disconnect(); expect(vi.getTimerCount()).toBe(0); expect(f.source.disconnect).not.toHaveBeenCalled();
    } finally { vi.useRealTimers(); }
  });
});

it.each(existsSync('.local/private-scenario.json') ? [false,true] : [false])('runs every enabled task through scoring and ceremony (private=%s)', async (usePrivate) => {
  const f = fixture(scenario => {
    if (usePrivate) Object.assign(scenario, JSON.parse(readFileSync('.local/private-scenario.json','utf8')));
    scenario.settings.answerMode = 'automatic';
  }, true);
  const expected = f.scenario.rounds.flatMap(r=>r.questions.filter(q=>q.enabled).map(q=>q.id));
  const scored = new Set<string>();
  try {
    f.controller.start();
    for (let i=0;i<30000;i++) {
      await acknowledgeAudio(f);
      const view = f.controller.getView();
      if (view.phase === 'question-results' && view.question) {
        const results = f.controller.getCaptainClient('polar').getView()?.answerStatus?.results;
        const skipped = view.settings.teamPaced && view.question.id === 'classics-03';
        expect(results?.filter(r=>r.correct).length, view.question.id).toBe(skipped ? 2 : 3);
        if (skipped) expect(results?.find(r=>r.teamId==='citrus')).toMatchObject({decision:'pass',points:0});
        scored.add(view.question.id);
      }
      if (view.phase === 'results') break;
      f.advance();
    }
    expect([...scored]).toEqual(expected);
    expect(f.controller.getView().phase).toBe('results');
    expect(f.sourceCommand).not.toHaveBeenCalled();
  } finally { f.controller.disconnect(); }
});
