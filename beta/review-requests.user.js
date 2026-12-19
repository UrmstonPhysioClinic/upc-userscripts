// ==UserScript==
// @name         UPC Patients: Review requests (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.5.24
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/review-requests.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/review-requests.user.js
// @description  Patients > Review requests (CH only): patients who have finished treatment with a good outcome in their notes, Progress Update form or Feedback Request survey, ready to be sent the Review Request follow-up. Send it or mark "No review request" from the list, after confirming.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Review requests (agreed with CH, 10 Nov 2026).
 *
 *  - Finished, asked while it's fresh (CH, 10 Nov 2026: "2 to 8 weeks is a long time"): nothing
 *    booked, the last appointment wasn't cancelled or missed, and either the last notes say treatment
 *    has finished ("discharged", "goals met", "self-managing", "see as needed"), from the day after
 *    that visit, or 2 weeks have passed with nothing booked. Nobody last seen over 4 weeks ago.
 *    One calendar request for everyone.
 *  - Left out: anyone with a "Review Request" follow-up already (Tasks & Follow-Ups, one request),
 *    under-16s, anyone with an unpaid invoice of their own, and anyone marked "Don't ask this time" for this visit.
 *  - "Don't ask this time" (CH, 16 Nov 2026; replaces the "No review request" label, which is no longer read): kept in
 *    the shared Admin Note "UPC shared checks: Review requests" as the patient and the last visit it applies to, so
 *    they are suggested again after a new visit.
 *  - Feedback Request survey (11 Nov 2026): the latest response from this course of treatment (matched by name, checked
 *    against the date of birth): Excellent counts for, Below expected against.
 *  - Good outcome: the latest Progress Update form ("How have your symptoms changed ... -5 to 5":
 *    +4 or +5) and phrases in the last two clinical notes ("100% better", "pain-free", "back to
 *    running", "goals met", "discharged" ...). Phrases such as "not 100%", "worse", "flare-up",
 *    "referred to GP" count against. Notes are read in the browser only: what's kept is the patient,
 *    the dates and which kinds of phrase matched, never the note text.
 *  - Send review request: Halaxy's Add Follow-Up with the Review Request template, by email, for the next
 *    weekday at 10:30 (CH, 10 Nov 2026: "whatever creates the least work and drives the most conversions";
 *    review sellers' data favours weekday late mornings). Only the email template is used, not the
 *    follow-up template, which would set its own time. If Halaxy has an email template called
 *    "Review Reminder", a reminder is added for a week later at the same time; without one, nothing more.
 *    Don't ask: adds the "No review request" label on the patient's Edit page. Both ask first.
 *  - Practitioner: who the patient last saw. Below a "Done" line (CH, 24 Nov 2026, as in Open-ended recalls): Asked
 *    (the latest Review Request follow-up, Sent or Scheduled) and Not asked ("Don't ask this time", with Undo), for the
 *    same window; a patient acted on here moves down at once.
 *  - Shown only to CH (by Halaxy sign-in). The menu count is refreshed at most every 12 hours in the
 *    visible tab, shared across tabs, skipped while Halaxy has asked scripts to pause. Each patient's
 *    result is kept for a week, so only newly finished patients are read again.
 */
(() => {
  'use strict';
  if (window.__hxReviewRequests) return;
  window.__hxReviewRequests = true;

  const VERSION = '0.5.24';
  const ROUTE = 'upc-review-requests';
  const MENU_CLS = 'upc-rr-menu';
  const ALLOWED = () => rule('reviewRequests.people', ['Carl Healy']);   // CH, 10 Nov 2026: just me for now
  const TEMPLATE = 'Review Request';       // follow-up template and email template
  const REMINDER = 'Review Reminder';      // optional: used only if CH sets it up in Halaxy
  // Clinic settings (Script settings > Clinic settings; core's UPC.settings), with the defaults if core is older.
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const SEND_AT = () => String(rule('reviewRequests.sendAt', '10:30')).split(':').map(Number);   // weekday late morning

  // The next weekday 10:30 that's at least 15 minutes away.
  function sendTime(from) {
    const d = new Date(from || Date.now());
    d.setHours(SEND_AT()[0], SEND_AT()[1], 0, 0);
    if (d.getTime() < Date.now() + 15 * 60e3) d.setDate(d.getDate() + 1);
    while (d.getDay() === 0 || d.getDay() === 6) d.setDate(d.getDate() + 1);
    return d;
  }
  const whenLabel = (d) => ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'][d.getDay()] + ' ' + label(d.getTime()) + ' at ' +
    String(d.getHours()).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0');
  const DAY = 86400e3;
  const SAID_DAYS = 1, QUIET_DAYS = () => rule('reviewRequests.quietDays', 14), MAX_DAYS = () => rule('reviewRequests.maxDays', 28), MIN_AGE = () => rule('reviewRequests.minAge', 16);
  const FINISHED = ['discharged', 'goals met', 'no further treatment', 'self-managing', 'see as needed'];   // phrase kinds that say treatment has finished
  const REFRESH_EVERY = 12 * 3600e3, PAGE_FRESH = 30 * 60e3, KEEP = 7 * DAY;
  // Live list (core's UPC.live; CH, 18 Dec 2026): never shown past its limit, and a request sent or "Don't ask this time"
  // shows as done on every PC and after opening the page again (it used to offer Send review request again until the
  // next check). The record carries when the request is scheduled: "sent <when>[ reminder <when>]", "skipped", "undo".
  let lv = null;
  const live = () => lv || (lv = U().live('rq', { maxAge: PAGE_FRESH }));
  function syncDone(r) {
    if (!r) return;
    const recs = live().doneOf(r);
    Object.keys(recs).forEach((id) => {
      const v = recs[id];
      if (done.has(id) || undone.has(id)) return;
      const m = /^sent (.+?)(?: reminder (.+))?$/.exec(v);
      if (m) done.set(id, m[2] ? { sent: m[1], reminder: m[2] } : { sent: m[1] });
      else if (v === 'skipped') done.set(id, 'skipped');
    });
  }
  const KEY = 'upc-rr:';

  const U = () => window.UPC;
  const esc = (s) => U().esc(s);
  const store = { get: (k, d) => U().storage(KEY).get(k, d), set: (k, v) => U().storage(KEY).set(k, v), del: (k) => U().storage(KEY).del(k) };   // core's per-PC storage

  // Shared with every PC (CH, 16 Nov 2026; core's UPC.sharedResult): one PC works the list out and every PC
  // shows it, so the list (and its count) is the same everywhere and Halaxy is read once for the clinic.
  const sharedList = () => (U() && U().sharedResult ? U().sharedResult('Review requests') : null);
  async function pullShared(maxAge) { const sl = sharedList(); if (!sl) return; try { await sl.pull(store, maxAge); } catch (e) { /* this PC's own list */ } }
  function pushShared(result) { const sl = sharedList(); if (sl) sl.push(result).catch((e) => console.warn('[UPC review requests] shared list', e)); }
  async function myTurn() { const sl = sharedList(); if (!sl) return true; try { return await sl.claim(); } catch (e) { return true; } }

  const label = (ms) => U().dayLabel(ms);
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };

  // Who's signed in: the core library's check (Halaxy can fill the name in late, so it keeps looking for 20 seconds).
  const allowed = () => !!U() && U().user.is(ALLOWED());

  // ------------------------------------------------------------------ reading the notes

  // Kinds of phrase. Only these names are kept, never the words found.
  const GOOD = [
    ['100% better', /\b100\s*%\s*(better|improved|recovered|fine|resolved)|\bfully (recovered|resolved|better)|\bcompletely (better|recovered|resolved|pain[- ]?free)/i],
    ['pain-free', /\bpain[- ]?free\b|\bno (more |further )?(pain|symptoms)\b|\bsymptom[- ]?free\b|\bresolved\b/i],
    ['back to sport or work', /\b(back|returned|return(ed)?)( fully)? to (running|run|football|rugby|netball|hockey|cycling|the gym|gym|sport|sports|training|full training|tennis|golf|swimming|climbing|dancing|yoga|work|full duties|normal activities)\b/i],
    ['race or event done', /\b(ran|completed|finished|did)\b(\s+[\w'-]+){0,3}?\s+(race|marathon|half marathon|half|10k|5k|parkrun|ultra|triathlon)\b/i],
  ];
  // Treatment finished: the core library's wording (shared with Patient statuses), plus "see as needed", which here
  // counts as finished too (a good outcome with an open door is still worth a review request).
  const good = () => GOOD.concat(U().wording.FINISHED, U().wording.OPEN_ENDED.filter(([k]) => k === 'see as needed'));
  const NICE = [
    ['very happy', /\b(really|very|so) (pleased|happy)\b|\bdelighted\b|\bthrilled\b|\bfeeling great\b|\bmuch better\b|\b(massive|huge|great|significant)(ly)? (improvement|progress|improved)\b/i],
    ['thanks', /\bthank(s| you)\b/i],
    ['low pain score', /\b[01]\s*\/\s*10\b|\bnprs:?\s*[01]\b|\bvas:?\s*[01]\b/i],
  ];
  // Against: only what says this course went badly or isn't over. Notes describe symptoms all the time
  // ("worse on stairs", "no need for a scan"), so plain mentions don't count (live list, 10 Nov 2026).
  const RULES = 6;   // bump when the phrase lists or other signs change, so patients are read again
  const BAD = [
    ['not fully better', /\bnot (yet )?(100\s*%|fully|completely|quite)\s*(better|recovered|resolved|right|there|improved|pain[- ]?free)\b|\bno (better|improvement)\b|\bslow progress\b|\bminimal (change|improvement)\b/i],
    ['worse or flare-up', /\b(getting|feeling|feels|felt|been|is|was|now|much|slightly) worse\b|\b(has|have) (got|gotten|become) worse\b|\bworsen(ed|ing)\b|\b(had|having|has had|another) (a )?flare[- ]?up\b|\bflared( up)?\b|\bstill (painful|sore|struggling|symptomatic)\b|\bdeteriorat/i],
    ['referred on', /\b(re-?)?refer(red|ral)? (back )?(on(ward)? )?(to|for) (the |a |an |his |her |their )?(gp|doctor|consultant|orthopaedic|ortho|surgeon|specialist|msk|cats|mri|scan|x-?ray|ultrasound|injection|a&e|hospital|rheumatolog\w*|podiatr\w*)\b|\bonward referral\b|\bawaiting (an? |his |her |their )?(mri|scan|x-?ray|surgery|operation|consultant|injection|results)\b/i],
    ['unhappy or cost', /\bunhappy\b|\bdissatisfied\b|\bcomplain|\bcan(no|')t afford\b|\btoo expensive\b/i],
  ];
  function phrases(text) {
    const found = { good: [], nice: [], bad: [] };
    const scan = (list, into, negatable) => list.forEach(([name, re]) => {
      const g = new RegExp(re.source, 'gi');
      let m;
      while ((m = g.exec(text))) {
        if (negatable && U().wording.NEGATION.test(text.slice(Math.max(0, m.index - 30), m.index))) continue;
        if (!into.includes(name)) into.push(name);
        break;
      }
    });
    scan(good(), found.good, true);
    scan(NICE, found.nice, true);
    // Advice for later isn't a sign against: "Return if symptoms deteriorate" ends most discharge plans (Heidi, 18 Nov 2026).
    const conditional = (m) => /\b(if|should|in case|when|unless)\b[^.\n]{0,30}$/i.test(text.slice(Math.max(0, m.index - 40), m.index));
    BAD.forEach(([name, re]) => {
      const g = new RegExp(re.source, 'gi');
      let m;
      while ((m = g.exec(text))) {
        if (U().wording.NEGATION.test(text.slice(Math.max(0, m.index - 30), m.index)) || conditional(m)) continue;
        if (!found.bad.includes(name)) found.bad.push(name);
        break;
      }
    });
    return found;
  }
  const scoreFrom = (answer) => { const m = /^\s*([+-]?\d+)/.exec(String(answer || '')); return m ? +m[1] : null; };

  // ------------------------------------------------------------------ the check

  // Appointments from the calendar: the core library reads one standard window per page and shares it with the other
  // scripts that read long windows (Patient statuses, Open-ended patients, Review requests).
  async function calendar(fromMs, toMs, say) {
    say('Reading the calendar...');
    return U().calendar.appointments(fromMs, toMs);
  }


  // One patient: read notes, the latest Progress Update form and their latest Feedback Request survey; then (only if
  // it looks good) labels, age and invoices.
  async function assess(p, say, responses) {
    say('Reading ' + p.name + '\'s notes...');
    const items = await U().notes.items(p.id);
    const since = p.firstSeen - 7 * DAY;
    const out = { good: [], nice: [], bad: [], progress: null, why: '', links: [] };   // links: the notes and form read, to check before sending
    let details = null;
    const getDetails = async () => details || (details = await U().patient.details(p.id));
    const form = items.find((x) => x.category === 'form' && /progress update/i.test(x.label) && (x.date === null || x.date >= since));
    if (form) {
      const q = (await U().forms.answers(form.id)).find((a) => /symptoms changed/i.test(a.question));
      out.progress = q ? scoreFrom(q.answer) : null;
      out.links.push({ kind: 'form', id: form.id, date: form.date });
    }
    // Notes up to the last visit only: a later appointment that was cancelled still has its (empty) note, dated ahead
    // (CH, 24 Nov 2026: "Last note" showed 10-Dec-2026).
    const upTo = new Date(p.lastSeen).setHours(23, 59, 59, 999);
    const recent = items.filter((x) => x.noteId && x.entity === 'note' && (x.category === 'appointment' || x.category === 'note') && (x.date === null || (x.date >= since && x.date <= upTo))).slice(0, 2);
    recent.forEach((n) => out.links.unshift({ kind: 'note', id: n.noteId, date: n.date }));
    for (const n of recent) {
      // Shared with the other scripts and PCs through the core library's note facts (worked out once per note).
      U().notes.addFacts('review', RULES, phrases);
      const f = (await U().notes.facts(n.noteId, ['review'], { draft: /draft/i.test(n.status) })).review;
      ['good', 'nice', 'bad'].forEach((k) => f[k].forEach((x) => { if (!out[k].includes(x)) out[k].push(x); }));
    }
    if (out.progress !== null) {
      if (out.progress >= 4) out.good.unshift('Progress Update +' + out.progress);
      else if (out.progress <= 1) out.bad.unshift('Progress Update ' + (out.progress > 0 ? '+' : '') + out.progress);
    }
    // Feedback Request survey (CH, 11 Nov 2026): the latest response from this course of treatment, matched by name
    // and checked against the date of birth. Excellent counts for; Below expected counts against.
    const key = U().patient.nameKey(p.name);
    const mine = (responses || []).filter((x) => x.answered && x.answered >= since && U().patient.nameKey(x.name) === key).sort((a, b) => b.answered - a.answered);
    if (mine.length) {
      const r = await U().surveys.response(mine[0].id);
      const d = await getDetails();
      const dob = U().parseDay(d.dob) !== null ? U().parseDay(d.dob) : Date.parse(d.dob);
      if (!r.dob || !dob || isNaN(dob) || r.dob === dob) {
        const band = U().surveys.band(r);
        const text = 'Feedback survey ' + (r.level || band) + ' (' + r.total + ' of 35)';
        if (band === 'excellent') out.good.unshift(text);
        else if (band === 'below') out.bad.unshift(text);
        out.links.push({ kind: 'survey', date: mine[0].answered });
      }
    }
    out.verdict = out.good.length && !out.bad.length ? 'ready' : (out.good.length || out.nice.length) ? 'maybe' : 'none';
    if (out.verdict === 'none') return out;
    // Worth asking: check age and money owed.
    const d = await getDetails();
    const dob = U().parseDay(d.dob) !== null ? U().parseDay(d.dob) : Date.parse(d.dob);
    if (dob && !isNaN(dob) && Date.now() - dob < MIN_AGE() * 365.25 * DAY) { out.verdict = 'left'; out.why = 'under ' + MIN_AGE(); return out; }
    // Owing money: the Unpaid Invoices report (one request for everyone) lists who might; only their invoices are read
    // to be sure. Its Payer ID is the clinic's patient number (P-005365, live 16 Nov 2026), not the Halaxy id, so the
    // match is by name, and a name match is checked on the patient's own invoices.
    if (unpaidPayers && !unpaidPayers.has(U().clean(p.name).toLowerCase())) return out;
    const owes = (await U().patient.invoices(p.id)).some((r) => /not yet paid|part/i.test(String(r.status || '')) && Number(String(r.balance).replace(/[^\d.-]/g, '')) > 0);
    if (owes) { out.verdict = 'left'; out.why = 'has an unpaid invoice'; }
    return out;
  }

  // "Don't ask this time": skip.<patient id> | when | the last visit's day (YYYY-MM-DD), for every PC.
  const skips = () => (U() && U().shared ? U().shared('Review requests', { keep: 400 * DAY, file: 'review-requests.user.js' }) : null);
  const dayOf = (ms) => { const d = new Date(ms); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };

  // A follow-up's date as Halaxy gives it ("18-Nov-2026 10:30", or ISO): ms, or 0 if not read.
  const hhmm = (ms) => String(new Date(ms).getHours()).padStart(2, '0') + ':' + String(new Date(ms).getMinutes()).padStart(2, '0');
  function whenOf(v) {
    const t = String(v || '').trim();
    if (/^\d{4}-\d{2}-\d{2}T/.test(t)) return Date.parse(t) || 0;
    const d = U().parseDay(t.slice(0, 11)), hm = t.slice(11).match(/(\d{1,2}):(\d{2})/);
    return d ? d + (hm ? (+hm[1] * 60 + +hm[2]) * 60e3 : 0) : 0;
  }
  let unpaidPayers = null;   // names of patients paying their own unpaid invoices (this check), or null if unknown
  async function check(say) {
    say = say || (() => {});
    const now = Date.now(), day0 = today();
    unpaidPayers = null;
    try {
      const lines = await U().reports.unpaidLines(label(day0 - 3 * 366 * DAY));
      unpaidPayers = new Set(lines.filter((l) => /^P-?\d+$/i.test(String(l.payerId || '').trim())).map((l) => U().clean(l.payer).toLowerCase()));
    } catch (e) { tellHealthCheck(e); /* each patient's invoices are read instead */ }
    let skipped = {};
    try { const sk = skips(); if (sk) skipped = await sk.read(0); } catch (e) { /* none known: everyone is assessed */ }
    Object.assign(skipped, store.get('skips', {}));   // this PC's own, in case the note couldn't be written
    const cache = store.get('cache', {});
    say('Reading the survey responses...');
    const responses = await U().surveys.list().catch((e) => { tellHealthCheck(e); return []; });
    say('Reading Tasks & Follow-Ups...');
    // Who has been asked: the latest Review Request follow-up per patient (Sent or Scheduled, with Halaxy's date).
    const asked = new Map();
    (await U().followUps.list()).filter((r) => new RegExp('^' + TEMPLATE + '$', 'i').test(U().clean(r.title))).forEach((r) => {
      const had = asked.get(r.linkPaGId);
      const at = whenOf(r.scheduledOrSentDate);
      if (!had || at >= had.at) asked.set(r.linkPaGId, { at, when: at ? label(at) + ' ' + hhmm(at) : U().clean(r.scheduledOrSentDate || ''), status: U().clean(r.status || '') });
    });
    const events = await calendar(day0 - (MAX_DAYS() + 120) * DAY, day0 + 120 * DAY, say);
    const startMs = (e) => (typeof e.start === 'number' ? e.start * 1000 : Date.parse(e.start));
    const byPatient = new Map();
    events.forEach((e) => {
      const id = String(e.linkPaGId);
      if (!byPatient.has(id)) byPatient.set(id, []);
      byPatient.get(id).push(e);
    });
    const counts = { asked: 0, left: 0, none: 0, ended: 0, soon: 0, skipped: 0 };
    const rows = [], askedRows = [], skippedRows = [];
    const nameOf = (e) => U().clean(U().htmlDoc(e.title || '').body.textContent).replace(/^[\s*★]+/, '') || 'Patient';
    const fresh = (r) => r && now - r.at <= KEEP && r.links && r.rules === RULES;
    const toRead = [...byPatient.values()].filter((evs) => { const last = evs.filter((e) => startMs(e) < now && !e.appointmentStatus).map(startMs); return last.length && Math.max(...last) >= now - MAX_DAYS() * DAY; }).length;
    let read = 0;
    for (const [id, evs] of byPatient) {
      const past = evs.filter((e) => startMs(e) < now).sort((a, b) => startMs(b) - startMs(a));
      const attended = past.filter((e) => !e.appointmentStatus);
      const booked = evs.some((e) => startMs(e) >= now && !/cancel|reject|declin|did-not-attend/i.test(e.appointmentStatus || ''));
      if (!attended.length || booked) continue;
      const lastSeen = startMs(attended[0]);
      if (lastSeen > now - SAID_DAYS * DAY || lastSeen < now - MAX_DAYS() * DAY) continue;
      if (past[0] && past[0].appointmentStatus) { counts.ended++; continue; }   // finished on a cancellation or missed appointment
      const pracId = String(attended[0].practitionerID || '');
      // Asked, or "Don't ask this time" for this visit: listed in their own cards below the ones to act on (CH, 24 Nov 2026).
      if (asked.has(id)) { counts.asked++; askedRows.push(Object.assign({ id, name: nameOf(attended[0]), lastSeen, pracId }, asked.get(id))); continue; }
      const sk = skipped['skip.' + id];
      if (sk && (typeof sk === 'string' ? sk : sk.value) === dayOf(lastSeen)) { counts.skipped++; skippedRows.push({ id, name: nameOf(attended[0]), lastSeen, pracId }); continue; }
      const name = nameOf(attended[0]);
      const p = { id, name, lastSeen, firstSeen: startMs(attended[attended.length - 1]) };
      const ck = id + '|' + lastSeen;
      let r = cache[ck];
      read++;
      if (!fresh(r)) {
        const tell = (t) => say(t.replace(/\.\.\.$/, '') + ' (' + read + ' of about ' + toRead + ')...');
        try { r = Object.assign({ at: now, rules: RULES }, await assess(p, tell, responses)); } catch (e) { r = { at: now, verdict: 'error', why: e.message || String(e), good: [], nice: [], bad: [] }; if (/has changed/.test(r.why)) tellHealthCheck(e); }
        if (r.verdict !== 'error') { cache[ck] = r; store.set('cache', cache); }   // kept as it goes, so a check that's stopped isn't wasted
      }
      if (r.verdict === 'none') { counts.none++; continue; }
      if (r.verdict === 'left') { counts.left++; continue; }
      // Seen in the last 2 weeks: only once the notes say treatment has finished (they may still book).
      if (lastSeen > now - QUIET_DAYS() * DAY && !(r.good || []).some((x) => FINISHED.includes(x))) { counts.soon++; continue; }
      rows.push(Object.assign({ id, name, lastSeen, pracId }, r));
    }
    // The practitioner each patient last saw (one request).
    const pracs = new Map();
    try { (await U().http.json('/lookup/practitioner?clinic=&include_id=&type=') || []).forEach((x) => pracs.set(String(x.id), U().clean(x.name))); } catch (e) { /* names left blank */ }
    rows.concat(askedRows, skippedRows).forEach((x) => { x.prac = pracs.get(x.pracId) || ''; delete x.pracId; });
    askedRows.sort((a, b) => b.at - a.at);
    skippedRows.sort((a, b) => b.lastSeen - a.lastSeen);
    Object.keys(cache).forEach((k) => { if (now - cache[k].at > KEEP) delete cache[k]; });
    store.set('cache', cache);
    const order = { ready: 0, maybe: 1, error: 2 };
    rows.sort((a, b) => order[a.verdict] - order[b.verdict] || b.lastSeen - a.lastSeen);
    const result = { at: Date.now(), started: now, by: VERSION, ready: rows.filter((x) => x.verdict === 'ready').length, rows, asked: askedRows, skipped: skippedRows, counts };
    store.set('result', result);
    pushShared(result);
    return result;
  }

  function tellHealthCheck(e) {
    const message = (e && e.message) || String(e);
    if (!/has changed/.test(message)) return;
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'review-requests.user.js', message }) }));
  }

  // ------------------------------------------------------------------ menu count

  // One check at a time across tabs. The checking tab renews its claim as it goes, so a tab that was
  // closed or reloaded mid-check only holds things up for 2 minutes.
  const locked = () => U().tabLock(store).held();   // core: freed when the checking page goes (19 Dec 2026)
  async function checkLocked(say) {
    const lk = U().tabLock(store).claim();
    const beat = (t) => { lk.renew(); store.set('progress', t); if (say) say(t); };
    try { return await check(beat); } finally { lk.release(); store.set('progress', ''); }
  }
  async function refreshCount() {
    if (!allowed() || !U() || !U().background.ok() || locked()) return;   // visible tab, clinic hours, someone at the PC
    await pullShared(10 * 60e3);   // what another PC has worked out (read at most every 10 minutes)
    const last = store.get('result', null);
    if (last && !U().background.due(last.at, REFRESH_EVERY)) { paintBadge(); return; }
    if (!(await myTurn())) return;   // another PC is working it out now
    try { await checkLocked(); } catch (e) { console.warn('[UPC review requests]', e); tellHealthCheck(e); }
    paintBadge();
  }
  function paintBadge() {
    const a = document.querySelector('a.' + MENU_CLS);
    if (!a) return;
    const r = store.get('result', null);
    syncDone(r);
    const n = r ? r.rows.filter((x) => x.verdict === 'ready' && !done.has(x.id)).length : 0;
    if (U().todo) U().todo.publish('review-requests', { title: 'Review requests', cls: MENU_CLS, href: a.getAttribute('href'), count: n, rows: r ? r.rows.filter((x) => x.verdict === 'ready' && !done.has(x.id)).slice(0, 3).map((x) => x.name) : [] });
    let b = a.querySelector('.upc-rr-badge');
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'upc-rr-badge'; a.appendChild(b); }
    const text = String(n);
    if (b.textContent !== text) b.textContent = text;
  }

  // ------------------------------------------------------------------ page

  const CSS = `
    .upc-rr-badge { display: inline-block; min-width: 18px; margin-left: 6px; padding: 0 5px; border-radius: 9px; font-size: .75em; line-height: 18px;
      text-align: center; font-weight: 600; color: #fff; background: var(--vs-notification-badge-bg-color, #ec6b65); vertical-align: middle; }
    .upc-rr .card { margin-bottom: 24px; }
    .upc-rr .card-header h2 { margin: 0; }
    .upc-rr td .btn { margin: 0; }
    .upc-rr td.upc-rr-acts { white-space: nowrap; }
    .upc-rr td.upc-rr-acts .upc-err { display: inline-block; white-space: normal; max-width: 340px; }
    .upc-rr td.upc-rr-acts .btn + .btn { margin-left: 6px; }
    .upc-rr td.upc-rr-date, .upc-rr td.upc-rr-links { white-space: nowrap; }
    .upc-rr .upc-rr-why .upc-err { display: block; }
  `;
  const state = { unmount: null, running: false, status: '', error: '' };
  const done = new Map();   // patient id -> 'sent' | 'labelled' | { error }
  let root = null;

  // Links to the notes and Progress Update form behind the suggestion, newest first, to read before sending.
  function linksHtml(r) {
    const base = U().base() + '/patient/' + encodeURIComponent(r.id) + '/clinical/category/';
    const notes = (r.links || []).filter((x) => x.kind === 'note').sort((a, b) => (b.date || 0) - (a.date || 0));
    const forms = (r.links || []).filter((x) => x.kind === 'form');
    const surveys = (r.links || []).filter((x) => x.kind === 'survey');
    return notes.map((x, i) => '<a href="' + esc(base + 'note/id/' + x.id) + '" target="_blank" rel="noopener">' + (i ? 'Previous note' : 'Last note') + (x.date ? ' (' + esc(label(x.date)) + ')' : '') + '</a>')
      .concat(forms.map((x) => '<a href="' + esc(base + 'intake-form-invite/id/' + x.id) + '" target="_blank" rel="noopener">Progress Update' + (x.date ? ' (' + esc(label(x.date)) + ')' : '') + '</a>'))
      .concat(surveys.map((x) => '<a href="' + esc(U().base() + '/report/survey/feedback') + '" target="_blank" rel="noopener">Feedback survey' + (x.date ? ' (' + esc(label(x.date)) + ')' : '') + '</a>'))
      .join('<br>') || '<span class="text-muted">None found</span>';
  }

  function rowHtml(r) {
    const base = U().base();
    const d = done.get(r.id);
    const why = esc((r.good || []).concat(r.nice || []).join(', ')) + ((r.bad || []).length ? '<span class="upc-err">Against: ' + esc(r.bad.join(', ')) + '</span>' : '') +
      (r.verdict === 'error' ? '<span class="upc-err">Not read: ' + esc(r.why) + '</span>' : '');
    const acts = d && d.sent ? '<span class="upc-ok">Review request scheduled for ' + esc(d.sent) + (d.reminder ? ', reminder ' + esc(d.reminder) : '') + '</span>' +
      (d.reminderError ? '<br><span class="upc-err">Reminder not added: ' + esc(d.reminderError) + '</span>' : '') : d === 'skipped' ? '<span class="upc-ok">Not asking this time</span>' : queuedOf(r.id) === 'busy' ? U().ui.run.inline('') : queuedOf(r.id) === 'queued' ? 'Queued'
      : (d && d.error ? '<span class="upc-err">' + esc(d.error) + '</span><br>' : '') +
        '<button type="button" class="btn btn-outline-primary-light" data-send="' + esc(r.id) + '">Send review request</button>' +
        '<button type="button" class="btn btn-outline-primary" data-skip="' + esc(r.id) + '">Don\'t ask this time</button>';
    return '<tr><td><a href="' + esc(base + '/patient/' + r.id) + '" target="_blank" rel="noopener">' + esc(r.name) + '</a></td>' +
      '<td class="upc-rr-date">' + esc(label(r.lastSeen)) + '</td><td>' + esc(r.prac || '') + '</td><td class="upc-rr-why">' + why + '</td><td class="upc-rr-links">' + linksHtml(r) + '</td><td class="upc-rr-acts">' + acts + '</td></tr>';
  }

  function render() {
    if (!root) return;
    const kept = store.get('result', null), r = live().shown(kept);
    syncDone(r);
    const head = '<thead><tr><th>Patient</th><th>Last Visit</th><th>Practitioner</th><th>Status</th><th>Check First</th><th></th></tr></thead>';
    const bq = U().ui.batch('review-requests', 'Working through the list', 'done', jobs.length + (jobBusy !== null ? 1 : 0), [...done.values()].filter((d) => d && d.error).length);
    let h = '<div class="upc-rr">' + U().ui.page.bar('Review requests', '<button type="button" class="btn btn-outline-primary" data-a="refresh"' + (state.running ? ' disabled' : '') + '>' + (state.running ? 'Checking...' : 'Check now') + '</button>', bq || ((state.running ? U().ui.run.inline(state.status) : r ? U().ui.page.checked(r.at) : kept ? U().ui.page.outOfDate(kept.at) : '')));
    if (state.error) h += '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>';
    if (r) {
      // Asked or not asked on this page since the last check move straight down to the log.
      const acted = (x) => { const d = done.get(x.id); return d && (d.sent || d === 'skipped'); };
      const ready = r.rows.filter((x) => x.verdict === 'ready' && !acted(x)), rest = r.rows.filter((x) => x.verdict !== 'ready' && !acted(x));
      const card = (title, list, hd, row) => '<div class="card"><div class="card-header"><h2>' + U().ui.titleCase(title) + ' (' + list.length + ')</h2></div><div class="card-body p-0">' +
        (list.length ? '<table class="table table-striped table-bordered w-100 m-0">' + hd + '<tbody>' + list.map(row).join('') + '</tbody></table>' : '<p class="text-muted m-3">None.</p>') + '</div></div>';
      h += card('Good outcome', ready, head, rowHtml);
      if (rest.length) h += card('Worth a look', rest, head, rowHtml);
      const base = U().base();
      const who = (x) => '<td><a href="' + esc(base + '/patient/' + x.id) + '" target="_blank" rel="noopener">' + esc(x.name) + '</a></td><td class="upc-rr-date">' + esc(label(x.lastSeen)) + '</td><td>' + esc(x.prac || '') + '</td>';
      const nowAsked = r.rows.filter((x) => { const d = done.get(x.id); return d && d.sent; }).map((x) => { const d = done.get(x.id); return { id: x.id, name: x.name, lastSeen: x.lastSeen, prac: x.prac, when: d.sent, status: 'Scheduled', reminder: d.reminder, reminderError: d.reminderError }; });
      const nowSkipped = r.rows.filter((x) => done.get(x.id) === 'skipped');
      const askedList = nowAsked.concat((r.asked || []).filter((x) => !undone.has(x.id)));
      const skippedList = nowSkipped.concat((r.skipped || []).filter((x) => !undone.has(x.id)));
      h += U().ui.page.divider('Done');
      h += card('Asked', askedList, '<thead><tr><th>Patient</th><th>Last Visit</th><th>Practitioner</th><th>Review Request</th></tr></thead>',
        (x) => '<tr>' + who(x) + '<td>' + esc((/sched/i.test(x.status) ? 'Scheduled for ' : /sent/i.test(x.status) ? 'Sent ' : '') + x.when + (x.reminder ? ', reminder ' + x.reminder : '')) +
          (x.reminderError ? '<br><span class="upc-err">Reminder not added: ' + esc(x.reminderError) + '</span>' : '') + '</td></tr>');
      h += card('Not asked', skippedList, '<thead><tr><th>Patient</th><th>Last Visit</th><th>Practitioner</th><th></th></tr></thead>',
        (x) => '<tr>' + who(x) + '<td class="upc-rr-acts">' + (queuedOf(x.id) === 'busy' ? U().ui.run.inline('') : queuedOf(x.id) === 'queued' ? 'Queued'
          : '<button type="button" class="btn btn-outline-primary-light" data-undo="' + esc(x.id) + '">Undo</button>') + '</td></tr>');
      const c = r.counts;
      h += '<p class="text-muted">Nothing booked, last visit up to ' + MAX_DAYS() + ' days ago. Left out: ' +
        c.left + ' under ' + MIN_AGE() + ' or owing money, ' + c.ended + ' last appointment cancelled or missed, ' +
        (c.soon || 0) + ' seen recently and not finished, ' + c.none + ' no good-outcome signs.</p>';
    }
    h += '</div>';
    root.innerHTML = h;
    U().ui.list.enhance(root, { auto: true });
  }

  function confirm(title, html, yes) {
    return new Promise((resolve) => {
      let answered = false;
      const doneWith = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = U().ui.dialog({ title, small: true, onClose: () => doneWith(false) });
      dlg.root.setAttribute('data-upc-rr-confirm', '');
      dlg.body.innerHTML = html + '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-c="no">Cancel</button><button type="button" class="btn btn-primary" data-c="yes">' + esc(yes) + '</button></div>';
      dlg.body.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; doneWith(b.dataset.c === 'yes'); dlg.close(); });
    });
  }

  // Queue, don't block (CH, 18 Nov 2026): each press is confirmed, then waits its turn; one runs at a time.
  const jobs = [];
  let jobBusy = null;
  const queuedOf = (id) => (jobBusy === id ? 'busy' : jobs.some((j) => j.id === id) ? 'queued' : null);
  function enqueue(id, fn) { jobs.push({ id, fn }); render(); pump(); }
  async function pump() {
    if (jobBusy !== null || !jobs.length) return;
    const j = jobs.shift();
    jobBusy = j.id;
    render();
    try { await j.fn(); } catch (e) { /* each job reports its own errors */ }
    finally { jobBusy = null; render(); pump(); }
  }
  window.addEventListener('beforeunload', (e) => { if (jobBusy !== null || jobs.length) { e.preventDefault(); e.returnValue = ''; } });

  async function act(kind, id) {
    const r = (store.get('result', { rows: [] }).rows || []).find((x) => x.id === id);
    if (!r || queuedOf(id) || (done.get(id) && !done.get(id).error)) return;
    const when = sendTime();
    const ok = kind === 'send'
      ? await confirm('Send review request?', '<p>Schedule the ' + esc(TEMPLATE) + ' email for ' + esc(r.name) + ' on ' + esc(whenLabel(when)) + '?</p>', 'Send review request')
      : await confirm('Don\'t ask this time?', '<p>Don\'t suggest a review request for ' + esc(r.name) + ' for their visit on ' + esc(label(r.lastSeen)) + '?</p>', 'Don\'t ask this time');
    if (!ok) return;
    enqueue(id, () => doAct(kind, id, r, when));
  }
  // Undo a "Don't ask this time" (CH, 24 Nov 2026): it can be put back exactly, so it happens at once. The patient is
  // suggested again from the next check.
  const undone = new Set();
  function undoSkip(id) {
    const r = store.get('result', { skipped: [] });
    const x = (r.skipped || []).find((y) => y.id === id) || (r.rows || []).find((y) => y.id === id);
    if (!x || queuedOf(id)) return;
    enqueue(id, async () => {
      try {
        const mark = { ['skip.' + id]: 'undo' };
        const mine = store.get('skips', {}); delete mine['skip.' + id]; store.set('skips', mine);
        const sk = skips();
        if (sk) await sk.write(mark);
        undone.add(id);
        done.delete(id);
        live().done([id], 'undo');
        U().ui.toast('Back on the list from the next check: ' + x.name + '.');
      } catch (e) { U().ui.toast('Not undone: ' + (e.message || e), { kind: 'danger' }); }
      render();
    });
  }
  async function doAct(kind, id, r, when) {
    try {
      if (kind === 'send') {
        await U().followUps.add(id, { template: TEMPLATE, when });
        const res = { sent: whenLabel(when) };
        const later = new Date(when.getTime() + 7 * DAY);
        try {
          await U().followUps.add(id, { template: REMINDER, when: later });
          res.reminder = whenLabel(later);
        } catch (e) {
          // No Review Reminder template in Halaxy: fine, no reminder. Anything else is reported (the request itself is scheduled).
          if (!/is not in the Add Follow-Up/.test(e.message || '')) { res.reminderError = e.message || String(e); tellHealthCheck(e); }
        }
        done.set(id, res);
        live().done([id], 'sent ' + res.sent + (res.reminder ? ' reminder ' + res.reminder : ''));
      }
      else {
        const mark = { ['skip.' + id]: dayOf(r.lastSeen) };
        store.set('skips', Object.assign(store.get('skips', {}), mark));   // this PC's copy too
        const sk = skips();
        if (sk) await sk.write(mark);
        done.set(id, 'skipped');
        live().done([id], 'skipped');
      }
    } catch (e) {
      done.set(id, { error: e.message || String(e) });
      tellHealthCheck(e);
    }
    render();
    paintBadge();
  }

  async function run() {
    if (state.running) return;
    state.running = true;
    state.error = '';
    state.status = 'Checking...';
    live().checking(true);
    render();
    try {
      if (locked()) {
        const t0 = Date.now();
        while (locked() && Date.now() - t0 < 30 * 60e3) {
          state.status = 'Checking in another tab: ' + (store.get('progress', '') || 'starting...');
          render();
          await U().sleep(1500);
        }
        const r = store.get('result', null);
        if (!r || Date.now() - r.at > PAGE_FRESH) await checkLocked((t) => { state.status = t; render(); });
      } else {
        await checkLocked((t) => { state.status = t; render(); });
      }
    } catch (e) {
      state.error = 'Could not check: ' + (e.message || e);
      tellHealthCheck(e);
    }
    live().checking(false);
    state.running = false;
    render();
    paintBadge();
  }

  function styles() {
    if (document.getElementById('upc-review-requests-css')) return;
    const st = document.createElement('style');
    st.id = 'upc-review-requests-css';
    st.textContent = CSS;
    document.head.appendChild(st);
  }
  function mount() {
    if (state.unmount || !allowed()) return;
    styles();
    U().ui.nativeStyles();
    root = document.createElement('div');
    root.className = 'upc-native';
    root.setAttribute('data-upc-review-requests', '');
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=refresh]')) { U().calendar.forget(); run(); }
      const s = e.target.closest('[data-send]');
      if (s) act('send', s.dataset.send);
      const k = e.target.closest('[data-skip]');
      if (k) act('skip', k.dataset.skip);
      const u = e.target.closest('[data-undo]');
      if (u) undoSkip(u.dataset.undo);
    });
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (U().ui.help) U().ui.help.set('Review requests', [
      "<h6>What This Page Is For</h6>",
      "<p>Patients who have finished treatment with a good outcome, found in their notes, Progress Update form or Feedback Request survey, ready to be asked for a review.</p>",
      "<h6>The Cards</h6>",
      "<dl><dt>Good Outcome</dt><dd>Clearly finished and happy: ready to ask.</dd><dt>Worth a Look</dt><dd>Probably finished well, but something needs checking (shown in red, such as a score against it).</dd><dt>Asked</dt><dd>Sent the Review Request.</dd><dt>Not Asked</dt><dd>Marked not to ask this time.</dd></dl>",
      "<h6>How to Use It</h6>",
      "<ul><li><b>Check first</b> links open the notes the decision is based on.</li>",
      "<li><b>Send review request</b> adds the Review Request follow-up, sent at the time set in Clinic settings, after confirming. <b>Don't ask this time</b> marks the patient \"No review request\".</li>",
      "<li>Patients are listed once there has been no visit for a while, and drop off after a few weeks; under-16s are left out (Clinic settings &gt; Review requests).</li></ul>",
      "<h6>Related</h6>",
      "<p>Feedback alerts turns survey answers that need a look into tasks; Open-ended recalls lists patients who may want to come back.</p>",
    ].join(''));
    state.unmount = U().ui.mountPage('Review requests', root, MENU_CLS);
    render();
    const r = store.get('result', null);
    pullShared(0).then(() => {
      render(); paintBadge();
      const r2 = store.get('result', null);
      if (live().due(r2) || r2.by !== VERSION) run();
    });
    state.stopWatch = live().watch(() => {
      if (!root) return;
      paintBadge();
      if (!state.running) render();
      if (!state.running && document.visibilityState === 'visible' && live().due(store.get('result', null))) pullShared(0).then(() => { if (root && live().due(store.get('result', null))) run(); else render(); });
    });
  }
  function unmount() {
    if (!state.unmount) return;
    if (state.stopWatch) state.stopWatch();
    state.unmount();
    state.unmount = null;
    root = null;
  }
  const route = () => (location.hash === '#' + ROUTE ? mount() : unmount());

  function start() {
    if (!U() || !U().live) { console.error('[UPC review requests] needs the core library'); return; }
    if (!allowed()) return;
    styles();
    // Under Patients, opening over Halaxy's Patient List.
    U().ui.ensureMenuItem('Review requests', (section) => {
      const list = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^patient list$/i.test(U().clean(a.textContent)));
      return (list ? list.getAttribute('href').split('#')[0] : U().base() + '/patient/') + '#' + ROUTE;
    }, MENU_CLS, /^patients?$/i);
    new MutationObserver(paintBadge).observe(document.getElementById('mainMenu') || document.body, { childList: true, subtree: true });
    window.addEventListener('storage', (e) => { if (e.key === KEY + 'result') { paintBadge(); render(); } });
    document.addEventListener('visibilitychange', refreshCount);
    window.addEventListener('hashchange', route);
    paintBadge();
    route();
    setTimeout(refreshCount, 5000);
    setInterval(refreshCount, 30 * 60e3);
  }
  const begin = () => { if (U()) U().user.whenAllowed(ALLOWED(), start); else start(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
  else begin();

  window.upcReviewRequests = { version: VERSION, phrases, check, allowed };
})();
