import { diffLines } from 'diff'

export type Span = { from: number; to: number; line: number }
const graphemes = new Intl.Segmenter('zh', { granularity: 'grapheme' })

// Trim the common ends of a changed group of lines. The shared prefix may
// end halfway through an emoji or a letter with a combining accent.
function difference(a: string, b: string, left: number, right: number, lineA: number, lineB: number) {
  let prefix = 0,
    suffix = 0
  const limit = Math.min(a.length, b.length)
  while (prefix < limit && a[prefix] === b[prefix]) prefix++
  while (prefix + suffix < limit && a.at(-1 - suffix) === b.at(-1 - suffix)) suffix++
  const parts = [graphemes.segment(a), graphemes.segment(b)]
  for (const group of parts) prefix = group.containing(prefix)?.index ?? prefix
  for (const [i, text] of [a, b].entries()) {
    const end = text.length - suffix
    const last = parts[i].containing(end - 1)
    if (last) suffix = text.length - last.index - last.segment.length
  }
  let lines = 0
  for (let i = 0; i < prefix; i++) if (a[i] === '\n') lines++
  return [
    { from: left + prefix, to: left + a.length - suffix, line: lineA + lines },
    { from: right + prefix, to: right + b.length - suffix, line: lineB + lines },
  ] as const
}

// Bound both the edit search and the number of rendered marks. For a very
// large rewrite show one wider range, keeping every character on both sides.
export function versionDiff(a: string, b: string) {
  const changes: ReturnType<typeof difference>[] = []
  if (a === b) return { changes, grouped: false }
  const parts =
    a.length + b.length < 2000000 ? diffLines(a, b, { timeout: 40, maxEditLength: 512 }) : undefined
  if (!parts) return { changes: [difference(a, b, 0, 0, 1, 1)], grouped: true }
  let left = 0,
    right = 0,
    lineA = 1,
    lineB = 1
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    if (!part.added && !part.removed) {
      left += part.value.length
      right += part.value.length
      lineA += part.count
      lineB += part.count
      continue
    }
    const removed = part.removed ? part : undefined
    const added = part.added ? part : parts[i + 1]?.added ? parts[++i] : undefined
    const before = removed?.value ?? '',
      after = added?.value ?? ''
    changes.push(difference(before, after, left, right, lineA, lineB))
    left += before.length
    right += after.length
    lineA += removed?.count ?? 0
    lineB += added?.count ?? 0
  }
  return { changes, grouped: false }
}
