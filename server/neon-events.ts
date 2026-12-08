import type { RevisionSignal, RevisionSubscribe } from '../cloud/handler';

export interface RevisionClient {
  connect(): Promise<unknown>;
  query(text: string): Promise<unknown>;
  end(): Promise<void>;
  on(event: 'notification', callback: (message: { channel: string; payload?: string }) => void): unknown;
  on(event: 'error' | 'end', callback: () => void): unknown;
}

/** One direct LISTEN connection per active isolate, released when the last HTTP stream closes. */
export function createNeonRevisionHub(createClient: () => RevisionClient): RevisionSubscribe {
  const listeners = new Set<(event: RevisionSignal) => void>();
  let connection: RevisionClient | null = null;
  let opening: Promise<void> | null = null;
  let listening = false;
  const emit = (event: RevisionSignal) => {
    for (const listener of [...listeners]) { try { listener(event); } catch { /* One disconnected stream must not affect other devices. */ } }
  };
  function close(client: RevisionClient) {
    if (connection !== client) return;
    connection = null; listening = false;
    void client.end().catch(() => {});
  }
  function lost(client: RevisionClient) {
    if (connection !== client) return;
    close(client);
    emit({ reconnect: true });
    listeners.clear();
  }
  async function ensure(): Promise<void> {
    if (opening) return opening;
    if (connection && listening) return;
    const client = createClient(); connection = client;
    client.on('notification', message => {
      if (connection !== client || message.channel !== 'new-year-live') return;
      try {
        const value = JSON.parse(message.payload || '{}') as { revision?: unknown };
        if (typeof value.revision === 'number' && Number.isSafeInteger(value.revision) && value.revision >= 0) emit({ revision: value.revision });
      } catch { /* Unrelated or malformed database notifications are ignored. */ }
    });
    client.on('error', () => lost(client));
    client.on('end', () => lost(client));
    opening = (async () => {
      try {
        await client.connect();
        await client.query('LISTEN "new-year-live"');
        if (connection !== client) throw new Error('Listener disconnected.');
        listening = true;
      } catch {
        lost(client);
        throw Object.assign(new Error('Мгновенные обновления временно недоступны. Игра продолжит обновляться автоматически.'), { code: 'EVENTS_UNAVAILABLE', status: 503 });
      } finally { opening = null; }
    })();
    return opening;
  }
  return async listener => {
    if (listeners.size >= 100) throw Object.assign(new Error('Слишком много подключений к эфиру.'), { code: 'RATE_LIMIT', status: 429 });
    listeners.add(listener);
    try { await ensure(); } catch (error) { listeners.delete(listener); throw error; }
    let active = true;
    return () => {
      if (!active) return; active = false; listeners.delete(listener);
      if (listeners.size === 0 && connection) close(connection);
    };
  };
}
