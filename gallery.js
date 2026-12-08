const concepts = {
  tangerine: {
    name: 'Мандариновая ночь',
    description: 'Тёплый бордовый фон, оранжевые стеклянные шары, еловые ветки и огоньки. Уютная новогодняя вечеринка с друзьями, знакомыми хитами и азартом большого баттла.',
    features: ['Стеклянные шары и тёплая гирлянда', 'Сочный мандариновый акцент', 'Уютная праздничная атмосфера'],
    colors: ['#401b24', '#f2703e', '#f8ead2', '#295449', '#e4b46a'],
  },
  disco: {
    name: 'Снежный диско',
    description: 'Светлый танцпол первого января. Зеркальный шар, красные ленты, изумрудные детали и весёлая крупная типографика. Настроение новогодней дискотеки, на которой все свои.',
    features: ['Серебристый зеркальный диско-шар', 'Светлый фон и праздничные ленты', 'Лёгкое, весёлое настроение'],
    colors: ['#f8f2e3', '#d84031', '#215c4a', '#c8d1cc', '#1d302b'],
  },
  evergreen: {
    name: 'Ёлки, это баттл!',
    description: 'Глубокий ёлочный зелёный, красные игрушки, яркие ленты и немного праздничного хулиганства. Самый шумный и непринуждённый вариант: поём как умеем, угадываем как боги.',
    features: ['Красные ёлочные игрушки', 'Ленты, конфетти и живые надписи', 'Зелёный, кремовый и мандариновый'],
    colors: ['#073f37', '#f4ebcb', '#f14531', '#f3b742', '#adc9b5'],
  },
};
const frame = document.querySelector('#preview');
const shell = document.querySelector('.frame-shell');
const query = new URLSearchParams(location.search);
let direction = Object.hasOwn(concepts, query.get('design')) ? query.get('design') : 'tangerine';
let surface = ['tv', 'phone'].includes(query.get('surface')) ? query.get('surface') : 'tv';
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
