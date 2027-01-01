import {
  ChevronLeft,
  ChevronRight,
  Contrast,
  Minus,
  Plus,
  RotateCw,
} from 'lucide-react'
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { host } from './bridge'
import { Btn } from './common'
import { MarginNotes } from './marginNotes'
import { type Mark, type Pane, uid, webpage } from './model'
import { anchor, positionNotes } from './noteAnchors'
import {
  colors,
  locateNote,
  point,
  target,
  type Point,
  type Target,
} from './notes'
import { ReaderNoteOverlays, SimpleFindBar } from './readerShared'
import type { OutlineHeading } from './outline'
import {
  cachedPdfText,
  extractPageText,
  extractPdfOutline,
  loadPdfjs,
  openPdfDocument,
  rememberPdfPageText,
} from './pdfEngine'
import { rememberReading } from './cloudSession'
import { matchOffsets } from './search'
import {
  actions,
  change,
  docs,
  menu,
  openBrowser,
  meta,
  relink,
  s,
  toast,
} from './store'
import { type TagEntry } from './tags'
import './pdfReader.css'

type PageDim = { width: number; height: number }
type ZoomMode = 'auto' | 'width' | 'page' | number
type Selection = Target & { page: number; at: number; quote: string; textLayer: HTMLElement }
type Hit = { page: number; start: number; len: number }

function pageTextNodes(layer: HTMLElement) {
  const nodes: Text[] = []
  const walker = document.createTreeWalker(layer, NodeFilter.SHOW_TEXT, {
    acceptNode(node) {
      return node.parentElement?.closest('.endOfContent')
        ? NodeFilter.FILTER_REJECT
        : NodeFilter.FILTER_ACCEPT
    },
  })
  let node: Node | null
  while ((node = walker.nextNode())) nodes.push(node as Text)
  return nodes
}

function pageIndex(layer: HTMLElement) {
  const nodes = pageTextNodes(layer)
  let plain = ''
  const offsets: number[] = []
  for (const n of nodes) {
    offsets.push(plain.length)
    plain += n.data
  }
  function offset(targetNode: Node, targetOffset: number) {
    if (targetNode instanceof Text) {
      const i = nodes.indexOf(targetNode)
      if (i >= 0) return offsets[i] + targetOffset
    }
    const r = document.createRange()
    r.selectNodeContents(layer)
    r.setEnd(targetNode, targetOffset)
    return r.toString().length
  }
  return { nodes, offsets, plain, offset }
}

function clearLayerMarks(layer: HTMLElement) {
  const marks = [...layer.querySelectorAll('mark')]
  if (!marks.length) return
  const parents = new Set<Element>()
  for (const m of marks) {
    if (m.parentElement) parents.add(m.parentElement)
    m.replaceWith(...m.childNodes)
  }
  for (const p of parents) p.normalize()
}

function annotatePageLayer(layer: HTMLElement, pageNum: number, notes: Mark[]) {
  clearLayerMarks(layer)
  const pageNotes = notes.filter((n) => n.page === pageNum && !n.imagesOnly && n.quote.trim())
  if (!pageNotes.length) return
  const { nodes, plain } = pageIndex(layer)
  positionNotes(pageNotes, plain)
  const spans = pageNotes
    .filter((n) => n.at >= 0)
    .map((n, order) => ({ from: n.at, to: n.at + n.quote.length, n, order }))
    .sort((a, b) => a.from - b.from)
  if (!spans.length) return

  let next = 0,
    pos = 0
  let active: typeof spans = []
  for (const node of nodes) {
    const end = pos + node.length
    let fragment: DocumentFragment | undefined
    for (let at = pos; at < end;) {
      if (active.length) active = active.filter((seg) => seg.to > at)
      while (next < spans.length && spans[next].from <= at) {
        active.push(spans[next++])
        if (active.length > 1) active.sort((a, b) => a.order - b.order)
      }
      let until = Math.min(end, spans[next]?.from ?? end)
      for (const seg of active) until = Math.min(until, seg.to)
      if (!active.length && until === end && !fragment) break
      fragment ??= document.createDocumentFragment()
      let part: Node = document.createTextNode(node.data.slice(at - pos, until - pos))
      for (const seg of active) {
        const tag = document.createElement('mark')
        tag.dataset.note = seg.n.id
        tag.className = seg.n.kind
        tag.style.setProperty('--ink', seg.n.color)
        tag.append(part)
        part = tag
      }
      fragment.append(part)
      at = until
    }
    if (fragment) node.replaceWith(fragment)
    pos = end
  }
}

function rangeFromTextOffsets(
  layer: HTMLElement,
  start: number,
  len: number,
  cached?: ReturnType<typeof pageIndex>,
) {
  const { nodes, offsets } = cached ?? pageIndex(layer)
  const end = start + len
  const ranges: Range[] = []
  let lo = 0,
    hi = nodes.length - 1
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (offsets[mid] + nodes[mid].length <= start) lo = mid + 1
    else hi = mid
  }
  for (let i = lo; i < nodes.length; i++) {
    const node = nodes[i]
    const nStart = offsets[i]
    const nEnd = nStart + node.length
    if (nStart >= end) break
    if (nEnd <= start) continue
    const r = document.createRange()
    r.setStart(node, Math.max(0, start - nStart))
    r.setEnd(node, Math.min(node.length, end - nStart))
    ranges.push(r)
  }
  return ranges
}

export function PdfReader({
  p,
  setOffset,
  setOutlineItems,
  toggleOutline,
}: {
  p: Pane
  setOffset: (n: number) => void
  setOutlineItems: (items: OutlineHeading[]) => void
  toggleOutline: (keyboard: boolean) => void
}) {
  const d = docs[p.doc]
  const m = meta(p.doc)
  const scrollRef = useRef<HTMLDivElement>(null)
  const pagesRef = useRef<HTMLDivElement>(null)
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null)
  const renderTasksRef = useRef<Map<number, RenderTask>>(new Map())
  const renderedRef = useRef<
    Map<number, { scale: number; rotation: number; dpr: number; layer: HTMLElement }>
  >(new Map())
  const renderGenRef = useRef<Map<number, number>>(new Map())
  const currentPageRef = useRef(Math.max(1, Math.round(p.spot.offset || 1)))
  const visibleNotesRef = useRef<Mark[]>(m.notes)
  const zoomAnchorRef = useRef<{ page: number; ratio: number } | null>(null)
  const slotRefs = useRef<Map<number, HTMLDivElement>>(new Map())
  const entryRef = useRef<TagEntry>(null)
  const attachRef = useRef<Mark | null>(null)
  const pendingLocateRef = useRef<{ noteId: string; page: number } | null>(null)
  const pendingJumpRef = useRef<number | null>(null)
  const readingTimerRef = useRef(0)
  useEffect(() => () => clearTimeout(readingTimerRef.current), [])

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [pageCount, setPageCount] = useState(0)
  const [dims, setDims] = useState<PageDim[]>([])
  const [currentPage, setCurrentPage] = useState(Math.max(1, Math.round(p.spot.offset || 1)))
  const [pageInput, setPageInput] = useState(String(Math.max(1, Math.round(p.spot.offset || 1))))
  const [zoomMode, setZoomMode] = useState<ZoomMode>(() => m.pdfZoom ?? 'auto')
  const [containerWidth, setContainerWidth] = useState(800)
  const [containerHeight, setContainerHeight] = useState(600)
  const [rotation, setRotation] = useState(() => m.pdfRotation ?? 0)
  const [findProgress, setFindProgress] = useState('')
  const updateZoom = useCallback(
    (next: ZoomMode) => {
      setZoomMode(next)
      m.pdfZoom = next
      change(m)
    },
    [m],
  )
  const updateRotation = useCallback(
    (fn: (r: number) => number) => {
      setRotation((prev) => {
        const next = fn(prev)
        m.pdfRotation = next
        change(m)
        return next
      })
    },
    [m],
  )
  const [color, setColor] = useState(colors[0])
  const [sel, setSel] = useState<Selection | null>(null)
  const [bubble, setBubble] = useState<(Point & { note: Mark; draft?: boolean }) | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findHits, setFindHits] = useState<Hit[]>([])
  const [findIndex, setFindIndex] = useState(0)
  const [renderTick, setRenderTick] = useState(0)

  const pdfThemeMode = s.prefs.pdfThemeMode ?? 'original'
  const visibleNotes = bubble?.draft ? [...m.notes, bubble.note] : m.notes
  visibleNotesRef.current = visibleNotes
  currentPageRef.current = currentPage

  const hasMemos = m.notes.some((n) => n.memo.trim())
  const computeScale = useCallback(
    (dim: PageDim) => {
      const rot90 = rotation % 180 !== 0
      const baseW = rot90 ? dim.height : dim.width
      const baseH = rot90 ? dim.width : dim.height
      const availW = Math.max(240, containerWidth - 56)
      if (zoomMode === 'auto') {
        const comfortableW =
          hasMemos && containerWidth >= 680
            ? Math.max(400, Math.min(820, containerWidth - 260))
            : Math.min(availW, 920)
        return Math.max(0.4, Math.min(2.2, comfortableW / baseW))
      }
      if (zoomMode === 'width') {
        return Math.max(0.4, Math.min(2.6, availW / baseW))
      }
      if (zoomMode === 'page') {
        const availH = Math.max(240, containerHeight - 56)
        return Math.max(0.35, Math.min(2.6, Math.min(availW / baseW, availH / baseH)))
      }
      return Math.max(0.35, Math.min(3.5, zoomMode))
    },
    [zoomMode, containerWidth, containerHeight, rotation, hasMemos],
  )

  const pageSize = useCallback(
    (dim: PageDim) => {
      const scale = computeScale(dim)
      const rot90 = rotation % 180 !== 0
      return {
        scale,
        width: Math.floor((rot90 ? dim.height : dim.width) * scale),
        height: Math.floor((rot90 ? dim.width : dim.height) * scale),
      }
    },
    [computeScale, rotation],
  )

  // Track viewport size for responsive fit-width / fit-page zoom.
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    let pendingResize = false
    const update = () => {
      if (document.body.classList.contains('draggingLayout')) {
        pendingResize = true
        return
      }
      setContainerWidth(el.clientWidth)
      setContainerHeight(el.clientHeight)
    }
    const onResizeEnd = () => {
      if (!pendingResize) return
      pendingResize = false
      update()
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(el)
    window.addEventListener('junmd:layout-resize-end', onResizeEnd)
    return () => {
      observer.disconnect()
      window.removeEventListener('junmd:layout-resize-end', onResizeEnd)
    }
  }, [])

  // Load PDF document lazily. Reload cleanly if the external file hash changes.
  useEffect(() => {
    if (!d?.url || d.missing) {
      setLoading(false)
      setError(d?.error || '')
      return
    }
    let cancelled = false
    setLoading(true)
    setError('')
    const previousDoc = pdfDocRef.current
    pdfDocRef.current = null
    for (const task of renderTasksRef.current.values()) task.cancel()
    renderTasksRef.current.clear()
    renderedRef.current.clear()
    if (previousDoc) void previousDoc.destroy()

    openPdfDocument(d.url)
      .then(async (pdfDoc) => {
        if (cancelled) {
          await pdfDoc.destroy()
          return
        }
        pdfDocRef.current = pdfDoc
        const firstPage = await pdfDoc.getPage(1)
        const firstVp = firstPage.getViewport({ scale: 1 })
        const firstDim: PageDim = { width: firstVp.width, height: firstVp.height }
        const list: PageDim[] = Array.from({ length: pdfDoc.numPages }, () => ({ ...firstDim }))
        if (cancelled) {
          await pdfDoc.destroy()
          return
        }
        setPageCount(pdfDoc.numPages)
        setDims(list)
        setLoading(false)
        const targetPage = Math.max(1, Math.min(pdfDoc.numPages, Math.round(p.spot.offset || 1)))
        setCurrentPage(targetPage)
        setPageInput(String(targetPage))
        if (targetPage > 1) pendingJumpRef.current = targetPage
        extractPdfOutline(pdfDoc)
          .then((items) => {
            if (!cancelled) setOutlineItems(items)
          })
          .catch(() => {})
      })
      .catch((e) => {
        if (!cancelled) {
          setError(e instanceof Error ? e.message : String(e))
          setLoading(false)
        }
      })

    return () => {
      cancelled = true
      for (const task of renderTasksRef.current.values()) task.cancel()
      renderTasksRef.current.clear()
      renderedRef.current.clear()
      const current = pdfDocRef.current
      pdfDocRef.current = null
      if (current) void current.destroy()
    }
  }, [d?.url, d?.missing, d?.error, p.doc, setOutlineItems])

  // Render a single page into its slot when visible.
  const renderPage = useCallback(
    async (pageNum: number) => {
      const pdfDoc = pdfDocRef.current
      const slot = slotRefs.current.get(pageNum)
      const dim = dims[pageNum - 1]
      if (!pdfDoc || !slot || !dim) return
      const { scale, width, height } = pageSize(dim)
      const dpr = Math.min(2, window.devicePixelRatio || 1)
      const cached = renderedRef.current.get(pageNum)
      if (cached && cached.scale === scale && cached.rotation === rotation && cached.dpr === dpr) return

      const oldTask = renderTasksRef.current.get(pageNum)
      if (oldTask) {
        oldTask.cancel()
        renderTasksRef.current.delete(pageNum)
      }
      const pageHost = slot.querySelector<HTMLElement>('.pdfPage')
      if (!pageHost) return
      pageHost.style.width = width + 'px'
      pageHost.style.height = height + 'px'

      const gen = (renderGenRef.current.get(pageNum) ?? 0) + 1
      renderGenRef.current.set(pageNum, gen)
      const stale = () => pdfDocRef.current !== pdfDoc || !pageHost.isConnected || renderGenRef.current.get(pageNum) !== gen

      try {
        const [pdfjs, page] = await Promise.all([loadPdfjs(), pdfDoc.getPage(pageNum)])
        if (stale()) return
        const naturalVp = page.getViewport({ scale: 1 })
        if (Math.abs(naturalVp.width - dim.width) > 1 || Math.abs(naturalVp.height - dim.height) > 1) {
          setDims((prev) => {
            if (!prev[pageNum - 1]) return prev
            const next = prev.slice()
            next[pageNum - 1] = { width: naturalVp.width, height: naturalVp.height }
            return next
          })
          return
        }
        const viewport = page.getViewport({ scale, rotation })
        const canvas = document.createElement('canvas')
        canvas.width = Math.max(1, Math.floor(viewport.width * dpr))
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr))
        canvas.style.width = Math.floor(viewport.width) + 'px'
        canvas.style.height = Math.floor(viewport.height) + 'px'
        const ctx = canvas.getContext('2d')!
        if (dpr !== 1) ctx.scale(dpr, dpr)

        const task = page.render({ canvasContext: ctx, viewport })
        renderTasksRef.current.set(pageNum, task)
        await task.promise
        if (renderTasksRef.current.get(pageNum) === task) renderTasksRef.current.delete(pageNum)
        if (stale()) {
          canvas.width = 0
          canvas.height = 0
          return
        }

        const textLayer = document.createElement('div')
        textLayer.className = 'textLayer'
        textLayer.style.setProperty('--scale-factor', String(viewport.scale))
        const [textContent, annotations] = await Promise.all([
          page.getTextContent(),
          page.getAnnotations({ intent: 'display' }).catch(() => []),
        ])
        if (stale()) {
          canvas.width = 0
          canvas.height = 0
          return
        }
        const layer = new pdfjs.TextLayer({
          textContentSource: textContent,
          container: textLayer,
          viewport,
        })
        await layer.render()
        if (stale()) {
          canvas.width = 0
          canvas.height = 0
          return
        }

        const eoc = document.createElement('div')
        eoc.className = 'endOfContent'
        textLayer.append(eoc)

        const links: HTMLElement[] = []
        for (const a of annotations) {
          if (a.subtype !== 'Link' || !Array.isArray(a.rect) || a.rect.length !== 4) continue
          const url = typeof a.url === 'string' && webpage(a.url) ? a.url : ''
          if (!url && !a.dest) continue
          const [x, y, x2, y2] = viewport.convertToViewportRectangle(a.rect)
          const link = document.createElement('a')
          link.className = 'pdfLink'
          link.href = '#'
          link.title = url || '跳转到文档内位置'
          link.setAttribute('aria-label', link.title)
          Object.assign(link.style, {
            left: Math.min(x, x2) + 'px',
            top: Math.min(y, y2) + 'px',
            width: Math.abs(x2 - x) + 'px',
            height: Math.abs(y2 - y) + 'px',
          })
          link.onclick = async (e) => {
            e.preventDefault()
            if (url) return openBrowser(url, p, true)
            try {
              const dest = typeof a.dest === 'string' ? await pdfDoc.getDestination(a.dest) : a.dest
              if (!Array.isArray(dest)) return
              const index = typeof dest[0] === 'number' ? dest[0] : await pdfDoc.getPageIndex(dest[0])
              if (pdfDocRef.current === pdfDoc) actions[p.id]?.jump({ offset: index + 1 })
            } catch {
              toast('找不到链接目标')
            }
          }
          if (url)
            link.oncontextmenu = (e) => {
              e.preventDefault()
              menu(e.clientX, e.clientY, [['在系统浏览器打开', () => host('launch', { path: url })]])
            }
          links.push(link)
        }
        const oldCanvas = pageHost.querySelector('canvas')
        if (oldCanvas) {
          oldCanvas.width = 0
          oldCanvas.height = 0
        }
        pageHost.replaceChildren(canvas, textLayer, ...links)
        renderedRef.current.set(pageNum, { scale, rotation, dpr, layer: textLayer })
        rememberPdfPageText(p.doc, d.hash, pdfDoc.numPages, pageNum, pageIndex(textLayer).plain)
        annotatePageLayer(textLayer, pageNum, visibleNotesRef.current)

        // Evict distant page canvases relative to the current viewport page.
        const focusPage = currentPageRef.current
        if (renderedRef.current.size > 14) {
          const sorted = [...renderedRef.current.keys()].sort(
            (a, b) => Math.abs(b - focusPage) - Math.abs(a - focusPage),
          )
          while (renderedRef.current.size > 12 && sorted.length) {
            const victim = sorted.shift()!
            if (Math.abs(victim - focusPage) <= 2) break
            const vSlot = slotRefs.current.get(victim)?.querySelector<HTMLElement>('.pdfPage')
            const vCanvas = vSlot?.querySelector('canvas')
            if (vCanvas) {
              vCanvas.width = 0
              vCanvas.height = 0
            }
            vSlot?.replaceChildren()
            renderedRef.current.delete(victim)
          }
        }

        if (pendingLocateRef.current?.page === pageNum && scrollRef.current) {
          const id = pendingLocateRef.current.noteId
          pendingLocateRef.current = null
          requestAnimationFrame(() => {
            if (!scrollRef.current) return
            const loc = locateNote(scrollRef.current, id, 0)
            loc?.target.scrollIntoView({ block: 'center' })
          })
        }
        setRenderTick((n) => n + 1)
      } catch (e) {
        if ((e as Error)?.name !== 'RenderingCancelledException') {
          console.error(e)
        }
      }
    },
    [dims, pageSize, rotation, p.doc, d.hash],
  )

  // Observe visible page slots for virtualized rendering.
  useEffect(() => {
    const scroller = scrollRef.current
    if (!scroller || !dims.length || loading) return
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (!entry.isIntersecting) continue
          const pageNum = Number((entry.target as HTMLElement).dataset.page)
          if (pageNum) void renderPage(pageNum)
        }
      },
      { root: scroller, rootMargin: '700px 0px' },
    )
    for (const slot of slotRefs.current.values()) observer.observe(slot)
    return () => observer.disconnect()
  }, [dims, loading, zoomMode, containerWidth, containerHeight, rotation, renderPage])

  // Notes can be edited in place. Painting another page already marks its own layer.
  const noteKey = JSON.stringify(visibleNotes.map((n) => [n.id, n.page, n.at, n.quote, n.kind, n.color]))
  useLayoutEffect(() => {
    for (const [pageNum, info] of renderedRef.current) {
      if (info.layer.isConnected) annotatePageLayer(info.layer, pageNum, visibleNotes)
    }
  }, [noteKey])

  // Apply pending page jump once layout dimensions are ready.
  const goToPage = useCallback(
    (num: number, smooth = false) => {
      const clamped = Math.max(1, Math.min(pageCount || 1, Math.round(num)))
      setCurrentPage(clamped)
      setPageInput(String(clamped))
      setOffset(clamped)
      const slot = slotRefs.current.get(clamped)
      const scroller = scrollRef.current
      if (slot && scroller) {
        scroller.scrollTo({ top: Math.max(0, slot.offsetTop - 8), behavior: smooth ? 'smooth' : 'auto' })
        void renderPage(clamped)
      }
    },
    [pageCount, setOffset, renderPage],
  )

  useLayoutEffect(() => {
    if (!loading && dims.length && pendingJumpRef.current) {
      const pageNum = pendingJumpRef.current
      pendingJumpRef.current = null
      goToPage(pageNum)
    }
  }, [loading, dims.length, goToPage])

  // Sync current page & reading progress on scroll.
  const onScroll = useCallback(() => {
    const scroller = scrollRef.current
    if (!scroller || !dims.length) return
    const mid = scroller.scrollTop + Math.min(180, scroller.clientHeight * 0.35)
    let found = 1
    let end = dims.length + 1
    while (found + 1 < end) {
      const i = (found + end) >>> 1
      const slot = slotRefs.current.get(i)
      if (slot && slot.offsetTop <= mid) found = i
      else end = i
    }
    if (found !== currentPage) {
      setCurrentPage(found)
      setPageInput(String(found))
      setOffset(found)
    }
    const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight)
    p.spot = { y: scroller.scrollTop, offset: found, dy: 0, ratio: scroller.scrollTop / maxScroll }
    clearTimeout(readingTimerRef.current)
    readingTimerRef.current = window.setTimeout(() => {
      readingTimerRef.current = 0
      rememberReading(p)
    }, 150)
  }, [dims.length, currentPage, p, setOffset])

  // Preserve scroll anchor (page + intra-page ratio) across zoom changes.
  useLayoutEffect(() => {
    const anchor = zoomAnchorRef.current
    const scroller = scrollRef.current
    if (!anchor || !scroller) return
    zoomAnchorRef.current = null
    const slot = slotRefs.current.get(anchor.page)
    if (!slot) return
    const targetTop = slot.offsetTop + slot.offsetHeight * anchor.ratio - scroller.clientHeight / 2
    scroller.scrollTop = Math.max(0, targetTop)
  }, [zoomMode, rotation, dims])

  // Ctrl + wheel smooth zoom.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const wheel = (e: WheelEvent) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const focusSlot = slotRefs.current.get(currentPageRef.current)
      if (focusSlot && focusSlot.offsetHeight > 0) {
        const mid = el.scrollTop + el.clientHeight / 2
        zoomAnchorRef.current = {
          page: currentPageRef.current,
          ratio: Math.max(0, Math.min(1, (mid - focusSlot.offsetTop) / focusSlot.offsetHeight)),
        }
      }
      const current = dims[currentPage - 1] ? computeScale(dims[currentPage - 1]) : 1
      const factor = e.deltaY < 0 ? 1.1 : 1 / 1.1
      updateZoom(Math.max(0.4, Math.min(3.2, Number((current * factor).toFixed(2)))))
    }
    el.addEventListener('wheel', wheel, { passive: false })
    return () => el.removeEventListener('wheel', wheel)
  }, [dims, currentPage, computeScale])

  // Text search inside PDF using CSS Highlights API.
  useEffect(() => {
    if (!findOpen || !findQuery.trim() || !pdfDocRef.current) {
      setFindHits([])
      setFindIndex(0)
      setFindProgress('')
      CSS.highlights.delete('find-matches')
      CSS.highlights.delete('find-current')
      return
    }
    let cancelled = false
    const needle = findQuery.trim()
    const timer = window.setTimeout(async () => {
      const pdfDoc = pdfDocRef.current
      if (!pdfDoc) return
      const existing = cachedPdfText(p.doc, d.hash)
      const texts: string[] = new Array(pdfDoc.numPages).fill('')
      const missing: number[] = []
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        const rendered = renderedRef.current.get(i)
        if (rendered?.layer.isConnected) {
          texts[i - 1] = pageIndex(rendered.layer).plain
          rememberPdfPageText(p.doc, d.hash, pdfDoc.numPages, i, texts[i - 1])
        } else if (existing?.[i - 1]) {
          texts[i - 1] = existing[i - 1]
        } else {
          missing.push(i)
        }
      }
      for (let b = 0; b < missing.length; b += 4) {
        if (cancelled) return
        setFindProgress(`搜索中 ${Math.min(b + 4, missing.length)} / ${missing.length} 页`)
        const chunk = missing.slice(b, b + 4)
        await Promise.all(
          chunk.map(async (pageNum) => {
            const text = await extractPageText(pdfDoc, pageNum)
            texts[pageNum - 1] = text
            rememberPdfPageText(p.doc, d.hash, pdfDoc.numPages, pageNum, text)
          }),
        )
      }
      if (cancelled) return
      setFindProgress('')
      const hits: Hit[] = []
      for (let i = 1; i <= pdfDoc.numPages; i++) {
        for (const pos of matchOffsets(texts[i - 1], needle)) {
          hits.push({ page: i, start: pos, len: needle.length })
        }
      }
      if (!cancelled) {
        setFindHits(hits)
        setFindIndex(0)
        if (hits.length) goToPage(hits[0].page)
      }
    }, 100)
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [findOpen, findQuery, p.doc, d.hash])

  useLayoutEffect(() => {
    if (!findOpen || !findHits.length) {
      CSS.highlights.delete('find-matches')
      CSS.highlights.delete('find-current')
      return
    }
    const all = new Highlight()
    const current = new Highlight()
    current.priority = 1
    const indexCache = new Map<number, ReturnType<typeof pageIndex>>()
    for (const [i, hit] of findHits.entries()) {
      const rendered = renderedRef.current.get(hit.page)
      if (!rendered?.layer.isConnected) continue
      let cached = indexCache.get(hit.page)
      if (!cached) {
        cached = pageIndex(rendered.layer)
        indexCache.set(hit.page, cached)
      }
      const ranges = rangeFromTextOffsets(rendered.layer, hit.start, hit.len, cached)
      for (const r of ranges) {
        all.add(r)
        if (i === findIndex) current.add(r)
      }
    }
    CSS.highlights.set('find-matches', all)
    CSS.highlights.set('find-current', current)
    return () => {
      if (CSS.highlights.get('find-matches') === all) CSS.highlights.delete('find-matches')
      if (CSS.highlights.get('find-current') === current) CSS.highlights.delete('find-current')
    }
  }, [findOpen, findHits, findIndex, renderTick])

  const jumpToHit = useCallback(
    (idx: number) => {
      if (!findHits.length) return
      const next = (idx + findHits.length) % findHits.length
      setFindIndex(next)
      const hit = findHits[next]
      goToPage(hit.page)
      requestAnimationFrame(() => {
        const rendered = renderedRef.current.get(hit.page)
        if (!rendered?.layer.isConnected) return
        const r = rangeFromTextOffsets(rendered.layer, hit.start, hit.len)[0]
        const rect = r?.getBoundingClientRect()
        const scroller = scrollRef.current
        if (rect && scroller) {
          const box = scroller.getBoundingClientRect()
          if (rect.top < box.top + 40 || rect.bottom > box.bottom - 40) {
            scroller.scrollTop += rect.top - box.top - box.height * 0.35
          }
        }
      })
    },
    [findHits, goToPage],
  )

  const commitTags = () => entryRef.current?.commit()
  const cancelAttach = () => {
    if (!attachRef.current) return
    attachRef.current = null
    toast('')
  }
  const dismiss = () => {
    commitTags()
    setBubble(null)
    setSel(null)
  }
  const showNote = useCallback((note: Mark, el: Element) => {
    attachRef.current = null
    setSel(null)
    setBubble({ ...point(target(el)), note })
  }, [])

  function handleSelection() {
    const selection = window.getSelection()
    if (!selection?.rangeCount || selection.isCollapsed) return
    const r = selection.getRangeAt(0)
    const startEl = r.startContainer instanceof Element ? r.startContainer : r.startContainer.parentElement
    const layer = startEl?.closest<HTMLElement>('.textLayer')
    if (!layer || !pagesRef.current?.contains(layer)) return
    const pageNum = Number(layer.closest<HTMLElement>('.pdfPageSlot')?.dataset.page)
    if (!pageNum) return
    const idx = pageIndex(layer)
    const at = idx.offset(r.startContainer, r.startOffset)
    const end = idx.offset(r.endContainer, r.endOffset)
    const quote = idx.plain.slice(at, Math.max(at, end))
    if (!quote.trim()) return
    setSel({ ...target(layer, r.getBoundingClientRect()), page: pageNum, at, quote, textLayer: layer })
  }

  function createOrAttachMark(kind: Mark['kind'], write = false) {
    if (!sel) return
    const attaching = attachRef.current
    const prior = attaching && m.notes.find((item) => item.id === attaching.id)
    const note: Mark = prior || {
      id: uid(),
      memo: '',
      tags: [],
      kind,
      color,
      quote: '',
      before: '',
      after: '',
      at: 0,
      page: sel.page,
    }
    note.quote = sel.quote
    note.page = sel.page
    if (attaching && note.margin) note.margin = { height: note.margin.height }
    const idx = pageIndex(sel.textLayer)
    anchor(note, idx.plain, sel.at)
    if (write) {
      const existing = m.notes.findLast(
        (item) => item.page === sel.page && item.at === note.at && item.quote === note.quote,
      )
      setBubble({ note: existing ?? note, ...point(sel), draft: !existing })
    } else if (attaching) setBubble({ note, ...point(sel) })
    else m.notes.push(note)
    attachRef.current = null
    setSel(null)
    window.getSelection()?.removeAllRanges()
    if (!write) change(m)
  }

  const updateNote = () => {
    if (bubble?.draft) {
      const { note } = bubble
      if (!note.memo.trim() && !note.tags.length) return setBubble({ ...bubble })
      m.notes.push(note)
      setBubble({ ...bubble, draft: false })
    }
    change(m)
  }

  // Register pane actions so toolbar, global search, outline and shortcuts work seamlessly.
  useEffect(() => {
    actions[p.id] = {
      capture: () => {
        const scroller = scrollRef.current
        if (!scroller) return
        const maxScroll = Math.max(1, scroller.scrollHeight - scroller.clientHeight)
        p.spot = { y: scroller.scrollTop, offset: currentPage, dy: 0, ratio: scroller.scrollTop / maxScroll }
      },
      draftCursor: () => undefined,
      resumeEditor: () => scrollRef.current?.focus({ preventScroll: true }),
      toggleOutline,
      composing: () => false,
      holdTable: () => undefined,
      beforeRefresh: () => false,
      commitTags,
      closeNote: () => {
        if (!attachRef.current && !sel && !bubble) return false
        cancelAttach()
        dismiss()
        return true
      },
      jump: (j) => {
        if (j.note) {
          const targetNote = m.notes.find((n) => n.id === j.note)
          if (!targetNote) return
          const targetPage = targetNote.page || 1
          const rendered = renderedRef.current.get(targetPage)
          if (rendered?.layer.isConnected && scrollRef.current) {
            goToPage(targetPage)
            requestAnimationFrame(() => {
              if (!scrollRef.current) return
              const loc = locateNote(scrollRef.current, targetNote.id, 0)
              loc?.target.scrollIntoView({ block: 'center' })
            })
          } else {
            pendingLocateRef.current = { noteId: targetNote.id, page: targetPage }
            goToPage(targetPage)
          }
          return
        }
        if (j.offset !== undefined && j.offset >= 1 && j.offset <= pageCount) {
          goToPage(j.offset)
          return
        }
        if (j.word) {
          setFindOpen(true)
          setFindQuery(j.word)
        }
      },
      find: () => {
        const selectedText = window.getSelection()?.toString().trim()
        if (selectedText && !selectedText.includes('\n')) setFindQuery(selectedText)
        setFindOpen(true)
      },
      dismissFind: () => setFindOpen(false),
      finish: dismiss,
      insert: () => {},
    }
    return () => {
      delete actions[p.id]
    }
  }, [p, m, pageCount, currentPage, goToPage, toggleOutline, sel, bubble])

  const activeNote = bubble?.note
  const zoomValue =
    zoomMode === 'auto' || zoomMode === 'width' || zoomMode === 'page'
      ? zoomMode
      : String(Math.round(zoomMode * 100))

  const currentScale = dims[currentPage - 1] ? computeScale(dims[currentPage - 1]) : 1

  return (
    <div
      className="pdfRoot"
      data-pdf-theme={pdfThemeMode}
      onMouseDown={(e) => {
        if (!(e.target as Element).closest('.pop,.marginNotes')) {
          if (sel) setSel(null)
          if (bubble) dismiss()
        }
      }}
    >
      <div className="pdfBar" role="toolbar" aria-label="PDF 阅读工具栏">
        <Btn label="上一页" disabled={currentPage <= 1 || loading} onClick={() => goToPage(currentPage - 1)}>
          <ChevronLeft />
        </Btn>
        <input
          className="pdfPageInput"
          aria-label="当前页码"
          value={pageInput}
          disabled={!pageCount}
          onChange={(e) => setPageInput(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter') {
              const n = parseInt(pageInput, 10)
              if (Number.isFinite(n)) goToPage(n)
              else setPageInput(String(currentPage))
              e.currentTarget.blur()
            } else if (e.key === 'Escape') {
              setPageInput(String(currentPage))
              e.currentTarget.blur()
            }
          }}
          onBlur={() => {
            const n = parseInt(pageInput, 10)
            if (Number.isFinite(n) && n !== currentPage) goToPage(n)
            else setPageInput(String(currentPage))
          }}
        />
        <span className="pdfPageCount">/ {pageCount || '–'}</span>
        <Btn
          label="下一页"
          disabled={!pageCount || currentPage >= pageCount || loading}
          onClick={() => goToPage(currentPage + 1)}
        >
          <ChevronRight />
        </Btn>
        <i className="pdfBarSep" />
        <Btn
          label="缩小"
          disabled={loading}
          onClick={() => updateZoom(Math.max(0.4, Number((currentScale / 1.15).toFixed(2))))}
        >
          <Minus />
        </Btn>
        <select
          aria-label="缩放比例"
          value={
            ['auto', 'width', 'page', '75', '100', '125', '150', '200'].includes(zoomValue)
              ? zoomValue
              : 'custom'
          }
          onChange={(e) => {
            const v = e.target.value
            if (v === 'auto' || v === 'width' || v === 'page') updateZoom(v)
            else if (v !== 'custom') updateZoom(Number(v) / 100)
          }}
        >
          <option value="auto">适合阅读</option>
          <option value="width">适合页宽</option>
          <option value="page">适合整页</option>
          <option value="75">75%</option>
          <option value="100">100%</option>
          <option value="125">125%</option>
          <option value="150">150%</option>
          <option value="200">200%</option>
          {!['auto', 'width', 'page', '75', '100', '125', '150', '200'].includes(zoomValue) && (
            <option value="custom">{zoomValue}%</option>
          )}
        </select>
        <Btn
          label="放大"
          disabled={loading}
          onClick={() => updateZoom(Math.min(3.5, Number((currentScale * 1.15).toFixed(2))))}
        >
          <Plus />
        </Btn>
        {findProgress && (
          <span className="pdfFindProgress" role="status">
            {findProgress}
          </span>
        )}
        <i className="pdfBarSep" />
        <Btn label="顺时针旋转 90°" disabled={loading} onClick={() => updateRotation((r) => (r + 90) % 360)}>
          <RotateCw />
        </Btn>
        <Btn
          label={pdfThemeMode === 'themed' ? '切换为 PDF 原色' : '跟随阅读主题护眼'}
          on={pdfThemeMode === 'themed'}
          onClick={() => {
            s.prefs.pdfThemeMode = pdfThemeMode === 'themed' ? 'original' : 'themed'
            change()
          }}
        >
          <Contrast />
        </Btn>
      </div>

      <div className="pdfBody">
        <div
          className="pdfScroll scroller"
          ref={scrollRef}
          tabIndex={-1}
          onScroll={onScroll}
          onMouseUp={handleSelection}
          onKeyUp={(e) => {
            if (e.shiftKey) handleSelection()
          }}
          onClick={(e) => {
            const mark = (e.target as Element).closest<HTMLElement>('mark[data-note]')
            if (!mark || !window.getSelection()?.isCollapsed) return
            const note = m.notes.find((item) => item.id === mark.dataset.note)
            if (note) showNote(note, mark)
          }}
        >
          {d.missing || error ? (
            <div className="pdfStatus">
              <strong>{d.missing ? '找不到 PDF 原文件' : '无法打开此 PDF'}</strong>
              <span>{error || d.error || m.path}</span>
              <button onClick={() => void relink(p.doc)}>重新定位原文件</button>
            </div>
          ) : loading ? (
            <div className="pdfStatus">
              <span>正在加载 PDF…</span>
            </div>
          ) : (
            <div className="pdfPages" ref={pagesRef}>
              {dims.map((dim, i) => {
                const pageNum = i + 1
                const { width, height } = pageSize(dim)
                return (
                  <div
                    key={pageNum}
                    className="pdfPageSlot"
                    data-page={pageNum}
                    style={{ width, height }}
                    ref={(el) => {
                      if (el) slotRefs.current.set(pageNum, el)
                      else slotRefs.current.delete(pageNum)
                    }}
                  >
                    <div className="pdfPage" style={{ width, height }} />
                    <span className="pdfPageNumber">{pageNum}</span>
                  </div>
                )
              })}
            </div>
          )}
          <MarginNotes paper={pagesRef} notes={visibleNotes} show={showNote} pane={p} />
        </div>

        {findOpen && (
          <SimpleFindBar
            label="查找当前 PDF"
            query={findQuery}
            setQuery={setFindQuery}
            count={findHits.length}
            index={findIndex}
            onPrev={() => jumpToHit(findIndex - 1)}
            onNext={() => jumpToHit(findIndex + 1)}
            onClose={() => setFindOpen(false)}
          />
        )}

        <ReaderNoteOverlays
          kindLabel="PDF"
          reattachHint="请重新选择 PDF 中的文字，点击「关联到此处」。按 Esc 取消"
          paneId={p.id}
          docId={p.doc}
          m={m}
          selOrigin={sel}
          isAttaching={!!attachRef.current}
          createOrAttachMark={createOrAttachMark}
          cancelAttach={cancelAttach}
          dismiss={dismiss}
          color={color}
          setColor={setColor}
          bubble={bubble}
          setBubble={setBubble}
          activeNote={activeNote}
          updateNote={updateNote}
          entryRef={entryRef}
          onStartReattach={(note) => {
            attachRef.current = note
          }}
        />
      </div>
    </div>
  )
}
