import { expect,it } from 'vitest';
import { createPostgresRepository } from '../server/neon-repository';
import type { CloudGame } from '../cloud/handler';
import { createGame } from '../engine/index';
import { rehearsalScenario } from '../engine/rehearsal-content';

function game():CloudGame{const scenario=structuredClone(rehearsalScenario);return{id:'live',state:createGame(scenario,'live','live'),scenario,revision:0,undo:[],history:[],backups:[],tv_client:null,tv_actor:null,tv_seen_at:null};}
const objects={upload:async()=>{},signedURL:async(path:string)=>'https://private.example/'+path};
it('keeps heartbeat queries thin and sends SQL NULL to preserve unloaded ledgers',async()=>{
  const calls:{text:string;parameters:unknown[]}[]=[];const stored=game();const repo=createPostgresRepository(async(text,parameters)=>{calls.push({text,parameters});if(text.includes('nyb_commit'))return[{result:{ok:true}}];return[stored as unknown as Record<string,unknown>];},objects);
  const loaded=await repo.load();expect(loaded.detailsLoaded).toBe(false);expect(calls[0].text).not.toContain('undo');expect(calls[0].text).not.toContain('*');loaded.state.revision=1;await repo.commit(0,loaded,{actorId:'staff'});
  expect(calls[1].parameters.slice(4,7)).toEqual([null,null,null]);expect(calls[1].parameters).toHaveLength(15);
  const full=await repo.load(true);expect(full.detailsLoaded).toBe(true);await repo.commit(0,full,{actorId:'staff'});expect(calls.at(-1)!.parameters.slice(4,7)).toEqual(['[]','[]','[]']);
});
it('parameterizes identity lookups and never turns a committed write into a broadcast failure',async()=>{
  const calls:{text:string;parameters:unknown[]}[]=[];let duplicate=false;let broadcasts=0;const repo=createPostgresRepository(async(text,parameters)=>{calls.push({text,parameters});return text.includes('nyb_commit')?[{result:{ok:true,...(duplicate?{duplicate:true}:{})}}]:[];},objects,{broadcast:async event=>{broadcasts++;expect(event).toEqual({revision:1});throw new Error('Temporary notification outage');}});
  const hostile="captain'); select private_answers; --";await repo.command(hostile,'event');expect(calls[0].text).not.toContain(hostile);expect(calls[0].parameters).toEqual(['live',hostile,'event']);
  const state=game();state.state.revision=1;expect((await repo.commit(0,state,{actorId:'host'})).ok).toBe(true);duplicate=true;expect((await repo.commit(0,state,{actorId:'host'})).duplicate).toBe(true);expect(broadcasts).toBe(1);
});
