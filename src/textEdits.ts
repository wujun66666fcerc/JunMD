import type { Move } from './mediaMove'

// UTF-16 units. A single Replace All must not add more text than the
// normal history budget before the first undo snapshot can be taken.
export const textBudget = 32_000_000

export type Patch = { from: number; to: number; text: string }

export function changedRange(before: string, after: string) {
  const delta = after.length - before.length
  let start = 0,
    end = before.length
  while (start < before.length && before.charCodeAt(start) === after.charCodeAt(start)) start++
  while (
    end > start &&
    end + delta > start &&
    before.charCodeAt(end - 1) === after.charCodeAt(end + delta - 1)
  )
    end--
  return [start, end]
}

const isLowSurrogate = (c: number) => c >= 0xdc00 && c <= 0xdfff
const isHighSurrogate = (c: number) => c >= 0xd800 && c <= 0xdbff

// Keep JSON/UTF-8 patch slices on whole UTF-16 code-point boundaries so
// replacing one Emoji or CJK Ext-B char with a sibling sharing half a pair
// never sends a lone surrogate across WebView2's UTF-8 IPC bridge.
export function safePatchRange(before: string, after: string): [number, number] {
  const delta = after.length - before.length
  let [from, to] = changedRange(before, after)
  if (
    from > 0 &&
    ((from < before.length && isLowSurrogate(before.charCodeAt(from))) ||
      (from < after.length && isLowSurrogate(after.charCodeAt(from))) ||
      isHighSurrogate(before.charCodeAt(from - 1)) ||
      isHighSurrogate(after.charCodeAt(from - 1)))
  ) {
    from--
  }
  if (
    (to < before.length && isLowSurrogate(before.charCodeAt(to))) ||
    (to + delta < after.length && isLowSurrogate(after.charCodeAt(to + delta)))
  ) {
    to++
  }
  return [from, to]
}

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

// Both ranges start in the same intermediate text. A contiguous typing
// group has a single inverse even for backspace, forward delete and IME.
export function extendUndo(undo?: Span[], change?: Span[]) {
  if (undo?.length !== 1 || change?.length !== 1) return
  const prior = undo[0],
    next = change[0]
  if (next.from > prior.to || prior.from > next.to) return
  const right = Math.max(prior.to, next.to)
  return [
    {
      from: Math.min(prior.from, next.from),
      to: right + next.end - next.to,
      end: right + prior.end - prior.to,
    },
  ]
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

// A background selection can be resumed without the user clicking in the
// document. Never let it replace text newly inserted by another editor.
export function mappedSelection(
  spans: Span[],
  at: number,
  end: number,
  old: string,
  text: string,
  move?: Move,
) {
  if (move && at >= move.from && end <= move.cut + move.remove && at < move.cut + move.remove) {
    const delta = move.to - move.from
    if (end + delta <= move.put + move.add && old.slice(move.from, end) === text.slice(move.to, end + delta))
      return { at: at + delta, end: end + delta }
  }
  if (at !== end) {
    const delta = displacement(spans, at, end)
    if (delta !== undefined) return { at: at + delta, end: end + delta }
  }
  const change = spans[before(spans, at + 1)]
  const pos = change && at < change.to ? change.end : mappedOffset(spans, at)
  return { at: pos, end: pos }
}

export function restoreEndings(text: string, eol: string, endings?: string[]) {
  if (!endings) return eol === '\n' ? text : text.replaceAll('\n', eol)
  let line = 0,
    afterCR = -1
  return text.replaceAll('\n', (_, at: number) => {
    const end = endings[line++] ?? eol
    // Deleting all text between CR and LF must leave two breaks. Keep
    // the earlier CR and spell the next break as CRLF to disambiguate.
    if (end === '\r') afterCR = at + 1
    return end === '\n' && at === afterCR ? '\r\n' : end
  })
}

function breaks(value: string, start: number, end: number) {
  let count = 0
  for (let i = start; i < end; i++) if (value.charCodeAt(i) === 10) count++
  return count
}
export function remapEndings(
  endings: string[],
  eol: string,
  before: string,
  after: string,
  spans: Span[],
  move?: Move,
) {
  if (move) {
    const { cut, remove, put, add, from, to } = move
    const removed = breaks(before, cut, cut + remove)
    const added = breaks(after, put, put + add)
    if (!removed && !added) return endings
    const old = breaks(before, 0, cut)
    const dest = breaks(after, 0, put)
    const rest = endings.slice(0, old).concat(endings.slice(old + removed))
    // Carry internal formula rows with the object. Leading and trailing
    // structural separators can change independently at the new location.
    const delta = breaks(before, cut, from) - breaks(after, put, to)
    const moved = Array.from({ length: added }, (_, i) =>
      i + delta >= 0 && i + delta < removed ? endings[old + i + delta] : eol,
    )
    return rest.slice(0, dest).concat(moved, rest.slice(dest))
  }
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
