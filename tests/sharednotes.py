"""Fake Admin Notes on "UPC scripts (settings)" (organisation 78842), as Halaxy serves them (captures 14 and 15 Nov 2026).

Several PCs in a test (browser contexts) share one `notes` list, so one PC's shared records reach another:

    from sharednotes import serve
    ...
    if await serve(route, NOTES):
        return
"""
import json
import re
import urllib.parse


async def serve(route, notes):
    """Answers the request if it is for the shared organisation's notes; returns True when it did."""
    req = route.request
    p = urllib.parse.urlparse(req.url).path
    js = lambda o: route.fulfill(body=json.dumps(o), content_type='application/json')
    if p.endswith('/communication-log/organisation/78842/list-data'):
        await js({'data': [{'id': n['id'], 'date': '2026-11-11 12:00:00', 'privacy': 'All', 'creator': 'Carl Healy', 'isImportant': False,
                            'content': '\n<p class="font-weight-bold">Log Notes</p>\n' + n['html'] + '\n<div class="form-row mt-4">\n    </div>\n'} for n in reversed(notes)]})
        return True
    m = re.search(r'/communication-log/organisation/78842/(new|(\d+)/edit)$', p)
    if not m:
        return False
    if req.method == 'GET':
        await js({'status': 'FORM', 'message': "<form id='adminNoteForm'><input type='hidden' name='form[_token]' value='tn'><textarea name='form[logContent]'></textarea></form>"})
        return True
    g = dict(urllib.parse.parse_qsl(req.post_data or '', keep_blank_values=True))
    if m.group(2):
        next(n for n in notes if str(n['id']) == m.group(2))['html'] = g['form[logContent]']
    else:
        notes.append({'id': 91000 + len(notes), 'html': g['form[logContent]']})
    await js({'status': 'CLOSE'})
    return True


def text(notes, head):
    """The plain text of the note whose first line starts with head ('UPC shared checks: Live'), or ''."""
    for n in notes:
        t = re.sub(r'<br\s*/?>', '\n', n['html'])
        t = re.sub(r'<[^>]+>', '', t)
        if t.strip().startswith(head):
            return t
    return ''
