import { cellAt, runOffset } from './cursor'
import { run, stop } from './flow'
import type { Edit } from './writing'
import { guardCell } from './table'

// A burst of plain text only changes one visible cell. Keep its offsets
// current and defer all following coordinates until the parser catches up.
type Projection = {
  cell: HTMLTableCellElement
  start: number
  before: string
  limit: number
  offset?: number
}
const pending = new WeakMap<Element, Projection>()
// A period in a word can turn its neighbours into a link. Allow date,
// time and decimal punctuation only in otherwise numeric cells.
export const cellPlain = /^(?:[\p{L}\p{N}\p{M}\u3000-\u303f，。；：！？、 ,;!?]+|[\d.,:+/% ￥¥-]+)$/u
export function continuingCell() {
  const s = getSelection()
  if (!s?.isCollapsed) return false
  const cell = cellAt(s.focusNode)
  const root = cell?.closest('.rendered')
  return !!root && pending.get(root)?.cell === cell
}

// Keep the measured column proportions while editing a large text table.
// Percentages follow resizes. A reading peer can release the widths on
// blur, while selecting text in the live table keeps the same layout.
export function holdColumns(table: HTMLTableElement) {
  if (!table.isConnected || table.classList.contains('editingTable')) return
  const first = table.rows[0]
  if (!first || first.cells.length * table.rows.length < 512 || table.querySelector('img,.inlineFormula'))
    return
  const head = Array.from(first.cells)
  const widths = head.map((cell) => cell.getBoundingClientRect().width)
  const narrow = widths.reduce((a, b) => Math.min(a, b))
  if (!narrow) return
  const sum = widths.reduce((a, b) => a + b, 0)
  const natural = table.getBoundingClientRect().width
  const min = natural > table.parentElement!.clientWidth + 1 ? natural + 'px' : (6 * sum) / narrow + 'em'
  head.forEach((cell, i) => (cell.style.width = (100 * widths[i]) / sum + '%'))
  table.style.minWidth = min
  table.classList.add('editingTable')
  return () => {
    if (!table.isConnected) return
    table.classList.remove('editingTable')
    table.style.minWidth = ''
    head.forEach((cell) => (cell.style.width = ''))
  }
}
export function projectCell(
  cell: HTMLTableCellElement,
  source: string,
  op: Edit,
  range?: Range,
  composed = false,
) {
  const root = cell.closest('.rendered')
  if (!root) return false
  const { from, to, text } = op
  const prior = pending.get(root)
  if (prior && prior.cell !== cell) return false
  const start = Number(cell.dataset.start)
  const end = Number(cell.dataset.end)
  const limit = Number(cell.dataset.limit)
  if (!(start <= from && to <= limit && end <= limit)) return false
  if (composed && guardCell(source, { start, limit }, op) !== op) return false
  const before = source.slice(start, limit)
  const literal = source.slice(start, end)
  const next = source.slice(start, from) + text + source.slice(to, limit)
  const value = next.trimEnd()
  const tail = next.slice(value.length)
  if (
    (literal && !cellPlain.test(literal)) ||
    (value && !cellPlain.test(value)) ||
    value.trimStart() !== value ||
    /[^ \t]/.test(tail)
  )
    return false
  // An empty field keeps at most one leading space. If its start would
  // change, leave the padding and the new caret to the regular parser.
  if (!value && ((tail && source[start - 1] === '|') || /[ \t]{2}$/.test(source.slice(start - 2, start))))
    return false
  let offset: number | undefined
  if (!range) {
    if (cell.childElementCount || cell.textContent !== literal || value.includes('  ')) return false
    cell.textContent = value
  } else {
    const first = cell.firstElementChild as HTMLElement | null
    const node = first?.firstChild
    if (!first || !(node instanceof Text) || first.childNodes.length !== 1) return false
    offset = Number(first.dataset.run)
    if (offset + Number(cell.closest('section')?.dataset.from) !== start) return false
    if (first.className !== (literal ? '' : 'stop')) return false
    let pad = first.nextElementSibling as HTMLElement | null
    if (pad && (!pad.classList.contains('pad') || pad.nextElementSibling)) return false
    if ((pad?.textContent ?? '') !== source.slice(end, limit)) return false
    // Chromium can put the first conversion on either side of an empty
    // cell's invisible caret stop. Only remove that exact placeholder.
    const fill = composed && !literal
    if (fill) {
      if (
        range.startContainer !== node ||
        !range.collapsed ||
        from !== start ||
        to !== from ||
        value !== text ||
        !(
          (node.data === '\u200b' + value && range.startOffset === value.length + 1) ||
          (node.data === value + '\u200b' && range.startOffset === value.length)
        )
      )
        return false
    } else {
      if (node.data !== (composed ? value : literal || '\u200b')) return false
      const at = runOffset(range.startContainer, range.startOffset)
      if (composed ? at !== from + text.length : at !== from && at !== to) return false
      if (
        !range.collapsed &&
        (composed ||
          !cell.contains(range.endContainer) ||
          runOffset(range.endContainer, range.endOffset) !== to ||
          at !== from)
      )
        return false
    }
    if (!literal && value) {
      first.removeAttribute('class')
      delete first.dataset.ui
    } else if (literal && !value) {
      first.className = 'stop'
      first.dataset.ui = ''
    }
    if (node.data !== value) node.data = value || '\u200b'
    // The renderer keeps trailing spaces as a separate run. Preserve it
    // across pauses and pointerdown so the click target stays connected.
    if (tail) {
      if (!pad) {
        pad = document.createElement('span')
        pad.className = 'pad'
        pad.dataset.ui = ''
        cell.append(pad)
      }
      pad.dataset.run = String(offset + value.length)
      if (pad.textContent !== tail) pad.textContent = tail
    } else pad?.remove()
    if (!composed || fill) {
      const pos = from - start + text.length
      if (pos <= value.length) getSelection()!.collapse(node, pos)
      else getSelection()!.collapse(pad!.firstChild, pos - value.length)
    }
  }
  cell.dataset.end = String(start + value.length)
  cell.dataset.limit = String(start + next.length)
  if (!prior) pending.set(root, { cell, start, before, limit, offset })
  else if (prior.before === next) pending.delete(root)
  return true
}

// Only retain the nodes if every other tag and its offset agrees with
// the full renderer. Unknown syntax automatically takes the regular path.
export function acceptTable(root: HTMLElement, old: string, html: string) {
  const item = pending.get(root)
  if (!item) return false
  pending.delete(root)
  const { cell, start, limit, offset } = item
  if (!root.contains(cell)) return false
  const end = Number(cell.dataset.end)
  const value = (offset === undefined ? cell : cell.firstElementChild)?.textContent ?? ''
  const next = Number(cell.dataset.limit)
  const delta = next - limit
  const marker = ' data-start="' + start + '" data-end="'
  const pos = old.indexOf(marker)
  const closing = old.indexOf('</' + cell.tagName.toLowerCase() + '>', pos)
  if (pos < 0 || closing < 0) return false
  let prefix = old.slice(0, pos) + marker + end + '" data-limit="' + next + '">'
  prefix += offset === undefined ? value : end === start ? stop(offset) : run(offset, value)
  if (offset !== undefined && next > end)
    prefix += run(offset + end - start, cell.lastElementChild!.textContent!, 'pad')
  if (!html.startsWith(prefix)) return false
  const suffix = old.slice(closing)
  // Formatted reading cells expose pairs of source offsets and lengths.
  // Only the offsets move, including those after links and inline math.
  const shift = (s: string) =>
    s.includes(',')
      ? s
          .split(',')
          .map((n, i) => (i % 2 ? n : Number(n) + delta))
          .join(',')
      : String(Number(s) + delta)
  if (
    (delta
      ? suffix.replace(
          /( data-(?:start|end|limit|run|blank|math-at|origin)=")([\d,]+)"(?=[^<>]*>)/g,
          (_, name, n) => name + shift(n) + '"',
        )
      : suffix) !== html.slice(prefix.length)
  )
    return false
  if (!delta) return true
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT)
  // Skip both the prefix and the first cell's already updated runs.
  walker.currentNode = cell.lastElementChild ?? cell
  for (let el = walker.nextNode() as HTMLElement | null; el; el = walker.nextNode() as HTMLElement | null) {
    if (!el.hasAttributes() || !el.dataset) continue
    const attrs = el.dataset
    if (attrs.run !== undefined) {
      attrs.run = shift(attrs.run)
    } else if (attrs.start !== undefined) {
      attrs.start = shift(attrs.start)
      if (attrs.end !== undefined) attrs.end = shift(attrs.end)
      if (attrs.limit !== undefined) attrs.limit = shift(attrs.limit)
      if (attrs.origin !== undefined) attrs.origin = shift(attrs.origin)
    } else if (attrs.mathAt !== undefined) attrs.mathAt = shift(attrs.mathAt)
    else if (attrs.blank !== undefined) attrs.blank = shift(attrs.blank)
  }
  return true
}
