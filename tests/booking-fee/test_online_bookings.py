"""
Test for Booking fee's online bookings, against a mock Halaxy (edit form and save as captured 3 Dec 2026), with
Packages' counts stubbed. Clock: 03-Dec-2026 10:00.

Checks: with the clinic setting off, nothing happens. On: a future 2a. / 2b. booking with no fee, for a patient with
exactly one open referral, gets that insurer's assessment (2a.) or follow-up (2b.) fee through Halaxy's edit form, its
type cleared and a stamp added to its comment, the rest of the form sent as Halaxy has it; then read back. A booking that
can't be fixed (two referrals; 2a. on a referral already in use) becomes a task for the person in the setting. Cancelled
bookings and bookings with a fee are left alone. Nothing is done twice (shared checks).

Run:  python3 tests/booking-fee/test_online_bookings.py
"""
import asyncio, datetime, json, re, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')
SCRIPT = (ROOT / 'beta' / 'booking-fee.user.js').read_text()
NOW = datetime.datetime(2026, 12, 3, 10, 0, tzinfo=datetime.timezone.utc)
FAILS = []
S = {'posts': [], 'tasks': {}, 'notes': {}}


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:800]))
    if not ok:
        FAILS.append(name)


def ms(y, m, d):
    return int(datetime.datetime(y, m, d, 9, 0, tzinfo=datetime.timezone.utc).timestamp() * 1000)


def ts(m, d, h=9):
    return int(datetime.datetime(2026, m, d, h, 0, tzinfo=datetime.timezone.utc).timestamp())


FEES = [
    {'id': 201, 'funder': 'Bupa', 'feeNumber': 'Bup-IA (AA360)', 'feeName': 'Bupa: Initial Physiotherapy Consultation', 'amount': 50, 'duration': 45, 'status': 'current'},
    {'id': 202, 'funder': 'Bupa', 'feeNumber': 'Bup-FU (AA361)', 'feeName': 'Bupa: Follow-Up Physiotherapy Consultation', 'amount': 40, 'duration': 30, 'status': 'current'},
]
BOOKING = {
    9002: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 11, 20), 'x': None, 'u': 0, 'l': 5, 'b': 0, 'a': 0}]},
    9003: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 10, 1), 'x': None, 'u': 2, 'l': 5, 'b': 0, 'a': 2}]},
    9004: {'pkg': None, 'refs': [{'f': 'Bupa', 't': 'Bupa', 'd': ms(2026, 10, 1), 'x': None, 'u': 2, 'l': 5, 'b': 0, 'a': 2},
                                 {'f': 'AXA Health', 't': '', 'd': ms(2026, 11, 1), 'x': None, 'u': 0, 'l': None, 'b': 0, 'a': 0}]},
}
T2A = '2a. Insurance/Referral: Initial Consultation (private health insurance) - Patient %d (07000 000000)'
T2B = '2b. Insurance/Referral: Follow-up Consultation (private health insurance) - Patient %d (07000 000000)'
EVENTS = [
    {'id': 7101, 'linkPaGId': 9002, 'title': T2A % 9002, 'start': ts(12, 10), 'invoiceID': '', 'appointmentStatus': ''},
    {'id': 7102, 'linkPaGId': 9003, 'title': T2B % 9003, 'start': ts(12, 11), 'invoiceID': '', 'appointmentStatus': ''},
    {'id': 7103, 'linkPaGId': 9004, 'title': T2A % 9004, 'start': ts(12, 12), 'invoiceID': '', 'appointmentStatus': ''},
    {'id': 7104, 'linkPaGId': 9003, 'title': T2A % 9003, 'start': ts(12, 15), 'invoiceID': '', 'appointmentStatus': ''},   # 2a. on a referral in use
    {'id': 7105, 'linkPaGId': 9002, 'title': 'Patient 9002', 'start': ts(12, 16), 'invoiceID': 555, 'appointmentStatus': ''},
    {'id': 7106, 'linkPaGId': 9002, 'title': T2B % 9002, 'start': ts(12, 17), 'invoiceID': '', 'appointmentStatus': 'cancelled'},
    {'id': 7107, 'linkPaGId': 9002, 'title': T2B % 9002, 'start': ts(12, 1), 'invoiceID': '', 'appointmentStatus': ''},   # in the past
]
for e in EVENTS:
    e.update({'type': 'appointment', 'end': e['start'] + 1800, 'practitionerID': 11, 'patientID': e['linkPaGId'] + 100})
APPTS = {e['id']: {'patient': e['linkPaGId'], 'type': '442' if e['title'].startswith('2a') else '443', 'fee': None, 'desc': 'Booked online'} for e in EVENTS}


def edit_form(a):
    fee = ("<input name='form[linkaprpags][0][validInvoicelines][0][fee]' value='%s'><input name='form[linkaprpags][0][validInvoicelines][0][amount]' value='1.00'>"
           "<input name='form[linkaprpags][0][validInvoicelines][0][quantity]' value='1'>" % a['fee']) if a['fee'] else ''
    opt = lambda v, t: "<option value='%s'%s>%s</option>" % (v, ' selected' if a['type'] == v else '', t)
    return ("<form id='pr-appointment'><input name='form[FakeUTCStart]' value='1765357200'><input id='magicEntity-x' value='Patient'>"
            "<input name='form[linkaprpags][0][linkpag]' value='%d'><select name='form[linkaprpags][0][status]'><option value='1'>Arrived</option><option value='3' selected>Booked</option></select>%s"
            "<input name='dp-Start' value='10-Dec-2026'><select name='form[practitioner]'><option value='11' selected>Prac One</option></select><input name='form[duration]' value='45'>"
            "<select name='form[appointmentType]'>%s%s%s</select><input type='checkbox' name='form[linkApptApptType][allowOnlineBooking]' value='1'>"
            "<input type='checkbox' name='form[schedule][days][]' value='1'><textarea name='form[description]'>%s</textarea><input type='hidden' name='form[type]' value='appointment'>"
            "<input type='hidden' name='form[form_appointmentTypesForPG]' value='442,443'></form>") % (a['patient'], fee, opt('', 'Select Appointment Type'), opt('442', '2a. Insurance'), opt('443', '2b. Insurance'), a['desc'])


def task_form():
    return ("<form id='form_task_edit'><input name='form[title]' value=''><select name='form[taskTemplates]'><option value=''></option></select>"
            "<input type='radio' name='form[actionerType]' value='1' checked><select name='form[linkPrGs][]' multiple><option value='30'>Wendy Pritchard</option><option value='31'>Carl Healy</option></select>"
            "<select name='form[priority]'><option value='1'>Low</option><option value='2' selected>Medium</option><option value='3'>High</option></select>"
            "<input name='form[displayDueDate]' value=''><select name='form[displayDueTime][hour]'><option>0</option></select><select name='form[displayDueTime][minute]'><option>0</option></select>"
            "<input type='hidden' name='form[isTimeSet]' value='false'><textarea name='form[comment]'></textarea><input type='hidden' name='form[_token]' value='TT'></form>")


PAGE = """<!doctype html><html><head><title>Calendar | Halaxy</title></head><body><div id='headerWrapper'></div><div id='RightHandPanel'></div>
<script>window.HkUser = { linkPrG: 11, pracID: 11, pracName: 'Reception Person' };
const BOOKING = %s; window.upcPackages = { forBooking: async (p) => BOOKING[p] || { pkg: null, refs: [] } };</script></body></html>""" % json.dumps(BOOKING)


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    p = u.path
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/funder/fee/data'):
        return await js(FEES)
    if p.endswith('/lookup/practitioner'):
        return await js([{'id': 11, 'name': 'Prac One'}])
    if p.endswith('/calendar/json'):
        q = urllib.parse.parse_qs(u.query)
        lo, hi = int(q['start'][0]), int(q['end'][0])
        return await js({'status': 'OK', 'payload': {'events': [e for e in EVENTS if lo <= e['start'] < hi]}})
    m = re.match(r'^/a/pr/555/calendar/appointment/11/(\d+)/edit$', p)
    if m:
        a = APPTS[int(m.group(1))]
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': edit_form(a)})
        f = urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True)
        S['posts'].append((int(m.group(1)), f))
        a['fee'] = f.get('form[linkaprpags][0][validInvoicelines][0][fee]', [None])[0]
        a['type'] = f.get('form[appointmentType]', [''])[0]
        a['desc'] = f.get('form[description]', [''])[0]
        return await js({'id': 1, 'status': 'OK', 'title': None, 'message': '', 'errors': None})
    m = re.search(r'/task/linkPaG/(\d+)/list-data$', p)
    if m:
        return await js(S['tasks'].get(int(m.group(1)), []))
    m = re.search(r'/task/new/linkPaG/(\d+)$', p)
    if m:
        lpg = int(m.group(1))
        if req.method == 'GET':
            return await js({'status': 'FORM', 'title': 'Add Task', 'message': task_form()})
        f = urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True)
        S['tasks'].setdefault(lpg, []).append({'id': 60 + sum(len(v) for v in S['tasks'].values()), 'title': f['form[title]'][0], 'comment': f['form[comment]'][0],
                                               'assignees': f.get('form[linkPrGs][]'), 'status': 'Pending', 'dueDate': f['form[displayDueDate]'][0]})
        return await js({'status': 'POPUP', 'url': '/task/list/linkpag/%d' % lpg})
    m = re.match(r'^/a/pr/555/communication-log/organisation/(\d+)/list-data$', p)
    if m:
        return await js({'data': [{'id': n['id'], 'date': '2026-12-01 10:00:00', 'privacy': 'All', 'creator': 'Carl Healy', 'isImportant': False,
                                   'content': '\n<p class="font-weight-bold">Log Notes</p>\n' + n['html'] + '\n<div class="form-row mt-4">\n    </div>\n'} for n in reversed(S['notes'].get(int(m.group(1)), []))]})
    m = re.match(r'^/a/pr/555/communication-log/organisation/(\d+)/(new|(\d+)/edit)$', p)
    if m:
        org = int(m.group(1))
        if req.method == 'GET':
            old = next((n for n in S['notes'].get(org, []) if str(n['id']) == m.group(3)), None)
            return await js({'status': 'FORM', 'message': "<form id='adminNoteForm'><input type='hidden' name='form[_token]' value='tn'><select name='form[privacy]'><option value='3' selected>All</option></select><textarea name='form[logContent]'>%s</textarea></form>" % (old['html'] if old else '')})
        form = {k: v[0] for k, v in urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True).items()}
        if m.group(3):
            next(n for n in S['notes'][org] if str(n['id']) == m.group(3))['html'] = form['form[logContent]']
        else:
            S['notes'].setdefault(org, []).append({'id': 70000 + sum(len(v) for v in S['notes'].values()), 'html': form['form[logContent]']})
        return await js({'status': 'CLOSE', 'url': '/a/pr/555/communication-log'})
    await route.fulfill(body=PAGE, content_type='text/html')


async def page(browser):
    ctx = await browser.new_context(timezone_id='Europe/London')
    await ctx.clock.install(time=NOW.isoformat())
    await ctx.route('https://eu.halaxy.com/**', halaxy)
    await ctx.add_init_script(CORE)
    await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
    pg = await ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    await pg.goto('https://eu.halaxy.com/a/pr/555/calendar')
    await pg.wait_for_function('!!window.upcBookingFee && UPC.settings.readAt() > 0', timeout=20000)
    await pg.mouse.move(50, 50)
    await pg.mouse.move(80, 80)
    return ctx, pg, errors


async def main():
    async with async_playwright() as pw:
        browser = await pw.chromium.launch()
        ctx, pg, errors = await page(browser)
        await pg.evaluate('upcBookingFee.online()')
        check('setting off (as it starts): nothing done', not S['posts'] and not S['tasks'], (S['posts'], S['tasks']))
        await ctx.close()

        S['notes'][78842] = [{'id': 49000, 'html': '<p>UPC clinic settings</p><p>bookingFee.onlineFix = on</p><p>bookingFee.taskFor = Wendy Pritchard</p>'}]
        ctx, pg, errors = await page(browser)
        await pg.evaluate('upcBookingFee.online()')
        posts = {i: f for i, f in S['posts']}
        check('the two clear bookings saved, nothing else', sorted(posts) == [7101, 7102], sorted(posts))
        f = posts.get(7101, {})
        g = lambda k: f.get(k, [None])[0]
        check('2a., new referral: the insurer\'s assessment fee, amount, quantity; type cleared',
              g('form[linkaprpags][0][validInvoicelines][0][fee]') == '201' and g('form[linkaprpags][0][validInvoicelines][0][amount]') == '50.00'
              and g('form[linkaprpags][0][validInvoicelines][0][quantity]') == '1' and g('form[appointmentType]') == '', f)
        check('the rest of the form sent as Halaxy has it (patient, status, practitioner, duration; unticked boxes and unnamed fields left out)',
              g('form[linkaprpags][0][linkpag]') == '9002' and g('form[linkaprpags][0][status]') == '3' and g('form[practitioner]') == '11' and g('form[duration]') == '45'
              and g('form[FakeUTCStart]') == '1765357200' and 'dp-Start' not in f and 'form[schedule][days][]' not in f and g('form[form_appointmentTypesForPG]') == '442,443', sorted(f))
        check('the comment kept, with a stamp added', g('form[description]') == 'Booked online\n2026-12-03 10:00 Booking fee\n- Online booking: fee set to Bup-IA (AA360), appointment type 2a. removed', g('form[description]'))
        g2 = lambda k: posts.get(7102, {}).get(k, [None])[0]
        check('2b., referral in use: the follow-up fee', g2('form[linkaprpags][0][validInvoicelines][0][fee]') == '202' and g2('form[appointmentType]') == '', posts.get(7102))
        t = {k: [(x['title'], x['assignees'], x['comment']) for x in v] for k, v in S['tasks'].items()}
        check('two referrals open: a task for the person in the setting, saying why',
              t.get(9004) == [('Set the fee on the online booking of 12-Dec-2026 09:00', ['30'], '2026-12-03 10:00 Booking fee\n- Online booking 2a. on 12-Dec-2026 09:00 has no fee\n- 2 referrals open (Bupa, AXA Health).')], t.get(9004))
        check('2a. on a referral already in use: a task, not changed', any('already in use' in c for _, _, c in t.get(9003, [])) and 7104 not in posts, t.get(9003))
        n_posts, n_tasks = len(S['posts']), sum(len(v) for v in S['tasks'].values())
        await pg.evaluate("localStorage.removeItem('upc-bf:onlineAt'); upcBookingFee.online()")
        await pg.wait_for_timeout(300)
        check('nothing done twice', len(S['posts']) == n_posts and sum(len(v) for v in S['tasks'].values()) == n_tasks, (len(S['posts']), S['tasks']))
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
