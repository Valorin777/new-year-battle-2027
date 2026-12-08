import { useCallback, useEffect, useMemo, useState } from 'react';
import type { Actor, AuthSession, GameCommand, GameView, Phase, ShowClient } from '../../shared/model';
import ProductionShell, { ProductionEmpty } from '../components/ProductionShell';

interface Props { client: ShowClient; view: GameView | null; actor: Actor | null }
const labels: Record<Phase, string> = { intro: 'Заставка', lobby: 'Подключение команд', rules: 'Общие правила', countdown: 'Обратный отсчёт', 'round-intro': 'Правила раунда', 'question-ready': 'Фрагмент подготовлен', playing: 'Звучит фрагмент', 'buzz-open': 'Можно отвечать', answering: 'Команда отвечает', correct: 'Ответ принят', wrong: 'Неверный ответ', reveal: 'Раскрытие ответа', 'round-results': 'Итоги раунда', break: 'Перерыв', 'final-countdown': 'Перед объявлением', nominations: 'Номинации', 'podium-third': 'Третье место', 'podium-second': 'Второе место', winner: 'Победители', results: 'Итоги шоу', paused: 'Пауза', 'technical-pause': 'Техническая пауза' };
export function nextAction(view: GameView): { label: string; command: GameCommand; hint: string } | null {
  switch (view.phase) {
    case 'intro': return { label: 'Перейти к командам', command: { type: 'skipIntro' }, hint: 'Участники подключаются по QR-коду на телевизоре.' };
    case 'lobby': return { label: 'Объяснить правила', command: { type: 'start' }, hint: 'Проверьте, что готовы все три команды. Затем коротко объясните механику.' };
    case 'rules': return { label: 'Начать обратный отсчёт', command: { type: 'next' }, hint: 'Правило одно: узнали — нажали, ответили вслух. Баллы решает ведущий.' };
    case 'countdown': return { label: 'Представить первый раунд', command: { type: 'next' }, hint: 'Дождитесь обратного отсчёта или продолжите вручную.' };
    case 'round-intro': return { label: 'Подготовить первое задание', command: { type: 'next' }, hint: 'Прочитайте три правила текущего раунда. Убедитесь, что все поняли, что нужно назвать.' };
    case 'question-ready': return { label: view.question?.kind === 'quote' ? 'Показать первое слово' : 'Включить фрагмент', command: { type: 'play' }, hint: view.question?.kind === 'quote' ? 'Слова появятся на телевизоре. Команды могут нажимать буззер.' : 'Звук идёт только на телевизоре. Буззеры откроются вместе с воспроизведением.' };
    case 'playing': return null;
    case 'buzz-open': return { label: 'Открыть следующую подсказку', command: { type: 'hint' }, hint: 'Если никто не узнал, увеличьте фрагмент или откройте следующее слово.' };
    case 'answering': return null;
    case 'correct': return { label: 'Раскрыть правильный ответ', command: { type: 'next' }, hint: 'Баллы уже начислены один раз. Дайте команде короткий момент победы.' };
    case 'wrong': return { label: 'Дать ответить другим', command: { type: 'next' }, hint: 'Ошибившаяся команда ждёт следующей подсказки. Остальные продолжают.' };
    case 'reveal': return { label: 'Следующее задание', command: { type: 'next' }, hint: 'После последнего задания откроются итоги раунда.' };
    case 'round-results': return { label: 'Продолжить шоу', command: { type: 'next' }, hint: 'Объявите победителя раунда и праздничное действие. Дальше — перерыв или финал.' };
    case 'break': return { label: 'Представить следующий раунд', command: { type: 'next' }, hint: 'Команды готовы? Начните с короткого объяснения нового формата.' };
    case 'paused': case 'technical-pause': return { label: 'Продолжить с этого места', command: { type: 'resume' }, hint: 'Счёт и текущий вопрос сохранены.' };
    case 'final-countdown': return { label: 'Показать номинации', command: { type: 'next' }, hint: 'Дайте залу почувствовать паузу перед результатами.' };
    case 'nominations': return { label: 'Объявить третье место', command: { type: 'next' }, hint: 'Номинации рассчитаны по реальным игровым событиям.' };
    case 'podium-third': return { label: 'Объявить второе место', command: { type: 'next' }, hint: 'Поздравьте команду и дайте ей аплодисменты.' };
    case 'podium-second': return { label: 'Объявить победителей', command: { type: 'next' }, hint: 'Это главный акцент вечера. Сделайте короткую паузу.' };
    case 'winner': return { label: 'Показать общий итог', command: { type: 'next' }, hint: 'Участники смогут сохранить итоговую карточку.' };
    case 'results': return null;
  }
}
const phaseChoices: Phase[] = ['intro', 'lobby', 'rules', 'round-intro', 'round-results', 'break', 'technical-pause'];

export default function Host({ client, view, actor }: Props) {
  const [section, setSection] = useState('live');
  const [message, setMessage] = useState('');
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const [tvUrl, setTvUrl] = useState('');
  const [previewPhase, setPreviewPhase] = useState<Phase>('round-intro');
  const [now, setNow] = useState(Date.now());
  const [scoreTeam, setScoreTeam] = useState('');
  const [scoreDelta, setScoreDelta] = useState(1);
  const action = useCallback(async (command: GameCommand) => {
    setBusy(true);
    try { const result = await client.command(command); setError(!result.ok); setMessage(result.ok ? 'Команда выполнена.' : result.error || 'Команда не выполнена. Проверьте текущее состояние шоу.'); }
    catch (e) { setError(true); setMessage(e instanceof Error ? e.message : 'Нет связи с сервером.'); }
    finally { setBusy(false); }
  }, [client]);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 250); return () => clearInterval(timer); }, []);
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (!view || busy || /INPUT|TEXTAREA|SELECT|BUTTON/.test((event.target as HTMLElement).tagName) || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
      const key = event.code; const shortcuts = view.settings.hotkeys;
      if (key === (shortcuts.pause || 'KeyP')) { event.preventDefault(); void action({ type: view.phase === 'paused' || view.phase === 'technical-pause' ? 'resume' : 'pause' }); }
      if (key === (shortcuts.next || 'Space')) { const next = nextAction(view); if (next) { event.preventDefault(); void action(next.command); } }
      if (key === (shortcuts.correct || 'KeyY') && view.phase === 'answering') { event.preventDefault(); void action({ type: 'answer', correct: true }); }
      if (key === (shortcuts.wrong || 'KeyN') && view.phase === 'answering') { event.preventDefault(); void action({ type: 'answer', correct: false }); }
    };
    addEventListener('keydown', handler); return () => removeEventListener('keydown', handler);
  }, [view, busy, action]);
  const openTV = async () => {
    try {
      const session = await client.request<AuthSession>('/api/tv-session', { method: 'POST' });
      const url = new URL(location.href); url.hash = `/tv?token=${encodeURIComponent(session.token)}&server=${encodeURIComponent(client.getServerUrl())}`;
      setTvUrl(url.href); setMessage('ТВ подключён к предпросмотру. Откройте отдельный экран и активируйте на нём звук.'); setError(false);
    } catch (e) { setMessage(e instanceof Error ? e.message : 'Не удалось создать ТВ-сессию.'); setError(true); }
  };
  const sortedTeams = useMemo(() => view ? [...view.teams].sort((a, b) => b.score - a.score) : [], [view]);
  if (!view || !actor || !['admin', 'host'].includes(actor.role)) return <ProductionEmpty/>;
  const next = nextAction(view); const question = view.privateQuestion;
  const answering = view.teams.find(team => team.id === view.capturedTeamId);
  const remaining = view.deadline ? Math.max(0, Math.ceil((view.deadline - now) / 1000)) : null;
  const online = client.getConnection().status !== 'offline';
  const canManual = ['question-ready', 'playing', 'buzz-open', 'wrong'].includes(view.phase);
  const controlsDisabled = busy || !online;
  return <ProductionShell client={client} view={view} title="Пульт ведущего" subtitle={`${view.round?.title || 'NEW YEAR BATTLE 2027'}${view.question ? ` / Задание ${view.questionIndex + 1} из ${view.round?.questionCount}` : ''}`} selected={section} onSelect={setSection} sections={[{ id: 'live', label: 'В прямом эфире', icon: '◉', hint: 'Текущий вопрос и решения' }, { id: 'production', label: 'Режиссёрская', icon: '▣', hint: 'Preview, Program и сцены' }, { id: 'rundown', label: 'План раунда', icon: '≡', hint: 'Что сказать и что дальше' }, { id: 'teams', label: 'Команды и баллы', icon: '◇' }, { id: 'events', label: 'Журнал событий', icon: '◷' }]} toolbar={<><button className="production-button" disabled={controlsDisabled} onClick={() => void action({ type: 'undo' })} title="Отменить последнее существенное действие">Отменить</button><button className={`production-button ${view.phase === 'paused' ? 'primary' : ''}`} disabled={controlsDisabled} onClick={() => void action({ type: view.phase === 'paused' || view.phase === 'technical-pause' ? 'resume' : 'pause' })}>{view.phase === 'paused' || view.phase === 'technical-pause' ? 'Продолжить' : 'Ⅱ Пауза'}</button></>}>
    {message && <div className={`production-notice ${error ? 'is-error' : ''}`} role="status">{message}<button aria-label="Скрыть сообщение" onClick={() => setMessage('')}>×</button></div>}
    {(section === 'live' || section === 'production') && <div className="production-live-grid"><div>
      <div className="production-section-heading"><h2>{section === 'production' ? 'Program · зрительский экран' : 'Телевизионный экран'}</h2><span className="production-phase-tag">{labels[view.phase]}</span></div>
      <div className="production-tv-monitor">{tvUrl ? <iframe title="Реальный телевизионный предпросмотр" src={`${tvUrl}&preview=1`} allow="autoplay; fullscreen"/> : <div className="production-monitor-empty"><svg viewBox="0 0 100 100" aria-hidden="true"><path d="M43 0h14v34l27-23 10 10-26 27h32v14H66l23 26-10 10-27-26v28H38V66L12 89 2 79l26-27H0V38h34L11 12 21 2l27 26Z"/></svg><h3>{view.round?.title || 'Первые на новой частоте'}</h3><p>Подключите телевизионный экран к этому шоу</p><button className="production-button" onClick={() => void openTV()}>Подключить ТВ и предпросмотр</button></div>}</div>
      <div className="production-monitor-footer"><span className={view.health.tvConnected ? 'production-ok' : 'production-warn'}>{view.health.tvConnected ? 'ТВ в сети' : 'ТВ ещё не подключён'}</span><span>{view.health.tvAudioReady ? 'Звуковой движок готов' : 'На ТВ нужно активировать звук'}</span>{tvUrl && <a className="production-text-link" href={tvUrl} target="_blank" rel="noopener">Открыть ТВ отдельно</a>}</div>
      {section === 'production' && <div className="production-panel"><div className="production-section-heading"><h2>Preview · следующая сцена</h2><span>В эфир выходит только после переключения</span></div><div className="production-preview-choice"><span>{labels[previewPhase]}</span><select aria-label="Следующая сцена" value={previewPhase} onChange={event => setPreviewPhase(event.target.value as Phase)}>{phaseChoices.map(phase => <option key={phase} value={phase}>{labels[phase]}</option>)}</select><button className="production-button primary" disabled={controlsDisabled} onClick={() => void action({ type: 'scene', phase: previewPhase })}>Preview → Program</button></div><p className="production-help">Переключение технических сцен не начисляет баллы. Для заданий используйте обычный игровой ход.</p></div>}
      <section className="production-question"><div className="production-section-heading"><span>{question ? `Ответ только ведущим / ${question.kind === 'quote' ? 'Знакомая фраза' : 'Аудиозадание'}` : 'Следующий шаг шоу'}</span>{view.golden && <strong className="production-golden">Золотое задание ×2</strong>}<strong>{view.question?.points || 0} баллов</strong></div><h2>{question?.answer || labels[view.phase]}</h2>{question?.alternatives.length ? <p>Принимаем также: {question.alternatives.join('; ')}</p> : null}{question?.phrase && <blockquote>{question.phrase}</blockquote>}{question?.joker && <p className="production-joker-note">Личная подсказка «Джокера»: {question.joker}</p>}<div className="production-hint-levels">{(question?.durations || [.5, 1, 2, 4, 8]).map((seconds, index) => <span key={index} className={index === view.hintIndex ? 'is-current' : index < view.hintIndex ? 'is-past' : ''}>{question?.kind === 'quote' ? `${index + 1} ${index ? 'слова' : 'слово'}` : `${String(seconds).replace('.', ',')} с`}<small>{[5, 4, 3, 2, 1][Math.min(index, 4)]} б.</small></span>)}</div></section>
      <section className="production-next-action" aria-label="Что делать дальше"><div className="production-next-copy"><span>Сейчас: {labels[view.phase]}{remaining !== null ? ` / ${remaining} с` : ''}</span><p>{view.phase === 'answering' ? `${answering?.name || 'Команда'} отвечает вслух. Примите узнаваемую формулировку или отклоните ответ.` : next?.hint || (view.phase === 'playing' ? 'Звучит фрагмент. Команды уже могут нажимать; дождитесь ответа.' : 'Шоу завершено. Итоговые карточки доступны на экране результатов.')}</p></div>{view.phase === 'answering' ? <div className="production-answer-buttons"><button className="production-button correct" disabled={controlsDisabled} onClick={() => void action({ type: 'answer', correct: true })}>✓ Принять ответ</button><button className="production-button danger" disabled={controlsDisabled} onClick={() => void action({ type: 'answer', correct: false })}>× Отклонить</button></div> : next ? <button className="production-button primary production-next-button" disabled={controlsDisabled} onClick={() => void action(next.command)}>{next.label}</button> : null}</section>
      <div className="production-secondary-controls"><button className="production-button" disabled={controlsDisabled || !question} onClick={() => void action({ type: 'replay' })}>Переиграть задание</button><button className="production-button" disabled={controlsDisabled || !question} onClick={() => void action({ type: 'reveal' })}>Раскрыть ответ</button><button className="production-button" disabled={controlsDisabled || !question} onClick={() => void action({ type: 'skip' })}>Пропустить</button><button className="production-button" disabled={controlsDisabled} onClick={() => void action({ type: 'special' })}>Праздничное действие</button></div>
    </div><aside><section className="production-panel production-team-monitor"><div className="production-section-heading"><h2>Команды</h2><span>{view.health.captainCount} капитана в сети</span></div>{view.teams.map(team => <div key={team.id} className={`production-team-row ${team.id === view.capturedTeamId ? 'is-answering' : ''}`}><span className="production-team-emblem" style={{ color: team.color }}>{team.emblem === 'citrus' ? '◉' : team.emblem === 'midnight' ? '◐' : '◇'}</span><div><strong>{team.name}</strong><small>{team.id === view.capturedTeamId ? 'Отвечает первой' : view.blockedTeamIds.includes(team.id) ? 'Ждёт следующей подсказки' : team.ready ? 'Готова' : 'Не готова'}{team.doubleArmed ? ' · двойной удар' : ''}</small></div><b>{team.score}</b>{canManual && <button className="production-mini-button" disabled={controlsDisabled} onClick={() => void action({ type: 'buzz', teamId: team.id })} title={`Вручную выбрать команду ${team.name}`}>Выбрать</button>}</div>)}<p className="production-help">Нет телефонов? Кнопка «Выбрать» вручную передаёт ответ команде; баллы считаются по тем же правилам.</p></section>
    <section className="production-panel production-round-brief"><h2>Ведущему на заметку</h2><p>{view.scenario?.rounds[view.roundIndex]?.hostNotes || 'Говорите коротко, давайте командам время на ответ и проверяйте готовность перед следующим раундом.'}</p>{view.nextQuestion && <div><small>Дальше по сценарию</small><strong>{view.nextQuestion.label}</strong></div>}</section>
    <section className="production-panel"><div className="production-section-heading"><h2>Последние события</h2><button className="production-text-button" onClick={() => setSection('events')}>Все</button></div><EventLog view={view} limit={5}/></section><div className="production-hotkeys"><span>Пробел — следующий шаг</span><span>P — пауза · Y / N — решение</span><span>⌘K — перейти к разделу</span></div></aside></div>}
    {section === 'rundown' && <div className="production-panel production-rundown"><span className="production-overline">Раунд {view.round?.number || 1} из {view.round?.total || 5}</span><h2>{view.round?.title || 'Начало шоу'}</h2><p>{view.round?.description || 'Подключите три команды и начните с общих правил.'}</p><ol className="production-rule-list">{view.round?.instructions.map(instruction => <li key={instruction}>{instruction}</li>)}</ol><h3>Слова ведущего</h3><p>{view.scenario?.rounds[view.roundIndex]?.hostNotes}</p><div className="production-rundown-questions">{view.scenario?.rounds[view.roundIndex]?.questions.map((q, index) => <div key={q.id} className={index === view.questionIndex ? 'is-current' : ''}><span>{String(index + 1).padStart(2, '0')}</span><div><strong>{q.label}</strong><small>{q.answer}</small></div><span className={q.kind === 'quote' || q.mediaId ? 'production-ok' : 'production-warn'}>{q.kind === 'quote' ? 'Текст готов' : q.mediaId ? 'Запись привязана' : 'Нет аудио'}</span></div>)}</div></div>}
    {section === 'teams' && <div className="production-panel"><div className="production-section-heading"><h2>Команды и ручная корректировка</h2><span>Все изменения попадут в журнал</span></div><div className="production-table-wrap"><table className="production-table"><thead><tr><th>Команда</th><th>Готовность</th><th>Капитан</th><th>Правильных</th><th>Счёт</th><th>Действие</th></tr></thead><tbody>{sortedTeams.map(team => <tr key={team.id}><td><strong>{team.name}</strong></td><td>{team.ready ? 'Готова' : 'Ожидает'}</td><td>{team.members.find(m => m.id === team.captainId)?.name || 'Не назначен'}</td><td>{team.correctAnswers}</td><td className="production-table-number">{team.score}</td><td><button className="production-button" disabled={controlsDisabled} onClick={() => void action({ type: 'ready', teamId: team.id, ready: !team.ready })}>{team.ready ? 'Снять готовность' : 'Подтвердить готовность'}</button></td></tr>)}</tbody></table></div><div className="production-inline-form"><label>Команда<select value={scoreTeam || view.teams[0]?.id} onChange={event => setScoreTeam(event.target.value)}>{view.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label><label>Изменить счёт на<input type="number" min="-1000" max="1000" value={scoreDelta} onChange={event => setScoreDelta(Number(event.target.value))}/></label><button className="production-button primary" disabled={controlsDisabled || !scoreDelta} onClick={() => void action({ type: 'adjustScore', teamId: scoreTeam || view.teams[0]?.id, delta: scoreDelta })}>Применить корректировку</button></div></div>}
    {section === 'events' && <div className="production-panel"><div className="production-section-heading"><h2>Журнал шоу</h2><span>Ревизия состояния {view.revision}</span></div><EventLog view={view}/></div>}
  </ProductionShell>;
}

export function EventLog({ view, limit = 100 }: { view: GameView; limit?: number }) {
  return <div className="production-event-log">{view.events.slice(-limit).reverse().map(event => <div key={event.id}><time>{new Date(event.at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</time><span>{event.text}</span>{event.delta !== undefined && <strong className={event.delta >= 0 ? 'production-ok' : 'production-warn'}>{event.delta > 0 ? '+' : ''}{event.delta}</strong>}</div>)}{view.events.length === 0 && <p className="production-help">Игровых событий пока нет.</p>}</div>;
}
