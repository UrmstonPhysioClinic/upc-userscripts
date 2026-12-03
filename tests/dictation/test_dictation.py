"""
Test for Dictation, against a mock Halaxy, with Chromium's fake microphone, a stand-in for the speech model (the real
one downloads from Hugging Face on the PCs) and the real CKEditor at Halaxy's version (35.2.1, from npm) for notes.

The test page: Patients > Dictation Test in Halaxy's look (Model, Test Phrases, Try It, Results); the model list;
Load Model; holding ` in the box listens ("Starting..." then "Listening") and letting go writes the words at the
cursor; a tap types `; Hold to Dictate with the mouse; the sound from just before the key (0.3 s) and just after
(0.25 s) is kept; Test Phrases shows each phrase in turn, scores what was written and adds up Scores per model; the
clinic-word fixes ("iliac Christ", "supraspinator") and what they leave alone ("abductors", "L5"); the model choice is
kept on the PC.

In a clinical note: Whisper Base unless chosen otherwise; holding ` shows a mark where the words will go (microphone,
then hourglass) that is never saved; the words go in there, even after typing on; several queue; a tap types `; one
Undo takes the words back; a pop-up's editor on the note page and a published note are left alone.

Run:  python3 tests/dictation/test_dictation.py
"""
import asyncio, json, subprocess, sys
from pathlib import Path
from playwright.async_api import async_playwright

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[1]
CORE = (ROOT / 'beta' / 'core.user.js').read_text()
SCRIPT = (ROOT / 'beta' / 'dictation.user.js').read_text()
CK = HERE / 'node_modules' / '@ckeditor' / 'ckeditor5-build-classic' / 'build' / 'ckeditor.js'
if not CK.exists():
    subprocess.run(['npm', 'install', '--no-audit', '--no-fund', '--no-package-lock', '--silent'], cwd=HERE, check=True)
CK_JS = CK.read_bytes()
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
HEADING = {'options': [
    {'model': 'div', 'view': {'name': 'div', 'classes': ['single-spacing']}, 'title': 'Single space', 'class': 'ck-heading_div'},
    {'model': 'paragraph', 'title': 'Double space', 'class': 'ck-heading_paragraph'}]}
NOTE = ("<!doctype html><html><head><title>Clinical note | Halaxy</title><script src='/ck.js'></script></head><body class='vs-theme-default'>" + MENU +
        "<div id='content'><div style='width:700px'><div id='n1'></div></div>"
        "<div class='modal'><div class='modal-dialog'><div style='width:700px'><div id='m1'></div></div></div></div></div>"
        "<script>window.HkUser = { pracName: 'Cara Hale', pracID: 11 }; window.eds = {};"
        "const o = { removePlugins: ['Autoformat'], heading: %s };"
        "Promise.all([ClassicEditor.create(document.getElementById('n1'), o).then((e) => { eds.note = e; }),"
        " ClassicEditor.create(document.getElementById('m1'), o).then((e) => { eds.mail = e; })]).then(() => { window.ready = true; });"
        "</script></body></html>") % json.dumps(HEADING)

# The speech model's stand-in: loads with a little progress; writes the next of window.__texts if set, else "knee pain"
# for any speech, after window.__runDelay ms (100).
ENGINE = r"""
window.__engineCalls = [];
window.upcDictationEngine = {
  load: async (model, progress) => { __engineCalls.push(['load', model]); if (progress) progress({ status: 'progress', loaded: 10485760, total: 31457280 }); await new Promise((r) => setTimeout(r, 200)); return { ms: 1234, device: 'processor' }; },
  run: async (pcm, opts) => { const prompt = (opts && opts.prompt) || ''; __engineCalls.push(['run', pcm.length, prompt]); await new Promise((r) => setTimeout(r, window.__runDelay || 100)); const t = window.__texts && window.__texts.length ? window.__texts.shift() : (pcm.length > 1000 ? 'knee pain' : ''); return { text: t, ms: 100, vocab: !!prompt && !window.__noVocab, why: prompt && window.__noVocab ? 'wrote the word list' : '' }; },
};
window.__played = [];
const RealAudio = window.Audio;
window.Audio = function (src) { __played.push(src); return { play: () => Promise.resolve(), pause() {}, src }; };
"""


async def halaxy(route):
    url = route.request.url
    if url.endswith('/ck.js'):
        return await route.fulfill(body=CK_JS, content_type='application/javascript; charset=utf-8')
    if route.request.resource_type == 'document':
        return await route.fulfill(body=NOTE if '/clinical/' in url else PAGE, content_type='text/html')
    await route.fulfill(status=404, body='')


async def context(browser):
    ctx = await browser.new_context(viewport={'width': 1300, 'height': 900}, permissions=['microphone'])
    await ctx.route('https://eu.halaxy.com/**', halaxy)
    await ctx.add_init_script(ENGINE)
    await ctx.add_init_script(CORE)
    await ctx.add_init_script("document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
    return ctx


async def hold(pg, secs):
    await pg.keyboard.down('`')
    await asyncio.sleep(secs)
    await pg.keyboard.up('`')


async def test_page(browser):
    ctx = await context(browser)
    pg = await ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    await pg.goto('https://eu.halaxy.com/a/pr/555/patient/')
    await pg.wait_for_selector('a.upc-dict-menu', timeout=10000)
    check('Patients menu has Dictation Test', await pg.evaluate("document.querySelector('a.upc-dict-menu').getAttribute('href')") == '/a/pr/555/patient/#upc-dictation')
    await pg.click('a.upc-dict-menu')
    await pg.wait_for_selector('.upc-dict textarea[data-upc-dict-box]', timeout=10000)
    look = await pg.evaluate("(() => { const r = document.querySelector('.upc-dict'); return [r.closest('.upc-native') !== null, r.querySelector('.upc-page-bar h1').textContent, [...r.querySelectorAll('.card-header h2')].map((h) => h.textContent), [...r.querySelectorAll('select.upc-dict-model option')].map((o) => o.textContent), r.querySelector('select.upc-dict-model').value]; })()")
    check('the page: Halaxy\'s title bar and cards (Model, Test Phrases, Try It, Results)', look[0] and look[1] == 'Dictation Test' and look[2] == ['Model', 'Test Phrases', 'Try It', 'Results (0)'], look)
    check('four models to try, with their sizes; Whisper Base chosen to start with', look[3] == ['Moonshine Tiny, about 30 MB', 'Moonshine Base, about 65 MB', 'Whisper Base (English), about 80 MB', 'Whisper Small (English), about 250 MB'] and look[4] == 'Xenova/whisper-base.en', look[3:])

    await pg.select_option('select.upc-dict-model', 'onnx-community/moonshine-base-ONNX')
    await pg.click('[data-a=load]')
    await pg.wait_for_function("/loaded in/.test(document.querySelector('[data-upc-dict-model-status]').textContent)", timeout=10000)
    st = await pg.evaluate("[document.querySelector('[data-upc-dict-model-status]').textContent, document.querySelector('[data-a=load]').disabled, __engineCalls[0]]")
    check('Load Model loads the chosen model and says how long it took, on this PC\'s processor', st[0] == 'Moonshine Base loaded in 1.2 s, running on this PC\'s processor.' and st[1] and st[2] == ['load', 'onnx-community/moonshine-base-ONNX'], st)

    await pg.click('textarea[data-upc-dict-box]')
    await pg.keyboard.type('Pain:')
    await pg.keyboard.down('`')
    await pg.wait_for_function("document.querySelector('[data-upc-dict-live]').textContent === 'Listening'", timeout=5000)
    await asyncio.sleep(1.5)
    await pg.keyboard.up('`')
    await pg.wait_for_function("/knee pain/.test(document.querySelector('textarea[data-upc-dict-box]').value)", timeout=10000)
    val = await pg.evaluate("[document.querySelector('textarea[data-upc-dict-box]').value, document.activeElement === document.querySelector('textarea[data-upc-dict-box]')]")
    check('holding ` listens ("Listening"), and letting go writes the words where the cursor was, after a space', val[0] == 'Pain: knee pain' and val[1], val)
    row = await pg.evaluate("[...document.querySelectorAll('[data-upc-dict-results] tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent))")
    check('and Results gets a row: the model, how long the speech was, how long writing took, the text', len(row) == 1 and row[0][0] == 'Moonshine Base' and float(row[0][1][:-2]) >= 1.5 and row[0][2].endswith(' s') and row[0][3] == 'knee pain', row)
    check('the backtick itself is not typed while dictating', '`' not in val[0])

    await pg.keyboard.press('`')
    await asyncio.sleep(0.3)
    check('a quick tap of ` types ` as usual', await pg.evaluate("document.querySelector('textarea[data-upc-dict-box]').value") == 'Pain: knee pain`')

    # with the microphone already open, the 0.3 s before the key and 0.25 s after it are kept
    await pg.evaluate("__engineCalls.length = 0")
    await pg.keyboard.down('`')
    await asyncio.sleep(1.0)
    await pg.keyboard.up('`')
    await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 2", timeout=10000)
    n = await pg.evaluate("__engineCalls.filter((c) => c[0] === 'run').map((c) => c[1])")
    check('the sound from 0.3 s before the key and 0.25 s after it is kept (the first word isn\'t lost)', len(n) == 1 and n[0] >= 16000 * 1.45, n)

    await pg.evaluate("(() => { const b = document.querySelector('textarea[data-upc-dict-box]'); b.value = 'Plan: . Review'; b.focus(); b.setSelectionRange(6, 6); })()")
    box = await pg.locator('[data-a=hold]').bounding_box()
    await pg.mouse.move(box['x'] + 10, box['y'] + 10)
    await pg.mouse.down()
    await asyncio.sleep(1.2)
    await pg.mouse.up()
    await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 3", timeout=10000)
    check('Hold to Dictate does the same with the mouse, at the cursor', await pg.evaluate("document.querySelector('textarea[data-upc-dict-box]').value") == 'Plan: knee pain. Review')

    calls = await pg.evaluate("__engineCalls.filter((c) => c[0] === 'run').map((c) => c[2])")
    check('Moonshine is given no vocabulary (it has no such thing)', calls and all(c == '' for c in calls), calls)
    await pg.click('[data-a=play]')
    pl = await pg.evaluate("[__played.length, __played[0] && __played[0].slice(0, 5)]")
    check('Play plays exactly what the model was given', pl == [1, 'blob:'], pl)

    # Test Phrases
    await pg.click('[data-a=test]')
    ph = await pg.evaluate("[document.querySelector('[data-upc-dict-test]').textContent, document.querySelector('.upc-dict-phrase').textContent]")
    check('Start Test shows the first phrase to say', 'Phrase 1 of 14' in ph[0] and ph[1] == 'Pain over supraspinatus and infraspinatus', ph)
    await pg.evaluate("window.__texts = ['Pain over supraspinator and infraspinatus.', 'Tenderness at the iliac Christ.', 'Wickness of extensor digitorum longus.']")
    for i in range(3):
        await pg.click('textarea[data-upc-dict-box]')
        await hold(pg, 0.6)
        await pg.wait_for_function("(n) => document.querySelectorAll('[data-upc-dict-results] tbody tr').length === n", arg=4 + i, timeout=10000)
    rows = await pg.evaluate("[...document.querySelectorAll('[data-upc-dict-results] tbody tr')].slice(0, 3).map((tr) => [...tr.cells].map((c) => c.textContent))")
    check('each phrase said is scored: put right by the clinic words ("supraspinator", "iliac Christ"), with what was heard beside it',
          rows[2][3] == 'Pain over supraspinatus and infraspinatus.' and rows[2][4] == 'Pain over supraspinator and infraspinatus.' and rows[2][5] == 'Yes' and rows[1][3] == 'Tenderness at the iliac crest.' and rows[1][5] == 'Yes', rows)
    check('a phrase with a word wrong: how many words were right', rows[0][5] == '4 of 5 words', rows[0])
    ph = await pg.evaluate("[document.querySelector('[data-upc-dict-test]').textContent, document.querySelector('textarea[data-upc-dict-box]').value]")
    check('and the next phrase comes up, the box showing only the last one written', 'Phrase 4 of 14' in ph[0] and ph[1] == 'Weakness of extensor digitorum longus.'.replace('Weakness', 'Wickness'), ph)
    sc = await pg.evaluate("[...document.querySelectorAll('[data-upc-dict-scores] tbody tr')].map((tr) => [...tr.cells].map((c) => c.textContent))")
    check('Scores adds them up per model: phrases, all right, words right, average time', sc == [['Moonshine Base', '3', '2', '93%', '0.1 s']], sc)
    await pg.click('[data-a=skip]')
    check('Skip moves on a phrase', 'Phrase 5 of 14' in await pg.evaluate("document.querySelector('[data-upc-dict-test]').textContent"))
    await pg.click('[data-a=stop]')
    check('Stop Test ends it', await pg.evaluate("!!document.querySelector('[data-a=test]')"))

    fx = await pg.evaluate("""(() => { const f = upcDictation.fixTerms; return [
      f('extensor digitorum longer'), f('Superaspinator'), f('The tendonitis around the iliac agrest'), f('Continue current exercise program.'),
      f('Hip abductors weak'), f('Hip aductors weak'), f('Paresthesia in the L5 dermatome.'), f('Trapezium'), f('Anterior talo fibular ligament'),
      f('Mcmurrays positive'), f('This is a test dictation'), f('Maybe I could cry'),
      upcDictation.tidy('Iliac Christ.', 'Tender at the', ''), upcDictation.tidy('[BLANK_AUDIO]', '', ''), upcDictation.tidy('The patient reports pain on stairs.', '', '')]; })()""")
    check('clinic words: near misses put right, UK spellings', fx[:4] == ['extensor digitorum longus', 'Supraspinatus', 'The tendonitis around the iliac crest', 'Continue current exercise programme.'], fx[:4])
    check('clinic words: opposites never swapped, a word as near to two terms left as heard, "L5" kept, real words kept',
          fx[4:9] == ['Hip abductors weak', 'Hip aductors weak', 'Paraesthesia in the L5 dermatome.', 'Trapezium', 'Anterior talo fibular ligament'], fx[4:9])
    check('clinic words: names written as the term is; everyday words left alone', fx[9:12] == ["McMurray's positive", 'This is a test dictation', 'Maybe I could cry'], fx[9:12])
    check('the words as they go in: lower case mid-sentence and no full stop on a short snippet; labels like [BLANK_AUDIO] dropped; a sentence kept as it is',
          fx[12:] == [' iliac crest', '', 'The patient reports pain on stairs.'], fx[12:])

    # Whisper with the clinic vocabulary
    await pg.select_option('select.upc-dict-model', 'Xenova/whisper-base.en')
    await pg.evaluate("__engineCalls.length = 0")
    await pg.click('textarea[data-upc-dict-box]')
    await hold(pg, 0.6)
    await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 7", timeout=10000)
    v = await pg.evaluate("[__engineCalls.filter((c) => c[0] === 'run').map((c) => c[2]), document.querySelector('[data-upc-dict-results] tbody tr').cells[0].textContent, document.querySelector('[data-upc-dict-vocab]').checked]")
    check('Whisper is given the clinic vocabulary first (on to start with), and the result says so', len(v[0]) == 1 and 'supraspinatus' in v[0][0].lower() and 'talofibular' in v[0][0] and v[1] == 'Whisper Base (English), vocabulary' and v[2], v)
    await pg.evaluate("window.__noVocab = true")
    await hold(pg, 0.6)
    await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 8", timeout=10000)
    v = await pg.evaluate("[document.querySelector('[data-upc-dict-results] tbody tr').cells[0].textContent, document.querySelector('[data-upc-dict-vocab-note]').textContent]")
    check('when the vocabulary run is thrown away, the plain run is used and the page says why', v == ['Whisper Base (English)', 'Clinic vocabulary not used for the last result: wrote the word list.'], v)
    await pg.evaluate("window.__noVocab = false; __engineCalls.length = 0")
    await pg.click('[data-upc-dict-vocab]')
    await pg.click('textarea[data-upc-dict-box]')
    await hold(pg, 0.6)
    await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 9", timeout=10000)
    v = await pg.evaluate("[__engineCalls.filter((c) => c[0] === 'run').map((c) => c[2]), document.querySelector('[data-upc-dict-results] tbody tr').cells[0].textContent]")
    check('Clinic vocabulary off: Whisper is given none', v == [[''], 'Whisper Base (English)'], v)
    await pg.evaluate("window.__gum = []; const g = navigator.mediaDevices.getUserMedia.bind(navigator.mediaDevices); navigator.mediaDevices.getUserMedia = (c) => { __gum.push(c.audio); return g(c); }; 0")
    await pg.click('[data-upc-dict-clean]')
    await pg.click('textarea[data-upc-dict-box]')
    await hold(pg, 0.6)
    await pg.wait_for_function("document.querySelectorAll('[data-upc-dict-results] tbody tr').length === 10", timeout=10000)
    v = await pg.evaluate("[__gum.map((a) => [a.echoCancellation, a.noiseSuppression, a.autoGainControl]), document.querySelector('[data-upc-dict-results] tbody tr').cells[0].textContent]")
    check('Sound cleaning off: the microphone reopens without Firefox\'s echo cancelling, noise reduction and level evening, and results say so', v == [[[False, False, False]], 'Whisper Base (English), no cleaning'], v)
    await pg.click('[data-upc-dict-clean]')
    check('"lumber flexion" is lumbar in notes', await pg.evaluate("upcDictation.fixTerms('Reduced lumber flexion')") == 'Reduced lumbar flexion')
    await pg.click('[data-upc-dict-vocab]')
    await pg.select_option('select.upc-dict-model', 'onnx-community/moonshine-base-ONNX')

    await pg.reload()
    await pg.wait_for_selector('.upc-dict select.upc-dict-model', timeout=10000)
    check('the model choice is kept on this PC', await pg.evaluate("document.querySelector('select.upc-dict-model').value") == 'onnx-community/moonshine-base-ONNX')
    check('the engine loads from https, not blob: (Halaxy\'s pages refuse scripts from blob: addresses)', 'T.env.useWasmCache = false;' in SCRIPT)
    check('no page errors (test page)', not errors, errors)
    await ctx.close()


async def test_note(browser):
    ctx = await context(browser)
    pg = await ctx.new_page()
    errors = []
    pg.on('pageerror', lambda e: errors.append(str(e)))
    await pg.goto('https://eu.halaxy.com/a/pr/555/patient/9001/clinical/category/note/id/7003')
    await pg.wait_for_function('window.ready === true', timeout=10000)
    await asyncio.sleep(1.3)   # the script looks for the note's editor once a second
    data = lambda k='note': pg.evaluate("(k) => eds[k].getData()", k)
    ed = '#n1 + .ck-editor .ck-editor__editable'
    await pg.click(ed)
    await pg.keyboard.type('Plan:')
    await pg.evaluate("window.__runDelay = 1200")
    await pg.keyboard.down('`')
    await pg.wait_for_function("!!document.querySelector('.upc-dict-mark.upc-dict-listen .icon-mic')", timeout=5000)
    await asyncio.sleep(1.0)
    await pg.keyboard.up('`')
    await pg.wait_for_function("!!document.querySelector('.upc-dict-mark.upc-dict-wait .icon-hourglass')", timeout=3000)
    mid = await data()
    check('in a note, holding ` shows a microphone mark where the words will go, then an hourglass while writing; the mark is never saved', 'upc-dict' not in mid and '`' not in mid, mid)
    await pg.keyboard.type(' today')
    await pg.wait_for_function("!document.querySelector('.upc-dict-mark')", timeout=10000)
    d = await data()
    check('the words go in where the key was held, even after typing on', d == '<p>Plan: knee pain today</p>', d)
    load = await pg.evaluate("__engineCalls.filter((c) => c[0] === 'load').map((c) => c[1])")
    check('notes use Whisper Base unless another model is chosen on the PC', load == ['Xenova/whisper-base.en'], load)
    pr = await pg.evaluate("__engineCalls.filter((c) => c[0] === 'run').map((c) => c[2])")
    check('... with the clinic vocabulary', len(pr) == 1 and 'Supraspinatus' in pr[0], pr)

    await pg.keyboard.press('Control+z')
    d = await data()
    check('one Undo takes the dictated words back in one step, leaving what was typed', d == '<p>Plan: today</p>', d)
    await pg.keyboard.press('Control+z')
    await pg.keyboard.press('Control+z')

    await pg.evaluate("window.__texts = ['Squats.', 'Lunges.']; window.__runDelay = 800")
    await pg.keyboard.press('End')
    await pg.keyboard.press('Enter')
    await hold(pg, 0.6)
    await pg.keyboard.press('Enter')
    await hold(pg, 0.6)
    marks = await pg.evaluate("document.querySelectorAll('.upc-dict-mark').length")
    await pg.wait_for_function("!document.querySelector('.upc-dict-mark')", timeout=10000)
    d = await data()
    check('holding ` again before the last is written queues it; each lands at its own mark', marks == 2 and 'Squats' in d and 'Lunges' in d and d.index('Squats') < d.index('Lunges'), [marks, d])

    await pg.keyboard.press('`')
    await asyncio.sleep(0.3)
    d = await data()
    check('a quick tap of ` types ` in a note', d.endswith('Lunges`</div>') or d.endswith('Lunges`</p>'), d)

    runs = await pg.evaluate("__engineCalls.filter((c) => c[0] === 'run').length")
    await pg.click('#m1 + .ck-editor .ck-editor__editable')
    await hold(pg, 0.6)
    await asyncio.sleep(0.5)
    d = await data('mail')
    check('a pop-up\'s editor on the note page (an email) is left alone: ` is typed', '`' in d and await pg.evaluate("__engineCalls.filter((c) => c[0] === 'run').length") == runs, d)

    # a microphone sending nothing at all: said, and opened afresh at the next press
    await pg.evaluate("window.__dead = true; const G = window.AudioBuffer; window.__origGCD = AudioBuffer.prototype.getChannelData; AudioBuffer.prototype.getChannelData = function (c) { const d = window.__origGCD.call(this, c); if (window.__dead && this.length < 100000) d.fill(0); return d; }; 0")
    await asyncio.sleep(0.6)   # the 0.3 s kept before the key is silent too
    await pg.click(ed)
    await hold(pg, 0.6)
    await pg.wait_for_function("[...document.querySelectorAll('.upc-toast')].some((t) => /no sound from the microphone/.test(t.textContent))", timeout=5000)
    await pg.evaluate("window.__dead = false; AudioBuffer.prototype.getChannelData = window.__origGCD; 0")
    check('a microphone sending nothing at all: said in a toast, nothing written, no mark left', await pg.evaluate("!document.querySelector('.upc-dict-mark')"))

    await pg.evaluate("eds.note.enableReadOnlyMode('published')")
    await pg.click(ed)
    await hold(pg, 0.6)
    await asyncio.sleep(0.5)
    check('a published note (read only) is left alone', await pg.evaluate("!document.querySelector('.upc-dict-mark') && __engineCalls.filter((c) => c[0] === 'run').length") == runs)
    check('no page errors (note)', not errors, errors)
    await ctx.close()


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch(args=['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', '--autoplay-policy=no-user-gesture-required'])
        await test_page(browser)
        await test_note(browser)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
