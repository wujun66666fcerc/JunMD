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
  revealCaret,
} from './cursor'
import { cellText, type Command } from './table'
import { enter, erase, listErase, quoteErase, type Edit } from './writing'
import { emit, projectionPending, toast } from './store'
import { flushSync } from 'react-dom'

// An ordinary insertion changes neither the start of this paragraph nor
// any Markdown delimiters. A later action can use other sections, so refresh
// their offsets before the browser moves focus, selection or starts an IME.
const simple = /^[\p{L}\p{N}\p{M}\u3000-\u303f，。；：！？、 ]+$/u
export function projectTyping(
  root: HTMLElement,
  source: string,
  from: number,
  text: string,
  composed: boolean,
  projected: WeakSet<Element>,
) {
  if (!simple.test(text)) return false
  const r = selected(root)
  const node = r?.startContainer
  if (!r?.collapsed || !(node instanceof Text)) return false
  const run = node.parentElement
  if (!run?.matches('p > [data-run="0"]:only-child') || run.childNodes.length !== 1) return false
  const start = Number(run.closest('section')?.dataset.from)
  const offset = from - start
  const length = node.length - (composed ? text.length : 0)
  if (
    !Number.isInteger(start) ||
    offset < 0 ||
    offset > length ||
    r.startOffset !== offset + (composed ? text.length : 0)
  )
    return false
  const line = source.slice(start, start + length)
  // A single literal paragraph only. Never infer source from rendered text.
  if (
    (source[start + length] && source[start + length] !== '\n') ||
    !line.trim() ||
    (!offset && text.startsWith(' ')) ||
    /^(?:\s|[.#*>+_~-]|\d+[.)])/.test(line)
  )
    return false
  if (composed) {
    // Native IME has already inserted the final conversion. Only reuse the
    // existing node if the entire run matches the expected source edit.
    if (node.data !== line.slice(0, offset) + text + line.slice(offset)) return false
    projected.add(run.parentElement!)
    return true
  }
  if (node.data !== line) return false
  projected.add(run.parentElement!)
  node.insertData(offset, text)
  const sel = getSelection()!
  sel.collapse(node, offset + text.length)
  revealCaret(root, sel.getRangeAt(0))
  return true
}
export function flushProjection() {
  if (projectionPending()) flushSync(emit)
}

type Context = {
  root: HTMLElement | null
  doc: { text: string }
  block: (node: Node) => Block | undefined
  offsets: () => number[]
  pairComposition: (from: number, to: number, data: string) => boolean
  commitComposition: (from: number, text: string) => boolean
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
    if (el?.closest('.afterBlock')) {
      c.commit({ from, to, text: c.doc.text.endsWith('\n') ? '\n' : '\n\n' })
      return
    }
    const fence = el?.closest('.mdFence')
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
      const join = block?.items && listErase(c.doc.text, from, block, back)
      if (join) return c.commit(join)
      if (elementOf(r.startContainer)?.closest('blockquote')) {
        const edit = quoteErase(c.doc.text, from, back, block)
        if (edit) return c.commit(edit)
      }
    }
    const cut = erase(c.doc.text, from, back, literal)
    // In the projected editor the physical line breaks around the body
    // delimit the language and closing marker. Only an explicit selection
    // or a source edit may remove them, including for word/line deletion.
    const block = c.block(r.startContainer)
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
        return update(c, a, b, '', false)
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
    if (back && cell && c.doc.text.slice(from - 2, from) === '\\|') cut.from--
    const photo = adjacentImage(r.startContainer, from, back)
    if (photo) return c.commit({ from: Number(photo.dataset.start), to: Number(photo.dataset.end), text: '' })
    c.commit({ ...cut, undoCaret: from }, true)
  } else if (kind === 'insertParagraph' || kind === 'insertLineBreak')
    c.commit(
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
    const boundaries = ['pointerdown', 'paste', 'cut', 'drop', 'contextmenu', 'wheel', 'blur']
    const prepare = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.altKey || e.metaKey || e.key.length !== 1 || !simple.test(e.key)) flushProjection()
    }
    const input = (event: Event) => {
      const e = event as InputEvent
      if (e.inputType !== 'insertText' || !simple.test(e.data ?? '')) flushProjection()
      before(now.current, e)
    }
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
      flushProjection()
      const c = now.current
      const [from, to] = c.offsets()
      // Keep native IME preedit inside a single text run, including replacement
      // of a selection that crosses multiple React-managed sections.
      const range = selected(root)
      const index = Number(elementOf(range?.startContainer ?? null)?.closest('section')?.dataset.block ?? -1)
      composing = { from, to, index, value: c.doc.text }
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
      // Reuse an exact plain conversion. Chromium may have changed other
      // nodes on replacement or cancellation, even with identical HTML.
      // Repair the original section in every other case.
      if (value === c.doc.text && from === to && e.data && c.commitComposition(from, e.data)) return
      c.refresh(from, to, index)
      if (value !== c.doc.text) {
        return toast('输入期间文档发生变化，请重新输入')
      }
      if (e.data && value.slice(from, to) !== e.data && !c.pairComposition(from, to, e.data))
        update(c, from, to, e.data, false)
    }
    window.addEventListener('keydown', prepare, true)
    for (const type of boundaries) window.addEventListener(type, flushProjection, true)
    root.addEventListener('keydown', down)
    root.addEventListener('beforeinput', input)
    root.addEventListener('compositionstart', start)
    root.addEventListener('compositionend', end)
    document.addEventListener('selectionchange', watch)
    return () => {
      now.current.composing.current = false
      window.removeEventListener('keydown', prepare, true)
      for (const type of boundaries) window.removeEventListener(type, flushProjection, true)
      root.removeEventListener('keydown', down)
      root.removeEventListener('beforeinput', input)
      root.removeEventListener('compositionstart', start)
      root.removeEventListener('compositionend', end)
      document.removeEventListener('selectionchange', watch)
    }
  }, [live, ref])
}
