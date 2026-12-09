// ==UserScript==
// @name         UPC Calendar: Booking fee (beta)
// @namespace    https://github.com/UrmstonPhysioClinic/upc-userscripts
// @version      0.2.3
// @homepageURL  https://github.com/UrmstonPhysioClinic/upc-userscripts
// @updateURL    https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/booking-fee.user.js
// @downloadURL  https://raw.githubusercontent.com/UrmstonPhysioClinic/upc-userscripts/main/beta/booking-fee.user.js
// @description  Booking an appointment: once the patient is chosen, an empty fee is filled in (package follow-up, the insurer's assessment or follow-up on a valid referral, or the self-funded assessment or follow-up), with a line saying why. Online 2a. / 2b. bookings: the fee set and the type cleared in the background when the referral is clear (clinic setting), else a task.
// @match        https://*.halaxy.com/a/pr/*
// @run-at       document-idle
// @grant        none
// @noframes
// ==/UserScript==

/*
 * Booking fee (CH, 3 Dec 2026).
 *
 *  - In the appointment form (#RightHandPanel form#pr-appointment, new or edit), once a patient is chosen and the fee is
 *    still empty, the fee is filled in, in this order:
 *      1. A package with sessions left that covers the appointment's day (Packages): SF-FU-Package.
 *      2. One valid referral (dated in the last 6 months, not expired, sessions left or no limit; Packages' shared counts
 *         from the Referral report): that insurer's assessment fee if nothing has been used or booked on it yet, else its
 *         follow-up fee.
 *      3. Otherwise self-funded: the follow-up fee if the patient attended in the last 3 months (clinic setting), else
 *         the assessment fee: SF-FU-30 and SF-IA-45, their codes in Clinic settings (CH, 9 Dec 2026, from the clinic's
 *         fee list; IA-IA / FU-FU before were a wrong guess, so nothing self-funded was filled in).
 *    Two referrals, a package and a referral together, a referral with no sessions left, or no single matching fee:
 *    nothing is filled in, and the line says why. Nor is it self-funded while the patient has a referral over 6 months
 *    old that hasn't expired and has sessions left (CH, 9 Dec 2026): the line says to choose the fee.
 *  - An insurer with a Neuro or Domiciliary fee besides its standard one (Bupa: Bup-FU (AA361) and Bup-FU-Neu (AA355)):
 *    the standard one, unless the referral type says Neuro or Domiciliary (CH, 9 Dec 2026: Bupa referrals got nothing).
 *  - Nothing is filled in once someone has started typing in the fee box while it was working this out.
 *  - The fee is set the way Halaxy's form sends it (capture 3 Dec 2026: the fee's id from the fee list, its amount,
 *    quantity), with its name in the box and its duration. An online booking's appointment type (2a. / 2b.) is cleared
 *    when a referral's fee is filled in, so it saves as a standard booking.
 *  - Never touches a fee someone has chosen, and never saves: the person booking checks and saves as usual.
 *  - Clinic settings: "Fill in the fee when booking" (on), "A new assessment when not seen for" (3 months).
 *  - Online 2a. / 2b. bookings (0.2.0): see the section below. Off until the clinic setting is switched on.
 */
(() => {
  'use strict';
  if (window.__hxBookingFee) return;
  window.__hxBookingFee = true;

  const VERSION = '0.2.3';
  const FILE = 'booking-fee.user.js';
  const U = () => window.UPC;
  const REF_VALID_MONTHS = 6;
  const PACKAGE_FU = 'SF-FU-Package';
  const rule = (k, d) => (U() && U().settings && U().settings.def(k) ? U().settings.get(k) : d);
  const day = (ms) => U().dayLabel(ms);

  function addMonths(ms, n) {
    const d = new Date(ms), dd = d.getDate();
    d.setMonth(d.getMonth() + n);
    if (d.getDate() !== dd) d.setDate(0);
    return d.getTime();
  }

  // ------------------------------------------------------------------ the fee list (one request a day per PC)
  let feesP = null;
  function fees() {
    if (feesP) return feesP;
    feesP = (async () => {
      const st = U().storage('upc-bf:');
      const had = st.get('fees', null);
      if (had && Date.now() - had.at < 864e5 && Array.isArray(had.list)) return had.list;
      const raw = await U().http.json('/funder/fee/data');
      const list = (Array.isArray(raw) ? raw : (raw && raw.data) || []).map((f) => ({ id: f.id, code: String(f.feeNumber || '').trim(), name: String(f.feeName || '').trim(),
        funder: String(f.funder || '').trim(), amount: f.amount, duration: f.duration, current: !f.status || /current/i.test(String(f.status)) }));
      st.set('fees', { at: Date.now(), list });
      return list;
    })();
    feesP.catch(() => { feesP = null; });
    return feesP;
  }
  const byCode = (list, code) => list.filter((f) => f.current && f.code.toLowerCase() === code.toLowerCase());
  // The insurer's assessment (IA) or follow-up (FU) fee: its funder, the code holding IA / FU as a word ("Bup-IA
  // (AA360)", "AXA-FU"); for a funder shared by several insurers (3rd Party Funded), the referral type picks it.
  function insurerFee(list, ref, kind) {
    const word = new RegExp('(^|[^A-Za-z])' + kind + '([^A-Za-z]|$)', 'i');
    let c = list.filter((f) => f.current && f.funder.toLowerCase() === String(ref.f).toLowerCase() && word.test(f.code) && !/package/i.test(f.code));
    // Bupa has a Neuro fee beside each standard one: the standard one, unless the referral type asks for the other.
    const special = /(^|[^a-z])(neu|neuro|dom|domiciliary)([^a-z]|$)/i;
    if (c.length > 1 && !special.test(String(ref.t || ''))) { const plainOnes = c.filter((f) => !special.test(f.code)); if (plainOnes.length) c = plainOnes; }
    if (c.length > 1 && ref.t) {
      const t = ref.t.toLowerCase();
      const narrowed = c.filter((f) => (f.code + ' ' + f.name).toLowerCase().includes(t));
      if (narrowed.length) c = narrowed;
    }
    return c.length === 1 ? c[0] : null;
  }

  // The self-funded assessment or follow-up fee: its code from Clinic settings (SF-IA-45, SF-FU-30), current.
  const selfCode = (kind) => String(rule(kind === 'IA' ? 'bookingFee.sfAssessment' : 'bookingFee.sfFollowUp', kind === 'IA' ? 'SF-IA-45' : 'SF-FU-30') || '').trim();
  function selfFee(list, kind) {
    const c = byCode(list, selfCode(kind));
    return c.length === 1 ? c[0] : null;
  }

  // ------------------------------------------------------------------ deciding
  // Referrals dated in the last 6 months: open (not expired, sessions left or no limit) or used up / expired.
  function validity(refs, at) {
    const recent = (refs || []).filter((r) => r.d >= addMonths(at, -REF_VALID_MONTHS) && r.d <= at + 864e5);
    const open = recent.filter((r) => (r.x === null || r.x === undefined || r.x >= at - 864e5) && (r.l === null || r.l === undefined || r.u + (r.b || 0) < r.l));
    return { open, used: recent.filter((r) => !open.includes(r)) };
  }
  const insurerName = (r) => (r.t && !/^\s*$/.test(r.t) && r.t !== r.f ? r.t : r.f);
  async function decide(patient, at) {
    const list = await fees();
    const P = window.upcPackages && window.upcPackages.forBooking ? await window.upcPackages.forBooking(patient, at) : { pkg: null, refs: [] };
    const { open, used } = validity(P.refs, at);
    if (P.pkg && open.length) return { why: 'A package and a ' + insurerName(open[0]) + ' referral are both open: choose the fee.' };
    if (P.pkg) {
      const f = byCode(list, PACKAGE_FU);
      return f.length === 1 ? { fee: f[0], why: 'Package follow-up: ' + P.pkg.left + ' session' + (P.pkg.left === 1 ? '' : 's') + ' left, expires ' + day(P.pkg.expiry) + '.' }
        : { why: 'Package follow-up fee (' + PACKAGE_FU + ') not found: choose the fee.' };
    }
    if (open.length > 1) return { why: open.length + ' referrals open (' + open.map(insurerName).join(', ') + '): choose the fee.' };
    if (open.length === 1) {
      const r = open[0];
      const first = !r.u && !r.b && !r.a;
      const f = insurerFee(list, r, first ? 'IA' : 'FU');
      const what = insurerName(r) + ' referral from ' + day(r.d);
      if (!f) return { why: what + ': no single ' + (first ? 'assessment' : 'follow-up') + ' fee for ' + r.f + (r.t ? ' (' + r.t + ')' : '') + ', choose the fee.' };
      const n = (r.u || 0) + (r.b || 0) + 1;
      return { fee: f, referral: true, why: what + ': ' + (first ? 'first appointment, initial assessment.' : 'session ' + n + (r.l ? ' of ' + r.l : '') + '.') };
    }
    if (used.length) {
      const r = used[0];
      return { why: insurerName(r) + ' referral from ' + day(r.d) + (r.x && r.x < at ? ' expired on ' + day(r.x) : ' has no sessions left') + ': choose the fee.' };
    }
    // A referral over 6 months old that is still live (not expired, sessions left): not self-funded, a person chooses.
    const older = (P.refs || []).filter((r) => r.d < addMonths(at, -REF_VALID_MONTHS) && !(r.x && r.x < at - 864e5)
      && (r.l === null || r.l === undefined || (r.u || 0) + (r.b || 0) < r.l));
    if (older.length) return { why: insurerName(older[0]) + ' referral from ' + day(older[0].d) + ' is over ' + REF_VALID_MONTHS + ' months old: choose the fee.' };
    // Self-funded: seen in the last N months?
    const months = rule('bookingFee.newAfterMonths', 3);
    const from = addMonths(at, -months);
    let last = null;
    try {
      const evs = await U().calendar.appointments(from, Date.now());
      evs.forEach((e) => {
        const t = Number(e.start) * 1000;
        if (String(e.linkPaGId) !== String(patient) || e.type === 'personal' || t >= Math.min(at, Date.now())) return;
        if (String(e.appointmentStatus || '').trim()) return;   // cancelled, did not attend ... aren't a visit
        if (last === null || t > last) last = t;
      });
    } catch (e) { return { why: 'Appointments could not be read: choose the fee.' }; }
    const kind = last !== null ? 'FU' : 'IA';
    const f = selfFee(list, kind);
    if (!f) return { why: 'Self-funded ' + (kind === 'IA' ? 'assessment' : 'follow-up') + ' fee ' + selfCode(kind) + ' not found: choose the fee.' };
    return { fee: f, why: last !== null ? 'Seen on ' + day(last) + ': follow-up.' : 'Not seen in the last ' + months + ' month' + (months === 1 ? '' : 's') + ': initial assessment.' };
  }

  // ------------------------------------------------------------------ the form
  const fire = (el, type) => el && el.dispatchEvent(new Event(type, { bubbles: true }));
  function fields(form) {
    const pat = form.querySelector('input[name^="form[linkaprpags]"][name$="[linkpag]"]');
    if (!pat) return null;
    const base = pat.name.replace(/\[linkpag\]$/, '');
    const fee = form.querySelector('input[name^="' + base + '[validInvoicelines]"][name$="[fee]"]');
    if (!fee) return null;
    const lb = fee.name.replace(/\[fee\]$/, '');
    return {
      patient: String(pat.value || '').trim(), fee,
      text: document.getElementById('magicEntity-' + fee.id) || (fee.closest('.magicEntity') || form).querySelector('input.fee-name'),
      amount: form.querySelector('input[name="' + lb + '[amount]"]'), quantity: form.querySelector('input[name="' + lb + '[quantity]"]'),
      duration: form.querySelector('input[name="form[duration]"]'), type: form.querySelector('select[name="form[appointmentType]"]'),
      start: form.querySelector('#dp-Start') || form.querySelector('input[name="dp-Start"]'),
    };
  }
  function appointmentDay(f) {
    const v = f.start ? String(f.start.value || '').trim() : '';
    let t = v ? U().parseDay(v) : null;
    if (t === null) { const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(v); if (m) t = new Date(+m[3], +m[2] - 1, +m[1]).getTime(); }
    return t === null ? Date.now() : t + 12 * 3600e3;
  }
  function say(f, text) {
    const host = f.fee.closest('.collection-item') || f.fee.closest('.invoice-line') || f.fee.parentElement;
    let el = host.querySelector('.upc-bf-why');
    if (!text) { if (el) el.remove(); return; }
    if (!el) { el = document.createElement('div'); el.className = 'text-muted small mt-1 upc-bf-why'; host.appendChild(el); }
    el.textContent = text;
  }
  function fill(f, fee, clearType) {
    f.fee.value = String(fee.id);
    if (f.text) f.text.value = fee.name ? fee.name + ' (' + fee.code + ')' : fee.code;
    if (f.amount) f.amount.value = Number(fee.amount || 0).toFixed(2);
    if (f.quantity && !String(f.quantity.value || '').trim()) f.quantity.value = '1';
    if (f.duration && fee.duration && Number(fee.duration) > 0) { f.duration.value = String(fee.duration); fire(f.duration, 'input'); fire(f.duration, 'change'); }
    [f.text, f.fee, f.amount, f.quantity].forEach((el) => { fire(el, 'input'); fire(el, 'change'); });
    if (clearType && f.type && f.type.value) {
      f.type.value = '';
      fire(f.type, 'change');
      try { if (window.jQuery) window.jQuery(f.type).trigger('chosen:updated'); } catch (e) { /* the plain select is right anyway */ }
    }
  }

  const seen = new WeakMap();   // form -> patient already handled
  let busy = false;
  async function check() {
    if (busy || rule('bookingFee.on', 'on') === 'off') return;
    const panel = document.getElementById('RightHandPanel');
    const form = panel && panel.querySelector('form#pr-appointment');
    if (!form) return;
    const f = fields(form);
    if (!f || !f.patient) return;
    if (seen.get(form) === f.patient) return;
    const chosen = (x) => String(x.fee.value || '').trim() || (x.text && String(x.text.value || '').trim());
    if (chosen(f)) { seen.set(form, f.patient); return; }   // someone has chosen the fee
    seen.set(form, f.patient);
    busy = true;
    try {
      const d = await decide(f.patient, appointmentDay(f));
      const now = fields(form);
      if (!now || now.patient !== f.patient || chosen(now) || !form.isConnected) return;   // chosen or typed meanwhile
      const wasType = now.type && now.type.value ? (now.type.options[now.type.selectedIndex] || {}).textContent || '' : '';
      if (d.fee) fill(now, d.fee, !!d.referral && /^\s*2[ab]\./.test(wasType));
      say(now, d.why + (d.fee && d.referral && /^\s*2[ab]\./.test(wasType) ? ' Appointment type ' + wasType.trim().slice(0, 3) + ' removed.' : ''));
      // Someone choosing another fee: the line no longer applies.
      if (d.fee && now.text) now.text.addEventListener('input', () => { if (now.text.value !== (d.fee.name ? d.fee.name + ' (' + d.fee.code + ')' : d.fee.code)) say(now, ''); }, { once: true });
    } catch (e) {
      const message = (e && e.message) || String(e);
      if (/has changed/.test(message)) document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: FILE, message }) }));
      say(f, 'Fee not filled in: ' + message);
    } finally { busy = false; }
  }

  // ------------------------------------------------------------------ online 2a. / 2b. bookings (0.2.0)
  // Online bookings arrive with an appointment type ("2a. Insurance/Referral: Initial Consultation", "2b. ... Follow-up")
  // and no fee. When the clinic setting is on, one PC at a time (claimed in "UPC shared checks: Online bookings") sets the
  // fee on each future one and clears its type, so it becomes a standard booking (CH, 3 Dec 2026), but only when the
  // patient has exactly one open referral (dated in the last 6 months, not expired, sessions left) and no package:
  // 2a. gets that insurer's assessment fee, 2b. its follow-up fee. Anything else is left as it is and becomes a task for
  // the person in "Online bookings needing a fee". Each change is stamped in the appointment's comment. Done through
  // Halaxy's own edit form (capture 3 Dec 2026: POST /calendar/appointment/:practitioner/:id/edit with the fee's id,
  // amount and quantity, and form[appointmentType] empty), then read back.
  const ONLINE = /^\s*2([ab])\.\s/;
  const plain = (html) => String(html || '').replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();
  const GONE = /^(cancelled|rescheduled|declined|rejected|did-not-attend|waiting-list)$/i;
  function formPairs(form) {
    const out = [];
    [...form.querySelectorAll('input[name], select[name], textarea[name]')].forEach((el) => {
      if (!/^form\[/.test(el.name) || el.disabled) return;
      if ((el.type === 'checkbox' || el.type === 'radio') && !el.checked) return;
      if (el.tagName === 'SELECT') { [...el.options].filter((o) => o.selected).forEach((o) => out.push([el.name, o.value])); return; }
      out.push([el.name, el.tagName === 'TEXTAREA' ? el.textContent : el.value]);
    });
    return out;
  }
  async function editForm(path) {
    let doc = null;
    try { doc = (await U().http.popup(path)).doc; } catch (e) { /* the plain page below */ }
    let form = doc && doc.querySelector('form#pr-appointment');
    if (!form) { doc = await U().http.fragment(path); form = doc.querySelector('form#pr-appointment'); }
    if (!form) throw new U().Error('Halaxy\'s appointment edit form has changed (form#pr-appointment not found), so the booking was not changed.');
    return form;
  }
  async function setFee(e, fee, typeText) {
    const path = '/calendar/appointment/' + encodeURIComponent(e.practitionerID) + '/' + encodeURIComponent(e.id) + '/edit';
    const form = await editForm(path);
    let pairs = formPairs(form);
    const pat = pairs.find(([k]) => /^form\[linkaprpags\]\[\d+\]\[linkpag\]$/.test(k));
    if (!pat) throw new U().Error('Halaxy\'s appointment edit form has changed (no patient field), so the booking was not changed.');
    if (String(pat[1]) !== String(e.linkPaGId)) throw new U().Error('The edit form is for another patient, so the booking was not changed.');
    const base = pat[0].replace(/\[linkpag\]$/, '');
    pairs = pairs.filter(([k]) => !k.startsWith(base + '[validInvoicelines]'));
    const at = pairs.findIndex(([k]) => k === pat[0]) + 1;
    pairs.splice(at, 0, [base + '[validInvoicelines][0][fee]', String(fee.id)], [base + '[validInvoicelines][0][amount]', Number(fee.amount || 0).toFixed(2)], [base + '[validInvoicelines][0][quantity]', '1']);
    pairs = pairs.map(([k, v]) => [k, k === 'form[appointmentType]' ? '' : v]);
    if (!pairs.some(([k]) => k === 'form[appointmentType]')) pairs.push(['form[appointmentType]', '']);
    const stampText = U().tasks.comment('Booking fee', ['Online booking: fee set to ' + fee.code + ', appointment type ' + typeText + ' removed']);
    const di = pairs.findIndex(([k]) => k === 'form[description]');
    if (di >= 0) pairs[di] = ['form[description]', (String(pairs[di][1] || '').replace(/\s+$/, '') ? String(pairs[di][1]).replace(/\s+$/, '') + '\n' : '') + stampText];
    else pairs.push(['form[description]', stampText]);
    const res = await U().http.postForm(path, pairs);
    if (!res || res.status !== 'OK') throw new U().Error('Halaxy did not save the booking' + (res && Array.isArray(res.errors) && res.errors.length ? ': ' + res.errors.join(' ') : '.'));
    const after = formPairs(await editForm(path));
    const feeNow = after.find(([k]) => /\[validInvoicelines\]\[\d+\]\[fee\]$/.test(k));
    const typeNow = after.find(([k]) => k === 'form[appointmentType]');
    if (!feeNow || String(feeNow[1]) !== String(fee.id) || (typeNow && typeNow[1])) throw new U().Error('Halaxy accepted the change but the booking does not show it. Check the appointment.');
  }
  async function onlineOne(e, list) {
    const m = ONLINE.exec(plain(e.title));
    const kind = m[1] === 'a' ? 'IA' : 'FU', typeText = '2' + m[1] + '.';
    const at = Number(e.start) * 1000;
    const when = day(at) + ' ' + new Date(at).toTimeString().slice(0, 5);
    const P = await window.upcPackages.forBooking(e.linkPaGId, at);
    const { open, used } = validity(P.refs, at);
    let why = null, fee = null;
    if (P.pkg) why = 'The patient has a package with sessions left.';
    else if (open.length > 1) why = open.length + ' referrals open (' + open.map(insurerName).join(', ') + ').';
    else if (!open.length) why = used.length ? insurerName(used[0]) + ' referral from ' + day(used[0].d) + (used[0].x && used[0].x < at ? ' expired on ' + day(used[0].x) + '.' : ' has no sessions left.') : 'No referral dated in the last ' + REF_VALID_MONTHS + ' months.';
    else {
      const r = open[0];
      const started = (r.u || 0) + (r.b || 0) + (r.a || 0) > 0;
      if (kind === 'IA' && started) why = 'Booked as an initial consultation, but the ' + insurerName(r) + ' referral from ' + day(r.d) + ' is already in use.';
      else if (kind === 'FU' && !started) why = 'Booked as a follow-up, but nothing has been used on the ' + insurerName(r) + ' referral from ' + day(r.d) + ' yet.';
      else if (!(fee = insurerFee(list, r, kind))) why = 'No single ' + (kind === 'IA' ? 'assessment' : 'follow-up') + ' fee for ' + r.f + (r.t ? ' (' + r.t + ')' : '') + '.';
    }
    if (fee) {
      try { await setFee(e, fee, typeText); return 'fixed'; } catch (err) {
        const message = (err && err.message) || String(err);
        if (/has changed/.test(message)) document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: FILE, message }) }));
        why = 'Fee ' + fee.code + ' not set: ' + message;
      }
    }
    const who = rule('bookingFee.taskFor', '');
    if (who) {
      await U().tasks.addToPatient(e.linkPaGId, {
        title: 'Set the fee on the online booking of ' + when, assignee: who, priority: 2, due: day(Date.now()), by: 'Booking fee',
        comment: ['Online booking ' + typeText + ' on ' + when + ' has no fee', why],
      });
    }
    return 'task';
  }
  let onlineBusy = false;
  async function online() {
    if (onlineBusy || rule('bookingFee.onlineFix', 'off') !== 'on' || !window.upcPackages || !window.upcPackages.forBooking) return;
    if (!U() || !U().background || !U().background.ok()) return;
    const st = U().storage('upc-bf:');
    if (Date.now() - st.get('onlineAt', 0) < 15 * 60e3) return;
    onlineBusy = true;
    st.set('onlineAt', Date.now());
    try {
      const now = Date.now();
      const evs = await U().calendar.appointments(now - 864e5, now + 120 * 864e5);
      const todo = evs.filter((e) => e && e.type !== 'personal' && e.linkPaGId && e.practitionerID && !e.invoiceID && Number(e.start) * 1000 > now
        && !GONE.test(String(e.appointmentStatus || '').trim()) && ONLINE.test(plain(e.title)));
      if (!todo.length) return;
      const S = U().shared('Online bookings', { keep: 150 * 864e5 });
      const recs = await S.read(0);
      const fresh = todo.filter((e) => !(recs['a.' + e.id] && recs['a.' + e.id].value));
      if (!fresh.length) return;
      const mine = await S.claim(fresh.map((e) => 'a.' + e.id));
      const list = await fees();
      const outcomes = {};
      for (const e of fresh) {
        if (!mine.includes('a.' + e.id)) continue;
        try { outcomes['a.' + e.id] = await onlineOne(e, list); } catch (err) { outcomes['a.' + e.id] = 'failed'; }
      }
      await S.write(outcomes);
    } finally { onlineBusy = false; }
  }

  function start() {
    setInterval(() => { online().catch(() => {}); }, 60e3);
    setTimeout(() => { online().catch(() => {}); }, 8000);
    // The patient box is Halaxy's own type-ahead, which sets a hidden value without an event we can count on: look twice
    // a second while a form is open (nothing is asked of Halaxy until a patient is chosen).
    setInterval(() => { check().catch(() => {}); }, 500);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();

  window.upcBookingFee = { version: VERSION, decide, insurerFee, online, formPairs };
})();
