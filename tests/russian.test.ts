import { describe, expect, it, vi } from 'vitest';
import { points, seconds, words, captains, teams, plural } from '../app/lib/russian';
import { randomId } from '../shared/id';

describe('Russian interface wording', () => {
  it.each([[0,'0 баллов'],[1,'1 балл'],[2,'2 балла'],[5,'5 баллов'],[11,'11 баллов'],[21,'21 балл'],[22,'22 балла'],[25,'25 баллов'],[-1,'−1 балл']])('declines score %s', (n, expected) => expect(points(n as number).replace('-', '−')).toBe(expected));
  it('handles durations, words, people and teams', () => {
    expect(seconds(.5)).toBe('0,5 секунды'); expect(words(1)).toBe('1 слово'); expect(words(5)).toBe('5 слов');
    expect(captains(3)).toBe('3 капитана'); expect(teams(1)).toBe('1 команда'); expect(teams(11)).toBe('11 команд');
    expect(plural(22, ['слово','слова','слов'])).toBe('слова');
  });
  it('creates valid distinct event IDs on plain HTTP LAN without randomUUID', () => {
    const fill = globalThis.crypto.getRandomValues.bind(globalThis.crypto);
    vi.stubGlobal('crypto', { getRandomValues: fill });
    try { const a = randomId(), b = randomId(); expect(a).toMatch(/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/); expect(a).not.toBe(b); }
    finally { vi.unstubAllGlobals(); }
  });
});
