"""Compare desktop Word print output and WebView2 PDF to live --visual reader captures."""
import json
from pathlib import Path
import re
from statistics import median
import sys
import unicodedata
import pymupdf as pdf

root = Path(sys.argv[1])
reader = json.loads((root / 'reader/reading.json').read_text(encoding='utf8'))
elements = reader['elements']
regions = reader['regions']
keys = reader['keys']
dark = elements[1]['color'] == 'rgb(228, 231, 236)'
out = root / 'visual'
out.mkdir(exist_ok=True)
errors = []


def check(ok, *context):
    if not ok:
        errors.append(context)


def luminance(color):
    rgb = [(color >> bit & 255) / 255 for bit in [16, 8, 0]]
    r, g, b = [v/12.92 if v <= .04045 else ((v+.055)/1.055)**2.4 for v in rgb]
    return .2126*r+.7152*g+.0722*b+.05


def metrics(name, pages):
    # All comparisons are in points, at the same physical scale (96 px = 72 pt).
    spans = {}
    steps, offsets, prose, contrast, math = [], [], [], [], []
    paragraph = next(e for e in elements if e['label'].startswith('经过三十二天'))
    paragraph_text = next(s for s in (root/'秋季观测.md').read_text(encoding='utf8').splitlines()
                          if s.startswith('经过三十二天'))
    background = 0x1b1f24 if dark and 'docx' not in name else 0xffffff
    pattern = re.compile('秋季观测|出发前|推导与估计|R00C01|LR00|TD00|SEND100|station1000|POINT\\d{3}')
    for p in pages:
        baselines = []
        for b in p.get_text('dict', flags=0)['blocks']:
            for line in b['lines']:
                for s in line['spans']:
                    if len(s['text']) >= 8 and s['text'] in paragraph_text:
                        prose.append(s['origin'][1])
                    if s['text'].strip() in ['𝑞', 'q', '𝑎', 'a'] and p.number in (1, 3):
                        math.append(s['size'])
                    if p.number == 2 and s['text'].strip() in ('∑', '∑𝑥', '1', '0'):
                        ratio = luminance(s['color']) / luminance(background)
                        contrast.append(max(ratio, 1/ratio))
                    if re.search(r'station\d{4}', s['text']):
                        baselines.append(s['origin'][1])
                    hit = pattern.search(s['text'])
                    if hit:
                        spans[hit[0]] = s
                    if 'POINT' in s['text']:
                        x, y, x1, y1 = s['bbox']
                        images = [i['bbox'] for i in p.get_image_info() if i['bbox'][2] <= x+3]
                        if images:
                            offsets.append(min(abs(top+bottom-y-y1)/2 for _, top, _, bottom in images))
        steps.extend(b-a for a, b in zip(baselines, baselines[1:]) if b > a)
        raw = re.sub(r'[\s\u200b]', '', p.get_text())
        for im in p.get_image_info():
            if im['height'] <= im['width']*5:
                continue
            box = pdf.Rect(im['bbox'])
            check(abs(box.height/box.width*im['width']/im['height']-1) < .02,
                  name, p.number+1, 'distorted tall image')
            check(box.height > 1200 and box.width > p.rect.width*.3,
                  name, p.number+1, 'tall image too small')
        check(len(raw) > 12 or p.get_image_info(), name, p.number+1, 'isolated caption')
        check(not re.search(r'[RW]\d\dC\d\s+\d', p.get_text()), name, p.number+1, 'wrapped cell')
        check(raw.count('今日潮差') == raw.count('复核完成'), name, p.number+1, 'quote split')
        check(raw.count('DAY') == raw.count('COAST'), name, p.number+1, 'heading split')
        for key in re.findall(r'COAST(\d{3})', raw):
            if int(key) % 4 == 0:
                check('POINT'+key in raw, name, p.number+1, 'photo split')
    pre = next(e for e in elements if e['tag'] == 'PRE')
    data = {}
    for label, source, font in [('秋季观测', elements[0], 'YaHei'), ('出发前', elements[1], 'YaHei'),
                                ('推导与估计', elements[5], 'YaHei'), ('station1000', pre, 'Consolas'),
                                ('R00C01', None, 'Segoe'), ('LR00', None, ''), ('TD00', None, ''),
                                ('SEND100', None, '')]:
        span = spans[label]
        data[label] = [span['font'], round(span['size'], 2)]
        check(font in span['font'], name, label, data[label])
        ok = abs(source['size']*.75-span['size']) < .51 if source else span['size'] >= 9.8
        check(ok, name, label, 'font size', data[label])
    data['codeLeading'] = round(median(steps), 2)
    data['captionOffset'] = round(max(offsets, default=999), 2)
    check(len(prose) >= 4, name, 'prose lines', len(prose))
    data['bodyLeading'] = round((prose[-1]-prose[0])/(len(prose)-1), 2) if len(prose) > 1 else 0
    data['mathSize'] = round(min(math, default=0), 2)
    data['formulaContrast'] = round(min(contrast, default=0), 2)
    check(abs(data['bodyLeading']-paragraph['line']*.75) < .6, name, 'body leading', data['bodyLeading'])
    check(data['mathSize'] >= 14, name, 'formula font size', data['mathSize'])
    check(data['formulaContrast'] >= 4.49, name, 'formula contrast', data['formulaContrast'])
    check(abs(median(steps)-pre['line']*.75) < .7, name, 'code leading', data['codeLeading'])
    check(len(offsets) == 8 and max(offsets) <= 5, name, 'caption baseline', data['captionOffset'])
    print(name, len(pages), data)
    return data


def reference(p):
    """Match regions, then use the actual scroll coordinates to slice the captured view."""
    text = re.sub(r'[\s\u200b]', '', unicodedata.normalize('NFKC', p.get_text()))
    hits = [k for k in keys if k in text]
    spans = []

    def add(top, end, region=-1, dx=0):
        spans.append((max(0, top), min(reader['total']-4, end), region, dx))

    def horizontal(i, top, end, left, right):
        r = regions[i]
        pos = [0]+sorted({s['dx'] for s in reader['shots'] if s['region'] == i})
        while left < right:
            dx = max(x for x in pos if x <= left)
            add(top, end, i if dx else -1, dx)
            left = dx + r['w']
            if dx == pos[-1]:
                break

    if p.number == 0:
        add(0, regions[3]['y']-18)
    for i, present in [(3, '100' in text and '163' in text and len(text) < 400),
                       (4, 'A2' in text), (9, '400' in text and '457' in text)]:
        if present:
            r = regions[i]
            horizontal(i, r['y']-8, r['y']+r['h']+8, 0, r['w']+r['extra'])
    if 'FORM02' in text:
        add(keys['FORM02']['y']-10, regions[8]['y']+regions[8]['h']+12)
    for k in ['FORM03', 'FORM04', 'TABLE01', 'TABLE02']:
        if k in hits:
            add(keys[k]['y']-12, keys[k]['y']+60)
    for i, prefix in [(10, 'R'), (11, 'W')]:
        # Repeated column 00 is a row key, not the start of each band.
        rows = {}
        for k in hits:
            if k.startswith(prefix) and not k.endswith('C00'):
                rows.setdefault(int(k[-2:]), []).append(keys[k])
        for col, cells in sorted(rows.items()):
            top = min(c['y'] for c in cells)
            end = max(c['y']+c['h'] for c in cells)
            x = min(c['x'] for c in cells)
            horizontal(i, top-13 if top-regions[i]['y'] > 80 else regions[i]['y']-2, end+12,
                       x, max(c['x']+c['w'] for c in cells))
    charts = [e for e in elements if 'diagramBar' in e['tag']]
    for i, chart in enumerate(charts):
        k = 'GRAPH0'+str(i+1)
        if k in hits:
            add(chart['y']-(70 if not i else 6), keys[k]['y']+40)
    code = [keys[k] for k in hits if k.startswith(('station', 'LEG'))]
    if code:
        add(min(k['y'] for k in code)-(106 if 'station1000' in hits else 5),
            max(k['y']+k['h'] for k in code)+5)
    if 'CODEEND' in hits:
        add(keys['CODEEND']['y']-7, keys['CODEEND']['y']+40)
    if 'DAY100' in hits:
        add(keys['DAY100']['y']-62, keys['DAY100']['y'])
    days = sorted({int(k[-3:]) for k in hits if k.startswith(('DAY', 'POINT', 'COAST'))})
    tall = next(e for e in elements if e['tag'] == 'IMG' and e['h'] > 2000)
    if days:
        add(keys['DAY'+str(days[0])]['y']-10,
            keys.get('DAY'+str(days[-1]+1), tall)['y']-6)
    if any(im['height'] > 5 * im['width'] for im in p.get_image_info()):
        add(tall['y'], tall['y']+tall['h'])
    if '回程与整理' in text or 'TAIL999' in hits or 'FOOT999' in hits or '需重新关联' in text:
        add(tall['y']+tall['h']+10, keys['FOOT999']['y']+60)
    merged = []
    for a, b, r, x in sorted(set(spans), key=lambda s: (s[2], s[3], s[0])):
        if merged and merged[-1][2:] == [r, x] and a <= merged[-1][1]+32:
            merged[-1][1] = max(merged[-1][1], b)
        else:
            merged.append([a, b, r, x])
    slices = []
    for a, b, r, x in sorted(merged):
        frames = []
        while a < b:
            s = max((s for s in reader['shots'] if s['region'] == r and s['dx'] == x and
                     round(s['top']) <= a+1), key=lambda s: s['top'])
            offset = max(0, a-round(s['top']))
            length = min(b-a, reader['clip']['height']-offset)
            assert length > 0, (a, b, r, x)
            frames.append([s['file'], offset, length])
            a += length
        slices.append([x, frames])
    check(slices, p.number+1, 'no reading reference')
    return slices


def render(name, doc):
    info = []
    for page in doc:
        file = f'{name}-{page.number+1:02}.png'
        pix = page.get_pixmap(matrix=pdf.Matrix(4/3, 4/3))
        pix.save(out/file)
        info.append(dict(file=file, width=pix.width, height=pix.height, slices=reference(page)))
    return info

report = {}
for name in ['notes.pdf', 'notes.docx.pdf']:
    with pdf.open(root/name) as doc:
        fmt = 'Word' if 'docx' in name else 'PDF'
        report[fmt] = dict(metrics=metrics(name, list(doc)), pages=render(fmt, doc))
template = Path(__file__).with_name('exportComparison.html').read_text(encoding='utf8')
if dark:
    template = template.replace('</style>', 'figure{background:#1b1f24}</style>')
(out / 'index.html').write_text(template.replace('/*REPORT*/ {}', json.dumps(report)), encoding='utf8')
for error in errors:
    print('FAIL', *error)
sys.exit(int(bool(errors)))
