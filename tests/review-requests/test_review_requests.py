"""
Test for Review requests and core's notes, follow-ups and patient helpers, against a mock Halaxy.

Invented patients ("Patient A" ...), each built to hit one rule: good outcome (Progress Update +5 and
"discharged, goals met, back to running"), mixed ("100% better" but "referred to GP"), nothing good,
still booked, seen too recently, seen too long ago, already sent a review request, last appointment
cancelled, marked "Don't ask this time" for this visit (the old "No review request" label is ignored), under 16, owing money, "not 100% better" (negated), Progress
Update +1.

Checks: who is listed and where; what's left out and counted; the menu count; note text never kept;
notes read only for finished patients, and not again on the next check; Send review request (Halaxy's
Add Follow-Up with the Review Request templates, by email, confirmed first, checked afterwards); Don't
ask (the label added on the Edit page with every other field sent back unchanged, checked afterwards);
only CH sees it; the Halaxy look.

Run:  python3 tests/review-requests/test_review_requests.py
Needs: Python 3 with Playwright (Chromium).
"""
import asyncio, datetime, json, re, sys, urllib.parse
from pathlib import Path
from zoneinfo import ZoneInfo
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')   # tests: no 45-a-minute wait (the 300 ms gap stays)
RR = (ROOT / 'beta' / 'review-requests.user.js').read_text()
LON = ZoneInfo('Europe/London')
NOW = datetime.datetime(2026, 11, 10, 12, 0, tzinfo=LON)
MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
hx = lambda d: '%02d-%s-%d' % (d.day, MON[d.month - 1], d.year)
at = lambda n: NOW + datetime.timedelta(days=n)
S = {}


def fresh():
    S.clear()
    S.update({'patients': {}, 'events': [], 'followups': [], 'log': [], 'writes': [], 'user': 'Carl Healy', 'nextNote': 5000,
              # "Don't ask this time" (shared note): Patient I for her last visit; Patient N for an earlier visit only (so asked now)
              'notes': [{'id': 77000, 'html': '<p>UPC shared checks: Review requests</p><p>skip.109 | 2026-10-21 10:00 | %s</p><p>skip.114 | 2026-10-01 10:00 | 2026-09-30</p>' % at(-20).strftime('%Y-%m-%d')}]})

    def patient(pid, name, appts, notes=(), progress=None, labels=(), dob='01/01/1980', owes=False):
        items = []
        for n, text in notes:
            S['nextNote'] += 1
            items.append({'id': str(S['nextNote']), 'category': 'appointment', 'entity': 'note', 'label': 'Appointment', 'date': hx(at(n)), 'text': text})
        if progress is not None:
            items.append({'id': str(9000 + pid), 'category': 'form', 'entity': 'intake-form-invite', 'label': 'Progress Update', 'date': hx(at(progress[0])), 'score': progress[1]})
        S['patients'][pid] = {'name': name, 'items': items, 'labels': list(labels), 'dob': dob, 'owes': owes, 'phone': '07700 900%03d' % (pid % 1000)}
        for n, status in appts:
            S['events'].append({'id': len(S['events']) + 1, 'type': 'appointment', 'linkPaGId': pid, 'title': name, 'appointmentStatus': status,
                                'start': int((NOW + datetime.timedelta(days=n)).replace(hour=10).timestamp())})

    patient(101, 'Patient A', [(-40, ''), (-20, '')], [(-40, 'Initial assessment. Knee pain.'), (-20, 'Discharged, goals met. Back to running pain free.')], progress=(-21, 5))
    patient(102, 'Patient B', [(-30, ''), (-21, '')], [(-21, 'Feels 100% better. Referred to GP for bloods.')])
    patient(103, 'Patient C', [(-20, '')], [(-20, 'Still sore. Continue exercises.')])
    patient(104, 'Patient D', [(-20, ''), (7, '')], [(-20, 'Discharged.')])
    patient(105, 'Patient E', [(-5, ''), (3, '')], [(-5, 'Discharged.')])
    patient(106, 'Patient F', [(-35, '')], [(-35, 'Discharged.')])
    patient(107, 'Patient G', [(-20, '')], [(-20, 'Discharged.')])
    S['followups'].append({'id': 1, 'title': 'Review Request', 'status': 'Sent', 'scheduledOrSentDate': '2026-11-01T09:00:00+00:00', 'linkedToId': 107,
                           'assignedTo': 'Patient G', 'assignedToUrl': '/a/pr/555/patient/107', 'linkedTo': 'Clinical Note', 'linkedToUrl': '/a/pr/555/patient/107/', 'method': 'Email'})
    patient(108, 'Patient H', [(-25, ''), (-10, 'cancelled')], [(-25, 'Discharged.')])
    patient(109, 'Patient I', [(-20, '')], [(-20, 'Discharged, goals met.')], labels=['No review request'])
    patient(110, 'Patient J', [(-20, '')], [(-20, 'Discharged, goals met.')], dob='01/06/2014')
    patient(111, 'Patient K', [(-20, '')], [(-20, 'Discharged, goals met.')], owes=True)
    patient(112, 'Patient L', [(-20, '')], [(-20, 'Not 100% better yet, continue exercises.')])
    patient(113, 'Patient M', [(-20, '')], [(-20, 'Continue exercises.')], progress=(-21, 1))
    # N: seen 2 days ago, discharged: asked straight away. O: seen 3 days ago, much better but not discharged: waits.
    patient(114, 'Patient N', [(-9, ''), (-2, '')], [(-2, 'Discharged, goals met. Pain free.')])
    patient(115, 'Patient O', [(-3, '')], [(-3, 'Pain free, much better. Continue exercises.')])
    # Seen today: not yet (from the day after).
    patient(116, 'Patient P', [(0, '')], [(0, 'Discharged.')])
    # Feedback Request surveys: Q has only an Excellent survey (good); R is discharged with a Below expected survey
    # (worth a look); C's Excellent survey belongs to someone else with the same name (other date of birth).
    patient(117, 'Patient Q', [(-25, ''), (-18, '')], [(-18, 'Continue exercises.')])
    patient(118, 'Patient R', [(-20, '')], [(-20, 'Discharged.')])
    S['surveys'] = [
        {'id': 8001, 'patientName': 'Mr Patient Q', 'answeredDate': hx(at(-18)) + ' 15:00', 'dob': '01-Jan-1980', 'total': 34, 'level': 'Excellent'},
        {'id': 8002, 'patientName': 'Mrs Patient R', 'answeredDate': hx(at(-20)) + ' 16:00', 'dob': '01-Jan-1980', 'total': 21, 'level': 'Below expected'},
        {'id': 8003, 'patientName': 'Ms Patient C', 'answeredDate': hx(at(-20)) + ' 16:00', 'dob': '02-Feb-1992', 'total': 35, 'level': 'Excellent'},
        {'id': 8004, 'patientName': 'Mr Patient Q', 'answeredDate': hx(at(-60)) + ' 09:00', 'dob': '01-Jan-1980', 'total': 10, 'level': 'Below expected'},   # an earlier course
    ]


PAGE = ("<!doctype html><html><head><title>Patients | Halaxy</title><script>window.HkUser = { pracName: %s }; window.Hk = { jwt: 'x' };</script></head>"
        "<body style='margin:0 0 0 230px'><div style='position:fixed;left:0;top:0;width:218px'><ul id='mainMenu'>"
        "<li class='mainmenu-item active'><a class='mainmenu-link'><span class='mainmenu-link-label'>Patients</span></a>"
        "<ul><li class='active'><a class='mainmenu-sublink active' href='/a/pr/555/patient/'>Patient List</a></li><li><a class='mainmenu-sublink' href='/a/pr/555/patient/new'>Add Patient</a></li></ul></li>"
        "</ul></div><h1>Patient List</h1></body></html>")


def followup_form():
    rem_follow = "<option value='32'>Review Reminder</option>" if S.get('reminder') else ''
    rem_email = "<option value='46'>Review Reminder</option>" if S.get('reminder') else ''
    hours = ''.join("<option value='%d'>%02d</option>" % (h, h) for h in range(24))
    minutes = ''.join("<option value='%d'>%02d</option>" % (m, m) for m in range(60))
    return ("<form id='form-recall-template'><select name='form[recallTemplate]'><option value=''>Select follow-up template</option><option value='31'>Review Request</option>" + rem_follow + "</select>"
            "<input name='form[title]' value=''><input type='checkbox' name='form[isEmailMethod]' value='1' checked><input type='checkbox' name='form[isSmsMethod]' value='1'>"
            "<input name='form[scheduleAt][date]' value='" + hx(NOW) + "'><select name='form[scheduleAt][time][hour]'>" + hours + "</select><select name='form[scheduleAt][time][minute]'>" + minutes + "</select>"
            "<select name='form[intakeFormTemplate]'><option value=''>Select form</option><option value='7'>Progress Update</option></select>"
            "<select name='form[emailTemplate]'><option value=''></option><option value='44'>Blank Email</option><option value='45'>Review Request</option>" + rem_email + "</select>"
            "<select name='form[smsTemplate]'><option value=''></option></select><input type='hidden' name='form[_token]' value='FT'><button class='btn-submit'>Save</button></form>")


def edit_page(pid):
    p = S['patients'][pid]
    opts = ''.join("<option value='%d'%s>%s</option>" % (v, ' selected' if n in p['labels'] else '', n) for v, n in ((201, 'Created via Form Link'), (202, 'No review request')))
    return ("<html><body><form id='patientGeneralEditForm' method='post' action=''><input type='hidden' name='save_patient' value='1'>"
            "<input name='patientdetailmain[name][forename]' value='%s'><select name='patientdetailmain[dob][day]'><option value='1' selected>1</option><option value='2'>2</option></select>"
            "<select name='patientdetailmain[linkPaG][userLabels][]' multiple>%s</select>"
            "<input name='patientdetailmain[linkPaG][linkphonepas][0][phone][number]' value='%s'><textarea name='patientdetailmain[linkPaG][note]'>Likes mornings</textarea>"
            "<input type='hidden' name='patientdetailmain[_token]' value='ET'><button class='btn btn-primary btn-submit'>Save</button></form></body></html>"
            % (p['name'], opts, p['phone']))


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    p = u.path
    S['log'].append((req.method, re.sub(r'^/a/pr/555', '', p)))
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/lookup/practitioner'):
        return await js([{'id': 11}, {'id': 12}])
    # Unpaid Invoices report (columns as live, 16 Nov 2026: Payer ID is the clinic's patient number): Patient K owes money
    # on her own invoice; an insurer-paid line for Patient A (Payer ID an insurer's number) doesn't count.
    if p.endswith('/report/finance/0'):
        S['reports'] = S.get('reports', 0) + 1
        cols = ['Invoice / Deposit', 'Date', 'Due Date', 'Practitioner', 'Payer ID', 'Payer', 'Funder', 'Category', 'Fee', 'Quantity', 'Appointment Status', 'Invoice Status', 'Tax', 'Amount', 'Payments', 'Date', 'Method', 'Payments Inc. Fees', 'Balance']
        rows = [("<a href='/a/pr/555/invoice/811'>UPC-0811</a>", '20-Oct-2026', '', 'Prac One', 'P-000111', 'Patient K', 'Self-Funded', 'Treatment', 'Follow-Up', '1', 'Attended', 'Issued', '£0.00', '£40.00', '', '', '', '', '£40.00'),
                ("<a href='/a/pr/555/invoice/812'>UPC-0812</a>", '20-Oct-2026', '', 'Prac One', '7364', 'Bupa Healthcare / (Patient A)', 'Bupa', 'Treatment', 'Follow-Up', '1', 'Attended', 'Issued', '£0.00', '£40.00', '', '', '', '', '£40.00')]
        h = ("<html><body><table class='table-report'><thead><tr><th colspan='13'>Fees &amp; Charges</th><th colspan='6'>Payments</th></tr><tr>%s</tr></thead><tbody>%s"
             "<tr><td colspan='13'>Total</td><td>£80.00</td></tr></tbody></table></body></html>") % (''.join('<th>%s</th>' % c for c in cols), ''.join('<tr>%s</tr>' % ''.join('<td>%s</td>' % x for x in r) for r in rows))
        return await route.fulfill(body=h, content_type='text/html')
    # Admin Notes on UPC scripts (settings) (captures 14 and 15 Nov 2026)
    if p.endswith('/communication-log/organisation/78842/list-data'):
        return await js({'data': [{'id': n['id'], 'date': '2026-11-10 10:00:00', 'privacy': 'All', 'creator': 'Carl Healy', 'isImportant': False,
                                   'content': '\n<p class="font-weight-bold">Log Notes</p>\n' + n['html'] + '\n<div class="form-row mt-4">\n    </div>\n'} for n in reversed(S['notes'])]})
    m = re.search(r'/communication-log/organisation/78842/(new|(\d+)/edit)$', p)
    if m:
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form id='adminNoteForm'><input type='hidden' name='form[_token]' value='tn'><textarea name='form[logContent]'></textarea></form>"})
        g = dict(urllib.parse.parse_qsl(req.post_data or '', keep_blank_values=True))
        if m.group(2):
            next(n for n in S['notes'] if str(n['id']) == m.group(2))['html'] = g['form[logContent]']
        else:
            S['notes'].append({'id': 77100 + len(S['notes']), 'html': g['form[logContent]']})
        return await js({'status': 'CLOSE'})
    if p.endswith('/calendar/json'):
        q = urllib.parse.parse_qs(u.query)
        lo, hi = int(q['start'][0]), int(q['end'][0])
        return await js({'payload': {'events': [e for e in S['events'] if lo <= e['start'] < hi]}})
    if p.endswith('/report/survey/feedback-data'):
        return await js([{'id': x['id'], 'template': 'How Was Your Appointment?', 'patientName': x['patientName'], 'answeredDate': x['answeredDate'], 'appointmentDateAndTime': ''} for x in S['surveys']])
    m = re.search(r'/report/survey/view/(\d+)$', p)
    if m:
        x = next(v for v in S['surveys'] if v['id'] == int(m.group(1)))
        return await js({'status': 'FORM', 'message': "<div class='viewRow'><div class='label'>Date of Birth</div><div class='data'>%s</div></div><h3>Total: <span id='note_total_score'>%d</span>"
                         " <span class='score-level-name'> - <span>%s</span></span></h3>" % (x['dob'], x['total'], x['level'])})
    if p.endswith('/task/task-followup/list/data'):
        return await js(S['followups'])
    m = re.search(r'/task/patient/(\d+)/task-followup/create$', p)
    if m:
        pid = int(m.group(1))
        if req.method == 'GET':
            return await js({'status': 'FORM', 'title': 'Add Follow-Up', 'message': followup_form()})
        f = urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True)
        d = datetime.datetime.strptime(f['form[scheduleAt][date]'][0], '%d-%b-%Y').replace(hour=int(f['form[scheduleAt][time][hour]'][0]),
                                                                                       minute=int(f['form[scheduleAt][time][minute]'][0]), tzinfo=ZoneInfo(S.get('halaxy_tz', 'Europe/London')))   # the practice's zone since 8 Dec 2026 (Sydney's before)
        if d <= NOW or S.get('rejectFollowup'):   # as Halaxy: the form comes back with its hints and a list of errors
            return await js({'status': 'FORM', 'message': followup_form() + "<div class='invalid-feedback'>* Title is required</div><div class='text-danger'>* Method is required</div>",
                             'errors': ['Scheduled date must be in the future']})
        S['writes'].append(('followup', pid, f))
        # As live (10 Nov 2026): added from the patient's profile, so the patient is in assignedTo and Linked To is empty.
        S['followups'].append({'id': len(S['followups']) + 1, 'title': f['form[title]'][0], 'status': 'Scheduled', 'assignedTo': S['patients'][pid]['name'], 'scheduledOrSentDate': d.isoformat(),
                               'assignedToUrl': '/a/pr/555/patient/%d' % pid, 'linkedToId': None, 'linkedTo': '', 'linkedToUrl': '', 'method': 'Email'})
        return await js({'status': 'REFRESH'})
    m = re.search(r'/note/menu/linkPaG/(\d+)/items$', p)
    if m:
        items = [{k: v for k, v in it.items() if k not in ('text', 'score')} for it in S['patients'][int(m.group(1))]['items']]
        return await js({'payload': {'menuItems': items}})
    m = re.search(r'/note/(\d+)$', p)
    if m:
        it = next(i for pt in S['patients'].values() for i in pt['items'] if i['id'] == m.group(1))
        return await js({'id': int(m.group(1)), 'content': '<p>%s</p>' % it['text'], 'final': '<p>%s</p>' % it['text'], 'contentQuestions': '', 'status': 'published'})
    m = re.search(r'/setting/clinical/patient/intake/(\d+)$', p)
    if m:
        it = next(i for pt in S['patients'].values() for i in pt['items'] if i['id'] == m.group(1))
        q = ("<p class='answerContainer'><span class='answerName'>How have your symptoms changed since you first saw us for this on a scale of -5 to 5?</span></p>"
             "<span class='answer-wrap'>%d (Recorded on %s 10:00 am)</span>" % (it['score'], it['date']))
        return await js({'status': 'FORM', 'title': 'Progress Update', 'message': "<div class='viewRow'>%s</div>" % q})
    m = re.search(r'/note/sidebar/linkPaG/(\d+)$', p)
    if m:
        pt = S['patients'][int(m.group(1))]
        return await js({'patientDetails': {'fullName': pt['name'], 'dob': pt['dob'], 'userLabels': [{'name': n} for n in pt['labels']], 'status': 'Current'}})
    m = re.search(r'/patient/invoice/(\d+)/list-data$', p)
    if m:
        pt = S['patients'][int(m.group(1))]
        return await js([{'id': 1, 'total': '50.00', 'balance': '50.00' if pt['owes'] else '0.00', 'status': 'Not yet paid' if pt['owes'] else 'Paid In Full'}])
    m = re.search(r'/patient/(\d+)/edit$', p)
    if m:
        pid = int(m.group(1))
        if req.method == 'POST':
            f = urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True)
            S['writes'].append(('edit', pid, f))
            vals = f.get('patientdetailmain[linkPaG][userLabels][]', [])
            S['patients'][pid]['labels'] = [n for v, n in (('201', 'Created via Form Link'), ('202', 'No review request')) if v in vals]
            return await js({'status': 'REFRESH'})
        return await route.fulfill(body=edit_page(pid), content_type='text/html')
    if re.search(r'/patient/?$', p):
        return await route.fulfill(body=PAGE % json.dumps(S['user']), content_type='text/html')
    await route.fulfill(status=404, body='not mocked ' + p)


FAILS = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:700]))
    if not ok:
        FAILS.append(name)


ROOT_JS = "document.querySelector('[data-upc-review-requests]')"
# The patients still to act on (the cards above the "Done" line: six columns).
ROWS = """[...document.querySelectorAll('[data-upc-review-requests] tbody tr')].filter((tr) => tr.cells.length === 6).map((tr) => ({ who: tr.cells[0].textContent, off: tr.closest('.card') !== document.querySelector('[data-upc-review-requests] .card'),
  when: tr.cells[1].textContent, prac: tr.cells[2].textContent, why: tr.cells[3].innerText, acts: tr.cells[5].innerText,
  links: [...tr.cells[4].querySelectorAll('a')].map((a) => a.textContent + ' ' + a.getAttribute('href') + ' ' + a.target) }))"""
DONE = """Object.fromEntries([...document.querySelectorAll('[data-upc-review-requests] .upc-divider ~ .card')].map((c) => [c.querySelector('h2').textContent, [...c.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].map((x) => x.innerText.trim()))]))"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        fresh()
        ctx = await browser.new_context(viewport={'width': 1400, 'height': 900}, timezone_id='Europe/London')
        await ctx.clock.install(time=NOW)
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + RR + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/#upc-review-requests')
        await pg.wait_for_function(ROOT_JS + " && " + ROOT_JS + ".querySelector('table') && !" + ROOT_JS + ".querySelector('[data-a=refresh]').disabled", timeout=90000)
        rows = rows0 = await pg.evaluate(ROWS)
        by = {r['who']: r for r in rows}
        check('good outcome: listed first, with the reasons', by.get('Patient A') and not by['Patient A']['off'] and [r['who'] for r in rows if not r['off']] == ['Patient N', 'Patient Q', 'Patient A']
              and 'Progress Update +5' in by['Patient A']['why'] and 'discharged' in by['Patient A']['why'] and 'goals met' in by['Patient A']['why'] and 'back to sport or work' in by['Patient A']['why'], rows)
        a = S['patients'][101]['items']
        check('links to the notes and Progress Update form behind it, newest first, in a new tab', by.get('Patient A', {}).get('links') == [
            'Last note (%s) /a/pr/555/patient/101/clinical/category/note/id/%s _blank' % (a[1]['date'], a[1]['id']),
            'Previous note (%s) /a/pr/555/patient/101/clinical/category/note/id/%s _blank' % (a[0]['date'], a[0]['id']),
            'Progress Update (%s) /a/pr/555/patient/101/clinical/category/intake-form-invite/id/%s _blank' % (a[2]['date'], a[2]['id'])], by.get('Patient A'))
        check('mixed signs: greyed under Worth a look, with what counts against', by.get('Patient B', {}).get('off') and 'Against: referred on' in by['Patient B']['why'], by.get('Patient B'))
        check('only A, B, N, Q and R listed', sorted(by) == ['Patient A', 'Patient B', 'Patient N', 'Patient Q', 'Patient R'], sorted(by))
        check('an Excellent Feedback Request survey counts for', by.get('Patient Q', {}).get('off') is False and 'Feedback survey Excellent (34 of 35)' in by['Patient Q']['why']
              and any(l.startswith('Feedback survey (%s) /a/pr/555/report/survey/feedback' % hx(at(-18))) for l in by['Patient Q']['links']), by.get('Patient Q'))
        check('Below expected counts against', by.get('Patient R', {}).get('off') and 'Against: Feedback survey Below expected (21 of 35)' in by['Patient R']['why'], by.get('Patient R'))
        check('a survey from someone with the same name but another date of birth is ignored', 'Patient C' not in by, sorted(by))
        check('discharged 2 days ago: asked straight away', by.get('Patient N', {}).get('off') is False and 'discharged' in by['Patient N']['why'], by.get('Patient N'))
        foot = await pg.evaluate(ROOT_JS + ".querySelector('.upc-rr > p.text-muted').textContent")
        check('left out and counted: under 16/owing, cancelled, no good signs', "Left out: 2 under 16 or owing money, 1 last appointment cancelled or missed, 1 seen recently and not finished, 3 no good-outcome signs" in foot, foot)
        dn = await pg.evaluate(DONE)
        check('below a "Done" line: Asked (Halaxy\'s follow-up, sent when) and Not asked (Don\'t ask this time, with Undo)', [k for k in dn] == ['Asked (1)', 'Not Asked (1)']
              and dn['Asked (1)'][0][0] == 'Patient G' and dn['Asked (1)'][0][3] == 'Sent 01-Nov-2026 09:00' and dn['Not Asked (1)'][0][3] == 'Undo', dn)
        check('menu count', await pg.evaluate("(document.querySelector('a.upc-rr-menu .upc-rr-badge') || {}).textContent") == '3')
        menu = await pg.evaluate("[...document.querySelectorAll('#mainMenu a.mainmenu-sublink')].map(a => a.getAttribute('href'))")
        check('menu item under Patients, over the Patient List', '/a/pr/555/patient/#upc-review-requests' in menu, menu)
        inv_read = sorted({x[1] for x in S['log'] if x[1].startswith('/patient/invoice/')})
        check('owing money: the Unpaid Invoices report read once; only a patient it names has her invoices read', S.get('reports') == 1 and inv_read == ['/patient/invoice/111/list-data'], (S.get('reports'), inv_read))
        notes_read = sorted({x[1] for x in S['log'] if x[1].startswith('/note/menu/')})
        check('notes read only for finished patients not yet asked (nor marked Don\'t ask this time)', notes_read == ['/note/menu/linkPaG/%d/items' % i for i in (101, 102, 103, 110, 111, 112, 113, 114, 115, 117, 118)], notes_read)
        details = sorted({x[1] for x in S['log'] if '/note/sidebar/' in x[1] or '/patient/invoice/' in x[1]})
        check('labels, age and invoices read only for good-looking patients', all(re.search(r'/(101|102|103|109|110|111|114|115|117|118)(/|$)', x) for x in details) and len(details) >= 5, details)
        kept = await pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('upc-rr:')).map(k => localStorage.getItem(k)).join(' ')")
        check('note text never kept', not any(t in kept for t in ['Back to running', 'Referred to GP', 'Still sore', 'Knee pain']), kept[:300])
        look = await pg.evaluate("(() => { const r = " + ROOT_JS + "; return r.classList.contains('upc-native') && !r.shadowRoot && r.querySelector('table').className.startsWith('table table-striped table-bordered'); })()")
        check('Halaxy look', look)

        # Send review request for Patient A
        await pg.click("[data-send='101']")
        await pg.wait_for_selector('[data-upc-rr-confirm]')
        conf = await pg.evaluate("document.querySelector('[data-upc-rr-confirm]').innerText")
        check('asks first', 'Schedule the Review Request email for Patient A on Wednesday 11-Nov-2026 at 10:30?' in conf and not S['writes'], conf)
        await pg.click('[data-upc-rr-confirm] [data-c=yes]')
        await pg.wait_for_function("[...document.querySelectorAll('[data-upc-review-requests] tbody tr')].some(tr => tr.innerText.includes('Scheduled for Wednesday 11-Nov-2026 at 10:30'))", timeout=90000)
        dn = await pg.evaluate(DONE)
        check('sent: moves down to Asked at once', ['Patient A', 'Scheduled for Wednesday 11-Nov-2026 at 10:30'] == [dn.get('Asked (2)', [[]])[0][0], dn.get('Asked (2)', [[None, None, None, None]])[0][3]], dn)
        w = [x for x in S['writes'] if x[0] == 'followup']
        f = w[0][2] if w else {}
        check('follow-up for the next weekday 10:30 UK time, entered as UK time, Review Request email template only', len(w) == 1 and w[0][1] == 101 and f.get('form[recallTemplate]') == [''] and f.get('form[emailTemplate]') == ['45']
              and f.get('form[title]') == ['Review Request'] and f.get('form[isEmailMethod]') == ['1'] and 'form[isSmsMethod]' not in f and f.get('form[scheduleAt][date]') == ['11-Nov-2026']
              and f.get('form[scheduleAt][time][hour]') == ['10'] and f.get('form[scheduleAt][time][minute]') == ['30'] and f.get('form[_token]') == ['FT'], f)
        check('count drops once sent', await pg.evaluate("(document.querySelector('a.upc-rr-menu .upc-rr-badge') || {}).textContent") == '2')

        # Halaxy refuses: only its own reason is shown, not the form's hints
        S['rejectFollowup'] = True
        await pg.click("[data-send='114']")
        await pg.wait_for_selector('[data-upc-rr-confirm]')
        await pg.click('[data-upc-rr-confirm] [data-c=yes]')
        # Queue: Don't ask for Patient B pressed straight away, while Patient E's request is still going
        await pg.click("[data-skip='102']")
        await pg.wait_for_selector('[data-upc-rr-confirm]')
        await pg.click('[data-upc-rr-confirm] [data-c=yes]')
        q = await pg.evaluate("[...document.querySelectorAll('[data-upc-review-requests] tbody tr')].filter(tr => tr.cells[0].textContent.trim() === 'Patient B').map(tr => tr.querySelector('.upc-rr-acts').textContent.trim())")
        check('queue: the next patient can be pressed straight away and waits its turn', q == ['Queued'], q)
        await pg.wait_for_function("[...document.querySelectorAll('[data-upc-review-requests] tbody tr')].some(tr => tr.innerText.includes('not accepted'))", timeout=90000)
        err = await pg.evaluate("[...document.querySelectorAll('[data-upc-review-requests] .upc-rr-acts .upc-err')].map(e => e.textContent).join(' | ')")
        check('a refusal shows Halaxy\'s reason only', err == 'Adding the follow-up was not accepted by Halaxy: Scheduled date must be in the future', err)
        S['rejectFollowup'] = False

        # With a Review Reminder follow-up set up in Halaxy: a reminder a week later, same time
        S['reminder'] = True
        await pg.click("[data-send='114']")
        await pg.wait_for_selector('[data-upc-rr-confirm]')
        await pg.click('[data-upc-rr-confirm] [data-c=yes]')
        await pg.wait_for_function("[...document.querySelectorAll('[data-upc-review-requests] tbody tr')].some(tr => tr.innerText.includes('reminder Wednesday 18-Nov-2026 at 10:30'))", timeout=90000)
        w = [x for x in S['writes'] if x[0] == 'followup' and x[1] == 114]
        check('reminder added a week later from the Review Reminder templates', len(w) == 2 and w[1][2].get('form[recallTemplate]') == [''] and w[1][2].get('form[emailTemplate]') == ['46']
              and w[1][2].get('form[scheduleAt][date]') == ['18-Nov-2026'] and w[1][2].get('form[title]') == ['Review Reminder'], [x[2] for x in w])
        S['reminder'] = False

        # Don't ask for Patient B (queued above)
        # (up to a minute: by now the check has used this minute's 45 requests, and the pacing waits its turn)
        await pg.wait_for_function("[...document.querySelectorAll('[data-upc-review-requests] .upc-divider ~ .card tbody tr')].some(tr => tr.cells[0].textContent.trim() === 'Patient B')", timeout=90000)
        lines = [re.sub(r'<[^>]+>', '', x) for x in S['notes'][0]['html'].split('</p>') if x.strip()]
        lb = next((r['when'] for r in rows0 if r['who'] == 'Patient B'), None)
        check('Don\'t ask this time: noted for every PC with the visit it applies to; nothing changed on the patient', any(l.startswith('skip.102 | ') and l.endswith(' | ' + datetime.datetime.strptime(lb, '%d-%b-%Y').strftime('%Y-%m-%d')) for l in lines)
              and not [x for x in S['writes'] if x[0] == 'edit'], (lines, lb, [x[:2] for x in S['writes']]))
        # Live list (CH, 18 Dec 2026): opened again (reloaded) before the next check, the request sent is still shown as sent, and
        # Send review request is not offered for Patient A again
        await pg.reload()
        await pg.wait_for_selector('[data-upc-review-requests] .card', timeout=20000)
        dn = await pg.evaluate(DONE)
        asked = [r[0] for k, v in dn.items() if k.startswith('Asked') for r in v]
        check('opened again: the sent request still shows under Asked, no Send button for it', 'Patient A' in asked and not await pg.evaluate("!!document.querySelector(\"[data-send='101']\")"), dn)
        check('no page errors', not errors, errors)

        # Check again: results kept, notes not read again
        n = len(S['log'])
        await pg.click('[data-a=refresh]')
        await pg.wait_for_function("!document.querySelector('[data-a=refresh]').disabled", timeout=60000)
        again = [x[1] for x in S['log'][n:]]
        check('checking again reuses what was read', not any('/note/' in x or '/patient/invoice/' in x or '/survey/view/' in x for x in again) and any('task-followup/list/data' in x for x in again), again)
        rows = await pg.evaluate(ROWS)
        check('after sending, A is left out as already asked', 'Patient A' not in {r['who'] for r in rows}, rows)
        await ctx.close()

        # Someone else signed in
        fresh()
        S['user'] = 'Wendy Pritchard'
        ctx = await browser.new_context(timezone_id='Europe/London')
        await ctx.clock.install(time=NOW)
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + RR + "\n});")
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/#upc-review-requests')
        await pg.wait_for_timeout(6000)
        check('others: no menu item, no page, no requests', await pg.evaluate("!document.querySelector('.upc-rr-menu') && !" + ROOT_JS)
              and [x for x in S['log'] if not re.search(r'/patient/?$|/communication-log/organisation/78842/list-data$', x[1])] == [], S['log'])   # core's hourly clinic settings read allowed
        await ctx.close()

        # If Halaxy reads follow-up times in Sydney's zone again (as before 8 Dec 2026): that add is said, the next allows for it
        fresh()
        S['halaxy_tz'] = 'Australia/Sydney'
        ctx = await browser.new_context(timezone_id='Europe/London')
        await ctx.clock.install(time=NOW)
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/')
        add = "UPC.followUps.add(101, { template: 'Review Request', when: new Date('2026-11-11T10:30:00Z') }).then(() => 'ok', (e) => e.message)"
        r1 = await pg.evaluate(add)
        tz = await pg.evaluate("localStorage.getItem('upc-core:followupTz')")
        check('Halaxy reading Sydney time again: said, with what to do', 'Halaxy has changed how it reads follow-up times, and the next one allows for it' in r1 and tz == 'Australia/Sydney', (r1, tz))
        r2 = await pg.evaluate(add)
        w = [x for x in S['writes'] if x[0] == 'followup']
        check('...and the next add is entered as Sydney time (21:30) and matches', r2 == 'ok' and w[-1][2].get('form[scheduleAt][time][hour]') == ['21'], (r2, [x[2].get('form[scheduleAt][time][hour]') for x in w]))
        S.pop('halaxy_tz', None)
        await ctx.close()

        # The phrase reader
        fresh()
        ctx = await browser.new_context()
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + RR + "\n});")
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/')
        cases = await pg.evaluate("""[
          'Patient reports 100% improvement, fully recovered.', 'Not 100% better yet.', 'No longer pain free after the weekend.', 'Pain free. Ran the Manchester half marathon.',
          'Has returned to full training. NPRS 1/10. Really pleased.', 'Had a flare-up after gardening.', 'Self-managing with home exercises; see as needed.',
          'Pain worse on stairs at first assessment. No need for a scan. Discussed injection options. Discharged.', 'Referred to GP for bloods.', 'No flare-up since last session.'
        ].map((t) => window.upcReviewRequests.phrases(t))""")
        check('"100% improvement, fully recovered" counts', '100% better' in cases[0]['good'], cases[0])
        check('"not 100% better" counts against, not for', not cases[1]['good'] and 'not fully better' in cases[1]['bad'], cases[1])
        check('"no longer pain free" is not pain-free', 'pain-free' not in cases[2]['good'], cases[2])
        check('pain-free and a race', 'pain-free' in cases[3]['good'] and 'race or event done' in cases[3]['good'], cases[3])
        check('back to training, low pain score, pleased', 'back to sport or work' in cases[4]['good'] and 'low pain score' in cases[4]['nice'] and 'very happy' in cases[4]['nice'], cases[4])
        check('flare-up counts against', 'worse or flare-up' in cases[5]['bad'], cases[5])
        check('self-managing, see as needed', 'self-managing' in cases[6]['good'] and 'see as needed' in cases[6]['good'], cases[6])
        check('plain mentions (worse on stairs, a scan, injection options) don\'t count against', not cases[7]['bad'] and 'discharged' in cases[7]['good'], cases[7])
        check('referred to GP counts against', 'referred on' in cases[8]['bad'], cases[8])
        check('"no flare-up" doesn\'t count against', not cases[9]['bad'], cases[9])
        await ctx.close()
        await browser.close()

    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
