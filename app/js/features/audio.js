// Ton: erzeugte Effekte, Ansagen, Klangteppich und Vibration.
// Alle Klänge außer Countdown und Spielende entstehen direkt im Browser über WebAudio.

const ASSET = (name) => new URL(`../../assets/${name}`, import.meta.url).href;
const ICON = (inner) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 9.5v5h3.5L12 18.5v-13L7.5 9.5z"/>${inner}</svg>`;
const ICON_ON = ICON('<path d="M15.5 9a4.2 4.2 0 0 1 0 6M18 6.5a7.8 7.8 0 0 1 0 11"/>');
const ICON_OFF = ICON('<path d="m16 9.5 5 5M21 9.5l-5 5"/>');

// Die Ansagen enthalten absichtlich keine Befehlswörter wie „weiter“ oder „Pause“.
const cardinal = (name) => (/^(kardinal|papst|bruder)\b/i.test(name) ? name : `Kardinal ${name}`);
const LINES = {
  short: {
    first: [(n) => `${n} beginnt.`],
    turn: [(n) => `${n}.`],
    late: [(n) => `Zeit um! ${n}.`],
    ten: [() => 'Noch zehn Sekunden.'],
    timeout: [() => 'Die Zeit ist um.'],
    win: [(n) => `Habemus papam! ${n} gewinnt.`],
    end: [() => 'Das Konklave ist beendet.'],
  },
  solemn: {
    first: [(n) => `Extra omnes! ${n} beginnt.`, (n) => `Das Konklave ist eröffnet. ${n} beginnt.`],
    turn: [
      (n) => `${n}, walte deines Amtes.`, (n) => `Brüder, ${n} hat das Wort.`, (n) => `Der Heilige Geist ruft ${n}.`,
      (n) => `${n}, die Schafe warten.`, (n) => `Erhebe dich, ${n}.`, (n) => `${n}, handle mit Demut.`,
    ],
    late: [(n) => `Amen, Zeit um! ${n}.`, (n) => `Schwarzer Rauch! ${n} übernimmt.`, (n) => `Genug gebetet! ${n}.`],
    ten: [() => 'Noch zehn Sekunden.', () => 'Noch zehn Sekunden, Eminenz.', () => 'Noch zehn Sekunden bis zum Amen.'],
    timeout: [() => 'Die Zeit ist um, Eminenz.', () => 'Der Herr wird ungeduldig.', () => 'Die Kerze ist abgebrannt.'],
    win: [(n) => `Habemus papam! ${n} gewinnt.`, (n) => `Weißer Rauch über Catan! ${n} gewinnt.`],
    end: [() => 'Das Konklave ist beendet. Gehet hin in Frieden.'],
  },
};

export function init(app) {
  const { bus, settings, commands, game, ui, h } = app;
  const synth = 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window ? window.speechSynthesis : null;
  const canVibrate = typeof navigator.vibrate === 'function';

  // ---------- Einstellungen ----------
  const group = 'Ton';
  const voiceOptions = [{ value: '', label: 'Automatisch' }];
  settings.register({ key: 'audio.on', label: 'Ton', type: 'toggle', default: true, group, hint: 'Schaltet Effekte, Ansagen und Klangteppich gemeinsam.' });
  settings.register({ key: 'audio.volume', label: 'Lautstärke', type: 'range', min: 0, max: 100, step: 5, default: 80, group });
  settings.register({ key: 'audio.effects', label: 'Soundeffekte', type: 'toggle', default: true, group, hint: 'Dazu gehören Glocke, Countdown, Würfel und Orgel.' });
  if (synth) {
    settings.register({ key: 'audio.speech', label: 'Ansagen', type: 'select', default: 'short', group, hint: 'Eine Stimme nennt den Kardinal, der am Zug ist.',
      options: [{ value: 'off', label: 'Aus' }, { value: 'short', label: 'Kurz' }, { value: 'solemn', label: 'Feierlich' }] });
    settings.register({ key: 'audio.voice', label: 'Stimme', type: 'select', default: '', group, options: voiceOptions });
  }
  settings.register({ key: 'audio.ambience', label: 'Klangteppich', type: 'toggle', default: false, group, hint: 'Ein leiser Chor begleitet das Spiel. Er kann die Sprachsteuerung etwas erschweren.' });
  if (canVibrate) settings.register({ key: 'audio.vibration', label: 'Vibration', type: 'toggle', default: true, group });

  const isOn = () => settings.get('audio.on') !== false;
  const effectsOn = () => isOn() && settings.get('audio.effects');
  const volume = () => Math.min(1, Math.max(0, (settings.get('audio.volume') ?? 80) / 100));

  // ---------- AudioContext ----------
  let ctx = null, master, sfx, wet, noise;
  const buffers = {};
  const generation = { turn: 0, jingle: 0, ui: 0 };
  const groups = { turn: new Set(), jingle: new Set(), ui: new Set() };
  const WET = 0.32;

  function impulse(seconds) {
    const buf = ctx.createBuffer(2, Math.ceil(ctx.sampleRate * seconds), ctx.sampleRate);
    for (let c = 0; c < 2; c++) {
      const d = buf.getChannelData(c);
      for (let i = 0; i < d.length; i++) d[i] = (Math.random() * 2 - 1) * (1 - i / d.length) ** 3;
    }
    return buf;
  }

  function createContext() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try { ctx = new AC(); } catch { ctx = null; return; }
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -10; limiter.ratio.value = 8; limiter.attack.value = 0.003;
    master = ctx.createGain(); master.gain.value = volume();
    master.connect(limiter).connect(ctx.destination);
    sfx = ctx.createGain(); sfx.connect(master);
    wet = ctx.createGain(); wet.gain.value = WET; wet.connect(sfx);
    wet.room = ctx.createConvolver(); wet.room.buffer = impulse(1.8); wet.room.connect(wet);
    noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const d = noise.getChannelData(0);
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    // iOS hält den Kontext bei Anrufen oder beim Sperren an. Danach startet auch der Klangteppich neu.
    ctx.addEventListener('statechange', () => { if (ctx.state === 'running') updateAmbience(); });
    for (const name of ['countdown', 'gameover']) {
      // Fehlt eine Datei, übernimmt unten ein erzeugter Klang.
      fetch(ASSET(`${name}.mp3`)).then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(r.status)))
        .then((b) => ctx.decodeAudioData(b)).then((b) => { buffers[name] = b; }).catch(() => {});
    }
  }

  let speechUnlocked = false;
  function unlock() {
    if (!ctx) createContext();
    if (ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    // iOS erlaubt Ansagen erst, nachdem eine Berührung einmal eine Ausgabe gestartet hat.
    if (synth && !speechUnlocked) {
      speechUnlocked = true;
      if (!job) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; try { synth.speak(u); } catch { /* keine Ausgabe möglich */ } }
    }
  }
  for (const type of ['pointerup', 'touchend', 'click', 'keydown']) window.addEventListener(type, unlock, { capture: true, passive: true });
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && ctx && ctx.state !== 'running') ctx.resume().catch(() => {});
    updateAmbience();
  });
  window.addEventListener('pagehide', () => { cancelSpeech(); });

  /** Spielt fn(t, out) in einer Gruppe, die sich mit kill() jederzeit beenden lässt. */
  function play(name, seconds, fn) {
    if (!ctx || !effectsOn()) return;
    const gen = generation[name], asked = performance.now();
    const go = () => {
      // Ein Klang, der zu lange auf den Kontext gewartet hat, passt nicht mehr zum Spiel.
      if (gen !== generation[name] || ctx.state !== 'running' || performance.now() - asked > 500 || !effectsOn()) return;
      const out = ctx.createGain();
      out.connect(sfx);
      groups[name].add(out);
      wet.gain.cancelScheduledValues(ctx.currentTime);
      wet.gain.setTargetAtTime(WET, ctx.currentTime, 0.02);
      fn(ctx.currentTime + 0.01, out);
      setTimeout(() => { out.disconnect(); groups[name].delete(out); }, seconds * 1000 + 300);
    };
    if (ctx.state === 'running') go(); else ctx.resume().then(go).catch(() => {});
  }
  function kill(name, { fade = 0.015, room = false } = {}) {
    generation[name]++;
    if (!ctx) return;
    for (const out of groups[name]) {
      out.gain.setTargetAtTime(0, ctx.currentTime, fade);
      setTimeout(() => out.disconnect(), fade * 8000);
    }
    groups[name].clear();
    if (room) wet.gain.setTargetAtTime(0, ctx.currentTime, 0.03);
  }

  // ---------- Bausteine ----------
  function tone(out, t, { f, to, type = 'sine', dur = 0.2, vol = 0.2, attack = 0.003 }) {
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f, t);
    if (to) o.frequency.exponentialRampToValueAtTime(to, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + attack);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(out);
    o.start(t); o.stop(t + dur + 0.02);
  }
  function hiss(out, t, { f = 2000, q = 1, dur = 0.05, vol = 0.3, type = 'bandpass' }) {
    const s = ctx.createBufferSource(), b = ctx.createBiquadFilter(), g = ctx.createGain();
    s.buffer = noise; b.type = type; b.frequency.value = f; b.Q.value = q;
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(b).connect(g).connect(out);
    s.start(t, Math.random() * 0.8, dur + 0.02);
  }

  // Teiltöne einer Kirchenglocke: Unterton, Prime, Mollterz, Quinte, Oktave und höhere.
  const PARTIALS = [[0.5, 0.5, 3.2], [1, 0.42, 2.4], [1.19, 0.34, 1.9], [1.5, 0.16, 1.3], [2, 0.4, 1.5], [2.52, 0.13, 0.8], [3.01, 0.12, 0.6], [4.1, 0.09, 0.4]];
  function bell(out, t, f, vol = 0.34) {
    out.connect(wet.room);
    for (const [ratio, level, dur] of PARTIALS) {
      tone(out, t, { f: f * ratio, dur, vol: vol * level, attack: 0.004 });
      if (ratio <= 1) tone(out, t, { f: f * ratio * 1.003, dur, vol: vol * level * 0.5, attack: 0.004 }); // leichte Schwebung
    }
    hiss(out, t, { f: 2600, q: 0.8, dur: 0.035, vol: vol * 0.3 });
  }
  // Jeder Platz am Tisch bekommt einen eigenen Glockenton.
  const BELLS = [392, 440, 349.2, 523.3, 329.6, 587.3];

  function tick(out, t, seconds) {
    const near = seconds <= 5;
    const f = seconds % 2 ? 1150 : 1500;
    hiss(out, t, { f: f * 1.8, q: 5, dur: 0.03, vol: near ? 0.7 : 0.45 });
    tone(out, t, { f, to: f * 0.7, type: 'triangle', dur: 0.05, vol: near ? 0.26 : 0.15, attack: 0.001 });
    // Der Doppelschlag bleibt unter 140 ms, damit die Klatsch-Erkennung ihn ignoriert.
    if (near) tone(out, t + 0.1, { f: f * 0.75, to: f * 0.5, type: 'triangle', dur: 0.05, vol: 0.14, attack: 0.001 });
  }
  function timeoutSignal(out, t) {
    out.connect(wet.room);
    for (const [i, f] of [[0, 233.1], [1, 174.6]]) {
      tone(out, t + i * 0.19, { f, type: 'sawtooth', dur: 0.32, vol: 0.13, attack: 0.012 });
      tone(out, t + i * 0.19, { f: f / 2, type: 'triangle', dur: 0.36, vol: 0.28, attack: 0.012 });
    }
  }

  let organWave = null;
  function organ(out, t, f, dur, vol) {
    organWave ??= ctx.createPeriodicWave(new Float32Array(17), Float32Array.from([0, 1, 0.75, 0.35, 0.5, 0.08, 0.2, 0, 0.28, 0, 0.05, 0, 0.08, 0, 0, 0, 0.1]));
    const g = ctx.createGain();
    g.gain.setValueAtTime(0, t);
    g.gain.linearRampToValueAtTime(vol, t + 0.035);
    g.gain.setValueAtTime(vol, t + dur);
    g.gain.linearRampToValueAtTime(0, t + dur + 0.14);
    g.connect(out);
    for (const cents of [-4, 4]) {
      const o = ctx.createOscillator();
      o.setPeriodicWave(organWave); o.frequency.value = f; o.detune.value = cents;
      o.connect(g); o.start(t); o.stop(t + dur + 0.16);
    }
  }
  const midi = (n) => 440 * 2 ** ((n - 69) / 12);
  function fanfare(out, t) {
    out.connect(wet.room);
    const chords = [
      [0, 0.2, [48, 60, 64, 67]], [0.24, 0.12, [60, 64, 67]], [0.4, 0.12, [60, 64, 67]], [0.56, 0.42, [48, 64, 67, 72]],
      [1.02, 0.42, [41, 65, 69, 72]], [1.48, 0.42, [43, 62, 67, 71, 74]], [1.94, 1.5, [36, 48, 64, 67, 72, 76]],
    ];
    for (const [at, dur, notes] of chords) for (const n of notes) organ(out, t + at, midi(n), dur, n < 50 ? 0.075 : 0.05);
    bell(out, t + 1.94, 523.3, 0.2);
  }

  // ---------- Countdown (Datei: vier Pieptöne im Abstand von einer Sekunde, 3,5 s lang) ----------
  let countdownRunning = false;
  function stopTurnSounds(opts) { countdownRunning = false; kill('turn', opts); }
  function lastSeconds(seconds) {
    if (seconds > 3) { play('turn', 0.3, (t, out) => tick(out, t, seconds)); return; }
    if (countdownRunning) return;
    if (!buffers.countdown) { play('turn', 0.4, (t, out) => tone(out, t, { f: 880, type: 'square', dur: 0.3, vol: 0.09 })); return; }
    play('turn', 4, (t, out) => {
      const s = ctx.createBufferSource(), g = ctx.createGain();
      g.gain.value = 0.4;
      s.buffer = buffers.countdown;
      s.connect(g).connect(out);
      // Nach einer Pause steigt die Datei passend zur Restzeit ein.
      s.start(t, Math.min(3.4, Math.max(0, 3 - game.state.remainingMs / 1000)));
      countdownRunning = true;
    });
  }

  // ---------- Fanfare und Spielende ----------
  let jingleUntil = 0;
  function jingle(kind) {
    if (performance.now() < jingleUntil) return; // mehrere Ereignisse melden oft denselben Sieg
    jingleUntil = performance.now() + 3500;
    kill('jingle');
    if (kind === 'win') { play('jingle', 5.5, (t, out) => fanfare(out, t)); return; }
    play('jingle', 5, (t, out) => {
      if (!buffers.gameover) { bell(out, t, 261.6, 0.36); bell(out, t + 0.9, 196, 0.36); return; }
      const s = ctx.createBufferSource(), g = ctx.createGain();
      g.gain.value = 0.55; s.buffer = buffers.gameover;
      s.connect(g).connect(out); s.start(t);
    });
  }

  // ---------- Effekte anderer Module ----------
  const EFFECTS = {
    tap: [0.2, (t, out) => { tone(out, t, { f: 620, to: 420, type: 'triangle', dur: 0.06, vol: 0.16, attack: 0.002 }); }],
    dice: [1, (t, out) => {
      for (let i = 0, at = 0; i < 9; i++) {
        const v = 0.75 * (1 - i / 11);
        hiss(out, t + at, { f: 1300 + Math.random() * 1700, q: 3.5, dur: 0.045, vol: v });
        tone(out, t + at, { f: 260 + Math.random() * 160, to: 150, type: 'triangle', dur: 0.05, vol: v * 0.3, attack: 0.001 });
        at += 0.045 + i * 0.011 + Math.random() * 0.02;
      }
    }],
    robber: [2, (t, out) => {
      out.connect(wet.room);
      for (const f of [73.4, 77.8, 110]) tone(out, t, { f, to: f * 0.84, type: 'sawtooth', dur: 1.2, vol: 0.12, attack: 0.05 });
      hiss(out, t, { f: 240, q: 0.7, dur: 0.6, vol: 0.4, type: 'lowpass' });
      tone(out, t + 0.12, { f: 466, to: 440, type: 'triangle', dur: 0.8, vol: 0.09, attack: 0.08 });
    }],
    gain: [1, (t, out) => { out.connect(wet.room); [523.3, 659.3, 784].forEach((f, i) => { tone(out, t + i * 0.075, { f, type: 'triangle', dur: 0.35, vol: 0.17 }); tone(out, t + i * 0.075, { f: f * 3, dur: 0.12, vol: 0.03 }); }); }],
    loss: [1, (t, out) => { [440, 349.2, 277.2].forEach((f, i) => tone(out, t + i * 0.1, { f, to: f * 0.96, type: 'triangle', dur: 0.26, vol: 0.18 })); }],
  };
  bus.on('sound', (e) => {
    const name = e?.name;
    if (name === 'win') { jingle('win'); return; }
    const fx = Object.hasOwn(EFFECTS, name) ? EFFECTS[name] : null;
    if (!fx) return;
    play('ui', ...fx);
    if (VIBRATION[name]) vibrate(name);
  });

  // ---------- Vibration ----------
  const VIBRATION = { turn: 45, ten: [30, 70, 30], second: 25, timeout: [220, 90, 220], win: [80, 60, 80, 60, 300], end: [160, 100, 320], dice: [15, 35, 15, 45, 20], robber: [60, 40, 160] };
  function vibrate(name) {
    if (!canVibrate || !settings.get('audio.vibration')) return;
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
    navigator.vibrate(name ? VIBRATION[name] : 0);
  }

  // ---------- Ansagen ----------
  // Es gibt immer höchstens eine Ansage. Auf jedes speech:start folgt genau ein speech:end.
  let job = null;
  let lastLine = null;

  function loadVoices() {
    const list = synth.getVoices().filter((v) => /^de\b/i.test(v.lang.replace('_', '-')));
    list.sort((a, b) => Number(b.localService) - Number(a.localService) || a.name.localeCompare(b.name));
    voiceOptions.splice(1, Infinity, ...list.map((v) => ({ value: v.voiceURI, label: v.name.replace(/\s*\(.*\)$/, '') || v.name })));
    const saved = settings.get('audio.voice');
    if (saved && !list.some((v) => v.voiceURI === saved)) voiceOptions.push({ value: saved, label: 'Gewählte Stimme fehlt' });
    return list;
  }
  if (synth) { loadVoices(); synth.addEventListener?.('voiceschanged', loadVoices); }

  function line(kind, name) {
    const set = LINES[settings.get('audio.speech')]?.[kind];
    if (!set) return '';
    const choices = set.length > 1 ? set.filter((f) => f !== lastLine) : set;
    lastLine = choices[Math.floor(Math.random() * choices.length)];
    return lastLine(name && cardinal(name));
  }

  function finish(j, stopSynth = false) {
    if (j.done) return;
    j.done = true;
    clearTimeout(j.timer);
    if (job === j) job = null;
    if (!j.open) return;
    if (stopSynth) try { synth.cancel(); } catch { /* schon beendet */ }
    bus.emit('speech:end', { text: j.text });
  }
  function cancelSpeech() { if (job) finish(job, true); }

  function say(text, { delay = 0, important = false } = {}) {
    cancelSpeech();
    if (!synth || !text || !isOn() || volume() === 0) return;
    const j = { text, important, open: false, done: false };
    job = j;
    // Manche Browser verschlucken eine Ansage, die direkt auf cancel() folgt.
    j.timer = setTimeout(() => {
      const u = new SpeechSynthesisUtterance(text);
      j.utterance = u; // Referenz halten, sonst fehlt in Chrome gelegentlich das onend
      const voices = loadVoices();
      const wanted = settings.get('audio.voice');
      const voice = voices.find((v) => v.voiceURI === wanted) ?? voices.find((v) => v.default) ?? voices[0];
      if (voice) u.voice = voice;
      u.lang = voice?.lang.replace('_', '-') ?? 'de-DE';
      u.rate = 1.12; u.volume = volume();
      u.onend = u.onerror = () => finish(j);
      u.onstart = () => {
        if (j.done) return;
        clearTimeout(j.timer);
        j.timer = setTimeout(() => finish(j, true), 1500 + text.length * 110);
      };
      j.open = true;
      // Wächter: Startet die Stimme nicht, hört die Sprachsteuerung trotzdem bald wieder zu.
      j.timer = setTimeout(() => finish(j, true), 2000);
      bus.emit('speech:start', { text });
      if (j.done) return;
      try { if (synth.paused) synth.resume(); synth.speak(u); } catch { finish(j, true); }
    }, Math.max(60, delay));
  }

  // ---------- Klangteppich ----------
  // Vier Chorstimmen in d-Moll gleiten langsam durch die Akkorde. Formantfilter geben ihnen ein „Ah“.
  const CHORDS = [[50, 57, 62, 65], [46, 58, 62, 65], [43, 58, 62, 67], [45, 57, 61, 64], [50, 57, 62, 69], [41, 57, 60, 65]];
  let pad = null, ducked = false, tension = 0;

  function startPad() {
    const t = ctx.currentTime;
    const out = ctx.createGain(); out.gain.value = 0; out.connect(master);
    const room = ctx.createConvolver(); room.buffer = impulse(3); room.connect(out);
    const mix = ctx.createGain(); mix.connect(out);
    const send = ctx.createGain(); send.gain.value = 0.5; mix.connect(send).connect(room);
    const body = ctx.createBiquadFilter(); body.type = 'lowpass'; body.frequency.value = 480; body.connect(mix);
    const input = ctx.createGain(); input.connect(body);
    for (const [f, q, level] of [[620, 6, 0.5], [1050, 8, 0.3], [2500, 9, 0.08]]) {
      const b = ctx.createBiquadFilter(), g = ctx.createGain();
      b.type = 'bandpass'; b.frequency.value = f; b.Q.value = q; g.gain.value = level;
      input.connect(b).connect(g).connect(mix);
    }
    const nodes = [];
    const osc = (type, f, dest, detune = 0) => {
      const o = ctx.createOscillator(); o.type = type; o.frequency.value = f; o.detune.value = detune;
      o.connect(dest); o.start(t); nodes.push(o); return o;
    };
    const voices = CHORDS[0].map((n, i) => [-7, 6].map((c) => osc('sawtooth', midi(n), input, c + i)));
    const vibrato = ctx.createGain(); vibrato.gain.value = 5;
    osc('sine', 4.6, vibrato);
    voices.flat().forEach((o) => vibrato.connect(o.detune));
    // Spannung: eine reibende kleine Sekunde und ein schnelles Beben.
    const strain = ctx.createGain(); strain.gain.value = 0; strain.connect(input);
    osc('sawtooth', midi(63), strain); osc('sawtooth', midi(51), strain);
    const quiver = ctx.createGain(); quiver.gain.value = 0;
    osc('sine', 6.5, quiver); quiver.connect(mix.gain);
    let step = 0;
    const timer = setInterval(() => {
      step = (step + 1) % CHORDS.length;
      voices.forEach((pair, i) => pair.forEach((o) => o.frequency.setTargetAtTime(midi(CHORDS[step][i]), ctx.currentTime, 0.5)));
    }, 11000);
    pad = { out, body, strain, quiver, stop() {
      clearInterval(timer);
      out.gain.cancelScheduledValues(ctx.currentTime);
      out.gain.setTargetAtTime(0, ctx.currentTime, 0.12);
      nodes.forEach((o) => o.stop(ctx.currentTime + 1));
      setTimeout(() => out.disconnect(), 1100);
    } };
  }
  function updateAmbience() {
    const wanted = ctx?.state === 'running' && isOn() && settings.get('audio.ambience') && game.state.phase === 'playing' && !document.hidden;
    if (!wanted) { pad?.stop(); pad = null; return; }
    if (!pad) startPad();
    const t = ctx.currentTime;
    pad.out.gain.setTargetAtTime((ducked ? 0.008 : 0.035) * (1 + tension * 0.4), t, ducked ? 0.08 : 0.7);
    pad.body.frequency.setTargetAtTime(480 + tension * 900, t, 0.4);
    pad.strain.gain.setTargetAtTime(tension * 0.7, t, 0.4);
    pad.quiver.gain.setTargetAtTime(tension * 0.35, t, 0.4);
  }
  function setTension(v) { if (v !== tension) { tension = v; updateAmbience(); } }
  function duck(on) {
    ducked = on;
    if (ctx) sfx.gain.setTargetAtTime(on ? 0.5 : 1, ctx.currentTime, on ? 0.05 : 0.25);
    updateAmbience();
  }
  bus.on('speech:start', () => duck(true));
  bus.on('speech:end', () => duck(false));

  // ---------- Spielablauf ----------
  let firstTurn = false, expired = false, turnAt = 0;
  let won = { index: null, at: -Infinity };
  const winFresh = () => performance.now() - won.at < 6000;

  bus.on('game:start', () => { kill('jingle'); jingleUntil = 0; won = { index: null, at: -Infinity }; firstTurn = true; expired = false; });

  bus.on('turn:start', ({ player, index }) => {
    const kind = firstTurn ? 'first' : expired ? 'late' : 'turn';
    const late = expired;
    turnAt = performance.now();
    firstTurn = expired = false;
    stopTurnSounds({ fade: 0.04 });
    setTension(0);
    play('turn', 4.5, (t, out) => {
      if (late) timeoutSignal(out, t);
      bell(out, t + (late ? 0.5 : 0), BELLS[index % BELLS.length]);
    });
    vibrate(late ? 'timeout' : 'turn');
    say(line(kind, player.name), { delay: late ? 650 : 250 });
  });

  bus.on('second', ({ seconds }) => {
    if (game.state.phase !== 'playing') return;
    setTension(seconds > 10 ? 0 : seconds > 0 ? (11 - seconds) / 10 : 0.5);
    if (seconds < 1 || seconds > 10) return;
    lastSeconds(seconds);
    if (seconds <= 3) vibrate('second');
    // Bei sehr kurzen Zügen käme die Warnung direkt nach dem Namen.
    if (seconds === 10 && performance.now() - turnAt > 5000) { vibrate('ten'); say(line('ten')); }
  });

  bus.on('timeout', () => {
    // Beim automatischen Wechsel folgt sofort turn:start und übernimmt Signal und Ansage.
    if (game.state.config.onTimeout === 'next') { expired = true; return; }
    stopTurnSounds();
    play('turn', 2.5, (t, out) => timeoutSignal(out, t));
    vibrate('timeout');
    say(line('timeout'), { delay: 450 });
  });

  bus.on('time:add', () => { stopTurnSounds(); if (job && !job.important) cancelSpeech(); setTension(0); });

  bus.on('pause', () => {
    stopTurnSounds({ room: !winFresh() });
    if (!job?.important) cancelSpeech(); // die Siegerehrung darf zu Ende sprechen
    vibrate(null);
    updateAmbience();
  });
  bus.on('resume', updateAmbience);

  bus.on('game:undo', ({ player, index }) => {
    expired = false;
    stopTurnSounds();
    setTension(0); updateAmbience();
    play('turn', 4.5, (t, out) => bell(out, t, BELLS[index % BELLS.length], 0.22));
    vibrate('turn');
    say(line('turn', player.name), { delay: 250 });
  });

  function celebrate(index) {
    const p = game.state.players[index];
    if (!p) return;
    won = { index, at: performance.now() };
    jingle('win');
    vibrate('win');
    say(line('win', p.name), { delay: 1000, important: true });
  }
  bus.on('score:win', ({ index }) => { if (!(won.index === index && winFresh())) celebrate(index); });

  bus.on('game:end', (s) => {
    const { winner } = s;
    stopTurnSounds();
    setTension(0); updateAmbience();
    if (winner != null && won.index === winner && winFresh()) return; // Ehrung läuft bereits
    if (winner != null && won.index !== winner) { jingleUntil = 0; celebrate(winner); return; }
    cancelSpeech();
    jingle('end');
    vibrate('end');
    say(winner == null ? line('end') : line('win', s.players[winner].name), { delay: 900, important: true });
  });

  bus.on('game:reset', () => {
    stopTurnSounds({ room: true }); kill('jingle'); jingleUntil = 0; cancelSpeech(); vibrate(null);
    setTension(0); updateAmbience();
  });

  // ---------- Stummschalten ----------
  const button = h('button', { class: 'icon-btn audio-mute', type: 'button', onclick: () => commands.run('mute', { arg: 'silent' }) });
  function paintButton() {
    const on = isOn();
    button.innerHTML = on ? ICON_ON : ICON_OFF; // fester SVG-Text
    const label = on ? 'Ton ausschalten' : 'Ton einschalten';
    button.setAttribute('aria-label', label);
    button.title = label;
  }
  paintButton();
  ui.slot('topbar')?.append(button);

  // Am Knopf zeigt schon das Symbol den Zustand. Bei Taste und Sprache hilft ein kurzer Hinweis.
  function setOn(on, silent = false) {
    settings.set('audio.on', on);
    if (!silent) ui.toast(on ? 'Der Ton ist an.' : 'Der Ton ist aus.', { icon: on ? ICON_ON : ICON_OFF });
  }
  commands.register({ id: 'mute', label: 'Ton an oder aus', keys: ['m'], run: (arg) => setOn(!isOn(), arg === 'silent') });
  commands.register({ id: 'soundOff', label: 'Ton ausschalten', phrases: ['ton aus', 'stumm'], enabled: isOn, run: () => setOn(false) });
  commands.register({ id: 'soundOn', label: 'Ton einschalten', phrases: ['ton an', 'ton ein'], enabled: () => !isOn(), run: () => setOn(true) });

  let previewTimer;
  bus.on('setting', ({ key, value }) => {
    if (!key.startsWith('audio.')) return;
    if (key === 'audio.on') paintButton();
    if (!effectsOn()) { countdownRunning = false; for (const g of Object.keys(groups)) kill(g, { room: true }); }
    if (!isOn() || settings.get('audio.speech') === 'off') cancelSpeech();
    if (key === 'audio.volume') {
      if (ctx) master.gain.setTargetAtTime(volume(), ctx.currentTime, 0.02);
      clearTimeout(previewTimer);
      previewTimer = setTimeout(() => play('ui', ...EFFECTS.gain), 180);
    }
    if (key === 'audio.voice' && settings.get('audio.speech') !== 'off') say('Habemus papam!');
    if (key === 'audio.vibration') vibrate(value ? 'turn' : null);
    updateAmbience();
  });
}
