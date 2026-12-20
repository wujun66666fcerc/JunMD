import { equation, picture, drawing } from './wordObjects'
import { noteText } from './exportNotes'
import {
  BorderStyle,
  Bookmark,
  CommentRangeStart,
  CommentRangeEnd,
  CommentReference,
  Document,
  ExternalHyperlink,
  ImportedXmlComponent,
  InternalHyperlink,
  LevelFormat,
  Packer,
  PageOrientation,
  Paragraph,
  ParagraphProperties,
  Table,
  TableCell,
  TableLayoutType,
  TableRow,
  TextRun,
  WidthType,
  type INumberingOptions,
  type IParagraphOptions,
  type IRunOptions,
  type ISectionOptions,
  type ParagraphChild,
} from 'docx'
import { decode, type Prefs, type Mark } from './model'

const ink = '222C32',
  accent = '127469',
  light = 'F5F7F8'
const font = { ascii: 'Segoe UI', hAnsi: 'Segoe UI', eastAsia: 'Microsoft YaHei' }
const rule = { style: BorderStyle.SINGLE, size: 5, color: 'D9E1E2' } as const
const usable = 717
const px = (v: number) => Math.round(v * 15)

// w:textAlignment vertically centers mixed inline objects on each line.
// It is distinct from the paragraph's horizontal justification (w:jc).
class IllustratedParagraph extends Paragraph {
  constructor(options: IParagraphOptions) {
    super(options)
    for (const item of this.root)
      if (item instanceof ParagraphProperties)
        item.push(new ImportedXmlComponent('w:textAlignment', { 'w:val': 'center' }))
  }
}
const text = (value: string) => value.replace(/[\x00-\x08\x0b\x0c\x0e-\x1f]/g, '')

export async function word(root: HTMLElement, t: Prefs, title: string, notes: Mark[]) {
  const base = { font, color: ink, size: Math.round(t.size * 1.5) }
  const config: Array<INumberingOptions['config'][number]> = []
  const bookmarks = new Map(
    [...root.querySelectorAll<HTMLElement>('h1[id],h2[id],h3[id],h4[id],h5[id],h6[id]')].map((el, i) => [
      el.id,
      'heading' + i,
    ]),
  )
  const comments = notes
    .filter((n) => noteText(n))
    .map((n) => ({
      id: Number(n.id),
      author: 'JunMD',
      initials: 'JM',
      children: noteText(n)
        .split(/\r?\n/)
        .map((line) => new Paragraph({ children: [new TextRun({ font, text: text(line), size: 20 })] })),
    }))
  const ranges = new Map<number, { first: HTMLElement; last: HTMLElement }>()
  for (const el of root.querySelectorAll<HTMLElement>('[data-note]')) {
    const id = Number(el.dataset.note)
    if (!noteText(notes[id])) continue
    const at = el.closest<HTMLElement>('.formula,.inlineFormula') || el
    const range = ranges.get(id)
    if (range) range.last = at
    else ranges.set(id, { first: at, last: at })
  }
  const placed = new Set<number>()
  function run(node: Node, format: IRunOptions): ParagraphChild[] {
    if (!(node instanceof HTMLElement) || !node.matches('mark,.photo,.formula,.inlineFormula'))
      return inline(node, format)
    const f = { ...format }
    if (node.dataset.note) {
      const n = notes[Number(node.dataset.note)]
      const color = n.color.slice(1)
      if (n.kind === 'highlight') {
        const fill = color
          .match(/../g)!
          .map((x) =>
            Math.round((255 + parseInt(x, 16)) / 2)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')
        f.shading = { fill }
      } else f.underline = { type: 'thick', color }
    }
    const result = inline(node, f)
    for (const [id, range] of ranges) {
      if (node === range.first) result.unshift(new CommentRangeStart(id))
      if (node === range.last) {
        result.push(new CommentRangeEnd(id), new TextRun({ children: [new CommentReference(id)] }))
        placed.add(id)
      }
    }
    return result
  }
  function inline(node: Node, format: IRunOptions): ParagraphChild[] {
    if (node.nodeType === Node.TEXT_NODE) {
      const value = text(node.textContent || '')
      if (node.parentElement?.closest('pre'))
        return value
          .split('\n')
          .map((line, i) => new TextRun({ ...format, text: line, break: i ? 1 : undefined }))
      const plain = value.replaceAll('\n', '')
      return plain ? [new TextRun({ ...format, text: plain })] : []
    }
    if (!(node instanceof HTMLElement)) return []
    if (node.matches('.formula,.inlineFormula')) return [equation(node)]
    if (node.matches('.photo')) return [objects.get(node)!]
    if (node.tagName === 'BR') return [new TextRun({ break: 1 })]
    if (node instanceof HTMLInputElement)
      return [
        new TextRun({ ...format, font: 'Segoe UI Symbol', color: accent, text: node.checked ? '☑ ' : '☐ ' }),
      ]
    const f = { ...format }
    if (node.matches('strong,b,th')) f.bold = true
    if (node.matches('em,i')) f.italics = true
    if (node.matches('s,del')) f.strike = true
    if (node.matches('sup')) f.superScript = true
    if (node.matches('code')) {
      f.font = { ...font, ascii: 'Consolas', hAnsi: 'Consolas' }
      f.size = Math.round(parseFloat(getComputedStyle(node).fontSize) * 1.5)
      if (!node.closest('pre')) {
        f.color = accent
        f.shading = { fill: light }
      }
    }
    if (node.matches('[class*="hljs-"]')) {
      const rgb = getComputedStyle(node).color.match(/\d+/g)
      // The dark reading palette is too pale on Word's white page.
      const factor = t.theme === 'dark' ? 0.5 : 1
      if (rgb)
        f.color = rgb
          .slice(0, 3)
          .map((v) =>
            Math.round(Number(v) * factor)
              .toString(16)
              .padStart(2, '0'),
          )
          .join('')
      if (node.classList.contains('hljs-comment')) f.italics = true
    }
    if (node.matches('a[href]')) {
      f.color = accent
      f.underline = {}
    }
    const children = [...node.childNodes].flatMap((child) => run(child, f))
    if (node instanceof HTMLAnchorElement) {
      const href = node.getAttribute('href')
      if (href?.startsWith('#')) {
        const anchor = bookmarks.get(decode(href.slice(1)))
        if (anchor) return [new InternalHyperlink({ anchor, children })]
      } else if (href) return [new ExternalHyperlink({ link: href, children })]
    }
    return children
  }
  let diagramIndex = 0
  const objects = new Map<HTMLElement, ParagraphChild>()
  for (const el of root.querySelectorAll<HTMLElement>('.photo')) {
    const cell = el.closest('td,th')
    objects.set(
      el,
      await picture(
        el.querySelector('img')!,
        cell ? Math.max(10, cell.clientWidth - 30) : usable,
        el.dataset.note ? notes[Number(el.dataset.note)].color : undefined,
      ),
    )
  }
  const blocks: (Paragraph | Table)[] = []
  const leading = { line: px(t.line * t.size), lineRule: 'atLeast' as const }
  const para = (children: ParagraphChild[], opts: IParagraphOptions = {}, illustrated = false) => {
    const Type = illustrated ? IllustratedParagraph : Paragraph
    blocks.push(new Type({ children, spacing: { after: 120, ...leading }, ...opts }))
  }
  function table(el: HTMLTableElement) {
    const rows = [...el.rows]
    if (!rows.length) return
    const widths = [...rows[0].cells].map((c) => px((usable * c.offsetWidth) / el.offsetWidth))
    const compact = widths.length > 7
    const next = el.closest('section')?.nextElementSibling
    const caption =
      !el.nextElementSibling &&
      next?.querySelector(':scope>.rendered>p:first-child') &&
      (next.textContent?.length || 0) < 70
    const narrow = el.classList.contains('narrowColumns')
    const cellFormat = {
      ...base,
      size: Math.min(base.size, compact ? 21 : Math.round(base.size * (narrow ? 0.84 : 0.94))),
    }
    blocks.push(
      new Table({
        width: { type: WidthType.PERCENTAGE, size: 100 },
        columnWidths: widths,
        // AutoFit redistributes the measured grid for long identifiers,
        // sometimes squeezing Chinese headings to one character per line.
        layout: el.style.tableLayout === 'fixed' ? TableLayoutType.FIXED : undefined,
        margins: { top: 85, bottom: 85, left: compact ? 35 : 125, right: compact ? 35 : 125 },
        borders: {
          top: rule,
          left: rule,
          right: rule,
          bottom: rule,
          insideHorizontal: rule,
          insideVertical: rule,
        },
        rows: rows.map(
          (row) =>
            new TableRow({
              cantSplit: row.classList.contains('keepWhole'),
              tableHeader: row.parentElement?.tagName === 'THEAD',
              children: [...row.cells].map(
                (cell, i) =>
                  new TableCell({
                    width: { type: WidthType.DXA, size: widths[i] },
                    shading: cell.tagName === 'TH' ? { fill: light } : undefined,
                    children: [
                      new Paragraph({
                        children: run(cell, cellFormat),
                        keepNext:
                          cell.tagName === 'TH' ||
                          (el.classList.contains('keepWhole') && (row !== rows.at(-1) || !!caption)),
                        spacing: { before: 0, after: 0, line: compact ? 260 : 300 },
                        alignment:
                          cell.style.textAlign === 'right'
                            ? 'right'
                            : cell.style.textAlign === 'center'
                              ? 'center'
                              : 'left',
                      }),
                    ],
                  }),
              ),
            }),
        ),
      }),
    )
  }
  function visit(el: HTMLElement, depth = 0, numbering?: IParagraphOptions['numbering']) {
    const together = !!el.closest('section.keepNext,li.keepNext')
    const quote = !!el.closest('blockquote')
    const opts: IParagraphOptions = quote
      ? {
          shading: { fill: 'F0F8F6' },
          border: {
            left: { ...rule, size: 18, color: accent, space: 13 },
            top: { ...rule, size: 48, color: 'F0F8F6', space: 0 },
            bottom: { ...rule, size: 48, color: 'F0F8F6', space: 0 },
          },
          indent: { left: 300, right: 180 },
          spacing: { before: 100, after: 180, ...leading },
          keepLines: el.offsetHeight < 600,
        }
      : { keepNext: together, keepLines: together || !!el.closest('li.keepWhole') || undefined }
    if (el.matches('.gap')) return
    if (el.matches('.bandTitle'))
      return para(run(el, { ...base, color: accent, bold: true, size: 19 }), {
        keepNext: true,
        spacing: { before: 140, after: 85 },
      })
    if (el instanceof HTMLTableElement) return table(el)
    if (el.matches('hr'))
      return para([], { keepNext: together, border: { bottom: rule }, spacing: { after: 120 } })
    if (el.matches('h1,h2,h3,h4,h5,h6')) {
      const heading = ('Heading' + el.tagName[1]) as IParagraphOptions['heading']
      const children = run(el, {
        ...base,
        size: Math.round(parseFloat(getComputedStyle(el).fontSize) * 1.5),
        bold: true,
      })
      const id = bookmarks.get(el.id)
      return para(id ? [new Bookmark({ id, children })] : children, {
        heading,
        keepLines: true,
        ...(el.closest('[data-sheet-width]') ? { alignment: 'center' as const } : {}),
        keepNext: true,
        spacing: { before: 200, after: 145 },
      })
    }
    if (el.matches('ol,ul')) {
      const ordered = el instanceof HTMLOListElement
      const reference = 'list' + config.length
      config.push({
        reference,
        levels: [
          {
            level: 0,
            format: ordered ? LevelFormat.DECIMAL : LevelFormat.BULLET,
            text: ordered ? '%1.' : '•',
            start: ordered ? el.start : 1,
            alignment: 'left',
            style: {
              run: { color: accent, font: 'Segoe UI' },
              paragraph: { indent: { left: 440 * (depth + 1), hanging: 380 } },
            },
          },
        ],
      })
      for (const item of el.children) {
        const task = item.querySelector(':scope > input,:scope > p:first-child > input')
        visit(item as HTMLElement, depth + 1, task ? false : { reference, level: 0 })
      }
      return
    }
    if (el.matches('pre,.codeBar')) {
      const header = el.matches('.codeBar')
      const padding = { ...rule, color: light, size: 72, space: 0 }
      return para(run(el, header ? { ...base, color: '59676F', size: 18 } : base), {
        keepNext: header || together,
        keepLines: !!el.closest('.keepWhole'),
        widowControl: true,
        spacing: {
          before: header ? 110 : 0,
          after: header ? 0 : 160,
          line: header ? 360 : px(parseFloat(getComputedStyle(el).lineHeight)),
          lineRule: 'atLeast',
        },
        indent: { left: 180, right: 180 },
        border: { left: padding, right: padding, ...(header ? { top: padding } : { bottom: padding }) },
        shading: { fill: light },
      })
    }
    if (el.matches('.diagram')) {
      const group = drawing(el, ++diagramIndex)
      if (group) return para([group], { alignment: 'center', spacing: { before: 90, after: 180, line: 240 } })
      const code = el.dataset.source || ''
      return para(
        code
          .split('\n')
          .map((line, i) => new TextRun({ font: 'Consolas', text: line, break: i ? 1 : undefined })),
        { shading: { fill: light } },
      )
    }
    if (el.matches('.formula')) return para(run(el, base), { alignment: 'center' })
    if (el.matches('.mdLine')) return para([], { keepNext: together, spacing: { after: 0 } })
    // Tight lists put runs directly in li. Flush only at actual block
    // boundaries so nested lists do not swallow their parent's text.
    let pending: ParagraphChild[] = []
    function flush(beforeList = false) {
      if (!pending.length) return
      para(
        pending,
        {
          ...opts,
          ...(beforeList || el.matches('li>p:has(+ol,+ul)') ? { keepNext: true } : {}),
          ...((el.closest('[data-sheet-width]') && !el.closest('.sheetExample')) ||
          (el.matches('p:has(>.photo:only-child)') && !el.textContent?.trim())
            ? { alignment: 'center' as const }
            : {}),
          ...(depth ? { indent: { left: depth * 440 }, spacing: { after: 50 }, numbering } : {}),
        },
        !!el.querySelector('.photo'),
      )
      pending = []
      numbering = undefined
    }
    for (const child of el.childNodes) {
      if (
        child instanceof HTMLElement &&
        child.matches('div,section,ol,ul,li,p,pre,table,hr,h1,h2,h3,h4,h5,h6,blockquote')
      ) {
        flush(el.matches('li') && child.matches('ol,ul'))
        visit(child, depth, numbering)
        numbering = undefined
      } else pending.push(...run(child, quote ? { ...base, color: '516873' } : base))
    }
    flush()
  }
  const sections: ISectionOptions[] = []
  function finish(width = 11906, height = 16838) {
    if (!blocks.length && sections.length) return
    const size =
      width > height
        ? { width: height, height: width, orientation: PageOrientation.LANDSCAPE }
        : { width, height }
    const side = width === 11906 ? 570 : 850
    sections.push({
      properties: { page: { size, margin: { top: 850, bottom: 850, left: side, right: side } } },
      children: blocks.splice(0),
    })
  }
  for (const child of root.children) {
    const section = child as HTMLElement
    const { sheetWidth, sheetHeight } = section.dataset
    if (sheetWidth && blocks.length) finish()
    visit(section)
    if (sheetWidth) finish(px(Number(sheetWidth)) + 1700, px(Number(sheetHeight)) + 1700)
  }
  finish()
  if (placed.size !== comments.length) throw Error('未能完整定位 Word 批注，请检查标记范围。文件未导出。')
  const doc = new Document({
    title,
    creator: 'JunMD',
    numbering: { config },
    styles: { default: { document: { run: base } } },
    comments: comments.length ? { children: comments } : undefined,
    sections,
  })
  return Packer.toBase64String(doc)
}
