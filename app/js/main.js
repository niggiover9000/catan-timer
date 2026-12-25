import { createBus } from './core/bus.js';
import { storage } from './core/storage.js';
import { createSettings } from './core/settings.js';
import { createCommands } from './core/commands.js';
import { createGame, formatMs, COLORS } from './core/game.js';
import { createUI, h } from './core/ui.js';

const bus = createBus();
const settings = createSettings(bus, storage);
const commands = createCommands(bus);
const game = createGame(bus, storage);
const ui = createUI({ bus, settings });
export const app = { bus, storage, settings, commands, game, ui, h, formatMs, COLORS };
window.catan = app; // hilfreich für Tests und Fehlersuche

const playing = () => game.state.phase === 'playing';
commands.register({ id: 'next', label: 'Nächster Kardinal', phrases: ['weiter', 'nächster', 'fertig'], keys: [' ', 'Enter', 'ArrowRight'], enabled: playing, run: () => game.next() });
commands.register({ id: 'undo', label: 'Letzten Wechsel zurücknehmen', phrases: ['zurück', 'rückgängig'], keys: ['ArrowLeft', 'z'], enabled: () => game.canUndo, run: () => game.undo() });
commands.register({ id: 'pause', label: 'Pause', phrases: ['pause', 'stopp', 'stop'], enabled: playing, run: () => game.pause() });
commands.register({ id: 'resume', label: 'Fortsetzen', phrases: ['fortsetzen', 'weiterspielen', 'weiter'], keys: [' ', 'Enter'], enabled: () => game.state.phase === 'paused', run: () => game.resume() });
commands.register({ id: 'toggle', label: 'Pause / Fortsetzen', keys: ['p'], enabled: () => game.isLive, run: () => game.toggle() });
commands.register({ id: 'addTime', label: '30 Sekunden mehr', phrases: ['mehr zeit', 'zeit dazu'], keys: ['+'], enabled: () => game.isLive, run: () => game.addTime(30000) });
commands.register({ id: 'end', label: 'Spiel beenden', phrases: ['spiel beenden', 'spiel vorbei'], enabled: () => game.isLive, run: () => bus.emit('ui:request-end') });
commands.register({ id: 'edit', label: 'Spiel bearbeiten', enabled: () => game.isLive, run: () => bus.emit('ui:request-edit') });
commands.register({ id: 'settings', label: 'Einstellungen', keys: [','], run: () => ui.openSettings() });

function paintPlayer() {
  const c = game.colorOf(game.player);
  const live = game.isLive;
  document.body.style.setProperty('--player', live ? c.hex : 'var(--accent)');
  document.body.style.setProperty('--player-ink', live ? c.ink : 'var(--accent-ink)');
}
bus.on('state', paintPlayer);

// Jedes Feature wird einzeln geladen. Fällt eines aus, läuft der Timer trotzdem weiter.
const FEATURES = ['stage', 'setup', 'voice', 'audio', 'fx', 'dice', 'score', 'summary', 'platform', 'board'];
for (const name of FEATURES) {
  try { (await import(`./features/${name}.js`)).init(app); }
  catch (e) { console.error(`[feature] ${name}`, e); }
}

if (!game.restore()) bus.emit('state', game.state);
document.getElementById('open-settings').addEventListener('click', () => commands.run('settings'));
document.body.dataset.ready = 'true';
bus.emit('ready');
