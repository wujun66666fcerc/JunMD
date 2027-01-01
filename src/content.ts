let purifierPromise: Promise<(typeof import('dompurify'))['default']> | undefined
let turndownPromise: Promise<typeof import('turndown')> | undefined
const getPurifier = () => (purifierPromise ??= import('dompurify').then((m) => m.default))
const getTurndown = () => (turndownPromise ??= import('turndown').then((m) => m.default ?? m))
import { isSynced } from './cloud'
import { choose, copyText, host } from './bridge'
import { detectLanguage, diagramSource, suggestions } from './codeLanguage'
import { labelPastedFences, pastedDiagrams, parse } from './markdown'
import { cellText, tableRows } from './table'
import {
  Asset,
  base,
  decode,
  html,
  image,
  key,
  markdown,
  Pane,
  pdf,
  relative,
  resolve,
  web,
  webpage,
  panes,
} from './model'
import {
  actions,
  ask,
  change,
  emit,
  folder,
  meta,
  open,
  openBrowser,
  type Pasted,
  navigationRequest,
  importDocuments,
  internalFile,
  linkedFile,
  s,
  toast,
  ui,
  waitForPath,
} from './store'

export const light = (path: string, doc = '', markup = '') => {
  ui.lightbox = { path, doc, markup }
  emit()
}
// The host expects base64. Browsers also supply percent-encoded SVG, e.g.
// when pasting a web illustration or copying a rendered diagram.
function embeddedImage(src: string) {
  const header = src.match(/^data:(image\/[^;,]+)(?:;[^,]*)?,/i)
  if (!header || /;base64,$/i.test(header[0])) return src
  return readFile(new Blob([decodeURIComponent(src.slice(header[0].length))], { type: header[1] }))
}
export async function copyImage(path: string, doc: string, markup: string, quiet = false) {
  await host('copy', {
    images: [await embeddedImage(path)],
    html: '<img src="junmd-image-0-src" alt="图片">',
    doc,
    markup,
  })
  if (!quiet) toast('已复制图片')
}
export async function lookup(src: string, id: string, wiki = false) {
  let path = linkedFile(src, id)
  if (web(path) || (await host('exists', { path }))) return path
  if (wiki) {
    if (!image(path) && !markdown(path)) {
      path += '.md'
      if (await host('exists', { path })) return path
    }
    if (/[\\/]/.test(src)) return path
    // A moved file can still have notes and history. Skip stale locations
    // without changing the identity or metadata of any existing record.
    const name = base(path)
    const target = key(name)
    for (const m of Object.values(s.records)) {
      if (key(base(m.path)) !== target || key(m.path) === key(path)) continue
      if (await host('exists', { path: m.path })) return m.path
    }
    return (await host('findFile', { path: folder(id), name })) || path
  }
  return path
}
export async function follow(src: string, p: Pane, wiki = false) {
  if (web(src)) {
    if (webpage(src)) openBrowser(src, p, true)
    else if (/^mailto:/i.test(src)) await host('launch', { path: src })
    else if (/^data:image\//i.test(src)) light(src)
    return
  }
  const [file, ...hash] = src.split('#')
  const heading = decode(hash.join('#'))
  const current = navigationRequest(p)
  if (!file) {
    actions[p.id]?.jump({ heading, remember: true })
    return
  }
  let path = wiki ? await lookup(file, p.doc, true) : linkedFile(file, p.doc)
  const exists = await host('exists', { path })
  if (!current()) return
  if (!exists) {
    const choice = await ask('找不到链接目标', path, undefined, ['重新选择', '复制路径', '取消'])
    if (!current()) return
    if (choice === '复制路径') return copyText(path)
    if (choice !== '重新选择') return
    ;[path] = await choose(false, true, folder(p.doc))
    if (!path || !current()) return
  }
  if (image(path)) light(path)
  else if (markdown(path) || pdf(path) || html(path)) {
    const [target] = await importDocuments([path])
    if (!target || !current()) return
    const dest = target.id
    const pageMatch = pdf(path) ? heading.match(/^page=(\d+)$/i) : null
    const jump = pageMatch ? { offset: Number(pageMatch[1]) } : heading ? { heading } : { offset: 0 }
    if (dest === p.doc) actions[p.id]?.jump({ ...jump, remember: true })
    else await open(dest, p, jump)
  } else await host('launch', { path })
}
export function source(path: string, id: string) {
  return web(path)
    ? path
    : relative(path, meta(id).path ? folder(id) : '')
        .replaceAll('%', '%25')
        .replaceAll('#', '%23')
}
export function link(path: string, id: string) {
  const src = source(path, id)
  return (
    (image(path) ? '!' : '') +
    '[' +
    (web(path) ? '图片' : base(path).replace(/[\[\]]/g, '')) +
    '](<' +
    src +
    '>)'
  )
}
const keepImages = (id: string) => isSynced(meta(id)) || internalFile(meta(id).path)
async function localPicture(path: string, id: string) {
  const m = meta(id)
  const local = key(path).startsWith(key(folder(id)) + '\\')
  if (isSynced(m) && !m.assets.some((a) => key(a.path) === key(path))) return importImage(path, id)
  return internalFile(m.path) && !local ? importImage(path, id) : source(path, id)
}
export async function fileLink(path: string, id: string) {
  await waitForPath(id)
  if (keepImages(id) && image(path) && !web(path)) {
    const local = await localPicture(path, id)
    return '![' + base(path).replace(/[\[\]]/g, '') + '](<' + local + '>)'
  }
  return link(path, id)
}
export async function importImage(src: string, id: string, reuse = false) {
  await waitForPath(id)
  const m = meta(id)
  if (keepImages(id)) reuse = false
  const known = new Set(m.assets.map((a) => a.path))
  if (reuse && m.path) {
    const view = panes(s.layout).find((p) => p.doc === id)
    if (view)
      for (const img of document.querySelectorAll<HTMLElement>(
        '[data-pane="' + view.id + '"] .paper .photo',
      )) {
        const path = img.dataset.path
        if (path && !web(path) && known.size < 100) known.add(path)
      }
  }
  const asset = await host<Asset & { reused?: boolean }>('image', {
    path: m.path ? folder(id) : '',
    src: await embeddedImage(src),
    reuse,
    screenshots: s.screenshots,
    known: [...known],
  })
  if (asset.reused)
    return m.assets.some((a) => key(a.path) === key(asset.path))
      ? 'img/' + base(asset.path)
      : source(asset.path, id)
  m.assets.push(asset)
  change(m)
  return 'img/' + base(asset.path)
}
const readFile = (file: Blob) =>
  new Promise<string>((ok, bad) => {
    const r = new FileReader()
    r.onload = () => ok(String(r.result))
    r.onerror = bad
    r.readAsDataURL(file)
  })
// Web exports can wrap the highlighted code in a toolbar. Use only the
// literal payload and never put an unchecked HTML attribute into a fence.
function webFence(pre: HTMLElement) {
  const code = pre.querySelector<HTMLElement>('code,.cm-content') ?? pre
  const lines = code.querySelectorAll(':scope > .cm-line')
  if (!lines.length) for (const br of code.querySelectorAll('br')) br.replaceWith('\n')
  const value = lines.length
    ? Array.from(lines, (line) => line.textContent).join('\n')
    : (code.textContent ?? '').replace(/\n$/, '')
  const hint = (el: HTMLElement) =>
    [el.dataset.language, el.dataset.lang, el.className.match(/(?:^|\s)(?:language|lang)-(\S+)/i)?.[1]].find(
      (v) => v && /^[a-z0-9_][a-z0-9_+#.-]{0,47}$/i.test(v),
    )
  let lang = hint(code) || hint(pre)
  const bar = pre.firstElementChild
  if (!lang && bar && !bar.contains(code) && bar.querySelector('button')) {
    bar.querySelectorAll('button').forEach((el) => el.remove())
    const label = bar.textContent?.trim().toLowerCase()
    if (label) lang = suggestions('').find((item) => item.keys.includes(label))?.id
  }
  if (
    (!lang || /^(md|markdown|mermaid)$/i.test(lang)) &&
    /^ {0,3}(?:`{3,}|~{3,})[ \t]*mermaid\b/i.test(value) &&
    pastedDiagrams(value).length
  )
    return '\n\n' + value + '\n\n'
  lang ||= detectLanguage(value)
  let width = 3
  for (const match of value.matchAll(/^ {0,3}(\x60{3,})/gm)) width = Math.max(width, match[1].length + 1)
  const marker = '`'.repeat(width)
  return '\n\n' + marker + lang + '\n' + value + '\n' + marker + '\n\n'
}

// Keep Mermaid source when a site exposes it alongside its rendered graphic.
// When only the SVG survives the clipboard, keep the illustration as an image.
function restoreWebDiagrams(root: DocumentFragment, diagrams: string[], plain: string) {
  let i = 0
  for (const svg of root.querySelectorAll('svg')) {
    const wrapper = svg.closest<HTMLElement>(
      '.mermaid,[data-mermaid],[data-source],[data-language="mermaid"],.language-mermaid',
    )
    if (
      !wrapper &&
      !svg.matches('[id^="mermaid"],[aria-roledescription]') &&
      !(diagrams.length && svg.querySelector('text,.node'))
    )
      continue
    const source =
      diagrams[i++] ||
      [wrapper?.querySelector('code')?.textContent, plain].find((value) => value && diagramSource(value))
    if (source) {
      const pre = document.createElement('pre')
      pre.dataset.language = 'mermaid'
      pre.textContent = source
      const dest = wrapper?.closest('pre') ?? wrapper ?? svg
      dest.replaceWith(pre)
    } else {
      const img = document.createElement('img')
      img.alt = '图表'
      svg.querySelectorAll('a').forEach((el) => el.replaceWith(...el.childNodes))
      svg.querySelectorAll('image,use,foreignObject,animate,set').forEach((el) => el.remove())
      const data = new XMLSerializer().serializeToString(svg)
      img.setAttribute('src', 'data:image/svg+xml,' + encodeURIComponent(data))
      svg.replaceWith(img)
    }
  }
  for (const el of root.querySelectorAll<HTMLElement>(
    '.mermaid,code.language-mermaid,[data-language="mermaid"]',
  )) {
    if (el.closest('pre') || el.querySelector('img')) continue
    for (const br of el.querySelectorAll('br')) br.replaceWith('\n')
    const value = el.textContent || ''
    if (!diagramSource(value)) continue
    const pre = document.createElement('pre')
    pre.dataset.language = 'mermaid'
    pre.textContent = value
    el.replaceWith(pre)
  }
}

// A single column has no tabs. Use the clipboard table to disambiguate it
// from ordinary multiline text and to recover rows lost in a plain fallback.
function clipboardTable(DOMPurify: (typeof import('dompurify'))['default'], html: string, plain: string) {
  if (!/<table\b/i.test(html) || /<img\b/i.test(html)) return
  const body = DOMPurify.sanitize(html, {
    RETURN_DOM_FRAGMENT: true,
    ALLOWED_TAGS: ['table', 'tbody', 'thead', 'tfoot', 'tr', 'td', 'th', 'br', 'p', 'div'],
    ALLOWED_ATTR: ['colspan', 'rowspan'],
  })
  if (!body) return
  const tables = body.querySelectorAll('table')
  if (tables.length !== 1) return
  const table = tables[0]
  table.remove()
  if (body.textContent?.trim() || !table.rows.length) return
  const records = plain ? tableRows(plain) : []
  const covered: number[] = []
  let merged = false
  const rows = Array.from(table.rows, (tr, i) => {
    const row: string[] = []
    let col = 0
    for (const td of tr.cells) {
      while (covered[col] > i) col++
      for (const br of td.querySelectorAll('br')) br.replaceWith(' ')
      for (const block of td.querySelectorAll('p,div')) block.append(' ')
      row[col] = td.textContent?.replace(/\s+/g, ' ').trim() ?? ''
      if (td.colSpan !== 1 || td.rowSpan !== 1) merged = true
      const end = col + td.colSpan
      for (; col < end; col++) covered[col] = td.rowSpan ? i + td.rowSpan : table.rows.length
    }
    return row
  })
  // Plain values preserve display numbers and spaces. Trust them only when
  // their shape agrees. A covered cell has no independent value to paste.
  if (!merged && records.length === rows.length && rows.every((row, i) => row.length === records[i].length))
    return records
  if (rows.some((row) => row.length)) return rows
}
type PasteIntent = {
  trusted: boolean
  plain: string
  inCell: boolean
  rich: boolean
  literal: boolean
  label: string
}
function cleanPastedHtml(root: DocumentFragment) {
  root.querySelectorAll('[data-ui],.mdLine:empty').forEach((el) => el.remove())
  for (const el of [...root.querySelectorAll('p,div')]) {
    if (el.closest('pre')) continue
    if (el.querySelector('img,svg,table,hr,input,iframe,pre,code')) continue
    if (!(el.textContent ?? '').replace(/[\s\u00a0\u200b]/g, '')) el.remove()
  }
}

function collapseBlankLines(md: string) {
  const lines = md.split('\n')
  const out: string[] = []
  let fence = ''
  for (const line of lines) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (marker) {
      if (!fence) fence = marker[1][0]
      else if (marker[1][0] === fence) fence = ''
      out.push(line)
      continue
    }
    if (fence) {
      out.push(line)
      continue
    }
    out.push(/^[ \t]+$/.test(line) ? '' : line)
  }
  const result: string[] = []
  let blanks = 0
  fence = ''
  for (const line of out) {
    const marker = line.match(/^ {0,3}(`{3,}|~{3,})/)
    if (marker) {
      if (!fence) fence = marker[1][0]
      else if (marker[1][0] === fence) fence = ''
      blanks = 0
      result.push(line)
      continue
    }
    if (fence) {
      result.push(line)
      continue
    }
    if (line === '') {
      blanks++
      if (blanks > 1) continue
    } else blanks = 0
    result.push(line)
  }
  return result.join('\n')
}

function configureTurndown(td: import('turndown'), semantic: boolean, html: string) {
  td.addRule('compactListItem', {
    filter: 'li',
    replacement(content, node, options) {
      content = content
        .replace(/^\n+/, '')
        .replace(/\n+$/, '')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{2,}(?=(?:[-*+]|\d+\.) )/g, '\n')
      let prefix = (options.bulletListMarker || '-') + ' '
      const parent = node.parentNode as HTMLElement | null
      if (parent && parent.nodeName === 'OL') {
        const start = parent.getAttribute('start')
        const index = Array.prototype.indexOf.call(parent.children, node)
        prefix = (start ? Number(start) + index : index + 1) + '. '
      }
      const indent = ' '.repeat(prefix.length)
      content = content.replace(/\n/gm, '\n' + indent).replace(/^[ \t]+$/gm, '')
      return prefix + content + ((node as Element).nextElementSibling && !/\n$/.test(content) ? '\n' : '')
    },
  })
  td.addRule('cleanBlockquote', {
    filter: 'blockquote',
    replacement(content) {
      content = content
        .replace(/^(?:[ \t]*\n)+|(?:[ \t]*\n)+$/g, '')
        .replace(/[ \t]+$/gm, '')
        .replace(/\n{3,}/g, '\n\n')
      if (!content) return ''
      return (
        '\n\n' +
        content
          .split('\n')
          .map((line) => (line ? '> ' + line : '>'))
          .join('\n') +
        '\n\n'
      )
    },
  })
  // An answer can mix snippets and comparison tables. Keep ordinary
  // spreadsheet/TSV paste on its original path.
  if (semantic && /<table\b/i.test(html))
    td.addRule('webTable', {
      filter: 'table',
      replacement: (_, node) => {
        const rows = Array.from((node as HTMLTableElement).rows, (row) =>
          Array.from(row.cells, (cell) =>
            cellText(cell.querySelector('table') ? (cell.textContent ?? '') : td.turndown(cell)),
          ),
        )
        const width = rows.reduce((max, row) => Math.max(row.length, max), 0)
        if (!width) return ''
        rows[0].length = width
        rows.splice(1, 0, Array(width).fill('---'))
        return '\n\n' + rows.map((row) => '| ' + row.join(' | ') + ' |').join('\n') + '\n\n'
      },
    })
  if (semantic)
    td.addRule('webFence', {
      filter: 'pre',
      replacement: (_, node) => webFence(node as HTMLElement),
    })
  td.addRule('image', {
    filter: 'img',
    replacement: (_, node) =>
      '![' +
      ((node as HTMLElement).getAttribute('alt') || '图片').replace(/[\[\]]/g, '') +
      '](<' +
      (node as HTMLElement).getAttribute('src') +
      '>)',
  })
}

export async function paste(
  dt: DataTransfer,
  id: string,
  { trusted, plain, inCell, rich, literal, label }: PasteIntent,
): Promise<Pasted> {
  const html = dt.getData('text/html'),
    uri =
      dt
        .getData('text/uri-list')
        .split(/\r?\n/)
        .find((x) => x && !x.startsWith('#')) || plain.trim().replace(/^"(.*)"$/, '$1'),
    files = [...dt.files]
  const own = trusted ? await host<{ paths: string[]; markup: string }>('pasteFiles', { doc: id }) : null
  if (inCell && !own?.paths?.length && html) {
    const DOMPurify = await getPurifier()
    const table = clipboardTable(DOMPurify, html, plain)
    if (table) return table
  }
  if (own?.markup && inCell && /\t/.test(plain) && /<table\b/i.test(html)) return plain
  if (own?.markup) return own.markup
  const paths = own?.paths || []
  if (!paths.length && /^(file:\/\/\/|[A-Z]:[\\/])/i.test(uri) && image(uri) && !/[\r\n]/.test(uri)) {
    const path = /^file:/i.test(uri) ? resolve(uri, folder(id)) : uri.replaceAll('/', '\\')
    if (await host('exists', { path })) paths.push(path)
  }
  const htmlImages = /<img\b/i.test(html)
  if (paths.length && !(htmlImages && plain.trim()))
    return (
      await Promise.all(
        paths.map(async (path) =>
          path.startsWith('data:image/')
            ? '![图片](<' + (await importImage(path, id, true)) + '>)'
            : web(path)
              ? '![图片](<' + path + '>)'
              : fileLink(path, id),
        ),
      )
    ).join('\n\n')
  const imageURL = /^https?:\/\/\S+$/i.test(uri) && image(uri)
  // Source text goes in verbatim. A clipboard object or a standalone
  // image URL still follows the existing attachment path.
  if (literal && plain && !files.length && !htmlImages && !imageURL) return { literal: plain }
  if (
    label.trim() &&
    !/[\n\[\]\\]/.test(label) &&
    !files.length &&
    /^https?:\/\/[^\s<>]+$/i.test(plain.trim()) &&
    URL.canParse(plain.trim()) &&
    !image(plain.trim())
  ) {
    const url = plain.trim()
    return { link: '[' + label + '](' + (/[()]/.test(url) ? '<' + url + '>' : url) + ')' }
  }
  const diagrams = rich && !inCell ? pastedDiagrams(plain) : []
  // A copied answer may have both Markdown and an HTML rendering containing
  // only the SVG labels. Prefer the intact source unless there are attachments.
  if (diagrams.length && !htmlImages && !files.length) return labelPastedFences(plain)
  const hasDiagram =
    rich &&
    !inCell &&
    /mermaid|aria-roledescription="(?:flowchart|sequence)|<svg[^>]+id="(?:graph|diagram)/i.test(html)
  const semantic =
    hasDiagram ||
    (rich &&
      !inCell &&
      (/<pre\b/i.test(html) || (!/\t/.test(plain) && !/<table\b/i.test(html))) &&
      /<(?:strong|b|em|i|h[1-6]|ul|ol|blockquote|pre|code|a)\b/i.test(html))
  if (html && (semantic || htmlImages)) {
    const root = document.createElement('template')
    // Preserve source attributes as text before the sanitizer drops arrows
    // such as "-->" from XML-sensitive attribute values. The inert template
    // never enters the live document.
    let input = html
    if (hasDiagram && /data-(?:source|mermaid)\s*=/i.test(html)) {
      root.innerHTML = html
      for (const el of root.content.querySelectorAll<HTMLElement>('[data-source],[data-mermaid]')) {
        const source = el.dataset.mermaid || el.dataset.source
        if (source && diagramSource(source) && (el.matches('svg,.mermaid') || el.querySelector('svg'))) {
          const pre = document.createElement('pre')
          pre.dataset.language = 'mermaid'
          pre.textContent = source
          el.replaceWith(pre)
        }
      }
      input = root.innerHTML
    }
    const DOMPurify = await getPurifier()
    root.innerHTML = DOMPurify.sanitize(input, {
      FORBID_TAGS: ['style', 'script', 'iframe', 'object'],
      ALLOWED_URI_REGEXP: /^(?:(?:https?|mailto|file|blob):|[a-z]:[\\/]|[^a-z]|[a-z+.\-]+(?:[^a-z+.\-:]|$))/i,
    })
    if (hasDiagram || diagrams.length) restoreWebDiagrams(root.content, diagrams, plain)
    cleanPastedHtml(root.content)
    const pics = [...root.content.querySelectorAll('img')]
    let i = 0
    for (const pic of pics) {
      const direct = paths.length === pics.length && image(paths[i]) ? paths[i] : ''
      let src = direct ? await localPicture(direct, id) : pic.getAttribute('src') || ''
      if (!direct && /^(file:\/\/\/|[a-z]:[\\/])/i.test(src)) {
        const local = resolve(src, folder(id))
        src = image(local) && (await host('exists', { path: local })) ? await localPicture(local, id) : ''
      }
      if ((src.startsWith('blob:') || !src) && files[i]) src = await readFile(files[i])
      if (src.startsWith('data:image/')) src = await importImage(src, id, true)
      pic.setAttribute('src', src)
      i++
    }
    const Turndown = await getTurndown()
    const td = new Turndown({
      headingStyle: 'atx',
      codeBlockStyle: 'fenced',
      bulletListMarker: '-',
      emDelimiter: '*',
    })
    configureTurndown(td, semantic, html)
    return collapseBlankLines(td.turndown(root.content)) || plain
  }
  if (imageURL) return link(uri, id)
  if (files.length) {
    const out: string[] = []
    for (const f of files)
      if (f.type.startsWith('image/'))
        out.push('![截图](<' + (await importImage(await readFile(f), id, true)) + '>)')
    if (out.length) return out.join('\n\n')
  }
  return rich && !inCell ? labelPastedFences(plain) : plain
}

export function cleanText(root: HTMLElement) {
  return textNodes(root)
    .map((n) => n.data)
    .join('')
}
const skippedTextTags = new Set(['TEXTAREA', 'STYLE', 'SVG', 'svg', 'SCRIPT'])
export function textNodes(root: HTMLElement) {
  const result: Text[] = []
  if (root.closest('[data-ui],textarea,style,svg,script')) return result
  const stack: Node[] = []
  for (let c = root.lastChild; c; c = c.previousSibling) stack.push(c)
  while (stack.length) {
    const node = stack.pop()!
    if (node.nodeType === 3) {
      result.push(node as Text)
    } else if (node.nodeType === 1) {
      const el = node as Element
      if (skippedTextTags.has(el.tagName) || el.hasAttribute('data-ui')) continue
      for (let c = el.lastChild; c; c = c.previousSibling) stack.push(c)
    }
  }
  return result
}
// The DOM order is shared by copy, annotations and clicks. Locate both ends
// in a single snapshot without cloning images or every preceding section.
export function textIndex(root: HTMLElement, nodes = textNodes(root)) {
  const starts: number[] = []
  let length = 0
  const plain = nodes
    .map((n) => {
      starts.push(length)
      length += n.length
      return n.data
    })
    .join('')
  function offset(node: Node, index: number) {
    const edge = document.createRange()
    edge.setStart(node, index)
    edge.collapse(true)
    let lo = 0,
      hi = nodes.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1,
        n = nodes[mid]
      if (n === node) return starts[mid] + index
      if (edge.comparePoint(n, 0) > 0) hi = mid
      else lo = mid + 1
    }
    return starts[lo] ?? length
  }
  // Adjacent paragraphs have no separator in plain. A quote at an edge
  // must not inherit the surrounding paragraph's note when one is removed.
  function point(at: number) {
    let lo = 0,
      hi = nodes.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (starts[mid] <= at) lo = mid + 1
      else hi = mid
    }
    const node = nodes[lo - 1]
    if (node && at < length) return { node, offset: at - starts[lo - 1] }
  }
  function block(at: number) {
    return point(at)?.node.parentElement?.closest('p,h1,h2,h3,h4,h5,h6,li,td,th,pre,section')
  }
  function limits(from: number, to: number) {
    const first = block(from),
      last = block(to - 1)
    return { from: first ? offset(first, 0) : 0, to: last ? offset(last, last.childNodes.length) : length }
  }
  return { plain, offset, limits, point }
}
export function mixedSelection(root: HTMLElement, range: Range | null) {
  const scope = range?.commonAncestorContainer ?? root
  if (!(scope instanceof Element)) return false
  if (!Array.from(scope.querySelectorAll('img')).some((img) => !range || range.intersectsNode(img)))
    return false
  const walker = document.createTreeWalker(scope, NodeFilter.SHOW_TEXT)
  while (walker.nextNode()) {
    const node = walker.currentNode as Text
    if (
      node.parentElement?.closest('[data-ui],textarea,style,svg,script') ||
      (range && !range.intersectsNode(node))
    )
      continue
    const start = node === range?.startContainer ? range.startOffset : 0
    const end = node === range?.endContainer ? range.endOffset : node.length
    if (node.data.slice(start, end).trim()) return true
  }
  return false
}
export function rawOffset(raw: string, plain: string, count: number) {
  if (count <= 0) return Math.max(0, raw.indexOf(plain.trimStart().slice(0, 5)))
  let idx = 0
  for (let i = 0; i < count; i++) {
    const found = raw.indexOf(plain[i], idx)
    if (found >= 0) idx = found + 1
  }
  return idx
}
export function fromRaw(raw: string, id: string) {
  const el = document.createElement('div')
  el.innerHTML = parse(raw, id)
    .map((b) => '<section>' + b.html + '</section>')
    .join('')
  return el
}
export async function transfer(root: HTMLElement, kind = 'both', doc = '', markup = '', quiet = false) {
  root
    .querySelectorAll('[data-ui],textarea,style,script,button,.footnote-backref,.mdLine:empty')
    .forEach((n) => n.remove())
  root.querySelectorAll<HTMLElement>('.diagram').forEach((n) => {
    n.textContent = n.dataset.source || n.textContent
  })
  root
    .querySelectorAll<HTMLElement>('[data-formula]')
    .forEach((n) => (n.textContent = n.dataset.formula || ''))
  root.querySelectorAll('svg').forEach((n) => n.remove())
  for (const a of root.querySelectorAll('a')) {
    const href = (a.dataset.href ?? a.getAttribute('href') ?? '').trim()
    if (/^(https?:\/\/|mailto:)/i.test(href)) a.setAttribute('href', href)
    else a.removeAttribute('href')
  }
  const imgs: string[] = []
  for (const img of root.querySelectorAll('img')) {
    const photo = img.closest<HTMLElement>('.photo')
    const src = photo?.dataset.path || img.getAttribute('src') || ''
    if (kind === 'text') {
      img.remove()
      continue
    }
    const clean = document.createElement('img')
    clean.setAttribute('data-picture', 'junmd-image-' + imgs.length + '-src')
    clean.alt = '图片 ' + (imgs.length + 1)
    imgs.push(/^data:/i.test(src) ? await embeddedImage(src) : src)
    ;(photo || img).replaceWith(clean)
  }
  const code = root.querySelectorAll('pre,.indentedCode > .mdLiteral')
  root.querySelectorAll('*').forEach((el) => {
    for (const attr of [...el.attributes])
      if (!['data-picture', 'alt', 'src', 'href', 'colspan', 'rowspan'].includes(attr.name))
        el.removeAttribute(attr.name)
  })
  if (kind === 'images') root.replaceChildren(...root.querySelectorAll('img'))
  const html = root.innerHTML.replaceAll('<img data-picture=', '<img src=')
  // Keep real image positions separate from literal “〔图 1〕” in the selection.
  const separator = imgs.length ? crypto.randomUUID() : ''
  root.querySelectorAll('img').forEach((img) => img.replaceWith(separator))
  root.querySelectorAll('br').forEach((n) => n.replaceWith('\n'))
  // Normalize layout breaks only outside literal code. The HTML
  // fragment was captured above, with all syntax still in place.
  const token = code.length ? crypto.randomUUID() : ''
  const literals = Array.from(code, (pre) => {
    const content = pre.textContent!
    pre.textContent = token
    return content
  })
  const soleTable = root.children.length === 1 && root.firstElementChild?.matches('table')
  for (const table of root.querySelectorAll('table')) {
    const rows = [...table.rows].map((row) =>
      [...row.cells].map((cell) => cell.textContent!.trim()).join('\t'),
    )
    table.replaceWith(rows.join('\n') + '\n')
  }
  root.querySelectorAll('p,section,div,h1,h2,h3,h4,h5,h6,tr,li,blockquote,pre').forEach((n) => n.append('\n'))
  let text = root.textContent || ''
  if (root.tagName !== 'PRE') text = text.replace(/\n{3,}/g, '\n\n').trim()
  if (token) {
    let i = 0
    text = text.replaceAll(token, () => literals[i++])
  }
  if (soleTable) text = root.textContent!.replace(/\n$/, '')
  const parts = imgs.length ? text.split(separator) : []
  if (imgs.length)
    text = parts.some((part) => part.trim())
      ? parts.map((part, i) => (i ? '〔图 ' + i + '〕' : '') + part).join('')
      : ''
  if (!text && !imgs.length && markup) text = markup
  if (!text && !imgs.length) {
    toast(kind === 'images' ? '选区内没有图片' : '请先选中正文')
    return
  }
  await host('copy', { html: kind === 'text' ? '' : html, text, images: imgs, parts, kind, doc, markup })
  if (!quiet)
    toast(
      soleTable
        ? '已复制表格'
        : imgs.length
          ? '已复制 ' + imgs.length + ' 张图片' + (text ? '和文字' : '')
          : '已复制文字',
    )
  return true
}
