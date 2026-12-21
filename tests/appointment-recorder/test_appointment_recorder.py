"""
Test for the Appointment recorder, against a mock Halaxy note page and recordings organisation, with a fake microphone
(invented devices, a recorder that makes small Ogg chunks, a level the test sets). Clock: 25-Nov-2026 10:00, fake.

Checks: the note page gets a strip above the editor (microphone list, Start Appointment); Start opens the recorder window,
which asks for the saved microphone in mono and records Ogg; chunks are saved on this PC every 5 seconds; the strip shows
the time, the level as bars and Finish Appointment; another note's page says another appointment is being recorded;
the microphone list leaves out "Monitor of" devices, and changing it starts a new part on that microphone; 30 seconds
of silence shows "No sound"; Finish stops it, the window closes, and each part is attached to the organisation, titled
"Recording 2026-11-25 10:00 CH" (" part 2"), never with a name, with the recorder's comment; the strip then offers
Continue Recording and Download Recording; Patients > Recordings lists it; a window closed mid-recording is marked
stopped and its part still goes to Halaxy; copies older than 2 days are deleted through Halaxy's Delete pop-up, only the
recorder's own; recordings older than 14 days leave the PC.

The Heidi step, against a mock Heidi (its test labels as on the real one, its answers from a mock API): after Finish the
recorder window goes to Heidi, which gets the recording as one Ogg file, starts a new session, uploads it and waits for
Heidi's completed note; the note goes into the empty note (the editor covered meanwhile), the window closes, and Undo
takes it out again. Heidi refusing the file is said on the note with Send to Heidi; sending again into a note with text
asks, and Add Below puts it after the text. A note left before Heidi finishes (the clinician moved on in Halaxy) is
opened in a new tab and the note put in there.

Run:  python3 tests/appointment-recorder/test_appointment_recorder.py
"""
import asyncio, datetime, json, re, subprocess, sys, urllib.parse
from pathlib import Path
from playwright.async_api import async_playwright

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / 'tests'))
from fakeclock import until, idle, run  # noqa: E402

HERE = Path(__file__).resolve().parent
if not (HERE / 'node_modules' / 'opus-recorder').exists():
    subprocess.run(['npm', 'install', '--no-audit', '--no-fund', '--no-package-lock', '--silent'], cwd=HERE, check=True)
ENCODER = (HERE / 'node_modules' / 'opus-recorder' / 'dist' / 'encoderWorker.min.js').read_bytes()
CORE = (ROOT / 'beta' / 'core.user.js').read_text().replace('perMinute: 45,', 'perMinute: 100000,')
# A session's hour warning and two-hour stop, shortened to 2 and 3 minutes so the test can reach them.
SCRIPT = (ROOT / 'beta' / 'appointment-recorder.user.js').read_text()
assert 'warnMs: 75 * 60e3, maxMs: 2 * 3600e3' in SCRIPT
SCRIPT = SCRIPT.replace('warnMs: 75 * 60e3, maxMs: 2 * 3600e3', 'warnMs: 120e3, maxMs: 180e3')
NOW = datetime.datetime(2026, 11, 25, 10, 0, tzinfo=datetime.timezone.utc)
FAILS = []
S = {'cal': [], 'files': [], 'uploads': [], 'deleted': [], 'blobs': {}, 'heidi': [], 'refuse': False, 'slow': False, 'landing': 'fresh', 'heidi_loads': 0}


def check(name, ok, detail=''):
    print(('PASS ' if ok else 'FAIL ') + name + ('' if ok else '  ' + str(detail)[:700]))
    if not ok:
        FAILS.append(name)


# The fake microphone, in every page and in the recorder window.
FAKE_MIC = r"""
(() => {
  window.__mic = { level: 0.4, calls: [], recorders: [], streams: [] };
  const DEVS = [
    { deviceId: 'mic-a', groupId: 'g1', kind: 'audioinput', label: 'Desk Microphone' },
    { deviceId: 'mic-b', groupId: 'g2', kind: 'audioinput', label: 'USB Microphone' },
    { deviceId: 'mon', groupId: 'g3', kind: 'audioinput', label: 'Monitor of Built-in Audio' },
    { deviceId: 'spk', groupId: 'g4', kind: 'audiooutput', label: 'Speakers' },
  ];
  window.__mic.devs = DEVS;   // the test unplugs and plugs microphones back in
  class Track extends EventTarget { constructor(d) { super(); this.d = d; this.label = d.label; this.kind = 'audio'; this.readyState = 'live'; this.muted = false; } getSettings() { return { deviceId: this.d.deviceId, channelCount: 1 }; } stop() { this.stopped = true; this.readyState = 'ended'; } }
  class Stream { constructor(d) { this.t = [new Track(d)]; } getAudioTracks() { return this.t; } getTracks() { return this.t; } }
  const md = navigator.mediaDevices || {};
  md.getUserMedia = async (c) => {
    window.__mic.calls.push(JSON.parse(JSON.stringify(c)));
    const want = c.audio && c.audio.deviceId && c.audio.deviceId.exact;
    const d = want ? DEVS.find((x) => x.deviceId === want) : DEVS.find((x) => x.kind === 'audioinput');
    if (!d) { const e = new Error('not found'); e.name = want ? 'OverconstrainedError' : 'NotFoundError'; throw e; }
    const s = new Stream(d);
    window.__mic.streams.push(s);
    return s;
  };
  md.enumerateDevices = async () => DEVS.map((d) => Object.assign({}, d));
  class Recorder extends EventTarget {
    static isTypeSupported(t) { return /ogg/.test(t); }
    constructor(s, o) { super(); this.stream = s; this.mimeType = o.mimeType; this.bits = o.audioBitsPerSecond; this.state = 'inactive'; window.__mic.recorders.push(this); }
    emit() { const b = new Blob(['OggS' + 'x'.repeat(2000)], { type: 'audio/ogg' }); if (this.ondataavailable) this.ondataavailable({ data: b }); }
    start(ms) { this.state = 'recording'; this.timer = setInterval(() => this.emit(), ms); }
    requestData() { this.emit(); }
    stop() { clearInterval(this.timer); this.emit(); this.state = 'inactive'; setTimeout(() => this.dispatchEvent(new Event('stop')), 10); }
  }
  window.MediaRecorder = Recorder;
  window.AudioContext = class {
    constructor() { this.state = 'running'; this.sampleRate = 48000; }
    createAnalyser() {
      return { fftSize: 1024, smoothingTimeConstant: 0, get frequencyBinCount() { return this.fftSize / 2; },
        getFloatFrequencyData(a) { const l = window.__mic.level; for (let i = 0; i < a.length; i++) a[i] = l > 0 ? -90 + 55 * l * (0.6 + 0.4 * Math.sin(i)) : -140; },
        getFloatTimeDomainData(a) { const l = window.__mic.dead ? 0 : Math.max(window.__mic.level, 0.0004); for (let i = 0; i < a.length; i++) a[i] = (i % 2 ? 1 : -1) * l * 0.5; } };
    }
    createMediaStreamSource(s) { return { s, connect() {}, disconnect() { this.gone = true; } }; }
    createMediaStreamDestination() { return { stream: new Stream({ deviceId: 'mix', label: 'mix' }) }; }
    close() { this.state = 'closed'; }
    resume() { this.state = 'running'; return Promise.resolve(); }
  };
})();
"""

MENU = ("<div id='mainMenu'><ul><li class='mainmenu-item'><a class='mainmenu-link'><span class='mainmenu-link-label'>Patients</span></a>"
        "<ul><li><a class='mainmenu-sublink' href='/a/pr/555/patient/'>Patient List</a></li></ul></li></ul></div>")
# A stand-in for Halaxy's CKEditor: the parts the recorder uses (getData, data.processor.toView, data.toModel,
# model.change with setSelection, insertContent, execute('undo')), keeping the note as HTML.
FAKE_EDITOR = r"""
window.fakeEditor = function (html) {
  const ed = { content: html, isReadOnly: false, undos: [], ui: { view: {} },
    getData() { return ed.content; },
    data: { get: () => ed.content, processor: { toView: (h) => ({ view: h }) }, toModel: (v) => ({ model: v.view }) },
    model: { document: { getRoot: () => ({ root: true }) },
      change(fn) { const w = { sel: 'end', createRangeIn: () => ({ all: true }), setSelection(a, b) { w.sel = a && a.all ? 'all' : b === 'end' ? 'end' : 'other'; } }; ed.w = w; fn(w); },
      insertContent(frag) { ed.undos.push(ed.content); ed.content = ed.w.sel === 'all' ? frag.model : ed.content + frag.model; } },
    execute(cmd) { if (cmd === 'undo' && ed.undos.length) ed.content = ed.undos.pop(); } };
  return ed;
};
"""
NOTES = {7003: '<p>Existing text</p>'}


def note_page(n):
    return ("<!doctype html><html><head><title>Clinical note | Halaxy</title><style>.halaxy-own { color: red; }</style></head><body class='vs-theme-default'>" + MENU +
            "<div id='headerWrapper'></div><div id='content'><h2>Clinical Note</h2><div class='note-area'><div class='ck ck-editor'><div class='ck-editor__main'>"
            "<div class='ck-editor__editable' contenteditable='true'></div></div></div></div></div>"
            "<script>window.HkUser = { pracName: 'Cara Hale', pracID: 11 }; window.Hk = { jwt: 'jwt-test' };" + FAKE_EDITOR +
            "document.querySelector('.ck-editor__editable').ckeditorInstance = fakeEditor(%s);</script></body></html>") % json.dumps(NOTES.get(n, ''))


# A mock Heidi: the elements the step uses, with Heidi's test labels; its upload and consult-note requests go to the
# mock API below. Its note is drawn as Heidi draws it (bold, underlined heading this time).
HEIDI_PAGE = r"""<!doctype html><html><head><title>Heidi</title></head><body><div id='app'></div><script>
const app = document.getElementById('app');
let n = 0;
function topBar() { return "<button data-testid='session-toolbar-cta-main'>New session</button>"; }
let empty = false;
let plain = false;
let newUp = false;   // Heidi's upload sent another way, one the step doesn't recognise (CH, 10 Dec 2026)
let sheet = false;   // the menu without its test label (found by its name)   // as on Heidi: New session does nothing on a session with nothing recorded
function bindNew() { app.querySelector('[data-testid=session-toolbar-cta-main]').onclick = () => { if (empty) return; n++; history.pushState(null, '', '/en/scribe/sessions/1234567890123456789012345' + n); session(); }; }
function today() { const d = new Date(); const h = d.getHours(); return 'Today ' + String(h % 12 || 12).padStart(2, '0') + ':' + String(d.getMinutes()).padStart(2, '0') + (h < 12 ? ' AM' : ' PM'); }
function home() { app.innerHTML = topBar() + "<button data-testid='resume-recording-button'>Resume</button><button data-testid='start-recording-dropdown'>v</button><div class='tiptap ProseMirror'><p>Someone else's old session</p></div>"; bindNew(); }
function session() {
  empty = true;
  app.innerHTML = topBar() + "<button type='button'>" + today() + "</button><button data-testid='start-recording-button'>Transcribe</button><button " + (plain ? "" : "data-testid='start-recording-dropdown' ") + "aria-label='Open transcription mode menu' aria-expanded='false' disabled data-disabled=''>v</button><div id='menu'></div><div id='dlg'></div><div class='tiptap ProseMirror' id='ed'></div>";
  bindNew();
  // As on Heidi: the menu is inactive while the session is still loading (CH, 26 Nov 2026: pressed then, it stayed shut).
  const trig = app.querySelector('[aria-label="Open transcription mode menu"]');
  setTimeout(() => { trig.disabled = false; trig.removeAttribute('data-disabled'); }, 3000);
  trig.addEventListener('pointerdown', () => {
    if (trig.disabled) return;
    trig.setAttribute('aria-expanded', 'true');
    const m = document.getElementById('menu');
    if (sheet) {   // a narrow window: a "Session type" sheet, items without test labels (CH, 27 Nov 2026)
      m.innerHTML = "<div role='dialog'><h2>Session type</h2><div tabindex='0'><span>Transcribe</span></div><div tabindex='0'><span>Dictate</span></div><div tabindex='0' id='upf'><span>Upload file</span></div></div>";
      m.querySelector('#upf').addEventListener('click', () => { m.innerHTML = ''; const d = document.getElementById('dlg'); d.innerHTML = "<input type='file' accept='.mp3,.wav,.ogg,audio/ogg'>"; d.firstChild.addEventListener('change', upload); outside(d); });
      return;
    }
    m.innerHTML = "<div role='menuitem' data-testid='start-recording-dropdown-upload'>Upload session audio</div>";
    m.firstChild.addEventListener('click', () => { m.innerHTML = ''; const d = document.getElementById('dlg'); d.innerHTML = "<input type='file' data-testid='upload-audio-file-input-input' accept='.ogg,audio/ogg'>"; d.firstChild.addEventListener('change', upload); outside(d); });
  });
}
// As Heidi's dialogs: a press anywhere outside the upload box closes it (CH, 1 Dec 2026: a press on the cover did).
function outside(d) { const h = (e) => { if (!d.contains(e.target)) { d.innerHTML = ''; document.removeEventListener('pointerdown', h); } }; document.addEventListener('pointerdown', h); }
function upload(e) {
  empty = false;
  const f = e.target.files[0];
  const sid = location.pathname.split('/').pop();
  const x = new XMLHttpRequest();
  x.open('GET', 'https://uk.api.heidihealth.com/api/test/refuse');
  x.onload = () => {
    if (x.responseText === 'yes') { document.getElementById('dlg').innerHTML = '<p>Unsupported file type</p>'; return; }
    const fd = new FormData(); fd.append('upload_file', f); fd.append('starttime', 'now');
    if (newUp) { fetch('https://uk.api.heidihealth.com/api/v3/ml-scribe/sessions/' + sid + '/audio-file', { method: 'POST', body: fd }).then(() => { if (!sheet) poll(sid); }); return; }
    const u = new XMLHttpRequest(); u.open('POST', 'https://uk.api.heidihealth.com/api/v1/ml-scribe/sessions/' + sid + '/upload-audio'); u.onload = () => { if (!sheet) poll(sid); }; u.send(fd);   // narrow: no note panel, so the page doesn't fetch the note
  };
  x.send();
}
function poll(sid) {
  const x = new XMLHttpRequest();
  x.open('GET', 'https://uk.api.heidihealth.com/api/v2/ml-scribe/sessions/' + sid + '/consult-note');
  x.onload = () => { const c = JSON.parse(x.responseText).consult_notes[0]; if (c.status === 'SHORT') { document.getElementById('ed').innerHTML = '<p>The transcript was too short to create a note</p>'; window.onbeforeunload = (e) => { e.preventDefault(); e.returnValue = 'Leave?'; }; return; } if (c.status === 'COMPLETED') document.getElementById('ed').innerHTML = "<p data-x='1'><strong><u>Subjective:</u></strong></p><p class='y'>- Knee pain</p><p>- Better on stairs</p><p></p><p>Plan:</p><p>- Squats</p>"; else setTimeout(() => poll(sid), 1000); };
  x.send();
}
// Heidi often opens on a new, empty session of its own (after a moment); the test says which.
const lx = new XMLHttpRequest();
lx.open('GET', 'https://uk.api.heidihealth.com/api/test/landing');
lx.onload = () => { plain = /plain/.test(lx.responseText); sheet = /sheet/.test(lx.responseText); newUp = /newupload/.test(lx.responseText);
  // Not signed in (CH, 21 Dec 2026): Heidi's sign-in screen on its own site; signing in reloads the page.
  if (/signedout/.test(lx.responseText) && !sessionStorage.getItem('upcIn')) {
    app.innerHTML = "<h2>Welcome back</h2><input type='email' placeholder='Email'><input type='password'><button id='login'>Log in</button>";
    app.querySelector('#login').onclick = () => { sessionStorage.setItem('upcIn', '1'); location.reload(); };
    return;
  }
  home();
  if (/fresh/.test(lx.responseText)) setTimeout(() => { n++; history.replaceState(null, '', '/en/scribe/sessions/1234567890123456789012345' + n); session(); }, 700); };
lx.send();
</script></body></html>"""
NOTE_IN = '<p><strong><u>Subjective:</u></strong><br>- Knee pain<br>- Better on stairs</p><p><strong>Plan:</strong><br>- Squats</p>'   # single-spaced (CH, 26 Nov 2026), headings bold (2 Dec)
LIST_PAGE = ("<!doctype html><html><head><title>Patients | Halaxy</title></head><body>" + MENU +
             "<div id='headerWrapper'></div><div id='content'>Patient list</div><script>window.HkUser = { pracName: 'Cara Hale' }; window.Hk = { jwt: 'jwt-test' };</script></body></html>")
ATTACH_POPUP = ("<form name='form' method='post' id='fileupload' class='js-file-edit-form' data-upload-url='/api/v2/practitioner/file/upload/files?_locale=1'>"
                "<input type='hidden' name='form[_token]' value='tok-up'></form>")


async def halaxy(route):
    req = route.request
    u = urllib.parse.urlparse(req.url)
    path = u.path
    form = dict(urllib.parse.parse_qsl(req.post_data or '')) if req.method == 'POST' and 'urlencoded' in (req.headers.get('content-type') or '') else {}

    async def js(o):
        await route.fulfill(body=json.dumps(o), content_type='application/json')

    if re.search(r'^/a/pr/555/organisation/78972/?$', path):
        cards = ''.join("<div class='card attachment-file-card' data-href='/a/file/get/f%d.ogg'><h6>%s</h6><div>25-Nov-2026</div><div class='text-truncate'>%s</div></div><div class='dropdown-menu'><a data-modal-href='/a/pr/555/file/edit/%d'>Edit</a>"
                        "<a class='dropdown-item ajax text-danger' href='/a/pr/555/file/delete/%d' title='Delete this file'>Delete</a></div>" % (f['id'], f['title'], f['comments'], f['id'], f['id']) for f in reversed(S['files']))
        return await route.fulfill(body="<html><body><div class='card'><div class='card-header'><h2>Attachments</h2></div>%s</div></body></html>" % cards, content_type='text/html')
    if path.endswith('/file/upload/organisation/78972'):
        if req.method == 'GET':
            return await js({'status': 'FORM', 'message': ATTACH_POPUP})
        fid = 800 + len(S['files']) + len(S['deleted'])
        S['files'].append({'id': fid, 'title': form['form[files][1][title]'], 'comments': form['form[files][1][comments]'], 'blob': S['blobs'].get(form.get('form[files][1][fileEntity]'))})
        return await js({'status': 'REFRESH'})
    if path.endswith('/practitioner/file/upload/files'):
        body = (req.post_data_buffer or b'').decode('latin-1')
        m = re.search(r'filename="([^"]+)"\r\nContent-Type: ([^\r]+)', body)
        S['uploads'].append({'name': m.group(1) if m else None, 'type': m.group(2) if m else None, 'auth': req.headers.get('authorization'), 'size': len(body)})
        raw = req.post_data_buffer or b''
        i = raw.find(b'\r\n\r\n', raw.find(b'filename=')) + 4
        S['blobs']['9%03d' % len(S['uploads'])] = raw[i:raw.find(b'\r\n--', i)]   # the file itself, served back from /a/file/get/
        return await js({'files': [{'id': '9%03d' % len(S['uploads'])}]})
    m = re.search(r'^/a/file/get/f(\d+)\.ogg$', path)
    if m:
        f = next((f for f in S['files'] if f['id'] == int(m.group(1))), None)
        return await route.fulfill(status=200 if f else 404, body=(f and f.get('blob')) or b'', content_type='video/ogg')
    m = re.search(r'/file/edit/(\d+)$', path)
    if m:
        f = next(f for f in S['files'] if f['id'] == int(m.group(1)))
        return await js({'status': 'FORM', 'message': "<form id='fileupload'><div data-href='/a/file/get/f%d.ogg'></div><input name='form[title]' value='%s'><textarea name='form[comments]'>%s</textarea>"
                         "<input type='hidden' name='form[_token]' value='tf'></form>" % (f['id'], f['title'], f['comments'])})
    m = re.search(r'/file/delete/(\d+)(/([a-z0-9]+))?$', path)
    if m:
        fid = int(m.group(1))
        if not m.group(2):
            return await js({'status': 'FORM', 'message': "<p>Delete this file?</p><a class='btn btn-outline-primary btn-cancel' href='/a/pr/555/patient/1'>Cancel</a>"
                             "<a class='btn btn-outline-danger ajax' href='/a/pr/555/file/delete/%d/abc123'>Delete</a>" % fid})
        S['deleted'].append(fid)
        S['files'] = [f for f in S['files'] if f['id'] != fid]
        return await js({'status': 'REFRESH'})
    # The practitioner's calendar today (the finish time): Patient 9001 booked 09:36 to 10:06, the next at 10:06.
    if path.endswith('/lookup/practitioner'):
        return await js([{'id': 11, 'name': 'Practitioner One'}, {'id': 12, 'name': 'Practitioner Two'}])
    if path.endswith('/calendar/json'):
        S['cal'].append(urllib.parse.parse_qs(urllib.parse.urlparse(req.url).query))
        t0 = int(NOW.timestamp())
        return await js({'payload': {'events': [
            {'id': 501, 'type': 'appointment', 'linkPaGId': 9001, 'practitionerID': 11, 'start': t0 - 24 * 60, 'end': t0 + 6 * 60, 'appointmentStatus': ''},
            {'id': 502, 'type': 'appointment', 'linkPaGId': 9555, 'practitionerID': 11, 'start': t0 + 6 * 60, 'end': t0 + 51 * 60, 'appointmentStatus': ''},
            {'id': 503, 'type': 'appointment', 'linkPaGId': 9001, 'practitionerID': 11, 'start': t0 - 5 * 86400, 'end': t0 - 5 * 86400 + 1800, 'appointmentStatus': 'cancelled'}]}})
    m = re.search(r'^/a/pr/555/note/(\d+)$', path)
    if m:
        n = int(m.group(1))
        return await js({'id': n, 'content': '<p>Not read</p>', 'patient': {'name': 'Patient %d' % (n + 2000), 'linkPaGId': n + 2000},
                         'notePractitionerName': 'Practitioner One', 'assignedPractitionerName': 'Practitioner Two', 'date': {'date': '25-Nov-2026', 'time': '09:55'}})
    m = re.search(r'/clinical/category/note/id/(\d+)', path)
    if m:
        return await route.fulfill(body=note_page(int(m.group(1))), content_type='text/html')
    await route.fulfill(body=LIST_PAGE, content_type='text/html')


async def heidi_api(route):
    req = route.request
    path = urllib.parse.urlparse(req.url).path
    cors = {'Access-Control-Allow-Origin': '*'}
    if path == '/api/test/landing':
        return await route.fulfill(body=S['landing'], headers=cors)
    if path == '/api/test/refuse':
        return await route.fulfill(body='yes' if S['refuse'] else 'no', headers=cors)
    if path.endswith('/upload-audio') or path.endswith('/audio-file'):
        body = (req.post_data_buffer or b'').decode('latin-1')
        m = re.search(r'filename="([^"]+)"\r\nContent-Type: ([^\r]+)', body)
        S['heidi'].append({'name': m.group(1) if m else None, 'type': m.group(2) if m else None, 'size': len(body), 'sid': path.split('/')[-2]})
        return await route.fulfill(body='true', content_type='application/json', headers=cors)
    if path.endswith('/consult-note'):
        done = not S['slow']
        if S.get('short'):
            return await route.fulfill(body=json.dumps({'consult_notes': [{'id': 'c1', 'status': 'SHORT', 'note': '', 'content_type': 'MARKDOWN'}]}), content_type='application/json', headers=cors)
        c = {'id': 'c1', 'status': 'COMPLETED' if done else 'CREATED', 'note': '**Subjective:**\n- Knee pain' if done else '', 'content_type': 'MARKDOWN'}
        return await route.fulfill(body=json.dumps({'consult_notes': [c]}), content_type='application/json', headers=cors)
    await route.fulfill(status=404, body='', headers=cors)


async def _true(v):
    return v


async def _true_async(coro, test):
    return test(await coro)


async def _state_is(pg, rid, state):
    h = await heidi_state(pg, rid)
    return bool(h) and h.get('state') == state


async def _note_is(pg, html):
    return await pg.evaluate("document.querySelector('.ck-editor__editable').ckeditorInstance.getData()") == html


async def _err_has(pg, rid, text):
    h = await heidi_state(pg, rid)
    return bool(h) and h.get('state') == 'failed' and text in (h.get('error') or '')


async def _text_has(pg, rid, text):
    h = await heidi_state(pg, rid)
    return bool(h) and text in (h.get('text') or '')


async def heidi_state(pg, rid):
    return await pg.evaluate("(id) => JSON.parse(localStorage.getItem('upc-rec:heidi:' + id) || 'null')", rid)


async def until_py(pg, fn, timeout=60, what=''):
    """Move the fake clock on until the Python check is true."""
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while True:
        v = await fn()
        if v:
            return v
        if loop.time() > end:
            raise TimeoutError('not true: ' + what)
        try:
            await idle(pg, 500)
        except Exception as e:
            if 'closed' not in str(e).lower():
                raise
            await asyncio.sleep(0.1)


async def closed(pg, win, timeout=30):
    """Move the fake clock on until the recorder window has closed itself (moving the clock while it closes may fail)."""
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while not win.is_closed():
        if loop.time() > end:
            raise TimeoutError('the recorder window is still open')
        try:
            await idle(pg, 500)
        except Exception as e:
            if 'closed' not in str(e).lower():
                raise
            await asyncio.sleep(0.1)


async def files_until(pg, n, timeout=60):
    """Move the fake clock on until the organisation has n files."""
    loop = asyncio.get_running_loop()
    end = loop.time() + timeout
    while len(S['files']) < n:
        if loop.time() > end:
            raise TimeoutError('only %d files' % len(S['files']))
        await idle(pg, 1000)


async def setup(ctx):
    """A browser context set up as one of the clinic's PCs (its own storage)."""
    await ctx.route('https://eu.halaxy.com/**', halaxy)
    await ctx.route('https://cdn.jsdelivr.net/npm/opus-recorder@8.0.5/dist/encoderWorker.min.js', lambda r: r.fulfill(body=ENCODER, content_type='application/javascript'))

    async def heidi_page(r):
        S['heidi_loads'] += 1
        await r.fulfill(body=HEIDI_PAGE, content_type='text/html')
    await ctx.route('https://scribe.heidihealth.com/**', heidi_page)
    await ctx.route('https://uk.api.heidihealth.com/**', heidi_api)
    await ctx.add_init_script(FAKE_MIC)
    # Halaxy pages only (the recorder window is a blank page the scripts don't run in, as on the PCs).
    await ctx.add_init_script("if (location.href.indexOf('https://eu.halaxy.com/a/pr/') === 0) {\n" + CORE + "\n}")
    await ctx.add_init_script("if (location.href.indexOf('https://eu.halaxy.com/a/pr/') === 0) document.addEventListener('DOMContentLoaded', function () {\n" + SCRIPT + "\n});")
    await ctx.add_init_script("if (location.hostname === 'scribe.heidihealth.com') {\n" + SCRIPT + "\n}")   # at the page's start, as the loader runs it


async def main():
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        ctx = await browser.new_context(viewport={'width': 1300, 'height': 900}, timezone_id='Europe/London')
        await ctx.clock.install(time=NOW.isoformat())
        await setup(ctx)
        pg = await ctx.new_page()
        errors = []
        pg.on('pageerror', lambda e: errors.append(str(e)))
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/9001/clinical/category/note/id/7001')
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=start]')")
        place = await pg.evaluate("(() => { const s = document.querySelector('.upc-rec-strip'); return [s.nextElementSibling.className, s.textContent.trim(), [...s.querySelectorAll('select option')].map((o) => o.textContent)]; })()")
        check('note page: a strip just above the editor with a microphone list and Start Appointment', place[0] == 'ck ck-editor' and 'Start appointment' in place[1] and place[2] == ['Default microphone'], place)

        # ---- the microphone checked before the session (CH, 4 Dec 2026)
        await pg.evaluate("__mic.dead = true; window.__audios = 0; const A = window.Audio; window.Audio = function (u) { window.__audios++; return new A(u); }; UPC.storage('upc-rec:').set('micChecked', 0); upcAppointmentRecorder.micCheck(false); 0")
        await until_py(pg, lambda: pg.evaluate("!!document.querySelector('[data-upc-dialog=upc-rec-mic-check]')"), what='the check before the session')
        mc = await pg.evaluate("[document.querySelector('[data-upc-dialog=upc-rec-mic-check]').textContent, __mic.calls.length, __mic.streams.every((s) => s.t.every((t) => t.stopped))]")
        await until_py(pg, lambda: pg.evaluate("window.__audios >= 1"), what='the alarm')
        check('before the session, a note opened after 10 minutes: the microphone listened to (twice: opening may wake it), let go, and nothing at all heard: "Microphone Not Working" and the alarm',
              'Microphone Not Working' in mc[0] and "The microphone isn't picking anything up: unplug it and plug it back in." in mc[0] and mc[1] == 2 and mc[2], mc)
        await pg.evaluate("upcAppointmentRecorder.micCheck(false); 0")
        await idle(pg, 3000)
        check('... checked again only after 10 minutes', await pg.evaluate("__mic.calls.length") == 2)
        await pg.evaluate("__mic.dead = false")
        await pg.click('[data-upc-dialog=upc-rec-mic-check] [data-a=mic-again]')
        await until_py(pg, lambda: pg.evaluate("!document.querySelector('[data-upc-dialog=upc-rec-mic-check]')"), what='the pop-up closes')
        check('unplugged and plugged back in: Check Again hears it and the pop-up closes', await pg.evaluate("__mic.calls.length") == 3)

        # ---- the finish time, worked out (CH's design, 3 Dec 2026): booked 10:00 to 10:45, the next booking at 10:45
        hc = await pg.evaluate('''async () => { const S = UPC.storage('upc-rec:'), got = [];
          const h = (e) => got.push(JSON.parse(e.detail).message); document.addEventListener('upc-loader-error', h);
          S.set('heidi:hc1', { state: 'failed' }); S.set('heidi:hc2', { state: 'done' }); S.set('heidi:hc3', { state: 'failed' });
          S.set('hcPending', [{ id: 'hc1', message: 'Heidi has changed: one', at: Date.now() - 16 * 60e3 }, { id: 'hc2', message: 'Heidi has changed: two', at: Date.now() - 16 * 60e3 }, { id: 'hc3', message: 'Heidi has changed: three', at: Date.now() - 60e3 }]);
          await upcAppointmentRecorder.flushReports(); document.removeEventListener('upc-loader-error', h);
          const left = S.get('hcPending', []).map((x) => x.id); ['hc1', 'hc2', 'hc3'].forEach((k) => S.del('heidi:' + k)); S.del('hcPending'); return [got, left]; }''')
        check('a failed send reaches the health check only if still failed 15 minutes on (sent again since: dropped; newer: kept)', hc == [['Heidi has changed: one'], ['hc3']], hc)
        fp = await pg.evaluate('''() => { const F = upcAppointmentRecorder.finishPlan, T = (h, m) => Date.UTC(2026, 10, 25, h, m);
          const base = { start: T(10, 0), end: T(10, 45), next: T(10, 45), arrivedAt: null, prevEnd: null, lateMs: 5 * 60e3, giveMs: 5 * 60e3 };
          const hm = (p) => [new Date(p.by).toISOString().slice(11, 16), new Date(p.full).toISOString().slice(11, 16), p.why];
          const run = (o) => hm(F(Object.assign({}, base, o)));
          return [run({ recStart: T(10, 3) }), run({ recStart: T(10, 10), prevEnd: T(10, 8) }), run({ recStart: T(10, 10), prevEnd: T(10, 8), next: T(11, 30) }),
            run({ recStart: T(10, 10), prevEnd: T(10, 8), next: T(10, 52) }), run({ recStart: T(10, 10) }), run({ recStart: T(10, 10), prevEnd: T(10, 9), arrivedAt: T(10, 8) }),
            run({ recStart: T(10, 10), arrivedAt: T(9, 58) }), run({ recStart: T(10, 20), prevEnd: T(10, 18) }), run({ recStart: T(10, 10), prevEnd: T(10, 8), giveMs: 0 }),
            [UPC.settings.def('recorder.chimeFirst').def, UPC.settings.def('recorder.chimeSecond').def, UPC.settings.def('recorder.lateAfter').def, UPC.settings.def('recorder.giveBack').def, UPC.settings.def('recorder.chimes').def]]; }''')
        check('finish time: on time, the booked end', fp[0] == ['10:45', '10:48', 'on time'], fp[0])
        check('finish time: the practitioner running late (their last recording ended after this start) and the next would be delayed: half the lost time given back (10:10 start: by 10:50, full time 10:55)', fp[1] == ['10:50', '10:55', 'practitioner'], fp[1])
        check('... the next booking not delayed: full time', fp[2] == ['10:55', '10:55', 'practitioner'], fp[2])
        check('... the next booking a little later: up to its start, never past full time', fp[3] == ['10:52', '10:55', 'practitioner'], fp[3])
        check('finish time: the patient late (nothing says the practitioner was behind): the booked end, nothing given back', fp[4] == ['10:45', '10:55', 'patient'], fp[4])
        check('finish time: Arrived marked late counts first (the patient late, even if the practitioner was behind too)', fp[5] == ['10:45', '10:55', 'patient'], fp[5])
        check('finish time: Arrived marked in time, started late: the practitioner was behind', fp[6] == ['10:50', '10:55', 'practitioner'], fp[6])
        check('finish time: at most 5 minutes given back (20 late: by 10:50, full 11:05)', fp[7] == ['10:50', '11:05', 'practitioner'], fp[7])
        check('finish time: nothing given back when that setting is 0', fp[8] == ['10:45', '10:55', 'practitioner'], fp[8])
        check('Clinic settings: chimes on, at 10 and 5 minutes before; late from 5 minutes; at most 5 minutes given back', fp[9] == [10, 5, 5, 5, 'on'], fp[9])

        # ---- Start
        await pg.evaluate("localStorage.setItem('upc-rec:mic', JSON.stringify({ id: 'mic-a', label: 'Desk Microphone' }))")
        # A window of the recorder's name left on Heidi (up to 0.3.2 the recorder window went there; CH, 25 Nov 2026: Start then did nothing)
        await pg.evaluate("window.open('https://scribe.heidihealth.com/', 'upc-recorder', 'popup=yes,width=540,height=460'); 0")
        await until_py(pg, lambda: _true(any('heidihealth' in x.url for x in ctx.pages)), what='the old window on Heidi')
        await pg.click('.upc-rec-strip [data-a=start]')
        await idle(pg, 1000)
        pop = [x for x in ctx.pages if x is not pg and 'heidihealth' not in x.url][0]
        check('not both windows at once: only the recorder\'s at first', len([x for x in ctx.pages if 'heidihealth' in x.url]) == 0, [x.url for x in ctx.pages])
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=finish]')", timeout=30)
        await until_py(pg, lambda: _true(any('heidihealth' in x.url for x in ctx.pages)), what='Heidi\'s window')
        hw = [x for x in ctx.pages if 'heidihealth' in x.url][0]
        loads = S['heidi_loads']
        check('Start works even with a window of the recorder\'s name left on Heidi: it is brought back and used', len(ctx.pages) == 3 and pop.url.startswith('https://eu.halaxy.com/'), [x.url for x in ctx.pages])
        check('Start also opens Heidi\'s window, a moment after the recorder\'s (two at once came out at each other\'s size), so Heidi loads during the appointment', len([x for x in ctx.pages if 'heidihealth' in x.url]) == 1)
        READY = "(() => { const c = document.querySelector('[data-upc-heidi-cover]'); return !!document.querySelector('input[type=file][data-testid=upload-audio-file-input-input]') && !!c && /Ready for the recording/.test(c.textContent); })()"
        # the finish time: booked 09:36 to 10:06, recording from 10:00, no Arrived, no earlier recording: the patient was late
        await until_py(pop, lambda: pop.evaluate("(document.querySelector('.upc-rec-plan') || {}).textContent === 'Finish by 10:06 (full time 10:30)'"), what='the finish time')
        check('the recorder window shows the finish time: the booked end when the patient was late, and the full time beside it',
              len(S['cal']) == 1 and S['cal'][0].get('practitioners[0][id]') == ['11'], S['cal'])
        await until_py(pg, lambda: hw.evaluate(READY), what='Heidi ready')
        check('and gets Heidi ready meanwhile: a new session with Upload session audio open, waiting for the recording', True)
        # Heidi's dialogs turn clicks off for the rest of the page (pointer-events: none on the body): the cover still takes them
        cov = await hw.evaluate("(() => { document.body.style.pointerEvents = 'none'; const c = document.querySelector('[data-upc-heidi-cover]'); const r = [getComputedStyle(c).pointerEvents, c.querySelectorAll('button').length]; document.body.style.pointerEvents = ''; return r; })()")
        check('the cover over Heidi takes clicks even under Heidi\'s dialog (the upload box can\'t be clicked), with no Close while waiting', cov == ['auto', 0], cov)
        await hw.mouse.click(200, 200)
        await hw.mouse.click(650, 400)
        check('a press on the cover doesn\'t reach Heidi, so its upload box stays open (Heidi closes it on a press outside it)', await hw.evaluate("!!document.querySelector('input[type=file]')"))
        pop_errors = []
        pop.on('pageerror', lambda e: pop_errors.append(str(e)))
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=finish]')")
        win = await pop.evaluate("[document.querySelector('.upc-rec-window h1').textContent, __mic.calls[0], __mic.recorders[0].mimeType, __mic.recorders[0].bits, !!document.querySelector('style') && [...document.querySelectorAll('style')].some((s) => s.textContent.includes('halaxy-own')), document.body.className, location.pathname + location.hash, document.querySelector('.upc-rec-window .upc-page-sub').textContent]")
        check('Start opens the recorder window: Halaxy\'s styles copied in, title Appointment Recording, the note\'s patient and practitioner', win[0] == 'Appointment Recording' and win[4] and 'vs-theme-default' in win[5] and win[7] == 'Patient 9001, Practitioner One, started 10:00', win)
        check('it asks for the saved microphone, in mono', win[1]['audio'].get('deviceId') == {'exact': 'mic-a'} and win[1]['audio'].get('channelCount') == 1, win[1])
        check('it records Opus in Ogg at 16 kbit/s, from the AudioContext (so the microphone can change in the same file)', win[2] == 'audio/ogg;codecs=opus' and win[3] == 16000
              and await pop.evaluate("__mic.recorders[0].stream.t[0].d.deviceId === 'mix'"), win[2:4])
        check('reloading the window would open the recordings organisation, not the note', win[6] == '/a/pr/555/organisation/78972#upc-recorder-reloaded', win[6])

        await idle(pg, 12000)
        saved = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.map((x) => [x.noteId, x.patientId, x.patient, x.practitioner, x.noteDate, x.by, x.status, x.parts.map((p) => [p.n, p.chunks, p.mic, p.ext])]))")
        check('chunks are saved on this PC every 5 seconds, with the note\'s patient, practitioner and date', saved and saved[0][:7] == ['7001', '9001', 'Patient 9001', 'Practitioner One', '25-Nov-2026 09:55', 'Cara Hale', 'recording']
              and saved[0][7][0][1] >= 2 and saved[0][7][0][2] == 'Desk Microphone', saved)
        st = await pg.evaluate("(() => { const s = document.querySelector('.upc-rec-strip'); return [s.querySelector('[data-upc-rec-time]').textContent, [...s.querySelectorAll('.upc-rec-bars > span')].map((b) => [b.className, parseInt(b.style.height)]), [...s.querySelectorAll('select option')].map((o) => o.textContent), s.querySelector('select').value]; })()")
        check('the strip shows the time, the level as bars and the microphone', re.match(r'^00:1\d$', st[0]) and len(st[1]) == 7 and all(c == 'bg-success' and h > 4 for c, h in st[1]) and st[3] == 'mic-a', st)
        check('the microphone list leaves out "Monitor of" devices and speakers', st[2] == ['Desk Microphone', 'USB Microphone'], st[2])

        other = await ctx.new_page()
        await other.goto('https://eu.halaxy.com/a/pr/555/patient/9002/clinical/category/note/id/7002')
        await until(other, "!!document.querySelector('.upc-rec-strip') && /Another appointment/.test(document.querySelector('.upc-rec-strip').textContent)")
        check('another note\'s page: says another appointment is being recorded, with Show Recorder', await other.evaluate("!document.querySelector('.upc-rec-strip [data-a=start]') && !!document.querySelector('.upc-rec-strip [data-a=show]')"))
        # Another patient's note opened while a recording runs on (CH, 16 Dec 2026): asked at once.
        await until(other, "!!document.querySelector('[data-upc-dialog=upc-rec-takeover]')")
        tk = await other.evaluate("(() => { const d = document.querySelector('[data-upc-dialog=upc-rec-takeover]'); return [d.textContent, [...d.querySelectorAll('button')].map((b) => b.textContent.trim()), !!d.querySelector('input.upc-rec-cut')]; })()")
        check('... another patient\'s note: "Still Recording" asked at once, with the time to move from, "Leave it running" and "Finish previous and start this"',
              'Still Recording' in tk[0] and 'Patient 9001 has been recording since' in tk[0] and 'Leave it running' in tk[1] and 'Finish previous and start this' in tk[1] and tk[2], tk)
        await other.click('[data-upc-dialog=upc-rec-takeover] [data-upc-close].btn')
        await idle(other, 1500)
        tk2 = await other.evaluate("[!!document.querySelector('[data-upc-dialog=upc-rec-takeover]'), !!document.querySelector('.upc-rec-strip [data-a=takeover]'), /Patient 9001, since/.test(document.querySelector('.upc-rec-strip').textContent)]")
        check('Leave it running: not asked again on that note; the strip names the recording and keeps Finish previous and start this', tk2 == [False, True, True], tk2)
        # Two more Halaxy tabs stay open, as on the PCs: every tab hears "finished" at once (CH, 25 Nov 2026: copies attached twice)
        await other.goto('https://eu.halaxy.com/a/pr/555/patient/')
        third = await ctx.new_page()
        await third.goto('https://eu.halaxy.com/a/pr/555/patient/9002/clinical/category/note/id/7002')
        await until(third, "!!document.querySelector('.upc-rec-strip')")
        await pg.bring_to_front()

        # ---- change the microphone
        await pg.select_option('.upc-rec-strip select', 'mic-b')
        await until(pg, "upcAppointmentRecorder.db.recs().then((r) => r[0].parts[0].mic === 'USB Microphone')")
        await idle(pg, 6000)
        sw = await pop.evaluate("[__mic.calls.length, __mic.calls[1].audio.deviceId, __mic.streams[0].t[0].stopped, __mic.recorders.length, __mic.recorders[0].state]")
        one = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => [r[0].parts.length, r[0].parts[0].mics, r[0].parts[0].endedAt])")
        sel = await pg.evaluate("document.querySelector('.upc-rec-strip select').value")
        check('changing the microphone carries on in the same file on that microphone', sw == [2, {'exact': 'mic-b'}, True, 1, 'recording'] and one == [1, ['Desk Microphone', 'USB Microphone'], None] and sel == 'mic-b', (sw, one, sel))

        # ---- a microphone sending nothing at all, then unplugged and plugged back in (CH, 3 Dec 2026)
        await pop.evaluate("__mic.dead = true; __mic.calls.length = 0")
        await idle(pg, 4000)
        dd = await pop.evaluate("[__mic.calls.map((c) => c.audio.deviceId && c.audio.deviceId.exact), __mic.recorders.length, __mic.streams[__mic.streams.length - 2].t[0].stopped]")
        one = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => [r[0].parts.length, r[0].parts[0].mic])")
        check('nothing at all from the microphone for 3 seconds: it is reopened by itself, in the same file', dd == [['mic-b'], 1, True] and one == [1, 'USB Microphone'], (dd, one))
        early = [await pop.evaluate("window.upcRecAlarms || 0"), await pg.evaluate("(document.querySelector('[data-upc-dialog=upc-rec-mic]') || {}).textContent || ''")]
        check('... and at once an alarm on this PC, and a pop-up in Halaxy: "The microphone isn\'t picking anything up (recording ...): unplug it and plug it back in."',
              early[0] == 1 and 'Microphone Not Working' in early[1] and "The microphone isn't picking anything up (recording Patient 9001): unplug it and plug it back in." in early[1], early)
        gap = await pop.evaluate("[upcRecAlarmGap(30e3), upcRecAlarmGap(61e3)]")
        check('the alarm comes every 10 seconds, every 5 (and longer) after a minute', gap == [10000, 5000], gap)
        await idle(pg, 12000)
        stuck = [await pop.evaluate("(document.querySelector('.upc-rec-window .upc-rec-quiet') || {}).textContent"), await pg.evaluate("document.querySelector('.upc-rec-strip').textContent.includes('No sound from the microphone: unplug it and plug it back in')"), await pop.evaluate("__mic.calls.length")]
        check('still nothing after three tries: "unplug it and plug it back in", in the window and on the note', stuck[0] == 'No sound from the microphone: unplug it and plug it back in.' and stuck[1] and stuck[2] == 3, stuck)
        al = await pop.evaluate("window.upcRecAlarms || 0")
        check('... and an alarm sounds on this PC (CH, 4 Dec 2026: the warning alone went unnoticed)', al >= 1, al)
        await pop.evaluate("__mic.dead = false")
        await idle(pg, 2000)
        gone = [await pop.evaluate("(document.querySelector('.upc-rec-window .upc-rec-quiet') || {}).textContent"), await pg.evaluate("document.querySelector('.upc-rec-strip').textContent.includes('unplug')"), await pg.evaluate("!!document.querySelector('[data-upc-dialog=upc-rec-mic]')")]
        check('sound again: the message and the pop-up go by themselves', gone == ['', False, False], gone)
        # unplugged: Firefox ends the track; the PC's default microphone meanwhile, then the chosen one again when it is back
        await pop.evaluate("__mic.calls.length = 0; const i = __mic.devs.findIndex((d) => d.deviceId === 'mic-b'); __mic.devs.splice(i, 1); const t = __mic.streams[__mic.streams.length - 1].t[0]; t.readyState = 'ended'; t.dispatchEvent(new Event('ended')); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); 0")
        await idle(pg, 1500)
        un = await pop.evaluate("[__mic.calls.map((c) => (c.audio.deviceId && c.audio.deviceId.exact) || 'default'), __mic.recorders.length]")
        mid = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => [r[0].parts.length, r[0].parts[0].mic])")
        check('unplugged: recording carries on in the same file from the PC\'s other microphone meanwhile', 'default' in un[0] and un[1] == 1 and mid == [1, 'Desk Microphone'], (un, mid))
        await pop.evaluate("__mic.calls.length = 0; __mic.devs.splice(1, 0, { deviceId: 'mic-b2', groupId: 'g2b', kind: 'audioinput', label: 'USB Microphone' }); navigator.mediaDevices.dispatchEvent(new Event('devicechange')); 0")
        await idle(pg, 1500)
        re_ = await pop.evaluate("[__mic.calls.map((c) => c.audio.deviceId && c.audio.deviceId.exact), __mic.recorders.length]")
        back = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => [r[0].parts.length, r[0].parts[0].mic])")
        check('plugged back in: back on that microphone (found by name, its id changed), still the same file, no restart', re_ == [['mic-b2'], 1] and back == [1, 'USB Microphone'], (re_, back))

        # ---- silence
        await pop.evaluate("window.upcRecAlarms = 0")
        await pop.evaluate("__mic.level = 0")
        await idle(pg, 31000)
        q = await pg.evaluate("[document.querySelector('.upc-rec-strip').textContent.includes('No sound'), [...document.querySelectorAll('.upc-rec-strip .upc-rec-bars > span')].every((b) => b.className === 'bg-warning')]")
        qw = await pop.evaluate("!!document.querySelector('.upc-rec-window .alert-warning')")
        check('30 seconds of silence: "No sound" and amber bars, on the note and in the window', q == [True, True] and qw, (q, qw))
        # (the recording window's timer can be a moment behind on a slow machine: wait for each alarm, don't read once)
        await until(pop, "(window.upcRecAlarms || 0) >= 1", timeout=20)
        a0 = await pop.evaluate("window.upcRecAlarms || 0")
        await pg.click('[data-upc-dialog=upc-rec-mic] [data-upc-close].btn')
        await idle(pg, 15500)
        check('OK hides the pop-up for a minute, the alarm goes on', not await pg.evaluate("!!document.querySelector('[data-upc-dialog=upc-rec-mic]')"))
        await until(pop, "(window.upcRecAlarms || 0) >= 2", timeout=20)
        a01 = await pop.evaluate("window.upcRecAlarms || 0")
        check('"No sound": an alarm on this PC, again every 15 seconds while it lasts', a0 == 1 and a01 == 2, (a0, a01))
        await pop.evaluate("__mic.level = 0.5")
        await idle(pg, 2000)
        a1 = await pop.evaluate("window.upcRecAlarms || 0")
        check('sound again: the warning goes', not await pg.evaluate("document.querySelector('.upc-rec-strip').textContent.includes('No sound')"))
        await idle(pg, 16000)
        a2 = await pop.evaluate("window.upcRecAlarms || 0")
        check('... and it stops once there is sound again', a1 == 2 and a2 == 2, (a1, a2))
        await idle(pg, 15000)   # past 10:01
        ch = await pop.evaluate("window.upcRecChimes || 0")
        check('a soft chime 5 minutes before the finish time (10:01), not the 10-minute one already past at the start', ch == 1, ch)
        await pop.evaluate("upcRecPlan({ by: Date.now() - 125000, full: Date.now(), chimes: [], sound: false }); 0")
        await idle(pg, 1100)
        over = await pop.evaluate("document.querySelector('.upc-rec-plan').textContent")
        check('past the finish time: "Running n min over"', over == 'Running 2 min over', over)


        # ---- Finish, then the Heidi step
        rid = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r[0].id)")
        await pg.evaluate("window.coverSeen = []; new MutationObserver(() => { const c = document.querySelector('.ck-editor > .upc-rec-cover'); if (c) coverSeen.push(c.textContent); }).observe(document.body, { childList: true, subtree: true, characterData: true })")
        await pg.evaluate("window.__opens = []; const o = window.open; window.open = function (u, n, f) { __opens.push([u, n, f]); return o.apply(this, arguments); }; 0")
        await pg.click('.upc-rec-strip [data-a=finish]')
        opens = await pg.evaluate("__opens")
        check('Finish opens Heidi in a full-size window of its own, from the press itself (Firefox may not resize the small one)',
              opens == [['', 'upc-heidi', 'popup=yes,width=1100,height=820']], opens)
        await until(pg, "upcAppointmentRecorder.db.recs().then((r) => r[0].status === 'finished')")
        await closed(pg, pop)
        await until_py(pg, lambda: heidi_state(pg, rid), what='the Heidi step starts')
        await until_py(pg, lambda: _state_is(pg, rid, 'done'), what='Heidi\'s note in')
        await until_py(pg, lambda: _true(hw.is_closed()), what='the Heidi window closes')
        content = await pg.evaluate("document.querySelector('.ck-editor__editable').ckeditorInstance.getData()")
        check('the recorder window closes; Heidi gets the recording as one Ogg file and uploads it in the new, empty session Heidi opens',
              len(S['heidi']) == 1 and S['heidi'][0]['sid'].endswith('51') and S['heidi'][0]['name'] == 'recording-25-Nov-2026-1000.ogg' and S['heidi'][0]['type'] == 'audio/ogg', S['heidi'])
        check('Heidi\'s completed note goes into the empty note, single-spaced: a section\'s lines in one paragraph, a new paragraph per section, nothing above it', content == NOTE_IN, content)
        check('the Heidi window closes once the note is in (CH, 27 Nov 2026: notes open in new tabs, so each recording has its own)', hw.is_closed())
        seen = await pg.evaluate("[...new Set(coverSeen)]")
        check('the note was covered meanwhile, with Cancel, saying what is happening', any('Waiting for Heidi' in x or 'Sending to Heidi' in x for x in seen) and all('Cancel' in x for x in seen), seen)
        st = await pg.evaluate("(() => { const s = document.querySelector('.upc-rec-strip'); return [s.textContent, !!document.querySelector('.ck-editor > .upc-rec-cover'), [...document.querySelectorAll('.upc-toast')].map((x) => x.textContent)]; })()")
        check('afterwards: no cover, "Heidi\'s note added" on the strip, and a toast with Undo', "Heidi's note added" in st[0] and not st[1] and any(x.startswith("Heidi's note added.") and 'Undo' in x for x in st[2]), st)
        kept = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7001').heidiNote === undefined)")
        check('Heidi\'s note is not kept on the PC once it is in', kept)
        await pg.click('.upc-toast .upc-toast-act')
        check('Undo takes it out again', await pg.evaluate("document.querySelector('.ck-editor__editable').ckeditorInstance.getData()") == '')
        await files_until(pg, 1)
        files = [(f['title'], f['comments'][:46]) for f in S['files']]
        check('the recording is attached to the recordings organisation as one file, titled by time, patient, practitioner and note, with the recorder\'s comment',
              files == [('Recording 25-Nov-2026 10:00, Patient 9001, Practitioner One, note 7001', 'Appointment recorder; note 7001; patient 9001;')], files)
        ups = S['uploads']
        check('the file is Ogg audio, uploaded with Halaxy\'s token, named without the patient', len(ups) == 1 and ups[0]['name'] == 'recording-25-Nov-2026-1000.ogg'
              and ups[0]['type'] == 'audio/ogg' and ups[0]['auth'] == 'Bearer jwt-test', ups)
        await until(pg, "/In Halaxy/.test(document.querySelector('.upc-rec-strip').textContent)")
        done = await pg.evaluate("(() => { const s = document.querySelector('.upc-rec-strip'); return [s.querySelector('[data-a=start]').textContent.trim(), !!s.querySelector('[data-a=download]'), s.textContent]; })()")
        check('afterwards the strip offers Continue Recording and Download Recording, with the copy in Halaxy', done[0] == 'Continue recording' and done[1] and re.search(r'Recorded \d\d:\d\d', done[2]) is not None, done)
        await idle(pg, 20000)
        check('nothing is attached twice, with three Halaxy tabs open', len(S['files']) == 1 and len(S['uploads']) == 1, S['files'])
        check('nor sent to Heidi twice', len(S['heidi']) == 1, S['heidi'])
        await third.close()
        await other.close()

        # ---- Patients > Recordings
        lst = await ctx.new_page()
        await lst.goto('https://eu.halaxy.com/a/pr/555/patient/#upc-recordings')
        await until(lst, "!!document.querySelector('[data-upc-page] table[data-upc-list=upc-recordings] tbody tr')")
        row = await lst.evaluate("(() => { const tr = document.querySelector('[data-upc-page] tbody tr'); return [[...tr.cells].map((c) => c.textContent.trim()), tr.querySelector('a').getAttribute('href'), document.querySelector('a.upc-rec-menu') && document.querySelector('a.upc-rec-menu').textContent]; })()")
        check('Patients > Recordings lists it: patient, practitioner, the note\'s date as its link, its copy in Halaxy, Heidi', row[0][:8] == ['25-Nov-2026 10:00', row[0][1], 'Patient 9001', 'Practitioner One', '25-Nov-2026', 'In Halaxy', "Heidi's note added", '09-Dec-2026']
              and row[1] == '/a/pr/555/patient/9001/clinical/category/note/id/7001' and row[2] == 'Recordings', row)
        await lst.close()

        # ---- a window closed mid-recording
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/9003/clinical/category/note/id/7003')
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=start]')")
        await pg.click('.upc-rec-strip [data-a=start]')
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=finish]')")
        pop2 = [x for x in ctx.pages if x is not pg and 'heidihealth' not in x.url][0]
        await until_py(pg, lambda: _true(any('heidihealth' in x.url for x in ctx.pages)), what='the next Heidi window')
        hw = [x for x in ctx.pages if 'heidihealth' in x.url][0]
        await until_py(pg, lambda: hw.evaluate(READY), what='Heidi ready for 7003')
        check('the next Start opens a new Heidi window and gets it ready', True)
        await idle(pg, 11000)
        await pop2.close(run_before_unload=False)
        # Said at once in Halaxy, with Continue Recording (CH, 26 Nov 2026: closed by mistake, Firefox didn't ask)
        await until(pg, "!!document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-gone]')", timeout=30)
        gone = await pg.evaluate("(() => { const d = document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-gone]'); return [d.textContent, [...d.querySelectorAll('[data-g]')].map((x) => x.textContent)]; })()")
        check('the recorder window closed mid-recording: a pop-up says so at once, with Continue Recording', 'Recording stopped: Patient 9003.' in gone[0] and gone[1] == ['Leave stopped', 'Continue recording'], gone)
        st_now = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7003').status)")
        check('and the recording is marked stopped straight away (not after a minute)', st_now == 'stopped', st_now)
        await pg.click('.upc-dialog[data-upc-dialog=upc-rec-gone] [data-g=""]')
        await idle(pg, 80000)
        await until(pg, "upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7003').status === 'stopped')")
        await until(pg, "/Window closed/.test(document.querySelector('.upc-rec-strip').textContent) && !!document.querySelector('.upc-rec-strip [data-a=start]')")
        await files_until(pg, 2)
        stopped = [f['title'] for f in S['files']]
        check('a window closed mid-recording: marked stopped, Continue Recording offered, and its part still goes to Halaxy', len(stopped) == 2 and stopped[1].endswith(', note 7003'), stopped)
        rid3 = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7003').id)")
        check('a stopped recording isn\'t sent to Heidi by itself: Send to Heidi on the strip', await heidi_state(pg, rid3) is None and await pg.evaluate("!!document.querySelector('.upc-rec-strip [data-a=heidi]')"))
        S['refuse'] = True
        S['landing'] = 'home'
        await pg.click('.upc-rec-strip [data-a=heidi]')
        await until_py(pg, lambda: _state_is(pg, rid3, 'failed'), what='Heidi refuses')
        st = await pg.evaluate("document.querySelector('.upc-rec-strip').textContent")
        check('Heidi refusing the file: "No Note from Heidi" on the note with why, and Send to Heidi again', 'No Note from Heidi' in st and 'Unsupported file type' in st and await pg.evaluate("!!document.querySelector('.upc-rec-strip [data-a=heidi]')"), st)
        S['refuse'] = False
        await until_py(pg, lambda: _true(not any('heidihealth' in x.url and not x.is_closed() for x in ctx.pages)), what='the Heidi window closes after the failure')
        check('after a failure the Heidi window closes by itself (5 seconds, the message is on the note)', True)
        S['short'] = True   # Heidi: "The transcript was too short to create a note"
        await pg.click('.upc-rec-strip [data-a=heidi]')
        await until_py(pg, lambda: _err_has(pg, rid3, 'too short'), what='too short')
        st = await pg.evaluate("document.querySelector('.upc-rec-strip').textContent")
        check('Heidi making no note from too little speech: said at once on the note, not after 20 minutes', 'recording was too short' in st and len(S['heidi']) == 2, st)
        leave = []
        for x in ctx.pages:
            if 'heidihealth' in x.url:
                x.on('dialog', lambda d: (leave.append(d.message), asyncio.ensure_future(d.accept())))
        await until_py(pg, lambda: _true(not any('heidihealth' in x.url and not x.is_closed() for x in ctx.pages)), what='the Heidi window closes after too short')
        check('... and the Heidi window closes 5 seconds later, without Heidi asking whether to leave (CH, 3 Dec 2026: it stayed open)', not leave, leave)
        S['short'] = False
        S['landing'] = 'signedout-fresh'   # Heidi not signed in (CH, 21 Dec 2026: the step gave up after 90 seconds as if Heidi were slow)
        await pg.click('.upc-rec-strip [data-a=heidi]')
        await until(pg, "!!document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-heidi-signin]')", timeout=60)
        await until_py(pg, lambda: _text_has(pg, rid3, 'Sign in to Heidi'), what='sign in said on the note')
        hw = [x for x in ctx.pages if 'heidihealth' in x.url and not x.is_closed()][0]
        si = await hw.evaluate("[!!document.querySelector('[data-upc-heidi-cover]'), !!document.querySelector('[data-upc-heidi-signin]')]")
        dl = await pg.evaluate("(() => { const d = document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-heidi-signin]'); return [d.textContent, [...d.querySelectorAll('button')].map((b) => b.textContent.trim())]; })()")
        check('Heidi not signed in: "Heidi Not Signed In" in Halaxy with Show Heidi window, "Sign in to Heidi" on the note, and no cover over Heidi\'s sign-in (a line at the top)',
              si == [False, True] and 'Heidi Not Signed In' in dl[0] and 'Sign in to Heidi in the Heidi window.' in dl[0] and 'Show Heidi window' in dl[1], [si, dl])
        await idle(pg, 100000)
        hs = await heidi_state(pg, rid3)
        check('... it keeps waiting past the 90 seconds it used to give up after', hs and hs.get('state') != 'failed' and 'Sign in to Heidi' in (hs.get('text') or ''), hs)
        await hw.click('#login')   # signing in reloads Heidi's page, which forgets the recording
        await until(pg, "!!document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-heidi-how]')", timeout=90)
        check('signed in: the step carries on by itself (offered again to the reloaded window), with no Send to Heidi; the pop-up has gone',
              await pg.evaluate("!document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-heidi-signin]')"))
        ask = await pg.evaluate("[...document.querySelectorAll('.upc-dialog [data-how]')].map((b) => b.textContent)")
        check('sending again into a note with text asks: Cancel, Add Below, Replace', ask == ['Cancel', 'Add below', 'Replace'], ask)
        await pg.click('.upc-dialog [data-how=end]')
        await until_py(pg, lambda: _state_is(pg, rid3, 'done'), what='added below')
        content = await pg.evaluate("document.querySelector('.ck-editor__editable').ckeditorInstance.getData()")
        check('Add Below puts Heidi\'s note after the text already there', content == '<p>Existing text</p>' + NOTE_IN, content)
        await until_py(pg, lambda: _true(hw.is_closed()), what='the Heidi window closes')
        check('tried again in a new Heidi window, which closes once the note is in', len(S['heidi']) == 3)

        # ---- a session left running: a warning after 75 minutes, finished after two hours (2 and 3 minutes here)
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/9004/clinical/category/note/id/7004')
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=start]')")
        S['landing'] = 'fresh-sheet-newupload'   # a narrow window: Heidi's "Session type" sheet; the upload sent a way the step doesn't know
        await pg.click('.upc-rec-strip [data-a=start]')
        await until(pg, "!!document.querySelector('.upc-rec-strip [data-a=finish]')")
        pop3 = [x for x in ctx.pages if x is not pg and 'heidihealth' not in x.url][0]
        await idle(pg, 122000)
        check('a session left running: "Still recording after 2 minutes" (75 on the PCs) on the note', await pg.evaluate("/Still recording after 2 minutes/.test(document.querySelector('.upc-rec-strip').textContent)"))
        S['slow'] = True   # Heidi takes its time, and the clinician moves on in Halaxy meanwhile
        await idle(pg, 60000)
        rid4 = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7004').id)")
        await until_py(pg, lambda: _text_has(pg, rid4, 'Waiting for Heidi'), what='Heidi working')
        # Another recording offered meanwhile waits its turn (Heidi's window answers "busy"; Halaxy offers again).
        await pg.evaluate("window.__busy = null; addEventListener('message', (e) => { if (e.data && e.data.upc === 'heidi-busy') __busy = e.data.id; }); window.open('', 'upc-heidi').postMessage({ upc: 'heidi-offer', id: 'other' }, 'https://scribe.heidihealth.com'); 0")
        await until(pg, "__busy === 'other'")
        check('one recording at a time in Heidi\'s window: another offered meanwhile is told it is busy (queued)', True)
        await pg.goto('https://eu.halaxy.com/a/pr/555/patient/')
        await idle(pg, 20000)
        S['slow'] = False
        await until_py(pg, lambda: _true(any('/note/id/7004' in x.url for x in ctx.pages if x is not pg)), what='the note opened in a new tab')
        nt = [x for x in ctx.pages if '/note/id/7004' in x.url and x is not pg][0]
        # Playwright doesn't run init scripts in a tab opened by window.open (Tampermonkey does), so load it again.
        await nt.wait_for_load_state()
        await nt.reload()
        await until_py(pg, lambda: _state_is(pg, rid4, 'done'), what='note 7004 done')
        content = await nt.evaluate("document.querySelector('.ck-editor__editable').ckeditorInstance.getData()")
        md_in = await nt.evaluate("upcAppointmentRecorder.singleSpaced(upcAppointmentRecorder.mdHtml('**Subjective:**\\n- Knee pain'))")
        check('moved on before Heidi finished: the note opens in a new tab and Heidi\'s note goes in there', content == md_in and 'Knee pain' in content, [content, md_in])
        # Halaxy's two kinds of note editor (recon 2 Dec 2026): each line in the editor's own single-spaced line.
        kinds = await nt.evaluate('''() => { const R = upcAppointmentRecorder;
          const ed = (reads) => ({ data: { processor: { toView: (h) => h }, toModel: (h) => { const m = h.match(/class="([^"]+)"/); return { getChild: () => ({ name: reads[m && m[1]] || 'paragraph' }) }; } } });
          const note = { html: "<h3>Subjective</h3><ul><li><p>Knee pain</p></li><li>Better on stairs</li></ul><p>Objective:</p><p>- Squat 90&deg;</p><p></p><p></p><p><strong>Plan</strong></p><ol><li>Squats</li></ol>" };
          return { newer: R.noteHtml(note, ed({ 'ck-customParagraph': 'customParagraph' })), older: R.noteHtml(note, ed({ 'single-spacing': 'div' })), other: R.noteHtml(note, ed({})),
            fake: R.lineClass(document.querySelector('.ck-editor__editable').ckeditorInstance) }; }''')
        L = lambda c, x: '<div class="%s">%s</div>' % (c, x)
        want = lambda c: ''.join([L(c, '<strong>Subjective</strong>'), L(c, '- Knee pain'), L(c, '- Better on stairs'), L(c, '&nbsp;'), L(c, '<strong>Objective:</strong>'), L(c, '- Squat 90°'), L(c, '&nbsp;'), L(c, '<strong>Plan</strong>'), L(c, '1. Squats')])
        check('a newer note: each line of Heidi\'s note is one of Halaxy\'s single-spaced lines (div.ck-customParagraph), headings bold, one empty line between sections, lists as "- " lines', kinds['newer'] == want('ck-customParagraph'), kinds['newer'])
        check('an older note: the same with its "Single space" lines (div.single-spacing)', kinds['older'] == want('single-spacing'), kinds['older'])
        check('an editor with neither: a paragraph per section, lines joined by line breaks, headings bold', kinds['other'] == '<p><strong>Subjective</strong><br>- Knee pain<br>- Better on stairs</p><p><strong>Objective:</strong><br>- Squat 90°</p><p><strong>Plan</strong><br>1. Squats</p>' and kinds['fake'] == '', kinds)
        check('in a narrow window Heidi\'s page never fetches the note (no note panel): the step asks for it itself and gets it', True)
        check('... even with Heidi\'s upload sent a way the step doesn\'t recognise (CH, 10 Dec 2026: it sat on "Uploading the recording" with the note written)', S['heidi'][-1]['name'] is not None)
        await closed(pg, pop3)
        await until_py(pg, lambda: _true(not any('heidihealth' in x.url for x in ctx.pages)), what='its Heidi window closes')
        check('in a narrow window, Heidi\'s "Session type" sheet: Upload file found by its words, and the window closes once the note is in', len(S['heidi']) == 4, len(S['heidi']))
        await nt.close()
        auto = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => { const x = r.find((y) => y.noteId === '7004'); return [x.status, x.stopped]; })")
        check('and finished by itself after two hours', auto[0] == 'finished' and str(auto[1]).startswith('Stopped after'), auto)
        await files_until(pg, 3)

        # ---- another PC: recordings made on the first, from their copies in Halaxy (CH, 27 Nov 2026)
        now_ms = await pg.evaluate("Date.now()")
        ctx2 = await browser.new_context(viewport={'width': 1300, 'height': 900}, timezone_id='Europe/London')
        await ctx2.clock.install(time=datetime.datetime.fromtimestamp(now_ms / 1000, datetime.timezone.utc))
        await setup(ctx2)
        pc2 = await ctx2.new_page()
        errors2 = []
        pc2.on('pageerror', lambda e: errors2.append(str(e)))
        await pc2.goto('https://eu.halaxy.com/a/pr/555/patient/9004/clinical/category/note/id/7004')
        await until(pc2, "!!document.querySelector('.upc-rec-strip') && /on another PC/.test(document.querySelector('.upc-rec-strip').textContent)", timeout=30)
        st2 = await pc2.evaluate("(() => { const s = document.querySelector('.upc-rec-strip'); return [s.textContent, [...s.querySelectorAll('button')].map((b) => b.textContent.trim())]; })()")
        check('another PC: the note shows the recording made on the first, from its copy in Halaxy, with its length', re.search(r'Recorded 0[23]:\d\d on another PC', st2[0]) is not None and 'In Halaxy' in st2[0], st2[0])
        check('with Continue Recording, Send to Heidi and Download Recording', st2[1] == ['Continue recording', 'Send to Heidi', 'Download recording'], st2[1])
        lst2 = await ctx2.new_page()
        await lst2.goto('https://eu.halaxy.com/a/pr/555/patient/#upc-recordings')
        await until(lst2, "!!document.querySelector('table[data-upc-list=upc-recordings-hx] tbody tr')", timeout=30)
        hx = await lst2.evaluate("[...document.querySelectorAll('table[data-upc-list=upc-recordings-hx] tbody tr')].map((tr) => [...tr.cells].slice(2, 5).map((c) => c.textContent.trim()))")
        check('Patients > Recordings on another PC: "In Halaxy From Other PCs", with patient, practitioner and the note', [x[0] for x in hx] == ['Patient 9004', 'Patient 9003', 'Patient 9001'] and all(x[1] == 'Practitioner One' and x[2] == '25-Nov-2026' for x in hx), hx)
        await lst2.close()
        n_heidi = len(S['heidi'])
        S['landing'] = 'fresh'
        await pc2.click('.upc-rec-strip [data-a=heidi]')
        await until_py(pc2, lambda: _note_is(pc2, NOTE_IN), what='note in on PC 2')
        sent = S['heidi'][-1]
        check('Send to Heidi there: the recording is copied from Halaxy, sent as one Ogg file, and Heidi\'s note goes into the note', len(S['heidi']) == n_heidi + 1 and sent['type'] == 'audio/ogg' and sent['size'] > 2000, sent)
        await until(pc2, "/Heidi's note added/.test(document.querySelector('.upc-rec-strip').textContent)")
        check('and that PC then has it: "Heidi\'s note added"', True)
        # Continue Recording after Heidi's note: Finish sends the whole recording to Heidi again (CH, 2 Dec 2026)
        rid24 = await pc2.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7004').id)")
        nf0 = len(S['files'])
        await pc2.click('.upc-rec-strip [data-a=start]')
        await until(pc2, "!!document.querySelector('.upc-rec-strip [data-a=finish]')", timeout=30)
        gone = await heidi_state(pc2, rid24)
        await idle(pc2, 15000)   # the whole recording is past the test's 3-minute limit (2 hours on the PCs): it finishes by itself
        await files_until(pc2, nf0 + 1)
        await until_py(pc2, lambda: heidi_state(pc2, rid24), what='the Heidi step again')
        again = await heidi_state(pc2, rid24)
        check('Continue Recording after Heidi\'s note: the old "note added" is cleared, and Finish sends the recording to Heidi again', gone is None and again and again.get('state') != 'done' and S['files'][-1]['title'].endswith('note 7004, part 2'), [gone, again, S['files'][-1]['title']])
        await until_py(pc2, lambda: _true_async(heidi_state(pc2, rid24), lambda h: h and h.get('state') in ('failed', 'done', 'ready')), timeout=90, what='that step ends')
        # Heidi's new note for the same recording, in the same tab that took the first one (CH, 3 Dec 2026: it never
        # arrived; the tab took it for the old note). The test's recordings aren't real audio, so the two parts can't be
        # joined here: the note is sent as Heidi's window sends it.
        await pc2.evaluate("(id) => { UPC.storage('upc-rec:').set('heidi:' + id, { state: 'waiting', text: 'Waiting for Heidi\\'s note', at: Date.now(), beat: Date.now() }); return 0; }", rid24)
        hw2 = [x for x in ctx2.pages if 'heidihealth' in x.url and not x.is_closed()]
        if not hw2:   # closed after the failed join: a Heidi page opened from the note instead
            await pc2.evaluate("window.open('https://scribe.heidihealth.com/', 'upc-test-heidi'); 0")
            await until_py(pc2, lambda: _true(any('heidihealth' in x.url and not x.is_closed() for x in ctx2.pages)), what='a Heidi page')
            hw2 = [x for x in ctx2.pages if 'heidihealth' in x.url and not x.is_closed()]
        hw2 = hw2[0]
        await hw2.evaluate("(id) => { window.opener.postMessage({ upc: 'heidi-note', id, markdown: 'Plan:\\n- Lunges', html: '<p>Plan:</p><p>- Lunges</p>', session: 'second' }, 'https://eu.halaxy.com'); return 0; }", rid24)
        await until(pc2, "!!document.querySelector('.upc-dialog[data-upc-dialog=upc-rec-heidi-how]')", timeout=30)
        await pc2.click('.upc-dialog [data-how=replace]')
        await until_py(pc2, lambda: _state_is(pc2, rid24, 'done'), what='the new note in')
        content = await pc2.evaluate("document.querySelector('.ck-editor__editable').ckeditorInstance.getData()")
        check('... and Heidi\'s new note goes into Halaxy in the same tab (asked, as the note has text), "Heidi\'s note added"', content == '<p><strong>Plan:</strong><br>- Lunges</p>' and await pc2.evaluate("/Heidi's note added/.test(document.querySelector('.upc-rec-strip').textContent)"), content)
        for x in [x for x in ctx2.pages if 'heidihealth' in x.url]:
            await x.close()
        # Continue Recording on another PC: copied from Halaxy, carried on as part 2
        await pc2.goto('https://eu.halaxy.com/a/pr/555/patient/9003/clinical/category/note/id/7003')
        await until(pc2, "!!document.querySelector('.upc-rec-strip') && /on another PC/.test(document.querySelector('.upc-rec-strip').textContent)", timeout=30)
        nf = len(S['files'])
        await pc2.click('.upc-rec-strip [data-a=start]')
        await until(pc2, "!!document.querySelector('.upc-rec-strip [data-a=finish]')", timeout=30)
        await idle(pc2, 20000)
        await pc2.click('.upc-rec-strip [data-a=finish]')
        await files_until(pc2, nf + 1)
        check('Continue Recording on another PC carries on the same recording: its new part goes to Halaxy as part 2', S['files'][-1]['title'].endswith('note 7003, part 2'), S['files'][-1]['title'])
        parts = await pc2.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7003').parts.map((p) => p.n))")
        check('and on that PC the recording has both parts, so Heidi gets one file', parts == [1, 2], parts)
        # ---- the pop-up up: the microphone noticed when it comes back, without Check Again (CH, 4 Dec 2026); here as the clock no longer matters
        await pc2.evaluate("window.__audios = 0; const A = window.Audio; window.Audio = function (u) { window.__audios++; return new A(u); }; 0")
        a0 = 0
        await pc2.evaluate("__mic.dead = true; UPC.storage('upc-rec:').set('micChecked', 0); upcAppointmentRecorder.micCheck(false); 0")
        await until_py(pc2, lambda: pc2.evaluate("!!document.querySelector('[data-upc-dialog=upc-rec-mic-check]') && window.__audios > %d" % a0), what='the pop-up again')
        n = await pc2.evaluate("[__mic.calls.length, window.__audios]")
        await until_py(pc2, lambda: pc2.evaluate("__mic.calls.length >= %d" % (n[0] + 2)), what='a check every 20 s')
        await idle(pc2, 3000)
        m = await pc2.evaluate("[__mic.calls.length, window.__audios, !!document.querySelector('[data-upc-dialog=upc-rec-mic-check]')]")
        check('pop-up up, still nothing heard: checked again every 20 s, without sounding the alarm again', m[0] == n[0] + 2 and m[1] == n[1] and m[2], [n, m])
        t0 = await pc2.evaluate("[Date.now(), __mic.calls.length, __mic.dead = false, navigator.mediaDevices.dispatchEvent(new Event('devicechange'))][0]")
        await until_py(pc2, lambda: pc2.evaluate("!document.querySelector('[data-upc-dialog=upc-rec-mic-check]')"), what='the pop-up closes by itself')
        dc = await pc2.evaluate("[Date.now() - %d, document.body.textContent.includes('Microphone working.')]" % t0)
        check('... plugged back in: checked within seconds, the pop-up closes and "Microphone working." shows', dc[0] < 6000 and dc[1], dc)
        c1 = await pc2.evaluate("__mic.calls.length")
        await idle(pc2, 25000)
        check('... and no more checks once it has closed', await pc2.evaluate("__mic.calls.length") == c1)

        # ---- Finish previous and start this, on that PC (CH, 16 Dec 2026)
        await pc2.goto('https://eu.halaxy.com/a/pr/555/patient/9005/clinical/category/note/id/7005')
        await until(pc2, "!!document.querySelector('.upc-rec-strip [data-a=start]')")
        await pc2.click('.upc-rec-strip [data-a=start]')
        await until(pc2, "!!document.querySelector('.upc-rec-strip [data-a=finish]')", timeout=30)
        rid_a = await pc2.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.find((x) => x.noteId === '7005').id)")
        await idle(pc2, 70000)
        pb = await ctx2.new_page()
        await pb.goto('https://eu.halaxy.com/a/pr/555/patient/9006/clinical/category/note/id/7006')
        await until(pb, "!!document.querySelector('[data-upc-dialog=upc-rec-takeover]')")
        await pb.click('[data-upc-dialog=upc-rec-takeover] [data-a=take]')
        await until(pb, "!!document.querySelector('.upc-rec-strip [data-a=finish]') && !document.querySelector('[data-upc-dialog=upc-rec-takeover]')", timeout=30)
        tko = await pb.evaluate('''(a) => upcAppointmentRecorder.db.recs().then((rs) => { const A = rs.find((x) => x.id === a), B = rs.find((x) => x.noteId === '7006'); const S = UPC.storage('upc-rec:');
          return [A.status, !!S.get('cut:' + a, null), B && B.status, B && (S.get('lead:' + B.id, null) || {}).from === a]; })''', rid_a)
        check('Finish previous and start this: the running recording is finished and cut, and this appointment\'s recording starts with what it took in after the cut',
              tko == ['finished', True, 'recording', True], tko)
        check('no page errors on the other PC', not errors2, errors2)
        await ctx2.close()


        # ---- a recording in two parts: Download gives one file
        js_join = """async () => {
          const enc = await fetch('https://cdn.jsdelivr.net/npm/opus-recorder@8.0.5/dist/encoderWorker.min.js').then((r) => r.text());
          const make = (secs) => new Promise((ok) => {
            const w = new Worker(URL.createObjectURL(new Blob([enc], { type: 'text/javascript' })));
            const pages = [];
            w.onmessage = (e) => {
              const d = e.data || {};
              if (d.message === 'ready') {
                w.postMessage({ command: 'getHeaderPages' });
                const n = secs * 16000;
                for (let i = 0; i < n; i += 4096) { const c = new Float32Array(4096); for (let k = 0; k < 4096; k++) c[k] = 0.3 * Math.sin(2 * Math.PI * 440 * (i + k) / 16000); w.postMessage({ command: 'encode', buffers: [c] }); }
                w.postMessage({ command: 'done' });
              } else if (d.message === 'page') pages.push(d.page);
              else if (d.message === 'done') { w.terminate(); ok(new Blob(pages, { type: 'audio/ogg' })); }
            };
            w.postMessage({ command: 'init', encoderSampleRate: 16000, originalSampleRate: 16000, numberOfChannels: 1, encoderApplication: 2048, encoderBitRate: 16000 });
          });
          const A = upcAppointmentRecorder;
          const a = await make(2), b = await make(3);
          const t0 = Date.now();
          const rec = { id: 'rjoin', noteId: '7009', patientId: '9009', patient: 'Patient 9009', practitioner: 'Practitioner One', startedAt: t0, status: 'stopped', beat: t0, parts: [
            { n: 1, mime: 'audio/ogg', ext: 'ogg', startedAt: t0, endedAt: t0 + 2000, chunks: 1, bytes: a.size },
            { n: 2, mime: 'audio/ogg', ext: 'ogg', startedAt: t0 + 5000, endedAt: t0 + 8000, chunks: 1, bytes: b.size }] };
          await A.db.addChunk('rjoin', 1, 0, a);
          await A.db.addChunk('rjoin', 2, 0, b);
          await A.db.putRec(rec);
          const one = await A.joined(rec);
          const head = new Uint8Array(await one.slice(0, 4).arrayBuffer());
          const back = await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(await one.arrayBuffer());
          return [String.fromCharCode(...head), Math.round(back.duration * 10) / 10, one.type, A.fileName(rec, null)];
        }"""
        jr = await pg.evaluate(js_join)
        check('a recording in two parts is joined into one Ogg file holding both (2 s and 3 s)', jr[0] == 'OggS' and 4.9 <= jr[1] <= 6.2 and jr[2] == 'audio/ogg' and jr[3].endswith('.ogg'), jr)
        # Finish previous and start this (CH, 16 Dec 2026): the 6 s recording cut at 4 s, its last 2 s put before the next one's 3 s.
        js_cut = js_join.replace("const a = await make(2), b = await make(3);", "const a = await make(6), b = await make(3);").replace(
            "await A.db.putRec(rec);\n          const one = await A.joined(rec);", '''const ra = { id: 'rcutA', noteId: '7011', patientId: '9011', startedAt: t0, status: 'finished', beat: t0 + 6000, parts: [{ n: 1, mime: 'audio/ogg', ext: 'ogg', startedAt: t0, endedAt: t0 + 6000, chunks: 1, bytes: a.size }] };
          const rb = { id: 'rcutB', noteId: '7012', patientId: '9012', startedAt: t0 + 7000, status: 'finished', beat: t0 + 10000, parts: [{ n: 1, mime: 'audio/ogg', ext: 'ogg', startedAt: t0 + 7000, endedAt: t0 + 10000, chunks: 1, bytes: b.size }] };
          await A.db.addChunk('rcutA', 1, 0, a); await A.db.addChunk('rcutB', 1, 0, b); await A.db.putRec(ra); await A.db.putRec(rb);
          UPC.storage('upc-rec:').set('cut:rcutA', { at: t0 + 4000, before: t0 + 7000 });
          UPC.storage('upc-rec:').set('lead:rcutB', { from: 'rcutA', at: t0 + 4000, before: t0 + 7000 });
          const dur = async (r) => Math.round((await new OfflineAudioContext(1, 16000, 16000).decodeAudioData(await (await A.joined(r)).arrayBuffer())).duration * 10) / 10;
          return [await dur(ra), await dur(rb), A.lengthOf(ra), (await A.segmentsOf(rb)).map((x) => x.id)];
          const one = await A.joined(rec);''')
        jc = await pg.evaluate(js_cut)
        check('moved to the next appointment: the recording ends at the cut (4 s of 6), and the next starts with what it took in after it (2 s, then its own 3 s)',
              3.6 <= jc[0] <= 4.7 and 4.9 <= jc[1] <= 6.4 and jc[2] == 4000 and jc[3] == ['rcutA', 'rcutB'], jc)
        cd = await pg.evaluate("(() => { const f = upcAppointmentRecorder.cutDefault, m = 60e3; return [f({ recStart: 0, seen: 50 * m, booked: 45 * m, now: 52 * m }), f({ recStart: 0, seen: 50 * m, booked: 55 * m, now: 58 * m }), f({ recStart: 0, seen: 50 * m, booked: 55 * m, now: 53 * m }), f({ recStart: 10 * m, seen: 10 * m, booked: null, now: 30 * m })]; })()")
        check('the time to move from, first guess: the later of the note opened and the booked start, never after now, at least a minute into the recording', cd == [3000000, 3300000, 3180000, 660000], cd)

        # ---- copies older than 2 days
        S['files'].insert(0, {'id': 701, 'title': 'Recording 2026-11-20 09:00 DL', 'comments': 'Appointment recorder; note 1; patient 2; 30:00, 09:00 to 09:30'})
        S['files'].insert(0, {'id': 702, 'title': 'Recording 2026-11-20 09:00 notes', 'comments': 'Something CH attached by hand'})
        S['files'].insert(0, {'id': 703, 'title': 'Insurer letter', 'comments': ''})
        S['files'].insert(0, {'id': 704, 'title': 'Recording 21-Nov-2026 11:00, Patient 9010, Practitioner Two, note 7010', 'comments': 'Appointment recorder; note 7010; patient 9010; 45:00, 11:00 to 11:45'})
        await pg.mouse.move(10, 10)
        await pg.mouse.move(20, 20)
        await pg.evaluate("localStorage.removeItem('upc-rec:cleanAt')")
        await run(pg, "upcAppointmentRecorder.cleanHalaxy()")
        left = sorted(f['id'] for f in S['files'])
        check('copies older than 2 days are deleted through Halaxy\'s Delete pop-up, only the recorder\'s own (old and new titles)', sorted(S['deleted']) == [701, 704] and 702 in left and 703 in left and {800, 801, 802} <= set(left), (S['deleted'], left))

        # ---- 14 days on this PC
        await pg.clock.fast_forward(15 * 86400 * 1000)
        await pg.evaluate("localStorage.removeItem('upc-rec:localCleanAt')")
        await run(pg, "upcAppointmentRecorder.cleanLocal()")
        n = await pg.evaluate("upcAppointmentRecorder.db.recs().then((r) => r.length)")
        check('recordings older than 14 days leave this PC', n == 0, n)

        # A tab running an older version leaves the work to the newer one.
        await pg.evaluate("new BroadcastChannel('upc-recorder').postMessage({ t: 'ver', v: '9.9.9' })")
        await until(pg, "upcAppointmentRecorder.outdated()")
        n = len(S['uploads'])
        await pg.evaluate("upcAppointmentRecorder.uploads()")
        check('a tab that hears of a newer version leaves uploads and Heidi to it', await pg.evaluate("upcAppointmentRecorder.outdated()") and len(S['uploads']) == n)
        check('no page errors', not errors and not pop_errors, errors + pop_errors)
        await browser.close()
    print('\n' + ('All passed' if not FAILS else '%d failed' % len(FAILS)))
    sys.exit(1 if FAILS else 0)


asyncio.run(main())
