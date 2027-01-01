import type { Mark } from './model'

export type Position = NonNullable<Mark['margin']>
type Line = {
  x: number
  end: number
  y: number
  rowTop: number
  middle: number
  from: number
  node: Text | null
}
type Item = { el: HTMLElement; note: Mark; marks: HTMLElement[]; lines: Line[]; index: number; auto: number }
type Card = Item & Line & { height: number; top: number; target: number; fixed: boolean }
export type Adjustment = { el: HTMLElement; top: number; height: number; index: number; side: number }
export const minHeight = 43
const gapY = 9

function characterY(node: Text, offset: number) {
  const range = new Range()
  range.setStart(node, offset)
  range.setEnd(node, offset + 1)
  const rect = range.getBoundingClientRect()
  return rect.top + rect.height / 2
}

// Each marked inline run wraps one text node (possibly inside a search
// highlight). Use the middle character of the chosen line, not its screen
// coordinates or row number: both change when the column is resized.
export function lineOffset(item: Item, index: number) {
  const { node, middle, from } = item.lines[index]
  if (!node?.length || !node.isConnected) return from
  function boundary(y: number) {
    let lo = 0,
      hi = node!.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (characterY(node!, mid) < y) lo = mid + 1
      else hi = mid
    }
    return lo
  }
  const screenY = middle + item.el.parentElement!.getBoundingClientRect().top
  const start = boundary(screenY - 6),
    end = boundary(screenY + 6)
  return from + Math.min(node.length - 1, Math.floor((start + end) / 2))
}

function collect(
  paper: HTMLElement,
  notes: Mark[],
  layer: HTMLElement,
  box: DOMRect,
  page: DOMRect,
  left: number,
  right: number,
) {
  const byId = new Map(notes.map((note) => [note.id, note]))
  const items = new Map<string, Item & { length: number }>()
  for (const el of layer.querySelectorAll<HTMLElement>('[data-memo]')) {
    const note = byId.get(el.dataset.memo!)
    if (note) items.set(note.id, { el, note, marks: [], lines: [], index: 0, length: 0, auto: 0 })
  }
  for (const mark of paper.querySelectorAll<HTMLElement>('[data-note]')) {
    const item = items.get(mark.dataset.note!)
    if (!item) continue
    const node = mark.matches('mark')
      ? (document.createTreeWalker(mark, NodeFilter.SHOW_TEXT).nextNode() as Text | null)
      : null
    const from = item.length
    item.length += node?.length || 1
    const start = item.note.margin?.start ?? 0
    const selected = start >= from && start < item.length
    const rects = mark.getClientRects()
    const clip = mark.closest('.wide,.codebox')?.getBoundingClientRect()
    const chosen =
      selected && node?.length && rects.length > 1 ? characterY(node, start - from) - page.top : undefined
    let nearest = Infinity
    for (const r of rects) {
      if (
        !r.width ||
        !r.height ||
        r.right < page.left ||
        r.left > page.right ||
        (clip && (r.left >= clip.right || r.right <= clip.left))
      )
        continue
      if (item.marks.at(-1) !== mark) item.marks.push(mark)
      const middle = r.top + r.height / 2 - page.top
      const x = Math.max(left, r.left - box.left),
        end = Math.min(right, r.right - box.left)
      const last = item.lines.at(-1)
      if (last && Math.abs(last.middle - middle) < 6) {
        last.x = Math.min(last.x, x)
        last.end = Math.max(last.end, end)
      } else {
        item.lines.push({
          x,
          end,
          y: (r.height > 52 ? r.top + Math.min(64, r.height / 2) : r.bottom + 2) - page.top,
          rowTop: r.top - page.top,
          middle,
          from,
          node,
        })
      }
      if (selected && Math.abs((chosen ?? middle) - middle) < nearest) {
        item.index = item.lines.length - 1
        nearest = Math.abs((chosen ?? middle) - middle)
      }
    }
  }
  const entries: Item[] = []
  for (const item of items.values()) {
    if (item.lines.length) entries.push(item)
  }
  for (const item of items.values()) {
    const hide = !item.lines.length
    if (item.el.hidden !== hide) item.el.hidden = hide
  }
  entries.sort((a, b) => a.lines[a.index].y - b.lines[b.index].y)
  return { entries, items }
}

// Preserve the moved note as the pivot. Pack both runs outwards, then
// correct at the page edges without increasing the document scroll range.
function fit(cards: Card[], limit: number, gap: number, active?: HTMLElement) {
  if (!cards.length) return
  // Keep the source order even when the requested top passes another mark.
  // The curves share their control x coordinates, so ordered ends don't cross.
  const pivot =
    cards.find((c) => c.el === active) ??
    cards
      .filter((c) => c.fixed)
      .reduce<Card | undefined>(
        (a, b) => (!a || (b.note.margin?.order ?? 0) > (a.note.margin?.order ?? 0) ? b : a),
        undefined,
      )
  let excess = 8 + cards.reduce((sum, c) => sum + c.height + gap, 0) - gap - limit
  if (excess > 0) {
    for (const c of [...cards.filter((c) => c !== pivot), ...(pivot ? [pivot] : [])]) {
      const cut = Math.min(Math.max(0, c.height - minHeight), excess)
      c.height -= cut
      excess -= cut
      if (excess <= 0) break
    }
  }
  if (pivot && excess <= 0) {
    // On one baseline the leaders share their starting height. Pick the
    // nearest feasible slot there, keeping every other note in order.
    const others = cards.filter((c) => c !== pivot)
    const slack = -excess
    let slot = cards.indexOf(pivot)
    let floor = 8
    for (let i = 0; i < slot; i++) floor += others[i].height + gap
    const error = (y: number) => Math.max(0, y - pivot.target, pivot.target - y - slack)
    const step = floor > pivot.target ? -1 : 1
    while (error(floor) > 0) {
      const neighbor = others[step < 0 ? slot - 1 : slot]
      if (neighbor?.y !== pivot.y) break
      const next = floor + step * (neighbor.height + gap)
      if (error(next) >= error(floor)) break
      floor = next
      slot += step
    }
    pivot.top = Math.max(floor, Math.min(pivot.target, floor + slack))
    pack(others.slice(0, slot), 8, pivot.top - gap, gap)
    pack(others.slice(slot), pivot.top + pivot.height + gap, limit, gap)
  } else pack(cards, 8, limit, gap)
}

function pack(cards: Card[], start: number, limit: number, gap: number) {
  let floor = start
  for (const c of cards) {
    c.top = Math.max(floor, c.target)
    floor = c.top + c.height + gap
  }
  let ceiling = limit
  for (let i = cards.length - 1; i >= 0;) {
    const last = cards[i]
    let first = i
    while (first > 0 && cards[first - 1].top + cards[first - 1].height + gap >= cards[first].top) first--
    let shift = 0
    for (let j = first; j <= i; j++) shift += cards[j].target - cards[j].top
    const delta = Math.max(
      start - cards[first].top,
      Math.min(shift / (i - first + 1), ceiling - last.height - last.top),
    )
    for (let j = first; j <= i; j++) cards[j].top += delta
    ceiling = cards[first].top - gap
    i = first - 1
  }
  floor = start
  for (const c of cards) {
    c.top = Math.max(c.top, floor)
    floor = c.top + c.height + gap
  }
}

// Snapshot DOM geometry once per reflow. Dragging reuses it, and scrolling
// either the document or a note requires no measuring or React updates.
export function measure(layer: HTMLElement, paper: HTMLElement, notes: Mark[]) {
  const view = paper.parentElement!
  const box = view.getBoundingClientRect(),
    page = paper.getBoundingClientRect()
  const css = getComputedStyle(paper)
  const samplePage = paper.classList.contains('pdfPages') ? paper.querySelector<HTMLElement>('.pdfPage') : null
  const pageBox = samplePage ? samplePage.getBoundingClientRect() : page
  const left = pageBox.left - box.left + (samplePage ? 0 : parseFloat(css.paddingLeft))
  const right = pageBox.right - box.left - (samplePage ? 0 : parseFloat(css.paddingRight))
  const space = Math.min(left - 12, box.width - right - 20)
  const gap = Math.min(46, Math.max(14, Math.round(space * 0.17)))
  const compact = space - gap < 76
  const width = compact
    ? Math.max(18, Math.min(26, Math.floor(left - 5)))
    : Math.min(222, Math.floor(space - gap))
  const edges = compact
    ? [Math.min(left - 3, width + 12), Math.max(right + 5, box.width - 20 - width)]
    : [left - gap, right + gap]
  const available = [edges[0] >= width + 1, edges[1] + width <= box.width - 17]
  const docks = available.every(Boolean) ? [edges[0] - width, edges[1]] : null
  const maxHeight = Math.max(minHeight, Math.floor(Math.min(box.height - 24, page.height - 20, 640)))
  layer.style.height = Math.floor(page.height) + 'px'
  layer.style.setProperty('--memo-width', width + 'px')
  layer.classList.toggle('compact', compact)
  const { entries, items } = collect(paper, notes, layer, box, page, left, right)
  if (entries.length > 0) paper.dataset.hasMargins = '1'
  else delete paper.dataset.hasMargins
  // Read phase: measure all auto heights before any style mutations.
  const bdiHeights = entries.map((item) =>
    compact ? 0 : item.el.querySelector('bdi')?.offsetHeight ?? 0,
  )
  const yAt = (i: number) => entries[i]?.lines[entries[i].index].y
  entries.forEach((item, i) => {
    const density = Math.min(yAt(i) - (yAt(i - 2) ?? -Infinity), (yAt(i + 2) ?? Infinity) - yAt(i))
    const lines = density < 50 ? 1 : density < 95 ? 3 : 7
    item.auto = compact ? 26 : Math.max(minHeight, 22 + Math.min(lines * 21, bdiHeights[i]))
  })
  const spacing = compact ? 5 : gapY
  const capacity = Math.max(
    0,
    Math.floor((page.height - 18 + spacing) / ((compact ? 26 : minHeight) + spacing)),
  )
  const painted = new Map<HTMLElement, string>()
  function place(active?: Adjustment) {
    const lanes: Card[][] = [[], []],
      bottom = [8, 8]
    const list = entries.map((item) => {
      const pin = active?.el === item.el ? active : undefined
      const saved = compact ? undefined : item.note.margin
      const index = pin?.index ?? item.index
      const line = item.lines[index] ?? item.lines[item.index]
      const height = compact
        ? 26
        : Math.max(minHeight, Math.min(maxHeight, pin?.height ?? saved?.height ?? item.auto))
      const target = pin?.top ?? line.y + (saved?.top ?? -height / 2)
      const fixed = !!pin || saved?.top !== undefined
      const side =
        pin?.side ?? (item.note.margin?.side ? Number(item.note.margin.side === 'right') : undefined)
      return {
        ...item,
        ...line,
        height,
        index,
        target,
        top: target,
        fixed,
        crowding: 0,
        dock: side !== undefined && available[side] ? side : undefined,
      }
    })
    if (active) list.sort((a, b) => a.y - b.y)
    // Reserve real slots before the same-row split. On a short page even
    // the rightmost mark must be able to move left without hiding itself.
    const room = available.map((ok) => (ok ? capacity : 0))
    const pinned = list.filter((c) => c.dock !== undefined)
    if (pinned.length > capacity) {
      const priority = (c: Card) => (c.el === active?.el ? Infinity : (c.note.margin?.order ?? 0))
      pinned.sort((a, b) => priority(b) - priority(a))
    }
    for (const c of pinned) {
      if (room[c.dock!] > 0) room[c.dock!]--
      else c.dock = undefined
    }
    // Look ahead to the next manual slot too. A note above it may have
    // a clear path on the other side instead of being pushed far upwards.
    const stops = [Infinity, Infinity]
    for (let i = list.length - 1; i >= 0; i--) {
      const c = list[i]
      if (c.dock !== undefined) stops[c.dock] = c.target
      else {
        const end = c.target + c.height + spacing
        c.crowding = Math.max(0, end - stops[0]) - Math.max(0, end - stops[1])
      }
    }
    // Different pen styles can differ by 3px on one baseline. Split that
    // row only once, balancing leader length against occupied vertical space.
    for (let i = 0; i < list.length;) {
      let j = i + 1
      while (j < list.length && Math.abs(list[j].y - list[i].y) < 6) j++
      const baseline = Math.min(list[j - 1].y, list[i].y + 3)
      const row = list.slice(i, j).sort((a, b) => a.x - b.x)
      // A manual left dock keeps earlier free marks on the left. After a
      // right dock, send later free marks to the right. Explicit docks win.
      const lastLeft = row.length > capacity ? -1 : row.findLastIndex((c) => c.dock === 0)
      let remaining = row.reduce((sum, c) => sum + c.height + spacing, 0)
      let rightRun = !available[0]
      for (const [k, c] of row.entries()) {
        c.y = baseline
        remaining -= c.height + spacing
        if (c.dock === 1) rightRun = true
        if (!rightRun && available[1] && k > lastLeft) {
          const nearLeft = c.x - edges[0] + 4 * Math.max(0, bottom[0] - c.target)
          const nearRight = edges[1] - c.end + 4 * (Math.max(0, bottom[1] - c.target) + remaining)
          rightRun = nearRight <= nearLeft + 6 * c.crowding
        }
        let side = c.dock ?? Number(rightRun)
        if (c.dock === undefined) {
          if (!room[side]) side = 1 - side
          if (!room[side]) {
            if (!c.el.hidden) c.el.hidden = true
            continue
          }
          room[side]--
        }
        lanes[side].push(c)
        bottom[side] = Math.max(bottom[side], c.target) + c.height + spacing
      }
      i = j
    }
    for (const [side, cards] of lanes.entries()) {
      fit(cards, page.height - 10, spacing, active?.el)
      const edge = edges[side],
        origin = side ? edge : edge - width
      for (const c of cards) {
        const { el, x, end, y, height, top } = c
        const hide = !available[side] || top + height > page.height - 4
        if (el.hidden !== hide) el.hidden = hide
        if (hide) continue
        const from = (side ? end + 2 : x - 2) - origin,
          to = edge - origin,
          bend = (side ? right : left) - origin
        const sy = y - top,
          ty = height / 2,
          mid = (bend + to) / 2
        const key = `${side} ${top} ${height} ${c.index} ${y}`
        if (painted.get(el) === key) continue
        painted.set(el, key)
        const path = el.querySelector('.leader')!
        const d = `M${from} ${sy} H${bend} C${mid} ${sy} ${mid} ${ty} ${to} ${ty}`
        el.dataset.side = side ? 'right' : 'left'
        el.style.left = origin + 'px'
        el.style.top = top + 'px'
        el.style.height = height + 'px'
        path.setAttribute('d', d)
        const head = el.querySelector<HTMLElement>('.marginOrigin')!
        head.style.left = from + 'px'
        head.style.top = sy + 'px'
        head.inert = compact || c.lines.length === 1
        head.ariaValueNow = String(c.index + 1)
        head.ariaValueMax = String(c.lines.length)
        const grip = el.querySelector<HTMLElement>('.marginGrip')!
        grip.ariaValueNow = String(height)
        grip.ariaValueMax = String(maxHeight)
      }
    }
  }
  return { entries, items, compact, place, maxHeight, docks, midX: (left + right) / 2 }
}
