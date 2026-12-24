"""
Test for core's move to the login page when Halaxy logs out for inactivity (CH, 24 Dec 2026): when Halaxy's Login box
appears, the tab goes to Halaxy's login page so nothing stays loaded; after logging in, it goes back to the page it was
on (same tab, same person, same day), and other tabs waiting on the login page go back to theirs too.

Run:  python3 tests/core/test_login_return.py
"""
import asyncio, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text()
FAILS = []
S = {'user': 'Carl Healy'}


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)))
    if not ok:
        FAILS.append(name)


def page():
    return ("<!doctype html><html><body><div id='headerWrapper'></div><div class='layout-wrapper'>Patient 09:00 <a id='btn-user-select-logout' href='/a/logout'>Log out</a></div>"
            "<script>window.HkUser = { pracName: '" + S['user'] + "' };</script></body></html>")


LOGIN_PAGE = "<!doctype html><html><body><form action='/a/login_check' method='post'><input type='password'></form></body></html>"

# Halaxy's Login box as it appears after an hour idle (capture 23 Dec 2026), and an ordinary pop-up.
LOGIN_BOX = """(() => { document.querySelector('.layout-wrapper').style.filter = 'blur(0.5em)'; document.body.classList.add('modal-open');
  const b = document.createElement('div'); b.className = 'bootbox modal fade show';
  b.innerHTML = '<div class="bootbox-body"><form action="/a/login_check" method="post"><input type="password" id="form_password" name="form[password]"></form></div>';
  document.body.appendChild(b); })()"""
OTHER_BOX = """(() => { document.body.classList.add('modal-open');
  const b = document.createElement('div'); b.className = 'bootbox modal fade show';
  b.innerHTML = '<div class="bootbox-body"><form action="/a/pr/555/task/create" method="post"><input name="form[title]"></form></div>';
  document.body.appendChild(b); })()"""
REC = "JSON.parse(sessionStorage.getItem('upc-return-after-login') || 'null')"


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context()

        async def halaxy(route):
            path = route.request.url.split('halaxy.com', 1)[1].split('#')[0]
            # (Halaxy's /a/logout sends on to its login page: served here as the login page itself.)
            await route.fulfill(body=LOGIN_PAGE if path.startswith(('/a/login', '/a/logout')) else page(), content_type='text/html')
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        here = 'https://eu.halaxy.com/a/pr/555/invoice/#upc-funder-chaser'
        pg = await ctx.new_page()
        await pg.goto(here)
        await pg.wait_for_function("window.UPC")

        await pg.evaluate(OTHER_BOX)
        await pg.wait_for_timeout(300)
        check('an ordinary Halaxy pop-up leaves the page where it is', pg.url == here, pg.url)

        await pg.evaluate(LOGIN_BOX)
        await pg.wait_for_url('https://eu.halaxy.com/a/login', timeout=5000)
        rec = await pg.evaluate(REC)
        check('Halaxy\'s Login box: the tab goes to the login page, keeping the page it was on', rec and rec['url'] == here and rec['user'] == 'Carl Healy', rec)

        await pg.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        await pg.wait_for_url(here, timeout=5000)
        check('after logging in: back on the page it was on, our page included', pg.url == here and await pg.evaluate(REC) is None, pg.url)

        # Someone else logs in at that PC: stays on their first page.
        await pg.evaluate(LOGIN_BOX)
        await pg.wait_for_url('https://eu.halaxy.com/a/login', timeout=5000)
        S['user'] = 'Roxanna Test'
        await pg.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        await pg.wait_for_timeout(500)
        check('a different person logs in: stays on their first page, and the old page is forgotten', pg.url.endswith('/dashboard') and await pg.evaluate(REC) is None, pg.url)
        S['user'] = 'Carl Healy'

        # Logged out yesterday: not taken back.
        await pg.goto('https://eu.halaxy.com/a/login')
        await pg.evaluate("sessionStorage.setItem('upc-return-after-login', JSON.stringify({ url: '" + here + "', user: 'Carl Healy', at: Date.now() - 86400e3 * 2 }))")
        await pg.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        await pg.wait_for_timeout(500)
        check('logged out on an earlier day: not taken back', pg.url.endswith('/dashboard'), pg.url)

        # Two tabs, each logged out on its own page; logging in on one sends both back.
        other = 'https://eu.halaxy.com/a/pr/555/calendar'
        pg2 = await ctx.new_page()
        await pg2.goto(other)
        await pg2.wait_for_function("window.UPC")
        await pg.goto(here)
        await pg.wait_for_function("window.UPC")
        await pg.evaluate(LOGIN_BOX)
        await pg2.evaluate(LOGIN_BOX)
        await pg.wait_for_url('https://eu.halaxy.com/a/login', timeout=5000)
        await pg2.wait_for_url('https://eu.halaxy.com/a/login', timeout=5000)
        await pg.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        await pg.wait_for_url(here, timeout=5000)
        await pg2.wait_for_url(other, timeout=5000)
        check('two tabs: logging in on one sends each back to its own page', pg.url == here and pg2.url == other, (pg.url, pg2.url))

        # A tab Firefox unloaded: it missed the moment, and reloads on the login page after the same person logged in.
        await pg.evaluate(LOGIN_BOX)
        await pg.wait_for_url('https://eu.halaxy.com/a/login', timeout=5000)
        saved = await pg.evaluate(REC)
        await pg.close()
        await pg2.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        pg3 = await ctx.new_page()
        await pg3.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        await pg3.evaluate("sessionStorage.setItem('upc-return-after-login', '" + __import__('json').dumps(saved) + "')")
        await pg3.goto('https://eu.halaxy.com/a/login')
        await pg3.wait_for_timeout(300)
        stay = pg3.url
        await pg3.evaluate("localStorage.setItem('upc-logged-in', JSON.stringify({ user: 'Carl Healy', at: Date.now() }))")
        await pg3.reload()
        await pg3.wait_for_url(here, timeout=5000)
        check('an unloaded tab reopened on the login page: stays until the same person has logged in since, then goes back', stay.endswith('/a/login') and pg3.url == here, (stay, pg3.url))

        # Logging out on one tab (CH, 24 Dec 2026): every tab goes to the login page, each remembering its page.
        pg4 = await ctx.new_page()
        await pg4.goto(here)
        await pg2.goto(other)
        await pg2.wait_for_function("window.UPC")
        await pg4.wait_for_function("window.UPC")
        await pg4.click('#btn-user-select-logout')
        await pg4.wait_for_url('https://eu.halaxy.com/a/logout', timeout=5000)
        await pg2.wait_for_url('https://eu.halaxy.com/a/login', timeout=5000)
        recs = [await pg4.evaluate(REC), await pg2.evaluate(REC)]
        check('log out on one tab: every tab goes to the login page, each remembering its page', [r and r.get('url') for r in recs] == [here, other] and not recs[0].get('out'), recs)
        await pg4.goto('https://eu.halaxy.com/a/pr/555/dashboard')
        await pg4.wait_for_url(here, timeout=5000)
        await pg2.wait_for_url(other, timeout=5000)
        check('logging back in: each tab back on its page', pg4.url == here and pg2.url == other, (pg4.url, pg2.url))

        await browser.close()
    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
