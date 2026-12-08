/** Authenticated push carries revision numbers only. Views still pass through the role-filtered API. */
export function watchRevisions(url: string, headers: HeadersInit, onRevision: (revision: number) => void, onConnection: (connected: boolean) => void): () => void {
  let closed = false;
  let controller: AbortController | null = null;
  let reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let retry: ReturnType<typeof setTimeout> | null = null;
  let idle: ReturnType<typeof setTimeout> | null = null;
  let failures = 0;
  const clearIdle = () => { if (idle) clearTimeout(idle); idle = null; };
  const armIdle = () => {
    clearIdle();
    idle = setTimeout(() => { controller?.abort(); void reader?.cancel().catch(() => {}); }, 45_000);
  };
  const run = async () => {
    if (closed) return;
    controller = new AbortController(); armIdle();
    try {
      const requestHeaders = new Headers(headers); requestHeaders.set('Accept', 'text/event-stream');
      const response = await fetch(url, { headers: requestHeaders, signal: controller.signal, cache: 'no-store' });
      if (!response.ok || !response.headers.get('Content-Type')?.includes('text/event-stream') || !response.body) throw new Error('Revision stream unavailable');
      reader = response.body.getReader();
      if (closed) { await reader.cancel(); return; }
      onConnection(true);
      const decoder = new TextDecoder(); let buffer = '';
      while (!closed) {
        const chunk = await reader.read();
        if (chunk.done) break;
        armIdle(); failures = 0;
        buffer = (buffer + decoder.decode(chunk.value, { stream: true })).replaceAll('\r\n', '\n');
        if (buffer.length > 65_536) throw new Error('Revision event is too large');
        let boundary: number;
        while ((boundary = buffer.indexOf('\n\n')) >= 0) {
          const event = buffer.slice(0, boundary); buffer = buffer.slice(boundary + 2);
          const lines = event.split('\n');
          if (!lines.some(line => line === 'event: state')) continue;
          const data = lines.filter(line => line.startsWith('data:')).map(line => line.slice(5).trimStart()).join('\n');
          try {
            const value = JSON.parse(data) as { revision?: unknown };
            if (Number.isSafeInteger(value.revision) && (value.revision as number) >= 0 && !closed) onRevision(value.revision as number);
          } catch { /* A malformed notification never changes game state. */ }
        }
      }
    } catch { /* Conditional polling remains available while push reconnects. */ }
    finally {
      clearIdle();
      try { await reader?.cancel(); } catch {}
      reader = null; controller = null;
      if (!closed) {
        onConnection(false);
        retry = setTimeout(() => { retry = null; void run(); }, Math.min(500 * 2 ** failures++, 8000));
      }
    }
  };
  void run();
  return () => {
    if (closed) return;
    closed = true; clearIdle(); if (retry) clearTimeout(retry);
    controller?.abort(); void reader?.cancel().catch(() => {});
  };
}
