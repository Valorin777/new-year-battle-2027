import { afterEach, expect, it, vi } from 'vitest';
vi.mock('../app/lib/backend', () => ({ apiUrl: (server: string, path: string) => server + path }));
import { ReadOnlyShowSource } from '../app/lib/readonly-client';
afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });
it('loads protected tour materials without polling, saving sessions or forwarding commands', async () => {
  vi.useFakeTimers(); const fetcher = vi.fn<typeof fetch>(async () => Response.json({ title: 'Show' })); vi.stubGlobal('fetch', fetcher);
  const source = new ReadOnlyShowSource({ token: 'private-test-token', actor: { id: 'organizer', role: 'admin', name: 'Organizer' }, gameId: 'live', expiresAt: 9999999999999, serverUrl: 'https://show.example' });
  await vi.advanceTimersByTimeAsync(30_000); expect(fetcher).not.toHaveBeenCalled();
  expect((await source.command()).ok).toBe(false); expect(fetcher).not.toHaveBeenCalled();
  await expect(source.request('/api/command', { method: 'POST' })).rejects.toThrow();
  await expect(source.request('/api/view')).rejects.toThrow(); expect(fetcher).not.toHaveBeenCalled();
  expect(await source.request('/api/tour/scenario')).toEqual({ title: 'Show' });
  const headers = new Headers(fetcher.mock.calls[0][1]?.headers); expect(headers.get('Authorization')).toBe('Bearer private-test-token'); expect(headers.get('X-Show-Preview')).toBe('1');
  await vi.advanceTimersByTimeAsync(30_000); expect(fetcher).toHaveBeenCalledOnce(); source.disconnect();
});
