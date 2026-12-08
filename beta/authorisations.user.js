// ==UserScript==
// @name         UPC Billing: Authorisations (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.1.2
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/authorisations.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/authorisations.user.js
// @description  Insurer referrals: which authorised session this appointment is, how many are booked and how many are left, in the claim section of the appointment's sidebar, with warnings for sessions beyond the authorisation or after it expires.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Authorisations (CH, 3 Dec 2026: the package count was "much better than what Halaxy shows for people on referrals").
 *
 *  - In the appointment's sidebar (#RightHandPanel), Halaxy's claim section (#card-invoice-parts-claim-view) ends with
 *    Expiry: "<date> (x / y appointments attended)". That count is a span[data-referral] whose data-content is the
 *    "Appointment Record" pop-up: groups headed "2 x Attended", "1 x Booked" (and others), each a table of the referral's
 *    appointments (date linking /appointment/:id, practitioner, invoice) (capture 3 Dec 2026).
 *  - Added under Expiry, in the same rows: This appointment ("Session 3 of 5"), Booked, Left. Used is Halaxy's own x
 *    (attended, plus prior appointments and the billable non-attendances the clinic adds by hand; CH: when it is higher
 *    than the pop-up's attended list it is the right one), or the attended list if that is ever higher.
 *    Left = y - x - booked.
 *  - Warnings: a session beyond the authorisation; an appointment after the referral's expiry.
 *  - No requests: everything is in the sidebar Halaxy has drawn.
 */
(() => {
  'use strict';
  if (window.__hxAuthorisations) return;
  window.__hxAuthorisations = true;

  const VERSION = '0.1.2';
  const FILE = 'authorisations.user.js';
  const clean = (s) => String(s || '').replace(/\s+/g, ' ').trim();
  const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
  const parseDay = (s) => {
    const m = /(\d{1,2})-([A-Za-z]{3})-(\d{4})/.exec(String(s || ''));
    const mi = m ? MONTHS.indexOf(m[2].toLowerCase()) : -1;
    return mi < 0 ? null : new Date(+m[3], mi, +m[1]).getTime();
  };
  const plural = (n, w) => n + ' ' + w + (n === 1 ? '' : 's');

  let told = false;
  function tellHealthCheck(message) {
    if (told) return;
    told = true;
    document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: FILE, message }) }));
  }

  // The referral's appointments from the pop-up: { groups: { attended: [{ id, day }], booked: [...] }, ok }.
  function readRecord(span) {
    const html = span.getAttribute('data-content') || '';
    const doc = new DOMParser().parseFromString('<div>' + html + '</div>', 'text/html');
    const groups = {};
    let ok = false;
    // Group headings: h1 before Halaxy's new look, h2 since (8 Dec 2026).
    doc.querySelectorAll('h1, h2').forEach((h) => {
      const m = /^(\d+)\s*x\s*(.+)$/i.exec(clean(h.textContent));
      if (!m) return;
      // The group's table is the next table after its heading.
      let el = h.closest('div.mx-3') || h;
      while (el && el.tagName !== 'TABLE') el = el.nextElementSibling;
      const rows = el ? [...el.querySelectorAll('tbody tr')] : [];
      const list = rows.map((tr) => {
        const a = tr.querySelector('a[href*="/appointment/"]');
        return { id: a ? (a.getAttribute('href').match(/\/appointment\/(\d+)/) || [])[1] || null : null, day: parseDay(a ? a.textContent : tr.textContent) };
      });
      groups[m[2].trim().toLowerCase()] = list.sort((x, y) => (x.day || 0) - (y.day || 0));
      ok = true;
    });
    return { groups, ok };
  }

  function rows(panel) {
    const claim = panel.querySelector('#card-invoice-parts-claim-view');
    const span = claim && claim.querySelector('[data-referral]');
    if (!span) return null;
    const count = /\((\d+)\s*\/\s*(\d+)\s+appointments?\s+attended\)/i.exec(clean(span.textContent));
    if (!count) { tellHealthCheck('Halaxy\'s referral count in the appointment sidebar has changed (no "x / y appointments attended").'); return null; }
    const limit = +count[2];
    const rec = readRecord(span);
    if (!rec.ok && span.getAttribute('data-content')) tellHealthCheck('Halaxy\'s Appointment Record pop-up has changed (no "N x Attended" groups).');
    const attended = rec.groups.attended || [], booked = rec.groups.booked || [];
    // The clinic raises Halaxy's x by hand for each billable non-attendance (CH, 3 Dec 2026), so x can be above the
    // pop-up's attended list: the higher of the two is the number used.
    const used = Math.max(+count[1], attended.length);
    const edit = panel.querySelector('a.editAppointment[data-appointmentid]');
    const id = edit && edit.getAttribute('data-appointmentid');
    const prior = used - attended.length;   // prior appointments and billable non-attendances added by hand
    let n = 0, day = null;
    const ai = attended.findIndex((x) => x.id === id), bi = booked.findIndex((x) => x.id === id);
    if (ai >= 0) { n = prior + ai + 1; day = attended[ai].day; } else if (bi >= 0) { n = used + bi + 1; day = booked[bi].day; }
    const expiryRow = [...claim.querySelectorAll('.viewRow')].find((r) => /^expiry$/i.test(clean((r.querySelector('.label') || {}).textContent)));
    const expiry = expiryRow ? parseDay((expiryRow.querySelector('.data') || {}).textContent) : null;
    const warn = [];
    if (n > limit) warn.push('Session ' + n + ' of ' + limit + ' authorised: beyond the authorisation.');
    if (day !== null && expiry !== null && day > expiry) warn.push('After the referral expires on ' + clean(((expiryRow.querySelector('.data') || {}).textContent || '').match(/\d{1,2}-[A-Za-z]{3}-\d{4}/)[0]) + '.');
    return { claim, expiryRow, id, n, limit, used, booked: booked.length, left: Math.max(0, limit - used - booked.length), over: used + booked.length - limit, warn };
  }

  function draw() {
    const panel = document.getElementById('RightHandPanel');
    if (!panel) return;
    const r = rows(panel);
    const have = panel.querySelector('[data-upc-auth]');
    const key = r ? [r.id, r.n, r.used, r.limit, r.booked, r.warn.join('|')].join(':') : '';
    if (have && have.getAttribute('data-upc-auth') === key) return;
    panel.querySelectorAll('[data-upc-auth], .upc-auth-warn').forEach((x) => x.remove());
    if (!r || !r.expiryRow) return;
    const row = (label, value) => '<div class="viewRow upc-auth" data-upc-auth="' + esc(key) + '"><span class="label">' + esc(label) + '</span> <span class="data">' + esc(value) + '</span></div>';
    let h = '';
    if (r.n) h += row('This appointment', 'Session ' + r.n + ' of ' + r.limit);
    h += row('Booked', String(r.booked));
    h += row('Left', String(r.left));
    r.expiryRow.insertAdjacentHTML('afterend', h);
    const more = r.over > 0 && !r.warn.length ? ['Booked ' + plural(r.over, 'session') + ' beyond the authorisation.'] : [];
    r.warn.concat(more).forEach((w) => {
      r.claim.insertAdjacentHTML('beforeend', '<div class="alert alert-warning upc-warn upc-auth-warn mt-2 mb-0">' + esc(w) + '</div>');
    });
  }

  let queued = false;
  function start() {
    new MutationObserver(() => {
      if (queued) return;
      queued = true;
      requestAnimationFrame(() => { queued = false; try { draw(); } catch (e) { /* the next change tries again */ } });
    }).observe(document.body, { childList: true, subtree: true });
    draw();
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.upcAuthorisations = { version: VERSION, readRecord, rows: () => { const p = document.getElementById('RightHandPanel'); return p ? rows(p) : null; } };
})();
