"""
Test for Accounts, against a mock Halaxy with stand-in billing pages (each adds its menu item, its count and its page as
the real ones do, through core).

Checks: the pages' own menu items leave the menu and one Accounts item under Finances takes their place, with the sum
of their counts, going to the first page this person has; a page this person doesn't have (no menu item) gets no tab;
on each page a row of tabs with their counts, the current one marked; the tabs stay when the page draws itself again;
a tab opens its page; Accounts is highlighted on the pages and not elsewhere; the counts follow the pages' own; nothing
is requested; no page errors.

Run:  python3 tests/accounts/test_accounts.py
"""
import asyncio, datetime, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests'))
from fakeclock import until, idle   # noqa: E402
CORE = (ROOT / 'beta' / 'core.user.js').read_text()
SCRIPT = (ROOT / 'beta' / 'accounts.user.js').read_text()
NOW = datetime.datetime(2026, 12, 7, 10, 0, tzinfo=datetime.timezone.utc)
FAILS = []
REQS = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:600]))
    if not ok:
        FAILS.append(name)


PAGE = ("<!doctype html><html><head><title>Invoices | Halaxy</title></head><body style='margin:0 0 0 230px'>"
        "<div style='position:fixed;left:0;top:0;bottom:0;width:218px'><nav id='side'><ul id='mainMenu'>"
        "<li class='mainmenu-item active'><a class='mainmenu-link'><span class='mainmenu-link-label'>Finances</span></a>"
        "<ul><li class='active'><a class='mainmenu-sublink active' href='/a/pr/555/invoice/'>Invoices</a></li><li><a class='mainmenu-sublink' href='/a/pr/555/fee/'>Fees</a></li></ul></li></ul></nav></div>"
        "<div id='headerWrapper' style='height:50px'></div><div id='pageContent'><h1>Invoices</h1></div>"
        "<script>window.HkUser = { linkPrG: 11, pracID: 11, pracName: 'Carl Healy' };</script></body></html>")

# Stand-ins for the billing pages: a menu item with a count, and a page on its address. Bank statement isn't here
# (this person doesn't have it, so its script adds no menu item).
PAGES = """
(function () {
  const pages = [['Ready to bill', 'upc-rtb-menu', 'upc-ready-to-bill', 'upc-rtb-badge', 3], ['Remittances', 'upc-remit-menu', 'upc-remittances', 'upc-remit-badge', 2],
    ['Insurer payments due', 'upc-fc-menu', 'upc-funder-chaser', 'upc-fc-badge', 0], ['Old balances', 'upc-ob-menu', 'upc-old-balances', 'upc-ob-badge', 0]];
  window.__counts = {};
  pages.forEach(([title, cls, route, badge, n]) => {
    window.__counts[cls] = n;
    UPC.ui.ensureMenuItem(title, '/a/pr/555/invoice/#' + route, cls, /^finances?$/i);
    let unmount = null;
    const show = () => {
      if (location.hash === '#' + route) {
        if (unmount) return;
        const root = document.createElement('div');
        root.className = 'upc-native';
        root.setAttribute('data-page', route);
        root.innerHTML = '<h1>' + title + '</h1>';
        unmount = UPC.ui.mountPage(title, root, cls);
      } else if (unmount) { unmount(); unmount = null; }
    };
    window.addEventListener('hashchange', show);
    show();
    setInterval(() => {
      const a = document.querySelector('a.' + cls);
      if (!a) return;
      let b = a.querySelector('.' + badge);
      const k = window.__counts[cls];
      if (!k) { if (b) b.remove(); return; }
      if (!b) { b = document.createElement('span'); b.className = badge; a.appendChild(b); }
      b.textContent = String(k);
    }, 500);
  });
})();
"""


async def halaxy(route):
    REQS.append(route.request.url)
    await route.fulfill(body=PAGE, content_type='text/html')


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1400, 'height': 900}, timezone_id='Europe/London')
        await ctx.clock.install(time=NOW.isoformat())
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + PAGES + "\n" + SCRIPT + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/invoice/')
        await until(pg, "!!document.querySelector('a.upc-acc-menu .upc-acc-badge')", timeout=30)
        menu = await pg.evaluate("""[...document.querySelectorAll('#mainMenu ul > li')].filter(li => getComputedStyle(li).display !== 'none').map(li => li.innerText.replace(/\\s+/g, ' ').trim())""")
        check('their menu items leave the menu; one Accounts item with the sum of their counts', menu == ['Invoices', 'Fees', 'Accounts5'], menu)
        href = await pg.evaluate("document.querySelector('a.upc-acc-menu').getAttribute('href')")
        check('Accounts goes to the first page this person has', href == '/a/pr/555/invoice/#upc-ready-to-bill', href)
        n0 = len(REQS)

        await pg.click('a.upc-acc-menu')
        await until(pg, "!!document.querySelector('[data-upc-page] > .upc-acc-tabs .nav-link.active')", timeout=30)
        tabs = await pg.evaluate("[...document.querySelectorAll('.upc-acc-tabs .nav-link')].map(a => [a.childNodes[0].textContent, (a.querySelector('.upc-acc-count') || {}).textContent || '', a.classList.contains('active')])")
        check('tabs for the pages this person has, in order, with counts, the current one marked',
              tabs == [['Ready to Bill', '3', True], ['Remittances', '2', False], ['Overdue Insurer Payments', '', False], ['Unpaid Self-Funded Invoices', '', False]], tabs)
        lit = await pg.evaluate("[...document.querySelectorAll('#mainMenu ul .active')].filter(n => getComputedStyle(n).display !== 'none' && getComputedStyle(n.closest('li')).display !== 'none').map(n => n.tagName + ':' + (n.tagName === 'LI' ? n.querySelector('a') : n).childNodes[0].textContent.trim())")
        check('Accounts is highlighted, Invoices is not', sorted(lit) == ['A:Accounts', 'LI:Accounts'], lit)
        look = await pg.evaluate("(() => { const t = document.querySelector('.upc-acc-tabs'), r = document.querySelector('[data-page]'); return [t.classList.contains('upc-native'), t.nextElementSibling === r, !!t.querySelector('ul.nav.nav-tabs')]; })()")
        check('Halaxy\'s tabs, above the page', look == [True, True, True], look)

        await pg.evaluate("document.querySelector('[data-page]').innerHTML = '<h1>Ready to bill</h1><p>drawn again</p>'")
        await idle(pg, 1500)
        kept = await pg.evaluate("!!document.querySelector('.upc-acc-tabs .nav-link.active')")
        check('the tabs stay when the page draws itself again', kept, kept)

        await pg.click('.upc-acc-tabs a[data-route=upc-remittances]')
        await until(pg, "location.hash === '#upc-remittances' && !!document.querySelector('[data-page=upc-remittances]') && document.querySelector('.upc-acc-tabs .nav-link.active').dataset.route === 'upc-remittances'", timeout=30)
        one = await pg.evaluate("[document.querySelectorAll('[data-upc-page]').length, document.querySelectorAll('.upc-acc-tabs').length]")
        check('a tab opens its page (one page, one row of tabs)', one == [1, 1], one)
        # The browser tab names our page as Halaxy writes its own, and keeps it when Halaxy sets its title again (CH, 15 Dec 2026)
        await pg.evaluate("document.title = 'Halaxy - Invoices'")
        await idle(pg, 1300)
        tab = await pg.evaluate("document.title")
        check('the browser tab says "Halaxy - Remittances", even after Halaxy sets its own title', tab == 'Halaxy - Remittances', tab)
        # A second page opened over this one (Script settings from To Do): two pages each setting the title back froze
        # the tab (CH, 16 Dec 2026). The page answers, and the first page's title is back once the second closes.
        both = await asyncio.wait_for(pg.evaluate("""(async () => {
          const close = UPC.ui.mountPage('Script settings', document.createElement('div'));
          const over = document.title;
          await new Promise((ok) => setTimeout(ok, 300));
          close();
          await new Promise((ok) => setTimeout(ok, 1300));
          return [over, document.title];
        })()"""), 10)
        check('a page opened over another names the tab without freezing; the first page title comes back', both == ['Halaxy - Script Settings', 'Halaxy - Remittances'], both)

        await pg.evaluate("window.__counts['upc-remit-menu'] = 0; window.__counts['upc-ob-menu'] = 7")
        await idle(pg, 2000)
        after = await pg.evaluate("[document.querySelector('a.upc-acc-menu .upc-acc-badge').textContent, [...document.querySelectorAll('.upc-acc-tabs .upc-acc-count')].map(c => c.textContent)]")
        check('the counts follow the pages\' own', after == ['10', ['3', '7']], after)

        await pg.evaluate("location.hash = ''")
        await idle(pg, 1500)
        gone = await pg.evaluate("[!!document.querySelector('.upc-acc-tabs'), document.querySelector('a.upc-acc-menu').classList.contains('active')]")
        check('off the pages: no tabs, Accounts not highlighted', gone == [False, False], gone)
        tab = await pg.evaluate("document.title")
        check('off our pages, Halaxy\'s own title is back', tab == 'Halaxy - Invoices', tab)
        # A page that keeps changing itself is closed within seconds, said on screen and told to the health check (16 Dec 2026)
        await pg.evaluate("""() => { window.__errs = []; document.addEventListener('upc-loader-error', (e) => window.__errs.push(JSON.parse(e.detail).message));
            const root = document.createElement('div'); root.className = 'upc-native'; root.setAttribute('data-page', 'runaway');
            window.__off = UPC.ui.mountPage('Runaway test', root); let n = 0; window.__spin = setInterval(() => { root.textContent = 'x' + (n++); }, 5); }""")
        await until(pg, "!document.querySelector('[data-page=runaway]')", timeout=12)
        ran = await pg.evaluate("(() => { clearInterval(window.__spin); return [document.body.innerText.includes('Runaway Test stopped responding and was closed'), window.__errs.some((m) => m.startsWith('The Runaway Test page was closed'))]; })()")
        check('a page changing itself without stopping is closed, with a message and a health check report', ran == [True, True], ran)
        mine = [u for u in REQS[n0:] if '/communication-log/organisation/78842/' not in u]   # core reading Clinic settings
        check('nothing requested', not mine, mine)
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
