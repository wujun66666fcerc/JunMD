import { type Doc, type Insertion, s, trackInsertion } from './store'
import type { Edit } from './writing'

type Pair = { close: Insertion; open: string; tail: string; release: () => void }
const brackets = new Map([
  ['(', ')'],
  ['[', ']'],
  ['{', '}'],
])

// Track the generated suffix in source coordinates, including edits from other panes.
// An identical user-authored pair has no marker and must keep normal Backspace semantics.
export function pairInput(
  e: InputEvent,
  d: Doc,
  at: number,
  pair: Pair | undefined,
  literal: boolean,
  commit: (op: Edit) => void,
  begin: (at: number) => void,
): Pair | undefined {
  const key = e.inputType === 'insertText' ? e.data : null
  const text = d.text
  function generate(open: string, tail: string, width = 1) {
    e.preventDefault()
    pair?.release()
    commit({ from: at, to: at, text: open + tail, caret: at + 1 })
    const close = { from: at + 1, to: at + 1 + width }
    return {
      open: open.repeat(width),
      tail: tail.repeat(width),
      close,
      release: trackInsertion(d, close, false),
    }
  }
  if (pair) {
    const { close, open, tail, release } = pair
    if (close.invalid || text.slice(close.from, close.to) !== tail) {
      release()
      pair = undefined
    } else if (at === close.from) {
      const empty = text.slice(at - open.length, at) === open
      if (empty && e.inputType === 'deleteContentBackward') {
        e.preventDefault()
        release()
        commit({ from: at - open.length, to: close.to, text: '', undoCaret: at })
        return
      }
      if (key === tail[0]) {
        if (empty && key === '*' && open === '*') return generate('*', '*', 2)
        e.preventDefault()
        begin(at + 1)
        if (++close.from < close.to) return { ...pair, tail: tail.slice(1) }
        release()
        return
      }
    }
  }
  if (!key || literal || text[at - 1] === '\\' || (text[at] && !/[\s)\]}，。！？、]/.test(text[at])))
    return pair
  const tail = s.prefs.pairBrackets && brackets.get(key)
  if (tail) return generate(key, tail)
  // Leave an unfinished list marker and opening code fence alone.
  if (
    s.prefs.pairMarkdown &&
    (key === '*' || key === '\x60') &&
    text.slice(text.lastIndexOf('\n', at - 1) + 1, at).trim() &&
    text[at - 1] !== key
  )
    return generate(key, key)
  return pair
}
