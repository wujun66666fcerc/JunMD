import { useLayoutEffect, useRef } from 'react'
import type { Block } from './markdown'
import { eraseEmptyFence, fenceBody } from './codeLanguage'
import {
  cellAt,
  cellIndex,
  elementOf,
  expose,
  adjacentImage,
  adjacentSection,
  selectedBlockEdge,
  showObjectEdge,
  selected,
  runOffset,
  revealCaret,
} from './cursor'
import { cellText, tableGap, tableRows, type Command } from './table'
import { enter, erase, expandBlockPrefix, imageList, listErase, quoteErase, type Edit } from './writing'
import { flushPendingProjection, projectionPending, toast } from './store'
import { flushSync } from 'react-dom'
import { localOffset, longRun, needsParts, textPoint } from './textRuns'
import { cellPlain, continuingCell, projectCell } from './tableProjection'

export const projectedParagraphs = new WeakSet<Element>()

// An ordinary insertion changes neither the start of this paragraph nor
// any Markdown delimiters. A later action can use other sections, so refresh
// their offsets before the browser moves focus, selection or starts an IME.
const simple = /^[\p{L}\p{N}\p{M}\u3000-\u303f，。；：！？、,.;:!? ]+$/u
const isInlineRun = (el: Element | null) =>
  !!el && el.matches('p[data-run],p > [data-run]:not([data-ui])') && !el.childElementCount

export function projectTyping(root: HTMLElement, source: string, op: Edit, composed: boolean, rowY?: number) {
  const { from, to, text } = op
  const r = selected(root)
  const node = r?.startContainer
  if (!r || !(node instanceof Text)) return false
  const cell = cellAt(node)
  if (cell) {
    if (!projectCell(cell, source, op, r, composed)) return false
    expose(root, getSelection()!.focusNode)
    revealCaret(root, getSelection()!.getRangeAt(0), rowY)
    return true
  }
  const deleting = !composed && text === '' && from < to
  if (deleting) {
    if (!r.collapsed && r.startContainer !== r.endContainer) return false
    const run = node.parentElement
    if (!isInlineRun(run)) return false
    const paragraph = run!.tagName === 'P' ? run! : run!.parentElement!
    const relative = Number(run!.dataset.run)
    const mixed = !!relative || paragraph.childElementCount > 1
    const start = Number(run!.closest('section')?.dataset.from) + relative
    const len = to - from
    const off = from - start
    const localStart = r.collapsed ? off - localOffset(node, 0) : r.startOffset
    if (
      !Number.isInteger(start) ||
      localStart < 0 ||
      localStart + len > node.length ||
      localOffset(node, localStart) !== off
    )
      return false
    const contents = run!.childNodes.length === 1 ? node.data : run!.textContent!
    const line = source.slice(start, start + contents.length)
    if (contents !== line) return false
    if (mixed) {
      if (
        !paragraph.matches('.rendered > p:first-child') ||
        off <= 0 ||
        off + len >= contents.length ||
        !/^[\p{L}\p{N}]+$/u.test(line[off - 1] + line.slice(off, off + len) + line[off + len]) ||
        paragraph.querySelector('[data-start],.expose')
      )
        return false
      for (const next of paragraph.querySelectorAll<HTMLElement>('[data-run]')) {
        const at = Number(next.dataset.run)
        if (at > relative) next.dataset.run = String(at - len)
      }
    } else {
      if (source[start + contents.length] && source[start + contents.length] !== '\n') return false
      const afterLine = line.slice(0, off) + line.slice(off + len)
      if (!afterLine.trim() || /^(?:\s|[.#*>+_~-]|\d+[.)])/.test(afterLine) || /  |\t/.test(afterLine))
        return false
      if (contents.length >= longRun && needsParts(afterLine)) return false
    }
    projectedParagraphs.add(paragraph)
    node.deleteData(localStart, len)
    const sel = getSelection()!
    sel.collapse(node, localStart)
    revealCaret(root, sel.getRangeAt(0))
    return true
  }
  if (!r.collapsed || from !== to || !simple.test(text)) return false
  const run = node.parentElement
  if (!run?.matches('p[data-run],p > [data-run]:not([data-ui])') || run.childElementCount) return false
  if (
    node.length + (composed ? 0 : text.length) >= longRun &&
    needsParts(composed ? node.data : node.data + text)
  )
    return false
  const paragraph = run.tagName === 'P' ? run : run.parentElement!
  const relative = Number(run.dataset.run)
  const mixed = !!relative || paragraph.childElementCount > 1
  const start = Number(run.closest('section')?.dataset.from) + relative
  const offset = from - start
  const contents = run.childNodes.length === 1 ? node.data : run.textContent!
  const local = r.startOffset
  const length = contents.length - (composed ? text.length : 0)
  if (
    !Number.isInteger(start) ||
    offset < 0 ||
    offset > length ||
    localOffset(node, local) !== offset + (composed ? text.length : 0)
  )
    return false
  const line = source.slice(start, start + length)
  if (mixed) {
    // Within a word the adjacent Markdown delimiters cannot change.
    // Leave objects, nested containers and syntax boundaries to the parser.
    if (
      !paragraph.matches('.rendered > p:first-child') ||
      !offset ||
      offset >= length ||
      !/^[\p{L}\p{N}]+$/u.test(line[offset - 1] + text + line[offset]) ||
      paragraph.querySelector('[data-start],.expose')
    )
      return false
  } else if (
    (source[start + length] && source[start + length] !== '\n') ||
    !line.trim() ||
    (!offset && text.startsWith(' ')) ||
    /^(?:\s|[.#*>+_~-]|\d+[.)])/.test(line)
  )
    return false
  if (composed) {
    // Native IME has already inserted the final conversion. Only reuse the
    // existing node if the entire run matches the expected source edit.
    if (contents !== line.slice(0, offset) + text + line.slice(offset)) return false
  } else if (contents !== line) return false
  if (mixed) {
    for (const next of paragraph.querySelectorAll<HTMLElement>('[data-run]')) {
      const at = Number(next.dataset.run)
      if (at > relative) next.dataset.run = String(at + text.length)
    }
  }
  projectedParagraphs.add(paragraph)
  if (composed) return true
  node.insertData(local, text)
  const sel = getSelection()!
  sel.collapse(node, local + text.length)
  revealCaret(root, sel.getRangeAt(0))
  return true
}
// Mirror a verified plain insertion in another read-only view. A link,
// annotation or different projection needs the regular parser instead.
export function projectReading(section: HTMLElement | undefined, source: string, op: Edit) {
  const { from: at, to, text } = op
  if (!section) return false
  const p = section.firstElementChild?.firstElementChild
  if (p?.classList.contains('wide') && p.firstElementChild instanceof HTMLTableElement) {
    const active = cellAt(getSelection()?.focusNode ?? null)
    if (!active) return false
    const { row, col } = cellIndex(active)
    const peer = p.firstElementChild.rows[row]?.cells[col]
    return !!peer && projectCell(peer, source, op)
  }
  if (at !== to) {
    if (text !== '' || to <= at || !p || p.tagName !== 'P' || p.childElementCount) return false
    const start = Number(section.dataset.from)
    const content = p.textContent!
    const end = start + content.length
    if (source.slice(start, end) !== content || (source[end] && source[end] !== '\n')) return false
    const a = textPoint(p, at - start)
    const b = textPoint(p, to - start)
    if (!a || !b || a.node !== b.node) return false
    const after = content.slice(0, at - start) + content.slice(to - start)
    if (!after.trim() || /^(?:\s|[.#*>+_~-]|\d+[.)])/.test(after) || /  |\t/.test(after)) return false
    if (content.length >= longRun && needsParts(after)) return false
    projectedParagraphs.add(p)
    a.node.deleteData(a.index, to - at)
    return true
  }
  if (!p || p.tagName !== 'P' || p.childElementCount) return false
  const start = Number(section.dataset.from)
  const content = p.textContent!
  const end = start + content.length
  if (source.slice(start, end) !== content || (source[end] && source[end] !== '\n')) return false
  const point = textPoint(p, at - start)
  if (!point || needsParts(point.node.data + text)) return false
  projectedParagraphs.add(p)
  point.node.insertData(point.index, text)
  return true
}
export function flushProjection() {
  if (projectionPending()) flushSync(flushPendingProjection)
}

type Context = {
  root: HTMLElement | null
  doc: { text: string }
  block: (node: Node) => Block | undefined
  offsets: () => number[]
  backwardSelection: () => boolean
  pairComposition: (from: number, to: number, data: string) => boolean
  commitComposition: (op: Edit) => boolean
  commit: (op: Edit, merge?: boolean) => void
  begin: (at: number, end?: number, outside?: boolean, afterBlock?: boolean) => void
  restoreSelection: () => void
  setCell: (cell: HTMLTableCellElement | null) => void
  table: (cell: HTMLTableCellElement, action: Command | string[][]) => void
  composing: React.MutableRefObject<boolean>
  refresh: (at: number, end: number, index: number, backward: boolean) => void
}

// Restrict edits to the editable part of a cell. A pasted TSV rectangle becomes one transaction.
export function cellInput(root: HTMLElement, from: number, to: number, text: string | string[][]) {
  const r = selected(root)
  if (!r) return
  const cell = cellAt(r.startContainer)
  if (!cell || cell !== cellAt(r.endContainer)) return
  const start = Number(cell.dataset.start)
  if (Array.isArray(text) || !Number.isFinite(start) || text.includes('\t')) {
    const rows = Array.isArray(text) ? text : tableRows(text)
    if (!Number.isFinite(start) || rows.length > 1 || rows[0].length > 1) return { cell, rows }
    text = rows[0][0]
  }
  if (from < start || to > Number(cell.dataset.limit)) return
  return { value: cellText(text) }
}

function update(c: Context, op: Edit, merge = false) {
  const target = cellInput(c.root!, op.from, op.to, op.text)
  if (target?.rows) return c.table(target.cell, target.rows)
  c.commit(target ? { ...op, text: target.value } : op, merge && (!target || cellPlain.test(op.text)))
}

const rowStart = (row: Element) =>
  Number(row.closest<HTMLElement>('section')!.dataset.from) + Number(row.getAttribute('data-run'))

export function nestedCodeInput(
  range: Range,
  source: string,
  from: number,
  to: number,
  paste?: string,
): Edit | undefined {
  const row = elementOf(range.startContainer)?.closest('.nestedCode [data-run]')
  if (!row || !row.closest('pre')?.contains(range.endContainer)) return
  const start = rowStart(row)
  const prefix = source.slice(source.lastIndexOf('\n', start - 1) + 1, start)
  const next = '\n' + prefix + (prefix.endsWith('>') ? ' ' : '')
  const text =
    paste === undefined ? next + source.slice(start, from).match(/^[ \t]*/)![0] : paste.replaceAll('\n', next)
  return { from, to, text }
}

// The visible edges share source offsets with the delimiters. Materialize
// a separate line only on input. A return by itself needs exactly one LF.
export function insertAtEdge(op: Edit, side: 'before' | 'after', indented: boolean): Edit {
  const after = side === 'after'
  if (op.text === '\n')
    return { ...op, text: !after && indented ? '\n\n' : '\n', caret: op.from + Number(after) }
  const lead = after ? '\n' : ''
  // An indented block cannot interrupt a paragraph.
  const tail = after ? '' : indented ? '\n\n' : '\n'
  return {
    ...op,
    text: lead + op.text + tail,
    caret: (op.caret ?? op.from + op.text.length) + lead.length,
    end: op.end === undefined ? undefined : op.end + lead.length,
  }
}

function edgeKey(c: Context, r: Range, block: Block, at: number, key: string) {
  const side = selectedBlockEdge(r)
  const back = key === 'ArrowLeft' || key === 'Backspace'
  const arrow = key.startsWith('Arrow')
  const dest = at + (back ? -1 : 1)
  if (side && block.objectLength) {
    const from = block.from,
      to = from + block.objectLength
    if (key === 'Enter') c.commit({ from: at, to: at, text: '\n' })
    else if (back === (side === 'after')) {
      if (arrow) c.begin(back ? from : to, undefined, true)
      else c.commit({ from, to, text: '', undoCaret: at })
    } else if (back ? at > 0 : at < c.doc.text.length) {
      const next = dest + (back ? -1 : 0)
      if (!arrow && (!c.doc.text[next] || c.doc.text[next] === '\n'))
        c.commit({ from: Math.min(at, dest), to: Math.max(at, dest), text: '', undoCaret: at })
      else c.begin(dest, undefined, true)
    } else if (arrow && !back) c.begin(at, at, false, true)
    return true
  }
  if (key === 'Enter') return false
  if (back && block.objectLength && elementOf(r.startContainer)?.closest('.afterBlock')) {
    c.begin(at, undefined, true)
    return true
  }
  // Crossing a physical newline stops on the outside of a neighbouring
  // block. Keep normal motion within the editable code and formula runs.
  if (back ? c.doc.text[dest] !== '\n' : c.doc.text[at] !== '\n') return false
  const section = elementOf(r.startContainer)?.closest('section')
  if (!section) return false
  const neighbour = adjacentSection(section, back)
  const near = back && dest >= block.from ? block : neighbour && c.block(neighbour)
  if (near?.objectLength && dest === near.from + (back ? near.objectLength : 0)) {
    const adjacent = c.doc.text[back ? at : at - 1]
    if (!arrow && (!adjacent || adjacent === '\n'))
      c.commit({ from: Math.min(at, dest), to: Math.max(at, dest), text: '', undoCaret: at })
    else c.begin(dest, undefined, true)
    return true
  }
  return false
}
function lastCell(c: Context, section: Element) {
  const cells = section.querySelectorAll<HTMLElement>('td[data-end],th[data-end]')
  if (!cells.length) return false
  c.begin(Number(cells[cells.length - 1].dataset.end))
  return true
}
function nav(c: Context, e: KeyboardEvent, cell: HTMLTableCellElement) {
  const { row, col } = cellIndex(cell)
  const table = cell.closest('table')!,
    width = table.rows[0].cells.length
  const [start, end] = c.offsets()
  const { key } = e
  if (key === 'Enter' && e.ctrlKey) {
    c.table(cell, '下方插入行')
    return true
  }
  const prev = key === 'ArrowLeft' && !e.shiftKey && start === end && start === Number(cell.dataset.start)
  const next = key === 'ArrowRight' && !e.shiftKey && start === end && start === Number(cell.dataset.end)
  const vertical = !e.shiftKey && (key === 'ArrowDown' || key === 'ArrowUp')
  if (!prev && !next && !vertical && key !== 'Enter' && key !== 'Tab') return false
  if (vertical && !e.ctrlKey && !e.metaKey && start === end) {
    // Let WebView retain the visual column on wrapped lines. Use content
    // bounds since a short cell can sit beside a much taller neighbor.
    const caret = getSelection()!.getRangeAt(0).getBoundingClientRect()
    const contents = document.createRange()
    contents.selectNodeContents(cell)
    const box = contents.getBoundingClientRect()
    const space = key === 'ArrowDown' ? box.bottom - caret.bottom : caret.top - box.top
    if (caret.height && space > caret.height * 0.75) return false
  }
  const d = vertical || key === 'Enter' ? width : 1
  const backwards = prev || key === 'ArrowUp' || e.shiftKey
  const index = row * width + col + (backwards ? -d : d)
  const dest = table.rows[Math.floor(index / width)]?.cells[index % width]
  if (dest) {
    if (dest.dataset.start) c.begin(Number(backwards ? dest.dataset.end : dest.dataset.start))
    else getSelection()?.collapse(dest, 0)
  } else if ((key === 'Tab' || key === 'Enter') && !backwards) {
    c.table(table.rows[row].cells[key === 'Tab' ? 0 : col], '下方插入行')
  } else {
    const b = c.block(cell)!
    if (backwards && b.from) c.begin(b.from - 1)
    else if (!backwards) {
      const after = table.closest('section')!.querySelector('.afterBlock [data-run]')?.firstChild
      if (after) getSelection()?.collapse(after, 0)
      else c.begin(c.doc.text[b.to] === '\n' ? b.to + 1 : b.to)
    }
  }
  return true
}
// A zero-width editing stop has two DOM edges but one source offset.
// Start native movement at the outgoing edge so WebView still controls
// wrapping, graphemes and extended selection direction.
function leaveStop(left: boolean, extend: boolean) {
  const selection = getSelection()!
  // Extending forward can leave focus on the empty row itself. Its
  // placeholder must not cost a second keystroke for one source newline.
  const focus = selection.focusNode
  const node =
    focus instanceof Element && focus.matches('.mdLine')
      ? focus.querySelector(':scope > .stop:only-child')?.firstChild
      : focus
  if (!(node instanceof Text)) return
  let stop = node
  if (!node.parentElement?.matches('.stop,.codeStop')) {
    // Shift-selection may end on the text node beside a blank row.
    if (selection.focusOffset !== (left ? 0 : node.length)) return
    const adjacent = left ? node.previousSibling : node.nextSibling
    if (!(
      adjacent instanceof Element &&
      adjacent.matches('.codeStop') &&
      adjacent.firstChild instanceof Text
    ))
      return
    stop = adjacent.firstChild
  }
  const edge = left ? 0 : stop.length
  if (node === stop && selection.focusOffset === edge) return
  if (extend) selection.extend(stop, edge)
  else selection.collapse(stop, edge)
}
function key(c: Context, e: KeyboardEvent) {
  if (e.defaultPrevented || c.composing.current || e.isComposing) return
  // End must be able to reach the closing delimiter before Enter splits
  // a list item. Reveal markers on explicit navigation, after landing.
  if (/^(Home|End|ArrowLeft|ArrowRight|ArrowUp|ArrowDown)$/.test(e.key)) {
    for (let el = elementOf(getSelection()?.focusNode ?? null); el && el !== c.root; el = el.parentElement)
      el.classList.remove('landed')
  }
  // Text insertion is handled by beforeinput. Do not resolve DOM ranges
  // and Markdown coordinates a second time on every printable keydown.
  if (
    e.altKey ||
    !['Enter', 'Tab', 'Backspace', 'Delete', 'ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(
      e.key,
    )
  )
    return
  const r = selected(c.root!)
  if (!r) return
  const el = elementOf(r.startContainer)
  const cell = cellAt(r.startContainer)
  const [from, to] = c.offsets()
  const block = c.block(r.startContainer)
  const code = !!el?.closest(literalSelector)
  if (
    block &&
    r.collapsed &&
    !cell &&
    !e.ctrlKey &&
    !e.metaKey &&
    !e.shiftKey &&
    ['ArrowLeft', 'ArrowRight', 'Backspace', 'Delete', 'Enter'].includes(e.key) &&
    edgeKey(c, r, block, from, e.key)
  ) {
    e.preventDefault()
    return
  }
  if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.shiftKey && code && r.collapsed) {
    const clear = eraseEmptyFence(c.doc.text, block, from, to)
    if (clear) {
      e.preventDefault()
      return c.commit(clear)
    }
  }
  if (
    r.collapsed &&
    from === to &&
    !e.shiftKey &&
    !e.altKey &&
    ['Backspace', 'Delete', 'ArrowLeft', 'ArrowRight'].includes(e.key)
  ) {
    const back = e.key === 'Backspace' || e.key === 'ArrowLeft'
    const photo = adjacentImage(r.startContainer, from, back)
    if (photo) {
      e.preventDefault()
      const a = Number(photo.dataset.start),
        b = Number(photo.dataset.end)
      if (e.key.startsWith('Arrow')) c.begin(back ? a : b)
      else c.commit({ from: a, to: b, text: '' })
      return
    }
  }
  if (cell && cell === cellAt(r.endContainer) && nav(c, e, cell)) {
    e.preventDefault()
  } else if (
    (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
    !e.ctrlKey &&
    !e.metaKey &&
    (r.collapsed || e.shiftKey)
  ) {
    leaveStop(e.key === 'ArrowLeft', e.shiftKey)
  } else if (e.key === 'Enter') {
    e.preventDefault()
    const nested = nestedCodeInput(r, c.doc.text, from, to)
    if (nested) return c.commit(nested)
    if (el?.closest('.afterBlock')) {
      c.commit({ from, to, text: c.doc.text.endsWith('\n') ? '\n' : '\n\n' })
      return
    }
    const fence = el?.closest('.mdFence')
    const first = fence?.closest('.codebox')?.querySelector('.nestedCode [data-run]')
    if (first) {
      if (!fence?.previousElementSibling) return c.begin(rowStart(first))
      const close = fence.querySelector('[data-run]')!
      const start = rowStart(close)
      const pos = start + close.textContent!.length
      const prefix = c.doc.text.slice(c.doc.text.lastIndexOf('\n', start - 1) + 1, start)
      return c.commit({ from: pos, to: pos, text: '\n' + prefix })
    }
    if (fence && fence.previousElementSibling) {
      const pos = block!.to - (c.doc.text[block!.to - 1] === '\n' ? 1 : 0)
      c.commit({ from: pos, to: pos, text: '\n\n' })
    } else if (fence?.nextElementSibling?.nextElementSibling?.matches('.mdFence')) {
      c.begin(c.doc.text.indexOf('\n', from) + 1)
    } else c.commit(enter(c.doc.text, from, to, e.shiftKey, code, block))
  }
}

const literalSelector = 'pre,.mdLiteral,.mdBlock'

function before(c: Context, e: InputEvent) {
  if (e.defaultPrevented || c.composing.current || e.isComposing || !e.cancelable) return
  e.preventDefault()
  let r = selected(c.root!)
  if (!r) {
    c.restoreSelection()
    r = selected(c.root!)
    if (!r) return
  }
  const [from, to] = c.offsets()
  const kind = e.inputType
  const cell = cellAt(r.startContainer)
  if (!cell && kind === 'insertText' && from === to && e.data?.endsWith(' ')) {
    const block = c.block(r.startContainer)
    const list = block && imageList(c.doc.text, from, e.data, block)
    if (list) return c.commit(list)
  }
  if (cell !== cellAt(r.endContainer)) {
    toast('跨单元格修改请使用表格工具')
    return
  }
  if (kind.startsWith('delete')) {
    if (from !== to) {
      const start =
        !cell && !elementOf(r.startContainer)?.closest(literalSelector)
          ? expandBlockPrefix(
              c.doc.text,
              from,
              to,
              elementOf(r.startContainer)?.closest('section') !==
                elementOf(r.endContainer)?.closest('section'),
            )
          : from
      return update(c, { from: start, to, text: '' })
    }
    const back = kind.endsWith('Backward')
    const marker = elementOf(r.startContainer)?.closest('.mdFence [data-run]')
    if (
      marker &&
      (back ? from === rowStart(marker) : c.doc.text[from] === '\n') &&
      marker.closest('.codebox')?.querySelector('.nestedCode')
    )
      return
    // Only the visible newline may join adjacent code rows. Never erase
    // one character of a hidden quote or indent, or touch a fence line.
    const row = elementOf(r.startContainer)?.closest('.nestedCode [data-run]')
    if (row && (back ? from === rowStart(row) : c.doc.text[from] === '\n')) {
      const next = back ? row.previousElementSibling : row.nextElementSibling
      if (!next) return
      const a = back ? c.doc.text.lastIndexOf('\n', from - 1) : from
      return c.commit({ from: a, to: back ? from : rowStart(next), text: '', undoCaret: from })
    }
    const object = selectedBlockEdge(r) && c.block(r.startContainer)
    if (object && edgeKey(c, r, object, from, back ? 'Backspace' : 'Delete')) return
    if (kind === 'deleteContentBackward' && elementOf(r.startContainer)?.closest(literalSelector)) {
      const clear = eraseEmptyFence(c.doc.text, c.block(r.startContainer), from, to)
      if (clear) return c.commit(clear)
    }
    if (cell && (back ? from <= Number(cell.dataset.start) : from >= Number(cell.dataset.end))) return
    if (elementOf(r.startContainer)?.closest('.emptyFence')) {
      c.begin(back ? from - 1 : from + 1)
      return
    }
    const tail = back && elementOf(r.startContainer)?.closest('.afterBlock')
    if (tail) {
      // Move back into the last editable cell or onto the closing delimiter.
      // There is no real blank line here to delete.
      const block = tail.closest('section')!
      if (lastCell(c, block)) return
      if (tail.previousElementSibling?.matches('.blockEdge')) c.begin(from, undefined, true)
      else {
        const runs = tail.previousElementSibling?.querySelectorAll<HTMLElement>('[data-run]')
        const last = runs?.[runs.length - 1]
        if (last) c.begin(Number(block.dataset.from) + Number(last.dataset.run) + last.textContent!.length)
      }
      return
    }
    const literal = !!elementOf(r.startContainer)?.closest(literalSelector)
    if ((kind === 'deleteContentBackward' || kind === 'deleteContentForward') && !cell && !literal) {
      const block = c.block(r.startContainer)
      const join = block?.items && listErase(c.doc.text, from, block, back)
      if (join) return c.commit(join)
      if (elementOf(r.startContainer)?.closest('blockquote')) {
        const edit = quoteErase(c.doc.text, from, back, block)
        if (edit) return c.commit(edit)
      }
    }
    const pipe = cell && !back && c.doc.text.startsWith('\\|', from)
    const cut = erase(c.doc.text, pipe ? from + 1 : from, back, literal)
    if (cell && cut.from > 0 && c.doc.text.startsWith('\\|', cut.from - 1)) cut.from--
    // Cross the required table separator without appending the following
    // paragraph to its last row. Extra blank rows are still removable.
    const block = c.block(r.startContainer)
    const text = c.doc.text
    if (!cell && text[cut.from] === '\n' && cut.to < text.length) {
      const section = elementOf(r.startContainer)?.closest('section')
      const owner = block?.type === 'table_open' ? section : section && adjacentSection(section, true)
      const table = owner && c.block(owner)
      const rowEnd = table?.to === cut.from + 1
      const next = cut.to + Number(rowEnd && text[cut.to] === '\n')
      if (
        owner &&
        table?.type === 'table_open' &&
        (rowEnd || tableGap(text, table, cut.from)) &&
        next < text.length &&
        text[next] !== '\n'
      ) {
        if (back) lastCell(c, owner)
        else c.begin(cut.to)
        return
      }
    }
    // In the projected editor the physical line breaks around the body
    // delimit the language and closing marker. Only an explicit selection
    // or a source edit may remove them, including for word/line deletion.
    const body = block?.type === 'fence' && fenceBody(c.doc.text, block.from, block.to)
    const crossesFence = (a: number, b: number) =>
      body &&
      ((a < body.h.body && b >= body.h.body) ||
        (body.closed && !body.adjacent && a <= body.limit && b > body.limit))
    const affected = e.getTargetRanges()[0]
    if (affected && kind !== 'deleteContentBackward' && kind !== 'deleteContentForward') {
      const a = runOffset(affected.startContainer, affected.startOffset)
      const b = runOffset(affected.endContainer, affected.endOffset)
      if (
        a !== undefined &&
        b !== undefined &&
        b > a &&
        (!cell || (a >= Number(cell.dataset.start) && b <= Number(cell.dataset.end)))
      ) {
        if (crossesFence(a, b)) return
        return update(c, { from: a, to: b, text: '' })
      }
    }
    if (crossesFence(cut.from, cut.to)) return
    const line = c.doc.text.slice(from ? c.doc.text.lastIndexOf('\n', from - 1) + 1 : 0, from)
    if (
      back &&
      !cell &&
      !literal &&
      /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s+|#{1,6}\s+)$/.test(line)
    )
      cut.from = from - line.length
    const photo = adjacentImage(r.startContainer, from, back)
    if (photo) return c.commit({ from: Number(photo.dataset.start), to: Number(photo.dataset.end), text: '' })
    c.commit({ ...cut, undoCaret: from }, true)
  } else if (kind === 'insertParagraph' || kind === 'insertLineBreak')
    c.commit(
      nestedCodeInput(r, c.doc.text, from, to) ??
        enter(
          c.doc.text,
          from,
          to,
          kind === 'insertLineBreak',
          !!elementOf(r.startContainer)?.closest(literalSelector),
          c.block(r.startContainer),
        ),
    )
  else if (kind === 'insertText' || kind === 'insertReplacementText')
    update(c, { from, to, text: e.data ?? e.dataTransfer?.getData('text/plain') ?? '' }, from === to)
}

export function useLive(
  live: boolean,
  ref: React.RefObject<HTMLDivElement | null>,
  context: Omit<Context, 'root'>,
) {
  const now = useRef<Context>({ ...context, root: null })
  useLayoutEffect(() => {
    now.current = { ...context, root: ref.current }
  })
  useLayoutEffect(() => {
    const root = ref.current
    if (!live || !root) return
    let composing: { from: number; to: number; value: string; index: number; backward: boolean } | undefined
    const modifiers = new Set(['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'NumLock', 'ScrollLock'])
    const down = (e: KeyboardEvent) => {
      if ((e.target as Element).closest('button,.zoomGrip')) return
      if (
        document.activeElement === root &&
        !selected(root) &&
        !e.defaultPrevented &&
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        !modifiers.has(e.key) &&
        !now.current.composing.current &&
        !e.isComposing
      )
        now.current.restoreSelection()
      key(now.current, e)
    }
    const boundaries = ['pointerdown', 'paste', 'cut', 'drop', 'contextmenu', 'wheel', 'blur']
    const prepare = (e: KeyboardEvent) => {
      if (!projectionPending() || modifiers.has(e.key)) return
      if (
        !e.ctrlKey &&
        !e.altKey &&
        !e.metaKey &&
        (e.key === 'Backspace' || e.key === 'Delete' || (e.key.length === 1 && cellPlain.test(e.key)))
      ) {
        if (continuingCell()) return
        if (e.key === 'Backspace' || e.key === 'Delete') {
          const r = selected(root)
          const run = r?.startContainer instanceof Text ? r.startContainer.parentElement : null
          if (r && isInlineRun(run)) return
        }
      }
      if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || !simple.test(e.key)) flushProjection()
    }
    const input = (event: Event) => {
      const e = event as InputEvent
      if (
        projectionPending() &&
        (e.inputType !== 'insertText' || !simple.test(e.data ?? '')) &&
        !(
          (continuingCell() ||
            (selected(root)?.startContainer instanceof Text &&
              isInlineRun(selected(root)!.startContainer.parentElement))) &&
          (e.inputType === 'insertText' || /^deleteContent(Backward|Forward)$/.test(e.inputType))
        )
      )
        flushProjection()
      before(now.current, e)
    }
    const watch = () => {
      if (now.current.composing.current) return
      const range = selected(root)
      showObjectEdge(root, range)
      if (!range) return
      const node = range.endContainer
      if (range.collapsed) expose(root, node)
      now.current.setCell(range.collapsed ? (cellAt(node) ?? null) : null)
    }
    const start = () => {
      flushProjection()
      const c = now.current
      const [from, to] = c.offsets()
      // Keep native IME preedit inside a single text run, including replacement
      // of a selection that crosses multiple React-managed sections.
      const range = selected(root)
      const index = Number(elementOf(range?.startContainer ?? null)?.closest('section')?.dataset.block ?? -1)
      const session = { from, to, index, value: c.doc.text, backward: c.backwardSelection() }
      composing = session
      if (range && !range.collapsed && range.startContainer !== range.endContainer) c.begin(from)
      if (composing === session) c.composing.current = true
    }
    const end = (e: CompositionEvent) => {
      const c = now.current
      c.composing.current = false
      if (!composing) return
      const { from, to, value, index, backward } = composing
      composing = undefined
      // Let the platform own the preedit range. Only commit the final conversion.
      // Reuse an exact plain conversion. Chromium may have changed other
      // nodes on replacement or cancellation, even with identical HTML.
      // Repair the original section in every other case.
      const changed = e.data && value.slice(from, to) !== e.data
      const op = { from, to, text: e.data, undoEnd: to, undoBackward: backward }
      if (value === c.doc.text && changed && c.commitComposition(op)) return
      c.refresh(from, to, index, backward)
      if (value !== c.doc.text) {
        return toast('输入期间文档发生变化，请重新输入')
      }
      if (changed && !c.pairComposition(from, to, e.data)) update(c, op)
    }
    const onBlur = () => {
      if (!composing && !now.current.composing.current) return
      const session = composing
      if (!session) {
        now.current.composing.current = false
        return
      }
      // Chromium/WebView2 can fire blur before a committing compositionend.
      // Only discard and repair the section if no compositionend consumes it.
      window.setTimeout(() => {
        if (composing !== session) return
        composing = undefined
        const c = now.current
        c.composing.current = false
        c.refresh(session.from, session.to, session.index, session.backward)
      }, 0)
    }
    window.addEventListener('keydown', prepare, true)
    for (const type of boundaries)
      window.addEventListener(type, flushProjection, { capture: true, passive: true })
    root.addEventListener('keydown', down)
    root.addEventListener('beforeinput', input)
    root.addEventListener('compositionstart', start)
    root.addEventListener('compositionend', end)
    root.addEventListener('blur', onBlur)
    document.addEventListener('selectionchange', watch)
    return () => {
      now.current.composing.current = false
      window.removeEventListener('keydown', prepare, true)
      for (const type of boundaries) window.removeEventListener(type, flushProjection, true)
      root.removeEventListener('keydown', down)
      root.removeEventListener('beforeinput', input)
      root.removeEventListener('compositionstart', start)
      root.removeEventListener('compositionend', end)
      root.removeEventListener('blur', onBlur)
      document.removeEventListener('selectionchange', watch)
    }
  }, [live, ref])
}
