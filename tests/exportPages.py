"""Inspect the directory printed by node tests/exportStress.mjs -- Windows, PyMuPDF."""
from pathlib import Path
from zipfile import ZipFile
from xml.etree import ElementTree as ET
import json
from html import escape
import re
import sys
import pymupdf as pdf

root = Path(sys.argv[1])
src = (root / '秋季观测.md').read_text(encoding='utf8')
patterns = [r'[RW]\d\dC\d\d', r'station\d{4}', r'样本\d{4}', r'LEG\d{4}',
            r'DAY\d{3}', r'COAST\d{3}', r'POINT\d{3}', r'[LT][RD]\d\d站',
            r'(?:ACK|SEND)\d{3}', r'(?:GRAPH|TABLE|FORM)\d\d|CODEEND|TAIL999|FOOT999']
expected = {token for pat in patterns for token in re.findall(pat, src)}
comments = {'东岸核验': '复核东岸观测站的风速', '安全路线': '蓝线返回', '夜间换班': '夜间记录',
            '重叠笔记': '东岸观测站', '链接笔记': '站点说明', '跨页批注': '',
            '表内笔记': 'R12C24', '代码笔记': 'station1160', '长文档尾注': '末尾核验',
            '待重连笔记': '曾经存在的内容', '图片笔记': None}
errors = []


def check(ok, *details):
    if not ok:
        errors.append(details)


def compare_pages(out, pages):
    # Map each printed page back to the corresponding authored lines.
    # A wide row can occur on several pages, with different column bands.
    lines = src.splitlines()
    by_token = {key: i for i, line in enumerate(lines)
                for pat in patterns for key in re.findall(pat, line)}
    rows = []
    for info in pages:
        number = info['page']
        keys = info['markers']
        ix = {by_token[k] for k in keys if k in by_token}
        if number == 1:
            ix.update(range(next(i for i, x in enumerate(lines) if 'bmatrix' in x)))
        if number == 2:
            ix.update(i for i, x in enumerate(lines) if 'bmatrix' in x)
        if 'FORM02' in keys:
            ix.update(i for i, x in enumerate(lines) if x.startswith('$$') and
                      any(t in x for t in ['alpha_', 'underbrace', 'binom', 'iint', 'textcolor']))
        if 'TAIL999' in keys:
            ix.update(range(lines.index('## 回程与整理'), by_token['TAIL999']))
        if not ix and info['images']:
            ix.update(i for i, x in enumerate(lines) if '剖面.png' in x)
        if not ix and '400' in info['start']:
            ix.update(i for i, x in enumerate(lines) if 'q_{400}' in x)
        if not ix and number == 4:
            ix.update(i for i, x in enumerate(lines) if 'q_{400}' in x)
        for i in list(ix):
            if 'COAST' in lines[i] or 'DAY' in lines[i] or 'POINT' in lines[i]:
                for j in range(i + 1, min(i + 6, len(lines))):
                    if lines[j].startswith('###'):
                        break
                    if lines[j].startswith('>'):
                        ix.add(j)
        source = ''.join(f'<p><b>{i+1}</b>{escape(lines[i])}</p>' for i in sorted(ix) if lines[i])
        image = f'{number:03d}.png'
        rows.append(f'<article id="p{number}"><h2>第 {number} 页　<small>{len(keys)} 个内容标识 · '
                    f'{info["images"]} 个位图对象</small></h2><section><div>{source}</div>'
                    f'<a href="{image}"><img loading="lazy" src="{image}" alt="第 {number} 页"></a>'
                    '</section></article>')
    nav = ''.join(f'<a href="#p{i}">{i}</a>' for i in range(1, len(pages)+1))
    (out / 'compare.html').write_text("""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>秋季观测手册 · 逐页对照</title>
<style>body{margin:0 auto;padding:0 4vw 6vh;max-width:1420px;font:16px/1.6 "Microsoft YaHei",sans-serif;
background:#f2f6f5;color:#203936}h1{font-size:25px;margin:30px 0 0}nav{position:sticky;top:0;
background:#f2f6f5;padding:10px 0;display:flex;gap:3px;flex-wrap:wrap}nav a{color:#087269;min-width:26px;
text-align:center;background:white;border-radius:5px;text-decoration:none}nav a:hover{background:#c6eade}
article{scroll-margin-top:100px;border-top:1px solid #cddcd6;margin-bottom:2rem}h2{font-size:18px}
small{color:#587470;font-weight:400}section{display:grid;grid-template-columns:4fr 5fr;gap:24px}
div{max-height:85vh;overflow:auto;min-width:0;padding:12px 18px;border-radius:8px;background:white}
p{font:14px/1.7 Consolas,monospace;white-space:pre-wrap;overflow-wrap:anywhere;margin:5px 0 12px}
b{color:#12847a;margin-right:12px}img{width:100%;display:block;box-shadow:0 2px 12px #29433b18}
@media(max-width:720px){section{display:flex;flex-direction:column}div{max-height:42vh}}</style>
<h1>秋季观测手册 · 逐页对照</h1>左侧列出按内容标识匹配的 Markdown 原文行，右侧为实际导出页。
跨页的代码行和分组的宽表会重复列出原文。点击页面查看大图。<nav>""" + nav + '</nav>' +
        ''.join(rows) + '</html>', encoding='utf8')


def check_word(name, private):
    with ZipFile(root / name) as z:
        document = ET.fromstring(z.read('word/document.xml'))
        count = lambda tag: len(document.findall('.//{*}' + tag))
        check(count('oMath') == 44, name, 'equations', count('oMath'))
        check(count('tbl') == 12, name, 'tables', count('tbl'))
        check(count('group') == 3, name, 'diagrams', count('group'))
        check(count('drawing') == 11, name, 'photos', count('drawing'))
        check(count('commentReference') == (len(comments) if private else 0), name, 'comment ranges')
        xml = z.read('word/comments.xml').decode() if 'word/comments.xml' in z.namelist() else ''
        check(all((memo in xml) == private for memo in comments), name, 'comments')
        check('station1264' in ''.join(document.itertext()), name, 'last code row')


def inspect(name, annotated=False):
    doc = pdf.open(root / name)
    pages, seen, texts = [], [], []
    out = root / (name + '-pages')
    out.mkdir(exist_ok=True)
    for page in doc:
        number = page.number + 1
        text = re.sub(r'[\s\u200b]', '', page.get_text())
        texts.append(text)
        pix = page.get_pixmap(matrix=pdf.Matrix(1.4, 1.4))
        pix.save(out / ('%03d.png' % number))
        images = page.get_image_info()
        check(text or images, name, number, 'empty page')
        outside = [w[4] for w in page.get_text('words') if w[4].strip('\u200b')
                   and not page.rect.contains(pdf.Rect(w[:4]))]
        check(not outside, name, number, 'out of page', outside[:4])
        words = sorted((w for w in page.get_text('words') if len(w[4]) > 2 and w[4].isascii()),
                       key=lambda w: w[1])
        for i, word in enumerate(words):
            a = pdf.Rect(word[:4])
            for other in words[i+1:]:
                if other[1] >= a.y1:
                    break
                b = pdf.Rect(other[:4])
                check((a & b).get_area() <= min(a.get_area(), b.get_area()) * .25,
                      name, number, 'overlap', word[4], other[4])
        for image in images:
            check(page.rect.contains(pdf.Rect(image['bbox'])), name, number, 'cut image')
        if not name.endswith('.docx.pdf'):
            for link in page.get_links():
                check('.invalid/' not in link.get('uri', ''), name, number, 'temporary URL')
            for annot in page.annots():
                body = annot.info['content']
                seen.append(body)
                check(page.rect.contains(annot.rect), name, number, 'off-page annotation', body[:6])
                for memo, quote in comments.items():
                    if memo not in body:
                        continue
                    if quote:
                        check(quote in re.sub(r'\s', '', page.get_textbox(annot.rect)),
                              name, number, 'wrong anchor', memo)
                    elif quote is None:
                        check(annot.type[1] == 'Square' and annot.rect.width > 100,
                              name, number, 'picture frame')
        tokens = [item for pat in patterns for item in re.findall(pat, text)]
        pages.append(dict(page=number, width=round(page.rect.width), height=round(page.rect.height),
                          images=len(images), start=text[:26], end=text[-26:], markers=tokens))
    (out / 'pages.json').write_text(json.dumps(pages, ensure_ascii=False, indent=2), encoding='utf8')
    compare_pages(out, pages)
    full = ''.join(texts)
    missing = sorted(t for t in expected if t not in full)
    check(not missing, name, 'missing markers', len(missing), missing[:12])
    check(all(str(i) in texts[1] for i in range(100, 164)), name, 'matrix overflow')
    check(all(full.count(str(i)) >= 2 for i in range(400, 458)), name, 'tall aligned expression')
    check(full.count('复核完成') == 32, name, 'paragraphs')
    check('整理时请保留最初的观测记录' in full and '异常读数与处理结果' in full, name, 'prose and list')
    check(all(any(m in c for c in seen) == annotated for m in comments), name, 'annotation contents')
    check(annotated or not seen, name, 'private annotation leak')
    print(name, len(doc), 'pages,', len(expected)-len(missing), '/', len(expected),
          'source markers,', len(seen), 'annotations')
    return texts


for variant in ('plain', 'notes'):
    private = variant == 'notes'
    inspect(variant + '.pdf', private)
    check_word(variant + '.docx', private)
    if (root / (variant + '.docx.pdf')).exists():
        inspect(variant + '.docx.pdf')
for problem in errors:
    print('FAIL', *problem)
sys.exit(int(bool(errors)))
