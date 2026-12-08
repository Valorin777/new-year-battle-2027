import type { CSSProperties } from 'react';
import type { Team } from '../../shared/model';
import Emblem from './Emblem';

export default function Scoreboard({ teams, compact = true, activeTeamId, blockedTeamIds = [], ranked = true }: { teams: Team[]; compact?: boolean; activeTeamId?: string | null; blockedTeamIds?: string[]; ranked?: boolean }) {
  const sorted = ranked ? [...teams].sort((a, b) => b.score - a.score || a.id.localeCompare(b.id)) : teams;
  return <div className={`show-scoreboard ${compact ? 'compact' : 'expanded'}`} aria-label="Счёт команд">
    {teams.map(team => {
      const position = sorted.findIndex(t => t.id === team.id);
      const previous = position > 0 ? sorted[position - 1] : undefined;
      const rank = previous?.score === team.score ? sorted.findIndex(t => t.score === team.score) + 1 : position + 1;
      const connected = team.members.some(member => member.connected);
      return <div key={team.id} className={`show-score-team ${activeTeamId === team.id ? 'is-answering' : ''} ${blockedTeamIds.includes(team.id) ? 'is-blocked' : ''}`} style={{ '--rank': position, '--team-color': team.color } as CSSProperties}>
        {!compact && <span className="show-score-rank">{rank}</span>}
        <Emblem name={team.emblem} color={team.color}/>
        <div className="show-score-name">{team.name}<small>{activeTeamId === team.id ? 'Команда отвечает' : blockedTeamIds.includes(team.id) ? 'Ждёт следующую подсказку' : team.ready ? 'Готовы' : connected ? 'На связи' : 'Ожидаем подключения'}</small></div>
        <strong className="show-score-value">{team.score}</strong>
      </div>;
    })}
  </div>;
}
