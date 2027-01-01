import { positionNotes } from './noteAnchors'
import { matchOffsets } from './search'
import type { Mark } from './model'

const parentOrigin = 'https://junmd.test'
const scriptEl = document.currentScript as HTMLScriptElement | null
const channel = scriptEl?.dataset.junmdChannel || ''

if (channel && window.parent && window.parent !== window) {
  initBridge(channel)
}

function initBridge(token: string) {
  let currentNotes: Mark[] = []
  let mountedNoteIds = new Set<string>()
  let applying = false
  let findRanges: Range[] = []
  let findIndex = 0
  let findQuery = ''
  let mutationTimer = 0
  let scrollTimer = 0
  let darkFilter = false
  let currentZoom = 1

  const send = (payload: Record<string, unknown>) => {
    window.parent.postMessage({ __junmd: token, ...payload }, parentOrigin)
  }

  // Inject minimal low-specificity styles solely for marks and highlights.
  const style = document.createElement('style')
  style.dataset.junmdUi = '1'
  style.textContent = `
mark.junmd-mark {
  color: inherit !important;
  cursor: pointer;
  border-radius: 2px;
  padding: 0;
  transition: outline-color 0.14s, box-shadow 0.14s;
}
mark.junmd-mark.highlight {
  background-color: color-mix(in srgb, var(--junmd-ink, #ffcf46) 46%, transparent) !important;
}
mark.junmd-mark.pen {
  background: transparent !important;
  box-shadow: inset 0 -2.5px 0 var(--junmd-ink, #ffcf46) !important;
}
mark.junmd-mark[data-junmd-linked] {
  outline: 2px solid #127469 !important;
  outline-offset: 1px;
}
::highlight(junmd-find) {
  background-color: #ffe89a;
  color: #111;
}
::highlight(junmd-find-current) {
  background-color: #ffb800;
  color: #111;
}
html[data-junmd-dark='1'] {
  filter: invert(0.9) hue-rotate(180deg);
}
html[data-junmd-dark='1'] :is(img, video, picture, canvas, iframe) {
  filter: invert(1) hue-rotate(180deg);
}
html[data-junmd-tint='warm'] {
  filter: sepia(0.18) brightness(0.98);
}
html[data-junmd-tint='paper'] {
  filter: sepia(0.28) brightness(0.95);
}
html[data-junmd-tint='mint'] {
  filter: hue-rotate(25deg) saturate(0.85) brightness(0.97);
}
`
  ;(document.head || document.documentElement).appendChild(style)

  const skipTags = new Set([
    'SCRIPT',
    'STYLE',
    'NOSCRIPT',
    'TEMPLATE',
    'TEXTAREA',
    'INPUT',
    'SELECT',
    'OPTION',
  ])

  function visibleTextNodes(root: Node = document.body || document.documentElement) {
    const nodes: Text[] = []
    if (!root) return nodes
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT, {
      acceptNode(node) {
        if (node instanceof Element) {
          if (skipTags.has(node.tagName) || node.hasAttribute('data-junmd-ui')) {
            return NodeFilter.FILTER_REJECT
          }
          return NodeFilter.FILTER_SKIP
        }
        return node.textContent ? NodeFilter.FILTER_ACCEPT : NodeFilter.FILTER_REJECT
      },
    })
    let cur: Node | null
    while ((cur = walker.nextNode())) nodes.push(cur as Text)
    return nodes
  }

  function buildIndex() {
    const nodes = visibleTextNodes()
    const offsets: number[] = []
    let plain = ''
    for (const n of nodes) {
      offsets.push(plain.length)
      plain += n.data
    }
    const offset = (targetNode: Node, targetOffset: number) => {
      if (targetNode instanceof Text) {
        const idx = nodes.indexOf(targetNode)
        if (idx >= 0) return offsets[idx] + targetOffset
      }
      const r = document.createRange()
      r.selectNodeContents(document.body || document.documentElement)
      r.setEnd(targetNode, targetOffset)
      return r.toString().length
    }
    return { nodes, offsets, plain, offset }
  }

  function clearMarks() {
    const marks = [...document.querySelectorAll('mark.junmd-mark')]
    if (!marks.length) return
    const parents = new Set<Element>()
    for (const m of marks) {
      if (m.parentElement) parents.add(m.parentElement)
      m.replaceWith(...m.childNodes)
    }
    for (const p of parents) p.normalize()
  }

  function reportPositions() {
    const positions: Record<string, number> = {}
    for (const n of currentNotes) {
      const el = document.querySelector<HTMLElement>(`mark.junmd-mark[data-note="${CSS.escape(n.id)}"]`)
      if (el) {
        const rect = el.getBoundingClientRect()
        if (rect.width > 0 && rect.height > 0) positions[n.id] = rect.top + window.scrollY
      }
    }
    send({ type: 'positions', positions })
  }

  function applyNotes(notes: Mark[]) {
    currentNotes = notes
    mountedNoteIds = new Set()
    applying = true
    try {
      clearMarks()
      const active = notes.filter((n) => !n.imagesOnly && n.quote.trim())
      if (!active.length) {
        send({ type: 'positions', positions: {} })
        return
      }
      const { nodes, plain } = buildIndex()
      const working = active.map((n) => ({ ...n }))
      positionNotes(working, plain)
      const spans = working
        .filter((n) => n.at >= 0)
        .map((n, order) => ({ from: n.at, to: n.at + n.quote.length, n, order }))
        .sort((a, b) => a.from - b.from)

      let next = 0,
        pos = 0
      let stack: typeof spans = []
      for (const node of nodes) {
        const end = pos + node.length
        let fragment: DocumentFragment | undefined
        for (let at = pos; at < end;) {
          if (stack.length) stack = stack.filter((seg) => seg.to > at)
          while (next < spans.length && spans[next].from <= at) {
            stack.push(spans[next++])
            if (stack.length > 1) stack.sort((a, b) => a.order - b.order)
          }
          let until = Math.min(end, spans[next]?.from ?? end)
          for (const seg of stack) until = Math.min(until, seg.to)
          if (!stack.length && until === end && !fragment) break
          fragment ??= document.createDocumentFragment()
          let part: Node = document.createTextNode(node.data.slice(at - pos, until - pos))
          for (const seg of stack) {
            const tag = document.createElement('mark')
            tag.className = 'junmd-mark ' + seg.n.kind
            tag.dataset.note = seg.n.id
            tag.style.setProperty('--junmd-ink', seg.n.color)
            tag.append(part)
            part = tag
          }
          fragment.append(part)
          at = until
        }
        if (fragment) node.replaceWith(fragment)
        pos = end
      }
      const located = working.map((n) => ({ id: n.id, at: n.at }))
      for (const n of working) if (n.at >= 0) mountedNoteIds.add(n.id)
      send({ type: 'notesLocated', located })
      reportPositions()
    } finally {
      applying = false
    }
  }

  function scanOutline() {
    const headings = [...document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')]
    const items = headings
      .map((el, i) => ({
        level: Number(el.tagName[1]),
        from: i,
        title: (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim(),
        y: Math.round(el.getBoundingClientRect().top + window.scrollY),
      }))
      .filter((h) => h.title.length > 0)
    send({ type: 'outline', items })
  }

  function runFind(query: string, jumpDelta?: number) {
    const needle = query.trim()
    if (needle !== findQuery || jumpDelta === undefined) {
      findQuery = needle
      findIndex = 0
      findRanges = []
      if (needle) {
        const { nodes, offsets, plain } = buildIndex()
        for (const pos of matchOffsets(plain, needle)) {
          const end = pos + needle.length
          let lo = 0,
            hi = nodes.length - 1
          while (lo < hi) {
            const mid = (lo + hi) >>> 1
            if (offsets[mid] + nodes[mid].length <= pos) lo = mid + 1
            else hi = mid
          }
          for (let i = lo; i < nodes.length; i++) {
            const n = nodes[i]
            const ns = offsets[i]
            const ne = ns + n.length
            if (ns >= end) break
            if (ne <= pos) continue
            const r = document.createRange()
            r.setStart(n, Math.max(0, pos - ns))
            r.setEnd(n, Math.min(n.length, end - ns))
            findRanges.push(r)
          }
        }
      }
    } else if (findRanges.length && jumpDelta) {
      findIndex = (findIndex + jumpDelta + findRanges.length) % findRanges.length
    }

    const highlights = (CSS as unknown as { highlights?: Map<string, Highlight> }).highlights
    if (highlights) {
      if (!findRanges.length) {
        highlights.delete('junmd-find')
        highlights.delete('junmd-find-current')
      } else {
        const all = new Highlight()
        const cur = new Highlight()
        cur.priority = 1
        for (const [i, r] of findRanges.entries()) {
          all.add(r)
          if (i === findIndex) cur.add(r)
        }
        highlights.set('junmd-find', all)
        highlights.set('junmd-find-current', cur)
      }
    }
    const current = findRanges[findIndex]
    if (current) {
      const rect = current.getBoundingClientRect()
      if (rect.top < 24 || rect.bottom > window.innerHeight - 24) {
        window.scrollTo({ top: Math.max(0, window.scrollY + rect.top - window.innerHeight * 0.35) })
      }
    }
    send({ type: 'findResult', count: findRanges.length, index: findRanges.length ? findIndex : 0 })
  }

  function clearFind() {
    findQuery = ''
    findRanges = []
    findIndex = 0
    const highlights = (CSS as unknown as { highlights?: Map<string, Highlight> }).highlights
    highlights?.delete('junmd-find')
    highlights?.delete('junmd-find-current')
  }

  function flashNote(id: string) {
    const marks = [
      ...document.querySelectorAll<HTMLElement>(`mark.junmd-mark[data-note="${CSS.escape(id)}"]`),
    ]
    if (!marks.length) return
    marks[0].scrollIntoView({ block: 'center', behavior: 'auto' })
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches
    const ring = {
      outline: '2px solid #127469',
      outlineOffset: '2px',
      boxShadow: '0 0 0 6px color-mix(in srgb, #127469 20%, transparent)',
    }
    for (const el of marks) {
      el.animate(still ? [ring, ring] : [{}, ring, ring, {}], {
        duration: still ? 1200 : 600,
        iterations: still ? 1 : 2,
        easing: 'ease-in-out',
      })
    }
  }

  let selectionShown = false
  function hideSelection() {
    if (!selectionShown) return
    selectionShown = false
    send({ type: 'selectionEnded' })
  }
  // Selection events inside the frame do not bubble into the reader.
  document.addEventListener('selectionchange', () => {
    if (selectionShown && window.getSelection()?.isCollapsed !== false) hideSelection()
  })
  function sendSelection() {
    const activeEl = document.activeElement
    if (activeEl && activeEl.matches('input,textarea,select,[contenteditable=true]')) return hideSelection()
    const sel = window.getSelection()
    if (!sel || sel.isCollapsed || !sel.rangeCount) return hideSelection()
    const range = sel.getRangeAt(0)
    const idx = buildIndex()
    const at = idx.offset(range.startContainer, range.startOffset)
    const end = idx.offset(range.endContainer, range.endOffset)
    const quote = idx.plain.slice(at, Math.max(at, end))
    if (!quote.trim()) return hideSelection()
    selectionShown = true
    const rect = range.getBoundingClientRect()
    send({
      type: 'selection',
      quote,
      at,
      before: idx.plain.slice(Math.max(0, at - 40), at),
      after: idx.plain.slice(at + quote.length, at + quote.length + 40),
      rect: {
        left: rect.left,
        top: rect.top,
        right: rect.right,
        bottom: rect.bottom,
        width: rect.width,
        height: rect.height,
      },
    })
  }

  document.addEventListener('mouseup', () => {
    window.setTimeout(sendSelection, 10)
  })
  document.addEventListener('keyup', (e) => {
    if (e.shiftKey) window.setTimeout(sendSelection, 10)
  })

  document.addEventListener('contextmenu', (e) => {
    const link = (e.target as Element | null)?.closest<HTMLAnchorElement>('a[href]')
    if (!link || !/^https?:/i.test(link.href) || link.origin === location.origin) return
    e.preventDefault()
    send({ type: 'linkMenu', href: link.href, x: e.clientX, y: e.clientY })
  })

  document.addEventListener('click', (e) => {
    const target = e.target as Element | null
    if (!target) return
    const link = target.closest<HTMLAnchorElement>('a[href]')
    if (link) {
      const raw = link.getAttribute('href') || ''
      if (raw.startsWith('#')) {
        e.preventDefault()
        const id = decodeURIComponent(raw.slice(1))
        const dest = document.getElementById(id) || document.querySelector(`[name="${CSS.escape(id)}"]`)
        dest?.scrollIntoView({ behavior: 'auto' })
        return
      }
      if (/^https?:/i.test(link.href)) {
        e.preventDefault()
        send({
          type: 'link',
          href: link.href,
          rawHref: raw,
          external: !link.href.startsWith(location.origin + '/'),
        })
        return
      }
    }
    const mark = target.closest<HTMLElement>('mark.junmd-mark[data-note]')
    if (mark && window.getSelection()?.isCollapsed) {
      const rect = mark.getBoundingClientRect()
      send({
        type: 'openNote',
        id: mark.dataset.note,
        rect: {
          left: rect.left,
          top: rect.top,
          right: rect.right,
          bottom: rect.bottom,
          width: rect.width,
          height: rect.height,
        },
      })
    }
  })

  document.addEventListener('pointerover', (e) => {
    const mark = (e.target as Element | null)?.closest<HTMLElement>('mark.junmd-mark[data-note]')
    if (mark?.dataset.note) send({ type: 'hoverNote', id: mark.dataset.note })
  })
  document.addEventListener('pointerout', (e) => {
    const mark = (e.target as Element | null)?.closest<HTMLElement>('mark.junmd-mark[data-note]')
    if (mark?.dataset.note) send({ type: 'hoverNote', id: '' })
  })

  document.addEventListener(
    'wheel',
    (e) => {
      if (!e.ctrlKey) return
      e.preventDefault()
      send({ type: 'wheelZoom', delta: e.deltaY })
    },
    { passive: false },
  )

  document.addEventListener('keydown', (e) => {
    const k = e.key.toLowerCase()
    const isInput = (e.target as Element | null)?.matches('input,textarea,select,[contenteditable=true]')
    if (
      (e.ctrlKey &&
        !e.altKey &&
        (k === 'f' || k === 'w' || k === 'l' || k === ',' || k === '1' || k === 'p' || k === 'n')) ||
      k === 'f11' ||
      (k === 'escape' && !isInput) ||
      (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight'))
    ) {
      if (
        k === 'f' ||
        k === 'w' ||
        k === 'l' ||
        k === ',' ||
        k === 'p' ||
        k === 'f11' ||
        (e.shiftKey && (k === '1' || k === 'n'))
      ) {
        e.preventDefault()
      }
      send({
        type: 'shortcut',
        key: e.key,
        code: e.code,
        ctrlKey: e.ctrlKey,
        shiftKey: e.shiftKey,
        altKey: e.altKey,
      })
    }
  })

  window.addEventListener(
    'scroll',
    () => {
      clearTimeout(scrollTimer)
      scrollTimer = window.setTimeout(() => {
        const max = Math.max(1, document.documentElement.scrollHeight - window.innerHeight)
        send({ type: 'scroll', y: window.scrollY, ratio: window.scrollY / max })
      }, 120)
    },
    { passive: true },
  )

  const observer = new MutationObserver((records) => {
    if (applying) return
    const relevant = records.some((r) => {
      const target = r.target instanceof Element ? r.target : r.target.parentElement
      if (target?.closest('[data-junmd-ui]')) return false
      if (r.type === 'childList') {
        const changed = [...r.addedNodes, ...r.removedNodes]
        return changed.some((n) => !(n instanceof Element && n.classList.contains('junmd-mark')))
      }
      return true
    })
    if (!relevant) return
    clearTimeout(mutationTimer)
    mutationTimer = window.setTimeout(() => {
      const mountedLost = [...mountedNoteIds].some(
        (id) => !document.querySelector(`mark.junmd-mark[data-note="${CSS.escape(id)}"]`),
      )
      if (mountedLost) applyNotes(currentNotes)
      scanOutline()
    }, 180)
  })

  window.addEventListener('message', (e) => {
    if (e.origin !== parentOrigin || e.source !== window.parent) return
    const data = e.data
    if (!data || data.__junmd !== token) return
    switch (data.type) {
      case 'applyNotes':
        applyNotes(Array.isArray(data.notes) ? data.notes : [])
        break
      case 'clearSelection':
        window.getSelection()?.removeAllRanges()
        break
      case 'find':
        runFind(String(data.query || ''), data.delta)
        break
      case 'clearFind':
        clearFind()
        break
      case 'scrollTo':
        window.scrollTo({ top: Number(data.y) || 0, behavior: 'auto' })
        break
      case 'scrollHeading': {
        const el = document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')[Number(data.index)]
        el?.scrollIntoView({ behavior: 'auto', block: 'start' })
        break
      }
      case 'scrollHeadingText': {
        const want = String(data.title || '')
          .trim()
          .toLowerCase()
        const el = [...document.querySelectorAll<HTMLElement>('h1,h2,h3,h4,h5,h6')].find(
          (h) => (h.innerText || h.textContent || '').trim().toLowerCase() === want,
        )
        el?.scrollIntoView({ behavior: 'auto', block: 'start' })
        break
      }
      case 'flashNote':
        flashNote(String(data.id || ''))
        break
      case 'hoverNote': {
        document.querySelectorAll('mark.junmd-mark[data-junmd-linked]').forEach((el) => {
          el.removeAttribute('data-junmd-linked')
        })
        if (data.id) {
          document
            .querySelectorAll(`mark.junmd-mark[data-note="${CSS.escape(String(data.id))}"]`)
            .forEach((el) => el.setAttribute('data-junmd-linked', '1'))
        }
        break
      }
      case 'zoom':
        currentZoom = Number(data.value) || 1
        ;(document.documentElement.style as unknown as { zoom: string }).zoom =
          currentZoom === 1 ? '' : String(currentZoom)
        break
      case 'darkFilter':
        darkFilter = !!data.value
        if (darkFilter) document.documentElement.dataset.junmdDark = '1'
        else delete document.documentElement.dataset.junmdDark
        break
      case 'themeTint': {
        const tint = typeof data.value === 'string' ? data.value : ''
        if (tint === 'warm' || tint === 'paper' || tint === 'mint')
          document.documentElement.dataset.junmdTint = tint
        else delete document.documentElement.dataset.junmdTint
        break
      }
    }
  })

  const start = () => {
    if (document.body) {
      observer.observe(document.body, { childList: true, subtree: true, characterData: true })
    }
    scanOutline()
    send({ type: 'ready', title: document.title || '' })
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true })
  else start()
}
