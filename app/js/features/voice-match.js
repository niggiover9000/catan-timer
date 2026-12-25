// Reine Erkennungs-Logik der Sprachsteuerung ohne DOM, damit sie sich testen lässt.
// Der Tracker bekommt die Ergebnislisten der Web Speech API und entscheidet, welcher Befehl wann auslöst.

/** Diese Befehle wirken nur, wenn sie allein oder nach dem Rufnamen gesagt werden. */
const GUARDED = new Set(['undo', 'end', 'voice']);
const LOCK_MS = 1500;        // Sperre für denselben Befehl
const SEGMENT_GAP_MS = 1500; // Sprechpause, nach der ein neuer Satz beginnt
const REPEAT_MS = 3000;      // So lange gilt ein gleicher Anfang als erneute Lieferung (Android)
const ARMED_MS = 4000;       // „Konklave“ … „weiter“ mit Pause dazwischen
const SETTLE = { wake: 180, exact: 180, short: 350, anywhere: 0, end: 700, guarded: 900 };

// Verhörer, die immer als das richtige Wort gelten.
const ALIASES = {
  weida: 'weiter', weita: 'weiter', weider: 'weiter', weitere: 'weiter', weiterer: 'weiter', weiteres: 'weiter',
  waiter: 'weiter', weiterr: 'weiter', nachsta: 'nachster', nagster: 'nachster', fertich: 'fertig', ferdig: 'fertig',
  zuruk: 'zuruck', zurick: 'zuruck', stopp: 'stop', stob: 'stop', pausen: 'pause',
};
// Verhörer, die nur gelten, wenn sonst nichts gesagt wurde.
const SOFT = { heiter: 'weiter', leiter: 'weiter', breiter: 'weiter', weit: 'weiter', weite: 'weiter', weiten: 'weiter', nachste: 'nachster', nachsten: 'nachster', nachstes: 'nachster' };
const WAKE = ['konklave', 'conclave', 'konklaven', 'konklawe', 'conklave', 'enklave'];
const words = (s) => new Set(s.split(' '));
const FILLER = words('ok okay ja jo so und jetzt bitte mal dann also der die den nun na gut hey ah ahm ahm hm los komm danke');
const DOUBT = words('nicht kein keine keinen ob wenn wann warum wieso weshalb wer wie bist seid kann kannst konnen soll sollen darf darfst');
const DIRECTION = words('nach als weg entfernt hinten vorne oben unten links rechts runter rauf');

const fold = (s) => s.toLowerCase().replace(/ß/g, 'ss').normalize('NFD').replace(/[\u0300-\u036f]/g, '')
  .replace(/ae/g, 'a').replace(/oe/g, 'o').replace(/ue/g, 'u');

/** Zerlegt Text in vereinheitlichte Wörter: „Zurück, bitte!“ → ['zuruck', 'bitte'] */
export function tokenize(text) {
  return fold(String(text ?? '')).split(/[^\p{L}\p{N}]+/u).filter(Boolean).map((w) => (Object.hasOwn(ALIASES, w) ? ALIASES[w] : w));
}

// Vergleicht ab Wort i. „weiter spielen“ und „weiterspielen“ gelten als gleich. Gibt das Ende zurück oder -1.
function matchAt(list, i, compact) {
  let joined = '';
  for (let j = i; j < list.length && joined.length < compact.length; j++) {
    joined += list[j];
    if (joined === compact) return j + 1;
  }
  return -1;
}

function phraseList(commands, customWord) {
  const out = [];
  for (const cmd of commands) {
    const own = customWord && (cmd.id === 'next' || cmd.id === 'resume') ? [customWord] : [];
    for (const p of [...(cmd.phrases ?? []), ...own]) {
      const compact = tokenize(p).join('');
      if (compact) out.push({ cmd, compact, phrase: p });
    }
  }
  return out;
}

/** Findet alle Befehls-Stellen. An jeder Stelle gewinnt die längste Phrase. */
export function findSpans(list, phrases) {
  const spans = [];
  for (let i = 0; i < list.length;) {
    let best = null;
    for (const p of phrases) {
      if (best && p.compact.length < best.compact.length) continue;
      const end = matchAt(list, i, p.compact);
      if (end < 0) continue;
      if (best && best.compact === p.compact) best.options.push(p);
      else best = { start: i, end, compact: p.compact, options: [p] };
    }
    if (best) { spans.push(best); i = best.end; } else i++;
  }
  return spans;
}

const core = (list) => list.filter((w) => !FILLER.has(w));

function endsWithWake(list) {
  let n = list.length;
  while (n && FILLER.has(list[n - 1])) n--;
  return WAKE.some((w) => (n >= 1 && list[n - 1] === w) || (n >= 2 && list[n - 2] + list[n - 1] === w));
}

// Entscheidet, ob eine Stelle als Befehl gemeint ist. Ergebnis ist die Art des Treffers oder null.
function judge(span, before, after, mode, armed) {
  const guarded = span.options.some((o) => GUARDED.has(o.cmd.id) || o.cmd.voiceGuard);
  const b = core(before), a = core(after);
  const wake = endsWithWake(before) || (armed && !b.length);
  if (wake && a.length <= (guarded ? 0 : 2)) return 'wake';
  if (mode === 'strict') return null;
  if (guarded) return b.length || a.length ? null : 'guarded';
  if (!b.length && !a.length && !isEtc(before)) return 'exact';
  if (isEtc(before)) return null;
  if (mode === 'relaxed') return /^(nicht|keine?)$/.test(before.at(-1) ?? '') ? null : 'anywhere';
  if ([...before, ...after].some((w) => DOUBT.has(w)) || DIRECTION.has(after[0])) return null;
  if (a.length + b.length <= 2) return 'short';
  return after.length === 0 ? 'end' : null;
}
const isEtc = (before) => before.at(-1) === 'so' && /^(und|oder)$/.test(before.at(-2) ?? '');

/**
 * getCommands(): Liste wie commands.all(); getOptions(): {mode:'normal'|'strict'|'relaxed', customWord}
 * feed(results, now) nimmt neue Ergebnisse auf, poll(now) gibt einen fälligen Befehl zurück:
 * {id, phrase, text}; id ist null, wenn der Befehl gerade nicht möglich ist.
 */
export function createTracker({ getCommands, getOptions = () => ({}) }) {
  let units = new Map();
  let pending = null;
  let armedUntil = 0;
  const locks = new Map();

  const locked = (span, now) => [span.compact, ...span.options.map((o) => `#${o.cmd.id}`)].some((k) => (locks.get(k) ?? 0) > now);

  // Vorläufige Ergebnisse kommen oft in mehreren Stücken und gehören zusammen.
  function collect(results) {
    const list = [];
    for (let i = 0; i < results.length; i++) {
      const r = results[i];
      if (r.isFinal) {
        const alts = [];
        for (let k = 0; k < r.length; k++) alts.push(r[k].transcript);
        // Android meldet Zwischenstände als „final“ mit Sicherheit 0.
        list.push({ key: i, alts, final: r[0]?.confidence !== 0 });
      } else {
        let text = '';
        for (let j = i; j < results.length; j++) if (!results[j].isFinal) text += ` ${results[j][0]?.transcript ?? ''}`;
        list.push({ key: i, alts: [text], final: false });
        break;
      }
    }
    return list;
  }

  const startsWith = (list, prefix) => prefix.length <= list.length && prefix.every((w, i) => list[i] === w);

  function update(entry, now) {
    const list = tokenize(entry.alts[0]);
    let u = units.get(entry.key);
    if (u && u.final === entry.final && u.raw === entry.alts.join('|')) return null;
    if (!u) {
      u = { words: [], seg: 0, handled: 0, at: now };
      const prev = units.get(entry.key - 1);
      if (prev && prev.words.length && now - prev.at < REPEAT_MS && startsWith(list, prev.words)
        && (list.length > prev.words.length || !prev.final)) {
        Object.assign(u, { words: prev.words, seg: prev.seg, handled: prev.handled, at: prev.at });
        if (pending?.u === prev) pending = null;
      }
      units.set(entry.key, u);
    }
    if (list.length > u.words.length && u.words.length && now - u.at > SEGMENT_GAP_MS && startsWith(list, u.words)) {
      u.seg = u.words.length; u.handled = 0;
    }
    if (list.join() !== u.words.join()) u.at = now;
    u.words = list; u.seg = Math.min(u.seg, list.length);
    u.final = entry.final; u.raw = entry.alts.join('|');
    return u;
  }

  function evaluate(u, entry, now, phrases) {
    const { mode = 'normal' } = getOptions();
    const armed = armedUntil > now;
    const attempt = (list, onlyClear) => {
      const spans = findSpans(list, phrases);
      if (spans.length <= u.handled) return null;
      const span = spans.at(-1);
      const base = u.handled ? spans[u.handled - 1].end : 0;
      const kind = judge(span, list.slice(base, span.start), list.slice(span.end), mode, armed);
      if (!kind || (onlyClear && !['exact', 'wake'].includes(kind))) return null;
      return { u, span, kind, index: spans.length, text: entry.alts[0].trim(), due: now + (entry.final ? 0 : SETTLE[kind]) };
    };
    const seg = u.words.slice(u.seg);
    let hit = attempt(seg, false);
    if (!hit && !u.handled) {
      const c = core(seg);
      if (c.length === 1 && Object.hasOwn(SOFT, c[0])) hit = attempt([SOFT[c[0]]], true);
      // Weitere Vorschläge des Browsers zählen nur, wenn sie eindeutig sind.
      if (!hit && entry.final && u.seg === 0 && seg.length <= 3) {
        for (const alt of entry.alts.slice(1)) if ((hit = attempt(tokenize(alt), true))) break;
      }
    }
    if (endsWithWake(seg)) armedUntil = now + ARMED_MS;
    return hit;
  }

  const api = {
    feed(results, now) {
      const { customWord } = getOptions();
      const phrases = phraseList(getCommands(), customWord);
      for (const entry of collect(results)) {
        const u = update(entry, now);
        if (!u) continue;
        if (pending?.u === u) pending = null;
        const hit = evaluate(u, entry, now, phrases);
        if (hit) pending = hit;
      }
    },
    /** Merkt sich Gehörtes als erledigt, etwa die eigene Ansage aus dem Lautsprecher. */
    absorb(results, now) {
      for (const entry of collect(results)) {
        const u = update(entry, now);
        if (u) { u.seg = u.words.length; u.handled = 0; }
      }
      pending = null;
    },
    poll(now) {
      if (!pending || now < pending.due) return null;
      const { u, span, index, text } = pending;
      pending = null; armedUntil = 0;
      u.handled = index;
      if (locked(span, now)) return null;
      const option = span.options.find((o) => !o.cmd.enabled || o.cmd.enabled());
      if (!option) return { id: null, phrase: span.options[0].phrase, text };
      locks.set(span.compact, now + LOCK_MS);
      locks.set(`#${option.cmd.id}`, now + LOCK_MS);
      return { id: option.cmd.id, phrase: option.phrase, text };
    },
    get dueAt() { return pending?.due ?? null; },
    /** Sperrt einen Befehl kurz, etwa „next“ direkt nach einem automatischen Wechsel. */
    lock(id, until) { locks.set(`#${id}`, Math.max(locks.get(`#${id}`) ?? 0, until)); },
    /** Die Sitzung ist zu Ende. Ein wartender Befehl wird sofort fällig. */
    endSession(now) { if (pending) pending.due = now; units = new Map(); },
    clear() { units = new Map(); pending = null; armedUntil = 0; },
  };
  return api;
}

/**
 * Erkennt zweimaliges Klatschen am Lautstärke-Spitzenwert (0 bis 1).
 * Würfel klappern öfter als zweimal und lösen deshalb nicht aus.
 */
export function createClapDetector({ threshold = 0.35 } = {}) {
  let floor = 0.02, loudSince = null, lastLoud = 0, hits = [], quietUntil = 0;
  return {
    feed(peak, now) {
      const limit = Math.max(threshold, floor * 5);
      if (loudSince == null) {
        if (peak > limit) {
          loudSince = lastLoud = now;
          if (now < quietUntil) quietUntil = now + 900;
          else hits.push(now);
        } else floor += (peak - floor) * 0.03;
      } else if (peak < limit * 0.5) {
        // Ein Klatschen hallt nach. Erst nach 60 ms Ruhe ist es vorbei.
        if (now - lastLoud > 60) loudSince = null;
      } else {
        lastLoud = now;
        if (now - loudSince > 220) { hits = []; quietUntil = now + 900; floor += (peak - floor) * 0.03; }
      }
      if (hits.length > 2 || (hits.length === 2 && hits[1] - hits[0] < 140)) { hits = []; quietUntil = now + 900; }
      if (hits.length === 1 && now - hits[0] > 700) { hits = []; }
      if (hits.length === 2 && now - hits[1] > 450) { hits = []; quietUntil = now + 900; return true; }
      return false;
    },
  };
}
