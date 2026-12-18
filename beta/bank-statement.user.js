// ==UserScript==
// @name         UPC Billing: Bank statement (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.6.4
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/bank-statement.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/bank-statement.user.js
// @description  Finances > Bank statement (CH only for now): open a Starling statement PDF, add each insurer payment as a deposit on the insurer's profile (Direct Deposit, the bank date) and apply it to the invoices its remittance names, after confirming. The only place insurer money enters Halaxy.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Bank statement (CH, 10 and 11 Nov 2026). CH's rule: an insurer payment is recorded only once the bank statement
 * shows the money arrived. This is where that happens.
 *
 *  - The statement: a Starling Bank business statement PDF (layout from the September 2026 statement), read in the
 *    browser with pdf.js; nothing is uploaded (only the register below is kept). The parse is checked against the statement's running balance.
 *  - Insurer credits: money in whose details name an insurer (Bupa, AXA, WPA, Aviva and others), or name one of our
 *    unpaid insurer invoices (UPC-...). A transfer from the clinic's old account whose reference names an insurer counts
 *    as that insurer's (CH, 11 Nov 2026). Patients' invoices are not used.
 *  - Candidates: the insurer's unpaid invoices billed to it (Halaxy's Unpaid Invoices report, one request), dated on or
 *    before the credit. Remittances has already settled any excess, so their balances are what was paid.
 *  - Match, in this order: the invoice(s) whose number (UPC-...) is in the bank reference, if they add up to it (CH:
 *    a reused old reference doesn't fit, so it falls through to the rest); invoices sharing the same remittance (Remittances attaches it to every invoice it covers,
 *    with the comment "Insurer reference ...; remittance total ... over N invoices") that add up to it, preferring the
 *    one whose reference is the bank reference, then one dated within a few days of the payment (CH: the strongest
 *    sign; a remittance far from the bank date is offered to tick, not ticked); else one invoice whose balance is the credit; else any set of invoices
 *    that adds up to it. One answer is ticked; several are offered to choose from; none says so.
 *  - Record (after confirming; CH, 13 Nov 2026): each insurer payment becomes a Direct Deposit on the insurer's profile
 *    (the profile its invoices are billed to), dated the bank date, with the note "Bupa, bank 05-Oct-2026, ref 2455419,
 *    Starling statement 01-Oct-2026 to 31-Oct-2026" (core UPC.deposits.add, which checks it is listed). When a remittance
 *    put through Remittances names its invoices and they add up exactly, the deposit is applied to them (core
 *    UPC.deposits.apply, whole balances) and the remittance's copies on the invoices and the profile say so. Otherwise it
 *    waits on the profile and Remittances applies it when the remittance comes; after 10 days a task says it is waiting.
 *  - Never twice: a bank line already recorded the old way (Halaxy's Income report: payments straight onto invoices,
 *    dated 10 days before to 3 days after the bank date, adding up to it) is shown as "Already in Halaxy"; one whose
 *    deposit is on the profile (its note names the bank date) is shown as added or applied. A deposit of the same amount
 *    with no note (by hand) is shown to check.
 *  - Tasks for CH on what needs him: on the insurer's profile, or a general task when the profile isn't known.
 *  - Due: from the 15th, a blob on the menu item while last month's statement isn't in the register (once a day).
 *  - Register: each statement read leaves one Admin Note on the "Starling Bank (statements)" profile (period, balances,
 *    number of lines, a fingerprint, who read it and when, the insurer payments and what became of them), so a statement
 *    read again, or one overlapping it, is recognised.
 */
(() => {
  'use strict';
  if (window.__hxBankStatement) return;
  window.__hxBankStatement = true;

  const VERSION = '0.6.4';
  const ROUTE = 'upc-bank-statement';
  const MENU_CLS = 'upc-bank-menu';
  const ALLOWED = () => rule('bankStatement.people', ['Carl Healy']);
  const METHOD = 'Direct Deposit';
  const TASK_FOR = () => rule('bankStatement.taskFor', 'Carl Healy');
  const LOOK_BACK_MONTHS = 18;
  const NEAR_BEFORE = 3, NEAR_AFTER = 14;   // days the bank date may be before / after the remittance's date
  const USUAL_DAYS = 5;   // CH, 12 Nov 2026: Bupa (and AXA) almost always pay 2 days after the remittance date
  const MAX_AGE_DAYS = 120;   // invoices dated more than this before a payment are not matched to it
  // A payment recorded in Halaxy counts as this bank line's if dated up to this many days before the bank date (recorded
  // on the remittance's date, say) or after it.
  const RECORDED_BEFORE = 10, RECORDED_AFTER = 3;
  // A payment recorded by hand (no note naming its bank line) only counts if dated this close to the bank date: on it,
  // or on the remittance's date a few days before.
  const HAND_BEFORE = 5, HAND_AFTER = 1;
  // Bank lines before this were recorded the old way (payments straight onto invoices). Reading an older statement again
  // only fills in its register: a line not found as recorded is shown to check, never added as a deposit by Record all
  // (CH, 13 Nov 2026: going back over old statements must not count money twice).
  const CHANGEOVER = '2026-11-01';
  // Clinic settings (Script settings > Clinic settings; core's UPC.settings), with the defaults if core is older.
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const LINGER_DAYS = () => rule('bankStatement.lingerDays', 10);   // a deposit with no remittance this long after it reached the bank gets a task (CH, 13 Nov 2026)
  const REGISTER_ORG = '78812';   // the "Starling Bank (statements)" profile, which keeps a register of each statement read
  const PATIENT_METHODS = /^(card|online payment|discount|stripe|gift card|debt written off|cash)\b/i;   // not how insurers pay
  const PDFJS = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/';
  const INSURERS = [
    ['Bupa', /\bbupa\b/i], ['AXA', /\baxa\b/i], ['WPA', /\bwpa\b/i], ['Aviva', /\baviva\b/i], ['Vitality', /\bvitality\b/i],
    ['Cigna', /\bcigna\b/i], ['Simplyhealth', /\bsimply ?health\b/i], ['Allianz', /\ballianz\b/i], ['Healix', /\bhealix\b/i],
    ['Benenden', /\bbenenden\b/i], ['Westfield', /\bwestfield\b/i], ['Health Shield', /\bhealth ?shield\b/i],
  ];

  const U = () => window.UPC;
  const esc = (s) => U().esc(s);

  const fmt = (c) => U().money.fmt(c);
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const isoLabel = (iso) => { const [y, m, d] = iso.split('-'); return d + '-' + MON[Number(m) - 1] + '-' + y; };
  const isoMs = (iso) => { const [y, m, d] = iso.split('-').map(Number); return new Date(y, m - 1, d).getTime(); };
  const insurerOf = (text) => (INSURERS.find(([, re]) => re.test(String(text || ''))) || [])[0] || '';
  const refOf = (desc) => { const m = String(desc).match(/\(([^()]*)\)/g); return m ? m[m.length - 1].slice(1, -1).trim() : ''; };
  // Our invoice numbers in a bank reference ("UPC-" then digits, with or without the dash, or a space), as digits without leading zeros.
  const numbersIn = (text) => [...String(text || '').matchAll(/\bUPC[\s-]?0*(\d{2,})\b/gi)].map((m) => m[1]);
  const numberOf = (inv) => (String(inv || '').match(/UPC-?0*(\d+)/i) || [])[1] || '';
  const payerIsFunder = (payer, funder) => { const p = String(payer).toLowerCase(), f = String(funder).toLowerCase(); return !!p && !!f && (p.includes(f) || f.includes(p)); };

  // Who's signed in: the core library's check (Halaxy can fill the name in late, so it keeps looking for 20 seconds).
  const allowed = () => !!U() && U().user.is(ALLOWED());
  const whenAllowed = (fn) => U().user.whenAllowed(ALLOWED(), fn);

  // ------------------------------------------------------------------ reading the statement

  // Reads a Starling Bank business statement (PDF) from pdf.js text items. Layout (Sept 2026 statement):
  // columns DATE | TYPE | TRANSACTION | IN | OUT | ACCOUNT BALANCE; amounts like "£1234.56", right-aligned under IN / OUT /
  // ACCOUNT BALANCE; the balance is shown only on some rows; later pages repeat no header.
  function parseStarling(pages) {
    const money = (s) => { const m = String(s).replace(/,/g, '').match(/^(-)?£(\d+)\.(\d\d)$/); return m ? (m[1] ? -1 : 1) * (Number(m[2]) * 100 + Number(m[3])) : null; };
    let cols = null;
    const rows = [];
    let last = null;
    pages.forEach((items) => {
      const words = items.filter((it) => it.str && it.str.trim()).map((it) => ({ s: it.str.trim(), x: it.transform[4], r: it.transform[4] + (it.width || 0), y: Math.round(it.transform[5]) }));
      const lines = [];
      words.sort((a, b) => b.y - a.y || a.x - b.x).forEach((w) => {
        const l = lines.find((x) => Math.abs(x.y - w.y) <= 2);
        if (l) l.words.push(w); else lines.push({ y: w.y, words: [w] });
      });
      lines.forEach((l) => l.words.sort((a, b) => a.x - b.x));
      for (const l of lines) {
        const t = l.words.map((w) => w.s);
        if (t.includes('DATE') && t.includes('TRANSACTION') && t.includes('IN') && t.includes('OUT')) {
          const at = (s) => l.words.find((w) => w.s === s);
          cols = { type: at('TYPE') ? at('TYPE').x : 90, desc: at('TRANSACTION').x, in: at('IN').r, out: at('OUT').r, bal: at('ACCOUNT') ? at('ACCOUNT').r : at('OUT').r + 60 };
          continue;
        }
        if (!cols) continue;
        const first = l.words[0];
        const isDate = /^\d\d\/\d\d\/\d{4}$/.test(first.s) && first.x < cols.type;
        if (!isDate) {
          // a wrapped description line belongs to the row above
          const more = l.words.filter((w) => w.x >= cols.desc - 4 && w.r < cols.in - 30 && money(w.s) === null);
          if (last && more.length && more.length === l.words.length) last.desc += ' ' + more.map((w) => w.s).join(' ');
          continue;
        }
        const [d, m, yy] = first.s.split('/');
        const row = { date: yy + '-' + m + '-' + d, type: '', desc: '', in: null, out: null, balance: null };
        for (const w of l.words.slice(1)) {
          const v = money(w.s);
          if (v !== null) {
            const near = [['in', cols.in], ['out', cols.out], ['balance', cols.bal]].sort((a, b) => Math.abs(a[1] - w.r) - Math.abs(b[1] - w.r))[0][0];
            row[near] = v;
          } else if (w.x < cols.desc - 4) row.type += (row.type ? ' ' : '') + w.s;
          else row.desc += (row.desc ? ' ' : '') + w.s;
        }
        rows.push(row);
        last = row;
      }
    });
    return { rows, found: !!cols };
  }

  async function readStatement(file) {
    const lib = await U().load.script(PDFJS + 'pdf.min.js', 'pdfjsLib');
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = PDFJS + 'pdf.worker.min.js';
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    const pages = [];
    for (let i = 1; i <= doc.numPages; i++) pages.push((await (await doc.getPage(i)).getTextContent()).items);
    const st = statementFrom(pages);
    st.fp = await fingerprint(st.list);
    return st;
  }
  // Rows, insurer credits, and a check of the parse against the statement's running balance.
  function statementFrom(pages) {
    const { rows, found } = parseStarling(pages);
    if (!found || !rows.length) throw new (U().Error)('This doesn\'t look like a Starling statement (no DATE / TYPE / TRANSACTION / IN / OUT columns found).');
    let bal = null, bad = 0, checked = 0, opening = null, moved = 0;
    rows.forEach((r) => {
      moved += (r.in || 0) - (r.out || 0);
      if (bal !== null && r.balance !== null) { checked++; if (bal + (r.in || 0) - (r.out || 0) !== r.balance) bad++; }
      if (r.balance !== null && opening === null) opening = r.balance - moved;
      if (r.balance !== null) bal = r.balance; else if (bal !== null) bal += (r.in || 0) - (r.out || 0);
    });
    // Insurer credits, and credits naming one of our invoice numbers (kept only if it's an insurer invoice; see match).
    const credits = rows.filter((r) => r.in > 0 && (insurerOf(r.desc) || numbersIn(r.desc).length))
      .map((r) => ({ key: r.date + '|' + r.in + '|' + refOf(r.desc), date: r.date, insurer: insurerOf(r.desc), desc: r.desc, ref: refOf(r.desc), amount: r.in, numbers: numbersIn(r.desc) }));
    const dates = rows.map((r) => r.date).sort();
    return { rows: rows.length, from: dates[0], to: dates[dates.length - 1], checked, bad, credits, opening, closing: bal, list: rows };
  }

  // ------------------------------------------------------------------ matching

  // Every set of balances (pence) that adds up to `target`, smallest sets first, up to `max` answers.
  function subsets(items, target, max) {
    const out = [];
    const list = items.slice().sort((a, b) => b.balance - a.balance);
    const walk = (i, left, picked) => {
      if (out.length >= max * 4) return;
      if (left === 0) { out.push(picked.slice()); return; }
      if (i >= list.length || left < 0 || picked.length >= 12) return;
      for (let j = i; j < list.length; j++) {
        if (list[j].balance > left) continue;
        picked.push(list[j]); walk(j + 1, left - list[j].balance, picked); picked.pop();
        if (out.length >= max * 4) return;
      }
    };
    walk(0, target, []);
    return out.sort((a, b) => a.length - b.length).slice(0, max);
  }

  // The remittances attached to an invoice, as keys that are the same on every invoice one remittance covers. Remittances
  // attaches the remittance to each invoice with the comment "Insurer reference 2455419; remittance total £ 120.00 over
  // 3 invoices" (0.3.3; earlier versions wrote only the reference) and the title "Bupa remittance 05-Oct-2026".
  const attachments = new Map();   // invoice id -> [{ key, ref }] (this page only)
  const normRef = (s) => String(s || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  function remitKeys(rows) {
    const out = [];
    rows.forEach((row) => {
      const ref = (row.match(/insurer reference\s+([\w\/-]+)/i) || [])[1];
      const title = (row.match(/\b([A-Za-z]+ remittance(?: \d{4}-\d\d-\d\d| \d\d-[A-Za-z]{3}-\d{4})?)/) || [])[1];
      const file = (row.match(/\bpayment\b.*?([\w .()-]+\.pdf)\b/i) || [])[1];
      const key = ref ? 'reference ' + ref : title || (file && file.trim());
      // The remittance's payment date: from Remittances' comment ("payment date 28-Oct-2026", 0.3.6), else the date in
      // its title ("Bupa remittance 2026-10-08") or in a file name attached by hand ("2026-09-30.pdf").
      const toIso = (t) => {
        const iso = String(t || '').match(/(\d{4})-(\d\d)-(\d\d)/);
        if (iso) return iso[1] + '-' + iso[2] + '-' + iso[3];
        const hx = String(t || '').match(/(\d\d)-([A-Za-z]{3})-(\d{4})/);
        return hx && MON.indexOf(hx[2]) >= 0 ? hx[3] + '-' + String(MON.indexOf(hx[2]) + 1).padStart(2, '0') + '-' + hx[1] : '';
      };
      const date = toIso((row.match(/payment date\s+(\d\d-[A-Za-z]{3}-\d{4})/i) || [])[1]) || toIso(title) || toIso(file);
      // What the insurer paid on this invoice ("this invoice billed £ 170.00, paid £ 136.00", 0.3.6).
      const pm = row.match(/this invoice billed £\s?([\d,]+\.\d\d),\s*paid £\s?([\d,]+\.\d\d)/i);
      const paid = pm ? Math.round(parseFloat(pm[2].replace(/,/g, '')) * 100) : null;
      // Every invoice the remittance covers ("invoices UPC-38023, UPC-37981", Remittances 0.3.10), as digits.
      const im = row.match(/\binvoices\s+((?:UPC-?\d+(?:,\s*)?)+)/i);
      const numbers = im ? numbersIn(im[1]) : [];
      if (key && !out.some((x) => x.key === key)) out.push({ key, ref: ref || '', date, paid, numbers });
    });
    return out;
  }
  const orgOfInvoice = new Map();   // invoice id -> the profile it is billed to (its Bill To), this page only
  async function remittancesOf(inv) {
    if (!attachments.has(inv.id)) {
      const full = await U().invoice.fetch(inv.id);
      if (full.billToOrgId) { orgOfInvoice.set(inv.id, full.billToOrgId); U().deposits.rememberOrg(full.billToOrgId, full.billToName, inv.insurer); }
      attachments.set(inv.id, remitKeys(full.attachments));
    }
    return attachments.get(inv.id);
  }

  async function match(statement, say) {
    say('Reading Halaxy\'s Unpaid Invoices report...');
    const from = new Date(); from.setMonth(from.getMonth() - LOOK_BACK_MONTHS);
    const lines = await U().reports.unpaidLines(U().dayLabel(from.getTime()));
    const byId = new Map();
    lines.forEach((l) => {
      if (!l.invoiceId || !payerIsFunder(l.payer, l.funder) || /self.?fund/i.test(l.funder)) return;
      if (!byId.has(l.invoiceId)) byId.set(l.invoiceId, { id: String(l.invoiceId), number: l.invoice, when: U().parseDay(l.date), insurer: insurerOf(l.funder + ' ' + l.payer) || l.funder, balance: l.balance, status: l.invoiceStatus });
    });
    const open = [...byId.values()].filter((i) => i.balance > 0 && i.when !== null);
    // Payments already recorded in Halaxy around the statement's dates (Halaxy's Income report, one request), so a
    // bank line recorded by hand or on another PC shows as already recorded, not matched again (CH, 12 Nov 2026).
    let pays = [];
    say('Reading the payments recorded in Halaxy...');
    try {
      const day = 86400e3;
      pays = (await U().reports.paymentLines(U().dayLabel(isoMs(statement.from) - RECORDED_BEFORE * day - 3 * day), U().dayLabel(isoMs(statement.to) + RECORDED_AFTER * day)))
        .filter((p) => !PATIENT_METHODS.test(p.method) && U().parseDay(p.date) !== null)
        .map((p, k) => ({ k, invoiceId: p.invoiceId, number: p.invoice, amount: p.amount, method: p.method, date: p.date, when: U().parseDay(p.date),
          insurer: payerIsFunder(p.payer, p.funder) ? insurerOf(p.funder + ' ' + p.payer) || p.funder : '' }));
    } catch (e) {
      state.warn = 'Couldn\'t check which payments are already recorded in Halaxy (' + (e.message || e) + '), so check each one before recording.';
      if (/has changed/.test(e.message || '')) document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'bank-statement.user.js', message: e.message }) }));
    }
    const usedPay = new Set();
    // Which bank line a recorded payment belongs to, from its note on the invoice: Bank statement writes "Bupa, bank
    // 05-Oct-2026, ref 2455419" (the payment row reads "Direct Deposit (<note>)"). { bank, ref }, or null when the
    // payment has no such note (recorded by hand). Read only for payments that look like a match.
    const notes = new Map();   // invoice id -> its payment rows
    const bankOf = async (p) => {
      if (!p.invoiceId) return null;
      if (!notes.has(p.invoiceId)) { let rows = []; try { rows = (await U().invoice.fetch(p.invoiceId)).paymentRows || []; } catch (e) { rows = []; } notes.set(p.invoiceId, rows); }
      // A payment made by applying a deposit ("Direct Deposit deposit paid on 30-Oct-2026"): the deposit is the record
      // of its bank line, so it is never taken as an old-style payment.
      const amt0 = fmt(p.amount).replace(/^£\s*/, '');
      if (notes.get(p.invoiceId).some((t) => /deposit paid on/i.test(t) && (t.includes(p.date) || t.includes(amt0)))) return { deposit: true };
      const rows = notes.get(p.invoiceId).map((t) => { const m = t.match(/\bbank (\d\d-[A-Za-z]{3}-\d{4})(?:, ref ([^)]*))?/i); return { t, bank: m ? m[1] : '', ref: m && m[2] ? m[2].trim() : '' }; });
      const amt = fmt(p.amount).replace(/^£\s*/, '');
      let mine = rows.filter((r) => r.t.includes(p.date) && r.t.includes(amt));
      if (!mine.length) mine = rows.filter((r) => r.t.includes(p.date));
      if (!mine.length && rows.length === 1) mine = rows;
      const tags = [...new Set(mine.map((r) => r.bank + '|' + r.ref))];
      if (tags.length !== 1 || !mine[0].bank) return null;
      return { bank: mine[0].bank, ref: mine[0].ref };
    };
    const belongs = (tag, c) => tag.bank === isoLabel(c.date) && (!tag.ref || !c.ref || normRef(tag.ref) === normRef(c.ref));
    // The payments that look like this bank line already recorded: our invoice numbers in the bank reference, or the
    // insurer's payments dated from RECORDED_BEFORE days before to RECORDED_AFTER days after it that add up to it (one
    // day's payments first, the nearest day first; else the only set that adds up). `skip`: payments known to be another
    // bank line's.
    const candidateFor = (c, sameDay, skip) => {
      const free = pays.filter((p) => !usedPay.has(p.k) && !skip.has(p.k));
      if (c.numbers.length) {
        const named = free.filter((p) => c.numbers.includes(numberOf(p.number)));
        if (named.length && named.reduce((t, p) => t + p.amount, 0) === c.amount) return named;
      }
      if (!c.insurer) return null;
      const gap = (p) => Math.round((isoMs(c.date) - p.when) / 86400e3);
      const pool = free.filter((p) => p.insurer === c.insurer && (sameDay ? gap(p) === 0 : gap(p) >= -RECORDED_AFTER && gap(p) <= RECORDED_BEFORE))
        .sort((x, y) => Math.abs(gap(x)) - Math.abs(gap(y)) || gap(x) - gap(y));
      const days = [...new Set(pool.map((p) => p.date))];
      for (const d of days) { const g = pool.filter((p) => p.date === d); if (g.reduce((t, p) => t + p.amount, 0) === c.amount) return g; }
      const sets = subsets(pool.slice(0, 12).map((p) => Object.assign({}, p, { balance: p.amount })), c.amount, 2);
      return sets.length === 1 ? sets[0] : null;
    };
    // A candidate, checked against the payments' notes: every payment's note names this bank line (sure); a payment
    // whose note names another bank line is set aside and it looks again; payments with no note (by hand) are taken
    // only if dated close to the bank date (HAND_BEFORE / HAND_AFTER days), and then checked for clashes below.
    const recordedFor = async (c, sameDay) => {
      const skip = new Set();
      for (let tries = 0; tries < 6; tries++) {
        const cand = candidateFor(c, sameDay, skip);
        if (!cand) return null;
        let elsewhere = false, hand = false;
        for (const p of cand) {
          if (p.tag === undefined) p.tag = await bankOf(p);
          if (p.tag && (p.tag.deposit || !belongs(p.tag, c))) { skip.add(p.k); elsewhere = true; }
          else if (!p.tag) hand = true;
        }
        if (elsewhere) continue;
        if (hand) {
          const gap = (p) => Math.round((isoMs(c.date) - p.when) / 86400e3);
          if (cand.some((p) => !p.tag && (gap(p) > HAND_BEFORE || gap(p) < -HAND_AFTER))) return null;
        }
        return { list: cand, hand };
      }
      return null;
    };
    // Payments dated the bank date are settled first, for every bank line, then the rest of the window: so a payment
    // recorded on its own bank date is never taken by a neighbouring line of the same amount.
    const recorded = new Map();
    const lines0 = statement.credits.slice().sort((a, b) => a.date.localeCompare(b.date));
    for (const sameDay of [true, false]) {
      for (const c of lines0) {
        if (recorded.has(c.key)) continue;
        if (!sameDay) say('Checking what is already recorded in Halaxy...');
        const rec = await recordedFor(c, sameDay);
        if (rec) { rec.list.forEach((p) => usedPay.add(p.k)); recorded.set(c.key, rec); }
      }
    }
    // A match made only from payments recorded by hand (no note) is not certain when another bank line could be the
    // same payment: one on this statement from the same insurer for the same amount, dated close to those payments and
    // not itself recorded for sure; or one on last month's statement (a payment dated before this statement starts).
    // Neither is marked; both say to check which is recorded (CH, 12 Nov 2026).
    const doubt = new Map();   // credit key -> text
    recorded.forEach((rec, key) => {
      if (!rec.hand) return;
      const c = statement.credits.find((x) => x.key === key);
      const near = (d) => rec.list.some((p) => { const g = Math.round((isoMs(d.date) - p.when) / 86400e3); return g <= HAND_BEFORE && g >= -HAND_AFTER; });
      const rivals = statement.credits.filter((d) => d.key !== key && d.insurer === c.insurer && d.amount === c.amount && near(d) && !(recorded.has(d.key) && !recorded.get(d.key).hand));
      const early = rec.list.some((p) => p.when < isoMs(statement.from));
      if (!rivals.length && !early) return;
      const what = rec.list.map((p) => p.number + ' ' + fmt(p.amount) + ' (' + p.date + ')').join(', ');
      const why = rivals.length ? 'recorded by hand in Halaxy: ' + what + ', but ' + (rivals.length === 1 ? 'the ' + isoLabel(rivals[0].date) + ' payment' : rivals.length + ' other payments') + ' of the same amount could be that one too: check which is recorded'
        : 'recorded by hand in Halaxy: ' + what + ', dated before this statement starts, so it may be last month\'s payment: check';
      doubt.set(key, why);
      rivals.forEach((d) => { if (!doubt.has(d.key)) doubt.set(d.key, 'the ' + isoLabel(c.date) + ' payment of the same amount may be the one recorded by hand in Halaxy (' + what + '): check which is recorded'); });
    });
    doubt.forEach((t, key) => recorded.delete(key));

    // The insurer's profile in Halaxy, where the deposit goes: the profile the matched invoices are billed to; else the
    // one profile known for the insurer (seen on its invoices); else the profile of one of its unpaid invoices.
    const orgByInsurer = new Map();
    const orgFor = async (r) => {
      const set = r.remit && r.options.length === 1 ? r.options[0] : null;
      if (set) {
        const ids = [...new Set(set.map((i) => orgOfInvoice.get(i.id)).filter(Boolean))];
        if (ids.length === 1) return { id: ids[0] };
        if (ids.length > 1) return { why: 'its invoices are billed to different profiles' };
      }
      if (orgByInsurer.has(r.insurer)) return orgByInsurer.get(r.insurer);
      // The profiles every PC has seen (shared note, read at most every 10 minutes), as well as this PC's.
      if (U().deposits.shared) { try { await U().deposits.shared().read(10 * 60e3); } catch (e) { /* this PC's list still applies */ } }
      let known = U().deposits.orgsFor(r.insurer);
      if (!known.length) {
        const one = open.find((i) => i.insurer === r.insurer);
        if (one) {
          try {
            const inv = await U().invoice.fetch(one.id);
            if (inv.billToOrgId) { U().deposits.rememberOrg(inv.billToOrgId, inv.billToName, r.insurer); known = [inv.billToOrgId]; }
          } catch (e) { /* said below */ }
        }
      }
      const found = known.length === 1 ? { id: known[0] } : { why: known.length ? 'more than one ' + r.insurer + ' profile is in use' : 'no ' + r.insurer + ' invoice to find it from' };
      orgByInsurer.set(r.insurer, found);
      return found;
    };
    // This bank line's deposit on the profile: the one whose note names its bank date (and reference), as Bank
    // statement writes it; or a deposit of the same amount added by hand near the bank date (to check).
    const depLists = new Map(), usedDep = new Set();
    const depositFor = async (r, orgId) => {
      if (!depLists.has(orgId)) depLists.set(orgId, await U().deposits.list(orgId));
      const same = depLists.get(orgId).filter((d) => d.amount === r.amount && !usedDep.has(d.id));
      for (const d of same) if (d.note === undefined) Object.assign(d, await U().deposits.details(d.id));
      const own = same.filter((d) => d.note.includes('bank ' + isoLabel(r.date)) && (!r.ref || d.note.includes('ref ' + r.ref)));
      if (own.length) { usedDep.add(own[0].id); return { own: own[0] }; }
      const hand = same.filter((d) => !/\bbank \d\d-[A-Za-z]{3}-\d{4}/.test(d.note) && Math.abs((U().parseDay(d.date || d.day) || 0) - isoMs(r.date)) <= HAND_BEFORE * 86400e3);
      return hand.length ? { hand } : {};
    };

    const used = new Set();
    const results = [];
    const credits = statement.credits.slice().sort((a, b) => a.date.localeCompare(b.date));
    let n = 0;
    for (const c of credits) {
      n++;
      const r = Object.assign({}, c, { state: 'none', options: [], remit: false });
      // 0. The bank reference names our invoice(s) and they add up to the payment. A named invoice that doesn't fit (an
      //    old reference reused, CH 11 Nov 2026) is set aside and the payment matched by amount and date as usual.
      const named = c.numbers.map((n) => open.find((i) => numberOf(i.number) === n && !used.has(i.id))).filter(Boolean);
      const namedFits = named.length === c.numbers.length && named.length && named.reduce((t, i) => t + i.balance, 0) === c.amount &&
        named.every((i) => i.when <= isoMs(c.date) + 86400e3) && (!c.insurer || named.every((i) => i.insurer === c.insurer));
      if (!c.insurer && namedFits) r.insurer = named[0].insurer;
      // Already recorded in Halaxy the old way (payments straight onto invoices, by hand or by Bank statement before
      // 0.2.0): nothing more to do, and no deposit is added for it (CH, 13 Nov 2026: never counted twice).
      const rec = recorded.get(c.key) && recorded.get(c.key).list;
      if (rec && (r.insurer || rec.some((p) => p.insurer))) {
        if (!r.insurer) r.insurer = (rec.find((p) => p.insurer) || {}).insurer;
        const dates = [...new Set(rec.map((p) => p.date))], methods = [...new Set(rec.map((p) => p.method))];
        r.state = 'recorded';
        r.invoices = rec.map((p) => ({ id: p.invoiceId, number: p.number, amount: p.amount }));
        r.how = 'already recorded in Halaxy: ' + methods.join(', ') + ', ' + dates.join(', ') + (recorded.get(c.key).hand ? ' (by hand)' : ' (its note names this payment)');
        results.push(r);
        continue;
      }
      if (!r.insurer) continue;   // names an invoice that isn't an unpaid insurer invoice (a patient paying, say): not ours here
      results.push(r);
      if (doubt.has(c.key)) { r.state = 'check'; r.how = doubt.get(c.key); continue; }
      say('Matching ' + r.insurer + ' ' + fmt(c.amount) + ' (' + n + ' of ' + credits.length + ')...');
      if (namedFits) {
        r.state = 'matched'; r.options = [named];
        r.how = 'Invoice number' + (named.length === 1 ? '' : 's') + ' in the bank reference';
      } else {
        const setAside = c.numbers.length ? 'Bank reference names ' + (String(c.desc).match(/\bUPC[\s-]?\d{2,}\b/gi) || []).join(', ') + ' (paid already, or another amount). ' : '';
        // Only invoices dated in the few months before the payment: an older unpaid invoice that happens to add up is
        // not evidence (CH, 12 Nov 2026: once a payment's own invoices are paid, it reached further back).
        const cand = open.filter((i) => i.insurer === c.insurer && !used.has(i.id) && i.when <= isoMs(c.date) + 86400e3 && i.when >= isoMs(c.date) - MAX_AGE_DAYS * 86400e3).sort((a, b) => b.when - a.when);
        // 1. The invoices covered by one remittance (Remittances attaches the same PDF to each) that add up to it: the
        //    strongest evidence. 2. One invoice for the whole amount. 3. Any set of invoices that adds up to it.
        const recent = cand.slice(0, 30);
        const groups = new Map();   // key -> { ref, list }
        for (const i of recent) {
          let keys = [];
          try { keys = await remittancesOf(i); } catch (e) { keys = []; }
          keys.forEach((k) => { if (!groups.has(k.key)) groups.set(k.key, { key: k.key, ref: k.ref, date: k.date, numbers: k.numbers, list: [], paid: [] }); groups.get(k.key).list.push(i); groups.get(k.key).paid.push(k.paid); });
        }
        // A remittance that lists its invoices gathers all of them, even one outside the recent invoices looked at.
        for (const g of groups.values()) {
          if (!g.numbers || !g.numbers.length) continue;
          open.filter((i) => i.insurer === c.insurer && !used.has(i.id) && g.numbers.includes(numberOf(i.number)) && !g.list.includes(i)).forEach((i) => { g.list.push(i); g.paid.push(null); });
        }
        for (const g of groups.values()) for (const i of g.list) if (!orgOfInvoice.has(i.id)) { try { await remittancesOf(i); } catch (e) { /* no profile: checked when recording */ } }
        const target = c.amount;
        let byRemit = [...groups.values()].filter((g) => g.list.reduce((t, i) => t + i.balance, 0) === target);
        // The remittance says these invoices were paid this amount, but Halaxy still shows more on them: the excess has
        // not been moved to the patient yet (a remittance attached by hand, before Remittances).
        const notMoved = !byRemit.length ? [...groups.values()].filter((g) => g.paid.every((x) => x !== null) && g.paid.reduce((t, x) => t + x, 0) === target) : [];
        // The bank reference being the remittance's own reference settles it. Otherwise the payment usually reaches the
        // bank within a few days of the remittance's date (CH, 11 Nov 2026): a remittance in that window is preferred,
        // and one far from it is only offered, not ticked.
        byRemit.forEach((g) => { g.gap = g.date ? Math.round((isoMs(c.date) - isoMs(g.date)) / 86400e3) : null; g.near = g.gap !== null && g.gap >= -NEAR_BEFORE && g.gap <= NEAR_AFTER; });
        const sameRef = byRemit.filter((g) => g.ref && c.ref && normRef(c.ref).includes(normRef(g.ref)));
        const near = byRemit.filter((g) => g.near);
        const usual = byRemit.filter((g) => g.gap !== null && g.gap >= 0 && g.gap <= USUAL_DAYS);   // Bupa and AXA: usually 2 days after
        if (sameRef.length === 1) byRemit = sameRef;
        else if (near.length === 1) byRemit = near;
        else if (usual.length === 1) byRemit = usual;
        const dated = (g) => g.date ? ', ' + isoLabel(g.date) : '';
        const named = (g) => 'Remittance ' + String(g.key).replace(/^reference /, 'ref ');
        const single = cand.filter((i) => i.balance === target);
        if (byRemit.length === 1) {
          const g = byRemit[0];
          const sure = sameRef.length === 1 || g.near || !g.date;
          r.state = sure ? 'matched' : 'choose';
          r.how = named(g) + dated(g) + (sameRef.length === 1 ? ' (same reference as the bank)' : sure ? '' : ': check the date');
          r.options = [g.list]; r.remit = true; r.remits = [g];
        } else if (byRemit.length > 1) { r.state = 'choose'; r.how = 'Several remittances match'; r.options = byRemit.map((g) => g.list); r.labels = byRemit.map((g) => named(g) + dated(g)); r.remit = true; r.remits = byRemit; }
        // Amount alone is weak evidence (£ 40.00 fits many invoices), and without a remittance the deposit is only added,
        // not applied (CH, 13 Nov 2026): these are shown as the invoices it may be for.
        else if (single.length === 1) { r.how = 'One invoice for the full amount; no remittance read for it'; r.options = [single]; }
        else {
          const sets = single.length > 1 ? single.map((i) => [i]) : subsets(recent.slice(0, 24), target, 4);
          if (sets.length === 1) { r.how = 'Unpaid ' + c.insurer + ' invoices adding up to it; no remittance read for them'; r.options = sets; }
          else if (sets.length) { r.how = 'Several sets of invoices add up to it'; r.options = sets; }
          else if (notMoved.length === 1) {
            const g = notMoved[0];
            r.how = named(g) + ' paid this on ' + g.list.map((i) => i.number).join(', ') + '; Halaxy still shows ' +
              fmt(g.list.reduce((t, i) => t + i.balance, 0)) + ': move the excess in Remittances';
          } else r.how = 'No unpaid ' + c.insurer + ' invoices add up to it';
        }
        if (setAside) r.how = setAside + (r.how || '');
      }
      // The deposit, on the insurer's profile.
      const org = await orgFor(r);
      r.org = org.id || null;
      if (!r.org) { r.state = 'noorg'; r.how = 'Couldn\'t tell which ' + r.insurer + ' profile in Halaxy this goes on (' + org.why + ')'; r.pick = null; continue; }
      let dep = {};
      try { dep = await depositFor(r, r.org); } catch (e) { r.state = 'check'; r.how = 'Couldn\'t read the deposits on the ' + r.insurer + ' profile: ' + (e.message || e); r.pick = null; continue; }
      const withRemit = r.remit && (r.state === 'matched' || r.state === 'choose');
      if (dep.own) {
        r.deposit = dep.own;
        if (dep.own.balance === 0) { r.state = 'applied'; r.pick = null; continue; }
        if (dep.own.balance !== dep.own.amount) { r.state = 'check'; r.how = 'its deposit (' + fmt(dep.own.amount) + ') is partly applied, ' + fmt(dep.own.balance) + ' left: check it on the ' + r.insurer + ' profile'; r.pick = null; continue; }
        if (!withRemit) { r.state = 'waiting'; r.pick = null; continue; }
        if (r.state === 'matched') r.state = 'apply';
      } else if (dep.hand) {
        r.state = 'check'; r.pick = null;
        r.how = 'a ' + fmt(r.amount) + ' deposit with no bank note is already on the ' + r.insurer + ' profile (' + dep.hand.map((d) => d.date || isoLabel(d.day)).join(', ') + '), perhaps added by hand: check whether it is this payment';
        continue;
      } else if (r.date < CHANGEOVER) {
        r.old = r.state; r.state = 'old';
        r.pick = r.old === 'matched' ? 0 : r.old === 'choose' ? null : null;
        continue;
      } else if (!withRemit) r.state = 'deposit';
      if (r.state === 'matched' || r.state === 'apply') r.options[0].forEach((i) => used.add(i.id));
      r.pick = r.state === 'matched' || r.state === 'apply' ? 0 : null;
    }
    return results;
  }

  // ------------------------------------------------------------------ recording

  // The deposit's note: the bank line it came from (Bank statement finds its own deposits by this).
  const noteFor = (r, st) => r.insurer + ', bank ' + isoLabel(r.date) + (r.ref ? ', ref ' + r.ref : '') + (st ? ', Starling statement ' + isoLabel(st.from) + ' to ' + isoLabel(st.to) : '');
  const today = () => U().dayLabel(Date.now());

  // Adds the bank line's deposit on the insurer's profile, and applies it when a remittance names its invoices. The
  // money is in the bank, so the deposit is added even when the invoices have changed; it is then left to apply.
  async function record(r, say) {
    const set = r.pick !== null && r.pick !== undefined ? r.options[r.pick] : null;
    const applyTo = r.remit && set ? set : null;
    let why = '';
    if (applyTo) {
      const total = applyTo.reduce((t, i) => t + i.balance, 0);
      if (total !== r.amount) why = 'the invoices add up to ' + fmt(total) + ', not ' + fmt(r.amount);
      for (const i of applyTo) {
        if (why) break;
        say('Checking ' + i.number + '...');
        const inv = await U().invoice.fetch(i.id);
        if (inv.outstanding !== i.balance) why = i.number + ' now shows ' + (inv.outstanding === null || inv.outstanding === 0 ? 'nothing' : fmt(inv.outstanding)) + ' outstanding, not ' + fmt(i.balance);
        else if (inv.billToOrgId && inv.billToOrgId !== r.org) why = i.number + ' is billed to another profile';
      }
    }
    if (!r.deposit) {
      // Its deposit added meanwhile (on another PC, or opened again with View): found by its note, not added twice.
      const same = (await U().deposits.list(r.org)).filter((d) => d.amount === r.amount);
      for (const d of same) {
        if (d.note === undefined) Object.assign(d, await U().deposits.details(d.id));
        if (d.note.includes('bank ' + isoLabel(r.date)) && (!r.ref || d.note.includes('ref ' + r.ref))) { r.deposit = d; say('The deposit is on the profile already.'); break; }
      }
    }
    if (!r.deposit) {
      say('Adding the ' + r.insurer + ' deposit of ' + fmt(r.amount) + ' (bank ' + isoLabel(r.date) + ')...');
      r.deposit = await U().deposits.add(r.org, { method: METHOD, date: isoLabel(r.date), amount: r.amount, note: noteFor(r, state.statement) });
      r.added = true;
    }
    r.state = 'waiting';
    if (!applyTo) return;
    if (why) {
      r.error = 'Deposit added, not applied: ' + why + '.';
      await taskFor(r, r.insurer + ' deposit ' + isoLabel(r.date) + ' ' + fmt(r.amount) + ': not applied, please check',
        ['The deposit from the bank (' + isoLabel(r.date) + (r.ref ? ', ref ' + r.ref : '') + ') is on the profile, but Bank statement did not apply it to ' + applyTo.map((i) => i.number).join(', ') + ': ' + why + '.', 'Check the invoices and apply the deposit by hand.']);
      return;
    }
    say('Applying it to ' + applyTo.map((i) => i.number).join(', ') + '...');
    try { await U().deposits.apply(r.org, r.deposit.id, applyTo.map((i) => i.id), r.amount); }
    catch (e) {
      r.state = 'apply';   // Apply again once it is put right
      r.error = 'Deposit ' + (r.added ? 'added' : 'there') + ', not applied: ' + (e.message || e);
      await taskFor(r, r.insurer + ' deposit ' + isoLabel(r.date) + ' ' + fmt(r.amount) + ': applying it stopped, please check',
        ['Applying the deposit from the bank (' + isoLabel(r.date) + ') to ' + applyTo.map((i) => i.number).join(', ') + ' stopped: ' + (e.message || e), 'Check the profile\'s deposits and the invoices.']);
      return;
    }
    r.state = 'applied'; r.applied = Date.now();
    r.invoices = applyTo.map((i) => ({ id: i.id, number: i.number, amount: i.balance }));
    // The remittance's copies say which deposit paid them: on each invoice and on the profile (not essential).
    const g = r.remits && r.remits[r.pick];
    const text = 'deposit ' + fmt(r.amount) + ' from the bank ' + isoLabel(r.date) + ', applied ' + today();
    const ours = (title, comments) => g && ((g.ref && comments.includes('Insurer reference ' + g.ref)) || (!g.ref && title.startsWith(g.key)));
    for (const i of applyTo) {
      try {
        const inv = await U().invoice.fetch(i.id);
        for (const at of inv.attachmentList.filter((a) => a.editUrl && ours(a.title, a.comments))) await U().files.updateAttachment(i.id, at.editUrl, { append: text });
      } catch (e) { say('The deposit is applied, but the remittance on ' + i.number + ' does not say so yet (' + (e.message || e) + ').', true); }
    }
    try {
      if (g) for (const f of await U().orgFiles.find(r.org, (d) => ours(d.title, d.comments), g.ref || r.insurer + ' remittance')) await U().orgFiles.update(f.id, { append: text });
    } catch (e) { say('The deposit is applied, but the remittance on the profile does not say so yet (' + (e.message || e) + ').', true); }
  }

  // A task for CH: on the insurer's profile, or a general one when the profile isn't known.
  async function taskFor(r, title, comment) {
    const task = { title, assignee: TASK_FOR(), priority: 3, due: today(), by: 'Bank statement', comment };
    try {
      if (r.org) await U().tasks.addToOrganisation(r.org, task);
      else await U().tasks.addGeneral(task);
      r.tasked = true;
      return true;
    } catch (e) { r.error = (r.error ? r.error + ' ' : '') + 'The task could not be added (' + (e.message || e) + ').'; return false; }
  }
  const checkTask = (r) => taskFor(r, 'Bank statement: ' + r.insurer + ' ' + fmt(r.amount) + ' (' + isoLabel(r.date) + ') needs checking',
    ['The ' + r.insurer + ' payment of ' + fmt(r.amount) + ' (bank ' + isoLabel(r.date) + (r.ref ? ', ref ' + r.ref : '') + ', ' + r.desc + ') was not recorded: ' + r.how + '.',
      'Record it by hand once checked' + (r.org ? ', as a Direct Deposit on this profile.' : ', as a Direct Deposit on the insurer\'s profile.')]);

  // ------------------------------------------------------------------ the statement register

  // Each statement read leaves one small record on the "Starling Bank (statements)" profile (CH, 13 Nov 2026): its
  // period, balances, number of lines and fingerprint, who read it and when, and each insurer payment and what became
  // of it. Nothing else from the statement. A statement read again (or one overlapping it) is recognised from it.
  const outcome = (r) => ({ recorded: 'already recorded in Halaxy', applied: 'deposit applied' + (r.invoices ? ' to ' + r.invoices.map((i) => i.number).join(', ') : ''),
    waiting: 'deposit added, waiting for the remittance', old: 'before the switch to deposits, not found as recorded: to check', deposit: 'not recorded yet', matched: 'not recorded yet', choose: 'not recorded yet', apply: 'deposit not applied yet',
    check: 'needs checking' + (r.tasked ? ' (task added)' : ''), noorg: 'insurer profile not known' + (r.tasked ? ' (task added)' : ''), none: 'not recorded' }[r.state] || r.state);
  const lineOf = (r) => isoLabel(r.date) + ' ' + r.insurer + ' ' + fmt(r.amount) + (r.ref ? ' ref ' + r.ref : '') + ': ' + outcome(r);
  const spanOf = (t) => { const m = String(t || '').match(/(\d{4}-\d\d-\d\d) to (\d{4}-\d\d-\d\d)/); return m ? [m[1], m[2]] : null; };
  async function fingerprint(rows) {
    const text = rows.map((r) => [r.date, r.type, r.desc, r.in, r.out, r.balance].join('|')).join('\n');
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return [...new Uint8Array(buf)].slice(0, 8).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // The register entries are Admin Notes on the Starling Bank profile (CH, 14 Nov 2026: lighter than a PDF file; one
  // request reads them all, and Halaxy records who wrote each and when). The first line names the statement.
  const registerNotes = async () => (await U().adminNotes.list('organisation', REGISTER_ORG)).filter((n) => /^starling statement \d{4}-\d\d-\d\d to \d{4}-\d\d-\d\d/i.test(n.text))
    .map((n) => Object.assign(n, { title: n.text.split('\n')[0] }));
  // The entries whose period overlaps this statement's.
  async function registersFor(st) {
    return (await registerNotes()).filter((n) => { const sp = spanOf(n.title); return sp && sp[0] <= st.to && sp[1] >= st.from; });
  }
  // The same insurer payments again, as the script reads them back for View (CH, 9 Dec 2026: the statement itself is
  // not stored; nothing else from it is kept).
  const DATA_V = 1;
  const dataLine = (st, results) => {
    const keys = new Set(results.map((r) => r.key));
    const credits = (st.credits || []).filter((c) => keys.has(c.key)).map((c) => ({ key: c.key, date: c.date, insurer: c.insurer, desc: c.desc, ref: c.ref, amount: c.amount, numbers: c.numbers }));
    return 'data ' + JSON.stringify({ v: DATA_V, from: st.from, to: st.to, rows: st.rows, checked: st.checked, bad: st.bad, opening: st.opening, closing: st.closing, fp: st.fp, credits });
  };
  const dataOf = (text) => {
    const line = String(text || '').split('\n').reverse().find((l) => l.startsWith('data '));
    try { const d = line ? JSON.parse(line.slice(5)) : null; return d && d.v === DATA_V && Array.isArray(d.credits) ? d : null; } catch (e) { return null; }
  };
  const paymentsBlock = (results) => 'Insurer payments (only these are kept here):\n' + (results.length ? results.map(lineOf).join('\n') : 'None');
  const firstRead = (text) => (String(text || '').match(/^First read (.+)$/m) || [])[1];
  // Writes (or updates) this statement's register entry.
  async function writeRegister(st, results) {
    const me = U().user.name(ALLOWED()) || 'unknown';
    const text = ['Starling statement ' + st.from + ' to ' + st.to, 'Fingerprint ' + st.fp,
      st.rows + ' transactions; opening ' + fmt(st.opening) + ', closing ' + fmt(st.closing),
      'First read ' + (firstRead(state.register && state.register.text) || today() + ' by ' + me),
      'Last run ' + today() + ' by ' + me + ' (Bank statement ' + VERSION + ')', paymentsBlock(results), dataLine(st, results)].join('\n');
    const n = state.register ? await U().adminNotes.update('organisation', REGISTER_ORG, state.register.id, text) : await U().adminNotes.add('organisation', REGISTER_ORG, text);
    state.register = Object.assign(n, { title: n.text.split('\n')[0] });
    loadList();
    recheckDue();
  }

  // ------------------------------------------------------------------ last month's statement still to read

  // From the 15th, a blob on the menu item while last month's statement isn't in the register (CH, 13 Nov 2026);
  // before the 15th, the month before that. Checked at most once a day, in the visible tab, shared across tabs.
  const KEY = 'upc-bank:';
  const store = { get: (k, d) => U().storage(KEY).get(k, d), set: (k, v) => U().storage(KEY).set(k, v) };
  const DUE_FROM_DAY = () => rule('bankStatement.dueFromDay', 15);
  const monthDue = (now) => { const d = new Date(now); const back = d.getDate() >= DUE_FROM_DAY() ? 1 : 2; const m = new Date(d.getFullYear(), d.getMonth() - back, 1); return m.getFullYear() + '-' + String(m.getMonth() + 1).padStart(2, '0'); };
  const monthName = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5) - 1, 1).toLocaleString('en-GB', { month: 'long', year: 'numeric' });
  // A register covers a month when its statement starts by the month's end and runs to its last week or later.
  const covers = (sp, ym) => {
    const last = new Date(+ym.slice(0, 4), +ym.slice(5), 0);
    const iso = (d) => d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
    return !!sp && sp[0] <= iso(last) && sp[1] >= iso(new Date(last.getTime() - 7 * 86400e3));
  };
  async function checkDue() {
    try { await keptShared().pull(keptStore(), 0); } catch (e) { /* the count from this PC's copy */ }
    const ym = monthDue(Date.now());
    const spans = (await registerNotes()).map((n) => spanOf(n.title)).filter(Boolean);
    store.set('due', { at: Date.now(), month: ym, missing: !spans.some((sp) => covers(sp, ym)) });
    paintBadge();
  }
  async function refreshDue() {
    if (!allowed() || !U().background.ok()) return;
    const last = store.get('due', null);
    if (last && last.month === monthDue(Date.now()) && !U().background.due(last.at, 24 * 3600e3)) return;
    try { await checkDue(); } catch (e) { console.warn('[UPC bank statement]', e); }
  }
  function recheckDue() { checkDue().catch(() => {}); }
  function paintBadge() {
    const a = document.querySelector('a.' + MENU_CLS);
    if (!a) return;
    const due = store.get('due', null);
    const missingNow = !!(due && due.missing && due.month === monthDue(Date.now()));
    // Payments still to do on the statements read (CH, 10 Dec 2026: pending actions count towards the area).
    const items = keptNow().items;
    const pend = Object.keys(items).map((k) => [k, pendingOf(items[k].rows).length]).filter(([, n]) => n);
    const count = (missingNow ? 1 : 0) + pend.reduce((t, [, n]) => t + n, 0);
    const span = (k) => k.split('_').map(isoLabel).join(' to ');
    const rows = (missingNow ? [monthName(due.month) + '\'s statement to read'] : []).concat(pend.map(([k, n]) => n + ' payment' + (n === 1 ? '' : 's') + ' to finish on the statement ' + span(k)));
    if (U().todo) U().todo.publish('bank-statement', { title: 'Bank statement', cls: MENU_CLS, href: a.getAttribute('href'), count, rows });
    let b = a.querySelector('.upc-bank-badge');
    if (!count) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'upc-bank-badge'; a.appendChild(b); }
    if (b.textContent !== String(count)) b.textContent = String(count);
    const title = rows.join('; ');
    if (b.title !== title) b.title = title;
  }

  const CSS = `
    .upc-bank-badge { display: inline-block; min-width: 18px; margin-left: 6px; padding: 0 5px; border-radius: 9px; font-size: .75em; line-height: 18px;
      text-align: center; font-weight: 600; color: #fff; background: var(--vs-notification-badge-bg-color, #ec6b65); vertical-align: middle; }
    .upc-bank .card { margin-bottom: 24px; }
    .upc-bank .card-header { display: flex; align-items: center; justify-content: space-between; gap: 12px; }
    .upc-bank .card-header h2 { margin: 0; }
    .upc-bank .btn { margin: 0; }
    .upc-bank .upc-bank-detail-bar { float: right; margin-left: 12px; }
    .upc-bank .upc-bank-detail-bar .btn { margin-left: 6px; }
    .upc-bank .upc-bank-subbar { display: flex; align-items: center; justify-content: space-between; gap: 12px; margin: 16px 0 8px; }
    .upc-bank .upc-bank-subbar h3 { font-size: 1rem; font-weight: 600; margin: 0; }
    .upc-bank .upc-bank-drop { border: 2px dashed var(--vs-theme-border-color, #ced4da); border-radius: 4.8px; padding: 28px; text-align: center; margin-top: 12px;
      background: var(--vs-card-standout-bg-color, #f0f0f5); cursor: pointer; }
    .upc-bank .upc-bank-drop.on { border-color: var(--vs-theme-primary, #0e0793); }
    .upc-bank td.upc-bank-date, .upc-bank td.number { white-space: nowrap; }
    .upc-bank .upc-bank-set { margin: 2px 0; }
    .upc-bank .upc-bank-set a { margin-right: 6px; white-space: nowrap; }
    .upc-bank .upc-bank-pdf { margin-left: 8px; }
  `;
  const state = { unmount: null, busy: false, status: '', error: '', warn: '', seen: '', statement: null, results: null, run: null, register: null, file: null, list: null, listError: '', note: '', scrollTo: false, upload: null };
  let root = null;

  function setHtml(r, k) {
    const base = U().base();
    return r.options[k].map((i) => '<a href="' + esc(base + '/invoice/' + i.id) + '" target="_blank" rel="noopener">' + esc(i.number) + '</a> ' + fmt(i.balance)).join(', ');
  }
  // Each statement's payments as they stand (CH, 10 Dec 2026: "a persistent workflow ... come back and complete actions
  // later"), for every PC: the shared list "Bank statements" (core's sharedResult), { v, at, items: { <from>_<to>: { at,
  // who, rows } } }, the statements in the register only. View carries on from them; what is still to do counts towards
  // the menu number.
  const KEPT_V = 1;
  const keptStore = () => U().storage(KEY + 'kept:');
  const keptShared = () => U().sharedResult('Bank statements');
  const keptNow = () => { const r = keptStore().get('result', null); return r && r.v === KEPT_V && r.items ? r : { v: KEPT_V, at: 0, items: {} }; };
  const keyOf = (st) => st.from + '_' + st.to;
  // A deposit added with no remittance yet, 10 days after the money reached the bank (CH, 11 Dec 2026: counted here,
  // not a task).
  const overdue = (r) => r.state === 'waiting' && !r.error && Date.now() - Date.parse(r.date + 'T00:00:00') >= LINGER_DAYS() * 86400e3;
  const pendingOf = (rows) => (rows || []).filter((r) => actionable(r) || needsTask(r) || overdue(r));
  // checked: the rows were all just checked in Halaxy. Otherwise (after recording some) they keep the time of their last
  // check, so "As at" never claims a check that didn't happen (CH, 15 Dec 2026).
  async function keepRows(checked) {
    const st = state.statement, rows = state.results;
    if (!st || !rows || !state.register) return;
    if (checked || !state.asAt) state.asAt = { at: Date.now(), who: U().user.name(ALLOWED()) || '' };
    const at = state.asAt.at;
    try {
      await keptShared().pull(keptStore(), 0);
      const all = keptNow();
      all.items[keyOf(st)] = { at, who: state.asAt.who, rows: JSON.parse(JSON.stringify(rows)) };
      const listed = new Set((state.list || []).map((n) => n.span && n.span[0] + '_' + n.span[1]).filter(Boolean).concat([keyOf(st)]));
      if (state.list) Object.keys(all.items).forEach((k) => { if (!listed.has(k)) delete all.items[k]; });
      all.at = at;
      await keptShared().push(all);
      keptStore().set('result', all);
    } catch (e) { console.warn('[UPC bank statement] keeping the rows', e); }
    paintBadge();
  }
  const actionable = (r) => ['deposit', 'matched', 'apply'].includes(r.state) || (r.state === 'choose' && r.pick !== null);
  const needsTask = (r) => (r.state === 'check' || r.state === 'noorg') && !r.tasked;
  function render() {
    if (!root) return;
    const st = state.statement, rs = state.results;
    // Laid out as Remittances (CH, 11 Dec 2026): "Upload statement" at the top right opens an upload pop-up; a statement
    // opened (with View, or once read) shows under its own row in Statements Read, or in a "New Statement" card at the
    // top while it is not in the register.
    const top = '<div class="upc-bank">' + U().ui.page.bar('Bank statement', '<button type="button" class="btn btn-primary" data-a="upload"' + (state.busy ? ' disabled' : '') + '>Upload statement</button>' +
      '<input type="file" accept="application/pdf" hidden data-upload>', state.note ? '<span class="text-muted">' + esc(state.note) + '</span>' : '');
    let h = '';
    // While it works: a progress bar and the current step; the results once it has finished (CH, 13 Nov 2026).
    if (state.run) h += U().ui.run.html(state.run);
    const working = state.busy && state.run && !state.run.finished;
    if (state.error) h += '<div class="alert alert-danger upc-err">' + esc(state.error) + '</div>';
    if (state.warn) h += '<div class="alert alert-danger upc-err">' + esc(state.warn) + '</div>';
    if (state.seen) h += '<p class="text-muted">' + esc(state.seen) + '</p>';
    // Not in the register yet, or its entry is out of date (CH, 13 Nov 2026: reading old statements again should fill
    // the register in, even when there is nothing to record).
    const reg = registerNeed();
    if (reg && !(state.busy && state.run && !state.run.finished)) h += '<p class="upc-gap">' + esc(reg.why) + ' <button type="button" class="btn btn-outline-primary-light" data-a="register"' + (state.busy ? ' disabled' : '') + '>' + esc(reg.label) + '</button></p>';
    const openKey = st && state.register && (state.list || []).some((n) => n.span[0] + '_' + n.span[1] === keyOf(st)) ? keyOf(st) : null;
    if (st || state.run || state.error) {
      h = '<div class="upc-bank-detail-bar">' + (openKey ? '<button type="button" class="btn btn-outline-danger" data-a="delete"' + (state.busy ? ' disabled' : '') + '>Delete</button>' : '') +
        '<button type="button" class="btn btn-outline-primary" data-a="close"' + (state.busy ? ' disabled' : '') + '>Close</button></div>' + h;
    }
    if (st) {
      h += '<p class="text-muted upc-gap mb-0">' + st.rows + ' transactions, ' + esc(isoLabel(st.from)) + ' to ' + esc(isoLabel(st.to)) + '. ' +
        (st.bad ? '<span class="upc-err">The running balance didn\'t add up on ' + st.bad + ' of ' + st.checked + ' rows, so the statement may not have been read correctly: check before recording.</span>' : 'Read correctly (checked against the running balance on ' + st.checked + ' rows).') +
        (state.file ? ' <a class="btn btn-outline-primary-light upc-bank-pdf" href="' + esc(pdfUrl()) + '" target="_blank" rel="noopener">Open PDF</a>' : '') + '</p>';
    }
    if (rs && !working) {
      const todo = rs.filter(actionable), tasks = rs.filter(needsTask);
      const label = todo.length ? 'Record ' + todo.length + ' payment' + (todo.length === 1 ? '' : 's') + (tasks.length ? ', add ' + tasks.length + ' task' + (tasks.length === 1 ? '' : 's') : '')
        : tasks.length ? 'Add ' + tasks.length + ' task' + (tasks.length === 1 ? '' : 's') : '';
      // Opened again with View: when the rows were last checked, and a way to check them now.
      const asAt = state.asAt ? '<span class="text-muted upc-bank-asat">As at ' + esc(U().dayLabel(state.asAt.at) + ' ' + new Date(state.asAt.at).toTimeString().slice(0, 5)) + (state.asAt.who ? ' (' + esc(state.asAt.who) + ')' : '') + '.</span> ' +
        '<button type="button" class="btn btn-outline-primary" data-a="recheck"' + (state.busy ? ' disabled' : '') + '>Check now</button> ' : '';
      h += '<div class="upc-bank-subbar"><h3>Insurer Payments (' + rs.length + ')</h3><span>' + asAt +
        (label ? '<button type="button" class="btn btn-primary" data-a="all"' + (state.busy ? ' disabled' : '') + '>' + label + '</button>' : '') + '</span></div><div class="table-responsive-sm">' +
        (rs.length ? '<table class="table table-striped table-bordered w-100 m-0" data-upc-bank-pays><thead><tr><th>Bank Date</th><th>Insurer</th><th>Reference</th><th class="number">Amount</th><th>Invoices</th><th></th></tr></thead><tbody>' +
          rs.map((r, k) => {
            let inv = '', act = '';
            const dis = state.busy ? ' disabled' : '';
            const btn = (text) => '<button type="button" class="btn btn-outline-primary-light" data-rec="' + k + '"' + dis + '>' + text + '</button>';
            const linked = () => (r.invoices || []).map((i) => (i.id ? '<a href="' + esc(U().base() + '/invoice/' + i.id) + '" target="_blank" rel="noopener">' + esc(i.number) + '</a>' : esc(i.number)) + ' ' + fmt(i.amount)).join(', ');
            const profile = r.org ? '<a href="' + esc(U().base() + '/organisation/' + r.org) + '" target="_blank" rel="noopener">' + esc(r.insurer) + ' profile</a>' : esc(r.insurer) + ' profile';
            const maybe = () => r.options.length ? '<div class="upc-bank-set">Possible invoices: ' + r.options.map((o, j) => setHtml(r, j)).join(' <span class="text-muted">or</span> ') + '</div>' : '';
            if (r.state === 'recorded') { inv = linked() + '<div class="text-muted">' + esc(r.how) + '</div>'; act = U().ui.page.pill('Already in Halaxy'); }
            else if (r.state === 'applied') { inv = (r.invoices ? linked() : '') + '<div class="text-muted">Deposit on the ' + profile + ', applied' + (r.applied ? ' ' + esc(U().dayLabel(r.applied)) : '') + '</div>'; act = U().ui.page.pill('Deposit applied'); }
            else if (r.state === 'waiting') {
              const days = Math.floor((Date.now() - Date.parse(r.date + 'T00:00:00')) / 86400e3);
              inv = maybe() + '<div class="text-muted">Deposit on the ' + profile + '; no remittance read yet' + (overdue(r) ? ' (' + days + ' days)' : '') + '</div>';
              act = U().ui.page.pill(overdue(r) ? 'No remittance yet' : 'Deposit added', overdue(r) ? 'warn' : undefined);
            }
            else if (r.state === 'deposit') { inv = maybe() + '<div class="text-muted">' + esc(r.how || '') + '</div>'; act = btn('Add deposit'); }
            else if (r.state === 'matched' || r.state === 'apply') { inv = '<div class="upc-bank-set">' + setHtml(r, 0) + '</div><div class="text-muted">' + esc(r.how) + (r.deposit ? '. Deposit on the ' + profile + '.' : '') + '</div>'; act = btn(r.deposit ? 'Apply' : 'Record'); }
            else if (r.state === 'choose') {
              inv = '<div class="text-muted">' + esc(r.how) + '. Choose one:</div>' + r.options.map((o, j) => '<label class="upc-bank-set d-block"><input type="radio" name="upc-bank-' + k + '" data-pick="' + k + ':' + j + '"' + (r.pick === j ? ' checked' : '') + '> ' + setHtml(r, j) + (r.labels && r.labels[j] ? ' <span class="text-muted">(' + esc(r.labels[j]) + ')</span>' : '') + '</label>').join('');
              act = r.pick !== null ? btn(r.deposit ? 'Apply' : 'Record') : '';
            } else if (r.state === 'old') {
              inv = (r.options.length ? (r.remit ? '<div class="upc-bank-set">' + setHtml(r, r.pick || 0) + '</div>' : maybe()) : '') + '<div class="upc-err">Before ' + esc(isoLabel(CHANGEOVER)) + ' and not found in Halaxy: check before recording.</div><div class="text-muted">' + esc(r.how || '') + '</div>';
              act = btn(r.remit && r.pick !== null ? 'Record' : 'Add deposit');
            } else if (r.state === 'check' || r.state === 'noorg') { inv = '<span class="upc-err">' + esc(r.how) + '</span>'; act = r.tasked ? U().ui.page.pill('Task added') : btn('Add task'); }
            else inv = '<span class="text-muted">Not matched: ' + esc(r.how || '') + '</span>';
            if (r.error) act += '<div class="upc-err">' + esc(r.error) + '</div>';
            return '<tr><td class="upc-bank-date">' + esc(isoLabel(r.date)) + '</td><td>' + esc(r.insurer) + '</td><td>' + esc(r.ref) + '</td>' +
              '<td class="number">' + fmt(r.amount) + '</td><td>' + inv + '</td><td>' + act + '</td></tr>';
          }).join('') + '</tbody></table>' : '<p class="text-muted">No insurer payments on this statement.</p>') + '</div>';
    }
    const detail = h ? '<div class="upc-bank-detail">' + h + '</div>' : '';
    root.innerHTML = top + (detail && !openKey ? '<div class="card upc-bank-new"><div class="card-header"><h2>New Statement</h2></div><div class="card-body">' + detail + '</div></div>' : '') +
      listHtml(openKey, detail) + '</div>';
    U().ui.list.enhance(root);
    if (state.scrollTo && detail) {
      state.scrollTo = false;
      const el = root.querySelector('tr[data-upc-detail], .upc-bank-new');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' });
    }
  }

  // The statements read (CH, 9 Dec 2026), from the register on the Starling Bank profile, newest first; View shows one
  // again as after reading it, from the insurer payments its entry keeps.
  async function loadList() {
    try { await keptShared().pull(keptStore(), 5 * 60e3); } catch (e) { /* the register's own words below */ }
    try { state.list = (await registerNotes()).map((n) => Object.assign(n, { span: spanOf(n.title), data: dataOf(n.text) })).filter((n) => n.span).sort((a, b) => b.span[0].localeCompare(a.span[0])); state.listError = ''; }
    catch (e) { state.listError = 'Could not read the statement register (' + (e.message || e) + ').'; }
    if (root && !state.busy) render();
  }
  function listHtml(openKey, detail) {
    if (state.listError) return '<div class="alert alert-danger upc-err">' + esc(state.listError) + '</div>';
    if (!state.list) return '';
    const todo = /not recorded yet|not applied yet|needs checking|to check|not known|^not recorded$/;
    const rows = state.list.map((n) => {
      const lines = n.text.split('\n');
      const pays = lines.slice(lines.findIndex((l) => /^Insurer payments/.test(l)) + 1).filter((l) => /^\d\d-[A-Za-z]{3}-\d{4} /.test(l));
      const kept = keptNow().items[n.span[0] + '_' + n.span[1]];
      const open = kept ? pendingOf(kept.rows).length : pays.filter((l) => todo.test(l.slice(l.lastIndexOf(': ') + 2))).length;
      const tx = (lines.find((l) => / transactions; /.test(l)) || '').split(' transactions')[0];
      const first = firstRead(n.text) || '';
      const last = ((n.text.match(/^Last run (.+?)(?: \(Bank statement .*\))?$/m) || [])[1]) || '';
      const key = n.span[0] + '_' + n.span[1], opened = key === openKey;
      return '<tr data-upc-id="' + esc(key) + '"' + (opened ? ' class="upc-row-open"' : '') + '><td data-sort="' + esc(n.span[0]) + '">' + esc(isoLabel(n.span[0]) + ' to ' + isoLabel(n.span[1])) + '</td><td class="number">' + esc(tx) + '</td>' +
        '<td>' + pays.length + (open ? ' ' + U().ui.page.pill(open + ' to do', 'warn') : '') + '</td><td>' + esc(first) + '</td><td>' + esc(last) + '</td>' +
        '<td>' + (n.data ? '<button type="button" class="btn btn-outline-primary-light" data-view="' + esc(n.id) + '"' + (state.busy ? ' disabled' : '') + '>' + (opened ? 'Hide' : 'View') + '</button>' : '') + '</td></tr>' +
        (opened ? '<tr data-upc-detail="' + esc(key) + '" class="upc-bank-detail-row"><td colspan="6">' + detail + '</td></tr>' : '');
    }).join('');
    return U().ui.page.card('Statements Read', state.list.length, '', '<div class="table-responsive-sm"><table class="table table-striped table-bordered w-100 m-0" data-upc-list="bank-statements"><thead><tr>' +
      '<th>Period</th><th class="number">Transactions</th><th>Insurer Payments</th><th>First Read</th><th>Last Run</th><th></th></tr></thead><tbody>' + rows + '</tbody></table></div>');
  }
  async function view(id) {
    const n = (state.list || []).find((x) => String(x.id) === String(id));
    if (state.busy || !n || !n.data) return;
    if (state.statement && state.register && String(state.register.id) === String(n.id)) { closeOpen(); return; }   // Hide
    state.scrollTo = true; state.note = '';
    const d = n.data;
    Object.assign(state, { busy: true, error: '', warn: '', results: null, file: null, regError: false, asAt: null,
      statement: { rows: d.rows, from: d.from, to: d.to, checked: d.checked, bad: d.bad, opening: d.opening, closing: d.closing, fp: d.fp, credits: d.credits, list: null },
      register: n, seen: 'Read before' + (firstRead(n.text) ? ' (' + firstRead(n.text) + ')' : '') + '.' });
    try { await keptShared().pull(keptStore(), 0); } catch (e) { /* this PC's copy, or matched again below */ }
    const kept = keptNow().items[keyOf(state.statement)];
    if (kept && Array.isArray(kept.rows)) {
      Object.assign(state, { busy: false, results: kept.rows, asAt: { at: kept.at, who: kept.who || '' }, run: null });
      render();
      return;
    }
    await recheck();
  }
  // Check now on a statement opened with View: its insurer payments matched again in Halaxy.
  async function recheck() {
    if (!state.statement) return;
    state.busy = true;
    const run = state.run = U().ui.run.start(0);
    U().ui.run.step(run, 'Checking the insurer payments in Halaxy...');
    render();
    await matchNow(run);
  }
  // The PDF read in this tab, to open in a new tab (statements are not stored anywhere).
  let pdfFor = null, pdfHref = '';
  const pdfUrl = () => { if (pdfFor !== state.file) { if (pdfHref) URL.revokeObjectURL(pdfHref); pdfFor = state.file; pdfHref = state.file ? URL.createObjectURL(state.file) : ''; } return pdfHref; };

  async function open(file) {
    if (state.busy || !file) return;
    state.busy = true; state.error = ''; state.warn = ''; state.seen = ''; state.results = null; state.statement = null; state.register = null; state.file = file; state.note = ''; state.scrollTo = true;
    const run = state.run = U().ui.run.start(0);
    U().ui.run.step(run, 'Reading the statement...');
    render();
    try {
      state.statement = await readStatement(file);
      state.register = null; state.seen = ''; state.regError = false;
      render();
      // Read before? The register on the Starling Bank profile (CH, 13 Nov 2026).
      U().ui.run.step(run, 'Checking the statement register...');
      try {
        const st = state.statement, regs = await registersFor(st);
        state.register = regs.find((d) => d.text.includes('Fingerprint ' + st.fp)) || null;
        const others = regs.filter((d) => d !== state.register);
        const first = state.register && firstRead(state.register.text);
        state.seen = [state.register ? 'Read before' + (first ? ' (' + first + ')' : '') + '.' : '',
          others.length ? 'Overlaps ' + others.map((d) => d.title).join(', ') + '.' : ''].filter(Boolean).join(' ');
      } catch (e) { state.regError = true; state.warn = 'Couldn\'t check the statement register on the Starling Bank profile (' + (e.message || e) + ').'; }
    } catch (e) {
      U().ui.run.end(run);
      state.error = 'Could not read it: ' + (e.message || e);
      if (/has changed/.test(e.message || '')) document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'bank-statement.user.js', message: e.message }) }));
      state.busy = false;
      render();
      return;
    }
    await matchNow(run);
  }
  // Each insurer payment matched in Halaxy (after reading, and for View).
  async function matchNow(run) {
    state.asAt = null;
    try {
      state.results = await match(state.statement, (t) => { U().ui.run.step(run, t); render(); });
      U().ui.run.end(run);
      if (state.register) await keepRows(true);
      state.scrollTo = true;
    } catch (e) {
      U().ui.run.end(run);
      state.error = 'Could not check the payments: ' + (e.message || e);
      if (/has changed/.test(e.message || '')) document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'bank-statement.user.js', message: e.message }) }));
    }
    state.busy = false;
    render();
  }

  function confirmDlg(title, html, yes) {
    return new Promise((resolve) => {
      let answered = false;
      const end = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = U().ui.dialog({ title, small: true, onClose: () => end(false) });
      if (!dlg) { end(false); return; }
      dlg.root.setAttribute('data-upc-bank-confirm', '');
      dlg.body.innerHTML = html + '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-c="no">Cancel</button><button type="button" class="btn btn-primary" data-c="yes">' + esc(yes) + '</button></div>';
      dlg.body.addEventListener('click', (e) => { const b = e.target.closest('[data-c]'); if (!b) return; end(b.dataset.c === 'yes'); dlg.close(); });
    });
  }
  const plan = (r) => {
    const set = r.pick !== null && r.pick !== undefined ? r.options[r.pick] : null;
    const inv = set ? set.map((i) => esc(i.number) + ' ' + fmt(i.balance)).join(', ') : '';
    if (needsTask(r)) return 'a task for ' + esc(TASK_FOR()) + ' to check it';
    if (r.deposit) return 'apply its deposit to ' + inv;
    if (r.remit && set) return 'add the deposit and apply it to ' + inv;
    return 'add the deposit';
  };
  // Whether this statement's register entry is missing or behind what the page now shows.
  function registerNeed() {
    if (!state.statement || !state.results || state.regError) return null;
    if (!state.register) return { label: 'Save to register', why: 'This statement is not in the register on the Starling Bank profile yet.' };
    return state.register.text.includes(paymentsBlock(state.results)) && dataOf(state.register.text) ? null : { label: 'Update register', why: 'The register entry for this statement is out of date.' };
  }
  async function saveRegister() {
    if (state.busy || !registerNeed()) return;
    if (!(await confirmDlg('Save to the register?', '<p>Dates, balances and insurer payments, on the Starling Bank profile.</p>', 'Save'))) return;
    state.busy = true;
    const run = state.run = U().ui.run.start(1);
    U().ui.run.step(run, 'Saving the statement register...');
    render();
    try { await writeRegister(state.statement, state.results); U().ui.run.tick(run); U().ui.run.end(run, 'Saved to the register.'); await keepRows(); }
    catch (e) { U().ui.run.step(run, 'The statement register could not be saved (' + (e.message || e) + ').', true); U().ui.run.end(run, 'Not saved.'); }
    state.busy = false;
    render();
  }
  async function recordSome(list) {
    if (!list.length || state.busy) return;
    const lines = list.map((r) => '<li>' + esc(r.insurer) + ' ' + fmt(r.amount) + ', ' + esc(isoLabel(r.date)) + ': ' + plan(r) + '</li>').join('');
    const pays = list.filter(actionable).length;
    if (!(await confirmDlg(pays ? 'Record payment' + (pays === 1 ? '' : 's') + '?' : 'Add task' + (list.length === 1 ? '' : 's') + '?',
      '<ul>' + lines + '</ul>', pays ? 'Record' : 'Add'))) return;
    state.busy = true;
    const run = state.run = U().ui.run.start(list.length);
    render();
    for (const r of list) {
      r.error = '';
      const say = (t, err) => { U().ui.run.step(run, t, err); render(); };
      if (needsTask(r)) {
        say('Adding a task for ' + r.insurer + ' ' + fmt(r.amount) + ' (' + isoLabel(r.date) + ')...');
        if (await checkTask(r)) say('Task added for ' + TASK_FOR() + '.');
        else say(r.insurer + ' ' + fmt(r.amount) + ': ' + r.error, true);
      } else {
        try {
          await record(r, say);
          if (r.error) say(r.insurer + ' ' + fmt(r.amount) + ' (' + isoLabel(r.date) + '): ' + r.error, true);
        } catch (e) {
          // Nothing added (a deposit is added whole or not at all): a task for CH to record it by hand.
          r.error = 'Not recorded: ' + (e.message || e);
          await taskFor(r, 'Bank statement could not record ' + r.insurer + ' ' + fmt(r.amount) + ' (' + isoLabel(r.date) + ')',
            ['Adding the deposit for the ' + r.insurer + ' payment of ' + fmt(r.amount) + ' (bank ' + isoLabel(r.date) + (r.ref ? ', ref ' + r.ref : '') + ') stopped: ' + (e.message || e), 'Check the profile\'s deposits, then open the statement again or add it by hand.']);
          if (r.tasked) r.error += ' Task added for ' + TASK_FOR() + '.';
          say(r.insurer + ' ' + fmt(r.amount) + ' (' + isoLabel(r.date) + '): ' + r.error, true);
        }
      }
      U().ui.run.tick(run);
      render();
    }
    // The insurer profiles seen, for every PC.
    if (U().deposits.flushOrgs) await U().deposits.flushOrgs().catch(() => {});
    // The statement register: what this statement was and what became of each insurer payment.
    try { U().ui.run.step(run, 'Updating the statement register...'); await writeRegister(state.statement, state.results); }
    catch (e) { U().ui.run.step(run, 'The statement register on the Starling Bank profile could not be updated (' + (e.message || e) + ').', true); }
    // Remittances, Insurer payments due and Unpaid private invoices are worked out again before they are next shown, on
    // every PC (core's UPC.live; CH, 18 Dec 2026).
    if (U().live) U().live.touch([U().live.codes.remittances, U().live.codes.insurerDue, U().live.codes.unpaidPrivate]);
    const bad = list.filter((r) => r.error).length;
    U().ui.run.end(run, 'Finished: ' + (list.length - bad) + ' of ' + list.length + ' done' + (bad ? ', ' + bad + ' to check' : '') + '.');
    await keepRows();
    state.busy = false;
    render();
  }

  function openUpload() {
    if (state.busy || state.upload) return;
    const dlg = U().ui.dialog({ title: 'Upload Statement', small: true, onClose: () => { state.upload = null; } });
    if (!dlg) return;
    state.upload = dlg;
    dlg.root.classList.add('upc-bank');
    dlg.root.setAttribute('data-upc-bank-upload', '');
    dlg.body.innerHTML = '<div class="upc-bank-drop" tabindex="0" role="button">Drop a Starling statement PDF here, or click to choose one</div>';
    const drop = dlg.body.querySelector('.upc-bank-drop');
    const choose = () => { const box = root && root.querySelector('input[data-upload]'); if (box) box.click(); };
    drop.addEventListener('click', choose);
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('on'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('on'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; dlg.close(); open(f); });
    drop.focus();
  }
  // Close the statement that is open (its row stays in the list).
  function closeOpen() {
    if (state.busy) return;
    Object.assign(state, { statement: null, results: null, run: null, register: null, file: null, error: '', warn: '', seen: '', asAt: null, regError: false });
    render();
  }
  // Delete a statement read (CH, 11 Dec 2026): its register entry on the Starling Bank profile and its kept rows go;
  // deposits and payments recorded from it stay. Reading it again brings it back.
  async function deleteStatement() {
    const n = state.register, st = state.statement;
    if (state.busy || !n || !st) return;
    if (!(await confirmDlg('Delete Statement?', '<p>Starling statement ' + esc(isoLabel(st.from) + ' to ' + isoLabel(st.to)) + ' comes off this list and its register entry on the Starling Bank profile is deleted. Deposits and payments recorded from it stay as they are.</p>', 'Delete'))) return;
    state.busy = true;
    render();
    try {
      await U().adminNotes.remove('organisation', REGISTER_ORG, n.id);
      try {
        await keptShared().pull(keptStore(), 0);
        const all = keptNow();
        if (all.items[keyOf(st)]) { delete all.items[keyOf(st)]; all.at = Date.now(); await keptShared().push(all); keptStore().set('result', all); }
      } catch (e) { console.warn('[UPC bank statement] removing the kept rows', e); }
      state.list = (state.list || []).filter((x) => String(x.id) !== String(n.id));
      state.busy = false;
      closeOpen();
      state.note = 'Deleted from the list. Upload it again to bring it back.';
      paintBadge();
      recheckDue();
      loadList();
    } catch (e) {
      state.busy = false;
      state.error = 'Could not delete it (' + (e.message || e) + '). Try again in a minute.';
    }
    render();
  }

  function mount() {
    if (state.unmount || !allowed()) return;
    U().ui.nativeStyles();
    root = document.createElement('div');
    root.className = 'upc-native';
    root.setAttribute('data-upc-bank-statement', '');
    root.addEventListener('click', (e) => {
      if (e.target.closest('[data-a=upload]')) openUpload();
      if (e.target.closest('[data-a=close]')) closeOpen();
      if (e.target.closest('[data-a=delete]')) deleteStatement();
      if (e.target.closest('[data-a=register]')) saveRegister();
      if (e.target.closest('[data-a=recheck]') && !state.busy) recheck();
      const v = e.target.closest('[data-view]');
      if (v) view(v.dataset.view);
      if (e.target.closest('[data-a=all]') && state.results) recordSome(state.results.filter((r) => actionable(r) || needsTask(r)));
      const b = e.target.closest('[data-rec]');
      if (b && state.results) recordSome([state.results[Number(b.dataset.rec)]]);
    });
    root.addEventListener('change', (e) => {
      if (e.target.type === 'file') {
        const f = e.target.files[0];
        if (state.upload) state.upload.close();
        e.target.value = '';
        open(f);
        return;
      }
      const p = e.target.dataset && e.target.dataset.pick;
      if (p && state.results) { const [k, j] = p.split(':').map(Number); state.results[k].pick = j; render(); }
    });
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (U().ui.help) U().ui.help.set('Bank statement', [
      "<h6>What This Page Is For</h6>",
      "<p>The only place insurer money enters Halaxy. Upload a Starling statement PDF and each insurer payment on it is recorded as a deposit on the insurer's profile, dated the day it reached the bank.</p>",
      "<h6>How to Use It</h6>",
      "<ul><li><b>Upload statement</b> (top right): choose the PDF. It is read on this PC and never uploaded anywhere. The running balance is checked, and so is whether the statement, or part of it, was read before.</li>",
      "<li>Each insurer payment shows what it matches: already in Halaxy, a deposit already added, or the unpaid insurer invoices it pays.</li>",
      "<li><b>Record</b> on a row, or the button that records them all, adds the deposits after confirming. A deposit is applied to its invoices straight away only when a remittance already names them and the amounts agree; otherwise it waits for that remittance on Remittances.</li>",
      "<li>Payments dated before 1 November 2026 are never in Record all: check each one, then record it on its own.</li></ul>",
      "<h6>Statements Read</h6>",
      "<p>Every statement read, newest first. <b>View</b> shows its insurer payments as they were left, under its row, with Check now. <b>Delete</b> takes it off the list only: deposits and payments stay, and reading it again brings it back.</p>",
      "<h6>Related</h6>",
      "<p>One of the Accounts pages: the tabs across the top (Ready to Bill, Remittances, Bank Statements, Insurer Payments Due, Unpaid Self-Funded Invoices) move between them, each with its count. The same counts show on the menu and on To do.</p>",
      "<p>A deposit still waiting for its remittance 10 days after the bank date shows \"No remittance yet\" and is counted on the menu.</p>",
    ].join(''));
    state.unmount = U().ui.mountPage('Bank statement', root, MENU_CLS);
    // The register is read again on every opening and not shown from the last visit meanwhile (core's UPC.live; CH,
    // 18 Dec 2026), then read again while the page is open: every 2 minutes in use, and on coming back to it.
    if (!state.busy) state.list = null;
    render();
    loadList();
    if (U().live) state.stopWatch = U().live('bank', { maxAge: 10 * 60e3 }).watch((why) => { if (root && !state.busy && why !== 'change' && why !== 'storage') loadList(); });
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
    if (!U()) { console.error('[UPC bank statement] needs the core library'); return; }
    if (!document.getElementById('upc-bank-css')) { const st = document.createElement('style'); st.id = 'upc-bank-css'; st.textContent = CSS; document.head.appendChild(st); }
    U().ui.ensureMenuItem('Bank statement', (section) => {
      const inv = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^invoices$/i.test(U().clean(a.textContent)));
      return (inv ? inv.getAttribute('href').split('#')[0] : U().base() + '/invoice/') + '#' + ROUTE;
    }, MENU_CLS, /^finances?$/i);
    new MutationObserver(paintBadge).observe(document.getElementById('mainMenu') || document.body, { childList: true, subtree: true });
    window.addEventListener('storage', (e) => { if (e.key === KEY + 'due') paintBadge(); });
    document.addEventListener('visibilitychange', refreshDue);
    window.addEventListener('hashchange', route);
    paintBadge();
    route();
    setTimeout(refreshDue, 5000);
    setInterval(refreshDue, 30 * 60e3);
  }
  const begin = () => { if (U()) whenAllowed(start); else start(); };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', begin, { once: true });
  else begin();

  window.upcBankStatement = { version: VERSION, parseStarling, statementFrom, subsets, remitKeys, match, allowed, monthDue, covers, checkDue, paintBadge };
})();
