import { afterEach, describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { resolve } from 'node:path';
import { existsSync } from 'node:fs';
import { io, type Socket } from 'socket.io-client';
import JSZip from 'jszip';
import { createShowServer } from '../server/index';
import { recycle } from '../server/recycle';
import { createGame } from '../engine/index';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { AuthSession, CommandEnvelope, CommandResult, GameCommand, GameView, MediaRecord, Scenario } from '../shared/model';

type Show = ReturnType<typeof createShowServer>;
const fixtures: { show: Show; path: string; sockets: Socket[] }[] = [];
afterEach(async () => {
  for (const fixture of fixtures.splice(0)) {
    fixture.sockets.forEach(s => s.disconnect());
    await fixture.show.close();
    recycle(fixture.path, resolve('.verification'));
  }
});
function scenario(): Scenario {
  const s = structuredClone(rehearsalScenario); s.title = 'Integration test show'; s.settings.golden = false; s.settings.autopilot = false;
  s.rounds = [{ ...s.rounds[0], id: 'testing', title: 'Test round', questions: [
    { ...s.rounds[0].questions[0], id: 'test-audio', answer: 'SECRET_AUDIO_ANSWER', joker: 'SECRET_PERSONAL_HINT', goldenEligible: false },
    { ...s.rounds[2].questions[0], id: 'test-quote', answer: 'SECRET_QUOTE_ANSWER', phrase: 'One two three four five six', goldenEligible: false },
  ] }];
  return s;
}
function wav(seconds = 20) {
  const sampleRate = 8000, frames = sampleRate * seconds, data = Buffer.alloc(44 + frames * 2);
  data.write('RIFF', 0); data.writeUInt32LE(data.length - 8, 4); data.write('WAVEfmt ', 8); data.writeUInt32LE(16, 16); data.writeUInt16LE(1, 20); data.writeUInt16LE(1, 22); data.writeUInt32LE(sampleRate, 24); data.writeUInt32LE(sampleRate * 2, 28); data.writeUInt16LE(2, 32); data.writeUInt16LE(16, 34); data.write('data', 36); data.writeUInt32LE(frames * 2, 40);
  for (let i = 0; i < frames; i++) data.writeInt16LE(Math.round(Math.sin(i / sampleRate * Math.PI * 2 * 440) * 4000), 44 + i * 2);
  return data;
}
async function boot(customScenario = scenario(), tickMs = 100000) {
  const path = resolve('.verification', 'server-' + randomUUID());
  const show = createShowServer({ dataDir: path, port: 0, quiet: true, adminPassword: 'test-admin-password', hostPassword: 'test-host-password', tvPassword: 'test-tv-password', joinCode: 'TEST2027', tickMs, scenario: customScenario });
  const fixture = { show, path, sockets: [] as Socket[] }; fixtures.push(fixture);
  let { url } = await show.start(0, '127.0.0.1');
  async function api<T = unknown>(method: string, route: string, session?: AuthSession, body?: unknown) {
    const headers: Record<string, string> = {}; if (session) headers.Authorization = 'Bearer ' + session.token;
    if (body !== undefined && !(body instanceof FormData)) headers['Content-Type'] = 'application/json';
    const response = await fetch(url + route, { method, headers, body: body === undefined ? undefined : body instanceof FormData ? body : JSON.stringify(body) });
    const data = response.status === 204 ? undefined : response.headers.get('content-type')?.includes('application/json') ? await response.json() : Buffer.from(await response.arrayBuffer());
    return { status: response.status, data: data as T };
  }
  async function login(role: 'admin' | 'host' | 'tv', mode: 'live' | 'rehearsal' = 'live', name = role) {
    const response = await api<AuthSession>('POST', '/api/login', undefined, { role, mode, name, password: `test-${role}-password` }); expect(response.status).toBe(200); return response.data;
  }
  const admin = await login('admin'); const host = await login('host'); const host2 = await login('host'); const tv = await login('tv');
  async function join(teamId: string, captain = true) { const result = await api<AuthSession>('POST', '/api/join', undefined, { code: 'TEST2027', name: teamId + (captain ? ' captain' : ' spectator'), teamId, captain }); expect(result.status).toBe(200); return result.data; }
  async function socket(session: AuthSession, preview = false) {
    const client = io(url, { autoConnect: false, auth: { token: session.token, preview }, transports: ['websocket'], reconnection: false }); fixture.sockets.push(client);
    await new Promise<void>((resolve, reject) => { client.once('view', () => resolve()); client.once('connect_error', reject); client.connect(); });
    return client;
  }
  async function command(session: AuthSession, command: GameCommand, options: { socket?: Socket; id?: string; expectedRevision?: number } = {}) {
    const packet: CommandEnvelope = { id: options.id || randomUUID(), command, ...(options.expectedRevision === undefined ? {} : { expectedRevision: options.expectedRevision }) };
    return options.socket ? await options.socket.timeout(2000).emitWithAck('command', packet) as CommandResult : (await api<CommandResult>('POST', '/api/command', session, packet)).data;
  }
  async function view(session = admin) { const response = await api<GameView>('GET', '/api/view', session); expect(response.status).toBe(200); return response.data; }
  async function readyQuestion() {
    expect((await command(host, { type: 'skipIntro' })).ok).toBe(true);
    for (const teamId of ['polar', 'citrus', 'midnight']) expect((await command(host, { type: 'ready', teamId })).ok).toBe(true);
    expect((await command(host, { type: 'start', enabled: false })).ok).toBe(true);
    for (let i = 0; i < 3; i++) expect((await command(host, { type: 'next' })).ok).toBe(true);
    expect((await view()).phase).toBe('question-ready');
  }
  async function upload(session = admin, data = wav(), name = 'test.wav') {
    const form = new FormData(); form.set('file', new Blob([new Uint8Array(data)], { type: 'audio/wav' }), name);
    const result = await api<MediaRecord>('POST', '/api/admin/media', session, form); expect(result.status).toBe(200); return result.data;
  }
  async function attachAudio() {
    const media = await upload(); expect(media.valid).toBe(false);
    expect((await api('PATCH', '/api/admin/media/' + media.id, admin, { duration: 20, peaks: Array(64).fill(.5), valid: true })).status).toBe(200);
    const s = (await api<Scenario>('GET', '/api/admin/scenario', admin)).data; s.rounds[0].questions[0].mediaId = media.id;
    expect((await api('PUT', '/api/admin/scenario', admin, { scenario: s })).status).toBe(200);
    return media;
  }
  async function openAudio(tvSocket: Socket) {
    let state = await view(); const cueId = state.audioCueId!;
    expect((await command(tv, { type: 'audioReady', cueId }, { socket: tvSocket })).ok).toBe(true);
    expect((await command(host, { type: 'play' })).ok).toBe(true); expect((await view()).phase).toBe('playing');
    expect((await command(tv, { type: 'audioReady', cueId }, { socket: tvSocket })).ok).toBe(true); state = await view(); expect(state.phase).toBe('buzz-open'); return state;
  }
  return { show, fixture, get url() { return url; }, api, login, admin, host, host2, tv, join, socket, command, view, readyQuestion, upload, attachAudio, openAudio, setUrl(value: string) { url = value; } };
}

describe('authoritative local server', () => {
  it('accepts stale pause over REST and Socket.IO while retaining resume, score and role guards', async () => {
    const f = await boot(); await f.join('polar'); const spectator = await f.join('polar', false); await f.readyQuestion();
    const revision = (await f.view()).revision;
    expect((await f.command(spectator, { type: 'reaction', reaction: 'applause' })).ok).toBe(true);
    expect((await f.view()).revision).toBe(revision + 1);
    const paused = await f.command(f.host, { type: 'pause' }, { expectedRevision: revision }); expect(paused.ok).toBe(true); expect(paused.view?.phase).toBe('paused');
    const stoppedRevision = (await f.view()).revision; const hostSocket = await f.socket(f.host2);
    const repeated = await f.command(f.host2, { type: 'pause' }, { socket: hostSocket, expectedRevision: revision }); expect(repeated.ok).toBe(true); expect(repeated.view?.phase).toBe('paused'); expect((await f.view()).revision).toBe(stoppedRevision);
    expect((await f.command(f.host, { type: 'resume' }, { expectedRevision: revision })).code).toBe('CONFLICT');
    expect((await f.command(f.host2, { type: 'adjustScore', teamId: 'polar', delta: 5 }, { socket: hostSocket, expectedRevision: revision })).code).toBe('CONFLICT'); expect((await f.view()).teams[0].score).toBe(0);
    expect((await f.command(spectator, { type: 'pause' }, { expectedRevision: revision })).code).toBe('FORBIDDEN');
  });
  it('protects role boundaries, secrets and captain-owned hints', async () => {
    const f = await boot(); const captain = await f.join('polar'); const spectator = await f.join('polar', false); const other = await f.join('citrus');
    expect((await f.api('GET', '/api/admin/scenario')).status).toBe(401);
    expect((await f.api('GET', '/api/admin/scenario', captain)).status).toBe(403);
    expect((await f.api('GET', '/api/admin/scenario', f.host)).status).toBe(403);
    expect((await f.command(captain, { type: 'adjustScore', teamId: 'polar', delta: 100 })).ok).toBe(false);
    expect((await f.command(spectator, { type: 'ready', teamId: 'polar' })).ok).toBe(false);
    await f.readyQuestion();
    const serialized = JSON.stringify(await f.view(captain)); expect(serialized).not.toContain('SECRET_'); expect(serialized).not.toContain('scenario'); expect(serialized).not.toContain('privateQuestion'); expect(serialized).not.toContain('cue');
    expect((await f.command(captain, { type: 'ability', teamId: 'polar', ability: 'joker' })).ok).toBe(true);
    expect((await f.view(captain)).jokerHint).toBe('SECRET_PERSONAL_HINT'); expect((await f.view(other)).jokerHint).toBeUndefined(); expect((await f.view(spectator)).jokerHint).toBeUndefined();
  });
  it('arbitrates three simultaneous real sockets and deduplicates captured events and scoring', async () => {
    const f = await boot(); const teams = await Promise.all(['polar','citrus','midnight'].map(id => f.join(id))); const sockets = await Promise.all(teams.map(s => f.socket(s))); await f.attachAudio(); const tvSocket = await f.socket(f.tv); await f.readyQuestion(); await f.openAudio(tvSocket);
    const race = await Promise.all(teams.map((s, i) => f.command(s, { type: 'buzz', teamId: s.actor.teamId }, { socket: sockets[i] })));
    expect(race.filter(r => r.ok)).toHaveLength(1); const answering = await f.view(); const teamId = answering.capturedTeamId!;
    const eventId = randomUUID(); const revision = answering.revision;
    const accepted = await f.command(f.host, { type: 'answer', correct: true }, { id: eventId, expectedRevision: revision }); expect(accepted.ok).toBe(true);
    const duplicate = await f.command(f.host, { type: 'answer', correct: true }, { id: eventId, expectedRevision: revision }); expect(duplicate.duplicate).toBe(true);
    expect((await f.view()).teams.find(t => t.id === teamId)?.score).toBe(5);
    expect((await f.command(f.host2, { type: 'answer', correct: true }, { expectedRevision: revision })).code).toBe('CONFLICT');
    expect((await f.view()).teams.reduce((sum,t) => sum + t.score,0)).toBe(5);
  });
  it('blocks an incorrect team until a new hint and prevents spectators from buzzing', async () => {
    const f = await boot(); const captain = await f.join('polar'); const spectator = await f.join('polar', false); await f.attachAudio(); const tvSocket = await f.socket(f.tv); await f.readyQuestion(); await f.openAudio(tvSocket);
    expect((await f.command(spectator, { type: 'buzz', teamId: 'polar' })).ok).toBe(false);
    expect((await f.command(captain, { type: 'buzz', teamId: 'polar' })).ok).toBe(true);
    expect((await f.command(f.host, { type: 'answer', correct: false })).ok).toBe(true); expect((await f.command(f.host, { type: 'next' })).ok).toBe(true);
    expect((await f.command(captain, { type: 'buzz', teamId: 'polar' })).ok).toBe(false);
    expect((await f.command(f.host, { type: 'hint' })).ok).toBe(true); await f.openAudio(tvSocket);
    expect((await f.command(captain, { type: 'buzz', teamId: 'polar' })).ok).toBe(true);
  });
  it('allows only one actual TV socket and rejects REST, preview and stale cue acknowledgements', async () => {
    const f = await boot(); await f.attachAudio(); const preview = await f.socket(f.tv, true); const first = await f.socket(f.tv); const second = await f.socket(f.tv); await f.readyQuestion(); const cueId = (await f.view()).audioCueId!;
    expect((await f.command(f.tv, { type: 'audioReady', cueId })).code).toBe('FORBIDDEN');
    expect((await f.command(f.tv, { type: 'audioReady', cueId }, { socket: preview })).code).toBe('FORBIDDEN');
    expect((await f.command(f.tv, { type: 'audioReady', cueId: 'old-cue' }, { socket: first })).code).toBe('STALE_CUE');
    expect((await f.command(f.tv, { type: 'audioReady', cueId }, { socket: first })).ok).toBe(true);
    expect((await f.command(f.tv, { type: 'audioReady', cueId }, { socket: second })).code).toBe('TV_BUSY');
    expect((await f.command(f.host, { type: 'play' })).ok).toBe(true);
    expect((await f.command(f.tv, { type: 'audioReady', cueId }, { socket: first })).ok).toBe(true);
    first.disconnect(); await new Promise(r => setTimeout(r, 30)); const paused = await f.view(); expect(paused.phase).toBe('technical-pause'); expect(paused.audioReady).toBe(false);
  });
  it('claims audio without opening buzzers or changing state, and transfers the lease after disconnect', async () => {
    const f = await boot(); const captain = await f.join('polar'); await f.attachAudio();
    const first = await f.socket(f.tv); const second = await f.socket(f.tv); const preview = await f.socket(f.tv, true); await f.readyQuestion();
    const cueId = (await f.view()).audioCueId!;
    const snapshotBefore = (await f.api<{ state: unknown }>('GET','/api/admin/snapshot',f.admin)).data;
    const auditBefore = (await f.api<unknown[]>('GET','/api/admin/audit',f.admin)).data.length;
    expect((await f.command(f.tv,{type:'audioClaim',cueId})).code).toBe('FORBIDDEN');
    expect((await f.command(f.tv,{type:'audioClaim',cueId},{socket:preview})).code).toBe('FORBIDDEN');
    expect((await f.command(f.tv,{type:'audioClaim',cueId:'stale'},{socket:first})).code).toBe('STALE_CUE');
    expect((await f.command(f.tv,{type:'audioClaim',cueId},{socket:first})).ok).toBe(true);
    expect((await f.api<{ state: unknown }>('GET','/api/admin/snapshot',f.admin)).data.state).toEqual(snapshotBefore.state);
    expect((await f.api<unknown[]>('GET','/api/admin/audit',f.admin)).data).toHaveLength(auditBefore);
    expect((await f.command(f.tv,{type:'audioClaim',cueId},{socket:second})).code).toBe('TV_BUSY');
    expect((await f.command(captain,{type:'buzz',teamId:'polar'})).ok).toBe(false);
    expect((await f.command(f.host,{type:'play'})).code).toBe('AUDIO_NOT_READY');
    first.disconnect(); await new Promise(r=>setTimeout(r,30));
    expect((await f.command(f.tv,{type:'audioClaim',cueId},{socket:second})).ok).toBe(true);
    expect((await f.command(f.tv,{type:'audioReady',cueId},{socket:second})).ok).toBe(true);
    expect((await f.command(f.host,{type:'play'})).ok).toBe(true);
    const playingBefore = (await f.api<{ state: unknown }>('GET','/api/admin/snapshot',f.admin)).data.state;
    expect((await f.command(f.tv,{type:'audioClaim',cueId},{socket:second})).ok).toBe(true);
    expect((await f.api<{ state: unknown }>('GET','/api/admin/snapshot',f.admin)).data.state).toEqual(playingBefore);
    expect((await f.command(captain,{type:'buzz',teamId:'polar'})).ok).toBe(false);
    expect((await f.command(f.tv,{type:'audioReady',cueId},{socket:second})).ok).toBe(true);
    expect((await f.command(f.host,{type:'play'})).ok).toBe(true); const replayCue=(await f.view()).audioCueId!; expect(replayCue).not.toBe(cueId);
    const third = await f.socket(f.tv);
    expect((await f.command(f.tv,{type:'audioClaim',cueId:replayCue},{socket:third})).code).toBe('TV_BUSY');
    expect((await f.command(f.tv,{type:'audioClaim',cueId:replayCue},{socket:second})).ok).toBe(true);
    second.disconnect(); await new Promise(r=>setTimeout(r,30)); expect((await f.view()).phase).toBe('technical-pause');
    await f.command(f.host,{type:'resume'}); const resumedCue=(await f.view()).audioCueId!;
    expect((await f.command(f.tv,{type:'audioClaim',cueId:resumedCue},{socket:third})).ok).toBe(true); expect((await f.view()).audioReady).toBe(false);
  });
  it('refuses missing, invalid, non-audio and out-of-range media, including audio quotes', async () => {
    const f = await boot(); await f.readyQuestion(); expect((await f.command(f.host, { type: 'play' })).code).toBe('MEDIA_MISSING');
    await f.command(f.host, { type: 'pause' }); const media = await f.upload(); const s = (await f.api<Scenario>('GET','/api/admin/scenario',f.admin)).data; s.rounds[0].questions[0].kind='quote'; s.rounds[0].questions[0].mediaId=media.id;
    expect((await f.api('PUT','/api/admin/scenario',f.admin,{scenario:s})).status).toBe(200); await f.command(f.host,{type:'resume'});
    expect((await f.command(f.host,{type:'play'})).code).toBe('MEDIA_MISSING'); expect((await f.view()).question?.mediaReady).toBe(false);
    await f.api('PATCH','/api/admin/media/'+media.id,f.admin,{duration:1,peaks:Array(32).fill(.5),valid:true});
    expect((await f.command(f.host,{type:'play'})).code).toBe('MEDIA_MISSING');
  });
  it('applies the same media gate when autopilot reaches playback', async () => {
    const f = await boot(scenario(), 10); const media = await f.attachAudio(); const tvSocket=await f.socket(f.tv); await f.readyQuestion(); const cueId=(await f.view()).audioCueId!;
    await f.command(f.tv,{type:'audioReady',cueId},{socket:tvSocket}); await f.command(f.host,{type:'autopilot',enabled:true});
    await f.api('PATCH','/api/admin/media/'+media.id,f.admin,{duration:20,peaks:Array(32).fill(.5),valid:false});
    const timeout=Date.now()+5000; while(Date.now()<timeout&&(await f.view()).phase!=='technical-pause')await new Promise(r=>setTimeout(r,25));
    expect((await f.view()).phase).toBe('technical-pause'); expect((await f.view()).settings.autopilot).toBe(false);
  });
  it('runs the live show in real time from one start through audio, wrong answers, words and the ceremony', async () => {
    const pack=scenario(); pack.settings={...pack.settings,autopilot:true,countdownSeconds:1,answerSeconds:1,revealSeconds:1}; pack.rounds[0].introSeconds=2; pack.reserves=[]; pack.tieBreakers=[];
    for(const q of pack.rounds[0].questions){q.start=0;q.durations=[.15,.3];q.playbackRate=1;}
    const f=await boot(pack,20); const media=await f.upload(f.admin,wav(1)); await f.api('PATCH','/api/admin/media/'+media.id,f.admin,{duration:1,peaks:Array(32).fill(.5),valid:true});
    pack.rounds[0].questions[0].mediaId=media.id; await f.api('PUT','/api/admin/scenario',f.admin,{scenario:pack});
    const captains=await Promise.all(['polar','citrus','midnight'].map(id=>f.join(id))); await Promise.all(captains.map(c=>f.socket(c)));
    const tv=await f.socket(f.tv); const prepared=new Set<string>(); const played=new Set<string>(); const phases=new Set<string>(); const errors:string[]=[]; const timers:ReturnType<typeof setTimeout>[]=[]; const starts=new Map<string,number>(); const ends=new Map<string,number>();
    const send=async(command:GameCommand)=>{const r=await f.command(f.tv,command,{socket:tv});if(!r.ok)errors.push(`${command.type}: ${r.error}`);return r;};
    tv.on('view',(view:GameView)=>{
      phases.add(view.phase); const cue=view.question?.cue; if(!cue||view.question?.kind==='quote'&&!cue.mediaId)return;
      if(view.phase==='question-ready'&&!prepared.has(cue.id)){prepared.add(cue.id);void(async()=>{if((await send({type:'audioClaim',cueId:cue.id})).ok)await send({type:'audioReady',cueId:cue.id});})().catch(e=>errors.push(String(e)));}
      if(view.phase==='playing'&&!played.has(cue.id)){played.add(cue.id);void(async()=>{if(!(await send({type:'audioClaim',cueId:cue.id})).ok)return;starts.set(cue.id,Date.now());await send({type:'audioReady',cueId:cue.id});timers.push(setTimeout(()=>{ends.set(cue.id,Date.now());void send({type:'audioEnded',cueId:cue.id}).catch(e=>errors.push(String(e)));},cue.duration*1000));})().catch(e=>errors.push(String(e)));}
    });
    try{
      expect((await f.command(f.host,{type:'start'})).ok).toBe(true); expect((await f.view()).phase).toBe('lobby');
      for(const c of captains)expect((await f.command(c,{type:'ready'})).ok).toBe(true); expect((await f.view()).phase).toBe('rules');
      let stage=0;let capturedAt=0;let firstHintEnd=0;let secondHintAt=0;let sawWords=false;let firstBoardAt=0;let secondQuestionAt=0; const until=Date.now()+115000;
      while(Date.now()<until){const view=await f.view();if(view.phase==='results')break;
        if(view.phase==='question-results'&&view.privateQuestion?.id==='test-audio'&&!firstBoardAt)firstBoardAt=Date.now();
        if(view.privateQuestion?.id==='test-quote'&&!secondQuestionAt)secondQuestionAt=Date.now();
        if(view.privateQuestion?.id==='test-audio'&&view.phase==='question-ready'&&view.hintIndex===1&&!secondHintAt){secondHintAt=Date.now();firstHintEnd=[...ends.values()][0]||0;}
        if(view.privateQuestion?.id==='test-audio'&&view.phase==='buzz-open'&&view.hintIndex===1&&stage===0){await f.command(captains[0],{type:'buzz'});capturedAt=Date.now();stage=1;}
        else if(view.phase==='answering'&&stage===1&&Date.now()-capturedAt>1300){expect(view.capturedTeamId).toBe('polar');expect(view.teams[0].wrongAnswers).toBe(0);await f.command(f.host,{type:'answer',correct:false});stage=2;}
        else if(view.privateQuestion?.id==='test-audio'&&view.phase==='buzz-open'&&stage===2){expect(view.blockedTeamIds).toContain('polar');await f.command(captains[1],{type:'buzz'});capturedAt=Date.now();stage=3;}
        else if(view.phase==='answering'&&stage===3&&Date.now()-capturedAt>200){await f.command(f.host,{type:'answer',correct:true});stage=4;}
        else if(view.privateQuestion?.id==='test-quote'&&view.phase==='buzz-open'&&view.hintIndex===1&&stage===4){sawWords=view.question!.words.length>=2;await f.command(captains[2],{type:'buzz'});capturedAt=Date.now();stage=5;}
        else if(view.phase==='answering'&&stage===5&&Date.now()-capturedAt>200){await f.command(f.host,{type:'answer',correct:true});stage=6;}
        await new Promise(r=>setTimeout(r,60));
      }
      const end=await f.view();expect({phase:end.phase,stage,errors}).toEqual({phase:'results',stage:6,errors:[]});expect(sawWords).toBe(true);expect(secondHintAt-firstHintEnd).toBeGreaterThanOrEqual(950);
      expect(end.teams.reduce((n,t)=>n+t.correctAnswers,0)).toBe(2); expect(end.teams[0].wrongAnswers).toBe(1);expect(played.size).toBe(3);expect(secondQuestionAt-firstBoardAt).toBeGreaterThanOrEqual(5900);
      for(const phase of ['rules','countdown','round-intro','question-ready','playing','buzz-open','answering','wrong','correct','reveal','question-results','round-results','final-countdown','nominations','podium-third','podium-second','winner','results'])expect(phases.has(phase),phase).toBe(true);
      for(const [id,at]of starts)expect((ends.get(id)??at)-at).toBeGreaterThanOrEqual(id.includes(':answer:')?950:100);
    }finally{timers.forEach(clearTimeout);tv.removeAllListeners('view');}
  },125000);
  it('persists commands, scores and sessions through restart without replaying duplicate events', async () => {
    const f=await boot(); const captain=await f.join('polar'); const captainSocket=await f.socket(captain); const id=randomUUID();
    expect((await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:17},{id})).ok).toBe(true);
    captainSocket.disconnect(); await f.show.close();
    const replacement=createShowServer({dataDir:f.fixture.path,quiet:true,tickMs:100000}); f.fixture.show=replacement; const address=await replacement.start(0,'127.0.0.1'); f.setUrl(address.url);
    expect((await f.view(captain)).teams.find(t=>t.id==='polar')?.score).toBe(17);
    expect((await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:17},{id})).duplicate).toBe(true);
    expect((await f.view()).teams.find(t=>t.id==='polar')?.score).toBe(17);
    const reconnected=await f.socket(captain); expect(reconnected.connected).toBe(true); expect((await f.view(captain)).teams.find(t=>t.id==='polar')?.captainId).toBe(captain.actor.id);
  });
  it('undoes scoring, replay and captain transfer while preserving connected members', async () => {
    const f=await boot(); const captain=await f.join('polar'); const spectator=await f.join('polar',false); await f.socket(captain); await f.attachAudio(); const tvSocket=await f.socket(f.tv); await f.readyQuestion(); await f.openAudio(tvSocket);
    await f.command(captain,{type:'buzz',teamId:'polar'}); await f.command(f.host,{type:'answer',correct:true});
    expect((await f.command(f.host,{type:'undo'})).ok).toBe(true); expect((await f.view()).teams[0].score).toBe(0); expect((await f.view()).phase).toBe('answering');
    await f.command(f.host,{type:'answer',correct:true}); await f.command(f.host,{type:'replay'}); expect((await f.view()).teams[0].score).toBe(0);
    await f.command(f.host,{type:'assignCaptain',teamId:'polar',memberId:spectator.actor.id}); expect((await f.view()).teams[0].captainId).toBe(spectator.actor.id);
    await f.command(f.host,{type:'undo'}); expect((await f.view()).teams[0].captainId).toBe(captain.actor.id); expect((await f.view()).teams[0].members).toHaveLength(2);
  });
  it('transfers captain rights immediately and revokes existing sessions and sockets', async () => {
    const f=await boot(); const old=await f.join('polar'); const next=await f.join('polar',false); const oldSocket=await f.socket(old);
    await f.command(f.host,{type:'assignCaptain',teamId:'polar',memberId:next.actor.id});
    expect((await f.command(old,{type:'ready',teamId:'polar'})).ok).toBe(false); expect((await f.command(next,{type:'ready',teamId:'polar'})).ok).toBe(true);
    expect((await f.api('POST','/api/admin/revoke',f.admin,{memberId:old.actor.id})).status).toBe(200);
    expect((await f.api('GET','/api/view',old)).status).toBe(401); await new Promise(r=>setTimeout(r,20)); expect(oldSocket.connected).toBe(false);
  });
  it('validates uploads, rejects paths and returns no hidden filenames to captains', async () => {
    const f=await boot(); const captain=await f.join('polar'); const bad=new FormData(); bad.set('file',new Blob(['not audio'],{type:'audio/mpeg'}),'bad.mp3');
    expect((await f.api('POST','/api/admin/media',f.admin,bad)).status).toBe(400);
    const media=await f.upload(f.admin,wav(),'Музыка.wav'); expect(media.name).toBe('Музыка.wav'); expect(media.mime).toBe('audio/wav'); expect(media.id).not.toContain('Музыка');
    expect((await f.api('GET','/api/media/'+media.id,captain)).status).toBe(403); expect((await f.api('GET','/api/media/'+media.id,f.tv)).status).toBe(200);
    expect((await f.api('GET','/api/media/%2e%2e%2faccess.json',f.tv)).status).toBe(404);
    expect((await f.api('PATCH','/api/admin/media/'+media.id,f.admin,{duration:20,peaks:[2],valid:true})).status).toBe(400);
  });
  it('strictly validates scenario imports, protects active edits and rejects stale editors', async () => {
    const f=await boot(); const s=structuredClone(scenario()); s.rounds[0].questions[0].id='__proto__'; expect((await f.api('POST','/api/admin/import',f.admin,{scenario:s})).status).toBe(400);
    s.rounds[0].questions[0].id='valid-id'; s.rounds[0].questions[0].durations=[1,.5]; expect((await f.api('PUT','/api/admin/scenario',f.admin,{scenario:s})).status).toBe(400);
    const valid=(await f.api<Scenario>('GET','/api/admin/scenario',f.admin)).data;
    const revision=(await f.view()).revision; await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:1});
    expect((await f.api('PUT','/api/admin/scenario',f.admin,{scenario:valid,expectedRevision:revision})).status).toBe(409);
    await f.readyQuestion(); expect((await f.api('PUT','/api/admin/scenario',f.admin,{scenario:valid})).status).toBe(400);
    await f.command(f.host,{type:'pause'}); expect((await f.api('PUT','/api/admin/scenario',f.admin,{scenario:valid})).status).toBe(200);
    expect((await f.command(f.host,{type:'resume'})).ok).toBe(true); expect((await f.view()).capturedTeamId).toBeNull();
  });
  it('restores a backup safely and exports the updated settings', async () => {
    const f=await boot(); await f.command(f.host,{type:'setSettings',settings:{effectsVolume:.23}}); expect((await f.api<Scenario>('GET','/api/admin/export',f.admin)).data.settings.effectsVolume).toBe(.23);
    const backup=(await f.api<{id:string}>('POST','/api/admin/backup',f.admin)).data; await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:13});
    expect((await f.api('POST','/api/admin/restore',f.admin,{id:backup.id})).status).toBe(200); expect((await f.view()).teams[0].score).toBe(0);
    expect((await f.api<unknown[]>('GET','/api/admin/backups',f.admin)).data.length).toBeGreaterThan(0);
  });
  it('round-trips JSON and ZIP media packages with new opaque media IDs', async () => {
    const f=await boot(); const original=await f.attachAudio(); const exported=await f.api<Buffer>('GET','/api/admin/package',f.admin); expect(exported.status).toBe(200);
    const zip=await JSZip.loadAsync(exported.data); expect(zip.file('manifest.json')).not.toBeNull(); expect(zip.file('media/'+original.id)).not.toBeNull();
    const form=new FormData();form.set('file',new Blob([new Uint8Array(exported.data)],{type:'application/zip'}),'show.zip');
    const result=await f.api<{scenario:Scenario;imported:number}>('POST','/api/admin/package',f.admin,form);expect(result.status).toBe(200);expect(result.data.imported).toBe(1);
    const nextId=result.data.scenario.rounds[0].questions[0].mediaId!;expect(nextId).not.toBe(original.id);expect((await f.api('GET','/api/media/'+nextId,f.tv)).status).toBe(200);
  });
  it('keeps rehearsal state, media, backup, history and simulation isolated from live', async () => {
    const f=await boot(); const rehearsalAdmin=await f.login('admin','rehearsal'); const liveBefore=await f.view(); const media=await f.upload(rehearsalAdmin);
    expect((await f.api<MediaRecord[]>('GET','/api/admin/media',f.admin)).data).toHaveLength(0);expect((await f.api('GET','/api/media/'+media.id,f.tv)).status).toBe(404);
    expect((await f.api('POST','/api/rehearsal/simulate',f.host,{action:'full'})).status).toBe(403);
    const result=await f.api<GameView>('POST','/api/rehearsal/simulate',rehearsalAdmin,{action:'full'});expect(result.status).toBe(200);expect(result.data.phase).toBe('results');expect(result.data.teams.reduce((n,t)=>n+t.correctAnswers,0)).toBeGreaterThanOrEqual(36);
    expect((await f.view()).revision).toBe(liveBefore.revision);expect((await f.api<unknown[]>('GET','/api/admin/history',f.admin)).data).toHaveLength(0);expect((await f.api<unknown[]>('GET','/api/admin/history',rehearsalAdmin)).data).toHaveLength(1);
    expect((await f.api('POST','/api/rehearsal/simulate',rehearsalAdmin,{action:'reset'})).status).toBe(200);expect((await f.view(rehearsalAdmin)).phase).toBe('intro');
  });
  it('supports rehearsal connect, manual buzz, answer, ability, disconnection and tie scenarios', async () => {
    const f=await boot();const a=await f.login('admin','rehearsal');const simulate=(body:unknown)=>f.api<GameView>('POST','/api/rehearsal/simulate',a,body);
    await f.command(a,{type:'setSettings',settings:{golden:false}});
    expect((await simulate({action:'connect'})).status).toBe(200);expect((await simulate({action:'disconnect',teamId:'polar'})).data.teams[0].members.every(m=>!m.connected)).toBe(true);await simulate({action:'reconnect',teamId:'polar'});
    await f.command(a,{type:'skipIntro'});await f.command(a,{type:'start'});for(let i=0;i<3;i++)await f.command(a,{type:'next'});
    expect((await simulate({action:'ability',teamId:'polar',ability:'double'})).status).toBe(200);expect((await simulate({action:'buzz',teamId:'polar'})).status).toBe(200);expect((await simulate({action:'correct'})).data.teams[0].score).toBe(10);
    expect((await simulate({action:'tie'})).data.tieBreakerIndex).toBe(0);
  });
  it('grants virtual captain sessions only inside the server rehearsal', async () => {
    const f=await boot();expect((await f.api('POST','/api/rehearsal/session',f.admin,{teamId:'polar'})).status).toBe(403);
    const rehearsal=await f.login('admin','rehearsal');const session=(await f.api<AuthSession>('POST','/api/rehearsal/session',rehearsal,{teamId:'polar'})).data;
    expect(session.gameId).toBe('rehearsal');expect(session.actor.role).toBe('captain');expect((await f.socket(session)).connected).toBe(true);
    expect((await f.command(session,{type:'ready',teamId:'polar'})).ok).toBe(true);expect((await f.command(session,{type:'adjustScore',teamId:'polar',delta:99})).ok).toBe(false);
  });
  it('plays all 36 questions over three captain sockets, two hosts and an authenticated TV', async () => {
    const full=structuredClone(rehearsalScenario);full.settings.golden=false;full.settings.autopilot=false;
    const f=await boot(full);const captains=await Promise.all(['polar','citrus','midnight'].map(id=>f.join(id)));const captainSockets=await Promise.all(captains.map(s=>f.socket(s)));const hostSockets=await Promise.all([f.socket(f.host),f.socket(f.host2)]);const tvSocket=await f.socket(f.tv);
    const media=await f.upload();await f.api('PATCH','/api/admin/media/'+media.id,f.admin,{duration:20,peaks:Array(32).fill(.5),valid:true});
    const pack=(await f.api<Scenario>('GET','/api/admin/scenario',f.admin)).data;for(const q of [...pack.rounds.flatMap(r=>r.questions),...pack.tieBreakers])if(q.kind!=='quote')q.mediaId=media.id;
    expect((await f.api('PUT','/api/admin/scenario',f.admin,{scenario:pack})).status).toBe(200);
    await f.command(f.host,{type:'skipIntro'},{socket:hostSockets[0]});for(let i=0;i<3;i++)await f.command(captains[i],{type:'ready',teamId:captains[i].actor.teamId},{socket:captainSockets[i]});
    let turns=0,questions=0;
    while(turns++<700){
      const state=await f.view();if(state.phase==='results')break;
      const index=turns%2,session=index?f.host2:f.host,socket=hostSockets[index];
      const hostCommand=(command:GameCommand)=>f.command(session,command,{socket,expectedRevision:state.revision});
      let result:CommandResult;
      if(state.phase==='lobby')result=await hostCommand({type:'start'});
      else if(state.phase==='question-ready'){
        if(state.privateQuestion?.kind!=='quote'||state.privateQuestion.mediaId){expect((await f.command(f.tv,{type:'audioReady',cueId:state.audioCueId!},{socket:tvSocket})).ok).toBe(true);}
        result=await f.command(session,{type:'play'},{socket});questions++;
      }else if(state.phase==='playing')result=await f.command(f.tv,{type:'audioReady',cueId:state.audioCueId!},{socket:tvSocket});
      else if(state.phase==='buzz-open'){const id=state.tieBreakerIndex!==null?state.tiedTeamIds[0]:state.teams[(state.progress.current-1)%3].id;const i=captains.findIndex(s=>s.actor.teamId===id);result=await f.command(captains[i],{type:'buzz',teamId:id},{socket:captainSockets[i]});}
      else if(state.phase==='answering')result=await hostCommand({type:'answer',correct:true});
      else result=await hostCommand({type:'next'});
      expect(result.ok,JSON.stringify({phase:state.phase,error:result.error})).toBe(true);
      await new Promise(r=>setTimeout(r,24));
    }
    const end=await f.view();expect(end.phase).toBe('results');expect(questions).toBeGreaterThanOrEqual(36);expect(end.teams.reduce((sum,t)=>sum+t.correctAnswers,0)).toBeGreaterThanOrEqual(36);expect(end.winnerIds.length).toBeGreaterThan(0);
    const publicEnd=await f.view(captains[0]);expect(publicEnd.scenario).toBeUndefined();expect(publicEnd.privateQuestion).toBeUndefined();
  },20000);
  it('rejects invalid ZIP media atomically without orphaning stored records', async () => {
    const f=await boot();const zip=new JSZip();zip.file('manifest.json',JSON.stringify({schemaVersion:1,scenario:scenario(),media:[{id:'bad-file',name:'bad.mp3',valid:true,duration:20,peaks:Array(16).fill(.5)}]}));zip.file('media/bad-file','not an audio file');
    const file=await zip.generateAsync({type:'uint8array'});const form=new FormData();form.set('file',new Blob([file as Uint8Array<ArrayBuffer>],{type:'application/zip'}),'bad.zip');
    expect((await f.api('POST','/api/admin/package',f.admin,form)).status).toBe(400);expect((await f.api<MediaRecord[]>('GET','/api/admin/media',f.admin)).data).toHaveLength(0);expect((await f.view()).phase).toBe('intro');
  });

  it('lets a host correct a disputed capture and undo it without inventing a fastest response', async () => {
    const f=await boot();await f.readyQuestion();
    expect((await f.command(f.host,{type:'buzz',teamId:'polar'})).ok).toBe(true);
    expect((await f.command(f.host2,{type:'buzz',teamId:'citrus'})).ok).toBe(true);
    expect((await f.view()).capturedTeamId).toBe('citrus');expect((await f.view()).teams[1].fastestBuzz).toBeNull();
    expect((await f.command(f.host,{type:'undo'})).ok).toBe(true);expect((await f.view()).capturedTeamId).toBe('polar');
  });
  it('persists wrong-answer statistics beyond the bounded public event log', async () => {
    const f=await boot();const game=f.show.games.get('live')!;
    game.state.teams[0].wrongAnswers=9;game.state.teams[1].wrongAnswers=1;
    game.state.events=Array.from({length:160},(_,i)=>({id:String(i),at:Date.now(),type:'next',text:'Transition'}));
    await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:1});await f.command(f.host,{type:'finale'});
    const award=(await f.view()).achievements.find(a=>a.id==='almost');expect(award?.teamId).toBe('polar');
  });

  it('recomputes final winners and awards after a manual score correction and restores both on undo', async () => {
    const f=await boot(); await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:10}); await f.command(f.host,{type:'adjustScore',teamId:'citrus',delta:5});
    await f.command(f.host,{type:'finale'}); for(let i=0;i<5;i++) await f.command(f.host,{type:'next'});
    const original=await f.view(); expect(original.phase).toBe('results'); expect(original.winnerIds).toEqual(['polar']); expect(original.achievements.find(a=>a.id==='disco')?.teamId).toBe('polar');
    expect((await f.command(f.host,{type:'adjustScore',teamId:'citrus',delta:10})).ok).toBe(true);
    const corrected=await f.view(); expect(corrected.phase).toBe('results'); expect(corrected.winnerIds).toEqual(['citrus']); expect(corrected.achievements.find(a=>a.id==='disco')?.teamId).toBe('citrus'); expect(corrected.events.at(-1)).toMatchObject({type:'adjustScore',teamId:'citrus',delta:10});
    expect((await f.command(f.host,{type:'undo'})).ok).toBe(true); const undone=await f.view(); expect(undone.winnerIds).toEqual(original.winnerIds); expect(undone.achievements).toEqual(original.achievements); expect(undone.teams[1].score).toBe(5);
    await f.command(f.host,{type:'adjustScore',teamId:'citrus',delta:5}); const shared=await f.view(); expect(shared.phase).toBe('results'); expect(shared.winnerIds).toEqual(['polar','citrus']); expect(shared.tiedTeamIds).toEqual(shared.winnerIds); expect(shared.tieBreakerIndex).toBeNull();
    await f.command(f.host,{type:'pause'}); await f.command(f.host,{type:'adjustScore',teamId:'citrus',delta:1}); const paused=await f.view(); expect(paused.phase).toBe('paused'); expect(paused.resumePhase).toBe('results'); expect(paused.winnerIds).toEqual(['citrus']);
    const audit=(await f.api<{command:{type:string;delta?:number}}[]>('GET','/api/admin/audit',f.admin)).data; expect(audit.some(row=>row.command.type==='adjustScore'&&row.command.delta===10)).toBe(true); expect(audit.some(row=>row.command.type==='undo')).toBe(true);
  });
  it('round-trips an authenticated snapshot with results without importing authority or game identity', async () => {
    const f=await boot();const captain=await f.join('polar');
    await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:27});
    const exported=(await f.api<{schemaVersion:1;scenario:Scenario;state:GameView}>('GET','/api/admin/snapshot',f.admin)).data;
    await f.command(f.host,{type:'adjustScore',teamId:'polar',delta:10});const revision=(await f.view()).revision;
    exported.state.id='other-game';exported.state.mode='rehearsal';exported.state.teams[0].captainId='forged-captain';exported.state.teams[0].members=[{id:'forged-captain',name:'Forged',role:'captain',connected:true}];
    const restored=await f.api<GameView>('POST','/api/admin/snapshot',f.admin,{snapshot:exported});expect(restored.status).toBe(200);expect(restored.data.id).toBe('live');expect(restored.data.mode).toBe('live');expect(restored.data.revision).toBe(revision+1);expect(restored.data.phase).toBe('technical-pause');expect(restored.data.teams[0].score).toBe(27);expect(restored.data.teams[0].captainId).toBe(captain.actor.id);expect(restored.data.teams[0].members.some(m=>m.id==='forged-captain')).toBe(false);
    expect((await f.api('GET','/api/admin/snapshot',captain)).status).toBe(403);
    const bad=structuredClone(exported);bad.state.teams[1].id='polar';expect((await f.api('POST','/api/admin/snapshot',f.admin,{snapshot:bad})).status).toBe(400);
    const audit=await f.api<{command:{type:string}}[]>('GET','/api/admin/audit',f.admin);expect(audit.data.some(row=>row.command?.type==='restoreSnapshot')).toBe(true);expect((await f.api('GET','/api/admin/audit',captain)).status).toBe(403);
  });

  it('authorizes and rate-limits captain avatar uploads before reading file bodies', async () => {
    const f=await boot();const captain=await f.join('polar');const spectator=await f.join('polar',false);
    const qrcode=await import('qrcode');const png=await qrcode.default.toBuffer('test-avatar',{width:64});
    const form=()=>{const data=new FormData();data.set('file',new Blob([new Uint8Array(png)],{type:'image/png'}),'avatar.png');return data;};
    expect((await f.api('POST','/api/avatar',spectator,form())).status).toBe(403);
    const accepted=await f.api<MediaRecord>('POST','/api/avatar',captain,form());expect(accepted.status).toBe(200);expect(accepted.data.kind).toBe('image');expect((await f.api('GET','/api/media/'+accepted.data.id,captain)).status).toBe(200);
    expect((await f.command(captain,{type:'setTeam',teamId:'polar',avatarId:accepted.data.id})).ok).toBe(true);
    for(let i=0;i<5;i++){const bad=new FormData();bad.set('file',new Blob(['bad']),'bad.txt');expect((await f.api('POST','/api/avatar',captain,bad)).status).toBe(400);}
    expect((await f.api('POST','/api/avatar',captain,form())).status).toBe(429);
  });

  it('restores a source snapshot after importing its ZIP on a fresh server', async () => {
    const source=await boot();const original=await source.attachAudio();await source.command(source.host,{type:'adjustScore',teamId:'polar',delta:12});
    const snapshot=(await source.api('GET','/api/admin/snapshot',source.admin)).data;const pack=(await source.api<Buffer>('GET','/api/admin/package',source.admin)).data;
    const target=await boot();const form=new FormData();form.set('file',new Blob([new Uint8Array(pack)],{type:'application/zip'}),'transfer.zip');
    const imported=await target.api<{scenario:Scenario}>('POST','/api/admin/package',target.admin,form);expect(imported.status).toBe(200);const mapped=imported.data.scenario.rounds[0].questions[0].mediaId!;expect(mapped).not.toBe(original.id);
    expect((await target.api('POST','/api/admin/snapshot',target.admin,{snapshot})).status).toBe(200);
    const scenarioAfter=(await target.api<Scenario>('GET','/api/admin/scenario',target.admin)).data;expect(scenarioAfter.rounds[0].questions[0].mediaId).toBe(mapped);expect((await target.api('GET','/api/media/'+mapped,target.tv)).status).toBe(200);expect((await target.view()).teams[0].score).toBe(12);
  });

});
