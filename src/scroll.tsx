import React, { useLayoutEffect, useRef } from 'react'
import { trackPointer } from './common'

// Keep native wheel, touch and keyboard scrolling. Dragging anywhere on the rail is relative.
export function Rail({ view, label }: { view: React.RefObject<HTMLDivElement | null>; label: string }) {
  const rail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const sc = view.current,
      track = rail.current!
    if (!sc) return
    const thumb = track.firstElementChild as HTMLElement
    function update() {
      const size = sc!.clientHeight,
        limit = sc!.scrollHeight - size
      track.hidden = limit <= 0
      if (limit <= 0) return
      const h = Math.min(size * 0.8, Math.max(52, (size * size) / sc!.scrollHeight))
      thumb.style.height = h + 'px'
      thumb.style.transform = 'translateY(' + ((size - h) * sc!.scrollTop) / limit + 'px)'
      track.setAttribute('aria-valuenow', String(Math.round((100 * sc!.scrollTop) / limit)))
    }
    function wheel(e: WheelEvent) {
      e.preventDefault()
      sc!.scrollTop += e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? sc!.clientHeight : 1)
    }
    const obs = new ResizeObserver(update)
    obs.observe(sc)
    if (sc.firstElementChild) obs.observe(sc.firstElementChild)
    sc.addEventListener('scroll', update)
    track.addEventListener('wheel', wheel, { passive: false })
    update()
    return () => {
      obs.disconnect()
      sc.removeEventListener('scroll', update)
      track.removeEventListener('wheel', wheel)
    }
  }, [view])
  return (
    <div
      className="rail"
      ref={rail}
      role="scrollbar"
      aria-label={label}
      aria-orientation="vertical"
      aria-valuemin={0}
      aria-valuemax={100}
      tabIndex={0}
      onBlur={(e) => delete e.currentTarget.dataset.pointer}
      onKeyDown={(e) => {
        const sc = view.current!,
          step = sc.clientHeight * 0.9
        const delta: Record<string, number> = {
          Home: -sc.scrollHeight,
          End: sc.scrollHeight,
          ArrowUp: -40,
          ArrowDown: 40,
          PageUp: -step,
          PageDown: step,
        }
        if (e.key in delta) {
          e.preventDefault()
          delete e.currentTarget.dataset.pointer
          sc.scrollTop += delta[e.key]
        }
      }}
      onPointerDown={(e) => {
        if (e.button !== 0 || !e.isPrimary) return
        const sc = view.current!,
          track = e.currentTarget,
          thumb = track.firstElementChild as HTMLElement
        // The entire rail is a relative drag handle. Focusing it must leave
        // both the reading position and the editor's selection untouched.
        // Scripted focus during pointerdown can keep :focus-visible in
        // WebView2 even after release. Keep the rail usable with the keys.
        track.dataset.pointer = ''
        track.focus({ preventScroll: true })
        const ratio =
          (sc.scrollHeight - sc.clientHeight) / (track.clientHeight - thumb.getBoundingClientRect().height)
        const origin = sc.scrollTop
        const start = e.clientY
        let lastY = start,
          top = origin,
          actual = origin,
          dragging = e.target !== track
        const follow = (y: number) => {
          if (y === lastY || (!dragging && Math.abs(y - start) < 3)) return
          dragging = true
          // Account for wheel input while held, and allow immediate reversal
          // after reaching either end without an invisible overshoot.
          top += sc.scrollTop - actual
          top = Math.max(0, Math.min(sc.scrollHeight - sc.clientHeight, top + (y - lastY) * ratio))
          sc.scrollTop = top
          actual = sc.scrollTop
          lastY = y
        }
        track.classList.add('held')
        trackPointer(
          e,
          (_x, y) => follow(y),
          (release) => {
            if (release) follow(release.clientY)
            else sc.scrollTop = origin
            track.classList.remove('held')
          },
        )
      }}
    >
      <div />
    </div>
  )
}

// Vertical coordinates of source and output often differ by many pages (e.g. a large image).
// Interpolate only between corresponding Markdown blocks, never between whole-document percentages.
export function align(from: HTMLElement, to: HTMLElement) {
  const a = from.querySelector('.mirror,.paper')?.children
  const b = to.querySelector('.mirror,.paper')?.children
  if (!a?.length || a.length !== b?.length) return
  const max = from.scrollHeight - from.clientHeight
  const y = from.scrollTop
  if (y <= 0 || y >= max) {
    to.scrollTop = y <= 0 ? 0 : to.scrollHeight - to.clientHeight
    return
  }
  const top = (items: HTMLCollection, i: number, view: HTMLElement) => {
    if (i < 0) return 0
    if (i >= items.length) return view.scrollHeight
    const item = items[i] as HTMLElement
    return item.offsetTop + (item.offsetParent === view ? 0 : (item.offsetParent as HTMLElement).offsetTop)
  }
  let lo = 0,
    hi = a.length
  while (lo < hi) {
    const i = (lo + hi) >>> 1
    if (top(a, i, from) <= y) lo = i + 1
    else hi = i
  }
  const x = top(a, lo - 1, from),
    u = top(b, lo - 1, to)
  to.scrollTop = u + ((top(b, lo, to) - u) * (y - x)) / (top(a, lo, from) - x)
}
function sourcePoint(mirror: Element, at: number) {
  const list = mirror.children
  let lo = 0,
    hi = list.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (Number((list[mid] as HTMLElement).dataset.from) <= at) lo = mid + 1
    else hi = mid
  }
  const span = list[lo - 1] as HTMLElement
  if (!span?.firstChild) return
  return { node: span.firstChild, index: at - Number(span.dataset.from) }
}

// Highlight on the mirror behind the textarea. Moving the textarea selection
// or calling focus here would redirect typing from the search field.
export function showSourceMatch(el: HTMLTextAreaElement, at: number, end: number) {
  const mirror = el.parentElement!.querySelector('.mirror')!
  const a = sourcePoint(mirror, at),
    b = sourcePoint(mirror, end)
  if (!a || !b) return
  const range = document.createRange()
  range.setStart(a.node, a.index)
  range.setEnd(b.node, b.index)
  const highlight = new Highlight(range)
  CSS.highlights.set('source-match', highlight)
  mirror.classList.add('searching')
  showLine(el, at)
  return {
    range,
    clear: () => {
      if (CSS.highlights.get('source-match') === highlight) CSS.highlights.delete('source-match')
      mirror.classList.remove('searching')
    },
  }
}
export function showLine(el: HTMLTextAreaElement, at: number, reveal = false) {
  const view = el.closest('.sourceScroll')!
  const mirror = el.parentElement!.querySelector('.mirror')!
  const point = sourcePoint(mirror, at)
  if (!point) return
  const range = document.createRange()
  range.setStart(point.node, point.index)
  range.collapse(true)
  const pos = range.getBoundingClientRect(),
    rect = view.getBoundingClientRect()
  if (!pos.height) return
  const sheet = el.parentElement!
  const height = parseFloat(getComputedStyle(el).lineHeight)
  const offset = pos.top - sheet.getBoundingClientRect().top - (height - pos.height) / 2
  sheet.style.setProperty('--line-top', offset + 'px')
  sheet.style.setProperty('--row-height', height + 'px')
  if (reveal && (pos.top < rect.top + 20 || pos.bottom > rect.bottom - 20))
    view.scrollTop += pos.top - rect.top - rect.height * 0.32
}
