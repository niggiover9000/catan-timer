// Lichtebene: ein bleiverglastes Sechseck-Fenster, das von hinten in der Farbe des
// Spielers leuchtet, dazu kurze Effekte (Rauch, Konfetti, Räuber, Wackeln).
//
// Strom sparen: Das Fenster läuft im Leerlauf mit 24 Bildern pro Sekunde und steht bei
// Pause oder verdecktem Tab ganz still. Staub und Glas rechnet die Grafikkarte; pro Bild
// setzt JavaScript nur ein paar Zahlen und legt keine Objekte an.

const IDLE_FPS = 24;
const BUSY_FPS = 30;
const SWEEP_S = 1.15;
const REST_AFTER_MS = 90000;           // Start- und Endbildschirm kommen danach zur Ruhe
const QUALITY = [1, 0.7, 0.5];         // Auflösung je Stufe; danach Standbild
const MAX_PIXELS = 900000;
const DUST = 54;
const PIECES = 150;

const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const toLinear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const toSrgb = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
function parseHex(hex, fallback = '#d8a840') {
  const m = /^#([0-9a-f]{6})$/i.exec(hex?.trim() ?? '');
  const n = parseInt(m ? m[1] : fallback.slice(1), 16);
  return [toLinear((n >> 16) / 255), toLinear(((n >> 8) & 255) / 255), toLinear((n & 255) / 255)];
}

/* ---------- Shader ---------- */

const QUAD_VS = 'attribute vec2 a; void main(){ gl_Position = vec4(a, 0., 1.); }';

const WINDOW_FS = `
precision highp float;
uniform vec2 uRes; uniform float uHex, uT, uSweep, uTension, uDim;
uniform vec4 uA, uB; uniform vec2 uLive, uFrom; uniform vec2 uCandle, uSway; uniform sampler2D uN;

// Licht hinter dem Glas. q: 0..1 über den Bildschirm.
float backlight(vec2 q, float asp){
  vec2 c = vec2(.5 + uSway.x, 1.06 + uSway.y);
  vec2 d = (q - c) * vec2(min(asp, 1.25) * 1.15 + .35, 1.);
  float core = exp(-dot(d, d) * 2.1);
  float ang = d.x / (abs(d.y) + .22);
  float ray = texture2D(uN, vec2(ang * .34 + uT * .006, uT * .004)).r;
  ray = smoothstep(.36, .72, ray);
  float reach = exp(-length(d) * 1.1);
  return core * .95 + ray * reach * .75 + .10;
}

void main(){
  vec2 px = gl_FragCoord.xy, q = px / uRes;
  float asp = uRes.x / uRes.y;
  vec2 p = (px - uRes * .5) / uHex;
  p += (texture2D(uN, p * .06).rg - .5) * .07;            // handgemachte Bleiruten

  const vec2 r = vec2(1., 1.7320508);
  vec2 a = mod(p, r) - r * .5, b = mod(p - r * .5, r) - r * .5;
  vec2 g = dot(a, a) < dot(b, b) ? a : b;
  vec2 id = p - g;
  vec2 ag = abs(g);
  float e = .5 - max(dot(ag, vec2(.5, .8660254)), ag.x);  // Abstand zur Bleirute
  float aa = 1.2 / uHex;
  float glass = smoothstep(.022 - aa, .022 + aa, e);
  float bevel = 1. - smoothstep(.02, .13, e);

  vec2 rnd = texture2D(uN, floor(id * vec2(2., 1.1547) + .5) * vec2(.137, .291)).rg;
  vec2 cell = (id * uHex + uRes * .5) / uRes;

  vec2 ripple = texture2D(uN, p * vec2(.21, .13) + rnd * 3.).rg - .5;
  float seed = texture2D(uN, p * .55 + rnd).r;

  // Jede Scheibe bricht das Licht etwas anders.
  vec2 bent = mix(q, cell, .45) + ripple * .16 + g * bevel * .16;
  float L = backlight(bent, asp);
  float tone = mix(.45, 1.35, smoothstep(.25, .75, rnd.x));
  tone *= .74 + ripple.y * .9 + seed * .45;
  float restless = uTension * (texture2D(uN, rnd * 4. + vec2(uT * .11, uT * .07)).r - .46);
  L *= max(.12, 1. + restless * 3.2);

  // Lichtwelle beim Spielerwechsel: Die Scheiben kippen einzeln in die neue Farbe.
  vec2 way = (cell - uFrom) * vec2(asp, 1.);
  vec2 farthest = max(uFrom, 1. - uFrom) * vec2(asp, 1.);
  float along = length(way) / length(farthest);
  float front = uSweep * 1.5 - .25;
  float at = along + (rnd.y - .5) * .16;
  float turned = 1. - smoothstep(front - .05, front + .01, at);
  float gl = (at - front + .06) / .11;
  float glint = exp(-gl * gl) * step(.001, uSweep) * step(uSweep, .999);
  vec3 col = mix(uA.rgb, uB.rgb, turned);
  float dark = mix(uA.a, uB.a, turned), live = mix(uLive.x, uLive.y, turned);

  // Der Glaston bleibt satt, damit auch helle Farben nicht auswaschen.
  vec3 deep = col * col / max(max(col.r, max(col.g, col.b)), .05);
  vec3 c = mix(deep, col, .35 + .5 * L) * L * tone;
  c += col * glint * (.55 + seed);

  // Kerzen links und rechts unten
  vec2 m = vec2(min(asp, 1.8), 1.);
  vec2 k1 = (bent - vec2(.04, -.02)) * m, k2 = (bent - vec2(.96, -.02)) * m;
  float candle = exp(-dot(k1, k1) * 9.) * uCandle.x + exp(-dot(k2, k2) * 9.) * uCandle.y;
  c += vec3(1., .40, .10) * candle * .34 * (.6 + tone * .5);
  c = mix(c, c * vec3(1.35, .62, .5), uTension * .45 * (1. - glint));

  // Glaskante fängt Licht, die Bleirute bekommt einen feinen Messingglanz.
  float edge = bevel * clamp(.5 + dot(normalize(g + 1e-4), vec2(-.25, .97)) * .7, 0., 1.);
  c *= 1. + edge * .75 - bevel * .28;
  vec3 lead = vec3(.0065, .0042, .0036) + (vec3(.05, .032, .014) * L + vec3(.05, .02, .006) * candle)
            * smoothstep(.016, .0, abs(e - .008));
  c = mix(lead, c, glass);

  // Ruhige, dunkle Zone hinter der Uhr
  vec2 z = (q - vec2(.5, .5)) / vec2(asp > 1. ? .36 : .62, .33);
  float calm = exp(-dot(z, z) * 1.1);
  c *= mix(1., .34, calm);
  c = c * uDim + vec3(.0062, .0040, .0036);

  // Obergrenze der Helligkeit: Heller Text bleibt überall lesbar.
  float cap = mix(.135, .075, calm) * (1. + glint * 1.6);
  float lum = dot(c, vec3(.2126, .7152, .0722));
  c /= 1. + max(0., lum - cap * .45) / (cap * .55);


  // Im Spiel leuchtet das Glas in der vollen Spielerfarbe. Die Schrift darauf ist je nach Farbe
  // hell oder dunkel: Unter heller Schrift wird es nur dunkler, unter dunkler kaum dunkler.
  float gain = clamp(L * tone * .98 + edge * .24 - bevel * .10 + candle * .25, 0., 1.);
  gain = mix(mix(.30, 1., gain), mix(.74, 1.25, gain), dark);
  gain = mix(gain, mix(.80, 1., dark), calm * .35);
  vec3 f = mix(deep, col, mix(.35 + .65 * gain, .8, dark)) * gain;
  f += col * glint * (.35 + seed * .8);
  f += mix(vec3(.10, .030, .004), vec3(.16, .055, .0), dark) * candle * (1. - .5 * dark) * (.5 + uTension);
  f *= mix(vec3(1.), vec3(1.02, .80, .72), uTension * .5);
  f *= mix(mix(.16, .48, dark), 1., glass);
  f = f * pow(uDim, 2.4) + vec3(.0062, .0040, .0036) * (1. - uDim);
  c = mix(c, f, live);

  c = pow(max(c, 0.), vec3(1. / 2.2));
  c += (texture2D(uN, px / 256.).b - .5) / 160.;
  gl_FragColor = vec4(c, 1.);
}`;

const DUST_VS = `
precision highp float;
attribute vec4 s; uniform float uT, uSize, uDim; uniform vec2 uRes; varying float vA;
void main(){
  float sp = .25 + s.z;
  vec2 p = vec2(fract(s.x + uT * .006 * (s.w - .35) + sin(uT * .11 * sp + s.w * 40.) * .035),
                fract(s.y - uT * .0075 * sp + sin(uT * .17 + s.x * 30.) * .012));
  gl_Position = vec4(p * 2. - 1., 0., 1.);
  gl_PointSize = uSize * (.7 + s.z * s.z * 2.6);
  float lit = .25 + .75 * smoothstep(.1, 1., p.y);
  float edge = smoothstep(0., .06, p.y) * smoothstep(1., .94, p.y);
  vA = lit * edge * uDim * (.45 + .55 * sin(uT * (.35 + s.w * .5) + s.x * 50.)) * (.55 - s.z * .3);
}`;
const DUST_FS = `
precision mediump float; varying float vA; uniform vec3 uB;
void main(){
  vec2 d = gl_PointCoord - .5; float a = smoothstep(.25, .0, dot(d, d)) * max(vA, 0.);
  vec3 c = sqrt(mix(uB, vec3(1., .78, .5), .55));
  gl_FragColor = vec4(c * a, a * .3);
}`;

// Rauchsäule. Die Koordinaten u/v dehnen sich mit der Höhe, dadurch wachsen die Ballen beim Aufsteigen.
const SMOKE_FS = `
precision highp float;
uniform vec2 uRes, uSrc; uniform float uAge, uStop, uFade, uWind, uSpread, uMax, uTail;
uniform vec3 uLight, uShade, uRim; uniform sampler2D uN;
const float K = 4.2, H0 = .012, RATE = 2.7;

float billow(vec2 s){
  vec2 w = texture2D(uN, s * .09 + vec2(0., uAge * .015)).rg - .5;
  s += w * .55;
  return texture2D(uN, s * .17).g * .52 + texture2D(uN, s * .39 + .37).g * .30 + texture2D(uN, s * .86 + .11).g * .18;
}
void main(){
  vec2 p = gl_FragCoord.xy / uRes.y;
  float h = p.y - uSrc.y;
  if (h < -.004) { gl_FragColor = vec4(0.); return; }
  float hh = max(h, 0.) + H0, s = sqrt(hh);
  float mid = uSrc.x + uWind * hh * hh * .55 + (texture2D(uN, vec2(s * .16 - uAge * .04, .3)).r - .5) * .22 * hh;
  float dx = p.x - mid;
  float w = .017 + uSpread * pow(hh, .82);
  float v = 2. * K * s, u = dx * K / s;
  vec2 st = vec2(u, v - uAge * RATE);
  float n = billow(st);
  float nl = billow(st + vec2(-.20, .28));
  float x = dx / w;
  float env = exp(-x * x * .9);
  float top = 2. * K * sqrt(H0) + uAge * RATE;
  float low = 2. * K * sqrt(H0) + uStop * RATE;
  float ends = (1. - smoothstep(top - 1.3, top + .2, v)) * smoothstep(low - .4, low + uTail, v + step(uStop, 0.) * 9.);
  float thin = mix(1., .62, smoothstep(.25, 1.05, h));
  float d = smoothstep(.0, .30, env * ends * 1.5 * thin - (1. - n) * .95);
  float shade = smoothstep(.0, 1., .66 + (n - nl) * 2.1 + (n - .5) * .5 - x * .17);
  vec3 c = mix(uShade, uLight, shade);
  c = mix(c, uRim, (1. - smoothstep(.1, .75, d)) * .45);
  float al = d * uFade * uMax;
  gl_FragColor = vec4(c * al, al);
}`;

/* ---------- WebGL-Helfer ---------- */

let noisePixels = null;
// Kachelbare 256er-Textur: R weiches Rauschen, G Wolkenballen (Worley), B feines Korn.
function noise() {
  if (noisePixels) return noisePixels;
  const N = 256, out = new Uint8Array(N * N * 4);
  let sd = 1234567;
  const rnd = () => { sd = (Math.imul(sd, 1664525) + 1013904223) >>> 0; return sd / 4294967296; };
  const soft = new Float32Array(N * N), ball = new Float32Array(N * N);
  let amp = 0.5;
  for (const f of [4, 8, 16, 32]) {
    const step = f / N;
    const lat = Float32Array.from({ length: f * f }, rnd);
    const px = Float32Array.from({ length: f * f }, rnd), py = Float32Array.from({ length: f * f }, rnd);
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const gx = x * step, gy = y * step, ix = gx | 0, iy = gy | 0;
      let tx = gx - ix, ty = gy - iy;
      let best = 9;
      if (f < 32) for (let j = -1; j < 2; j++) for (let i = -1; i < 2; i++) {
        const c = ((iy + j + f) % f) * f + ((ix + i + f) % f);
        const ex = i + px[c] - tx, ey = j + py[c] - ty, dd = ex * ex + ey * ey;
        if (dd < best) best = dd;
      }
      tx = tx * tx * (3 - 2 * tx); ty = ty * ty * (3 - 2 * ty);
      const x1 = (ix + 1) % f, y1 = (iy + 1) % f;
      const top = lat[iy * f + ix] * (1 - tx) + lat[iy * f + x1] * tx;
      const bot = lat[y1 * f + ix] * (1 - tx) + lat[y1 * f + x1] * tx;
      soft[y * N + x] += (top * (1 - ty) + bot * ty) * amp;
      if (f < 32) ball[y * N + x] += (1 - Math.min(1, Math.sqrt(best))) * amp;
    }
    amp /= 2;
  }
  for (let i = 0; i < N * N; i++) {
    out[i * 4] = clamp((soft[i] / 0.9375 - 0.5) * 1.5 + 0.5) * 255;
    out[i * 4 + 1] = clamp((ball[i] / 0.875 - 0.2) * 1.45) * 255;
    out[i * 4 + 2] = rnd() * 255;
    out[i * 4 + 3] = 255;
  }
  return (noisePixels = out);
}

function getGL(canvas, alpha) {
  const opt = { alpha, antialias: false, depth: false, stencil: false, powerPreference: 'low-power' };
  try { return canvas.getContext('webgl', opt) || canvas.getContext('experimental-webgl', opt); } catch { return null; }
}
function program(gl, vs, fs) {
  const pr = gl.createProgram();
  for (const [type, src] of [[gl.VERTEX_SHADER, vs], [gl.FRAGMENT_SHADER, fs]]) {
    const sh = gl.createShader(type);
    gl.shaderSource(sh, src); gl.compileShader(sh); gl.attachShader(pr, sh);
    if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS) && !gl.isContextLost()) throw new Error(gl.getShaderInfoLog(sh));
  }
  gl.linkProgram(pr);
  if (!gl.getProgramParameter(pr, gl.LINK_STATUS) && !gl.isContextLost()) throw new Error(gl.getProgramInfoLog(pr));
  const u = {};
  const count = gl.getProgramParameter(pr, gl.ACTIVE_UNIFORMS) ?? 0;
  for (let i = 0; i < count; i++) { const n = gl.getActiveUniform(pr, i).name; u[n] = gl.getUniformLocation(pr, n); }
  return { pr, u };
}
function buffer(gl, data) {
  const b = gl.createBuffer();
  gl.bindBuffer(gl.ARRAY_BUFFER, b); gl.bufferData(gl.ARRAY_BUFFER, data, gl.STATIC_DRAW);
  return b;
}
function noiseTexture(gl) {
  gl.bindTexture(gl.TEXTURE_2D, gl.createTexture());
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, 256, 256, 0, gl.RGBA, gl.UNSIGNED_BYTE, noise());
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
}
const TRI = new Float32Array([-1, -1, 3, -1, -1, 3]);

/* ---------- Fenster ---------- */

function createWindow(host, look, h) {
  let canvas = h('canvas');
  // Mit Alphakanal, obwohl das Bild deckend ist: siehe Hinweis zum Streifen in fx.css.
  let gl = getGL(canvas, true);
  let win, dust, quad, seeds, lost = false;
  const api = { kind: 'webgl', onRestore: null, resize, draw };

  function build() {
    noiseTexture(gl);
    win = program(gl, QUAD_VS, WINDOW_FS);
    dust = program(gl, DUST_VS, DUST_FS);
    win.a = gl.getAttribLocation(win.pr, 'a');
    dust.a = gl.getAttribLocation(dust.pr, 's');
    quad = buffer(gl, TRI);
    seeds = buffer(gl, Float32Array.from({ length: DUST * 4 }, () => Math.random()));
    gl.enableVertexAttribArray(win.a);
    if (dust.a !== win.a) gl.enableVertexAttribArray(dust.a);
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  }

  if (gl) {
    try { build(); } catch (e) { console.warn('[fx] WebGL nicht nutzbar, Standbild wird verwendet.', e); gl = null; canvas = h('canvas'); }
  }
  if (!gl) return createStill(host, canvas, look);
  canvas.addEventListener('webglcontextlost', (e) => { e.preventDefault(); lost = true; });
  canvas.addEventListener('webglcontextrestored', () => { lost = false; build(); api.onRestore?.(); });
  host.append(canvas);

  function resize(w, hgt, scale) {
    const cw = Math.max(1, Math.round(w * scale)), ch = Math.max(1, Math.round(hgt * scale));
    if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
  }
  function draw() {
    if (lost) return;
    const w = canvas.width, hh = canvas.height, L = look;
    gl.viewport(0, 0, w, hh);
    gl.disable(gl.BLEND);
    gl.useProgram(win.pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, quad);
    gl.vertexAttribPointer(win.a, 2, gl.FLOAT, false, 0, 0);
    const u = win.u;
    gl.uniform2f(u.uRes, w, hh);
    gl.uniform1f(u.uHex, Math.min(w, hh) / 4.6);
    gl.uniform1f(u.uT, L.t); gl.uniform1f(u.uSweep, L.sweep); gl.uniform2f(u.uFrom, L.fx, L.fy); gl.uniform2f(u.uLive, L.liveA, L.liveB);
    gl.uniform1f(u.uTension, L.tension); gl.uniform1f(u.uDim, L.dim * L.flicker);
    gl.uniform4f(u.uA, L.a[0], L.a[1], L.a[2], L.a[3]); gl.uniform4f(u.uB, L.b[0], L.b[1], L.b[2], L.b[3]);
    gl.uniform2f(u.uCandle, L.c1, L.c2); gl.uniform2f(u.uSway, L.sx, L.sy);
    gl.drawArrays(gl.TRIANGLES, 0, 3);

    gl.enable(gl.BLEND);
    gl.useProgram(dust.pr);
    gl.bindBuffer(gl.ARRAY_BUFFER, seeds);
    gl.vertexAttribPointer(dust.a, 4, gl.FLOAT, false, 0, 0);
    const d = dust.u;
    gl.uniform1f(d.uT, L.t); gl.uniform1f(d.uDim, L.dim); gl.uniform1f(d.uSize, Math.min(w, hh) / 150);
    gl.uniform3f(d.uB, L.b[0], L.b[1], L.b[2]);
    gl.drawArrays(gl.POINTS, 0, DUST);
  }
  return api;
}

// Ersatz ohne WebGL: dasselbe Fenster als gemaltes Standbild.
function createStill(host, canvas, look) {
  const ctx = canvas.getContext('2d');
  host.append(canvas);
  let W = 1, H = 1;
  return {
    kind: ctx ? '2d' : 'none', onRestore: null,
    resize(w, h, scale) { W = canvas.width = Math.max(1, Math.round(w * scale)); H = canvas.height = Math.max(1, Math.round(h * scale)); },
    draw() {
      if (!ctx) return;
      const size = Math.min(W, H) / 4.6, R = size / Math.sqrt(3), n = noise();
      ctx.fillStyle = '#17100f'; ctx.fillRect(0, 0, W, H);
      const cols = Math.ceil(W / size) + 2, rows = Math.ceil(H / (R * 1.5)) + 2;
      for (let j = -1; j < rows; j++) for (let i = -1; i < cols; i++) {
        const cx = (i + (j & 1) / 2) * size, cy = j * R * 1.5;
        const x = cx / W, y = cy / H, rnd = n[(((j + 2) * 74 * 256 + (i + 2) * 106) % 65536) * 4] / 255;
        const ink = look.b[3];
        const light = Math.exp(-((x - 0.5) ** 2 * 2.4 + (y + 0.05) ** 2 * 2.1)) + 0.1;
        const calm = 1 - 0.66 * Math.exp(-(((x - 0.5) / 0.6) ** 2 + ((y - 0.5) / 0.33) ** 2));
        const glow = (Math.exp(-(x * x + (1 - y) ** 2) * 9) + Math.exp(-((1 - x) ** 2 + (1 - y) ** 2) * 9)) * 0.1 * calm;
        const k = light * (0.5 + rnd * 0.8) * calm * look.dim, warm = 1 + look.tension * 0.4;
        let r = look.b[0] * k * warm + glow, g = look.b[1] * k + glow * 0.4, b = look.b[2] * k + glow * 0.1;
        const lum = r * 0.2126 + g * 0.7152 + b * 0.0722, f = Math.min(1, 0.12 / Math.max(lum, 1e-4));
        if (look.liveB) {
          const m = (ink ? 0.78 + 0.4 * light * (0.4 + rnd) : 0.5 + 0.5 * Math.min(1, light * (0.5 + rnd))) * look.dim ** 2.4;
          r = (look.b[0] * m) / f; g = (look.b[1] * m) / f; b = (look.b[2] * m) / f;
        }
        r = toSrgb(clamp(r * f)) * 255; g = toSrgb(clamp(g * f)) * 255; b = toSrgb(clamp(b * f)) * 255;
        ctx.fillStyle = `rgb(${r | 0} ${g | 0} ${b | 0})`;
        hexPath(ctx, cx, cy, R * 0.965); ctx.fill();
      }
    },
  };
}
function hexPath(ctx, x, y, r) {
  ctx.beginPath();
  for (let i = 0; i < 6; i++) ctx.lineTo(x + Math.sin((i * Math.PI) / 3) * r, y + Math.cos((i * Math.PI) / 3) * r);
  ctx.closePath();
}

/* ---------- Effekte über dem Inhalt ---------- */

function createStage(h, under) {
  const over = h('div', { class: 'fx-over', 'aria-hidden': 'true' });
  const paint = h('canvas');
  const ctx = paint.getContext('2d');
  over.append(paint);
  document.body.append(over);
  // Als Popover liegt die Bühne auch über offenen Dialogen.
  const canPop = typeof over.showPopover === 'function';
  if (canPop) over.popover = 'manual';

  let W = 1, H = 1, dpr = 1, raf = 0, last = 0, slow = 0, low = false;
  const active = { smoke: null, confetti: null, robber: null };
  const stats = { frames: 0, js: 0, dt: 0 };

  function show() {
    if (!over.classList.contains('fx-on')) {
      over.classList.add('fx-on');
      if (canPop) try { over.showPopover(); } catch { /* bleibt als feste Ebene sichtbar */ }
    }
    W = window.innerWidth; H = window.innerHeight; dpr = Math.min(window.devicePixelRatio || 1, low ? 1 : 1.5);
    const w = Math.round(W * dpr), hh = Math.round(H * dpr);
    if (paint.width !== w || paint.height !== hh) { paint.width = w; paint.height = hh; }
    if (!raf) { last = 0; raf = requestAnimationFrame(loop); }
  }
  function hide() {
    cancelAnimationFrame(raf); raf = 0;
    active.confetti = active.robber = null;
    dropSmoke();
    if (over.classList.contains('fx-on')) {
      if (canPop) try { over.hidePopover(); } catch { /* war nicht offen */ }
      over.classList.remove('fx-on');
    }
    paint.width = paint.height = 1; // gibt den Bildspeicher frei
  }
  function loop(now) {
    const t0 = performance.now();
    const raw = last ? (now - last) / 1000 : 1 / 60;
    const dt = Math.min(raw, 0.05);
    last = now;
    slow = slow * 0.92 + raw * 0.08;
    if (slow > 0.034 && !low) low = true; // langsames Gerät: Rauch gröber, weniger Konfetti
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, paint.width, paint.height);
    let busy = false;
    if (active.robber) { if (stepRobber(dt)) busy = true; else active.robber = null; }
    if (active.smoke) { if (stepSmoke(dt)) busy = true; else dropSmoke(); }
    if (active.confetti) { if (stepConfetti(dt)) busy = true; else active.confetti = null; }
    stats.frames++; stats.js += performance.now() - t0; stats.dt += raw;
    if (busy) raf = requestAnimationFrame(loop); else hide();
  }

  /* Rauch */
  function smoke(kind, rim, behind) {
    if (active.smoke && active.smoke.kind === 'white' && kind === 'black') return;
    dropSmoke();
    const white = kind === 'white';
    const s = { kind, age: 0, life: white ? 8.8 : 4, stop: white ? 4.6 : 1.1, canvas: h('canvas'), gl: null, rim, puffs: null, roof: null, behind: behind || !white };
    s.gl = getGL(s.canvas, true);
    if (s.gl) {
      try {
        noiseTexture(s.gl);
        s.p = program(s.gl, QUAD_VS, SMOKE_FS);
        const a = s.gl.getAttribLocation(s.p.pr, 'a');
        buffer(s.gl, TRI);
        s.gl.enableVertexAttribArray(a);
        s.gl.vertexAttribPointer(a, 2, s.gl.FLOAT, false, 0, 0);
        s.gl.useProgram(s.p.pr);
      } catch { s.gl = null; }
    }
    if (!s.gl) { s.canvas = h('canvas'); s.ctx = s.canvas.getContext('2d'); s.puffs = makePuffs(white); }
    active.smoke = s;
    show();
    // Rauch steigt hinter dem Inhalt auf, damit Uhr und Ergebnis lesbar bleiben. Nur bei der Auslosung zieht er davor vorbei.
    if (white) { s.roofH = Math.min(150, H * 0.17); s.roofX = W * (W > H ? 0.86 : 0.84); s.roof = makeRoof(s.roofH); s.roof.style.left = `${s.roofX - s.roofH * 1.5}px`; }
    if (s.behind) under.append(s.canvas, ...(s.roof ? [s.roof] : []));
    else over.prepend(s.canvas, s.roof);
  }
  function dropSmoke() {
    const s = active.smoke;
    if (!s) return;
    active.smoke = null;
    s.gl?.getExtension('WEBGL_lose_context')?.loseContext();
    s.canvas.remove(); s.roof?.remove();
  }
  function stepSmoke(dt) {
    const s = active.smoke;
    s.age += dt;
    if (s.age >= s.life) return false;
    const white = s.kind === 'white';
    const box = under.clientHeight && s.behind ? under.clientHeight : H;
    const scale = Math.min(low ? 0.4 : 0.7, 700 / Math.max(W, box));
    const w = Math.round(W * scale), hh = Math.round(box * scale);
    if (s.canvas.width !== w || s.canvas.height !== hh) { s.canvas.width = w; s.canvas.height = hh; }
    const rise = white ? smooth(0, 0.5, s.age) * (1 - smooth(s.life - 1.2, s.life - 0.2, s.age)) : 0;
    const chH = s.roofH ?? 0, chX = s.roofX ?? 0, foot = box - H; // foot: Teil unter der Adressleiste
    const srcY = white ? (foot + chH * rise - 3) / box : -0.02;
    const age = Math.max(0, s.age - (white ? 0.45 : 0));
    const fade = 1 - smooth(s.life - (white ? 2.6 : 1.6), s.life - 0.1, s.age);
    if (s.gl) {
      const gl = s.gl, u = s.p.u;
      gl.viewport(0, 0, w, hh);
      gl.uniform2f(u.uRes, w, hh);
      gl.uniform2f(u.uSrc, white ? chX / box : (W / box) * 0.5, srcY);
      gl.uniform1f(u.uAge, age); gl.uniform1f(u.uStop, Math.max(0, age - s.stop)); gl.uniform1f(u.uFade, fade);
      gl.uniform1f(u.uWind, (W / H) * (white ? -0.45 : 0.1));
      gl.uniform1f(u.uSpread, white ? 0.12 + Math.min(W / H, 1.6) * 0.1 : 0.4);
      gl.uniform1f(u.uMax, white ? (s.behind ? 0.26 : 0.84) : s.rim[3] ? 0.4 : 0.72); gl.uniform1f(u.uTail, white ? 2.4 : 0.5);
      if (white) { gl.uniform3f(u.uLight, 0.985, 0.965, 0.925); gl.uniform3f(u.uShade, 0.64, 0.60, 0.585); }
      else { gl.uniform3f(u.uLight, 0.19, 0.155, 0.14); gl.uniform3f(u.uShade, 0.022, 0.016, 0.015); }
      const k = white ? 0.75 : 0.3, r = s.rim;
      gl.uniform3f(u.uRim, toSrgb(r[0]) * k + (white ? 0.2 : 0), toSrgb(r[1]) * k + (white ? 0.2 : 0), toSrgb(r[2]) * k + (white ? 0.2 : 0));
      gl.drawArrays(gl.TRIANGLES, 0, 3);
    } else drawPuffs(s, w, hh, scale, white ? chX : W / 2, white ? H - chH * rise : box, fade * (white && s.behind ? 0.3 : 1));
    if (white) s.roof.style.transform = `translateY(${chH * (1 - rise)}px)`;
    return true;
  }
  // Ersatz ohne WebGL: weiche Ballen als Sprites.
  function makePuffs(white) {
    const c = h('canvas', { width: 128, height: 128 }), g = c.getContext('2d'), img = g.createImageData(128, 128), n = noise();
    for (let i = 0; i < 16384; i++) {
      const x = (i % 128) / 64 - 1, y = (i >> 7) / 64 - 1, b = n[((i >> 7) * 512 + (i % 128) * 2) * 4 + 1] / 255;
      const a = clamp((1 - Math.sqrt(x * x + y * y)) * 1.7 - (1 - b) * 0.7), l = clamp(0.62 - y * 0.3 - x * 0.1 + (b - 0.5) * 0.5);
      const v = white ? 130 + l * 120 : 6 + l * 36;
      img.data[i * 4] = v; img.data[i * 4 + 1] = v * 0.975; img.data[i * 4 + 2] = v * 0.94; img.data[i * 4 + 3] = a * 190;
    }
    g.putImageData(img, 0, 0);
    return { c, n: 46, seed: Float32Array.from({ length: 46 * 2 }, Math.random) };
  }
  function drawPuffs(s, w, hh, scale, x0, y0, fade) {
    const g = s.ctx, p = s.puffs, span = 4.2;
    g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, w, hh); g.setTransform(scale, 0, 0, scale, 0, 0);
    const wind = s.kind === 'white' ? -0.35 * W : 0;
    for (let i = 0; i < p.n; i++) {
      const born = (i / p.n) * (s.kind === 'white' ? span : s.stop), cyc = s.kind === 'white' ? Math.floor((s.age - 0.4 - born) / span) : 0;
      const a = s.age - 0.4 - born - cyc * span;
      if (a < 0 || cyc < 0 || born + cyc * span > s.stop) continue;
      const k = a / span, r = 16 + k * H * 0.24, sd = p.seed[i * 2] - 0.5;
      g.globalAlpha = fade * smooth(0, 0.05, k) * (1 - smooth(0.6, 1, k));
      g.drawImage(p.c, x0 + wind * k * k + sd * k * W * 0.35 - r, y0 - k ** 0.8 * H * 1.05 - r, r * 2, r * 2);
    }
    g.globalAlpha = 1;
  }
  function makeRoof(height) {
    const w = Math.max(13, height * 0.12), c = h('canvas', { class: 'fx-roof', width: height * 3 * dpr, height: height * dpr }), ctx = c.getContext('2d');
    c.style.width = `${height * 3}px`; c.style.height = `${height}px`; c.style.top = `${H - height}px`; c.style.transform = 'translateY(100%)';
    ctx.setTransform(dpr, 0, 0, dpr, height * 1.5 * dpr, 0);
    // Dachfirst mit Ziegeln
    ctx.fillStyle = '#1c1210';
    ctx.beginPath(); ctx.moveTo(-height * 1.5, height + 2); ctx.lineTo(0, height * 0.62); ctx.lineTo(height * 1.5, height + 2); ctx.fill();
    ctx.strokeStyle = '#5a3527'; ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(-height * 1.5, height + 2); ctx.lineTo(0, height * 0.62); ctx.lineTo(height * 1.5, height + 2); ctx.stroke();
    // Rohr und Haube
    ctx.fillStyle = '#3a2119'; ctx.fillRect(-w / 2, 6, w, height * 0.66);
    ctx.fillStyle = '#8a5335'; ctx.fillRect(-w / 2, 6, w * 0.34, height * 0.66);
    ctx.fillStyle = '#c98a55'; ctx.fillRect(-w / 2 + 1.5, 6, 2, height * 0.66);
    ctx.fillStyle = '#5b3424';
    ctx.fillRect(-w * 0.68, 4, w * 1.36, 5); ctx.fillRect(-w * 0.62, height * 0.34, w * 1.24, 4);
    ctx.fillStyle = '#1d1310'; ctx.fillRect(-w * 0.42, 1, w * 0.84, 3);
    return c;
  }

  /* Konfetti: Sechsecke in den Farben der Spieler */
  const px = new Float32Array(PIECES), py = new Float32Array(PIECES), vx = new Float32Array(PIECES), vy = new Float32Array(PIECES);
  const rot = new Float32Array(PIECES), vr = new Float32Array(PIECES), tilt = new Float32Array(PIECES), vt = new Float32Array(PIECES);
  const size = new Float32Array(PIECES), wait = new Float32Array(PIECES), hue = new Uint8Array(PIECES);
  function confetti(colors, light) {
    show();
    const n = light ? 56 : low || W < 340 ? 80 : PIECES, reach = Math.sqrt(H * 1500);
    for (let i = 0; i < n; i++) {
      const left = i & 1, rain = !light && i >= n * 0.62, r = Math.random, a = (62 + r() * 22) * (Math.PI / 180), p = reach * (0.62 + r() * 0.62);
      px[i] = rain ? r() * W : left ? -10 : W + 10;
      py[i] = rain ? -20 - r() * 60 : H * 0.96;
      vx[i] = rain ? (r() - 0.5) * 60 : Math.cos(a) * p * (left ? 1 : -1) * Math.min(1.5, 0.7 + W / 1600);
      vy[i] = rain ? 60 + r() * 60 : -Math.sin(a) * p;
      rot[i] = r() * 6; vr[i] = (r() - 0.5) * 5; tilt[i] = r() * 6; vt[i] = 4 + r() * 8;
      size[i] = 5 + r() * 6.5; wait[i] = rain ? 0.9 + r() * 2.4 : r() * 0.35; hue[i] = i % colors.length;
    }
    active.confetti = { n, colors, back: colors.map(([r, g, b]) => css(r * 0.38, g * 0.38, b * 0.38)), front: colors.map((c) => css(...c)) };
  }
  const css = (r, g, b) => `rgb(${(toSrgb(r) * 255) | 0} ${(toSrgb(g) * 255) | 0} ${(toSrgb(b) * 255) | 0})`;
  function stepConfetti(dt) {
    const c = active.confetti;
    const drag = Math.exp(-dt * 1.35);
    let alive = false;
    for (let i = 0; i < c.n; i++) {
      if ((wait[i] -= dt) > 0) { alive = true; continue; }
      if (py[i] > H + 30 && vy[i] > 0) continue;
      alive = true;
      vx[i] = vx[i] * drag + Math.sin(tilt[i] * 0.5 + i) * 46 * dt;
      vy[i] = Math.min(vy[i] * drag + 620 * dt, 175 + size[i] * 11);
      px[i] += vx[i] * dt; py[i] += vy[i] * dt; rot[i] += vr[i] * dt; tilt[i] += vt[i] * dt;
      const flip = Math.cos(tilt[i]), co = Math.cos(rot[i]) * dpr * size[i], si = Math.sin(rot[i]) * dpr * size[i];
      ctx.setTransform(co, si, -si * flip, co * flip, px[i] * dpr, py[i] * dpr);
      ctx.fillStyle = flip > 0 ? c.front[hue[i]] : c.back[hue[i]];
      ctx.beginPath();
      ctx.moveTo(0, 1); ctx.lineTo(0.866, 0.5); ctx.lineTo(0.866, -0.5); ctx.lineTo(0, -1); ctx.lineTo(-0.866, -0.5); ctx.lineTo(-0.866, 0.5);
      ctx.fill();
    }
    return alive;
  }

  /* Räuber: ein großer Schatten mit Kapuze und Sack zieht vorbei */
  function robber() { active.robber = { age: 0, life: 2.7 }; show(); }
  function stepRobber(dt) {
    const r = active.robber;
    r.age += dt;
    const k = r.age / r.life;
    if (k >= 1) return false;
    const s = Math.min(H * 0.78, W * 1.08) / 100;
    // Schleichen: Schritt, kurzes Innehalten, Schritt
    const step = r.age * 3.4, x = (k + Math.sin(step * 2) * 0.012) * (W + 130 * s) - 65 * s;
    const y = H - Math.abs(Math.sin(step)) * 2.2 * s + 3 * s;
    const lean = Math.sin(step) * 0.025 + 0.03;
    const c = Math.cos(lean) * s * dpr, si = Math.sin(lean) * s * dpr;
    ctx.setTransform(c, si, -si, c, x * dpr, y * dpr);
    ctx.fillStyle = '#080504'; ctx.strokeStyle = '#080504'; ctx.lineJoin = 'round';
    for (let pass = 0; pass < 8; pass++) { // weicher Rand: außen dünn, innen dicht
      robberPath(step);
      if (pass < 7) { ctx.globalAlpha = 0.075; ctx.lineWidth = 9.5 - pass * 1.3; ctx.stroke(); } else { ctx.globalAlpha = 0.8; ctx.fill(); }
    }
    ctx.globalAlpha = 1;
    // Augen unter der Kapuze
    ctx.fillStyle = '#e8b04a';
    ctx.beginPath(); ctx.ellipse(13.2, -76.6, 1.5, 0.75, 0.15, 0, 7); ctx.ellipse(18, -76.2, 1.15, 0.7, 0.1, 0, 7); ctx.fill();
    return true;
  }
  function robberPath(t) {
    const a = Math.sin(t * 2) * 2, b = Math.sin(t * 2 + 1.6) * 2.4, c = Math.sin(t * 2 + 3) * 2;
    ctx.beginPath();
    ctx.moveTo(23, -78);                                   // Kapuzenspitze vorn
    ctx.bezierCurveTo(23, -88, 14, -96, 5, -94);
    ctx.bezierCurveTo(-3, -92, -5, -83, -6, -75);          // Hinterkopf
    ctx.bezierCurveTo(-14, -82, -31, -84, -38, -71);       // Sack auf der Schulter
    ctx.bezierCurveTo(-46, -56, -36, -40, -22, -42);
    ctx.bezierCurveTo(-25, -26, -31, -12, -40 + a, 0);     // Umhang hinten
    ctx.quadraticCurveTo(-30, -5 + b * 0.5, -22 + b, 1);
    ctx.quadraticCurveTo(-12, -5 + c * 0.5, -3 + c, 1);
    ctx.quadraticCurveTo(7, -5 + a * 0.5, 15 + b, 1);
    ctx.quadraticCurveTo(20, -3, 27 + a, 0);
    ctx.bezierCurveTo(24, -18, 22, -32, 22, -44);
    ctx.bezierCurveTo(29, -45, 36, -49 + b * 0.4, 40, -54 + b * 0.5); // Arm tastet nach vorn
    ctx.lineTo(43, -60 + b * 0.5); ctx.lineTo(41.5, -55.5 + b * 0.5); ctx.lineTo(46.5, -58 + b * 0.5);
    ctx.lineTo(43.5, -53 + b * 0.5); ctx.lineTo(48, -53 + b * 0.5); ctx.lineTo(42, -49 + b * 0.5);
    ctx.bezierCurveTo(36, -42, 30, -56, 19, -64);
    ctx.bezierCurveTo(19, -68, 23, -71, 23, -78);
    ctx.closePath();
  }

  return {
    smoke, confetti, robber, hide, stats,
    clearFront() { if (active.smoke && !active.smoke.behind) dropSmoke(); active.robber = null; },
    get names() { return Object.keys(active).filter((k) => active[k]); },
    get robberOn() { return !!active.robber; },
  };
}

/* ---------- Steuerung ---------- */

export function init(app) {
  const { bus, game, settings, h } = app;
  const host = document.getElementById('fx');
  if (!host) return;
  const calmQuery = window.matchMedia('(prefers-reduced-motion: reduce)');

  const def = {
    key: 'fx.level', label: 'Licht und Effekte', type: 'select', group: 'Effekte',
    default: calmQuery.matches ? 'sparsam' : 'voll',
    options: [{ value: 'voll', label: 'Voll' }, { value: 'sparsam', label: 'Sparsam' }, { value: 'aus', label: 'Aus' }],
    hint: 'Sparsam zeigt ein ruhiges Fenster und schont den Akku.',
  };
  settings.register(def);

  // Vierter Wert: 1, wenn die Schrift auf dieser Farbe dunkel ist.
  const accent = [...parseHex(getComputedStyle(document.documentElement).getPropertyValue('--accent')), 1];
  const palette = Object.fromEntries(Object.values(app.COLORS).map((c) => [c.hex, [...parseHex(c.hex), parseHex(c.ink)[1] < 0.2 ? 1 : 0]]));
  // Alle Werte, die der Shader pro Bild braucht. Das Objekt wird nur überschrieben.
  const look = { t: 40, sweep: 1, fx: 0.5, fy: 0, liveA: 0, liveB: 0, tension: 0, dim: 0.6, flicker: 1, a: accent, b: accent, c1: 1, c2: 1, sx: 0, sy: 0 };
  const pane = createWindow(host, look, h);
  const stage = createStage(h, host);

  let mode = 'voll', still = false, quality = 0, gaveUp = false;
  let key = '', wantTension = 0, restAt = 0, tapAt = -1e4, tapX = 0.5, tapY = 0;
  let timer = 0, raf = 0, last = 0, lateness = 0, settle = 0, interval = 1000 / IDLE_FPS;
  const stats = { frames: 0, js: 0, dt: 0 };

  const phase = () => game.state.phase;
  const wantDim = () => {
    const p = phase();
    const d = p === 'playing' ? 1 : p === 'paused' ? 0.4 : p === 'ended' ? 0.5 : 0.42;
    return stage.robberOn ? d * (look.b[3] && look.liveB ? 0.92 : 0.78) : d;
  };
  // Läuft das Fenster dauerhaft, oder nur für einen Übergang?
  function flowing() {
    if (mode !== 'voll' || gaveUp || pane.kind !== 'webgl') return false;
    const p = phase();
    return p === 'playing' || (p !== 'paused' && performance.now() < restAt);
  }
  function moving() {
    if (pane.kind !== 'webgl' || still) return false;
    return look.sweep < 1 || Math.abs(look.dim - wantDim()) > 0.004 || stage.robberOn;
  }

  function layout() {
    if (mode === 'aus') return;
    const w = host.clientWidth || innerWidth, hh = host.clientHeight || innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    pane.resize(w, hh, Math.min(dpr, Math.sqrt(MAX_PIXELS / (w * hh))) * QUALITY[quality] * (mode === 'voll' ? 1 : 0.85));
    settle = 12;
    paintNow();
  }
  // Ein einzelnes Bild, ohne die Animation zu starten.
  function paintNow() {
    if (mode === 'aus' || document.hidden) return;
    if (!flowing() && !moving()) { look.dim = wantDim(); look.tension = wantTension; look.sweep = 1; look.flicker = 1; }
    pane.draw();
  }

  function advance(dt) {
    look.tension += (wantTension - look.tension) * (1 - Math.exp(-dt * 2.5));
    look.dim += (wantDim() - look.dim) * (1 - Math.exp(-dt * 5));
    if (Math.abs(look.dim - wantDim()) < 0.004) look.dim = wantDim();
    if (look.sweep < 1) look.sweep = Math.min(1, look.sweep + dt / SWEEP_S);
    const x = look.tension;
    if (flowing()) look.t += dt * (1 + x * 4);
    const t = look.t;
    // Sanftes Flackern aus überlagerten Schwingungen. Keine harten Blitze.
    look.c1 = 0.86 + 0.09 * Math.sin(t * 3.1) + 0.07 * Math.sin(t * 5.3 + 1.7) + 0.05 * Math.sin(t * 1.3);
    look.c2 = 0.86 + 0.09 * Math.sin(t * 2.7 + 4) + 0.07 * Math.sin(t * 4.9) + 0.05 * Math.sin(t * 1.1 + 2);
    look.flicker = 1 + x * 0.13 * ((1 - look.b[3] * 0.5) * Math.sin(t * 1.55) * 0.6 + Math.sin(t * 2.6 + 1) * 0.4);
    look.sx = Math.sin(t * 0.07) * 0.16 + x * 0.09 * Math.sin(t * 0.62);
    look.sy = Math.sin(t * 0.05 + 1) * 0.05 + x * 0.04 * Math.sin(t * 0.81);
  }

  function schedule() {
    if (timer || raf || document.hidden || mode === 'aus') return;
    const full = look.sweep < 1 && quality === 0;
    if (!flowing() && !moving()) { last = 0; paintNow(); return; }
    interval = full ? 1000 / 60 : 1000 / (look.tension > 0.02 || moving() ? BUSY_FPS : IDLE_FPS);
    // Erst warten, dann einen Bildschirmtakt nehmen: spart das Aufwecken bei jedem Takt.
    if (interval > 20) timer = setTimeout(wake, interval - (interval > 40 ? 4 : 10)); else raf = requestAnimationFrame(frame);
  }
  function wake() { timer = 0; raf = requestAnimationFrame(frame); }
  function frame(now) {
    raf = 0;
    const t0 = performance.now();
    const raw = last ? now - last : interval;
    last = now;
    advance(Math.min(raw, 80) / 1000);
    pane.draw();
    stats.frames++; stats.js += performance.now() - t0; stats.dt += raw;
    watchSpeed(raw);
    schedule();
  }
  // Kommen die Bilder dauerhaft zu spät, sinkt die Auflösung. Reicht das nicht, bleibt ein Standbild.
  function watchSpeed(raw) {
    if (settle > 0) { settle--; lateness = 0; return; }
    lateness = lateness * 0.95 + clamp((raw - interval - 9) / interval, 0, 3) * 0.05;
    if (app.fx.pinned || lateness < 0.45 || stage.names.length) return;
    if (quality < QUALITY.length - 1) { quality++; layout(); settle = 24; } else gaveUp = true;
    lateness = 0;
  }
  function stop() { clearTimeout(timer); cancelAnimationFrame(raf); timer = raf = 0; last = 0; settle = 12; }

  function targetColor() {
    const s = game.state;
    if (s.phase === 'ended') return s.winner == null ? accent : palette[game.colorOf(s.players[s.winner]).hex] ?? accent;
    return game.isLive ? palette[game.colorOf(game.player).hex] ?? accent : accent;
  }
  function onState() {
    const s = game.state, color = targetColor();
    const next = `${s.phase === 'paused' ? 'playing' : s.phase}|${s.current}|${game.player?.color}|${s.winner}`;
    if (next !== key) {
      key = next;
      restAt = performance.now() + REST_AFTER_MS;
      look.a = look.b; look.liveA = look.liveB; look.b = color; look.liveB = game.isLive ? 1 : 0;
      // Die Welle startet dort, wo getippt wurde, sonst (Sprache, Tastatur, Zeitablauf) unten.
      const tapped = performance.now() - tapAt < 600;
      look.fx = tapped ? tapX : 0.5; look.fy = tapped ? tapY : 0;
      look.sweep = still || pane.kind !== 'webgl' ? 1 : 0;
      wantTension = 0;
      if (s.phase === 'ended') stage.clearFront(); // das Ergebnis ist sofort frei lesbar
    }
    schedule();
  }
  function applyMode() {
    mode = settings.get('fx.level') ?? 'voll';
    still = mode === 'sparsam' && calmQuery.matches; // nur Standbild
    host.dataset.mode = mode;
    if (mode === 'aus') { stop(); stage.hide(); return; }
    gaveUp = false; restAt = performance.now() + REST_AFTER_MS;
    layout(); schedule();
  }

  const quiet = () => mode === 'aus' || still || document.hidden;
  const playerColors = () => {
    const list = game.state.players.map((p) => palette[game.colorOf(p).hex]).filter(Boolean);
    return list.length ? list : Object.values(palette);
  };
  function shake() {
    const move = [0, -9, 8, -6, 5, -3, 2, 0].map((x, i) => ({ transform: `translate3d(${x}px, ${i % 2 ? 3 : -2}px, 0)` }));
    move[0] = move[7] = { transform: 'none' };
    for (const el of [host, document.querySelector('main')]) el?.animate?.(move, { duration: 460, easing: 'ease-out' });
  }
  function effect(name) {
    if (quiet()) return;
    if (name === 'smoke-white') stage.smoke('white', look.b, phase() !== 'setup');
    else if (name === 'smoke-black') stage.smoke('black', look.b);
    else if (name === 'confetti') stage.confetti(playerColors(), phase() === 'ended');
    else if (name === 'robber') { stage.robber(); schedule(); }
    else if (name === 'shake') shake();
  }

  bus.on('state', onState);
  bus.on('tick', ({ remainingMs, limitMs }) => {
    const span = Math.min(10000, limitMs * 0.5);
    wantTension = remainingMs >= span ? 0 : 0.35 + 0.65 * clamp(1 - remainingMs / span);
  });
  // Ohne Animation reicht ein Bild pro Sekunde, um die Anspannung zu zeigen.
  bus.on('second', () => { if (wantTension > 0) schedule(); });
  bus.on('time:add', () => { wantTension = 0; schedule(); });
  bus.on('timeout', () => effect('smoke-black'));
  bus.on('effect', (e) => effect(e?.name));
  bus.on('game:end', (s) => { if (s.winner != null) { effect('smoke-white'); effect('confetti'); } });
  bus.on('game:reset', () => stage.hide());
  settings.on('fx.level', applyMode);
  calmQuery.addEventListener?.('change', () => { def.default = calmQuery.matches ? 'sparsam' : 'voll'; applyMode(); });
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { stop(); stage.hide(); } else { restAt = performance.now() + REST_AFTER_MS; schedule(); }
  });
  document.addEventListener('pointerdown', (e) => {
    tapAt = performance.now(); tapX = clamp(e.clientX / innerWidth); tapY = clamp(1 - e.clientY / innerHeight);
    if (phase() === 'setup' || phase() === 'ended') { restAt = performance.now() + REST_AFTER_MS; schedule(); }
  }, { passive: true, capture: true });
  let resizing = 0;
  window.addEventListener('resize', () => { clearTimeout(resizing); resizing = setTimeout(layout, 120); });
  pane.onRestore = () => { paintNow(); schedule(); };

  // Für Messungen: catan.fx.stats()
  app.fx = {
    pinned: false, // true hält die Auflösung fest
    stats: () => ({
      renderer: pane.kind, mode, still, quality, gaveUp, running: !!(timer || raf), tension: look.tension,
      frames: stats.frames, jsMs: stats.js / (stats.frames || 1), frameMs: stats.dt / (stats.frames || 1),
      overFrames: stage.stats.frames, overJsMs: stage.stats.js / (stage.stats.frames || 1), overFrameMs: stage.stats.dt * 1000 / (stage.stats.frames || 1),
      active: stage.names,
    }),
    resetStats() { for (const s of [stats, stage.stats]) s.frames = s.js = s.dt = 0; },
  };
  applyMode();
}
