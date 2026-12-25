import test from 'node:test';
import assert from 'node:assert/strict';
import { createBus } from '../app/js/core/bus.js';
import { createGame, formatMs } from '../app/js/core/game.js';

function setup(cfg = {}) {
  let t = 1000; const mem = {};
  const store = { get: (k) => (mem[k] ? JSON.parse(mem[k]) : null), set: (k, v) => { mem[k] = JSON.stringify(v); } };
  const bus = createBus();
  const game = createGame(bus, store, () => t);
  game.start({ players: ['A', 'B', 'C'].map((name) => ({ name, color: 'Rot' })), turnMs: 30000, ...cfg });
  return { game, bus, store, go: (ms) => { t += ms; game._tick(); }, now: () => t };
}

test('Zeit läuft und der Verbrauch wird gebucht', () => {
  const { game, go } = setup();
  go(12000); game.next();
  assert.equal(game.state.players[0].spentMs, 12000);
  assert.equal(game.state.current, 1);
  assert.equal(game.state.remainingMs, 30000);
});
test('Bonuszeit wird übertragen, der Verbrauch bleibt richtig', () => {
  const { game, go } = setup({ bonus: true });
  go(10000); game.next(); game.next(); game.next();
  assert.equal(game.state.limitMs, 50000);
  go(5000); game.next();
  assert.equal(game.state.players[0].spentMs, 15000);
});
test('Eine Runde endet beim Startspieler', () => {
  const { game } = setup({ startIndex: 1 });
  game.next(); game.next(); assert.equal(game.state.round, 1);
  game.next(); assert.equal(game.state.round, 2);
});
test('Zeitablauf wechselt automatisch oder läuft als Überzeit weiter', () => {
  const a = setup(); a.go(30000); assert.equal(a.game.state.current, 1); assert.equal(a.game.state.players[0].timeouts, 1);
  const b = setup({ onTimeout: 'overtime' }); b.go(35000); b.go(1000);
  assert.equal(b.game.state.current, 0); assert.equal(b.game.state.remainingMs, -6000); assert.equal(b.game.state.players[0].timeouts, 1);
});
test('Pause hält die Zeit an', () => {
  const { game, go } = setup();
  go(5000); game.pause(); go(60000); assert.equal(game.next(), false);
  game.resume(); go(1000); assert.equal(game.state.remainingMs, 24000);
});
test('Zurücknehmen stellt Spieler und Statistik wieder her', () => {
  const { game, go } = setup();
  go(8000); game.next(); go(2000); game.undo();
  assert.equal(game.state.current, 0); assert.equal(game.state.remainingMs, 22000);
  assert.equal(game.state.players[0].turns, 0); assert.equal(game.state.turnLog.length, 0);
});
test('Ein gespeichertes Spiel wird pausiert geladen', () => {
  const { game, go, store, now } = setup();
  go(4000); game.commit();
  const g2 = createGame(createBus(), store, () => now() + 99999);
  assert.equal(g2.restore(), true); assert.equal(g2.state.phase, 'paused'); assert.equal(g2.state.remainingMs, 26000);
});
test('Zeitformat', () => { assert.equal(formatMs(90000), '01:30'); assert.equal(formatMs(-5000), '+00:05'); assert.equal(formatMs(3600000), '1:00:00'); });
