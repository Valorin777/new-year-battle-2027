import { describe, expect, it } from 'vitest';
import { applyCommand, calculatePoints, createGame, currentQuestion, GameError, viewFor } from '../engine';
import { rehearsalScenario } from '../engine/rehearsal-content';
import { defaultScenario } from '../server/content';
import { validateScenario } from '../server/content-validation';
import type { Actor, GameCommand, GameState, Scenario, ServerHealth } from '../shared/model';

const host: Actor = { id: 'host-a', role: 'host', name: 'Ведущий' };
const admin: Actor = { id: 'admin-a', role: 'admin', name: 'Администратор' };
const tv: Actor = { id: 'tv-a', role: 'tv', name: 'TV' };
const captain = (teamId = 'polar'): Actor => ({ id: `virtual-${teamId}`, teamId, role: 'captain', name: 'Капитан' });
const spectator: Actor = { id: 'viewer', teamId: 'polar', role: 'spectator', name: 'Зритель' };
const health: ServerHealth = { online: true, tvConnected: true, tvAudioReady: true, hostCount: 2, captainCount: 3, serverTime: 1000, missingMedia: 0, readyQuestions: 36, totalQuestions: 36 };
const step = (s: GameState, c: GameCommand, actor = host, pack = rehearsalScenario, now = 1000) => applyCommand(s, c, actor, pack, now);
function ready(pack: Scenario = rehearsalScenario): GameState {
  let state = createGame(pack, 'rehearsal', 'test-game');
  for (const command of ['skipIntro', 'start', 'next', 'next', 'next'] as const) state = step(state, { type: command, ...(command === 'start' ? { enabled: false } : {}) }, host, pack);
  return state;
}
function open(state = ready(), pack = rehearsalScenario, now = 1000) {
  state = step(state, { type: 'audioReady', ready: true }, tv, pack, now);
  state = step(state, { type: 'play' }, host, pack, now);
  return step(state, { type: 'audioReady', ready: true }, tv, pack, now);
}
function privateFixture(): Scenario {
  const pack = structuredClone(rehearsalScenario);
  pack.rounds[0]!.questions[0]!.answer = 'PRIVATE_FIXTURE_AUDIO';
  pack.rounds[0]!.questions[0]!.source = 'never-send-this-original.wav';
  pack.rounds[0]!.questions[1]!.answer = 'PRIVATE_FUTURE_ANSWER';
  pack.rounds[2]!.questions[0]!.phrase = 'Скоро друзья поймают первый праздничный сигнал';
  pack.rounds[2]!.questions[0]!.answer = 'PRIVATE_TEXT_STORY';
  return pack;
}
const code = (fn: () => unknown) => { try { fn(); } catch (error) { return error instanceof GameError ? error.code : 'OTHER'; } return null; };

describe('content contract and validation', () => {
  it('validates the musical programme, the private figurine round and all reserves', () => {
    expect(defaultScenario.rounds.filter(r => r.id !== 'figures').map(r => r.questions.length)).toEqual([6, 8, 6, 8, 8]);
    if (defaultScenario.settings.answerMode === 'automatic') {
      const figures = defaultScenario.rounds.find(r => r.id === 'figures');
      expect(figures?.questions).toHaveLength(8);
      expect(figures?.questions.every(q => q.image?.startsWith('assets/figures/') && q.mediaId === null)).toBe(true);
      expect(defaultScenario.rounds.flatMap(r => r.questions)).toHaveLength(44);
    }
    expect(defaultScenario.reserves).toHaveLength(8); expect(defaultScenario.tieBreakers).toHaveLength(3);
    expect(validateScenario(defaultScenario)).toEqual(defaultScenario);
  });
  it('keeps actual answers out of the original rehearsal pack', () => {
    const rehearsal = JSON.stringify(rehearsalScenario);
    expect(rehearsal).not.toContain('PRIVATE_FIXTURE_AUDIO'); expect(rehearsal).not.toContain('PRIVATE_FUTURE_ANSWER');
    expect(rehearsalScenario.rounds.flatMap(r => r.questions)).toHaveLength(36);
  });
  it('rejects duplicate IDs, bad playback and empty quote payloads', () => {
    const pack = structuredClone(defaultScenario); pack.rounds[0]!.questions[1]!.id = pack.rounds[0]!.questions[0]!.id;
    expect(() => validateScenario(pack)).toThrow();
    const badRate = structuredClone(defaultScenario); badRate.rounds[0]!.questions[0]!.playbackRate = 99;
    expect(() => validateScenario(badRate)).toThrow();
    const badQuote = structuredClone(defaultScenario); badQuote.rounds[2]!.questions[0]!.phrase = '';
    expect(() => validateScenario(badQuote)).toThrow();
  });
  it('rejects prototype-property identifiers and unsorted clip lengths', () => {
    const pack = structuredClone(defaultScenario); pack.rounds[0]!.questions[0]!.id = 'constructor';
    expect(() => validateScenario(pack)).toThrow();
    pack.rounds[0]!.questions[0]!.id = 'safe'; pack.rounds[0]!.questions[0]!.durations = [1, .5];
    expect(() => validateScenario(pack)).toThrow();
  });
});

describe('preparation and audio handshake', () => {
  it('starts the automatic live show once and waits for all three ready teams', () => {
    let state=createGame(rehearsalScenario,'live','single-start');
    expect(state.settings.autopilot).toBe(true); expect(step(state,{type:'tick'},admin,rehearsalScenario,500000)).toBe(state);
    state.deadline=1; // A restored legacy intro deadline must not skip the rules.
    state=step(state,{type:'start'}); expect(state.phase).toBe('lobby'); expect(state.startedAt).toBe(1000);
    expect(state.deadline).toBeNull();
    for(const id of ['polar','citrus'])state=step(state,{type:'ready',teamId:id}); expect(state.phase).toBe('lobby');
    state=step(state,{type:'ready',teamId:'midnight'}); expect(state.phase).toBe('rules'); expect(state.deadline).toBe(13000);
    state=step(state,{type:'tick'},admin,rehearsalScenario,13000); expect(state.phase).toBe('countdown');
  });
  it('waits for the actual audio end before timing the next clue and ignores repeated end events', () => {
    const pack=structuredClone(rehearsalScenario); pack.settings.answerSeconds=3; pack.rounds[0].questions[0].durations=[12,18];
    let state=ready(pack); state=step(state,{type:'autopilot',enabled:true},host,pack); state=open(state,pack,2000);
    expect(state.phase).toBe('buzz-open'); expect(state.audioEndedAt).toBeNull();
    expect(step(state,{type:'tick'},admin,pack,8000)).toBe(state);
    state=step(state,{type:'audioEnded'},tv,pack,14000); expect(state.deadline).toBe(17000);
    expect(step(state,{type:'audioEnded'},tv,pack,15000)).toBe(state);
    state=step(state,{type:'tick'},admin,pack,17000); expect(state.phase).toBe('question-ready'); expect(state.hintIndex).toBe(1);
  });
  it('stops on missing audio completion and resumes safely with one command', () => {
    let state=step(ready(),{type:'autopilot',enabled:true}); state=open(state);
    state=step(state,{type:'tick'},admin,rehearsalScenario,state.deadline!); expect(state.phase).toBe('technical-pause'); expect(state.settings.autopilot).toBe(false);
    const cue=state.audioCueId; state=step(state,{type:'resume'}); expect(state.phase).toBe('question-ready'); expect(state.settings.autopilot).toBe(true); expect(state.audioCueId).not.toBe(cue);
  });
  it('can confirm a fresh answer cue directly in reveal without opening buzzers',()=>{
    let state=ready();Object.assign(state,{phase:'reveal',resolved:true,audioStartedAt:null,audioEndedAt:null,audioCueId:'direct-answer-cue'});state.settings.autopilot=true;
    expect(step(state,{type:'audioClaim',cueId:'direct-answer-cue'},tv)).toBe(state);state=step(state,{type:'audioReady',cueId:'direct-answer-cue'},tv);
    expect(state.phase).toBe('reveal');expect(state.audioStartedAt).toBe(1000);expect(state.audioEndedAt).toBeNull();expect(state.teams.map(t=>t.score)).toEqual([0,0,0]);expect(code(()=>step(state,{type:'buzz'},captain()))).toBe('INVALID_PHASE');
  });
  it('starts with three distinct teams and a stable question-ready cue', () => {
    const state = ready(); expect(state.phase).toBe('question-ready');
    expect(state.teams.map(t => t.id)).toEqual(['polar', 'citrus', 'midnight']);
    expect(viewFor(state, rehearsalScenario, tv, health).question?.cue?.id).toBe(state.audioCueId);
    expect(viewFor(state, rehearsalScenario, captain(), health).question?.cue).toBeUndefined();
  });
  it('requires all live teams to declare ready', () => {
    let state = createGame(defaultScenario, 'live', 'live'); state = step(state, { type: 'skipIntro' }, host, defaultScenario);
    expect(code(() => step(state, { type: 'start', enabled: false }, host, defaultScenario))).toBe('TEAMS_NOT_READY');
    for (const team of state.teams) state = step(state, { type: 'ready', teamId: team.id }, host, defaultScenario);
    expect(step(state, { type: 'start' }, host, defaultScenario).phase).toBe('rules');
  });
  it('never opens buzzers before TV confirms actual start', () => {
    let state = ready(); expect(code(() => step(state, { type: 'play' }))).toBe('AUDIO_NOT_READY');
    state = step(state, { type: 'audioReady' }, tv); state = step(state, { type: 'play' });
    expect(state.phase).toBe('playing'); expect(state.audioReady).toBe(false);
    expect(code(() => step(state, { type: 'buzz' }, captain()))).toBe('INVALID_PHASE');
    state = step(state, { type: 'audioReady' }, tv); expect(state.phase).toBe('buzz-open');
  });
  it('blocks absent live audio but permits real text questions', () => {
    const pack = privateFixture(); pack.rounds[0].questions[0].mediaId = null;
    let state = ready(pack); state.mode = 'live';
    state = step(state, { type: 'audioReady' }, tv, pack);
    expect(code(() => step(state, { type: 'play' }, host, pack))).toBe('MEDIA_MISSING');
    state.roundIndex = 2; state.questionIndex = 0;
    expect(step(state, { type: 'play' }, host, pack).phase).toBe('buzz-open');
  });
  it('keeps buzzers open after the short fragment ends', () => {
    const state = step(open(), { type: 'audioEnded' }, tv);
    expect(state.phase).toBe('buzz-open'); expect(state.audioReady).toBe(true);
  });
  it('moves to a technical pause if TV fails or never acknowledges playback', () => {
    let state = step(ready(), { type: 'audioReady' }, tv); state = step(state, { type: 'play' });
    expect(step(state, { type: 'audioReady', ready: false }, tv).phase).toBe('technical-pause');
    expect(step(state, { type: 'tick' }, admin, rehearsalScenario, 10000).phase).toBe('technical-pause');
    expect(step(open(), { type: 'audioReady', ready: false }, tv).phase).toBe('technical-pause');
  });
});

describe('authoritative buzzer and scoring', () => {
  it('gives the first of three serialized simultaneous requests the floor', () => {
    let state = open(); state = step(state, { type: 'buzz' }, captain('citrus'));
    expect(state.capturedTeamId).toBe('citrus');
    expect(code(() => step(state, { type: 'buzz' }, captain('polar')))).toBe('INVALID_PHASE');
    expect(code(() => step(state, { type: 'buzz' }, captain('midnight')))).toBe('INVALID_PHASE');
  });
  it('rejects spectators, previous captains and cross-team claims', () => {
    const state = open();
    expect(code(() => step(state, { type: 'buzz' }, spectator))).toBe('CAPTAIN_REQUIRED');
    expect(code(() => step(state, { type: 'buzz' }, { ...captain(), id: 'old-captain' }))).toBe('CAPTAIN_REQUIRED');
    expect(code(() => step(state, { type: 'buzz', teamId: 'citrus' }, captain()))).toBe('FORBIDDEN');
  });
  it.each([0, 1, 2, 3, 4])('awards the configured tier exactly once at hint %i', hint => {
    let state = ready(); state.goldenQuestionId = null; state.hintIndex = hint;
    state = open(state); state = step(state, { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: true });
    expect(state.teams[0]!.score).toBe(5-hint); expect(state.teams[0]!.correctAnswers).toBe(1);
    expect(code(() => step(state, { type: 'answer', correct: true }))).toBe('INVALID_PHASE');
  });
  it('blocks a wrong team for the level and restores it on the next hint', () => {
    let state = step(open(), { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: false });
    state = step(state, { type: 'next' }); expect(state.blockedTeamIds).toContain('polar');
    expect(code(() => step(state, { type: 'buzz' }, captain()))).toBe('TEAM_BLOCKED');
    state = step(state, { type: 'hint' }); expect(state.blockedTeamIds).toEqual([]); expect(state.phase).toBe('question-ready');
  });
  it('lets the other teams answer the same fragment without replaying it', () => {
    let state = step(open(), { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: false }); state = step(state, { type: 'next' });
    expect(step(state, { type: 'buzz' }, captain('citrus')).capturedTeamId).toBe('citrus');
  });
  it('advances to the next hint after all eligible teams are wrong', () => {
    let state = open();
    for (const teamId of ['polar', 'citrus', 'midnight']) { state = step(state, { type: 'buzz' }, captain(teamId)); state = step(state, { type: 'answer', correct: false }); if(teamId!=='midnight')state = step(state, { type: 'next' }); }
    expect(state.phase).toBe('question-ready'); expect(state.hintIndex).toBe(1); expect(state.blockedTeamIds).toEqual([]);
  });
  it('replays a scored question by reversing its exact award first', () => {
    let state = ready(); state.goldenQuestionId = null; state = open(state);
    state = step(state, { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: true });
    state = step(state, { type: 'replay' }); expect(state.teams[0]!.score).toBe(0); expect(state.teams[0]!.correctAnswers).toBe(0);
    expect(state.questionScores).toEqual({}); expect(state.phase).toBe('question-ready');
  });
  it('reveals immediately when every team misses the final clue', () => {
    let state=open();
    for(let hint=0;hint<5;hint++){
      for(const id of ['polar','citrus','midnight']){state=step(state,{type:'buzz'},captain(id));state=step(state,{type:'answer',correct:false});if(id!=='midnight')state=step(state,{type:'next'});}
      if(hint<4){expect(state.phase).toBe('question-ready');expect(state.hintIndex).toBe(hint+1);state=open(state);}
    }
    expect(state.phase).toBe('reveal');expect(state.resolved).toBe(true);expect(state.teams.map(t=>t.wrongAnswers)).toEqual([5,5,5]);expect(state.teams.map(t=>t.score)).toEqual([0,0,0]);
  });
  it('holds a separate question leaderboard with starting scores before preparing the next question', () => {
    let state=open();state.goldenQuestionId=null;state=step(state,{type:'buzz'},captain());state=step(state,{type:'answer',correct:true});
    state=step(state,{type:'next'});expect(state.phase).toBe('reveal');state=step(state,{type:'next'});expect(state.phase).toBe('question-results');
    expect(state.questionStartScores).toEqual({polar:0,citrus:0,midnight:0});expect(state.teams[0].score).toBe(5);expect(viewFor(state,rehearsalScenario,tv,health).questionStartScores?.polar).toBe(0);
    state=step(state,{type:'autopilot',enabled:true},host,rehearsalScenario,2000);expect(state.deadline).toBe(8000);expect(step(state,{type:'tick'},admin,rehearsalScenario,7999)).toBe(state);
    state=step(state,{type:'tick'},admin,rehearsalScenario,8000);expect(state.phase).toBe('question-ready');expect(state.questionIndex).toBe(1);expect(state.questionStartScores?.polar).toBe(5);
  });
  it('supports emergency manual buzz without a TV or phone', () => {
    const state = step(ready(), { type: 'buzz', teamId: 'midnight' });
    expect(state.phase).toBe('answering'); expect(state.capturedTeamId).toBe('midnight');
  });
});

describe('abilities, multipliers and private hints', () => {
  it('arms double only before playback and spends it on the next correct answer', () => {
    let state = ready(); state.goldenQuestionId = null; state = step(state, { type: 'ability', ability: 'double' }, captain());
    expect(state.teams[0]!.abilities.double).toBe(false); state = open(state);
    state = step(state, { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: true });
    expect(state.teams[0]!.score).toBe(10); expect(state.teams[0]!.doubleArmed).toBe(false);
    expect(code(() => step(open(), { type: 'ability', ability: 'double' }, captain()))).toBe('INVALID_PHASE');
  });
  it('caps final × golden × double at a documented ×4 total', () => {
    const state = ready(); state.roundIndex = 4; state.teams[0]!.doubleArmed = true;
    state.goldenQuestionId = currentQuestion(state, rehearsalScenario)!.id;
    expect(calculatePoints(state, rehearsalScenario, 'polar')).toBe(20);
  });
  it('golden alone doubles the tier; final alone doubles it', () => {
    const state = ready(); state.goldenQuestionId = currentQuestion(state, rehearsalScenario)!.id;
    expect(calculatePoints(state, rehearsalScenario)).toBe(10);
    state.goldenQuestionId = null; state.roundIndex = 4; expect(calculatePoints(state, rehearsalScenario)).toBe(10);
  });
  it('second chance removes a current block once and cannot be reused', () => {
    let state = step(open(), { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: false });
    state = step(state, { type: 'ability', ability: 'second' }, captain());
    expect(state.blockedTeamIds).not.toContain('polar'); expect(state.phase).toBe('buzz-open');
    expect(code(() => step(state, { type: 'ability', ability: 'second' }, captain()))).toBe('ABILITY_USED');
    expect(step(state, { type: 'buzz' }, captain()).capturedTeamId).toBe('polar');
  });
  it('prearmed second chance handles the next wrong answer without adding a block', () => {
    let state = step(ready(), { type: 'ability', ability: 'second' }, captain()); state = open(state);
    state = step(state, { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: false });
    expect(state.blockedTeamIds).not.toContain('polar'); expect(state.teams[0]!.secondArmed).toBe(false);
  });
  it('shows joker only to its own current captain', () => {
    const state = step(ready(), { type: 'ability', ability: 'joker' }, captain());
    expect(viewFor(state, rehearsalScenario, captain(), health).jokerHint).toBeTruthy();
    expect(viewFor(state, rehearsalScenario, captain('citrus'), health).jokerHint).toBeUndefined();
    expect(viewFor(state, rehearsalScenario, spectator, health).jokerHint).toBeUndefined();
  });
  it('does not expose answers, future media, full phrases or source filenames to participants', () => {
    const pack = privateFixture(); const state = ready(pack);
    for (const role of [captain(), spectator, tv]) {
      const publicView = viewFor(state, pack, role, health);
      expect(publicView.privateQuestion).toBeUndefined(); expect(publicView.scenario).toBeUndefined(); expect(publicView.nextQuestion).toBeUndefined();
      const encoded = JSON.stringify(publicView); expect(encoded).not.toContain('PRIVATE_FIXTURE_AUDIO'); expect(encoded).not.toContain('PRIVATE_FUTURE_ANSWER');
      expect(encoded).not.toContain('Скоро друзья'); expect(encoded).not.toContain('never-send-this-original.wav'); expect(encoded).not.toContain('goldenQuestionId');
    }
    expect(viewFor(state, pack, host, health).privateQuestion?.answer).toBe('PRIVATE_FIXTURE_AUDIO');
  });
  it('reveals only the official current answer and the next word count', () => {
    const pack = privateFixture(); let state = ready(pack); state.roundIndex = 2;
    state = step(state, { type: 'play' }, host, pack);
    expect(viewFor(state, pack, captain(), health).question?.words).toEqual(['Скоро']);
    state = step(state, { type: 'hint' }, host, pack); state = step(state, { type: 'play' }, host, pack);
    expect(viewFor(state, pack, captain(), health).question?.words).toEqual(['Скоро', 'друзья']);
    state = step(state, { type: 'reveal' }, host, pack);
    expect(viewFor(state, pack, captain(), health).question?.answer).toBe('PRIVATE_TEXT_STORY');
  });
});

describe('pause, control and finish', () => {
  it('pauses timers as remaining time and resumes without an accidental elapsed deadline', () => {
    let state = ready(); state.phase = 'countdown'; state.deadline = 6000;
    state = step(state, { type: 'pause' }, host, rehearsalScenario, 2000);
    expect(state.deadline).toBe(4000); expect(state.settings.autopilot).toBe(false);
    state = step(state, { type: 'resume' }, host, rehearsalScenario, 10000);
    expect(state.phase).toBe('countdown'); expect(state.deadline).toBe(14000);
  });
  it('rejects game actions while paused and does not let autopilot decide oral answers', () => {
    let state = step(open(), { type: 'buzz' }, captain()); state.settings.autopilot = true;
    expect(step(state, { type: 'tick' }, admin, rehearsalScenario, 1e9)).toBe(state);
    state = step(state, { type: 'pause' }); expect(code(() => step(state, { type: 'answer', correct: true }))).toBe('PAUSED');
  });
  it('uses autopilot for elapsed countdowns and can be interrupted instantly', () => {
    let state = ready(); state.phase = 'countdown'; state.deadline = 2000; state.settings.autopilot = true;
    state = step(state, { type: 'tick' }, admin, rehearsalScenario, 3000); expect(state.phase).toBe('round-intro');
    state = step(state, { type: 'autopilot', enabled: false }); expect(state.settings.autopilot).toBe(false);
  });
  it('only lets captains configure their own team before play', () => {
    let state = createGame(rehearsalScenario, 'rehearsal', 'test');
    state = step(state, { type: 'setTeam', name: 'Новая частота' }, captain()); expect(state.teams[0]!.name).toBe('Новая частота');
    state.phase = 'question-ready'; expect(code(() => step(state, { type: 'setTeam', name: 'Поздно' }, captain()))).toBe('INVALID_PHASE');
    expect(code(() => step(state, { type: 'setTeam', teamId: 'citrus', name: 'Новая' }, captain()))).toBe('FORBIDDEN');
  });
  it('supports isolated immutable state and bounded event logs', () => {
    const real = createGame(defaultScenario, 'live', 'live'); const before = JSON.stringify(real);
    let rehearsal = createGame(rehearsalScenario, 'rehearsal', 'rehearsal');
    for (let i=0; i<180; i++) rehearsal = step(rehearsal, { type: 'adjustScore', teamId: 'polar', delta: 1 });
    expect(rehearsal.events).toHaveLength(160); expect(JSON.stringify(real)).toBe(before);
  });
  it('determines a sole winner and presents each ceremony stage', () => {
    let state = ready(); state.teams[0]!.score = 10;
    state = step(state, { type: 'finale' }); expect(state.winnerIds).toEqual(['polar']);
    for (const phase of ['nominations', 'podium-third', 'podium-second', 'winner', 'results']) { state = step(state, { type: 'next' }); expect(state.phase).toBe(phase); }
  });
  it('uses a separate fair tie-breaker, excludes non-tied teams and disables all bonuses', () => {
    let state = ready(); state.teams[0]!.score = 10; state.teams[1]!.score = 10;
    state = step(state, { type: 'finale' }); expect(state.tieBreakerIndex).toBe(0); expect(state.phase).toBe('round-intro');
    state = step(state, { type: 'next' }); state = open(state);
    expect(code(() => step(state, { type: 'buzz' }, captain('midnight')))).toBe('TIE_TEAM_ONLY');
    expect(code(() => step(state, { type: 'ability', ability: 'double' }, captain()))).toBe('ABILITY_DISABLED');
    expect(calculatePoints(state, rehearsalScenario, 'polar')).toBe(1);
    state = step(state, { type: 'buzz' }, captain()); state = step(state, { type: 'answer', correct: true });
    state = step(state, { type: 'next' }); state = step(state, { type: 'next' }); expect(state.phase).toBe('question-results'); state=step(state,{type:'next'});
    expect(state.phase).toBe('final-countdown'); expect(state.winnerIds).toEqual(['polar']);
  });
  it('preserves a shared win if all three tie-breakers remain unresolved', () => {
    let state = step(ready(), { type: 'finale' }); state = step(state, { type: 'next' });
    for (let i=0; i<3; i++) { state = step(state, { type: 'reveal' }); state = step(state, { type: 'next' }); expect(state.phase).toBe('question-results'); state=step(state,{type:'next'}); }
    expect(state.phase).toBe('final-countdown'); expect(state.winnerIds).toEqual(['polar', 'citrus', 'midnight']);
  });
  it('requires admin role for reset and leaves the original state unchanged', () => {
    const original = ready(); const saved = structuredClone(original);
    expect(code(() => step(original, { type: 'reset' }))).toBe('ADMIN_REQUIRED');
    const reset = step(original, { type: 'reset' }, admin); expect(reset.phase).toBe('intro'); expect(original).toEqual(saved);
  });
  it('passes a complete 36-question rehearsal through all five rounds and the ceremony', () => {
    let state = createGame(rehearsalScenario, 'rehearsal', 'whole-show');
    let answered = 0;
    for (let guard=0; guard<400 && state.phase !== 'results'; guard++) {
      if (state.phase === 'intro') state = step(state, { type: 'skipIntro' });
      else if (state.phase === 'lobby') state = step(state, { type: 'start', enabled: false });
      else if (state.phase === 'question-ready') {
        if (currentQuestion(state, rehearsalScenario)?.kind !== 'quote') state = step(state, { type: 'audioReady' }, tv);
        state = step(state, { type: 'play' });
        if (state.phase === 'playing') state = step(state, { type: 'audioReady' }, tv);
      } else if (state.phase === 'buzz-open') state = step(state, { type: 'buzz' }, captain());
      else if (state.phase === 'answering') { state = step(state, { type: 'answer', correct: true }); answered++; }
      else state = step(state, { type: 'next' });
    }
    expect(answered).toBe(36); expect(state.phase).toBe('results'); expect(state.roundIndex).toBe(4);
    expect(state.winnerIds).toEqual(['polar']); expect(state.teams[0]!.correctAnswers).toBe(36);
  });
  it('automatically runs introductions and resolved scenes while preserving oral decisions', () => {
    let state = ready(); state.goldenQuestionId = null;
    state = step(state, { type: 'autopilot', enabled: true }); state = open(state);
    state = step(state, { type: 'buzz' }, captain());
    expect(step(state, { type: 'tick' }, admin, rehearsalScenario, 1e9)).toBe(state);
    state = step(state, { type: 'answer', correct: true }); expect(state.deadline).not.toBeNull();
    state = step(state, { type: 'tick' }, admin, rehearsalScenario, 100000); expect(state.phase).toBe('playing');
    state = step(state, { type: 'audioReady' }, tv, rehearsalScenario, 100001); expect(state.phase).toBe('reveal');
    state = step(state, { type: 'audioEnded' }, tv, rehearsalScenario, 100002);
    state = step(state, { type: 'tick' }, admin, rehearsalScenario, 200000); expect(state.phase).toBe('question-results');
    state = step(state, { type: 'tick' }, admin, rehearsalScenario, 300000); expect(state.phase).toBe('question-ready');
    expect(state.questionIndex).toBe(1);
  });
  it('ignores a stale audio acknowledgement from the previous prepared clip', () => {
    let state = ready(); const oldCue = state.audioCueId;
    state = step(state, { type: 'hint' }); expect(state.audioCueId).not.toBe(oldCue);
    const stale = { type: 'audioReady', cueId: oldCue } as GameCommand;
    expect(step(state, stale, tv)).toBe(state); expect(state.audioReady).toBe(false);
  });
  it('applies edited points and scene settings to the authoritative views', () => {
    const pack = structuredClone(rehearsalScenario);
    pack.rounds[0]!.questions[0]!.pointsByHint = [7, 6, 4, 2, 1];
    pack.rounds[0]!.questions[0]!.revealAnimation = 'flip';
    pack.rounds[0]!.introSeconds = 6; pack.rounds[0]!.transition = 'sweep'; pack.rounds[0]!.multiplier = 2;
    let state = ready(pack); state.goldenQuestionId = null; state.teams[0]!.doubleArmed = true;
    expect(calculatePoints(state, pack, 'polar')).toBe(28);
    const view = viewFor(state, pack, tv, health);
    expect(view.question?.revealAnimation).toBe('flip'); expect(view.round?.introSeconds).toBe(6); expect(view.round?.transition).toBe('sweep');
    state.phase = 'round-intro'; state.deadline = null; state = step(state, { type: 'autopilot', enabled: true }, host, pack, 1000);
    expect(state.deadline).toBe(7000);
  });

});
