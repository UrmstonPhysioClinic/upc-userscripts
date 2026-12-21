"""
Test for Authorisations, against a mock appointment sidebar (invented appointments, layout as captured 3 Dec 2026).

Checks: in Halaxy's claim section, under Expiry, "This appointment" (session n of the authorised number), "Booked" and
"Left", from the Expiry row's "(x / y appointments attended)" and its Appointment Record pop-up; prior appointments on
the referral counted; warnings for a session beyond the authorisation (also when another booked one is beyond) and an
appointment after the referral's expiry; nothing without a claim; drawn once however often the sidebar changes; no requests.

Run:  python3 tests/authorisations/test_authorisations.py
"""
import asyncio, html, json, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
SCRIPT = (ROOT / 'beta' / 'authorisations.user.js').read_text()
FAILS = []
REQS = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:700]))
    if not ok:
        FAILS.append(name)


def group(title, appts):
    rows = ''.join("<tr><td><a href='/a/pr/555/appointment/%d'>%s</a></td><td>Prac One</td><td><a href='/a/pr/555/invoice/%d'>UPC-0%d</a></td></tr>" % (i, d, i, i) for i, d in appts)
    return ("<div class='mx-3 my-1'><div class='row'><div class='col-12'><h2>%d x %s</h2></div></div></div>"
            "<table class='table table-striped'><thead><tr><th>Date</th><th>Practitioner</th><th>Invoice</th></tr></thead><tbody>%s</tbody></table>" % (len(appts), title, rows))


def record(attended, booked):
    body = (group('Attended', attended) if attended else '') + (group('Booked', booked) if booked else '')
    body += ("<div class='mx-3 my-1'><div class='row'><div class='col-12'><div class='card my-3'><div class='card-header px-1 pt-1'><h2 class='mb-0 pl-1'>Bupa Attended in 2026"
             "<a class='btn btn-link p-0'><i class='icon-plus'></i></a><span class='status-badge status-badge-small positive'>3 attended</span></h2></div></div></div></div></div>")
    return "<div class='popover popover-light bs-popover-bottom'><div class='arrow'></div><div class='popover-body'><div class='referral-details-popover'>%s</div></div></div>" % body


def sidebar(appt, used, limit, expiry, attended, booked, claim=True, invalid=False):
    claim_html = ''
    if claim and invalid:
        # A used-up referral with an appointment booked past it (seen live, 21 Dec 2026): the policy's Expiry row, and the
        # referral on its own line in red, "<date> referral invalid (5/5 attended)", with Add referral
        claim_html = ("<div class='border-bottom-medium pb-3'><div class='control-group full-width border-bottom-0'><div id='card-invoice-parts-claim-view' class='secondary px-3'>"
                      "<h3 class='pl-0'>Bupa Claim</h3><div class='viewData'>"
                      "<div class='viewRow'><span class='label'>Authorisation Number</span> <span class='data'>AUTH1</span></div>"
                      "<div class='viewRow'><span class='label'>Expiry</span> <span class='data'>27-Sep-2027</span></div>"
                      "<div class='viewRow text-danger'><span class='data'>06-Oct-2026 referral invalid <span data-container='body' data-title='Appointment Record' data-referral='77' data-content=\"%s\">(%d/%d attended)</span></span> <a class='btn btn-outline-primary'>Add referral</a></div>"
                      "</div></div></div></div>") % (html.escape(record(attended, booked), quote=True), used, limit)
    elif claim:
        claim_html = ("<div class='border-bottom-medium pb-3'><div class='control-group full-width border-bottom-0'><div id='card-invoice-parts-claim-view' class='secondary px-3'>"
                      "<h3 class='pl-0'>Bupa Claim</h3><div class='viewData'>"
                      "<div class='viewRow'><span class='label'>Authorisation Number</span> <span class='data'>AUTH1</span></div>"
                      "<div class='viewRow'><span class='label'>Referral Date</span> <span class='data'>01-Sep-2026</span></div>"
                      "<div class='viewRow'><span class='label'>Expiry</span> <span class='data'>%s <span data-container='body' data-title='Appointment Record' data-referral='77' data-content=\"%s\">(%d / %d appointments attended)</span></span></div>"
                      "</div></div></div></div>") % (expiry, html.escape(record(attended, booked), quote=True), used, limit)
    return ("<div id='RHI'><form id='pr-appointment'><div class='border-bottom-medium pb-3 pt-2'><a class='editAppointment btn icon pr-0' data-appointmentid='%d' href='#'></a></div>"
            "<div class='border-bottom-medium pb-3'><div class='secondary px-3'><h3 class='pl-0'>Fees</h3><table class='appointment-detail-fee-table'></table></div></div>%s"
            "<div class='border-bottom-medium pb-3'><fieldset class='pl-3'>Next</fieldset></div></form></div>") % (appt, claim_html)


SECTION = """(() => {
  const c = document.querySelector('#card-invoice-parts-claim-view');
  if (!c) return null;
  return { rows: [...c.querySelectorAll('.viewRow')].map((r) => [(r.querySelector('.label') || { textContent: '' }).textContent, r.querySelector('.data').textContent.replace(/\\s+/g, ' ').trim()]),
    warn: [...c.querySelectorAll('.alert')].map((a) => a.textContent) };
})()"""


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context()

        async def route(r):
            REQS.append(r.request.url)
            await r.fulfill(body="<!doctype html><html><body><div id='RightHandPanel'></div></body></html>", content_type='text/html')
        await ctx.route('https://eu.halaxy.com/**', route)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/calendar')
        await pg.evaluate("window.__authErrs = []; document.addEventListener('upc-loader-error', (e) => window.__authErrs.push(e.detail))")
        await pg.wait_for_function('!!window.upcAuthorisations')

        async def show(*a, **k):
            await pg.evaluate("(h) => { document.getElementById('RightHandPanel').innerHTML = h; }", sidebar(*a, **k))
            await pg.wait_for_timeout(300)
            return await pg.evaluate(SECTION)

        att = [(801, '01-Oct-2026'), (802, '08-Oct-2026')]
        s = await show(802, 2, 5, '01-Mar-2027', att, [(803, '10-Dec-2026')])
        check('attended appointment: session 2 of 5, 1 booked, 2 left, under Expiry', s and s['rows'][2:] == [['Expiry', '01-Mar-2027 (2 / 5 appointments attended)'], ['This appointment', 'Session 2 of 5'], ['Booked', '1'], ['Left', '2']] and s['warn'] == [], s)
        s = await show(803, 2, 5, '01-Mar-2027', att, [(803, '10-Dec-2026')])
        check('booked appointment: numbered after those used', s and ['This appointment', 'Session 3 of 5'] in s['rows'], s)
        s = await show(901, 3, 5, '01-Mar-2027', [(901, '05-Nov-2026')], [])
        check('prior appointments on the referral counted (3 used, 1 attended here: this is session 3)', s and ['This appointment', 'Session 3 of 5'] in s['rows'] and ['Left', '2'] in s['rows'], s)
        s = await show(903, 4, 5, '01-Mar-2027', [(902, '05-Nov-2026'), (904, '12-Nov-2026')], [(903, '10-Dec-2026')])
        check('x raised by hand for a billable non-attendance (4 used, 2 attended listed): booked one is session 5, nothing left', s and ['This appointment', 'Session 5 of 5'] in s['rows'] and ['Left', '0'] in s['rows'] and s['warn'] == [], s)
        s = await show(904, 1, 5, '01-Mar-2027', [(902, '05-Nov-2026'), (904, '12-Nov-2026')], [])
        check('x lower than the attended list: the list is used', s and ['This appointment', 'Session 2 of 5'] in s['rows'] and ['Left', '3'] in s['rows'], s)
        four = [(811, '01-Oct-2026'), (812, '08-Oct-2026'), (813, '15-Oct-2026'), (814, '22-Oct-2026')]
        s = await show(816, 4, 5, '01-Mar-2027', four, [(815, '10-Dec-2026'), (816, '17-Dec-2026')])
        check('beyond the authorisation: session 6 of 5 warned, nothing left', s and ['This appointment', 'Session 6 of 5'] in s['rows'] and ['Left', '0'] in s['rows']
              and s['warn'] == ['Session 6 of 5 authorised: beyond the authorisation.'], s)
        s = await show(811, 4, 5, '01-Mar-2027', four, [(815, '10-Dec-2026'), (816, '17-Dec-2026')])
        check('an earlier appointment on the same referral says another booking is beyond it', s and s['warn'] == ['Booked 1 session beyond the authorisation.'], s)
        s = await show(803, 2, 5, '01-Dec-2026', att, [(803, '10-Dec-2026')])
        check('after the referral\'s expiry: warned', s and s['warn'] == ['After the referral expires on 01-Dec-2026.'], s)
        five = [(810 + i, '0%d-Nov-2026' % (i + 1)) for i in range(5)]
        s = await show(820, 5, 5, '', five, [], invalid=True)
        check('referral used up, appointment booked past it: no health check error, rows under the referral line, warned (CH, 21 Dec 2026)',
              s and ['Booked', '0'] in s['rows'] and ['Left', '0'] in s['rows'] and s['warn'] == ['Referral used up (5 of 5 attended): this appointment isn\'t covered by it.']
              and not await pg.evaluate("window.__authErrs.length"), s)
        s = await show(950, 0, 0, '', [], [], claim=False)
        check('no claim section: nothing added', s is None and not await pg.evaluate("!!document.querySelector('[data-upc-auth]')"), s)
        await show(802, 2, 5, '01-Mar-2027', att, [(803, '10-Dec-2026')])
        await pg.evaluate("document.querySelector('#RightHandPanel fieldset').appendChild(document.createElement('span'))")
        await pg.wait_for_timeout(300)
        n = await pg.evaluate("document.querySelectorAll('[data-upc-auth]').length")
        check('drawn once however often the sidebar changes', n == 3, n)
        check('no requests to Halaxy', len(REQS) == 1, REQS)
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
