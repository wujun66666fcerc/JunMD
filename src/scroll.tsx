import React, { useLayoutEffect, useRef } from 'react'
import { trackPointer } from './common'
import { localOffset, textPoint } from './textRuns'
import { paperBlocks, runOffset } from './cursor'
import type { Block } from './markdown'
import { fragments, firstFragment } from './searchHighlights'
import { readingLine, readingOffset } from './landing'

// Keep native wheel, touch and keyboard scrolling. Dragging anywhere on the rail is relative.
export function Rail({ view, label }: { view: React.RefObject<HTMLDivElement | null>; label: string }) {
  const rail = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const sc = view.current,
      track = rail.current!
    if (!sc) return
    const thumb = track.firstElementChild as HTMLElement
    let cachedSize = 0
    let cachedLimit = 0
    let lastH = -1
    let lastPos = -1
    let lastPct = ''
    let scrollFrame = 0
    function paint() {
      scrollFrame = 0
      if (cachedLimit <= 0) return
      const y = sc!.scrollTop
      const h = Math.min(cachedSize * 0.8, Math.max(52, (cachedSize * cachedSize) / (cachedLimit + cachedSize)))
      if (Math.abs(h - lastH) > 0.5) {
        lastH = h
        thumb.style.height = h + 'px'
      }
      const pos = ((cachedSize - h) * y) / cachedLimit
      if (Math.abs(pos - lastPos) > 0.25) {
        lastPos = pos
        thumb.style.transform = 'translate3d(0,' + pos + 'px,0)'
      }
      const position = String(Math.round((100 * y) / cachedLimit))
      if (position !== lastPct) {
        lastPct = position
        track.setAttribute('aria-valuenow', position)
      }
    }
    function update() {
      cachedSize = sc!.clientHeight
      cachedLimit = sc!.scrollHeight - cachedSize
      const hidden = cachedLimit <= 0
      if (track.hidden !== hidden) track.hidden = hidden
      if (!hidden) paint()
    }
    function onScroll() {
      if (!scrollFrame && cachedLimit > 0) scrollFrame = requestAnimationFrame(paint)
    }
    function wheel(e: WheelEvent) {
      e.preventDefault()
      sc!.scrollTop += e.deltaY * (e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? sc!.clientHeight : 1)
    }
    const obs = new ResizeObserver(update)
    obs.observe(sc)
    if (sc.firstElementChild) obs.observe(sc.firstElementChild)
    sc.addEventListener('scroll', onScroll, { passive: true })
    // The observer runs before first paint, after the parent has restored
    // cached group heights. Reading scrollHeight here would lay out every block.
    track.addEventListener('wheel', wheel, { passive: false })
    return () => {
      if (scrollFrame) cancelAnimationFrame(scrollFrame)
      obs.disconnect()
      sc.removeEventListener('scroll', onScroll)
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

export function documentLayout(blocks: Block[], source: string, raw: boolean, live: boolean) {
  return {
    blocks,
    source,
    raw,
    live,
    lines: new WeakMap<Text, number>(),
    sections: new WeakMap<Element, ReturnType<typeof fragments>>(),
  }
}

// Vertical coordinates of source and output often differ by many pages
// (e.g. a large image). Interpolate within corresponding Markdown blocks.
export function align(from: HTMLElement, to: HTMLElement, layout: ReturnType<typeof documentLayout>) {
  const items = (view: HTMLElement) => view.querySelector('.mirror')?.children ?? paperBlocks(view)
  const a = items(from)
  const b = items(to)
  if (!a.length || a.length !== b.length) return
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
  let x = top(a, lo - 1, from),
    end = top(a, lo, from),
    u = top(b, lo - 1, to),
    finish = top(b, lo, to)
  const block = layout.blocks[lo - 1]
  if (block?.origin && end - x > from.clientHeight * 2 && finish - u > to.clientHeight * 2) {
    const raw = from.classList.contains('sourceScroll')
    const section = (raw ? b : a)[lo - 1]
    const mirror = (raw ? a : b)[lo - 1].parentElement!
    let parts = layout.sections.get(section)
    if (!parts) {
      parts = fragments(block, section, layout.source, false)
      layout.sections.set(section, parts)
    }
    const focus = from.clientHeight * 0.32
    const fromY = from.scrollTop - from.getBoundingClientRect().top - focus
    const toY = to.scrollTop - to.getBoundingClientRect().top - focus
    const range = new Range()
    const glyph = (node: Text, i: number) => {
      range.setStart(node, i)
      range.setEnd(node, i + 1)
      const rect = range.getBoundingClientRect()
      if (rect.height) return rect.top
    }
    // Long paragraphs can span many pages. Bracket the viewport between
    // fixed text positions so scrolling stays continuous across soft wraps.
    const interval = 64
    let left = 1,
      right = Math.ceil((block.to - block.from) / interval)
    while (left < right) {
      const mid = (left + right) >>> 1
      const at = block.from + mid * interval
      const part = parts[firstFragment(parts, at)]
      if (!part) {
        right = mid
        continue
      }
      const mapped = Math.max(at, part.start)
      const point = sourcePoint(mirror, mapped)
      if (!point || point.index >= point.node.length) break
      const src = glyph(point.node, point.index)
      const out = glyph(part.node, part.offset + mapped - part.start)
      if (src === undefined || out === undefined) break
      const aY = fromY + (raw ? src : out)
      const bY = toY + (raw ? out : src)
      if (aY <= x || bY <= u) {
        left = mid + 1
        continue
      }
      if (aY >= end || bY >= finish) {
        right = mid
        continue
      }
      if (aY <= y) {
        x = aY
        u = bY
        left = mid + 1
      } else {
        end = aY
        finish = bY
        right = mid
      }
    }
  }
  if (end > x) to.scrollTop = u + ((finish - u) * (y - x)) / (end - x)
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
  if (span) return textPoint(span, at - Number(span.dataset.from))
}

export function sourceRange(mirror: Element, at: number, end = at) {
  const a = sourcePoint(mirror, at),
    b = at === end ? a : sourcePoint(mirror, end)
  if (!a || !b) return
  const range = new Range()
  range.setStart(a.node, a.index)
  range.setEnd(b.node, b.index)
  return range
}
// WebView2 may give an empty row's collapsed caret no box at all. Its
// newline has a box on that row. Only extend the local measurement range.
function sourceLine(range: Range) {
  const { startContainer: node, startOffset: at } = range
  if (node instanceof Text && node.data[at] === '\n') range.setEnd(node, at + 1)
  return range
}

// A provisional replacement near the end can shrink the sheet and clamp
// scrollTop. Reserve its height only if composition starts in view. Replacing
// a selection starting off screen must still reveal the IME candidate.
export function holdSourceSelection(el: HTMLTextAreaElement) {
  const { selectionStart: at, selectionEnd: end } = el
  if (at === end) return
  const sheet = el.parentElement!
  const view = sheet.parentElement!
  const y = view.scrollTop
  const caret = sourceRange(sheet.querySelector('.mirror')!, at)
  const line = caret && sourceLine(caret).getBoundingClientRect()
  const box = view.getBoundingClientRect()
  const held = line && line.top >= box.top && line.bottom <= box.bottom
  if (held) sheet.style.minHeight = sheet.getBoundingClientRect().height + 'px'
  return (cancel: boolean) => {
    if (held) sheet.style.minHeight = ''
    else if (cancel)
      requestAnimationFrame(() => {
        if (document.activeElement === el && el.selectionStart === at && el.selectionEnd === end)
          view.scrollTop = y
      })
  }
}

// A soft wrap may give one insertion point two visual positions.
export function caretRect(range: Range, y: number) {
  let box: DOMRect | undefined
  for (const r of range.getClientRects()) {
    if (!box || Math.abs(r.top + r.height / 2 - y) < Math.abs(box.top + box.height / 2 - y)) box = r
  }
  return box
}
export function hitSource(view: Element, x: number, y: number) {
  const mirror = view.querySelector<HTMLElement>('.mirror')!
  mirror.classList.add('hit')
  try {
    const range = document.caretRangeFromPoint(x, y)
    const node = range?.startContainer
    if (!range || !(node instanceof Text) || !mirror.contains(node)) return
    const base = Number(node.parentElement?.dataset.from)
    const rect = caretRect(sourceLine(range), y)
    if (Number.isFinite(base) && rect?.height)
      return { at: base + localOffset(node, range.startOffset), rect }
  } finally {
    mirror.classList.remove('hit')
  }
}

// Highlight on the mirror behind the textarea. Moving the textarea selection
// or calling focus here would redirect typing from the search field.
export function showSourceMatch(el: HTMLTextAreaElement, at: number, end: number) {
  const mirror = el.parentElement!.querySelector('.mirror')!
  const range = sourceRange(mirror, at, end)
  if (!range) return
  const highlight = new Highlight(range)
  CSS.highlights.set('source-match', highlight)
  // Only matching blocks need to paint, even for a multiline regexp.
  // Changing inherited visibility on the mirror restyles every source row.
  const layers: Element[] = []
  let layer: Element | null = range.startContainer.parentElement
  while (layer && Number(layer.getAttribute('data-from')) < end) {
    layer.classList.add('searching')
    layers.push(layer)
    layer = layer.nextElementSibling
  }
  return {
    range,
    clear: () => {
      if (CSS.highlights.get('source-match') === highlight) CSS.highlights.delete('source-match')
      for (const el of layers) el.classList.remove('searching')
    },
  }
}
export function showLine(el: HTMLTextAreaElement, at: number, reveal = false, y?: number) {
  const view = el.closest('.sourceScroll')!
  const mirror = el.parentElement!.querySelector('.mirror')!
  const range = sourceRange(mirror, at)
  if (!range) return
  const pos = sourceLine(range).getBoundingClientRect(),
    rect = view.getBoundingClientRect()
  if (!pos.height) return
  const sheet = el.parentElement!
  const height = parseFloat(getComputedStyle(el).lineHeight)
  const offset = pos.top - sheet.getBoundingClientRect().top - (height - pos.height) / 2
  sheet.style.setProperty('--line-top', offset + 'px')
  sheet.style.setProperty('--row-height', height + 'px')
  if (y !== undefined) view.scrollTop += pos.top - rect.top - y
  else if (reveal && (pos.top < rect.top + 20 || pos.bottom > rect.bottom - 20))
    view.scrollTop += pos.top - rect.top - rect.height * 0.32
}

// A mode switch changes both the typeface and the available width.
// Keep a visible character at its previous vertical position.
export function passage(
  view: HTMLElement,
  item: HTMLElement,
  block: Block,
  raw: boolean,
  source: string,
  preferred?: number,
  live = false,
) {
  if (!block.origin && !(live && block.type === 'paragraph_open')) return
  const box = view.getBoundingClientRect()
  const x = box.left + box.width / 2,
    y = box.top + box.height * 0.32
  const top = item.getBoundingClientRect().top - box.top
  if (raw) {
    const hit = hitSource(view, x, y)
    if (hit && hit.at >= block.from && hit.at < block.to)
      return { at: hit.at, y: top, sourceY: hit.rect.top - box.top }
    return
  }
  let hit = preferred === undefined ? null : projectedGlyph(block, item, source, preferred)
  const r = hit && hit.getBoundingClientRect()
  if (!r || r.top < box.top + 15 || r.bottom > box.bottom - 15) hit = document.caretRangeFromPoint(x, y)
  if (!hit || !item.contains(hit.startContainer)) return
  const at = live
    ? runOffset(hit.startContainer, hit.startOffset)
    : readingOffset(hit.startContainer, hit.startOffset, item, block, source)
  const rect = hit.getBoundingClientRect()
  if (at === undefined || !rect.height) return
  const line = readingLine(view, item, hit, rect.top + rect.height / 2)
  if (line) return { at, y: top, sourceY: line.y, line }
}

export function projectedGlyph(block: Block, section: HTMLElement, source: string, at: number, live = false) {
  if ((!live && !block.origin) || at < block.from || at >= block.to) return
  const parts = fragments(block, section, source, live)
  const part = parts[firstFragment(parts, at)]
  if (!part) return
  const index = part.offset + Math.max(0, at - part.start)
  const range = new Range()
  range.setStart(part.node, index)
  range.setEnd(part.node, index + 1)
  return range
}
