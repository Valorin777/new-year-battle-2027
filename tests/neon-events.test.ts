import { EventEmitter } from 'node:events';
import { expect, it } from 'vitest';
import { createNeonRevisionHub } from '../server/neon-events';
import type { RevisionSignal } from '../cloud/handler';

class ProtocolClient extends EventEmitter {
  ended = 0;
  statements: string[] = [];
  async connect() {}
  async query(statement: string) { this.statements.push(statement); }
  async end() { this.ended++; this.emit('end'); }
}

it('shares one LISTEN connection, filters notifications and closes only after the final subscriber', async () => {
  const clients: ProtocolClient[] = [];
  const subscribe = createNeonRevisionHub(() => { const client = new ProtocolClient(); clients.push(client); return client; });
  const received: RevisionSignal[][] = [[], [], []];
  const stop = await Promise.all(received.map(messages => subscribe(event => messages.push(event))));
  expect(clients).toHaveLength(1); expect(clients[0].statements).toEqual(['LISTEN "new-year-live"']);
  clients[0].emit('notification', { channel: 'other', payload: '{"revision":1}' });
  clients[0].emit('notification', { channel: 'new-year-live', payload: 'invalid' });
  clients[0].emit('notification', { channel: 'new-year-live', payload: '{"revision":7,"privateAnswer":"never forwarded"}' });
  expect(received).toEqual([[{ revision: 7 }], [{ revision: 7 }], [{ revision: 7 }]]);
  stop[0](); stop[1](); expect(clients[0].ended).toBe(0); stop[2](); expect(clients[0].ended).toBe(1); stop[2](); expect(clients[0].ended).toBe(1);
});

it('signals reconnect on a lost listener and opens a fresh direct connection for the next subscription', async () => {
  const clients: ProtocolClient[] = []; const received: RevisionSignal[] = [];
  const subscribe = createNeonRevisionHub(() => { const client = new ProtocolClient(); clients.push(client); return client; });
  const stop = await subscribe(event => received.push(event));
  clients[0].emit('error', new Error('simulated network loss'));
  expect(received).toEqual([{ reconnect: true }]); expect(clients[0].ended).toBe(1);
  const next = await subscribe(event => received.push(event)); expect(clients).toHaveLength(2);
  stop(); expect(clients[1].ended).toBe(0); next(); expect(clients[1].ended).toBe(1);
});
