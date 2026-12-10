import { useEffect, useRef, useState } from 'react';
import type { Question, Scenario, ShowClient } from '../../shared/model';
import '../styles/scenario-browser.css';

export default function ScenarioBrowser({ client, onClose }: { client: ShowClient; onClose: () => void }) {
  const [scenario, setScenario] = useState<Scenario | null>(null);
  const [round, setRound] = useState('all');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [preview, setPreview] = useState<{ id: string; url: string; question: Question } | null>(null);
  const [loadingId, setLoadingId] = useState('');
  const audio = useRef<HTMLAudioElement>(null);
  const pending = useRef<AbortController | null>(null);
  const stopPreview = () => { pending.current?.abort(); pending.current = null; audio.current?.pause(); setPreview(null); setLoadingId(''); };
  useEffect(() => {
    const abort = new AbortController();
    void client.request<Scenario>('/api/tour/scenario', { signal: abort.signal }).then(setScenario).catch(() => { if (!abort.signal.aborted) setError('Не удалось загрузить задания. Закройте список и попробуйте ещё раз.'); });
    return () => { abort.abort(); pending.current?.abort(); };
  }, [client]);
  useEffect(() => {
    const element = audio.current;
    if (!element || !preview) return;
    const ready = () => { element.currentTime = preview.question.start; element.playbackRate = preview.question.playbackRate; void element.play().catch(() => {}); };
    element.addEventListener('loadedmetadata', ready);
    return () => { element.pause(); element.removeEventListener('loadedmetadata', ready); URL.revokeObjectURL(preview.url); };
  }, [preview]);
  const listen = async (question: Question) => {
    if (!question.mediaId) return;
    pending.current?.abort(); const abort = new AbortController(); pending.current = abort;
    audio.current?.pause(); setPreview(null); setLoadingId(question.id); setError('');
    try { const blob = await client.request<Blob>('/api/media/' + encodeURIComponent(question.mediaId), { signal: abort.signal }); if (!abort.signal.aborted) setPreview({ id: question.id, url: URL.createObjectURL(blob), question }); }
    catch { if (!abort.signal.aborted) setError('Запись пока не загрузилась. Нажмите «Послушать» ещё раз.'); }
    finally { if (!abort.signal.aborted) setLoadingId(''); }
  };
  const needle = query.trim().toLocaleLowerCase('ru');
  const rows = scenario?.rounds.flatMap(item => item.questions.filter(q => q.enabled).map(question => ({ round: item, question }))).filter(item => (round === 'all' || item.round.id === round) && (!needle || [item.question.answer, item.question.label, ...item.question.alternatives].join(' ').toLocaleLowerCase('ru').includes(needle))) || [];
  return <section className="scenario-browser" aria-label="Все задания шоу">
    <header><div><h2>Всё, что будет в игре</h2><p>Здесь можно проверить задания и звук. Просмотр не переключает настоящее шоу.</p></div><button className="simple-link-button" onClick={onClose}>Закрыть список</button></header>
    {error && <p role="alert" className="show-error">{error}</p>}
    {!scenario ? <p role="status">Загружаем сценарий…</p> : <>
      <div className="scenario-filters"><label>Раунд<select value={round} onChange={event => { stopPreview(); setRound(event.target.value); }}><option value="all">Все раунды</option>{scenario.rounds.map(item => <option key={item.id} value={item.id}>{item.title}</option>)}</select></label><label>Поиск по заданиям<input type="search" value={query} onChange={event => { stopPreview(); setQuery(event.target.value); }} placeholder="Песня, фильм или герой"/></label></div>
      <p className="scenario-count">Найдено заданий: {rows.length}. Ответы в этом списке видны только организатору.</p>
      <div className="scenario-items">{rows.map(({ round: item, question }) => <article key={question.id}>
        {question.image && <img src={question.image} alt="Фигурка для этого задания" width={800} height={800} loading="lazy"/>}
        <div><small>{item.title}</small><h3>{question.answer}</h3>{question.alternatives.length > 0 && <p>Допустимые варианты: {question.alternatives.join(', ')}</p>}<div className="scenario-item-actions">{question.mediaId && <button className="show-button dark" disabled={loadingId === question.id} onClick={() => void listen(question)}>{loadingId === question.id ? 'Загружаем…' : 'Послушать'}</button>}<a className="simple-link-button" href={`#/tour?round=${encodeURIComponent(item.id)}`}>Посмотреть раунд</a></div>{preview?.id === question.id && <audio ref={audio} src={preview.url} controls autoPlay preload="metadata" onLoadedMetadata={event => { event.currentTarget.currentTime = preview.question.start; event.currentTarget.playbackRate = preview.question.playbackRate; }} onTimeUpdate={event => { if (event.currentTarget.currentTime >= preview.question.start + Math.max(16, ...preview.question.durations) * preview.question.playbackRate) event.currentTarget.pause(); }} aria-label={`Прослушать: ${question.answer}`}/>}</div>
      </article>)}</div>
    </>}
  </section>;
}
