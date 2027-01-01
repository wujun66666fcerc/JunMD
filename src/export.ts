import { host } from './bridge'
import { restoreZoom } from './codeZoom'
import { lookup } from './content'
import { headingIndex } from './headingIndex'
import { diagrams, preview, wikiCaption, type Block } from './markdown'
import { decode, type Prefs } from './model'
import { docs, meta, s } from './store'
import { exportMarks, pdfTargets } from './exportNotes'
import { tableBands, largeSheets } from './exportLayout'
import { contrastColor } from './contrastColor'

const pageWidth = (190 * 96) / 25.4
const pageHeight = (267 * 96) / 25.4

// Source CSS stays in the reader. Use only its static layout rules, never
// runtime inline styles from the window (which can contain a private path).
let cachedMathFontCss: Promise<string[]> | undefined
async function styleSheet(math: boolean) {
  const rules: string[] = []
  let fontRules: string[] = []
  for (const sheet of document.styleSheets) {
    if (!sheet.href || new URL(sheet.href).pathname !== '/main.css') continue
    if (math && !cachedMathFontCss) {
      const fonts: Promise<string>[] = []
      for (const rule of sheet.cssRules) {
        if (!(rule instanceof CSSFontFaceRule)) continue
        const file = rule.style.getPropertyValue('src').match(/url\("([^"]+\.woff2)"\)/)?.[1]
        if (!file) continue
        const font = rule.style
        fonts.push(
          (async () => {
            const res = await fetch(new URL(file, sheet.href!))
            if (!res.ok) throw Error('公式字体读取失败，请检查安装文件')
            const bytes = new Uint8Array(await res.arrayBuffer())
            let data = ''
            for (let i = 0; i < bytes.length; i += 16384)
              data += String.fromCharCode(...bytes.subarray(i, i + 16384))
            return (
              '@font-face{font-family:' +
              font.fontFamily +
              ';font-style:' +
              font.fontStyle +
              ';font-weight:' +
              font.fontWeight +
              ';src:url(data:font/woff2;base64,' +
              btoa(data) +
              ') format("woff2")}'
            )
          })(),
        )
      }
      cachedMathFontCss = Promise.all(fonts).catch((e) => {
        cachedMathFontCss = undefined
        throw e
      })
    }
    for (const rule of sheet.cssRules) {
      if (!(rule instanceof CSSStyleRule)) continue
      const sel = rule.selectorText
      if (
        (math && sel.includes('.katex')) ||
        /^(?:\*|:root|hr)\b|^\*$|\.(?:paper|rendered|photo|formula|inlineFormula|codebox|codeBar|diagram)\b|\.hljs-/.test(
          sel,
        )
      )
        rules.push(rule.cssText)
    }
  }
  if (math && cachedMathFontCss) fontRules = await cachedMathFontCss
  if (!rules.length || (math && !fontRules.length)) throw Error('未能读取阅读样式，请检查安装文件')
  return [...fontRules, ...rules].join('\n')
}

function layout(t: Prefs, width: number) {
  return `
:root{--line:${Number(t.line)};--size:${Number(t.size)}px;--measure:${Number(t.width)}px}
body{margin:0}
.paper{min-height:0;max-width:var(--measure);padding:0;margin:35px auto 70px;width:88%}
.rendered .photo,.rendered .diagram{cursor:auto}
.codeBar{min-height:31px;user-select:text}
.rendered a:not([href]){color:inherit;text-decoration:none;cursor:auto}
.rendered a.noteRange,.rendered mark{color:inherit;background:none;text-decoration:none}
.rendered .bandTitle{font-size:.86em;font-weight:600;color:var(--soft);margin:1.2em 0 .5em;break-after:avoid}
.insight{margin:0 0 1em;padding:.6em 1em;border-inline-start:4px solid var(--stripe);border-radius:5px;background:var(--code);font-size:.92em}
.insight summary{font-weight:600;cursor:pointer}
.insight div{white-space:pre-wrap;margin-top:.4em}
@page{size:A4;margin:${Math.max(12, Math.min(15, t.size - 2))}mm 10mm;background:var(--bg)}
@media print{
  *{print-color-adjust:exact;-webkit-print-color-adjust:exact}
  .paper{width:${width}px;max-width:none;margin:0 auto}
  .rendered .wide,.rendered table,.katex-display,.inlineFormula>[data-formula]{overflow:visible}
  .rendered td,.rendered th{min-width:0;overflow-wrap:anywhere;padding-inline:var(--cell-pad,.85em)}
  .rendered .wide>table{font-size:var(--table-size,.94em)}
  .rendered .katex-display>.katex{white-space:normal;line-height:1.5}
  .rendered .katex-html:has(>.base:nth-child(2))>.base{margin-block:.18em}
  .rendered .wide td,.rendered .wide th{word-break:normal}
  .rendered :is(h1,h2,h3,h4,h5,h6),section:has(>.rendered>:is(h1,h2,h3,h4,h5,h6)),.codeBar{break-after:avoid}
  .rendered :is(h1,h2,h3,h4,h5,h6,blockquote,.formula,.photo,.diagram,.keepWhole){break-inside:avoid}
  .rendered thead{break-inside:avoid;break-after:avoid}
  .rendered li>:is(ol,ul){break-before:avoid}
  .rendered td,.rendered th{orphans:2;widows:2}
  /* A fragmented table's border can extend to the bottom of the page
     even if its last row ended much earlier. Border the cells instead. */
  .rendered .wide>table:not(.keepWhole){border-color:transparent;border-radius:0}
  .rendered .wide>table:not(.keepWhole) tr>:first-child{border-left:1px solid var(--edge)}
  .rendered .wide>table:not(.keepWhole) tr>:last-child{border-right:1px solid var(--edge)}
  .rendered .wide>table:not(.keepWhole) th{border-top:1px solid var(--edge)}
  .rendered .wide>table:not(.keepWhole) td{border-bottom:1px solid var(--edge)}
  .paper .together{break-inside:avoid}
  .paper section.keepNext,.rendered li.keepNext{break-inside:avoid;break-after:avoid}
  .rendered p{text-wrap:pretty}
  .paper .formula+.mdLine:last-child,.paper .rendered>p+.mdLine:last-child{height:.85em;min-height:0}
  .paper .rendered>.listTail+.mdLine:last-child{margin-bottom:.4em;min-height:0;height:.85em}
  .paper .rendered>hr{margin-block:.85em}
  .paper .rendered .diagram{margin-bottom:.65em}
  .paper .together .rendered>p+.mdLine:last-child{height:1.25em;min-height:0;margin-bottom:0}
  .rendered :is(p,li,pre){orphans:2;widows:2}
  .rendered .photo img,.diagram svg{max-height:${Math.floor(pageHeight - 50)}px;object-fit:contain}
  .rendered .codebox{box-decoration-break:slice;-webkit-box-decoration-break:slice}
  .rendered .mdLine.gap{display:none}
  .rendered .katex{zoom:var(--print-zoom,1)}
}`
}

async function images(root: HTMLElement, id: string) {
  const cache = new Map<string, Promise<string>>()
  const queue = [...root.querySelectorAll<HTMLImageElement>('.photo img')]
  async function embed(img: HTMLImageElement) {
    const photo = img.parentElement!
    const src = photo.dataset.src!
    try {
      img.removeAttribute('loading')
      img.decoding = 'sync'
      const path = photo.dataset.wiki ? await lookup(src, id, true) : photo.dataset.path!
      if (/^data:image\//i.test(path)) img.src = path
      else {
        if (!cache.has(path)) cache.set(path, host<string>('exportImage', { path }))
        img.src = await cache.get(path)!
      }
      await img.decode()
      if (!img.naturalWidth) throw Error()
    } catch {
      const label = (img.alt || src).slice(0, 80)
      throw Error('图片「' + label + '」无法读取。请检查图片位置或网络，文件未导出。')
    }
  }
  let next = 0
  await Promise.all(
    Array.from({ length: Math.min(4, queue.length) }, async () => {
      while (next < queue.length) await embed(queue[next++])
    }),
  )
}

function clean(root: HTMLElement, blocks: Block[], word: boolean) {
  for (const el of root.querySelectorAll<HTMLElement>('.codebox .codeBar')) {
    const label = el.firstElementChild?.textContent || 'text'
    el.textContent = label
    el.removeAttribute('data-ui')
  }
  root.querySelectorAll('br[data-ui]').forEach((el) => el.removeAttribute('data-ui'))
  root.querySelectorAll('[data-ui],script,iframe,object,embed').forEach((el) => el.remove())
  // Image marks have already matched the editor's original alt text.
  for (const img of root.querySelectorAll<HTMLImageElement>('.photo[data-wiki] img'))
    img.alt = wikiCaption(img.alt) || '图片'
  root.querySelectorAll('input').forEach((el) => {
    el.setAttribute('aria-disabled', 'true')
    el.tabIndex = -1
  })
  const anchors = headingIndex(blocks)
  for (const { index, id } of anchors.entries) {
    const heading = root.children[index].querySelector('h1,h2,h3,h4,h5,h6')
    if (heading) heading.id = id
  }
  for (const a of root.querySelectorAll('a')) {
    let url = (a.getAttribute('data-href') ?? a.getAttribute('href') ?? '').trim()
    if (url.startsWith('#')) {
      const target = anchors.find(decode(url.slice(1)))
      if (target) url = '#' + target.id
    }
    if (/^(https?:\/\/|mailto:|#)/i.test(url)) a.setAttribute('href', url)
    else a.removeAttribute('href')
    a.removeAttribute('xlink:href')
  }
  for (const el of root.querySelectorAll('*')) {
    for (const attr of el.getAttributeNames()) {
      if (word && attr === 'data-source') continue
      if (
        (attr.startsWith('data-') &&
          !['data-formula', 'data-marker', 'data-note', 'data-pen'].includes(attr)) ||
        /^(?:on|draggable|contenteditable)/i.test(attr)
      )
        el.removeAttribute(attr)
    }
  }
}

// Keep horizontal scrolling available in HTML. For paper, fit large
// expressions and tables to their containing block before page breaking.
function fit(root: HTMLElement, paper: boolean) {
  for (const table of root.querySelectorAll('table')) {
    const cols = table.rows[0]?.cells.length
    if (cols && table.offsetWidth > table.parentElement!.clientWidth + 1) {
      table.style.setProperty('--cell-pad', Math.min(0.55, 2.4 / cols) + 'em')
      table.style.setProperty('--table-size', Math.max(0.82, Math.min(0.94, 10 / cols)) + 'em')
    }
    if (!paper || !cols) continue
    // Reserve space for short labels before allowing unbroken code to
    // wrap. Intrinsic auto layout with overflow-wrap:anywhere alone can
    // collapse a description table's first column to a single character.
    if (cols <= 7) {
      const header = [...table.rows[0].cells]
      const widths = header.map((c) => c.getBoundingClientRect().width)
      const sum = widths.reduce((a, b) => a + b, 0)
      const em = parseFloat(getComputedStyle(table.parentElement!).fontSize)
      const narrow = table.parentElement!.clientWidth < 8 * em * cols
      if (narrow) {
        table.classList.add('narrowColumns')
        table.style.setProperty('--cell-pad', '.32em')
        table.style.setProperty('--table-size', '.84em')
      }
      if (sum) {
        table.style.tableLayout = 'fixed'
        const even = narrow ? 0.58 : 0.22
        for (const [i, c] of header.entries())
          c.style.width = 100 * (((1 - even) * widths[i]) / sum + even / cols) + '%'
      }
    }
    table.style.fontSize = 'var(--table-size,.94em)'
    for (const cell of table.querySelectorAll<HTMLElement>('th,td')) {
      cell.style.minWidth = '0'
      cell.style.overflowWrap = 'anywhere'
      cell.style.paddingInline = 'var(--cell-pad,.85em)'
    }
  }
  if (paper) {
    // A table of three paragraphs can be taller than several pages.
    // Decide after applying the actual print widths and wrapping rules.
    for (const el of root.querySelectorAll<HTMLElement>('table,tr,.codebox')) {
      const limit = el.matches('tbody>tr:only-child') ? 0.62 : el.matches('tr') ? 0.28 : 0.38
      if (el.offsetHeight < pageHeight * limit) el.classList.add('keepWhole')
    }
    const tail = root.lastElementChild?.querySelector('.rendered')
    while (tail?.lastElementChild?.matches('.mdLine:empty')) tail.lastElementChild.remove()
  }
  for (const el of root.querySelectorAll<HTMLElement>('.katex')) {
    const parent = el.parentElement!
    // KaTeX groups indivisible terms into .base elements. Allow line
    // breaks between those terms before shrinking a long expression.
    let width = 0
    for (const term of el.querySelectorAll<HTMLElement>(':scope > .katex-html > .base'))
      width = Math.max(width, term.getBoundingClientRect().width)
    const available = parent.clientWidth
    if (available && width > available + 1)
      el.style.setProperty('--print-zoom', String((available - 1) / width))
  }
}

export async function publication(id: string, title: string, format: string, includeNotes = false) {
  const m = meta(id),
    t = { ...s.prefs }
  const blocks = preview(docs[id].text, id)
  const root = document.createElement('article')
  root.className = 'paper read'
  // Inert fragments keep image URLs from firing a second request while
  // we resolve wiki targets and fetch the bytes for offline embedding.
  const template = document.createElement('template')
  for (const [i, block] of blocks.entries()) {
    const section = document.createElement('section')
    section.dataset.from = String(block.from)
    section.dataset.block = String(i)
    const body = document.createElement('div')
    body.className = 'rendered'
    template.innerHTML = block.html
    template.content.querySelectorAll('.photo img').forEach((img) => img.removeAttribute('src'))
    body.append(template.content)
    section.append(body)
    root.append(section)
  }
  restoreZoom(
    (at) => root.children[blocks.findLastIndex((b) => b.from <= at)] as HTMLElement,
    m.codeZoom,
    m.formulaZoom,
    m.codeSize,
  )
  // Reflow at the physical page width. Zooming the screen column down
  // changes every font size, including code, footnotes and math.
  // A narrow screen with large type can leave just one character per
  // line in a table. Use the available margins before reducing type.
  const width = Math.min(Math.max(t.width, 30 * t.size), pageWidth - 2)
  const stage = document.createElement('div')
  stage.inert = true
  stage.style.cssText = 'position:fixed;left:-100000px;top:0;visibility:hidden;width:' + width + 'px'
  root.style.cssText = 'max-width:none;padding:0;min-height:0'
  stage.append(root)
  document.body.append(stage)
  try {
    const [css] = await Promise.all([
      format === 'word' ? '' : styleSheet(!!root.querySelector('.katex')),
      images(root, id),
      diagrams(root, format !== 'word' && t.theme === 'dark'),
    ])
    const problem = root.querySelector('.diagramError, .formula small, .inlineFormula small')
    if (problem) throw Error('请先修正正文中的错误。' + problem.textContent)
    const notes = exportMarks(root, includeNotes ? m.notes : [], format === 'html')
    clean(root, blocks, format === 'word')
    if (format !== 'word') {
      const ink = contrastColor(getComputedStyle(root).getPropertyValue('--bg'))
      for (const span of root.querySelectorAll<HTMLElement>('.katex [style*="color"]'))
        if (span.style.color) span.style.color = ink(span.style.color)
    }
    if (format !== 'html') tableBands(root)
    await document.fonts.ready
    fit(root, format !== 'html')
    const sheets = largeSheets(root, format, width, pageHeight)
    if (format === 'word')
      return { content: await (await import('./exportWord')).word(root, t, title, notes) }
    const plan =
      format === 'pdf' && (notes.length || sheets) ? pdfTargets(root, notes, t.theme === 'dark') : undefined
    root.querySelectorAll('[data-note]').forEach((el) => el.removeAttribute('data-note'))
    if (format === 'pdf') root.querySelectorAll('[data-pen]').forEach((el) => el.removeAttribute('data-pen'))
    root.removeAttribute('style')
    const doc = document.implementation.createHTMLDocument(title)
    doc.documentElement.lang = 'zh-CN'
    doc.documentElement.dataset.theme = t.theme
    doc.head.insertAdjacentHTML(
      'afterbegin',
      `<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'; font-src data:; base-uri 'none'; form-action 'none'">`,
    )
    const style = doc.createElement('style')
    style.textContent =
      css +
      layout(t, width) +
      sheets +
      (format === 'html' && notes.length
        ? `
    .rendered mark.highlight{background:color-mix(in srgb,var(--ink) 48%,transparent);border-radius:3px}
    .rendered mark.pen{border-bottom:3px solid var(--ink)}`
        : '')
    doc.head.append(style)
    doc.body.append(root)
    return { content: '<!doctype html>\n' + doc.documentElement.outerHTML, plan }
  } finally {
    stage.remove()
  }
}
