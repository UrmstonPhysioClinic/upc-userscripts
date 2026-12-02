"""Text boxes: text boxes grow to fit; rich text editors show every toolbar button (no "Show more items") and start
single-spaced where Halaxy offers Single space. Uses the real CKEditor at Halaxy's version (35.2.1, classic build from
npm) on an invented page; Halaxy's own spacing menu is set up as Halaxy sets it in older notes (recon 2 Dec 2026)."""
import asyncio, json, pathlib, subprocess, sys
from playwright.async_api import async_playwright

HERE = pathlib.Path(__file__).resolve().parent
ROOT = HERE.parents[1]
SCRIPT = (ROOT / 'beta' / 'text-boxes.user.js').read_text()
CK = HERE / 'node_modules' / '@ckeditor' / 'ckeditor5-build-classic' / 'build' / 'ckeditor.js'
if not CK.exists():
    subprocess.run(['npm', 'install', '--no-audit', '--no-fund', '--no-package-lock', '--silent'], cwd=HERE, check=True)
CK_JS = CK.read_bytes()
FAILS = []
def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)))
    if not ok:
        FAILS.append(name)

HEADING = {'options': [
    {'model': 'div', 'view': {'name': 'div', 'classes': ['single-spacing']}, 'title': 'Single space', 'class': 'ck-heading_div'},
    {'model': 'paragraph', 'title': 'Double space', 'class': 'ck-heading_paragraph'},
    {'model': 'heading1', 'view': 'h1', 'title': 'Heading 1', 'class': 'ck-heading_heading1'}]}
TOOLBAR = ['heading', '|', 'bold', 'italic', 'link', 'bulletedList', 'numberedList', '|', 'outdent', 'indent', '|', 'blockQuote', 'insertTable', 'undo', 'redo']
PAGE = """<!doctype html><html><head><meta charset='utf-8'><script src='/ck.js'></script></head><body>
<div style='width:300px' id='w1'><div id='e1'></div></div>
<div style='width:300px' id='w2'><div id='e2'><p>Saved line</p></div></div>
<div style='width:300px' id='w3'><div id='e3'></div></div>
<textarea id='ta' rows='2' style='width:200px'></textarea>
<script>
window.eds = {};
const opts = (h) => Object.assign({ removePlugins: ['Autoformat'], toolbar: { items: %s, shouldNotGroupWhenFull: false } }, h ? { heading: %s } : {});   // Halaxy's build has no Autoformat
Promise.all([
  ClassicEditor.create(document.getElementById('e1'), opts(true)).then((e) => { eds.empty = e; }),
  ClassicEditor.create(document.getElementById('e2'), opts(true)).then((e) => { eds.saved = e; }),
  ClassicEditor.create(document.getElementById('e3'), opts(false)).then((e) => { eds.plain = e; }),
]).then(() => {
  window.groupedBefore = Object.values(eds).map((e) => e.ui.view.toolbar._behavior.groupedItems.length);
  window.ready = true;
});
</script></body></html>""" % (json.dumps(TOOLBAR), json.dumps(HEADING))

# A clinical note page: the note's editor (older kind, with Single space) and an email pop-up's editor on top.
NOTE_PAGE = """<!doctype html><html><head><meta charset='utf-8'><script src='/ck.js'></script></head><body>
<div style='width:700px'><div id='n1'></div></div>
<div class='modal'><div class='modal-dialog'><div style='width:700px'><div id='m1'></div></div></div></div>
<script>
window.eds = {};
const opts = { removePlugins: ['Autoformat'], heading: %s };
Promise.all([ClassicEditor.create(document.getElementById('n1'), opts).then((e) => { eds.note = e; }),
  ClassicEditor.create(document.getElementById('m1'), opts).then((e) => { eds.mail = e; })]).then(() => { window.ready = true; });
</script></body></html>""" % json.dumps(HEADING)

TB = """(k) => { const ed = eds[k]; const tb = ed.ui.view.toolbar; const el = tb.element; const r = el.getBoundingClientRect();
  const items = [...el.querySelectorAll('.ck-toolbar__items > *')];
  return { grouped: tb._behavior.groupedItems.length, dots: !!el.querySelector('.ck-toolbar__grouped-dropdown'),
    shown: items.filter((i) => !i.classList.contains('ck-toolbar__separator')).length,
    rows: new Set(items.map((i) => Math.round(i.getBoundingClientRect().top))).size,
    outside: items.filter((i) => i.getBoundingClientRect().right > r.right + 1).length }; }"""

async def type_in(pg, k, keys):
    await pg.click('#%s + .ck-editor .ck-editor__editable' % ('e1' if k == 'empty' else 'e2' if k == 'saved' else 'e3'))
    for key in keys:
        if key in ('Enter',):
            await pg.keyboard.press(key)
        else:
            await pg.keyboard.type(key)

async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1200, 'height': 900})
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await ctx.route('https://eu.halaxy.com/ck.js', lambda r: r.fulfill(body=CK_JS, content_type='application/javascript; charset=utf-8'))
        await ctx.route('https://eu.halaxy.com/a/**', lambda r: r.fulfill(body=PAGE, content_type='text/html'))
        await pg.goto('https://eu.halaxy.com/a/pr/555/note')
        await pg.wait_for_function('window.ready === true')
        check('test set-up: the narrow editors start with buttons under "Show more items"', all(n > 0 for n in await pg.evaluate('groupedBefore')), await pg.evaluate('groupedBefore'))
        hc = await pg.evaluate("Object.values(eds).every((e) => { const tb = e.ui.view.toolbar; return tb.options.shouldGroupWhenFull && typeof tb._behavior._ungroupFirstItem === 'function'; })")
        check('the toolbar parts the health check looks for are there in CKEditor 35.2.1', hc)
        await pg.add_script_tag(content=SCRIPT)
        await pg.add_script_tag(content=SCRIPT)   # a second copy does nothing
        await pg.wait_for_function("Object.values(eds).every((e) => e.ui.view.toolbar.element.classList.contains('upc-tb-all'))", timeout=3000)
        tb = await pg.evaluate(TB, 'empty')
        check('every toolbar button is on the toolbar: none grouped, no three dots', tb['grouped'] == 0 and not tb['dots'] and tb['shown'] >= 12, tb)
        check('the buttons wrap onto more rows, none past the edge', tb['rows'] >= 2 and tb['outside'] == 0, tb)
        others = [await pg.evaluate(TB, k) for k in ('saved', 'plain')]
        check('every editor on the page gets it', all(t['grouped'] == 0 for t in others), others)
        await pg.evaluate("document.getElementById('w1').style.width = '220px'; window.dispatchEvent(new Event('resize'))")
        await pg.wait_for_timeout(300)
        tb = await pg.evaluate(TB, 'empty')
        check('narrower still: nothing regrouped', tb['grouped'] == 0 and not tb['dots'] and tb['outside'] == 0, tb)

        await type_in(pg, 'empty', ['Subjective:', 'Enter', 'Knee pain'])
        data = await pg.evaluate("eds.empty.getData()")
        check('an empty note starts single-spaced as you type, and Enter keeps it single', data == '<div class="single-spacing">Subjective:</div><div class="single-spacing">Knee pain</div>', data)
        await pg.keyboard.press('Control+z')
        data = await pg.evaluate("eds.empty.getData()")
        check('Undo takes back the typing, not the spacing', 'single-spacing' in data and '<p>' not in data, data)
        await type_in(pg, 'saved', [' more'])
        data = await pg.evaluate("eds.saved.getData()")
        check('a note that loaded with text keeps its own spacing', data == '<p>Saved line more</p>', data)
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('next')
        data = await pg.evaluate("eds.saved.getData()")
        check('... and Enter after a double-spaced line stays double', data == '<p>Saved line more</p><p>next</p>', data)
        await pg.evaluate("eds.saved.setData('<p>Old</p><div class=\"single-spacing\">Plan:</div>'); eds.saved.model.change((w) => w.setSelection(eds.saved.model.document.getRoot().getChild(1), 'end')); eds.saved.editing.view.focus()")
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('Squats')
        data = await pg.evaluate("eds.saved.getData()")
        check('in any note, Enter after a single-spaced line stays single (Halaxy made it double)', data == '<p>Old</p><div class="single-spacing">Plan:</div><div class="single-spacing">Squats</div>', data)
        await pg.keyboard.press('Control+z'); await pg.keyboard.press('Control+z')
        data = await pg.evaluate("eds.saved.getData()")
        check('Undo takes the new line back in one go', data == '<p>Old</p><div class="single-spacing">Plan:</div>', data)
        await type_in(pg, 'plain', ['Hello'])
        data = await pg.evaluate("eds.plain.getData()")
        check('an editor with no Single space option is left alone', data == '<p>Hello</p>', data)
        await pg.evaluate("eds.saved.setData('')")
        await pg.wait_for_timeout(50)
        await type_in(pg, 'saved', ['Again'])
        data = await pg.evaluate("eds.saved.getData()")
        check('emptied later, the note is not changed behind your back', data == '<p>Again</p>', data)

        h0 = await pg.evaluate("document.getElementById('ta').offsetHeight")
        await pg.fill('#ta', '\n'.join('line %d' % i for i in range(12)))
        await pg.wait_for_timeout(100)
        h1 = await pg.evaluate("document.getElementById('ta').offsetHeight")
        check('text boxes still grow to fit', h1 > h0 * 2, (h0, h1))
        check('no page errors', not errors, errors)

        # "- " lines in a clinical note (CH, 2 Dec 2026)
        await ctx.route('https://eu.halaxy.com/a/pr/555/patient/**', lambda r: r.fulfill(body=NOTE_PAGE, content_type='text/html'))
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/9001/clinical/category/note/id/7003')
        await pg.wait_for_function('window.ready === true')
        await pg.add_script_tag(content=SCRIPT)
        await pg.wait_for_timeout(1200)
        data = lambda k='note': pg.evaluate("(k) => eds[k].getData()", k)
        await pg.click('#n1 + .ck-editor .ck-editor__editable')
        await pg.keyboard.type('Subjective:')
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('- Knee pain')
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('Stairs')
        D = lambda *ls: ''.join('<div class="single-spacing">%s</div>' % l for l in ls)
        d = await data()
        check('Enter on a "- " line starts the next line with "- "', d == D('Subjective:', '- Knee pain', '- Stairs'), d)
        await pg.keyboard.press('Enter')
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('Plan:')
        d = await data()
        check('Enter on an empty "- " line ends the list: the "- " goes, leaving a plain line', d == D('Subjective:', '- Knee pain', '- Stairs', 'Plan:'), d)
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('- Squats')
        await pg.keyboard.press('Shift+Enter')
        await pg.keyboard.type('3x10')
        d = await data()
        check('Shift+Enter is a plain new line', d == D('Subjective:', '- Knee pain', '- Stairs', 'Plan:', '- Squats<br>3x10'), d)
        await pg.keyboard.press('Enter')
        d = await data()
        check('a line after a line break that has no "- " gets none', d == D('Subjective:', '- Knee pain', '- Stairs', 'Plan:', '- Squats<br>3x10', '&nbsp;'), d)
        await pg.keyboard.press('Backspace')
        await pg.keyboard.press('Shift+Enter')
        await pg.keyboard.type('- Lunges')
        await pg.keyboard.press('Enter')
        d = await data()
        check('a "- " line after a line break carries on too', d == D('Subjective:', '- Knee pain', '- Stairs', 'Plan:', '- Squats<br>3x10<br>- Lunges', '-&nbsp;'), d)
        await pg.keyboard.press('Backspace')
        d = await data()
        check('Backspace on an empty "- " takes the "- " off', d == D('Subjective:', '- Knee pain', '- Stairs', 'Plan:', '- Squats<br>3x10<br>- Lunges', '&nbsp;'), d)
        await pg.keyboard.press('Control+z')
        await pg.keyboard.press('Control+z')
        d = await data()
        check('Undo takes back the Backspace, then the new line with its "- "', d == D('Subjective:', '- Knee pain', '- Stairs', 'Plan:', '- Squats<br>3x10<br>- Lunges'), d)
        await pg.click('#m1 + .ck-editor .ck-editor__editable')
        await pg.keyboard.type('- One')
        await pg.keyboard.press('Enter')
        await pg.keyboard.type('Two')
        d = await data('mail')
        check('a pop-up\'s editor on the note page (an email) gets no "- "', '- One' in d and '- Two' not in d, d)
        await pg.goto('https://eu.halaxy.com/a/pr/555/note')
        await pg.wait_for_function('window.ready === true')
        await pg.add_script_tag(content=SCRIPT)
        await pg.wait_for_timeout(1200)
        await type_in(pg, 'plain', ['- One', 'Enter', 'Two'])
        d = await data('plain')
        check('editors on other pages get no "- "', d == '<p>- One</p><p>Two</p>', d)
        check('no page errors on the note page', not errors, errors)
        await browser.close()
    print('\n%d failed' % len(FAILS) if FAILS else '\nAll passed')
    sys.exit(1 if FAILS else 0)

asyncio.run(main())
