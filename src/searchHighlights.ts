import { paperBlocks } from './cursor'
import { readingText } from './landing'
import type { Block } from './markdown'

type Fragment = { node: Text; offset: number; start: number; end: number }

function fragmentRange({ node, offset, start, end }: Fragment, from: number, to: number) {
  return new StaticRange({
    startContainer: node,
    startOffset: offset + Math.max(0, from - start),
    endContainer: node,
    endOffset: offset + Math.min(end, to) - start,
  })
}

// A source run can cross syntax colours and note boundaries. Conversely,
// a single text node may span more than one source run after entity decoding.
export function fragments(block: Block, section: Element, source: string, live: boolean) {
  const parts: Fragment[] = []
  function add(owner: Element, runs: number[]) {
    const single = owner.firstChild
    if (single instanceof Text && single.length === runs[1] && runs.length === 2) {
      const start = block.from + runs[0]
      parts.push({ node: single, offset: 0, start, end: start + single.length })
      return
    }
    const walker = readingText(owner)
    let i = 0,
      used = 0
    while (i < runs.length && walker.nextNode()) {
      const node = walker.currentNode as Text
      let offset = 0
      while (i < runs.length && offset < node.length) {
        const length = Math.min(runs[i + 1] - used, node.length - offset)
        const start = block.from + runs[i] + used
        if (length) parts.push({ node, offset, start, end: start + length })
        offset += length
        used += length
        if (used === runs[i + 1]) {
          used = 0
          i += 2
        }
      }
    }
  }
  if (live) {
    for (const owner of section.querySelectorAll<HTMLElement>('[data-run]:not([data-ui])')) {
      add(owner, [Number(owner.dataset.run), Number(owner.dataset.codeLength ?? owner.textContent!.length)])
    }
  } else if (block.origin) {
    const owner = section.querySelector('p,h1,h2,h3,h4,h5,h6')
    if (owner) add(owner, block.origin)
  } else {
    for (const owner of section.querySelectorAll<HTMLElement>(
      '[data-origin],td[data-end],th[data-end],.codebox pre',
    )) {
      if (owner.dataset.origin) add(owner, owner.dataset.origin.split(',').map(Number))
      else if (owner.dataset.end) {
        const start = Number(owner.dataset.start)
        add(owner, [start - block.from, Number(owner.dataset.end) - start])
      } else {
        // Skip the language line and any quote/list prefixes on each row.
        const at = Number(owner.closest<HTMLElement>('.codebox')!.dataset.codeAt)
        const code = block.code?.[at]
        if (!code) continue
        let row = block.from + at
        if (owner.hasAttribute('data-fence')) row = source.indexOf('\n', row) + 1
        const runs: number[] = []
        for (const line of code.split('\n')) {
          const lf = source.indexOf('\n', row)
          const end = lf < 0 ? source.length : lf
          if (!source.slice(row, end).endsWith(line)) break
          runs.push(end - line.length - block.from, line.length + Number(lf >= 0))
          row = end + 1
        }
        add(owner, runs)
      }
    }
  }
  return parts
}

function lowerBound(count: number, before: (index: number) => boolean) {
  let lo = 0,
    hi = count
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (before(mid)) lo = mid + 1
    else hi = mid
  }
  return lo
}

// First fragment intersecting or following a source offset. A link
// destination may have no visible characters at all.
export function firstFragment(parts: Fragment[], at: number) {
  return lowerBound(parts.length, (i) => parts[i].end <= at)
}

// Cache only visited sections, and only for the current rendered document.
export function projectMatches(paper: HTMLElement, blocks: Block[], source: string, live: boolean) {
  const cache = new Map<number, Fragment[]>()
  const sections = paperBlocks(paper)
  function section(i: number) {
    let parts = cache.get(i)
    if (!parts) {
      parts = fragments(blocks[i], sections[i], source, live)
      cache.set(i, parts)
    }
    return parts
  }
  return (hits: number[], size: number, lengths?: number[]) => {
    const end = (i: number) => hits[i] + (lengths?.[i] ?? size)
    const blockAt = (at: number) => lowerBound(blocks.length, (i) => blocks[i].to <= at)
    // A jump can go anywhere, including a result outside the painted area.
    function current(hit: number) {
      const ranges: StaticRange[] = []
      const start = hits[hit],
        stop = end(hit)
      for (let b = blockAt(start); b < blocks.length && blocks[b].from < stop; b++) {
        const parts = section(b)
        for (let j = firstFragment(parts, start); j < parts.length && parts[j].start < stop; j++)
          ranges.push(fragmentRange(parts[j], start, stop))
      }
      return ranges
    }
    function paint(begin = 0, limit = hits.length) {
      const all = new Highlight()
      if (begin >= limit) return all
      let previous: StaticRange | undefined,
        painted = -1
      let i = begin
      const stop = end(limit - 1)
      for (let b = blockAt(hits[begin]); b < blocks.length && blocks[b].from < stop; b++) {
        const block = blocks[b]
        while (i < limit && end(i) <= block.from) i++
        if (i === limit) break
        if (hits[i] >= block.to) continue
        for (const part of section(b)) {
          while (i < limit && end(i) <= part.start) i++
          if (i === limit) break
          if (hits[i] >= part.end) continue
          // Adjacent hits need one painted background. Keep the logical
          // boundaries in the original result list for navigation and edits.
          for (let j = i; j < limit && hits[j] < part.end; j++) {
            const first = hits[j]
            while (j + 1 < limit && end(j) < part.end && hits[j + 1] === end(j)) j++
            let range = fragmentRange(part, first, end(j))
            if (
              previous &&
              painted === Math.max(first, part.start) &&
              range.startOffset === 0 &&
              previous.endContainer === part.node.previousSibling &&
              previous.endOffset === (previous.endContainer as Text).length
            ) {
              all.delete(previous)
              range = new StaticRange({
                startContainer: previous.startContainer,
                startOffset: previous.startOffset,
                endContainer: part.node,
                endOffset: range.endOffset,
              })
            }
            all.add(range)
            previous = range
            painted = Math.min(end(j), part.end)
          }
        }
      }
      return all
    }

    function edge(y: number, bottom: boolean, height: number) {
      const glyph = new Range()
      return lowerBound(hits.length, (i) => {
        // Keep a match crossing the cutoff, even across multiple paragraphs.
        const at = bottom ? hits[i] : end(i) - 1
        const b = blockAt(at)
        if (b >= blocks.length) return false
        const box = sections[b].getBoundingClientRect()
        if (box.bottom < y) return true
        if (box.top > y) return false
        // Bound a single long paragraph too. Tables and positioned content
        // can flow out of source order, so include their entire block.
        if (box.height <= height || !['paragraph_open', 'heading_open', 'fence'].includes(blocks[b].type))
          return bottom
        const parts = section(b)
        const part = parts[firstFragment(parts, at)]
        if (!part) return bottom
        const index = part.offset + Math.max(0, at - part.start)
        glyph.setStart(part.node, index)
        glyph.setEnd(part.node, index + 1)
        const rect = glyph.getBoundingClientRect()
        return rect.height ? (bottom ? rect.top : rect.bottom) < y : bottom
      })
    }

    // WebView repaints every registered range when changing the current
    // match. Keep the nearby pages warm, but count and edit every result.
    function highlight(view: HTMLElement, name: string) {
      let installed: Highlight, observer: ResizeObserver | undefined
      function show(next: Highlight) {
        installed = next
        CSS.highlights.set(name, next)
      }
      let anchor = 0,
        start = -1,
        stop = -1
      function update() {
        const box = view.getBoundingClientRect()
        anchor = view.scrollTop
        const first = edge(box.top - box.height, false, box.height)
        const last = edge(box.bottom + box.height, true, box.height)
        if (first === start && last === stop) return
        start = first
        stop = last
        show(paint(first, last))
      }
      function scroll() {
        if (Math.abs(view.scrollTop - anchor) >= view.clientHeight / 2) update()
      }
      // Contiguous matches share a background, even across text nodes.
      let groups = 1
      for (let i = 1; i < hits.length && groups <= 2048; i++) if (hits[i] !== end(i - 1)) groups++
      if (groups > 2048) {
        update()
        view.addEventListener('scroll', scroll)
        observer = new ResizeObserver(update)
        observer.observe(view)
        observer.observe(paper)
      } else show(paint())
      return () => {
        view.removeEventListener('scroll', scroll)
        observer?.disconnect()
        if (CSS.highlights.get(name) === installed) CSS.highlights.delete(name)
      }
    }
    return { highlight, current }
  }
}
export function revealMatch(view: HTMLElement, target: AbstractRange, overlay?: DOMRect) {
  const range = new Range()
  range.setStart(target.startContainer, target.startOffset)
  range.setEnd(target.endContainer, target.endOffset)
  const rect = range.getClientRects()[0]
  if (!rect?.height) return false
  const box = view.getBoundingClientRect()
  const top =
    overlay && rect.right > overlay.left && rect.left < overlay.right
      ? Math.max(box.top, overlay.bottom)
      : box.top
  // The first line cannot scroll down past a fixed search box. Extend
  // the top margin only when necessary, keeping the buttons stationary.
  const missing = top + 10 - (rect.top + view.scrollTop)
  if (top > box.top && missing > 0) {
    const previous = parseFloat(view.style.getPropertyValue('--find-gap')) || 0
    view.style.setProperty('--find-gap', Math.ceil(previous + missing) + 'px')
    view.scrollTop = 0
  } else if (rect.top < top + 8 || rect.bottom > box.bottom - 8)
    view.scrollTop += rect.top - (top + box.bottom - rect.height) / 2
  const wide = target.startContainer.parentElement?.closest<HTMLElement>('.wide,pre')
  if (wide && wide.scrollWidth > wide.clientWidth) {
    const bounds = wide.getBoundingClientRect()
    if (rect.left < bounds.left || rect.right > bounds.right)
      wide.scrollLeft += rect.left - bounds.left - bounds.width / 3
  }
  return true
}

export function clearSearchGap(view: HTMLElement) {
  const gap = parseFloat(view.style.getPropertyValue('--find-gap'))
  if (!gap) return
  const top = view.scrollTop
  view.style.removeProperty('--find-gap')
  view.scrollTop = Math.max(0, top - gap)
}
