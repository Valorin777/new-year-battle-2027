import { describe, expect, it } from 'vitest';
import { applyCommand, createGame, currentQuestion, GameError, viewFor } from '../engine';
import { rehearsalScenario } from '../engine/rehearsal-content';
import { ANSWER_CATALOG } from '../shared/answer-catalog';
import { commandSchema, questionSchema, validateSnapshot } from '../shared/schema';
import type { Actor, GameCommand, GameState, Question, Scenario, ServerHealth } from '../shared/model';

const host: Actor = { id: 'host-auto', role: 'host', name: 'Ведущий' };
const tv: Actor = { id: 'tv-auto', role: 'tv', name: 'TV' };
const captain = (teamId = 'polar'): Actor => ({ id: `virtual-${teamId}`, teamId, role: 'captain', name: 'Капитан' });
const health: ServerHealth = { online: true, tvConnected: true, tvAudioReady: true, hostCount: 1, captainCount: 3, serverTime: 1000, missingMedia: 0, readyQuestions: 36, totalQuestions: 36 };
function fixture(overrides: Partial<Question> = {}): Scenario {
  const pack = structuredClone(rehearsalScenario);
  Object.assign(pack.settings, { answerMode: 'automatic', answerSeconds: 2, golden: false });
  Object.assign(pack.rounds[0]!.questions[0]!, { kind: 'film', answer: 'Гарри Поттер', alternatives: ['Harry Potter'], durations: [3, 5, 8], ...overrides });
  return pack;
}
const step = (state: GameState, pack: Scenario, command: GameCommand, actor = host, now = 1000) => applyCommand(state, command, actor, pack, now);
function prepared(pack: Scenario): GameState {
  let state = createGame(pack, 'rehearsal', 'auto-game');
  for (const type of ['skipIntro', 'start', 'next', 'next', 'next'] as const) state = step(state, pack, { type, ...(type === 'start' ? { enabled: false } : {}) });
  state.settings.autopilot = true;
  return state;
}
function opened(pack: Scenario, state = prepared(pack), now = 1000): GameState {
  state = step(state, pack, { type: 'audioReady' }, tv, now);
  state = step(state, pack, { type: 'play' }, host, now);
  return step(state, pack, { type: 'audioReady' }, tv, now);
}
function answer(state: GameState, pack: Scenario, teamId: string, text = 'Harry Potter', now = 1100): GameState {
  return step(state, pack, { type: 'submitAnswer', questionId: currentQuestion(state, pack)!.id, hintIndex: state.answerHintIndex, text }, captain(teamId), now);
}
const code = (work: () => unknown) => { try { work(); } catch (error) { return error instanceof GameError ? error.code : 'OTHER'; } return null; };

describe('automatic answers: authority and privacy', () => {
  it('accepts every catalogue option id over the wire', () => {
    for (const option of ANSWER_CATALOG) expect(commandSchema.safeParse({id:'answer-test-001', command:{type:'submitAnswer', questionId:'words-01', hintIndex:0, answerId:option.id}}).success, option.id).toBe(true);
  });
  it('keeps strict ID validation for other fields', () => {
    expect(commandSchema.safeParse({id:'answer-test-001', command:{type:'submitAnswer', questionId:'words-ь', hintIndex:0, answerId:'film-ivan-vasilьevich-menyaet-professiyu'}}).success).toBe(false);
  });

  it('opens only after actual sound starts and records a server receipt without exposing another team’s answer', () => {
    const pack = fixture(); let state = prepared(pack);
    expect(viewFor(state, pack, captain(), health).answerStatus?.open).toBe(false);
    expect(code(() => answer(state, pack, 'polar'))).toBe('ANSWER_CLOSED');
    state = opened(pack, state); state = answer(state, pack, 'polar');
    const own = viewFor(state, pack, captain(), health); const other = viewFor(state, pack, captain('citrus'), health);
    expect(own.answerStatus?.ownAnswer).toMatchObject({ correct: true, text: 'Harry Potter', receivedAt: 1100, elapsedMs: 100, order: 1, hintIndex: 0 });
    expect(own.answerStatus?.results).toBeUndefined(); expect(other.answerStatus?.ownAnswer).toBeUndefined();
    expect(other.answerStatus?.submittedTeamIds).toEqual(['polar']);
    expect(other.teams.map(team => [team.score, team.correctAnswers])).toEqual([[0, 0], [0, 0], [0, 0]]);
    const serialized = JSON.stringify(other);
    for (const privateField of ['answerSubmissions', 'automaticScores', 'answerOpenedAt', 'answerHintIndex', 'Harry Potter']) expect(serialized).not.toContain(privateField);
  });

  it('uses serialized server order at identical timestamps, then awards all correct teams at 100%, 75%, 50%', () => {
    const pack = fixture(); let state = opened(pack);
    state = answer(state, pack, 'citrus', 'Harry Potter', 1200);
    state = answer(state, pack, 'polar', 'Harry Potter', 1200);
    state = answer(state, pack, 'midnight', 'Harry Potter', 1200);
    expect(state.resolved).toBe(true); expect(state.phase).toBe('playing');
    expect(state.teams.map(team => team.score)).toEqual([4, 5, 3]);
    const results = viewFor(state, pack, tv, health).answerStatus!.results!;
    expect(results.map(row => [row.teamId, row.order, row.rank, row.points, row.elapsedMs])).toEqual([['citrus', 1, 1, 5, 200], ['polar', 2, 2, 4, 200], ['midnight', 3, 3, 3, 200]]);
    expect(code(() => answer(state, pack, 'citrus'))).toBe('ANSWER_CLOSED');
    expect(state.teams.map(team => team.correctAnswers)).toEqual([1, 1, 1]);
  });

  it('rejects spectators, previous captains, cross-team claims, stale questions, late submissions and unknown choices', () => {
    const pack = fixture(); const state = opened(pack); const q = currentQuestion(state, pack)!;
    const command: GameCommand = { type: 'submitAnswer', questionId: q.id, text: 'Harry Potter' };
    expect(code(() => step(state, pack, command, { ...captain(), role: 'spectator' }))).toBe('CAPTAIN_REQUIRED');
    expect(code(() => step(state, pack, command, { ...captain(), id: 'old-captain' }))).toBe('CAPTAIN_REQUIRED');
    expect(code(() => step(state, pack, { ...command, teamId: 'citrus' }, captain()))).toBe('FORBIDDEN');
    expect(code(() => step(state, pack, { ...command, questionId: 'previous-question' }, captain()))).toBe('STALE_QUESTION');
    expect(code(() => step(state, pack, { ...command, answerId: 'does-not-exist' }, captain()))).toBe('ANSWER_NOT_FOUND');
    expect(code(() => step(state, pack, command, captain(), state.deadline!))).toBe('ANSWER_CLOSED');
    expect(state.answerSubmissions).toEqual([]);
  });

  it('does not accept an unrelated cover with an identical song title', () => {
    const pack = fixture({ kind: 'song', answer: 'Wham! — Last Christmas', alternatives: ['Last Christmas'] });
    const option = ANSWER_CATALOG.find(item => item.title === 'Last Christmas' && item.artist === 'Ariana Grande')!;
    expect(option).toBeDefined(); let state = opened(pack);
    state = step(state, pack, { type: 'submitAnswer', questionId: currentQuestion(state, pack)!.id, answerId: option.id }, captain(), 1100);
    expect(viewFor(state, pack, captain(), health).answerStatus?.ownAnswer?.correct).toBe(false);
  });
});

describe('Songless attempts and automatic transitions', () => {
  it('gives a wrong team another attempt only after the next longer clue actually begins', () => {
    const pack = fixture(); let state = opened(pack);
    state = answer(state, pack, 'polar'); state = answer(state, pack, 'citrus', 'Другой фильм'); state = answer(state, pack, 'midnight', 'Ещё один фильм');
    expect(state.phase).toBe('question-ready'); expect(state.hintIndex).toBe(1); expect(state.answerHintIndex).toBe(0);
    expect(code(() => answer(state, pack, 'citrus'))).toBe('ALREADY_ANSWERED');
    expect(code(() => step(state, pack, { type: 'submitAnswer', questionId: currentQuestion(state, pack)!.id, hintIndex: 1, text: 'Harry Potter' }, captain('citrus')))).toBe('STALE_HINT');
    state = opened(pack, state, 2000);
    expect(viewFor(state, pack, captain('citrus'), health).answerStatus?.hintIndex).toBe(1);
    expect(code(() => answer(state, pack, 'polar'))).toBe('ALREADY_CORRECT');
    state = answer(state, pack, 'citrus', 'Harry Potter', 2100); state = answer(state, pack, 'midnight', 'Harry Potter', 2200);
    expect(state.resolved).toBe(true); expect(state.teams.map(team => team.score)).toEqual([5, 3, 2]);
    expect(state.teams.map(team => team.wrongAnswers)).toEqual([0, 1, 1]);
    expect(viewFor(state, pack, captain('citrus'), health).answerStatus?.ownAttemptHistory).toHaveLength(2);
    expect(viewFor(state, pack, tv, health).answerStatus?.results).toHaveLength(3);
  });

  it('retains a partial answer through a timed hint advance and rejects the previous hint token', () => {
    const pack = fixture(); let state = opened(pack); state = answer(state, pack, 'polar');
    state = step(state, pack, { type: 'audioEnded' }, tv, 4000);
    expect(state.deadline).toBe(6000); state = step(state, pack, { type: 'tick' }, host, 6000);
    state = opened(pack, state, 7000);
    expect(state.answerSubmissions).toHaveLength(1);
    expect(code(() => step(state, pack, { type: 'submitAnswer', questionId: currentQuestion(state, pack)!.id, hintIndex: 0, text: 'Harry Potter' }, captain('citrus'), 7100))).toBe('STALE_HINT');
    expect(viewFor(state, pack, captain(), health).answerStatus?.ownAnswer?.correct).toBe(true);
  });

  it('does not skip a not-yet-started longer clue when late answers finish the previous clue', () => {
    const pack = fixture(); let state = opened(pack); state = answer(state, pack, 'polar');
    state = step(state, pack, { type: 'audioEnded' }, tv, 4000);
    state = step(state, pack, { type: 'tick' }, host, 6000);
    expect(state.hintIndex).toBe(1); expect(state.answerHintIndex).toBe(0);
    state = answer(state, pack, 'citrus', 'Другой фильм', 6100);
    state = answer(state, pack, 'midnight', 'Другой фильм', 6200);
    expect(state.hintIndex).toBe(1); expect(state.phase).toBe('question-ready');
    state = opened(pack, state, 7000);
    expect(state.answerHintIndex).toBe(1);
  });

  it('reveals after everyone attempts the final clue, without waiting for its deadline', () => {
    const pack = fixture({ durations: [3] }); let state = opened(pack);
    for (const teamId of ['polar', 'citrus', 'midnight']) state = answer(state, pack, teamId, 'Другой фильм');
    expect(state.resolved).toBe(true); expect(state.phase).toBe('playing');
    expect(state.teams.map(team => team.score)).toEqual([0, 0, 0]); expect(state.teams.map(team => team.wrongAnswers)).toEqual([1, 1, 1]);
  });

  it('finishes every hint automatically, plays the reveal, holds the animated scoreboard and prepares the next question', () => {
    const pack = fixture(); let state = opened(pack);
    state = step(state, pack, { type: 'audioEnded' }, tv, 4000); state = step(state, pack, { type: 'tick' }, host, 6000);
    state = opened(pack, state, 7000); state = step(state, pack, { type: 'audioEnded' }, tv, 12000); state = step(state, pack, { type: 'tick' }, host, 14000);
    state = opened(pack, state, 15000); state = step(state, pack, { type: 'audioEnded' }, tv, 23000); state = step(state, pack, { type: 'tick' }, host, 25000);
    expect(state.resolved).toBe(true); expect(state.phase).toBe('playing');
    state = step(state, pack, { type: 'audioReady' }, tv, 26000); expect(state.phase).toBe('reveal');
    state = step(state, pack, { type: 'audioEnded' }, tv, 42000); state = step(state, pack, { type: 'tick' }, host, 47000);
    expect(state.phase).toBe('question-results'); expect(state.deadline).toBe(53000);
    state = step(state, pack, { type: 'tick' }, host, 53000);
    expect(state.phase).toBe('question-ready'); expect(state.questionIndex).toBe(1); expect(state.answerOpenedAt).toBeNull(); expect(state.answerSubmissions).toEqual([]);
  });

  it('rolls back every awarded team and wrong attempt when replaying an automatically checked question', () => {
    const pack = fixture(); let state = opened(pack);
    state = answer(state, pack, 'polar'); state = answer(state, pack, 'citrus', 'Другой фильм'); state = answer(state, pack, 'midnight');
    state = opened(pack, state, 2000); state = answer(state, pack, 'citrus', 'Harry Potter', 2100);
    expect(state.teams.some(team => team.score > 0)).toBe(true);
    state = step(state, pack, { type: 'replay' });
    expect(state.teams.map(team => [team.score, team.correctAnswers, team.wrongAnswers])).toEqual([[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    expect(state.automaticScores).toEqual({}); expect(state.answerSubmissions).toEqual([]);
  });
});

describe('visual questions, recovery and protocol', () => {
  it('runs an image question in live mode without a music file and never emits a synthetic audio cue', () => {
    const pack = fixture({ image: 'assets/figures/figure-01.webp', mediaId: null, durations: [15] }); let state = prepared(pack); state.mode = 'live';
    expect(viewFor(state, pack, tv, health).question?.mediaReady).toBe(true);
    expect(viewFor(state, pack, tv, health).question?.cue).toBeUndefined();
    state = step(state, pack, { type: 'play' }, host, 2000);
    expect(state.phase).toBe('buzz-open'); expect(state.answerOpenedAt).toBe(2000);
    for (const teamId of ['polar', 'citrus', 'midnight']) state = answer(state, pack, teamId, 'Harry Potter', 2100);
    expect(state.phase).toBe('reveal'); expect(state.audioCueId).toBeNull();
  });

  it('excludes time spent paused from the displayed response time', () => {
    const pack = fixture(); let state = opened(pack);
    state = step(state, pack, { type: 'pause' }, host, 2000);
    state = step(state, pack, { type: 'resume' }, host, 12000);
    state = opened(pack, state, 13000); state = answer(state, pack, 'polar', 'Harry Potter', 13100);
    expect(viewFor(state, pack, captain(), health).answerStatus?.ownAnswer?.elapsedMs).toBe(2100);
  });

  it('allows only tied captains and awards the first correct tie-break answer one deciding point', () => {
    const pack = fixture(); Object.assign(pack.tieBreakers[0]!, { kind: 'film', answer: 'Гарри Поттер', alternatives: ['Harry Potter'] });
    let state = prepared(pack); state.tieBreakerIndex = 0; state.tiedTeamIds = ['polar', 'citrus']; state = step(state, pack, { type: 'replay' }); state = opened(pack, state);
    expect(code(() => answer(state, pack, 'midnight'))).toBe('TEAM_NOT_ELIGIBLE');
    state = answer(state, pack, 'citrus'); state = answer(state, pack, 'polar');
    expect(state.teams.map(team => team.score)).toEqual([0, 1, 0]);
  });

  it('round-trips private attempt history and rejects forged transport fields and unsafe image paths', () => {
    const pack = fixture(); let state = opened(pack); state = answer(state, pack, 'polar', 'Другой фильм');
    expect(validateSnapshot({ schemaVersion: 1, scenario: pack, state }).state.answerSubmissions).toEqual(state.answerSubmissions);
    const duplicate = structuredClone(state); duplicate.answerSubmissions!.push({ ...duplicate.answerSubmissions![0]!, order: 2 });
    expect(() => validateSnapshot({ schemaVersion: 1, scenario: pack, state: duplicate })).toThrow();
    const wrongQuestion = structuredClone(state); wrongQuestion.answerSubmissions![0]!.questionId = 'previous-question';
    expect(() => validateSnapshot({ schemaVersion: 1, scenario: pack, state: wrongQuestion })).toThrow();
    expect(commandSchema.safeParse({ id: 'request-123', command: { type: 'submitAnswer', text: 'film' } }).success).toBe(false);
    expect(commandSchema.safeParse({ id: 'request-123', command: { type: 'submitAnswer', questionId: 'film-1' } }).success).toBe(false);
    expect(commandSchema.safeParse({ id: 'request-123', command: { type: 'submitAnswer', questionId: 'film-1', text: 'film', receivedAt: 1 } }).success).toBe(false);
    const question = pack.rounds[0]!.questions[0]!;
    for (const image of ['https://example.com/film.webp', 'assets/figures/../film.webp', 'assets/figures/film.webp?answer=film']) expect(questionSchema.safeParse({ ...question, image }).success).toBe(false);
    expect(questionSchema.safeParse({ ...question, image: 'assets/figures/figure-01.webp' }).success).toBe(true);
    expect(code(() => step(state, pack, { type: 'ability', ability: 'joker' }, captain()))).toBe('ABILITY_DISABLED');
    expect(code(() => step(state, pack, { type: 'setSettings', settings: { answerMode: 'host' } }))).toBe('ANSWER_MODE_LOCKED');
  });
});

it('shows a complete one-stage quote on TV and phone for twenty seconds',()=>{
  const phrase='Здесь видна вся фраза с первого слова до последнего.';
  const pack=fixture({kind:'quote',phrase,mediaId:null,durations:[20]});
  let state=step(prepared(pack),pack,{type:'play'},host,1000);
  for(const actor of [tv,captain()]) expect(viewFor(state,pack,actor,health).question?.words.join(' ')).toBe(phrase);
  expect(state.deadline).toBe(21000);
  state=step(state,pack,{type:'tick'},host,20999);
  expect(state.phase).toBe('buzz-open');
  expect(step(state,pack,{type:'tick'},host,21000).phase).toBe('reveal');
});

describe('captains control the next clue',()=>{
  function paced(overrides:Partial<Question>={}) {
    const pack=fixture(overrides);
    pack.settings.teamPaced=true;
    return pack;
  }
  function decide(state:GameState,pack:Scenario,id:string,decision:'pass'|'more',now=5100) {
    return step(state,pack,{type:'submitAnswer',questionId:currentQuestion(state,pack)!.id,hintIndex:state.answerHintIndex,decision},captain(id),now);
  }
  it('holds a vote indefinitely, rejects repeats and preserves equal points regardless of typing speed',()=>{
    const pack=paced();
    let state=step(opened(pack),pack,{type:'audioEnded'},tv,4000);
    state=decide(state,pack,'polar','more');
    expect(code(()=>decide(state,pack,'polar','more'))).toBe('ALREADY_ANSWERED');
    state=answer(state,pack,'citrus','Harry Potter',6000);
    state=step(state,pack,{type:'tick'},host,999000);
    expect(state.phase).toBe('buzz-open');expect(state.deadline).toBeNull();
    state=answer(state,pack,'midnight','Harry Potter',999100);
    expect(state.hintIndex).toBe(1);
    state=opened(pack,state,1000000);
    state=decide(state,pack,'polar','pass',1001000);
    expect(state.resolved).toBe(true); expect(state.phase).toBe('playing');
    expect(state.teams.map(t=>t.score)).toEqual([0,5,5]);
    expect(state.teams[0].wrongAnswers).toBe(0);
    expect(validateSnapshot({schemaVersion:1,scenario:pack,state}).state.resolved).toBe(true);
  });
  it('waits for the third vote, keeps a pass across hints, and rejects a request on the last hint',()=>{
    const pack=paced();
    let state=opened(pack);
    for(const id of ['polar','midnight'])state=decide(state,pack,id,'more',1500);
    expect(state.hintIndex).toBe(0);
    state=decide(state,pack,'citrus','more',1600);
    expect(state.hintIndex).toBe(1);
    state=opened(pack,state,6000);
    state=decide(state,pack,'polar','pass',6200);
    state=answer(state,pack,'midnight','ошибка',6300);
    state=decide(state,pack,'citrus','more',6400);
    state=opened(pack,state,10000);
    expect(state.hintIndex).toBe(2);
    expect(code(()=>answer(state,pack,'polar','Harry Potter',10100))).toBe('SKIPPED');
    expect(code(()=>decide(state,pack,'midnight','more',10100))).toBe('LAST_HINT');
    state=decide(state,pack,'midnight','pass',10200);
    state=decide(state,pack,'citrus','pass',10300);
    expect(state.resolved).toBe(true);
    expect(state.teams.map(t=>t.score)).toEqual([0,0,0]);
    expect(state.teams.map(t=>t.wrongAnswers)).toEqual([0,0,1]);
  });
  it('keeps the complete phrase and shows context only after everyone decides',()=>{
    const pack=paced({kind:'quote',mediaId:null,durations:[1,2],phrase:'Вся фраза целиком',joker:'Подсказка'});
    let state=step(prepared(pack),pack,{type:'play'});
    const view=()=>viewFor(state,pack,captain(),health);
    expect(view().question?.words.join(' ')).toBe('Вся фраза целиком');
    expect(view().question?.quoteContext).toBeUndefined();
    state=decide(state,pack,'midnight','more');
    state=decide(state,pack,'citrus','pass');
    state=step(state,pack,{type:'tick'},host,90000);
    expect(state.deadline).toBeNull();
    state=decide(state,pack,'polar','more',90100);
    state=step(state,pack,{type:'play'},host,94000);
    expect(view().question?.quoteContext).toBe('Подсказка');
    expect(view().answerStatus?.passedTeamIds).toEqual(['citrus']);
  });
});
