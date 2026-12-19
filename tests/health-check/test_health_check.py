"""
Test for the health check, against a mock Halaxy that can be broken in specific ways.

Checks: a healthy Halaxy shows nothing; a missing calendar function, a missing invoice page
element, a missing calendar data field, a new appointment status, a script error and an update
problem are each reported with the scripts they affect; a Halaxy version change is noted and
triggers the data checks; nothing stored contains patient details; only Carl Healy sees the notice
and the menu item, while results are still collected for everyone.

Run:  python3 tests/health-check/test_health_check.py [path/to/health-check.user.js]   (default: beta)
Needs: Python 3 with Playwright (Chromium).
"""
import re
import asyncio, json, sys, time, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = Path(sys.argv[1]) if len(sys.argv) > 1 else ROOT / 'beta' / 'health-check.user.js'
STATE = {'version': '4.12', 'break': set(), 'user': 'Carl Healy'}

GLOBALS = r"""
<script>
  var f = function () {};
  window.jQuery = function () {}; jQuery.ui = { intersect: f }; jQuery.hkTypes = { Date: f };
  window.HkUser = { linkPrG: 11, pracID: 11, pracName: USER };
  window.hk_glob = { preferences: { timeFormat: 'H:i' }, variables: {} };
  window.HkCalendar = {
    initForPrac: f, calendarModel: { get: f }, PathForEventJSON: '/a/pr/555/calendar/json', PathForNewEvent: 'x', PathForNewAppointment: 'y',
    preferences: {}, timeslotHeights: {}, Timeline: { position: f, tick: f }, Toolbar: { zoomIn: f, zoomOut: f },
    updateSingleEvent: f, Grid: { getCalendarData: f }, getEventUrlQueryParams: f, tEvent: f, eventsView: { render: f },
    RenderPrac: { toggleMultiPrac: f, renderMultiPracCalendar: f }, Render: { resizeCalendar: f }, calMenu: { refresh: f }
  };
  window.HealthKit = { swapPrac: f, getThemeFontSize: f };
  window.CalendarSettingsPrac = { setModePracts: f, savePracState: f };
  window.HkUtils = { appendURL: f }; window.HkUI = { flash: { show: f } };
  window.showToast = f; window.Hk = { PushNotification: { onResponseType: f } };
  BREAK
</script>"""
SIDEBAR = ("<nav id='sidebar' style='position:fixed;left:0;top:0;bottom:0;width:210px;z-index:1000;background:#222'>"
           "<ul id='mainMenu'><li>Reports</li></ul></nav>"
           # Like Halaxy's patient notes list: a panel at the bottom left, above the page's own layer
           "<div id='mockNotesList' style='position:fixed;left:210px;bottom:0;width:420px;height:520px;z-index:100;background:#eee'></div>")
CAL_BODY = (SIDEBAR + "<div id='alerts'></div><span id='btn-chat-popover-open'></span><div id='practitioner-select'><div class='dropdown-menu'></div></div>"
            "<div id='calToolbar'><div class='loading'></div><button id='activeLocation'></button></div><button id='btnCalendarPreferences'></button><script type='text/template' id='tpl-event'></script><script type='text/template' id='tpl-toast'></script><div id='toast-container'></div>"
            "<div id='swapPracList'><input class='toggle-prac'></div><div id='calendarViewPort'><div class='cal'>"
            "<div class='timeLabel'>08:00</div><div class='timeslot' ts='1'></div></div></div><div id='footer'></div>")


def page(path):
    brk = ''
    if 'timeline' in STATE['break']:
        brk = 'delete HkCalendar.Timeline;'
    head = "<script src='https://cdn.halaxy.com/z/version/%s/build/app.js'></script>" % STATE['version'] + GLOBALS.replace('BREAK', brk).replace('USER', json.dumps(STATE['user']))
    body = CAL_BODY if path.endswith('/calendar') else SIDEBAR
    if 'login' in STATE['break']:   # the log-in page: nobody signed in, no side menu
        body = "<form id='login'><input name='email'></form>"
    if path.endswith('/calendar') and 'slow' in STATE['break']:   # calendar takes 2 s to draw
        body = body.replace("<div class='timeLabel'>08:00</div>", "") + ("<script>setTimeout(function () { document.querySelector('.cal')"
                ".insertAdjacentHTML('afterbegin', \"<div class='timeLabel'>08:00</div>\"); }, 2000);</script>")
    if '/invoice/' in path:
        body += "<table id='invoiceLines'></table>" + ('' if 'invoice' in STATE['break'] else "<table id='invoicePayments'></table>")
    return "<!doctype html><html><head>%s</head><body class='vs-theme vs-theme-milky-way'>%s</body></html>" % (head, body)


def events():
    now = int(time.time())
    out = []
    for i, (status, note) in enumerate([('', 'published-clinical-note'), ('cancelled', 'empty-clinical-note'), ('', 'draft-clinical-note'), ('check-response', 'published-clinical-note')]):
        if 'status' in STATE['break'] and i == 2:
            status = 'no-show'
        e = {'id': i, 'type': 'appointment', 'start': now - 3600 * i, 'end': now - 3600 * i + 1800, 'linkPaGId': 400 + i,
             'practitionerID': 11, 'invoiceID': 500 + i, 'noteID': 600 + i, 'colour': '#FEF2C0', 'appointmentStatus': status,
             'noteStatusCss': note, 'invoiceStatus': 'Unpaid' if i == 3 else 'Paid In Full', 'invStatusCss': 'paid', 'isRequest': False, 'isGroupAppointment': False,
             'title': "<span class='name-text'>Patient 09:0%d</span>" % i}
        if 'field' in STATE['break']:
            del e['noteStatusCss']
        out.append(e)
    return out


async def halaxy(route):
    u = urllib.parse.urlparse(route.request.url)
    p = u.path
    if u.netloc == 'cdn.halaxy.com':
        return await route.fulfill(body='', content_type='application/javascript')
    j = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/lookup/practitioner'):
        return await j([{'id': 11, 'name': 'Prac One'}])
    if p.endswith('/profile/group/appointmenttypes/data'):
        return await j([{'id': 1, 'title': 'Type', 'backgroundColor': '#FF0000', 'status': 'Active'}])
    if p.endswith('/funder/fee/data'):
        return await j([{'funder': 'Self-Funded', 'feeColour': '#FEF2C0', 'status': 'current', 'feeNumber': 'IA-IA'}])
    if p.endswith('/communication-log/organisation/78812/list-data'):
        return await j({'data': [{'id': 1, 'date': '2026-11-14 10:00:00', 'creator': 'Carl Healy', 'content': '<p>Starling statement</p>'}]})
    if re.search(r'/communication-log/organisation/78842/\d+/delete$', p):
        return await j({'status': 'FORM', 'title': 'Delete Admin Note', 'message': "<div><a class='ajax btn btn-outline-primary' href='/a/pr/555/communication-log/organisation/78842'>Cancel</a>"
                        "<a class='btn btn-outline-danger ajax' href='/a/pr/555/communication-log/organisation/78842/2/delete/ab12'>Delete</a></div>"})
    if p.endswith('/communication-log/organisation/78842/list-data'):
        return await j({'data': [{'id': 2, 'date': '2026-11-15 10:00:00', 'creator': 'Carl Healy', 'content': '\n<p class="font-weight-bold">Log Notes</p>\n<p>UPC shared checks: Missing details</p><p>301 | 2026-11-15 10:00 | ok</p>'},
                                 {'id': 3, 'date': '2026-11-14 10:00:00', 'creator': 'Carl Healy', 'content': '<p>UPC shared checks: Missing details</p>'},
                                 {'id': 4, 'date': '2026-11-14 10:00:00', 'creator': 'Carl Healy', 'content': '<p>Something else</p>'}]})
    if p.endswith('/communication-log/organisation/78812/new'):
        return await j({'status': 'FORM', 'message': "<form id='adminNoteForm'><input name='form[_token]'><input name='form[communicationDateTime][date]'><textarea name='form[logContent]'></textarea></form>"})
    if p.endswith('/organisation/78812/balance/data'):
        return await j({'data': [{'id': 1, 'type': 'Direct Deposit', 'date': '2026-10-05T00:00:00', 'amount': 120, 'balance': 0, 'clinic': '', 'practitioner': ''}]})
    if p.endswith('/organisation/78972'):   # the recordings organisation: a card with its title and comments
        return await route.fulfill(body="<html><body><div class='card attachment-file-card' data-href='/a/file/get/r.ogg'><h6>Recording 25-Nov-2026 10:00, Patient 01, Practitioner One, note 7001</h6>"
                                   "<div>25-Nov-2026</div><div>Appointment recorder; note 7001; patient 9001; 03:00, 10:00 to 10:03</div></div><a data-modal-href='/a/pr/555/file/edit/6'>Edit</a></body></html>", content_type='text/html')
    if p.endswith('/organisation/78812'):
        return await route.fulfill(body="<html><body><a data-modal-href='/a/pr/555/file/upload/organisation/78812'>Add Files</a>"
                                   "<div class='card attachment-file-card' data-href='/a/file/get/x.pdf'>Starling statement</div><a data-modal-href='/a/pr/555/file/edit/5'>Edit</a></body></html>", content_type='text/html')
    if re.search(r'/invoicefunctions/0/pay/offline/0/\d+$', p):
        STATE.setdefault('payReads', []).append(route.request.method)
        dd = '' if 'payform' in STATE['break'] else "<option value='9'>Direct Deposit</option>"
        return await j({'status': 'FORM', 'message': "<form id='paymentForm'><select name='form[paymentMethod]'><option value='592'>Card</option>%s</select>"
                        "<input name='form[paymentDate]'><input name='form[amount]'><input name='form[note]'><select name='form[practitioner]'><option value=''>-</option></select><input type='hidden' name='form[_token]' value='t'></form>" % dd})
    if p.endswith('/calendar/json'):
        return await j({'status': 'OK', 'payload': {'events': events()}})
    if '/patient/invoice/' in p and p.endswith('/list-data'):
        return await j([{'id': 501, 'total': 45, 'balance': 0, 'status': 'Paid In Full'}])
    if p.endswith('/task/task-followup/list/data'):
        return await j([{'id': 1, 'title': 'Review Request', 'status': 'Sent', 'assignedToUrl': '/a/pr/555/patient/1', 'linkedToUrl': ''}])
    if p.endswith('/report/survey/feedback-data'):
        return await j([{'id': 7001, 'template': 'How Was Your Appointment?', 'patientName': 'Mr Patient 09:00', 'answeredDate': '10-Nov-2026 14:00', 'appointmentDateAndTime': '10-Nov-2026 09:00'}])
    if re.search(r'/report/survey/view/\d+$', p):
        total = '' if 'survey' in STATE['break'] else "<span id='note_total_score'>35</span>"
        return await j({'status': 'FORM', 'message': "<h3>Total: %s <span class='score-level-name'> - <span>Excellent</span></span></h3><p class='answerContainer'><span class='answerName'>How helpful was today's appointment?</span></p><span class='answer-wrap'>15 - 5</span>" % total})
    if p == '/a/magic/lookup/patient':
        if urllib.parse.parse_qs(urllib.parse.urlparse(route.request.url).query).get('_locale') != ['555']:   # as live
            return await route.fulfill(body='<html></html>', content_type='text/html')
        return await j({'suggest': {}, 'lookup': [], 'imports': [], 'addtype': 'patient'})
    if re.search(r'/task/new/linkPaG/\d+$', p):
        return await j({'status': 'FORM', 'message': "<form id='form_task_edit'><input name='form[title]'><select name='form[linkPrGs][]'><option value='31'>Carl Healy</option></select><input name='form[priority]'><input name='form[displayDueDate]'><textarea name='form[comment]'></textarea><input type='hidden' name='form[_token]' value='t'></form>"})
    if re.search(r'/patient/\d+/edit$', p):
        return await route.fulfill(body="<form><input name='patientdetailmain[linkPaG][linkpagaddresses][0][address][firstline]' value='x'><input name='patientdetailmain[linkPaG][linkpagaddresses][0][address][postcode]' value='y'><input name='patientdetailmain[name][forename]' value='x'><input name='patientdetailmain[name][surname]' value='x'><select name='patientdetailmain[linkPaG][customStatus]'><option value='current'>Current</option></select><select name='patientdetailmain[dob][day]'></select><select name='patientdetailmain[dob][month]'></select><select name='patientdetailmain[dob][year]'></select><input name='patientdetailmain[linkPaG][linkphonepas][0][phone][number]'><input name='patientdetailmain[contactEmail]'></form>", content_type='text/html')
    if re.search(r'/task/linkPaG/\d+/list-data$', p):
        return await j([{'id': 1, 'title': 'Call back', 'comment': '', 'status': 'Pending'}])
    if re.search(r'/task/new/invoice/\d+$', p):
        f = "<form id='form_task_edit'><input name='form[title]'><select name='form[linkPrGs][]'><option value='31'>Carl Healy</option></select><input type='radio' name='form[priority]' value='2'>"
        f += ("" if 'task' in STATE['break'] else "<input name='form[displayDueDate]'>") + "<textarea name='form[comment]'></textarea><input type='hidden' name='form[_token]' value='t'></form>"
        return await j({'status': 'FORM', 'message': f})
    if re.search(r'/appointment/\d+$', p):
        good = "<div class='appointment-details-popup'><div class='subTitle'>Notes</div><div class='px-2'>x</div></div>"
        return await route.fulfill(body='<div></div>' if 'details' in STATE['break'] else good, content_type='text/html')
    if '/invoice/options/' in p:
        opts = "<option value=''>Active</option>" + ('' if 'settings' in STATE['break'] else "<option value='issued'>Issued</option>")
        return await j({'status': 'FORM', 'title': 'Invoice Settings', 'message': "<form id='frmInvoiceType'><select name='form[status]'>%s</select>"
                        "<input type='hidden' name='form[_token]' value='T'></form>" % opts})
    await route.fulfill(body=page(p), content_type='text/html')


FAILS = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)))
    if not ok:
        FAILS.append(name)


sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fakeclock import idle   # moves the fake clock on instead of waiting in real time

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        async def context(**kw):
            c = await browser.new_context(**kw)
            await c.route('https://eu.halaxy.com/**', halaxy)
            await c.route('https://cdn.halaxy.com/**', halaxy)
            await c.add_init_script("window.__hxHealthTest = { delay: 50 }; window.__menu = [];"
                                    "window.GM_registerMenuCommand = (l, f) => window.__menu.push([l, f]);")
            await c.add_init_script(SCRIPT.read_text())
            return c

        async def wait_20s(path):
            # A page loaded, then 21 s of its time passed on a fake clock. Each in a fresh context with the same storage:
            # Playwright replays a context's clock moves on every page loaded after them, so a later page would look 20 s old
            c = await context(storage_state=await ctx.storage_state())
            await c.clock.install()
            p2 = await c.new_page()
            p2.on('pageerror', lambda e: errors.append(str(e)))
            await p2.goto('https://eu.halaxy.com' + path)
            await p2.wait_for_timeout(1200)
            pill = lambda: p2.evaluate("(document.querySelector('[data-hx-health]').querySelector('.upc-hc-pill') || {}).textContent || ''")
            before = await pill()
            await idle(p2, 21000)
            after, menu = await pill(), await p2.evaluate("window.__menu.length")
            await c.close()
            return before, after, menu

        ctx = await context()
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))

        async def load(path='/a/pr/555/calendar'):
            await pg.goto('https://eu.halaxy.com' + path)
            await pg.wait_for_timeout(1200)
            probs = await pg.evaluate('hxHealth.problems()')
            pill = await pg.evaluate("(document.querySelector('[data-hx-health]').querySelector('.upc-hc-pill') || {}).textContent || ''")
            return probs, pill

        # 1. Healthy
        probs, pill = await load()
        check('healthy Halaxy: no problems, no notice', probs == [] and pill == '', (probs, pill))
        # An older health check's saved result (a data problem, checked just now) is replaced at once by the new version
        await pg.evaluate("""(() => {
            const r = JSON.parse(localStorage.getItem('upc-health:results') || '{}');
            r['data-calendar'] = { title: 'Calendar data', scripts: ['Outstanding actions'], problems: ['old version complaint'], at: Date.now(), page: 'data' };
            r['reports'] = { title: "Halaxy's table builder", scripts: ['Custom Reports', 'Remittances'], problems: ['HxGridTable()'], at: Date.now(), page: '/a/pr/:n/report/referral/:n' };
            localStorage.setItem('upc-health:resultsBy', JSON.stringify('0.0.1'));
            localStorage.setItem('upc-health:results', JSON.stringify(r));
            localStorage.setItem('upc-health:dataAt', JSON.stringify(Date.now()));
            localStorage.setItem('upc-health:dataBy', JSON.stringify('0.0.1'));
        })()""")
        probs2, pill2 = await load()
        check('new health check version re-checks at once, clearing the old results (data and page)', probs2 == [] and pill2 == '', (probs2, pill2))
        # The patient's Invoices tab (/patient/invoice/{patient}/) is a list, not an invoice: no invoice layout check there
        await load('/a/pr/555/patient/invoice/9/')
        r = await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:results') || '{}')")
        check('the patient Invoices tab is not checked as an invoice page', 'invoice-page' not in r or not r['invoice-page']['problems'], r.get('invoice-page'))
        probs3, pill3 = await load()
        check('and then waits for the daily check again', await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:dataBy'))") != '0.0.1' and probs3 == [], probs3)
        stored = await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:halaxy'))")
        check('Halaxy version recorded', stored and stored['version'] == '4.12', stored)
        results = await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:results'))")
        check('data checks ran', all(k in results for k in ('data-calendar', 'data-fees', 'data-practitioners', 'data-invoices', 'data-org-deposits', 'data-org-deposit-add', 'data-org-files', 'data-org-notes', 'data-org-note-add', 'data-shared-notes')), list(results))
        sh = results.get('data-shared-notes') or {}
        check('shared notes: read, and two notes for one script mentioned (not a problem)', sh.get('problems') == [] and sh.get('info') == '2 shared notes. Two are called "UPC shared checks: Missing details": the scripts merge them on their next check.', sh)
        check('recordings organisation: its file cards show the recorder\'s comments (other PCs find recordings by them)', 'data-recordings-files' in results and not results['data-recordings-files']['problems'] and results['data-recordings-files']['info'] == '1 recording.', results.get('data-recordings-files'))
        check('funder profile checks pass', all(not results[k]['problems'] for k in ('data-org-deposits', 'data-org-deposit-add', 'data-org-files', 'data-org-notes', 'data-org-note-add')), {k: results.get(k) for k in ('data-org-deposits', 'data-org-deposit-add', 'data-org-files')})
        check('add deposit pop-up only read', set(STATE.get('payReads', [])) == {'GET'}, STATE.get('payReads'))
        await pg.evaluate("window.__menu.find(m => m[0] === 'Health check: show results')[1]()")
        txt = await pg.evaluate("document.querySelector('[data-hx-health]').textContent")
        check('menu opens results: all passed', 'All checks passed' in txt and 'Halaxy version 4.12' in txt, txt[:200])

        # 1b. Custom Reports retired (11 Nov 2026): no table builder check on report pages any more
        probs, pill = await load('/a/pr/555/report/finance/')
        check('no table builder check now Custom Reports is retired', not [p for p in probs if 'table builder' in p['title']], probs)

        # 2. Halaxy calendar code changed
        STATE['break'] = {'timeline'}
        probs, pill = await load()
        check('missing calendar function reported', any(x['title'] == "Halaxy's calendar code has changed" and 'HkCalendar.Timeline.position()' in x['lines']
                                                        and 'Calendar controls' in x['scripts'] for x in probs), probs)
        check('notice shown', pill == 'Clinic scripts: 1 problem', pill)
        await pg.evaluate("document.querySelector('[data-hx-health]').querySelector('.upc-hc-pill').click()")
        clear = await pg.evaluate("""() => {
            const sh = document.querySelector('[data-hx-health]');
            return ['.upc-hc-pill', '.upc-hc-panel'].map(s => {
                const r = sh.querySelector(s).getBoundingClientRect();
                return [[r.left + 2, r.top + 10], [r.left + r.width / 2, r.top + r.height / 2]]
                    .every(([x, y]) => sh.contains(document.elementFromPoint(x, y)));
            });
        }""")
        check('notice and panel are not hidden behind the side menu or side panels', clear == [True, True], clear)
        mid = await pg.evaluate("(() => { const r = document.querySelector('[data-hx-health] .upc-hc-pill').getBoundingClientRect(); return [r.left + r.width / 2, (210 + innerWidth) / 2]; })()")
        check('notice at the bottom centre of the content area', abs(mid[0] - mid[1]) <= 2, mid)
        STATE['break'] = set()
        probs, pill = await load()
        check('fixed on next calendar visit', probs == [] and pill == '', probs)

        # 3. Page checks only run where they apply
        STATE['break'] = {'invoice'}
        probs, _ = await load('/a/pr/555/invoice/123')
        check('invoice page element reported for Rebate sync', any(x['title'] == 'Invoice page layout has changed' and 'Rebate sync' in x['scripts'] for x in probs), probs)
        probs, _ = await load('/a/pr/555/patient/9')
        check('result kept until that page is visited again', len(probs) == 1, probs)
        STATE['break'] = set()
        await load('/a/pr/555/invoice/123')

        # 4. Halaxy update: data checks run straight away and catch data changes
        STATE['version'] = '4.13'
        STATE['break'] = {'field', 'status', 'settings', 'details', 'task', 'survey', 'payform'}
        probs, pill = await load()
        stored = await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:halaxy'))")
        check('Halaxy update noted', stored['version'] == '4.13' and stored['previous'] == '4.12', stored)
        cal = [x for x in probs if x['title'] == 'Calendar data has changed']
        lines = cal[0]['lines'] if cal else []
        check('missing data field reported', 'field noteStatusCss' in lines, lines)
        check('new appointment status reported, with an example time to find it', any('no-show' in l and re.search(r'for example the appointment at \d\d:\d\d on \d\d-[A-Z][a-z]{2}-\d{4}', l) for l in lines), lines)
        check('check-response is a known status', not any('check-response' in l for l in lines), lines)
        tsk = [x for x in probs if x['title'] == 'Add-task pop-up has changed']
        check('add-task pop-up change reported for Remittances', tsk and 'Remittances' in tsk[0]['scripts'] and any('displayDueDate' in l for l in tsk[0]['lines']), tsk)
        det = [x for x in probs if x['title'] == 'Appointment details pop-up has changed']
        check('appointment details layout change reported for Invoice Funder', det and 'Invoice Funder' in det[0]['scripts'], det)
        sv = [x for x in probs if x['title'] == 'Survey responses has changed']
        check('survey response layout change reported for Feedback alerts and Review requests', sv and 'Feedback alerts' in sv[0]['scripts'] and any('note_total_score' in l for l in sv[0]['lines']), sv)
        sett = [x for x in probs if x['title'] == 'Invoice settings (cogwheel) has changed']
        pay = [x for x in probs if x['title'] == 'Add deposit pop-up has changed']
        check('no Direct Deposit in the add deposit pop-up reported for Bank statement', pay and pay[0]['lines'] == ['no Direct Deposit payment method'] and 'Bank statement' in pay[0]['scripts'], (pay, [x['title'] for x in probs]))
        check('cogwheel status change reported for Invoice Funder', sett and sett[0]['lines'] == ['no Issued status'] and 'Invoice Funder' in sett[0]['scripts'], sett)
        STATE['break'] = set()
        await pg.evaluate('hxHealth.run(true)')
        await pg.wait_for_timeout(500)
        check('cleared after a healthy check', await pg.evaluate('hxHealth.problems()') == [])

        # 5. Script errors and update problems
        await pg.evaluate("document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'calendar-controls.user.js', message: 'x is undefined' }) }))")
        probs = await pg.evaluate('hxHealth.problems()')
        check('script error reported by name', any(x['title'] == 'Calendar controls stopped with an error' for x in probs), probs)
        await pg.evaluate("localStorage.setItem('upc-loader:lastProblems:stable', JSON.stringify(['Could not reach GitHub']))")
        probs, pill = await load()
        check('update problem reported', any(x['title'] == 'Updates could not be fetched' for x in probs), probs)
        check('errors persist across pages', any(x['title'] == 'Calendar controls stopped with an error' for x in probs))
        await pg.evaluate("document.querySelector('[data-hx-health]').querySelector('.upc-hc-pill').click()")
        await pg.evaluate("document.querySelector('[data-hx-health]').querySelector('[data-act=clear]').click()")
        probs = await pg.evaluate('hxHealth.problems()')
        check('clear script errors', [x['title'] for x in probs] == ['Updates could not be fetched'], probs)
        # A script takes back its own error once a later try works (Patient forms, 25 Nov 2026); other errors stay
        ev = "document.dispatchEvent(new CustomEvent('%s', { detail: JSON.stringify(%s) }))"
        await pg.evaluate(ev % ('upc-loader-error', "{ file: 'patient-forms.user.js', message: 'Patient A (reminder): Halaxy didn\\'t return the template page.' }"))
        await pg.evaluate(ev % ('upc-loader-error', "{ file: 'patient-forms.user.js', message: 'Patient B (reminder): something else' }"))
        await pg.evaluate(ev % ('upc-loader-error-clear', "{ file: 'calendar-controls.user.js', prefix: 'Patient A (reminder): ' }"))
        n = len(await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:errors') || '[]')"))
        await pg.evaluate(ev % ('upc-loader-error-clear', "{ file: 'patient-forms.user.js', prefix: 'Patient A (reminder): ' }"))
        left = [x['message'] for x in await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:errors') || '[]')")]
        check('an error taken back by its own script only, by its start', n == 2 and left == ['Patient B (reminder): something else'], (n, left))
        await pg.evaluate("localStorage.setItem('upc-health:errors', '[]')")

        # 6. Two tabs checking at once keep each other's results
        await pg.evaluate("Object.keys(localStorage).filter(k => k.startsWith('upc-health:')).forEach(k => localStorage.removeItem(k))")
        STATE['break'] = {'slow'}
        pg2 = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/calendar')       # page checks wait for the calendar
        await pg2.goto('https://eu.halaxy.com/a/pr/555/patient/9')     # data checks run meanwhile
        await pg.wait_for_timeout(3500)
        keys = sorted((await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:results'))")).keys())
        check('two tabs at once: page and data results both kept', 'calendar' in keys and 'data-calendar' in keys and 'data-run' in keys, keys)
        await pg2.close()
        STATE['break'] = set()

        # 7. Shown only to Carl Healy; collected for everyone
        await pg.evaluate("document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'alerts.user.js', message: 'y is undefined' }) }))")
        STATE['user'] = 'Wendy Pritchard'
        await pg.evaluate("window.__menu = []")
        await pg.evaluate("localStorage.removeItem('upc-health:dataAt')")
        probs, pill = await load()
        check('another sign-in: no notice, no menu item', pill == '' and await pg.evaluate("window.__menu.length") == 0, (pill, await pg.evaluate("window.__menu.map(m => m[0])")))
        check('another sign-in: problems and data checks still collected', any(x['title'] == 'Alerts stopped with an error' for x in probs) and
              await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:dataAt')) > 0"), probs)
        await pg.evaluate("hxHealth.open()")
        check('another sign-in: opening it does nothing', await pg.evaluate("document.querySelector('[data-hx-health]').innerHTML") == '')
        STATE['user'] = 'Carl Healy'
        probs, pill = await load()
        check('CH signs in on the same PC: the problem collected meanwhile shows', pill.startswith('Clinic scripts:') and
              await pg.evaluate("window.__menu.map(m => m[0])") == ['Health check: show results', 'Health check: check timings'], (pill, await pg.evaluate("window.__menu.map(m => m[0])")))
        STATE['user'] = ''
        STATE['break'] = {'login'}
        _, pill, menu = await wait_20s('/a/login')
        check('log-in page (nobody signed in): never shown', pill == '' and menu == 0, pill)
        STATE['break'] = set()
        before, pill, _ = await wait_20s('/a/pr/555/calendar')
        check('signed-in page, name not read yet: hidden at first', before == '', before)
        check('signed-in page, name still not readable after 20 s: shown rather than hidden', pill.startswith('Clinic scripts:'), pill)
        STATE['user'] = 'Carl Healy'
        await pg.evaluate("localStorage.setItem('upc-health:errors', '[]')")

        # 8. No patient details stored
        dump = await pg.evaluate("JSON.stringify(Object.keys(localStorage).filter(k => k.startsWith('upc-health:')).map(k => localStorage.getItem(k)))")
        check('nothing stored contains patient details', 'Patient 09' not in dump and 'name-text' not in dump, dump[:300])
        # A request that never reached Halaxy is not Halaxy changing: an old result of that kind is dropped, a new one ignored.
        await pg.evaluate("""(() => { const r = JSON.parse(localStorage.getItem('upc-health:results') || '{}');
          r['data-patient-tasks'] = { title: 'Patient tasks', scripts: ['Feedback alerts'], problems: ['NetworkError when attempting to fetch resource.'], at: Date.now(), page: 'data' };
          localStorage.setItem('upc-health:results', JSON.stringify(r)); })()""")
        probs, pill = await load()
        net = await pg.evaluate("JSON.parse(localStorage.getItem('upc-health:results') || '{}')['data-patient-tasks'] || null")
        check('a network failure is not reported as Halaxy changing (old one dropped)', net is None and not any('Patient tasks' in str(x) for x in probs), (net, probs))
        check('no page errors', not errors, errors)
        # A problem on another login becomes a task for the person who looks into them, once (CH, 11 Dec 2026)
        for user, want in (('Diana Satalova', 1), ('Carl Healy', 0)):
            STATE['user'] = user
            c = await context()
            await c.clock.install()
            await c.add_init_script("window.__tasks = []; window.UPC = { tasks: { addToOrganisation: async (org, t) => { window.__tasks.push([org, t]); return true; } } };")
            p3 = await c.new_page()
            await p3.goto('https://eu.halaxy.com/a/pr/555/calendar')
            await p3.wait_for_timeout(800)
            send = "document.dispatchEvent(new CustomEvent('upc-loader-error', { detail: JSON.stringify({ file: 'packages.user.js', message: 'Package count not available: test' }) }))"
            await p3.evaluate(send)
            await idle(p3, 16000)
            await p3.evaluate(send)
            await idle(p3, 16000)
            got = await p3.evaluate("window.__tasks.map(([o, t]) => [o, t.title, t.assignee, t.comment.includes('Package count not available: test')])")
            if want:
                check("a problem on another login: one task for Carl Healy on UPC scripts (settings)",
                      len(got) == 1 and got[0][0] == '78842' and got[0][1] == "Look into Packages on Diana Satalova's login" and got[0][2] == 'Carl Healy' and got[0][3], got)
            else:
                check('a problem on the login that sees the health check: no task', got == [], got)
            await c.close()
        STATE['user'] = 'Carl Healy'
        # Check timings (CH, 19 Dec 2026): a window of this PC's check timings by page and today's requests (core's
        # UPC.timing, stood in for here)
        c = await context()
        await c.add_init_script("""window.UPC = { esc: (t) => String(t),
          timing: { log: () => [{ label: 'rtb', at: 1, ms: 12000, why: 'automatic', requests: 9, waitMs: 3000, halaxyMs: 8000, slowest: { path: '/report/finance/:n', ms: 6000 } },
                                { label: 'rtb', at: 2, ms: 4000, why: 'Check now', requests: 3, waitMs: 500, halaxyMs: 3000, slowest: { path: '/report/finance/:n', ms: 2500 } },
                                { label: 'todo', at: 3, ms: 900, why: 'automatic', requests: 1, waitMs: 0, halaxyMs: 800, slowest: { path: '/task/data', ms: 800 } }],
                    day: () => ({ day: 'x', total: 42, waitMs: 9000, halaxyMs: 30000, paths: { '/report/finance/:n': 5, '/task/data': 30 } }), clear() { window.__cleared = true; } },
          ui: { dialog: () => { const r = document.createElement('div'); r.className = 'upc-dialog'; const b = document.createElement('div'); r.appendChild(b); document.body.appendChild(r); return { root: r, body: b, close() { r.remove(); } }; } } };""")
        p4 = await c.new_page()
        await p4.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await p4.wait_for_function("(window.__menu || []).some(m => m[0] === 'Health check: check timings')", timeout=30000)
        await p4.evaluate("window.__menu.find(m => m[0] === 'Health check: check timings')[1]()")
        rows = await p4.evaluate("[...document.querySelectorAll('.upc-dialog table')[0].tBodies[0].rows].map(r => [...r.cells].map(c => c.textContent))")
        today = await p4.evaluate("document.querySelector('.upc-dialog').innerText")
        check('Check timings: slowest page first, typical and slowest time, requests, slowest request', rows[0][:5] == ['Ready to Bill', '2', '4.0 s', '12 s', '3'] and rows[0][7] == '/report/finance/:n (6.0 s)' and rows[1][0] == 'To Do', rows)
        busy = await p4.evaluate("[...document.querySelectorAll('.upc-dialog table')[1].tBodies[0].rows].map(r => r.cells[0].textContent)")
        check('Check timings: requests today, busiest addresses first', '42 requests' in today and busy == ['/task/data', '/report/finance/:n'], (today[-200:], busy))
        await p4.evaluate("document.querySelector('.upc-dialog [data-a=clear]').click()")
        check('Check timings: Clear empties the log', await p4.evaluate('window.__cleared === true'))
        await c.close()
        await browser.close()

    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
