import { useEffect, useRef, useState } from 'react';
import type { CSSProperties } from 'react';
import type { Team, GameView } from '../../shared/model';
import { points } from '../lib/russian';
import Emblem from './Emblem';

function Score({ value, animate }: { value: number; animate: boolean }) {
  const [shown, setShown] = useState(value); const current = useRef(value);
  useEffect(() => {
    const from = current.current;
    if (from === value) return;
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { current.current = value; setShown(value); return; }
    let frame = 0; const start = performance.now();
    const step = (now: number) => { const t = Math.min(1, (now - start) / 650); current.current = Math.round(from + (value - from) * (1 - Math.pow(1 - t, 3))); setShown(current.current); if (t < 1) frame = requestAnimationFrame(step); };
    frame = requestAnimationFrame(step); return () => cancelAnimationFrame(frame);
  }, [value, animate]);
  return <strong className="show-score-value" aria-label={points(value)}><span aria-hidden="true">{shown}</span></strong>;
}
export default function Scoreboard({ teams, answers, compact = true, activeTeamId, activeLabel = 'Команда отвечает', blockedTeamIds = [], ranked = true, animate = true }: { teams: Team[]; answers?: GameView['answerStatus']; compact?: boolean; activeTeamId?: string | null; activeLabel?: string; blockedTeamIds?: string[]; ranked?: boolean; animate?: boolean }) {
  const sorted = ranked ? [...teams].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)) : teams;
  return <div className={`show-scoreboard ${compact ? 'compact' : 'expanded'}`} role="list" aria-label="Счёт команд">
    {teams.map(team => {
      const position = sorted.findIndex(t => t.id === team.id); const rank = sorted.findIndex(t => t.score === team.score) + 1; const connected = team.members.some(member => member.connected);
      return <div key={team.id} role="listitem" className={`show-score-team ${activeTeamId === team.id ? 'is-answering' : ''} ${blockedTeamIds.includes(team.id) ? 'is-blocked' : ''}`} style={{ '--rank': position, '--team-color': team.color } as CSSProperties}>
        {!compact && <span className="show-score-rank">{rank}</span>}<Emblem name={team.emblem} color={team.color}/>
        <div className="show-score-name">{team.name}<small>{activeTeamId === team.id ? activeLabel : blockedTeamIds.includes(team.id) ? 'Ждёт следующую подсказку' : answers?.passedTeamIds?.includes(team.id) ? 'Пропуск · 0 баллов' : answers?.waitingForHint?.includes(team.id) ? 'Ждёт продолжения' : answers?.submittedTeamIds.includes(team.id) ? 'Ответ получен ✓' : answers?.open && answers.eligibleTeamIds.includes(team.id) ? 'Ищет ответ…' : connected ? 'На связи' : 'Ожидаем подключения'}</small></div><Score value={team.score} animate={animate}/>
      </div>;
    })}
  </div>;
}
