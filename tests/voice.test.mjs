import test from 'node:test';
import assert from 'node:assert/strict';
import { createTracker, createClapDetector, tokenize } from '../app/js/features/voice-match.js';

const res = (...items) => items.map(([text, isFinal = false, confidence = 0.9]) =>
  Object.assign([].concat(text).map((transcript) => ({ transcript, confidence })), { isFinal }));

function make(opts = {}) {
  const st = { phase: 'playing' };
  const playing = () => st.phase === 'playing';
  const cmds = [
    { id: 'next', phrases: ['weiter', 'nächster', 'fertig'], enabled: playing },
    { id: 'undo', phrases: ['zurück', 'rückgängig'] },
    { id: 'pause', phrases: ['pause', 'stopp', 'stop'], enabled: playing },
    { id: 'resume', phrases: ['fortsetzen', 'weiterspielen', 'weiter'], enabled: () => st.phase === 'paused' },
    { id: 'addTime', phrases: ['mehr zeit', 'zeit dazu'] },
    { id: 'end', phrases: ['spiel beenden'] },
    { id: 'dice', phrases: ['würfeln'] },
  ];
  const tr = createTracker({ getCommands: () => cmds, getOptions: () => opts });
  const fired = [];
  let t = 10000;
  const poll = () => { const r = tr.poll(t); if (r) { fired.push(r.id); if (r.id === 'pause') st.phase = 'paused'; if (r.id === 'resume') st.phase = 'playing'; } };
  return {
    st, tr, fired,
    go(ms) { for (let i = 0; i < ms; i += 50) { t += 50; poll(); } },
    say(...items) { tr.feed(res(...items), t); poll(); },
    absorb(...items) { tr.absorb(res(...items), t); },
    end() { tr.endSession(t); poll(); },
    get t() { return t; },
  };
}
const once = (text, opts) => { const m = make(opts); m.say([text, true]); m.go(1000); return m.fired; };

test('Texte werden vereinheitlicht', () => {
  assert.deepEqual(tokenize('Zurück, Bitte!'), ['zuruck', 'bitte']);
  assert.deepEqual(tokenize('zurueck'), ['zuruck']);
  assert.deepEqual(tokenize('constructor'), ['constructor']);
});
test('Zwischenergebnis löst schnell aus und das Endergebnis nicht erneut', () => {
  const m = make();
  m.say(['weiter']); m.go(200);
  assert.deepEqual(m.fired, ['next']);
  m.go(3000); m.say(['Weiter.', true]); m.go(3000);
  assert.deepEqual(m.fired, ['next']);
});
test('Ein später korrigierter Text löst nicht doppelt aus', () => {
  const m = make();
  m.say(['weiter']); m.go(400); m.go(1700); m.say(['ja weiter', true]); m.go(1000);
  assert.deepEqual(m.fired, ['next']);
});
test('Zwei echte Befehle nacheinander zählen beide', () => {
  const m = make();
  m.say(['weiter', true]); m.go(2500); m.say(['weiter', true], ['weiter']); m.go(500);
  assert.deepEqual(m.fired, ['next', 'next']);
});
test('Android: gehäufte und wiederholte Endergebnisse', () => {
  const m = make();
  m.say(['weiter', true, 0]); m.go(300);
  m.say(['weiter', true, 0], ['weiter', true, 0]); m.go(1700);
  m.say(['weiter', true, 0], ['weiter', true, 0], ['weiter', true, 0.9]); m.go(300);
  m.say(['weiter', true, 0], ['weiter', true, 0], ['weiter', true, 0.9], ['weiter so', true, 0.9]); m.go(3000);
  assert.deepEqual(m.fired, ['next']);
});
test('iOS: ein einziges, immer länger werdendes Ergebnis', () => {
  const m = make();
  m.say(['ich nehme holz']); m.go(4000);
  m.say(['ich nehme holz weiter']); m.go(5000);
  m.say(['ich nehme holz weiter weiter']); m.go(5000);
  m.say(['ich nehme holz weiter weiter zurück']); m.go(5000);
  m.say(['ich nehme holz weiter weiter zurück', true]); m.go(2000);
  assert.deepEqual(m.fired, ['next', 'next', 'undo']);
});
test('Sperre von 1,5 Sekunden', () => {
  const m = make();
  m.say(['weiter', true]); m.go(700); m.say(['weiter', true], ['fertig', true]); m.go(3000);
  assert.deepEqual(m.fired, ['next']);
});
test('„weiter“ setzt nach einer Pause fort und wechselt nicht zusätzlich', () => {
  const m = make(); m.st.phase = 'paused';
  m.say(['weiter']); m.go(1600); m.say(['weiter', true]); m.go(500);
  assert.deepEqual(m.fired, ['resume']);
  m.go(2000); m.say(['weiter', true], ['weiter', true]);
  assert.deepEqual(m.fired, ['resume', 'next']);
});
test('Die längste Phrase gewinnt, auch getrennt geschrieben', () => {
  const m = make(); m.st.phase = 'paused';
  m.say(['weiter spielen', true]);
  assert.deepEqual(m.fired, ['resume']);
  assert.deepEqual(once('weiterspielen'), [null]);
  assert.deepEqual(once('Mehr Zeit bitte'), ['addTime']);
});
test('Kurze Äußerungen und Verhörer', () => {
  for (const t of ['Weiter!', 'okay weiter', 'weiter bitte', 'Weida', 'weitere', 'leiter', 'der Nächste', 'NÄCHSTER', 'naechster', 'ich bin fertig', 'weiter Anna']) assert.deepEqual(once(t), ['next'], t);
});
test('Normale Sätze lösen nicht aus', () => {
  for (const t of ['weiter nach Süden', 'und so weiter', 'bist du fertig', 'noch nicht weiter', 'wann geht es endlich weiter', 'ich baue da weiter an der Straße', 'die Leiter ist hoch', 'Weiterbildung', 'erweitert', 'Verlängerung', 'weitergehen']) assert.deepEqual(once(t), [], t);
});
test('Befehl am Satzende wirkt, mitten im laufenden Satz wartet er', () => {
  assert.deepEqual(once('ich tausche noch zwei Schafe und dann weiter'), ['next']);
  const m = make();
  m.say(['wir bauen dann diese Straße weiter']); m.go(400);
  m.say(['wir bauen dann diese Straße weiter nach Norden', true]); m.go(2000);
  assert.deepEqual(m.fired, []);
});
test('Geteilte Zwischenergebnisse gelten als ein Satz', () => {
  const m = make();
  m.say(['ich baue die lange Straße'], [' weiter nach Norden']); m.go(2000);
  assert.deepEqual(m.fired, []);
});
test('Zurück und Spiel beenden wirken nur allein oder mit Rufnamen', () => {
  for (const mode of ['normal', 'relaxed']) {
    for (const t of ['gib mir das zurück', 'ich will zurück', 'wir sollten das Spiel beenden']) assert.deepEqual(once(t, { mode }), [], t);
  }
  assert.deepEqual(once('zurück'), ['undo']);
  assert.deepEqual(once('Spiel beenden'), ['end']);
  assert.deepEqual(once('Konklave zurück'), ['undo']);
  const m = make(); m.say(['zurück']); m.go(500); m.say(['zurück an die Bank', true]); m.go(1000);
  assert.deepEqual(m.fired, []);
});
test('Streng verlangt den Rufnamen', () => {
  const o = { mode: 'strict' };
  assert.deepEqual(once('weiter', o), []);
  for (const t of ['Konklave weiter', 'Conclave, weiter', 'okay Konklave bitte weiter', 'Kon Klave weiter']) assert.deepEqual(once(t, o), ['next'], t);
  const m = make(o); m.say(['Konklave', true]); m.go(1000); m.say(['Konklave', true], ['weiter']); m.go(300);
  assert.deepEqual(m.fired, ['next']);
});
test('Locker findet den Befehl überall', () => {
  const o = { mode: 'relaxed' };
  assert.deepEqual(once('jetzt machen wir weiter mit dem Spiel hier', o), ['next']);
  assert.deepEqual(once('bitte nicht weiter jetzt sofort alle', o), []);
  assert.deepEqual(once('und so weiter', o), []);
});
test('Eigenes Wort', () => {
  assert.deepEqual(once('Habemus Papam', { customWord: 'habemus papam' }), ['next']);
  assert.deepEqual(once('Amen', { customWord: 'Amen' }), ['next']);
  assert.deepEqual(once('Amen', { customWord: '  ' }), []);
});
test('Alternativen zählen nur, wenn sie eindeutig sind', () => {
  assert.deepEqual(once(['Vita', 'weiter']), ['next']);
  assert.deepEqual(once(['Vita', 'zurück']), []);
  assert.deepEqual(once(['Vita', 'das weiter']), []);
});
test('Eigene Ansagen werden übergangen, ein Befehl danach zählt', () => {
  const m = make();
  m.absorb(['Anna ist dran weiter']); m.go(1000);
  assert.deepEqual(m.fired, []);
  m.say(['Anna ist dran weiter weiter']); m.go(900);
  assert.deepEqual(m.fired, ['next']);
});
test('Ein automatischer Wechsel sperrt „weiter“ kurz', () => {
  const m = make();
  m.tr.lock('next', m.t + 1200); m.say(['weiter']); m.go(3000);
  assert.deepEqual(m.fired, []);
});
test('Sitzungsende löst einen wartenden Befehl genau einmal aus', () => {
  const m = make();
  m.say(['weiter']); m.end(); m.go(500);
  assert.deepEqual(m.fired, ['next']);
  m.go(1500); m.say(['weiter']); m.go(500);
  assert.deepEqual(m.fired, ['next', 'next']);
});
test('Klatschen: genau zweimal', () => {
  const run = (claps, len = 60) => {
    const d = createClapDetector(); let n = 0;
    for (let t = 0; t < 4000; t += 15) if (d.feed(claps.some((c) => t >= c && t < c + len) ? 0.8 : 0.02, t)) n++;
    return n;
  };
  assert.equal(run([1000, 1350]), 1);
  assert.equal(run([1000, 1035, 1350, 1385], 15), 1, 'Nachhall');
  assert.equal(run([1000]), 0);
  assert.equal(run([1000, 2000]), 0);
  assert.equal(run([1000, 1200, 1400, 1600, 1800]), 0);
  assert.equal(run([1000, 1400], 300), 0);
});
