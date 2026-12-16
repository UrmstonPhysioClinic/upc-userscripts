// ==UserScript==
// @name         UPC Patients: Dictation (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.2.5
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/dictation.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/dictation.user.js
// @description  Hold the ` key in a clinical note and speak: a speech model running on this PC writes the words where you held it, while you carry on typing. Patients > Dictation Test compares the models, with test phrases.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Dictation (CH, 1 Dec 2026). In clinical notes (0.2.0, CH, 2 Dec 2026) and on Patients > Dictation Test.
 *
 *  - Speech to text runs on this PC, in Firefox, with Transformers.js (4.3.2, from jsDelivr) and a model from Hugging
 *    Face (Moonshine or Whisper, English). Each model downloads once and is kept in Firefox's cache for Halaxy's site;
 *    after that it works offline. No audio or text leaves the PC; no API key. (CH, 1 Dec 2026: an on-PC model writing
 *    into the record is fine.) The model runs in a worker, so Halaxy's page doesn't freeze while it writes.
 *  - Models (CH's trial, 2 Dec 2026, on a clinic PC's processor): Whisper Base got the anatomy right or nearly so, in
 *    about 5 s whatever the length (Whisper always works on 30 s of sound); Moonshine is under a second but less
 *    accurate. Whisper Small was no better and three times slower. Whisper Base is the default; the Test page's choice
 *    is used in notes on that PC.
 *  - In a note: hold ` (the key left of 1) where the words should go, speak, let go. A mark shows where they'll land
 *    (a small badge over the note: a microphone while listening, an hourglass while writing); you can keep typing, and the words go where the mark
 *    is. Holding ` again before the last one is written queues the next. A quick tap (under 0.3 s) types `. Only the
 *    note's own editor, while it can be edited; not emails, letters or pop-ups. The words go in as one step for Undo.
 *  - Audio: the microphone the Appointment recorder uses on this PC, through an AudioContext, kept for 0.3 s before the
 *    key goes down (the start of the first word was being lost) and 0.25 s after it comes up (people let go on the last
 *    word), then converted to 16 kHz mono, what the models take. The microphone stays open for 2 minutes after the
 *    last use, so the 0.3 s before is there; the first time after that, listening starts when the microphone is on (the
 *    mark turns from faint to full).
 *  - Clinic words (fixTerms): the models' near misses of anatomy and physio terms ("iliac Christ", "supraspinator",
 *    "extensor digitorum longer") are put right against a list of terms, by spelling distance (at most a quarter of
 *    the letters, and one letter in short words), never a plural for a singular. UK spellings. Short snippets lose a
 *    full stop at the end, and a snippet in the middle of a sentence starts in lower case.
 *  - Clinic vocabulary (0.2.1): Whisper is given a list of likely words first (see PROMPT). Play on each test result
 *    plays exactly what the model was given (CH tested with the consultation rooms' microphones, 2 Dec 2026).
 *  - The model loads when a note's editor is first clicked into on a PC that has dictated before, otherwise at the
 *    first press; it is let go after 30 minutes without use.
 *  - Tests replace the engine with window.upcDictationEngine ({ load(model, progress), run(pcm) }).
 */
(function () {
  'use strict';
  if (window.__hxDictation) return;
  window.__hxDictation = true;

  const VERSION = '0.2.5';
  const ROUTE = 'upc-dictation';
  const MENU_CLS = 'upc-dict-menu';
  const LIB = 'https://cdn.jsdelivr.net/npm/@huggingface/transformers@4.3.2/dist/transformers.min.js';
  const MODELS = [
    { id: 'onnx-community/moonshine-tiny-ONNX', name: 'Moonshine Tiny', size: 'about 30 MB' },
    { id: 'onnx-community/moonshine-base-ONNX', name: 'Moonshine Base', size: 'about 65 MB' },
    { id: 'Xenova/whisper-base.en', name: 'Whisper Base (English)', size: 'about 80 MB' },
    { id: 'Xenova/whisper-small.en', name: 'Whisper Small (English)', size: 'about 250 MB' },
  ];
  const DEFAULT_MODEL = 'Xenova/whisper-base.en';
  const TAP_MS = 300, PRE_S = 0.3, TAIL_MS = 250, MIC_KEEP_MS = 120000, IDLE_MS = 30 * 60000;
  const U = () => window.UPC;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const store = { get: (k, d) => U().storage('upc-dict:').get(k, d), set: (k, v) => U().storage('upc-dict:').set(k, v) };

  // ---------------------------------------------------------------- clinic words
  const TERMS = ['supraspinatus', 'infraspinatus', 'subscapularis', 'teres minor', 'teres major', 'rotator cuff', 'deltoid',
    'trapezius', 'upper trapezius', 'levator scapulae', 'rhomboids', 'rhomboid', 'serratus anterior', 'latissimus dorsi',
    'pectoralis major', 'pectoralis minor', 'biceps brachii', 'long head of biceps', 'triceps', 'brachioradialis',
    'extensor carpi radialis', 'common extensor origin', 'common flexor origin', 'flexor carpi ulnaris', 'carpal tunnel',
    'sternocleidomastoid', 'scalenes', 'suboccipitals', 'erector spinae', 'multifidus', 'quadratus lumborum',
    'iliopsoas', 'iliacus', 'gluteus maximus', 'gluteus medius', 'gluteus minimus', 'gluteal', 'piriformis',
    'tensor fasciae latae', 'iliotibial band', 'hamstrings', 'hamstring', 'biceps femoris', 'semitendinosus',
    'semimembranosus', 'quadriceps', 'rectus femoris', 'vastus medialis', 'vastus lateralis', 'adductor longus',
    'adductor magnus', 'adductors', 'sartorius', 'gracilis', 'popliteus', 'gastrocnemius', 'soleus', 'Achilles tendon',
    'Achilles tendinopathy', 'tibialis anterior', 'tibialis posterior', 'peroneus longus', 'peroneus brevis', 'peroneals',
    'fibularis longus', 'extensor digitorum longus', 'extensor hallucis longus', 'flexor hallucis longus', 'plantar fascia',
    'plantar fasciitis', 'iliac crest', 'anterior superior iliac spine', 'posterior superior iliac spine',
    'greater trochanter', 'trochanteric', 'ischial tuberosity', 'sacroiliac joint', 'sacroiliac', 'acromioclavicular joint',
    'acromioclavicular', 'glenohumeral joint', 'glenohumeral', 'subacromial', 'subacromial bursa', 'coracoid', 'acromion',
    'olecranon', 'lateral epicondyle', 'medial epicondyle', 'epicondylalgia', 'patellofemoral', 'patellar tendon',
    'patellar tendinopathy', 'tendinopathy', 'tendinitis', 'tendonitis', 'tenosynovitis', 'bursitis',
    'anterior cruciate ligament', 'posterior cruciate ligament', 'medial collateral ligament', 'lateral collateral ligament',
    'meniscus', 'meniscal', 'anterior talofibular ligament', 'calcaneofibular ligament', 'metatarsal', 'metatarsals',
    'metatarsophalangeal', 'interphalangeal', 'thoracolumbar', 'cervicothoracic', 'lumbosacral', 'spondylolisthesis',
    'spondylosis', 'radiculopathy', 'radicular', 'paraesthesia', 'dermatome', 'myotome', 'proprioception',
    'proprioceptive', 'kinesiophobia', 'hypermobility', 'osteoarthritis', 'fibromyalgia', 'sciatica', 'cauda equina',
    'straight leg raise', 'slump test', 'neurodynamic', 'Hawkins-Kennedy', 'empty can', 'McMurray\'s', 'Lachman\'s',
    'Trendelenburg', 'isometric', 'isometrics', 'isotonic', 'eccentric', 'concentric', 'plyometric', 'plyometrics',
    'mobilisation', 'mobilisations', 'manipulation', 'dry needling', 'acupuncture', 'myofascial', 'trigger point',
    'thoracic', 'lumbar', 'cervical', 'scapula', 'scapular', 'clavicle', 'humerus', 'femur', 'tibia', 'fibula',
    'calcaneus', 'talus', 'navicular', 'cuboid', 'patella', 'sacrum', 'coccyx', 'pelvis', 'symphysis pubis',
    'abdominals', 'transversus abdominis', 'diaphragm', 'oedema', 'effusion', 'crepitus', 'orthopaedic', 'physiotherapy',
    // real words near a term above, so they are never 'put right' into it
    'trapezium', 'trapezoid', 'scaphoid', 'pelvic', 'fibular', 'tibial', 'femoral', 'humeral', 'clavicular', 'sacral',
    // opposites a letter or two apart: each is a term, so neither is ever turned into the other
    'abductor', 'abductors', 'adductor', 'abduction', 'adduction', 'flexors', 'extensors', 'flexion', 'extension',
    'supinator', 'pronator', 'supination', 'pronation', 'inversion', 'eversion', 'dorsiflexion', 'plantarflexion',
    'internal rotation', 'external rotation', 'anterior', 'posterior', 'superior', 'inferior', 'proximal', 'distal',
    'ipsilateral', 'contralateral', 'unilateral', 'bilateral', 'hyperextension', 'hyperflexion', 'subluxation',
    'dislocation', 'hypertonic', 'hypotonic', 'hypermobile', 'hypomobile', 'hypertrophy', 'hypotrophy', 'atrophy'];
  const SPELL = { lumber: 'lumbar', program: 'programme', programs: 'programmes', paresthesia: 'paraesthesia', paresthesias: 'paraesthesia',
    paraesthesias: 'paraesthesia', mobilization: 'mobilisation', mobilizations: 'mobilisations', mobilize: 'mobilise',
    mobilized: 'mobilised', mobilizing: 'mobilising', edema: 'oedema', orthopedic: 'orthopaedic', orthopedics: 'orthopaedics',
    stabilization: 'stabilisation', stabilize: 'stabilise', minimize: 'minimise', recognize: 'recognise', localized: 'localised',
    generalized: 'generalised', centralized: 'centralised', centralization: 'centralisation', anesthetic: 'anaesthetic' };
  const keyOf = (s) => String(s).toLowerCase().replace(/[^a-z]/g, '');
  const VOCAB = TERMS.map((t) => ({ t, k: keyOf(t), n: t.split(' ').length }));
  const PROPER = new Set(TERMS.filter((t) => /^[A-Z]/.test(t)).map((t) => t.split(' ')[0].toLowerCase()));
  function lev(a, b) {
    if (a === b) return 0;
    let prev = Array.from({ length: b.length + 1 }, (x, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return prev[b.length];
  }
  function fixTerms(text) {
    const toks = String(text || '').split(/\s+/).filter(Boolean).map((w) => {
      const m = w.match(/^([("'‘“]*)(.*?)([.,;:!?)"'’”]*)$/);
      return { lead: m[1], core: m[2], trail: m[3] };
    });
    toks.forEach((t) => { const s = SPELL[t.core.toLowerCase()]; if (s) t.core = /^[A-Z]/.test(t.core) ? s[0].toUpperCase() + s.slice(1) : s; });
    const out = [];
    for (let i = 0; i < toks.length;) {
      let best = null;
      for (let w = Math.min(3, toks.length - i); w >= 1 && !(best && best.d === 0); w--) {
        const win = toks.slice(i, i + w);
        if (win.slice(0, -1).some((t) => t.trail) || win.slice(1).some((t) => t.lead)) continue;   // a term doesn't cross punctuation
        if (win.some((t) => /\d/.test(t.core))) continue;   // "L5", "3x10": never part of a term
        const key = keyOf(win.map((t) => t.core).join(' '));
        if (key.length < 7) continue;
        for (const v of VOCAB) {
          if (Math.abs(v.n - w) > 1 || Math.abs(v.k.length - key.length) > 3) continue;
          // never a word's other form ("fibular" for "fibula", a plural for a singular)
          if (key !== v.k && (v.k.startsWith(key) || key.startsWith(v.k)) && Math.abs(v.k.length - key.length) <= 2) continue;
          const d = lev(key, v.k);
          // a term heard as more or fewer words ("supra spinatus") only when it is otherwise right
          if (v.n !== w && (d > 1 || win.some((t) => keyOf(t.core).length < 3))) continue;
          const ok = d === 0 || (d <= 4 && d / v.k.length <= 0.25 && (v.k.length >= 10 || d <= 1));
          if (!ok) continue;
          const r = d / v.k.length;
          if (!best || r < best.r || (d === best.d && w > best.w)) best = { v, w, d, r, tie: false };
          else if (r === best.r && w === best.w && v.t !== best.v.t) best.tie = true;   // as near to two terms: left as heard
          if (best && best.d === 0) break;
        }
      }
      if (best && best.tie && best.d > 0) best = null;
      const orig = best && toks.slice(i, i + best.w).map((t) => t.core).join(' ');
      // exact but written differently: "supra spinatus", "Mcmurrays", "hawkins kennedy"
      const differs = best && (orig.toLowerCase() !== best.v.t.toLowerCase() || (/[A-Z]/.test(best.v.t) && orig !== best.v.t));
      if (best && (best.d > 0 || differs)) {
        const first = toks[i], last = toks[i + best.w - 1];
        let t = best.v.t;
        if (/^[A-Z]/.test(first.core) && /^[a-z]/.test(t)) t = t[0].toUpperCase() + t.slice(1);
        out.push(first.lead + t + last.trail);
        i += best.w;
      } else if (best) {
        toks.slice(i, i + best.w).forEach((t) => out.push(t.lead + t.core + t.trail));
        i += best.w;
      } else {
        out.push(toks[i].lead + toks[i].core + toks[i].trail);
        i += 1;
      }
    }
    return out.join(' ');
  }
  // The words as they go in: clinic words put right, no "[BLANK_AUDIO]"-type labels, a short snippet without a full
  // stop, lower case in the middle of a sentence, and a space before and after where the words around need one.
  // before/after: the text either side on the same line ('' at the line's start or end).
  function tidy(raw, before, after) {
    let t = fixTerms(String(raw || '').replace(/\[[^\]]*\]|\((?:music|silence|blank[^)]*|inaudible)\)/gi, ' ').replace(/\s+/g, ' ').trim());
    if (!t || !/[A-Za-z0-9]/.test(t)) return '';
    if (t.split(' ').length < 4) t = t.replace(/\.$/, '');
    const prev = (before || '').replace(/[\s ]+$/, '');
    if (prev && !/[.!?:]$/.test(prev) && /^[A-Z][a-z]/.test(t) && !PROPER.has(t.split(/[\s,.]/)[0].toLowerCase())) t = t[0].toLowerCase() + t.slice(1);
    const lead = before && !/[\s ]$/.test(before) && !/^[.,;:!?)]/.test(t) ? ' ' : '';
    const trail = after && /^[A-Za-z0-9(]/.test(after) ? ' ' : '';
    return lead + t + trail;
  }

  // Whisper is given the words it is likely to hear before it writes (its "prompt"), which steers it to those spellings
  // (CH's test with the consultation rooms' microphones, 2 Dec 2026: anatomy was mostly wrong without it). Moonshine has
  // no such thing. A prompt can make Whisper write a listed word that wasn't said, so a result that repeats the list is
  // thrown away and the plain run used; the test page shows which each result used. Off with "Clinic vocabulary".
  const PROMPT = 'Physiotherapy notes. Supraspinatus, infraspinatus, subscapularis, teres minor, rotator cuff, deltoid, ' +
    'upper trapezius, levator scapulae, rhomboids, latissimus dorsi, pectoralis minor, long head of biceps, ' +
    'common extensor origin, lateral epicondyle, sternocleidomastoid, erector spinae, multifidus, quadratus lumborum, ' +
    'iliopsoas, gluteus medius, gluteus maximus, piriformis, tensor fasciae latae, iliotibial band, hamstrings, ' +
    'quadriceps, vastus medialis, adductors, abductors, gastrocnemius, soleus, Achilles, tibialis posterior, ' +
    'extensor digitorum longus, plantar fasciitis, iliac crest, greater trochanter, sacroiliac joint, ' +
    'acromioclavicular joint, glenohumeral, subacromial, patellofemoral, patellar tendinopathy, tendinopathy, ' +
    'anterior cruciate ligament, meniscus, anterior talofibular ligament, thoracic, lumbar, cervical, paraesthesia, ' +
    'dermatome, radiculopathy, sciatica, Hawkins-Kennedy, empty can, slump test, straight leg raise, flexion, ' +
    'extension, abduction, dorsiflexion, isometric, eccentric, mobilisation, exercise programme.';
  const usePrompt = () => store.get('vocab', true) && /whisper/i.test(modelInfo().id);

  // ---------------------------------------------------------------- the engine (a worker running Transformers.js)
  const WORKER = `
let pipe = null, current = '';
// Whisper with words before it: <|startofprev|> the words <|startoftranscript|> <|notimestamps|>, then decode only what
// comes after. Transformers.js has no prompt option for Whisper, but generate takes the starting tokens.
async function prompted(pcm, prompt) {
  const tk = pipe.tokenizer;
  const one = (s) => { const ids = tk.encode(s, { add_special_tokens: false }); return ids.length === 1 ? Number(ids[0]) : null; };
  const prev = one('<|startofprev|>'), sot = one('<|startoftranscript|>'), nots = one('<|notimestamps|>');
  if (prev == null || sot == null || nots == null) return { text: null, why: 'no prompt tokens' };
  const words = tk.encode(' ' + prompt, { add_special_tokens: false }).map(Number).slice(-200);
  const ids = [prev].concat(words, [sot, nots]);
  const feats = await pipe.processor(pcm);
  const out = await pipe.model.generate({ inputs: feats.input_features, decoder_input_ids: ids, max_new_tokens: 128 });
  const seq = (out.sequences || out).tolist()[0].map(Number);
  const at = seq.lastIndexOf(sot);
  const text = String(tk.decode(seq.slice(at + 1), { skip_special_tokens: true })).trim();
  // the list written back (a run of its words in order) instead of what was said
  const low = prompt.toLowerCase();
  const parts = text.toLowerCase().split(/[,.]\s*/).filter((x) => x.length > 3);
  let run = 0, most = 0;
  parts.forEach((x) => { run = low.includes(x) ? run + 1 : 0; most = Math.max(most, run); });
  if (most >= 3) return { text: null, why: 'wrote the word list' };
  return { text };
}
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
      let r = null;
      if (m.prompt && /whisper/i.test(current)) {
        try { r = await prompted(m.pcm, m.prompt); } catch (err) { r = { text: null, why: String((err && err.message) || err) }; }
      }
      let text = r && r.text;
      if (text == null) { const out = await pipe(m.pcm); text = String((out && out.text) || '').trim(); }
      self.postMessage({ t: 'text', text, ms: performance.now() - t0, vocab: !!(r && r.text != null), why: (r && r.why) || '' });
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
      run: (pcm, opts) => ask({ t: 'run', pcm, prompt: (opts && opts.prompt) || '' }, [pcm.buffer]),
      stop: () => { if (w) w.terminate(); w = null; },
    };
  }
  let engine = null;
  const getEngine = () => engine || (engine = window.upcDictationEngine || workerEngine());
  const model = { loaded: '', loading: null, loadingId: '', lastUse: 0, idle: null };
  const modelInfo = () => MODELS.find((m) => m.id === store.get('model', DEFAULT_MODEL)) || MODELS.find((m) => m.id === DEFAULT_MODEL);
  // One load at a time; the model chosen on this PC.
  function ensureModel(progress) {
    const m = modelInfo();
    if (model.loaded === m.id) return Promise.resolve({ ms: 0, device: '' });
    if (model.loading && model.loadingId === m.id) return model.loading;
    model.loadingId = m.id;
    model.loading = getEngine().load(m.id, progress).then((r) => { model.loaded = m.id; return r; }).finally(() => { model.loading = null; });
    return model.loading;
  }
  // The engine writes one snippet at a time; later ones wait their turn.
  let queue = Promise.resolve();
  function transcribe(pcm) {
    const job = queue.then(async () => {
      await ensureModel();
      const t0 = performance.now();
      const r = await getEngine().run(pcm, { prompt: usePrompt() ? PROMPT : '' });
      model.lastUse = Date.now();
      idleLater();
      return { text: r.text || '', ms: performance.now() - t0, vocab: !!r.vocab, why: r.why || '' };
    });
    queue = job.catch(() => {});
    return job;
  }
  function idleLater() {
    clearTimeout(model.idle);
    model.idle = setTimeout(() => {
      const e = getEngine();
      if (e.stop && page.unmount == null) { e.stop(); model.loaded = ''; }
    }, IDLE_MS);
  }

  // ---------------------------------------------------------------- the microphone
  let stream = null;
  let cap = null;
  let micTimer = null;
  async function mic() {
    if (stream && stream.getAudioTracks().some((t) => t.readyState === 'live')) return stream;
    const saved = U().storage('upc-rec:').get('mic', null);   // the Appointment recorder's choice on this PC
    // Firefox's call-style cleaning (echo cancelling, noise reduction, level evening): on unless "Sound cleaning" is
    // unticked on this PC (0.2.2, CH, 2 Dec 2026: the room microphone sounds distant; to compare). Dictation only:
    // the Appointment recorder opens its own.
    const clean = store.get('clean', true);
    const audio = { echoCancellation: clean, noiseSuppression: clean, autoGainControl: clean, channelCount: 1 };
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
  // The microphone's sound, kept PRE_S seconds back while open, and handed to whoever is listening.
  async function capture() {
    clearTimeout(micTimer);
    if (cap && stream && stream.getAudioTracks().some((t) => t.readyState === 'live')) return cap;
    const s = await mic();
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
    const src = ctx.createMediaStreamSource(s);
    const proc = ctx.createScriptProcessor(2048, 1, 1);
    const c = { ctx, src, proc, rate: ctx.sampleRate, pre: [], preLen: 0, sinks: [] };
    proc.onaudioprocess = (e) => {
      const d = new Float32Array(e.inputBuffer.getChannelData(0));
      c.sinks.forEach((k) => { k.chunks.push(d); if (!k.live) { k.live = true; if (k.onLive) k.onLive(); } });
      c.pre.push(d);
      c.preLen += d.length;
      while (c.pre.length > 1 && c.preLen - c.pre[0].length >= PRE_S * c.rate) c.preLen -= c.pre.shift().length;
    };
    src.connect(proc);
    proc.connect(ctx.destination);   // silent: a ScriptProcessor only runs when connected
    cap = c;
    return c;
  }
  function closeMic() {
    clearTimeout(micTimer);
    if (cap) { try { cap.proc.disconnect(); cap.src.disconnect(); cap.ctx.close(); } catch (e) { /* already closed */ } cap = null; }
    if (stream) { stream.getTracks().forEach((t) => t.stop()); stream = null; }
  }
  const closeMicLater = () => { clearTimeout(micTimer); micTimer = setTimeout(() => { if (!cap || !cap.sinks.length) closeMic(); }, MIC_KEEP_MS); };
  async function listen(onLive) {
    const c = await capture();
    const k = { chunks: c.pre.slice(), live: false, onLive, c };
    c.sinks.push(k);
    if (c.pre.length) { k.live = true; if (onLive) onLive(); }
    return k;
  }
  const drop = (k) => { if (k && k.c) k.c.sinks = k.c.sinks.filter((x) => x !== k); closeMicLater(); };
  // Stops listening (after the tail) and gives 16 kHz mono samples.
  async function finish(k) {
    await sleep(TAIL_MS);
    drop(k);
    const n = k.chunks.reduce((a, d) => a + d.length, 0);
    if (!n) return { pcm: new Float32Array(0), seconds: 0 };
    // Nothing at all (a working microphone always sends a little noise): the microphone is closed, so the next press
    // opens it afresh (CH, 3 Dec 2026: the USB microphone sometimes sends nothing until reopened).
    if (k.chunks.every((d) => d.every((v) => Math.abs(v) < 1e-7))) { closeMic(); throw new Error('no sound from the microphone. Hold the key again; if it keeps happening, unplug the microphone and plug it back in'); }
    const rate = k.c.rate;
    const buf = new AudioBuffer({ length: n, numberOfChannels: 1, sampleRate: rate });
    const ch = buf.getChannelData(0);
    let at = 0;
    k.chunks.forEach((d) => { ch.set(d, at); at += d.length; });
    const off = new OfflineAudioContext(1, Math.max(1, Math.ceil(n * 16000 / rate)), 16000);
    const src = off.createBufferSource();
    src.buffer = buf;
    src.connect(off.destination);
    src.start();
    const out = await off.startRendering();
    return { pcm: out.getChannelData(0).slice(0), seconds: n / rate };
  }

  // ---------------------------------------------------------------- in clinical notes
  const notePage = () => /\/patient\/\d+\/clinical\/(category\/note\/id\/\d+|\d+\/?$)/.test(location.pathname);
  const noteEds = new WeakSet();
  const MARKS = { start: 'upc-dict-start', listen: 'upc-dict-listen', wait: 'upc-dict-wait' };
  let seq = 0;
  let noteListen = null;
  // The marks are drawn over the note, not in it (an element in the editor next to the cursor upset typing there):
  // a small badge at the mark's place, moved whenever the editor redraws, scrolls or resizes.
  const badges = new Map();   // id -> { ed, el }
  function placeBadges() {
    badges.forEach((b, id) => {
      const m = (() => { try { return markOf(b.ed, id); } catch (e) { return null; } })();
      if (!m) { b.el.remove(); badges.delete(id); return; }
      const g = m.name.split(':')[0];
      b.el.className = 'upc-dict-mark ' + g;
      b.el.innerHTML = g === MARKS.wait ? '<i class="icon icon-hourglass"></i>' : '<i class="icon icon-mic"></i>';
      try {
        const view = b.ed.editing.view;
        const vpos = b.ed.editing.mapper.toViewPosition(m.getEnd());
        const dr = view.domConverter.viewRangeToDom(view.createRange(vpos));
        let r = dr.getBoundingClientRect();
        if (!r.height) {   // an empty line: its block's top left
          const el = dr.startContainer.nodeType === 1 ? dr.startContainer : dr.startContainer.parentElement;
          const br = el.getBoundingClientRect();
          r = { left: br.left, top: br.top, height: parseFloat(getComputedStyle(el).lineHeight) || 20 };
        }
        b.el.style.left = Math.round(r.left + 2) + 'px';
        b.el.style.top = Math.round(r.top + (r.height - 20) / 2) + 'px';
        b.el.style.display = '';
      } catch (e) { b.el.style.display = 'none'; }
    });
  }
  let placing = 0;
  const placeSoon = () => { if (!placing) placing = requestAnimationFrame(() => { placing = 0; placeBadges(); }); };
  function addBadge(ed, id) {
    const el = document.createElement('div');
    el.className = 'upc-dict-mark';
    document.body.appendChild(el);
    badges.set(id, { ed, el });
    placeBadges();
  }
  function setUpNote(ed) {
    ed.editing.view.on('render', placeSoon);
    ed.model.markers.on('update', placeSoon);
    ed.editing.view.document.on('focus', () => {
      if (store.get('used', false) && !model.loaded && !model.loading) setTimeout(() => ensureModel().catch(() => {}), 1500);
    });
  }
  function findNoteEditors() {
    if (!notePage()) return;
    document.querySelectorAll('.ck-editor__editable').forEach((el) => {
      const ed = el.ckeditorInstance;
      if (!ed || noteEds.has(ed) || el.closest('.modal, .modal-dialog, .upc-dialog')) return;
      noteEds.add(ed);
      try { setUpNote(ed); } catch (e) { console.warn('[UPC dictation] note editor', e); }
    });
  }
  function noteEditorOf(target) {
    const el = target && target.closest && target.closest('.ck-editor__editable');
    const ed = el && el.ckeditorInstance;
    return ed && noteEds.has(ed) && !ed.isReadOnly ? ed : null;
  }
  const markOf = (ed, id) => ['start', 'listen', 'wait'].map((g) => ed.model.markers.get(MARKS[g] + ':' + id)).find(Boolean);
  function moveMark(ed, id, to) {
    ed.model.change((w) => {
      const m = markOf(ed, id);
      if (!m || m.name === MARKS[to] + ':' + id) return;
      const r = m.getRange();
      w.removeMarker(m);
      w.addMarker(MARKS[to] + ':' + id, { range: r, usingOperation: false, affectsData: false });
    });
  }
  function removeMark(ed, id) { try { ed.model.change((w) => { const m = markOf(ed, id); if (m) w.removeMarker(m); }); } catch (e) { /* editor gone */ } placeSoon(); }
  // The line's text either side of a place in the note ('' at the line's start or end).
  function around(pos) {
    const block = pos.parent;
    let before = '', after = '';
    for (const c of block.getChildren()) {
      if (c.is('element', 'softBreak')) { if (c.startOffset < pos.offset) before = ''; else if (c.startOffset >= pos.offset) break; continue; }
      const t = c.is('$text') ? c.data : '￼';
      if (c.endOffset <= pos.offset) before += t;
      else if (c.startOffset >= pos.offset) after += t;
      else { before += t.slice(0, pos.offset - c.startOffset); after += t.slice(pos.offset - c.startOffset); }
    }
    return { before, after };
  }
  function startNote(ed) {
    const id = 'n' + (++seq);
    // The words go at the mark's end. A collapsed mark would move along as you type at it, so the mark starts a step
    // before (the character before, or just before the line's block) and ends at the cursor: its end stays put while
    // typing goes after it, so the words land where the key was held.
    ed.model.change((w) => {
      const pos = ed.model.document.selection.getLastPosition();
      const from = pos.offset > 0 ? pos.getShiftedBy(-1) : w.createPositionBefore(pos.parent);
      w.addMarker(MARKS.start + ':' + id, { range: w.createRange(from, pos), usingOperation: false, affectsData: false });
    });
    addBadge(ed, id);
    const l = { ed, id, t0: performance.now(), k: null, cancelled: false };
    noteListen = l;
    store.set('used', true);
    l.ready = listen(() => { if (!l.cancelled) moveMark(ed, id, 'listen'); }).then((k) => { l.k = k; if (l.cancelled) drop(k); return k; });
    l.ready.catch((e) => {
      if (noteListen === l) noteListen = null;
      removeMark(ed, id);
      U().ui.toast('The microphone couldn\'t be used: ' + (e.message || e) + '.', { kind: 'danger' });
    });
    ensureModel().catch(() => {});   // loads while the person speaks
  }
  function stopNote(tap) {
    const l = noteListen;
    noteListen = null;
    if (!l) return;
    const { ed, id } = l;
    if (tap) {
      l.cancelled = true;
      if (l.k) drop(l.k);
      removeMark(ed, id);
      ed.model.change((w) => ed.model.insertContent(w.createText('`')));
      return;
    }
    moveMark(ed, id, 'wait');
    (async () => {
      const k = await l.ready.catch(() => null);
      if (!k) return;   // the microphone couldn't be used: already said
      const audio = await finish(k);
      const r = audio.seconds > 0.15 ? await transcribe(audio.pcm) : { text: '' };
      ed.model.change((w) => {
        const m = markOf(ed, id);
        if (!m) return;
        const pos = m.getEnd();
        const { before, after } = around(pos);
        const text = tidy(r.text, before, after);
        w.removeMarker(m);
        if (text) w.insertText(text, pos);
      });
      placeSoon();
    })().catch((e) => {
      removeMark(ed, id);
      U().ui.toast('Dictation didn\'t work: ' + (e.message || e) + '.', { kind: 'danger' });
    });
  }
  function onNoteKeyDown(e) {
    if (e.key !== '`' || e.ctrlKey || e.altKey || e.metaKey) return;
    const ed = noteEditorOf(e.target);
    if (!ed) return;
    e.preventDefault();
    e.stopPropagation();
    if (e.repeat || noteListen) return;
    startNote(ed);
  }
  function onNoteKeyUp(e) {
    if (e.key !== '`' || !noteListen) return;
    e.preventDefault();
    e.stopPropagation();
    stopNote(performance.now() - noteListen.t0 < TAP_MS);
  }

  // ---------------------------------------------------------------- the test page
  const PHRASES = ['Pain over supraspinatus and infraspinatus', 'Tenderness at the iliac crest',
    'Weakness of extensor digitorum longus', 'Long head of biceps tendinopathy', 'Tight piriformis and gluteus medius',
    'Reduced lumbar flexion and extension', 'Patellar tendinopathy aggravated by stairs', 'Gastrocnemius and soleus stretches',
    'Anterior talofibular ligament sprain', 'Paraesthesia in the lateral forearm', 'Positive Hawkins Kennedy and empty can tests',
    'Plantar fasciitis worse first thing in the morning', 'Continue current exercise programme', 'Review in two weeks'];
  const NUM = { 0: 'zero', 1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight', 9: 'nine', 10: 'ten', 12: 'twelve', 20: 'twenty', 30: 'thirty' };
  const words = (s) => String(s).toLowerCase().replace(/[-–]/g, ' ').replace(/[^a-z0-9\s]/g, '').split(/\s+/).filter(Boolean).map((w) => NUM[w] || w);
  // How many of the phrase's words came out right (word by word, as edits).
  function score(expected, got) {
    const a = words(expected), b = words(got);
    let prev = Array.from({ length: b.length + 1 }, (x, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      prev = cur;
    }
    return { right: Math.max(0, a.length - prev[b.length]), of: a.length };
  }

  const page = { root: null, unmount: null };
  const state = { status: '', error: '', listening: null, writing: 0, results: [], test: -1, vocabNote: '' };

  async function loadModel() {
    const m = modelInfo();
    if (model.loading || model.loaded === m.id) return;
    state.error = '';
    state.status = 'Loading ' + m.name + '...';
    render();
    try {
      const r = await ensureModel((p) => {
        if (p.status === 'progress' && p.total) {
          state.status = 'Downloading ' + m.name + ': ' + Math.round(p.loaded / 1048576) + ' of ' + Math.round(p.total / 1048576) + ' MB';
          renderStatus();
        }
      });
      state.status = m.name + ' loaded in ' + secs(r.ms || 0) + (r.device ? ', running on this PC\'s ' + r.device : '') + '.';
    } catch (e) {
      state.status = '';
      state.error = 'The speech model didn\'t load: ' + (e.message || e) + '.';
    } finally {
      render();
    }
  }

  // Listening starts on the key's press; a tap (under TAP_MS) types the key instead.
  function startListening(box) {
    if (state.listening) return;
    const l = { at: { start: box.selectionStart, end: box.selectionEnd }, t0: performance.now(), k: null, cancelled: false, box, live: false };
    state.listening = l;
    renderStatus();
    l.ready = listen(() => { l.live = true; renderStatus(); }).then((k) => { l.k = k; if (l.cancelled) drop(k); return k; });
    l.ready.catch((e) => {
      if (state.listening === l) state.listening = null;
      state.error = 'The microphone couldn\'t be used: ' + (e.message || e) + '.';
      render();
    });
    if (model.loaded !== modelInfo().id) loadModel();   // loads while the person speaks
  }
  function insertAt(box, at, text, asTyped) {
    const before = box.value.slice(0, at.start);
    const after = box.value.slice(at.end);
    const line = (s) => s.split('\n');
    const t = asTyped ? text : tidy(text, line(before).pop(), line(after)[0]);
    box.value = before + t + after;
    const pos = (before + t).length;
    box.setSelectionRange(pos, pos);
  }
  async function stopListening(tap) {
    const l = state.listening;
    if (!l) return;
    state.listening = null;
    if (tap) {
      l.cancelled = true;
      if (l.k) drop(l.k);
      insertAt(l.box, l.at, '`', true);
      renderStatus();
      return;
    }
    state.writing += 1;
    renderStatus();
    const m = modelInfo();
    const testing = state.test >= 0 ? PHRASES[state.test] : '';
    try {
      const k = await l.ready.catch(() => null);
      if (!k) return;
      const audio = await finish(k);
      const sound = audio.pcm.slice(0);   // the engine takes the samples; this copy is for Play
      const r = await transcribe(audio.pcm);
      if (testing) { l.box.value = ''; l.at = { start: 0, end: 0 }; }
      insertAt(l.box, l.at, r.text);
      const text = tidy(r.text, '', '');
      const row = { model: m.name + (r.vocab ? ', vocabulary' : '') + (store.get('clean', true) ? '' : ', no cleaning'), spoke: audio.seconds * 1000, wrote: r.ms, text: text || '(nothing heard)', heard: r.text, expected: testing, sound };
      if (usePrompt() && !r.vocab) state.vocabNote = 'Clinic vocabulary not used for the last result' + (r.why ? ': ' + r.why : '') + '.';
      else state.vocabNote = '';
      if (testing) {
        row.score = score(testing, text);
        state.test = state.test + 1 < PHRASES.length ? state.test + 1 : -1;
      }
      state.results.unshift(row);
      state.error = '';
    } catch (e) {
      state.error = 'Nothing written: ' + (e.message || e) + '.';
    } finally {
      state.writing -= 1;
      render();
      l.box.focus();
    }
  }

  // 16 kHz samples as a WAV file, to hear exactly what the model was given.
  function wav(pcm) {
    const b = new DataView(new ArrayBuffer(44 + pcm.length * 2));
    const str = (o, t) => [...t].forEach((c, i) => b.setUint8(o + i, c.charCodeAt(0)));
    str(0, 'RIFF'); b.setUint32(4, 36 + pcm.length * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true);
    b.setUint16(20, 1, true); b.setUint16(22, 1, true); b.setUint32(24, 16000, true); b.setUint32(28, 32000, true);
    b.setUint16(32, 2, true); b.setUint16(34, 16, true); str(36, 'data'); b.setUint32(40, pcm.length * 2, true);
    pcm.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
    return new Blob([b.buffer], { type: 'audio/wav' });
  }
  let player = null;
  function play(i) {
    const r = state.results[i];
    if (!r || !r.sound) return;
    if (player) { player.pause(); URL.revokeObjectURL(player.src); }
    player = new Audio(URL.createObjectURL(wav(r.sound)));
    player.play().catch(() => {});
  }
  function statusHtml() {
    if (state.listening) return state.listening.live ? U().ui.page.pill('Listening', 'warn') : U().ui.page.pill('Starting...', 'wait');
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
        '<button type="button" class="btn btn-outline-primary" data-a="load">Load model</button>' +
        '<span class="text-muted" data-upc-dict-model-status></span></div>' +
        '<div class="upc-dict-row"><label class="m-0"><input type="checkbox" data-upc-dict-vocab> Clinic vocabulary (Whisper)</label>' +
        '<label class="m-0"><input type="checkbox" data-upc-dict-clean> Sound cleaning</label></div>' +
        '<div data-upc-dict-vocab-note></div>' +
        '<div class="text-muted">Also used in clinical notes on this PC.</div></div></div>' +
      '<div class="card"><div class="card-header"><h2>Test Phrases</h2></div><div class="card-body" data-upc-dict-test></div></div>' +
      '<div class="card"><div class="card-header"><h2>Try It</h2></div><div class="card-body">' +
        '<div class="upc-dict-row"><span class="text-muted" data-upc-dict-mic></span><span data-upc-dict-live></span></div>' +
        '<textarea class="form-control" rows="7" data-upc-dict-box></textarea>' +
        '<div class="upc-dict-row"><button type="button" class="btn btn-primary" data-a="hold"><i class="icon icon-mic"></i> Hold to Dictate</button>' +
        '<button type="button" class="btn btn-outline-primary-light" data-a="clear">Clear</button></div></div></div>' +
      '<div data-upc-dict-scores></div><div data-upc-dict-results></div></div>';
  }
  function scoresHtml() {
    const by = {};
    state.results.filter((r) => r.score).forEach((r) => {
      const s = by[r.model] || (by[r.model] = { n: 0, all: 0, right: 0, of: 0, ms: 0 });
      s.n += 1;
      s.all += r.score.right === r.score.of ? 1 : 0;
      s.right += r.score.right;
      s.of += r.score.of;
      s.ms += r.wrote;
    });
    const rows = Object.entries(by).map(([name, s]) => '<tr><td>' + esc(name) + '</td><td>' + s.n + '</td><td>' + s.all + '</td><td>' + Math.round(100 * s.right / Math.max(1, s.of)) + '%</td><td>' + esc(secs(s.ms / s.n)) + '</td></tr>').join('');
    return rows ? U().ui.page.card('Scores', Object.keys(by).length, '', '<table class="table table-striped table-bordered w-100 m-0"><thead><tr><th>Model</th><th>Phrases</th><th>All Right</th><th>Words Right</th><th>Average Written In</th></tr></thead><tbody>' + rows + '</tbody></table>') : '';
  }
  function render() {
    if (!page.root) return;
    const q = (s) => page.root.querySelector(s);
    const m = modelInfo();
    q('[data-upc-dict-error]').innerHTML = state.error ? '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>' : '';
    q('[data-a="load"]').disabled = !!model.loading || model.loaded === m.id;
    q('[data-upc-dict-mic]').textContent = 'Hold the ` key to dictate. Microphone: ' + micName();
    q('[data-upc-dict-test]').innerHTML = state.test < 0
      ? '<div class="upc-dict-row"><button type="button" class="btn btn-outline-primary" data-a="test">Start test</button><span class="text-muted">' + PHRASES.length + ' phrases with ' + esc(m.name) + '.</span></div>'
      : '<div class="upc-dict-row"><span class="text-muted">Phrase ' + (state.test + 1) + ' of ' + PHRASES.length + '</span></div><div class="upc-dict-phrase">' + esc(PHRASES[state.test]) + '</div>' +
        '<div class="upc-dict-row"><button type="button" class="btn btn-outline-primary-light" data-a="skip">Skip</button><button type="button" class="btn btn-outline-primary-light" data-a="stop">Stop test</button></div>';
    q('[data-upc-dict-scores]').innerHTML = scoresHtml();
    const rows = state.results.map((r, i) => '<tr><td>' + esc(r.model) + '</td><td>' + esc(secs(r.spoke)) + '</td><td>' + esc(secs(r.wrote)) + '</td><td>' + esc(r.text) + '</td><td>' + esc(r.heard !== r.text ? r.heard : '') + '</td><td>' +
      (r.score ? (r.score.right === r.score.of ? '<span class="upc-ok">Yes</span>' : '<span class="upc-warn">' + r.score.right + ' of ' + r.score.of + ' words</span>') : '') + '</td><td>' +
      (r.sound ? '<button type="button" class="btn btn-outline-primary-light btn-sm" data-a="play" data-i="' + i + '">Play</button>' : '') + '</td></tr>').join('');
    q('[data-upc-dict-results]').innerHTML = U().ui.page.card('Results', state.results.length, '', '<table class="table table-striped table-bordered w-100 m-0"><thead><tr><th>Model</th><th>Spoke</th><th>Written In</th><th>Text</th><th>Heard</th><th>Right</th><th>Sound</th></tr></thead><tbody>' + rows + '</tbody></table>');
    q('[data-upc-dict-vocab]').checked = store.get('vocab', true);
    q('[data-upc-dict-clean]').checked = store.get('clean', true);
    q('[data-upc-dict-vocab-note]').innerHTML = state.vocabNote ? '<div class="alert alert-warning upc-warn">' + esc(state.vocabNote) + '</div>' : '';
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
    if (e.type === 'pointerdown' && !b) return;
    const box = page.root && page.root.querySelector('textarea[data-upc-dict-box]');
    if (!box) return;
    if (e.type === 'pointerdown') { e.preventDefault(); if (box.selectionStart == null) box.setSelectionRange(box.value.length, box.value.length); startListening(box); }
    else if (state.listening) stopListening(false);
  }
  function onClick(e) {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const box = page.root.querySelector('textarea[data-upc-dict-box]');
    if (a.dataset.a === 'load') loadModel();
    if (a.dataset.a === 'clear') { box.value = ''; state.results = []; state.error = ''; render(); }
    if (a.dataset.a === 'test') { state.test = 0; render(); box.focus(); }
    if (a.dataset.a === 'skip') { state.test = state.test + 1 < PHRASES.length ? state.test + 1 : -1; render(); box.focus(); }
    if (a.dataset.a === 'stop') { state.test = -1; render(); }
    if (a.dataset.a === 'play') play(Number(a.dataset.i));
  }
  function onChange(e) {
    if (e.target.matches('[data-upc-dict-vocab]')) { store.set('vocab', e.target.checked); render(); return; }
    if (e.target.matches('[data-upc-dict-clean]')) { store.set('clean', e.target.checked); closeMic(); render(); return; }   // reopened with the new setting
    const sel = e.target.closest('select.upc-dict-model');
    if (!sel) return;
    store.set('model', sel.value);
    state.status = model.loaded === sel.value ? state.status : '';
    render();
  }

  const CSS = '.upc-dict .card{margin-bottom:16px}.upc-dict .upc-dict-row{display:flex;align-items:center;gap:12px;flex-wrap:wrap;margin:8px 0}' +
    '.upc-dict select.upc-dict-model{width:auto;min-width:280px}.upc-dict textarea{font-size:15px}' +
    '.upc-dict .upc-dict-phrase{font-size:20px;font-weight:600;margin:4px 0 8px}' +
    '.upc-dict-mark{position:fixed;z-index:60;height:20px;min-width:20px;padding:0 4px;border-radius:4px;display:flex;align-items:center;' +
    'justify-content:center;font-size:13px;color:var(--vs-primary,#7a33c7);background:var(--vs-primary-light,#f3ebfc);' +
    'box-shadow:0 0 0 1px var(--vs-primary,#7a33c7);pointer-events:none}' +
    '.upc-dict-mark.upc-dict-start{opacity:.45}.upc-dict-mark.upc-dict-listen{animation:upc-dict-pulse 1s ease-in-out infinite}' +
    '@keyframes upc-dict-pulse{50%{opacity:.5}}';
  function styles() {
    if (document.getElementById('upc-dictation-css')) return;
    const st = document.createElement('style');
    st.id = 'upc-dictation-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }

  function mountPage() {
    if (page.unmount) return;
    U().ui.nativeStyles();
    styles();
    page.root = document.createElement('div');
    page.root.className = 'upc-native';
    page.root.addEventListener('click', onClick);
    page.root.addEventListener('change', onChange);
    page.root.addEventListener('keydown', onKeyDown);
    page.root.addEventListener('keyup', onKeyUp);
    page.root.addEventListener('pointerdown', onPointer);
    window.addEventListener('pointerup', onPointer);
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (U().ui.help) U().ui.help.set('Dictation Test', [
      "<h6>What This Page Is For</h6>",
      "<p>A place to try and compare the speech models dictation uses. In a clinical note, hold the ` key and speak: the model, running on this PC, types the words where you held it while you carry on typing.</p>",
      "<h6>How to Use It</h6>",
      "<ul><li><b>Model</b>: choose one and press <b>Load model</b> (the first load downloads it to this PC).</li>",
      "<li><b>Test Phrases</b>: <b>Start test</b> takes you through phrases in the clinic's own words, to say aloud; <b>Results</b> and <b>Scores</b> compare how each model did.</li>",
      "<li><b>Try It</b>: speak freely to see how it does.</li></ul>",
    ].join(''));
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
    closeMic();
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
    styles();
    document.addEventListener('keydown', onNoteKeyDown, true);
    document.addEventListener('keyup', onNoteKeyUp, true);
    window.addEventListener('scroll', placeSoon, true);
    window.addEventListener('resize', placeSoon);
    findNoteEditors();
    setInterval(findNoteEditors, 1000);   // editors are made after the note opens; a light look once a second
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.upcDictation = { version: VERSION, models: MODELS, state, fixTerms, tidy, score, phrases: PHRASES };
})();
