import { useLayoutEffect, useRef } from 'react'
import { warn } from './store'
import { cleanText } from './content'
import { runLength } from './cursor'

export function objectText(el: HTMLElement, source: string, kind: string) {
  const diagram = el.matches('.diagram') || !!el.querySelector('.diagram')
  const notation = el.querySelector<HTMLElement>('.notation')
  const start = Number(notation?.dataset.run)
  let text = notation ? source.slice(start, start + runLength(notation)) : undefined
  if (!text) {
    if (kind === 'math' || kind === 'fence') text = source
    else if (diagram) text = '~~~mermaid\n' + (el.dataset.source ?? cleanText(el)) + '\n~~~'
    else
      text = '$$' + (el.querySelector<HTMLElement>('[data-formula]')?.dataset.formula ?? cleanText(el)) + '$$'
  }
  return text
}

const reports = new WeakMap<HTMLElement, { timer?: number }>()
function clearFeedback(button: HTMLElement) {
  clearTimeout(reports.get(button)?.timer)
  reports.delete(button)
  button.removeAttribute('data-copied')
}
export async function copyFeedback(
  button: HTMLElement,
  el: HTMLElement,
  copy: (el: HTMLElement) => Promise<unknown>,
) {
  clearFeedback(button)
  const token: { timer?: number } = {}
  reports.set(button, token)
  const ok = await copy(el)
  if (!ok || !el.isConnected || !button.isConnected || reports.get(button) !== token) return
  button.setAttribute('data-copied', '')
  token.timer = window.setTimeout(() => clearFeedback(button), 1400)
}
function objectAt(target: Element) {
  const container = target.closest<HTMLElement>('.photo,.wide,.formula,.diagram,.mdBlock')
  if (!container) return
  if (container.matches('.photo')) return { el: container, label: '复制图片' }
  if (container.matches('.wide')) return { el: container, label: '复制表格' }
  if (container.matches('.formula,.diagram,.mdBlock')) {
    const block = container.closest<HTMLElement>('.mdBlock') ?? container
    if (block.matches('.formula') || block.querySelector('.formula')) return { el: block, label: '复制公式' }
    if (block.matches('.diagram') || block.querySelector('.diagram')) return { el: block, label: '复制图表' }
    return
  }
}

// One control per preview. Keep it out of the editable DOM and the text index.
export function ObjectCopy({ copy }: { copy: (el: HTMLElement) => Promise<unknown> }) {
  const button = useRef<HTMLButtonElement>(null)
  const current = useRef<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const btn = button.current!,
      sheet = btn.parentElement!
    let timer = 0
    const hide = () => {
      clearFeedback(btn)
      btn.hidden = true
      current.current = null
      clearTimeout(timer)
      timer = 0
    }
    function hover(e: PointerEvent) {
      const target = e.target as Element
      if (e.buttons) {
        hide()
        return
      }
      if (btn.contains(target)) {
        clearTimeout(timer)
        timer = 0
        return
      }
      const hit = objectAt(target)
      if (!hit) {
        if (!btn.hidden && !timer) timer = window.setTimeout(hide, 150)
        return
      }
      clearTimeout(timer)
      timer = 0
      const { el, label } = hit
      if (el === current.current) return
      const box = el.getBoundingClientRect(),
        view = sheet.getBoundingClientRect()
      // Reserve the scrollbar and all four resize grips. Never cover a table
      // heading when the opposite margin is available.
      const photo = el.matches('.photo')
      // A hover affordance must never take over the centre of a thumbnail
      // between pointermove and pointerdown, including the first drag gesture.
      const inside = photo && box.width >= 108 && box.height >= 104
      const right = view.right - box.right >= 48
      const left = box.left - view.left >= 34
      const thumbnail = photo && !inside
      const above = (thumbnail || (!inside && !right && !left)) && box.top - view.top >= 41
      const x = inside ? box.right - 39 : right ? box.right + 3 : left ? box.left - 33 : box.right - 36
      const y = Math.min(
        view.bottom - 36,
        Math.max(
          view.top + 5,
          above ? box.top - 37 : thumbnail ? box.bottom + 7 : box.top + (photo ? 10 : 3),
        ),
      )
      btn.style.left = Math.max(view.left + 3, Math.min(view.right - 47, x)) + 'px'
      btn.style.top = y + 'px'
      clearFeedback(btn)
      btn.dataset.tip = label
      btn.setAttribute('aria-label', label)
      btn.hidden = false
      current.current = el
    }
    sheet.addEventListener('pointermove', hover)
    sheet.addEventListener('pointerleave', hide)
    sheet.addEventListener('dragstart', hide)
    sheet.addEventListener('beforeinput', hide)
    sheet.addEventListener('keydown', hide)
    sheet.addEventListener('contextmenu', hide)
    sheet.addEventListener('scroll', hide, true)
    const observer = new ResizeObserver(hide)
    observer.observe(sheet)
    return () => {
      hide()
      observer.disconnect()
      sheet.removeEventListener('pointermove', hover)
      sheet.removeEventListener('pointerleave', hide)
      sheet.removeEventListener('dragstart', hide)
      sheet.removeEventListener('beforeinput', hide)
      sheet.removeEventListener('keydown', hide)
      sheet.removeEventListener('contextmenu', hide)
      sheet.removeEventListener('scroll', hide, true)
    }
  }, [])
  return (
    <button
      hidden
      data-ui
      className="objectCopy copyIcon"
      ref={button}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        const el = current.current
        if (el?.isConnected) copyFeedback(button.current!, el, copy).catch(warn)
      }}
    />
  )
}
