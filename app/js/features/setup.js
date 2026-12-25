// Startbildschirm: Spieler, Sitzordnung, Regeln, Stammrunden, Auslosung und das Bearbeiten im Spiel.
const MIN = 3, MAX = 6;
const ORDER = ['Blau', 'Rot', 'Weiß', 'Orange', 'Grün', 'Lila'];
const ALIASES = ['Wollino', 'Erzbaldo', 'Lehmbert', 'Kornelius', 'Holzapfel', 'Räubertus', 'Tauschetti', 'Hafenzio', 'Rittersporn', 'Siebenelli', 'Schafskopf', 'Straßiani'];
const PRESETS = [{ label: 'Blitz', ms: 30000 }, { label: 'Normal', ms: 90000 }, { label: 'Gemütlich', ms: 180000 }];
const TIME = { min: 10000, max: 1200000, step: 5000 };
const VP = { min: 3, max: 25, step: 1 };
const DEFAULT_RULES = { turnMs: 90000, bonus: false, onTimeout: 'next', targetVP: 10 };

const svg = (inner, size = 22) => `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
const ICON = {
  // Kardinal von vorn: Scheitelkäppchen, Gesicht, Schultern mit Kreuz
  hat: '<svg viewBox="0 0 24 24" width="32" height="32" fill="currentColor" aria-hidden="true"><path d="M7.4 7.2a4.6 4.6 0 0 1 9.2 0z"/><path d="M7.6 8.6h8.8v.6a4.4 4.4 0 0 1-8.8 0z" opacity=".72"/><path fill-rule="evenodd" d="M2.5 22c0-5 3.6-7.4 6.6-7.8L12 16.4l2.9-2.2c3 .4 6.6 2.8 6.6 7.8zm8.9-4.2v1.1h-1.1v1.2h1.1V22h1.2v-1.9h1.1v-1.2h-1.1v-1.1z"/></svg>',
  mitre: svg('<path d="M6 20.5 4.5 11.5C7.5 9 10.3 6 12 2.5c1.7 3.5 4.5 6.5 7.5 9L18 20.5z"/><path d="M12 3v13M5.3 16h13.4"/>', 24),
  grip: svg('<path d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01" stroke-width="3"/>'),
  up: svg('<path d="m6 14 6-6 6 6"/>'), down: svg('<path d="m6 10 6 6 6-6"/>'),
  plus: svg('<path d="M12 5v14M5 12h14"/>'), minus: svg('<path d="M5 12h14"/>'),
  trash: svg('<path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13"/>'),
  shuffle: svg('<path d="M3 7h3.5c5 0 5.5 10 10.5 10h4M3 17h3.5c1.8 0 3-1.3 4-3M13.5 10c.9-1.7 1.9-3 3.5-3h4M18.5 4.5 21 7l-2.5 2.5M18.5 14.5 21 17l-2.5 2.5"/>'),
  group: svg('<circle cx="9" cy="8" r="3.2"/><path d="M3 20c0-4 2.5-6 6-6s6 2 6 6M16 5.2a3.2 3.2 0 0 1 0 5.8M17.5 14.3c2.2.7 3.5 2.6 3.5 5.7"/>'),
};

const clamp = (v, lo, hi) => Math.min(hi, Math.max(lo, v));
const num = (v, r, fallback) => (Number.isFinite(v) ? clamp(Math.round(v / r.step) * r.step, r.min, r.max) : fallback);
const palette = (count) => ORDER.slice(0, count >= 5 ? 6 : 4);
const clock = (ms) => `${Math.floor(ms / 60000)}:${String(Math.round(ms / 1000) % 60).padStart(2, '0')}`;
const nameOf = (p) => p.name.trim() || p.alias;

export function init(app) {
  const { bus, storage, game, ui, h, commands, COLORS } = app;
  const root = document.getElementById('setup-root');
  let uid = 0;
  let draft = loadDraft();
  let openId = null;       // Spieler mit aufgeklapptem Bereich
  let drawing = null;      // laufende Auslosung
  let groupsSheet = null;
  let editSheet = null;
  let listEl, countEl, addBtn, chipsEl, summaryEl, liveEl;

  // ---------- Daten ----------
  function fixPlayers(raw) {
    const list = (Array.isArray(raw) ? raw : []).slice(0, MAX).map((p) => ({
      id: `s${uid++}`,
      name: typeof p?.name === 'string' ? p.name.slice(0, 24) : '',
      alias: ALIASES.includes(p?.alias) ? p.alias : null,
      color: p?.color,
    }));
    while (list.length < MIN) list.push({ id: `s${uid++}`, name: '', alias: null, color: null });
    const seenAlias = new Set();
    for (const p of list) {
      if (!p.alias || seenAlias.has(p.alias)) p.alias = freeAlias([...list, ...[...seenAlias].map((alias) => ({ alias }))]);
      seenAlias.add(p.alias);
    }
    fixColors(list);
    return list;
  }
  function freeAlias(list) {
    const free = ALIASES.filter((a) => !list.some((p) => p.alias === a || p.name?.trim() === a));
    return free[Math.floor(Math.random() * free.length)] ?? ALIASES[0];
  }
  function fixColors(list) {
    const allowed = palette(list.length), used = new Set();
    for (const p of list) { if (allowed.includes(p.color) && !used.has(p.color)) used.add(p.color); else p.color = null; }
    for (const p of list) if (!p.color) { p.color = allowed.find((c) => !used.has(c)); used.add(p.color); }
  }
  function loadDraft() {
    const s = storage.get('setup.last') ?? {};
    const players = fixPlayers(s.players);
    return {
      players,
      startId: (players[s.startIndex] ?? players[0]).id,
      turnMs: num(s.turnMs, TIME, DEFAULT_RULES.turnMs),
      bonus: !!s.bonus,
      onTimeout: s.onTimeout === 'overtime' ? 'overtime' : 'next',
      targetVP: num(s.targetVP, VP, DEFAULT_RULES.targetVP),
    };
  }
  const startIndex = () => Math.max(0, draft.players.findIndex((p) => p.id === draft.startId));
  const rulesOf = (c) => ({ turnMs: c.turnMs, bonus: c.bonus, onTimeout: c.onTimeout, targetVP: c.targetVP });
  function persist() {
    storage.set('setup.last', {
      players: draft.players.map(({ name, alias, color }) => ({ name, alias, color })),
      startIndex: startIndex(), ...rulesOf(draft),
    });
    paintSummary();
  }
  const knownNames = () => { const n = storage.get('setup.names', []); return Array.isArray(n) ? n.filter((x) => typeof x === 'string') : []; };
  function rememberNames(names) {
    const typed = names.map((n) => n.trim()).filter((n) => n && !ALIASES.includes(n));
    storage.set('setup.names', [...new Set([...typed, ...knownNames()])].slice(0, 24));
  }
  const loadGroups = () => { const g = storage.get('setup.groups', []); return Array.isArray(g) ? g.filter((x) => x?.name && Array.isArray(x.players)) : []; };

  function start() {
    if (game.isLive) return;
    rememberNames(draft.players.map((p) => p.name));
    persist();
    game.start({ players: draft.players.map((p) => ({ name: nameOf(p), color: p.color })), startIndex: startIndex(), ...rulesOf(draft) });
  }

  // ---------- Bausteine ----------
  const say = (text) => { liveEl.textContent = ''; requestAnimationFrame(() => { liveEl.textContent = text; }); };

  /** Zahl mit Minus und Plus. Gedrückt halten wiederholt den Schritt. */
  function stepper({ label, value, range, format, onChange }) {
    const out = h('output', { class: 'setup-step-value', 'aria-live': 'polite' }, format(value));
    const set = (v) => { value = clamp(v, range.min, range.max); out.textContent = format(value); onChange(value); };
    const button = (dir, text) => {
      let timer = null, repeated = false;
      const stop = () => { clearTimeout(timer); timer = null; };
      const repeat = (n) => {
        if (!btn.isConnected) return;
        repeated = true; set(value + dir * range.step);
        timer = setTimeout(() => repeat(n + 1), n > 12 ? 55 : 120);
      };
      const btn = h('button', {
        class: 'icon-btn setup-step-btn', type: 'button', 'aria-label': text, html: dir < 0 ? ICON.minus : ICON.plus,
        onpointerdown: (e) => { if (e.button) return; repeated = false; stop(); timer = setTimeout(() => repeat(0), 420); },
        onpointerup: stop, onpointerleave: stop, onpointercancel: stop, onblur: stop,
        oncontextmenu: (e) => e.preventDefault(),
        onclick: () => { stop(); if (repeated) { repeated = false; return; } set(value + dir * range.step); },
      });
      return btn;
    };
    const el = h('div', { class: 'setup-stepper', role: 'group', 'aria-label': label }, button(-1, `${label} verringern`), out, button(1, `${label} erhöhen`));
    return { el, set };
  }

  function rulesForm(cfg, onChange, { live = false } = {}) {
    const presets = h('div', { class: 'setup-presets', role: 'group', 'aria-label': 'Vorlagen für die Zugzeit' });
    const paintPresets = () => { for (const b of presets.children) b.setAttribute('aria-pressed', String(Number(b.dataset.ms) === cfg.turnMs)); };
    const time = stepper({ label: 'Zeit pro Zug', value: cfg.turnMs, range: TIME, format: clock, onChange: (v) => { cfg.turnMs = v; paintPresets(); onChange(); } });
    for (const p of PRESETS) presets.append(h('button', { class: 'setup-option', type: 'button', 'data-ms': p.ms, onclick: () => time.set(p.ms) }, h('span', {}, p.label), h('b', {}, clock(p.ms))));
    paintPresets();

    const hint = h('p', { class: 'setup-hint' });
    const modes = h('div', { class: 'setup-modes', role: 'group', 'aria-label': 'Wenn die Zeit abläuft' });
    const paintModes = () => {
      for (const b of modes.children) b.setAttribute('aria-pressed', String(b.dataset.mode === cfg.onTimeout));
      hint.textContent = cfg.onTimeout === 'next' ? 'Der nächste Kardinal ist sofort an der Reihe.' : 'Die Uhr zählt die Überzeit, bis jemand weiterschaltet.';
    };
    for (const [mode, label] of [['next', 'Automatisch wechseln'], ['overtime', 'Überzeit zählen']]) {
      modes.append(h('button', { class: 'setup-option', type: 'button', 'data-mode': mode, onclick: () => { cfg.onTimeout = mode; paintModes(); onChange(); } }, label));
    }
    paintModes();

    const vp = stepper({ label: 'Siegpunkte für den Sieg', value: cfg.targetVP, range: VP, format: String, onChange: (v) => { cfg.targetVP = v; onChange(); } });
    return h('div', { class: 'setup-rules' },
      h('div', { class: 'setup-rule setup-rule-time' },
        h('div', { class: 'setup-rule-line' }, h('div', { class: 'setup-label' }, 'Zeit pro Zug', live && h('small', {}, 'Die neue Zeit gilt ab dem nächsten Zug.')), time.el), presets),
      h('label', { class: 'setup-rule setup-rule-line' },
        h('span', { class: 'setup-label' }, 'Verbleibende Zeit auf die nächste Runde übertragen', h('small', {}, 'Wer schnell spielt, hat im nächsten Zug mehr Zeit.')),
        h('input', { type: 'checkbox', class: 'switch', role: 'switch', checked: cfg.bonus, onchange: (e) => { cfg.bonus = e.target.checked; onChange(); } })),
      h('div', { class: 'setup-rule' }, h('div', { class: 'setup-label' }, 'Wenn die Zeit abläuft'), modes, hint),
      h('div', { class: 'setup-rule setup-rule-line' }, h('div', { class: 'setup-label' }, 'Siegpunkte für den Sieg'), vp.el));
  }

  /** Farbwahl. Eine vergebene Farbe wird mit ihrem Besitzer getauscht. */
  function swatches(player, players, onPick) {
    return h('div', { class: 'setup-swatches', role: 'group', 'aria-label': `Farbe für ${nameOf(player)}` }, palette(players.length).map((c) => {
      const owner = players.find((p) => p.color === c && p !== player);
      const mine = player.color === c;
      return h('button', {
        class: 'setup-swatch', type: 'button', 'data-color': c, 'aria-pressed': String(mine),
        'aria-label': owner ? `${c}, mit ${nameOf(owner)} tauschen` : c, title: c,
        style: { '--c': COLORS[c].hex, '--ci': COLORS[c].ink },
        onclick: () => {
          if (mine) return;
          if (owner) owner.color = player.color;
          player.color = c;
          onPick(owner);
        },
      }, h('span', { 'aria-hidden': 'true' }, owner ? nameOf(owner)[0].toUpperCase() : ''));
    }));
  }

  // ---------- Startbildschirm ----------
  function render() {
    countEl = h('span', { class: 'setup-count' });
    listEl = h('ol', { class: 'setup-list' });
    chipsEl = h('div', { class: 'setup-groups' });
    summaryEl = h('p', { class: 'setup-summary' });
    liveEl = h('p', { class: 'setup-sr', 'aria-live': 'polite' });
    addBtn = h('button', { class: 'btn btn-ghost setup-add', type: 'button', onclick: addPlayer }, h('span', { class: 'setup-ico', html: ICON.plus }), 'Kardinal hinzufügen');
    root.replaceChildren(h('div', { class: 'setup' },
      h('h1', { class: 'setup-title' }, 'Hochwürdige Brüder, nehmt Platz.'),
      h('div', { class: 'setup-cols' },
        h('section', { class: 'setup-players', 'aria-label': 'Kardinäle' },
          h('div', { class: 'setup-section-head' }, h('h2', {}, 'Kardinäle ', countEl),
            h('button', { class: 'btn btn-ghost setup-small', type: 'button', onclick: openGroups }, h('span', { class: 'setup-ico', html: ICON.group }), 'Stammrunden')),
          chipsEl,
          h('p', { class: 'setup-hint' }, 'Sitzordnung im Uhrzeigersinn. Ohne eigenen Namen gilt der Vorschlag.'),
          listEl,
          h('div', { class: 'setup-actions' }, addBtn,
            h('button', { class: 'btn setup-draw-start', type: 'button', onclick: () => openDraw('start') }, h('span', { class: 'setup-ico', html: ICON.mitre }), 'Startspieler auslosen'),
            h('button', { class: 'btn setup-draw-order', type: 'button', onclick: () => openDraw('order') }, h('span', { class: 'setup-ico', html: ICON.shuffle }), 'Reihenfolge auslosen'))),
        h('section', { class: 'setup-regeln', 'aria-label': 'Regeln' }, h('div', { class: 'setup-section-head' }, h('h2', {}, 'Regeln')), rulesForm(draft, persist))),
      liveEl),
    h('div', { class: 'setup-bar' }, summaryEl, h('button', { class: 'btn btn-primary setup-go', type: 'button', onclick: () => commands.run('start') }, 'Konklave eröffnen')));
    paintGroups(); paintList(); paintSummary();
  }

  function paintSummary() {
    if (!summaryEl) return;
    summaryEl.textContent = `${draft.players.length} Kardinäle, ${clock(draft.turnMs)} pro Zug. ${nameOf(draft.players[startIndex()])} beginnt.`;
  }

  function paintList(focus) {
    countEl.textContent = `${draft.players.length}`;
    addBtn.hidden = draft.players.length >= MAX;
    listEl.replaceChildren(...draft.players.map(playerRow));
    if (focus) listEl.querySelector(focus)?.focus();
  }

  function setOpen(id) {
    openId = id;
    for (const li of listEl.children) {
      const open = li.dataset.id === id;
      li.querySelector('.setup-more').hidden = !open;
      li.querySelector('.setup-hat').setAttribute('aria-expanded', String(open));
    }
    if (id) paintQuick(id);
  }

  function paintQuick(id) {
    const p = draft.players.find((x) => x.id === id);
    const box = listEl.querySelector(`[data-id="${id}"] .setup-quick`);
    if (!p || !box) return;
    const taken = draft.players.map((x) => nameOf(x).toLowerCase());
    const names = knownNames().filter((n) => !taken.includes(n.toLowerCase())).slice(0, 10);
    box.hidden = !names.length;
    box.replaceChildren(...names.map((n) => h('button', {
      class: 'chip', type: 'button',
      onclick: () => { p.name = n; persist(); paintList(`[data-id="${id}"] .setup-hat`); say(`${n} sitzt am Tisch.`); },
    }, n)));
  }

  function playerRow(p, i) {
    const n = draft.players.length;
    const isStart = p.id === draft.startId;
    const color = COLORS[p.color];
    const open = openId === p.id;
    const li = h('li', { class: 'setup-player', 'data-id': p.id, style: { '--c': color.hex, '--ci': color.ink } });
    const hat = h('button', {
      class: 'setup-hat', type: 'button', 'aria-expanded': String(open),
      'aria-label': `Platz ${i + 1}, ${p.color}. Farbe und Platz ändern`, html: ICON.hat,
      onclick: () => setOpen(openId === p.id ? null : p.id),
    });
    const input = h('input', {
      class: 'setup-name', type: 'text', maxlength: 24, value: p.name, placeholder: p.alias, 'aria-label': `Name auf Platz ${i + 1}`,
      autocomplete: 'off', autocapitalize: 'words', spellcheck: false, enterkeyhint: i < n - 1 ? 'next' : 'done',
      oninput: (e) => { p.name = e.target.value; persist(); },
      onfocus: (e) => { e.target.select(); if (openId !== p.id) setOpen(p.id); },
      onkeydown: (e) => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        const next = listEl.children[i + 1]?.querySelector('.setup-name');
        if (next) next.focus(); else { e.target.blur(); setOpen(null); }
      },
    });
    const mark = h('button', {
      class: 'setup-first', type: 'button', 'aria-pressed': String(isStart), 'aria-label': `${nameOf(p)} beginnt das Spiel`, title: 'Beginnt das Spiel',
      onclick: () => { draft.startId = p.id; persist(); paintList(`[data-id="${p.id}"] .setup-first`); },
    }, h('span', { html: ICON.mitre }), isStart && h('small', {}, 'beginnt'));
    const grip = h('button', {
      class: 'setup-grip', type: 'button', 'aria-label': `${nameOf(p)} verschieben. Pfeiltasten ändern den Platz.`, html: ICON.grip,
      onpointerdown: (e) => startDrag(e, p.id),
      onkeydown: (e) => {
        const d = e.key === 'ArrowUp' ? -1 : e.key === 'ArrowDown' ? 1 : 0;
        if (d) { e.preventDefault(); e.stopPropagation(); move(p.id, d, '.setup-grip'); }
      },
    });
    const more = h('div', { class: 'setup-more', hidden: !open },
      h('div', { class: 'setup-quick', role: 'group', 'aria-label': 'Früher benutzte Namen' }),
      swatches(p, draft.players, (owner) => {
        persist(); paintList(`[data-id="${p.id}"] [data-color="${p.color}"]`); paintQuick(p.id);
        say(owner ? `${nameOf(p)} spielt ${p.color}, ${nameOf(owner)} spielt ${owner.color}.` : `${nameOf(p)} spielt ${p.color}.`);
      }),
      h('div', { class: 'setup-more-actions' },
        h('button', { class: 'icon-btn setup-up', type: 'button', 'aria-label': `${nameOf(p)} einen Platz nach oben`, disabled: i === 0, html: ICON.up, onclick: () => move(p.id, -1, '.setup-up') }),
        h('button', { class: 'icon-btn setup-down', type: 'button', 'aria-label': `${nameOf(p)} einen Platz nach unten`, disabled: i === n - 1, html: ICON.down, onclick: () => move(p.id, 1, '.setup-down') }),
        n > MIN && h('button', { class: 'btn btn-ghost setup-remove', type: 'button', onclick: () => removePlayer(p.id) }, h('span', { class: 'setup-ico', html: ICON.trash }), 'Entfernen')));
    li.append(h('div', { class: 'setup-row' }, hat, input, mark, grip), more);
    return li;
  }

  function move(id, delta, focus) {
    const from = draft.players.findIndex((p) => p.id === id), to = from + delta;
    if (from < 0 || to < 0 || to >= draft.players.length) return;
    const [p] = draft.players.splice(from, 1);
    draft.players.splice(to, 0, p);
    persist(); paintList();
    if (openId) paintQuick(openId);
    const li = listEl.querySelector(`[data-id="${id}"]`);
    const target = li.querySelector(focus);
    (target?.disabled ? li.querySelector('.setup-grip') : target)?.focus();
    say(`${nameOf(p)} sitzt jetzt auf Platz ${to + 1}.`);
  }

  function addPlayer() {
    if (draft.players.length >= MAX) return;
    const p = { id: `s${uid++}`, name: '', alias: freeAlias(draft.players), color: null };
    draft.players.push(p);
    fixColors(draft.players);
    openId = null;
    persist(); paintList();
    listEl.lastElementChild.classList.add('setup-in');
    say(`${p.alias} kommt an den Tisch und spielt ${p.color}.`);
    if (addBtn.hidden) listEl.lastElementChild.querySelector('.setup-hat').focus();
  }

  function removePlayer(id) {
    if (draft.players.length <= MIN) return;
    const i = draft.players.findIndex((p) => p.id === id);
    const [gone] = draft.players.splice(i, 1);
    if (draft.startId === id) draft.startId = draft.players[0].id;
    fixColors(draft.players);
    openId = null;
    persist(); paintList();
    listEl.children[Math.min(i, draft.players.length - 1)].querySelector('.setup-hat').focus();
    say(`${nameOf(gone)} verlässt den Tisch.`);
  }

  // Ziehen: Die Zeile folgt dem Finger, die anderen rücken zur Seite.
  function startDrag(e, id) {
    if (e.button || !e.isPrimary) return;
    e.preventDefault();
    const grip = e.currentTarget;
    grip.focus({ preventScroll: true });
    setOpen(null);
    const rows = [...listEl.children];
    const from = rows.findIndex((r) => r.dataset.id === id);
    const row = rows[from];
    const mid = (r) => { const b = r.getBoundingClientRect(); return b.top + window.scrollY + b.height / 2; };
    const mids = rows.map(mid);
    const step = mids[1] - mids[0];
    let to = from;
    try { grip.setPointerCapture(e.pointerId); } catch { /* Zeiger schon losgelassen */ }
    row.classList.add('setup-dragging');
    listEl.classList.add('setup-sorting');
    const follow = (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      const y = clamp(ev.pageY, mids[0] - 10, mids.at(-1) + 10);
      row.style.transform = `translateY(${y - mids[from]}px) scale(1.02)`;
      const next = clamp(Math.round((y - mids[0]) / step), 0, rows.length - 1);
      if (next === to) return;
      to = next;
      rows.forEach((r, i) => {
        if (r === row) return;
        const shift = i > from && i <= to ? -step : i < from && i >= to ? step : 0;
        r.style.transform = shift ? `translateY(${shift}px)` : '';
      });
    };
    const finish = (drop) => (ev) => {
      if (ev.pointerId !== e.pointerId) return;
      grip.removeEventListener('pointermove', follow);
      grip.removeEventListener('pointerup', up);
      grip.removeEventListener('pointercancel', cancel);
      listEl.classList.remove('setup-sorting');
      row.classList.remove('setup-dragging');
      for (const r of rows) r.style.transform = '';
      if (drop && to !== from) move(id, to - from, '.setup-grip');
    };
    const up = finish(true), cancel = finish(false);
    grip.addEventListener('pointermove', follow);
    grip.addEventListener('pointerup', up);
    grip.addEventListener('pointercancel', cancel);
  }

  // ---------- Stammrunden ----------
  function applyGroup(g) {
    draft.players = fixPlayers(g.players);
    draft.startId = draft.players[0].id;
    openId = null;
    persist(); paintList();
    say(`Die Runde „${g.name}“ sitzt am Tisch.`);
  }
  function paintGroups() {
    const groups = loadGroups();
    chipsEl.hidden = !groups.length;
    chipsEl.replaceChildren(...groups.map((g) => h('button', { class: 'chip', type: 'button', onclick: () => applyGroup(g) }, g.name)));
  }
  function openGroups() {
    if (groupsSheet) return;
    const list = h('ul', { class: 'setup-group-list' });
    const input = h('input', { class: 'field', type: 'text', id: 'setup-group-name', maxlength: 30, placeholder: 'Donnerstagsrunde', autocomplete: 'off' });
    const paint = () => {
      const groups = loadGroups();
      list.replaceChildren(...groups.map((g) => {
        let armed = false;
        return h('li', {},
          h('button', { class: 'setup-group-load', type: 'button', onclick: () => { applyGroup(g); groupsSheet?.close(); } },
            h('b', {}, g.name), h('small', {}, fixPlayers(g.players).map(nameOf).join(', '))),
          h('button', {
            class: 'btn btn-ghost setup-group-del', type: 'button', 'aria-label': `Runde ${g.name} löschen`,
            onclick: (e) => {
              if (!armed) { armed = true; e.currentTarget.textContent = 'Wirklich löschen?'; e.currentTarget.classList.add('btn-danger'); e.currentTarget.setAttribute('aria-label', `Runde ${g.name} wirklich löschen?`); return; }
              storage.set('setup.groups', loadGroups().filter((x) => x.name !== g.name));
              paint(); paintGroups(); input.focus();
            },
          }, 'Löschen'));
      }));
      if (!groups.length) list.append(h('li', { class: 'setup-hint' }, 'Du hast noch keine Runde gespeichert.'));
    };
    const save = (e) => {
      e.preventDefault();
      const name = input.value.trim() || 'Donnerstagsrunde';
      const groups = loadGroups();
      const entry = { name, players: draft.players.map(({ name: n, alias, color }) => ({ name: n, alias, color })) };
      const at = groups.findIndex((g) => g.name.toLowerCase() === name.toLowerCase());
      if (at >= 0) groups[at] = entry; else groups.unshift(entry);
      if (!storage.set('setup.groups', groups)) { ui.toast('Der Browser erlaubt hier kein Speichern.'); return; }
      rememberNames(draft.players.map((p) => p.name));
      input.value = ''; paint(); paintGroups();
      ui.toast(at >= 0 ? `Die Runde „${name}“ ist aktualisiert.` : `Die Runde „${name}“ ist gespeichert.`);
    };
    paint();
    const forget = knownNames().length > 0 && h('button', {
      class: 'btn btn-ghost setup-forget', type: 'button',
      onclick: (e) => { storage.remove('setup.names'); e.currentTarget.remove(); if (openId) paintQuick(openId); ui.toast('Die Namensvorschläge sind gelöscht.'); },
    }, 'Frühere Namen vergessen');
    groupsSheet = ui.sheet({
      title: 'Stammrunden', className: 'setup-sheet', onClose: () => { groupsSheet = null; },
      body: h('div', {},
        h('form', { class: 'setup-group-form', onsubmit: save },
          h('label', { for: 'setup-group-name' }, 'Aktuelle Runde speichern unter'),
          h('div', {}, input, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Speichern'))),
        list, forget),
    });
  }

  // ---------- Auslosung ----------
  /** mode 'start': Sitzordnung bleibt. mode 'order': Alle Plätze werden neu verlost. */
  function openDraw(mode) {
    if (drawing || game.isLive) return;
    let timer = null, players = [], winner = 0, at = 0, done = false;
    const calm = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const flood = h('div', { class: 'setup-flood', 'aria-hidden': 'true' });
    const ring = h('div', { class: 'setup-ring', 'aria-hidden': 'true' });
    const title = h('h2', { class: 'setup-draw-title' });
    const line = h('p', { class: 'setup-draw-line', role: 'status' });
    const actions = h('div', { class: 'setup-draw-actions' });
    const dlg = h('dialog', { class: 'setup-draw', 'aria-label': mode === 'order' ? 'Reihenfolge auslosen' : 'Startspieler auslosen' }, flood,
      h('div', { class: 'setup-draw-inner' }, h('div', { class: 'setup-draw-text' }, title, line), ring, actions));
    const light = () => [...ring.querySelectorAll('.setup-seat')].forEach((el, i) => el.classList.toggle('is-on', i === at));

    function spin() {
      done = false; dlg.classList.remove('is-done');
      players = [...draft.players];
      if (mode === 'order') {
        for (let i = players.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [players[i], players[j]] = [players[j], players[i]]; }
        winner = 0;
      } else winner = Math.floor(Math.random() * players.length);
      ring.replaceChildren(h('div', { class: 'setup-ring-hex' }), ...players.map((p, i) => {
        const a = (i / players.length) * 2 * Math.PI - Math.PI / 2;
        return h('div', { class: 'setup-seat', style: { '--c': COLORS[p.color].hex, '--ci': COLORS[p.color].ink, left: `${50 + 37 * Math.cos(a)}%`, top: `${50 + 37 * Math.sin(a)}%` } },
          h('span', { class: 'setup-seat-hat', html: ICON.hat }), h('span', { class: 'setup-seat-name' }, mode === 'order' ? `${i + 1}. ${nameOf(p)}` : nameOf(p)));
      }));
      title.textContent = 'Das Konklave berät.';
      line.textContent = mode === 'order' ? 'Die Plätze werden neu verlost.' : 'Der Heilige Geist sucht den ersten Kardinal.';
      const skip = h('button', { class: 'btn btn-ghost', type: 'button', onclick: reveal }, 'Überspringen');
      actions.replaceChildren(skip);
      if (calm) { reveal(); return; }
      if (dlg.open) skip.focus();
      const total = players.length * Math.ceil(18 / players.length) + winner;
      let n = 0; at = 0; light();
      const hop = () => {
        if (n >= total) { timer = setTimeout(reveal, 450); return; }
        n++; at = n % players.length; light();
        bus.emit('sound', { name: 'tap' });
        timer = setTimeout(hop, 70 + 330 * (n / total) ** 3);
      };
      timer = setTimeout(hop, 350);
    }
    function reveal() {
      clearTimeout(timer);
      if (done) return;
      done = true; at = winner; light();
      const p = players[winner];
      draft.players = players; draft.startId = p.id; openId = null;
      persist(); paintList();
      dlg.style.setProperty('--c', COLORS[p.color].hex); dlg.style.setProperty('--ci', COLORS[p.color].ink);
      dlg.classList.add('is-done');
      title.textContent = 'Habemus Catan!';
      line.textContent = `${nameOf(p)} beginnt.`;
      const go = h('button', { class: 'btn btn-primary setup-go', type: 'button', onclick: () => commands.run('start') }, 'Konklave eröffnen');
      actions.replaceChildren(go,
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: spin }, 'Noch einmal losen'),
        h('button', { class: 'btn btn-ghost', type: 'button', onclick: () => dlg.close() }, 'Zurück zum Tisch'));
      if (dlg.open) go.focus();
      bus.emit('effect', { name: 'confetti' });
      bus.emit('sound', { name: 'win' });
    }
    dlg.addEventListener('close', () => { clearTimeout(timer); done = true; drawing = null; dlg.remove(); });
    drawing = { close: () => dlg.close() };
    document.body.append(dlg);
    dlg.showModal();
    spin();
  }

  // ---------- Bearbeiten im laufenden Spiel ----------
  function openEdit() {
    if (editSheet || !game.isLive) return;
    const resume = game.pause(); // true nur, wenn die Uhr vorher lief
    const s = game.state;
    const players = s.players.map((p) => ({ name: p.name, alias: p.name, color: p.color }));
    const cfg = rulesOf(s.config);
    const before = JSON.stringify([players, cfg]);
    let saved = false;
    const list = h('ul', { class: 'setup-list setup-edit-list' });
    const paint = (focus) => {
      list.replaceChildren(...players.map((p, i) => h('li', { class: 'setup-player', style: { '--c': COLORS[p.color].hex, '--ci': COLORS[p.color].ink } },
        h('div', { class: 'setup-row' }, h('span', { class: 'setup-hat', html: ICON.hat }),
          h('input', { class: 'setup-name', type: 'text', maxlength: 24, value: p.name, placeholder: p.alias, 'aria-label': `Name auf Platz ${i + 1}`, autocomplete: 'off', spellcheck: false, oninput: (e) => { p.name = e.target.value; } })),
        h('div', { class: 'setup-more' }, swatches(p, players, () => paint([i, p.color]))))));
      if (focus) list.children[focus[0]].querySelector(`[data-color="${focus[1]}"]`)?.focus();
    };
    paint();
    const apply = (e) => {
      e.preventDefault();
      saved = true;
      const names = players.map((p) => ({ name: nameOf(p), color: p.color }));
      game.updateConfig(cfg);
      game.updatePlayers(names);
      rememberNames(names.map((p) => p.name));
      // Der Startbildschirm soll nach dem Spiel dieselben Werte zeigen.
      if (draft.players.length === names.length) names.forEach((p, i) => { draft.players[i].color = p.color; draft.players[i].name = p.name === draft.players[i].alias ? '' : p.name; });
      Object.assign(draft, cfg);
      persist();
      editSheet?.close();
    };
    editSheet = ui.sheet({
      title: 'Spiel bearbeiten', className: 'setup-sheet',
      body: h('form', { class: 'setup-edit', onsubmit: apply },
        h('p', { class: 'setup-hint' }, 'Alle Zeiten und Punkte bleiben erhalten. Die Reihenfolge steht bis zum Ende des Spiels fest.'),
        list, h('h3', {}, 'Regeln'), rulesForm(cfg, () => {}, { live: true }),
        h('div', { class: 'setup-edit-save' }, h('button', { class: 'btn btn-primary', type: 'submit' }, 'Änderungen speichern'))),
      onClose: () => {
        editSheet = null;
        if (!saved && game.isLive && JSON.stringify([players, cfg]) !== before) ui.toast('Die Änderungen wurden verworfen.');
        if (resume) game.resume();
      },
    });
  }

  // ---------- Anschluss ----------
  const inSetup = () => game.state.phase === 'setup';
  commands.register({ id: 'start', label: 'Konklave eröffnen', phrases: ['konklave eröffnen', 'spiel starten', 'los gehts'], enabled: inSetup, run: start });
  commands.register({ id: 'draw', label: 'Startspieler auslosen', phrases: ['auslosen', 'startspieler auslosen'], enabled: () => inSetup() && !drawing, run: () => openDraw('start') });
  bus.on('ui:request-edit', openEdit);
  const closeAll = () => { drawing?.close(); groupsSheet?.close(); editSheet?.close(); };
  bus.on('game:start', closeAll);
  bus.on('game:end', closeAll);
  bus.on('game:reset', () => { closeAll(); openId = null; render(); window.scrollTo(0, 0); });

  // Zeigt das Dock schon beim Einrichten Knöpfe, rückt die Startleiste darüber oder daneben.
  const dock = document.getElementById('dock');
  const fitBar = () => {
    if (!dock || !inSetup()) return;
    const { offsetWidth: w, offsetHeight: ht } = dock;
    const beside = ht > w;
    root.parentElement.style.setProperty('--setup-dock', `${beside ? 0 : ht}px`);
    root.parentElement.style.setProperty('--setup-side', `${beside ? w : 0}px`);
  };
  bus.on('state', fitBar);
  if (dock) new ResizeObserver(fitBar).observe(dock);

  render();
}
