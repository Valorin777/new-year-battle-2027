const params = new URLSearchParams(location.search);
const theme = document.body.dataset.theme;
const gala = theme === 'gala';
const surface = ['tv', 'phone', 'host'].includes(params.get('surface')) ? params.get('surface') : 'tv';
let scene = ['intro', 'round', 'winner'].includes(params.get('scene')) ? params.get('scene') : 'intro';
const stage = document.querySelector('#stage');
let reduced = params.get('motion') === 'reduced' || matchMedia('(prefers-reduced-motion: reduce)').matches;
let context;
let playing = false;
let busyUntil = 0;
let timers = new Set();
const teams = [{ name: 'Полярные', symbol: '✳', class: 'a', points: 24 }, { name: 'Мандарины', symbol: '◈', class: 'b', points: 19 }, { name: 'После полуночи', symbol: '⌁', class: 'c', points: 16 }];
const demo = { captured: false, ability: null, level: 0, paused: false, log: [], question: 3, accepted: false };
const icon = `<svg class="brand-icon" viewBox="0 0 64 64" aria-hidden="true"><path d="M32 2 39 25 62 32 39 39 32 62 25 39 2 32 25 25Z"/></svg>`;
const brand = `<div class="brand">${icon}<span>NEW YEAR<br><b>BATTLE 2027</b></span></div>`;
const teamSymbol = (t) => `<span class="team-symbol ${t.class}" aria-hidden="true">${t.symbol}</span>`;
const delay = (fn, ms) => { const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms); timers.add(timer); return timer; };

function fit() {
  const compact = surface === 'phone' && innerWidth / innerHeight < 1;
  const width = compact ? 450 : 1600;
  const height = compact ? 950 : 900;
  stage.style.width = `${width}px`;
  stage.style.height = `${height}px`;
  stage.classList.toggle('phone-compact', compact);
  stage.style.transform = `scale(${Math.min(innerWidth / width, innerHeight / height)})`;
}
function atmosphere() { return `<div class="ambient" aria-hidden="true"></div><div class="horizon" aria-hidden="true"></div><div class="gala-portal" aria-hidden="true"></div><div class="gala-ribbon" aria-hidden="true"></div>`; }
function top() { return `<div class="stage-top">${brand}<div class="edition">Первое января. Две тысячи двадцать семь.</div></div><div class="hairline"></div>`; }
function note() { return `<span class="design-note">Дизайн-пример · демонстрационные команды и баллы</span>`; }
function score() { return `<div class="scoreboard">${teams.map((team, index) => `<div class="score-item">${teamSymbol(team)}<div class="team-name">${team.name}<small>${index === 0 ? 'Первое место' : `${index + 1}-е место`}</small></div><b>${team.points}</b></div>`).join('')}</div>`; }
function waveform(mini = false) {
  return Array.from({ length: mini ? 51 : 81 }, (_, i) => {
    const height = 8 + Math.pow(Math.sin(i * 1.73), 2) * (mini ? 54 : 175) * Math.pow(Math.sin((i + 1) / (mini ? 52 : 82) * Math.PI), .75);
    return `<i style="--height:${height.toFixed(1)}px;--h:${height.toFixed(1)}px;--n:${i}" aria-hidden="true"></i>`;
  }).join('');
}
function intro() {
  return `<section class="scene intro scene-enter" aria-label="Заставка">${atmosphere()}${top()}<div class="brand-title">${gala ? 'Эта ночь<br>звучит<br>по-новому.' : 'NEW YEAR BATTLE'}${gala ? '' : '<span>Три команды. Одна незабываемая ночь.</span>'}</div><div class="orbit orbit-back" aria-hidden="true"></div><div class="metal-year" aria-label="2027"><span class="front">${gala ? '20<br>27' : '2027'}</span></div><div class="orbit" aria-hidden="true"></div><div class="intro-caption">${gala ? 'Музыка, азарт и ваш первый триумф <span>в новом году.</span>' : 'Ваш первый громкий момент <span>нового года.</span>'}</div><div class="invite-row"><div class="invite"><div class="join-mark" aria-hidden="true"><svg viewBox="0 0 32 32"><rect x="9" y="2" width="14" height="28" rx="3"/><path d="M13 25h6m-5-13 3 3 7-7"/></svg></div><div><strong>Скоро начинаем</strong><small>Три команды <i>готовы к игре</i></small></div></div><div class="ready-list">${teams.map(t => `<div class="ready-team">${teamSymbol(t)}${t.name}<span class="ready-indicator" aria-label="готова"></span></div>`).join('')}</div></div>${note()}</section>`;
}
function round() {
  return `<section class="scene round scene-enter" aria-label="Музыкальный раунд">${atmosphere()}${top()}<div class="round-label"><span>Раунд 1 / 5</span>Новогодняя классика</div><h1 class="round-title">Узнай с полусекунды.</h1><div class="round-side">Задание <b>03</b> / 06<br><br>Название песни</div><div class="track-circle" aria-hidden="true"></div><div class="track-line" aria-hidden="true"></div><div class="track-art" aria-label="Графический образ звука, без воспроизведения">${waveform()}</div><div class="clip-info"><div class="clip-steps"><span>Длительность фрагмента</span><div class="clip-step active">0,5 с</div><div class="clip-step">1 с</div><div class="clip-step">2 с</div><div class="clip-step">4 с</div><div class="clip-step">8 с</div></div><div class="points"><b>5</b>баллов за ответ</div></div><div class="status-line">Буззеры открыты. Кто узнал первым?</div>${score()}${note()}</section>`;
}
function winner() {
  const confetti = Array.from({ length: 42 }, (_, i) => `<i style="--x:${(i * 37 + 13) % 100}%;--y:${(i * 19 + 17) % 75}%;--r:${i * 17}deg;--delay:-${i % 5}s"></i>`).join('');
  return `<section class="scene winner scene-enter" aria-label="Церемония победителей">${atmosphere()}${top()}<div class="confetti" aria-hidden="true">${confetti}</div><div class="winner-kicker">Короли новогодней дискотеки</div><div class="trophy" aria-hidden="true"><div class="trophy-cup"></div><div class="trophy-stem"></div><div class="trophy-base"></div></div><h1 class="winner-title">Полярные</h1><div class="winner-score"><b>64</b>балла. Это была ваша ночь.</div><div class="winner-ranks"><span>2 <b>Мандарины</b> 57</span><span>3 <b>После полуночи</b> 49</span></div>${note()}</section>`;
}
function controller() {
  return `<section class="scene phone-scene scene-enter" aria-label="Контроллер команды"><div class="controller-caption">${brand}<h1>${gala ? 'Ваша кнопка.<br>Ваш звёздный час.' : 'Момент,<br>который решаешь ты.'}</h1><p>Один телефон. Одна команда.<br>Узнал мелодию — жми первым.</p><small>Нажмите на буззер справа.<br>Это локальная демонстрация взаимодействия.</small></div><div class="phone-shell"><div class="phone-screen"><div class="phone-island"></div><div class="phone-statusbar"><span>00:27</span><span>●●● ▰</span></div><div class="phone-team">${teamSymbol(teams[0])}<div><strong>Полярные</strong><small>Вы — капитан команды</small></div><div class="phone-points">24</div></div><div class="phone-round"><span>Новогодняя классика</span><span>03 / 06</span></div><h1 class="phone-prompt">${demo.captured ? 'Вы были первыми!' : 'Узнали? Жмите.'}</h1><div class="phone-subtitle">${demo.captured ? 'Теперь скажите ответ ведущему' : '0,5 секунды · 5 баллов за ответ'}</div><div class="buzzer-wrap"><button class="buzzer ${demo.captured ? 'captured' : ''}" id="buzzer" aria-label="${demo.captured ? 'Сбросить демонстрацию буззера' : 'Нажать буззер'}"><svg viewBox="0 0 40 40" aria-hidden="true"><path d="M23 3 10 23h10l-3 14 14-21H21Z"/></svg><span>${demo.captured ? 'ПЕРВЫЕ' : 'ОТВЕТИТЬ'}</span></button></div><p class="buzzer-hint">${demo.captured ? 'Нажмите ещё раз, чтобы повторить пример' : 'Нажмите, как только узнаете'}</p><div class="abilities"><button class="ability" data-ability="double" aria-pressed="${demo.ability === 'double'}"><strong>×2</strong><span>Двойной удар</span></button><button class="ability" data-ability="second" aria-pressed="${demo.ability === 'second'}"><strong>↻</strong><span>Второй шанс</span></button><button class="ability" data-ability="joker" aria-pressed="${demo.ability === 'joker'}"><strong>?</strong><span>Джокер</span></button></div><p class="phone-message" role="status">${abilityMessage()}</p><div class="phone-bottom"></div></div></div>${note()}</section>`;
}
function abilityMessage() {
  return demo.ability === 'double' ? 'Двойной удар подготовлен — пример состояния' : demo.ability === 'second' ? 'Второй шанс выбран — пример состояния' : demo.ability === 'joker' ? 'Пример личной подсказки: новогодний хит' : 'Способности команды';
}
const navIcon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
function host() {
  const nav = [['Эфир', 'M4 4h16v12H4zM8 20h8M12 16v4'], ['Сценарий', 'M4 5h16M4 12h16M4 19h11'], ['Медиатека', 'M4 6h16v14H4zM8 6V3h8v3'], ['Команды', 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21v-2a7 7 0 0 1 14 0v2'], ['Настройки', 'M5 5h14v14H5zM9 5v14M5 10h14']];
  return `<section class="scene host-scene scene-enter" aria-label="Дизайн пульта ведущего"><aside class="host-sidebar">${brand}<div class="host-nav-label">Пространство шоу</div>${nav.map((n, i) => `<button class="host-nav ${i === 0 ? 'active' : ''}" data-nav="${n[0]}">${navIcon(n[1])}${n[0]}</button>`).join('')}<div class="host-nav-label">Режим работы</div><button class="host-nav" id="rehearsal">${navIcon('M8 4v16l12-8Z')}Репетиция</button><div class="host-account"><b>Ведущие</b>Вы и Елисей<br>Дизайн-пример</div></aside><div class="host-workspace"><div class="host-top"><h1>Пульт ведущего</h1><span class="session-status">Пример эфирного состояния</span><button class="pause-button" id="pause">${demo.paused ? 'Продолжить' : 'Ⅱ Пауза'}</button></div><p class="host-mode-note">Локальная демонстрация управления · подключения устройств не выполняются</p><div class="host-columns"><div><div class="monitor-label"><span>Телевизионный экран</span><span class="on-air">${demo.paused ? 'Пауза' : 'Пример Program'}</span></div><div class="mini-tv"><small>Раунд 1 / 5 · Новогодняя классика</small><h2>${demo.accepted ? 'Ответ принят' : 'Узнай с полусекунды.'}</h2><div class="mini-wave">${waveform(true)}</div><div class="mini-teams">${teams.map(t => `<span>${t.name}<b>${t.points}</b></span>`).join('')}</div></div><div class="question-card"><div class="question-head"><span>Текущее задание · ${String(demo.question).padStart(2, '0')} / 06</span><span>${[5, 4, 3, 2, 1][demo.level]} баллов</span></div><h2>Wham! — Last Christmas</h2><div class="answer-label">Ответ ведущему <span>· название песни или узнаваемая формулировка</span></div><div class="clip-buttons">${['0,5', '1', '2', '4', '8'].map((l, i) => `<button class="clip-button ${demo.level === i ? 'active' : ''}" data-level="${i}">${l} с</button>`).join('')}<button class="play-button" id="play-sound"><svg viewBox="0 0 16 16" aria-hidden="true"><path d="m4 2 10 6-10 6Z"/></svg>Тестовый звук</button></div></div><div class="host-controls"><button id="open-buzzers">Открыть буззеры</button><button id="next-hint">Следующая подсказка</button><button id="next-question" class="primary">Следующее задание</button></div><div class="host-toast" id="host-toast" role="status"></div></div><div><div class="monitor-label"><span>Команды</span><span>Демонстрационные данные</span></div><div class="teams-panel"><h2 class="panel-heading">Готовы отвечать <small>3 команды</small></h2>${teams.map((t, i) => `<div class="host-team ${i === 0 && demo.captured ? 'chosen' : ''}">${teamSymbol(t)}<div class="host-team-name">${t.name}<small>${i === 0 && demo.captured ? 'Отвечает · пример захвата' : 'Готова · пример состояния'}</small></div><b>${t.points}</b></div>`).join('')}<div class="host-decision"><button id="correct" class="correct">✓ Принять ответ</button><button id="incorrect" class="incorrect">× Отклонить</button></div></div><div class="host-log"><h2 class="panel-heading">Журнал примера</h2><div id="logs">${demo.log.slice(-4).reverse().map(l => `<div class="log-row"><time>${l.time}</time><span>${l.message}</span></div>`).join('') || '<div class="log-row"><time>00:27</time><span>Дизайн-пример открыт</span></div><div class="log-row"><time>00:26</time><span>Три команды готовы · иллюстрация</span></div>'}</div></div></div></div><div class="host-footer"><span>NEW YEAR BATTLE 2027</span><span>Следом: <b>Саундтреки кино</b></span><span>Клавиши: <b>Пробел</b> — звук · <b>P</b> — пауза</span></div></div></section>`;
}
function render() {
  const active = stage.contains(document.activeElement) ? document.activeElement : null;
  const focusSelector = active?.id ? `#${active.id}` : active?.dataset.ability ? `[data-ability="${active.dataset.ability}"]` : active?.dataset.level ? `[data-level="${active.dataset.level}"]` : null;
  timers.forEach(clearTimeout); timers.clear();
  document.body.classList.toggle('reduced', reduced);
  stage.innerHTML = surface === 'phone' ? controller() : surface === 'host' ? host() : scene === 'round' ? round() : scene === 'winner' ? winner() : intro();
  bind(); fit();
  if (focusSelector) document.querySelector(focusSelector)?.focus({ preventScroll: true });
}
function log(message) {
  const time = new Intl.DateTimeFormat('ru', { hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Moscow' }).format(new Date());
  demo.log.push({ time, message });
  if (demo.log.length > 10) demo.log.shift();
}
function toast(message) { const el = document.querySelector('#host-toast'); if (el) el.textContent = message; }
async function sound() {
  if (demo.paused) { toast('Пример на паузе. Нажмите «Продолжить» для воспроизведения.'); return; }
  if (performance.now() < busyUntil) return;
  busyUntil = performance.now() + 180;
  try {
    context ??= new AudioContext();
    await context.resume();
    const now = context.currentTime;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine'; oscillator.frequency.setValueAtTime(gala ? 523.25 : 659.25, now);
    oscillator.frequency.exponentialRampToValueAtTime(gala ? 783.99 : 987.77, now + .15);
    gain.gain.setValueAtTime(.0001, now); gain.gain.exponentialRampToValueAtTime(.045, now + .02); gain.gain.exponentialRampToValueAtTime(.0001, now + .4);
    oscillator.connect(gain); gain.connect(context.destination);
    oscillator.start(now); oscillator.stop(now + .42);
    oscillator.onended = () => { oscillator.disconnect(); gain.disconnect(); };
    playing = true;
    document.querySelector('.mini-wave')?.classList.add('playing');
    toast('Оригинальный тестовый сигнал. Музыкальный файл здесь не используется.');
    delay(() => { playing = false; document.querySelector('.mini-wave')?.classList.remove('playing'); }, 500);
  } catch { toast('Звук недоступен в этом браузере. Взаимодействия остаются доступны.'); }
}
function bind() {
  document.querySelectorAll('[data-level]').forEach(button => button.setAttribute('aria-pressed', String(Number(button.dataset.level) === demo.level)));
  document.querySelectorAll('.host-controls button, .clip-button, #play-sound, #correct, #incorrect').forEach(button => { button.disabled = demo.paused; });
  document.querySelector('#buzzer')?.addEventListener('click', () => {
    demo.captured = !demo.captured;
    if (demo.captured) navigator.vibrate?.(35);
    render();
  });
  document.querySelectorAll('[data-ability]').forEach(button => button.addEventListener('click', () => { demo.ability = demo.ability === button.dataset.ability ? null : button.dataset.ability; render(); }));
  document.querySelectorAll('[data-level]').forEach(button => button.addEventListener('click', () => { demo.level = Number(button.dataset.level); log(`Подсказка ${['0,5', '1', '2', '4', '8'][demo.level]} с выбрана`); render(); }));
  document.querySelector('#play-sound')?.addEventListener('click', sound);
  document.querySelector('#pause')?.addEventListener('click', () => { demo.paused = !demo.paused; log(demo.paused ? 'Пример поставлен на паузу' : 'Пример продолжен'); context?.[demo.paused ? 'suspend' : 'resume'](); render(); });
  document.querySelector('#open-buzzers')?.addEventListener('click', () => { demo.captured = true; demo.accepted = false; log('Полярные захватили буззер · пример'); render(); toast('Симуляция: Полярные нажали первыми.'); });
  document.querySelector('#next-hint')?.addEventListener('click', () => { demo.level = Math.min(demo.level + 1, 4); demo.captured = false; log('Уровень подсказки изменён'); render(); });
  document.querySelector('#correct')?.addEventListener('click', () => { if (!demo.captured) { toast('Сначала нажмите «Открыть буззеры», чтобы показать захват команды.'); return; } teams[0].points += [5, 4, 3, 2, 1][demo.level]; demo.captured = false; demo.accepted = true; log('Ответ принят, демонстрационный счёт обновлён'); render(); toast('Пример начисления баллов. Реальная игра не изменялась.'); });
  document.querySelector('#incorrect')?.addEventListener('click', () => { if (!demo.captured) { toast('В примере пока нет отвечающей команды.'); return; } demo.captured = false; log('Ответ отклонён · пример'); render(); toast('Показан пример отклонённого ответа.'); });
  document.querySelector('#next-question')?.addEventListener('click', () => { demo.question = demo.question >= 6 ? 1 : demo.question + 1; demo.level = 0; demo.captured = false; demo.accepted = false; log('Переход к следующему примеру задания'); render(); toast('Изменён номер примера. Полная база вопросов появится в игровой версии.'); });
  document.querySelectorAll('[data-nav]').forEach(button => button.addEventListener('click', () => { document.querySelectorAll('[data-nav]').forEach(b => b.classList.remove('active')); button.classList.add('active'); toast(`Раздел «${button.dataset.nav}»: здесь показан стиль навигации. Полный редактор — на этапе разработки.`); }));
  document.querySelector('#rehearsal')?.addEventListener('click', () => { demo.question = 3; demo.level = 0; demo.captured = false; demo.paused = false; demo.accepted = false; demo.log = []; teams.forEach((t, i) => { t.points = [24, 19, 16][i]; }); render(); toast('Локальные демонстрационные данные сброшены.'); });
}
addEventListener('message', event => {
  if (event.source !== parent || event.origin !== location.origin) return;
  if (event.data?.type === 'set-scene' && ['intro', 'round', 'winner'].includes(event.data.scene)) { scene = event.data.scene; render(); }
  if (event.data?.type === 'set-motion' && typeof event.data.reduced === 'boolean') { reduced = event.data.reduced; document.body.classList.toggle('reduced', reduced); }
});
addEventListener('resize', fit);
addEventListener('keydown', event => {
  if (surface !== 'host' || /INPUT|TEXTAREA|BUTTON|SELECT/.test(document.activeElement.tagName) || event.ctrlKey || event.metaKey || event.altKey || event.repeat) return;
  if (event.code === 'Space') { event.preventDefault(); sound(); }
  if (event.code === 'KeyP') { event.preventDefault(); document.querySelector('#pause')?.click(); }
});
addEventListener('pagehide', () => { timers.forEach(clearTimeout); timers.clear(); context?.close(); });
document.addEventListener('visibilitychange', () => { if (document.hidden) context?.suspend(); });
render();
