import type { Block } from './markdown'
import { requiresSeparator } from './writing.ts'

export function atLine(text: string, offset: number) {
  return offset > 0 ? text.lastIndexOf('\n', offset - 1) + 1 : 0
}

export function adjacentCaret(text: string, start: number, end: number) {
  return end < text.length ? end + 1 : Math.max(0, start - 1)
}

// Keep the cut and insertion separately. Treating a move as one giant
// replacement would delete every fold and zoom anchor in between.
export type Move = { cut: number; remove: number; put: number; add: number; from: number; to: number }
export function reverseMove({ cut, remove, put, add, from, to }: Move): Move {
  return { cut: put, remove: add, put: cut, add: remove, from: to, to: from }
}
// put is relative to the text *after* the cut, while both input spans must
// refer to the old document. Keep every intervening paragraph untouched.
export function moveSpans({ cut, remove, put, add }: Move) {
  if (put === cut) return [{ from: cut, to: cut + remove, end: cut + add }]
  if (put < cut)
    return [
      { from: put, to: put, end: put + add },
      { from: cut, to: cut + remove, end: cut + add },
    ]
  return [
    { from: cut, to: cut + remove, end: cut },
    { from: put + remove, to: put + remove, end: put + add },
  ]
}
export function movedOffset(at: number, move: Move) {
  if (at === move.from) return move.to
  const rest = at < move.cut ? at : at - move.remove
  return rest < move.put ? rest : rest + move.add
}
function spliceMedia(
  text: string,
  from: number,
  cut: number,
  until: number,
  at: number,
  insert: string,
  spacing: 'literal' | 'row' | 'append',
  separators?: { before?: boolean; after?: boolean },
) {
  if (at > cut && at < until) return
  const remove = until - cut
  const put = at <= cut ? at : at - remove
  const rest = text.slice(0, cut) + text.slice(until)
  const before = rest.slice(0, put),
    after = rest.slice(put)
  let lead = '',
    tail = ''
  if (spacing === 'append') lead = '\n'
  else if (spacing === 'row') {
    if (!after && before && !before.endsWith('\n')) lead = '\n'
    else tail = '\n'
  }
  if (separators?.before) lead += '\n'
  if (separators?.after) tail += '\n'
  const addition = lead + insert + tail
  const to = put + lead.length
  return {
    text: before + addition + after,
    caret: to + insert.length,
    move: { cut, remove, put, add: addition.length, from, to },
  }
}

// Display math is a complete Markdown row, unlike a standalone picture
// which is a paragraph. Never wrap it in paragraph separators. Reuse only
// the parser's structural LF, leaving authored whitespace in place.
export function moveFormula(
  text: string,
  blocks: Block[],
  from: number,
  token: string,
  at: number,
  insert = token,
  afterLastBlank = false,
) {
  const end = from + token.length
  const row = atLine(text, from)
  if (at < 0 || at > text.length || (at !== text.length && atLine(text, at) !== at)) return
  if (at >= row && at <= end + Number(!afterLastBlank)) return
  let cut = from,
    until = end
  // A list marker or quote prefix belongs to the original container.
  if (!text.slice(row, from).trim()) {
    cut = row
    const index = blocks.findLastIndex((b) => b.from <= row)
    const prev = blocks[index - 1],
      next = blocks[index + 1]
    // The two neighbours meet only if the equation LEAVES their gap.
    // While it is reordered among existing blank rows the equation
    // itself still separates them, so move exactly one physical row.
    const boundary =
      blocks[index]?.type === 'math' &&
      prev &&
      next &&
      (at < prev.to || at > next.from) &&
      requiresSeparator(prev.type, next.type, next.items?.[0].ordinal) &&
      !/[^\n]/.test(text.slice(prev.to, row) + text.slice(end + 1, next.from))
    if (!boundary) {
      if (end < text.length) until++
      else if (cut) cut--
    }
  }
  const before = blocks.findLast((b) => b.from < at)
  // A flush-left delimiter between two child items would end the
  // parent list and silently promote every following sibling.
  if (before?.type.endsWith('list_open') && at < before.to) {
    const indent = text.slice(at).match(/^[\t ]+/)?.[0]
    if (indent) insert = indent + insert.replaceAll('\n', '\n' + indent)
  }
  // A list-exit suffix belongs to the preceding paragraph.
  if (before?.listGap === 'suffix' && at === before.to) at++
  if (before?.separator !== undefined) {
    const slot = before.from + before.separator
    // Across a run of identical LFs any one of them can delimit the
    // paragraph. Occupy the one under the pointer, preserving both sides.
    const put = at <= slot ? at : at - 1
    if (!/[^\n]/.test(text.slice(Math.min(put, slot), Math.max(put, slot) + 1)))
      return spliceMedia(text, from, cut, until, put, insert, 'literal')
  }
  return spliceMedia(text, from, cut, until, at, insert, afterLastBlank ? 'append' : 'row')
}

export function moveMedia(
  text: string,
  from: number,
  token: string,
  at: number,
  inline: boolean,
  insert = token,
  blocks: Block[] = [],
) {
  const end = from + token.length
  if ((at >= from && at <= end) || at < 0 || at > text.length) return
  const left = atLine(text, from),
    right = text.indexOf('\n', end)
  const alone = !text.slice(left, from).trim() && !text.slice(end, right < 0 ? text.length : right).trim()
  // A standalone object swaps places with the blank. An inline object
  // leaving text needs a row of its own, which it takes back on return.
  // Keep a required list separator before the first visible blank.
  const blank = inline && (at === 0 || text[at - 1] === '\n') && (text[at] === '\n' || at === text.length)
  if (alone && !inline && at === right + 1 && right >= 0) return
  const i = alone ? blocks.findLastIndex((b) => b.from <= from) : -1
  const prev = blocks[i - 1],
    origin = blocks[i],
    next = blocks[i + 1]
  const paragraph =
    origin?.type === 'paragraph_open' &&
    origin.from === left &&
    origin.to === (right < 0 ? text.length : right + 1)
  const sameGap = paragraph && blank && at >= (prev?.to ?? 0) && at < (next?.from ?? text.length + 1)
  // A picture on a row is Markdown paragraph content. The parser needs
  // delimiters both to exit a list/quote and to resume a numbered list.
  const separators: { before?: boolean; after?: boolean } = {}
  if (!inline || blank) {
    const j = blocks.findLastIndex((b) => b.from < at)
    const before = blocks[j],
      after = blocks[j + 1]
    if (!before || at >= before.to) {
      if (
        blank &&
        before !== origin &&
        before?.separator !== undefined &&
        at < before.from + before.separator
      )
        at++
      if (!sameGap) {
        separators.before =
          before && before.separator === undefined && requiresSeparator(before.type, 'paragraph_open')
        separators.after = after && requiresSeparator('paragraph_open', after.type, after.items?.[0].ordinal)
      }
    }
  }
  let cut = from,
    until = end
  if (alone) {
    if (!blank) {
      cut = right < 0 && left ? left - 1 : left
      until = right < 0 ? text.length : right + 1
    }
    // Reclaim only the parser's hidden delimiter when its paragraph
    // leaves and the new neighbours do not need it. Never trim blanks.
    if (
      paragraph &&
      !sameGap &&
      !(prev && next && requiresSeparator(prev.type, next.type, next.items?.[0].ordinal))
    ) {
      if (prev?.separator !== undefined && prev.from + prev.separator === left - 1) cut--
      if (origin.separator !== undefined) until++
    }
  }
  return spliceMedia(
    text,
    from,
    cut,
    until,
    at,
    insert,
    inline && (!blank || alone) ? 'literal' : 'row',
    separators,
  )
}
