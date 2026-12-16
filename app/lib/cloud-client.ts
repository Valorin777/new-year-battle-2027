import type { RealtimeClient } from '@supabase/realtime-js';
import type { Actor, CommandEnvelope, CommandResult, ConnectionState, GameCommand, GameView, ShowClient } from '../../shared/model';
import { randomId } from '../../shared/id';
import { apiUrl, getLiveConfig, isNeonServer } from './backend';
import { watchRevisions } from './revision-stream';
import type { SavedSession } from './client';

/** Shared authoritative game over HTTPS; Realtime carries revision notifications only. */
export class CloudShowClient implements ShowClient {
  private view: GameView | null = null;
  private actor: Actor;
  private connection: ConnectionState = { status: 'connecting', error: null };
  private listeners = new Set<() => void>();
  private closed = false;
  private clientId = randomId();
  private timer: ReturnType<typeof setTimeout> | null = null;
  private fetching: Promise<void> | null = null;
  private refreshAgain = false;
  private realtime: RealtimeClient | null = null;
  private aborts = new Set<AbortController>();
  private pending = new Set<string>();
  private recent = new Map<string, number>();
  private etag: string | null = null;
  private stopEvents: (() => void) | null = null;
  private eventsConnected = false;
  constructor(private session: SavedSession, private preview = false) {
    this.actor = session.actor;
    const config = getLiveConfig();
    if (config.supabaseUrl && config.publishableKey) {
      void import('@supabase/realtime-js').then(({ RealtimeClient }) => {
        if (this.closed) return;
        this.realtime = new RealtimeClient(`${config.supabaseUrl}/realtime/v1`, { params: { apikey: config.publishableKey! }, reconnectAfterMs: tries => Math.min(500 * (tries + 1), 4000) });
        this.realtime.channel('new-year-live', { config: { broadcast: { self: false } } })
          .on('broadcast', { event: 'state' }, () => { void this.refresh(); }).subscribe();
      }).catch(() => { /* Conditional polling also works without the optional provider client. */ });
    }
    if (isNeonServer(session.serverUrl)) {
      this.stopEvents = watchRevisions(apiUrl(session.serverUrl, '/api/events'), this.headers(), revision => {
        if (!this.view || revision > this.view.revision) void this.refresh();
      }, connected => {
        this.eventsConnected = connected;
        if (!connected) { void this.refresh(); }
      });
    }
    addEventListener('offline', this.offline);
    addEventListener('online', this.online);
    addEventListener('pagehide', this.pagehide);
    void this.refresh();
  }
  private notify() { if (!this.closed) this.listeners.forEach(listener => listener()); }
  private offline = () => { this.connection = { status: 'offline', error: 'Связь потеряна. Переподключаемся…' }; this.notify(); };
  private online = () => { void this.refresh(); };
  private pagehide = () => { this.sendDisconnect(); };
  private headers(init?: HeadersInit): Headers {
    const headers = new Headers(init);
    headers.set('Authorization', `Bearer ${this.session.token}`);
    headers.set('X-Show-Client', this.clientId);
    headers.set('X-Show-Preview', this.preview ? '1' : '0');
    return headers;
  }
  private accept(view: GameView) {
    if (this.closed || this.view && view.id === this.view.id && view.revision < this.view.revision) return;
    this.view = view;
    if (this.actor.teamId) this.actor = { ...this.actor, role: view.teams.find(team => team.id === this.actor.teamId)?.captainId === this.actor.id ? 'captain' : 'spectator' };
    this.connection = { status: 'online', error: null }; this.notify();
  }
  private schedule() {
    if (this.closed) return;
    if (this.timer) clearTimeout(this.timer);
    const activeCaptain = this.actor.role === 'captain' && ['question-ready', 'playing', 'buzz-open', 'answering'].includes(this.view?.phase || '');
    const interval = this.actor.role === 'tv' && !this.preview ? 500 : activeCaptain && this.stopEvents && !this.eventsConnected ? 250 : 2500;
    this.timer = setTimeout(() => { void this.refresh(); }, interval);
  }
  private refresh(): Promise<void> {
    if (this.closed) return Promise.resolve();
    if (this.fetching) { this.refreshAgain = true; return this.fetching; }
    if (this.timer) clearTimeout(this.timer);
    const controller = new AbortController(); this.aborts.add(controller);
    const timeout = setTimeout(() => controller.abort(), 6500);
    this.fetching = (async () => {
      try {
        const headers = this.headers(); if (this.etag) headers.set('If-None-Match', this.etag);
        const response = await fetch(apiUrl(this.session.serverUrl, '/api/view'), { headers, signal: controller.signal, cache: 'no-store' });
        if (response.status === 304) { this.connection = { status: 'online', error: null }; this.notify(); return; }
        if (response.status === 401 && this.actor.teamId) {
          this.connection = { status: 'offline', revoked: true, error: 'Выберите команду заново.' };
          this.notify(); return;
        }
        if (!response.ok) throw new Error(response.status === 401 ? 'Ссылка входа больше не действует. Откройте свежую ссылку организатора.' : 'Сервер временно недоступен. Переподключаемся…');
        const view = await response.json() as GameView;
        this.accept(view);
        this.etag = response.headers.get('etag');
      } catch (error) {
        if (!this.closed) { this.connection = { status: 'offline', error: error instanceof Error && error.name !== 'AbortError' ? error.message : 'Не видим сервер. Восстанавливаем связь…' }; this.notify(); }
      } finally {
        clearTimeout(timeout); this.aborts.delete(controller); this.fetching = null;
        if (this.refreshAgain && !this.closed) { this.refreshAgain = false; queueMicrotask(() => { void this.refresh(); }); }
        else this.schedule();
      }
    })();
    return this.fetching;
  }
  getView = () => this.view;
  getActor = () => this.actor;
  getConnection = () => this.connection;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  getToken = () => this.session.token;
  getServerUrl = () => this.session.serverUrl;
  mediaUrl = (id: string) => apiUrl(this.session.serverUrl, `/api/media/${encodeURIComponent(id)}`);
  async command(command: GameCommand): Promise<CommandResult> {
    if (this.closed || navigator.onLine === false) return { ok: false, code: 'OFFLINE', error: 'Дождитесь восстановления связи.' };
    const key = command.type + (command.teamId || ''); const now = performance.now();
    const guarded = !['audioClaim', 'audioReady', 'audioEnded'].includes(command.type);
    if (guarded && (this.pending.has(key) || now - (this.recent.get(key) ?? -1000) < 220)) return { ok: false, code: 'BUSY', error: 'Действие уже выполняется.' };
    if (guarded) { this.pending.add(key); this.recent.set(key, now); }
    const action = { ...command };
    if (['buzz', 'answer'].includes(action.type) && !action.cueId && this.view?.audioCueId) action.cueId = this.view.audioCueId;
    if (action.type === 'answer' && !action.teamId && this.view?.capturedTeamId) action.teamId = this.view.capturedTeamId;
    const envelope: CommandEnvelope = { id: randomId(), command: action };
    if (!['buzz', 'submitAnswer', 'ready', 'reaction', 'audioClaim', 'audioReady', 'audioEnded'].includes(action.type)) envelope.expectedRevision = this.view?.revision;
    try {
      let result: CommandResult | undefined;
      // The exact event id is retained across a transport retry: scores cannot be doubled.
      for (let attempt = 0; attempt < 2; attempt++) {
        try { result = await this.request<CommandResult>('/api/command', { method: 'POST', body: JSON.stringify(envelope) }); break; }
        catch (error) { if (attempt || (error as { status?: number }).status) throw error; }
      }
      if (!result) throw new Error('Сервер не подтвердил действие.');
      if (result.view) this.accept(result.view);
      else void this.refresh();
      return result;
    } catch (error) { void this.refresh(); return { ok: false, code: 'CONNECTION', error: error instanceof Error ? error.message : 'Не удалось отправить действие.' }; }
    finally { if (guarded) this.pending.delete(key); }
  }
  async request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = this.headers(init.headers); if (typeof init.body === 'string') headers.set('Content-Type', 'application/json');
    const controller = new AbortController(); this.aborts.add(controller);
    const timeout = setTimeout(() => controller.abort(), init.body instanceof FormData ? 90_000 : 12_000);
    try {
      const response = await fetch(apiUrl(this.session.serverUrl, path), { ...init, headers, signal: init.signal || controller.signal });
      if (!response.ok) { const body = await response.json().catch(() => null); throw Object.assign(new Error(body?.error || `Действие не выполнено (${response.status}).`), { status: response.status }); }
      if (response.status === 204) return undefined as T;
      return await (response.headers.get('content-type')?.includes('application/json') ? response.json() : response.blob()) as T;
    } finally { clearTimeout(timeout); this.aborts.delete(controller); }
  }
  private sendDisconnect() {
    if (this.preview) return;
    void fetch(apiUrl(this.session.serverUrl, '/api/disconnect'), { method: 'POST', headers: this.headers({ 'Content-Type': 'application/json' }), body: '{}', keepalive: true }).catch(() => {});
  }
  disconnect() {
    if (this.closed) return;
    this.closed = true; if (this.timer) clearTimeout(this.timer);
    this.stopEvents?.(); this.stopEvents = null;
    this.aborts.forEach(controller => controller.abort()); this.aborts.clear();
    removeEventListener('offline', this.offline); removeEventListener('online', this.online); removeEventListener('pagehide', this.pagehide);
    this.sendDisconnect(); void this.realtime?.disconnect(); this.listeners.clear();
  }
}
