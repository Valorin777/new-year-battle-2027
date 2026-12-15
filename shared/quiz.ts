import type { Scenario } from './model';

/** Apply the party pacing to a copy, keeping the original media and editor settings intact. */
export function partyQuiz(source: Scenario): Scenario {
  const quiz = structuredClone(source);
  quiz.settings.answerMode = 'automatic';
  quiz.settings.teamPaced = true;
  quiz.settings.autopilot = true;
  // Start away from sung titles and immediately recognisable opening hooks.
  const laterStarts = new Set(['classics-01','classics-02','classics-03','classics-05','classics-06',
    'cinema-02','cinema-03','cinema-07','childhood-01','childhood-03','childhood-05',
    'childhood-06','chaos-02','chaos-03','chaos-08']);
  for (const round of quiz.rounds) {
    round.instructions[1] = 'На телефоне выберите ответ. Можно написать свой вариант.';
    round.instructions[2] = '«Нужно продолжение» — слушаем дольше, когда все решили. «Не знаю» — пропуск за 0 баллов.';
    if (round.id === 'figures') round.instructions[2] = 'Одна попытка без таймера. Если не узнали героя, нажмите «Не знаю».';
    if (round.id === 'words') {
      round.description = 'Узнайте фильм или мультфильм по полной цитате.';
      round.instructions = ['Прочитайте фразу целиком.', 'На телефоне выберите фильм или мультфильм.', 'Если нужна подсказка, нажмите «Нужно продолжение». Она появится, когда все решат.'];
    }
    for (const q of round.questions) {
      if (q.start === 0 && q.mediaId && laterStarts.has(q.id)) q.start = 5;
      if (q.image || (q.kind === 'quote' && !q.mediaId)) {
        q.durations = q.image ? [20] : [1,2];
        if (q.pointsByHint) q.pointsByHint = q.pointsByHint.slice(0,q.durations.length);
      } else if (q.durations.join() === '3,5,8,12,18') q.durations = [1,2,3,5,10];
      else if (q.durations.join() === '3,4,5,6,8') q.durations = [1,2,3,5,8];
    }
  }
  return quiz;
}
