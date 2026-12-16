import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { Actor, AuthSession, GameState, Scenario, MediaRecord } from '../shared/model';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export class Store {
  readonly db: DatabaseSync;
  private depth = 0;
  private savepoint = 0;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY,state TEXT NOT NULL,scenario TEXT NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,actor TEXT NOT NULL,gameId TEXT NOT NULL,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS commands(gameId TEXT NOT NULL,actorId TEXT NOT NULL,eventId TEXT NOT NULL,result TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(gameId,actorId,eventId));
      CREATE TABLE IF NOT EXISTS undo(id INTEGER PRIMARY KEY AUTOINCREMENT,gameId TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,record TEXT NOT NULL,path TEXT NOT NULL,gameId TEXT NOT NULL DEFAULT 'live');
      CREATE TABLE IF NOT EXISTS media_aliases(gameId TEXT NOT NULL,sourceId TEXT NOT NULL,targetId TEXT NOT NULL,PRIMARY KEY(gameId,sourceId));
      CREATE TABLE IF NOT EXISTS backups(id TEXT PRIMARY KEY,gameId TEXT NOT NULL,state TEXT NOT NULL,scenario TEXT NOT NULL,at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY,record TEXT NOT NULL);
    `);
    const columns = this.db.prepare('PRAGMA table_info(media)').all() as { name: string }[];
    if (!columns.some(column => column.name === 'gameId')) this.db.exec("ALTER TABLE media ADD COLUMN gameId TEXT NOT NULL DEFAULT 'live'");
  }
  load(id: string): { state: GameState; scenario: Scenario } | null {
    const row = this.db.prepare('SELECT state,scenario FROM games WHERE id=?').get(id) as { state: string; scenario: string } | undefined;
    return row ? { state: JSON.parse(row.state), scenario: JSON.parse(row.scenario) } : null;
  }
  save(state: GameState, scenario: Scenario) {
    this.db.prepare('INSERT INTO games VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,scenario=excluded.scenario,updated=excluded.updated').run(state.id, JSON.stringify(state), JSON.stringify(scenario), Date.now());
  }
  transaction<T>(fn: () => T): T {
    const outer = this.depth === 0;
    const name = `nyb_${++this.savepoint}`;
    this.db.exec(outer ? 'BEGIN IMMEDIATE' : `SAVEPOINT ${name}`); this.depth++;
    try { const result = fn(); this.db.exec(outer ? 'COMMIT' : `RELEASE ${name}`); return result; }
    catch (error) { this.db.exec(outer ? 'ROLLBACK' : `ROLLBACK TO ${name}`); if (!outer) this.db.exec(`RELEASE ${name}`); throw error; }
    finally { this.depth--; }
  }
  session(actor: Actor, gameId: string): AuthSession {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + 30 * 24 * 3600_000;
    this.db.prepare('INSERT INTO sessions(token,actor,gameId,expires) VALUES(?,?,?,?)').run(hash(token), JSON.stringify(actor), gameId, expiresAt);
    return { token, actor, gameId, expiresAt };
  }
  authenticate(token: string): Omit<AuthSession, 'token'> | null {
    if (token.length < 24 || token.length > 200) return null;
    const row = this.db.prepare('SELECT actor,gameId,expires FROM sessions WHERE token=? AND revoked=0 AND expires>?').get(hash(token), Date.now()) as { actor: string; gameId: string; expires: number } | undefined;
    return row ? { actor: JSON.parse(row.actor), gameId: row.gameId, expiresAt: row.expires } : null;
  }
  revoke(actorId: string) {
    const rows = this.db.prepare('SELECT token,actor FROM sessions WHERE revoked=0').all() as { token: string; actor: string }[];
    for (const row of rows) if ((JSON.parse(row.actor) as Actor).id === actorId) this.db.prepare('UPDATE sessions SET revoked=1 WHERE token=?').run(row.token);
  }
  command(gameId: string, actorId: string, eventId: string): string | null {
    const row = this.db.prepare('SELECT result FROM commands WHERE gameId=? AND actorId=? AND eventId=?').get(gameId, actorId, eventId) as { result: string } | undefined;
    return row?.result ?? null;
  }
  recordCommand(gameId: string, actorId: string, eventId: string, result: unknown) {
    this.db.prepare('INSERT INTO commands VALUES(?,?,?,?,?)').run(gameId, actorId, eventId, JSON.stringify(result), Date.now());
  }
  audit(gameId: string) {
    return (this.db.prepare('SELECT actorId,eventId,result,at FROM commands WHERE gameId=? ORDER BY at DESC LIMIT 2000').all(gameId) as { actorId: string; eventId: string; result: string; at: number }[]).map(row => ({ actorId: row.actorId, eventId: row.eventId, at: row.at, ...JSON.parse(row.result) }));
  }
  clearUndo(gameId: string) { this.db.prepare('DELETE FROM undo WHERE gameId=?').run(gameId); }
  pushUndo(state: GameState, commandType?: string) {
    this.db.prepare('INSERT INTO undo(gameId,state,at) VALUES(?,?,?)').run(state.id, JSON.stringify({ state, commandType }), Date.now());
    this.db.prepare('DELETE FROM undo WHERE gameId=? AND id NOT IN (SELECT id FROM undo WHERE gameId=? ORDER BY id DESC LIMIT 100)').run(state.id, state.id);
  }
  popUndo(gameId: string): { state: GameState; commandType?: string } | null {
    const row = this.db.prepare('SELECT id,state FROM undo WHERE gameId=? ORDER BY id DESC LIMIT 1').get(gameId) as { id: number; state: string } | undefined;
    if (!row) return null;
    this.db.prepare('DELETE FROM undo WHERE id=?').run(row.id);
    const saved = JSON.parse(row.state);
    return saved.state ? saved : { state: saved };
  }
  putMedia(record: MediaRecord, path: string, gameId = 'live') { this.db.prepare('INSERT INTO media(id,record,path,gameId) VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record,path=excluded.path,gameId=excluded.gameId').run(record.id, JSON.stringify(record), path, gameId); }
  aliasMedia(gameId: string, sourceId: string, targetId: string) { this.db.prepare('INSERT INTO media_aliases VALUES(?,?,?) ON CONFLICT(gameId,sourceId) DO UPDATE SET targetId=excluded.targetId').run(gameId, sourceId, targetId); }
  resolveMediaId(gameId: string, id: string): string {
    let current = id; const seen = new Set<string>();
    for (let i = 0; i < 32; i++) { if (seen.has(current)) break; seen.add(current); const row = this.db.prepare('SELECT targetId FROM media_aliases WHERE gameId=? AND sourceId=?').get(gameId, current) as { targetId: string } | undefined; if (!row) break; current = row.targetId; }
    return current;
  }
  getMedia(id: string, gameId?: string): { record: MediaRecord; path: string } | null {
    const row = (gameId ? this.db.prepare('SELECT record,path FROM media WHERE id=? AND gameId=?').get(id, gameId) : this.db.prepare('SELECT record,path FROM media WHERE id=?').get(id)) as { record: string; path: string } | undefined;
    return row ? { record: JSON.parse(row.record), path: row.path } : null;
  }
  media(gameId?: string): MediaRecord[] { return ((gameId ? this.db.prepare('SELECT record FROM media WHERE gameId=?').all(gameId) : this.db.prepare('SELECT record FROM media').all()) as { record: string }[]).map(row => JSON.parse(row.record)); }
  removeMedia(id: string) { this.db.prepare('DELETE FROM media WHERE id=?').run(id); }
  backup(state: GameState, scenario: Scenario) {
    const id = randomBytes(10).toString('hex'); const at = Date.now();
    this.db.prepare('INSERT INTO backups VALUES(?,?,?,?,?)').run(id, state.id, JSON.stringify(state), JSON.stringify(scenario), at);
    return { id, at };
  }
  backups(gameId: string) { return this.db.prepare('SELECT id,at FROM backups WHERE gameId=? ORDER BY at DESC LIMIT 100').all(gameId); }
  restore(gameId: string, id: string): { state: GameState; scenario: Scenario; at: number } | null {
    const row = this.db.prepare('SELECT state,scenario,at FROM backups WHERE gameId=? AND id=?').get(gameId, id) as { state: string; scenario: string; at: number } | undefined;
    return row ? { state: JSON.parse(row.state), scenario: JSON.parse(row.scenario), at: row.at } : null;
  }
  archive(state: GameState, scenario: Scenario) {
    const record = { id: state.id + ':' + state.startedAt, gameId: state.id, startedAt: state.startedAt, title: scenario.title, winnerIds: state.winnerIds, scores: state.teams.map(t => ({ id: t.id, name: t.name, score: t.score })), achievements: state.achievements };
    this.db.prepare('INSERT INTO history VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record').run(record.id, JSON.stringify(record));
  }
  history(gameId?: string) { return (this.db.prepare('SELECT record FROM history ORDER BY rowid DESC LIMIT 100').all() as { record: string }[]).map(row => JSON.parse(row.record)).filter(record => !gameId || record.gameId === gameId || record.id.startsWith(gameId + ':')); }
  close() { this.db.close(); }
}
