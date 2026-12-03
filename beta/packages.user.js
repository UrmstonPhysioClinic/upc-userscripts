// ==UserScript==
// @name         UPC Billing: Packages (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.1.0
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/packages.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/packages.user.js
// @description  Prepaid packages: sessions used, booked and left, and the expiry, in the appointment's sidebar, with warnings for sessions beyond the package or after it expires.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Packages (CH, 3 Dec 2026: replaces the paper package card; design in the project's packages.md).
 *
 *  - The clinic's packages are fees, not Halaxy's own packages: SF-IA-Package-5 (5 sessions, the first an initial
 *    assessment) or SF-FU-Package-5 (5 follow-ups) on the first appointment, then SF-FU-Package (£ 0.00) on each later
 *    one. The number at the end of the package fee's code is the number of sessions; that first appointment is session 1.
 *  - A session is used when the appointment is attended or did not attend. Cancelled and rescheduled ones aren't.
 *    Booked ones are counted as booked. One package at a time: a new package fee starts a new package.
 *  - A package expires a number of months after it starts (clinic setting, 4).
 *  - Worked out each time, never stored (a stored count goes stale when a patient cancels online): Halaxy's Invoices
 *    report (one request: every fee line with its code and appointment status) joined to the calendar (each
 *    appointment's date, status and patient) by invoice. Where several appointments share one invoice they are paired
 *    with its lines in date order. Read when an appointment's sidebar first needs it, then kept 30 minutes on this PC.
 *  - Shown in the appointment's sidebar (#RightHandPanel) after Fees, laid out like Halaxy's claim section.
 *  - Reads only. Later: excusing a DNA and extending a package (Admin Note on the patient), a calendar badge and the
 *    patient page.
 */
(() => {
  'use strict';
  if (window.__hxPackages) return;
  window.__hxPackages = true;

  const VERSION = '0.1.0';
  const FILE = 'packages.user.js';
  const U = () => window.UPC;
  const PACKAGE = /^SF-(IA|FU)-Package-(\d+)$/i;
  const FOLLOW = /^SF-FU-Package$/i;
  const FRESH_MS = 30 * 60e3;
  const BACK_DAYS = 199, AHEAD_DAYS = 124;   // inside core's shared calendar window (200 back, 125 ahead)
  const rule = (k, d) => (U() && U().settings && U().settings.def(k) ? U().settings.get(k) : d);
  const months = () => rule('packages.expiryMonths', 4);

  // ------------------------------------------------------------------ status

  const EXCEPTION_DONE = /^(did-not-attend|did not attend)$/i;
  const EXCEPTION_GONE = /^(cancelled|rescheduled|declined|rejected|waiting-list|pending)$/i;
  // From the calendar: blank, arrived, confirmed ... are normal appointments, attended once they start.
  function statusOfEvent(ev, now) {
    const s = String(ev.appointmentStatus || '').trim();
    if (EXCEPTION_DONE.test(s)) return 'dna';
    if (EXCEPTION_GONE.test(s)) return 'gone';
    return Number(ev.start) * 1000 <= now ? 'used' : 'booked';
  }
  function statusOfLine(l) {
    const s = String(l.apptStatus || '').trim().toLowerCase();
    if (s === 'attended') return 'used';
    if (s === 'did not attend') return 'dna';
    if (s === 'booked') return 'booked';
    return s ? 'gone' : 'none';
  }
  const counts = (s) => s.status === 'used' || s.status === 'dna';

  // ------------------------------------------------------------------ working it out

  function addMonths(ms, n) {
    const d = new Date(ms), day = d.getDate();
    d.setMonth(d.getMonth() + n);
    if (d.getDate() !== day) d.setDate(0);   // 31 Jan + 1 month: the end of February
    return d.getTime();
  }

  // lines: the Invoices report's fee lines; events: calendar appointments. Returns { byEvent, byPatient }.
  function build(lines, events, now, expiryMonths) {
    const byInv = new Map();
    lines.forEach((l) => { if (l.invoiceId) { if (!byInv.has(l.invoiceId)) byInv.set(l.invoiceId, []); byInv.get(l.invoiceId).push(l); } });
    const evByInv = new Map();
    events.forEach((e) => {
      if (!e || e.type === 'personal' || !e.invoiceID || !e.linkPaGId) return;
      const k = String(e.invoiceID);
      if (!evByInv.has(k)) evByInv.set(k, []);
      evByInv.get(k).push(e);
    });
    const sessions = [];
    const payerToPatient = new Map();
    const pending = [];
    byInv.forEach((ls, inv) => {
      const evs = (evByInv.get(String(inv)) || []).slice().sort((a, b) => Number(a.start) - Number(b.start));
      const pk = ls.filter((l) => PACKAGE.test(l.code) || FOLLOW.test(l.code));
      if (evs.length) evs.forEach((e) => { if (ls[0].payerId) payerToPatient.set(ls[0].payerId, String(e.linkPaGId)); });
      if (!pk.length) {
        // A self-funded appointment that isn't a package fee: kept to warn when sessions are left.
        if (ls.some((l) => /^SF-/i.test(l.code))) evs.forEach((e) => sessions.push({ patient: String(e.linkPaGId), eventId: String(e.id), start: Number(e.start) * 1000, code: '', other: true, status: statusOfEvent(e, now) }));
        return;
      }
      let pairs;
      if (evs.length === ls.length) pairs = ls.map((l, i) => [l, evs[i]]);
      else if (evs.length === 1 && pk.length === 1) pairs = [[pk[0], evs[0]]];
      else pairs = pk.map((l) => [l, null]);
      pairs.forEach(([l, e]) => {
        if (!PACKAGE.test(l.code) && !FOLLOW.test(l.code)) return;
        if (e) sessions.push({ patient: String(e.linkPaGId), eventId: String(e.id), start: Number(e.start) * 1000, code: l.code, status: statusOfEvent(e, now) });
        else pending.push(l);
      });
    });
    // Lines with no appointment found (several on one invoice that didn't pair): the patient from another invoice of the
    // same payer, the invoice's date, the report's status.
    pending.forEach((l) => {
      const patient = payerToPatient.get(l.payerId);
      const when = U().parseDay(l.date);
      if (!patient || when === null) return;
      const status = statusOfLine(l);
      if (status === 'none' && !PACKAGE.test(l.code)) return;
      sessions.push({ patient, eventId: null, start: when, code: l.code, status: status === 'none' ? 'gone' : status, fromReport: true });
    });

    const byPatient = new Map();
    sessions.sort((a, b) => a.start - b.start).forEach((s) => { if (!byPatient.has(s.patient)) byPatient.set(s.patient, []); byPatient.get(s.patient).push(s); });
    const byEvent = new Map();
    const packs = new Map();
    byPatient.forEach((ss, patient) => {
      const list = [];
      let cur = null;
      ss.forEach((s) => {
        const m = s.code.match(PACKAGE);
        if (m) {
          if (cur) cur.next = true;
          cur = { patient, start: s.start, size: +m[2], kind: m[1].toUpperCase(), sessions: [], others: [], expiry: addMonths(s.start, expiryMonths) };
          list.push(cur);
        }
        if (s.other) { if (cur) cur.others.push(s); }
        else if (cur && (m || FOLLOW.test(s.code))) cur.sessions.push(s);
        else s.orphan = true;
        s.pack = s.other ? null : (s.orphan ? null : cur);
        if (s.eventId) byEvent.set(s.eventId, s);
      });
      list.forEach((p) => {
        let n = 0;
        p.sessions.forEach((s) => {
          if (counts(s) || s.status === 'booked') { n += 1; s.n = n; s.over = n > p.size; }
          s.late = s.start > p.expiry && (counts(s) || s.status === 'booked');
        });
        p.used = p.sessions.filter(counts).length;
        p.booked = p.sessions.filter((s) => s.status === 'booked').length;
        p.left = p.size - p.used - p.booked;
        // Unused sessions when the next package started, or when it expired.
        p.unusedAtEnd = (p.next || p.expiry < now) ? Math.max(0, p.size - p.used) : 0;
      });
      packs.set(patient, list);
    });
    return { byEvent, packs };
  }

  // ------------------------------------------------------------------ data (per PC, 30 minutes)

  const st = () => U().storage('upc-pkg:');
  let mem = null, loading = null;
  async function data(force) {
    const now = Date.now();
    if (!force && mem && now - mem.at < FRESH_MS) return mem;
    if (loading) return loading;
    loading = (async () => {
      try {
        const day0 = new Date(); day0.setHours(0, 0, 0, 0);
        const from = day0.getTime() - BACK_DAYS * 864e5, to = day0.getTime() + AHEAD_DAYS * 864e5;
        let raw = force ? null : st().get('raw', null);
        if (!raw || now - raw.at > FRESH_MS || raw.v !== VERSION) {
          if (force && U().calendar.forget) U().calendar.forget();
          const [lines, events] = await Promise.all([
            U().reports.feeLines(U().dayLabel(from), U().dayLabel(to)),
            U().calendar.appointments(from, to),
          ]);
          // Kept small: only what the count needs (no names).
          const keepLines = lines.filter((l) => l.invoiceId).map((l) => ({ invoiceId: l.invoiceId, date: l.date, payerId: l.payerId, code: l.code, apptStatus: l.apptStatus }));
          const keepEvents = events.filter((e) => e && e.invoiceID && e.linkPaGId).map((e) => ({ id: e.id, type: e.type, start: e.start, invoiceID: e.invoiceID, linkPaGId: e.linkPaGId, appointmentStatus: e.appointmentStatus }));
          raw = { at: now, v: VERSION, lines: keepLines, events: keepEvents };
          st().set('raw', raw);
        }
        mem = Object.assign({ at: raw.at }, build(raw.lines, raw.events, Date.now(), months()));
        return mem;
      } finally { loading = null; }
    })();
    return loading;
  }

  // ------------------------------------------------------------------ the sidebar

  const esc = (s) => U().esc(s);
  const day = (ms) => U().dayLabel(ms);
  function row(label, value) { return '<div class="viewRow"><span class="label">' + esc(label) + '</span> <span class="data">' + value + '</span></div>'; }

  // What to say for this appointment: its package (or the patient's package that covers its date), and warnings.
  function describe(d, eventId, ev) {
    const s = d.byEvent.get(String(eventId));
    const patient = s ? s.patient : ev && ev.linkPaGId ? String(ev.linkPaGId) : null;
    const list = patient ? d.packs.get(patient) || [] : [];
    const start = s ? s.start : ev ? Number(ev.start) * 1000 : null;
    let p = s && s.pack;
    if (!p && start !== null) p = list.filter((x) => x.start <= start).pop() || null;
    const warn = [];
    if (s && s.orphan) warn.push('Package follow-up, but no package fee found before it.');
    if (!p) return warn.length ? { p: null, s, warn } : null;
    const live = start !== null && start <= p.expiry && !p.next;
    if (s && s.other) {
      if (!live || p.left <= 0) return null;   // a normal fee after the package is done: nothing to say
      warn.push('This appointment has a normal fee, but the package has ' + p.left + ' session' + (p.left === 1 ? '' : 's') + ' left.');
    } else if (!s && !live) return null;
    if (s && s.over) warn.push('Session ' + s.n + ' of a ' + p.size + '-session package: beyond the package.');
    if (s && s.late) warn.push('After the package expired on ' + day(p.expiry) + '.');
    if (s && PACKAGE.test(s.code)) {
      const prev = list[list.indexOf(p) - 1];
      if (prev && prev.unusedAtEnd) warn.push('Started while the last package still had ' + prev.unusedAtEnd + ' session' + (prev.unusedAtEnd === 1 ? '' : 's') + ' unused.');
    }
    if (!p.next && p.expiry < Date.now() && p.unusedAtEnd) warn.push('Expired on ' + day(p.expiry) + ' with ' + p.unusedAtEnd + ' session' + (p.unusedAtEnd === 1 ? '' : 's') + ' unused.');
    return { p, s, warn };
  }

  function html(d, eventId, ev) {
    const r = describe(d, eventId, ev);
    if (!r) return '';
    let h = '<div class="border-bottom-medium pb-3 upc-native upc-pkg" data-upc-packages data-id="' + esc(eventId) + '"><div class="control-group full-width border-bottom-0"><div class="secondary px-3">';
    h += '<h3 class="pl-0">Package</h3><div class="viewData">';
    if (r.p) {
      const p = r.p;
      h += row('Package', esc(p.size + ' sessions' + (p.kind === 'IA' ? ' (inc. assessment)' : '')));
      h += row('Started', esc(day(p.start)));
      if (r.s && r.s.n && !r.s.other) h += row('This appointment', esc('Session ' + r.s.n + ' of ' + p.size));
      h += row('Booked', esc(String(p.booked)));
      h += row('Left', esc(String(Math.max(0, p.left))));
      // As Halaxy's claim section: the date, then the count in brackets.
      h += row('Expiry', esc(day(p.expiry)) + ' <span>' + esc('(' + p.used + ' / ' + p.size + ' sessions used)') + '</span>');
    }
    h += '</div>';
    r.warn.filter(Boolean).forEach((w) => { h += '<div class="alert alert-warning upc-warn mt-2 mb-0">' + esc(w) + '</div>'; });
    h += '</div></div></div>';
    return h;
  }

  function eventOf(id) {
    const HC = window.HkCalendar;
    const list = HC && HC.eventsView && HC.eventsView.model ? HC.eventsView.model.models : [];
    const m = list.find((x) => String(x.id) === String(id) || String(x.get && x.get('id')) === String(id));
    return m ? (m.attributes || m) : null;
  }

  let showing = null;   // the appointment id the sidebar shows
  function tellHealthCheck(e) {
    const message = (e && e.message) || String(e);
    if (!/has changed/.test(message)) return;
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: FILE, message }) }));
  }
  async function sidebar() {
    const panel = document.getElementById('RightHandPanel');
    const edit = panel && panel.querySelector('a.editAppointment[data-appointmentid]');
    const id = edit && edit.getAttribute('data-appointmentid');
    const have = panel && panel.querySelector('[data-upc-packages]');
    if (!id) { showing = null; return; }
    if (have && have.dataset.id === id) return;
    if (showing === id && !have) return;   // being worked out, or nothing to show
    if (have) have.remove();
    showing = id;
    const fees = panel.querySelector('table.appointment-detail-fee-table');
    const anchor = fees && fees.closest('.border-bottom-medium');
    if (!anchor || !U() || !U().reports || !U().reports.feeLines) return;
    const ev = eventOf(id);
    let d;
    try {
      d = await data(false);
      // An appointment booked since the last check, for a patient with a package: check again once.
      if (!d.byEvent.has(String(id)) && ev && ev.linkPaGId && d.packs.has(String(ev.linkPaGId)) && Date.now() - d.at > 60e3) d = await data(true);
    } catch (e) {
      tellHealthCheck(e);
      if (showing !== id) return;
      anchor.insertAdjacentHTML('afterend', '<div class="border-bottom-medium pb-3 upc-native upc-pkg" data-upc-packages data-id="' + esc(id) + '"><div class="secondary px-3">' +
        '<div class="alert alert-danger upc-err mb-0">Package count not available: ' + esc((e && e.message) || String(e)) + '</div></div></div>');
      return;
    }
    const now = document.getElementById('RightHandPanel');
    const still = now && now.querySelector('a.editAppointment[data-appointmentid]');
    if (!still || still.getAttribute('data-appointmentid') !== id || now.querySelector('[data-upc-packages]')) return;
    const h = html(d, id, ev);
    const at = now.querySelector('table.appointment-detail-fee-table');
    const box = at && at.closest('.border-bottom-medium');
    if (h && box) box.insertAdjacentHTML('afterend', h);
  }

  let queued = false;
  function start() {
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; sidebar().catch(() => {}); });
    }).observe(document.body, { childList: true, subtree: true });
    sidebar().catch(() => {});
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.upcPackages = { version: VERSION, build, describe, data, forget() { mem = null; try { U().storage('upc-pkg:').del('raw'); } catch (e) { /* */ } } };
})();
