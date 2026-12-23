"""
Test for Bill funder, against a mock Halaxy with one invented patient whose invoices cover every rule.

Checks: which fees are suggested and ticked (past attended fees in the last 6 months, same claim,
unbilled, not Issued in the cogwheel; DNA and £0 fees listed but not ticked, with the appointment comment; future,
old, other-claim and billed fees left out); nothing changes before confirming; fees are merged first
onto an invoice that holds only chosen fees, then the funder is invoiced once as a NEW organisation
invoice (never the existing one Halaxy pre-selects); the merged invoice is marked Issued through the
cogwheel settings form with every other field unchanged; the result is checked and reported.

Run:  python3 tests/invoice-funder/test_invoice_funder.py
Needs: Python 3 with Playwright (Chromium).
"""
import datetime
import asyncio, datetime, json, re, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fakeclock import until   # waits move the fake clock on instead of waiting in real time
ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')   # tests: no 45-a-minute wait (the 300 ms gap stays)
BILL = (ROOT / 'beta' / 'invoice-funder.user.js').read_text()
PG, PATIENT, CLAIM, OTHER_CLAIM = '555', 500, 77, 88
TODAY = datetime.date.today()
d = lambda days: TODAY - datetime.timedelta(days=days)
hx = lambda day: day.strftime('%d-%b-%Y')


def fresh(extra_line_on_latest=False, refuse_status=False, broken_merge=False, shift=1):
    S = {'invoices': {}, 'calls': [], 'calls_read': [], 'dates': {}, 'shift': shift, 'next_org': 9001, 'refuse_status': refuse_status, 'broken_merge': broken_merge}
    def inv(iid, days, status='', note='', claim=CLAIM, billed=False, amount=4000, ref=None, lines=None, inv_status='', paid=False):
        day = d(days)
        S['invoices'][iid] = {'id': iid, 'claim': claim, 'billed': billed, 'ref': ref, 'status': inv_status, 'paid': paid,
                              'lines': lines or [{'lineId': iid + 1000, 'appt': iid + 2000, 'day': day, 'amount': amount, 'status': status, 'note': note}]}
    inv(1001, 60, ref=(1, 5))
    inv(1002, 45, status='did-not-attend', note='Late cancellation. | Bill Bupa? Check policy first.')
    inv(1003, 30, ref=(2, 5))
    inv(1004, -20)                         # future booking
    inv(1005, 240)                         # older than 6 months
    inv(1006, 25, claim=OTHER_CLAIM)       # another claim
    inv(1007, 20, billed=True)             # already billed to the funder
    inv(1008, 15, amount=0)                # £0 fee
    inv(1009, 10, ref=(6, 5))              # beyond the authorisation
    inv(1010, 35, inv_status='issued')     # Issued in the cogwheel, not yet billed
    inv(1011, 40, paid=True)               # paid in full: not in the Unpaid Invoices report, never opened
    if extra_line_on_latest:               # latest invoice also holds an unticked DNA fee
        S['invoices'][1009]['lines'].append({'lineId': 2099, 'appt': 3099, 'day': d(9), 'amount': 4000, 'status': 'did-not-attend', 'note': 'No show'})
    S['orgs'] = {7777: {'number': 'UPC-7777', 'lines': [], 'patient': 'Another Patient'}}
    return S

S = fresh()
gbp = lambda c: '£ %.2f' % (c / 100)


def invoice_html(iid):
    inv = S['invoices'][iid]
    lines = ''.join("<tr><td data-property='date'><a href='/a/pr/555/appointment/%d'>%s 09:00</a></td><td data-property='itemNumber'>Bup-FU</td>"
                    "<td data-property='tax'>£ 0.00</td><td data-property='amount' class='money number'>%s</td>"
                    "<td><a class='btn icon ajax' href='/a/pr/555/invoice/line/%d/edit'>e</a></td></tr>" % (l['appt'], hx(l['day']), gbp(l['amount']), l['lineId']) for l in inv['lines'])
    total = sum(l['amount'] for l in inv['lines'])
    pay = ''
    if inv['billed']:
        org = inv.get('org', 7777)
        pay += "<tr><td></td><td>Invoice UPC-%d</td><td>Issued</td><td><a href='/a/pr/555/invoice/%d'>%s</a></td></tr>" % (org, org, gbp(total))
    else:
        pay += "<tr><td></td><td>Funder Payment</td><td></td><td>%s</td><td><a class='ajax btn' data-modal-href='/a/pr/555/invoicefunctions/%d/claim/%d/' id='invoiceFunderBtn'>Invoice Funder</a></td></tr>" % (gbp(total), iid, inv['claim'])
    pay += "<tr><td></td><td></td><td>Outstanding</td><td>%s</td></tr>" % gbp(total)
    ref = "<span data-referral='1'>%s (%d%s of %d appts)</span>" % (hx(inv['lines'][0]['day']), inv['ref'][0], 'th' if inv['ref'][0] > 3 else ['st', 'nd', 'rd'][inv['ref'][0] - 1], inv['ref'][1]) if inv['ref'] else ''
    return ("<html><head><title>Invoice UPC-%d | Halaxy</title></head><body><div id='mainMenu'></div><div id='pageContent'>"
            "<div id='card-invoice-view-patient'><a class='ajax' id='invoicePatientEditLink' href='/a/magic/add/patient/9%d/invoice'>Edit</a><a href='/a/pr/555/patient/%d'>Patient Test</a></div>"
            "<div id='card-invoice-parts-claim-view'><a href='/a/pr/555/organisation/7364'>Bupa Healthcare</a>"
            "<a id='editClaimButton' href='/a/pr/555/patient/claim/18874/%d/%d/edit?invoice=%d'>e</a>%s</div>"
            "<table id='invoiceLines'><tbody>%s<tr class='totals'><td>Total</td><td>£ 0.00</td><td>%s</td></tr></tbody></table>"
            "<table id='invoicePayments'><tbody>%s</tbody></table></div></body></html>") % (iid, PATIENT, PATIENT, PATIENT, inv['claim'], iid, ref, lines, gbp(total), pay)


def merge_popup(target):
    rows = []
    for iid, inv in S['invoices'].items():
        if iid == target:
            continue
        for l in inv['lines']:
            rows.append({'invoiceLineId': l['lineId'], 'invoiceId': iid, 'invoiceDisplayId': 'UPC-%d' % iid,
                         'invoiceLineDate': l['day'].isoformat() + 'T09:00:00+00:00', 'clinicName': 'Clinic', 'practitionerName': 'Prac One',
                         'invoiceLineName': 'Bup-FU - Bupa: Follow-Up (£40)', 'tax': '0.00', 'total': str(l['amount'] / 100),
                         'balance': str(l['amount'] / 100), 'fromPastUnpaidInvoice': False, 'patientName': 'Patient Test'})
    lit = json.dumps(rows).replace('\\', '\\\\').replace('"', '\\"').replace("'", "\\'")
    return ("<form name='form' method='post' id='groupInvoiceLinesForm'><input type='radio' name='form[type]' value='1' checked>"
            "<input type='hidden' name='form[hasUnpaidInvoices]' value='1'></form><script>var allInvoiceGroupEditGridData = JSON.parse('%s').map(l => l);</script>" % lit)


SETTINGS_FIXED = [('form[prefix]', 'UPC-'), ('form[number]', None), ('form[suffix]', ''), ('form[issuerType]', '2'), ('form[displayDate]', '05-Nov-2026'),
                  ('form[dueDate]', ''), ('form[template]', '75272'), ('form[type]', ''), ('form[payer]', '33'), ('form[relatedLinkPaG]', ''),
                  ('form[showOrganisationPatientDetails]', '1'), ('form[_token]', 'TOKEN-%d')]


def settings_popup(iid):
    st = S['invoices'][iid]['status'] if iid in S['invoices'] else ''
    dates = S['dates'].get(iid, ('05-Nov-2026', ''))
    opts = ''.join("<option value='%s'%s>%s</option>" % (v, ' selected' if v == st else '', n) for v, n in [('', 'Active'), ('issued', 'Issued'), ('deleted', 'Deleted'), ('write-off', 'Write-off')])
    return ("<form name='form' method='post' id='frmInvoiceType'><input type='text' name='form[prefix]' value='UPC-'><input type='number' name='form[number]' value='%d'>"
            "<input type='text' name='form[suffix]'><select name='form[issuerType]'><option value='1'>A</option><option value='2' selected>B</option></select>"
            "<select name='form[status]' required>%s</select><input type='text' name='form[displayDate]' value='%s'><input type='text' name='form[dueDate]' value='%s'>"
            "<select name='form[template]'><option value='23876'>A</option><option value='75272' selected>C</option></select>"
            "<select name='form[type]'><option value='' selected>Invoice</option><option value='quote'>Quote</option></select>"
            "<select name='form[payer]'><option value='33' selected>Patient</option><option value='34'>Organisation</option></select>"
            "<select name='form[relatedLinkPaG]'><option value=''></option><option value='4031012'>X</option></select>"
            "<input type='radio' name='form[showOrganisationPatientDetails]' value='1' checked><input type='radio' name='form[showOrganisationPatientDetails]' value='2'>"
            "<input type='hidden' name='form[_token]' value='TOKEN-%d'>"
            "<a class='ajax merge-invoices' href='/a/pr/555/invoice/%d/group' id='mergeInvoices'>Merge</a>"
            "<button id='invoiceOptionsSubmitBtn' type='submit'>Save</button></form>") % (iid, opts, dates[0], dates[1], iid, iid)


def bill_popup(iid):
    return ("<form name='form' method='post' id='organisationBillForm'><input type='radio' name='form[switchPayer]' value='yes'>"
            "<input type='radio' name='form[switchPayer]' value='no' checked><table id='invoices'><tbody>"
            "<tr><td><input type='radio' name='form[orgInvoice]' value='0'></td><td>Create new invoice</td></tr>"
            "<tr><td><input type='radio' name='form[orgInvoice]' value='7777' checked></td><td>UPC-7777</td><td>Another Patient</td></tr></tbody></table></form>")


REPORT_COLS = ['Invoice / Deposit', 'Date', 'Due Date', 'Practitioner', 'Payer ID', 'Payer', 'Funder', 'Category', 'Fee', 'Quantity',
               'Appointment Status', 'Invoice Status', 'Tax', 'Amount', 'Payments', '', 'Date', 'Method', 'Payments Inc. Fees', 'Balance', '']


def report_html():
    # The Unpaid Invoices report: every invoice not paid in full (billed ones too: the insurer hasn't paid yet).
    body = ''
    for iid, inv in S['invoices'].items():
        if inv.get('paid'):
            continue
        total = sum(l['amount'] for l in inv['lines'])
        v = {'Invoice / Deposit': "<a href='/a/pr/555/invoice/%d'>UPC-%d</a>" % (iid, iid), 'Date': hx(inv['lines'][0]['day']), 'Payer ID': 'P-%d' % PATIENT,
             'Payer': 'Patient Test', 'Funder': 'Bupa', 'Fee': 'Follow-Up', 'Invoice Status': 'Issued' if inv['status'] == 'issued' else 'Active',
             'Amount': '£%.2f' % (total / 100), 'Balance': '£%.2f' % (total / 100)}
        body += '<tr>' + ''.join('<td>%s</td>' % (v.get(c, '') if c else '') for c in REPORT_COLS) + '</tr>'
    head = '<thead><tr>%s</tr></thead>' % ''.join('<th>%s</th>' % c for c in REPORT_COLS)
    return "<html><body><table class='table-report'>%s<tbody>%s<tr><td colspan='13'>Total</td></tr></tbody></table></body></html>" % (head, body)


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    p = u.path
    form = urllib.parse.parse_qs(req.post_data or '', keep_blank_values=True) if req.method == 'POST' else {}
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    S.setdefault('opened', [])
    if p.endswith('/report/finance/0'):
        S['reports'] = S.get('reports', 0) + 1
        return await route.fulfill(body=report_html(), content_type='text/html')
    if p.endswith('/invoice/list-data') and req.method == 'POST':
        ids = sorted(i for i, inv in S['invoices'].items() if inv['billed']) if 'Pending' in (req.post_data or '') else []
        return await js({'rowData': [{'id': i, 'status': 'Pending'} for i in ids], 'lastRow': len(ids)})
    if p.endswith('/lookup/practitioner'):
        return await js([{'id': 11, 'name': 'Prac One'}])
    if p.endswith('/calendar/json'):
        ev = [{'id': l['appt'], 'type': 'appointment', 'appointmentStatus': l['status'], 'note': None} for inv in S['invoices'].values() for l in inv['lines']]   # as live: empty
        return await js({'status': 'OK', 'payload': {'events': ev}})
    m = re.search(r'/invoice/line/(\d+)/edit$', p)
    if m:
        lid = int(m.group(1))
        line = next(l for inv in list(S['invoices'].values()) + list(S['orgs'].values()) for l in inv['lines'] if l['lineId'] == lid)
        if req.method == 'GET':
            form = ("<form id='invoiceLineForm' method='post'><input name='form[date]' value='%s'><input name='form[amount]' value='%.2f'>"
                    "<input name='form[rebate]' value='%.2f'><input name='form[tax]' value='0.00'><input name='form[notes]' value='keep me'>"
                    "<input type='hidden' name='form[_token]' value='LT-%d'></form>") % (hx(line['day']), line['amount'] / 100, line.get('rebate', line['amount']) / 100, lid)   # as live: claim fees carry their rebate
            return await js({'status': 'FORM', 'title': 'Edit fee', 'message': form})
        S['calls'].append(('linedate' if lid >= 50000 else 'zero', lid, {k: v[0] for k, v in form.items()}))
        line['day'] = datetime.datetime.strptime(form['form[date]'][0], '%d-%b-%Y').date() if isinstance(line['day'], datetime.date) and not isinstance(line['day'], datetime.datetime) else datetime.datetime.strptime(form['form[date]'][0], '%d-%b-%Y')
        line['amount'] = int(round(float(form['form[amount]'][0]) * 100))
        line['rebate'] = int(round(float(form['form[rebate]'][0]) * 100))
        if line['rebate'] > line['amount']:
            return await js({'status': 'FORM', 'message': '<div class="text-danger form_errors">Rebate cannot exceed the amount</div>'})
        return await js({'status': 'REFRESH'})
    m = re.search(r'/appointment/(\d+)$', p)
    if m:
        appt = int(m.group(1))
        S['calls_read'].append(('appointment', appt))
        line = next((l for inv in S['invoices'].values() for l in inv['lines'] if l['appt'] == appt), None)
        if req.headers.get('x-requested-with') != 'XMLHttpRequest':   # as live: the plain page has no details
            return await route.fulfill(body='<html><body><div id="page"></div></body></html>', content_type='text/html')
        notes = ''.join('%s<br>' % part for part in (line['note'].split(' | ') if line and line['note'] else []))
        body = ('<div class="appointment-details-popup"><div class="row pb-1"><div class="col-12 p-1"><div class="subTitle p-2">Details</div><div class="px-2">Booked</div></div></div>'
                '<div class="row pb-1"><div class="col-12 p-1"><div class="subTitle p-2 border-top">Notes</div><div class="px-2">%s</div></div></div></div>') % notes
        return await route.fulfill(body=body, content_type='text/html')
    m = re.search(r'/invoice/(\d+)/group$', p)
    if m:
        target = int(m.group(1))
        if req.method == 'GET':
            return await js({'status': 'VIEW', 'title': 'Merge invoice fees', 'message': '<form></form>' if S['broken_merge'] else merge_popup(target)})
        S['calls'].append(('merge', target, sorted(int(x) for x in form.get('form[il][]', []))))
        moving = set(int(x) for x in form.get('form[il][]', []))
        for iid, inv in list(S['invoices'].items()):
            if iid == target:
                continue
            keep = [l for l in inv['lines'] if l['lineId'] not in moving]
            S['invoices'][target]['lines'] += [l for l in inv['lines'] if l['lineId'] in moving]
            if not keep:
                del S['invoices'][iid]
            else:
                inv['lines'] = keep
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoice/options/(\d+)$', p)
    if m:
        iid = int(m.group(1))
        if req.method == 'GET':
            return await js({'status': 'FORM', 'title': 'Invoice Settings', 'message': settings_popup(iid)})
        fields = {k: v[0] for k, v in form.items()}
        old_status = S['invoices'][iid]['status'] if iid in S['invoices'] else ''
        if fields.get('form[status]', '') != old_status:
            S['calls'].append(('status', iid, fields.get('form[status]', ''), fields))
            if not S['refuse_status']:
                S['invoices'][iid]['status'] = fields.get('form[status]', '')
        else:
            S['calls'].append(('dates', iid, (fields.get('form[displayDate]'), fields.get('form[dueDate]')), fields))
            S['dates'][iid] = (fields.get('form[displayDate]', ''), fields.get('form[dueDate]', ''))
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoicefunctions/(\d+)/claim/(\d+)/$', p)
    if m:
        iid = int(m.group(1))
        if req.method == 'GET':
            return await js({'status': 'FORM', 'title': 'Bill Payment', 'message': bill_popup(iid)})
        choice = form.get('form[orgInvoice]', [''])[0]
        S['calls'].append(('bill', iid, choice, form.get('form[switchPayer]', [''])[0]))
        inv = S['invoices'][iid]
        if choice == '0':
            org = S['next_org']; S['next_org'] += 1
            copies = [{'lineId': l['lineId'] + 50000, 'day': l['day'], 'amount': l['amount'], 'patientInvoice': iid} for l in sorted(inv['lines'], key=lambda l: l['day'])]
            if copies and S['shift']:
                copies[0]['day'] = copies[0]['day'] + datetime.timedelta(days=S['shift'])   # Halaxy's date slip, as seen live 9 Nov
            S['orgs'][org] = {'number': 'UPC-%d' % org, 'lines': copies, 'patient': 'Patient Test'}
        else:
            org = int(choice); S['orgs'][org]['lines'] += inv['lines']
        inv['billed'], inv['org'] = True, org
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoice/(?:\d+/)?(\d+)/?$', p)   # /invoice/{id} or /patient/invoice/{patient}/{id}
    if m:
        iid = int(m.group(1))
        S['opened'].append(iid)
        if iid in S['invoices']:
            return await route.fulfill(body=invoice_html(iid), content_type='text/html')
        if iid in S['orgs']:
            rows = ''.join("<tr><td data-property='date'><a href='/a/pr/555/invoice/%d'>%s</a></td><td data-property='itemNumber'>Bup-FU</td>"
                           "<td data-property='tax'>£ 0.00</td><td data-property='amount' class='money number'>%s</td>"
                           "<td><a class='btn icon ajax' href='/a/pr/555/invoice/line/%d/edit'>e</a></td></tr>" % (l.get('patientInvoice', 0), hx(l['day']), gbp(l['amount']), l['lineId'])
                           for l in S['orgs'][iid]['lines'])
            rows += "<tr><td></td><td>Total</td><td class='money number'>%s</td></tr>" % gbp(sum(l['amount'] for l in S['orgs'][iid]['lines']))
            return await route.fulfill(body="<html><head><title>Invoice %s | Halaxy</title></head><body><table id='invoiceLines'>%s</table></body></html>" % (S['orgs'][iid]['number'], rows), content_type='text/html')
        return await route.fulfill(status=404, body='gone')
    await route.fulfill(status=404, body='not mocked: ' + p)


FAILS = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:500]))
    if not ok:
        FAILS.append(name)


async def open_panel(browser, iid, wait='tbody', path=None):
    ctx = await browser.new_context(viewport={'width': 1300, 'height': 900})
    await ctx.clock.install()   # today's time, moved on by the waits (fakeclock)
    await ctx.route('https://eu.halaxy.com/**', halaxy)
    await ctx.add_init_script(CORE)
    await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + BILL + "\n});")
    pg = await ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    await pg.goto('https://eu.halaxy.com' + (path or '/a/pr/555/invoice/%d' % iid))
    await pg.wait_for_timeout(300)
    # Halaxy's own handler on its button (a delegated listener, as Halaxy's .ajax links use) records native opens
    await pg.evaluate("document.addEventListener('click', (e) => { if (e.target.closest('#invoiceFunderBtn')) window.__nativeOpens = (window.__nativeOpens || 0) + 1; })")
    btn = await pg.evaluate("[...document.querySelectorAll('a, button')].filter((x) => /funder/i.test(x.textContent)).map((x) => x.id).join(',')")
    await pg.click('#invoiceFunderBtn')
    root = "document.querySelector('[data-upc-bill-funder]')"
    await until(pg, root + ".querySelector('" + wait + "')", timeout=60)
    return ctx, pg, root, btn, errors


async def main():
    global S
    async with async_playwright() as p:
        browser = await p.chromium.launch()

        # Scenario 1: the full rule set, then merge and bill
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        check('one funder button only: Halaxy\'s own Invoice Funder', btn == 'invoiceFunderBtn', btn)
        check('Halaxy\'s button opens our flow, not Halaxy\'s pop-up', await pg.evaluate("!window.__nativeOpens") and await pg.evaluate(root + ".querySelector('.modal-title').textContent") == 'Invoice Funder')
        look = await pg.evaluate("""(() => { const d = document.querySelector('[data-upc-bill-funder]'); const b = document.getElementById('invoiceFunderBtn');
          return { btn: b.className, shadow: !!d.shadowRoot, native: d.classList.contains('upc-native'),
            parts: ['.modal-dialog', '.modal-content', '.modal-header .modal-title', '.modal-body', 'table.table'].every((q) => d.querySelector(q)),
            buttons: [...d.querySelectorAll('.upc-actions button')].map((x) => x.className), dates: [...d.querySelectorAll('tbody tr td:nth-child(2)')].map((x) => x.textContent), amounts: [...d.querySelectorAll('tbody td.number')].map((x) => x.textContent),
            behaviour: !!d.querySelector('.ajax, .btn-submit, .btn-cancel, .bootbox, .datepicker, .popoverTarget') || d.classList.contains('modal'),
            css: (document.getElementById('upc-native-css') || {}).textContent || '' }; })()""")
        check('pop-up built from Halaxy\'s own classes, in the page', look['native'] and look['parts'] and not look['shadow'], look)
        check('pop-up buttons are Halaxy buttons, with Halaxy\'s original on the left', look['buttons'] == ['btn btn-outline-primary-light upc-native-funder', 'btn btn-outline-primary', 'btn btn-primary'], look['buttons'])
        check('no Halaxy behaviour classes used', not look['behaviour'])
        check('dates and amounts written as Halaxy writes them', all(re.fullmatch(r'\d\d-[A-Z][a-z]{2}-\d{4}', x) for x in look['dates']) and all(x.startswith('£ ') for x in look['amounts']), (look['dates'], look['amounts']))
        rules = [r.split('{')[0].strip() for r in look['css'].split('}') if '{' in r]
        check('our styles only touch our own elements', rules and all(all(x.strip().startswith(('.upc-native', '.upc-dialog')) for x in r.split(',')) for r in rules), [r for r in rules if not r.startswith(('.upc-native', '.upc-dialog'))])
        rows = await pg.evaluate("[..." + root + ".querySelectorAll('tbody tr')].map(r => ({ inv: r.querySelector('a').textContent, ticked: r.querySelector('input').checked, text: r.innerText.replace(/\\s+/g, ' ') }))")
        by = {r['inv']: r for r in rows}
        check('suggests past, unbilled, same-claim fees in the last 6 months', sorted(by) == ['UPC-1001', 'UPC-1002', 'UPC-1003', 'UPC-1008', 'UPC-1009'], sorted(by))
        check('attended fees ticked', by['UPC-1001']['ticked'] and by['UPC-1003']['ticked'] and by['UPC-1009']['ticked'])
        check('did-not-attend listed but not ticked, with its comment', not by['UPC-1002']['ticked'] and 'Did not attend' in by['UPC-1002']['text'] and 'Late cancellation.' in by['UPC-1002']['text'] and 'Bill Bupa? Check policy first.' in by['UPC-1002']['text'], by['UPC-1002'])
        note_lines = await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] .upc-note')].map((n) => n.innerText)")
        check('comment keeps its line breaks', any(n.split('\n') == ['Late cancellation.', 'Bill Bupa? Check policy first.'] for n in note_lines), note_lines)
        reads = [c for c in S['calls_read'] if c[0] == 'appointment']
        check('details read only for cancelled or did-not-attend fees', reads == [('appointment', 3002)], reads)
        check('£0 fee listed but not ticked', not by['UPC-1008']['ticked'] and '£ 0.00 fee' in by['UPC-1008']['text'])
        check('beyond the authorisation flagged', 'Appointment 6 of 5 authorised: beyond the authorisation' in by['UPC-1009']['text'], by['UPC-1009']['text'])
        note = await pg.evaluate(root + ".textContent")
        # Only what could be billed is opened (CH, 23 Dec 2026): not the old, future, paid in full or already billed ones
        check('opens only invoices that could be billed', sorted(set(S['opened'])) == [1001, 1002, 1003, 1006, 1008, 1009, 1010] and S.get('reports') == 1, (sorted(set(S['opened'])), S.get('reports')))
        check('no list of left-out fees; one line says what is listed', 'Not shown' not in note and 'Unbilled fees on this claim from the last 6 months.' in note, note[-600:])
        warn = await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] .alert-warning')].map((x) => x.textContent)")
        check('a recent fee on an Issued invoice of this claim: a warning naming it', any(w.startswith('UPC-1010 (' + hx(d(35)) + ', £ 40.00) also needs billing to Bupa') and "because it's Issued: open it and press Invoice Funder." in w for w in warn), warn)
        will = await pg.evaluate(root + ".querySelector('p.upc-gap') && " + root + ".querySelector('p.upc-gap').textContent")
        check('the line above the button says what will change', will and 'UPC-1001 and UPC-1003 are merged onto UPC-1009 (marked Issued), and a new Bupa Healthcare invoice is made, due ' in will, will)
        check('fees on the open invoice say so', 'On this invoice' in by['UPC-1003']['text'] and 'On this invoice' not in by['UPC-1001']['text'], by['UPC-1003']['text'])
        check('one button names the action and amount (CH, 23 Dec 2026)', await pg.evaluate(root + ".querySelector('[data-a=go]').textContent") == 'Bill Bupa Healthcare £ 120.00')
        check('nothing changed before pressing it', S['calls'] == [], S['calls'])
        check('Issued invoice not offered', 'UPC-1010' not in by and S['invoices'][1010]['status'] == 'issued')
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        done = await pg.evaluate(root + ".textContent")
        check('merged first, onto the latest chosen invoice, then billed once, then marked Issued', [c[0] for c in S['calls']] == ['merge', 'bill', 'status', 'linedate', 'dates'] and S['calls'][0][1] == 1009 and S['calls'][0][2] == [2001, 2003] and S['calls'][1][1] == 1009, S['calls'])
        okline = await pg.evaluate(root + ".querySelector('.upc-ok').textContent")
        check('result: billed to the insurer, the new invoice and its total', okline == 'Billed to Bupa Healthcare: UPC-9001, £ 120.00.', okline)
        nxt = await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] .upc-actions .btn')].map((b) => [b.textContent, b.className, b.getAttribute('href')])")
        check('the next step is the primary button (Bupa: the portal); Close beside it', nxt == [['Close', 'btn btn-outline-primary', None], ['Fill on the Bupa Portal', 'btn btn-primary', '/a/pr/555/invoice/9001#upc-portal-fill']], nxt)
        check('no step log or dates line when nothing went wrong', 'View log' not in done and 'invoice date' not in done and 'Fee date' not in done and 'Check UPC' not in done, done[-500:])
        check('billed as a NEW organisation invoice, keeping the patient invoice', S['calls'][1][2:] == ('0', 'no'), S['calls'])
        check('never used Halaxy\'s pre-selected invoice for another patient', S['orgs'][7777]['lines'] == [])
        org = S['orgs'].get(9001, {})
        check('organisation invoice holds exactly the chosen fees', sorted(l['lineId'] - 50000 for l in org.get('lines', [])) == [2001, 2003, 2009], org)
        check('unticked fees left alone', 1002 in S['invoices'] and 1008 in S['invoices'] and not S['invoices'][1002]['billed'])
        st = S['calls'][2] if len(S['calls']) > 2 else ('status', None, None, {})
        check('marks the merged patient invoice Issued', st[1] == 1009 and st[2] == 'issued' and S['invoices'][1009]['status'] == 'issued', st[:3])
        sent = st[3]
        want = {k: (v if v is not None else '1009') for k, v in SETTINGS_FIXED}
        want['form[_token]'] = 'TOKEN-1009'
        check('cogwheel form sent with every other setting unchanged', all(sent.get(k) == v for k, v in want.items()), {k: (sent.get(k), v) for k, v in want.items() if sent.get(k) != v})
        check('other invoices keep their status', all(S['invoices'][i]['status'] == '' for i in (1002, 1008)))
        today = datetime.date.today()
        mon = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
        m3 = today.month - 1 + 3
        y3, mm3 = today.year + m3 // 12, m3 % 12 + 1
        last = [31, 29 if y3 % 4 == 0 and (y3 % 100 or y3 % 400 == 0) else 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][mm3 - 1]
        due = datetime.date(y3, mm3, min(today.day, last))
        lab = lambda d: '%02d-%s-%d' % (d.day, mon[d.month - 1], d.year)
        dc = [c for c in S['calls'] if c[0] == 'dates']
        check('funder invoice dated today, due 3 months later', dc and dc[0][1] == 9001 and dc[0][2] == (lab(today), lab(due)) and S['dates'].get(9001) == (lab(today), lab(due)), dc[:1])
        check('dates set with every other setting unchanged', dc and dc[0][3].get('form[_token]') == 'TOKEN-9001' and dc[0][3].get('form[template]') == '75272' and dc[0][3].get('form[status]') == '', dc[0][3] if dc else None)
        check('patient invoice dates left alone', 1009 not in S['dates'])
        ld = [c for c in S['calls'] if c[0] == 'linedate']
        pdays = sorted(hx(l['day']) for l in S['invoices'][1009]['lines'])
        odays = sorted(hx(l['day']) for l in S['orgs'][9001]['lines'])
        check('Halaxy\'s wrong fee date on the funder invoice corrected to the patient fee\'s date', len(ld) == 1 and pdays == odays, (ld[:1], pdays, odays))
        check('only the date changed on that fee', ld and ld[0][2].get('form[amount]') == '%.2f' % 40 and ld[0][2].get('form[_token]') == 'LT-%d' % ld[0][1], ld[0][2] if ld else None)
        check('no page errors', not errors, errors)
        await ctx.close()

        # Only the open invoice's own fee chosen: nothing to merge, and the pop-up says so
        S = fresh()
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        # Each tick redraws the table, so look the boxes up again after every click.
        await pg.evaluate("""(() => { for (let n = 0; n < 20; n++) {
            const c = [...document.querySelectorAll('[data-upc-bill-funder] tbody input[type=checkbox]')].find((b) => b.checked !== b.closest('tr').textContent.includes('UPC-1003'));
            if (!c) return; c.click(); } })()""")
        lbl = await pg.evaluate(root + ".querySelector('[data-a=go]').textContent")
        check('one fee: the button names the amount', lbl == 'Bill Bupa Healthcare £ 40.00', lbl)
        will = await pg.evaluate(root + ".querySelector('p.upc-gap').textContent")
        check('the line says there is nothing to merge', 'merged' not in will and will.startswith('A new Bupa Healthcare invoice is made from UPC-1003 (marked Issued), due '), will)
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        check('billed without a merge', [c[0] for c in S['calls']] == ['bill', 'status', 'linedate', 'dates'], [c[0] for c in S['calls']])
        await ctx.close()

        # After billing: cancelled / did-not-attend fees left out can be kept or set to £0
        S = fresh(extra_line_on_latest=True)   # 1002 did-not-attend on its own invoice; 2099 did-not-attend on 1009 (left on it)
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        # tick everything except the two did-not-attend fees, so 1009's attended fee can be the target
        await pg.evaluate("""(() => { for (let n = 0; n < 20; n++) {
            const c = [...document.querySelectorAll('[data-upc-bill-funder] tbody input[type=checkbox]')].find((b) => {
              const t = b.closest('tr').textContent; const want = !/did not attend/i.test(t) && !/£ 0\\.00/.test(t); return b.checked !== want; });
            if (!c) return; c.click(); } })()""")
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('input[data-z]') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        txt = await pg.evaluate(root + ".textContent")
        rows = await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] input[data-z]')].map((r) => r.dataset.z + ':' + r.value + ':' + r.checked)")
        check('offers Keep or Zero for each left-out cancelled / did-not-attend fee, Keep by default',
              sorted(rows) == ['2002:keep:true', '2002:zero:false', '2099:keep:true', '2099:zero:false'], rows)
        check('shows their comments', 'Late cancellation.' in txt and 'No show' in txt, txt[-500:])
        check('no £ 0.00 button until a fee is set to £ 0.00', await pg.evaluate("!" + root + ".querySelector('[data-a=zerogo]')"))
        before = len(S['calls'])
        await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] input[data-z][value=zero]')].find((r) => r.dataset.z === '2002').click()")
        zl = await pg.evaluate(root + ".querySelector('[data-a=zerogo]').textContent")
        check('one press: the button says how many', zl == 'Set 1 to £ 0.00' and len(S['calls']) == before, (zl, S['calls'][before:]))
        await pg.evaluate(root + ".querySelector('[data-a=zerogo]').click()")
        await until(pg, "[...document.querySelectorAll('[data-upc-bill-funder] .upc-pill')].some((x) => /Set to|Not changed/.test(x.textContent))", timeout=60)
        zc = [c for c in S['calls'] if c[0] == 'zero']
        check('only the chosen fee is set to £0', [c[1] for c in zc] == [2002] and S['invoices'][1002]['lines'][0]['amount'] == 0, zc)
        sent = zc[0][2] if zc else {}
        check('amount and funder rebate both set to £0, every other field unchanged', sent.get('form[amount]') == '0.00' and sent.get('form[rebate]') == '0.00' and sent.get('form[notes]') == 'keep me' and sent.get('form[_token]') == 'LT-2002' and sent.get('form[date]') == hx(S['invoices'][1002]['lines'][0]['day']), sent)
        kept = [l for l in S['invoices'][1009]['lines'] if l['lineId'] == 2099]
        check('kept fee left alone', kept and kept[0]['amount'] == 4000, kept)
        txt = await pg.evaluate(root + ".textContent")
        check('result shows the fee set to £0', 'Set to £ 0.00' in txt, txt[-400:])
        check('no page errors (zero step)', not errors, errors)
        await ctx.close()

        # A fee whose invoice has since been billed to the funder is not zeroed
        S = fresh(extra_line_on_latest=True)
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.evaluate("""(() => { for (let n = 0; n < 20; n++) {
            const c = [...document.querySelectorAll('[data-upc-bill-funder] tbody input[type=checkbox]')].find((b) => {
              const t = b.closest('tr').textContent; const want = !/did not attend/i.test(t) && !/£ 0\\.00/.test(t); return b.checked !== want; });
            if (!c) return; c.click(); } })()""")
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('input[data-z]')", timeout=60)
        S['invoices'][1002]['billed'] = True   # someone billed it by hand meanwhile
        await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] input[data-z][value=zero]')].find((r) => r.dataset.z === '2002').click()")
        await pg.evaluate(root + ".querySelector('[data-a=zerogo]').click()")
        await until(pg, "[...document.querySelectorAll('[data-upc-bill-funder] .upc-pill')].some((x) => /Set to|Not changed/.test(x.textContent))", timeout=60)
        txt = await pg.evaluate(root + ".textContent")
        check('billed fee refused, unchanged', not [c for c in S['calls'] if c[0] == 'zero'] and S['invoices'][1002]['lines'][0]['amount'] == 4000 and 'may have been billed' in txt, txt[-300:])
        await ctx.close()

        # "Use Halaxy's Invoice Funder" closes ours and opens Halaxy's own, changing nothing
        S = fresh()
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.evaluate(root + ".querySelector('[data-a=native]').click()")
        await pg.wait_for_timeout(200)
        gone = await pg.evaluate("!document.querySelector('[data-upc-bill-funder]')")
        check('Use Halaxy\'s Invoice Funder closes ours and opens Halaxy\'s', gone and await pg.evaluate("window.__nativeOpens") == 1, (gone, await pg.evaluate("window.__nativeOpens")))
        await pg.click('#invoiceFunderBtn')
        await until(pg, root + ".querySelector('tbody')", timeout=60)
        check('the next click opens ours again', await pg.evaluate("window.__nativeOpens") == 1)
        check('nothing changed', S['calls'] == [], S['calls'])
        await ctx.close()

        # Invoice opened from the patient's Invoices tab (/patient/invoice/{patient}/{invoice})
        S = fresh()
        ctx, pg, root, btn, errors = await open_panel(browser, 1003, path='/a/pr/555/patient/invoice/%d/1003' % PATIENT)
        ok = await pg.evaluate(root + " !== null && !window.__nativeOpens")
        rows = await pg.evaluate("document.querySelectorAll('[data-upc-bill-funder] tbody tr').length")
        check('opens our flow from the patient Invoices tab address too', ok and rows > 0, (ok, rows))
        await ctx.close()

        # A funder fee far from its patient fee's date is reported, not changed
        S = fresh(shift=10)
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        done = await pg.evaluate(root + ".textContent")
        check('far-off fee date reported, not changed', not [c for c in S['calls'] if c[0] == 'linedate'] and 'Check the fee dates on UPC-9001' in done and '10 days' in done, done[-400:])
        await ctx.close()

        # Fill on the Bupa Portal in one press (CH, 23 Dec 2026): Portal fill fills the new invoice from here, then the new
        # invoice opens (it marks itself Issued once submitted)
        S = fresh()
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.evaluate("window.upcPortalFill = { fillFor: async (id, name) => { window.__pf = [String(id), name]; return { ok: true, note: 'Filling on the Bupa portal' }; } }")
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        cls = await pg.evaluate(root + ".querySelector('[data-a=portal]') && " + root + ".querySelector('[data-a=portal]').className")
        check('Portal fill loaded: the primary button fills from here', cls == 'btn btn-primary', cls)
        async with pg.expect_navigation():
            await pg.evaluate(root + ".querySelector('[data-a=portal]').click()")
        check('filled for the new invoice, then the new invoice opened', pg.url.endswith('/a/pr/555/invoice/9001'), pg.url)
        await ctx.close()

        # Escape closes it while nothing is running
        S = fresh()
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.keyboard.press('Escape')
        check('Escape closes the pop-up', await pg.evaluate("!document.querySelector('[data-upc-bill-funder]')"))
        await ctx.close()

        # Scenario 2: the latest invoice also holds an unticked fee -> merge onto another invoice instead
        S = fresh(extra_line_on_latest=True)
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        merge = [c for c in S['calls'] if c[0] == 'merge']
        check('never merges onto an invoice holding a fee you did not tick', merge and merge[0][1] == 1003 and merge[0][2] == [2001, 2009], S['calls'])
        check('the unticked fee stays unbilled on its own invoice', [l['lineId'] for l in S['invoices'][1009]['lines']] == [2099] and not S['invoices'][1009]['billed'], S['invoices'].get(1009))
        check('no page errors (scenario 2)', not errors, errors)
        await ctx.close()

        # Scenario 3: Halaxy does not apply the status change -> billing still reported, with a warning
        S = fresh(refuse_status=True)
        ctx, pg, root, btn, errors = await open_panel(browser, 1003)
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        done = await pg.evaluate(root + ".textContent")
        check('billing still reported when the status does not stick', 'Billed to Bupa Healthcare: UPC-9001' in done, done[-300:])
        check('warns to set Issued in Settings (cog)', 'could not be marked Issued' in done and 'set its status in Settings (cog)' in done, done[-300:])
        check('no page errors (scenario 3)', not errors, errors)
        await ctx.close()

        # Opened on an Issued invoice (CH, 23 Dec 2026): its own fee is offered and billed on its own; the claim's other
        # unbilled fees are named, to bill from their own invoices
        S = fresh()
        ctx, pg, root, btn, errors = await open_panel(browser, 1010)
        rows = await pg.evaluate("[..." + root + ".querySelectorAll('tbody tr')].map(r => r.querySelector('a').textContent)")
        warn = await pg.evaluate("[...document.querySelectorAll('[data-upc-bill-funder] .alert-warning')].map((x) => x.textContent)")
        check('Issued invoice: its own fee offered', rows == ['UPC-1010'], rows)
        check('Issued invoice: the others named, to bill from their own invoices', any(w.startswith('UPC-1001 (') and 'because this invoice is Issued: open it and press Invoice Funder.' in w for w in warn) and not any(w.startswith('UPC-1011') for w in warn), warn)
        await pg.evaluate(root + ".querySelector('[data-a=go]').click()")
        await until(pg, root + ".querySelector('.upc-ok') || " + root + ".querySelector('.upc-log .upc-err')", timeout=60)
        check('Issued invoice billed on its own, without a merge', [c[0] for c in S['calls']][:1] == ['bill'] and S['calls'][0][1] == 1010, S['calls'])
        check('no page errors (Issued invoice)', not errors, errors)
        await ctx.close()

        # Scenario 4: a safety stop shows its own message and changes nothing
        S = fresh(broken_merge=True)
        ctx, pg, root, btn, errors = await open_panel(browser, 1003, wait='.alert.upc-warn')
        msg = await pg.evaluate(root + ".querySelector('.alert.upc-warn').textContent")
        check('safety stop shows its own message', "merge pop-up has changed" in msg and 'constructor' not in msg, msg)
        check('nothing changed after a safety stop', S['calls'] == [], S['calls'])
        check('safety stop offers Halaxy\'s own Invoice Funder', await pg.evaluate(root + ".querySelector('[data-a=native]') !== null"))
        await ctx.close()

        # Scenario 5: Ready to bill's link (#upc-invoice-funder) opens Invoice Funder by itself, once
        S = fresh()
        ctx = await browser.new_context(viewport={'width': 1300, 'height': 900})
        await ctx.clock.install()
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + BILL + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/1003#upc-invoice-funder')
        await until(pg, "document.querySelector('[data-upc-bill-funder] tbody')", timeout=60)
        check('Ready to bill link opens Invoice Funder', await pg.evaluate("document.querySelector('[data-upc-bill-funder] .modal-title').textContent") == 'Invoice Funder')
        check('the link is cleared, so a reload does not open it again', await pg.evaluate("location.hash") == '', await pg.evaluate("location.href"))
        check('no page errors (scenario 5)', not errors, errors)
        await ctx.close()
        await browser.close()

    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
