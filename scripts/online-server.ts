import { createHash } from 'node:crypto';
import { chmodSync, readFileSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { createShowServer } from '../server/index';
import { chooseLanAddress } from '../server/network';

const access = JSON.parse(readFileSync('.local/live-access.json', 'utf8'));
const admin = access.sessions.find((s: { actor: { role: string } }) => s.actor.role === 'admin');
const tv = access.sessions.find((s: { actor: { role: string } }) => s.actor.role === 'tv');
const localUrl = `http://${chooseLanAddress(networkInterfaces())}:2027`;
process.env.NYB_PUBLIC_URL = localUrl;
const show = createShowServer({ port: 2027, dataDir: '.local/live-server', quiet: true, adminPassword: admin.token, hostPassword: admin.token, tvPassword: tv.token, joinCode: '202727' });
for (const session of access.sessions) {
  show.store.db.prepare('INSERT INTO sessions(token,actor,gameId,expires,revoked) VALUES(?,?,?,?,0) ON CONFLICT(token) DO UPDATE SET actor=excluded.actor,expires=excluded.expires,revoked=0')
    .run(createHash('sha256').update(session.token).digest('hex'), JSON.stringify(session.actor), 'live', session.expiresAt);
}
await show.start(2027, '0.0.0.0');
writeFileSync('.local/local-links.json', JSON.stringify({ serverUrl: localUrl, phones: localUrl + '/#/join?code=202727', tv: localUrl + '/#/tv?token=' + tv.token, admin: localUrl + '/#/host?token=' + admin.token }, null, 2) + '\n', { mode: 0o600 });
writeFileSync('.local/live-server/runtime.json', JSON.stringify({ pid: process.pid, port: 2027, startedAt: Date.now() }) + '\n', { mode: 0o600 });
chmodSync('.local/live-server/runtime.json', 0o600);
console.log('Live show server ready. Access codes are stored privately.');
let stopping = false;
async function stop() { if (stopping) return; stopping = true; await show.close(); process.exit(0); }
process.once('SIGINT', stop); process.once('SIGTERM', stop);
