import { trackPointer } from './common'
import { edgeVelocity } from './dragScroll'
import { lateralTravel, projectMedia, scrollForCode, type MediaScale, type SizeLimit } from './resizeMath'

type CodeDrag = {
  minDx: number
  maxDx: number
  initialLimit?: SizeLimit
  fit: (dx: number, dy: number) => void | SizeLimit
}
type MediaDrag = MediaScale & { display: (value: number) => void }

// At the end of a document the browser reduces scrollTop as the last
// block shrinks. Keep only the space needed below the paper to hold the
// current viewport. It is neither part of the block nor a saved dimension.
function reserveEnd(paper: HTMLElement, pixels: number) {
  const margin = pixels > 0 ? Math.ceil(pixels) + 'px' : ''
  if (paper.style.marginBottom !== margin) paper.style.marginBottom = margin
}

export function trimResizeEnd(view: HTMLElement, paper: HTMLElement | null) {
  if (paper?.style.marginBottom && !view.dataset.resizing) {
    const gap = view.getBoundingClientRect().bottom - paper.getBoundingClientRect().bottom
    if (gap <= 0) reserveEnd(paper, 0)
  }
}

// Never position a handle independently of its owner. Use one immutable
// grab point and include actual scroll travel in document coordinates.
export function resizeDrag(
  e: React.PointerEvent,
  grip: HTMLElement,
  resize: CodeDrag | MediaDrag,
  finish: (cancel: boolean) => void,
) {
  const view = grip.closest<HTMLElement>('.scroll')!
  const item = grip.closest<HTMLElement>('.codebox,.formula,.inlineFormula,.photo')!
  const code = 'fit' in resize ? resize : null
  const paper = item.closest<HTMLElement>('.paper')
  const originalMargin = paper?.style.marginBottom
  const handle = grip.getBoundingClientRect()
  const initial = item.getBoundingClientRect()
  const start = view.scrollTop,
    bounds = view.getBoundingClientRect()
  const x = e.clientX,
    y = e.clientY
  let dx = 0,
    dy = 0,
    frame = 0,
    last = 0,
    started = false,
    velocity = 0
  let lastY = y
  let intent = start,
    applied = start,
    pending = false
  // Only real scroll input survives a change of width. Extra space needed
  // to keep a rewrapped corner in view belongs to that width alone.
  let fitWidth = 0,
    reflow = 0
  let stop: { side: SizeLimit; dx: number; dy: number } | undefined
  const pressedLimit = code?.initialLimit && { side: code.initialLimit, dx: 0, dy: 0 }
  let corner: typeof stop = pressedLimit
  let point = { x: 0, y: 0, travel: 0, value: 'initial' in resize ? resize.initial : 0 }
  // Media has one adjustable dimension. The transverse component of a
  // drag cannot move the object. Its inline/center alignment belongs to CSS.
  function paintMedia(media: MediaDrag, step: number) {
    const before = view.scrollTop
    const input = Math.max(0, intent + (before - applied))
    const end = step > 0 ? Math.max(input, view.scrollHeight - view.clientHeight) : input
    const travel = Math.max(0, Math.min(input + step, end)) - start
    const next = projectMedia(media, point, dx, dy, travel)
    if (next === point) return false
    point = next
    media.display(point.value)
    // A shrinking last image can synchronously clamp scrollTop during layout.
    // Restore the requested viewport *before* tracking the corner. Reading
    // that clamp as user input feeds the height change back into the scale.
    const actual = grip.getBoundingClientRect()
    const current = view.scrollTop
    intent = start + point.travel
    // An aspect-locked corner travels less than the pointer on a shallow
    // diagonal. Only spend edge travel while the grip stays in this view.
    // A correction to reveal the grip must not feed back into the scale.
    const low = Math.max(0, current + actual.bottom - bounds.bottom + 1)
    const high = current + actual.top - bounds.top - 1
    const target = Math.max(low, Math.min(intent, high))
    if (paper) reserveEnd(paper, target - current + bounds.bottom - paper.getBoundingClientRect().bottom)
    if (current !== target) view.scrollTop = target
    applied = view.scrollTop
    const room = step > 0 ? target < high : step < 0 && target > low
    return room && intent !== input && point.value > media.minimum && point.value < media.maximum
  }
  function tick(now: number) {
    frame = 0
    if (!grip.isConnected) return session.abort()
    const dt = last ? Math.min(40, now - last) : 16
    last = now
    pending = false
    if (paint(velocity * dt)) schedule()
  }
  function paint(step: number) {
    return 'fit' in resize ? paintCode(resize, step) : paintMedia(resize, step)
  }
  // Keep fractional travel separate from the rounded scroll position.
  // On a long listing one line-height quantum can span several frames.
  function paintCode(code: CodeDrag, step: number) {
    const before = view.scrollTop
    // A width change may have forced a different number of wrapped lines.
    // At that width, use the real corner as the point of re-entry. Don't
    // repeatedly lay out a long listing while the mouse is beyond it.
    const sameWidth = stop?.dx === dx
    if (stop && sameWidth && before === applied && (stop.side === 'minimum' ? dy <= stop.dy : dy >= stop.dy))
      return false
    if (fitWidth !== dx) {
      fitWidth = dx
      reflow = 0
    }
    const input = Math.max(0, intent + (before - applied))
    const origin = Math.max(0, input + reflow)
    const travel = Math.max(-origin, step)
    let limit = code.fit(dx, dy + origin + travel - start)
    let rect = item.getBoundingClientRect()
    if (limit && !reflow) {
      // At some widths the original height itself is impossible. Find the
      // displacement forced by this width, relative to pointerdown, not
      // relative to the preceding frame. Returning to the original width
      // must unwind the entire displacement even after a diagonal drag.
      const delta = start + (rect.height - initial.height) - input
      reflow = limit === 'minimum' ? Math.max(0, delta) : Math.max(-input, Math.min(0, delta))
      if (reflow && (limit === 'minimum' ? dy + travel > 0 : dy + travel < 0)) {
        limit = code.fit(dx, dy + input + reflow + travel - start)
        rect = item.getBoundingClientRect()
      }
    }
    const desired = initial.bottom + dy
    // Measure AFTER wrapping. WebView may already have clamped scrollTop,
    // even between two layout measurements in the same animation frame.
    // Scroll correction must never become new resize input on the next frame.
    const current = view.scrollTop
    const target = scrollForCode(input + reflow, current + rect.bottom - desired, travel, limit)
    intent = limit ? target - reflow : input + travel
    if (paper) {
      const end = paper.getBoundingClientRect().bottom
      reserveEnd(paper, target - current + bounds.bottom - end)
    }
    if (target !== current) view.scrollTop = target
    applied = view.scrollTop
    stop = limit ? { side: limit, dx, dy: rect.bottom + current - applied - initial.bottom } : undefined
    if (!stop) corner = pressedLimit
    else if (!corner || corner.side !== stop.side || dx === code.minDx || dx === code.maxDx) corner = stop
    return !limit && (step > 0 || (step < 0 && intent > 0))
  }
  function schedule() {
    if (!frame) frame = requestAnimationFrame(tick)
  }
  function move(px: number, py: number) {
    const prevX = dx,
      prevY = dy
    dx = Math.min(bounds.right - handle.right - 1, Math.max(bounds.left - handle.left, px - x))
    if (code) dx = Math.min(code.maxDx, Math.max(code.minDx, dx))
    dy = Math.min(
      bounds.bottom - (code ? initial.bottom : handle.bottom) - 1,
      Math.max(bounds.top - handle.top, py - y),
    )
    // Keep the same reference corner throughout the overrun. Recentring
    // it at every sample would also swallow deliberate horizontal drags.
    if (corner) {
      const outward = corner.side === 'minimum' ? corner.dy - dy : dy - corner.dy
      dx = corner.dx + lateralTravel(dx - corner.dx, outward, handle.width)
    }
    if (!started) {
      if (Math.max(Math.abs(dx), Math.abs(dy)) < 2) return
      started = true
      view.dataset.resizing = code ? 'code' : 'media'
      grip.classList.add('heldGrip')
      item.classList.add('resizingObject')
      // Pointer capture and preventDefault already suppress text selection.
      // Avoid invalidating every descendant of a large paper on pointerdown.
      if (!code) document.body.classList.add('dragging')
    }
    pending ||= dx !== prevX || dy !== prevY
    // A grip can already be inside the scroll band at pointerdown. Returning
    // to that location from the interior is not an outward drag. Only scroll
    // past the original grab in document space, accounting for earlier edge
    // travel but excluding correction caused by wrapping or layout.
    const speed = edgeVelocity(bounds, py, 56) * (code ? 0.46 : 0.65)
    if (py !== lastY) {
      velocity = speed * (py - lastY) > 0 && speed * (py - y + (intent - start)) > 0 ? speed : 0
      lastY = py
    } else if (!speed) velocity = 0
    if (!velocity) last = 0
    schedule()
  }
  const session = trackPointer(
    e,
    move,
    (release) => {
      if (release) move(release.clientX, release.clientY)
      cancelAnimationFrame(frame)
      if (!started) return
      if (release && pending && grip.isConnected) paint(0)
      delete view.dataset.resizing
      grip.classList.remove('heldGrip')
      item.classList.remove('resizingObject')
      if (!code) document.body.classList.remove('dragging')
      const cancel = !release || !grip.isConnected
      if (cancel && paper) paper.style.marginBottom = originalMargin ?? ''
      finish(cancel)
      if (cancel && view.isConnected) view.scrollTop = start
    },
    grip,
  )
  view.addEventListener(
    'scroll',
    () => {
      if (started && view.scrollTop !== applied) schedule()
    },
    { signal: session.signal },
  )
}
