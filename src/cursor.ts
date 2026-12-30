export type Point = { node: Node; offset: number }
// Only top-level source blocks belong to the index. Rendered footnotes
// can contain other sections, and the paper's direct children are groups.
export function paperBlocks(paper: Element) {
  return paper.getElementsByClassName('paperBlock')
}
// Rendering groups are invisible to editing and navigation.
export function adjacentSection(section: Element, back: boolean) {
  const group = section.parentElement
  return back
    ? (section.previousElementSibling ?? group?.previousElementSibling?.lastElementChild)
    : (section.nextElementSibling ?? group?.nextElementSibling?.firstElementChild)
}
export function elementOf(node: Node | null) {
  return node instanceof Element ? node : node?.parentElement
}
export function runLength(run: HTMLElement) {
  if (run.classList.contains('stop')) return 0
  return run.dataset.codeLength !== undefined ? Number(run.dataset.codeLength) : run.textContent!.length
}
export function runOffset(node: Node, offset: number) {
  const el = elementOf(node)
  const section = el?.closest<HTMLElement>('section[data-from]')
  if (!el || !section) return
  const base = Number(section.dataset.from)
  const run = el.closest<HTMLElement>('[data-run]')
  // A literal newline between nested rows has no enclosing run.
  // Its far edge belongs after the next row's quote/list prefix.
  if (!run && node instanceof Text && offset && node.data === '\n' && el.matches('pre.nestedCode > code')) {
    const next = node.nextElementSibling
    if (next instanceof HTMLElement && next.dataset.run !== undefined) return base + Number(next.dataset.run)
  }
  if (run) {
    // A visible table pipe has a hidden backslash. Its left edge is
    // before both source characters, including at the start of a cell.
    if (offset === 0 && run.previousElementSibling?.classList.contains('cellEscape'))
      return base + Number(run.dataset.run) - 1
    if (
      node instanceof Text &&
      run.firstChild === node &&
      !run.classList.contains('stop') &&
      run.dataset.codeLength === undefined
    )
      return base + Number(run.dataset.run) + offset
    const r = document.createRange()
    r.selectNodeContents(run)
    r.setEnd(node, offset)
    let count = run.classList.contains('stop') ? 0 : r.toString().length
    if (run.dataset.codeLength !== undefined) {
      for (const anchor of run.querySelectorAll('.codeStop')) {
        if (r.comparePoint(anchor.firstChild!, 1) > 0) break
        count--
      }
    }
    return base + Number(run.dataset.run) + count
  }
  // WebView ends a selection on either edge of a non-editable result.
  // Its hidden source precedes BOTH edges in DOM order. Counting the
  // preceding runs would therefore include even an unselected object.
  if (node === el && el.matches('.result,.expression:not(.expose)')) {
    const expression = el.closest('.expression')!
    const notation = expression.firstElementChild as HTMLElement
    const after = el === expression ? offset === el.childNodes.length : offset > 0
    return base + Number(notation.dataset.run) + (after ? runLength(notation) : 0)
  }
  if (node === el && el.matches('.photo[data-start]')) {
    return Number(el.getAttribute(offset ? 'data-end' : 'data-start'))
  }
  const scope = el.closest('td,th,p,h1,h2,h3,h4,h5,h6,li,pre,.mdLine,.mdBlock,section')
  if (!scope) return
  const range = document.createRange()
  range.setStart(node, offset)
  range.collapse(true)
  let last: number | undefined
  for (const v of scope.querySelectorAll<HTMLElement>('[data-run]')) {
    if (v.classList.contains('pad') && !v.classList.contains('expose')) continue
    const start = base + Number(v.dataset.run)
    if (range.comparePoint(v, 0) > 0) return last ?? start
    last = start + runLength(v)
  }
  return last
}
function leaf(el: HTMLElement, n: number): Point {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  let text: Node | null
  while ((text = walker.nextNode())) {
    if (text.parentElement?.classList.contains('codeStop')) {
      if (!n) return { node: text, offset: 0 }
      continue
    }
    if (n <= text.textContent!.length) {
      // A highlighter may put the first token of the next row in a new
      // span. Only that token (or its blank-row stop) has a caret box.
      if (n === text.textContent!.length && text.textContent!.endsWith('\n')) {
        const next = walker.nextNode()
        if (next) return { node: next, offset: 0 }
      }
      return { node: text, offset: n }
    }
    n -= text.textContent!.length
  }
  return { node: el, offset: el.childNodes.length }
}
// A cell owns the run at either edge, including any authored trailing
// spaces. Narrow the search only for unambiguous top-level table hits.
function runScope(section: HTMLElement, at: number) {
  const table = section.firstElementChild?.firstElementChild?.firstElementChild
  if (!(table instanceof HTMLTableElement)) return section
  const rows = table.rows
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    const start = Number(rows[mid].cells[0]?.dataset.start)
    if (!Number.isFinite(start)) return section
    if (start <= at) lo = mid + 1
    else hi = mid
  }
  if (lo)
    for (const cell of rows[lo - 1].cells) {
      if (Number(cell.dataset.start) <= at && at <= Number(cell.dataset.limit) && cell.firstChild) return cell
    }
  return section
}
export function pointAt(
  section: HTMLElement,
  at: number,
  { moved, outside }: { moved?: boolean; outside?: boolean } = {},
): Point {
  const off = at - Number(section.dataset.from)
  const spans = runScope(section, at).querySelectorAll<HTMLElement>('[data-run]')
  let best: HTMLElement | undefined,
    dist = Infinity,
    index = 0
  if (outside) {
    const edge = section.querySelector('.blockEdge[data-run="' + off + '"]')
    if (edge?.firstChild) return { node: edge.firstChild, offset: 0 }
  }
  for (const span of spans) {
    if (span.classList.contains('blockEdge')) continue
    // The start of a nested item includes an invisible indent and marker.
    // The previous formula's closing delimiter can be closer than the
    // first editable character. A drop must not open that formula.
    if (moved && span.matches('.mdBlock .expression > .notation')) continue
    const start = Number(span.dataset.run)
    if (span.classList.contains('cellEscape')) {
      const pipe = span.nextElementSibling?.firstChild
      if (start === off && pipe) return { node: pipe, offset: 0 }
      continue
    }
    const stop = span.classList.contains('stop')
    const size = runLength(span)
    const local = Math.max(0, Math.min(off - start, size))
    // The end of a delimiter and the virtual line after it can represent
    // the same source offset. Normal edits stay on the literal delimiter.
    const penalty = stop
      ? span.closest('.emptyFence')
        ? 0
        : span.parentElement?.classList.contains('afterBlock')
          ? 0.3
          : 0.1
      : span.matches('.notation,.pad,.headingPrefix')
        ? 0.2
        : 0
    const score = Math.abs(start + local - off) + penalty
    if (score < dist) {
      best = span
      dist = score
      index = local
    }
    if (!dist || start > off) break
  }
  // Removing text beside a projected block must not start editing the
  // hidden notation. Keep the DOM caret outside the expression.
  const object = outside && best?.closest('.mdBlock')
  if (object && (index === 0 || index === runLength(best!)))
    return { node: object, offset: index ? object.childNodes.length : 0 }
  return best ? leaf(best, index) : { node: section, offset: 0 }
}
export function adjacentImage(node: Node, at: number, back: boolean) {
  const scope = elementOf(node)?.closest('p,li,td,th,section')
  return scope?.querySelector<HTMLElement>('.photo[data-' + (back ? 'end' : 'start') + '="' + at + '"]')
}
export function selectedBlockEdge(range?: Range) {
  if (!range?.collapsed) return
  const edge = elementOf(range.startContainer)?.closest('.blockEdge')
  if (edge) return edge.classList.contains('before') ? 'before' : 'after'
}
const edges = new WeakMap<HTMLElement, HTMLElement>()
export function showObjectEdge(root: HTMLElement, range?: Range) {
  const old = edges.get(root)
  const side = selectedBlockEdge(range)
  const at = range?.collapsed && !side ? runOffset(range.startContainer, range.startOffset) : undefined
  const object = side
    ? elementOf(range!.startContainer)
        ?.closest('section')
        ?.querySelector<HTMLElement>('.codebox,.formula,.diagramBlock')
    : at !== undefined &&
      (adjacentImage(range!.startContainer, at, true) ?? adjacentImage(range!.startContainer, at, false))
  if (old && old !== object) {
    old.classList.remove('edgeBefore', 'edgeAfter')
    old.style.removeProperty('--edge-top')
  }
  if (object) {
    edges.set(root, object)
    const after = side ? side === 'after' : Number(object.dataset.end) === at
    object.classList.toggle('edgeAfter', after)
    object.classList.toggle('edgeBefore', !after)
    if (side) {
      // The middle of a long listing may be several screens away. Keep
      // the glyph on the visible part and leave the clicked row in view.
      const box = object.getBoundingClientRect(),
        view = root.parentElement!.getBoundingClientRect()
      const top = Math.max(box.top, view.top),
        bottom = Math.min(box.bottom, view.bottom)
      if (top < bottom) object.style.setProperty('--edge-top', (top + bottom) / 2 - box.top + 'px')
    }
  } else edges.delete(root)
  root.classList.toggle('atObject', !!object)
}
const exposed = new WeakMap<HTMLElement, Element[]>()
export function expose(root: HTMLElement, node: Node | null) {
  const match = '.pad,.listSuffix,strong,em,s,a,:not(pre)>code,.expression,h1,h2,h3,h4,h5,h6'
  const active: Element[] = []
  let el = elementOf(node)
  while (el && el !== root && root.contains(el)) {
    if (el.matches(match)) active.push(el)
    el = el.parentElement
  }
  for (const old of exposed.get(root) ?? [])
    if (!active.includes(old)) old.classList.remove('expose', 'landed')
  active.forEach((el) => el.classList.add('expose'))
  exposed.set(root, active)
}
export function setLiveRange(
  root: HTMLElement,
  from: Point,
  to = from,
  scroll = true,
  landing = false,
  rowY?: number,
) {
  expose(root, to.node)
  // Revealing inline delimiters on entry can push the clicked word onto
  // the next line. Keep its reading width until the user edits or leaves it.
  if (landing)
    for (const el of exposed.get(root) ?? []) if (el.matches('strong,em,s,a,code')) el.classList.add('landed')
  const sel = getSelection()!
  const sameFocus = document.activeElement === root
  const sameRange =
    sameFocus &&
    sel.rangeCount > 0 &&
    sel.anchorNode === from.node &&
    sel.anchorOffset === from.offset &&
    sel.focusNode === to.node &&
    sel.focusOffset === to.offset
  if (!sameFocus) root.focus({ preventScroll: true })
  if (!sameRange) sel.setBaseAndExtent(from.node, from.offset, to.node, to.offset)
  if (!sel.rangeCount) return
  showObjectEdge(root, sel.getRangeAt(0))
  if (!scroll) return
  const end = sel.getRangeAt(0).cloneRange()
  end.collapse(end.startContainer === to.node && end.startOffset === to.offset)
  revealCaret(root, end, rowY)
}
export function revealCaret(root: HTMLElement, end: Range, rowY?: number) {
  const box = root.parentElement!.getBoundingClientRect()
  // Auto-sized columns can wrap hundreds of earlier rows together. Anchor
  // the active row first, then reveal a caret that wrapped within it.
  if (rowY !== undefined) {
    const cell = cellAt(end.startContainer)
    if (cell) root.parentElement!.scrollTop += cell.getBoundingClientRect().top - rowY
  }
  const rect = end.getBoundingClientRect()
  if (selectedBlockEdge(end)) {
    const frame = edges.get(root)?.getBoundingClientRect()
    if (frame && frame.top < box.bottom && frame.bottom > box.top) return
  }
  if (rect.height) {
    if (rect.top < box.top + 12 || rect.bottom > box.bottom - 15)
      root.parentElement!.scrollTop += rect.top - box.top - box.height * 0.36
    const wide = elementOf(end.startContainer)?.closest('.wide,.mdFence > [data-run]')
    if (wide) revealHorizontal(wide, rect)
  }
}
export function revealHorizontal(wide: Element, rect: DOMRect, priorWidth?: number) {
  const bounds = wide.getBoundingClientRect()
  const x = rect.left - bounds.left
  if (priorWidth !== undefined && (x < 0 || x > priorWidth + 1)) return
  if (x < 0 || rect.right > bounds.right) wide.scrollLeft += x - bounds.width * 0.45
}
export function selected(root: HTMLElement) {
  const sel = getSelection()
  if (!sel?.rangeCount) return
  const r = sel.getRangeAt(0)
  return root.contains(r.commonAncestorContainer) ? r : undefined
}
export function cellAt(node: Node | null) {
  return elementOf(node)?.closest<HTMLTableCellElement>('td,th')
}
export function cellIndex(cell: HTMLTableCellElement) {
  return { row: (cell.parentElement as HTMLTableRowElement).rowIndex, col: cell.cellIndex }
}
