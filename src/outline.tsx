import { ListTree } from 'lucide-react'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { Arrow, Btn, Sidebar } from './common'
import type { Block } from './markdown'
import type { Pane } from './model'
import { hint } from './shortcuts'
import { actions, capture, change, s, select, ui } from './store'

export function OutlineButton({ p, open }: { p: Pane; open: boolean }) {
  return (
    <Btn
      label="章节大纲"
      data-tip={['章节大纲', hint('outline', s.shortcuts)].filter(Boolean).join(' · ')}
      cls={open ? 'on' : ''}
      aria-expanded={open}
      onClick={(e) => {
        select(p)
        actions[p.id]?.toggleOutline(e.detail === 0)
      }}
    >
      <ListTree />
    </Btn>
  )
}

export function useOutline(p: Pane, blocks: Block[], multi: boolean, ready: boolean) {
  const paneRef = useRef<HTMLDivElement>(null)
  const notify = useRef<((offset: number) => void) | null>(null)
  const [compact, setCompact] = useState(false)
  useLayoutEffect(() => {
    if (!multi) return
    const el = paneRef.current!
    const resize = () => setCompact(el.clientWidth < 380)
    const observer = new ResizeObserver(resize)
    resize()
    observer.observe(el)
    return () => observer.disconnect()
  }, [multi])

  // Leave empty splits to the document. Keep the line width stable when
  // writing the first heading or removing the last one.
  const empty = useMemo(() => multi && !blocks.some((b) => b.level), [multi, blocks])
  const editing = multi && ready && p.mode !== 'read'
  const [entry, setEntry] = useState<{ doc: string; empty: boolean }>()
  useLayoutEffect(() => {
    if (!editing) setEntry(undefined)
    else if (entry?.doc !== p.doc) setEntry({ doc: p.doc, empty })
  }, [editing, p.doc, entry, empty])
  const plain = editing && entry?.doc === p.doc ? entry.empty : empty
  const transient = ui.focus || (multi && (compact || plain))
  const [peek, setPeek] = useState<{ doc: string; focus: boolean }>()
  const here = peek?.doc === p.doc && s.active === p.id
  const showOutline = ready && (transient ? here && peek?.focus === ui.focus : p.outline)
  const restore = useRef<HTMLElement | null>(null)
  const focusOnOpen = useRef(false)
  const dismiss = useCallback(
    (jump = false) => {
      setPeek(undefined)
      const el = restore.current
      restore.current = null
      if (jump) return
      if (el?.matches('.live,.writer')) actions[p.id]?.resumeEditor()
      else if (el?.isConnected) el.focus({ preventScroll: true })
    },
    [p],
  )
  function toggleOutline(keyboard: boolean) {
    if (!ready) return
    if (showOutline) {
      if (transient || paneRef.current?.querySelector('.outline')?.contains(document.activeElement)) dismiss()
    } else {
      restore.current = document.activeElement as HTMLElement
      focusOnOpen.current = keyboard
      if (transient) setPeek({ doc: p.doc, focus: ui.focus })
    }
    if (!transient) {
      capture()
      p.outline = !p.outline
      change()
    }
  }
  useLayoutEffect(() => {
    if (!showOutline || !focusOnOpen.current) return
    focusOnOpen.current = false
    const panel = paneRef.current!.querySelector('.outline')!
    const target =
      panel.querySelector<HTMLElement>('.heading.current > button:last-child') ||
      panel.querySelector<HTMLElement>('.heading > button:last-child') ||
      panel.querySelector<HTMLElement>('button')
    target?.focus({ preventScroll: true })
  }, [showOutline])
  useLayoutEffect(() => {
    if (!peek) return
    if (here && peek.focus !== ui.focus) return dismiss()
    if (!transient || !showOutline) {
      restore.current = null
      setPeek(undefined)
      return
    }
    const outside = (e: Event) => {
      if (!(e.target as Element).closest('.transient,.paneTitle [aria-label="章节大纲"]')) setPeek(undefined)
    }
    const escape = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.isComposing || e.defaultPrevented || document.querySelector('dialog[open]'))
        return
      e.preventDefault()
      dismiss()
    }
    window.addEventListener('mousedown', outside)
    window.addEventListener('focusin', outside)
    window.addEventListener('keydown', escape, true)
    return () => {
      window.removeEventListener('mousedown', outside)
      window.removeEventListener('focusin', outside)
      window.removeEventListener('keydown', escape, true)
    }
  }, [peek, here, ui.focus, transient, showOutline, dismiss])
  const outline = showOutline ? (
    <Outline key={p.doc} p={p} blocks={blocks} notify={notify} dismiss={transient ? dismiss : undefined} />
  ) : null
  return { paneRef, notify, showOutline, toggleOutline, outline }
}

// Keep a full index for navigation. The list itself needs only the current
// viewport, a screen either side and the focused and reading positions.
const rowHeight = 32,
  group = 24

function chapters(blocks: Block[], folds: number[]) {
  const folded = new Set(folds)
  const items: { from: number; title: string; level: number; fold: boolean; sub: boolean }[] = []
  let skip = 7
  for (const { level, from, title } of blocks) {
    if (!level || level > skip) continue
    const parent = items.at(-1)
    if (parent && parent.level < level) {
      parent.sub = true
      if (parent.fold) {
        skip = parent.level
        continue
      }
    }
    skip = 7
    items.push({ level, from, title: title || '未命名标题', sub: false, fold: folded.has(from) })
  }
  return items
}

function chapterAt(items: ReturnType<typeof chapters>, offset: number) {
  let lo = 0,
    hi = items.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (items[mid].from <= offset) lo = mid + 1
    else hi = mid
  }
  return lo - 1
}

function reveal(list: HTMLElement, index: number) {
  const top = index * rowHeight
  if (top < list.scrollTop) list.scrollTop = top
  else if (top + rowHeight > list.scrollTop + list.clientHeight)
    list.scrollTop = top + rowHeight - list.clientHeight
}

const Heading = memo(function Heading({
  i,
  count,
  level,
  title,
  fold,
  sub,
  current,
  entry,
}: {
  i: number
  count: number
  level: number
  title: string
  fold: boolean
  sub: boolean
  current: boolean
  entry: boolean
}) {
  return (
    <div
      role="listitem"
      aria-posinset={i + 1}
      aria-setsize={count}
      className={'heading' + (current ? ' current' : '')}
      data-heading={i}
      style={{ top: i * rowHeight, height: rowHeight - 1, paddingLeft: 4 + 13 * (level - 1) }}
    >
      {sub ? (
        <Btn tabIndex={-1} aria-expanded={!fold} label={fold ? '展开子章节' : '折叠子章节'}>
          <Arrow fold={fold} />
        </Btn>
      ) : (
        <i />
      )}
      <button
        tabIndex={entry ? 0 : -1}
        aria-current={current ? 'location' : undefined}
        aria-expanded={sub ? !fold : undefined}
        title={title}
      >
        {title}
      </button>
    </div>
  )
})

type ChapterListener = React.MutableRefObject<((offset: number) => void) | null>
function Outline({
  p,
  blocks,
  notify,
  dismiss,
}: {
  p: Pane
  blocks: Block[]
  notify: ChapterListener
  dismiss?: (jump?: boolean) => void
}) {
  const list = useRef<HTMLDivElement>(null)
  const items = useMemo(() => chapters(blocks, p.fold), [blocks, p.fold])
  const [current, setCurrent] = useState(() => chapterAt(items, p.spot.offset))
  const [focused, setFocused] = useState(-1)
  const [range, setRange] = useState({ start: 0, end: group * 3 })
  const measure = useCallback(() => {
    const view = list.current!
    const page = Math.floor(view.scrollTop / rowHeight / group) * group
    const start = Math.max(0, page - group)
    const end = page + 2 * group + Math.ceil(view.clientHeight / rowHeight)
    setRange((last) => (last.start === start && last.end === end ? last : { start, end }))
  }, [])
  useLayoutEffect(() => {
    const observer = new ResizeObserver(measure)
    observer.observe(list.current!)
    measure()
    return () => observer.disconnect()
  }, [measure])
  function scrolled(e: React.UIEvent<HTMLDivElement>) {
    const { scrollTop, clientHeight } = e.currentTarget
    // A scrollbar jump can skip the buffer in a single frame.
    if (scrollTop < range.start * rowHeight || scrollTop + clientHeight > range.end * rowHeight)
      flushSync(measure)
    else measure()
  }
  const previous = useRef<number>(undefined)
  useLayoutEffect(() => {
    const view = list.current!
    notify.current = (offset) => {
      const i = chapterAt(items, offset)
      if (i === previous.current) return
      previous.current = i
      setCurrent(i)
      if (i >= 0 && !view.contains(document.activeElement)) {
        reveal(view, i)
        measure()
      }
    }
    notify.current(p.spot.offset)
    return () => {
      notify.current = null
    }
  }, [items, notify, measure, p])
  function toggle(i: number) {
    const { from, fold } = items[i]
    p.fold = fold ? p.fold.filter((n) => n !== from) : [...p.fold, from]
    change()
  }
  function navigate(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.altKey || e.ctrlKey || e.metaKey || e.shiftKey || e.nativeEvent.isComposing) return
    const i = indexOf(e.target)
    const item = items[i]
    if (!item) return
    let next = i
    switch (e.key) {
      case 'ArrowDown':
        next++
        break
      case 'ArrowUp':
        next--
        break
      case 'Home':
        next = 0
        break
      case 'End':
        next = items.length - 1
        break
      case 'ArrowRight':
        if (item.sub) {
          if (item.fold) toggle(i)
          else next++
        }
        break
      case 'ArrowLeft':
        if (item.sub && !item.fold) toggle(i)
        else {
          next--
          while (next >= 0 && items[next].level >= item.level) next--
        }
        break
      default:
        return
    }
    e.preventDefault()
    if (!items[next]) return
    const view = list.current!
    reveal(view, next)
    if (next < range.start || next >= range.end) flushSync(measure)
    view
      .querySelector<HTMLElement>('[data-heading="' + next + '"] > button:last-child')
      ?.focus({ preventScroll: true })
  }
  function indexOf(target: EventTarget) {
    return Number((target as Element).closest<HTMLElement>('[data-heading]')?.dataset.heading)
  }
  const entry = focused >= 0 && items[focused] ? focused : Math.max(0, current)
  const rows: number[] = []
  for (let i = range.start; i < Math.min(range.end, items.length); i++) rows.push(i)
  for (const pin of [entry, current]) {
    if (!items[pin] || rows.includes(pin)) continue
    rows.push(pin)
  }
  rows.sort((a, b) => a - b)
  return (
    <Sidebar p={p} dismiss={dismiss}>
      <div
        className="headings scroller"
        ref={list}
        onScroll={scrolled}
        onKeyDown={navigate}
        onFocus={(e) => setFocused(indexOf(e.target))}
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget)) setFocused(-1)
        }}
        onClick={(e) => {
          const i = indexOf(e.target)
          if (!items[i]) return
          if ((e.target as Element).closest('.btn')) return toggle(i)
          actions[p.id]?.jump({ offset: items[i].from, remember: true, focus: e.detail === 0 })
          dismiss?.(true)
        }}
      >
        {items.length ? (
          <div
            role="list"
            aria-label="章节"
            style={{ position: 'relative', height: items.length * rowHeight }}
          >
            {rows.map((i) => {
              const { level, title, fold, sub } = items[i]
              return (
                <Heading
                  key={i}
                  i={i}
                  count={items.length}
                  level={level}
                  title={title}
                  fold={fold}
                  sub={sub}
                  current={i === current}
                  entry={i === entry}
                />
              )
            })}
          </div>
        ) : (
          <div className="empty">
            <ListTree />用 # 加空格创建标题
          </div>
        )}
      </div>
    </Sidebar>
  )
}
