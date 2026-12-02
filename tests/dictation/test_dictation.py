"""
Test for Dictation (the test page), against a mock Halaxy, with Chromium's fake microphone and a stand-in for the speech
model (the real one downloads from Hugging Face on the PCs).

Checks: Patients > Dictation Test opens the page in Halaxy's look (title bar, Model, Try It and Results cards); the
model list and its sizes; Load Model loads the chosen model and says how long it took, with download progress; holding
` in the text box listens (a "Listening" pill), and letting go writes the words where the cursor was, with a space
before them, and adds a row to Results (model, how long the speech was, how long writing took); a quick tap types `
instead; Hold to Dictate does the same with the mouse; a model choice is kept on the PC; no page errors.

Run:  python3 tests/dictation/test_dictation.py
"""
import asyncio, sys
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
CORE = (ROOT / 'beta' / 'core.user.js').read_text()
SCRIPT = (ROOT / 'beta' / 'dictation.user.js').read_text()
FAILS = []


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:600]))
    if not ok:
        FAILS.append(name)


MENU = ("<div id='mainMenu'><ul><li class='mainmenu-item'><a class='mainmenu-link'><span class='mainmenu-link-label'>Patients</span></a>"
        "<ul><li><a class='mainmenu-sublink' href='/a/pr/555/patient/'>Patient List</a></li></ul></li></ul></div>")
PAGE = ("<!doctype html><html><head><title>Patients | Halaxy</title></head><body class='vs-theme-default'>" + MENU +
        "<div id='headerWrapper'></div><div id='content'><h2>Patient List</h2></div>"
        "<script>window.HkUser = { pracName: 'Cara Hale', pracID: 11 };</script></body></html>")

# The speech model's stand-in: loads with a little progress, writes "knee pain" for any speech it is given.
ENGINE = r"""
window.__engineCalls = [];
window.upcDictationEngine = {
  load: async (model, progress) => { __engineCalls.push(['load', model]); if (progress) progress({ status: 'progress', loaded: 10485760, total: 31457280 }); await new Promise((r) => setTimeout(r, 200)); return { ms: 1234, device: 'processor' }; },
  run: async (pcm) => { __engineCalls.push(['run', pcm.length]); await new Promise((r) => setTimeout(r, 100)); return { text: pcm.length > 1000 ? 'knee pain' : '', ms: 100 }; },
};
"""


async def halaxy(route):
    if route.request.resource_type == 'document':
        return await route.fulfill(body=PAGE, content_type='text/html')
    await route.fulfill(status=404, body='')


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
        ctx = await browser.new_context(viewport={'width': 1300, 'height': 900}, permissions=['microphone'])
        await ctx.route('https://eu.halaxy.com/**', halaxy)
        await ctx.add_init_script(ENGINE)
        await ctx.add_init_script(CORE)
        await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/')
        await pg.wait_for_selector('a.upc-dict-menu', timeout=10000)
        check('Patients menu has Dictation Test', await pg.evaluate("document.querySelector('a.upc-dict-menu').getAttribute('href')") == '/a/pr/555/patient/#upc-dictation')
        await pg.click('a.upc-dict-menu')
        await pg.wait_for_selector('.upc-dict textarea[data-upc-dict-box]', timeout=10000)
        look = await pg.evaluate("(() => { const r = document.querySelector('.upc-dict'); return [r.closest('.upc-native') !== null, r.querySelector('.upc-page-bar h1').textContent, [...r.querySelectorAll('.card-header h2')].map((h) => h.textContent), [...r.querySelectorAll('select.upc-dict-model option')].map((o) => o.textContent)]; })()")
        check('the page: Halaxy\'s title bar and cards (Model, Try It, Results)', look[0] and look[1] == 'Dictation Test' and look[2] == ['Model', 'Try It', 'Results (0)'], look)
        check('four models to try, with their sizes', look[3] == ['Moonshine Tiny, about 30 MB', 'Moonshine Base, about 65 MB', 'Whisper Base (English), about 80 MB', 'Whisper Small (English), about 250 MB'], look[3])

        await pg.select_option('select.upc-dict-model', 'onnx-community/moonshine-base-ONNX')
        await pg.click('[data-a=load]')
        await pg.wait_for_function("/loaded in/.test(document.querySelector('[data-upc-dict-model-status]').textContent)", timeout=10000)
        st = await pg.evaluate("[document.querySelector('[data-upc-dict-model-status]').textContent, document.querySelector('[data-a=load]').disabled, __engineCalls[0]]")
        check('Load Model loads the chosen model and says how long it took, on this PC\'s processor', st[0] == 'Moonshine Base loaded in 1.2 s, running on this PC\'s processor.' and st[1] and st[2] == ['load', 'onnx-community/moonshine-base-ONNX'], st)

        # Hold ` and speak: listening, then the words at the cursor
        await pg.click('textarea[data-upc-dict-box]')
        await pg.keyboard.type('Pain:')
        await pg.keyboard.down('`')
        await pg.wait_for_function("!!document.querySelector('[data-upc-dict-live] .upc-pill')", timeout=5000)
        live = await pg.evaluate("document.querySelector('[data-upc-dict-live]').textContent")
        await asyncio.sleep(1.5)
        await pg.keyboard.up('`')
        await pg.wait_for_function("/knee pain/.test(document.querySelector('textarea[data-upc-dict-box]').value)", timeout=10000)
        val = await pg.evaluate("[document.querySelector('textarea[data-upc-dict-box]').value, document.activeElement === document.querySelector('textarea[data-upc-dict-box]')]")
        check('holding ` listens ("Listening"), and letting go writes the words where the cursor was, after a space', live == 'Listening' and val[0] == 'Pain: knee pain' and val[1], [live, val])
        row = await pg.evaluate("[...document.querySelectorAll('[data-upc-dict-results] tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent))")
        check('and Results gets a row: the model, how long the speech was, how long writing took, the text', len(row) == 1 and row[0][0] == 'Moonshine Base' and row[0][1].endswith(' s') and float(row[0][1][:-2]) >= 1.0 and row[0][2].endswith(' s') and row[0][3] == 'knee pain', row)
        check('the backtick itself is not typed while dictating', '`' not in val[0])

        # a quick tap types ` as usual
        await pg.keyboard.press('`')
        await asyncio.sleep(0.3)
        val2 = await pg.evaluate("document.querySelector('textarea[data-upc-dict-box]').value")
        check('a quick tap of ` types ` as usual', val2 == 'Pain: knee pain`', val2)

        # Hold to Dictate with the mouse, the cursor in the middle
        await pg.evaluate("(() => { const b = document.querySelector('textarea[data-upc-dict-box]'); b.value = 'Plan: . Review'; b.focus(); b.setSelectionRange(6, 6); })()")
        box = await pg.locator('[data-a=hold]').bounding_box()
        await pg.mouse.move(box['x'] + 10, box['y'] + 10)
        await pg.mouse.down()
        await asyncio.sleep(1.2)
        await pg.mouse.up()
        await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 2", timeout=10000)
        val3 = await pg.evaluate("document.querySelector('textarea[data-upc-dict-box]').value")
        check('Hold to Dictate does the same with the mouse, at the cursor', val3 == 'Plan: knee pain. Review', val3)

        await pg.reload()
        await pg.wait_for_selector('.upc-dict select.upc-dict-model', timeout=10000)
        check('the model choice is kept on this PC', await pg.evaluate("document.querySelector('select.upc-dict-model').value") == 'onnx-community/moonshine-base-ONNX')
        check('the engine loads from https, not blob: (Halaxy\'s pages refuse scripts from blob: addresses)', 'T.env.useWasmCache = false;' in SCRIPT)
        check('no page errors', not errors, errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
