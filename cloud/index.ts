import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import { createCloudHandler } from './handler.ts';
import type { CloudGame, CloudRepository, CloudSession, CloudMedia, CloudPresence } from './handler.ts';

const url=Deno.env.get('SUPABASE_URL')!;
const key=JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS')||'{}')['default']||Deno.env.get('SUPABASE_SECRET_KEY')||Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
if(!url||!key)throw new Error('Backend secret configuration is missing.');
// The caller's opaque token is deliberately never attached to this admin client.
const client=createClient(url,key,{auth:{persistSession:false,autoRefreshToken:false}});
function value<T>(result:{data:unknown;error:unknown}):T{if(result.error)throw new Error('Database operation failed.');return result.data as T;}
const repository:CloudRepository={
  load:async(details=false)=>({...value<CloudGame>(await client.from('nyb_games').select(details?'*':'id,state,scenario,revision,tv_client,tv_actor,tv_seen_at').eq('id','live').single()),...(!details?{undo:[],history:[],backups:[]}:{}),detailsLoaded:details}),
  session:async hash=>value<CloudSession|null>(await client.from('nyb_sessions').select('*').eq('token_hash',hash).maybeSingle()),
  putSession:async session=>{value(await client.from('nyb_sessions').insert(session));},
  touch:async(clientId,actor,preview)=>{value(await client.rpc('nyb_touch',{p_game_id:'live',p_client_id:clientId,p_actor_id:actor.id,p_role:actor.role,p_preview:preview}));},
  disconnect:async(clientId,actorId)=>{value(await client.from('nyb_presence').delete().eq('game_id','live').eq('client_id',clientId).eq('actor_id',actorId));},
  presence:async()=>value<CloudPresence[]>(await client.from('nyb_presence').select('*').eq('game_id','live')),
  media:async(details=false)=>{const items=value<CloudMedia[]>(await client.from('nyb_media').select('*').eq('game_id','live'));return details?items:items.map(item=>({...item,record:{...item.record,peaks:[]}}));},
  putMedia:async media=>{value(await client.from('nyb_media').upsert(media,{onConflict:'game_id,id'}));},
  audit:async()=>value<{actor_id:string;event_id:string;result:Record<string,unknown>;at:number}[]>(await client.from('nyb_commands').select('actor_id,event_id,result,at').eq('game_id','live').order('at',{ascending:false}).limit(2000)).map(row=>({actorId:row.actor_id,eventId:row.event_id,at:row.at,...row.result})),
  command:async(actorId,eventId)=>!!value(await client.from('nyb_commands').select('event_id').eq('game_id','live').eq('actor_id',actorId).eq('event_id',eventId).maybeSingle()),
  rate:async(id,limit,window)=>value<boolean>(await client.rpc('nyb_rate',{p_id:id,p_limit:limit,p_window:window})),
  commit:async(revision,game,options)=>value(await client.rpc('nyb_commit',{p_game_id:'live',p_expected_revision:revision,p_state:game.state,p_scenario:game.scenario,p_undo:game.detailsLoaded?game.undo:null,p_history:game.detailsLoaded?game.history:null,p_backups:game.detailsLoaded?game.backups:null,p_actor_id:options.actorId,p_event_id:options.eventId??null,p_result:options.result??null,p_token_hash:options.tokenHash??null,p_new_session:options.newSession??null,p_revoke_actor:options.revokeActor??null,p_clear_tv:options.clearTV??false,p_clear_tv_client:options.clearTVClient??null})),
  claim:async(clientId,actorId,cueId,tokenHash)=>value(await client.rpc('nyb_claim_tv',{p_game_id:'live',p_client_id:clientId,p_actor_id:actorId,p_cue_id:cueId,p_token_hash:tokenHash})),
  upload:async(path,blob)=>{const response=await client.storage.from('nyb-media').upload(path,blob,{contentType:blob.type||'application/octet-stream',upsert:false});if(response.error)throw new Error('Не удалось сохранить файл в облаке. Проверьте размер и свободное место.');},
  signedURL:async path=>{const response=await client.storage.from('nyb-media').createSignedUrl(path,60);if(response.error||!response.data?.signedUrl)throw new Error('Файл недоступен. Проверьте медиатеку.');return response.data.signedUrl;},
};
export default { fetch:createCloudHandler(repository,{
  frontendURL:Deno.env.get('NYB_FRONTEND_URL')||'https://valorin777.github.io/new-year-battle-2027/',
  joinCode:Deno.env.get('NYB_JOIN_CODE')||'202727',
  allowedOrigins:(Deno.env.get('NYB_ALLOWED_ORIGINS')||'').split(',').map(s=>s.trim()).filter(Boolean),
  enableDeezer:Deno.env.get('NYB_ENABLE_DEEZER')==='true',
}) };
