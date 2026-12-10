/**
 * Rebuild the offline song suggestions from MusicBrainz core metadata (CC0).
 * Only titles, artist credits and recording IDs are used. No audio, artwork,
 * lyrics, tags, ratings or supplementary licensed data are downloaded.
 * See https://musicbrainz.org/doc/About/Data_License
 * Requests are sequential, with at least 1.15 seconds between starts.
 */
import fs from 'node:fs/promises';
import crypto from 'node:crypto';
import path from 'node:path';

const modernArtists = ['Макс Корж','Баста','Каста','Noize MC','Oxxxymiron','Скриптонит','Егор Крид','Мот','Моргенштерн','Элджей','Feduk','MATRANG','ЛСП','Хлеб','Грибы','Клава Кока','Zivert','Artik & Asti','JONY','HammAli & Navai','Miyagi & Andy Panda','Люся Чеботина','Мари Краймбрери','Дора','Моя Мишель','Дайте танк (!)','Монеточка','Иван Дорн','Хабиб','NILETTO','Dabro','RASA','GAYAZOV$ BROTHER$','Mary Gu','Galibri & Mavik'];
const artists = [...modernArtists, ...`
ABBA|Queen|The Beatles|The Rolling Stones|Michael Jackson|Madonna|Elton John|David Bowie|Whitney Houston|Mariah Carey|Céline Dion|George Michael|Prince|Stevie Wonder|Bob Dylan|Elvis Presley|Frank Sinatra|Nat King Cole|Louis Armstrong|Nina Simone|Aretha Franklin|Ray Charles|Boney M.|Modern Talking|Alphaville|Roxette|a-ha|Bon Jovi|AC/DC|Metallica|Iron Maiden|Guns N’ Roses|Nirvana|Red Hot Chili Peppers|Radiohead|Oasis|Blur|Coldplay|Muse|Green Day|Linkin Park|System of a Down|Slipknot|Rammstein|Depeche Mode|The Cure|Duran Duran|Tears for Fears|Pet Shop Boys|Eurythmics|U2|INXS|The Police|Sting|Robbie Williams|Spice Girls|Backstreet Boys|NSYNC|Britney Spears|Christina Aguilera|Jennifer Lopez|Shakira|Ricky Martin|Enrique Iglesias|Rihanna|Lady Gaga|Katy Perry|Taylor Swift|Beyoncé|Bruno Mars|Justin Timberlake|Justin Bieber|Ariana Grande|Adele|Sia|P!nk|Miley Cyrus|Dua Lipa|Harry Styles|Sam Smith|Ed Sheeran|Shawn Mendes|Billie Eilish|Lana Del Rey|The Weeknd|Drake|Kanye West|Eminem|Jay-Z|50 Cent|Snoop Dogg|Dr. Dre|Ice Cube|Kendrick Lamar|OutKast|The Black Eyed Peas|Daft Punk|Moby|Fatboy Slim|The Prodigy|The Chemical Brothers|Massive Attack|Gorillaz|Avicii|David Guetta|Calvin Harris|Tiësto|Armin van Buuren|Skrillex|Martin Garrix|OneRepublic|Imagine Dragons|Maroon 5|Twenty One Pilots|PSY|BTS|BLACKPINK|TWICE|Stray Kids|O-Zone|Inna|Pitbull|LMFAO|Crazy Frog|Rick Astley|Europe|Survivor|Toto|Kansas|Journey|Boston|Aerosmith|Deep Purple|Led Zeppelin|Pink Floyd|Dire Straits|Eagles|Fleetwood Mac|Bee Gees|Earth, Wind & Fire|Kool & the Gang|Jamiroquai|Sade|Sophie Ellis-Bextor|Tones and I|
Кино|Земфира|Сплин|Би-2|Мумий Тролль|Король и Шут|Агата Кристи|Наутилус Помпилиус|ДДТ|Аквариум|Машина времени|Воскресение|Чайф|Секрет|Ночные снайперы|Сурганова и Оркестр|Мельница|Ария|Кипелов|Эпидемия|Пикник|Алиса|Гражданская Оборона|Сектор газа|Ленинград|Жуки|Звери|МультFильмы|Танцы Минус|7Б|Пилот|Смысловые Галлюцинации|Ундервуд|Несчастный случай|Браво|Любэ|Дискотека Авария|Руки Вверх!|Отпетые мошенники|Иванушки International|Демо|Вирус!|Краски|Пропаганда|Технология|Мираж|Комбинация|На-На|Ласковый май|Юрий Шатунов|Андрей Губин|Женя Белоусов|Алла Пугачёва|Филипп Киркоров|Валерий Меладзе|Леонид Агутин|Анжелика Варум|Ирина Аллегрова|Татьяна Буланова|Натали|Лолита|Валерия|София Ротару|Надежда Кадышева|ВИА Гра|Блестящие|Фабрика|Гости из будущего|Hi-Fi|REFLEX|t.A.T.u.|Глюкоза|МакSим|Дима Билан|Сергей Лазарев|Полина Гагарина|Ёлка|Винтаж|Серебро|Нюша|Вера Брежнева|Бумбокс|Океан Ельзи|Потап и Настя|Время и Стекло|LOBODA|MONATIK|Макс Корж|Баста|Каста|Noize MC|Oxxxymiron|Guf|Скриптонит|Мот|Егор Крид|Тимати|L’One|ЛСП|Элджей|Feduk|MATRANG|Хлеб|Грибы|Джарахов|Клава Кока|Zivert|Artik & Asti|JONY|HammAli & Navai|Miyagi & Andy Panda|Люся Чеботина|Мари Краймбрери|Дора|Моя Мишель|Моя деревня|Пошлая Молли|Папин Олимпос|Нервы|Порнофильмы|Кис-кис|Дайте танк (!)|Мы|СБПЧ|Монеточка|Иван Дорн|Тина Кароль|Джамала|Верка Сердючка|София Ротару
`.trim().split('|').map(value => value.trim()).filter(Boolean)];
const target = Number(process.env.CATALOG_TARGET || 6500);
const cachePath = '.local/catalog-source/import-progress.json';
const userAgent = 'NewYearBattle2027/1.0 (https://github.com/Valorin777/new-year-battle-2027)';
const normalized = value => value.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ё/g, 'е').replace(/&/g, ' and ').replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/\s+/g, ' ');
const idFor = (title, artist) => 'mb-' + crypto.createHash('sha256').update(normalized(artist)+'|'+normalized(title)).digest('hex').slice(0, 24);
const wait = milliseconds => new Promise(resolve => setTimeout(resolve, milliseconds));
await fs.mkdir(path.dirname(cachePath), {recursive: true});
let cache;try { cache=JSON.parse(await fs.readFile(cachePath,'utf8')); }catch { cache={startedAt:new Date().toISOString(),requests:[],songs:[]}; }
const songs=new Map(cache.songs.map(row=>[normalized(row[2])+'|'+normalized(row[1]),row]));
const visited=new Set(cache.requests.filter(row=>row.ok).map(row=>row.artist));let previous=0;
for(const artist of [...new Set(artists)]) {
  if(visited.has(artist))continue;
  if(songs.size>=target && cache.requests.filter(row=>row.artist.match(/[а-яё]/i)&&row.ok&&row.accepted>0).length>=50 && modernArtists.filter(name=>cache.requests.some(row=>row.artist===name&&row.ok&&row.accepted>0)).length>=25)break;
  const url=new URL('https://musicbrainz.org/ws/2/recording/');url.searchParams.set('query','artist:"'+artist.replace(/["\\]/g,'')+'"');url.searchParams.set('fmt','json');url.searchParams.set('limit','100');
  let body=null;let status=0;let digest=null;
  for(let attempt=0;attempt<4;attempt++) {
    await wait(Math.max(0,1150-(Date.now()-previous)));previous=Date.now();
    try {const response=await fetch(url,{headers:{'User-Agent':userAgent,'Accept':'application/json'},signal:AbortSignal.timeout(25000)});status=response.status;const text=await response.text();if(response.ok){body=JSON.parse(text);digest=crypto.createHash('sha256').update(text).digest('hex');break;}if(![429,500,502,503,504].includes(response.status))break;await wait(Number(response.headers.get('Retry-After')||0)*1000||Math.min(15000,2000*2**attempt));}catch{await wait(Math.min(10000,1500*2**attempt));}
  }
  let accepted=0;
  for(const recording of body?.recordings||[]) {
    const title=recording.title?.replace(/\s+/g,' ').trim();const credit=recording['artist-credit'];
    if(!title||title.length>120||!Array.isArray(credit)||recording.video===true)continue;
    if(/(?:\[unknown\]|\[untitled\]|\bsilence\b|\binterview\b|\bmedley\b|\brehearsal\b|\bkaraoke\b)/i.test(title+' '+(recording.disambiguation||'')))continue;
    if(/\((?:[^)]*\b)?(?:live|remix|remaster|instrumental|demo|radio edit|extended|version)\b/i.test(title)||/\b(?:live|remix|karaoke|demo|rehearsal)\b/i.test(recording.disambiguation||''))continue;
    if(!credit.some(item=>normalized(item.name||'')===normalized(artist)||normalized(item.artist?.name||'')===normalized(artist)))continue;
    const performer=credit.map(item=>(item.name||item.artist?.name||'')+(item.joinphrase||'')).join('').replace(/\s+/g,' ').trim();
    if(!performer||performer.length>100||/\[unknown\]|\[no artist\]|various artists/i.test(performer))continue;
    const key=normalized(performer)+'|'+normalized(title);if(songs.has(key))continue;
    songs.set(key,[idFor(title,performer),title,performer]);accepted++;
  }
  cache.requests.push({artist,url:url.href,status,ok:!!body,received:body?.recordings?.length||0,accepted,sha256:digest});cache.songs=[...songs.values()];cache.updatedAt=new Date().toISOString();await fs.writeFile(cachePath,JSON.stringify(cache),{mode:0o600});
  console.log(JSON.stringify({artist,status,accepted,total:songs.size,requests:cache.requests.length}));
}
const counts=new Map();
const rows=[...songs.values()].filter(row=>!/[([][^)\]]*(?:mix|edit|bootleg|flip|remaster|mastering|a cappella|instrumental|inst\.|optional|version|take|session|live)[^)\]]*[)\]]/i.test(row[1])&&!/\b(?:intro|outro|interlude|skit|interview|speech)\b/i.test(row[1])).sort((a,b)=>a[2].localeCompare(b[2],'en')||a[1].localeCompare(b[1],'en')).filter(row=>{const key=normalized(row[2]);const n=counts.get(key)||0;if(n>=35)return false;counts.set(key,n+1);return true;});
if(rows.length<5000)throw Error('Not enough real songs: '+rows.length+'; resume with the same command');
await fs.writeFile('shared/catalog-extra.json',JSON.stringify(rows));
const extra=await fs.readFile('shared/catalog-extra.json');const provenance={generatedAt:new Date().toISOString(),source:'MusicBrainz core data',license:'CC0-1.0',licenseUrl:'https://musicbrainz.org/doc/About/Data_License',api:'https://musicbrainz.org/ws/2/recording/',rateLimit:'Sequential; >=1150ms between request starts; transient failures use backoff',fields:['recording.title','recording.artist-credit.name'],entries:rows.length,bytes:extra.length,sha256:crypto.createHash('sha256').update(extra).digest('hex'),requests:cache.requests};await fs.mkdir('docs/verification',{recursive:true});await fs.writeFile('docs/verification/catalog-provenance.json',JSON.stringify(provenance,null,2));
console.log(JSON.stringify({complete:true,entries:rows.length,bytes:extra.length,requests:cache.requests.length}));
