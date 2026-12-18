// ==UserScript==
// @name         UPC Billing: Unpaid self-funded invoices (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.4.1
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/old-balances.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/old-balances.user.js
// @description  Finances > Unpaid self-funded invoices: every unpaid self-funded patient invoice, newest first, by age; excesses patients owe; and funded invoices over 6 months old to write off.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Old balances (CH, 20 Nov 2026: "clear all old outstanding accounts from more than 6 years ago (written off)" and
 * "highlight all outstanding accounts from > 6 months ago to go through and clear up").
 *
 *  - One request: Halaxy's Unpaid Invoices report (core's UPC.reports.unpaidLines) from 1 Jan 2000, Active and Issued
 *    invoices with a balance. One row per invoice (its balance is on its last line), aged by invoice date.
 *  - Cards: "Over 6 years" and "6 months to 6 years". Each row: invoice, date, payer, funder, balance, and Write off:
 *    confirmed, queued (Queue, don't block), sets the invoice's status to Write-off in its settings (UPC.invoice.setStatus,
 *    which reads it back). Chasing is done by hand from the invoice link.
 *  - Checked when the page opens (kept on this PC for an hour) and with Check now. Nothing runs in the background.
 *  - 0.2.0 (UI/UX audit, 23 Nov 2026): built on core's page kit (title bar, search, sorting, Show 50 more), with tick
 *    boxes: "Write off 12 invoices" for the ticked ones, confirmed once, each then queued as a single Write off.
 *  - 0.3.0, Unpaid private invoices (CH, 7 Dec 2026: "all unpaid, oldest first", a tab of Accounts in place of Old
 *    balances): every unpaid invoice billed to a patient (Payer ID P-...), whatever its age, in cards by age: Over 6
 *    Years, Over 4 Weeks, 1 to 4 Weeks, This Week. Invoices billed to an insurer are for Ready to bill and Insurer payments
 *    due, except those over 6 years old, still listed to write off. Same setting for who can use it (oldBalances.people).
 *  - 0.4.0, Unpaid self-funded invoices (CH, 18 Dec 2026: "we tend to use self funded rather than private"; funded invoices
 *    are not our self-funded fees; newest at the top, so anything missed recently shows): self-funded patient invoices
 *    (funder blank or Self-Funded) newest first, cards This Week, Between 1 and 4 Weeks, Over 4 Weeks, Over 6 Years.
 *    Excesses Owed: an excess a patient owes on a funded invoice already billed to the insurer (patient invoice Issued),
 *    as before. Funded to Write Off: funded invoices over 6 months old (CH: "6 months is good"), whether the fees are
 *    still on the patient's invoice (Active, past Ready to bill's 6 months) or billed to the insurer. Count: the rows to
 *    write off (funded, and self-funded over 6 years).
 *  - 0.4.1: excesses left out (CH, 18 Dec 2026: distinct from self-funded; on Remittances and the Accounts overview);
 *    other organisations' invoices (tenants' rent) left out of the write-off.
 */
(() => {
  'use strict';
  if (window.__hxOldBalances) return;
  window.__hxOldBalances = true;

  const VERSION = '0.4.1';
  const ROUTE = 'upc-old-balances';
  const MENU_CLS = 'upc-ob-menu';
  const DAY = 864e5;
  const FRESH = 3600e3;
  // Live list (core's UPC.live; CH, 18 Dec 2026): never shown past its limit, a written-off invoice shows as written off on
  // every PC and after opening the page again, and the list is checked again when Bank statement, Remittances, Invoice
  // Funder or Rebate sync change what patients owe.
  let lv = null;
  const live = () => lv || (lv = U().live('upi', { maxAge: FRESH }));
  const U = () => window.UPC;
  const payerIsFunder = (payer, funder) => { const p = String(payer || '').toLowerCase(), f = String(funder || '').toLowerCase(); return !!p && !!f && (p.includes(f) || f.includes(p)); };
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const PEOPLE = () => rule('oldBalances.people', ['Carl Healy']);
  const allowed = () => U() && U().user && U().user.is(PEOPLE());
  const store = { get: (k, d) => U().storage('upc-ob:').get(k, d), set: (k, v) => U().storage('upc-ob:').set(k, v) };
  const esc = (s) => U().esc(s);
  const label = (ms) => U().dayLabel(ms);
  const fmt = (c) => U().money.fmt(c);
  const tellHealthCheck = (e) => {
    if (!/has changed/.test((e && e.message) || '')) return;
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'old-balances.user.js', message: e.message }) }));
  };
  const CSS = `
    .upc-ob .card { margin-bottom: 24px; }
    .upc-ob .card-header h2 { margin: 0; }
    .upc-ob td.upc-ob-date, .upc-ob td.upc-ob-act { white-space: nowrap; }
    .upc-ob td.upc-ob-act .btn { margin: 0; }
  `;

  const state = { unmount: null, running: false, status: '', error: '', errors: [] };
  const done = new Map();   // invoice id -> 'ok' | error text
  let root = null;

  // ------------------------------------------------------------------ the check

  async function check() {
    const started = Date.now();
    const today = new Date(); today.setHours(0, 0, 0, 0);
    const sixMonths = new Date(today); sixMonths.setMonth(sixMonths.getMonth() - 6);
    const sixYears = new Date(today); sixYears.setFullYear(sixYears.getFullYear() - 6);
    const week = today.getTime() - 6 * DAY, month = today.getTime() - 28 * DAY;
    const lines = await U().reports.unpaidLines('01-Jan-2000');
    const byInv = new Map();
    lines.forEach((l) => {
      if (!l.invoiceId) return;
      const x = byInv.get(l.invoiceId) || { id: l.invoiceId, number: l.invoice, date: U().parseDay(l.date), payer: l.payer, payerId: l.payerId, funder: l.funder, status: l.invoiceStatus, balance: null };
      if (l.balance !== null) x.balance = l.balance;   // the balance is on the invoice's last line
      byInv.set(l.invoiceId, x);
    });
    // Billed to a patient: Payer ID P-12345 (an insurer's is its organisation's).
    const patient = (x) => /^P-?\d+$/i.test(String(x.payerId || '').trim());
    // Self-funded: no funder, or Halaxy's Self-Funded. A funded invoice billed to the patient is either fees not yet
    // billed to the insurer (Active: Ready to bill's) or, once Issued, the excess the patient owes.
    const selfFunded = (x) => !x.funder || /self/i.test(x.funder);
    const ageOf = (x) => {
      if (patient(x) && selfFunded(x)) return x.date < sixYears.getTime() ? 'old' : x.date < month ? 'month' : x.date < week ? 'weeks' : 'week';
      // Excesses (a funded patient invoice already billed) are not self-funded invoices (CH, 18 Dec 2026: "distinct
      // categories"); they are on Remittances and the Accounts overview.
      if (patient(x) && /issued/i.test(x.status || '')) return null;
      // An organisation's invoice counts only when it is an insurer's own (its funder an insurer, the payer that insurer):
      // the tenants' rent invoices are not insurer money (CH, 18 Dec 2026).
      if (!patient(x) && !(x.funder && !selfFunded(x) && payerIsFunder(x.payer, x.funder))) return null;
      return x.date < sixMonths.getTime() ? 'writeoff' : null;
    };
    const rows = [...byInv.values()].filter((x) => x.date !== null && x.balance > 0)
      .map((x) => Object.assign(x, { age: ageOf(x) })).filter((x) => x.age).sort((a, b) => b.date - a.date);
    const result = { at: Date.now(), started, by: VERSION, rows, cut: sixYears.getTime() };
    store.set('result', result);
    publish();
    return result;
  }
  // The count on To do and the menu: invoices over 6 years old still to write off (written off ones left out).
  function publish() {
    const r = store.get('result', null), a = document.querySelector('a.' + MENU_CLS);
    if (!r || !a || !U().todo) return;
    const gone = live().doneOf(r), old6 = r.rows.filter((x) => (x.age === 'old' || x.age === 'writeoff') && !gone[x.id]);
    U().todo.publish('old-balances', { title: 'Unpaid self-funded invoices', cls: MENU_CLS, href: a.getAttribute('href'), count: old6.length, rows: old6.slice(0, 3).map((x) => x.number + ', ' + x.payer + ', ' + fmt(x.balance)) });
  }

  // ------------------------------------------------------------------ write off (queued)

  const jobs = [];
  let jobBusy = null;
  const queuedOf = (id) => (jobBusy === id ? 'busy' : jobs.some((j) => j.id === id) ? 'queued' : null);
  async function pump() {
    if (jobBusy !== null || !jobs.length) return;
    const j = jobs.shift();
    jobBusy = j.id;
    render();
    try { await U().invoice.setStatus(j.id, 'write-off'); done.set(j.id, 'ok'); live().done([j.id]); publish(); }
    catch (e) { done.set(j.id, e.message || String(e)); state.errors.push('Not written off: ' + j.number + ' (' + (e.message || e) + ')'); tellHealthCheck(e); }
    finally { jobBusy = null; render(); pump(); }
  }
  window.addEventListener('beforeunload', (e) => { if (jobBusy !== null || jobs.length) { e.preventDefault(); e.returnValue = ''; } });

  function confirmBox(title, html, yes) {
    return new Promise((resolve) => {
      let answered = false;
      const end = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = U().ui.dialog({ title, small: true, onClose: () => end(false) });
      dlg.root.setAttribute('data-upc-ob-confirm', '');
      dlg.body.innerHTML = html + '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-c="no">Cancel</button><button type="button" class="btn btn-primary" data-c="yes">' + esc(yes) + '</button></div>';
      dlg.body.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; end(b.dataset.c === 'yes'); dlg.close(); });
    });
  }

  async function writeOff(id) {
    const r = store.get('result', null);
    const x = r && r.rows.find((y) => y.id === id);
    if (!x || queuedOf(id) || done.get(id) === 'ok') return;
    if (!(await confirmBox('Write off?', '<p>Write off ' + esc(x.number) + ' (' + esc(fmt(x.balance)) + ', ' + esc(x.payer) + ', ' + esc(label(x.date)) + ')? Its status is set to Write-off.</p>', 'Write off'))) return;
    jobs.push({ id, number: x.number });
    LISTS.forEach((l) => U().ui.list.unpick(l[0], [id]));
    render();
    pump();
  }

  async function writeOffTicked(listId) {
    const r = store.get('result', null);
    const ids = U().ui.list.picked(listId);
    const xs = (r ? r.rows : []).filter((y) => ids.includes(String(y.id)) && !queuedOf(y.id) && done.get(y.id) !== 'ok');
    if (!xs.length) return;
    const total = xs.reduce((t, y) => t + y.balance, 0);
    const nums = xs.slice(0, 10).map((y) => y.number).join(', ') + (xs.length > 10 ? ' and ' + (xs.length - 10) + ' more' : '');
    if (!(await confirmBox('Write off?', '<p>Write off ' + xs.length + ' invoice' + (xs.length === 1 ? '' : 's') + ', ' + esc(fmt(total)) + ' in all? ' + (xs.length === 1 ? 'Its' : 'Their') + ' status is set to Write-off.</p><p class="text-muted">' + esc(nums) + '</p>', 'Write off ' + xs.length))) return;
    xs.forEach((y) => jobs.push({ id: y.id, number: y.number }));
    U().ui.list.unpick(listId, xs.map((y) => String(y.id)));
    render();
    pump();
  }

  // ------------------------------------------------------------------ the page

  // The cards, in order: [list id, heading]. Newest first (CH, 18 Dec 2026); Over 6 Years only when there are any.
  const LISTS = [['week', 'This Week'], ['weeks', 'Between 1 and 4 Weeks'], ['month', 'Over 4 Weeks'], ['old', 'Over 6 Years'], ['writeoff', 'Funded, to Write Off']];

  function table(listId, rows, gone) {
    const base = U().base();
    return '<table class="table table-striped table-bordered w-100 m-0" data-upc-list="' + listId + '" data-upc-pick><thead><tr><th>Invoice</th><th>Date</th><th>Payer</th><th>Funder</th><th class="number">Balance</th><th data-upc-nosort></th></tr></thead><tbody>' +
      rows.map((x) => {
        const q = queuedOf(x.id), d = done.get(x.id) || (gone[x.id] ? 'ok' : undefined);
        const P = U().ui.page;
        const act = q === 'busy' ? U().ui.run.inline('') : q === 'queued' ? P.pill('Queued', 'wait') : d === 'ok' ? P.pill('Written off')
          : (d ? P.pill('Not changed', 'err') + ' ' : '') + '<button type="button" class="btn btn-outline-primary-light" data-a="off" data-id="' + esc(x.id) + '">Write off</button>';
        return '<tr data-upc-id="' + esc(x.id) + '"' + (q || d === 'ok' ? ' data-upc-nopick' : '') + '><td><a href="' + esc(base + '/invoice/' + x.id) + '" target="_blank" rel="noopener">' + esc(x.number) + '</a></td><td class="upc-ob-date">' + esc(label(x.date)) + '</td>' +
          '<td>' + esc(x.payer) + '</td><td>' + esc(x.funder) + '</td><td class="number">' + esc(fmt(x.balance)) + '</td><td class="upc-ob-act">' + act + '</td></tr>';
      }).join('') + '</tbody></table>';
  }

  // The bulk action for a list's ticked rows, shown in its tool row.
  function bulk(listId, rows) {
    const ids = U().ui.list.picked(listId);
    const xs = rows.filter((x) => ids.includes(String(x.id)));
    if (!xs.length) return '';
    return '<span data-upc-bulk-for="' + listId + '"><span class="text-muted">' + xs.length + ' ticked, ' + esc(fmt(xs.reduce((t, x) => t + x.balance, 0))) + '</span>' +
      '<button type="button" class="btn btn-primary" data-a="bulk" data-list="' + listId + '">Write off ' + xs.length + '</button></span>';
  }

  function render() {
    if (!root) return;
    const kept = store.get('result', null), r = live().shown(kept), gone = r ? live().doneOf(r) : {};
    const btn = '<button type="button" class="btn btn-outline-primary" data-a="refresh"' + (state.running ? ' disabled' : '') + '>' + (state.running ? 'Checking...' : 'Check now') + '</button>';
    const bq = U().ui.batch('old-balances', 'Writing off', 'written off', jobs.length + (jobBusy !== null ? 1 : 0), state.errors.length);
    let h = '<div class="upc-ob">' + U().ui.page.bar('Unpaid Self-Funded Invoices', btn, bq || (state.running ? U().ui.run.inline(state.status) : r ? U().ui.page.checked(r.at) : kept ? U().ui.page.outOfDate(kept.at) : ''));
    if (state.error) h += '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>';
    state.errors.forEach((m) => { h += '<div class="alert alert-danger upc-err">' + esc(m) + '</div>'; });
    if (r) {
      const card = (listId, title, rows) => {
        const total = rows.reduce((t, x) => t + (done.get(x.id) === 'ok' || gone[x.id] ? 0 : x.balance), 0);
        return U().ui.page.card(title, rows.length, rows.length ? fmt(total) : '', bulk(listId, rows) + table(listId, rows, gone));
      };
      LISTS.forEach(([id, title]) => {
        const rows = r.rows.filter((x) => x.age === id);
        if (id !== 'old' || rows.length) h += card(id, title, rows);
      });
    }
    h += '</div>';
    root.innerHTML = h;
    U().ui.list.enhance(root, { onPick: render });
  }

  async function run() {
    if (state.running) return;
    state.running = true;
    state.error = '';
    state.status = 'Reading the Unpaid Invoices report...';
    if (!jobs.length && jobBusy === null) { state.errors = []; done.clear(); }
    live().checking(true);
    render();
    try { await check(); } catch (e) { state.error = 'Could not check: ' + (e.message || e); tellHealthCheck(e); }
    live().checking(false);
    state.running = false;
    render();
  }

  function mount() {
    if (state.unmount || !allowed()) return;
    U().ui.nativeStyles();
    root = document.createElement('div');
    root.className = 'upc-native';
    root.setAttribute('data-upc-old-balances', '');
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=refresh]')) run();
      const b = e.target.closest('[data-a=off]');
      if (b) writeOff(b.dataset.id);
      const k = e.target.closest('[data-a=bulk]');
      if (k) writeOffTicked(k.dataset.list);
    });
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (U().ui.help) U().ui.help.set('Unpaid Self-Funded Invoices', [
      "<h6>What This Page Is For</h6>",
      "<p>Every unpaid self-funded invoice, newest first, so anything missed recently is at the top. Below them, funded invoices too old to bill or chase, to write off.</p>",
      "<h6>The Cards</h6>",
      "<dl><dt>This Week</dt><dd>Self-funded invoices dated in the last week.</dd><dt>Between 1 and 4 Weeks</dt><dd>Recently due.</dd><dt>Over 4 Weeks</dt><dd>Overdue: chase the patient.</dd>" +
        "<dt>Over 6 Years</dt><dd>Too old to recover: write them off. Shown only when there are any.</dd>" +
        "<dt>Funded, to Write Off</dt><dd>Funded invoices over 6 months old: fees never billed to the insurer, or billed and never paid.</dd></dl>",
      "<p>Each card's heading gives its count and total. The count on the menu and To do is the invoices to write off.</p>",
      "<h6>How to Use It</h6>",
      "<ul><li><b>Write off</b> on a row sets that invoice to Write-off, after confirming. Tick several rows to write them off together; they are done one at a time, and you can carry on meanwhile.</li>",
      "<li>The list is read again before it is shown when it is over an hour old, or when Bank statement, Remittances, Invoice Funder or Rebate sync have changed what is owed.</li></ul>",
      "<h6>Related</h6>",
      "<p>One of the Accounts pages. Funded fees under 6 months old are on <b>Ready to Bill</b>; insurer invoices unpaid after 30 days are on <b>Insurer Payments Due</b>; excesses patients owe are on <b>Remittances</b>.</p>",
    ].join(''));
    state.unmount = U().ui.mountPage('Unpaid Self-Funded Invoices', root, MENU_CLS);
    render();
    const r = store.get('result', null);
    if (live().due(r) || r.by !== VERSION) run();
    state.stopWatch = live().watch(() => {
      if (!root) return;
      publish();
      if (!state.running) render();
      if (!state.running && document.visibilityState === 'visible' && live().due(store.get('result', null))) run();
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
    if (!U() || !U().live) { console.error('[UPC old balances] needs the core library'); return; }
    U().user.whenAllowed(PEOPLE(), () => {
      if (!document.getElementById('upc-ob-css')) { const st = document.createElement('style'); st.id = 'upc-ob-css'; st.textContent = CSS; document.head.appendChild(st); }
      U().ui.ensureMenuItem('Unpaid self-funded invoices', (section) => {
        const inv = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^invoices$/i.test(U().clean(a.textContent)));
        return (inv ? inv.getAttribute('href').split('#')[0] : U().base() + '/invoice/') + '#' + ROUTE;
      }, MENU_CLS, /^finances?$/i);
      window.addEventListener('hashchange', route);
      route();
    });
  }

  window.upcOldBalances = { version: VERSION, check, allowed };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})();
