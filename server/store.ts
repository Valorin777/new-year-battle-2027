import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import { createHash, randomBytes } from 'node:crypto';
import type { Actor, AuthSession, GameState, Scenario, MediaRecord } from '../shared/model';

const hash = (token: string) => createHash('sha256').update(token).digest('hex');
export class Store {
  readonly db: DatabaseSync;
  constructor(path: string) {
    mkdirSync(dirname(path), { recursive: true });
    this.db = new DatabaseSync(path);
    this.db.exec(`PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL; PRAGMA foreign_keys=ON;
      CREATE TABLE IF NOT EXISTS games(id TEXT PRIMARY KEY,state TEXT NOT NULL,scenario TEXT NOT NULL,updated INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY,actor TEXT NOT NULL,gameId TEXT NOT NULL,expires INTEGER NOT NULL,revoked INTEGER NOT NULL DEFAULT 0);
      CREATE TABLE IF NOT EXISTS commands(gameId TEXT NOT NULL,actorId TEXT NOT NULL,eventId TEXT NOT NULL,result TEXT NOT NULL,at INTEGER NOT NULL,PRIMARY KEY(gameId,actorId,eventId));
      CREATE TABLE IF NOT EXISTS undo(id INTEGER PRIMARY KEY AUTOINCREMENT,gameId TEXT NOT NULL,state TEXT NOT NULL,at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS media(id TEXT PRIMARY KEY,record TEXT NOT NULL,path TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS backups(id TEXT PRIMARY KEY,gameId TEXT NOT NULL,state TEXT NOT NULL,scenario TEXT NOT NULL,at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history(id TEXT PRIMARY KEY,record TEXT NOT NULL);
    `);
  }
  load(id: string): { state: GameState; scenario: Scenario } | null {
    const row = this.db.prepare('SELECT state,scenario FROM games WHERE id=?').get(id) as { state: string; scenario: string } | undefined;
    return row ? { state: JSON.parse(row.state), scenario: JSON.parse(row.scenario) } : null;
  }
  save(state: GameState, scenario: Scenario) {
    this.db.prepare('INSERT INTO games VALUES(?,?,?,?) ON CONFLICT(id) DO UPDATE SET state=excluded.state,scenario=excluded.scenario,updated=excluded.updated').run(state.id, JSON.stringify(state), JSON.stringify(scenario), Date.now());
  }
  transaction<T>(fn: () => T): T {
    this.db.exec('BEGIN IMMEDIATE');
    try { const result = fn(); this.db.exec('COMMIT'); return result; } catch (error) { this.db.exec('ROLLBACK'); throw error; }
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
  pushUndo(state: GameState) {
    this.db.prepare('INSERT INTO undo(gameId,state,at) VALUES(?,?,?)').run(state.id, JSON.stringify(state), Date.now());
    this.db.prepare('DELETE FROM undo WHERE gameId=? AND id NOT IN (SELECT id FROM undo WHERE gameId=? ORDER BY id DESC LIMIT 100)').run(state.id, state.id);
  }
  popUndo(gameId: string): GameState | null {
    const row = this.db.prepare('SELECT id,state FROM undo WHERE gameId=? ORDER BY id DESC LIMIT 1').get(gameId) as { id: number; state: string } | undefined;
    if (!row) return null;
    this.db.prepare('DELETE FROM undo WHERE id=?').run(row.id);
    return JSON.parse(row.state);
  }
  putMedia(record: MediaRecord, path: string) { this.db.prepare('INSERT INTO media VALUES(?,?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record,path=excluded.path').run(record.id, JSON.stringify(record), path); }
  getMedia(id: string): { record: MediaRecord; path: string } | null {
    const row = this.db.prepare('SELECT record,path FROM media WHERE id=?').get(id) as { record: string; path: string } | undefined;
    return row ? { record: JSON.parse(row.record), path: row.path } : null;
  }
  media(): MediaRecord[] { return (this.db.prepare('SELECT record FROM media').all() as { record: string }[]).map(row => JSON.parse(row.record)); }
  removeMedia(id: string) { this.db.prepare('DELETE FROM media WHERE id=?').run(id); }
  backup(state: GameState, scenario: Scenario) {
    const id = randomBytes(10).toString('hex'); const at = Date.now();
    this.db.prepare('INSERT INTO backups VALUES(?,?,?,?,?)').run(id, state.id, JSON.stringify(state), JSON.stringify(scenario), at);
    return { id, at };
  }
  backups(gameId: string) { return this.db.prepare('SELECT id,at FROM backups WHERE gameId=? ORDER BY at DESC LIMIT 100').all(gameId); }
  restore(gameId: string, id: string): { state: GameState; scenario: Scenario } | null {
    const row = this.db.prepare('SELECT state,scenario FROM backups WHERE gameId=? AND id=?').get(gameId, id) as { state: string; scenario: string } | undefined;
    return row ? { state: JSON.parse(row.state), scenario: JSON.parse(row.scenario) } : null;
  }
  archive(state: GameState, scenario: Scenario) {
    const record = { id: state.id + ':' + state.startedAt, startedAt: state.startedAt, title: scenario.title, winnerIds: state.winnerIds, scores: state.teams.map(t => ({ id: t.id, name: t.name, score: t.score })), achievements: state.achievements };
    this.db.prepare('INSERT INTO history VALUES(?,?) ON CONFLICT(id) DO UPDATE SET record=excluded.record').run(record.id, JSON.stringify(record));
  }
  history() { return (this.db.prepare('SELECT record FROM history ORDER BY rowid DESC LIMIT 100').all() as { record: string }[]).map(row => JSON.parse(row.record)); }
  close() { this.db.close(); }
}
