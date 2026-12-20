"""Audit editions of a real document and match each print page to the live reader.
Run after exportCorpus.mjs --visual and Word's ExportAsFixedFormat. Work locally.
"""
import json
import re
import sys
import unicodedata
from statistics import median
from collections import Counter
from pathlib import Path
from zipfile import ZipFile
import xml.etree.ElementTree as ET
import pymupdf as pdf


def normalize(text):
    return ''.join(c for c in unicodedata.normalize('NFKC', text).lower() if c.isalnum())


def match_index(passages):
    source, ys = [], []
    for value, y, height in passages:
        token = normalize(value)
        source.append(token)
        ys.extend([y] * len(token))
    full = ''.join(source)
    unique = {}
    for i in range(len(full)-8):
        key = full[i:i+9]
        unique[key] = ys[i] if key not in unique else None
    return unique


def shots(reader, start, end):
    frames = []
    while start < end:
        frame = max((s for s in reader['shots'] if s['region'] == -1 and round(s['top']) <= start+1),
                    key=lambda s: s['top'])
        offset = max(0, start-round(frame['top']))
        length = min(end-start, reader['clip']['height']-offset)
        assert length > 0, (start, end, frame)
        frames.append([frame['file'], offset, length])
        start += length
    return frames


def check_pages(root, out, reader, index, name, errors):
    doc = pdf.open(root / ('review.pdf' if name == 'PDF' else 'review.docx.pdf'))
    pages, text, positions = [], [], []
    sizes = Counter()
    notes = set()
    for page in doc:
        number = page.number+1
        key = f'{name}-{number:03d}'
        lines = [s for b in page.get_text('dict', flags=0, clip=pdf.INFINITE_RECT())['blocks']
                 for line in b['lines'] for s in line['spans'] if s['text'].strip(' \u200b')]
        bottom, overlap = 0, 0
        active = []
        for span in sorted(lines, key=lambda s: s['bbox'][1]):
            box = pdf.Rect(span['bbox'])
            bottom = max(bottom, box.y1)
            if box.x0 < -1 or box.x1 > page.rect.width+1 or box.y0 < -2 or box.y1 > page.rect.height+2:
                errors.append((key, 'bounds', list(map(round, box))))
            if re.search('KaTeX|Math|Symbol', span['font']):
                continue
            sizes[span['font'], round(span['size'], 1)] += len(span['text'])
            active = [b for b in active if b.y1 > box.y0]
            for other in active:
                if (box & other).get_area() > .45 * min(box.get_area(), other.get_area()):
                    overlap += 1
            active.append(box)
        for annot in page.annots():
            body = annot.info['content']
            notes.update(re.findall(r'Review \d', body))
            if not page.rect.contains(annot.rect) or not page.get_textbox(annot.rect).strip():
                errors.append((key, 'annotation'))
        value = normalize(page.get_text())
        text.append(value)
        if not value and not page.get_image_info():
            errors.append((key, 'empty'))
        points = sorted(y for i in range(len(value)-8) if (y := index.get(value[i:i+9])) is not None)
        if points:
            # Ignore isolated running headers, repeated captions and footnote jumps.
            # Repeated table headings and short code tokens can coincide
            # with a distant passage. Keep the dense matches near the median.
            center = median(points)
            points = [v for v in points if abs(v-center) <= 2*reader['clip']['height']]
        if points:
            trim = len(points)//32
            positions.append((points[trim], points[-1-trim]))
        else:
            positions.append(None)
        target = out/(key+'.png')
        if not target.exists() or target.stat().st_mtime < Path(doc.name).stat().st_mtime:
            page.get_pixmap(matrix=pdf.Matrix(2, 2)).save(target)
        coverage = round(100*bottom/page.rect.height)
        pages.append(dict(file=target.name,width=round(page.rect.width*4/3),height=round(page.rect.height*4/3),
                          coverage=coverage, overlap=overlap, matches=len(points),
                          detail=f'第 {number} 页 · {round(page.rect.width)} × {round(page.rect.height)} pt · 144 dpi'))
    # Match using whole pages, then include nearby text around cut lines and
    # unmatchable material, e.g. equations, figures and their captions.
    total = reader['total']-6
    for i, pos in enumerate(positions):
        before = next((p[1] for p in positions[:i][::-1] if p), 0)
        after = next((p[0] for p in positions[i+1:] if p), total)
        first, last = pos if pos else sorted([before, after])
        lo = max(0, min(first, max(before, first-800))-70)
        hi = min(total, max(last, min(after, last+800))+110)
        slices = [[0, shots(reader, lo, hi)]]
        for s in reader['shots']:
            if s['region'] == -1:
                continue
            region = reader['regions'][s['region']]
            if not (lo <= region['y'] <= hi):
                continue
            top = max(0, region['y']-round(s['top']))
            slices.append([s['dx'], [[s['file'], top, min(region['h'], reader['clip']['height']-top)]]])
        pages[i]['slices'] = slices
    for e in reader['elements']:
        if e['tag'] not in ['H1', 'H2', 'H3']:
            continue
        title = normalize(e['label'])
        if len(title) > 8 and title in ''.join(text) and not any(title in p for p in text):
            errors.append((name, 'heading split', e['y']))
    labels_path = root/'reader/labels.json'
    if labels_path.exists():
        labels = [normalize(s) for s in json.loads(labels_path.read_text(encoding='utf8'))]
        for i, label in enumerate(labels):
            if label and not any(label in page for page in text):
                errors.append((name, 'missing diagram label', i))
        if name == 'Word':
            with ZipFile(root/'review.docx') as z:
                xml = ET.fromstring(z.read('word/document.xml'))
            editable = Counter(normalize(''.join(box.itertext())) for box in xml.findall('.//{*}txbxContent'))
            missing = Counter(filter(bool, labels)) - editable
            if missing:
                errors.append((name, 'missing editable diagram labels', sum(missing.values())))
    if name == 'PDF':
        if len(pages) > 1 and pages[-1]['coverage'] < 12 and not doc[-1].get_image_info():
            print(name, 'inspect short final page', len(pages), pages[-1]['coverage'])
        with ZipFile(root/'review.docx') as z:
            xml = ET.fromstring(z.read('word/document.xml'))
            if len(xml.findall('.//{*}commentReference')) != len(notes):
                errors.append(('annotation count', len(notes)))
    print(name, len(pages), 'pages, short', [i+1 for i, p in enumerate(pages[:-1]) if p['coverage'] < 40],
          'check overlaps', [i+1 for i, p in enumerate(pages) if p['overlap']],
          'interpolated', [i+1 for i, p in enumerate(pages) if not p['matches']], sizes.most_common(2))
    doc.close()
    return dict(width=reader['clip']['width'], pages=pages)


def inspect(directory):
    root = Path(directory)
    reader = json.loads((root/'reader/reading.json').read_text(encoding='utf8'))
    out = root/'visual'
    out.mkdir(exist_ok=True)
    index = match_index(reader['passages'])
    errors = []
    report = {name: check_pages(root, out, reader, index, name, errors) for name in ('PDF','Word')}
    template = Path(__file__).with_name('exportComparison.html').read_text(encoding='utf8')
    size = next((e['size'] for e in reader['elements'] if e['tag'] in ['P', 'listBoundary', 'listTail']),
                reader.get('size',17))
    template = template.replace('秋季观测手册', '长文档').replace('17 px', f'{size:g} px')
    template = template.replace('../notes.', '../review.').replace('左侧按本页内容截取', '左侧按相邻文字定位，可能包含上下页内容')
    (out/'index.html').write_text(template.replace('/*REPORT*/ {}', json.dumps(report)), encoding='utf8')
    (out/'check.json').write_text(json.dumps(dict(report=report, errors=errors)), encoding='utf8')
    print(root.name, 'errors', len(errors), errors[:6])
    return bool(errors)


sys.exit(int(any([inspect(root) for root in sys.argv[1:]])))
