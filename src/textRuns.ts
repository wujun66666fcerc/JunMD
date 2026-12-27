import { changedRange } from './textEdits.ts'

// Alternating Latin and CJK fallback fonts can make layout of one giant
// text node quadratic in WebView2. Adjacent text nodes keep the same inline
// formatting context, word wrapping and source offsets.
export const longRun = 4096
let graphemes: Intl.Segmenter | undefined
// A single font handles these common cases without the fallback cost.
export function needsParts(text: string) {
  return (
    text.length >= longRun &&
    !/^[\x00-\x7f\u200b]+$|^[\p{Script=Han}\u3000-\u303f\uff00-\uffef\u200b\r\n]+$/u.test(text)
  )
}
function clusters(text: string) {
  return (graphemes ??= new Intl.Segmenter()).segment(text)
}
export function layoutParts(text: string) {
  if (!needsParts(text)) return text
  const segments = clusters(text)
  const parts: string[] = []
  let start = 0
  while (start + 1024 < text.length) {
    const part = segments.containing(start + 1024)!
    // A collapsed space at the start of a new node can have no caret box.
    const end =
      part.index > start && !/^\s/u.test(part.segment) ? part.index : part.index + part.segment.length
    parts.push(text.slice(start, end))
    start = end
  }
  if (start < text.length) parts.push(text.slice(start))
  return parts
}

// Formulas, diagrams and controls maintain their own DOM. Split ordinary
// rendered text before the first measurement, keeping the same elements.
export function layoutText(root: Element) {
  const walk = document.createTreeWalker(root, NodeFilter.SHOW_TEXT)
  const long: Text[] = []
  while (walk.nextNode()) {
    const node = walk.currentNode as Text
    if (
      node.length >= longRun &&
      !node.parentElement?.closest('[data-ui],svg,.katex,.diagram,textarea,script,style')
    )
      long.push(node)
  }
  for (const node of long) {
    const parts = layoutParts(node.data)
    if (typeof parts === 'string' || parts.length < 2) continue
    const fragment = document.createDocumentFragment()
    for (const part of parts) fragment.append(part)
    node.replaceWith(fragment)
  }
}

// Used with a run containing only text nodes.
export function localOffset(node: Text, index: number) {
  for (let prev = node.previousSibling; prev; prev = prev.previousSibling) index += (prev as Text).length
  return index
}

export function textPoint(parent: Element, index: number) {
  let node = parent.firstChild
  while (node instanceof Text) {
    if (index < node.length || (index === node.length && !node.nextSibling))
      return index >= 0 ? { node, index } : undefined
    index -= node.length
    node = node.nextSibling
  }
}

// Let WebView2 reuse the shaped glyphs before and after a small edit.
// Only change one plain text node. Preserve grapheme boundaries between runs
// and rebuild when editing across a split, inline markup or a note.
export function patchRun(parent: Element, next: string, prepare?: (el: Element) => void) {
  const old = parent.textContent
  if (!old || old.length < longRun || next.length < longRun) return false
  if (old === next) return true
  const [from, to] = changedRange(old, next)
  const end = to + next.length - old.length
  let start = 0
  for (const node of parent.childNodes) {
    const last = start + (node.textContent?.length || 0)
    if (node instanceof Text && from >= start && to <= last) {
      const size = node.length + next.length - old.length
      if (!size || (size >= longRun && needsParts(next.slice(start, start + size)))) return false
      // When a change meets an existing split, use the original segmenter.
      if ((start > 0 && from === start) || (last < old.length && to === last)) return false
      // One regional indicator can change how every following flag pairs.
      const edge = start + size
      if (edge < next.length && clusters(next).containing(edge)?.index !== edge) return false
      prepare?.(parent)
      node.replaceData(from - start, to - from, next.slice(from, end))
      return true
    }
    if (last > from) break
    start = last
  }
  return false
}
