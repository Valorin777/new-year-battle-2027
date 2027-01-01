import { describe,expect,it,vi } from 'vitest';
import { createCloudHandler,tokenHash } from '../cloud/handler';
import type { CloudGame,CloudMedia,CloudPresence,CloudRepository,CloudSession,CommitOptions,CloudOptions,RevisionSignal } from '../cloud/handler';
import { createGame } from '../engine/index';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { Actor,AuthSession,GameCommand,GameView } from '../shared/model';
import { validateSnapshot } from '../shared/schema';

class MemoryDatabase implements CloudRepository {
  clock=100000;game:CloudGame; sessions=new Map<string,CloudSession>();presences=new Map<string,CloudPresence>();medias:CloudMedia[]=[];commands=new Map<string,unknown>();
  constructor(){const pack=structuredClone(rehearsalScenario);pack.settings.autopilot=false;pack.settings.golden=false;pack.rounds[0].questions[0].answer='CLOUD_PRIVATE_ANSWER';const state=createGame(pack,'live','live');this.game={id:'live',revision:0,state,scenario:pack,undo:[],history:[],backups:[],tv_client:null,tv_actor:null,tv_seen_at:null};}
  loads={thin:0,full:0};async load(details=false){this.loads[details?'full':'thin']++;return{...structuredClone(this.game),...(!details?{undo:[],history:[],backups:[]}:{}),detailsLoaded:details};} async session(hash:string){return structuredClone(this.sessions.get(hash)??null);} async putSession(s:CloudSession){this.sessions.set(s.token_hash,structuredClone(s));}
  async touch(client_id:string,actor:Actor,preview:boolean){this.presences.set(client_id,{client_id,actor_id:actor.id,role:actor.role,preview,seen_at:this.clock});if(this.game.tv_client===client_id&&this.game.tv_actor===actor.id&&(this.game.tv_seen_at??0)>this.clock-8000)this.game.tv_seen_at=this.clock;}
  async disconnect(clientId:string,actorId:string){if(this.presences.get(clientId)?.actor_id===actorId)this.presences.delete(clientId);}
  async presence(){return structuredClone([...this.presences.values()]);}async media(details=false){return structuredClone(this.medias.map(item=>details?item:{...item,record:{...item.record,peaks:[]}}));}async putMedia(m:CloudMedia){this.medias=[...this.medias.filter(x=>x.id!==m.id),structuredClone(m)];}
  async audit(){return [...this.commands.values()];}async command(actorId:string,eventId:string){return this.commands.has(actorId+':'+eventId);}async rate(){return true;}async upload(){}async signedURL(path:string){return'https://storage.example/'+path;}
  async commit(revision:number,game:CloudGame,o:CommitOptions){await new Promise(r=>setTimeout(r,0));if(o.tokenHash){const s=this.sessions.get(o.tokenHash);if(!s||s.revoked||s.expires_at<=this.clock)return{ok:false,code:'AUTH_REQUIRED'};}
    if(o.eventId&&this.commands.has(o.actorId+':'+o.eventId))return{ok:true,duplicate:true};if(this.game.revision!==revision)return{ok:false,code:'CONFLICT'};
    const lease={tv_client:this.game.tv_client,tv_actor:this.game.tv_actor,tv_seen_at:this.game.tv_seen_at};const details={undo:this.game.undo,history:this.game.history,backups:this.game.backups};this.game=structuredClone(game);if(!game.detailsLoaded)Object.assign(this.game,details);Object.assign(this.game,lease);this.game.revision=game.state.revision;
    if(o.clearTV&&(!o.clearTVClient||o.clearTVClient===lease.tv_client))Object.assign(this.game,{tv_client:null,tv_actor:null,tv_seen_at:null});
    if(o.newSession)this.sessions.set(o.newSession.token_hash,structuredClone(o.newSession));if(o.revokeActor)for(const s of this.sessions.values())if(s.actor.id===o.revokeActor)s.revoked=true;if(o.eventId)this.commands.set(o.actorId+':'+o.eventId,o.result);return{ok:true};}
  async claim(clientId:string,actorId:string,cueId:string,hash:string){const s=this.sessions.get(hash);if(!s||s.revoked||s.actor.role!=='tv'||s.actor.id!==actorId)return{ok:false,code:'FORBIDDEN'};if(this.game.state.audioCueId!==cueId)return{ok:false,code:'STALE_CUE'};if(!['question-ready','playing'].includes(this.game.state.phase))return{ok:false,code:'INVALID_PHASE'};if(this.game.tv_client&&(this.game.tv_seen_at??0)>this.clock-8000&&(this.game.tv_client!==clientId||this.game.tv_actor!==actorId))return{ok:false,code:'TV_BUSY'};Object.assign(this.game,{tv_client:clientId,tv_actor:actorId,tv_seen_at:this.clock});return{ok:true};}
}
async function fixture(options:Partial<CloudOptions>={}){const db=new MemoryDatabase();const tokens={admin:'a'.repeat(64),host:'h'.repeat(64),tv:'t'.repeat(64)};for(const role of ['admin','host','tv']as const)await db.putSession({token_hash:await tokenHash(tokens[role]),actor:{id:role+'-actor',role,name:'Тестовый участник'},game_id:'live',expires_at:999999999});
  await db.touch('test-tv-primary',{id:'tv-actor',role:'tv',name:'Телевизор'},false);
  const handler=createCloudHandler(db,{frontendURL:'https://party.example/',joinCode:'202727',now:()=>db.clock,fetcher:async()=>new Response(new Uint8Array([1,2,3]),{headers:{'Content-Type':'audio/mpeg'}}),...options});
  async function response(path:string,token=tokens.admin,body?:unknown,clientId='test-host-main',extra:Record<string,string>={},method=body===undefined?'GET':'POST'){
    return handler(new Request('https://cloud.example/functions/v1/show-api'+path,{method,headers:{Origin:'https://party.example','X-Show-Client':clientId,...(token?{Authorization:'Bearer '+token}:{}),...extra,...(body===undefined?{}:{'Content-Type':'application/json'})},...(body===undefined?{}:{body:JSON.stringify(body)})}));}
  async function api<T=any>(path:string,token=tokens.admin,body?:unknown,clientId='test-host-main',extra:Record<string,string>={},method?:string){const r=await response(path,token,body,clientId,extra,method);return{status:r.status,data:await r.json()as T};}
  async function command(c:GameCommand,token=tokens.admin,clientId='test-host-main',id=crypto.randomUUID(),expectedRevision?:number){return api('/api/command',token,{id,command:c,...(expectedRevision===undefined?{}:{expectedRevision})},clientId);}
  async function join(teamId:string){return(await api<AuthSession>('/api/join','',{code:'202727',name:'Капитан '+teamId,teamId})).data;}
  return{db,tokens,api,response,command,join,handler};}

async function automaticFixture(){
  const f=await fixture();const captains=await Promise.all(['polar','citrus','midnight'].map(f.join));
  const question=f.db.game.scenario.rounds[0].questions[0];Object.assign(question,{kind:'film',image:'assets/figures/figure-01.webp',mediaId:null,durations:[3,5,8],alternatives:[]});
  f.db.game.state.settings.answerMode='automatic';f.db.game.scenario.settings.answerMode='automatic';
  Object.assign(f.db.game.state,{phase:'question-ready',hintIndex:0,audioCueId:'automatic-figure-cue',questionStartScores:Object.fromEntries(f.db.game.state.teams.map(t=>[t.id,t.score]))});
  expect((await f.command({type:'play'})).data.ok).toBe(true);
  return{...f,captains,question};
}

describe('cloud automatic answer protocol',()=>{
  it('accepts three concurrent stale-revision answers with CAS retries and never duplicates final awards',async()=>{
    const f=await automaticFixture();const revision=f.db.game.revision;f.db.clock+=50;
    const ids=f.captains.map(()=>crypto.randomUUID());
    const results=await Promise.all(f.captains.map((captain,i)=>f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},captain.token,'auto-captain-'+i,ids[i],revision)));
    expect(results.every(result=>result.status===200&&result.data.ok)).toBe(true);
    expect(f.db.game.state.teams.map(team=>team.score).sort((a,b)=>a-b)).toEqual([3,4,5]);
    expect(f.db.game.state.teams.reduce((sum,team)=>sum+team.correctAnswers,0)).toBe(3);
    expect(f.db.game.state.answerSubmissions).toHaveLength(3);expect(f.db.game.state.resolved).toBe(true);
    const view=(await f.api<GameView>('/api/view',f.captains[0].token)).data;
    expect(view.answerStatus?.results?.map(row=>row.order)).toEqual([1,2,3]);
    expect(view.answerStatus?.results?.every(row=>row.elapsedMs===50)).toBe(true);
    const before=structuredClone(f.db.game.state);
    const repeated=await Promise.all(f.captains.map((captain,i)=>f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},captain.token,'auto-captain-'+i,ids[i],revision)));
    expect(repeated.every(result=>result.data.ok&&result.data.duplicate)).toBe(true);expect(f.db.game.state).toEqual(before);
  });

  it('deduplicates concurrent copies before completion, hides other answers and exports a valid private snapshot',async()=>{
    const f=await automaticFixture();const captain=f.captains[0];const id=crypto.randomUUID();const command:GameCommand={type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'};
    const results=await Promise.all([f.command(command,captain.token,'auto-copy-one',id,0),f.command(command,captain.token,'auto-copy-two',id,0)]);
    expect(results.every(result=>result.data.ok)).toBe(true);expect(results.filter(result=>result.data.duplicate)).toHaveLength(1);
    expect(f.db.game.state.answerSubmissions).toHaveLength(1);expect(f.db.game.state.teams.every(team=>team.score===0&&team.correctAnswers===0)).toBe(true);
    const own=(await f.api<GameView>('/api/view',captain.token)).data;expect(own.answerStatus?.ownAnswer?.correct).toBe(true);
    const other=(await f.api<GameView>('/api/view',f.captains[1].token)).data;const publicPayload=JSON.stringify(other);
    for(const secret of ['CLOUD_PRIVATE_ANSWER','answerSubmissions','automaticScores','answerOpenedAt','answerHintIndex'])expect(publicPayload).not.toContain(secret);
    expect(other.answerStatus?.results).toBeUndefined();expect(other.answerStatus?.submittedTeamIds).toEqual(['polar']);
    expect((await f.api('/api/admin/snapshot',f.captains[1].token)).status).toBe(403);
    const snapshot=(await f.api('/api/admin/snapshot')).data;expect(validateSnapshot(snapshot).state.answerSubmissions?.[0].correct).toBe(true);
    expect(snapshot.state.answerSubmissions[0].text).toBe('CLOUD_PRIVATE_ANSWER');
  });

  it('accepts a legacy Cyrillic catalogue choice and preserves a valid snapshot',async()=>{
    const f=await automaticFixture();const captain=f.captains[0];
    const result=await f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,answerId:'film-ivan-vasilьevich-menyaet-professiyu'},captain.token,'legacy-catalogue');
    expect(result.data.ok).toBe(true);expect(f.db.game.state.answerSubmissions?.[0].answerId).toBe('film-ivan-vasilьevich-menyaet-professiyu');
    expect(validateSnapshot((await f.api('/api/admin/snapshot')).data).state.answerSubmissions?.[0].correct).toBe(false);
  });

  it('rejects forged question, hint, clock and captain claims at HTTP without changing submitted answers',async()=>{
    const f=await automaticFixture();const spectator=await f.join('polar');const captain=f.captains[0];const command:GameCommand={type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'};
    expect((await f.command(command,spectator.token,'auto-spectator')).data.code).toBe('CAPTAIN_REQUIRED');
    expect((await f.command({...command,teamId:'citrus'},captain.token,'auto-cross-team')).data.code).toBe('FORBIDDEN');
    expect((await f.command({...command,questionId:'old-question'},captain.token,'auto-old-question')).data.code).toBe('STALE_QUESTION');
    expect((await f.command({...command,hintIndex:1},captain.token,'auto-old-hint')).data.code).toBe('STALE_HINT');
    expect((await f.command({...command,answerId:'unknown-choice'},captain.token,'auto-unknown')).data.code).toBe('ANSWER_NOT_FOUND');
    for(const invalid of [{type:'submitAnswer',text:'film'},{type:'submitAnswer',questionId:f.question.id},{...command,receivedAt:1}]){
      const result=await f.api('/api/command',captain.token,{id:crypto.randomUUID(),command:invalid},'auto-invalid');expect(result.status).toBe(400);expect(result.data.code).toBe('INVALID_INPUT');
    }
    f.db.game.state.teams[0].captainId=spectator.actor.id;
    expect((await f.command(command,captain.token,'auto-previous-cap')).data.code).toBe('CAPTAIN_REQUIRED');
    expect(f.db.game.state.answerSubmissions).toEqual([]);expect(f.db.game.state.teams.every(team=>team.score===0)).toBe(true);
  });

  it('advances after all wrong attempts, permits retries only on the actual next clue and preserves server order',async()=>{
    const f=await automaticFixture();const revision=f.db.game.revision;
    const first=await Promise.all(f.captains.map((captain,i)=>f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'WRONG_PRIVATE_GUESS_'+i},captain.token,'auto-first-'+i,crypto.randomUUID(),revision)));
    expect(first.every(result=>result.data.ok)).toBe(true);expect(f.db.game.state.phase).toBe('question-ready');expect(f.db.game.state.hintIndex).toBe(1);expect(f.db.game.state.answerHintIndex).toBe(0);
    expect((await f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},f.captains[0].token,'auto-premature')).data.code).toBe('ALREADY_ANSWERED');
    expect((await f.command({type:'play'})).data.ok).toBe(true);expect(f.db.game.state.answerHintIndex).toBe(1);
    expect((await f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},f.captains[0].token,'auto-stale-tier')).data.code).toBe('STALE_HINT');
    const second=await Promise.all(f.captains.map((captain,i)=>f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:1,text:'CLOUD_PRIVATE_ANSWER'},captain.token,'auto-second-'+i,crypto.randomUUID(),revision)));
    expect(second.every(result=>result.data.ok)).toBe(true);expect(f.db.game.state.phase).toBe('reveal');expect(f.db.game.state.answerSubmissions).toHaveLength(6);
    expect(f.db.game.state.teams.map(team=>team.score).sort((a,b)=>a-b)).toEqual([2,3,4]);expect(f.db.game.state.teams.map(team=>team.wrongAnswers)).toEqual([1,1,1]);
    expect(validateSnapshot((await f.api('/api/admin/snapshot')).data).state.automaticScores?.[f.question.id]).toHaveLength(3);
  });

  it.each(['export','backup','legacy','paused'] as const)('restores %s answering time without charging teams for time spent in the saved copy',async(kind)=>{
    const f=await automaticFixture();f.db.clock=100050;
    expect((await f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},f.captains[0].token,'recovery-first')).data.ok).toBe(true);
    f.db.clock=100100;
    if(kind==='paused')expect((await f.command({type:'pause'})).data.ok).toBe(true);
    let snapshot=(await f.api('/api/admin/snapshot')).data;
    expect(snapshot.exportedAt).toBe(100100);
    const originalReceipt=structuredClone(snapshot.state.answerSubmissions[0]);
    const backup=kind==='backup'?(await f.api('/api/admin/backup',f.tokens.admin,{})).data:null;
    if(kind==='legacy'){snapshot=structuredClone(snapshot);delete snapshot.exportedAt;}
    f.db.clock=200000;
    const restored=kind==='backup'?await f.api('/api/admin/restore',f.tokens.admin,{id:backup.id}):await f.api('/api/admin/snapshot',f.tokens.admin,{snapshot});
    expect(restored.status).toBe(200);expect(f.db.game.state.phase).toBe('technical-pause');
    expect(f.db.game.state.answerSubmissions?.[0]).toEqual(originalReceipt);
    f.db.clock=200500;await f.db.touch('test-tv-primary',{id:'tv-actor',role:'tv',name:'Телевизор'},false);
    expect((await f.command({type:'resume',enabled:false})).data.ok).toBe(true);
    expect((await f.command({type:'play'})).data.ok).toBe(true);
    f.db.clock=200550;
    const second=await f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},f.captains[1].token,'recovery-second');
    expect(second.data.ok).toBe(true);expect(second.data.view.answerStatus.ownAnswer.elapsedMs).toBe(kind==='legacy'?100:150);
    expect(f.db.game.state.answerSubmissions?.[0]).toEqual(originalReceipt);
    f.db.clock=200600;expect((await f.command({type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'},f.captains[2].token,'recovery-third')).data.ok).toBe(true);
    expect(f.db.game.state.teams.map(team=>team.score)).toEqual([5,4,3]);
    expect(validateSnapshot((await f.api('/api/admin/snapshot')).data).state.automaticScores?.[f.question.id].map(row=>row.teamId)).toEqual(['polar','citrus','midnight']);
  });
});

describe('cloud HTTP game protocol',()=>{
  it('reads tour scenarios, dynamic sessions and ranged media without touching or ticking a due live game',async()=>{
    const fetcher=vi.fn<typeof fetch>(async()=>new Response(new Uint8Array([2,3]),{status:206,headers:{'Content-Range':'bytes 1-2/3','Content-Type':'audio/mpeg'}}));const f=await fixture({fetcher});const captain=await f.join('polar');
    f.db.game.state.teams[0].captainId=null;Object.assign(f.db.game.state,{phase:'rules',deadline:f.db.clock-1});f.db.game.state.settings.autopilot=true;
    await f.db.putMedia({game_id:'live',id:'pure-media',record:{id:'pure-media',name:'Original audio',mime:'audio/mpeg',kind:'audio',bytes:3,duration:30,peaks:[],valid:true,createdAt:1000},source:{storagePath:'live/pure-media'}});
    const before=structuredClone(f.db.game);const presence=structuredClone([...f.db.presences]);const audit=f.db.commands.size;
    expect((await f.api('/api/tour/scenario','')).status).toBe(401);expect((await f.api('/api/tour/scenario',f.tokens.tv)).status).toBe(403);expect((await f.api('/api/tour/scenario',captain.token)).status).toBe(403);
    expect((await f.api('/api/tour/scenario',f.tokens.admin,undefined,'bad')).status).toBe(400);expect((await f.api('/api/tour/scenario',f.tokens.host)).data).toEqual(f.db.game.scenario);
    const session=await f.api<AuthSession>('/api/session',captain.token);expect(session.data.actor.role).toBe('spectator');expect(session.data.gameId).toBe('live');
    expect((await f.api('/api/media/pure-media','')).status).toBe(401);expect((await f.api('/api/media/pure-media',captain.token)).status).toBe(403);
    const media=await f.response('/api/media/pure-media',f.tokens.tv,undefined,'test-pure-tv',{Range:'bytes=1-2'});expect(media.status).toBe(206);expect(media.headers.get('Content-Range')).toBe('bytes 1-2/3');expect(new Uint8Array(await media.arrayBuffer())).toEqual(new Uint8Array([2,3]));expect(fetcher.mock.calls[0][1]?.headers).toEqual({Range:'bytes=1-2'});
    expect(f.db.game).toEqual(before);expect([...f.db.presences]).toEqual(presence);expect(f.db.commands.size).toBe(audit);expect(f.db.loads.full).toBe(0);
  });
  it('keeps passwordless administration disabled by default and validates its code and device when enabled',async()=>{
    const disabled=await fixture();const before=structuredClone(disabled.db.game);expect((await disabled.api('/api/open-admin','',{code:'202727'})).status).toBe(403);expect(disabled.db.sessions.size).toBe(3);expect(disabled.db.game).toEqual(before);expect((await disabled.api('/api/admin/scenario','')).status).toBe(401);
    const enabled=await fixture({openAdmin:true});expect((await enabled.api('/api/open-admin','',{code:'wrong'})).status).toBe(403);expect((await enabled.api('/api/open-admin','',{code:'202727'},'bad')).status).toBe(400);expect((await enabled.api('/api/open-admin','',{code:'202727'},'')).status).toBe(400);expect(enabled.db.sessions.size).toBe(3);expect(enabled.db.commands.size).toBe(0);
  });
  it('issues fresh opaque admin sessions without loading, advancing or auditing the game',async()=>{
    const f=await fixture({openAdmin:true});const before=structuredClone(f.db.game);const presence=structuredClone([...f.db.presences]);
    const first=await f.api<AuthSession>('/api/open-admin','',{code:'202727'});const second=await f.api<AuthSession>('/api/open-admin','',{code:'202727'});
    expect(first.status).toBe(200);expect(first.data.actor).toMatchObject({role:'admin',name:'Организатор'});expect(first.data.gameId).toBe('live');expect(first.data.expiresAt).toBe(f.db.clock+30*86400000);expect(first.data.token).toMatch(/^[a-f0-9]{64}$/);
    expect(second.data.token).not.toBe(first.data.token);expect(second.data.actor.id).not.toBe(first.data.actor.id);expect(Object.values(f.tokens)).not.toContain(first.data.token);expect(f.db.sessions.size).toBe(5);
    expect(f.db.sessions.get(await tokenHash(first.data.token))).toMatchObject({actor:first.data.actor,game_id:'live',expires_at:first.data.expiresAt});expect([...f.db.sessions.keys()]).not.toContain(first.data.token);
    expect(f.db.game).toEqual(before);expect(f.db.loads).toEqual({thin:0,full:0});expect([...f.db.presences]).toEqual(presence);expect(f.db.commands.size).toBe(0);
    expect((await f.api('/api/session',first.data.token)).data.actor.role).toBe('admin');expect((await f.api('/api/admin/scenario',first.data.token)).status).toBe(200);expect(f.db.game).toEqual(before);expect(f.db.commands.size).toBe(0);
  });
  it('rate limits passwordless administration before creating any session',async()=>{
    const f=await fixture({openAdmin:true});const rate=vi.spyOn(f.db,'rate').mockResolvedValue(false);const before=structuredClone(f.db.game);
    const result=await f.api('/api/open-admin','',{code:'202727'});expect(result.status).toBe(429);expect(result.data.code).toBe('RATE_LIMIT');expect(rate).toHaveBeenCalledWith('open-admin:test-host-main',60,60000);expect(f.db.sessions.size).toBe(3);expect(f.db.game).toEqual(before);expect(f.db.commands.size).toBe(0);
  });
  it('accepts stale pause after a reaction, keeps a repeated pause stopped and preserves other revision and role checks',async()=>{
    const f=await fixture();await f.join('polar');const spectator=await f.join('polar');expect(spectator.actor.role).toBe('spectator');
    Object.assign(f.db.game.state,{phase:'rules',deadline:f.db.clock+10000});f.db.game.state.settings.autopilot=true;
    const revision=f.db.game.revision;
    expect((await f.command({type:'reaction',reaction:'applause'},spectator.token,'test-spectator')).data.ok).toBe(true);expect(f.db.game.revision).toBe(revision+1);
    const paused=await f.command({type:'pause'},f.tokens.host,'test-host',crypto.randomUUID(),revision);expect(paused.data.ok).toBe(true);expect(paused.data.view.phase).toBe('paused');expect(paused.data.view.settings.autopilot).toBe(false);
    const stoppedRevision=f.db.game.revision;
    const repeated=await f.command({type:'pause'},f.tokens.admin,'test-admin',crypto.randomUUID(),revision);expect(repeated.data.ok).toBe(true);expect(repeated.data.view.phase).toBe('paused');expect(f.db.game.revision).toBe(stoppedRevision);
    expect((await f.command({type:'resume'},f.tokens.host,'test-host',crypto.randomUUID(),revision)).data.code).toBe('CONFLICT');
    expect((await f.command({type:'adjustScore',teamId:'polar',delta:5},f.tokens.host,'test-host',crypto.randomUUID(),revision)).data.code).toBe('CONFLICT');expect(f.db.game.state.teams[0].score).toBe(0);
    expect((await f.command({type:'pause'},spectator.token,'test-spectator',crypto.randomUUID(),revision)).data.code).toBe('FORBIDDEN');
  });
  it('restarts after an old TV lease without pausing rules and still protects a lost primary TV during audio',async()=>{
    const f=await fixture();const snapshot=(await f.api('/api/admin/snapshot')).data;
    Object.assign(f.db.game,{tv_client:'old-tv-client',tv_actor:'tv-actor',tv_seen_at:f.db.clock-1000});
    expect((await f.api('/api/admin/snapshot',f.tokens.admin,{snapshot})).data.phase).toBe('technical-pause');expect(f.db.game.tv_client).toBeNull();
    expect((await f.command({type:'resume'})).data.ok).toBe(true);expect(f.db.game.state.phase).toBe('lobby');
    expect((await f.command({type:'reset'})).data.view.phase).toBe('intro');
    Object.assign(f.db.game,{tv_client:'old-tv-client',tv_actor:'tv-actor',tv_seen_at:f.db.clock-10000});const before=f.db.game.revision;
    await f.api('/api/view',f.tokens.tv,undefined,'new-tv-client');expect(f.db.game.tv_client).toBeNull();expect(f.db.game.revision).toBe(before);
    f.db.game.state.teams.forEach(t=>{t.ready=true;});
    expect((await f.command({type:'start'})).data.view.phase).toBe('rules');f.db.clock+=400;
    expect((await f.api<GameView>('/api/view',f.tokens.tv,undefined,'new-tv-client')).data.phase).toBe('rules');
    Object.assign(f.db.game,{tv_client:'old-tv-client',tv_actor:'tv-actor',tv_seen_at:f.db.clock-10000});Object.assign(f.db.game.state,{phase:'playing',audioStartedAt:f.db.clock-1000,audioReady:true});
    expect((await f.api<GameView>('/api/view',f.tokens.tv,undefined,'new-tv-client')).data.phase).toBe('technical-pause');expect(f.db.game.tv_client).toBeNull();
    Object.assign(f.db.game,{tv_client:'new-tv-client',tv_actor:'tv-actor',tv_seen_at:f.db.clock});
    expect((await f.command({type:'reset'})).data.view.phase).toBe('intro');expect(f.db.game.tv_client).toBeNull();
  });
  it('preserves waveforms through heartbeat, metadata edits, deletion and restoration',async()=>{
    const f=await fixture();const peaks=Array.from({length:32},(_,i)=>i/32);const record={id:'waveform-record',name:'Original waveform',mime:'audio/mpeg',kind:'audio' as const,bytes:4800,duration:30,peaks,valid:true,createdAt:1000};
    await f.db.putMedia({game_id:'live',id:record.id,record,source:{storagePath:'live/'+record.id}});
    await f.api('/api/view');expect(f.db.medias[0].record.peaks).toEqual(peaks);
    expect((await f.api('/api/admin/media')).data[0]).toEqual(record);
    expect((await f.response('/api/admin/media/'+record.id,f.tokens.admin,undefined,'test-editor',{},'DELETE')).status).toBe(204);
    expect((await f.api('/api/admin/media-trash')).data[0].peaks).toEqual(peaks);
    const restored=await f.api('/api/admin/media/'+record.id+'/restore',f.tokens.admin,{});expect(restored.data).toEqual(record);
    const nextPeaks=peaks.map(value=>1-value);const patched=await f.api('/api/admin/media/'+record.id,f.tokens.admin,{duration:31,peaks:nextPeaks,valid:true},'test-editor',{},'PATCH');
    expect(patched.data.peaks).toEqual(nextPeaks);expect(patched.data.name).toBe(record.name);expect(patched.data.bytes).toBe(record.bytes);
    await f.api('/api/view');expect(f.db.medias[0].record.peaks).toEqual(nextPeaks);expect(f.db.medias[0].source).toEqual({storagePath:'live/'+record.id});
    expect((await f.api('/api/admin/media')).data[0]).toEqual({...record,duration:31,peaks:nextPeaks});
  });
  it('authenticates revision streams, emits only revisions and releases the subscription on cancel',async()=>{
    let emit:(event:RevisionSignal)=>void=()=>{};let opened=0;let closed=0;
    const f=await fixture({subscribe:async listener=>{opened++;emit=listener;return()=>{closed++;};}});
    expect((await f.response('/api/events','')).status).toBe(401);expect(opened).toBe(0);
    const response=await f.response('/api/events');expect(response.status).toBe(200);expect(response.headers.get('Content-Type')).toContain('text/event-stream');
    const reader=response.body!.getReader();const decoder=new TextDecoder();expect(decoder.decode((await reader.read()).value)).toContain('data: {"revision":0}');
    emit({revision:7});const event=decoder.decode((await reader.read()).value);expect(event).toBe('event: state\ndata: {"revision":7}\n\n');expect(event).not.toContain('CLOUD_PRIVATE_ANSWER');
    expect(f.db.presences.has('test-host-main')).toBe(false);await reader.cancel();expect(closed).toBe(1);
  });
  it('closes pushed updates when access is revoked or the database listener disconnects',async()=>{
    let emit:(event:RevisionSignal)=>void=()=>{};let closed=0;const f=await fixture({subscribe:async listener=>{emit=listener;return()=>{closed++;};}});
    const first=(await f.response('/api/events')).body!.getReader();await first.read();emit({reconnect:true});expect((await first.read()).done).toBe(true);expect(closed).toBe(1);
    vi.useFakeTimers();try{const second=(await f.response('/api/events')).body!.getReader();await second.read();f.db.sessions.get(await tokenHash(f.tokens.admin))!.revoked=true;await vi.advanceTimersByTimeAsync(15000);expect((await second.read()).done).toBe(true);expect(closed).toBe(2);}finally{vi.useRealTimers();}
  });
  it('preserves unsatisfied Range responses from private storage',async()=>{
    const f=await fixture({fetcher:async()=>new Response(null,{status:416,headers:{'Content-Range':'bytes */3'}})});
    await f.db.putMedia({game_id:'live',id:'range-media',record:{id:'range-media',name:'Original audio',mime:'audio/mpeg',kind:'audio',bytes:3,duration:30,peaks:[],valid:true,createdAt:1000},source:{storagePath:'live/range-media'}});
    const response=await f.response('/api/media/range-media',f.tokens.tv,undefined,'test-range-tv',{Range:'bytes=10-20'});expect(response.status).toBe(416);expect(response.headers.get('Content-Range')).toBe('bytes */3');
  });
  it('uses thin heartbeat and automatic transition reads without overwriting undo or backups',async()=>{const f=await fixture();f.db.game.undo=[{state:structuredClone(f.db.game.state),commandType:'adjustScore'}];f.db.game.history=[{id:'previous-history'}];f.db.game.backups=[{id:'previous-backup',at:10,state:structuredClone(f.db.game.state),scenario:structuredClone(f.db.game.scenario)}];await f.api('/api/view');expect(f.db.loads.full).toBe(0);Object.assign(f.db.game.state,{phase:'countdown',deadline:f.db.clock,startedAt:f.db.clock});f.db.game.state.settings.autopilot=true;await f.api('/api/view');expect(f.db.game.state.phase).toBe('round-intro');expect(f.db.loads.full).toBe(0);expect(f.db.game.undo).toHaveLength(1);expect(f.db.game.history[0].id).toBe('previous-history');expect(f.db.game.backups[0].id).toBe('previous-backup');await f.api('/api/admin/history');expect(f.db.loads.full).toBe(1);});
  it('bootstraps a staff session and its TV with the required client header',async()=>{const f=await fixture();const good=await f.api('/api/session');expect(good.status).toBe(200);expect(good.data.actor.role).toBe('admin');const missing=await f.handler(new Request('https://cloud.example/functions/v1/show-api/api/session',{headers:{Authorization:'Bearer '+f.tokens.admin}}));expect(missing.status).toBe(400);const tv=await f.api<AuthSession>('/api/tv-session',f.tokens.host,{},'test-host-bootstrap');expect(tv.status).toBe(200);expect(tv.data.actor.role).toBe('tv');expect((await f.api('/api/session',tv.data.token,undefined,'test-new-tv')).status).toBe(200);});
  it('uploads captain avatars and keeps deleted media recoverable',async()=>{const f=await fixture();const captain=await f.join('polar');const form=new FormData();form.set('file',new File([new Uint8Array([137,80,78,71,13,10,26,10,0])],'avatar.png',{type:'image/png'}));const upload=await f.handler(new Request('https://cloud.example/functions/v1/show-api/api/avatar',{method:'POST',headers:{Authorization:'Bearer '+captain.token,'X-Show-Client':'test-avatar-captain'},body:form}));expect(upload.status).toBe(200);const record=await upload.json();expect(record.kind).toBe('image');expect(record.valid).toBe(true);expect((await f.response('/api/admin/media/'+record.id,f.tokens.admin,undefined,'test-admin-media',{},'DELETE')).status).toBe(204);expect((await f.api('/api/admin/media')).data).toHaveLength(0);expect((await f.api('/api/admin/media-trash')).data).toHaveLength(1);expect((await f.api('/api/admin/media/'+record.id+'/restore',f.tokens.admin,{})).status).toBe(200);expect((await f.api('/api/admin/media')).data).toHaveLength(1);});
  it('accepts a staff token as a login code only for its actual role',async()=>{const f=await fixture();const good=await f.api<AuthSession>('/api/login','',{role:'host',password:f.tokens.host,name:'Ведущий'});expect(good.status).toBe(200);expect(good.data.token).toBe(f.tokens.host);expect(good.data.actor.role).toBe('host');expect((await f.api('/api/login','',{role:'admin',password:f.tokens.host,name:'Ведущий'})).status).toBe(401);expect((await f.api('/api/login','',{role:'host',password:'wrong-code',name:'Ведущий'})).status).toBe(401);});
  it('authenticates opaque sessions and projects answers only to staff',async()=>{const f=await fixture();expect((await f.api('/api/session','')).status).toBe(401);const c=await f.join('polar');const v=(await f.api<GameView>('/api/view',c.token)).data;expect(v.scenario).toBeUndefined();expect(v.privateQuestion).toBeUndefined();expect(JSON.stringify(v)).not.toContain('CLOUD_PRIVATE_ANSWER');expect((await f.api('/api/admin/scenario',c.token)).status).toBe(403);expect((await f.api('/api/admin/scenario')).data.rounds[0].questions[0].answer).toBe('CLOUD_PRIVATE_ANSWER');});
  it('atomically accepts one of three buzzes and deduplicates a retried oral decision',async()=>{const f=await fixture();const captains=await Promise.all(['polar','citrus','midnight'].map(f.join));Object.assign(f.db.game.state,{phase:'buzz-open',audioCueId:'current-cue',audioReady:true,audioStartedAt:f.db.clock-100,audioEndedAt:f.db.clock-50});
    const results=await Promise.all(captains.map((c,i)=>f.command({type:'buzz',cueId:'current-cue'},c.token,'test-captain-'+i)));expect(results.filter(r=>r.data.ok)).toHaveLength(1);const team=f.db.game.state.capturedTeamId!;const revision=f.db.game.revision;
    await f.command({type:'reaction',reaction:'fire'},captains.find(c=>c.actor.teamId===team)!.token,'test-reactor');
    const id=crypto.randomUUID();const answer={type:'answer',correct:true,cueId:'current-cue',teamId:team}as const;expect((await f.command(answer,f.tokens.host,'test-host-oral',id,revision)).data.ok).toBe(true);const score=f.db.game.state.teams.find(t=>t.id===team)!.score;expect(score).toBeGreaterThan(0);expect((await f.command(answer,f.tokens.host,'test-host-oral',id,revision)).data.duplicate).toBe(true);expect(f.db.game.state.teams.find(t=>t.id===team)!.score).toBe(score);expect(f.db.game.state.teams.reduce((n,t)=>n+t.correctAnswers,0)).toBe(1);
    expect((await f.command({type:'buzz',cueId:'old-cue'},captains[0].token,'test-old-captain')).data.code).toBe('STALE_CUE');
  });
  it('rejects conflicting hosts and preserves accepted audit and undo',async()=>{const f=await fixture();const results=await Promise.all([f.command({type:'adjustScore',teamId:'polar',delta:7},f.tokens.host,'test-host-a',crypto.randomUUID(),0),f.command({type:'adjustScore',teamId:'polar',delta:11},f.tokens.admin,'test-host-b',crypto.randomUUID(),0)]);expect(results.filter(r=>r.data.ok)).toHaveLength(1);expect(results.find(r=>!r.data.ok)!.data.code).toBe('CONFLICT');expect(f.db.game.undo).toHaveLength(1);expect((await f.command({type:'undo'})).data.ok).toBe(true);expect(f.db.game.state.teams[0].score).toBe(0);expect(f.db.commands.size).toBe(2);});
  it('leases sound to one non-preview TV without changing game state and releases only its own client',async()=>{const f=await fixture();Object.assign(f.db.game.state,{phase:'question-ready',audioCueId:'claim-cue'});const before=structuredClone(f.db.game.state);expect((await f.command({type:'audioClaim',cueId:'claim-cue'},f.tokens.tv,'test-tv-primary')).data.ok).toBe(true);expect(f.db.game.state).toEqual(before);expect((await f.command({type:'audioClaim',cueId:'claim-cue'},f.tokens.tv,'test-tv-second')).data.code).toBe('TV_BUSY');
    expect((await f.api('/api/command',f.tokens.tv,{id:crypto.randomUUID(),command:{type:'audioClaim',cueId:'claim-cue'}},'test-tv-preview',{'X-Show-Preview':'1'})).status).toBe(403);
    await f.api('/api/disconnect',f.tokens.tv,{},'test-tv-second');expect(f.db.game.tv_client).toBe('test-tv-primary');await f.api('/api/disconnect',f.tokens.tv,{},'test-tv-primary');expect(f.db.game.tv_client).toBeNull();expect((await f.command({type:'audioClaim',cueId:'claim-cue'},f.tokens.tv,'test-tv-second')).data.ok).toBe(true);expect(f.db.commands.size).toBe(0);
  });
  it('uses 304 after heartbeat and invalidates ETag when presence changes',async()=>{const f=await fixture();const first=await f.response('/api/view');const etag=first.headers.get('ETag')!;expect(etag).toBeTruthy();f.db.clock+=500;expect((await f.response('/api/view',f.tokens.admin,undefined,'test-host-main',{'If-None-Match':etag})).status).toBe(304);await f.api('/api/view',f.tokens.host,undefined,'test-other-host');expect((await f.response('/api/view',f.tokens.admin,undefined,'test-host-main',{'If-None-Match':etag})).status).toBe(200);});
  it('restores snapshots safely without importing authority and revokes captain access immediately',async()=>{const f=await fixture();const captain=await f.join('polar');await f.command({type:'adjustScore',teamId:'polar',delta:27});const snapshot=(await f.api('/api/admin/snapshot')).data;snapshot.state.id='forged';snapshot.state.teams[0].captainId='forged-captain';snapshot.state.teams[0].members=[];await f.command({type:'adjustScore',teamId:'polar',delta:2});expect((await f.api('/api/admin/snapshot',f.tokens.admin,{snapshot})).data.phase).toBe('technical-pause');expect(f.db.game.state.teams[0].score).toBe(27);expect(f.db.game.state.teams[0].captainId).toBe(captain.actor.id);expect(f.db.game.state.settings.autopilot).toBe(false);expect(f.db.game.backups).toHaveLength(1);await f.api('/api/admin/revoke',f.tokens.admin,{memberId:captain.actor.id});expect((await f.api('/api/view',captain.token)).status).toBe(401);});
  it('does not activate unapproved music providers and serves private storage only to permitted roles',async()=>{const f=await fixture();const c=await f.join('polar');const record={id:'test-media',name:'Original audio',mime:'audio/mpeg',kind:'audio',bytes:3,duration:30,peaks:[],valid:true,createdAt:1000}as const;await f.db.putMedia({game_id:'live',id:record.id,record:{...record,peaks:[]},source:{provider:'deezer',trackId:42}});expect((await f.api('/api/media/test-media',f.tokens.tv)).data.code).toBe('REQUIRES_APPROVED_PROVIDER');expect((await f.api('/api/media/test-media',c.token)).status).toBe(403);await f.db.putMedia({game_id:'live',id:record.id,record:{...record,peaks:[]},source:{storagePath:'live/test-media'}});const served=await f.response('/api/media/test-media',f.tokens.tv);expect(served.status).toBe(200);expect(new Uint8Array(await served.arrayBuffer())).toEqual(new Uint8Array([1,2,3]));});
});

it('allows staff to pass only a pending team and protects a competing phone answer and the next cue',async()=>{
  const f=await automaticFixture();
  f.db.game.state.settings.teamPaced=true;
  const packet:GameCommand={type:'submitAnswer',decision:'pass',teamId:'polar',questionId:f.question.id,hintIndex:0,cueId:f.db.game.state.audioCueId!};
  const phone=f.captains[0].token;
  expect((await f.command({...packet,decision:'more'})).data.ok).toBe(false);
  expect((await f.command({...packet,decision:undefined,text:'CLOUD_PRIVATE_ANSWER'})).data.ok).toBe(false);
  expect((await f.command({...packet,cueId:'old-cue'})).data.ok).toBe(false);
  expect((await f.command(packet,f.captains[1].token)).data.ok).toBe(false);
  const answer:GameCommand={type:'submitAnswer',questionId:f.question.id,hintIndex:0,text:'CLOUD_PRIVATE_ANSWER'};
  const race=await Promise.all([f.command(answer,phone,'phone-polar'),f.command(packet)]);
  expect(race.filter(r=>r.data.ok)).toHaveLength(1);
  const current=f.db.game.state.answerSubmissions!;
  expect(current).toHaveLength(1);
  const id=crypto.randomUUID();
  const skip={...packet,teamId:'citrus'};
  expect((await f.command(skip,f.tokens.admin,'host-skip',id)).data.ok).toBe(true);
  expect((await f.command(skip,f.tokens.admin,'host-skip',id)).data.duplicate).toBe(true);
  expect((await f.command(answer,f.captains[1].token)).data.ok).toBe(false);
  expect((await f.command({...packet,teamId:'midnight'})).data.ok).toBe(true);
  expect(f.db.game.state.resolved).toBe(true);
  expect(f.db.game.state.teams[1].score).toBe(0);
  expect(f.db.game.state.teams[1].wrongAnswers).toBe(0);
});

it('resets the entire roster only for admins and frees captain seats', async () => {
  const f = await automaticFixture();
  const reset = { type: 'reset', clearPlayers: true } as const;
  const old = f.captains[0].token;
  expect((await f.command(reset,old)).data.ok).toBeFalsy();
  await f.command({type:'adjustScore', teamId:'polar', delta:5});
  const id = crypto.randomUUID();
  expect((await f.command(reset,f.tokens.admin,'test-host-main',id)).data.ok).toBe(true);
  expect(f.db.game.state.phase).toBe('intro');
  expect(f.db.game.state.teams.every(t=>!t.members.length && !t.captainId && !t.ready && !t.score)).toBe(true);
  expect(f.db.game.undo).toHaveLength(0);
  expect(f.db.game.backups.at(-1)?.state.teams[0].score).toBe(5);
  expect((await f.api('/api/view',old)).status).toBe(401);
  const next = await f.join('polar');
  expect(next.actor.role).toBe('captain');
  await f.command(reset,f.tokens.admin,'test-host-main',id);
  expect(f.db.game.state.teams[0].captainId).toBe(next.actor.id);
});
