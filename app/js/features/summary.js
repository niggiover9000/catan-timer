// Spielende: Sieger wählen, Ergebnis zeigen, Ruhmeshalle führen und das Ergebnis teilen.
// Spielernamen und importierte Dateien sind nicht vertrauenswürdig. Sie landen nur als Text im DOM.
import { COLORS, formatMs } from '../core/game.js';

const HISTORY_KEY = 'history';
const HISTORY_CAP = 200;
const FILE_FORMAT = 'catan-konklave-ruhmeshalle';
const FILE_MAX_BYTES = 2_000_000;
const NAME_MAX = 60;

/* ---------- Auswertung (ohne DOM) ---------- */

const isNum = (x) => typeof x === 'number' && Number.isFinite(x);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const avg = (a) => (a.length ? sum(a) / a.length : 0);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
const cleanName = (x) => [...String(x ?? '').replace(/[\p{Cc}\p{Cf}]+/gu, ' ').trim()].slice(0, NAME_MAX).join('') || 'Unbekannt';
const colorOf = (p) => (Object.hasOwn(COLORS, p?.color ?? '') ? COLORS[p.color] : COLORS.Blau);
const nameKey = (n) => n.trim().toLocaleLowerCase('de');

export function roman(n) {
  let out = '';
  for (const [v, r] of [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']]) {
    while (n >= v) { out += r; n -= v; }
  }
  return out;
}

/** Punktestände, falls die Punkte benutzt wurden, sonst null. */
export function scoresOf(s) {
  const t = s.ext?.score?.totals;
  if (!Array.isArray(t) || t.length !== s.players.length || !t.every(isNum)) return null;
  // Der Startwert allein (zwei Siedlungen) zählt nicht als Punktestand.
  const past = Array.isArray(s.ext.score.history) ? s.ext.score.history.map((e) => e?.totals).filter(Array.isArray) : [];
  return (past.length ? past : [t.map(() => 0)]).some((e) => t.some((x, i) => x !== e[i])) ? t : null;
}

/** Punkte je Runde. Zählt mehrfach, gilt der letzte Stand der Runde. */
export function scoreSeries(s) {
  const totals = scoresOf(s);
  if (!totals) return [];
  const rounds = new Map();
  for (const e of Array.isArray(s.ext.score.history) ? s.ext.score.history : []) {
    if (isNum(e?.round) && Array.isArray(e.totals) && e.totals.length === s.players.length && e.totals.every(isNum)) rounds.set(e.round, e.totals);
  }
  rounds.set(s.round, totals);
  return [...rounds].map(([round, t]) => ({ round, totals: t })).sort((a, b) => a.round - b.round);
}

export function rollsOf(s) {
  const r = s.ext?.dice?.rolls;
  return Array.isArray(r) ? r.filter((x) => Number.isInteger(x?.sum) && x.sum >= 2 && x.sum <= 12) : [];
}

export function computeStats(s) {
  const scores = scoresOf(s);
  const total = sum(s.players.map((p) => p.spentMs));
  const players = s.players.map((p, index) => {
    const log = s.turnLog.filter((t) => t.index === index);
    return {
      index, name: p.name, color: colorOf(p), turns: p.turns, spentMs: p.spentMs, savedMs: p.savedMs, timeouts: p.timeouts,
      avgMs: p.turns ? p.spentMs / p.turns : null,
      longestMs: log.length ? Math.max(...log.map((t) => t.ms)) : null,
      share: total > 0 ? p.spentMs / total : 0,
      log, score: scores ? scores[index] : null,
    };
  });
  return { players, totalMs: total, durationMs: Math.max(0, (s.endedAt ?? 0) - (s.startedAt ?? 0)), rounds: s.round, turns: s.turnLog.length };
}

/** Eine Auszeichnung pro Person. Superlative gibt es nur bei einem eindeutigen Ersten. */
export function computeAwards(s) {
  const { players } = computeStats(s);
  const rolls = rollsOf(s);
  const last = s.turnLog.at(-1);
  // Der letzte Zug wurde durch das Spielende abgeschnitten und verfälscht Vergleiche der Tempi.
  const full = players.map((p) => p.log.filter((t) => t !== last).map((t) => t.ms));
  const spread = (a) => { const m = avg(a); return Math.sqrt(avg(a.map((x) => (x - m) ** 2))); };
  const rollsBy = players.map((p) => rolls.filter((r) => r.index === p.index).map((r) => r.sum));
  const half = (a) => { const m = Math.floor(a.length / 2); return avg(a.slice(0, m)) - avg(a.slice(-m)); };

  // value liefert null, wenn die Person für den Vergleich zu wenig Daten hat.
  const defs = [
    { title: 'Der Grübler', value: (p) => p.longestMs || null, why: (v) => `Der längste Zug des Abends dauerte ${formatMs(v)}.` },
    { title: 'Der Zeitsünder', value: (p) => p.timeouts || null, solo: true, why: (v) => `Die Zeit ist ${v}-mal abgelaufen, so oft wie bei niemandem sonst.` },
    { title: 'Der Eilige Vater', value: (p) => (full[p.index].length >= 2 ? -avg(full[p.index]) : null), why: (v) => `Mit ${formatMs(-v)} pro Zug war niemand schneller.` },
    { title: 'Der Räuberhauptmann', value: (p) => rollsBy[p.index].filter((x) => x === 7).length || null, solo: true, why: (v) => `${plural(v, 'gewürfelte Sieben ist', 'gewürfelte Siebenen sind')} der Höchstwert der Runde.` },
    { title: 'Der Schatzmeister', value: (p) => (s.config?.bonus && p.savedMs) || null, why: (v) => `Insgesamt ${formatMs(v)} Bedenkzeit blieben übrig, mehr als bei allen anderen.` },
    { title: 'Das Uhrwerk', value: (p) => (full[p.index].length >= 3 ? -spread(full[p.index]) : null), why: (v) => `Die Züge wichen im Schnitt nur ${formatMs(-v)} vom eigenen Mittel ab.` },
    { title: 'Der Spätzünder', value: (p) => { const a = full[p.index]; const d = a.length >= 4 ? half(a) : 0; return d >= 1000 ? d : null; }, solo: true, why: (v) => `In der zweiten Hälfte waren die Züge im Schnitt ${formatMs(v)} kürzer als in der ersten.` },
    { title: 'Der Dauerprediger', value: (p) => p.spentMs || null, why: (v) => `Alle Züge zusammen dauerten ${formatMs(v)}, länger als bei allen anderen.` },
    { title: 'Der Würfelsegen', value: (p) => (rollsBy[p.index].length >= 3 ? avg(rollsBy[p.index]) : null), why: (v) => `Der Durchschnitt pro Wurf lag bei ${v.toLocaleString('de-DE', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} Augen, höher als bei allen anderen.` },
    { title: 'Der Wechselhafte', value: (p) => (full[p.index].length >= 3 ? spread(full[p.index]) : null), why: (v) => `Die Züge schwankten im Schnitt um ${formatMs(v)}, stärker als bei allen anderen.` },
  ];
  const given = new Map();
  for (const d of defs) {
    const ranked = players.map((p) => ({ p, v: d.value(p) })).filter((x) => x.v != null).sort((a, b) => b.v - a.v);
    if (!ranked.length || (ranked.length < 2 && !d.solo)) continue;
    if (ranked[1] && ranked[1].v === ranked[0].v) continue;
    const { p, v } = ranked[0];
    if (!given.has(p.index)) given.set(p.index, { index: p.index, title: d.title, why: d.why(v) });
  }
  for (const p of players) {
    if (given.has(p.index)) continue;
    if (!p.turns) given.set(p.index, { index: p.index, title: 'Der stille Beobachter', why: 'Das Spiel endete vor dem ersten eigenen Zug.' });
    else if (!p.timeouts && s.players.some((q) => q.timeouts)) given.set(p.index, { index: p.index, title: 'Der Pünktliche', why: `Bei ${plural(p.turns, 'Zug', 'Zügen')} ist die Zeit kein einziges Mal abgelaufen.` });
    else given.set(p.index, { index: p.index, title: 'Der treue Bruder', why: `${plural(p.turns, 'Zug', 'Züge')} mit durchschnittlich ${formatMs(p.avgMs)} Bedenkzeit.` });
  }
  return players.map((p) => given.get(p.index));
}

/* ---------- Ruhmeshalle (Daten) ---------- */

export function toHistoryEntry(s) {
  const st = computeStats(s);
  return {
    id: `g${s.startedAt}`, startedAt: s.startedAt, endedAt: s.endedAt, rounds: s.round, winner: s.winner ?? null,
    players: st.players.map((p, i) => ({
      name: cleanName(p.name), color: Object.hasOwn(COLORS, s.players[i].color ?? '') ? s.players[i].color : 'Blau',
      turns: p.turns, spentMs: Math.round(p.spentMs), longestMs: Math.round(p.longestMs ?? 0), timeouts: p.timeouts, score: p.score,
    })),
  };
}

/** Prüft einen Eintrag streng und baut ihn neu auf. Gibt null zurück, wenn etwas nicht stimmt. */
export function validEntry(e) {
  const int = (x, max) => Number.isInteger(x) && x >= 0 && x <= max;
  const T = 8.64e15, DAY = 366 * 864e5;
  if (!e || typeof e !== 'object' || typeof e.id !== 'string' || !/^[\w-]{1,40}$/.test(e.id)) return null;
  if (!int(e.startedAt, T) || !int(e.endedAt, T) || e.endedAt < e.startedAt || !int(e.rounds, 1e5)) return null;
  if (!Array.isArray(e.players) || e.players.length < 1 || e.players.length > 12) return null;
  if (e.winner !== null && !(int(e.winner, 11) && e.winner < e.players.length)) return null;
  const players = [];
  for (const p of e.players) {
    if (!p || typeof p !== 'object' || typeof p.name !== 'string' || !p.name.trim() || [...p.name].length > NAME_MAX) return null;
    if (typeof p.color !== 'string' || !Object.hasOwn(COLORS, p.color)) return null;
    if (!int(p.turns, 1e6) || !int(p.spentMs, DAY) || !int(p.longestMs, DAY) || !int(p.timeouts, 1e6)) return null;
    if (p.score !== null && !(Number.isInteger(p.score) && Math.abs(p.score) <= 1e4)) return null;
    players.push({ name: cleanName(p.name), color: p.color, turns: p.turns, spentMs: p.spentMs, longestMs: p.longestMs, timeouts: p.timeouts, score: p.score });
  }
  return { id: e.id, startedAt: e.startedAt, endedAt: e.endedAt, rounds: e.rounds, winner: e.winner, players };
}

/** Liest eine Exportdatei. Eine Datei mit einem einzigen fehlerhaften Eintrag wird komplett abgelehnt. */
export function parseImport(text) {
  if (text.length > FILE_MAX_BYTES) throw new Error('Die Datei ist zu groß.');
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('Die Datei enthält kein gültiges JSON.'); }
  if (data?.format !== FILE_FORMAT || data.version !== 1 || !Array.isArray(data.games)) throw new Error('Diese Datei stammt nicht aus der Ruhmeshalle.');
  if (data.games.length > HISTORY_CAP) throw new Error(`Die Datei enthält mehr als ${HISTORY_CAP} Spiele.`);
  const games = data.games.map(validEntry);
  if (games.includes(null)) throw new Error(`Der Eintrag ${games.indexOf(null) + 1} in der Datei ist fehlerhaft. Es wurde nichts übernommen.`);
  return games;
}

export function mergeHistory(list, extra) {
  const map = new Map(list.map((g) => [g.id, g]));
  for (const g of extra) if (!map.has(g.id)) map.set(g.id, g);
  return [...map.values()].sort((a, b) => b.endedAt - a.endedAt).slice(0, HISTORY_CAP);
}

export function leaderboard(list) {
  const map = new Map();
  for (const g of list) {
    const seen = new Set();
    g.players.forEach((p, i) => {
      const k = nameKey(p.name);
      const r = map.get(k) ?? { name: p.name, wins: 0, games: 0, turns: 0, spentMs: 0 };
      if (!seen.has(k)) r.games++;
      seen.add(k);
      if (g.winner === i) r.wins++;
      r.turns += p.turns; r.spentMs += p.spentMs;
      map.set(k, r);
    });
  }
  return [...map.values()].sort((a, b) => b.wins - a.wins || b.wins / b.games - a.wins / a.games || b.games - a.games || a.name.localeCompare(b.name, 'de'));
}

/* ---------- Zeichenhilfen ---------- */

/** Rauchwölkchen über dem Schornstein: x, y, Radius, das hinterste zuerst */
const PUFFS = [[72, 18, 23], [50, 28, 21], [68, 40, 18], [52, 50, 16], [60, 64, 12]];
const NS = 'http://www.w3.org/2000/svg';
function svg(tag, attrs = {}, ...kids) {
  const el = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) el.setAttribute(k, v);
  el.append(...kids.flat().filter((x) => x != null)); // Strings werden zu Textknoten
  return el;
}
const icon = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const ICONS = {
  hall: icon('<path d="M4 21h16M5 18h14M6 18v-7M10 18v-7M14 18v-7M18 18v-7M4 11h16L12 4z"/>'),
  share: icon('<path d="M12 15V4M8 7.5 12 4l4 3.5M6 11H5v9h14v-9h-1"/>'),
  copy: icon('<rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V5a1 1 0 0 0-1-1H5a1 1 0 0 0-1 1v10a1 1 0 0 0 1 1h3"/>'),
  again: icon('<path d="M4 12a8 8 0 1 0 2.6-5.9M4 4v4.5h4.5"/>'),
  trash: icon('<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v5M14 11v5"/>'),
};
let measureCtx;
function fitText(text, font, max, ctx = (measureCtx ??= document.createElement('canvas').getContext('2d'))) {
  ctx.font = font;
  if (ctx.measureText(text).width <= max) return text;
  const chars = [...text];
  while (chars.length > 1 && ctx.measureText(`${chars.join('')}…`).width > max) chars.pop();
  return `${chars.join('').trimEnd()}…`;
}
const percent = (x) => `${Math.round(x * 100)} %`;
const shortDate = (t) => new Date(t).toLocaleDateString('de-DE', { day: '2-digit', month: '2-digit', year: 'numeric' });
const chartFont = () => getComputedStyle(document.body).fontFamily || 'sans-serif';
/** Säule mit rundem Kopf und gerader Grundlinie. */
const column = (x, y, w, hgt) => { const r = Math.min(4, w / 2, hgt); return `M${x} ${y + hgt}V${y + r}q0 ${-r} ${r} ${-r}h${w - 2 * r}q${r} 0 ${r} ${r}V${y + hgt}z`; };
const bar = (x, y, w, hgt) => { const r = Math.min(4, hgt / 2, w); return `M${x} ${y}h${w - r}q${r} 0 ${r} ${r}v${hgt - 2 * r}q0 ${r} ${-r} ${r}H${x}z`; };

/* ---------- Feature ---------- */

export function init(app) {
  const { bus, storage, commands, game, ui, h } = app;
  const root = document.getElementById('summary-root');
  let endSheet = null;
  let observers = [];
  let cardPromise = null;

  const readHistory = () => { const l = storage.get(HISTORY_KEY, []); return Array.isArray(l) ? mergeHistory([], l.map(validEntry).filter(Boolean)) : []; };
  function writeHistory(list) {
    if (storage.set(HISTORY_KEY, list)) return true;
    ui.toast('Der Speicher ist voll oder gesperrt. Die Ruhmeshalle konnte nicht gespeichert werden.', { ms: 5000 });
    return false;
  }

  function record(s) {
    const own = game.ext('summary', { saved: false });
    if (own.saved) return; // auch nach dem Löschen aus der Ruhmeshalle nicht erneut eintragen
    const entry = validEntry(toHistoryEntry(s));
    if (entry && !writeHistory(mergeHistory(readHistory(), [entry]))) return;
    own.saved = true;
    game.commit();
  }

  /* ----- Spiel beenden ----- */

  function openEnd() {
    if (!game.isLive || endSheet) return;
    const s = game.state;
    let resumeAfter = s.phase === 'playing';
    const scores = scoresOf(s);
    let choice; // undefined = noch offen, null = kein Sieger
    if (scores) {
      const best = Math.max(...scores);
      choice = scores[s.current] === best ? s.current : scores.indexOf(best);
    }
    const confirm = h('button', { class: 'btn btn-primary', type: 'button', onclick: () => { resumeAfter = false; const w = choice; sheet.close(); game.end(w); } });
    const option = (value, label, color, extra) => h('label', { class: `summary-pick${value === null ? ' summary-pick-none' : ''}`, style: { '--pick': color?.hex ?? 'var(--surface-2)', '--pick-ink': color?.ink ?? 'var(--text)' } },
      h('input', { type: 'radio', name: 'summary-winner', checked: choice === value, onchange: () => { choice = value; paint(); } }),
      h('span', { class: 'summary-pick-name' }, label), extra && h('span', { class: 'summary-pick-extra' }, extra));
    function paint() {
      confirm.disabled = choice === undefined;
      confirm.textContent = choice === undefined ? 'Zuerst auswählen' : choice === null ? 'Ohne Sieger beenden' : 'Weißen Rauch aufsteigen lassen';
    }
    paint();
    const body = h('div', { class: 'summary-end' },
      h('p', {}, scores ? 'Wer ist der neue Papst? Der höchste Punktestand ist schon ausgewählt.' : 'Wer ist der neue Papst? Tippe auf den Sieger.'),
      h('div', { class: 'summary-picks', role: 'radiogroup', 'aria-label': 'Sieger' },
        s.players.map((p, i) => option(i, p.name, colorOf(p), scores && plural(scores[i], 'Punkt', 'Punkte'))),
        option(null, 'Kein Sieger')),
      h('div', { class: 'summary-end-actions' },
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => sheet.close() }, 'Weiterspielen'), confirm));
    if (resumeAfter) game.pause();
    const sheet = ui.sheet({
      title: 'Konklave beenden', className: 'summary-end-sheet', body,
      onClose: () => { if (endSheet === sheet) endSheet = null; if (resumeAfter && game.state.phase === 'paused') game.resume(); },
    });
    endSheet = sheet;
    (body.querySelector('input:checked') ?? body.querySelector('input')).focus();
  }
  bus.on('ui:request-end', openEnd);
  // Läuft das Spiel auf anderem Weg weiter (zum Beispiel per Sprache), schließt sich der Dialog.
  for (const e of ['resume', 'game:start', 'game:reset', 'game:end']) bus.on(e, () => { const d = endSheet; endSheet = null; d?.close(); });

  /* ----- Diagramme ----- */

  /** draw(breite) liefert {svg, marks:[{x,y,text}]}. Zeigen, Tippen und Pfeiltasten öffnen denselben Hinweis. */
  function chart({ title, note, label, legend, draw, table }) {
    const tip = h('div', { class: 'summary-tip', role: 'status', hidden: true });
    const plot = h('div', { class: 'summary-plot' }, tip);
    let marks = [], active = -1, width = 0, highlight = null;
    function show(i) {
      active = i;
      highlight?.remove(); highlight = null;
      const m = marks[i];
      tip.hidden = !m;
      if (!m) return;
      tip.replaceChildren(...m.text.map((t, j) => h(j ? 'span' : 'strong', {}, t)));
      const w = tip.offsetWidth;
      tip.style.transform = `translate(${Math.min(Math.max(0, m.x - w / 2), Math.max(0, width - w))}px, ${Math.max(0, m.y - tip.offsetHeight - 10)}px)`;
      if (m.box) { highlight = svg('rect', { ...m.box, rx: 4, class: 'summary-hit' }); plot.querySelector('svg').append(highlight); }
    }
    function paint() {
      const w = Math.floor(plot.clientWidth);
      if (!w || w === width) return;
      width = w;
      const out = draw(w);
      marks = out.marks;
      for (const [k, v] of Object.entries({ width: w, viewBox: `0 0 ${w} ${out.height}`, height: out.height, role: 'img', 'aria-label': `${label} Mit den Pfeiltasten liest du einzelne Werte.`, tabindex: 0 })) out.svg.setAttribute(k, v);
      plot.querySelector('svg')?.remove();
      plot.prepend(out.svg);
      show(-1);
      const find = (e) => {
        const r = out.svg.getBoundingClientRect(), x = e.clientX - r.left, y = e.clientY - r.top;
        let best = -1, dist = Infinity;
        marks.forEach((m, i) => { const d = Math.abs(m.x - x) * (m.wx ?? 1) + Math.abs((m.cy ?? m.y) - y) * (m.wy ?? 1); if (d < dist) { dist = d; best = i; } });
        if (best !== active) show(best);
      };
      out.svg.addEventListener('pointermove', find);
      out.svg.addEventListener('pointerdown', find);
      out.svg.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') show(-1); });
      out.svg.addEventListener('blur', () => show(-1));
      out.svg.addEventListener('keydown', (e) => {
        const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[e.key];
        if (!step || !marks.length) return;
        e.preventDefault(); e.stopPropagation();
        show(active < 0 ? (step > 0 ? 0 : marks.length - 1) : (active + step + marks.length) % marks.length);
      });
    }
    const ro = new ResizeObserver(paint);
    ro.observe(plot);
    observers.push(ro);
    return h('figure', { class: 'summary-card summary-chart' },
      h('figcaption', {}, h('h3', {}, title), note && h('p', {}, note)),
      legend && h('ul', { class: 'summary-legend' }, legend.map(([text, color, shape]) => h('li', {}, h('i', { class: shape ?? '', style: { '--c': color } }), h('span', {}, text)))),
      plot,
      h('details', {}, h('summary', {}, 'Werte als Tabelle'), h('div', { class: 'summary-scroll' }, simpleTable(table()))));
  }
  const simpleTable = ([head, ...rows]) => h('table', { class: 'summary-simple' },
    h('thead', {}, h('tr', {}, head.map((c) => h('th', { scope: 'col' }, c)))),
    h('tbody', {}, rows.map((r) => h('tr', {}, r.map((c, i) => h(i ? 'td' : 'th', i ? {} : { scope: 'row' }, String(c)))))));
  const line = (x1, y1, x2, y2) => svg('line', { x1, y1, x2, y2, class: 'summary-grid' });
  const text = (x, y, t, attrs = {}) => svg('text', { x, y, ...attrs }, String(t));

  function shareChart(st) {
    const max = Math.max(...st.players.map((p) => p.share));
    return chart({
      title: 'Anteil an der Bedenkzeit', note: `Alle Züge zusammen dauerten ${formatMs(st.totalMs)}.`,
      label: `Balkendiagramm. ${st.players.map((p) => `${p.name}: ${percent(p.share)}.`).join(' ')}`,
      draw(w) {
        const row = 48, el = svg('svg'), marks = [];
        st.players.forEach((p, i) => {
          const y = i * row, len = Math.max(p.share ? 2 : 0, (p.share / max) * w);
          el.append(text(0, y + 16, fitText(p.name, `700 14px ${chartFont()}`, w - 70), { class: 'summary-t-strong' }),
            text(w, y + 16, percent(p.share), { 'text-anchor': 'end', class: 'summary-t-strong' }));
          if (len) el.append(svg('path', { d: bar(0, y + 24, len, 14), fill: p.color.hex }));
          marks.push({ x: len / 2, y: y + 24, cy: y + 24, wx: 0, text: [percent(p.share), p.name, `${formatMs(p.spentMs)} Bedenkzeit`] });
        });
        return { svg: el, marks, height: st.players.length * row - 6 };
      },
      table: () => [['Kardinal', 'Zeit', 'Anteil'], ...st.players.map((p) => [p.name, formatMs(p.spentMs), percent(p.share)])],
    });
  }

  const niceTime = (ms) => [5, 10, 15, 30, 60, 90, 120, 180, 240, 300, 600, 900, 1200, 1800, 3600].map((x) => x * 1000).find((x) => x >= ms) ?? Math.ceil(ms / 36e5) * 36e5;

  function turnsChart(st, s) {
    const top = niceTime(Math.max(...s.turnLog.map((t) => t.ms)));
    const longest = s.turnLog.reduce((a, b) => (b.ms > a.ms ? b : a));
    const anyTimeout = s.turnLog.some((t) => t.timeout);
    const players = st.players.filter((p) => p.log.length);
    return chart({
      title: 'Länge der Züge im Spielverlauf', note: 'Jede Säule ist ein Zug. Alle Kardinäle haben dieselbe Skala.',
      legend: anyTimeout ? [['Zeit abgelaufen', 'var(--text)', 'dot']] : null,
      label: `Säulendiagramm je Kardinal über ${plural(s.round, 'Runde', 'Runden')}. Der längste Zug dauerte ${formatMs(longest.ms)}.`,
      draw(w) {
        const left = 46, H = 52, row = 92, el = svg('svg'), marks = [];
        const band = (w - left) / s.round, bw = Math.max(1, Math.min(24, band - 2));
        players.forEach((p, i) => {
          const y0 = i * row + 28, base = y0 + H;
          el.append(text(left, y0 - 14, fitText(p.name, `700 14px ${chartFont()}`, w - left), { class: 'summary-t-strong' }),
            line(left, y0, w, y0), line(left, base, w, base),
            text(left - 8, y0 + 4, formatMs(top), { 'text-anchor': 'end' }), text(left - 8, base + 4, '0', { 'text-anchor': 'end' }));
          for (const t of p.log) {
            const cx = left + band * (t.round - 0.5), hh = Math.max(1, (t.ms / top) * H), y = base - hh;
            el.append(svg('path', { d: column(cx - bw / 2, y, bw, hh), fill: p.color.hex }));
            if (t.timeout) el.append(svg('circle', { cx, cy: Math.max(y - 5, y0 - 5), r: 2.5, class: 'summary-dot' }));
            marks.push({ x: cx, y, cy: y0 + H / 2, wy: 50, box: { x: cx - Math.max(bw, 6) / 2 - 1, y: y0, width: Math.max(bw, 6) + 2, height: H },
              text: [formatMs(t.ms), p.name, `Runde ${t.round}`, t.timeout && 'Zeit abgelaufen'].filter(Boolean) });
          }
        });
        const yAxis = players.length * row + 10, every = Math.max(1, Math.ceil(s.round / Math.max(2, Math.floor((w - left) / 44))));
        for (let r = 1; r <= s.round; r += every) el.append(text(left + band * (r - 0.5), yAxis, r, { 'text-anchor': 'middle' }));
        el.append(text(left - 8, yAxis, 'Runde', { 'text-anchor': 'end' }));
        return { svg: el, marks, height: yAxis + 8 };
      },
      table: () => [['Runde', ...players.map((p) => p.name)], ...Array.from({ length: s.round }, (_, i) => [i + 1, ...players.map((p) => {
        const t = p.log.filter((x) => x.round === i + 1);
        return t.length ? t.map((x) => formatMs(x.ms) + (x.timeout ? ' (abgelaufen)' : '')).join(', ') : '–';
      })])],
    });
  }

  function diceChart(rolls) {
    const sums = Array.from({ length: 11 }, (_, i) => i + 2);
    const count = sums.map((n) => rolls.filter((r) => r.sum === n).length);
    const expected = sums.map((n) => ((6 - Math.abs(7 - n)) / 36) * rolls.length);
    const fmt = (x) => x.toLocaleString('de-DE', { maximumFractionDigits: 1 });
    const peak = Math.max(...count, ...expected);
    const step = [1, 2, 5, 10, 20, 50, 100, 200].find((x) => peak / x <= 4) ?? 500;
    const top = Math.ceil(peak / step) * step;
    return chart({
      title: 'Gewürfelte Augen', note: `${plural(rolls.length, 'Wurf', 'Würfe')} insgesamt.`,
      legend: [['Gewürfelt', 'var(--accent)'], ['Statistisch erwartet', 'var(--text)', 'dash']],
      label: `Säulendiagramm. ${sums.map((n, i) => `${n}: ${count[i]}-mal.`).join(' ')}`,
      draw(w) {
        const left = 28, H = 150, y0 = 14, el = svg('svg'), marks = [], band = (w - left) / 11, bw = Math.min(24, band - 4);
        for (let v = 0; v <= top; v += step) { const y = y0 + H - (v / top) * H; el.append(line(left, y, w, y), text(left - 8, y + 4, v, { 'text-anchor': 'end' })); }
        sums.forEach((n, i) => {
          const cx = left + band * (i + 0.5), hh = (count[i] / top) * H, y = y0 + H - hh, ye = y0 + H - (expected[i] / top) * H;
          if (hh) el.append(svg('path', { d: column(cx - bw / 2, y, bw, hh), class: 'summary-bar' }));
          el.append(svg('line', { x1: cx - bw / 2 - 1, x2: cx + bw / 2 + 1, y1: ye, y2: ye, class: 'summary-expected' }), text(cx, y0 + H + 18, n, { 'text-anchor': 'middle' }));
          marks.push({ x: cx, y: Math.min(y, ye), wy: 0, text: [`${count[i]}-mal`, `Augensumme ${n}`, `Erwartet: ${fmt(expected[i])}`] });
        });
        return { svg: el, marks, height: y0 + H + 26 };
      },
      table: () => [['Augensumme', 'Gewürfelt', 'Erwartet'], ...sums.map((n, i) => [n, count[i], fmt(expected[i])])],
    });
  }

  function scoreChart(st, series) {
    const top = Math.max(1, ...series.flatMap((e) => e.totals)), low = Math.min(0, ...series.flatMap((e) => e.totals));
    const first = series[0].round, lastR = series.at(-1).round;
    return chart({
      title: 'Siegpunkte im Spielverlauf',
      label: `Liniendiagramm. Endstand: ${st.players.map((p) => `${p.name} ${p.score}.`).join(' ')}`,
      draw(w) {
        const left = 28, right = Math.min(120, w * 0.3), H = 170, y0 = 12, el = svg('svg'), marks = [];
        const X = (r) => left + 6 + ((r - first) / (lastR - first)) * (w - left - right - 6), Y = (v) => y0 + H - ((v - low) / (top - low)) * H;
        const step = [1, 2, 5, 10, 20, 50].find((x) => (top - low) / x <= 6) ?? 100;
        for (let v = Math.ceil(low / step) * step; v <= top; v += step) el.append(line(left, Y(v), X(lastR), Y(v)), text(left - 8, Y(v) + 4, v, { 'text-anchor': 'end' }));
        for (const p of st.players) {
          const d = series.map((e, i) => `${i ? 'L' : 'M'}${X(e.round)} ${Y(e.totals[p.index])}`).join('');
          el.append(svg('path', { d, class: 'summary-line', stroke: p.color.hex }));
        }
        for (const p of st.players) el.append(svg('circle', { cx: X(lastR), cy: Y(p.score), r: 5, fill: p.color.hex, class: 'summary-end-dot' }));
        // Namen stehen am Linienende. Bei engem Abstand rücken sie auseinander und eine Hilfslinie führt zum Punkt.
        const ends = st.players.map((p) => ({ p, y: Y(p.score) })).sort((a, b) => a.y - b.y);
        ends.forEach((e, i) => { e.ly = Math.max(e.y, i ? ends[i - 1].ly + 17 : y0); });
        for (let i = ends.length - 1, lim = y0 + H; i >= 0; i--, lim -= 17) ends[i].ly = Math.min(ends[i].ly, lim);
        for (const { p, y, ly } of ends) {
          const x = X(lastR);
          el.append(svg('path', { d: `M${x + 8} ${y}L${x + 18} ${ly}`, stroke: p.color.hex, class: 'summary-leader' }),
            text(x + 23, ly + 4, fitText(p.name, `700 14px ${chartFont()}`, w - x - 23), { class: 'summary-t-strong' }));
        }
        const every = Math.max(1, Math.ceil((lastR - first) / Math.max(1, Math.floor((w - left - right) / 40))));
        for (let r = first; r <= lastR; r += every) el.append(text(X(r), y0 + H + 20, r, { 'text-anchor': 'middle' }));
        for (const e of series) marks.push({ x: X(e.round), y: y0 + H / 2, wy: 0, box: { x: X(e.round) - 1, y: y0, width: 2, height: H },
          text: [`Runde ${e.round}`, ...st.players.map((p) => ({ p, v: e.totals[p.index] })).sort((a, b) => b.v - a.v).map(({ p, v }) => `${v}  ${p.name}`)] });
        return { svg: el, marks, height: y0 + H + 28 };
      },
      table: () => [['Runde', ...st.players.map((p) => p.name)], ...series.map((e) => [e.round, ...e.totals])],
    });
  }

  /* ----- Ergebnis ----- */

  function papalInfo(s) {
    const w = s.players[s.winner];
    if (!w) return null;
    const k = nameKey(cleanName(w.name));
    const before = readHistory().filter((g) => g.id !== `g${s.startedAt}` && g.endedAt <= s.endedAt && g.winner !== null && nameKey(g.players[g.winner].name) === k).length;
    return { name: w.name, title: `${w.name} ${roman(before + 1)}.`, wins: before + 1, color: colorOf(w) };
  }

  function smoke(white) {
    return h('div', { class: `summary-smoke ${white ? 'is-white' : 'is-black'}`, 'aria-hidden': 'true' },
      svg('svg', { viewBox: '-20 -30 160 150', width: 160, height: 150 },
        PUFFS.map(([cx, cy, r], i) => svg('circle', { cx, cy, r, class: 'summary-puff', style: `--i:${i}` })),
        svg('path', { d: 'M50 120V84h20v36z', class: 'summary-chimney' }), svg('path', { d: 'M45 84l5-8h20l5 8z', class: 'summary-chimney-cap' }),
        svg('path', { d: 'M0 120 60 104l60 16z', class: 'summary-roof' })));
  }

  function clear() { observers.forEach((o) => o.disconnect()); observers = []; cardPromise = null; root.replaceChildren(); }

  function render() {
    clear();
    const s = game.state;
    if (s.phase !== 'ended' || !s.players.length) return;
    const st = computeStats(s), awards = computeAwards(s), papal = papalInfo(s), scores = scoresOf(s), rolls = rollsOf(s), series = scoreSeries(s);
    const btn = (cls, ic, label, onclick) => h('button', { class: `btn ${cls}`, type: 'button', onclick }, h('span', { class: 'summary-btn-icon', 'aria-hidden': 'true', html: ic }), h('span', {}, label));
    const swatch = (p) => h('i', { class: 'summary-swatch', style: { '--c': p.color.hex }, 'aria-hidden': 'true' });

    const hero = h('header', { class: `summary-hero${papal ? '' : ' is-empty'}`, style: papal ? { '--player': papal.color.hex, '--player-ink': papal.color.ink } : {} },
      smoke(!!papal),
      papal
        ? [h('p', { class: 'summary-latin' }, 'Habemus Papam'), h('h1', { class: papal.title.length > 14 ? 'is-long' : '' }, papal.title),
          h('p', { class: 'summary-sub' }, papal.wins === 1 ? `Der weiße Rauch steigt zum ersten Mal für ${papal.name}.` : `Der weiße Rauch steigt schon zum ${papal.wins}. Mal für ${papal.name}.`)]
        : [h('p', { class: 'summary-latin' }, 'Schwarzer Rauch'), h('h1', { class: 'is-long' }, 'Kein neuer Papst'),
          h('p', { class: 'summary-sub' }, 'Das Konklave endet ohne Sieger. Die Hochwürdigen Brüder müssen noch einmal ran.')]);
    const tile = (label, value) => h('div', { class: 'summary-tile' }, h('dt', {}, label), h('dd', {}, value));

    const cols = [
      ['Züge', (p) => p.turns], ['Zeit', (p) => formatMs(p.spentMs)], ['Pro Zug', (p) => (p.avgMs == null ? '–' : formatMs(p.avgMs))],
      ['Längster', (p) => (p.longestMs == null ? '–' : formatMs(p.longestMs))], ['Abgelaufen', (p) => p.timeouts],
      s.config.bonus && ['Gespart', (p) => formatMs(p.savedMs)], scores && ['Punkte', (p) => p.score],
    ].filter(Boolean);
    // Auf schmalen Displays wird jede Zeile zur Karte. Die Rollen erhalten dabei die Tabellen-Semantik.
    const table = h('table', { class: 'summary-table', role: 'table' },
      h('thead', { role: 'rowgroup' }, h('tr', { role: 'row' }, h('th', { scope: 'col', role: 'columnheader' }, 'Kardinal'), cols.map(([c]) => h('th', { scope: 'col', role: 'columnheader' }, c)))),
      h('tbody', { role: 'rowgroup' }, st.players.map((p) => h('tr', { role: 'row' }, h('th', { scope: 'row', role: 'rowheader' }, swatch(p), h('span', {}, p.name)),
        cols.map(([c, f]) => h('td', { 'data-label': c, role: 'cell' }, String(f(p))))))));

    root.append(h('div', { class: 'summary' },
      hero,
      h('div', { class: 'summary-actions' },
        btn('btn-primary', ICONS.again, 'Revanche', () => commands.run('rematch')),
        btn('', ICONS.hall, 'Neues Konklave', () => commands.run('newGame')),
        btn('btn-ghost', ICONS.share, 'Bild teilen', shareCard),
        btn('btn-ghost', ICONS.copy, 'Als Text kopieren', copyText)),
      h('dl', { class: 'summary-tiles' }, tile('Dauer', formatMs(st.durationMs)), tile('Runden', st.rounds), tile('Züge', st.turns), tile('Reine Bedenkzeit', formatMs(st.totalMs))),
      h('section', { 'aria-label': 'Auszeichnungen' }, h('h2', {}, 'Heiligsprechungen'),
        h('ul', { class: 'summary-awards' }, awards.map((a) => {
          const p = st.players[a.index];
          return h('li', { class: 'summary-award', style: { '--c': p.color.hex, '--c-ink': p.color.ink } },
            h('span', { class: 'summary-award-name' }, p.name), h('strong', {}, a.title), h('p', {}, a.why));
        }))),
      h('section', { 'aria-label': 'Alle Kardinäle' }, h('h2', {}, 'Alle Kardinäle'), h('div', { class: 'summary-card' }, table)),
      st.totalMs > 0 && h('section', { 'aria-label': 'Diagramme' }, h('h2', {}, 'Das Protokoll'),
        h('div', { class: 'summary-charts' }, h('div', { class: 'summary-col' }, turnsChart(st, s), rolls.length > 0 && diceChart(rolls)), h('div', { class: 'summary-col' }, shareChart(st), series.length > 1 && scoreChart(st, series))))));
    // Früh zeichnen, damit das Teilen direkt auf den Tipp folgen kann. Safari verlangt das.
    cardPromise = drawCard(s, st, awards, papal).catch((e) => { console.error('[summary] Karte', e); return null; });
  }

  function rematch() {
    const s = game.state;
    if (s.phase !== 'ended') return;
    game.start({ ...s.config, players: s.players.map(({ name, color }) => ({ name, color })) });
  }
  const ended = () => game.state.phase === 'ended';
  commands.register({ id: 'rematch', label: 'Revanche starten', phrases: ['revanche', 'noch einmal', 'nochmal'], enabled: ended, run: rematch });
  commands.register({ id: 'newGame', label: 'Neues Konklave vorbereiten', phrases: ['neues konklave', 'neues spiel'], enabled: ended, run: () => { game.reset(); window.scrollTo(0, 0); } });

  /* ----- Teilen ----- */

  async function drawCard(s, st, awards, papal) {
    const W = 1080, M = 80, css = getComputedStyle(document.body), v = (n) => css.getPropertyValue(n).trim();
    const display = v('--font-display') || 'serif', body = v('--font-body') || 'sans-serif';
    await Promise.allSettled([document.fonts?.load(`700 80px ${display}`), document.fonts?.load(`500 50px ${display}`), document.fonts?.load(`400 30px ${body}`), document.fonts?.load(`700 30px ${body}`)]);
    const listTop = 800, rowH = 118, H = listTop + st.players.length * rowH + 110;
    const canvas = h('canvas', { width: W, height: H }), c = canvas.getContext('2d');
    const put = (t, x, y, font, fill, align = 'left', max = W - 2 * M) => { c.textAlign = align; c.fillStyle = fill; const f = fitText(t, font, max, c); c.font = font; c.fillText(f, x, y); };
    const bg = papal?.color.hex ?? v('--surface-2'), ink = papal?.color.ink ?? v('--text');
    c.fillStyle = v('--bg'); c.fillRect(0, 0, W, H);
    // Fensterbogen in der Farbe des Siegers mit Lichtstrahlen
    c.save();
    c.beginPath(); c.moveTo(M, 610); c.lineTo(M, 440); c.ellipse(W / 2, 440, W / 2 - M, 370, 0, Math.PI, 0); c.lineTo(W - M, 610); c.closePath();
    c.fillStyle = bg; c.fill(); c.clip();
    c.globalAlpha = 0.09; c.fillStyle = ink;
    for (let i = 0; i < 18; i += 2) { const a = Math.PI + (i / 18) * Math.PI, b = a + Math.PI / 18; c.beginPath(); c.moveTo(W / 2, 610); c.lineTo(W / 2 + Math.cos(a) * 1200, 610 + Math.sin(a) * 1200); c.lineTo(W / 2 + Math.cos(b) * 1200, 610 + Math.sin(b) * 1200); c.fill(); }
    c.restore();
    // Schornstein mit Rauch wie auf dem Ergebnisbildschirm
    const at = (x, y) => [W / 2 + (x - 60) * 1.25, 250 + (y - 120) * 1.25];
    c.fillStyle = papal ? '#f7f3ea' : '#0d0908'; c.strokeStyle = 'rgb(60 40 30 / .22)'; c.lineWidth = 3;
    for (const [x, y, rad] of PUFFS) { c.beginPath(); c.arc(...at(x, y), rad * 1.25, 0, 7); c.fill(); c.stroke(); }
    for (const [fill, pts] of [['#8d4a32', [[50, 120], [50, 84], [70, 84], [70, 120]]], ['#c07a52', [[45, 84], [50, 76], [70, 76], [75, 84]]], ['#2a1a16', [[0, 120], [60, 104], [120, 120]]]]) {
      c.fillStyle = fill; c.beginPath(); pts.forEach(([x, y]) => c.lineTo(...at(x, y))); c.fill();
    }
    put(papal ? 'Habemus Papam' : 'Schwarzer Rauch', W / 2, 325, `500 56px ${display}`, ink, 'center');
    const title = papal?.title ?? 'Kein neuer Papst';
    const maxW = W - 2 * M - 80, wide = (x) => c.measureText(x).width > maxW;
    let size = 132, lines = [title];
    c.font = `700 ${size}px ${display}`;
    while (size > 84 && wide(title)) { size -= 4; c.font = `700 ${size}px ${display}`; }
    if (wide(title)) { // Lange Namen stehen in zwei Zeilen
      const words = title.split(/(?<=[\s-])/u);
      let cut = 1;
      for (let k = 1; k < words.length; k++) if (Math.abs(words.slice(0, k).join('').length - title.length / 2) < Math.abs(words.slice(0, cut).join('').length - title.length / 2)) cut = k;
      if (words.length > 1) lines = [words.slice(0, cut).join('').trim(), words.slice(cut).join('')];
      size = 72; c.font = `700 ${size}px ${display}`;
      while (size > 44 && lines.some(wide)) { size -= 4; c.font = `700 ${size}px ${display}`; }
    }
    lines.forEach((l, k) => put(l, W / 2, (lines.length > 1 ? 415 : 465) + k * size, `700 ${size}px ${display}`, ink, 'center', maxW));
    put(shortDate(s.endedAt), W / 2, 560, `400 32px ${body}`, ink, 'center');
    [['Dauer', formatMs(st.durationMs)], ['Runden', st.rounds], ['Züge', st.turns]].forEach(([l, x], i) => {
      const cx = M + (W - 2 * M) * (i + 0.5) / 3;
      put(String(x), cx, 700, `700 60px ${display}`, v('--text'), 'center', 300); put(l, cx, 742, `400 28px ${body}`, v('--muted'), 'center', 300);
    });
    const barMax = 250, maxShare = Math.max(...st.players.map((p) => p.share), 0.0001);
    st.players.forEach((p, i) => {
      const y = listTop + i * rowH, a = awards[i];
      c.fillStyle = v('--line'); c.fillRect(M, y, W - 2 * M, 2);
      c.fillStyle = p.color.hex; c.beginPath(); c.arc(M + 16, y + 48, 14, 0, 7); c.fill();
      put(p.name, M + 50, y + 60, `700 36px ${body}`, v('--text'), 'left', 540);
      put(p.score == null ? a.title : `${plural(p.score, 'Punkt', 'Punkte')}, ${a.title}`, M + 50, y + 98, `400 28px ${body}`, v('--muted'), 'left', 500);
      put(`${formatMs(p.spentMs)} Bedenkzeit`, W - M, y + 60, `400 28px ${body}`, v('--text'), 'right', 330);
      c.fillStyle = p.color.hex; const len = p.share / maxShare * barMax; if (len > 0) { c.fill(new Path2D(bar(W - M - barMax, y + 78, Math.max(4, len), 16))); }
    });
    put('Catan-Konklave-Timer', W / 2, H - 40, `500 30px ${display}`, v('--muted'), 'center');
    return new Promise((ok) => canvas.toBlob(ok, 'image/png'));
  }

  function download(blob, name) {
    const url = URL.createObjectURL(blob);
    const a = h('a', { href: url, download: name });
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10000);
  }
  const isoDay = (t) => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };

  async function shareCard() {
    const name = `konklave-${isoDay(game.state.endedAt)}.png`;
    const blob = await cardPromise;
    if (!blob) { ui.toast('Das Bild konnte nicht erstellt werden. Du kannst das Ergebnis als Text kopieren.', { ms: 4500 }); return; }
    const file = new File([blob], name, { type: 'image/png' });
    if (navigator.canShare?.({ files: [file] })) {
      try { await navigator.share({ files: [file], title: 'Catan-Konklave' }); return; }
      catch (e) { if (e.name === 'AbortError') return; }
    }
    download(blob, name);
    ui.toast('Das Bild wurde gespeichert.');
  }

  function resultText() {
    const s = game.state, st = computeStats(s), papal = papalInfo(s);
    return [papal ? `Habemus Papam: ${papal.title}` : 'Schwarzer Rauch: Das Konklave endet ohne neuen Papst.',
      `Catan am ${shortDate(s.endedAt)}, Dauer ${formatMs(st.durationMs)}, ${plural(st.rounds, 'Runde', 'Runden')}`, '',
      ...computeAwards(s).map((a) => {
        const p = st.players[a.index];
        return `${p.name}${p.score == null ? '' : ` (${plural(p.score, 'Punkt', 'Punkte')})`}, ${plural(p.turns, 'Zug', 'Züge')}, ${formatMs(p.spentMs)} Bedenkzeit. ${a.title}: ${a.why}`;
      })].join('\n');
  }

  async function copyText() {
    const t = resultText();
    let ok = false;
    try { await navigator.clipboard.writeText(t); ok = true; }
    catch { // Ohne HTTPS fehlt die moderne Zwischenablage.
      const area = h('textarea', { class: 'summary-offscreen', value: t, readOnly: true });
      document.body.append(area); area.select();
      try { ok = document.execCommand('copy'); } catch { /* unten gemeldet */ }
      area.remove();
    }
    ui.toast(ok ? 'Das Ergebnis liegt in der Zwischenablage.' : 'Der Browser hat das Kopieren blockiert.');
  }

  /* ----- Ruhmeshalle (Ansicht) ----- */

  function hallView() {
    const box = h('div', { class: 'summary-hall' });
    let shown = 15;
    const fileInput = h('input', { type: 'file', accept: '.json,application/json', hidden: true, onchange: async () => {
      const f = fileInput.files[0];
      fileInput.value = '';
      if (!f) return;
      try {
        if (f.size > FILE_MAX_BYTES) throw new Error('Die Datei ist zu groß.');
        const games = parseImport(await f.text());
        const old = readHistory(), merged = mergeHistory(old, games), ids = new Set(old.map((g) => g.id));
        const added = merged.filter((g) => !ids.has(g.id)).length;
        if (!writeHistory(merged)) return;
        paint(added ? `${plural(added, 'neues Spiel wurde', 'neue Spiele wurden')} übernommen.` : 'Die Datei enthielt keine neuen Spiele.');
      } catch (e) { paint(e.message, true); }
    } });

    /** Ersetzt den Knopf durch eine Rückfrage. */
    function ask(btn, question, yes) {
      const row = h('div', { class: 'summary-ask', role: 'group', 'aria-label': question }, h('span', {}, question),
        h('button', { class: 'btn btn-danger', type: 'button', onclick: yes }, 'Löschen'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { row.replaceWith(btn); btn.focus(); } }, 'Behalten'));
      btn.replaceWith(row);
      row.querySelector('.btn-ghost').focus();
    }

    function pastGame(g) {
      const w = g.players[g.winner];
      return h('details', { class: 'summary-past' },
        h('summary', {}, h('i', { class: 'summary-swatch', style: { '--c': w ? colorOf(w).hex : 'var(--line)' }, 'aria-hidden': 'true' }),
          h('span', { class: 'summary-past-name' }, w ? w.name : 'Kein Sieger'), h('span', { class: 'summary-past-date' }, shortDate(g.endedAt))),
        h('p', {}, `Dauer ${formatMs(g.endedAt - g.startedAt)}, ${plural(g.rounds, 'Runde', 'Runden')}`),
        h('ul', {}, g.players.map((p) => h('li', {}, h('i', { class: 'summary-swatch', style: { '--c': colorOf(p).hex }, 'aria-hidden': 'true' }),
          h('span', { class: 'summary-past-name' }, p.name), h('span', { class: 'summary-past-date' }, `${p.score == null ? '' : `${plural(p.score, 'Punkt', 'Punkte')}, `}${p.turns ? `${formatMs(p.spentMs / p.turns)} pro Zug` : 'kein Zug'}`)))),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: (e) => ask(e.currentTarget, 'Dieses Spiel löschen?', () => { if (writeHistory(readHistory().filter((x) => x.id !== g.id))) paint('Das Spiel wurde gelöscht.'); }) },
          h('span', { class: 'summary-btn-icon', 'aria-hidden': 'true', html: ICONS.trash }), h('span', {}, 'Spiel löschen')));
    }

    function paint(message = '', bad = false) {
      const list = readHistory(), names = leaderboard(list);
      box.replaceChildren(...[
        h('p', { class: `summary-msg${bad ? ' is-bad' : ''}`, role: 'status', hidden: !message }, message),
        !list.length && h('div', { class: 'summary-empty' }, h('span', { 'aria-hidden': 'true', html: ICONS.hall }), h('p', {}, 'Hier hängt noch kein Porträt. Beende ein Spiel, dann erscheint es in der Ruhmeshalle.')),
        list.length > 0 && h('ol', { class: 'summary-ranks' }, names.map((r) => h('li', {},
          h('span', { class: 'summary-rank-name' }, r.name),
          h('strong', {}, plural(r.wins, 'Sieg', 'Siege')),
          h('span', { class: 'summary-meter', 'aria-hidden': 'true' }, h('i', { style: { '--w': r.wins / r.games } })),
          h('span', { class: 'summary-rank-facts' }, `${plural(r.games, 'Spiel', 'Spiele')}, Siegquote ${percent(r.wins / r.games)}, ${r.turns ? `${formatMs(r.spentMs / r.turns)} pro Zug` : 'noch kein Zug'}`)))),
        list.length > 0 && h('h3', {}, 'Vergangene Spiele'),
        ...list.slice(0, shown).map(pastGame),
        list.length > shown && h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { shown += 30; paint(); } }, 'Ältere Spiele anzeigen'),
        h('div', { class: 'summary-hall-actions' },
          list.length > 0 && h('button', { class: 'btn', type: 'button', onclick: () => download(new Blob([JSON.stringify({ format: FILE_FORMAT, version: 1, games: readHistory() }, null, 2)], { type: 'application/json' }), `ruhmeshalle-${isoDay(Date.now())}.json`) }, 'Exportieren'),
          h('button', { class: 'btn', type: 'button', onclick: () => fileInput.click() }, 'Importieren'),
          list.length > 0 && h('button', { class: 'btn btn-ghost', type: 'button', onclick: (e) => ask(e.currentTarget, `Wirklich ${list.length === 1 ? 'das Spiel' : `alle ${list.length} Spiele`} löschen?`, () => { if (writeHistory([])) paint('Die Ruhmeshalle ist jetzt leer.'); }) }, 'Alles löschen')),
        fileInput,
      ].filter(Boolean));
      if (message) box.closest('.sheet-body')?.scrollTo?.(0, 0);
    }
    paint();
    return box;
  }
  ui.registerPanel({ id: 'hall', title: 'Ruhmeshalle', icon: ICONS.hall, order: 60, phases: ['setup', 'ended'], render: hallView });

  /* ----- Ereignisse ----- */

  bus.on('game:end', (s) => { record(s); render(); window.scrollTo(0, 0); if (s.winner == null) bus.emit('effect', { name: 'smoke-black' }); });
  bus.on('game:restore', (s) => { if (s.phase === 'ended') { record(s); render(); } });
  bus.on('players:changed', render);
  bus.on('game:start', clear);
  bus.on('game:reset', clear);
}
