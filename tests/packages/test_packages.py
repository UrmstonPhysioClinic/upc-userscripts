"""
Test for Packages, against a mock Halaxy calendar and Invoices report (invented patients). Clock: 03-Dec-2026 10:00.

Checks: in an appointment's sidebar, after Fees, a "Package" section like Halaxy's claim section: size, start, which
session this appointment is, booked, left, and the expiry with "(used / size sessions used)". Attended and did-not-attend
use a session, cancelled doesn't, booked counts as booked; a package on one invoice is paired with its appointments in
date order; warnings for a session beyond the package, after it expired (with sessions unused), and a normal fee while
sessions are left; nothing for a patient with no package; one report request for several sidebars. Calendar badges
"[n/size]" listed for Calendar controls. Only people in "Extend a package or excuse a DNA" see the buttons; "Don't Count
This DNA" and Extend write stamped lines to the patient's "UPC packages" Admin Note, which the count then follows.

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
S = {'log': [], 'user': 'Other Person', 'notes': {('organisation', 78842): [{'id': 49000, 'html': '<p>UPC clinic settings</p><p>packages.canChange = Reception Person</p>'}]}}
MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
FEES = {'SF-FU-Package-5': 'Physiotherapy Consultation x 5', 'SF-IA-Package-5': 'Physiotherapy Consultation x 5 (inc. assessment)',
        'SF-FU-Package': 'Package Follow-up Physiotherapy Consultation', 'SF-FU': 'Follow-Up Physiotherapy Consultation', 'AXA-FU': 'AXA Health: Follow-Up',
        'Bup-FU (AA361)': 'Bupa: Follow-Up Physiotherapy Consultation'}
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


def appt(patient, m, d, code, status='', invoice=None, payer=None, funder='Self-Funded'):
    _ids['ev'] += 1
    t = ts(m, d)
    if invoice is None:
        _ids['inv'] += 1
        invoice = _ids['inv']
        INVOICES[invoice] = {'payer': payer or 'Patient %d' % patient, 'payerId': 'P-%d' % patient, 'funder': funder, 'lines': []}
    future = t > NOW.timestamp()
    INVOICES[invoice]['lines'].append({'day': t, 'code': code, 'status': 'Booked' if future and not status else STATUS[status]})
    EVENTS.append({'id': _ids['ev'], 'type': 'appointment', 'start': t, 'end': t + 2700, 'linkPaGId': patient, 'patientID': patient + 100,
                   'invoiceID': invoice, 'appointmentStatus': status, 'practitionerID': 11, 'title': 'Appt'})
    return _ids['ev']


# A: a package of 5 follow-ups; one cancelled, one DNA; then two booked, the second beyond the package.
A = {}
A['p'] = appt(9001, 10, 1, 'SF-FU-Package-5')
appt(9001, 10, 8, 'SF-FU-Package')
A['cx'] = appt(9001, 10, 15, 'SF-FU-Package', 'cancelled')
A['dna'] = appt(9001, 10, 22, 'SF-FU-Package', 'did-not-attend')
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
E = appt(9005, 12, 8, 'AXA-FU', funder='AXA Health')
# F: a Bupa referral from 01-Nov, limit 5, Halaxy's used count 3 (one added by hand for a billable non-attendance).
F = [appt(9006, 11, 5, 'Bup-FU (AA361)', funder='Bupa'), appt(9006, 11, 12, 'Bup-FU (AA361)', funder='Bupa'),
     appt(9006, 12, 10, 'Bup-FU (AA361)', funder='Bupa'), appt(9006, 12, 17, 'Bup-FU (AA361)', funder='Bupa')]
F.append(appt(9006, 10, 1, 'Bup-FU (AA361)', funder='Bupa'))   # before the referral's date: not counted
# G: an AXA referral with no limit, used 1.
G = [appt(9007, 11, 20, 'AXA-FU', funder='AXA Health'), appt(9007, 12, 8, 'AXA-FU', funder='AXA Health')]
REFERRALS = [(9006, 'Bupa', 'Bupa', '01-Nov-2026', '01-May-2027', '3 / 5 appointments attended'),
             (9006, 'Bupa', 'Bupa', '01-Jun-2026', '', '5 / 5 appointments attended'),   # an older referral: the latest is used
             (9007, 'AXA Health', '', '15-Nov-2026', '', '1 appointment attended')]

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
                 'Funder': inv['funder'] if first else '', 'Category': 'Treatment', 'Fee': FEES[l['code']] + ' - ' + l['code'], 'Quantity': '1',
                 'Appointment Status': l['status'], 'Tax': '£ 0.00', 'Amount': '£ 0.00'}
            body += '<tr>' + ''.join('<td>%s</td>' % v.get(c, '') for c in COLS[:14]) + '<td></td><td></td><td></td><td></td><td></td><td></td></tr>'
    body += "<tr><td colspan='12'>Total</td><td>£ 999.00</td></tr>"
    return "<html><body><table class='table-report'>%s<tbody>%s</tbody></table></body></html>" % (head, body)


def referral_html():
    cols = ['Patient', 'Referrer', 'Practice Name', 'Recipient', 'Funder', 'Referral Type', 'Referral Date', 'Expiry Date', 'Status', 'Limit', 'Patient Status', 'GBP Limit']
    body = ''.join('<tr>' + ''.join('<td>%s</td>' % v for v in ["<a href='/a/pr/555/patient/%d'>Patient %d</a>" % (p, p), '', '', '', f, t, d, x, '', lim, 'Claimant', '']) + '</tr>'
                   for p, f, t, d, x, lim in REFERRALS)
    return "<html><body><table class='table-report'><thead><tr>%s</tr></thead><tbody>%s</tbody></table></body></html>" % (''.join('<th>%s</th>' % c for c in cols), body)


PAGE = """<!doctype html><html><head><title>Calendar | Halaxy</title></head><body><div id='headerWrapper'></div><div id='RightHandPanel'></div>
<script>
window.HkUser = { linkPrG: 11, pracID: 11, pracName: USER };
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
    if p.endswith('/report/finance/0') and S.get('denyReports'):
        S.setdefault('denied', []).append(p)
        return await route.fulfill(body='<html><body><h1>Error deleting report</h1></body></html>', content_type='text/html')
    if p.endswith('/report/finance/0'):
        q = urllib.parse.parse_qs(u.query)
        S.setdefault('reports', []).append(q.get('type', [''])[0])
        await asyncio.sleep(0.2)
        return await route.fulfill(body=report_html(), content_type='text/html')
    if p.endswith('/report/referral/0'):
        S.setdefault('referralReports', []).append(urllib.parse.parse_qs(u.query).get('referralDateStart', [''])[0])
        return await route.fulfill(body=referral_html(), content_type='text/html')
    if p.endswith('/lookup/practitioner'):
        return await js([{'id': 11, 'name': 'Prac One'}])
    if p.endswith('/calendar/json'):
        q = urllib.parse.parse_qs(u.query)
        lo, hi = int(q['start'][0]), int(q['end'][0])
        return await js({'status': 'OK', 'payload': {'events': [e for e in EVENTS if lo <= e['start'] < hi]}})
    m = re.match(r'^/a/pr/555/communication-log/(linkPaG|organisation)/(\d+)/list-data$', p)
    if m:
        key = ('patient' if m.group(1) == 'linkPaG' else 'organisation', int(m.group(2)))
        return await js({'data': [{'id': n['id'], 'date': '2026-12-01 10:00:00', 'privacy': 'All', 'creator': 'Carl Healy', 'isImportant': False,
                                   'content': '\n<p class="font-weight-bold">Log Notes</p>\n' + n['html'] + '\n<div class="form-row mt-4">\n    </div>\n'} for n in reversed(S['notes'].get(key, []))]})
    m = re.match(r'^/a/pr/555/communication-log/(linkPaG|organisation)/(\d+)/(new|(\d+)/edit)$', p)
    if m:
        key = ('patient' if m.group(1) == 'linkPaG' else 'organisation', int(m.group(2)))
        if req.method == 'GET':
            old = next((n for n in S['notes'].get(key, []) if str(n['id']) == m.group(4)), None)
            return await js({'status': 'FORM', 'message': "<form id='adminNoteForm'><input type='hidden' name='form[_token]' value='tn'><select name='form[privacy]'><option value='3' selected>All</option></select><textarea name='form[logContent]'>%s</textarea></form>" % (old['html'] if old else '')})
        form = {k: v[0] for k, v in urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True).items()}
        S.setdefault('writes', []).append((key, m.group(3)))
        if m.group(4):
            next(n for n in S['notes'][key] if str(n['id']) == m.group(4))['html'] = form['form[logContent]']
        else:
            S['notes'].setdefault(key, []).append({'id': 50000 + len(S['writes']), 'html': form['form[logContent]']})
        return await js({'status': 'CLOSE', 'url': '/a/pr/555/communication-log'})
    if '/communication-log/' in p or '/organisation/' in p:
        return await js({'data': []})
    await route.fulfill(body=PAGE.replace('USER', json.dumps(S['user'])), content_type='text/html')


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
        check('one Invoices report request (type 18) and one Referral report (from 2 years back) for all of them', S.get('reports') == ['18'] and S.get('referralReports') == ['03-Dec-2024'], (S.get('reports'), S.get('referralReports')))
        bad = await pg.evaluate("JSON.parse(localStorage.getItem('upc-pkg:badges') || '{}')")
        want = {str(A['p']): '1/5', str(A['dna']): '3/5', str(A['s5']): '5/5', str(A['s6']): '6/5', str(C[3]): '4/5'}
        check('calendar badges listed for Calendar controls: session number of size; none for a cancelled one', all(bad.get(k) == v for k, v in want.items()) and str(A['cx']) not in bad and str(E) not in bad, bad)
        refb = [bad.get(str(x)) for x in F] + [bad.get(str(x)) for x in G]
        check('referral badges: numbered back from Halaxy\'s used count (raised by hand), booked ones after it, the latest referral only; no limit: the number alone',
              refb == ['2/5', '3/5', '4/5', '5/5', None, '1', '2'], refb)
        shared = [n for n in S['notes'].get(('organisation', 78842), []) if 'UPC shared list: Session counts' in n['html']]
        check('the counts shared through UPC scripts (settings) for the other PCs, without names', len(shared) == 1 and 'Patient' not in re.sub(r'UPC shared list: Session counts', '', shared[0]['html']), [n['html'][:200] for n in shared])
        check('no buttons for someone not in "Extend a package or excuse a DNA"', not await pg.evaluate("!!document.querySelector('[data-upc-pkg]')"))
        notes_read = [x for x in S['log'] if '/communication-log/linkPaG/' in x]
        check('the patient\'s notes read (once per patient) for package patients only', sorted(set(notes_read)) == sorted({'/a/pr/555/communication-log/linkPaG/%d/list-data' % i for i in (9001, 9002, 9003, 9004)}), notes_read)

        # Another PC: reads the shared counts, runs no report.
        ctx2 = await browser.new_context(viewport={'width': 1300, 'height': 900}, timezone_id='Europe/London')
        await ctx2.clock.install(time=(NOW + datetime.timedelta(minutes=2)).isoformat())
        await ctx2.route('https://eu.halaxy.com/**', halaxy)
        await ctx2.add_init_script(CORE)
        await ctx2.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
        pg2 = await ctx2.new_page()
        await pg2.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await pg2.wait_for_function('!!window.upcPackages')
        await pg2.evaluate('showSidebar(%d)' % A['s5'])
        await pg2.wait_for_selector('#RightHandPanel [data-upc-packages][data-id="%d"]' % A['s5'], timeout=15000)
        other = await pg2.evaluate(SECTION)
        check('another PC: the same count from the shared result, no report run', other and ['This appointment', 'Session 5 of 5'] in other['rows'] and S.get('reports') == ['18'] and len(S.get('referralReports')) == 1, (other, S.get('reports')))
        await ctx2.close()

        # A login that can't run Finance reports (Diana, 11 Dec 2026), 40 minutes on: the shared counts, no error box,
        # and the reports not tried again on the next appointment.
        S['denyReports'] = True
        ctx3 = await browser.new_context(viewport={'width': 1300, 'height': 900}, timezone_id='Europe/London')
        await ctx3.clock.install(time=(NOW + datetime.timedelta(minutes=40)).isoformat())
        await ctx3.route('https://eu.halaxy.com/**', halaxy)
        await ctx3.add_init_script(CORE)
        await ctx3.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
        pg3 = await ctx3.new_page()
        await pg3.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await pg3.wait_for_function('!!window.upcPackages')
        await pg3.evaluate('showSidebar(%d)' % A['s5'])
        for _ in range(12):   # core waits 20 s and asks for a report again before giving up on it
            await pg3.clock.run_for(2500)
            await pg3.wait_for_timeout(50)
        await pg3.wait_for_selector('#RightHandPanel [data-upc-packages][data-id="%d"]' % A['s5'], timeout=15000)
        no_access = await pg3.evaluate(SECTION)
        box = await pg3.evaluate("!!document.querySelector('#RightHandPanel [data-upc-packages] .alert-danger')")
        tries = len(S.get('denied', []))
        await pg3.evaluate('showSidebar(%d)' % A['dna'])
        await pg3.wait_for_selector('#RightHandPanel [data-upc-packages][data-id="%d"]' % A['dna'], timeout=15000)
        check("a login that can't run the reports: the shared count, no error, reports not tried again",
              no_access and ['This appointment', 'Session 5 of 5'] in no_access['rows'] and not box and tries >= 1 and len(S.get('denied', [])) == tries, [no_access, box, tries, len(S.get('denied', []))])
        await ctx3.close()
        S['denyReports'] = False

        # Someone allowed: excuse a DNA, then extend.
        S['user'] = 'Reception Person'
        await pg.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await pg.wait_for_function('!!window.upcPackages && UPC.settings.readAt() > 0', timeout=20000)
        dn = await side(A['dna'])
        check('DNA appointment: "Session 3 of 5 (did not attend)" with "Don\'t count this DNA"', dn and ['This appointment', "Session 3 of 5 (did not attend) Don't count this DNA"] in dn['rows'], dn)
        await pg.click('[data-upc-pkg="excuse"]')
        await pg.wait_for_function("(() => { const b = document.querySelector('[data-upc-pkg=\"count\"]'); return !!b; })()", timeout=15000)
        dn = await side(A['dna'])
        note = [re.sub(r'<[^>]+>', '', x) for x in S['notes'][('patient', 9001)][0]['html'].split('</p>') if x.strip()]
        check('excused: a stamped line in the patient\'s "UPC packages" note', note == ['UPC packages', '2026-12-03 10:00 Reception Person: DNA on 22-Oct-2026 not counted'], note)
        check('excused: not counted (3 used), and it can be counted again', dn and ['This appointment', 'Did not attend, not counted Count this DNA'] in dn['rows'] and ['Expiry', '01-Feb-2027 (3 / 5 sessions used) Extend'] in dn['rows'], dn)
        await pg.click('[data-upc-pkg="extend"]')
        await pg.wait_for_selector('[data-upc-dialog="upc-pkg-extend"] #upc-pkg-to')
        await pg.fill('#upc-pkg-to', '2027-01-15')
        await pg.click('[data-upc-pkg-save]')
        err = await pg.evaluate("(document.querySelector('.upc-pkg-err') || {}).textContent")
        check('extend: a date before the current expiry is refused', err == 'Choose a date after 01-Feb-2027.', err)
        await pg.fill('#upc-pkg-to', '2027-03-15')
        await pg.click('[data-upc-pkg-save]')
        await pg.wait_for_function("!document.querySelector('[data-upc-dialog]')", timeout=15000)
        await pg.wait_for_timeout(500)
        dn = await pg.evaluate(SECTION)
        note = [re.sub(r'<[^>]+>', '', x) for x in S['notes'][('patient', 9001)][0]['html'].split('</p>') if x.strip()]
        check('extend: the line added to the same note', len(S['notes'][('patient', 9001)]) == 1 and note[-1] == '2026-12-03 10:00 Reception Person: package from 01-Oct-2026 extended to 15-Mar-2027', note)
        check('extend: the new expiry shown, marked extended', dn and ['Expiry', '15-Mar-2027 (3 / 5 sessions used) extended Extend'] in dn['rows'], dn)
        bad = await pg.evaluate("JSON.parse(localStorage.getItem('upc-pkg:badges') || '{}')")
        check('badges follow the note: the excused DNA has none, later sessions renumbered', str(A['dna']) not in bad and bad.get(str(A['s5'])) == '4/5' and bad.get(str(A['s6'])) == '5/5', bad)
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
