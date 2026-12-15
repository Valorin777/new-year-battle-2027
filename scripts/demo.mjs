import express from 'express';
import { randomBytes } from 'node:crypto';
import { readFileSync, accessSync, existsSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { networkInterfaces } from 'node:os';

const scenario = JSON.parse(readFileSync('.local/private-scenario.json','utf8'));
const media = new Map();
for (const q of scenario.rounds.flatMap(r => r.questions).filter(q => q.enabled)) {
  if (q.image) accessSync(resolve('dist',q.image));
  if (!q.mediaId) continue;
  const path = resolve('.local/live-server/media',q.mediaId);
  accessSync(path);
  media.set(q.mediaId,path);
}
const keyFile = '.local/demo.key';
if (!existsSync(keyFile)) writeFileSync(keyFile, randomBytes(18).toString('hex'), { mode: 0o600, flag: 'wx' });
const key = readFileSync(keyFile,'utf8').trim();
if (!/^[a-f0-9]{36}$/.test(key)) throw Error('Некорректный ключ демо');
const app = express();
app.disable('x-powered-by');
app.use((req,res,next) => {
  res.set('Cache-Control','no-store').set('Referrer-Policy','no-referrer');
  next();
});
app.get('/'+key, (req,res) => res.redirect('/#/tour?demo=1&token='+key));
app.use('/api',(req,res,next) => {
  if (req.headers.authorization !== 'Bearer '+key) return res.sendStatus(403);
  next();
});
app.get('/api/session', (req,res) => res.json({actor:{id:'demo',role:'host',name:'Репетиция'},gameId:'demo'}));
app.get('/api/tour/scenario', (req,res) => res.json(scenario));
app.get('/api/media/:id', (req,res) => {
  const file = media.get(req.params.id);
  if (!file) return res.sendStatus(404);
  res.type('audio/mpeg').sendFile(file,{dotfiles:'allow'});
});
app.use(express.static('dist'));
const port = 4277;
const hosts = ['127.0.0.1', ...Object.values(networkInterfaces()).flat().filter(i=>i.family==='IPv4' && /^192\.168\./.test(i.address)).map(i=>i.address)];
for (const host of hosts) app.listen(port,host,()=>console.log('http://'+host+':'+port+'/'+key));
