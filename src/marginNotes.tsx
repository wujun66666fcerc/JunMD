import React, { useLayoutEffect, useRef, useState } from 'react'
import { MessageSquareText } from 'lucide-react'
import { trackPointer } from './common'
import { type Adjustment, type Position, lineOffset, measure, minHeight } from './marginLayout'
import type { Mark, Meta, Pane } from './model'
import { change, meta, select } from './store'
import { layoutParts, longRun } from './textRuns'
import { excerptEdge } from './graphemes'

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
  const body = e.target.closest('textarea') ?? e.target.closest('.marginEntry')?.querySelector('span')
  if (!body || !body.clientHeight) return
  e.preventDefault()
  e.stopPropagation()
  body.scrollTop += e.deltaY * (e.deltaMode === 1 ? 21 : e.deltaMode === 2 ? body.clientHeight : 1)
}

function save(item: Item, next: Position, record: Meta) {
  item.note.margin = next
  change(record)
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

function commit(item: Item, value: Adjustment, kind: string, record: Meta) {
  const next = { ...item.note.margin }
  if (kind === 'origin') next.start = lineOffset(item, value.index)
  if (kind === 'height') next.height = value.height
  next.top = value.top - item.lines[value.index].y
  next.side = value.side ? 'right' : 'left'
  next.order = Date.now()
  save(item, next, record)
}

function kindOf(el: Element) {
  return el.closest('.marginGrip') ? 'height' : el.closest('.marginOrigin') ? 'origin' : 'move'
}

type Inline = { note: Mark; text: string; at: number; scroll: number; record: Meta }

function InlineMemo({ edit, finish }: { edit: Inline; finish: () => void }) {
  const input = useRef<HTMLTextAreaElement>(null)
  useLayoutEffect(() => {
    const el = input.current!
    el.focus({ preventScroll: true })
    el.setSelectionRange(edit.at, edit.at)
    el.scrollTop = edit.scroll
    // Some reader controls prevent the default focus change on pointerdown.
    const outside = (e: PointerEvent) => {
      if (e.target !== el) el.blur()
    }
    document.addEventListener('pointerdown', outside, true)
    return () => document.removeEventListener('pointerdown', outside, true)
  }, [edit])
  return (
    <div className="marginEdit">
      <textarea
        aria-label="原位编辑心得"
        ref={input}
        dir="auto"
        defaultValue={edit.text}
        onChange={(e) => {
          edit.note.memo = e.currentTarget.value
          change(edit.record)
        }}
        onKeyDown={(e) => {
          e.stopPropagation()
          if (!e.nativeEvent.isComposing && (e.key === 'Escape' || (e.ctrlKey && e.key === 'Enter'))) {
            e.preventDefault()
            e.currentTarget.blur()
          }
        }}
        onBlur={(e) => {
          const preview = e.currentTarget.closest('.marginEntry')!.querySelector('span')!
          preview.scrollTop = e.currentTarget.scrollTop
          finish()
        }}
      />
    </div>
  )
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
  const record = meta(pane.doc)
  const state = useRef<Layout | null>(null)
  const drag = useRef<ReturnType<typeof trackPointer> | null>(null)
  const suppress = useRef(false)
  const pending = useRef<number | undefined>(undefined)
  const [inline, setInline] = useState<Inline | null>(null)
  const entries = notes.filter((n) => n.memo.trim() || n === inline?.note)
  const enabled = !!entries.length
  function cancelClick() {
    clearTimeout(pending.current)
    pending.current = undefined
  }
  useLayoutEffect(() => {
    const root = paper.current
    if (!root) return
    if (enabled) root.dataset.hasMargins = '1'
    else delete root.dataset.hasMargins
    return () => {
      delete root.dataset.hasMargins
    }
  }, [paper, enabled])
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
      const editor = el.querySelector('textarea')
      if (editor && (state.current.compact || editor.closest('[hidden]'))) editor.blur()
      highlight.sync()
    }
    const schedule = () => {
      frame ||= requestAnimationFrame(update)
    }
    const onScroll = (e: Event) => {
      const target = e.target
      if (target instanceof Element && target.matches('.wide,.codebox,pre')) return
      schedule()
    }
    const resize = new ResizeObserver(update)
    resize.observe(root)
    resize.observe(root.parentElement!)
    const changes = new MutationObserver((records) => {
      // Paint-only changes (e.g. caret colour) must not break capture.
      // ResizeObserver still invalidates the geometry on a real resize.
      if (drag.current && records.every((r) => r.attributeName === 'style')) {
        drag.current.signal.addEventListener('abort', schedule, { once: true })
        return
      }
      // Ignore background content-visibility sizing writes on paperGroups.
      const relevant = records.some((r) => {
        if (r.type === 'attributes') {
          if (r.attributeName === 'style' && r.target instanceof HTMLElement && r.target.classList.contains('paperGroup'))
            return false
          return true
        }
        if (r.type === 'childList') {
          const target = r.target as Element
          if (
            target.closest?.('section') &&
            !target.closest?.('section')?.querySelector('[data-note]') &&
            !Array.from(r.addedNodes).some((n) => n instanceof Element && (n.hasAttribute('data-note') || n.querySelector('[data-note]'))) &&
            !Array.from(r.removedNodes).some((n) => n instanceof Element && (n.hasAttribute('data-note') || n.querySelector('[data-note]')))
          )
            return false
          return true
        }
        return true
      })
      if (!relevant) return
      schedule()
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
    document.addEventListener('pointerdown', cancelClick, true)
    document.addEventListener('keydown', cancelClick, true)
    root.addEventListener('load', schedule, true)
    root.addEventListener('scroll', onScroll, true)
    return () => {
      cancelClick()
      document.removeEventListener('pointerdown', cancelClick, true)
      document.removeEventListener('keydown', cancelClick, true)
      drag.current?.abort()
      highlight.dispose()
      state.current = null
      cancelAnimationFrame(frame)
      resize.disconnect()
      changes.disconnect()
      el.removeEventListener('wheel', wheel)
      root.removeEventListener('load', schedule, true)
      root.removeEventListener('scroll', onScroll, true)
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
    if (target.closest('.marginEdit')) return
    const layout = state.current,
      item = find(target)
    if (!item || !layout || layout.compact) return
    const handle = target.closest<HTMLElement>('button,[role=separator],[role=slider]')!
    const span = target.closest('button > span')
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
          commit(item, next, kind, record)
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
      commit(item, value, kind, record)
    }
    e.preventDefault()
    e.stopPropagation()
  }

  return (
    <div
      // Measure the gutter before laying out any preview text. A narrow
      // pane only ever shows the icons.
      className="marginNotes compact"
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
        cancelClick()
        if (!e.detail || state.current?.compact) return show(item.note, button)
        if (e.detail > 1) return
        // Opening on the first click would cover the text before dblclick.
        pending.current = window.setTimeout(() => {
          pending.current = undefined
          if (button.isConnected && !item.el.hidden) show(item.note, button)
        }, 320)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        const target = e.target as Element,
          item = find(target)
        if (!item) return
        if (target.closest('button') && !state.current?.compact && !suppress.current) {
          cancelClick()
          const body = item.el.querySelector('bdi')!
          const hit = document.caretRangeFromPoint(e.clientX, e.clientY)
          const text = item.note.memo
          let at = text.length
          if (hit && body.contains(hit.startContainer)) {
            hit.setStart(body, 0)
            at = hit.toString().length
          }
          select(pane)
          setInline({ note: item.note, text, at, scroll: body.parentElement!.scrollTop, record })
        }
        if (kindOf(target) === 'height') save(item, { start: item.note.margin?.start }, record)
        if (kindOf(target) === 'origin') save(item, { height: item.note.margin?.height }, record)
      }}
      onContextMenu={(e) => {
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      {entries.map((n) => (
        <Preview
          key={n.id}
          id={n.id}
          text={inline?.note === n ? inline.text : n.memo}
          color={n.color}
          placement={JSON.stringify(n.margin)}
        >
          {inline?.note === n && <InlineMemo edit={inline} finish={() => setInline(null)} />}
        </Preview>
      ))}
    </div>
  )
}

const Preview = React.memo(function Preview({
  id,
  text,
  color,
  placement,
  children,
}: {
  id: string
  text: string
  color: string
  placement?: string
  children?: React.ReactNode
}) {
  // The tallest card shows 30 lines. Keep the full text and accessible
  // name, but only lay out the tail when the reader reaches this card.
  const end = text.length >= longRun ? excerptEdge(text, 1024, true) : text.length
  const expand =
    end < text.length
      ? (e: React.SyntheticEvent<HTMLElement>) => {
          e.currentTarget.querySelector('bdi > span[hidden]')?.removeAttribute('hidden')
        }
      : undefined
  return (
    <div
      className="marginEntry"
      onFocus={expand}
      onPointerEnter={expand}
      onWheelCapture={expand}
      data-memo={id}
      data-placement={placement}
      style={{ '--memo-ink': color } as React.CSSProperties}
    >
      <svg aria-hidden="true">
        <path className="leader" />
      </svg>
      <button type="button" aria-label={'编辑心得，' + text} inert={!!children}>
        <MessageSquareText aria-hidden="true" />
        <span>
          <bdi>
            {text.slice(0, end)}
            {end < text.length && <span hidden>{layoutParts(text.slice(end))}</span>}
          </bdi>
        </span>
      </button>
      {children}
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
