import { useState } from 'react';
import type { Actor, GameView, ShowClient, Team } from '../../shared/model';
import Brand, { Confetti, SignalMark, Trophy } from '../components/Brand';
import Emblem from '../components/Emblem';
import { points, plural, seconds, counted } from '../lib/russian';
import '../styles/show.css';

type Props = { client: ShowClient; view: GameView | null; actor: Actor | null };
const roundNames: Record<string, string> = { classics: 'Новогодняя классика', cinema: 'Звук кино', words: 'Знакомые слова', childhood: 'Назад в детство', chaos: 'Финальный хаос', 'tie-break': 'Решающая частота' };
function bestRound(team: Team, view: GameView) { const result = Object.entries(team.roundScores).sort((a, b) => b[1] - a[1])[0]; return result ? view.scenario?.rounds.find(r => r.id === result[0])?.title || roundNames[result[0]] || result[0] : 'Ещё не сыгран'; }
function drawWrapped(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, width: number, lineHeight: number) {
  const chunks = text.split(/\s+/); let line = ''; let lines = 0;
  const flush = () => { if (line) { ctx.fillText(line, x, y + lines * lineHeight); lines++; line = ''; } };
  for (const word of chunks) {
    if (ctx.measureText(word).width > width) {
      flush();
      for (const character of word) { if (line && ctx.measureText(line + character).width > width) flush(); line += character; }
    } else { const next = line ? `${line} ${word}` : word; if (ctx.measureText(next).width > width && line) { flush(); line = word; } else line = next; }
  }
  if (line) ctx.fillText(line, x, y + lines * lineHeight); return lines + 1;
}
async function exportTeam(team: Team, view: GameView) {
  await document.fonts.ready;
  const canvas = document.createElement('canvas'); canvas.width = 1600; canvas.height = 1000; const c = canvas.getContext('2d'); if (!c) throw new Error('Браузер не смог создать карточку.');
  c.fillStyle = '#073f37'; c.fillRect(0, 0, canvas.width, canvas.height);
  c.fillStyle = '#f14531'; c.save(); c.translate(0, 805); c.rotate(-.045); c.fillRect(-60, 0, 1800, 100); c.restore();
  const g = c.createRadialGradient(1310, 220, 4, 1400, 310, 260); g.addColorStop(0, '#ffb08d'); g.addColorStop(.2, '#ff6a46'); g.addColorStop(.55, '#f14531'); g.addColorStop(1, '#8e160f'); c.fillStyle = g; c.beginPath(); c.arc(1430, 330, 260, 0, Math.PI * 2); c.fill();
  c.fillStyle = '#e0bd79'; c.fillRect(1392, 48, 76, 43); c.strokeStyle = '#e0bd79'; c.lineWidth = 6; c.beginPath(); c.ellipse(1430, 43, 21, 25, 0, 0, Math.PI * 2); c.stroke();
  c.fillStyle = '#f4ebcb'; c.font = '650 22px Geologica'; c.fillText('НОВОГОДНИЙ БАТТЛ / 2027', 76, 82); c.font = '400 20px Geologica'; c.fillText(view.mode === 'rehearsal' ? 'РЕПЕТИЦИЯ · ТЕСТОВЫЙ РЕЗУЛЬТАТ' : 'ПЕРВОЕ ЯНВАРЯ. НАЧИНАЕМ ГОД СО СВОИХ.', 76, 124);
  c.fillStyle = '#f3b742'; c.font = '450 29px Geologica'; const winner = view.winnerIds.includes(team.id); c.fillText(winner ? view.winnerIds.length > 1 ? 'Общая победа. Общий праздник.' : 'Эта ёлка — ваша!' : 'Спасибо за эту громкую ночь!', 76, 227);
  let size = 100; do { c.font = `750 ${size}px Unbounded`; if (c.measureText(team.name).width <= 1050 || size <= 52) break; size -= 2; } while (size > 52);
  c.fillStyle = '#f4ebcb'; const lines = drawWrapped(c, team.name, 70, 355, 1060, size * 1.15);
  const scoreY = Math.max(505, 355 + lines * size * 1.15 + 30); c.font = '700 112px Unbounded'; c.fillStyle = '#f3b742'; c.fillText(String(team.score), 74, scoreY); const scoreWidth = c.measureText(String(team.score)).width; c.font = '400 29px Geologica'; c.fillStyle = '#f4ebcb'; c.fillText(plural(team.score, ['балл', 'балла', 'баллов']), 96 + scoreWidth, scoreY - 5);
  c.fillStyle = '#adc9b5'; c.font = '400 22px Geologica'; c.fillText(`${counted(team.correctAnswers, 'правильный ответ', 'правильных ответа', 'правильных ответов')}  /  Самый быстрый сигнал: ${team.fastestBuzz === null ? 'не зафиксирован' : seconds(team.fastestBuzz / 1000)}`, 76, 666);
  drawWrapped(c, `Лучший раунд: ${bestRound(team, view)}`, 76, 710, 1400, 27);
  const awards = view.achievements.filter(a => a.teamId === team.id).map(a => a.title); if (awards.length) { c.font = '500 19px Geologica'; c.fillStyle = '#f4ebcb'; drawWrapped(c, awards.join('  /  '), 76, 757, 1400, 28); }
  c.fillStyle = '#f4ebcb'; c.font = '650 32px Unbounded'; c.fillText(winner ? 'ПОЁМ КАК УМЕЕМ. ПОБЕЖДАЕМ КАК БОГИ.' : 'ЗНАКОМЫЕ ХИТЫ. ЛЮБИМЫЕ ЛЮДИ.', 76, 870);
  c.font = '400 16px Geologica'; c.fillStyle = '#adc9b5'; c.fillText('Ёлки, это баттл!  /  Сохраняем музыку, людей и этот момент.', 76, 951);
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, 'image/png')); if (!blob) throw new Error('Карточка не сохранилась. Попробуйте ещё раз.');
  const url = URL.createObjectURL(blob); const a = document.createElement('a'); a.href = url; a.download = `new-year-battle-2027-${team.id}.png`; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1200);
}
export default function Results({ view }: Props) {
  const [exporting, setExporting] = useState(false); const [selected, setSelected] = useState(''); const [error, setError] = useState<string | null>(null);
  if (!view || !['winner', 'results'].includes(view.phase)) return <main className="show-results"><header className="show-results-header"><Brand/><a href="#/">На главную</a></header><section className="show-results-empty"><SignalMark/><h1>Главный момент<br/>ещё впереди.</h1><p>Итоговые карточки появятся после объявления победителей. Пока смотрим на большой экран и болеем за своих.</p><a className="show-button primary" href="#/tv?preview=1">Посмотреть эфир</a></section></main>;
  const ranked = [...view.teams].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)); const winners = ranked.filter(t => view.winnerIds.includes(t.id)); const winner = winners[0] || ranked[0]; const team = ranked.find(t => t.id === selected) || winner;
  const ranks = new Map<number, number>(); ranked.forEach((t, i) => { if (!ranks.has(t.score)) ranks.set(t.score, i + 1); });
  return <main className="show-results"><header className="show-results-header"><Brand/><a href="#/">На главную</a></header><div className="show-results-main"><section className="show-result-winner"><Confetti count={24}/><Trophy/><span className="show-label">{view.mode === 'rehearsal' ? 'Итоги технической репетиции' : winners.length > 1 ? 'Одна большая общая победа' : 'Эта ёлка — ваша!'}</span><h1>{winners.length > 1 ? winners.map(t => t.name).join(' и ') : winner.name}</h1><div className="show-result-score">{winner.score}<span>{plural(winner.score, ['балл', 'балла', 'баллов'])}</span></div><p>{view.mode === 'rehearsal' ? 'Это тестовый результат на оригинальных сигналах. Настоящее мероприятие и его счёт не изменились.' : 'Короли первого января. Спасибо всем, кто узнавал, спорил, подпевал и не сдавался.'}</p></section>
  <section className="show-results-export"><h2>Заберите этот момент с собой</h2><p>Для каждой команды — своя карточка со счётом, достижениями и лучшим раундом.</p><div className="show-results-actions"><label className="show-field"><span>Карточка команды</span><select name="result-team" className="show-select" value={team.id} onChange={event => setSelected(event.target.value)}>{ranked.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label><button className="show-button primary" disabled={exporting} onClick={async () => { setExporting(true); setError(null); try { await exportTeam(team, view); } catch (reason) { setError(reason instanceof Error ? reason.message : 'Не удалось сохранить карточку.'); } finally { setExporting(false); } }}>{exporting ? 'Готовим карточку…' : 'Сохранить карточку PNG'}</button></div>{error && <p className="show-error" role="alert">{error}</p>}</section>
  <div className="show-results-table-wrap"><table className="show-results-table"><thead><tr><th>Место</th><th>Команда</th><th>Верных ответов</th><th>Самый быстрый сигнал</th><th>Баллы</th></tr></thead><tbody>{ranked.map(t => <tr key={t.id}><td>{ranks.get(t.score)}</td><td><span className="show-results-team-name"><Emblem name={t.emblem}/>{t.name}</span></td><td>{t.correctAnswers}</td><td>{t.fastestBuzz === null ? 'Не зафиксирован' : seconds(t.fastestBuzz / 1000)}</td><td>{t.score}</td></tr>)}</tbody></table></div>
  <section className="show-results-achievements" aria-label="Достижения команд">{view.achievements.map(a => <div key={a.id}><h2>{a.title}</h2><strong>{view.teams.find(t => t.id === a.teamId)?.name}</strong><p>{a.description}</p></div>)}</section></div></main>;
}
