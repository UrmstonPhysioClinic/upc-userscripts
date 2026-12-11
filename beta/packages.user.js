// ==UserScript==
// @name         UPC Billing: Packages (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.3.6
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/packages.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/packages.user.js
// @description  Prepaid packages: sessions used, booked and left, and the expiry, in the appointment's sidebar, with warnings; a session badge on package and referral appointments in the calendar; extend a package or excuse a DNA (Script settings decides who).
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
 *  - Worked out again every 30 minutes, never kept as a running total (a stored count goes stale when a patient cancels
 *    online): Halaxy's Invoices report (every fee line with its code and appointment status) joined to the calendar (each
 *    appointment's date, status and patient) by invoice; where several appointments share one invoice they are paired
 *    with its lines in date order. One PC works it out and shares it with the others (0.3.0).
 *  - Referrals too (0.3.0): the Referral report's used count and limit for each patient's latest referral per insurer,
 *    and the insurer appointments since its date, give each referral appointment its badge ("[3/5]", "[3]" with no limit).
 *  - Shown in the appointment's sidebar (#RightHandPanel) after Fees, laid out like Halaxy's claim section.
 *  - A badge "[3/5]" on each package appointment in the calendar (drawn by Calendar controls from this PC's list).
 *  - Excusing a DNA and extending a package (0.2.0): a stamped line in an Admin Note on the patient ("UPC packages"),
 *    read back each time. Only for the people in the clinic setting "Extend a package or excuse a DNA".
 */
(() => {
  'use strict';
  if (window.__hxPackages) return;
  window.__hxPackages = true;

  const VERSION = '0.3.6';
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

  // lines: the Invoices report's fee lines; events: calendar appointments. Returns { byEvent, byPatient }: the package and
  // self-funded sessions found, by appointment and by patient (in date order). Packages are made per patient by packsOf.
  function build(lines, events, now) {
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
      if (evs.length && ls[0].payerId) payerToPatient.set(ls[0].payerId, String(evs[0].linkPaGId));
      // An insurer's fee (on the patient's invoice; the funder column names the insurer): kept for the referral count.
      const ins = ls.filter((l) => l.funder && !/^self-funded$/i.test(l.funder) && !/^SF-/i.test(l.code));
      if (ins.length && !pk.length) {
        const pairs = evs.length === ls.length ? ls.map((l, i) => [l, evs[i]]) : evs.length === 1 ? [[ins[0], evs[0]]] : [];
        pairs.forEach(([l, e]) => { if (ins.includes(l)) sessions.push({ patient: String(e.linkPaGId), eventId: String(e.id), start: Number(e.start) * 1000, code: l.code, funder: l.funder, insurer: true, status: statusOfEvent(e, now) }); });
        return;
      }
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
    const byPatient = new Map(), byEvent = new Map();
    sessions.sort((a, b) => a.start - b.start).forEach((s) => {
      if (!byPatient.has(s.patient)) byPatient.set(s.patient, []);
      byPatient.get(s.patient).push(s);
      if (s.eventId) byEvent.set(s.eventId, s);
    });
    return { byEvent, byPatient };
  }

  // One patient's packages, with what's written in their notes (ov: excused DNA days, extended expiries by start day).
  // Sets each session's pack, number (n), over, late, excused and orphan.
  function packsOf(ss, expiryMonths, ov, now) {
    ov = ov || { excused: new Set(), extended: new Map() };
    const list = [];
    let cur = null;
    (ss || []).forEach((s) => {
      s.pack = null; s.n = 0; s.over = false; s.late = false; s.orphan = false;
      s.excused = s.status === 'dna' && ov.excused.has(day(s.start));
      const m = s.code.match(PACKAGE);
      if (m) {
        if (cur) cur.next = true;
        const ext = ov.extended.get(day(s.start));
        cur = { start: s.start, size: +m[2], kind: m[1].toUpperCase(), sessions: [], others: [], expiry: ext || addMonths(s.start, expiryMonths), extended: !!ext };
        list.push(cur);
      }
      if (s.other) { if (cur) cur.others.push(s); return; }
      if (cur) { cur.sessions.push(s); s.pack = cur; } else s.orphan = true;
    });
    const uses = (s) => counts(s) && !s.excused;
    list.forEach((p) => {
      let n = 0;
      p.sessions.forEach((s) => {
        if (uses(s) || s.status === 'booked') { n += 1; s.n = n; s.over = n > p.size; s.late = s.start > p.expiry; }
      });
      p.used = p.sessions.filter(uses).length;
      p.booked = p.sessions.filter((s) => s.status === 'booked').length;
      p.left = p.size - p.used - p.booked;
      p.unusedAtEnd = (p.next || p.expiry < now) ? Math.max(0, p.size - p.used) : 0;
    });
    return list;
  }

  // ------------------------------------------------------------------ the patient's note (excused DNAs, extensions)
  // One Admin Note per patient, first line "UPC packages", then one stamped line per decision, newest last:
  //   2026-12-03 11:52 Carl Healy: DNA on 01-Dec-2026 not counted   (or "... counted", which takes it back)
  //   2026-12-03 12:40 Carl Healy: package from 16-Jul-2026 extended to 30-Dec-2026
  const NOTE_HEAD = 'UPC packages';
  const DAY = '(\\d{2}-[A-Za-z]{3}-\\d{4})';
  const DNA_LINE = new RegExp('^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} .+?: DNA on ' + DAY + ' (not counted|counted)$', 'i');
  const EXT_LINE = new RegExp('^\\d{4}-\\d{2}-\\d{2} \\d{2}:\\d{2} .+?: package from ' + DAY + ' extended to ' + DAY + '$', 'i');
  function readNote(text) {
    const ov = { excused: new Set(), extended: new Map() };
    String(text || '').split('\n').forEach((l) => {
      let m = l.trim().match(DNA_LINE);
      if (m) { const d = day(U().parseDay(m[1])); if (/^not/i.test(m[2])) ov.excused.add(d); else ov.excused.delete(d); return; }
      m = l.trim().match(EXT_LINE);
      if (m) { const from = U().parseDay(m[1]), to = U().parseDay(m[2]); if (from !== null && to !== null) ov.extended.set(day(from), to); }
    });
    return ov;
  }
  const notes = new Map();   // patient -> { at, ov, note }
  async function notesOf(patient, force) {
    const had = notes.get(patient);
    if (!force && had && Date.now() - had.at < FRESH_MS) return had;
    const list = await U().adminNotes.list('patient', patient);
    const note = list.find((n) => n.text.split('\n')[0].trim() === NOTE_HEAD) || null;
    const got = { at: Date.now(), note, ov: readNote(note ? note.text : '') };
    notes.set(patient, got);
    return got;
  }
  function stamp() {
    const d = new Date(), z = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + z(d.getMonth() + 1) + '-' + z(d.getDate()) + ' ' + z(d.getHours()) + ':' + z(d.getMinutes()) + ' ' + U().user.name([]);
  }
  async function writeLine(patient, line) {
    const now = await notesOf(patient, true);
    const text = stamp() + ': ' + line;
    if (now.note) await U().adminNotes.update('patient', patient, now.note.id, now.note.text + '\n' + text);
    else await U().adminNotes.add('patient', patient, NOTE_HEAD + '\n' + text);
    notes.delete(patient);
  }
  const canChange = () => !!(U() && U().settings && U().settings.def('packages.canChange') && U().settings.forMe('packages.canChange'));

  // ------------------------------------------------------------------ the counts, shared by every PC (0.3.0)
  // One PC works the counts out (the Invoices report, the Referral report and the calendar) when they are over 30 minutes
  // old and shares the result through UPC scripts (settings) ("UPC shared list: Session counts"); the other PCs read it
  // (CH, 3 Dec 2026: lighter on Halaxy than every PC running the reports). Only what the counts need, no names:
  //   pkg:  package patients' sessions [appointment id, start, fee code ('' for a normal self-funded fee), status]
  //   refs: each patient's latest referral per insurer from the last 9 months, with the insurer sessions booked under it
  //   rb:   the referral badge per appointment ("3/5", or "3" with no limit), from 30 days back
  const DATA_V = 3;
  const REF_MONTHS = 24;   // referrals from 2 years back, so one still live after 9 months is known (CH, 9 Dec 2026)
  const st = () => U().storage('upc-pkg:');
  const list = () => U().sharedResult('Session counts');
  let mem = null, loading = null;

  function referralBadges(byPatient, refs, now) {
    const rb = {}, from = now - 30 * 864e5;
    Object.keys(refs).forEach((patient) => {
      const ss = byPatient.get(patient) || [];
      refs[patient].forEach((r) => {
        const mine = ss.filter((x) => x.insurer && x.funder === r.f && x.start >= r.d);
        const attended = mine.filter((x) => x.status === 'used'), booked = mine.filter((x) => x.status === 'booked');
        r.b = booked.length;
        r.a = attended.length;
        const put = (x, n) => { if (x.eventId && x.start >= from) rb[x.eventId] = r.l ? n + '/' + r.l : String(n); };
        attended.forEach((x, i) => { const n = r.u - (attended.length - 1 - i); put(x, n >= 1 ? n : i + 1); });
        booked.forEach((x, j) => put(x, r.u + j + 1));
      });
    });
    return rb;
  }
  async function compute(now) {
    const day0 = new Date(); day0.setHours(0, 0, 0, 0);
    const from = day0.getTime() - BACK_DAYS * 864e5, to = day0.getTime() + AHEAD_DAYS * 864e5;
    const [lines, events, referrals] = await Promise.all([
      U().reports.feeLines(U().dayLabel(from), U().dayLabel(to)),
      U().calendar.appointments(from, to),
      U().reports.referrals(U().dayLabel(addMonths(day0.getTime(), -REF_MONTHS))),
    ]);
    const b = build(lines, events, now);
    const pkg = {};
    b.byPatient.forEach((ss, patient) => {
      const own = ss.filter((x) => !x.insurer);
      if (own.some((x) => PACKAGE.test(x.code) || FOLLOW.test(x.code))) pkg[patient] = own.map((x) => [x.eventId, x.start, x.other ? '' : x.code, x.status]);
    });
    const refs = {};
    referrals.forEach((r) => {
      const list = refs[r.patientId] || (refs[r.patientId] = []);
      const i = list.findIndex((x) => x.f === r.funder);
      const it = { f: r.funder, t: r.type, d: r.date, x: r.expiry, u: r.used, l: r.limit };
      if (i < 0) list.push(it); else if (r.date > list[i].d) list[i] = it;
    });
    const rb = referralBadges(b.byPatient, refs, now);
    return { at: now, v: DATA_V, pkg, refs, rb };
  }
  // The shared result as the sidebar and the badges use it.
  function expand(r) {
    const byPatient = new Map(), byEvent = new Map();
    Object.keys(r.pkg || {}).forEach((patient) => {
      const ss = r.pkg[patient].map(([eventId, start, code, status]) => ({ patient, eventId, start, code, status, other: code === '' }));
      byPatient.set(patient, ss);
      ss.forEach((x) => { if (x.eventId) byEvent.set(String(x.eventId), x); });
    });
    return { at: r.at, byPatient, byEvent, refs: r.refs || {}, rb: r.rb || {} };
  }
  // force: work it out now (an appointment the counts don't know yet), and share it.
  async function data(force) {
    if (!force && mem && Date.now() - mem.pulledAt < 10 * 60e3 && Date.now() - mem.at < FRESH_MS) return mem;
    if (loading) return loading;
    loading = (async () => {
      try {
        const L = list();
        let r = null;
        try { await L.pull(st(), force ? 0 : 5 * 60e3); r = st().get('result', null); } catch (e) { r = st().get('result', null); }
        const usable = r && r.v === DATA_V;
        // A login that can't run the reports (most clinicians can't see Finance reports: Diana, 11 Dec 2026) uses the
        // shared counts another login worked out, however old, and doesn't try again for 6 hours. Only with no shared
        // counts at all is its error shown (and reported).
        const me = (U().user && U().user.name([])) || '', cant = st().get('cannot', null);
        const blocked = usable && cant && cant.who === me && Date.now() - cant.at < 6 * 3600e3;
        if (!blocked && (force || !usable || Date.now() - r.at > FRESH_MS)) {
          let mine = false;
          try { mine = await L.claim(); } catch (e) { /* work it out here anyway when there is nothing */ }
          if (mine || force || !usable) {
            let fresh = null;
            try { fresh = await compute(Date.now()); } catch (e) {
              if (!usable) throw e;
              st().set('cannot', { who: me, at: Date.now() });
            }
            if (fresh) {
              st().set('result', fresh);
              r = fresh;
              if (mine || force) await L.push(fresh).catch((e) => tellHealthCheck(e));
            }
          }
        }
        mem = Object.assign(expand(r), { pulledAt: Date.now() });
        badges(mem);
        return mem;
      } finally { loading = null; }
    })();
    return loading;
  }

  // ------------------------------------------------------------------ calendar badges
  // "[3/5]" before the patient's name on each package and referral appointment: Calendar controls adds it when it draws
  // the calendar, from this list on the PC (as Missing details' warning sign). Package badges follow the notes this PC
  // has read (an excused DNA is left out once that patient's sidebar has been opened here).
  function badges(d) {
    const out = Object.assign({}, d.rb);
    d.byPatient.forEach((ss, patient) => {
      if (!ss.some((x) => PACKAGE.test(x.code))) return;
      const had = notes.get(patient);
      packsOf(ss, months(), had && had.ov, Date.now());
      ss.forEach((x) => { if (x.eventId && x.pack && x.n) out[x.eventId] = x.n + '/' + x.pack.size; });
    });
    try { localStorage.setItem('upc-pkg:badges', JSON.stringify(out)); } catch (e) { /* storage full or blocked */ }
    try { const HC = window.HkCalendar; if (HC && HC.eventsView && HC.eventsView.render) HC.eventsView.render(); } catch (e) { /* the next redraw shows them */ }
  }

  // ------------------------------------------------------------------ the sidebar

  const esc = (s) => U().esc(s);
  const day = (ms) => U().dayLabel(ms);
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');
  function row(label, value) { return '<div class="viewRow"><span class="label">' + esc(label) + '</span> <span class="data">' + value + '</span></div>'; }

  // What to say for this appointment: its package (or the patient's package that covers its date), and warnings.
  function describe(d, eventId, ev, ov) {
    const s0 = d.byEvent.get(String(eventId));
    const patient = s0 ? s0.patient : ev && ev.linkPaGId ? String(ev.linkPaGId) : null;
    const ss = patient ? d.byPatient.get(patient) || [] : [];
    if (!ss.some((x) => PACKAGE.test(x.code) || FOLLOW.test(x.code))) return null;
    const list = packsOf(ss, months(), ov, Date.now());
    const s = s0;
    const start = s ? s.start : ev ? Number(ev.start) * 1000 : null;
    let p = s && s.pack;
    if (!p && start !== null) p = list.filter((x) => x.start <= start).pop() || null;
    const warn = [];
    if (s && s.orphan) warn.push('Package follow-up, but no package fee found before it.');
    if (!p) return warn.length ? { patient, p: null, s, warn } : null;
    const live = start !== null && start <= p.expiry && !p.next;
    if (s && s.other) {
      if (!live || p.left <= 0) return null;   // a normal fee after the package is done: nothing to say
      warn.push('This appointment has a normal fee, but the package has ' + plural(p.left, 'session') + ' left.');
    } else if (!s && !live) return null;
    if (s && s.over) warn.push('Session ' + s.n + ' of a ' + p.size + '-session package: beyond the package.');
    if (s && s.late) warn.push('After the package expired on ' + day(p.expiry) + '.');
    if (s && PACKAGE.test(s.code)) {
      const prev = list[list.indexOf(p) - 1];
      if (prev && prev.unusedAtEnd) warn.push('Started while the last package still had ' + plural(prev.unusedAtEnd, 'session') + ' unused.');
    }
    if (!p.next && p.expiry < Date.now() && p.unusedAtEnd) warn.push('Expired on ' + day(p.expiry) + ' with ' + plural(p.unusedAtEnd, 'session') + ' unused.');
    return { patient, p, s, warn };
  }

  function html(r, eventId, noteErr) {
    let h = '<div class="border-bottom-medium pb-3 upc-native upc-pkg" data-upc-packages data-id="' + esc(eventId) + '"><div class="control-group full-width border-bottom-0"><div class="secondary px-3">';
    h += '<h3 class="pl-0">Package</h3><div class="viewData">';
    const can = canChange() && !noteErr;
    const B = U().ui.btn('light') + ' btn-sm ml-1';
    if (r.p) {
      const p = r.p;
      h += row('Package', esc(plural(p.size, 'session') + (p.kind === 'IA' ? ' (inc. assessment)' : '')));
      h += row('Started', esc(day(p.start)));
      if (r.s && !r.s.other && r.s.pack === p) {
        let what = r.s.n ? 'Session ' + r.s.n + ' of ' + p.size : '';
        if (r.s.status === 'dna') what = r.s.excused ? 'Did not attend, not counted' : what + ' (did not attend)';
        let btn = '';
        if (can && r.s.status === 'dna') {
          btn = r.s.excused ? ' <button type="button" class="' + B + '" data-upc-pkg="count">Count this DNA</button>'
            : ' <button type="button" class="' + B + '" data-upc-pkg="excuse">Don\'t count this DNA</button>';
        }
        if (what) h += row('This appointment', esc(what) + btn);
      }
      h += row('Booked', esc(String(p.booked)));
      h += row('Left', esc(String(Math.max(0, p.left))));
      // As Halaxy's claim section: the date, then the count in brackets.
      h += row('Expiry', esc(day(p.expiry)) + ' <span>' + esc('(' + p.used + ' / ' + p.size + ' sessions used)') + '</span>' +
        (p.extended ? ' <span class="text-muted">extended</span>' : '') + (can ? ' <button type="button" class="' + B + '" data-upc-pkg="extend">Extend</button>' : ''));
    }
    h += '</div>';
    if (noteErr) h += '<div class="alert alert-warning upc-warn mt-2 mb-0">' + esc('Excused DNAs and extensions not read: ' + noteErr) + '</div>';
    r.warn.forEach((w) => { h += '<div class="alert alert-warning upc-warn mt-2 mb-0">' + esc(w) + '</div>'; });
    h += '</div></div></div>';
    return h;
  }

  function eventOf(id) {
    const HC = window.HkCalendar;
    const list = HC && HC.eventsView && HC.eventsView.model ? HC.eventsView.model.models : [];
    const m = list.find((x) => String(x.id) === String(id) || String(x.get && x.get('id')) === String(id));
    return m ? (m.attributes || m) : null;
  }

  let working = null;   // the appointment id being worked out
  let blank = null;     // an appointment with nothing to show (not worked out again on every change in the page)
  let current = null;   // { id, r } for the buttons
  function tellHealthCheck(e) {
    const message = (e && e.message) || String(e);
    // Every error shown in the panel, not just "has changed" (CH, 11 Dec 2026: an error on Diana's login reached nobody;
    // the health check now sends a task for problems on other logins).
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: FILE, message }) }));
  }
  const panelId = () => {
    const panel = document.getElementById('RightHandPanel');
    const edit = panel && panel.querySelector('a.editAppointment[data-appointmentid]');
    return edit ? edit.getAttribute('data-appointmentid') : null;
  };
  function place(id, h) {
    const panel = document.getElementById('RightHandPanel');
    if (!panel || panelId() !== id) return;
    const old = panel.querySelector('[data-upc-packages]');
    if (old) old.remove();
    const at = panel.querySelector('table.appointment-detail-fee-table');
    const box = at && at.closest('.border-bottom-medium');
    if (h && box) box.insertAdjacentHTML('afterend', h);
  }
  async function sidebar(again) {
    const id = panelId();
    const panel = document.getElementById('RightHandPanel');
    const have = panel && panel.querySelector('[data-upc-packages]');
    if (!id) { blank = null; return; }
    if (!again) {
      if (have && have.dataset.id === id) return;
      if (working === id || blank === id) return;
    }
    if (have && have.dataset.id !== id) have.remove();
    working = id;
    try { await show(id, panel); } finally { if (working === id) working = null; }
  }
  async function show(id, panel) {
    blank = null;
    if (!panel.querySelector('table.appointment-detail-fee-table') || !U() || !U().reports || !U().reports.feeLines) return;
    const ev = eventOf(id);
    let d;
    try {
      d = await data(false);
      // An appointment booked since the last check, for a patient with a package: check again once.
      if (!d.byEvent.has(String(id)) && ev && ev.linkPaGId && d.byPatient.has(String(ev.linkPaGId)) && Date.now() - d.at > 60e3) d = await data(true);
    } catch (e) {
      tellHealthCheck(e);
      place(id, '<div class="border-bottom-medium pb-3 upc-native upc-pkg" data-upc-packages data-id="' + esc(id) + '"><div class="secondary px-3">' +
        '<div class="alert alert-danger upc-err mb-0">' + esc('Package count not available: ' + ((e && e.message) || String(e))) + '</div></div></div>');
      return;
    }
    let r = describe(d, id, ev, null);
    if (!r) { current = null; blank = id; place(id, ''); return; }
    let noteErr = '';
    try { r = describe(d, id, ev, (await notesOf(r.patient, false)).ov) || r; } catch (e) { tellHealthCheck(e); noteErr = (e && e.message) || String(e); }
    current = { id, r, d, ev };
    place(id, html(r, id, noteErr));
  }

  // ------------------------------------------------------------------ the buttons (Script settings decides who sees them)

  async function act(kind, btn) {
    const c = current;
    if (!c || !c.r || !c.r.p) return;
    const { r } = c;
    const busy = (on) => { btn.disabled = on; };
    try {
      if (kind === 'excuse' || kind === 'count') {
        busy(true);
        await writeLine(r.patient, 'DNA on ' + day(r.s.start) + (kind === 'excuse' ? ' not counted' : ' counted'));
        U().ui.toast(kind === 'excuse' ? 'This DNA is no longer counted.' : 'This DNA is counted again.', { kind: 'success' });
        await sidebar(true);
        if (mem) badges(mem);
        return;
      }
      if (kind === 'extend') extend(c);
    } catch (e) {
      busy(false);
      U().ui.toast('Not changed: ' + ((e && e.message) || String(e)), { kind: 'danger' });
    }
  }
  const iso = (ms) => { const x = new Date(ms), z = (n) => String(n).padStart(2, '0'); return x.getFullYear() + '-' + z(x.getMonth() + 1) + '-' + z(x.getDate()); };
  function extend(c) {
    const p = c.r.p;
    const dlg = U().ui.dialog({ title: 'Extend Package', small: true, key: 'upc-pkg-extend' });
    if (!dlg) return;
    dlg.body.innerHTML = '<p>' + esc('Package from ' + day(p.start) + ', expiring ' + day(p.expiry) + '.') + '</p>' +
      '<label for="upc-pkg-to">New expiry</label><input id="upc-pkg-to" type="date" class="form-control" value="' + iso(addMonths(p.expiry, 1)) + '" min="' + iso(p.expiry + 864e5) + '">' +
      '<div class="upc-pkg-err"></div><div class="text-right mt-3"><button type="button" class="' + U().ui.btn('outline') + '" data-upc-close>Cancel</button> ' +
      '<button type="button" class="' + U().ui.btn('primary') + '" data-upc-pkg-save>Save</button></div>';
    // Halaxy's own date picker (CH, 3 Dec 2026: always), as dd-Mon-yyyy; the box keeps its ISO value for the check below.
    U().ui.datePicker(dlg.body.querySelector('#upc-pkg-to'));
    dlg.body.querySelector('[data-upc-pkg-save]').addEventListener('click', async (e) => {
      const b = e.currentTarget, v = dlg.body.querySelector('#upc-pkg-to').value;
      const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v);
      const to = m ? new Date(+m[1], +m[2] - 1, +m[3]).getTime() : NaN;
      const err = dlg.body.querySelector('.upc-pkg-err');
      if (!m || !(to > p.expiry)) { err.innerHTML = '<div class="alert alert-danger upc-err mt-2 mb-0">Choose a date after ' + esc(day(p.expiry)) + '.</div>'; return; }
      b.disabled = true;
      try {
        await writeLine(c.r.patient, 'package from ' + day(p.start) + ' extended to ' + day(to));
        dlg.close();
        U().ui.toast('Package extended to ' + day(to) + '.', { kind: 'success' });
        await sidebar(true);
        if (mem) badges(mem);
      } catch (x) {
        b.disabled = false;
        err.innerHTML = '<div class="alert alert-danger upc-err mt-2 mb-0">' + esc('Not changed: ' + ((x && x.message) || String(x))) + '</div>';
      }
    });
  }

  // ------------------------------------------------------------------ start

  let queued = false;
  function start() {
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; sidebar(false).catch(() => {}); });
    }).observe(document.body, { childList: true, subtree: true });
    document.addEventListener('click', (e) => {
      const b = e.target.closest && e.target.closest('[data-upc-packages] [data-upc-pkg]');
      if (b) { e.preventDefault(); act(b.getAttribute('data-upc-pkg'), b); }
    });
    sidebar(false).catch(() => {});
    // Badges on the calendar: worked out once the calendar is open in a tab someone is looking at (one report request,
    // then every 30 minutes at most on this PC, like any read).
    const tick = () => {
      if (!/\/calendar/.test(location.pathname) || document.hidden || !U() || !U().reports || !U().reports.feeLines) return;
      if (U().http && U().http.pausedFor && U().http.pausedFor() > 0) return;
      data(false).catch((e) => tellHealthCheck(e));
    };
    setTimeout(tick, 4000);
    setInterval(tick, 10 * 60e3);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  // For Booking fee (0.3.1): the patient's package that covers `at` with sessions left, and their referrals.
  async function forBooking(patient, at) {
    const d = await data(false);
    const ss = d.byPatient.get(String(patient)) || [];
    let pkg = null;
    if (ss.length) {
      const had = notes.get(String(patient));
      const p = packsOf(ss, months(), had && had.ov, Date.now()).filter((x) => x.start <= at).pop();
      if (p && !p.next && at <= p.expiry && p.left > 0) pkg = { left: p.left, expiry: p.expiry, size: p.size };
    }
    return { pkg, refs: (d.refs[String(patient)] || []).map((r) => Object.assign({}, r)) };
  }

  window.upcPackages = { version: VERSION, build, packsOf, readNote, describe, data, forBooking, forget() { mem = null; notes.clear(); try { U().storage('upc-pkg:').del('raw'); } catch (e) { /* */ } } };
})();
