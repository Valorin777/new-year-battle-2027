import { DatabaseSync } from 'node:sqlite';
import { randomUUID, randomBytes } from 'node:crypto';
import { readFileSync, existsSync, writeFileSync, mkdirSync, accessSync, linkSync } from 'node:fs';
import { resolve } from 'node:path';
import { createShowServer } from '../server/index';
import { scenarioSchema } from '../shared/schema';
import { partyQuiz } from '../shared/quiz';

const dir = resolve('.local/quiz');
mkdirSync(dir, {recursive:true, mode:0o700});
const keyFile = resolve(dir,'launch.key');
if (!existsSync(keyFile)) writeFileSync(keyFile,randomBytes(18).toString('hex'),{mode:0o600,flag:'wx'});
const key = readFileSync(keyFile,'utf8').trim();
if (!/^[a-f0-9]{36}$/.test(key)) throw Error('Проверьте ключ запуска.');
const scenario = scenarioSchema.parse(partyQuiz(JSON.parse(readFileSync('.local/private-scenario.json','utf8'))));
const show = createShowServer({dataDir:dir,scenario,quiet:true,port:4278});
// Upgrade only the unopened local party. Never change the rules of an ongoing game.
const live = show.games.get('live')!;
if (!live.state.settings.teamPaced && live.state.phase === 'intro' && !live.state.startedAt) {
  show.store.backup(live.state,live.scenario);
  live.scenario = partyQuiz(live.scenario);
  live.state.settings.teamPaced = true;
  show.store.save(live.state,live.scenario);
}
const source = new DatabaseSync('.local/live-server/show.sqlite',{readOnly:true});
try {
  const media = source.prepare("SELECT record FROM media WHERE id=? AND gameId='live'");
  for (const q of [...scenario.rounds.flatMap(r=>r.questions), ...scenario.tieBreakers,...scenario.reserves]) {
    if (q.image) accessSync(resolve('dist',q.image));
    if (!q.mediaId || show.store.getMedia(q.mediaId,'live')) continue;
    const row = media.get(q.mediaId);
    if (!row) throw Error('Нет записи для '+q.id);
    const file = resolve('.local/live-server/media',q.mediaId);
    accessSync(file);
    const local = resolve(dir,'media',q.mediaId);
    if (!existsSync(local)) linkSync(file,local);
    show.store.putMedia(JSON.parse(String(row.record)),local);
  }
} finally { source.close(); }
for (const role of ['host','tv'] as const) {
  show.app.get('/'+key+'/'+role,(req,res)=>{
    if (!['127.0.0.1','::1','::ffff:127.0.0.1'].includes(req.socket.remoteAddress || '')) return res.sendStatus(403);
    const session=show.store.session({id:randomUUID(),role:role==='host'?'admin':'tv',name:role==='host'?'Ведущий':'Телевизор'},'live');
    res.set('Cache-Control','no-store').redirect('/#/'+role+'?token='+session.token);
  });
}
const {url,lanUrl}=await show.start();
console.log(url+'/'+key+'/host',url+'/'+key+'/tv',lanUrl+'/#/join?code='+show.credentials.join);
const stop=async()=>{await show.close();process.exit(0)};
process.once('SIGINT',stop);
process.once('SIGTERM',stop);
