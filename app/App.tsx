import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AuthSession, ShowClient } from '../shared/model';
import { randomId } from '../shared/id';
import { apiUrl, getDefaultServerUrl, getLiveConfig, isCloudServer, loadLiveConfig, normalizeServerUrl } from './lib/backend';
import { EmptyClient, readRoleSession, readTVSession, saveSession, SESSION_KEY, STAFF_SESSION_KEY, PLAYER_SESSION_KEY, TV_SESSION_KEY, type SavedSession } from './lib/client';

const Home = lazy(() => import('./screens/Home'));
const Join = lazy(() => import('./screens/Join'));
const Play = lazy(() => import('./screens/Play'));
const TV = lazy(() => import('./screens/TV'));
const Host = lazy(() => import('./screens/Host'));
const Admin = lazy(() => import('./screens/Admin'));
const Results = lazy(() => import('./screens/Results'));
const DesignLab = lazy(() => import('./screens/DesignLab'));
const Tour = lazy(() => import('./screens/Tour'));
const getRoute = () => { const path = location.hash.slice(1).split('?')[0] || '/'; return { path: path === '/rehearsal' ? '/' : path, params: new URLSearchParams(location.hash.split('?')[1] || '') }; };
function localPage(route: ReturnType<typeof getRoute>): string | null {
  if (location.protocol !== 'https:' || !['/join', '/play', '/tv', '/host', '/admin'].includes(route.path)) return null;
  const raw = route.params.get('server') || getDefaultServerUrl(); if (!raw) return null;
  try {
    const target = new URL(raw);
    if (target.protocol !== 'http:' || !/^(localhost|127\.0\.0\.1|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+)$/.test(target.hostname)) return null;
    const params = new URLSearchParams(route.params);
    if (route.path === '/join' && !params.get('code') && getLiveConfig().joinCode) params.set('code', getLiveConfig().joinCode!);
    target.hash = `${route.path}${params.size ? '?' + params : ''}`;
    return target.href;
  } catch { return null; }
}
const routes = new Set(['/', '/tv', '/join', '/play', '/host', '/admin', '/results', '/design-lab', '/tour']);

function Loading({ text = 'Собираем праздник…' }: { text?: string }) { return <div className="app-loading" role="status"><span aria-hidden="true">✳</span><p>{text}</p></div>; }
class Boundary extends Component<{ children: ReactNode }, { error: string | null }> {
  state = { error: null as string | null };
  static getDerivedStateFromError(error: Error) { return { error: error.message }; }
  render() { return this.state.error ? <main className="app-error"><h1>Нужна небольшая пауза</h1><p>Экран не смог загрузиться. Сохранённая игра остаётся на сервере.</p><details><summary>Подробности</summary>{this.state.error}</details><button onClick={() => location.reload()}>Перезагрузить экран</button><a href="#/" onClick={() => this.setState({ error: null })}>На главную</a></main> : this.props.children; }
}

export default function App() {
  const [route, setRoute] = useState(getRoute);
  const [client, setClient] = useState<ShowClient>(() => new EmptyClient());
  const [booting, setBooting] = useState(true);
  const [bootError, setBootError] = useState<string | null>(null);
  const generation = useRef(0); const active = useRef<ShowClient>(client);
  const readOnlyActive = useRef(false);
  const view = useSyncExternalStore(client.subscribe, client.getView);
  const connection = useSyncExternalStore(client.subscribe, client.getConnection);
  const actor = client.getActor();
  useEffect(() => {
    if (!connection.revoked || !actor?.teamId || active.current !== client) return;
    if (readRoleSession('player')?.actor.id === actor.id) localStorage.removeItem(PLAYER_SESSION_KEY);
    const params = new URLSearchParams();
    const code = view?.health.joinCode || getLiveConfig().joinCode;
    if (code) params.set('code', code);
    if (client.getServerUrl()) params.set('server', client.getServerUrl());
    client.disconnect();
    active.current = new EmptyClient();
    setClient(active.current);
    location.hash = '/join?' + params;
  }, [client, connection.revoked, actor, view]);
  useEffect(() => {
    const change = () => {
      const next = getRoute();
      if (next.path === '/tour' || readOnlyActive.current) { location.reload(); return; }
      const role = active.current.getActor()?.role;
      if (getLiveConfig().openAdmin && (['/host', '/admin'].includes(next.path) && !['admin', 'host'].includes(role || '') || next.path === '/tv' && role !== 'tv')) { location.reload(); return; }
      const local = localPage(next); if (local) { location.replace(local); return; }
      // A fresh role link may be opened in an already running tab. Bootstrap its
      // token before showing the destination, just as on a cold page load.
      if (next.params.has('token')) { location.reload(); return; }
      const server = next.params.get('server');
      if (server && ['/join', '/play'].includes(next.path) && active.current.getActor()?.teamId) {
        try { if (normalizeServerUrl(server) !== normalizeServerUrl(active.current.getServerUrl())) { location.reload(); return; } } catch {}
      }
      setRoute(next); setBootError(null); window.scrollTo(0, 0);
    };
    addEventListener('hashchange', change); return () => removeEventListener('hashchange', change);
  }, []);
  const activate = useCallback(async (session: SavedSession, preview = false, readOnly = false) => {
    const current = ++generation.current; setBooting(true); setBootError(null);
    try {
      const next = readOnly ? new (await import('./lib/readonly-client')).ReadOnlyShowSource(session) : isCloudServer(session.serverUrl) ? new (await import('./lib/cloud-client')).CloudShowClient(session, preview) : new (await import('./lib/socket-client')).SocketShowClient(session, preview);
      if (current !== generation.current) { next.disconnect(); return; }
      active.current.disconnect(); active.current = next; readOnlyActive.current = readOnly; setClient(next);
      if (!preview && !readOnly) saveSession(session);
    } catch (error) { if (current === generation.current) setBootError(error instanceof Error ? error.message : 'Не удалось подключиться.'); }
    finally { if (current === generation.current) setBooting(false); }
  }, []);
  useEffect(() => {
    let canceled = false;
    const start = async () => {
      await loadLiveConfig(); if (canceled) return;
      sessionStorage.removeItem('nyb2027.active-mode');
      const initial = getRoute();
      const demo = initial.path === '/tour' && initial.params.get('demo') === '1' && !initial.params.has('server') && location.port === '4277';
      const token = initial.params.get('token') || (demo ? sessionStorage.getItem('quiz.demo') : null);
      const local = localPage(initial); if (local) { location.replace(local); return; }
      if (token) {
        try {
          const serverUrl = normalizeServerUrl(initial.params.get('server') || getDefaultServerUrl() || location.origin);
          if (location.protocol === 'https:' && serverUrl.startsWith('http:')) throw new Error('Откройте игру по локальному адресу сервера.');
          const response = await fetch(apiUrl(serverUrl, '/api/session'), { headers: { Authorization: `Bearer ${token}`, 'X-Show-Client': randomId(), 'X-Show-Preview': initial.params.get('preview') === '1' ? '1' : '0' }, signal: AbortSignal.timeout(8000) });
          if (!response.ok) throw new Error('Ссылка входа недействительна. Откройте свою личную ссылку заново.');
          const session = await response.json() as Omit<AuthSession, 'token'>;
          if (canceled) return;
          await activate({ ...session, token, serverUrl }, initial.params.get('preview') === '1', initial.path === '/tour');
          if (demo) sessionStorage.setItem('quiz.demo', token);
          const clean = new URLSearchParams(initial.params); clean.delete('token');
          history.replaceState(null, '', `${location.pathname}${location.search}#${initial.path}${clean.size ? '?' + clean : ''}`);
          return;
        } catch (error) { if (!canceled) { setBootError(error instanceof Error ? error.message : 'Не удалось открыть экран.'); setBooting(false); } return; }
      }
      if (getLiveConfig().openAdmin && ['/host', '/admin', '/tv', '/tour'].includes(initial.path)) {
        const serverUrl = normalizeServerUrl(initial.params.get('server') || getDefaultServerUrl() || location.origin);
        const clientId = randomId();
        const response = await fetch(apiUrl(serverUrl, '/api/open-admin'), { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Show-Client': clientId }, body: JSON.stringify({ code: getLiveConfig().joinCode }), signal: AbortSignal.timeout(10000) });
        if (!response.ok) throw new Error('Не удалось открыть управление. Обновите страницу через несколько секунд.');
        let session = await response.json() as AuthSession;
        if (initial.path === '/tv') {
          const tvResponse = await fetch(apiUrl(serverUrl, '/api/tv-session'), { method: 'POST', headers: { Authorization: `Bearer ${session.token}`, 'X-Show-Client': clientId, 'X-Show-Preview': initial.params.get('preview') === '1' ? '1' : '0' }, signal: AbortSignal.timeout(10000) });
          if (!tvResponse.ok) throw new Error('Не удалось открыть большой экран. Обновите страницу.');
          session = await tvResponse.json() as AuthSession;
        }
        if (!canceled) await activate({ ...session, serverUrl }, initial.params.get('preview') === '1', initial.path === '/tour');
        return;
      }
      const saved = initial.path === '/tv' ? readTVSession() || readRoleSession('staff') : ['/play', '/join'].includes(initial.path) ? readRoleSession('player') : readRoleSession('staff');
      const requestedServer = initial.params.get('server');
      const matching = saved && (!requestedServer || normalizeServerUrl(requestedServer) === normalizeServerUrl(saved.serverUrl));
      if (matching) {
        let effective = saved;
        if (initial.path === '/tv' && ['admin', 'host'].includes(effective.actor.role)) {
          const response = await fetch(apiUrl(effective.serverUrl, '/api/tv-session'), { method: 'POST', headers: { Authorization: `Bearer ${effective.token}`, 'X-Show-Client': randomId() } });
          if (!response.ok) throw new Error('Не удалось открыть телевизор. Попробуйте ещё раз из пульта.');
          effective = { ...await response.json() as AuthSession, serverUrl: effective.serverUrl };
        }
        await activate(effective, initial.params.get('preview') === '1', initial.path === '/tour');
      } else if (!canceled) setBooting(false);
    };
    void start().catch(error => {
      if (canceled) return;
      setBootError(error instanceof Error ? error.message : 'Не удалось восстановить подключение. Откройте экран заново.');
      setBooting(false);
    });
    return () => { canceled = true; generation.current++; active.current.disconnect(); };
  }, [activate]);
  useEffect(() => {
    document.documentElement.dataset.surface = route.path.slice(1) || 'home';
    document.documentElement.dataset.mode = view?.mode || 'welcome';
    document.documentElement.classList.toggle('low-graphics', Boolean(view?.settings.lowGraphics));
    document.documentElement.classList.toggle('motion-off', view?.settings.motion === 0);
  }, [route.path, view?.mode, view?.settings.lowGraphics, view?.settings.motion]);
  useEffect(() => {
    if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(new URL('sw.js', location.href.split('#')[0]).href).catch(() => {});
  }, []);
  const onSession = (session: AuthSession, serverUrl: string) => { void activate({ ...session, serverUrl, local: false }); };
  const leave = () => {
    if (actor?.role === 'tv') sessionStorage.removeItem(TV_SESSION_KEY);
    else if (actor && ['admin', 'host'].includes(actor.role)) { localStorage.removeItem(STAFF_SESSION_KEY); localStorage.removeItem(SESSION_KEY); }
    else localStorage.removeItem(PLAYER_SESSION_KEY);
    generation.current++; active.current.disconnect(); const empty = new EmptyClient(); active.current = empty; setClient(empty); setBooting(false); location.hash = '/';
  };
  const props = { client, view, actor };
  const isTV = route.path === '/tv';
  const isTour = route.path === '/tour';
  const privileged = actor?.role === 'admin' || actor?.role === 'host';
  let screen: ReactNode;
  if (!routes.has(route.path)) screen = <div className="app-error"><h1>Такой страницы нет</h1><a href="#/">На праздник</a></div>;
  else if (booting) screen = <Loading text="Подключаемся к празднику…"/>;
  else if (route.path === '/') screen = <Home {...props} onSession={onSession}/>;
  else if (route.path === '/join') screen = <Join {...props} onSession={onSession}/>;
  else if (!actor && route.path !== '/design-lab') screen = <><aside className="app-access-note"><strong>{route.path === '/play' ? 'Сначала подключитесь к команде' : 'Подключитесь к шоу'}</strong><p>{route.path === '/play' ? 'Отсканируйте QR-код на телевизоре или откройте страницу подключения.' : 'Откройте личную ссылку организатора или выберите «Управление игрой».'}</p>{route.path === '/play' && <a href="#/join">Подключиться к команде</a>}</aside><Home {...props} onSession={onSession}/></>;
  else if (['/admin', '/host'].includes(route.path) && (!privileged || route.path === '/admin' && actor?.role !== 'admin')) screen = <div className="app-error"><h1>Здесь нужен доступ {route.path === '/admin' ? 'администратора' : 'ведущего'}</h1><p>Откройте личную ссылку организатора, чтобы управлять игрой.</p><a href="#/">Вернуться ко входу</a></div>;
  else if (isTour && privileged) screen = <Tour client={client}/>;
  else if (!view && route.path !== '/design-lab') screen = <Loading text={connection.error || 'Получаем состояние шоу…'}/>;
  else if (route.path === '/tv') screen = <TV {...props}/>;
  else if (route.path === '/play') screen = <Play {...props}/>;
  else if (route.path === '/host') screen = <Host {...props}/>;
  else if (route.path === '/admin') screen = <Admin {...props}/>;
  else if (route.path === '/results') screen = <Results {...props}/>;
  else screen = <DesignLab {...props}/>;
  return <Boundary><a className="app-skip" href="#app-screen" onClick={event => { event.preventDefault(); const target = document.getElementById('app-screen'); target?.focus(); target?.scrollIntoView(); }}>К содержимому</a>{!isTV && !isTour && actor && <nav className="app-session" aria-label="Текущая сессия"><a href="#/">Ёлки, это баттл!</a><span>Живое шоу{connection.status === 'offline' ? ' · нет связи' : ''}</span><div>{privileged && <><a href="#/host">Пульт</a>{actor.role === 'admin' && <a href="#/admin">Настройки</a>}</>}{actor.teamId && <a href="#/play">Команда</a>}<button onClick={leave}>Выйти</button></div></nav>}{bootError && <div className="app-connection-error" role="alert"><span>{bootError}</span><button onClick={leave}>На главную</button></div>}{connection.status === 'offline' && actor && <div className={`app-connection-error ${isTV ? 'on-tv' : ''}`} role="alert"><span>{connection.error}</span></div>}<div id="app-screen" tabIndex={-1}><Suspense fallback={<Loading/>}>{screen}</Suspense></div></Boundary>;
}
