// Offline-Betrieb. Eine Version ist immer ein kompletter Satz Dateien in einem eigenen Cache.
// Der Cache heißt nach der Prüfsumme aller Dateien. So fällt jede Änderung auf dem Server auf,
// auch wenn niemand eine Versionsnummer hochzählt, und alte und neue Dateien mischen sich nie.
//   current: diese Version wird ausgeliefert
//   pending: diese Version ist fertig geladen und gilt ab dem nächsten Seitenaufruf
const FEATURES = ['stage', 'setup', 'voice', 'audio', 'fx', 'dice', 'score', 'summary', 'platform', 'board'];
const STYLES = ['base', 'stage', 'setup', 'voice', 'fx', 'dice', 'score', 'summary', 'platform', 'board'];
// Schriften, Bilder und statische Importe werden zusätzlich in den CSS- und JS-Dateien gefunden.
const FILES = [
  './', 'manifest.webmanifest', 'js/main.js',
  ...['bus', 'storage', 'settings', 'commands', 'game', 'ui'].map((n) => `js/core/${n}.js`),
  ...FEATURES.map((n) => `js/features/${n}.js`), 'js/features/voice-match.js',
  ...STYLES.map((n) => `css/${n}.css`),
  'assets/icon.svg', 'assets/icon-180.png', 'assets/icon-192.png', 'assets/icon-512.png', 'assets/icon-maskable-512.png',
  'assets/countdown.mp3', 'assets/gameover.mp3',
];

const ROOT = new URL('./', self.location).href;
// Mehrere Apps können sich eine Domain teilen, zum Beispiel bei GitHub Pages.
const PREFIX = `catan:${new URL(ROOT).pathname}:`;
const META = `${PREFIX}meta`;
const EXTRA = `${PREFIX}extra`;

async function readMeta() {
  const res = await (await caches.open(META)).match(`${ROOT}__meta`);
  return res ? res.json() : { current: null, pending: null };
}
async function writeMeta(meta) {
  await (await caches.open(META)).put(`${ROOT}__meta`, new Response(JSON.stringify(meta)));
}

const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
const sha = async (data) => hex(await crypto.subtle.digest('SHA-256', data));

/** Lädt eine Datei frisch. null: Es gibt sie nicht. Fehler: Der Server ist gerade nicht verlässlich erreichbar. */
async function load(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (res.status === 404 || res.status === 410) return null;
  const type = res.headers.get('content-type') ?? '';
  // Eine Anmeldeseite im Hotel-WLAN antwortet mit HTML, auch wenn wir Code wollten.
  if (!res.ok || (url !== ROOT && type.includes('text/html'))) throw new Error(`Unerwartete Antwort für ${url}`);
  return { url, type, body: await res.arrayBuffer() };
}

function references({ url, body }) {
  const pattern = /\.css$/.test(url) ? /url\(\s*['"]?([^'")]+)/g
    : /\.js$/.test(url) ? /(?:from|import)\s*\(?\s*['"](\.[^'"]+)/g : null;
  if (!pattern) return [];
  return [...new TextDecoder().decode(body).matchAll(pattern)]
    .map((m) => { try { return new URL(m[1], url).href.split('#')[0]; } catch { return ''; } })
    .filter((u) => u.startsWith(ROOT));
}

async function loadAll() {
  const seen = new Set();
  const files = [];
  let queue = FILES.map((f) => new URL(f, ROOT).href);
  while (queue.length) {
    queue.forEach((u) => seen.add(u));
    const loaded = (await Promise.all(queue.map(load))).filter(Boolean);
    files.push(...loaded);
    queue = [...new Set(loaded.flatMap(references))].filter((u) => !seen.has(u));
  }
  if (!files.some((f) => f.url === ROOT)) throw new Error('Startseite fehlt');
  return files.sort((a, b) => (a.url < b.url ? -1 : 1));
}

let running = null;
/** Vergleicht den Server mit der gespeicherten Version und legt eine neue vollständig bereit. */
function check() {
  return (running ??= doCheck().finally(() => { running = null; }));
}
async function doCheck() {
  const files = await loadAll();
  const sums = await Promise.all(files.map(async (f) => `${f.url} ${await sha(f.body)}`));
  const name = `${PREFIX}app-${(await sha(new TextEncoder().encode(sums.join('\n')))).slice(0, 12)}`;
  let meta = await readMeta();
  if (name !== meta.current && name !== meta.pending) {
    const cache = await caches.open(name);
    await Promise.all(files.map((f) => cache.put(f.url, new Response(f.body, { headers: { 'content-type': f.type } }))));
  }
  meta = await readMeta();
  if (!meta.current || !(await caches.has(meta.current))) meta = { current: name, pending: null };
  else meta.pending = name === meta.current ? null : name;
  await writeMeta(meta);
  await cleanUp(meta);
  return meta;
}

async function cleanUp(meta) {
  const names = await caches.keys();
  await Promise.all(names.filter((n) => n.startsWith(`${PREFIX}app-`) && n !== meta.current && n !== meta.pending).map((n) => caches.delete(n)));
}

async function promote() {
  const meta = await readMeta();
  if (!meta.pending || !(await caches.has(meta.pending))) return meta;
  const next = { current: meta.pending, pending: null };
  await writeMeta(next);
  await cleanUp(next);
  return next;
}

// Der Service Worker selbst hat keinen Zustand und darf sofort übernehmen.
// Die Dateien der App wechseln trotzdem erst mit dem nächsten Seitenaufruf.
self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(check());
});
self.addEventListener('activate', (e) => e.waitUntil(self.clients.claim()));

self.addEventListener('message', (e) => {
  const answer = (promise) => e.waitUntil(promise
    .then((meta) => ({ ok: true, version: meta.current?.split('app-')[1] ?? null, update: !!meta.pending }))
    .catch(() => ({ ok: false }))
    .then((msg) => e.ports[0]?.postMessage(msg)));
  if (e.data?.type === 'check') answer(check());
  if (e.data?.type === 'status') answer(readMeta());
  if (e.data?.type === 'apply') answer(promote());
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || !request.url.startsWith(ROOT)) return;
  const path = new URL(request.url).pathname.slice(new URL(ROOT).pathname.length);
  if (request.mode === 'navigate') {
    if (path === '' || path === 'index.html') e.respondWith(page(request));
    return;
  }
  if (path === 'sw.js' || path === 'server-info.json') return;
  e.respondWith(file(request, ROOT + path));
});

async function page(request) {
  const meta = await promote().catch(readMeta);
  const hit = meta.current && await (await caches.open(meta.current)).match(ROOT);
  return hit || fetch(request);
}

async function file(request, url) {
  const { current } = await readMeta();
  const hit = current && await (await caches.open(current)).match(url);
  if (hit) return ranged(request, hit);
  // Diese Datei kennt die Version nicht. Das Netz hat Vorrang, die letzte Kopie ist die Reserve.
  const extra = await caches.open(EXTRA);
  try {
    const res = await fetch(request);
    if (res.status === 200) await extra.put(url, res.clone()).catch(() => {});
    return res;
  } catch (err) {
    const old = await extra.match(url);
    if (old) return ranged(request, old);
    throw err;
  }
}

/** Safari spielt Ton nur ab, wenn Teilanfragen auch mit Teilen beantwortet werden. */
async function ranged(request, response) {
  const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
  if (!m || (!m[1] && !m[2])) return response;
  const body = await response.arrayBuffer();
  const size = body.byteLength;
  const start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
  const end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
  if (start > end) return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
  return new Response(body.slice(start, end + 1), {
    status: 206,
    headers: {
      'content-type': response.headers.get('content-type') ?? 'application/octet-stream',
      'content-range': `bytes ${start}-${end}/${size}`,
      'content-length': String(end - start + 1),
      'accept-ranges': 'bytes',
    },
  });
}
