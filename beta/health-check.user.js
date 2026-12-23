// ==UserScript==
// @name         UPC System: Health check (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      1.1.85
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/health-check.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/health-check.user.js
// @description  Checks that what the clinic's scripts rely on in Halaxy is still there, notices Halaxy updates, and collects script errors. Shows a small notice only when something needs looking at, and only to Carl Healy. Read-only.
// @match        https://*.halaxy.com/a/*
// @run-at       document-start
// @grant        none
// @noframes
// ==/UserScript==

/*
 * What it checks
 * - Page checks, on the pages where each script works: Halaxy's own code and page
 *   elements that our scripts use (calendar, invoice pages, reports, editors, layout).
 * - Data checks, once a day per PC and straight after a Halaxy update: the fields
 *   Outstanding Actions reads from the calendar, fee list and patient invoices, and
 *   any appointment or note status it doesn't know.
 * - Errors thrown by any of our scripts, and problems the loader had fetching updates.
 * - Halaxy's version (from its file paths), so an update is noted with its date.
 *
 * Results are kept in this browser. Nothing is sent anywhere. "Copy details" copies
 * structure only: field names, statuses and error messages, no patient details.
 */

(function () {
  'use strict';
  if (window.__hxHealth) return;
  window.__hxHealth = true;

  const VERSION = '1.1.85';
  const KEY = 'upc-health:';
  const DATA_EVERY_HOURS = 24;
  const ERRORS_KEEP_HOURS = 24;

  // Shown names (the part after "UPC <Group>: "). Old file names stay while stable still has them.
  const NAMES = {
    // System
    'core.user.js': 'Core library', 'health-check.user.js': 'Health check', 'script-settings.user.js': 'Script settings',
    'block-reporting.user.js': 'Block reporting to Halaxy', 'block-error-reporting.user.js': 'Block reporting to Halaxy',
    // Billing
    'invoice-funder.user.js': 'Invoice Funder', 'ready-to-bill.user.js': 'Ready to bill', 'portal-fill.user.js': 'Portal fill', 'remittances.user.js': 'Remittances', 'accounts.user.js': 'Accounts',
    'rebate-sync.user.js': 'Rebate sync', 'bank-statement.user.js': 'Bank statement', 'insurer-payments-due.user.js': 'Insurer payments due', 'charge-excess.user.js': 'Schedule excess', 'packages.user.js': 'Packages', 'authorisations.user.js': 'Authorisations',
    // Patients
    'patient-statuses.user.js': 'Patient statuses', 'open-ended-patients.user.js': 'Open-ended recalls', 'missing-details.user.js': 'Missing details', 'patient-forms.user.js': 'Patient forms', 'old-balances.user.js': 'Unpaid self-funded invoices', 'accounts-overview.user.js': 'Accounts overview', 'record-retention.user.js': 'Record retention', 'cards-on-file.user.js': 'Cards on file', 'stored-cards.user.js': 'Cards on file',
    'review-requests.user.js': 'Review requests', 'appointment-recorder.user.js': 'Appointment recorder', 'dictation.user.js': 'Dictation',
    'feedback-alerts.user.js': 'Feedback alerts',
    // Calendar
    'calendar-controls.user.js': 'Calendar controls', 'outstanding-actions.user.js': 'Outstanding actions', 'task-stamps.user.js': 'Task stamps', 'appointment-reminders.user.js': 'Appointment reminders', 'to-do.user.js': 'To do', 'arrived-button.user.js': 'Arrived button', 'booking-fee.user.js': 'Booking fee',
    'alerts.user.js': 'Alerts', 'forecourt-lights.user.js': 'Forecourt lights',
    // Look
    'branding.user.js': 'Branding', 'mobile-layout.user.js': 'Mobile layout', 'text-boxes.user.js': 'Auto-expanding text boxes',
    'toast-alerts.user.js': 'Toast alerts', 'email-html.user.js': 'HTML source for emails',
    // Old file names (stable, until promoted) and retired scripts
    'bill-funder.user.js': 'Invoice Funder', 'funder-chaser.user.js': 'Insurer payments due', 'check-ins.user.js': 'Open-ended recalls',
    'survey-feedback.user.js': 'Feedback alerts', 'halaxy-mobile.user.js': 'Mobile layout', 'textarea-autogrow.user.js': 'Auto-expanding text boxes',
    'email-html-source.user.js': 'HTML source for emails', 'custom-reports.user.js': 'Custom Reports', 'arrival-chime.user.js': 'Arrival chime',
    'chat-alert.user.js': 'Chat alert',
  };
  // Same rule as Outstanding Actions: these appointment statuses mean "not attended".
  const NOT_ATTENDED = /cancel|did-not-attend|dna|reject|declin|reschedul|wait|pending/;
  const KNOWN_ATTENDED = /^(booked|confirmed|arrived|attended|check-response)$/;

  const store = {
    get(k, d) { try { const v = localStorage.getItem(KEY + k); return v === null ? d : JSON.parse(v); } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(KEY + k, JSON.stringify(v)); } catch (e) { /* storage blocked */ } },
  };
  // Save one result. Read and written in one step, so several Halaxy tabs checking at the
  // same time can't overwrite each other's results.
  // A request that never reached Halaxy (the network dropped, or the page was left while it ran: Firefox's
  // "NetworkError when attempting to fetch resource.") says nothing about Halaxy changing: the last result stands and
  // the check runs again next time (CH's notice, 23 Nov 2026). An old result of that kind is dropped.
  const NETWORK = /NetworkError|Failed to fetch|Load failed|network error|aborted/i;
  const onlyNetwork = (v) => !!v && Array.isArray(v.problems) && v.problems.length > 0 && v.problems.every((x) => NETWORK.test(String(x)));
  function saveResult(id, value) {
    const all = store.get('results', {});
    if (onlyNetwork(value)) { if (onlyNetwork(all[id])) { delete all[id]; store.set('results', all); } return; }
    all[id] = value;
    store.set('results', all);
  }
  (() => { const all = store.get('results', {}); const bad = Object.keys(all).filter((k) => onlyNetwork(all[k])); if (bad.length) { bad.forEach((k) => delete all[k]); store.set('results', all); } })();
  const group = () => (location.pathname.match(/\/a\/pr\/(\d+)\//) || [])[1];
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

  // Who sees it (CH, 11 Nov 2026: "just show health check on my account"). The checks and error
  // collection still run for everyone: results stay on this PC, so they show when CH signs in here.
  const SHOW_TO = ['Carl Healy'];
  function signedInAs() {
    try {
      const h = window.HkUser || {};
      const named = String(h.pracName || (h.CalendarDefault || {}).pracName || '').trim();
      if (named) return named;
    } catch (e) { /* fall back to the account menu */ }
    // The name alone: since Halaxy's new look (8 Dec 2026) the account button also holds the initials ("CH"), and its
    // text read "CHCarl Healy" (CH, 16 Dec 2026: To do showed no tasks for me until Check now).
    const btn = document.getElementById('user-select-user-name') || document.getElementById('activeUser');
    return btn ? btn.textContent.replace(/\s+/g, ' ').trim() : '';
  }
  // Shown only to the people named. Nobody signed in (the log-in page), or the name not read yet: hidden. Only if a
  // signed-in page (side menu) still has no readable name 20 s after loading is it shown, as Halaxy may have changed.
  const LOADED = Date.now();
  function shown() {
    const who = signedInAs().toLowerCase();
    if (who) return SHOW_TO.some((n) => who.includes(n.toLowerCase()));
    return !!document.getElementById('mainMenu') && Date.now() - LOADED > 20000;
  }
  const when = (t) => (t ? new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'never');

  // ------------------------------------------------------------------ script errors (listen from the start)

  function recordError(file, message) {
    const now = Date.now();
    const list = store.get('errors', []).filter((e) => now - e.at < ERRORS_KEEP_HOURS * 3600e3);
    const msg = String(message || 'unknown error').slice(0, 200);
    const same = list.find((e) => e.file === file && e.message === msg);
    if (same) { same.count++; same.at = now; } else list.push({ file, message: msg, at: now, count: 1 });
    store.set('errors', list.slice(-20));
    render();
    taskLater(file, msg);
  }

  // A problem on a login the health check isn't shown to reached nobody (CH, 11 Dec 2026: Diana's Packages error).
  // So it becomes a task in Halaxy for whoever Clinic settings names under Who gets tasks, on the UPC scripts (settings)
  // organisation, at most once a day for the same problem on the same login. Sent from the visible tab once the core
  // library is there (the health check loads first); the task list is checked first, so two PCs don't both add it.
  const PROBLEM_ORG = '78842';   // "UPC scripts (settings)", as core's SHARED_ORG
  const pendingTasks = [];
  let taskTimer = null;
  function taskLater(file, message) {
    pendingTasks.push({ file, message, at: Date.now() });
    if (!taskTimer) taskTimer = setTimeout(sendTasks, 15000);
  }
  function shortHash(t) {
    let h = 0;
    for (let i = 0; i < t.length; i++) h = (h * 31 + t.charCodeAt(i)) | 0;
    return (h >>> 0).toString(36);
  }
  async function sendTasks() {
    taskTimer = null;
    if (!pendingTasks.length) return;
    const U = window.UPC;
    const who = signedInAs();
    if (!who) { taskTimer = setTimeout(sendTasks, 30000); return; }
    if (shown()) { pendingTasks.length = 0; return; }   // the person who looks into problems is signed in: they see it here
    if (!U || !U.tasks || !U.tasks.addToOrganisation || document.visibilityState !== 'visible' || (U.http && U.http.pausedFor && U.http.pausedFor() > 0)) {
      taskTimer = setTimeout(sendTasks, 60000);
      return;
    }
    const assignee = (U.settings && U.settings.def && U.settings.def('healthCheck.taskFor') && U.settings.get('healthCheck.taskFor')) || SHOW_TO[0];
    if (assignee.toLowerCase() === who.toLowerCase()) { pendingTasks.length = 0; return; }
    const told = store.get('taskTold', {}), now = Date.now();
    Object.keys(told).forEach((k) => { if (now - told[k] > 86400e3) delete told[k]; });
    const p2 = (n) => String(n).padStart(2, '0'), M = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const d0 = new Date(), due = p2(d0.getDate()) + '-' + M[d0.getMonth()] + '-' + d0.getFullYear();
    while (pendingTasks.length) {
      const { file, message, at } = pendingTasks.shift();
      const key = 'upc-problem-' + shortHash(file + '|' + message + '|' + who.toLowerCase());
      if (told[key]) continue;
      const name = NAMES[file] || file;
      const t = new Date(at);
      try {
        await U.tasks.addToOrganisation(PROBLEM_ORG, {
          title: 'Look into ' + name + ' on ' + who + '\'s login', key, assignee, priority: 2, due, by: 'Health check',
          comment: [name + ': ' + message, 'Login: ' + who, 'Seen: ' + p2(t.getHours()) + ':' + p2(t.getMinutes()) + ' on ' + due + ', ' +
            location.pathname.replace(/\d+/g, 'N') + ', Halaxy ' + (halaxyVersion() || 'version unknown'), 'Ref: ' + key].join('\n'),
        });
        told[key] = now;
      } catch (e) { console.warn('[UPC health check] task not added', e); }
    }
    store.set('taskTold', told);
  }
  window.addEventListener('error', (e) => {
    const where = String(e.filename || '') + ' ' + String(e.error && e.error.stack || '');
    const m = where.match(/upc-scripts\/([\w.-]+\.user\.js)/);
    if (m) recordError(m[1], e.message);
  }, true);
  document.addEventListener('upc-loader-error', (e) => {
    try { const d = JSON.parse(e.detail); recordError(d.file, d.message); } catch (x) { /* ignore */ }
  });
  // A script takes back its own earlier errors once a later try has worked (Patient forms, 25 Nov 2026: a reminder
  // that failed while Halaxy updated itself, then went on its next try, left its error showing all day).
  document.addEventListener('upc-loader-error-clear', (e) => {
    try {
      const d = JSON.parse(e.detail);
      const prefix = String(d.prefix || '');
      if (!d.file || !prefix) return;
      const list = store.get('errors', []);
      const left = list.filter((x) => !(x.file === d.file && String(x.message).startsWith(prefix)));
      if (left.length !== list.length) { store.set('errors', left); render(); }
    } catch (x) { /* ignore */ }
  });

  // ------------------------------------------------------------------ helpers for checks

  function lookup(path) {
    let o = window;
    for (const k of path.split('.')) {
      if (o === null || o === undefined) return undefined;
      try { o = o[k]; } catch (e) { return undefined; }
    }
    return o;
  }
  // 'a.b.c' must exist; 'a.b.c()' must be a function.
  const missingIn = (paths) => paths.filter((p) => {
    const fn = p.endsWith('()');
    const v = lookup(fn ? p.slice(0, -2) : p);
    return fn ? typeof v !== 'function' : (v === undefined || v === null);
  });
  const missingEls = (sels) => sels.filter((s) => !document.querySelector(s)).map((s) => 'page element ' + s);

  async function waitFor(test, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < ms) {
      try { if (test()) return true; } catch (e) { /* not ready */ }
      await sleep(250);
    }
    return false;
  }

  // ------------------------------------------------------------------ page checks

  const onCalendar = () => /\/calendar\/?$/.test(location.pathname);
  const PAGE_CHECKS = [
    {
      id: 'core', title: "Halaxy's page basics",
      scripts: ['Outstanding actions', 'Calendar controls', 'Rebate sync'],
      applies: () => !!group(),
      test: () => missingIn(['jQuery()', 'HkUser.linkPrG', 'HkUser.pracID', 'hk_glob.preferences']),
    },
    {
      id: 'layout', title: "Halaxy's page layout",
      scripts: ['Toast alerts', 'Alerts', 'Branding', 'Script settings'],
      applies: onCalendar,
      test: () => missingEls(['#alerts', '#mainMenu', '#footer', '#btn-chat-popover-open', '#practitioner-select .dropdown-menu'])
        .concat(document.body && document.body.classList.contains('vs-theme') ? [] : ['theme classes on the page (vs-theme)']),
    },
    {
      // Late arrivals (core's arrivals, Alerts 1.1.0, 3 Dec 2026): Halaxy's toast, its live messages and the toast's template.
      id: 'arrival-toast', title: "Halaxy's arrival toasts",
      scripts: ['Alerts'],
      applies: onCalendar,
      test: () => missingIn(['showToast()', 'Hk.PushNotification.onResponseType()']).concat(missingEls(['#tpl-toast', '#toast-container'])),
    },
    {
      id: 'calendar', title: "Halaxy's calendar code",
      scripts: ['Calendar controls'],
      applies: onCalendar,
      ready: () => window.HkCalendar && window.HkCalendar.calendarModel && document.querySelector('.cal .timeLabel'),
      test: () => missingIn([
        'HkCalendar.initForPrac()', 'HkCalendar.calendarModel.get()', 'HkCalendar.PathForEventJSON', 'HkCalendar.PathForNewEvent',
        'HkCalendar.PathForNewAppointment', 'HkCalendar.preferences', 'HkCalendar.timeslotHeights', 'HkCalendar.Timeline.position()',
        'HkCalendar.Timeline.tick()', 'HkCalendar.Toolbar.zoomIn()', 'HkCalendar.Toolbar.zoomOut()', 'HkCalendar.updateSingleEvent()',
        'HkCalendar.Grid.getCalendarData()', 'HkCalendar.getEventUrlQueryParams()', 'HkCalendar.tEvent()', 'HkCalendar.eventsView.render()', 'HkCalendar.RenderPrac.toggleMultiPrac()',
        'HkCalendar.RenderPrac.renderMultiPracCalendar()', 'HkCalendar.Render.resizeCalendar()', 'HkCalendar.calMenu.refresh()',
        'HealthKit.swapPrac()', 'HealthKit.getThemeFontSize()', 'CalendarSettingsPrac.setModePracts()', 'CalendarSettingsPrac.savePracState()',
        'jQuery.ui.intersect()', 'jQuery.hkTypes.Date()', 'HkUtils.appendURL()', 'HkUI.flash.show()',
      ]),
    },
    {
      id: 'calendar-page', title: 'Calendar page layout',
      scripts: ['Calendar controls'],
      applies: onCalendar,
      ready: () => document.querySelector('.cal .timeLabel'),
      test: () => missingEls(['#tpl-event', '#btnCalendarPreferences', '#calToolbar', '#calToolbar .loading', '#activeLocation', '#calendarViewPort', '#swapPracList .toggle-prac', '.cal .timeLabel', '.cal .timeslot[ts]']),
    },
    {
      id: 'invoice-page', title: 'Invoice page layout',
      scripts: ['Rebate sync', 'Remittances', 'Invoice Funder', 'Schedule excess'],
      // An invoice: /invoice/{id} or /patient/invoice/{patient}/{id}. Not /patient/invoice/{patient}/, the patient's Invoices tab (a list).
      applies: () => /\/invoice\/\d+\/?$/.test(location.pathname) && !/\/patient\/invoice\/\d+\/?$/.test(location.pathname) || /\/patient\/invoice\/\d+\/\d+\/?$/.test(location.pathname),
      test: () => missingEls(['#invoiceLines', '#invoicePayments'])
        // Invoice Funder reads the patient, claim and authorisation from patient invoices that can still be billed.
        .concat(document.getElementById('invoiceFunderBtn') ? missingEls(['#card-invoice-view-patient a[href*="/patient/"]', '#card-invoice-parts-claim-view', '#btn-group-outstanding-charges']) : [])
        // Schedule excess: Halaxy's Send button (its Send Invoice Email pop-up; the link is #btn-email-invoice itself) and
        // Process Now, where its button goes (data-modal-href, live 16 Nov 2026).
        .concat(document.querySelector('.upc-charge-excess') ? missingEls(['#btn-email-invoice', '[data-modal-href*="/pay/securepay"], a[href*="/pay/securepay"]']) : []),
    },
    {
      id: 'editor', title: "Halaxy's text editor",
      scripts: ['HTML source for emails', 'Auto-expanding text boxes', 'Appointment recorder', 'Dictation'],
      applies: () => !!document.querySelector('.ck-editor__editable'),
      test: () => {
        const ed = document.querySelector('.ck-editor__editable').ckeditorInstance;
        if (!(ed && ed.data && typeof ed.data.get === 'function' && ed.ui && ed.ui.view)) return ['editor instance on .ck-editor__editable'];
        // Appointment recorder puts Heidi's note in through these (as a paste does).
        const ins = ed.model && typeof ed.model.insertContent === 'function' && typeof ed.model.change === 'function' && typeof ed.data.toModel === 'function' && ed.data.processor && typeof ed.data.processor.toView === 'function';
        if (!ins) return ['the editor\'s insertContent, toModel and processor.toView'];
        const out = [];
        // Text boxes shows every toolbar button by switching off the toolbar's grouping (CKEditor 35's _behavior).
        const tb = ed.ui.view.toolbar, b = tb && tb._behavior;
        if (tb && tb.options && tb.options.shouldGroupWhenFull && !(b && b.groupedItems && typeof b._ungroupFirstItem === 'function')) out.push('the toolbar\'s grouping of buttons');
        // Appointment recorder puts Heidi's note in as the note's own single-spaced lines (recon 2 Dec 2026).
        if (/\/note\/id\/\d+/.test(location.pathname)) {
          const reads = (cls) => { try { const c = ed.data.toModel(ed.data.processor.toView('<div class="' + cls + '">A</div>')).getChild(0); return c && c.name; } catch (e) { return ''; } };
          if (reads('ck-customParagraph') !== 'customParagraph' && reads('single-spacing') !== 'div') out.push('a single-spaced line in notes (div.ck-customParagraph or div.single-spacing)');
          // Dictation keeps its place with a marker and draws its badge from the editor's view of it.
          if (!(ed.model.markers && typeof ed.model.markers.get === 'function' && ed.editing && ed.editing.mapper && ed.editing.view && ed.editing.view.domConverter)) out.push('the editor\'s markers and view (Dictation)');
        }
        return out;
      },
    },
  ];

  async function runPageChecks() {
    for (const c of PAGE_CHECKS) {
      let applies = false;
      try { applies = c.applies(); } catch (e) { /* treat as not applicable */ }
      if (!applies) continue;
      if (c.ready) await waitFor(c.ready, 20000);
      let problems;
      try { problems = c.test(); } catch (e) { problems = ['check failed: ' + e.message]; }
      saveResult(c.id, { title: c.title, scripts: c.scripts, problems, at: Date.now(), page: location.pathname.replace(/\d+/g, ':n') });
      render();
    }
  }

  // ------------------------------------------------------------------ data checks (daily)

  // Through the core library's pacing once it has loaded (it loads after this script), so the daily checks
  // share the PC's request budget with every other script.
  const hfetch = (url, init) => (window.UPC && UPC.http && UPC.http.fetch ? UPC.http.fetch(url, init) : fetch(url, init));
  async function getJSON(path) {
    const res = await hfetch('/a/pr/' + group() + path, { credentials: 'same-origin', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
    const text = await res.text();
    if (!res.ok) throw new Error('Halaxy returned ' + res.status + ' for ' + path.split('?')[0]);
    try { return JSON.parse(text); } catch (e) { throw new Error('not JSON from ' + path.split('?')[0] + ' (signed out?)'); }
  }
  const keysMissing = (rows, keys) => keys.filter((k) => !rows.some((r) => r && Object.prototype.hasOwnProperty.call(r, k)));

  async function runDataChecks() {
    if (!group()) return;
    store.set('dataAt', Date.now());   // claim it, so other tabs don't run it too
    const put = (id, title, scripts, problems, info, plain) => {
      saveResult(id, { title, scripts, problems, info: info || '', at: Date.now(), page: 'data', plain: !!plain });
    };
    const OA = ['Outstanding actions', 'Appointment recorder'];

    let pracs = [];
    try {
      pracs = await getJSON('/lookup/practitioner?clinic=&include_id=&type=');
      const ok = Array.isArray(pracs) && pracs.length;
      put('data-practitioners', 'Practitioner list', OA, ok ? keysMissing(pracs, ['id', 'name']).map((k) => 'field ' + k) : ['no practitioners returned']);
      if (!ok) pracs = [];
    } catch (e) { put('data-practitioners', 'Practitioner list', OA, [e.message]); }

    try {
      const fees = await getJSON('/funder/fee/data');
      const ok = Array.isArray(fees) && fees.length;
      put('data-fees', 'Fee list', OA.concat(['Patient statuses']), ok ? keysMissing(fees, ['feeColour', 'funder', 'status', 'feeNumber']).map((k) => 'field ' + k) : ['no fees returned']);
    } catch (e) { put('data-fees', 'Fee list', OA.concat(['Patient statuses']), [e.message]); }

    let appts = [];
    try {
      const now = Math.floor(Date.now() / 1000);
      const qs = new URLSearchParams({ start: now - 7 * 86400, end: now + 7 * 86400 });
      pracs.forEach((p, i) => qs.append('practitioners[' + i + '][id]', p.id));
      const cal = await getJSON('/calendar/json?' + qs.toString());
      const events = cal && cal.payload && cal.payload.events;
      if (!Array.isArray(events)) {
        put('data-calendar', 'Calendar data', OA.concat(['Calendar controls']), ['payload.events missing']);
      } else {
        appts = events.filter((e) => !e.type || e.type === 'appointment');
        if (!appts.length) {
          put('data-calendar', 'Calendar data', OA, [], 'No appointments in the last or next week, so fields could not be checked.');
        } else {
          const problems = keysMissing(appts, ['start', 'end', 'linkPaGId', 'practitionerID', 'invoiceID', 'noteID', 'colour',
            'appointmentStatus', 'noteStatusCss', 'invoiceStatus', 'invStatusCss', 'isRequest', 'isGroupAppointment', 'title']).map((k) => 'field ' + k);
          if (appts.some((e) => typeof e.start !== 'number' || e.start > 1e11)) problems.push('start is no longer Unix seconds');
          const statuses = new Set(appts.map((e) => String(e.appointmentStatus || '').toLowerCase()).filter(Boolean));
          // Halaxy statuses we know and treat as attended once finished. "check-response" first seen on live
          // data 9 Nov 2026; Halaxy's help ties it to text reminder replies, but the clinic sends no texts,
          // so what sets it is not yet known.
          const unknownStatus = [...statuses].filter((s) => !NOT_ATTENDED.test(s) && !KNOWN_ATTENDED.test(s));
          unknownStatus.forEach((s) => {
            const ex = appts.find((e) => String(e.appointmentStatus || '').toLowerCase() === s);
            const when = ex && typeof ex.start === 'number' ? new Date(ex.start * 1000) : null;
            const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
            const label = when ? ' (for example the appointment at ' + String(when.getHours()).padStart(2, '0') + ':' + String(when.getMinutes()).padStart(2, '0') + ' on ' +
              String(when.getDate()).padStart(2, '0') + '-' + MON[when.getMonth()] + '-' + when.getFullYear() + ')' : '';
            problems.push('new appointment status "' + s + '"' + label + ': Outstanding Actions treats it as attended');
          });
          const notes = new Set(appts.map((e) => String(e.noteStatusCss || '')).filter(Boolean));
          [...notes].filter((s) => !/(empty|draft|published|locked)-clinical-note/.test(s))
            .forEach((s) => problems.push('new note status "' + s + '": Outstanding Actions will look it up note by note'));
          put('data-calendar', 'Calendar data', OA, problems, appts.length + ' appointments checked. Statuses seen: ' + ([...statuses].join(', ') || 'none') + '.');
        }
      }
    } catch (e) { put('data-calendar', 'Calendar data', OA, [e.message]); }

    const withPatient = appts.find((e) => e.linkPaGId);
    if (withPatient) {
      try {
        const rows = await getJSON('/patient/invoice/' + encodeURIComponent(withPatient.linkPaGId) + '/list-data');
        const list = Array.isArray(rows) ? rows : (rows && (rows.rows || rows.data));
        if (!Array.isArray(list)) put('data-invoices', 'Patient invoice list', OA, ['not a list']);
        else put('data-invoices', 'Patient invoice list', OA, list.length ? keysMissing(list, ['id', 'total', 'balance', 'status']).map((k) => 'field ' + k) : []);
      } catch (e) { put('data-invoices', 'Patient invoice list', OA, [e.message]); }
    }

    // Appointment details pop-up: Invoice Funder reads cancellation comments from its "Notes" box.
    if (appts.length) {
      try {
        const res = await hfetch('/a/pr/' + group() + '/appointment/' + encodeURIComponent(appts[0].id), { credentials: 'same-origin', headers: { 'X-Requested-With': 'XMLHttpRequest' } });
        if (!res.ok) throw new Error('Halaxy returned ' + res.status + ' for /appointment');
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const box = doc.querySelector('.appointment-details-popup');
        put('data-appointment-details', 'Appointment details pop-up', ['Invoice Funder'], box ? [] : ['details layout missing (div.appointment-details-popup)']);
      } catch (e) { put('data-appointment-details', 'Appointment details pop-up', ['Invoice Funder'], [e.message]); }
    }

    // Add-task pop-up for an invoice: Remittances adds a task to bill the patient's excess. Opening it adds nothing.
    const forTask = appts.find((e) => e.invoiceID);
    if (forTask) {
      try {
        const res = await getJSON('/task/new/invoice/' + encodeURIComponent(forTask.invoiceID) + '?clicked=' + Date.now());
        const doc = new DOMParser().parseFromString(String((res && res.message) || ''), 'text/html');
        const form = doc.querySelector('form#form_task_edit');
        const need = ['form[title]', 'form[linkPrGs][]', 'form[priority]', 'form[displayDueDate]', 'form[comment]', 'form[_token]'];
        const problems = !form ? ['add-task form missing'] : need.filter((k) => !form.querySelector('[name="' + k + '"]')).map((k) => 'field ' + k + ' missing');
        if (form && ![...form.querySelectorAll('select[name="form[linkPrGs][]"] option')].some((o) => /carl healy/i.test(o.textContent))) problems.push('Carl Healy is not in the Assign to list');
        put('data-task-form', 'Add-task pop-up', ['Remittances', 'Task stamps', 'Portal fill'], problems);
      } catch (e) { put('data-task-form', 'Add-task pop-up', ['Remittances', 'Task stamps', 'Portal fill'], [e.message]); }
    }

    // Follow-ups list: Review requests reads who has already had a Review Request.
    try {
      const fu = await getJSON('/task/task-followup/list/data');
      put('data-followups', 'Follow-ups list', ['Review requests'], !Array.isArray(fu) ? ['not a list'] : fu.length ? keysMissing(fu, ['title', 'status', 'assignedToUrl']).map((k) => 'field ' + k) : []);
    } catch (e) { put('data-followups', 'Follow-ups list', ['Review requests'], [e.message]); }

    // Survey responses: Feedback alerts and Review requests read the list and each response's score.
    const FB = ['Feedback alerts', 'Review requests'];
    try {
      const list = await getJSON('/report/survey/feedback-data');
      if (!Array.isArray(list)) put('data-surveys', 'Survey responses list', FB, ['not a list']);
      else {
        const problems = list.length ? keysMissing(list, ['id', 'template', 'patientName', 'answeredDate']).map((k) => 'field ' + k) : [];
        const newest = list.slice().sort((a, b) => b.id - a.id)[0];
        if (newest) {
          const v = await getJSON('/report/survey/view/' + encodeURIComponent(newest.id));
          const doc = new DOMParser().parseFromString(String((v && v.message) || ''), 'text/html');
          if (!doc.querySelector('#note_total_score')) problems.push('a response no longer shows its total (span#note_total_score)');
          if (!doc.querySelector('.score-level-name')) problems.push('a response no longer shows its level (span.score-level-name)');
          if (!doc.querySelector('.answerName')) problems.push('a response no longer shows its questions (span.answerName)');
        }
        put('data-surveys', 'Survey responses', FB, problems);
      }
    } catch (e) { put('data-surveys', 'Survey responses', FB, [e.message]); }
    // Patient search (Feedback alerts finds the patient by name) and a patient's tasks (where it adds them).
    try {
      const q = new URLSearchParams({ includeContacts: '1', term: 'zzqx' });
      q.set('_locale', String(group()));   // the practice number from the page address, as the search box sends it
      const res = await hfetch('/a/magic/lookup/patient?' + q.toString(), { credentials: 'same-origin', headers: { Accept: 'application/json', 'X-Requested-With': 'XMLHttpRequest' } });
      const j = res.ok ? await res.json().catch(() => null) : null;
      put('data-patient-search', 'Patient search', ['Feedback alerts'], j && Array.isArray(j.lookup) ? [] : ['the search no longer answers with a lookup list' + (res.ok ? '' : ' (' + res.status + ')')]);
    } catch (e) { put('data-patient-search', 'Patient search', ['Feedback alerts'], [e.message]); }
    if (withPatient) {
      try {
        const res = await getJSON('/task/new/linkPaG/' + encodeURIComponent(withPatient.linkPaGId) + '?clicked=' + Date.now());
        const doc = new DOMParser().parseFromString(String((res && res.message) || ''), 'text/html');
        const form = doc.querySelector('form#form_task_edit');
        const need = ['form[title]', 'form[linkPrGs][]', 'form[priority]', 'form[displayDueDate]', 'form[comment]', 'form[_token]'];
        const problems = !form ? ['add-task form missing'] : need.filter((k) => !form.querySelector('[name="' + k + '"]')).map((k) => 'field ' + k + ' missing');
        const list = await getJSON('/task/linkPaG/' + encodeURIComponent(withPatient.linkPaGId) + '/list-data');
        if (!Array.isArray(list)) problems.push('the patient\'s task list is not a list');
        else if (list.length) keysMissing(list, ['title', 'comment', 'status']).forEach((k) => problems.push('task list field ' + k));
        put('data-patient-tasks', 'Patient tasks', ['Feedback alerts'], problems);
      } catch (e) { put('data-patient-tasks', 'Patient tasks', ['Feedback alerts'], [e.message]); }
      // The patient's Edit page (read only): Portal fill takes the legal name, address and postcode from it.
      try {
        const res = await hfetch('/a/pr/' + group() + '/patient/' + encodeURIComponent(withPatient.linkPaGId) + '/edit', { credentials: 'same-origin' });
        if (!res.ok) throw new Error('Halaxy returned ' + res.status + ' for the patient Edit page');
        const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
        const need = ['firstline', 'postcode'].map((k) => 'patientdetailmain[linkPaG][linkpagaddresses][0][address][' + k + ']')
          .concat(['forename', 'surname'].map((k) => 'patientdetailmain[name][' + k + ']')).concat(['patientdetailmain[linkPaG][customStatus]'])
          .concat(['day', 'month', 'year'].map((k) => 'patientdetailmain[dob][' + k + ']')).concat(['patientdetailmain[linkPaG][linkphonepas][0][phone][number]', 'patientdetailmain[contactEmail]']);
        put('data-patient-edit', 'Patient Edit page', ['Portal fill', 'Patient statuses', 'Missing details'], need.filter((n) => !doc.querySelector('[name="' + n + '"]')).map((n) => 'field ' + n + ' missing'));
      } catch (e) { put('data-patient-edit', 'Patient Edit page', ['Portal fill', 'Patient statuses', 'Missing details'], [e.message]); }
    }

    // Invoice settings (cogwheel): Invoice Funder reads and sets the status here.
    const withInvoice = appts.find((e) => e.invoiceID);
    if (withInvoice) {
      try {
        const res = await getJSON('/invoice/options/' + encodeURIComponent(withInvoice.invoiceID));
        const doc = new DOMParser().parseFromString(String((res && res.message) || ''), 'text/html');
        const form = doc.querySelector('form#frmInvoiceType');
        const sel = form && form.querySelector('select[name="form[status]"]');
        const values = sel ? [...sel.options].map((o) => o.value) : [];
        const problems = !form ? ['settings form missing'] : []
          .concat(sel ? [] : ['status list missing'])
          .concat(sel && !values.includes('issued') ? ['no Issued status'] : [])
          .concat(sel && !values.includes('') ? ['no Active status'] : [])
          .concat(form.querySelector('[name="form[_token]"]') ? [] : ['form token missing']);
        put('data-invoice-settings', 'Invoice settings (cogwheel)', ['Invoice Funder'], problems);
      } catch (e) { put('data-invoice-settings', 'Invoice settings (cogwheel)', ['Invoice Funder'], [e.message]); }
    }

    // A funder profile's deposits and files (read only; Bank statement and Remittances keep insurer money and remittances
    // there, 13 Nov 2026). Looked at on the Starling Bank profile, which keeps the statement register.
    const ORG = '78812';
    try {
      const res = await getJSON('/organisation/' + ORG + '/balance/data?viewMode=ajax');
      const rows = res && res.data;
      put('data-org-deposits', 'Funder deposits list', ['Bank statement', 'Remittances'], !Array.isArray(rows) ? ['not a list'] : rows.length ? keysMissing(rows, ['id', 'type', 'date', 'amount', 'balance', 'practitioner']).map((k) => 'field ' + k) : []);
    } catch (e) { put('data-org-deposits', 'Funder deposits list', ['Bank statement', 'Remittances'], [e.message]); }
    try {
      const res = await getJSON('/invoicefunctions/0/pay/offline/0/' + ORG);
      const doc = new DOMParser().parseFromString(String((res && res.message) || ''), 'text/html');
      const form = doc.querySelector('form#paymentForm');
      const methods = [...doc.querySelectorAll('select[name="form[paymentMethod]"] option')].map((o) => o.textContent.trim().toLowerCase());
      const problems = !form ? ['payment form missing'] : ['form[paymentMethod]', 'form[paymentDate]', 'form[amount]', 'form[note]', 'form[practitioner]', 'form[_token]']
        .filter((n) => !form.querySelector('[name="' + n + '"]')).map((n) => 'field ' + n + ' missing')
        .concat(methods.length && !methods.includes('direct deposit') ? ['no Direct Deposit payment method'] : []);
      put('data-org-deposit-add', 'Add deposit pop-up', ['Bank statement'], problems);
    } catch (e) { put('data-org-deposit-add', 'Add deposit pop-up', ['Bank statement'], [e.message]); }
    // Admin Notes (read only: the list and the Add pop-up; the statement register lives there, 14 Nov 2026)
    try {
      const res = await getJSON('/communication-log/organisation/' + ORG + '/list-data?viewMode=ajax');
      const rows = res && res.data;
      put('data-org-notes', 'Admin Notes list', ['Bank statement'], !Array.isArray(rows) ? ['not a list'] : rows.length ? keysMissing(rows, ['id', 'date', 'creator', 'content']).map((k) => 'field ' + k) : []);
    } catch (e) { put('data-org-notes', 'Admin Notes list', ['Bank statement'], [e.message]); }
    // Checks shared between the PCs (15 Nov 2026): Admin Notes on UPC scripts (settings), one per script.
    try {
      const res = await getJSON('/communication-log/organisation/78842/list-data?viewMode=ajax');
      const rows = res && res.data;
      const heads = Array.isArray(rows) ? rows.map((r) => (new DOMParser().parseFromString(String(r.content || '').replace(/<\/p>/gi, '\n'), 'text/html').body.textContent || '').split('\n').map((l) => l.trim()).filter((l) => l && l !== 'Log Notes')[0] || '').filter((h) => /^UPC shared checks: /.test(h)) : [];   // Halaxy's list heads each note "Log Notes" (capture 15 Nov 2026)
      const twice = [...new Set(heads.filter((h, i) => heads.indexOf(h) !== i))];
      // Two notes for one script (two PCs made one at the same moment) is harmless: the scripts merge them into the oldest
      // and relabel the others as spare copies on their next save. Mentioned, not a problem.
      // The Delete Admin Note pop-up (only opened, never confirmed), used to remove spare copies.
      let del = [];
      if (Array.isArray(rows) && rows.length) {
        const pop = await getJSON('/communication-log/organisation/78842/' + encodeURIComponent(rows[0].id) + '/delete');
        const d = new DOMParser().parseFromString(String((pop && pop.message) || ''), 'text/html');
        if (![...d.querySelectorAll('a[href]')].some((a) => /\/communication-log\/organisation\/78842\/\d+\/delete\/[0-9a-z]+/i.test(a.getAttribute('href')))) del = ['the Delete Admin Note pop-up has no Delete link (spare copies are relabelled instead)'];
      }
      put('data-shared-notes', 'Shared checks (UPC scripts (settings) Admin Notes)', ['Missing details'], !Array.isArray(rows) ? ['not a list'] : del,
        (heads.length ? heads.length + ' shared note' + (heads.length === 1 ? '' : 's') + '.' : 'No shared notes yet.') +
        twice.map((h) => ' Two are called "' + h + '": the scripts merge them on their next check.').join(''));
    } catch (e) { put('data-shared-notes', 'Shared checks (UPC scripts (settings) Admin Notes)', ['Missing details'], [e.message]); }
    // Clinic settings (15 Nov 2026): the note read afresh; values outside their limits and lines that can't be read.
    if (window.UPC && UPC.settings) {
      try {
        await UPC.settings.refresh(true);
        const bad = UPC.settings.all().filter((r) => r.bad).map((r) => r.def.script + ': "' + r.def.label + '" is ' + r.raw + (r.def.min === undefined ? ', which can\'t be used' : ', outside ' + r.def.min + ' to ' + r.def.max) + ' (default ' + UPC.settings.text(r.def.def) + ' used)');
        const lines = UPC.settings.problems().map((l) => 'line not understood: "' + l + '" (ignored)');
        put('data-clinic-settings', 'Clinic settings: some can\'t be used', ['Script settings'], bad.concat(lines),
          UPC.settings.all().filter((r) => r.changed).length + ' changed from the default.', true);
      } catch (e) { put('data-clinic-settings', 'Clinic settings could not be read', ['Script settings'], [e.message], '', true); }
    }
    try {
      const res = await getJSON('/communication-log/organisation/' + ORG + '/new');
      const doc = new DOMParser().parseFromString(String((res && res.message) || ''), 'text/html');
      const form = doc.querySelector('form#adminNoteForm');
      put('data-org-note-add', 'Add Admin Note pop-up', ['Bank statement'], !form ? ['note form missing'] : ['form[logContent]', 'form[_token]', 'form[communicationDateTime][date]'].filter((n) => !form.querySelector('[name="' + n + '"]')).map((n) => 'field ' + n + ' missing'));
    } catch (e) { put('data-org-note-add', 'Add Admin Note pop-up', ['Bank statement'], [e.message]); }
    try {
      const res = await hfetch('/a/pr/' + group() + '/organisation/' + ORG, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Halaxy returned ' + res.status + ' for the profile page');
      const html = await res.text();
      const doc = new DOMParser().parseFromString(html, 'text/html');
      const add = doc.querySelector('[data-modal-href*="/file/upload/organisation/"]');
      const cards = doc.querySelectorAll('.attachment-file-card').length, edits = doc.querySelectorAll('[data-modal-href*="/file/edit/"]').length;
      put('data-org-files', 'Funder profile files', ['Bank statement', 'Remittances'], (add ? [] : ['Add Files link missing']).concat(cards && edits < cards ? ['file Edit links missing'] : []));
    } catch (e) { put('data-org-files', 'Funder profile files', ['Bank statement', 'Remittances'], [e.message]); }
    // Recordings organisation (78972): Appointment recorder finds recordings made on other PCs from each file's card,
    // which shows its title and comments (27 Nov 2026). Checked only when it holds a recording.
    try {
      const res = await hfetch('/a/pr/' + group() + '/organisation/78972', { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Halaxy returned ' + res.status + ' for the recordings organisation');
      const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
      const cards = [...doc.querySelectorAll('.attachment-file-card')].map((c) => c.textContent);
      const recs = cards.filter((x) => /Recording \d{2}-[A-Z][a-z]{2}-\d{4} \d{2}:\d{2}, /.test(x));
      put('data-recordings-files', 'Recordings organisation files', ['Appointment recorder'],
        recs.length && !recs.some((x) => /Appointment recorder; note \d+; patient \d+; /.test(x)) ? ['file comments not shown on the cards'] : [], recs.length ? recs.length + (recs.length === 1 ? ' recording.' : ' recordings.') : 'No recordings.');
    } catch (e) { put('data-recordings-files', 'Recordings organisation files', ['Appointment recorder'], [e.message]); }

    // Communication template edit page: Patient forms and Open-ended recalls read templates from it (core
    // UPC.templates, 25 Nov 2026). Checked with a template this PC has read before; none yet, nothing to check. A
    // reply that isn't the edit page at all (Halaxy busy or updating itself) leaves the last result standing.
    try {
      let saved = {};
      try { saved = JSON.parse(localStorage.getItem('upc-core:templates') || '{}') || {}; } catch (x) { saved = {}; }
      const id = Object.keys(saved).filter((k) => /^\d+$/.test(k)).sort((a, b) => (saved[b].at || 0) - (saved[a].at || 0))[0];   // not the clinic-wide copies ('c<id>')
      if (id) {
        const res = await hfetch('/a/pr/' + group() + '/communication/template/list/' + encodeURIComponent(id), { credentials: 'same-origin' });
        if (res.ok) {
          const doc = new DOMParser().parseFromString(await res.text(), 'text/html');
          const box = doc.querySelector('textarea[name="form[contentForFormHandler]"]'), subj = doc.querySelector('[name="form[subject]"]');
          const isEdit = !!doc.querySelector('form#editCommunicationTemplateForm') || /Edit Email Communication Template/i.test(doc.title || '');
          if (box || isEdit) {
            put('data-templates', 'Communication template page', ['Patient forms', 'Open-ended recalls'],
              [box && String(box.value || box.textContent || '').trim() ? '' : 'content box missing (form[contentForFormHandler])', subj ? '' : 'subject missing (form[subject])'].filter(Boolean));
          }
        } else if (res.status !== 404 && res.status < 500) throw new Error('Halaxy returned ' + res.status + ' for /communication/template/list');
      }
    } catch (e) { put('data-templates', 'Communication template page', ['Patient forms', 'Open-ended recalls'], [e.message]); }

    // Appointment types (Patient statuses tells funded bookings by them; capture 11 Nov 2026).
    try {
      const types = await getJSON('/profile/group/appointmenttypes/data');
      put('data-appointment-types', 'Appointment types', ['Patient statuses'], !Array.isArray(types) ? ['not a list'] : types.length ? keysMissing(types, ['title', 'backgroundColor', 'status']).map((k) => 'field ' + k) : []);
    } catch (e) { put('data-appointment-types', 'Appointment types', ['Patient statuses'], [e.message]); }
  }

  // ------------------------------------------------------------------ Halaxy version

  function halaxyVersion() {
    for (const s of document.querySelectorAll('script[src], link[href]')) {
      const m = String(s.src || s.href).match(/\/z\/version\/([^/]+)\/build\//);
      if (m) return m[1];
    }
    const b = lookup('hk_glob.variables.bundle');
    return b ? String(b) : null;
  }

  // Returns true when Halaxy has changed version since this PC last looked.
  function noteVersion() {
    const v = halaxyVersion();
    if (!v) return false;
    const known = store.get('halaxy', null);
    if (!known) { store.set('halaxy', { version: v, since: Date.now() }); return false; }
    if (known.version === v) return false;
    store.set('halaxy', { version: v, since: Date.now(), previous: known.version });
    return true;
  }

  // ------------------------------------------------------------------ problems

  function loaderProblems() {
    let ch = 'stable';
    try { ch = JSON.parse(localStorage.getItem('upc-loader:channel')) === 'beta' ? 'beta' : 'stable'; } catch (e) { /* default */ }
    try { return JSON.parse(localStorage.getItem('upc-loader:lastProblems:' + ch)) || []; } catch (e) { return []; }
  }

  function problems() {
    const out = [];
    const results = store.get('results', {});
    Object.keys(results).forEach((id) => {
      const r = results[id];
      if (r.problems && r.problems.length) out.push({ title: r.plain ? r.title : r.title + ' has changed', scripts: r.scripts, lines: r.problems, at: r.at });
    });
    const now = Date.now();
    store.get('errors', []).filter((e) => now - e.at < ERRORS_KEEP_HOURS * 3600e3).forEach((e) => {
      out.push({ title: (NAMES[e.file] || e.file) + ' stopped with an error', scripts: [NAMES[e.file] || e.file],
        lines: [e.message + (e.count > 1 ? ' (' + e.count + ' times)' : '')], at: e.at, error: true });
    });
    const lp = loaderProblems();
    if (lp.length) out.push({ title: 'Updates could not be fetched', scripts: ['All scripts (they keep running from saved copies)'], lines: lp, at: null });
    return out;
  }

  // ------------------------------------------------------------------ notice and panel

  let host = null;
  let sh = null;
  let open = false;

  function ensureHost() {
    if (host || !document.body) return !!host;
    // In the page with Halaxy's own classes, so it looks like Halaxy. It does not rely on the core
    // library (it loads first, to catch every script's errors), so it adds its own scoped rules.
    if (!document.getElementById('upc-hc-css')) {
      const st = document.createElement('style');
      st.id = 'upc-hc-css';
      st.textContent = CSS;
      (document.head || document.documentElement).appendChild(st);
    }
    host = document.createElement('div');
    host.className = 'upc-native upc-hc';
    host.setAttribute('data-hx-health', '');
    sh = host;
    document.body.appendChild(host);
    sh.addEventListener('click', onClick);
    return true;
  }

  const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  const CSS = `
    /* Bottom centre of the content area, just above Outstanding Actions' notice: clear of Halaxy's side
       panels (patient notes list, patient side panel). While its panel is open it comes to the front,
       still below Halaxy's own pop-ups (3000). */
    .upc-hc .upc-hc-wrap { position: fixed; left: var(--hx-health-centre, 50%); transform: translateX(-50%); bottom: 48px; z-index: 90; }
    .upc-hc .upc-hc-wrap.upc-hc-open { z-index: 2980; }
    /* Halaxy's red button, a pill that stays filled on hover since its new look (8 Dec 2026), with a shadow. */
    .upc-hc .upc-hc-back { display: inline-flex; border-radius: 999px; box-shadow: 0 4px 14px rgba(0,0,0,.25); }
    .upc-hc .upc-hc-back > .btn { margin: 0; }
    .upc-hc .upc-hc-panel { position: absolute; left: 50%; transform: translateX(-50%); bottom: 40px; width: min(440px, calc(100vw - 32px)); max-height: 70vh; overflow: auto; margin: 0;
      box-shadow: 0 8px 16px rgba(0,0,0,.2); }
    .upc-hc .card-header h2 { margin: 0; }
    .upc-hc .upc-hc-item { border-top: 1px solid var(--vs-card-border-color, #ced4da); padding: 8px 0; }
    .upc-hc .upc-hc-item:first-child { border-top: 0; padding-top: 0; }
    .upc-hc ul { margin: 4px 0 0; padding-left: 18px; }
    .upc-hc .upc-hc-ok { color: var(--success, #28a745); font-weight: 600; }
    .upc-hc .upc-hc-btns { display: flex; flex-wrap: wrap; gap: 4.8px; margin-top: 10px; }
    .upc-hc .upc-hc-btns .btn { margin: 0; }
  `;

  // Centre on the content area, between Halaxy's side menu and the right edge.
  function sidebarRight() {
    const menu = document.getElementById('mainMenu');
    if (!menu) return 0;
    let right = 0;
    for (let el = menu; el && el !== document.body; el = el.parentElement) {
      const r = el.getBoundingClientRect();
      if (r.width && r.left <= 1 && r.width < window.innerWidth / 2) right = Math.max(right, r.right);
    }
    return right;
  }
  function place() {
    if (host) host.style.setProperty('--hx-health-centre', Math.round((sidebarRight() + window.innerWidth) / 2) + 'px');
  }
  window.addEventListener('resize', place);
  let watchedMenu = null;
  function watchMenu() {
    const menu = document.getElementById('mainMenu');
    if (!menu || menu === watchedMenu || typeof ResizeObserver !== 'function') return;
    watchedMenu = menu;
    new ResizeObserver(place).observe(menu.parentElement || menu);   // menu collapsed or expanded
  }

  function render() {
    if (!ensureHost()) return;
    if (!shown()) { open = false; sh.innerHTML = ''; return; }
    watchMenu();
    place();
    const list = problems();
    const halaxy = store.get('halaxy', null);
    if (!list.length && !open) { sh.innerHTML = ''; return; }
    let html = '<div class="upc-hc-wrap' + (open ? ' upc-hc-open' : '') + '">';
    if (open) {
      html += '<div class="card upc-hc-panel" role="dialog" aria-label="Clinic scripts health check"><div class="card-header"><h2>Clinic Scripts Health Check</h2></div><div class="card-body">';
      if (!list.length) html += '<p class="upc-hc-ok">All checks passed.</p>';
      list.forEach((p) => {
        html += '<div class="upc-hc-item"><b>' + esc(p.title) + '</b>' +
          '<div class="text-muted">Affects: ' + esc(p.scripts.join(', ')) + (p.at ? '. Seen ' + esc(when(p.at)) : '') + '</div>' +
          '<ul>' + p.lines.map((l) => '<li>' + esc(l) + '</li>').join('') + '</ul></div>';
      });
      if (list.length) html += '<p class="text-muted">The scripts may not work properly until this is fixed. Copy the details and send them to Claude.</p>';
      const info = Object.values(store.get('results', {})).filter((r) => r.info).map((r) => r.title + ': ' + r.info);
      html += '<p class="text-muted">Halaxy version ' + esc(halaxy ? halaxy.version : 'unknown') +
        (halaxy && halaxy.previous ? ' (updated from ' + esc(halaxy.previous) + ' on ' + esc(when(halaxy.since)) + ')' : '') +
        '. Last data check: ' + esc(when(store.get('dataAt', 0))) + '.' + (info.length ? '<br>' + info.map(esc).join('<br>') : '') + '</p>';
      const B = '<button type="button" class="btn btn-outline-primary-light" data-act=';
      html += '<div class="upc-hc-btns">' + B + '"run">Check now</button>' + B + '"copy">Copy details</button>' +
        (list.some((p) => p.error) ? B + '"clear">Clear script errors</button>' : '') +
        B + '"close">Close</button></div></div></div>';
    }
    if (list.length) html += '<span class="upc-hc-back"><button type="button" class="btn btn-danger upc-hc-pill" data-act="toggle">Clinic scripts: ' + list.length + (list.length === 1 ? ' problem' : ' problems') + '</button></span>';
    sh.innerHTML = html + '</div>';
  }

  function details() {
    const halaxy = store.get('halaxy', null);
    return JSON.stringify({
      healthCheck: VERSION, at: new Date().toISOString(), halaxy,
      loaderChannel: (() => { try { return JSON.parse(localStorage.getItem('upc-loader:channel')) || 'stable'; } catch (e) { return 'stable'; } })(),
      problems: problems(), results: store.get('results', {}), lastDataCheck: store.get('dataAt', 0),
    }, null, 1);
  }

  async function onClick(e) {
    const el = e.target.closest && e.target.closest('[data-act]');
    if (!el) return;
    const act = el.dataset.act;
    if (act === 'toggle') { open = !open; render(); }
    else if (act === 'close') { open = false; render(); }
    else if (act === 'clear') { store.set('errors', []); render(); }
    else if (act === 'copy') {
      const text = details();
      try { await navigator.clipboard.writeText(text); el.textContent = 'Copied'; } catch (x) { console.log(text); el.textContent = 'Copied to console'; }
    } else if (act === 'run') {
      el.textContent = 'Checking...';
      el.disabled = true;
      await runAll(true);
    }
  }

  // ------------------------------------------------------------------ start

  let runningAll = null;
  function runAll(forceData) {
    if (runningAll) return runningAll;
    runningAll = (async () => {
      const changed = noteVersion();
      // A new version of this health check starts from a clean slate: the previous version's results
      // (some from checks it no longer makes, or makes on other pages) would otherwise linger until
      // their page is visited again. Page checks re-run as pages are opened; data checks re-run below.
      if (store.get('resultsBy', '') !== VERSION) {
        store.set('results', {});
        store.set('resultsBy', VERSION);
      }
      await runPageChecks();
      // The daily data check waits for clinic hours and someone at the PC (core's background rule), when core has loaded.
      const bgOk = !(window.UPC && UPC.background) || UPC.background.ok();
      const due = bgOk && Date.now() - store.get('dataAt', 0) > DATA_EVERY_HOURS * 3600e3;
      // A new version of this health check may judge Halaxy's data differently, so it re-checks
      // straight away instead of showing the previous version's results until the next daily check.
      const updated = store.get('dataBy', '') !== VERSION;
      if (forceData || changed || due || updated) {
        store.set('dataBy', VERSION);
        try {
          await runDataChecks();
          saveResult('data-run', { title: 'The data check', scripts: ['Health check'], problems: [], at: Date.now(), page: 'data' });
        } catch (e) {
          console.warn('[UPC health]', e);
          saveResult('data-run', { title: 'The data check', scripts: ['Health check'], problems: ['stopped: ' + e.message], at: Date.now(), page: 'data' });
        }
      }
      render();
      runningAll = null;
    })();
    return runningAll;
  }

  // Added once the page shows who is signed in, and only for them (Script settings lists it).
  let menuAdded = false;
  function addMenu() {
    if (menuAdded || typeof GM_registerMenuCommand !== 'function' || !shown()) return;
    menuAdded = true;
    GM_registerMenuCommand('Health check: show results', () => { open = true; render(); });
    GM_registerMenuCommand('Health check: check timings', showTimings);
  }

  // How long each page's check takes on this PC (core's UPC.timing; CH, 19 Dec 2026: an audit of timings and requests).
  const PAGE_NAMES = { cof: 'Cards on File', upi: 'Unpaid Private Invoices', rr: 'Record Retention', rq: 'Review Requests', oer: 'Open-Ended Recalls',
    pf: 'Patient Forms', rtb: 'Ready to Bill', ipd: 'Overdue Insurer Payments', rem: 'Remittances', md: 'Missing Details', todo: 'To Do', bank: 'Bank Statement' };
  function showTimings() {
    const U = window.UPC;
    if (!U || !U.timing || !U.ui || !U.ui.dialog) return;
    const esc = U.esc || ((t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]));
    const secs = (ms) => (ms / 1000).toFixed(ms < 10000 ? 1 : 0) + ' s';
    const mid = (xs) => { const a = xs.slice().sort((x, y) => x - y); return a.length ? a[Math.floor((a.length - 1) / 2)] : 0; };
    const log = U.timing.log(), day = U.timing.day();
    const by = {};
    log.forEach((r) => { (by[r.label] = by[r.label] || []).push(r); });
    const rows = Object.keys(by).map((k) => {
      const rs = by[k], slow = rs.reduce((a, b) => (b.ms > a.ms ? b : a));
      return { name: PAGE_NAMES[k] || k, n: rs.length, typical: mid(rs.map((r) => r.ms)), slow: slow.ms, req: mid(rs.map((r) => r.requests)),
        halaxy: mid(rs.map((r) => r.halaxyMs)), wait: mid(rs.map((r) => r.waitMs)), worst: slow.slowest ? slow.slowest.path + ' (' + secs(slow.slowest.ms) + ')' : '' };
    }).sort((a, b) => b.typical - a.typical);
    let h = '<div class="upc-native">';
    if (!rows.length) h += '<p class="text-muted">No checks timed on this PC yet.</p>';
    else {
      h += '<table class="table table-striped table-bordered"><thead><tr><th>Page</th><th>Checks</th><th>Typical</th><th>Slowest</th><th>Requests</th><th>Halaxy Time</th><th>Waiting Its Turn</th><th>Slowest Request</th></tr></thead><tbody>';
      rows.forEach((r) => { h += '<tr><td>' + esc(r.name) + '</td><td>' + r.n + '</td><td>' + secs(r.typical) + '</td><td>' + secs(r.slow) + '</td><td>' + r.req + '</td><td>' + secs(r.halaxy) + '</td><td>' + secs(r.wait) + '</td><td>' + esc(r.worst) + '</td></tr>'; });
      h += '</tbody></table><p class="text-muted">Typical: the middle of this PC\'s last ' + log.length + ' checks.</p>';
    }
    if (day) {
      const top = Object.keys(day.paths).sort((a, b) => day.paths[b] - day.paths[a]).slice(0, 8);
      h += '<h6>Requests Today</h6><p>' + day.total + ' requests, Halaxy time ' + secs(day.halaxyMs) + ', waiting their turn ' + secs(day.waitMs) + '.</p>';
      h += '<table class="table table-striped table-bordered"><thead><tr><th>Address</th><th>Requests</th></tr></thead><tbody>' + top.map((k) => '<tr><td>' + esc(k) + '</td><td>' + day.paths[k] + '</td></tr>').join('') + '</tbody></table>';
    }
    h += '<div style="display:flex;gap:8px;justify-content:flex-end"><button type="button" class="btn btn-outline-primary" data-a="clear">Clear</button><button type="button" class="btn btn-primary" data-a="download">Download</button></div></div>';
    const d = U.ui.dialog({ title: 'Check Timings', key: 'upc-health-timings' });
    d.body.innerHTML = h;
    d.body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-a]');
      if (!b) return;
      if (b.dataset.a === 'clear') { U.timing.clear(); d.close(); return; }
      const txt = JSON.stringify({ at: new Date().toISOString(), checks: log, today: day }, null, 1);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([txt], { type: 'text/plain' }));
      a.download = 'upc-timings-' + new Date().toISOString().slice(0, 10) + '.txt';
      a.click();
    });
  }

  const start = () => setTimeout(() => runAll(false), (window.__hxHealthTest && window.__hxHealthTest.delay) || 3000);
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start, { once: true });
  const ready = () => { render(); addMenu(); setTimeout(() => { render(); addMenu(); }, 21000); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', ready, { once: true });
  else ready();

  window.hxHealth = {
    version: VERSION,
    run: (forceData) => runAll(forceData !== false),
    problems,
    open: () => { open = true; render(); },
  };
})();
