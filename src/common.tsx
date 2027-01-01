import {
  Cloud,
  ChevronDown,
  ChevronRight,
  FilePlus2,
  FolderOpen,
  Globe,
  GripHorizontal,
  PanelLeft,
  PanelRight,
  X,
} from 'lucide-react'
import React, { useLayoutEffect, useRef } from 'react'
import { createPortal } from 'react-dom'
import { Pane, panes } from './model'
import { messages, practicing } from './bridge'
import { cloud, showCloud } from './cloud'
import { actions, active, browse, capture, change, create, emit, logicalPath, open, openBrowser, s, ui, warn } from './store'
export function Btn({
  label,
  children,
  on,
  cls = '',
  popup = false,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string
  on?: boolean
  cls?: string
  popup?: boolean
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  return (
    <button
      ref={popup ? trigger : undefined}
      aria-haspopup={popup || undefined}
      aria-expanded={popup ? ui.menu?.anchor === trigger.current : undefined}
      title=""
      data-tip={label}
      aria-label={label}
      aria-pressed={on}
      className={'btn ' + cls + (on ? ' on' : '')}
      {...props}
    >
      {children}
    </button>
  )
}
export function Welcome({ p }: { p: Pane }) {
  const recentDocs = (s.recent ?? [])
    .map((id) => s.records[id])
    .filter((m) => m && !m.removedFromLibrary)
    .slice(0, 5)
  return (
    <div className="welcome">
      <div>
        <img src={ui.appIcon || 'mark.png'} alt="" draggable={false} />
        <div>
          <b>JunMD</b>
          <small>作者 · {ui.author}</small>
        </div>
      </div>
      <div>
        <button className="primary" onClick={() => browse(p)}>
          <FolderOpen />
          打开文件
        </button>
        <button onClick={() => create(undefined, p)}>
          <FilePlus2 />
          新建文档
        </button>
      </div>
      <span>或将 Markdown、PDF、HTML 文件拖到这里</span>
      {recentDocs.length > 0 && (
        <div className="welcomeRecent" aria-label="最近打开">
          <small>最近打开</small>
          <div>
            {recentDocs.map((m) => (
              <button key={m.id} onClick={() => void open(m.id, p).catch(warn)}>
                <b>{m.name}</b>
                <span>{logicalPath(m.id)}</span>
              </button>
            ))}
          </div>
        </div>
      )}
      {!practicing && !s.started && (
        <div className="welcomeSecondary">
          <button className="welcomeCloud" onClick={() => openBrowser('', p, false)}>
            <Globe />
            内置浏览器
          </button>
          <button className="welcomeCloud" onClick={() => showCloud()}>
            <Cloud />
            {cloud.user ? '云端同步' : '连接坚果云'}
          </button>
        </div>
      )}
    </div>
  )
}
// Keep WebView2 from handing focus to the host window or controls
// underneath the active dialog when the user reaches either Tab boundary.
export function containTab(e: React.KeyboardEvent<HTMLElement>) {
  if (e.key !== 'Tab' || e.defaultPrevented || e.ctrlKey || e.altKey) return
  const controls = Array.from(
    e.currentTarget.querySelectorAll<HTMLElement>(
      'button,input,select,textarea,a[href],summary,[tabindex],[contenteditable=true]',
    ),
  ).filter(
    (el) => el.tabIndex >= 0 && !el.matches(':disabled') && el.checkVisibility({ visibilityProperty: true }),
  )
  if (e.shiftKey) controls.reverse()
  if (!controls.length || document.activeElement === controls.at(-1)) {
    e.preventDefault()
    controls[0]?.focus()
  }
}
export function Modal({
  title,
  heading,
  children,
  close,
  onEscape = close,
  wide = false,
  className = '',
}: {
  title: string
  heading?: React.ReactNode
  children: React.ReactNode
  close?: () => void
  onEscape?: () => void
  wide?: boolean
  className?: string
}) {
  const el = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const n = el.current!
    n.showModal()
    const target =
      n.querySelector<HTMLElement>(
        '[autofocus],input:not([type="checkbox"],[type="radio"],[type="hidden"]),textarea',
      ) ??
      n.querySelector<HTMLElement>('button.primary') ??
      Array.from(n.querySelectorAll<HTMLElement>('button')).find(
        (b) => !b.matches(':disabled') && b.getAttribute('aria-label') !== '关闭',
      )
    target?.focus({ preventScroll: true })
    return () => {
      n.close()
      requestAnimationFrame(() => {
        if (document.querySelector('dialog[open]')) return
        if (opener && opener.isConnected && opener !== document.body) opener.focus({ preventScroll: true })
        else {
          const p = active()
          if (p && p.mode !== 'read') actions[p.id]?.resumeEditor()
        }
      })
    }
  }, [])
  return (
    <dialog
      aria-label={title}
      closedby={close ? undefined : 'none'}
      className={[wide ? 'large' : '', className].filter(Boolean).join(' ')}
      ref={el}
      onKeyDown={(e) => {
        // A second native close request can be non-cancelable. Keep a
        // required choice open even on WebViews predating closedby.
        if (e.key === 'Escape' && !close && !e.defaultPrevented && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          if (!e.repeat) onEscape?.()
          return
        }
        containTab(e)
      }}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        onEscape?.()
      }}
      onMouseDown={(e) => {
        if (e.target === el.current) close?.()
      }}
    >
      <div>
        <header>
          {heading ?? <strong>{title}</strong>}
          {close && (
            <Btn label="关闭" onClick={close}>
              <X />
            </Btn>
          )}
        </header>
        {children}
      </div>
    </dialog>
  )
}
export function Question() {
  const q = ui.question!,
    input = useRef<HTMLInputElement>(null),
    cancelBtn = useRef<HTMLButtonElement>(null)
  const opts = q.options || ['确定', '取消']
  useLayoutEffect(() => {
    if (input.current) input.current.select()
    else if (q.danger && cancelBtn.current) cancelBtn.current.focus({ preventScroll: true })
  }, [q])
  return (
    <Modal title={q.title} close={() => q.answer(null)}>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          q.answer(input.current?.value ?? (q.danger ? null : (opts[0] ?? '确定')))
        }}
      >
        {q.message && <p className="explain">{q.message}</p>}
        {q.initial !== undefined && <input ref={input} defaultValue={q.initial} aria-label={q.title} />}
        <footer>
          {opts.map((label, i) => (
            <button
              key={label}
              ref={label === '取消' || (q.danger && i === opts.length - 1 && i > 0) ? cancelBtn : undefined}
              type={!q.danger && i === 0 ? 'submit' : 'button'}
              className={i ? '' : q.danger ? 'danger' : 'primary'}
              onClick={
                !q.danger && i === 0
                  ? undefined
                  : () => q.answer(label === '取消' ? null : (input.current?.value ?? label))
              }
            >
              {label}
            </button>
          ))}
        </footer>
      </form>
    </Modal>
  )
}
// Fixed overlays must follow the visible viewport, not a cached window size.
// Re-measure after changes in text, DPI, docked panels and available height.
type Placement = (el: HTMLElement) => { x: number; y: number }
export function usePopupPosition(
  ref: React.RefObject<HTMLElement | null>,
  position: Placement,
  target?: Element | null,
) {
  const latest = useRef(position)
  useLayoutEffect(() => {
    latest.current = position
  })
  const update = React.useCallback(() => {
    const el = ref.current
    if (!el) return
    const { x, y } = latest.current(el)
    el.style.left = Math.max(8, Math.min(x, innerWidth - el.offsetWidth - 8)) + 'px'
    el.style.top = Math.max(8, Math.min(y, innerHeight - el.offsetHeight - 8)) + 'px'
  }, [ref])
  useLayoutEffect(update)
  useLayoutEffect(() => {
    if (!ref.current) return
    const observer = new ResizeObserver(update)
    observer.observe(ref.current)
    if (target) {
      observer.observe(target)
      window.addEventListener('scroll', update, true)
    }
    window.addEventListener('resize', update)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [update, target])
}

export function Menu() {
  const ref = useRef<HTMLDivElement>(null),
    m = ui.menu!
  const trigger = React.useMemo(
    () => m.anchor ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null),
    [m],
  )
  const keyboard = !m.x && !m.y && trigger && trigger !== document.body
  usePopupPosition(
    ref,
    (el) => {
      const anchor = m.anchor ?? (keyboard ? trigger : null)
      if (anchor) {
        const box = anchor.getBoundingClientRect()
        const below = innerHeight - box.bottom - 12
        const above = box.top - 12
        // Scroll long menus on the side with room, keeping the trigger
        // reachable even after the window is resized.
        el.style.maxHeight = Math.max(100, above, below) + 'px'
        const flip = el.offsetHeight > below && above > below
        return {
          x: box.left + box.width / 2 < innerWidth / 2 ? box.left : box.right - el.offsetWidth,
          y: flip ? box.top - el.offsetHeight - 4 : box.bottom + 4,
        }
      }
      el.style.maxHeight = ''
      return m
    },
    m.anchor ?? (keyboard ? trigger : null),
  )
  useLayoutEffect(() => {
    const root = ref.current!
    if (keyboard && !m.field)
      root.querySelector<HTMLButtonElement>('button:enabled')?.focus({ preventScroll: true })
    // Right-clicking a cell can deliver an earlier scroll event after the
    // menu opens. Dismiss only if the viewport has actually moved since.
    const offsets = new Map(
      [...document.querySelectorAll('.scroller')].map((el) => [el, [el.scrollLeft, el.scrollTop]]),
    )
    const dismiss = (e: Event) => {
      if (ui.menu !== m) return
      if (e.type === 'scroll' && e.target instanceof Element) {
        const at = offsets.get(e.target)
        if (at && e.target.scrollLeft === at[0] && e.target.scrollTop === at[1]) return
      }
      const inside = e.target instanceof Node && root.contains(e.target)
      if (e instanceof KeyboardEvent && !e.isComposing && !e.altKey && !e.ctrlKey && !e.metaKey) {
        if (m.field && ['Enter', 'ArrowDown', 'ArrowUp'].includes(e.key)) {
          e.preventDefault()
          e.stopPropagation()
          if (e.key === 'Enter') root.querySelector('button')?.click()
          return
        }
        if (!m.field && ['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) {
          const buttons = [...root.querySelectorAll<HTMLButtonElement>('button:enabled')]
          const index = buttons.indexOf(document.activeElement as HTMLButtonElement)
          e.preventDefault()
          e.stopPropagation()
          const next =
            e.key === 'Home'
              ? 0
              : e.key === 'End'
                ? buttons.length - 1
                : e.key === 'ArrowDown'
                  ? (index + 1) % buttons.length
                  : index <= 0
                    ? buttons.length - 1
                    : index - 1
          buttons[next]?.focus({ preventScroll: true })
          buttons[next]?.scrollIntoView({ block: 'nearest' })
          return
        }
        if (e.key === 'Escape' || e.key === 'Tab') {
          if (e.key === 'Escape') e.preventDefault()
          e.stopPropagation()
          if (inside) trigger?.focus({ preventScroll: true })
          ui.menu = null
          emit()
          return
        }
      }
      if (inside) return
      if (e instanceof KeyboardEvent && e.target === m.anchor && ['Enter', ' '].includes(e.key)) return
      if (e instanceof KeyboardEvent && ['Shift', 'Control', 'Alt', 'Meta', 'Tab'].includes(e.key)) return
      if (ui.menu === m) {
        ui.menu = null
        emit()
      }
    }
    m.field?.addEventListener('blur', dismiss)
    window.addEventListener('scroll', dismiss, true)
    window.addEventListener('blur', dismiss)
    window.addEventListener('keydown', dismiss, true)
    return () => {
      m.field?.removeEventListener('blur', dismiss)
      window.removeEventListener('scroll', dismiss, true)
      window.removeEventListener('blur', dismiss)
      window.removeEventListener('keydown', dismiss, true)
    }
  }, [m, keyboard, trigger])
  const popup = (
    <div className="pop menu" ref={ref} onMouseDown={(e) => e.preventDefault()}>
      {m.items.map((item, i) =>
        item ? (
          <button
            key={i}
            disabled={item[3]?.()}
            data-danger={item[5] || undefined}
            onClick={() => {
              if (ref.current?.contains(document.activeElement)) trigger?.focus({ preventScroll: true })
              ui.menu = null
              emit()
              Promise.resolve().then(item[1]).catch(warn)
            }}
          >
            {item[4] ? (
              <span className="menuLabel">
                {React.createElement(item[4], { size: 16, 'aria-hidden': true })}
                {item[0]}
              </span>
            ) : (
              item[0]
            )}
            <kbd>{item[2]}</kbd>
          </button>
        ) : (
          <hr key={i} />
        ),
      )}
    </div>
  )
  // A modal dialog makes every element outside it inert.
  const dialog = m.field?.closest('dialog')
  return dialog ? createPortal(popup, dialog) : popup
}
export function trackPointer(
  e: React.PointerEvent,
  move: (x: number, y: number, dx: number, dy: number) => void,
  done: (release?: PointerEvent) => void,
  handle: Element = e.currentTarget,
) {
  e.preventDefault()
  e.stopPropagation()
  const pointerId = e.pointerId
  if (handle.isConnected) handle.setPointerCapture(pointerId)
  const startX = e.clientX,
    startY = e.clientY
  // A captured pointer id identifies the device, not the age of a sample.
  // WebView can deliver an older move after a newer one. Keep equal stamps
  // in dispatch order (coarse clocks) and always honor release / cancellation.
  let latest = e.nativeEvent.timeStamp
  const track = (ev: PointerEvent) => {
    if (ev.pointerId !== pointerId || ev.timeStamp < latest) return
    // A release outside the window can arrive only as the next hover.
    if (!(ev.buttons & 1)) return abort()
    latest = ev.timeStamp
    move(ev.clientX, ev.clientY, ev.clientX - startX, ev.clientY - startY)
  }
  const lifetime = new AbortController()
  const options = { signal: lifetime.signal }
  const end = (release?: PointerEvent) => {
    if (lifetime.signal.aborted) return
    lifetime.abort()
    if (handle.isConnected && handle.hasPointerCapture(pointerId)) handle.releasePointerCapture(pointerId)
    done(release)
  }
  const up = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) end(ev)
    },
    abort = () => end(),
    lost = (ev: PointerEvent) => {
      if (ev.pointerId === pointerId) abort()
    },
    key = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.stopImmediatePropagation()
        abort()
      }
    }
  window.addEventListener('pointermove', track, options)
  window.addEventListener('pointerup', up, options)
  window.addEventListener('pointercancel', lost, options)
  window.addEventListener(
    'lostpointercapture',
    (ev) => {
      if (ev.target === handle || !handle.isConnected) lost(ev)
    },
    options,
  )
  messages.addEventListener('cancelDrag', abort, options)
  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.hidden) abort()
    },
    options,
  )
  window.addEventListener('blur', abort, options)
  window.addEventListener('keydown', key, { ...options, capture: true })
  return { abort, signal: lifetime.signal }
}

// Hold the line width of large documents while the divider follows the
// pointer. Clip within the moving pane, then rewrap once on release.
export function resizeLayout(
  e: React.PointerEvent,
  update: (dx: number, dy: number) => void,
  cancel: () => void,
  preview: (dx: number, dy: number) => number,
) {
  const handle = e.currentTarget as HTMLElement
  // On very large sheets even clipping a moving surface costs multiple
  // frames. Move only the exact divider and commit the new bounds on release.
  const guide = !!document.querySelector('.paneSlot:not([hidden]) .paperGroup:nth-child(76)')
  const vertical = handle.classList.contains('column')
  const held = guide
    ? []
    : Array.from(
        document.querySelectorAll<HTMLElement>(
          '.paneSlot:not([hidden]) :is(.sheets:has(.paperGroup:nth-child(16)),.pdfRoot,.htmlRoot)',
        ),
        (el) => ({ el, width: el.getBoundingClientRect().width }),
      )
  for (const { el, width } of held) el.style.width = width + 'px'
  document.body.classList.add('draggingLayout')
  handle.classList.add('adjusting')
  const x = e.clientX,
    y = e.clientY
  let frame = 0,
    dx = 0,
    dy = 0
  trackPointer(
    e,
    (_x, _y, a, b) => {
      dx = a
      dy = b
      frame ||= requestAnimationFrame(() => {
        frame = 0
        if (guide)
          handle.style.transform = (vertical ? 'translateY(' : 'translateX(') + preview(dx, dy) + 'px)'
        else update(dx, dy)
      })
    },
    (release) => {
      cancelAnimationFrame(frame)
      handle.style.transform = ''
      handle.classList.remove('adjusting')
      if (release) update(release.clientX - x, release.clientY - y)
      else cancel()
      for (const { el } of held) el.style.width = ''
      document.body.classList.remove('draggingLayout')
      change()
    },
  )
}

export function drag(
  e: React.PointerEvent,
  move: Parameters<typeof trackPointer>[1],
  done?: (cancel: boolean) => void,
  handle?: Element,
) {
  document.body.classList.add('dragging')
  trackPointer(
    e,
    move,
    (release) => {
      document.body.classList.remove('dragging')
      done?.(!release)
      change()
    },
    handle,
  )
}
// In a split workspace, the window and each document/browser can host
// several sidebars. Keep ownership with the document for navigation.
function moveSidebar(e: React.PointerEvent, origin: HTMLElement, p?: Pane) {
  const views = panes(s.layout)
  const work = document.querySelector<HTMLElement>('.work')!
  const split = work.querySelector('.split')!.getBoundingClientRect()
  const bounds = work.getBoundingClientRect()
  const areas = [work, ...work.querySelectorAll<HTMLElement>('.paneSlot:not([hidden]) > .pane')].map(
    (el) => ({
      box: el.getBoundingClientRect(),
      id: el.dataset.pane || 'window',
      children: Array.from(el.querySelectorAll<HTMLElement>(':scope > .sidebar:not(.transient)'))
        .filter((n) => n !== origin)
        .map((n) => ({
          side: n.classList.contains('left') ? 'left' : 'right',
          box: n.getBoundingClientRect(),
          item: n.dataset.owner ? views.find((v) => v.id === n.dataset.owner)! : s,
        })),
    }),
  )
  const target = p || s
  const layer = document.createElement('div')
  layer.className = 'dockLayer'
  const zone = document.createElement('div')
  zone.className = 'dockZone target'
  const label = document.createElement('span')
  zone.append(label)
  layer.append(zone)
  const pick = (x: number, y: number) => {
    if (x < bounds.left || x > bounds.right || y < bounds.top - 32 || y > bounds.bottom) return
    const area =
      x < Math.max(split.left, bounds.left + 24) || x > Math.min(split.right, bounds.right - 24)
        ? areas[0]
        : areas
            .slice(1)
            .find(
              ({ box }) =>
                x >= box.left && x <= box.right && Math.max(y, bounds.top) >= box.top && y <= box.bottom,
            )
    if (!area) return
    const { box, id } = area
    const side = x < box.left + box.width / 2 ? 'left' : 'right'
    const distance = side === 'left' ? x - box.left : box.right - x
    const peers = area.children
      .filter((c) => c.side === side)
      .sort((a, b) => (side === 'left' ? a.box.x - b.box.x : b.box.x - a.box.x))
    let offset = 0,
      index = 0
    for (const peer of peers) {
      if (distance < offset + peer.box.width / 2) break
      index++
      offset += peer.box.width
    }
    const width = Math.min(box.width * 0.29, target.width)
    Object.assign(layer.style, {
      top: box.top + 'px',
      height: box.height + 'px',
      width: width + 'px',
      left: (side === 'left' ? box.left + offset : box.right - offset - width) + 'px',
    })
    zone.style.width = '100%'
    label.textContent =
      (id === 'window' ? '窗口' : '分区') +
      (side === 'left' ? '左侧' : '右侧') +
      (peers.length ? (index === 0 ? ' · 靠外' : index === peers.length ? ' · 靠正文' : ' · 插入') : '')
    return () => {
      capture()
      target.side = side
      target.dock = id === (p?.id || 'window') ? undefined : id
      const items = peers.map((c) => c.item)
      items.splice(index, 0, target)
      items.forEach((item, i) => {
        item.dockOrder = i
      })
    }
  }
  let drop: (() => void) | undefined
  drag(
    e,
    (x, y, dx, dy) => {
      if (!layer.isConnected) {
        if (Math.hypot(dx, dy) < 4) return
        origin.classList.add('lifting')
        document.body.classList.add('docking')
        document.body.append(layer)
      }
      drop = pick(x, y)
      layer.style.visibility = drop ? 'visible' : 'hidden'
    },
    (cancel) => {
      layer.remove()
      document.body.classList.remove('docking')
      origin.classList.remove('lifting')
      if (!cancel) drop?.()
    },
  )
}

export function Sidebar({
  p,
  children,
  tools,
  dismiss,
}: {
  dismiss?: () => void
  p?: Pane
  children: React.ReactNode
  tools?: React.ReactNode
}) {
  const target = p || s,
    side = target.side,
    title = p ? '章节大纲' : '文档库'
  const only = 'pane' in s.layout
  const remote = !only && !dismiss && !ui.maximizedPane ? target.dock : undefined
  const [destination, setDestination] = React.useState<HTMLElement | null>(null)
  useLayoutEffect(() => {
    const host =
      remote === 'window'
        ? document.querySelector<HTMLElement>('.work')
        : remote
          ? [...document.querySelectorAll<HTMLElement>('.paneSlot > .pane')].find(
              (el) => el.dataset.pane === remote,
            )
          : null
    setDestination(host ?? null)
  }, [remote, s.layout])
  const order =
    only || dismiss ? undefined : (side === 'left' ? -1 : 1) * Math.max(1, 10000 - (target.dockOrder ?? 0))
  const close = () => {
    if (dismiss) return dismiss()
    if (p) p.outline = false
    else s.library = false
    change()
  }
  function start(e: React.PointerEvent) {
    if ((e.target as Element).closest('button') || e.button) return
    const origin = e.currentTarget.parentElement!
    if (!only) return moveSidebar(e, origin, p)
    const area = document.querySelector('.work')!
    const bounds = area.getBoundingClientRect(),
      rect = origin.getBoundingClientRect()
    const peer = area.querySelector<HTMLElement>(p ? '.library' : '.outline')
    const peerSide = p ? s.side : active().side
    const layer = document.createElement('div')
    layer.className = 'dockLayer'
    Object.assign(layer.style, {
      left: bounds.x + 'px',
      top: bounds.y + 'px',
      width: bounds.width + 'px',
      height: bounds.height + 'px',
    })
    const ratio = parseFloat(getComputedStyle(origin).getPropertyValue('--sidebar-ratio'))
    const zones = (['left', 'right'] as const).flatMap((side) => {
      const same = peer && side === peerSide
      const edge = side === 'left' ? '左' : '右'
      // Use the outer visible panel edge for hit testing. Paint only the exact destination slot.
      const outerPanel =
        same && peer && (origin.classList.contains(side) && (p ? !s.outer : s.outer) ? origin : peer)
      const width = outerPanel ? outerPanel.getBoundingClientRect().width : 0
      const options = same ? [true, false] : [true]
      if (side === 'right') options.reverse()
      return options.map((outer) => {
        const el = document.createElement('div')
        el.className = 'dockZone'
        const size = same && outer ? width : bounds.width / 2 - width
        const libraryOuter = same ? (p ? !outer : outer) : s.outer
        const otherWidth = peer ? (p ? s.width : active().width) : 0
        const outside = p ? !libraryOuter : libraryOuter
        const firstWidth = Math.min(bounds.width * ratio, outside ? target.width : otherWidth)
        const slot = outside ? firstWidth : Math.min((bounds.width - firstWidth) * ratio, target.width)
        el.style.width = slot + 'px'
        el.style[side] = (same && !outer ? firstWidth : 0) + 'px'
        const label = document.createElement('span')
        label.textContent = same ? edge + '侧 · ' + (outer ? '靠窗' : '靠正文') : edge + '侧停靠'
        el.append(label)
        layer.append(el)
        return { el, side, outer, size }
      })
    })
    const ghost = origin.cloneNode(true) as HTMLElement
    ghost.classList.add('flying')
    ghost.querySelectorAll('[id]').forEach((n) => n.removeAttribute('id'))
    ghost.style.width = rect.width + 'px'
    ghost.style.height = rect.height + 'px'
    let choice: (typeof zones)[number] | undefined,
      moved = false
    const position = (dx: number, dy: number) =>
      'translate3d(' + Math.round(rect.x + dx) + 'px,' + Math.round(rect.y + dy) + 'px,0)'
    function finish(cancel: boolean) {
      if (!moved) return
      layer.remove()
      origin.classList.remove('lifting')
      const selector = p ? '[data-pane="' + p.id + '"] .outline' : '.work .library'
      if (!cancel && choice) {
        capture()
        target.side = choice.side
        if (s.side === active().side) s.outer = p ? !choice.outer : choice.outer
      }
      requestAnimationFrame(() => {
        const dest = document.querySelector<HTMLElement>(selector)
        if (!dest || matchMedia('(prefers-reduced-motion: reduce)').matches) return ghost.remove()
        const end = dest.getBoundingClientRect()
        const motion = ghost.animate(
          [
            { transform: ghost.style.transform, opacity: 0.85 },
            { transform: position(end.x - rect.x, end.y - rect.y), opacity: 1 },
          ],
          { duration: 155, easing: 'cubic-bezier(.2,.8,.25,1)' },
        )
        motion.onfinish = motion.oncancel = () => ghost.remove()
      })
    }
    drag(
      e,
      (x, y, dx, dy) => {
        if (!moved) {
          if (Math.hypot(dx, dy) < 4) return
          moved = true
          document.body.append(ghost, layer)
          ghost.querySelector('.scroller')!.scrollTop = origin.querySelector('.scroller')!.scrollTop
          origin.classList.add('lifting')
        }
        ghost.style.transform = position(dx, dy)
        const inside = x >= bounds.left && x <= bounds.right && y >= bounds.top - 36 && y <= bounds.bottom
        let end = bounds.left
        choice = inside ? zones.find((z) => x <= (end += z.size)) : undefined
        for (const z of zones) z.el.classList.toggle('target', z === choice)
      },
      finish,
    )
  }
  const other = side === 'left' ? 'right' : 'left'
  const panel = (
    <aside
      data-owner={p?.id}
      className={'sidebar ' + (p ? 'outline ' : 'library ') + side + (dismiss ? ' transient' : '')}
      style={{ width: target.width, order }}
    >
      <header
        onPointerDown={dismiss ? undefined : start}
        title={
          dismiss ? undefined : only ? '拖动栏头停靠到左侧或右侧' : '拖到分区左右侧或窗口边缘，同侧可调整顺序'
        }
      >
        <strong>{title}</strong>
        {!dismiss && <GripHorizontal className="grip" />}
        {tools}
        {!dismiss && (
          <Btn
            label="切换停靠侧"
            onClick={() => {
              capture()
              target.side = other
              change()
            }}
          >
            {other === 'left' ? <PanelLeft /> : <PanelRight />}
          </Btn>
        )}
        <Btn label={'收起' + title} onClick={close}>
          <X />
        </Btn>
      </header>
      {children}
      {!dismiss && (
        <div
          className="sizer"
          onPointerDown={(e) => {
            const panel = e.currentTarget.parentElement!
            const width = panel.getBoundingClientRect().width
            const initial = target.width
            const resize = (w: number) => {
              target.width = w
              panel.style.width = w + 'px'
            }
            const limit = Math.min(520, panel.parentElement!.clientWidth * 0.29)
            const direction = side === 'left' ? 1 : -1
            const next = (dx: number) => Math.min(limit, Math.max(102, width + direction * dx))
            resizeLayout(
              e,
              (dx) => resize(dx === 0 ? initial : next(dx)),
              () => resize(initial),
              (dx) => (next(dx) - width) * direction,
            )
          }}
        />
      )}
    </aside>
  )
  return remote && destination && destination.isConnected ? createPortal(panel, destination) : panel
}
export const Arrow = ({ fold }: { fold?: boolean }) => (fold ? <ChevronRight /> : <ChevronDown />)
