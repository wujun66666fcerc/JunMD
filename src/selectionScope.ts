import { elementOf, runLength } from './cursor'
import { fenceBody } from './codeLanguage'
import type { Block } from './markdown'

type Scope = { from?: number; to?: number }
function cellBounds(cell: HTMLElement): Scope {
  // A ragged table can have a rendered empty cell with no corresponding
  // source range. Consuming Ctrl+A there must never select the whole file.
  if (cell.dataset.start === undefined) return {}
  return { from: Number(cell.dataset.start), to: Number(cell.dataset.end) }
}
function formulaBounds(raw: string, start: number): Scope {
  // Only called for a parsed formula. A block may include its list or
  // quotation prefix, and an inline occurrence can use either delimiter.
  const open = raw.indexOf('$')
  if (open < 0) return {}
  const width = raw[open + 1] === '$' ? 2 : 1
  const head = open + width
  let from = head,
    to = raw.trimEnd().length - width
  // Exclude the container prefix on the first and last physical rows.
  // In unquoted TeX, a leading '>' is an operator, not a quote marker.
  const quotes = raw.slice(0, open).split('>').length - 1
  function skipPrefix(pos: number) {
    let left = quotes
    while (raw[pos] === ' ' || raw[pos] === '\t' || (left && raw[pos] === '>')) {
      if (raw[pos] === '>') left--
      pos++
    }
    return pos
  }
  if (raw[head] === '\n') from = skipPrefix(head + 1)
  const last = raw.lastIndexOf('\n', to)
  if (last >= head && skipPrefix(last + 1) === to) to = last
  return { from: start + from, to: start + Math.max(from, to) }
}
export function formulaRange(el: HTMLElement, text: string) {
  const start = Number(el.closest('section')!.dataset.from) + Number(el.dataset.mathAt)
  return formulaBounds(text.slice(start, start + Number(el.dataset.mathLength)), start)
}

// Use the nearest shared container, not a stale click target. This also
// handles keyboard navigation and repeated Ctrl+A after a partial selection.
export function liveScope(range: Range, source: string): Scope | undefined {
  const el = elementOf(range.commonAncestorContainer)
  const scope = el?.closest<HTMLElement>('.codebox,.expression,td,th,:not(pre)>code')
  if (!scope) return
  if (scope.matches('td,th')) return cellBounds(scope)
  const base = Number(scope.closest('section')!.dataset.from)
  const run = scope.querySelector<HTMLElement>(
    scope.matches('.codebox') ? 'pre [data-run],.mdLiteral [data-run]' : '[data-run]',
  )
  if (!run) return {}
  const from = base + Number(run.dataset.run)
  if (scope.matches('.codebox')) {
    const last = scope.querySelector<HTMLElement>('.nestedCode [data-run]:last-child') ?? run
    return { from, to: base + Number(last.dataset.run) + runLength(last) }
  }
  const raw = source.slice(from, from + runLength(run))
  if (scope.matches('code')) {
    const values = scope.querySelectorAll<HTMLElement>('[data-run]:not(.notation)')
    if (!values.length) return {}
    const first = values[0]
    const last = values[values.length - 1]
    return {
      from: base + Number(first.dataset.run),
      to: base + Number(last.dataset.run) + runLength(last),
    }
  }
  if (scope.matches('.expression')) {
    if (scope.querySelector('.formula,.inlineFormula')) return formulaBounds(raw, from)
    const body = fenceBody(raw, 0, raw.length)
    return body ? { from: from + body.h.body, to: from + body.limit } : undefined
  }
  return { from, to: from + raw.length }
}

export function sourceScope(
  text: string,
  section: HTMLElement | undefined,
  blocks: Block[],
  start: number,
  end: number,
): Scope | undefined {
  const block = blocks[Number(section?.dataset.block)]
  if (!section || !block || end > block.to) return
  if (block.type === 'fence') {
    const body = fenceBody(text, block.from, block.to)
    if (body && start >= body.h.body && end <= body.limit) return { from: body.h.body, to: body.limit }
  }
  if (block.type === 'math') {
    const range = formulaBounds(text.slice(block.from, block.to).replace(/\n$/, ''), block.from)
    if (range.from !== undefined && start >= range.from && end <= range.to!) return range
  } else {
    for (const el of section.querySelectorAll<HTMLElement>('[data-math-at]')) {
      const range = formulaRange(el, text)
      if (range.from !== undefined && start >= range.from && end <= range.to!) return range
    }
  }
  if (block.type === 'table_open') {
    for (const cell of section.querySelectorAll<HTMLElement>('td[data-start],th[data-start]')) {
      if (start >= Number(cell.dataset.start) && end <= Number(cell.dataset.end)) return cellBounds(cell)
    }
  }
}
