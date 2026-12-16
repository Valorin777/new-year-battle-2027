import { restoreAnswerClock } from '../shared/answer-clock';
import { applyCommand, currentQuestion, viewFor } from '../engine/index';
import { commandSchema, joinSchema, loginSchema, metadataSchema, scenarioSchema, validateSnapshot } from '../shared/schema';
import { randomId } from '../shared/id';
import type { Actor, AuthSession, CommandEnvelope, CommandResult, GameCommand, GameState, GameView, MediaRecord, Scenario } from '../shared/model';

export interface CloudSession { token_hash: string; actor: Actor; game_id: string; expires_at: number; revoked?: boolean }
export interface CloudPresence { client_id: string; actor_id: string; role: string; preview: boolean; seen_at: number }
export interface CloudMedia { id: string; game_id: string; record: MediaRecord; source: { provider: 'deezer'; trackId: number } | { storagePath: string }; deleted_at?: number | null }
export interface UndoEntry { state: GameState; commandType: string }
export interface CloudGame {
  id: string; state: GameState; scenario: Scenario; revision: number; undo: UndoEntry[]; history: Record<string, unknown>[];
  backups: { id: string; at: number; state: GameState; scenario: Scenario }[]; tv_client: string | null; tv_actor: string | null; tv_seen_at: number | null;
  detailsLoaded?: boolean;
}
export interface CommitOptions { actorId: string; eventId?: string; result?: unknown; tokenHash?: string; newSession?: CloudSession; revokeActor?: string; clearPlayers?: boolean; clearTV?: boolean; clearTVClient?: string }
export interface CloudRepository {
  load(details?: boolean): Promise<CloudGame>;
  session(hash: string): Promise<CloudSession | null>;
  putSession(session: CloudSession): Promise<void>;
  touch(clientId: string, actor: Actor, preview: boolean): Promise<void>;
  disconnect(clientId: string, actorId: string): Promise<void>;
  presence(): Promise<CloudPresence[]>;
  media(details?: boolean): Promise<CloudMedia[]>;
  putMedia(media: CloudMedia): Promise<void>;
  audit(): Promise<unknown[]>;
  command(actorId: string, eventId: string): Promise<boolean>;
  rate(id: string, limit: number, window: number): Promise<boolean>;
  commit(expectedRevision: number, game: CloudGame, options: CommitOptions): Promise<{ ok: boolean; duplicate?: boolean; code?: string }>;
  claim(clientId: string, actorId: string, cueId: string, tokenHash: string): Promise<{ ok: boolean; code?: string }>;
  upload(path: string, blob: Blob): Promise<void>;
  signedURL(path: string): Promise<string>;
}
export type RevisionSignal = { revision: number } | { reconnect: true };
export type RevisionSubscribe = (listener: (event: RevisionSignal) => void) => Promise<() => void>;
export interface CloudOptions { frontendURL: string; joinCode?: string; allowedOrigins?: string[]; enableDeezer?: boolean; openAdmin?: boolean; now?: () => number; fetcher?: typeof fetch; subscribe?: RevisionSubscribe }
const staff = (a: Actor) => a.role === 'admin' || a.role === 'host';
const undoable = new Set(['buzz','answer','adjustScore','hint','next','skip','replay','ability','special','scene','setTeam','assignCaptain','finale','start']);
const noRevision = new Set(['buzz','submitAnswer','reaction','audioClaim','audioReady','audioEnded','ready','pause']);
const editable = (s: GameState) => ['intro','lobby','paused','technical-pause','break','results'].includes(s.phase);
export async function tokenHash(token: string): Promise<string> { return [...new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(token)))].map(n=>n.toString(16).padStart(2,'0')).join(''); }
function newToken() { return [...crypto.getRandomValues(new Uint8Array(32))].map(n=>n.toString(16).padStart(2,'0')).join(''); }
function failure(code: string, message: string, status = 400): never { throw Object.assign(new Error(message), { code, status }); }
function actorFor(session: CloudSession, game: CloudGame): Actor {
  const a={...session.actor}; if(a.teamId && !game.state.teams.some(t=>t.id===a.teamId && t.members.some(m=>m.id===a.id))) failure('AUTH_REQUIRED','Войдите в команду заново.',401);
  if(a.teamId)a.role=game.state.teams.find(t=>t.id===a.teamId)?.captainId===a.id?'captain':'spectator'; return a;
}
function addBackup(g: CloudGame, at: number) { const item={id:randomId(),at,state:structuredClone(g.state),scenario:structuredClone(g.scenario)};g.backups=[...g.backups.slice(-49),item];return{id:item.id,at}; }
function archive(g: CloudGame) {
  if(g.state.phase!=='results'||g.state.startedAt===null)return;
  const id=g.id+':'+g.state.startedAt;g.history=[...g.history.filter(h=>h.id!==id).slice(-49),{id,gameId:g.id,startedAt:g.state.startedAt,title:g.scenario.title,winnerIds:g.state.winnerIds,scores:g.state.teams.map(t=>({id:t.id,name:t.name,score:t.score})),achievements:g.state.achievements}];
}
function restore(g: CloudGame, state: GameState, scenario: Scenario, now: number, savedAt?: number) {
  addBackup(g,now); const s=structuredClone(state);restoreAnswerClock(s,now,savedAt);s.id=g.id;s.mode='live';s.revision=g.revision+1;s.settings.autopilot=false;
  s.teams.forEach(t=>{const current=g.state.teams.find(x=>x.id===t.id)!;t.members=structuredClone(current.members);t.captainId=current.captainId;t.ready=current.ready;});
  const target=['paused','technical-pause'].includes(s.phase)?s.resumePhase??'question-ready':s.phase;
  s.resumePhase=['playing','buzz-open'].includes(target)?'question-ready':target;s.phase='technical-pause';s.audioReady=false;s.audioStartedAt=null;s.audioEndedAt=null;s.audioCueId=randomId();
  s.deadline=s.resumePhase==='answering'?s.settings.answerSeconds*1000:s.resumePhase==='break'?s.settings.breakSeconds*1000:['countdown','final-countdown'].includes(s.resumePhase)?s.settings.countdownSeconds*1000:null;
  if(s.resumePhase==='question-ready')s.capturedTeamId=null;
  s.events=[...s.events.slice(-159),{id:randomId(),at:now,type:'restore',text:'Восстановлена копия игры. Проверьте звук и продолжите шоу.'}];g.state=s;g.scenario=structuredClone(scenario);g.undo=[];
}

export function createCloudHandler(db: CloudRepository, options: CloudOptions) {
  const now=options.now??Date.now; const fetcher=options.fetcher??fetch;const frontend=new URL(options.frontendURL);const joinCode=options.joinCode??'202727';
  const cache=new Map<number,{url:string;until:number}>();
  const available=(m:CloudMedia)=>!m.deleted_at&&(!('provider'in m.source)||options.enableDeezer===true);
  async function mediaProblem(g:CloudGame,media:CloudMedia[]) {
    const q=currentQuestion(g.state,g.scenario);if(!q||q.image&&!q.mediaId||q.kind==='quote'&&!q.mediaId)return null;
    const m=media.find(m=>m.id===q.mediaId&&available(m))?.record;
    if(!m||m.kind!=='audio'||!m.valid||m.duration===null)return 'Для этого задания нет проверенного аудио. Проверьте медиатеку.';
    if(q.start+Math.max(...q.durations)*q.playbackRate>m.duration+.05)return 'Фрагмент выходит за границы записи. Исправьте начало или длительность.';
    return null;
  }
  function project(g:CloudGame,session:CloudSession,presences:CloudPresence[],media:CloudMedia[]):GameView {
    const state=structuredClone(g.state);const active=presences.filter(p=>p.seen_at>now()-8000);const a=actorFor(session,g);
    for(const t of state.teams)for(const m of t.members)m.connected=active.some(p=>p.actor_id===m.id);
    const questions=g.scenario.rounds.flatMap(r=>r.questions).filter(q=>q.enabled);
    const ready=questions.filter(q=>q.image&&!q.mediaId||q.kind==='quote'&&!q.mediaId||media.some(m=>available(m)&&m.id===q.mediaId&&m.record.kind==='audio'&&m.record.valid&&m.record.duration!==null&&q.start+Math.max(...q.durations)*q.playbackRate<=m.record.duration+.05)).length;
    const view=viewFor(state,g.scenario,a,{online:true,tvConnected:active.some(p=>p.role==='tv'&&!p.preview),tvAudioReady:state.audioReady,hostCount:new Set(active.filter(p=>p.role==='host'||p.role==='admin').map(p=>p.actor_id)).size,captainCount:state.teams.filter(t=>t.members.some(m=>m.id===t.captainId&&m.connected)).length,serverTime:now(),serverUrl:options.frontendURL,missingMedia:questions.length-ready,readyQuestions:ready,totalQuestions:questions.length,...(staff(a)||a.role==='tv'?{joinCode}:{})});
    const q=currentQuestion(state,g.scenario);const m=media.find(m=>m.id===q?.mediaId&&available(m));
    if(view.question){view.question.mediaReady=!!q?.image&&!q.mediaId||q?.kind==='quote'&&!q.mediaId||!!m&&m.record.kind==='audio'&&m.record.valid&&m.record.duration!==null&&!!q&&q.start+Math.max(...q.durations)*q.playbackRate<=m.record.duration+.05;
      if(view.question.cue?.answerReveal&&m?.record.duration&&q)view.question.cue.duration=Math.max(.1,Math.min(view.question.cue.duration,(m.record.duration-q.start)/q.playbackRate));}
    return view;
  }
  async function commit(g:CloudGame,revision:number,session:CloudSession|undefined,extra:Partial<CommitOptions>={}) {
    if(g.state.phase==='results'&&g.state.startedAt!==null&&!g.detailsLoaded){const full=await db.load(true);if(full.revision!==revision)return{ok:false,code:'CONFLICT'};g.undo=full.undo;g.history=full.history;g.backups=full.backups;g.detailsLoaded=true;}
    g.scenario.settings=structuredClone(g.state.settings);archive(g);
    const result=await db.commit(revision,g,{actorId:session?.actor.id??'cloud-timer',tokenHash:session?.token_hash,...extra});
    if(result.code==='AUTH_REQUIRED')failure('AUTH_REQUIRED','Доступ отозван или срок ссылки закончился.',401);if(result.duplicate)Object.assign(g,await db.load());else if(result.ok)g.revision=g.state.revision;return result;
  }
  async function advance(session:CloudSession,presences:CloudPresence[],media:CloudMedia[]):Promise<CloudGame>{
    for(let i=0;i<8;i++){
      const g=await db.load();const revision=g.revision;const system:Actor={id:'cloud-timer',role:'admin',name:'Автоматический эфир'};
      const expired=g.tv_client!==null&&(g.tv_seen_at??0)<now()-8000;
      const releaseIdleLease=expired&&['intro','lobby','results','paused','technical-pause'].includes(g.state.phase);
      const active=!['intro','lobby','question-ready','results','paused','technical-pause'].includes(g.state.phase);
      if(active&&(expired||!presences.some(p=>p.role==='tv'&&!p.preview&&p.seen_at>now()-8000))){g.state=applyCommand(g.state,{type:'scene',phase:'technical-pause'},system,g.scenario,now());g.state.events.at(-1)!.text='Телевизор потерял связь. Откройте эфир и продолжите шоу.';}
      else g.state=applyCommand(g.state,{type:'tick'},system,g.scenario,now());
      if(g.state.revision===revision&&!releaseIdleLease)return g;
      if(g.state.phase==='playing'){const problem=await mediaProblem(g,media);if(problem){g.state=applyCommand(g.state,{type:'scene',phase:'technical-pause'},system,g.scenario,now());g.state.revision=revision+1;g.state.events.at(-1)!.text=problem;}}
      const r=await commit(g,revision,session,{clearTV:expired,clearTVClient:g.tv_client??undefined});if(r.ok)return g;
    }
    failure('CONFLICT','Несколько устройств обновили игру. Обновите экран.',409);
  }
  return async function handler(req:Request):Promise<Response>{
    const origin=req.headers.get('Origin');const allowed=!origin||origin===frontend.origin||(options.allowedOrigins??[]).includes(origin)||/^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);
    const headers:Record<string,string>={'Access-Control-Allow-Origin':origin&&allowed?origin:frontend.origin,'Access-Control-Allow-Headers':'authorization,content-type,apikey,x-show-client,x-show-preview,range,if-none-match','Access-Control-Allow-Methods':'GET,POST,PUT,PATCH,DELETE,OPTIONS','Access-Control-Expose-Headers':'content-length,content-range,accept-ranges,etag','Vary':'Origin','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'};
    const json=(body:unknown,status=200)=>Response.json(body,{status,headers});
    try{
      if(!allowed)failure('FORBIDDEN','Этот адрес сайта не разрешён.',403);if(req.method==='OPTIONS')return new Response(null,{status:204,headers});
      const url=new URL(req.url);const offset=url.pathname.lastIndexOf('/api/');const path=offset<0?url.pathname:url.pathname.slice(offset);const method=req.method;
      const clientId=req.headers.get('X-Show-Client')||'';const preview=req.headers.get('X-Show-Preview')==='1';
      const readBody=async()=>{if(Number(req.headers.get('Content-Length')||0)>2*1024*1024)failure('TOO_LARGE','JSON-файл больше 2 МБ.',413);const text=await req.text();if(text.length>2*1024*1024)failure('TOO_LARGE','JSON-файл больше 2 МБ.',413);try{return JSON.parse(text);}catch{failure('INVALID_INPUT','Не удалось прочитать данные JSON.');}};
      if(path==='/api/lobby'&&method==='GET'){const g=await db.load();return json({title:g.scenario.title,teams:g.state.teams.map(t=>({id:t.id,name:t.name,color:t.color,emblem:t.emblem,ready:t.ready,captainId:t.captainId,memberCount:t.members.length}))});}
      if(path==='/api/health'&&method==='GET')return json({online:true,serverTime:now(),serverUrl:options.frontendURL});
      if(path==='/api/open-admin'&&method==='POST'){
        if(options.openAdmin!==true)failure('FORBIDDEN','Вход без пароля не включён для этой игры.',403);
        if(!/^[a-zA-Z0-9_-]{8,100}$/.test(clientId))failure('INVALID_CLIENT','Не удалось определить устройство. Обновите страницу.');
        if(!await db.rate('open-admin:'+clientId,60,60000))failure('RATE_LIMIT','Слишком много входов. Подождите минуту.',429);
        const data=await readBody();if(typeof data?.code!=='string'||data.code!==joinCode)failure('INVALID_CODE','Проверьте ссылку входа в игру.',403);
        const value=newToken();const actor:Actor={id:randomId(),role:'admin',name:'Организатор'};const expiresAt=now()+30*86400000;
        await db.putSession({token_hash:await tokenHash(value),actor,game_id:'live',expires_at:expiresAt});
        return json({token:value,actor,gameId:'live',expiresAt} satisfies AuthSession);
      }
      if(path==='/api/login'&&method==='POST'){
        if(!await db.rate('login:'+(req.headers.get('x-forwarded-for')||clientId||'unknown'),30,60000))failure('RATE_LIMIT','Слишком много попыток. Подождите минуту.',429);
        const data=loginSchema.parse(await readBody());const value=data.password.trim();const s=value.length>=24?await db.session(await tokenHash(value)):null;
        if(data.mode!=='live'||!s||s.revoked||s.expires_at<=now()||s.game_id!=='live'||s.actor.role!==data.role)failure('AUTH_REQUIRED','Проверьте роль и личный код из ссылки доступа.',401);
        return json({token:value,actor:s.actor,gameId:'live',expiresAt:s.expires_at} satisfies AuthSession);
      }
      if(path==='/api/join'&&method==='POST'){
        if(!await db.rate('join:'+(req.headers.get('x-forwarded-for')||clientId||'unknown'),30,60000))failure('RATE_LIMIT','Слишком много подключений. Подождите минуту.',429);
        const data=joinSchema.parse(await readBody());if(data.mode!=='live'||data.code!==joinCode)failure('INVALID_CODE','Проверьте код игры на телевизоре.',403);
        const token=newToken();const hash=await tokenHash(token);const expires=now()+30*86400000;
        for(let i=0;i<8;i++){const g=await db.load();const t=g.state.teams.find(t=>t.id===data.teamId);if(!t||t.members.length>=30)failure('TEAM_FULL','Команда недоступна или уже заполнена.');
          const actor:Actor={id:randomId(),role:data.captain&&!t.captainId?'captain':'spectator',teamId:t.id,name:data.name};t.members.push({id:actor.id,name:actor.name,role:actor.role as 'captain'|'spectator',connected:true});if(actor.role==='captain')t.captainId=actor.id;g.state.revision++;
          const session:CloudSession={token_hash:hash,actor,game_id:'live',expires_at:expires};const r=await commit(g,g.revision,undefined,{actorId:actor.id,newSession:session});if(r.ok)return json({token,actor,gameId:'live',expiresAt:expires} satisfies AuthSession);}
        failure('CONFLICT','Команда изменилась во время подключения. Попробуйте ещё раз.',409);
      }
      const token=req.headers.get('Authorization')?.replace(/^Bearer\s+/i,'')||(path.startsWith('/api/media/')?url.searchParams.get('token'):'')||'';
      if(token.length<24||token.length>200)failure('AUTH_REQUIRED','Откройте свою ссылку доступа к игре.',401);
      const hash=await tokenHash(token);const session=await db.session(hash);if(!session||session.revoked||session.expires_at<=now()||session.game_id!=='live')failure('AUTH_REQUIRED','Срок ссылки закончился или доступ отозван.',401);
      if(!/^[a-zA-Z0-9_-]{8,100}$/.test(clientId)&&!path.startsWith('/api/media/'))failure('INVALID_CLIENT','Не удалось определить устройство. Обновите страницу.');
      if(path==='/api/session'&&method==='GET'){const game=await db.load();return json({actor:actorFor(session,game),gameId:'live',expiresAt:session.expires_at});}
      if(path==='/api/tour/scenario'&&method==='GET'){if(!staff(session.actor))failure('FORBIDDEN','Сценарий доступен только организатору и ведущим.',403);return json((await db.load()).scenario);}
      if(path.startsWith('/api/media/')&&method==='GET'){
        const actor=session.actor;const media=await db.media();
        const item=media.find(m=>m.id===decodeURIComponent(path.split('/').at(-1)!)&&!m.deleted_at);if(!item)failure('NOT_FOUND','Файл не найден.',404);if(item.record.kind==='audio'&&!staff(actor)&&actor.role!=='tv')failure('FORBIDDEN','Аудио доступно телевизору и ведущим.',403);
        let target:string;if('storagePath'in item.source)target=await db.signedURL(item.source.storagePath);else{if(options.enableDeezer!==true)failure('REQUIRES_APPROVED_PROVIDER','Этот источник требует одобренного подключения. Загрузите собственную запись.',409);const id=item.source.trackId;if(!Number.isSafeInteger(id)||id<=0)failure('INVALID_MEDIA','Неверный источник аудио.');let cached=cache.get(id);if(!cached||cached.until<now()){const response=await fetcher('https://api.deezer.com/track/'+id,{signal:AbortSignal.timeout(10000)});if(!response.ok)failure('MEDIA_UNAVAILABLE','Источник музыки временно недоступен. Повторите попытку.',502);const data=await response.json();const parsed=new URL(data.preview||'https://invalid.local');if(parsed.protocol!=='https:'||!parsed.hostname.endsWith('.dzcdn.net'))failure('MEDIA_UNAVAILABLE','У записи нет доступного фрагмента.',502);cached={url:parsed.href,until:now()+240000};cache.set(id,cached);}target=cached.url;}
        const upstream=await fetcher(target,{headers:req.headers.has('Range')?{Range:req.headers.get('Range')!}:{},signal:AbortSignal.timeout(15000)});if(!upstream.ok&&upstream.status!==416)failure('MEDIA_UNAVAILABLE','Не удалось получить аудиофайл. Проверьте источник.',502);
        const out=new Headers(headers);for(const key of ['content-type','content-length','content-range','accept-ranges']){const value=upstream.headers.get(key);if(value)out.set(key,value);}out.set('Content-Type',item.record.mime);return new Response(upstream.body,{status:upstream.status,headers:out});
      }
      if(path==='/api/events'&&method==='GET'){
        if(!options.subscribe)failure('EVENTS_UNAVAILABLE','Мгновенные обновления недоступны. Игра продолжит обновляться автоматически.',501);
        if(!await db.rate('events:'+session.actor.id,30,60000))failure('RATE_LIMIT','Слишком много переподключений. Подождите минуту.',429);
        let pending:RevisionSignal|undefined;
        let deliver:(event:RevisionSignal)=>void=event=>{pending=event;};
        const unsubscribe=await options.subscribe(event=>deliver(event));
        let initial:CloudGame;
        try{initial=await db.load();}catch(error){unsubscribe();throw error;}
        let finish=()=>{};
        const encoder=new TextEncoder();
        const stream=new ReadableStream<Uint8Array>({
          start(controller){
            let closed=false;let heartbeat:ReturnType<typeof setInterval>|undefined;
            finish=()=>{if(closed)return;closed=true;clearInterval(heartbeat);unsubscribe();req.signal.removeEventListener('abort',finish);try{controller.close();}catch{}};
            const write=(text:string)=>{if(closed)return;if((controller.desiredSize??0)<-4){finish();return;}try{controller.enqueue(encoder.encode(text));}catch{finish();}};
            deliver=event=>{'reconnect'in event?finish():write('event: state\ndata: '+JSON.stringify({revision:event.revision})+'\n\n');};
            req.signal.addEventListener('abort',finish,{once:true});
            if(req.signal.aborted){finish();return;}
            if(pending&&'reconnect'in pending){finish();return;}
            const initialRevision=pending&&'revision'in pending?Math.max(initial.revision,pending.revision):initial.revision;
            write('retry: 500\n\nevent: state\ndata: '+JSON.stringify({revision:initialRevision})+'\n\n');
            heartbeat=setInterval(()=>{void(async()=>{try{const current=await db.session(hash);if(!current||current.revoked||current.game_id!=='live'||current.expires_at<=now()){finish();return;}write(': heartbeat\n\n');}catch{finish();}})();},15000);
          },
          cancel(){finish();},
        });
        return new Response(stream,{headers:{...headers,'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'}});
      }
      if(path==='/api/disconnect'&&method==='POST'){
        await db.disconnect(clientId,session.actor.id);
        for(let i=0;i<8;i++){const game=await db.load();if(game.tv_client!==clientId||game.tv_actor!==session.actor.id)return json({ok:true});const revision=game.revision;
          if(!['intro','lobby','question-ready','results','paused','technical-pause'].includes(game.state.phase)){game.state=applyCommand(game.state,{type:'scene',phase:'technical-pause'},{id:'cloud-timer',role:'admin',name:'Автоматический эфир'},game.scenario,now());game.state.events.at(-1)!.text='Телевизор отключился. Откройте эфир и продолжите шоу.';}
          else{game.state.revision++;game.state.audioReady=false;if(game.state.phase==='question-ready')game.state.deadline=null;}
          if((await commit(game,revision,session,{clearTV:true,clearTVClient:clientId})).ok)return json({ok:true});
        }failure('CONFLICT','Не удалось обновить подключение. Повторите попытку.',409);
      }
      if(clientId)await db.touch(clientId,session.actor,preview);
      const mediaDetails=session.actor.role==='admin'&&((path==='/api/admin/media'||path==='/api/admin/media-trash')&&method==='GET'||path.startsWith('/api/admin/media/')&&['PATCH','DELETE','POST'].includes(method));
      const [presence,media]=await Promise.all([db.presence(),db.media(mediaDetails)]);let g=await advance(session,presence,media);let actor=actorFor(session,g);
      const view=()=>project(g,session,presence,media);const admin=()=>{if(actor.role!=='admin')failure('FORBIDDEN','Требуется доступ организатора.',403);};
      if(path==='/api/view'&&method==='GET'){
        const active=presence.filter(p=>p.seen_at>now()-8000).map(p=>[p.client_id,p.actor_id,p.role,p.preview]).sort((a,b)=>String(a[0]).localeCompare(String(b[0])));
        const signature=JSON.stringify([g.revision,active,media.map(m=>[m.id,m.record.valid,m.record.duration,m.record.kind,m.deleted_at??null])]);
        headers.ETag=`"${g.revision}-${(await tokenHash(signature)).slice(0,20)}"`;
        if(req.headers.get('If-None-Match')===headers.ETag)return new Response(null,{status:304,headers});return json(view());
      }
      if(path==='/api/tv-session'&&method==='POST'){if(!staff(actor))failure('FORBIDDEN','Телевизор открывает ведущий.',403);const value=newToken();const a:Actor={id:randomId(),role:'tv',name:'Эфирный экран'};const expires=now()+30*86400000;await db.putSession({token_hash:await tokenHash(value),actor:a,game_id:'live',expires_at:expires});return json({token:value,actor:a,gameId:'live',expiresAt:expires});}
      if(path==='/api/command'&&method==='POST'){
        const packet=commandSchema.parse(await readBody()) as CommandEnvelope;const command=packet.command;
        if(!await db.rate('command:'+actor.id,staff(actor)||actor.role==='tv'?60:20,1000))failure('RATE_LIMIT','Слишком много действий. Подождите секунду.',429);
        if(command.type==='tick')failure('FORBIDDEN','Таймером управляет сервер.',403);
        if(command.type==='audioClaim'){
          if(actor.role!=='tv'||preview)failure('FORBIDDEN','Звук запускает только эфирный телевизор.',403);if(!command.cueId)failure('STALE_CUE','Нет текущего звукового сигнала.');
          const result=await db.claim(clientId,actor.id,command.cueId,hash);return json({...result,...(!result.ok?{error:result.code==='TV_BUSY'?'Звук уже воспроизводит другой телевизор.':'Эфирный сигнал изменился. Обновите телевизор.'}:{}),view:view()});
        }
        for(let i=0;i<8;i++){
          const needsDetails=undoable.has(command.type)||command.type==='undo'||command.type==='reset';
          if(i||needsDetails&&!g.detailsLoaded)g=await db.load(needsDetails);actor=actorFor(session,g);
          if(await db.command(actor.id,packet.id))return json({ok:true,duplicate:true,view:view()});
          if((command.type==='buzz'||command.type==='answer')&&(!command.cueId||command.cueId!==g.state.audioCueId))return json({ok:false,code:'STALE_CUE',error:'Это действие относится к другому вопросу. Экран обновлён.',view:view()});
          const sameAnswer=command.type==='answer'&&g.state.phase==='answering'&&command.teamId===g.state.capturedTeamId&&command.cueId===g.state.audioCueId;
          if(command.type==='answer'&&!sameAnswer)return json({ok:false,code:'STALE_ANSWER',error:'Право ответа уже изменилось. Проверьте текущую команду.',view:view()});
          if(packet.expectedRevision!==undefined&&packet.expectedRevision!==g.revision&&!noRevision.has(command.type)&&!sameAnswer)return json({ok:false,code:'CONFLICT',error:'Игра уже изменилась. Экран обновлён, повторите действие.',view:view()});
          if(command.type==='audioReady'||command.type==='audioEnded'){
            if(actor.role!=='tv'||preview)failure('FORBIDDEN','Подтверждать звук может только эфирный телевизор.',403);
            if(!command.cueId||command.cueId!==g.state.audioCueId)return json({ok:false,code:'STALE_CUE',error:'Подтверждение относится к другому фрагменту.',view:view()});
            if(g.tv_client!==clientId||g.tv_actor!==actor.id||(g.tv_seen_at??0)<now()-8000)return json({ok:false,code:'TV_BUSY',error:'Сначала получите право на эфирный звук.',view:view()});
          }
          if(command.type==='play'){const problem=await mediaProblem(g,media);if(problem)return json({ok:false,code:'MEDIA_MISSING',error:problem,view:view()});}
          if(command.type==='setTeam'&&command.avatarId&&!media.some(m=>!m.deleted_at&&m.id===command.avatarId&&m.record.kind==='image'))failure('INVALID_AVATAR','Выберите загруженное изображение команды.');
          const before=structuredClone(g.state);const revision=g.revision;
          if(command.type==='undo'){
            if(!staff(actor))failure('FORBIDDEN','Отмена доступна ведущему.',403);const entry=g.undo.pop();if(!entry)failure('NO_UNDO','Нет действий для отмены.');const previous=entry.state;previous.revision=revision+1;
            previous.teams.forEach(t=>{const current=before.teams.find(x=>x.id===t.id)!;t.members=structuredClone(current.members);if(entry.commandType!=='assignCaptain')t.captainId=current.captainId;t.members.forEach(m=>{m.role=m.id===t.captainId?'captain':'spectator';});});
            if(previous.phase==='playing'){previous.phase='question-ready';previous.audioReady=false;previous.audioStartedAt=null;previous.audioEndedAt=null;previous.audioCueId=randomId();previous.deadline=null;}
            else if(previous.phase==='answering')previous.deadline=now()+previous.settings.answerSeconds*1000;
            previous.events=[...previous.events.slice(-159),{id:randomId(),at:now(),type:'undo',text:'Ведущий отменил последнее действие.'}];g.state=previous;
          }else{if(command.type==='reset')addBackup(g,now());g.state=applyCommand(before,command,actor,g.scenario,now());if(command.type==='reset')g.undo=[];else if(undoable.has(command.type)&&g.state.revision!==revision)g.undo=[...g.undo.slice(-99),{state:before,commandType:command.type}];}
          const r=await commit(g,revision,session,{eventId:packet.id,clearTV:command.type==='reset',clearPlayers:command.type==='reset'&&command.clearPlayers,result:{ok:true,actor:{id:actor.id,role:actor.role,name:actor.name},command,event:g.state.events.at(-1)}});if(r.ok)return json({ok:true,...(r.duplicate?{duplicate:true}:{}),view:view()});
        }
        return json({ok:false,code:'CONFLICT',error:'Игра обновляется на другом устройстве. Повторите действие.',view:view()});
      }
      if(path==='/api/avatar'&&method==='POST'){
        if(!staff(actor)&&actor.role!=='captain')failure('FORBIDDEN','Аватар меняет капитан команды.',403);
        if(!await db.rate('avatar:'+actor.id,staff(actor)?30:6,60000))failure('RATE_LIMIT','Слишком много загрузок. Подождите минуту.',429);
        if(Number(req.headers.get('Content-Length')||0)>9*1024*1024)failure('TOO_LARGE','Аватар должен быть меньше 8 МБ.',413);
        const form=await req.formData();const file=form.get('file');if(!(file instanceof File)||!file.size||file.size>8*1024*1024)failure('INVALID_FILE','Выберите непустое изображение размером до 8 МБ.');
        const format=sniff(new Uint8Array(await file.slice(0,16).arrayBuffer()));if(format?.kind!=='image')failure('INVALID_FILE','Для аватара нужен PNG, JPEG или WebP.');
        if(media.length>=200||media.reduce((n,m)=>n+m.record.bytes,0)+file.size>500*1024*1024)failure('MEDIA_LIMIT','В библиотеке уже 200 файлов или 500 МБ. Сохраните копию и проверьте медиатеку.');
        const id=randomId();const record:MediaRecord={id,name:file.name.split(/[\\/]/).at(-1)!.slice(0,160)||'Аватар',...format,bytes:file.size,duration:null,peaks:[],valid:true,createdAt:now()};await db.upload('live/'+id,file);await db.putMedia({game_id:'live',id,record,source:{storagePath:'live/'+id}});return json(record);
      }
      if(path.startsWith('/api/admin')){
        admin();
        if(method==='GET'&&['/api/admin/history','/api/admin/backups','/api/admin/snapshot'].includes(path)&&!g.detailsLoaded)g=await db.load(true);
        if((path==='/api/admin/scenario'||path==='/api/admin/export')&&method==='GET')return json(g.scenario);
        if(path==='/api/admin/media'&&method==='GET')return json(media.filter(m=>!m.deleted_at).map(m=>m.record));
        if(path==='/api/admin/media-trash'&&method==='GET')return json(media.filter(m=>m.deleted_at).map(m=>({...m.record,deletedAt:m.deleted_at})));
        if(path==='/api/admin/history'&&method==='GET')return json(g.history);
        if(path==='/api/admin/audit'&&method==='GET')return json(await db.audit());
        if(path==='/api/admin/backups'&&method==='GET')return json(g.backups.map(({id,at})=>({id,at})));
        if(path==='/api/admin/snapshot'&&method==='GET')return json({schemaVersion:1,exportedAt:now(),state:g.state,scenario:g.scenario});
        if(path.startsWith('/api/admin/media/')&&method==='PATCH'){const id=decodeURIComponent(path.split('/').at(-1)!);const item=media.find(m=>m.id===id&&!m.deleted_at);if(!item)failure('NOT_FOUND','Файл не найден.',404);item.record={...item.record,...metadataSchema.parse(await readBody())};await db.putMedia(item);return json(item.record);}
        if(path.startsWith('/api/admin/media/')&&method==='DELETE'){const id=decodeURIComponent(path.split('/').at(-1)!);const item=media.find(m=>m.id===id&&!m.deleted_at);if(!item)return new Response(null,{status:204,headers});if(currentQuestion(g.state,g.scenario)?.mediaId===id&&!['intro','lobby','paused','technical-pause','results'].includes(g.state.phase))failure('MEDIA_IN_USE','Сначала поставьте шоу на паузу: файл используется в эфире.',409);item.deleted_at=now();await db.putMedia(item);return new Response(null,{status:204,headers});}
        if(/^\/api\/admin\/media\/[^/]+\/restore$/.test(path)&&method==='POST'){const id=decodeURIComponent(path.split('/').at(-2)!);const item=media.find(m=>m.id===id);if(!item)failure('NOT_FOUND','Файл не найден.',404);item.deleted_at=null;await db.putMedia(item);return json(item.record);}
        if(path==='/api/admin/media'&&method==='POST'){
          if(Number(req.headers.get('Content-Length')||0)>25*1024*1024)failure('TOO_LARGE','Облачный файл должен быть меньше 24 МБ.',413);
          if(!await db.rate('upload:'+actor.id,30,60000))failure('RATE_LIMIT','Слишком много загрузок. Подождите минуту.',429);const form=await req.formData();const file=form.get('file');if(!(file instanceof File)||!file.size||file.size>24*1024*1024)failure('INVALID_FILE','Выберите файл размером до 24 МБ.');
          const kind=sniff(new Uint8Array(await file.slice(0,16).arrayBuffer()));if(!kind)failure('INVALID_FILE','Выберите поддерживаемое аудио или растровое изображение.');const id=randomId();const record:MediaRecord={id,name:file.name.replace(/\\/g,'/').split('/').at(-1)!.replace(/[\x00-\x1f]/g,'').slice(0,160)||'Без названия',...kind,bytes:file.size,duration:null,peaks:[],createdAt:now(),valid:kind.kind==='image'};
          if(media.length>=200||media.reduce((n,m)=>n+m.record.bytes,0)+file.size>500*1024*1024)failure('MEDIA_LIMIT','В библиотеке уже 200 файлов или 500 МБ. Сохраните копию и проверьте медиатеку.');
          await db.upload('live/'+id,file);await db.putMedia({game_id:'live',id,record,source:{storagePath:'live/'+id}});return json(record);
        }
        const mutations=['/api/admin/scenario','/api/admin/import','/api/admin/backup','/api/admin/restore','/api/admin/snapshot','/api/admin/revoke'];
        if(mutations.includes(path)&&['POST','PUT'].includes(method)){
          const body=await readBody();let output:unknown;
          for(let i=0;i<8;i++){if(i||!g.detailsLoaded)g=await db.load(true);const revision=g.revision;let revokeActor:string|undefined;
            if(body.expectedRevision!==undefined&&body.expectedRevision!==revision)failure('CONFLICT','Данные изменились на другом устройстве. Обновите экран.',409);
            if(path==='/api/admin/scenario'||path==='/api/admin/import'){if(!editable(g.state))failure('PAUSED','Перед изменением сценария поставьте игру на паузу.');const pack=scenarioSchema.parse(body.scenario??body)as Scenario;addBackup(g,now());g.scenario=pack;g.state.settings=structuredClone(pack.settings);g.state.roundIndex=Math.min(g.state.roundIndex,pack.rounds.length-1);g.state.questionIndex=Math.min(g.state.questionIndex,pack.rounds[g.state.roundIndex].questions.filter(q=>q.enabled).length-1);if(g.state.tieBreakerIndex!==null&&!pack.tieBreakers[g.state.tieBreakerIndex])g.state.tieBreakerIndex=null;g.state.audioReady=false;g.state.audioCueId=randomId();if(['paused','technical-pause'].includes(g.state.phase)){g.state.resumePhase='question-ready';g.state.capturedTeamId=null;g.state.deadline=null;}g.undo=[];g.state.revision++;output=pack;}
            else if(path==='/api/admin/backup'){output=addBackup(g,now());g.state.revision++;}
            else if(path==='/api/admin/restore'){const b=g.backups.find(b=>b.id===body.id);if(!b)failure('NOT_FOUND','Копия не найдена.',404);restore(g,b.state,b.scenario,now(),b.at);}
            else if(path==='/api/admin/snapshot'){const parsed=validateSnapshot(body.snapshot??body);restore(g,parsed.state,parsed.scenario,now(),parsed.exportedAt);}
            else{revokeActor=String(body.memberId||'');if(!g.state.teams.some(t=>t.members.some(m=>m.id===revokeActor)))failure('NOT_FOUND','Участник не найден.',404);for(const t of g.state.teams){t.members=t.members.filter(m=>m.id!==revokeActor);if(t.captainId===revokeActor){t.captainId=null;t.ready=false;}}g.state.revision++;output={ok:true};}
            const r=await commit(g,revision,session,{eventId:randomId(),revokeActor,clearTV:path==='/api/admin/restore'||path==='/api/admin/snapshot',result:{ok:true,actor,command:{type:path.split('/').at(-1)},event:{at:now(),text:'Организатор обновил данные игры'}}});if(r.ok)return json(output??view());
          }
          failure('CONFLICT','Игра обновляется на другом устройстве. Повторите действие.',409);
        }
      }
      failure('NOT_IMPLEMENTED','Это действие недоступно в облачной версии.',501);
    }catch(error){const e=error as Error&{status?:number;code?:string};const message=e instanceof Error&&/[А-Яа-яЁё]/.test(e.message)?e.message.slice(0,500):'Не удалось обработать запрос. Проверьте данные и соединение.';return json({ok:false,error:message,code:e.code??'INVALID_INPUT'},e.status??400);}
  };
}

function sniff(data:Uint8Array):{kind:'audio'|'image';mime:string}|null{
  const text=(a:number,b:number)=>new TextDecoder().decode(data.subarray(a,b));
  if(text(0,3)==='ID3'||data[0]===255&&(data[1]&224)===224)return{kind:'audio',mime:'audio/mpeg'};
  if(text(0,4)==='RIFF'&&text(8,12)==='WAVE')return{kind:'audio',mime:'audio/wav'};
  if(text(0,4)==='OggS')return{kind:'audio',mime:'audio/ogg'};if(text(0,4)==='fLaC')return{kind:'audio',mime:'audio/flac'};if(text(4,8)==='ftyp')return{kind:'audio',mime:'audio/mp4'};
  if([137,80,78,71,13,10,26,10].every((n,i)=>data[i]===n))return{kind:'image',mime:'image/png'};if(data[0]===255&&data[1]===216&&data[2]===255)return{kind:'image',mime:'image/jpeg'};if(text(0,4)==='RIFF'&&text(8,12)==='WEBP')return{kind:'image',mime:'image/webp'};return null;
}
