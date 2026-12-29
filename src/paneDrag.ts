import type React from 'react'
import { flushSync } from 'react-dom'
import { trackPointer } from './common'
import { practicing } from './bridge'
import { exchange, s } from './store'

type Slot = { pane: HTMLElement; box: DOMRect; center: DOMRect }
function dropEdge({ center: r }: Slot, x: number, y: number) {
  // Preserve exchanges on titles and outlines. Only the narrow bands
  // inside the document body split a destination.
  if (x < r.left || x > r.right || y < r.top + 38 || y > r.bottom) return
  const dx = Math.min(64, r.width * 0.16)
  const dy = Math.min(64, (r.height - 38) * 0.18)
  if (y < r.top + 38 + dy) return 'top'
  if (y > r.bottom - dy) return 'bottom'
  if (x < r.left + dx) return 'left'
  if (x > r.right - dx) return 'right'
}
const settling = new Map<HTMLElement, Animation>()

// Slide the same mounted pane into its final rectangle after a swap or cancel.
// Do not clone the editor or change its real size on pointer moves.
function settle(pane: HTMLElement, before: DOMRect, after: DOMRect, front: boolean) {
  const slot = pane.parentElement!
  slot.dataset.settling = front ? 'front' : 'back'
  const dx = before.left - after.left,
    dy = before.top - after.top
  const motion = pane.animate(
    [
      {
        transform: `translate3d(${dx}px,${dy}px,0) scale(${before.width / after.width},${before.height / after.height})`,
      },
      { transform: 'none' },
    ],
    practicing
      ? { duration: 720, easing: 'cubic-bezier(.32,.04,.15,1)' }
      : { duration: 155, easing: 'cubic-bezier(.2,.8,.25,1)' },
  )
  settling.set(pane, motion)
  motion.onfinish = motion.oncancel = () => {
    if (settling.get(pane) !== motion) return
    settling.delete(pane)
    delete slot.dataset.settling
  }
}

export function demonstrateSwap(from: string, to: string) {
  const pane = (id: string) => document.querySelector<HTMLElement>('.pane[data-pane="' + id + '"]')
  const a = pane(from),
    b = pane(to)
  if (!a || !b || !practicing) return
  const start = a.getBoundingClientRect(),
    other = b.getBoundingClientRect()
  flushSync(() => exchange(from, to))
  if (matchMedia('(prefers-reduced-motion: reduce)').matches || document.hidden) return
  settle(b, other, b.parentElement!.getBoundingClientRect(), false)
  settle(a, start, a.parentElement!.getBoundingClientRect(), true)
}

export function dragPane(e: React.PointerEvent<HTMLButtonElement>, moved: React.RefObject<boolean>) {
  if (e.button !== 0 || !e.isPrimary) return
  moved.current = false
  const pane = e.currentTarget.closest<HTMLElement>('.pane')!
  const slot = pane.parentElement!,
    split = slot.parentElement!
  const from = pane.dataset.pane!,
    x0 = e.clientX,
    y0 = e.clientY
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let others: Slot[] = [],
    target: Slot | undefined
  let frame = 0,
    x = x0,
    y = y0
  const at = (x: number, y: number) =>
    others.find(({ box }) => x >= box.left && x < box.right && y >= box.top && y < box.bottom)

  function lift() {
    for (const [item, motion] of settling) {
      motion.cancel()
      if (item.parentElement) delete item.parentElement.dataset.settling
    }
    settling.clear()
    // Hit testing uses stationary slots, including their outlines. The floating
    // pane can cover the entire drop target without intercepting the pointer.
    others = Array.from(split.querySelectorAll<HTMLElement>(':scope > .paneSlot > .pane'))
      .filter((item) => item !== pane)
      .map((item) => ({
        pane: item,
        box: item.parentElement!.getBoundingClientRect(),
        center: item.querySelector('.center')!.getBoundingClientRect(),
      }))
    const rect = slot.getBoundingClientRect()
    pane.style.transformOrigin = `${x0 - rect.left}px ${y0 - rect.top}px`
    slot.dataset.lifted = ''
    document.body.classList.add('movingPane')
    moved.current = true
  }
  function paint() {
    frame = 0
    const next = at(x, y)
    if (next !== target) {
      if (target) delete target.pane.dataset.exchange
      target = next
    }
    if (target) {
      const action = dropEdge(target, x, y) || ''
      if (target.pane.dataset.exchange !== action) target.pane.dataset.exchange = action
    }
    pane.style.translate = `${x - x0}px ${y - y0}px`
  }
  function move(px: number, py: number) {
    x = px
    y = py
    if (!moved.current) {
      if (Math.hypot(x - x0, y - y0) < 5) return
      lift()
    }
    if (!frame) frame = requestAnimationFrame(paint)
  }
  const tracking = trackPointer(e, move, (release) => {
    // A fast flick may deliver its last position only on pointerup.
    if (release) move(release.clientX, release.clientY)
    if (!moved.current) {
      moved.current = !release
      return
    }
    if (frame) cancelAnimationFrame(frame)
    const destination = release && at(x, y)
    const start = pane.getBoundingClientRect()
    if (target) delete target.pane.dataset.exchange
    delete slot.dataset.lifted
    document.body.classList.remove('movingPane')
    pane.style.removeProperty('translate')
    pane.style.removeProperty('transform-origin')
    if (!pane.isConnected) return
    if (destination?.pane.isConnected) {
      if (s.active !== from && document.activeElement instanceof HTMLElement) document.activeElement.blur()
      flushSync(() => exchange(from, destination.pane.dataset.pane!, dropEdge(destination, x, y)))
    }
    if (reduced || document.hidden) return
    const end = slot.getBoundingClientRect()
    const other = destination?.pane.parentElement?.getBoundingClientRect()
    if (destination && other) settle(destination.pane, destination.box, other, false)
    settle(pane, start, end, true)
  })
  window.addEventListener('resize', tracking.abort, { signal: tracking.signal })
}
