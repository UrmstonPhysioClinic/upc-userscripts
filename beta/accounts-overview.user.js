// ==UserScript==
// @name         UPC Billing: Accounts overview (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.1.1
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
 */
(() => {
  'use strict';
  if (window.__hxAccountsOverview) return;
  window.__hxAccountsOverview = true;

  const VERSION = '0.1.1';
  const ROUTE = 'upc-accounts-overview';
  const MENU_CLS = 'upc-ovw-menu';
  const DAY = 864e5;
  const FRESH = 15 * 60e3;
  const U = () => window.UPC;
  const payerIsFunder = (payer, funder) => { const p = String(payer || '').toLowerCase(), f = String(funder || '').toLowerCase(); return !!p && !!f && (p.includes(f) || f.includes(p)); };
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const PEOPLE = () => rule('overview.people', ['Carl Healy', 'Wendy Pritchard']);
  const allowed = () => U() && U().user && U().user.is(PEOPLE());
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
      const x = byInv.get(l.invoiceId) || { id: l.invoiceId, date: U().parseDay(l.date), payerId: l.payerId, payer: l.payer, funder: l.funder, status: l.invoiceStatus, balance: null };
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
      if (x.date < sixMonths.getTime()) return null;
      if (patient(x)) return 'unbilled';
      if (!insurerOwn(x)) return null;
      if (!issued(x)) return 'unsent';
      return x.date < month ? 'late' : 'waiting';
    };
    const sums = {};
    [...byInv.values()].forEach((x) => {
      if (x.date === null || !(x.balance > 0)) return;
      const k = stepOf(x);
      if (!k) return;
      const s = sums[k] || (sums[k] = { n: 0, total: 0 });
      s.n++; s.total += x.balance;
    });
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
    const result = { at: Date.now(), started, by: VERSION, sums, dep, profiles: orgs.length };
    store.set('result', result);
    return result;
  }

  // Current: checked within its limit, and none of the lists it sums changed since that check began.
  function current(r) {
    if (!live().current(r)) return false;
    const from = r.started || r.at;
    return !SUMMED.some((c) => { const t = U().live(c).changedAt(); return t && (t.exact ? t.at > from : t.at + 60e3 > from); });
  }
  const due = (r) => !current(r) || live().due(r);

  // ------------------------------------------------------------------ the page

  // [step, label, the Accounts page it's worked on]
  const INSURERS = [['unbilled', 'Not billed yet', 'upc-ready-to-bill'], ['unsent', 'Billed, not submitted', 'upc-ready-to-bill'],
    ['waiting', 'Submitted, under 30 days', null], ['late', 'Submitted, 30 days or more', 'upc-funder-chaser']];
  // Excesses and self-funded fees are separate (CH, 18 Dec 2026: "distinct categories").
  const EXCESS = ['excess', 'Excesses owed', 'upc-old-balances'], SELF = ['self', 'Self-funded', 'upc-old-balances'];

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
      const depRow = { n: r.dep.n, total: r.dep.total, label: r.dep.n + ' deposit' + (r.dep.n === 1 ? '' : 's') };
      // The balance (CH, 18 Dec 2026): what is owed, what has arrived but isn't matched, what is left to come in.
      h += '<div class="card"><div class="card-header"><h2>Summary</h2></div><div class="card-body p-0"><table class="table table-bordered w-100 m-0">' + head + '<tbody>' +
        row('Owed to the clinic', owed, 'upc-ovw-total') +
        row('Received, not yet applied', depRow, '', 'upc-bank-statement') +
        row('Still to come in', { n: null, total: Math.max(0, owed.total - r.dep.total) }, 'upc-ovw-total') +
        '</tbody></table></div></div>';
      h += '<div class="card"><div class="card-header"><h2>Owed to the Clinic (' + owed.n + ', ' + esc(fmt(owed.total)) + ')</h2></div><div class="card-body p-0"><table class="table table-bordered w-100 m-0">' + head + '<tbody>' +
        row('Owed by insurers', ins, 'upc-ovw-group') + INSURERS.map(step).join('') +
        row(EXCESS[1], ex, 'upc-ovw-group', EXCESS[2]) +
        row(SELF[1], sf, 'upc-ovw-group', SELF[2]) +
        '</tbody></table></div></div>';
      if (r.dep.unread) h += '<div class="alert alert-warning upc-warn">The deposits on ' + r.dep.unread + ' of ' + r.profiles + ' insurer profiles could not be read, so Received, not yet applied may be short. Check now tries again.</div>';
    }
    h += '</div>';
    root.innerHTML = h;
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
    '<p>Where the money owed to the clinic is up to, at every step from fees not yet billed to money in the bank, in one place.</p>',
    '<h6>The Figures</h6>',
    '<dl><dt>Not billed yet</dt><dd>Funded fees still on a patient\'s invoice, under 6 months old: Ready to Bill.</dd>',
    '<dt>Billed, not submitted</dt><dd>Invoices billed to an insurer and still Active: Ready to Bill.</dd>',
    '<dt>Submitted</dt><dd>Invoices billed to an insurer and Issued, waiting for payment; 30 days or more: Insurer Payments Due.</dd>',
    '<dt>Excesses owed</dt><dd>What patients owe on funded invoices already billed to the insurer: Unpaid Self-Funded Invoices.</dd>',
    '<dt>Self-funded</dt><dd>Self-funded invoices unpaid, under 6 years old: Unpaid Self-Funded Invoices.</dd>',
    '<dt>Received, not yet applied</dt><dd>Insurer payments recorded as deposits from the bank statement, not yet applied to invoices: Bank Statements and Remittances.</dd>',
    '<dt>Still to come in</dt><dd>Owed to the clinic, less what has arrived and isn\'t applied yet. An estimate: those deposits will pay some of what is owed.</dd></dl>',
    '<p>Each invoice is counted once, at the step it has reached. Amounts are what is still unpaid on each invoice. Not counted: invoices waiting to be written off (funded over 6 months old, self-funded over 6 years old), and other organisations\' invoices such as rent.</p>',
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
    if (U().ui.help) U().ui.help.set('Accounts Overview', HELP);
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
    });
  }

  window.upcAccountsOverview = { version: VERSION, check, allowed };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
