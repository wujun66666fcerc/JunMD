import React, { memo, useEffect, useImperativeHandle, useRef, useState } from 'react'
import { createPortal, flushSync } from 'react-dom'
import { Database, FileCode2, FileText, FileType2, Folder, FolderOpen } from 'lucide-react'
import { Arrow, trackPointer } from './common'
import { dropped, messages } from './bridge'
import { docKind, Entry, homeId, prepareMove, uid } from './model'
import { active, applyTree, cancelOpen, get, meta, s, ui, warn } from './store'
import { endAt, layoutTree, Placement, rowAt, rowHeight, slotAt, TreeLayout } from './treeLayout'

// Share the exact row geometry, hierarchy guides and icons with the resting tree.
export const Branch = memo(function Branch({
  lines,
  file,
  fold,
  name,
}: {
  lines: string
  file: boolean
  fold?: boolean
  name?: string
}) {
  const kind = file && name ? docKind(name) : 'md'
  return (
    <>
      {lines && (
        <i className="branch" aria-hidden="true">
          {Array.from(lines, (line, i) => (
            <i key={i} className={line === '0' ? 'last' : ''} />
          ))}
        </i>
      )}
      {file ? (
        kind === 'pdf' ? (
          <FileType2 className="kindPdf" />
        ) : kind === 'html' ? (
          <FileCode2 className="kindHtml" />
        ) : (
          <FileText />
        )
      ) : (
        <>
          <Arrow fold={fold} />
          {!lines ? <Database /> : fold ? <Folder /> : <FolderOpen />}
        </>
      )}
    </>
  )
})

type Preview = {
  layout: TreeLayout
  roots: Set<string>
  inside?: string
  covered?: string
  first: number
  last: number
  external: boolean
  start?: Map<string, number>
}
type Paint = (view: Preview | null) => void

// Focus stays in the main tree. Only the viewport and two extra rows on
// each side participate in the animated drop preview.
export function TreeProjection({ ref }: { ref: React.Ref<Paint> }) {
  const [view, paint] = useState<Preview | null>(null)
  useImperativeHandle(ref, () => paint, [])
  if (!view) return null
  const { layout, first, last, roots, inside } = view
  // Keep both groups in stable DOM order. Reinserting a keyed sibling in
  // the DOM cancels its running transition in WebView2. Only top should move.
  const visible = layout.rows.slice(first, last)
  const layers = [...visible.filter((row) => !row.carried), ...visible.filter((row) => row.carried)]
  return (
    <div
      className="treeStage"
      style={{ minHeight: layout.height, pointerEvents: view.external ? 'none' : undefined }}
      aria-hidden="true"
    >
      {layers.map(({ node, lines, top, carried }) => {
        const item = roots.has(node.id)
        const from = !carried ? view.start?.get(node.id) : undefined
        const entering = from !== undefined && from !== top
        return (
          <div
            key={node.id}
            data-entry={node.id}
            data-level={lines.length + 1}
            className={
              'treeRow ' +
              (!lines ? 'db ' : '') +
              (node.doc ? 'leaf ' : '') +
              (entering ? 'entering ' : '') +
              (view.covered === node.id ? 'underGrip ' : '') +
              (item ? 'previewDrop ' : carried ? 'previewChild ' : node.id === inside ? 'previewParent ' : '')
            }
            style={
              {
                '--depth': lines.length,
                '--row-y': top + 'px',
                '--start-y': entering ? from + 'px' : undefined,
              } as React.CSSProperties
            }
          >
            <Branch
              lines={lines}
              file={!!node.doc}
              fold={node.fold}
              name={node.doc ? (meta(node.doc)?.name ?? node.name) : node.name}
            />
            <span>{node.doc ? (meta(node.doc)?.name ?? node.name) : node.name}</span>
            {!node.doc && <i className="hover" />}
          </div>
        )
      })}
    </div>
  )
}

type AddFiles = (paths: string[], parent?: Entry, before?: string, positioned?: boolean) => Promise<void>
type Session = ReturnType<typeof begin>

// The drag image belongs to the pointer, not to the scrolling/projected tree.
// Only the icon and name travel. No copied controls, IDs or focusable content.
function carryRow({ row, layer }: { row: HTMLElement; layer: HTMLElement }, count: number) {
  // A zero-size flex anchor centers the actual label, even when it is
  // ellipsized, without a measuring layout or a transform on each move.
  const anchor = document.createElement('div')
  anchor.className = 'treeGrip'
  const el = document.createElement('div')
  const label = row.querySelector<HTMLElement>(':scope > span')!
  const selected = row.classList.contains('current') || row.classList.contains('chosen')
  el.className = 'treeCarry' + (row.classList.contains('db') ? ' db' : '') + (selected ? ' chosen' : '')
  const icon = row.querySelector(':scope > svg:last-of-type')
  if (icon) el.append(icon.cloneNode(true))
  const name = document.createElement('span')
  name.textContent = label.textContent
  name.style.maxWidth = label.getBoundingClientRect().width + 'px'
  el.append(name)
  if (count > 1) {
    const total = document.createElement('b')
    total.textContent = String(count)
    el.append(total)
  }
  anchor.append(el)
  let behind = false
  row.dataset.lifted = ''
  layer.append(anchor)
  return {
    follow(x: number, y: number) {
      anchor.style.left = x + 'px'
      anchor.style.top = y + 'px'
    },
    overText(value: boolean, coverSource: boolean) {
      if (coverSource !== (row.dataset.lifted === 'over')) row.dataset.lifted = coverSource ? 'over' : ''
      if (behind === value) return
      behind = value
      anchor.classList.toggle('overText', value)
    },
    remove() {
      anchor.remove()
      delete row.dataset.lifted
    },
  }
}

function begin(
  box: HTMLElement,
  initial: TreeLayout,
  ids: string[],
  incoming: Entry[],
  paint: Paint,
  cancel: () => void,
  handle?: { row: HTMLElement; layer: HTMLElement },
) {
  const source = initial.tree
  const move = prepareMove(source, ids, incoming)!
  const { roots } = move
  const files = move.files
  const external = !!incoming.length
  const savedScroll = box.scrollTop
  const rect = box.getBoundingClientRect()
  const area = box.querySelector('.treeLayer')!.getBoundingClientRect()
  const style = getComputedStyle(box.querySelector('.treeRow')!)
  const step = parseFloat(style.getPropertyValue('--step'))
  const base = parseFloat(style.getPropertyValue('--base'))
  const toggle = parseFloat(style.getPropertyValue('--toggle'))
  const carried = handle && carryRow(handle, roots.size)
  const life = new AbortController()
  const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches
  let x = 0,
    y = 0,
    frame = 0,
    lastTime = 0,
    carry = 0
  let view: Preview | null = null
  let current = initial
  let slot: Placement | undefined
  let previousY = NaN
  let previousX = NaN

  function draw(scroll: number) {
    const rows = current.rows
    const py = scroll + y - rect.top
    const hover = carried && within() ? rows[rowAt(rows, py)] : undefined
    // Keep one legible label when the pointer and projected row coincide.
    // Other rows, especially destination folders, retain their real names.
    const overlaps = hover && Math.abs(py - hover.top - rowHeight / 2) < 14
    const covered = overlaps && hover.node.id === handle?.row.id ? hover.node.id : undefined
    carried?.overText(!!overlaps && !covered, !slot && !!covered)
    if (!slot) {
      if (view) flushSync(() => paint(null))
      view = null
      return
    }
    const first = Math.max(0, rowAt(rows, scroll) - 2)
    const last = Math.min(rows.length, rowAt(rows, scroll + rect.height) + 3)
    if (
      view?.layout === current &&
      view.first === first &&
      view.last === last &&
      view.covered === covered &&
      view.inside === slot?.inside
    )
      return
    const start =
      !view && current !== initial && !reduced
        ? new Map(initial.rows.slice(first, last).map((r) => [r.node.id, r.top]))
        : undefined
    view = { layout: current, first, last, inside: slot?.inside, roots, start, external, covered }
    flushSync(() => paint(view))
  }

  function reset() {
    slot = undefined
    current = initial
    previousY = NaN
  }

  // Hit-test the destination layout, never a row that's easing out of the way.
  // Only the short tail below the last row is a target. A drop from Explorer with
  // no explicit destination follows the application's Home import policy.
  function aim(py: number) {
    if (x === previousX && py === previousY) return
    previousX = x
    previousY = py
    const index = rowAt(current.rows, py)
    const row = current.rows[index]
    if (external && !row) return reset()
    const held =
      row &&
      (row.carried ||
        (current === initial && (roots.has(row.node.id) || row.parents.some((id) => roots.has(id)))))
    // Aim at the guide of an outer level with the same inset as the row icon.
    const depth = Math.max(0, Math.floor((x - area.left - base - toggle) / step))
    let next = endAt(current, index, py, depth, files, roots)
    if (!next) {
      if (!row) return reset()
      if (held) return
      next = slotAt(row, py, files, homeId)
    }
    // In a projected tree the first child or the next sibling can be the
    // placeholder itself. Its successor belongs to this slot, not its old home.
    if (slot && next.parent === slot.parent && next.before && roots.has(next.before))
      next.before = slot.before
    if (next.parent && next.before && move.parents.get(next.parent)?.children[0]?.id === next.before)
      next.inside = next.parent
    if (slot && slot.parent === next.parent && slot.before === next.before && slot.inside === next.inside)
      return
    if (move.atOrigin(next.parent, next.before)) return reset()
    const sorted = move.project(next.parent, next.before)
    if (!sorted) return reset()
    current = layoutTree(sorted, roots)
    slot = next
  }

  function within() {
    return x >= area.left && x < area.right && y >= rect.top && y < rect.bottom
  }
  function tick(time: number, scroll = box.scrollTop) {
    frame = 0
    if (!box.isConnected || source !== s.tree) {
      cancel()
      return
    }
    if (!within()) {
      reset()
      draw(scroll)
      lastTime = carry = 0
      return
    }
    const top = y - rect.top,
      bottom = rect.bottom - y
    const zone = Math.min(58, rect.height * 0.22)
    const depth = 1 - Math.min(top, bottom) / zone
    let again = false
    if (depth > 0) {
      const dt = lastTime ? Math.min(40, time - lastTime) : 0
      lastTime = time
      // Preserve less than one device pixel of movement on high refresh
      // displays. A rounded scrollTop is not evidence of reaching an edge.
      const distance = dt * (0.08 + 1.03 * depth * depth) * (top < bottom ? -1 : 1)
      // Leave the bottom reading margin below the viewport. Otherwise
      // holding at the edge scrolls the last valid row out from under the cursor.
      const limit = current.height - rect.height - 2
      const wanted = scroll + distance + carry
      if (top < bottom) box.scrollTop = wanted
      else if (scroll < limit) box.scrollTop = Math.min(limit, wanted)
      scroll = box.scrollTop
      const end = top < bottom ? scroll <= 0 : scroll >= limit - 0.5
      carry = end ? 0 : wanted - scroll
      again = !end
    } else lastTime = carry = 0
    const before = current
    aim(scroll + top)
    draw(scroll)
    if (again || (depth > 0 && current !== before)) queue()
  }
  function queue() {
    if (!frame && !life.signal.aborted) frame = requestAnimationFrame(tick)
  }
  let pickup = true
  function over(px: number, py: number) {
    x = px
    y = py
    carried?.follow(px, py)
    if (pickup) {
      pickup = false
      tick(0, savedScroll)
    } else queue()
  }

  function finish(release?: { clientX: number; clientY: number }) {
    if (life.signal.aborted) return
    life.abort()
    cancelAnimationFrame(frame)
    const atRelease = box.scrollTop
    if (release && source === s.tree && box.isConnected) {
      x = release.clientX
      y = release.clientY
      if (within()) aim(atRelease + y - rect.top)
      else reset()
    } else reset()

    carried?.remove()
    if (!box.isConnected) return
    const commit = !!slot
    const scroll = commit ? atRelease : savedScroll
    if (view || commit)
      flushSync(() => {
        paint(null)
        if (commit && !external) {
          void applyTree(current.tree, Array.from(roots), '撤销移动')
        }
      })
    box.scrollTop = scroll
    if (
      external &&
      !commit &&
      release &&
      source === s.tree &&
      x >= rect.left &&
      x < rect.right &&
      y >= rect.top &&
      y < rect.bottom
    )
      return { parent: homeId, before: source[0].children[0]?.id }
    return slot
  }
  box.addEventListener('scroll', queue, { signal: life.signal, passive: true })
  return { over, finish }
}
export function useTreeDrag(layout: TreeLayout, addFiles: AddFiles) {
  const paint = useRef<Paint>(null)
  const layer = useRef<HTMLDivElement>(null)
  const activeDrag = useRef<Session | null>(null)
  const abort = useRef<(() => void) | undefined>(undefined)
  const consumed = useRef(false)
  function stop() {
    abort.current?.()
    activeDrag.current?.finish()
    activeDrag.current = null
  }
  useEffect(() => {
    window.addEventListener('blur', stop)
    window.addEventListener('resize', stop)
    messages.addEventListener('cancelDrag', stop)
    return () => {
      window.removeEventListener('blur', stop)
      window.removeEventListener('resize', stop)
      messages.removeEventListener('cancelDrag', stop)
      stop()
    }
  }, [])
  function start(e: React.PointerEvent<HTMLDivElement>) {
    if (e.isPrimary && e.button === 0) stop()
    consumed.current = false
    const n = e.currentTarget
    if (
      e.button !== 0 ||
      !e.isPrimary ||
      n.id === homeId ||
      ui.rename ||
      ui.pendingTree ||
      (e.target as Element).closest('button,input')
    )
      return
    const box = n.closest<HTMLElement>('.tree')!
    const x = e.clientX,
      y = e.clientY
    const ids = ui.selected.includes(n.id) ? ui.selected.filter((id) => id !== homeId) : [n.id]
    n.focus({ preventScroll: true })
    const lift = (px: number, py: number) => {
      if (!activeDrag.current) {
        if (Math.hypot(px - x, py - y) < 5 || !paint.current || !box.isConnected) return
        consumed.current = true
        cancelOpen(active())
        activeDrag.current = begin(box, layout, ids, [], paint.current, stop, {
          row: n,
          layer: layer.current!,
        })
      }
      activeDrag.current.over(px, py)
    }
    const tracking = trackPointer(e, lift, (release) => {
      abort.current = undefined
      if (release) lift(release.clientX, release.clientY)
      else consumed.current = true
      activeDrag.current?.finish(release)
      activeDrag.current = null
    })
    abort.current = tracking.abort
  }
  function external(e: React.DragEvent<HTMLDivElement>) {
    if (!e.dataTransfer.types.includes('Files') || !paint.current || abort.current) return
    e.preventDefault()
    e.stopPropagation()
    if (ui.pendingTree) return
    if (!activeDrag.current) {
      // Windows withholds file names until drop. Avoid persisting a fake entry.
      const count = Array.from(e.dataTransfer.items).filter((i) => i.kind === 'file').length
      const id = uid()
      const entry = {
        id,
        name: count > 1 ? '加入 ' + count + ' 个文档' : '加入文档',
        children: [],
        doc: id,
      }
      activeDrag.current = begin(e.currentTarget, layout, [], [entry], paint.current, stop)
    }
    return activeDrag.current
  }
  const events = {
    onKeyDownCapture(e: React.KeyboardEvent) {
      // A keyboard command must never mutate the hierarchy under a live preview.
      if (activeDrag.current && e.key !== 'Escape' && !['Shift', 'Control', 'Alt', 'Meta'].includes(e.key))
        stop()
    },
    onClickCapture(e: React.MouseEvent) {
      if (consumed.current && e.detail) {
        e.preventDefault()
        e.stopPropagation()
      }
    },
    onPointerDownCapture() {
      consumed.current = false
    },
    onDoubleClickCapture(e: React.MouseEvent) {
      if (consumed.current) e.stopPropagation()
    },
    // Native dragenter can be the last event before release, particularly
    // if auto-scroll changes the row under a stationary pointer.
    onDragEnter(e: React.DragEvent<HTMLDivElement>) {
      external(e)?.over(e.clientX, e.clientY)
    },
    onDragOver(e: React.DragEvent<HTMLDivElement>) {
      const session = external(e)
      if (!session) return
      e.dataTransfer.dropEffect = 'copy'
      session.over(e.clientX, e.clientY)
    },
    onDragLeave(e: React.DragEvent<HTMLDivElement>) {
      if (!abort.current && !e.currentTarget.contains(e.relatedTarget as Node)) stop()
    },
    onDrop(e: React.DragEvent<HTMLDivElement>) {
      const session = external(e)
      if (!session) return
      const slot = session.finish(e)
      activeDrag.current = null
      if (slot)
        dropped(e.dataTransfer)
          .then((paths) => addFiles(paths, get(slot.parent), slot.before, true))
          .catch(warn)
    },
  }
  return {
    paint,
    start,
    events,
    pointerLayer: createPortal(<div ref={layer} className="treePointer" aria-hidden="true" />, document.body),
  }
}
