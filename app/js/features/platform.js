// Alles rund um das Gerät: Tastatur, Wischen, Bildschirm wach halten, Vollbild, Installation und Updates.
export const VERSION = '2.0';

const svg = (d) => `<svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${d}"/></svg>`;
const ICONS = {
  enter: svg('M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5'),
  exit: svg('M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5'),
  lock: svg('M6 11h12v9H6zM8.5 11V8a3.5 3.5 0 0 1 7 0v3'),
  update: svg('M20 11a8 8 0 0 0-14.5-4L3 9.5M3 4v5.5h5.5M4 13a8 8 0 0 0 14.5 4l2.5-2.5M21 20v-5.5h-5.5'),
};
const KEY_NAMES = { ' ': 'Leertaste', Enter: 'Enter', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', Escape: 'Esc' };
const FIELDS = 'input, textarea, select, [contenteditable=""], [contenteditable="true"]';
const CONTROLS = 'button, a[href], summary, [role="button"], [role="switch"], [role="tab"]';

export function init(app) {
  const { bus, settings, commands, game, ui, h } = app;
  const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // Ein iPad gibt sich als Mac aus, hat aber einen Touchscreen.
  const isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent) || (/Mac/.test(navigator.platform) && navigator.maxTouchPoints > 1);

  settings.register({ key: 'platform.wakelock', label: 'Bildschirm während des Spiels anlassen', type: 'toggle', default: true, group: 'Gerät',
    hint: 'wakeLock' in navigator ? 'In einer langen Pause darf der Bildschirm ausgehen.' : 'Dieser Browser kann das hier leider nicht. Stelle die Bildschirmsperre am Gerät aus.' });
  settings.register({ key: 'platform.swipe', label: 'Nach links wischen beendet den Zug', type: 'toggle', default: false, group: 'Gerät',
    hint: 'Der Wisch muss lang und waagerecht sein, damit er nicht aus Versehen auslöst.' });

  initKeyboard();
  initSwipe();
  initWakeLock();
  initFullscreen();
  const secure = initSecureHint();
  const install = initInstall();
  const updates = initUpdates();

  const help = () => openHelp();
  commands.register({ id: 'help', label: 'Hilfe und Tastenkürzel', keys: ['?'], run: help });
  ui.slot('setup-extra')?.append(h('footer', { class: 'platform-foot' },
    install.button, h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => commands.run('help') }, 'Hilfe und Version')));
  if (secure) ui.slot('setup-extra')?.prepend(secure);

  // ---------- Tastatur ----------
  function initKeyboard() {
    document.addEventListener('keydown', (e) => {
      if (e.defaultPrevented || e.isComposing || e.ctrlKey || e.metaKey || e.altKey) return;
      const el = e.target instanceof Element ? e.target : document.body;
      if (el.closest(FIELDS) || document.querySelector('dialog[open]')) return;
      const press = e.key === ' ' || e.key === 'Enter';
      if (press && el.closest(CONTROLS)) {
        // Der Browser klickt den Knopf selbst. Gehaltenes Enter würde sonst viele Züge überspringen.
        if (e.repeat) e.preventDefault();
        return;
      }
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      const matches = commands.all().filter((c) => c.keys?.some((k) => (k.length === 1 ? k.toLowerCase() : k) === key));
      if (!matches.length) return;
      if (game.isLive || !press) e.preventDefault(); // Leertaste und Pfeile sollen die Seite nicht verschieben
      if (e.repeat) return;
      const cmd = matches.find((c) => commands.canRun(c.id));
      if (cmd) commands.run(cmd.id, { source: 'key' });
    });
  }

  // ---------- Wischen ----------
  function initSwipe() {
    const view = document.getElementById('view-game');
    let from = null;
    view.addEventListener('touchstart', (e) => {
      const t = e.touches[0];
      const edge = 28; // Am Rand liegt die Zurück-Geste des Systems.
      from = settings.get('platform.swipe') && e.touches.length === 1 && !e.target.closest(FIELDS)
        && t.clientX > edge && t.clientX < innerWidth - edge ? { x: t.clientX, y: t.clientY, at: e.timeStamp } : null;
    }, { passive: true });
    view.addEventListener('touchcancel', () => { from = null; });
    view.addEventListener('touchend', (e) => {
      if (!from || e.touches.length) return;
      const t = e.changedTouches[0];
      const dx = from.x - t.clientX;
      const dy = Math.abs(t.clientY - from.y);
      const quick = e.timeStamp - from.at < 700;
      from = null;
      if (!quick || dx < Math.min(220, innerWidth * 0.35) || dy > dx * 0.4) return;
      if (e.cancelable) e.preventDefault(); // kein zusätzlicher Klick auf einen Knopf unter dem Finger
      commands.run('next', { source: 'swipe' });
    }, { passive: false });
  }

  // ---------- Bildschirm wach halten ----------
  function initWakeLock() {
    if (!('wakeLock' in navigator)) return;
    const PAUSE_MS = 10 * 60 * 1000;
    let lock = null;
    let asking = false;
    let longPause = false;
    let pauseTimer = null;
    const wanted = () => settings.get('platform.wakelock') && game.isLive && !longPause && document.visibilityState === 'visible';

    async function sync() {
      if (!wanted()) { lock?.release().catch(() => {}); lock = null; return; }
      if (lock || asking) return;
      asking = true;
      try {
        const mine = await navigator.wakeLock.request('screen');
        lock = mine;
        mine.addEventListener('release', () => { if (lock === mine) lock = null; });
      } catch { /* Zum Beispiel im Stromsparmodus. Der nächste Wechsel versucht es erneut. */ }
      asking = false;
      if (lock && !wanted()) sync();
    }
    let phase = null;
    bus.on('state', (s) => {
      if (s.phase === phase) return;
      phase = s.phase;
      clearTimeout(pauseTimer);
      longPause = false;
      if (phase === 'paused') pauseTimer = setTimeout(() => { longPause = true; sync(); }, PAUSE_MS);
      sync();
    });
    bus.on('turn:start', sync);
    settings.on('platform.wakelock', sync);
    document.addEventListener('visibilitychange', sync);
  }

  // ---------- Vollbild ----------
  function initFullscreen() {
    const root = document.documentElement;
    const request = root.requestFullscreen ?? root.webkitRequestFullscreen;
    const supported = request && (document.fullscreenEnabled ?? document.webkitFullscreenEnabled);
    if (!supported || standalone) return;
    const active = () => !!(document.fullscreenElement ?? document.webkitFullscreenElement);
    const button = h('button', { class: 'icon-btn platform-fullscreen', type: 'button', onclick: () => commands.run('fullscreen') });
    const paint = () => {
      button.innerHTML = active() ? ICONS.exit : ICONS.enter;
      button.setAttribute('aria-label', active() ? 'Vollbild beenden' : 'Vollbild');
      button.title = button.getAttribute('aria-label');
    };
    commands.register({ id: 'fullscreen', label: 'Vollbild', keys: ['f'], run: async () => {
      try {
        if (active()) await (document.exitFullscreen ?? document.webkitExitFullscreen).call(document);
        else await request.call(root);
      } catch { ui.toast('Der Browser hat das Vollbild abgelehnt.'); }
    } });
    document.addEventListener('fullscreenchange', paint);
    document.addEventListener('webkitfullscreenchange', paint);
    paint();
    ui.slot('topbar')?.append(button);
  }

  // ---------- Hinweis auf die sichere Adresse ----------
  function initSecureHint() {
    if (isSecureContext) return null;
    const action = h('div', { class: 'platform-secure-action' });
    // Nur der mitgelieferte Server kennt diese Datei. Andere Server antworten mit 404.
    fetch('server-info.json').then((r) => (r.ok ? r.json() : null)).then((info) => {
      if (!info?.httpsPort) return;
      const url = `https://${location.hostname}:${info.httpsPort}/`;
      action.append(h('a', { class: 'btn btn-primary', href: url }, 'Sichere Adresse öffnen'));
      if (info.ownCertificate) action.append(h('small', {}, 'Beim ersten Mal warnt der Browser, weil dein eigener Server das Zertifikat ausgestellt hat. Die Anleitung steht in der README.'));
    }).catch(() => {});
    return h('aside', { class: 'platform-secure' },
      h('span', { class: 'platform-secure-icon', 'aria-hidden': 'true', html: ICONS.lock }),
      h('div', {}, h('strong', {}, 'Die Sprachsteuerung braucht HTTPS'),
        h('p', {}, 'Über diese Adresse sperrt der Browser das Mikrofon. Auch der Bildschirm kann während des Spiels ausgehen.'), action));
  }

  // ---------- Installation ----------
  function initInstall() {
    let prompt = null;
    const button = h('button', { class: 'btn btn-ghost', type: 'button', hidden: standalone || !isIOS, onclick: run }, 'App installieren');
    addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); prompt = e; button.hidden = false; });
    addEventListener('appinstalled', () => { prompt = null; button.hidden = true; ui.toast('Der Timer ist installiert.'); });

    async function run() {
      if (prompt) {
        const p = prompt;
        prompt = null; // Der Browser erlaubt jede Anfrage nur einmal.
        button.hidden = true;
        await p.prompt();
        return;
      }
      ui.sheet({ title: 'App installieren', className: 'platform-install', body: h('div', {},
        h('ol', {},
          h('li', {}, 'Öffne diese Seite in Safari.'),
          h('li', {}, 'Tippe auf das Teilen-Symbol. Das ist das Quadrat mit dem Pfeil nach oben.'),
          h('li', {}, 'Wähle „Zum Home-Bildschirm“ und tippe auf „Hinzufügen“.')),
        h('p', { class: 'platform-note' }, 'In der installierten App erlaubt Apple die Spracherkennung oft nicht. Wenn „Weiter“ dort nicht ankommt, spiele direkt in Safari.')) });
    }
    return { button };
  }

  // ---------- Offline und Updates ----------
  function initUpdates() {
    const api = { build: null, ready: false, available: false, apply: () => {} };
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    // Beim Entwickeln stört ein Cache. Mit ?sw lässt er sich auch lokal testen.
    if (!('serviceWorker' in navigator) || (local && !new URLSearchParams(location.search).has('sw'))) return api;

    let later = false;
    const bar = h('div', { class: 'platform-update', role: 'status', hidden: true },
      h('span', { class: 'platform-update-icon', 'aria-hidden': 'true', html: ICONS.update }),
      h('span', { class: 'platform-update-text' }, 'Neue Version verfügbar'),
      h('button', { class: 'btn btn-primary', type: 'button', onclick: () => api.apply() }, 'Jetzt laden'),
      h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => { later = true; paint(); } }, 'Später'));
    document.body.append(bar);
    // Während eines Spiels bleibt der Hinweis weg. Nach dem Spiel erscheint er.
    const paint = () => { bar.hidden = !api.available || later || game.isLive; };
    bus.on('state', paint);

    const ask = async (type) => {
      const reg = await navigator.serviceWorker.ready;
      return new Promise((resolve) => {
        const { port1, port2 } = new MessageChannel();
        const timer = setTimeout(() => resolve(null), 60000);
        port1.onmessage = (e) => { clearTimeout(timer); resolve(e.data?.ok ? e.data : null); };
        reg.active.postMessage({ type }, [port2]);
      });
    };
    const take = (status) => {
      if (!status) return;
      Object.assign(api, { build: status.version, ready: !!status.version, available: status.update });
      paint();
    };
    api.apply = async () => {
      await ask('apply');
      location.reload(); // Ein laufendes Spiel ist gespeichert und kommt pausiert zurück.
    };

    let last = 0;
    async function check() {
      if (Date.now() - last < 60000 || !navigator.onLine) return;
      last = Date.now();
      try {
        (await navigator.serviceWorker.getRegistration())?.update().catch(() => {});
        take(await ask('check'));
      } catch { /* offline */ }
    }
    navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' }).then(async () => {
      take(await ask('status'));
      setTimeout(check, 3000);
    }).catch(() => { /* Bei einem nicht vertrauten Zertifikat verbietet der Browser den Offline-Speicher. */ });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
    bus.on('game:end', check);
    return api;
  }

  // ---------- Hilfe ----------
  function openHelp() {
    const rows = commands.all().filter((c) => c.keys?.length).map((c) => h('tr', {},
      h('th', { scope: 'row' }, c.label),
      h('td', {}, c.keys.map((k) => h('kbd', {}, KEY_NAMES[k] ?? (k.length === 1 ? k.toUpperCase() : k))))));
    const offline = updates.ready ? 'Der Timer ist gespeichert und läuft auch ohne Internet.'
      : 'Der Timer ist auf diesem Gerät noch nicht für den Betrieb ohne Internet gespeichert.';
    ui.sheet({ title: 'Hilfe', className: 'platform-help', body: h('div', {},
      h('section', {}, h('h3', {}, 'App'),
        h('p', {}, `Version ${VERSION}${updates.build ? ` (${updates.build.slice(0, 7)})` : ''}`),
        h('p', { class: 'platform-note' }, offline),
        updates.available && h('p', { class: 'platform-note' }, game.isLive
          ? 'Eine neue Version ist da. Beim Laden bleibt dein Spiel erhalten und startet in der Pause.' : 'Eine neue Version ist da.'),
        updates.available && h('button', { class: 'btn btn-primary', type: 'button', onclick: () => updates.apply() }, 'Neue Version laden')),
      h('section', {}, h('h3', {}, 'Tastenkürzel'), h('table', {}, h('tbody', {}, rows)))) });
  }
}
