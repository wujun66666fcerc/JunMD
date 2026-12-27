import type Token from 'markdown-it/lib/token.mjs'

import { fields } from './table'

// An inline token omits the quote/list prefix. Markdown-it also skips
// spaces and tabs following a line break. Match from the right so "1. 1"
// resolves to the item's text, not the numeral in its marker.
export function inlineColumn(raw: string, part: string, continued: boolean) {
  const text = continued ? part.replace(/^[ \t]+/, '') : part
  return text ? raw.lastIndexOf(text) : 0
}

// Most tokens are literal slices of the line. Decoded entities and escapes
// create discontinuities. Keep those in the same UTF-16 coordinate system
// as DOM Range, both when walking reading text and emitting editable runs.
export function textExtent(
  raw: string,
  pos: number,
  text: string,
  decode: (value: string) => string,
  add?: (at: number, length: number, sourceLength?: number) => void,
) {
  if (raw.startsWith(text, pos) && !text.includes('&') && !text.includes('\\')) {
    add?.(pos, text.length)
    return text.length
  }
  const start = pos
  let i = 0
  while (i < text.length) {
    if (raw[pos] === '&' || raw[pos] === '\\') {
      const token = raw.slice(pos).match(/^(?:\\[!-~]|&(?:#x?[\da-f]+|\w+);)/i)?.[0]
      if (token) {
        // markdown-it renders invalid numeric references as U+FFFD
        // while unescapeAll leaves their source spelling untouched.
        const value = token.startsWith('&#') && text[i] === '\uFFFD' ? text[i] : decode(token)
        if (value !== token && text.startsWith(value, i)) {
          add?.(pos, value.length, token.length)
          pos += token.length
          i += value.length
          continue
        }
      }
    }
    const first = pos
    while (i < text.length && raw[pos] === text[i]) {
      i++
      pos++
      if (raw[pos] === '&' || raw[pos] === '\\') break
    }
    if (pos === first) break
    add?.(first, pos - first)
  }
  return pos - start
}

export function linkSuffix(child: Token, raw: string, pos: number) {
  const suffix: string = child.meta?.suffix ?? (child.markup === 'autolink' ? '>' : '')
  if (raw.startsWith(suffix, pos)) return suffix.length
  const escaped = suffix.replaceAll('|', '\\|')
  return raw.startsWith(escaped, pos) ? escaped.length : 0
}

// Keep top-level positions on the parsed block. Nested text owners use
// their own source-relative [start, visible length] pairs.
export function bindReading(
  tokens: Token[],
  src: string,
  starts: number[],
  base: number,
  decode: (value: string) => string,
) {
  for (let i = 1; i < tokens.length; i++) {
    const t = tokens[i]
    if (t.type !== 'inline' || !t.children) continue
    if (t.meta?.cell) {
      // Plain cells already expose their literal bounds. Formatted cells
      // and nested tables need the same source runs as paragraphs.
      const { start, end } = t.meta.cell
      if (
        tokens[0].type === 'table_open' &&
        t.children.length === 1 &&
        t.children[0].type === 'text' &&
        t.children[0].content === src.slice(start, end)
      )
        continue
      const ranges = inlineRanges(t.children, src.slice(start, end), 0, src, [start, end], base, decode)
      if (ranges?.length) tokens[i - 1].attrSet('data-origin', ranges.join(','))
      continue
    }
    if (!t.map) continue
    // Tight lists have a hidden paragraph token. Its actual text owner is li.
    const owner = tokens[i - 1].hidden ? tokens[i - 2] : tokens[i - 1]
    if (!owner || !['paragraph_open', 'list_item_open', 'heading_open'].includes(owner.type)) continue
    if (
      t.children.length === 1 &&
      t.children[0].type === 'text' &&
      t.content === t.children[0].content &&
      t.children[0].meta?.task === undefined
    ) {
      const from = starts[t.map[0]]
      const column = inlineColumn(src.slice(from, starts[t.map[0] + 1]), t.content, false)
      if (column >= 0) {
        if (owner.level === 0) return [from - base + column, t.content.length]
        owner.attrSet('data-origin', from - base + column + ',' + t.content.length)
      }
      continue
    }
    const ranges = inlineRanges(t.children, t.content, t.map[0], src, starts, base, decode)
    if (ranges?.length) {
      if (owner.level === 0) return ranges
      owner.attrSet('data-origin', ranges.join(','))
    }
  }
}

function inlineRanges(
  children: Token[],
  content: string,
  first: number,
  src: string,
  starts: number[],
  base: number,
  decode: (value: string) => string,
) {
  const lines = content.split('\n')
  const spans: number[] = []
  let row = 0,
    line = '',
    pos = 0
  function nextLine() {
    const start = starts[first + row]
    line = src.slice(start, starts[first + row + 1])
    pos = inlineColumn(line, lines[row], row > 0)
    return pos >= 0
  }
  if (!nextLine()) return
  function add(at: number, length: number, sourceLength = length) {
    if (!length) return
    const start = starts[first + row] - base + at
    spans.push(start, length)
    // The next visible run may be in another node, after a delimiter, or
    // missing altogether. Record the source end without adding a glyph.
    if (sourceLength !== length) spans.push(start + sourceLength, 0)
  }
  for (const child of children) {
    const kind = child.type
    if (kind === 'softbreak' || kind === 'hardbreak') {
      // The reading renderer writes <br> followed by a literal newline.
      spans.push(starts[first + row + 1] - 1 - base, 1)
      if (++row >= lines.length || !nextLine()) return
    } else if (kind === 'text') {
      let text = child.content
      if (child.meta?.task !== undefined) {
        pos += 3
        text = text.slice(3)
      }
      const size = textExtent(line, pos, text, decode, add)
      if (size < text.length) return
      pos += size
    } else if (kind === 'code_inline') {
      pos += child.markup.length
      const pad = line[pos] === ' ' && !line.startsWith(child.content, pos) ? 1 : 0
      if (child.markup.length + pad > 1) child.attrSet('data-delimiter', String(child.markup.length + pad))
      pos += pad
      if (line.startsWith(child.content, pos)) {
        add(pos, child.content.length)
        pos += child.content.length
      } else {
        // GFM unescapes table pipes even inside inline code.
        if (!line.startsWith(child.content.replaceAll('|', '\\|'), pos)) return
        pos += textExtent(line, pos, child.content, (s) => (s === '\\|' ? '|' : s), add)
      }
      pos += pad + child.markup.length
    } else if (kind === 'direct' || kind === 'image' || kind === 'photo' || kind === 'mathInline') {
      const raw: string = child.meta.token
      const token = line.startsWith(raw, pos) ? raw : raw.replaceAll('|', '\\|')
      if (kind === 'direct') {
        const label = child.meta.wiki ? Math.max(2, token.indexOf('|') + 1) : 1
        if (token === raw) add(pos + label, child.content.length)
        else textExtent(line, pos + label, child.content, (s) => (s === '\\|' ? '|' : s), add)
      }
      pos += token.length
    } else if (kind === 'link_open') {
      if (line[pos] === '<' || line[pos] === '[') pos++
    } else if (kind === 'link_close') {
      pos += linkSuffix(child, line, pos)
    } else if (child.nesting && ['strong', 'em', 's'].includes(child.tag)) {
      pos += child.markup.length || 2
    } else return
  }
  return spans
}

// Table source includes delimiter rows, pipes, escape sequences and empty fields.
export function bindSource(tokens: Token[], src: string, starts: number[]) {
  let row: ReturnType<typeof fields> = [],
    col = 0,
    cell: (typeof row)[number] | undefined
  for (const t of tokens) {
    if (t.type === 'tr_open' && t.map) {
      const start = starts[t.map[0]]
      // Keep spaces typed after the last word when the row has no
      // closing pipe. The caret can still be inside this padding.
      const line = src.slice(start, starts[t.map[1]] ?? src.length).replace(/\n$/, '')
      // A quote or list marker before the first pipe is not a cell.
      const prefix =
        t.level > 2 ? (line.match(/^(?:[ \t]*(?:>|(?:[-+*]|\d{1,9}[.)])(?=[ \t])))+/)?.[0].length ?? 0) : 0
      row = fields(line.slice(prefix), start + prefix)
      col = 0
    }
    if (t.type === 'td_open' || t.type === 'th_open') {
      cell = row[col++]
      if (cell) {
        t.attrSet('data-start', String(cell.start))
        t.attrSet('data-end', String(cell.end))
        t.attrSet('data-limit', String(cell.limit))
      }
    }
    if (t.type === 'td_close' || t.type === 'th_close') cell = undefined
    if (t.type !== 'inline' || !t.children) continue
    if (cell) t.meta = { cell }
    if (t.map && t.children[0]?.type === 'text' && /^\[[ xX]\](?: |$)/.test(t.content)) {
      const start = starts[t.map[0]]
      const offset = src.slice(start, starts[t.map[0] + 1]).indexOf(t.content.split('\n')[0])
      if (offset !== -1 && src[start + offset + 3] === ' ') t.children[0].meta = { task: start + offset }
    }
    if (!t.children.some((c) => c.type === 'photo' || c.type === 'image' || c.type === 'mathInline')) continue
    // Inline offsets are relative to a stripped inline source. Reconcile block prefixes per line.
    const lines = t.content.split('\n')
    for (const c of t.children) {
      if (c.type !== 'photo' && c.type !== 'image' && c.type !== 'mathInline') continue
      const { at, token } = c.meta
      const prefix = t.content.slice(0, at).split('\n')
      const lineNo = prefix.length - 1
      // A literal marker typed at the left edge needs room until Space
      // turns it into the outside marker of a list item.
      if (/^[ \t]*[-*+]$/.test(prefix[lineNo])) c.meta.marker = true
      const base = cell?.start ?? (t.map ? starts[t.map[0] + lineNo] : undefined)
      if (base === undefined) continue
      const end = cell?.end ?? starts[t.map![0] + lineNo + 1] ?? src.length
      const text = src.slice(base, end)
      const offset = text.indexOf(lines[lineNo])
      const start = base + offset + prefix.at(-1)!.length
      if (offset >= 0 && src.slice(start, start + token.length) === token) {
        c.meta.start = start
        c.meta.end = start + token.length
      } else if (cell) {
        // The GFM table parser removes the escaping slash before a pipe, including size delimiters.
        const escaped = token.replaceAll('|', '\\|')
        const rel = text.indexOf(escaped)
        if (rel >= 0 && rel === text.lastIndexOf(escaped)) {
          c.meta.start = base + rel
          c.meta.end = base + rel + escaped.length
        }
      }
    }
  }
}
export function pictureSpan(el: HTMLElement, text: string) {
  const index = Number(el.dataset.start),
    end = Number(el.dataset.end)
  if (!Number.isInteger(index) || !Number.isInteger(end)) return
  const source = text.slice(index, end)
  if (source.startsWith('![')) return { index, 0: source }
}

// Return the source range to replace, never the first occurrence of the URL.
// Other pictures may use the same reference definition.
export function pictureDestination(source: string, src: string, wiki: boolean) {
  if (wiki && source.startsWith(src, 3)) return { from: 3, to: 3 + src.length }
  let depth = 1
  for (let i = 2; i < source.length; i++) {
    if (source[i] === '\\') {
      i++
      continue
    }
    if (source[i] === '[') depth++
    if (source[i] !== ']' || --depth) continue
    const rest = source.slice(i + 1)
    if (!rest || rest.startsWith('[')) return { from: i + 1, to: source.length, reference: true }
    const prefix = rest.match(/^\(\s*<?/)
    if (!prefix) return
    const from = i + 1 + prefix[0].length
    if (source.startsWith(src, from)) return { from, to: from + src.length }
    return
  }
}
