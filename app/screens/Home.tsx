import { useEffect, useRef, useState } from 'react';
import type { Actor, AuthSession, GameView, Role, ShowClient } from '../../shared/model';
import Brand, { Ornament, SignalMark } from '../components/Brand';
import '../styles/show.css';

type Props = { client: ShowClient; view: GameView | null; actor: Actor | null; onSession: (session: AuthSession, serverUrl: string) => void; onRehearsal: () => void };
const rounds = [
  ['Новогодняя классика', 'Праздничные хиты, которые узнаёшь с первых нот.'],
  ['Звук кино', 'Узнайте историю по её саундтреку.'],
  ['Знакомые слова', 'Узнайте историю по открывающейся фразе.'],
  ['Назад в детство', 'Хиты, которые помнят ваши первые плееры.'],
  ['Финальный хаос', 'Неожиданные форматы. Двойные баллы.'],
];

export default function Home({ client, view, actor, onSession, onRehearsal }: Props) {
  const [dialog, setDialog] = useState(false);
  const [role, setRole] = useState<Role>('host');
  const [server, setServer] = useState(client.getServerUrl() || (location.hostname.endsWith('github.io') ? 'http://localhost:2027' : location.origin));
  const [name, setName] = useState('Ведущий');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const passwordInput = useRef<HTMLInputElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const previousFocus = useRef<HTMLElement | null>(null);
  const busyRef = useRef(busy); busyRef.current = busy;
  const errorMessage = useRef<HTMLParagraphElement>(null);
  let localLink: string | null = null;
  try { const url = new URL(server); if (location.protocol === 'https:' && url.protocol === 'http:') localLink = `${url.origin}/`; } catch {}
  useEffect(() => {
    if (!dialog) return;
    previousFocus.current = document.activeElement as HTMLElement;
    passwordInput.current?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !busyRef.current) setDialog(false);
      if (event.key === 'Tab') {
        const elements = [...document.querySelectorAll<HTMLElement>('.show-login-dialog button:not(:disabled), .show-login-dialog input, .show-login-dialog select, .show-login-dialog a[href]')];
        if (event.shiftKey && document.activeElement === elements[0]) { event.preventDefault(); elements.at(-1)?.focus(); }
        else if (!event.shiftKey && document.activeElement === elements.at(-1)) { event.preventDefault(); elements[0]?.focus(); }
      }
    };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown', handler); previousFocus.current?.focus(); };
  }, [dialog]);
  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);

  async function login(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true); setError(null);
    try {
      const url = new URL(server);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Укажите адрес сервера, начинающийся с http:// или https://');
      if (localLink) throw new Error('Откройте локальный адрес ниже: так телевизор и телефоны смогут подключиться в одной сети.');
      const response = await fetch(`${url.origin}/api/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ role, password, name: name.trim() || (role === 'tv' ? 'Телевизор' : 'Ведущий') }), signal: AbortSignal.timeout(10000) });
      const payload = await response.json() as AuthSession & { error?: string };
      if (!response.ok || !payload.token) throw new Error(payload.error || 'Код доступа не подошёл');
      onSession(payload, url.origin);
      setPassword(''); setDialog(false);
      location.hash = role === 'tv' ? '/tv' : role === 'admin' ? '/admin' : '/host';
    } catch (reason) { setError(reason instanceof TypeError ? 'Сервер не отвечает. Проверьте адрес и подключение к Wi-Fi.' : reason instanceof Error ? reason.message : 'Не удалось подключиться'); }
    finally { setBusy(false); }
  }
  const connected = actor && view && client.getConnection().status !== 'offline';
  return <main className="show-home">
    <header className="show-home-header"><a href="#/" aria-label="Новогодний баттл / 2027 — главная"><Brand/></a><span>Первое января. Начинаем год со своих.</span><button onClick={() => setDialog(true)}>Организаторам</button></header>
    <section className="show-home-hero">
      <div className="show-home-art" aria-hidden="true"><SignalMark/><Ornament/></div>
      <p className="show-home-kicker">Ёлки, это баттл! / Новый год — 2027</p>
      <h1>У нас тут<br/>Новый год!</h1>
      <p className="show-home-lead">Три команды, знакомые хиты и тот самый момент, когда вы узнали раньше всех.</p>
      <div className="show-home-actions"><a className="show-button primary" href="#/join">Я в команде</a><button className="show-button dark" onClick={onRehearsal}>Попробовать репетицию</button></div>
      <p className="show-note">В репетиции звучат оригинальные тестовые сигналы. Можно освоить пульт и пройти игру с виртуальными командами.</p>
      {connected && <div className="show-connected-state"><h2>{view.mode === 'rehearsal' ? 'Вы в репетиции' : 'Вы уже подключены'}</h2><p>{actor.name} · {actor.role === 'captain' ? 'капитан' : actor.role === 'spectator' ? 'участник команды' : actor.role === 'tv' ? 'телевизионный экран' : 'организатор'}</p><a className="show-button" href={actor.role === 'tv' ? '#/tv' : ['captain', 'spectator'].includes(actor.role) ? '#/play' : '#/host'}>Вернуться к игре</a></div>}
      <div className="show-home-ribbon" aria-hidden="true"><span>Поём как умеем</span><SignalMark/><span>Угадываем как боги</span><SignalMark/><span>Свои люди / 2027</span></div>
    </section>
    <section className="show-home-plan" aria-label="Пять раундов шоу">{rounds.map(([title, description], index) => <div key={title} className="show-home-round"><span>{String(index + 1).padStart(2, '0')}</span><h2>{title}</h2><p>{description}</p></div>)}</section>
    <footer className="show-home-footer"><span>Базовый сценарий: 5 раундов · 36 заданий · 45–60 минут</span><span>Один телефон на команду. Звук — на большом экране.</span><a href="#/design-lab">Дизайн-система</a></footer>
    {dialog && <div className="show-modal-backdrop" onClick={event => { if (event.target === event.currentTarget && !busy) setDialog(false); }}><section className="show-modal show-login-dialog" role="dialog" aria-modal="true" aria-labelledby="show-login-title"><div className="show-modal-header"><h2 id="show-login-title">На пульт шоу</h2><button ref={closeButton} className="show-close" onClick={() => setDialog(false)} aria-label="Закрыть вход" disabled={busy}>×</button></div><p>Код организатора указан в окне запуска сервера. Для телевизора предусмотрен отдельный код.</p><div className="show-segmented" role="group" aria-label="Роль устройства">{[['host', 'Ведущий'], ['admin', 'Администратор'], ['tv', 'Телевизор']].map(([value, label]) => <button key={value} type="button" aria-pressed={role === value} onClick={() => setRole(value as Role)}>{label}</button>)}</div><form onSubmit={login}><label className="show-field"><span id="organizer-server-label">Адрес сервера игры</span><input aria-labelledby="organizer-server-label" aria-describedby="organizer-server-help" name="server-url" className="show-input" value={server} onChange={event => setServer(event.target.value)} type="url" required inputMode="url" autoComplete="url" placeholder="http://192.168.1.10:2027"/><small id="organizer-server-help">Во время мероприятия все устройства открывают один адрес в общей Wi-Fi-сети.</small></label>{localLink && <div className="show-server-warning">Для игры по локальной сети откройте <a href={localLink}>{localLink}</a>. На телефонах используйте сетевой адрес ноутбука, указанный при запуске.</div>}<label className="show-field"><span>{role === 'tv' ? 'Имя экрана' : 'Ваше имя'}</span><input name="organizer-name" className="show-input" value={name} onChange={event => setName(event.target.value)} maxLength={40} autoComplete="given-name"/></label><label className="show-field"><span>Код доступа</span><input ref={passwordInput} name="access-password" spellCheck={false} className="show-input" value={password} onChange={event => setPassword(event.target.value)} type="password" required autoComplete="current-password"/></label>{error && <p ref={errorMessage} tabIndex={-1} className="show-error" role="alert">{error}</p>}<div className="show-form-actions"><button className="show-button primary" disabled={busy || Boolean(localLink)}>{busy ? 'Подключаем…' : role === 'tv' ? 'Открыть телевизор' : 'Войти в пульт'}</button><button type="button" className="show-button quiet" onClick={onRehearsal}>Сначала репетиция</button></div></form></section></div>}
  </main>;
}
