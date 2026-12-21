// ==UserScript==
// @name         UPC Billing: Ready to bill (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.5.0
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/ready-to-bill.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/ready-to-bill.user.js
// @description  Finances > Ready to bill (CH and WP only): insurer patients whose unbilled fees are due to be billed, with the reason and an Invoice Funder button, and a count on the menu. Reads only, except Set to £ 0.00 on a cancelled or did-not-attend fee after confirming.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Ready to bill (agreed with CH, 6 to 7 and 10 November 2026; spec in the Claude project).
 *
 *  - Unbilled fees: Halaxy's Unpaid Invoices report (one request) gives every unpaid fee line with its
 *    payer, funder and invoice status. A fee is unbilled when it is on a patient's invoice (not the
 *    insurer's), has an insurer funder, the invoice is Active (Issued means billed), and Halaxy doesn't
 *    list the invoice as Pending (billed, waiting for the insurer). Fees older than 6 months are ignored.
 *  - Per patient (only those with unbilled fees): the earliest and latest unbilled invoices (authorisation
 *    "3rd of 5", claim, patient), cached per invoice; and one calendar request for everyone (last attended,
 *    next booked).
 *  - Due when: the authorisation is used up; or no attended appointment for 14 days and nothing booked.
 *    Bupa, AXA, WPA and Aviva can also be billed mid-treatment (CH, 10 Nov 2026), so for them also: the
 *    oldest unbilled fee is 4 weeks old (unless the next visit is within 7 days: then after it, on the same
 *    bill), or fees 3 months old or more. Rolling rather than month end (CH, 14 Nov 2026), so the work is
 *    spread through the month and nobody drops off the list on a set day. Other funders (3rd Party Funded and
 *    so on) are billed only at the end.
 *  - Excess hold (Bupa, AXA, WPA): on a new claim (its first authorised appointment is among the unbilled
 *    fees) hold until the fees cover the excess. Bupa and AXA: the excess is the patient's answer to
 *    "Excess amount:" on their Initial Assessment Form (patient-reported, unconfirmed, used only to time
 *    the hold). Aviva and WPA forms don't ask, and a missing or unreadable answer falls back to: hold until
 *    there are at least 2 fees. A used-up authorisation, old fees, or no visit for 14 days with nothing booked
 *    (no more fees coming) override. Patient status Discharged with nothing booked (read from the calendar
 *    events) is due straight away, for any funder, and ends the excess hold.
 *  - Patients whose only unbilled fees are cancelled or did-not-attend: listed with each appointment's
 *    comments and Set to £ 0.00 (fee and funder rebate, after confirming), read when the page is open.
 *  - Shown only to CH and WP, only inside Halaxy. The count on the menu is refreshed at most every
 *    2 hours, in the visible tab only, shared across tabs, never while Halaxy has asked us to pause.
 *  - Billing is Invoice Funder's job: the button opens the invoice with Invoice Funder.
 *  - Billed, not submitted (CH, 25 Nov 2026): the insurer's own invoices still Active in the same report.
 *    Marking a funder invoice Issued is how the clinic records it went to the insurer, so an Active one has
 *    been made but not yet sent (Invoice Funder run part way, or the portal not yet filled). Counted on the
 *    menu with the patients due.
 *  - 0.5.0, Not Billed, Over 6 Months (CH, 21 Dec 2026: "these need to be their own section, as it is likely these were
 *    never billed for, and I may just have to write most of it off"): insurer-funded patient invoices with fees not
 *    billed and older than the window (6 months), newest first, with Write off (confirmed, queued). Only for the
 *    oldInvoices.people setting (CH by default; not Wendy: "her workflow is standard, live work only"). Counted nowhere.
 *    The report is now read from 1 Jan 2000 (one report shared by every page). Kept on this PC only (key 'old').
 */
(() => {
  'use strict';
  if (window.__hxReadyToBill) return;
  window.__hxReadyToBill = true;

  const VERSION = '0.5.0';
  const ROUTE = 'upc-ready-to-bill';
  const MENU_CLS = 'upc-rtb-menu';
  const ALLOWED = () => rule('readyToBill.people', ['Carl Healy', 'Wendy Pritchard']);   // CH, 7 Nov 2026: only the two of them
  const DAY = 86400e3;
  // Clinic settings (Script settings > Clinic settings; core's UPC.settings), with the defaults if core is older.
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const WINDOW_MONTHS = () => rule('readyToBill.windowMonths', 6), OLD_MONTHS = () => rule('readyToBill.oldMonths', 3), QUIET_DAYS = () => rule('readyToBill.quietDays', 14),
    MIN_FEES_NO_EXCESS = () => rule('readyToBill.minFees', 2), ROLLING_DAYS = () => rule('readyToBill.rollingDays', 28), SOON_DAYS = () => rule('readyToBill.soonDays', 7);
  const REFRESH_EVERY = 2 * 3600e3;    // menu count
  const PAGE_FRESH = 10 * 60e3;        // the page re-checks when its results are older than this
  // Live list (core's UPC.live; CH, 18 Dec 2026): never shown past PAGE_FRESH, checked again before it is shown once
  // Invoice Funder has billed a patient (on any PC), and kept up to date while the page is open.
  let lv = null;
  const live = () => lv || (lv = U().live('rtb', { maxAge: PAGE_FRESH }));
  const KEY = 'upc-rtb:';
  const NOT_ATTENDED = /did not attend|did-not-attend|cancel/i;
  const MID_TREATMENT = /bupa|axa|wpa|aviva/i;
  const EXCESS_ON_FORM = /bupa|axa/i;      // only their intake forms ask for the excess
  const MAX_EXCESS = () => rule('readyToBill.maxExcess', 500) * 100;   // pence; above it is taken as a slip (an extra 0, the annual limit): use the fallback (CH, 14 Nov 2026: £ 500; real excesses up to about £ 300)

  const U = () => window.UPC;
  const esc = (s) => U().esc(s);
  const store = { get: (k, d) => U().storage(KEY).get(k, d), set: (k, v) => U().storage(KEY).set(k, v), del: (k) => U().storage(KEY).del(k) };   // core's per-PC storage

  // Shared with every PC (CH, 16 Nov 2026; core's UPC.sharedResult): one PC works the list out and every PC
  // shows it, so the list (and its count) is the same everywhere and Halaxy is read once for the clinic.
  const sharedList = () => (U() && U().sharedResult ? U().sharedResult('Ready to bill') : null);
  async function pullShared(maxAge) { const sl = sharedList(); if (!sl) return; try { await sl.pull(store, maxAge); } catch (e) { /* this PC's own list */ } }
  function pushShared(result) { const sl = sharedList(); if (sl) sl.push(result).catch((e) => console.warn('[UPC ready to bill] shared list', e)); }
  async function myTurn() { const sl = sharedList(); if (!sl) return true; try { return await sl.claim(); } catch (e) { return true; } }

  const fmt = (c) => U().money.fmt(c);
  const label = (ms) => U().dayLabel(ms);
  const today = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const addMonths = (ms, n) => { const d = new Date(ms); const r = new Date(d.getFullYear(), d.getMonth() + n, 1); r.setDate(Math.min(d.getDate(), new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate())); return r.getTime(); };

  // ------------------------------------------------------------------ who may see it

  // Who's signed in: the core library's check (Halaxy can fill the name in late, so it keeps looking for 20 seconds).
  const userName = () => U().user.name(ALLOWED());
  const allowed = () => !!U() && U().user.is(ALLOWED());
  const seesOld = () => !!U() && U().user.is(rule('oldInvoices.people', ['Carl Healy']));

  // ------------------------------------------------------------------ the check

  const insurer = (funder) => !!funder && !/self/i.test(funder);
  const payerIsFunder = (payer, funder) => { const p = String(payer).toLowerCase(), f = String(funder).toLowerCase(); return !!p && !!f && (p.includes(f) || f.includes(p)); };

  // Invoice facts that don't change (patient, claim, authorisation position), cached for a week.
  async function invoiceFacts(id, say) {
    const cache = store.get('inv', {});
    const hit = cache[id];
    if (hit && Date.now() - hit.at < 7 * DAY) return hit;
    say('Reading invoice ' + id + '...');
    const inv = await U().invoice.fetch(id);
    const facts = { at: Date.now(), number: inv.number, patientId: inv.patientId, claimId: inv.claimId, funderName: inv.funderName,
      referral: inv.referral, billable: !!inv.billFunderHref };
    cache[id] = facts;
    const keys = Object.keys(cache);
    if (keys.length > 400) keys.sort((a, b) => cache[a].at - cache[b].at).slice(0, keys.length - 400).forEach((k) => delete cache[k]);
    store.set('inv', cache);
    return facts;
  }

  // The patient-reported excess (pence) from the Initial Assessment Form for this funder, or null when
  // there's no form near the start of the claim or the answer can't be read. Cached for a day.
  const parseExcess = (text) => {
    const t = String(text || '').trim();
    if (!t) return null;
    if (/^(none|nil|no|no excess|zero|£?\s*0+(\.0+)?)\.?$/i.test(t)) return 0;
    const m = t.replace(/,/g, '').match(/(\d+(?:\.\d{1,2})?)/);
    if (!m) return null;
    const v = Math.round(parseFloat(m[1]) * 100);
    return v > MAX_EXCESS() ? null : v;
  };
  async function patientExcess(g, say) {
    const key = g.patientId + '|' + g.invoices[0].id;
    const cache = store.get('excess', {});
    if (cache[key] && Date.now() - cache[key].at < DAY) return cache[key].pence;
    say('Reading the intake form...');
    const word = /bupa/i.test(g.funder) ? /bupa/i : /axa/i;
    const from = (g.oldest || Date.now()) - 120 * DAY, to = (g.oldest || Date.now()) + 14 * DAY;
    const form = (await U().forms.list(g.patientId))
      .find((f) => /initial assessment form/i.test(f.label) && word.test(f.label) && (f.date === null || (f.date >= from && f.date <= to)));
    let pence = null;
    if (form) {
      const q = (await U().forms.answers(form.id)).find((a) => /excess/i.test(a.question));
      pence = q ? parseExcess(q.answer) : null;
    }
    cache[key] = { at: Date.now(), pence };
    Object.keys(cache).forEach((k) => { if (Date.now() - cache[k].at > DAY) delete cache[k]; });
    store.set('excess', cache);
    return pence;
  }

  async function calendar(fromMs, toMs, say) {
    say('Reading the calendar...');
    const pracs = await U().http.json('/lookup/practitioner?clinic=&include_id=&type=');
    const qs = new URLSearchParams({ start: Math.floor(fromMs / 1000), end: Math.floor(toMs / 1000) });
    (Array.isArray(pracs) ? pracs : []).forEach((p, i) => qs.append('practitioners[' + i + '][id]', p.id));
    const cal = await U().http.json('/calendar/json?' + qs.toString());
    return ((cal && cal.payload && cal.payload.events) || []).filter((e) => e.type === 'appointment');
  }

  async function check(say) {
    say = say || (() => {});
    const now = Date.now(), day0 = today();
    const cutoff = addMonths(day0, -WINDOW_MONTHS());
    say('Reading Halaxy\'s Unpaid Invoices report...');
    const lines = await U().reports.unpaidLines('01-Jan-2000');   // the whole report, shared by every page; older fees are for Not Billed, Over 6 Months
    say('Reading which invoices are already billed...');
    const pending = await U().reports.pendingInvoiceIds();

    // Not billed and older than the window (CH, 21 Dec 2026): to clear up, one row per invoice.
    const old = new Map();
    lines.forEach((l) => {
      if (!l.invoiceId || !insurer(l.funder) || payerIsFunder(l.payer, l.funder)) return;
      if (/issued/i.test(l.invoiceStatus) || pending.has(String(l.invoiceId))) return;
      const when = U().parseDay(l.date);
      if (when === null || when >= cutoff) return;
      let inv = old.get(l.invoiceId);
      if (!inv) { inv = { id: String(l.invoiceId), number: l.invoice, when, payer: l.payer, funder: l.funder, balance: l.balance, amount: 0 }; old.set(l.invoiceId, inv); }
      inv.amount += l.amount || 0;
    });
    const oldRows = [...old.values()].map((i) => Object.assign(i, { owed: i.balance === null ? i.amount : i.balance })).filter((i) => i.owed > 0).sort((a, b) => b.when - a.when);

    // Unbilled insurer fees on patients' invoices.
    const invoices = new Map();
    lines.forEach((l) => {
      if (!l.invoiceId || !insurer(l.funder) || payerIsFunder(l.payer, l.funder)) return;
      if (/issued/i.test(l.invoiceStatus) || pending.has(String(l.invoiceId))) return;
      const when = U().parseDay(l.date);
      if (when !== null && when < cutoff) return;
      let inv = invoices.get(l.invoiceId);
      if (!inv) { inv = { id: String(l.invoiceId), number: l.invoice, when, payer: l.payer, payerId: l.payerId, funder: l.funder, lines: [] }; invoices.set(l.invoiceId, inv); }
      inv.lines.push({ fee: l.fee, status: l.apptStatus, amount: l.amount || 0 });
    });

    // The insurer's own invoices not yet marked Issued: billed here, not yet submitted.
    const unsent = new Map();
    lines.forEach((l) => {
      if (!l.invoiceId || !insurer(l.funder) || !payerIsFunder(l.payer, l.funder) || /issued/i.test(l.invoiceStatus)) return;
      const when = U().parseDay(l.date);
      if (when !== null && when < cutoff) return;
      let inv = unsent.get(l.invoiceId);
      if (!inv) {
        // Halaxy shows the payer as "Bupa Healthcare / (Patient Name)".
        const m = String(l.payer).match(/\(([^)]+)\)\s*$/);
        inv = { id: String(l.invoiceId), number: l.invoice, when, funder: l.funder, patient: m ? m[1].trim() : '', fees: 0, total: 0 };
        unsent.set(l.invoiceId, inv);
      }
      inv.fees += 1;
      inv.total += l.amount || 0;
    });

    // One group per patient and funder.
    const groups = new Map();
    for (const inv of invoices.values()) {
      const k = (inv.payerId || inv.payer) + '|' + inv.funder;
      if (!groups.has(k)) groups.set(k, { payer: inv.payer, funder: inv.funder, invoices: [] });
      groups.get(k).invoices.push(inv);
    }

    const list = [];
    let gi = 0;
    for (const g of groups.values()) {
      gi += 1;
      const sayN = (t) => say(t.replace(/\.\.\.$/, '') + ' (' + gi + ' of ' + groups.size + ')...');   // a count for the progress bar
      g.invoices.sort((a, b) => (a.when || 0) - (b.when || 0));
      const first = g.invoices[0], last = g.invoices[g.invoices.length - 1];
      const fFirst = await invoiceFacts(first.id, sayN);
      const fLast = last === first ? fFirst : await invoiceFacts(last.id, sayN);
      g.patientId = fLast.patientId || fFirst.patientId;
      g.lastInvoice = last;
      g.referral = fLast.referral;
      g.newClaim = !!(fFirst.referral && fFirst.referral.position === 1);
      g.allLines = g.invoices.flatMap((i) => i.lines.map((l) => Object.assign({ when: i.when }, l)));
      g.billable = g.allLines.filter((l) => !NOT_ATTENDED.test(l.status) && l.amount > 0);
      g.notAttended = g.allLines.filter((l) => NOT_ATTENDED.test(l.status) && l.amount > 0);
      if (!g.billable.length && !g.notAttended.length) continue;   // only £0 fees: nothing to do
      g.total = g.billable.reduce((s, l) => s + l.amount, 0);
      g.oldest = first.when;
      g.mid = MID_TREATMENT.test(g.funder);
      list.push(g);
    }

    // Last attended and next booked, for everyone at once.
    const events = list.length ? await calendar(day0 - 30 * DAY, day0 + 120 * DAY, say) : [];
    list.forEach((g) => {
      const mine = events.filter((e) => g.patientId && String(e.linkPaGId) === String(g.patientId));
      const startMs = (e) => (typeof e.start === 'number' ? e.start * 1000 : Date.parse(e.start));
      const attended = mine.filter((e) => startMs(e) < now && !e.appointmentStatus).map(startMs);
      const booked = mine.filter((e) => startMs(e) >= now && !/cancel|reject|declin/i.test(e.appointmentStatus || '')).map(startMs);
      g.lastSeen = attended.length ? Math.max(...attended) : null;
      g.nextBooked = booked.length ? Math.min(...booked) : null;
      // The patient's status comes with each calendar event (no extra request): the latest one's.
      const st = mine.slice().sort((a, b) => startMs(a) - startMs(b)).map((e) => e.patientStatus).filter(Boolean).pop();
      g.discharged = /^discharged$/i.test(String(st || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
    });

    // Decide.
    for (const g of list) {
      const reasons = [];
      const ref = g.referral;
      const authUsed = !!(ref && ref.limit && ref.position >= ref.limit);
      if (authUsed) reasons.push('Authorisation used up (' + ref.position + ' of ' + ref.limit + ')');
      const quiet = !g.nextBooked && (!g.lastSeen || g.lastSeen < now - QUIET_DAYS() * DAY);
      if (quiet) reasons.push('No visit for ' + QUIET_DAYS() + ' days' + (g.lastSeen ? ' (last ' + label(g.lastSeen) + ')' : '') + ', nothing booked');
      // Marked Discharged with nothing booked: treatment has finished, so bill now rather than wait for 14 quiet days
      // (CH, 14 Nov 2026). Any funder, as finished treatment is when all of them are billed.
      const finished = g.discharged && !g.nextBooked;
      if (finished && !quiet) reasons.push('Discharged, nothing booked');
      // Mid-treatment billing (4-weekly, old fees, the excess hold) is for Bupa, AXA, WPA and Aviva only.
      const old = g.mid && g.oldest !== null && g.oldest <= addMonths(day0, -OLD_MONTHS());
      if (old) reasons.push('Fees from ' + label(g.oldest) + ', over ' + OLD_MONTHS() + ' months old');
      // Rolling, not month end (CH, 14 Nov 2026: billed "around once a month", spread through the month): due once
      // the oldest unbilled fee is 4 weeks old, unless the next visit is within a week, so that it joins the same bill.
      const rolling = g.mid && !old && g.oldest !== null && g.oldest <= day0 - ROLLING_DAYS() * DAY;
      const visitSoon = !!g.nextBooked && g.nextBooked - now <= SOON_DAYS() * DAY;
      if (rolling && !visitSoon) reasons.push('Fees from ' + label(g.oldest) + ', over 4 weeks old');
      const afterVisit = rolling && visitSoon;
      // The excess hold ends when no more fees are coming (no visit for 14 days, nothing booked): CH, 14 Nov 2026.
      const mayHold = g.mid && g.newClaim && g.billable.length > 0 && !authUsed && !old && !quiet && !finished;
      let excess = null;
      if (mayHold && EXCESS_ON_FORM.test(g.funder) && g.patientId) {
        try { excess = await patientExcess(g, say); } catch (e) { tellHealthCheck(e); }   // fall back to 2 fees
      }
      const held = mayHold && (excess !== null ? g.total < excess : g.billable.length < MIN_FEES_NO_EXCESS());
      g.state = !g.billable.length ? 'check' : held ? 'held' : reasons.length ? 'due' : 'later';
      g.reasons = reasons;
      const when = g.nextBooked ? 'next booked ' + label(g.nextBooked) : g.lastSeen ? 'last seen ' + label(g.lastSeen) : '';
      g.note = g.state === 'check' ? 'Only cancelled or did-not-attend fees: check whether to bill them'
        : g.state === 'held' ? (excess !== null
          ? 'Held: excess ' + fmt(excess) + ', fees so far ' + fmt(g.total)
          : 'Held: new claim, ' + g.billable.length + ' of ' + MIN_FEES_NO_EXCESS() + ' fees')
          : g.state === 'later' ? (g.mid ? (afterVisit ? 'After the visit on ' + label(g.nextBooked) : when ? when[0].toUpperCase() + when.slice(1) : '')
            : 'End of treatment' + (when ? ': ' + when : '')) : '';
    }
    const order = { due: 0, check: 1, held: 2, later: 3 };
    list.sort((a, b) => order[a.state] - order[b.state] || (a.oldest || 0) - (b.oldest || 0));
    const result = {
      at: Date.now(), started: now, by: VERSION,
      due: list.filter((g) => g.state === 'due').length,
      unsent: [...unsent.values()].sort((a, b) => (a.when || 0) - (b.when || 0)),
      rows: list.map((g) => ({
        payer: g.payer, funder: g.funder, patientId: g.patientId, state: g.state, reasons: g.reasons, note: g.note,
        fees: g.billable.length, total: g.total, oldest: g.oldest, lastInvoiceId: g.lastInvoice.id,
        notAttended: g.notAttended.length, notAttendedTotal: g.notAttended.reduce((s, l) => s + l.amount, 0),
        invoices: g.invoices.map((i) => ({ id: i.id, number: i.number, when: i.when, total: i.lines.reduce((s, l) => s + l.amount, 0) })),
      })),
    };
    store.set('result', result);
    pushShared(result);
    store.set('old', { at: result.at, started: now, by: VERSION, rows: oldRows });   // this PC only: too big for the shared note
    return result;
  }

  // ------------------------------------------------------------------ menu count

  // Shared by all tabs: one refresh at a time, at most every 2 hours, in the visible tab only.
  async function refreshCount() {
    if (!allowed() || !U() || !U().background.ok()) return;   // visible tab, clinic hours, someone at the PC, Halaxy not busy
    await pullShared(10 * 60e3);   // what another PC has worked out (read at most every 10 minutes)
    const last = store.get('result', null);
    if (last && !U().background.due(last.at, REFRESH_EVERY)) { paintBadge(); return; }
    if (locked()) return;
    if (!(await myTurn())) return;   // another PC is working it out now
    try { await checkLocked(); } catch (e) { console.warn('[UPC ready to bill]', e); store.set('lastError', { at: Date.now(), message: e.message || String(e) }); tellHealthCheck(e); }
    paintBadge();
  }

  // One check at a time across tabs (the page and the menu count share it).
  const locked = () => U().tabLock(store).held();   // core: freed when the checking page goes (19 Dec 2026)
  async function checkLocked(say) {
    const lk = U().tabLock(store).claim();
    try { return await check(say); } finally { lk.release(); }
  }

  // A Halaxy change (report columns moved) is shown by the health check, as the menu count fails quietly.
  function tellHealthCheck(e) {
    const message = (e && e.message) || String(e);
    if (!/has changed/.test(message)) return;   // not a passing network problem
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'ready-to-bill.user.js', message }) }));
  }

  function paintBadge() {
    const a = document.querySelector('a.' + MENU_CLS);
    if (!a) return;
    const r = store.get('result', null);
    let b = a.querySelector('.upc-rtb-badge');
    const unsent = (r && r.unsent) || [];
    const n = r ? r.due + unsent.length : 0;
    const top = r ? r.rows.filter((x) => x.state === 'due').map((x) => x.payer + ', ' + x.funder + ', ' + fmt(x.total))
      .concat(unsent.map((x) => x.number + ', ' + x.funder + ', not submitted')).slice(0, 3) : [];
    if (U().todo) U().todo.publish('ready-to-bill', { title: 'Ready to bill', cls: MENU_CLS, href: a.getAttribute('href'), count: n, rows: top });
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'upc-rtb-badge'; a.appendChild(b); }
    const text = n > 99 ? '99+' : String(n);
    if (b.textContent !== text) b.textContent = text;   // only on change: the menu is watched for redraws
    const title = [r.due ? r.due + ' to bill' : '', unsent.length ? unsent.length + ' to submit' : ''].filter(Boolean).join(', ');
    if (b.title !== title) b.title = title;
  }

  // ------------------------------------------------------------------ page

  const CSS = `
    .upc-rtb-badge { display: inline-block; min-width: 18px; margin-left: 6px; padding: 0 5px; border-radius: 9px; font-size: .75em; line-height: 18px;
      text-align: center; font-weight: 600; color: #fff; background: var(--vs-notification-badge-bg-color, #ec6b65); vertical-align: middle; }
    .upc-rtb .card { margin-bottom: 24px; }
    .upc-rtb .card-header { display: flex; align-items: center; justify-content: space-between; }
    .upc-rtb .card-header h2 { margin: 0; }
    .upc-rtb ul.upc-rtb-why { margin: 0; padding-left: 16px; }
    .upc-rtb .upc-rtb-invs a { margin-right: 8px; white-space: nowrap; }
    .upc-rtb td.upc-rtb-date, .upc-rtb td.upc-rtb-act { white-space: nowrap; }
    .upc-rtb td.upc-rtb-act .btn { margin: 0; }
    .upc-rtb .upc-rtb-fee { margin-top: 8px; }
    .upc-rtb .upc-rtb-fee .btn { margin: 4px 0 0; }
  `;

  const state = { unmount: null, running: false, status: '', error: '' };
  let root = null;

  // Cancelled and did-not-attend fees of patients with nothing else to bill: each fee with its appointment
  // comments, read when the page is open (kept for this tab only, never stored). By invoice id.
  const details = new Map();
  const zeroed = new Map();   // line id -> { ok, error }
  let detailsRunning = false;
  async function loadDetails() {
    if (detailsRunning) return;
    detailsRunning = true;
    try {
      const r = store.get('result', null);
      const invs = r ? r.rows.filter((x) => x.state === 'check').flatMap((x) => x.invoices) : [];
      for (const i of invs) {
        if (!root) return;
        if (details.has(i.id)) continue;
        details.set(i.id, { state: 'loading' });
        render();
        try {
          const inv = await U().invoice.fetch(i.id);
          const fees = [];
          for (const l of inv.lines.filter((x) => x.amount > 0)) {
            let comment = '', commentError = '';
            if (l.appointmentId) { try { comment = await U().appointment.notes(l.appointmentId); } catch (e) { commentError = e.message || String(e); } }
            fees.push({ invoiceId: i.id, invoiceNumber: inv.number, lineId: l.lineId, date: l.date, item: l.item, amount: l.amount, comment, commentError });
          }
          details.set(i.id, { state: 'ok', fees });
        } catch (e) {
          details.set(i.id, { state: 'error', error: e.message || String(e) });
        }
        render();
      }
    } finally {
      detailsRunning = false;
    }
  }

  function feesHtml(r) {
    return r.invoices.map((i) => {
      const d = details.get(i.id);
      if (!d || d.state === 'loading') return '<div class="upc-rtb-fee text-muted">Reading ' + esc(i.number) + '...</div>';
      if (d.state === 'error') return '<div class="upc-rtb-fee upc-err">' + esc(i.number) + ': ' + esc(d.error) + '</div>';
      return d.fees.map((f) => {
        const z = zeroed.get(f.lineId);
        const btn = '<button type="button" class="' + U().ui.btn('light') + '" data-zero="' + esc(f.lineId) + '" data-inv="' + esc(f.invoiceId) + '">Set to £ 0.00</button>';
        const q = queuedOf(f.lineId);
        const P = U().ui.page;
        const act = q === 'busy' ? U().ui.run.inline('') : q === 'queued' ? P.pill('Queued', 'wait') : !z ? btn : z.ok ? P.pill('Set to £ 0.00')
          : P.pill('Not changed', 'err') + ' ' + btn + '<div class="upc-err">' + esc(z.error) + '</div>';
        return '<div class="upc-rtb-fee"><b>' + esc(f.date) + '</b> ' + esc(f.item) + ', ' + fmt(f.amount) + ' (' + esc(f.invoiceNumber) + ')' +
          (f.comment ? '<div class="upc-note">' + esc(f.comment) + '</div>' : '<div class="text-muted">' + (f.commentError ? 'Comments not read: ' + esc(f.commentError) : 'No comments') + '</div>') +
          '<div>' + act + '</div></div>';
      }).join('');
    }).join('');
  }

  function rowHtml(r, withAction) {
    const base = U().base();
    const invs = r.invoices.map((i) => '<a href="' + esc(base + '/invoice/' + i.id) + '" target="_blank" rel="noopener">' + esc(i.number) + '</a>').join('');
    const who = r.patientId ? '<a href="' + esc(base + '/patient/' + r.patientId) + '" target="_blank" rel="noopener">' + esc(r.payer) + '</a>' : esc(r.payer);
    const why = r.state === 'due' ? '<ul class="upc-rtb-why">' + r.reasons.map((x) => '<li>' + esc(x) + '</li>').join('') + '</ul>'
      : esc(r.note) + (r.state === 'check' ? feesHtml(r) : '');
    const na = r.notAttended ? r.notAttended + ' not attended<br>' + fmt(r.notAttendedTotal) : '';
    const unbilled = r.fees ? r.fees + ' fee' + (r.fees === 1 ? '' : 's') + '<br>' + fmt(r.total) + (na ? '<div class="text-muted">+ ' + na + '</div>' : '') : na;
    const act = r.state === 'due' ? '<a class="btn btn-outline-primary-light" href="' + esc(base + '/invoice/' + r.lastInvoiceId + '#upc-invoice-funder') + '">Invoice Funder</a>' : '';
    return '<tr><td>' + who + '</td><td>' + esc(r.funder) + '</td>' +
      '<td class="number">' + unbilled + '</td><td class="upc-rtb-date">' + (r.oldest ? esc(label(r.oldest)) : '') + '</td>' +
      '<td>' + why + '</td><td class="upc-rtb-invs">' + invs + '</td>' + (withAction ? '<td>' + act + '</td>' : '') + '</tr>';
  }

  function confirmZero(f) {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = U().ui.dialog({ title: 'Set to £ 0.00?', small: true, onClose: () => done(false) });
      dlg.root.setAttribute('data-upc-rtb-confirm', '');
      dlg.body.innerHTML = '<p>Set the ' + esc(f.date) + ' fee on ' + esc(f.invoiceNumber) + ' (' + fmt(f.amount) + ') to £ 0.00?</p>' +
        '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-a="no">Cancel</button><button type="button" class="btn btn-primary" data-a="yes">Set to £ 0.00</button></div>';
      dlg.body.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]');
        if (!a) return;
        done(a.dataset.a === 'yes');
        dlg.close();
      });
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

  // Write off (Not Billed, Over 6 Months): sets the whole invoice's status to Write-off.
  const offs = new Map();   // invoice id -> { ok, error }
  const oldShown = () => { const o = store.get('old', null); return seesOld() && o && live().shown(o) ? o : null; };
  function confirmOff(xs) {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = U().ui.dialog({ title: 'Write off?', small: true, onClose: () => done(false) });
      dlg.root.setAttribute('data-upc-rtb-confirm', '');
      const total = xs.reduce((t, x) => t + x.owed, 0);
      dlg.body.innerHTML = (xs.length === 1
        ? '<p>Write off ' + esc(xs[0].number) + ' (' + esc(xs[0].payer) + ', ' + esc(xs[0].funder) + ', ' + esc(label(xs[0].when)) + ', ' + fmt(xs[0].owed) + ')? Its status is set to Write-off.</p>'
        : '<p>Write off ' + xs.length + ' invoices, ' + fmt(total) + ' in all? Their status is set to Write-off.</p><p class="text-muted">' +
          esc(xs.slice(0, 10).map((x) => x.number).join(', ') + (xs.length > 10 ? ' and ' + (xs.length - 10) + ' more' : '')) + '</p>') +
        '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-a="no">Cancel</button><button type="button" class="btn btn-primary" data-a="yes">' + (xs.length === 1 ? 'Write off' : 'Write off ' + xs.length) + '</button></div>';
      dlg.body.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]');
        if (!a) return;
        done(a.dataset.a === 'yes');
        dlg.close();
      });
    });
  }
  async function writeOff(ids) {
    const o = oldShown();
    const xs = (o ? o.rows : []).filter((x) => ids.includes(String(x.id)) && !queuedOf('off' + x.id) && !(offs.get(x.id) || {}).ok);
    if (!xs.length || !(await confirmOff(xs))) return;
    U().ui.list.unpick('rtb-old', xs.map((x) => String(x.id)));
    xs.forEach((x) => enqueue('off' + x.id, async () => {
      try { await U().invoice.setStatus(x.id, 'write-off'); offs.set(x.id, { ok: true }); live().done([x.id]); U().live.touch(['ovw']); }
      catch (e) { offs.set(x.id, { ok: false, error: e.message || String(e) }); tellHealthCheck(e); }
    }));
  }
  function oldCard(o) {
    const base = U().base(), P = U().ui.page, gone = live().doneOf(o);
    const isOff = (x) => (offs.get(x.id) || {}).ok || gone[x.id];
    const ids = U().ui.list.picked('rtb-old'), ticked = o.rows.filter((x) => ids.includes(String(x.id)));
    const bulk = ticked.length ? '<span data-upc-bulk-for="rtb-old"><span class="text-muted">' + ticked.length + ' ticked, ' + esc(fmt(ticked.reduce((t, x) => t + x.owed, 0))) + '</span>' +
      '<button type="button" class="btn btn-primary" data-a="bulk-off">Write off ' + ticked.length + '</button></span>' : '';
    const rows = o.rows.map((x) => {
      const q = queuedOf('off' + x.id), f = offs.get(x.id);
      const act = q === 'busy' ? U().ui.run.inline('') : q === 'queued' ? P.pill('Queued', 'wait') : isOff(x) ? P.pill('Written off')
        : (f ? P.pill('Not changed', 'err') + ' ' : '') + '<button type="button" class="btn btn-outline-primary-light" data-a="off" data-id="' + esc(x.id) + '">Write off</button>';
      return '<tr data-upc-id="' + esc(x.id) + '"' + (q || isOff(x) ? ' data-upc-nopick' : '') + '><td><a href="' + esc(base + '/invoice/' + x.id) + '" target="_blank" rel="noopener">' + esc(x.number) + '</a></td>' +
        '<td class="upc-rtb-date">' + esc(label(x.when)) + '</td><td>' + esc(x.payer) + '</td><td>' + esc(x.funder) + '</td><td class="number">' + fmt(x.owed) + '</td><td class="upc-rtb-act">' + act +
        (f && !f.ok ? '<div class="upc-err">' + esc(f.error) + '</div>' : '') + '</td></tr>';
    }).join('');
    const left = o.rows.filter((x) => !isOff(x)).reduce((t, x) => t + x.owed, 0);
    return P.card('Not Billed, Over ' + WINDOW_MONTHS() + ' Months', o.rows.length, o.rows.length ? fmt(left) : '', bulk +
      '<table class="table table-striped table-bordered w-100 m-0" data-upc-list="rtb-old" data-upc-pick><thead><tr><th>Invoice</th><th>Invoice Date</th><th>Patient</th><th>Funder</th><th class="number">Not Billed</th><th></th></tr></thead><tbody>' + rows + '</tbody></table>');
  }

  async function zero(lineId, invoiceId) {
    const d = details.get(invoiceId);
    const f = d && d.fees && d.fees.find((x) => String(x.lineId) === String(lineId));
    const z = f && zeroed.get(f.lineId);
    if (!f || queuedOf(f.lineId) || (z && z.ok) || !(await confirmZero(f))) return;
    enqueue(f.lineId, () => doZero(f));
  }
  async function doZero(f) {
    try {
      await U().invoice.setLineAmount(f.invoiceId, f.lineId, 0, { lowerRebate: true });   // amount and funder rebate together
      zeroed.set(f.lineId, { ok: true });
    } catch (e) {
      zeroed.set(f.lineId, { ok: false, error: e.message || String(e) });
    }
    render();
  }

  function render() {
    if (!root) return;
    const kept = store.get('result', null), r = live().shown(kept);
    const head = (withAction) => '<thead><tr><th>Patient</th><th>Funder</th><th class="number">Unbilled</th><th>Oldest Fee</th><th>Status</th><th>Invoices</th>' + (withAction ? '<th></th>' : '') + '</tr></thead>';
    const offJobs = jobs.some((j) => String(j.id).startsWith('off')) || String(jobBusy).startsWith('off');
    const bq = offJobs ? U().ui.batch('ready-to-bill-off', 'Writing off', 'written off', jobs.length + (jobBusy !== null ? 1 : 0), [...offs.values()].filter((z) => !z.ok).length)
      : U().ui.batch('ready-to-bill', 'Setting fees to £ 0.00', 'set to £ 0.00', jobs.length + (jobBusy !== null ? 1 : 0), [...zeroed.values()].filter((z) => !z.ok).length);
    let h = '<div class="upc-rtb">' + U().ui.page.bar('Ready to bill', '<button type="button" class="btn btn-outline-primary" data-a="refresh" ' + (state.running ? 'disabled' : '') + '>' + (state.running ? 'Checking...' : 'Check now') + '</button>', bq || ((state.running ? U().ui.run.inline(state.status) : r ? U().ui.page.checked(r.at) : kept ? U().ui.page.outOfDate(kept.at) : '')));
    if (state.error) h += '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>';
    if (r) {
      const due = r.rows.filter((x) => x.state === 'due'), rest = r.rows.filter((x) => x.state !== 'due');
      // Each card's heading gives what its rows add up to (CH, 18 Dec 2026: "what we have outstanding at a glance").
      const sum = (xs) => fmt(xs.reduce((t, x) => t + (x.total || 0), 0));
      h += '<div class="card"><div class="card-header"><h2>Due to Bill (' + due.length + (due.length ? ', ' + sum(due) : '') + ')</h2></div><div class="card-body p-0">' +
        (due.length ? '<table class="table table-striped table-bordered w-100 m-0">' + head(true) + '<tbody>' + due.map((x) => rowHtml(x, true)).join('') + '</tbody></table>'
          : '<p class="text-muted m-3">None.</p>') + '</div></div>';
      const unsent = r.unsent || [];
      if (unsent.length) {
        const base = U().base();
        h += '<div class="card"><div class="card-header"><h2>Billed, Not Submitted (' + unsent.length + ', ' + sum(unsent) + ')</h2></div><div class="card-body p-0">' +
          '<table class="table table-striped table-bordered w-100 m-0" data-upc-rtb-unsent><thead><tr><th>Invoice</th><th>Patient</th><th>Funder</th><th class="number">Fees</th><th>Invoice Date</th></tr></thead><tbody>' +
          unsent.map((x) => '<tr><td><a href="' + esc(base + '/invoice/' + x.id) + '" target="_blank" rel="noopener">' + esc(x.number) + '</a></td><td>' + esc(x.patient) + '</td><td>' + esc(x.funder) + '</td>' +
            '<td class="number">' + x.fees + ' fee' + (x.fees === 1 ? '' : 's') + '<br>' + fmt(x.total) + '</td><td class="upc-rtb-date">' + (x.when ? esc(label(x.when)) : '') + '</td></tr>').join('') +
          '</tbody></table></div></div>';
      }
      if (rest.length) {
        h += '<div class="card"><div class="card-header"><h2>Not Due Yet (' + rest.length + ', ' + sum(rest) + ')</h2></div><div class="card-body p-0">' +
          '<table class="table table-striped table-bordered w-100 m-0">' + head(false) + '<tbody>' + rest.map((x) => rowHtml(x, false)).join('') + '</tbody></table></div></div>';
      }
      const o = oldShown();
      if (o) h += oldCard(o);
      h += '<p class="text-muted">Insurer fees from the last ' + WINDOW_MONTHS() + ' months not yet billed, and insurer invoices not marked Issued.</p>';
    }
    h += '</div>';
    root.innerHTML = h;
    U().ui.list.enhance(root, { auto: true, onPick: render });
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
        // Another tab is checking: wait for its result rather than asking Halaxy twice.
        state.status = 'Checking in another tab...';
        render();
        const t0 = Date.now();
        while (locked() && Date.now() - t0 < 5 * 60e3) await U().sleep(1000);
        if (!store.get('result', null) || Date.now() - store.get('result', null).at > PAGE_FRESH || (seesOld() && live().due(store.get('old', null)))) await checkLocked((t) => { state.status = t; render(); });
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
    loadDetails();
  }

  function mount() {
    if (state.unmount || !allowed()) return;
    if (!document.getElementById('upc-rtb-css')) { const st = document.createElement('style'); st.id = 'upc-rtb-css'; st.textContent = CSS; document.head.appendChild(st); }
    U().ui.nativeStyles();
    root = document.createElement('div');
    root.className = 'upc-native';
    root.setAttribute('data-upc-ready-to-bill', '');
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=refresh]')) run();
      const z = e.target.closest('[data-zero]');
      if (z) zero(z.dataset.zero, z.dataset.inv);
      const o = e.target.closest('[data-a=off]');
      if (o) writeOff([o.dataset.id]);
      if (e.target.closest('[data-a=bulk-off]')) writeOff(U().ui.list.picked('rtb-old'));
    });
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (U().ui.help) U().ui.help.set('Ready to bill', [
      "<h6>What This Page Is For</h6>",
      "<p>Insurer patients whose unbilled fees should now be billed to their insurer, and insurer invoices made but not yet sent.</p>",
      "<h6>The Cards</h6>",
      "<dl><dt>Due to Bill</dt><dd>Patients to bill now, with the reason: the authorisation is used up, there has been no visit for a while with nothing booked, the oldest unbilled fee is old enough, or the excess timing says so. The thresholds are in Clinic settings &gt; Ready to bill.</dd>",
      "<dt>Billed, Not Submitted</dt><dd>Insurer invoices that are made but still Active, so not yet marked Issued: submit them on the insurer's portal.</dd>",
      "<dt>Not Due Yet</dt><dd>Unbilled fees that can wait, with why.</dd>",
      ...(seesOld() ? ["<dt>Not Billed, Over 6 Months</dt><dd>Insurer-funded invoices whose fees were never billed and are now too old for this list, newest first, to clear up: bill them by hand if the insurer still accepts them, or press <b>Write off</b> (after confirming, the invoice's status is set to Write-off). Tick several to write them off together. Not counted on the menu, To do or the Accounts overview.</dd>"] : []),
      "</dl>",
      "<h6>How to Use It</h6>",
      "<ul><li><b>Invoice Funder</b> on a row opens the patient's invoice to bill it: the clinic's Invoice Funder merges the fees and bills the insurer in one go. On a Bupa or AXA invoice, Portal fill then fills the claim on the insurer's portal for you to check and submit.</li>",
      "<li>A cancelled or did-not-attend fee that shouldn't be billed can be set to £ 0.00 from its row, after confirming.</li>",
      "<li>The list is worked out again before it is shown when it is over 10 minutes old or Invoice Funder has billed a patient since, and stays up to date while the page is open; it is also checked every 2 hours. <b>Check now</b> works it out again straight away.</li></ul>",
      "<h6>Related</h6>",
      "<p>One of the Accounts pages: the tabs across the top (Ready to Bill, Remittances, Bank Statements, Insurer Payments Due, Unpaid Self-Funded Invoices) move between them, each with its count. The same counts show on the menu and on To do.</p>",
      "<p>Once the insurer pays, the remittance is read on Remittances and the money comes in on Bank Statements.</p>",
    ].join(''));
    state.unmount = U().ui.mountPage('Ready to bill', root, MENU_CLS);
    render();
    const r = store.get('result', null);
    pullShared(0).then(() => {
      render(); paintBadge();
      const r2 = store.get('result', null);
      if (live().due(r2) || r2.by !== VERSION || (seesOld() && live().due(store.get('old', null)))) run();
      else loadDetails();
    });
    state.stopWatch = live().watch(() => {
      if (!root) return;
      if (!state.running) render();
      const due = () => live().due(store.get('result', null)) || (seesOld() && live().due(store.get('old', null)));
      if (!state.running && document.visibilityState === 'visible' && due()) pullShared(0).then(() => { if (root && due()) run(); else render(); });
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
    if (!U() || !U().live) { console.error('[UPC ready to bill] needs the core library'); return; }
    if (!allowed()) return;
    if (!document.getElementById('upc-rtb-css')) { const st = document.createElement('style'); st.id = 'upc-rtb-css'; st.textContent = CSS; document.head.appendChild(st); }
    // Under Finances, after Remittances, opening over Halaxy's Invoices page (as Remittances does).
    U().ui.ensureMenuItem('Ready to bill', (section) => {
      const inv = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^invoices$/i.test(U().clean(a.textContent)));
      return (inv ? inv.getAttribute('href').split('#')[0] : U().base() + '/invoice/') + '#' + ROUTE;
    }, MENU_CLS, /^finances?$/i);
    const paint = () => paintBadge();
    new MutationObserver(paint).observe(document.getElementById('mainMenu') || document.body, { childList: true, subtree: true });
    window.addEventListener('storage', (e) => { if (e.key === KEY + 'result') { paintBadge(); render(); } });
    document.addEventListener('visibilitychange', refreshCount);
    window.addEventListener('hashchange', route);
    paint();
    route();
    setTimeout(refreshCount, 3000);
    setInterval(refreshCount, 10 * 60e3);
  }
  const begin = () => { if (U()) U().user.whenAllowed(ALLOWED(), start); else start(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
  else begin();

  // For tests and diagnostics.
  window.upcReadyToBill = { version: VERSION, check, allowed, userName };
})();
