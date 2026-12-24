import { useLayoutEffect, useRef } from 'react'
import type { Block } from './markdown'
import { eraseEmptyFence, fenceBody } from './codeLanguage'
import {
  cellAt,
  cellIndex,
  elementOf,
  expose,
  adjacentImage,
  showImageEdge,
  selected,
  runOffset,
} from './cursor'
import { cellText, type Command } from './table'
import { enter, erase, listErase, quoteErase, type Edit } from './writing'
import { toast } from './store'

type Context = {
  root: HTMLElement | null
  value: string
  block: (node: Node) => Block | undefined
  offsets: () => number[]
  pairComposition: (from: number, to: number, data: string) => boolean
  commit: (op: Edit, merge?: boolean) => void
  begin: (at: number, end?: number) => void
  setCell: (cell: HTMLTableCellElement | null) => void
  table: (cell: HTMLTableCellElement, action: Command | string[][]) => void
  composing: React.MutableRefObject<boolean>
  refresh: (at: number, end: number, index: number) => void
}

// Restrict edits to the editable part of a cell. A pasted TSV rectangle becomes one transaction.
export function cellInput(root: HTMLElement, from: number, to: number, text: string) {
  const r = selected(root)
  if (!r) return
  const cell = cellAt(r.startContainer)
  if (!cell || cell !== cellAt(r.endContainer)) return
  const start = Number(cell.dataset.start)
  if (!Number.isFinite(start) || text.includes('\t')) {
    const rows = text
      .replace(/\r?\n$/, '')
      .split(/\r?\n/)
      .map((row) => row.split('\t'))
    return { cell, rows }
  }
  if (from < start || to > Number(cell.dataset.limit)) return
  return { value: cellText(text) }
}

function update(c: Context, from: number, to: number, text: string, merge: boolean) {
  const el = c.root!
  const target = cellInput(el, from, to, text)
  if (target?.rows) return c.table(target.cell, target.rows)
  c.commit({ from, to, text: target?.value ?? text }, merge)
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
      else c.begin(c.value[b.to] === '\n' ? b.to + 1 : b.to)
    }
  }
  return true
}
// A zero-width editing stop has two DOM edges but one source offset.
// Start native movement at the outgoing edge so WebView still controls
// wrapping, graphemes and extended selection direction.
function leaveStop(left: boolean, extend: boolean) {
  const selection = getSelection()!
  const node = selection.focusNode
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
  if (e.key === 'Backspace' && !e.ctrlKey && !e.metaKey && !e.shiftKey && code && r.collapsed) {
    const clear = eraseEmptyFence(c.value, block, from, to)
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
    if (el?.closest('.afterBlock')) {
      c.commit({ from, to, text: c.value.endsWith('\n') ? '\n' : '\n\n' })
      return
    }
    const fence = el?.closest('.mdFence')
    if (fence && fence.previousElementSibling) {
      const pos = block!.to - (c.value[block!.to - 1] === '\n' ? 1 : 0)
      c.commit({ from: pos, to: pos, text: '\n\n' })
    } else if (fence?.nextElementSibling?.nextElementSibling?.matches('.mdFence')) {
      c.begin(c.value.indexOf('\n', from) + 1)
    } else c.commit(enter(c.value, from, to, e.shiftKey, code, block))
  }
}

const literalSelector = 'pre,.mdLiteral,.mdBlock'

function before(c: Context, e: InputEvent) {
  if (e.defaultPrevented || c.composing.current || e.isComposing || !e.cancelable) return
  e.preventDefault()
  const r = selected(c.root!)
  if (!r) return
  const [from, to] = c.offsets()
  const kind = e.inputType
  const cell = cellAt(r.startContainer)
  if (cell && cell !== cellAt(r.endContainer) && from !== 0) {
    toast('跨单元格修改请使用表格工具')
    return
  }
  if (kind.startsWith('delete')) {
    if (from !== to) return update(c, from, to, '', false)
    const back = kind.endsWith('Backward')
    if (kind === 'deleteContentBackward' && elementOf(r.startContainer)?.closest(literalSelector)) {
      const clear = eraseEmptyFence(c.value, c.block(r.startContainer), from, to)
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
      const cells = block.querySelectorAll<HTMLElement>('td[data-end],th[data-end]')
      if (cells.length) c.begin(Number(cells[cells.length - 1].dataset.end))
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
      const join = block?.items && listErase(c.value, from, block, back)
      if (join) return c.commit(join)
      if (elementOf(r.startContainer)?.closest('blockquote')) {
        const edit = quoteErase(c.value, from, back, block)
        if (edit) return c.commit(edit)
      }
    }
    const cut = erase(c.value, from, back, literal)
    // In the projected editor the physical line breaks around the body
    // delimit the language and closing marker. Only an explicit selection
    // or a source edit may remove them, including for word/line deletion.
    const block = c.block(r.startContainer)
    const body = block?.type === 'fence' && fenceBody(c.value, block.from, block.to)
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
        return update(c, a, b, '', false)
      }
    }
    if (crossesFence(cut.from, cut.to)) return
    const line = c.value.slice(from ? c.value.lastIndexOf('\n', from - 1) + 1 : 0, from)
    if (
      back &&
      !cell &&
      !literal &&
      /^\s*(?:(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+)?|>\s+|#{1,6}\s+)$/.test(line)
    )
      cut.from = from - line.length
    if (back && cell && c.value.slice(from - 2, from) === '\\|') cut.from--
    const photo = adjacentImage(r.startContainer, from, back)
    if (photo) return c.commit({ from: Number(photo.dataset.start), to: Number(photo.dataset.end), text: '' })
    c.commit({ ...cut, undoCaret: from }, true)
  } else if (kind === 'insertParagraph' || kind === 'insertLineBreak')
    c.commit(
      enter(
        c.value,
        from,
        to,
        kind === 'insertLineBreak',
        !!elementOf(r.startContainer)?.closest(literalSelector),
        c.block(r.startContainer),
      ),
    )
  else if (kind === 'insertText' || kind === 'insertReplacementText')
    update(c, from, to, e.data ?? e.dataTransfer?.getData('text/plain') ?? '', !cell && from === to)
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
    let composing: { from: number; to: number; value: string; index: number } | undefined
    const down = (e: KeyboardEvent) => {
      if (!(e.target as Element).closest('button,.zoomGrip')) key(now.current, e)
    }
    const input = (e: Event) => before(now.current, e as InputEvent)
    const watch = () => {
      if (now.current.composing.current) return
      const range = selected(root)
      showImageEdge(root, range)
      if (!range) return
      const node = range.endContainer
      if (range.collapsed) expose(root, node)
      now.current.setCell(range.collapsed ? (cellAt(node) ?? null) : null)
    }
    const start = () => {
      const c = now.current
      const [from, to] = c.offsets()
      // Keep native IME preedit inside a single text run, including replacement
      // of a selection that crosses multiple React-managed sections.
      const range = selected(root)
      const index = Number(elementOf(range?.startContainer ?? null)?.closest('section')?.dataset.block ?? -1)
      composing = { from, to, index, value: c.value }
      if (range && !range.collapsed && range.startContainer !== range.endContainer) c.begin(from)
      c.composing.current = true
    }
    const end = (e: CompositionEvent) => {
      const c = now.current
      c.composing.current = false
      if (!composing) return
      const { from, to, value, index } = composing
      composing = undefined
      // Let the platform own the preedit range. Only commit the final conversion.
      // Chromium mutates the preedit DOM even when the final text moves
      // into a new section. Invalidate the original projection on commit,
      // replacement and cancellation, including identical old/new HTML.
      c.refresh(from, to, index)
      if (value !== c.value) {
        return toast('输入期间文档发生变化，请重新输入')
      }
      if (e.data && value.slice(from, to) !== e.data && !c.pairComposition(from, to, e.data))
        update(c, from, to, e.data, false)
    }
    root.addEventListener('keydown', down)
    root.addEventListener('beforeinput', input)
    root.addEventListener('compositionstart', start)
    root.addEventListener('compositionend', end)
    document.addEventListener('selectionchange', watch)
    return () => {
      now.current.composing.current = false
      root.removeEventListener('keydown', down)
      root.removeEventListener('beforeinput', input)
      root.removeEventListener('compositionstart', start)
      root.removeEventListener('compositionend', end)
      document.removeEventListener('selectionchange', watch)
    }
  }, [live, ref])
}
