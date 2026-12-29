import React, { memo, useLayoutEffect, useRef } from 'react'
import { paperBlocks } from './cursor'
import { stop } from './flow'
import { projectedParagraphs } from './live'
import type { Block } from './markdown'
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
const Output = memo(function Output({ html, plain }: Pick<Block, 'html' | 'plain'>) {
  const previous = useRef('')
  function render(root: HTMLDivElement | null) {
    if (!root) return
    const old = previous.current
    previous.current = html
    // The paragraph itself is the text run. On a mode switch only the
    // empty row needs a caret target. Never leave its sentinel in reading.
    if (!plain || old !== html) paint(root, old)
    if (plain) {
      const p = root.firstElementChild!,
        row = root.lastElementChild!
      if (!p.hasAttribute('data-run')) p.setAttribute('data-run', '0')
      if (plain === 'live') row.innerHTML = stop(Number(row.getAttribute('data-blank')))
      else if (row.firstChild) row.replaceChildren()
    }
  }
  function paint(root: HTMLDivElement, old: string) {
    if (old && acceptTable(root, old, html)) return
    const paragraph = root.firstElementChild
    if (paragraph && projectedParagraphs.delete(paragraph)) {
      // A click can flush pending offsets during pointerdown. Replacing its
      // target would leave the caret at the previous typing position.
      const next = document.createElement('template')
      next.innerHTML = html
      const first = next.content.firstChild
      if (plain && first instanceof Element) first.setAttribute('data-run', '0')
      // Joining runs on the actual paragraph would discard the active caret.
      const run = plain ? paragraph : paragraph.firstElementChild
      const sample = run?.childNodes.length === 1 ? paragraph : paragraph.cloneNode(true)
      if (sample !== paragraph) sample.normalize()
      if (first && sample.isEqualNode(first)) {
        first.remove()
        while (paragraph.nextSibling) paragraph.nextSibling.remove()
        root.append(next.content)
        return
      }
    }
    // Only update text when both Markdown renders are literal paragraphs.
    // The annotation pass still checks every quote against the new text.
    if (paragraph?.tagName === 'P' && html.length >= longRun && old.length >= longRun) {
      const literal = /^<p>([^<&]*)<\/p>\n$/
      const next = literal.exec(html)
      if (next && literal.test(old) && patchRun(paragraph, next[1])) return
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
  }
  return <div className="rendered" ref={render} />
})

type Repair = { index: number; generation: number }
const groupSize = 16

// A cached read projection is immutable. Store only measured dimensions,
// with the same lifetime as the parsed blocks, never live editor nodes.
const measurements = new WeakMap<Block[], { style: string; width: number; heights: number[] }>()
export function usePaperLayout(
  paper: React.RefObject<HTMLDivElement | null>,
  count: number,
  { size, line, width, theme }: Prefs,
  reading?: Block[],
) {
  // Let the browser remember real heights at the current width before it
  // can skip offscreen groups. Guessed heights shift the scroll anchor.
  const large = count > 2 * groupSize
  const mounted = useRef(false)
  useLayoutEffect(() => {
    const root = paper.current
    if (!large || !root) return
    let frame = 0,
      last = -1
    const style = [size, line, width, theme, devicePixelRatio].join('/')
    // A mode change keeps the group nodes and their previous layout. Allow
    // one complete layout on them before enabling offscreen skipping again.
    const prior = !mounted.current && reading && measurements.get(reading)
    mounted.current = true
    const groups = reading
      ? Array.from(root.querySelectorAll<HTMLElement>(':scope > .paperGroup[data-static]'))
      : []
    const apply = (heights: number[]) => {
      for (const [i, group] of groups.entries())
        group.style.containIntrinsicBlockSize = 'auto ' + heights[i] + 'px'
    }
    if (prior && prior.style === style && groups.length === prior.heights.length) {
      apply(prior.heights)
      root.dataset.measured = ''
      const actual = groups[0]?.getBoundingClientRect().width
      // ResizeObserver and DOMRect use different subpixel rounding under DPI scaling.
      if (Math.abs(actual - prior.width) < 0.02) last = prior.width
      else delete root.dataset.measured
    }
    const observer = new ResizeObserver(([entry]) => {
      const w = entry.contentRect.width
      if (Math.abs(w - last) < 0.02) return
      last = w
      delete root.dataset.measured
      cancelAnimationFrame(frame)
      if (w > 0)
        frame = requestAnimationFrame(() => {
          if (reading && groups.length && root.isConnected) {
            const heights = groups.map((g) => g.getBoundingClientRect().height)
            if (heights.every((h) => h > 0)) {
              measurements.set(reading, { style, width: w, heights })
              apply(heights)
            }
          }
          frame = requestAnimationFrame(() => {
            root.dataset.measured = ''
          })
        })
    })
    observer.observe(root)
    return () => {
      cancelAnimationFrame(frame)
      delete root.dataset.measured
      for (const group of groups) group.style.containIntrinsicBlockSize = ''
      observer.disconnect()
    }
  }, [paper, large, size, line, width, theme, reading])
}

// Only reconcile groups whose rendered content changed. Inserting text
// often shifts every following offset without changing any of their HTML.
const BlockGroup = memo(
  function BlockGroup({
    blocks,
    first,
    repair,
    batch,
  }: {
    blocks: Block[]
    first: number
    repair?: Repair
    batch: boolean
  }) {
    const plain = blocks.every((b) => b.plain)
    const stable = blocks.every(
      (b) => !b.hasDiagram && !/class="(?:photo|formula|inlineFormula)|<img\b/.test(b.html),
    )
    // Large static reading groups can be mounted in one HTML parse. Keep the
    // per-block reconciler for editing, media, tables and split text runs.
    if (
      batch &&
      !plain &&
      stable &&
      blocks.every(
        (b) => b.html.length < longRun && /^(paragraph_open|heading_open|fence|code_block)$/.test(b.type),
      )
    ) {
      const html = blocks
        .map((b, i) => {
          const body = b.plain ? b.html.replace(/^<p(?=[ >])/, '<p data-run="0"') : b.html
          return (
            '<section class="paperBlock" data-block="' +
            (first + i) +
            '" data-from="' +
            b.from +
            '"><div class="rendered">' +
            body +
            '</div></section>'
          )
        })
        .join('')
      return <div className="paperGroup" data-static="true" dangerouslySetInnerHTML={{ __html: html }} />
    }
    return (
      <div className="paperGroup" data-plain={plain || undefined} data-static={stable || undefined}>
        {blocks.map((b, i) => (
          <section key={i} className="paperBlock" data-block={first + i} data-from={b.from}>
            <Output key={repair?.index === first + i ? repair.generation : 0} html={b.html} plain={b.plain} />
          </section>
        ))}
      </div>
    )
  },
  (a, b) =>
    a.batch === b.batch &&
    a.first === b.first &&
    a.repair === b.repair &&
    a.blocks.length === b.blocks.length &&
    a.blocks.every((item, i) => item.html === b.blocks[i].html && item.plain === b.blocks[i].plain),
)
export const RenderedBlocks = memo(function RenderedBlocks({
  blocks,
  theme,
  batch,
  revision,
  paper,
}: {
  blocks: Block[]
  theme: string
  batch: boolean
  revision: Repair
  paper: React.RefObject<HTMLDivElement | null>
}) {
  const last = useRef<Block[]>([])
  const measuring = useRef(new Set<HTMLElement>())
  useLayoutEffect(() => {
    const old = last.current
    last.current = blocks
    const root = paper.current
    if (!root) return
    const nodes = paperBlocks(root)
    const measured = root.hasAttribute('data-measured')
    const pending = measuring.current
    for (let i = 0; i < blocks.length; i++) {
      const b = blocks[i]
      const before = old[i]
      if (old.length && b.from !== before?.from) nodes[i].setAttribute('data-from', String(b.from))
      // A mode change preserves literal paragraphs, but changing their text
      // (including in another pane) invalidates the height kept offscreen.
      if (measured && b.plain && (!before?.plain || b.html !== before.html)) {
        const group = nodes[i].parentElement!
        if (group.hasAttribute('data-plain')) pending.add(group)
      }
    }
    if (!pending.size) return
    // Keep the pending groups across commits. Replace All and a switch back
    // to reading can both finish before the browser lays out the new text.
    for (const group of pending) group.style.contentVisibility = 'visible'
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        for (const group of pending) group.style.contentVisibility = ''
        pending.clear()
      })
    })
    return () => cancelAnimationFrame(frame)
  }, [blocks, paper])
  const groups = []
  for (let i = 0; i < blocks.length; i += groupSize)
    groups.push(
      <BlockGroup
        key={i + '-' + theme}
        batch={batch}
        repair={revision.index >= i && revision.index < i + groupSize ? revision : undefined}
        first={i}
        blocks={blocks.slice(i, i + groupSize)}
      />,
    )
  return groups
})
export const SourceMirror = memo(function SourceMirror({
  blocks,
  text,
  preedit,
}: {
  blocks: Block[]
  text: string
  preedit: string | null
}) {
  // A pending style update prevents WebView2 reusing shaped text.
  // Resolve it once before a small edit. A second read between mirror
  // and preview would force layout of the whole updated mirror.
  let prepared = false
  function prepare(el: Element) {
    if (prepared) return
    void getComputedStyle(el).display
    prepared = true
  }
  function render(el: HTMLSpanElement | null, value: string) {
    if (!el || patchRun(el, value, prepare)) return
    const parts = layoutParts(value)
    if (typeof parts === 'string') el.textContent = parts
    else el.replaceChildren(...parts)
  }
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
  return (
    <div className="mirror" data-lines={separate || undefined} aria-hidden="true">
      {blocks.map((_, i) => {
        const at = start(i)
        const value = shown.slice(at, start(i + 1)) + (i === blocks.length - 1 ? '\u200b' : '')
        return value.length >= longRun ? (
          <span key={'long' + i} data-from={at} ref={(el) => render(el, value)} />
        ) : (
          <span key={i} data-from={at}>
            {value}
          </span>
        )
      })}
    </div>
  )
})
