import React, { useLayoutEffect, useRef } from 'react'
import { MessageSquareText } from 'lucide-react'
import { trackPointer } from './common'
import { type Adjustment, type Position, lineOffset, measure, minHeight } from './marginLayout'
import type { Mark, Pane } from './model'
import { change, select } from './store'

type Layout = ReturnType<typeof measure>
type Item = Layout['entries'][number]

// Link only the two notes that changed. A single note can have multiple
// text runs, a photo and search highlights, all local to this reader.
function linkHover(layer: HTMLElement, layout: React.RefObject<Layout | null>) {
  const view = layer.parentElement!
  let hovered: EventTarget | null = null
  let focused: EventTarget | null = null
  let active: Item | undefined
  function lookup(target: EventTarget | null) {
    if (!(target instanceof Element) || !view.contains(target)) return
    const tag = target.closest<HTMLElement>('[data-memo],[data-note]')
    const id = tag?.dataset.memo ?? tag?.dataset.note
    const item = id ? layout.current?.items.get(id) : undefined
    if (item && !item.el.hidden) return item
  }
  function paint(item: Item | undefined, on: boolean) {
    if (!item) return
    item.el.toggleAttribute('data-linked', on)
    for (const mark of item.marks) {
      if (on) mark.dataset.linked = item.lines.length > 1 ? 'range' : ''
      else delete mark.dataset.linked
    }
  }
  function sync() {
    const next = lookup(hovered) ?? lookup(focused)
    if (active === next) return
    paint(active, false)
    paint(next, true)
    active = next
  }
  function point(e: PointerEvent) {
    if (e.pointerType === 'touch') return
    hovered = e.type === 'pointerover' ? e.target : e.relatedTarget
    sync()
  }
  function focus(e: FocusEvent) {
    focused =
      e.type === 'focusin' && e.target instanceof Element && e.target.matches(':focus-visible')
        ? e.target
        : null
    sync()
  }
  const events = new AbortController()
  const options = { capture: true, signal: events.signal }
  view.addEventListener('pointerover', point, options)
  view.addEventListener('pointerout', point, options)
  view.addEventListener('focusin', focus, options)
  view.addEventListener('focusout', focus, options)
  return {
    sync,
    dispose() {
      events.abort()
      paint(active, false)
    },
  }
}

function wheel(e: WheelEvent) {
  if (e.ctrlKey || !(e.target instanceof Element) || e.target.closest('.marginOrigin')) return
  const body = e.target.closest('.marginEntry')?.querySelector('span')
  if (!body || !body.clientHeight) return
  e.preventDefault()
  e.stopPropagation()
  body.scrollTop += e.deltaY * (e.deltaMode === 1 ? 21 : e.deltaMode === 2 ? body.clientHeight : 1)
}

function save(item: Item, next: Position) {
  item.note.margin = next
  change()
}

function adjust(item: Item) {
  const { el, index } = item
  return {
    el,
    index,
    top: parseFloat(el.style.top),
    height: el.offsetHeight,
    side: Number(el.dataset.side === 'right'),
  }
}

function commit(item: Item, value: Adjustment, kind: string) {
  const next = { ...item.note.margin }
  if (kind === 'origin') next.start = lineOffset(item, value.index)
  if (kind === 'height') next.height = value.height
  next.top = value.top - item.lines[value.index].y
  next.side = value.side ? 'right' : 'left'
  next.order = Date.now()
  save(item, next)
}

function kindOf(el: Element) {
  return el.closest('.marginGrip') ? 'height' : el.closest('.marginOrigin') ? 'origin' : 'move'
}

export function MarginNotes({
  paper,
  notes,
  show,
  pane,
}: {
  paper: React.RefObject<HTMLDivElement | null>
  notes: Mark[]
  show: (note: Mark, el: Element) => void
  pane: Pane
}) {
  const layer = useRef<HTMLDivElement>(null)
  const state = useRef<Layout | null>(null)
  const drag = useRef<ReturnType<typeof trackPointer> | null>(null)
  const suppress = useRef(false)
  const entries = notes.filter((n) => n.memo.trim())
  const enabled = !!entries.length
  useLayoutEffect(() => {
    const root = paper.current,
      el = layer.current
    if (!root || !el) return
    const highlight = linkHover(el, state)
    let frame = 0
    const update = () => {
      cancelAnimationFrame(frame)
      frame = 0
      drag.current?.abort()
      state.current = measure(el, root, notes)
      state.current.place()
      highlight.sync()
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(update)
    }
    const resize = new ResizeObserver(update)
    resize.observe(root)
    resize.observe(root.parentElement!)
    const changes = new MutationObserver((records) => {
      // Paint-only changes (e.g. caret colour) must not break capture.
      // ResizeObserver still invalidates the geometry on a real resize.
      if (drag.current && records.every((r) => r.attributeName === 'style')) {
        drag.current.signal.addEventListener('abort', schedule, { once: true })
      } else schedule()
    })
    changes.observe(root, { childList: true, subtree: true, attributeFilter: ['style', 'data-note'] })
    changes.observe(document.documentElement, { attributeFilter: ['style', 'data-theme'] })
    changes.observe(el, {
      childList: true,
      characterData: true,
      subtree: true,
      attributeFilter: ['data-placement'],
    })
    el.addEventListener('wheel', wheel, { passive: false })
    root.addEventListener('load', schedule, true)
    root.addEventListener('scroll', schedule, true)
    return () => {
      drag.current?.abort()
      highlight.dispose()
      state.current = null
      cancelAnimationFrame(frame)
      resize.disconnect()
      changes.disconnect()
      el.removeEventListener('wheel', wheel)
      root.removeEventListener('load', schedule, true)
      root.removeEventListener('scroll', schedule, true)
    }
  }, [paper, enabled, notes])

  if (!enabled) return null
  function find(el: Element) {
    const id = el.closest<HTMLElement>('.marginEntry')?.dataset.memo
    return id ? state.current?.items.get(id) : undefined
  }

  function start(e: React.PointerEvent) {
    e.stopPropagation()
    if (e.button !== 0 || !e.isPrimary || drag.current) return
    suppress.current = false
    const target = e.target as HTMLElement
    const layout = state.current,
      item = find(target)
    if (!item || !layout || layout.compact) return
    const handle = target.closest<HTMLElement>('button,[role=separator],[role=slider]')!
    const span = target.closest('span')
    if (span && e.clientX >= span.getBoundingClientRect().left + span.clientWidth) return
    const kind = kindOf(target)
    const initial = adjust(item),
      next = { ...initial }
    const view = layer.current!.parentElement!
    const bounds = view.getBoundingClientRect()
    const height = view.firstElementChild!.getBoundingClientRect().height
    const scroll = view.scrollTop,
      origin = e.clientY,
      startX = e.clientX
    const { docks, midX } = layout
    let pointer = origin,
      pointerX = startX,
      frame = 0,
      last = 0
    function paint(time: number) {
      frame = 0
      const travel = pointer - origin + view.scrollTop - scroll
      if (kind === 'height') {
        next.height = Math.max(minHeight, Math.min(layout!.maxHeight, Math.round(initial.height + travel)))
        next.top = Math.min(initial.top, height - next.height - 10)
      } else if (kind === 'move') {
        next.top = Math.max(8, Math.min(height - next.height - 10, initial.top + travel))
        if (docks) {
          // Use the pane's text midpoint, with a small dead zone so a
          // trembling pointer won't flip both columns on every frame.
          const dx = pointerX - bounds.left - midX
          if (Math.abs(dx) > 12) next.side = Number(dx > 0)
          if (time) {
            const x = Math.max(docks[0], Math.min(docks[1], docks[initial.side] + pointerX - startX))
            const shift = x - docks[next.side]
            // Keep the leader on the reserved slot. Only the read-only
            // bubble follows the pointer across the page.
            if (Math.abs(shift) > 26) item!.el.style.setProperty('--memo-drag-x', shift + 'px')
            else item!.el.style.removeProperty('--memo-drag-x')
            item!.el.toggleAttribute('data-floating', Math.abs(shift) > 26)
          }
        }
      } else {
        const y = pointer - bounds.top + view.scrollTop
        const lines = item!.lines
        const distance = (i: number) => Math.max(0, lines[i].rowTop - y, y - lines[i].y)
        let nearest = 0
        for (let i = 1; i < lines.length; i++) if (distance(i) < distance(nearest)) nearest = i
        next.index = nearest
      }
      layout!.place(next)
      // A selection can span more than one screen. Keep pointer capture
      // while exposing the remaining marked lines beyond the viewport.
      if (time && kind === 'origin') {
        const speed = Math.max(
          -1,
          Math.min(1, (pointer - Math.max(bounds.top + 32, Math.min(bounds.bottom - 32, pointer))) / 32),
        )
        if (speed && (speed < 0 ? next.index > 0 : next.index < item!.lines.length - 1)) {
          const before = view.scrollTop
          view.scrollTop += speed * (last ? Math.min(32, time - last) : 16)
          if (view.scrollTop !== before) frame = requestAnimationFrame(paint)
        }
        last = time
      }
    }
    function move(x: number, y: number) {
      pointer = y
      pointerX = x
      const horizontal = kind === 'move' && docks && Math.abs(x - startX) >= 5
      if (!suppress.current && Math.abs(y - origin) < 3 && !horizontal) return
      suppress.current = true
      item!.el.dataset.adjusting = kind
      frame ||= requestAnimationFrame(paint)
    }
    drag.current = trackPointer(
      e,
      move,
      (release) => {
        if (release) move(release.clientX, release.clientY)
        cancelAnimationFrame(frame)
        drag.current = null
        delete item.el.dataset.adjusting
        item.el.removeAttribute('data-floating')
        item.el.style.removeProperty('--memo-drag-x')
        if (!suppress.current) return
        if (release && item.el.isConnected) {
          paint(0)
          commit(item, next, kind)
        } else {
          if (view.isConnected) view.scrollTop = scroll
          layout.place()
        }
      },
      handle,
    )
  }

  function key(e: React.KeyboardEvent) {
    const target = e.target as HTMLElement
    const item = find(target),
      layout = state.current
    if (!item || !layout || layout.compact || drag.current) return
    const kind = kindOf(target)
    const up = e.key === 'ArrowUp',
      down = e.key === 'ArrowDown',
      home = e.key === 'Home',
      end = e.key === 'End'
    const body = item.el.querySelector('span')!
    const value = adjust(item)
    if (kind === 'move' && !e.altKey) {
      const step = body.clientHeight * 0.9
      if (home || end) body.scrollTop = home ? 0 : body.scrollHeight
      else if (up || down) body.scrollTop += up ? -21 : 21
      else if (e.key === 'PageUp' || e.key === 'PageDown') body.scrollTop += e.key === 'PageUp' ? -step : step
      else return
    } else {
      const horizontal = kind === 'move' && layout.docks && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')
      if (!horizontal && !up && !down && ((!home && !end) || kind === 'move')) return
      const adjustValue = (v: number, min: number, max: number, step: number) =>
        home ? min : end ? max : Math.max(min, Math.min(max, v + (up ? -step : step)))
      if (horizontal) value.side = Number(e.key === 'ArrowRight')
      else if (kind === 'origin') value.index = adjustValue(value.index, 0, item.lines.length - 1, 1)
      else if (kind === 'height') value.height = adjustValue(value.height, minHeight, layout.maxHeight, 21)
      else value.top = adjustValue(value.top, 8, layer.current!.clientHeight - value.height - 10, 21)
      layout.place(value)
      commit(item, value, kind)
    }
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      className="marginNotes"
      data-ui=""
      ref={layer}
      onPointerDown={start}
      onKeyDown={key}
      onClick={(e) => {
        e.stopPropagation()
        if (suppress.current && e.detail) return
        const target = e.target as Element,
          button = target.closest('button'),
          item = find(target)
        if (!button || !item) return
        select(pane)
        show(item.note, button)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        const target = e.target as Element,
          item = find(target)
        if (!item) return
        if (kindOf(target) === 'height') save(item, { start: item.note.margin?.start })
        if (kindOf(target) === 'origin') save(item, { height: item.note.margin?.height })
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {entries.map((n) => (
        <Preview key={n.id} id={n.id} text={n.memo} color={n.color} placement={JSON.stringify(n.margin)} />
      ))}
    </div>
  )
}

const Preview = React.memo(function Preview({
  id,
  text,
  color,
  placement,
}: {
  id: string
  text: string
  color: string
  placement?: string
}) {
  return (
    <div
      className="marginEntry"
      data-memo={id}
      data-placement={placement}
      style={{ '--memo-ink': color } as React.CSSProperties}
    >
      <svg aria-hidden="true">
        <path className="leader" />
      </svg>
      <button type="button" aria-label={'编辑心得，' + text}>
        <MessageSquareText aria-hidden="true" />
        <span>
          <bdi>{text}</bdi>
        </span>
      </button>
      <div
        className="marginGrip"
        role="separator"
        aria-label="调整气泡高度"
        aria-valuemin={minHeight}
        tabIndex={0}
      />
      <div
        className="marginOrigin"
        role="slider"
        aria-label="选择引线起始行"
        aria-orientation="vertical"
        aria-valuemin={1}
        tabIndex={0}
      />
    </div>
  )
})
