import { useEffect, useMemo, useRef, useState } from 'react';
import type { Actor, GameView, Phase, ShowClient, Team } from '../../shared/model';
import Brand, { SignalMark } from '../components/Brand';
import Emblem from '../components/Emblem';
import Scoreboard from '../components/Scoreboard';
import QR from '../components/QR';
import { TVAudioEngine, type SoundEvent } from '../lib/audio';
import '../styles/show.css';

type Props = { client: ShowClient; view: GameView | null; actor: Actor | null };
const phaseSound: Partial<Record<Phase, SoundEvent>> = { intro: 'start', 'round-intro': 'round', answering: 'buzz', correct: 'correct', wrong: 'wrong', winner: 'winner', 'countdown': 'countdown', 'final-countdown': 'countdown' };
const formatDuration = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const shortKind: Record<string, string> = { song: 'Название песни', film: 'Название фильма', quote: 'Фильм по словам', speed: 'Песня в другом темпе', sound: 'Фильм по звуку', cartoon: 'Мультфильм', game: 'Название игры', instrumental: 'Песня без голоса', voice: 'Фильм по реплике' };

function useServerClock(view: GameView | null) {
  const [now, setNow] = useState(Date.now());
  const offset = useRef(0);
  useEffect(() => { if (view?.health.serverTime) offset.current = view.health.serverTime - Date.now(); }, [view?.health.serverTime]);
  useEffect(() => {
    if (!view?.deadline) return;
    const timer = setInterval(() => setNow(Date.now()), 200);
    return () => clearInterval(timer);
  }, [view?.deadline]);
  return view?.deadline ? Math.max(0, Math.ceil((view.deadline - now - offset.current) / 1000)) : null;
}

function Spectrum({ engine, phase, low }: { engine: TVAudioEngine; phase: Phase; low: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current;
    if (!element) return;
    const context = element.getContext('2d');
    if (!context) return;
    let frame = 0;
    const values = new Uint8Array(128);
    const count = low ? 48 : 80;
    const draw = () => {
      const ratio = Math.min(devicePixelRatio || 1, low ? 1 : 2);
      const width = Math.max(1, Math.round(element.clientWidth * ratio));
      const height = Math.max(1, Math.round(element.clientHeight * ratio));
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height; }
      context.clearRect(0, 0, width, height);
      context.strokeStyle = '#1420262c'; context.lineWidth = ratio;
      context.beginPath(); context.moveTo(0, height / 2); context.lineTo(width, height / 2); context.stroke();
      engine.spectrum(values);
      const gap = width / count;
      for (let i = 0; i < count; i++) {
        const source = Math.floor(i * values.length / count);
        const bar = Math.max(2 * ratio, values[source] / 255 * height * .92);
        context.fillStyle = i % 4 === 0 ? '#f34724' : '#142026';
        context.fillRect(i * gap + gap * .22, (height - bar) / 2, gap * .45, bar);
      }
      if (engine.running && !document.hidden) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => cancelAnimationFrame(frame);
  }, [engine, phase, low]);
  return <canvas ref={canvas} className="tv-spectrum" aria-label={engine.running ? 'Спектр воспроизводимого звука' : 'Звук сейчас не воспроизводится'}/>;
}

function IntroScene() {
  return <section className="tv-scene tv-intro scene-arrive" aria-label="Заставка">
    <div className="tv-intro-orbits" aria-hidden="true"/><SignalMark className="tv-intro-mark"/>
    <div className="tv-year" aria-hidden="true"><span>20</span><span>27</span></div><div className="tv-year-cut" aria-hidden="true"/>
    <div className="tv-intro-copy"><h1>Встречаем год.<br/>Ловим момент.</h1><p>Музыка, которую вы точно знаете.</p></div>
    <div className="tv-intro-side"><strong>Три команды.<br/>Один сигнал.</strong><span>Время быть первыми.</span></div>
    <div className="tv-folio"><span>Новогодний музыкальный баттл</span><span>Новая частота праздника</span></div>
  </section>;
}

function LobbyScene({ view, client }: { view: GameView; client: ShowClient }) {
  const url = new URL(client.getServerUrl() || location.origin);
  url.hash = `/join${view.health.joinCode ? `?code=${encodeURIComponent(view.health.joinCode)}` : ''}`;
  const ready = view.teams.filter(t => t.ready).length;
  return <section className="tv-scene tv-lobby scene-arrive" aria-label="Подключение команд">
    <div className="tv-lobby-copy"><span className="tv-eyeline">До первого сигнала</span><h1>На одной<br/>частоте.</h1><p>В каждой команде выберите капитана.<br/>Отвечаем с одного телефона.</p>
      <ol className="tv-join-steps"><li>Сканируйте код</li><li>Выберите команду</li><li>Нажмите «Готовы»</li></ol>
      <span className="tv-lobby-ready">{ready === view.teams.length ? 'Все в сборе. Сейчас начнём.' : `Готовы ${ready} из ${view.teams.length} команд`}</span>
    </div>
    <div className="tv-lobby-code">{view.mode === 'rehearsal' ? <div className="tv-virtual-team-mark"><SignalMark/><strong>Репетиция</strong><span>Три виртуальные команды.<br/>Реальные результаты не меняются.</span></div> : <><QR value={url.toString()} size={420}/><strong>Ваша команда ждёт</strong><span>{url.host}</span>{view.health.joinCode && <small>Код игры <b>{view.health.joinCode}</b></small>}</>}</div>
    <div className="tv-lobby-teams">{view.teams.map(team => <div key={team.id} className={team.ready ? 'is-ready' : ''}><Emblem name={team.emblem} color={team.color}/><strong>{team.name}</strong><span>{team.ready ? 'Готовы к игре' : team.members.length ? `${team.members.length} в команде · ждём готовности` : 'Присоединяйтесь'}</span><small>{team.members.filter(m => m.role === 'captain').map(m => `Капитан: ${m.name}`).join('')}</small></div>)}</div>
  </section>;
}

function RulesScene({ view }: { view: GameView }) {
  const isRound = view.phase === 'round-intro';
  const rules = view.round?.instructions?.slice(0, 3) ?? ['Слушайте или читайте подсказку на экране.', 'Узнали ответ — капитан нажимает кнопку.', 'Отвечайте вслух. Баллы подтверждает ведущий.'];
  return <section className={`tv-scene tv-rules scene-arrive ${isRound ? 'round-opening' : ''}`} aria-label={isRound ? 'Знакомство с раундом' : 'Правила игры'}>
    <div className="tv-round-outline" aria-hidden="true">{String(view.round?.number ?? 1).padStart(2, '0')}</div>
    <div className="tv-rules-heading"><span className="tv-eyeline">{isRound ? `Раунд ${view.round?.number ?? 1} из ${view.round?.total ?? 5}` : 'Всё, что нужно знать'}</span><h1>{isRound ? view.round?.title : 'Узнали —<br/>жмите первыми.'}</h1><p>{isRound ? view.round?.description : 'Один телефон на команду. Ответ говорим вслух.'}</p></div>
    <ol className="tv-rule-list">{rules.map((rule, index) => <li key={rule}><span>{index + 1}</span><p>{rule}</p></li>)}</ol>
    <div className="tv-rule-bottom"><span>{view.round?.multiplier && view.round.multiplier > 1 ? `Финальный раунд: все баллы ×${view.round.multiplier}` : 'Чем раньше узнаете, тем больше баллов.'}</span><span>Ошибка — ждём следующую подсказку.<br/>Минусовых баллов нет.</span></div>
  </section>;
}

function QuestionScene({ view, engine }: { view: GameView; engine: TVAudioEngine }) {
  const question = view.question;
  const quote = question?.kind === 'quote';
  const preparing = view.phase === 'question-ready';
  return <section className={`tv-scene tv-question scene-arrive ${quote ? 'is-quote' : ''} ${view.golden ? 'is-golden' : ''}`} aria-label={quote ? 'Задание по словам' : 'Музыкальное задание'}>
    <div className="tv-question-meta"><span>{view.round?.title}</span><span>{view.tieBreakerIndex !== null ? 'Решающая дуэль' : `Раунд ${view.round?.number ?? 1} / ${view.round?.total ?? 5}`} · Задание {view.questionIndex + 1} / {view.round?.questionCount ?? '—'}</span></div>
    <div className="tv-question-heading"><h1>{preparing ? quote ? 'Приготовьтесь<br/>читать между строк.' : 'Ловите<br/>первые ноты.' : quote ? 'Откуда<br/>эта фраза?' : 'Узнаёте<br/>с первых нот?'}</h1><p>{preparing ? 'Сначала подсказка. Затем — ваш сигнал.' : quote ? 'Назовите фильм, сериал или мультфильм.' : `${shortKind[question?.kind ?? 'song']}. Ответ — вслух.`}</p></div>
    <div className="tv-question-points"><strong>{question?.points ?? 5}</strong><span>баллов за ответ</span>{view.golden && <small>Золотой трек · ×2</small>}</div>
    {quote ? <div className="tv-quote-words" aria-live="polite">{question?.words.length ? question.words.map((word, index) => <span key={`${index}-${word}`} style={{ animationDelay: `${index * 45}ms` }}>{word}</span>) : <span className="tv-quote-standby">Пока ни слова.</span>}</div> : <div className="tv-spectrum-frame"><Spectrum engine={engine} phase={view.phase} low={view.settings.lowGraphics}/><span>{preparing ? question?.mediaReady ? 'Звук готов. Ждём ведущего.' : 'Готовим следующий сигнал.' : view.phase === 'playing' ? 'Готовим звук. Кнопки откроются вместе с фрагментом.' : 'Можно отвечать'}</span></div>}
    <div className="tv-hint-ruler"><strong>{quote ? `${question?.words.length ?? 0} ${question?.words.length === 1 ? 'слово' : 'слова'}` : `${formatDuration(question?.duration ?? .5)} секунды`}</strong><div>{[.5, 1, 2, 4, 8].map((duration, index) => <span key={duration} className={index === view.hintIndex ? 'active' : ''}>{quote ? `${5 - index}` : `${formatDuration(duration)} с`}</span>)}</div><span>{view.phase === 'buzz-open' ? 'Капитаны, ваш сигнал' : preparing ? 'Сейчас начнём' : 'Слушаем'}</span></div>
    <Scoreboard teams={view.teams} activeTeamId={view.capturedTeamId} blockedTeamIds={view.blockedTeamIds}/>
  </section>;
}

function AnswerScene({ view, seconds }: { view: GameView; seconds: number | null }) {
  const eventTeamId = [...view.events].reverse().find(e => e.teamId && e.questionId === view.question?.id)?.teamId;
  const team = view.teams.find(t => t.id === (view.capturedTeamId ?? eventTeamId));
  const correct = view.phase === 'correct';
  const wrong = view.phase === 'wrong';
  const delta = [...view.events].reverse().find(e => e.teamId === team?.id && e.delta && e.questionId === view.question?.id)?.delta;
  return <section className={`tv-scene tv-answer scene-arrive ${correct ? 'answer-correct' : wrong ? 'answer-wrong' : ''}`} aria-label={correct ? 'Правильный ответ' : wrong ? 'Неправильный ответ' : 'Команда отвечает'}>
    <div className="tv-answer-orbit" aria-hidden="true"/>
    {team && <Emblem name={team.emblem} color={team.color} className="tv-answer-emblem"/>}
    <div className="tv-answer-copy"><span className="tv-eyeline">{correct ? 'Точно в ноту' : wrong ? 'Почти поймали' : 'Первый сигнал принят'}</span><h1>{team?.name ?? 'Ваш ответ'}</h1><p>{correct ? delta ? `+${delta} баллов. Красиво сыграно.` : 'Ответ засчитан. Красиво сыграно.' : wrong ? 'Эта команда вернётся на следующей подсказке.' : 'Скажите ответ вслух. Ведущий вас слушает.'}</p></div>
    <div className="tv-answer-number">{correct ? <span>✓</span> : wrong ? <span>×</span> : <><strong>{seconds ?? '—'}</strong><small>секунд на ответ</small></>}</div>
    <Scoreboard teams={view.teams} activeTeamId={team?.id} blockedTeamIds={view.blockedTeamIds}/>
  </section>;
}

function RevealScene({ view }: { view: GameView }) {
  return <section className="tv-scene tv-reveal scene-arrive" aria-label="Раскрытие ответа"><SignalMark className="tv-reveal-mark"/><span className="tv-eyeline">Вот тот самый ответ</span><h1>{view.question?.answer ?? 'Ответ появится по команде ведущего'}</h1><p>{view.question?.kind === 'quote' ? 'А ведь знакомая история.' : 'Теперь можно подпевать.'}</p><Scoreboard teams={view.teams}/></section>;
}

function RankingScene({ view, seconds }: { view: GameView; seconds: number | null }) {
  const pause = view.phase === 'break';
  const roundId = view.round?.id;
  const max = Math.max(0, ...view.teams.map(t => roundId ? t.roundScores[roundId] ?? 0 : 0));
  const roundWinners = view.teams.filter(t => max > 0 && roundId && t.roundScores[roundId] === max).map(t => t.name);
  return <section className={`tv-scene tv-ranking scene-arrive ${pause ? 'is-break' : ''}`} aria-label={pause ? 'Перерыв' : 'Результаты раунда'}>
    <div className="tv-ranking-heading"><span className="tv-eyeline">{pause ? 'Выдохнем между хитами' : `${view.round?.title ?? 'Раунд'} завершён`}</span><h1>{pause ? 'Короткая<br/>перезагрузка.' : 'Так звучит<br/>таблица лидеров.'}</h1><p>{pause ? view.holidayAction ?? 'Поговорите с командой, поздравьте друг друга и приготовьтесь к следующему раунду.' : roundWinners.length ? `Раунд за ${roundWinners.join(' и ')}.` : 'Все баллы на экране. Впереди ещё много музыки.'}</p>{pause && seconds !== null && <span className="tv-break-timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}<small>до возвращения</small></span>}</div>
    <Scoreboard teams={view.teams} compact={false}/>
    <div className="tv-ranking-note">{pause ? 'Любое праздничное действие — по желанию.' : 'Это общий счёт. Каждая следующая песня может всё изменить.'}</div>
  </section>;
}

function Trophy() {
  return <svg className="tv-trophy" viewBox="0 0 220 260" aria-hidden="true"><defs><linearGradient id="signal-trophy-metal" x1="0" x2="1"><stop offset="0" stopColor="#52636c"/><stop offset=".22" stopColor="#ecf3f5"/><stop offset=".45" stopColor="#b4c2c9"/><stop offset=".65" stopColor="#fff"/><stop offset="1" stopColor="#81959f"/></linearGradient></defs><path d="M34 22H10v42c0 34 31 52 54 52m122-94h24v42c0 34-31 52-54 52" fill="none" stroke="#90a3ad" strokeWidth="12"/><path d="M40 8h140l-14 112-40 35H94l-40-35Z" fill="url(#signal-trophy-metal)" stroke="#6e8591" strokeWidth="1.5"/><path d="m94 155-7 58h46l-7-58Z" fill="url(#signal-trophy-metal)"/><path d="M65 213h90l20 30H45Z" fill="url(#signal-trophy-metal)" stroke="#90a3ad"/><path d="m110 39 7 23 23 7-23 7-7 23-7-23-23-7 23-7Z" fill="#f34724"/><path d="M40 8h140" stroke="#fff" strokeWidth="3"/></svg>;
}

function CeremonyScene({ view, seconds }: { view: GameView; seconds: number | null }) {
  const ranked = [...view.teams].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  if (view.phase === 'nominations') return <section className="tv-scene tv-nominations scene-arrive"><span className="tv-eyeline">Эта ночь запомнится</span><h1>У каждой команды<br/>своя частота.</h1><div className="tv-award-list">{view.achievements.length ? view.achievements.map(award => <div key={award.id}><span>{award.title}</span><strong>{view.teams.find(t => t.id === award.teamId)?.name}</strong><small>{award.description}</small></div>) : <p>Первые сигналы, неожиданные открытия и ответы, которые мы ещё вспомним.</p>}</div></section>;
  if (view.phase === 'podium-third' || view.phase === 'podium-second') {
    const rank = view.phase === 'podium-third' ? 3 : 2;
    const team = ranked[rank - 1];
    return <section className="tv-scene tv-podium scene-arrive"><div className="tv-podium-rank" aria-hidden="true">{rank}</div><div><span className="tv-eyeline">{rank === 3 ? 'Бронза первого января' : 'Серебро этой ночи'}</span>{team && <Emblem name={team.emblem} color={team.color}/>}<h1>{team?.name ?? 'Команда'}</h1><p>{team?.score ?? 0} баллов. Спасибо за эту игру.</p></div></section>;
  }
  if (view.phase === 'final-countdown') return <section className="tv-scene tv-countdown final scene-arrive"><SignalMark/><span>Чья это была ночь?</span><strong>{seconds ?? 3}</strong><p>Сейчас узнаем.</p></section>;
  const winners = ranked.filter(team => view.winnerIds.includes(team.id));
  const winner = winners[0] ?? ranked[0];
  return <section className="tv-scene tv-winner scene-arrive" aria-label="Победители шоу"><SignalMark className="tv-winner-rays"/><Trophy/><span className="tv-eyeline">{winners.length > 1 ? 'Одна частота. Общая победа.' : 'Первые на новой частоте'}</span><h1>{winners.length > 1 ? winners.map(t => t.name).join(' и ') : winner?.name}</h1><div className="tv-winner-score">{winner?.score ?? 0}<span>баллов</span></div><p>Короли первого января</p><div className="tv-winner-others">{ranked.filter(t => !winners.some(w => w.id === t.id) && t.id !== winner?.id).map((t, i) => <span key={t.id}>{i + 2} место <b>{t.name}</b> {t.score}</span>)}</div></section>;
}

export default function TV({ client, view, actor }: Props) {
  const preview = new URLSearchParams(location.hash.split('?')[1] ?? location.search).get('preview') === '1';
  const engine = useMemo(() => new TVAudioEngine(client), [client]);
  const [activated, setActivated] = useState(false);
  const [audioError, setAudioError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const played = useRef(new Set<string>());
  const mounted = useRef(true);
  const previousPhase = useRef<Phase | null>(null);
  const phase = view?.phase ?? 'intro';
  const cue = view?.question?.cue;
  const seconds = useServerClock(view);
  const offline = client.getConnection().status === 'offline';

  useEffect(() => { mounted.current = true; return () => { mounted.current = false; void engine.destroy(); }; }, [engine]);
  useEffect(() => {
    if (!view || preview) return;
    engine.setVolumes(view.settings.musicVolume, view.settings.effectsVolume);
  }, [engine, preview, view?.settings.musicVolume, view?.settings.effectsVolume]);
  useEffect(() => {
    if (!activated || preview || !cue || phase !== 'question-ready' || actor?.role !== 'tv') return;
    let cancelled = false;
    setAudioError(null);
    engine.prepare(cue).then(() => { if (!cancelled) return client.command({ type: 'audioReady', ready: true }); }).catch(error => {
      if (!cancelled) { setAudioError(error instanceof Error ? error.message : 'Не удалось подготовить звук'); void client.command({ type: 'audioReady', ready: false }); }
    });
    return () => { cancelled = true; };
  }, [engine, client, activated, preview, cue?.id, phase, actor?.role]);
  useEffect(() => {
    if (!activated || preview || !cue || actor?.role !== 'tv' || (phase !== 'playing' && !(phase === 'reveal' && cue.answerReveal)) || played.current.has(cue.id)) return;
    played.current.add(cue.id);
    if (played.current.size > 80) played.current.delete(played.current.values().next().value!);
    engine.prepare(cue).then(() => engine.play(cue, () => { if (mounted.current) void client.command({ type: 'audioEnded' }); })).then(started => {
      if (started && mounted.current && phase === 'playing') void client.command({ type: 'audioReady', ready: true });
    }).catch(error => {
      if (mounted.current) { setAudioError(error instanceof Error ? error.message : 'Звук недоступен'); void client.command({ type: 'audioReady', ready: false }); }
    });
  }, [engine, client, activated, preview, cue?.id, phase, actor?.role]);
  useEffect(() => {
    if (preview || !activated) return;
    if (phase === 'paused' || phase === 'technical-pause' || offline) void engine.pause();
    else {
      void engine.resume();
      if (!['playing', 'buzz-open'].includes(phase) && !(phase === 'reveal' && cue?.answerReveal)) engine.stop();
    }
    if (previousPhase.current !== phase) {
      const event = phaseSound[phase];
      if (event) engine.signal(event);
      previousPhase.current = phase;
    }
  }, [phase, offline, activated, preview, engine, cue?.answerReveal]);
  useEffect(() => {
    if (preview) return;
    const onVisibility = () => { if (document.hidden) void engine.pause(); else if (!['paused', 'technical-pause'].includes(phase) && !offline) void engine.resume(); };
    document.addEventListener('visibilitychange', onVisibility);
    return () => document.removeEventListener('visibilitychange', onVisibility);
  }, [engine, phase, offline, preview]);

  async function activate() {
    setBusy(true); setAudioError(null);
    try { await engine.unlock(); setActivated(true); engine.signal('start'); }
    catch (error) { setAudioError(error instanceof Error ? error.message : 'Браузер не включил звук'); }
    finally { setBusy(false); }
  }
  let content;
  if (!view || phase === 'intro') content = <IntroScene/>;
  else if (phase === 'lobby') content = <LobbyScene view={view} client={client}/>;
  else if (phase === 'rules' || phase === 'round-intro') content = <RulesScene view={view}/>;
  else if (phase === 'countdown') content = <section className="tv-scene tv-countdown scene-arrive"><SignalMark/><span>Слушаем. Узнаём. Жмём.</span><strong>{seconds ?? view.settings.countdownSeconds}</strong><p>Приготовьтесь поймать первый сигнал.</p></section>;
  else if (['question-ready', 'playing', 'buzz-open'].includes(phase)) content = <QuestionScene key={`${view.question?.id}-${view.hintIndex}`} view={view} engine={engine}/>;
  else if (['answering', 'correct', 'wrong'].includes(phase)) content = <AnswerScene key={phase} view={view} seconds={seconds}/>;
  else if (phase === 'reveal') content = <RevealScene view={view}/>;
  else if (phase === 'round-results' || phase === 'break') content = <RankingScene key={phase} view={view} seconds={seconds}/>;
  else if (['paused', 'technical-pause'].includes(phase)) content = <section className="tv-scene tv-pause scene-arrive"><div className="tv-pause-symbol" aria-hidden="true"><i/><i/></div><span className="tv-eyeline">{phase === 'technical-pause' ? 'Сигнал скоро вернётся' : 'Небольшая пауза'}</span><h1>Не теряем<br/>свою частоту.</h1><p>{phase === 'technical-pause' ? 'Ведущие проверяют подключение. Все баллы сохранены.' : 'Продолжим по сигналу ведущего. Все баллы на месте.'}</p><Scoreboard teams={view.teams}/></section>;
  else content = <CeremonyScene view={view} seconds={seconds}/>;

  return <div className={`tv-page ${view?.settings.lowGraphics ? 'low-graphics' : ''} ${view?.settings.motion === 0 ? 'reduced-motion' : ''}`}>
    <div className={`tv-frame ${view?.golden ? 'golden-frame' : ''}`}>
      <header className="tv-header"><Brand/><span>{view?.mode === 'rehearsal' ? 'Репетиция · реальные результаты не меняются' : '01 января 2027 / Новогодний спецвыпуск'}</span></header>
      {content}
      {offline && <div className="tv-connection-curtain" role="status"><SignalMark/><h2>Возвращаем сигнал.</h2><p>Игра приостановлена на этом экране.<br/>Подключение восстановится автоматически.</p></div>}
      {!activated && !preview && actor?.role === 'tv' && <div className="tv-audio-gate"><div><SignalMark/><h2>Сначала —<br/>проверка звука.</h2><p>Включите звук на этом устройстве.<br/>Телефоны команд будут играть без звука.</p><button className="show-button primary" onClick={activate} disabled={busy}>{busy ? 'Включаем…' : 'Включить звук'}</button><button className="show-button quiet" onClick={() => document.documentElement.requestFullscreen?.().catch(() => undefined)}>Развернуть экран</button>{audioError && <p className="show-error" role="alert">{audioError}</p>}</div></div>}
      {activated && audioError && !preview && <div className="tv-audio-error" role="alert"><strong>Нужна проверка звука</strong><span>{audioError}</span><button onClick={() => { played.current.clear(); setActivated(false); }}>Повторить подключение звука</button></div>}
    </div>
  </div>;
}
