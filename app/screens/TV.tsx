import { phoneLink } from '../lib/join-link';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { CSSProperties, ReactNode } from 'react';
import type { Actor, GameView, Phase, ShowClient } from '../../shared/model';
import Brand, { Confetti, Ornament, SignalMark, Trophy } from '../components/Brand';
import Emblem from '../components/Emblem';
import Scoreboard from '../components/Scoreboard';
import QR from '../components/QR';
import { points, plural, seconds as secondsText, words } from '../lib/russian';
import { TVAudioEngine, type SoundEvent } from '../lib/audio';
import '../styles/show.css';
import '../styles/automatic-show.css';

type Props = { client: ShowClient; view: GameView | null; actor: Actor | null };
const phaseSound: Partial<Record<Phase, SoundEvent>> = { intro: 'start', 'round-intro': 'round', answering: 'buzz', correct: 'correct', wrong: 'wrong', 'question-results': 'score', winner: 'winner', 'countdown': 'countdown', 'final-countdown': 'countdown', 'buzz-open': 'open' };
const kindLabels: Record<string, string> = { song: 'Назовите песню', film: 'Назовите фильм', quote: 'Назовите источник фразы', speed: 'Узнайте песню в другом темпе', sound: 'Назовите фильм по звуку', cartoon: 'Назовите мультфильм', game: 'Назовите игру', instrumental: 'Узнайте песню без голоса', voice: 'Назовите фильм по реплике' };
const previewPhases: Phase[] = ['intro', 'lobby', 'rules', 'round-intro', 'break', 'technical-pause'];
const n = (value: number) => value.toLocaleString('ru-RU', { maximumFractionDigits: 1 });
const titleStyle = (text: string, normal = 5): CSSProperties => ({ '--fitted-title': `${text.length > 200 ? 1.4 : text.length > 120 ? 1.8 : text.length > 80 ? 2.4 : text.length > 65 ? Math.min(normal, 2.8) : text.length > 40 ? Math.min(normal, 3.5) : text.length > 25 ? Math.min(normal, 4.1) : normal}cqw` } as CSSProperties);

function useServerClock(view: GameView | null) {
  const [now, setNow] = useState(Date.now()); const offset = useRef(0);
  useEffect(() => { if (view?.health.serverTime) offset.current = view.health.serverTime - Date.now(); }, [view?.health.serverTime]);
  useEffect(() => { if (!view?.deadline) return; setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 150); return () => clearInterval(timer); }, [view?.deadline]);
  return view?.deadline && !['paused', 'technical-pause'].includes(view.phase) ? Math.max(0, Math.ceil((view.deadline - now - offset.current) / 1000)) : null;
}
function useReducedMotion() {
  const [reduced, setReduced] = useState(() => matchMedia('(prefers-reduced-motion: reduce)').matches);
  useEffect(() => { const query = matchMedia('(prefers-reduced-motion: reduce)'); const update = () => setReduced(query.matches); query.addEventListener('change', update); return () => query.removeEventListener('change', update); }, []);
  return reduced;
}
function Spectrum({ engine, phase, low }: { engine: TVAudioEngine; phase: Phase; low: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const element = canvas.current; const context = element?.getContext('2d'); if (!element || !context) return;
    let frame = 0; const values = new Uint8Array(128); const count = low ? 40 : 72;
    const draw = () => {
      cancelAnimationFrame(frame);
      const ratio = Math.min(devicePixelRatio || 1, low ? 1 : 2);
      const width = Math.max(1, Math.round(element.clientWidth * ratio)); const height = Math.max(1, Math.round(element.clientHeight * ratio));
      if (element.width !== width || element.height !== height) { element.width = width; element.height = height; }
      context.clearRect(0, 0, width, height); engine.spectrum(values); const gap = width / count;
      context.strokeStyle = '#adc9b538'; context.lineWidth = ratio; context.beginPath(); context.moveTo(0, height / 2); context.lineTo(width, height / 2); context.stroke();
      for (let i = 0; i < count; i++) {
        const bar = Math.max(2 * ratio, values[Math.floor(i * values.length / count)] / 255 * height * .92);
        context.fillStyle = i % 5 === 0 ? '#f14531' : i % 11 === 0 ? '#f3b742' : '#f4ebcb';
        context.beginPath(); context.roundRect(i * gap + gap * .22, (height - bar) / 2, gap * .5, bar, gap * .25); context.fill();
      }
      if (engine.running && !document.hidden) frame = requestAnimationFrame(draw);
    };
    const onVisibility = () => { if (document.hidden) cancelAnimationFrame(frame); else draw(); };
    const observer = new ResizeObserver(draw); observer.observe(element); document.addEventListener('visibilitychange', onVisibility); draw();
    return () => { cancelAnimationFrame(frame); observer.disconnect(); document.removeEventListener('visibilitychange', onVisibility); };
  }, [engine, phase, low]);
  return <canvas ref={canvas} className="tv-spectrum" aria-label="Спектр настоящего звука с телевизора"/>;
}
function Ribbon({ children, className = '' }: { children: ReactNode; className?: string }) { return <div className={`festive-ribbon ${className}`} aria-hidden="true"><span>{children}</span><SignalMark/><span>{children}</span><SignalMark/><span>2027</span></div>; }
function IntroScene() {
  return <section className="tv-scene tv-intro" aria-label="Заставка">
    <div className="tv-intro-copy"><p className="tv-eyeline">Знакомые хиты. Любимые люди.</p><h1 data-motion="title">У нас тут<br/>Новый год!</h1><p className="tv-intro-lead" data-motion="copy">Три команды, море музыки<br/>и ни одного скучного тоста.</p></div>
    <div className="tv-intro-toys"><i className="tv-ornament-string"/><Ornament className="intro-red"/><Ornament className="intro-silver" label="" variant="silver"/><SignalMark className="intro-spark"/></div>
    <Ribbon>Поём как умеем. Угадываем как боги.</Ribbon><div className="tv-intro-ticket" data-motion="ticket"><strong>Ёлки, это баттл!</strong><span>Праздник начинается с нас.</span></div>
    <footer className="tv-folio"><span>Подключаемся и готовимся шуметь.</span><span>Первый громкий момент нового года</span></footer>
  </section>;
}
function LobbyScene({ view, client }: { view: GameView; client: ShowClient }) {
  const url = phoneLink(view.health, client.getServerUrl());
  const ready = view.teams.filter(t => t.ready).length;
  return <section className="tv-scene tv-lobby" aria-label="Подключение команд">
    <div className="tv-lobby-copy"><p className="tv-eyeline">Собираем своих</p><h1 data-motion="title">Всем хватит<br/>праздника.</h1><p>Один телефон на команду.<br/>Капитан отвечает, остальные помогают.</p><ol className="tv-join-steps"><li>Сканируйте код</li><li>Введите имя</li><li>Выберите свободную команду и войдите</li></ol><strong className="tv-lobby-ready">{ready === view.teams.length ? view.startedAt ? 'Все в сборе. Сейчас начнём!' : 'Все в сборе. Ждём старта!' : `Готовы ${ready} из ${view.teams.length} команд`}</strong></div>
    <div className="tv-lobby-code" data-motion="ticket">{view.mode === 'rehearsal' ? <div className="tv-virtual-team-mark"><SignalMark/><strong>Репетиция</strong><span>Три виртуальные команды.<br/>Телефоны подключаются<br/>в режиме настоящего шоу.</span></div> : <><QR value={url.toString()} size={420}/><strong>Ваша команда ждёт</strong><span>{url.host}</span>{view.health.joinCode && <small>Код игры <b>{view.health.joinCode}</b></small>}</>}</div>
    <div className="tv-lobby-teams">{view.teams.map(team => <div key={team.id} className={team.ready ? 'is-ready' : ''}><Emblem name={team.emblem}/><div><strong>{team.name}</strong><span>{team.ready ? 'Готовы к игре' : team.members.length ? 'Уже на связи — ждём готовности' : 'Присоединяйтесь'}</span><small>{team.members.find(m => m.id === team.captainId)?.name ? `Капитан: ${team.members.find(m => m.id === team.captainId)?.name}` : 'Капитан пока не выбран'}</small></div><i aria-hidden="true">{team.ready ? '✓' : '…'}</i></div>)}</div>
  </section>;
}
function RoundMotif({ id, className = '' }: { id?: string; className?: string }) {
  if (id === 'cinema') return <div className={`round-motif cinema-motif ${className}`} aria-hidden="true"><div className="cinema-film"><i/><i/><i/><span>КИНО</span><i/><i/><i/></div><SignalMark/></div>;
  if (id === 'words') return <div className={`round-motif words-motif ${className}`} aria-hidden="true"><span>«</span><span>»</span><i>Помните?</i></div>;
  if (id === 'childhood') return <div className={`round-motif cassette-motif ${className}`} aria-hidden="true"><div className="cassette-label">Сборник нашей юности</div><div className="cassette-reels"><i/><i/></div><span>НА ПОВТОРЕ / 2007</span></div>;
  if (id === 'chaos') return <div className={`round-motif chaos-motif ${className}`} aria-hidden="true"><SignalMark/><strong>×2</strong><span>Пошумим!</span></div>;
  return <Ornament className={`round-motif ${className}`} label="♪"/>;
}
function RulesScene({ view }: { view: GameView }) {
  const isRound = view.phase === 'round-intro';
  const rules = isRound ? view.round?.instructions.slice(0, 3) || [] : view.settings.teamPaced ? ['Ответьте на телефоне без спешки. На одной подсказке все получают одинаковые баллы.', '«Нужно продолжение» открывает подсказку, когда все решили. За неё дают меньше баллов.', '«Не знаю» пропускает задание. Вы получаете 0 баллов и возвращаетесь в следующем.'] : view.settings.answerMode === 'automatic' ? ['Узнали? Нажмите «Ответить» на телефоне, найдите песню или фильм и отправьте ответ.', 'Музыка звучит 1, 2, 3, 5 и до 10 секунд. На каждой ступени можно попробовать снова.', 'Цитаты и фигурки показываем на 20 секунд. У каждой команды одна попытка.'] : ['Узнали подсказку — капитан жмёт большую кнопку.', 'Отвечайте вслух после сигнала. Ведущий решит, подходит ли ответ.', 'Следующая подсказка даёт новый шанс, но баллов за неё меньше.'];
  return <section className={`tv-scene tv-rules ${isRound ? 'round-opening' : ''} round-${view.round?.id || 'classics'}`} aria-label={isRound ? 'Знакомство с раундом' : 'Правила игры'}>
    <div className="tv-rules-heading"><p className="tv-eyeline">{isRound ? `Раунд ${view.round?.number ?? 1} из ${view.round?.total ?? 5}` : 'Разберёмся за полминуты'}</p><h1 data-motion="title" style={titleStyle(isRound ? view.round?.title || '' : '', 5.2)}>{isRound ? view.round?.title : <>Узнали?<br/>Тогда жмите!</>}</h1><p>{isRound ? view.round?.description : 'Одна команда. Один телефон. И вся ваша музыкальная память.'}</p></div>
    <RoundMotif id={isRound ? view.round?.id : 'classics'} className="rules-motif"/>
    <ol className="tv-rule-list">{rules.map((rule, index) => <li key={rule} data-motion="rule"><span>{index + 1}</span><p>{rule}</p></li>)}</ol>
    <div className="tv-rule-bottom"><strong>{view.round?.multiplier && view.round.multiplier > 1 ? `Финальный раунд: все баллы ×${view.round.multiplier}` : 'За ответ: 5 → 4 → 3 → 2 → 1'}</strong><span>Ошибка не отнимает баллы.<br/>Возвращайтесь на следующей подсказке.</span></div>
  </section>;
}
function FormatRoulette({ kind }: { kind: string }) {
  const formats: Record<string, string> = { song: 'Знакомая песня', film: 'Музыка из кино', quote: 'Знакомая фраза', speed: 'Другой темп', sound: 'Звуки кино', cartoon: 'Мультфильм', game: 'Видеоигра', instrumental: 'Без голоса', voice: 'Реплика из кино' };
  const chosen = formats[kind] || 'Знакомая песня';
  const options = ['Другой темп', 'Без голоса', 'Мультфильм', 'Видеоигра', 'Реплика из кино', 'Звуки кино', chosen];
  return <div className="tv-format-roulette" aria-label={`Формат задания: ${chosen}`}><p>Какой сюрприз нам достался?</p><div className="tv-format-window" aria-hidden="true"><div className="tv-format-track" style={{ '--format-stop': `-${(options.length - 1) * 3.2}cqw` } as CSSProperties}>{options.map((format, index) => <span key={`${index}-${format}`}><SignalMark/>{format}<SignalMark/></span>)}</div></div><small>Узнаём как обычно. Баллы за верный ответ — двойные.</small></div>;
}
function QuestionScene({ view, engine, seconds }: { seconds: number | null; view: GameView; engine: TVAudioEngine }) {
  const q = view.question; const picture = q?.image; const automatic = view.settings.answerMode === 'automatic'; const quote = q?.kind === 'quote' && !q.cue?.mediaId; const preparing = view.phase === 'question-ready'; const childhood = view.round?.id === 'childhood';
  const heading = picture ? 'Из какой истории этот герой?' : quote ? preparing ? 'Сейчас будет знакомая фраза.' : 'Откуда эта фраза?' : preparing ? 'Слушаем внимательно.' : q?.kind === 'quote' ? 'Откуда эта фраза?' : view.round?.id === 'cinema' ? 'Где мы это слышали?' : childhood ? 'Ну эту-то все знают!' : view.round?.id === 'chaos' ? 'Узнайте, если сможете!' : 'Ваш новогодний хит?';
  const counting = automatic && view.phase === 'buzz-open' && view.audioEndedAt != null && seconds !== null;
  const fullQuote = quote && (view.settings.teamPaced || q?.durations?.length === 1);
  const context = fullQuote && (view.settings.teamPaced || counting && seconds <= 10) ? q?.quoteContext : undefined;
  const nextDuration = q?.durations?.[view.hintIndex + 1];
  return <section className={`tv-scene tv-question round-${view.round?.id || 'classics'} ${quote ? 'is-quote' : ''} ${picture ? 'is-figure' : ''} ${view.golden ? `is-golden ${preparing && view.hintIndex === 0 ? 'golden-debut' : ''}` : ''}`} aria-label={picture ? 'Узнайте кино по фигурке' : quote ? 'Задание по словам' : 'Аудиозадание'}>
    <div className="tv-question-meta"><span>{view.round?.title}</span><span>{view.tieBreakerIndex !== null ? 'Решающая дуэль' : `Раунд ${view.round?.number ?? 1} / ${view.round?.total ?? 5}`} · Задание {view.questionIndex + 1} / {view.round?.questionCount ?? '—'}</span></div>
    <div className="tv-question-heading"><h1 data-motion="title">{heading}</h1><p>{preparing ? 'Сначала подсказка. Затем — ваш выход.' : fullQuote ? context || (view.settings.teamPaced ? 'Нужна подсказка? Нажмите «Нужно продолжение» на телефоне.' : 'Назовите фильм или мультфильм. Через 10 секунд появится подсказка.') : picture ? 'Выберите фильм или сериал на телефоне.' : `${kindLabels[q?.kind || 'song']}. ${automatic ? 'Ответьте на телефоне.' : 'Ответ — вслух.'}`}</p></div>
    <div className="tv-question-points" data-motion="ticket"><strong>{q?.points ?? 5}</strong><span>{plural(q?.points ?? 5, ['балл', 'балла', 'баллов'])} за ответ</span>{view.golden && <small>Золотое задание ×2</small>}</div>
    {picture ? <div className="tv-figure-frame">{preparing ? <div className="tv-figure-standby"><SignalMark/><span>Сейчас появится герой</span></div> : <img src={picture} alt="Фигурка: узнайте фильм или сериал" width={800} height={800} decoding="async"/>}</div> : quote ? <div className="tv-quote-words" style={{ '--quote-size': `${(q?.words.join(' ').length || 0) > 180 ? 1.15 : (q?.words.join(' ').length || 0) > 110 ? 1.5 : 2}cqw` } as CSSProperties} aria-live="polite">{fullQuote && q?.words.length ? q.words.join(' ') : q?.words.length ? q.words.map((word, index) => <span key={`${index}-${word}`} style={{ '--word-delay': `${Math.min(index, 6) * 55}ms` } as CSSProperties}>{word}</span>) : <span className="tv-quote-standby">Пока ни слова. Приготовились?</span>}</div> : preparing && view.round?.id === 'chaos' && view.hintIndex === 0 ? <FormatRoulette kind={q?.kind || 'song'}/> : <div className="tv-spectrum-frame"><Spectrum engine={engine} phase={view.phase} low={view.settings.lowGraphics}/><span>{preparing ? q?.mediaReady ? 'Сейчас зазвучит фрагмент.' : 'Готовим следующий фрагмент.' : view.phase === 'playing' ? 'Кнопки откроются вместе со звуком.' : automatic ? 'Узнали? Найдите ответ на телефоне.' : 'Узнали? Капитан, жми!'}</span></div>}
    <div className="tv-hint-ruler"><strong>{picture ? 'Кино по фигурке' : fullQuote ? 'Цитата целиком' : quote ? words(q?.words.length ?? 0) : secondsText(q?.duration ?? 3)}</strong><div>{(q?.durations || [3, 5, 8, 12, 18]).map((duration, index) => <span key={duration} className={index === view.hintIndex ? 'active' : ''}>{picture ? `Подсказка ${index + 1}` : quote ? q?.durations?.length === 1 ? 'Одна попытка' : `${5 - index} б.` : `${n(duration)} с`}</span>)}</div><span role="timer">{view.settings.teamPaced && view.phase === 'buzz-open' ? `Решили ${view.answerStatus?.submittedTeamIds.length} из ${view.answerStatus?.eligibleTeamIds.length}` : counting ? (nextDuration ? `До подсказки (${nextDuration} с) · ${seconds} с` : `До конца ответа · ${seconds} с`) : view.phase === 'buzz-open' ? 'Можно отвечать' : preparing ? 'Сейчас начнём' : 'Слушаем'}</span></div>
  </section>;
}
function AnswerScene({ view, seconds }: { view: GameView; seconds: number | null }) {
  const eventTeam = [...view.events].reverse().find(e => e.teamId && e.questionId === view.question?.id)?.teamId; const team = view.teams.find(t => t.id === (view.capturedTeamId ?? eventTeam));
  const correct = view.phase === 'correct'; const wrong = view.phase === 'wrong'; const delta = [...view.events].reverse().find(e => e.teamId === team?.id && e.delta && e.questionId === view.question?.id)?.delta;
  return <section className={`tv-scene tv-answer ${correct ? 'answer-correct' : wrong ? 'answer-wrong' : ''}`} aria-label={correct ? 'Правильный ответ' : wrong ? 'Неправильный ответ' : 'Команда отвечает'}>
    <SignalMark className="tv-answer-burst"/>{correct && <Confetti count={24}/>}
    {team && <Emblem name={team.emblem} className="tv-answer-emblem"/>}
    <div className="tv-answer-copy"><p className="tv-eyeline">{correct ? 'Вот это попадание!' : wrong ? 'Не в этот раз.' : 'Успели первыми!'}</p><h1 data-motion="title" style={titleStyle(team?.name || '', 5.3)}>{team?.name ?? 'Ваш ответ'}</h1><p>{correct ? delta ? `+${points(delta)}. Красиво сыграно!` : 'Ответ засчитан. Красиво сыграно!' : wrong ? 'Новый фрагмент — новый шанс. Остальные команды могут отвечать.' : 'Говорите вслух. Ведущий вас слушает.'}</p></div>
    <div className="tv-answer-number" data-motion="ticket">{correct ? <strong>✓</strong> : wrong ? <strong>×</strong> : <><strong>{seconds ?? '—'}</strong><small>{secondsText(seconds ?? view.settings.answerSeconds).replace(/^\S+\s/, '')}<br/>на ответ</small></>}</div>
  </section>;
}
function AnswerOrder({ view }: { view: GameView }) {
  const results = view.answerStatus?.results;
  if (!results?.length) return null;
  return <div className="tv-auto-results" aria-label="Кто ответил первым">{results.map(result => <div key={result.teamId} className={result.correct ? 'is-correct' : 'is-incorrect'}><span>{result.correct ? `${result.rank}-е место` : result.decision === 'pass' ? 'Пропуск' : 'Не угадали'}</span><strong>{view.teams.find(team => team.id === result.teamId)?.name}</strong><small>{(result.elapsedMs / 1000).toLocaleString('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} с · {result.correct ? '+' : ''}{points(result.points)}</small></div>)}</div>;
}
function RevealScene({ view }: { view: GameView }) {
  const answer = view.question?.answer || 'Ответ появится на экране.';
  return <section className={`tv-scene tv-reveal reveal-${view.question?.revealAnimation || 'ribbon'} ${view.answerStatus?.results ? 'has-auto-results' : ''} ${view.question?.image ? 'has-figure' : ''}`} aria-label="Раскрытие ответа"><Ornament label="♪" className="reveal-toy" variant="gold"/><p className="tv-eyeline">Так вот что это было!</p><h1 data-motion="title" style={titleStyle(answer, 5.5)}>{answer}</h1><p>{view.question?.image ? 'Знакомый герой. Знакомая история.' : view.question?.kind === 'quote' ? 'Знакомая история. Теперь точно вспомнили.' : 'Теперь можно подпевать.'}</p>{view.question?.image && <img className="tv-reveal-figure" src={view.question.image} alt="Фигурка из раскрытого фильма" width={800} height={800}/>}<AnswerOrder view={view}/></section>;
}
function RankingScene({ view, seconds }: { view: GameView; seconds: number | null }) {
  const pause = view.phase === 'break'; const id = view.round?.id; const max = Math.max(0, ...view.teams.map(t => id ? t.roundScores[id] || 0 : 0));
  const winners = view.teams.filter(t => max > 0 && id && t.roundScores[id] === max).map(t => t.name);
  return <section className={`tv-scene tv-ranking ${pause ? 'is-break' : ''}`} aria-label={pause ? 'Перерыв' : 'Результаты раунда'}>
    <div className="tv-ranking-heading"><p className="tv-eyeline">{pause ? 'Немного выдохнем' : `Раунд «${view.round?.title || ''}» завершён`}</p><h1 data-motion="title">{pause ? <>Быстрый тост.<br/>И снова в бой.</> : <>Кто тут<br/>разошёлся?</>}</h1><p>{pause ? view.holidayAction || 'Обнимитесь, поздравьте друг друга и приготовьтесь к следующему раунду.' : winners.length ? <>Лучший результат раунда:<br/><strong>{winners.join(' и ')}</strong></> : 'Все баллы на экране. Впереди ещё много музыки.'}</p>{pause && seconds !== null && <span className="tv-break-timer">{Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, '0')}<small>до возвращения</small></span>}</div>
    <div className="tv-ranking-note">{pause ? 'Любое праздничное действие — по желанию.' : 'Это общий счёт. Следующий раунд ещё может всё изменить.'}</div>
  </section>;
}
function QuestionResultsScene({ view, reduced }: { view: GameView; reduced: boolean }) {
  const [counted, setCounted] = useState(reduced);
  useEffect(() => { if (reduced) { setCounted(true); return; } const timer = setTimeout(() => setCounted(true), 850); return () => clearTimeout(timer); }, [reduced]);
  const before = view.questionStartScores || {};
  const teams = counted ? view.teams : view.teams.map(team => ({ ...team, score: before[team.id] ?? team.score }));
  const rewarded = view.teams.filter(team => team.score > (before[team.id] ?? team.score));
  return <section className={`tv-scene tv-ranking tv-question-results ${counted ? 'is-counted' : ''}`} aria-label="Счёт после задания">
    <div className="tv-ranking-heading"><p className="tv-eyeline">Задание {view.questionIndex + 1} завершено</p><h1 data-motion="title">{rewarded.length ? <>Баллы в копилку!</> : <>Дальше —<br/>новый шанс!</>}</h1><div className="tv-score-gains" aria-live="polite">{rewarded.length ? rewarded.map(team => <p key={team.id}><span>{team.name}</span><strong>+{team.score - (before[team.id] ?? team.score)}</strong></p>) : <p>Этот ответ остался загадкой.<br/>Впереди ещё много знакомых хитов.</p>}</div></div>
    <Scoreboard teams={teams} compact={false} animate={!reduced}/>
    <div className="tv-ranking-note"><span>Шоу продолжится автоматически.</span><div className="tv-next-progress" aria-hidden="true"><i/></div></div>
  </section>;
}
function CeremonyScene({ view, seconds }: { view: GameView; seconds: number | null }) {
  const ranked = [...view.teams].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id));
  if (view.phase === 'nominations') return <section className="tv-scene tv-nominations"><p className="tv-eyeline">Прежде чем узнаем победителя</p><h1 data-motion="title">Каждому —<br/>свой звёздный момент.</h1><div className="tv-award-list">{view.achievements.length ? view.achievements.map(a => <div key={a.id} data-motion="rule"><SignalMark/><span>{a.title}</span><strong>{view.teams.find(t => t.id === a.teamId)?.name}</strong><small>{a.description}</small></div>) : <p>Спасибо всем, кто узнавал, спорил, подпевал и не сдавался.</p>}</div></section>;
  if (view.phase === 'podium-third' || view.phase === 'podium-second') {
    const rank = view.phase === 'podium-third' ? 3 : 2; const team = ranked[rank - 1]; const sharedWinner = team && view.winnerIds.length > 1 && view.winnerIds.includes(team.id);
    const sharedSilver = !sharedWinner && ranked[1]?.score === ranked[2]?.score;
    const names = sharedWinner ? 'Победу делим!' : sharedSilver && rank === 3 ? 'Двойное серебро!' : sharedSilver ? ranked.slice(1).map(t => t.name).join(' и ') : team?.name || 'Команда';
    return <section className="tv-scene tv-podium"><div className="tv-podium-rank" aria-hidden="true">{sharedWinner || sharedSilver && rank === 3 ? '=' : rank}</div><div><p className="tv-eyeline">{sharedWinner ? 'Сегодня пьедестал особенный' : sharedSilver ? 'Серебро на двоих' : rank === 3 ? 'Бронза первого января' : 'Серебро этой ночи'}</p>{!sharedWinner && !sharedSilver && team && <Emblem name={team.emblem}/>}<h1 data-motion="title" style={titleStyle(names, 5.2)}>{names}</h1><p>{sharedWinner ? 'У нас несколько победителей с одинаковым счётом. Сейчас объявим всех.' : sharedSilver && rank === 3 ? 'Две команды делят второе место. Сейчас назовём обе.' : `${points(team?.score || 0)}${sharedSilver ? ' у каждой команды' : ''}. Спасибо за эту игру!`}</p></div></section>;
  }
  if (view.phase === 'final-countdown') return <section className="tv-scene tv-countdown final"><SignalMark/><span>А теперь — главный момент.</span><strong key={seconds}>{seconds ?? 3}</strong><p>Чья это была ночь?</p></section>;
  const winners = ranked.filter(t => view.winnerIds.includes(t.id)); const winner = winners[0] || ranked[0]; const winnerNames = winners.length > 1 ? winners.map(t => t.name).join(' и ') : winner?.name || 'Победители';
  return <section className="tv-scene tv-winner" aria-label="Победители шоу"><Confetti count={view.settings.lowGraphics ? 18 : 48}/><SignalMark className="tv-winner-rays"/><Trophy/><p className="tv-eyeline">{winners.length > 1 ? 'Общая победа. Общий праздник.' : 'Эта ёлка — ваша!'}</p><h1 data-motion="title" style={titleStyle(winnerNames, 6.4)}>{winnerNames}</h1><div className="tv-winner-score" data-motion="ticket">{winner?.score ?? 0}<span>{plural(winner?.score ?? 0, ['балл', 'балла', 'баллов'])}</span></div><p>Короли первого января</p><Ribbon>Вы разнесли!</Ribbon><div className="tv-winner-others">{ranked.filter(t => !winners.some(w => w.id === t.id) && t.id !== winner?.id).map(t => <span key={t.id}><b>{t.name}</b> {points(t.score)}</span>)}</div></section>;
}

export default function TV({ client, view, actor }: Props) {
  const query = new URLSearchParams(location.hash.split('?')[1] || location.search); const preview = query.get('preview') === '1'; const override = query.get('previewPhase') as Phase;
  const displayView = preview && view && previewPhases.includes(override) ? { ...view, phase: override } : view;
  const engine = useMemo(() => new TVAudioEngine(client), [client]); const engineRef = useRef(engine); engineRef.current = engine;
  const stage = useRef<HTMLDivElement>(null); const [activated, setActivated] = useState(false); const [audioError, setAudioError] = useState<string | null>(null); const [busy, setBusy] = useState(false);
  const fullDocument = document as Document & { webkitFullscreenElement?: Element | null; webkitExitFullscreen?: () => void };
  const fullElement = document.documentElement as HTMLElement & { webkitRequestFullscreen?: () => void };
  const [fullscreen, setFullscreen] = useState(() => Boolean(fullDocument.fullscreenElement || fullDocument.webkitFullscreenElement));
  const [fullscreenHint, setFullscreenHint] = useState(false);
  useEffect(() => {
    const sync = () => setFullscreen(Boolean(fullDocument.fullscreenElement || fullDocument.webkitFullscreenElement));
    document.addEventListener('fullscreenchange', sync);
    document.addEventListener('webkitfullscreenchange', sync);
    return () => { document.removeEventListener('fullscreenchange', sync); document.removeEventListener('webkitfullscreenchange', sync); };
  }, [fullDocument]);
  async function toggleFullscreen() {
    setFullscreenHint(false);
    try {
      if (fullDocument.fullscreenElement || fullDocument.webkitFullscreenElement) {
        if (fullDocument.exitFullscreen) await fullDocument.exitFullscreen();
        else if (fullDocument.webkitExitFullscreen) fullDocument.webkitExitFullscreen();
      } else if (fullElement.requestFullscreen) await fullElement.requestFullscreen();
      else if (fullElement.webkitRequestFullscreen) fullElement.webkitRequestFullscreen();
      else setFullscreenHint(true);
    } catch { setFullscreenHint(true); }
  }
  const fullscreenLabel = fullscreen ? 'Выйти из полного экрана' : 'Развернуть экран';
  const fullscreenHelp = 'На iPhone: поверните экран горизонтально и в меню страницы Safari выберите «Скрыть панель инструментов», если доступно. На компьютере используйте полноэкранный режим браузера.';
  const [preparedCueId, setPreparedCueId] = useState<string | null>(null); const [audioBlocked, setAudioBlocked] = useState(false);
  const [pageVisible, setPageVisible] = useState(() => !document.hidden); const hiddenCue = useRef<string | null>(null);
  const played = useRef(new Set<string>()); const mounted = useRef(true); const previousPhase = useRef<Phase | null>(null); const previousGolden = useRef(''); const lastEvent = useRef('');
  const [overlay, setOverlay] = useState<{ type: string; text: string } | null>(null); const overlayTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const phase = displayView?.phase || 'intro'; const cue = view?.question?.cue; const seconds = useServerClock(displayView); const systemReduced = useReducedMotion();
  const needsAudio = Boolean(cue && (!view?.question?.image || cue.mediaId) && (view?.question?.kind !== 'quote' || cue.mediaId));
  const reduced = systemReduced || displayView?.settings.motion === 0 || !!displayView?.settings.lowGraphics;
  const offline = client.getConnection().status === 'offline'; const canAudio = actor?.role === 'tv' || view?.mode === 'rehearsal' && (actor?.role === 'host' || actor?.role === 'admin');
  const sceneKey = `${phase}:${['question-ready', 'playing', 'buzz-open', 'answering', 'correct', 'wrong', 'reveal', 'question-results'].includes(phase) ? view?.question?.id || '' : ''}:${view?.hintIndex ?? 0}`;

  useEffect(() => { mounted.current = true; played.current.clear(); hiddenCue.current = null; setActivated(false); setPreparedCueId(null); setAudioBlocked(false); return () => { mounted.current = false; if (overlayTimer.current) clearTimeout(overlayTimer.current); queueMicrotask(() => { if (!mounted.current || engineRef.current !== engine) void engine.destroy(); }); }; }, [engine]);
  useEffect(() => { if (!view || preview) return; engine.setVolumes(view.settings); engine.setScene(phase); }, [engine, preview, phase, activated, view?.settings]);
  const pendingRevealAudio = phase === 'reveal' && Boolean(cue?.answerReveal) && view?.audioEndedAt == null;
  const audioPhase = phase === 'question-ready' || phase === 'playing' || pendingRevealAudio;
  const playbackPhase = phase === 'playing' || pendingRevealAudio;
  useEffect(() => { setPreparedCueId(null); if (engine.cueId && engine.cueId !== cue?.id) engine.stop(); }, [cue?.id, engine, activated, offline, audioPhase, pageVisible]);
  useEffect(() => {
    if (!activated || !engine.activated || preview || offline || !pageVisible || !cue || cue.id === hiddenCue.current || !needsAudio || !audioPhase || !canAudio) return;
    let cancelled = false; let claimed = false;
    const current = () => { const latest = client.getView(); return !cancelled && mounted.current && !document.hidden && cue.id !== hiddenCue.current && latest?.question?.cue?.id === cue.id && (['question-ready', 'playing'].includes(latest?.phase || '') || latest?.phase === 'reveal' && latest.question.cue?.answerReveal && latest.audioEndedAt == null) && client.getConnection().status !== 'offline'; };
    const reject = (message: string) => { setPreparedCueId(null); setAudioBlocked(true); setAudioError(message); engine.stop(); void engine.pause(); };
    void (async () => {
      try {
        // Claim is a server lease only: it never opens buzzers or starts the clock.
        const claim = await client.command({ type: 'audioClaim', cueId: cue.id });
        if (!current()) return;
        if (!claim.ok) { reject(claim.error || 'Этот телевизор не получил право на звук.'); return; }
        claimed = true;
        await engine.prepare(cue);
        if (!current()) return;
        if (client.getView()?.phase === 'question-ready') {
          const ready = await client.command({ type: 'audioReady', cueId: cue.id, ready: true });
          if (!current()) return;
          if (!ready.ok) { reject(ready.error || 'Не удалось подтвердить готовность звука.'); return; }
        }
        if (current()) { setAudioError(null); setAudioBlocked(false); setPreparedCueId(cue.id); }
      } catch (error) {
        if (!current()) return;
        reject(error instanceof Error ? error.message : 'Не удалось подготовить звук.');
        // A failed claim returns above; a secondary TV never sends a false-ready ack.
        if (claimed) void client.command({ type: 'audioReady', cueId: cue.id, ready: false });
      }
    })();
    return () => { cancelled = true; };
  }, [engine, client, activated, preview, offline, cue?.id, canAudio, needsAudio, audioPhase, pageVisible]);
  useEffect(() => {
    if (!activated || !engine.activated || preview || offline || !pageVisible || audioBlocked || !cue || cue.id === hiddenCue.current || !needsAudio || !canAudio || !playbackPhase || preparedCueId !== cue.id || played.current.has(cue.id)) return;
    let cancelled = false; played.current.add(cue.id); if (played.current.size > 80) played.current.delete(played.current.values().next().value!);
    const current = () => { const latest = client.getView(); return !cancelled && mounted.current && !document.hidden && cue.id !== hiddenCue.current && (latest?.phase === 'playing' || latest?.phase === 'reveal' && latest.question?.cue?.answerReveal && latest.audioEndedAt == null) && latest?.question?.cue?.id === cue.id && client.getConnection().status !== 'offline'; };
    void (async () => {
      try {
        await engine.resume(); if (!current()) return;
        const started = await engine.play(cue, () => { if (mounted.current) void client.command({ type: 'audioEnded', cueId: cue.id }); });
        if (!started || !current()) return;
        const ready = await client.command({ type: 'audioReady', cueId: cue.id, ready: true });
        if (!ready.ok && mounted.current && client.getView()?.question?.cue?.id === cue.id) { setPreparedCueId(null); setAudioBlocked(true); setAudioError(ready.error || 'Эфирный звук не подтверждён.'); engine.stop(); void engine.pause(); }
      } catch (error) {
        if (!current()) return;
        played.current.delete(cue.id); setPreparedCueId(null); setAudioBlocked(true); setAudioError(error instanceof Error ? error.message : 'Звук недоступен.'); engine.stop(); void engine.pause();
        void client.command({ type: 'audioReady', cueId: cue.id, ready: false });
      }
    })();
    return () => { cancelled = true; };
  }, [engine, client, activated, preview, offline, audioBlocked, preparedCueId, cue?.id, phase, canAudio, needsAudio, pageVisible, playbackPhase]);
  useEffect(() => {
    if (preview || !activated) return;
    if (offline) engine.stop();
    if (phase === 'paused' || phase === 'technical-pause' || offline || audioBlocked || !pageVisible) void engine.pause();
    else { void engine.resume(); if (!['playing', 'buzz-open'].includes(phase) && !(phase === 'reveal' && cue?.answerReveal)) engine.stop(); }
    if (previousPhase.current !== phase) { const event = phaseSound[phase]; if (event) engine.signal(event); previousPhase.current = phase; }
  }, [phase, offline, activated, preview, engine, cue?.answerReveal, audioBlocked, pageVisible]);
  useEffect(() => {
    if (preview) return;
    const visibility = () => {
      setPageVisible(!document.hidden);
      if (!document.hidden || !activated) return;
      engine.stop(); void engine.pause(); setPreparedCueId(null);
      const current = client.getView(); const id = current?.question?.cue?.id;
      if (canAudio && id && ['question-ready', 'playing', 'buzz-open', 'answering', 'correct', 'wrong', 'reveal'].includes(current?.phase || '')) {
        hiddenCue.current = id;
        void client.command({ type: 'audioReady', cueId: id, ready: false });
      }
    };
    document.addEventListener('visibilitychange', visibility);
    return () => document.removeEventListener('visibilitychange', visibility);
  }, [engine, client, activated, preview, canAudio]);
  useEffect(() => {
    const event = view?.events.at(-1); if (!event || event.id === lastEvent.current) return; lastEvent.current = event.id;
    if (['ability', 'reaction', 'ready'].includes(event.type)) { setOverlay({ type: event.type, text: event.text }); if (activated && !preview) engine.signal(event.type === 'ability' ? 'ability' : 'join'); if (overlayTimer.current) clearTimeout(overlayTimer.current); overlayTimer.current = setTimeout(() => setOverlay(null), 2400); }
  }, [view?.events, activated, preview, engine]);
  useEffect(() => { const id = view?.golden ? view.question?.id || '' : ''; if (id && id !== previousGolden.current && activated && !preview) engine.signal('golden'); previousGolden.current = id; }, [view?.golden, view?.question?.id, activated, preview, engine]);
  useEffect(() => {
    if (!stage.current || reduced) return; let cancelled = false; let cleanup: (() => void) | undefined;
    void import('gsap').then(({ gsap }) => {
      if (cancelled || !stage.current) return;
      const context = gsap.context(() => {
        const timeline = gsap.timeline({ defaults: { ease: 'power3.out' } });
        const title = stage.current!.querySelector('[data-motion="title"]'); const ticket = stage.current!.querySelectorAll('[data-motion="ticket"]'); const rules = stage.current!.querySelectorAll('[data-motion="rule"]');
        if (phase === 'intro') { timeline.from('.intro-red', { y: -230, rotation: -22, duration: 1.45, ease: 'elastic.out(.7,.5)' }, 0).from('.intro-silver', { y: -170, rotation: 28, duration: 1.3, ease: 'back.out(1.7)' }, .18).from('.intro-spark', { scale: 0, rotation: -75, duration: .7 }, .3); }
        if (title) timeline.from(title, { y: phase === 'winner' ? 60 : 25, rotation: phase === 'winner' ? -4 : -1.5, opacity: 0, duration: phase === 'winner' ? .85 : .55, clearProps: 'transform,opacity' }, phase === 'intro' ? .2 : .03);
        if (ticket.length) timeline.from(ticket, { scale: .8, rotation: -10, opacity: 0, duration: .65, stagger: .08, ease: 'back.out(1.4)', clearProps: 'transform,opacity' }, .17);
        if (rules.length) timeline.from(rules, { x: -18, opacity: 0, duration: .4, stagger: .1, clearProps: 'transform,opacity' }, .2);
        if (phase === 'winner') timeline.from('.festive-trophy', { y: 80, rotation: -28, scale: .7, opacity: 0, duration: 1.1, ease: 'back.out(1.5)' }, .18);
      }, stage); cleanup = () => context.revert();
    });
    return () => { cancelled = true; cleanup?.(); };
  }, [sceneKey, reduced]);
  async function activate() { setBusy(true); setAudioError(null); try { await engine.unlock(); if (!mounted.current) return; if (view) engine.setVolumes(view.settings); engine.setScene(phase); setActivated(true); engine.signal('start'); } catch (error) { setAudioError(error instanceof Error ? error.message : 'Браузер не включил звук.'); } finally { if (mounted.current) setBusy(false); } }
  const expandedScores = ['round-results', 'break'].includes(phase);
  const visibleScores = expandedScores || ['question-ready', 'playing', 'buzz-open', 'answering', 'correct', 'wrong', 'reveal', 'paused', 'technical-pause'].includes(phase);
  let content: ReactNode;
  if (displayView && phase === 'intro' && activated && displayView.health.joinCode && displayView.mode === 'live') content = <LobbyScene view={displayView} client={client}/>;
  else if (!displayView || phase === 'intro') content = <IntroScene/>;
  else if (phase === 'lobby') content = <LobbyScene view={displayView} client={client}/>;
  else if (phase === 'rules' || phase === 'round-intro') content = <RulesScene view={displayView}/>;
  else if (phase === 'countdown') content = <section className="tv-scene tv-countdown"><SignalMark/><span>Слушаем. Узнаём. Жмём.</span><strong key={seconds}>{seconds ?? displayView.settings.countdownSeconds}</strong><p>Поймайте первый хит нового года.</p></section>;
  else if (['question-ready', 'playing', 'buzz-open'].includes(phase)) content = <QuestionScene key={`${displayView.question?.id}-${displayView.hintIndex}`} view={displayView} engine={engine} seconds={seconds}/>;
  else if (['answering', 'correct', 'wrong'].includes(phase)) content = <AnswerScene view={displayView} seconds={seconds}/>;
  else if (phase === 'reveal') content = <RevealScene view={displayView}/>;
  else if (phase === 'question-results') content = <QuestionResultsScene key={displayView.question?.id} view={displayView} reduced={reduced}/>;
  else if (phase === 'round-results' || phase === 'break') content = <RankingScene view={displayView} seconds={seconds}/>;
  else if (['paused', 'technical-pause'].includes(phase)) content = <section className="tv-scene tv-pause"><div className="tv-pause-symbol" aria-hidden="true"><i/><i/></div><p className="tv-eyeline">{phase === 'technical-pause' ? 'Праздник подождёт минутку' : 'Небольшая пауза'}</p><h1 data-motion="title">Ёлки на месте.<br/>Баллы тоже.</h1><p>{phase === 'technical-pause' ? 'Ведущие проверяют подключение. Скоро продолжим.' : 'Продолжим по сигналу ведущего. Можно выдохнуть.'}</p></section>;
  else content = <CeremonyScene view={displayView} seconds={seconds}/>;
  return <main className={`tv-page ${displayView?.settings.lowGraphics ? 'low-graphics' : ''} ${reduced ? 'reduced-motion' : ''}`}><div ref={stage} className={`tv-frame tv-stage ${displayView?.golden ? 'golden-frame' : ''} transition-${displayView?.round?.transition || 'ribbon'}`} data-phase={phase} data-round={displayView?.round?.id || 'classics'} data-question={displayView?.question?.id || ''}>
    <header className="tv-header"><Brand/><span>{displayView?.mode === 'rehearsal' ? 'Репетиция · играем с виртуальными командами' : 'Первое января. Начинаем год со своих.'}</span>{(activated || preview || !canAudio) && <button type="button" className="tv-fullscreen-button" aria-label={fullscreenLabel} title={fullscreenLabel} aria-pressed={fullscreen} onClick={toggleFullscreen} style={{flexShrink:0,display:'grid',placeItems:'center',width:'max(28px,3cqw)',height:'max(28px,3cqw)',padding:4,border:'1px solid #f4ebcb80',borderRadius:8,background:'#052e28',color:'#f4ebcb',cursor:'pointer'}}><svg aria-hidden="true" width="72%" height="72%" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{fullscreen ? <path d="M4 9h5V4m11 5h-5V4M4 15h5v5m11-5h-5v5"/> : <path d="M9 4H4v5m11-5h5v5M9 20H4v-5m11 5h5v-5"/>}</svg></button>}</header>{fullscreenHint && (activated || preview || !canAudio) && <div role="status" style={{position:'absolute',top:'7cqw',right:'4cqw',zIndex:50,maxWidth:'min(85%,420px)',background:'#052e28',color:'#fff',padding:10,borderRadius:8,fontSize:'max(12px,1.1cqw)'}}>{fullscreenHelp}<button type="button" onClick={()=>setFullscreenHint(false)} style={{display:'block',marginTop:6}}>Закрыть</button></div>}<div className="tv-scene-slot" key={sceneKey}>{content}</div>
    {displayView && visibleScores && <Scoreboard answers={['question-ready', 'playing', 'buzz-open'].includes(phase) ? displayView.answerStatus : undefined} teams={displayView.teams} compact={!expandedScores} activeTeamId={displayView.capturedTeamId || (phase === 'correct' ? displayView.lastCorrectTeamId : null)} activeLabel={phase === 'correct' ? 'Ответ засчитан' : 'Команда отвечает'} blockedTeamIds={displayView.blockedTeamIds} animate={!reduced}/>}
    {overlay && <div className={`tv-event-toast event-${overlay.type}`} role="status"><SignalMark/><span>{overlay.text}</span></div>}
    {offline && <div className="tv-connection-curtain" role="status"><SignalMark/><h2>Возвращаем праздник.</h2><p>Телевизор потерял связь.<br/>Баллы сохранены, подключение восстановится автоматически.</p></div>}
    {!activated && !preview && canAudio && <div className="tv-audio-gate" role="dialog" aria-modal="true" aria-labelledby="tv-audio-title"><div><Ornament label="♪"/><h2 id="tv-audio-title">Включаем<br/>праздник!</h2><p>Нажмите один раз — дальше музыка звучит сама.<br/>Весь звук идёт с телевизора.</p><button className="show-button primary" onClick={activate} disabled={busy}>{busy ? 'Включаем…' : 'Включить звук'}</button><button className="show-button quiet" onClick={toggleFullscreen}>{fullscreenLabel}</button>{fullscreenHint && <p role="status">{fullscreenHelp}</p>}{audioError && <p className="show-error" role="alert">{audioError}</p>}</div></div>}
    {activated && audioError && !preview && <div className="tv-audio-error" role="alert"><strong>Проверим звук</strong><span>{audioError}</span><button onClick={() => { played.current.clear(); setActivated(false); }}>Подключить звук заново</button></div>}
  </div></main>;
}
