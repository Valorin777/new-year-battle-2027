import { useEffect, useRef, useState, useSyncExternalStore, type MouseEvent } from 'react';
import type { Scenario, ShowClient } from '../../shared/model';
import Brand from '../components/Brand';
import { TourController } from '../lib/tour-client';
import TV from './TV';
import Play from './Play';
import '../styles/tour.css';

const phaseNames: Record<string, string> = {
  intro: 'Сейчас начнём', rules: 'Объясняем правила', countdown: 'Обратный отсчёт', 'round-intro': 'Знакомимся с раундом',
  'question-ready': 'Готовим подсказку', playing: 'Слушаем', 'buzz-open': 'Капитаны узнают ответ', answering: 'Команда отвечает',
  correct: 'Верный ответ', wrong: 'Другая команда получает шанс', reveal: 'Показываем ответ', 'question-results': 'Баллы и перестановка команд',
  'round-results': 'Итоги раунда', break: 'Следующий раунд', 'final-countdown': 'Встречаем победителей', nominations: 'Номинации',
  'podium-third': 'Третье место', 'podium-second': 'Второе место', winner: 'Победители', results: 'Просмотр завершён',
  paused: 'Просмотр на паузе', 'technical-pause': 'Продолжите просмотр, когда будете готовы',
};

function LoadedTour({ controller }: { controller: TourController }) {
  const view = useSyncExternalStore(controller.subscribe, controller.getView);
  const [teamId, setTeamId] = useState('polar');
  const [manual, setManual] = useState(false);
  const questions = controller.scenario.rounds.flatMap(round => round.questions);
  const number = questions.findIndex(question => question.id === view.question?.id) + 1;
  const localDemo = new URLSearchParams(location.hash.split('?')[1]).has('demo');
  const [tab, setTab] = useState<'tv' | 'phone'>('tv');
  const [activationRequest, setActivationRequest] = useState(0);
  const tvPanel = useRef<HTMLDivElement>(null);
  const tvClient = controller.getTVClient(); const phoneClient = controller.getCaptainClient(teamId);
  const phoneView = phoneClient.getView(); const paused = ['paused', 'technical-pause'].includes(view.phase);
  const complete = view.phase === 'results';
  const startFromGate = (event: MouseEvent) => {
    if ((event.target as Element).closest('.tv-audio-gate .show-button.primary')) setActivationRequest(value => value + 1);
  };
  const keepPhoneInTour = (event: MouseEvent) => {
    if (!manual && (event.target as Element).closest('.answer-launch-area button:enabled, .answer-decisions button:enabled')) {
      controller.setManualTeam(teamId);
      setManual(true);
    }
    if (!(event.target as Element).closest('a[href="#/results"]')) return;
    event.preventDefault(); document.querySelector('.tour-finished')?.scrollIntoView({ block: 'center' });
  };
  useEffect(() => {
    if (!activationRequest || !tvPanel.current) return;
    const panel = tvPanel.current;
    const ready = () => {
      if (panel.querySelector('.tv-audio-gate')) return;
      if (!controller.hasStarted()) controller.start();
      else if (['paused', 'technical-pause'].includes(controller.getView().phase)) controller.resume();
      observer.disconnect();
    };
    const observer = new MutationObserver(ready); observer.observe(panel, { childList: true, subtree: true }); ready();
    return () => observer.disconnect();
  }, [activationRequest, controller]);
  return <main className="tour-page">
    <header className="tour-header"><Brand compact/>{!localDemo && <a href="#/host">Вернуться к управлению</a>}</header>
    <section className="tour-heading"><div><p className="tour-kicker">Автопрогон</p><h1>Репетиция шоу</h1><p>Заданий — {questions.length}. Включите звук один раз. Капитаны играют сами, пока вы не возьмёте одну команду под своё управление.</p></div><div className="tour-controls"><button className="show-button dark" disabled={!controller.hasStarted() || complete} onClick={() => paused ? controller.resume() : controller.pause()}>{paused ? 'Продолжить' : 'Пауза'}</button><button className="show-button" onClick={() => controller.restart()}>Сначала</button></div></section>
    <div className="tour-progress" role="status"><span>{phaseNames[view.phase] || 'Смотрим шоу'}</span><strong>{complete ? 'Все задания пройдены' : `${number ? 'Задание ' + number + ' из ' + questions.length + ' · ' : ''}Раунд ${view.round?.number || 1} из ${view.round?.total || controller.scenario.rounds.length}`}</strong></div>
    <div className="tour-tabs" role="tablist" aria-label="Экран просмотра"><button role="tab" aria-selected={tab === 'tv'} onClick={() => setTab('tv')}>Телевизор</button><button role="tab" disabled={!controller.hasStarted()} aria-selected={tab === 'phone'} onClick={() => setTab('phone')}>Телефон</button></div>
    <div className={`tour-screens is-${tab}`}>
      <section className="tour-television" aria-label="Так выглядит телевизор"><h2>Большой экран</h2><div ref={tvPanel} className="tour-tv" onClickCapture={startFromGate}><TV client={tvClient} view={view} actor={tvClient.getActor()}/></div><p className="tour-screen-note">Держите вкладку открытой. Чтобы попробовать ответить, откройте «Телефон» и нажмите «Отвечать самому».</p></section>
      <section className="tour-telephone" aria-label="Так выглядит телефон капитана"><div className="tour-phone-heading"><h2>Телефон капитана</h2><label><span>Чья команда</span><select value={teamId} disabled={manual} onChange={event => setTeamId(event.target.value)}>{view.teams.map(team => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
        {view.settings.answerMode === 'automatic' && !complete && <button className="show-button dark" aria-pressed={manual} onClick={() => {
          controller.setManualTeam(manual ? null : teamId);
          setManual(!manual);
        }}>{manual ? 'Вернуть автоответы' : 'Отвечать самому'}</button>}
      </div><div className="tour-phone" onClickCapture={keepPhoneInTour}><Play client={phoneClient} view={phoneView} actor={phoneClient.getActor()}/></div></section>
    </div>
    {complete && <section className="tour-finished"><h2>Теперь можно звать своих.</h2><p>Так гости увидят подсказки, ответы, счёт и финал. В настоящей игре капитаны выбирают ответы на телефонах, а сайт проверяет их и начисляет баллы.</p>{!localDemo && <a className="show-button primary" href="#/host">К настоящему шоу</a>}</section>}
    {controller.getError() && <p className="show-error" role="alert">{controller.getError()} Нажмите «Сначала», чтобы повторить просмотр.</p>}
    <footer className="tour-footer">Участники и ответы в этом просмотре — примеры. Настоящая игра сохраняется отдельно.</footer>
  </main>;
}

export default function Tour({ client }: { client: ShowClient }) {
  const [controller, setController] = useState<TourController | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const abort = new AbortController(); const timeout = setTimeout(() => abort.abort(), 15000);
    let current: TourController | null = null; let disposed = false;
    setController(null); setError(null);
    void client.request<Scenario>('/api/tour/scenario', { signal: abort.signal }).then(scenario => {
      if (disposed || abort.signal.aborted) return;
      const roundId = new URLSearchParams(location.hash.split('?')[1] || '').get('round') || undefined;
      current = new TourController(scenario, client, { roundId, full: new URLSearchParams(location.hash.split('?')[1]).get('short') !== '1' }); setController(current);
    }).catch(reason => {
      if (disposed) return;
      if (!abort.signal.aborted) setError(reason instanceof Error ? reason.message : 'Не удалось открыть просмотр.');
      else if (current === null) setError('Просмотр загружается слишком долго. Попробуйте ещё раз.');
    }).finally(() => clearTimeout(timeout));
    return () => { disposed = true; abort.abort(); clearTimeout(timeout); current?.disconnect(); };
  }, [client, retry]);
  if (error) return <main className="tour-load"><Brand/><h1>Не удалось открыть просмотр.</h1><p>{error}</p><button className="show-button primary" onClick={() => setRetry(value => value + 1)}>Попробовать ещё раз</button><a href="#/host">К управлению</a></main>;
  if (!controller) return <main className="tour-load" role="status"><Brand/><h1>Готовим просмотр…</h1><p>Сейчас покажем большой экран и телефон капитана.</p></main>;
  return <LoadedTour controller={controller}/>;
}
