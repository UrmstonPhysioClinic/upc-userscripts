"""
Test for Packages, against a mock Halaxy calendar and Invoices report (invented patients). Clock: 03-Dec-2026 10:00.

Checks: in an appointment's sidebar, after Fees, a "Package" section like Halaxy's claim section: size, start, which
session this appointment is, booked, left, and the expiry with "(used / size sessions used)". Attended and did-not-attend
use a session, cancelled doesn't, booked counts as booked; a package on one invoice is paired with its appointments in
date order; warnings for a session beyond the package, after it expired (with sessions unused), and a normal fee while
sessions are left; nothing for a patient with no package; one report request for several sidebars.

Run:  python3 tests/packages/test_packages.py
"""
import asyncio, datetime, json, re, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')
SCRIPT = (ROOT / 'beta' / 'packages.user.js').read_text()
NOW = datetime.datetime(2026, 12, 3, 10, 0, tzinfo=datetime.timezone.utc)
FAILS = []
S = {'log': []}
MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
FEES = {'SF-FU-Package-5': 'Physiotherapy Consultation x 5', 'SF-IA-Package-5': 'Physiotherapy Consultation x 5 (inc. assessment)',
        'SF-FU-Package': 'Package Follow-up Physiotherapy Consultation', 'SF-FU': 'Follow-Up Physiotherapy Consultation', 'AXA-FU': 'AXA Health: Follow-Up'}
STATUS = {'': 'Attended', 'did-not-attend': 'Did not attend', 'cancelled': 'Cancelled'}


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:700]))
    if not ok:
        FAILS.append(name)


def ts(m, d):
    return int(datetime.datetime(2026 if m <= 12 else 2027, m if m <= 12 else m - 12, d, 9, 0, tzinfo=datetime.timezone.utc).timestamp())


def hx(t):
    x = datetime.datetime.fromtimestamp(t, datetime.timezone.utc)
    return '%02d-%s-%d' % (x.day, MON[x.month - 1], x.year)


EVENTS, INVOICES = [], {}
_ids = {'ev': 7000, 'inv': 500}


def appt(patient, m, d, code, status='', invoice=None, payer=None):
    _ids['ev'] += 1
    t = ts(m, d)
    if invoice is None:
        _ids['inv'] += 1
        invoice = _ids['inv']
        INVOICES[invoice] = {'payer': payer or 'Patient %d' % patient, 'payerId': 'P-%d' % patient, 'lines': []}
    future = t > NOW.timestamp()
    INVOICES[invoice]['lines'].append({'day': t, 'code': code, 'status': 'Booked' if future and not status else STATUS[status]})
    EVENTS.append({'id': _ids['ev'], 'type': 'appointment', 'start': t, 'end': t + 2700, 'linkPaGId': patient, 'patientID': patient + 100,
                   'invoiceID': invoice, 'appointmentStatus': status, 'practitionerID': 11, 'title': 'Appt'})
    return _ids['ev']


# A: a package of 5 follow-ups; one cancelled, one DNA; then two booked, the second beyond the package.
A = {}
A['p'] = appt(9001, 10, 1, 'SF-FU-Package-5')
appt(9001, 10, 8, 'SF-FU-Package')
appt(9001, 10, 15, 'SF-FU-Package', 'cancelled')
appt(9001, 10, 22, 'SF-FU-Package', 'did-not-attend')
appt(9001, 10, 29, 'SF-FU-Package')
A['s5'] = appt(9001, 12, 10, 'SF-FU-Package')
A['s6'] = appt(9001, 12, 17, 'SF-FU-Package')
# B: a package with assessment from 01-Jul, expired 01-Nov with sessions unused; one booked after it.
appt(9002, 7, 1, 'SF-IA-Package-5')
appt(9002, 7, 8, 'SF-FU-Package')
B = appt(9002, 12, 11, 'SF-FU-Package')
# C: a whole package on one invoice (as live, 3 Dec 2026): 5 appointments share it.
appt(9003, 11, 2, 'SF-IA-Package-5')
inv_c = _ids['inv']
C = [None]
for d, st in [(9, ''), (16, ''), (23, ''), (30, 'did-not-attend')]:
    C.append(appt(9003, 11, d, 'SF-FU-Package', st, invoice=inv_c))
# D: a package started 20-Nov, then a normal self-funded fee booked while sessions are left.
appt(9004, 11, 20, 'SF-FU-Package-5')
D = appt(9004, 12, 9, 'SF-FU')
# E: an insurance patient, no package.
E = appt(9005, 12, 8, 'AXA-FU')

COLS = ['Invoice / Deposit', 'Date', 'Due Date', 'Practitioner', 'Payer ID', 'Payer', 'Funder', 'Category', 'Fee', 'Quantity', 'Appointment Status',
        'Tax', 'Amount', 'Payments', '', 'Date', 'Method', 'Payments Inc. Fees', 'Balance', '']


def report_html():
    head = "<thead><tr><th colspan='13'>Fees &amp; Charges</th><th colspan='7'>Payments</th></tr><tr>%s</tr></thead>" % ''.join('<th>%s</th>' % c for c in COLS)
    body = ''
    for iid, inv in INVOICES.items():
        for k, l in enumerate(inv['lines']):
            first = k == 0
            v = {'Invoice / Deposit': "<a href='/a/pr/555/invoice/%d'>UPC-0%d</a>" % (iid, iid) if first else '', 'Date': hx(inv['lines'][0]['day']) if first else '',
                 'Practitioner': 'Prac One' if first else '', 'Payer ID': inv['payerId'] if first else '', 'Payer': inv['payer'] if first else '',
                 'Funder': 'Self-Funded' if first else '', 'Category': 'Treatment', 'Fee': FEES[l['code']] + ' - ' + l['code'], 'Quantity': '1',
                 'Appointment Status': l['status'], 'Tax': '£ 0.00', 'Amount': '£ 0.00'}
            body += '<tr>' + ''.join('<td>%s</td>' % v.get(c, '') for c in COLS[:14]) + '<td></td><td></td><td></td><td></td><td></td><td></td></tr>'
    body += "<tr><td colspan='12'>Total</td><td>£ 999.00</td></tr>"
    return "<html><body><table class='table-report'>%s<tbody>%s</tbody></table></body></html>" % (head, body)


PAGE = """<!doctype html><html><head><title>Calendar | Halaxy</title></head><body><div id='headerWrapper'></div><div id='RightHandPanel'></div>
<script>
window.HkUser = { linkPrG: 11, pracID: 11, pracName: 'Reception Person' };
const EVENTS = %s;
window.HkCalendar = { eventsView: { model: { models: EVENTS.map((e) => ({ id: e.id, attributes: e, get: (k) => e[k] })) } } };
window.showSidebar = function (id) {
  document.getElementById('RightHandPanel').innerHTML = "<div id='RHI'><div class='content'><form id='pr-appointment'>" +
    "<div class='border-bottom-medium pb-3 pt-2'><a class='editAppointment btn icon pr-0' href='/a/pr/555/calendar/appointment/11/" + id + "/edit' data-appointmentid='" + id + "'></a></div>" +
    "<div class='border-bottom-medium pb-3'><div class='control-group full-width border-bottom-0'><div class='secondary px-3'><h3 class='pl-0'>Fees</h3>" +
    "<table class='appointment-detail-fee-table'><tbody><tr><td>Fee</td></tr></tbody></table></div></div></div>" +
    "<div class='border-bottom-medium pb-3 upc-t-next'><fieldset class='pl-3'>Next appointment</fieldset></div></form></div></div>";
};
</script></body></html>""" % json.dumps(EVENTS)


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    p = u.path
    S['log'].append(p)
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/report/finance/0'):
        q = urllib.parse.parse_qs(u.query)
        S.setdefault('reports', []).append(q.get('type', [''])[0])
        await asyncio.sleep(0.2)
        return await route.fulfill(body=report_html(), content_type='text/html')
    if p.endswith('/lookup/practitioner'):
        return await js([{'id': 11, 'name': 'Prac One'}])
    if p.endswith('/calendar/json'):
        q = urllib.parse.parse_qs(u.query)
        lo, hi = int(q['start'][0]), int(q['end'][0])
        return await js({'status': 'OK', 'payload': {'events': [e for e in EVENTS if lo <= e['start'] < hi]}})
    if '/communication-log/' in p or '/organisation/' in p:
        return await js({'data': []})
    await route.fulfill(body=PAGE, content_type='text/html')


SECTION = """(() => {
  const box = document.querySelector('#RightHandPanel [data-upc-packages]');
  if (!box) return null;
  const prev = box.previousElementSibling && box.previousElementSibling.querySelector('table.appointment-detail-fee-table') ? 'after Fees' : 'elsewhere';
  return { where: prev, head: (box.querySelector('h3') || {}).textContent,
    rows: [...box.querySelectorAll('.viewRow')].map((r) => [r.querySelector('.label').textContent, r.querySelector('.data').textContent]),
    warn: [...box.querySelectorAll('.alert')].map((a) => a.textContent) };
})()"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1300, 'height': 900}, timezone_id='Europe/London')
        await ctx.clock.install(time=NOW.isoformat())
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await pg.wait_for_function('!!window.upcPackages')

        async def side(id, expect=True):
            await pg.evaluate('showSidebar(%d)' % id)
            if expect:
                await pg.wait_for_selector('#RightHandPanel [data-upc-packages][data-id="%d"]' % id, timeout=15000)
            else:
                await pg.wait_for_timeout(1500)
            return await pg.evaluate(SECTION)

        a5 = await side(A['s5'])
        check('A, session 5: a Package section after Fees, laid out like Halaxy\'s claim section', a5 and a5['where'] == 'after Fees' and a5['head'] == 'Package', a5)
        check('A, session 5: attended and DNA used, cancelled not; two booked; expiry 4 months on with the count in brackets',
              a5 and a5['rows'] == [['Package', '5 sessions'], ['Started', '01-Oct-2026'], ['This appointment', 'Session 5 of 5'], ['Booked', '2'], ['Left', '0'],
                                    ['Expiry', '01-Feb-2027 (4 / 5 sessions used)']] and a5['warn'] == [], a5)
        a6 = await side(A['s6'])
        check('A, session 6: warned beyond the package', a6 and ['This appointment', 'Session 6 of 5'] in a6['rows'] and a6['warn'] == ['Session 6 of a 5-session package: beyond the package.'], a6)
        b = await side(B)
        check('B: booked after the package expired, with sessions unused',
              b and ['Expiry', '01-Nov-2026 (2 / 5 sessions used)'] in b['rows'] and b['warn'] == ['After the package expired on 01-Nov-2026.', 'Expired on 01-Nov-2026 with 3 sessions unused.'], b)
        c4 = await side(C[3])
        check('C: a package on one invoice paired with its appointments in date order (the 3rd follow-up is session 4)',
              c4 and ['This appointment', 'Session 4 of 5'] in c4['rows'] and ['Expiry', '02-Mar-2027 (5 / 5 sessions used)'] in c4['rows'] and ['Package', '5 sessions (inc. assessment)'] in c4['rows'], c4)
        d = await side(D)
        check('D: a normal fee while the package has sessions left', d and d['warn'] == ['This appointment has a normal fee, but the package has 4 sessions left.'], d)
        e = await side(E, expect=False)
        check('E: nothing for a patient with no package', e is None, e)
        check('one Invoices report request (type 18) for all of them', S.get('reports') == ['18'], S.get('reports'))
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
