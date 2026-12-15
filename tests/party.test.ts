import { existsSync,readFileSync } from 'node:fs';
import { expect,it } from 'vitest';
import { partyQuiz } from '../shared/quiz';
import { answerMatches, questionKind, searchAnswers } from '../shared/answer-catalog';
import { phoneLink } from '../app/lib/join-link';
import type { ServerHealth } from '../shared/model';
import { scenarioSchema } from '../shared/schema';

it('keeps localhost out of QR links used by other devices',()=>{
  const health={serverUrl:'http://192.168.1.12:4278',joinCode:'123456'} as ServerHealth;
  expect(phoneLink(health,'http://127.0.0.1:4278').href).toBe('http://192.168.1.12:4278/#/join?code=123456');
  expect(phoneLink(health,'https://api.example.org').hash).toContain('server=https%3A%2F%2Fapi.example.org');
});

it.skipIf(!existsSync('.local/private-scenario.json'))('finds and accepts all 44 titles in their own categories',()=>{
  const source=JSON.parse(readFileSync('.local/private-scenario.json','utf8'));
  const pack=scenarioSchema.parse(partyQuiz(source));
  const tasks=pack.rounds.flatMap(r=>r.questions.filter(q=>q.enabled));
  expect(tasks).toHaveLength(44);
  for (const q of tasks) {
    const category=questionKind(q);
    if(q.id.startsWith('cinema-') || q.image || q.kind==='quote') expect(category).toBe('film');
    const matches=searchAnswers(q.answer.split(' — ').at(-1)!,category,10);
    expect(matches.every(m=>m.kind===category)).toBe(true);
    expect(matches.some(m=>answerMatches(q,{answerId:m.id})),q.id).toBe(true);
    expect(q.durations).toEqual(q.mediaId?[1,2,3,5,q.kind==='voice'?8:10]:q.image?[20]:[1,2]);
  }
});
