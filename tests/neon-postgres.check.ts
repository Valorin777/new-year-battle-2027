// Optional real SQL check: install @electric-sql/pglite@0.6.2 in an isolated
// directory and point NYB_PGLITE_MODULE to its dist/index.js. No network DB.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';
import { createGame } from '../engine/index';
import { rehearsalScenario } from '../engine/rehearsal-content';
import { createPostgresRepository } from '../server/neon-repository';

interface Pg { query(text:string,values?:unknown[]):Promise<{rows:Record<string,unknown>[]}>;exec(text:string):Promise<unknown>;close():Promise<void> }
const modulePath=process.env.NYB_PGLITE_MODULE;if(!modulePath)throw new Error('Set NYB_PGLITE_MODULE to the optional PGlite 0.6.2 module.');
const {PGlite}=await import(pathToFileURL(resolve(modulePath)).href)as{PGlite:{create():Promise<Pg>}};const pg=await PGlite.create();
let checks=0;const check=(condition:unknown,message:string)=>{checks++;assert(condition,message);};
try{
  await pg.exec(await readFile(new URL('../cloud/neon-schema.sql',import.meta.url),'utf8'));
  const scenario=structuredClone(rehearsalScenario);const state=createGame(scenario,'live','live');state.phase='question-ready';state.audioCueId='postgres-cue';
  const undo=[{state:structuredClone(state),commandType:'adjustScore'}];
  await pg.query('insert into public.nyb_games(id,state,scenario,revision,undo,history,backups) values($1,$2::jsonb,$3::jsonb,0,$4::jsonb,$5::jsonb,$6::jsonb)',['live',JSON.stringify(state),JSON.stringify(scenario),JSON.stringify(undo),JSON.stringify([{id:'older-result'}]),JSON.stringify([{id:'older-backup',at:10,state,scenario}])]);
  const repo=createPostgresRepository(async(text,values)=>{try{return(await pg.query(text,values)).rows;}catch(error){console.error('Postgres check:',error instanceof Error?error.message:'SQL failed');throw error;}},{upload:async()=>{},signedURL:async()=>''});
  await repo.putSession({token_hash:'original-admin-test-hash',actor:{id:'original-admin',role:'admin',name:'Оригинальная проверка'},game_id:'live',expires_at:Date.now()+3600000});
  await repo.putSession({token_hash:'original-tv-test-hash',actor:{id:'original-tv',role:'tv',name:'Оригинальный ТВ'},game_id:'live',expires_at:Date.now()+3600000});
  let g=await repo.load();g.state.revision=1;g.state.teams[0].score=7;
  check((await repo.commit(0,g,{actorId:'original-admin',eventId:'accepted-once',tokenHash:'original-admin-test-hash',result:{ok:true}})).ok,'CAS did not commit');
  check((await repo.commit(0,g,{actorId:'original-admin',eventId:'accepted-once',tokenHash:'original-admin-test-hash'})).duplicate,'Retry was not deduplicated');
  g=await repo.load(true);check(g.state.teams[0].score===7,'Retry changed the score');check(g.undo.length===1&&g.history[0].id==='older-result'&&g.backups[0].id==='older-backup','Thin CAS overwrote stored details');
  const a=await repo.load();const b=await repo.load();a.state.revision=2;b.state.revision=2;a.state.teams[0].score=10;b.state.teams[0].score=20;
  const race=await Promise.all([repo.commit(1,a,{actorId:'original-admin',eventId:'race-a',tokenHash:'original-admin-test-hash'}),repo.commit(1,b,{actorId:'original-admin',eventId:'race-b',tokenHash:'original-admin-test-hash'})]);
  check(race.filter(r=>r.ok).length===1&&race.some(r=>r.code==='CONFLICT'),'Competing revisions both committed');
  const revision=(await repo.load()).revision;check((await repo.claim('tv-client-first','original-tv','postgres-cue','original-tv-test-hash')).ok,'TV claim failed');
  check((await repo.load()).revision===revision,'TV lease changed the game revision');check((await repo.claim('tv-client-second','original-tv','postgres-cue','original-tv-test-hash')).code==='TV_BUSY','Second TV acquired active audio');
  await pg.query('update public.nyb_games set tv_seen_at=$1 where id=$2',[Date.now()-10000,'live']);
  check((await repo.claim('tv-client-second','original-tv','postgres-cue','original-tv-test-hash')).ok,'Expired TV lease was not transferable');
  check(await repo.rate('original-check-rate',2,10000),'First rate-limited command failed');check(await repo.rate('original-check-rate',2,10000),'Second rate-limited command failed');check(!await repo.rate('original-check-rate',2,10000),'Rate limit did not apply');
  g=await repo.load();g.state.revision++;check((await repo.commit(g.revision,g,{actorId:'original-admin',tokenHash:'original-admin-test-hash',revokeActor:'original-tv'})).ok,'Revoke transaction failed');
  check((await repo.claim('tv-client-third','original-tv','postgres-cue','original-tv-test-hash')).code==='FORBIDDEN','Revoked TV retained access');
  const version=(await pg.query('select version() as version')).rows[0].version;console.log(JSON.stringify({checks,postgres:String(version).split(' on ')[0],result:'PASS'}));
}finally{await pg.close();}
