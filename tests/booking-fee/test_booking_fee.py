"""
Test for Booking fee, against a mock appointment form (layout as captured 3 Dec 2026) with Packages' counts stubbed.

Checks: once a patient is chosen with the fee empty, the fee is filled in (id, name, amount, quantity, duration) with a
line saying why: package follow-up with sessions left; a valid referral's assessment (nothing used or booked) or follow-up
(session n of the limit), clearing an online booking's 2a. type; self-funded follow-up when seen in the last 3 months,
assessment when not. Not filled, with the reason: two referrals, a referral with no sessions left. A fee already chosen
is left alone. Nothing is saved.

Run:  python3 tests/booking-fee/test_booking_fee.py
"""
import asyncio, datetime, json, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')
SCRIPT = (ROOT / 'beta' / 'booking-fee.user.js').read_text()
NOW = datetime.datetime(2026, 12, 3, 10, 0, tzinfo=datetime.timezone.utc)
FAILS = []
POSTS = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:700]))
    if not ok:
        FAILS.append(name)


def ms(y, m, d):
    return int(datetime.datetime(y, m, d, 9, 0, tzinfo=datetime.timezone.utc).timestamp() * 1000)


FEES = [
    {'id': 101, 'funder': 'Self-Funded', 'feeNumber': 'SF-IA-45', 'feeName': 'Initial Physiotherapy Consultation', 'amount': 65, 'duration': 45, 'status': 'current'},
    {'id': 106, 'funder': 'Self-Funded', 'feeNumber': 'SF-Dom-IA', 'feeName': 'Domiciliary Physiotherapy Assessment', 'amount': 180, 'duration': 120, 'status': 'current'},
    {'id': 107, 'funder': 'Self-Funded', 'feeNumber': 'SF-FU-60', 'feeName': 'Extended Physiotherapy Follow-Up', 'amount': 114, 'duration': 60, 'status': 'current'},
    {'id': 108, 'funder': 'Self-Funded', 'feeNumber': 'SF-FU-SM-30', 'feeName': '30\' Sports Massage', 'amount': 60, 'duration': 30, 'status': 'current'},
    {'id': 102, 'funder': 'Self-Funded', 'feeNumber': 'SF-FU-30', 'feeName': 'Follow-up Physiotherapy Consultation', 'amount': 55, 'duration': 30, 'status': 'current'},
    {'id': 103, 'funder': 'Self-Funded', 'feeNumber': 'SF-FU-Package', 'feeName': 'Package Follow-up Physiotherapy Consultation', 'amount': 0, 'duration': 30, 'status': 'current'},
    {'id': 105, 'funder': 'Self-Funded', 'feeNumber': 'IA-HV', 'feeName': 'Home Visit Assessment', 'amount': 90, 'duration': 60, 'status': 'current'},
    {'id': 104, 'funder': 'Self-Funded', 'feeNumber': 'SF-FU-Package-5', 'feeName': 'Physiotherapy Consultation x 5', 'amount': 270, 'duration': 30, 'status': 'current'},
    {'id': 201, 'funder': 'Bupa', 'feeNumber': 'Bup-IA (AA360)', 'feeName': 'Bupa: Initial Physiotherapy Consultation', 'amount': 50, 'duration': 45, 'status': 'current'},
    {'id': 202, 'funder': 'Bupa', 'feeNumber': 'Bup-FU (AA361)', 'feeName': 'Bupa: Follow-Up Physiotherapy Consultation', 'amount': 40, 'duration': 30, 'status': 'current'},
    {'id': 203, 'funder': 'Bupa', 'feeNumber': 'Bup-FU-Neu (AA355)', 'feeName': 'Follow-Up Physiotherapy Consultation (Neuro)', 'amount': 61, 'duration': 30, 'status': 'current'},
    {'id': 204, 'funder': 'Bupa', 'feeNumber': 'Bup-IA-Neu (AA354)', 'feeName': 'Initial Physiotherapy Consultation (Neuro)', 'amount': 75, 'duration': 30, 'status': 'current'},
    {'id': 301, 'funder': 'AXA Health', 'feeNumber': 'AXA-FU', 'feeName': 'AXA Health: Follow-Up', 'amount': 45, 'duration': 30, 'status': 'current'},
]
# Packages' answer per patient: { pkg, refs } (refs as shared: f funder, t type, d date, x expiry, u used, l limit, b booked, a attended).
BOOKING = {
    9001: {'pkg': {'left': 2, 'expiry': ms(2027, 2, 1), 'size': 5}, 'refs': []},
    9002: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 11, 20), 'x': ms(2027, 5, 20), 'u': 0, 'l': 5, 'b': 0, 'a': 0}]},
    9003: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 10, 1), 'x': ms(2027, 4, 1), 'u': 2, 'l': 5, 'b': 1, 'a': 2}]},
    9004: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 10, 1), 'x': None, 'u': 2, 'l': 5, 'b': 0, 'a': 2},
                                 {'f': 'AXA Health', 't': '', 'd': ms(2026, 11, 1), 'x': None, 'u': 0, 'l': None, 'b': 0, 'a': 0}]},
    9005: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 9, 1), 'x': None, 'u': 4, 'l': 5, 'b': 1, 'a': 4}]},
    9006: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2025, 12, 1), 'x': None, 'u': 1, 'l': 5, 'b': 0, 'a': 1}]},   # over 6 months old: not valid
    9007: {'pkg': None, 'refs': []},
    9008: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2025, 12, 1), 'x': ms(2026, 6, 1), 'u': 1, 'l': 5, 'b': 0, 'a': 1}]},   # old and expired
    9009: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2025, 12, 1), 'x': None, 'u': 5, 'l': 5, 'b': 0, 'a': 5}]},   # old and used up
}
EVENTS = [
    {'id': 1, 'type': 'appointment', 'linkPaGId': 9006, 'start': int(datetime.datetime(2026, 11, 12, 9, tzinfo=datetime.timezone.utc).timestamp()), 'appointmentStatus': '', 'invoiceID': 1},
    {'id': 2, 'type': 'appointment', 'linkPaGId': 9007, 'start': int(datetime.datetime(2026, 6, 12, 9, tzinfo=datetime.timezone.utc).timestamp()), 'appointmentStatus': '', 'invoiceID': 2},
    {'id': 4, 'type': 'appointment', 'linkPaGId': 9008, 'start': int(datetime.datetime(2026, 11, 12, 9, tzinfo=datetime.timezone.utc).timestamp()), 'appointmentStatus': '', 'invoiceID': 4},
    {'id': 5, 'type': 'appointment', 'linkPaGId': 9009, 'start': int(datetime.datetime(2026, 11, 12, 9, tzinfo=datetime.timezone.utc).timestamp()), 'appointmentStatus': '', 'invoiceID': 5},
    {'id': 3, 'type': 'appointment', 'linkPaGId': 9007, 'start': int(datetime.datetime(2026, 11, 20, 9, tzinfo=datetime.timezone.utc).timestamp()), 'appointmentStatus': 'cancelled', 'invoiceID': 3},
]

PAGE = """<!doctype html><html><head><title>Calendar | Halaxy</title></head><body><div id='headerWrapper'></div><div id='RightHandPanel'></div>
<script>
window.HkUser = { linkPrG: 11, pracID: 11, pracName: 'Reception Person' };
const BOOKING = %s;
window.upcPackages = { forBooking: async (p) => { if (String(p) === '9003' && window.slow) await new Promise((r) => setTimeout(r, 1500)); return BOOKING[p] || { pkg: null, refs: [] }; } };
window.newForm = function (type, fee) {
  document.getElementById('RightHandPanel').innerHTML = "<div id='RHI'><form id='pr-appointment'>" +
    "<input type='text' name='form[FakeUTCStart]' value=''><input type='text' id='dp-Start' value='10-Dec-2026'>" +
    "<input type='text' id='magicEntity-form_linkaprpags_1_linkpag' class='form-control me-Text large'><input type='text' class='me-Set' id='form_linkaprpags_1_linkpag' name='form[linkaprpags][1][linkpag]' value=''>" +
    "<div class='col-12 field-line collection-item' id='form_linkaprpags_1_validInvoicelines_1'><div class='form-row'><div class='col'><div class='invoice-line form-row'>" +
    "<div class='input-group magicEntity'><input type='text' id='magicEntity-form_linkaprpags_1_validInvoicelines_1_fee' class='form-control me-Text fee-name' value='" + (fee ? 'Chosen fee' : '') + "'>" +
    "<input class='me-Set form-control' type='text' id='form_linkaprpags_1_validInvoicelines_1_fee' name='form[linkaprpags][1][validInvoicelines][1][fee]' value='" + (fee || '') + "'></div>" +
    "<input class='form-control amount tiny' type='text' name='form[linkaprpags][1][validInvoicelines][1][amount]' value='" + (fee ? '12.00' : '') + "'>" +
    "<input type='text' name='form[linkaprpags][1][validInvoicelines][1][quantity]' value=''></div></div></div></div>" +
    "<input type='text' name='form[duration]' value='30'>" +
    "<select name='form[appointmentType]'><option value=''>Select Appointment Type</option><option value='442'" + (type === '2a' ? ' selected' : '') + ">2a. Insurance/Referral: Initial Consultation</option><option value='443'>2b. Insurance/Referral: Follow-up</option></select>" +
    "</form></div>";
};
window.pick = function (p) { document.querySelector('[name="form[linkaprpags][1][linkpag]"]').value = String(p); };
</script></body></html>""" % json.dumps(BOOKING)

READ = """(() => {
  const g = (n) => (document.querySelector('[name="' + n + '"]') || {}).value;
  const why = document.querySelector('.upc-bf-why');
  return { fee: g('form[linkaprpags][1][validInvoicelines][1][fee]'), text: document.getElementById('magicEntity-form_linkaprpags_1_validInvoicelines_1_fee').value,
    amount: g('form[linkaprpags][1][validInvoicelines][1][amount]'), qty: g('form[linkaprpags][1][validInvoicelines][1][quantity]'), duration: g('form[duration]'),
    type: g('form[appointmentType]'), why: why ? why.textContent : null };
})()"""


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    p = u.path
    if req.method == 'POST':
        POSTS.append(p)
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/funder/fee/data'):
        return await js(FEES)
    if p.endswith('/lookup/practitioner'):
        return await js([{'id': 11, 'name': 'Prac One'}])
    if p.endswith('/calendar/json'):
        q = urllib.parse.parse_qs(u.query)
        lo, hi = int(q['start'][0]), int(q['end'][0])
        return await js({'status': 'OK', 'payload': {'events': [e for e in EVENTS if lo <= e['start'] < hi]}})
    if '/communication-log/' in p:
        return await js({'data': []})
    await route.fulfill(body=PAGE, content_type='text/html')


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch()
        ctx = await browser.new_context(timezone_id='Europe/London')
        await ctx.clock.install(time=NOW.isoformat())
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await pg.wait_for_function('!!window.upcBookingFee')

        async def book(patient, type='', fee=''):
            await pg.evaluate("([t, f]) => newForm(t, f)", [type, fee])
            await pg.wait_for_timeout(700)
            await pg.evaluate('pick(%d)' % patient)
            for _ in range(40):
                await pg.wait_for_timeout(250)
                r = await pg.evaluate(READ)
                if r['why'] is not None or fee:
                    break
            await pg.wait_for_timeout(300)
            return await pg.evaluate(READ)

        r = await book(9001)
        check('package with sessions left: SF-FU-Package, with why', r['fee'] == '103' and r['amount'] == '0.00' and r['qty'] == '1' and r['text'] == 'Package Follow-up Physiotherapy Consultation (SF-FU-Package)'
              and r['why'] == 'Package follow-up: 2 sessions left, expires 01-Feb-2027.', r)
        r = await book(9002, type='2a')
        check('new referral, nothing used: the insurer\'s assessment, its duration; an online 2a. type cleared',
              r['fee'] == '201' and r['amount'] == '50.00' and r['duration'] == '45' and r['type'] == ''
              and r['why'] == 'Bupa referral from 20-Nov-2026: first appointment, initial assessment. Appointment type 2a. removed.', r)
        r = await book(9003)
        check('referral in use: the follow-up, numbered after those used and booked', r['fee'] == '202' and r['why'] == 'Bupa referral from 01-Oct-2026: session 4 of 5.', r)
        r = await book(9004)
        check('two referrals open: nothing filled in, said why', r['fee'] == '' and r['why'] == '2 referrals open (Bupa, AXA Health): choose the fee.', r)
        r = await book(9005)
        check('referral with no sessions left: nothing filled in, said why', r['fee'] == '' and r['why'] == 'Bupa referral from 01-Sep-2026 has no sessions left: choose the fee.', r)
        r = await book(9006)
        check('referral over 6 months old but still live (CH, 9 Dec 2026: a Bupa patient was given the self-funded fee): not self-funded, choose the fee',
              r['fee'] == '' and r['why'] == 'Bupa referral from 01-Dec-2025 is over 6 months old: choose the fee.', r)
        r = await book(9008)
        check('an old referral that has expired; seen in the last 3 months: self-funded follow-up', r['fee'] == '102' and r['why'] == 'Seen on 12-Nov-2026: follow-up.', r)
        r = await book(9009)
        check('an old referral used up: self-funded follow-up', r['fee'] == '102' and r['why'] == 'Seen on 12-Nov-2026: follow-up.', r)
        r = await book(9007)
        check('last seen 6 months ago (a cancelled one doesn\'t count): self-funded assessment', r['fee'] == '101' and r['why'] == 'Not seen in the last 3 months: initial assessment.', r)
        r = await book(9003, fee='999')
        check('a fee already chosen is left alone', r['fee'] == '999' and r['amount'] == '12.00' and r['why'] is None, r)
        # Someone typing in the fee box while it is still working it out: left alone
        await pg.evaluate("window.slow = true; newForm('', '')")
        await pg.wait_for_timeout(700)
        await pg.evaluate("pick(9003)")
        await pg.wait_for_timeout(300)
        await pg.evaluate("document.getElementById('magicEntity-form_linkaprpags_1_validInvoicelines_1_fee').value = 'Bupa F'")
        await pg.wait_for_timeout(2500)
        r = await pg.evaluate(READ)
        check('typing in the fee box meanwhile: nothing filled in', r['fee'] == '' and r['text'] == 'Bupa F', r)
        await pg.evaluate("window.slow = false")
        check('nothing saved', not POSTS, POSTS)
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
