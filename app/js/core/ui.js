// Gemeinsame UI-Bausteine: Elemente, Bottom-Sheets, Toasts, Dock und Einstellungen.
/** h('button', {class:'btn', onclick:fn}, 'Text', kind). Text wird immer sicher als Text eingefügt. */
export function h(tag, props = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else if (k === 'class') el.className = v;
    else if (k === 'style' && typeof v === 'object') for (const [p, x] of Object.entries(v)) el.style.setProperty(p, x);
    else if (k === 'html') el.innerHTML = v; // nur für feste SVG-Texte aus dem Code
    else if (k in el && !k.includes('-') && k !== 'list') el[k] = v;
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat().filter((x) => x != null && x !== false));
  return el;
}

export function createUI({ bus, settings }) {
  const panels = new Map();
  const dock = document.getElementById('dock');
  const toasts = document.getElementById('toasts');

  const ui = {
    h,
    /** Fester Platz im Layout: 'game-widgets', 'topbar', 'setup-extra', 'summary-extra' */
    slot: (name) => document.querySelector(`[data-slot="${name}"]`),
    toast(text, { icon = '', ms = 2600 } = {}) {
      const el = h('div', { class: 'toast', role: 'status' }, icon && h('span', { class: 'toast-icon', 'aria-hidden': 'true', html: icon }), h('span', {}, text));
      toasts.append(el);
      while (toasts.children.length > 3) toasts.firstChild.remove();
      setTimeout(() => el.remove(), ms);
    },
    /** Öffnet ein Sheet. body: Element. Rückgabe: {el, close}. */
    sheet({ title, body, className = '', onClose }) {
      const dlg = h('dialog', { class: `sheet ${className}`, 'aria-label': title });
      dlg.append(
        h('header', { class: 'sheet-head' }, h('h2', {}, title),
          h('button', { class: 'icon-btn', type: 'button', 'aria-label': 'Schließen', onclick: () => dlg.close() }, '✕')),
        h('div', { class: 'sheet-body' }, body));
      dlg.addEventListener('click', (e) => { if (e.target === dlg) dlg.close(); });
      dlg.addEventListener('close', () => { dlg.remove(); onClose?.(); });
      document.body.append(dlg);
      dlg.showModal();
      return { el: dlg, close: () => dlg.close() };
    },
    /** {id, title, icon:'<svg…>', order?, phases?:['playing','paused'], render(close)->Element, onClose?} Erscheint als Knopf im Dock. */
    registerPanel(p) {
      panels.set(p.id, p);
      const btn = h('button', { class: 'dock-btn', type: 'button', 'data-panel': p.id, onclick: () => ui.openPanel(p.id) },
        h('span', { class: 'dock-icon', 'aria-hidden': 'true', html: p.icon }), h('span', {}, p.title));
      btn.dataset.order = p.order ?? 50;
      btn.dataset.phases = (p.phases ?? ['playing', 'paused']).join(' ');
      dock.append(btn);
      [...dock.children].sort((a, b) => a.dataset.order - b.dataset.order).forEach((b) => dock.append(b));
      ui.refreshDock();
    },
    refreshDock(phase = document.body.dataset.phase) {
      for (const b of dock.children) b.hidden = !b.dataset.phases.split(' ').includes(phase);
      dock.hidden = [...dock.children].every((b) => b.hidden);
    },
    openPanel(id) {
      const p = panels.get(id);
      if (!p || document.querySelector(`dialog[data-panel-id="${id}"]`)) return;
      let sheet;
      const body = p.render(() => sheet?.close());
      sheet = ui.sheet({ title: p.title, body, className: `panel-${id}`, onClose: p.onClose });
      sheet.el.dataset.panelId = id;
      return sheet;
    },
    openSettings() {
      const groups = new Map();
      for (const d of settings.defs.values()) {
        const g = d.group ?? 'Allgemein';
        if (!groups.has(g)) groups.set(g, []);
        groups.get(g).push(settingRow(d));
      }
      return ui.sheet({ title: 'Einstellungen', className: 'panel-settings', body: h('div', {},
        [...groups].map(([g, rows]) => h('section', { class: 'setting-group' }, h('h3', {}, g), rows))) });
    },
  };

  function settingRow(d) {
    const value = settings.get(d.key);
    const id = `set-${d.key}`;
    let input;
    if (d.type === 'toggle') input = h('input', { type: 'checkbox', id, class: 'switch', role: 'switch', checked: !!value, onchange: (e) => settings.set(d.key, e.target.checked) });
    else if (d.type === 'range') input = h('input', { type: 'range', id, min: d.min, max: d.max, step: d.step ?? 1, value, oninput: (e) => settings.set(d.key, Number(e.target.value)) });
    else {
      input = h('select', { id, onchange: (e) => settings.set(d.key, e.target.value) }, d.options.map((o) => h('option', { value: o.value }, o.label)));
      input.value = value;
    }
    return h('div', { class: 'setting-row' }, h('label', { for: id }, d.label, d.hint && h('small', {}, d.hint)), input);
  }

  bus.on('state', (s) => { document.body.dataset.phase = s.phase; ui.refreshDock(s.phase); });
  return ui;
}
