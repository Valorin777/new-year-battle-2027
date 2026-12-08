import { createShowServer } from '../server/index';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';

mkdirSync('.verification', { recursive: true });
const directory = mkdtempSync(resolve('.verification/e2e-'));
process.env.NYB_PUBLIC_URL = 'http://127.0.0.1:4267';
const show = createShowServer({ port: 4267, dataDir: directory, quiet: true, adminPassword: 'e2e-admin', hostPassword: 'e2e-host', tvPassword: 'e2e-tv', joinCode: '202727' });
await show.start(4267, '127.0.0.1');
console.log('E2E server ready at http://127.0.0.1:4267');
let stopping = false;
async function stop() {
  if (stopping) return; stopping = true; await show.close();
  if (process.platform === 'darwin') execFileSync('/usr/bin/trash', [directory]);
  process.exit(0);
}
process.once('SIGINT', stop); process.once('SIGTERM', stop);
