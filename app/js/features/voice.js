// Sprachsteuerung: Mikrofon-Sitzungen, Anzeige und Hilfe. Die Texterkennung steht in voice-match.js.
import { createTracker, createClapDetector } from './voice-match.js';

const svg = (d, size = 24) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${d}</svg>`;
const MIC = '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3M9 21h6"/>';
const ICON = {
  mic: svg(MIC, 26),
  micOff: svg(`${MIC}<path d="M4 4l16 16"/>`, 26),
  help: svg('<circle cx="12" cy="12" r="9"/><path d="M9.6 9.4a2.5 2.5 0 1 1 3.6 2.3c-.8.4-1.2.9-1.2 1.8M12 16.8v.1"/>'),
  check: svg('<path d="M5 12.5l4.5 4.5L19 7.5"/>', 20),
};
const TEXT = {
  insecure: 'Das Mikrofon funktioniert nur über eine sichere Adresse. Sie beginnt mit https://. Öffne den Timer über so eine Adresse, dann kannst du die Sprachsteuerung einschalten.',
  unsupported: 'Dieser Browser kann keine Sprache erkennen. Öffne den Timer in Chrome, Edge oder Safari. Firefox bietet diese Funktion leider nicht an.',
  denied: 'Der Browser darf das Mikrofon nicht benutzen. Öffne die Einstellungen dieser Webseite im Browser und erlaube das Mikrofon. Tippe danach wieder auf das Mikrofon.',
  service: 'Der Browser hat die Spracherkennung blockiert. Auf dem iPhone muss die Diktierfunktion eingeschaltet sein. Falls du den Timer vom Startbildschirm geöffnet hast, versuche es direkt in Safari.',
  language: 'Dieser Browser kann kein Deutsch erkennen. Versuche es mit Chrome, Edge oder Safari.',
  capture: 'Es kommt kein Ton vom Mikrofon an. Vielleicht benutzt gerade eine andere App das Mikrofon.',
  network: 'Die Spracherkennung ist gerade nicht erreichbar. Sie braucht meist eine Internetverbindung. Ich versuche es gleich noch einmal.',
  tap: 'Tippe auf das Mikrofon, damit ich wieder zuhören darf.',
};
// Kurze Fassungen für die Leiste im Spiel. Die ganze Erklärung steht in der Hilfe.
const BRIEF = new Map([
  [TEXT.denied, 'Erlaube das Mikrofon im Browser und tippe dann noch einmal.'],
  [TEXT.service, 'Der Browser blockiert die Spracherkennung. Tippe rechts auf das Fragezeichen.'],
  [TEXT.language, 'Dieser Browser kann kein Deutsch erkennen.'],
  [TEXT.capture, 'Es kommt kein Ton an. Benutzt eine andere App das Mikrofon?'],
  [TEXT.network, 'Keine Verbindung zur Spracherkennung. Ich versuche es gleich wieder.'],
]);
const MODES = [
  { value: 'normal', label: 'Normal', hint: 'Reagiert auf kurze Zurufe und auf Sätze, die mit dem Befehl enden.' },
  { value: 'strict', label: 'Streng', hint: 'Reagiert nur, wenn du vorher „Konklave“ sagst. Gut für laute Runden.' },
  { value: 'relaxed', label: 'Locker', hint: 'Reagiert fast immer, wenn der Befehl fällt. Gut für ruhige Runden.' },
];
const SETUP_LISTEN_MS = 30000; // Zeit zum Ausprobieren vor dem Spiel
const ENDED_LISTEN_MS = 120000; // Zeit für „Revanche“ nach dem Spiel

/** Hält eine Erkennungs-Sitzung am Leben. Browser beenden Sitzungen regelmäßig von selbst. */
function createRecognizer(SR, { onResults, onSessionEnd, onState }) {
  let rec = null, wanted = false, everStarted = false;
  let started = false, startedAt = 0, lastEvent = 0, fails = 0, retry = null, lastError = null, troubled = false;

  function drop() {
    const old = rec;
    rec = null; started = false;
    if (!old) return;
    for (const k of ['onstart', 'onresult', 'onerror', 'onend', 'onspeechstart', 'onsoundstart']) old[k] = null;
    try { old.abort(); } catch { /* war schon beendet */ }
  }
  function schedule(delay) {
    clearTimeout(retry);
    if (wanted) retry = setTimeout(open, delay);
  }
  function backoff() { return Math.min(15000, 250 * 2 ** Math.min(fails++, 6)); }

  function open() {
    clearTimeout(retry);
    if (!wanted || rec) return;
    const r = new SR();
    rec = r; started = false; lastError = null; startedAt = lastEvent = Date.now();
    r.lang = 'de-DE'; r.continuous = true; r.interimResults = true; r.maxAlternatives = 4;
    const alive = (fn) => (e) => { if (rec === r) { lastEvent = Date.now(); fn?.(e); } };
    r.onstart = alive(() => { started = everStarted = true; startedAt = Date.now();
      // Nach einer Störung erst „Ich höre zu“ melden, wenn die Sitzung wirklich hält.
      if (!troubled) onState('listening');
      else setTimeout(() => { if (rec === r) { troubled = false; onState('listening'); } }, 3000);
    });
    r.onspeechstart = r.onsoundstart = alive();
    r.onresult = alive((e) => { fails = 0; troubled = false; onState('listening'); onResults(e.results); });
    r.onerror = alive((e) => {
      lastError = e.error;
      if (['not-allowed', 'service-not-allowed', 'language-not-supported'].includes(e.error)) {
        wanted = false; onState('blocked', e.error);
      } else if (e.error === 'network' || e.error === 'audio-capture') { troubled = true; onState('trouble', e.error); }
    });
    r.onend = alive(() => {
      const healthy = started && (!lastError || lastError === 'no-speech') && Date.now() - startedAt > 1500;
      rec = null; started = false;
      onSessionEnd();
      if (healthy) fails = 0;
      schedule(healthy ? 150 : backoff());
    });
    try { r.start(); } catch { rec = null; schedule(backoff()); }
  }

  // Manche Sitzungen hängen und melden sich nie wieder. Sie werden ersetzt.
  setInterval(() => {
    if (!wanted || !rec) return;
    const now = Date.now();
    // Vor dem ersten Start kann noch die Frage nach der Erlaubnis offen sein.
    const stuck = started ? now - lastEvent > 45000 : now - startedAt > (everStarted ? 8000 : 90000);
    if (stuck) { onSessionEnd(); drop(); schedule(300); }
  }, 4000);

  return {
    start() { if (wanted) return; wanted = true; fails = 0; troubled = false; open(); },
    stop() { wanted = false; clearTimeout(retry); drop(); },
    kick() { if (wanted && !rec) { fails = 0; open(); } },
    get running() { return wanted; },
  };
}

export function init({ bus, settings, commands, game, ui, storage, h }) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  const secure = window.isSecureContext;
  const canVoice = !!SR && secure;
  const canClap = secure && !!navigator.mediaDevices?.getUserMedia && !!(window.AudioContext || window.webkitAudioContext);

  const group = 'Sprachsteuerung';
  settings.register({ key: 'voice.on', label: 'Auf Sprache hören', type: 'toggle', default: false, group, hint: 'Sag „weiter“ und der nächste Kardinal ist dran.' });
  settings.register({ key: 'voice.mode', label: 'Empfindlichkeit', type: 'select', default: 'normal', group, options: MODES.map(({ value, label }) => ({ value, label })), hint: '„Streng“ reagiert nur auf „Konklave weiter“.' });
  if (canClap) settings.register({ key: 'voice.clap', label: 'Zweimal klatschen für „weiter“', type: 'toggle', default: false, group, hint: 'Funktioniert, solange die Spracherkennung aus ist.' });

  let status = { state: 'off', message: '' };
  let blocked = null;          // Text eines Problems, das nur ein Antippen löst
  let needsTap = false;
  let graceUntil = 0, graceTimer = null;
  let muted = false, muteTimer = null;
  let pollTimer = null, heardTimer = null, lastNote = '';

  const customWord = () => String(storage.get('voice.customWord', '') ?? '').trim();
  const tracker = createTracker({
    getCommands: () => commands.all(),
    getOptions: () => ({ mode: settings.get('voice.mode'), customWord: customWord() }),
  });

  // ---- Anzeige ----
  const views = [];
  // Kleiner Knopf in der Kopfzeile, damit der Zustand auch ohne Scrollen sichtbar ist.
  const mini = h('button', { class: 'icon-btn voice-mini', type: 'button', onclick: () => onMic() });
  function widget(place) {
    const title = h('strong', { class: 'voice-title' });
    const line = h('span', { class: 'voice-line' });
    const hit = h('span', { class: 'voice-hit' });
    const button = h('button', { class: 'voice-mic', type: 'button', onclick: onMic }, h('span', { class: 'voice-ring', 'aria-hidden': 'true' }), h('span', { class: 'voice-icon', 'aria-hidden': 'true' }));
    const el = h('div', { class: `voice voice-${place}`, role: 'group', 'aria-label': 'Sprachsteuerung' }, button,
      h('div', { class: 'voice-text' }, h('span', { role: 'status', class: 'voice-title-wrap' }, title), line, hit),
      h('button', { class: 'icon-btn voice-help', type: 'button', 'aria-label': 'Sprachbefehle ansehen', html: ICON.help, onclick: openHelp }));
    views.push({ el, title, line, hit, button });
    return el;
  }
  const example = () => (settings.get('voice.mode') === 'strict' ? '„Konklave weiter“' : customWord() ? `„${customWord()}“ oder „weiter“` : '„weiter“');

  function setStatus(state, message = '', title = '') {
    const changed = status.state !== state || status.message !== message;
    status = { state, message, title };
    if (changed) bus.emit('voice:status', { state, message });
    paint();
  }
  function paint() {
    const on = settings.get('voice.on');
    const live = status.state === 'listening';
    const titles = { listening: 'Ich höre zu', paused: 'Mikrofon macht Pause', error: 'Mikrofon braucht Hilfe', unsupported: 'Sprache geht hier nicht', off: 'Sprachsteuerung ist aus' };
    const idle = BRIEF.get(status.message) ?? (status.message || (live ? `Sag ${example()}.` : 'Tippe auf das Mikrofon und sag „weiter“.'));
    const stops = tapStops();
    const icon = live || status.state === 'paused' ? ICON.mic : ICON.micOff;
    mini.dataset.state = status.state;
    mini.title = status.title || titles[status.state];
    mini.innerHTML = icon;
    for (const b of [mini, ...views.map((v) => v.button)]) {
      b.setAttribute('aria-pressed', String(!!on && canVoice));
      b.setAttribute('aria-label', stops ? 'Sprachsteuerung ausschalten' : 'Sprachsteuerung einschalten');
    }
    for (const v of views) {
      v.el.dataset.state = status.state;
      v.title.textContent = status.title || titles[status.state];
      if (!lastNote) v.line.textContent = idle;
      const box = v.button.querySelector('.voice-icon');
      if (box.dataset.icon !== status.state) { box.innerHTML = icon; box.dataset.icon = status.state; }
    }
  }
  function note(text, label = '', ok = true) {
    const short = text.split(/\s+/).slice(-7).join(' ');
    lastNote = short;
    for (const v of views) {
      v.line.textContent = `Gehört: „${short}“`;
      if (label) {
        v.hit.replaceChildren(h('span', { class: 'voice-check', html: ok ? ICON.check : '' }), label);
        v.el.classList.toggle('voice-flash', false); void v.el.offsetWidth;
        v.el.classList.toggle('voice-flash', ok);
        v.el.classList.toggle('voice-miss', !ok);
        v.el.classList.add('voice-has-hit');
      }
    }
    clearTimeout(heardTimer);
    heardTimer = setTimeout(() => {
      lastNote = '';
      for (const v of views) v.el.classList.remove('voice-has-hit', 'voice-flash', 'voice-miss');
      paint();
    }, label ? 2600 : 5000);
  }

  // ---- Erkennung ----
  function check() {
    clearTimeout(pollTimer);
    const now = Date.now();
    const r = tracker.poll(now);
    if (r) {
      const spoken = r.text || r.phrase;
      // Erst melden, dann ausführen, damit die Anzeige auch beim Ausschalten stimmt.
      const label = r.id && commands.get(r.id)?.label;
      const done = !!r.id && commands.canRun(r.id);
      note(spoken, done ? label : 'Das geht gerade nicht', done);
      bus.emit('voice:heard', { text: spoken, commandId: done ? r.id : null });
      if (done) { try { commands.run(r.id, { source: 'voice' }); } catch (e) { console.error('[voice]', e); } }
    }
    if (tracker.dueAt != null) pollTimer = setTimeout(check, Math.max(10, tracker.dueAt - now));
    return !!r;
  }
  const recognizer = canVoice && createRecognizer(SR, {
    onResults(results) {
      if (muted) { tracker.absorb(results, Date.now()); return; }
      tracker.feed(results, Date.now());
      const last = results[results.length - 1];
      const text = last?.[0]?.transcript?.trim() ?? '';
      if (!check() && text && !views[0].el.classList.contains('voice-has-hit')) {
        note(text);
        bus.emit('voice:heard', { text, commandId: null });
      }
    },
    onSessionEnd() { tracker.endSession(Date.now()); check(); tracker.clear(); },
    onState(kind, error) {
      if (kind === 'listening') { blocked = null; needsTap = false; setStatus('listening'); return; }
      if (kind === 'trouble') { setStatus('error', error === 'network' ? TEXT.network : TEXT.capture); return; }
      if (error === 'not-allowed') { explainRefusal(); return; }
      blocked = error === 'service-not-allowed' ? TEXT.service : TEXT.language;
      sync();
    },
  });

  const micPermission = async () => {
    try { return (await navigator.permissions.query({ name: 'microphone' })).state; } catch { return 'unknown'; }
  };
  async function explainRefusal() {
    // Ohne frisches Antippen lehnen manche Browser ab, obwohl das Mikrofon erlaubt ist.
    needsTap = true;
    const byTap = tapped;
    sync();
    const p = await micPermission();
    if (needsTap && (p === 'denied' || byTap)) { needsTap = false; blocked = TEXT.denied; sync(); }
  }

  // Entscheidet an einer Stelle, ob das Mikrofon gerade laufen soll.
  function sync() {
    const on = !!settings.get('voice.on');
    const place = game.isLive || Date.now() < graceUntil;
    const run = canVoice && on && !blocked && !needsTap && place && !document.hidden;
    if (canVoice) {
      if (run && !recognizer.running) { recognizer.start(); if (status.state !== 'listening') setStatus('paused', 'Falls der Browser fragt, erlaube bitte das Mikrofon.', 'Mikrofon startet'); }
      else if (!run && recognizer.running) { recognizer.stop(); tracker.clear(); clearTimeout(pollTimer); }
    }
    syncClap(place);
    if (run) { paint(); return; }
    if (!canVoice) {
      if (clap.on) setStatus('off', clap.problem || 'Klatsche zweimal kurz hintereinander, dann ist der nächste Kardinal dran.', 'Klatschen ist an');
      else setStatus('unsupported', secure ? 'Tippe hier, um Hilfe zu bekommen.' : 'Der Timer braucht dafür eine sichere Adresse mit https://.');
    } else if (on && blocked) setStatus('error', blocked);
    else if (on && needsTap) setStatus('paused', TEXT.tap, 'Mikrofon wartet');
    else if (on) setStatus('paused', document.hidden ? 'Ich höre wieder zu, sobald der Timer sichtbar ist.' : 'Ich höre zu, sobald das Spiel läuft.', 'Mikrofon ist bereit');
    else setStatus('off', clap.on ? clap.problem || 'Klatsche zweimal kurz hintereinander, dann ist der nächste Kardinal dran.' : '', clap.on ? 'Klatschen ist an' : '');
  }

  let tapped = false; // Ein Antippen ging dem letzten Start voraus
  function markTap() { tapped = true; setTimeout(() => { tapped = false; }, 60000); }
  // Außerhalb des Spiels hört das Mikrofon nur eine begrenzte Zeit zu.
  function listenAWhile(ms = SETUP_LISTEN_MS) {
    if (game.isLive) return;
    graceUntil = Date.now() + ms;
    clearTimeout(graceTimer);
    graceTimer = setTimeout(sync, ms + 50);
  }
  // Ein Tipp schaltet nur aus, wenn das Mikrofon läuft oder im Spiel laufen würde.
  const tapStops = () => canVoice && settings.get('voice.on') && !blocked && !needsTap && (game.isLive || recognizer.running);
  function onMic() {
    if (!canVoice) { openHelp(); return; }
    const on = settings.get('voice.on');
    if (tapStops()) { settings.set('voice.on', false); return; }
    blocked = null; needsTap = false;
    markTap(); listenAWhile();
    if (on) sync(); else settings.set('voice.on', true);
  }

  settings.on('voice.on', (on) => {
    blocked = null; needsTap = false; lastNote = '';
    if (on && !canVoice) { settings.set('voice.on', false); openHelp(); return; }
    if (on) { markTap(); listenAWhile(); }
    sync();
  });
  settings.on('voice.mode', () => { tracker.clear(); paint(); });
  settings.on('voice.clap', (on) => { clap.problem = ''; if (on) listenAWhile(); sync(); });

  // Nach dem Neuladen genügt ein beliebiges Antippen, denn die Sprachsteuerung war schon eingeschaltet.
  document.addEventListener('click', (e) => {
    if (clap.ctx?.state === 'suspended') clap.ctx.resume().catch(() => {});
    if (!needsTap || !settings.get('voice.on') || e.target.closest?.('.voice-mic, .voice-mini')) return;
    needsTap = false; markTap();
    setTimeout(sync, 0);
  }, true);

  document.addEventListener('visibilitychange', sync);
  window.addEventListener('pagehide', () => { if (canVoice) recognizer.stop(); stopClap(); });
  window.addEventListener('pageshow', (e) => { if (e.persisted) sync(); });
  window.addEventListener('online', () => canVoice && recognizer.kick());
  let lastPhase = null;
  bus.on('state', (s) => {
    if (s.phase === lastPhase) return;
    const wasLive = lastPhase === 'playing' || lastPhase === 'paused';
    lastPhase = s.phase;
    if (game.isLive) graceUntil = 0;
    else if (s.phase === 'ended' && wasLive) listenAWhile(ENDED_LISTEN_MS);
    sync();
  });
  // Wer genau beim automatischen Wechsel „weiter“ sagt, soll den Nächsten nicht überspringen.
  bus.on('turn:start', () => tracker.lock('next', Date.now() + 1200));

  // Eigene Ansagen überhören
  function mute(ms) { muted = true; clearTimeout(muteTimer); muteTimer = setTimeout(() => { muted = false; }, ms); }
  bus.on('speech:start', () => { mute(12000); });
  bus.on('speech:end', () => mute(600));
  // Das Klatschen darf nie durch Töne der App ausgelöst werden, sonst springt der Timer von selbst weiter.
  // Die Spracherkennung hört währenddessen normal weiter zu.
  const deafen = (ms) => { clap.deafUntil = Math.max(clap.deafUntil, Date.now() + ms); };
  const soundsOn = () => settings.get('audio.on') !== false && settings.get('audio.effects') !== false;
  bus.on('sound', (e) => deafen(['win', 'robber'].includes(e?.name) ? 4000 : 2000));
  for (const name of ['turn:start', 'pause', 'resume', 'time:add', 'game:undo', 'round', 'dice:rolled', 'score:changed']) bus.on(name, () => deafen(3000));
  for (const name of ['timeout', 'score:win']) bus.on(name, () => deafen(8000));
  bus.on('second', ({ seconds }) => { if (soundsOn() && seconds <= 11 && seconds >= 0) deafen(2500); });

  // ---- Klatschen als Ersatz ----
  const clap = { on: false, problem: '', ctx: null, stream: null, timer: null, token: 0, deafUntil: 0 };
  function syncClap(place) {
    clap.on = canClap && !!settings.get('voice.clap') && !settings.get('voice.on');
    const run = clap.on && place && !document.hidden && !clap.problem;
    if (run && !clap.token) startClap(); else if (!run && clap.token) stopClap();
  }
  let clapSeq = 0;
  async function startClap() {
    const token = clap.token = ++clapSeq;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false } });
      if (clap.token !== token) { stream.getTracks().forEach((t) => t.stop()); return; }
      const ctx = new (window.AudioContext || window.webkitAudioContext)();
      const node = ctx.createAnalyser();
      node.fftSize = 16384; // etwa 0,3 s Ton, damit auch bei ruckelnder Anzeige kein Klatschen fehlt
      ctx.createMediaStreamSource(stream).connect(node);
      ctx.resume().catch(() => {});
      const data = new Uint8Array(node.fftSize);
      const detector = createClapDetector();
      Object.assign(clap, { stream, ctx });
      const slice = Math.round(ctx.sampleRate / 100);
      let last = ctx.currentTime;
      clap.timer = setInterval(() => {
        const t = ctx.currentTime;
        const count = Math.min(Math.floor(data.length / slice), Math.floor((t - last) * 100));
        if (count < 1) return;
        last = t;
        node.getByteTimeDomainData(data);
        const deaf = muted || Date.now() < clap.deafUntil;
        // Nur den neuen Ton prüfen, in Stücken von 10 ms.
        let clapped = false;
        for (let k = count; k > 0; k--) {
          let peak = 0;
          if (!deaf) for (let i = data.length - k * slice, end = i + slice; i < end; i++) peak = Math.max(peak, Math.abs(data[i] - 128) / 128);
          if (detector.feed(peak, t * 1000 - k * 10)) clapped = true;
        }
        if (!clapped) return;
        const id = ['next', 'resume'].find((x) => commands.canRun(x));
        note('zweimal geklatscht', id ? commands.get(id).label : 'Das geht gerade nicht', !!id);
        if (id) commands.run(id, { source: 'voice' });
      }, 40);
    } catch (e) {
      if (clap.token !== token) return;
      stopClap();
      clap.problem = e?.name === 'NotAllowedError' ? TEXT.denied : TEXT.capture;
      sync();
    }
  }
  function stopClap() {
    clap.token = 0; clearInterval(clap.timer);
    clap.stream?.getTracks().forEach((t) => t.stop());
    clap.ctx?.close().catch(() => {});
    clap.stream = clap.ctx = null;
  }

  // ---- Hilfe ----
  function openHelp() {
    if (document.querySelector('dialog.voice-sheet')) return;
    const problem = !secure ? TEXT.insecure : !SR ? TEXT.unsupported : settings.get('voice.on') ? blocked : null;
    const list = h('ul', { class: 'voice-commands' });
    const fillList = () => {
      const wake = settings.get('voice.mode') === 'strict' ? 'Konklave ' : '';
      list.replaceChildren(...commands.all().filter((c) => c.phrases?.length).map((c) => {
        const own = c.id === 'next' && customWord() ? [customWord()] : [];
        return h('li', {}, h('span', {}, c.label), h('span', { class: 'voice-phrases' }, [...own, ...c.phrases].map((p) => h('q', {}, wake + p))));
      }));
    };
    fillList();
    const modes = h('fieldset', { class: 'voice-modes' }, h('legend', {}, 'Wie genau soll ich hinhören?'),
      MODES.map((m) => h('label', { class: 'voice-mode' },
        h('input', { type: 'radio', name: 'voice-mode', value: m.value, checked: settings.get('voice.mode') === m.value, onchange: () => { settings.set('voice.mode', m.value); fillList(); } }),
        h('span', {}, h('strong', {}, m.label), h('small', {}, m.hint)))));
    const word = h('div', { class: 'voice-word' }, h('label', { for: 'voice-word' }, 'Eigenes Wort für „weiter“'),
      h('input', { id: 'voice-word', class: 'field', type: 'text', maxLength: 30, autocomplete: 'off', placeholder: 'Zum Beispiel: Habemus Papam', value: customWord(),
        oninput: (e) => { storage.set('voice.customWord', e.target.value.trim()); fillList(); paint(); } }),
      h('small', {}, 'Nimm ein deutliches Wort, das am Tisch sonst selten fällt.'));
    const clapRow = canClap && h('div', { class: 'setting-row' }, h('label', { for: 'voice-clap' }, 'Zweimal klatschen für „weiter“',
      h('small', {}, 'Funktioniert, solange die Spracherkennung aus ist. In den ersten drei Sekunden eines Zuges und während des Countdowns zählt es nicht, weil der Timer dann selbst Töne spielt.')),
    h('input', { id: 'voice-clap', type: 'checkbox', class: 'switch', role: 'switch', checked: !!settings.get('voice.clap'), onchange: (e) => settings.set('voice.clap', e.target.checked) }));
    ui.sheet({ title: 'Sprachsteuerung', className: 'voice-sheet', body: h('div', { class: 'voice-guide' },
      problem && h('p', { class: 'voice-problem' }, problem),
      canVoice && h('p', {}, 'Lege das Gerät in die Mitte des Tisches. Sag am Ende deines Zuges laut und deutlich „weiter“. Dann ist der nächste Kardinal dran.'),
      canVoice && modes, canVoice && word,
      canVoice && h('h3', {}, 'Das kannst du sagen'), canVoice && list,
      canVoice && h('p', { class: 'voice-small' }, 'Die Befehle „zurück“ und „Spiel beenden“ wirken nur, wenn du sie ohne weitere Wörter sagst. Du kannst auch „Konklave“ davor sagen.'),
      clapRow,
      canVoice && h('h3', {}, 'Was passiert mit dem Ton?'),
      canVoice && h('p', { class: 'voice-small' }, 'Der Timer speichert keine Aufnahmen. Viele Browser schicken den Ton aber zum Erkennen an ihren Hersteller, zum Beispiel an Google oder Apple. Dafür brauchst du meist Internet. Das Klatschen wird direkt auf deinem Gerät erkannt.'),
      canVoice && h('p', { class: 'voice-small' }, 'Manche Android-Handys piepsen, wenn das Mikrofon neu startet. Das macht der Browser. Der Timer kann es leider nicht abschalten.')) });
  }

  commands.register({ id: 'voice', label: 'Mikrofon an oder aus', phrases: ['mikrofon aus'], keys: ['v'], run: onMic });
  ui.slot('topbar')?.prepend(mini);
  ui.slot('game-widgets')?.append(widget('game'));
  ui.slot('setup-extra')?.append(widget('setup'));
  sync();
}
