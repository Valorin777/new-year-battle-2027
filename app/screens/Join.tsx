import { useEffect, useRef, useState } from 'react';
import type { Actor, AuthSession, GameView, ShowClient, Team } from '../../shared/model';
import Brand, { SignalMark } from '../components/Brand';
import Emblem from '../components/Emblem';
import '../styles/show.css';

type LobbyTeam = Pick<Team, 'id' | 'name' | 'color' | 'emblem' | 'captainId'> & { memberCount?: number; members?: unknown[] };
type Props = { client: ShowClient; view: GameView | null; actor: Actor | null; onSession: (session: AuthSession, serverUrl: string) => void };
export default function Join({ client, view, actor, onSession }: Props) {
  const query = new URLSearchParams(location.hash.split('?')[1] ?? location.search);
  const [server, setServer] = useState(query.get('server') || client.getServerUrl() || (location.hostname.endsWith('github.io') ? 'http://localhost:2027' : location.origin));
  const [name, setName] = useState('');
  const [code, setCode] = useState(query.get('code') || '');
  const [teams, setTeams] = useState<LobbyTeam[]>([]);
  const [teamId, setTeamId] = useState('');
  const [captain, setCaptain] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loaded, setLoaded] = useState(false);
  const lobbyRequest = useRef<AbortController | null>(null);
  const errorMessage = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorMessage.current?.focus(); }, [error]);
  let localLink: string | null = null;
  try { const url = new URL(server); if (location.protocol === 'https:' && url.protocol === 'http:') localLink = `${url.origin}/#/join${code ? `?code=${encodeURIComponent(code)}` : ''}`; } catch {}

  async function loadTeams() {
    lobbyRequest.current?.abort();
    const request = new AbortController(); lobbyRequest.current = request;
    let timedOut = false; const timeout = setTimeout(() => { timedOut = true; request.abort(); }, 8000);
    setBusy(true); setError(null);
    try {
      const url = new URL(server);
      if (!['http:', 'https:'].includes(url.protocol)) throw new Error('Адрес должен начинаться с http:// или https://');
      if (localLink) throw new Error('Откройте локальный адрес ниже и продолжите подключение там.');
      const response = await fetch(`${url.origin}/api/lobby`, { signal: request.signal });
      const payload = await response.json() as { teams?: LobbyTeam[]; error?: string };
      if (!response.ok || !Array.isArray(payload.teams)) throw new Error(payload.error || 'Не удалось получить команды');
      if (request.signal.aborted) return;
      setTeams(payload.teams); setTeamId(payload.teams[0]?.id ?? ''); setLoaded(true);
    } catch (reason) { if (!request.signal.aborted || timedOut) setError(timedOut || reason instanceof TypeError ? 'Не видим сервер. Проверьте общий Wi-Fi и адрес на телевизоре.' : reason instanceof Error ? reason.message : 'Не удалось загрузить команды'); }
    finally { clearTimeout(timeout); if (lobbyRequest.current === request) setBusy(false); }
  }
  useEffect(() => { if (!location.hostname.endsWith('github.io') && !localLink) void loadTeams(); return () => lobbyRequest.current?.abort(); }, []);
  const chosen = teams.find(team => team.id === teamId);
  async function join(event: React.FormEvent) {
    event.preventDefault(); setBusy(true); setError(null);
    try {
      if (!loaded || !teamId) throw new Error('Сначала выберите команду');
      const url = new URL(server);
      const response = await fetch(`${url.origin}/api/join`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: code.trim(), name: name.trim(), teamId, captain: captain && !chosen?.captainId }), signal: AbortSignal.timeout(10000) });
      const payload = await response.json() as AuthSession & { error?: string };
      if (!response.ok || !payload.token) throw new Error(payload.error || 'Не удалось войти в команду');
      onSession(payload, url.origin); location.hash = '/play';
    } catch (reason) { setError(reason instanceof TypeError ? 'Связь прервалась. Проверьте Wi-Fi и повторите подключение.' : reason instanceof Error ? reason.message : 'Не удалось подключиться'); }
    finally { setBusy(false); }
  }
  return <main className="show-join-page"><header className="show-join-header"><Brand/><a href="#/">На главную</a></header><div className="show-join-layout"><section className="show-join-title"><span>Первый шаг к первому сигналу</span><h1>Свои люди.<br/>Своя команда.</h1><p>Выберите команду и представьтесь. Капитан нажимает кнопку ответа, остальные помогают узнавать мелодии.</p><SignalMark/>{actor && view && <div className="show-connected-state"><h2>Вы уже в игре</h2><p>{actor.name}. Можно вернуться к своему экрану.</p><a className="show-button" href={['captain', 'spectator'].includes(actor.role) ? '#/play' : '#/host'}>Вернуться</a></div>}</section><form className="show-join-form" onSubmit={join}><label className="show-field"><span id="join-server-label">Адрес игры</span><input aria-labelledby="join-server-label" aria-describedby="join-server-help" className="show-input" name="server-url" autoComplete="url" type="url" inputMode="url" value={server} onChange={event => { lobbyRequest.current?.abort(); lobbyRequest.current = null; setBusy(false); setServer(event.target.value); setLoaded(false); }} required/><small id="join-server-help">Адрес виден на телевизоре. Все телефоны должны быть в той же Wi-Fi-сети.</small></label>{localLink && <div className="show-server-warning">Продолжите подключение по <a href={localLink}>локальному адресу игры</a>. Если это адрес localhost, замените его сетевым адресом ноутбука с телевизора.</div>}{!loaded && <button className="show-button" type="button" disabled={busy || Boolean(localLink)} onClick={loadTeams}>{busy ? 'Ищем команды…' : 'Показать команды'}</button>}{loaded && <><label className="show-field"><span>Как вас зовут?</span><input className="show-input" name="player-name" required minLength={2} maxLength={40} value={name} onChange={event => setName(event.target.value)} autoComplete="given-name" placeholder="Имя участника"/></label><label className="show-field"><span>Код с большого экрана</span><input className="show-input" name="game-code" spellCheck={false} required value={code} onChange={event => setCode(event.target.value)} inputMode="numeric" maxLength={16} autoComplete="one-time-code" placeholder="Код игры"/></label><span className="show-label">Ваша команда</span><div className="show-team-choices" role="group" aria-label="Выбор команды">{teams.map(team => <button key={team.id} type="button" className="show-team-choice" aria-pressed={teamId === team.id} onClick={() => setTeamId(team.id)}><Emblem name={team.emblem} color={team.color}/><span>{team.name}<small>{team.captainId ? 'Капитан уже есть · подключимся участником' : 'Капитан ещё не выбран'}</small></span>{teamId === team.id && <strong aria-hidden="true">✓</strong>}</button>)}</div><label className="show-checkbox"><input name="captain" type="checkbox" checked={captain && !chosen?.captainId} disabled={Boolean(chosen?.captainId)} onChange={event => setCaptain(event.target.checked)}/><span>Я буду капитаном и отвечаю за кнопку. Если капитан уже выбран, подключусь как участник.</span></label><div className="show-form-actions"><button className="show-button primary" disabled={busy || !teamId}>{busy ? 'Подключаем…' : 'Войти в команду'}</button></div><p className="show-note">Оставьте вкладку открытой. После перезагрузки телефон восстановит вашу сессию.</p></>}{error && <p ref={errorMessage} tabIndex={-1} className="show-error" role="alert">{error}</p>}</form></div></main>;
}
