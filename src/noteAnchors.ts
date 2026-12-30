import type { Mark } from './model'
import { quoteOffsets } from './search.ts'
import { mappedOffset, type Span } from './textEdits.ts'

// Source coordinates belong to the current document session. Persist only
// the rendered quote and context, which also work in exports and on other devices.
type Passage = { from: number; to: number; binding: object; pending?: boolean }
export const passages = new WeakMap<Mark, Passage>()
export type NoteHistory = Map<object, Passage>
export function noteHistory(notes?: Mark[]) {
  if (!notes?.length) return
  const saved: NoteHistory = new Map()
  for (const note of notes) {
    const range = passages.get(note)
    if (range) saved.set(range.binding, range)
  }
  return saved
}

export function editPassages(notes: Mark[], spans: Span[], text: string, restore?: NoteHistory) {
  const ends = new Set(notes.map((n) => passages.get(n)?.to))
  for (const note of notes) {
    const range = passages.get(note)
    if (!range) continue
    // Reattaching a note creates a new binding. Undoing the Markdown must
    // never undo a later manual reattachment, memo, tag or colour change.
    const saved = restore?.get(range.binding)
    if (saved) {
      passages.set(note, { ...saved, pending: true })
      continue
    }
    const { from, to } = range
    let start = mappedOffset(spans, from)
    let end = mappedOffset(spans, to, true)
    let pending = range.pending
    let removed = false
    let delta = 0
    for (const change of spans) {
      const left = change.from + delta
      delta = change.end - change.to
      if (change.from > to) break
      if (change.to < from) continue
      if (change.from <= from && change.to >= to && (change.from < from || change.to > to)) {
        // Replacing a larger selection (including a whole document) gives
        // no evidence about where this particular quote went.
        removed = true
        break
      }
      if (change.from === change.to) {
        // At a shared edge, typing continues the mark on the left. A new
        // paragraph at either edge is outside the selected passage.
        if (change.from === from || change.from === to) {
          const inserted = text.slice(left, change.end)
          if (change.from === to) {
            end = left + inserted.split('\n', 1)[0].length
            if (from === to) start = left
          } else if (!ends.has(from) && !inserted.includes('\n')) start = left
        }
      } else if (change.from < from && change.to > from) start = change.end
      if (change.from < to && change.to > to) end = left
      pending = true
    }
    if (removed || end < start) {
      passages.delete(note)
      continue
    }
    passages.set(note, { from: start, to: end, binding: range.binding, pending })
  }
}

type Limits = (from: number, to: number) => { from: number; to: number }
function contextScore(text: string, at: number, length: number, before: string, after: string) {
  let left = 0,
    right = 0
  while (left < before.length && text[at - left - 1] === before[before.length - left - 1]) left++
  while (right < after.length && text[at + length + right] === after[right]) right++
  return left + right
}

const context = (n: Mark) => n.before + n.quote + n.after
function twins(n: Mark) {
  return !!n.repeat && n.repeat.shared === n.before?.length + n.after?.length
}

export function anchor(n: Mark, text: string, at: number, limits?: Limits) {
  const end = at + n.quote.length
  n.at = at
  n.before = text.slice(Math.max(0, at - 40), at)
  n.after = text.slice(end, end + 40)
  delete n.repeat
  if (!n.quote || n.imagesOnly) return
  const first = text.indexOf(n.quote)
  if (first === at && text.indexOf(n.quote, at + 1) < 0) return
  if (limits) {
    const { from, to } = limits(at, end)
    n.before = text.slice(Math.max(from, at - 40), at)
    n.after = text.slice(end, Math.min(to, end + 40))
  }
  let copies = 0,
    index = 0,
    shared = 0
  for (const i of quoteOffsets(text, n.quote)) {
    if (i === at) index = copies
    else {
      shared = Math.max(shared, contextScore(text, i, n.quote.length, n.before, n.after))
      if (shared === n.before.length + n.after.length) {
        // Count only indistinguishable copies. Another mention elsewhere
        // in the document must not invalidate an otherwise clear selection.
        copies = 0
        for (const start of quoteOffsets(text, context(n))) {
          if (start + n.before.length === at) index = copies
          copies++
        }
        break
      }
    }
    copies++
  }
  if (copies > 1) n.repeat = { copies, index, shared }
}

type Occurrences = { copies: number; positions: Map<number, number> }
const pattern = (n: Mark) => (twins(n) ? context(n) : n.quote)

// Retain only the ordinals the reader marked, even for very frequent words.
function scan(text: string, word: string, group: Occurrences) {
  for (const i of quoteOffsets(text, word)) {
    if (group.positions.has(group.copies)) group.positions.set(group.copies, i)
    group.copies++
  }
}

function exact(n: Mark, text: string, at: number) {
  return (
    n.before != null &&
    n.after != null &&
    at >= n.before.length &&
    text.startsWith(n.quote, at) &&
    text.startsWith(n.before, at - n.before.length) &&
    text.startsWith(n.after, at + n.quote.length)
  )
}

export function locate(n: Mark, text: string, hits?: Occurrences) {
  const { quote, repeat } = n
  if (!quote) return -1
  if (repeat) {
    if (!hits) {
      hits = { copies: 0, positions: new Map([[repeat.index, -1]]) }
      scan(text, pattern(n), hits)
    }
    const i = hits.positions.get(repeat.index) ?? -1
    if (twins(n)) return hits.copies === repeat.copies && i >= 0 ? i + n.before.length : -1
    if (hits.copies === repeat.copies && exact(n, text, i)) return i
    if (n.before != null && n.after != null) {
      const full = context(n)
      const start = text.indexOf(full)
      if (start >= 0 && text.indexOf(full, start + 1) < 0) return start + n.before.length
    }
  }
  // A partial workspace record may have neither context string.
  if (exact(n, text, n.at)) return n.at
  const before = n.before ?? '',
    after = n.after ?? ''
  let best = -1,
    result = -1
  for (const i of quoteOffsets(text, quote)) {
    const score = contextScore(text, i, quote.length, before, after)
    if (score > best) {
      best = score
      result = i
    } else if (score === best) result = -1
  }
  // Another copy already matched this much context when the note was made.
  // Its surviving alone is not evidence that the chosen passage survived.
  return repeat && best <= repeat.shared ? -1 : result
}

export function positionNotes(notes: Mark[], text: string, limits?: Limits) {
  const shared = new Map<string, Occurrences>()
  for (const n of notes)
    if (!n.imagesOnly && n.repeat) {
      const word = pattern(n)
      let group = shared.get(word)
      if (!group) shared.set(word, (group = { copies: 0, positions: new Map() }))
      group.positions.set(n.repeat.index, -1)
    }
  for (const [word, group] of shared) scan(text, word, group)
  for (const n of notes) {
    if (n.imagesOnly) continue
    const at = locate(n, text, shared.get(pattern(n)))
    if (at < 0 || (n.repeat && exact(n, text, at))) n.at = at
    else anchor(n, text, at, limits)
  }
}
