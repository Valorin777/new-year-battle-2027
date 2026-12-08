import { Component, Suspense, lazy, useCallback, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import type { AuthSession, ShowClient } from '../shared/model';
import { EmptyClient, readSession, readTVSession, saveSession, SESSION_KEY, REHEARSAL_SESSION_KEY, TV_SESSION_KEY, type SavedSession } from './lib/client';

const Home = lazy(() => import('./screens/Home'));
const Join = lazy(() => import('./screens/Join'));
const Play = lazy(() => import('./screens/Play'));
const TV = lazy(() => import('./screens/TV'));
const Host = lazy(() => import('./screens/Host'));
const Admin = lazy(() => import('./screens/Admin'));
const Rehearsal = lazy(() => import('./screens/Rehearsal'));
const Results = lazy(() => import('./screens/Results'));
const DesignLab = lazy(() => import('./screens/DesignLab'));
const getRoute = () => ({ path: location.hash.slice(1).split('?')[0] || '/', params: new URLSearchParams(location.hash.split('?')[1] || '') });
const routes = new Set(['/', '/tv', '/join', '/play', '/host', '/admin', '/results', '/rehearsal', '/design-lab']);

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
  const view = useSyncExternalStore(client.subscribe, client.getView);
  const connection = useSyncExternalStore(client.subscribe, client.getConnection);
  const actor = client.getActor();
  useEffect(() => { const change = () => { setRoute(getRoute()); setBootError(null); window.scrollTo(0, 0); }; addEventListener('hashchange', change); return () => removeEventListener('hashchange', change); }, []);
  const activate = useCallback(async (session: SavedSession, preview = false) => {
    const current = ++generation.current; setBooting(true); setBootError(null);
    try {
      const next = session.local ? await (await import('./lib/rehearsal')).LocalShowClient.create(session.token, preview) : new (await import('./lib/socket-client')).SocketShowClient(session, preview);
      if (current !== generation.current) { next.disconnect(); return; }
      active.current.disconnect(); active.current = next; setClient(next);
      if (!preview) { saveSession(session); if (session.actor.role !== 'tv') sessionStorage.setItem('nyb2027.active-mode', session.local ? 'rehearsal' : 'live'); }
    } catch (error) { if (current === generation.current) setBootError(error instanceof Error ? error.message : 'Не удалось подключиться.'); }
    finally { if (current === generation.current) setBooting(false); }
  }, []);
  const rehearsal = useCallback(async (token = 'rehearsal:admin', navigate = true) => {
    const isTV = token.endsWith(':tv'); const teamId = token.includes(':captain:') ? token.split(':').at(-1) : undefined;
    const session: SavedSession = { token, actor: { id: isTV ? 'local-tv' : teamId ? `virtual-${teamId}` : 'local-admin', role: isTV ? 'tv' : teamId ? 'captain' : 'admin', name: isTV ? 'Телевизионный экран репетиции' : 'Режиссёр репетиции', ...(teamId ? { teamId } : {}) }, gameId: 'browser-rehearsal', expiresAt: Date.now() + 30 * 86400_000, serverUrl: location.origin, local: true };
    await activate(session, getRoute().params.get('preview') === '1');
    if (navigate) location.hash = isTV ? '/tv' : teamId ? '/play' : '/rehearsal';
  }, [activate]);
  useEffect(() => {
    let canceled = false;
    const start = async () => {
      const initial = getRoute(); const token = initial.params.get('token');
      if (token?.startsWith('rehearsal:')) { await rehearsal(token, false); return; }
      if (token) {
        try {
          const serverUrl = new URL(initial.params.get('server') || location.origin).origin;
          if (location.protocol === 'https:' && serverUrl.startsWith('http:')) throw new Error('Откройте телевизор по локальному адресу игры.');
          const response = await fetch(`${serverUrl}/api/session`, { headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(8000) });
          if (!response.ok) throw new Error('Код экрана больше не действует. Откройте телевизор заново из пульта.');
          const session = await response.json() as Omit<AuthSession, 'token'>;
          if (canceled) return;
          await activate({ ...session, token, serverUrl }, initial.params.get('preview') === '1');
          const clean = new URLSearchParams(initial.params); clean.delete('token');
          history.replaceState(null, '', `${location.pathname}${location.search}#${initial.path}${clean.size ? '?' + clean : ''}`);
          return;
        } catch (error) { if (!canceled) { setBootError(error instanceof Error ? error.message : 'Не удалось открыть экран.'); setBooting(false); } return; }
      }
      const preferRehearsal = initial.path === '/rehearsal' || sessionStorage.getItem('nyb2027.active-mode') === 'rehearsal';
      const saved = initial.path === '/tv' ? readTVSession() || readSession(preferRehearsal) || readSession(!preferRehearsal) : readSession(preferRehearsal);
      if (initial.path === '/rehearsal' && !saved) { await rehearsal('rehearsal:admin', false); return; }
      if (saved) {
        let effective = saved.local && initial.path === '/tv' ? { ...saved, token: 'rehearsal:tv', actor: { id: 'local-tv', role: 'tv' as const, name: 'Телевизионный экран репетиции' } } : saved;
        if (initial.path === '/tv' && !effective.local && ['admin', 'host'].includes(effective.actor.role)) {
          const response = await fetch(`${effective.serverUrl}/api/tv-session`, { method: 'POST', headers: { Authorization: `Bearer ${effective.token}` } });
          if (!response.ok) throw new Error('Не удалось открыть телевизор. Попробуйте ещё раз из пульта.');
          effective = { ...await response.json() as AuthSession, serverUrl: effective.serverUrl };
        }
        await activate(effective, initial.params.get('preview') === '1');
      } else if (!canceled) setBooting(false);
    };
    void start().catch(error => {
      if (canceled) return;
      setBootError(error instanceof Error ? error.message : 'Не удалось восстановить подключение. Откройте экран заново.');
      setBooting(false);
    });
    return () => { canceled = true; generation.current++; active.current.disconnect(); };
  }, [activate, rehearsal]);
  useEffect(() => { if (route.path === '/rehearsal' && connection.status !== 'rehearsal' && !booting && !bootError) void rehearsal('rehearsal:admin', false); }, [route.path, connection.status, booting, bootError, rehearsal]);
  useEffect(() => {
    document.documentElement.dataset.surface = route.path.slice(1) || 'home';
    document.documentElement.dataset.mode = view?.mode || 'welcome';
    document.documentElement.classList.toggle('low-graphics', Boolean(view?.settings.lowGraphics));
    document.documentElement.classList.toggle('motion-off', view?.settings.motion === 0);
  }, [route.path, view?.mode, view?.settings.lowGraphics, view?.settings.motion]);
  useEffect(() => {
    if ('serviceWorker' in navigator && import.meta.env.PROD) navigator.serviceWorker.register(new URL('sw.js', location.href.split('#')[0]).href).catch(() => {});
  }, []);
  const onSession = (session: AuthSession, serverUrl: string) => { void activate({ ...session, serverUrl, local: session.token.startsWith('rehearsal:') }); };
  const leave = () => {
    const local = client.getToken()?.startsWith('rehearsal:');
    if (actor?.role === 'tv') sessionStorage.removeItem(TV_SESSION_KEY);
    else localStorage.removeItem(local ? REHEARSAL_SESSION_KEY : SESSION_KEY);
    generation.current++; active.current.disconnect(); const empty = new EmptyClient(); active.current = empty; setClient(empty); setBooting(false); location.hash = '/';
  };
  const props = { client, view, actor };
  const isTV = route.path === '/tv'; const isRehearsal = connection.status === 'rehearsal';
  const privileged = actor?.role === 'admin' || actor?.role === 'host';
  let screen: ReactNode;
  if (!routes.has(route.path)) screen = <div className="app-error"><h1>Такой страницы нет</h1><a href="#/">На праздник</a></div>;
  else if (booting) screen = <Loading text={route.path === '/rehearsal' ? 'Готовим отдельную репетицию…' : 'Подключаемся к празднику…'}/>;
  else if (route.path === '/') screen = <Home {...props} onSession={onSession} onRehearsal={() => void rehearsal()}/>;
  else if (route.path === '/join') screen = <Join {...props} onSession={onSession}/>;
  else if (!actor && route.path !== '/design-lab') screen = <><aside className="app-access-note"><strong>{route.path === '/play' ? 'Сначала подключитесь к команде' : 'Подключитесь к шоу'}</strong><p>{route.path === '/play' ? 'Отсканируйте QR-код на телевизоре или откройте страницу подключения.' : 'Войдите через кнопку «Организаторам» или откройте отдельную репетицию.'}</p>{route.path === '/play' && <a href="#/join">Подключиться к команде</a>}</aside><Home {...props} onSession={onSession} onRehearsal={() => void rehearsal()}/></>;
  else if (['/admin', '/rehearsal', '/host'].includes(route.path) && (!privileged || route.path === '/admin' && actor?.role !== 'admin')) screen = <div className="app-error"><h1>Здесь нужен доступ {route.path === '/admin' ? 'администратора' : 'ведущего'}</h1><p>Код организатора указан на ноутбуке, где запущена игра.</p><a href="#/">Вернуться ко входу</a></div>;
  else if (!view && route.path !== '/design-lab') screen = <Loading text={connection.error || 'Получаем состояние шоу…'}/>;
  else if (route.path === '/tv') screen = <TV {...props}/>;
  else if (route.path === '/play') screen = <Play {...props}/>;
  else if (route.path === '/host') screen = <Host {...props}/>;
  else if (route.path === '/admin') screen = <Admin {...props}/>;
  else if (route.path === '/rehearsal') screen = <Rehearsal {...props}/>;
  else if (route.path === '/results') screen = <Results {...props}/>;
  else screen = <DesignLab {...props}/>;
  return <Boundary><a className="app-skip" href="#app-screen" onClick={event => { event.preventDefault(); const target = document.getElementById('app-screen'); target?.focus(); target?.scrollIntoView(); }}>К содержимому</a>{!isTV && actor && <nav className={`app-session ${isRehearsal ? 'is-rehearsal' : ''}`} aria-label="Текущая сессия"><a href="#/">Ёлки, это баттл!</a><span>{isRehearsal ? 'Отдельная репетиция · тестовые сигналы' : 'Живое шоу'}{connection.status === 'offline' ? ' · нет связи' : ''}</span><div>{privileged && <><a href="#/host">Пульт</a>{actor.role === 'admin' && <a href="#/admin">Настройки</a>}<a href="#/rehearsal">Репетиция</a></>}{actor.teamId && <a href="#/play">Команда</a>}{isRehearsal && readSession() && <button onClick={() => { const live = readSession(); if (live) { void activate(live); location.hash = '/host'; } }}>Вернуться в шоу</button>}<button onClick={leave}>Выйти</button></div></nav>}{bootError && <div className="app-connection-error" role="alert"><span>{bootError}</span><button onClick={leave}>На главную</button></div>}{connection.status === 'offline' && actor && <div className={`app-connection-error ${isTV ? 'on-tv' : ''}`} role="alert"><span>{connection.error}</span></div>}<div id="app-screen" tabIndex={-1}><Suspense fallback={<Loading/>}>{screen}</Suspense></div></Boundary>;
}
