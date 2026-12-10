import { createCipheriv, randomBytes } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import type { Question, Scenario } from '../shared/model';
import { scenarioSchema } from '../shared/schema';

// Local, repeatable content preparation only. Never seeds/resets a live database.
const source = '.local/private-scenario.json';
const before = '.local/private-scenario-before-automatic.json';
if (!existsSync(before)) writeFileSync(before, readFileSync(source), { mode: 0o600 });
const scenario = JSON.parse(readFileSync(source, 'utf8')) as Scenario;
const figures = JSON.parse(readFileSync('.local/figure-sources.json', 'utf8')) as { answer: string; alternatives?: string[]; path: string; page: string }[];
Object.assign(scenario.settings, { answerMode: 'automatic', answerSeconds: 15, abilities: false, autopilot: true, durationMinutes: 75 });
for (const round of scenario.rounds) {
  round.instructions = [
    round.id === 'words' ? 'Угадайте фильм или мультфильм по словам на экране.' : round.id === 'cinema' ? 'Угадайте фильм или мультфильм по музыке — название композиции не требуется.' : round.id === 'chaos' ? 'Посмотрите, что угадываем: песню, кино или игру. В этом раунде баллы удвоены.' : 'Узнайте песню. На телефоне найдите название или исполнителя и выберите нужную запись.',
    'Каждая команда отвечает на своём телефоне. Сайт проверяет ответ и фиксирует время.',
    'После ошибки будет более длинная подсказка и новая попытка. Чем раньше угадали, тем больше баллов.',
  ];
  round.hostNotes = 'Проверка ответов автоматическая. Все команды играют одновременно; ведущему остаётся следить за настроением и при необходимости поставить шоу на паузу.';
}
const questions: Question[] = figures.map((figure, index) => ({
  id: 'figure-' + (index + 1), kind: 'film', label: 'Узнайте историю по фигурке', answer: figure.answer,
  alternatives: figure.alternatives || [], joker: 'Вспомните, где встречали этого героя.',
  image: figure.path, mediaId: null, start: 0, durations: [20], playbackRate: 1, volume: 1,
  enabled: true, goldenEligible: false, difficulty: index < 5 ? 'easy' : 'medium', source: figure.page, revealAnimation: 'burst',
}));
scenario.rounds = scenario.rounds.filter(round => round.id !== 'figures');
const position = scenario.rounds.findIndex(round => round.id === 'chaos');
scenario.rounds.splice(position < 0 ? scenario.rounds.length : position, 0, {
  id: 'figures', title: 'Кино в миниатюре', subtitle: 'Маленький герой. Большая история.',
  description: 'На экране — фигурки Funko Pop. Узнайте фильм, мультфильм или сериал по герою.',
  instructions: ['Посмотрите на фигурку и вспомните, из какой она истории.', 'На телефоне выберите фильм, мультфильм или сериал. Имя героя вводить не нужно.', 'У всех команд одна попытка. Тот, кто угадал раньше, получает больше баллов.'],
  hostNotes: 'Звук для этого раунда не нужен. Фигурки и проверка ответов появляются автоматически.',
  multiplier: 1, introSeconds: 8, transition: 'sweep', questions,
});
const valid = scenarioSchema.parse(scenario);
writeFileSync(source, JSON.stringify(valid, null, 2), { mode: 0o600 });
const key = Buffer.from(readFileSync('.local/content.key', 'utf8').trim(), 'hex');
const iv = randomBytes(12); const cipher = createCipheriv('aes-256-gcm', key, iv);
const data = Buffer.concat([cipher.update(JSON.stringify(valid)), cipher.final()]);
writeFileSync('server/private-pack.enc.json', JSON.stringify({ version: 1, iv: iv.toString('base64'), tag: cipher.getAuthTag().toString('base64'), data: data.toString('base64') }, null, 2) + '\n');
console.log(JSON.stringify({ prepared: true, answerMode: valid.settings.answerMode, rounds: valid.rounds.length, questions: valid.rounds.reduce((n, round) => n + round.questions.filter(q => q.enabled).length, 0), figures: figures.length, deployed: false }));
