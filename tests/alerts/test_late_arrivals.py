"""
Test for late arrivals (core 0.1.90 UPC.arrivals, Alerts 1.1.0): Halaxy sends no toast for a patient marked arrived after
the appointment's start, so core spots them in the calendar data that's read anyway, and Alerts shows Halaxy's own toast.
Two Halaxy tabs on an invented page, a fixed day.

Checks: nothing for the first look; a late arrival seen in calendar data (read by jQuery-style XHR) gives one toast in each
tab, with the name and time, and the chime once; reading it again (by fetch) gives nothing more; an arrival before the
start (Halaxy toasts those itself), one first seen already arrived, and another practitioner's give nothing; one Halaxy
announced (its toast and appointment messages) gives nothing; names are escaped; no page errors.

Run:  python3 tests/alerts/test_late_arrivals.py
"""
import asyncio, datetime, json, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text()
ALERTS = (ROOT / 'beta' / 'alerts.user.js').read_text()
FAILS = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:600]))
    if not ok:
        FAILS.append(name)


NOON = datetime.datetime.now().replace(hour=12, minute=0, second=0, microsecond=0)
T = lambda minutes: int((NOON + datetime.timedelta(minutes=minutes)).timestamp())
ME, OTHER = 313953, 400001

STUBS = r"""
window.GM_getValue = (k, d) => { const v = localStorage.getItem('tm:' + k); return v === null ? d : JSON.parse(v); };
window.GM_setValue = (k, v) => localStorage.setItem('tm:' + k, JSON.stringify(v));
window.GM_registerMenuCommand = () => {};
window.__plays = 0;
HTMLMediaElement.prototype.play = function () { window.__plays++; return Promise.resolve(); };
"""
# Halaxy's pieces: who's signed in, its live messages (Hk.PushNotification) and its toast (showToast draws a div.toast
# with the icon, as Halaxy's template does).
PAGE = ("<!doctype html><html><body><span id='btn-chat-popover-open' data-count='0'></span><div id='toast-container'></div><script>"
        "window.HkUser = { pracID: %d, pracName: 'Prac Me' };"
        "window.__push = {}; window.Hk = { PushNotification: { onResponseType: (t, f) => { (window.__push[t] = window.__push[t] || []).push(f); } } };"
        "window.__toasts = [];"
        "window.showToast = function (title, html, icon) { window.__toasts.push([title, html, icon]);"
        "  document.getElementById('toast-container').insertAdjacentHTML('beforeend', \"<div class='toast'><div class='toast-header'><i class='header-icon icon \" + icon + \"'></i><h3>\" + title + \"</h3></div><div class='toast-body'>\" + html + \"</div></div>\"); };"
        "</script></body></html>") % ME


def ev(i, minutes, status='', prac=ME, name='Patient One'):
    return {'id': i, 'type': 'appointment', 'start': T(minutes), 'end': T(minutes + 30), 'practitionerID': prac, 'linkPaGId': 9000 + i,
            'appointmentStatus': status, 'title': '2a. Insurance/Referral: Follow up - ' + name + ' (07700 900123)'}


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context()
        await ctx.clock.install(time=NOON)
        S = {'events': []}

        async def halaxy(route):
            if '/calendar/json' in route.request.url:
                await route.fulfill(body=json.dumps({'payload': {'events': S['events'], 'hours': []}}), content_type='application/json')
            else:
                await route.fulfill(body=PAGE, content_type='text/html')
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(STUBS)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + ALERTS + "\n});")
        tabs = [await ctx.new_page(), await ctx.new_page()]
        errors = []
        for t in tabs:
            t.on('pageerror', lambda e: errors.append(str(e)))
            await t.goto('https://eu.halaxy.com/a/pr/1/calendar')
        await tabs[0].wait_for_timeout(1500)   # sounds are rendered on load; core finds Halaxy's live messages

        XHR = "new Promise((res) => { const x = new XMLHttpRequest(); x.open('GET', '/a/pr/1/calendar/json?start=1&end=2'); x.onload = () => setTimeout(res, 200); x.send(); })"
        FETCH = "fetch('/a/pr/1/calendar/json?start=1&end=2').then((r) => r.json()).then(() => new Promise((res) => setTimeout(res, 200)))"
        toasts = lambda t: t.evaluate('window.__toasts')
        plays = lambda: asyncio.gather(*[t.evaluate('window.__plays') for t in tabs])

        # 1. First look: 10 minutes late and not yet arrived; later today; already arrived; another practitioner's; Halaxy's next.
        S['events'] = [ev(1, -10), ev(2, 120, name='Patient Two'), ev(3, -30, 'arrived', name='Patient Three'),
                       ev(4, -10, prac=OTHER, name='Patient Four'), ev(5, -5, name='Patient Five'), ev(6, -20, name='Patient &lt;Six&gt;')]
        await tabs[0].evaluate(XHR)
        check('first look: nothing told', await toasts(tabs[0]) == [] and await toasts(tabs[1]) == [], await toasts(tabs[0]))

        # 2. All arrive now (noon): 1 and 6 are late; 2 is before its start (Halaxy toasts it); 3 was already arrived; 4 isn't mine.
        # Halaxy announced 5 itself: its "toast" message, then "appointment" with the id.
        await tabs[0].evaluate("window.__push.toast.forEach((f) => f({ entity: 'alert', id: 1 })); window.__push.appointment.forEach((f) => f({ id: 5, start: 0, practitionerId: %d }))" % ME)
        for e in S['events']:
            e['appointmentStatus'] = 'arrived'
        await tabs[0].evaluate(XHR)
        await tabs[0].wait_for_timeout(400)
        a, b = await toasts(tabs[0]), await toasts(tabs[1])
        titles = sorted(x[0] for x in a)
        check('late arrivals: Halaxy\'s toast with the name and the map marker, in the tab that read it',
              titles == ['Patient &lt;Six&gt; has arrived', 'Patient One has arrived'] and all(x[2] == 'icon-map-marker-solid' for x in a), a)
        check('the appointment time in the toast', any('Appointment at 11:50' in x[1] for x in a) and any('Appointment at 11:40' in x[1] for x in a), a)
        check('and in the other tab too', sorted(x[0] for x in b) == titles, b)
        await tabs[0].wait_for_timeout(1500)
        pl = await plays()
        check('the chime plays once on this PC', sum(pl) == 1, pl)

        # 3. Read again, by fetch, in the other tab: nothing new.
        await tabs[1].evaluate(FETCH)
        await tabs[1].wait_for_timeout(400)
        check('read again: no second toast', len(await toasts(tabs[0])) == 2 and len(await toasts(tabs[1])) == 2, [await toasts(tabs[0]), await toasts(tabs[1])])

        # 4. A new tab later in the day sees the same arrivals: still nothing.
        t3 = await ctx.new_page()
        t3.on('pageerror', lambda e: errors.append(str(e)))
        await t3.goto('https://eu.halaxy.com/a/pr/1/calendar')
        await t3.wait_for_timeout(500)
        await t3.evaluate(FETCH)
        check('a new tab: nothing told again', await toasts(t3) == [], await toasts(t3))

        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
