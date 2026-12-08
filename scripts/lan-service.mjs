#!/usr/bin/env node
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { execFileSync, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { prepareRuntime, deployRuntime, runtimeRoot, runtimeEntry, runtimeData } from './build-lan-runtime.mjs';

const root=resolve(dirname(fileURLToPath(import.meta.url)),'..');
const label='com.valorin.newyear2027';
const uid=process.getuid();
const target='gui/'+uid+'/'+label;
const agents=join(homedir(),'Library','LaunchAgents');
const plist=join(agents,label+'.plist');
const logs=runtimeData;
const stdout=join(logs,'launch.stdout.log');
const stderr=join(logs,'launch.stderr.log');
const entry=join(root,'scripts','online-server.ts');
const loader=join(root,'node_modules','tsx','dist','cli.mjs');
const delay=ms=>new Promise(resolve=>setTimeout(resolve,ms));
function run(command,args){const result=spawnSync(command,args,{encoding:'utf8',timeout:15000});return{ok:result.status===0,output:result.stdout||'',status:result.status};}
function required(command,args){const r=run(command,args);if(!r.ok)throw new Error('Не удалось выполнить '+command.split('/').at(-1)+' ('+String(r.status)+').');return r.output;}
function job(){const r=run('/bin/launchctl',['print',target]);return{loaded:r.ok,state:r.output.match(/^\s*state = (\S+)/m)?.[1]||'stopped',pid:Number(r.output.match(/^\s*pid = (\d+)/m)?.[1])||null,runs:Number(r.output.match(/^\s*runs = (\d+)/m)?.[1])||0};}
function listeners(){const r=run('/usr/sbin/lsof',['-nP','-t','-iTCP:2027','-sTCP:LISTEN']);return r.ok?[...new Set(r.output.trim().split(/\s+/).map(Number).filter(Boolean))]:[];}
function belongs(pid){const command=run('/bin/ps',['-p',String(pid),'-o','command=']);const cwd=run('/usr/sbin/lsof',['-a','-p',String(pid),'-d','cwd','-Fn']);return command.ok&&(command.output.includes('scripts/online-server.ts')&&cwd.output.split('\n').includes('n'+root)||command.output.includes(runtimeEntry)&&cwd.output.split('\n').includes('n'+runtimeRoot));}
async function stopProjectListener(){
  for(const pid of listeners()){if(!belongs(pid))throw new Error('Порт 2027 занят другим процессом. Его состояние не изменено.');process.kill(pid,'SIGTERM');}
  const until=Date.now()+15000;while(listeners().length&&Date.now()<until)await delay(250);
  if(listeners().length)throw new Error('Сервер ещё завершает работу. Повторите команду через несколько секунд.');
}
async function stop(){
  if(job().loaded)required('/bin/launchctl',['bootout',target]);
  // Only this project's listener may be stopped; never signal an unrelated app.
  await stopProjectListener();
}
function xml(value){return String(value).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&apos;'}[c]));}
function string(value){return'<string>'+xml(value)+'</string>';}
function document(node){
  return'<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n'+
    '<key>Label</key>'+string(label)+'\n<key>ProgramArguments</key><array>'+
    ['/usr/bin/caffeinate','-i',node,runtimeEntry].map(string).join('')+'</array>\n'+
    '<key>WorkingDirectory</key>'+string(runtimeRoot)+'\n<key>RunAtLoad</key><true/>\n<key>KeepAlive</key><true/>\n<key>ThrottleInterval</key><integer>15</integer>\n<key>ExitTimeOut</key><integer>30</integer>\n'+
    '<key>StandardOutPath</key>'+string(stdout)+'\n<key>StandardErrorPath</key>'+string(stderr)+'\n'+
    '<key>EnvironmentVariables</key><dict><key>PATH</key>'+string(dirname(node)+':/usr/bin:/bin:/usr/sbin:/sbin')+'</dict>\n</dict></plist>\n';
}
async function health(){
  try{const response=await fetch('http://127.0.0.1:2027/api/health',{signal:AbortSignal.timeout(1500)});if(!response.ok)return null;const h=await response.json();return{ready:h.readyQuestions,total:h.totalQuestions,missing:h.missingMedia,serverUrl:h.serverUrl};}catch{return null;}
}
async function status(){
  const service=job();const pids=listeners();const h=await health();const power=service.pid?run('/usr/bin/pmset',['-g','assertions']).output:'';
  const children=service.pid?run('/usr/bin/pgrep',['-P',String(service.pid)]).output.trim().split(/\s+/).map(Number).filter(Boolean):[];
  const assertions=[service.pid,...children].filter(pid=>pid&&new RegExp('pid\\s+'+pid+'\\(caffeinate\\)').test(power));
  return{label,loaded:service.loaded,state:service.state,jobPid:service.pid,serverPids:pids,runs:service.runs,idleSleepAssertion:assertions.length>0,assertionPids:assertions,health:h,plist,runtime:runtimeRoot,privateLinks:join(runtimeRoot,'.local','local-links.json'),logs:{stdout,stderr}};
}
async function waitReady(){
  const until=Date.now()+45000;
  while(Date.now()<until){if(job().loaded&&listeners().length&&await health())return;await delay(500);}
  throw new Error('Служба не ответила за 45 секунд. Проверьте приватные логи сервера.');
}
async function start(){
  if(!existsSync(plist))throw new Error('Сначала выполните install.');
  if(!job().loaded){required('/bin/launchctl',['enable',target]);required('/bin/launchctl',['bootstrap','gui/'+uid,plist]);}
  await waitReady();
}
async function install(){
  if(!existsSync(entry)||!existsSync(loader)||JSON.parse(readFileSync(join(root,'package.json'),'utf8')).name!=='new-year-battle-2027')throw new Error('Это не каталог проекта New Year 2027.');
  const node=process.execPath;const version=required(node,['--version']).trim();if(!/^v22\./.test(version))throw new Error('Установку нужно запустить текущим Node 22.');
  mkdirSync(agents,{recursive:true});const build=await prepareRuntime();
  const staged=join(runtimeRoot,'.launch-agent-'+process.pid+'.plist');writeFileSync(staged,document(node),{mode:0o600});
  try{
    required('/usr/bin/plutil',['-lint',staged]);
    await stop();
    await deployRuntime(build);
    for(const path of[stdout,stderr]){writeFileSync(path,'',{flag:'a',mode:0o600});chmodSync(path,0o600);}
    if(existsSync(plist))execFileSync('/usr/bin/trash',[plist]);
    renameSync(staged,plist);chmodSync(plist,0o600);
    await start();
  }finally{if(existsSync(staged))execFileSync('/usr/bin/trash',[staged]);}
}
if(process.platform!=='darwin')throw new Error('Этот скрипт управляет только пользовательской службой macOS.');
const action=process.argv[2]||'status';
try{
  if(action==='install'||action==='update')await install();
  else if(action==='start')await start();
  else if(action==='stop')await stop();
  else if(action==='restart'){await stop();await start();}
  else if(action!=='status')throw new Error('Доступные команды: install, update, start, stop, restart, status.');
  console.log(JSON.stringify(await status(),null,2));
}catch(error){console.error(error instanceof Error?error.message:'Не удалось управлять службой.');process.exitCode=1;}
