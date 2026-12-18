// ==UserScript==
// @name         UPC Billing: Remittances (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.9.9
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/remittances.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/remittances.user.js
// @description  Reports > Remittances: read an insurer remittance (Bupa, WPA, AXA, Aviva statement or provider statement; typed or scanned PDF), match each line to its Halaxy invoice, flag differences, attach it to every matched invoice and file it on the insurer's profile as soon as it is read, list every remittance until it is settled, move excesses to the patient after one confirmation, and apply the insurer's deposit from the bank statement once everything agrees (after confirming). Never adds money itself.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * How it works
 * 1. Read: the PDF is opened in the browser (pdf.js). Typed PDFs give their words and positions
 *    directly; scanned pages are recognised in the browser (Tesseract.js). Nothing is uploaded.
 * 2. Understand: each insurer's layout has its own reader, which produces invoice numbers, what was
 *    claimed and paid, and why anything wasn't. The result is checked against the remittance's
 *    own totals; anything that doesn't add up is flagged rather than guessed.
 * 3. Match: each UPC number is looked up in Halaxy and compared with the organisation invoice.
 * 4. File (CH, 7 Dec 2026: whoever reads it, straight away): a typed remittance that adds up is attached to each
 *    matched invoice and filed once on the insurer's profile, named "Bupa remittance 2026-10-28 ref 2455419 £ 216.00"
 *    with the whole remittance in its comment. A scanned one, or one that doesn't add up, waits for Apply, after its
 *    numbers have been checked against the paper copy.
 * 5. Apply (after one confirmation, for whoever Clinic settings allows to move excesses): for an excess or patient
 *    share, the funder line is reverted, the rebate lowered and the rest re-billed to the same organisation invoice
 *    (UPC.rebate).
 * 6. Pay (CH, 13 Nov 2026; for whoever Clinic settings allows to apply deposits): the money itself only ever comes from the bank statement, as a deposit on the insurer's
 *    profile (Bank statement). When that deposit is there and everything agrees exactly, it is applied to the
 *    invoices after one more confirmation; otherwise Bank statement applies it when the money arrives. Tasks for CH on
 *    anything that doesn't agree, and when a remittance's money hasn't reached the bank 10 days on.
 * 7. The list (CH, 7 Dec 2026: "an action shows as outstanding until an invoice is marked as fully settled"): every
 *    remittance read is kept in the shared list "Remittances" (one Admin Note on UPC scripts (settings), for every PC)
 *    with what happened to it, who did it and when. It stays outstanding until its insurer invoices and the patient
 *    invoices its excesses went to are all paid (Halaxy's Unpaid Invoices report): excess to move, invoices to check
 *    or a deposit ready to apply count for whoever may do them (the menu's count); money not in the bank and patients
 *    still owing their excess are shown as waiting.
 * 8. Held excess (CH, 7 Dec 2026): when a patient says the insurer charged the wrong excess, the excess on their invoice
 *    is held from the list (Schedule excess then leaves it alone) while they sort it out with the insurer; the patient
 *    hasn't paid it. When the insurer corrects it on a later remittance, Move Back (for whoever may move excesses)
 *    puts the amount back on the insurer invoice (core's UPC.rebate.back), and the deposit is applied as usual.
 * 9. Misreads and reading again (CH, 7 Dec 2026): a scanned remittance's total can be corrected as well as its lines, and
 *    nothing is attached or applied until the lines add up to the total. A remittance is the same one when its insurer
 *    and reference match (with no reference: its date and invoices), so reading it again, corrected, brings its row in
 *    the list and the copies on the invoices and profile up to date rather than adding new ones.
 * 10. Retry (CH, 9 Dec 2026: a step failed, was put right in Halaxy, and there was no way to run it again): Retry checks
 *    every invoice on the remittance in Halaxy again, keeping any corrections typed in, attaches it where it is still
 *    missing, and offers what is left to do (excesses to move, the payment). An excess moved by hand in the meantime is
 *    found ("already moved"), and recorded in the list with the patient invoice it went to, so the flow carries on.
 * Needs the core library (core.user.js).
 */

(function () {
  'use strict';
  if (window.__upcRemittances) return;
  window.__upcRemittances = true;

  const VERSION = '0.9.9';
  const ROUTE = 'upc-remittances';
  const MENU_CLS = 'upc-remit-menu';
  const CDN = 'https://cdn.jsdelivr.net/npm/';
  const LIBS = {
    pdf: CDN + 'pdfjs-dist@3.11.174/build/pdf.min.js',
    pdfWorker: CDN + 'pdfjs-dist@3.11.174/build/pdf.worker.min.js',
    tesseract: CDN + 'tesseract.js@5.1.1/dist/tesseract.min.js',
    tessWorker: CDN + 'tesseract.js@5.1.1/dist/worker.min.js',
    tessCore: CDN + 'tesseract.js-core@5.1.1',
    tessLang: CDN + '@tesseract.js-data/eng@1.0.0/4.0.0_best_int',
  };
  const SCAN_SCALE = 3;           // render scans at 216 dpi for recognition
  const MIN_TEXT_ITEMS = 15;      // fewer words than this on a page means it is a scan

  // ================================================================== reading a PDF into positioned words

  const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12 };
  const pad = (n) => String(n).padStart(2, '0');
  // '05/06/26', '05/06/2026', '05-Jun-2026', '5 June 2026' -> '2026-06-05'
  function isoDate(s) {
    s = String(s || '').trim();
    let m = s.match(/^(\d{1,2})[/.](\d{1,2})[/.](\d{2}|\d{4})$/);
    if (m) return (m[3].length === 2 ? '20' + m[3] : m[3]) + '-' + pad(m[2]) + '-' + pad(m[1]);
    m = s.match(/^(\d{1,2})[- ]([A-Za-z]{3})[A-Za-z]*[- ](\d{4})$/);
    if (m && MONTHS[m[2].toLowerCase()]) return m[3] + '-' + pad(MONTHS[m[2].toLowerCase()]) + '-' + pad(m[1]);
    return null;
  }
  const DATE_RE = /^\d{1,2}\/\d{1,2}\/\d{2,4}$/;
  const MONEY_RE = /^£?-?\d{1,6}\.\d{2}$/;
  const cents = (t) => Math.round(parseFloat(String(t).replace(/[£,]/g, '')) * 100);
  const fmt = (c) => UPC.money.fmt(c);   // £ 40.00, as Halaxy
  // OCR reads UPC-37536 as 'UPC=37536', 'UPC-375 36', 'UPC' then a long dash, and so on.
  // Text recognition sometimes reads the C as G, O or "GC" (live, 13 Nov 2026: "UPGC-37070" on an AXA remittance).
  const UPC_RE = /U\s*P\s*(?:GC|[CGO(])\s*[-=+\u2013\u2014_.:~]?\s*(\d{3,6})/i;

  // Splits a text item into words, sharing its width out by character count.
  function splitItem(str, x, y, w, h, page) {
    const out = [];
    const total = str.length || 1;
    let pos = 0;
    str.split(/(\s+)/).forEach((part) => {
      if (part && !/^\s+$/.test(part)) {
        const x0 = x + (pos / total) * w;
        out.push({ text: part, x0, x1: x0 + (part.length / total) * w, y0: y - h, y1: y, page });
      }
      pos += part.length;
    });
    return out;
  }

  // Groups words into rows: words whose vertical centres are within half a line of each other.
  function toRows(words) {
    const sorted = words.slice().sort((a, b) => a.page - b.page || (a.y0 + a.y1) / 2 - (b.y0 + b.y1) / 2);
    const rows = [];
    for (const w of sorted) {
      const yc = (w.y0 + w.y1) / 2;
      const h = Math.max(4, w.y1 - w.y0);
      const row = rows.length && rows[rows.length - 1];
      if (row && row.page === w.page && Math.abs(yc - row.yc) < Math.max(h, row.h) * 0.55) {
        row.words.push(w);
        row.yc = (row.yc * (row.words.length - 1) + yc) / row.words.length;
      } else {
        rows.push({ page: w.page, yc, h, words: [w] });
      }
    }
    rows.forEach((r) => {
      r.words.sort((a, b) => a.x0 - b.x0);
      r.text = r.words.map((w) => w.text).join(' ');
    });
    return rows;
  }

  // Common recognition slips in amounts: '$5.00' for 55.00, '35,00' for 35.00, 'O' for 0.
  function fixOcr(t) {
    let s = String(t || '');
    if (/^[$S][\d,]*\d[.,]\d{2}$/.test(s)) s = '5' + s.slice(1);
    if (/^\d{1,5},\d{2}$/.test(s)) s = s.replace(',', '.');
    if (/^[\dO]{1,5}\.[\dO]{2}$/.test(s)) s = s.replace(/O/g, '0');
    return s;
  }

  let ocrWorker = null;
  async function ocr(canvas, status) {
    const T = await UPC.load.script(LIBS.tesseract, 'Tesseract');
    if (!ocrWorker) {
      status('Preparing text recognition (first time takes a little longer)...');
      ocrWorker = await T.createWorker('eng', 1, { workerPath: LIBS.tessWorker, corePath: LIBS.tessCore, langPath: LIBS.tessLang, workerBlobURL: true });
      await ocrWorker.setParameters({ preserve_interword_spaces: '1' });
    }
    const { data } = await ocrWorker.recognize(canvas);
    return (data.words || []).map((w) => ({ text: w.text, x0: w.bbox.x0, x1: w.bbox.x1, y0: w.bbox.y0, y1: w.bbox.y1, conf: w.confidence }));
  }

  async function readPdf(file, status) {
    status = status || (() => {});
    const lib = await UPC.load.script(LIBS.pdf, 'pdfjsLib');
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
    const data = new Uint8Array(await file.arrayBuffer());
    const doc = await lib.getDocument({ data }).promise;
    const words = [];
    let scanned = 0;
    // A page with hardly any text is a scan only when no page has text: a typed remittance can end with a page holding
    // just a footer (Bupa's "Lines are open 9am to 5pm...", CH, 15 Dec 2026), which is read as it is.
    const pages = [];
    for (let p = 1; p <= doc.numPages; p++) {
      status('Reading page ' + p + ' of ' + doc.numPages + '...');
      const page = await doc.getPage(p);
      const tc = await page.getTextContent();
      pages.push({ page, items: tc.items.filter((it) => it.str && it.str.trim()) });
    }
    const typed = pages.some((x) => x.items.length >= MIN_TEXT_ITEMS);
    for (let p = 1; p <= doc.numPages; p++) {
      const { page, items } = pages[p - 1];
      const vp = page.getViewport({ scale: 1 });
      if (typed || items.length >= MIN_TEXT_ITEMS) {
        items.forEach((it) => {
          const h = Math.abs(it.height || it.transform[3]) || 8;
          words.push(...splitItem(it.str, it.transform[4], vp.height - it.transform[5], it.width, h, p));
        });
      } else {
        scanned++;
        status('Recognising scanned page ' + p + ' of ' + doc.numPages + '...');
        const v2 = page.getViewport({ scale: SCAN_SCALE });
        const canvas = document.createElement('canvas');
        canvas.width = Math.ceil(v2.width);
        canvas.height = Math.ceil(v2.height);
        await page.render({ canvasContext: canvas.getContext('2d'), viewport: v2 }).promise;
        (await ocr(canvas, status)).forEach((w) => words.push({ text: fixOcr(w.text), x0: w.x0 / SCAN_SCALE, x1: w.x1 / SCAN_SCALE, y0: w.y0 / SCAN_SCALE, y1: w.y1 / SCAN_SCALE, page: p, conf: w.conf }));
      }
    }
    return { words, pages: doc.numPages, scanned };
  }
  // Has any page of this PDF its own text (typed)? Pages' text only: no text recognition.
  async function hasText(file) {
    const lib = await UPC.load.script(LIBS.pdf, 'pdfjsLib');
    if (lib.GlobalWorkerOptions && !lib.GlobalWorkerOptions.workerSrc) lib.GlobalWorkerOptions.workerSrc = LIBS.pdfWorker;
    const doc = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent();
      if (tc.items.filter((it) => it.str && it.str.trim()).length >= MIN_TEXT_ITEMS) return true;
    }
    return false;
  }
  // A remittance kept as scanned that is really typed (read before 0.9.1, when a page of only a footer made it a scan,
  // CH, 15 Dec 2026): checked again, its PDF from the profile is looked at and the scanned mark and warning cleared.
  // Its lines were read from the typed text, so nothing else changes.
  const SCAN_NOTE = 'This remittance was scanned, so it was read by text recognition.';
  async function unscan(step) {
    const r = state.remit;
    if (!r || !r.scanned) return;
    await ensureFile(step);
    if (!state.file) return;
    try { if (!(await hasText(state.file))) return; } catch (e) { step('Could not look at the PDF (' + (e.message || e) + ').', true); return; }
    r.scanned = false;
    r.notes = (r.notes || []).filter((n) => !n.startsWith(SCAN_NOTE));
    state.hist.push('Typed, not scanned');
    step('Typed, not scanned: the warning to check against the paper copy is cleared.');
  }

  // ================================================================== insurer layouts

  const moneyIn = (row) => row.words.filter((w) => MONEY_RE.test(w.text.replace(/[,]/g, '')));
  const datesIn = (row) => row.words.map((w) => w.text.replace(/[^\d/]/g, '')).filter((t) => DATE_RE.test(t)).map(isoDate);
  const upcIn = (text) => { const m = String(text).match(UPC_RE); return m ? m[1] : null; };
  const sum = (a) => a.reduce((s, x) => s + (x || 0), 0);

  function detect(rows) {
    const all = rows.map((r) => r.text).join(' ');
    if (/wpa\.org\.uk|\bWPA\b/i.test(all)) return 'WPA';
    if (/\bBupa\b/i.test(all)) return 'Bupa';
    if (/\bAviva\b/i.test(all)) return 'Aviva';
    if (/\bAXA\b/i.test(all)) return 'AXA';
    return null;
  }

  // Each reader returns { reference, date, items: [...], totals: { paid }, notes: [] }.
  // An item: { invoice: 'UPC-12345', claimed, paid, patientShare, providerShortfall, reason, reasonText, dates, lines }
  //   reason: 'excess' (patient pays the difference), 'provider' (not chargeable to the patient), 'other', or null.
  //   lines (when the remittance gives them): [{ date, invoiced, paid, deduction, reason }]

  const READERS = {
    // Typed PDF, one row per invoice: Your Reference, Patient's Initials, Invoice Date, WPA Invoice ID,
    // Amount Claimed, Patient's Liability, Provider Shortfall, Amount Paid by WPA, Shortfall Code.
    WPA(rows, all) {
      const out = { items: [], totals: {}, notes: [] };
      const d = all.match(/Date:?\s*(\d{1,2})\s*[-\s]\s*([A-Za-z]{3})\s*[-\s]\s*(\d{4})/);
      if (d) out.date = isoDate(d[1] + '-' + d[2] + '-' + d[3]);
      rows.forEach((r) => {
        const bal = r.text.match(/^Balance:?\s*£?([\d,]+\.\d{2})/);
        if (bal) out.totals.paid = cents(bal[1]);
        const upc = upcIn(r.text);
        if (!upc) return;
        const m = moneyIn(r).map((w) => cents(w.text));
        if (m.length < 4) { out.notes.push('Could not read the amounts for UPC-' + upc + '.'); return; }
        const [claimed, liability, provider, paid] = m.slice(-4);
        const code = (r.text.match(/\((\d+)\)\s*$/) || [])[1] || '';
        out.items.push({
          invoice: 'UPC-' + upc, claimed, paid, patientShare: liability, providerShortfall: provider, dates: datesIn(r), lines: null,
          reason: liability ? 'excess' : (provider ? 'provider' : (paid < claimed ? 'other' : null)),
          reasonText: liability ? "Patient's liability" + (code ? ' (shortfall code ' + code + ')' : '') : (provider ? 'Provider shortfall' + (code ? ' (code ' + code + ')' : '') : ''),
        });
      });
      return out;
    },

    // Typed PDF, invoice number wrapped over two lines (UPC-375 / 12), treatment date range below,
    // then Charge, Benefit payable, Benefit previously paid, Credit, Debit and a note number.
    Bupa(rows) {
      const out = { items: [], totals: {}, notes: [] };
      const noteText = {};
      rows.forEach((r, i) => {
        const pd = r.text.match(/Payment date:?\s*(\d{1,2} [A-Za-z]+ \d{4})/);
        if (pd) out.date = isoDate(pd[1]);
        const ref = r.text.match(/BACS reference:?\s*(\d+)/);
        if (ref) out.reference = ref[1];
        const bp = r.text.match(/Balance payable\s*£?\s*([\d,]+\.\d{2})/);
        if (bp) out.totals.paid = cents(bp[1]);
        const note = r.text.match(/^(\d)\s+(This account|The unpaid balance)(.*)$/);
        if (note) noteText[note[1]] = note[2] + note[3];
      });
      rows.forEach((r, i) => {
        const w0 = r.words.find((w) => /^UPC-?\d*$/i.test(w.text));
        if (!w0) return;
        let digits = w0.text.replace(/\D/g, '');
        const next = rows[i + 1];
        const cont = next && next.page === r.page && next.words.find((w) => /^\d{1,4}$/.test(w.text) && Math.abs(w.x0 - w0.x0) < 25);
        if (cont && digits.length < 5) digits += cont.text ? cont.text : '';
        if (cont && digits.length < 5) digits = w0.text.replace(/\D/g, '') + cont.text;
        if (!/^\d{4,6}$/.test(digits)) { out.notes.push('Could not read an invoice number near "' + r.text.slice(0, 40) + '".'); return; }
        const m = moneyIn(r).map((w) => cents(w.text));
        if (m.length < 5) { out.notes.push('Could not read the amounts for UPC-' + digits + '.'); return; }
        const [charge, payable, previous, credit] = m.slice(0, 4);
        const lastMoney = moneyIn(r).slice(-1)[0];
        const noteW = r.words.find((w) => /^\d$/.test(w.text) && w.x0 > lastMoney.x1);
        const code = noteW ? noteW.text : '';
        const dates = datesIn(r);
        for (let j = i + 1; j < Math.min(rows.length, i + 4); j++) {
          if (rows[j].words.some((w) => /^UPC/i.test(w.text))) break;
          dates.push(...datesIn(rows[j]));
        }
        const share = charge - payable;
        const sorted = dates.slice().sort();
        const range = { from: sorted[0] || null, to: sorted[sorted.length - 1] || null, invoiced: charge, paid: payable };
        const item = {
          invoice: 'UPC-' + digits, claimed: charge, paid: credit, previouslyPaid: previous, insurerTotal: payable,
          patientShare: share > 0 && code ? share : 0, providerShortfall: share > 0 && !code ? share : 0, dates, lines: null, ranges: [range],
          reason: share > 0 ? (code ? 'excess' : 'other') : null, codes: code ? [code] : [],
          reasonText: code ? 'Note ' + code + (noteText[code] ? ': ' + noteText[code].slice(0, 90) + (noteText[code].length > 90 ? '...' : '') : '') : '',
        };
        // Bupa gives each treatment, or run of treatments, of an invoice its own row (live, 12 Nov 2026: UPC-38023 on
        // three rows): the rows of one invoice are added together, keeping each row's dates and amounts.
        const same = out.items.find((x) => x.invoice === item.invoice);
        if (!same) { out.items.push(item); return; }
        ['claimed', 'paid', 'previouslyPaid', 'insurerTotal', 'patientShare', 'providerShortfall'].forEach((k) => { same[k] = (same[k] || 0) + (item[k] || 0); });
        same.dates.push(...item.dates);
        same.ranges.push(range);
        if (code && !same.codes.includes(code)) { same.codes.push(code); }
        const owed = same.patientShare > 0, prov = same.providerShortfall > 0;
        same.reason = prov && owed ? 'other' : owed ? 'excess' : prov ? 'other' : null;   // a mix of the two is left to a person
        same.reasonText = same.codes.map((c) => 'Note ' + c + (noteText[c] ? ': ' + noteText[c].slice(0, 90) + (noteText[c].length > 90 ? '...' : '') : '')).join('; ');
      });
      return out;
    },

    // Scanned. Per patient: name, membership, claim number, invoice amount (often blank), amount paid,
    // then "Your reference" (UPC) underneath and an optional explanation ("member contribution").
    AXA(rows) {
      const out = { items: [], totals: {}, notes: [] };
      rows.forEach((r) => {
        const d = r.text.match(/\bDate\s+(\d{1,2})\.(\d{1,2})\.(\d{4})/);
        if (d) out.date = d[3] + '-' + pad(d[2]) + '-' + pad(d[1]);
        const doc = r.text.match(/\bDocument\s+(\d{6,})/);
        if (doc) out.reference = doc[1];
        if (/Total\s+GBP/i.test(r.text)) {
          const nx = rows[rows.indexOf(r) + 1];
          const m = moneyIn(r).length ? moneyIn(r) : (nx ? moneyIn(nx) : []);
          if (m.length) out.totals.paid = cents(m[m.length - 1].text);
        }
      });
      rows.forEach((r, i) => {
        const upc = upcIn(r.text);
        if (!upc || /Your reference/i.test(r.text)) return;
        let money = moneyIn(r);
        let src = r;
        if (!money.length && i > 0) { src = rows[i - 1]; money = moneyIn(src); }
        if (!money.length) { out.notes.push('Could not read the amount paid for UPC-' + upc + '.'); return; }
        const paid = cents(money[money.length - 1].text);
        const invoiced = money.length > 1 ? cents(money[money.length - 2].text) : null;
        // The explanation can start on the reference's own row (text recognition joins them).
        const own = r.text.replace(UPC_RE, ' ');
        let reasonText = /[a-z]{4,}/i.test(own) ? own : '';   // not specks the recognition read as ": FS"
        for (let j = i + 1; j < Math.min(rows.length, i + 5); j++) {
          if (upcIn(rows[j].text) || moneyIn(rows[j]).length || /Total\s+GBP/i.test(rows[j].text)) break;
          reasonText += ' ' + rows[j].text;
        }
        const contribution = /contribution|excess/i.test(reasonText);
        out.items.push({
          invoice: 'UPC-' + upc, claimed: invoiced, paid, patientShare: null, providerShortfall: null, dates: [], lines: null,
          reason: contribution ? 'excess' : null, reasonText: contribution ? 'Member contribution' : UPC.clean(reasonText).slice(0, 120),
        });
      });
      return out;
    },

    // Scanned, one statement per invoice (usually a page each): Invoice Number (UPC), then lines with
    // dates of service, Amount Invoiced, Amount Paid, Deduction amount and reason, then totals.
    Aviva(rows, all) {
      if (/Provider\s+statement/i.test(all)) return READERS.AvivaProvider(rows, all);
      const out = { items: [], totals: { paid: 0 }, notes: [] };
      const pages = [...new Set(rows.map((r) => r.page))];
      let anyTotal = false;
      const sd = all.match(/\b(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b/i);
      if (sd) out.date = isoDate(sd[1] + ' ' + sd[2].slice(0, 3) + ' ' + sd[3]);
      const ref = all.match(/Our\s+Ref:?\s*([A-Z0-9]+)/i);
      if (ref) out.reference = ref[1];
      pages.forEach((p) => {
        const pr = rows.filter((r) => r.page === p);
        const upcRow = pr.find((r) => /Invoice\s*Number/i.test(r.text) && upcIn(r.text));
        if (!upcRow) return;
        const invoice = 'UPC-' + upcIn(upcRow.text);
        // Column centres from the header row "Invoiced  Paid  Amount  Reason".
        const head = pr.find((r) => /Invoiced/i.test(r.text) && /Paid/i.test(r.text));
        if (!head) { out.notes.push(invoice + ': could not find the column headings.'); return; }
        const col = (re) => { const w = head.words.find((x) => re.test(x.text)); return w ? (w.x0 + w.x1) / 2 : null; };
        const cInv = col(/^Invoiced$/i), cPaid = col(/^Paid$/i), cDed = col(/^Amount$/i), cReason = col(/^Reason$/i);
        const lines = [];
        pr.forEach((r, k) => {
          if (r.yc <= head.yc) return;
          const dates = datesIn(r);
          if (!dates.length || /^Total/i.test(r.text)) return;
          const line = { date: dates[0], invoiced: null, paid: null, deduction: null, reason: '' };
          // Deduction figures often sit a little lower than the rest of their line.
          const words = r.words.slice();
          const nx = pr[k + 1];
          if (nx && !datesIn(nx).length && !/^Total/i.test(nx.text) && nx.yc - r.yc < Math.max(9, r.h * 1.2)) words.push(...nx.words);
          moneyIn({ words }).forEach((w) => {
            const c = (w.x0 + w.x1) / 2;
            const near = [[cInv, 'invoiced'], [cPaid, 'paid'], [cDed, 'deduction']].filter(([x]) => x !== null)
              .sort((a, b) => Math.abs(a[0] - c) - Math.abs(b[0] - c))[0];
            if (near) line[near[1]] = cents(w.text);
          });
          const rw = words.find((w) => /^[*]?[A-Z][*x]?$/.test(w.text) && cDed !== null && w.x0 > cDed + 15);
          if (rw) line.reason = rw.text.replace(/[*x]/g, '');
          if (line.paid === null && line.invoiced !== null) line.paid = line.invoiced - (line.deduction || 0);
          lines.push(line);
        });
        const tot = (re) => { const r = pr.find((x) => re.test(x.text)); const m = r && moneyIn(r)[0]; return m ? cents(m.text) : null; };
        const tInv = tot(/Total\s+Invoiced/i), tPaid = tot(/Total\s+Paid/i), tDed = tot(/Total\s+Deducted/i);
        const legendA = pr.some((r) => /\*?A\*?\s+An\s+excess/i.test(r.text));
        const claimed = tInv !== null ? tInv : sum(lines.map((l) => l.invoiced));
        const paid = tPaid !== null ? tPaid : sum(lines.map((l) => l.paid));
        if (tPaid !== null) { out.totals.paid += tPaid; anyTotal = true; }
        if (tInv !== null && sum(lines.map((l) => l.invoiced)) !== tInv) out.notes.push(invoice + ': the lines read do not add up to Total Invoiced ' + fmt(tInv) + '. Check this statement by eye.');
        if (tPaid !== null && sum(lines.map((l) => l.paid)) !== tPaid) out.notes.push(invoice + ': the lines read do not add up to Total Paid ' + fmt(tPaid) + '. Check this statement by eye.');
        const deducted = tDed !== null ? tDed : claimed - paid;
        const excess = legendA && lines.some((l) => l.deduction && /A/.test(l.reason));
        out.items.push({
          invoice, claimed, paid, patientShare: excess ? deducted : null, providerShortfall: excess ? 0 : null, dates: lines.map((l) => l.date), lines,
          reason: deducted > 0 ? (excess ? 'excess' : 'other') : null, reasonText: excess ? 'Excess deducted (A)' : '',
        });
      });
      if (!anyTotal) delete out.totals.paid;
      return out;
    },

    // Aviva's "Provider statement" (seen scanned, CH, 16 Dec 2026), one row per invoice: Patient name, Patient reference
    // (our invoice number), Policy number, Claim amount, Patient liability, Contract shortfall, Amount paid; then Total.
    AvivaProvider(rows, all) {
      const out = { items: [], totals: {}, notes: [] };
      const sd = all.match(/Statement\s+date\s+(\d{1,2}) (January|February|March|April|May|June|July|August|September|October|November|December) (\d{4})\b/i);
      if (sd) out.date = isoDate(sd[1] + ' ' + sd[2].slice(0, 3) + ' ' + sd[3]);
      const ref = all.match(/(?:Our|Payment)\s+Ref(?:erence)?:?\s*([A-Z0-9]+)/i);
      if (ref) out.reference = ref[1];
      rows.forEach((r) => {
        const m = moneyIn(r).map((w) => cents(w.text));
        if (/^Total\b/i.test(r.text)) { if (m.length) out.totals.paid = m[m.length - 1]; return; }
        const upc = upcIn(r.text);
        if (!upc) return;
        if (m.length < 4) { out.notes.push('Could not read the amounts for UPC-' + upc + '.'); return; }
        const [claimed, liability, shortfall, paid] = m.slice(-4);
        out.items.push({
          invoice: 'UPC-' + upc, claimed, paid, patientShare: liability, providerShortfall: shortfall, dates: [], lines: null,
          reason: liability ? 'excess' : (shortfall ? 'provider' : (paid < claimed ? 'other' : null)),
          reasonText: liability ? 'Patient liability' : (shortfall ? 'Contract shortfall' : ''),
        });
      });
      return out;
    },
  };

  // Any other layout (CH, 16 Dec 2026: "ad-hoc remittances"): every row with one of our invoice numbers and amounts. Each
  // amount goes to the column whose heading is above it (claim, paid, patient's share, shortfall); with no headings
  // to go by, the first amount is the claim and the last what was paid. The total comes from a Total row. Always marked
  // for checking against the paper copy.
  const GENERIC_NOTE = 'Not a layout Remittances knows, so the amounts were placed by their column headings. Check each invoice number and amount against the paper copy before applying.';
  function readGeneric(rows, all) {
    const out = { items: [], totals: {}, notes: [], generic: true };
    // Date: one on a row about the date ("Statement date", "Payment date", "Date"), else the first in the document.
    const dateOf = (text) => {
      let m = text.match(/\b(\d{1,2})(?:st|nd|rd|th)? (Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]* (\d{4})\b/i);
      if (m) return isoDate(m[1] + ' ' + m[2] + ' ' + m[3]);
      m = text.match(/\b(\d{1,2})[-/.](\d{1,2}|[A-Za-z]{3})[-/.](\d{4}|\d{2})\b/);
      return m ? isoDate(m[1] + (/\d/.test(m[2]) ? '/' + m[2] + '/' : '-' + m[2] + '-') + m[3]) : null;
    };
    const dated = rows.find((r) => /\bdate\b/i.test(r.text) && !upcIn(r.text) && dateOf(r.text));
    out.date = dated ? dateOf(dated.text) : (rows.map((r) => (upcIn(r.text) ? null : dateOf(r.text))).find(Boolean) || null);
    const ref = all.match(/\b(?:Payment|Remittance|Our|BACS)?\s*Ref(?:erence)?\.?(?:\s*(?:No|Number)\.?)?\s*:?\s*([A-Z0-9][A-Z0-9-]{3,})/i);
    if (ref && !UPC_RE.test(ref[1]) && /\d/.test(ref[1])) out.reference = ref[1];
    const data = rows.filter((r) => upcIn(r.text) && !/^\s*(grand\s+)?total\b/i.test(r.text));
    if (!data.length) return out;
    // Column headings: the rows just above the first invoice row, words stacked over each other joined into one label.
    const first = data[0];
    const above = rows.filter((r) => r.page === first.page && r.yc < first.yc && first.yc - r.yc < first.h * 6 && !moneyIn(r).length);
    const labels = [];
    above.flatMap((r) => r.words).sort((a, b) => a.x0 - b.x0).forEach((w) => {
      const l = labels.find((x) => w.x0 < x.x1 && w.x1 > x.x0);
      if (l) { l.x0 = Math.min(l.x0, w.x0); l.x1 = Math.max(l.x1, w.x1); l.words.push(w); } else labels.push({ x0: w.x0, x1: w.x1, words: [w] });
    });
    const kind = (t) => {
      if (/previous|reference|\bref\b|name|number|policy|member\s*no|date|code|reason|description/i.test(t) && !/paid|payable|amount|liab|excess|shortfall|claim|charge/i.test(t)) return null;
      if (/liab|excess|contribution|co-?pay/i.test(t)) return 'patientShare';
      if (/shortfall|disallow|reduc|deduct|not\s+covered/i.test(t)) return 'providerShortfall';
      if (/paid|payable|benefit|settle|net/i.test(t) && !/previous/i.test(t)) return 'paid';
      if (/claim|charge|invoiced|billed|fee|gross|amount/i.test(t)) return 'claimed';
      return null;
    };
    const cols = labels.map((l) => ({ c: (l.x0 + l.x1) / 2, x0: l.x0, x1: l.x1, kind: kind(l.words.sort((a, b) => a.y0 - b.y0 || a.x0 - b.x0).map((w) => w.text).join(' ')) }))
      .filter((l) => l.kind);
    const byHeading = cols.some((c) => c.kind === 'paid');
    const placeOf = (w) => {
      const c = (w.x0 + w.x1) / 2;
      const inside = cols.find((k) => c >= k.x0 - 4 && c <= k.x1 + 4);
      return (inside || cols.slice().sort((a, b) => Math.abs(a.c - c) - Math.abs(b.c - c))[0]).kind;
    };
    data.forEach((r) => {
      const upc = upcIn(r.text), money = moneyIn(r);
      if (!money.length) { out.notes.push('Could not read the amounts for UPC-' + upc + '.'); return; }
      const v = { claimed: null, paid: null, patientShare: null, providerShortfall: null };
      if (byHeading) money.forEach((w) => { const k = placeOf(w); if (v[k] === null) v[k] = cents(w.text); });
      else { v.claimed = cents(money[0].text); v.paid = cents(money[money.length - 1].text); }
      if (v.paid === null) { out.notes.push('Could not tell what was paid on UPC-' + upc + '.'); return; }
      if (v.claimed === null) v.claimed = v.paid + (v.patientShare || 0) + (v.providerShortfall || 0);
      out.items.push({
        invoice: 'UPC-' + upc, claimed: v.claimed, paid: v.paid, patientShare: v.patientShare, providerShortfall: v.providerShortfall, dates: datesIn(r), lines: null,
        reason: v.patientShare ? 'excess' : (v.providerShortfall ? 'provider' : (v.paid < v.claimed ? 'other' : null)),
        reasonText: v.patientShare ? "Patient's share" : (v.providerShortfall ? 'Shortfall' : ''),
      });
    });
    // Total: a Total row's amount under the paid column, else its last amount.
    const tot = rows.find((r) => /^\s*(grand\s+)?total\b|total\s+(paid|payment|payable|amount)|amount\s+paid|payment\s+total/i.test(r.text) && !upcIn(r.text) && moneyIn(r).length);
    if (tot) {
      const m = moneyIn(tot), under = byHeading ? m.filter((w) => placeOf(w) === 'paid') : [];
      out.totals.paid = cents((under[0] || m[m.length - 1]).text);
    }
    return out;
  }

  // Reads positioned words into a remittance and checks it against its own totals.
  function understand(words) {
    const rows = toRows(words);
    const insurer = detect(rows);
    const all = rows.map((x) => x.text).join(' ');
    let r = insurer ? READERS[insurer](rows, all) : null;
    // A layout no reader knows (an insurer's new one, or another insurer): the general reader.
    if (!r || !r.items.length) {
      const g = readGeneric(rows, all);
      if (g.items.length) { r = g; r.notes.unshift(GENERIC_NOTE); }
    }
    if (!r) return { insurer: null, items: [], notes: ['No invoice numbers found on this remittance.'] };
    r.insurer = insurer || null;
    // Same invoice listed twice (e.g. a statement repeated): keep the first.
    const seen = new Set();
    r.items = r.items.filter((it) => (seen.has(it.invoice) ? (r.notes.push(it.invoice + ' appears more than once; only the first is used.'), false) : seen.add(it.invoice)));
    const paidSum = sum(r.items.map((it) => it.paid));
    r.checks = { paidRead: paidSum, paidTotal: r.totals.paid === undefined ? null : r.totals.paid };
    if (r.totals.paid === undefined) r.notes.push('No total found on the remittance, so the amounts read could not be cross-checked.');
    else if (paidSum !== r.totals.paid) r.notes.push('The lines add up to ' + fmt(paidSum) + ' and the total is ' + fmt(r.totals.paid) + ': correct them from the paper copy before attaching or applying.');
    return r;
  }

  // A scanned remittance corrected by hand (CH, 12 Nov 2026: "in case the OCR misreads a 3 as an 8"): the invoice
  // number, and what the insurer paid, either in total or per line (Aviva). Deductions, the patient's share and the
  // reason follow from the corrected amounts.
  function correctItem(item, fix) {
    if (fix.invoice) item.invoice = fix.invoice;
    if (Array.isArray(fix.lines) && item.lines && item.lines.length) {
      const wasExcess = item.reason === 'excess' || (item.patientShare !== null && item.patientShare !== undefined);
      item.lines.forEach((l, k) => {
        if (fix.lines[k] === undefined || fix.lines[k] === null) return;
        l.paid = fix.lines[k];
        const d = l.invoiced !== null && l.invoiced !== undefined ? l.invoiced - l.paid : null;
        l.deduction = d ? d : null;
      });
      item.paid = sum(item.lines.map((l) => l.paid || 0));
      const deducted = sum(item.lines.map((l) => l.deduction || 0));
      item.patientShare = wasExcess && deducted > 0 ? deducted : null;
      item.reason = deducted > 0 ? (wasExcess ? 'excess' : 'other') : null;
    } else if (fix.paid !== undefined && fix.paid !== null) {
      item.paid = fix.paid;
      if (item.lines && item.lines.length === 1) item.lines[0].paid = fix.paid;
    }
    delete item.insurerTotal;
    item.corrected = true;
    return item;
  }
  // The amounts read against the remittance's own total, again (after a correction).
  function checkTotals(r) {
    if (!r || !r.checks) return r;
    r.checks.paidRead = sum(r.items.map((it) => it.paid));
    r.notes = r.notes.filter((n) => !/^The (amounts read|lines) add up to /.test(n));
    if (r.checks.paidTotal !== null && r.checks.paidRead !== r.checks.paidTotal) {
      r.notes.push(misread(r));
    }
    return r;
  }
  const misread = (r) => 'The lines add up to ' + fmt(r.checks.paidRead) + ' and the total is ' + fmt(r.checks.paidTotal) + ': correct them from the paper copy before attaching or applying.';
  // The lines agree with the remittance total (or it has none to check against).
  const addsUp = () => { const c = state.remit && state.remit.checks; return !(c && c.paidTotal !== null && c.paidTotal !== undefined && c.paidRead !== c.paidTotal); };
  const amountIn = (v) => { const t = String(v || '').replace(/[£,\s]/g, ''); return /^\d+(\.\d{1,2})?$/.test(t) ? Math.round(parseFloat(t) * 100) : null; };
  const plain = (c) => (c === null || c === undefined ? '' : (c / 100).toFixed(2));

  // ================================================================== matching with Halaxy

  const halaxyDateIso = (s) => isoDate(String(s || '').replace(/-/g, ' ')) || isoDate(s);

  // Works out what to change on an organisation invoice so the funder lines total what the insurer paid.
  // Uses per-line figures when the remittance gives them, otherwise takes the shortfall from the
  // earliest lines first.
  // Days between two ISO dates (2026-09-09); Infinity if either is missing.
  const isoShift = (iso, days) => { const d = new Date(Date.parse(iso) + days * 86400e3); return d.toISOString().slice(0, 10); };
  const isoGap = (a, b) => (a && b ? Math.round(Math.abs(Date.parse(a) - Date.parse(b)) / 86400e3) : Infinity);
  // A funder line for a remittance line: the same date first, otherwise the one within two days
  // (Halaxy sometimes dates a fee a day out on the funder invoice, and the date is corrected afterwards).
  const findLine = (pool, date, test) => {
    const exact = pool.findIndex((l) => halaxyDateIso(l.date) === date && test(l));
    if (exact >= 0) return exact;
    const near = pool.map((l, i) => i).filter((i) => isoGap(halaxyDateIso(pool[i].date), date) <= 2 && test(pool[i]));
    return near.length === 1 ? near[0] : -1;
  };

  function proposeLines(funder, item, shortfall) {
    const lines = funder.lines.slice().sort((a, b) => (halaxyDateIso(a.date) || '').localeCompare(halaxyDateIso(b.date) || ''));
    const changes = [];
    if (item.lines && item.lines.length) {
      const pool = lines.slice();
      for (const rl of item.lines) {
        if (rl.paid === null || rl.invoiced === null || rl.paid === rl.invoiced) {
          const idx = findLine(pool, rl.date, () => true);
          if (idx >= 0) pool.splice(idx, 1);
          continue;
        }
        let idx = findLine(pool, rl.date, (l) => l.amount === rl.invoiced);
        if (idx < 0) {
          // Already done (an earlier run, or by hand): the line already shows what the insurer paid.
          const done = findLine(pool, rl.date, (l) => l.amount === rl.paid);
          if (done >= 0) { pool.splice(done, 1); continue; }
          return { error: 'No line on ' + funder.number + ' for ' + rl.date + ' at ' + fmt(rl.invoiced) + ' (or already at ' + fmt(rl.paid) + ').' };
        }
        const l = pool.splice(idx, 1)[0];
        changes.push({ lineId: l.lineId, date: l.date, from: l.amount, to: rl.paid });
      }
      if (sum(changes.map((c) => c.from - c.to)) !== shortfall) return { error: 'The per-line deductions do not add up to the shortfall of ' + fmt(shortfall) + '.' };
      return { changes };
    }
    // Bupa: each row gives its own shortfall for a date or run of dates: shared over the funder lines in that run, in
    // proportion to their amounts.
    if (item.ranges && item.ranges.length > 1) {
      const pool = lines.slice();
      for (const rg of item.ranges) {
        const sf = (rg.invoiced || 0) - (rg.paid || 0);
        const inRun = pool.filter((l) => { const d = halaxyDateIso(l.date); return d && rg.from && d >= isoShift(rg.from, -2) && d <= isoShift(rg.to || rg.from, 2); });
        inRun.forEach((l) => pool.splice(pool.indexOf(l), 1));
        if (sf <= 0) continue;
        const total = sum(inRun.map((l) => l.amount));
        if (inRun.length && total === rg.paid) continue;   // already moved
        if (!inRun.length || total !== rg.invoiced) return { error: 'The lines on ' + funder.number + ' from ' + rg.from + ' to ' + (rg.to || rg.from) + ' don\'t add up to the ' + fmt(rg.invoiced) + ' Bupa was billed for them.' };
        let left = sf;
        inRun.forEach((l, k) => {
          const take = k === inRun.length - 1 ? left : Math.round(sf * l.amount / total);
          if (take > 0) changes.push({ lineId: l.lineId, date: l.date, from: l.amount, to: l.amount - take });
          left -= take;
        });
      }
      if (sum(changes.map((c) => c.from - c.to)) !== shortfall) return { error: 'The rows\' shortfalls do not add up to the shortfall of ' + fmt(shortfall) + '.' };
      return { changes };
    }
    let left = shortfall;
    for (const l of lines) {
      if (left <= 0) break;
      const take = Math.min(left, l.amount);
      if (take > 0) changes.push({ lineId: l.lineId, date: l.date, from: l.amount, to: l.amount - take });
      left -= take;
    }
    if (left > 0) return { error: 'The shortfall is more than the lines on ' + funder.number + '.' };
    return { changes };
  }

  // Each Bupa row's fees on the funder invoice: 'todo' (still what was billed), 'done' (already what was paid) or 'bad'.
  function rangeStates(funder, item) {
    if (!item.ranges || !item.ranges.length || item.ranges.some((r) => !r.from)) return null;
    const pool = funder.lines.slice().sort((a, b) => (halaxyDateIso(a.date) || '').localeCompare(halaxyDateIso(b.date) || ''));
    return item.ranges.map((rg) => {
      const inRun = pool.filter((l) => { const d = halaxyDateIso(l.date); return d && d >= isoShift(rg.from, -2) && d <= isoShift(rg.to || rg.from, 2); });
      inRun.forEach((l) => pool.splice(pool.indexOf(l), 1));
      const t = sum(inRun.map((l) => l.amount));
      return { invoiced: rg.invoiced, paid: rg.paid, state: inRun.length && t === rg.invoiced ? 'todo' : inRun.length && t === rg.paid ? 'done' : 'bad' };
    });
  }
  // Amounts waiting on the patient invoices of this funder invoice for a fee within the remittance's dates that is
  // no longer on the funder invoice: a move that stopped after taking the fee off.
  async function waitingFees(funder, item) {
    const ids = [...new Set(funder.lines.map((l) => l.patientInvoiceId).filter(Boolean))];
    const ds = (item.dates || []).filter(Boolean).sort();
    const from = ds[0], to = ds[ds.length - 1];
    const out = [];
    for (const id of ids) {
      let p;
      try { p = await UPC.invoice.fetch(id); } catch (e) { continue; }
      if (p.pending.length !== 1) continue;
      const onFunder = funder.lines.filter((l) => l.patientInvoiceId === String(id));
      const missing = p.lines.filter((pl) => { const d = halaxyDateIso(pl.date); return (!from || (d >= isoShift(from, -2) && d <= isoShift(to, 2))) && !onFunder.some((fl) => fl.item === pl.item && Math.abs(isoGap(halaxyDateIso(fl.date), d)) <= 2); });
      if (missing.length === 1) out.push({ patientInvoiceId: String(id), number: p.number, amount: p.pending[0].amount, date: missing[0].date, from, to });
    }
    return out;
  }

  // Short facts for a row whose excess is already moved, and whether Halaxy has the insurer's payment yet (the remittance
  // says what the insurer pays; the payment is recorded from the bank statement).
  const paidNote = (funder) => (funder.outstanding === 0 ? 'Payment recorded in Halaxy.' : 'No payment recorded in Halaxy yet.');
  // While matching, the rows aren't there yet: this remittance in the list by insurer and reference, or date and the
  // invoices it lists.
  const listedAs = () => {
    const r = state.remit;
    if (!r) return null;
    const mine = r.items.map((i) => i.invoice).sort().join(',');
    return Object.values(cachedReg().items).find((y) => y.insurer === r.insurer && ((r.reference || y.ref) ? (y.ref || '') === (r.reference || '')
      : (y.date || '') === (r.date || '') && (y.inv || []).map((i) => i.n).sort().join(',') === mine)) || null;
  };
  const movesOf = (invoiceNo) => { const mine = listedAs(); return ((mine && mine.moved && mine.moved[invoiceNo]) || []).filter((m) => !m.back); };
  const movedNote = (moves, amount) => 'Excess ' + (amount ? fmt(amount) + ' ' : '') + 'moved' + (moves.length ? ' to ' + [...new Set(moves.map((m) => m.n))].join(', ') : '') + '.';
  async function matchItem(item) {
    const res = { item, status: 'check', message: '', invoiceId: null, funder: null, changes: [] };
    let row;
    try { row = await UPC.invoice.findByNumber(item.invoice); } catch (e) { res.message = 'Could not search Halaxy: ' + e.message; return res; }
    if (!row) { res.message = 'Not found in Halaxy.'; return res; }
    res.invoiceId = String(row.id);
    let funder;
    try { funder = await UPC.invoice.fetch(row.id); } catch (e) { res.message = e.message; return res; }
    res.funder = funder;
    res.onInvoice = !!state.remit && (funder.attachmentList || []).some(onInvoice);
    if (!funder.isFunder) { res.message = item.invoice + ' is not an organisation invoice.'; return res; }
    const total = funder.total;
    res.halaxyTotal = total;
    const insurerPays = item.insurerTotal !== undefined && item.insurerTotal !== null ? item.insurerTotal : item.paid;
    // Rows already moved (a run that stopped part way, or by hand): each Bupa row's fees show either what was billed
    // (still to do) or what was paid (done).
    const rs = rangeStates(funder, item);
    const doneShare = rs ? sum(rs.filter((r) => r.state === 'done').map((r) => r.invoiced - r.paid)) : 0;
    const explained = rs && rs.every((r) => r.state !== 'bad') && sum(rs.map((r) => (r.state === 'done' ? r.paid : r.invoiced))) === total;
    if (item.claimed !== null && item.claimed !== undefined && item.claimed !== total && !explained) {
      // Stopped part way last time: a fee taken off this invoice is still waiting on its patient invoice.
      const waiting = await waitingFees(funder, item);
      if (waiting.length) {
        res.status = 'resume';
        res.resume = waiting;
        res.message = 'Stopped part way last time: ' + waiting.map((w) => fmt(w.amount) + ' is waiting on ' + w.number).join(', ') + ' to go back on ' + funder.number + '.';
        return res;
      }
      // Moved already (an earlier upload, or by hand), however it was split over the fees: the invoice now asks the
      // insurer for exactly what it paid. Nothing to move; said plainly (CH, 13 Nov 2026: re-uploading old remittances).
      if (total === insurerPays && item.claimed > total) {
        res.status = 'ok'; res.shortfall = 0; res.already = item.claimed - total;
        res.patientIds = [...new Set(funder.lines.map((l) => l.patientInvoiceId).filter(Boolean).map(String))];
        res.message = movedNote(movesOf(item.invoice), item.claimed - total) + ' ' + paidNote(funder);
        return res;
      }
      if (item.claimed > total && total > insurerPays) {
        res.message = 'Part of the excess is already moved: ' + fmt(item.claimed - total) + ' of ' + fmt(item.claimed - insurerPays) + ', so ' + fmt(total - insurerPays) + ' is still on ' + funder.number + '. Not changed: check by hand.';
        return res;
      }
      if (item.claimed > total && total < insurerPays) {
        res.message = 'More than the excess is already moved: ' + funder.number + ' is ' + fmt(total) + ' but the insurer paid ' + fmt(insurerPays) + '. Not changed: check by hand.';
        return res;
      }
      res.message = 'Insurer was billed ' + fmt(item.claimed) + ' but the Halaxy invoice is ' + fmt(total) + '.';
      return res;
    }
    const shortfall = total - insurerPays;
    res.shortfall = shortfall;
    // What the remittance says, not a payment in Halaxy (CH, 11 Dec 2026): that is recorded from the bank statement.
    if (shortfall === 0) {
      res.status = 'ok';
      // Its excess already moved from this remittance (CH, 11 Dec 2026: read again after a move, the invoice matched the
      // amount paid and showed as "Paid in full"): said from our own record of the move.
      const moves = movesOf(item.invoice);
      if (moves.length) {
        const amount = sum([].concat(...moves.map((m) => (m.fees || []).map((f) => f.amount || 0))));
        res.already = amount || true;
        res.movedTo = moves;
        res.message = movedNote(moves, amount) + ' ' + paidNote(funder);
      } else res.message = paidNote(funder);
      return res;
    }
    if (shortfall < 0) { res.message = 'Insurer paid ' + fmt(-shortfall) + ' more than the invoice.'; return res; }
    if (item.reason === 'provider') { res.status = 'manual'; res.message = 'Provider shortfall of ' + fmt(shortfall) + ': not chargeable to the patient. Decide by hand.'; return res; }
    if (item.reason !== 'excess') { res.message = 'Paid ' + fmt(shortfall) + ' less, with no excess or patient share given. Check by hand.'; return res; }
    if (item.patientShare && item.patientShare - doneShare !== shortfall) { res.message = 'Patient share ' + fmt(item.patientShare) + ' does not match the shortfall of ' + fmt(shortfall) + '. Check by hand.'; return res; }
    if (funder.outstanding !== total) { res.status = 'manual'; res.message = 'A payment is already recorded on ' + funder.number + ', so it will not be changed automatically.'; return res; }
    const p = proposeLines(funder, item, shortfall);
    if (p.error) { res.message = p.error; return res; }
    res.changes = p.changes;
    res.status = 'fix';
    res.message = 'Move ' + fmt(shortfall) + ' to the patient (' + (item.reasonText || 'excess') + ').';
    return res;
  }

  // ================================================================== page

  const state = { file: null, remit: null, results: [], busy: false, unmount: null, run: null };
  let root = null;
  let sh = null;

  // Each line's result as a pill, as To do shows its rows' results (CH, 24 Nov 2026): done in green, something
  // to apply in blue, part done or needing a person in amber, a problem in red.
  const PILL = { ok: 'ok', done: 'ok', fix: 'info', resume: 'warn', manual: 'warn', check: 'err', failed: 'err' };
  const rowLabel = (x) => (x.status === 'ok' && x.already ? 'Excess moved' : { ok: 'No excess', fix: 'Excess to move', resume: 'Excess move unfinished', manual: 'Do by hand', check: 'Needs checking', done: 'Excess moved', failed: 'Failed' }[x.status]);
  // A row as it stood, kept with the reading so View can carry on from it (CH, 10 Dec 2026: "jump back in as if it had
  // been just uploaded"): everything the page and its actions use, without the insurer invoice's own lines. Every action
  // checks Halaxy again before changing anything (a fee already moved is no longer there to move, and is refused).
  const ROW_KEYS = ['status', 'invoiceId', 'halaxyTotal', 'shortfall', 'message', 'error', 'changes', 'selected', 'already', 'patientIds', 'movedTo', 'resume', 'onInvoice'];
  const snapRow = (x, i) => {
    const y = { i: state.remit.items.indexOf(x.item) };
    if (y.i < 0) y.item = x.item;
    ROW_KEYS.forEach((k) => { if (x[k] !== undefined) y[k] = x[k]; });
    if (x.funder) y.funder = { isFunder: !!x.funder.isFunder, billToOrgId: x.funder.billToOrgId || null, number: x.funder.number || '' };
    return y;
  };
  const unsnapRow = (y, remit) => Object.assign({ changes: [], message: '' }, y, { item: y.item || remit.items[y.i] });

  // Halaxy's own classes (cards, tables, buttons, form controls) style the page; these rules only
  // cover what Halaxy has no class for, scoped to our page and using Halaxy's colour variables.
  const CSS = `
    .upc-rem .card { margin-bottom: 24px; }
    .upc-rem .upc-rem-drop { border: 2px dashed var(--vs-theme-border-color, #ced4da); border-radius: 4.8px; padding: 28px; text-align: center; margin-top: 12px;
      background: var(--vs-card-standout-bg-color, #f0f0f5); cursor: pointer; }
    .upc-rem .upc-rem-drop.on { border-color: var(--vs-theme-primary, #0e0793); }
    .upc-rem .upc-rem-status { margin-top: 10px; }
    .upc-rem .upc-rem-notes { border: 1px solid #e0b400; background: #fff8db; border-radius: 4.8px; padding: 8px 12px; margin-top: 12px; }
    .upc-rem .upc-rem-notes ul { margin: 4px 0 0; padding-left: 20px; }
    .upc-rem .upc-rem-chg { margin-top: 2px; }
    .upc-rem .upc-rem-fix { display: inline-flex; align-items: center; gap: 4px; }
    .upc-rem .upc-rem-fix .form-control { width: 110px; height: auto; padding: 1px 6px; }
    .upc-rem .upc-rem-add { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 10px; }
    .upc-rem .upc-rem-add label { display: inline-flex; align-items: center; gap: 4px; margin: 0; }
    .upc-rem .upc-rem-add .form-control { width: 110px; height: auto; padding: 1px 6px; }
    .upc-rem .upc-rem-amt { display: flex; align-items: center; justify-content: flex-end; gap: 6px; margin: 0 0 3px; font-weight: normal; }
    .upc-rem .upc-rem-amt .form-control, .upc-rem .upc-rem-amt-one { width: 90px; height: auto; padding: 1px 6px; text-align: right; display: inline-block; }
    .upc-rem .upc-rem-apply { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; padding: 12px; }
    .upc-rem .upc-rem-apply .btn { margin: 0; }
    .upc-rem .upc-rem-apply label { margin: 0; display: flex; align-items: center; gap: 4px; }
    .upc-rem .upc-log { max-height: 260px; overflow: auto; margin-top: 0; }
    .upc-rem .upc-rem-runs summary { cursor: pointer; color: var(--vs-theme-primary, #0e0793); }
    .upc-rem .upc-rem-run { margin-top: 8px; }
    .upc-rem .upc-rem-runlog { padding-left: 20px; margin: 0; font-size: .9em; }
    .upc-rem .upc-rem-pdf { margin-left: 8px; }
    .upc-rem .upc-rem-acts .btn { margin: 0 6px 6px 0; }
    .upc-rem .upc-rem-detail-bar { float: right; margin-left: 12px; }
    .upc-rem .upc-rem-detail-bar .btn { margin-left: 6px; }
    .upc-rem .upc-rem-sub { font-size: 1rem; font-weight: 600; margin: 16px 0 8px; }
  `;

  const $ = (s) => sh.querySelector(s);
  // The PDF read now, to open in a new tab.
  let pdfFor = null, pdfHref = '';
  const pdfUrl = () => { if (pdfFor !== state.file) { if (pdfHref) URL.revokeObjectURL(pdfHref); pdfFor = state.file; pdfHref = state.file ? URL.createObjectURL(state.file) : ''; } return pdfHref; };
  const esc = (s) => UPC.esc(s);
  const status = (t) => { const el = sh && $('.upc-rem-status'); if (el) el.textContent = t || ''; };

  function render() {
    const r = state.remit;
    const fixes = state.results.filter((x) => x.status === 'fix');
    const listed = cachedReg();
    rowHtml.stale = !regCurrent(listed);
    const checkBtn = '<button type="button" class="btn btn-outline-primary" data-act="check"' + (view.checking ? ' disabled' : '') + '>' + (view.checking ? 'Checking...' : 'Check now') + '</button>';
    // Upload opens a pop-up to drop or choose the PDF (CH, 11 Dec 2026: a button, not a card always on the page); the file
    // box stays in the page, so the pop-up and the page share one way in.
    const uploadBtn = '<button type="button" class="btn btn-primary" data-act="upload"' + (state.busy ? ' disabled' : '') + '>Upload remittance</button>';
    const top = '<div class="upc-rem">' + UPC.ui.page.bar('Remittances', uploadBtn + ' ' + checkBtn, view.checking ? UPC.ui.run.inline('Checking...') : view.error ? '<span class="upc-err">' + esc(view.error) + '</span>' : rowHtml.stale ? UPC.ui.page.outOfDate(listed.checked) : UPC.ui.page.checked(listed.checked)) +
      '<input type="file" accept="application/pdf" hidden data-upload>' +
      '<div class="upc-rem-status" aria-live="polite"></div>';
    // The remittance open now: under its own row in the list once it has one (CH, 11 Dec 2026: "opens the details
    // within/under that table row"); while it is being read, or if nothing on it matched in Halaxy, in a card at the top.
    const openKey = state.key && listed.items[state.key] ? state.key : null;
    let html = '';
    if (r || state.run) {
      html += '<div class="upc-rem-detail-bar">' + (openKey && canMove() && !state.busy ? '<button type="button" class="btn btn-outline-danger" data-act="delete" data-key="' + esc(openKey) + '">Delete</button> ' : '') +
        '<button type="button" class="btn btn-outline-primary" data-act="close"' + (state.busy ? ' disabled' : '') + '>Close</button></div>';
    }
    if (r) {
      // A scanned remittance's total, or one that doesn't agree with its lines, can be corrected from the paper copy.
      const totalNow = r.checks && r.checks.paidTotal !== null && r.checks.paidTotal !== undefined ? r.checks.paidTotal : null;
      const editTotal = r.insurer && (r.scanned || r.generic || !addsUp()) && !state.busy && !state.applied;
      const totalPart = editTotal ? ', total paid <span class="upc-rem-fix"><input class="form-control upc-rem-total" data-total value="' + esc(plain(totalNow)) + '" inputmode="decimal" aria-label="Remittance total"> ' +
          '<button type="button" class="btn btn-outline-primary-light" data-act="settotal">Change total</button></span>'
        : totalNow !== null ? ', total paid ' + fmt(totalNow) : '';
      html += '<div class="upc-gap"><b>' + esc(r.insurer || 'Unknown insurer') + '</b>' + (r.date ? ' remittance dated ' + esc(r.date) : '') + (r.reference ? ', reference ' + esc(r.reference) : '') +
        '. ' + r.items.length + ' invoice' + (r.items.length === 1 ? '' : 's') + ' read' + totalPart + (editTotal ? '' : '.') +
        (state.file ? ' <a class="btn btn-outline-primary-light upc-rem-pdf" href="' + esc(pdfUrl()) + '" target="_blank" rel="noopener">Open PDF</a>'
          : state.snap && listed.items[state.snap.key] && listed.items[state.snap.key].file ? ' <button type="button" class="btn btn-outline-primary-light upc-rem-pdf" data-act="pdf" data-key="' + esc(state.snap.key) + '">Open PDF</button>' : '') + '</div>';
      const earlier = (state.runs || []).filter((y) => !state.run || y.id !== state.run.uid);
      if (earlier.length) {
        html += '<details class="upc-rem-runs upc-gap"><summary>Earlier runs (' + earlier.length + ')</summary>' + earlier.slice().reverse().map((y) =>
          '<div class="upc-rem-run"><b>' + esc(UPC.dayLabel(y.at) + ' ' + new Date(y.at).toTimeString().slice(0, 5) + (y.who ? ' by ' + y.who : '')) + '</b><ul class="upc-rem-runlog">' +
          y.lines.map((l) => '<li' + (l[1] ? ' class="upc-err"' : '') + '>' + esc(l[0]) + '</li>').join('') + '</ul></div>').join('') + '</details>';
      }
      if (r.notes.length) html += '<div class="upc-rem-notes"><b>Check before applying</b><ul>' + r.notes.map((n) => '<li>' + esc(n) + '</li>').join('') + '</ul></div>';
      // A line the reading missed altogether (CH, 13 Nov 2026): added by hand from the paper copy, then checked in
      // Halaxy like any other. Offered on scanned remittances, and on any whose amounts don't add up to its total.
      const short = r.checks && r.checks.paidTotal !== null && r.checks.paidRead !== r.checks.paidTotal;
      if (r.insurer && (r.scanned || r.generic || short) && !state.busy && !state.applied) {
        html += '<div class="upc-rem-add upc-gap"><b>A line missing?</b> Add it from the paper copy: ' +
          '<input class="form-control" data-add="inv" placeholder="UPC-37070" aria-label="Invoice number"> ' +
          '<label>paid <input class="form-control" data-add="paid" placeholder="70.00" inputmode="decimal" aria-label="Amount paid"></label> ' +
          '<label>billed <input class="form-control" data-add="billed" placeholder="if shown" inputmode="decimal" aria-label="Amount billed, if the remittance shows it"></label> ' +
          '<label><input type="checkbox" data-add="excess"> Member contribution or excess</label> ' +
          '<button type="button" class="btn btn-outline-primary-light" data-act="addline">Add and check</button></div>';
      }
    }
    // While it works: a progress bar and the current step only; the results once it has finished (CH, 13 Nov 2026).
    if (state.run) html += UPC.ui.run.html(state.run);
    const working = state.busy && state.run && !state.run.finished;
    if (state.results.length && !working) {
      html += '<h3 class="upc-rem-sub">Invoices on This Remittance</h3><div class="table-responsive-sm">' +
        '<table class="table table-striped table-bordered w-100 m-0 upc-rem-results"><thead><tr><th></th><th>Invoice</th><th class="number">Halaxy</th><th class="number">Insurer Paid</th><th class="number">Difference</th><th>Result</th></tr></thead><tbody>';
      state.results.forEach((x, i) => {
        const it = x.item;
        const label = rowLabel(x);
        let link = x.invoiceId ? '<a href="' + esc(UPC.base() + '/invoice/' + x.invoiceId) + '" target="_blank" rel="noopener">' + esc(it.invoice) + '</a>' : esc(it.invoice);
        const paidShown = fmt(it.insurerTotal !== undefined && it.insurerTotal !== null ? it.insurerTotal : it.paid);
        let paidCell = paidShown;
        if ((r.scanned || r.generic) && !['done', 'failed'].includes(x.status) && !state.busy) {
          // Scanned: the invoice number and the amounts can be corrected against the paper copy, then checked again.
          link += '<div class="upc-rem-chg text-muted">Read as ' + esc(it.invoice) + '. Wrong? Correct the number or the amounts, then <span class="upc-rem-fix"><input class="form-control" data-num="' + i + '" value="' + esc(it.invoice) + '" aria-label="Correct invoice number"> <button type="button" class="btn btn-outline-primary-light" data-act="recheck" data-i="' + i + '">Re-Check</button></span></div>';
          paidCell = it.lines && it.lines.length > 1
            ? it.lines.map((l, k) => '<label class="upc-rem-amt"><span class="text-muted">' + esc(l.date ? UPC.dayLabel(Date.parse(l.date)) : 'Line ' + (k + 1)) + '</span> <input class="form-control" data-line="' + i + ':' + k + '" value="' + esc(plain(l.paid || 0)) + '" inputmode="decimal" aria-label="Paid for ' + esc(l.date || 'line ' + (k + 1)) + '"></label>').join('') +
              '<div class="text-muted">' + paidShown + '</div>'
            : '<input class="form-control upc-rem-amt-one" data-paid="' + i + '" value="' + esc(plain(it.paid)) + '" inputmode="decimal" aria-label="Correct the amount paid for ' + esc(it.invoice) + '">';
        }
        html += '<tr><td>' + ((x.status === 'fix' || x.status === 'resume') && canMove() ? '<input type="checkbox" data-i="' + i + '" ' + (x.selected !== false ? 'checked' : '') + ' aria-label="Apply to ' + esc(it.invoice) + '">' : '') + '</td>' +
          '<td>' + link + '</td><td class="number">' + fmt(x.halaxyTotal) + '</td><td class="number">' + paidCell + '</td>' +
          '<td class="number">' + (x.shortfall ? fmt(x.shortfall) : '') + '</td>' +
          '<td>' + UPC.ui.page.pill(label, PILL[x.status]) + ' ' + esc(x.message) +
          (x.changes.length ? '<div class="upc-rem-chg">' + x.changes.map((c) => esc(c.date) + ': funder ' + fmt(c.from) + ' to ' + fmt(c.to) + ', patient pays ' + fmt(c.from - c.to)).join('<br>') + '</div>' : '') +
          (x.error ? '<div class="upc-rem-chg upc-err">' + esc(x.error) + '</div>' : '') + '</td></tr>';
      });
      html += '</tbody></table>';
      const n = fixes.filter((x) => x.selected !== false).length;
      const nr = state.results.filter((x) => x.status === 'resume' && x.selected !== false).length;
      const toAttach = attachable().length;
      // Part-way moves are finished first, on their own; then the excess fixes (for whoever may move them); then, if it
      // isn't attached yet (scanned, or not adding up), attaching it; then the deposit (for whoever may apply it).
      const mv = canMove(), waitingFix = state.results.some((x) => x.status === 'fix' || x.status === 'resume');
      const label = !addsUp() ? '' : nr && mv ? 'Finish ' + nr + ' invoice' + (nr === 1 ? '' : 's') + ' left part-way' : n && mv ? 'Apply ' + n + ' excess fix' + (n === 1 ? '' : 'es')
        : !state.attached && toAttach ? 'Attach remittance to ' + toAttach + ' invoice' + (toAttach === 1 ? '' : 's') : !waitingFix && toAttach && canApply() ? 'Apply payment' : '';
      const can = !state.busy && !state.applied;
      const again = !state.busy ? '<button type="button" class="btn btn-outline-primary" data-act="retry">Retry</button>' : '';
      // Opened again with View: when the rows were last checked, and by whom.
      const asAt = state.snap && state.snap.at ? ' <span class="text-muted">As at ' + esc(UPC.dayLabel(state.snap.at) + ' ' + new Date(state.snap.at).toTimeString().slice(0, 5)) + (state.snap.who ? ' (' + esc(state.snap.who) + ')' : '') + '.</span>' : '';
      if ((label && !state.applied) || again) html += '<div class="upc-rem-apply">' + (label && !state.applied ? '<button type="button" class="btn btn-primary" data-act="apply" ' + (can ? '' : 'disabled') + '>' + label + '</button> ' : '') + again + asAt + '</div>';
      html += '</div>';
    }
    const detail = html ? '<div class="upc-rem-detail">' + html + '</div>' : '';
    sh.innerHTML = top + (detail && !openKey ? '<div class="card upc-rem-new"><div class="card-header"><h2>New Remittance</h2></div><div class="card-body">' + detail + '</div></div>' : '') +
      listHtml(listed, openKey, detail) + '</div>';
    UPC.ui.list.enhance(sh);
    if (view.scrollTo) {   // just opened: brought into view
      view.scrollTo = false;
      const el = sh.querySelector('tr[data-upc-detail], .upc-rem-new');
      if (el && el.scrollIntoView) el.scrollIntoView({ block: 'start' });
    }
  }

  async function handleFile(file) {
    if (!file || state.busy) return;
    if (!/pdf$/i.test(file.type) && !/\.pdf$/i.test(file.name)) { status('That is not a PDF.'); return; }
    state.busy = true;
    view.scrollTo = true;
    state.file = file;
    state.remit = null;
    state.results = [];
    state.applied = false;
    state.attached = false;
    state.filed = false;
    state.org = null;
    state.fileId = null;
    state.filedAs = '';
    state.hist = [];
    state.runs = [];
    state.key = null;
    state.snap = null;
    state.rowsAt = null;
    const run = state.run = UPC.ui.run.start(0);
    const step = (t, err) => { UPC.ui.run.step(run, t, err); render(); };
    render();
    try {
      const read = await readPdf(file, (t) => step(t));
      state.remit = understand(read.words);
      state.remit.scanned = read.scanned > 0;
      if (read.scanned) state.remit.notes.unshift(SCAN_NOTE + ' Check each invoice number and amount against the paper copy before applying.');
      await matchAll(run, step);
      noteHeld();
      // Attached and filed straight away, whoever reads it (CH, 27 Nov 2026), when it was typed and adds up; a scanned
      // one, or one that doesn't add up, waits for its numbers to be checked against the paper copy.
      if (autoFile()) {
        run.total += attachable().length;
        const orgs = await attachAll(step, run);
        if (orgs.size === 1) { try { await fileMaster([...orgs][0], step); } catch (e) { step('Could not file the remittance on the profile: ' + (e.message || e), true); } }
        if (UPC.deposits.flushOrgs) UPC.deposits.flushOrgs().catch(() => {});
      } else if (state.attached) {
        // On its invoices already (attached last time), but read as needing a check: brought up to date there.
        run.total += attachable().length;
        const orgs = await attachAll(step, run);
        if (orgs.size === 1 && fileDue()) { try { await fileMaster([...orgs][0], step); } catch (e) { step('Could not file the remittance on the profile: ' + (e.message || e), true); } }
      } else await fileUnattached(step);
      await keep(step, true);
      UPC.ui.run.end(run, !state.results.length ? 'No invoices found on this remittance.' : state.attached ? 'Checked and filed.' : 'Checked.');
    } catch (e) {
      console.error('[UPC remittances]', e);
      UPC.ui.run.step(run, 'Could not read this remittance: ' + (e.message || e), true);
      UPC.ui.run.end(run, 'Could not read this remittance.');
    } finally {
      state.busy = false;
      view.scrollTo = true;   // now under its row in the list
      render();
    }
    await saveReading();
    refresh().catch((e) => console.warn('[UPC remittances] list', e));
  }
  // An invoice whose excess, moved on an earlier remittance, is held (the insurer correcting it): said on its row.
  function noteHeld() {
    const listed = cachedReg();
    state.results.forEach((x) => {
      const held = [].concat(...Object.values(listed.items).filter((y) => !sameRemit(y) && y.moved && y.moved[x.item.invoice])
        .map((y) => y.moved[x.item.invoice].filter((m) => !m.back && heldOf(y, String(m.id))).map((m) => m.n)));
      if (held.length) x.message = (x.message ? x.message + ' ' : '') + 'Excess on ' + held.join(', ') + ' held.';
    });
  }
  // A remittance not attached yet (scanned, or not adding up) is still filed on the insurer's profile when it is read,
  // so its PDF can be opened from the list (CH, 9 Dec 2026). Brought up to date there once it is corrected and attached.
  async function fileUnattached(step) {
    if (state.filed || !state.file || !state.remit.insurer) return;
    let org = null;
    for (const x of attachable()) {
      if (x.funder && x.funder.billToOrgId) { org = x.funder.billToOrgId; break; }
      try { const inv = await UPC.invoice.fetch(x.invoiceId); if (inv.billToOrgId) { org = inv.billToOrgId; break; } } catch (e) { /* the next one */ }
    }
    if (!org) return;
    try { await fileMaster(org, step); } catch (e) { step('Could not file the remittance on the profile: ' + (e.message || e), true); }
  }
  // Each line checked in Halaxy, then attached and filed where it can be. Shared by reading and Retry.
  async function matchAll(run, step) {
    state.results = [];
    run.total = state.remit.items.length;
    for (let i = 0; i < state.remit.items.length; i++) {
      step('Checking ' + state.remit.items[i].invoice + ' in Halaxy (' + (i + 1) + ' of ' + state.remit.items.length + ')...');
      state.results.push(await matchItem(state.remit.items[i]));
      UPC.ui.run.tick(run);
    }
    // An insurer the remittance didn't name (general reader): the profile its invoices are billed to, when they agree.
    if (!state.remit.insurer) {
      const names = [...new Set(state.results.map((x) => x.funder && x.funder.billToName).filter(Boolean))];
      if (names.length === 1) state.remit.insurer = names[0];
    }
    // Attached is what Halaxy shows (CH, 15 Dec 2026): on every invoice already, it is attached, however it was read.
    if (!state.attached && attachable().length && attachable().every((x) => x.onInvoice)) state.attached = true;
    // When the rows were last checked in Halaxy: shown as "As at", and kept with them.
    state.rowsAt = Date.now(); state.rowsBy = me();
    if (state.snap) Object.assign(state.snap, { at: state.rowsAt, who: state.rowsBy });
  }
  // This remittance among an invoice's attachments: attached by Remittances (its title, with its reference when it
  // has one) or by hand (named by its date, "2026-09-30.pdf").
  function onInvoice(at) {
    const t = at.title || '', ref = state.remit.reference;
    if (t.includes(oldTitle()) && (!ref || t.includes('ref ' + ref) || (at.comments || '').includes(ref))) return true;
    return !!state.remit.date && t.includes(state.remit.date + '.pdf');
  }
  // Retry: everything checked again in Halaxy (after a fix there), keeping corrections typed in; nothing is read again.
  async function retry() {
    if (state.busy || !state.remit) return;
    state.busy = true;
    state.applied = false;
    state.hist = [];
    const run = state.run = UPC.ui.run.start(0);
    const step = (t, err) => { UPC.ui.run.step(run, t, err); render(); };
    render();
    try {
      await unscan(step);
      await matchAll(run, step);
      if (autoFile() || state.attached) {
        run.total += attachable().length;
        const orgs = await attachAll(step, run);
        if (orgs.size === 1 && fileDue()) { try { await fileMaster([...orgs][0], step); } catch (e) { step('Could not file the remittance on the profile: ' + (e.message || e), true); } }
      }
      noteHeld();
      await keep(step);
      UPC.ui.run.end(run, 'Checked again.');
    } catch (e) {
      console.error('[UPC remittances]', e);
      UPC.ui.run.step(run, 'Stopped: ' + (e.message || e), true);
      UPC.ui.run.end(run, 'Stopped.');
    } finally {
      state.busy = false;
      render();
    }
    await saveReading();
    refresh().catch(() => {});
  }
  const autoFile = () => {
    const r = state.remit, c = r && r.checks;
    return !!r && !!r.insurer && !r.scanned && !r.generic && !(c && c.paidTotal !== null && c.paidRead !== c.paidTotal) && attachable().length > 0;
  };

  // A line the reading missed: added by hand, checked in Halaxy, and the totals checked again.
  async function addLine() {
    if (state.busy || !state.remit) return;
    const val = (k) => { const el = sh.querySelector('[data-add="' + k + '"]'); return el ? (el.type === 'checkbox' ? el.checked : String(el.value).trim()) : ''; };
    const digits = val('inv').replace(/\D/g, '').replace(/^0+/, '');
    if (!digits) { status('Enter the invoice number, for example UPC-37070.'); return; }
    const paid = amountIn(val('paid'));
    if (paid === null) { status('Enter the amount paid as on the paper copy, for example 70.00.'); return; }
    const billed = val('billed') ? amountIn(val('billed')) : null;
    if (val('billed') && billed === null) { status('"' + val('billed') + '" is not an amount. Leave billed empty if the remittance doesn\'t show it.'); return; }
    const invoice = 'UPC-' + digits;
    if (state.remit.items.some((it) => it.invoice.replace(/^UPC-0*/, '') === digits)) { status(invoice + ' is already on this remittance: correct its row instead.'); return; }
    const excess = !!val('excess');
    const item = { invoice, claimed: billed, paid, patientShare: null, providerShortfall: null, dates: [], lines: null, added: true,
      reason: excess ? 'excess' : (billed !== null && paid < billed ? 'other' : null), reasonText: excess ? 'Member contribution or excess, added by hand' : 'Added by hand' };
    state.remit.items.push(item);
    checkTotals(state.remit);
    state.busy = true;
    render();
    status('Checking ' + invoice + ' in Halaxy...');
    try { state.results.push(await matchItem(item)); } finally {
      state.busy = false;
      render();
      const r = state.remit;
      status('Added ' + invoice + ' at ' + fmt(paid) + '.' + (r.checks && r.checks.paidTotal !== null ? (r.checks.paidRead === r.checks.paidTotal ? ' The amounts now add up to the remittance total.' : ' The amounts still don\'t add up to the remittance total.') : ''));
    }
    corrected();
  }

  // The remittance total was misread: set from the paper copy, then the lines checked against it again.
  function setTotal() {
    const r = state.remit;
    if (!r || state.busy || state.applied) return;
    const el = sh.querySelector('input[data-total]');
    const c = amountIn(el && el.value);
    if (c === null) { status('"' + ((el && el.value) || '') + '" is not an amount. Enter the total as on the paper copy, for example 290.00.'); if (el) el.focus(); return; }
    r.totals = r.totals || {};
    r.totals.paid = c;
    r.checks = r.checks || { paidRead: sum(r.items.map((it) => it.paid)), paidTotal: null };
    r.checks.paidTotal = c;
    r.totalCorrected = true;
    checkTotals(r);
    render();
    status('Total set to ' + fmt(c) + '.' + (r.checks.paidRead === c ? ' The amounts now add up to the remittance total.' : ' The amounts still don\'t add up to the remittance total.'));
    corrected();
  }
  // A correction typed in is kept with the reading (and the list row renamed if it changed the remittance's name).
  function corrected() { keep(() => {}).then(() => saveReading()).catch((e) => console.warn('[UPC remittances] keeping a correction', e)); }

  // A scanned line was misread: check it again with the corrected invoice number and amounts.
  async function recheck(i) {
    if (state.busy) return;
    const input = sh.querySelector('input[data-num="' + i + '"]');
    const digits = input && String(input.value).replace(/\D/g, '');
    if (!digits) { status('Enter the invoice number, for example UPC-37536.'); return; }
    const item = state.results[i].item;
    const fix = { invoice: 'UPC-' + digits };
    const one = sh.querySelector('input[data-paid="' + i + '"]');
    const many = [...sh.querySelectorAll('input[data-line^="' + i + ':"]')];
    const bad = [one, ...many].filter((el) => el && amountIn(el.value) === null);
    if (bad.length) { status('"' + bad[0].value + '" is not an amount. Enter it as on the paper copy, for example 35.00.'); bad[0].focus(); return; }
    if (one) fix.paid = amountIn(one.value);
    if (many.length) { fix.lines = []; many.forEach((el) => { fix.lines[+el.dataset.line.split(':')[1]] = amountIn(el.value); }); }
    correctItem(item, fix);
    checkTotals(state.remit);
    state.busy = true;
    status('Checking ' + item.invoice + ' in Halaxy...');
    try { state.results[i] = await matchItem(item); } finally {
      state.busy = false;
      render();
      const r = state.remit;
      status('Checked ' + item.invoice + ' at ' + fmt(item.paid) + '.' + (r.checks && r.checks.paidTotal !== null ? (r.checks.paidRead === r.checks.paidTotal ? ' The amounts now add up to the remittance total.' : ' The amounts still don\'t add up to the remittance total.') : ''));
    }
    corrected();
  }

  function confirmApply(list) {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => { if (!answered) { answered = true; resolve(v); } };
      const total = sum(list.map((x) => x.shortfall));
      const dlg = UPC.ui.dialog({ title: 'Apply ' + list.length + ' excess fix' + (list.length === 1 ? '' : 'es') + '?', small: true, onClose: () => done(false) });
      dlg.root.setAttribute('data-upc-remit-confirm', '');
      dlg.body.innerHTML = '<p>Patients will owe ' + fmt(total) + ' in total.</p><ul>' +
        list.map((x) => '<li>' + esc(x.item.invoice) + ': ' + x.changes.map((c) => esc(c.date) + ' ' + fmt(c.from) + ' to ' + fmt(c.to)).join(', ') + '</li>').join('') +
        '</ul>' + (!state.attached ? '<p class="text-muted">The remittance will also be attached to each matched invoice.</p>' : '') +
        '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-a="no">Cancel</button><button type="button" class="btn btn-primary" data-a="yes">Apply</button></div>';
      dlg.body.addEventListener('click', (e) => {
        const a = e.target.closest('[data-a]');
        if (!a) return;
        done(a.dataset.a === 'yes');
        dlg.close();
      });
    });
  }

  // Who bills the patient for an excess (CH, 9 Nov 2026). Matched by name in the task's Assign to list.
  // Clinic settings (Script settings > Clinic settings; core's UPC.settings), with the defaults if core is older.
  const rule = (k, d) => (window.UPC && UPC.settings && UPC.settings.def(k) ? UPC.settings.get(k) : d);
  const TASK_FOR = () => rule('remittances.taskFor', 'Carl Healy');
  // Who may move excesses and apply deposits (CH, 27 Nov 2026: permissions in Clinic settings, not names in the code).
  const may = (k) => !(window.UPC && UPC.settings && UPC.settings.def(k)) || UPC.settings.forMe(k);
  const canMove = () => may('remittances.canMove');
  const canApply = () => may('remittances.canApply');
  const me = () => (UPC.user && UPC.user.name ? UPC.user.name([]) : '') || '';
  const byWhom = (t) => t + (me() ? ' by ' + me() : '');
  const MON3 = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const todayLabel = () => { const d = new Date(); return String(d.getDate()).padStart(2, '0') + '-' + MON3[d.getMonth()] + '-' + d.getFullYear(); };

  const isoLabel = (iso) => { const m = String(iso || '').match(/^(\d{4})-(\d\d)-(\d\d)$/); return m ? m[3] + '-' + MON3[+m[2] - 1] + '-' + m[1] : String(iso || ''); };
  const attachable = () => state.results.filter((r) => r.invoiceId && r.funder && r.funder.isFunder);

  // Finishes moves that stopped part way, then checks those invoices again; the rest of their fix is applied with
  // Apply after that, as usual.
  async function finishResumes(list) {
    const lines = list.map((x) => '<li>' + esc(x.item.invoice) + ': ' + x.resume.map((w) => 'bill ' + fmt(w.amount) + ' (the ' + esc(w.date) + ' fee) on ' + esc(w.number) + ' back to it').join(', ') + '</li>').join('');
    if (!(await confirmSimple('Finish ' + list.length + ' invoice' + (list.length === 1 ? '' : 's') + ' left part-way?', '<ul>' + lines + '</ul>'))) return;
    state.busy = true;
    const run = state.run = UPC.ui.run.start(list.length);
    const say = (t, err) => { UPC.ui.run.step(run, t, err); render(); };
    for (const x of list) {
      say(x.item.invoice + ':');
      try {
        for (const w of x.resume) await UPC.rebate.resume(x.invoiceId, w.patientInvoiceId, { from: w.from, to: w.to }, (t) => say('  ' + t));
        say('  Finished. Checking ' + x.item.invoice + ' again...');
        const i = state.results.indexOf(x);
        state.results[i] = await matchItem(x.item);
        say('  ' + state.results[i].message);
      } catch (e) {
        x.status = 'failed';
        x.error = e.message || String(e);
        say(x.item.invoice + ' stopped: ' + x.error, true);
      }
      UPC.ui.run.tick(run);
    }
    UPC.ui.run.end(run, 'Finished moving the excesses left part way.');
    state.busy = false;
    render();
    await keep(() => {});
    await saveReading();
  }
  function confirmSimple(title, html, yes) {
    return new Promise((resolve) => {
      let answered = false;
      const done = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = UPC.ui.dialog({ title, small: true, onClose: () => done(false) });
      dlg.root.setAttribute('data-upc-remit-confirm', '');
      dlg.body.innerHTML = html + '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-a="no">Cancel</button><button type="button" class="btn btn-primary" data-a="yes">' + esc(yes || 'Finish') + '</button></div>';
      dlg.body.addEventListener('click', (e) => { const a = e.target.closest('[data-a]'); if (!a) return; done(a.dataset.a === 'yes'); dlg.close(); });
    });
  }

  // The remittance's name everywhere it is filed (CH, 13 Nov 2026): insurer, date, reference and total, as
  // "Bupa remittance 2026-10-28 ref 2455419 £ 216.00". Earlier copies were named without the reference and total.
  const oldTitle = () => (state.remit.insurer || 'Insurer') + ' remittance' + (state.remit.date ? ' ' + state.remit.date : '');
  const remitTotal = () => (state.remit.totals && typeof state.remit.totals.paid === 'number' ? state.remit.totals.paid : null);
  const identity = () => oldTitle() + (state.remit.reference ? ' ref ' + state.remit.reference : '') + (remitTotal() !== null ? ' ' + fmt(remitTotal()) : '');
  const paidOn = (x) => { const it = x.item; return it.insurerTotal !== undefined && it.insurerTotal !== null ? it.insurerTotal : it.paid; };
  // The master copy's comment: the remittance as a whole, with what it paid on each invoice.
  const masterComment = () => {
    const list = attachable(), n = list.length;
    return [state.remit.reference ? 'Insurer reference ' + state.remit.reference : '', state.remit.date ? 'payment date ' + isoLabel(state.remit.date) : '',
      (remitTotal() !== null ? 'remittance total ' + fmt(remitTotal()) : 'remittance') + ' over ' + n + ' invoice' + (n === 1 ? '' : 's'),
      'invoices ' + list.map((y) => y.item.invoice).join(', '),
      'paid ' + list.map((y) => y.item.invoice + ' ' + (typeof paidOn(y) === 'number' ? fmt(paidOn(y)) : '?')).join(', ')]
      .filter(Boolean).join('; ').replace(/^./, (ch) => ch.toUpperCase());
  };
  const DAY = 86400e3, LINGER_DAYS = () => rule('bankStatement.lingerDays', 10);
  const remStore = () => UPC.storage('upc-remit:');
  // Remittances waiting for their money, for every PC (CH, 15 Nov 2026): the shared note "UPC shared checks:
  // Remittances waiting", one line per remittance (remit.<first invoice id> | when | org .. inv .. num .. since .. name ..,
  // or 'done' once paid), so the ten-day check runs once a day for the clinic whichever PC loaded the remittance.
  const waitShared = () => (UPC.shared ? UPC.shared('Remittances waiting', { keep: 120 * DAY, file: 'remittances.user.js' }) : null);
  const waitValue = (a, name) => 'org ' + a.org + ' inv ' + a.invoiceId + ' num ' + String(a.number).replace(/[^A-Za-z0-9-]/g, '') + ' since ' + a.since +
    ' name ' + String(name).replace(/£\s?/g, '').replace(/[^A-Za-z0-9 _.:,-]/g, '').slice(0, 120);
  const fromWait = (v) => { const m = /^org (\d+) inv (\d+) num (\S+) since (\d+) name (.+)$/.exec(v || ''); return m ? { name: m[5], a: { org: m[1], invoiceId: m[2], number: m[3], since: +m[4] } } : null; };
  function noteWaiting(a, name) {
    const sh = waitShared();
    if (sh) sh.write({ ['remit.' + a.invoiceId]: a ? waitValue(a, name) : 'done' }).catch((e) => console.warn('[UPC remittances] shared note', e));
  }
  function noteDone(invoiceId) {
    const sh = waitShared();
    if (sh && invoiceId) sh.write({ ['remit.' + invoiceId]: 'done' }).catch((e) => console.warn('[UPC remittances] shared note', e));
  }
  const orgTask = (orgId, title, comment) => UPC.tasks.addToOrganisation(orgId, { title, assignee: TASK_FOR(), priority: 3, due: todayLabel(), by: 'Remittances', comment });

  // Files the remittance on the insurer's profile: once, under its name. The same file filed before gets its details
  // brought up to date (keeping any deposit note); a different file under that name is left, this one filed as well,
  // and CH gets a task.
  // Its history follows the details in the comment ("; read 07-Dec-2026 by Wendy Pritchard; excess moved ...; deposit
  // ..."), and is kept when the details are brought up to date.
  const filedName = () => identity() + '|' + masterComment();
  const fileDue = () => !state.filed || state.filedAs !== filedName();
  async function fileMaster(orgId, say) {
    await ensureFile(say);
    if (!state.file) throw new Error('no PDF to file');
    const ref = state.remit.reference, named = identity(), comments = masterComment();
    const filed = (id) => { state.org = String(orgId); state.fileId = id ? String(id) : null; state.filed = true; state.filedAs = filedName(); };
    // Filed before under another name (read before its details were corrected): that copy, found by its id.
    if (state.fileId) {
      try {
        const d = await UPC.orgFiles.details(state.fileId);
        if (d && d.fileUrl && await UPC.files.sameFile(d.fileUrl, state.file)) {
          const kept = (String(d.comments || '').match(/; (?:read|excess moved|deposit) .*$/) || [''])[0];
          if (d.title !== named || !String(d.comments || '').startsWith(comments)) { await UPC.orgFiles.update(state.fileId, { title: named, comments: comments + kept }); say('Brought the remittance filed on the profile up to date.'); }
          filed(state.fileId);
          return;
        }
      } catch (e) { /* looked for by name below */ }
    }
    const found = await UPC.orgFiles.find(orgId, (d) => d.title === named || d.title === oldTitle() || (!!ref && d.comments.includes('Insurer reference ' + ref)), ref || oldTitle());
    if (!found.length) {
      filed(await UPC.orgFiles.attach(orgId, state.file, { title: named, comments: comments + byWhom('; read ' + todayLabel()) }));
      say('Filed the remittance on the ' + (state.remit.insurer || 'insurer') + ' profile.');
      return;
    }
    let same = null;
    for (const f of found) { try { if (f.fileUrl && await UPC.files.sameFile(f.fileUrl, state.file)) { same = f; break; } } catch (e) { /* compared below as different */ } }
    if (same) {
      const kept = (same.comments.match(/; (?:read|excess moved|deposit) .*$/) || [''])[0];
      if (same.title === named && same.comments.startsWith(comments)) say('The remittance is already filed on the profile.');
      else { await UPC.orgFiles.update(same.id, { title: named, comments: comments + kept }); say('Brought the remittance filed on the profile up to date.'); }
      filed(same.id);
      return;
    }
    filed(await UPC.orgFiles.attach(orgId, state.file, { title: named, comments: comments + byWhom('; read ' + todayLabel()) }));
    say('The profile already has a different file under this remittance\'s name: filed this one as well. Check the other one.', true);
    await orgTask(orgId, 'Check the remittance filed as ' + found[0].title, ['Remittances found a different file under the name of the ' + named + ' on this profile, and filed this remittance as well.', 'If the other file is the wrong document, delete it.']).catch(() => {});
  }

  // Applies the insurer's deposit (added from the bank statement) to the remittance's invoices, once the excesses are
  // moved and only when everything agrees exactly: one deposit of the remittance total, dated from 3 days before the
  // remittance to 30 days after it, and each invoice showing what the remittance paid on it. Asks first.
  async function settle(orgs, say) {
    const total = remitTotal(), list = attachable().filter((x) => typeof paidOn(x) === 'number' && paidOn(x) > 0);
    if (!list.length || total === null) return;
    if (!orgs.size) for (const x of list) { try { const inv = await UPC.invoice.fetch(x.invoiceId); if (inv.billToOrgId) orgs.add(inv.billToOrgId); } catch (e) { /* below */ } }
    if (orgs.size !== 1) { say('The invoices are billed to ' + (orgs.size ? 'different profiles' : 'no profile Remittances can see') + ', so the payment is left to record by hand.', true); return; }
    const orgId = [...orgs][0], who = state.remit.insurer || 'insurer';
    if (fileDue()) { try { await fileMaster(orgId, say); } catch (e) { say('Could not file the remittance on the profile: ' + (e.message || e), true); } }
    const now = [];
    for (const x of list) now.push({ x, out: (await UPC.invoice.fetch(x.invoiceId)).outstanding });
    if (now.every((n) => n.out === 0)) { say('The invoices are paid already.'); return; }
    const off = now.filter((n) => n.out !== paidOn(n.x));
    const sum = list.reduce((t, x) => t + paidOn(x), 0);
    if (off.length || sum !== total) {
      const why = off.length ? off.map((n) => n.x.item.invoice + ' shows ' + (n.out === null ? 'no amount' : fmt(n.out)) + ' outstanding, not ' + fmt(paidOn(n.x))).join('; ') : 'the invoices add up to ' + fmt(sum) + ', not the total of ' + fmt(total);
      say('No deposit applied: ' + why + '.', true);
      await orgTask(orgId, 'Remittance ' + identity() + ': apply the payment by hand', ['Remittances did not apply the deposit for this remittance: ' + why + '.', 'Invoices: ' + list.map((x) => x.item.invoice).join(', ')]).catch(() => {});
      return;
    }
    const remitMs = state.remit.date ? UPC.parseDay(state.remit.date) : null;
    const fits = [];
    for (const d of await UPC.deposits.list(orgId)) {
      if (d.amount !== total || d.balance !== total) continue;
      Object.assign(d, await UPC.deposits.details(d.id));
      const when = UPC.parseDay(d.date || d.day);
      if (remitMs === null || (when !== null && when >= remitMs - 3 * DAY && when <= remitMs + 30 * DAY)) fits.push(d);
    }
    const byRef = state.remit.reference ? fits.filter((d) => d.note.includes('ref ' + state.remit.reference)) : [];
    const pick = byRef.length === 1 ? byRef : fits;
    if (!pick.length) {
      say('No ' + fmt(total) + ' deposit from the bank on the ' + who + ' profile yet.');
      const w = remStore().get('awaiting', {});
      w[identity()] = { org: orgId, invoiceId: list[0].invoiceId, number: list[0].item.invoice, since: remitMs || Date.now() };
      remStore().set('awaiting', w);
      noteWaiting(w[identity()], identity());
      return;
    }
    if (pick.length > 1) {
      say('More than one ' + fmt(total) + ' deposit on the ' + who + ' profile could be this payment, so none was applied.', true);
      await orgTask(orgId, 'Remittance ' + identity() + ': choose its deposit', ['These deposits could each be this remittance\'s payment: ' + pick.map((d) => d.date + ' (' + d.note + ')').join('; ') + '.', 'Apply the right one to ' + list.map((x) => x.item.invoice).join(', ') + ' by hand.']).catch(() => {});
      return;
    }
    const dep = pick[0];
    const ok = await confirmSimple('Apply the payment?', '<p>Apply the ' + esc(who) + ' deposit of ' + fmt(total) + ' (bank ' + esc(dep.date) + ') to:</p><ul>' +
      list.map((x) => '<li>' + esc(x.item.invoice) + ' ' + fmt(paidOn(x)) + '</li>').join('') + '</ul>', 'Apply');
    if (!ok) { say('The deposit was not applied.'); return; }
    say('Applying the ' + fmt(total) + ' deposit (bank ' + dep.date + ')...');
    try { await UPC.deposits.apply(orgId, dep.id, list.map((x) => x.invoiceId), total); }
    catch (e) {
      say('Applying the deposit stopped: ' + (e.message || e), true);
      await orgTask(orgId, 'Remittance ' + identity() + ': applying the deposit stopped', ['Applying the ' + fmt(total) + ' deposit (bank ' + dep.date + ') to ' + list.map((x) => x.item.invoice).join(', ') + ' stopped: ' + (e.message || e), 'Check the profile\'s deposits and the invoices.']).catch(() => {});
      return;
    }
    say('Applied the deposit to ' + list.map((x) => x.item.invoice).join(', ') + '.');
    state.hist.push('Deposit ' + fmt(total) + ' (bank ' + dep.date + ') applied');
    const w = remStore().get('awaiting', {}); delete w[identity()]; remStore().set('awaiting', w);
    noteDone(list[0].invoiceId);
    // Every copy of the remittance says which deposit paid it.
    const text = byWhom('deposit ' + fmt(total) + ' from the bank ' + dep.date + ', applied ' + todayLabel());
    for (const x of attachable()) {
      try {
        const inv = await UPC.invoice.fetch(x.invoiceId);
        for (const at of inv.attachmentList.filter((a) => a.editUrl && a.title.includes(oldTitle()))) await UPC.files.updateAttachment(x.invoiceId, at.editUrl, { append: text });
      } catch (e) { say('The deposit is applied, but the remittance on ' + x.item.invoice + ' does not say so yet (' + (e.message || e) + ').', true); }
    }
    try { for (const f of await UPC.orgFiles.find(orgId, (d) => d.title === identity(), state.remit.reference || oldTitle())) await UPC.orgFiles.update(f.id, { append: text }); }
    catch (e) { say('The deposit is applied, but the remittance on the profile does not say so yet (' + (e.message || e) + ').', true); }
  }

  // A fixed comment Bank statement reads (CH, 11 and 12 Nov 2026): the reference (Bupa's BACS reference is the bank
  // reference), the payment date (the money usually reaches the bank about 2 days later), the remittance total, and
  // what was billed and paid on this invoice. "Insurer reference 2662551; payment date 28-Oct-2026; remittance total
  // £ 216.00 over 3 invoices; this invoice billed £ 170.00, paid £ 136.00; invoices UPC-38023, UPC-37981, UPC-37990".
  const remitComment = (x) => {
    const n = attachable().length, paid = state.remit.totals && state.remit.totals.paid;
    const it = x.item;
    const thisPaid = it.insurerTotal !== undefined && it.insurerTotal !== null ? it.insurerTotal : it.paid;
    // What the insurer was billed: the remittance's figure (after any correction), as Halaxy's total is lower once the
    // excess has been moved.
    const billed = typeof it.claimed === 'number' ? it.claimed : x.halaxyTotal;
    return [state.remit.reference ? 'Insurer reference ' + state.remit.reference : '',
      state.remit.date ? 'payment date ' + isoLabel(state.remit.date) : '',
      (typeof paid === 'number' ? 'remittance total ' + fmt(paid) : 'remittance') + ' over ' + n + ' invoice' + (n === 1 ? '' : 's'),
      typeof billed === 'number' && typeof thisPaid === 'number' ? 'this invoice billed ' + fmt(billed) + ', paid ' + fmt(thisPaid) : '',
      // Every invoice the remittance covers (CH, 12 Nov 2026), so Bank statement can gather the whole remittance from
      // any one of them.
      'invoices ' + attachable().map((y) => y.item.invoice).join(', ')]
      .filter(Boolean).join('; ').replace(/^r/, 'R').replace(/^p/, 'P');
  };

  // Attaches the remittance to every matched invoice (the ones it is already on are left as they are) and returns the
  // profiles the invoices are billed to (one, normally: the insurer's).
  // A remittance opened again with View has no PDF loaded: the copy on the profile, fetched when it is needed.
  async function ensureFile(say) {
    if (state.file || !state.fileId) return;
    try { state.file = await filedPdf({ file: state.fileId, key: identity() }); } catch (e) { say('Could not open the PDF on the profile (' + (e.message || e) + ').', true); }
  }
  async function attachAll(say, run) {
    await ensureFile(say);
    const orgs = new Set();
    {
      const title = oldTitle(), named = identity();
      const dateName = state.remit.date ? state.remit.date + '.pdf' : '';
      for (const x of attachable()) {
        const comments = remitComment(x);
        const attach = () => UPC.files.attachToInvoice(x.invoiceId, state.file, { title: named, comments, category: UPC.files.CATEGORY.payment });
        try {
          // This remittance already attached: by Remittances (its title, which starts "Bupa remittance 2026-10-28") or by
          // hand (named by its date, "2026-09-30.pdf").
          const inv = await UPC.invoice.fetch(x.invoiceId);
          if (inv.billToOrgId) { orgs.add(inv.billToOrgId); UPC.deposits.rememberOrg(inv.billToOrgId, inv.billToName, state.remit.insurer); }
          const there = inv.attachmentList.filter((at) => at.title.includes(title) || (dateName && at.title.includes(dateName)));
          if (!there.length) { await attach(); say('Attached the remittance to ' + x.item.invoice + '.'); UPC.ui.run.tick(run); continue; }
          const detailed = there.filter((at) => /payment date/i.test(at.comments) && /\binvoices UPC/i.test(at.comments));
          if (detailed.some((at) => at.title === named && at.comments.startsWith(comments))) { say('The remittance is already attached to ' + x.item.invoice + '.'); UPC.ui.run.tick(run); continue; }
          // Read again with corrected details (a misread total or line, CH, 7 Dec 2026): the same file is brought up to
          // date in place, keeping what was added later (the deposit); a different file falls through to the check below.
          let fresh = null;
          for (const at of detailed) { try { if (at.fileUrl && await UPC.files.sameFile(at.fileUrl, state.file)) { fresh = at; break; } } catch (e) { /* compared below */ } }
          if (fresh && fresh.editUrl) {
            const kept = (fresh.comments.match(/; deposit .*$/) || [''])[0];
            await UPC.files.updateAttachment(x.invoiceId, fresh.editUrl, { title: named, comments: comments + kept, category: UPC.files.CATEGORY.payment });
            say('Brought the remittance attached to ' + x.item.invoice + ' up to date.');
            UPC.ui.run.tick(run);
            continue;
          }
          // Attached without the full details (CH, 13 Nov 2026): if it is this very file, the details are added to it;
          // if it is a different file (the wrong document under the right name, say), it is left alone, this remittance
          // is attached as well, and CH gets a task to check the other one.
          let same = null, unsure = false;
          for (const at of there) {
            if (!at.fileUrl) { unsure = true; continue; }
            try { if (await UPC.files.sameFile(at.fileUrl, state.file)) { same = at; break; } } catch (e) { unsure = true; }
          }
          if (same && same.editUrl) {
            await UPC.files.updateAttachment(x.invoiceId, same.editUrl, { title: named, comments, category: UPC.files.CATEGORY.payment });
            say('Added the full details to the remittance already attached to ' + x.item.invoice + '.');
            UPC.ui.run.tick(run);
            continue;
          }
          await attach();
          const other = there.map((at) => '"' + at.title + '"').join(', ');
          say((unsure ? 'Could not compare it with ' + other + ' already on ' + x.item.invoice : x.item.invoice + ' already has a different file called ' + other) + ': attached this remittance with its details as well. Check the other one.', true);
          try {
            await UPC.tasks.addToInvoice(x.invoiceId, {
              title: 'Check the remittance attached to ' + x.item.invoice, assignee: TASK_FOR(), priority: 2, due: todayLabel(), by: 'Remittances',
              comment: [(unsure ? 'Remittances could not compare ' : 'Remittances found a different file in ') + other + ' (attached ' + there.map((at) => at.created).join(', ') + ').',
                'It attached the ' + named + ' with its details as well. If the other file is the wrong document, delete it.'],
            });
          } catch (e) { /* said in the log */ }
        } catch (e) {
          say('Could not attach the remittance to ' + x.item.invoice + ': ' + (e.message || e), true);
        }
        UPC.ui.run.tick(run);
      }
    }
    state.attached = true;
    return orgs;
  }

  async function apply() {
    const list = state.results.filter((x) => x.status === 'fix' && x.selected !== false);
    const resumes = state.results.filter((x) => x.status === 'resume' && x.selected !== false);
    if (state.busy || state.applied) return;
    if (!addsUp()) return;
    if (resumes.length) { if (canMove()) await finishResumes(resumes); return; }
    if (list.length && !canMove()) return;
    if (!list.length && !attachable().length) return;
    // Excess fixes ask first; attaching alone, or applying the deposit, is what the button says it does (the deposit
    // itself asks before it is applied).
    if (list.length && !(await confirmApply(list))) return;
    state.busy = true;
    state.hist = [];
    const run = state.run = UPC.ui.run.start(list.length + attachable().length);
    const say = (t, err) => { UPC.ui.run.step(run, t, err); render(); };
    for (const x of list) {
      if (list.indexOf(x) > 0) UPC.ui.run.tick(run);
      say(x.item.invoice + ':');
      const moved = {};   // per patient invoice: { number, lines, owes }
      const doneMoves = [];   // this invoice's fees moved so far, to put back if a later one fails
      try {
        for (const c of x.changes) {
          const plan = await UPC.rebate.plan(x.invoiceId, c.lineId, c.to);
          const res = await UPC.rebate.apply(plan, (t) => say('  ' + t));
          doneMoves.push({ c, plan, res });
          const m = moved[plan.patientInvoiceId] || (moved[plan.patientInvoiceId] = { number: plan.patientNumber, lines: [], fees: [], owes: null });
          m.fees.push({ date: plan.patientDate || plan.date, amount: c.from - c.to });
          m.lines.push((plan.patientDate || plan.date) + ' ' + fmt(c.from - c.to) + ' (' + (state.remit.insurer || 'insurer') + ' paid ' + fmt(c.to) + ')');
          if (res && res.patientOutstanding !== null && res.patientOutstanding !== undefined) m.owes = res.patientOutstanding;
        }
        x.status = 'done';
        x.message = 'Moved ' + fmt(x.shortfall) + ' to the patient.';
        x.movedTo = Object.keys(moved).map((id) => ({ n: moved[id].number, id: String(id), f: String(x.invoiceId), fees: moved[id].fees }));
        state.hist.push('Excess ' + fmt(x.shortfall) + ' on ' + x.item.invoice + ' moved to ' + x.movedTo.map((m) => m.n).join(', '));
        // A task for CH to bill the patient (CH, 9 Nov 2026: always assigned to him, due today).
        for (const id of Object.keys(moved)) {
          const m = moved[id];
          const remit = (state.remit.insurer || 'Insurer') + ' remittance' + (state.remit.date ? ' ' + state.remit.date : '') + (state.remit.reference ? ', ref ' + state.remit.reference : '');
          try {
            const added = await UPC.tasks.addToInvoice(id, {
              title: 'Bill excess: ' + m.number + ' (' + remit + ')', assignee: TASK_FOR(), priority: 2, due: todayLabel(),
              by: 'Remittances', comment: [(m.owes !== null ? 'Patient owes ' + fmt(m.owes) + ' on ' + m.number : ''), 'Moved to the patient: ' + m.lines.join(', '), 'From the ' + remit],
            });
            say('  ' + (added ? 'Task added for ' + TASK_FOR() + ' to bill the patient on ' + m.number + '.' : 'A task to bill the patient is already on ' + m.number + '.'));
          } catch (e) {
            say('  The excess is moved, but the task to bill the patient was not added (' + (e.message || e) + '). Add it on ' + m.number + ' by hand.', true);
          }
        }
      } catch (e) {
        // All or nothing for each invoice (CH, 12 Nov 2026): the fee that failed was put back by the core library;
        // the fees already moved on this invoice are moved back too, newest first. Then a task for CH.
        const failed = e.message || String(e);
        const left = e.undone === false ? [failed] : [];
        for (const d of doneMoves.slice().reverse()) {
          try {
            say('  Moving the ' + (d.plan.patientDate || d.plan.date) + ' fee back to ' + fmt(d.c.from) + ' on ' + x.item.invoice);
            const back = await UPC.rebate.plan(x.invoiceId, d.res.newLineId, d.c.from);
            await UPC.rebate.apply(back, (t) => say('    ' + t));
          } catch (u) {
            left.push('the ' + (d.plan.patientDate || d.plan.date) + ' fee is still at ' + fmt(d.c.to) + ' on ' + x.item.invoice + ' (should be ' + fmt(d.c.from) + '; ' + (u.message || u) + ')');
          }
        }
        const putBack = !left.length;
        x.status = 'failed';
        x.error = failed.replace(/ Everything was put back as it was\.$/, '') + (putBack ? ' Everything on ' + x.item.invoice + ' was put back as it was.' : ' Not everything could be put back: see the task on ' + x.item.invoice + '.');
        say(x.item.invoice + ' stopped: ' + x.error, true);
        try {
          await UPC.tasks.addToInvoice(x.invoiceId, {
            title: 'Remittances stopped on ' + x.item.invoice + ': please check', assignee: TASK_FOR(), priority: 3, due: todayLabel(), by: 'Remittances',
            comment: ['Moving the excess (' + fmt(x.shortfall) + ') stopped: ' + failed,
              putBack ? 'Everything was put back as it was before Remittances started on this invoice.' : 'Not put back: ' + left.join('; '),
              'From the ' + (state.remit.insurer || 'insurer') + ' remittance' + (state.remit.date ? ' ' + state.remit.date : '') + (state.remit.reference ? ', ref ' + state.remit.reference : '')],
          });
          say('  Task added for ' + TASK_FOR() + ' on ' + x.item.invoice + '.');
        } catch (te) { say('  The task could not be added (' + (te.message || te) + '). Please note this one by hand.', true); }
      }
    }
    if (list.length) UPC.ui.run.tick(run);
    const orgs = await attachAll(say, run);
    // The money (CH, 13 Nov 2026): the master copy on the insurer's profile, then the deposit from the bank applied.
    try { await settle(orgs, say); }
    catch (e) { say('Stopped while settling the payment: ' + (e.message || e), true); }
    // Each excess moved, on the copy filed on the profile too.
    const movedNow = state.hist.filter((h) => /^Excess /.test(h));
    if (movedNow.length && state.fileId) {
      try { await UPC.orgFiles.update(state.fileId, { append: byWhom(movedNow.map((h) => h.replace(/^Excess £ [\d,.]+ on (\S+) moved to /, 'excess moved $1 to ')).join('; ') + ' ' + todayLabel()) }); }
      catch (e) { say('The excess is moved, but the remittance on the profile does not say so yet (' + (e.message || e) + ').', true); }
    }
    await keep(say);
    UPC.ui.run.end(run, 'Finished. Open the invoices to check.');
    state.busy = false;
    state.applied = true;   // load the remittance again to run it again
    if (UPC.deposits.flushOrgs) UPC.deposits.flushOrgs().catch(() => {});   // the insurer profiles seen, for every PC
    render();
    await saveReading();
    refresh().catch((e) => console.warn('[UPC remittances] list', e));
  }

  // ================================================================== the list (CH, 7 Dec 2026)
  //
  // Every remittance read stays listed until it is settled (CH: "an action shows as outstanding until an invoice is
  // marked as fully settled"). Kept for every PC in the shared list "Remittances" (core's sharedResult: one Admin Note
  // on UPC scripts (settings)), as { v, at, checked, items: { <its name>: record } }, a record being
  // { key, insurer, date, ref, total, org, file, inv: [{ n, id, paid, fix, check }], moved: { <insurer invoice>: [{ n, id }] },
  //   hist: [[ms, who, what]], state: { code, note, at }, settled: ms }.
  // Where it stands comes from Halaxy's Unpaid Invoices report (one request) and, for remittances whose invoices are
  // still unpaid, the insurer profile's deposits: settled once the insurer invoices and the patient invoices its excess
  // went to are all paid. Settled ones are listed for 90 days.
  const REG_V = 1, KEEP_SETTLED = 90 * DAY, STALE = 3 * 3600e3;
  // Live list (core's UPC.live; CH, 18 Dec 2026): each remittance's status is never shown once its check is over 10
  // minutes old, or Bank statement has recorded payments since (on any PC): the rows stay (insurer, date, total and
  // invoices don't change) with "Not checked yet" until they are checked again, which starts at once. Kept up to date
  // while the page is open. What it changes in Halaxy marks Insurer payments due and Unpaid private invoices out of date.
  let lv = null;
  const live = () => lv || (lv = UPC.live('rem', { maxAge: 10 * 60e3 }));
  const regCurrent = (r) => live().current({ at: r.checked, started: r.checkedFrom || r.checked });
  const touchRelated = () => live().touch([UPC.live.codes.insurerDue, UPC.live.codes.unpaidPrivate]);
  const view = { checking: false, error: '', backing: null };
  const regStore = () => UPC.storage('upc-remit-reg:');
  const reg = () => UPC.sharedResult('Remittances');
  const cachedReg = () => { const r = regStore().get('result', null); return r && r.v === REG_V && r.items ? r : { v: REG_V, at: 0, checked: 0, items: {} }; };
  async function freshReg(maxAge) { await reg().pull(regStore(), maxAge || 0); return cachedReg(); }
  // Reads the list as it is now, changes it and shares it. Nothing is written when it can't be read.
  async function change(fn) {
    const r = await freshReg(0);
    fn(r);
    Object.keys(r.items).forEach((k) => { const x = r.items[k]; if (x.settled && Date.now() - x.settled > KEEP_SETTLED) delete r.items[k]; });
    r.at = Date.now();
    await reg().push(r);
    regStore().set('result', r);
    paintBadge();
    return r;
  }

  // This remittance into the list, with what was done to it now (state.hist), by whom.
  // The same remittance as a row in the list: same insurer and reference, or with no reference, the same date and invoices.
  function sameRemit(y) {
    const r = state.remit;
    if (!r || !y || y.insurer !== r.insurer) return false;
    if (r.reference || y.ref) return (y.ref || '') === (r.reference || '');
    const mine = attachable().map((z) => z.item.invoice).sort().join(','), theirs = (y.inv || []).map((i) => i.n).sort().join(',');
    return (y.date || '') === (r.date || '') && !!mine && mine === theirs;
  }
  async function keep(say, reading) {
    if (!state.remit || !state.remit.insurer || !attachable().length) return;
    const key = identity(), who = me() || 'UPC scripts', now = Date.now(), done = (state.hist || []).slice();
    // An excess found already moved, that the list doesn't have (moved by hand, CH, 9 Dec 2026): recorded with the
    // patient invoice it went to, so the list follows the patient's payment.
    const before = cachedReg().items[key] || Object.values(cachedReg().items).find(sameRemit) || null;
    const found = [];
    for (const y of attachable()) {
      if (!(y.already > 0) || !y.patientIds || !y.patientIds.length || (before && before.moved && before.moved[y.item.invoice])) continue;
      const to = [];
      for (const id of y.patientIds) { try { to.push({ n: (await UPC.invoice.fetch(id)).number, id }); } catch (e) { to.push({ n: 'invoice ' + id, id }); } }
      found.push({ inv: y.item.invoice, to, amount: y.already });
    }
    try {
      await change((r) => {
        const oldKey = r.items[key] ? key : Object.keys(r.items).find((k) => sameRemit(r.items[k]));
        const was = oldKey ? r.items[oldKey] : null;
        if (oldKey && oldKey !== key) { delete r.items[oldKey]; state.oldKey = oldKey; }   // read again with corrected details: one row, renamed
        const x = was || { key, insurer: state.remit.insurer, date: state.remit.date || '', ref: state.remit.reference || '', total: remitTotal(), moved: {}, hist: [] };
        Object.assign(x, { key, date: state.remit.date || x.date || '', ref: state.remit.reference || x.ref || '', total: remitTotal() });
        if (was && reading) x.hist.push([now, who, 'Read again']);
        if (state.org) x.org = state.org;
        if (state.fileId) x.file = state.fileId;
        x.unfiled = !state.attached;   // read, not attached to its invoices yet (scanned, or not adding up)
        x.inv = attachable().map((y) => ({ n: y.item.invoice, id: String(y.invoiceId), paid: typeof paidOn(y) === 'number' ? paidOn(y) : null,
          fix: y.status === 'fix' || y.status === 'resume' ? (y.shortfall || 0) : 0, check: ['manual', 'check', 'failed'].includes(y.status) }));
        x.moved = x.moved || {};
        attachable().forEach((y) => { if (y.movedTo && y.movedTo.length) x.moved[y.item.invoice] = y.movedTo; });
        found.forEach((f) => {
          if (x.moved[f.inv]) return;
          x.moved[f.inv] = f.to.map((t) => ({ n: t.n, id: String(t.id), f: '', fees: [] }));
          x.hist.push([now, who, 'Excess ' + fmt(f.amount) + ' on ' + f.inv + ' found moved to ' + f.to.map((t) => t.n).join(', ') + ' (not by Remittances)']);
        });
        if (!was) x.hist.push([now, who, 'Read']);
        done.forEach((h) => x.hist.push([now, who, h]));
        x.hist = x.hist.slice(-20);
        if (x.state) x.state.at = 0;   // worked out again on the next check
        r.items[key] = x;
      });
      state.key = key;
      state.hist = [];
    } catch (e) { say('The list of remittances could not be updated (' + (e.message || e) + ').', true); }
  }

  // The last day covered by the bank statements read (Bank statement's shared list), or null.
  async function statementsTo() {
    try {
      const st = UPC.storage('upc-rem:stmts:');
      const d = await UPC.sharedResult('Bank statements').pull(st, 10 * 60e3);
      const ends = Object.keys((d && d.items) || {}).map((k) => UPC.parseDay(k.split('_')[1])).filter((t) => t !== null);
      return ends.length ? Math.max(...ends) : null;
    } catch (e) { return null; }
  }

  // Where each remittance still open stands. Shared, so every PC shows it without checking again.
  // Asked for while a check is running (a remittance just read, CH, 16 Dec 2026: it stayed "Not checked yet"), another
  // check follows it, so what was added meanwhile is included. Skipped while Halaxy asked us to wait: tried again after.
  let refreshing = null, again = false;
  function refresh() {
    if (refreshing) { again = true; return refreshing; }
    refreshing = checkAll().finally(() => {
      refreshing = null;
      if (again) { again = false; refresh().catch(() => {}); }
    });
    return refreshing;
  }
  async function checkAll() {
    const wait = UPC.http.pausedFor();
    if (wait > 0) { setTimeout(() => refresh().catch(() => {}), wait + 1000); return; }
    view.checking = true; view.error = '';
    const started = Date.now();
    live().checking(true);
    if (state.unmount && !state.busy) render();
    try {
      const snap = await freshReg(0);
      if (!Object.keys(snap.items).length) return;
      const open = Object.values(snap.items).filter((x) => !x.settled);
      const states = {};
      if (open.length) {
        const first = Math.min(...open.map((x) => UPC.parseDay(x.date) || Date.now()));
        const unpaid = new Set();
        (await UPC.reports.unpaidLines(UPC.dayLabel(first - 540 * DAY))).forEach((l) => { if (l.invoiceId) unpaid.add(String(l.invoiceId)); });
        const deps = {};
        const stmtTo = await statementsTo();
        for (const x of open) {
          const owed = x.inv.filter((i) => unpaid.has(String(i.id)));
          const moved = x.moved || {};
          const pats = [].concat(...Object.values(moved)).filter((p) => !p.back && unpaid.has(String(p.id)));
          const held = x.held || {};
          const toMove = owed.filter((i) => i.fix > 0 && !moved[i.n]);
          const toCheck = owed.filter((i) => i.check);
          let st;
          if (x.unfiled && owed.length) st = { code: 'file', note: 'Check and attach' };
          else if (toMove.length) st = { code: 'move', note: toMove.map((i) => i.n + ' ' + fmt(i.fix)).join(', ') };
          else if (toCheck.length) st = { code: 'check', note: toCheck.map((i) => i.n).join(', ') };
          else if (owed.length) {
            let ready = false;
            if (x.org && typeof x.total === 'number') {
              try { if (!deps[x.org]) deps[x.org] = await UPC.deposits.list(x.org); ready = deps[x.org].some((d) => d.amount === x.total && d.balance === x.total); }
              catch (e) { /* counted as not in the bank */ }
            }
            // Overdue only once a bank statement read runs to 10 days after its payment date and the money wasn't on it
            // (CH, 16 Dec 2026: statements are read monthly, so days since the payment date alone said overdue too soon).
            // Counted, not a task (CH, 11 Dec 2026).
            const paidOn = UPC.parseDay(x.date), late = !ready && paidOn !== null && stmtTo !== null && stmtTo >= paidOn + LINGER_DAYS() * DAY;
            st = ready ? { code: 'deposit', note: 'Deposit of ' + fmt(x.total) + ' on the profile' }
              : { code: late ? 'late' : 'bank', note: owed.length + ' of ' + x.inv.length + ' invoice' + (x.inv.length === 1 ? '' : 's') + ' unpaid' + (late ? ', not on the bank statement to ' + UPC.dayLabel(stmtTo) : '') };
          } else if (pats.length) st = { code: pats.every((p) => held[p.id]) ? 'held' : 'patient', note: pats.map((p) => p.n).join(', '), pats: pats.map((p) => ({ n: p.n, id: String(p.id) })) };
          else st = { code: 'settled', note: '' };
          st.at = Date.now();
          states[x.key] = st;
        }
      }
      await change((r) => {
        r.checked = Date.now();
        r.checkedFrom = started;
        Object.keys(states).forEach((k) => {
          const x = r.items[k];
          if (!x || x.settled) return;
          x.state = states[k];
          if (states[k].code === 'settled') { x.settled = Date.now(); x.hist.push([Date.now(), 'UPC scripts', 'Settled']); }
        });
      });
    } catch (e) {
      view.error = 'Could not check the remittances: ' + (e.message || e) + '. Try Check now again later.';
      throw e;
    } finally {
      view.checking = false;
      live().checking(false);
      if (state.unmount && !state.busy) render();
    }
  }

  // What counts for the signed-in person: excesses and invoices to check for whoever may move excesses; deposits ready
  // for whoever may apply them. The rest is waiting.
  const myCodes = () => [].concat(canMove() ? ['file', 'move', 'check'] : [], canApply() ? ['deposit', 'late'] : []);
  const forMe = (r) => { const c = myCodes(); return Object.values(r.items).filter((x) => !x.settled && x.state && c.includes(x.state.code)); };
  const NOT_YET = ['Not checked yet', 'wait'];
  const STATUS = { file: ['Not attached', 'warn'], move: ['Excess to move', 'warn'], check: ['Needs checking', 'err'], deposit: ['Deposit to apply', 'info'], late: ['Payment overdue', 'warn'], bank: ['Not in the bank', 'wait'], patient: ['Patient owes excess', 'wait'], held: ['Excess held', 'warn'], settled: ['Settled', 'ok'] };
  function rowHtml(x) {
    const st = x.settled ? STATUS.settled : x.state && !rowHtml.stale ? STATUS[x.state.code] : NOT_YET;
    const invs = (x.inv || []).map((i) => '<a href="' + esc(UPC.base() + '/invoice/' + i.id) + '" target="_blank" rel="noopener">' + esc(i.n) + '</a>').join(', ');
    const hist = (x.hist || []).map((h) => esc(UPC.dayLabel(h[0]) + ' ' + h[2] + (h[1] && h[1] !== 'UPC scripts' ? ' by ' + h[1] : ''))).join('<br>');
    return '<tr data-upc-id="' + esc(x.key) + '"' + (x.key === state.key && state.remit ? ' class="upc-row-open"' : '') + '><td>' + esc(x.insurer) + '</td><td data-sort="' + esc(x.date) + '">' + esc(isoLabel(x.date)) + '</td><td>' + esc(x.ref || '') + '</td>' +
      '<td class="number">' + (typeof x.total === 'number' ? fmt(x.total) : '') + '</td><td>' + invs + '</td>' +
      '<td>' + UPC.ui.page.pill(st[0], st[1]) + (x.state && x.state.note && !x.settled && !rowHtml.stale ? ' ' + esc(x.state.note) : '') + '</td>' +
      '<td class="text-muted">' + hist + '</td>' +
      '<td class="upc-rem-acts"><button type="button" class="btn btn-outline-primary-light" data-act="view" data-key="' + esc(x.key) + '">' + (x.key === state.key && state.remit ? 'Hide' : 'View') + '</button>' +
      (x.file ? '<button type="button" class="btn btn-outline-primary-light" data-act="pdf" data-key="' + esc(x.key) + '">Open PDF</button>' : '') + excessActs(x) + '</td></tr>';
  }
  function listHtml(r, openKey, detail) {
    const withDetail = (x) => rowHtml(x) + (openKey && x.key === openKey && detail ? '<tr data-upc-detail="' + esc(x.key) + '" class="upc-rem-detail-row"><td colspan="8">' + detail + '</td></tr>' : '');
    const all = Object.values(r.items).sort((a, b) => String(a.date).localeCompare(String(b.date)));   // oldest first
    const mine = forMe(r);
    const waiting = all.filter((x) => !x.settled && !mine.includes(x));
    const settled = all.filter((x) => x.settled).sort((a, b) => b.settled - a.settled);
    const table = (id, rows) => '<div class="table-responsive-sm"><table class="table table-striped table-bordered w-100 m-0" data-upc-list="' + id + '"><thead><tr>' +
      '<th>Insurer</th><th>Payment Date</th><th>Reference</th><th class="number">Total</th><th>Invoices</th><th>Status</th><th>History</th><th></th></tr></thead><tbody>' +
      rows.map(withDetail).join('') + '</tbody></table></div>';
    const card = UPC.ui.page.card;
    return '<div class="upc-rem-list">' + card('Needs Action', mine.length, '', table('remit-mine', mine)) + card('In Progress', waiting.length, '', table('remit-waiting', waiting)) +
      (settled.length ? card('Settled', settled.length, 'last 90 days', table('remit-settled', settled)) : '') + '</div>';
  }
  // What each status means (CH, 16 Dec 2026: "a key of all the possible statuses"), in the page's help pop-up since
  // the same day (core's UPC.ui.help), not at the bottom of the page.
  function keyDl() {
    const rows = [
      ['file', 'Read from a scan, or from a layout Remittances doesn\'t know. Check it against the paper copy, then attach it to its invoices.'],
      ['move', 'The insurer paid less than billed. Move the difference to the patient.'],
      ['check', 'An invoice on the remittance doesn\'t match Halaxy.'],
      ['deposit', 'The payment is on the insurer\'s profile. Apply it to the invoices.'],
      ['late', 'Not on a bank statement read that runs to ' + LINGER_DAYS() + ' days or more after the payment date.'],
      ['bank', 'Waiting for the payment, or for a bank statement that would show it.'],
      ['patient', 'The insurer has paid. The patient\'s excess is unpaid.'],
      ['held', 'The patient\'s excess is on hold while they sort it out with the insurer.'],
      ['settled', 'The insurer\'s invoices and the patients\' excesses are all paid.'],
    ].map(([k, t]) => [STATUS[k], t]).concat([[NOT_YET, 'Not checked in Halaxy since it was read, or its last check is out of date (over 10 minutes old, or payments recorded since): it is checked again straight away.']]);
    return '<dl>' + rows.map(([st, t]) => '<dt>' + UPC.ui.page.pill(st[0], st[1]) + '</dt><dd>' + esc(t) + '</dd>').join('') + '</dl>';
  }

  // Held excess (CH, 7 Dec 2026). Per patient invoice an excess went to, while it is unpaid: Hold Excess (anyone; it can
  // be put back exactly, so it takes effect at once with an Undo), and once held, Release and Move Back.
  const heldOf = (x, pid) => (x.held || {})[pid] || null;
  function excessActs(x) {
    if (x.settled || !x.state || !x.state.pats || !x.state.pats.length) return '';
    return x.state.pats.map((p) => {
      const k = ' data-key="' + esc(x.key) + '" data-pid="' + esc(p.id) + '"';
      if (view.backing === x.key + '|' + p.id) return UPC.ui.run.inline('Moving back...');
      if (!heldOf(x, p.id)) return '<button type="button" class="btn btn-outline-primary-light" data-act="hold"' + k + '>Hold excess' + (x.state.pats.length > 1 ? ' ' + esc(p.n) : '') + '</button>';
      return '<button type="button" class="btn btn-outline-primary-light" data-act="release"' + k + '>Release' + (x.state.pats.length > 1 ? ' ' + esc(p.n) : '') + '</button>' +
        (canMove() ? '<button type="button" class="btn btn-outline-primary" data-act="back"' + k + '>Move back' + (x.state.pats.length > 1 ? ' ' + esc(p.n) : '') + '</button>' : '');
    }).join('');
  }
  // The status again from what is already known (no requests), after a hold changes.
  function restate(x) {
    if (!x.state || !x.state.pats || (x.state.code !== 'patient' && x.state.code !== 'held')) return;
    x.state.code = x.state.pats.every((p) => heldOf(x, p.id)) ? 'held' : 'patient';
  }
  async function hold(key, pid, on, quiet) {
    const x0 = cachedReg().items[key];
    const p = x0 && x0.state && (x0.state.pats || []).find((q) => q.id === pid);
    if (!p) return;
    const who = me() || 'UPC scripts';
    try {
      await change((r) => {
        const x = r.items[key];
        if (!x) return;
        x.held = x.held || {};
        if (on) x.held[pid] = [Date.now(), me()]; else delete x.held[pid];
        x.hist.push([Date.now(), who, 'Excess on ' + p.n + (on ? ' held (disputed with the insurer)' : ' released')]);
        x.hist = x.hist.slice(-20);
        restate(x);
      });
    } catch (e) { view.error = 'Not changed: ' + (e.message || e) + '.'; render(); return; }
    render();
    if (quiet) return;
    UPC.ui.toast((on ? 'Held: ' : 'Released: ') + p.n + '.', { kind: 'success', action: { label: 'Undo', fn: () => hold(key, pid, !on, true) } });
    // A card payment already scheduled (Schedule excess pressed before the patient called) isn't stopped by a hold.
    if (on) {
      try {
        const doc = await UPC.http.html('/invoice/' + pid);
        const a = [...doc.querySelectorAll('a[href*="/payment/scheduled/"], [data-modal-href*="/payment/scheduled/"]')].find((y) => /^scheduled\s*\(/i.test(UPC.clean(y.textContent)));
        if (a) { view.error = 'A card payment is still scheduled on ' + p.n + ': ' + UPC.clean(a.textContent) + '. Cancel it on the invoice.'; render(); }
      } catch (e) { /* the hold stands; the invoice is checked again by Schedule excess */ }
    }
  }

  // Move Back: the excess on a held patient invoice back to the insurer invoice it came from, after one confirmation.
  async function moveBack(key, pid) {
    const x = cachedReg().items[key];
    if (!x || view.backing || !canMove()) return;
    const entries = [].concat(...Object.keys(x.moved || {}).map((inv) => x.moved[inv].map((m) => Object.assign({ inv }, m)))).filter((m) => String(m.id) === pid && !m.back);
    if (!entries.length) return;
    const e0 = entries[0], fees = e0.fees && e0.fees.length ? e0.fees : [{ date: null, amount: null }];
    const amounts = await askBack(x, e0, fees);
    if (!amounts) return;
    view.backing = key + '|' + pid; view.error = '';
    render();
    const done = [];
    let failed = null;
    for (let i = 0; i < fees.length; i++) {
      if (!(amounts[i] > 0)) continue;
      try {
        await UPC.rebate.back(e0.f || (x.inv.find((v) => v.n === e0.inv) || {}).id, pid, { amount: amounts[i], date: fees[i].date }, () => {});
        done.push(amounts[i]);
      } catch (err) { failed = err; break; }
    }
    const total = done.reduce((a, b) => a + b, 0);
    const who = me() || 'UPC scripts';
    try {
      await change((r) => {
        const y = r.items[key];
        if (!y) return;
        if (total) {
          y.hist.push([Date.now(), who, 'Excess ' + fmt(total) + ' on ' + e0.n + ' moved back to ' + e0.inv]);
          (y.moved[e0.inv] || []).forEach((m) => { if (String(m.id) === pid && !failed) m.back = Date.now(); });
          if (!failed && y.held) delete y.held[pid];
          if (y.state) y.state.at = 0;
        }
        if (failed) y.hist.push([Date.now(), who, 'Move back on ' + e0.n + ' stopped: ' + (failed.message || failed)]);
        y.hist = y.hist.slice(-20);
      });
    } catch (err) { /* the move itself is reported below */ }
    if (total && x.file) {
      try { await UPC.orgFiles.update(x.file, { append: byWhom('excess moved back ' + e0.n + ' to ' + e0.inv + ' ' + fmt(total) + ' ' + todayLabel()) }); } catch (err) { /* the list has it */ }
    }
    if (failed) {
      view.error = 'Move back stopped: ' + (failed.message || failed);
      if (failed.undone === false) {
        try {
          await UPC.tasks.addToInvoice(pid, { title: 'Remittances stopped on ' + e0.n + ': please check', assignee: TASK_FOR(), priority: 3, due: todayLabel(), by: 'Remittances',
            comment: ['Moving the excess back to ' + e0.inv + ' stopped', String(failed.message || failed)] });
        } catch (err) { /* said on the page */ }
      }
    } else UPC.ui.toast('Moved ' + fmt(total) + ' back to ' + e0.inv + '.', { kind: 'success' });
    view.backing = null;
    render();
    refresh().catch(() => {});
  }
  function askBack(x, e0, fees) {
    return new Promise((resolve) => {
      let answered = false;
      const end = (v) => { if (!answered) { answered = true; resolve(v); } };
      const dlg = UPC.ui.dialog({ title: 'Move Back?', small: true, onClose: () => end(null) });
      dlg.root.setAttribute('data-upc-rem-back', '');
      dlg.body.innerHTML = '<p>Move the excess on ' + esc(e0.n) + ' back to ' + esc(e0.inv) + ' (' + esc(x.insurer) + ')? The patient no longer owes it; ' + esc(x.insurer) + ' owes it on ' + esc(e0.inv) + '.</p>' +
        '<table class="table table-bordered w-100"><tbody>' + fees.map((f, i) => '<tr><th>' + esc(f.date || 'Amount') + '</th><td><input class="form-control" data-amt="' + i + '" inputmode="decimal" value="' + (f.amount ? (f.amount / 100).toFixed(2) : '') + '" aria-label="Amount to move back"></td></tr>').join('') + '</tbody></table>' +
        '<div class="upc-actions"><button type="button" class="btn btn-outline-primary" data-c="no">Cancel</button><button type="button" class="btn btn-primary" data-c="yes">Move back</button></div>';
      dlg.body.addEventListener('click', (ev) => {
        const b = ev.target.closest('[data-c]');
        if (!b) return;
        if (b.dataset.c === 'yes') {
          const a = fees.map((f, i) => UPC.money.cents(dlg.body.querySelector('[data-amt="' + i + '"]').value));
          const bad = a.some((v, i) => v === null || v < 0 || (fees[i].amount && v > fees[i].amount));
          if (bad || !a.some((v) => v > 0)) { dlg.body.querySelector('p').classList.add('upc-err'); return; }
          end(a);
        } else end(null);
        dlg.close();
      });
    });
  }

  // The remittance filed on the insurer's profile, read again here.
  // The PDF filed on the insurer's profile, as a File.
  async function filedPdf(x) {
    const d = await UPC.orgFiles.details(x.file);
    if (!d.fileUrl) throw new Error('the profile does not show its file');
    const res = await UPC.http.fetch(d.fileUrl, { credentials: 'same-origin' });
    if (!res.ok) throw new Error('Halaxy returned ' + res.status);
    return new File([await res.blob()], (d.title || x.key) + '.pdf', { type: 'application/pdf' });
  }
  // View (CH, 9 Dec 2026): a remittance in the list shown again as after reading it, from the reading kept (corrections
  // included), each invoice checked again in Halaxy so the buttons show what is left to do. One read before readings
  // were kept is read again from its PDF.
  async function viewSaved(key) {
    const x = cachedReg().items[key];
    if (!x || state.busy) return;
    view.scrollTo = true;
    state.busy = true;   // at once: a second press while the reading is fetched does nothing
    status('Opening the remittance...');
    let saved = null;
    try { saved = await savedReading(key); } catch (e) { state.busy = false; status('Could not open the remittance (' + (e.message || e) + '). Try again in a minute.'); return; }
    state.busy = false;
    if (!saved) {
      if (!x.file) { status('This remittance was read before readings were kept, and its PDF is not on the profile: read it again.'); return; }
      status('Opening the remittance...');
      try { await handleFile(await filedPdf(x)); } catch (e) { status('Could not open the remittance (' + (e.message || e) + '). Open it from the ' + x.insurer + ' profile instead.'); }
      return;
    }
    // Where it was left (CH, 10 Dec 2026: "why can we not just see where we are up to"): its rows as at its last run,
    // and the runs' steps, with nothing asked of Halaxy. Check now checks it again, with the buttons for what's left.
    const rows = saved.rowsV === ROWS_V && Array.isArray(saved.rows) && saved.rows.every((y) => y && y.status) ? saved.rows.map((y) => unsnapRow(y, saved.remit)).filter((y) => y.item) : null;
    Object.assign(state, { file: null, remit: saved.remit, results: rows || [], applied: false, attached: !x.unfiled, filed: !!x.file, org: x.org || null,
      fileId: x.file || null, filedAs: x.file ? null : '', hist: [], runs: saved.runs || [], key, oldKey: null, run: null,
      rowsAt: rows ? saved.rowsAt || null : null, rowsBy: rows ? saved.rowsBy || '' : '',
      snap: { key, at: rows ? saved.rowsAt || null : null, who: saved.rowsBy || '' } });
    status('');
    render();
    if (!rows) recheckSaved(key);   // kept before rows were: checked again, as before
  }
  // Retry on a remittance being viewed, or one kept without its rows: each invoice checked again in Halaxy.
  async function recheckSaved(key) {
    const x = cachedReg().items[key];
    if (!x || state.busy) return;
    Object.assign(state, { busy: true, snap: null, results: [] });
    const run = state.run = UPC.ui.run.start(0);
    const step = (t, err) => { UPC.ui.run.step(run, t, err); render(); };
    render();
    try {
      if (x.file) { try { state.file = await filedPdf(x); } catch (e) { step('Could not open the PDF on the profile (' + (e.message || e) + '), so it can\'t be attached from here.', true); } }
      await unscan(step);
      await matchAll(run, step);
      noteHeld();
      await keep(step);
      UPC.ui.run.end(run, 'Checked again.');
    } catch (e) {
      console.error('[UPC remittances]', e);
      UPC.ui.run.step(run, 'Stopped: ' + (e.message || e), true);
      UPC.ui.run.end(run, 'Stopped.');
    } finally {
      state.busy = false;
      render();
    }
    await saveReading();
  }
  // Open PDF: the copy filed on the profile, shown in one new tab. The tab is opened first (so the browser doesn't block
  // it) and then shown the PDF itself: Halaxy's own address for the file downloads it into another tab (CH, 10 Dec 2026).
  async function openPdf(key) {
    const x = cachedReg().items[key];
    if (!x || !x.file) return;
    const w = window.open('', '_blank');
    try {
      const f = await filedPdf(x);
      const url = URL.createObjectURL(new Blob([f], { type: 'application/pdf' }));
      if (w) w.location.href = url; else window.open(url, '_blank');
      setTimeout(() => URL.revokeObjectURL(url), 10 * 60e3);
    } catch (e) {
      if (w) w.close();
      status('Could not open the PDF (' + (e.message || e) + '). Open it from the ' + x.insurer + ' profile instead.');
    }
  }

  // Readings (CH, 9 Dec 2026: "reloading loses the detailed information from each prior upload"): each remittance as
  // read, corrections included, with the steps of its last runs, for every PC. The shared list "Remittance readings"
  // (core's sharedResult), { v, at, items: { <its name>: { at, remit, runs: [{ id, at, who, lines: [[text, err]] }] } } };
  // a reading goes when its remittance leaves the list, and the oldest settled ones first if it grows too big.
  // ROWS_V: rows kept by an older version (other wording) are checked again on View rather than shown (CH, 15 Dec 2026).
  const ROWS_V = 2;
  const READ_V = 1, READ_MAX = 140000, RUNS_KEPT = 5, LINES_KEPT = 60;
  const readStore = () => UPC.storage('upc-remit-read:');
  const readings = () => UPC.sharedResult('Remittance readings');
  const cachedReadings = () => { const r = readStore().get('result', null); return r && r.v === READ_V && r.items ? r : { v: READ_V, at: 0, items: {} }; };
  async function savedReading(key) { await readings().pull(readStore(), 0); return cachedReadings().items[key] || null; }
  async function saveReading() {
    // What to keep is taken now: another remittance can be read while this is saved.
    const key = state.key, remit = state.remit, oldKey = state.oldKey;
    if (!key || !remit) return;
    const rows = state.results.length ? state.results.map(snapRow) : null;
    const runs = (state.runs || []).slice();
    const run = state.run;
    if (run && run.lines.length) {
      if (!run.uid) { run.uid = Date.now() + '-' + Math.random().toString(36).slice(2, 8); run.at = Date.now(); }
      const entry = { id: run.uid, at: run.at, who: me(), lines: run.lines.slice(-LINES_KEPT).map((l) => [String(l.t).slice(0, 300), l.err ? 1 : 0]) };
      const i = runs.findIndex((y) => y.id === entry.id);
      if (i >= 0) runs[i] = entry; else runs.push(entry);
    }
    const kept = state.runs = runs.slice(-RUNS_KEPT);
    try {
      await readings().pull(readStore(), 0);
      const all = cachedReadings();
      if (oldKey && oldKey !== key) delete all.items[oldKey];
      const before = all.items[key] || (oldKey && all.items[oldKey]) || {};
      all.items[key] = Object.assign({ at: Date.now(), remit, runs: kept }, rows ? { rows, rowsV: ROWS_V, rowsAt: state.rowsAt || Date.now(), rowsBy: state.rowsBy || me() }
        : { rows: before.rows, rowsV: before.rowsV, rowsAt: before.rowsAt, rowsBy: before.rowsBy });
      const listed = cachedReg().items;
      Object.keys(all.items).forEach((k) => { if (k !== key && !listed[k]) delete all.items[k]; });
      const order = Object.keys(all.items).filter((k) => k !== key)
        .sort((a, b) => ((listed[b] && !listed[b].settled) ? 1 : 0) - ((listed[a] && !listed[a].settled) ? 1 : 0) || all.items[a].at - all.items[b].at);
      while (JSON.stringify(all).length > READ_MAX && order.length) delete all.items[order.shift()];
      all.at = Date.now();
      await readings().push(all);
      readStore().set('result', all);
    } catch (e) { console.warn('[UPC remittances] keeping the reading', e); }
  }

  // The menu's count: remittances for the signed-in person (from the shared list; no requests).
  function paintBadge() {
    const a = document.querySelector('a.' + MENU_CLS);
    if (!a || !window.UPC) return;
    const mine = forMe(cachedReg()), n = mine.length;
    if (UPC.todo) UPC.todo.publish('remittances', { title: 'Remittances', cls: MENU_CLS, href: a.getAttribute('href'), count: n,
      rows: mine.map((x) => x.insurer + ' ' + isoLabel(x.date) + ' ' + fmt(x.total) + ': ' + (STATUS[x.state.code] || [x.state.code])[0].toLowerCase()) });
    let b = a.querySelector('.upc-remit-badge');
    if (!n) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('span'); b.className = 'upc-remit-badge'; a.appendChild(b); }
    const text = n > 99 ? '99+' : String(n);
    if (b.textContent !== text) b.textContent = text;
    const title = n + ' remittance' + (n === 1 ? '' : 's') + ' to act on';
    if (b.title !== title) b.title = title;
  }
  // In the background (visible tab, working hours, someone about): the shared list read every 30 minutes for the
  // count, and checked for the clinic every 3 hours by one PC while any remittance is open.
  async function background() {
    paintBadge();
    if (!UPC.background || !UPC.background.ok() || state.busy) return;
    try { await freshReg(30 * 60e3); } catch (e) { return; }
    paintBadge();
    const r = cachedReg();
    if (!Object.values(r.items).some((x) => !x.settled) || Date.now() - (r.checked || 0) < STALE) return;
    try { if (!(await reg().claim())) return; } catch (e) { return; }
    try { await refresh(); } catch (e) { reg().release(); }
  }

  function bind() {
    sh.addEventListener('click', (e) => {
      const act = e.target.closest('[data-act]');
      if (act && act.dataset.act === 'apply') apply().finally(touchRelated);
      if (act && act.dataset.act === 'recheck') recheck(+act.dataset.i);
      if (act && act.dataset.act === 'addline') addLine();
      if (act && act.dataset.act === 'settotal') setTotal();
      if (act && act.dataset.act === 'retry') retry().finally(touchRelated);
      if (act && act.dataset.act === 'check') refresh().catch(() => {});
      if (act && act.dataset.act === 'view') { if (act.dataset.key === state.key && state.remit) closeOpen(); else viewSaved(act.dataset.key); }
      if (act && act.dataset.act === 'upload') openUpload();
      if (act && act.dataset.act === 'close') closeOpen();
      if (act && act.dataset.act === 'delete') deleteRemit(act.dataset.key);
      if (act && act.dataset.act === 'pdf') openPdf(act.dataset.key);
      if (act && act.dataset.act === 'hold') hold(act.dataset.key, act.dataset.pid, true);
      if (act && act.dataset.act === 'release') hold(act.dataset.key, act.dataset.pid, false);
      if (act && act.dataset.act === 'back') moveBack(act.dataset.key, act.dataset.pid).finally(touchRelated);
    });
    sh.addEventListener('keydown', (e) => {
      const ds = e.target.dataset || {};
      const idx = ds.num !== undefined ? ds.num : ds.paid !== undefined ? ds.paid : ds.line !== undefined ? ds.line.split(':')[0] : null;
      if (idx !== null && e.key === 'Enter') { e.preventDefault(); recheck(+idx); }   // Enter in a correction box checks again
      if (ds.add !== undefined && ds.add !== 'excess' && e.key === 'Enter') { e.preventDefault(); addLine(); }
      if (ds.total !== undefined && e.key === 'Enter') { e.preventDefault(); setTotal(); }
    });
    sh.addEventListener('change', (e) => {
      const t = e.target;
      if (t.type === 'file') { if (view.upload) view.upload.close(); handleFile(t.files[0]); t.value = ''; }
      else if (t.dataset.i) { state.results[+t.dataset.i].selected = t.checked; render(); }
    });
  }

  // Upload remittance: a pop-up to drop the PDF on, or click to choose it (the page's own file box).
  function openUpload() {
    if (state.busy || view.upload) return;
    const dlg = UPC.ui.dialog({ title: 'Upload Remittance', small: true, onClose: () => { view.upload = null; } });
    if (!dlg) return;
    view.upload = dlg;
    dlg.root.classList.add('upc-rem');
    dlg.root.setAttribute('data-upc-remit-upload', '');
    dlg.body.innerHTML = '<div class="upc-rem-drop" tabindex="0" role="button">Drop a remittance PDF here, or click to choose one</div>';
    const drop = dlg.body.querySelector('.upc-rem-drop');
    const choose = () => { const box = sh.querySelector('input[data-upload]'); if (box) box.click(); };
    drop.addEventListener('click', choose);
    drop.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(); } });
    drop.addEventListener('dragover', (e) => { e.preventDefault(); drop.classList.add('on'); });
    drop.addEventListener('dragleave', () => drop.classList.remove('on'));
    drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; dlg.close(); handleFile(f); });
    drop.focus();
  }
  // Close the remittance that is open (its row stays in the list).
  function closeOpen() {
    if (state.busy) return;
    Object.assign(state, { file: null, remit: null, results: [], run: null, snap: null, key: null, oldKey: null, runs: [], applied: false });
    status('');
    render();
  }
  // Delete a remittance from the list (CH, 11 Dec 2026), with its kept reading. What it did in Halaxy stays: the copies
  // attached to invoices and filed on the profile, and any excess moved.
  async function deleteRemit(key) {
    const x = cachedReg().items[key];
    if (!x || state.busy || !canMove()) return;
    const ok = await confirmSimple('Delete Remittance?', '<p>' + esc(x.insurer + ' remittance ' + isoLabel(x.date) + (x.ref ? ', ref ' + x.ref : '') + (typeof x.total === 'number' ? ', ' + fmt(x.total) : '')) +
      ' comes off this list. Its PDF on the ' + esc(x.insurer) + ' profile and on its invoices, and any excess moved, stay as they are.</p>', 'Delete');
    if (!ok) return;
    try {
      await change((r) => { delete r.items[key]; });
      await readings().pull(readStore(), 0);
      const all = cachedReadings();
      if (all.items[key]) { delete all.items[key]; all.at = Date.now(); await readings().push(all); readStore().set('result', all); }
      if (state.key === key) closeOpen(); else render();
      status('Deleted from the list. Upload it again to bring it back.');
    } catch (e) { status('Could not delete it (' + (e.message || e) + '). Try again in a minute.'); }
  }

  function mount() {
    if (state.unmount) return;
    if (!window.UPC) { console.error('[UPC remittances] needs the core library'); return; }
    UPC.ui.nativeStyles();
    if (!document.getElementById('upc-rem-css')) { const st = document.createElement('style'); st.id = 'upc-rem-css'; st.textContent = CSS; document.head.appendChild(st); }
    root = document.createElement('div');
    root.className = 'upc-native';
    root.setAttribute('data-upc-remittances', '');
    sh = root;
    bind();
    render();
    // The page's help pop-up (core's UPC.ui.help; CH, 16 Dec 2026).
    if (UPC.ui.help) UPC.ui.help.set('Remittances', ([
      "<h6>What This Page Is For</h6>",
      "<p>Every insurer remittance (Bupa, WPA, AXA, Aviva), from reading it to the moment everything it pays is settled: matched to its invoices, excesses moved to patients, and the insurer's payment applied once it is in the bank.</p>",
      "<h6>How to Use It</h6>",
      "<ul><li><b>Upload remittance</b> (top right): choose the PDF, typed or scanned. Each line is matched to its invoice and differences are flagged; invoice numbers, amounts and the total can be corrected, and a missing line added, by hand.</li>",
      "<li>A typed remittance that adds up is attached to its invoices and filed on the insurer's profile at once. A scanned one, or one that doesn't add up, is filed on the profile and waits for <b>Attach</b> after you check it against the paper copy.</li>",
      "<li>The button under a remittance shows its next step: <b>Apply excess fixes</b> moves what the insurer didn't pay to the patient (and adds a task to bill them); <b>Attach remittance</b> attaches a checked one to its invoices; <b>Apply payment</b> applies the insurer's deposit, recorded on Bank Statements, once it matches the remittance total. Each asks first. <b>Retry</b> checks every invoice again after anything fails.</li>",
      "<li><b>Hold excess</b> pauses an excess the patient is sorting out with the insurer; <b>Release</b> or <b>Move back</b> follow.</li>",
      "<li>On the list, <b>View</b> shows a remittance again as read, under its row; <b>Open PDF</b> opens the copy on the insurer's profile; <b>Delete</b> takes it off the list only (nothing in Halaxy changes).</li></ul>",
      "<h6>The List</h6>",
      "<dl><dt>Needs Action</dt><dd>Something for you to do now; this is the count on the menu and on To do.</dd><dt>In Progress</dt><dd>Waiting for money or for the patient.</dd><dt>Settled</dt><dd>Everything paid, for 90 days.</dd></dl>",
      "<h6>Status Key</h6>",
      "{KEY}",
      "<h6>Related</h6>",
      "<p>One of the Accounts pages: the tabs across the top (Ready to Bill, Remittances, Bank Statements, Insurer Payments Due, Unpaid Self-Funded Invoices) move between them, each with its count. The same counts show on the menu and on To do.</p>",
    ].join('')).replace('{KEY}', keyDl()));
    state.unmount = UPC.ui.mountPage('Remittances', root, MENU_CLS);
    // The list as every PC sees it, checked again when it is out of date (core's UPC.live), and kept so while open.
    const due = () => { const r = cachedReg(); return Object.keys(r.items).length && !view.checking && live().due({ at: r.checked, started: r.checkedFrom || r.checked }); };
    freshReg(60e3).catch(() => {}).then(() => {
      if (!state.unmount) return;
      if (!state.busy) render();
      if (due()) refresh().catch(() => {});
    });
    state.stopWatch = live().watch((why) => {
      if (!state.unmount) return;
      (why === 'storage' || why === 'change' ? Promise.resolve() : freshReg(60e3).catch(() => {})).then(() => {
        if (!state.unmount) return;
        if (!state.busy) render();
        if (document.visibilityState === 'visible' && due()) refresh().catch(() => {});
      });
    });
  }
  function unmount() {
    if (!state.unmount) return;
    if (state.stopWatch) state.stopWatch();
    state.unmount();
    state.unmount = null;
  }
  const route = () => (location.hash === '#' + ROUTE ? (mount(), loadPending()) : unmount());

  // "Check remittance" on each remittance attached to an invoice (CH, 13 Nov 2026): opens Remittances with that file,
  // to move an excess not moved yet, or add the full details to an older copy. Shown on titles Remittances gives
  // ("Bupa remittance 2026-10-28") and on remittances attached by hand named by their date ("2026-10-28.pdf").
  const PENDING = 'upc-remit-pending';
  const REMIT_TITLE = /remittance|^\d{4}-\d\d-\d\d(\.pdf)?$/i;
  function decorateInvoice() {
    if (!/\/invoice\/\d+\/?$/.test(location.pathname) || location.hash === '#' + ROUTE) return;
    document.querySelectorAll('#invoiceAttachments tbody tr').forEach((tr) => {
      if (tr.querySelector('.upc-remit-check')) return;
      const td = tr.querySelectorAll('td');
      const get = tr.querySelector('a[href*="/file/get/"]');
      if (td.length < 3 || !get || !/\.pdf(\?|$)/i.test(get.getAttribute('href')) || !REMIT_TITLE.test(UPC.clean(td[2].textContent))) return;
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'btn btn-outline-primary btn-sm upc-remit-check';
      b.textContent = 'Check remittance';
      b.addEventListener('click', () => {
        try { sessionStorage.setItem(PENDING, JSON.stringify({ url: get.getAttribute('href'), name: UPC.clean(td[2].textContent).replace(/\.pdf$/i, '') + '.pdf' })); } catch (e) { return; }
        location.hash = ROUTE;
      });
      const span = document.createElement('span');
      span.className = 'upc-native';
      span.appendChild(b);
      td[td.length - 1].appendChild(span);
    });
  }
  async function loadPending() {
    let p = null;
    try { p = JSON.parse(sessionStorage.getItem(PENDING) || 'null'); sessionStorage.removeItem(PENDING); } catch (e) { p = null; }
    if (!p || !p.url || state.busy) return;
    status('Opening the attached remittance...');
    try {
      const res = await UPC.http.fetch(p.url, { credentials: 'same-origin' });
      if (!res.ok) throw new Error('Halaxy returned ' + res.status);
      const blob = await res.blob();
      await handleFile(new File([blob], p.name, { type: 'application/pdf' }));
    } catch (e) { status('Could not open the attached remittance (' + (e.message || e) + '). Download it and load it here instead.'); }
  }

  function start() {
    if (!window.UPC) { console.error('[UPC remittances] needs the core library'); return; }
    // Under Finances (CH, 9 Nov 2026), opening over Halaxy's Invoices page so Halaxy highlights Finances.
    // Remittances opens on any page with its address, so older links to the Finance report still work.
    UPC.ui.ensureMenuItem('Remittances', (section) => {
      const inv = section && [...section.querySelectorAll('a.mainmenu-sublink')].find((a) => /^invoices$/i.test(UPC.clean(a.textContent)));
      return (inv ? inv.getAttribute('href').split('#')[0] : UPC.base() + '/invoice/') + '#' + ROUTE;
    }, MENU_CLS, /^finances?$/i);
    window.addEventListener('hashchange', route);
    route();
    decorateInvoice();
    setInterval(decorateInvoice, 2000);   // Halaxy redraws the attachments after changes (DOM only, no requests)
    setInterval(paintBadge, 5000);   // Halaxy redraws the menu (DOM only)
    setTimeout(() => { background(); setInterval(background, 5 * 60e3); }, 20000);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();

  // For tests and diagnostics: the reading and matching steps on their own.
  window.upcRemittances = { version: VERSION, readPdf, hasText, toRows, understand, detect, matchItem, proposeLines, isoDate, correctItem, checkTotals, amountIn, rangeStates };
})();
