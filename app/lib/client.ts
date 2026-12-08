import type { Actor, AuthSession, CommandEnvelope, CommandResult, ConnectionState, GameCommand, GameView, ShowClient } from '../../shared/model';
import { getDefaultServerUrl, apiUrl } from './backend';

export const SESSION_KEY = 'nyb2027.session.v1';
export const REHEARSAL_SESSION_KEY = 'nyb2027.rehearsal-session.v1';
export const TV_SESSION_KEY = 'nyb2027.tv-session.v1';
export const STAFF_SESSION_KEY = 'nyb2027.staff-session.v2';
export const PLAYER_SESSION_KEY = 'nyb2027.player-session.v2';
export type SavedSession = AuthSession & { serverUrl: string; local?: boolean };
export function saveSession(session: SavedSession) {
  if (session.actor.role === 'tv') sessionStorage.setItem(TV_SESSION_KEY, JSON.stringify(session));
  else if (session.local) localStorage.setItem(REHEARSAL_SESSION_KEY, JSON.stringify(session));
  else {
    const staff = ['admin', 'host'].includes(session.actor.role);
    localStorage.setItem(staff ? STAFF_SESSION_KEY : PLAYER_SESSION_KEY, JSON.stringify(session));
    if (staff) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }
}
export function readRoleSession(kind: 'staff' | 'player'): SavedSession | null {
  for (const key of [kind === 'staff' ? STAFF_SESSION_KEY : PLAYER_SESSION_KEY, SESSION_KEY]) {
    try { const s = JSON.parse(localStorage.getItem(key) || 'null') as SavedSession | null; if (s && !s.local && s.expiresAt > Date.now() && typeof s.token === 'string' && (kind === 'staff' ? ['admin','host'].includes(s.actor.role) : ['captain','spectator'].includes(s.actor.role))) return s; } catch {}
  }
  return null;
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
  getServerUrl = () => getDefaultServerUrl();
  mediaUrl = (id: string) => apiUrl(this.getServerUrl(), `/api/media/${encodeURIComponent(id)}`);
  command = async (): Promise<CommandResult> => ({ ok: false, error: 'Сначала подключитесь к шоу.' });
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers); if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
    const response = await fetch(apiUrl(this.getServerUrl(), path), { ...init, headers });
    if (!response.ok) throw new Error('Не удалось подключиться к игре. Повторите через несколько секунд.');
    return await response.json();
  }
  disconnect() {}
}
