// ==UserScript==
// @name         UPC Billing: Accounts overview (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.2.2
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/accounts-overview.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/accounts-overview.user.js
// @description  Finances > Accounts > Overview: what is owed to the clinic at each step (not billed, billed, submitted, excesses, self-funded), what has reached the bank but isn't applied, and what is left to come in.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Accounts overview (CH, 18 Dec 2026: "eyes on the money at every step: what is due to be billed, what is billed but
 * outstanding (excesses and funder)"; the landing page of Accounts; Wendy should see it; include deposits not yet
 * applied, "a balance between what has been paid and unmatched, compared to what we are actually waiting on").
 *
 *  - The first Accounts tab, so Accounts opens on it for whoever can use it (setting overview.people, Carl and Wendy).
 *  - One Unpaid Invoices report (core's UPC.reports.unpaidLines, from 2000), each invoice with a balance counted once:
 *      Owed by insurers: Not billed yet (funded fees on a patient's Active invoice, under 6 months old; Ready to bill),
 *        Billed, not submitted (an insurer's Active invoice), Submitted under 30 days, Submitted 30 days or more (an
 *        insurer's Issued invoice; Insurer payments due), all under 6 months old.
 *      Excesses owed (a funded patient invoice Issued) and Self-funded (funder blank or Self-Funded, under 6 years
 *        old), each on its own (CH, 18 Dec 2026: "distinct categories").
 *      Not counted: invoices waiting to be written off (funded over 6 months, self-funded over 6 years old; CH,
 *        18 Dec 2026: a temporary clean-up, not for the overview), and other organisations' invoices (tenants' rent).
 *  - Received, not yet applied: the balance of every deposit on the insurer profiles known to the scripts (core's
 *    UPC.deposits.orgs), one request per profile.
 *  - Still to come in: owed to the clinic, less what is in the bank and not yet applied (an estimate: those deposits
 *    pay invoices among what is owed).
 *  - A live list (core's UPC.live 'ovw'): checked when over 15 minutes old, and again before it's shown when any of
 *    the Accounts lists it sums has been changed (an action on Ready to bill, Remittances, Bank statement, Insurer
 *    payments due or Unpaid self-funded invoices). Reads only.
 *  - 0.2.1 (CH, 21 Dec 2026): "Over 6 months, to clear up", for the oldInvoices.people setting only (CH by default):
 *    insurer invoices and funded fees not billed, over 6 months old, with links to Insurer payments due (Unpaid After
 *    6 Months) and Ready to bill (Not Billed, Over 6 Months). Not part of what is owed: mostly not recoverable.
 */
(() => {
  'use strict';
  if (window.__hxAccountsOverview) return;
  window.__hxAccountsOverview = true;

  const VERSION = '0.2.2';
  const ROUTE = 'upc-accounts-overview';
  const MENU_CLS = 'upc-ovw-menu';
  const DAY = 864e5;
  const FRESH = 15 * 60e3;
  const U = () => window.UPC;
  const payerIsFunder = (payer, funder) => { const p = String(payer || '').toLowerCase(), f = String(funder || '').toLowerCase(); return !!p && !!f && (p.includes(f) || f.includes(p)); };
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const PEOPLE = () => rule('overview.people', ['Carl Healy', 'Wendy Pritchard']);
  const allowed = () => U() && U().user && U().user.is(PEOPLE());
  const seesOld = () => U() && U().user && U().user.is(rule('oldInvoices.people', ['Carl Healy']));
  const store = { get: (k, d) => U().storage('upc-ovw:').get(k, d), set: (k, v) => U().storage('upc-ovw:').set(k, v) };
  const esc = (s) => U().esc(s);
  const fmt = (c) => U().money.fmt(c);
  let lv = null;
  const live = () => lv || (lv = U().live((U().live.codes && U().live.codes.overview) || 'ovw', { maxAge: FRESH }));
  // The lists whose changes change these sums.
  const SUMMED = ['rtb', 'rem', 'bank', 'ipd', 'upi'];
  const tellHealthCheck = (e) => {
    if (!/has changed/.test((e && e.message) || '')) return;
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'accounts-overview.user.js', message: e.message }) }));
  };

  const CSS = `
    .upc-ovw .card { margin-bottom: 24px; }
    .upc-ovw .card-header h2 { margin: 0; }
    .upc-ovw td.number, .upc-ovw th.number { text-align: right; white-space: nowrap; }
    .upc-ovw tr.upc-ovw-total > td { font-weight: 600; }
    .upc-ovw tr.upc-ovw-group > td { font-weight: 600; background: var(--vs-card-standout-bg-color, rgba(0, 0, 0, .03)); }
    .upc-ovw td.upc-ovw-step { padding-left: 24px; }
  `;

  const state = { unmount: null, running: false, status: '', error: '' };
  let root = null;

  // ------------------------------------------------------------------ the check

  async function check() {
    const started = Date.now();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const sixMonths = new Date(today); sixMonths.setMonth(sixMonths.getMonth() - 6);
    const sixYears = new Date(today); sixYears.setFullYear(sixYears.getFullYear() - 6);
    const month = today.getTime() - 30 * DAY;
    state.status = 'Reading the Unpaid Invoices report...';
    render();
    const lines = await U().reports.unpaidLines('01-Jan-2000');
    const byInv = new Map();
    lines.forEach((l) => {
      if (!l.invoiceId) return;
      const x = byInv.get(l.invoiceId) || { id: l.invoiceId, number: l.invoice, date: U().parseDay(l.date), payerId: l.payerId, payer: l.payer, funder: l.funder, status: l.invoiceStatus, balance: null };
      if (l.balance !== null) x.balance = l.balance;   // the balance is on the invoice's last line
      byInv.set(l.invoiceId, x);
    });
    const patient = (x) => /^P-?\d+$/i.test(String(x.payerId || '').trim());
    const selfFunded = (x) => !x.funder || /self/i.test(x.funder);
    const issued = (x) => /issued/i.test(x.status || '');
    // An insurer's own invoice: its funder is an insurer and the payer is that insurer. Other organisations' invoices
    // (the tenants' rent, CH, 18 Dec 2026) are not counted here.
    const insurerOwn = (x) => !!x.funder && !/self/i.test(x.funder) && payerIsFunder(x.payer, x.funder);
    // The step each invoice is at (each counted once). Invoices waiting to be written off (funded over 6 months old,
    // self-funded over 6 years old, on Unpaid self-funded invoices while the old accounts are cleared) are not counted.
    const stepOf = (x) => {
      if (patient(x) && selfFunded(x)) return x.date < sixYears.getTime() ? null : 'self';
      if (patient(x) && issued(x)) return 'excess';
      // Over 6 months old: to clear up, not owed (CH, 21 Dec 2026).
      if (x.date < sixMonths.getTime()) return patient(x) ? 'oldUnbilled' : insurerOwn(x) ? 'oldInsurer' : null;
      if (patient(x)) return 'unbilled';
      if (!insurerOwn(x)) return null;
      if (!issued(x)) return 'unsent';
      return x.date < month ? 'late' : 'waiting';
    };
    const sums = {}, att = {};
    const item = (group, x, extra) => (att[group] || (att[group] = [])).push(Object.assign({ id: String(x.id), number: x.number, who: x.payer, date: x.date, amount: x.balance }, extra || {}));
    const excesses = [];
    [...byInv.values()].forEach((x) => {
      if (x.date === null || !(x.balance > 0)) return;
      const k = stepOf(x);
      if (!k) return;
      const s = sums[k] || (sums[k] = { n: 0, total: 0 });
      s.n++; s.total += x.balance;
      // Needs attention (CH, 18 Dec 2026): billed to an insurer is due for submission at once; an insurer's payment
      // 30 days after; a self-funded invoice from the day after its date.
      if (k === 'unsent') item('unsent', x);
      if (k === 'late') item('late', x);
      if (k === 'self' && x.date < today.getTime()) item('self', x);
      if (k === 'excess') excesses.push(x);
    });
    // An excess: not yet set up for its card payment (no payment scheduled, and not held), or scheduled and still unpaid
    // the day after its date (CH, 18 Dec 2026: "two separate actions"). One invoice page each.
    let held = {};
    try {
      const rem = await U().sharedResult('Remittances').pull(U().storage('upc-ovw:rem:'), 10 * 60e3);
      Object.values((rem && rem.items) || {}).forEach((r) => Object.assign(held, r.held || {}));
    } catch (e) { /* holds unknown: every unscheduled excess is listed */ }
    for (let i = 0; i < excesses.length; i++) {
      const x = excesses[i];
      state.status = 'Checking excess payments (' + (i + 1) + ' of ' + excesses.length + ')...';
      render();
      let when = null, found = false;
      try {
        const doc = await U().http.html('/invoice/' + encodeURIComponent(x.id));
        const a = [...doc.querySelectorAll('a[href*="/payment/scheduled/"], [data-modal-href*="/payment/scheduled/"]')].find((y) => /^scheduled\s*\(/i.test(U().clean(y.textContent)));
        if (a) { found = true; const m = U().clean(a.textContent).match(/\((\d\d-[A-Za-z]{3}-\d{4})/); when = m ? U().parseDay(m[1]) : null; }
      } catch (e) { tellHealthCheck(e); continue; }
      if (!found) { if (!held[String(x.id)]) item('excessNew', x); } else if (when !== null && when < today.getTime()) item('excessUnpaid', x, { date: when });
    }
    // From the other Accounts pages' shared lists (CH: one place for everything that needs action).
    const pull = async (name) => { try { return await U().sharedResult(name).pull(U().storage('upc-ovw:' + name.replace(/\W/g, '') + ':'), 10 * 60e3); } catch (e) { return null; } };
    const rtb = await pull('Ready to bill');
    ((rtb && rtb.rows) || []).filter((g) => g.state === 'due').forEach((g) => (att.bill || (att.bill = [])).push({ id: String(g.lastInvoiceId), who: g.payer, funder: g.funder, date: g.oldest, amount: g.total, fees: g.fees }));
    const rem = await pull('Remittances');
    Object.values((rem && rem.items) || {}).filter((r) => !r.settled && r.state && REM_CODES[r.state.code]).forEach((r) =>
      (att.remit || (att.remit = [])).push({ who: r.insurer, ref: r.ref, date: U().parseDay(r.date), amount: r.total, status: REM_CODES[r.state.code] }));
    const bank = await pull('Bank statements');
    const items = (bank && bank.items) || {};
    const ym = statementDue(Date.now());
    if (!Object.keys(items).some((k) => covers(k.split('_'), ym))) (att.bank || (att.bank = [])).push({ who: monthName(ym) + ' statement', status: 'Not read' });
    Object.keys(items).forEach((k) => (items[k].rows || []).forEach((r) => {
      const st = bankStatus(r);
      if (st) (att.bank || (att.bank = [])).push({ who: r.insurer || r.desc, ref: r.ref, date: U().parseDay(r.date), amount: r.amount, status: st });
    }));
    // Deposits on the insurer profiles with something left to apply.
    state.status = 'Reading the deposits on the insurer profiles...';
    render();
    const orgs = Object.keys((U().deposits && U().deposits.orgs && U().deposits.orgs()) || {});
    const dep = { n: 0, total: 0, unread: 0 };
    for (const org of orgs) {
      try {
        (await U().deposits.list(org)).forEach((d) => { if (d.balance > 0) { dep.n++; dep.total += d.balance; } });
      } catch (e) { dep.unread++; tellHealthCheck(e); }
    }
    const result = { at: Date.now(), started, by: VERSION, sums, dep, profiles: orgs.length, att };
    store.set('result', result);
    paintBadge();
    return result;
  }

  // Remittance statuses that need action (Remittances' own names).
  const REM_CODES = { file: 'Not attached', move: 'Excess to move', check: 'Needs checking', deposit: 'Deposit to apply', late: 'Payment overdue' };
  // Bank statement: last month's statement from the 15th (its own setting), and its rows still to finish.
  const DUE_FROM_DAY = () => rule('bankStatement.dueFromDay', 15);
  const LINGER_DAYS = () => rule('bankStatement.lingerDays', 10);
  const statementDue = (now) => { const d = new Date(now); const back = d.getDate() >= DUE_FROM_DAY() ? 1 : 2; const m = new Date(d.getFullYear(), d.getMonth() - back, 1); return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0'); };
  const monthName = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
  const covers = (sp, ym) => {
    const last = new Date(+ym.slice(0, 4), +ym.slice(5), 0);
    const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return !!sp && sp.length === 2 && sp[0] <= iso(last) && sp[1] >= iso(new Date(last.getTime() - 7 * DAY));
  };
  const bankStatus = (r) => {
    if (['deposit', 'matched', 'apply'].includes(r.state) || (r.state === 'choose' && r.pick !== null)) return 'To record';
    if ((r.state === 'check' || r.state === 'noorg') && !r.tasked) return 'To check';
    if (r.state === 'waiting' && !r.error && Date.now() - Date.parse(r.date + 'T00:00:00') >= LINGER_DAYS() * DAY) return 'No remittance yet';
    return null;
  };

  // The count on the menu (and Accounts', and To do): every item needing attention.
  const attCount = (r) => Object.values((r && r.att) || {}).reduce((t, xs) => t + xs.length, 0);
  function paintBadge() {
    const a = document.querySelector('a.' + MENU_CLS);
    const r = store.get('result', null);
    if (!a) return;
    const n = attCount(r);
    if (U().todo) U().todo.publish('accounts-overview', { title: 'Accounts', cls: MENU_CLS, href: a.getAttribute('href'), count: n,
      rows: GROUPS.filter(([k]) => r && r.att && r.att[k] && r.att[k].length).slice(0, 3).map(([k, t]) => r.att[k].length + ' ' + t.toLowerCase()) });
    let b = a.querySelector('.upc-ovw-badge');
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'upc-ovw-badge'; a.appendChild(b); }
    const text = n > 99 ? '99+' : String(n);
    if (b.textContent !== text) b.textContent = text;
  }

  // Current: checked within its limit, and none of the lists it sums changed since that check began.
  function current(r) {
    if (!live().current(r)) return false;
    const from = r.started || r.at;
    return !SUMMED.some((c) => { const t = U().live(c).changedAt(); return t && (t.exact ? t.at > from : t.at + 60e3 > from); });
  }
  const due = (r) => !current(r) || live().due(r);

  // ------------------------------------------------------------------ the page

  // Needs attention, in order: [key, heading, the Accounts page it's worked on]
  const GROUPS = [['bill', 'Due to Bill', 'upc-ready-to-bill'], ['unsent', 'Billed, Not Submitted', 'upc-ready-to-bill'], ['late', 'Overdue Insurer Payments', 'upc-funder-chaser'],
    ['remit', 'Remittances to Finish', 'upc-remittances'], ['bank', 'Bank Statements to Finish', 'upc-bank-statement'], ['excessNew', 'Excess Payment Not Scheduled', null],
    ['excessUnpaid', 'Excess Unpaid After Its Card Payment', null], ['self', 'Unpaid Self-Funded Invoices', 'upc-old-balances']];

  // [step, label, the Accounts page it's worked on]
  const INSURERS = [['unbilled', 'Not billed yet', 'upc-ready-to-bill'], ['unsent', 'Billed, not submitted', 'upc-ready-to-bill'],
    ['waiting', 'Submitted, under 30 days', null], ['late', 'Submitted, 30 days or more', 'upc-funder-chaser']];
  // Excesses and self-funded fees are separate (CH, 18 Dec 2026: "distinct categories").
  const EXCESS = ['excess', 'Excesses owed', 'upc-remittances'], SELF = ['self', 'Self-funded', 'upc-old-balances'];
  // Over 6 months old (CH, 21 Dec 2026): to clear up, not owed.
  const OLD = [['oldInsurer', 'Insurer invoices unpaid', 'upc-funder-chaser'], ['oldUnbilled', 'Funded fees not billed', 'upc-ready-to-bill']];

  function render() {
    if (!root) return;
    const kept = store.get('result', null), r = kept && current(kept) ? kept : null;
    const btn = '<button type="button" class="btn btn-outline-primary" data-a="refresh"' + (state.running ? ' disabled' : '') + '>' + (state.running ? 'Checking...' : 'Check now') + '</button>';
    let h = '<div class="upc-ovw">' + U().ui.page.bar('Accounts Overview', btn, state.running ? U().ui.run.inline(state.status) : r ? U().ui.page.checked(r.at) : kept ? U().ui.page.outOfDate(kept.at) : '');
    if (state.error) h += '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>';
    if (r) {
      const s = (k) => r.sums[k] || { n: 0, total: 0 };
      const add = (rows) => rows.reduce((t, [k]) => ({ n: t.n + s(k).n, total: t.total + s(k).total }), { n: 0, total: 0 });
      const ins = add(INSURERS), ex = s('excess'), sf = s('self'), owed = { n: ins.n + ex.n + sf.n, total: ins.total + ex.total + sf.total };
      const base = location.pathname;
      const link = (route, text) => (route && document.querySelector('#mainMenu a[href$="#' + route + '"]') ? '<a href="' + esc(base + '#' + route) + '">' + esc(text) + '</a>' : esc(text));
      const inv = (n) => n + ' invoice' + (n === 1 ? '' : 's');
      const row = (label, x, cls, route) => '<tr' + (cls ? ' class="' + cls + '"' : '') + '><td' + (cls === 'upc-ovw-step' ? ' class="upc-ovw-step"' : '') + '>' + link(route, label) + '</td>' +
        '<td class="number">' + (x.n === null ? '' : esc(x.label || inv(x.n))) + '</td><td class="number">' + esc(fmt(x.total)) + '</td></tr>';
      const step = ([k, label, route]) => row(label, s(k), 'upc-ovw-step', route);
      const head = '<thead><tr><th>Step</th><th class="number">Count</th><th class="number">Amount</th></tr></thead>';
      const head0 = '<thead><tr><th></th><th class="number">Count</th><th class="number">Amount</th></tr></thead>';   // rows that aren't steps (CH, 23 Dec 2026)
      const depRow = { n: r.dep.n, total: r.dep.total, label: r.dep.n + ' deposit' + (r.dep.n === 1 ? '' : 's') };
      // The balance (CH, 18 Dec 2026): what is owed, what has arrived but isn't matched, what is left to come in.
      h += '<div class="card"><div class="card-header"><h2>Summary</h2></div><div class="card-body p-0"><table class="table table-bordered w-100 m-0">' + head0 + '<tbody>' +
        row('Owed to the clinic', owed, 'upc-ovw-total') +
        row('Received, not yet applied', depRow, '', 'upc-bank-statement') +
        row('Still to come in', { n: null, total: Math.max(0, owed.total - r.dep.total) }, 'upc-ovw-total') +
        '</tbody></table></div></div>';
      // Over 6 months, to clear up (CH only by default): beside the figures, never part of them.
      if (seesOld()) {
        const old = add(OLD);
        h += '<div class="card" data-upc-ovw-old><div class="card-header"><h2>Over 6 Months, to Clear Up (' + old.n + ', ' + esc(fmt(old.total)) + ')</h2></div><div class="card-body p-0"><table class="table table-bordered w-100 m-0">' + head0 + '<tbody>' +
          OLD.map(step).join('') + '</tbody></table></div></div>';
      }
      // Needs attention: one card per kind, each row the item and where to act on it.
      const base2 = U().base();
      const invLink = (x, hash) => '<a href="' + esc(base2 + '/invoice/' + x.id + (hash || '')) + '" target="_blank" rel="noopener">' + esc(x.number || 'Invoice') + '</a>';
      const cols = {
        bill: (x) => [esc(x.who), esc(x.funder) + ', ' + x.fees + ' fee' + (x.fees === 1 ? '' : 's'), '<a class="btn btn-outline-primary-light" href="' + esc(base2 + '/invoice/' + x.id + '#upc-invoice-funder') + '">Invoice funder</a>'],
        remit: (x) => [esc(x.who) + (x.ref ? ' ref ' + esc(x.ref) : ''), U().ui.page.pill(x.status, 'warn'), link('upc-remittances', 'Remittances')],
        bank: (x) => [esc(x.who) + (x.ref ? ' ref ' + esc(x.ref) : ''), U().ui.page.pill(x.status, 'warn'), link('upc-bank-statement', 'Bank Statements')],
      };
      const att = r.att || {}, n = attCount(r);
      if (!n) h += '<div class="card"><div class="card-header"><h2>Needs Attention (0)</h2></div><div class="card-body"><p class="text-muted m-0">None.</p></div></div>';
      GROUPS.forEach(([k, title]) => {
        const xs = (att[k] || []).slice().sort((a, b) => (b.date || 0) - (a.date || 0));
        if (!xs.length) return;
        const total = xs.reduce((t, x) => t + (x.amount || 0), 0);
        const body = '<table class="table table-striped table-bordered w-100 m-0" data-upc-list="att-' + k + '"><thead><tr><th>Item</th><th>Detail</th><th>Date</th><th class="number">Amount</th></tr></thead><tbody>' +
          xs.map((x) => { const c = cols[k] ? cols[k](x) : [invLink(x), esc(x.who), '']; return '<tr><td>' + c[0] + '</td><td>' + c[1] + (c[2] ? ' ' + c[2] : '') + '</td><td>' + (x.date ? esc(U().dayLabel(x.date)) : '') +
            '</td><td class="number">' + (x.amount ? esc(fmt(x.amount)) : '') + '</td></tr>'; }).join('') + '</tbody></table>';
        h += U().ui.page.card(title, xs.length, total ? fmt(total) : '', body);
      });
      h += '<div class="card"><div class="card-header"><h2>Owed to the Clinic (' + owed.n + ', ' + esc(fmt(owed.total)) + ')</h2></div><div class="card-body p-0"><table class="table table-bordered w-100 m-0">' + head + '<tbody>' +
        row('Owed by insurers', ins, 'upc-ovw-group') + INSURERS.map(step).join('') +
        row(EXCESS[1], ex, 'upc-ovw-group', EXCESS[2]) +
        row(SELF[1], sf, 'upc-ovw-group', SELF[2]) +
        '</tbody></table></div></div>';
      if (r.dep.unread) h += '<div class="alert alert-warning upc-warn">The deposits on ' + r.dep.unread + ' of ' + r.profiles + ' insurer profiles could not be read, so Received, not yet applied may be short. Check now tries again.</div>';
    }
    h += '</div>';
    root.innerHTML = h;
    U().ui.list.enhance(root);
  }

  async function run() {
    if (state.running) return;
    state.running = true;
    state.error = '';
    live().checking(true);
    render();
    try { await check(); } catch (e) { state.error = 'Could not check: ' + (e.message || e); tellHealthCheck(e); }
    live().checking(false);
    state.running = false;
    render();
  }

  const HELP = [
    '<h6>What This Page Is For</h6>',
    '<p>Where the money owed to the clinic is up to, at every step from fees not yet billed to money in the bank, and every item that needs action, in one place.</p>',
    '<h6>Needs Attention</h6>',
    '<dl><dt>Due to Bill</dt><dd>Patients Ready to Bill says to bill now.</dd>',
    '<dt>Billed, Not Submitted</dt><dd>Invoices billed to an insurer and not yet submitted (still Active): due for submission at once.</dd>',
    '<dt>Overdue Insurer Payments</dt><dd>Submitted invoices unpaid 30 days after their date.</dd>',
    '<dt>Remittances to Finish</dt><dd>Remittances with something to do: not attached, an excess to move, an invoice to check, a deposit to apply, or the payment overdue.</dd>',
    '<dt>Bank Statements to Finish</dt><dd>Last month\'s statement not read (from the 15th), or payments on a statement still to record, to check, or with no remittance 10 days on.</dd>',
    '<dt>Excess Payment Not Scheduled</dt><dd>An excess billed to the patient with no card payment scheduled (held excesses left out).</dd>',
    '<dt>Excess Unpaid After Its Card Payment</dt><dd>An excess still unpaid the day after its scheduled card payment.</dd>',
    '<dt>Unpaid Self-Funded Invoices</dt><dd>Self-funded invoices unpaid from the day after their date.</dd></dl>',
    '<p>The count on the Accounts menu item and on To do is the number of these items.</p>',
    '<h6>The Figures</h6>',
    '<dl><dt>Not billed yet</dt><dd>Funded fees still on a patient\'s invoice, under 6 months old: Ready to Bill.</dd>',
    '<dt>Billed, not submitted</dt><dd>Invoices billed to an insurer and still Active: Ready to Bill.</dd>',
    '<dt>Submitted</dt><dd>Invoices billed to an insurer and Issued, waiting for payment; 30 days or more: Overdue Insurer Payments.</dd>',
    '<dt>Excesses owed</dt><dd>What patients owe on funded invoices already billed to the insurer: Remittances.</dd>',
    '<dt>Self-funded</dt><dd>Self-funded invoices unpaid, under 6 years old: Unpaid Self-Funded Invoices.</dd>',
    '<dt>Received, not yet applied</dt><dd>Insurer payments recorded as deposits from the bank statement, not yet applied to invoices: Bank Statements and Remittances.</dd>',
    '<dt>Still to come in</dt><dd>Owed to the clinic, less what has arrived and isn\'t applied yet. An estimate: those deposits will pay some of what is owed.</dd></dl>',
    '<p>Each invoice is counted once, at the step it has reached. Amounts are what is still unpaid on each invoice. Not counted: insurer invoices and funded fees over 6 months old, self-funded invoices over 6 years old, and other organisations\' invoices such as rent.</p>',
    '<h6>How to Use It</h6>',
    '<p>A step\'s name links to the Accounts page where it is worked on, when you can use that page. The figures are read again when they are over 15 minutes old, and before they are shown when anything is done on the other Accounts pages.</p>',
    '<h6>Related</h6>',
    '<p>The first of the Accounts pages: the tabs across the top move between them, each with its count.</p>',
  ].join('');

  function mount() {
    if (state.unmount || !allowed()) return;
    if (!document.getElementById('upc-ovw-css')) { const st = document.createElement('style'); st.id = 'upc-ovw-css'; st.textContent = CSS; document.head.appendChild(st); }
    U().ui.nativeStyles();
    root = document.createElement('div');
    root.className = 'upc-native';
    root.setAttribute('data-upc-accounts-overview', '');
    root.addEventListener('click', (e) => { if (e.target.closest('[data-a=refresh]')) run(); });
    if (U().ui.help) U().ui.help.set('Accounts Overview', HELP + (seesOld() ? '<h6>Over 6 Months, to Clear Up</h6><p>Insurer invoices unpaid and funded fees never billed, over 6 months old: Unpaid After 6 Months on Overdue Insurer Payments, and Not Billed, Over 6 Months on Ready to Bill, where they can be written off. Shown beside the figures, not in them: mostly not recoverable.</p>' : ''));
    state.unmount = U().ui.mountPage('Accounts Overview', root, MENU_CLS);
    render();
    if (due(store.get('result', null))) run();
    state.stopWatch = live().watch(() => {
      if (!root) return;
      if (!state.running) render();
      if (!state.running && document.visibilityState === 'visible' && due(store.get('result', null))) run();
    });
  }
  function unmount() {
    if (!state.unmount) return;
    if (state.stopWatch) state.stopWatch();
    state.stopWatch = null;
    state.unmount();
    state.unmount = null;
    root = null;
  }
  const route = () => (location.hash === '#' + ROUTE ? mount() : unmount());

  function start() {
    if (!U() || !U().live) { console.error('[UPC accounts overview] needs the core library'); return; }
    U().user.whenAllowed(PEOPLE(), () => {
      U().ui.ensureMenuItem('Accounts overview', (section) => {
        const inv = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^invoices$/i.test(U().clean(a.textContent)));
        return (inv ? inv.getAttribute('href').split('#')[0] : U().base() + '/invoice/') + '#' + ROUTE;
      }, MENU_CLS, /^finances?$/i);
      window.addEventListener('hashchange', route);
      route();
      paintBadge();
      const bg = () => {
        if (state.unmount || state.running || !U().background.ok()) { paintBadge(); return; }
        const r = store.get('result', null);
        if (!r || U().background.due(r.at, 2 * 3600e3) || !current(r)) run(); else paintBadge();
      };
      setTimeout(bg, 8000);
      setInterval(bg, 10 * 60e3);
    });
  }

  window.upcAccountsOverview = { version: VERSION, check, allowed };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
