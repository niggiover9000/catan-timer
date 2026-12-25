// Spielbildschirm: Rosettenfenster mit Countdown, Reihenfolge der Spieler und die großen Knöpfe.
const PETALS = 24;            // Rundscheiben im Fenster; dazwischen sitzt je eine kleine Zwickelscheibe
const PANES = PETALS * 2;
const FINAL_MS = 10000;
const TONES = ['base', 'light', 'base', 'deep', 'light', 'brass'];

const svg = (inner, w = 24) => `<svg viewBox="0 0 24 24" width="${w}" height="${w}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  pause: svg('<path d="M8 5v14M16 5v14"/>'),
  resume: svg('<path d="M7 4.5v15l12-7.5z"/>'),
  undo: svg('<path d="M9 14 4 9l5-5"/><path d="M4 9h10a6 6 0 0 1 0 12h-3"/>'),
  time: svg('<path d="M12 5v14M5 12h14"/>'),
  edit: svg('<path d="M4 20h4L19 9l-4-4L4 16z"/><path d="m13 7 4 4"/>'),
  end: svg('<path d="M5 21V4M5 5h13l-3 4 3 4H5"/>'),
  next: svg('<path d="M4 12h15M13 6l6 6-6 6"/>'),
};
// Birett: der Hut der Kardinäle in der Farbe des Spielers.
const HAT = '<svg viewBox="0 0 32 28" aria-hidden="true"><path fill="currentColor" d="M5.6 26h20.8l2.6-14.6c-3.2.2-5.4-1.6-6.6-4-1.2 2.4-3.6 3.8-6.4 3.8S10.8 9.8 9.6 7.4c-1.2 2.4-3.4 4.2-6.6 4z"/><circle cx="16" cy="5" r="3.4" fill="currentColor"/><path d="M7 21.5h18" stroke="var(--hat-line)" stroke-width="1.6"/></svg>';

function roseSvg() {
  const at = (deg, r) => { const a = (deg - 90) * Math.PI / 180; return [r * Math.cos(a), r * Math.sin(a)].map((n) => n.toFixed(1)); };
  const step = 360 / PETALS;
  let foils = '', panes = '';
  for (let i = 0; i < PETALS; i++) {
    const deg = (i + 0.5) * step;
    const [x, y] = at(deg, 172);
    foils += `<circle cx="${x}" cy="${y}" r="25.5"/>`;
    const round = `<circle cx="${x}" cy="${y}" r="20"/>`;
    const gem = `<g transform="translate(${x} ${y}) rotate(${deg})"><path class="stage-lead" d="M0-20V20M-20 0H20"/><circle class="stage-gem" r="7.5"/></g>`;
    panes += `<g class="stage-off">${round}</g><g class="stage-pane tone-${TONES[i % TONES.length]}" style="--k:${i * 2}">${round}${gem}</g>`;
    const mid = deg + step / 2;
    const pts = [at(mid, 164), at(mid + 5.6, 147), at(mid - 5.6, 147)].map((p) => p.join(',')).join(' ');
    panes += `<polygon class="stage-off" points="${pts}"/><polygon class="stage-pane tone-${i % 2 ? 'light' : 'brass'}" style="--k:${i * 2 + 1}" points="${pts}"/>`;
  }
  return `<svg class="stage-rose" viewBox="-200 -200 400 400" aria-hidden="true"><g class="stage-frame"><circle r="174"/>${foils}</g><circle class="stage-face" r="140"/><g class="stage-ring">${panes}</g></svg>`;
}

export function init(app) {
  const { bus, settings, commands, game, h, formatMs } = app;
  const root = document.getElementById('stage-root');
  const calm = matchMedia('(prefers-reduced-motion: reduce)');

  settings.register({
    key: 'stage.table', label: 'Ausrichtung der Uhr', type: 'select', default: 'near', group: 'Anzeige',
    hint: 'Für Geräte, die flach in der Tischmitte liegen.',
    options: [{ value: 'near', label: 'Zu mir' }, { value: 'far', label: 'Zum Gegenüber' }, { value: 'both', label: 'Zu beiden Seiten' }],
  });

  // ---------- Aufbau ----------
  const flood = h('div', { class: 'stage-flood', 'aria-hidden': 'true' });
  (document.getElementById('fx') ?? document.getElementById('topbar')).after(flood); // liegt über der Lichtebene von fx

  const strip = h('ol', { class: 'stage-strip', 'aria-label': 'Reihenfolge der Kardinäle' });
  const name = h('h1', { class: 'stage-name' });
  const role = h('p', { class: 'stage-role' });
  const digits = [h('span', { class: 'stage-digits' }), h('span', { class: 'stage-digits stage-digits-far', 'aria-hidden': 'true' })];
  const note = h('span', { class: 'stage-note' });
  const clock = h('div', { class: 'stage-clock', html: roseSvg() });
  const center = h('div', { class: 'stage-center', role: 'timer', 'aria-label': 'Restzeit' }, digits[1], digits[0], note);
  clock.append(center);
  const live = h('p', { class: 'sr-only', 'aria-live': 'polite' });

  const tool = (id, label, icon, full) => {
    const text = h('span', {}, label);
    const ico = h('span', { class: 'stage-tool-icon', html: icon });
    const el = h('button', { class: 'stage-tool', type: 'button', 'aria-label': full, onclick: () => commands.run(id) }, ico, text);
    return { el, id, text, ico };
  };
  const tools = [
    tool('toggle', 'Pause', ICONS.pause),
    tool('undo', 'Rückgängig', ICONS.undo, 'Letzten Wechsel rückgängig machen'),
    tool('addTime', '30 Sek.', ICONS.time, '30 Sekunden mehr Zeit geben'),
    tool('edit', 'Bearbeiten', ICONS.edit, 'Spiel bearbeiten'),
    tool('end', 'Beenden', ICONS.end, 'Spiel beenden'),
  ];

  const nextLabel = h('span', { class: 'stage-next-label' });
  const nextName = h('span', { class: 'stage-next-name' });
  const nextIcon = h('span', { class: 'stage-next-icon' });
  const nextBtn = h('button', { class: 'stage-next', type: 'button', onclick: () => commands.run(game.state.phase === 'paused' ? 'resume' : 'next') },
    h('span', { class: 'stage-next-text' }, nextLabel, nextName), nextIcon);

  const stage = h('div', { class: 'stage' }, strip,
    h('div', { class: 'stage-head' }, name, role), clock,
    h('div', { class: 'stage-tools', role: 'group', 'aria-label': 'Spiel steuern' }, tools.map((t) => t.el)), nextBtn, live);
  root.append(stage);

  // ---------- Uhr ----------
  const panes = [...clock.querySelectorAll('.stage-pane')];
  const shown = new Array(PANES).fill(null);
  let clockText = null;

  function clockLabel(ms) {
    if (ms > 0 && ms <= FINAL_MS) return String(Math.ceil(ms / 1000)); // die letzten Sekunden riesig
    return formatMs(ms).replace(/^(\+?)0(\d:)/, '$1$2');
  }
  function paintClock() {
    const s = game.state;
    if (!game.isLive || !s.limitMs) return;
    const ms = s.remainingMs;
    const over = ms <= 0;
    const mode = over ? 'over' : ms <= FINAL_MS ? 'final' : 'normal';
    if (stage.dataset.mode !== mode) { stage.dataset.mode = mode; flood.dataset.mode = mode; }
    const text = clockLabel(ms);
    if (text !== clockText) {
      clockText = text;
      const units = [...text].reduce((n, c) => n + (c === ':' ? 0.26 : 0.5), 0);
      center.style.setProperty('--units', Math.max(units, 1).toFixed(2));
      for (const d of digits) d.textContent = text;
      if (mode === 'final' && s.phase === 'playing' && !calm.matches) {
        for (const d of digits) d.firstChild && d.animate([{ scale: 1.14 }, { scale: 1 }], { duration: 260, easing: 'ease-out' });
      }
    }
    // Normal: Scheiben erlöschen im Uhrzeigersinn. Überzeit: Sie füllen sich rot.
    const gone = (over ? Math.min(1, -ms / s.limitMs) : 1 - Math.min(1, ms / s.limitMs)) * PANES;
    for (let k = 0; k < PANES; k++) {
      const dark = Math.min(1, Math.max(0, gone - k));
      const lit = Math.round((over ? dark : 1 - dark) * 20) / 20;
      if (shown[k] !== lit) { shown[k] = lit; panes[k].style.opacity = lit; }
    }
  }

  // ---------- Texte und Spieler ----------
  // Zeichen pro Zeile: Lange Namen dürfen auf zwei Zeilen umbrechen.
  const fitLength = (text) => (text.length <= 14 ? Math.max(4, text.length)
    : Math.min(22, Math.max(Math.ceil(text.length * 0.6), ...text.split(/[\s-]+/).map((w) => w.length + 1))));
  const nextIndex = (s) => (s.current + 1) % s.players.length;
  let floodFor = null;
  let wave = null;
  const setFlood = (hex) => flood.style.setProperty('--flood', hex);
  function render() {
    const s = game.state;
    if (!game.isLive) return;
    const p = s.players[s.current], n = s.players[nextIndex(s)], nc = game.colorOf(n);
    const paused = s.phase === 'paused';
    stage.classList.toggle('is-paused', paused);
    flood.classList.toggle('is-paused', paused);
    name.textContent = p.name;
    name.style.setProperty('--len', fitLength(p.name));
    role.textContent = `Amtierender Kardinal, Runde ${s.round}`;

    const totals = s.ext?.score?.totals; // gehört dem Feature score und wird hier nur gelesen
    strip.replaceChildren(...s.players.map((q, i) => {
      const c = game.colorOf(q), now = i === s.current, vp = totals?.[i];
      return h('li', { class: now ? 'is-now' : null, 'aria-current': now ? 'true' : null, title: q.name, style: { '--c': c.hex, '--c-ink': c.ink } },
        h('span', { class: 'stage-hat', html: HAT }), h('span', { class: 'stage-strip-name' }, q.name),
        Number.isFinite(vp) && h('span', { class: 'stage-vp' }, String(vp), h('span', { class: 'sr-only' }, vp === 1 ? ' Siegpunkt' : ' Siegpunkte')));
    }));

    nextLabel.textContent = paused ? 'Fortsetzen' : 'Nächster Kardinal';
    nextName.textContent = paused ? `${p.name} ist am Zug` : n.name;
    nextIcon.innerHTML = paused ? ICONS.resume : ICONS.next;
    const bc = paused ? game.colorOf(p) : nc;
    nextBtn.style.setProperty('--next', bc.hex);
    nextBtn.style.setProperty('--next-ink', bc.ink);

    const [toggle] = tools;
    toggle.text.textContent = paused ? 'Fortsetzen' : 'Pause';
    toggle.ico.innerHTML = paused ? ICONS.resume : ICONS.pause;
    for (const t of tools) t.el.disabled = !commands.canRun(t.id);
    note.textContent = paused ? 'Pausiert' : s.remainingMs <= 0 ? 'Überzeit' : '';
    stage.toggleAttribute('data-note', !!note.textContent);
    // Wechselt der Spieler, übernimmt sweep() die neue Farbe; sonst (Farbe geändert, Spiel geladen) sofort setzen.
    if (!wave && (floodFor === null || floodFor === s.current)) { floodFor = s.current; setFlood(game.colorOf(p).hex); }
    paintClock();
  }

  // ---------- Übergang: Die Farbe des nächsten Spielers läuft aus dem Knopf über den ganzen Raum ----------
  function sweep(from) {
    if (!game.isLive) return;
    floodFor = game.state.current;
    const hex = game.colorOf(game.player).hex;
    if (wave) { const w = wave; wave = null; setFlood(w.hex); w.el.remove(); }
    const box = from?.getBoundingClientRect();
    if (calm.matches || !box?.width) { setFlood(hex); return; }
    const x = box.left + box.width / 2, y = box.top + box.height / 2;
    const r = Math.hypot(Math.max(x, innerWidth - x), Math.max(y, innerHeight - y));
    const el = h('div', { class: 'stage-wave', style: { left: `${x - r}px`, top: `${y - r}px`, width: `${2 * r}px`, height: `${2 * r}px`, background: hex } });
    flood.append(el);
    const mine = wave = { el, hex };
    const done = () => { if (wave !== mine) return; wave = null; setFlood(hex); el.remove(); };
    el.animate([{ transform: 'scale(.06)' }, { transform: 'scale(1)' }], { duration: 520, easing: 'cubic-bezier(.3, .1, .3, 1)', fill: 'forwards' }).finished.then(done, done);
    name.animate([{ opacity: 0, transform: 'translateY(28px)' }, { opacity: 1, transform: 'none' }], { duration: 380, delay: 90, easing: 'cubic-bezier(.2, .8, .3, 1)', fill: 'backwards' });
    clock.classList.add('is-relight');
    setTimeout(() => clock.classList.remove('is-relight'), 700);
  }

  // ---------- Ereignisse ----------
  const applyTable = () => { center.dataset.table = settings.get('stage.table'); };
  bus.on('setting', ({ key }) => { if (key === 'stage.table') applyTable(); });
  bus.on('state', render);
  bus.on('tick', paintClock);
  for (const e of ['commands:changed', 'score:changed', 'game:restore']) bus.on(e, render);
  bus.on('timeout', render);
  bus.on('game:start', () => scrollTo(0, 0));
  bus.on('turn:start', ({ player, round }) => {
    sweep(nextBtn);
    render();
    live.textContent = `${player.name} ist am Zug. Runde ${round}.`;
  });
  bus.on('game:undo', ({ player }) => {
    sweep(tools[1].el);
    render();
    live.textContent = `${player.name} ist wieder am Zug.`;
  });
  applyTable();
  render();

  // Die Sprachsteuerung soll auf dem Handy ohne Scrollen sichtbar sein. Die Bühne lässt ihr genau so viel Platz, wie sie braucht.
  bus.on('ready', () => {
    const voice = app.ui.slot('game-widgets')?.querySelector('.voice');
    if (!voice || !window.ResizeObserver) return;
    new ResizeObserver(() => {
      if (voice.offsetHeight) root.parentElement.style.setProperty('--voice-h', `${voice.offsetHeight + 12}px`);
    }).observe(voice);
  });
}
