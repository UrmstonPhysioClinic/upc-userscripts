// ==UserScript==
// @name         UPC Patients: Dictation (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.1.1
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/dictation.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/dictation.user.js
// @description  Patients > Dictation Test: hold the ` key and speak; a speech model running on this PC writes the words where the cursor is, and the page shows how long each step took. A trial for dictating into clinical notes.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Dictation (CH, 1 Dec 2026). Stage 1, this script: a test page to see whether a speech model running on the PC is
 * quick and accurate enough, and which size suits the PCs. Stage 2 (if so): the same in the clinical note, at the
 * cursor, while the note is a draft.
 *
 *  - Speech to text runs on this PC, in Firefox, with Transformers.js (4.3.2, from jsDelivr) and a model from Hugging
 *    Face (Moonshine or Whisper, English). Each model downloads once and is kept in Firefox's cache for Halaxy's site;
 *    after that it works offline. No audio or text leaves the PC; no API key. (CH, 1 Dec 2026: an on-PC model writing
 *    into the record is fine. Firefox's own on-device speech recognition isn't in the clinic's Firefox yet.)
 *  - The model runs in a worker, so Halaxy's page doesn't freeze while it writes.
 *  - Holding ` (the key left of 1) starts listening at once; letting go writes the words where the cursor was. A quick
 *    tap (under 0.3 s) types ` as usual. The microphone is the one the Appointment recorder uses on this PC.
 *  - Audio: MediaRecorder, then decoded at 16 kHz mono (what the models take) by an OfflineAudioContext. Firefox can't
 *    record through an AudioContext at 16 kHz from a 48 kHz microphone, so the audio is converted after.
 *  - Tests replace the engine with window.upcDictationEngine ({ load(model, progress), run(pcm) }).
 */
(function () {
  'use strict';
  if (window.__hxDictation) return;
  window.__hxDictation = true;

  const VERSION = '0.1.1';
  const ROUTE = 'upc-dictation';
  const MENU_CLS = 'upc-dict-menu';
  const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';
  const MODELS = [
    { id: 'onnx-community/moonshine-tiny-ONNX', name: 'Moonshine Tiny', size: 'about 30 MB' },
    { id: 'onnx-community/moonshine-base-ONNX', name: 'Moonshine Base', size: 'about 65 MB' },
    { id: 'Xenova/whisper-base.en', name: 'Whisper Base (English)', size: 'about 80 MB' },
    { id: 'Xenova/whisper-small.en', name: 'Whisper Small (English)', size: 'about 250 MB' },
  ];
  const TAP_MS = 300;
  const U = () => window.UPC;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
  const store = { get: (k, d) => U().storage('upc-dict:').get(k, d), set: (k, v) => U().storage('upc-dict:').set(k, v) };

  // ---------------------------------------------------------------- the engine (a worker running Transformers.js)
  const WORKER = `
let pipe = null, current = '';
self.onmessage = async (e) => {
  const m = e.data;
  try {
    const T = await import(m.lib);
    T.env.allowLocalModels = false;
    // Halaxy's pages allow scripts only from https addresses, and its rule covers this worker: the engine's own cached copy
    // is loaded from a blob: address, which is refused (CH, 2 Dec 2026: "no available backend found ... blob:"). Without
    // that cache it loads from jsDelivr (https). The models are still kept in Firefox's cache.
    T.env.useWasmCache = false;
    if (m.t === 'load') {
      if (current !== m.model || !pipe) {
        pipe = null;
        current = m.model;
        const t0 = performance.now();
        const gpu = !!(self.navigator && self.navigator.gpu);
        pipe = await T.pipeline('automatic-speech-recognition', m.model, {
          device: gpu ? 'webgpu' : 'wasm', dtype: gpu ? 'fp32' : 'q8',
          progress_callback: (p) => self.postMessage({ t: 'progress', status: p.status, file: p.file, loaded: p.loaded, total: p.total }),
        });
        self.postMessage({ t: 'loaded', ms: performance.now() - t0, device: gpu ? 'graphics card' : 'processor' });
      } else self.postMessage({ t: 'loaded', ms: 0, device: '' });
    }
    if (m.t === 'run') {
      const t0 = performance.now();
      const out = await pipe(m.pcm);
      self.postMessage({ t: 'text', text: String((out && out.text) || '').trim(), ms: performance.now() - t0 });
    }
  } catch (err) {
    self.postMessage({ t: 'error', error: String((err && err.message) || err) });
  }
};`;
  function workerEngine() {
    let w = null;
    let waiting = null;
    let onProgress = null;
    const ask = (msg, transfer) => new Promise((resolve, reject) => {
      if (!w) {
        w = new Worker(URL.createObjectURL(new Blob([WORKER], { type: 'text/javascript' })), { type: 'module' });
        w.onmessage = (e) => {
          const d = e.data || {};
          if (d.t === 'progress') { if (onProgress) onProgress(d); return; }
          const p = waiting;
          waiting = null;
          if (!p) return;
          if (d.t === 'error') p.reject(new Error(d.error)); else p.resolve(d);
        };
        w.onerror = (e) => { const p = waiting; waiting = null; if (p) p.reject(new Error(e.message || 'The speech model stopped.')); };
      }
      waiting = { resolve, reject };
      w.postMessage(Object.assign({ lib: LIB }, msg), transfer || []);
    });
    return {
      load: (model, progress) => { onProgress = progress; return ask({ t: 'load', model }); },
      run: (pcm) => ask({ t: 'run', pcm }, [pcm.buffer]),
    };
  }
  let engine = null;
  const getEngine = () => engine || (engine = window.upcDictationEngine || workerEngine());

  // ---------------------------------------------------------------- the microphone
  let stream = null;
  async function mic() {
    if (stream && stream.getAudioTracks().some((t) => t.readyState === 'live')) return stream;
    const saved = U().storage('upc-rec:').get('mic', null);   // the Appointment recorder's choice on this PC
    const audio = { echoCancellation: true, noiseSuppression: true, autoGainControl: true, channelCount: 1 };
    if (saved && saved.id) audio.deviceId = { exact: saved.id };
    try { stream = await navigator.mediaDevices.getUserMedia({ audio }); } catch (e) {
      if (!audio.deviceId) throw e;
      delete audio.deviceId;   // that microphone is gone: the default one
      stream = await navigator.mediaDevices.getUserMedia({ audio });
    }
    return stream;
  }
  function micName() {
    const t = stream && stream.getAudioTracks()[0];
    const saved = U().storage('upc-rec:').get('mic', null);
    return (t && t.label) || (saved && saved.label) || 'Default microphone';
  }
  // Speech as 16 kHz mono samples, the models' input.
  async function pcm16(blob) {
    const buf = await blob.arrayBuffer();
    const probe = await new (window.AudioContext || window.webkitAudioContext)().decodeAudioData(buf.slice(0));
    const ctx = new OfflineAudioContext(1, Math.max(1, Math.ceil(probe.duration * 16000)), 16000);
    const src = ctx.createBufferSource();
    src.buffer = probe;
    src.connect(ctx.destination);
    src.start();
    const out = await ctx.startRendering();
    return { pcm: out.getChannelData(0).slice(0), seconds: probe.duration };
  }

  // ---------------------------------------------------------------- the test page
  const page = { root: null, unmount: null };
  const state = { model: null, loading: false, loaded: '', status: '', error: '', listening: null, writing: false, results: [] };

  function modelInfo() { return MODELS.find((m) => m.id === (store.get('model', MODELS[0].id))) || MODELS[0]; }

  async function loadModel() {
    const m = modelInfo();
    if (state.loading || state.loaded === m.id) return;
    state.loading = true;
    state.error = '';
    state.status = 'Loading ' + m.name + '...';
    render();
    try {
      const r = await getEngine().load(m.id, (p) => {
        if (p.status === 'progress' && p.total) {
          state.status = 'Downloading ' + m.name + ': ' + Math.round(p.loaded / 1048576) + ' of ' + Math.round(p.total / 1048576) + ' MB';
          renderStatus();
        }
      });
      state.loaded = m.id;
      state.status = m.name + ' loaded in ' + secs(r.ms || 0) + (r.device ? ', running on this PC\'s ' + r.device : '') + '.';
    } catch (e) {
      state.loaded = '';
      state.status = '';
      state.error = 'The speech model didn\'t load: ' + (e.message || e) + '.';
    } finally {
      state.loading = false;
      render();
    }
  }

  // Listening starts on the key's press; a tap (under TAP_MS) types the key instead.
  async function startListening(box) {
    if (state.listening) return;
    const at = { start: box.selectionStart, end: box.selectionEnd };
    const l = { at, t0: performance.now(), chunks: [], rec: null, cancelled: false, box };
    state.listening = l;
    renderStatus();
    try {
      const s = await mic();
      if (l.cancelled) return;
      const rec = new MediaRecorder(s);
      l.rec = rec;
      rec.ondataavailable = (e) => { if (e.data && e.data.size) l.chunks.push(e.data); };
      rec.start();
      if (state.loaded !== modelInfo().id) loadModel();   // loads while the person speaks
    } catch (e) {
      state.listening = null;
      state.error = 'The microphone couldn\'t be used: ' + (e.message || e) + '.';
      render();
    }
  }
  function insertAt(box, at, text, asTyped) {
    const before = box.value.slice(0, at.start);
    const after = box.value.slice(at.end);
    const lead = !asTyped && before && !/\s$/.test(before) && text && !/^[\s.,;:!?]/.test(text) ? ' ' : '';
    box.value = before + lead + text + after;
    const pos = (before + lead + text).length;
    box.setSelectionRange(pos, pos);
  }
  async function stopListening(tap) {
    const l = state.listening;
    if (!l) return;
    state.listening = null;
    if (tap) {
      l.cancelled = true;
      if (l.rec && l.rec.state !== 'inactive') { l.rec.onstop = null; l.rec.stop(); }
      insertAt(l.box, l.at, '`', true);
      renderStatus();
      return;
    }
    if (!l.rec) { renderStatus(); return; }
    const stopped = new Promise((r) => { l.rec.onstop = r; });
    l.rec.stop();
    await stopped;
    state.writing = true;
    renderStatus();
    const spoke = performance.now() - l.t0;
    const m = modelInfo();
    try {
      const { pcm, seconds } = await pcm16(new Blob(l.chunks, { type: l.rec.mimeType || 'audio/ogg' }));
      if (state.loaded !== m.id) await loadModel();
      if (state.loaded !== m.id) throw new Error(state.error || 'the model isn\'t loaded');
      const t0 = performance.now();
      const r = await getEngine().run(pcm);
      const wrote = performance.now() - t0;
      insertAt(l.box, l.at, r.text);
      state.results.unshift({ model: m.name, spoke: seconds ? seconds * 1000 : spoke, wrote, text: r.text || '(nothing heard)' });
      state.error = '';
    } catch (e) {
      state.error = 'Nothing written: ' + (e.message || e) + '.';
    } finally {
      state.writing = false;
      render();
      l.box.focus();
    }
  }

  function statusHtml() {
    if (state.listening) return U().ui.page.pill('Listening', 'warn');
    if (state.writing) return U().ui.page.pill('Writing...', 'wait');
    return '';
  }
  // Built once; only its parts change after (the text box keeps its words and cursor while listening).
  function build() {
    const m = modelInfo();
    page.root.innerHTML = '<div class="upc-dict">' + U().ui.page.bar('Dictation Test', '', '<span class="text-muted">Runs on this PC; each model downloads once.</span>') +
      '<div data-upc-dict-error></div>' +
      '<div class="card"><div class="card-header"><h2>Model</h2></div><div class="card-body">' +
        '<div class="upc-dict-row"><select class="form-control upc-dict-model">' + MODELS.map((x) => '<option value="' + esc(x.id) + '"' + (x.id === m.id ? ' selected' : '') + '>' + esc(x.name + ', ' + x.size) + '</option>').join('') + '</select>' +
        '<button type="button" class="btn btn-outline-primary" data-a="load">Load Model</button>' +
        '<span class="text-muted" data-upc-dict-model-status></span></div></div></div>' +
      '<div class="card"><div class="card-header"><h2>Try It</h2></div><div class="card-body">' +
        '<div class="upc-dict-row"><span class="text-muted" data-upc-dict-mic></span><span data-upc-dict-live></span></div>' +
        '<textarea class="form-control" rows="7" data-upc-dict-box></textarea>' +
        '<div class="upc-dict-row"><button type="button" class="btn btn-primary" data-a="hold"><i class="icon icon-mic"></i> Hold to Dictate</button>' +
        '<button type="button" class="btn btn-outline-primary-light" data-a="clear">Clear</button></div></div></div>' +
      '<div data-upc-dict-results></div></div>';
  }
  function render() {
    if (!page.root) return;
    const q = (s) => page.root.querySelector(s);
    const m = modelInfo();
    q('[data-upc-dict-error]').innerHTML = state.error ? '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>' : '';
    q('[data-a="load"]').disabled = state.loading || state.loaded === m.id;
    q('[data-upc-dict-mic]').textContent = 'Hold the ` key to dictate. Microphone: ' + micName();
    const rows = state.results.map((r) => '<tr><td>' + esc(r.model) + '</td><td>' + esc(secs(r.spoke)) + '</td><td>' + esc(secs(r.wrote)) + '</td><td>' + esc(r.text) + '</td></tr>').join('');
    q('[data-upc-dict-results]').innerHTML = U().ui.page.card('Results', state.results.length, '', '<table class="table table-striped table-bordered w-100 m-0"><thead><tr><th>Model</th><th>Spoke</th><th>Written In</th><th>Text</th></tr></thead><tbody>' + rows + '</tbody></table>');
    renderStatus();
  }
  function renderStatus() {
    if (!page.root) return;
    const s = page.root.querySelector('[data-upc-dict-live]');
    if (s) s.innerHTML = statusHtml();
    const m = page.root.querySelector('[data-upc-dict-model-status]');
    if (m) m.textContent = state.status;
  }

  function onKeyDown(e) {
    const box = e.target.closest && e.target.closest('textarea[data-upc-dict-box]');
    if (!box || e.key !== '`' || e.ctrlKey || e.altKey || e.metaKey) return;
    e.preventDefault();
    if (e.repeat || state.listening) return;
    startListening(box);
  }
  function onKeyUp(e) {
    if (e.key !== '`' || !state.listening) return;
    e.preventDefault();
    stopListening(performance.now() - state.listening.t0 < TAP_MS);
  }
  function onPointer(e) {
    const b = e.target.closest && e.target.closest('[data-a="hold"]');
    if (!b) return;
    const box = page.root.querySelector('textarea[data-upc-dict-box]');
    if (e.type === 'pointerdown') { e.preventDefault(); if (box.selectionStart == null) box.setSelectionRange(box.value.length, box.value.length); startListening(box); }
    else if (state.listening) stopListening(false);
  }
  function onClick(e) {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    if (a.dataset.a === 'load') loadModel();
    if (a.dataset.a === 'clear') { page.root.querySelector('textarea[data-upc-dict-box]').value = ''; state.results = []; state.error = ''; render(); }
  }
  function onChange(e) {
    const sel = e.target.closest('select.upc-dict-model');
    if (!sel) return;
    store.set('model', sel.value);
    state.status = state.loaded === sel.value ? state.status : '';
    render();
  }

  const CSS = '.upc-dict .card{margin-bottom:16px}.upc-dict .upc-dict-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0}' +
    '.upc-dict select.upc-dict-model{width:auto;min-width:280px}.upc-dict textarea{font-size:15px}';

  function mountPage() {
    if (page.unmount) return;
    U().ui.nativeStyles();
    if (!document.getElementById('upc-dictation-css')) {
      const st = document.createElement('style');
      st.id = 'upc-dictation-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    page.root = document.createElement('div');
    page.root.className = 'upc-native';
    page.root.addEventListener('click', onClick);
    page.root.addEventListener('change', onChange);
    page.root.addEventListener('keydown', onKeyDown);
    page.root.addEventListener('keyup', onKeyUp);
    page.root.addEventListener('pointerdown', onPointer);
    window.addEventListener('pointerup', onPointer);
    page.unmount = U().ui.mountPage('Dictation Test', page.root, MENU_CLS);
    build();
    render();
  }
  function unmountPage() {
    if (!page.unmount) return;
    page.unmount();
    page.unmount = null;
    page.root = null;
    window.removeEventListener('pointerup', onPointer);
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }
  const route = () => (location.hash === '#' + ROUTE ? mountPage() : unmountPage());

  function start() {
    if (!U()) { console.error('[UPC dictation] needs the core library'); return; }
    U().ui.ensureMenuItem('Dictation Test', (section) => {
      const list = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^patient list$/i.test(U().clean(a.textContent)));
      return (list ? list.getAttribute('href').split('#')[0] : U().base() + '/patient/') + '#' + ROUTE;
    }, MENU_CLS, /^patients?$/i);
    window.addEventListener('hashchange', route);
    route();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.upcDictation = { version: VERSION, models: MODELS, state, pcm16 };
})();
