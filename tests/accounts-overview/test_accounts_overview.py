"""
Test for Accounts overview, against a mock Halaxy (invented invoices and deposits). Clock: 22-Nov-2026.

Checks: one Unpaid Invoices report from 2000; each invoice counted once at its step (not billed yet, billed not
submitted, submitted under and over 30 days, excesses owed, self-funded, to write off); paid-off invoices left out;
deposits with a balance on each known insurer profile ("received, not yet applied"); still to come in = owed less
those; Accounts opens on it, as its first tab; read again when another Accounts list changes; Wendy sees it; someone
else doesn't; Halaxy look; help.

Run:  python3 tests/accounts-overview/test_accounts_overview.py
"""
import asyncio, datetime, json, re, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')
SCRIPT = (ROOT / 'beta' / 'accounts-overview.user.js').read_text()
ACCOUNTS = (ROOT / 'beta' / 'accounts.user.js').read_text()
sys.path.insert(0, str(ROOT / 'tests'))
from sharednotes import serve as shared_notes
from fakeclock import until, idle
NOW = datetime.datetime(2026, 11, 22, 12, 0, tzinfo=datetime.timezone.utc)
FAILS = []
S = {}


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:600]))
    if not ok:
        FAILS.append(name)


COLS = ['Invoice / Deposit', 'Date', 'Due Date', 'Practitioner', 'Payer ID', 'Payer', 'Funder', 'Category', 'Fee', 'Quantity', 'Appointment Status', 'Invoice Status', 'Tax', 'Amount', 'Payments', 'Date', 'Method', 'Payments Inc. Fees', 'Balance']


def row(iid, date, payer, funder, amount, balance, first=True, payer_id=None, status='Active'):
    cell = "<a href='/a/pr/555/invoice/%d'>UPC-0%d</a>" % (iid, iid) if first else ''
    return (cell, date if first else '', '', 'Prac One', (payer_id or 'P-000%d' % iid) if first else '', payer if first else '', funder if first else '', 'Treatment', 'Fee', '1', 'Attended', status if first else '', '£0.00', amount, '', '', '', '', balance)


def report():
    rows = [row(3001, '20-Nov-2026', 'Patient Self', 'Self-Funded', '£40.00', '£40.00'),                          # self-funded
            row(3002, '01-Jan-2018', 'Patient Ancient', 'Self-Funded', '£30.00', '£30.00'),                       # self-funded over 6 years: write off
            row(3003, '01-Nov-2026', 'Patient Unbilled', 'Bupa', '£90.00', '£90.00'),                             # funded, not billed yet
            row(3004, '01-Mar-2026', 'Patient Stale', 'Bupa', '£50.00', '£50.00'),                                # funded, never billed, over 6 months: write off
            row(3005, '10-Oct-2026', 'Patient Excess', 'AXA Health', '£80.00', '£50.00', status='Issued'),        # excess owed, card payment past, unpaid
            row(3013, '12-Nov-2026', 'Patient Unscheduled', 'Bupa', '£60.00', '£30.00', status='Issued'),        # excess owed, no card payment scheduled
            row(3014, '12-Nov-2026', 'Patient Held', 'Bupa', '£60.00', '£20.00', status='Issued'),               # excess owed, held: not flagged
            row(3006, '15-Nov-2026', 'Bupa', 'Bupa', '£80.00', '£80.00', payer_id='7364'),                        # billed, not submitted
            row(3007, '10-Nov-2026', 'Bupa', 'Bupa', '£120.00', '£120.00', payer_id='7364', status='Issued'),     # submitted, under 30 days
            row(3008, '01-Sep-2026', 'AXA Health', 'AXA Health', '£200.00', '', payer_id='812', status='Issued'), # submitted, over 30 days (two fees)
            row(3008, '', '', '', '£0.00', '£200.00', first=False),
            row(3009, '01-Jan-2026', 'WPA', 'WPA', '£70.00', '£70.00', payer_id='905', status='Issued'),          # insurer's over 6 months: write off
            row(3010, '01-Oct-2026', 'Patient Paid', 'Self-Funded', '£40.00', '£0.00'),                           # nothing to pay
            row(3011, '01-Nov-2026', 'Tenant Ltd', '', '£500.00', '£500.00', payer_id='640', status='Issued'),    # a tenant's rent: not counted
            row(3012, '01-Jan-2026', 'Tenant Ltd', '', '£500.00', '£500.00', payer_id='640', status='Issued')]    # an old one: not counted either
    body = ''.join('<tr>%s</tr>' % ''.join('<td>%s</td>' % x for x in r) for r in rows)
    return ("<html><body><table class='table-report'><thead><tr><th colspan='13'>Fees &amp; Charges</th><th colspan='6'>Payments</th></tr><tr>%s</tr></thead><tbody>%s"
            "<tr><td colspan='13'>Total</td><td>£0.00</td></tr></tbody></table></body></html>") % (''.join('<th>%s</th>' % c for c in COLS), body)


DEPOSITS = {'71': [(120.0, 120.0), (80.0, 0.0)], '72': [(30.0, 30.0)]}


def page_html(user):
    return ("<!doctype html><html><head><title>Invoices | Halaxy</title></head><body style='margin:0 0 0 230px'>"
            "<div style='position:fixed;left:0;top:0;bottom:0;width:218px'><nav id='side'><ul id='mainMenu'>"
            "<li class='mainmenu-item active'><a class='mainmenu-link'><span class='mainmenu-link-label'>Finances</span></a>"
            "<ul><li class='active'><a class='mainmenu-sublink active' href='/a/pr/555/invoice/'>Invoices</a></li>"
            "<li><a class='mainmenu-sublink upc-rtb-menu' href='/a/pr/555/invoice/#upc-ready-to-bill'>Ready to bill</a></li></ul></li></ul></nav></div>"
            "<div id='headerWrapper' style='height:50px'></div><div id='pageContent'><h1>Invoices</h1></div>"
            "<script>window.HkUser = { linkPrG: 11, pracID: 11, pracName: %s };</script></body></html>") % json.dumps(user)


async def halaxy(route):
    req = route.request
    p = urllib.parse.urlparse(req.url).path
    if await shared_notes(route, S.setdefault('notes', [])):
        return
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/report/finance/0'):
        S['reports'].append(urllib.parse.parse_qs(urllib.parse.urlparse(req.url).query).get('start', [''])[0])
        return await route.fulfill(body=report(), content_type='text/html')
    m = re.search(r'/invoice/(\d+)$', p)
    if m:
        sched = {'3005': "<a href='/a/pr/555/invoicefunctions/payment/scheduled/9/edit'>Scheduled (15-Nov-2026 09:00)</a>"}.get(m.group(1), '')
        S['invpages'].append(m.group(1))
        return await route.fulfill(body='<html><body><div>UPC-0%s</div>%s</body></html>' % (m.group(1), sched), content_type='text/html')
    m = re.search(r'/organisation/(\d+)/balance/data$', p)
    if m:
        S['deps'].append(m.group(1))
        return await js({'data': [{'id': i + 1, 'type': 'Direct Deposit', 'date': '2026-11-20T00:00:00', 'clinic': '', 'practitioner': '', 'amount': a, 'paymentFee': 0, 'total': a, 'balance': b,
                                   'transactions': [], 'actions': ''} for i, (a, b) in enumerate(DEPOSITS.get(m.group(1), []))], '_metadata': {}})
    await route.fulfill(body=page_html(S['user']), content_type='text/html')


ORGS = "UPC.storage('upc-funder-orgs:').set('list', { '71': { name: 'Bupa Healthcare', insurer: 'Bupa' }, '72': { name: 'AXA Health', insurer: 'AXA' } })"
SHARED = """(async () => {
  await UPC.sharedResult('Ready to bill').push({ at: Date.now(), rows: [
    { payer: 'Patient Due', funder: 'Bupa', state: 'due', fees: 2, total: 9000, oldest: Date.parse('2026-10-20'), lastInvoiceId: 3003 },
    { payer: 'Patient Later', funder: 'AXA', state: 'wait', fees: 1, total: 4500, oldest: Date.parse('2026-11-20'), lastInvoiceId: 3020 }] });
  await UPC.sharedResult('Remittances').push({ at: Date.now(), items: {
    a: { insurer: 'Bupa', date: '2026-11-10', ref: 'R1', total: 28000, state: { code: 'move', note: '' } },
    b: { insurer: 'AXA', date: '2026-11-12', ref: 'R2', total: 9836, state: { code: 'bank', note: '' } },
    c: { insurer: 'WPA', date: '2026-10-01', ref: 'R3', total: 5000, settled: Date.now(), state: { code: 'move' } },
    d: { insurer: 'Bupa', date: '2026-11-01', ref: 'R4', total: 6000, state: { code: 'patient' }, held: { '3014': [Date.now(), 'Carl Healy'] } } } });
  await UPC.sharedResult('Bank statements').push({ v: 1, at: Date.now(), items: { '2026-10-01_2026-10-31': { at: Date.now(), who: 'Carl Healy', rows: [
    { state: 'waiting', date: '2026-10-28', insurer: 'Bupa', ref: 'B1', amount: 12000 },
    { state: 'done', date: '2026-10-20', insurer: 'AXA', ref: 'B2', amount: 5000 }] } } });
})()"""
TABLES = """[...document.querySelectorAll('[data-upc-accounts-overview] .card')].map((c) => [c.querySelector('h2').textContent,
  [...c.querySelectorAll('tbody tr')].map((tr) => [...tr.cells].map((x) => x.textContent.trim()))])"""


async def context(browser, user, now=NOW):
    S.update({'user': user})
    ctx = await browser.new_context(viewport={'width': 1400, 'height': 900}, timezone_id='Europe/London')
    await ctx.clock.install(time=now.isoformat())
    await ctx.route('https://eu.halaxy.com/**', halaxy)
    await ctx.add_init_script(CORE)
    for js in (SCRIPT, ACCOUNTS):
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + js + "\n});")
    return ctx


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        S.update({'reports': [], 'deps': [], 'invpages': []})
        ctx = await context(browser, 'Carl Healy')
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/')
        await pg.wait_for_selector('a.upc-acc-menu', timeout=20000)
        await pg.evaluate(ORGS)
        await pg.evaluate(SHARED)
        href = await pg.evaluate("document.querySelector('a.upc-acc-menu').getAttribute('href')")
        check('Accounts opens on the Overview (CH, 18 Dec 2026: the landing page)', href.endswith('#upc-accounts-overview'), href)
        await pg.click('a.upc-acc-menu')
        await until(pg, "!!document.querySelector('[data-upc-accounts-overview] .card')", timeout=30)
        await until(pg, "!!document.querySelector('[data-upc-page] > .upc-acc-tabs .nav-link.active')", timeout=30)
        tabs = await pg.evaluate("[...document.querySelectorAll('.upc-acc-tabs .nav-link')].map((a) => a.childNodes[0].textContent.trim())")
        check('Overview is the first Accounts tab', tabs == ['Overview', 'Ready to Bill'], tabs)
        cards = dict(await pg.evaluate(TABLES))
        check('one Unpaid Invoices report from 2000', S['reports'] == ['01-Jan-2000'], S['reports'])
        check('the deposits of each known insurer profile read once', sorted(S['deps']) == ['71', '72'], S['deps'])
        check('summary: owed, received not yet applied, still to come in', cards.get('Summary') == [
            ['Owed to the clinic', '8 invoices', '£ 630.00'], ['Received, not yet applied', '2 deposits', '£ 150.00'], ['Still to come in', '', '£ 480.00']], cards.get('Summary'))
        check('each invoice counted once at its step; invoices to write off and a tenant\'s rent left out', cards.get('Owed to the Clinic (8, £ 630.00)') == [
            ['Owed by insurers', '4 invoices', '£ 490.00'], ['Not billed yet', '1 invoice', '£ 90.00'], ['Billed, not submitted', '1 invoice', '£ 80.00'],
            ['Submitted, under 30 days', '1 invoice', '£ 120.00'], ['Submitted, 30 days or more', '1 invoice', '£ 200.00'],
            ['Excesses owed', '3 invoices', '£ 100.00'], ['Self-funded', '1 invoice', '£ 40.00']], list(cards))
        check('excesses and self-funded each on their own (CH, 18 Dec 2026); nothing to write off and no rent on the overview',
              list(cards)[0] == 'Summary' and list(cards)[-1] == 'Owed to the Clinic (8, £ 630.00)' and 'Write Off' not in str(list(cards)) and 'Owed by patients' not in str(cards), list(cards))
        check('over 6 months, to clear up (CH, 21 Dec 2026): beside the figures, not in them, after the summary', list(cards)[1] == 'Over 6 Months, to Clear Up (2, £ 120.00)' and cards[list(cards)[1]] == [
            ['Insurer invoices unpaid', '1 invoice', '£ 70.00'], ['Funded fees not billed', '1 invoice', '£ 50.00']], list(cards))
        att = {t: [r[0] for r in rs] for t, rs in cards.items() if t not in ('Summary', 'Owed to the Clinic (8, £ 630.00)', 'Over 6 Months, to Clear Up (2, £ 120.00)')}
        check('needs attention: one card per kind, each item once (CH, 18 Dec 2026)', att == {
            'Due to Bill (1, £ 90.00)': ['Patient Due'], 'Billed, Not Submitted (1, £ 80.00)': ['UPC-03006'], 'Overdue Insurer Payments (1, £ 200.00)': ['UPC-03008'],
            'Remittances to Finish (1, £ 280.00)': ['Bupa ref R1'], 'Bank Statements to Finish (1, £ 120.00)': ['Bupa ref B1'],
            'Excess Payment Not Scheduled (1, £ 30.00)': ['UPC-03013'], 'Excess Unpaid After Its Card Payment (1, £ 50.00)': ['UPC-03005'],
            'Unpaid Self-Funded Invoices (1, £ 40.00)': ['UPC-03001']}, att)
        check('an excess: one invoice page read each, a held one not flagged', sorted(S['invpages']) == ['3005', '3013', '3014'], S['invpages'])
        await until(pg, "!!document.querySelector('a.upc-acc-menu .upc-acc-badge')", timeout=15)
        badges = await pg.evaluate("[(document.querySelector('a.upc-ovw-menu .upc-ovw-badge') || {}).textContent, (document.querySelector('a.upc-acc-menu .upc-acc-badge') || {}).textContent, (JSON.parse(localStorage.getItem('upc-todo:accounts-overview') || 'null') || {o: {}}).o.count]")
        check('one count: Accounts and To do show the number of items needing attention', badges == ['8', '8', 8], badges)
        bar = await pg.evaluate("(() => { const b = document.querySelector('[data-upc-accounts-overview] .upc-page-bar'); return [b.querySelector('h1').textContent, b.querySelector('.upc-page-actions .btn').textContent, document.title]; })()")
        check('title bar, Check now, browser tab', bar == ['Accounts Overview', 'Check now', 'Halaxy - Accounts Overview'], bar)
        await pg.click('[data-upc-accounts-overview] [data-upc-help]')
        await until(pg, "!!document.querySelector('.upc-help dl')", timeout=10)
        helps = await pg.evaluate("[...document.querySelectorAll('.upc-help dl dt')].map((d) => d.textContent)")
        check('help: what each figure means', 'Still to come in' in helps and 'Received, not yet applied' in helps, helps)
        await pg.keyboard.press('Escape')

        # Another Accounts list changed (e.g. a write-off on Unpaid self-funded invoices): read again before shown
        n0 = len(S['reports'])
        await pg.evaluate("UPC.live.touch(['upi'])")
        await until(pg, "!document.querySelector('[data-upc-accounts-overview] [data-a=refresh]').disabled", timeout=30)
        await idle(pg, 2000)
        check('read again when another Accounts list changes', len(S['reports']) == n0 + 1, S['reports'][n0:])
        look = await pg.evaluate("(() => { const r = document.querySelector('[data-upc-accounts-overview]'); return r.classList.contains('upc-native') && !r.shadowRoot && r.querySelector('table').className.startsWith('table '); })()")
        check('Halaxy look', look)
        check('no page errors', not errors, errors)
        await ctx.close()

        S.update({'reports': [], 'deps': [], 'invpages': []})
        ctx = await context(browser, 'Wendy Pritchard')
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-accounts-overview')
        await until(pg, "!!document.querySelector('[data-upc-accounts-overview] .card')", timeout=30)
        check('Wendy sees it (CH, 18 Dec 2026)', bool(S['reports']))
        await until(pg, "!document.querySelector('[data-upc-accounts-overview] [data-a=refresh]').disabled", timeout=30)
        check('Wendy: no Over 6 Months card (CH, 21 Dec 2026: live work only)', not await pg.evaluate("!!document.querySelector('[data-upc-ovw-old]')"))
        await ctx.close()

        S.update({'reports': [], 'deps': [], 'invpages': []})
        ctx = await context(browser, 'Physio One')
        pg = await ctx.new_page()
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-accounts-overview')
        await idle(pg, 3000)
        check('someone else: no menu item, no page, nothing read', not await pg.evaluate("!!document.querySelector('a.upc-ovw-menu, [data-upc-accounts-overview]')") and not S['reports'] and not S['deps'])
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
