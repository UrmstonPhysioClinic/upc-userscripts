// ==UserScript==
// @name         UPC Billing: Invoice Funder (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.9.0
// @upc-was      bill-funder.user.js
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/invoice-funder.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/invoice-funder.user.js
// @description  Halaxy's Invoice Funder button opens this: finds this patient's unbilled fees for the same claim, lets you choose, merges them onto one invoice, then invoices the funder once as a new organisation invoice. Asks before changing anything.
// @match        https://*.halaxy.com/a/pr/*/invoice/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Why merge first: the patient's excess is charged per invoice, and each card charge costs
 * £1 + 1.99%. Merging every chosen fee onto one patient invoice before invoicing the funder means
 * the excess is charged once.
 *
 * Which fees are suggested (agreed rules):
 *  - this patient, same claim (same funder authorisation) as the invoice you're on
 *  - dated today or earlier, and within the last 6 months
 *  - not already billed to the funder (Halaxy still shows its Invoice Funder button)
 *  - not on an Issued invoice (Halaxy can't merge those)
 *  - did-not-attend or cancelled with a fee above £0: listed but not ticked, with the
 *    appointment's comments, so you decide; £0 fees are listed but not ticked
 *
 * What it does after one confirmation, with Halaxy's own pop-ups:
 *  1. Merge: on the latest chosen invoice, Halaxy's "Merge invoice fees" with the chosen fees.
 *  2. Check the merged invoice has exactly the chosen fees.
 *  3. Invoice Funder once: keep the patient invoice, create a NEW organisation invoice
 *     (Halaxy pre-selects an existing one, often another patient's; this never uses it).
 *  4. Check the patient invoice now shows the organisation invoice.
 *  5. Mark the merged patient invoice Issued (cogwheel status), so nothing more merges into it.
 * Needs the core library (core.user.js).
 *
 * 0.9.0 (CH, 23 Dec 2026: "professional software a new, novice user could start working with straight away"):
 *  - Opens only invoices that could be billed (dates from the merge list, then the Unpaid Invoices report and Halaxy's
 *    Pending list), with a progress bar; was every invoice on the merge list, two requests each.
 *  - No "Not shown" list: one muted line says what's listed. A recent fee on this claim that can't be added here (its
 *    invoice Issued, or this one Issued) is a warning naming the invoice to bill it from.
 *  - The invoice you're on is offered even when Issued (it is then billed on its own).
 *  - One press: the button says "Bill Bupa £ 120.00", the line above it what will change; no second confirm. The same
 *    for setting left-out fees to £ 0.00.
 *  - Result: "Billed to Bupa: UPC-..., £ ...", warnings only when something needs doing, the step log only when one
 *    failed; the primary button is the next step (Fill on the Bupa/AXA Portal, or Open the new invoice), Close beside it.
 */

(function () {
  'use strict';
  if (window.__upcBillFunder) return;
  window.__upcBillFunder = true;

  const VERSION = '0.9.0';
  const MAX_AGE_DAYS = 183;   // about 6 months
  const NOT_ATTENDED = /cancel|did-not-attend|dna|reject|declin|reschedul/i;
  const DAY = 86400e3;

  const U = () => window.UPC;
  const fmt = (c) => U().money.fmt(c);   // £ 40.00, as Halaxy
  const esc = (s) => U().esc(s);
  const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d.getTime(); };
  const MONTHS = { jan: 0, feb: 1, mar: 2, apr: 3, may: 4, jun: 5, jul: 6, aug: 7, sep: 8, oct: 9, nov: 10, dec: 11 };
  function parseDate(s) {   // '2026-08-27T09:00:00+01:00' or '05-Sep-2026 09:00'
    if (!s) return null;
    if (/^\d{4}-\d{2}-\d{2}/.test(s)) return new Date(s).getTime();
    const m = String(s).match(/(\d{1,2})-([A-Za-z]{3})-(\d{4})/);
    return m ? new Date(+m[3], MONTHS[m[2].toLowerCase()], +m[1]).getTime() : null;
  }
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  // Same day N months later; the last day of the month when that day doesn't exist (31-Aug + 3 = 30-Nov).
  const addMonths = (d, n) => { const r = new Date(d.getFullYear(), d.getMonth() + n, 1); r.setDate(Math.min(d.getDate(), new Date(r.getFullYear(), r.getMonth() + 1, 0).getDate())); return r; };
  const dateLabel = (t) => { if (!t) return ''; const d = new Date(t); return String(d.getDate()).padStart(2, '0') + '-' + MON[d.getMonth()] + '-' + d.getFullYear(); };   // 05-Nov-2026, as Halaxy

  // ------------------------------------------------------------------ reading Halaxy

  // The merge pop-up embeds the patient's fees on other invoices as JSON inside a script.
  function mergeCandidates(popupJson) {
    const html = String(popupJson && popupJson.message || '');
    const m = html.match(/allInvoiceGroupEditGridData\s*=\s*JSON\.parse\('([\s\S]*?)'\)/);
    if (!m) throw new (U().Error)('Halaxy\'s merge pop-up has changed, so nothing was done.');
    const text = m[1].replace(/\\(["'\\/])/g, '$1');
    return JSON.parse(text);
  }

  // Appointment status and comments for the appointments behind the fees.
  async function appointmentInfo(fromTime) {
    const info = {};
    try {
      const pracs = await U().http.json('/lookup/practitioner?clinic=&include_id=&type=');
      const qs = new URLSearchParams({ start: Math.floor(fromTime / 1000) - DAY / 1000, end: Math.floor(Date.now() / 1000) + DAY / 1000 });
      (Array.isArray(pracs) ? pracs : []).forEach((p, i) => qs.append('practitioners[' + i + '][id]', p.id));
      const cal = await U().http.json('/calendar/json?' + qs.toString());
      ((cal && cal.payload && cal.payload.events) || []).forEach((e) => {
        if (e.type && e.type !== 'appointment') return;
        const comment = [e.note, e.description, e.comment, e.comments].find((x) => x && String(x).trim());
        info[String(e.id)] = {
          status: String(e.appointmentStatus || '').trim(),
          comment: comment ? U().clean(U().htmlDoc(String(comment)).body.textContent) : '',
        };
      });
    } catch (e) {
      console.warn('[UPC bill funder] appointment details unavailable:', e.message);
    }
    return info;
  }

  // Everything the chooser needs, read only.
  // Only what could be billed is opened (CH, 23 Dec 2026: a patient since 2015 had 181 invoices on the merge list, two
  // requests each, about 8 minutes): fees outside the last 6 months or in the future are left out from the merge list's
  // dates; then invoices paid in full or already billed, from the Unpaid Invoices report (shared by every page) and
  // Halaxy's Pending list. What's left (usually a few) is opened to check its claim and status.
  async function gather(currentId, say) {
    say('Reading this invoice...');
    const current = await U().invoice.fetch(currentId);
    if (!current.billFunderHref || !current.claimId) throw new (U().Error)('This invoice has no Invoice Funder button, so there is nothing to bill from here.');
    if (!current.patientId) throw new (U().Error)('Could not tell which patient this invoice is for.');
    say('Finding this patient\'s other fees...');
    const popup = await U().http.popup('/invoice/' + currentId + '/group');
    const others = mergeCandidates(popup.json);
    const today = startOfToday();
    const cutoff = today - MAX_AGE_DAYS * DAY;
    const inRange = (w) => w !== null && w < today + DAY && w >= cutoff;
    let currentStatus = '';
    try { currentStatus = await U().invoice.status(current.id); } catch (e) { currentStatus = current.issued ? 'issued' : ''; }

    let ids = [...new Set(others.filter((r) => inRange(parseDate(r.invoiceLineDate))).map((r) => String(r.invoiceId)))].filter((id) => id !== String(currentId));
    if (ids.length) {
      say('Reading the Unpaid Invoices report...');
      try {
        const lines = await U().reports.unpaidLines(dateLabel(cutoff));
        const pending = await U().reports.pendingInvoiceIds();
        const owing = new Set(lines.filter((l) => l.invoiceId).map((l) => String(l.invoiceId)));
        ids = ids.filter((id) => owing.has(id) && !pending.has(id));
      } catch (e) { /* the report couldn't be read: every recent invoice is opened instead */ }
    }

    const fees = [];
    const elsewhere = [];   // fees on this claim that still need billing but can't be added here: their own invoice
    const feesOf = (inv) => inv.lines.map((l) => {
      const row = others.find((r) => String(r.invoiceLineId) === String(l.lineId));
      return { l, row, when: parseDate(row ? row.invoiceLineDate : l.date) };
    }).filter((x) => inRange(x.when));
    const add = (inv) => feesOf(inv).forEach(({ l, row, when }) => fees.push({
      invoiceId: inv.id, invoiceNumber: inv.number, lineId: l.lineId, appointmentId: l.appointmentId, when,
      name: row ? row.invoiceLineName : (l.item || 'Fee'), amount: row ? Math.round(parseFloat(row.total) * 100) : l.amount,
      practitioner: row ? row.practitionerName : '', referral: inv.referral, isCurrent: String(inv.id) === String(currentId),
    }));
    // The invoice you're on is always offered, Issued or not; others are added to it only when Active, and never to an
    // Issued one (Halaxy can't merge into or out of one).
    add(current);
    const all = [String(currentId), ...ids];
    for (let i = 1; i < all.length; i++) {
      say('Checking invoices (' + i + ' of ' + (all.length - 1) + ')...');
      const inv = await U().invoice.fetch(all[i]);
      if (inv.claimId !== current.claimId || !inv.billFunderHref) continue;   // another claim, or already billed
      let status = '';
      try { status = await U().invoice.status(inv.id); } catch (e) { status = inv.issued ? 'issued' : ''; }
      const xs = feesOf(inv);
      if (!xs.length) continue;
      if (status || currentStatus) {
        if (status && status !== 'issued') continue;   // deleted or written off
        elsewhere.push({ id: inv.id, number: inv.number, issued: status === 'issued', dates: xs.map((x) => x.when), amount: xs.reduce((t, x) => t + (x.row ? Math.round(parseFloat(x.row.total) * 100) : x.l.amount || 0), 0) });
        continue;
      }
      add(inv);
    }
    if (fees.length) {
      say('Reading appointment details...');
      const appts = await appointmentInfo(Math.min(...fees.map((f) => f.when)));
      fees.forEach((f) => {
        const a = f.appointmentId && appts[f.appointmentId];
        f.apptStatus = a ? a.status : '';
        f.comment = a ? a.comment : '';
        f.notAttended = !!(a && NOT_ATTENDED.test(a.status));
        f.beyondAuth = !!(f.referral && f.referral.position > f.referral.limit);
        f.selected = f.amount > 0 && !f.notAttended;
      });
      // Cancellation reasons and billing notes are in the appointment's own comments, which the
      // calendar data leaves out: read them from its details pop-up (one request per such fee).
      for (const f of fees.filter((x) => x.notAttended && x.appointmentId && !x.comment)) {
        say('Reading the comments on the ' + dateLabel(f.when) + ' appointment...');
        try { f.comment = await U().appointment.notes(f.appointmentId); } catch (e) { f.commentError = e.message || String(e); }
      }
    }
    fees.sort((a, b) => a.when - b.when);
    return { current, fees, elsewhere };
  }

  // ------------------------------------------------------------------ doing it

  // The invoice to merge onto: the latest chosen one that holds only chosen fees (so nothing you
  // didn't tick ends up billed). Checked against a fresh copy before anything changes.
  async function pickTarget(chosen, say) {
    const ids = new Set(chosen.map((f) => String(f.lineId)));
    const byInvoice = [...new Set(chosen.slice().sort((a, b) => b.when - a.when || +b.invoiceId - +a.invoiceId).map((f) => String(f.invoiceId)))];
    const single = byInvoice.length === 1;   // nothing to merge: the invoice may be Issued
    for (const id of byInvoice) {
      say('Checking ' + (chosen.find((f) => String(f.invoiceId) === id).invoiceNumber) + '...');
      const inv = await U().invoice.fetch(id);
      if (inv.lines.length && inv.lines.every((l) => ids.has(String(l.lineId))) && inv.billFunderHref && (single || !inv.issued)) return chosen.find((f) => String(f.invoiceId) === id);
    }
    throw new (U().Error)(single ? 'This invoice also has a fee you didn\'t tick. Tick it too, or use Halaxy\'s Invoice Funder. Nothing was changed.'
      : 'Each of these invoices also has a fee you didn\'t tick. Tick those fees too, or merge them by hand in Halaxy. Nothing was changed.');
  }

  async function run(plan, chosen, say) {
    const target = await pickTarget(chosen, say);
    const targetId = String(target.invoiceId);
    const toMove = chosen.filter((f) => String(f.invoiceId) !== targetId).map((f) => String(f.lineId));
    const expectLines = chosen.map((f) => String(f.lineId)).sort();
    const expectTotal = chosen.reduce((s, f) => s + f.amount, 0);

    // 1. Merge onto the latest chosen invoice.
    if (toMove.length) {
      say('Merging ' + toMove.length + ' fee' + (toMove.length === 1 ? '' : 's') + ' onto ' + target.invoiceNumber + '...');
      const popup = await U().http.popup('/invoice/' + targetId + '/group');
      const offered = new Set(mergeCandidates(popup.json).map((r) => String(r.invoiceLineId)));
      const missing = toMove.filter((id) => !offered.has(id));
      if (missing.length) throw new (U().Error)('Some of the ticked fees can no longer be merged in Halaxy. Nothing was changed. Reload the page and try again.');
      const pairs = [['form[type]', '1'], ['form[hasUnpaidInvoices]', '1']].concat(toMove.map((id) => ['form[il][]', id]));
      U().http.expectRefresh(await U().http.postForm('/invoice/' + targetId + '/group', pairs), 'Merging the fees');
    }

    // 2. Check the merged invoice.
    say('Checking ' + target.invoiceNumber + '...');
    const merged = await U().invoice.fetch(targetId);
    const have = merged.lines.map((l) => String(l.lineId)).sort();
    const extra = have.filter((id) => !expectLines.includes(id));
    const lacking = expectLines.filter((id) => !have.includes(id));
    const who = plan.current.funderName || 'The insurer';
    if (lacking.length) throw new (U().Error)(merged.number + ' is missing ' + lacking.length + ' of the ticked fees after merging. ' + who + ' has not been billed: check the invoice.');
    if (extra.length) throw new (U().Error)(merged.number + ' has fees you didn\'t tick. ' + who + ' has not been billed: check the invoice.');
    if (merged.total !== null && merged.total !== expectTotal) throw new (U().Error)(merged.number + ' totals ' + fmt(merged.total) + ', not ' + fmt(expectTotal) + '. ' + who + ' has not been billed: check the invoice.');
    if (!merged.billFunderHref || merged.claimId !== plan.current.claimId) throw new (U().Error)(merged.number + ' no longer shows Invoice Funder for this claim. ' + who + ' has not been billed.');

    // 3. Invoice Funder once, as a new organisation invoice, keeping the patient invoice.
    say('Billing ' + (plan.current.funderName || 'the insurer') + '...');
    const bill = await U().http.popup(merged.billFunderHref);
    const form = bill.doc.querySelector('form#organisationBillForm');
    if (!form || !form.querySelector('input[name="form[orgInvoice]"][value="0"]') || !form.querySelector('input[name="form[switchPayer]"][value="no"]')) {
      throw new (U().Error)('Halaxy\'s Invoice Funder pop-up has changed, so ' + (plan.current.funderName || 'the insurer') + ' was not billed. The fees are on ' + merged.number + ': use Halaxy\'s Invoice Funder there.');
    }
    U().http.expectRefresh(await U().http.postForm(merged.billFunderHref, [['form[switchPayer]', 'no'], ['form[orgInvoice]', '0']]), 'Invoicing the funder');

    // 4. Check.
    const after = await U().invoice.fetch(targetId);
    const org = after.payments.find((p) => p.funderInvoiceId);
    if (after.billFunderHref || !org) throw new (U().Error)(after.number + ' doesn\'t show a ' + (plan.current.funderName || 'insurer') + ' invoice yet: check it.');
    // The funder invoice's own total (CH, 11 Nov 2026: the payment row's last amount showed one fee, not the total).
    let orgNumber = '', orgTotal = null;
    try { const o = await U().invoice.fetch(org.funderInvoiceId); orgNumber = o.number; orgTotal = o.total; } catch (e) { /* link still works */ }

    // 5. Mark the patient invoice Issued.
    say('Finishing...');
    let issuedError = '';
    try { await U().invoice.setStatus(targetId, 'issued'); } catch (e) { issuedError = e.message || String(e); }

    // 6. Fee dates on the funder invoice (CH, 9 Nov 2026): Halaxy sometimes copies a fee with the wrong
    // date (13-Oct became 14-Oct). Pair each funder fee with the patient fee it came from (same order by
    // date, same item) and correct dates a day or two out. Anything else is reported, not changed.

    const dateFixes = [];
    let feeDateError = '';
    try {
      const byWhen = (a, b2) => (parseDate(a.date) || 0) - (parseDate(b2.date) || 0);
      const P = after.lines.slice().sort(byWhen);
      const O = (await U().invoice.fetch(org.funderInvoiceId)).lines.slice().sort(byWhen);
      if (P.length !== O.length || P.some((l, i) => l.item && O[i].item && l.item !== O[i].item)) {
        feeDateError = 'its fees could not be paired with the patient invoice\'s, so their dates were not checked';
      } else {
        for (let i = 0; i < P.length; i++) {
          const want = P[i].date, have = O[i].date;
          if (!want || !have || want === have) continue;
          const days = Math.round(Math.abs(parseDate(want) - parseDate(have)) / DAY);
          if (days > 2) { feeDateError = 'the ' + have + ' fee is ' + days + ' days from the patient fee (' + want + '), so it was not changed'; continue; }
          try { await U().invoice.setLineDate(O[i].lineId, want); dateFixes.push({ from: have, to: want }); }
          catch (e) { feeDateError = 'the ' + have + ' fee could not be changed to ' + want + ' (' + (e.message || e) + ')'; }
        }
      }
    } catch (e) { feeDateError = e.message || String(e); }

    // 7. Funder invoice dates (CH, 9 Nov 2026): invoice date the day it was created, due 3 months later.
    // Halaxy copies the patient invoice's date and leaves the due date empty.
    const today = new Date();
    const invDate = dateLabel(today.getTime());
    const dueDate = dateLabel(addMonths(today, 3).getTime());
    let datesError = '';
    try { await U().invoice.setSettings(org.funderInvoiceId, { 'form[displayDate]': invDate, 'form[dueDate]': dueDate }, 'the invoice dates'); } catch (e) { datesError = e.message || String(e); }
    return { patientInvoiceId: targetId, patientInvoiceNumber: after.number, orgInvoiceId: org.funderInvoiceId, orgInvoiceNumber: orgNumber, amount: orgTotal, expectTotal, issuedError, invDate, dueDate, datesError, dateFixes, feeDateError };
  }

  // ------------------------------------------------------------------ panel

  function openPanel(currentId) {
    const st = { phase: 'loading', status: 'Reading...', plan: null, prog: null, result: null, error: '', zero: {}, zeroDone: {} };
    const dlg = U().ui.dialog({ title: 'Invoice Funder', key: 'bill-funder', canClose: () => st.phase !== 'running' && st.phase !== 'zeroing' });
    if (!dlg) return;
    dlg.root.setAttribute('data-upc-bill-funder', '');
    const sh = dlg.body;
    const chosen = () => (st.plan ? st.plan.fees.filter((f) => f.selected) : []);
    const needsMerge = () => new Set(chosen().map((f) => String(f.invoiceId))).size > 1;
    const funderName = () => (st.plan && st.plan.current.funderName) || 'insurer';
    // One press (CH, 23 Dec 2026: no second confirm): the button names the action and amount, and the line above it says
    // what will change.
    const goLabel = () => 'Bill ' + funderName() + ' ' + fmt(chosen().reduce((t, f) => t + f.amount, 0));
    // The invoice the fees are merged onto: the latest ticked one holding only ticked fees (checked again before merging).
    const target = () => {
      const c = chosen(), all = st.plan ? st.plan.fees : [];
      const invs = [...new Set(c.slice().sort((a, b) => b.when - a.when || +b.invoiceId - +a.invoiceId).map((f) => String(f.invoiceId)))];
      return invs.find((id) => all.filter((f) => String(f.invoiceId) === id).every((f) => f.selected)) || invs[0];
    };
    const numberOf = (id) => { const f = st.plan.fees.find((x) => String(x.invoiceId) === String(id)); return f ? f.invoiceNumber : ''; };
    const dueLabel = () => dateLabel(addMonths(new Date(), 3).getTime());
    function willDo() {
      const c = chosen();
      if (!c.length) return '';
      const t = target(), from = [...new Set(c.map((f) => String(f.invoiceId)))].filter((id) => id !== t);
      const merge = from.length ? (from.length === 1 ? numberOf(from[0]) + ' is' : from.map(numberOf).join(' and ') + ' are') + ' merged onto ' + numberOf(t) + ' (marked Issued), and a' : 'A';
      return merge + ' new ' + funderName() + ' invoice is made' + (from.length ? '' : ' from ' + numberOf(t) + ' (marked Issued)') + ', due ' + dueLabel() + '.';
    }
    const leftover = () => (st.plan && st.result ? st.plan.fees.filter((f) => !f.selected && f.notAttended && f.amount > 0) : []);
    const toZero = () => leftover().filter((f) => st.zero[String(f.lineId)] === 'zero' && !st.zeroDone[String(f.lineId)]);

    function render() {
      const p = st.plan;
      dlg.setTitle('Invoice Funder');
      let h = '';
      if (st.phase === 'loading') h += '<p>' + U().ui.run.inline(st.status) + '</p>';
      if (st.error) h += '<div class="alert alert-warning upc-warn upc-gap">' + esc(st.error) + '</div>';
      // While it works: a progress bar and the current step only (CH, 13 Nov 2026); the fees again once it has finished.
      const working = st.phase === 'running' || st.phase === 'zeroing';
      if (p && st.phase !== 'loading' && !working && !st.result) {
        if (!p.fees.length) h += '<p>No unbilled fees on this claim from the last 6 months.</p>';
        else {
          h += '<table class="table w-100"><thead><tr><th></th><th>Date</th><th>Fee</th><th>Invoice</th><th class="number">Amount</th><th>Notes</th></tr></thead><tbody>';
          p.fees.forEach((f, i) => {
            const notes = [];
            if (f.notAttended) notes.push('<span class="upc-warn">' + esc(f.apptStatus.replace(/-/g, ' ').replace(/^./, (x) => x.toUpperCase())) + '</span>');
            if (f.isCurrent) notes.push('<span class="text-muted">On this invoice</span>');
            if (!f.amount) notes.push('<span class="text-muted">£ 0.00 fee</span>');
            if (f.referral) notes.push((f.beyondAuth ? '<span class="upc-warn">' : '<span class="text-muted">') + 'Appointment ' + f.referral.position + ' of ' + f.referral.limit + ' authorised' + (f.beyondAuth ? ': beyond the authorisation' : '') + '</span>');
            if (f.comment) notes.push('<div class="upc-note">' + esc(f.comment) + '</div>');
            else if (f.commentError) notes.push('<span class="text-muted">Comments could not be read: open the appointment to check.</span>');
            h += '<tr><td><input type="checkbox" data-i="' + i + '" ' + (f.selected ? 'checked' : '') + (st.phase !== 'choose' ? ' disabled' : '') + ' aria-label="Include ' + esc(dateLabel(f.when)) + '"></td>' +
              '<td>' + esc(dateLabel(f.when)) + '</td><td>' + esc(f.name) + (f.practitioner ? '<div class="text-muted">' + esc(f.practitioner) + '</div>' : '') + '</td>' +
              '<td><a href="' + esc(U().base() + '/invoice/' + f.invoiceId) + '" target="_blank" rel="noopener">' + esc(f.invoiceNumber) + '</a></td><td class="number">' + fmt(f.amount) + '</td><td>' + notes.join('<br>') + '</td></tr>';
          });
          h += '</tbody></table>';
          h += '<p class="text-muted">Unbilled fees on this claim from the last 6 months.</p>';
          const c = chosen();
          if (c.some((f) => f.beyondAuth)) h += '<div class="alert alert-warning upc-warn upc-gap">Some ticked fees are beyond the authorisation. ' + esc(funderName()) + ' may not pay them.</div>';
          if (st.phase === 'choose' && c.length) h += '<p class="upc-gap">' + esc(willDo()) + '</p>';
        }
        // Fees on this claim that still need billing but can't be added here (CH, 23 Dec 2026).
        if (!st.result) (p.elsewhere || []).forEach((x) => {
          h += '<div class="alert alert-warning upc-warn upc-gap"><a href="' + esc(U().base() + '/invoice/' + x.id) + '" target="_blank" rel="noopener">' + esc(x.number) + '</a> (' +
            esc([...new Set(x.dates.sort((a, b) => a - b).map(dateLabel))].join(', ')) + ', ' + fmt(x.amount) + ') also needs billing to ' + esc(funderName()) + '. ' +
            (x.issued ? 'It can\'t be added here because it\'s Issued' : 'It can\'t be added here because this invoice is Issued') + ': open it and press Invoice Funder.</div>';
        });
      }
      // The progress bar while it works; its log afterwards only when something went wrong (CH, 23 Dec 2026).
      if (st.prog && (working || st.phase === 'failed' || (st.prog.lines || []).some((l) => l.err))) h += U().ui.run.html(st.prog);
      if (st.result) {
        const r = st.result, orgNo = r.orgInvoiceNumber || 'the new invoice';
        if (st.portalNote) h += '<div class="alert ' + (st.portalErr ? 'alert-danger upc-err' : 'alert-success upc-ok') + ' upc-gap" data-upc-portal-note>' + esc(st.portalNote) + '</div>';
        const hasAmount = r.amount !== null && r.amount !== undefined;
        h += '<div class="alert alert-success upc-ok upc-gap">Billed to ' + esc(funderName()) + ': <a href="' + esc(U().base() + '/invoice/' + r.orgInvoiceId) + '" target="_blank" rel="noopener">' + esc(orgNo) + '</a>' + (hasAmount ? ', ' + fmt(r.amount) : '') + '.</div>';
        // Warnings only when something needs doing.
        if (hasAmount && r.expectTotal !== undefined && r.amount !== r.expectTotal) h += '<div class="alert alert-warning upc-warn">' + esc(orgNo) + ' totals ' + fmt(r.amount) + ', but the ticked fees total ' + fmt(r.expectTotal) + ': check it.</div>';
        if (r.issuedError) h += '<div class="alert alert-warning upc-warn">' + esc(r.patientInvoiceNumber) + ' could not be marked Issued (' + esc(r.issuedError) + '): set its status in Settings (cog).</div>';
        if (r.datesError) h += '<div class="alert alert-warning upc-warn">' + esc(orgNo) + '\'s dates were not set (' + esc(r.datesError) + '): in Settings (cog), set the invoice date to ' + esc(r.invDate) + ' and the due date to ' + esc(r.dueDate) + '.</div>';
        if (r.feeDateError) h += '<div class="alert alert-warning upc-warn">Check the fee dates on ' + esc(orgNo) + ': ' + esc(r.feeDateError) + '.</div>';
      }
      // After billing: cancelled or did-not-attend fees left out, to keep or set to £0.
      const left = leftover();
      if (st.result && left.length) {
        h += '<div class="upc-gap"><b>Cancelled or Did Not Attend: Not Billed to ' + esc(funderName()) + '</b>' +
          '<table class="table w-100"><thead><tr><th>Date</th><th>Fee</th><th>Invoice</th><th class="number">Amount</th><th>Comments</th><th>Keep or Set to £ 0.00</th></tr></thead><tbody>';
        left.forEach((f) => {
          const key = String(f.lineId);
          const choice = st.zero[key] || 'keep';
          const done = st.zeroDone[key];
          const pick = done ? (done.ok ? U().ui.page.pill('Set to £ 0.00') : U().ui.page.pill('Not changed', 'err') + '<div class="upc-err">' + esc(done.error) + '</div>')
            : ['keep', 'zero'].map((v) => '<label class="mr-2 mb-0"><input type="radio" name="upc-z-' + key + '" data-z="' + key + '" value="' + v + '"' + (choice === v ? ' checked' : '') +
              (st.phase !== 'done' ? ' disabled' : '') + '> ' + (v === 'keep' ? 'Keep' : 'Set to £ 0.00') + '</label>').join('');
          h += '<tr><td>' + esc(dateLabel(f.when)) + '</td><td>' + esc(f.name) + '<div class="text-muted">' + esc(f.apptStatus.replace(/-/g, ' ')) + '</div></td>' +
            '<td><a href="' + esc(U().base() + '/invoice/' + f.invoiceId) + '" target="_blank" rel="noopener">' + esc(f.invoiceNumber) + '</a></td><td class="number">' + fmt(f.amount) + '</td>' +
            '<td>' + (f.comment ? '<div class="upc-note">' + esc(f.comment) + '</div>' : '<span class="text-muted">None</span>') + '</td><td>' + pick + '</td></tr>';
        });
        h += '</tbody></table></div>';
      }
      // Halaxy's original, at the left like Halaxy's own Merge Invoices: before anything has changed only.
      const nativeOk = st.phase === 'loading' || st.phase === 'choose' || st.phase === 'error';
      h += '<div class="upc-actions">' + (nativeOk ? '<button type="button" class="btn btn-outline-primary-light upc-native-funder" data-a="native" title="Halaxy\'s own Invoice Funder: bills this invoice only, without merging">Use Halaxy\'s Invoice Funder</button>' : '') +
        '<span class="upc-spacer"></span>';
      if (st.phase === 'choose') h += '<button type="button" class="btn btn-outline-primary" data-a="close">Cancel</button><button type="button" class="btn btn-primary" data-a="go" ' + (chosen().length ? '' : 'disabled') + '>' + esc(goLabel()) + '</button>';
      else if (working) h += '<button type="button" class="btn btn-primary" disabled>' + (st.phase === 'zeroing' ? 'Setting to £ 0.00...' : 'Billing...') + '</button>';
      else if (st.result) {
        // The next step is the primary button (CH, 23 Dec 2026): the new insurer invoice, where the claim is submitted.
        const r = st.result, base = U().base() + '/invoice/' + r.orgInvoiceId;
        const portal = /bupa/i.test(funderName()) ? 'Bupa' : /axa/i.test(funderName()) ? 'AXA' : '';
        h += '<button type="button" class="btn btn-outline-primary" data-a="reload">Close</button>';
        if (toZero().length) h += '<button type="button" class="btn btn-outline-primary" data-a="zerogo">Set ' + toZero().length + ' to £ 0.00</button>';
        // Bupa and AXA: fills the claim from here in one press (Portal fill), then opens the new invoice, which marks it
        // Issued once submitted. Without Portal fill: the new invoice, where Portal fill's own button is.
        const pf = window.upcPortalFill && window.upcPortalFill.fillFor;
        if (r.orgInvoiceId) h += portal ? (pf ? '<button type="button" class="btn btn-primary" data-a="portal"' + (st.portalBusy ? ' disabled' : '') + '>' + (st.portalBusy ? 'Reading the claim...' : 'Fill on the ' + portal + ' Portal') + '</button>'
            : '<a class="btn btn-primary" href="' + esc(base + '#upc-portal-fill') + '" data-upc-next>Fill on the ' + portal + ' Portal</a>')
          : '<a class="btn btn-primary" href="' + esc(base) + '" data-upc-next>Open ' + esc(r.orgInvoiceNumber || 'the new invoice') + '</a>';
      }
      else h += '<button type="button" class="btn btn-primary" data-a="' + (st.phase === 'failed' ? 'reload' : 'close') + '">Close</button>';
      h += '</div>';
      sh.innerHTML = h;
    }

    sh.addEventListener('change', (e) => {
      const i = e.target.dataset && e.target.dataset.i;
      if (i !== undefined && st.plan) { st.plan.fees[+i].selected = e.target.checked; render(); }
      const z = e.target.dataset && e.target.dataset.z;
      if (z !== undefined && e.target.checked) { st.zero[z] = e.target.value; render(); }
    });
    sh.addEventListener('click', async (e) => {
      const a = e.target.closest && e.target.closest('[data-a]');
      if (!a) return;
      const act = a.dataset.a;
      if (act === 'close') dlg.close();
      else if (act === 'native') { dlg.close(); openNative(); }
      else if (act === 'reload') location.reload();
      else if (act === 'portal' && st.result && !st.portalBusy) {
        st.portalBusy = true; st.portalNote = ''; render();
        const r = st.result;
        const out = await window.upcPortalFill.fillFor(r.orgInvoiceId, funderName(), (n) => { if (n.error) { st.portalNote = n.note; st.portalErr = true; render(); } });
        st.portalBusy = false;
        if (out.ok) { location.href = U().base() + '/invoice/' + r.orgInvoiceId; return; }   // carries on watching there, and marks it Issued
        st.portalNote = out.note || 'The claim couldn\'t be filled. Open ' + (r.orgInvoiceNumber || 'the new invoice') + ' and press Fill on the ' + (/axa/i.test(funderName()) ? 'AXA' : 'Bupa') + ' Portal.';
        st.portalErr = true;
        render();
      }
      else if (act === 'zerogo') {
        const list = toZero();
        st.phase = 'zeroing';
        st.prog = U().ui.run.start(list.length);
        const say = (t, err) => { U().ui.run.step(st.prog, t, err); render(); };
        for (const f of list) {
          say('Setting the ' + dateLabel(f.when) + ' fee on ' + f.invoiceNumber + ' to £ 0.00...');
          try {
            await U().invoice.setLineAmount(f.invoiceId, f.lineId, 0, { lowerRebate: true });   // amount and funder rebate together
            st.zeroDone[String(f.lineId)] = { ok: true };
          } catch (err) {
            st.zeroDone[String(f.lineId)] = { ok: false, error: err.message || String(err) };
            say(f.invoiceNumber + ' ' + dateLabel(f.when) + ' not changed: ' + (err.message || err), true);
          }
          U().ui.run.tick(st.prog);
        }
        U().ui.run.end(st.prog);
        if (U().live) U().live.touch([U().live.codes.readyToBill]);   // its cancelled and did-not-attend fees changed
        st.phase = 'done';
        render();
      }
      else if (act === 'go') {
        st.phase = 'running';
        st.prog = U().ui.run.start(0);
        const say = (t, err) => { U().ui.run.step(st.prog, t, err); render(); };
        render();
        try {
          st.result = await run(st.plan, chosen(), say);
          U().ui.run.end(st.prog);
          st.phase = 'done';
        } catch (err) {
          say('Stopped: ' + (err.message || err), true);
          U().ui.run.end(st.prog);
          st.phase = 'failed';
        }
        // Ready to bill and Unpaid private invoices are worked out again before they are next shown, on every PC (core's
        // UPC.live; CH, 18 Dec 2026), whether billing finished or stopped part-way.
        if (U().live) U().live.touch([U().live.codes.readyToBill, U().live.codes.unpaidPrivate]);
        render();
      }
    });

    render();
    gather(currentId, (t) => { st.status = t; render(); })
      .then((plan) => { st.plan = plan; st.phase = 'choose'; render(); })
      .catch((err) => { st.phase = 'error'; st.error = err.message || String(err); render(); });
  }

  // ------------------------------------------------------------------ Halaxy's Invoice Funder button opens our flow

  // One button, as Halaxy draws it (CH, 9 Nov 2026): clicking Halaxy's own Invoice Funder opens this
  // flow instead. Halaxy's original is one click away inside our pop-up ("Use Halaxy's Invoice
  // Funder"), for what this flow does not do (switching the payer, adding to an existing organisation
  // invoice). If these scripts are not loaded, the button simply works as Halaxy's.
  let nativeNext = false;
  function openNative() {
    const btn = document.getElementById('invoiceFunderBtn');
    if (!btn) return;
    nativeNext = true;
    btn.click();
  }
  function onClick(e) {
    const btn = e.target && e.target.closest && e.target.closest('#invoiceFunderBtn');
    if (!btn) return;
    if (nativeNext) { nativeNext = false; return; }   // let Halaxy's own pop-up open
    // The invoice is the one Halaxy's button bills (data-modal-href /invoicefunctions/{invoice}/claim/{claim}/),
    // whichever address the page was opened at: /invoice/{id}, or /patient/invoice/{patient}/{id} from
    // the patient's Invoices tab.
    const href = btn.getAttribute('data-modal-href') || btn.getAttribute('href') || '';
    const id = (href.match(/\/invoicefunctions\/(\d+)\//) || [])[1] || (location.pathname.match(/\/invoice\/(?:\d+\/)?(\d+)\/?$/) || [])[1];
    if (!id) return;
    e.preventDefault();
    e.stopImmediatePropagation();
    openPanel(id);
  }

  function start() {
    if (!window.UPC) { console.error('[UPC bill funder] needs the core library'); return; }
    window.addEventListener('click', onClick, true);   // capture: before Halaxy's own handlers
    if (location.hash === '#upc-invoice-funder') autoOpen();
  }

  // Ready to bill links to an invoice with #upc-invoice-funder: open Invoice Funder once Halaxy has drawn its button.
  function autoOpen() {
    history.replaceState(null, '', location.pathname + location.search);   // a reload doesn't open it again
    const t0 = Date.now();
    const tick = () => {
      const btn = document.getElementById('invoiceFunderBtn');
      const id = btn && ((btn.getAttribute('data-modal-href') || '').match(/\/invoicefunctions\/(\d+)\//) || [])[1];
      if (id) { openPanel(id); return; }
      if (Date.now() - t0 < 10000) { setTimeout(tick, 250); return; }
      const d = window.UPC.ui.dialog({ title: 'Invoice Funder', key: 'upc-bf-auto', small: true });
      d.body.innerHTML = '<p>This invoice doesn\'t show Invoice Funder, so its fees may already have been billed to the funder.</p>' +
        '<div class="text-right"><button type="button" class="' + window.UPC.ui.btn('outline') + '" data-upc-close>Close</button></div>';
    };
    tick();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.upcBillFunder = { version: VERSION, gather, run, mergeCandidates, open: openPanel };
})();
