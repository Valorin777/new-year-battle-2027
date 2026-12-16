import { io, type Socket } from 'socket.io-client';
import type { Actor, CommandEnvelope, CommandResult, ConnectionState, GameCommand, GameView, ShowClient } from '../../shared/model';
import { randomId } from '../../shared/id';
import type { SavedSession } from './client';

export class SocketShowClient implements ShowClient {
  private view: GameView | null = null;
  private actor: Actor | null;
  private connection: ConnectionState = { status: 'connecting', error: null };
  private listeners = new Set<() => void>();
  private socket: Socket;
  private pending = new Set<string>();
  private lastCommand = new Map<string, number>();
  constructor(private session: SavedSession, preview = false) {
    this.actor = session.actor;
    this.socket = io(session.serverUrl || location.origin, {
      auth: { token: session.token, preview }, reconnectionDelay: 500, reconnectionDelayMax: 2000,
      timeout: 6000, transports: ['websocket', 'polling'],
    });
    this.socket.on('view', (view: GameView) => {
      if (this.view && view.id === this.view.id && view.revision < this.view.revision) return;
      this.view = view;
      if (this.actor?.teamId) {
        const team = view.teams.find(t => t.id === this.actor!.teamId);
        this.actor = { ...this.actor, role: team?.captainId === this.actor.id ? 'captain' : 'spectator' };
      }
      this.connection = { status: 'online', error: null }; this.notify();
    });
    this.socket.on('connect', () => { this.connection = { status: 'online', error: null }; this.notify(); });
    this.socket.on('disconnect', () => { this.connection = { status: 'offline', error: 'Связь потеряна. Переподключаемся…' }; this.notify(); });
    this.socket.on('connect_error', (error: Error) => { this.connection = { status: 'offline', error: error.message === 'AUTH_REQUIRED' ? 'Сессия недействительна. Войдите заново.' : 'Сервер недоступен. Проверьте Wi-Fi и адрес подключения.' }; this.notify(); });
    this.socket.on('revoked', () => { this.connection = { status: 'offline', revoked: true, error: 'Доступ к этой сессии отозван ведущим.' }; this.socket.disconnect(); this.notify(); });
  }
  private notify() { for (const listener of this.listeners) listener(); }
  getView = () => this.view;
  getActor = () => this.actor;
  getConnection = () => this.connection;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getToken = () => this.session.token;
  getServerUrl = () => this.session.serverUrl || location.origin;
  mediaUrl = (id: string) => `${this.getServerUrl()}/api/media/${encodeURIComponent(id)}`;
  async command(command: GameCommand): Promise<CommandResult> {
    if (!this.socket.connected) return { ok: false, code: 'OFFLINE', error: 'Нет связи с сервером. Дождитесь переподключения.' };
    const key = command.type + (command.teamId || '');
    const now = performance.now();
    const guarded = !['audioClaim', 'audioReady', 'audioEnded'].includes(command.type);
    if (guarded && (this.pending.has(key) || now - (this.lastCommand.get(key) || -1000) < 220)) return { ok: false, code: 'BUSY', error: 'Команда уже отправлена.' };
    if (guarded) { this.pending.add(key); this.lastCommand.set(key, now); }
    const envelope: CommandEnvelope = { id: randomId(), command };
    if (!['buzz', 'submitAnswer', 'reaction', 'audioClaim', 'audioReady', 'audioEnded', 'ready'].includes(command.type)) envelope.expectedRevision = this.view?.revision;
    try {
      const result = await this.socket.timeout(6000).emitWithAck('command', envelope) as CommandResult;
      if (result.view && (!this.view || result.view.id !== this.view.id || result.view.revision >= this.view.revision)) { this.view = result.view; this.notify(); }
      return result;
    } catch { return { ok: false, code: 'TIMEOUT', error: 'Нет подтверждения сервера. Проверьте состояние игры перед повтором.' }; }
    finally { if (guarded) this.pending.delete(key); }
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers); headers.set('Authorization', `Bearer ${this.session.token}`);
    if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
    const response = await fetch(`${this.getServerUrl()}${path}`, { ...init, headers });
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      throw new Error(body?.error || `Ошибка сервера (${response.status}).`);
    }
    if (response.status === 204) return undefined as T;
    return (response.headers.get('content-type')?.includes('application/json') ? await response.json() : await response.blob()) as T;
  }
  disconnect() { this.socket.removeAllListeners(); this.socket.disconnect(); this.listeners.clear(); }
}

