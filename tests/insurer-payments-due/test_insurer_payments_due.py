"""
Test for Funder chaser against a mock Halaxy Unpaid Invoices report (same layout as Ready to bill's test;
columns confirmed live 10 Nov 2026). Invented invoices only.

Checks: insurer invoices marked Issued and unpaid 30+ days are listed, oldest first, part-paid with what's left;
newer ones, patients' own invoices and self-funded are left out; Active ones after 30 days are greyed and not
counted; the menu count; CH only; a changed report is an error passed to the health check. Insurer invoices over 6
months old (CH, 21 Dec 2026) are in Unpaid After 6 Months, newest first, not counted, with Write off (asks first,
queued, sets the status to Write-off).

Run:  python3 tests/insurer-payments-due/test_insurer_payments_due.py
"""
import asyncio, datetime, html, json, re, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')   # tests: no 45-a-minute wait (the 300 ms gap stays)
FC = (ROOT / 'beta' / 'insurer-payments-due.user.js').read_text()
MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
hx = lambda d: '%02d-%s-%d' % (d.day, MON[d.month - 1], d.year)
gbp = lambda c: '£%.2f' % (c / 100)
COLS = ['Invoice / Deposit', 'Date', 'Due Date', 'Practitioner', 'Payer ID', 'Payer', 'Funder', 'Category', 'Fee', 'Quantity',
        'Appointment Status', 'Invoice Status', 'Tax', 'Amount', 'Payments', '', 'Date', 'Method', 'Payments Inc. Fees', 'Balance', '']
TODAY = datetime.date(2026, 11, 11)
d = lambda n: TODAY + datetime.timedelta(days=n)
FAILS = []
S = {}


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)))
    if not ok:
        FAILS.append(name)


def invoices():
    # (id, payer, funder, invoice day, status, line amounts, balance)
    return [
        (801, 'Bupa', 'Bupa', -45, 'Issued', [4000, 4000], 8000),          # overdue
        (802, 'AXA Health', 'AXA Health', -31, 'Issued', [5000, 4000], 4000),   # overdue, part-paid
        (803, 'Bupa', 'Bupa', -10, 'Issued', [4000], 4000),                 # not yet 30 days
        (804, 'AXA Health', 'AXA Health', -40, 'Active', [4000], 4000),     # never marked Issued: greyed
        (805, 'Patient X', 'Bupa', -60, 'Active', [4000], 4000),            # the patient's own invoice: left out
        (806, 'Patient Y', 'Self-Funded', -90, 'Issued', [5000], 5000),     # self-funded: left out
        (807, 'WPA', 'WPA', -30, 'Issued', [3500], 3500),                   # exactly 30 days: overdue
        (808, 'Bupa', 'Bupa', -200, 'Issued', [4000], 4000),                # over 6 months: Unpaid After 6 Months
        (809, 'AXA Health', 'AXA Health', -400, 'Active', [4500], 4500),    # over 6 months, never Issued: also there
        (810, 'Aviva', 'Aviva', -3000, 'Issued', [6000], 6000),             # 2018: also there
        (811, 'Patient Z', 'Bupa', -500, 'Active', [4000], 4000),           # the patient's own invoice: left out
    ]


def report_html():
    cols = [c for c in COLS if c != S.get('drop')]
    head = "<thead><tr>%s</tr></thead>" % ''.join('<th>%s</th>' % c for c in cols)
    body = ''
    for iid, payer, funder, day, status, amounts, bal in invoices():
        for k, a in enumerate(amounts):
            # As live (12 Nov 2026): an invoice's later fee rows leave the invoice-level cells blank, and its balance
            # is on its last row.
            first, lastrow = k == 0, k == len(amounts) - 1
            v = {'Invoice / Deposit': "<a href='/a/pr/555/invoice/%d'>UPC-0%d</a>" % (iid, iid) if first else '', 'Date': hx(d(day)) if first else '',
                 'Payer ID': str(iid) if first else '', 'Payer': payer if first else '', 'Funder': funder if first else '', 'Fee': 'Follow-Up', 'Appointment Status': 'Attended',
                 'Invoice Status': status if first else '', 'Amount': gbp(a), 'Balance': gbp(bal) if lastrow else ''}
            body += '<tr>' + ''.join('<td>%s</td>' % (v.get(c, '') if c else '') for c in cols) + '</tr>'
    body += "<tr><td colspan='13'>Total</td><td>£999.00</td></tr>"
    return "<html><body><table class='table-report'>%s<tbody>%s</tbody></table></body></html>" % (head, body)


def page_html(user):
    return ("<!doctype html><html><head><title>Invoices | Halaxy</title></head><body style='margin:0 0 0 230px'>"
            "<div style='position:fixed;left:0;top:0;bottom:0;width:218px'><nav id='side'><ul id='mainMenu'>"
            "<li class='mainmenu-item active'><a class='mainmenu-link'><span class='mainmenu-link-label'>Finances</span></a>"
            "<ul><li><a class='mainmenu-sublink' href='/a/pr/555/expense/'>Expenses</a></li><li class='active'><a class='mainmenu-sublink active' href='/a/pr/555/invoice/'>Invoices</a></li></ul></li></ul></nav></div>"
            "<div id='headerWrapper' style='height:50px'></div><h1>Invoices</h1>"
            "<script>setTimeout(function () { window.HkUser = { linkPrG: 11, pracID: 11, pracName: %s }; }, S.get('lateUser', 0));</script></body></html>").replace("S.get('lateUser', 0)", str(S.get('lateUser', 0))) % json.dumps(user)


def settings(iid):
    st = S.setdefault('status', {}).get(iid, '')
    opts = ''.join("<option value='%s'%s>%s</option>" % (v, ' selected' if v == st else '', n) for v, n in [('', 'Active'), ('issued', 'Issued'), ('deleted', 'Deleted'), ('write-off', 'Write-off')])
    return ("<form id='frmInvoiceType'><input name='form[prefix]' value='UPC-'><input name='form[number]' value='%d'><select name='form[status]'>%s</select>"
            "<input name='form[displayDate]' value='03-Mar-2019'><input type='hidden' name='form[_token]' value='T'></form>") % (iid, opts)


async def halaxy(route):
    req = route.request
    p = urllib.parse.urlparse(req.url).path
    S['log'].append((req.method, p))
    m = re.search(r'/invoice/options/(\d+)$', p)
    if m:
        iid = int(m.group(1))
        if req.method == 'GET':
            return await route.fulfill(body=json.dumps({'status': 'FORM', 'title': 'Invoice Settings', 'message': settings(iid)}), content_type='application/json')
        f = dict(urllib.parse.parse_qsl(req.post_data or '', keep_blank_values=True))
        S.setdefault('posts', []).append((iid, f))
        S.setdefault('status', {})[iid] = f.get('form[status]', '')
        return await route.fulfill(body=json.dumps({'status': 'REFRESH'}), content_type='application/json')
    if p.endswith('/report/finance/0'):
        S['reportStart'] = urllib.parse.parse_qs(urllib.parse.urlparse(req.url).query).get('start')
        return await route.fulfill(body=report_html(), content_type='text/html')
    # Admin Notes on UPC scripts (settings) (captures 14 and 15 Nov 2026): the shared list and the claims
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    notes = S.setdefault('notes', [])
    if p.endswith('/communication-log/organisation/78842/list-data'):
        return await js({'data': [{'id': n['id'], 'date': '2026-11-11 12:00:00', 'privacy': 'All', 'creator': 'Carl Healy', 'isImportant': False,
                                   'content': '\n<p class="font-weight-bold">Log Notes</p>\n' + n['html'] + '\n<div class="form-row mt-4">\n    </div>\n'} for n in reversed(notes)]})
    m = re.search(r'/communication-log/organisation/78842/(new|(\d+)/edit)$', p)
    if m:
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form id='adminNoteForm'><input type='hidden' name='form[_token]' value='tn'><textarea name='form[logContent]'></textarea></form>"})
        g = dict(urllib.parse.parse_qsl(req.post_data or '', keep_blank_values=True))
        if m.group(2):
            next(n for n in notes if str(n['id']) == m.group(2))['html'] = g['form[logContent]']
        else:
            notes.append({'id': 91000 + len(notes), 'html': g['form[logContent]']})
        return await js({'status': 'CLOSE'})
    if p.startswith('/a/pr/555/'):
        return await route.fulfill(body=page_html(S['user']), content_type='text/html')
    await route.fulfill(status=404, body='not mocked')


async def context(browser, later=0):
    ctx = await browser.new_context(viewport={'width': 1400, 'height': 900}, timezone_id='Europe/London')
    # later: minutes after the first PC's start, so this PC's clock is past what the first one recorded
    await ctx.clock.install(time=(datetime.datetime(2026, 11, 11, 12, 0, tzinfo=datetime.timezone.utc) + datetime.timedelta(minutes=later)).isoformat())
    await ctx.route('https://eu.halaxy.com/**', halaxy)
    await ctx.add_init_script(CORE)
    await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + FC + "\n});")
    await ctx.add_init_script("document.addEventListener('upc-loader-error', (e) => { (window.__healthErrors = window.__healthErrors || []).push(JSON.parse(e.detail)); });")
    return ctx


ROWS = """[...document.querySelectorAll('[data-upc-funder-chaser] tbody tr')].map((tr) => ({ off: tr.closest('.card') !== document.querySelector('[data-upc-funder-chaser] .card'),
  card: tr.closest('.card').querySelector('h2').textContent, cells: [...tr.cells].filter((c) => !c.classList.contains('upc-pick')).map((c) => c.textContent.trim()), link: tr.querySelector('a').getAttribute('href') }))"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        S.update({'log': [], 'user': 'Carl Healy'})
        ctx = await context(browser)
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-funder-chaser')
        await pg.wait_for_function("document.querySelector('[data-upc-funder-chaser] table')", timeout=60000)
        await pg.wait_for_function("!document.querySelector('[data-upc-funder-chaser] [data-a=refresh]').disabled", timeout=60000)
        rows = await pg.evaluate(ROWS)
        due = [r['cells'][1] for r in rows if not r['off']]
        check('Issued and unpaid 30 days or more, oldest first', due == ['UPC-0801', 'UPC-0802', 'UPC-0807'], rows)
        r802 = next((r for r in rows if r['cells'][1] == 'UPC-0802'), {'cells': []})
        check('part-paid: amount and what\'s still to pay', r802['cells'][2:] == ['11-Oct-2026', '31', '2', '£ 90.00', '£ 40.00'], r802)
        check('linked to the invoice', rows[0]['link'] == '/a/pr/555/invoice/801', rows[0])
        off = [r['cells'][1] for r in rows if r['card'].startswith('Not Marked Issued')]
        check('Active after 30 days: listed separately', off == ['UPC-0804'], rows)
        old = [r for r in rows if r['card'].startswith('Unpaid After 6 Months')]
        check('over 6 months, Issued or Active: Unpaid After 6 Months, newest first, with Write off',
              [r['cells'][1] for r in old] == ['UPC-0808', 'UPC-0809', 'UPC-0810'] and old[0]['card'] == 'Unpaid After 6 Months (3, £ 145.00)'
              and old[1]['cells'][3] == 'Active' and old[0]['cells'][5] == 'Write off', old)
        check('over 6 months: not in the 30-day cards; the patient\'s own invoice left out', not any(r['cells'][1] in ('UPC-0808', 'UPC-0809', 'UPC-0810', 'UPC-0811') for r in rows if not r['card'].startswith('Unpaid After 6')) and 'UPC-0811' not in str(rows), rows)
        check('left out: under 30 days, the patient\'s own invoice, self-funded', not any(x in due + off for x in ['UPC-0803', 'UPC-0805', 'UPC-0806']), rows)
        head = await pg.evaluate("document.querySelector('[data-upc-funder-chaser] .card-header h2').textContent")
        check('heading with count and total still to pay', head == 'Unpaid After 30 Days (3, £ 155.00)', head)
        check('one report request, from 2000', len([x for x in S['log'] if x[1].endswith('/report/finance/0')]) == 1 and S.get('reportStart') == ['01-Jan-2000'], (S['log'], S.get('reportStart')))
        badge = await pg.evaluate("(document.querySelector('a.upc-fc-menu .upc-fc-badge') || {}).textContent")
        check('menu item under Finances with the count (Issued, under 6 months)', badge == '3', badge)
        native = await pg.evaluate("document.querySelector('[data-upc-funder-chaser]').classList.contains('upc-native') && !!document.querySelector('[data-upc-funder-chaser] table.table.table-bordered')")
        check('native look', native)
        # Logged out for inactivity (CH, 23 Dec 2026): Halaxy blurs its page behind the Login box; ours follows, can't be
        # clicked, and our pop-ups are hidden, while Halaxy's own pop-up (the Login box) stays sharp
        blur = await pg.evaluate("""(async () => {
          let w = document.querySelector('body > .layout-wrapper');
          if (!w) { w = document.createElement('div'); w.className = 'layout-wrapper'; document.body.prepend(w); }
          const login = document.createElement('div'); login.className = 'bootbox modal fade show'; document.body.appendChild(login);
          const d = UPC.ui.dialog({ title: 'Test', key: 'upc-test-blur' });
          const shell = document.querySelector('[data-upc-funder-chaser]'); let top = shell; while (top.parentElement !== document.body) top = top.parentElement;
          const look = () => [getComputedStyle(top).filter, getComputedStyle(top).pointerEvents, getComputedStyle(d.root).visibility, getComputedStyle(login).filter];
          const before = look();
          w.style.filter = 'blur(0.5em)';
          await new Promise((ok) => setTimeout(ok, 50));
          const during = look();
          w.style.filter = '';
          await new Promise((ok) => setTimeout(ok, 50));
          const after = look();
          d.close(); login.remove();
          return [before, during, after];
        })()""")
        check('Halaxy blurs its page: ours blurs too and can\'t be clicked, our pop-ups hide, the Login box stays sharp; all back after', blur[0] == ['none', 'auto', 'visible', 'none'] and blur[1][0].startswith('blur') and blur[1][1] == 'none' and blur[1][2] == 'hidden' and blur[1][3] == 'none' and blur[2] == blur[0], blur)
        # Timings (CH, 19 Dec 2026): the page's check is timed on this PC, with its requests
        tl = await pg.evaluate("UPC.timing.log().filter((r) => r.label === 'ipd')")
        check('the check is timed: its requests and its slowest request', len(tl) == 1 and tl[0]['requests'] >= 1 and tl[0]['slowest'] and tl[0]['slowest']['path'].startswith('/') and tl[0]['why'] == 'automatic', tl)
        # One shared report (CH, 19 Dec 2026): another page asking from a later date gets the same report, not a new one,
        # filtered to its dates; once something changes what is owed (here: payments recorded), it is read again
        n = len(S['log'])
        got = await pg.evaluate("UPC.reports.unpaidLines('01-Jan-2026').then((ls) => ls.length)")
        check('a later date reuses the report just read (no new request)', got > 0 and not [x for x in S['log'][n:] if x[1].endswith('/report/finance/0')], (got, S['log'][n:]))
        await pg.evaluate("UPC.live.touch([UPC.live.codes.insurerDue])")
        await pg.evaluate("UPC.reports.unpaidLines('01-Jan-2026')")
        check('after a change to what is owed, the report is read again', len([x for x in S['log'][n:] if x[1].endswith('/report/finance/0')]) >= 1, S['log'][n:])
        await pg.wait_for_function("!document.querySelector('[data-upc-funder-chaser] [data-a=refresh]').disabled", timeout=30000)
        # Write off (CH, 21 Dec 2026): asks first, then queued, one at a time
        await pg.click("[data-a=off][data-id='808']")
        await pg.wait_for_selector('[data-upc-fc-confirm]')
        conf = await pg.evaluate("document.querySelector('[data-upc-fc-confirm]').innerText")
        check('Write off asks first: invoice, insurer, date, amount', 'Write off UPC-0808 (Bupa, ' in conf and '£ 40.00)?' in conf and not S.get('posts'), conf)
        await pg.click('[data-upc-fc-confirm] [data-c=yes]')
        await pg.check("[data-upc-list=old] tr[data-upc-id='809'] input[data-upc-tick]")
        await pg.check("[data-upc-list=old] tr[data-upc-id='810'] input[data-upc-tick]")
        await pg.click('[data-upc-funder-chaser] [data-a=bulk]')
        await pg.wait_for_selector('[data-upc-fc-confirm]')
        conf = await pg.evaluate("document.querySelector('[data-upc-fc-confirm]').innerText")
        check('ticked rows: asked once, with the total', 'Write off 2 insurer invoices, £ 105.00 in all?' in conf, conf)
        await pg.click('[data-upc-fc-confirm] [data-c=yes]')
        await pg.wait_for_function("document.querySelectorAll('[data-upc-list=old] .upc-pill.upc-pill-ok').length === 3", timeout=30000)
        check('written off one at a time, status Write-off', [x[0] for x in S.get('posts', [])] == [808, 809, 810] and all(x[1].get('form[status]') == 'write-off' for x in S['posts']), S.get('posts'))
        head6 = await pg.evaluate("[...document.querySelectorAll('[data-upc-funder-chaser] .card h2')].map((h) => h.textContent).find((t) => t.startsWith('Unpaid After 6'))")
        check('the heading total leaves out what was written off', head6 == 'Unpaid After 6 Months (3, £ 0.00)', head6)
        check('no page errors', not errors, errors)
        for _ in range(40):
            if any('UPC shared list: Insurer payments due' in n['html'] for n in S.get('notes', [])):
                break
            await pg.wait_for_timeout(250)
        listed = [html.unescape(re.sub(r'<[^>]+>', '\n', n['html'])) for n in S.get('notes', []) if 'UPC shared list: Insurer payments due' in n['html']]
        check('the list shared with every PC (a note on UPC scripts (settings)), without the 6-month invoices', listed and 'UPC-0801' in listed[-1] and '"data' not in listed[-1][:40] and 'UPC-0808' not in listed[-1], listed)
        await ctx.close()

        # Another PC (its own storage): the list from the note, without reading the report again
        S['log'] = []
        ctx = await context(browser, later=5)
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-funder-chaser')
        await pg.wait_for_function("document.querySelectorAll('[data-upc-funder-chaser] tbody tr').length >= 3", timeout=30000)
        await pg.wait_for_timeout(1500)
        due2 = [r['cells'][1] for r in await pg.evaluate(ROWS) if not r['off']]
        check('another PC: the same list straight away, from the shared note', due2 == ['UPC-0801', 'UPC-0802', 'UPC-0807'], (due2, S['log']))
        # Unpaid After 6 Months isn't in the shared note (too big for it): this PC works it out itself
        await pg.wait_for_function("[...document.querySelectorAll('[data-upc-funder-chaser] .card h2')].some((h) => h.textContent.startsWith('Unpaid After 6 Months'))", timeout=30000)
        check('another PC: Unpaid After 6 Months worked out here', len([x for x in S['log'] if x[1].endswith('/report/finance/0')]) == 1, S['log'])
        await ctx.close()
        S['notes'] = []

        # Halaxy fills in who's signed in late (live, 11 Nov 2026): the menu item still appears
        S.update({'log': [], 'user': 'Carl Healy', 'lateUser': 3000})
        ctx = await context(browser)
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/')
        await pg.wait_for_timeout(6000)
        check('signed-in name filled in late: the menu item still appears', await pg.evaluate("!!document.querySelector('a.upc-fc-menu')"))
        await ctx.close()
        S['lateUser'] = 0

        # Not CH: nothing
        S.update({'log': [], 'user': 'Someone Else'})
        ctx = await context(browser)
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-funder-chaser')
        await pg.wait_for_timeout(5000)
        nothing = await pg.evaluate("!document.querySelector('[data-upc-funder-chaser]') && !document.querySelector('a.upc-fc-menu')")
        check('others see nothing and nothing is asked of Halaxy', nothing and not [x for x in S['log'] if x[1].endswith('/report/finance/0')], S['log'])
        await ctx.close()

        # Report changed: error shown and passed to the health check
        S.update({'log': [], 'user': 'Carl Healy', 'drop': 'Invoice Status'})
        ctx = await context(browser)
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-funder-chaser')
        await pg.wait_for_function("document.querySelector('[data-upc-funder-chaser] .upc-err')", timeout=60000)
        err = await pg.evaluate("document.querySelector('[data-upc-funder-chaser] .upc-err').textContent")
        health = await pg.evaluate("window.__healthErrors || []")
        check('changed report: says so, and tells the health check', 'Invoice Status not found' in err and any(h.get('file') == 'insurer-payments-due.user.js' for h in health), (err, health))
        await ctx.close()
        await browser.close()
    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
