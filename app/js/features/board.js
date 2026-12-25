// Spielplan-Generator und Baukosten-Tafel.
// Teil 1 ist reine Logik ohne DOM (siehe tests/board.test.mjs), Teil 2 zeichnet, Teil 3 baut die Panels.

/* ------------------------------------------------------------------ */
/* 1. Logik                                                            */
/* ------------------------------------------------------------------ */

export const RESOURCES = ['holz', 'lehm', 'wolle', 'getreide', 'erz'];
export const RESOURCE_LABEL = { holz: 'Holz', lehm: 'Lehm', wolle: 'Wolle', getreide: 'Getreide', erz: 'Erz' };
/** Gelände -> Rohstoff und Beschriftung */
export const TERRAIN = {
  wald: { label: 'Wald', resource: 'holz' },
  huegel: { label: 'Hügel', resource: 'lehm' },
  weide: { label: 'Weide', resource: 'wolle' },
  acker: { label: 'Acker', resource: 'getreide' },
  gebirge: { label: 'Gebirge', resource: 'erz' },
  wueste: { label: 'Wüste', resource: null },
};

export const SIZES = {
  base: {
    label: '3–4 Spieler', rows: [3, 4, 5, 4, 3],
    terrain: { wald: 4, weide: 4, acker: 4, huegel: 3, gebirge: 3, wueste: 1 },
    tokens: { 2: 1, 3: 2, 4: 2, 5: 2, 6: 2, 8: 2, 9: 2, 10: 2, 11: 2, 12: 1 },
    harbors: { any: 4, holz: 1, lehm: 1, wolle: 1, getreide: 1, erz: 1 },
  },
  ext: {
    label: '5–6 Spieler', rows: [3, 4, 5, 6, 5, 4, 3],
    terrain: { wald: 6, weide: 6, acker: 6, huegel: 5, gebirge: 5, wueste: 2 },
    tokens: { 2: 2, 3: 3, 4: 3, 5: 3, 6: 3, 8: 3, 9: 3, 10: 3, 11: 3, 12: 2 },
    // Die Erweiterung ergänzt einen 3:1-Hafen und einen Wollhafen.
    harbors: { any: 5, holz: 1, lehm: 1, wolle: 2, getreide: 1, erz: 1 },
  },
};
export const DEFAULT_OPTIONS = { no68: true, noSame: true, no212: true, balanced: true };
const OPTION_KEYS = ['no68', 'noSame', 'no212', 'balanced'];

/** Punkte auf dem Zahlenchip: Anzahl der Würfelkombinationen von 36. */
export const pips = (n) => (n >= 2 && n <= 12 ? 6 - Math.abs(7 - n) : 0);
export const sizeForPlayers = (n) => (n > 4 ? 'ext' : 'base');

/** mulberry32: kleiner Zufallsgenerator mit Startwert, liefert überall dieselbe Folge. */
export function createRng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function shuffle(list, rnd) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}
const expand = (counts) => Object.entries(counts).flatMap(([k, n]) => Array(n).fill(k));

// Ecken im Uhrzeigersinn ab Norden, in ganzzahligen Gittereinheiten (x: halbe Feldbreite, y: halbe Kantenlänge).
const CORNERS = [[0, -2], [1, -1], [1, 1], [0, 2], [-1, 1], [-1, -1]];
// Kante i liegt zwischen Ecke i und i+1. Nachbar über diese Kante in axialen Koordinaten.
const DIRS = [[1, -1], [1, 0], [0, 1], [-1, 1], [-1, 0], [0, -1]];
export const EDGE_LABEL = ['oben rechts', 'rechts', 'unten rechts', 'unten links', 'links', 'oben links'];

const layouts = new Map();
/** Felder, Nachbarn, Kreuzungen und Küstenkanten eines Spielplans. */
export function getLayout(size) {
  if (layouts.has(size)) return layouts.get(size);
  const { rows } = SIZES[size];
  const mid = (rows.length - 1) / 2;
  const hexes = [];
  rows.forEach((len, row) => {
    const r = row - mid;
    const q0 = r <= 0 ? -mid - r : -mid;
    for (let col = 0; col < len; col++) {
      const q = q0 + col;
      hexes.push({ i: hexes.length, q, r, row, col, x: 2 * q + r, y: 3 * r });
    }
  });
  const at = new Map(hexes.map((c) => [`${c.q},${c.r}`, c.i]));
  const vertices = new Map();
  const edgeFrom = new Map();
  for (const c of hexes) {
    c.across = DIRS.map(([dq, dr]) => at.get(`${c.q + dq},${c.r + dr}`) ?? -1);
    c.neighbors = c.across.filter((n) => n >= 0);
    c.corners = CORNERS.map(([dx, dy]) => `${c.x + dx},${c.y + dy}`);
    c.corners.forEach((key, k) => {
      if (!vertices.has(key)) vertices.set(key, { key, x: c.x + CORNERS[k][0], y: c.y + CORNERS[k][1], hexes: [], adjacent: new Set() });
      vertices.get(key).hexes.push(c.i);
    });
    c.corners.forEach((key, k) => {
      const to = c.corners[(k + 1) % 6];
      vertices.get(key).adjacent.add(to); vertices.get(to).adjacent.add(key);
      if (c.across[k] < 0) edgeFrom.set(key, { hex: c.i, side: k, a: key, b: to });
    });
  }
  // Küste im Uhrzeigersinn ablaufen, Start an der linken Kante des ersten Feldes.
  const coast = [];
  let e = edgeFrom.get(hexes[0].corners[4]);
  do { coast.push(e); e = edgeFrom.get(e.b); } while (e !== coast[0]);
  const layout = { size, rows, hexes, vertices, coast };
  layouts.set(size, layout);
  return layout;
}

/* --- Code: 8 Zeichen = Größe+Regeln (1), Startwert (6), Prüfzeichen (1) --- */
const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
export const MAX_SEED = 2 ** 30;
const checkChar = (body) => ALPHABET[[...body].reduce((n, c, i) => n + ALPHABET.indexOf(c) * (2 * i + 1), 11) % 32];

export function encodeCode({ size, options, seed }) {
  const bits = (size === 'ext' ? 16 : 0) + OPTION_KEYS.reduce((n, k, i) => n + (options[k] ? 1 << i : 0), 0);
  let body = ALPHABET[bits];
  for (let i = 5; i >= 0; i--) body += ALPHABET[Math.floor(seed / 32 ** i) % 32];
  const all = body + checkChar(body);
  return `${all.slice(0, 4)}-${all.slice(4)}`;
}
/** Liest einen Code. Kleinbuchstaben, Leerzeichen und die Verwechsler O/0, I/L/1 sind erlaubt. null = ungültig. */
export function decodeCode(text) {
  const c = String(text ?? '').toUpperCase().replace(/[\s\-–—]/g, '').replace(/O/g, '0').replace(/[IL]/g, '1');
  if (c.length !== 8 || [...c].some((x) => !ALPHABET.includes(x)) || checkChar(c.slice(0, 7)) !== c[7]) return null;
  const bits = ALPHABET.indexOf(c[0]);
  const options = Object.fromEntries(OPTION_KEYS.map((k, i) => [k, !!(bits & (1 << i))]));
  const seed = [...c.slice(1, 7)].reduce((n, x) => n * 32 + ALPHABET.indexOf(x), 0);
  return { size: bits & 16 ? 'ext' : 'base', options, seed };
}

const isRed = (n) => n === 6 || n === 8;
/** Dürfen diese beiden Zahlen nebeneinander liegen? */
export function pairAllowed(a, b, o) {
  if (o.no68 && isRed(a) && isRed(b)) return false;
  if (o.noSame && a === b) return false;
  if (o.no212 && ((a === 2 && b === 12) || (a === 12 && b === 2))) return false;
  return true;
}

function placeTokens(layout, land, counts, options, rnd, attempts = 300) {
  const all = expand(counts).map(Number);
  // Schwierige Zahlen zuerst: 6 und 8, dann 2 und 12.
  const rank = (n) => (isRed(n) ? 0 : n === 2 || n === 12 ? 1 : 2);
  for (let t = 0; t < attempts; t++) {
    const tokens = shuffle(all, rnd).sort((a, b) => rank(a) - rank(b));
    const out = Array(layout.hexes.length).fill(null);
    const free = new Set(land);
    const ok = tokens.every((n) => {
      const fit = [...free].filter((i) => layout.hexes[i].neighbors.every((j) => out[j] == null || pairAllowed(n, out[j], options)));
      if (!fit.length) return false;
      const i = fit[Math.floor(rnd() * fit.length)];
      out[i] = n; free.delete(i);
      return true;
    });
    if (ok) return { numbers: out, relaxed: false };
  }
  const out = Array(layout.hexes.length).fill(null);
  shuffle(all, rnd).forEach((n, k) => { out[land[k]] = n; });
  return { numbers: out, relaxed: true };
}

// Hafenplätze des Grundspiel-Rahmens (Abstände 3-4-3). Der Rahmen passt auch um eine Ecke gedreht.
const BASE_HARBORS = [1, 4, 8, 11, 14, 18, 21, 24, 28];
function placeHarbors(layout, counts, rnd) {
  const n = layout.coast.length;
  const kinds = shuffle(expand(counts), rnd);
  const offset = layout.size === 'base' ? (rnd() < 0.5 ? 0 : 5) : Math.floor(rnd() * n);
  return kinds.map((kind, i) => {
    const slot = (layout.size === 'base' ? BASE_HARBORS[i] : Math.floor((i * n) / kinds.length)) + offset;
    const { hex, side, a, b } = layout.coast[slot % n];
    return { kind, hex, side, a, b, slot: slot % n };
  });
}

/** Mittlere Punkte je Rohstoff, Streuung und ein Fairness-Wert von 0 bis 100. */
export function rateBoard(layout, terrains, numbers) {
  const by = Object.fromEntries(RESOURCES.map((r) => [r, { fields: 0, pips: 0 }]));
  let total = 0, land = 0;
  terrains.forEach((t, i) => {
    const r = TERRAIN[t].resource;
    if (!r) return;
    by[r].fields++; by[r].pips += pips(numbers[i]);
    total += pips(numbers[i]); land++;
  });
  const mean = total / land;
  const spread = RESOURCES.reduce((n, r) => n + Math.abs(by[r].pips / by[r].fields - mean), 0) / 5 / mean;
  // Wie ungleich sind die Kreuzungen im Inneren?
  const sums = [...layout.vertices.values()].filter((v) => v.hexes.length === 3).map((v) => v.hexes.reduce((n, i) => n + pips(numbers[i]), 0));
  const avg = sums.reduce((a, b) => a + b, 0) / sums.length;
  const uneven = Math.sqrt(sums.reduce((n, x) => n + (x - avg) * (x - avg), 0) / sums.length) / avg;
  let pairs = 0, same = 0;
  for (const c of layout.hexes) for (const j of c.neighbors) if (j > c.i) { pairs++; if (terrains[j] === terrains[c.i]) same++; }
  const cluster = same / pairs;
  const raw = 100 - 110 * spread - 90 * Math.max(0, uneven - 0.12) - 90 * cluster;
  return { score: Math.max(0, Math.min(100, Math.round(raw))), raw, by, mean, spread, uneven, cluster };
}

/** Erzeugt einen Plan. Gleiche Werte für size, options und seed ergeben immer denselben Plan. */
export function generateBoard({ size = 'base', options = DEFAULT_OPTIONS, seed = 0 } = {}) {
  const spec = SIZES[size];
  const layout = getLayout(size);
  const rnd = createRng(Math.imul(seed + 1, 0x9e3779b1));
  let best = null;
  for (let t = 0; t < (options.balanced ? 40 : 1); t++) {
    const terrains = shuffle(expand(spec.terrain), rnd);
    const land = terrains.flatMap((x, i) => (x === 'wueste' ? [] : [i]));
    const { numbers, relaxed } = placeTokens(layout, land, spec.tokens, options, rnd);
    const rating = rateBoard(layout, terrains, numbers);
    const rank = rating.raw - (relaxed ? 1000 : 0);
    if (!best || rank > best.rank) best = { rank, terrains, numbers, relaxed, rating };
  }
  const harbors = placeHarbors(layout, spec.harbors, rnd);
  return {
    size, options: { ...options }, seed, code: encodeCode({ size, options, seed }),
    hexes: layout.hexes.map((c, i) => ({ i, q: c.q, r: c.r, row: c.row, col: c.col, terrain: best.terrains[i], number: best.numbers[i], robber: i === best.terrains.indexOf('wueste') })),
    harbors, rating: best.rating, relaxed: best.relaxed,
  };
}
export const boardFromCode = (text) => { const d = decodeCode(text); return d && generateBoard(d); };

/** Alle Verstöße gegen die gewählten Regeln, für Tests und Kontrolle. */
export function violations(board) {
  const { hexes } = getLayout(board.size);
  const out = [];
  for (const c of hexes) for (const j of c.neighbors) {
    const a = board.hexes[c.i].number, b = board.hexes[j].number;
    if (j > c.i && a && b && !pairAllowed(a, b, board.options)) out.push([c.i, j]);
  }
  return out;
}

/** Gute erste Siedlungsplätze: Punkte der Zahlen, verschiedene Rohstoffe und Häfen. Die Abstandsregel ist eingehalten. */
export function bestSpots(board, count = 6) {
  const layout = getLayout(board.size);
  const harborAt = new Map(board.harbors.flatMap((p) => [[p.a, p.kind], [p.b, p.kind]]));
  const all = [...layout.vertices.values()].map((v) => {
    const fields = v.hexes.map((i) => board.hexes[i]).filter((x) => x.number);
    const sum = fields.reduce((n, x) => n + pips(x.number), 0);
    const kinds = new Set(fields.map((x) => TERRAIN[x.terrain].resource));
    const harbor = harborAt.get(v.key) ?? null;
    const bonus = !harbor ? 0 : harbor === 'any' ? 1 : kinds.has(harbor) ? 1.5 : 0.5;
    return { key: v.key, x: v.x, y: v.y, fields, pips: sum, variety: kinds.size, harbor, score: sum + kinds.size + bonus };
  }).sort((a, b) => b.score - a.score || b.pips - a.pips || a.y - b.y || a.x - b.x);
  const out = [], blocked = new Set();
  for (const v of all) {
    if (out.length >= count) break;
    if (blocked.has(v.key)) continue;
    out.push(v); blocked.add(v.key);
    layout.vertices.get(v.key).adjacent.forEach((k) => blocked.add(k));
  }
  return out;
}

/* --- Baukosten --- */
export const BUILDS = [
  { id: 'strasse', label: 'Straße', cost: { holz: 1, lehm: 1 }, note: 'Die längste Handelsstraße bringt 2 Siegpunkte.' },
  { id: 'siedlung', label: 'Siedlung', cost: { holz: 1, lehm: 1, wolle: 1, getreide: 1 }, note: 'Sie zählt 1 Siegpunkt.' },
  { id: 'stadt', label: 'Stadt', cost: { getreide: 2, erz: 3 }, note: 'Sie ersetzt eine Siedlung und zählt 2 Siegpunkte.' },
  { id: 'karte', label: 'Entwicklungskarte', cost: { wolle: 1, getreide: 1, erz: 1 }, note: 'Die größte Rittermacht bringt 2 Siegpunkte.' },
];

/** Tauschkurs je Rohstoff: 4, mit 3:1-Hafen 3, mit passendem Rohstoffhafen 2. harbors: Liste aus 'any' und Rohstoffen. */
export const tradeRate = (res, harbors = []) => (harbors.includes(res) ? 2 : harbors.includes('any') ? 3 : 4);

/**
 * Plan, um `times`-mal zu bauen. Getauscht wird nur, was nach dem Bau übrig wäre.
 * Rückgabe: {ok, trades:[{give, rate, get}], short: Karten, die auch nach allen Tauschgeschäften fehlen}
 */
export function planBuild(have, cost, harbors = [], times = 1) {
  const missing = [], spare = {};
  for (const r of RESOURCES) {
    const diff = (have[r] ?? 0) - (cost[r] ?? 0) * times;
    for (let i = diff; i < 0; i++) missing.push(r);
    spare[r] = Math.max(0, diff);
  }
  const trades = [];
  for (const get of missing) {
    // Der günstigste Kurs zuerst, bei Gleichstand vom größten Vorrat.
    const give = RESOURCES.filter((r) => spare[r] >= tradeRate(r, harbors))
      .sort((a, b) => tradeRate(a, harbors) - tradeRate(b, harbors) || spare[b] - spare[a])[0];
    if (!give) break;
    spare[give] -= tradeRate(give, harbors);
    trades.push({ give, rate: tradeRate(give, harbors), get });
  }
  return { ok: trades.length === missing.length, trades, short: missing.slice(trades.length), missing };
}

/** Wie oft ein Bau ohne Tausch und mit Tausch möglich ist. */
export function whatCanIBuild(have, harbors = []) {
  return BUILDS.map((b) => {
    const direct = Math.min(...Object.entries(b.cost).map(([r, n]) => Math.floor((have[r] ?? 0) / n)));
    let max = direct;
    while (planBuild(have, b.cost, harbors, max + 1).ok) max++;
    const next = planBuild(have, b.cost, harbors, direct + 1);
    return { ...b, direct, max, plan: next };
  });
}

/* ------------------------------------------------------------------ */
/* 2. Zeichnungen: Glasfenster aus Farbscherben mit Bleiruten           */
/* ------------------------------------------------------------------ */

const S = 100, W = Math.sqrt(3) / 2 * S;
const px = (v) => ({ x: v.x * W, y: v.y * S / 2 });
const HEX = CORNERS.map(([x, y]) => [x * W, y * S / 2]);
const f = (n) => Math.round(n * 10) / 10;
const pts = (list) => list.map(([x, y]) => `${f(x)},${f(y)}`).join(' ');
const poly = (list, fill, extra = '') => `<polygon points="${pts(list)}" fill="${fill}" ${extra}/>`;

/** Grundglas: sechs Scherben um einen leicht verschobenen Mittelpunkt. */
function shards(rnd, colors) {
  const c = [(rnd() - 0.5) * 50, -30 + (rnd() - 0.5) * 40];
  const turn = Math.floor(rnd() * colors.length);
  return HEX.map((p, i) => poly([p, HEX[(i + 1) % 6], c], colors[(i + turn) % colors.length])).join('');
}
function pine(x, y, k) {
  const tier = (top, w, h) => poly([[x, y - top], [x, y - top + h], [x - w, y - top + h]], '#5f9a56') + poly([[x, y - top], [x + w, y - top + h], [x, y - top + h]], '#1d4a31');
  return poly([[x - 5 * k, y - 14 * k], [x + 5 * k, y - 14 * k], [x + 5 * k, y], [x - 5 * k, y]], '#6b4327')
    + tier(42 * k, 27 * k, 32 * k) + tier(62 * k, 22 * k, 30 * k) + tier(82 * k, 16 * k, 28 * k);
}
function sheep(x, y, k, dir) {
  const p = (list) => list.map(([a, b]) => [x + a * k * dir, y + b * k]);
  return poly(p([[-14, 8], [-9, 8], [-9, 24], [-14, 24]]), '#3a2a22') + poly(p([[9, 8], [14, 8], [14, 24], [9, 24]]), '#3a2a22')
    + poly(p([[-24, 2], [-18, -12], [-4, -18], [0, 14], [-18, 13]]), '#fff6e2')
    + poly(p([[-4, -18], [12, -15], [21, -2], [16, 12], [0, 14]]), '#dccfb2')
    + poly(p([[17, -13], [31, -9], [31, 1], [22, 5], [16, -2]]), '#3a2a22');
}
function ear(x, y, k) {
  let out = `<path d="M${x} ${y}V${y - 72 * k}" fill="none" stroke="#7a4d10" stroke-width="4"/>`;
  for (let i = 0; i < 4; i++) {
    const t = y - (24 + i * 13) * k;
    out += poly([[x, t], [x - 13 * k, t - 8 * k], [x - 10 * k, t - 22 * k], [x, t - 10 * k]], '#ffe08a') + poly([[x, t], [x + 13 * k, t - 8 * k], [x + 10 * k, t - 22 * k], [x, t - 10 * k]], '#c07a16');
  }
  return out;
}
function peak(x, y, w, h) {
  const at = (t, side) => [x + side * w * t, y - h + h * t];
  return poly([[x, y - h], [x, y], [x - w, y]], '#c0bfb8') + poly([[x, y - h], [x + w, y], [x, y]], '#54575c')
    + poly([[x, y - h], at(0.36, -1), [x - w * 0.14, y - h * 0.72], [x, y - h * 0.55]], '#fffaf0')
    + poly([[x, y - h], at(0.36, 1), [x + w * 0.16, y - h * 0.7], [x, y - h * 0.55]], '#d3d6d6');
}
const ART = {
  wald: (r) => shards(r, ['#3c6f45', '#2f5f3d', '#4a7f4c']) + poly([[-90, 2], [-30, -10], [40, 0], [90, -8], [90, 100], [-90, 100]], '#24492f')
    + poly([[-90, 50], [0, 100], [90, 50], [60, 100], [-60, 100]], '#1b3a27') + pine(-27, -8, 0.82) + pine(29, -6, 0.86) + pine(-57, 18, 0.95) + pine(58, 20, 0.9) + pine(0, 4, 1.02),
  weide: (r) => shards(r, ['#cfe0a0', '#bfd68e', '#dce8b4']) + poly([[-90, -22], [-50, -40], [-5, -26], [0, 100], [-90, 100]], '#8fb452')
    + poly([[-5, -26], [45, -46], [90, -26], [90, 100], [0, 100]], '#a5c564') + poly([[-90, 26], [-20, 8], [40, 18], [90, 4], [90, 100], [-90, 100]], '#77a044')
    + sheep(-40, -26, 1.05, -1) + sheep(38, -36, 0.95, 1),
  acker: (r) => shards(r, ['#f3cf73', '#eec05a', '#f8dc92'])
    + poly([[-30, -26], [-22, -48], [0, -58], [22, -48], [30, -26]], '#e2622b')
    + [-7, -5, -3, -1, 1, 3, 5].map((k, i) => poly([[k * 8, -26], [(k + 2) * 8, -26], [(k + 2) * 34, 100], [k * 34, 100]], i % 2 ? '#d79b2a' : '#b9791b')).join('')
    + poly([[-90, -26], [-56, -26], [-238, 100]], '#d79b2a') + poly([[56, -26], [90, -26], [238, 100]], '#b9791b')
    + ear(-62, 34, 1) + ear(62, 34, 1),
  huegel: (r) => {
    let out = shards(r, ['#e39a66', '#d98a55', '#ecab78']) + poly([[-90, 0], [-45, -26], [0, -8], [50, -30], [90, -4], [90, 100], [-90, 100]], '#8c3a20')
      + poly([[-90, 40], [0, 14], [90, 40], [0, 100]], '#a5482a');
    const tone = ['#c9603a', '#b34d2b', '#d97a4e'];
    [4, 3, 2].forEach((n, row) => {
      for (let i = 0; i < n; i++) { const x = (i - n / 2) * 34, y = -10 - row * 20; out += poly([[x, y - 20], [x + 34, y - 20], [x + 34, y], [x, y]], tone[Math.floor(r() * 3)]); }
    });
    return out;
  },
  gebirge: (r) => shards(r, ['#d9b98f', '#cba67c', '#e4caa4']) + peak(-44, 24, 44, 78) + peak(46, 26, 42, 72) + peak(2, 34, 50, 116)
    + poly([[-90, 20], [-30, 34], [0, 22], [40, 36], [90, 18], [90, 100], [-90, 100]], '#45474b'),
  wueste: (r) => shards(r, ['#f0dfb6', '#ead3a0', '#f6e9c9']) + poly([[22, -46], [36, -62], [54, -62], [66, -46], [54, -32], [36, -32]], '#e2622b')
    + poly([[-90, -6], [-40, -34], [20, 0], [90, -20], [90, 100], [-90, 100]], '#d3b26f') + poly([[-40, -34], [20, 0], [-10, 40], [-90, 70], [-90, 40]], '#e2c78a')
    + poly([[-90, 54], [10, 30], [90, 44], [90, 100], [-90, 100]], '#c09a55'),
};
/** Der Räuber beginnt in der (ersten) Wüste. */
const ROBBER = poly([[-22, 66], [-13, 24], [13, 24], [22, 66]], '#2c211d') + poly([[-15, 8], [0, -8], [15, 8], [11, 24], [-11, 24]], '#43332c');

const ICON = {
  holz: '<path d="M4 15.5h13.5M4 9.2h13.5" stroke="#6b3f1d" stroke-width="5.4" stroke-linecap="round"/><path d="M8.5 5.2h9" stroke="#8d5a2c" stroke-width="4.6" stroke-linecap="round"/><circle cx="18" cy="15.5" r="2.9" fill="#e0ad72"/><circle cx="18" cy="9.2" r="2.6" fill="#e0ad72"/><circle cx="18" cy="15.5" r="1.1" fill="#6b3f1d"/><circle cx="18" cy="9.2" r="1" fill="#6b3f1d"/>',
  lehm: '<path d="M2 14h9.4v6H2zM12.6 14H22v6h-9.4z" fill="#a8431f"/><path d="M7.3 6.8h9.4v6H7.3z" fill="#d06a3c"/>',
  wolle: '<path d="M8 16v5M15 16v5" stroke="#33241d" stroke-width="2.2"/><path d="M3 11.5 5.5 7l5-2 5.500 1.500 2.500 4.500-1.500 5-5 1.500-7-.5z" fill="#fff6e2" stroke="#8f7d62" stroke-width="1"/><path d="m16 6.500 5.500 1.500.5 4-3.500 1.500-3-3z" fill="#33241d"/>',
  getreide: '<path d="M12 22V6" stroke="#8a5a12" stroke-width="1.8"/><path d="M12 8 9.500 5 12 1.500 14.500 5zM12 12.500 6.500 10.800 6 6.500 11 8.500zM12 12.500l5.500-1.700.5-4.300-5 2zM12 17.500l-5.500-1.700-.5-4.300 5 2zM12 17.500l5.500-1.700.5-4.300-5 2z" fill="#d6951c"/>',
  erz: '<path d="M2.500 16 6 7.500 11 4l-1 9z" fill="#aab0b3"/><path d="m11 4 7 3 3.500 8-7 1L10 13z" fill="#7a8186"/><path d="m2.500 16 7.500-3 4.500 3 7-1-4 5H6z" fill="#4d5358"/>',
};
/** Rohstoff-Icon als SVG-Text. */
const icon = (res, size = 24) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" aria-hidden="true">${ICON[res]}</svg>`;
const line = (d, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const UI_ICON = {
  board: line('<path d="M12 2.500 16 4.800v4.600l-4 2.300-4-2.300V4.800zM8 9.400l4 2.300v4.600l-4 2.300-4-2.300v-4.600zM16 9.400l4 2.300v4.600l-4 2.300-4-2.300"/>'),
  costs: line('<path d="M3 20V11l5-4 5 4v9zM13 20h8v-6h-8M6.500 20v-4h3v4"/>'),
  grow: line('<path d="M14 4h6v6M10 20H4v-6M20 4l-7 7M4 20l7-7"/>'),
  back: line('<path d="M9 7 4 12l5 5M4 12h11a5 5 0 0 1 0 10h-1" transform="translate(0 -2)"/>'),
  star: line('<path d="m12 3 2.700 5.700 6.300.8-4.600 4.300 1.200 6.200L12 17l-5.600 3 1.200-6.200L3 9.500l6.300-.8z"/>'),
  share: line('<path d="M12 15V3M8 7l4-4 4 4M5 12v8h14v-8"/>'),
  left: line('<path d="m15 5-7 7 7 7"/>'), right: line('<path d="m9 5 7 7-7 7"/>'), close: line('<path d="M5 5l14 14M19 5 5 19"/>'),
  strasse: '<svg viewBox="0 0 48 32" aria-hidden="true"><path d="M5 22 36 6l7 4-31 17z" fill="currentColor"/><path d="m5 22 7 5v3l-7-5zM12 27l31-17v3L12 30z" fill="currentColor" opacity=".55"/></svg>',
  siedlung: '<svg viewBox="0 0 48 32" aria-hidden="true"><path d="M12 15 22 5l10 10v14H12z" fill="currentColor"/><path d="m22 5 6-2 10 10v14l-6 2V15z" fill="currentColor" opacity=".55"/></svg>',
  stadt: '<svg viewBox="0 0 48 32" aria-hidden="true"><path d="M4 16h14V9l8-7 8 7v20H4z" fill="currentColor"/><path d="m26 2 6-1 9 7v19l-7 2V9z" fill="currentColor" opacity=".55"/></svg>',
  karte: '<svg viewBox="0 0 48 32" aria-hidden="true"><path d="m21 5 15-3 5 24-15 3z" fill="currentColor" opacity=".55"/><rect x="11" y="4" width="17" height="25" rx="2" fill="currentColor"/><path d="m19.500 10 1.900 4 4.300.5-3.200 3 .9 4.300-3.900-2.200-3.900 2.200.9-4.300-3.200-3 4.300-.5z" fill="var(--bg)"/></svg>',
};

let clipId = 0;
/** Zeichnet den Plan als SVG-Text. Enthält nur Werte aus dem Generator. */
function boardSvg(board, { spots = [] } = {}) {
  const layout = getLayout(board.size);
  const id = `bd-clip-${++clipId}`;
  const c = layout.hexes.map(px);
  const all = [...layout.vertices.values()].map(px);
  const m = 92;
  const x0 = Math.min(...all.map((p) => p.x)) - m, x1 = Math.max(...all.map((p) => p.x)) + m;
  const y0 = Math.min(...all.map((p) => p.y)) - m, y1 = Math.max(...all.map((p) => p.y)) + m;
  const outline = `M${layout.coast.map((e) => { const p = px(layout.vertices.get(e.a)); return `${f(p.x)} ${f(p.y)}`; }).join('L')}Z`;

  const harbors = board.harbors.map((p, i) => {
    const a = px(layout.vertices.get(p.a)), b = px(layout.vertices.get(p.b)), o = c[p.hex];
    const mx = (a.x + b.x) / 2, my = (a.y + b.y) / 2;
    const nx = (mx - o.x) / W, ny = (my - o.y) / W;
    const x = mx + nx * 46, y = my + ny * 46;
    const jetty = [a, b].map((v) => `<path class="bd-jetty" d="M${f(v.x)} ${f(v.y)}L${f(x)} ${f(y)}"/>`).join('');
    const face = p.kind === 'any'
      ? '<text class="bd-port-any" y="11">3:1</text>'
      : `<g transform="translate(-20 -33) scale(1.65)" fill="none">${ICON[p.kind]}</g><text class="bd-port-num" y="27">2:1</text>`;
    return `<g class="bd-harbor" style="--d:${900 + i * 45}ms">${jetty}<g transform="translate(${f(x)} ${f(y)})"><circle class="bd-port" r="36"/>${face}</g></g>`;
  }).join('');

  const hexes = board.hexes.map((hx, i) => {
    const rnd = createRng(board.seed * 31 + i * 977);
    const d = Math.round(Math.hypot(c[i].x, c[i].y) * 1.1);
    let token = '';
    if (hx.number) {
      const n = pips(hx.number);
      token = `<g transform="translate(0 38)"><g class="bd-token${isRed(hx.number) ? ' is-red' : ''}" style="--d:${d + 420}ms"><circle r="39"/><text y="9">${hx.number}</text>`
        + Array.from({ length: n }, (_, k) => `<circle class="bd-pip" cx="${(k - (n - 1) / 2) * 10}" cy="23" r="3.900"/>`).join('') + '</g></g>';
    }
    return `<g class="bd-cell" data-i="${i}" data-row="${hx.row}" data-num="${hx.number ?? ''}" transform="translate(${f(c[i].x)} ${f(c[i].y)})"><g class="bd-hex" style="--d:${d}ms">`
      + `<g clip-path="url(#${id})" stroke="#1c120e" stroke-width="2.200" stroke-linejoin="round">${ART[hx.terrain](rnd)}${hx.robber ? ROBBER : ''}</g><polygon class="bd-lead" points="${pts(HEX)}"/></g>${token}<polygon class="bd-glow" points="${pts(HEX)}"/></g>`;
  }).join('');

  const marks = spots.map((v, i) => {
    const p = px(v);
    return `<g transform="translate(${f(p.x)} ${f(p.y)})"><g class="bd-spot" style="--d:${i * 70}ms"><path d="M-25 27V-7L0-31 25-7V27Z"/><text y="18">${i + 1}</text></g></g>`;
  }).join('');

  return `<svg class="bd-svg" viewBox="${f(x0)} ${f(y0)} ${f(x1 - x0)} ${f(y1 - y0)}" role="img" aria-label="Spielplan ${board.code} für ${SIZES[board.size].label}. Eine Beschreibung steht unter Plan als Text.">`
    + `<defs><clipPath id="${id}"><polygon points="${pts(HEX)}"/></clipPath></defs>`
    + `<path class="bd-shore" d="${outline}"/><path class="bd-sea" d="${outline}"/><path class="bd-wave" d="${outline}"/>`
    + `<g class="bd-harbors">${harbors}</g>${hexes}<g class="bd-spots">${marks}</g></svg>`;
}

/** Kleine Vorschau ohne Bilder für die Favoriten. */
function thumbSvg(board) {
  const color = { wald: '#2f5f3d', weide: '#9fc05e', acker: '#dfa532', huegel: '#b9532f', gebirge: '#8d9094', wueste: '#ead3a0' };
  const layout = getLayout(board.size);
  const w = Math.max(...layout.hexes.map((c) => Math.abs(px(c).x))) + W + 4, t = Math.max(...layout.hexes.map((c) => Math.abs(px(c).y))) + S + 4;
  return `<svg viewBox="${f(-w)} ${f(-t)} ${f(2 * w)} ${f(2 * t)}" aria-hidden="true">${board.hexes.map((x, i) => {
    const p = px(layout.hexes[i]);
    return `<polygon transform="translate(${f(p.x)} ${f(p.y)})" points="${pts(HEX)}" fill="${color[x.terrain]}" stroke="#1c120e" stroke-width="9"/>`;
  }).join('')}</svg>`;
}

const harborText = (kind) => (kind === 'any' ? '3:1-Hafen' : `2:1-Hafen für ${RESOURCE_LABEL[kind]}`);
const fieldText = (x) => (x.number ? `${TERRAIN[x.terrain].label} ${x.number}` : `${TERRAIN[x.terrain].label}${x.robber ? ' mit Räuber' : ''}`);

/* ------------------------------------------------------------------ */
/* 3. Panels                                                           */
/* ------------------------------------------------------------------ */

export function init(app) {
  const { bus, storage, commands, game, ui, h } = app;
  const PHASES = ['setup', 'playing', 'paused'];
  const usable = () => PHASES.includes(game.state.phase);
  const svgBox = (cls, html) => h('span', { class: cls, 'aria-hidden': 'true', html });

  const prefs = { sizeMode: 'auto', options: { ...DEFAULT_OPTIONS }, spots: false, history: [], ...storage.get('board', {}) };
  let board = null;
  let offs = [];
  let refresh = null; // zeichnet das offene Panel neu

  const save = () => storage.set('board', { ...prefs, code: board?.code });
  const favs = () => storage.get('board.favorites', []);
  const playerCount = () => game.state.players.length || document.querySelectorAll('#setup-root .setup-list > li').length;
  const wantedSize = () => (prefs.sizeMode !== 'auto' ? prefs.sizeMode : sizeForPlayers(playerCount()));
  const newSeed = () => crypto.getRandomValues(new Uint32Array(1))[0] % MAX_SEED;

  function show(next, { remember = true } = {}) {
    if (remember && board && board.code !== next.code) prefs.history = [...prefs.history, board.code].slice(-15);
    board = next;
    save();
    refresh?.(true);
  }
  const create = (seed = newSeed()) => show(generateBoard({ size: wantedSize(), options: prefs.options, seed }));
  function load(code) {
    const d = decodeCode(code);
    if (!d) return false;
    prefs.options = d.options;
    if (d.size !== wantedSize()) prefs.sizeMode = d.size;
    show(generateBoard(d));
    return true;
  }
  function ensureBoard() {
    board ??= boardFromCode(prefs.code);
    if (!board || (prefs.sizeMode === 'auto' && playerCount() && board.size !== wantedSize())) create();
  }

  /* --- Vollbild mit Aufbauhilfe --- */
  function openFull() {
    if (document.querySelector('dialog.bd-full')) return;
    const rows = SIZES[board.size].rows.length;
    let step = -1; // -1: ganzer Plan, 0..rows-1: Reihe, rows: Häfen
    const stage = h('div', { class: 'bd-full-stage bd-still', html: boardSvg(board, { spots: prefs.spots ? bestSpots(board) : [] }) });
    const info = h('p', { class: 'bd-full-info', 'aria-live': 'polite' });
    const prev = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Vorheriger Schritt', onclick: () => go(-1), html: UI_ICON.left });
    const next = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Nächster Schritt', onclick: () => go(1), html: UI_ICON.right });
    function go(d) {
      step = Math.max(-1, Math.min(rows, step + d));
      stage.classList.toggle('is-step', step >= 0);
      stage.classList.toggle('is-ports', step === rows);
      stage.querySelectorAll('.bd-cell').forEach((c) => c.classList.toggle('is-on', Number(c.dataset.row) === step));
      prev.disabled = step < 0; next.disabled = step === rows;
      info.replaceChildren(...(step < 0 ? [h('strong', {}, `Plan ${board.code}`), h('span', {}, 'Mit den Pfeilen baut ihr Reihe für Reihe auf.')]
        : step === rows ? [h('strong', {}, 'Häfen'), h('span', {}, 'Legt zum Schluss die Häfen an die Küste.')]
          : [h('strong', {}, `Reihe ${step + 1} von ${rows}`), h('span', {}, board.hexes.filter((x) => x.row === step).map(fieldText).join(', '))]));
    }
    const dlg = h('dialog', { class: 'bd-full', 'aria-label': 'Spielplan im Vollbild' },
      h('button', { class: 'icon-btn bd-full-close', type: 'button', 'aria-label': 'Vollbild schließen', onclick: () => dlg.close(), html: UI_ICON.close }),
      stage, h('div', { class: 'bd-full-bar' }, prev, info, next));
    dlg.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); e.stopPropagation(); go(e.key === 'ArrowRight' ? 1 : -1); }
    });
    dlg.addEventListener('close', () => dlg.remove());
    document.body.append(dlg);
    go(0);
    dlg.showModal();
  }

  async function share() {
    const url = `${location.origin}${location.pathname}#plan=${board.code}`;
    if (navigator.share) {
      try { await navigator.share({ title: 'Catan-Spielplan', text: `Spielplan ${board.code}`, url }); return; } catch (e) { if (e.name === 'AbortError') return; }
    }
    try { await navigator.clipboard.writeText(url); ui.toast('Der Link zum Plan ist kopiert.'); } catch { ui.toast(`Der Code lautet ${board.code}.`, { ms: 6000 }); }
  }

  function flash(sum) {
    document.querySelectorAll(`.bd-cell[data-num="${Number(sum)}"]`).forEach((c) => {
      c.classList.remove('is-hit'); void c.getBoundingClientRect(); c.classList.add('is-hit');
    });
  }

  function renderBoard() {
    ensureBoard();
    const figure = h('div', { class: 'bd-figure' });
    const facts = h('div', { class: 'bd-facts' });
    const spotsBox = h('div', {}), textBox = h('div', {}), favBox = h('div', { class: 'bd-favs' });
    const backBtn = h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Vorheriger Plan', title: 'Vorheriger Plan', html: UI_ICON.back,
      onclick: () => { const code = prefs.history.pop(); if (code) { const d = decodeCode(code); prefs.options = d.options; if (d.size !== wantedSize()) prefs.sizeMode = d.size; show(generateBoard(d), { remember: false }); } } });
    const starBtn = h('button', { class: 'icon-btn bd-star', type: 'button', 'aria-label': 'Als Favorit merken', title: 'Favorit', html: UI_ICON.star, onclick: () => {
      const list = favs();
      storage.set('board.favorites', list.some((x) => x.code === board.code) ? list.filter((x) => x.code !== board.code) : [{ code: board.code, name: '' }, ...list].slice(0, 30));
      paintFavs();
    } });

    const sizeRow = h('div', { class: 'bd-seg', role: 'group', 'aria-label': 'Größe des Plans' },
      [['auto', 'Automatisch'], ['base', '3–4 Spieler'], ['ext', '5–6 Spieler']].map(([v, label]) =>
        h('button', { type: 'button', 'data-v': v, onclick: () => { prefs.sizeMode = v; if (board.size !== wantedSize()) create(); else { save(); paintControls(); } } }, label)));
    const optionRows = [
      ['no68', '6 und 8 liegen getrennt', 'Rote Zahlen berühren sich nie.'],
      ['noSame', 'Gleiche Zahlen liegen getrennt', 'Zwei gleiche Zahlen berühren sich nie.'],
      ['no212', '2 und 12 liegen getrennt', 'Die seltensten Zahlen berühren sich nie.'],
      ['balanced', 'Rohstoffe ausgleichen', 'Aus 40 Plänen wird der fairste genommen.'],
    ].map(([key, label, hint]) => h('div', { class: 'setting-row' }, h('label', { for: `bd-${key}` }, label, h('small', {}, hint)),
      h('input', { type: 'checkbox', class: 'switch', role: 'switch', id: `bd-${key}`, 'data-opt': key, onchange: (e) => {
        prefs.options = { ...prefs.options, [key]: e.target.checked }; create();
      } })));
    const spotSwitch = h('input', { type: 'checkbox', class: 'switch', role: 'switch', id: 'bd-spots', checked: prefs.spots, onchange: (e) => { prefs.spots = e.target.checked; save(); paint(false); } });

    const codeInput = h('input', { class: 'field', id: 'bd-code', placeholder: 'ABCD-1234', autocomplete: 'off', autocapitalize: 'characters', spellcheck: false, maxLength: 12, 'aria-describedby': 'bd-code-error', oninput: () => { codeError.textContent = ''; } });
    const codeError = h('p', { class: 'bd-error', id: 'bd-code-error', role: 'alert' });
    const codeForm = h('form', { class: 'bd-code-form', onsubmit: (e) => {
      e.preventDefault();
      if (load(codeInput.value)) { codeInput.value = ''; codeInput.blur(); figure.scrollIntoView({ block: 'nearest' }); } else codeError.textContent = 'Dieser Code passt zu keinem Plan. Prüfe bitte alle acht Zeichen.';
    } }, h('label', { for: 'bd-code' }, 'Code eines Plans eingeben'), h('div', {}, codeInput, h('button', { class: 'btn', type: 'submit' }, 'Laden')), codeError);

    function paintControls() {
      sizeRow.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.v === prefs.sizeMode)));
      root.querySelectorAll('[data-opt]').forEach((i) => { i.checked = !!prefs.options[i.dataset.opt]; });
      backBtn.disabled = !prefs.history.length;
    }
    function paintFavs() {
      const list = favs();
      const on = list.some((x) => x.code === board.code);
      starBtn.setAttribute('aria-pressed', String(on));
      starBtn.setAttribute('aria-label', on ? 'Favorit entfernen' : 'Als Favorit merken');
      favBox.replaceChildren(...(!list.length ? [h('p', { class: 'bd-muted' }, 'Tippe auf den Stern, um einen Plan zu behalten.')] : list.map((x) => {
        const b = boardFromCode(x.code);
        if (!b) return '';
        return h('div', { class: 'bd-fav' },
          h('button', { type: 'button', class: 'bd-fav-load', 'aria-label': `Plan ${x.name || x.code} laden`, html: thumbSvg(b), onclick: () => { load(x.code); figure.scrollIntoView({ block: 'nearest' }); } }),
          h('input', { class: 'field', value: x.name, placeholder: x.code, maxLength: 24, 'aria-label': `Name für Plan ${x.code}`, onchange: (e) => {
            storage.set('board.favorites', favs().map((y) => (y.code === x.code ? { ...y, name: e.target.value.trim() } : y)));
          } }),
          h('button', { type: 'button', class: 'icon-btn', 'aria-label': `Plan ${x.name || x.code} entfernen`, html: UI_ICON.close, onclick: () => {
            storage.set('board.favorites', favs().filter((y) => y.code !== x.code)); paintFavs();
          } }));
      })));
    }
    function paint(animate) {
      const spots = prefs.spots ? bestSpots(board) : [];
      figure.className = `bd-figure${animate ? '' : ' bd-still'}`;
      figure.innerHTML = boardSvg(board, { spots });
      figure.append(h('button', { type: 'button', class: 'bd-grow', 'aria-label': 'Plan im Vollbild zeigen', onclick: openFull }, svgBox('bd-grow-icon', UI_ICON.grow)));

      const { score, by } = board.rating;
      const max = Math.max(...RESOURCES.map((r) => by[r].pips / by[r].fields));
      facts.replaceChildren(
        h('div', { class: 'bd-score' }, h('strong', {}, String(score)), h('span', {}, 'von 100 Punkten für Fairness'), h('code', {}, board.code)),
        h('table', { class: 'bd-yield' }, h('caption', {}, 'So oft bringt ein Feld im Schnitt Ertrag, bezogen auf 36 Würfe'),
          h('tbody', {}, RESOURCES.map((r) => {
            const v = by[r].pips / by[r].fields;
            return h('tr', {}, h('th', { scope: 'row' }, svgBox('bd-ico', icon(r, 22)), RESOURCE_LABEL[r]),
              h('td', { class: 'bd-bar' }, h('i', { style: { '--v': v / max } })), h('td', {}, v.toFixed(1).replace('.', ',')));
          }))));

      spotsBox.replaceChildren(...(!prefs.spots ? [] : [h('ol', { class: 'bd-spotlist' }, spots.map((v) => h('li', {},
        h('span', {}, v.fields.map(fieldText).join(', ') + (v.harbor ? `, ${harborText(v.harbor)}` : '')), h('b', {}, `${v.pips} Punkte`)))),
      h('p', { class: 'bd-muted' }, 'Gezählt werden die Punkte unter den Zahlen. Verschiedene Rohstoffe und Häfen verbessern den Rang.')]));

      const coords = (i) => `Reihe ${board.hexes[i].row + 1}, Feld ${board.hexes[i].col + 1}`;
      textBox.replaceChildren(h('ol', {}, SIZES[board.size].rows.map((_, r) => h('li', {}, `Reihe ${r + 1}: ${board.hexes.filter((x) => x.row === r).map(fieldText).join(', ')}`))),
        h('ul', {}, board.harbors.map((p) => h('li', {}, `${harborText(p.kind)}: ${coords(p.hex)}, Seite ${EDGE_LABEL[p.side]}`))));
      paintControls(); paintFavs();
    }

    const root = h('div', { class: 'bd-root' }, h('div', { class: 'bd-grid' },
      h('div', { class: 'bd-main' }, figure,
        h('div', { class: 'bd-actions' }, h('button', { class: 'btn btn-primary', type: 'button', onclick: () => create() }, 'Neuer Plan'), backBtn, starBtn,
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Plan teilen', title: 'Teilen', html: UI_ICON.share, onclick: share }))),
      h('div', { class: 'bd-side' }, facts, sizeRow,
        h('section', {}, h('div', { class: 'setting-row' }, h('label', { for: 'bd-spots' }, 'Gute Startplätze zeigen', h('small', {}, 'Sechs starke Kreuzungen für die erste Siedlung.')), spotSwitch), spotsBox),
        h('details', {}, h('summary', {}, 'Regeln für den Plan'), optionRows),
        h('details', {}, h('summary', {}, 'Plan als Text'), textBox),
        h('details', {}, h('summary', {}, 'Favoriten und Code'), codeForm, favBox))));
    refresh = paint;
    offs.push(bus.on('dice:rolled', (e) => flash(e?.sum)));
    paint(true);
    return root;
  }

  ui.registerPanel({ id: 'board', title: 'Spielplan', icon: UI_ICON.board, order: 60, phases: PHASES, render: renderBoard,
    onClose: () => { offs.forEach((x) => x()); offs = []; refresh = null; } });

  /* --- Baukosten --- */
  const hand = Object.fromEntries(RESOURCES.map((r) => [r, 0]));
  let harbors = [];

  const costIcons = (cost) => Object.entries(cost).flatMap(([r, n]) => Array.from({ length: n }, () => svgBox('bc-card', icon(r, 26))));
  const costText = (cost) => Object.entries(cost).map(([r, n]) => `${n} ${RESOURCE_LABEL[r]}`).join(', ');
  function countList(list) {
    const n = {};
    list.forEach((r) => { n[r] = (n[r] ?? 0) + 1; });
    return costText(n);
  }

  function renderCosts() {
    const results = h('ul', { class: 'bc-results', 'aria-live': 'polite' });
    const steppers = h('div', { class: 'bc-hand' }, RESOURCES.map((r) => {
      const out = h('output', { 'aria-label': `${RESOURCE_LABEL[r]} auf der Hand` }, String(hand[r]));
      const step = (d) => { hand[r] = Math.max(0, Math.min(19, hand[r] + d)); out.textContent = hand[r]; paint(); };
      const el = h('div', { class: 'bc-step', 'data-res': r },
        h('button', { type: 'button', class: 'bc-plus', 'aria-label': `${RESOURCE_LABEL[r]} dazu`, onclick: () => step(1) }, svgBox('', icon(r, 34)), h('span', {}, RESOURCE_LABEL[r]), out),
        h('button', { type: 'button', class: 'bc-minus', 'aria-label': `${RESOURCE_LABEL[r]} weg`, onclick: () => step(-1) }, '−'));
      return el;
    }));
    const ports = h('div', { class: 'bc-ports', role: 'group', 'aria-label': 'Deine Häfen' }, ['any', ...RESOURCES].map((r) =>
      h('button', { type: 'button', class: 'bc-port', 'data-port': r, 'aria-label': harborText(r), onclick: () => {
        harbors = harbors.includes(r) ? harbors.filter((x) => x !== r) : [...harbors, r]; paint();
      } }, r === 'any' ? null : svgBox('', icon(r, 24)), r === 'any' ? '3:1' : '2:1')));

    function paint() {
      ports.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', String(harbors.includes(b.dataset.port))));
      steppers.querySelectorAll('.bc-step').forEach((s) => { s.classList.toggle('has', hand[s.dataset.res] > 0); s.querySelector('.bc-minus').disabled = !hand[s.dataset.res]; });
      results.replaceChildren(...whatCanIBuild(hand, harbors).map((b) => {
        const trade = b.max > b.direct;
        const state = b.direct ? 'yes' : trade ? 'trade' : 'no';
        const lines = [];
        if (b.direct) lines.push(b.direct === 1 ? 'Das kannst du sofort bauen.' : `Das kannst du ${b.direct}-mal sofort bauen.`);
        if (trade) {
          const t = {};
          b.plan.trades.forEach((x) => { const k = `${x.give}>${x.get}`; t[k] ??= { ...x, n: 0 }; t[k].n++; });
          const text = Object.values(t).map((x) => `${x.rate * x.n} ${RESOURCE_LABEL[x.give]} gegen ${x.n} ${RESOURCE_LABEL[x.get]}`).join(' und ');
          lines.push(`${b.direct ? 'Für einen weiteren Bau tauschst' : 'Vorher tauschst'} du ${text}.`);
        }
        if (state === 'no') lines.push(`Es ${b.plan.missing.length === 1 ? 'fehlt' : 'fehlen'} ${countList(b.plan.missing)}.`);
        return h('li', { class: `bc-result is-${state}` }, svgBox('bc-piece', UI_ICON[b.id]),
          h('div', {}, h('strong', {}, b.label), lines.map((l) => h('span', {}, l))),
          h('em', {}, { yes: 'Möglich', trade: 'Mit Tausch', no: 'Noch nicht' }[state]));
      }));
    }
    paint();

    const chances = h('table', { class: 'bc-chances' }, h('caption', {}, 'Wie oft fällt welche Zahl?'),
      h('thead', { class: 'bc-sr' }, h('tr', {}, ['Zahl', 'Häufigkeit', 'Wahrscheinlichkeit'].map((x) => h('th', { scope: 'col' }, x)))),
      h('tbody', {}, Array.from({ length: 11 }, (_, i) => i + 2).map((n) => {
        const ways = pips(n);
        return h('tr', { class: isRed(n) ? 'is-red' : n === 7 ? 'is-seven' : '' }, h('th', { scope: 'row' }, String(n)),
          h('td', { class: 'bc-bar' }, h('i', { style: { '--v': ways / 6 } }), h('span', {}, `${ways} von 36`)), h('td', {}, `${(ways / 36 * 100).toFixed(1).replace('.', ',')} %`));
      })));

    return h('div', { class: 'bc-root' },
      h('div', { class: 'bc-cards' }, BUILDS.map((b) => h('article', { class: 'bc-build' }, svgBox('bc-piece', UI_ICON[b.id]), h('h3', {}, b.label),
        h('div', { class: 'bc-cost', role: 'img', 'aria-label': costText(b.cost) }, costIcons(b.cost)),
        h('p', { class: 'bc-cost-text', 'aria-hidden': 'true' }, costText(b.cost)), h('p', { class: 'bd-muted' }, b.note)))),
      h('div', { class: 'bc-cols' },
        h('section', { class: 'bc-calc' }, h('div', { class: 'bc-calc-head' }, h('h3', {}, 'Was kann ich bauen?'),
          h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => {
            RESOURCES.forEach((r) => { hand[r] = 0; }); harbors = [];
            steppers.querySelectorAll('output').forEach((o) => { o.textContent = '0'; }); paint();
          } }, 'Leeren')),
        h('p', { class: 'bd-muted' }, 'Tippe deine Handkarten an. Ohne Hafen tauschst du 4:1 mit der Bank.'), steppers,
        h('p', { class: 'bc-label' }, 'Deine Häfen'), ports, results,
        h('p', { class: 'bd-muted' }, 'Jede Zeile rechnet mit allen Karten auf deiner Hand.')),
        h('section', {}, chances, h('p', { class: 'bd-muted' }, 'Bei einer 7 zieht der Räuber um. Wer mehr als sieben Karten hat, gibt die Hälfte ab und rundet dabei ab.'))));
  }
  ui.registerPanel({ id: 'costs', title: 'Baukosten', icon: UI_ICON.costs, order: 55, phases: PHASES, render: renderCosts });

  /* --- Befehle --- */
  commands.register({ id: 'board.open', label: 'Spielplan zeigen', phrases: ['spielplan', 'spielplan zeigen'], keys: ['k'], enabled: usable, run: () => ui.openPanel('board') });
  commands.register({ id: 'costs.open', label: 'Baukosten zeigen', phrases: ['baukosten', 'was kostet'], keys: ['b'], enabled: usable, run: () => ui.openPanel('costs') });
  commands.register({ id: 'board.new', label: 'Neuen Spielplan erzeugen', phrases: ['neuer plan', 'neuer spielplan'], enabled: () => usable() && !!refresh, run: () => create() });

  // Ein geteilter Link öffnet den Plan direkt.
  const openLink = () => {
    const code = /^#plan=([\w-]+)/.exec(location.hash)?.[1];
    if (!code) return;
    history.replaceState(null, '', location.pathname + location.search);
    if (!load(code)) ui.toast('Der Link enthält keinen gültigen Plan.');
    else if (usable()) ui.openPanel('board');
  };
  bus.on('ready', openLink);
  addEventListener('hashchange', openLink);
}
