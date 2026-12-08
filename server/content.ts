import { createDecipheriv } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { Scenario } from '../shared/model';
import { rehearsalScenario } from '../engine/rehearsal-content';
import { validateScenario } from './content-validation';

/** Real answers are encrypted in public source and never imported by the client. */
function loadPrivateScenario(): Scenario | null {
  const keyPath = resolve(process.env.NYB_CONTENT_KEY_FILE || '.local/content.key');
  if (!process.env.NYB_CONTENT_KEY && !existsSync(keyPath)) return null;
  const key = Buffer.from(process.env.NYB_CONTENT_KEY || readFileSync(keyPath, 'utf8').trim(), 'hex');
  const pack = JSON.parse(readFileSync(new URL('./private-pack.enc.json', import.meta.url), 'utf8'));
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(pack.iv, 'base64'));
  decipher.setAuthTag(Buffer.from(pack.tag, 'base64'));
  const plain = Buffer.concat([decipher.update(Buffer.from(pack.data, 'base64')), decipher.final()]).toString('utf8');
  return validateScenario(JSON.parse(plain));
}
const privateScenario = loadPrivateScenario();
export const hasPrivateQuestionPack = privateScenario !== null;
export const defaultScenario: Scenario = privateScenario || { ...structuredClone(rehearsalScenario), title: 'Новогодний баттл — добавьте свой сценарий' };
defaultScenario.settings.autopilot = true;
