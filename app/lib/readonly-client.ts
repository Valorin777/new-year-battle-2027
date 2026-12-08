import type { CommandResult, ConnectionState, ShowClient } from '../../shared/model';
import { apiUrl } from './backend';
import type { SavedSession } from './client';

/** Supplies protected materials to the local tour, without a live connection or commands. */
export class ReadOnlyShowSource implements ShowClient {
  private connection: ConnectionState = { status: 'online', error: null };
  private aborts = new Set<AbortController>();
  getView = () => null;
  getActor = () => this.session.actor;
  getConnection = () => this.connection;
  subscribe = () => () => {};
  getToken = () => this.session.token;
  getServerUrl = () => this.session.serverUrl;
  mediaUrl = (id: string) => apiUrl(this.session.serverUrl, `/api/media/${encodeURIComponent(id)}`);
  constructor(private session: SavedSession) {}
  command = async (): Promise<CommandResult> => ({ ok: false, code: 'READ_ONLY', error: 'Этот просмотр не управляет настоящей игрой.' });
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    if ((init.method || 'GET').toUpperCase() !== 'GET' || path !== '/api/tour/scenario' && !path.startsWith('/api/media/')) throw new Error('В просмотре доступны только материалы шоу.');
    const controller = new AbortController(); this.aborts.add(controller);
    const timer = setTimeout(() => controller.abort(), 15_000);
    try {
      const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${this.session.token}`); headers.set('X-Show-Client', 'tour-readonly-source'); headers.set('X-Show-Preview', '1');
      const response = await fetch(apiUrl(this.session.serverUrl, path), { ...init, headers, signal: init.signal || controller.signal });
      if (!response.ok) throw new Error('Не удалось загрузить материалы просмотра. Попробуйте ещё раз.');
      return await (response.headers.get('Content-Type')?.includes('application/json') ? response.json() : response.blob()) as T;
    } finally { clearTimeout(timer); this.aborts.delete(controller); }
  }
  disconnect() { this.aborts.forEach(c => c.abort()); this.aborts.clear(); }
}
