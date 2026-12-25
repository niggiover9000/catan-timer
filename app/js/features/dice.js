// Würfel: 3D-Wurf, Eintragen echter Würfe, Räuber-Alarm und Wurf-Statistik.
// Gespeichert wird in game.ext('dice') als {rolls:[{a,b,sum,index,round,at}]}; die Auswertung liest das mit.
// Interne Daten (Stapel, laufende Animation) liegen getrennt in game.ext('diceMeta').

export const SUMS = [2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12];
/** Anzahl der Kombinationen (von 36), die eine Summe ergeben. */
export const ways = (sum) => 6 - Math.abs(7 - sum);

/** Faire Zufallszahl von 0 bis n-1 (n <= 256). Werte, die eine Zahl bevorzugen würden, werden verworfen. */
export function randomInt(n, bytes = (b) => crypto.getRandomValues(b)) {
  const limit = 256 - (256 % n);
  const buf = new Uint8Array(1);
  do bytes(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

/** Alle 36 Kombinationen, gemischt (Fisher-Yates). */
export function freshDeck(rnd = randomInt) {
  const deck = [];
  for (let a = 1; a <= 6; a++) for (let b = 1; b <= 6; b++) deck.push([a, b]);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = rnd(i + 1);
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  return deck;
}

/** Legt eine gelöschte Kombination an eine zufällige Stelle des Stapels zurück. */
export function returnCard(deck, card, rnd = randomInt) {
  // Der Stapel ist voll: Der gelöschte Wurf war die letzte Karte des vorherigen Stapels.
  if (deck.length >= 36) return [card];
  const at = rnd(deck.length + 1);
  return [...deck.slice(0, at), card, ...deck.slice(at)];
}

export function diceStats(rolls, playerCount = 0) {
  const n = rolls.length;
  const rows = SUMS.map((sum) => {
    let last = -1;
    let count = 0;
    rolls.forEach((r, i) => { if (r.sum === sum) { count++; last = i; } });
    return { sum, count, expected: (n * ways(sum)) / 36, gap: n - 1 - last, never: last < 0 };
  });
  const top = Math.max(0, ...rows.map((r) => r.count));
  const lucky = n ? rows.filter((r) => r.count === top) : [];
  // "Lange her" heißt: In so vielen Würfen wäre die Zahl im Schnitt mindestens 1,5-mal gekommen.
  const missing = rows.filter((r) => (r.gap * ways(r.sum)) / 36 >= 1.5)
    .sort((x, y) => y.gap * ways(y.sum) - x.gap * ways(x.sum)).slice(0, 3)
    .sort((x, y) => y.gap - x.gap);
  const perPlayer = Array.from({ length: playerCount }, (_, i) => {
    const own = rolls.filter((r) => r.index === i);
    return { index: i, rolls: own.length, sevens: own.filter((r) => r.sum === 7).length };
  });
  return { n, rows, lucky, top, missing, perPlayer };
}

/* ---------- 3D-Würfel ---------- */

const ROLL_MS = 1100;
const PIPS = { 1: [5], 2: [1, 9], 3: [1, 5, 9], 4: [1, 3, 7, 9], 5: [1, 3, 5, 7, 9], 6: [1, 3, 4, 6, 7, 9] };
// Drehung, die eine Zahl nach vorn bringt: [rotateX, rotateY]
const FRONT = { 1: [0, 0], 2: [-90, 0], 3: [0, -90], 4: [0, 90], 5: [90, 0], 6: [0, 180] };
const NORMAL = { 1: [0, 0, 1], 2: [0, -1, 0], 3: [1, 0, 0], 4: [-1, 0, 0], 5: [0, 1, 0], 6: [0, 0, -1] };
const LIGHT = [-0.36, -0.55, 0.754];

const rad = (d) => (d * Math.PI) / 180;
const rotX = ([x, y, z], d) => [x, y * Math.cos(rad(d)) - z * Math.sin(rad(d)), y * Math.sin(rad(d)) + z * Math.cos(rad(d))];
const rotY = ([x, y, z], d) => [x * Math.cos(rad(d)) + z * Math.sin(rad(d)), y, -x * Math.sin(rad(d)) + z * Math.cos(rad(d))];

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

export function init(app) {
  const { bus, game, ui, h, settings, commands } = app;

  const svg = (body) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
  const ICON = svg('<rect x="3" y="8.5" width="12.5" height="12.5" rx="3"/><path d="M8.5 5.6 11 3.7a3 3 0 0 1 3.9.3l5.4 5.6a3 3 0 0 1 .3 3.8l-1.7 2.4"/><path d="M6.8 12.3h.01M11.7 17.2h.01M9.25 14.75h.01M15.5 8h.01" stroke-width="2.4"/>');
  const ROBBER = svg('<circle cx="12" cy="6.2" r="3.4"/><path d="M8.6 10.2C6.7 12 6 14.3 6 17.5h12c0-3.2-.7-5.5-2.6-7.3M4.5 21h15M6 17.5 4.5 21M18 17.5 19.5 21"/>');

  settings.register({ key: 'dice.source', label: 'Womit würfelt ihr?', type: 'select', default: 'app', group: 'Würfel', options: [{ value: 'app', label: 'Würfel in der App' }, { value: 'real', label: 'Echte Würfel' }] });
  settings.register({ key: 'dice.balanced', label: 'Ausgeglichene Würfel', type: 'toggle', default: false, group: 'Würfel', hint: 'In je 36 Würfen kommt jede Kombination genau einmal vor.' });
  settings.register({ key: 'dice.robberAlert', label: 'Räuber-Alarm bei einer 7', type: 'toggle', default: true, group: 'Würfel', hint: 'Zeigt, wer wie viele Karten abgeben muss.' });

  const isReal = () => settings.get('dice.source') === 'real';
  const allRolls = () => (game.state.phase === 'setup' ? [] : game.ext('dice', { rolls: [] }).rolls);
  const meta = () => game.ext('diceMeta', { deck: [], drawn: [], pending: null });
  /** Würfe, deren Ergebnis schon zu sehen ist. */
  const shownRolls = () => {
    const rolls = allRolls();
    return rolls.length && meta().pending === rolls.at(-1).at ? rolls.slice(0, -1) : rolls;
  };
  const nameOf = (i) => game.state.players[i]?.name ?? '';

  let busy = false;         // Animation läuft
  let revealTimer = null;
  let lastRecordAt = -Infinity;
  let panel = null;         // {scene, refresh}, solange das Panel offen ist
  let robberSheet = null;
  let quickSheet = null;

  /* ---------- Würfel zeichnen ---------- */

  const face = (v, cls = '') => h('span', { class: `dice-face ${cls}` }, PIPS[v].map((p) => h('i', { class: `dice-pip dice-pip-${p}` })));

  function createDie(kind) {
    const faces = {};
    for (const v of [1, 2, 3, 4, 5, 6]) faces[v] = face(v, `dice-side dice-side-${v}`);
    const cube = h('div', { class: 'dice-cube' }, [1, 2, 3, 4, 5, 6].map((v) => h('span', { class: `dice-core dice-side-${v}` })), Object.values(faces));
    const mover = h('div', { class: 'dice-mover' }, h('div', { class: 'dice-tilt' }, cube));
    const shadow = h('div', { class: 'dice-shadow' });
    const el = h('div', { class: `dice-die dice-${kind}` }, shadow, mover);
    const side = kind === 'red' ? 1 : -1;
    const lean = side * 16;

    /** Setzt die Endlage und das Licht passend zur Endlage. */
    function set(v, z = side * -5) {
      const [x, y] = FRONT[v];
      cube.style.transform = `rotateZ(${z}deg) rotateX(${x}deg) rotateY(${y}deg)`;
      for (const k of Object.keys(faces)) {
        const nrm = rotX(rotY(rotX(rotY(NORMAL[k], y), x), lean), -24);
        const light = Math.max(0, nrm[0] * LIGHT[0] + nrm[1] * LIGHT[1] + nrm[2] * LIGHT[2]);
        faces[k].style.setProperty('--dice-shade', (0.7 * Math.max(0, 0.68 - light)).toFixed(2));
      }
      return [x, y, z];
    }

    function roll(v) {
      const z0 = (randomInt(21) - 10);
      const [x, y, z] = set(v, z0);
      if (reducedMotion()) { el.animate([{ opacity: 0.2 }, { opacity: 1 }], { duration: 200 }); return; }
      const delay = side === 1 ? 0 : 60;
      const opt = { duration: ROLL_MS - 80 - delay, delay, fill: 'backwards' };
      const spin = () => (randomInt(2) ? 1 : -1) * (540 + randomInt(4) * 90);
      cube.animate([
        { transform: `rotateZ(${z + side * 200}deg) rotateX(${x + spin()}deg) rotateY(${y + spin()}deg)`, easing: 'cubic-bezier(.25,.45,.45,1)' },
        { transform: `rotateZ(${z}deg) rotateX(${x}deg) rotateY(${y}deg)`, offset: 0.94 },
        { transform: `rotateZ(${z}deg) rotateX(${x}deg) rotateY(${y}deg)` },
      ], opt);
      const d = -side;
      const path = [[0, d * 170, -190, 1.25], [0.34, d * 62, 8, 1], [0.53, d * 26, -72, 1.1], [0.71, d * 6, 4, 1], [0.83, d * 2, -16, 1.03], [0.94, 0, 0, 1], [1, 0, 0, 1]];
      const ease = (i) => (i % 2 ? 'cubic-bezier(.2,.6,.4,1)' : 'cubic-bezier(.6,0,.85,.5)');
      mover.animate(path.map(([offset, px, py, s], i) => ({ offset, easing: ease(i), transform: `translate(${px}%, ${py}%) scale(${s})` })), opt);
      shadow.animate(path.map(([offset, px, py], i) => {
        const up = Math.max(0, -py) / 190;
        return { offset, easing: ease(i), opacity: 1 - up * 0.8, transform: `translate(${px}%, 0) scale(${1 + up * 0.7})` };
      }), opt);
    }
    set(kind === 'red' ? 4 : 3);
    return { el, set, roll };
  }

  function createScene() {
    const red = createDie('red');
    const yellow = createDie('yellow');
    const sum = h('output', { class: 'dice-sum' });
    const sumWrap = h('div', { class: 'dice-sum-wrap', 'aria-hidden': 'true' }, sum);
    const el = h('div', { class: 'dice-scene' }, h('div', { class: 'dice-pair', 'aria-hidden': 'true' }, red.el, yellow.el), sumWrap);
    return {
      el,
      roll(r) { el.classList.remove('dice-numeric'); sum.classList.remove('dice-pop'); sum.textContent = ''; red.roll(r.a); yellow.roll(r.b); },
      show(r, pop) {
        const numeric = !!r && r.a == null;
        el.classList.toggle('dice-numeric', numeric);
        if (r && !numeric && !pop) { red.set(r.a); yellow.set(r.b); }
        sum.textContent = r ? r.sum : '';
        sum.classList.toggle('dice-seven', r?.sum === 7);
        sum.classList.toggle('dice-pop', !!pop);
      },
    };
  }

  /* ---------- Großer Wurf über dem Spiel ---------- */

  let overlay = null;
  let overlayTimer = null;
  function openOverlay() {
    if (!overlay) {
      const scene = createScene();
      const who = h('p', { class: 'dice-overlay-who' });
      const el = h('div', { class: 'dice-overlay', 'aria-hidden': 'true' }, h('div', { class: 'dice-overlay-inner' }, who, scene.el));
      if ('popover' in el) el.popover = 'manual';
      document.body.append(el);
      overlay = { el, scene, who };
    }
    clearTimeout(overlayTimer);
    overlay.el.hidePopover?.();
    overlay.el.classList.add('dice-open');
    overlay.el.showPopover?.();
    return overlay;
  }
  function closeOverlay() {
    clearTimeout(overlayTimer);
    if (!overlay) return;
    overlay.el.hidePopover?.();
    overlay.el.classList.remove('dice-open');
  }

  /* ---------- Würfeln, Eintragen, Löschen ---------- */

  function nextCombination() {
    if (!settings.get('dice.balanced')) return { a: 1 + randomInt(6), b: 1 + randomInt(6), drawn: false };
    const m = meta();
    if (!m.deck.length) m.deck = freshDeck();
    const [a, b] = m.deck.pop();
    return { a, b, drawn: true };
  }

  function push(a, b, sum) {
    const rolls = allRolls();
    const at = Math.max(Date.now(), (rolls.at(-1)?.at ?? 0) + 1); // eindeutig, auch bei gleicher Uhrzeit
    const r = { a, b, sum, index: game.state.current, round: game.state.round, at };
    rolls.push(r);
    return r;
  }

  function roll() {
    if (busy || !game.isLive) return;
    if (isReal()) { openQuick(); return; }
    busy = true;
    closeRobber();
    const c = nextCombination();
    const r = push(c.a, c.b, c.a + c.b);
    const m = meta();
    if (c.drawn) m.drawn.push(r.at);
    m.pending = r.at;
    game.commit(); // Ergebnis steht fest und ist gespeichert, bevor sich etwas dreht

    let scene = panel?.scene;
    if (!scene) {
      const o = openOverlay();
      o.who.textContent = `${nameOf(r.index)} würfelt`;
      scene = o.scene;
    }
    bus.emit('sound', { name: 'dice' });
    scene.roll(r);
    revealTimer = setTimeout(() => {
      scene.show(r, true);
      reveal(r);
      if (scene === overlay?.scene) overlayTimer = setTimeout(closeOverlay, r.sum === 7 ? 700 : 1500);
    }, reducedMotion() ? 220 : ROLL_MS);
  }

  function reveal(r) {
    busy = false;
    meta().pending = null;
    game.commit();
    announce(r);
  }

  function announce(r) {
    live.textContent = `${nameOf(r.index)}: ${r.sum} gewürfelt.`;
    bus.emit('dice:rolled', { a: r.a, b: r.b, sum: r.sum, index: r.index });
    const sameTurn = shownRolls().filter((x) => x.index === r.index && x.round === r.round).length;
    if (sameTurn > 1) ui.toast(`Das war Wurf ${sameTurn} in diesem Zug. Einen falschen Wurf kannst du unter „Würfel“ löschen.`, { ms: 4200 });
    if (r.sum === 7) {
      bus.emit('effect', { name: 'robber' });
      bus.emit('sound', { name: 'robber' });
      if (settings.get('dice.robberAlert')) openRobber(r);
      else ui.toast('Räuber! Wer mehr als 7 Karten hat, gibt die Hälfte ab (abgerundet).', { icon: ROBBER, ms: 5000 });
    }
  }

  /** Trägt einen Wurf mit echten Würfeln ein. Ein zweiter Tipp direkt danach zählt als Versehen. */
  function record(sum) {
    if (busy || !game.isLive || performance.now() - lastRecordAt < 700) return false;
    lastRecordAt = performance.now();
    closeRobber();
    const r = push(null, null, sum);
    game.commit();
    bus.emit('sound', { name: 'tap' });
    panel?.scene.show(r, true);
    announce(r);
    return true;
  }

  function undoRoll() {
    if (busy || !game.isLive) return;
    const r = allRolls().pop();
    if (!r) return;
    const m = meta();
    const i = m.drawn.indexOf(r.at);
    if (i >= 0) { m.drawn.splice(i, 1); m.deck = returnCard(m.deck, [r.a, r.b]); }
    lastRecordAt = -Infinity;
    closeRobber();
    game.commit();
    panel?.scene.show(allRolls().at(-1));
    live.textContent = `Wurf ${r.sum} gelöscht.`;
    ui.toast(`Der Wurf „${r.sum}“ von ${nameOf(r.index)} ist gelöscht.`);
  }

  /** Bricht eine laufende Animation ab (Spiel beendet, neu gestartet oder zurückgesetzt). */
  function cancelRoll() {
    clearTimeout(revealTimer);
    busy = false;
    closeOverlay(); closeRobber(); quickSheet?.close();
  }

  /* ---------- Räuber-Alarm ---------- */

  function closeRobber() { robberSheet?.close(); }
  function openRobber(r) {
    closeRobber();
    quickSheet?.close();
    const note = h('p', { class: 'dice-note', role: 'status' });
    const more = (sec) => h('button', { class: 'btn', type: 'button', onclick: () => { if (game.addTime(sec * 1000)) note.textContent = `${sec} Sekunden sind dazugekommen.`; } }, `+${sec} Sekunden`);
    const pause = h('button', { class: 'btn', type: 'button', onclick: () => game.toggle() });
    const paintPause = () => { pause.textContent = game.state.phase === 'paused' ? 'Timer fortsetzen' : 'Timer anhalten'; };
    paintPause();
    const off = bus.on('state', paintPause);
    const body = h('div', { class: 'dice-robber' },
      h('div', { class: 'dice-robber-head' }, h('span', { class: 'dice-robber-icon', html: ROBBER }), h('span', { class: 'dice-robber-seven' }, '7')),
      h('p', { class: 'dice-robber-rule' }, 'Wer mehr als 7 Karten auf der Hand hat, gibt die Hälfte ab.'),
      h('p', { class: 'dice-robber-sub' }, `Danach versetzt ${nameOf(r.index)} den Räuber und zieht eine Karte von einem Nachbarn des Feldes.`),
      h('table', { class: 'dice-hand' },
        h('caption', {}, 'So viele Karten gibst du ab (abgerundet)'),
        h('tbody', {},
          h('tr', {}, h('th', { scope: 'row' }, 'Du hast'), ['8–9', '10–11', '12–13', '14–15', '16–17'].map((t) => h('td', {}, t))),
          h('tr', {}, h('th', { scope: 'row' }, 'Du gibst ab'), [4, 5, 6, 7, 8].map((t) => h('td', {}, h('strong', {}, t)))))),
      h('div', { class: 'dice-actions' }, more(30), more(60), pause), note,
      h('div', { class: 'dice-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: undoRoll }, 'Wurf löschen'),
        h('button', { class: 'btn btn-primary', type: 'button', onclick: closeRobber }, 'Erledigt')));
    const sheet = ui.sheet({ title: 'Der Räuber kommt!', body, className: 'dice-robber-sheet', onClose: () => { off(); if (robberSheet === sheet) robberSheet = null; } });
    robberSheet = sheet;
  }

  /* ---------- Schnelles Eintragen ---------- */

  const grid = (after) => h('div', { class: 'dice-grid', role: 'group', 'aria-label': 'Gewürfelte Summe eintragen' },
    SUMS.map((s) => h('button', { class: `dice-key${s === 7 ? ' dice-key-seven' : ''}`, type: 'button', 'aria-label': s === 7 ? '7, der Räuber' : `${s}`, onclick: () => { if (record(s)) after?.(); } },
      s, s === 7 && h('span', { class: 'dice-key-icon', html: ROBBER }))));

  function openQuick() {
    if (quickSheet || panel) return;
    const sheet = ui.sheet({
      title: 'Wurf eintragen', className: 'dice-quick',
      body: h('div', { class: 'dice-panel' }, h('p', { class: 'dice-lead' }, `Was hat ${nameOf(game.state.current)} gewürfelt?`), grid(() => quickSheet?.close())),
      onClose: () => { if (quickSheet === sheet) quickSheet = null; },
    });
    quickSheet = sheet;
  }

  /* ---------- Statistik ---------- */

  const num = (x) => x.toLocaleString('de-DE', { maximumFractionDigits: 1 });
  const times = (n) => `${n}-mal`;
  const throws = (n) => (n === 1 ? '1 Wurf' : `${n} Würfe`);

  function statsView(rolls) {
    if (!rolls.length) return h('p', { class: 'dice-empty' }, 'Noch ist kein Wurf gefallen. Nach dem ersten Wurf erscheint hier die Statistik.');
    const st = diceStats(rolls, game.state.players.length);
    const max = Math.max(1, ...st.rows.map((r) => Math.max(r.count, r.expected)));
    const chart = h('div', { class: 'dice-chart', 'aria-hidden': 'true' }, st.rows.map((r) => h('div', { class: 'dice-col' },
      h('div', { class: 'dice-plot' },
        h('span', { class: 'dice-bar', style: { height: `${(r.count / max) * 100}%` } }),
        h('span', { class: 'dice-expect', style: { bottom: `${(r.expected / max) * 100}%` } })),
      h('b', {}, r.sum), h('span', { class: 'dice-count' }, `${r.count}×`))));
    const table = h('table', { class: 'dice-sr' }, h('caption', {}, 'Häufigkeit der Summen'),
      h('thead', {}, h('tr', {}, ['Summe', 'Gewürfelt', 'Im Schnitt zu erwarten'].map((t) => h('th', { scope: 'col' }, t)))),
      h('tbody', {}, st.rows.map((r) => h('tr', {}, h('th', { scope: 'row' }, r.sum), h('td', {}, r.count), h('td', {}, num(r.expected))))));

    const luckyOk = st.n >= 6 && st.lucky.length <= 3;
    const balanced = !isReal() && settings.get('dice.balanced');
    return h('div', { class: 'dice-stats' },
      h('figure', { class: 'dice-figure' },
        h('figcaption', {}, h('h3', {}, `Verteilung nach ${st.n === 1 ? '1 Wurf' : `${st.n} Würfen`}`),
          h('div', { class: 'dice-legend', 'aria-hidden': 'true' },
            h('span', {}, h('i', { class: 'dice-legend-bar' }), 'So oft gewürfelt'),
            h('span', {}, h('i', { class: 'dice-legend-line' }), 'Im Schnitt zu erwarten'))),
        chart, table),
      h('div', { class: 'dice-facts' },
        h('section', { class: 'dice-fact' }, h('h3', {}, 'Glückszahl'),
          luckyOk ? [h('p', { class: 'dice-fact-big' }, st.lucky.map((r) => r.sum).join(' und ').replace(/ und (?=.* und )/, ', ')), h('p', {}, `${st.lucky.length > 1 ? 'Je ' : ''}${times(st.top)} gewürfelt, so oft wie keine andere Zahl.`)]
            : h('p', {}, st.n < 6 ? 'Die Glückszahl steht nach 6 Würfen fest.' : 'Im Moment liegen viele Zahlen gleichauf.')),
        h('section', { class: 'dice-fact' }, h('h3', {}, 'Lange nicht gefallen'),
          st.missing.length
            ? h('ul', { class: 'dice-missing' }, st.missing.map((r) => h('li', {}, h('b', {}, r.sum), h('span', {}, r.never ? `in ${st.n} Würfen noch nie` : `zuletzt vor ${r.gap} Würfen`))))
            : h('p', {}, 'Bisher fehlt keine Zahl auffällig lange.'))),
      h('p', { class: 'dice-note' }, balanced
        ? 'Bei ausgeglichenen Würfeln hängt der nächste Wurf davon ab, welche Kombinationen noch im Stapel liegen.'
        : 'Würfel haben kein Gedächtnis: Eine lange Pause macht eine Zahl beim nächsten Wurf nicht wahrscheinlicher.'),
      h('section', {}, h('h3', {}, 'Siebener pro Kardinal'),
        h('ul', { class: 'dice-sevens' }, st.perPlayer.map((p) => h('li', {},
          h('i', { class: 'dice-swatch', style: { background: game.colorOf(game.state.players[p.index]).hex } }),
          h('span', { class: 'dice-sevens-name' }, nameOf(p.index)),
          h('span', { class: 'dice-sevens-of' }, throws(p.rolls)),
          h('b', {}, `${p.sevens}×`))))));
  }

  /* ---------- Panel ---------- */

  let panelOff = [];
  function renderPanel() {
    const scene = createScene();
    const status = h('p', { class: 'dice-status', role: 'status' });
    const play = h('div', { class: 'dice-play' });
    const history = h('div', { class: 'dice-history' });
    const stats = h('div', {});
    const rollBtn = h('button', { class: 'btn btn-primary dice-roll-btn', type: 'button', onclick: () => commands.run('dice.roll') }, 'Würfeln');
    const undoBtn = h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => commands.run('dice.undo') }, 'Wurf löschen');
    const modeHelp = h('small', {});
    const balanced = h('input', { type: 'checkbox', id: 'dice-balanced', class: 'switch', role: 'switch', onchange: (e) => settings.set('dice.balanced', e.target.checked) });
    const balancedRow = h('div', { class: 'setting-row' }, h('label', { for: 'dice-balanced' }, 'Ausgeglichene Würfel', modeHelp), balanced);
    const radio = (value, label) => h('label', { class: 'dice-seg' },
      h('input', { type: 'radio', name: 'dice-source', value, onchange: () => settings.set('dice.source', value) }), h('span', {}, label));
    const seg = h('div', { class: 'dice-segs', role: 'radiogroup', 'aria-label': 'Womit würfelt ihr?' }, radio('app', 'Würfel in der App'), radio('real', 'Echte Würfel'));

    let mode = null;
    function refresh() {
      if (!game.isLive) return;
      const real = isReal();
      if (mode !== real) {
        mode = real;
        play.replaceChildren(real ? h('div', { class: 'dice-panel' }, h('p', { class: 'dice-lead' }, 'Tippe auf die Summe, die gefallen ist.'), grid()) : rollBtn);
        for (const i of seg.querySelectorAll('input')) i.checked = (i.value === 'real') === real;
        balancedRow.hidden = real;
      }
      const rolls = shownRolls();
      const last = rolls.at(-1);
      rollBtn.disabled = busy;
      undoBtn.disabled = busy || !last;
      status.textContent = busy ? 'Die Würfel rollen …' : last ? `${nameOf(last.index)} hat ${last.sum} gewürfelt.` : real ? 'Noch ist kein Wurf eingetragen.' : 'Die Würfel sind geweiht und bereit.';
      balanced.checked = !!settings.get('dice.balanced');
      const left = meta().deck.length;
      modeHelp.textContent = 'Es gibt 36 mögliche Kombinationen aus zwei Würfeln. Hier liegen sie wie Karten in einem gemischten Stapel, und jede kommt genau einmal dran. Danach wird neu gemischt.'
        + (balanced.checked && left ? ` Noch im Stapel: ${left}.` : '');
      if (busy) return; // Statistik erst nach dem Ausrollen, damit nichts verraten wird
      history.replaceChildren(...(rolls.length > 1 ? [h('span', { class: 'dice-history-label' }, 'Letzte Würfe'),
        h('ol', {}, rolls.slice(-5).reverse().map((r) => h('li', { 'aria-label': `${nameOf(r.index)}: ${r.sum}`, style: { '--dice-who': game.colorOf(game.state.players[r.index]).hex } }, r.sum)))] : []));
      stats.replaceChildren(statsView(rolls));
    }

    if (!busy) scene.show(shownRolls().at(-1));
    panel = { scene, refresh };
    panelOff = [bus.on('state', refresh), bus.on('setting', (e) => { if (e.key.startsWith('dice.')) refresh(); })];
    refresh();
    return h('div', { class: 'dice-panel' }, seg, h('div', { class: 'dice-tray' }, scene.el, status), play, h('div', { class: 'dice-under' }, history, undoBtn), stats, balancedRow);
  }

  ui.registerPanel({
    id: 'dice', title: 'Würfel', icon: ICON, order: 20, render: renderPanel,
    onClose: () => { panelOff.forEach((off) => off()); panelOff = []; panel = null; },
  });

  /* ---------- Kleine Anzeige neben dem Timer ---------- */

  const live = h('span', { class: 'dice-sr', role: 'status' });
  const wFaces = h('span', { class: 'dice-w-faces', 'aria-hidden': 'true' });
  const wSum = h('strong', { class: 'dice-w-sum' });
  const wWho = h('span', { class: 'dice-w-who' });
  const wBtnText = h('span', {});
  const wBtn = h('button', { class: 'btn dice-w-btn', type: 'button', onclick: () => commands.run('dice.roll') }, wBtnText);
  const wInfo = h('button', { class: 'dice-w-info', type: 'button', onclick: () => ui.openPanel('dice') }, wFaces, wSum, wWho);
  const widget = h('section', { class: 'dice-widget', 'aria-label': 'Würfel' }, wInfo, wBtn, live);
  ui.slot('game-widgets')?.append(widget);

  function paintWidget() {
    if (!game.isLive) return;
    const last = shownRolls().at(-1);
    const mine = !!last && last.index === game.state.current && last.round === game.state.round;
    widget.classList.toggle('dice-w-done', mine);
    wFaces.replaceChildren(...(last && last.a != null ? [face(last.a, 'dice-mini dice-red'), face(last.b, 'dice-mini dice-yellow')] : last ? [] : [face(4, 'dice-mini dice-red'), face(3, 'dice-mini dice-yellow')]));
    wFaces.classList.toggle('dice-w-idle', !last);
    wSum.textContent = last ? last.sum : '';
    wWho.textContent = last ? (mine ? 'Dieser Zug' : nameOf(last.index)) : 'Noch kein Wurf';
    wInfo.setAttribute('aria-label', last ? `Letzter Wurf: ${last.sum} von ${nameOf(last.index)}. Würfel und Statistik öffnen` : 'Würfel und Statistik öffnen');
    wBtnText.textContent = isReal() ? 'Wurf eintragen' : 'Würfeln';
    wBtn.disabled = busy;
  }
  bus.on('state', paintWidget);
  settings.on('dice.source', paintWidget);

  /* ---------- Befehle und Spielereignisse ---------- */

  commands.register({ id: 'dice.roll', label: 'Würfeln', phrases: ['würfeln', 'würfel'], keys: ['w'], enabled: () => game.isLive && !busy, run: roll });
  commands.register({ id: 'dice.undo', label: 'Letzten Wurf löschen', phrases: ['wurf löschen'], enabled: () => game.isLive && !busy && allRolls().length > 0, run: undoRoll });

  bus.on('turn:start', () => { closeRobber(); quickSheet?.close(); });
  bus.on('game:start', cancelRoll);
  bus.on('game:reset', cancelRoll);
  bus.on('game:end', () => {
    cancelRoll();
    if (meta().pending != null) { meta().pending = null; game.commit(); }
  });
  // Wurde die Seite mitten im Wurf neu geladen, wird das gespeicherte Ergebnis jetzt gezeigt.
  bus.on('game:restore', () => {
    if (!game.isLive || meta().pending == null) return;
    const r = allRolls().at(-1);
    if (r) setTimeout(() => { if (game.isLive && meta().pending === r.at) reveal(r); }, 300);
  });
}
