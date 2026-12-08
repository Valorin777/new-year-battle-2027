import { afterEach, expect, it, vi } from 'vitest';
import { createGame, viewFor } from '../engine';
import { rehearsalScenario } from '../engine/rehearsal-content';
import type { Actor, GameView, ServerHealth } from '../shared/model';

vi.mock('../app/lib/backend', () => ({
  apiUrl: (server: string, path: string) => server + path,
  getLiveConfig: () => ({}),
  isNeonServer: () => false,
}));
import { CloudShowClient } from '../app/lib/cloud-client';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('retries an unread response without caching its ETag, then permits conditional reads', async () => {
  vi.useFakeTimers();
  const events = new EventTarget();
  vi.stubGlobal('addEventListener', events.addEventListener.bind(events));
  vi.stubGlobal('removeEventListener', events.removeEventListener.bind(events));
  vi.stubGlobal('navigator', { onLine: true });
  const actor: Actor = { id: 'organizer', role: 'admin', name: 'Organizer' };
  const state = createGame(rehearsalScenario, 'live', 'live'); state.revision = 7;
  const health: ServerHealth = { online: true, tvConnected: false, tvAudioReady: false, hostCount: 1, captainCount: 0, serverTime: Date.now(), missingMedia: 0, readyQuestions: 36, totalQuestions: 36 };
  const view: GameView = viewFor(state, rehearsalScenario, actor, health);
  const conditions: (string | null)[] = [];
  vi.stubGlobal('fetch', vi.fn<typeof fetch>(async (input, init) => {
    if (!String(input).endsWith('/api/view')) return Response.json({ ok: true });
    const condition = new Headers(init?.headers).get('If-None-Match');
    conditions.push(condition);
    if (conditions.length === 1) return new Response('{"id":', { status: 200, headers: { ETag: '"7"', 'Content-Type': 'application/json' } });
    if (condition === '"7"') return new Response(null, { status: 304, headers: { ETag: '"7"' } });
    return Response.json(view, { headers: { ETag: '"7"' } });
  }));
  const client = new CloudShowClient({ token: 'test-token', actor, gameId: 'live', expiresAt: Date.now() + 60_000, serverUrl: 'https://show.example' });
  try {
    await new Promise<void>(resolve => {
      const unsubscribe = client.subscribe(() => {
        if (client.getConnection().status === 'offline') { unsubscribe(); resolve(); }
      });
    });
    expect(client.getView()).toBeNull();
    await vi.advanceTimersByTimeAsync(2500);
    expect(conditions).toEqual([null, null]);
    expect(client.getConnection().status).toBe('online');
    expect(client.getView()?.revision).toBe(7);
    await vi.advanceTimersByTimeAsync(2500);
    expect(conditions).toEqual([null, null, '"7"']);
    expect(client.getConnection().status).toBe('online');
    expect(client.getView()?.revision).toBe(7);
  } finally { client.disconnect(); }
});
