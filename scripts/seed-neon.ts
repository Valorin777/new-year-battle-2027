import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Pool } from 'pg';
import { createGame } from '../engine';
import { scenarioSchema } from '../shared/schema';

// First installation only. Operator inputs and credentials stay outside Git.
// Refuses to replace an existing show, sessions, media or any user data.
const access = JSON.parse(readFileSync(process.env.NYB_NEON_ACCESS_PATH || '.local/neon-access.json', 'utf8'));
const url = new URL(access.databaseUrl);
if (!/^\/nyb2027(?:qa)?$/.test(url.pathname)) throw new Error('Expected a dedicated show database.');
url.searchParams.set('sslmode', 'verify-full');
const pool = new Pool({ connectionString: url.toString(), max: 1 });
try {
  if (process.argv.includes('--schema')) {
    const tables = await pool.query("select table_name from information_schema.tables where table_schema='public' and table_name like 'nyb_%'");
    if (tables.rowCount) throw new Error('Schema already exists. Review migrations separately.');
    await pool.query(readFileSync('cloud/neon-schema.sql', 'utf8'));
    console.log('Created the private show schema in the empty dedicated database.');
  } else {
    const scenario = scenarioSchema.parse(JSON.parse(readFileSync('.local/private-scenario.json', 'utf8')));
    const staff = JSON.parse(readFileSync('.local/live-access.json', 'utf8'));
    const media = JSON.parse(readFileSync('.local/neon-media-upload.json', 'utf8'));
    const entries = Array.isArray(media) ? media : media.files;
    if (!Array.isArray(entries) || entries.length !== 41 || entries.some((m: { verified?: boolean }) => !m.verified)) throw new Error('All 41 private audio uploads must be verified first.');
    const state = createGame(scenario, 'live', 'live');
    await pool.query('begin');
    try {
      const current = await pool.query('select id from public.nyb_games');
      if (current.rowCount) throw new Error('A show already exists. Existing data was preserved.');
      await pool.query('insert into public.nyb_games(id,state,scenario,revision) values($1,$2,$3,0)', ['live', JSON.stringify(state), JSON.stringify(scenario)]);
      for (const session of staff.sessions) await pool.query('insert into public.nyb_sessions(token_hash,actor,game_id,expires_at) values($1,$2,$3,$4)', [createHash('sha256').update(session.token).digest('hex'), JSON.stringify(session.actor), 'live', session.expiresAt]);
      for (const entry of entries) await pool.query('insert into public.nyb_media(game_id,id,record,source) values($1,$2,$3,$4)', ['live', entry.record.id, JSON.stringify(entry.record), JSON.stringify(entry.source)]);
      await pool.query('commit');
      console.log('Seeded a fresh live show: 36 questions, 41 audio files, 2 staff links; no game started.');
    } catch (error) { await pool.query('rollback'); throw error; }
  }
} finally { await pool.end(); }
