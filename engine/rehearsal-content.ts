import type { Question, Scenario, ShowSettings } from '../shared/model';

export const defaultSettings: ShowSettings = {
  answerSeconds: 12, countdownSeconds: 5, breakSeconds: 45, revealSeconds: 5,
  autopilot: false, lowGraphics: false, motion: 1, abilities: true, golden: true,
  musicVolume: .8, effectsVolume: .45, ambienceVolume: .2, transitionsVolume: .55,
  finaleVolume: .65, durationMinutes: 60,
  holidayActions: [
    'Победители раунда говорят короткий тост за новый год.',
    'Команды обмениваются поздравлением ровно из пяти слов.',
    'Победители выбирают настроение музыки для короткого перерыва.',
    'Команда раунда придумывает шуточное звание для ведущих.',
    'Общее фото: капитаны показывают фирменный жест своей команды.',
  ],
  hotkeys: { play: 'Space', next: 'ArrowRight', pause: 'KeyP', correct: 'KeyY', wrong: 'KeyN', hint: 'KeyH', undo: 'KeyZ' },
};
const descriptions = [
  { id: 'classics', title: 'Новогодняя классика', subtitle: 'Узнай с полусекунды', count: 6, kind: 'song' as const },
  { id: 'cinema', title: 'Звук кино', subtitle: 'Услышать. Вспомнить. Назвать.', count: 8, kind: 'film' as const },
  { id: 'words', title: 'Знакомые слова', subtitle: 'Одна фраза. Целый фильм.', count: 6, kind: 'quote' as const },
  { id: 'childhood', title: 'Назад в детство', subtitle: 'У каждого свой 2007-й', count: 8, kind: 'song' as const },
  { id: 'chaos', title: 'Финальный хаос', subtitle: 'Новая категория. Двойная ставка.', count: 8, kind: 'speed' as const },
];
const make = (round: typeof descriptions[number], index: number): Question => ({
  id: `test-${round.id}-${index + 1}`, kind: round.kind,
  label: round.kind === 'quote' ? 'Назовите источник тестовой фразы' : 'Назовите тестовый сигнал',
  answer: round.kind === 'quote' ? `Тестовая история ${index + 1}` : `Тестовый сигнал ${index + 1}`,
  alternatives: [`Сигнал ${index + 1}`], joker: `Это оригинальный тестовый материал № ${index + 1}, не настоящая музыкальная запись.`,
  ...(round.kind === 'quote' ? { phrase: `Новый год начинается когда друзья собираются на общей частоте ${index + 1}.` } : {}),
  mediaId: null, start: 0, durations: [.5, 1, 2, 4, 8], playbackRate: 1,
  volume: .65, enabled: true, goldenEligible: round.id !== 'chaos' && round.kind !== 'quote', difficulty: 'easy',
});

/** Only this wholly original pack may be imported by the static client. Never import server/content.ts. */
export const rehearsalScenario: Scenario = {
  schemaVersion: 1, title: 'Ёлки, это баттл! — репетиция', date: '2027-01-01',
  settings: structuredClone(defaultSettings),
  rounds: descriptions.map(round => ({
    id: round.id, title: round.title, subtitle: round.subtitle,
    description: 'Изолированная репетиция на оригинальных тестовых сигналах. Боевые вопросы и результаты не изменяются.',
    instructions: round.kind === 'quote'
      ? ['На ТВ открывается фраза по одному слову.', 'Узнали источник — капитан нажимает кнопку.', 'Ведущий принимает устный ответ. Новая подсказка даёт новый шанс.']
      : ['Слушайте только телевизор.', 'Узнали — капитан нажимает кнопку ответа.', 'Следующий фрагмент длиннее, но баллов за него меньше.'],
    hostNotes: 'Это тестовый материал. Тренируйте нажатия, решения и переходы; настоящие музыкальные записи не воспроизводятся.',
    multiplier: round.id === 'chaos' ? 2 : 1,
    questions: Array.from({ length: round.count }, (_, index) => make(round, index)),
  })),
  reserves: Array.from({ length: 8 }, (_, index) => ({ ...make(descriptions[0]!, index), id: `test-reserve-${index + 1}`, reserve: true })),
  tieBreakers: Array.from({ length: 3 }, (_, index) => ({ ...make(descriptions[0]!, index), id: `test-tie-${index + 1}`, goldenEligible: false })),
};
