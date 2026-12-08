import { afterEach, expect, it, vi } from 'vitest';
import { watchRevisions } from '../app/lib/revision-stream';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('reads fragmented revision events with authentication, ignores invalid data and closes the reader', async () => {
  vi.useFakeTimers();
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const cancel = vi.fn();
  const fetcher = vi.fn<typeof fetch>(async () => new Response(new ReadableStream({ start(c) { stream = c; }, cancel }), { headers: { 'Content-Type': 'text/event-stream; charset=utf-8' } }));
  vi.stubGlobal('fetch', fetcher);
  const revision = vi.fn(); const connection = vi.fn();
  const stop = watchRevisions('https://show.example/api/events', { Authorization: 'Bearer private-token', 'X-Show-Client': 'device' }, revision, connection);
  await vi.advanceTimersByTimeAsync(0);
  const encoder = new TextEncoder();
  for (const fragment of [': heartbeat\r', '\n\r\nevent: state\r\ndata: {"revi', 'sion":12}\r\n\r', '\nevent: state\ndata: {"revision":-1}\n\nevent: state\ndata: broken\n\nevent: other\ndata: {"revision":13}\n\nevent: state\ndata: {"revision":14}\n\n']) stream.enqueue(encoder.encode(fragment));
  await vi.advanceTimersByTimeAsync(0);
  expect(revision.mock.calls).toEqual([[12], [14]]);
  const headers = new Headers(fetcher.mock.calls[0][1]?.headers);
  expect(headers.get('Authorization')).toBe('Bearer private-token');
  expect(headers.get('X-Show-Client')).toBe('device');
  expect(String(fetcher.mock.calls[0][0])).not.toContain('private-token');
  stop(); await vi.advanceTimersByTimeAsync(60_000);
  expect(cancel).toHaveBeenCalledOnce(); expect(fetcher).toHaveBeenCalledOnce();
  expect(connection.mock.calls).toEqual([[true]]);
});

it('reconnects a failed stream after 500ms and never reconnects after disconnect', async () => {
  vi.useFakeTimers();
  const fetcher = vi.fn<typeof fetch>().mockRejectedValueOnce(new Error('Network unavailable')).mockImplementation(async () => new Response(new ReadableStream({}), { headers: { 'Content-Type': 'text/event-stream' } }));
  vi.stubGlobal('fetch', fetcher);
  const connection = vi.fn();
  const stop = watchRevisions('https://show.example/api/events', {}, vi.fn(), connection);
  await vi.advanceTimersByTimeAsync(499);
  expect(fetcher).toHaveBeenCalledOnce(); expect(connection).toHaveBeenLastCalledWith(false);
  await vi.advanceTimersByTimeAsync(1);
  expect(fetcher).toHaveBeenCalledTimes(2); expect(connection).toHaveBeenLastCalledWith(true);
  stop(); await vi.advanceTimersByTimeAsync(60_000);
  expect(fetcher).toHaveBeenCalledTimes(2);
});
