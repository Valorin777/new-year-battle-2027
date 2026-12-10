import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import type { AnswerReceipt, AnswerResult, GameView, ShowClient } from '../../shared/model';
import { ANSWER_CATALOG, findAnswerOption, searchAnswers, type AnswerOption } from '../../shared/answer-catalog';
import { SignalMark } from './Brand';
import { points } from '../lib/russian';
import '../styles/answers.css';

const catalogueSongCount = ANSWER_CATALOG.filter(option => option.kind === 'song').length.toLocaleString('ru-RU');
type Category = AnswerOption['kind'] | 'all';
type Props = { client: ShowClient; view: GameView; teamId: string; online: boolean };
const categories: { id: Category; title: string }[] = [{ id: 'song', title: 'Песни' }, { id: 'film', title: 'Фильмы' }, { id: 'game', title: 'Игры' }, { id: 'all', title: 'Все' }];
const categoryNames = { song: 'Песня', film: 'Фильм или сериал', game: 'Игра' };
const timeFormat = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 1, maximumFractionDigits: 2 });
const elapsed = (ms: number) => `${timeFormat.format(Math.max(0, ms) / 1000)} с`;
const defaultCategory = (kind?: string): Category => kind === 'game' ? 'game' : ['song', 'speed', 'instrumental'].includes(kind || '') ? 'song' : 'film';

function AnswerTimer({ view }: { view: GameView }) {
  const [now, setNow] = useState(Date.now);
  const clock = useRef({ server: view.health.serverTime, offset: view.health.serverTime - Date.now() });
  if (clock.current.server !== view.health.serverTime) clock.current = { server: view.health.serverTime, offset: view.health.serverTime - Date.now() };
  const counting = Boolean(view.answerStatus?.open && view.audioEndedAt !== null && view.audioEndedAt !== undefined && view.deadline !== null);
  useEffect(() => {
    if (!counting) return;
    setNow(Date.now()); const timer = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(timer);
  }, [counting, view.deadline]);
  if (!view.answerStatus?.open) return null;
  if (!counting) return <p className="answer-timer">{view.phase === 'question-ready' ? 'Готовим следующую подсказку.' : view.question?.mediaReady ? 'Слушаем фрагмент — отвечать уже можно.' : 'Смотрите на телевизор — отвечать уже можно.'}</p>;
  const finalHint = (view.answerStatus?.hintIndex ?? view.hintIndex) >= Math.max(0, (view.question?.durations?.length || 1) - 1);
  const remaining = Math.max(0, Math.ceil(((view.deadline || 0) - now - clock.current.offset) / 1000));
  return <p className={`answer-timer ${finalHint && remaining <= 5 ? 'is-urgent' : ''}`} role="timer" aria-live="off"><span>{finalHint ? 'Ответы закроются через' : 'Следующая подсказка через'}</span><strong>{remaining} с</strong></p>;
}

function ResultList({ results, view, teamId }: { results: AnswerResult[]; view: GameView; teamId: string }) {
  const ordered = [...results].sort((a, b) => Number(b.correct) - Number(a.correct) || (a.rank || a.order) - (b.rank || b.order));
  return <ol className="answer-order" aria-label="Команды по скорости верного ответа">{ordered.map(result => <li key={result.teamId} className={`${result.teamId === teamId ? 'is-own' : ''} ${result.correct ? 'is-correct' : 'is-wrong'}`}>
    <span className="answer-order-number">{result.correct ? result.rank || result.order : '×'}</span><span className="answer-order-team">{view.teams.find(team => team.id === result.teamId)?.name || 'Команда'}<small>{elapsed(result.elapsedMs)} · {result.correct ? 'верно' : 'неверно'}</small></span><strong>{result.points > 0 ? `+${result.points}` : '0'}</strong>
  </li>)}</ol>;
}

export default function AnswerComposer({ client, view, teamId, online }: Props) {
  const [expanded, setExpanded] = useState(false);
  const [query, setQuery] = useState('');
  const [category, setCategory] = useState<Category>(() => defaultCategory(view.question?.kind));
  const [selected, setSelected] = useState<AnswerOption | null>(null);
  const [activeIndex, setActiveIndex] = useState(-1);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [receipt, setReceipt] = useState<AnswerReceipt | null>(null);
  const [acknowledged, setAcknowledged] = useState(false);
  const latch = useRef(false); const alive = useRef(true);
  const input = useRef<HTMLInputElement>(null); const launch = useRef<HTMLButtonElement>(null); const submitButton = useRef<HTMLButtonElement>(null);
  const listId = useId(); const inputId = useId(); const helpId = useId();
  const status = view.answerStatus;
  const questionId = view.question?.id;
  const currentQuestion = useRef({ id: questionId, hintIndex: status?.hintIndex });
  currentQuestion.current = { id: questionId, hintIndex: status?.hintIndex };
  const ownAnswer = status?.ownAnswer || receipt;
  const accepted = Boolean(ownAnswer && (ownAnswer.correct || ownAnswer.hintIndex === status?.hintIndex) || acknowledged);
  const results = status?.results;
  const ownResult = results?.find(result => result.teamId === teamId);
  const revealed = results !== undefined;
  const paused = ['paused', 'technical-pause'].includes(view.phase);
  const eligible = Boolean(status?.eligibleTeamIds.includes(teamId));
  const available = Boolean(questionId && status?.questionId === questionId && status.open && eligible && !accepted && !paused && online);
  const matches = useMemo(() => query.trim().length ? searchAnswers(query, category === 'all' ? undefined : category, 10) : [], [query, category]);
  const acceptedOption = ownAnswer?.answerId ? findAnswerOption(ownAnswer.answerId) : undefined;
  const acceptedTitle = acceptedOption?.title || ownAnswer?.text;
  const submittedCount = status?.submittedTeamIds.length || 0;
  const eligibleCount = status?.eligibleTeamIds.length || 0;

  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (accepted || revealed) input.current?.blur(); }, [accepted, revealed]);
  useEffect(() => { setReceipt(null); setAcknowledged(false); setSelected(null); setActiveIndex(-1); setError(null); }, [status?.hintIndex]);
  useEffect(() => {
    if (view.phase === 'question-ready' && !status?.open && !status?.ownAnswer) {
      setReceipt(null); setAcknowledged(false); setSelected(null); setQuery(''); setError(null); setExpanded(false);
    }
  }, [view.phase, status?.open, status?.ownAnswer]);
  useEffect(() => { if (activeIndex >= 0) document.getElementById(`${listId}-${activeIndex}`)?.scrollIntoView({ block: 'nearest' }); }, [activeIndex, listId]);

  function openSearch() {
    if (!available) return;
    flushSync(() => setExpanded(true));
    input.current?.focus({ preventScroll: true });
  }
  function closeSearch() {
    input.current?.blur();
    flushSync(() => setExpanded(false));
    launch.current?.focus();
  }
  function choose(option: AnswerOption) {
    setSelected(option); setError(null); setActiveIndex(-1);
    input.current?.blur();
  }
  function editChoice() {
    flushSync(() => setSelected(null));
    input.current?.focus({ preventScroll: true });
  }
  function onSearchKey(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' && matches.length) { event.preventDefault(); setActiveIndex(index => Math.min(matches.length - 1, index + 1)); }
    else if (event.key === 'ArrowUp' && matches.length) { event.preventDefault(); setActiveIndex(index => Math.max(0, index - 1)); }
    else if (event.key === 'Enter') {
      event.preventDefault();
      if (activeIndex >= 0 && matches[activeIndex]) { choose(matches[activeIndex]); submitButton.current?.focus(); }
      else if (matches.length) setActiveIndex(0);
      else submitButton.current?.focus();
    }
    else if (event.key === 'Escape') { event.preventDefault(); closeSearch(); }
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    const text = query.trim();
    if (!available || sending || latch.current || (!selected && !text) || !questionId) return;
    latch.current = true; setSending(true); setError(null);
    const submittedHint = status?.hintIndex;
    try {
      const response = await client.command({ type: 'submitAnswer', questionId, hintIndex: submittedHint, ...(selected ? { answerId: selected.id } : { text }) });
      if (!alive.current || currentQuestion.current.id !== questionId) return;
      const confirmed = response.view?.answerStatus?.questionId === questionId ? response.view.answerStatus.ownAnswer : undefined;
      if (currentQuestion.current.hintIndex !== submittedHint && !confirmed?.correct) return;
      if (confirmed && (confirmed.correct || confirmed.hintIndex === submittedHint)) { setReceipt(confirmed); setAcknowledged(true); }
      else if (!response.ok) throw new Error(response.error || 'Ответ не отправился. Попробуйте ещё раз.');
      else setAcknowledged(true);
      input.current?.blur(); navigator.vibrate?.(25);
    } catch (reason) { if (alive.current && currentQuestion.current.id === questionId && currentQuestion.current.hintIndex === submittedHint) setError(reason instanceof Error ? reason.message : 'Связь прервалась. Попробуйте отправить ещё раз.'); }
    finally { latch.current = false; if (alive.current) setSending(false); }
  }

  if (revealed) return <section className="answer-workbench answer-revealed">
    <div className={`answer-verdict ${ownResult?.correct ? 'is-correct' : 'is-wrong'}`} role="status"><span aria-hidden="true">{ownResult?.correct ? '✓' : ownResult ? '×' : '—'}</span><h1>{ownResult?.correct ? 'Есть попадание!' : ownResult ? 'В этот раз мимо.' : 'Время вышло.'}</h1>{ownResult && <strong>{ownResult.points > 0 ? `+${points(ownResult.points)}` : 'Без баллов за этот ответ'}</strong>}</div>
    {view.question?.answer && <p className="answer-correct-title"><small>Правильный ответ</small>{view.question.answer}</p>}
    {ownAnswer && <p className="answer-your-choice"><span>Вы ответили</span><strong>{acceptedTitle}</strong>{acceptedOption?.artist && <small>{acceptedOption.artist}</small>}</p>}
    {results.length > 0 && <ResultList results={results} view={view} teamId={teamId}/>}
    <p className="answer-after-note">Баллы уже учтены. Следующее задание начнётся автоматически.</p>
  </section>;

  if (accepted) return <section className={`answer-workbench answer-receipt ${ownAnswer?.correct === false ? 'is-wrong' : ''}`}>
    <div role="status"><div className="answer-receipt-stamp" aria-hidden="true">{ownAnswer?.correct === false ? '×' : '✓'}</div><h1>{ownAnswer?.correct ? 'Угадали!' : ownAnswer?.correct === false ? 'Пока не угадали.' : 'Ответ принят!'}</h1></div>
    {acceptedTitle && <p className="answer-receipt-title">{acceptedTitle}{acceptedOption?.artist && <small>{acceptedOption.artist}</small>}</p>}
    {ownAnswer && <div className="answer-receipt-meta"><span><strong>№ {ownAnswer.order}</strong>по порядку отправки</span><span><strong>{elapsed(ownAnswer.elapsedMs)}</strong>с начала задания</span></div>}
    <p>{ownAnswer?.correct === false && (status?.hintIndex ?? view.hintIndex) < (view.question?.durations?.length || 1) - 1 ? 'Следующий фрагмент будет длиннее. Когда он начнётся, можно ответить снова.' : 'Дождёмся остальных команд и откроем ответы вместе.'}</p>
    {eligibleCount > 0 && <div className="answer-team-progress"><span>Ответили {submittedCount} из {eligibleCount} команд</span><div aria-hidden="true">{status?.eligibleTeamIds.map(id => <i key={id} className={status.submittedTeamIds.includes(id) ? 'is-done' : ''}/>)}</div></div>}
    <AnswerTimer view={view}/>
  </section>;

  let heading = ['film', 'quote', 'cartoon', 'voice', 'sound'].includes(view.question?.kind || '') ? 'Узнали фильм?' : 'Узнали? Отвечайте.';
  let description = view.question?.image ? 'Нажмите «Ответить» и выберите фильм, откуда этот персонаж.' : 'Нажмите «Ответить», начните вводить название и выберите подходящий вариант.';
  if (!online) { heading = 'Возвращаем сигнал.'; description = 'Черновик сохранён. Как только связь вернётся, ответ можно будет отправить.'; }
  else if (paused) { heading = 'Небольшая пауза.'; description = 'Ваш выбор сохранён. Продолжим вместе с телевизором.'; }
  else if (!status?.open) { heading = 'Сейчас начнём.'; description = 'Кнопка откроется с первой подсказкой. Звук будет на телевизоре.'; }
  else if (!eligible) { heading = 'Смотрим и болеем.'; description = 'В этом задании отвечают команды, которые участвуют в игре.'; }

  return <section className={`answer-workbench ${expanded ? 'is-expanded' : ''}`}>
    <h1 className="answer-prompt">{heading}</h1><p className="answer-description">{description}</p>
    {!expanded ? <><div className="show-real-buzzer-area answer-launch-area"><button ref={launch} className="show-real-buzzer" onClick={openSearch} disabled={!available}><SignalMark/><span>Ответить</span></button></div><p className="answer-launch-note">{available ? 'Скорость считаем после отправки ответа.' : paused ? 'Продолжим после паузы.' : 'Ждём первую подсказку.'}</p><AnswerTimer view={view}/></> : <form className="answer-form" onSubmit={submit}>
      <div className="answer-search-heading"><strong>{selected ? 'Проверьте свой выбор' : 'Как называется?'}</strong><button type="button" className="answer-close" onClick={closeSearch} aria-label="Свернуть поиск ответа">×</button></div>
      {selected ? <div className="answer-selected"><span aria-hidden="true" className="answer-selected-mark">✓</span><div><strong>{selected.title}</strong><span>{selected.artist || categoryNames[selected.kind]}</span></div><button type="button" onClick={editChoice} disabled={sending}>Выбрать другой</button></div> : <>
        <label className="answer-search-label" htmlFor={inputId}>Название песни или фильма</label><div className="answer-search-field"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5"/><path d="m15.5 15.5 5 5"/></svg><input ref={input} id={inputId} name="answer-search" type="search" value={query} onChange={event => { setQuery(event.target.value); setSelected(null); setActiveIndex(-1); setError(null); }} onKeyDown={onSearchKey} placeholder={category === 'song' ? 'Название или исполнитель' : category === 'game' ? 'Название игры' : 'Начните вводить название'} autoComplete="off" autoCorrect="off" autoCapitalize="none" enterKeyHint="search" maxLength={200} disabled={!available || sending} role="combobox" aria-autocomplete="list" aria-expanded={matches.length > 0} aria-controls={listId} aria-activedescendant={activeIndex >= 0 ? `${listId}-${activeIndex}` : undefined} aria-describedby={helpId}/></div>
        <p className="answer-catalog-note">В общем каталоге {catalogueSongCount} песен. Ищите название или исполнителя.</p>
        <div className="answer-category-tabs" role="group" aria-label="Где искать ответ">{categories.map(item => <button key={item.id} type="button" aria-pressed={category === item.id} disabled={sending} onClick={() => { setCategory(item.id); setActiveIndex(-1); }}>{item.title}</button>)}</div>
        {matches.length > 0 ? <ul id={listId} className="answer-search-results" role="listbox" aria-label="Подходящие названия">{matches.map((option, index) => <li key={option.id} role="presentation"><button id={`${listId}-${index}`} type="button" role="option" aria-selected={activeIndex === index} className={activeIndex === index ? 'is-active' : ''} disabled={!available || sending} onClick={() => choose(option)}><span className="answer-option-type" aria-hidden="true">{option.kind === 'song' ? '♪' : option.kind === 'film' ? '▸' : '✦'}</span><span><strong>{option.title}</strong><small>{option.artist || categoryNames[option.kind]}</small></span><span className="answer-option-arrow" aria-hidden="true">＋</span></button></li>)}</ul> : <div id={listId} className="answer-search-empty">{query.trim() ? 'Не нашли вариант? Можно отправить название так, как вы его помните.' : 'Введите часть названия. Для песни подойдёт и имя исполнителя.'}</div>}
      </>}
      <p className="answer-search-help" id={helpId}>{selected ? 'На каждую подсказку — одна попытка. Проверьте исполнителя, если названия совпадают.' : 'Не обязательно помнить название целиком: выберите его из подсказок.'}</p>
      {error && <p className="answer-error" role="alert">{error}</p>}
      <div className="answer-submit-area"><button ref={submitButton} className="show-button primary answer-submit" disabled={!available || sending || (!selected && !query.trim())}>{sending ? 'Отправляем…' : selected ? 'Отправить ответ' : 'Отправить своё название'}</button><span>Время засечём при отправке.</span></div>
      <AnswerTimer view={view}/>
    </form>}
  </section>;
}
