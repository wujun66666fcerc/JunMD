"""Compare rendered page pixels to corresponding live reading screenshots.
Optional follow-up to exportCorpus.py. Requires Pillow and NumPy. Ink runs
are a cue for inspection, not a font size or an OCR completeness check.
"""
from functools import lru_cache
import json
from pathlib import Path
import sys

import numpy as np
from PIL import Image


@lru_cache(maxsize=12)
def read(file):
    with Image.open(file) as image:
        return np.asarray(image.convert('L'))


def lines(image, scale):
    # Ignore the antialiased outermost pixel at fractional paper edges.
    area = image[1:-1, 1:-1]
    background = int(np.median(area[:, 3]))
    ink = area < background-85 if background > 125 else area > background+85
    dark = (ink.sum(axis=1) >= max(4, ink.shape[1]*.003)).astype(np.int8)
    changes = np.diff(np.r_[0, dark, 0])
    start, end = np.where(changes == 1)[0], np.where(changes == -1)[0]
    heights, steps = (end-start)/scale, np.diff(start)/scale
    # Skip tiny specks and tall solid fills, e.g. tables and diagrams.
    typical = heights[(heights >= 6) & (heights <= 38)]
    pitch = steps[(steps > 12) & (steps < 90)]
    return dict(inkHeight=round(float(np.median(typical)), 2) if typical.size else None,
                pitch=round(float(np.median(pitch)), 2) if pitch.size else None,
                inkPercent=round(float(100*ink.mean()), 3),
                lastInk=round(float(100*end[-1]/len(ink)), 1) if end.size else 0,
                edge=bool(ink[:3].any() or ink[-3:].any() or ink[:, :3].any() or ink[:, -3:].any()))


def inspect(directory):
    root = Path(directory)
    report = json.loads((root/'visual/check.json').read_text(encoding='utf8'))['report']
    results = {}
    for name, group in report.items():
        pages, flags = [], []
        for i, page in enumerate(group['pages'], start=1):
            source = np.vstack([read(root/'reader'/file)[top:top+height]
                                for file, top, height in page['slices'][0][1]])
            left = lines(source, 1)
            right = lines(read(root/'visual'/page['file']), 1.5)
            pages.append(dict(reader=left, printed=right))
            if (right['edge'] or right['inkPercent'] < .24 or
                    right['lastInk'] < (12 if i == len(group['pages']) else 40) or
                    (right['inkHeight'] and left['inkHeight'] and
                     right['inkHeight'] < left['inkHeight']*.57)):
                flags.append(i)
        results[name] = pages
        print(root.name, name, len(pages), 'inspect', flags)
    (root/'visual/pixels.json').write_text(json.dumps(results), encoding='utf8')


for directory in sys.argv[1:]:
    inspect(directory)
