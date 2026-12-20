import { trackPointer } from './common'
import { blankOffset } from './landing'
import { edgeVelocity } from './dragScroll'
import { pictureSpan } from './sourceMap'
import type { Block } from './markdown'
import { atLine, moveFormula, moveMedia } from './mediaMove'

type Item = {
  index: number
  token: string
  block: boolean
  cell: boolean
  nested?: { anchor: number; formula: string }
}
type Target = {
  at: number
  x: number
  y: number
  height: number
  cell?: boolean
  width?: number
  afterLastBlank?: boolean
}
type Offset = (node: Node, offset: number) => number

export function mediaItem(el: HTMLElement, text: string): Item | undefined {
  const cell = !!el.closest('td,th')
  if (el.matches('.photo')) {
    const pic = pictureSpan(el, text)
    if (pic) return { index: pic.index, token: pic[0], block: false, cell }
    return
  }
  const section = el.closest<HTMLElement>('section')!
  const index = Number(section.dataset.from) + Number(el.dataset.mathAt)
  const token = text.slice(index, index + Number(el.dataset.mathLength))
  const block = el.matches('.formula')
  // A block's zoom is attached to the physical row. Only the expression
  // belongs to a move, not the surrounding list item or quotation.
  if (block && el.closest('li,blockquote')) {
    const start = token.indexOf('$$')
    const raw = el.querySelector<HTMLElement>('[data-formula]')?.dataset.formula
    if (start >= 0 && raw !== undefined)
      return {
        index: index + start,
        token: token.slice(start),
        block,
        cell,
        nested: { anchor: index, formula: '$$' + raw + '$$' },
      }
    return
  }
  if (block ? /^ *\$\$[\s\S]*\$\$[ \t]*$/.test(token) : /^\$[^\n]+\$$/.test(token))
    return { index, token, block, cell }
}

const rowSelector = 'li,p,h1,h2,h3,h4,h5,h6,td,th'
const objectSelector = '.photo,[data-math-at]'
function bar(at: number, rect: DOMRect, x = rect.left): Target {
  return { at, x, y: rect.top, height: rect.height }
}
function objectEdge(el: HTMLElement, text: string, x: number, y: number) {
  const item = mediaItem(el, text)
  if (!item) return
  const r = el.getBoundingClientRect()
  const right = x > r.left + r.width / 2
  const pos = bar(item.index + (right ? item.token.length : 0), r, right ? r.right : r.left)
  pos.height = Math.min(28, r.height)
  pos.y = Math.max(r.top, Math.min(y - pos.height / 2, r.bottom - pos.height))
  return pos
}
function textPoint(node: Text, offset: number, x: number, y: number, resolve: Offset) {
  const r = document.createRange()
  r.setStart(node, offset)
  r.collapse(true)
  // At a soft wrap a single source offset has two visual caret positions.
  let box: DOMRect | undefined
  for (const rect of r.getClientRects()) {
    if (!box || Math.abs(rect.top + rect.height / 2 - y) < Math.abs(box.top + box.height / 2 - y)) box = rect
  }
  if (!box?.height) return
  const code = node.parentElement!.closest('code')
  if (code) {
    // Markdown image syntax is literal inside backticks.
    const rect = code.getBoundingClientRect(),
      after = x > rect.left + rect.width / 2
    // In live mode the two delimiter runs already cover the full token.
    // In reading mode the source map starts at the first visible character.
    const edge = after ? code.lastChild : code.firstChild
    const point = edge instanceof Text ? edge : edge?.firstChild
    if (!(point instanceof Text)) return
    const at = resolve(point, after ? point.length : 0)
    const delimiter = edge instanceof Text ? Number(code.dataset.delimiter ?? 1) : 0
    return bar(at + (after ? delimiter : -delimiter), box, after ? rect.right : rect.left)
  }
  return bar(resolve(node, offset), box)
}

function hitLine(el: Element, x: number, y: number, text: string, resolve: Offset) {
  const blank = blankOffset(el)
  if (blank !== undefined) return bar(blank, el.closest('[data-blank]')!.getBoundingClientRect())
  const object = el.closest<HTMLElement>(objectSelector)
  if (object) return objectEdge(object, text, x, y)
  // The indent and the marker are painted in the padding of an outer
  // list. Probe inside its content at the SAME y to get the deepest item.
  // The original x remains the requested insertion column.
  if (el.matches('li,ol,ul')) {
    const inner = document.elementFromPoint(el.getBoundingClientRect().right - 1, y)?.closest('li')
    if (inner && el.contains(inner)) el = inner
  }
  const row = el.closest<HTMLElement>(rowSelector)
  if (!row) return
  const empty = row.dataset.emptyAt
  if (empty !== undefined) {
    const r = row.getBoundingClientRect()
    const pos = bar(Number(row.closest<HTMLElement>('section')!.dataset.from) + Number(empty), r)
    pos.height = parseFloat(getComputedStyle(row).lineHeight)
    return pos
  }
  const hit = document.caretRangeFromPoint(
    row.matches('li') ? Math.max(x, row.getBoundingClientRect().left + 0.5) : x,
    y,
  )
  const node = hit?.startContainer
  if (
    node instanceof Text &&
    node.parentElement?.closest(rowSelector) === row &&
    !node.parentElement.closest('.photo,[data-math-at],[data-ui]:not(.stop)')
  ) {
    const pos = textPoint(node, hit!.startOffset, x, y, resolve)
    if (pos && y >= pos.y - 10 && y <= pos.y + pos.height + 10) return pos
  }
  // Clicks on the marker, empty cells and line-end whitespace can resolve
  // to the parent <li> or a different item. Search only the local row.
  const walker = document.createTreeWalker(row, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
    acceptNode(n) {
      if (n instanceof Text)
        return n.parentElement?.closest(objectSelector) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
      if ((n as Element).matches('ul,ol,[data-ui]:not(.stop)')) return NodeFilter.FILTER_REJECT
      return (n as Element).matches(objectSelector) ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_SKIP
    },
  })
  let best: Target | undefined,
    distance = Infinity
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const points =
      n instanceof Text
        ? [textPoint(n, 0, x, y, resolve), textPoint(n, n.length, x, y, resolve)]
        : [objectEdge(n as HTMLElement, text, x, y)]
    for (const p of points) {
      if (!p) continue
      const d = Math.max(0, p.y - y, y - p.y - p.height) * 1000 + Math.abs(x - p.x)
      if (d < distance) {
        best = p
        distance = d
      }
    }
  }
  if (!best && row.matches('td[data-start],th[data-start]')) {
    const r = row.getBoundingClientRect()
    return bar(Number(row.dataset.start), r, r.left + parseFloat(getComputedStyle(row).paddingLeft))
  }
  return best
}

function mirrorPoint(view: HTMLElement, x: number, y: number, text: string) {
  const mirror = view.querySelector<HTMLElement>('.mirror')!
  mirror.classList.add('hit')
  try {
    const pos = document.caretRangeFromPoint(x, y)
    if (!pos || !mirror.contains(pos.startContainer)) return
    const span = pos.startContainer.parentElement!
    const at = Number(span.dataset.from) + pos.startOffset
    if (Number.isFinite(at)) return bar(Math.min(text.length, at), pos.getBoundingClientRect())
  } finally {
    mirror.classList.remove('hit')
  }
}

function destination(
  view: HTMLElement,
  x: number,
  y: number,
  text: string,
  blocks: Block[],
  item: Item,
  resolve: Offset,
) {
  const el = document.elementFromPoint(x, y)
  if (!el || !view.contains(el) || el.closest('button,.zoomGrip,.handles,.languageToggle')) return
  const source = view.classList.contains('sourceScroll')
  const paper = view.querySelector<HTMLElement>('.paper')
  const cell = el.closest('td,th')
  if (item.block && cell) return
  let pos: Target | undefined
  if (source) pos = mirrorPoint(view, x, y, text)
  else if (paper) {
    const b = paper.getBoundingClientRect()
    const px = Math.max(b.left + 1, Math.min(b.right - 1, x))
    const target = document.elementFromPoint(px, y)
    if (!target || !paper.contains(target)) return
    const special = target.closest<HTMLElement>('.codebox,.formula,.diagram,pre,hr')
    if (special) {
      const section = special.closest<HTMLElement>('section')!
      const rect = special.getBoundingClientRect(),
        after = y > rect.top + rect.height / 2
      const block = blocks[Number(section.dataset.block)]
      const math = special.dataset.mathAt
      const from = block.from + Number(math ?? 0)
      const to =
        math === undefined ? block.to : Math.min(text.length, from + Number(special.dataset.mathLength) + 1)
      const at = after ? to : from
      return { at, x: rect.left, y: after ? rect.bottom : rect.top, width: rect.width, height: 2 }
    }
    const tail = target.closest('.afterBlock')
    if (tail)
      return { at: text.length, x: b.left, y: tail.getBoundingClientRect().top, width: b.width, height: 2 }
    pos = hitLine(target, px, y, text, resolve)
    if (!pos && y >= (paper.lastElementChild?.getBoundingClientRect().bottom ?? b.top))
      return {
        at: text.length,
        x: b.left,
        y: paper.lastElementChild?.getBoundingClientRect().bottom ?? b.top,
        width: b.width,
        height: 2,
      }
  }
  if (!pos || pos.at < 0 || pos.at > text.length) return
  if (item.block) {
    const start = atLine(text, pos.at),
      end = text.indexOf('\n', pos.at)
    const after = y > pos.y + pos.height / 2
    const r = (paper ?? view).getBoundingClientRect()
    return {
      at: after ? (end < 0 ? text.length : end + 1) : start,
      // Both halves of a terminal blank have the same source offset.
      // Preserve which edge the preview indicated at pointer-up.
      afterLastBlank: after && start === text.length && text.endsWith('\n'),
      x: r.left,
      y: after ? pos.y + pos.height : pos.y,
      width: r.width,
      height: 2,
    }
  }
  pos.cell = !!cell
  return pos
}

type DragOptions = {
  view: HTMLElement
  source: HTMLElement | null
  marker: HTMLElement
  text: string
  blocks: Block[]
  item: Item
  resolve: Offset
  start: () => void
  commit: (result: NonNullable<ReturnType<typeof moveMedia>>) => void
}
export function dragMedia(
  e: React.PointerEvent,
  { view, source, marker, text, blocks, item, resolve, start, commit }: DragOptions,
) {
  let x = e.clientX,
    y = e.clientY,
    frame = 0,
    last = 0,
    dragging = false
  const origin = e.target as Element
  function target() {
    const other = source?.getBoundingClientRect()
    const owner = other && x >= other.left && x < other.right ? source! : view
    const r = owner.getBoundingClientRect()
    if (x < r.left || x >= r.right || y < r.top || y >= r.bottom) return
    return { owner, r }
  }
  function locate(owner: HTMLElement) {
    const pos = destination(owner, x, y, text, blocks, item, resolve)
    const from = item.nested?.anchor ?? item.index
    const limit = item.index + item.token.length + Number(item.block && !pos?.afterLastBlank)
    if (pos && (pos.at < from || pos.at > limit)) return pos
  }
  function tick(now: number) {
    frame = 0
    if (!origin.isConnected || !marker.isConnected) return session.abort()
    const over = target()
    if (!over) {
      last = 0
      marker.hidden = true
      return
    }
    const { owner, r } = over
    const speed = edgeVelocity(r, y)
    if (speed) {
      const top = owner.scrollTop
      owner.scrollTop = top + speed * (last ? Math.min(40, now - last) : 16)
      if (owner.scrollTop !== top) queue()
    }
    last = frame ? now : 0
    const pos = locate(owner)
    marker.hidden = !pos
    if (!pos) return
    marker.dataset.at = String(pos.at)
    marker.classList.toggle('dropCaret', !pos.width)
    Object.assign(marker.style, {
      transform: 'translate3d(' + pos.x + 'px,' + pos.y + 'px,0)',
      width: (pos.width ?? 2) + 'px',
      height: pos.height + 'px',
    })
  }
  function queue() {
    if (dragging && !frame) frame = requestAnimationFrame(tick)
  }
  function move(px: number, py: number, dx: number, dy: number) {
    if (!dragging) {
      if (Math.hypot(dx, dy) < 4) return
      dragging = true
      start()
      view.classList.add('movingMedia')
    }
    x = px
    y = py
    queue()
  }
  const session = trackPointer(
    e,
    move,
    (ev) => {
      if (ev) move(ev.clientX, ev.clientY, ev.clientX - e.clientX, ev.clientY - e.clientY)
      if (!dragging) return
      cancelAnimationFrame(frame)
      // Keep handles hidden until the final hit test. Otherwise a corner
      // can cover the very caret that was visible at pointerup.
      const owner = ev && origin.isConnected ? target()?.owner : undefined
      const pos = owner && locate(owner)
      view.classList.remove('movingMedia')
      marker.hidden = true
      delete marker.dataset.at
      if (!ev || !origin.isConnected) return
      // Pointer capture routes the trailing click to the source, even if
      // release was outside the document. It must not select or open it.
      const swallow = (click: MouseEvent) => {
        click.preventDefault()
        click.stopImmediatePropagation()
      }
      window.addEventListener('click', swallow, { once: true, capture: true })
      setTimeout(() => window.removeEventListener('click', swallow, true), 0)
      if (!pos) return
      const { index, token, cell } = item
      const insert =
        cell === !!pos.cell ? token : cell ? token.replaceAll('\\|', '|') : token.replace(/(?<!\\)\|/g, '\\|')
      const result = item.block
        ? moveFormula(text, blocks, index, token, pos.at, item.nested?.formula, pos.afterLastBlank)
        : moveMedia(text, index, token, pos.at, !pos.width, insert, blocks)
      if (result && item.nested) result.move.from = item.nested.anchor
      if (result && result.text !== text) commit(result)
    },
    origin,
  )
  for (const el of [view, source])
    el?.addEventListener('scroll', queue, { passive: true, signal: session.signal })
  return session
}
