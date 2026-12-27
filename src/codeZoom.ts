import type { Meta, CodeSize } from './model'
import { resizeDrag } from './resizeDrag'
import { fitCode } from './resizeMath'
import { change } from './store'

const constrain = (value: number) => Math.max(60, Math.min(200, Math.round(value * 10) / 10))
function display(box: HTMLElement, value: number) {
  const css = box.dataset.mathAt !== undefined ? '--formula-zoom' : '--code-zoom'
  if (value === 100) box.style.removeProperty(css)
  else box.style.setProperty(css, String(value / 100))
  const grip = box.querySelector<HTMLElement>('.zoomGrip')!
  grip.setAttribute('aria-valuenow', String(value))
  grip.setAttribute('aria-valuetext', value + '%')
}
function frame(box: HTMLElement, size?: CodeSize) {
  box.classList.toggle('sized', !!size)
  const style = box.style
  if (size) {
    style.setProperty('--code-width', size.width + 'px')
    style.setProperty('--code-leading', String(size.leading))
  } else {
    for (const name of ['width', 'leading']) style.removeProperty('--code-' + name)
  }
}
function anchor(box: HTMLElement) {
  return Number(box.closest('section')!.dataset.from) + Number(box.dataset.mathAt ?? box.dataset.codeAt)
}
function remember(meta: Meta, box: HTMLElement, value: number, size?: CodeSize) {
  const key = box.dataset.mathAt !== undefined ? 'formulaZoom' : 'codeZoom'
  const at = anchor(box)
  const sized = key === 'codeZoom' && (size || meta.codeSize?.[at])
  if (!sized && (meta[key]?.[at] ?? 100) === value) return
  if (sized) {
    const sizes = { ...meta.codeSize }
    if (size) sizes[at] = size
    else delete sizes[at]
    meta.codeSize = Object.keys(sizes).length ? sizes : undefined
  }
  const next = { ...meta[key] }
  if (value === 100) delete next[at]
  else next[at] = value
  meta[key] = Object.keys(next).length ? next : undefined
  change(meta)
}
export function restoreZoom(
  section: (at: number) => HTMLElement | undefined,
  code: Meta['codeZoom'],
  math: Meta['formulaZoom'],
  sizes: Meta['codeSize'],
) {
  if (!code && !math && !sizes) return
  const styled: HTMLElement[] = []
  function restore(zoom: Meta['codeZoom'], kind: string) {
    const dimensions = kind === 'code' ? sizes : undefined
    if (!zoom && !dimensions) return
    for (const anchor of Object.keys({ ...dimensions, ...zoom })) {
      const at = Number(anchor),
        root = section(at)
      const value = zoom?.[at] ?? 100
      const box = root?.querySelector<HTMLElement>(
        '[data-' + kind + '-at="' + (at - Number(root.dataset.from)) + '"]',
      )
      if (box && Number.isFinite(value)) {
        display(box, constrain(value))
        if (dimensions?.[at]) frame(box, dimensions[at])
        styled.push(box)
      }
    }
  }
  restore(code, 'code')
  restore(math, 'math')
  return () => {
    for (const box of styled)
      if (box.isConnected) {
        display(box, 100)
        if (box.classList.contains('sized')) frame(box)
      }
  }
}

export function zoomKey(grip: HTMLElement, meta: Meta, key: string) {
  const box = grip.parentElement!
  const initial = Number(grip.getAttribute('aria-valuenow'))
  const step =
    key === 'ArrowUp' || key === 'ArrowRight' ? 5 : key === 'ArrowLeft' || key === 'ArrowDown' ? -5 : 0
  if (!step && !['Home', 'Enter', '0'].includes(key)) return false
  const value = step ? constrain(initial + step) : 100
  if (box.classList.contains('sized')) frame(box)
  display(box, value)
  remember(meta, box, value)
  return true
}

// Resize the type, not an empty rectangle behind it. Predict the new font
// size from the original layout, then distribute the remaining fractional
// line across the actual rows. The browser owns the final height, even
// after edits, mode changes, different DPI or narrower split panes.
function resizeCode(
  e: React.PointerEvent,
  grip: HTMLElement,
  meta: Meta,
  initial: number,
  capture: () => void,
) {
  const box = grip.parentElement!
  const rect = box.getBoundingClientRect()
  // Match max-width: 100% of the actual containing block, including
  // fractional widths in split views, quotations and list items.
  const parent = box.parentElement!
  const container = getComputedStyle(parent)
  const maxWidth =
    parent.getBoundingClientRect().right -
    parseFloat(container.borderRightWidth) -
    parseFloat(container.paddingRight) -
    rect.left
  const body = box.querySelector<HTMLElement>('pre,.mdLiteral')!
  const style = getComputedStyle(body)
  const padding = parseFloat(style.paddingTop) + parseFloat(style.paddingBottom)
  const inset =
    rect.width -
    body.getBoundingClientRect().width +
    parseFloat(style.paddingLeft) +
    parseFloat(style.paddingRight)
  const content = body.getBoundingClientRect().height - padding
  const baseFont = parseFloat(getComputedStyle(box).fontSize) * 0.9
  const font = parseFloat(style.fontSize)
  const minZoom = constrain(1100 / baseFont)
  const lines = Math.max(1, Math.round(content / parseFloat(style.lineHeight)))
  const text = body.textContent!
  let hardLines = 1
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) hardLines++
  const wraps = Math.max(0, 1 - hardLines / lines)
  const zoom = (px: number) => constrain(Math.max(minZoom, (100 * px) / baseFont))
  const original = meta.codeSize?.[anchor(box)]
  const minWidth = Math.min(rect.width, 170)
  // Measurements are local to this gesture and this width. The same
  // wrap threshold is hit repeatedly when dragging back and forth.
  const measured = new Map<number, { linesHeight: number; chrome: number }>()
  let previous: ReturnType<typeof fitCode> | undefined
  let size: CodeSize | undefined
  let next = initial
  resizeDrag(
    e,
    grip,
    {
      minDx: minWidth - rect.width,
      maxDx: maxWidth - rect.width,
      initialLimit:
        original?.leading === 1.36 && initial <= minZoom
          ? 'minimum'
          : original?.leading === 2.04 && initial === 200
            ? 'maximum'
            : undefined,
      fit(dx, dy) {
        const width = rect.width + dx
        const target = Math.max(1, content + dy)
        const ratio = target / Math.max(1, content)
        const scale = ratio * (1 - wraps) + Math.sqrt((ratio * width) / rect.width) * wraps
        const estimate = zoom(font * scale)
        let prediction = next
        if (size && width !== size.width && size.width > inset) {
          // A wrap threshold tracks the available text width. A leading
          // threshold with the same number of rows tracks the old font.
          if (Math.abs(size.leading - 1.36) > 0.01 && Math.abs(size.leading - 2.04) > 0.01)
            prediction *= (width - inset) / (size.width - inset)
        }
        if (width !== size?.width) measured.clear()
        size = { width, leading: 1.7 }
        frame(box, size)
        const fit = fitCode(
          estimate,
          minZoom,
          (value) => {
            let layout = measured.get(value)
            if (!layout) {
              box.style.setProperty('--code-zoom', String(value / 100))
              const linesHeight = body.getBoundingClientRect().height - padding
              layout = { linesHeight, chrome: box.getBoundingClientRect().height - linesHeight }
              measured.set(value, layout)
            }
            return (1.7 * (rect.height + dy - layout.chrome)) / layout.linesHeight
          },
          previous && { limit: previous.limit, prediction },
        )
        previous = fit.limit || fit.zoom !== estimate ? fit : undefined
        next = fit.zoom
        size.leading = fit.leading
        display(box, next)
        box.style.setProperty('--code-leading', String(size.leading))
        return fit.limit
      },
    },
    (cancel) => {
      if (!box.isConnected) return
      if (cancel) {
        frame(box, original)
        display(box, initial)
      } else {
        capture()
        remember(meta, box, next, size)
      }
    },
  )
}
export function zoomDrag(e: React.PointerEvent, grip: HTMLElement, meta: Meta, capture: () => void) {
  const box = grip.parentElement!
  const initial = Number(grip.getAttribute('aria-valuenow'))
  if (box.dataset.codeAt !== undefined) return resizeCode(e, grip, meta, initial, capture)
  const { width, height } = box.getBoundingClientRect()
  // Project onto the original diagonal. A small formula gets a minimum
  // travel distance, and long listings use their full height.
  const size = Math.hypot(width, height)
  const factor = initial / (size * Math.max(size, 255))
  let next = initial
  resizeDrag(
    e,
    grip,
    {
      initial,
      minimum: 60,
      maximum: 200,
      horizontal: width * factor,
      vertical: height * factor,
      display(raw) {
        const value = constrain(raw)
        if (value !== next) {
          next = value
          display(box, next)
        }
      },
    },
    (cancel) => {
      if (!box.isConnected) return
      if (cancel) display(box, initial)
      else remember(meta, box, next)
    },
  )
}
