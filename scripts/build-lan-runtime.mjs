import { constants, chmodSync, cpSync, existsSync, mkdirSync, readFileSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, resolve } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

export const projectRoot=resolve(dirname(fileURLToPath(import.meta.url)),'..');
export const runtimeRoot=join(homedir(),'Library','Application Support','NewYearBattle2027');
export const runtimeEntry=join(runtimeRoot,'online-server.mjs');
export const runtimeData=join(runtimeRoot,'.local','live-server');
export function trash(path){if(existsSync(path))execFileSync('/usr/bin/trash',[path]);}
function privateTree(path){const stat=existsSync(path);if(!stat)return;let directory=false;try{directory=readdirSync(path)!==undefined;}catch{}chmodSync(path,directory?0o700:0o600);if(directory)for(const name of readdirSync(path))privateTree(join(path,name));}
function copy(source,target){cpSync(source,target,{recursive:true,mode:constants.COPYFILE_FICLONE});}

export async function prepareRuntime(){
  mkdirSync(runtimeRoot,{recursive:true,mode:0o700});chmodSync(runtimeRoot,0o700);
  const stage=join(runtimeRoot,'.build-'+process.pid);if(existsSync(stage))trash(stage);mkdirSync(stage,{mode:0o700});
  try{
    const resolveProject=createRequire(join(projectRoot,'package.json'));
    const {build}=await import(pathToFileURL(resolveProject.resolve('esbuild')).href);
    const guard='if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {';
    await build({entryPoints:[join(projectRoot,'scripts','online-server.ts')],outfile:join(stage,'online-server.mjs'),bundle:true,format:'esm',platform:'node',target:'node22',logLevel:'silent',sourcemap:false,banner:{js:'import { createRequire as __nybCreateRequire } from "node:module"; import { fileURLToPath as __nybFileURL } from "node:url"; import { dirname as __nybDirname } from "node:path"; const require=__nybCreateRequire(import.meta.url); const __filename=__nybFileURL(import.meta.url); const __dirname=__nybDirname(__filename);'},plugins:[{name:'imported-server-only',setup(build){build.onLoad({filter:/\/server\/index\.ts$/},async args=>{const source=readFileSync(args.path,'utf8');if(!source.includes(guard))throw new Error('Проверка точки входа сервера изменилась. Сборка остановлена.');return{contents:source.replace(guard,'if (false) {'),loader:'ts'};});}}]});
    copy(join(projectRoot,'server','private-pack.enc.json'),join(stage,'private-pack.enc.json'));
    copy(join(projectRoot,'dist'),join(stage,'dist'));
    mkdirSync(join(stage,'.local'),{mode:0o700});
    for(const name of['content.key','live-access.json'])copy(join(projectRoot,'.local',name),join(stage,'.local',name));
    writeFileSync(join(stage,'build-info.json'),JSON.stringify({builtAt:new Date().toISOString(),node:process.version,entry:'scripts/online-server.ts',sourceProject:projectRoot})+'\n',{mode:0o600});
    privateTree(stage);return stage;
  }catch(error){trash(stage);throw error;}
}
export async function deployRuntime(stage){
  mkdirSync(join(runtimeRoot,'.local'),{recursive:true,mode:0o700});
  const database=join(runtimeData,'show.sqlite');
  if(!existsSync(database)){
    const source=join(projectRoot,'.local','live-server');const migration=join(runtimeRoot,'.local','.migration-'+process.pid);mkdirSync(migration,{mode:0o700});
    try{
      if(!existsSync(join(source,'show.sqlite')))throw new Error('Восстановительная база проекта отсутствует.');
      for(const name of['show.sqlite','show.sqlite-wal','show.sqlite-shm','access.json','media'])if(existsSync(join(source,name)))copy(join(source,name),join(migration,name));
      if(existsSync(runtimeData))trash(runtimeData);renameSync(migration,runtimeData);privateTree(runtimeData);
    }finally{if(existsSync(migration))trash(migration);}
  }
  // The service is stopped by the caller. Rewrite only the runtime database.
  const {DatabaseSync}=await import('node:sqlite');const db=new DatabaseSync(database);
  let count=0;
  try{
    const media=db.prepare('select id,path from media').all();db.exec('BEGIN IMMEDIATE');
    try{for(const item of media){const path=join(runtimeData,'media',basename(item.path));if(!existsSync(path))throw new Error('В рабочей копии не хватает медиафайла. Исходные данные сохранены.');db.prepare('update media set path=? where id=?').run(path,item.id);count++;}db.exec('COMMIT');}catch(error){db.exec('ROLLBACK');throw error;}
  }finally{db.close();chmodSync(database,0o600);}
  for(const name of['online-server.mjs','private-pack.enc.json','dist','build-info.json']){trash(join(runtimeRoot,name));renameSync(join(stage,name),join(runtimeRoot,name));}
  for(const name of['content.key','live-access.json']){trash(join(runtimeRoot,'.local',name));renameSync(join(stage,'.local',name),join(runtimeRoot,'.local',name));}
  writeFileSync(join(runtimeRoot,'.local','migration-info.json'),JSON.stringify({sourceProject:projectRoot,checkedAt:new Date().toISOString(),media:count,sourceDatabaseUnchanged:true})+'\n',{mode:0o600});
  trash(stage);return count;
}
