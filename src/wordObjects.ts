import { latexToOmml } from '@quirekit/math-omml'
import { ImportedXmlComponent, ImageRun } from 'docx'
import katex from 'katex'
import { contrastColor } from './contrastColor'

function xml(
  tag: string,
  attributes?: Record<string, string>,
  ...children: (ImportedXmlComponent | string)[]
) {
  const el = new ImportedXmlComponent(tag, attributes)
  for (const child of children) el.push(child)
  return el
}

// KaTeX also accepts commands outside the direct encoder's grammar, e.g.
// textcolor, bm and ket. Use its semantic tree for supported structures.
// A construct with no safe translation aborts the export before disk I/O.
function fromMathML(raw: string, display: boolean, size: string, offset: number) {
  const math = katex.renderToString(raw, {
    displayMode: display,
    output: 'mathml',
    trust: false,
    strict: false,
    maxSize: 30,
    maxExpand: 1000,
  })
  const tree = new DOMParser()
    .parseFromString(math, 'text/html')
    .querySelector('semantics')!.firstElementChild!
  const ink = contrastColor('#fff')
  function nodes(el: Element, color?: string): ImportedXmlComponent[] {
    const children = [...el.children]
    if (el.hasAttribute('mathcolor')) {
      color = ink(el.getAttribute('mathcolor')!).slice(1)
    }
    const part = (tag: string, i: number) => xml('m:' + tag, undefined, ...nodes(children[i], color))
    const ctrl = () =>
      xml(
        'm:ctrlPr',
        undefined,
        xml(
          'w:rPr',
          undefined,
          xml('w:color', { 'w:val': color || '222C32' }),
          xml('w:sz', { 'w:val': size }),
        ),
      )
    switch (el.localName) {
      case 'mtable':
        return [
          xml(
            'm:m',
            undefined,
            ...children.map((row) =>
              xml(
                'm:mr',
                undefined,
                ...[...row.children].map((cell) => xml('m:e', undefined, ...nodes(cell, color))),
              ),
            ),
          ),
        ]
      case 'mtd':
      case 'mpadded':
      case 'mstyle':
      case 'mrow': {
        if (
          children.length >= 3 &&
          children[0].getAttribute('fence') === 'true' &&
          children.at(-1)!.getAttribute('fence') === 'true'
        ) {
          return [
            xml(
              'm:d',
              undefined,
              xml(
                'm:dPr',
                undefined,
                xml('m:begChr', { 'm:val': children[0].textContent || '' }),
                xml('m:endChr', { 'm:val': children.at(-1)!.textContent || '' }),
                ctrl(),
              ),
              xml('m:e', undefined, ...children.slice(1, -1).flatMap((c) => nodes(c, color))),
            ),
          ]
        }
        const items: ImportedXmlComponent[] = []
        for (let i = 0; i < children.length; i++) {
          const op = children[i]
          const sym = op.firstElementChild?.textContent || ''
          if (['munderover', 'msubsup'].includes(op.localName) && /^[∑∏∫∬∭∮⋂⋃]$/.test(sym)) {
            const operand = children[i + 1]
            const body = operand && operand.localName !== 'mo' ? nodes(children[++i], color) : []
            items.push(
              xml(
                'm:nary',
                undefined,
                xml(
                  'm:naryPr',
                  undefined,
                  xml('m:chr', { 'm:val': sym }),
                  xml('m:limLoc', { 'm:val': op.localName === 'munderover' ? 'undOvr' : 'subSup' }),
                  ctrl(),
                ),
                xml('m:sub', undefined, ...nodes(op.children[1], color)),
                xml('m:sup', undefined, ...nodes(op.children[2], color)),
                xml('m:e', undefined, ...body),
              ),
            )
          } else items.push(...nodes(op, color))
        }
        return items
      }
      case 'munder':
        return [xml('m:limLow', undefined, part('e', 0), part('lim', 1))]
      case 'munderover':
        return [
          xml(
            'm:limUpp',
            undefined,
            xml('m:e', undefined, xml('m:limLow', undefined, part('e', 0), part('lim', 1))),
            part('lim', 2),
          ),
        ]
      case 'mi':
      case 'mn':
      case 'mo':
      case 'mtext':
      case 'mspace': {
        const props = xml(
          'w:rPr',
          undefined,
          xml('w:rFonts', { 'w:ascii': 'Cambria Math', 'w:hAnsi': 'Cambria Math' }),
        )
        if (color) props.push(xml('w:color', { 'w:val': color }))
        props.push(xml('w:sz', { 'w:val': size }))
        const variant = el.getAttribute('mathvariant')
        const style =
          variant === 'bold-italic'
            ? 'bi'
            : variant === 'bold'
              ? 'b'
              : el.localName === 'mi' && variant !== 'normal'
                ? 'i'
                : 'p'
        return [
          xml(
            'm:r',
            undefined,
            xml('m:rPr', undefined, xml('m:sty', { 'm:val': style })),
            props,
            xml('m:t', { 'xml:space': 'preserve' }, el.localName === 'mspace' ? ' ' : el.textContent || ''),
          ),
        ]
      }
      case 'mfrac':
        return [xml('m:f', undefined, part('num', 0), part('den', 1))]
      case 'msup':
        return [xml('m:sSup', undefined, part('e', 0), part('sup', 1))]
      case 'msub':
        return [xml('m:sSub', undefined, part('e', 0), part('sub', 1))]
      case 'msubsup':
        return [xml('m:sSubSup', undefined, part('e', 0), part('sub', 1), part('sup', 2))]
      case 'msqrt':
        return [
          xml(
            'm:rad',
            undefined,
            xml('m:radPr', undefined, xml('m:degHide', { 'm:val': '1' })),
            xml('m:deg'),
            xml('m:e', undefined, ...children.flatMap((child) => nodes(child, color))),
          ),
        ]
      case 'mroot':
        return [xml('m:rad', undefined, part('deg', 1), part('e', 0))]
      case 'mover':
        if (el.getAttribute('accent') === 'true')
          return [
            xml(
              'm:acc',
              undefined,
              xml('m:accPr', undefined, xml('m:chr', { 'm:val': children[1].textContent || '' })),
              part('e', 0),
            ),
          ]
        return [xml('m:limUpp', undefined, part('e', 0), part('lim', 1))]
    }
    throw Error(
      '无法转换为 Word 公式，请检查「' +
        raw.slice(0, 70) +
        '」中第 ' +
        (offset + 1) +
        ' 个字符附近的写法。文件未导出。',
    )
  }
  const eq = xml('m:oMath', undefined, ...nodes(tree))
  return display ? xml('m:oMathPara', undefined, eq) : eq
}

// Import just the OMML element. A document node would serialize an
// extra wrapper around the equation and Word would no longer edit it.
export function equation(el: HTMLElement) {
  const formula = el.querySelector<HTMLElement>('[data-formula]')!
  const raw = formula.dataset.formula!
  const display = el.classList.contains('formula')
  const size = String(
    Math.round(parseFloat(getComputedStyle(formula.querySelector('.katex') || formula).fontSize) * 1.5),
  )
  const encoded = latexToOmml(raw, { display })
  if (!encoded.ok) return fromMathML(raw, display, size, encoded.diagnostic.offset)
  const parsed = new DOMParser().parseFromString(encoded.xml, 'application/xml')
  if (parsed.querySelector('parsererror')) throw Error('Word 公式转换失败，文件未导出。')
  const label = formula.querySelector('.tag')?.textContent
  function convert(node: Element): ImportedXmlComponent {
    const result = xml(node.tagName, Object.fromEntries([...node.attributes].map((a) => [a.name, a.value])))
    for (const child of node.childNodes) {
      if (child instanceof Element) result.push(convert(child))
      else if (child.nodeType === Node.TEXT_NODE) result.push(child.textContent || '')
    }
    if (node.tagName === 'w:rPr' && !node.getElementsByTagName('w:sz').length)
      result.push(xml('w:sz', { 'w:val': size }))
    if (node.tagName === 'm:oMath' && label && encoded.ok && encoded.losses.includes('equation-marker'))
      result.push(xml('m:r', undefined, xml('m:t', { 'xml:space': 'preserve' }, '　' + label)))
    return result
  }
  return convert(parsed.documentElement)
}

// Only a Markdown image can create an ImageRun. Keep original bytes for
// Word's native formats and supply the PNG compatibility copy for SVG.
export async function picture(img: HTMLImageElement, maxWidth: number, color?: string) {
  await img.decode()
  const box = img.getBoundingClientRect()
  const maxHeight = img.closest('[data-sheet-width]') ? 1720 : 960
  const factor = Math.min(1, maxWidth / box.width, maxHeight / box.height)
  const width = Math.max(1, Math.floor(box.width * factor)),
    height = Math.max(1, Math.floor(box.height * factor))
  const name = img.alt
  const outline = color
    ? ({ width: 28575, type: 'solidFill', solidFillType: 'rgb', value: color.slice(1) } as const)
    : undefined
  const options = {
    transformation: { width, height },
    altText: { name, title: name, description: name },
    outline,
  }
  const kind = img.src.match(/^data:image\/(png|jpeg|gif|bmp);base64,/)?.[1]
  if (kind)
    return new ImageRun({
      ...options,
      data: img.src,
      type: kind === 'jpeg' ? 'jpg' : (kind as 'png' | 'gif' | 'bmp'),
    })
  const canvas = document.createElement('canvas')
  canvas.width = width * 3
  canvas.height = height * 3
  canvas.getContext('2d')!.drawImage(img, 0, 0, canvas.width, canvas.height)
  const png = canvas.toDataURL()
  canvas.width = 0
  canvas.height = 0
  if (!png.startsWith('data:image/png;')) throw Error('Word 图片转换失败，文件未导出。')
  if (img.src.startsWith('data:image/svg+xml;base64,'))
    return new ImageRun({ ...options, type: 'svg', data: img.src, fallback: { type: 'png', data: png } })
  return new ImageRun({ ...options, type: 'png', data: png })
}

const coord = (v: number) => Math.round(v * 10)
function arrow(marker: string) {
  if (marker === 'none') return 'none'
  return marker.includes('-filled-head') ? 'classic' : 'block'
}
function painted(colour: string, opacity: string) {
  // Transparent SVG paint computes to rgba(0, 0, 0, 0). The RGB
  // components alone would make an opaque black rectangle in Word.
  return colour !== 'none' && !/^rgba\(.+,\s*0\)$/.test(colour) && opacity !== '0' ? 't' : 'f'
}
function colour(value: string, fallback: string) {
  const rgb = value.match(/^rgba?\((\d+), (\d+), (\d+)/)
  return rgb
    ? '#' +
        rgb
          .slice(1)
          .map((n) => Number(n).toString(16).padStart(2, '0'))
          .join('')
    : fallback
}

// A Word group contains independent editable shapes and text boxes. Use
// the geometry produced by Mermaid, without embedding its SVG as a picture.
export function drawing(root: HTMLElement, index: number) {
  const svg = root.querySelector('svg')!
  const bounds = svg.getBoundingClientRect()
  const { width: w, height: h } = bounds
  if (!w || !h || svg.querySelector('image, use, canvas')) return
  const scale = root.closest('[data-sheet-width]') ? 1 : Math.min(1, 665 / w, 925 / h)
  const size = coord(w) + ',' + coord(h)
  const group = xml('v:group', {
    'xmlns:v': 'urn:schemas-microsoft-com:vml',
    id: 'Diagram' + index,
    coordorigin: '0,0',
    coordsize: size,
    style: 'width:' + w * scale * 0.75 + 'pt;height:' + h * scale * 0.75 + 'pt',
  })
  let count = 0
  const place = (x: number, y: number, width: number, height: number) =>
    'position:absolute;left:' +
    coord(x) +
    ';top:' +
    coord(y) +
    ';width:' +
    coord(width) +
    ';height:' +
    coord(height)
  const id = () => 'Diagram' + index + 'Item' + ++count
  for (const el of svg.querySelectorAll<SVGGraphicsElement>(
    'rect,circle,ellipse,path,polygon,polyline,line,text,foreignObject',
  )) {
    if (el.closest('defs,marker,clipPath,mask,pattern')) continue
    const style = getComputedStyle(el)
    if (style.display === 'none' || style.opacity === '0') continue
    const box = el.getBoundingClientRect()
    const x = box.left - bounds.left,
      y = box.top - bounds.top,
      width = box.width,
      height = box.height
    if (!width && !height) continue
    if (el.matches('text,foreignObject')) {
      // textContent concatenates the words on either side of an authored
      // HTML break. Keep real line breaks in the editable text box.
      // The measurement stage is hidden, so innerText can be empty.
      const source = el.querySelector('br') ? (el.cloneNode(true) as Element) : el
      source.querySelectorAll('br').forEach((br) => br.replaceWith('\n'))
      const label = source.textContent?.trim()
      if (!label) continue
      const font = el.querySelector('.nodeLabel,span,tspan') ?? el
      const fontSize = parseFloat(getComputedStyle(font).fontSize)
      const points = Math.max(20, Math.round(fontSize * (el.getScreenCTM()?.a || 1) * scale * 1.5))
      // Mermaid draws an autonumber's background as a marker on a
      // zero-length line. Geometry conversion skips those lines. Restore
      // the disc behind the editable label so it is visible on white.
      const badge = el.matches('text.sequenceNumber')
      if (badge) {
        const diameter = Math.max(height + 5, width + 8, (points * 1.1) / scale)
        group.push(
          xml('v:oval', {
            id: id(),
            style: place(x + (width - diameter) / 2, y + (height - diameter) / 2, diameter, diameter),
            fillcolor: '#333333',
            stroked: 'f',
          }),
        )
      }
      const tx = xml(
        'w:txbxContent',
        undefined,
        xml(
          'w:p',
          undefined,
          xml(
            'w:pPr',
            undefined,
            // Word's automatic CJK line spacing can exceed Mermaid's 1.5em
            // and crop the last line inside a fixed-height multiline node.
            xml('w:spacing', {
              'w:before': '0',
              'w:after': '0',
              ...(el.closest('.node') && el.matches('foreignObject')
                ? { 'w:line': String(points * 14), 'w:lineRule': 'exact' }
                : { 'w:line': '240' }),
            }),
            xml('w:jc', { 'w:val': 'center' }),
          ),
          xml(
            'w:r',
            undefined,
            xml(
              'w:rPr',
              undefined,
              xml('w:rFonts', { 'w:ascii': 'Segoe UI', 'w:eastAsia': 'Microsoft YaHei' }),
              xml('w:color', {
                'w:val': badge
                  ? 'FFFFFF'
                  : el.matches('text')
                    ? colour(getComputedStyle(font).fill, '#222C32').slice(1)
                    : '222C32',
              }),
              xml('w:sz', { 'w:val': String(points) }),
            ),
            ...label
              .split(/\r?\n/)
              .flatMap((s, i) => [...(i ? [xml('w:br')] : []), xml('w:t', { 'xml:space': 'preserve' }, s)]),
          ),
        ),
      )
      const node = el.closest('.node')?.getBoundingClientRect()
      const padding = node ? Math.min(box.left - node.left, node.right - box.right) - 5 : 12
      const extra = Math.max(-width / 8, Math.min(padding, 12, Math.max(0, x), Math.max(0, w - x - width)))
      group.push(
        xml(
          'v:rect',
          {
            id: id(),
            style: place(x - extra, y - 5, width + extra * 2, height + 10) + ';v-text-anchor:middle',
            filled: 'f',
            stroked: 'f',
          },
          xml('v:textbox', { inset: '0,0,0,0' }, tx),
        ),
      )
      continue
    }
    const attr = {
      id: id(),
      style: place(x, y, width, height),
      fillcolor: colour(style.fill, '#EDF3F3'),
      strokecolor: colour(style.stroke, '#647275'),
      strokeweight: Math.max(0.5, parseFloat(style.strokeWidth) * 0.75 * scale) + 'pt',
      stroked: painted(style.stroke, style.strokeOpacity),
      filled: painted(style.fill, style.fillOpacity),
    }
    if (el.matches('rect,circle,ellipse')) {
      group.push(xml(el.matches('rect') ? 'v:rect' : 'v:oval', attr))
    } else if (el instanceof SVGGeometryElement) {
      const matrix = el.getScreenCTM()
      if (!matrix) continue
      const length = el.getTotalLength()
      if (!length) continue
      const n = Math.max(2, Math.min(120, Math.ceil(length / 4)))
      const points = Array.from({ length: n + 1 }, (_, i) => {
        const p = el.getPointAtLength((length * i) / n).matrixTransform(matrix)
        return coord(p.x - bounds.x) + ',' + coord(p.y - bounds.y)
      })
      const path =
        'm ' +
        points[0] +
        ' l ' +
        points.slice(1).join(',') +
        (el.matches('polygon') || /z$/i.test(el.getAttribute('d') || '') ? ' x' : '') +
        ' e'
      const shape = xml('v:shape', { ...attr, coordsize: size, style: place(0, 0, w, h), path })
      if (style.markerEnd !== 'none' || style.markerStart !== 'none' || style.strokeDasharray !== 'none')
        shape.push(
          xml('v:stroke', {
            endarrow: arrow(style.markerEnd),
            startarrow: arrow(style.markerStart),
            dashstyle:
              el.classList.contains('edge-pattern-solid') ||
              style.strokeDasharray === 'none' ||
              /^0(px)?([, ]|$)/.test(style.strokeDasharray)
                ? 'solid'
                : 'dash',
          }),
        )
      group.push(shape)
    }
  }
  return count ? xml('w:r', undefined, xml('w:pict', undefined, group)) : undefined
}
