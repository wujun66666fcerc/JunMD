import React, { memo, useLayoutEffect, useRef } from 'react'
import { stop } from './flow'
import { projectedParagraphs } from './live'
import { sameBlockVisual, type Block } from './markdown'
import type { Prefs } from './model'
import { acceptTable } from './tableProjection'
import { changedRange } from './textEdits'
import { layoutParts, layoutText, longRun, patchRun } from './textRuns'

const tableScroll = new WeakMap<Element, number>()
export function rememberTableScroll(e: React.UIEvent) {
  // Reading scrollLeft while replacing all the tables would force layout
  // of the outgoing projection.
  const el = e.target
  if (el instanceof Element && el.classList.contains('wide')) tableScroll.set(el, el.scrollLeft)
}

// Rebuilding a decoded image or a complete diagram even for one frame
// shortens the page. At the top/bottom no scroll correction can make up
// that difference. Reuse the visual only, never its editing coordinates.
function updateMedia(root: HTMLElement, html: string) {
  if (!root.firstChild || (!html.includes('class="photo"') && !html.includes('class="diagram"'))) return false
  const selector = '.photo img, .diagram'
  const old = root.querySelectorAll<HTMLElement>(selector)
  if (!old.length) return false
  const next = document.createElement('template')
  next.innerHTML = html
  const items = next.content.querySelectorAll<HTMLElement>(selector)
  const reuse = new Map<HTMLElement, HTMLElement>()
  items.forEach((el, index) => {
    const previous = old[index]
    if (previous instanceof HTMLImageElement && el instanceof HTMLImageElement) {
      if (
        (!previous.complete || previous.naturalWidth) &&
        previous.getAttribute('src') === el.getAttribute('src') &&
        previous.alt === el.alt
      ) {
        // Activating a template with src still set starts another download.
        el.removeAttribute('src')
        reuse.set(el, previous)
      }
    } else if (
      previous?.matches('.diagram') &&
      el.matches('.diagram') &&
      previous.dataset.source === el.textContent &&
      previous.querySelector('svg')
    ) {
      reuse.set(el, previous)
    }
  })
  // Moving a loaded image into the inert document would discard its decoder.
  const fragment = document.adoptNode(next.content)
  for (const [placeholder, visual] of reuse) placeholder.replaceWith(visual)
  root.replaceChildren(fragment)
  return true
}

function makeStopSpan(at: number) {
  const span = document.createElement('span')
  span.dataset.run = String(at)
  span.className = 'stop'
  span.dataset.ui = ''
  span.textContent = '\u200b'
  return span
}

function syncPlainBlock(root: HTMLElement, plain: 'live' | 'read') {
  const p = root.firstElementChild
  const row = root.lastElementChild
  if (!p || !row) return
  if (!p.hasAttribute('data-run')) p.setAttribute('data-run', '0')
  if (plain === 'live') {
    const at = Number(row.getAttribute('data-blank'))
    const existing = row.firstElementChild as HTMLElement | null
    if (existing && existing.classList.contains('stop') && row.childNodes.length === 1) {
      const target = String(at)
      if (existing.dataset.run !== target) existing.dataset.run = target
    } else {
      row.replaceChildren(makeStopSpan(at))
    }
  } else if (row.firstChild) {
    row.replaceChildren()
  }
}

function paintBlock(root: HTMLDivElement, old: Block | undefined, next: Block, forceRepair: boolean) {
  const oldHtml = old?.html ?? ''
  const html = next.html
  const plain = next.plain
  if (!forceRepair && old && plain && oldHtml === html) {
    syncPlainBlock(root, plain)
    return
  }
  if (!forceRepair && oldHtml && acceptTable(root, oldHtml, html)) {
    if (plain) syncPlainBlock(root, plain)
    return
  }
  const paragraph = root.firstElementChild
  if (!forceRepair && paragraph && projectedParagraphs.delete(paragraph)) {
    // A click can flush pending offsets during pointerdown. Replacing its
    // target would leave the caret at the previous typing position.
    const nextTpl = document.createElement('template')
    nextTpl.innerHTML = html
    const first = nextTpl.content.firstChild
    if (plain && first instanceof Element) first.setAttribute('data-run', '0')
    // Joining runs on the actual paragraph would discard the active caret.
    const needsClone =
      !plain || paragraph.childNodes.length !== 1 || paragraph.classList.contains('noteFocus')
    const sample = needsClone ? (paragraph.cloneNode(true) as Element) : paragraph
    if (needsClone) {
      sample.classList.remove('noteFocus')
      if (!sample.getAttribute('class')) sample.removeAttribute('class')
      sample.normalize()
    }
    if (first && sample.isEqualNode(first)) {
      first.remove()
      while (paragraph.nextSibling) paragraph.nextSibling.remove()
      root.append(nextTpl.content)
      if (plain) syncPlainBlock(root, plain)
      return
    }
  }
  // Only update text when both Markdown renders are literal paragraphs.
  // The annotation pass still checks every quote against the new text.
  if (!forceRepair && paragraph?.tagName === 'P' && html.length >= longRun && oldHtml.length >= longRun) {
    const literal = /^<p>([^<&]*)<\/p>\n$/
    const m = literal.exec(html)
    if (m && literal.test(oldHtml) && patchRun(paragraph, m[1])) {
      if (plain) syncPlainBlock(root, plain)
      return
    }
  }
  // The table owns its horizontal viewport. Reading and editing use
  // different markup for the same block, even on a double click.
  const left = paragraph && tableScroll.get(paragraph)
  if (!updateMedia(root, html)) root.innerHTML = html
  if (left && root.firstElementChild?.classList.contains('wide')) {
    tableScroll.set(root.firstElementChild, left)
    root.firstElementChild.scrollLeft = left
  }
  if (html.length >= longRun) layoutText(root)
  if (plain) syncPlainBlock(root, plain)
}

function blockInnerHtml(b: Block) {
  let body = b.html
  if (b.plain) {
    body = body.replace(/^<p(?=[ >])/, '<p data-run="0"')
    if (b.plain === 'live') {
      body = body.replace(
        /<div class="mdLine([^"]*)" data-blank="(\d+)"><\/div>$/,
        (_, cls, at) => '<div class="mdLine' + cls + '" data-blank="' + at + '">' + stop(Number(at)) + '</div>',
      )
    }
  }
  return body
}

function renderGroupHtml(blocks: Block[], first: number) {
  let out = ''
  for (let i = 0; i < blocks.length; i++) {
    const b = blocks[i]
    out +=
      '<section class="paperBlock" data-block="' +
      (first + i) +
      '" data-from="' +
      b.from +
      '"><div class="rendered">' +
      blockInnerHtml(b) +
      '</div></section>'
  }
  return out
}

function isStaticGroup(blocks: Block[]) {
  return blocks.every((b) => !b.hasDiagram && !/class="photo|<img\b/.test(b.html))
}

function createSectionElement(b: Block, index: number) {
  const sec = document.createElement('section')
  sec.className = 'paperBlock'
  sec.dataset.block = String(index)
  sec.dataset.from = String(b.from)
  const rendered = document.createElement('div')
  rendered.className = 'rendered'
  rendered.innerHTML = blockInnerHtml(b)
  if (b.html.length >= longRun) layoutText(rendered)
  sec.append(rendered)
  return sec
}

type Repair = { index: number; generation: number }
const groupSize = 16

const activeGroups = new WeakMap<HTMLElement, HTMLElement[]>()
export function markActiveGroup(paper: HTMLElement | null, node: Node | null) {
  if (!paper) return
  const prev = activeGroups.get(paper) ?? []
  const el = node instanceof Element ? node : node?.parentElement
  const group = el?.closest<HTMLElement>(':scope > .paperGroup') ??
    (el?.closest('.paperGroup')?.parentElement === paper ? el.closest<HTMLElement>('.paperGroup') : null)
  const next: HTMLElement[] = []
  if (group && group.parentElement === paper) {
    if (group.previousElementSibling instanceof HTMLElement) next.push(group.previousElementSibling)
    next.push(group)
    if (group.nextElementSibling instanceof HTMLElement) next.push(group.nextElementSibling)
  }
  if (prev.length === next.length && prev.every((g, i) => g === next[i])) return
  for (const g of prev) if (!next.includes(g)) g.removeAttribute('data-active-group')
  for (const g of next) g.setAttribute('data-active-group', '')
  activeGroups.set(paper, next)
}

// Persistent per-document measured height cache (survives read <-> live switches and small edits).
const docSizeCache = new Map<string, Map<string, number[]>>()
const maxSizeCacheDocs = 10
function getDocSizeMap(docId: string) {
  let cache = docSizeCache.get(docId)
  if (cache) {
    docSizeCache.delete(docId)
    docSizeCache.set(docId, cache)
    return cache
  }
  cache = new Map<string, number[]>()
  if (docSizeCache.size >= maxSizeCacheDocs) docSizeCache.delete(docSizeCache.keys().next().value!)
  docSizeCache.set(docId, cache)
  return cache
}

function measureInBackground(
  root: HTMLElement,
  docId: string,
  style: string,
  isLive: boolean,
) {
  const scroller = root.parentElement!
  const cache = docId ? getDocSizeMap(docId) : new Map<string, number[]>()
  root.dataset.measured = ''
  root.dataset.progressive = ''
  let frame = 0,
    timer = 0,
    last = -1
  let heights: number[] = []
  let index = 0
  let groups: HTMLElement[] = []
  const positions = new WeakMap<Element, number>()
  const sizes = new WeakMap<Element, number>()

  const getGroups = () => Array.from(root.querySelectorAll<HTMLElement>(':scope > .paperGroup[data-static]'))

  // ResizeObserver also sees groups brought into view by native scrolling
  // and scrollIntoView. Preserve the line at the viewport midpoint even
  // when a preceding group expands from an estimated to a measured size.
  const measured = new ResizeObserver((entries) => {
    if (document.body.classList.contains('draggingLayout')) return
    const middle = scroller.getBoundingClientRect().top + scroller.clientHeight / 2
    let delta = 0
    for (const entry of entries) {
      const { width, height } = entry.contentRect
      if (!height || Math.abs(width - last) > 0.02) continue
      const prior = sizes.get(entry.target)
      sizes.set(entry.target, height)
      const pos = positions.get(entry.target)
      if (pos !== undefined) {
        heights[pos] = height
        const el = entry.target as HTMLElement
        el.style.containIntrinsicBlockSize = height + 'px'
        el.setAttribute('data-sized', '')
      }
      if (prior === undefined || prior === height) continue
      if (entry.target.getBoundingClientRect().bottom - (height - prior) - delta <= middle)
        delta += height - prior
    }
    // Shrinking the final groups can clamp scrollTop before delivery.
    // Subtracting the same height again would hide a jump to the last match.
    if (delta && !isLive && (delta > 0 || scroller.scrollTop + scroller.clientHeight < scroller.scrollHeight - 1))
      scroller.scrollTop += delta
  })

  const cancel = () => {
    cancelAnimationFrame(frame)
    clearTimeout(timer)
  }

  const run = () => {
    if (!root.isConnected) return
    const deadline = performance.now() + 4
    while (index < groups.length && heights[index]) {
      const g = groups[index]
      if (!g.hasAttribute('data-sized')) {
        g.style.containIntrinsicBlockSize = heights[index] + 'px'
        g.setAttribute('data-sized', '')
      }
      index++
    }
    if (index >= groups.length) return
    const pending: HTMLElement[] = []
    const begin = index
    while (index < groups.length && pending.length < 6 && performance.now() < deadline) {
      const g = groups[index++]
      if (heights[index - 1]) continue
      g.style.contentVisibility = 'visible'
      pending.push(g)
    }
    if (pending.length) {
      const actual = pending.map((group) => group.getBoundingClientRect().height)
      for (let j = 0; j < pending.length; j++) {
        const group = pending[j]
        const h = actual[j]
        if (h > 0) {
          const pos = positions.get(group)
          if (pos !== undefined) heights[pos] = h
          group.style.containIntrinsicBlockSize = h + 'px'
          group.setAttribute('data-sized', '')
        }
        group.style.contentVisibility = ''
      }
    } else if (begin < groups.length) {
      // Always advance at least one group even if deadline already elapsed.
      const group = groups[index++]
      group.style.contentVisibility = 'visible'
      const h = group.getBoundingClientRect().height
      if (h > 0) {
        const pos = positions.get(group)
        if (pos !== undefined) heights[pos] = h
        group.style.containIntrinsicBlockSize = h + 'px'
        group.setAttribute('data-sized', '')
      }
      group.style.contentVisibility = ''
    }
    if (index < groups.length) {
      frame = requestAnimationFrame(() => {
        timer = window.setTimeout(run, 0)
      })
    }
  }

  const pause = () => {
    cancel()
    if (index < groups.length) timer = window.setTimeout(run, 240)
  }

  const start = (width: number) => {
    if (Math.abs(width - last) < 0.02) return
    last = width
    cancel()
    groups = getGroups()
    if (!groups.length || !width) return
    const mode = isLive ? 'live' : 'read'
    const key = [style, mode, devicePixelRatio, Math.round(width * 10)].join('/')
    let cached = cache.get(key)
    if (!cached) {
      cached = []
      const otherKey = [style, isLive ? 'read' : 'live', devicePixelRatio, Math.round(width * 10)].join('/')
      const other = cache.get(otherKey)
      if (other && other.length === groups.length) {
        for (let i = 0; i < groups.length; i++) {
          if (other[i] > 0 && groups[i].hasAttribute('data-plain')) cached[i] = other[i]
        }
      }
    }
    heights = cached
    cache.delete(key)
    cache.set(key, heights)
    if (cache.size > 4) cache.delete(cache.keys().next().value!)
    for (let i = 0; i < groups.length; i++) {
      const group = groups[i]
      positions.set(group, i)
      if (heights[i] > 0) {
        group.style.containIntrinsicBlockSize = heights[i] + 'px'
        group.setAttribute('data-sized', '')
      } else {
        group.style.containIntrinsicBlockSize = ''
        group.removeAttribute('data-sized')
      }
      measured.observe(group)
    }
    index = 0
    pause()
  }

  let pendingResize = false
  let latestWidth = 0
  const first = root.querySelector<HTMLElement>(':scope > .paperGroup[data-static]')
  if (first) start(first.getBoundingClientRect().width)
  const observer = new ResizeObserver(([entry]) => {
    if (document.body.classList.contains('draggingLayout')) {
      latestWidth = entry.contentRect.width
      pendingResize = true
      cancel()
      return
    }
    start(entry.contentRect.width)
  })
  observer.observe(root)
  const onResizeEnd = () => {
    if (!pendingResize || latestWidth <= 0) return
    pendingResize = false
    start(latestWidth)
  }
  const groupObserver = new MutationObserver(() => {
    if (!root.isConnected || last <= 0) return
    const nextGroups = getGroups()
    if (nextGroups.length !== groups.length) {
      groups = nextGroups
      heights.length = 0
      for (let i = 0; i < groups.length; i++) {
        positions.set(groups[i], i)
        measured.observe(groups[i])
      }
      index = 0
      pause()
    } else {
      for (let i = 0; i < nextGroups.length; i++) {
        if (nextGroups[i] !== groups[i]) {
          positions.set(nextGroups[i], i)
          measured.observe(nextGroups[i])
        }
      }
      groups = nextGroups
    }
  })
  groupObserver.observe(root, { childList: true })
  const events = new AbortController()
  const opts = { capture: true, passive: true, signal: events.signal }
  window.addEventListener('wheel', pause, opts)
  window.addEventListener('keydown', pause, opts)
  window.addEventListener('beforeinput', pause, opts)
  window.addEventListener('pointerdown', pause, opts)
  window.addEventListener('junmd:layout-resize-end', onResizeEnd, { signal: events.signal })
  return () => {
    cancel()
    observer.disconnect()
    groupObserver.disconnect()
    measured.disconnect()
    events.abort()
  }
}

const mediumSizeCache = new WeakMap<Block[], Map<string, { heights: number[]; counts: number[] }>>()

export function usePaperLayout(
  paper: React.RefObject<HTMLDivElement | null>,
  count: number,
  { size, line, width, theme }: Prefs,
  docId: string,
  enabled: boolean,
  isLive: boolean,
  blocks?: Block[],
) {
  const lastTo = blocks?.at(-1)?.to ?? 0
  const large = enabled && count >= 240
  const modeRef = useRef({ docId: '', enabled: false, large: false, progressive: false })
  if (
    modeRef.current.docId !== docId ||
    modeRef.current.enabled !== enabled ||
    (!modeRef.current.large && large)
  ) {
    modeRef.current = {
      docId,
      enabled,
      large,
      progressive: large && (count >= 1200 || lastTo >= 45000),
    }
  } else if (!large && modeRef.current.large) {
    modeRef.current.large = false
    modeRef.current.progressive = false
  }
  const progressive = large && modeRef.current.progressive
  const blocksDep = progressive ? null : blocks
  const lastDocRef = useRef(docId)
  lastDocRef.current = docId
  useLayoutEffect(() => {
    const root = paper.current
    if (!large || !root) {
      if (root && !large) {
        delete root.dataset.progressive
        delete root.dataset.measured
        for (const group of root.querySelectorAll<HTMLElement>(':scope > .paperGroup[data-sized]')) {
          group.style.containIntrinsicBlockSize = ''
          group.removeAttribute('data-sized')
        }
      }
      return
    }
    const style = [size, line, width, theme].join('/')
    if (progressive) {
      const dispose = measureInBackground(root, docId, style, isLive)
      return () => {
        dispose()
        if (!root.isConnected || lastDocRef.current !== docId) {
          delete root.dataset.progressive
          delete root.dataset.measured
          for (const group of root.querySelectorAll<HTMLElement>(':scope > .paperGroup[data-sized]')) {
            group.style.containIntrinsicBlockSize = ''
            group.removeAttribute('data-sized')
          }
        }
      }
    }
    // Medium documents (240..1199 blocks): key exact measured heights by Block[]
    // identity so any edit invalidates stale sizes while read <-> live with the
    // same blocks reuses them immediately.
    delete root.dataset.progressive
    const cache =
      blocksDep
        ? (mediumSizeCache.get(blocksDep) ?? new Map<string, { heights: number[]; counts: number[] }>())
        : new Map<string, { heights: number[]; counts: number[] }>()
    if (blocksDep) mediumSizeCache.set(blocksDep, cache)
    let frame = 0,
      last = -1
    const getGroups = () => Array.from(root.querySelectorAll<HTMLElement>(':scope > .paperGroup[data-static]'))
    const apply = (groups: HTMLElement[], heights: number[]) => {
      for (let i = 0; i < groups.length; i++) {
        if (heights[i] > 0) {
          groups[i].style.containIntrinsicBlockSize = heights[i] + 'px'
          groups[i].setAttribute('data-sized', '')
        }
      }
    }
    const groups = getGroups()
    const keyFor = (w: number) => [style, isLive ? 'live' : 'read', devicePixelRatio, Math.round(w * 10)].join('/')
    delete root.dataset.measured
    for (const g of groups) {
      g.style.containIntrinsicBlockSize = ''
      g.removeAttribute('data-sized')
    }
    const firstWidth = groups[0]?.getBoundingClientRect().width ?? 0
    if (firstWidth > 0 && groups.length) {
      const cached = cache.get(keyFor(firstWidth))
      if (
        cached &&
        cached.heights.length === groups.length &&
        cached.counts.every((c, i) => c === groups[i].childElementCount) &&
        cached.heights.every((h) => h > 0)
      ) {
        apply(groups, cached.heights)
        root.dataset.measured = ''
        last = firstWidth
      }
    }
    const observer = new ResizeObserver(() => {
      const currentGroups = getGroups()
      const w = currentGroups[0]?.getBoundingClientRect().width ?? 0
      if (Math.abs(w - last) < 0.02) return
      last = w
      delete root.dataset.measured
      cancelAnimationFrame(frame)
      if (w > 0 && currentGroups.length) {
        frame = requestAnimationFrame(() => {
          if (!root.isConnected) return
          const g = getGroups()
          const widthNow = g[0]?.getBoundingClientRect().width ?? 0
          if (widthNow > 0 && g.length) {
            const heights = g.map((item) => item.getBoundingClientRect().height)
            if (heights.every((h) => h > 0)) {
              const key = keyFor(widthNow)
              cache.delete(key)
              cache.set(key, { heights, counts: g.map((item) => item.childElementCount) })
              if (cache.size > 6) cache.delete(cache.keys().next().value!)
              apply(g, heights)
            }
          }
          frame = requestAnimationFrame(() => {
            if (root.isConnected) root.dataset.measured = ''
          })
        })
      }
    })
    observer.observe(root)
    return () => {
      cancelAnimationFrame(frame)
      observer.disconnect()
      if (!root.isConnected || lastDocRef.current !== docId) {
        delete root.dataset.measured
        for (const group of root.querySelectorAll<HTMLElement>(':scope > .paperGroup[data-sized]')) {
          group.style.containIntrinsicBlockSize = ''
          group.removeAttribute('data-sized')
        }
      }
    }
  }, [paper, large, progressive, size, line, width, theme, docId, isLive, blocksDep])
}

// Each BlockGroup owns a single DOM container for a chunk of blocks, avoiding
// thousands of individual React Fiber nodes while preserving incremental DOM
// reuse, table scroll positions, decoded images, diagrams, and live typing nodes.
const BlockGroup = memo(
  function BlockGroup({
    blocks,
    first,
    repair,
  }: {
    blocks: Block[]
    first: number
    repair?: Repair
    theme: string
  }) {
    const groupRef = useRef<HTMLDivElement>(null)
    const prevBlocks = useRef<Block[]>([])
    const prevRepair = useRef<Repair | undefined>(undefined)
    const plain = blocks.every((b) => b.plain)
    const stable = isStaticGroup(blocks)

    useLayoutEffect(() => {
      const el = groupRef.current
      if (!el) return
      const old = prevBlocks.current
      const oldRep = prevRepair.current
      prevBlocks.current = blocks
      prevRepair.current = repair
      const repIndex = repair && repair !== oldRep ? repair.index - first : -1

      // Initial mount: parse the entire group in a single HTML assignment.
      if (!old.length || el.childElementCount !== old.length) {
        el.innerHTML = renderGroupHtml(blocks, first)
        for (let i = 0; i < blocks.length; i++) {
          if (blocks[i].html.length >= longRun) {
            const rendered = el.children[i]?.firstElementChild
            if (rendered) layoutText(rendered)
          }
        }
        return
      }

      // Same block count fast paths.
      if (old.length === blocks.length) {
        // Pure plain read <-> live toggle: preserve every <p> node in place!
        if (
          repIndex < 0 &&
          blocks.every((b, i) => b.plain && old[i].plain && b.html === old[i].html)
        ) {
          for (let i = 0; i < blocks.length; i++) {
            if (blocks[i].plain !== old[i].plain) {
              const rendered = el.children[i].firstElementChild as HTMLElement
              syncPlainBlock(rendered, blocks[i].plain!)
            }
          }
          return
        }

        // Count how many blocks actually changed.
        let changedCount = 0
        let canBulkReplace = repIndex < 0 && stable
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i]
          const prev = old[i]
          if (!sameBlockVisual(b, prev) || i === repIndex) {
            changedCount++
            if (
              b.html.length >= longRun ||
              prev.html.length >= longRun ||
              prev.hasDiagram ||
              /class="(?:photo|formula|inlineFormula)|<img\b|<table\b/.test(prev.html) ||
              /class="(?:photo|formula|inlineFormula)|<img\b|<table\b/.test(b.html)
            )
              canBulkReplace = false
          }
        }
        if (changedCount === 0) return

        // Mode switch on a static non-plain group: one atomic innerHTML swap.
        if (canBulkReplace && changedCount >= Math.max(4, blocks.length >>> 1)) {
          let hasProjected = false
          for (let i = 0; i < el.children.length; i++) {
            const p = el.children[i].firstElementChild?.firstElementChild
            if (p && projectedParagraphs.has(p)) {
              hasProjected = true
              break
            }
          }
          if (!hasProjected) {
            el.innerHTML = renderGroupHtml(blocks, first)
            return
          }
        }

        // Targeted single/few-block updates.
        for (let i = 0; i < blocks.length; i++) {
          const b = blocks[i]
          const prev = old[i]
          const force = i === repIndex
          if (force || !sameBlockVisual(b, prev)) {
            const sec = el.children[i] as HTMLElement
            paintBlock(sec.firstElementChild as HTMLDivElement, prev, b, force)
            const fromStr = String(b.from)
            if (sec.dataset.from !== fromStr) sec.dataset.from = fromStr
          }
        }
        return
      }

      // Block count changed (e.g. Enter split / Backspace merge inside this group).
      let prefix = 0
      const minLen = Math.min(old.length, blocks.length)
      while (
        prefix < minLen &&
        old[prefix].html === blocks[prefix].html &&
        old[prefix].plain === blocks[prefix].plain &&
        prefix !== repIndex
      )
        prefix++
      let suffix = 0
      while (
        suffix < minLen - prefix &&
        old[old.length - 1 - suffix].html === blocks[blocks.length - 1 - suffix].html &&
        old[old.length - 1 - suffix].plain === blocks[blocks.length - 1 - suffix].plain &&
        blocks.length - 1 - suffix !== repIndex
      )
        suffix++

      const removeEnd = old.length - suffix
      const insertEnd = blocks.length - suffix
      const anchor = el.children[removeEnd] ?? null
      for (let i = removeEnd - 1; i >= prefix; i--) el.children[i].remove()
      const frag = document.createDocumentFragment()
      for (let i = prefix; i < insertEnd; i++) frag.append(createSectionElement(blocks[i], first + i))
      el.insertBefore(frag, anchor)
      // Update data-block and data-from on the shifted suffix.
      for (let i = insertEnd; i < blocks.length; i++) {
        const sec = el.children[i] as HTMLElement
        const idx = String(first + i)
        if (sec.dataset.block !== idx) sec.dataset.block = idx
        const from = String(blocks[i].from)
        if (sec.dataset.from !== from) sec.dataset.from = from
      }
    }, [blocks, first, repair])

    return (
      <div
        ref={groupRef}
        className="paperGroup"
        data-plain={plain || undefined}
        data-static={stable || undefined}
      />
    )
  },
  (a, b) =>
    a.theme === b.theme &&
    a.repair === b.repair &&
    a.blocks.length === b.blocks.length &&
    a.blocks.every((item, i) => sameBlockVisual(item, b.blocks[i])),
)

type Chunk = { id: number; blocks: Block[]; first: number }

export const RenderedBlocks = memo(function RenderedBlocks({
  blocks,
  theme,
  revision,
  paper,
}: {
  blocks: Block[]
  theme: string
  batch?: boolean
  revision: Repair
  paper: React.RefObject<HTMLDivElement | null>
}) {
  const lastBlocks = useRef<Block[]>([])
  const chunksRef = useRef<Chunk[]>([])
  const nextChunkId = useRef(0)
  const lastTheme = useRef(theme)
  const measuring = useRef(new Set<HTMLElement>())

  // Build or incrementally splice variable-length stable chunks so a local
  // split/merge never shifts or recreates all subsequent BlockGroups.
  const prev = lastBlocks.current
  let chunks = chunksRef.current
  if (!chunks.length || !prev.length || theme !== lastTheme.current) {
    chunks = []
    for (let i = 0; i < blocks.length; i += groupSize) {
      chunks.push({ id: nextChunkId.current++, blocks: blocks.slice(i, i + groupSize), first: i })
    }
    lastTheme.current = theme
  } else if (prev !== blocks) {
    // Check if lengths match and every block html/plain is identical (offset-only shift).
    let sameContent = prev.length === blocks.length
    let p = 0
    const minLen = Math.min(prev.length, blocks.length)
    while (p < minLen && sameBlockVisual(prev[p], blocks[p])) p++
    if (sameContent && p === blocks.length) {
      // Nothing changed visually; only offsets may have shifted. Keep every chunk reference intact.
    } else {
      let s = 0
      while (s < minLen - p && sameBlockVisual(prev[prev.length - 1 - s], blocks[blocks.length - 1 - s])) s++
      const oldEnd = prev.length - s
      const newEnd = blocks.length - s
      const changedOld = oldEnd - p
      const changedNew = newEnd - p
      if (changedOld <= 64 && changedNew <= 64) {
        // Locate chunks overlapping [p, oldEnd].
        let cStart = 0
        while (cStart < chunks.length && chunks[cStart].first + chunks[cStart].blocks.length <= p) cStart++
        if (cStart === chunks.length) cStart = Math.max(0, chunks.length - 1)
        let cEnd = cStart
        while (cEnd < chunks.length && chunks[cEnd].first < oldEnd) cEnd++
        if (cEnd === cStart && cEnd < chunks.length) cEnd++

        const winFirst = chunks[cStart].first
        const winOldEnd = chunks[cEnd - 1].first + chunks[cEnd - 1].blocks.length
        const delta = blocks.length - prev.length
        const winNewEnd = winOldEnd + delta
        const replacement: Chunk[] = []
        if (winNewEnd > winFirst) {
          const sliceLen = winNewEnd - winFirst
          if (sliceLen > groupSize * 2) {
            for (let off = winFirst; off < winNewEnd; off += groupSize) {
              replacement.push({
                id: nextChunkId.current++,
                blocks: blocks.slice(off, Math.min(off + groupSize, winNewEnd)),
                first: off,
              })
            }
          } else {
            replacement.push({
              id: chunks[cStart].id,
              blocks: blocks.slice(winFirst, winNewEnd),
              first: winFirst,
            })
          }
        }
        const nextChunks = chunks.slice(0, cStart)
        nextChunks.push(...replacement)
        for (let i = cEnd; i < chunks.length; i++) {
          const c = chunks[i]
          nextChunks.push(delta ? { id: c.id, blocks: c.blocks, first: c.first + delta } : c)
        }
        chunks = nextChunks
      } else {
        const nextChunks: Chunk[] = []
        for (let i = 0, g = 0; i < blocks.length; i += groupSize, g++) {
          const id = chunks[g]?.id ?? nextChunkId.current++
          nextChunks.push({ id, blocks: blocks.slice(i, i + groupSize), first: i })
        }
        chunks = nextChunks
      }
    }
  }
  chunksRef.current = chunks

  useLayoutEffect(() => {
    const old = lastBlocks.current
    lastBlocks.current = blocks
    const root = paper.current
    if (!root) return
    const measured = root.hasAttribute('data-measured')
    const pending = measuring.current
    if (old.length) {
      const sameLen = old.length === blocks.length
      const minLen = Math.min(old.length, blocks.length)
      let firstDiff = 0
      while (
        firstDiff < minLen &&
        old[firstDiff].from === blocks[firstDiff].from &&
        old[firstDiff].html === blocks[firstDiff].html &&
        old[firstDiff].plain === blocks[firstDiff].plain
      )
        firstDiff++
      const sameOffsets =
        sameLen &&
        (firstDiff === blocks.length || old.every((b, i) => i < firstDiff || b.from === blocks[i].from))
      if (sameOffsets && !measured) {
        // Zero DOM attribute writes on pure mode switches or identical offsets.
      } else {
        let changed: Set<HTMLElement> | null = measured ? new Set<HTMLElement>() : null
        const groupEls = root.children
        let idx = 0
        for (let g = 0; g < groupEls.length && idx < blocks.length; g++) {
          const groupEl = groupEls[g] as HTMLElement
          const secs = groupEl.children
          const groupEnd = idx + secs.length
          if (groupEnd <= firstDiff) {
            idx = groupEnd
            continue
          }
          if (sameOffsets && !changed) break
          for (let j = 0; j < secs.length && idx < blocks.length; j++, idx++) {
            const b = blocks[idx]
            const sec = secs[j] as HTMLElement
            if (!sameOffsets) {
              const fromStr = String(b.from)
              if (sec.dataset.from !== fromStr) {
                // BlockGroup already updated data-from for repainted blocks, so
                // any remaining mismatch means this section's DOM kept its prior
                // absolute offsets and only needs an in-place shift.
                const oldDomFrom = Number(sec.dataset.from)
                const shift = b.hasOffsets && Number.isFinite(oldDomFrom) ? b.from - oldDomFrom : 0
                if (shift) {
                  const rendered = sec.firstElementChild
                  if (rendered)
                    for (const el of rendered.querySelectorAll<HTMLElement>('[data-start]')) {
                      if (el.dataset.start !== undefined)
                        el.dataset.start = String(Number(el.dataset.start) + shift)
                      if (el.dataset.end !== undefined)
                        el.dataset.end = String(Number(el.dataset.end) + shift)
                      if (el.dataset.limit !== undefined)
                        el.dataset.limit = String(Number(el.dataset.limit) + shift)
                    }
                }
                sec.dataset.from = fromStr
              }
              if (!sameLen) {
                const idxStr = String(idx)
                if (sec.dataset.block !== idxStr) sec.dataset.block = idxStr
              }
            }
            if (changed) {
              const before = old[idx]
              if ((before && !sameBlockVisual(before, b)) || (b.plain && !before?.plain)) {
                changed.add(groupEl)
                if (changed.size > 16) {
                  changed = null
                  if (sameOffsets) break
                }
              }
            }
          }
          if (sameOffsets && !changed) break
        }
        if (changed && changed.size > 0 && changed.size <= 16) {
          for (const groupEl of changed) pending.add(groupEl)
        }
      }
    }
    if (!pending.size) return
    for (const group of pending) group.style.contentVisibility = 'visible'
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        for (const group of pending) group.style.contentVisibility = ''
        pending.clear()
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [blocks, paper])

  return chunks.map((chunk) => (
    <BlockGroup
      key={chunk.id + '-' + theme}
      theme={theme}
      repair={
        revision.index >= chunk.first && revision.index < chunk.first + chunk.blocks.length
          ? revision
          : undefined
      }
      first={chunk.first}
      blocks={chunk.blocks}
    />
  ))
})

const MirrorGroup = memo(
  function MirrorGroup({
    baseOffset,
    items,
  }: {
    baseOffset: number
    items: { index: number; rel: number; value: string }[]
  }) {
    const spansRef = useRef<(HTMLSpanElement | null)[]>([])
    const lastBase = useRef(baseOffset)
    useLayoutEffect(() => {
      if (lastBase.current === baseOffset) return
      lastBase.current = baseOffset
      const spans = spansRef.current
      for (let i = 0; i < items.length; i++) {
        const el = spans[i]
        if (!el) continue
        const next = String(baseOffset + items[i].rel)
        if (el.dataset.from !== next) el.dataset.from = next
      }
    }, [baseOffset, items])
    let prepared = false
    function prepare(el: Element) {
      if (prepared) return
      void getComputedStyle(el).display
      prepared = true
    }
    function render(el: HTMLSpanElement | null, value: string, pos: number) {
      spansRef.current[pos] = el
      if (!el || patchRun(el, value, prepare)) return
      const parts = layoutParts(value)
      if (typeof parts === 'string') el.textContent = parts
      else el.replaceChildren(...parts)
    }
    return (
      <>
        {items.map(({ index, rel, value }, pos) =>
          value.length >= longRun ? (
            <span
              key={'long' + index}
              data-from={baseOffset + rel}
              ref={(el) => render(el, value, pos)}
            />
          ) : (
            <span
              key={index}
              data-from={baseOffset + rel}
              ref={(el) => {
                spansRef.current[pos] = el
              }}
            >
              {value}
            </span>
          ),
        )}
      </>
    )
  },
  (a, b) =>
    a.baseOffset === b.baseOffset &&
    a.items.length === b.items.length &&
    a.items.every((x, i) => x.index === b.items[i].index && x.rel === b.items[i].rel && x.value === b.items[i].value),
)

export const SourceMirror = memo(function SourceMirror({
  blocks,
  text,
  preedit,
}: {
  blocks: Block[]
  text: string
  preedit: string | null
}) {
  // Composition changes only the textarea. Shift its following line starts
  // so each keystroke leaves the other blocks' text intact. A selection
  // spanning lines may still require one continuous wrapping context.
  const shown = preedit ?? text
  const delta = shown.length - text.length
  const [from, to] = delta ? changedRange(text, shown) : [text.length, text.length]
  function start(i: number) {
    if (i === blocks.length) return shown.length
    const at = blocks[i].from
    return at <= from ? at : Math.max(at, to) + delta
  }
  const separate = blocks.every((_, i) => !start(i) || shown[start(i) - 1] === '\n')
  const groups: { baseOffset: number; items: { index: number; rel: number; value: string }[] }[] = []
  for (let i = 0; i < blocks.length; i += groupSize) {
    const baseOffset = start(i)
    const items: { index: number; rel: number; value: string }[] = []
    const end = Math.min(i + groupSize, blocks.length)
    for (let j = i; j < end; j++) {
      const at = start(j)
      const value = shown.slice(at, start(j + 1)) + (j === blocks.length - 1 ? '\u200b' : '')
      items.push({ index: j, rel: at - baseOffset, value })
    }
    groups.push({ baseOffset, items })
  }
  return (
    <div className="mirror" data-lines={separate || undefined} aria-hidden="true">
      {groups.map((g, gi) => (
        <MirrorGroup key={gi} baseOffset={g.baseOffset} items={g.items} />
      ))}
    </div>
  )
})
