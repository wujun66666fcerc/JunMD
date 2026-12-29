import { codeBody, codeFrame, diagramFrame, formatRange, zoomHandle } from './codeBlock'
import { detectLanguage } from './codeLanguage'
import { contrastColor } from './contrastColor'
import { diagramError } from './diagramError'
import hl from 'highlight.js/lib/core'
import bash from 'highlight.js/lib/languages/bash'
import c from 'highlight.js/lib/languages/c'
import csharp from 'highlight.js/lib/languages/csharp'
import cpp from 'highlight.js/lib/languages/cpp'
import css from 'highlight.js/lib/languages/css'
import go from 'highlight.js/lib/languages/go'
import java from 'highlight.js/lib/languages/java'
import javascript from 'highlight.js/lib/languages/javascript'
import json from 'highlight.js/lib/languages/json'
import powershell from 'highlight.js/lib/languages/powershell'
import python from 'highlight.js/lib/languages/python'
import rust from 'highlight.js/lib/languages/rust'
import sql from 'highlight.js/lib/languages/sql'
import typescript from 'highlight.js/lib/languages/typescript'
import xml from 'highlight.js/lib/languages/xml'
import yaml from 'highlight.js/lib/languages/yaml'
import katex from 'katex'
import MarkdownIt from 'markdown-it'
import Token from 'markdown-it/lib/token.mjs'
import parseList from 'markdown-it/lib/rules_block/list.mjs'
import parseUnderline from 'markdown-it/lib/rules_block/lheading.mjs'
import type StateBlock from 'markdown-it/lib/rules_block/state_block.mjs'
import parseImage from 'markdown-it/lib/rules_inline/image.mjs'
import parseLink from 'markdown-it/lib/rules_inline/link.mjs'
import footnote from 'markdown-it-footnote'
import { decode, imgUrl, key, resolve } from './model'
import { draftMarker, flow, line, stop } from './flow'
import { itemStops, requiresSeparator, type ListItem } from './writing'
import { bindReading, bindSource } from './sourceMap'
import { longRun } from './textRuns'
import { docs, folder } from './store'
hl.registerLanguage('python', python)
hl.registerLanguage('cpp', cpp)
hl.registerLanguage('csharp', csharp)
hl.registerLanguage('c', c)
hl.registerLanguage('java', java)
hl.registerLanguage('javascript', javascript)
hl.registerLanguage('typescript', typescript)
hl.registerLanguage('sql', sql)
hl.registerLanguage('bash', bash)
hl.registerLanguage('json', json)
hl.registerLanguage('yaml', yaml)
hl.registerLanguage('xml', xml)
hl.registerLanguage('css', css)
hl.registerLanguage('powershell', powershell)
hl.registerLanguage('rust', rust)
hl.registerLanguage('go', go)

hl.registerAliases(['shell', 'sh', 'zsh'], { languageName: 'bash' })
const md = new MarkdownIt({ html: false, breaks: true, linkify: true }).use(footnote)
// A list starts at the space, not the first keystroke. Check the logical
// line after the current quote/list prefix. Literal blocks never enter here.
function markerLine(state: StateBlock, line: number) {
  const start = state.bMarks[line] + state.tShift[line]
  const end = state.eMarks[line]
  if (end - start > 10 || end <= start) return false
  return /^(?:[-*+]|\d{1,9}[.)])$/.test(state.src.slice(start, end))
}
// markdown-it scans subsequent siblings inside its list rule, without
// invoking the rule again. Stop that scan at an unfinished marker too.
md.block.ruler.before(
  'list',
  'pendingMarker',
  (state, start, _end, silent) => silent && markerLine(state, start),
  { alt: ['list'] },
)
md.block.ruler.at(
  'list',
  (state, start, end, silent) => {
    if (markerLine(state, start)) return false
    if (silent && state.parentType === 'paragraph' && state.sCount[start] >= state.blkIndent) {
      const pos = state.bMarks[start] + state.tShift[start]
      // A confirmed but still empty child must interrupt its parent's paragraph.
      if (/^(?:[-*+]|0{0,8}1[.)])[ \t]+$/.test(state.src.slice(pos, state.eMarks[start]))) return true
    }
    return parseList(state, start, end, silent)
  },
  { alt: ['paragraph', 'reference', 'blockquote'] },
)
// Setext is checked before paragraph terminators. Decline just the single
// dash underline so the paragraph rule can consume '-' or break before '- '.
md.block.ruler.at('lheading', (state, start, end, silent) => {
  const count = state.tokens.length,
    parent = state.parentType,
    line = state.line
  if (!parseUnderline(state, start, end, silent)) return false
  const last = state.line - 1
  if (state.src.slice(state.bMarks[last] + state.tShift[last], state.eMarks[last]).trimEnd() !== '-')
    return true
  state.tokens.length = count
  state.line = line
  state.parentType = parent
  return false
})
const esc = md.utils.escapeHtml
md.validateLink = (url) =>
  !/^(javascript|vbscript|data|blob):/i.test(url) || /^data:image\/(gif|png|jpeg|webp);/i.test(url)
const highlightCache = new Map<string, string>()
const mathCache = new Map<string, string>()
const renderCacheLimit = 512
function lruGet(cache: Map<string, string>, key: string) {
  const hit = cache.get(key)
  if (hit !== undefined) {
    cache.delete(key)
    cache.set(key, hit)
  }
  return hit
}
function lruSet(cache: Map<string, string>, key: string, value: string) {
  if (cache.size >= renderCacheLimit) cache.delete(cache.keys().next().value!)
  cache.set(key, value)
}
function math(raw: string, displayMode: boolean, marker: string) {
  const cacheable = raw.length <= 16384 && raw.trim().length > 0
  const key = cacheable ? (displayMode ? '1:' : '0:') + raw : ''
  if (cacheable) {
    const cached = lruGet(mathCache, key)
    if (cached !== undefined) return cached
  }
  try {
    if (!raw.trim()) throw Error()
    const html =
      '<span data-formula="' +
      esc(raw) +
      '">' +
      katex.renderToString(raw, {
        displayMode,
        throwOnError: true,
        trust: false,
        strict: false,
        output: 'html',
        maxSize: 30,
        maxExpand: 1000,
      }) +
      '</span>'
    if (cacheable) lruSet(mathCache, key, html)
    return html
  } catch {
    return (
      '<code>' +
      esc(marker + raw + marker) +
      '</code><small data-ui>' +
      (raw.trim() ? '公式语法有误' : '公式未完成') +
      '</small>'
    )
  }
}
// Match the opener's entire delimiter. Escaped backslashes cancel in
// pairs, so a TeX line break immediately before a closer is valid.
function mathClose(src: string, pos: number, end: number, marker: string) {
  for (; pos < end && src[pos] !== '\n'; pos++) {
    if (src[pos] === '\\' && (src[pos + 1] === '$' || src[pos + 1] === '\\')) pos++
    else if (src[pos] === '$' && pos + marker.length <= end && src.startsWith(marker, pos)) return pos
  }
  return -1
}
md.block.ruler.before(
  'fence',
  'displayMath',
  (state, start, end, silent) => {
    const first = state.bMarks[start] + state.tShift[start]
    if (!state.src.startsWith('$$', first)) return false
    // A list paragraph probes for a terminator before leaving its own
    // indentation. The next equation may already belong to an outer level.
    const indent = silent ? Math.min(state.blkIndent, state.sCount[start]) : state.blkIndent
    // A complete expression on its own line can interrupt a paragraph.
    // Leave a line with trailing text or multiple expressions to inline parsing.
    for (let line = start; line < end; line++) {
      const a = state.bMarks[line] + state.tShift[line],
        b = state.eMarks[line]
      if (line > start) {
        if (state.isEmpty(line) || state.sCount[line] < indent) break
        if (/^#{1,6} |^\x60{3}|^~{3}/.test(state.src.slice(a, b))) break
      }
      const close = mathClose(state.src, line === start ? first + 2 : a, b, '$$')
      if (close === -1) continue
      if (state.src.slice(close + 2, b).trim()) return false
      if (silent) return true
      const t = state.push('math', '', 0)
      t.content = state
        .getLines(start, line + 1, state.blkIndent, false)
        .trim()
        .slice(2, -2)
      t.markup = '$$'
      t.meta = {}
      t.map = [start, line + 1]
      state.line = line + 1
      return true
    }
    return false
  },
  { alt: ['paragraph', 'reference', 'blockquote', 'list'] },
)
function renderFormula(t: Token, block: boolean) {
  const markup = math(t.content, block, t.markup)
  const tag = block ? 'div' : 'span'
  const ready = Number.isInteger(t.meta.relative) && markup.startsWith('<span')
  return (
    '<' +
    tag +
    ' class="' +
    (block ? 'formula' : 'inlineFormula') +
    '"' +
    (ready ? ' data-math-at="' + t.meta.relative + '" data-math-length="' + t.meta.length + '"' : '') +
    '>' +
    markup +
    (ready ? zoomHandle(true) : '') +
    '</' +
    tag +
    '>'
  )
}
md.renderer.rules.math = (ts, i) => renderFormula(ts[i], true)
md.inline.ruler.before('emphasis', 'cjkStrong', (state, silent) => {
  if (!state.src.startsWith('**', state.pos)) return false
  const m = state.src
    .slice(state.pos, state.posMax)
    .match(/^\*\*([^\n*]+[。，；：！？、）”」』])\*\*(?=[\p{L}\p{N}])/u)
  if (!m) return false
  const next = state.pos + m[0].length
  if (!silent) {
    state.push('strong_open', 'strong', 1)
    // This rule only corrects the closing emphasis boundary. Its content
    // still uses the normal inline grammar and physical source offsets.
    const max = state.posMax
    state.pos += 2
    state.posMax = next - 2
    state.md.inline.tokenize(state)
    state.posMax = max
    state.push('strong_close', 'strong', -1)
  }
  state.pos = next
  return true
})
md.inline.ruler.before('escape', 'inlineMath', (st, silent) => {
  if (st.src[st.pos] !== '$') return false
  const marker = st.pos + 1 < st.posMax && st.src[st.pos + 1] === '$' ? '$$' : '$'
  const from = st.pos + marker.length
  if (marker === '$' && /\s/.test(st.src[from])) return false
  const end = mathClose(st.src, from, st.posMax, marker)
  // A price followed by prose must not borrow the opener of the next
  // amount or expression. A paired numeric expression such as $12$ is valid.
  const currency =
    marker === '$' &&
    end > from &&
    end + 1 < st.posMax &&
    !/\s/.test(st.src[end + 1]) &&
    /^\d+(?:[.,]\d+)*[，、。；：！？,;:]\s*\p{L}/u.test(st.src.slice(from, end))
  if (end < 0 || currency || (marker === '$' && /\s/.test(st.src[end - 1]))) {
    // Keep incomplete input editable. Never reinterpret the second half
    // of an unmatched "$$" as a new single-dollar opener.
    if (!silent) st.pending += marker
    st.pos = from
    return true
  }
  const next = end + marker.length
  if (!silent) {
    const t = st.push('mathInline', '', 0)
    t.markup = marker
    t.content = st.src.slice(from, end)
    t.meta = { at: st.pos, token: st.src.slice(st.pos, next) }
  }
  st.pos = next
  return true
})
md.renderer.rules.mathInline = (ts, i) => renderFormula(ts[i], false)
export function picturePath(src: string) {
  return decode(src)
    .replaceAll('\\', '/')
    .replace(/^(\.\/)+/, '')
}
const imageWidth = /\|(\d+|full)$/
function media(
  src: string,
  label: string,
  id: string,
  wiki = false,
  span?: { start: number; end: number; marker?: boolean },
) {
  const m = label.match(imageWidth)
  const width = m?.[1],
    history = docs[id]?.heldImages,
    name = history && /^img\/(jun-[^/]+)$/i.exec(picturePath(src))?.[1],
    file = (history && name && history[key(name)]?.path) || resolve(src, folder(id))
  return (
    '<span class="photo" draggable="false" ' +
    (span?.marker ? 'data-marker ' : '') +
    (span?.start !== undefined ? 'data-start="' + span.start + '" data-end="' + span.end + '" ' : '') +
    'contenteditable="false" data-src="' +
    esc(src) +
    '" data-path="' +
    esc(file) +
    '" ' +
    (wiki ? 'data-wiki="1"' : '') +
    ' style="width:' +
    (width === 'full' ? '100%' : width ? Number(width) + 'px' : 'fit-content') +
    '">' +
    '<img draggable="false" src="' +
    esc(imgUrl(file)) +
    '" alt="' +
    esc(m ? label.slice(0, m.index) : label) +
    '">' +
    '<span data-ui class="broken">图片加载失败 <button data-act="retry">重试</button><button data-act="origin">查看来源</button></span>' +
    '<span data-ui class="handles">' +
    ['nw', 'ne', 'sw', 'se'].map((x) => '<i data-corner="' + x + '"></i>').join('') +
    '</span></span>'
  )
}
md.inline.ruler.before('link', 'extendedLink', (st, silent) => {
  if (!['!', '['].includes(st.src[st.pos])) return false
  const str = st.src.slice(st.pos, st.posMax)
  const wiki = str.match(/^(!?)\[\[([^\]\n]+)\]\]/)
  const normal = str.match(/^(!?)\[([^\]\n]*)\]\((<[^>\n]*>|(?:[^()\n]|\([^()\n]*\))+)\)/)
  if (!wiki && !normal) return false
  // Let the native rule resolve escaped label delimiters and their offsets.
  if (normal && /\\[\\\[\]]/.test(normal[2])) return false
  let src = '',
    label = ''
  if (wiki) {
    const [file, alias] = wiki[2].split('|')
    src = file
    label = wiki[1] ? wiki[2] : alias || file
  } else if (normal) {
    src = normal[3]
      .replace(/\s+["'][^'"]*["']$/, '')
      .trim()
      .replace(/^<|>$/g, '')
    label = normal[2]
  }
  if (!md.validateLink(src)) return false
  if (!silent) {
    const t = st.push((wiki || normal)![1] ? 'photo' : 'direct', '', 0)
    t.content = label
    t.meta = { src, wiki: !!wiki, at: st.pos, token: (wiki || normal)![0] }
  }
  st.pos += (wiki || normal)![0].length
  return true
})
// Reuse the parser's label boundary and final offset. A destination or
// title may contain a closing parenthesis long before the actual end.
md.inline.ruler.at('link', (st, silent) => {
  const at = st.pos
  if (!parseLink(st, silent)) return false
  if (!silent) {
    const end = st.md.helpers.parseLinkLabel(st, at, true)
    if (end >= 0) st.tokens.at(-1)!.meta = { suffix: st.src.slice(end, st.pos) }
  }
  return true
})
// Capture the native rule as well (reference images and nested labels).
md.inline.ruler.at('image', (st, silent) => {
  const at = st.pos
  if (!parseImage(st, silent)) return false
  if (!silent) st.tokens.at(-1)!.meta = { at, token: st.src.slice(at, st.pos) }
  return true
})
md.renderer.rules.direct = (ts, i) =>
  '<a href="#" data-href="' +
  esc(ts[i].meta.src) +
  '" ' +
  (ts[i].meta.wiki ? 'data-wiki="1"' : '') +
  '>' +
  esc(ts[i].content) +
  '</a>'
md.renderer.rules.photo = (ts, i, _, env) =>
  media(ts[i].meta.src, ts[i].content, env.id, ts[i].meta.wiki, ts[i].meta)
const referenceSource = (token: Token) => decode(token.attrGet('src') || '')
md.renderer.rules.image = (ts, i, _, env) =>
  media(referenceSource(ts[i]), ts[i].content, env.id, false, ts[i].meta)

// Local Save As can also carry managed images opened by a link. Cloud
// uploads use only embedded pictures. Both ignore code and unused labels.
export function* imageSources(text: string, includeLinks = false) {
  if (!text.includes(includeLinks ? '[' : '!')) return
  for (const block of md.parse(text, {}))
    for (const token of block.children || []) {
      if (token.type === 'photo' || (includeLinks && token.type === 'direct')) yield token.meta.src as string
      else if (token.type === 'image') yield referenceSource(token)
      else if (includeLinks && token.type === 'link_open') yield decode(token.attrGet('href') || '')
    }
}
export function retryPhoto(photo: HTMLElement) {
  const img = photo.querySelector('img')
  if (!img || !photo.dataset.path) return
  photo.classList.remove('failed')
  img.src = imgUrl(photo.dataset.path)
}
function highlight(lang: string, code: string) {
  if (!hl.getLanguage(lang)) return esc(code)
  const cacheable = code.length <= 32768
  const key = cacheable ? lang + '\0' + code : ''
  if (cacheable) {
    const cached = lruGet(highlightCache, key)
    if (cached !== undefined) return cached
  }
  const value = hl.highlight(code, { language: lang, ignoreIllegals: true }).value
  if (cacheable) lruSet(highlightCache, key, value)
  return value
}
md.renderer.rules.fence = (ts, i, _, env) => {
  const t = ts[i],
    lang = t.info.trim().split(/\s/)[0].toLowerCase(),
    code = codeBody(t)
  if (lang === 'mermaid') {
    const diagram = '<div class="diagram"><pre>' + esc(code) + '</pre></div>'
    return env.live ? diagram : diagramFrame(t, diagram)
  }
  const syntax = highlight(lang, code)
  return codeFrame(
    t,
    esc(lang || 'text'),
    '<pre data-fence><code>' + syntax + (code.endsWith('\n') ? '<br data-ui>' : '') + '</code></pre>',
  )
}
md.renderer.rules.code_block = (ts, i) =>
  codeFrame(ts[i], 'text', '<pre><code>' + esc(ts[i].content.replace(/\n$/, '')) + '</code></pre>')
md.renderer.rules.table_open = () => '<div class="wide"><table>'
md.renderer.rules.table_close = () => '</table></div>'
md.renderer.rules.text = (tokens, i) => {
  const token = tokens[i]
  const task = token.meta?.task
  const value = task === undefined ? token.content : token.content.slice(3)
  const box =
    task === undefined
      ? ''
      : '<input type="checkbox" data-start="' +
        task +
        '" tabindex="-1" ' +
        (token.content[1] === ' ' ? '' : 'checked') +
        '>'
  // Preserve authored spaces without exposing renderer newlines after <br>
  // or between block tags. The ordinary text path needs no extra elements.
  const text = esc(value)
  if (token.meta?.listExit) return draftMarker(token.meta.listExit) + text + '</span>'
  return box + (/  |\t/.test(value) ? '<span class="literalSpacing">' + text + '</span>' : text)
}
// Lists can own trailing blank lines in the parser map. Reassign them to
// the inter-block gap, including blank lines containing just indentation.
function startOfBlanks(src: string, starts: number[], endLine: number, firstLine: number) {
  let i = endLine
  while (i > firstLine && /^[ \t]*\n?$/.test(src.slice(starts[i - 1], starts[i] ?? src.length))) i--
  return i
}

// Margins between list paragraphs are zero. Every blank row needs a real
// layout box and an editing stop, including the first one before a sibling.
md.renderer.rules.junBlank = (tokens, i) => tokens[i].meta.html
function containerLayout(tokens: Token[], src: string, starts: number[], base: number, live: boolean) {
  const result: Token[] = []
  const items: ListItem[] = []
  let listParagraphs: number[] | undefined
  let consumed = base
  const stack: { level: number; last?: number; ordinal?: number; end?: number }[] = []
  const quotes: number[] = []
  // A bare separator is needed to leave a list's lazy paragraph. The
  // parser assigns that row to the preceding item, before list_close.
  const separators = new Set<number>()
  if (tokens[0].type === 'blockquote_open') {
    for (const [i, t] of tokens.entries()) {
      if (
        t.type === 'ordered_list_open' &&
        t.map &&
        tokens[i - 1]?.type === 'paragraph_close' &&
        requiresSeparator('paragraph_open', t.type, Number(t.attrGet('start') ?? 1))
      )
        separators.add(t.map[0] - 1)
      if (t.type !== 'paragraph_open' || !t.map || !tokens[i - 1]?.type.endsWith('list_close')) continue
      separators.add(t.map[0] - 1)
      if (tokens[i + 3]?.type.endsWith('list_open')) separators.add(t.map[1])
    }
  }
  let row = tokens[0].map![0]
  for (const t of tokens) {
    const previous = result.at(-1)
    // The outer block can be a quote or a parent list. Record only actual
    // single-line paragraphs immediately after a child list, never literal
    // content or the first row of a longer paragraph.
    if (
      t.type === 'paragraph_open' &&
      previous?.type.endsWith('list_close') &&
      t.map &&
      t.map[1] === t.map[0] + 1
    ) {
      listParagraphs ??= []
      listParagraphs.push(starts[t.map[0]] - base)
    }
    if (
      previous?.type === 'list_item_open' &&
      (t.type === 'list_item_close' || (t.map && t.map[0] > previous.map![0]))
    ) {
      const item = items[stack.at(-1)!.last!]
      const lf = src.indexOf('\n', base + item.at)
      const end = (lf < 0 ? src.length : lf) - base
      item.spans.push(item.at, end)
      previous.meta = { ...previous.meta, emptyAt: end }
      previous.attrSet('data-empty-at', String(end))
    }
    if (t.type === 'ordered_list_open' || t.type === 'bullet_list_open') {
      stack.push({ level: t.level, ordinal: t.tag === 'ol' ? Number(t.attrGet('start') ?? 1) : undefined })
    } else if (t.type === 'ordered_list_close' || t.type === 'bullet_list_close') stack.pop()
    else if (t.type === 'list_item_open' && t.map) {
      const level = stack.at(-1)!
      if (level.last !== undefined) items[level.last].next = items.length
      level.last = items.length
      level.end = t.map[1]
      items.push({
        at: starts[t.map[0]] - base,
        end: (starts[t.map[1]] ?? src.length) - base,
        parent: stack.at(-2)?.last,
        ordinal: level.ordinal === undefined ? undefined : level.ordinal++,
        spans: [],
      })
    } else if (stack.length) {
      // Only the item's own text can continue it. A fence, table or quoted
      // sub-block can contain identical-looking markers with different meaning.
      const item = items[stack.at(-1)!.last!]
      // A bare sibling marker is a lazy continuation until the space.
      // Keep its column identical to the blank row it replaces. Otherwise
      // Tab updates the source but cannot move the visible character.
      if (
        t.type === 'inline' &&
        t.map &&
        t.map[1] > t.map[0] + 1 &&
        /\n[ \t]*(?:[-*+]|\d{1,9}[.)]?)$/m.test(t.content)
      ) {
        const stops = itemStops(src, { from: base, items }, item)
        let row = t.map[0]
        for (const child of t.children ?? []) {
          if (child.type === 'softbreak' || child.type === 'hardbreak') row++
          else if (
            row > t.map[0] &&
            child.type === 'text' &&
            /^(?:[-*+]|\d{1,9}[.)]?)$/.test(child.content)
          ) {
            const raw = src.slice(starts[row], (starts[row + 1] ?? src.length + 1) - 1)
            const depth = stops.indexOf(raw.slice(0, -child.content.length))
            if (depth > 0 && raw.endsWith(child.content)) child.meta = { ...child.meta, listExit: depth }
          }
        }
      }
      if (
        (t.type === 'paragraph_open' || t.type === 'heading_open') &&
        t.map &&
        t.level === stack.at(-1)!.level + 2
      ) {
        item.spans.push(starts[t.map[0]] - base, (starts[t.map[1]] ?? src.length + 1) - base - 1)
      }
      if (t.type === 'list_item_close' && previous?.type === 'paragraph_close' && item.spans.length) {
        // A just-entered Shift+Enter line has no visible token yet. Keep it
        // inside the same li so the caret doesn't jump on the first keystroke.
        let pos = base + item.spans.at(-1)! + 1
        if (pos < src.length && (src[pos] === ' ' || src[pos] === '\t' || src[pos] === '>')) {
          const stops = itemStops(src, { from: base, items }, item)
          let html = ''
          // Markdown-it strips a quote prefix and skips blank rows. Give
          // the marker column and its continuation separate source stops.
          while (pos < src.length) {
            const exit = stops.findIndex(
              (prefix) =>
                prefix &&
                src.startsWith(prefix, pos) &&
                (pos + prefix.length === src.length || src[pos + prefix.length] === '\n'),
            )
            if (exit < 0) break
            const end = pos + stops[exit].length
            html += line(end - base, '', live, false, exit)
            pos = end + Number(end < src.length)
            consumed = pos
          }
          if (html) {
            const spacer = new Token('junBlank', '', 0)
            spacer.meta = { html }
            result.push(spacer)
          }
        }
      }
    }
    if (
      t.map &&
      stack.length &&
      t.block &&
      t.type !== 'inline' &&
      t.nesting >= 0 &&
      previous?.block &&
      previous.nesting <= 0
    ) {
      const end = t.map[0]
      const begin = startOfBlanks(src, starts, end, 0)
      const first =
        previous.type === 'list_item_close' ||
        (previous.type === 'paragraph_close' && t.type === 'paragraph_open')
          ? begin
          : begin + 1
      if (end > first) {
        const spacer = new Token('junBlank', '', 0)
        let html = ''
        for (let i = first; i < end; i++)
          if (starts[i] >= consumed)
            html += line(
              starts[i] - base,
              src.slice(starts[i], starts[i + 1] - 1),
              live,
              false,
              previous.type === 'list_item_close' ? 1 : 0,
            )
        spacer.meta = { html }
        if (previous.type === 'list_item_close') result.splice(result.length - 1, 0, spacer)
        else result.push(spacer)
      }
    }
    // A quoted blank has its own source position *after* the last '>'.
    // Only fill gaps in the parser maps. In particular, never interpret a
    // line of literal code as a blank, or repeat a list continuation stop.
    if (quotes.length) {
      const until =
        t.type === 'blockquote_close'
          ? quotes.pop()!
          : t.type === 'list_item_close'
            ? stack.at(-1)!.end!
            : (t.map?.[0] ?? row)
      let html = ''
      for (; row < until; row++) {
        const start = starts[row]
        if (start < consumed) continue
        const end = (starts[row + 1] ?? src.length + 1) - 1
        const raw = src.slice(start, end)
        if (!/^[ \t]*(?:>[ \t]*)+$/.test(raw)) continue
        if (separators.has(row) && raw.endsWith('>')) continue
        const item = stack.at(-1)?.last
        const exit =
          item === undefined
            ? 0
            : itemStops(src, { from: base, items }, items[item]).findIndex((stop) => stop === raw)
        html += line(end - base, '', live, false, exit < 0 ? stack.length : exit)
      }
      if (html) {
        const spacer = new Token('junBlank', '', 0)
        spacer.meta = { html }
        result.push(spacer)
      }
    }
    if (t.type === 'blockquote_open') {
      quotes.push(t.map![1])
      row = t.map![0]
    } else if (t.map && !t.type.endsWith('list_open')) {
      row = Math.max(row, t.type === 'list_item_open' ? t.map[0] + 1 : t.map[1])
    }
    result.push(t)
  }
  return { tokens: result, items, consumed, listParagraphs }
}
// Wiki image syntax stores a path before the first pipe. Only an explicit
// caption is display text. Keep the full alt in the editor for note matching.
export function wikiCaption(label: string) {
  const separator = label.indexOf('|')
  return separator < 0 ? '' : label.slice(separator + 1).trim()
}

// Use the parsed inline labels in both renderers. Reading Markdown source
// directly would mix link targets into the outline and exported HTML ids.
function inlineText(token: Token, heading = false) {
  let text = ''
  for (const c of token.children ?? []) {
    if (c.type === 'text' || c.type === 'direct' || c.type === 'code_inline')
      text += c.meta?.task === undefined ? c.content : c.content.slice(3)
    else if (heading && c.type === 'mathInline') text += c.meta.token
    else if (heading && (c.type === 'photo' || c.type === 'image')) {
      const alt = c.content.replace(imageWidth, '')
      text += (c.meta?.wiki ? wikiCaption(alt) : alt) || '图片'
    } else if (!c.nesting) text += ' '
  }
  return text
}
const wordRe = /\p{Script=Han}|(?:(?!\p{Script=Han})[\p{L}\p{N}]\p{M}*)+/gu
// Formatting boundaries do not split words. Media and formulas do.
function countTextWords(text: string) {
  let total = 0
  let inWord = false
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i)
    if (c >= 0x4e00 && c <= 0x9fff) {
      total++
      inWord = false
    } else if (
      (c >= 0x30 && c <= 0x39) ||
      (c >= 0x41 && c <= 0x5a) ||
      (c >= 0x61 && c <= 0x7a)
    ) {
      if (!inWord) {
        total++
        inWord = true
      }
    } else if (
      c < 0x80 ||
      (c >= 0x3000 && c <= 0x3002) ||
      (c >= 0x3008 && c <= 0x301f) ||
      (c >= 0xff01 && c <= 0xff0f) ||
      (c >= 0xff1a && c <= 0xff20) ||
      (c >= 0xff3b && c <= 0xff40) ||
      (c >= 0xff5b && c <= 0xff65) ||
      (c >= 0x2000 && c <= 0x206f)
    ) {
      inWord = false
    } else {
      let fallback = 0
      wordRe.lastIndex = 0
      while (wordRe.test(text)) fallback++
      return fallback
    }
  }
  return total
}
function wordCount(group: Token[]) {
  let total = 0
  for (const t of group) {
    let text = ''
    if (t.type === 'inline') text = inlineText(t)
    else if (t.type === 'code_block' || (t.type === 'fence' && !/^mermaid(?:\s|$)/i.test(t.info.trim()))) {
      text = t.content
    }
    if (text) total += countTextWords(text)
  }
  return total
}
export type Block = {
  from: number
  to: number
  html: string
  plain?: 'live' | 'read'
  hasOffsets?: boolean
  hasDiagram?: boolean
  listGap?: 'separator' | 'suffix' | 'rows' | 'tail'
  // Relative offset of a required, non-editable LF. An inserted display
  // block can occupy this row.
  separator?: number
  listParagraphs?: number[]
  afterImage?: number[]
  level: number
  title: string
  legacyTitle?: string
  footnoteIds?: Set<string>
  type: string
  words: number
  origin?: number[]
  items?: ListItem[]
  code?: Record<number, string>
  objectLength?: number
}
// Markdown-it strips quote/list prefixes from content. Only a closed
// fence has two physical lines outside its body in the source map.
function closedFence(token: Token) {
  if (token.type !== 'fence' || !token.map) return false
  let lines = token.content && !token.content.endsWith('\n') ? 1 : 0
  for (let j = token.content.indexOf('\n'); j !== -1; j = token.content.indexOf('\n', j + 1)) lines++
  return token.map[1] - token.map[0] === lines + 2
}

// Look through Markdown tokens, so examples nested in longer code fences
// keep their original outer language.
export function pastedDiagrams(text: string) {
  if (!/^ {0,3}(?:`{3,}|~{3,})[ \t]*mermaid\b/im.test(text)) return []
  return md
    .parse(text, {})
    .filter((t) => closedFence(t) && /^mermaid(?:\s|$)/i.test(t.info.trim()))
    .map((t) => t.content)
}

export function labelPastedFences(source: string) {
  if (!source.includes('```') && !source.includes('~~~')) return source
  // Parse real fences so an inner example cannot relabel a literal line
  // inside an explicitly tagged outer block. Keep all other bytes intact.
  const rows = source.split('\n')
  for (const token of md.parse(source, {})) {
    if (token.info.trim() || !closedFence(token)) continue
    const lang = detectLanguage(token.content)
    if (lang === 'text') continue
    const row = token.map![0]
    const i = rows[row].lastIndexOf(token.markup)
    if (i < 0) continue
    const end = i + token.markup.length
    rows[row] = rows[row].slice(0, end) + lang + rows[row].slice(end)
  }
  return rows.join('\n')
}
// Appending on the same line as a closing delimiter changes the block itself.
// Use a virtual insertion line after it, without changing the source on entry.
function endsWithDelimiter(token: Token) {
  if (token.type === 'heading_open') return token.markup === '=' || token.markup === '-'
  if (token.type === 'math') return true
  if (token.type === 'hr') return true
  if (token.type !== 'fence' || !token.map || token.map[1] - token.map[0] < 2) return false
  return token.meta?.closed === true
}
// A display equation interrupts the list, but the following independent
// paragraph still owns the separator before the list resumes.
function previousTextBlock(blocks: Block[], index: number) {
  while (index >= 0 && blocks[index].type === 'math') index--
  return blocks[index]?.type
}
type References = Record<string, { title: string; href: string }>
// Reuse the definitions that markdown-it actually accepted, including
// nested and duplicate definitions. A fragment cannot modify the original.
const contexts = new WeakMap<Block[], { references?: References; detached: boolean }>()
export function parse(
  src: string,
  id: string,
  live = false,
  terminal = true,
  neighbors?: { before?: string; after?: string; ordinal?: number; references?: References },
): Block[] {
  const env: { id: string; live: boolean; references?: References } = { id, live }
  if (neighbors?.references) env.references = Object.create(neighbors.references)
  const tokens = md.parse(src, env)
  const starts = [0]
  for (let i = 0; i < src.length; i++) if (src[i] === '\n') starts.push(i + 1)
  bindSource(tokens, src, starts)
  const runs: Block[] = []
  let footnoteIds: Set<string> | undefined
  let detached = false
  let trailingDelimiter = false
  let openFence = false
  for (let i = 0; i < tokens.length;) {
    const t = tokens[i],
      a = i++
    while (i < tokens.length && !(tokens[i].level === 0 && tokens[i].map && tokens[i].nesting !== -1)) i++
    const from = starts[t.map?.[0] ?? 0]
    let to = t.map ? (starts[t.map[1]] ?? src.length) : src.length
    // Markdown-it drops trailing whitespace-only lines from indented code.
    // While typing, an auto-indented row is still a code editing position.
    if (live && t.type === 'code_block' && t.map) {
      for (let row = t.map[1]; to < src.length; row++) {
        const end = starts[row + 1] ?? src.length
        if (!/^(?: {4}| {0,3}\t)[ \t]*\n?$/.test(src.slice(to, end))) break
        to = end
      }
    }
    let group = tokens.slice(a, i)
    let items: ListItem[] | undefined
    let listParagraphs: number[] | undefined
    if (t.type.endsWith('list_open') && t.map) {
      const end = startOfBlanks(src, starts, t.map[1], t.map[0])
      to = starts[end] ?? src.length
    }
    if (t.type.endsWith('list_open') || t.type === 'blockquote_open') {
      const layout = containerLayout(group, src, starts, from, live)
      group = layout.tokens
      if (layout.items.length) items = layout.items
      listParagraphs = layout.listParagraphs
      to = Math.max(to, layout.consumed)
    }
    let code: Block['code']
    let afterImage: number[] | undefined
    for (const token of group) {
      // A footnote rendered at the end can contain table or code offsets
      // from before this block. They cannot all shift by the same delta.
      if (token.map && starts[token.map[0]] < from) detached = true
      // Each generated backlink identifies a reference, even when several
      // point to the same note. Reserve both ends before assigning heading ids.
      if (token.type === 'footnote_anchor') {
        footnoteIds ??= new Set()
        const { id, subId } = token.meta
        footnoteIds.add('fn' + (id + 1))
        footnoteIds.add('fnref' + (id + 1) + (subId ? ':' + subId : ''))
      }
      if (token.type === 'math' && token.map) {
        const start = starts[token.map[0]],
          end = starts[token.map[1]] ?? src.length
        token.meta.relative = start - from
        token.meta.length = end - start - Number(src[end - 1] === '\n')
      }
      if (token.type === 'inline')
        for (const child of token.children ?? []) {
          if (live && (child.type === 'photo' || child.type === 'image') && child.meta.end !== undefined) {
            let end = child.meta.end
            while (src[end] === ' ' || src[end] === '\t') end++
            if (src[end] === '\n') {
              afterImage ??= []
              afterImage.push(end + 1 - from)
            }
          }
          if (child.type === 'mathInline' && child.meta.start !== undefined) {
            child.meta.relative = child.meta.start - from
            child.meta.length = child.meta.end - child.meta.start
          }
        }
      if ((token.type !== 'fence' && token.type !== 'code_block') || !token.map) continue
      const relative = starts[token.map[0]] - from
      const closed = closedFence(token)
      const openEnd = token.type === 'fence' && !closed && !token.level && terminal && to === src.length
      if (openEnd) openFence = true
      token.meta = { ...token.meta, relative, closed, openEnd }
      code ??= {}
      code[relative] = codeBody(token)
    }
    // A bare separator is required to leave a lazy list continuation, and
    // again to resume a numbered list. It is syntax, not an extra caret row.
    // Keep additional authored lines and lines containing whitespace intact.
    const after = tokens[i]?.type ?? neighbors?.after
    let listGap: Block['listGap']
    const list = t.type.endsWith('list_open')
    if (
      src[to] === '\n' &&
      after &&
      requiresSeparator(t.type, after, Number(tokens[i]?.attrGet('start') ?? neighbors?.ordinal ?? 1))
    ) {
      listGap = 'separator'
    } else if (list) {
      listGap = after && !after.endsWith('list_open') ? 'tail' : 'rows'
    } else if (t.type === 'paragraph_open' && src[to] === '\n') {
      // A blank after an ordinary paragraph is an editable line. Keep
      // its full line box when the preceding empty row becomes a paragraph.
      const before = previousTextBlock(runs, runs.length - 1) ?? neighbors?.before
      // A standalone object occupies a row of its own, not a paragraph
      // typed to exit a list. It must not take the following blank with it.
      const parts = group.find((token) => token.type === 'inline')?.children
      const media = parts?.length === 1 && ['photo', 'image', 'mathInline'].includes(parts[0].type)
      listGap =
        before?.endsWith('list_open') && after && after !== 'paragraph_open' && !media ? 'suffix' : 'rows'
    }
    if (listGap || (t.type === 'paragraph_open' && after === 'math')) {
      // The space before a heading, code block or table belongs after
      // the editable rows, including when a paragraph replaces a list item.
      const tail = after && after !== 'paragraph_open' && after !== 'math' && !after.endsWith('list_open')
      t.attrSet('class', tail ? 'listTail' : 'listBoundary')
    }
    const origin = live ? undefined : bindReading(group, src, starts, from, md.utils.unescapeAll)
    const words = wordCount(group)
    // A literal paragraph and its single empty row have the same text and
    // box boundaries in both modes. The live view adds only caret anchors.
    const inline =
      t.type === 'paragraph_open' && listGap === 'rows' && group.length === 3 && group[1].children
    const literal =
      inline && inline.length === 1 && inline[0].type === 'text' && !inline[0].meta && inline[0].content
    const next = tokens[i]?.map
    const plain =
      !!literal &&
      literal.length < longRun &&
      !/  |\t/.test(literal) &&
      src[to] === '\n' &&
      literal === src.slice(from, to - 1) &&
      (next ? starts[next[0]] === to + 1 : !terminal && to + 1 === src.length)
    let html =
      live && !plain
        ? flow(md, group, src, starts, from, to, env, highlight)
        : md.renderer.render(group, md.options, env)
    const objectLength =
      t.type === 'math' || t.type === 'code_block' || (t.type === 'fence' && t.meta?.closed)
        ? to - from - Number(src[to - 1] === '\n')
        : undefined
    if (live && objectLength) html = stop(0, 'before') + html + stop(objectLength, 'after')
    if (live && terminal && to === src.length && !src.endsWith('\n')) trailingDelimiter = endsWithDelimiter(t)
    const heading = t.type === 'heading_open' ? tokens[a + 1] : undefined
    const title = heading ? inlineText(heading, true).trim() : ''
    const legacy = heading?.content.replace(/[*_~\x60]/g, '')
    runs.push({
      from,
      to,
      html,
      hasOffsets: html.includes(' data-start="'),
      plain: plain ? (live ? 'live' : 'read') : undefined,
      hasDiagram: html.includes('<div class="diagram">'),
      listGap,
      listParagraphs,
      afterImage,
      code,
      objectLength,
      items,
      origin,
      words,
      level: heading ? +t.tag[1] : 0,
      title,
      legacyTitle: legacy !== title ? legacy : undefined,
      type: t.type,
    })
  }
  // The parser skips blank lines and reference definitions. Give both views
  // the same physical lines. Only editing shows hidden definitions and stops.
  if (!runs.length || runs[0].from > 0)
    runs.unshift({
      from: 0,
      to: runs[0]?.from ?? src.length,
      html: '',
      level: 0,
      title: '',
      type: 'empty',
      words: 0,
    })
  for (const [i, block] of runs.entries()) {
    const start = block.type === 'empty' ? block.from : block.to
    const stop = runs[i + 1]?.from ?? src.length
    // An Enter at the end of a block inserts a new row *before* the
    // required separator. Keep that first row addressable when more
    // blanks follow, including a separator after exiting a list.
    let separator = -1
    if (block.listGap === 'separator' || block.listGap === 'suffix') {
      separator = src.slice(stop - 2, stop) === '\n\n' ? stop - 1 : start
      if (block.listGap === 'separator') block.separator = separator - block.from
    }
    for (let pos = start; pos < stop;) {
      const lf = src.indexOf('\n', pos)
      const end = lf < 0 ? stop : Math.min(lf, stop)
      // Normal paragraph margins already account for the first separator.
      // A single optional list-exit gap may also be the row just inserted
      // before an adjacent list. Keep its exact offset reachable on Enter.
      if (live && pos === separator && pos === start && block.listGap === 'suffix')
        block.html += line(pos - block.from, '', true).replace('mdLine', 'mdLine listSuffix')
      else if (pos !== separator)
        block.html += line(
          pos - block.from,
          src.slice(pos, end),
          live && !block.plain,
          !block.listGap && pos === start && block.type !== 'empty' && block.type !== 'math',
        )
      pos = end + 1
    }
    if (terminal && !openFence && i === runs.length - 1) {
      const blank = line(src.length - block.from, '', live)
      if (live && block.to === src.length && (block.type === 'table_open' || trailingDelimiter))
        block.html += blank.replace('mdLine', 'mdLine afterBlock')
      else if (src.endsWith('\n') || (!src && live)) block.html += blank
    }
  }
  if (footnoteIds) runs.at(-1)!.footnoteIds = footnoteIds
  if (!neighbors && (env.references || detached)) contexts.set(runs, { references: env.references, detached })
  return runs
}
// Keep only recent read-only render results. Absolute asset URLs depend on
// the document folder. The editor owns its incremental parse separately.
type CachedParse = { text: string; base: string; held?: object; blocks: Block[]; cost: number }
const previews = new Map<string, CachedParse>()
const livePreviews = new Map<string, CachedParse>()
const budget = 36_000_000
const maxCachedDocs = 6
function estimateBlocksCost(blocks: Block[], textLen: number) {
  return blocks.reduce(
    (n, b) =>
      n +
      b.html.length +
      b.title.length +
      (b.legacyTitle?.length ?? 0) +
      (b.footnoteIds?.size ?? 0) * 48 +
      (b.code ? b.to - b.from : 0) +
      (b.origin?.length ?? 0) * 8 +
      (b.items?.length ?? 0) * 96 +
      128,
    textLen,
  )
}
function getCacheEntry(id: string, live: boolean) {
  if (!id) return
  const pool = live ? livePreviews : previews
  const hit = pool.get(id)
  if (!hit) return
  if (hit.base !== folder(id) || hit.held !== docs[id]?.heldImages) {
    pool.delete(id)
    return
  }
  pool.delete(id)
  pool.set(id, hit)
  return hit
}
function storeCache(id: string, text: string, live: boolean, blocks: Block[]) {
  if (!id) return
  const pool = live ? livePreviews : previews
  const base = folder(id)
  const held = docs[id]?.heldImages
  const cost = estimateBlocksCost(blocks, text.length)
  if (cost > budget) return
  pool.delete(id)
  let total = cost
  for (const item of pool.values()) total += item.cost
  for (const [k, item] of pool) {
    if (pool.size < maxCachedDocs && total <= budget) break
    total -= item.cost
    pool.delete(k)
  }
  pool.set(id, { text, base, held, blocks, cost })
}
export function preview(text: string, id: string) {
  const hit = getCacheEntry(id, false)
  if (hit && hit.text === text) return hit.blocks
  const blocks = parse(text, id)
  storeCache(id, text, false, blocks)
  return blocks
}

let engine: typeof import('mermaid').default
let serial = Promise.resolve()
function showDiagramProblem(el: HTMLElement, line: number | undefined, reason: string, empty = false) {
  el.dataset.problem = empty ? 'empty' : 'error'
  if (line) {
    el.dataset.errorLine = String(line)
    const pre = el.querySelector('pre')!
    const lines = pre.textContent!.split('\n')
    const bad = document.createElement('span')
    bad.className = 'diagramFault'
    bad.textContent = lines[line - 1]
    pre.replaceChildren(
      line > 1 ? lines.slice(0, line - 1).join('\n') + '\n' : '',
      bad,
      line < lines.length ? '\n' + lines.slice(line).join('\n') : '',
    )
  }
  const detail = document.createElement('small')
  detail.dataset.ui = ''
  detail.className = 'diagramError'
  detail.setAttribute('role', 'status')
  detail.textContent = (line ? '图表第 ' + line + ' 行 · ' : '') + reason
  if (empty) el.replaceChildren(detail)
  else el.prepend(detail)
}
export function diagrams(root: HTMLElement, dark: boolean) {
  root.querySelectorAll<HTMLElement>('.diagram:not([data-busy])').forEach((el) => {
    el.dataset.busy = '1'
    const raw = el.textContent || ''
    el.dataset.source = raw
    if (!raw.trim())
      return showDiagramProblem(el, undefined, '请在源码中输入 Mermaid 语句，例如 flowchart LR。', true)
    serial = serial.then(async () => {
      if (!el.isConnected) return
      // Let the compositor and pending user input run between diagrams.
      if (engine && root.classList.contains('paper')) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0))
        if (!el.isConnected) return
      }
      try {
        engine ||= (await import('mermaid')).default
        engine.initialize({
          startOnLoad: false,
          securityLevel: 'strict',
          theme: dark ? 'dark' : 'neutral',
          suppressErrorRendering: true,
          fontFamily: 'Microsoft YaHei UI',
          flowchart: { htmlLabels: false },
          // Ask Mermaid to omit JavaScript click handlers. Static
          // diagrams keep the actor boxes without the floating menu.
          sequence: { forceMenus: true },
        })
        const { svg } = await engine.render('m' + crypto.randomUUID().replaceAll('-', ''), raw)
        if (el.isConnected) {
          const template = document.createElement('template')
          template.innerHTML = svg
          template.content.querySelectorAll('.actorPopupMenu').forEach((popup) => popup.remove())
          // Mermaid's interactive menus may emit inline handlers, which
          // are not supported in a static diagram or by our CSP.
          for (const node of template.content.querySelectorAll('*'))
            for (const attr of node.getAttributeNames()) if (/^on/i.test(attr)) node.removeAttribute(attr)
          el.replaceChildren(template.content)
          // Mermaid centres the tab and the caption independently. Increasing
          // labelBoxWidth moves both by the same distance. Use the diagram's
          // left gutter when the measured text would touch the tab.
          for (const title of el.querySelectorAll<SVGTextElement>('.labelText + .loopText')) {
            const label = title.previousElementSibling!
            const tab = label.previousElementSibling
            if (!(tab instanceof SVGPolygonElement) || !tab.matches('.labelBox')) continue
            const box = tab.getBBox()
            const shift = Math.ceil(box.x + box.width + 8 - title.getBBox().x)
            if (shift <= 0) continue
            const view = title.ownerSVGElement!.viewBox.baseVal
            const extend = box.x - shift - 5 - view.x
            if (extend < 0) {
              view.x += extend
              view.width -= extend
            }
            for (const item of [tab, label]) item.setAttribute('transform', 'translate(-' + shift + ',0)')
          }
          // Custom sequence backgrounds can be nearly the same colour
          // as the theme's message labels. Keep the labels and arrows
          // consistent and only shift the problematic background.
          for (const [label, selector] of [
            [el.querySelector('.messageText'), 'rect.rect'],
            [el.querySelector('.noteText'), 'rect.note'],
          ] as const) {
            if (!label) continue
            const contrast = contrastColor(getComputedStyle(label).fill)
            for (const rect of el.querySelectorAll<SVGRectElement>(selector)) {
              const fill = getComputedStyle(rect).fill
              if (fill.startsWith('rgb(')) rect.style.fill = contrast(fill)
            }
          }
        }
      } catch (error) {
        if (!el.isConnected) return
        const { line, reason } = engine
          ? diagramError(raw, error)
          : { line: undefined, reason: '未能加载本地图表组件，请检查安装文件。' }
        showDiagramProblem(el, line, reason)
      }
    })
  })
  return serial
}

function resolveEditRange(id: string, prev: string, src: string): [number, number, number] {
  const trail = docs[id]?.editTrail
  if (trail?.length) {
    let idx = -1
    for (let i = trail.length - 1; i >= 0; i--) {
      if (trail[i].next === src) {
        idx = i
        break
      }
    }
    if (idx >= 0) {
      if (trail[idx].prev === prev) {
        const s = trail[idx]
        return [s.from, s.to, s.end]
      }
      // Compose up to 8 consecutive single-span edits from prev to src.
      let from = trail[idx].from
      let to = trail[idx].to
      let end = trail[idx].end
      for (let i = idx - 1; i >= 0; i--) {
        const step = trail[i]
        if (step.next !== trail[i + 1].prev) break
        const delta = step.end - step.to
        const prevFrom = from >= step.end ? from - delta : from >= step.from ? step.from : from
        const prevTo = to >= step.end ? to - delta : to >= step.from ? step.to : to
        from = Math.min(step.from, prevFrom)
        to = Math.max(step.to, prevTo)
        const totalDelta = src.length - step.prev.length
        end = to + totalDelta
        if (step.prev === prev) return [from, to, end]
      }
    }
  }
  const delta = src.length - prev.length
  let start = 0
  let oldEnd = prev.length
  while (start < prev.length && start < src.length && prev.charCodeAt(start) === src.charCodeAt(start))
    start++
  while (
    oldEnd > start &&
    oldEnd + delta > start &&
    prev.charCodeAt(oldEnd - 1) === src.charCodeAt(oldEnd + delta - 1)
  )
    oldEnd--
  return [start, oldEnd, oldEnd + delta]
}

function findBlockIndex(blocks: Block[], pos: number) {
  let lo = 0,
    hi = blocks.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (blocks[mid].from <= pos) lo = mid + 1
    else hi = mid
  }
  return Math.max(0, lo - 1)
}

const shiftBlock = (b: Block, amount: number): Block => ({
  ...b,
  from: b.from + amount,
  to: b.to + amount,
  // Offset attributes occur only in tags. Code and prose can contain
  // identical strings and must survive an edit in an earlier block.
  html:
    b.hasOffsets && amount
      ? b.html.replace(
          /( data-(?:start|end|limit)=")(\d+)"(?=[^<>]*>)/g,
          (_, name, n) => name + (Number(n) + amount) + '"',
        )
      : b.html,
})

const incrementalTypes = new Set([
  'paragraph_open',
  'heading_open',
  'fence',
  'bullet_list_open',
  'ordered_list_open',
  'blockquote_open',
  'table_open',
  'math',
  'hr',
  'empty',
])

const definitionOrNote = /\]:|\[\^|\^\[/
const fenceOrMath = /\x60{3}|~{3}|\$\$/

function hasOpenFence(blocks: Block[]) {
  const last = blocks.at(-1)
  return !!last && last.type === 'fence' && !last.objectLength
}

// Reparse an isolated window of blocks and shift absolute positions. Fall back
// to the full parser whenever boundaries, references or Markdown context can change.
export function liveParser(id: string, live = true) {
  const seeded = getCacheEntry(id, live)
  let previous = seeded?.text ?? '',
    cache: Block[] = seeded?.blocks ?? []
  function incremental(src: string) {
    if (!cache.length) return
    const context = contexts.get(cache)
    if (context?.detached) return
    const delta = src.length - previous.length
    const [editFrom, editTo] = resolveEditRange(id, previous, src)
    // Fast single-block interior fence/prose path before considering multi-block windows.
    let lo = findBlockIndex(cache, editFrom)
    let hi = findBlockIndex(cache, Math.max(editFrom, editTo))
    const canExpand = (i: number) =>
      i >= 0 &&
      i < cache.length &&
      !cache[i].footnoteIds &&
      incrementalTypes.has(cache[i].type)

    if (editTo > editFrom && editFrom === cache[lo].from && lo > 0) lo--
    if (hi + 1 < cache.length && editTo >= cache[hi + 1].from) hi++

    for (let attempt = 0; attempt < 4; attempt++) {
      if (hi - lo > 5) return
      for (let i = lo; i <= hi; i++) if (!canExpand(i)) return
      const start = cache[lo].from
      const end = cache[hi + 1]?.from ?? previous.length
      if (end + delta <= start || end + delta - start > 65536) return
      if (lo > 0 && src.slice(start - 2, start) !== '\n\n') {
        if (canExpand(lo - 1)) {
          lo--
          continue
        }
        return
      }
      if (hi + 1 < cache.length && src.slice(end + delta - 2, end + delta) !== '\n\n') {
        if (canExpand(hi + 1)) {
          hi++
          continue
        }
        return
      }
      const next = src.slice(start, end + delta),
        old = previous.slice(start, end)
      // Adding indentation can turn a standalone paragraph or heading into
      // another paragraph of the preceding item, across a blank separator.
      if (lo > 0 && cache[lo - 1].type.endsWith('list_open') && /^[ \t]/.test(next)) return
      if (hi + 1 < cache.length && /[ \t]/.test(src[end + delta])) return

      const singleFence =
        lo === hi &&
        cache[lo].type === 'fence' &&
        (() => {
          const body = formatRange(old, 0, cache[lo].to - start)
          return (
            !!body &&
            editFrom >= start + body.from &&
            editTo <= start + body.to - 1 &&
            next.endsWith(old.slice(body.to - 1)) &&
            body.to + delta >= body.from
          )
        })()

      // Changes to definitions and footnote numbering can affect any block.
      if (!singleFence && (definitionOrNote.test(old) || definitionOrNote.test(next))) return

      if (lo === hi && (cache[lo].type === 'bullet_list_open' || cache[lo].type === 'ordered_list_open')) {
        if (hi + 1 < cache.length && cache[hi + 1].type === cache[lo].type) return
        const prefix = old.match(/^[ \t]*(?:[-+*]|\d{1,9}[.)])[ \t]+/)?.[0]
        if (!prefix || !next.startsWith(prefix)) return
        if (fenceOrMath.test(old + next)) return
      }

      const result = parse(next, id, live, hi + 1 === cache.length, {
        references: context?.references,
        before: lo > 0 ? previousTextBlock(cache, lo - 1) : undefined,
        after: cache[hi + 1]?.type,
        ordinal: cache[hi + 1]?.items?.[0]?.ordinal,
      })
      if (!result.length) return
      // Re-check trailing separator / empty blocks at the very start of the document.
      if (lo === 0 && hi === 0 && result[0].type === 'empty' && cache[0].type !== 'empty' && cache.length > 1)
        return
      if (singleFence) {
        if (result.length !== 1 || result[0].type !== 'fence' || result[0].to !== cache[lo].to - start + delta)
          return
      } else {
        if (fenceOrMath.test(old + next) && hasOpenFence(result)) return
        // Ensure a list doesn't merge across an untouched neighbour.
        if (
          lo > 0 &&
          result[0].type.endsWith('list_open') &&
          cache[lo - 1].type === result[0].type
        ) {
          if (canExpand(lo - 1)) {
            lo--
            continue
          }
          return
        }
        if (
          hi + 1 < cache.length &&
          result.at(-1)!.type.endsWith('list_open') &&
          cache[hi + 1].type === result.at(-1)!.type
        ) {
          if (canExpand(hi + 1)) {
            hi++
            continue
          }
          return
        }
        // If the first or last block's type changed, its neighbour's listGap
        // (separator/suffix/listTail) may need recalculation.
        if (lo > 0 && result[0].type !== cache[lo].type) {
          const prevType = cache[lo - 1].type
          if (
            (prevType.endsWith('list_open') || prevType === 'paragraph_open' || prevType === 'math') &&
            canExpand(lo - 1)
          ) {
            lo--
            continue
          }
        }
        if (hi + 1 < cache.length && result.at(-1)!.type !== cache[hi].type) {
          const nextType = cache[hi + 1].type
          if ((nextType === 'paragraph_open' || nextType.endsWith('list_open')) && canExpand(hi + 1)) {
            hi++
            continue
          }
        }
        if (result.some((b) => b.footnoteIds)) return
      }

      const out = cache.slice(0, lo)
      if (context) contexts.set(out, context)
      for (const b of result) out.push(shiftBlock(b, start))
      if (delta) {
        for (let i = hi + 1; i < cache.length; i++) out.push(shiftBlock(cache[i], delta))
      } else {
        for (let i = hi + 1; i < cache.length; i++) out.push(cache[i])
      }
      return out
    }
  }
  return (src: string) => {
    if (cache.length && previous === src) return cache
    const updated = incremental(src)
    if (updated) {
      cache = updated
      previous = src
      storeCache(id, src, live, cache)
      return cache
    }
    const fresh = live ? parse(src, id, true) : parse(src, id)
    cache = fresh
    previous = src
    storeCache(id, src, live, cache)
    return cache
  }
}
