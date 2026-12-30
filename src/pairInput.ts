import { type Doc, type Insertion, s, trackInsertion } from './store'
import { escapedAt, type Edit } from './writing'

const brackets = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
  ['（', '）'],
  ['［', '］'],
  ['｛', '｝'],
  ['【', '】'],
  ['〔', '〕'],
  ['《', '》'],
  ['〈', '〉'],
  ['「', '」'],
  ['『', '』'],
  ['〖', '〗'],
  ['〘', '〙'],
  ['〚', '〛'],
  ['｢', '｣'],
  ['“', '”'],
  ['‘', '’'],
])
const closers = new Set(brackets.values())

// Reject ordinary text before resolving DOM ranges and looking up the block.
export function pairKey(key: string | null) {
  return (
    !!key &&
    key.length === 1 &&
    ((s.prefs.pairBrackets && (brackets.has(key) || closers.has(key))) ||
      (s.prefs.pairMarkdown && (key === '*' || key === '`')))
  )
}

type Pair = { left: Insertion; right: Insertion; tail: string; release: () => void }

// Only the auto-generated delimiters enclosing the caret need to survive a
// nested insertion. Track both edges so replacing one by hand ends the pair.
export class AutoPairs {
  private active = new Set<Pair>()

  hasActive() {
    return this.active.size > 0
  }

  clear() {
    for (const pair of this.active) pair.release()
  }

  input(
    d: Doc,
    at: number,
    key: string | null,
    literal: boolean,
    commit: (op: Edit) => number,
    skip: (at: number) => void,
  ) {
    const text = d.text
    const generate = (open: string, tail: string, width = 1) => {
      // List exit and editing past a block can insert a paragraph separator.
      const caret = commit({ from: at, to: at, text: open + tail, caret: at + 1 })
      const left = { from: caret - width, to: caret }
      const right = { from: caret, to: caret + width }
      const releaseLeft = trackInsertion(d, left, false)
      const releaseRight = trackInsertion(d, right, false)
      const pair = {
        left,
        right,
        tail: tail.repeat(width),
        release: () => {
          releaseLeft()
          releaseRight()
          this.active.delete(pair)
        },
      }
      this.active.add(pair)
      return true
    }
    let beforeEmphasis = false
    for (const pair of this.active) {
      const { left, right, tail, release } = pair
      if (left.invalid || right.invalid || text.slice(right.from, right.to) !== tail) {
        release()
        continue
      }
      if (at !== right.from) continue
      beforeEmphasis = tail[0] === '*'
      const empty = left.to === at
      if (empty && key === null) {
        release()
        commit({ from: left.from, to: right.to, text: '', undoCaret: at })
        return true
      }
      if (key === tail[0]) {
        if (empty && key === '*' && tail === '*') {
          release()
          return generate('*', '*', 2)
        }
        if (++right.from < right.to) pair.tail = tail.slice(1)
        else release()
        skip(at + 1)
        return true
      }
    }
    if (!key || literal) return false
    const tail = brackets.get(key)
    const next = text[at]
    // Brackets also enclose a new aside in the middle of a sentence.
    // Markdown delimiters still need a suitable right boundary.
    if (!tail && next && !beforeEmphasis && !closers.has(next) && !/[\s，。！？、；：…,.!?;:]/.test(next))
      return false
    if (escapedAt(text, at)) return false
    // Leave an unfinished list marker and opening code fence alone.
    if (
      !tail &&
      ((key !== '*' && key !== '`') ||
        text[at - 1] === key ||
        /^[ \t]*(?:>[ \t]*)*$/.test(text.slice(text.lastIndexOf('\n', at - 1) + 1, at)))
    )
      return false
    for (const pair of this.active) {
      if (at < pair.left.to || at > pair.right.from) pair.release()
    }
    return generate(key, tail ?? key)
  }
}
