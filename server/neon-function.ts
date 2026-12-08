import { Client, Pool } from 'pg';
import { attachDatabasePool } from '@neon/functions';
import { createCloudHandler } from '../cloud/handler';
import { createPostgresRepository } from './neon-repository';
import { createNeonObjectStorage } from './neon-storage';
import { createNeonRevisionHub } from './neon-events';

function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error('Missing backend environment variable: ' + name);
  return value;
}

function databaseURL(name: string): string {
  const url = new URL(required(name));
  // This deployment has its own database on an isolated branch; never use inherited neondb.
  const database = process.env.NYB_DATABASE_NAME || 'nyb2027';
  if (!/^[a-zA-Z0-9_]{1,63}$/.test(database)) throw new Error('Invalid NYB_DATABASE_NAME.');
  url.pathname = '/' + database;
  url.searchParams.set('sslmode', 'verify-full');
  return url.href;
}

// Neon injects these branch-scoped credentials. Nothing is seeded or migrated at startup.
const pool = new Pool({
  connectionString: databaseURL('DATABASE_URL'),
  max: 5,
  connectionTimeoutMillis: 10_000,
  idleTimeoutMillis: 30_000,
  query_timeout: 15_000,
  allowExitOnIdle: true,
  application_name: 'new-year-battle-2027',
});
attachDatabasePool(pool, { onUnexpectedError: () => { console.error('DATABASE_POOL_UNAVAILABLE'); } });

const objects = createNeonObjectStorage({
  endpoint: required('AWS_ENDPOINT_URL_S3'),
  region: required('AWS_REGION'),
  accessKeyId: required('AWS_ACCESS_KEY_ID'),
  secretAccessKey: required('AWS_SECRET_ACCESS_KEY'),
  bucket: process.env.NYB_MEDIA_BUCKET || 'nyb-media',
});
const repository = createPostgresRepository(async (text, parameters) => (await pool.query(text, parameters)).rows, objects);
const subscribe = createNeonRevisionHub(() => new Client({
  connectionString: databaseURL('DATABASE_URL_UNPOOLED'),
  connectionTimeoutMillis: 10_000,
  keepAlive: true,
  application_name: 'new-year-battle-2027-events',
}));

// The same authoritative SQL/CAS handler serves native Neon URLs and the optional API prefix.
// Each isolate reuses its own small pool; game state, leases, deduplication and timers live in Postgres.
export default {
  fetch: createCloudHandler(repository, {
    frontendURL: process.env.NYB_FRONTEND_URL || 'https://valorin777.github.io/new-year-battle-2027/',
    joinCode: process.env.NYB_JOIN_CODE || '202727',
    allowedOrigins: (process.env.NYB_ALLOWED_ORIGINS || '').split(',').map(s => s.trim()).filter(Boolean),
    enableDeezer: process.env.NYB_ENABLE_DEEZER === 'true',
    openAdmin: process.env.NYB_OPEN_ADMIN === 'true',
    subscribe,
  }),
};
