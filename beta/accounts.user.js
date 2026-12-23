// ==UserScript==
// @name         UPC Billing: Accounts (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.1.6
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/accounts.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/accounts.user.js
// @description  Finances > Accounts: one menu item, with a total count, for the billing pages (Ready to Bill, Remittances, Bank Statements, Insurer Payments Due, Unpaid Self-Funded Invoices), shown as tabs across the top of each. Reads nothing itself.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Accounts (CH, 7 Dec 2026: "One Accounts item").
 *  - The billing pages stay their own scripts, each with its own page, checks and Clinic settings. Accounts takes their
 *    menu items out of the menu and puts one "Accounts" item under Finances in their place, with the sum of their
 *    counts. It opens the first page this person has.
 *  - On each of those pages, a row of tabs across the top: one per page this person has, each with its count.
 *  - Who has which page is each page's own setting ("Who can use" in Clinic settings: Ready to bill, Bank statement,
 *    Insurer payments due, Unpaid private invoices (its setting is still called Old balances); Remittances is for everyone). A page someone doesn't have adds no menu item,
 *    so it gets no tab; one that is switched off in Script settings likewise.
 *  - No requests: everything here is read from the menu items the pages add.
 *  - Switched off, every page has its own menu item again, as before.
 */
(() => {
  'use strict';
  if (window.__hxAccounts) return;
  window.__hxAccounts = true;

  const VERSION = '0.1.6';
  const MENU_CLS = 'upc-acc-menu';
  const U = () => window.UPC;
  // In this order (CH, 7 Dec 2026). menu: the class of the page's own menu item; route: its address (#...).
  const TABS = [
    { title: 'Overview', menu: 'upc-ovw-menu', route: 'upc-accounts-overview' },   // first, so Accounts opens on it (CH, 18 Dec 2026)
    { title: 'Ready to Bill', menu: 'upc-rtb-menu', route: 'upc-ready-to-bill' },
    { title: 'Remittances', menu: 'upc-remit-menu', route: 'upc-remittances' },
    { title: 'Bank Statements', menu: 'upc-bank-menu', route: 'upc-bank-statement' },
    { title: 'Overdue Insurer Payments', menu: 'upc-fc-menu', route: 'upc-funder-chaser' },
    { title: 'Unpaid Self-Funded Invoices', menu: 'upc-ob-menu', route: 'upc-old-balances' },
  ];

  const CSS = `
    #mainMenu li.upc-acc-hidden { display: none !important; }
    [data-upc-page] > .upc-acc-tabs { margin: 0 0 16px; }
    [data-upc-page] > .upc-acc-tabs .nav-link { display: inline-flex; align-items: center; gap: 6px; }
    [data-upc-page] > .upc-acc-tabs .upc-acc-count { display: inline-block; min-width: 18px; padding: 1px 6px; border-radius: 9px; font-size: 11px; line-height: 16px; text-align: center;
      color: #fff; background: var(--vs-theme-danger, #dc3545); }
  `;

  // The page's own menu link (kept in the page, hidden), where its script keeps its count.
  const linkOf = (t) => document.querySelector('#mainMenu a.' + t.menu);
  const countOf = (a) => {
    const b = a && a.querySelector('span[class^="upc-"][class$="-badge"]');
    const n = b ? parseInt(String(b.textContent).replace(/\D/g, ''), 10) : 0;
    return isNaN(n) ? 0 : n;
  };
  const mine = () => TABS.map((t) => Object.assign({ a: linkOf(t) }, t)).filter((t) => t.a);
  const here = () => TABS.find((t) => location.hash === '#' + t.route) || null;

  function hideTheirs() {
    TABS.forEach((t) => document.querySelectorAll('#mainMenu a.' + t.menu).forEach((a) => {
      const li = a.closest('li');
      if (li && !li.classList.contains('upc-acc-hidden')) li.classList.add('upc-acc-hidden');
    }));
  }

  // Our menu item: to the first page this person has, with the sum of the counts; highlighted on any of the pages.
  function paintMenu(tabs) {
    const a = document.querySelector('#mainMenu a.' + MENU_CLS);
    if (!a) return;
    const li = a.closest('li');
    if (li) li.style.display = tabs.length ? '' : 'none';
    if (tabs.length && a.getAttribute('href') !== tabs[0].a.getAttribute('href')) a.setAttribute('href', tabs[0].a.getAttribute('href'));
    // With the Overview, its count: every item needing attention across the pages (CH, 18 Dec 2026: one count).
    const ovw = tabs.find((t) => t.route === 'upc-accounts-overview');
    const n = ovw ? countOf(ovw.a) : tabs.reduce((s, t) => s + countOf(t.a), 0);
    let b = a.querySelector('.upc-acc-badge');
    if (!n) { if (b) b.remove(); } else {
      if (!b) { b = document.createElement('span'); b.className = 'upc-acc-badge'; a.appendChild(b); }
      const text = n > 99 ? '99+' : String(n);
      if (b.textContent !== text) b.textContent = text;
    }
    const on = !!here() && tabs.some((t) => t.route === here().route);
    a.classList.toggle('active', on);
    if (li) li.classList.toggle('active', on);
  }

  // The tabs, above the page (in its frame, so the page can draw itself again as often as it likes).
  function paintTabs(tabs) {
    const now = here();
    const shell = document.querySelector('[data-upc-page]');
    const old = shell && shell.querySelector(':scope > .upc-acc-tabs');
    if (!now || !shell || tabs.length < 2 || !tabs.some((t) => t.route === now.route)) { if (old) old.remove(); return; }
    const html = '<ul class="nav nav-tabs" role="tablist">' + tabs.map((t) => {
      const n = countOf(t.a), on = t.route === now.route;
      return '<li class="nav-item"><a class="nav-link' + (on ? ' active' : '') + '" role="tab" aria-selected="' + on + '" data-route="' + t.route + '" href="' +
        U().esc(t.a.getAttribute('href') || '#' + t.route) + '">' + U().esc(U().ui.titleCase(t.title)) +
        (n ? '<span class="upc-acc-count" title="' + n + ' to do">' + (n > 99 ? '99+' : n) + '</span>' : '') + '</a></li>';
    }).join('') + '</ul>';
    let box = old;
    if (!box) {
      box = document.createElement('div');
      box.className = 'upc-native upc-acc-tabs';
      shell.insertBefore(box, shell.querySelector(':scope > .upc-page-root') || shell.firstChild);   // after core's spacer
    }
    if (box.__html !== html) { box.innerHTML = html; box.__html = html; }
  }

  function tick() {
    if (!U()) return;
    hideTheirs();
    const tabs = mine();
    paintMenu(tabs);
    paintTabs(tabs);
  }

  function start() {
    if (!U()) { console.error('[UPC accounts] needs the core library'); return; }
    if (!document.getElementById('upc-acc-css')) { const st = document.createElement('style'); st.id = 'upc-acc-css'; st.textContent = CSS; document.head.appendChild(st); }
    U().ui.ensureMenuItem('Accounts', (section) => {
      const inv = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^invoices$/i.test(U().clean(a.textContent)));
      return (inv ? inv.getAttribute('href').split('#')[0] : U().base() + '/invoice/') + '#' + TABS[1].route;
    }, MENU_CLS, /^finances?$/i);
    window.addEventListener('hashchange', () => setTimeout(tick, 0));
    tick();
    setInterval(tick, 1000);   // the pages add their menu items and counts as they load, and Halaxy redraws its menu (DOM only)
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  window.upcAccounts = { version: VERSION, TABS };
})();
