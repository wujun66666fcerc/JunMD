import type { Span } from './textEdits'
import { clusters } from './graphemes.ts'

// Only the active row can retract its automatic Markdown separators.
// Keep their origin in edit history, never infer it from authored whitespace.
export type ListExit = { start: number; end: number; lead: number; gap: number }
export type Edit = {
  spans?: Span[]
  from: number
  to: number
  text: string
  caret?: number
  end?: number
  undoCaret?: number
  undoEnd?: number
  undoBackward?: boolean
  previewDiagram?: boolean
  separated?: boolean
  paragraphBreak?: number
  exit?: ListExit
}
// All offsets are relative to a parsed block. A list item may contain several
// paragraphs, nested lists and literal blocks. Only its own text accepts Enter.
export type ListItem = {
  at: number
  end: number
  spans: number[]
  ordinal?: number
  parent?: number
  next?: number
}
type ListBlock = { from: number; to?: number; type?: string; items?: ListItem[]; listParagraphs?: number[] }
// Without an intervening blank these blocks would parse as a single
// paragraph (possibly a lazy continuation of a list or a quotation).
export function requiresSeparator(left: string, right: string, firstOrdinal = 1) {
  if (right === 'paragraph_open') return left.endsWith('list_open') || left === 'blockquote_open'
  return left === 'paragraph_open' && right === 'ordered_list_open' && firstOrdinal !== 1
}
const marker = /^([ \t]*(?:>[ \t]*)*)([-*+]|\d{1,9}[.)])([ \t]+|$)(\[[ xX]\](?:[ \t]+|$))?/
function lineStart(text: string, at: number) {
  return at === 0 ? 0 : text.lastIndexOf('\n', at - 1) + 1
}
function lineEnd(text: string, at: number) {
  const end = text.indexOf('\n', at)
  return end < 0 ? text.length : end
}
// When a live selection starts right after a hidden/margin block prefix and
// crosses past the end of that heading (or across blocks/to the end of the
// last selected line for quotes/lists), pull `from` back to include the marker.
export function expandBlockPrefix(text: string, from: number, to: number, crossBlock: boolean): number {
  const start = lineStart(text, from)
  const end = lineEnd(text, from)
  if (from >= to || from === start || to <= end) return from
  const prefix = text.slice(start, from)
  if (/^[ \t]*(?:>[ \t]*)*#{1,6}[ \t]+$/.test(prefix)) return start
  if (
    (crossBlock || to >= lineEnd(text, to)) &&
    /^[ \t]*(?:(?:>[ \t]*)+(?:(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)?|(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]\][ \t]+)?)$/.test(
      prefix,
    )
  )
    return start
  return from
}
// A numbered list starting above one cannot interrupt a Markdown
// paragraph. An image is inline syntax, even on a row of its own.
export function imageList(
  text: string,
  at: number,
  input: string,
  block: { from: number; afterImage?: number[] },
): Edit | undefined {
  if (!block.afterImage || (at < text.length && text[at] !== '\n')) return
  const start = lineStart(text, at)
  if (!block.afterImage.includes(start - block.from)) return
  const m = (text.slice(start, at) + input).match(/^([ \t]*(?:>[ \t]*)*)(\d{1,9})([.)]?) $/)
  if (!m) return
  const [, prefix, ordinal, punctuation] = m
  const gap = requiresSeparator('paragraph_open', 'ordered_list_open', Number(ordinal))
    ? prefix.trimEnd() + '\n'
    : ''
  return { from: start, to: at, text: gap + prefix + ordinal + (punctuation || '.') + ' ', undoCaret: at }
}
function markerAt(text: string, at: number) {
  return text.slice(at, lineEnd(text, at)).match(marker)
}
function nextMarker(m: RegExpMatchArray, ordinal?: number) {
  const bullet = m[2].replace(/^\d+/, (n) => {
    const number = (ordinal ?? Number(n)) + 1
    // CommonMark accepts at most nine digits. Rendering counts following
    // siblings from the first marker even when the source repeats a number.
    return number > 999999999 ? n : String(number).padStart(n.startsWith('0') ? n.length : 0, '0')
  })
  return m[1] + bullet + (m[3] || ' ') + (m[4] ? '[ ] ' : '')
}
function owner(text: string, block: ListBlock, from: number, to: number) {
  const items = block.items
  if (!items) return
  const pos = from - block.from
  let lo = 0,
    hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].at <= pos) lo = mid + 1
    else hi = mid
  }
  // Only the closest preceding item and its ancestors can own the caret.
  for (let index: number | undefined = lo - 1; index !== undefined && index >= 0;) {
    const item: ListItem = items[index]
    for (let i = 0; i < item.spans.length; i += 2)
      if (item.spans[i] <= pos && item.spans[i + 1] >= to - block.from) return item
    // At EOF the parser excludes a trailing indented blank from the item
    // map. Its line start (not the end of the indent) is the boundary.
    const start = lineStart(text, from)
    if (from === to && start < from && start - block.from <= item.end && from === lineEnd(text, from)) {
      const m = markerAt(text, block.from + item.at)
      if (m && text.slice(start, from) === continuation(m)) return item
    }
    index = item.parent
  }
}
function continuation(m: RegExpMatchArray) {
  return m[1] + ' '.repeat(m[2].length) + (m[3] || ' ')
}
export function itemColumns(text: string, at: number, from?: number) {
  const m = markerAt(text, at)
  if (m && (from === undefined || from >= at + m[0].length)) return { marker: m[1], content: continuation(m) }
}
// The Markdown parser assigns incomplete markers to the deepest paragraph.
// An unfinished line can still sit at *any* of its ancestor columns. Derive
// the available Tab stops from the source, including quote and number widths.
export function itemStops(text: string, block: ListBlock, item: ListItem) {
  const columns = itemColumns(text, block.from + item.at)
  if (!columns) return []
  const stops = [columns.content, columns.marker]
  for (let i = item.parent; i !== undefined; i = block.items![i].parent) {
    const outer = itemColumns(text, block.from + block.items![i].at)
    if (!outer) break
    stops.push(outer.marker)
  }
  return stops
}

export function listDraft(text: string, block: ListBlock, at: number) {
  if (!block.items || (at !== text.length && text[at] !== '\n')) return
  const start = lineStart(text, at)
  if (start <= block.from) return
  const line = text.slice(start, at)
  const match = line.match(/^([ \t]*(?:>[ \t]*)*)(?:[-*+]|\d{1,9}[.)]?)?$/)
  if (!match) return
  const previous = owner(text, block, start - 1, start - 1)
  if (!previous) return
  const stops = itemStops(text, block, previous)
  const index = stops.indexOf(match[1])
  if (index < 0) return
  return { start, stops, index, prefix: match[1], empty: match[1] === line }
}

// Resolve indentation from the actual owning item. A numbered marker or a
// quote can take more than the two columns of a plain bullet.
export function listColumns(text: string, blocks: ListBlock[], from: number, to = from) {
  const block = blocks.findLast((b) => b.from <= from)
  const item = block && owner(text, block, from, to)
  if (!block || !item) return
  return itemColumns(text, block.from + item.at, from)
}
export function listPictures(text: string, blocks: ListBlock[], from: number, to: number, value: string) {
  const indent = listColumns(text, blocks, from, to)?.content
  if (!indent) return
  // Visit each run once, even for a large paste ending in many blank rows.
  return value.replace(/\n+/g, (gap, at) => (value.startsWith('![', at + gap.length) ? '\n' + indent : gap))
}
// When a marker grows from 9. to 10., its children must gain one column
// as well. Preserve lazy lines and prefixes of enclosing quotes.
function shiftBody(text: string, start: number, end: number, m: RegExpMatchArray, delta: number) {
  const indent = continuation(m)
  const out = []
  let pos = start
  for (let lf = text.indexOf('\n', start); lf >= 0 && lf + 1 < end; lf = text.indexOf('\n', lf + 1)) {
    if (!text.startsWith(indent, lf + 1)) continue
    const at = lf + 1 + m[1].length
    out.push(text.slice(pos, at), delta > 0 ? ' '.repeat(delta) : '')
    pos = at + (delta < 0 ? -delta : 0)
  }
  return out.join('') + text.slice(pos, end)
}
// Follow parsed sibling links, even for repeated "1." markers. Their
// displayed ordinal comes from the list start, not the literal digits.
function renumber(text: string, block: ListBlock, item: ListItem, op: Edit, step: number) {
  if (item.ordinal === undefined) return op
  let next = item.next
  let tail = op.to
  const result = [op.text]
  while (next !== undefined) {
    const sibling = block.items![next]
    const at = block.from + sibling.at
    const m = markerAt(text, at)
    if (!m || sibling.ordinal === undefined) break
    const n = sibling.ordinal + step
    if (n < 0 || n > 999999999) break
    const digits = m[2].slice(0, -1)
    const start = at + m[1].length
    const value = String(n).padStart(digits.startsWith('0') ? digits.length : 0, '0')
    result.push(text.slice(tail, start), value)
    tail = start + digits.length
    if (value.length !== digits.length) {
      const end = block.from + sibling.end
      result.push(shiftBody(text, tail, end, m, value.length - digits.length))
      tail = end
    }
    next = sibling.next
  }
  return tail === op.to
    ? op
    : { ...op, text: result.join(''), to: tail, caret: op.caret ?? op.from + op.text.length }
}
// Removing whole rows must close the gap in the same sibling group. A
// partial text deletion, even of text looking like a number, is left alone.
export function listCut(text: string, blocks: ListBlock[], op: Edit): Edit {
  if (op.text || op.from === op.to || (op.from && text[op.from - 1] !== '\n') || text[op.to - 1] !== '\n')
    return op
  const block = blocks.findLast((b) => b.from <= op.from)
  if (!block?.items) return op
  let item = block.items.find((i) => block.from + i.at === op.from)
  if (item?.ordinal === undefined) return op
  let count = 1
  while (item.next !== undefined) {
    const next: ListItem = block.items[item.next]
    const at = block.from + next.at
    if (at === op.to) return renumber(text, block, item, op, -count)
    if (at > op.to) break
    count++
    item = next
  }
  return op
}
export function listEnter(
  text: string,
  from: number,
  to: number,
  soft: boolean,
  block: ListBlock,
): Edit | undefined {
  // Enter before the confirming space ends the literal line at its chosen
  // column. It must not resume the child list that owns the lazy paragraph.
  if (from === to && from > 0 && /[-*+0-9.)]/.test(text[from - 1])) {
    const draft = listDraft(text, block, from)
    if (draft?.index && !draft.empty) {
      const { start, prefix } = draft
      const quote = prefix.slice(0, prefix.lastIndexOf('>') + 1)
      const separator = soft ? '\n' : '\n' + quote + '\n'
      return {
        from: start,
        to,
        text: quote + '\n' + text.slice(start, from) + separator + prefix,
        undoCaret: from,
      }
    }
  }
  const item = owner(text, block, from, to)
  if (!item) return
  const at = block.from + item.at
  const m = markerAt(text, at)
  if (!m || from < at + m[0].length) return
  if (soft) {
    return { from, to, text: '\n' + continuation(m) }
  }
  if (from === at + m[0].length && to === lineEnd(text, at)) {
    const parent = item.parent === undefined ? undefined : block.items![item.parent]
    const outer = parent && markerAt(text, block.from + parent.at)
    const quote = m[1].match(/^.*?> ?(?=[ \t]*$)/)?.[0]
    if (outer && parent)
      return renumber(
        text,
        block,
        parent,
        { from: at, to, text: nextMarker(outer, parent.ordinal), undoCaret: from },
        1,
      )
    // The existing line is the exit position. Only separate a paragraph
    // when actual text is inserted here (see separateParagraph).
    return renumber(
      text,
      block,
      item,
      { from: at, to, text: quote ?? '', caret: at + (quote?.length ?? 0), undoCaret: from },
      -1,
    )
  }
  const start = lineStart(text, from)
  const blank = start > at && text.slice(start, from) === continuation(m) && to === lineEnd(text, from)
  const prefix = nextMarker(m, item.ordinal)
  const op: Edit = blank
    ? { from: start, to, text: prefix, undoCaret: from }
    : { from, to, text: '\n' + prefix }
  const delta = prefix.match(marker)![2].length - m[2].length
  if (delta && item.end + block.from > to) {
    op.caret = op.from + op.text.length
    op.to = item.end + block.from
    op.text += shiftBody(text, to, op.to, m, delta)
  }
  return renumber(text, block, item, op, 1)
}
// An unconfirmed marker can still become a sibling. Only separate the
// paragraph once it cannot become a marker, so that a lazy continuation
// cannot swallow the new text or the next numbered list.
export function separateParagraph(value: string, blocks: ListBlock[], op: Edit): Edit {
  const at = op.from
  if (
    at !== op.to ||
    !op.text ||
    !at ||
    op.text.startsWith('\n') ||
    (at < value.length && value[at] !== '\n')
  )
    return op
  // Only the short, unfinished prefix of a physical row can still turn
  // into a list marker. When '1' becomes '10元', exit at the chosen depth
  // instead of silently continuing the deepest preceding child.
  if (!/[\n\t >0-9.*+)-]/.test(value[at - 1])) return op
  const index = blocks.findLastIndex((b) => b.from < at)
  const block = blocks[index]
  if (!block?.items) return op
  const draft = listDraft(value, block, at)
  if (!draft?.index) return op
  const { start, prefix } = draft
  const typed = value.slice(start + prefix.length, at) + op.text
  if (/^[ \t]*(?:[-*+](?:[ \t]|$)|\d{1,9}(?:[.)](?:[ \t]|$)|$)|$)/.test(typed)) return op
  const quote = prefix.slice(0, prefix.lastIndexOf('>') + 1)
  const lead = quote + '\n'
  // A loose list's existing blank rows must survive the change to separate
  // blocks. The new structural delimiter does not replace any of those rows.
  const sibling = block.from + block.items.at(-1)!.at > at
  const next = blocks[index + 1]
  // Inside an ancestor list the parent already delimits this paragraph.
  // A second delimiter there would make a tight list loose.
  const gap =
    draft.index === draft.stops.length - 1 &&
    (sibling || (next && next.type !== 'paragraph_open') || (value[at + 1] && value[at + 1] !== '\n')) &&
    !op.text.endsWith('\n')
      ? '\n' + quote
      : ''
  const content = start + lead.length + prefix.length
  return {
    ...op,
    from: start,
    text: lead + prefix + typed + gap,
    exit: typed.includes('\n')
      ? undefined
      : { start: content, end: content + typed.length, lead: lead.length, gap: gap.length },
    caret: (op.caret ?? at + op.text.length) + lead.length,
    end: op.end === undefined ? undefined : op.end + lead.length,
    undoCaret: op.undoCaret ?? at,
  }
}
function updateListExit(value: string, exit: ListExit, op: Edit): Edit | undefined {
  const { start, end, lead, gap } = exit
  if (op.from < start || op.to > end || op.text.includes('\n')) return
  const nextEnd = end + op.text.length - (op.to - op.from)
  // Retyping the space after '1.' must be able to confirm a list again.
  // Replace the entire automatic wrapper in the same undoable edit.
  if (nextEnd - start <= 10) {
    const line = value.slice(start, op.from) + op.text + value.slice(op.to, end)
    if (/^(?:[-*+]|\d{1,9}[.)]?)?$/.test(line)) {
      const row = lineStart(value, start)
      return {
        from: row - lead,
        to: end + gap,
        text: value.slice(row, start) + line,
        caret: (op.caret ?? op.from + op.text.length) - lead,
        end: op.end === undefined ? undefined : op.end - lead,
        undoCaret: op.undoCaret ?? op.to,
      }
    }
  }
  return { ...op, exit: { ...exit, end: nextEnd } }
}
// In a reopened document undo metadata is gone. Only a complete deletion
// of the first paragraph row can return to the list's empty exit position.
// Require a parsed list owner and exactly its delimiter, never trim runs of
// blank lines, literal blocks, or manually spaced rows.
function clearListParagraph(value: string, blocks: ListBlock[], op: Edit): Edit {
  if (op.text || op.from >= op.to || (op.to !== value.length && value[op.to] !== '\n')) return op
  const row = lineStart(value, op.from)
  if (!row || lineStart(value, op.to) !== row) return op
  const prefix = value.slice(row, op.from)
  if (!/^[ \t>]*$/.test(prefix)) return op
  const quote = prefix.slice(0, prefix.lastIndexOf('>') + 1)
  const lead = row - quote.length - 1
  if (lead <= 0 || value[lead - 1] !== '\n' || !value.startsWith(quote, lead)) return op
  const index = blocks.findLastIndex((b) => b.from < lead)
  const block = blocks[index]
  if (!block?.items) return op
  const item = owner(value, block, lead - 1, lead - 1)
  if (!item) return op
  const stops = itemStops(value, block, item)
  const depth = stops.indexOf(prefix)
  if (depth <= 0) return op
  const outer = depth === stops.length - 1
  const paragraph = blocks[index + 1]
  if (outer && !quote) {
    if (
      paragraph?.type !== 'paragraph_open' ||
      paragraph.from !== row ||
      paragraph.to !== op.to + Number(op.to < value.length)
    )
      return op
  } else if (!block.listParagraphs?.includes(row - block.from)) return op
  const tail = '\n' + quote
  const gap =
    outer &&
    (quote || (blocks[index + 2] && blocks[index + 2].type !== 'paragraph_open')) &&
    value.startsWith(tail + '\n', op.to)
      ? tail.length
      : 0
  return { from: lead, to: op.to + gap, text: prefix, undoCaret: op.undoCaret ?? op.to }
}
export function listEdit(
  value: string,
  blocks: ListBlock[],
  op: Edit,
  exit: ListExit | undefined,
  live: boolean,
): Edit {
  const active = exit && updateListExit(value, exit, op)
  if (active) return active
  if (op.text) return separateParagraph(value, blocks, op)
  if (live && value[op.to - 1] !== '\n') return clearListParagraph(value, blocks, op)
  return listCut(value, blocks, op)
}
export function listErase(text: string, at: number, block: ListBlock, back: boolean) {
  if (!back) {
    if (text[at] !== '\n') return
    const after = at + 1
    const current = owner(text, block, at, at)
    if (
      !current ||
      !current.spans.some(
        (limit, i) => i % 2 === 1 && current.spans[i - 1] <= at - block.from && limit > after - block.from,
      )
    )
      return
    const prefix = text.slice(after, lineEnd(text, after)).match(/^[ \t]*(?:>[ \t]*)*/)?.[0] ?? ''
    if (prefix) return { from: at, to: after + prefix.length, text: '' }
    return
  }
  const draft = listDraft(text, block, at)
  if (draft?.empty && draft.index > 0 && draft.index + 1 < draft.stops.length) {
    return { from: draft.start, to: at, text: draft.stops[draft.index + 1], undoCaret: at }
  }
  const item = owner(text, block, at, at)
  if (!item) return
  const start = lineStart(text, at)
  const first = block.from + item.at
  const m = markerAt(text, first)
  if (!m) return
  if (start === first) {
    if (
      at === first + m[0].length &&
      (at === lineEnd(text, at) || item.parent !== undefined || m[1].includes('>'))
    ) {
      // Backspace removes the marker at its own depth. Enter promotes the
      // empty item instead. Keep the enclosing list and quote columns.
      return renumber(text, block, item, { from: first + m[1].length, to: at, text: '', undoCaret: at }, -1)
    }
    if (at === first + m[0].length && item.ordinal !== undefined && item.parent === undefined && !m[1]) {
      return renumber(text, block, item, { from: first, to: at, text: '', caret: first, undoCaret: at }, -1)
    }
    return
  }
  if (start > first && (text.slice(start, at) === continuation(m) || /^[ \t]*$/.test(text.slice(start, at))))
    return { from: start - 1, to: at, text: '', undoCaret: at }
}
const quoteMarker = /^[ \t]*(?:>[ \t]*)+/
const quoteDepth = (prefix: string) => prefix.split('>').length - 1

// Markdown permits a paragraph to continue without repeating '>'.
// A new blank cannot use this shorthand. Stay inside the parsed quote.
function quotePrefix(text: string, start: number, line: string, block?: ListBlock) {
  const list = block?.items && line.match(marker)
  if (list) {
    const child = line.slice(list[0].length).match(quoteMarker)
    if (child) return continuation(list) + child[0]
  }
  let prefix = line.match(quoteMarker)?.[0]
  if (
    !prefix &&
    block?.type === 'blockquote_open' &&
    start < (block.to ?? text.length) &&
    !quoteMarker.test(text.slice(start, lineEnd(text, start)))
  ) {
    for (let row = start; !prefix && row > block.from;) {
      const prev = lineStart(text, row - 1)
      prefix = text.slice(prev, row - 1).match(quoteMarker)?.[0]
      row = prev
    }
  }
  return prefix
}

// Blank rows and block delimiters cannot use a lazy continuation. Both
// menu insertion and paste need the current quote and list content column.
function containerRow(text: string, block: ListBlock | undefined, from: number, to: number) {
  if (!block || (block.type !== 'blockquote_open' && !block.items) || to > (block.to ?? text.length)) return
  const start = lineStart(text, from)
  if (start >= (block.to ?? text.length)) return
  const left = text.slice(start, from)
  const quote = quotePrefix(text, start, left, block)
  const item = listColumns(text, [block], from, to)
  const indent = item?.content ?? quote
  if (!indent) return
  // A quote can absorb one optional space. A bare '>' followed by
  // indented code must not consume a character of the pasted payload.
  const prefix = indent.endsWith('>') ? indent + ' ' : indent
  const occupied = !!left.replace(marker, '').replace(quoteMarker, '').trim()
  return { prefix, item, occupied, left }
}

// At a nonempty row the plus inserts below the physical line. A blank
// already owns its quote/list prefix and is reused without another row.
export function containerBlock(
  text: string,
  block: ListBlock | undefined,
  at: number,
  body: string,
  caret: number,
  end: number,
  to = at,
): Edit | undefined {
  const from = to === at ? lineEnd(text, at) : at
  to = Math.max(to, from)
  const row = containerRow(text, block, from, to)
  if (!row) return
  const { prefix, occupied, left } = row
  const next = '\n' + prefix
  const head = occupied ? next : left.endsWith('>') ? ' ' : ''
  const tail = text[to] && text[to] !== '\n' ? next : ''
  const wrap = (s: string) => s.replaceAll('\n', next)
  const start = from + head.length
  return {
    from,
    to,
    text: head + wrap(body) + tail,
    caret: start + wrap(body.slice(0, caret)).length,
    end: start + wrap(body.slice(0, end)).length,
    undoCaret: at,
    separated: true,
  }
}

export function containerPaste(
  text: string,
  blocks: ListBlock[],
  from: number,
  to: number,
  value: string,
  picture: boolean,
) {
  const row = containerRow(
    text,
    blocks.findLast((b) => b.from <= from),
    from,
    to,
  )
  if (!row) return
  const { prefix, item, occupied } = row
  if (picture && item && !/\n(?!\n|!\[)/.test(value)) return listPictures(text, blocks, from, to, value)
  const split = /^(?:`{3,}|~{3,}|\$\$)/.test(value) || (picture && !item)
  if (split && occupied) value = '\n' + value
  // Keep subsequent typing off the closing delimiter. Use an existing
  // trailing newline when supplied by the clipboard.
  if (
    !value.endsWith('\n') &&
    ((split && to < text.length && text[to] !== '\n') || /\n[ \t]*(?:`{3,}|~{3,}|\$\$)[ \t]*$/.test(value))
  )
    value += '\n'
  return value.replaceAll('\n', '\n' + prefix)
}

// At an internal boundary the invisible quote markers belong to their
// rows. Erase a whole blank, or join prose without exposing a stray '>'.
export function quoteErase(text: string, at: number, back: boolean, block?: ListBlock): Edit | undefined {
  const start = lineStart(text, at)
  if (back ? !start || !/^[ \t>]*$/.test(text.slice(start, at)) : text[at] !== '\n') return
  const lf = back ? start - 1 : at
  const prev = lineStart(text, lf)
  const left = text.slice(prev, lf)
  const right = text.slice(lf + 1, lineEnd(text, lf + 1))
  const a = quotePrefix(text, prev, left, block)
  const b = right.match(quoteMarker)?.[0]
  if (!a || !b || (back && at !== lf + 1 + b.length)) return
  if (right === b) return { from: lf, to: lf + 1 + b.length, text: '', undoCaret: at }
  if (left === a)
    return { from: lf - a.length, to: lf + 1, text: '', caret: lf - a.length + b.length, undoCaret: at }
  if (
    quoteDepth(a) !== quoteDepth(b) ||
    marker.test(right) ||
    /^(?:#{1,6}\s|`{3}|~{3})/.test(right.slice(b.length)) ||
    /^(?:`{3}|~{3})/.test(left.slice(a.length))
  )
    return { from: at, to: at, text: '' }
  return { from: lf, to: lf + 1 + b.length, text: '', undoCaret: at }
}

export function quoteEnter(
  text: string,
  from: number,
  to: number,
  soft = false,
  block?: ListBlock,
): Edit | undefined {
  const start = lineStart(text, from)
  const line = text.slice(start, from)
  const prefix = quotePrefix(text, start, line, block)
  if (!prefix) return
  const next = text[to] === '\n' && text.slice(to + 1, lineEnd(text, to + 1)).match(quoteMarker)?.[0]
  if (
    soft ||
    line !== prefix ||
    to !== lineEnd(text, from) ||
    (next && quoteDepth(next) >= quoteDepth(prefix))
  )
    return { from, to, text: '\n' + prefix }
  const parent = prefix.slice(0, prefix.lastIndexOf('>'))
  return { from: start, to, text: parent.includes('>') ? parent : start ? '\n' : '', undoCaret: from }
}
export function enter(
  text: string,
  from: number,
  to: number,
  soft: boolean,
  code: boolean,
  block?: ListBlock,
): Edit {
  const start = lineStart(text, from)
  const line = text.slice(start, from)
  const replace = (s: string) => ({ from, to, text: s })
  if (code) {
    const row = containerRow(text, block, from, to)
    return replace('\n' + (row?.prefix ?? line.match(/^[ \t]*/)![0]))
  }
  // Standalone commands without a parsed document only know the current
  // line. Do not infer a list from literal text when a parsed block exists.
  if (!block && !soft && marker.test(line)) {
    const end = lineEnd(text, from)
    block = { from: 0, items: [{ at: start, end, spans: [start, end] }] }
  }
  const list = block && listEnter(text, from, to, soft, block)
  if (list) return list
  const quote = quoteEnter(text, from, to, soft, block)
  if (quote) return quote
  if (soft) return replace('\n')
  if (/^\s*\|.*[^\\]\|\s*$/.test(line)) {
    const cols = line.trim().split(/(?<!\\)\|/).length - 2
    if (cols > 0) {
      const delimiter = '\n|' + ' --- |'.repeat(cols)
      return { from, to, text: delimiter + '\n|' + '  |'.repeat(cols), caret: from + delimiter.length + 3 }
    }
  }
  const fence = line.match(/^\s*(\x60{3,}|~{3,})[^~\x60]*$/)
  if (fence && !text.slice(to).includes('\n' + fence[1]))
    return { from, to, text: '\n\n' + fence[1], caret: from + 1 }
  // At a physical line end each Return adds one row. Only splitting
  // existing prose in the middle needs a new paragraph separator.
  if (!line.trim() || to === text.length || text[to] === '\n') return replace('\n')
  // Only this auto-generated paragraph boundary can be shortened by a
  // subsequent fenced block. Identical whitespace in a file belongs to its author.
  return { ...replace('\n\n'), paragraphBreak: from + 2 }
}

export function insertFence(
  text: string,
  from: number,
  to: number,
  body: string,
  caret: number,
  end: number,
  paragraphBreak?: number,
): Edit {
  const reuse = from === to && from === paragraphBreak && text.slice(from - 2, from) === '\n\n'
  const start = reuse ? from - 1 : from
  const head = start && text[start - 1] !== '\n' ? '\n' : ''
  const tail = to < text.length && text[to] !== '\n' ? '\n' : ''
  const base = start + head.length
  return {
    from: start,
    to,
    text: head + body + tail,
    caret: base + caret,
    end: base + end,
    undoCaret: from,
    separated: true,
  }
}
export function escapedAt(text: string, at: number) {
  let start = at
  while (text[start - 1] === '\\') start--
  return (at - start) % 2 === 1
}

// A generated link following a literal ! would become an image. Include
// the escape in the same edit but undo to the user's original selection.
export function linkEdit(source: string, from: number, to: number, text: string): Edit {
  if (source[from - 1] === '!' && !escapedAt(source, from - 1))
    return { from: from - 1, to, text: '\\!' + text, undoCaret: from, undoEnd: to }
  return { from, to, text: escapedAt(source, from) ? '\\' + text : text }
}
export function format(text: string, from: number, to: number, mark: string): Edit {
  let value = text.slice(from, to)
  const len = mark.length
  if (value.startsWith(mark) && value.endsWith(mark) && value.length > len * 2) {
    value = value.slice(len, -len)
    return { from, to, text: value, caret: from, end: from + value.length }
  }
  if (from >= len && text.slice(from - len, from) === mark && text.slice(to, to + len) === mark)
    return { from: from - len, to: to + len, text: value, caret: from - len, end: to - len }
  if (!value) value = '文字'
  return { from, to, text: mark + value + mark, caret: from + len, end: from + len + value.length }
}
export function erase(text: string, at: number, back: boolean, literal = false): Edit {
  const a = text.lastIndexOf('\n', at - 1) + 1
  const end = text.indexOf('\n', at)
  const b = end === -1 ? text.length : end
  const part = clusters(text.slice(a, b)).containing(at - a - (back ? 1 : 0))
  if (part) return { from: a + part.index, to: a + part.index + part.segment.length, text: '' }
  // Only an isolated paragraph delimiter is one editing unit. Extra
  // blank lines must be removable one at a time in either direction.
  const start = back ? at - 2 : at
  const paragraph =
    !literal &&
    start > 0 &&
    text.slice(start, start + 2) === '\n\n' &&
    text[start - 1] !== '\n' &&
    text[start + 2] !== undefined &&
    text[start + 2] !== '\n'
  const n = paragraph ? 2 : 1
  return { from: back ? Math.max(0, at - n) : at, to: back ? at : Math.min(text.length, at + n), text: '' }
}
