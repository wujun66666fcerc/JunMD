import { ListTree } from 'lucide-react'
import { memo, useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { useVirtualRows } from './virtualRows'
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

export type OutlineHeading = { level: number; from: number; title: string }

export function useOutline(
  p: Pane,
  blocks: Block[],
  multi: boolean,
  ready: boolean,
  customItems?: OutlineHeading[],
) {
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
  const empty = useMemo(
    () => multi && !(customItems ? customItems.length > 0 : blocks.some((b) => b.level)),
    [multi, blocks, customItems],
  )
  const editing = multi && ready && p.mode !== 'read'
  const [entry, setEntry] = useState<{ doc: string; empty: boolean }>()
  useLayoutEffect(() => {
    if (!editing) setEntry(undefined)
    else if (entry?.doc !== p.doc) setEntry({ doc: p.doc, empty })
  }, [editing, p.doc, entry, empty])
  const plain = editing && entry?.doc === p.doc ? entry.empty : empty
  const transient = ui.focus || (multi && ((!p.dock && compact) || plain))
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
      if (transient || document.activeElement?.closest<HTMLElement>('.outline')?.dataset.owner === p.id)
        dismiss()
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
    const panel = [...document.querySelectorAll<HTMLElement>('.outline[data-owner]')].find(
      (el) => el.dataset.owner === p.id,
    )
    if (!panel) return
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
    <Outline
      key={p.doc}
      p={p}
      blocks={blocks}
      customItems={customItems}
      notify={notify}
      dismiss={transient ? dismiss : undefined}
    />
  ) : null
  return { paneRef, notify, showOutline, toggleOutline, outline }
}

// Keep a full index for navigation. The list itself needs only the current
// viewport, a screen either side and the focused and reading positions.
const rowHeight = 32

function chapters(blocks: OutlineHeading[], folds: number[]) {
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
      data-level={level}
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
  customItems,
  notify,
  dismiss,
}: {
  p: Pane
  blocks: Block[]
  customItems?: OutlineHeading[]
  notify: ChapterListener
  dismiss?: (jump?: boolean) => void
}) {
  const [filterText, setFilterText] = useState('')
  const allItems = useMemo(() => chapters(customItems ?? blocks, p.fold), [customItems, blocks, p.fold])
  const items = useMemo(() => {
    const q = filterText.trim().toLowerCase()
    if (!q) return allItems
    return allItems.filter((item) => item.title.toLowerCase().includes(q))
  }, [allItems, filterText])
  const allFoldable = useMemo(
    () => (customItems ?? blocks).filter((b) => b.level > 0).map((b) => b.from),
    [customItems, blocks],
  )
  const hasFolded = p.fold.length > 0
  const [current, setCurrent] = useState(() => chapterAt(items, p.spot.offset))
  const [focused, setFocused] = useState(-1)
  const { list, scrolled, reveal, focusRow, indices, destination } = useVirtualRows(rowHeight, 24)
  const previous = useRef<number>(undefined)
  useLayoutEffect(() => {
    const view = list.current!
    notify.current = (offset) => {
      const i = chapterAt(items, offset)
      if (i === previous.current) return
      previous.current = i
      setCurrent(i)
      if (i >= 0 && !view.contains(document.activeElement)) reveal(i)
    }
    notify.current(p.spot.offset)
    return () => {
      notify.current = null
    }
  }, [items, notify, reveal, p])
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
    let next = destination(e.key, i, items.length)
    if (e.key === 'ArrowRight') {
      next = i
      if (item.sub) {
        if (item.fold) toggle(i)
        else next++
      }
    } else if (e.key === 'ArrowLeft') {
      next = i
      if (item.sub && !item.fold) toggle(i)
      else {
        next--
        while (next >= 0 && items[next].level >= item.level) next--
      }
    }
    if (next === undefined) return
    e.preventDefault()
    if (!items[next]) return
    const view = list.current!
    focusRow(next)
    view
      .querySelector<HTMLElement>('[data-heading="' + next + '"] > button:last-child')
      ?.focus({ preventScroll: true })
  }
  function indexOf(target: EventTarget) {
    return Number((target as Element).closest<HTMLElement>('[data-heading]')?.dataset.heading)
  }
  const entry = focused >= 0 && items[focused] ? focused : Math.max(0, current)
  const rows = indices(items.length, entry, current)
  return (
    <Sidebar p={p} dismiss={dismiss}>
      {allItems.length > 0 && (
        <div className="outlineTools">
          <input
            aria-label="筛选大纲"
            placeholder="筛选标题…"
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape' && filterText) {
                e.stopPropagation()
                setFilterText('')
              }
            }}
          />
          <button
            type="button"
            className="outlineFoldBtn"
            onClick={() => {
              p.fold = hasFolded ? [] : allFoldable
              change()
            }}
          >
            {hasFolded ? '展开' : '折叠'}
          </button>
        </div>
      )}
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
          select(p)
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
            <ListTree />
            {customItems !== undefined ? '暂无章节目录' : '用 # 加空格创建标题'}
          </div>
        )}
      </div>
    </Sidebar>
  )
}
