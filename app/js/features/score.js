// Siegpunkte: Punktestand auf der Spielfläche, Eingabe im Dock, Siegprüfung.
//
// Gespeichert unter game.ext('score'):
// {
//   players: [{ settlements, cities, vpCards, special, knights }],  je Spieler-Index
//   road: Index | null,       Besitzer der Längsten Straße
//   army: Index | null,       Besitzer der Größten Rittermacht
//   armyPrev: Index | null,   vorheriger Besitzer, nötig für Korrekturen bei Gleichstand
//   secret: boolean,          Siegpunktkarten bleiben bis zum Aufdecken verdeckt
//   totals: [Punkte],         je Spieler-Index
//   history: [{ round, totals }],  Stand am Ende jeder Runde; round 0 ist der Aufbau
//   asked: [boolean],         Siegfrage wurde für diesen Spieler schon beantwortet
//   undo: [{ players, road, army, armyPrev }]  ältere Stände, der letzte zuerst zurück
// }

export const LIMITS = { settlements: 5, cities: 4, vpCards: 5, special: 20, minRoad: 5, minArmy: 3 };
const UNDO_MAX = 30;
const clone = (x) => JSON.parse(JSON.stringify(x));
const sum = (list, key) => list.reduce((n, p) => n + p[key], 0);
const knightCards = (d) => (d.players.length > 4 ? 20 : 14);

/* ---------- Regeln ohne DOM ---------- */

export function createScore(count) {
  const d = {
    players: Array.from({ length: count }, () => ({ settlements: 2, cities: 0, vpCards: 0, special: 0, knights: 0 })),
    road: null, army: null, armyPrev: null, secret: true,
    totals: [], history: [], asked: Array(count).fill(false), undo: [],
  };
  d.totals = totalsOf(d);
  d.history.push({ round: 0, totals: [...d.totals] });
  return d;
}

export function totalsOf(d) {
  return d.players.map((p, i) => p.settlements + 2 * p.cities + p.vpCards + p.special
    + (d.road === i ? 2 : 0) + (d.army === i ? 2 : 0));
}

/** Grund, warum eine Änderung nicht geht, oder '' wenn sie erlaubt ist. step ist 1 oder -1. */
export function blocked(d, i, what, step = 1) {
  const p = d.players[i];
  if (!p) return 'Diesen Spieler gibt es nicht.';
  const up = step > 0;
  const total = totalsOf(d)[i];
  switch (what) {
    case 'settlements':
      if (up) return p.settlements >= LIMITS.settlements ? 'Alle 5 Siedlungen stehen schon. Baue zuerst eine Stadt.' : '';
      return !p.settlements || p.settlements + p.cities <= 2 ? 'Zwei Gebäude hat jeder von Anfang an.' : '';
    case 'cities':
      if (up && p.cities >= LIMITS.cities) return 'Alle 4 Städte stehen schon.';
      if (up) return p.settlements ? '' : 'Für eine Stadt braucht es zuerst eine Siedlung.';
      if (!p.cities) return 'Hier steht noch keine Stadt.';
      return p.settlements >= LIMITS.settlements ? 'Nimm zuerst eine Siedlung weg. Mehr als 5 sind nicht möglich.' : '';
    case 'vpCards':
      if (up) return sum(d.players, 'vpCards') >= LIMITS.vpCards ? 'Es gibt nur 5 Siegpunktkarten im Spiel.' : '';
      return p.vpCards ? '' : 'Hier liegt keine Siegpunktkarte.';
    case 'knights':
      if (up) return sum(d.players, 'knights') >= knightCards(d) ? `Es gibt nur ${knightCards(d)} Ritterkarten im Spiel.` : '';
      return p.knights ? '' : 'Hier liegt kein Ritter.';
    case 'special':
      if (up) return p.special >= LIMITS.special ? 'Mehr Sonderpunkte sind nicht möglich.' : '';
      return total <= 0 || p.special <= -LIMITS.special ? 'Weniger als 0 Punkte sind nicht möglich.' : '';
    case 'road':
      return d.road === i ? 'Die Längste Straße liegt schon hier.' : '';
    default: return 'Unbekannte Änderung.';
  }
}

// Ein Ritter wird nie zurückgegeben. Ein Minus ist deshalb immer eine Korrektur.
function settleArmy(d) {
  const k = d.players.map((p) => p.knights);
  const best = Math.max(...k);
  const give = (to) => { if (to !== d.army) { d.armyPrev = d.army; d.army = to; } };
  if (best < LIMITS.minArmy) { d.army = null; d.armyPrev = null; return; }
  if (d.army != null && k[d.army] === best) {
    // Nach einer Korrektur: Wer den Vorbesitzer nur einholt, hätte die Karte nie bekommen.
    if (d.armyPrev != null && d.armyPrev !== d.army && k[d.armyPrev] === best) { d.army = d.armyPrev; d.armyPrev = null; }
    return;
  }
  const top = k.flatMap((n, i) => (n === best ? [i] : []));
  give(top.length === 1 ? top[0] : top.includes(d.armyPrev) ? d.armyPrev : null);
}

const snapshot = (d) => clone({ players: d.players, road: d.road, army: d.army, armyPrev: d.armyPrev });
function remember(d) { d.undo.push(snapshot(d)); if (d.undo.length > UNDO_MAX) d.undo.shift(); }

/** Ändert den Stand. Gibt '' zurück oder den Grund, warum es nicht geht. */
export function applyChange(d, i, what, step = 1) {
  const why = blocked(d, i, what, step);
  if (why) return why;
  remember(d);
  const p = d.players[i];
  if (what === 'road') d.road = i;
  else {
    p[what] += step;
    if (what === 'cities') p.settlements -= step;
    if (what === 'knights') settleArmy(d);
  }
  d.totals = totalsOf(d);
  return '';
}
export function clearRoad(d) {
  if (d.road == null) return false;
  remember(d); d.road = null; d.totals = totalsOf(d); return true;
}
export function undoChange(d) {
  const last = d.undo.pop();
  if (!last) return false;
  Object.assign(d, last); d.totals = totalsOf(d); return true;
}

/* ---------- Symbole ---------- */

const svg = (body) => `<svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${body}</svg>`;
const ICON = {
  panel: svg('<path d="M7 4h10v5a5 5 0 0 1-10 0zM7 6H4c0 3 1 5 3.5 5M17 6h3c0 3-1 5-3.500 5M12 14v4M8 20h8"/>'),
  settlements: svg('<path d="M5 20v-9l7-6 7 6v9zM10 20v-5h4v5"/>'),
  cities: svg('<path d="M3 20v-8h8V8l5-5 5 5v12zM15 20v-4h3v4M6 16h2"/>'),
  knights: svg('<path d="M12 3l7 3v5c0 5-3 8-7 10-4-2-7-5-7-10V6zM12 8v7M9 11h6"/>'),
  vpCards: svg('<rect x="5" y="3" width="14" height="18" rx="2"/><path d="M12 8l1.200 2.600 2.800.3-2.100 1.900.6 2.800-2.500-1.400-2.500 1.400.6-2.800L8 10.900l2.800-.3z"/>'),
  special: svg('<path d="M12 4v9M7.500 8.500h9M7.500 19h9"/>'),
  road: svg('<path d="M8 3L4 21M16 3l4 18M12 4v3M12 11v3M12 18v2"/>'),
  crown: svg('<path d="M4 18l-1-10 5 4 4-7 4 7 5-4-1 10z"/>'),
  undo: svg('<path d="M9 7L4 12l5 5M4 12h10a5 5 0 0 1 5 5v1"/>'),
};

const ROWS = [
  { what: 'settlements', label: 'Siedlung', one: 'eine Siedlung', info: (p) => `${p.settlements} von 5, je 1 Punkt` },
  { what: 'cities', label: 'Stadt', one: 'eine Stadt', info: (p) => `${p.cities} von 4, je 2 Punkte` },
  { what: 'knights', label: 'Ritter', one: 'einen Ritter', info: () => 'Zählt für die Rittermacht' },
  { what: 'vpCards', label: 'Siegpunktkarte', one: 'eine Siegpunktkarte', info: () => 'Je 1 Punkt' },
  { what: 'special', label: 'Sonderpunkte', one: 'einen Sonderpunkt', info: () => 'Für Hausregeln und Erweiterungen' },
];
const DONE = {
  settlements: 'baut eine Siedlung', cities: 'baut eine Stadt', knights: 'spielt einen Ritter',
  vpCards: 'deckt eine Siegpunktkarte auf', special: 'bekommt einen Sonderpunkt',
};
const points = (n) => `${n} ${Math.abs(n) === 1 ? 'Punkt' : 'Punkte'}`;
const calm = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Feature ---------- */

export function init(app) {
  const { bus, game, ui, h, commands, settings } = app;
  const data = () => (game.state.players.length ? game.ext('score', createScore(game.state.players.length)) : null);
  const target = () => Number(game.state.config?.targetVP) || 10;
  const name = (i) => game.state.players[i]?.name ?? '';
  let panel = null;      // offenes Eingabefeld: { select, update, say, close }
  let winDialog = null;

  /* ----- Änderungen ----- */

  // Führt fn aus, speichert und meldet alles, was sich geändert hat.
  function mutate(fn, actor) {
    const d = data();
    if (!d || !game.isLive) return 'Gerade läuft kein Spiel.';
    const before = { totals: [...d.totals], road: d.road, army: d.army };
    const why = fn(d);
    if (why) return why;
    d.totals.forEach((t, i) => { if (t < target()) d.asked[i] = false; });
    game.commit();
    const deltas = d.totals.map((t, i) => t - before.totals[i]);
    const main = deltas[actor] || deltas.find((x) => x) || 0;
    bus.emit('sound', { name: main > 0 ? 'gain' : main < 0 ? 'loss' : 'tap' });
    deltas.forEach((delta, index) => { if (delta) bus.emit('score:changed', { index, total: d.totals[index], delta }); });
    checkWin();
    return '';
  }

  function describe(before, i, text) {
    const d = data();
    let out = text;
    if (d.army !== before.army && d.army != null) out += ` ${name(d.army)} hat jetzt die Größte Rittermacht.`;
    const left = target() - d.totals[i];
    if (d.totals[i] > before.totals[i] && left > 0 && left <= 2) out += ` Matchball: Es ${left === 1 ? 'fehlt' : 'fehlen'} noch ${points(left)}.`;
    return out;
  }

  function change(i, what, step = 1) {
    const d = data();
    const before = d && { army: d.army, totals: [...d.totals] };
    const from = d?.road;
    const why = mutate((x) => applyChange(x, i, what, step), i);
    if (why) return { ok: false, text: why };
    const row = ROWS.find((r) => r.what === what);
    let text;
    if (what === 'road') text = `${name(i)} hat jetzt die Längste Straße.${from != null ? ` ${name(from)} gibt sie ab.` : ''}`;
    else if (step > 0) text = `${name(i)} ${DONE[what]}.`;
    else text = `${name(i)}: ${row.label} korrigiert.`;
    return { ok: true, text: describe(before, i, text) };
  }

  function undo() {
    const why = mutate((d) => (undoChange(d) ? '' : 'Es gibt nichts zum Zurücknehmen.'), -1);
    return { ok: !why, text: why || 'Die letzte Punkteänderung ist zurückgenommen.' };
  }

  // Eigener Toast mit Knopf. Der allgemeine Toast kennt nur Text.
  function feedback(result, canUndo = true) {
    if (panel) { panel.say(result.text); return; }
    document.querySelector('.score-toast')?.remove();
    if (!result.ok || !canUndo) { ui.toast(result.text, { icon: ICON.panel, ms: 3200 }); return; }
    const el = h('div', { class: 'toast score-toast', role: 'status' }, h('span', {}, result.text),
      h('button', { class: 'score-toast-undo', type: 'button', onclick: () => { el.remove(); feedback(undo(), false); } }, 'Rückgängig'));
    document.getElementById('toasts')?.append(el);
    setTimeout(() => el.remove(), 6000);
  }

  /* ----- Sieg ----- */

  // Bei Catan gewinnt man nur im eigenen Zug. Geprüft wird deshalb nur der aktuelle Spieler.
  function checkWin() {
    queueMicrotask(() => {
      const d = data();
      const index = game.state.current;
      if (!d || !game.isLive || winDialog || d.asked[index] || d.totals[index] < target()) return;
      openWin(index);
    });
  }

  function openWin(index) {
    const paused = game.pause();
    const d = data();
    let answer = null;
    const total = h('strong', { class: 'score-win-total' }, String(d.totals[index]));
    const cards = d.secret && game.state.players.length > 1 ? h('details', { class: 'score-reveal' },
      h('summary', {}, 'Verdeckte Siegpunktkarten der anderen eintragen'),
      game.state.players.map((p, i) => (i === index ? null : revealRow(p, i)))) : null;
    const body = h('div', { class: 'score-win' },
      h('p', { class: 'score-win-line' }, h('b', {}, name(index)), ' hat ', total, ` von ${target()} Punkten erreicht.`),
      h('p', {}, 'Die Zeit ist angehalten. Soll das Konklave enden?'), cards,
      h('div', { class: 'score-win-actions' },
        h('button', { class: 'btn btn-primary', type: 'button', onclick: () => finish('end') }, 'Konklave beenden'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => finish('go') }, 'Weiterspielen')));
    const sheet = ui.sheet({
      title: 'Habemus Papam!', className: 'score-win-sheet', body,
      onClose: () => {
        off.forEach((f) => f()); winDialog = null;
        if (answer === 'end' || !game.isLive || data() !== d) return;
        data().asked[index] = true; game.commit();
        if (answer === 'go' || paused) game.resume();
      },
    });
    function finish(a) {
      answer = a; sheet.close();
      if (a === 'end') { panel?.close(); game.end(index); }
    }
    // Auch "weiter" per Sprache oder ein Spielende an anderer Stelle schließt die Frage.
    const off = ['resume', 'game:end', 'game:reset', 'game:start', 'turn:start'].map((e) => bus.on(e, () => sheet.close()));
    winDialog = sheet;
    body.querySelector('.btn-primary').focus();
    bus.emit('score:win', { index, total: d.totals[index] });
  }

  function revealRow(p, i) {
    const n = h('output', {}, String(data().players[i].vpCards));
    const step = (s) => () => { mutate((d) => applyChange(d, i, 'vpCards', s), i); n.textContent = data().players[i].vpCards; };
    return h('div', { class: 'score-reveal-row' }, h('span', {}, p.name),
      h('button', { class: 'score-step', type: 'button', 'aria-label': `${p.name}: eine Karte weniger`, onclick: step(-1) }, '−'), n,
      h('button', { class: 'score-step', type: 'button', 'aria-label': `${p.name}: eine Karte mehr`, onclick: step(1) }, '+'));
  }

  /* ----- Punktestand auf der Spielfläche ----- */

  const board = h('button', { class: 'score-board', type: 'button', onclick: () => ui.openPanel('score') });
  const hint = h('p', { class: 'score-matchball', hidden: true });
  const widget = h('div', { class: 'score-widget' }, board, hint);
  ui.slot('game-widgets')?.append(widget);
  let cells = [];
  let shown = [];

  const leaders = (t) => { const m = Math.max(...t); return t.every((x) => x === m) ? [] : t.flatMap((x, i) => (x === m ? [i] : [])); };

  function paintBoard() {
    widget.hidden = !game.isLive || !settings.get('score.show');
    if (!game.isLive) { shown = []; return; }
    const d = data(), { players, current } = game.state, lead = leaders(d.totals), goal = target();
    if (cells.length !== players.length) {
      cells = players.map(() => {
        const c = { total: h('b', { class: 'score-cell-total' }), name: h('span', { class: 'score-cell-name' }), bar: h('i') };
        c.crown = h('span', { class: 'score-cell-crown', html: ICON.crown });
        c.cards = h('span', { class: 'score-cell-cards' }, h('i', { html: ICON.road }), h('i', { html: ICON.knights }));
        c.el = h('span', { class: 'score-cell', 'aria-hidden': 'true' }, h('span', { class: 'score-cell-top' }, c.crown, c.total, c.cards), c.name, h('span', { class: 'score-cell-bar' }, c.bar));
        return c;
      });
      board.replaceChildren(...cells.map((c) => c.el));
      shown = [];
    }
    players.forEach((p, i) => {
      const c = cells[i], col = game.colorOf(p), t = d.totals[i];
      c.el.style.setProperty('--c', col.hex); c.el.style.setProperty('--c-ink', col.ink);
      c.el.classList.toggle('is-current', i === current);
      c.el.classList.toggle('is-close', t < goal && goal - t <= 2);
      c.el.classList.toggle('is-there', t >= goal);
      c.name.textContent = p.name; c.total.textContent = t;
      c.crown.hidden = !lead.includes(i);
      c.cards.children[0].hidden = d.road !== i; c.cards.children[1].hidden = d.army !== i;
      c.bar.style.transform = `scaleX(${Math.max(0, Math.min(1, t / goal))})`;
      if (shown[i] != null && shown[i] !== t && !calm()) c.total.animate([{ transform: 'scale(1.7)' }, { transform: 'scale(1)' }], { duration: 450, easing: 'cubic-bezier(.2,.8,.2,1)' });
    });
    shown = [...d.totals];
    board.setAttribute('aria-label', `Siegpunkte öffnen. ${players.map((p, i) => `${p.name}: ${d.totals[i]}`).join(', ')}. Ziel: ${goal}.`);
    const close = d.totals.flatMap((t, i) => (t < goal && goal - t <= 2 ? [i] : []));
    hint.hidden = !close.length;
    const text = close.length === 1 ? `Matchball: ${name(close[0])} braucht noch ${points(goal - d.totals[close[0]])}.`
      : `Matchball für ${close.map(name).join(' und ')}`;
    if (hint.textContent !== text) hint.textContent = text;
  }

  /* ----- Eingabe im Dock ----- */

  function renderPanel(close) {
    let sel = game.state.current;
    let revealed = false;
    const d0 = data();
    const live = h('p', { class: 'score-status', role: 'status' }, 'Tippe auf Plus, um Punkte einzutragen.');
    const say = (text) => { live.textContent = text; };
    const act = (r) => say(r.text);

    const tabs = game.state.players.map((p, i) => {
      const total = h('b');
      const label = h('span');
      const el = h('button', { class: 'score-tab', type: 'button', onclick: () => select(i) }, total, label);
      return { el, total, label };
    });
    const who = h('h3'), now = h('b'), goalEl = h('span'), bar = h('i'), state = h('p', { class: 'score-state' });
    const endBtn = h('button', { class: 'btn btn-primary score-end', type: 'button', onclick: () => { close(); game.end(game.state.current); } }, 'Konklave beenden');

    const rows = ROWS.map((r) => {
      const info = h('small'), n = h('output');
      const minus = h('button', { class: 'score-step', type: 'button', onclick: () => act(change(sel, r.what, -1)) }, '−');
      const plus = h('button', { class: 'score-step score-plus', type: 'button', onclick: () => act(change(sel, r.what, 1)) }, '+');
      const open = r.what === 'vpCards' && h('button', { class: 'btn btn-ghost score-open', type: 'button', onclick: () => { revealed = true; update(); plus.focus(); } }, 'Aufdecken');
      const el = h('div', { class: 'score-row' }, h('span', { class: 'score-row-icon', html: ICON[r.what] }),
        h('span', { class: 'score-row-text' }, r.label, info), minus, n, plus, open);
      return { ...r, hint: r.info, el, info, n, minus, plus, open };
    });

    const secret = h('input', { type: 'checkbox', id: 'score-secret', class: 'switch', role: 'switch', checked: d0.secret,
      onchange: (e) => { data().secret = e.target.checked; revealed = false; game.commit(); } });

    const road = tray('road', 'Längste Straße', 'Diese Karte gibt 2 Punkte. Sie braucht mindestens 5 verbundene Straßenteile und mehr als der bisherige Besitzer. Tippe auf den neuen Besitzer.',
      (i) => {
        if (i == null) say(mutate((d) => (clearRoad(d) ? '' : 'Die Karte liegt schon in der Mitte.'), data().road) || 'Die Längste Straße liegt wieder in der Mitte.');
        else act(change(i, 'road'));
      });
    const army = tray('army', 'Größte Rittermacht', 'Diese Karte gibt 2 Punkte. Sie wandert von selbst, sobald jemand mindestens 3 Ritter und mehr als der Besitzer hat.');
    const undoBtn = h('button', { class: 'btn btn-ghost score-undo', type: 'button', onclick: () => act(undo()) }, h('span', { html: ICON.undo, 'aria-hidden': 'true' }), 'Rückgängig');

    // Eine Ablage je Spieler. Das Kärtchen gleitet vom alten zum neuen Besitzer.
    function tray(key, title, text, onPick) {
      const token = h('span', { class: 'score-token', html: ICON[key === 'road' ? 'road' : 'knights'], 'aria-hidden': 'true' });
      const slots = [null, ...game.state.players.keys()].map((i) => {
        const label = h('span', { class: 'score-slot-name' }), hole = h('span', { class: 'score-hole' }), count = h('small');
        const el = h(onPick ? 'button' : 'div', { class: `score-slot${i == null ? " is-middle" : ""}`, type: onPick && 'button', onclick: onPick && (() => onPick(i)) }, hole, label, key === 'army' && i != null && count);
        return { i, el, label, hole, count };
      });
      const el = h('section', { class: 'score-tray' }, h('h4', {}, title), h('p', {}, text), h('div', { class: 'score-slots' }, slots.map((s) => s.el)));
      return { el, update(d) {
        for (const s of slots) {
          const p = game.state.players[s.i], c = game.colorOf(p);
          s.label.textContent = p ? p.name : 'Mitte';
          if (p) { s.el.style.setProperty('--c', c.hex); s.el.style.setProperty('--c-ink', c.ink); s.count.textContent = `${d.players[s.i].knights} Ritter`; }
          const has = d[key] === s.i;
          s.el.classList.toggle('has-card', has);
          if (onPick) { s.el.setAttribute('aria-pressed', String(has)); s.el.setAttribute('aria-label', p ? `${title} an ${p.name}` : `${title} in die Mitte legen`); }
          if (has && token.parentNode !== s.hole) {
            const a = token.isConnected ? token.getBoundingClientRect() : null;
            s.hole.append(token);
            if (a && !calm()) {
              const b = token.getBoundingClientRect(), x = a.left - b.left, y = a.top - b.top;
              token.animate([{ transform: `translate(${x}px,${y}px)` }, { transform: `translate(${x / 2}px,${y / 2 - 26}px) rotate(-10deg) scale(1.25)` }, { transform: 'none' }], { duration: 620, easing: 'cubic-bezier(.3,.7,.2,1)' });
            }
          }
        }
      } };
    }

    function select(i) { sel = i; revealed = false; update(); }

    function update() {
      const d = data();
      if (!d || !game.isLive) { close(); return; }
      const { players, current } = game.state, p = d.players[sel], goal = target(), t = d.totals[sel], left = goal - t;
      const c = game.colorOf(players[sel]);
      root.style.setProperty('--c', c.hex); root.style.setProperty('--c-ink', c.ink);
      tabs.forEach((tab, i) => {
        const col = game.colorOf(players[i]);
        tab.el.style.setProperty('--c', col.hex); tab.el.style.setProperty('--c-ink', col.ink);
        tab.total.textContent = d.totals[i]; tab.label.textContent = players[i].name;
        tab.el.setAttribute('aria-pressed', String(i === sel));
      });
      who.textContent = players[sel].name; now.textContent = t; goalEl.textContent = ` von ${goal} Punkten`;
      bar.style.transform = `scaleX(${Math.max(0, Math.min(1, t / goal))})`;
      const own = sel === current;
      state.textContent = left <= 0 ? (own ? 'Das Ziel ist erreicht.' : 'Das Ziel ist erreicht. Gewinnen geht nur im eigenen Zug.')
        : left <= 2 ? `Matchball! Es ${left === 1 ? 'fehlt' : 'fehlen'} noch ${points(left)}.`
          : `${own ? 'Ist gerade am Zug. ' : ''}Es fehlen noch ${points(left)}.`;
      endBtn.hidden = !(own && left <= 0);
      for (const r of rows) {
        r.info.textContent = r.hint(p);
        r.n.textContent = p[r.what];
        for (const [b, s] of [[r.minus, -1], [r.plus, 1]]) {
          b.setAttribute('aria-disabled', String(!!blocked(d, sel, r.what, s)));
          b.setAttribute('aria-label', `${players[sel].name}: ${r.one} ${s > 0 ? 'mehr' : 'weniger'}`);
        }
        if (r.open) {
          const hide = d.secret && !revealed && !p.vpCards;
          r.open.hidden = !hide; r.minus.hidden = r.plus.hidden = r.n.hidden = hide;
          if (hide) r.info.textContent = 'Bleibt verdeckt auf der Hand';
        }
      }
      secret.checked = d.secret;
      undoBtn.disabled = !d.undo.length;
      road.update(d); army.update(d);
    }

    const root = h('div', { class: 'score-panel' },
      h('div', { class: 'score-tabs', role: 'group', 'aria-label': 'Spieler wählen' }, tabs.map((t) => t.el)),
      h('section', { class: 'score-head' }, h('div', { class: 'score-head-line' }, who, h('p', {}, now, goalEl)), h('div', { class: 'score-progress' }, bar), state, endBtn),
      h('div', { class: 'score-bar' }, live, undoBtn),
      h('div', { class: 'score-rows' }, rows.map((r) => r.el)),
      road.el, army.el,
      h('div', { class: 'setting-row score-secret' }, h('label', { for: 'score-secret' }, 'Siegpunktkarten geheim halten',
        h('small', {}, 'Siegpunktkarten bleiben am Tisch verdeckt. Tippe erst auf „Aufdecken“, wenn du damit gewinnst oder das Spiel endet. Bis dahin fehlen sie im Punktestand.')), secret));
    panel = { update, say, select, close };
    update();
    return root;
  }

  ui.registerPanel({ id: 'score', title: 'Siegpunkte', icon: ICON.panel, order: 20, render: renderPanel, onClose: () => { panel = null; } });

  /* ----- Einstellungen und Befehle ----- */

  settings.register({ key: 'score.show', label: 'Punktestand anzeigen', type: 'toggle', default: true, group: 'Siegpunkte', hint: 'Zeigt die Siegpunkte aller Spieler neben dem Timer.' });
  settings.register({ key: 'score.voice', label: 'Punkte per Sprache', type: 'toggle', default: true, group: 'Siegpunkte', hint: 'Sage zum Beispiel „Siedlung“, „Stadt“ oder „Ritter“. Der Punkt geht an den Spieler am Zug.' });

  function registerCommands() {
    const voice = (...p) => (settings.get('score.voice') ? p : []);
    const live = () => game.isLive;
    const add = (id, label, what, keys, ...p) => commands.register({ id: `score.${id}`, label, phrases: voice(...p), keys, enabled: live, run: () => feedback(change(game.state.current, what)) });
    add('settlement', 'Siedlung bauen', 'settlements', ['s'], 'siedlung', 'siedlung gebaut');
    add('city', 'Stadt bauen', 'cities', ['t'], 'stadt', 'stadt gebaut');
    add('knight', 'Ritter spielen', 'knights', ['r'], 'ritter', 'ritter gespielt');
    add('card', 'Siegpunktkarte aufdecken', 'vpCards', [], 'siegpunkt', 'siegpunktkarte');
    add('road', 'Längste Straße nehmen', 'road', [], 'längste straße', 'längste handelsstraße');
    commands.register({ id: 'score.undo', label: 'Letzte Punkteänderung zurücknehmen', phrases: voice('punkt zurück', 'punkte zurück'), keys: [], enabled: () => game.isLive && data().undo.length > 0, run: () => feedback(undo(), false) });
    commands.register({ id: 'score.open', label: 'Siegpunkte öffnen', phrases: voice('punktestand', 'punkte zeigen'), keys: [], enabled: live, run: () => ui.openPanel('score') });
  }
  registerCommands();
  settings.on('score.voice', registerCommands);
  settings.on('score.show', paintBoard);

  /* ----- Ereignisse ----- */

  bus.on('state', () => { paintBoard(); panel?.update(); });
  bus.on('turn:start', () => { panel?.select(game.state.current); checkWin(); });
  bus.on('game:restore', checkWin);
  bus.on('round', ({ round }) => {
    const d = data();
    d.history.push({ round: round - 1, totals: [...d.totals] });
    game.commit();
  });
  // Ein zurückgenommener Zug kann in die vorige Runde führen.
  bus.on('game:undo', () => {
    const d = data();
    d.history = d.history.filter((e) => e.round < game.state.round);
    panel?.select(game.state.current);
    game.commit(); checkWin();
  });
  bus.on('game:end', (s) => {
    document.querySelector('.score-toast')?.remove();
    const d = data();
    d.history = d.history.filter((e) => e.round < s.round);
    d.history.push({ round: s.round, totals: [...d.totals] });
    game.commit();
  });
}
