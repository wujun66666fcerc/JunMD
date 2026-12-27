import { textIndex, textNodes } from './content'
import { pointAt, runOffset, type Point } from './cursor'
import type { Block } from './markdown'
import type { Spot } from './model'

// KaTeX rows can have different heights and several may share one source
// line. Only use the mapping when the visual and TeX row counts agree.
function formulaRows(formula: Element, source: string) {
  const rows = formula.querySelector('.mtable .vlist')?.children
  if (!rows || rows.length < 2) return
  const starts = [0]
  // A click beyond the last character lands immediately before the LF.
  // Count that position as part of the row ending in the separator.
  for (const match of source.matchAll(/\\\\(?:\[[^\]\n]*\])?(?:[ \t]*\n)?/g))
    starts.push(match.index + match[0].length)
  if (starts.length === rows.length) return { rows, starts }
}
export function tallFormulaPoint(formula: HTMLElement, text: string, from: number, to: number, y: number) {
  if (
    !formula.matches('.formula') ||
    formula.offsetHeight <= (formula.closest('.scroll')?.clientHeight ?? Infinity)
  )
    return
  const source = text.slice(from, to)
  const map = formulaRows(formula, source)
  if (!map) return
  let distance = Infinity,
    at = from
  for (const [i, row] of Array.from(map.rows).entries()) {
    const rect = row.lastElementChild?.getBoundingClientRect()
    if (!rect?.height) continue
    const delta = Math.abs(rect.top + rect.height / 2 - y)
    if (delta < distance) {
      distance = delta
      at = from + map.starts[i]
    }
  }
  // Skip indentation and a surrounding quote's prefix, leaving TeX intact.
  if (at === from) at += source.match(/^\\begin\{[a-zA-Z*]+\}/)?.[0].length ?? 0
  at += text.slice(at, to).match(/^[ \t]*\n?/)![0].length
  let quote = text[at - 1] === '\n' ? formula.closest('blockquote') : null
  while (at < to && (text[at] === ' ' || text[at] === '\t' || (quote && text[at] === '>'))) {
    if (text[at] === '>') quote = quote?.parentElement?.closest('blockquote') ?? null
    at++
  }
  return at
}

// A whole list, table or long paragraph can be one section. Remember a
// character on the reading line without putting any document text in history.
export function readingLine(
  view: HTMLElement,
  section: HTMLElement,
  hit?: Range | null,
  y?: number,
  starts?: WeakMap<Text, number>,
): Spot['line'] {
  const box = view.getBoundingClientRect()
  const line = y ?? box.top + 58
  const point = hit ? hit.cloneRange() : document.caretRangeFromPoint(box.left + box.width / 2, line)
  const node = point?.startContainer
  if (!point || !(node instanceof Text) || !node.length || !section.contains(node)) return
  const parent = node.parentElement!
  if (parent.matches('.mdBlock .notation')) {
    const formula = parent.parentElement?.querySelector<HTMLElement>('.formula[data-math-at]')
    const map = formula && formulaRows(formula, node.data)
    if (formula && map)
      return {
        tag: 'FORMULA',
        index: Number(formula.dataset.mathAt),
        offset: map.starts.findLastIndex((start) => start <= point.startOffset),
        y: line - box.top,
      }
  }
  if (parent.closest('[data-ui],.photo,.diagram,.inlineFormula,svg') || (!hit && parent.closest('pre')))
    return
  const container = parent.closest<HTMLElement>('p,li,td,th,h1,h2,h3,h4,h5,h6,pre,.nestedTable')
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
  // A nested table has cells in reading mode and a single pipe-text run
  // in edit mode. Its table index and source offset survive both layouts.
  if (
    container.matches('.nestedTable') ||
    (container.matches('td[data-origin],th[data-origin]') && container.closest('blockquote,li'))
  ) {
    const table = container.closest('table,.nestedTable')
    const at = table === container ? runOffset(node, offset) : readingOffset(node, offset, section)
    if (at !== undefined)
      return {
        tag: 'TABLE',
        index: Array.prototype.indexOf.call(section.querySelectorAll('table,.nestedTable'), table),
        offset: at - Number(section.dataset.from),
        y: rect.top + rect.height / 2 - box.top,
      }
  }
  const tag = container.tagName
  // Only paragraphs have a single non-nested text owner. A list item can
  // contain several other owners with their own relative positions.
  const cache = tag === 'P' ? starts : undefined
  let start = container.firstChild === node ? 0 : cache?.get(node)
  if (start === undefined) {
    let count = 0
    for (const text of textNodes(container)) {
      cache?.set(text, count)
      if (text === node) start = count
      count += text.length
    }
  }
  if (start !== undefined)
    return {
      tag,
      index: Array.prototype.indexOf.call(section.getElementsByTagName(tag), container),
      offset: start + offset,
      y: rect.top - box.top,
    }
}

export function lineScroll(view: HTMLElement, section: HTMLElement, line: NonNullable<Spot['line']>) {
  if (line.tag === 'FORMULA' && Number.isInteger(line.index)) {
    const formula = section.querySelector<HTMLElement>('.formula[data-math-at="' + line.index + '"]')
    if (!formula || formula.offsetHeight <= view.clientHeight) return
    const row = formula.querySelector('.mtable .vlist')?.children[line.offset]
    const rect = row?.lastElementChild?.getBoundingClientRect()
    if (rect?.height)
      return view.scrollTop + rect.top + rect.height / 2 - view.getBoundingClientRect().top - line.y
    return
  }
  let container = section.getElementsByTagName(line.tag)[line.index]
  let at = line.offset
  if (line.tag === 'TABLE') {
    const literal = section.querySelectorAll<HTMLElement>('.nestedTable [data-run]')[line.index]
    if (literal) {
      container = literal
      at -= Number(literal.dataset.run)
    } else if (container) {
      const source = Number(section.dataset.from) + at
      const cells = container.querySelectorAll<HTMLElement>('th[data-origin],td[data-origin]')
      const cell = [...cells].findLast((c) => Number(c.dataset.start) <= source) ?? cells[0]
      if (!cell) return
      container = cell
      const runs = cell.dataset.origin!.split(',').map(Number)
      let count = 0
      for (let i = 0; i < runs.length; i += 2) count += Math.max(0, Math.min(runs[i + 1], at - runs[i]))
      at = Math.min(count, cell.textContent!.length - 1)
    }
  }
  if (!(container instanceof HTMLElement) || !Number.isFinite(line.y)) return
  for (const text of textNodes(container)) {
    if (at >= 0 && at < text.length) {
      const range = new Range()
      range.setStart(text, at)
      range.setEnd(text, at + 1)
      const rect = range.getBoundingClientRect()
      if (rect.height) {
        const y = line.tag === 'TABLE' ? rect.top + rect.height / 2 : rect.top
        return view.scrollTop + y - view.getBoundingClientRect().top - line.y
      }
      return
    }
    at -= text.length
  }
}

// Only count the owner's inline text, excluding widgets, formulas and
// descendants of nested lists. Search and hit testing use the same order.
export function readingText(owner: Element) {
  return document.createTreeWalker(owner, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
    acceptNode(n) {
      if (n instanceof Text) return NodeFilter.FILTER_ACCEPT
      return (n as Element).matches('ul,ol,[data-ui],.inlineFormula,.photo')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_SKIP
    },
  })
}
export function readingOffset(
  node: Node,
  offset: number,
  section: HTMLElement,
  origin?: number[],
  edge?: 'start' | 'end',
) {
  if (!(node instanceof Text)) return
  const owner = node.parentElement?.closest<HTMLElement>('li,p,h1,h2,h3,h4,h5,h6,td,th,pre')
  const runs = origin ?? owner?.dataset.origin?.split(',').map(Number)
  if (!owner || !runs) return
  const walker = readingText(owner)
  let count = offset
  while (walker.nextNode() && walker.currentNode !== node) count += (walker.currentNode as Text).length
  if (walker.currentNode !== node) return
  for (let i = 0; i < runs.length; i += 2) {
    const length = runs[i + 1]
    if (count < length || (count === length && (offset === node.length || i + 2 === runs.length))) {
      // A zero-length boundary after a decoded entity or escape holds
      // its actual source end. Never put a caret inside the spelling.
      const base = Number(section.dataset.from)
      if (runs[i + 3] !== 0) return base + runs[i] + count
      // A click picks the closer side. A nonempty selection touching
      // either letter of e.g. &fjlig; must include the entire reference.
      const left = count === 0 || (count < length && (edge ? edge === 'start' : 2 * count < length))
      return base + (left ? runs[i] : runs[i + 2])
    }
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
  if (container.matches('pre.nestedCode')) {
    // Each visible row skips its own quote and list prefix.
    const rows = anchor.text.slice(0, anchor.offset).split('\n')
    const row = container.querySelectorAll<HTMLElement>('code > [data-run]')[rows.length - 1]
    if (row)
      return pointAt(section, Number(section.dataset.from) + Number(row.dataset.run) + rows.at(-1)!.length)
  }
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
