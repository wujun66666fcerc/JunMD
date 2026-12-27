// UTF-16 units. A single Replace All must not add more text than the
// normal history budget before the first undo snapshot can be taken.
export const textBudget = 32_000_000

export type Patch = { from: number; to: number; text: string }
// from/to refer to the original. end includes all preceding length changes.
export type Span = { from: number; to: number; end: number }

// Sorted disjoint patches form one undo step. Keep the gaps intact for
// mixed line endings, queued insertions and positions attached to blocks.
export function combine(source: string, patches: Iterable<Patch>) {
  const parts: string[] = []
  const spans: Span[] = []
  let pos = 0,
    delta = 0
  for (const { from, to, text } of patches) {
    if (source.slice(from, to) === text) continue
    if (spans.length) parts.push(source.slice(pos, from))
    parts.push(text)
    pos = to
    delta += text.length - (to - from)
    spans.push({ from, to, end: to + delta })
  }
  if (spans.length) return { from: spans[0].from, to: pos, text: parts.join(''), spans }
}
export function reverseSpans(spans?: Span[]) {
  let delta = 0
  return spans?.map(({ from, to, end }) => {
    const start = from + delta
    delta = end - to
    return { from: start, to: end, end: to }
  })
}

function before(spans: Span[], to: number) {
  let lo = 0,
    hi = spans.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (spans[mid].from < to) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

// A collapsed insertion at a boundary stays on the left. A block starting
// there follows the text on the right. Only a real overlap invalidates it.
export function displacement(spans: Span[], from: number, to = from + 1) {
  const last = spans[before(spans, to)]
  if (!last) return 0
  return last.to <= from ? last.end - last.to : undefined
}

// Selections follow the same unchanged gaps. A point inside a replacement
// keeps its distance to the start, clamped to the new extent.
export function mappedOffset(spans: Span[], at: number, left = false) {
  const i = before(spans, left ? at : at + 1)
  const span = spans[i]
  if (!span) return at
  if (at >= span.to) return at + span.end - span.to
  const previous = spans[i - 1]
  return Math.min(span.end, at + (previous ? previous.end - previous.to : 0))
}

function breaks(value: string, start: number, end: number) {
  let count = 0
  for (let i = start; i < end; i++) if (value.charCodeAt(i) === 10) count++
  return count
}
export function remapEndings(endings: string[], eol: string, before: string, after: string, spans: Span[]) {
  let delta = 0,
    pos = 0,
    line = 0
  let result: string[] | undefined
  for (const { from, to, end } of spans) {
    const removed = breaks(before, from, to)
    const added = breaks(after, from + delta, end)
    delta = end - to
    if (removed === added) continue
    result ??= []
    const first = line + breaks(before, pos, from)
    for (let i = line; i < first + Math.min(removed, added); i++) result.push(endings[i])
    for (let i = removed; i < added; i++) result.push(eol)
    line = first + removed
    pos = to
  }
  return result ? result.concat(endings.slice(line)) : endings
}
