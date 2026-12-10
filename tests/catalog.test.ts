import { describe, expect, it } from 'vitest';
import type { Question } from '../shared/model';
import { ANSWER_CATALOG, answerMatches, findAnswerOption, normalizeAnswer, searchAnswers } from '../shared/answer-catalog';

const question = (answer: string, alternatives: string[] = [], kind: Question['kind'] = 'song') => ({ answer, alternatives, kind });
const option = (title: string, artist?: string) => {
  const entry = ANSWER_CATALOG.find(value => value.title === title && value.artist === artist);
  expect(entry).toBeDefined(); return entry!;
};

describe('public answer catalogue', () => {
  it('offers many real options without question IDs or answer-key fields', () => {
    expect(ANSWER_CATALOG.filter(value => value.kind === 'song').length).toBeGreaterThanOrEqual(5000);
    expect(ANSWER_CATALOG.filter(value => value.kind === 'film').length).toBeGreaterThanOrEqual(200);
    expect(new Set(ANSWER_CATALOG.map(value => value.id)).size).toBe(ANSWER_CATALOG.length);
    expect(ANSWER_CATALOG.every(value => !('questionId' in value) && !('correct' in value))).toBe(true);
    expect(ANSWER_CATALOG.every(value => value.kind !== 'song' || Boolean(value.artist?.trim()))).toBe(true);
  });
  it('keeps songs sharing a title separate by performer', () => {
    const found = searchAnswers('Новогодняя', 'song');
    expect(found.filter(value => value.title === 'Новогодняя').map(value => value.artist)).toEqual(expect.arrayContaining(['Верка Сердючка', 'Дискотека Авария']));
    expect(new Set(found.map(value => value.id)).size).toBe(found.length);
    const covers = searchAnswers('Last Christmas', 'song');
    expect(covers.some(value => value.artist === 'Wham!')).toBe(true);
    expect(covers.some(value => value.artist === 'Ariana Grande')).toBe(true);
  });
  it('searches titles, performers, aliases and transliteration without a server', () => {
    expect(searchAnswers('линкин парк', 'song', 100).some(value => value.title === 'Numb')).toBe(true);
    expect(searchAnswers('ruki vverh', 'song').some(value => value.title === '18 мне уже')).toBe(true);
    expect(searchAnswers('Гангнам', 'song').some(value => value.artist === 'PSY')).toBe(true);
    expect(searchAnswers('Harry Potter', 'film').some(value => value.title === 'Гарри Поттер')).toBe(true);
    expect(searchAnswers('Звездные', 'film').some(value => value.title === 'Звёздные войны')).toBe(true);
    expect(searchAnswers('Майнкрафт', 'game').some(value => value.title === 'Minecraft')).toBe(true);
    for (const typed of ['tatu', 'тату', 't.a.t.u.']) expect(searchAnswers(typed, 'song').some(value => value.title === 'Нас не догонят')).toBe(true);
    expect(searchAnswers('Hello', 'song').filter(value => value.title === 'Hello').map(value => value.artist)).toEqual(expect.arrayContaining(['Adele', 'Ice Cube', 'Lionel Richie']));
    expect(searchAnswers('queen', 'film')).toHaveLength(0);
  });
  it('limits suggestions and preserves query-only ordering', () => {
    expect(searchAnswers('', undefined, 7)).toHaveLength(7);
    expect(searchAnswers('', undefined, 0)).toHaveLength(0);
    expect(searchAnswers('такого названия точно нет')).toHaveLength(0);
    expect(searchAnswers('numb', 'song')[0].title).toBe('Numb');
    expect(findAnswerOption('unknown-choice')).toBeUndefined();
  });
});

describe('automatic answer matching', () => {
  it('normalizes typography, diacritics and ё without fuzzy grading', () => {
    expect(normalizeAnswer('  ЗВЁЗДНЫЕ — войны! ')).toBe('звездные воины');
    expect(normalizeAnswer('Beyoncé')).toBe('beyonce');
    expect(answerMatches(question('Queen — Don’t Stop Me Now', ["Don't Stop Me Now"]), { text: 'Queen - Don’t Stop Me Now!' })).toBe(true);
    expect(answerMatches(question('Интерстеллар', ['Interstellar'], 'film'), { text: 'интерстелар' })).toBe(false);
  });
  it('accepts a correct selection but rejects a cover by a different artist', () => {
    const q = question('Wham! — Last Christmas', ['Last Christmas']);
    expect(answerMatches(q, { answerId: option('Last Christmas', 'Wham!').id })).toBe(true);
    expect(answerMatches(q, { answerId: option('Last Christmas', 'Ariana Grande').id })).toBe(false);
    expect(answerMatches(q, { text: 'Last Christmas' })).toBe(false);
    expect(answerMatches(q, { text: 'Wham! Last Christmas' })).toBe(true);
    expect(answerMatches(q, { answerId: 'made-up-id', text: 'Wham! Last Christmas' })).toBe(false);
  });
  it('requires the performer when Russian titles are ambiguous', () => {
    const q = question('Дискотека Авария — Новогодняя', ['Новогодняя', 'Новый год к нам мчится']);
    expect(answerMatches(q, { answerId: option('Новогодняя', 'Дискотека Авария').id })).toBe(true);
    expect(answerMatches(q, { answerId: option('Новогодняя', 'Верка Сердючка').id })).toBe(false);
    expect(answerMatches(q, { text: 'Новогодняя' })).toBe(false);
    expect(answerMatches(q, { text: 'Новый год к нам мчится' })).toBe(true);
  });
  it('accepts explicit aliases while keeping sequels and categories separate', () => {
    const q = question('Брат 2', ['Брат-2', 'Второй Брат'], 'film');
    expect(answerMatches(q, { answerId: option('Брат 2').id })).toBe(true);
    expect(answerMatches(q, { answerId: option('Брат').id })).toBe(false);
    expect(answerMatches(q, { text: 'Второй Брат' })).toBe(true);
    expect(answerMatches(question('Гарри Поттер', ['Harry Potter'], 'film'), { answerId: option('Гарри Поттер').id })).toBe(true);
    expect(answerMatches(question('Minecraft', ['Майнкрафт'], 'game'), { answerId: option('Minecraft').id })).toBe(true);
    expect(answerMatches(question('Ведьмак', [], 'film'), { answerId: option('The Witcher 3: Wild Hunt').id })).toBe(false);
    expect(answerMatches(q, { text: '' })).toBe(false);
  });
});
