"""
Test for Remittances and the core library, against a mock Halaxy and invented remittances.

Checks: the four layouts are read (typed and scanned) and cross-checked against their totals;
each invoice is matched and classified; applying an excess fix runs revert, rebate and re-bill
and leaves both invoices right; the remittance is attached to every matched invoice with the
Payment category; no payment is ever recorded; requests are paced; Halaxy saying "busy" pauses
the scripts.

Run:  python3 tests/remittances/test_remittances.py
Needs: Python 3 with Playwright (Chromium), reportlab and Pillow; npm (installs the PDF and text
recognition libraries into tests/remittances/node_modules on first run).
"""
import datetime
import asyncio, json, re, subprocess, sys, time, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
sys.path.insert(0, str(HERE))
import make_fixtures  # noqa: E402

if not (HERE / 'node_modules' / 'tesseract.js').exists():
    subprocess.run(['npm', 'install', '--no-audit', '--no-fund', '--no-package-lock', '--silent'], cwd=HERE, check=True)
LIBS = HERE / 'node_modules'
sys.path.insert(0, str(ROOT / 'tests'))
from fakeclock import until, idle, run   # waits move the fake clock on instead of waiting in real time
# When each request to Halaxy left, in the page's own (fake) time, for the pacing check
STAMP = "window.__upcReqAt = []; (function (f) { window.fetch = function (input) { const u = String((input && input.url) || input); if (/^\\/|^https:\\/\\/eu\\.halaxy\\.com\\//.test(u)) window.__upcReqAt.push([Date.now(), u]); return f.apply(this, arguments); }; })(window.fetch);"
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')   # tests: no 45-a-minute wait (the 300 ms gap stays)
REMIT = (ROOT / 'beta' / 'remittances.user.js').read_text()
PG = '555'

# ------------------------------------------------------------------ mock Halaxy

def fresh_state():
    s = {'next_line': 900, 'funders': {}, 'patients': {}, 'attachments': {}, 'log': [], 'busy_once': False, 'slip': {}, 'tasks': {}}
    def add(fid, num, pid, pnum, dates, amount=6000):
        s['funders'][fid] = {'id': fid, 'number': num, 'lines': [], 'status': ''}
        s['patients'][pid] = {'id': pid, 'number': pnum, 'lines': [], 'pending': []}
        for d in dates:
            s['next_line'] += 1
            pl = s['next_line']
            s['next_line'] += 1
            fl = s['next_line']
            s['patients'][pid]['lines'].append({'lineId': pl, 'date': s['slip'].get((pid, d), d), 'item': 'PHY', 'fee': amount, 'rebate': amount})
            s['funders'][fid]['lines'].append({'lineId': fl, 'pid': pid, 'plineId': pl, 'date': d, 'item': 'PHY', 'amount': amount})
    # Halaxy's date slip, as seen live 9 Nov 2026: patient 202's 01-Oct fee was copied onto the funder
    # invoice (and so billed and paid by the insurer) as 02-Oct.
    s['slip'] = {(202, '02-Oct-2026'): '01-Oct-2026'}
    add(101, 'UPC-40001', 201, 'UPC-30001', ['01-Oct-2026'])
    add(102, 'UPC-40002', 202, 'UPC-30002', ['02-Oct-2026', '09-Oct-2026', '16-Oct-2026'])
    add(103, 'UPC-40003', 203, 'UPC-30003', ['02-Oct-2026'])
    # Marked Issued (submitted to the insurer): Halaxy won't offer it when billing a funder (live, 12 Nov 2026).
    s['funders'][102]['status'] = 'issued'
    s['statuses'] = []
    return s

S = fresh_state()
gbp = lambda c: '£%.2f' % (c / 100)


def funder_html(f):
    # a fee added straight to the organisation invoice (the holding fee) has no patient invoice to link to
    rows = ''.join("<tr><td data-property='date'>%s</td><td data-property='itemNumber'>%s</td>"
                   "<td data-property='amount'>%s</td><td><a href='/a/pr/%s/invoice/line/%d/edit'>Edit</a> <a href='/a/pr/%s/invoice/line/%d/remove'>Remove</a></td></tr>"
                   % (("<a href='/a/pr/%s/invoice/%d'>%s</a>" % (PG, l['pid'], l['date'])) if l['pid'] else l['date'], l['item'], gbp(l['amount']), PG, l['lineId'], PG, l['lineId']) for l in f['lines'])
    total = sum(l['amount'] for l in f['lines'])
    # Halaxy's attachment rows (capture 13 Nov 2026): created, category, title, comments, buttons (download, view, edit, delete)
    att = ''.join("<tr><td>05-Nov-2026 17:56</td><td>Payment</td><td>%s</td><td>%s</td><td><a class='btn icon' href='/a/file/get/a%d.pdf'><i class='icon-download2'></i></a>"
                  "<a class='btn icon btn-file-view' href='javascript:void(0);'></a><a class='btn icon ajax' href='/a/pr/%s/invoice/attachment/%d'><i class='icon-pencil3'></i></a>"
                  "<a class='btn icon ajax' href='/a/pr/%s/invoice/attachment/%d/delete'><i class='icon-trash2'></i></a></td></tr>"
                  % (a['title'], a['comments'], a.get('id', 0), PG, a.get('id', 0), PG, a.get('id', 0)) for a in S['attachments'].get(f['id'], []))
    paid = S.get('paid', {}).get(f['id'], 0)
    pays = "<tr><td>11-Nov-2026</td><td>Direct Deposit deposit paid on 10-Oct-2026</td><td>Paid</td><td>%s</td></tr>" % gbp(paid) if paid else ''
    return ("<html><head><title>Invoice %s | Halaxy</title></head><body><div id='card-invoice-view-organisation'><a href='/a/pr/555/organisation/601'>WPA</a></div>"
            "<table id='invoiceLines'><tbody>%s<tr><td>Total</td><td>%s</td></tr></tbody></table>"
            "<table id='invoicePayments'><tbody>%s<tr><td>Outstanding</td><td>%s</td></tr></tbody></table>"
            "<table id='invoiceAttachments'><tbody>%s</tbody></table></body></html>") % (f['number'], rows, gbp(total), pays, gbp(total - paid), att)


def patient_html(p):
    rows = ''.join("<tr><td data-property='date'>%s</td><td data-property='itemNumber'>%s</td><td data-property='amount'>%s</td>"
                   "<td><a href='/a/pr/%s/invoice/line/%d/edit'>Edit</a></td></tr>" % (l['date'], l['item'], gbp(l['fee']), PG, l['lineId']) for l in p['lines'])
    pays = ''
    for f in S['funders'].values():
        for l in f['lines']:
            if l['pid'] == p['id']:
                pays += "<tr><td>%s</td><td>Invoice %s</td><td>Issued</td><td><a href='/a/pr/%s/invoice/%d'>%s</a></td></tr>" % (l['date'], f['number'], PG, f['id'], gbp(l['amount']))
    for i, amt in enumerate(p['pending']):
        pays += "<tr><td><a data-modal-href='/a/pr/%s/invoicefunctions/%d/claim/77/'>Invoice Funder</a></td><td>%s</td></tr>" % (PG, p['id'], gbp(amt['amount']))
    owed = sum(l['fee'] for l in p['lines']) - sum(l['amount'] for f in S['funders'].values() for l in f['lines'] if l['pid'] == p['id'])
    return ("<html><head><title>Invoice %s | Halaxy</title></head><body><table id='invoiceLines'><tbody>%s<tr><td>Total</td><td>%s</td></tr></tbody></table>"
            "<table id='invoicePayments'><tbody>%s<tr><td>Outstanding</td><td>%s</td></tr></tbody></table></body></html>") % (
            p['number'], rows, gbp(sum(l['fee'] for l in p['lines'])), pays, gbp(owed))


PAGE = ("<!doctype html><html><head><title>Invoices | Halaxy</title><script>window.Hk = { jwt: 'jwt-test' };</script>"
        "<style>body{margin:0;background:#fff;font:14px sans-serif} #side{position:fixed;left:0;top:0;bottom:0;width:218px;background:#222;z-index:1000}"
        "#top{position:fixed;left:218px;right:0;top:0;height:55px;background:#eee;z-index:500} #footer{position:fixed;left:218px;right:0;bottom:0;height:34px;background:#ddd}"
        "#main{margin-left:218px;padding-top:55px}</style></head><body>"
        "<nav id='side'><ul id='mainMenu'><li class='mainmenu-item active'><a class='mainmenu-link'><span class='mainmenu-link-label'>Finances</span></a>"
        "<ul><li><a class='mainmenu-sublink' href='/a/pr/555/expense/'>Expenses</a></li><li class='active'><a class='mainmenu-sublink active' href='/a/pr/555/invoice/'>Invoices</a></li>"
        "<li><a class='mainmenu-sublink' href='/a/pr/555/fee/'>Fees</a></li></ul></li>"
        "<li class='mainmenu-item'><a class='mainmenu-link'><span class='mainmenu-link-label'>Reports</span></a>"
        "<ul><li><a class='mainmenu-sublink' href='/a/pr/555/report/finance/'>Finance</a></li><li><a class='mainmenu-sublink' href='/a/pr/555/report/patient/'>Patient</a></li></ul></li></ul></nav>"
        "<div id='top'><input placeholder='Search by patient name / email / phone / patient number' style='width:60%'></div>"
        "<div id='main'><h1 id='halaxy-title'>Finance reports</h1><div id='halaxy-banner' style='background:#bcd;padding:20px'>After you create a report...</div>"
        "<div id='toolbar-text'></div><div id='pageContent'><p id='halaxy-content'>Halaxy report form</p></div></div>"
        "<div id='footer'>COPYRIGHT</div></body></html>")
ATTACH_POPUP = ("<div id='multi-file-upload-content'><form method='post' class='file-upload'></form>"
                "<form name='form' method='post' id='fileupload' class='js-file-edit-form' data-upload-url='/api/v2/practitioner/file/upload/files?_locale=1'>"
                "<input type='hidden' id='form__token' name='form[_token]' value='tok-attach'></form></div>")


def find_line(lid):
    for f in S['funders'].values():
        for l in f['lines']:
            if l['lineId'] == lid:
                return 'f', f, l
    for p in S['patients'].values():
        for l in p['lines']:
            if l['lineId'] == lid:
                return 'p', p, l
    return None, None, None


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    path = u.path
    S['log'].append((time.time(), req.method, path))
    js = lambda o, status=200: route.fulfill(status=status, body=json.dumps(o), content_type='application/json')
    form = dict(urllib.parse.parse_qsl(req.post_data or '', keep_blank_values=True)) if req.method == 'POST' and 'urlencoded' in (req.headers.get('content-type') or '') else {}

    if path.endswith('/busy-test'):
        return await js({}, 429)
    # Admin Notes on UPC scripts (settings) (captures 14 and 15 Nov 2026): the scripts' shared notes
    m = re.search(r'/communication-log/organisation/78842/list-data$', path)
    if m:
        return await js({'data': [{'id': n['id'], 'date': '2026-11-15 10:00:00', 'privacy': 'All', 'creator': 'Carl Healy', 'isImportant': False,
                                   'content': '\n<p class="font-weight-bold">Log Notes</p>\n' + n['html'] + '\n<div class="form-row mt-4">\n    </div>\n'} for n in reversed(S.setdefault('notes', []))]})
    m = re.search(r'/communication-log/organisation/78842/(new|(\d+)/edit)$', path)
    if m:
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form id='adminNoteForm'><input type='hidden' name='form[_token]' value='tn'><textarea name='form[logContent]'></textarea></form>"})
        had = [n for n in S.setdefault('notes', []) if m.group(2) and str(n['id']) == m.group(2)]
        if had:
            had[0]['html'] = form['form[logContent]']
        else:   # new, or one edited after the state was reset between parts of this test
            S['note_seq'] = S.get('note_seq', 88000) + 1
            S['notes'].append({'id': S['note_seq'], 'html': form['form[logContent]']})
        return await js({'status': 'CLOSE'})
    if path.endswith('/invoice/list-data') and req.method == 'POST':
        q = json.loads(req.post_data)['filterModel']['serverQuickFilter']['filter']
        rows = [{'id': f['id'], 'invoiceNum': f['number'], 'total': sum(l['amount'] for l in f['lines']) / 100} for f in S['funders'].values() if q in f['number']]
        return await js({'rowData': rows, 'lastRow': len(rows)})
    m = re.search(r'/file/upload/invoice/(\d+)$', path)
    if m:
        i = int(m.group(1))
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': ATTACH_POPUP})
        assert form.get('form[_token]') == 'tok-attach' and form.get('form[files][0][fileEntity]') == '9001', form
        S['next_att'] = S.get('next_att', 500) + 1
        S['attachments'].setdefault(i, []).append({'id': S['next_att'], 'title': form['form[files][0][title]'], 'category': form['form[files][0][invoiceCategory]'],
                                                   'comments': form['form[files][0][invoiceComments]'], 'bytes': S.get('current_pdf', b'')})
        return await js({'status': 'REFRESH'})
    m = re.search(r'^/a/file/get/a(\d+)\.pdf$', path)
    if m:
        a = next((a for v in S['attachments'].values() for a in v if a.get('id') == int(m.group(1))), None)
        if not a:
            return await route.fulfill(status=404, body='not found')
        S['downloads'] = S.get('downloads', 0) + 1
        return await route.fulfill(body=a.get('bytes', b''), content_type='application/pdf')
    m = re.search(r'/invoice/attachment/(\d+)$', path)
    if m:
        a = next((a for v in S['attachments'].values() for a in v if a.get('id') == int(m.group(1))), None)
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form name='form' method='post' id='frmInvoiceFile' class='dialogBoxForm'><input type='text' name='form[title]' value='%s'>"
                             "<select name='form[invoiceFileType]'><option value='2' selected>Payment</option><option value='1'>Authorise Benefit</option><option value='0'>Other</option></select>"
                             "<textarea name='form[comments]'>%s</textarea><input type='hidden' name='form[_token]' value='tok-attedit'></form>" % (a['title'], a['comments'])})
        assert form.get('form[_token]') == 'tok-attedit', form
        a.update({'title': form['form[title]'], 'comments': form['form[comments]'], 'category': form['form[invoiceFileType]']})
        S['att_edits'] = S.get('att_edits', 0) + 1
        return await js({'status': 'REFRESH'})
    m = re.search(r'/task/invoice/(\d+)/list-data$', path)
    if m:
        return await js([{'id': i, 'title': t['form[title]'], 'status': 'Open'} for i, t in enumerate(S['tasks'].get(int(m.group(1)), []))])
    m = re.search(r'/task/new/invoice/(\d+)$', path)
    if m:
        iid = int(m.group(1))
        if req.method == 'GET':
            staff = ''.join("<option value='%d'>%s</option>" % (v, n) for v, n in [(31, 'Carl Healy'), (32, 'Diana Satalova'), (36, 'Wendy Pritchard')])
            form_html = ("<form id='form_task_edit' name='form' method='post'><input name='form[title]' value=''><select name='form[taskTemplates]'><option value=''></option><option>Check payment</option></select>"
                         "<input type='radio' name='form[actionerType]' value='1' checked><select name='form[linkPrGs][]' multiple>%s</select>"
                         "<input type='radio' name='form[priority]' value='1'><input type='radio' name='form[priority]' value='2' checked><input type='radio' name='form[priority]' value='3'>"
                         "<input name='form[displayDueDate]' value=''><select name='form[displayDueTime][hour]'><option value='0' selected>00</option></select>"
                         "<select name='form[displayDueTime][minute]'><option value='0' selected>00</option></select><input type='hidden' name='form[isTimeSet]' value='false'>"
                         "<textarea name='form[comment]'></textarea><input type='hidden' name='form[_token]' value='tok-task'></form>") % staff
            return await js({'status': 'FORM', 'title': 'Add task for invoice', 'message': form_html})
        assert form.get('form[_token]') == 'tok-task', form
        S['tasks'].setdefault(iid, []).append({k: form.get(k) for k in form})
        S['task_posts'] = S.get('task_posts', 0) + 1
        return await js({'status': 'POPUP', 'url': '/a/pr/%s/task/list/invoice/%d' % (PG, iid), 'modalSize': 'xl'})
    m = re.search(r'/invoice/(\d+)/?$', path)
    if m and req.method == 'GET':
        i = int(m.group(1))
        if i in S['funders'] and not S['funders'][i].get('gone'):
            return await route.fulfill(body=funder_html(S['funders'][i]), content_type='text/html')
        if i in S['patients']:
            return await route.fulfill(body=patient_html(S['patients'][i]), content_type='text/html')
        return await route.fulfill(status=404, body='no')
    if path.endswith('/funder/fee/data'):
        return await js([{'id': 52860, 'feeNumber': 'SF-IA-45', 'status': 'Current'}, {'id': 52861, 'feeNumber': 'SF-FU-30', 'status': 'Current'}, {'id': 52862, 'feeNumber': 'SF-FU-30', 'status': 'Archived'}])
    # Halaxy's add fee pop-up on an organisation invoice (capture 9 Dec 2026)
    m = re.search(r'/invoice/(\d+)/line/new$', path)
    if m:
        f = S['funders'][int(m.group(1))]
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form><select name='form[dateType]'><option value='appointment' selected>Appointment</option></select><input name='form[date]' value='27-Oct-2026'>"
                             "<input name='form[fee]' value=''><input name='form[quantity]' value=''><input name='form[feeItemNumber]' value=''><input name='form[amount]' value=''>"
                             "<input name='form[rebate]' value=''><input type='hidden' name='form[_token]' value='tok-new'></form>"})
        assert form.get('form[_token]') == 'tok-new' and form.get('form[fee]') == '52861', form
        S['next_line'] = S.get('next_line', 7000) + 1
        f['lines'].append({'lineId': S['next_line'], 'pid': None, 'plineId': None, 'date': form['form[date]'], 'item': 'SF-FU-30', 'amount': round(float(form['form[amount]'] or 60) * 100)})
        S['holds'] = S.get('holds', 0) + 1
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoice/line/(\d+)/edit$', path)
    if m:
        kind, owner, line = find_line(int(m.group(1)))
        if req.method == 'GET':
            fee, reb = (line['fee'], line['rebate']) if kind == 'p' else (line['amount'], 0)
            return await js({'status': 'FORM', 'message': "<form id='invoiceLineForm'><input name='form[date]' value='%s'><input name='form[amount]' value='%.2f'><input name='form[rebate]' value='%.2f'>"
                                                          "<input name='form[feeItemNumber]' value='PHY'><input name='form[_token]' value='tok-line'></form>" % (line['date'], fee / 100, reb / 100)})
        assert form.get('form[_token]') == 'tok-line', form
        if kind != 'p':
            if S.pop('failLineDateOnce', False):
                return await js({'status': 'FORM', 'message': '<form></form>', 'errors': ['Date could not be saved']})
            S['linedates'] = S.get('linedates', 0) + 1
            line['date'] = form['form[date]']
            return await js({'status': 'REFRESH'})
        line['rebate'] = round(float(form['form[rebate]']) * 100)
        for pend in owner['pending']:
            if pend['plineId'] == line['lineId']:
                pend['amount'] = line['rebate']
        # A rebate raised above what is billed: the difference waits to bill (moving an excess back)
        billed = [(f['id'], l['amount']) for f in S['funders'].values() for l in f['lines'] if l['plineId'] == line['lineId']]
        if billed and not any(pd['plineId'] == line['lineId'] for pd in owner['pending']) and line['rebate'] > sum(a for _, a in billed):
            owner['pending'].append({'amount': line['rebate'] - sum(a for _, a in billed), 'plineId': line['lineId'], 'date': line['date'], 'fid': billed[0][0]})
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoice/line/(\d+)/remove$', path)
    if m:
        lid = int(m.group(1))
        return await js({'status': 'FORM', 'message': "<form id='formInvoiceLineDelete'></form><script>switch (a) { case 'void': url = \"/a/pr/555/invoice/line/%d/void/x\"; break; "
                                                      "case 'delete': url = \"/a/pr/555/invoice/line/%d/delete/ab12cd\"; break; }</script>" % (lid, lid)})
    m = re.search(r'/invoice/line/(\d+)/delete/ab12cd$', path)
    if m:
        kind, f, line = find_line(int(m.group(1)))
        f['lines'].remove(line)
        if not f['lines']:
            f['gone'] = True   # as live (9 Dec 2026): Halaxy deletes an organisation invoice when its last line is taken off
        if line['pid'] is None:
            return await js({'status': 'REFRESH'})
        S['patients'][line['pid']]['pending'].append({'amount': line['amount'], 'plineId': line['plineId'], 'date': line['date'], 'fid': f['id']})
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoice/options/(\d+)$', path)
    if m:
        f = S['funders'][int(m.group(1))]
        if req.method == 'GET':
            opts = ''.join("<option value='%s'%s>%s</option>" % (v, ' selected' if f['status'] == v else '', t) for v, t in (('', 'Active'), ('issued', 'Issued'), ('deleted', 'Deleted'), ('write-off', 'Write-off')))
            return await js({'status': 'FORM', 'message': "<form id='frmInvoiceType'><select name='form[status]'>%s</select><input name='form[displayDate]' value='1'><input type='hidden' name='form[_token]' value='tok-opt'></form>" % opts})
        f['status'] = form['form[status]']
        S['statuses'].append((f['id'], f['status']))
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoicefunctions/(\d+)/claim/77/?$', path)
    if m:
        p = S['patients'][int(m.group(1))]
        if req.method == 'GET':
            # Halaxy only offers Active organisation invoices
            radios = ''.join("<input type='radio' name='form[orgInvoice]' value='%d'>" % fid for fid, f in S['funders'].items() if f.get('status', '') != 'issued')
            return await js({'status': 'FORM', 'message': "<form id='organisationBillForm'>%s</form>" % radios})
        if S.pop('failClaimOnce', False):
            return await js({'status': 'FORM', 'message': '<form></form>', 'errors': ['Could not bill the funder']})
        fid = int(form['form[orgInvoice]'])
        pend = p['pending'].pop(0)
        S['next_line'] += 1
        slipped = (datetime.datetime.strptime(pend['date'], '%d-%b-%Y') + datetime.timedelta(days=1)).strftime('%d-%b-%Y')   # Halaxy slips the re-billed line too
        S['funders'][fid]['lines'].append({'lineId': S['next_line'], 'pid': p['id'], 'plineId': pend['plineId'], 'date': slipped, 'item': 'PHY', 'amount': pend['amount']})
        return await js({'status': 'REFRESH'})
    # Halaxy's Unpaid Invoices report (type 5), for the list of remittances: S['unpaid'] is the invoice ids still unpaid
    if path.endswith('/report/finance/0'):
        cols = ['Invoice / Deposit', 'Date', 'Due Date', 'Practitioner', 'Payer ID', 'Payer', 'Funder', 'Category', 'Fee', 'Quantity', 'Appointment Status', 'Invoice Status', 'Tax', 'Amount', 'Payments', 'Date', 'Method', 'Payments Inc. Fees', 'Balance']
        rows = [("<a href='/a/pr/555/invoice/%d'>UPC-%d</a>" % (i, i), '01-Oct-2026', '', 'Prac One', 'P-1', 'Payer', 'WPA', 'Treatment', 'Fee', '1', 'Attended', 'Active', '£0.00', '£60.00', '', '', '', '', '£60.00') for i in S.get('unpaid', [])]
        body = ''.join('<tr>%s</tr>' % ''.join('<td>%s</td>' % x for x in r) for r in rows)
        return await route.fulfill(content_type='text/html', body=("<html><body><table class='table-report'><thead><tr><th colspan='13'>Fees &amp; Charges</th><th colspan='6'>Payments</th></tr><tr>%s</tr></thead>"
                                                                  "<tbody>%s<tr><td colspan='13'>Total</td><td>£0.00</td></tr></tbody></table></body></html>") % (''.join('<th>%s</th>' % c for c in cols), body))
    # The insurer's profile (601): deposits, files, tasks (captures 13 Nov 2026)
    deps, ofiles = S.setdefault('deps', []), S.setdefault('orgfiles', [])
    if path.endswith('/organisation/601/balance/data'):
        return await js({'data': [{'id': d['id'], 'type': 'Direct Deposit', 'date': d['iso'], 'amount': d['amount'] / 100, 'balance': d['balance'] / 100} for d in deps]})
    # Paying an invoice from a deposit, from the invoice's own Deposit pop-up (capture 10 Dec 2026)
    m = re.search(r'/invoicefunctions/(\d+)/pay/deposit/(\d+)$', path)
    if m:
        i = int(m.group(1))
        if req.method == 'GET':
            opts = ''.join("<option value='%d'>Direct Deposit (%s)</option>" % (d['id'], d['date']) for d in deps if d['balance'] > 0)
            return await js({'status': 'FORM', 'message': "<form><select name='form[deposit]'><option value=''></option>%s</select><input name='form[paymentDate]' value='10-Dec-2026'>"
                             "<input name='form[invoiceDiscount]' value=''><input name='form[amount]' value=''><input name='form[note]' value=''><input type='radio' name='form[overPaymentDepositSelect]' value='0' checked>"
                             "<input type='hidden' name='form[_token]' value='tok-dep'></form>" % opts})
        g = dict(urllib.parse.parse_qsl(req.post_data or '', keep_blank_values=True))
        assert g.get('form[_token]') == 'tok-dep', g
        d = next(d for d in deps if d['id'] == int(g['form[deposit]']))
        amt = round(float(g['form[amount]']) * 100)
        allocs = S.setdefault('allocs', [])
        if allocs and allocs[-1][0] == d['id'] and S.get('alloc_open'):
            allocs[-1][1].append(i)
        else:
            allocs.append((d['id'], [i])); S['alloc_open'] = True
        paid_ = S.setdefault('paid', {}); paid_[i] = paid_.get(i, 0) + amt
        d['balance'] -= amt
        return await js({'status': 'REFRESH'})
    m = re.search(r'/invoicefunctions/payment/(\d+)/(edit|allocate)$', path)
    if m:
        d = next(d for d in deps if d['id'] == int(m.group(1)))
        if m.group(2) == 'edit':
            return await js({'status': 'FORM', 'message': "<form id='paymentForm'><input name='form[paymentDate]' value='%s'><input name='form[note]' value='%s'></form>" % (d['date'], d['note'])})
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form id='allocatePaymentForm'><input type='hidden' name='form[_token]' value='tok-alloc'></form>"})
        ids = [int(v) for k, v in urllib.parse.parse_qsl(req.post_data or '') if k == 'form[invoices][]']
        S.setdefault('allocs', []).append((d['id'], ids))
        for i in ids:
            f = S['funders'][i]
            owe = sum(l['amount'] for l in f['lines']) - S.setdefault('paid', {}).get(i, 0)
            S['paid'][i] = S['paid'].get(i, 0) + owe
            d['balance'] -= owe
        return await js({'status': 'REFRESH'})
    if re.search(r'^/a/pr/555/organisation/601/?$', path):
        cards = ''.join("<div class='card attachment-file-card' data-href='/a/file/get/o%d.pdf'>%s</div><div class='dropdown-menu'><a data-modal-href='/a/pr/555/file/edit/%d'>Edit</a></div>" % (f['id'], f['title'], f['id']) for f in reversed(ofiles))
        return await route.fulfill(body="<html><body><div class='card'><div class='card-header'><h2>Attachments</h2></div>%s</div></body></html>" % cards, content_type='text/html')
    m = re.search(r'^/a/file/get/o(\d+)\.pdf$', path)
    if m:
        return await route.fulfill(body=next(f['bytes'] for f in ofiles if f['id'] == int(m.group(1))), content_type='application/pdf')
    m = re.search(r'/file/edit/(\d+)$', path)
    if m:
        f = next(f for f in ofiles if f['id'] == int(m.group(1)))
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form id='fileupload'><input name='form[title]' value='%s'><textarea name='form[comments]'>%s</textarea><input type='hidden' name='form[_token]' value='tf'></form>" % (f['title'], f['comments'])})
        f['title'], f['comments'] = form['form[title]'], form['form[comments]']
        return await js({'status': 'REFRESH'})
    if path.endswith('/file/upload/organisation/601'):
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': ATTACH_POPUP})
        ofiles.append({'id': 700 + len(ofiles), 'title': form['form[files][1][title]'], 'comments': form['form[files][1][comments]'], 'bytes': S.get('current_pdf', b'')})   # the browser doesn't pass on the file's bytes here
        return await js({'status': 'REFRESH'})
    if path.endswith('/task/organisation/601/list-data'):
        return await js([{'id': i, 'title': t['form[title]'], 'status': 'Open'} for i, t in enumerate(S.setdefault('orgtasks', []))])
    if path.endswith('/task/new/organisation/601'):
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': "<form id='form_task_edit'><input name='form[title]' value=''><select name='form[linkPrGs][]' multiple><option value='31'>Carl Healy</option></select>"
                             "<input type='radio' name='form[priority]' value='2' checked><input name='form[displayDueDate]' value=''><textarea name='form[comment]'></textarea><input type='hidden' name='form[_token]' value='tok-task'></form>"})
        S.setdefault('orgtasks', []).append(dict(form))
        return await js({'status': 'POPUP', 'url': '/a/pr/555/task/list'})
    if path.endswith('/practitioner/file/upload/files'):
        ok = req.headers.get('authorization') == 'Bearer jwt-test' and 'name="file"' in (req.post_data_buffer or b'').decode('latin-1')
        return await js({'files': [{'id': '9001'}]} if ok else {'files': [{'error': 'bad upload'}]})
    if '/pay' in path:
        S['log'].append((time.time(), 'PAYMENT', path))
        return await js({'status': 'OK'})
    await route.fulfill(body=PAGE, content_type='text/html')


async def cdn(route):
    path = route.request.url.split('cdn.jsdelivr.net/npm/')[1].split('?')[0]
    if path.startswith('@'):
        scope, rest = path[1:].split('/', 1)
        name, _, sub = rest.partition('/')
        pkg = '@' + scope + '/' + name.split('@')[0]
    else:
        name, _, sub = path.partition('/')
        pkg = name.split('@')[0]
    f = LIBS / pkg / sub
    if not f.is_file():
        return await route.fulfill(status=404, body='not found')
    ct = {'.js': 'application/javascript', '.wasm': 'application/wasm'}.get(f.suffix, 'application/octet-stream')
    await route.fulfill(body=f.read_bytes(), content_type=ct, headers={'Access-Control-Allow-Origin': '*'})


FAILS = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:600]))
    if not ok:
        FAILS.append(name)


async def main():
    tmp = HERE / '.fixtures'
    tmp.mkdir(exist_ok=True)
    pdfs = {}
    for n in ('wpa', 'bupa', 'axa', 'aviva', 'aviva_provider'):
        pdfs[n] = tmp / (n + '.pdf')
        pdfs[n].write_bytes(getattr(make_fixtures, n)())

    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1300, 'height': 900})
        await ctx.clock.install()   # today's time, moved on by the waits (fakeclock)
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.route('https://cdn.jsdelivr.net/**', cdn)
        await ctx.add_init_script(STAMP)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + REMIT + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/')
        await pg.wait_for_timeout(500)

        menu = await pg.evaluate("[...document.querySelectorAll('#mainMenu a.mainmenu-sublink')].map(a => a.textContent + ' ' + a.getAttribute('href'))")
        check('menu item added under Finances, opening over the Invoices page', 'Remittances /a/pr/555/invoice/#upc-remittances' in menu, menu)
        sect = await pg.evaluate("document.querySelector('.upc-remit-menu').closest('.mainmenu-item').querySelector('.mainmenu-link-label').textContent")
        check('it sits in the Finances section', sect == 'Finances', sect)
        await pg.click('text=Remittances')
        await pg.wait_for_timeout(300)
        cover = await pg.evaluate("""() => {
            const page = document.querySelector('[data-upc-page]');
            const at = (el) => { const r = el.getBoundingClientRect(); return document.elementFromPoint(r.left + 20, r.top + r.height / 2); };
            return {
                title: page.contains(at(document.getElementById('halaxy-title'))),
                banner: page.contains(at(document.getElementById('halaxy-banner'))),
                menu: document.getElementById('side').contains(document.elementFromPoint(100, 300)),
                top: document.getElementById('top').contains(document.elementFromPoint(800, 20)),
                footer: document.getElementById('footer').contains(document.elementFromPoint(800, window.innerHeight - 10)),
                financeActive: document.querySelector('a[href="/a/pr/555/invoice/"]:not(.upc-remit-menu)').classList.contains('active'),
                ourActive: document.querySelector('.upc-remit-menu').classList.contains('active'),
                title2: document.title };
        }""")
        check('page covers Halaxy\'s title, banner and controls underneath', cover['title'] and cover['banner'], cover)
        check('side menu, top bar and footer stay visible', cover['menu'] and cover['top'] and cover['footer'], cover)
        check('menu highlights Remittances, not Invoices', cover['ourActive'] and not cover['financeActive'] and cover['title2'] == 'Halaxy - Remittances', cover)
        lit = await pg.evaluate("[...document.querySelectorAll('#mainMenu ul .active')].map(n => n.tagName + ':' + n.textContent.trim())")
        check('only Remittances is highlighted (link and its line)', sorted(lit) == ['A:Remittances', 'LI:Remittances'], lit)
        await pg.evaluate("location.hash = ''")
        await pg.wait_for_timeout(200)
        lit = await pg.evaluate("[...document.querySelectorAll('#mainMenu ul .active')].map(n => n.tagName + ':' + n.textContent.trim())")
        check('leaving the page puts Halaxy\'s highlight back', sorted(lit) == ['A:Invoices', 'LI:Invoices'], lit)
        await pg.click('text=Remittances')
        await pg.wait_for_timeout(300)

        # Read, match and classify a typed WPA remittance
        S['current_pdf'] = pdfs['wpa'].read_bytes()
        await pg.set_input_files('[data-upc-remittances] input[type=file]', str(pdfs['wpa']))
        await until(pg, "document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr').length === 3", timeout=60)
        await pg.wait_for_timeout(300)
        rows = await pg.evaluate("[...document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        check('the remittance covers the whole invoice: no excess; no payment in Halaxy yet', 'No excess' in rows[0] and 'No payment recorded in Halaxy yet' in rows[0], rows[0])
        check('excess proposed on earliest line', 'Excess' in rows[1] and '02-Oct-2026: funder £ 60.00 to £ 24.00, patient pays £ 36.00' in rows[1], rows[1])
        check('provider shortfall left for a person', 'Do by hand' in rows[2] and 'Provider shortfall' in rows[2], rows[2])
        # Attached and filed as soon as it is read, whoever reads it (CH, 27 Nov 2026), and listed until settled
        check('attached to every matched invoice on reading, before anything is applied', sorted(S['attachments']) == [101, 102, 103] and all(len(v) == 1 for v in S['attachments'].values()), S['attachments'])
        check('filed on the insurer\'s profile on reading', len(S.get('orgfiles', [])) == 1, S.get('orgfiles'))
        listed = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] table[data-upc-list] > tbody > tr:not([data-upc-detail])')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        check('listed with its insurer, date, total, invoices and history', len(listed) == 1 and 'WPA' in listed[0] and '08-Oct-2026' in listed[0] and '£ 254.00' in listed[0] and 'UPC-40002' in listed[0] and 'Read' in listed[0], listed)
        acts = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] table[data-upc-list] > tbody > tr:not([data-upc-detail]) > td [data-act]')].map(b => b.textContent)")
        check('each row: View, Hide on the one open (its Open PDF in its details, CH 23 Dec 2026)', acts[:1] == ['Hide'] and 'Open PDF' not in acts[:2], acts)
        det = await pg.evaluate("[!!document.querySelector('[data-upc-remittances] tr[data-upc-detail] .upc-rem-results'), !document.querySelector('[data-upc-remittances] .upc-rem-new'), !!document.querySelector('[data-upc-remittances] .upc-rem-detail [data-act=delete]')]")
        check('the remittance read opens under its own row in the list, with Delete and Close (CH, 11 Dec 2026)', det == [True, True, True], det)
        check('the reading\'s PDF can be opened from the page', await pg.evaluate("!!document.querySelector('[data-upc-remittances] a.upc-rem-pdf[href^=\"blob:\"]')"))
        regnote = next((n['html'] for n in S.get('notes', []) if 'UPC shared list: Remittances' in n['html']), '')
        check('the list is shared in an Admin Note', '"WPA remittance 2026-10-08' in regnote.replace('&quot;', '"'), regnote[:300])

        # Apply, but Halaxy refuses the date correction on the re-billed line: everything put back as it was, and a task
        # for CH (CH, 12 Nov 2026)
        S['failLineDateOnce'] = True
        await pg.evaluate("document.querySelector('[data-upc-remittances]').querySelector('[data-act=apply]').click()")
        await pg.evaluate("document.querySelector('[data-upc-remit-confirm] [data-a=yes]').click()")
        await until(pg, "(document.querySelector('[data-upc-remittances] .upc-log') || {}).textContent && /stopped:[\\s\\S]*Task added/i.test(document.querySelector('[data-upc-remittances] .upc-log').textContent) && document.querySelector('[data-upc-remittances] .upc-log').textContent.includes('Finished')", timeout=300)
        log0 = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-log').textContent")
        f2, p2 = S['funders'][102], S['patients'][202]
        check('a failed move is put back: funder invoice as it was, same dates', sorted((l['amount'], l['date']) for l in f2['lines']) == [(6000, '02-Oct-2026'), (6000, '09-Oct-2026'), (6000, '16-Oct-2026')], f2['lines'])
        check('a failed move is put back: patient rebate as it was, nothing waiting, Issued again',
              [l['rebate'] for l in p2['lines']] == [6000, 6000, 6000] and not p2['pending'] and f2['status'] == 'issued', (p2, f2['status']))
        tk = S['tasks'].get(102, [])
        check('says it was put back, and a task for CH on the funder invoice', 'Everything on UPC-40002 was put back as it was' in log0 and len(tk) == 1
              and tk[0].get('form[title]') == 'Remittance stopped on UPC-40002: check it' and tk[0].get('form[linkPrGs][]') == '31' and 'put back as it was' in str(tk[0].get('form[comment]')), (log0[-600:], tk))
        check('no excess task when the move failed', 202 not in S['tasks'], S['tasks'])
        S['tasks'].clear(); S['statuses'] = []; S['linedates'] = 0
        # Retry (CH, 9 Dec 2026): once it's put right in Halaxy, everything is checked again without reading the PDF again,
        # and what is left can be applied
        btns = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] .upc-rem-apply button')].map(b => b.textContent + (b.disabled ? ' (off)' : ''))")
        check('after a run: Retry offered', btns == ['Retry'], btns)
        await pg.evaluate("document.querySelector('[data-upc-remittances] [data-act=retry]').click()")
        await until(pg, "/Checked again/.test((document.querySelector('[data-upc-remittances] .upc-log') || {}).textContent || '') && document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr').length === 3 && !document.querySelector('[data-upc-remittances] [data-act=apply]').disabled", timeout=60)
        rows = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        check('retried: the failed excess offered again, the rest as before', 'Excess' in rows[1] and 'UPC-40002' in rows[1] and len(rows) == 3, rows)
        await pg.wait_for_timeout(300)

        # Apply
        S['log'].clear()
        await pg.evaluate("document.querySelector('[data-upc-remittances]').querySelector('[data-act=apply]').click()")
        dlg = await pg.evaluate("document.querySelector('[data-upc-remit-confirm]').textContent")
        check('asks before changing anything', 'Patients will owe £ 36.00' in dlg and 'UPC-40002: 02-Oct-2026 £ 60.00 to £ 24.00' in dlg, dlg)
        await pg.evaluate("document.querySelector('[data-upc-remit-confirm] [data-a=yes]').click()")
        # While it works: a progress bar and one line, no table and no step list (CH, 13 Nov 2026)
        await until(pg, "!!document.querySelector('[data-upc-remittances] .upc-run .progress')", timeout=30)
        mid = await pg.evaluate("""({ table: !!document.querySelector('[data-upc-remittances] .upc-rem-results tbody'), now: (document.querySelector('[data-upc-remittances] .upc-run-now') || {}).textContent,
            logShown: !!document.querySelector('[data-upc-remittances] details.upc-run-log[open]') })""")
        check('while working: a progress bar and the current step, no table, log closed', not mid['table'] and mid['now'] and not mid['logShown'], mid)
        await until(pg, "(document.querySelector('[data-upc-remittances]').querySelector('.upc-log') || {}).textContent && document.querySelector('[data-upc-remittances]').querySelector('.upc-log').textContent.includes('Finished')", timeout=300)
        end = await pg.evaluate("""({ bar: !!document.querySelector('[data-upc-remittances] .upc-run .progress'), table: !!document.querySelector('[data-upc-remittances] .upc-rem-results tbody'),
            btn: (document.querySelector('[data-upc-remittances] details.upc-run-log > summary') || {}).textContent, open: !!document.querySelector('[data-upc-remittances] details.upc-run-log[open]') })""")
        check('when finished: the results, and the steps behind View log', not end['bar'] and end['table'] and (end['btn'] or '').startswith('View log (') and not end['open'], end)
        await pg.click('[data-upc-remittances] details.upc-run-log > summary')
        shown = await pg.evaluate("document.querySelector('[data-upc-remittances] details.upc-run-log .upc-log').innerText")
        check('View log shows every step', 'UPC-40002:' in shown and 'Finished' in shown, shown[-300:])
        f2 = S['funders'][102]
        amounts = sorted(l['amount'] for l in f2['lines'])
        check('funder invoice now totals what the insurer paid', sum(amounts) == 14400 and amounts == [2400, 6000, 6000], amounts)
        check('patient line rebate lowered, found despite Halaxy\'s date slip', [l['rebate'] for l in S['patients'][202]['lines'] if l['date'] == '01-Oct-2026'] == [2400])
        newl = [l for l in S['funders'][102]['lines'] if l['amount'] == 2400]
        check('re-billed funder line dated as the patient fee (Halaxy\'s slip corrected)', [l['date'] for l in newl] == ['01-Oct-2026'] and S.get('linedates') == 1, newl)
        check('nothing left waiting to bill', not S['patients'][202]['pending'])
        check('an Issued funder invoice is set to Active for the change and marked Issued again', S['statuses'] == [(102, ''), (102, 'issued')] and S['funders'][102]['status'] == 'issued', S['statuses'])
        tk = S['tasks'].get(202, [])
        today = datetime.date.today().strftime('%d-%b-%Y')
        t0 = tk[0] if tk else {}
        check('task added on the patient invoice to bill the excess', len(tk) == 1 and str(t0.get('form[title]', '')).startswith('Bill excess: UPC-30002 (WPA remittance 2026-10-08'), tk)
        check('task assigned to CH, due today, medium priority', t0.get('form[linkPrGs][]') == '31' and t0.get('form[displayDueDate]') == today and t0.get('form[priority]') == '2' and t0.get('form[actionerType]') == '1', t0)
        check('task comment says what moved and what the patient owes', 'Moved to the patient: 01-Oct-2026 £ 36.00 (WPA paid £ 24.00)' in str(t0.get('form[comment]')) and 'Patient owes' in str(t0.get('form[comment]')), t0.get('form[comment]'))
        check('no tasks on invoices without an excess', sorted(S['tasks']) == [202], sorted(S['tasks']))
        check('other invoices untouched', [l['amount'] for l in S['funders'][101]['lines']] == [6000] and [l['amount'] for l in S['funders'][103]['lines']] == [6000])
        atts = {k: v for k, v in S['attachments'].items()}
        check('remittance attached to every matched invoice', sorted(atts) == [101, 102, 103] and all(len(v) == 1 for v in atts.values()), atts)
        check('attached as Payment, named by insurer, date and total', all(a['category'] == '2' and a['title'] == 'WPA remittance 2026-10-08 £ 254.00' for v in atts.values() for a in v), atts)
        check('billed is what the insurer was billed, not the invoice after the move', any('this invoice billed £ 180.00, paid £ 144.00' in a['comments'] for a in S['attachments'].get(102, [])), S['attachments'].get(102))
        check('comment for Bank statement: reference, payment date, remittance total, invoice count, billed and paid on this invoice, every invoice on it', all(re.fullmatch(r'(Insurer reference \S+; p|P)ayment date \d\d-[A-Z][a-z]{2}-\d{4}; remittance total £ \d+\.\d\d over 3 invoices; this invoice billed £ \d+\.\d\d, paid £ \d+\.\d\d; invoices (UPC-\d+, ){2}UPC-\d+', a['comments']) for v in atts.values() for a in v), atts)
        check('no payment recorded', not any(m == 'PAYMENT' for _, m, _ in S['log']))
        of = S.get('orgfiles', [])
        check('filed once on the insurer\'s profile: its name, the whole remittance in the comment, then its history', len(of) == 1 and of[0]['title'] == 'WPA remittance 2026-10-08 £ 254.00'
              and re.search(r'; read \d\d-[A-Z][a-z]{2}-\d{4}', of[0]['comments']) and 'excess moved UPC-40002 to UPC-30002' in of[0]['comments']
              and 'Payment date 08-Oct-2026; remittance total £ 254.00 over 3 invoices; invoices UPC-40001, UPC-40002, UPC-40003; paid UPC-40001 £ 60.00, UPC-40002 £ 144.00, UPC-40003 £ 50.00' in of[0]['comments'] and of[0]['bytes'] == pdfs['wpa'].read_bytes(), of)
        check('a provider shortfall still on UPC-40003: no deposit looked for, a task to apply it by hand', 'No deposit applied: UPC-40003 shows £ 60.00 outstanding, not £ 50.00' in shown
              and [t.get('form[title]') for t in S.get('orgtasks', [])] == ['Remittance WPA remittance 2026-10-08 £ 254.00: apply the payment by hand'] and not S.get('allocs'), (shown[-500:], S.get('orgtasks')))
        api = await pg.evaluate('window.__upcReqAt')
        gaps = [(b[0] - a[0], a[1], b[1]) for a, b in zip(api, api[1:])]
        check('requests are paced (300 ms apart, to the nearest 10 ms)', len(gaps) > 20 and min(gaps)[0] >= 290, min(gaps) if gaps else None)
        status = await pg.evaluate("[...document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr')][1].innerText")
        check('result shown as excess moved', 'Excess moved' in status, status)
        btn = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] .upc-rem-apply button')].map(b => b.dataset.act)")
        check('nothing can be applied twice from the same reading: only Retry, which checks everything again first', btn == ['retry'], btn)

        # The same remittance again: everything now paid in full, so the button only attaches, and skips invoices that already have it.
        # The shortfall has been written off by hand and the money is in the bank (a deposit on the profile from Bank
        # statement): it is applied, after asking, and every copy says so
        S['funders'][103]['lines'][0]['amount'] = 5000
        S['deps'] = [{'id': 801, 'iso': '2026-10-10T00:00:00', 'date': '10-Oct-2026', 'amount': 25400, 'balance': 25400, 'note': 'WPA, bank 10-Oct-2026, ref WPA, Starling statement 01-Oct-2026 to 31-Oct-2026'},
                     {'id': 802, 'iso': '2026-06-10T00:00:00', 'date': '10-Jun-2026', 'amount': 25400, 'balance': 25400, 'note': 'WPA, bank 10-Jun-2026'}]   # months before: not this one
        await pg.set_input_files('[data-upc-remittances] input[type=file]', str(pdfs['wpa']))
        await until(pg, "document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr').length === 3 && !document.querySelector('[data-upc-remittances] [data-act=apply]').disabled", timeout=60)
        label = await pg.evaluate("document.querySelector('[data-upc-remittances] [data-act=apply]').textContent")
        check('with nothing to fix, the button applies the payment', label == 'Apply payment', label)
        again = await pg.evaluate("[...document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        check('read again after its excess was moved: excess moved, to whom, not "no excess" (CH, 11 Dec 2026)', 'Excess moved' in again[1] and 'UPC-30002' in again[1] and 'No excess' in again[0], again)
        await pg.evaluate("document.querySelector('[data-upc-remittances] [data-act=apply]').click()")
        await until(pg, "!!document.querySelector('[data-upc-remit-confirm]')", timeout=120)
        conf = await pg.evaluate("document.querySelector('[data-upc-remit-confirm]').textContent")
        check('asks before applying the deposit, saying what and where', 'Apply the Payment?' in conf and '(bank 10-Oct-2026)' in conf and 'UPC-40003 £ 50.00' in conf, conf)
        await pg.evaluate("document.querySelector('[data-upc-remit-confirm] [data-a=yes]').click()")
        await until(pg, "(document.querySelector('[data-upc-remittances] .upc-log') || {}).textContent && document.querySelector('[data-upc-remittances] .upc-log').textContent.includes('Finished')", timeout=120)
        log2 = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-log').textContent")
        check('no duplicate attachments', all(len(v) == 1 for v in S['attachments'].values()) and log2.count('already attached') == 3, (S['attachments'], log2))
        check('the deposit from the bank applied to the three invoices; the old one left', S.get('allocs') == [(801, [101, 102, 103])] and S['deps'][1]['balance'] == 25400 and 'Applied the deposit to UPC-40001, UPC-40002, UPC-40003' in log2, (S.get('allocs'), log2[-600:]))
        note = 'deposit £ 254.00 from the bank 10-Oct-2026, applied '
        check('every copy says which deposit paid it: each invoice and the profile', all(note in a['comments'] for v in S['attachments'].values() for a in v) and len(S['orgfiles']) == 1 and note in S['orgfiles'][0]['comments'], (S['attachments'], S['orgfiles']))
        check('still no payment recorded straight onto an invoice', not any(m == 'PAYMENT' for _, m, _ in S['log']))
        S['funders'][103]['lines'][0]['amount'] = 6000
        S['paid'] = {}   # the rest of the test works on unpaid invoices

        # Re-uploading after the excess was moved (CH, 13 Nov 2026): said plainly, whatever the split; part moved by
        # hand, or more than the excess: not changed, check by hand
        rows = await pg.evaluate("[...document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        r2 = next((r for r in rows if 'UPC-40002' in r), '')
        check('excess already moved: says so, nothing to move', 'Excess moved' in r2 and 'Excess £ 36.00 moved' in r2, rows)
        lines102 = S['funders'][102]['lines']
        keep = [l['amount'] for l in lines102]
        for l in lines102:
            l['amount'] = 6000
        lines102[-1]['amount'] = 4800   # £ 12.00 of the £ 36.00 moved, on a different fee
        await pg.set_input_files('[data-upc-remittances] input[type=file]', str(pdfs['wpa']))
        await until(pg, "/Part of the excess/.test((document.querySelector('[data-upc-remittances] .upc-rem-results tbody') || {}).innerText || '') && !document.querySelector('[data-upc-remittances] [data-act=apply]').disabled", timeout=60)
        rows = await pg.evaluate("[...document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        r2 = next((r for r in rows if 'UPC-40002' in r), '')
        check('part of the excess moved by hand: says how much is left, not changed', 'Part of the excess is already moved: £ 12.00 of £ 36.00, so £ 24.00 is still on UPC-40002' in r2, rows)
        for l, a in zip(lines102, keep):
            l['amount'] = a

        # Re-uploading where the remittance was attached by hand without details (CH, 13 Nov 2026): the same file gets
        # the full details in place; a different file under the same name is left alone, this one attached as well, and a
        # task to check it; an invoice without it gets it
        wpa_bytes = pdfs['wpa'].read_bytes()
        S['current_pdf'] = wpa_bytes
        rdate = re.search(r'\d{4}-\d\d-\d\d', S['attachments'][101][0]['title']).group(0)
        S['attachments'] = {101: [{'id': 401, 'title': rdate + '.pdf', 'category': '2', 'comments': '', 'bytes': wpa_bytes}],
                            102: [{'id': 402, 'title': rdate + '.pdf', 'category': '2', 'comments': '', 'bytes': b'%PDF-1.4 some other document'}]}
        S['tasks'].pop(102, None)
        await pg.set_input_files('[data-upc-remittances] input[type=file]', str(pdfs['wpa']))
        await until(pg, "(document.querySelector('[data-upc-remittances] .upc-log') || {}).textContent && document.querySelector('[data-upc-remittances] .upc-log').textContent.includes('Checked and filed')", timeout=180)
        log3 = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-log').textContent")
        a1, a2 = S['attachments'][101], S['attachments'][102]
        check('same file attached by hand: details added in place, no second copy', len(a1) == 1 and a1[0]['title'].startswith('WPA remittance ' + rdate) and 'payment date' in a1[0]['comments'].lower()
              and 'invoices UPC-' in a1[0]['comments'] and 'Added the full details to the remittance already attached to UPC-40001' in log3, (a1, log3[-800:]))
        check('a different file under the same name: left alone, this one attached as well, with details',
              len(a2) == 2 and a2[0]['bytes'] == b'%PDF-1.4 some other document' and a2[0]['comments'] == '' and 'invoices UPC-' in a2[1]['comments'] and 'already has a different file' in log3, (a2, log3[-800:]))
        tk = S['tasks'].get(102, [])
        check('and a task for CH to check the other file', len(tk) == 1 and tk[0].get('form[title]') == 'Check the remittance attached to UPC-40002', tk)
        check('an invoice without it gets it attached', len(S['attachments'].get(103, [])) == 1, S['attachments'].get(103))

        # "Check remittance" on a funder invoice: opens Remittances with the attached file
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/101')
        await until(pg, "!!document.querySelector('.upc-remit-check')", timeout=30)
        await pg.click('.upc-remit-check')
        await until(pg, "!!document.querySelector('[data-upc-remittances]') && document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr').length === 3", timeout=120)
        rows = await pg.evaluate("[...document.querySelector('[data-upc-remittances]').querySelectorAll('.upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' '))")
        check('Check remittance opens the attached remittance and matches it', any('UPC-40002' in r and 'Excess moved' in r for r in rows), rows)
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-remittances')
        await pg.wait_for_selector('[data-upc-remittances] input[type=file]', state='attached', timeout=30000)

        # The insurer invoice's last fee (live, 9 Dec 2026: Halaxy deleted UPC-38240 when its only fee was taken off): a £0.00
        # holding fee (SF-FU-30, CH) keeps the invoice while the fee is moved, then comes off
        S['funders'][106] = {'id': 106, 'number': 'UPC-40006', 'status': 'issued', 'lines': [{'lineId': 1061, 'pid': 206, 'plineId': 2061, 'date': '06-Oct-2026', 'item': 'PHY', 'amount': 6000}]}
        S['patients'][206] = {'id': 206, 'number': 'UPC-30006', 'pending': [], 'lines': [{'lineId': 2061, 'date': '06-Oct-2026', 'item': 'PHY', 'fee': 6000, 'rebate': 6000}]}
        one = await run(pg, """(async () => { const log = []; try { const f = await UPC.invoice.fetch('106'); const plan = await UPC.rebate.plan('106', f.lines[0].lineId, 2400);
            await UPC.rebate.apply(plan, (t) => log.push(t)); return { ok: true, log }; } catch (e) { return { m: e.message, undone: e.undone, log }; } })()""")
        f6, p6 = S['funders'][106], S['patients'][206]
        check('last fee on an insurer invoice: moved with a £0.00 holding fee, which comes off at the end', one.get('ok') and not f6.get('gone') and S.get('holds') == 1
              and [(l['pid'], l['amount']) for l in f6['lines']] == [(206, 2400)] and [l['rebate'] for l in p6['lines']] == [2400] and not p6['pending'] and f6['status'] == 'issued'
              and any('holding fee (SF-FU-30)' in t for t in one['log']), (one, f6, p6))
        # A failure part way: put back as it was, holding fee off again, the invoice kept
        S['failClaimOnce'] = True
        two = await run(pg, """(async () => { try { const f = await UPC.invoice.fetch('106'); const plan = await UPC.rebate.plan('106', f.lines[0].lineId, 1000);
            await UPC.rebate.apply(plan); return { ok: true }; } catch (e) { return { m: e.message, undone: e.undone }; } })()""")
        check('last fee, re-billing refused: everything put back and the holding fee taken off', two.get('undone') is True and 'Everything was put back' in two.get('m', '')
              and [(l['pid'], l['amount']) for l in f6['lines']] == [(206, 2400)] and [l['rebate'] for l in p6['lines']] == [2400] and not p6['pending'] and S.get('holds') == 2, (two, f6, p6))

        # The insurer paid nothing for a fee: it stays on the funder invoice at £0.00, never removed (CH, 9 Nov 2026)
        res = await run(pg, """(async () => { try { const f = await UPC.invoice.fetch('103'); const l = f.lines[0];
            const plan = await UPC.rebate.plan('103', l.lineId, 0); await UPC.rebate.apply(plan); return 'ok'; } catch (e) { return e.message; } })()""")
        f3, p3 = S['funders'][103]['lines'], S['patients'][203]
        check('fee the insurer paid nothing for stays on the funder invoice at £0.00, correctly dated',
              res == 'ok' and [l['amount'] for l in f3] == [0] and [l['date'] for l in f3] == ['02-Oct-2026'], (res, f3))
        check('patient owes the fee, nothing left waiting to bill', not p3['pending'] and [l['rebate'] for l in p3['lines']] == [0], p3)
        # A move that fails part way is put back as it was, at either stage (CH, 12 Nov 2026)
        S['funders'][104] = {'id': 104, 'number': 'UPC-40004', 'lines': [{'lineId': 1041, 'pid': 204, 'plineId': 2041, 'date': '02-Oct-2026', 'item': 'PHY', 'amount': 6000},
                                                                        {'lineId': 1049, 'pid': 299, 'plineId': 2999, 'date': '02-Oct-2026', 'item': 'PHY', 'amount': 4000}], 'status': ''}
        S['patients'][299] = {'id': 299, 'number': 'UPC-30099', 'lines': [{'lineId': 2999, 'date': '02-Oct-2026', 'item': 'PHY', 'fee': 4000, 'rebate': 4000}], 'pending': []}
        S['patients'][204] = {'id': 204, 'number': 'UPC-30004', 'lines': [{'lineId': 2041, 'date': '02-Oct-2026', 'item': 'PHY', 'fee': 6000, 'rebate': 6000}], 'pending': []}
        f4, p4 = S['funders'][104], S['patients'][204]
        as_was = lambda: [(l['amount'], l['date']) for l in f4['lines'] if l['pid'] == 204] == [(6000, '02-Oct-2026')] and [l['rebate'] for l in p4['lines']] == [6000] and not p4['pending']
        move = """(to) => UPC.invoice.fetch('104').then((f) => UPC.rebate.plan('104', f.lines[0].lineId, to)).then((plan) => UPC.rebate.apply(plan))
            .then((r) => ({ ok: true, newLineId: r.newLineId }), (e) => ({ ok: false, message: e.message, undone: e.undone }))"""
        S['failClaimOnce'] = True
        r = await run(pg, move, 2400)
        check('re-billing refused: rebate put back, fee billed back to the funder on its own date', not r['ok'] and r['undone'] is True and 'Everything was put back as it was' in r['message'] and as_was(), (r, f4, p4))
        S['failLineDateOnce'] = True
        r = await run(pg, move, 2400)
        check('date correction refused: re-billed line taken off, rebate put back, original billed back', not r['ok'] and r['undone'] is True and as_was(), (r, f4, p4))
        r = await run(pg, move, 2400)
        back = await run(pg, """(id) => UPC.rebate.plan('104', id, 6000).then((plan) => UPC.rebate.apply(plan)).then(() => 'ok', (e) => e.message)""", r.get('newLineId'))
        check('a finished move can be moved back by its new line (as Remittances does when a later fee fails)', r['ok'] and back == 'ok' and as_was(), (r, back, f4, p4))

        posts = S.get('task_posts', 0)
        again = await run(pg, """(async () => { const t = await (await fetch('/a/pr/555/task/invoice/202/list-data')).json();
            return UPC.tasks.addToInvoice('202', { title: t[0].title, assignee: 'Carl Healy', priority: 2, due: '09-Nov-2026', comment: 'x' }); })()""")
        check('the same task is not added twice', again is False and S.get('task_posts') == posts and len(S['tasks'][202]) == 1, (again, S.get('task_posts'), posts))

        # A move that stopped part way (taken off an Issued funder invoice, rebate changed, not billed back): seen,
        # finished, then nothing more to do
        f1, p1 = S['funders'][101], S['patients'][201]
        f1['status'] = 'issued'
        # (a second fee on the same invoice, still in place, as on UPC-38023)
        p1['lines'].append({'lineId': 990, 'date': '08-Oct-2026', 'item': 'PHY', 'fee': 6000, 'rebate': 6000})
        f1['lines'].append({'lineId': 991, 'pid': 201, 'plineId': 990, 'date': '08-Oct-2026', 'item': 'PHY', 'amount': 6000})
        gone = f1['lines'].pop(0)
        p1['lines'][0]['rebate'] = 4000
        p1['pending'].append({'amount': 4000, 'plineId': gone['plineId'], 'date': gone['date'], 'fid': 101})
        S['statuses'] = []
        item = {'invoice': 'UPC-40001', 'claimed': 12000, 'paid': 10000, 'insurerTotal': 10000, 'patientShare': 2000, 'reason': 'excess', 'dates': ['2026-10-01', '2026-10-08'],
                'ranges': [{'from': '2026-10-01', 'to': '2026-10-01', 'invoiced': 6000, 'paid': 4000}, {'from': '2026-10-08', 'to': '2026-10-08', 'invoiced': 6000, 'paid': 6000}]}
        r1 = await run(pg, "(item) => upcRemittances.matchItem(item).then((r) => ({ status: r.status, message: r.message, resume: r.resume }))", item)
        check('part-way move found: finish it', r1['status'] == 'resume' and 'UPC-30001' in r1['message'] and r1['resume'][0]['amount'] == 4000, r1)
        fin = await run(pg, "UPC.rebate.resume('101', '201', { from: '2026-10-01', to: '2026-10-01' }).then((r) => r, (e) => e.message)")
        check('finished: billed back to the same Issued invoice, its own date, Issued again, nothing waiting',
              isinstance(fin, dict) and sorted((l['amount'], l['date']) for l in f1['lines']) == [(4000, '01-Oct-2026'), (6000, '08-Oct-2026')] and not p1['pending'] and S['statuses'] == [(101, ''), (101, 'issued')] and f1['status'] == 'issued', (fin, f1, S['statuses']))
        r2 = await run(pg, "(item) => upcRemittances.matchItem(item).then((r) => ({ status: r.status, message: r.message }))", item)
        check('checked again: already what the insurer paid, nothing more to do', r2['status'] == 'ok', r2)

        # Reading the other layouts
        async def read(name):
            import base64
            b64 = base64.b64encode(pdfs[name].read_bytes()).decode()
            return await pg.evaluate("""async (b64) => {
                const f = new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'r.pdf', { type: 'application/pdf' });
                const read = await upcRemittances.readPdf(f);
                const r = upcRemittances.understand(read.words);
                return { scanned: read.scanned, insurer: r.insurer, date: r.date, checks: r.checks, notes: r.notes, items: r.items };
            }""", b64)

        b = await read('bupa')
        inv = {i['invoice']: i for i in b['items']}
        check('Bupa: wrapped invoice numbers joined', sorted(inv) == ['UPC-40011', 'UPC-40012', 'UPC-40013'], sorted(inv))
        t = inv.get('UPC-40013', {})
        check('Bupa: one invoice over three rows read as one, amounts added', (t.get('claimed'), t.get('insurerTotal'), t.get('patientShare'), t.get('reason'), len(t.get('ranges') or [])) == (17000, 13600, 3400, 'excess', 3) and 'appears more than once' not in ' '.join(b['notes']), (t, b['notes']))
        prop = await pg.evaluate("""(item) => upcRemittances.proposeLines({ number: 'UPC-40013', lines: [
            { lineId: 'a', date: '25-Sep-2026', amount: 5000 }, { lineId: 'b', date: '02-Oct-2026', amount: 4000 }, { lineId: 'c', date: '10-Oct-2026', amount: 4000 },
            { lineId: 'd', date: '16-Oct-2026', amount: 4000 }] }, item, 3400)""", t)
        prop2 = await pg.evaluate("""(item) => upcRemittances.proposeLines({ number: 'UPC-40013', lines: [
            { lineId: 'a', date: '25-Sep-2026', amount: 4000 }, { lineId: 'b', date: '02-Oct-2026', amount: 4000 }, { lineId: 'c', date: '10-Oct-2026', amount: 4000 },
            { lineId: 'd', date: '16-Oct-2026', amount: 4000 }] }, item, 2400)""", t)
        check('Bupa: a row already moved (finished part-way run) is left alone, the rest proposed', [(c['lineId'], c['to']) for c in prop2.get('changes', [])] == [('b', 3200), ('c', 3200), ('d', 3200)], prop2)
        check('Bupa: each row\'s shortfall goes on the fees in its dates (Halaxy\'s a day out allowed)', [(c['lineId'], c['to']) for c in prop.get('changes', [])] == [('a', 4000), ('b', 3200), ('c', 3200), ('d', 3200)], prop)
        check('Bupa: excess read with its note', inv.get('UPC-40011', {}).get('patientShare') == 4000 and inv['UPC-40011']['reason'] == 'excess' and inv['UPC-40011']['dates'] == ['2026-09-10', '2026-09-24'], inv.get('UPC-40011'))
        check('Bupa: a typed remittance whose last page holds only a footer is typed, not scanned (CH, 15 Dec 2026)', b['scanned'] == 0, b['scanned'])
        async def typed(name):
            import base64
            b64 = base64.b64encode(pdfs[name].read_bytes()).decode()
            return await pg.evaluate("(b64) => upcRemittances.hasText(new File([Uint8Array.from(atob(b64), c => c.charCodeAt(0))], 'r.pdf', { type: 'application/pdf' }))", b64)
        check('checking again looks at the PDF: the Bupa one is typed, a scanned AXA one is not (CH, 15 Dec 2026)', await typed('bupa') is True and await typed('axa') is False)
        check('Bupa: totals cross-check', b['checks']['paidRead'] == b['checks']['paidTotal'] == 27600 and not b['notes'], b)

        a = await read('axa')
        inv = {i['invoice']: i for i in a['items']}
        check('AXA (scanned): read by text recognition', a['scanned'] == 1 and a['insurer'] == 'AXA')
        check('AXA: amounts and member contribution', inv.get('UPC-40021', {}).get('paid') == 3000 and inv['UPC-40021']['reason'] == 'excess' and inv.get('UPC-40022', {}).get('paid') == 12000 and inv['UPC-40022']['reason'] is None, inv)
        check('AXA: totals cross-check', a['checks']['paidRead'] == a['checks']['paidTotal'] == 15000, a['checks'])
        # As text recognition read a live AXA remittance (13 Nov 2026): "UPGC" for UPC, joined onto the explanation's row
        mis = await pg.evaluate("""() => { const W = (y, t) => t.split(' ').map((x, k) => ({ page: 1, x0: 40 + k * 40, x1: 75 + k * 40, y0: y, y1: y + 10, text: x }));
            const words = [...W(10, 'AXA Health'), ...W(30, 'Date 04.08.2026'), ...W(45, 'Document 1900000002'),
              ...W(100, 'PATIENT FIVE 1000003C F13/03 70.00'), ...W(115, 'We UPGC-40023 have been unable to pay this claim in full, because of a member contribution.'),
              ...W(130, 'has been asked to send the payment to you directly'), ...W(160, 'PATIENT SIX 1000004D F14/04 : 160.00 ]'), ...W(175, ': UPC-40024 FS'), ...W(200, 'Total GBP 230.00')];
            const r = upcRemittances.understand(words); return r.items.map((i) => [i.invoice, i.paid, i.reason]); }""")
        check('AXA misread "UPGC" on the explanation\'s row: both invoices, member contribution kept', mis == [['UPC-40023', 7000, 'excess'], ['UPC-40024', 16000, None]], mis)

        v = await read('aviva')
        it = v['items'][0] if v['items'] else {}
        check('Aviva (scanned): invoice and totals', it.get('invoice') == 'UPC-40031' and it.get('claimed') == 14500 and it.get('paid') == 9000 and it.get('reason') == 'excess', it)
        lines = [(l['date'], l['invoiced'], l['paid'], l['deduction']) for l in it.get('lines', [])]
        check('Aviva: per-line paid and deductions in the right columns', lines == [('2026-09-05', 5500, 5500, None), ('2026-09-12', 4500, 0, 4500), ('2026-09-19', 4500, 3500, 1000)], lines)
        v = await read('aviva_provider')
        got = [(i['invoice'], i['claimed'], i['paid'], i['patientShare'], i['reason']) for i in v['items']]
        check('Aviva provider statement (scanned): each invoice, its claim, liability and payment, and the total (CH, 16 Dec 2026)',
              got == [('UPC-40041', 4500, 4500, 0, None), ('UPC-40042', 9000, 6500, 2500, 'excess')] and v.get('insurer') == 'Aviva' and v.get('date') == '2026-12-03'
              and (v.get('checks') or {}).get('paidTotal') == 11000 and not v.get('notes'), (got, v.get('insurer'), v.get('date'), v.get('checks'), v.get('notes')))
        # Layouts no reader knows (CH, 16 Dec 2026: "ad-hoc remittances"): the general reader, from invented words
        gen = await pg.evaluate("""() => {
            const W = (lines) => lines.flatMap(([y, cells]) => cells.map(([x, t]) => ({ text: t, x0: x, x1: x + t.length * 5, y0: y, y1: y + 9, page: 1 })));
            const head = [[40, 'Invoice'], [140, 'Treatment'], [230, 'Amount'], [300, 'Member'], [370, 'Amount']];
            const head2 = [[40, 'No'], [140, 'date'], [230, 'charged'], [300, 'excess'], [370, 'paid']];
            const a = upcRemittances.understand(W([[20, [[40, 'Example'], [90, 'Health'], [150, 'Payment'], [200, 'advice']]],
              [40, [[40, 'Payment'], [85, 'date'], [120, '14/12/2026']]], [55, [[40, 'Payment'], [85, 'reference'], [140, 'PX88812']]],
              [90, head], [100, head2],
              [120, [[40, 'UPC-40051'], [140, '01/12/2026'], [230, '60.00'], [300, '0.00'], [370, '60.00']]],
              [135, [[40, 'UPC-40052'], [140, '03/12/2026'], [230, '80.00'], [300, '20.00'], [370, '60.00']]],
              [160, [[40, 'Total'], [230, '140.00'], [300, '20.00'], [370, '120.00']]]]));
            const b = upcRemittances.understand(W([[20, [[40, 'Bupa'], [80, 'payment'], [130, 'summary']]],
              [60, [[40, 'UPC-40053'], [200, '55.00'], [260, '45.00']]], [80, [[40, 'Total'], [260, '45.00']]]]));
            const pick = (r) => ({ insurer: r.insurer, generic: !!r.generic, date: r.date, ref: r.reference || null, checks: r.checks, first: (r.notes || [])[0] || '',
              items: r.items.map((i) => [i.invoice, i.claimed, i.paid, i.patientShare, i.reason]) });
            return [pick(a), pick(b)];
        }""")
        a, b2 = gen
        check('general reader: an unknown layout read by its column headings (claim, excess, paid), date, reference and total',
              a['generic'] and a['insurer'] is None and a['date'] == '2026-12-14' and a['ref'] == 'PX88812'
              and a['items'] == [['UPC-40051', 6000, 6000, 0, None], ['UPC-40052', 8000, 6000, 2000, 'excess']]
              and a['checks'] == {'paidRead': 12000, 'paidTotal': 12000} and a['first'].startswith('Not a layout Remittances knows'), a)
        check('general reader: a known insurer\'s new layout with no headings: first amount the claim, last what was paid',
              b2['generic'] and b2['insurer'] == 'Bupa' and b2['items'] == [['UPC-40053', 5500, 4500, None, 'other']] and b2['checks']['paidTotal'] == 4500, b2)
        prop = await pg.evaluate("""(item) => upcRemittances.proposeLines({ number: 'UPC-40031', lines: [
            { lineId: '1', date: '05-Sep-2026', amount: 5500 }, { lineId: '2', date: '12-Sep-2026', amount: 4500 }, { lineId: '3', date: '19-Sep-2026', amount: 4500 }] }, item, 5500)""", it)
        check('Aviva: changes follow the per-line deductions', [(c['lineId'], c['to']) for c in prop.get('changes', [])] == [('2', 0), ('3', 3500)], prop)

        # Correcting a scanned remittance by hand: per-line amounts (Aviva) and a single amount (AXA)
        unit = await pg.evaluate("""(item) => { const it = JSON.parse(JSON.stringify(item)); upcRemittances.correctItem(it, { lines: [5500, 0, 3000] });
            return { paid: it.paid, share: it.patientShare, reason: it.reason, ded: it.lines.map((l) => l.deduction) }; }""", it)
        check('scanned correction: per-line amounts recompute the deductions and the patient\'s share', unit == {'paid': 8500, 'share': 6000, 'reason': 'excess', 'ded': [None, 4500, 1500]}, unit)
        notes = await pg.evaluate("""() => { const r = { items: [{ paid: 3000 }, { paid: 12800 }], checks: { paidRead: 15800, paidTotal: 15000 }, notes: ['The amounts read add up to £ 158.00 but the remittance total is £ 150.00. Something was misread: check each line by eye.'] };
            r.items[1].paid = 12000; upcRemittances.checkTotals(r); return r.notes; }""")
        check('scanned correction: the totals check clears once the amounts add up', notes == [], notes)

        RS = '[data-upc-remittances]'
        await pg.set_input_files(RS + ' input[type=file]', str(pdfs['aviva']))
        await until(pg, "document.querySelectorAll('[data-upc-remittances] input[data-line]').length === 3", timeout=120)
        vals = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] input[data-line]')].map((i) => i.value)")
        check('scanned remittance: each line\'s amount paid can be corrected', vals == ['55.00', '0.00', '35.00'], vals)
        await pg.fill(RS + ' input[data-line="0:2"]', '3O.00')
        await pg.click(RS + ' [data-act=recheck]')
        msg = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-rem-status').textContent")
        check('a mistyped amount is refused, nothing changed', 'is not an amount' in msg, msg)
        await pg.fill(RS + ' input[data-line="0:2"]', '30.00')
        await pg.press(RS + ' input[data-line="0:2"]', 'Enter')
        await until(pg, "/Checked UPC-40031/.test(document.querySelector('[data-upc-remittances] .upc-rem-status').textContent)", timeout=120)
        after = await pg.evaluate("""({ status: document.querySelector('[data-upc-remittances] .upc-rem-status').textContent,
            notes: [...document.querySelectorAll('[data-upc-remittances] .upc-rem-notes li')].map((l) => l.textContent),
            vals: [...document.querySelectorAll('[data-upc-remittances] input[data-line]')].map((i) => i.value) })""")
        check('changed amount re-checked: totals no longer agree, says so', 'at £ 85.00' in after['status'] and "still don't add up" in after['status']
              and any('The lines add up to £ 85.00 and the total is £ 90.00: correct them from the paper copy' in n for n in after['notes'])
              and not await pg.evaluate("!!document.querySelector('[data-upc-remittances] [data-act=apply]')") and after['vals'] == ['55.00', '0.00', '30.00'], after)
        await pg.fill(RS + ' input[data-line="0:2"]', '35.00')
        await pg.click(RS + ' [data-act=recheck]')
        await until(pg, "/now add up/.test(document.querySelector('[data-upc-remittances] .upc-rem-status').textContent)", timeout=120)
        notes = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] .upc-rem-notes li')].map((l) => l.textContent)")
        check('corrected back: the amounts add up again and the warning goes', not any('add up to' in n for n in notes), notes)

        # A line the reading missed: added by hand from the paper copy, checked in Halaxy, totals checked again (CH, 13 Nov 2026)
        await pg.set_input_files(RS + ' input[type=file]', str(pdfs['axa']))
        await until(pg, "!!document.querySelector('[data-upc-remittances] [data-act=addline]') && document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr').length === 2", timeout=120)
        await pg.fill(RS + ' [data-add=inv]', 'UPC-40021')
        await pg.fill(RS + ' [data-add=paid]', '30.00')
        await pg.click(RS + ' [data-act=addline]')
        msg = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-rem-status').textContent")
        check('adding a line already read is refused', 'already on this remittance' in msg, msg)
        await pg.fill(RS + ' [data-add=inv]', 'UPC-040001')
        await pg.fill(RS + ' [data-add=paid]', '6O.00')
        await pg.click(RS + ' [data-act=addline]')
        msg = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-rem-status').textContent")
        check('a mistyped amount is refused', 'Enter the amount paid' in msg, msg)
        await pg.fill(RS + ' [data-add=paid]', '60.00')
        await pg.press(RS + ' [data-add=paid]', 'Enter')
        await until(pg, "/Added UPC-40001/.test(document.querySelector('[data-upc-remittances] .upc-rem-status').textContent)", timeout=120)
        got = await pg.evaluate("""({ status: document.querySelector('[data-upc-remittances] .upc-rem-status').textContent,
            rows: [...document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' ')),
            head: document.querySelector('[data-upc-remittances] .upc-gap').textContent })""")
        check('the added line is matched in Halaxy and the totals checked again', len(got['rows']) == 3 and 'UPC-40001' in got['rows'][2] and 'Not found' not in got['rows'][2] and 'less' in got['rows'][2]
              and "still don't add up" in got['status'] and '3 invoices read' in got['head'], got)

        # The total misread too (CH, 7 Dec 2026: an AXA remittance for £ 290.00 read as £ 200.00): it can be corrected,
        # and nothing is attached or applied until the lines add up to it
        blocked = await pg.evaluate("[!!document.querySelector('[data-upc-remittances] [data-act=apply]'), (document.querySelector('[data-upc-remittances] input[data-total]') || {}).value]")
        check('lines not adding up to the total: no Attach or Apply, the total can be corrected', blocked == [False, '150.00'], blocked)
        await pg.fill(RS + ' input[data-total]', '21O.00')
        await pg.click(RS + ' [data-act=settotal]')
        msg = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-rem-status').textContent")
        check('a mistyped total is refused', 'is not an amount' in msg, msg)
        await pg.fill(RS + ' input[data-total]', '210.00')
        await pg.press(RS + ' input[data-total]', 'Enter')
        await until(pg, "/Total set to/.test(document.querySelector('[data-upc-remittances] .upc-rem-status').textContent)", timeout=30)
        got = await pg.evaluate("({ status: document.querySelector('[data-upc-remittances] .upc-rem-status').textContent, "
                                "notes: [...document.querySelectorAll('[data-upc-remittances] .upc-rem-notes li')].map((l) => l.textContent), "
                                "btn: (document.querySelector('[data-upc-remittances] [data-act=apply]') || {}).textContent })")
        check('total corrected: the lines add up, the warning goes, Attach is offered', 'Total set to £ 210.00. The amounts now add up' in got['status'] and not any('add up to' in n for n in got['notes'])
              and (got['btn'] or '').startswith('Attach remittance to'), got)

        # Every reading kept (CH, 9 Dec 2026): a scanned one not attached yet is listed too, and View shows it again as read,
        # corrections included, checked again in Halaxy, with its earlier runs
        for _ in range(60):   # the correction is kept in the background: finished before leaving the page
            if any('Remittance readings' in n['html'] and '210.00' in n['html'] for n in S.get('notes', [])):
                break
            await idle(pg, 500)
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/101')
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-remittances')
        axa_row = "[...document.querySelectorAll('.upc-rem-list table[data-upc-list] > tbody > tr:not([data-upc-detail])')].find(r => r.innerText.includes('AXA'))"
        await until(pg, "!!document.querySelector('[data-upc-remittances] [data-act=check]') && !document.querySelector('[data-upc-remittances] [data-act=check]').disabled", timeout=60)
        await pg.click('[data-upc-remittances] [data-act=check]')
        await until(pg, "!!(%s)" % axa_row, timeout=60)
        lr = await pg.evaluate("(() => { const r = %s; return { text: r.innerText.replace(/\\s+/g, ' '), view: !!r.querySelector('[data-act=view]') }; })()" % axa_row)
        check('a scanned remittance not attached yet stays in the list, with View', lr['view'] and 'AXA' in lr['text'], lr)
        readnote = next((n['html'] for n in S.get('notes', []) if 'UPC shared list: Remittance readings' in n['html']), '')
        check('the readings are shared in an Admin Note, each with what was read', 'UPC-40001' in readnote and 'AXA' in readnote and '&quot;remit&quot;:null' not in readnote, readnote[:300])
        # View: carries on where it was left, from the reading kept, asking Halaxy nothing (CH, 10 Dec 2026: "as if it had
        # been just uploaded"); Retry checks it again
        S['log'] = []
        await pg.evaluate("(%s).querySelector('[data-act=view]').click()" % axa_row)
        await until(pg, "document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr').length === 3 && !!document.querySelector('[data-upc-remittances] [data-act=retry]')", timeout=60)
        snap = await pg.evaluate("""({ rows: [...document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' ')),
            text: document.querySelector('[data-upc-remittances] .upc-rem-apply').innerText.replace(/\\s+/g, ' '),
            fix: !!document.querySelector('[data-upc-remittances] [data-act=recheck]') })""")
        asked = [x for x in S['log'] if '/invoice/' in x[2] and 'communication-log' not in x[2]]
        check('View: the rows as they were left, ready to act on, with when; no invoice asked of Halaxy', 'UPC-40001' in snap['rows'][2] and 'As at ' in snap['text'] and snap['fix'] and not asked, (snap, asked[:5]))
        await pg.click('[data-upc-remittances] [data-act=retry]')
        await until(pg, "!!document.querySelector('[data-upc-remittances] .upc-rem-runs') && document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr').length === 3 && !!document.querySelector('[data-upc-remittances] [data-act=retry]') && !document.querySelector('[data-upc-remittances] .upc-run .progress')", timeout=120)
        got = await pg.evaluate("""({ rows: [...document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr')].map(r => r.innerText.replace(/\\s+/g, ' ')),
            head: document.querySelector('[data-upc-remittances] .upc-gap').textContent,
            runs: (document.querySelector('[data-upc-remittances] .upc-rem-runs summary') || {}).textContent || '',
            runText: (document.querySelector('[data-upc-remittances] .upc-rem-runs') || {}).textContent || '' })""")
        check('View: shown as read, with the line added by hand, checked again', len(got['rows']) == 3 and 'UPC-40001' in got['rows'][2] and '3 invoices read' in got['head'], got)
        check('View: the earlier runs kept', got['runs'].startswith('Earlier runs (') and 'Checking UPC-' in got['runText'], got)
        for _ in range(60):   # View's own run kept before going on
            rn = next((n['html'] for n in S.get('notes', []) if 'Remittance readings' in n['html']), '')
            if rn.count('Checked again.') >= 1:
                break
            await idle(pg, 500)
        # Attached is what Halaxy shows (CH, 15 Dec 2026): this scanned one attached by hand to every invoice is attached,
        # however it was read, and stays so
        adate = datetime.datetime.strptime(re.search(r'\d\d-[A-Z][a-z]{2}-\d{4}', got['head']).group(0), '%d-%b-%Y').strftime('%Y-%m-%d')   # shown as Halaxy writes dates
        ids = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] .upc-rem-results tbody tr a[href*=\"/invoice/\"]')].map(a => +a.href.match(/invoice\\/(\\d+)/)[1])")
        for i in set(ids):
            S['attachments'].setdefault(i, []).append({'id': 990 + i, 'title': adate + '.pdf', 'category': '2', 'comments': ''})
        await pg.click('[data-upc-remittances] [data-act=retry]')
        await until(pg, "!!document.querySelector('[data-upc-remittances] [data-act=retry]') && !document.querySelector('[data-upc-remittances] [data-act=retry]').disabled", timeout=60)
        btns = await pg.evaluate("[...document.querySelectorAll('[data-upc-remittances] .upc-rem-detail button')].map(b => b.textContent)")
        for _ in range(60):
            regn = next((n['html'] for n in S.get('notes', []) if 'UPC shared list: Remittances' in n['html'] and 'AXA' in n['html']), '')
            if '&quot;unfiled&quot;:false' in regn or '"unfiled":false' in regn:
                break
            await idle(pg, 500)
        check('a scanned remittance already on every invoice counts as attached: not "Not attached", no Attach offered', bool(ids) and not any(b.startswith('Attach remittance') for b in btns)
              and ('&quot;unfiled&quot;:false' in regn or '"unfiled":false' in regn), (ids, btns, regn[:200]))
        for i in set(ids):
            S['attachments'][i] = [x for x in S['attachments'][i] if x['id'] != 990 + i]

        # Another PC (its own storage): a remittance another PC is waiting on for 15 days is checked here (once a day for
        # the clinic), and marked done in the shared note
        # Money not in the bank 10 days on is no longer a task (CH, 11 Dec 2026: tasks are for when something goes wrong):
        # the list says so and counts it (below)
        before = len(S.get('orgtasks', []))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/101')
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-remittances')
        await idle(pg, 3000)
        check('no task for money not yet in the bank', len(S.get('orgtasks', [])) == before, S.get('orgtasks', [])[before:])

        # The list (CH, 7 Dec 2026): each remittance outstanding until its insurer invoices and its patients' excess
        # invoices are paid; excesses to move and deposits ready count for whoever may do them, the rest is waiting
        S['deps'] = [{'id': 811, 'iso': '2026-11-02T00:00:00', 'date': '02-Nov-2026', 'amount': 12000, 'balance': 12000, 'note': 'WPA, bank 02-Nov-2026'}]
        S['unpaid'] = [101, 102, 103, 202]
        rec = lambda key, inv, moved=None, total=6000: {'key': key, 'insurer': 'WPA', 'date': '2026-10-' + key[-2:], 'ref': '', 'total': total, 'org': '601', 'file': '700',
                                                       'inv': inv, 'moved': moved or {}, 'hist': [[0, 'Wendy Pritchard', 'Read']]}
        items = {k: v for k, v in [
            ('A excess 01', rec('A excess 01', [{'n': 'UPC-40001', 'id': '101', 'paid': 2400, 'fix': 3600, 'check': False}])),
            ('B deposit 02', rec('B deposit 02', [{'n': 'UPC-40002', 'id': '102', 'paid': 12000, 'fix': 0, 'check': False}], total=12000)),
            ('C bank 03', dict(rec('C bank 03', [{'n': 'UPC-40003', 'id': '103', 'paid': 6000, 'fix': 0, 'check': False}]), date=time.strftime('%Y-%m-%d', time.localtime(time.time() - 3 * 86400)))),
            ('D patient 04', rec('D patient 04', [{'n': 'UPC-40009', 'id': '109', 'paid': 2400, 'fix': 3600, 'check': False}], {'UPC-40009': [{'n': 'UPC-30002', 'id': '202'}]})),
            ('E paid 05', rec('E paid 05', [{'n': 'UPC-40008', 'id': '108', 'paid': 6000, 'fix': 0, 'check': False}]))]}
        await run(pg, "UPC.sharedResult('Remittances').push(Object.assign(%s, { at: Date.now() }))" % json.dumps({'v': 1, 'checked': 0, 'items': items}))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/101')   # a fresh page (only the # would change otherwise)
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/#upc-remittances')
        await until(pg, "document.querySelectorAll('.upc-rem-list table[data-upc-list] > tbody > tr:not([data-upc-detail])').length === 5 && !document.querySelector('[data-upc-remittances] [data-act=check]').disabled", timeout=60)
        if await pg.evaluate("document.querySelector('.upc-rem-list').innerText.includes('Not checked')"):
            await pg.click('[data-upc-remittances] [data-act=check]')
            await until(pg, "!document.querySelector('.upc-rem-list').innerText.includes('Not checked') && !document.querySelector('[data-upc-remittances] [data-act=check]').disabled", timeout=60)
        got = await pg.evaluate("""[...document.querySelectorAll('.upc-rem-list .card')].map(c => [c.querySelector('h2').textContent,
            [...c.querySelectorAll('table[data-upc-list] > tbody > tr:not([data-upc-detail])')].map(r => r.cells[2].textContent + '|' + r.cells[5].innerText.replace(/\\s+/g, ' '))])""")
        check('for you: excess to move, deposit ready', got[0][0] == 'Needs Action (2)' and got[0][1] == ['|Excess to move UPC-40001 £ 36.00', '|Deposit to apply Deposit of £ 120.00 received'], got)
        check('waiting: money not in the bank, patient owes the excess', got[1][0] == 'In Progress (2)' and sorted(got[1][1]) == ['|Not in the bank 1 of 1 invoice unpaid', '|Patient owes excess UPC-30002'], got)
        check('settled once everything is paid', got[2][0] == 'Settled (1, last 90 days)' and got[2][1] == ['|Settled'], got)
        hist = await pg.evaluate("document.querySelectorAll('.upc-rem-list .card')[2].querySelector('tbody tr').cells[6].innerText")
        check('history: who read it, and when it settled', 'Read by Wendy Pritchard' in hist and 'Settled' in hist, hist)
        # Live list (CH, 18 Dec 2026): payments recorded on Bank statement (another tab or PC): the statuses are checked
        # again at once, and not shown meanwhile (the rows stay, "Not checked yet"); a settled one stays Settled
        await pg.evaluate("UPC.live.touch([UPC.live.codes.remittances])")
        mid = await pg.evaluate("[document.querySelector('[data-upc-remittances] [data-act=check]').disabled, [...document.querySelectorAll('.upc-rem-list table[data-upc-list] > tbody > tr:not([data-upc-detail])')].map((r) => r.cells[5].innerText.trim().split(/\\s{2,}|\\n/)[0])]")
        await until(pg, "!document.querySelector('[data-upc-remittances] [data-act=check]').disabled && !document.querySelector('.upc-rem-list').innerText.includes('Not checked')", timeout=60)
        check('payments recorded elsewhere: checked again at once; meanwhile no old status shown, Settled kept', mid[0] and all(x.startswith('Not checked yet') or x.startswith('Settled') for x in mid[1]) and len(mid[1]) == 5, mid)
        await idle(pg, 6000)
        badge = await pg.evaluate("(document.querySelector('.upc-remit-menu .upc-remit-badge') || {}).textContent")
        check('the menu counts what is for you', badge == '2', badge)
        td = await pg.evaluate("(JSON.parse(localStorage.getItem('upc-todo:remittances') || 'null') || {}).o")
        check('To do gets the same count, a line per remittance', td and td['count'] == 2 and len(td['rows']) == 2 and 'excess to move' in td['rows'][0], td)
        # 10 days after its payment date with no money in the bank: counted for whoever applies deposits, not a task
        # (CH, 11 Dec 2026)
        await run(pg, "(async () => { const st = UPC.storage('upc-remit-reg:'); const r = st.get('result'); r.items['C bank 03'].date = '2026-10-03'; await UPC.sharedResult('Remittances').push(Object.assign(r, { at: Date.now() })); })()")
        await pg.click('[data-upc-remittances] [data-act=check]')
        await until(pg, "!document.querySelector('[data-upc-remittances] [data-act=check]').disabled && document.querySelector('.upc-rem-list').innerText.includes('Not in the bank')", timeout=60)
        txt = await pg.evaluate("document.querySelector('.upc-rem-list').innerText")
        check('weeks after the payment date but no bank statement read that far: still Not in the bank (CH, 16 Dec 2026)', 'Payment overdue' not in txt, txt[:300])
        await run(pg, "UPC.sharedResult('Bank statements').push({ v: 1, at: Date.now(), items: { '2026-10-01_2026-10-31': { at: Date.now(), who: 'Carl Healy', rows: [] } } })")
        await pg.click('[data-upc-remittances] [data-act=check]')
        await until(pg, "document.querySelector('.upc-rem-list').innerText.includes('Payment overdue') && !document.querySelector('[data-upc-remittances] [data-act=check]').disabled", timeout=60)
        late = await pg.evaluate("[(document.querySelector('.upc-remit-menu .upc-remit-badge') || {}).textContent, [...document.querySelectorAll('.upc-rem-list .card')][0].innerText.includes('Payment overdue')]")
        check('not on a bank statement read that runs 10 days past the payment date: Payment overdue, Needs Action, counted', late == ['3', True], late)
        await run(pg, "(async () => { const st = UPC.storage('upc-remit-reg:'); const r = st.get('result'); r.items['C bank 03'].date = '%s'; await UPC.sharedResult('Remittances').push(Object.assign(r, { at: Date.now() })); })()" % time.strftime('%Y-%m-%d', time.localtime(time.time() - 3 * 86400)))
        await pg.click('[data-upc-remittances] [data-act=check]')
        await until(pg, "!document.querySelector('.upc-rem-list').innerText.includes('Payment overdue') && !document.querySelector('[data-upc-remittances] [data-act=check]').disabled", timeout=60)
        await idle(pg, 1000)
        badge = await pg.evaluate("(document.querySelector('.upc-remit-menu .upc-remit-badge') || {}).textContent")
        await pg.evaluate("UPC.settings.store.set('values', Object.assign({}, UPC.settings.store.get('values', {}), { 'remittances.canMove': ['Someone Else'] }))")
        await idle(pg, 6000)
        badge = await pg.evaluate("(document.querySelector('.upc-remit-menu .upc-remit-badge') || {}).textContent")
        check('without permission to move excesses, only the deposit counts', badge == '1', badge)
        await pg.evaluate("UPC.settings.store.set('values', Object.assign({}, UPC.settings.store.get('values', {}), { 'remittances.canMove': 'everyone' }))")

        # Held excess (CH, 7 Dec 2026): the insurer charged the patient the wrong excess; the patient hasn't paid it.
        # Held from the list, then moved back to the insurer invoice when the insurer corrects it.
        S['funders'][105] = {'id': 105, 'number': 'UPC-40005', 'status': 'issued', 'lines': [{'lineId': 2052, 'pid': 205, 'plineId': 2051, 'date': '06-Oct-2026', 'item': 'PHY', 'amount': 2400}]}
        S['patients'][205] = {'id': 205, 'number': 'UPC-30005', 'pending': [], 'lines': [{'lineId': 2051, 'date': '06-Oct-2026', 'item': 'PHY', 'fee': 6000, 'rebate': 2400}]}
        S.setdefault('paid', {})[105] = 2400
        S['unpaid'] = [205]
        S['statuses'] = []
        F = {'key': 'F held 06', 'insurer': 'WPA', 'date': '2026-10-06', 'ref': '', 'total': 2400, 'org': '601', 'inv': [{'n': 'UPC-40005', 'id': '105', 'paid': 2400, 'fix': 0, 'check': False}],
             'moved': {'UPC-40005': [{'n': 'UPC-30005', 'id': '205', 'f': '105', 'fees': [{'date': '06-Oct-2026', 'amount': 3600}]}]}, 'hist': [[0, 'Wendy Pritchard', 'Read']]}
        await run(pg, "(f) => { const r = UPC.storage('upc-remit-reg:').get('result'); r.items[f.key] = f; r.checked = 0; r.at = Date.now(); return UPC.sharedResult('Remittances').push(r); }", F)
        await pg.click('[data-upc-remittances] [data-act=check]')
        row = "[...document.querySelectorAll('.upc-rem-list table[data-upc-list] > tbody > tr:not([data-upc-detail])')].find(r => r.innerText.includes('UPC-40005'))"
        await until(pg, row + " && " + row + ".querySelector('[data-act=hold]')", timeout=60)
        txt = await pg.evaluate(row + ".cells[5].innerText.replace(/\\s+/g, ' ')")
        check('a moved excess still unpaid: Patient owes excess, with Hold excess', txt == 'Patient owes excess UPC-30005', txt)
        await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-page-bar [data-upc-help]').click()")
        key = await pg.evaluate("[...[...document.querySelectorAll('[data-upc-dialog=\"upc-help\"] .upc-help dl')].pop().querySelectorAll('dt')].map(d => d.innerText.trim())")
        await pg.evaluate("document.querySelector('[data-upc-dialog=\"upc-help\"] [data-upc-close]').click()")
        check('a key of every status in the page\'s help (CH, 16 Dec 2026)', key == ['Not attached', 'Excess to move', 'Needs checking', 'Deposit to apply', 'Payment overdue', 'Not in the bank',
              'Patient owes excess', 'Excess held', 'Settled', 'Not checked yet'], key)
        await pg.click(".upc-rem-list [data-act=hold][data-pid='205']")
        await until(pg, row + " && " + row + ".querySelector('[data-act=back]') && !!document.querySelector('.upc-toast')", timeout=30)
        got = await pg.evaluate("[" + row + ".cells[5].innerText.replace(/\\s+/g, ' '), " + row + ".cells[6].innerText, document.querySelector('.upc-toast').innerText, [..." + row + ".querySelectorAll('button')].map(b => b.textContent)]")
        check('held at once, with Undo: Excess held, in the history, Release and Move Back', got[0] == 'Excess held UPC-30005' and 'Excess on UPC-30005 held (disputed with the insurer)' in got[1] and got[2].startswith('Excess held: UPC-30005.') and 'Undo' in got[2]
              and got[3][-2:] == ['Release', 'Move back'], got)
        regnote = next((n['html'] for n in S.get('notes', []) if 'UPC shared list: Remittances' in n['html']), '').replace('&quot;', '"')
        check('the hold is shared with every PC (Schedule excess reads it)', '"held":{"205":[' in regnote, regnote[-300:])
        r = await run(pg, "UPC.rebate.back('105', '205', { amount: 9000 }).then(() => 'moved', (e) => e.message)")
        check('moving back more than the patient owes is refused, nothing changed', 'owes £ 36.00, less than £ 90.00' in r and 'Nothing was changed' in r and S['patients'][205]['lines'][0]['rebate'] == 2400 and not S['statuses'], r)
        await pg.click(".upc-rem-list [data-act=back][data-pid='205']")
        await pg.wait_for_selector('[data-upc-rem-back]')
        dlg = await pg.evaluate("[document.querySelector('[data-upc-rem-back]').innerText, document.querySelector('[data-upc-rem-back] [data-amt]').value]")
        check('Move Back asks first: which invoices, the amount', 'Move the excess on UPC-30005 back to UPC-40005 (WPA)?' in dlg[0] and dlg[1] == '36.00' and len(S['funders'][105]['lines']) == 1, dlg)
        await pg.click('[data-upc-rem-back] [data-c=yes]')
        await until(pg, "[...document.querySelectorAll('.upc-toast')].some(t => t.textContent.includes('back to UPC-40005'))", timeout=60)
        f5, p5 = S['funders'][105], S['patients'][205]
        check('moved back: the patient fee\'s rebate raised, a new £ 36.00 line on the insurer invoice with the fee\'s date, the paid line untouched, Issued again',
              p5['lines'][0]['rebate'] == 6000 and not p5['pending'] and [(l['amount'], l['date']) for l in f5['lines']] == [(2400, '06-Oct-2026'), (3600, '06-Oct-2026')] and S['statuses'] == [(105, ''), (105, 'issued')] and f5['status'] == 'issued', (f5, p5, S['statuses']))
        rec = await pg.evaluate("UPC.storage('upc-remit-reg:').get('result').items['F held 06']")
        check('the list: hold cleared, the excess marked moved back, in the history', not (rec.get('held') or {}) and rec['moved']['UPC-40005'][0].get('back') and any('Excess £ 36.00 on UPC-30005 moved back to UPC-40005' in h[2] for h in rec['hist']), rec)
        # Read again with corrected details (CH, 7 Dec 2026): the same remittance (no reference: same insurer, date and
        # invoices) keeps one row, renamed, and the copy on each invoice is brought up to date in place
        S['current_pdf'] = pdfs['wpa'].read_bytes()
        for a in S['attachments'].get(101, []):
            a['title'] = a['title'].replace('£ 254.00', '£ 999.00')
        W = {'key': 'WPA remittance 2026-10-08 £ 999.00', 'insurer': 'WPA', 'date': '2026-10-08', 'ref': '', 'total': 99900, 'org': '601', 'moved': {}, 'hist': [[0, 'Wendy Pritchard', 'Read']],
             'inv': [{'n': 'UPC-4000%d' % i, 'id': '10%d' % i, 'paid': 0, 'fix': 0, 'check': False} for i in (1, 2, 3)]}
        await idle(pg, 3000)
        await until(pg, "!document.querySelector('[data-upc-remittances] [data-act=check]').disabled", timeout=60)   # the check after Move Back has finished
        await run(pg, "(w) => { const r = UPC.storage('upc-remit-reg:').get('result'); r.items[w.key] = w; r.at = Date.now(); return UPC.sharedResult('Remittances').push(r); }", W)
        await pg.set_input_files('[data-upc-remittances] input[type=file]', str(pdfs['wpa']))
        await until(pg, "(document.querySelector('[data-upc-remittances] .upc-log') || {}).textContent && document.querySelector('[data-upc-remittances] .upc-log').textContent.includes('Checked and filed')", timeout=180)
        log5 = await pg.evaluate("document.querySelector('[data-upc-remittances] .upc-log').textContent")
        a1 = S['attachments'][101]
        check('the copy on the invoice brought up to date in place, no second copy', len(a1) == 1 and a1[0]['title'].endswith('£ 254.00') and 'Brought the remittance attached to UPC-40001 up to date' in log5, ([(x['title'], x['comments'][:60]) for x in a1], log5[-900:]))
        keys = await pg.evaluate("Object.keys(UPC.storage('upc-remit-reg:').get('result').items).filter(k => k.startsWith('WPA remittance 2026-10-08'))")
        hist = await pg.evaluate("(UPC.storage('upc-remit-reg:').get('result').items['WPA remittance 2026-10-08 £ 254.00'] || { hist: [] }).hist.map(h => h[2])")
        rec5 = await pg.evaluate("UPC.storage('upc-remit-reg:').get('result').items['WPA remittance 2026-10-08 £ 254.00']")
        check('an excess the list didn\'t know was moved (by hand): recorded, with the patient invoice it went to', any('on UPC-40002 found moved to UPC-30002 (by hand)' in h[2] for h in rec5['hist'])
              and [m['n'] for m in rec5['moved'].get('UPC-40002', [])] == ['UPC-30002'], (rec5['hist'], rec5['moved']))
        check('one row in the list, renamed, "Read again" in its history', keys == ['WPA remittance 2026-10-08 £ 254.00'] and hist[0] == 'Read' and 'Read again' in hist, (keys, hist, await pg.evaluate("JSON.stringify(UPC.storage('upc-remit-reg:').get('result').items['WPA remittance 2026-10-08 £ 254.00'])"), log5[-900:]))
        S['unpaid'] = []

        # Halaxy says it is busy: everything pauses
        busy = await pg.evaluate("UPC.http.json('/busy-test').then(() => 'ok', e => e.message)")
        paused = await pg.evaluate('UPC.http.pausedFor()')
        check('busy answer pauses all scripts', 'returned 429' in busy and paused > 170000, (busy, paused))
        check('no page errors', not errors, errors)
        await browser.close()

    for f in tmp.glob('*.pdf'):
        f.unlink()
    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
