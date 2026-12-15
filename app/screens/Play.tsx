import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { Ability, Actor, GameCommand, GameView, MediaRecord, ShowClient } from '../../shared/model';
import Brand, { SignalMark } from '../components/Brand';
import Emblem from '../components/Emblem';
const AnswerComposer = lazy(() => import('../components/AnswerComposer'));
import { points } from '../lib/russian';
import '../styles/show.css';

type Props = { client: ShowClient; view: GameView | null; actor: Actor | null };
const abilityInfo: Record<Ability, { icon: string; title: string; description: string }> = {
  double: { icon: '×2', title: 'Двойной удар', description: 'Подготовьте до начала фрагмента. Следующий верный ответ принесёт двойные баллы.' },
  second: { icon: '↻', title: 'Второй шанс', description: 'После ошибки вернитесь к ответу на той же подсказке.' },
  joker: { icon: '?', title: 'Джокер', description: 'Личная подсказка появится только на телефоне капитана.' },
};

export default function Play({ client, view, actor }: Props) {
  const [sending, setSending] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [profile, setProfile] = useState(false);
  const [help, setHelp] = useState(false);
  const [name, setName] = useState('');
  const [color, setColor] = useState('#f34724');
  const [emblem, setEmblem] = useState('diamond');
  const [uploading, setUploading] = useState(false);
  const [avatar, setAvatar] = useState<string | null>(null);
  const latch = useRef(false);
  const previousState = useRef('');
  const team = view?.teams.find(t => t.id === actor?.teamId);
  const automatic = view?.settings.answerMode === 'automatic';
  const captain = actor?.role === 'captain' && team?.captainId === actor.id;
  const online = ['online', 'rehearsal'].includes(client.getConnection().status);
  const blocked = team ? view?.blockedTeamIds.includes(team.id) : true;
  const mine = Boolean(team && view?.capturedTeamId === team.id);
  const other = Boolean(view?.capturedTeamId && !mine);
  const open = Boolean(captain && online && !profile && !help && view?.phase === 'buzz-open' && view.audioReady && !blocked && !view.capturedTeamId && !view.resolved);
  const setup = view ? ['intro', 'lobby'].includes(view.phase) : false;
  const editing = view ? ['intro', 'lobby'].includes(view.phase) : false;
  const pause = view?.phase === 'paused' || view?.phase === 'technical-pause';
  const capturedTeam = view?.teams.find(t => t.id === view.capturedTeamId);
  useEffect(() => {
    // Load the full catalogue during the lobby/rules, before the first timed answer.
    if (automatic && captain) void import('../components/AnswerComposer').catch(() => undefined);
  }, [automatic, captain]);
  useEffect(() => {
    if (!setup || !captain || !online || !team || team.ready) return;
    let active = true; let timer: ReturnType<typeof setTimeout> | undefined;
    const ready = async () => {
      try { const result = await client.command({ type: 'ready', teamId: team.id, ready: true }); if (active && !result.ok) timer = setTimeout(ready, 1200); }
      catch { if (active) timer = setTimeout(ready, 1200); }
    };
    void ready();
    return () => { active = false; if (timer) clearTimeout(timer); };
  }, [setup, captain, online, team?.id, team?.ready, client]);
  useEffect(() => {
    const key = `${view?.question?.id}-${view?.hintIndex}-${view?.phase}`;
    if (previousState.current !== key) { previousState.current = key; setMessage(null); setFailed(false); }
  }, [view?.question?.id, view?.hintIndex, view?.phase]);
  useEffect(() => {
    if (team) { setName(team.name); setColor(team.color); setEmblem(team.emblem); }
  }, [team?.name, team?.color, team?.emblem]);
  useEffect(() => {
    let active = true;
    let url: string | null = null;
    setAvatar(null);
    if (team?.avatarId) fetch(client.mediaUrl(team.avatarId), { headers: client.getToken() ? { Authorization: `Bearer ${client.getToken()}` } : {} }).then(response => { if (!response.ok) throw new Error('Avatar unavailable'); return response.blob(); }).then(blob => { if (active) { url = URL.createObjectURL(blob); setAvatar(url); } }).catch(() => undefined);
    return () => { active = false; if (url) URL.revokeObjectURL(url); };
  }, [team?.avatarId, client]);
  useEffect(() => {
    let lock: WakeLockSentinel | null = null; let active = true;
    const request = async () => {
      if (!('wakeLock' in navigator) || document.hidden || !active || lock && !lock.released) return;
      try { const next = await navigator.wakeLock.request('screen'); if (active) lock = next; else await next.release(); } catch {}
    };
    const onVisibility = () => { if (!document.hidden) void request(); };
    void request(); document.addEventListener('visibilitychange', onVisibility);
    return () => { active = false; document.removeEventListener('visibilitychange', onVisibility); void lock?.release(); };
  }, []);
  useEffect(() => {
    if (!profile && !help) return;
    const previousFocus = document.activeElement as HTMLElement | null;
    const dialog = document.querySelector<HTMLElement>('.show-play-page [role="dialog"]');
    const focusable = () => [...(dialog?.querySelectorAll<HTMLElement>('button:not(:disabled), input:not(:disabled), select:not(:disabled), a[href], [tabindex="0"]') || [])];
    focusable()[0]?.focus();
    const handler = (event: KeyboardEvent) => {
      if (event.key === 'Escape') { setProfile(false); setHelp(false); }
      if (event.key === 'Tab') {
        const elements = focusable(); const first = elements[0]; const last = elements.at(-1);
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    };
    document.addEventListener('keydown', handler);
    return () => { document.removeEventListener('keydown', handler); previousFocus?.focus(); };
  }, [profile, help]);

  async function send(command: GameCommand, success?: string) {
    if (latch.current) return;
    latch.current = true; setSending(true); setFailed(false); setMessage(null);
    try {
      const result = await client.command(command);
      if (!result.ok) throw new Error(result.error || 'Действие сейчас недоступно');
      if (success) setMessage(success);
      return true;
    } catch (reason) { setFailed(true); setMessage(reason instanceof Error ? reason.message : 'Связь прервалась. Попробуйте ещё раз.'); return false; }
    finally { latch.current = false; setSending(false); }
  }
  async function buzz() {
    if (!open || sending || latch.current) return;
    navigator.vibrate?.(25);
    await send({ type: 'buzz', teamId: team!.id });
  }
  async function saveProfile(event: React.FormEvent) {
    event.preventDefault();
    if (!team) return;
    if (await send({ type: 'setTeam', teamId: team.id, name: name.trim(), color, emblem }, 'Название, цвет и эмблема сохранены.')) setProfile(false);
  }
  async function uploadAvatar(file: File | undefined) {
    if (!file || !team) return;
    setUploading(true); setFailed(false); setMessage(null);
    try {
      if (file.size > 8 * 1024 * 1024 || !['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error('Нужна фотография JPEG, PNG или WebP до 8 МБ');
      const data = new FormData(); data.append('file', file);
      const media = await client.request<MediaRecord>('/api/avatar', { method: 'POST', body: data });
      const result = await client.command({ type: 'setTeam', teamId: team.id, avatarId: media.id });
      if (!result.ok) throw new Error(result.error || 'Не удалось сохранить фотографию');
      setMessage('Фотография команды сохранена.');
    } catch (reason) { setFailed(true); setMessage(reason instanceof Error ? reason.message : 'Фотография не загрузилась'); }
    finally { setUploading(false); }
  }
  if (!view || !actor || !team) return <main className="show-play-page"><div className="show-play-top"><Brand compact/></div><section className="show-spectator"><SignalMark/><h1 className="show-play-prompt">Сначала найдём<br/>вашу команду.</h1><p>Подключитесь по коду с телевизора. Если вы уже играли, дождитесь восстановления связи.</p><a className="show-button primary" href="#/join">Подключиться к команде</a></section></main>;

  let prompt = 'Приготовьтесь слушать.';
  let subtitle = 'Кнопка откроется одновременно с началом фрагмента.';
  if (!online) { prompt = 'Возвращаем сигнал.'; subtitle = 'Проверьте Wi-Fi. Телефон переподключится автоматически, ваш счёт сохранён.'; }
  else if (pause) { prompt = 'Небольшая пауза.'; subtitle = 'Кнопка закрыта. Продолжим по сигналу ведущего.'; }
  else if (mine && view.phase === 'answering') { prompt = 'Успели первыми!'; subtitle = 'Скажите ответ вслух. Ведущий вас слушает.'; }
  else if (other && view.phase === 'answering') { prompt = 'Слушаем ответ.'; subtitle = `Сейчас отвечает команда «${capturedTeam?.name ?? 'Соперники'}». Ваше время ещё придёт.`; }
  else if (blocked) { prompt = 'Вернёмся на подсказке.'; subtitle = view.settings.abilities && team.abilities.second ? 'Ваш ответ не подошёл. Подождите следующий фрагмент или используйте второй шанс.' : 'Ваш ответ не подошёл. Следующий фрагмент даст новый шанс.'; }
  else if (open) { prompt = view.question?.kind === 'quote' ? 'Узнали фразу? Жмите.' : 'Узнали? Нажимайте.'; subtitle = `${points(view.question?.points ?? 5)} за верный ответ. Говорим после сигнала ведущего.`; }
  else if (view.phase === 'correct') { prompt = 'Точно в ноту.'; subtitle = 'Ведущий подтвердил ответ. Баллы уже на табло.'; }
  else if (view.phase === 'reveal') { prompt = 'Вот тот самый ответ.'; subtitle = view.question?.answer ?? 'Ответ на большом экране.'; }
  else if (view.phase === 'question-results') { prompt = 'Баллы на табло!'; subtitle = 'Посмотрите на телевизор. Следующее задание начнётся автоматически.'; }
  else if (['rules', 'round-intro'].includes(view.phase)) { prompt = 'Сейчас начнём!'; subtitle = 'Посмотрите на телевизор: там три коротких правила этого раунда.'; }
  else if (['round-results', 'break'].includes(view.phase)) { prompt = 'Между хитами.'; subtitle = 'Счёт и следующий шаг — на большом экране.'; }
  else if (view.phase === 'results') { prompt = 'Вот это сыграли!'; subtitle = 'Игра завершена. Итоги можно сохранить на память.'; }
  else if (['winner', 'nominations', 'podium-third', 'podium-second', 'final-countdown'].includes(view.phase)) { prompt = 'Эта ночь — ваша.'; subtitle = 'Посмотрите на большой экран. Начинается финальная церемония.'; }
  if (automatic && online && !pause) {
    if (view.answerStatus?.results) { prompt = 'Ответы на табло.'; subtitle = 'Проверка завершена. Баллы начислены автоматически.'; }
    else if (view.answerStatus?.ownAnswer?.correct) { prompt = 'Команда угадала!'; subtitle = 'Ждём остальные команды. Ответы откроются вместе.'; }
    else if (view.answerStatus?.ownAnswer?.correct === false && view.answerStatus.ownAnswer.hintIndex === view.answerStatus.hintIndex) { prompt = 'Послушаем ещё.'; subtitle = 'Следующая подсказка даст команде новую попытку.'; }
    else if (view.answerStatus?.open) { prompt = 'Есть идеи?'; subtitle = 'Подскажите капитану. Он выберет название на своём телефоне.'; }
  }
  const buzzerLabel = sending ? 'Отправляем…' : mine ? 'Вы первые' : open ? 'Я знаю!' : 'Ждём сигнал';
  const automaticQuestion = automatic && captain && view.question && ['question-ready', 'playing', 'buzz-open', 'answering', 'wrong', 'correct', 'reveal', 'question-results', 'paused', 'technical-pause'].includes(view.phase);

  return <main className="show-play-page"><div className="show-play-top"><Brand compact/><span className="show-play-mode">{view.mode === 'rehearsal' ? 'Репетиция' : online ? 'На связи' : 'Нет связи'}</span></div><div className="show-play-team">{avatar ? <img width={46} height={46} className="show-play-avatar" src={avatar} alt="Фотография команды"/> : <Emblem name={team.emblem} color={team.color}/>}<div className="show-play-team-name">{team.name}<small>{captain ? 'Вы — капитан' : `${actor.name} · участник команды`}</small>{captain && editing && <button className="show-play-profile" onClick={() => setProfile(true)}>Имя, цвет и эмблема</button>}</div><strong className="show-play-score">{team.score}</strong></div>
    {!online && <div className="show-play-alert" role="status">Потеряна связь. Кнопка заблокирована до переподключения.</div>}
    {setup ? <section className="show-play-ready">
      <span className="show-label">До первого раунда</span><h1>{team.ready ? 'Вы в игре!' : 'Собираем команду.'}</h1>
      <p>{captain ? automatic ? 'Нажмите «Ответить», введите часть названия и выберите вариант. Нажмите «Отправить ответ». Если варианта нет в списке, отправьте свой текст.' : 'Держите этот телефон под рукой. Во время игры кнопкой отвечает только капитан.' : 'Помогайте команде узнавать мелодии и фильмы. Ответ выбирает капитан на своём телефоне.'}</p>
      <div className="show-play-roster">{team.members.map(member => <span key={member.id}>{member.name}{member.role === 'captain' ? ' · капитан' : ''}</span>)}</div>
      <div className="show-play-auto-ready" role="status">{team.ready ? '✓ Всё готово. Ждём начала игры.' : 'Подключаем команду…'}</div>
      <p className="show-note">{view.settings.teamPaced ? 'Нужна подсказка? Нажмите «Нужно продолжение». «Не знаю» пропускает задание за 0 баллов.' : automatic ? 'Ответы проверяются автоматически. На каждой новой подсказке — новая попытка. Чем раньше угадаете, тем больше баллов.' : 'Перед каждым раундом на телевизоре появятся три коротких правила. Разбираться во время задания не придётся.'}</p>
    </section> : <>
      <div className="show-play-round"><span>{view.round?.title ?? 'Финальная церемония'}</span><span>{view.question ? `${view.questionIndex + 1} / ${view.round?.questionCount ?? '—'}` : ''}</span></div>
      {automaticQuestion ? <Suspense fallback={<p role="status">Готовим поиск ответов…</p>}><AnswerComposer key={`${view.question!.id}:${team.id}`} client={client} view={view} teamId={team.id} online={online}/></Suspense> : <>
        <h1 className="show-play-prompt" aria-live="polite">{prompt}</h1><p className="show-play-subtitle">{subtitle}</p>
        {captain ? !automatic && <>
          <div className="show-real-buzzer-area"><button className={`show-real-buzzer ${mine ? 'is-captured' : ''}`} onClick={buzz} disabled={!open || sending} aria-label={`${buzzerLabel} ${mine ? 'Ваша команда отвечает.' : open ? 'Нажать кнопку ответа.' : 'Кнопка ответа закрыта.'}`}><SignalMark/><span>{buzzerLabel}</span></button></div>
          <p className={`show-play-feedback ${failed ? 'is-error' : ''}`} role="status">{message ?? (mine ? 'Говорим вслух. Ждём решения ведущего.' : open ? 'Нажмите один раз. Очередь определяет сервер.' : 'Право ответа появится по сигналу.')}</p>
        </> : <section className="show-spectator"><SignalMark/><p>Вы помогаете команде. Кнопка ответа — у капитана: {team.members.find(m => m.id === team.captainId)?.name ?? 'ещё не выбран'}.</p><div className="show-reactions" aria-label="Реакции команды">{[{ label: 'Класс!', value: 'applause' }, { label: 'Ого!', value: 'wow' }, { label: 'Ещё!', value: 'fire' }].map(reaction => <button key={reaction.value} disabled={!online || sending} onClick={() => send({ type: 'reaction', reaction: reaction.value, teamId: team.id }, 'Реакция отправлена.')}>{reaction.label}</button>)}</div><p className="show-play-feedback" role="status">{message}</p></section>}
      </>}
    </>}
    {captain && !setup && !automatic && view.settings.abilities && <><div className="show-abilities">{(Object.keys(abilityInfo) as Ability[]).map(ability => {
      const active = ability === 'double' ? team.doubleArmed : ability === 'second' ? team.secondArmed : team.jokerUsedOn === view.question?.id;
      const allowedPhase = ability === 'double' ? view.phase === 'question-ready' : ability === 'second' ? blocked && ['buzz-open', 'wrong'].includes(view.phase) : ['question-ready', 'buzz-open', 'playing'].includes(view.phase);
      return <button key={ability} className="show-ability" aria-pressed={active} disabled={!team.abilities[ability] || !online || sending || profile || help || !allowedPhase || view.resolved} title={abilityInfo[ability].description} onClick={() => send({ type: 'ability', ability, teamId: team.id }, ability === 'joker' ? 'Подсказка открыта только вам.' : `${abilityInfo[ability].title} активирован.`)}><strong>{abilityInfo[ability].icon}</strong><span>{abilityInfo[ability].title}</span></button>;
    })}</div><p className="show-ability-note">Каждая способность — один раз за игру. <button className="show-play-profile" onClick={() => setHelp(true)}>Как это работает</button></p></>}
    {view.jokerHint && captain && !automatic && <div className="show-joker-hint"><strong>Подсказка только для вас</strong><br/>{view.jokerHint}</div>}
    {setup && message && <p className={`show-play-feedback ${failed ? 'is-error' : ''}`} role="status">{message}</p>}
    {['winner', 'results'].includes(view.phase) && <a className="show-button" href="#/results">Сохранить итоги</a>}
    <p className="show-play-help">{automatic ? 'Звук идёт с телевизора. Ответы проверяются автоматически.' : captain ? 'Держите вкладку открытой. Звук идёт с телевизора.' : 'Решение по ответам принимает ведущий.'}</p>
    {profile && <div className="show-modal-backdrop"><section className="show-modal" role="dialog" aria-modal="true" aria-labelledby="team-profile-title"><div className="show-modal-header"><h2 id="team-profile-title">Характер команды</h2><button className="show-close" onClick={() => setProfile(false)} aria-label="Закрыть настройки команды">×</button></div><form onSubmit={saveProfile}><label className="show-field"><span>Название команды</span><input name="team-name" autoComplete="off" className="show-input" value={name} onChange={event => setName(event.target.value)} minLength={2} maxLength={32} required/></label><span className="show-label">Эмблема</span><div className="show-profile-emblems" role="group" aria-label="Эмблема команды">{['diamond', 'citrus', 'midnight', 'wave', 'star'].map(value => <button key={value} type="button" aria-pressed={emblem === value} onClick={() => setEmblem(value)} aria-label={`Эмблема ${value === 'diamond' ? 'кристалл' : value === 'citrus' ? 'мандарины' : value === 'midnight' ? 'полночь' : value === 'wave' ? 'волна' : 'сигнал'}`}><Emblem name={value} color={color}/></button>)}</div><label className="show-field"><span>Цвет команды</span><input name="team-color" type="color" className="show-color-input" value={color} onChange={event => setColor(event.target.value)}/></label><label className="show-field"><span id="team-avatar-label">Общая фотография · по желанию</span><input aria-labelledby="team-avatar-label" aria-describedby="team-avatar-help" name="team-avatar" type="file" accept="image/jpeg,image/png,image/webp" disabled={uploading || view.mode === 'rehearsal'} onChange={event => void uploadAvatar(event.target.files?.[0])}/><small id="team-avatar-help">{view.mode === 'rehearsal' ? 'В репетиции используйте встроенную эмблему.' : 'JPEG, PNG или WebP до 8 МБ. Фотография видна вашей команде.'}</small></label>{uploading && <p className="show-note">Загружаем фотографию…</p>}{message && <p className={failed ? 'show-error' : 'show-note'} role="status">{message}</p>}<div className="show-form-actions"><button className="show-button primary" disabled={sending || uploading}>Сохранить команду</button></div></form></section></div>}
    {help && <div className="show-modal-backdrop"><section className="show-modal" role="dialog" aria-modal="true" aria-labelledby="ability-help-title"><div className="show-modal-header"><h2 id="ability-help-title">Три момента силы</h2><button className="show-close" onClick={() => setHelp(false)} aria-label="Закрыть правила способностей">×</button></div>{(Object.entries(abilityInfo) as [Ability, typeof abilityInfo[Ability]][]).map(([key, info]) => <div key={key}><h3>{info.icon} {info.title}</h3><p className="show-note">{info.description}</p></div>)}<p className="show-note">Золотой трек и финал могут увеличивать цену задания. Общий множитель не превышает ×4 и всегда виден до ответа.</p><button className="show-button primary" onClick={() => setHelp(false)}>Понятно</button></section></div>}
  </main>;
}
