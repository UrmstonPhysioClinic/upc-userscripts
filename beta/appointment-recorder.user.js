// ==UserScript==
// @name         UPC Patients: Appointment recorder (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.4.17
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/appointment-recorder.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/appointment-recorder.user.js
// @description  Start Appointment on a clinical note: records the session in a small window, saved on this PC every few seconds, with a sound level and a microphone choice. A copy goes to Halaxy for 2 days; Patients > Recordings lists this PC's recordings.
// @match        https://*.halaxy.com/a/pr/*
// @match        https://scribe.heidihealth.com/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Appointment recorder (CH, 25 Nov 2026; plan and Heidi facts in the project doc heidi-recorder.md). Stage 1: recording
 * and keeping it safe. Stage 2 (later): the recording goes to Heidi by itself and Heidi's note comes back into the note.
 *
 *  - The note page (/patient/:id/clinical/category/note/id/:noteId) gets a strip above the editor: a microphone list and
 *    Start Appointment. Recording, it shows the time, the microphone, a sound level and Finish Appointment.
 *  - The recording runs in a small window of its own, so moving around Halaxy doesn't stop it. The window is a blank page
 *    the note page writes (same site, so it shares this PC's storage), not a Halaxy page: Halaxy's own code (its
 *    inactivity log-out, pop-ups, autosave) never runs there. The note page and the window talk over a BroadcastChannel.
 *  - Audio: Opus in Ogg (Heidi refuses webm: recon 25 Nov 2026), mono, 16 kbit/s (about 7 MB an hour). Saved to
 *    IndexedDB every 5 seconds, so a crash or a closed window loses seconds, not the session. Patient audio on the PC is
 *    agreed by CH (25 Nov 2026): kept 14 days, then deleted. One file per session (CH, 25 Nov 2026: Heidi takes one
 *    file per session): a change of microphone carries on in the same file (the microphone feeds the recorder through
 *    the AudioContext). A recording only comes in parts when its window was closed and Continue Recording pressed (or the
 *    AudioContext wasn't running); Download then joins the parts into one file. A warning after 75 minutes, finished
 *    by itself after two hours (about 14 MB; Halaxy is known to take 15.7 MB and to refuse 31.5 MB).
 *  - Finished parts are attached to the "UPC scripts (recordings)" organisation (ORG) by whichever Halaxy tab is open
 *    (one at a time across tabs), titled "Recording 25-Nov-2026 10:00, <patient>, <practitioner>, note <id>" (", part n"
 *    after the first; CH, 25 Nov 2026). Copies there are deleted after 2 days (CH agreed, 25 Nov 2026): only files with
 *    that title and the "Appointment recorder" comment, so nothing else on the profile is touched. Downloads, which go
 *    to Heidi, are named by date and time only.
 *  - Patients > Recordings lists this PC's recordings with the note's patient, practitioner and date: Download, Delete. One
 *    recording at a time per PC.
 *  - The bars: each is a band of pitch, low to high, as tall as that band is loud, drawn up and down from a centre line
 *    (like Heidi's; CH, 25 Nov 2026). "No sound" (amber) when the level has been near zero for 30 seconds.
 */
(() => {
  'use strict';
  if (window.__hxAppointmentRecorder) return;
  window.__hxAppointmentRecorder = true;

  const VERSION = '0.4.17';
  const ORG = '78972';                          // "UPC scripts (recordings)" (CH, 25 Nov 2026)
  const KEEP_LOCAL_MS = 14 * 86400e3;           // on this PC (CH, 25 Nov 2026)
  const KEEP_HALAXY_MS = 2 * 86400e3;           // the copy in Halaxy (CH, 25 Nov 2026)
  const CONTINUE_MS = 12 * 3600e3;              // Start on the same note within this time carries on the same recording
  const STALE_MS = 60e3;                        // a recording with no sign of its window for this long has stopped
  const CHANNEL = 'upc-recorder';
  const WIN = 'upc-recorder';
  const RELOADED = 'upc-recorder-reloaded';
  const ROUTE = 'upc-recordings';
  const MENU_CLS = 'upc-rec-menu';
  const KEY = 'upc-rec:';
  const BARS = 7;
  const COMMENT = 'Appointment recorder';
  // "Recording 25-Nov-2026 10:00, <patient>, <practitioner>, note <id>" (0.2.0); "Recording 2026-11-25 10:00 CH" (0.1.0).
  const TITLE_RX = /\bRecording (?:(\d{4})-(\d{2})-(\d{2})|(\d{2})-([A-Z][a-z]{2})-(\d{4})) (\d{2}):(\d{2})\b/;
  const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const ENCODER_URL = 'https://cdn.jsdelivr.net/npm/opus-recorder@8.0.5/dist/encoderWorker.min.js';   // MIT; Ogg Opus encoder (WebAssembly inside)
  const JOIN_MAX_MS = 150 * 60e3;   // joining decodes the whole recording into memory
  const REC = {   // passed to the recorder window
    channel: CHANNEL, bars: BARS, chunkMs: 5000, bitrate: 16000, warnMs: 75 * 60e3, maxMs: 2 * 3600e3, heidi: true,
    // Heidi's own full-size window, opened by the Finish press itself (CH, 25 Nov 2026: Firefox on the PCs ignores
    // resizing, and Heidi draws the small recorder window without Upload session audio).
    heidiUrl: 'https://scribe.heidihealth.com/', heidiName: 'upc-heidi', heidiWin: 'popup=yes,width=1100,height=820',
    lowHz: 110, highHz: 4200, quietRms: 0.004, quietMs: 30e3, deadMs: 3000, version: VERSION,
  };

  if (location.hostname === 'scribe.heidihealth.com') { heidiSide(); return; }

  const U = () => window.UPC;
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const store = { get: (k, d) => U().storage(KEY).get(k, d), set: (k, v) => U().storage(KEY).set(k, v), del: (k) => U().storage(KEY).del(k) };
  const pad = (n) => String(n).padStart(2, '0');
  const ymd = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); };
  const hm = (ms) => { const d = new Date(ms); return pad(d.getHours()) + ':' + pad(d.getMinutes()); };
  const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); return (h ? h + ':' + pad(Math.floor(s / 60) % 60) : pad(Math.floor(s / 60))) + ':' + pad(s % 60); };
  const day = (ms) => (U() ? U().dayLabel(ms) : ymd(ms));
  const TAB = Math.random().toString(36).slice(2, 8);

  // ------------------------------------------------------------------ on Heidi (scribe.heidihealth.com)

  // Runs in every Heidi page (loader 1.5.0) but acts only in the window Halaxy sends a recording to: Halaxy offers it
  // (heidi-offer, every 2 seconds, to that window only), this page asks for it (heidi-want) and gets the file
  // (heidi-audio). Then, as a person would: New session, Upload session audio, the file chosen; Heidi transcribes and
  // writes the note by itself. Heidi's own answers are watched (its upload, then its consult note with status
  // COMPLETED), never asked for. The note (Heidi's markdown and its editor's HTML) goes back to Halaxy (heidi-note),
  // and once Halaxy has it (heidi-done) the window closes. Each recording has its window, opened at Start and made ready
  // then (CH, 26-27 Nov 2026: Heidi is slow to load; notes are opened in new tabs, which can't find a window another tab
  // opened). One recording at a time: an offer while busy is answered heidi-busy, and Halaxy offers again (queued).
  // Anything unexpected stops with a message (heidi-failed).
  // Elements found by Heidi's own test labels (recon 25 Nov 2026; project doc heidi-recorder.md).
  function heidiSide() {
    const HALAXY = /^https:\/\/([a-z0-9-]+\.)*halaxy\.com$/;
    const seen = { uploads: [], notes: [], failed: [], api: null };   // Heidi's own answers: { at, url, status } and { at, url, note }
    let job = null;
    let active = null;     // what a wait belongs to (a recording's step, or getting ready): stopped with it
    let prepared = null;   // { session, input }: a new session with its upload box open, ready for the next recording
    let prepping = null;   // getting ready, under way
    const used = new Set();   // sessions this window has used: never reused for another recording
    const now = () => Date.now();
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    const q = (s) => document.querySelector(s);

    const originOf = (u) => { try { return new URL(String(u), location.href).origin; } catch (e) { return ''; } };
    // Heidi's requests, watched only (XHR and fetch), from the page's start.
    // The upload: Heidi's upload-audio, or any upload Heidi's page sends to its API or to cloud storage (CH, 10 Dec 2026:
    // Heidi took a recording and wrote its note, but the step never saw the upload-audio request; it only tells a refusal
    // now, as the note is asked for whether or not the upload was seen). The note: consult-note, any API version, read
    // whether its answer is a list of notes or one.
    const UPLOAD_HOST = /^https:\/\/([a-z0-9-]+\.)*(heidihealth\.com|amazonaws\.com|googleapis\.com|blob\.core\.windows\.net)\//i;
    const noted = (url, method, status, text) => {
      url = String(url || '');
      if (/^(post|put)$/i.test(String(method)) && UPLOAD_HOST.test(url) && /upload/i.test(url.split('?')[0])) seen.uploads.push({ at: now(), url, status });
      if (/\/ml-scribe\/sessions\/[^/]+\/consult-note\/?(\?|$)/.test(url) && status === 200 && text) {
        try {
          const j = JSON.parse(text);
          const list = !j ? [] : Array.isArray(j.consult_notes) ? j.consult_notes : Array.isArray(j) ? j : j.consult_note ? [j.consult_note] : 'status' in j ? [j] : [];
          const c = list[0] && typeof list[0] === 'object' ? list[0] : null;
          const st = String((c && c.status) || '');
          const note = c && (c.note || c.content || c.markdown);
          if (c && /^complete/i.test(st) && typeof note === 'string' && note.trim()) seen.notes.push({ at: now(), url, note });
          if (c && /FAIL|ERROR/i.test(st)) seen.failed.push({ at: now(), url, status: st });
        } catch (e) { /* not JSON */ }
      }
    };
    try {
      const XO = XMLHttpRequest.prototype.open, XS = XMLHttpRequest.prototype.send;
      const XH = XMLHttpRequest.prototype.setRequestHeader;
      XMLHttpRequest.prototype.open = function (m, u) { this.__upcRec = [m, u]; this.__upcHdr = {}; return XO.apply(this, arguments); };
      XMLHttpRequest.prototype.setRequestHeader = function (k, v) { if (this.__upcHdr) this.__upcHdr[k] = v; return XH.apply(this, arguments); };
      XMLHttpRequest.prototype.send = function () {
        const x = this, i = x.__upcRec || [];
        // How Heidi's page asks its API (its headers, sign-in), so the step can ask for the note the same way.
        if (/\/ml-scribe\//.test(String(i[1] || '')) && !x.__upcOwn) seen.api = { headers: Object.assign({}, x.__upcHdr), cred: x.withCredentials, at: now(), base: originOf(i[1]) };
        x.addEventListener('loadend', () => { let t = ''; try { t = x.responseType === '' || x.responseType === 'text' ? x.responseText : x.responseType === 'json' ? JSON.stringify(x.response) : ''; } catch (e) { /* none */ } noted(i[1], i[0], x.status, t); });
        return XS.apply(this, arguments);
      };
      const F = window.fetch;
      window.fetch = function (input, init) {
        const url = typeof input === 'string' ? input : (input && input.url) || '';
        const method = (init && init.method) || (input && input.method) || 'GET';
        if (/\/ml-scribe\//.test(url)) {
          try {
            const h = {};
            new Headers((init && init.headers) || (input && input.headers) || {}).forEach((v, k) => { h[k] = v; });
            seen.api = { headers: h, cred: ((init && init.credentials) || (input && input.credentials)) === 'include', at: now(), base: originOf(url) };
          } catch (e) { /* as before */ }
        }
        const p = F.apply(this, arguments);
        p.then((r) => { const ct = r.headers.get('content-type') || ''; if (/\/consult-note/.test(url) && /json/.test(ct)) r.clone().text().then((t) => noted(url, method, r.status, t)).catch(() => {}); else noted(url, method, r.status, ''); }, () => {});
        return p;
      };
    } catch (e) { /* watched by the page instead */ }

    // ---- the cover over Heidi's page while the step runs (as Portal fill does on the portals)
    let cover = null;
    let signingIn = false;   // Heidi's signed-out screen is showing: no cover over it
    function show(text, kind, closeable) {
      if (!document.body) { document.addEventListener('DOMContentLoaded', () => show(text, kind, closeable), { once: true }); return; }
      if (signingIn && kind !== 'err') return;
      if (!cover) {
        cover = document.createElement('div');
        cover.setAttribute('data-upc-heidi-cover', '');
        cover.style.cssText = 'position:fixed;inset:0;z-index:2147483646;pointer-events:auto;background:rgba(255,255,255,.88);display:flex;align-items:center;justify-content:center;font:15px/1.5 system-ui,sans-serif;color:#2d2d35';
        // Presses on the cover stay on it (CH, 1 Dec 2026: Heidi took one as a press outside its upload box and closed it).
        ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'touchstart', 'touchend', 'focusin', 'wheel'].forEach((ev) => cover.addEventListener(ev, (e) => {
          e.stopPropagation();
          if (ev === 'mousedown' || ev === 'pointerdown') e.preventDefault();   // focus stays where Heidi has it
        }));
        cover.addEventListener('click', (e) => {
          e.stopPropagation();
          const b = e.target.closest('button[data-a]');
          if (!b) return;
          if (b.dataset.a === 'stop') fail(new Error('Stopped in the Heidi window.'));
        });
        document.body.appendChild(cover);
      }
      const colour = kind === 'err' ? '#a32d2d' : '#5c2899';
      cover.innerHTML = '<div style="background:#fff;border:1px solid #dcdce4;border-radius:8px;padding:24px 28px;max-width:440px;text-align:center;box-shadow:0 4px 16px rgba(0,0,0,.12)">' +
        '<div style="font-weight:700;font-size:17px;margin-bottom:8px;color:' + colour + '">' + ({ err: 'Not Done', ready: 'Ready', prep: 'Getting Heidi Ready' }[kind] || 'Sending to Heidi') + '</div>' +
        '<div data-upc-heidi-step' + (kind ? '' : ' style="margin-bottom:16px"') + '></div>' +
        // Stop only while a recording is being sent; the window stays open and gets ready again by itself (CH, 26 Nov 2026)
        (kind ? '' : '<button type="button" data-a="stop" style="padding:6px 16px;border-radius:4px;border:1px solid #5c2899;background:#fff;color:#5c2899;font-weight:700;cursor:pointer">Stop</button>') + '</div>';
      cover.querySelector('[data-upc-heidi-step]').textContent = text;
    }
    function hide() { if (cover) { cover.remove(); cover = null; } }
    // To the Halaxy tab that sent the recording and to the tab that opened this window: after Finish the clinician may
    // move on in Halaxy (that tab's page changes, and its new page takes over).
    function post(msg) {
      const to = [job.src];
      try { if (window.opener && window.opener !== job.src) to.push(window.opener); } catch (e) { /* none */ }
      to.forEach((w) => { try { w.postMessage(msg, job.origin); } catch (e) { /* closed */ } });
    }
    let lastSaid = '', meant = '';
    // While Heidi's sign-in screen shows, Halaxy hears "sign in" whatever the step is at; the step's own words come back after.
    const say = (text) => { meant = text; lastSaid = signingIn ? SIGN_IN_TEXT : text; show(text); post({ upc: 'heidi-status', id: job.id, text: lastSaid }); };
    // Signed out (CH, 21 Dec 2026: Heidi wasn't signed in at Finish; the step waited 90 seconds for New session, its
    // cover in the way, and gave up as if Heidi were slow). Heidi's sign-in screen: an email or password box, a sign-in
    // address, or its sign-in buttons, with no New session. While it shows: no cover, a line at the top, and Halaxy is
    // told (the note says so, and the tab that opened this window asks); the step carries on once signed in.
    const SIGN_IN_TEXT = 'Sign in to Heidi in the Heidi window';
    function signedOut() {
      if (q('[data-testid="session-toolbar-cta-main"]')) return false;
      if (/\/(login|log-in|signin|sign-in|signup|sign-up|auth|sso)(\/|$)/i.test(location.pathname)) return true;
      if (q('input[type=password], input[type=email], input[autocomplete=email], input[autocomplete=username], input[name=email]')) return true;
      return [...document.querySelectorAll('button, a')].some((b) => (!cover || !cover.contains(b)) && /^(log ?in|sign ?in|continue with (google|microsoft|apple|email))$/i.test((b.innerText || b.textContent || '').trim()));
    }
    let banner = null;
    function signIn(on) {
      if (on === signingIn) return;
      signingIn = on;
      const to = [];
      try { if (window.opener) to.push(window.opener); } catch (e) { /* none */ }
      if (job && !job.over && job.src && to.indexOf(job.src) < 0) to.push(job.src);
      to.forEach((w) => { try { w.postMessage({ upc: 'heidi-signin', on, id: job && !job.over ? job.id : null }, '*'); } catch (e) { /* closed */ } });
      if (on) {
        hide();
        if (!banner && document.body) {
          banner = document.createElement('div');
          banner.setAttribute('data-upc-heidi-signin', '');
          banner.style.cssText = 'position:fixed;top:0;left:0;right:0;z-index:2147483646;pointer-events:none;background:#5c2899;color:#fff;font:600 14px/1.4 system-ui,sans-serif;padding:8px 16px;text-align:center';
          banner.textContent = 'Sign in to Heidi. The recording carries on once you are signed in.';
          document.body.appendChild(banner);
        }
        if (job && !job.over && job.blob) { lastSaid = SIGN_IN_TEXT; post({ upc: 'heidi-status', id: job.id, text: SIGN_IN_TEXT }); }
      } else {
        if (banner) { banner.remove(); banner = null; }
        if (job && !job.over && job.blob) say(meant || 'Getting Heidi ready');
        else if (!job || job.over) show('Getting Heidi ready for the next recording', 'prep');
      }
    }
    // The New session button, waiting for a sign-in if Heidi asks for one (up to 30 minutes, as long as Halaxy waits).
    async function newSessionButton() {
      const t0 = now();
      let outAt = 0;
      try {
        for (;;) {
          if (active && active.over) throw new Error('Stopped.');
          const b = q('[data-testid="session-toolbar-cta-main"]');
          if (b) return b;
          if (signedOut()) { outAt = now(); signIn(true); } else if (signingIn && now() - outAt > 3000) signIn(false);
          if (now() - t0 > 30 * 60e3) throw new Error('Heidi wasn\'t signed in. Sign in to Heidi, then press Send to Heidi.');
          if (now() - Math.max(t0, outAt) > 90e3) throw new Error('Heidi\'s page has changed or is slow: the New session button did not appear.');
          await sleep(250);
        }
      } finally { signIn(false); }
    }
    // Closing this window when its work is over: Heidi's own "leave this page?" (it may ask after a session with no note)
    // is kept from holding it open (CH, 3 Dec 2026: after "too short" the window stayed open).
    function closeSelf() {
      try {
        window.onbeforeunload = null;
        window.addEventListener('beforeunload', (e) => e.stopImmediatePropagation(), true);
      } catch (e) { /* fine */ }
      window.close();
    }
    function fail(e) {
      if (!job || job.over) return;
      job.over = true;
      const error = (e && e.message) || String(e);
      show(error, 'err', true);
      post({ upc: 'heidi-failed', id: job.id, error });
      const j = job;
      setTimeout(() => { if (job === j) closeSelf(); }, 5000);   // the message is on the note too; Send to Heidi opens a new window
    }
    async function waitFor(test, ms, what) {
      const t0 = now();
      for (;;) {
        if (active && active.over) throw new Error('Stopped.');
        const v = test();
        if (v) return v;
        if (now() - t0 > ms) throw new Error('Heidi\'s page has changed or is slow: ' + (typeof what === 'function' ? what() : what) + ' did not appear.');
        await sleep(250);
      }
    }
    // A press as a person's mouse makes it (Heidi's menus open on pointer down, their items act on click).
    function press(el) {
      const o = { bubbles: true, cancelable: true, button: 0, buttons: 1, pointerType: 'mouse', isPrimary: true, view: window };
      try { el.dispatchEvent(new PointerEvent('pointerdown', o)); } catch (e) { /* older */ }
      el.dispatchEvent(new MouseEvent('mousedown', o));
      try { el.dispatchEvent(new PointerEvent('pointerup', Object.assign({}, o, { buttons: 0 }))); } catch (e) { /* older */ }
      el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, o, { buttons: 0 })));
      el.click();
    }
    const sessionOf = () => (location.pathname.match(/\/sessions\/([^/?#]+)/) || [])[1] || null;
    function editorHtml() {
      const eds = [...document.querySelectorAll('.tiptap.ProseMirror, .ProseMirror')].filter((el) => !cover || !cover.contains(el))
        .sort((a, b) => (b.innerText || '').length - (a.innerText || '').length);
      return eds.length && (eds[0].innerText || '').trim().length > 5 ? eds[0].innerHTML : '';
    }

    // A session with nothing recorded yet: Transcribe and its menu, no Resume.
    // Transcribe's menu: by its test label, else by its accessible name (as Heidi labels it).
    const menu = () => q('[data-testid="start-recording-dropdown"]') || q('button[aria-label="Open transcription mode menu"]');
    const fresh = () => !!(sessionOf() && !used.has(sessionOf()) && q('[data-testid="start-recording-button"]') && menu() && !q('[data-testid="resume-recording-button"]'));
    // When it was started, from its date button ("Today 07:54 PM"); null if not shown.
    function startedAgo() {
      const b = [...document.querySelectorAll('button')].find((x) => /^Today \d\d?:\d\d [AP]M$/.test(x.textContent.trim()));
      if (!b) return null;
      const m = b.textContent.trim().match(/(\d\d?):(\d\d) ([AP])M/);
      const d = new Date(now());
      d.setHours((+m[1] % 12) + (m[3] === 'P' ? 12 : 0), +m[2], 0, 0);
      return now() - d.getTime();
    }
    const missing = (before) => 'the new session (' + [location.pathname === before ? 'address unchanged' : '', !sessionOf() ? 'not a session' : '',
      !q('[data-testid="start-recording-button"]') ? 'no Transcribe' : '', !menu() ? 'no menu (window ' + window.innerWidth + ' wide)' : '',
      q('[data-testid="resume-recording-button"]') ? 'Resume shown' : ''].filter(Boolean).join(', ') + ')';
    // Heidi's own moves on opening (it often goes straight to a new, empty session): wait until its address stays put.
    async function settle() {
      let p = location.pathname;
      let t = now();
      const end = now() + 10e3;
      while (now() < end && !(active && active.over)) {
        await sleep(250);
        if (location.pathname !== p) { p = location.pathname; t = now(); } else if (now() - t >= 2000) return;
      }
    }

    // Transcribe's menu opened and its "Upload session audio" item (CH, 26 Nov 2026: pressed while Heidi was still
    // loading, the menu stayed shut). Pressed only once it is active, and again if it didn't open.
    const off = (el) => !!(el.disabled || el.getAttribute('aria-disabled') === 'true' || el.hasAttribute('data-disabled'));
    // In a narrow window Heidi shows a "Session type" sheet instead (Transcribe, Dictate, Upload file; CH, 27 Nov 2026):
    // its item is found by its words, the innermost element that has them.
    const uploadItem = () => q('[data-testid="start-recording-dropdown-upload"]') ||
      [...document.querySelectorAll('[role="menuitem"],[role="option"],[role="button"],button,a,li,[tabindex]')]
        .filter((el) => (!cover || !cover.contains(el)) && /^\s*upload (session audio|file)\s*$/i.test(el.textContent)).pop();
    const fileInput = () => q('input[type=file][data-testid="upload-audio-file-input-input"]') ||
      [...document.querySelectorAll('input[type=file]')].find((el) => /ogg|audio/i.test(el.accept || ''));
    async function openUpload() {
      const t0 = now();
      let tries = 0;
      let last = 0;
      for (;;) {
        if (active && active.over) throw new Error('Stopped.');
        const item = uploadItem();
        if (item) return item;
        const m = menu();
        if (now() - t0 > 40e3) {
          const st = !m ? 'missing' : off(m) ? 'not active' : m.getAttribute('aria-expanded') === 'true' ? 'open, without the item' : 'not opening';
          throw new Error('Heidi\'s page has changed or is slow: Upload session audio did not appear (menu ' + st + ', pressed ' + tries + ' times, window ' + window.innerWidth + ' wide).');
        }
        if (m && !off(m) && now() - last > 2500) {
          if (m.getAttribute('aria-expanded') === 'true') press(m);   // open without the item yet: shut, then open again
          else {
            tries++;
            last = now();
            press(m);
            if (tries > 1) { m.focus(); m.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', code: 'Enter', bubbles: true, cancelable: true })); }
          }
        }
        await sleep(250);
      }
    }

    // A new session with its upload box open (the steps a person takes), for a recording now or the next one.
    async function readyUpload(report) {
      report('Starting a new Heidi session');
      await newSessionButton();
      await settle();
      // Heidi opened a new, empty session itself (New session does nothing there): use it if it was started just now.
      const ago = fresh() ? startedAgo() : null;
      if (!(fresh() && (ago === null || (ago > -60e3 && ago < 5 * 60e3)))) {
        const before = location.pathname;
        press(q('[data-testid="session-toolbar-cta-main"]'));
        const t1 = now();
        await waitFor(() => fresh() && (location.pathname !== before || now() - t1 > 8e3), 45e3, () => missing(before));
      }
      const session = sessionOf();
      used.add(session);
      report('Opening Upload session audio');
      press(await openUpload());
      const input = await waitFor(fileInput, 15e3, 'the upload box');
      return { session, input };
    }
    // Getting ready before the recording comes (CH, 26 Nov 2026): when the window opens (at Start) and after each
    // recording, so at Finish the recording only goes into the upload box. Only in the window Halaxy opened for this.
    let prepTries = 0;
    function prepareSoon(ms) { setTimeout(() => { prepare().catch(() => {}); }, ms); }
    async function prepare() {
      if (window.name !== 'upc-heidi' || prepping || (job && !(job.over && job.settled))) return;
      if (prepared && prepared.input.isConnected && sessionOf() === prepared.session) return;
      const ctl = { over: false };
      active = ctl;
      show('Getting Heidi ready for the next recording', 'prep');
      prepping = readyUpload(() => {}).then((r) => {
        prepared = r;
        prepTries = 0;
        try { if (window.opener) window.opener.postMessage({ upc: 'heidi-signin', on: false, id: null }, '*'); } catch (e) { /* none */ }   // a reloaded window doesn't know it was signed out
        if (!job || job.over) show('Ready for the recording. Keep this window open.', 'ready');
      }, () => {
        prepared = null;
        if (!job || job.over) hide();
        if (++prepTries < 5) prepareSoon(60e3);   // signed out or slow: tried again later
      }).finally(() => { prepping = null; if (active === ctl) active = null; });
      return prepping;
    }

    async function run() {
      active = job;
      if (prepping) { say('Getting Heidi ready'); await prepping; active = job; }
      let session, input;
      if (prepared && prepared.input.isConnected && sessionOf() === prepared.session) ({ session, input } = prepared);
      else ({ session, input } = await readyUpload(say));
      prepared = null;
      say('Uploading the recording');
      const t0 = now();
      const dt = new DataTransfer();
      dt.items.add(new File([job.blob], job.name || 'recording.ogg', { type: 'audio/ogg' }));
      input.files = dt.files;
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.dispatchEvent(new Event('change', { bubbles: true }));
      // Heidi takes the file and writes the note by itself. The step asks for the note from 12 seconds after giving the file
      // (CH, 1 Dec 2026: Heidi takes a few seconds to read the audio and write the note), then every 5, whatever the
      // window's size (in a narrow window Heidi doesn't show the note, so its page never fetches it). Not waiting to see
      // the upload first (CH, 10 Dec 2026: Heidi changed how it sends it, and the step sat on "Uploading the recording"
      // with the note written); an upload seen refused still stops it. Asked the way Heidi's page asks (its headers), from
      // the newer address and the older in turn.
      const sid = session || sessionOf();
      const apiBase = (seen.api && seen.api.base) || 'https://uk.api.heidihealth.com';
      let asked = 0, turn = 0, waiting = false;
      const askNote = () => {
        if (!sid || now() - t0 < 12e3 || now() - asked < 5e3) return;
        asked = now();
        try {
          const x = new XMLHttpRequest();
          x.__upcOwn = true;
          x.open('GET', apiBase + '/api/' + (turn++ % 2 ? 'v2' : 'v2-2') + '/ml-scribe/sessions/' + encodeURIComponent(sid) + '/consult-note');
          if (seen.api) {
            x.withCredentials = !!seen.api.cred;
            Object.keys(seen.api.headers || {}).forEach((k) => { if (!/^content-(type|length)$/i.test(k)) x.setRequestHeader(k, seen.api.headers[k]); });
          }
          x.send();   // its answer is read by the watch above, as Heidi's own are
        } catch (e) { /* asked again in 5 seconds */ }
      };
      const n = await waitFor(() => {
        const text = (document.body && document.body.innerText) || '';
        if (/unsupported file type/i.test(text)) throw new Error('Heidi refused the recording: "Unsupported file type".');
        const up = seen.uploads.find((u) => u.at >= t0);
        if (up && up.status && (up.status < 200 || up.status >= 300)) throw new Error('Heidi refused the recording (' + up.status + ').');
        if (!waiting && (up || now() - t0 >= 12e3)) { waiting = true; say('Waiting for Heidi\'s note'); }
        askNote();
        // Heidi writes no note from a recording with too little speech (CH, 26 Nov 2026: "The transcript was too short to
        // create a note"): said at once rather than waiting.
        if (/transcript was too short/i.test(text)) throw new Error('Heidi made no note: the recording was too short. Check the microphone and its sound level.');
        const bad = seen.failed.find((x) => x.at >= t0);
        if (bad) throw new Error('Heidi couldn\'t write a note (' + bad.status.toLowerCase() + ').');
        return seen.notes.find((x) => x.at >= t0 && (!sid || x.url.includes(sid))) || seen.notes.find((x) => x.at >= t0);
      }, 20 * 60e3, 'Heidi\'s note');
      await sleep(1500);   // Heidi draws the note in its editor
      say('Sending Heidi\'s note to Halaxy');
      post({ upc: 'heidi-note', id: job.id, markdown: n.note, html: editorHtml(), session: session || '' });
      const j = job;
      setTimeout(() => { if (job === j && !j.over) fail(new Error('Halaxy did not confirm it has Heidi\'s note. Check the note in Halaxy.')); }, 60e3);
    }

    window.addEventListener('message', (e) => {
      if (!HALAXY.test(e.origin)) return;
      const d = e.data;
      if (!d || typeof d !== 'object' || typeof d.upc !== 'string' || d.upc.indexOf('heidi-') !== 0) return;
      // A recording offered but never sent (its Halaxy tab gone) doesn't hold the window.
      if (job && !job.blob && !job.over && now() - job.at > 30e3) { job.over = true; job.settled = true; }
      if (d.upc === 'heidi-offer' && job && !(job.over && job.settled) && d.id !== job.id) {
        try { e.source.postMessage({ upc: 'heidi-busy', id: d.id }, e.origin); } catch (x) { /* closed */ }
        return;
      }
      if (d.upc === 'heidi-offer' && (!job || (job.over && job.settled))) {
        job = { id: d.id, src: e.source, origin: e.origin, over: false, settled: false, at: now() };
        show('Getting the recording from Halaxy');
        e.source.postMessage({ upc: 'heidi-want', id: d.id }, e.origin);
      }
      if (!job || d.id !== job.id) return;
      if (d.upc === 'heidi-audio' && !job.blob && d.blob instanceof Blob && e.source === job.src) {
        job.blob = d.blob;
        job.name = d.name;
        const jb = job;
        const beat = setInterval(() => { if (jb.over || job !== jb) clearInterval(beat); else if (lastSaid) post({ upc: 'heidi-status', id: jb.id, text: lastSaid }); }, 15e3);   // still working
        const j = job;
        run().catch(fail).finally(() => { j.settled = true; });
      }
      // Done: the window closes (CH, 27 Nov 2026: notes are opened in new tabs, and a tab can't find a window another tab
      // opened, so each recording gets its own window: opened and readied at Start, closed once its note is in).
      if (d.upc === 'heidi-done') { const j = job; j.over = true; show('Heidi\'s note is in Halaxy.'); setTimeout(() => { if (job === j) closeSelf(); }, 1500); }
      if (d.upc === 'heidi-cancel') { job.over = true; if (!job.blob) job.settled = true; hide(); setTimeout(() => { if (job && job.over) closeSelf(); }, 1000); }
    });
    // Closing or reloading the window mid-step asks first (CH, 26 Nov 2026), as the recorder window does while recording.
    // Firefox asks only once the window has had a real click (sign-in, a press on the cover).
    window.addEventListener('beforeunload', (e) => { if (job && !job.over && !signingIn) { e.preventDefault(); e.returnValue = ''; } });
    if (window.name === 'upc-heidi') {
      // Ready but never sent (the recording finished elsewhere, or not at all): closed after the longest recording.
      setTimeout(function idle() { if (!job || (job.over && job.settled)) closeSelf(); else setTimeout(idle, 10 * 60e3); }, 150 * 60e3);
      if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', () => prepareSoon(0), { once: true });
      else prepareSoon(0);
    }
    window.upcHeidiStep = { version: VERSION, seen, job: () => job, prepared: () => prepared };
  }

  // ------------------------------------------------------------------ storage on this PC (shared with the window)

  // IndexedDB "upc-recorder": recs (one per recording, no audio) and chunks (the audio, 5 seconds each, in order).
  // Written as one function so the recorder window gets the same code (makeDb.toString()).
  function makeDb(idb) {
    let opening = null;
    const open = () => opening || (opening = new Promise((ok, no) => {
      const q = idb.open('upc-recorder', 1);
      q.onupgradeneeded = () => {
        const d = q.result;
        if (!d.objectStoreNames.contains('recs')) d.createObjectStore('recs', { keyPath: 'id' });
        if (!d.objectStoreNames.contains('chunks')) d.createObjectStore('chunks', { keyPath: 'k' });
      };
      q.onsuccess = () => ok(q.result);
      q.onerror = () => { opening = null; no(q.error); };
    }));
    const req = (r) => new Promise((ok, no) => { r.onsuccess = () => ok(r.result); r.onerror = () => no(r.error); });
    const tx = async (stores, mode, fn) => {
      const d = await open();
      return new Promise((ok, no) => {
        const t = d.transaction(stores, mode);
        let out;
        Promise.resolve(fn(t)).then((v) => { out = v; });
        t.oncomplete = () => ok(out);
        t.onerror = () => no(t.error);
        t.onabort = () => no(t.error || new Error('Storage on this PC refused the change.'));
      });
    };
    const key = (id, part, seq) => id + '|' + String(part).padStart(3, '0') + '|' + String(seq).padStart(6, '0');
    const range = (id, part) => (part === undefined ? IDBKeyRange.bound(id + '|', id + '|￿') : IDBKeyRange.bound(key(id, part, 0), key(id, part, 999999)));
    return {
      recs: () => tx(['recs'], 'readonly', (t) => req(t.objectStore('recs').getAll())),
      rec: (id) => tx(['recs'], 'readonly', (t) => req(t.objectStore('recs').get(id))),
      putRec: (r) => tx(['recs'], 'readwrite', (t) => { t.objectStore('recs').put(JSON.parse(JSON.stringify(r))); }),
      addChunk: (id, part, seq, blob) => tx(['chunks'], 'readwrite', (t) => { t.objectStore('chunks').put({ k: key(id, part, seq), blob }); }),
      async partBlob(id, part, mime) {
        const rows = await tx(['chunks'], 'readonly', (t) => req(t.objectStore('chunks').getAll(range(id, part))));
        return new Blob(rows.map((r) => r.blob), { type: mime || 'audio/ogg' });
      },
      delRec: (id) => tx(['recs', 'chunks'], 'readwrite', (t) => { t.objectStore('recs').delete(id); t.objectStore('chunks').delete(range(id)); }),
    };
  }

  // ------------------------------------------------------------------ the recorder window

  // Runs inside the recorder window (written into it as text: nothing from outside this function is used, apart from
  // cfg and makeDb). It records, saves every chunk to IndexedDB, draws the level, and reports to Halaxy's tabs.
  // Sounds are made as short clips (Firefox plays clips under the site's autoplay rule, as the arrival chime does), as
  // loud as the Alerts sounds, through the same limiter and with the same bell-like tone (CH, 4 Dec 2026: background
  // music plays in the rooms; quieter would be too quiet). notes: [start s, frequency Hz, length s]. Kept once made.
  // Used by the recorder window (injected with it) and the note page.
  function makeClips() {
    const clips = {};
    return async function playClip(name, len, notes) {
      try {
        if (!clips[name]) {
          const rate = 44100;
          const off = new OfflineAudioContext(1, Math.ceil(rate * len), rate);
          const limiter = off.createDynamicsCompressor();
          limiter.threshold.value = -20;
          limiter.knee.value = 0;
          limiter.ratio.value = 20;
          limiter.attack.value = 0.001;
          limiter.release.value = 0.1;
          limiter.connect(off.destination);
          notes.forEach(([t0, f, dur]) => {
            [[f, 1.0, 'triangle'], [f * 2, 0.3, 'sine']].forEach(([fr, level, type]) => {
              const o = off.createOscillator(), g = off.createGain();
              o.type = type;
              o.frequency.value = fr;
              g.gain.setValueAtTime(0.0001, t0);
              g.gain.exponentialRampToValueAtTime(level, t0 + 0.01);
              g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
              o.connect(g).connect(limiter);
              o.start(t0);
              o.stop(t0 + dur + 0.05);
            });
          });
          const data = (await off.startRendering()).getChannelData(0);
          const b = new DataView(new ArrayBuffer(44 + data.length * 2));
          const str = (o, x) => [...x].forEach((ch, i) => b.setUint8(o + i, ch.charCodeAt(0)));
          str(0, 'RIFF'); b.setUint32(4, 36 + data.length * 2, true); str(8, 'WAVEfmt '); b.setUint32(16, 16, true); b.setUint16(20, 1, true);
          b.setUint16(22, 1, true); b.setUint32(24, rate, true); b.setUint32(28, rate * 2, true); b.setUint16(32, 2, true); b.setUint16(34, 16, true);
          str(36, 'data'); b.setUint32(40, data.length * 2, true);
          data.forEach((v, i) => b.setInt16(44 + i * 2, Math.max(-1, Math.min(1, v)) * 0x7fff, true));
          clips[name] = URL.createObjectURL(new Blob([b.buffer], { type: 'audio/wav' }));
        }
        await new Audio(clips[name]).play();
      } catch (e) { /* no sound: what is shown still says it */ }
    };
  }
  const ALARM = (n) => { const notes = []; for (let k = 0; k < n; k++) notes.push([k * 0.5, 523.3, 0.22], [k * 0.5 + 0.25, 440, 0.22]); return notes; };
  function RECORDER(cfg, makeDb) {
    'use strict';
    const db = makeDb(window.indexedDB);
    const bc = new BroadcastChannel(cfg.channel);
    const root = document.getElementById('upc-rec-root');
    const now = () => Date.now();
    const pad = (n) => String(n).padStart(2, '0');
    const clock = (ms) => { const s = Math.max(0, Math.floor(ms / 1000)); const h = Math.floor(s / 3600); return (h ? h + ':' + pad(Math.floor(s / 60) % 60) : pad(Math.floor(s / 60))) + ':' + pad(s % 60); };
    const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
    let rec = null, part = null, mr = null, stream = null, ctx = null, meter = null, chain = Promise.resolve();
    let seq = 0, quietSince = now(), quiet = false, levelsOk = false, state = 'starting', error = '', devices = [], long = false;
    let deadSince = 0, deadFrom = 0, reviving = false, lastRevive = 0, tries = 0, stuck = false, wanted = null;
    const levels = new Array(cfg.bars).fill(0);
    window.__upcRecorder = { id: cfg.id, noteId: cfg.noteId };

    const MIME = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus'];
    const pickMime = () => MIME.find((t) => window.MediaRecorder && MediaRecorder.isTypeSupported(t)) || '';

    function snapshot() {
      return { t: 'st', id: rec ? rec.id : cfg.id, noteId: cfg.noteId, patientId: cfg.patientId, patient: cfg.patient, startedAt: rec ? rec.startedAt : now(),
        status: state, mic: part ? part.mic : '', micId: part ? part.micId : '', devices, quiet: quiet && levelsOk, ok: levelsOk, error, part: part ? part.n : 0, long, stuck, problem: !!problemSince };
    }
    const tell = () => { try { bc.postMessage(snapshot()); } catch (e) { /* channel closed */ } };

    // ---- drawing (Halaxy's own classes: the opener's styles are copied into this window)
    function draw() {
      const recording = state === 'recording';
      let h = '<div class="upc-page-bar"><h1>Appointment Recording</h1><div class="upc-page-actions">' +
        (state === 'finished' ? '' : '<button type="button" class="btn btn-primary" data-a="finish"' + (recording ? '' : ' disabled') + '><i class="icon icon-stop-circle"></i> ' + (state === 'finishing' ? 'Finishing...' : 'Finish appointment') + '</button>') +
        '</div></div><div class="upc-page-sub"><span class="text-muted">' + esc([cfg.patient, cfg.practitioner].filter(Boolean).join(', ')) + (cfg.patient || cfg.practitioner ? ', started ' : 'Started ') + esc(new Date(rec ? rec.startedAt : now()).toTimeString().slice(0, 5)) + '</span></div>';
      if (error) h += '<div class="alert alert-danger upc-err">' + esc(error) + '</div>';
      if (state === 'finished') h += '<div class="alert alert-success upc-ok">' + esc(rec && rec.stopped ? rec.stopped + ' ' : '') + 'Recording saved on this PC.' + (cfg.heidi ? ' Sending to Heidi...' : '') + '</div>';
      if (long && state === 'recording') h += '<div class="alert alert-warning upc-warn">Still recording after ' + Math.round(cfg.warnMs / 60e3) + ' minutes. Finish Appointment when the session is over.</div>';
      h += '<div class="upc-rec-big"><div class="upc-rec-bars" aria-hidden="true">' + '<span></span>'.repeat(cfg.bars) + '</div>' +
        '<div class="upc-rec-time"></div><div class="upc-rec-plan"></div></div>';
      if (state !== 'finished') {
        h += '<div class="form-group"><select class="form-control upc-rec-mic" aria-label="Microphone">' +
          (devices.length ? devices : [{ id: part ? part.micId : '', label: part ? part.mic : 'Default microphone' }]).map((d) => '<option value="' + esc(d.id) + '"' + (part && d.id === part.micId ? ' selected' : '') + '>' + esc(d.label) + '</option>').join('') + '</select></div>';
        h += '<div class="upc-rec-quiet">' + quietHtml() + '</div>';
        if (recording && !levelsOk) h += '<button type="button" class="btn btn-outline-primary-light" data-a="level">Show sound level</button>';
      }
      root.innerHTML = h;
      bars();
      tick();
    }
    function bars() {
      const el = root.querySelector('.upc-rec-bars');
      if (!el) return;
      const kind = !levelsOk ? 'bg-secondary' : quiet ? 'bg-warning' : 'bg-success';
      [...el.children].forEach((s, i) => { s.className = kind; s.style.height = Math.round(6 + levels[i] * 66) + 'px'; });
      const q = root.querySelector('.upc-rec-quiet');
      if (q && q.innerHTML !== quietHtml()) q.innerHTML = quietHtml();
    }
    function quietHtml() {
      if (stuck && state === 'recording') return '<div class="alert alert-warning upc-warn">No sound from the microphone: unplug it and plug it back in.</div>';
      return quiet && levelsOk ? '<div class="alert alert-warning upc-warn">No sound</div>' : '';
    }
    // ---- the finish time (0.4.8): the note page works it out (finishPlan) and hands it over; shown beside the timer,
    // with soft chimes before it on this PC only (a patient is in the room).
    let plan = null;
    const chimed = {};
    window.upcRecPlan = (p) => { plan = p; draw(); };
    const hmOf = (t) => new Date(t).toTimeString().slice(0, 5);
    function planText() {
      if (!plan || state === 'finished') return '';
      const t = now();
      if (t >= plan.by) return 'Running ' + Math.max(1, Math.floor((t - plan.by) / 60e3)) + ' min over';
      return 'Finish by ' + hmOf(plan.by) + (Math.abs(plan.full - plan.by) >= 60e3 ? ' (full time ' + hmOf(plan.full) + ')' : '');
    }
    function chimes() {
      if (!plan || !plan.sound || state !== 'recording') return;
      const t = now();
      (plan.chimes || []).forEach((m, i) => {
        const at = plan.by - m * 60e3;
        if (chimed[i] || t < at) return;
        chimed[i] = true;
        if (t < at + 60e3) chime(i + 1);   // not one long past (a session started near its finish time)
      });
    }
    const playClip = makeClips();
    // The finish-time chime: G then E, falling, once for the first, twice for the second; lower than the Alerts sounds.
    function chime(times) {
      window.upcRecChimes = (window.upcRecChimes || 0) + 1;
      const notes = [];
      for (let k = 0; k < times; k++) notes.push([k * 1.2, 784, 1.1], [k * 1.2 + 0.35, 659.3, 1.1]);
      return playClip('chime' + times, 1.5 + (times - 1) * 1.2, notes);
    }
    // ---- no sound (0.4.10, CH, 4 Dec 2026: with only the visible warnings, a colleague didn't notice the microphone
    // wasn't picking anything up, and didn't unplug and replug it; it must be hard to ignore). The problem: a dead
    // microphone (nothing at all for 3 s, at once: a quiet room still sends a little noise), "No sound" (30 s of
    // quiet), "unplug it and plug it back in", or no microphone found. While it lasts: an alarm on this PC, again
    // every 10 s, and after a minute a longer one every 5 s; and every Halaxy tab on this PC shows it (micWarning). It
    // stops when sound comes back or the session is finished. Short low beeps, C then A: not like the other sounds.
    // Off with the Clinic setting "No sound alarm" (the tabs still show it).
    let lastAlarm = 0, problemSince = 0;
    const problem = () => state === 'recording' && !!((deadFrom && now() - deadFrom >= cfg.deadMs) || stuck || (quiet && levelsOk) || /^No microphone found/.test(error || ''));
    const alarmGap = (ms) => (ms < 60e3 ? 10e3 : 5e3);
    window.upcRecAlarmGap = alarmGap;   // for tests
    function alarms() {
      const on = problem();
      if (on !== !!problemSince) { problemSince = on ? now() : 0; tell(); }
      if (!on || cfg.noSoundAlarm === false) { lastAlarm = 0; return; }
      if (lastAlarm && now() - lastAlarm < alarmGap(now() - problemSince)) return;
      lastAlarm = now();
      window.upcRecAlarms = (window.upcRecAlarms || 0) + 1;
      const long = now() - problemSince >= 60e3, n = long ? 5 : 3;
      playClip(long ? 'alarm-long' : 'alarm', n * 0.5 + 0.1, ALARM(n));
    }
    function tick() {
      const t = root.querySelector('.upc-rec-time');
      const ms = rec ? (rec.parts || []).reduce((a, p) => a + ((p.endedAt || now()) - p.startedAt), 0) : 0;
      if (t) t.textContent = clock(ms);
      const pl = root.querySelector('.upc-rec-plan');
      if (pl && pl.textContent !== planText()) pl.textContent = planText();
      chimes();
      alarms();
      document.title = (state === 'finished' ? 'Recording saved' : 'Recording ' + clock(ms)) + ' | Halaxy';
    }

    // ---- the sound graph: each microphone feeds the level meter and, when the AudioContext runs, the recorder too, so
    // a change of microphone carries on in the same file (CH, 25 Nov 2026: Heidi takes one file per session). If the
    // AudioContext isn't running, the recorder takes the microphone directly and a change of microphone starts a new part.
    let an = null, dest = null, src = null, mode = 'direct';
    async function ensureCtx() {
      try {
        if (!ctx) {
          ctx = new (window.AudioContext || window.webkitAudioContext)();
          an = ctx.createAnalyser();
          an.fftSize = 1024;
          an.smoothingTimeConstant = 0.5;
        }
        if (ctx.state === 'suspended') await Promise.race([ctx.resume(), new Promise((r) => setTimeout(r, 1000))]);
      } catch (e) { ctx = null; an = null; }
      return !!ctx && ctx.state === 'running';
    }
    function plug(s) {
      if (!ctx) return;
      try {
        const n = ctx.createMediaStreamSource(s);
        if (an) n.connect(an);
        if (mode === 'mixed' && dest) n.connect(dest);
        if (src) try { src.disconnect(); } catch (e) { /* gone */ }
        src = n;
      } catch (e) { /* no level */ }
    }
    function startMeter() {
      if (meter || !ctx || !an) return;
      const freq = new Float32Array(an.frequencyBinCount), wave = new Float32Array(an.fftSize);
      const edges = [];
      for (let i = 0; i <= cfg.bars; i++) edges.push(cfg.lowHz * Math.pow(cfg.highHz / cfg.lowHz, i / cfg.bars));
      const hz = (ctx.sampleRate || 48000) / an.fftSize;
      meter = setInterval(() => {
        const ok = ctx.state === 'running';
        if (ok !== levelsOk) { levelsOk = ok; quietSince = now(); draw(); }
        // The recorder hears the microphone through the AudioContext: if that stops, carry on directly in a new part.
        if (!ok && mode === 'mixed' && state === 'recording') { state = 'switching'; roll().catch(fail); }
        if (ok) {
          an.getFloatFrequencyData(freq);
          an.getFloatTimeDomainData(wave);
          let ss = 0, peak = 0;
          for (let i = 0; i < wave.length; i++) { ss += wave[i] * wave[i]; peak = Math.max(peak, Math.abs(wave[i])); }
          if (Math.sqrt(ss / wave.length) > cfg.quietRms) quietSince = now();
          // Nothing at all coming in: a working microphone in a quiet room still sends a little noise, so pure digital
          // silence (or a track Firefox has ended or muted) means the input is dead, and it is reopened (revive).
          const t = stream && stream.getAudioTracks()[0];
          if (peak < 1e-7 || (t && (t.readyState === 'ended' || t.muted))) { if (!deadSince) deadSince = now(); if (!deadFrom) deadFrom = now(); }
          else { deadFrom = 0; if (deadSince || stuck) { deadSince = 0; tries = 0; if (stuck) { stuck = false; draw(); tell(); } } }
          if (state === 'recording' && deadSince && now() - deadSince >= cfg.deadMs) revive('silent');
          for (let b = 0; b < cfg.bars; b++) {
            const lo = Math.max(1, Math.floor(edges[b] / hz)), hi = Math.max(lo + 1, Math.ceil(edges[b + 1] / hz));
            let sum = 0, n = 0;
            for (let k = lo; k < hi && k < freq.length; k++) if (isFinite(freq[k])) { sum += freq[k]; n++; }
            const v = Math.min(1, Math.max(0, ((n ? sum / n : -120) + 90) / 55));
            levels[b] += (v - levels[b]) * (v > levels[b] ? 0.6 : 0.25);
          }
        } else levels.fill(0);
        const q = state === 'recording' && now() - quietSince > cfg.quietMs;
        if (q !== quiet) { quiet = q; tell(); }
        bars();
        try { bc.postMessage({ t: 'lv', id: rec ? rec.id : cfg.id, lv: levels.map((x) => Math.round(x * 100) / 100), quiet: quiet && levelsOk, ok: levelsOk }); } catch (e) { /* closed */ }
      }, 80);
    }

    // ---- recording
    async function listDevices() {
      try {
        const all = await navigator.mediaDevices.enumerateDevices();
        const seen = new Set();
        devices = all.filter((d) => d.kind === 'audioinput' && !/^monitor of /i.test(d.label || ''))
          .filter((d) => { const k = d.groupId + '|' + d.label; if (d.deviceId !== 'default' && seen.has(k)) return false; seen.add(k); return true; })
          .map((d) => ({ id: d.deviceId, label: d.label || 'Microphone' }));
      } catch (e) { devices = []; }
      try { localStorage.setItem('upc-rec:devices', JSON.stringify(devices)); } catch (e) { /* fine */ }
    }
    function remember() {
      if (part && part.micId) try { localStorage.setItem('upc-rec:mic', JSON.stringify({ id: part.micId, label: part.mic })); } catch (e) { /* fine */ }
    }
    function save(p, blob) {
      const s = seq++;
      chain = chain.then(() => db.addChunk(rec.id, p.n, s, blob)).then(() => {
        p.bytes += blob.size;
        p.chunks += 1;
        rec.beat = now();
        return db.putRec(rec);
      }).catch((e) => { error = 'Not saved on this PC: ' + ((e && e.message) || e) + '. Download it from Patients > Recordings before closing this window.'; draw(); tell(); });
    }
    async function openMic(device) {
      const base = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
      if (device && device.id) {
        try { return await navigator.mediaDevices.getUserMedia({ audio: Object.assign({ deviceId: { exact: device.id } }, base) }); } catch (e) { /* the default instead */ }
      }
      return navigator.mediaDevices.getUserMedia({ audio: base });
    }
    const micOf = (s, device) => {
      const track = s.getAudioTracks()[0];
      const settings = track && track.getSettings ? track.getSettings() : {};
      return { mic: (track && track.label) || 'Microphone', micId: settings.deviceId || (device && device.id) || '' };
    };
    async function startPart(device, again) {
      const s = await openMic(device);
      stream = s;
      watch(s);
      const running = await ensureCtx();
      mode = running ? 'mixed' : 'direct';
      dest = null;
      if (running) { try { dest = ctx.createMediaStreamDestination(); } catch (e) { mode = 'direct'; } }
      plug(s);
      startMeter();
      const mime = pickMime();
      const input = mode === 'mixed' ? dest.stream : s;
      mr = new MediaRecorder(input, mime ? { mimeType: mime, audioBitsPerSecond: cfg.bitrate } : { audioBitsPerSecond: cfg.bitrate });
      const type = String(mr.mimeType || mime || 'audio/ogg').split(';')[0];
      const n = (rec.parts.length ? rec.parts[rec.parts.length - 1].n : 0) + 1;
      const m = micOf(s, device);
      if (!again && !wanted) wanted = device && device.id ? device : { id: m.micId, label: m.mic };   // the microphone to go back to
      part = { n, mime: type, ext: /webm/.test(type) ? 'webm' : 'ogg', mic: m.mic, micId: m.micId, mics: [m.mic], startedAt: now(), endedAt: null, bytes: 0, chunks: 0 };
      rec.parts.push(part);
      seq = 0;
      rec.beat = now();
      await db.putRec(rec);
      const p = part;
      mr.ondataavailable = (e) => { if (e.data && e.data.size) save(p, e.data); };
      mr.start(cfg.chunkMs);
      await listDevices();
      remember();
    }
    async function endPart() {
      const r = mr, p = part;
      if (r && r.state !== 'inactive') await new Promise((ok) => { r.addEventListener('stop', ok, { once: true }); try { r.stop(); } catch (e) { ok(); } });
      await chain;
      if (stream) stream.getTracks().forEach((t) => t.stop());
      if (src) { try { src.disconnect(); } catch (e) { /* gone */ } src = null; }
      if (p && !p.endedAt) {
        p.endedAt = now();
        await db.putRec(rec);
        try { bc.postMessage({ t: 'part', id: rec.id, n: p.n }); } catch (e) { /* closed */ }
      }
      mr = null;
      stream = null;
    }
    async function roll() { const d = part ? { id: part.micId, label: part.mic } : null; await endPart(); await startPart(d); state = 'recording'; draw(); tell(); }
    async function switchMic(device) {
      if (state !== 'recording' || !device || (part && device.id === part.micId)) return;
      wanted = device;
      if (mode === 'mixed' && ctx && ctx.state === 'running') {
        let s = null;
        try { s = await openMic(device); } catch (e) { error = 'That microphone is not available: ' + ((e && (e.message || e.name)) || e) + '.'; draw(); tell(); return; }
        const old = stream;
        stream = s;
        plug(s);
        watch(s);
        if (old) old.getTracks().forEach((t) => t.stop());
        const m = micOf(s, device);
        part.mic = m.mic;
        part.micId = m.micId;
        part.mics.push(m.mic);
        error = '';
        await db.putRec(rec);
        await listDevices();
        remember();
        draw();
        tell();
        return;
      }
      state = 'switching';
      draw();
      await endPart();
      try { await startPart(device); } catch (e) { await startPart(null); }
      state = 'recording';
      draw();
      tell();
    }
    // ---- a microphone that stops sending sound (CH, 3 Dec 2026: on the PCs the USB microphone sometimes sends nothing on
    // the first recording, and after unplugging and plugging it back in the recording had to be restarted). The
    // microphone is reopened in the same file: after 3 s of nothing at all (every 5 s for three tries, then every 20 s;
    // after three, "unplug it and plug it back in"), when Firefox ends its track (unplugged), and when the microphones
    // change (plugged back in: the one chosen, found by name if its id changed; meanwhile the PC's default one).
    const pickWanted = () => (wanted && (devices.find((d) => d.id === wanted.id) || devices.find((d) => d.label === wanted.label))) || null;
    async function reopen(device) {
      if (mode === 'mixed' && ctx && ctx.state === 'running') {
        const s = await openMic(device);
        const old = stream;
        stream = s;
        plug(s);
        watch(s);
        if (old) old.getTracks().forEach((t) => t.stop());
        const m = micOf(s, device);
        if (m.mic !== part.mic) part.mics.push(m.mic);
        part.mic = m.mic;
        part.micId = m.micId;
        await db.putRec(rec);
        return;
      }
      state = 'switching';
      draw();
      await endPart();
      try { await startPart(device, true); } catch (e) { await startPart(null, true); }
      state = 'recording';
    }
    async function revive(why) {
      if (state !== 'recording' || reviving) return;
      if (why === 'silent' && now() - lastRevive < (tries < 3 ? 5000 : 20000)) return;
      reviving = true;
      lastRevive = now();
      if (why === 'silent') tries += 1;
      try {
        await listDevices();
        await reopen(pickWanted());
        if (error) error = '';
      } catch (e) {
        error = devices.length ? 'The microphone couldn\'t be reopened: ' + ((e && (e.message || e.name)) || e) + '.' : 'No microphone found: plug it back in.';
      } finally {
        reviving = false;
        deadSince = deadSince ? now() : 0;   // a fresh 3 s to hear it
        stuck = tries >= 3;
        draw();
        tell();
      }
    }
    function watch(s) {
      const t = s && s.getAudioTracks()[0];
      if (t && t.addEventListener) t.addEventListener('ended', () => { if (stream === s && state === 'recording') revive('ended').catch(() => {}); });
    }
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', async () => {
      await listDevices();
      if (state === 'recording') {
        const t = stream && stream.getAudioTracks()[0];
        const w = pickWanted();
        if (!t || t.readyState === 'ended' || deadSince || (w && part && w.id !== part.micId)) await revive('devicechange').catch(() => {});
        else { draw(); tell(); }
      }
    });
    const total = () => (rec ? (rec.parts || []).reduce((a, p) => a + ((p.endedAt || now()) - p.startedAt), 0) : 0);
    async function finish(why) {
      if (state !== 'recording') return;
      state = 'finishing';
      draw();
      tell();
      await endPart();
      rec.status = 'finished';
      rec.endedAt = now();
      rec.beat = now();
      if (why) rec.stopped = why;
      await db.putRec(rec);
      state = 'finished';
      levels.fill(0);
      clearInterval(meter);
      draw();
      tell();
      try { bc.postMessage({ t: 'finished', id: rec.id }); } catch (e) { /* closed */ }
      try { if (ctx) ctx.close(); } catch (e) { /* fine */ }
      setTimeout(() => window.close(), 1500);   // Heidi has a window of its own
    }
    // A session left running (CH, 25 Nov 2026: a practitioner may forget to finish): a warning after 75 minutes (some
    // appointments are an hour), finished after two hours (about 14 MB at 16 kbit/s, under the 15.7 MB Halaxy is known to take).
    function guard() {
      if (state !== 'recording') return;
      const t = total();
      const l = t >= cfg.warnMs;
      if (l !== long) { long = l; draw(); tell(); }
      if (t >= cfg.maxMs) finish('Stopped after ' + Math.round(cfg.maxMs / 3600e3) + ' hours.').catch(fail);
    }
    function fail(e) {
      error = 'Microphone not available: ' + ((e && (e.message || e.name)) || e) + '. Close this window and try again.';
      state = 'failed';
      draw();
      tell();
    }

    root.addEventListener('click', (e) => {
      const a = e.target.closest('[data-a]');
      if (!a) return;
      if (a.dataset.a === 'finish') {
        if (cfg.heidi) {
          try {
            const h = window.open('', cfg.heidiName, cfg.heidiWin);   // the Heidi window kept open, or a new one
            if (h && h.location.href === 'about:blank') h.location.href = cfg.heidiUrl;
          } catch (x) { /* already on Heidi (another site): left as it is */ }
        }
        finish().catch(fail);
      }
      if (a.dataset.a === 'level' && ctx) ctx.resume().then(() => draw()).catch(() => {});
    });
    root.addEventListener('change', (e) => {
      const sel = e.target.closest('select.upc-rec-mic');
      if (sel) switchMic({ id: sel.value, label: sel.options[sel.selectedIndex].text }).catch(fail);
    });
    bc.onmessage = (e) => {
      const m = e.data || {};
      if (m.t === 'ping') tell();
      if (m.t === 'cmd' && rec && m.id === rec.id) {
        if (m.do === 'finish') finish().catch(fail);
        if (m.do === 'mic') switchMic(m.device).catch(fail);
      }
    };
    window.addEventListener('beforeunload', (e) => { if (state === 'recording' || state === 'finishing') { e.preventDefault(); e.returnValue = ''; } });
    window.addEventListener('pagehide', () => {
      try { if (mr && mr.state === 'recording') mr.requestData(); } catch (e) { /* closing */ }
      try { bc.postMessage({ t: 'gone', id: rec ? rec.id : cfg.id }); } catch (e) { /* closing */ }
    });
    setInterval(() => { tick(); guard(); tell(); }, 1000);

    (async () => {
      draw();
      rec = await db.rec(cfg.id);
      if (!rec) rec = { id: cfg.id, noteId: cfg.noteId, patientId: cfg.patientId, patient: cfg.patient, practitioner: cfg.practitioner, noteDate: cfg.noteDate, by: cfg.by, startedAt: now(), parts: [], v: cfg.version };
      else ['patient', 'practitioner', 'noteDate'].forEach((k) => { if (!rec[k] && cfg[k]) rec[k] = cfg[k]; });
      rec.status = 'recording';
      rec.endedAt = null;
      rec.beat = now();
      await db.putRec(rec);
      await startPart(cfg.device);
      state = 'recording';
      quietSince = now();
      draw();
      tell();
    })().catch(async (e) => {
      fail(e);
      if (rec && !rec.parts.length) { try { await db.delRec(rec.id); } catch (x) { /* nothing saved */ } }
      else if (rec) { rec.status = 'stopped'; rec.endedAt = rec.beat; try { await db.putRec(rec); } catch (x) { /* fine */ } }
      try { bc.postMessage({ t: 'gone', id: cfg.id }); } catch (x) { /* closed */ }
    });
  }

  // ------------------------------------------------------------------ this PC's recordings, seen from Halaxy

  const db = makeDb(window.indexedDB);
  const bc = typeof BroadcastChannel === 'function' ? new BroadcastChannel(CHANNEL) : null;
  const live = new Map();     // recording id -> its window's last report { ..., at }
  let recs = [];              // from IndexedDB
  const fresh = (s) => !!s && Date.now() - s.at < 4000 && !/^(finished|failed)$/.test(s.status);
  const liveFor = (noteId) => [...live.values()].find((s) => fresh(s) && (!noteId || s.noteId === noteId)) || null;
  const anyLive = () => [...live.values()].find(fresh) || null;
  const upKey = (r, p) => 'up:' + r.id + '|' + p.n;   // the Halaxy copy of each part, per PC (localStorage, not IndexedDB:
  const upOf = (r, p) => store.get(upKey(r, p), { state: 'waiting', tries: 0 });   // the recorder window writes recs)
  // A recording that ran on into the next appointment and was moved there (Finish previous and start this, CH, 16 Dec
  // 2026): cut:<id> { at, before } ends the parts started before 'before' at 'at'; lead:<id> { from, at, before } puts
  // that recording's audio from 'at' (its parts started before 'before') at the start of this one. Kept on this PC.
  const cutOf = (id) => store.get('cut:' + id, null);
  const leadOf = (id) => store.get('lead:' + id, null);
  const lengthOf = (r) => { const c = cutOf(r.id); return (r.parts || []).reduce((a, p) => { const end = p.endedAt || r.beat || Date.now(); return a + Math.max(0, (c && p.startedAt <= c.before ? Math.min(end, c.at) : end) - p.startedAt); }, 0); };
  const forget = (r) => { (r.parts || []).forEach((p) => store.del(upKey(r, p))); store.del('cut:' + r.id); store.del('lead:' + r.id); };

  let recsSig = '';
  async function loadRecs() {
    try { recs = (await db.recs()).sort((a, b) => b.startedAt - a.startedAt); } catch (e) { recs = []; }
    const sig = JSON.stringify(recs);
    if (sig !== recsSig) { recsSig = sig; paint(); }
    return recs;
  }

  // Locks between this PC's Halaxy tabs (localStorage), so one tab uploads or cleans up at a time.
  function lockTake(name, ms) {
    const k = 'lock:' + name, l = store.get(k, null);
    if (l && l.by !== TAB && l.until > Date.now()) return false;
    store.set(k, { by: TAB, until: Date.now() + ms });
    return store.get(k, null).by === TAB;
  }
  const lockFree = (name) => { const l = store.get('lock:' + name, null); if (l && l.by === TAB) store.del('lock:' + name); };
  // One tab at a time, for sure: Firefox's own lock between tabs (CH, 25 Nov 2026: every open tab heard "finished" at
  // once and two attached the same recording; the check-then-write lock above can't stop tabs acting in the same instant).
  // Runs fn only if no other tab holds the lock; else returns undefined.
  async function exclusive(name, fn) {
    if (!(navigator.locks && navigator.locks.request)) return lockTake(name, 10 * 60e3) ? Promise.resolve().then(fn).finally(() => lockFree(name)) : undefined;
    return navigator.locks.request('upc-rec:' + name, { ifAvailable: true }, (l) => (l ? fn() : undefined));
  }
  // A tab still running an older version (opened before an update) leaves the work to the newer one.
  let outdated = false;
  const newer = (a, b) => { const x = String(a).split('.').map(Number), y = String(b).split('.').map(Number); for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) > (y[i] || 0); return false; };

  function tellHealthCheck(e) {
    const message = (e && e.message) || String(e);
    if (!/has changed/.test(message)) return;
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'appointment-recorder.user.js', message }) }));
  }

  // A recording whose window has gone quiet (closed, reloaded, crashed): marked stopped where its last chunk was saved.
  // The recorder window closed while recording (CH, 26 Nov 2026: closed by mistake; Firefox asks first only in a window
  // that has had a click): said at once in Halaxy, with Continue Recording (the same recording, a new part).
  async function stopNow(id) {
    const cur = await db.rec(id);
    if (!cur || cur.status !== 'recording') return cur;
    cur.status = 'stopped';
    cur.endedAt = cur.beat || cur.startedAt;
    (cur.parts || []).forEach((p) => { if (!p.endedAt) p.endedAt = cur.endedAt; });
    await db.putRec(cur);
    return cur;
  }
  async function askContinue(id) {
    if (outdated || document.visibilityState !== 'visible') return;
    await U().sleep(1500);   // the window's last chunk, saved as it closed
    if (live.has(id) && fresh(live.get(id))) return;   // it carries on after all
    await exclusive('gone-ask:' + id, () => new Promise((done) => {
      (async () => {
        if (store.get('goneAsked:' + id, 0)) return done();
        store.set('goneAsked:' + id, Date.now());
        const r = await stopNow(id);
        await loadRecs();
        if (!r) return done();
        const here = !!(noteIds() && noteIds().noteId === r.noteId);
        const dlg = U().ui.dialog({ title: 'Recorder Window Closed', small: true, key: 'upc-rec-gone', onClose: done });
        if (!dlg) return done();
        dlg.body.innerHTML = '<p>' + esc('Recording stopped' + (r.patient ? ': ' + r.patient : '') + '.') + '</p><div class="text-right">' +
          '<button type="button" class="btn btn-outline-primary" data-g="">Leave stopped</button> ' +
          '<button type="button" class="btn btn-primary" data-g="go">' + (here ? 'Continue recording' : 'Open note') + '</button></div>';
        dlg.body.addEventListener('click', (e) => {
          const b = e.target.closest('[data-g]');
          if (!b) return;
          const go = b.getAttribute('data-g') === 'go';
          dlg.close();
          if (!go) return;
          if (here) { const st = stripState(); if (st) startRecording(st); } else location.href = noteUrl(r);
        });
      })().catch((e) => { done(); tellHealthCheck(e); });
    }));
  }
  // The recorder's microphone problem, shown in every Halaxy tab on this PC (0.4.10, CH, 4 Dec 2026: the recorder
  // window sits behind Halaxy, and its warning went unnoticed). Closes itself when sound comes back or the session
  // ends. OK hides it in every tab for a minute; then it comes back if the problem is still there.
  const micSeen = {};
  let micDlg = null;
  function micWarning(m) {
    const show = !!m.problem && m.status === 'recording' && !(micSeen[m.id] && Date.now() - micSeen[m.id] < 60e3);
    if (!show) { if (micDlg && micDlg.id === m.id) { const d = micDlg; micDlg = null; d.close(); } return; }
    if (micDlg) return;
    const dlg = U().ui.dialog({ title: 'Microphone Not Working', key: 'upc-rec-mic', onClose: () => { if (micDlg === holder) { micDlg = null; micSeen[m.id] = Date.now(); try { bc.postMessage({ t: 'mic-seen', id: m.id }); } catch (e) { /* closed */ } } } });
    if (!dlg) return;
    const holder = { id: m.id, close: () => dlg.close() };
    micDlg = holder;
    dlg.body.innerHTML = '<div class="alert alert-danger upc-err">' + esc('The microphone isn\'t picking anything up' + (m.patient ? ' (recording ' + m.patient + ')' : '') + ': unplug it and plug it back in.') + '</div>' +
      '<div class="text-right"><button type="button" class="btn btn-primary" data-upc-close>OK</button></div>';
  }
  // ---- the microphone checked before the session (0.4.11, CH, 4 Dec 2026: most of the subjective is at the start of
  // a session, and on the PCs the USB microphone can come back from a long idle sending nothing). When a clinical note
  // is open in view and nothing is recording on this PC, if the microphone hasn't been checked or used for 10 minutes
  // (shared by the tabs): 2 s of listening in the background; a working microphone always sends a little room noise,
  // so nothing at all means it isn't working. Opening it may wake it: so once more before saying so. Then the
  // "Microphone Not Working" pop-up and the alarm here, with Check Again; a check that hears sound closes it.
  // Can't tell (Firefox not letting the page listen, no microphone permission yet): nothing said.
  // While that pop-up is up (0.4.12, CH, 4 Dec 2026: noticing the microphone back without pressing Check Again): a
  // check as soon as a device is plugged in (1.5 s to settle), and every 20 s in case it comes back by itself; these
  // checks don't sound the alarm again. Heard: the pop-up closes and "Microphone working." shows.
  const notePlay = makeClips();
  let checkDlg = null, checking = false, recheckTimer = null;
  const RECHECK_MS = 20e3;
  function recheck() {
    if (!checkDlg || document.hidden || anyLive()) return;
    micCheck(true, true);
  }
  async function listenOnce() {
    const saved = savedMic();
    const base = { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true };
    let s = null;
    if (saved && saved.id) { try { s = await navigator.mediaDevices.getUserMedia({ audio: Object.assign({ deviceId: { exact: saved.id } }, base) }); } catch (e) { /* the default */ } }
    if (!s) s = await navigator.mediaDevices.getUserMedia({ audio: base });
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    try {
      if (ctx.state === 'suspended') await ctx.resume().catch(() => {});
      if (ctx.state !== 'running') return null;
      const an = ctx.createAnalyser();
      an.fftSize = 2048;
      ctx.createMediaStreamSource(s).connect(an);
      const wave = new Float32Array(an.fftSize);
      await new Promise((r) => setTimeout(r, 500));   // the first moment after opening can be silent
      let peak = 0;
      for (let i = 0; i < 15; i++) {
        an.getFloatTimeDomainData(wave);
        for (let k = 0; k < wave.length; k++) peak = Math.max(peak, Math.abs(wave[k]));
        await new Promise((r) => setTimeout(r, 100));
      }
      return peak >= 1e-7;
    } finally {
      s.getTracks().forEach((t) => t.stop());
      Promise.resolve(ctx.close()).catch(() => {});
    }
  }
  async function micCheck(force, quiet) {
    if (checking || !navigator.mediaDevices || !window.AudioContext) return;
    if (!force && (document.hidden || !noteIds() || anyLive())) return;
    if (!force && Date.now() - (Number(store.get('micChecked', 0)) || 0) < 10 * 60e3) return;
    checking = true;
    try {
      await exclusive('mic-check', async () => {
        store.set('micChecked', Date.now());
        let ok = await listenOnce();
        if (ok === false) { await new Promise((r) => setTimeout(r, 500)); ok = await listenOnce(); }
        if (ok === false) checkWarning(quiet);
        else if (ok && checkDlg) { const d = checkDlg; checkDlg = null; d.close(); U().ui.toast('Microphone working.', { kind: 'success' }); }
      });
    } catch (e) { /* no permission yet or no microphone: Start says so */ } finally { checking = false; }
  }
  function checkWarning(quiet) {
    if (!quiet) notePlay('alarm', 1.6, ALARM(3));
    if (checkDlg) return;
    const dlg = U().ui.dialog({ title: 'Microphone Not Working', key: 'upc-rec-mic-check', onClose: () => { checkDlg = null; clearInterval(recheckTimer); recheckTimer = null; } });
    if (!dlg) return;
    checkDlg = dlg;
    clearInterval(recheckTimer);
    recheckTimer = setInterval(recheck, RECHECK_MS);
    dlg.body.innerHTML = '<div class="alert alert-danger upc-err">The microphone isn\'t picking anything up: unplug it and plug it back in.</div>' +
      '<div class="text-right"><button type="button" class="btn btn-outline-primary" data-upc-close>OK</button> <button type="button" class="btn btn-primary" data-a="mic-again">Check now</button></div>';
    dlg.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a="mic-again"]');
      if (!b) return;
      b.disabled = true;
      b.textContent = 'Checking...';
      micCheck(true).then(() => { if (b.isConnected) { b.disabled = false; b.textContent = 'Check now'; } });
    });
  }
  async function markStopped() {
    for (const r of recs) {
      if (r.status !== 'recording' || live.has(r.id) && fresh(live.get(r.id))) continue;
      if (Date.now() - (r.beat || r.startedAt) < STALE_MS) continue;
      const cur = await db.rec(r.id);
      if (!cur || cur.status !== 'recording' || Date.now() - (cur.beat || cur.startedAt) < STALE_MS) continue;
      cur.status = 'stopped';
      cur.endedAt = cur.beat || cur.startedAt;
      (cur.parts || []).forEach((p) => { if (!p.endedAt) p.endedAt = cur.endedAt; });
      await db.putRec(cur);
    }
  }

  // ------------------------------------------------------------------ copies in Halaxy

  // In Halaxy: who and which note, so a lost session is easy to find (CH, 25 Nov 2026). Downloads (what Heidi sees)
  // carry no names.
  const fileTitle = (r, p) => ['Recording ' + day(r.startedAt) + ' ' + hm(r.startedAt), r.patient, r.practitioner || r.who, 'note ' + r.noteId].filter(Boolean).join(', ') + (p.n > 1 ? ', part ' + p.n : '');
  const fileName = (r, p) => 'recording-' + day(r.startedAt) + '-' + hm(r.startedAt).replace(':', '') + (p && p.n > 1 ? '-part' + p.n : '') + '.' + ((p && p.ext) || 'ogg');
  const fileComments = (r, p) => COMMENT + '; note ' + r.noteId + '; patient ' + r.patientId + '; ' + clock(p.endedAt - p.startedAt) + ', ' + hm(p.startedAt) + ' to ' + hm(p.endedAt);

  let uploading = false;
  async function uploads() {
    if (uploading || !U() || U().http.pausedFor() > 0) return;
    const todo = [];
    recs.forEach((r) => (r.parts || []).forEach((p) => {
      if (!p.endedAt || !p.chunks) return;
      const u = upOf(r, p);
      if (u.state === 'saved') return;
      if (u.state === 'failed' && Date.now() - (u.at || 0) < Math.min(6, u.tries || 1) * 10 * 60e3) return;   // 10, 20 ... 60 minutes apart
      todo.push([r, p]);
    }));
    if (!todo.length || outdated) return;
    await exclusive('upload', async () => {
    uploading = true;
    try {
      for (const [r, p] of todo) {
        if (outdated) break;
        const was = upOf(r, p);
        if (was.state === 'saved' || (was.state === 'saving' && Date.now() - (was.at || 0) < 10 * 60e3 && was.by !== TAB)) continue;   // another tab did it
        store.set(upKey(r, p), Object.assign({}, was, { state: 'saving', at: Date.now(), by: TAB }));
        paint();
        try {
          const title = fileTitle(r, p);
          // Already there (a tab closed half way through last time): not attached twice.
          const have = (await U().orgFiles.list(ORG)).find((f) => new RegExp('\\b' + title.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '(?!,? part)').test(U().clean(f.text)));
          let fileId = have ? have.id : null;
          if (!fileId) {
            const blob = await db.partBlob(r.id, p.n, p.mime);
            fileId = await U().orgFiles.attach(ORG, new File([blob], fileName(r, p), { type: p.mime || 'audio/ogg' }), { title, comments: fileComments(r, p) });
          }
          store.set(upKey(r, p), { state: 'saved', fileId: String(fileId), at: Date.now(), tries: (was.tries || 0) + 1 });
        } catch (e) {
          store.set(upKey(r, p), { state: 'failed', error: (e && e.message) || String(e), at: Date.now(), tries: (was.tries || 0) + 1 });
          tellHealthCheck(e);
        }
        paint();
      }
    } finally {
      uploading = false;
    }
    });
  }

  // Copies in Halaxy older than 2 days, deleted (CH agreed, 25 Nov 2026): only the recorder's own files (title and comment).
  function oldTitle(text) {
    const m = TITLE_RX.exec(String(text || ''));
    if (!m) return false;
    const t = m[1] ? new Date(+m[1], +m[2] - 1, +m[3], +m[7], +m[8]) : new Date(+m[6], MONTHS.indexOf(m[5]), +m[4], +m[7], +m[8]);
    return !isNaN(t) && Date.now() - t.getTime() > KEEP_HALAXY_MS;
  }
  async function removeFile(id) {
    const path = '/file/delete/' + encodeURIComponent(id);
    const { doc } = await U().http.popup(path);
    const link = [...doc.querySelectorAll('a[href]')].find((a) => a.getAttribute('href').split('?')[0].replace(/^.*\/a\/pr\/\d+/, '').startsWith(path + '/'));
    if (!link) throw new (U().Error)('Halaxy\'s Delete file pop-up has changed, so old recordings were not deleted.');
    await U().http.json(link.getAttribute('href').replace(/^.*\/a\/pr\/\d+/, ''));
    if ((await U().orgFiles.list(ORG)).some((f) => f.id === String(id))) throw new (U().Error)('Halaxy still lists a recording after deleting it.');
  }
  async function cleanHalaxy() {
    if (!U() || !U().background.ok()) return;
    if (outdated || !U().background.due(store.get('cleanAt', 0), 6 * 3600e3)) return;
    return exclusive('clean', () => cleanHalaxyNow());
  }
  async function cleanHalaxyNow() {
    if (!U().background.due(store.get('cleanAt', 0), 6 * 3600e3)) return;   // another tab just did it
    store.set('cleanAt', Date.now());
    try {
      const all = await U().orgFiles.list(ORG);
      // The card shows the title; if Halaxy stops showing it there, each file's details are read instead.
      const named = all.some((f) => /\bRecording\b/.test(f.text));
      const look = named ? all.filter((f) => oldTitle(f.text)) : all.slice(0, 60);
      let n = 0;
      for (const f of look) {
        if (n >= 20) break;
        const d = await U().orgFiles.details(f.id);
        if (!oldTitle(d.title) || !String(d.comments).startsWith(COMMENT)) continue;
        await removeFile(f.id);
        n++;
        await U().background.pause(3000, 6000);
      }
    } catch (e) {
      console.warn('[UPC appointment recorder] clean-up', e);
      tellHealthCheck(e);
    }
  }

  // Recordings on this PC older than 14 days, deleted.
  async function cleanLocal() {
    if (!U().background.due(store.get('localCleanAt', 0), 3600e3)) return;
    store.set('localCleanAt', Date.now());
    for (const r of recs) {
      if (r.status === 'recording' || Date.now() - (r.endedAt || r.beat || r.startedAt) < KEEP_LOCAL_MS) continue;
      await db.delRec(r.id);
      forget(r);
    }
    await loadRecs();
  }

  // ------------------------------------------------------------------ recordings in Halaxy from other PCs
  // (CH, 27 Nov 2026: a recording made on one PC wasn't seen on another.) The copies on the recordings organisation,
  // read from its page in one request (each file's card shows its title and comments) and kept for two minutes for every
  // tab on this PC. Only those this PC doesn't have are shown. Send to Heidi, Download and Continue Recording first copy
  // one from Halaxy onto this PC (its parts, as files), then go on as for a recording made here.
  const HX_KEY = 'hxRecs';
  // The card's text runs the title into its date ("note 7004" then "25-Nov-2026"): numbers stop before a date.
  const HX_RX = /Recording (\d{2})-([A-Z][a-z]{2})-(\d{4}) (\d{2}):(\d{2}), (.+?), note (\d+?)(?=\d{2}-[A-Z][a-z]{2}-\d{4}|\D|$)(?:, part (\d+?)(?=\d{2}-[A-Z][a-z]{2}-\d{4}|\D|$))?/;
  const HX_COMMENT_RX = /; note (\d+); patient (\d+); ((?:\d+:)?\d{2}:\d{2}), \d{2}:\d{2} to \d{2}:\d{2}/;
  let hxList = null;
  let hxBusy = null;
  function parseHx(f) {
    const text = String(f.text || '');
    const m = HX_RX.exec(text);
    if (!m || text.indexOf(COMMENT) < 0 || !f.fileUrl) return null;
    const c = HX_COMMENT_RX.exec(text);
    const names = m[6];
    const cut = names.lastIndexOf(', ');
    return { fileId: f.id, fileUrl: f.fileUrl, noteId: c ? c[1] : m[7], n: +(m[8] || 1),
      startedAt: new Date(+m[3], MONTHS.indexOf(m[2]), +m[1], +m[4], +m[5]).getTime(),
      patient: cut > 0 ? names.slice(0, cut) : names, practitioner: cut > 0 ? names.slice(cut + 2) : '',
      patientId: c ? c[2] : '', length: c ? c[3].split(':').map(Number).reduce((a, x) => a * 60 + x, 0) * 1000 : 0 };
  }
  async function halaxyRecs(fresh) {
    const cached = store.get(HX_KEY, null);
    if (!fresh && cached && Date.now() - cached.at < 2 * 60e3) { hxList = cached; return cached.items; }
    if (!U() || U().http.pausedFor() > 0) return (hxList && hxList.items) || [];
    if (hxBusy) return hxBusy;
    hxBusy = U().orgFiles.list(ORG).then((files) => {
      const groups = new Map();
      files.map(parseHx).filter(Boolean).forEach((f) => {
        const k = f.noteId + '|' + f.startedAt;
        const g = groups.get(k) || { id: 'h' + f.noteId + '-' + f.startedAt.toString(36), remote: true, noteId: f.noteId, patientId: f.patientId,
          patient: f.patient, practitioner: f.practitioner, startedAt: f.startedAt, parts: [] };
        if (!g.patientId) g.patientId = f.patientId;
        if (!g.parts.some((x) => x.n === f.n)) g.parts.push({ n: f.n, fileId: f.fileId, fileUrl: f.fileUrl, length: f.length });
        groups.set(k, g);
      });
      const items = [...groups.values()].map((g) => { g.parts.sort((a, b) => a.n - b.n); g.length = g.parts.reduce((a, x) => a + x.length, 0); return g; });
      hxList = { at: Date.now(), items };
      store.set(HX_KEY, hxList);
      return items;
    }).catch((e) => { console.warn('[UPC appointment recorder] Halaxy copies', e); return (hxList && hxList.items) || []; })
      .finally(() => { hxBusy = null; });
    return hxBusy;
  }
  // The same recording: its note, started in the same minute (titles give the minute).
  const sameRec = (r, g) => r.noteId === g.noteId && Math.floor(r.startedAt / 60e3) === Math.floor(g.startedAt / 60e3);
  const remoteOnly = () => ((hxList && hxList.items) || []).filter((g) => !recs.some((r) => sameRec(r, g))).sort((a, b) => b.startedAt - a.startedAt);
  async function importRemote(g) {
    const have = recs.find((r) => sameRec(r, g));
    if (have) return have;
    const busy = U().ui.toast('Getting the recording from Halaxy...', { kind: 'info', ms: 0 });
    try {
      const parts = [];
      let at = g.startedAt;
      for (const p of g.parts) {
        const res = await fetch(p.fileUrl, { credentials: 'same-origin' });
        if (!res.ok) throw new (U().Error)('Halaxy didn\'t give the recording (' + res.status + '). It may have been removed after 2 days.');
        const blob = new Blob([await res.blob()], { type: 'audio/ogg' });
        await db.addChunk(g.id, p.n, 0, blob);
        parts.push({ n: p.n, mime: 'audio/ogg', ext: 'ogg', mics: [], startedAt: at, endedAt: at + p.length, bytes: blob.size, chunks: 1 });
        at += p.length;
      }
      const r = { id: g.id, noteId: g.noteId, patientId: g.patientId, patient: g.patient, practitioner: g.practitioner, noteDate: day(g.startedAt),
        startedAt: g.startedAt, endedAt: at, beat: at, status: 'finished', parts, fromHalaxy: true };
      await db.putRec(r);
      parts.forEach((p, i) => store.set(upKey(r, p), { state: 'saved', fileId: String(g.parts[i].fileId), at: Date.now(), tries: 0 }));   // already in Halaxy
      await loadRecs();
      return recs.find((x) => x.id === r.id) || r;
    } finally { busy.close(); }
  }

  // ------------------------------------------------------------------ downloads

  // One file per recording (CH, 25 Nov 2026: Heidi takes one file per session). A recording in parts (its window was
  // closed and Continue Recording pressed) is joined: each part decoded, end to end, and encoded again as one Ogg Opus
  // file (16 kHz mono, 16 kbit/s) by opus-recorder's encoder, loaded from jsDelivr when first needed.
  let encoderUrl = null;
  async function encoder() {
    if (!encoderUrl) {
      const res = await fetch(ENCODER_URL, { credentials: 'omit' });
      if (!res.ok) throw new (U().Error)('The audio encoder could not be loaded (' + res.status + ').');
      encoderUrl = URL.createObjectURL(new Blob([await res.text()], { type: 'text/javascript' }));
    }
    return new Worker(encoderUrl);
  }
  // The recording's audio as one file: its parts in turn (a cut one ended at the cut), with audio moved from another
  // recording placed by its time. One part, nothing cut or moved: that part as it is.
  async function segmentsOf(r) {
    const cut = cutOf(r.id), lead = leadOf(r.id);
    const segs = [];
    (r.parts || []).filter((p) => p.chunks || p.bytes).forEach((p) => {
      const to = cut && p.startedAt <= cut.before ? cut.at : null;
      if (to == null || to > p.startedAt) segs.push({ id: r.id, p, from: null, to });
    });
    const src = lead ? await db.rec(lead.from) : null;   // deleted from this PC: nothing to move
    if (src) (src.parts || []).filter((p) => (p.chunks || p.bytes) && p.startedAt <= lead.before && (p.endedAt || src.beat || 0) > lead.at)
      .forEach((p) => segs.push({ id: src.id, p, from: lead.at > p.startedAt ? lead.at : null, to: null }));
    return segs.sort((a, b) => (a.from || a.p.startedAt) - (b.from || b.p.startedAt));
  }
  async function joined(r) {
    const segs = await segmentsOf(r);
    if (!segs.length) throw new (U().Error)('Nothing was recorded.');
    if (segs.length === 1 && segs[0].from == null && segs[0].to == null) return db.partBlob(segs[0].id, segs[0].p.n, segs[0].p.mime);
    const span = segs.reduce((a, x) => a + ((x.to || x.p.endedAt || Date.now()) - (x.from || x.p.startedAt)), 0);
    if (span > JOIN_MAX_MS) throw new (U().Error)('This recording is too long to join here.');
    const RATE = 16000, SIZE = 4096;
    const w = await encoder();
    const pages = [];
    let ready, done, fail;
    const isReady = new Promise((ok) => { ready = ok; });
    const isDone = new Promise((ok, no) => { done = ok; fail = no; });
    w.onmessage = (e) => { const d = e.data || {}; if (d.message === 'ready') ready(); else if (d.message === 'page') pages.push(d.page); else if (d.message === 'done') done(); };
    w.onerror = (e) => { fail(new (U().Error)('The audio encoder stopped: ' + (e.message || 'unknown') + '.')); ready(); };
    try {
      w.postMessage({ command: 'init', encoderSampleRate: RATE, originalSampleRate: RATE, numberOfChannels: 1, encoderApplication: 2048, encoderBitRate: 16000, encoderComplexity: 5 });
      await isReady;
      w.postMessage({ command: 'getHeaderPages' });
      for (const x of segs) {
        const blob = await db.partBlob(x.id, x.p.n, x.p.mime);
        const audio = await new OfflineAudioContext(1, RATE, RATE).decodeAudioData(await blob.arrayBuffer());
        const all = audio.getChannelData(0);
        const a = x.from != null ? Math.max(0, Math.round((x.from - x.p.startedAt) / 1000 * RATE)) : 0;
        const b = x.to != null ? Math.min(all.length, Math.round((x.to - x.p.startedAt) / 1000 * RATE)) : all.length;
        const ch = all.subarray(Math.min(a, all.length), Math.max(a, b));
        for (let i = 0; i < ch.length; i += SIZE) {
          const c = new Float32Array(SIZE);
          c.set(ch.subarray(i, i + SIZE));
          w.postMessage({ command: 'encode', buffers: [c] }, [c.buffer]);
        }
      }
      w.postMessage({ command: 'done' });
      await isDone;
    } finally { w.terminate(); }
    return new Blob(pages, { type: 'audio/ogg' });
  }
  async function download(r) {
    const several = (r.parts || []).filter((p) => p.chunks || p.bytes).length > 1 || !!cutOf(r.id) || !!leadOf(r.id);
    const busy = several ? U().ui.toast('Joining the parts into one file...', { kind: 'info', ms: 0 }) : null;
    try {
      const blob = await joined(r);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = fileName(r, null);
      document.body.appendChild(a);
      a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 4000);
    } finally { if (busy) busy.close(); }
  }

  // A recording's copy in Halaxy, as a pill.
  function copyPill(r) {
    const parts = (r.parts || []).filter((p) => p.chunks || p.bytes);
    if (!parts.length) return U().ui.page.pill('Nothing recorded', 'info');
    if (r.status === 'recording') return U().ui.page.pill('Recording', 'info');
    const ups = parts.map((p) => upOf(r, p));
    if (ups.every((u) => u.state === 'saved')) return Date.now() - r.startedAt > KEEP_HALAXY_MS ? U().ui.page.pill('Removed from Halaxy', 'info') : U().ui.page.pill('In Halaxy', 'ok');
    const bad = ups.find((u) => u.state === 'failed');
    if (bad) return '<span title="' + esc(bad.error || '') + '">' + U().ui.page.pill('Not in Halaxy', 'err') + '</span>';
    return U().ui.page.pill(ups.some((u) => u.state === 'saving') ? 'Saving to Halaxy' : 'Waiting', 'wait');
  }

  // ------------------------------------------------------------------ the note page

  const CSS = `
    .upc-rec-strip { margin: 0 0 8px; }
    .upc-rec-row { display: flex; align-items: center; flex-wrap: wrap; gap: 8px 12px; min-height: 38px; }
    .upc-rec .upc-rec-mic { display: inline-block; width: auto; max-width: 260px; }
    .upc-rec-time { display: inline-flex; align-items: center; gap: 4px; font-variant-numeric: tabular-nums; }
    .upc-rec-bars { display: inline-flex; align-items: center; gap: 3px; height: 24px; }
    .upc-rec-bars > span { display: block; width: 4px; height: 4px; border-radius: 2px; transition: height .1s linear; }
    .upc-rec-big { display: flex; flex-direction: column; align-items: center; gap: 8px; margin: 20px 0 16px; }
    .upc-rec-big .upc-rec-bars { height: 76px; gap: 6px; }
    .upc-rec-big .upc-rec-bars > span { width: 8px; border-radius: 4px; }
    .upc-rec-big .upc-rec-time { font-size: 28px; }
    .upc-rec-plan { font-size: 16px; font-weight: 600; min-height: 22px; text-align: center; }
    .upc-rec-plan:empty { display: none; }
    .upc-rec-window { padding: 16px 20px; }
    .upc-rec-body { background: var(--vs-body-bg, #fff); }
    .upc-rec-covered { position: relative; }
    .upc-rec-cover { position: absolute; inset: 0; z-index: 50; display: flex; align-items: flex-start; justify-content: center; padding-top: 48px;
      background: rgba(255, 255, 255, .85); }
    .upc-rec-cover .card-body { display: flex; align-items: center; gap: 16px; }
  `;
  let strip = null, stripKey = '', stripTimer = null, noteSeen = null;
  const takeAsked = new Set();

  function noteIds() {
    const m = location.pathname.match(/\/patient\/(\d+)\/clinical\/category\/note\/id\/(\d+)/) || location.pathname.match(/\/patient\/(\d+)\/clinical\/(\d+)\/?$/);
    return m ? { patientId: m[1], noteId: m[2] } : null;
  }
  function editorHost() {
    const ed = [...document.querySelectorAll('.ck-editor__editable')].find((el) => el.ckeditorInstance);
    return ed ? ed.closest('.ck-editor') : null;
  }
  const savedMic = () => { try { return JSON.parse(localStorage.getItem('upc-rec:mic') || 'null'); } catch (e) { return null; } };
  const savedDevices = () => { try { return JSON.parse(localStorage.getItem('upc-rec:devices') || '[]'); } catch (e) { return []; } };

  function micSelect(devices, selected) {
    const list = devices.length ? devices.slice() : [{ id: '', label: 'Default microphone' }];
    if (selected && selected.id && !list.some((d) => d.id === selected.id)) list.unshift(selected);
    return '<select class="form-control upc-rec-mic" aria-label="Microphone">' + list.map((d) =>
      '<option value="' + esc(d.id) + '"' + (selected && d.id === selected.id ? ' selected' : '') + '>' + esc(d.label) + '</option>').join('') + '</select>';
  }
  const barsHtml = () => '<span class="upc-rec-bars" aria-hidden="true">' + '<span class="bg-success"></span>'.repeat(BARS) + '</span>';

  function stripState() {
    const ids = noteIds();
    if (!ids) return null;
    const mine = liveFor(ids.noteId);
    const other = !mine && anyLive();
    const saved = recs.find((r) => r.noteId === ids.noteId) || null;
    const remote = saved ? null : remoteOnly().find((g) => g.noteId === ids.noteId) || null;
    return { ids, mine, other, saved, remote };
  }
  function renderStrip(force) {
    if (!strip) return;
    const st = stripState();
    if (!st) return;
    const { mine, other, saved, remote } = st;
    const key = JSON.stringify([mine ? [mine.id, mine.status, mine.micId, mine.devices, mine.quiet, mine.ok, mine.error, mine.long, mine.stuck] : null, other ? [other.id, other.status] : null,
      saved ? [saved.id, saved.status, (saved.parts || []).length, copyPill(saved), heidiOf(saved.id), !!saved.heidiNote] : null, remote ? [remote.id, remote.length] : null]);
    coverEditor();
    if (!force && key === stripKey) { timeNow(); return; }
    stripKey = key;
    let h = '<div class="upc-rec-row">';
    if (mine) {
      h += '<span class="upc-rec-time"><i class="icon icon-timer"></i> <span data-upc-rec-time></span></span>' +
        micSelect(mine.devices || savedDevices(), { id: mine.micId, label: mine.mic }) + barsHtml() +
        (mine.stuck ? U().ui.page.pill('No sound from the microphone: unplug it and plug it back in', 'warn') : mine.quiet ? U().ui.page.pill('No sound', 'warn') : '') + (mine.long ? U().ui.page.pill('Still recording after ' + Math.round(REC.warnMs / 60e3) + ' minutes', 'warn') : '') + (!mine.ok && mine.status === 'recording' ? U().ui.page.pill('Level in the recorder window', 'info') : '') +
        '<button type="button" class="btn btn-outline-primary" data-a="finish"' + (mine.status === 'recording' ? '' : ' disabled') + '><i class="icon icon-stop-circle"></i> ' +
        (mine.status === 'finishing' ? 'Finishing...' : 'Finish appointment') + '</button>';
      if (mine.error) h += '</div><div class="alert alert-danger upc-err">' + esc(mine.error) + '</div><div>';
    } else if (other) {
      h += '<span class="text-muted">Another appointment is being recorded on this PC' + (other.patient ? ' (' + esc(other.patient) + ', since ' + esc(hm(other.startedAt)) + ')' : '') + '.</span>' +
        '<button type="button" class="btn btn-outline-primary" data-a="show">Show recorder</button>' +
        (other.status === 'recording' ? '<button type="button" class="btn btn-primary" data-a="takeover"><i class="icon icon-mic"></i> Finish previous and start this</button>' : '');
    } else {
      h += micSelect(savedDevices(), savedMic()) +
        '<button type="button" class="btn btn-primary" data-a="start"><i class="icon icon-mic"></i> ' + ((saved || remote) && Date.now() - (saved || remote).startedAt < CONTINUE_MS ? 'Continue recording' : 'Start appointment') + '</button>';
      if (remote) {
        h += '<span class="text-muted">Recorded ' + esc(clock(remote.length)) + ' on another PC</span>' + U().ui.page.pill('In Halaxy', 'ok') +
          '<button type="button" class="btn btn-outline-primary" data-a="heidi">Send to Heidi</button>' +
          '<button type="button" class="btn btn-outline-primary-light" data-a="download">Download recording</button>';
      }
      if (saved) {
        h += '<span class="text-muted">Recorded ' + esc(clock(lengthOf(saved))) + (saved.status === 'stopped' ? ', stopped at ' + esc(hm(saved.endedAt)) : '') + '</span>' +
          (saved.status === 'stopped' ? U().ui.page.pill('Window closed', 'warn') : '') + copyPill(saved) + heidiBits(saved, 'strip') +
          '<button type="button" class="btn btn-outline-primary-light" data-a="download">Download recording</button>';
      }
    }
    strip.innerHTML = h + '</div>';
    timeNow();
    if (lastLv) drawBars(lastLv);
    // A note for another patient opened while a recording runs on (CH, 16 Dec 2026: a recording left running took in the
    // next session): asked at once, once per recording and note.
    if (other && other.status === 'recording' && other.patientId && String(other.patientId) !== String(st.ids.patientId)) {
      const k = other.id + '|' + st.ids.noteId;
      if (!takeAsked.has(k)) { takeAsked.add(k); offerTakeover(); }
    }
  }
  function timeNow() {
    const el = strip && strip.querySelector('[data-upc-rec-time]');
    const st = el && stripState();
    if (!el || !st || !st.mine) return;
    const r = recs.find((x) => x.id === st.mine.id);
    const done = r ? (r.parts || []).filter((p) => p.endedAt && p.n !== st.mine.part).reduce((a, p) => a + (p.endedAt - p.startedAt), 0) : 0;
    const cur = r && (r.parts || []).find((p) => p.n === st.mine.part);
    el.textContent = clock(done + (cur ? Date.now() - cur.startedAt : Date.now() - st.mine.startedAt));
  }
  let lastLv = null;
  function drawBars(m) {
    if (!strip) return;
    const st = stripState();
    if (!st || !st.mine || st.mine.id !== m.id) return;
    const el = strip.querySelector('.upc-rec-bars');
    if (!el) return;
    const kind = !m.ok ? 'bg-secondary' : m.quiet ? 'bg-warning' : 'bg-success';
    [...el.children].forEach((s, i) => { if (s.className !== kind) s.className = kind; s.style.height = Math.round(4 + (m.lv[i] || 0) * 20) + 'px'; });
  }

  function pendingHere() {
    const ids = noteIds();
    if (!ids || !editor()) return;
    const r = recs.find((x) => x.noteId === ids.noteId && x.heidiNote);
    if (r) insertHeidi(r);
  }
  function ensureStrip() {
    const ids = noteIds();
    const host = ids && editorHost();
    if (!host) { if (strip) { strip.remove(); strip = null; stripKey = ''; } return; }
    if (!strip) {
      strip = document.createElement('div');
      strip.className = 'upc-native upc-rec upc-rec-strip';
      strip.addEventListener('click', onStripClick);
      strip.addEventListener('change', onStripChange);
    }
    if (strip.isConnected && strip.nextElementSibling === host) return;
    if (!noteSeen || noteSeen.noteId !== ids.noteId) noteSeen = { noteId: ids.noteId, at: Date.now() };
    host.parentNode.insertBefore(strip, host);
    renderStrip(true);
    pendingHere();
    // Nothing recorded for this note on this PC: a copy in Halaxy from another PC, if any (one look, shared for 2 minutes)
    loadRecs().then(() => { if (!recs.some((r) => r.noteId === ids.noteId)) halaxyRecs().then(() => renderStrip()); });
  }

  function onStripChange(e) {
    const sel = e.target.closest('select.upc-rec-mic');
    if (!sel) return;
    const device = { id: sel.value, label: sel.options[sel.selectedIndex].text };
    const st = stripState();
    if (st && st.mine) { bc.postMessage({ t: 'cmd', id: st.mine.id, do: 'mic', device }); return; }
    try { localStorage.setItem('upc-rec:mic', JSON.stringify(device)); } catch (x) { /* fine */ }
  }
  function onStripClick(e) {
    const a = e.target.closest('[data-a]');
    if (!a) return;
    const st = stripState();
    if (!st) return;
    if (a.dataset.a === 'start') startRecording(st);
    if (a.dataset.a === 'finish' && st.mine) {
      if (REC.heidi) { try { const w = heidiWindow(); if (w) preOpened = { w, id: st.mine.id, at: Date.now() }; } catch (x) { /* opened later */ } }
      bc.postMessage({ t: 'cmd', id: st.mine.id, do: 'finish' });
    }
    if (a.dataset.a === 'takeover' && st.other) offerTakeover();
    if (a.dataset.a === 'show') { const w = window.open('', WIN); if (w && !(ours(w) && w.__upcRecorder)) w.close(); else if (w) w.focus(); }
    if (st.saved && heidiClick(a, st.saved)) return;
    if (!st.saved && st.remote && heidiClick(a, st.remote)) return;
    if (a.dataset.a === 'download' && (st.saved || st.remote)) {
      (st.saved ? Promise.resolve(st.saved) : importRemote(st.remote)).then(download).catch((x) => U().ui.toast('Not downloaded: ' + (x.message || x), { kind: 'danger' }));
    }
  }

  // Start Appointment: the window is opened straight away (Firefox only allows a pop-up from the click itself).
  // The note's patient, practitioner and date (GET /note/:id; live 25 Nov 2026: patient.name, notePractitionerName or
  // assignedPractitionerName, date.date and date.time as the page shows them). Empty if Halaxy doesn't say.
  async function noteFacts(noteId) {
    try {
      const j = await Promise.race([U().http.json('/note/' + encodeURIComponent(noteId)), new Promise((ok) => setTimeout(() => ok(null), 8000))]);
      if (!j) return {};
      const d = j.date || (j.note && j.note.date) || {};
      return { patient: U().clean((j.patient && j.patient.name) || ''), practitioner: U().clean(j.notePractitionerName || j.assignedPractitionerName || ''),
        noteDate: d.date ? d.date + (d.time ? ' ' + d.time : '') : '' };
    } catch (e) { return {}; }
  }
  // ---- the finish time (CH's design, 3 Dec 2026; heidi-recorder.md "Finish-time chimes"): helps bring a session to
  // an end on time, from the recording's start, without cutting short a patient whose session started late because the
  // practitioner was running behind. Booked length: the calendar entry's end minus its start. Started late (5 minutes or
  // more after the booked start): the patient's fault if Halaxy's Arrived was marked late (core notices that), the
  // practitioner's if marked in time; not marked: the practitioner's if their previous recording on this PC finished
  // after this booked start, else the patient's. Finish by: the booked end (on time, or the patient late); the
  // practitioner late: full time (start plus booked length) if the next booking doesn't clash, else the lost time split,
  // half given back at most 5 minutes (or up to the next booking's start, if that is later; never past full time).
  const rule = (k, d) => { try { return U().settings.def(k) ? U().settings.get(k) : d; } catch (e) { return d; } };
  function finishPlan(p) {
    const late = p.recStart - p.start, full = p.recStart + (p.end - p.start);
    let why = 'on time', by = p.end;
    if (late >= p.lateMs) {
      if (p.arrivedAt != null) why = p.arrivedAt - p.start >= p.lateMs ? 'patient' : 'practitioner';
      else why = p.prevEnd != null && p.prevEnd > p.start ? 'practitioner' : 'patient';
      if (why === 'practitioner') by = p.next == null || p.next >= full ? full : Math.min(full, Math.max(p.end + Math.min(late / 2, p.giveMs), p.next));
    }
    const min = (t) => Math.round(t / 60e3) * 60e3;
    return { by: min(by), full: min(full), why };
  }
  const msOf = (v) => (typeof v === 'number' || /^\d+$/.test(String(v)) ? Number(v) * 1000 : Date.parse(v));
  // The practitioner's appointments today (one calendar read for them alone), this one (this patient's, nearest the
  // recording's start), their next, and what is known of why it started late.
  async function dayAppts(practitioner, at) {
    const pracs = await U().http.json('/lookup/practitioner?clinic=&include_id=&type=');
    const name = U().clean(practitioner || '').toLowerCase();
    const p = (Array.isArray(pracs) ? pracs : []).find((x) => U().clean(x.name || '').toLowerCase() === name);
    const pid = String(p ? p.id : ((window.HkUser || {}).pracID || ''));
    if (!pid) return null;
    const d0 = new Date(at);
    d0.setHours(0, 0, 0, 0);
    const qs = new URLSearchParams({ start: Math.floor(d0.getTime() / 1000), end: Math.floor(d0.getTime() / 1000) + 86400 });
    qs.append('practitioners[0][id]', pid);
    const cal = await U().http.json('/calendar/json?' + qs.toString());
    return ((cal && cal.payload && cal.payload.events) || [])
      .filter((e) => e && e.type === 'appointment' && String(e.practitionerID) === pid && !/cancel|did-not-attend|declined|rejected/i.test(e.appointmentStatus || ''))
      .map((e) => ({ id: e.id, patient: String(e.linkPaGId || ''), start: msOf(e.start), end: msOf(e.end), arrived: /^arrived$/i.test(U().clean(e.appointmentStatus || '')) }));
  }
  // This patient's appointment nearest the time (from 90 minutes before it starts to 30 after it ends).
  const apptAt = (evs, patientId, at) => evs.filter((e) => e.patient === String(patientId) && e.end > e.start && e.start - 90 * 60e3 <= at && at <= e.end + 30 * 60e3)
    .sort((a, b) => Math.abs(a.start - at) - Math.abs(b.start - at))[0] || null;
  async function planFor(facts, recId, recStart) {
    if (!facts.patientId) return null;
    const evs = await dayAppts(facts.practitioner, recStart);
    if (!evs) return null;
    const name = U().clean(facts.practitioner || '').toLowerCase();
    const appt = apptAt(evs, facts.patientId, recStart);
    if (!appt) return null;
    const next = evs.filter((e) => e.id !== appt.id && e.start > appt.start).sort((a, b) => a.start - b.start)[0];
    const seen = U().storage('upc-arrivals:').get('state', null);
    const told = appt.arrived && seen && seen.told ? seen.told[appt.id] : null;
    const mine = (await db.recs()).filter((r) => r.id !== recId && U().clean(r.practitioner || '').toLowerCase() === name && r.startedAt < recStart);
    const ends = mine.map((r) => Math.max(0, ...(r.parts || []).map((x) => x.endedAt || 0))).filter(Boolean);
    const pl = finishPlan({ start: appt.start, end: appt.end, recStart, next: next ? next.start : null, arrivedAt: told || null,
      prevEnd: ends.length ? Math.max(...ends) : null, lateMs: rule('recorder.lateAfter', 5) * 60e3, giveMs: rule('recorder.giveBack', 5) * 60e3 });
    return Object.assign(pl, { sound: rule('recorder.chimes', 'on') === 'on', chimes: [rule('recorder.chimeFirst', 10), rule('recorder.chimeSecond', 5)] });
  }
  // Start Appointment: the window is opened straight away (Firefox only allows a pop-up from the click itself).
  // A window of that name on another site (CH, 25 Nov 2026: up to 0.3.2 the recorder window itself went to Heidi, and one
  // left open stopped Start, as a page can't be written into another site's window): brought back to a blank page of ours.
  const ours = (w) => { try { return !!w.document; } catch (e) { return false; } };
  async function reclaim(w) {
    if (ours(w)) return true;
    try { w.location.href = 'about:blank'; } catch (e) { return false; }
    for (let i = 0; i < 40; i++) {
      await U().sleep(100);
      if (w.closed) return false;
      if (ours(w) && w.document.readyState === 'complete') return true;
    }
    return false;
  }
  async function startRecording(st, opts) {
    try { await startRecordingNow(st, opts); } catch (e) {
      U().ui.toast('The recorder window could not start: ' + (e.message || e), { kind: 'danger', ms: 0 });
      tellHealthCheck(e);
    }
  }
  async function startRecordingNow(st, opts) {
    opts = opts || {};
    const busy = anyLive();
    if (busy && busy.id !== opts.after) { U().ui.toast('Another appointment is being recorded on this PC.', { kind: 'warning' }); return; }
    const w = window.open('', WIN, 'popup=yes,width=540,height=460');
    if (!w) { U().ui.toast('Firefox blocked the recorder window. Allow pop-ups for Halaxy, then press Start Appointment again.', { kind: 'danger', ms: 0 }); return; }
    // Heidi's window opened too, so Heidi loads during the appointment (CH, 26 Nov 2026); an open one is left as it is.
    // A moment after the recorder's, not with it (CH, 1 Dec 2026: two windows opened at once came out each at the
    // other's size on the PCs, with parts left unpainted). Needs pop-ups allowed for Halaxy; otherwise Finish opens it.
    if (REC.heidi) setTimeout(() => { try { heidiWindow(); } catch (e) { /* at Finish */ } }, 1500);
    if (!(await reclaim(w))) { try { w.close(); } catch (e) { /* fine */ } U().ui.toast('Close the other recorder or Heidi window, then press Start Appointment again.', { kind: 'danger', ms: 0 }); return; }
    if (w.__upcRecorder || w.__upcStarting) { w.focus(); return; }   // already recording (its report not seen yet)
    w.__upcStarting = true;
    if (!st.saved && st.remote) {   // made on another PC: copied here first, then carried on as a new part
      try { st = Object.assign({}, st, { saved: await importRemote(st.remote) }); } catch (e) { w.__upcStarting = false; try { w.close(); } catch (x) { /* fine */ } throw e; }
    }
    const prev = st.saved && Date.now() - st.saved.startedAt < CONTINUE_MS && st.saved.status !== 'recording' ? st.saved : null;
    // Carried on after Heidi's step: Finish sends the whole recording again (all its parts as one file) as a new Heidi
    // session, and the note, which now has Heidi's first note, asks Replace, Add Below or Cancel (CH, 2 Dec 2026).
    if (prev) { store.del('heidi:' + prev.id); if (prev.heidiNote) { delete prev.heidiNote; await db.putRec(prev); } }
    const facts = prev && prev.patient ? prev : await noteFacts(st.ids.noteId);
    const cfg = Object.assign({}, REC, { id: prev ? prev.id : 'r' + Date.now().toString(36), noteId: st.ids.noteId, patientId: st.ids.patientId,
      patient: facts.patient || '', practitioner: facts.practitioner || U().user.name(), noteDate: facts.noteDate || '', by: U().user.name(), device: savedMic(),
      noSoundAlarm: rule('recorder.noSoundAlarm', 'on') === 'on' });
    if (opts.lead) store.set('lead:' + cfg.id, opts.lead);
    try {
      if (w.closed) return;
      openRecorder(w, cfg);
      // The finish time, once worked out (continued: from the recording's first start).
      planFor({ practitioner: cfg.practitioner, patientId: cfg.patientId }, cfg.id, prev ? prev.startedAt : Date.now())
        .then((pl) => { if (pl && !w.closed && w.upcRecPlan) w.upcRecPlan(pl); })
        .catch((e) => console.warn('[UPC recorder] finish time', e));
    } catch (e) {
      try { w.close(); } catch (x) { /* fine */ }
      U().ui.toast('The recorder window could not start: ' + (e.message || e), { kind: 'danger', ms: 0 });
    }
  }
  function openRecorder(w, cfg) {
    const d = w.document;
    const links = [...document.querySelectorAll('link[rel~="stylesheet"][href]')].map((l) => '<link rel="stylesheet" href="' + esc(l.href) + '">').join('');
    d.open();
    d.write('<!doctype html><html class="' + esc(document.documentElement.className) + '"><head><meta charset="utf-8"><title>Recording | Halaxy</title>' + links + '</head>' +
      '<body class="' + esc(document.body.className) + ' upc-rec-body"><div id="upc-rec-root" class="upc-native upc-rec upc-rec-window"></div></body></html>');
    d.close();
    [...document.querySelectorAll('style')].forEach((s) => { const c = d.createElement('style'); c.textContent = s.textContent; d.head.appendChild(c); });
    // Reloading the window must not open the note there (two copies of a note overwrite each other): it opens the
    // recordings organisation, which says the recording stopped.
    try { w.history.replaceState(null, '', U().base() + '/organisation/' + ORG + '#' + RELOADED); } catch (e) { /* stays as it is */ }
    const s = d.createElement('script');
    s.textContent = 'const makeDb = ' + makeDb.toString() + ';\nconst makeClips = ' + makeClips.toString() + ';\nconst ALARM = ' + ALARM.toString() + ';\n(' + RECORDER.toString() + ')(' + JSON.stringify(cfg) + ', makeDb);';
    d.head.appendChild(s);
    try { w.focus(); } catch (e) { /* fine */ }
  }

  // ---- Finish previous and start this (CH, 16 Dec 2026: a recording not finished went on into the next session, and
  // Start stays shut while it runs). Asked on the new note: the running recording is finished, and what it took in from
  // the time chosen (the later of the note being opened and this appointment's booked start, as a first guess) is cut
  // from it and put at the start of this appointment's recording, so neither patient's note has the other's session.
  // The cut is kept on this PC with both recordings (cut:/lead:), and made when the recording is joined for Heidi or
  // Download. The new recording starts once the old window has gone (the recorder window has one name).
  function cutDefault(p) {   // { recStart, seen, booked, now }: a first guess, a minute after the recording began at the earliest
    return Math.min(p.now, Math.max(p.recStart + 60e3, p.seen || 0, p.booked || 0));
  }
  async function bookedStart(ids) {
    const facts = await noteFacts(ids.noteId);
    const evs = await dayAppts(facts.practitioner, Date.now());
    const a = evs && apptAt(evs, ids.patientId, Date.now());
    return a ? a.start : null;
  }
  let takeDlg = null;
  function offerTakeover() {
    const st = stripState();
    const other = st && st.other;
    if (takeDlg || !other || other.status !== 'recording') return;
    const dlg = U().ui.dialog({ title: 'Still Recording', key: 'upc-rec-takeover', onClose: () => { takeDlg = null; } });
    if (!dlg) return;
    takeDlg = dlg;
    const first = cutDefault({ recStart: other.startedAt, seen: noteSeen && noteSeen.noteId === st.ids.noteId ? noteSeen.at : Date.now(), now: Date.now() });
    dlg.body.innerHTML = '<p>' + esc(other.patient || 'Another appointment') + ' has been recording since ' + esc(hm(other.startedAt)) + '. Finish it and start recording this appointment?</p>' +
      '<div class="form-group"><label for="upc-rec-cut">Move to this appointment from</label><input type="time" id="upc-rec-cut" class="form-control upc-rec-cut" value="' + hm(first) + '"></div>' +
      '<div class="upc-rec-take-msg"></div>' +
      '<div class="text-right"><button type="button" class="btn btn-outline-primary" data-upc-close>Leave it running</button> <button type="button" class="btn btn-primary" data-a="take">Finish previous and start this</button></div>';
    const input = dlg.body.querySelector('.upc-rec-cut');
    let touched = false;
    input.addEventListener('input', () => { touched = true; });
    input.addEventListener('change', () => { touched = true; });
    try { U().ui.datePicker(input, { enableTime: true, noCalendar: true, dateFormat: 'H:i', altInput: false, time_24hr: true, minDate: null, maxDate: null, defaultDate: hm(first), onChange: () => { touched = true; } }); } catch (e) { /* the plain time box */ }
    bookedStart(st.ids).then((booked) => {
      if (!booked || touched || !input.isConnected) return;
      const v = hm(cutDefault({ recStart: other.startedAt, seen: first, booked, now: Date.now() }));
      if (input._flatpickr) input._flatpickr.setDate(v, false); else input.value = v;
    }).catch(() => { /* the first guess stays */ });
    dlg.body.addEventListener('click', async (e) => {
      const b = e.target.closest('[data-a=take]');
      if (!b) return;
      const msg = dlg.body.querySelector('.upc-rec-take-msg');
      const m = /^(\d{1,2}):(\d{2})/.exec(input.value || '');
      const at = m ? new Date(new Date().setHours(Number(m[1]), Number(m[2]), 0, 0)).getTime() : NaN;
      const now = Date.now();
      if (!(at > other.startedAt && at <= now)) { msg.innerHTML = '<div class="alert alert-danger upc-err">Choose a time between ' + esc(hm(other.startedAt + 60e3)) + ' and ' + esc(hm(now)) + '.</div>'; return; }
      msg.innerHTML = '';
      b.disabled = true;
      b.textContent = 'Finishing...';
      try {
        await takeOver(stripState(), other, at);
        if (takeDlg === dlg) dlg.close();
      } catch (x) {
        msg.innerHTML = '<div class="alert alert-danger upc-err">' + esc(x.message || x) + '</div>';
        b.disabled = false;
        b.textContent = 'Finish previous and start this';
      }
    });
  }
  async function takeOver(st, other, at) {
    if (!st || !st.ids) throw new Error('Open the note again, then press Finish previous and start this.');
    const before = Date.now();
    store.set('cut:' + other.id, { at, before });   // before the finish: every tab sends it to Heidi as soon as it has finished
    bc.postMessage({ t: 'cmd', id: other.id, do: 'finish' });
    let r = null;
    for (let i = 0; i < 80; i++) {
      r = await db.rec(other.id);
      if (r && r.status !== 'recording') break;
      await U().sleep(250);
    }
    if (!r || r.status === 'recording') {
      store.del('cut:' + other.id);
      throw new Error('The previous recording didn\'t finish. Finish it in its window, then press Start appointment.');
    }
    // Its window closes itself a moment after finishing; one still open is closed here, so this one can start.
    for (let i = 0; i < 40; i++) {
      let w = null;
      try { w = window.open('', WIN, 'popup=yes,width=540,height=460'); } catch (e) { /* blocked */ }
      if (!w) break;
      if (!(ours(w) && w.__upcRecorder && w.__upcRecorder.id === other.id)) break;
      try { w.close(); } catch (e) { /* closing */ }
      await U().sleep(250);
    }
    await startRecordingNow(st, { after: other.id, lead: { from: other.id, at, before } });
  }

  // The recorder window reloaded: it is now a Halaxy page, and the recording has stopped.
  function reloaded() {
    if (location.hash !== '#' + RELOADED) return;
    const dlg = U().ui.dialog({ title: 'Recording Stopped', small: true, key: 'upc-rec-reloaded' });
    if (!dlg) return;
    dlg.body.innerHTML = '<div class="alert alert-warning upc-warn">The recording stopped when this window was reloaded. Press Continue Recording on the note to carry on.</div>' +
      '<div class="text-right"><button type="button" class="btn btn-primary" data-a="close">Close window</button></div>';
    dlg.body.addEventListener('click', (e) => { if (e.target.closest('[data-a=close]')) { window.close(); dlg.close(); } });
  }

  // ------------------------------------------------------------------ the Heidi step (stage 2; CH, 25 Nov 2026)

  // After Finish, the recorder window becomes the Heidi window (no extra window) and Halaxy offers it the recording as
  // one file. One tab runs the step (lock heidi:<id>, renewed every 2 seconds, so a closed tab's step shows as stopped).
  // Heidi's note comes back and is kept on this PC (in the recording's record) only until it is in the note: by this
  // tab if it has the note open, by another tab that has it open, or by a new tab opened on the note (CH: the script
  // opens the note and finishes). A note with text asks first: Replace, Add Below or Cancel (CH). The editor is
  // covered from Finish until the note is in, with Cancel. Heidi accounts are shared (CH): no check of who is signed in.
  const HEIDI_ORIGIN = 'https://scribe.heidihealth.com';
  const HEIDI_URL = REC.heidiUrl;
  const HEIDI_WIN = REC.heidiWin;
  const HEIDI_NAME = REC.heidiName;
  let preOpened = null;   // the Heidi window this tab opened at a Finish press
  const HEIDI_MAX_MS = 30 * 60e3;
  const jobs = new Map();       // recording id -> the step this tab runs
  const claims = new Set();     // recordings whose note another tab has open
  const tried = new Set();      // recordings this page has tried to put in
  const lockHeld = (name) => { const l = store.get('lock:' + name, null); return !!l && l.until > Date.now(); };
  // A step under way is alive while its tab runs it or Heidi's window reports (every 15 seconds while it works).
  function heidiOf(id) {
    const h = store.get('heidi:' + id, null);
    if (h && /^(sending|waiting)$/.test(h.state) && !jobs.has(id) && !lockHeld('heidi:' + id) && Date.now() - (h.beat || h.at || 0) > 60e3) {
      return Object.assign({}, h, { state: 'failed', error: 'The Heidi step stopped before Heidi\'s note came back.' });
    }
    return h;
  }
  function setHeidi(id, v) {
    const was = store.get('heidi:' + id, null);
    const next = Object.assign({ at: Date.now(), beat: Date.now() }, v);
    if (was && was.state === next.state && was.text === next.text && was.error === next.error) { store.set('heidi:' + id, Object.assign({}, was, { beat: Date.now() })); return; }
    store.set('heidi:' + id, next);
    paint();
  }
  // Heidi not signed in (CH, 21 Dec 2026): said in the tab that opened the Heidi window (at Start, so it is put right
  // during the appointment) or sent it the recording; closed once signed in.
  let signInDlg = null;
  function heidiSignIn(on, src) {
    if (!on) { if (signInDlg) { const d = signInDlg; signInDlg = null; d.close(); } return; }
    if (signInDlg) return;
    const dlg = U().ui.dialog({ title: 'Heidi Not Signed In', key: 'upc-rec-heidi-signin', onClose: () => { signInDlg = null; } });
    if (!dlg) return;
    signInDlg = dlg;
    dlg.body.innerHTML = '<p>Sign in to Heidi in the Heidi window.</p><div class="text-right"><button type="button" class="btn btn-outline-primary" data-upc-close>OK</button> <button type="button" class="btn btn-primary" data-a="heidi-show">Show Heidi window</button></div>';
    dlg.body.addEventListener('click', (e) => { if (e.target.closest('[data-a=heidi-show]')) { try { src.focus(); } catch (x) { /* closed */ } } });
  }
  // A failed send reaches the health check only if it is still failed 15 minutes later (CH, 21 Dec 2026: Heidi slow
  // or signed out, put right with Send to Heidi, was reported all the same). Kept on the PC, looked at every minute.
  const HC_WAIT_MS = 15 * 60e3;
  function heidiFailed(id, error) {
    setHeidi(id, { state: 'failed', error });
    if (/has changed/.test(error)) { const list = store.get('hcPending', []); list.push({ id, message: error, at: Date.now() }); store.set('hcPending', list.slice(-20)); }
    return false;
  }
  function flushReports() {
    return exclusive('hc-flush', () => {
      const list = store.get('hcPending', []);
      if (!list.length) return;
      const keep = [];
      list.forEach((x) => {
        const h = store.get('heidi:' + x.id, null);
        if (!h || h.state !== 'failed') return;   // sent again since, or cleared
        if (Date.now() - x.at < HC_WAIT_MS) keep.push(x); else tellHealthCheck({ message: x.message });
      });
      store.set('hcPending', keep);
    });
  }
  function endJob(job) {
    clearInterval(job.timer);
    jobs.delete(job.id);
    lockFree('heidi:' + job.id);
  }
  const noteUrl = (r) => U().base() + '/patient/' + r.patientId + '/clinical/category/note/id/' + r.noteId;
  const editor = () => { const el = [...document.querySelectorAll('.ck-editor__editable')].find((x) => x.ckeditorInstance); return el ? el.ckeditorInstance : null; };
  const hereFor = (r) => { const ids = noteIds(); return !!ids && ids.noteId === r.noteId && !!editor(); };

  // w: a window already opened on Heidi by a click (Send to Heidi); otherwise the recorder window is sent there.
  // The Heidi window: a window of its own, opened at Heidi's full size (Firefox keeps a new window's size but may ignore
  // resizing; Heidi draws a narrow window without Upload session audio). An open one (from the Finish press) is reused.
  // The Heidi window this tab opened (at Start), or a new one; one already on Heidi is left as it is (it may be writing
  // another recording's note; recordings queue for it).
  function heidiWindow() {
    const w = window.open('', HEIDI_NAME, HEIDI_WIN);
    if (!w) return null;
    let blank = false;
    try { blank = w.location.href === 'about:blank'; } catch (e) { /* on Heidi */ }
    if (blank) w.location.href = HEIDI_URL;
    return w;
  }
  async function sendToHeidi(r, w) {
    if (!(await exclusive('claim:' + r.id, () => !jobs.has(r.id) && lockTake('heidi:' + r.id, 30e3)))) return false;
    if (!w && preOpened && preOpened.id === r.id && !preOpened.w.closed && Date.now() - preOpened.at < 5 * 60e3) w = preOpened.w;
    preOpened = null;
    const job = { id: r.id, w: w || null, started: Date.now(), wanted: false, timer: null, signIn: false };
    jobs.set(r.id, job);
    setHeidi(r.id, { state: 'sending', text: 'Sending to Heidi' });
    try {
      job.blob = await joined(r);
      job.name = fileName(r, null);
    } catch (e) { endJob(job); return heidiFailed(r.id, 'The recording could not be prepared for Heidi: ' + (e.message || e)); }
    if (!job.w || job.w.closed) {
      try { job.w = heidiWindow(); } catch (e) { endJob(job); return heidiFailed(r.id, 'The Heidi window could not be opened: ' + (e.message || e)); }
      if (!job.w) { endJob(job); return heidiFailed(r.id, 'Firefox blocked the Heidi window. Allow pop-ups for Halaxy, then press Send to Heidi.'); }
    }
    job.timer = setInterval(() => tickJob(job), 2000);
    tickJob(job);
    return true;
  }
  function tickJob(job) {
    lockTake('heidi:' + job.id, 30e3);
    if (!job.w || job.w.closed) { endJob(job); heidiFailed(job.id, 'The Heidi window was closed before Heidi\'s note came back.'); return; }
    // The Heidi window gone quiet for a minute after taking the recording (it reloaded, as signing in to Heidi may do,
    // and forgot it): offered again, and a window that still has it ignores the offer.
    if (job.wanted && Date.now() - (job.heard || job.started) > 60e3) { job.wanted = false; job.heard = Date.now(); }
    if (!job.wanted) {
      try { job.w.postMessage({ upc: 'heidi-offer', id: job.id }, HEIDI_ORIGIN); } catch (e) { /* not on Heidi yet */ }
      if (!job.signIn && Date.now() - job.started > 20e3 && Date.now() - (job.busyAt || 0) > 8e3) {
        job.signIn = true;
        loaderVersion().then((v) => {
          if (job.wanted || !jobs.has(job.id)) return;
          // The loader runs on Heidi's site from 1.5.0; Tampermonkey checks for its updates about once a day (CH, 26 Nov 2026).
          if (v && newer('1.5.0', v)) { cancelHeidi(job.id); heidiFailed(job.id, 'This PC\'s loader (' + v + ') doesn\'t run on Heidi yet. In Tampermonkey choose Utilities, then Check for userscript updates, reload Halaxy, then press Send to Heidi.'); return; }
          setHeidi(job.id, { state: 'sending', text: 'Waiting for the Heidi window (sign in there if Heidi asks)' });
        });
      }
    }
    if (Date.now() - job.started > HEIDI_MAX_MS) {
      endJob(job);
      try { job.w.postMessage({ upc: 'heidi-cancel', id: job.id }, HEIDI_ORIGIN); } catch (e) { /* closed */ }
      setTimeout(() => { try { job.w.close(); } catch (e) { /* fine */ } }, 500);   // stuck for half an hour: a fresh window next time
      heidiFailed(job.id, 'Heidi didn\'t finish within ' + Math.round(HEIDI_MAX_MS / 60e3) + ' minutes.');
    }
  }
  // The loader's version, from its state answer (as Script settings reads it); null if it doesn't answer.
  function loaderVersion() {
    return new Promise((resolve) => {
      const h = (e) => { document.removeEventListener('upc-loader-state', h); try { resolve(JSON.parse(e.detail).version || null); } catch (x) { resolve(null); } };
      document.addEventListener('upc-loader-state', h);
      document.dispatchEvent(new CustomEvent('upc-loader-get'));
      setTimeout(() => { document.removeEventListener('upc-loader-state', h); resolve(null); }, 1500);
    });
  }
  function cancelHeidi(id) {
    const job = jobs.get(id);
    if (job) {
      try { job.w.postMessage({ upc: 'heidi-cancel', id }, HEIDI_ORIGIN); } catch (e) { /* closed */ }
      endJob(job);   // the Heidi window stays open for the next recording
    } else if (bc) bc.postMessage({ t: 'heidi-cancel', id });
    setHeidi(id, { state: 'cancelled' });
  }
  // From Heidi's window: only the tab running the step hands over the recording; any tab of this PC takes Heidi's
  // progress, a failure and the note (the clinician may have moved on in Halaxy since Finish).
  const noted = new Set();
  window.addEventListener('message', async (e) => {
    if (e.origin !== HEIDI_ORIGIN) return;
    const d = e.data;
    if (d && typeof d === 'object' && d.upc === 'heidi-signin') {
      const j = d.id && jobs.get(d.id);
      if (j) j.heard = Date.now();
      heidiSignIn(!!d.on, e.source);
      return;
    }
    if (!d || typeof d !== 'object' || typeof d.upc !== 'string' || !d.id) return;
    const job = jobs.get(d.id);
    if (job && e.source === job.w) job.heard = Date.now();
    // The Heidi window working again (signing in may have reloaded it, so it doesn't say it was signed out): pop-up closed.
    if (d.upc === 'heidi-note' || (d.upc === 'heidi-status' && !/^Sign in to Heidi/.test(String(d.text || '')))) heidiSignIn(false);
    if (d.upc === 'heidi-busy') {   // Heidi's window is on another recording: offered again until it is free
      if (job && e.source === job.w && !job.wanted) { job.busyAt = Date.now(); if (!job.queued) { job.queued = true; setHeidi(job.id, { state: 'sending', text: 'Queued for Heidi' }); } }
      return;
    }
    if (d.upc === 'heidi-want') {
      if (!job || e.source !== job.w || job.wanted) return;
      job.wanted = true;
      job.heard = Date.now();
      job.w.postMessage({ upc: 'heidi-audio', id: job.id, blob: job.blob, name: job.name }, HEIDI_ORIGIN);
      setHeidi(job.id, { state: 'waiting', text: 'Sending to Heidi' });
      return;
    }
    const h = store.get('heidi:' + d.id, null);
    if (h && h.state === 'cancelled') { try { e.source.postMessage({ upc: 'heidi-cancel', id: d.id }, HEIDI_ORIGIN); } catch (x) { /* closed */ } return; }
    if (!job && !(h && /^(sending|waiting|ready)$/.test(h.state))) return;   // only a step under way
    if (d.upc === 'heidi-status') setHeidi(d.id, { state: 'waiting', text: String(d.text || '') });
    if (d.upc === 'heidi-failed') { if (job) endJob(job); heidiFailed(d.id, String(d.error || 'Heidi stopped.')); }
    if (d.upc === 'heidi-note') {
      try { e.source.postMessage({ upc: 'heidi-done', id: d.id }, HEIDI_ORIGIN); } catch (x) { /* closed */ }
      if (job) endJob(job);
      // Each note once (it comes to the sending tab and the opener, maybe the same one). Keyed by the note, not the
      // recording: Continue Recording keeps the recording, and its new note was being taken for the old one and dropped
      // (CH, 3 Dec 2026: Heidi wrote it, Halaxy never got it).
      const nk = d.id + '|' + (d.session || '') + '|' + String(d.markdown || '').length + '|' + String(d.html || '').length;
      if (noted.has(nk)) return;
      noted.add(nk);
      const r = await db.rec(d.id);
      if (!r) return;
      if (!r.heidiNote) {
        r.heidiNote = { markdown: String(d.markdown || ''), html: String(d.html || ''), at: Date.now() };
        r.heidiSession = String(d.session || '');
        await db.putRec(r);
      }
      setHeidi(d.id, { state: 'ready', text: 'Heidi\'s note is ready' });
      await loadRecs();
      if (!outdated) exclusive('deliver:' + d.id, () => { if (lockTake('deliver:' + d.id, 20e3)) return deliver(d.id); });
    }
  });
  // Finished: the tab with the note open starts the step at once, any other a few seconds later if none has.
  async function autoHeidi(id) {
    await loadRecs();
    const r = recs.find((x) => x.id === id);
    if (outdated || !r || heidiOf(id)) return;
    if (!(noteIds() && noteIds().noteId === r.noteId)) await U().sleep(3000);
    if (outdated || heidiOf(id) || lockHeld('heidi:' + id)) return;
    sendToHeidi(r, null);
  }
  async function deliver(id) {
    const r = await db.rec(id);
    if (!r || !r.heidiNote) return;
    if (hereFor(r)) { insertHeidi(r); return; }
    claims.delete(id);
    if (bc) bc.postMessage({ t: 'heidi-ready', id, noteId: r.noteId });
    await U().sleep(1500);
    const h = heidiOf(id) || {};
    if (claims.has(id) || h.state === 'done' || h.state === 'cancelled') return;
    if (!window.open(noteUrl(r), '_blank')) setHeidi(id, { state: 'ready', text: 'Heidi\'s note is ready', error: 'Open the note to add Heidi\'s note (Firefox blocked a new tab).' });
  }

  // Heidi's note as HTML for Halaxy's editor: Heidi's own editor copy (its formatting, as a paste gives), tidied to plain
  // text formatting; else its markdown, line by line.
  function cleanHtml(html) {
    const root = U().htmlDoc('<div>' + html + '</div>').body.firstElementChild;
    const OK = /^(P|BR|STRONG|B|EM|I|U|UL|OL|LI|H1|H2|H3|H4|BLOCKQUOTE)$/;
    const walk = (el) => [...el.children].forEach((c) => {
      walk(c);
      if (OK.test(c.tagName)) [...c.attributes].forEach((a) => c.removeAttribute(a.name)); else c.replaceWith(...c.childNodes);
    });
    walk(root);
    return root.innerHTML.trim();
  }
  function mdHtml(md) {
    const inline = (t) => esc(t).replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>');
    return String(md || '').split(/\r?\n/).map((l) => l.replace(/\s+$/, '')).filter((l) => l.trim())
      .map((l) => { const h = l.match(/^#{1,6}\s+(.*)$/); return '<p>' + (h ? '<strong>' + inline(h[1]) + '</strong>' : inline(l.replace(/^\s*[*•]\s+/, '- '))) + '</p>'; }).join('');
  }
  // Heidi's note as lines (CH, 2 Dec 2026): each line of a paragraph, each list point ("- ", "1. ") and each heading
  // is a line; an empty line is a gap, and every heading but the first has a gap before it. Headings are bold: a
  // short line ending in a colon ("Subjective:", "Past medical history:"), a line that is all bold, or a heading
  // element. Tables and the like are kept whole.
  function noteLines(html) {
    const D = U().htmlDoc('<div>' + html + '</div>');
    const root = D.body.firstElementChild;
    const items = [];
    const allBold = (box) => { const ts = []; const w = D.createTreeWalker(box, 4); while (w.nextNode()) if (w.currentNode.textContent.trim()) ts.push(w.currentNode); return ts.length && ts.every((t) => { for (let e = t.parentNode; e && e !== box; e = e.parentNode) if (/^(STRONG|B)$/.test(e.tagName)) return true; return false; }); };
    const add = (part, head) => {
      const box = D.createElement('div');
      box.innerHTML = part.trim();
      const tx = U().clean(box.textContent.replace(/ /g, ' '));
      if (!tx) { items.push({ gap: true }); return; }
      const isHead = head || (/^[A-Za-z(][^:]{0,40}:$/.test(tx) && tx.split(' ').length <= 5) || (allBold(box) && tx.length < 60);
      items.push({ line: isHead && !allBold(box) ? '<strong>' + box.innerHTML + '</strong>' : box.innerHTML, head: isHead });
    };
    const unwrap = (el) => el.innerHTML.replace(/<\/?p[^>]*>/gi, (m) => (/^<\//.test(m) ? '<br>' : '')).replace(/(<br\s*\/?>\s*)+$/i, '');
    [...root.childNodes].forEach((n) => {
      if (n.nodeType === 3) { if (n.textContent.trim()) add(esc(n.textContent.trim())); return; }
      if (n.nodeType !== 1) return;
      if (/^(P|DIV)$/.test(n.tagName)) { if (!U().clean(n.textContent)) items.push({ gap: true }); else n.innerHTML.split(/<br\s*\/?>/i).forEach((part) => add(part)); return; }
      if (/^H[1-6]$/.test(n.tagName)) { add(n.innerHTML, true); return; }
      if (/^(UL|OL)$/.test(n.tagName)) { [...n.children].filter((li) => li.tagName === 'LI').forEach((li, i) => unwrap(li).split(/<br\s*\/?>/i).forEach((part, j) => add((j ? '' : n.tagName === 'OL' ? (i + 1) + '. ' : '- ') + part))); return; }
      items.push({ block: n.outerHTML });
    });
    const out = [];
    items.forEach((it) => {
      const last = out[out.length - 1];
      if (it.gap) { if (last && !last.gap) out.push(it); return; }
      if (it.head && last && !last.gap) out.push({ gap: true });
      out.push(it);
    });
    while (out.length && out[out.length - 1].gap) out.pop();
    return out;
  }
  // The editor's own single-spaced line (recon 2 Dec 2026): notes made from Dec 2026 use Halaxy's customParagraph,
  // saved as div.ck-customParagraph, where Enter stays single-spaced; older notes have "Single space" in the paragraph
  // menu, div.single-spacing. Found by asking the editor how it reads each.
  function lineClass(ed) {
    for (const [cls, name] of [['ck-customParagraph', 'customParagraph'], ['single-spacing', 'div']]) {
      try {
        const f = ed.data.toModel(ed.data.processor.toView('<div class="' + cls + '">A</div>'));
        const c = f && f.getChild && f.getChild(0);
        if (c && c.name === name) return cls;
      } catch (e) { /* not this kind of editor */ }
    }
    return '';
  }
  // One single-spaced line per line, an empty one for a gap. With no such line in the editor, a section's lines go in
  // one paragraph with line breaks (as typed with Shift+Enter; CH, 26 Nov 2026: a paragraph per line showed
  // double-spaced), a gap or heading starting the next paragraph.
  function singleSpaced(html, cls) {
    const items = noteLines(html);
    if (cls) return items.map((it) => it.block || '<div class="' + cls + '">' + (it.gap ? '&nbsp;' : it.line) + '</div>').join('');
    const out = [];
    let lines = [];
    const flush = () => { if (lines.length) out.push('<p>' + lines.join('<br>') + '</p>'); lines = []; };
    items.forEach((it) => {
      if (it.gap) { flush(); return; }
      if (it.block) { flush(); out.push(it.block); return; }
      if (it.head) flush();
      lines.push(it.line);
    });
    flush();
    return out.join('');
  }
  const noteHtml = (n, ed) => singleSpaced((n.html && cleanHtml(n.html)) || mdHtml(n.markdown), ed ? lineClass(ed) : '');
  const hasText = (ed) => !!U().clean(U().htmlDoc('<div>' + ed.getData() + '</div>').body.textContent.replace(/ /g, ' '));
  function askHow() {
    return new Promise((ok) => {
      let picked = null;
      const dlg = U().ui.dialog({ title: 'Heidi\'s Note', small: true, key: 'upc-rec-heidi-how', onClose: () => ok(picked) });
      if (!dlg) { ok(null); return; }
      dlg.body.innerHTML = '<p>This note already has text.</p><div class="text-right">' +
        '<button type="button" class="btn btn-outline-primary" data-how="">Cancel</button> ' +
        '<button type="button" class="btn btn-outline-primary" data-how="end">Add below</button> ' +
        '<button type="button" class="btn btn-primary" data-how="replace">Replace</button></div>';
      dlg.body.addEventListener('click', (e) => { const b = e.target.closest('[data-how]'); if (!b) return; picked = b.getAttribute('data-how') || null; dlg.close(); });
    });
  }
  // Through the editor, as a paste is (so Halaxy saves it as usual): one change, which the editor's own Undo reverses.
  function putIn(ed, html, how) {
    const frag = ed.data.toModel(ed.data.processor.toView(html));
    ed.model.change((w) => {
      const root = ed.model.document.getRoot();
      if (how === 'replace') w.setSelection(w.createRangeIn(root)); else w.setSelection(root, 'end');
      ed.model.insertContent(frag);
    });
  }
  async function dropNote(r, state, extra) {
    delete r.heidiNote;
    await db.putRec(r);
    setHeidi(r.id, Object.assign({ state }, extra || {}));
    await loadRecs();
  }
  // Tried once per note (its arrival time), not per recording: see noted.
  const triedKey = (r) => r.id + '|' + ((r.heidiNote && r.heidiNote.at) || '');
  async function insertHeidi(r) {
    const k = triedKey(r);
    if (tried.has(k)) return;
    tried.add(k);
    const ran = await exclusive('insert:' + r.id, () => insertHeidiNow(r).then(() => true));
    if (!ran) tried.delete(k);   // another tab has it
  }
  async function insertHeidiNow(r) {
    try {
      const ed = editor();
      const cur = await db.rec(r.id);
      if (!ed || !cur || !cur.heidiNote) return;
      if (ed.isReadOnly) {
        tried.delete(triedKey(r));
        setHeidi(r.id, { state: 'ready', text: 'Heidi\'s note is ready', error: 'The note is published, so Heidi\'s note can\'t go in. Revert it to draft, then press Add Heidi\'s Note.' });
        return;
      }
      const html = noteHtml(cur.heidiNote, ed);
      if (!html) { await dropNote(cur, 'failed', { error: 'Heidi\'s note came back empty.' }); return; }
      let how = 'replace';   // an empty note: nothing above Heidi's note
      if (hasText(ed)) {
        how = await askHow();
        if (!how) { await dropNote(cur, 'cancelled'); return; }
      }
      putIn(ed, html, how);
      await dropNote(cur, 'done');
      U().ui.toast('Heidi\'s note added.', { ms: 30000, action: { label: 'Undo', fn: () => { try { ed.execute('undo'); } catch (e) { /* nothing to undo */ } } } });
    } catch (e) {
      tried.delete(triedKey(r));
      setHeidi(r.id, { state: 'ready', text: 'Heidi\'s note is ready', error: 'Heidi\'s note couldn\'t go in: ' + (e.message || e) });
      tellHealthCheck(e);
    }
  }

  // The editor covered from Finish until Heidi's note is in, with Cancel (as Portal fill covers the portals).
  function coverEditor() {
    const host = editorHost();
    const st = stripState();
    const r = st && !st.mine && st.saved;
    const h = r && heidiOf(r.id);
    const on = !!h && /^(sending|waiting)$/.test(h.state);
    let c = host && host.querySelector(':scope > .upc-rec-cover');
    if (!on) { if (c) c.remove(); if (host) host.classList.remove('upc-rec-covered'); return; }
    if (!c) {
      host.classList.add('upc-rec-covered');
      c = document.createElement('div');
      c.className = 'upc-native upc-rec-cover';
      c.innerHTML = '<div class="card"><div class="card-body"><div class="upc-rec-cover-text"></div><button type="button" class="btn btn-outline-primary" data-a="heidi-cancel">Cancel</button></div></div>';
      c.addEventListener('click', (e) => { if (e.target.closest('[data-a=heidi-cancel]')) cancelHeidi(r.id); });
      host.appendChild(c);
    }
    const t = c.querySelector('.upc-rec-cover-text');
    const text = h.text || 'Sending to Heidi';
    if (t.textContent !== text) t.textContent = text;
  }
  // The Heidi step on the strip and Recordings.
  function heidiBits(r, where) {
    const h = heidiOf(r.id);
    const P = U().ui.page.pill;
    const send = '<button type="button" class="btn btn-outline-primary' + (where === 'page' ? '-light' : '') + '" data-a="heidi">Send to Heidi</button>';
    if (r.status === 'recording' || !(r.parts || []).some((p) => p.chunks || p.bytes)) return '';
    if (!h) return send;
    if (/^(sending|waiting)$/.test(h.state)) return P(h.text || 'Sending to Heidi', 'wait');
    if (h.state === 'ready') return '<button type="button" class="btn btn-primary" data-a="heidi-add">Add Heidi\'s Note</button>' + (h.error && where === 'strip' ? '<span class="text-muted">' + esc(h.error) + '</span>' : '');
    if (h.state === 'done') return P('Heidi\'s note added', 'ok');
    if (h.state === 'failed') return '<span title="' + esc(h.error || '') + '">' + P('No Note from Heidi', 'err') + '</span>' + (where === 'strip' && h.error ? '<span class="text-muted">' + esc(h.error) + '</span>' : '') + send;
    return send;
  }
  function heidiClick(a, r) {
    if (a.dataset.a === 'heidi') {
      let w = null;
      try { w = heidiWindow(); } catch (e) { /* said below */ }   // from the click itself, so Firefox allows it
      if (!w) { U().ui.toast('Firefox blocked the Heidi window. Allow pop-ups for Halaxy, then press Send to Heidi again.', { kind: 'danger', ms: 0 }); return true; }
      if (r.remote) {   // in Halaxy from another PC: copied here first
        importRemote(r).then((loc) => { store.del('heidi:' + loc.id); sendToHeidi(loc, w); })
          .catch((x) => { try { w.close(); } catch (y) { /* fine */ } U().ui.toast('Not sent to Heidi: ' + (x.message || x), { kind: 'danger', ms: 0 }); });
        return true;
      }
      store.del('heidi:' + r.id);
      sendToHeidi(r, w);
      return true;
    }
    if (a.dataset.a === 'heidi-add') {
      if (hereFor(r)) { tried.delete(triedKey(r)); insertHeidi(r); } else window.open(noteUrl(r), '_blank');
      return true;
    }
    return false;
  }

  // ------------------------------------------------------------------ Patients > Recordings

  const page = { unmount: null, root: null };
  function renderPage() {
    const root = page.root;
    if (!root) return;
    const base = U().base();
    const rows = recs.map((r) => '<tr data-upc-id="' + esc(r.id) + '"><td data-sort="' + r.startedAt + '">' + esc(day(r.startedAt) + ' ' + hm(r.startedAt)) + '</td>' +
      '<td>' + esc(clock(lengthOf(r))) + (r.status === 'stopped' ? ' ' + U().ui.page.pill('Window closed', 'warn') : '') + '</td><td>' + esc(r.patient || '') + '</td><td>' + esc(r.practitioner || r.who || '') + '</td>' +
      '<td><a href="' + esc(base + '/patient/' + r.patientId + '/clinical/category/note/id/' + r.noteId) + '">' + esc(r.noteDate ? r.noteDate.split(' ')[0] : 'Open note') + '</a></td>' +
      '<td>' + copyPill(r) + '</td><td>' + heidiBits(r, 'page') + '</td><td data-sort="' + (r.startedAt + KEEP_LOCAL_MS) + '">' + esc(day((r.endedAt || r.startedAt) + KEEP_LOCAL_MS)) + '</td>' +
      '<td class="text-nowrap">' + (r.status === 'recording' ? '' : '<button type="button" class="btn btn-outline-primary-light" data-a="download">Download</button> ' +
        '<button type="button" class="btn btn-outline-primary-light" data-a="delete">Delete</button>') + '</td></tr>').join('');
    const others = remoteOnly();
    const orows = others.map((g) => '<tr data-upc-hx="' + esc(g.id) + '"><td data-sort="' + g.startedAt + '">' + esc(day(g.startedAt) + ' ' + hm(g.startedAt)) + '</td>' +
      '<td>' + esc(clock(g.length)) + '</td><td>' + esc(g.patient) + '</td><td>' + esc(g.practitioner) + '</td>' +
      '<td>' + (g.patientId ? '<a href="' + esc(base + '/patient/' + g.patientId + '/clinical/category/note/id/' + g.noteId) + '">' + esc(day(g.startedAt)) + '</a>' : esc(day(g.startedAt))) + '</td>' +
      '<td data-sort="' + (g.startedAt + KEEP_HALAXY_MS) + '">' + esc(day(g.startedAt + KEEP_HALAXY_MS)) + '</td>' +
      '<td class="text-nowrap"><button type="button" class="btn btn-outline-primary-light" data-a="download">Download</button> ' +
      '<button type="button" class="btn btn-outline-primary-light" data-a="heidi">Send to Heidi</button></td></tr>').join('');
    root.innerHTML = '<div class="upc-rec">' + U().ui.page.bar('Recordings', '', '') +
      U().ui.page.card('Recordings on This PC', recs.length, '', '<table class="table table-striped table-bordered w-100 m-0" data-upc-list="upc-recordings"><thead><tr><th>Recorded</th><th>Length</th><th>Patient</th><th>Practitioner</th><th>Note</th><th>Copy in Halaxy</th><th>Heidi</th><th>Kept Until</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>') +
      (!hxList ? '<div class="card"><div class="card-header"><h2>In Halaxy From Other PCs</h2></div><div class="card-body"><p class="text-muted m-0">Checking...</p></div></div>' : U().ui.page.card('In Halaxy From Other PCs', others.length, '',
        '<table class="table table-striped table-bordered w-100 m-0" data-upc-list="upc-recordings-hx"><thead><tr><th>Recorded</th><th>Length</th><th>Patient</th><th>Practitioner</th><th>Note</th><th>Kept Until</th><th></th></tr></thead><tbody>' + orows + '</tbody></table>')) +
      '<p class="text-muted">Kept on this PC for 14 days; copies in Halaxy for 2 days.</p></div>';
    U().ui.list.enhance(root, { auto: true });
  }
  function onPageClick(e) {
    const a = e.target.closest('[data-a]');
    const hx = a && a.closest('tr[data-upc-hx]');
    const g = hx && remoteOnly().find((x) => x.id === hx.getAttribute('data-upc-hx'));
    if (g) {
      if (heidiClick(a, g)) return;
      if (a.dataset.a === 'download') importRemote(g).then(download).catch((x) => U().ui.toast('Not downloaded: ' + (x.message || x), { kind: 'danger' }));
      return;
    }
    const tr = a && a.closest('tr[data-upc-id]');
    const r = tr && recs.find((x) => x.id === tr.getAttribute('data-upc-id'));
    if (!r) return;
    if (heidiClick(a, r)) return;
    if (a.dataset.a === 'download') download(r).catch((x) => U().ui.toast('Not downloaded: ' + (x.message || x), { kind: 'danger' }));
    if (a.dataset.a === 'delete') {
      const dlg = U().ui.dialog({ title: 'Delete Recording', small: true, key: 'upc-rec-delete' });
      if (!dlg) return;
      const ups = (r.parts || []).map((p) => upOf(r, p));
      const inHalaxy = ups.length && ups.every((u) => u.state === 'saved') && Date.now() - r.startedAt < KEEP_HALAXY_MS;
      dlg.body.innerHTML = '<p>Delete the recording of ' + esc(day(r.startedAt) + ' ' + hm(r.startedAt)) + ' (' + esc(clock(lengthOf(r))) + ') from this PC?' +
        (inHalaxy ? ' Its copy in Halaxy stays until ' + esc(day(r.startedAt + KEEP_HALAXY_MS)) + '.' : '') + '</p>' +
        '<div class="text-right"><button type="button" class="btn btn-outline-primary" data-upc-close>Cancel</button> <button type="button" class="btn btn-primary" data-a="yes">Delete</button></div>';
      dlg.body.addEventListener('click', async (ev) => {
        if (!ev.target.closest('[data-a=yes]')) return;
        dlg.close();
        await db.delRec(r.id);
        forget(r);
        await loadRecs();
      });
    }
  }
  function mountPage() {
    if (page.unmount) return;
    U().ui.nativeStyles();
    page.root = document.createElement('div');
    page.root.className = 'upc-native';
    page.root.addEventListener('click', onPageClick);
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (U().ui.help) U().ui.help.set('Recordings', [
      "<h6>What This Page Is For</h6>",
      "<p>The sessions recorded with <b>Start appointment</b> on a clinical note. Recordings are saved on the PC that made them, every few seconds, and a copy goes to Halaxy for 2 days so another PC can pick it up.</p>",
      "<h6>The Cards</h6>",
      "<dl><dt>Recordings on This PC</dt><dd>Each with the patient, practitioner, length, its note, whether its copy is in Halaxy, Heidi, and until when it is kept.</dd><dt>In Halaxy From Other PCs</dt><dd>Copies made on other PCs in the last 2 days.</dd></dl>",
      "<h6>How to Use It</h6>",
      "<p>From a recording's row: open its note, <b>Download</b> it, <b>Send to Heidi</b>, or <b>Delete</b> it. Recordings are kept 14 days, then deleted.</p>",
      "<h6>A Recording Left Running</h6>",
      "<p>If a recording is still running when another patient's note is opened, the note asks whether to finish it and start recording the new appointment (<b>Finish previous and start this</b>, also on the note). Everything recorded after the time chosen moves from the old recording to the start of the new one, so each patient's note gets only their own session. The move is kept on the PC that made the recordings.</p>",
    ].join(''));
    page.unmount = U().ui.mountPage('Recordings', page.root, MENU_CLS);
    renderPage();
    loadRecs().then(renderPage);
    halaxyRecs(true).then(renderPage);
  }
  function unmountPage() { if (page.unmount) { page.unmount(); page.unmount = null; page.root = null; } }
  const route = () => (location.hash === '#' + ROUTE ? mountPage() : unmountPage());

  function paint() { renderStrip(); renderPage(); pendingHere(); }

  // ------------------------------------------------------------------ start

  async function housekeeping() {
    await loadRecs();
    await markStopped();
    await loadRecs();
    uploads().catch((e) => console.warn('[UPC appointment recorder] upload', e));
    cleanLocal().catch((e) => console.warn('[UPC appointment recorder] local clean-up', e));
    cleanHalaxy();
  }

  function start() {
    if (!U()) { console.error('[UPC appointment recorder] needs the core library'); return; }
    if (!window.indexedDB) return;
    if (!document.getElementById('upc-appointment-recorder-css')) {
      const st = document.createElement('style');
      st.id = 'upc-appointment-recorder-css';
      st.textContent = CSS;
      document.head.appendChild(st);
    }
    U().ui.nativeStyles();
    if (bc) {
      bc.onmessage = (e) => {
        const m = e.data || {};
        if (m.t === 'st') {
          const was = live.get(m.id);
          live.set(m.id, Object.assign({ at: Date.now() }, m));
          micWarning(m);
          if (!was || was.status !== m.status || was.part !== m.part) loadRecs(); else renderStrip();
        }
        if (m.t === 'lv') { lastLv = m; drawBars(m); }
        if (m.t === 'ver') { if (newer(m.v, VERSION)) outdated = true; else if (newer(VERSION, m.v)) bc.postMessage({ t: 'ver', v: VERSION }); }
        if (m.t === 'mic-seen') micSeen[m.id] = Date.now();
        if (m.t === 'finished' || m.t === 'gone') micWarning({ id: m.id, problem: false });
        if (m.t === 'st' && m.status === 'recording' && !m.problem) store.set('micChecked', Date.now());   // in use and hearing
        if (m.t === 'part' || m.t === 'finished') loadRecs().then(() => uploads());
        if (m.t === 'finished') autoHeidi(m.id);
        if (m.t === 'heidi-cancel' && jobs.has(m.id)) cancelHeidi(m.id);
        if (m.t === 'heidi-claim') claims.add(m.id);
        if (m.t === 'heidi-ready') loadRecs().then(() => { const r = recs.find((x) => x.id === m.id); if (r && hereFor(r)) { bc.postMessage({ t: 'heidi-claim', id: m.id }); insertHeidi(r); } });
        if (m.t === 'gone') {
          const s = live.get(m.id);
          const was = !!(s && s.status === 'recording' && fresh(s));
          if (s) s.at = 0;
          setTimeout(() => housekeeping(), STALE_MS + 1000);
          loadRecs();
          if (was) askContinue(m.id);
        }
      };
      bc.postMessage({ t: 'ping' });
      bc.postMessage({ t: 'ver', v: VERSION });
    }
    setTimeout(() => micCheck(false), 3000);   // after the tabs have said what is recording
    document.addEventListener('visibilitychange', () => { if (!document.hidden) setTimeout(() => (checkDlg ? recheck() : micCheck(false)), 1000); });
    if (navigator.mediaDevices && navigator.mediaDevices.addEventListener) navigator.mediaDevices.addEventListener('devicechange', () => { if (checkDlg) setTimeout(recheck, 1500); });
    setInterval(() => micCheck(false), 60e3);   // a note opened within the page
    U().ui.ensureMenuItem('Recordings', (section) => {
      const list = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^patient list$/i.test(U().clean(a.textContent)));
      return (list ? list.getAttribute('href').split('#')[0] : U().base() + '/patient/') + '#' + ROUTE;
    }, MENU_CLS, /^patients?$/i);
    window.addEventListener('hashchange', route);
    window.addEventListener('storage', (e) => { if (e.key && (e.key.startsWith(KEY + 'up:') || e.key.startsWith(KEY + 'heidi:'))) paint(); });
    new MutationObserver(() => { if (!stripTimer) stripTimer = setTimeout(() => { stripTimer = null; ensureStrip(); }, 200); }).observe(document.body, { childList: true, subtree: true });
    setInterval(() => { timeNow(); if (strip) renderStrip(); }, 1000);
    setInterval(() => housekeeping().catch(() => {}), 15e3);
    setInterval(() => { Promise.resolve(flushReports()).catch(() => {}); }, 60e3);
    ensureStrip();
    route();
    reloaded();
    housekeeping().catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.upcAppointmentRecorder = { version: VERSION, outdated: () => outdated, micCheck, finishPlan, cutDefault, segmentsOf, lengthOf, flushReports, singleSpaced, noteLines, lineClass, noteHtml, halaxyRecs, remoteOnly, db, loadRecs, housekeeping, uploads, cleanHalaxy, cleanLocal, fileTitle, fileName, joined, live, heidiOf, sendToHeidi, mdHtml, cleanHtml };
})();
