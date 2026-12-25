// Zentrale Befehlsliste. Knöpfe, Tastatur und Sprachsteuerung nutzen alle dieselben Befehle.
export function createCommands(bus) {
  const list = new Map();
  const api = {
    /** {id, label, phrases?:string[], keys?:string[] (KeyboardEvent.key), enabled?:()=>boolean, run:(arg?)=>void} */
    register(cmd) { list.set(cmd.id, cmd); bus.emit('commands:changed'); },
    get: (id) => list.get(id),
    all: () => [...list.values()],
    canRun(id) { const c = list.get(id); return !!c && (!c.enabled || c.enabled()); },
    /** source: 'button' | 'key' | 'voice'. Gibt true zurück, wenn der Befehl ausgeführt wurde. */
    run(id, { source = 'button', arg } = {}) {
      if (!api.canRun(id)) return false;
      list.get(id).run(arg);
      bus.emit('command', { id, source });
      return true;
    },
  };
  return api;
}
