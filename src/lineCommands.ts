import { listDraft, type Edit, type ListItem } from './writing.ts'

type Patch = { from: number; to: number; text: string }
type Block = { from: number; to: number; items?: ListItem[]; type?: string }

function firstLine(text: string, p: number) {
  return p ? text.lastIndexOf('\n', p - 1) + 1 : 0
}
function endLine(text: string, p: number) {
  const n = text.indexOf('\n', p)
  return n < 0 ? text.length : n
}

// Prefix edits are sorted in source order. Compose them once so a single
// undo restores everything and both selection ends follow the original text.
function transaction(text: string, from: number, to: number, changes: Patch[]): Edit | undefined {
  if (!changes.length) return
  let pos = changes[0].from
  const parts: string[] = []
  function map(p: number) {
    let delta = 0
    for (const c of changes) {
      if (p < c.from || (p === c.from && from !== to)) break
      if (p < c.to) return c.from + delta + c.text.length
      delta += c.text.length - (c.to - c.from)
    }
    return p + delta
  }
  for (const c of changes) {
    parts.push(text.slice(pos, c.from), c.text)
    pos = c.to
  }
  return {
    from: changes[0].from,
    to: pos,
    text: parts.join(''),
    caret: map(from),
    end: map(to),
    undoCaret: from,
  }
}

type ItemLayout = {
  index: number
  depth: number
  change: number
  selected: boolean
  indent: string
  content: string
  oldContent: string
  kind: string
  number?: number
}

function layoutList(
  text: string,
  base: number,
  items: ListItem[],
  first: number,
  last: number,
  action: string,
) {
  const out = action === 'outdent'
  const moving = out || action === 'indent'
  // Compute moves from the original tree. Descendants inherit exactly one
  // move, including descendants outside the selected range.
  const changes: Patch[] = []
  const nodes: ItemLayout[] = []
  const stack: ItemLayout[] = []
  let affected = false
  const previous = new Set<number>()
  const blockEnd = items.reduce((n, item) => Math.max(n, item.end), 0)
  for (let i = 0; i < items.length; i++) {
    const item = items[i]
    const at = base + item.at
    const lineEnd = endLine(text, at)
    const m = text.slice(at, lineEnd).match(/^([ \t]*(?:>[ \t]*)*)([-*+]|\d{1,9}[.)])([ \t]*)(?=[^ \t]|$)/)
    // Multiple markers on one line ("- - text") cannot be rewritten as
    // independent line prefixes without changing unrelated Markdown.
    if (!m || items[i + 1]?.at === item.at) return
    const [, before, bullet, gap] = m
    const parent = item.parent === undefined ? undefined : nodes[item.parent]
    const selected =
      (at >= first && at <= last) ||
      item.spans.some((pos, j) => j % 2 === 0 && base + pos <= last && base + item.spans[j + 1] >= first)
    let change = parent?.change ?? 0
    if (selected) affected = true
    if (moving && selected && !parent?.selected) {
      if (out ? !parent : !previous.has(i)) return
      change = out ? -1 : 1
    }
    if (item.next !== undefined) previous.add(item.next)
    const depth = parent ? parent.depth - parent.change + 1 + change : change
    const above = stack[depth - 1]
    // A block quote can contain several independent lists. Do not join
    // their counters merely because their delimiters happen to match.
    if (!parent && !previous.has(i)) stack.length = 0
    const peer = stack[depth]
    const movedHere = above?.index !== item.parent
    const convert = selected && !moving
    const kind = convert ? (action === 'ordered' ? '.' : '-') : bullet.slice(-1)
    let marker = kind
    let number: number | undefined
    if (kind === '.' || kind === ')') {
      if (peer?.kind === kind && peer.number !== undefined) number = peer.number + 1
      else number = movedHere ? 1 : (item.ordinal ?? 1)
      if (number > 999999999) return
      marker = String(number).padStart(bullet.startsWith('0') ? bullet.length - 1 : 0, '0') + kind
    }
    let indent = before
    if (movedHere) indent = peer?.indent ?? above?.content ?? before
    else if (parent && above && parent.content !== parent.oldContent)
      indent =
        above.content + (before.startsWith(parent.oldContent) ? before.slice(parent.oldContent.length) : '')
    const task =
      convert && action === 'task' && !/^\[[ xX]\](?:[ \t]|$)/.test(text.slice(at + m[0].length, lineEnd))
    const prefix = indent + marker + (gap || (task ? ' ' : '')) + (task ? '[ ] ' : '')
    const content = indent + ' '.repeat(marker.length) + (gap || ' ')
    const oldContent = before + ' '.repeat(bullet.length) + (gap || ' ')
    const node = {
      index: i,
      depth,
      change,
      selected: selected || !!parent?.selected,
      kind,
      number,
      indent,
      content,
      oldContent,
    }
    nodes.push(node)
    stack.length = depth
    stack.push(node)
    if (prefix !== m[0]) changes.push({ from: at, to: at + m[0].length, text: prefix })
    // Body lines (including fenced code) keep their own relative spacing.
    // After a nested list the next paragraph may belong to an ancestor.
    const end = base + (items[i + 1]?.at ?? blockEnd)
    let owner: number | undefined = i
    for (let p = lineEnd + 1; p < end; p = endLine(text, p) + 1) {
      while (owner !== undefined && base + items[owner].end <= p) owner = items[owner].parent
      if (owner === undefined) break
      const n = nodes[owner]
      if (n.content !== n.oldContent && text.startsWith(n.oldContent, p))
        changes.push({ from: p, to: p + n.oldContent.length, text: n.content })
    }
  }
  return affected ? changes : undefined
}

// Markdown separates consecutive lists at each marker change. For Tab
// they still share a parent. Join the selection's adjacent runs in one
// coordinate system, without modifying the parser's cached item maps.
function adjacentLists(blocks: Block[], start: number, end: number) {
  const base = blocks[start].from
  const rows: ListItem[] = []
  let root: ListItem | undefined
  for (let i = start; i <= end; i++) {
    const b = blocks[i],
      offset = b.from - base,
      count = rows.length
    if (root) root.next = count
    for (const item of b.items!) {
      const row = {
        at: item.at + offset,
        end: item.end + offset,
        ordinal: item.ordinal,
        parent: item.parent === undefined ? undefined : item.parent + count,
        next: item.next === undefined ? undefined : item.next + count,
        spans: item.spans.map((p) => p + offset),
      }
      rows.push(row)
      if (row.parent === undefined) root = row
    }
  }
  return rows
}

export function indentLines(
  text: string,
  blocks: Block[],
  from: number,
  to: number,
  out: boolean,
  literal = false,
) {
  const first = firstLine(text, from)
  const last = firstLine(text, Math.max(from, to - 1))
  if (!literal && from === to && first > 0 && from === endLine(text, first)) {
    const block = blocks.findLast((b) => b.from < first)
    const draft = block && listDraft(text, block, from)
    if (draft) {
      const prefix = draft.stops[draft.index + (out ? 1 : -1)]
      if (prefix === undefined) return
      return transaction(text, from, to, [{ from: first, to: first + draft.prefix.length, text: prefix }])
    }
  }
  const changes: Patch[] = []
  let list = false
  if (!literal)
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i]
      if (b.from > last) break
      if (!b.items?.length || b.to <= first) continue
      const adjacent = (n: number) =>
        blocks[n - 1]?.type?.endsWith('list_open') &&
        blocks[n]?.type?.endsWith('list_open') &&
        blocks[n - 1].to === blocks[n].from
      const start = !out && adjacent(i) ? i - 1 : i
      while (blocks[i + 1]?.from <= last && adjacent(i + 1)) i++
      const items = start === i ? b.items : adjacentLists(blocks, start, i)
      const edits = layoutList(text, blocks[start].from, items, first, last, out ? 'outdent' : 'indent')
      if (
        !edits &&
        !b.items.some((item) =>
          item.spans.some(
            (pos, i) => i % 2 === 0 && b.from + pos <= last && b.from + item.spans[i + 1] >= first,
          ),
        )
      )
        continue
      if (!edits) return
      changes.push(...edits)
      list = true
    }
  if (!list) {
    if (from === to && !out) return { from, to, text: '  ' }
    for (let at = first; at <= last; at = endLine(text, at) + 1) {
      if (!out) changes.push({ from: at, to: at, text: '  ' })
      else {
        const len = text.slice(at, at + 2).match(/^(\t| {1,2})/)?.[0].length
        if (len) changes.push({ from: at, to: at + len, text: '' })
      }
    }
  }
  return transaction(text, from, to, changes)
}

export function styleLines(text: string, from: number, to: number, style: string, blocks: Block[]) {
  const first = firstLine(text, from)
  const last = firstLine(text, Math.max(from, to - 1))
  if (style === 'line') return { from: first, to: first, text: '', caret: first, end: endLine(text, last) }
  const changes: Patch[] = []
  if (['ordered', 'bullet', 'task'].includes(style)) {
    if (from === to) {
      const block = blocks.findLast((b) => b.from < first)
      const row = block && listDraft(text, block, from)
      if (row)
        return {
          from: first + row.prefix.length,
          to,
          text: style === 'ordered' ? '1. ' : style === 'task' ? '- [ ] ' : '- ',
          undoCaret: from,
        }
    }
    const lists = blocks.filter((b) => b.items?.length && b.from <= last && b.to > first)
    if (lists.length) {
      for (const b of lists) {
        const edits = layoutList(text, b.from, b.items!, first, last, style)
        if (!edits) return
        changes.push(...edits)
      }
      return transaction(text, from, to, changes)
    }
  }
  let n = 0
  for (let at = first; at <= last; at = endLine(text, at) + 1) {
    const line = text.slice(at, endLine(text, at))
    if (first !== last && !line.trim()) continue
    const offset = line.match(/^[ \t]*/)![0].length
    const part = line.slice(offset)
    let len = 0,
      prefix = ''
    if (style.startsWith('h')) {
      len = part.match(/^#{1,6}(?:[ \t]+|$)/)?.[0].length ?? 0
      if (style !== 'h0') prefix = '#'.repeat(Number(style[1])) + ' '
    } else if (style === 'quote') {
      if (part.startsWith('>')) len = part.startsWith('> ') ? 2 : 1
      else prefix = '> '
    } else {
      prefix = style === 'ordered' ? ++n + '. ' : style === 'task' ? '- [ ] ' : '- '
    }
    const start = at + offset
    if (part.slice(0, len) !== prefix) changes.push({ from: start, to: start + len, text: prefix })
  }
  return transaction(text, from, to, changes)
}
