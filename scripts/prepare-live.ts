import { createCipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { chmodSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { createGame } from '../engine/index';
import { scenarioSchema } from '../shared/schema';
import type { Actor, Scenario } from '../shared/model';

// Operator-only input and output stay outside Git. No live answers or access
// tokens are accepted as command-line arguments or printed to the terminal.
const previous = existsSync('.local/live-access.json') ? JSON.parse(readFileSync('.local/live-access.json', 'utf8')) : null;
const projectId = process.env.NYB_PROJECT_ID || previous?.projectId || 'new-year-battle-2027';
const frontend = 'https://valorin777.github.io/new-year-battle-2027/';
const serverUrl = process.env.NYB_SERVER_URL || previous?.serverUrl;
if (!serverUrl) throw new Error('Set NYB_SERVER_URL for the intended live backend.');
const scenario = scenarioSchema.parse(JSON.parse(readFileSync('.local/private-scenario.json', 'utf8'))) as Scenario;
const key = Buffer.from(readFileSync('.local/content.key', 'utf8').trim(), 'hex');
const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv);
const data = Buffer.concat([cipher.update(JSON.stringify(scenario)), cipher.final()]);
writeFileSync('server/private-pack.enc.json', JSON.stringify({ version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }, null, 2) + '\n');

type Access = { projectId: string; serverUrl: string; sessions: { token: string; actor: Actor; expiresAt: number }[]; links: { phones: string; tv: string; admin: string } };
let access: Access;
if (existsSync('.local/live-access.json')) {
  access = JSON.parse(readFileSync('.local/live-access.json', 'utf8'));
  if (access.projectId !== projectId) throw new Error('Project mismatch');
} else {
  const sessions = (['admin', 'tv'] as const).map(role => ({ token: randomBytes(32).toString('base64url'), actor: { id: randomUUID(), role, name: role === 'admin' ? 'Организатор' : 'Телевизор' }, expiresAt: Date.parse('2028-01-02T00:00:00Z') }));
  access = { projectId, serverUrl, sessions, links: { phones: frontend + '#/join?code=202727', tv: frontend + '#/tv?token=' + sessions.find(s => s.actor.role === 'tv')!.token, admin: frontend + '#/host?token=' + sessions.find(s => s.actor.role === 'admin')!.token } };
  writeFileSync('.local/live-access.json', JSON.stringify(access, null, 2) + '\n', { mode: 0o600 });
}
const state = createGame(scenario, 'live', 'live');
const literal = (value: unknown) => "'" + JSON.stringify(value).replaceAll("'", "''") + "'::jsonb";
const sql = [
  `insert into public.nyb_games(id,state,scenario,revision) values('live',${literal(state)},${literal(scenario)},0) on conflict(id) do update set state=excluded.state,scenario=excluded.scenario,revision=0,undo='[]',history='[]',backups='[]',tv_client=null,tv_actor=null,tv_seen_at=null;`,
  `delete from public.nyb_presence where game_id='live';`,
  `delete from public.nyb_commands where game_id='live';`,
  `update public.nyb_sessions set revoked=true where game_id='live';`,
  ...access.sessions.map(session => `insert into public.nyb_sessions(token_hash,actor,game_id,expires_at,revoked) values('${createHash('sha256').update(session.token).digest('hex')}',${literal(session.actor)},'live',${session.expiresAt},false) on conflict(token_hash) do update set actor=excluded.actor,expires_at=excluded.expires_at,revoked=false;`),
].join('\n');
writeFileSync('.local/live-seed.sql', sql + '\n', { mode: 0o600 });
for (const path of ['.local/live-access.json', '.local/live-seed.sql']) chmodSync(path, 0o600);
console.log(`Prepared fresh live state: ${scenario.rounds.length} rounds, ${scenario.rounds.reduce((n, r) => n + r.questions.filter(q => q.enabled).length, 0)} questions. Access links remain private.`);
