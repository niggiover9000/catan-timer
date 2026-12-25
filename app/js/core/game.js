// Spiel-Logik ohne DOM. Die Zeit wird über Zeitstempel berechnet, damit sie auch bei
// gedrosselten Browser-Tabs genau bleibt.
export const COLORS = {
  Blau:   { hex: '#2f7fd1', ink: '#ffffff' },
  Rot:    { hex: '#cf3a32', ink: '#ffffff' },
  Weiß:   { hex: '#e9e4d8', ink: '#1d1715' },
  Orange: { hex: '#e5821e', ink: '#1d1715' },
  Grün:   { hex: '#2c9a58', ink: '#ffffff' },
  Lila:   { hex: '#8a4bb5', ink: '#ffffff' },
};

const clone = (x) => JSON.parse(JSON.stringify(x));
const blank = () => ({
  phase: 'setup', config: null, players: [], current: 0, round: 1,
  limitMs: 0, remainingMs: 0, turnLog: [], startedAt: null, endedAt: null, winner: null, ext: {},
});

export function createGame(bus, storage, now = () => Date.now()) {
  let s = blank();
  let undoStack = [];
  let anchor = null;   // Zeitstempel, ab dem die laufende Zeit zählt
  let base = 0;        // Restzeit zum Zeitpunkt anchor
  let timer = null;
  let lastSecond = null;
  let timedOut = false;

  const save = () => { sync(); storage.set('game', s.phase === 'setup' ? null : { s, timedOut }); };
  const changed = () => { save(); bus.emit('state', s); };
  function sync() { if (s.phase === 'playing' && anchor != null) s.remainingMs = base - (now() - anchor); }
  function run() {
    base = s.remainingMs; anchor = now();
    clearInterval(timer);
    timer = setInterval(tick, 100);
    timer?.unref?.();
  }
  function halt() { sync(); clearInterval(timer); timer = null; anchor = null; }

  function tick() {
    if (s.phase !== 'playing') return;
    sync();
    bus.emit('tick', { remainingMs: s.remainingMs, limitMs: s.limitMs });
    const sec = Math.ceil(s.remainingMs / 1000);
    if (sec !== lastSecond) {
      lastSecond = sec;
      save();
      bus.emit('second', { seconds: sec });
    }
    if (s.remainingMs <= 0 && !timedOut) {
      timedOut = true;
      s.players[s.current].timeouts++;
      bus.emit('timeout', { player: s.players[s.current], index: s.current });
      if (s.config.onTimeout === 'next') api.next();
    }
  }

  function beginTurn() {
    const p = s.players[s.current];
    s.limitMs = s.config.turnMs + (s.config.bonus ? p.bonusMs : 0);
    p.bonusMs = 0;
    s.remainingMs = s.limitMs;
    timedOut = false; lastSecond = null;
    run();
    changed();
    bus.emit('turn:start', { player: p, index: s.current, round: s.round });
  }

  // Bucht den laufenden Zug auf das Konto des Spielers.
  function closeTurn() {
    sync();
    const p = s.players[s.current];
    const ms = Math.max(0, s.limitMs - s.remainingMs);
    const left = Math.max(0, s.remainingMs);
    p.turns++; p.spentMs += ms; p.savedMs += left;
    p.bonusMs = s.config.bonus ? left : 0;
    const entry = { index: s.current, round: s.round, ms, limitMs: s.limitMs, timeout: timedOut };
    s.turnLog.push(entry);
    bus.emit('turn:end', { player: p, ...entry });
  }

  const makePlayer = (p, i) => ({
    id: p.id ?? `p${i}`, name: p.name || `Kardinal ${i + 1}`, color: p.color,
    turns: 0, spentMs: 0, savedMs: 0, bonusMs: 0, timeouts: 0,
  });

  const api = {
    /** Aktueller Zustand. Nur lesen; Änderungen laufen über die Methoden. */
    get state() { sync(); return s; },
    get player() { return s.players[s.current] ?? null; },
    get isLive() { return s.phase === 'playing' || s.phase === 'paused'; },
    get canUndo() { return api.isLive && undoStack.length > 0; },
    colorOf: (p) => COLORS[p?.color] ?? COLORS.Blau,

    /** config: {players:[{name,color}], startIndex, turnMs, bonus, onTimeout:'next'|'overtime', targetVP} */
    start(config) {
      halt();
      const c = { startIndex: 0, turnMs: 90000, bonus: false, onTimeout: 'next', targetVP: 10, ...clone(config) };
      c.turnMs = Math.max(5000, c.turnMs);
      s = { ...blank(), phase: 'playing', config: c, players: c.players.map(makePlayer), current: c.startIndex, startedAt: now() };
      undoStack = [];
      bus.emit('game:start', s);
      beginTurn();
    },
    next() {
      if (s.phase !== 'playing') return false;
      sync();
      undoStack.push(clone({ players: s.players, current: s.current, round: s.round, limitMs: s.limitMs, remainingMs: s.remainingMs, logLen: s.turnLog.length }));
      if (undoStack.length > 20) undoStack.shift();
      closeTurn();
      s.current = (s.current + 1) % s.players.length;
      const newRound = s.current === s.config.startIndex;
      if (newRound) s.round++;
      beginTurn();
      if (newRound) bus.emit('round', { round: s.round });
      return true;
    },
    /** Nimmt den letzten Spielerwechsel zurück. */
    undo() {
      if (!api.canUndo) return false;
      const u = undoStack.pop();
      halt();
      // Namen und Farben bleiben, falls sie zwischenzeitlich geändert wurden.
      u.players.forEach((p, i) => { p.name = s.players[i].name; p.color = s.players[i].color; });
      s.players = u.players; s.current = u.current; s.round = u.round; s.limitMs = u.limitMs;
      s.remainingMs = Math.max(u.remainingMs, 5000);
      s.turnLog.length = u.logLen;
      s.phase = 'playing'; timedOut = false; lastSecond = null;
      run(); changed();
      bus.emit('game:undo', { player: s.players[s.current], index: s.current });
      return true;
    },
    pause() {
      if (s.phase !== 'playing') return false;
      halt(); s.phase = 'paused'; changed(); bus.emit('pause'); return true;
    },
    resume() {
      if (s.phase !== 'paused') return false;
      s.phase = 'playing'; run(); changed(); bus.emit('resume'); return true;
    },
    toggle() { return s.phase === 'paused' ? api.resume() : api.pause(); },
    /** Gibt dem laufenden Zug zusätzliche Zeit (oder zieht sie bei negativem Wert ab). */
    addTime(ms) {
      if (!api.isLive) return false;
      sync();
      s.remainingMs = Math.max(1000, Math.max(0, s.remainingMs) + ms);
      s.limitMs = Math.max(s.limitMs + ms, s.remainingMs);
      timedOut = false; lastSecond = null;
      if (s.phase === 'playing') run();
      changed(); bus.emit('time:add', { ms }); return true;
    },
    /** Ändert Namen/Farben: [{name,color}] in gleicher Reihenfolge und Anzahl. */
    updatePlayers(list) {
      list.forEach((p, i) => { if (s.players[i]) Object.assign(s.players[i], { name: p.name || s.players[i].name, color: p.color ?? s.players[i].color }); });
      changed(); bus.emit('players:changed');
    },
    /** Ändert turnMs, bonus, onTimeout oder targetVP im laufenden Spiel; turnMs gilt ab dem nächsten Zug. */
    updateConfig(patch) { Object.assign(s.config, patch); changed(); },
    /** winner: Spieler-Index oder null */
    end(winner = null) {
      if (!api.isLive) return false;
      closeTurn(); halt();
      s.phase = 'ended'; s.winner = winner; s.endedAt = now();
      changed(); bus.emit('game:end', s); return true;
    },
    reset() { halt(); s = blank(); undoStack = []; changed(); bus.emit('game:reset'); },
    /** Eigener, gespeicherter Bereich eines Features. Wird bei jedem neuen Spiel geleert. */
    ext(key, init) { return (s.ext[key] ??= clone(init)); },
    /** Nach einer Änderung an ext aufrufen. */
    commit() { changed(); },
    /** Stellt ein gespeichertes Spiel wieder her. Ein laufendes Spiel wird pausiert geladen. */
    restore() {
      const saved = storage.get('game');
      if (!saved?.s?.players?.length) return false;
      s = saved.s; timedOut = !!saved.timedOut;
      if (s.phase === 'playing') s.phase = 'paused';
      changed(); bus.emit('game:restore', s); return true;
    },
    _tick: tick,
  };
  return api;
}

export function formatMs(ms) {
  const neg = ms < 0;
  const t = neg ? Math.floor(-ms / 1000) : Math.ceil(ms / 1000);
  const h = Math.floor(t / 3600), m = Math.floor((t % 3600) / 60), sec = String(t % 60).padStart(2, '0');
  return (neg ? '+' : '') + (h ? `${h}:${String(m).padStart(2, '0')}:${sec}` : `${String(m).padStart(2, '0')}:${sec}`);
}
