import {
  Bold,
  Italic,
  Strikethrough,
  Code2,
  Check,
  GripHorizontal,
  Highlighter,
  Link2,
  PenLine,
  MessageSquarePlus,
  StickyNote,
  Trash2,
  X,
} from 'lucide-react'
import React, { useRef, useState, useEffect } from 'react'
import { Btn, trackPointer, usePopupPosition } from './common'
import { firstMatch } from './search'
import { noteExcerpt } from './librarySearch'
import { Snippet } from './searchSnippet'
import { TagEditor, type TagEntry, TagList } from './tags'
import { textIndex, textNodes } from './content'
import { runOffset } from './cursor'
import { readingOffset } from './landing'
import type { Block } from './markdown'
import { projectMatches } from './searchHighlights'
import { sourceRange } from './scroll'
import { layoutText } from './textRuns'
import { Mark, Pane, uid } from './model'
import { anchor, passages, positionNotes } from './noteAnchors'
import { actions, active, ask, change, docs, emit, managed, meta, mode, push, s, toast, ui } from './store'

export const colors = ['#ffcf46', '#66cd9a', '#66b6ff', '#f899b2', '#b7a0ff']
const attachHint = '请重新选择文字或图片，点击「关联到此处」。按 Esc 取消'

const hintDuration = 1200
// Keep the hint separate from hover, text selection and the editable note.
export function locateNote(view: HTMLElement, id: string, elapsed: number) {
  for (const a of view.getAnimations({ subtree: true })) {
    if (a.id === 'note-location') a.cancel()
  }
  const key = CSS.escape(id)
  const marks = [...view.querySelectorAll<HTMLElement>('[data-note="' + key + '"]')].filter(
    (el) => el.getBoundingClientRect().width > 0,
  )
  const target = marks[0]
  if (!target) return
  const card = view.querySelector<HTMLElement>('[data-memo="' + key + '"]:not([hidden]) button')
  // Leave room for a preview dragged above the quote when both fit.
  const anchor = target.getBoundingClientRect()
  const preview = card?.getBoundingClientRect()
  let gap = 40
  if (preview) {
    const above = Math.max(0, anchor.top - preview.top)
    const below = Math.max(anchor.height, preview.bottom - anchor.top)
    if (above + below + 24 <= view.clientHeight)
      gap = Math.min(Math.max(gap, above + 12), view.clientHeight - below - 12)
  }
  const still = matchMedia('(prefers-reduced-motion: reduce)').matches
  const ring = {
    outline: '2px solid var(--accent)',
    outlineOffset: '2px',
    boxShadow: '0 0 0 6px color-mix(in srgb, var(--accent) 18%, transparent)',
  }
  const highlight = { backgroundColor: 'var(--note-pulse)', boxShadow: '0 2px var(--accent)' }
  if (card) marks.push(card)
  for (const el of marks) {
    const bright = el.matches('mark') ? highlight : ring
    el.animate(still ? [bright, bright] : [{}, bright, bright, {}], {
      id: 'note-location',
      duration: still ? hintDuration : hintDuration / 2,
      delay: -elapsed,
      iterations: still ? 1 : 2,
      easing: 'ease-in-out',
    })
  }
  return { target, gap }
}

export function Pens({ current, choose }: { current?: Mark['kind']; choose: (kind: Mark['kind']) => void }) {
  return (
    <>
      <Btn label="荧光笔" on={current && current === 'highlight'} onClick={() => choose('highlight')}>
        <Highlighter />
      </Btn>
      <Btn label="记号笔" on={current && current === 'pen'} onClick={() => choose('pen')}>
        <PenLine />
      </Btn>
    </>
  )
}
const minHeight = 64
const maxHeight = () => Math.max(minHeight, Math.min(360, Math.floor(innerHeight * 0.55), innerHeight - 200))
export function MemoField({ note, onChange }: { note: Mark; onChange: () => void }) {
  const [limit, setLimit] = useState(maxHeight)
  const [height, setHeight] = useState(96)
  const size = Math.min(limit, height)
  useEffect(() => {
    const resize = () => setLimit(maxHeight())
    window.addEventListener('resize', resize)
    return () => window.removeEventListener('resize', resize)
  }, [])
  function adjust(value: number) {
    const next = Math.round(Math.min(maxHeight(), Math.max(minHeight, value)))
    setHeight(next)
    return next
  }
  return (
    <>
      <textarea
        autoFocus
        placeholder="写下你的心得…"
        aria-label="心得"
        style={{ height: size }}
        defaultValue={note.memo}
        onChange={(e) => {
          note.memo = e.target.value
          onChange()
        }}
      />
      <div
        className="memoGrip"
        role="separator"
        tabIndex={0}
        aria-label="调整心得输入框高度"
        aria-valuemin={minHeight}
        aria-valuemax={limit}
        aria-valuenow={size}
        aria-valuetext={size + ' 像素'}
        data-tip="上下拖动调整高度 · 双击恢复"
        onDoubleClick={() => setHeight(96)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowUp') adjust(size - 20)
          else if (e.key === 'ArrowDown') adjust(size + 20)
          else if (e.key === 'Home') adjust(minHeight)
          else if (e.key === 'End') adjust(limit)
          else return
          e.preventDefault()
          e.stopPropagation()
        }}
        onPointerDown={(e) => {
          if (e.button !== 0 || !e.isPrimary) return
          let y = e.clientY,
            current = size
          const move = (_: number, next: number) => {
            current = adjust(current + next - y)
            y = next
          }
          trackPointer(e, move, (release) => {
            if (release) move(release.clientX, release.clientY)
            else setHeight(height)
          })
        }}
      />
    </>
  )
}
export type Point = { x: number; y: number }
export type Target = { rect: DOMRect; area: DOMRect }
export function target(el: Element, rect = el.getBoundingClientRect()): Target {
  return { rect, area: (el.closest('.sheets,.pdfBody,.htmlBody') ?? el).getBoundingClientRect() }
}
export function point({ rect, area }: Target, width = 334, height = 280) {
  const left = area.left + 8,
    right = area.right - width - 8
  const top = area.top + 8,
    bottom = area.bottom - height - 8
  const place = (value: number, lo: number, hi: number) =>
    lo <= hi ? Math.max(lo, Math.min(hi, value)) : (lo + hi) / 2
  const below = rect.bottom + 6,
    above = rect.top - height - 6
  // A range may cross the viewport. Use space beside it before
  // covering its first line or moving the tools into a different pane.
  if (below > bottom && above < top) {
    const y = place(rect.top, top, bottom)
    if (rect.right + 8 <= right) return { x: rect.right + 8, y }
    if (rect.left - width - 8 >= left) return { x: rect.left - width - 8, y }
  }
  return { x: place(rect.left, left, right), y: place(below <= bottom ? below : above, top, bottom) }
}
export function NotePopup({
  origin,
  ...props
}: React.HTMLAttributes<HTMLDivElement> & { origin: Point | Target }) {
  const popup = useRef<HTMLDivElement>(null)
  usePopupPosition(popup, (el) => ('x' in origin ? origin : point(origin, el.offsetWidth, el.offsetHeight)))
  return <div ref={popup} {...props} />
}

export const colorsBar = (value: string, set: (x: string) => void) =>
  colors.map((c, i) => (
    <button
      key={c}
      aria-label={['金黄', '薄荷', '天蓝', '蔷薇', '浅紫'][i]}
      aria-pressed={c === value}
      className={'swatch ' + (c === value ? 'selected' : '')}
      style={{ background: c }}
      onClick={() => set(c)}
    />
  ))

export function MemoPopup({
  origin,
  dismiss,
  updateNote,
  children,
}: {
  origin: Point & { note: Mark }
  dismiss: () => void
  updateNote: () => void
  children: React.ReactNode
}) {
  const n = origin.note
  const [position, setPosition] = useState<Point | null>(null)
  function start(e: React.PointerEvent<HTMLElement>) {
    const handle = (e.target as Element).closest('button')
    if (e.button !== 0 || !e.isPrimary || (handle && !handle.matches('.memoMove'))) return
    const box = e.currentTarget.parentElement!.getBoundingClientRect()
    const dx = box.left - e.clientX,
      dy = box.top - e.clientY
    const move = (x: number, y: number) => setPosition({ x: x + dx, y: y + dy })
    trackPointer(
      e,
      move,
      (release) => {
        if (release) move(release.clientX, release.clientY)
        else setPosition(position)
      },
      handle ?? e.currentTarget,
    )
  }
  return (
    <NotePopup
      className="pop bubble"
      origin={position ?? origin}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing) return
        if (e.key === 'Escape' || (e.ctrlKey && e.key === 'Enter')) {
          e.preventDefault()
          e.stopPropagation()
          dismiss()
        }
      }}
    >
      <header onMouseDown={(e) => e.preventDefault()} onPointerDown={start}>
        <Pens
          current={n.kind}
          choose={(kind) => {
            if (n.kind === kind) return
            n.kind = kind
            updateNote()
          }}
        />
        <i />
        {colorsBar(n.color, (c) => {
          if (n.color === c) return
          n.color = c
          updateNote()
        })}
        <Btn
          cls="memoMove"
          label="移动心得编辑框"
          data-tip="拖动或用方向键移动 · 双击恢复"
          onClick={(e) => {
            if (e.detail === 0 || e.detail === 2) setPosition(null)
          }}
          onKeyDown={(e) => {
            const dx = Number(e.key === 'ArrowRight') - Number(e.key === 'ArrowLeft')
            const dy = Number(e.key === 'ArrowDown') - Number(e.key === 'ArrowUp')
            if (!dx && !dy) return
            e.preventDefault()
            e.stopPropagation()
            const box = e.currentTarget.closest('.bubble')!.getBoundingClientRect()
            setPosition({ x: box.left + dx * 20, y: box.top + dy * 20 })
          }}
        >
          <GripHorizontal aria-hidden />
        </Btn>
        <Btn label="完成" cls="primary" data-tip="完成 · Ctrl+Enter" onClick={dismiss}>
          <Check />
        </Btn>
      </header>
      {children}
    </NotePopup>
  )
}
type Selection = Target & {
  at: number
  quote: string
  images?: HTMLElement[]
  imagesOnly?: boolean
}
type Picture = NonNullable<Mark['pictures']>[number]
const alt = (img: HTMLElement) => img.querySelector('img')?.alt ?? ''
function bySource(photos: HTMLElement[]) {
  const groups = new Map<string, HTMLElement[]>()
  for (const img of photos) {
    const src = img.dataset.src!
    const group = groups.get(src)
    if (group) group.push(img)
    else groups.set(src, [img])
  }
  return groups
}
function imageContext(index: ReturnType<typeof textIndex>, img: HTMLElement) {
  const at = index.offset(img, 0),
    plain = index.plain
  return {
    src: img.dataset.src!,
    before: plain.slice(Math.max(0, at - 40), at),
    after: plain.slice(at, at + 40),
  }
}
function matchingImages(index: ReturnType<typeof textIndex>, group: HTMLElement[], ref: Picture) {
  let matches = ref.alt === undefined ? group : group.filter((img) => alt(img) === ref.alt)
  if (matches.length > 1 || ref.copies) {
    matches = matches.filter((img) => {
      const now = imageContext(index, img)
      return now.before === ref.before && now.after === ref.after
    })
  }
  return matches
}
function resolveImage(
  index: ReturnType<typeof textIndex>,
  groups: ReturnType<typeof bySource>,
  ref: Picture,
) {
  const matches = matchingImages(index, groups.get(ref.src) ?? [], ref)
  if (matches.length === (ref.copies ?? 1)) return matches[ref.index ?? 0]
}
function imageAnchor(
  index: ReturnType<typeof textIndex>,
  groups: ReturnType<typeof bySource>,
  img: HTMLElement,
): Picture {
  const ref: Picture = imageContext(index, img)
  const group = groups.get(ref.src) ?? []
  if (group.length > 1) {
    ref.alt = alt(img)
    if (group.some((other) => other !== img && alt(other) === ref.alt)) {
      // Require the original context even if a later edit leaves only one
      // copy. Adjacent copies also share that context, so check the count.
      const peers = matchingImages(index, group, ref)
      ref.copies = peers.length
      ref.index = peers.indexOf(img)
    }
  }
  return ref
}
function sameMarks(
  root: HTMLElement,
  marks: HTMLElement[],
  notes: Mark[],
  index: ReturnType<typeof textIndex>,
) {
  if (marks.length !== notes.length) return false
  const expected = new Map(notes.map((n) => [n.id, n]))
  for (const mark of marks) {
    const note = expected.get(mark.dataset.note!)
    if (
      !note ||
      mark.childElementCount ||
      !(mark.firstChild instanceof Text) ||
      index.offset(mark.firstChild, 0) !== note.at ||
      mark.textContent !== note.quote ||
      mark.className !== note.kind ||
      mark.style.getPropertyValue('--ink') !== note.color ||
      (root.isContentEditable || !!mark.closest('a')) !== !!mark.dataset.tip
    )
      return false
    expected.delete(note.id)
  }
  return true
}
function clearMarks(marks: HTMLElement[]) {
  const parents = new Set<Element>()
  for (const n of marks) {
    parents.add(n.parentElement!)
    n.replaceWith(...n.childNodes)
  }
  for (const parent of parents) {
    parent.normalize()
    layoutText(parent)
  }
}
const annotateState = new WeakMap<HTMLElement, { blocks: Block[]; plainLens: number[] }>()
const notesShiftStamp = new WeakMap<Mark[], string>()

function trackPassages(
  root: HTMLElement,
  notes: Mark[],
  index: ReturnType<typeof textIndex>,
  blocks: Block[],
  source: string,
) {
  const live = root.isContentEditable
  let project: ReturnType<typeof projectMatches> | undefined
  const locate: Mark[] = []
  for (const n of notes) {
    if (n.imagesOnly) continue
    const range = passages.get(n)
    if (range?.pending && range.from === range.to) {
      n.at = -1
      continue
    }
    if (!range?.pending) {
      locate.push(n)
      continue
    }
    // Project the edited source range back onto the actual visible text.
    // Markdown delimiters, hidden link targets and widgets stay out of quotes.
    project ??= projectMatches(root, blocks, source, live)
    const parts = project([range.from], range.to - range.from).current(0)
    const first = parts[0],
      last = parts.at(-1)
    if (!first || !last) {
      locate.push(n)
      continue
    }
    const at = index.offset(first.startContainer, first.startOffset)
    const end = index.offset(last.endContainer, last.endOffset)
    if (end <= at) {
      locate.push(n)
      continue
    }
    n.quote = index.plain.slice(at, end)
    anchor(n, index.plain, at, index.limits)
  }
  positionNotes(locate, index.plain, index.limits)
  function boundary(at: number, end: boolean) {
    const hit = index.point(at - Number(end))
    if (!hit) return
    const { node, offset } = hit
    const section = node.parentElement?.closest<HTMLElement>('section[data-block]')
    if (!section) return
    if (live) return runOffset(node, offset + Number(end))
    return readingOffset(
      node,
      offset + Number(end),
      section,
      blocks[Number(section.dataset.block)],
      source,
      end ? 'end' : 'start',
    )
  }
  for (const n of notes) {
    if (n.imagesOnly) continue
    const old = passages.get(n)
    if (n.at < 0) {
      if (old && old.from !== old.to) passages.delete(n)
      continue
    }
    const from = boundary(n.at, false),
      to = boundary(n.at + n.quote.length, true)
    if (from !== undefined && to !== undefined && to > from)
      passages.set(n, { from, to, binding: old?.binding ?? {} })
    else passages.delete(n)
  }
}

export function annotate(
  root: HTMLElement,
  notes: Mark[],
  textOnly = false,
  blocks?: Block[],
  source?: string,
) {
  const marks = [...root.querySelectorAll<HTMLElement>('mark')]
  const prev = annotateState.get(root)
  const noteKeyStamp = source !== undefined ? source : undefined
  if (textOnly && blocks && marks.length && notes.length) {
    let canFastSkip = !!prev
    const textNotes = new Map<string, Mark>()
    const extraNotes: Mark[] = []
    if (canFastSkip) {
      for (const n of notes) {
        if (passages.get(n)?.pending || (noteKeyStamp !== undefined && n.at >= 0 && !passages.has(n))) {
          canFastSkip = false
          break
        }
        if (n.imagesOnly || n.pictures?.length || n.at < 0 || !n.quote.length) {
          extraNotes.push(n)
          continue
        }
        if (n.repeat) extraNotes.push(n)
        textNotes.set(n.id, n)
      }
    }
    if (canFastSkip && marks.length === textNotes.size) {
      const seen = new Set<string>()
      for (const mark of marks) {
        const id = mark.dataset.note
        const note = id ? textNotes.get(id) : undefined
        if (
          !note ||
          seen.has(id!) ||
          !mark.isConnected ||
          mark.childElementCount ||
          mark.textContent !== note.quote ||
          mark.className !== note.kind ||
          mark.style.getPropertyValue('--ink') !== note.color
        ) {
          canFastSkip = false
          break
        }
        seen.add(id!)
      }
      if (canFastSkip && seen.size === textNotes.size) {
        const oldBlocks = prev!.blocks
        const minLen = Math.min(oldBlocks.length, blocks.length)
        let p = 0
        while (p < minLen && oldBlocks[p].html === blocks[p].html && oldBlocks[p].plain === blocks[p].plain)
          p++
        if (p === oldBlocks.length && p === blocks.length) {
          prev!.blocks = blocks
          return
        }
        let s = 0
        while (
          s < minLen - p &&
          oldBlocks[oldBlocks.length - 1 - s].html === blocks[blocks.length - 1 - s].html &&
          oldBlocks[oldBlocks.length - 1 - s].plain === blocks[blocks.length - 1 - s].plain
        )
          s++
        const oldEnd = oldBlocks.length - s
        const newEnd = blocks.length - s
        if (oldEnd - p <= 8 && newEnd - p <= 8) {
          let editStart = 0
          for (let i = 0; i < p; i++) editStart += prev!.plainLens[i]
          let oldLen = 0
          for (let i = p; i < oldEnd; i++) oldLen += prev!.plainLens[i]
          const editEnd = editStart + oldLen
          const newLens: number[] = []
          const newParts: string[] = []
          let newTotalLen = 0
          let safe = true
          // If images or unlinked/repeat notes exist, fall back if the edited
          // region touches any photo or repeats an affected quote.
          if (extraNotes.length) {
            const hasPhotoNote = extraNotes.some((n) => n.imagesOnly || n.pictures?.length)
            if (hasPhotoNote) {
              for (let i = p; i < oldEnd; i++) {
                if (oldBlocks[i].html.includes('class="photo"')) {
                  safe = false
                  break
                }
              }
              if (safe)
                for (let i = p; i < newEnd; i++) {
                  if (blocks[i].html.includes('class="photo"')) {
                    safe = false
                    break
                  }
                }
            }
          }
          if (safe)
            for (let i = p; i < newEnd; i++) {
              const sec = root.querySelector<HTMLElement>('section[data-block="' + i + '"]')
              if (!sec || sec.querySelector('mark')) {
                safe = false
                break
              }
              const nodes = textNodes(sec)
              let len = 0
              for (const node of nodes) {
                len += node.length
                newParts.push(node.data)
              }
              newLens.push(len)
              newTotalLen += len
            }
          if (safe) {
            const newText = newParts.join('')
            let oldHtmlJoined = ''
            if (extraNotes.length) {
              for (let i = p; i < oldEnd; i++) oldHtmlJoined += oldBlocks[i].html
            }
            for (const n of notes) {
              if (n.imagesOnly) continue
              if (n.at >= 0) {
                const nStart = n.at - 40
                const nEnd = n.at + n.quote.length + 40
                if (
                  editStart === editEnd
                    ? nStart < editStart && nEnd > editStart
                    : nEnd > editStart && nStart < editEnd
                ) {
                  safe = false
                  break
                }
              }
              if (n.quote.length && (newText.includes(n.quote) || (n.repeat && oldHtmlJoined.includes(n.quote)))) {
                safe = false
                break
              }
            }
          }
          if (safe) {
            const delta = newTotalLen - oldLen
            // Multiple split panes share the same Mark objects. Only apply the
            // delta once per (notes array, source text) snapshot.
            const alreadyApplied = noteKeyStamp !== undefined && notesShiftStamp.get(notes) === noteKeyStamp
            if (delta && !alreadyApplied) {
              for (const n of notes) {
                if (!n.imagesOnly && n.at >= editEnd) n.at += delta
              }
              if (noteKeyStamp !== undefined) notesShiftStamp.set(notes, noteKeyStamp)
            }
            prev!.plainLens.splice(p, oldEnd - p, ...newLens)
            prev!.blocks = blocks
            return
          }
        }
      }
    }
  }
  const photos = [...root.querySelectorAll<HTMLElement>('.photo')]
  for (const img of photos) {
    delete img.dataset.note
    delete img.dataset.pen
    img.style.removeProperty('--ink')
  }
  if (!notes.length) {
    annotateState.delete(root)
    return clearMarks(marks)
  }
  let nodes = textNodes(root)
  const index = textIndex(root, nodes),
    plain = index.plain
  if (blocks) {
    const plainLens = new Array<number>(blocks.length).fill(0)
    let lastParent: Element | null = null
    let lastIdx = -1
    for (const node of nodes) {
      const parent = node.parentElement
      if (parent !== lastParent) {
        lastParent = parent
        const fast = parent?.parentElement
        const sec =
          fast?.className === 'rendered'
            ? fast.parentElement
            : parent?.closest<HTMLElement>('section[data-block]')
        lastIdx = sec?.hasAttribute('data-block') ? Number(sec.getAttribute('data-block')) : -1
      }
      if (lastIdx >= 0 && lastIdx < plainLens.length) plainLens[lastIdx] += node.length
    }
    annotateState.set(root, { blocks, plainLens })
  } else {
    annotateState.delete(root)
  }
  const sections: Mark[] = []
  const groups = bySource(photos)
  if (blocks && source !== undefined) trackPassages(root, notes, index, blocks, source)
  else positionNotes(notes, plain, index.limits)
  if (noteKeyStamp !== undefined) notesShiftStamp.set(notes, noteKeyStamp)
  for (const n of notes) {
    let found = false
    for (const ref of n.pictures || []) {
      const img = resolveImage(index, groups, ref)
      if (!img) continue
      found = true
      img.dataset.note = n.id
      img.dataset.pen = n.kind
      img.style.setProperty('--ink', n.color)
    }
    if (n.imagesOnly) {
      n.at = found ? 0 : -1
      continue
    }
    if (n.at >= 0) sections.push(n)
  }
  // Unmarked edits can leave every annotation in its correct position.
  // Only skip the DOM rebuild after locating all notes against the new text.
  if (marks.length) {
    if (sameMarks(root, marks, sections, index)) return
    clearMarks(marks)
    nodes = textNodes(root)
  }
  // Walk the note boundaries once in document order.
  const spans = sections
    .filter((n) => n.quote.length)
    .map((n, order) => ({ from: n.at, to: n.at + n.quote.length, n, order }))
    .sort((a, b) => a.from - b.from)
  let next = 0,
    offset = 0
  let active: typeof spans = []
  for (const node of nodes) {
    const end = offset + node.length
    let fragment: DocumentFragment | undefined
    for (let at = offset; at < end;) {
      if (active.length) active = active.filter((s) => s.to > at)
      while (next < spans.length && spans[next].from <= at) {
        active.push(spans[next++])
        if (active.length > 1) active.sort((a, b) => a.order - b.order)
      }
      let until = Math.min(end, spans[next]?.from ?? end)
      for (const s of active) until = Math.min(until, s.to)
      if (!active.length && until === end && !fragment) break
      fragment ??= document.createDocumentFragment()
      let part: Node = document.createTextNode(node.data.slice(at - offset, until - offset))
      for (const seg of active) {
        const tag = document.createElement('mark')
        tag.dataset.note = seg.n.id
        tag.className = seg.n.kind
        if (root.isContentEditable || node.parentElement?.closest('a'))
          tag.dataset.tip = 'Alt + 单击查看或写心得'
        tag.style.setProperty('--ink', seg.n.color)
        tag.append(part)
        part = tag
      }
      // Keep one continuous outline across adjacent layout text nodes.
      const before = at === offset && node.previousSibling
      if (
        part instanceof HTMLElement &&
        before instanceof HTMLElement &&
        before.tagName === 'MARK' &&
        before.dataset.note === part.dataset.note
      )
        before.append(...part.childNodes)
      else fragment.append(part)
      at = until
    }
    if (fragment) node.replaceWith(fragment)
    offset = end
  }
}

export function useNotes(
  p: Pane,
  root: React.RefObject<HTMLDivElement | null>,
  blocks: Block[],
  finishBlock: () => void,
  format?: (mark: string) => void,
  insertLink?: () => void,
) {
  const m = meta(p.doc),
    [color, setColor] = useState(colors[0]),
    [sel, setSel] = useState<Selection | null>(null)
  const [bubble, setBubble] = useState<(Point & { note: Mark; draft?: boolean }) | null>(null)
  const hint = useRef<{ id: string; start: number } | null>(null)
  // Resolving stale offsets on first open can rebuild marks after a jump.
  // Resume both ends on the original timeline without scrolling a second time.
  function showLocation(id?: string) {
    const now = performance.now()
    if (id) hint.current = { id, start: now }
    if (!hint.current || !root.current) return
    const elapsed = now - hint.current.start
    if (elapsed >= hintDuration) {
      hint.current = null
      return
    }
    const result = locateNote(root.current.parentElement!, hint.current.id, elapsed)
    if (!result) hint.current = null
    return result
  }
  const attach = useRef<Mark | null>(null)
  function beginAttach(note: Mark) {
    attach.current = note
    window.getSelection()?.removeAllRanges()
    toast(attachHint)
  }
  const cancelAttach = React.useCallback(() => {
    if (!attach.current) return
    attach.current = null
    if (ui.toast === attachHint) toast('')
  }, [])
  const entry = useRef<TagEntry>(null)
  const pendingClick = useRef<number>(undefined)
  function cancelClick() {
    clearTimeout(pendingClick.current)
    pendingClick.current = undefined
  }
  useEffect(() => cancelClick, [p.mode, p.doc])
  function commitTags() {
    entry.current?.commit()
  }
  function dismiss(restoreFocus = false) {
    cancelClick()
    commitTags()
    setBubble(null)
    setSel(null)
    if (restoreFocus && active().id === p.id && active().mode !== 'read') actions[p.id]?.resumeEditor()
  }
  const show = React.useCallback(
    (n: Mark, el: Element) => {
      if (!n) return
      cancelAttach()
      setSel(null)
      setBubble({ ...point(target(el)), note: n })
    },
    [cancelAttach],
  )
  function clickMark(tag: HTMLElement, wait: boolean) {
    cancelClick()
    const open = () => {
      pendingClick.current = undefined
      const n = m.notes.find((item) => item.id === tag.dataset.note)
      if (n && tag.isConnected && s.active === p.id) show(n, tag)
    }
    // The second pointerdown cancels this before the popup can take focus
    // or cover the second click. Alt+click and keyboard activation are direct.
    if (wait) pendingClick.current = window.setTimeout(open, 280)
    else open()
  }
  function picture(img: HTMLElement) {
    if (!root.current) return
    const existing = m.notes.find((n) => n.id === img.dataset.note)
    if (existing && !attach.current) return show(existing, img)
    setSel({
      ...target(img),
      at: 0,
      quote: '图片 · ' + (img.querySelector('img')?.alt || '插图'),
      imagesOnly: true,
      images: [img],
    })
  }
  function select() {
    if (p.mode === 'raw' || !root.current) return
    const writer = root.current.closest('.sheets')?.querySelector<HTMLTextAreaElement>('textarea:focus')
    if (writer && writer.selectionStart !== writer.selectionEnd) {
      const from = writer.selectionStart
      const parts = projectMatches(
        root.current,
        blocks,
        writer.value,
        false,
      )([from], writer.selectionEnd - from).current(0)
      const first = parts[0],
        last = parts.at(-1)
      if (!first || !last) return setSel(null)
      const text = textIndex(root.current)
      const at = text.offset(first.startContainer, first.startOffset)
      const quote = text.plain.slice(at, text.offset(last.endContainer, last.endOffset))
      if (!quote.trim()) return setSel(null)
      const mirror = writer.parentElement!.querySelector<HTMLElement>('.mirror')!
      const range = sourceRange(mirror, from, writer.selectionEnd)
      if (!range) return setSel(null)
      setSel({ ...target(writer, range.getBoundingClientRect()), at, quote })
      return
    }
    const sel = window.getSelection()
    if (!sel?.rangeCount || sel.isCollapsed) return
    const r = sel.getRangeAt(0)
    if (!root.current.contains(r.commonAncestorContainer)) return
    const index = textIndex(root.current)
    const at = index.offset(r.startContainer, r.startOffset)
    const quote = index.plain.slice(at, index.offset(r.endContainer, r.endOffset))
    const photos = [...root.current.querySelectorAll<HTMLElement>('.photo')]
    const selected = photos.filter((img) => r.intersectsNode(img))
    if (!quote.trim() && !selected.length) return
    setSel({
      ...target(root.current, r.getBoundingClientRect()),
      at,
      quote: quote.trim() ? quote : '图片 · ' + selected.length + ' 张',
      images: selected,
      imagesOnly: !quote.trim(),
    })
  }
  function mark(kind: Mark['kind'], write = false) {
    if (!sel || !root.current) return
    // Sync can replace a note while the user is picking a new passage.
    const target = attach.current
    const prior = target && m.notes.find((item) => item.id === target.id)
    if (target && !prior) {
      cancelAttach()
      setSel(null)
      return toast('这条笔记已移除')
    }
    const n: Mark = prior || {
      id: uid(),
      memo: '',
      tags: [],
      kind,
      color,
      quote: '',
      before: '',
      after: '',
      at: 0,
    }
    n.quote = sel.quote
    if (prior) passages.delete(n)
    if (attach.current && n.margin) n.margin = { height: n.margin.height }
    const index = textIndex(root.current)
    const images = sel.images ?? []
    const groups = bySource(images.length ? [...root.current.querySelectorAll<HTMLElement>('.photo')] : [])
    n.pictures = images.map((img) => imageAnchor(index, groups, img))
    n.imagesOnly = sel.imagesOnly
    anchor(n, index.plain, sel.at, index.limits)
    if (write) {
      const existing = m.notes.findLast((item) => {
        if (!!item.imagesOnly !== !!n.imagesOnly) return false
        // A single click and a range can describe the same image with different captions.
        if (!n.imagesOnly && (item.at !== n.at || item.quote !== n.quote)) return false
        const refs = item.pictures ?? []
        return (
          refs.length === images.length &&
          refs.every((ref, i) => resolveImage(index, groups, ref) === images[i])
        )
      })
      setBubble({ note: existing ?? n, ...point(sel), draft: !existing })
    } else if (attach.current) setBubble({ note: n, ...point(sel) })
    else m.notes.push(n)
    cancelAttach()
    setSel(null)
    window.getSelection()?.removeAllRanges()
    finishBlock()
    if (!write) change(m)
  }
  const n = bubble?.note
  // A new selection previews the pen locally until the first text or tag.
  function updateNote() {
    if (bubble?.draft) {
      const { note } = bubble
      if (!note.memo.trim() && !note.tags.length) return setBubble({ ...bubble })
      m.notes.push(note)
      setBubble({ ...bubble, draft: false })
    }
    change(m)
  }
  useEffect(() => {
    if (!n || !root.current) return
    const focus = new Set<Element>()
    for (const tag of root.current.querySelectorAll('[data-note]')) {
      if (tag.getAttribute('data-note') !== n.id) continue
      const line = tag.closest('p,li,tr,pre,h1,h2,h3,h4,h5,h6,blockquote,section')
      if (line) focus.add(line)
    }
    focus.forEach((el) => el.classList.add('noteFocus'))
    return () => focus.forEach((el) => el.classList.remove('noteFocus'))
  }, [n, n?.kind, n?.color, p.mode, root])
  const activeFormats = (() => {
    if (!format || !sel || sel.imagesOnly || !root.current)
      return { bold: false, italic: false, strike: false, code: false }
    const s = getSelection()
    const node = s?.focusNode instanceof Element ? s.focusNode : s?.focusNode?.parentElement
    return {
      bold: !!node?.closest('strong,b'),
      italic: !!node?.closest('em,i'),
      strike: !!node?.closest('del,s'),
      code: !!node?.closest('code'),
    }
  })()
  const overlay = (
    <>
      {sel && (
        <NotePopup className="pop annotator" origin={sel} onMouseDown={(e) => e.preventDefault()}>
          {attach.current ? (
            <>
              <button className="primary" onClick={() => attach.current && mark(attach.current.kind)}>
                关联到此处
              </button>
              <button
                onClick={() => {
                  cancelAttach()
                  dismiss()
                }}
              >
                取消关联
              </button>
            </>
          ) : (
            <>
              {format && !sel.imagesOnly && (
                <>
                  <span className="noteFormat">
                    <Btn label="加粗" on={activeFormats.bold} onClick={() => format('**')}>
                      <Bold />
                    </Btn>
                    <Btn label="斜体" on={activeFormats.italic} onClick={() => format('*')}>
                      <Italic />
                    </Btn>
                    <Btn label="删除线" on={activeFormats.strike} onClick={() => format('~~')}>
                      <Strikethrough />
                    </Btn>
                    <Btn label="行内代码" on={activeFormats.code} onClick={() => format(String.fromCharCode(96))}>
                      <Code2 />
                    </Btn>
                    {insertLink && (
                      <Btn label="插入链接" onClick={insertLink}>
                        <Link2 />
                      </Btn>
                    )}
                  </span>
                  <i />
                </>
              )}
              <span>
                <Pens choose={mark} />
                <button className="writeMemo" onClick={() => mark('highlight', true)}>
                  <MessageSquarePlus aria-hidden />
                  写心得
                </button>
              </span>
              <i />
              <span>{colorsBar(color, setColor)}</span>
            </>
          )}
        </NotePopup>
      )}
      {bubble && n && (
        <MemoPopup origin={bubble} key={n.id} dismiss={() => dismiss(true)} updateNote={updateNote}>
          <MemoField note={n} onChange={updateNote} />
          <TagEditor
            ref={entry}
            label="笔记标签"
            value={n.tags}
            search={(name) => {
              if (!managed(p.doc)) return toast('请先将文档加入文档库')
              dismiss()
              ui.requestedTag = name
              ui.search = true
              emit()
            }}
            onChange={(next) => {
              n.tags = next
              updateNote()
            }}
          />
          {!bubble.draft && (
            <footer>
              <button
                onClick={() => {
                  dismiss()
                  beginAttach(n)
                }}
              >
                <Link2 aria-hidden />
                重新关联
              </button>
              <button
                data-danger
                onClick={async () => {
                  if (
                    await ask(
                      '删除心得？',
                      '将一并删除这处标记、心得和标签。文档原文不受影响。',
                      undefined,
                      ['删除', '取消'],
                      true,
                    )
                  ) {
                    m.notes = m.notes.filter((x) => x !== n)
                    setBubble(null)
                    change(m)
                  }
                }}
              >
                <Trash2 aria-hidden />
                删除心得
              </button>
            </footer>
          )}
        </MemoPopup>
      )}
    </>
  )
  const preview = ui.notes && s.active === p.id && p.mode === 'raw'
  React.useLayoutEffect(() => {
    if (p.mode !== 'raw' || !m.notes.length) return
    if (!preview && !m.notes.some((n) => !n.imagesOnly && (!passages.has(n) || passages.get(n)?.pending)))
      return
    const run = () => {
      const doc = docs[p.doc]
      if (!doc || p.mode !== 'raw') return
      const content = document.createElement('template')
      content.innerHTML =
        '<div>' +
        blocks
          .map(
            (b, i) => `<section class="paperBlock" data-block="${i}" data-from="${b.from}">${b.html}</section>`,
          )
          .join('') +
        '</div>'
      const view = content.content.firstElementChild as HTMLElement
      if (preview) {
        annotate(view, m.notes, false, blocks, doc.text)
        emit()
      } else trackPassages(view, m.notes, textIndex(view), blocks, doc.text)
    }
    if (preview || m.notes.length <= 20) {
      run()
      return
    }
    // Debounce inert template parsing for large note lists in raw source mode.
    const timer = window.setTimeout(run, 220)
    return () => clearTimeout(timer)
  }, [p.mode, p.doc, m.notes, blocks, preview])
  const drawer = ui.notes && p.doc && (
    <NoteList
      notes={m.notes}
      open={(item) => {
        const n = m.notes.find((n) => n.id === item.id)
        if (!n) return
        cancelAttach()
        dismiss()
        ui.notes = false
        push(p)
        if (p.mode === 'raw') mode(p, 'read')
        emit()
        if (item.at === -1) beginAttach(n)
        else requestAnimationFrame(() => actions[p.id]?.jump({ note: n.id }))
      }}
    />
  )
  return {
    visible: bubble?.draft ? [...m.notes, bubble.note] : m.notes,
    showLocation,
    dismiss,
    commitTags,
    show,
    clickMark,
    select,
    picture,
    overlay,
    drawer,
    cancelAttach,
    closePopup: () => {
      if (!attach.current && !sel && !bubble && !pendingClick.current) return false
      const hadBubble = !!bubble
      cancelAttach()
      dismiss(hadBubble)
      return true
    },
  }
}

const noteTypes = ['全部', '标注', '标签', '心得'] as const
type NoteType = (typeof noteTypes)[number]
function matchesType(n: Mark, type: NoteType) {
  if (type === '标注') return !n.memo.trim() && !n.tags.length
  if (type === '标签') return n.tags.length > 0
  if (type === '心得') return !!n.memo.trim()
  return true
}

export function NoteList({ notes, open }: { notes: Mark[]; open: (n: Mark) => void }) {
  const [query, setQuery] = useState('')
  const [type, setType] = useState<NoteType>('全部')
  const [tag, setTag] = useState('')
  const panel = useRef<HTMLDivElement>(null)
  const trigger = useRef(document.activeElement)
  function close() {
    ui.notes = false
    emit()
    if (active().mode !== 'read') actions[s.active]?.resumeEditor()
    else if (trigger.current instanceof HTMLElement) trigger.current.focus({ preventScroll: true })
  }
  React.useLayoutEffect(() => {
    panel.current!.scrollTop = 0
  }, [query, tag, type])
  const word = query.trim()
  const { labels, visible } = React.useMemo(() => {
    const filtered = notes.filter((n) => matchesType(n, type))
    const labels = [...new Set(filtered.flatMap((n) => n.tags))]
    const visible = filtered.flatMap((n) => {
      if (tag && !n.tags.includes(tag)) return []
      const quote = noteExcerpt(n.quote, word),
        memo = noteExcerpt(n.memo, word)
      if (
        word &&
        quote.highlight < 0 &&
        memo.highlight < 0 &&
        !n.tags.some((name) => firstMatch(name, word) >= 0)
      )
        return []
      return [{ n, quote, memo }]
    })
    return { labels, visible }
  }, [notes, type, tag, word])
  function navigate(e: React.KeyboardEvent<HTMLDivElement>) {
    if (
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229 ||
      e.altKey ||
      e.ctrlKey ||
      e.metaKey ||
      e.shiftKey
    )
      return
    const el = e.target as HTMLElement
    if (e.key === 'Escape' && !ui.menu) {
      e.preventDefault()
      close()
      return
    }
    if (e.key === 'Enter' && el instanceof HTMLInputElement && visible.length === 1) {
      e.preventDefault()
      if (!e.repeat) open(visible[0].n)
      return
    }
    if (!visible.length || (e.key !== 'ArrowUp' && e.key !== 'ArrowDown')) return
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('input, :scope > button'))
    const index = items.indexOf(el)
    if (index < 0) return
    e.preventDefault()
    const step = e.key === 'ArrowUp' ? -1 : 1
    items[(index + step + items.length) % items.length].focus()
  }
  return (
    <div className="pop notelist" onKeyDown={navigate} ref={panel}>
      <header>
        <strong>
          私人笔记 · {visible.length}
          {(type !== '全部' || tag || word) && ' / ' + notes.length}
        </strong>
        <Btn label="关闭" onClick={close}>
          <X />
        </Btn>
        {!!notes.length && (
          <input
            type="search"
            placeholder="搜索摘录、心得或标签"
            aria-label="搜索本篇笔记"
            autoFocus
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        )}
        {!!notes.length && (
          <div className="noteTypes" role="group" aria-label="笔记类型">
            {noteTypes.map((name) => (
              <button
                key={name}
                aria-pressed={type === name}
                title={name === '标注' ? '只看没有标签和心得的标记' : undefined}
                onClick={(e) => {
                  setType(name)
                  if (tag && !notes.some((n) => matchesType(n, name) && n.tags.includes(tag))) setTag('')
                  if (e.detail) panel.current?.querySelector('input')?.focus({ preventScroll: true })
                }}
              >
                {name}
              </button>
            ))}
          </div>
        )}
      </header>
      {!!labels.length && (
        <div className="tagRow noteFilters">
          {['', ...labels].map((name) => (
            <button
              key={name}
              title={name}
              aria-pressed={name === tag}
              onClick={() => setTag(name === tag ? '' : name)}
            >
              <span>{name || '全部标签'}</span>
            </button>
          ))}
        </div>
      )}
      {!!notes.length && !visible.length && <p>没有匹配的笔记</p>}
      {!notes.length && (
        <div className="empty">
          <StickyNote />
          选中文字或单击图片即可标记
        </div>
      )}
      {visible.map(({ n, quote, memo }) => (
        <button
          key={n.id}
          title={[quote.snippet, memo.snippet].filter(Boolean).join('\n')}
          style={{ borderLeftColor: n.color }}
          onClick={() => open(n)}
        >
          <b>
            {n.page ? <em className="notePage">P{n.page}</em> : null}
            {n.at === -1 ? '需重新关联 · ' : ''}
            <Snippet text={quote.snippet} word={word} highlight={quote.highlight} context />
          </b>
          {n.memo && (
            <span>
              <Snippet text={memo.snippet} word={word} highlight={memo.highlight} context />
            </span>
          )}
          <TagList labels={n.tags} selected={tag} />
        </button>
      ))}
    </div>
  )
}
