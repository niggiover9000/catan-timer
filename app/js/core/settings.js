// Einstellungen, die Features selbst anmelden. Die UI baut daraus das Einstellungsmenü.
export function createSettings(bus, storage) {
  const values = storage.get('settings', {});
  const defs = new Map();
  return {
    defs,
    /** {key, label, type:'toggle'|'select'|'range', default, options?:[{value,label}], min?, max?, step?, group?, hint?} */
    register(def) { defs.set(def.key, def); },
    get(key) { return key in values ? values[key] : defs.get(key)?.default; },
    set(key, value) {
      values[key] = value;
      storage.set('settings', values);
      bus.emit('setting', { key, value });
    },
    on(key, fn) { return bus.on('setting', (e) => { if (e.key === key) fn(e.value); }); },
  };
}
