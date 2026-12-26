import { textIndex, textNodes } from './content'
import { pointAt, type Point } from './cursor'
import type { Block } from './markdown'
import type { Spot } from './model'

// A whole list, table or long paragraph can be one section. Remember a
// character on the reading line without putting any document text in history.
export function readingLine(
  view: HTMLElement,
  section: HTMLElement,
  hit?: Range | null,
  y?: number,
): Spot['line'] {
  const box = view.getBoundingClientRect()
  const line = y ?? box.top + 58
  const point = hit ? hit.cloneRange() : document.caretRangeFromPoint(box.left + box.width / 2, line)
  const node = point?.startContainer
  if (!point || !(node instanceof Text) || !node.length || !section.contains(node)) return
  const parent = node.parentElement!
  if (parent.closest('[data-ui],.photo,.diagram,.inlineFormula,svg') || (!hit && parent.closest('pre')))
    return
  const container = parent.closest<HTMLElement>('p,li,td,th,h1,h2,h3,h4,h5,h6,pre')
  if (!container) return
  let offset = Math.min(node.length - 1, point.startOffset)
  function glyph(at: number) {
    const r = new Range()
    r.setStart(node!, at)
    r.setEnd(node!, at + 1)
    return r.getBoundingClientRect()
  }
  let rect = glyph(offset)
  // At a soft wrap the same caret offset can denote either line.
  if (offset && (line < rect.top || line > rect.bottom)) {
    const prev = glyph(offset - 1)
    if (Math.abs(prev.top + prev.height / 2 - line) < Math.abs(rect.top + rect.height / 2 - line)) {
      rect = prev
      offset--
    }
  }
  if (!rect.height || Math.abs(rect.top + rect.height / 2 - line) > 36) return
  const tag = container.tagName
  let at = offset
  for (const text of textNodes(container)) {
    if (text === node)
      return {
        tag,
        index: Array.prototype.indexOf.call(section.getElementsByTagName(tag), container),
        offset: at,
        y: rect.top - box.top,
      }
    at += text.length
  }
}

export function lineScroll(view: HTMLElement, section: HTMLElement, line: NonNullable<Spot['line']>) {
  const container = section.getElementsByTagName(line.tag)[line.index]
  if (!(container instanceof HTMLElement) || !Number.isFinite(line.y)) return
  let at = line.offset
  for (const text of textNodes(container)) {
    if (at >= 0 && at < text.length) {
      const range = new Range()
      range.setStart(text, at)
      range.setEnd(text, at + 1)
      const rect = range.getBoundingClientRect()
      if (rect.height) return view.scrollTop + rect.top - view.getBoundingClientRect().top - line.y
      return
    }
    at -= text.length
  }
}

// Resolve the hit inside its own paragraph. Only count inline text up to
// the hit, excluding widgets, formulas and descendants of nested lists.
export function readingOffset(node: Node, offset: number, section: HTMLElement, origin?: number[]) {
  if (!(node instanceof Text)) return
  const owner = node.parentElement?.closest<HTMLElement>('li,p,h1,h2,h3,h4,h5,h6,td,th,pre')
  const runs = origin ?? owner?.dataset.origin?.split(',').map(Number)
  if (!owner || !runs) return
  const walker = document.createTreeWalker(owner, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (n instanceof Text) return NodeFilter.FILTER_ACCEPT
      return (n as Element).matches('ul,ol,[data-ui],.inlineFormula,.photo')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_SKIP
    },
  })
  let count = offset
  while (walker.nextNode() && walker.currentNode !== node) count += (walker.currentNode as Text).length
  if (walker.currentNode !== node) return
  for (let i = 0; i < runs.length; i += 2) {
    const length = runs[i + 1]
    if (count < length || (count === length && (offset === node.length || i + 2 === runs.length)))
      return Number(section.dataset.from) + runs[i] + count
    count -= length
  }
}

export function blankOffset(target: Element) {
  const row = target.closest<HTMLElement>('[data-blank]')
  const section = row?.closest<HTMLElement>('section[data-from]')
  if (row && section) return Number(section.dataset.from) + Number(row.dataset.blank)
}
// Match the clicked text in its local paragraph or cell. Link targets, fence
// languages and repeated words in other rows must not consume a visible offset.
export function readAnchor(target: Element, point: Range | null) {
  if (target.closest('[data-blank]')) return
  const section = target.closest('section')
  const container = target.closest<HTMLElement>('td,th,p,h1,h2,h3,h4,h5,h6,li,pre')
  if (!container || !section) return
  const tag = container.tagName
  const index = [...section.querySelectorAll(tag)].indexOf(container)
  const snapshot = textIndex(container)
  const offset =
    point && container.contains(point.startContainer)
      ? snapshot.offset(point.startContainer, point.startOffset)
      : 0
  return { tag, index, offset, text: snapshot.plain }
}
export function livePoint(section: HTMLElement, anchor: ReturnType<typeof readAnchor>): Point | undefined {
  if (!anchor) return
  const container = section.querySelectorAll(anchor.tag)[anchor.index]
  if (!(container instanceof HTMLElement)) return
  const nodes = textNodes(container)
  if (!nodes.length && container.matches('td,th,pre'))
    return { node: container.querySelector('.stop')?.firstChild ?? container, offset: 0 }
  if (nodes.map((n) => n.data).join('') !== anchor.text) return
  const code = container.matches('pre') && container.querySelector<HTMLElement>('code > [data-run]')
  if (code) return pointAt(section, Number(section.dataset.from) + Number(code.dataset.run) + anchor.offset)
  let offset = anchor.offset
  for (const node of nodes) {
    if (offset <= node.length) return node.parentElement?.closest('[data-run]') ? { node, offset } : undefined
    offset -= node.length
  }
}

// A picture occupies a source interval but contributes no text to readAnchor.
// Use the nearest visible edge on this line, giving real inline text precedence.
export function objectEdge(scope: Element, x: number, y: number, block?: Block) {
  if (block?.objectLength) {
    const el = scope.querySelector<HTMLElement>('.codebox,.formula,.diagramBlock')
    const box = el?.getBoundingClientRect()
    if (!el || !box?.width || y < box.top || y > box.bottom || (x > box.left && x < box.right)) return
    return { el, at: block.from + (x >= box.right ? block.objectLength : 0) }
  }
  let best: { at: number; distance: number; el: HTMLElement } | undefined
  for (const el of scope.querySelectorAll<HTMLElement>('.photo[data-start][data-end]')) {
    const b = el.getBoundingClientRect()
    if (y < b.top || y > b.bottom || !b.width) continue
    const right = x >= b.right
    if (!right && x > b.left) continue
    const distance = right ? x - b.right : b.left - x
    if (!best || distance < best.distance)
      best = { at: Number(right ? el.dataset.end : el.dataset.start), distance, el }
  }
  if (!best) return
  const point = document.caretRangeFromPoint(x, y)
  if (
    point &&
    scope.contains(point.startContainer) &&
    point.startContainer.nodeType === Node.TEXT_NODE &&
    !point.startContainer.parentElement?.closest('.stop,.photo,[data-ui]')
  ) {
    const rect = point.getBoundingClientRect()
    if (rect.height && rect.top <= y && y <= rect.bottom && Math.abs(x - rect.left) < best.distance) return
  }
  return best
}
