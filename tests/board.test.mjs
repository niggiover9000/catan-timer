import test from 'node:test';
import assert from 'node:assert/strict';
import {
  SIZES, DEFAULT_OPTIONS, MAX_SEED, RESOURCES, getLayout, generateBoard, boardFromCode, encodeCode, decodeCode,
  violations, bestSpots, pips, sizeForPlayers, planBuild, whatCanIBuild,
} from '../app/js/features/board.js';

const tally = (list) => list.reduce((m, x) => { m[x] = (m[x] ?? 0) + 1; return m; }, {});
const OFF = { no68: false, noSame: false, no212: false, balanced: false };

test('Aufbau der Pläne stimmt', () => {
  for (const [size, hexes, coast, vertices] of [['base', 19, 30, 54], ['ext', 30, 38, 80]]) {
    const l = getLayout(size);
    assert.equal(l.hexes.length, hexes);
    assert.equal(l.coast.length, coast);
    assert.equal(l.vertices.size, vertices);
    const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);
    assert.equal(sum(SIZES[size].terrain), hexes);
    assert.equal(sum(SIZES[size].tokens), hexes - SIZES[size].terrain.wueste);
    for (const c of l.hexes) for (const j of c.neighbors) assert.ok(l.hexes[j].neighbors.includes(c.i));
  }
});

test('Anzahlen, Regeln und Häfen über viele Startwerte', () => {
  for (const size of ['base', 'ext']) for (const balanced of [true, false]) for (let k = 0; k < 400; k++) {
    const b = generateBoard({ size, seed: k * 7919, options: { ...DEFAULT_OPTIONS, balanced } });
    assert.equal(b.relaxed, false);
    assert.deepEqual(violations(b), []);
    assert.deepEqual(tally(b.hexes.map((x) => x.terrain)), SIZES[size].terrain);
    assert.deepEqual(tally(b.hexes.filter((x) => x.number).map((x) => x.number)), SIZES[size].tokens);
    assert.ok(b.hexes.every((x) => (x.terrain === 'wueste') === (x.number == null)));
    assert.deepEqual(tally(b.harbors.map((x) => x.kind)), SIZES[size].harbors);
    // Jeder Hafen liegt an der Küste und teilt keine Ecke mit einem anderen.
    const l = getLayout(size);
    for (const p of b.harbors) assert.equal(l.hexes[p.hex].across[p.side], -1);
    assert.equal(new Set(b.harbors.flatMap((p) => [p.a, p.b])).size, b.harbors.length * 2);
    assert.ok(b.rating.score >= 0 && b.rating.score <= 100);
  }
});

test('Abgeschaltete Regeln erlauben die Nachbarschaften wieder', () => {
  let hits = 0;
  for (let seed = 0; seed < 60; seed++) hits += violations({ ...generateBoard({ size: 'base', seed, options: OFF }), options: DEFAULT_OPTIONS }).length;
  assert.ok(hits > 20);
});

test('Ausgleich macht Pläne im Schnitt fairer', () => {
  const mean = (balanced) => Array.from({ length: 60 }, (_, seed) => generateBoard({ size: 'base', seed, options: { ...DEFAULT_OPTIONS, balanced } }).rating.score).reduce((a, b) => a + b) / 60;
  assert.ok(mean(true) > mean(false) + 10);
});

test('Gleicher Code ergibt denselben Plan', () => {
  for (const size of ['base', 'ext']) for (const seed of [0, 1, 123456, MAX_SEED - 1]) {
    const b = generateBoard({ size, seed, options: DEFAULT_OPTIONS });
    assert.deepEqual(boardFromCode(b.code), b);
    assert.deepEqual(boardFromCode(b.code.toLowerCase().replace('-', ' ')), b);
  }
  assert.notDeepEqual(generateBoard({ seed: 1 }).hexes, generateBoard({ seed: 2 }).hexes);
});

test('Tippfehler im Code fallen auf', () => {
  const code = encodeCode({ size: 'ext', options: OFF, seed: 987654 });
  assert.deepEqual(decodeCode(code), { size: 'ext', options: OFF, seed: 987654 });
  for (const bad of ['', null, 'ABC', 'UUUU-UUUU']) assert.equal(decodeCode(bad), null);
  for (let i = 0; i < 8; i++) {
    const c = [...code.replace('-', '')];
    c[i] = c[i] === '7' ? '8' : '7';
    assert.equal(decodeCode(c.join('')), null);
  }
});

test('Startplätze halten die Abstandsregel ein', () => {
  for (let seed = 0; seed < 50; seed++) {
    const b = generateBoard({ size: 'ext', seed }), l = getLayout('ext'), spots = bestSpots(b, 6);
    assert.equal(spots.length, 6);
    for (const s of spots) for (const t of spots) assert.ok(!l.vertices.get(s.key).adjacent.has(t.key));
    assert.equal(spots[0].pips, spots[0].fields.reduce((n, x) => n + pips(x.number), 0));
  }
});

test('Wahrscheinlichkeiten und Größe', () => {
  assert.equal(Array.from({ length: 11 }, (_, i) => pips(i + 2)).reduce((a, b) => a + b), 36);
  assert.deepEqual([0, 2, 4, 5, 6].map(sizeForPlayers), ['base', 'base', 'base', 'ext', 'ext']);
});

test('Baurechner: direkt, mit Tausch und mit Häfen', () => {
  const get = (have, ports) => Object.fromEntries(whatCanIBuild(have, ports).map((b) => [b.id, b]));
  assert.equal(get({ holz: 2, lehm: 3 }).strasse.direct, 2);
  assert.equal(get({ getreide: 2, erz: 3 }).stadt.direct, 1);
  // 4:1: fünf Holz ergeben eine Straße, vier reichen nicht.
  assert.equal(get({ holz: 5 }).strasse.max, 1);
  assert.equal(get({ holz: 4 }).strasse.max, 0);
  assert.equal(get({ holz: 4 }, ['any']).strasse.max, 1);
  assert.equal(get({ holz: 3 }, ['holz']).strasse.max, 1);
  assert.equal(get({ holz: 3 }, ['lehm']).strasse.max, 0);
  assert.deepEqual(planBuild({ holz: 5 }, { holz: 1, lehm: 1 }).trades, [{ give: 'holz', rate: 4, get: 'lehm' }]);
  // Karten für den Bau selbst werden nie weggetauscht.
  assert.equal(planBuild({ getreide: 5, erz: 2 }, { getreide: 2, erz: 3 }).ok, false);
  assert.equal(planBuild({ getreide: 6, erz: 2 }, { getreide: 2, erz: 3 }).ok, true);
});

test('Tauschplan stimmt mit vollständiger Suche überein', () => {
  const reach = (have, cost, rate) => {
    const seen = new Set(), todo = [have];
    while (todo.length) {
      const x = todo.pop(), key = x.join();
      if (seen.has(key)) continue;
      seen.add(key);
      if (x.every((n, i) => n >= cost[i])) return true;
      x.forEach((n, i) => { if (n >= rate[i]) x.forEach((_, j) => { if (j !== i) { const y = [...x]; y[i] -= rate[i]; y[j]++; todo.push(y); } }); });
    }
    return false;
  };
  let seed = 1; const rnd = (n) => { seed = (seed * 48271) % 2147483647; return seed % n; };
  for (let k = 0; k < 400; k++) {
    const have = RESOURCES.map(() => rnd(5));
    const ports = ['any', ...RESOURCES].filter(() => rnd(4) === 0);
    const rate = RESOURCES.map((r) => (ports.includes(r) ? 2 : ports.includes('any') ? 3 : 4));
    const obj = Object.fromEntries(RESOURCES.map((r, i) => [r, have[i]]));
    for (const b of whatCanIBuild(obj, ports)) assert.equal(b.max > 0, reach(have, RESOURCES.map((r) => b.cost[r] ?? 0), rate), JSON.stringify({ obj, ports, id: b.id }));
  }
});
