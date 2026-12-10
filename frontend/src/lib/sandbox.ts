// Experimental code mode: runs AI-written simulation code in isolation.
//
// Layers (outermost first):
//  1. <iframe sandbox="allow-scripts"> without allow-same-origin → an opaque
//     origin: no access to this app's DOM, cookies, storage or APIs, no
//     popups, no forms, no top-level navigation.
//  2. A Content-Security-Policy of default-src 'none' inside the frame → no
//     network requests of any kind (fetch, XHR, WebSocket, images, fonts…);
//     scripts only from inline bootstrap and the blob worker.
//  3. The AI code runs in a dedicated Web Worker (inherits that CSP) drawing
//     to an OffscreenCanvas: no DOM at all, and network/storage globals are
//     removed before the code runs (defence in depth).
//  4. A watchdog terminates the worker if it stops responding (endless loops)
//     or throws, so a bad simulation can't freeze the app.
// The parent only ever receives numbers and short text from the frame, and
// renders them as text.

export interface CodeControl {
  key: string;
  label?: string;
  unit?: string;
  min: number;
  max: number;
  step?: number;
  value: number;
}

export interface CodeSimulation {
  title: string;
  description: string;
  explanation: string;
  assumptions: string[];
  controls: CodeControl[];
  code: string;
}

export type SandboxMessage =
  | { type: 'loaded' }
  | { type: 'ready' }
  | { type: 'readouts'; t: number; values: Record<string, number> }
  | { type: 'error'; message: string };

export const WATCHDOG_MS = 2500;

/** Runs inside the worker before the AI code: harness + API removal. */
const WORKER_PRELUDE = String.raw`"use strict";
self.W = 800; self.H = 600; // properties, not declarations, so AI code may still declare its own W/H
var __s2lStart = (function (post, schedule, now) {
  return function (setup, update, draw, readouts) {
    var ctx = null, state, params = {}, W = 800, H = 600, playing = true, speed = 1, t = 0, last = 0, sinceReadout = 1, running = true;
    function fail(e) { running = false; post({ type: 'error', message: String((e && e.message) || e).slice(0, 300) }); }
    function reset() {
      t = 0; last = 0;
      try { state = setup(Object.assign({}, params), W, H); } catch (e) { fail(e); }
    }
    self.onmessage = function (ev) {
      var m = ev.data || {};
      if (m.type === 'start') {
        ctx = m.canvas.getContext('2d'); params = m.params || {}; W = m.width; H = m.height;
        self.W = W; self.H = H; // also as globals: models often use W/H inside update()
        reset(); post({ type: 'ready' }); loop();
      } else if (m.type === 'params') params = Object.assign({}, params, m.params);
      else if (m.type === 'play') playing = !!m.playing;
      else if (m.type === 'speed') speed = Math.max(0.1, Math.min(8, +m.speed || 1));
      else if (m.type === 'restart') reset();
    };
    function loop() {
      if (!running) return;
      var n = now(), dt = last ? Math.min(0.05, (n - last) / 1000) : 1 / 60;
      last = n;
      try {
        if (playing && state !== undefined) {
          var steps = Math.max(1, Math.ceil(speed)), h = Math.min(0.05, (dt * speed) / steps);
          for (var i = 0; i < steps; i++) { update(state, h, params, W, H); t += h; }
        }
        draw(ctx, state, params, W, H);
        var ro = null;
        sinceReadout += dt;
        if (readouts && sinceReadout >= 0.1) {
          sinceReadout = 0;
          var r = readouts(state, params, W, H) || {}, k = 0;
          ro = {};
          for (var key in r) {
            if (k++ >= 6) break;
            var v = +r[key];
            if (isFinite(v)) ro[String(key).slice(0, 40)] = v;
          }
        }
        post({ type: 'tick', t: t, readouts: ro });
      } catch (e) { return fail(e); }
      schedule(loop, 16);
    }
  };
})(self.postMessage.bind(self), self.setTimeout.bind(self), performance.now.bind(performance));
(function () {
  var blocked = ['fetch', 'XMLHttpRequest', 'WebSocket', 'EventSource', 'importScripts', 'indexedDB', 'caches',
    'BroadcastChannel', 'Worker', 'SharedWorker', 'WebTransport', 'RTCPeerConnection', 'Request', 'navigator', 'postMessage'];
  for (var i = 0; i < blocked.length; i++) {
    try { Object.defineProperty(self, blocked[i], { value: undefined, writable: false, configurable: false }); } catch (e) {}
  }
})();
`;

const WORKER_POSTLUDE = String.raw`
;(function () {
  try {
    if (typeof setup !== 'function' || typeof update !== 'function' || typeof draw !== 'function') throw new Error('the code must define setup, update and draw functions');
    __s2lStart(setup, update, draw, typeof readouts === 'function' ? readouts : null);
  } catch (e) { throw e; }
})();
`;

/** The frame document. Constant: the code arrives later by postMessage. */
export const SANDBOX_HTML = `<!doctype html><html><head><meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline' blob:; worker-src blob:; style-src 'unsafe-inline'">
<style>html,body{margin:0;height:100%;background:#0b0c11;overflow:hidden}canvas{width:100%;height:100%;display:block;object-fit:contain}</style>
</head><body><canvas id="c"></canvas><script>
(function () {
  var PRELUDE = ${JSON.stringify(WORKER_PRELUDE)};
  var POSTLUDE = ${JSON.stringify(WORKER_POSTLUDE)};
  var worker = null, last = 0, watchdog = null;
  function send(m) { parent.postMessage(Object.assign({ __s2l: true }, m), '*'); }
  function stop(reason) {
    if (worker) { worker.terminate(); worker = null; }
    clearInterval(watchdog);
    send({ type: 'error', message: String(reason).slice(0, 300) });
  }
  window.addEventListener('message', function (ev) {
    if (ev.source !== parent) return;
    var m = ev.data || {};
    if (m.type === 'init') return start(m);
    if (worker && (m.type === 'params' || m.type === 'play' || m.type === 'speed' || m.type === 'restart')) worker.postMessage(m);
  });
  function start(m) {
    if (worker) return;
    var canvas = document.getElementById('c');
    canvas.width = m.width; canvas.height = m.height;
    var off;
    try { off = canvas.transferControlToOffscreen(); }
    catch (e) { return send({ type: 'error', message: 'This browser cannot run sandboxed simulations (no OffscreenCanvas support).' }); }
    try { worker = new Worker(URL.createObjectURL(new Blob([PRELUDE + '\\n' + String(m.code) + '\\n' + POSTLUDE], { type: 'text/javascript' }))); }
    catch (e) { return send({ type: 'error', message: 'Could not start the sandbox: ' + e.message }); }
    worker.onmessage = function (ev) {
      var d = ev.data || {};
      last = performance.now();
      if (d.type === 'tick') { if (d.readouts) send({ type: 'readouts', t: +d.t || 0, values: d.readouts }); }
      else if (d.type === 'ready') send({ type: 'ready' });
      else if (d.type === 'error') stop('The simulation code failed: ' + d.message);
    };
    worker.onerror = function (ev) { ev.preventDefault(); stop('The simulation code has an error: ' + (ev.message || 'unknown error')); };
    last = performance.now();
    worker.postMessage({ type: 'start', canvas: off, params: m.params || {}, width: m.width, height: m.height }, [off]);
    watchdog = setInterval(function () {
      if (worker && performance.now() - last > ${WATCHDOG_MS}) stop('The simulation code stopped responding (probably an endless loop) and was shut down.');
    }, 500);
  }
  send({ type: 'loaded' });
})();
</script></body></html>`;

/** Accept only well-formed messages from our frame. */
export function parseSandboxMessage(data: unknown): SandboxMessage | null {
  if (!data || typeof data !== 'object' || !(data as { __s2l?: unknown }).__s2l) return null;
  const d = data as Record<string, unknown>;
  switch (d.type) {
    case 'loaded': return { type: 'loaded' };
    case 'ready': return { type: 'ready' };
    case 'error': return { type: 'error', message: String(d.message ?? 'Unknown error').slice(0, 300) };
    case 'readouts': {
      const values: Record<string, number> = {};
      if (d.values && typeof d.values === 'object') {
        for (const [k, v] of Object.entries(d.values as Record<string, unknown>).slice(0, 6)) {
          if (typeof v === 'number' && Number.isFinite(v)) values[String(k).slice(0, 40)] = v;
        }
      }
      const t = typeof d.t === 'number' && Number.isFinite(d.t) ? d.t : 0;
      return { type: 'readouts', t, values };
    }
  }
  return null;
}

/** Client-side shape check of what the API returned (the server checks too). */
export function validateCodeSimulation(x: unknown): CodeSimulation | null {
  if (!x || typeof x !== 'object') return null;
  const s = x as Record<string, unknown>;
  if (typeof s.title !== 'string' || typeof s.code !== 'string' || s.code.length < 20 || s.code.length > 20000) return null;
  const controls: CodeControl[] = Array.isArray(s.controls)
    ? (s.controls as Record<string, unknown>[]).slice(0, 12).flatMap((c) => {
      const ok = typeof c.key === 'string' && /^[A-Za-z_][A-Za-z0-9_]{0,23}$/.test(c.key) && [c.min, c.max, c.value].every((n) => typeof n === 'number' && Number.isFinite(n));
      return ok ? [{ key: c.key as string, label: typeof c.label === 'string' ? c.label.slice(0, 60) : undefined, unit: typeof c.unit === 'string' ? c.unit.slice(0, 20) : undefined, min: c.min as number, max: c.max as number, step: typeof c.step === 'number' ? c.step : undefined, value: c.value as number }] : [];
    })
    : [];
  return {
    title: s.title.slice(0, 80),
    description: typeof s.description === 'string' ? s.description.slice(0, 500) : '',
    explanation: typeof s.explanation === 'string' ? s.explanation.slice(0, 3000) : '',
    assumptions: Array.isArray(s.assumptions) ? s.assumptions.filter((a): a is string => typeof a === 'string').slice(0, 20).map((a) => a.slice(0, 300)) : [],
    controls,
    code: s.code,
  };
}
