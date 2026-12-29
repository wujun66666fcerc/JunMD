import type React from 'react'
import { flushSync } from 'react-dom'
import { trackPointer } from './common'
import { practicing } from './bridge'
import { exchange, s } from './store'

type Slot = { el: HTMLElement; box: DOMRect; id: string; sidebar?: Parameters<typeof exchange>[2] }
const settling = new Map<HTMLElement, Animation>()

// The guided demonstration animates the existing panes. A real drag
// leaves both readers still and only moves the title until release.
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
  const label = e.currentTarget.textContent
  const preview = document.createElement('div')
  preview.className = 'paneDragTitle'
  preview.textContent = label
  preview.setAttribute('aria-hidden', 'true')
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
    const positions = Array.from(
      split.querySelectorAll<HTMLElement>(':scope > .paneSlot:not([hidden]) > .pane'),
    ).map((el) => ({
      el,
      id: el.dataset.pane!,
      box: el.getBoundingClientRect(),
      center: el.querySelector('.center')!.getBoundingClientRect(),
    }))
    const origin = positions.find((item) => item.el === pane)!
    // Keep all rectangles still. A window-level tree sits outside the split,
    // and a docked tree needs priority over the pane containing it.
    for (const el of document.querySelectorAll<HTMLElement>('.work .sidebar:not(.transient)')) {
      if (el.closest('[hidden]')) continue
      const owner = el.dataset.owner
      if (owner && el.closest('.pane') && el.closest('.pane') !== pane) continue
      const box = el.getBoundingClientRect()
      const left = box.left < origin.center.left
      const candidates = positions.filter(
        ({ center }) =>
          center.top < origin.center.bottom &&
          center.bottom > origin.center.top &&
          (left ? center.left >= box.right - 1 : center.right <= box.left + 1),
      )
      const adjacent = candidates.sort((a, b) =>
        left ? a.center.left - b.center.left : b.center.right - a.center.right,
      )[0]
      const id = adjacent?.id ?? el.closest<HTMLElement>('.pane')?.dataset.pane ?? from
      others.push({ el, box, id, sidebar: { owner, side: left ? 'right' : 'left' } })
    }
    others.push(...positions.filter(({ el }) => el !== pane))
    document.body.append(preview)
    slot.dataset.lifted = ''
    document.body.classList.add('movingPane')
    moved.current = true
  }
  function paint() {
    frame = 0
    const next = at(x, y)
    if (next !== target) {
      if (target) delete target.el.dataset.exchange
      target = next
      if (target) target.el.dataset.exchange = ''
    }
    preview.style.translate = `${x + 12}px ${y + 14}px`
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
    if (target) delete target.el.dataset.exchange
    delete slot.dataset.lifted
    document.body.classList.remove('movingPane')
    preview.remove()
    if (pane.isConnected && destination?.el.isConnected) {
      if (s.active !== from && document.activeElement instanceof HTMLElement) document.activeElement.blur()
      flushSync(() => exchange(from, destination.id, destination.sidebar))
    }
  })
  window.addEventListener('resize', tracking.abort, { signal: tracking.signal })
}
