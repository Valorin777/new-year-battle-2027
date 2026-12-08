import type { Actor, AuthSession, CommandEnvelope, CommandResult, ConnectionState, GameCommand, GameView, ShowClient } from '../../shared/model';

export const SESSION_KEY = 'nyb2027.session.v1';
export const REHEARSAL_SESSION_KEY = 'nyb2027.rehearsal-session.v1';
export const TV_SESSION_KEY = 'nyb2027.tv-session.v1';
export type SavedSession = AuthSession & { serverUrl: string; local?: boolean };
export function saveSession(session: SavedSession) {
  if (session.actor.role === 'tv') sessionStorage.setItem(TV_SESSION_KEY, JSON.stringify(session));
  else localStorage.setItem(session.local ? REHEARSAL_SESSION_KEY : SESSION_KEY, JSON.stringify(session));
}
export function readTVSession(): SavedSession | null {
  try { const s = JSON.parse(sessionStorage.getItem(TV_SESSION_KEY) || 'null'); return s && s.expiresAt > Date.now() ? s : null; } catch { return null; }
}
export function readSession(local = false): SavedSession | null {
  try { const s = JSON.parse(localStorage.getItem(local ? REHEARSAL_SESSION_KEY : SESSION_KEY) || 'null'); return s && s.expiresAt > Date.now() && typeof s.token === 'string' ? s : null; } catch { return null; }
}
export class EmptyClient implements ShowClient {
  private connection: ConnectionState = { status: 'offline', error: null };
  getView = () => null; getActor = () => null;
  getConnection = () => this.connection;
  subscribe = () => () => {}; getToken = () => null;
  getServerUrl = () => location.hostname.endsWith('github.io') ? '' : location.origin;
  mediaUrl = (id: string) => `${this.getServerUrl()}/api/media/${encodeURIComponent(id)}`;
  command = async (): Promise<CommandResult> => ({ ok: false, error: 'Сначала подключитесь к шоу.' });
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers); if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
    const response = await fetch(`${this.getServerUrl()}${path}`, { ...init, headers });
    if (!response.ok) throw new Error('Сервер недоступен. Откройте репетицию или подключитесь к локальному шоу.');
    return await response.json();
  }
  disconnect() {}
}
