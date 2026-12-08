const concepts = {
  chrome: {
    name: 'Полярный хром',
    description: 'Кинематографическая зимняя ночь. Скульптурные цифры, ледяной металл и направленный свет. Продолжение Liquid Chrome из квиза для Владоса, с более крупной и спокойной композицией.',
    features: ['Металлический знак 2027', 'Тактильный серебристый буззер', 'Плотный режиссёрский пульт'],
    colors: ['#08090b', '#171b20', '#dde5ee', '#f2f4f7', '#d9bc80'],
  },
  gala: {
    name: 'Золотой эфир',
    description: 'Музыкальная церемония в свете шампанского. Чёрный бархат, тонкие сценические арки и тёплое золото. Больше праздничного тепла и ощущения большого финала, без новогодних клише.',
    features: ['Сценический золотой портал', 'Буззер цвета шампанского', 'Финал в духе музыкальной премии'],
    colors: ['#100e0b', '#30251a', '#d9bc80', '#f6eedd', '#bf5c3c'],
  },
  signal: {
    name: 'Полярный сигнал',
    description: 'Светлая арктическая графика и красно-оранжевый импульс. Асимметричная типографика, ясный ритм, высокая контрастность. Самое смелое направление: энергия современной музыкальной трансляции.',
    features: ['Выразительный графический сигнал', 'Крупный красный буззер', 'Светлый пульт с эфирной графикой'],
    colors: ['#ebefee', '#162020', '#f04a2d', '#aebab7', '#ffffff'],
  },
};
const frame = document.querySelector('#preview');
const shell = document.querySelector('.frame-shell');
const query = new URLSearchParams(location.search);
let direction = Object.hasOwn(concepts, query.get('design')) ? query.get('design') : 'chrome';
let surface = ['tv', 'phone', 'host'].includes(query.get('surface')) ? query.get('surface') : 'tv';
let scene = ['intro', 'round', 'winner'].includes(query.get('scene')) ? query.get('scene') : 'intro';
const motionPreference = matchMedia('(prefers-reduced-motion: reduce)');
let systemReduced = motionPreference.matches;
let reduced = systemReduced;

function sendMotion() {
  frame.contentWindow?.postMessage({ type: 'set-motion', reduced }, location.origin);
}
function render(loadFrame = true) {
  const c = concepts[direction];
  document.body.dataset.direction = direction;
  document.querySelectorAll('.direction[data-direction]').forEach(button => {
    const active = button.dataset.direction === direction;
    button.classList.toggle('active', active);
    button.setAttribute('aria-selected', String(active));
    button.tabIndex = active ? 0 : -1;
  });
  document.querySelectorAll('[data-surface]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.surface === surface)));
  document.querySelectorAll('[data-scene]').forEach(button => button.setAttribute('aria-pressed', String(button.dataset.scene === scene)));
  document.querySelector('#design-preview').setAttribute('aria-labelledby', `tab-${direction}`);
  document.querySelector('#direction-title').textContent = c.name;
  document.querySelector('#direction-description').textContent = c.description;
  document.querySelector('#direction-features').replaceChildren(...c.features.flatMap((f, index) => index ? [document.createElement('br'), document.createTextNode(f)] : [document.createTextNode(f)]));
  document.querySelector('#palette').replaceChildren(...c.colors.map(color => {
    const swatch = document.createElement('span');
    swatch.style.background = color;
    swatch.title = color;
    return swatch;
  }));
  shell.classList.toggle('phone-mode', surface === 'phone');
  shell.classList.toggle('host-mode', surface === 'host');
  document.querySelector('.scene-tabs').hidden = surface !== 'tv';
  const instruction = document.querySelector('#surface-instruction');
  instruction.hidden = surface === 'tv';
  instruction.textContent = surface === 'phone' ? 'Нажмите буззер и попробуйте способности' : 'Кнопки управляют только локальным примером';
  const url = `./concepts/${direction}.html?surface=${surface}&scene=${scene}${reduced ? '&motion=reduced' : ''}`;
  if (loadFrame) frame.src = url;
  frame.title = `${c.name} — ${surface === 'tv' ? 'телевизионный экран' : surface === 'phone' ? 'контроллер команды' : 'пульт ведущего'}`;
  document.querySelector('#direct-link').href = url;
  history.replaceState(null, '', `?design=${direction}&surface=${surface}&scene=${scene}`);
}

document.querySelectorAll('.direction[data-direction]').forEach(button => {
  button.addEventListener('click', () => { direction = button.dataset.direction; render(); });
  button.addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    event.preventDefault();
    const keys = Object.keys(concepts);
    let index = keys.indexOf(direction);
    index = event.key === 'Home' ? 0 : event.key === 'End' ? keys.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + keys.length) % keys.length;
    direction = keys[index];
    render();
    document.querySelector(`.direction[data-direction=${direction}]`).focus();
  });
});
document.querySelectorAll('[data-surface]').forEach(button => button.addEventListener('click', () => { surface = button.dataset.surface; render(); }));
document.querySelectorAll('[data-scene]').forEach(button => button.addEventListener('click', () => {
  scene = button.dataset.scene;
  frame.contentWindow?.postMessage({ type: 'set-scene', scene }, location.origin);
  render(false);
}));
document.querySelector('#fullscreen').addEventListener('click', async () => {
  try {
    if (shell.requestFullscreen) await shell.requestFullscreen();
    else window.open(document.querySelector('#direct-link').href, '_blank', 'noopener');
  } catch { window.open(document.querySelector('#direct-link').href, '_blank', 'noopener'); }
});
const motionButton = document.querySelector('#motion');
function updateMotion() {
  motionButton.disabled = systemReduced;
  motionButton.setAttribute('aria-pressed', String(reduced));
  motionButton.querySelector('span:last-child').textContent = systemReduced ? 'Движение отключено системой' : reduced ? 'Включить движение' : 'Уменьшить движение';
  sendMotion();
}
motionButton.addEventListener('click', () => { reduced = !reduced; updateMotion(); render(false); });
motionPreference.addEventListener('change', event => { systemReduced = event.matches; if (systemReduced) reduced = true; updateMotion(); render(false); });
frame.addEventListener('load', () => {
  sendMotion();
  frame.contentWindow?.postMessage({ type: 'set-scene', scene }, location.origin);
});
render();
updateMotion();
