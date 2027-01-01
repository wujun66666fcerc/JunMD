import { useDocumentFind } from './documentFind'
import { rememberReading } from './cloudSession'
const LanguagePicker = lazy(() => import('./languagePicker').then((m) => ({ default: m.LanguagePicker })))
import { InternalLink } from './internalLinks'
import { headingIndex } from './headingIndex'
import { formulaRange, liveScope, sourceScope } from './selectionScope'
import {
  pasteDiagramLine,
  eraseEmptyFence,
  fenceBody,
  fenceHeader,
  pasteInFence,
  setLanguage,
} from './codeLanguage'
import { formatCode, formatRange } from './codeBlock'
import { resizeDrag, trimResizeEnd } from './resizeDrag'
import { zoomKey, zoomDrag, restoreZoom } from './codeZoom'
import {
  ClipboardPaste,
  Code,
  Link2,
  Maximize2,
  Minimize2,
  Sigma,
  MoreHorizontal,
  TriangleAlert,
  X,
} from 'lucide-react'
import React, { Suspense, lazy, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { flushSync } from 'react-dom'
import { copyText, dropped, host, pasteInto } from './bridge'
import { Btn, Modal, resizeLayout, usePopupPosition, Welcome } from './common'
import { OutlineButton, useOutline, type OutlineHeading } from './outline'
import { BrowserPane } from './browserPane'
const PdfReader = lazy(() => import('./pdfReader').then((m) => ({ default: m.PdfReader })))
const HtmlReader = lazy(() => import('./htmlReader').then((m) => ({ default: m.HtmlReader })))
import {
  copyImage,
  follow,
  fromRaw,
  importImage,
  light,
  fileLink,
  lookup,
  paste,
  textIndex,
  mixedSelection,
  rawOffset,
  transfer,
} from './content'
import { Library, fileMenu } from './library'
import { DocumentTitle } from './documentTitle'
import { Block, diagrams, imageSources, liveParser, retryPhoto } from './markdown'
import {
  RenderedBlocks,
  SourceMirror,
  markActiveGroup,
  rememberTableScroll,
  usePaperLayout,
} from './documentBlocks'
import { image, imgUrl, supported, Pane, panes, web, webpage } from './model'
import { annotate, useNotes } from './notes'
import { MarginNotes } from './marginNotes'
import {
  actions,
  active,
  ask,
  change,
  cancelOpen,
  close,
  dirty,
  docs,
  edit,
  emit,
  files,
  folder,
  hide,
  history,
  type Insertion,
  type Pasted,
  trackInsertion,
  Jump,
  menu,
  meta,
  mode,
  push,
  relink,
  s,
  save,
  schedule,
  select,
  toast,
  toggleMaximizePane,
  ui,
  warn,
} from './store'

import { AutoPairs, pairKey } from './pairInput'
import {
  align,
  Rail,
  showLine,
  holdSourceSelection,
  hitSource,
  passage,
  projectedGlyph,
  documentLayout,
} from './scroll'
import { pictureDestination, pictureSpan } from './sourceMap'
import { adjacentCaret, atLine } from './mediaMove'
import { mappedOffset, mappedSelection } from './textEdits'
import { dragMedia, mediaItem } from './mediaDrag'
import { excessivePadding, guardCell, tableEdit, tableCommands, tableGap, type Command } from './table'
import { ObjectCopy, objectText, copyFeedback } from './objectCopy'
import {
  blankOffset,
  objectEdge,
  readAnchor,
  livePoint,
  readingOffset,
  readingLine,
  tallFormulaPoint,
  lineScroll,
} from './landing'
import { Insert, blockTemplates, type BlockKind } from './insert'
import { TableTools } from './tableTools'
import { holdColumns, continuingCell } from './tableProjection'
import {
  runLength,
  runOffset,
  paperBlocks,
  pointAt,
  setLiveRange,
  selected,
  selectedBlockEdge,
  cellAt,
  cellIndex,
  elementOf,
  expose,
} from './cursor'
import {
  useLive,
  cellInput,
  projectReading,
  projectTyping,
  flushProjection,
  insertAtEdge,
  nestedCodeInput,
} from './live'
import {
  expandBlockPrefix,
  format,
  linkEdit,
  insertFence,
  listCut,
  listEnter,
  quoteEnter,
  containerBlock,
  containerPaste,
  listErase,
  listDraft,
  listPictures,
  separateParagraph,
  listEdit,
  type Edit,
} from './writing'
import { indentLines, styleLines } from './lineCommands'
import { hint, resolveKey, bindings, type Action } from './shortcuts'
type Items = Parameters<typeof menu>[2]

export function PaneView({ p }: { p: Pane }) {
  const m = meta(p.doc),
    d = docs[p.doc],
    multi = panes(s.layout).length > 1
  const isPdf = d?.kind === 'pdf',
    isHtml = d?.kind === 'html',
    isBrowser = !!p.browser
  const [customOutline, setCustomOutline] = useState<OutlineHeading[] | undefined>(undefined)
  useEffect(() => {
    setCustomOutline(undefined)
  }, [p.doc, d?.kind])
  const [hljsTick, setHljsTick] = useState(0)
  useEffect(() => {
    const onLoaded = () => setHljsTick((n) => n + 1)
    window.addEventListener('junmd-hljs-loaded', onLoaded)
    return () => window.removeEventListener('junmd-hljs-loaded', onLoaded)
  }, [])
  const live = !!d && d.kind === 'md' && p.mode === 'edit' && !s.prefs.compareSource && !d.missing
  // A read-only view can update on every keystroke in another pane.
  const parseDocument = useMemo(() => liveParser(p.doc, live), [live, p.doc, m?.path, d?.heldImages, hljsTick])
  const blocks = useMemo(
    () => (d?.kind === 'md' ? parseDocument(d.text || '') : []),
    [parseDocument, d?.kind, d?.text, hljsTick],
  )
  const { paneRef, notify, showOutline, toggleOutline, outline } = useOutline(
    p,
    blocks,
    multi,
    !!m && !!d && !isBrowser && !d.missing,
    isPdf || isHtml ? (customOutline ?? []) : undefined,
  )
  const setOffset = React.useCallback((n: number) => notify.current?.(n), [notify])
  const titled = multi && !ui.focus
  const lib = !multi && !s.outer && s.library && !ui.focus ? <Library /> : null
  const side = (side: 'left' | 'right') => (
    <>
      {side === 'left' && p.side === side && outline}
      {s.side === side && lib}
      {side === 'right' && p.side === side && outline}
    </>
  )
  const isMax = ui.maximizedPane === p.id
  return (
    <div
      className={'pane ' + (s.active === p.id ? 'active ' : '') + (titled ? 'titled' : '')}
      ref={paneRef}
      data-pane={p.id}
      onMouseDownCapture={(e) => {
        if (!(e.target as Element).closest('.library,.closePane')) select(p)
      }}
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={async (e) => {
        e.preventDefault()
        e.stopPropagation()
        const paths = await dropped(e.dataTransfer)
        if (paths.length) files(paths, p)
      }}
    >
      {side('left')}
      <div className="center">
        {titled && (
          <header className="paneTitle" onContextMenu={(e) => e.preventDefault()}>
            <DocumentTitle p={p} position="tab" />
            {m && !isBrowser && !d?.missing && <OutlineButton p={p} open={showOutline} />}
            {m && !isBrowser && (
              <Btn
                popup
                label="分区菜单"
                onClick={(e) => {
                  select(p)
                  fileMenu(p, e.clientX, e.clientY, e.currentTarget)
                }}
              >
                <MoreHorizontal />
              </Btn>
            )}
            <Btn
              label={isMax ? '还原分栏' : '最大化此分区'}
              on={isMax}
              onClick={() => toggleMaximizePane(p.id)}
            >
              {isMax ? <Minimize2 /> : <Maximize2 />}
            </Btn>
            <Btn
              cls="closePane"
              label="关闭分区"
              onMouseDown={(e) => {
                if (s.active !== p.id) e.preventDefault()
              }}
              onClick={() => close(p)}
            >
              <X />
            </Btn>
          </header>
        )}
        {isBrowser ? (
          <BrowserPane p={p} />
        ) : !m || !d ? (
          <Welcome p={p} />
        ) : isPdf ? (
          <Suspense fallback={null}>
            <PdfReader
              key={p.doc}
              p={p}
              setOffset={setOffset}
              setOutlineItems={setCustomOutline}
              toggleOutline={toggleOutline}
            />
          </Suspense>
        ) : isHtml ? (
          <Suspense fallback={null}>
            <HtmlReader
              key={p.doc}
              p={p}
              setOffset={setOffset}
              setOutlineItems={setCustomOutline}
              toggleOutline={toggleOutline}
            />
          </Suspense>
        ) : (
          <Reader key={p.doc} p={p} blocks={blocks} toggleOutline={toggleOutline} setOffset={setOffset} />
        )}
      </div>
      {side('right')}
    </div>
  )
}
function WordCountPop({
  anchor,
  popRef,
  count,
  stats,
}: {
  anchor: HTMLButtonElement | null
  popRef: React.RefObject<HTMLDivElement | null>
  count: string
  stats: {
    charsAll: number
    charsNoSpace: number
    paragraphs: number
    readMin: number
    line: number
    col: number
    showPos: boolean
  }
}) {
  usePopupPosition(
    popRef,
    (el) => {
      const box = anchor!.getBoundingClientRect()
      return { x: box.right - el.offsetWidth, y: box.top - el.offsetHeight - 6 }
    },
    anchor,
  )
  return (
    <div className="pop wordCountPop" ref={popRef} role="dialog" aria-label="文档统计">
      <div>
        <span>总字数</span>
        <b>{count}</b>
      </div>
      <div>
        <span>字符（含空格）</span>
        <b>{stats.charsAll.toLocaleString('zh-CN')}</b>
      </div>
      <div>
        <span>字符（不含空格）</span>
        <b>{stats.charsNoSpace.toLocaleString('zh-CN')}</b>
      </div>
      <div>
        <span>段落 / 区块</span>
        <b>{stats.paragraphs.toLocaleString('zh-CN')}</b>
      </div>
      <div>
        <span>预计阅读</span>
        <b>约 {stats.readMin} 分钟</b>
      </div>
      {stats.showPos && (
        <div>
          <span>源码位置</span>
          <b>
            第 {stats.line} 行，第 {stats.col} 列
          </b>
        </div>
      )}
    </div>
  )
}
function WordCount({ blocks, text, mode: viewMode }: { blocks: Block[]; text: string; mode: string }) {
  const [open, setOpen] = useState(false)
  const [selectedWords, setSelectedWords] = useState(0)
  const total = useMemo(() => blocks.reduce((sum, b) => sum + b.words, 0), [blocks])
  const count = total.toLocaleString('zh-CN')
  const btnRef = useRef<HTMLButtonElement>(null)
  const popRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let raf = 0
    const update = () => {
      raf = 0
      const raw = getSelection()?.toString() ?? ''
      if (!raw.trim()) {
        setSelectedWords(0)
        return
      }
      const cjk = (raw.match(/[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu) ?? []).length
      const latin = (raw.match(/[A-Za-z0-9]+(?:'[A-Za-z0-9]+)*/g) ?? []).length
      setSelectedWords(cjk + latin || raw.trim().length)
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    document.addEventListener('selectionchange', schedule)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('selectionchange', schedule)
    }
  }, [])
  useEffect(() => {
    if (!open) return
    const close = (e: MouseEvent) => {
      if (!popRef.current?.contains(e.target as Node) && !(e.target as Element).closest('.wordCount'))
        setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', close)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', close)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])
  const stats = useMemo(() => {
    if (!open) return null
    const charsAll = text.length
    const charsNoSpace = text.replace(/\s+/g, '').length
    const paragraphs = blocks.filter((b) => b.type !== 'empty' && b.type !== 'hr').length
    const readMin = Math.max(1, Math.ceil(total / 350))
    let line = 1
    let col = 1
    const el = document.activeElement
    if (el instanceof HTMLTextAreaElement && el.classList.contains('writer')) {
      const before = el.value.slice(0, el.selectionStart)
      const lines = before.split('\n')
      line = lines.length
      col = (lines.at(-1)?.length ?? 0) + 1
    }
    return { charsAll, charsNoSpace, paragraphs, readMin, line, col, showPos: viewMode !== 'read' }
  }, [open, text, blocks, total, viewMode])
  const label = selectedWords ? `已选 ${selectedWords.toLocaleString('zh-CN')} / ${count} 字` : `${count} 字`
  return (
    <div className="wordCountWrap">
      <button
        ref={btnRef}
        type="button"
        className="wordCount"
        aria-expanded={open}
        aria-label={selectedWords ? label : '总字数 ' + count + ' 字'}
        onClick={() => setOpen((v) => !v)}
      >
        {label}
      </button>
      {open && stats && btnRef.current && (
        <WordCountPop anchor={btnRef.current} popRef={popRef} count={count} stats={stats} />
      )}
    </div>
  )
}
function Reader({
  p,
  blocks,
  setOffset,
  toggleOutline,
}: {
  p: Pane
  blocks: Block[]
  setOffset: (n: number) => void
  toggleOutline: (keyboard: boolean) => void
}) {
  const d = docs[p.doc],
    m = meta(p.doc),
    isEdit = p.mode === 'edit' || p.mode === 'raw',
    raw = p.mode === 'raw',
    live = isEdit && !raw && !s.prefs.compareSource && !d.missing
  const scroll = useRef<HTMLDivElement>(null),
    paper = useRef<HTMLDivElement>(null),
    input = useRef<HTMLTextAreaElement>(null)
  const sourceView = useRef<HTMLDivElement>(null)
  const releaseLine = useRef<(() => void) | null>(null)
  const sync = useRef(new WeakMap<HTMLElement, number>())
  const scrollLeader = useRef<HTMLElement | null>(null)
  const columnWidth = useRef(0)
  function rewrapping() {
    return !!sourceView.current && !!scroll.current && scroll.current.clientWidth !== columnWidth.current
  }
  usePaperLayout(
    paper,
    raw || d.missing ? 0 : blocks.length,
    s.prefs,
    p.doc,
    !d.missing && !raw && blocks.length >= 240,
    live,
    blocks,
  )
  // A blank-area double click has no reading row to preserve. Reveal the
  // insertion point instead of restoring the old scroll offset after mounting.
  const targetSpot = useRef<
    | 'end'
    | {
        at: number
        y: number
        line?: ReturnType<typeof readingLine>
        lineY?: number
        sourceY?: number
        row?: number
        anchor?: ReturnType<typeof readAnchor>
      }
    | null
  >(null)
  type EditorRange = {
    at: number
    end: number
    backward?: boolean
    afterBlock?: boolean
    outside?: boolean
    rowY?: number
  }
  const caret = useRef<
    (EditorRange & { moved?: boolean; background?: boolean; previewDiagram?: boolean }) | null
  >(null)
  const [revision, refresh] = useState({ index: -1, generation: 0 })
  const [linkTarget, setLinkTarget] = useState<{
    from: number
    to: number
    text: string
    inCell: boolean
  } | null>(null)
  const [editLink, setEditLink] = useState<{
    from: number
    to: number
    text: string
    label: string
    href: string
    isWiki: boolean
    titleAttr: string
  } | null>(null)
  const [slash, setSlash] = useState<{ at: number; query: string } | null>(null)
  useEffect(() => {
    if (!live || s.active !== p.id) {
      setSlash(null)
      return
    }
    const sync = () => {
      if (composing.current || !paper.current || document.activeElement !== paper.current) {
        setSlash(null)
        return
      }
      const r = selected(paper.current)
      if (!r || !r.collapsed) {
        setSlash(null)
        return
      }
      const node = elementOf(r.startContainer)
      if (node?.closest('.codebox,.mdBlock,.expression,.mdLiteral,td,th')) {
        setSlash(null)
        return
      }
      const [at] = range()
      const lineStart = d.text.lastIndexOf('\n', at - 1) + 1
      const before = d.text.slice(lineStart, at)
      const mSlash = /^\/([^\s/]{0,20})$/.exec(before)
      if (!mSlash) {
        setSlash(null)
        return
      }
      const lineEnd = d.text.indexOf('\n', at)
      const after = d.text.slice(at, lineEnd < 0 ? d.text.length : lineEnd)
      if (after.trim()) {
        setSlash(null)
        return
      }
      setSlash((prev) =>
        prev && prev.at === lineStart && prev.query === mSlash[1]
          ? prev
          : { at: lineStart, query: mSlash[1] },
      )
    }
    document.addEventListener('selectionchange', sync)
    return () => document.removeEventListener('selectionchange', sync)
  }, [live, s.active, p.id, d.text])
  const [picker, showPicker] = useState<{
    anchor: HTMLElement
    start: number
    lang: string
    text: string
    mode: string
  } | null>(null)
  useLayoutEffect(() => {
    if (
      picker &&
      (picker.text !== d.text || picker.mode !== p.mode || !picker.anchor.isConnected || s.active !== p.id)
    )
      showPicker(null)
  }, [picker, d.text, p.mode, s.active, live, revision, s.prefs.theme])
  const [ratio, setRatio] = useState(0.48)
  const [find, setFind] = useState(false)
  const [flash, setFlash] = useState<{ word: string; offset: number }>(),
    [photo, setPhoto] = useState<HTMLElement | null>(null)
  useLayoutEffect(() => setFlash(undefined), [p.mode, d.text])
  const restoring = useRef(false),
    composing = useRef(false)
  const refreshed = useRef<{ pin?: { at: number; y: number } } | null>(null)
  // Distinguish the position applied by the browser from the requested
  // bookmark. A short, still loading page can temporarily clamp it to zero.
  const applied = useRef<{ spot: Pane['spot']; y: number } | null>(null)
  function restoredHere(view: HTMLElement) {
    return applied.current?.spot === p.spot && applied.current.y === view.scrollTop
  }
  const [cell, setCell] = useState<HTMLTableCellElement | null>(null)
  const editingTable = live && cell?.closest('table')
  useLayoutEffect(() => {
    if (!editingTable) return
    holdColumns(editingTable)
    // Pin reading columns once for this editing session. Releasing
    // them after every pause forces a second layout on the next key.
    if (p.id !== s.active || !editingTable.classList.contains('editingTable')) return
    const at = Number(editingTable.closest('section')?.dataset.from)
    const release = panes(s.layout)
      .filter((other) => other !== p && other.doc === p.doc && other.mode === 'read')
      .map((other) => actions[other.id]?.holdTable(at))
    return () => release.forEach((resume) => resume?.())
  }, [editingTable, s.active])
  const [preedit, setPreedit] = useState<string | null>(null)
  type SourceSelection = { at: number; end: number; direction: HTMLTextAreaElement['selectionDirection'] }
  const sourceStart = useRef<
    (SourceSelection & { text: string; release: ReturnType<typeof holdSourceSelection> }) | null
  >(null)
  const beforeInput = useRef<(SourceSelection & { kind: string }) | null>(null)
  function sourceSelection(el: HTMLTextAreaElement): SourceSelection {
    return { at: el.selectionStart, end: el.selectionEnd, direction: el.selectionDirection }
  }
  const horizontal = useRef<number | null>(null)
  const lastSelection = useRef<EditorRange | null>(null)
  function backwardSelection() {
    if (input.current) return input.current.selectionDirection === 'backward'
    const sel = getSelection()
    const r = paper.current && selected(paper.current)
    return r
      ? !r.collapsed && sel?.anchorNode === r.endContainer && sel.anchorOffset === r.endOffset
      : !!lastSelection.current?.backward
  }
  const notes = useNotes(
    p,
    paper,
    blocks,
    () => setPhoto(null),
    live ? toggleStyle : undefined,
    live ? insertLink : undefined,
  )
  const [pairs] = useState(() => new AutoPairs())
  function tryPair(at: number, key: string | null, composed = false) {
    const block = !live && blocks.findLast((b) => b.from <= at)
    const literal = live
      ? !!elementOf(getSelection()?.focusNode ?? null)?.closest('.codebox,.mdLiteral,.mdBlock,td,th')
      : !!block && block.to >= at && ['fence', 'code_block', 'math', 'table_open'].includes(block.type)
    return pairs.input(d, at, key, literal, commit, (next) => {
      // A committed IME closer is already in the native buffer. The live
      // projection is about to remount, so restore its caret after refresh.
      if (composed && live) caret.current = { at: next, end: next }
      else {
        if (composed && input.current) input.current.value = d.text
        begin(next)
      }
    })
  }
  function pairComposition(from: number, to: number, data: string) {
    return from === to && !!pairKey(data) && tryPair(from, data, true)
  }
  const onPairBeforeInput = useEffectEvent((event: Event) => {
    const el = live ? paper.current : input.current
    const e = event as InputEvent
    if (e.defaultPrevented || !e.cancelable || composing.current || e.isComposing || e.target !== el) return
    const back = e.inputType === 'deleteContentBackward'
    if (back && !pairs.hasActive()) return
    if (!back && (e.inputType !== 'insertText' || !pairKey(e.data))) return
    // Pair skipping may move the selection without changing any text.
    if (!back || !continuingCell()) flushProjection()
    const [from, to] = range()
    if (from === to && tryPair(from, back ? null : e.data)) e.preventDefault()
  })
  useLayoutEffect(() => {
    const el = live ? paper.current : input.current
    if (!el || (!s.prefs.pairBrackets && !s.prefs.pairMarkdown)) return
    el.addEventListener('beforeinput', onPairBeforeInput, true)
    return () => el.removeEventListener('beforeinput', onPairBeforeInput, true)
  }, [live, p.mode, p.doc, d.missing, s.prefs.pairBrackets, s.prefs.pairMarkdown])
  useLayoutEffect(() => () => pairs.clear(), [live, p.mode, d, s.prefs.pairBrackets, s.prefs.pairMarkdown])
  useLayoutEffect(
    () => restoreZoom(section, m.codeZoom, m.formulaZoom, m.codeSize),
    [blocks, p.mode, live, revision, s.prefs.theme, m.codeZoom, m.formulaZoom, m.codeSize],
  )
  function project(op: Edit, composed = false, rowY?: number) {
    return !!(
      live &&
      !find &&
      !flash &&
      !d.exit &&
      !photo &&
      !composing.current &&
      paper.current &&
      projectTyping(paper.current, d.text, op, composed, rowY)
    )
  }
  useLive(live, paper, {
    doc: d,
    block: (node) => blocks[Number(elementOf(node)?.closest('section')?.dataset.block)],
    offsets: range,
    backwardSelection,
    pairComposition,
    commitComposition: (op) => {
      if (pairKey(op.text) || !project(op, true)) return false
      commit(op, false, undefined, true)
      return true
    },
    commit,
    begin,
    restoreSelection: () => {
      if (!live || !paper.current || composing.current) return
      const prior = lastSelection.current ?? { at: p.spot.offset, end: p.spot.offset }
      caret.current = prior
      applyCaret(false)
    },
    setCell,
    table: operate,
    composing,
    refresh: (at, end, index, backward) => {
      caret.current = { at, end, backward }
      refresh((old) => ({ index, generation: old.generation + 1 }))
    },
  })
  const pasteQueue = useRef(Promise.resolve())
  const cutting = useRef(false)
  const searching = find && s.active === p.id
  function dismissFind() {
    setFind(false)
    setFlash(undefined)
  }
  function closeFind() {
    dismissFind()
    resumeEditor(true)
  }
  function resumeEditor(reveal = false) {
    if (s.active !== p.id || !isEdit) return
    if (input.current) {
      input.current.focus({ preventScroll: true })
      if (reveal) showLine(input.current, input.current.selectionStart, true)
    } else if (live && lastSelection.current) {
      caret.current = lastSelection.current
      applyCaret(reveal)
    }
  }
  // Sections stay in source and layout order. Avoid walking every paragraph on scroll.
  function blockTop(item: HTMLElement) {
    return item.offsetTop + (raw ? input.current!.parentElement!.offsetTop : item.parentElement!.offsetTop)
  }
  function nearest(value: number, byHeight = false) {
    let list = raw
      ? input.current?.parentElement?.querySelector('.mirror')?.children
      : paper.current && paperBlocks(paper.current)
    // A lookup inside an offscreen content-visibility group forces WebView
    // to lay it out. Search the outer boxes before touching actual sections.
    const groups = paper.current?.children
    if (!raw && byHeight && groups && groups.length > 2) {
      let start = 0,
        end = groups.length
      while (start + 1 < end) {
        const mid = (start + end) >>> 1
        if ((groups[mid] as HTMLElement).offsetTop <= value) start = mid
        else end = mid
      }
      list = groups[start].children
    }
    if (!list?.length) return
    let lo = 0,
      hi = list.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1,
        item = list[mid] as HTMLElement
      if ((byHeight ? blockTop(item) : Number(item.dataset.from || 0)) <= value) lo = mid + 1
      else hi = mid
    }
    return list[Math.max(0, lo - 1)] as HTMLElement
  }
  function section(at: number) {
    return nearest(at)
  }
  // Match the annotation effect below. A range can acquire new text nodes
  // even when the Markdown has not changed.
  const noteKeyOf = (list: typeof notes.visible) =>
    JSON.stringify(list.map((n) => [n.id, n.color, n.kind, n.at, n.quote, n.pictures, n.imagesOnly]))
  const noteKey = noteKeyOf(notes.visible)
  const layout = useMemo(
    () => documentLayout(blocks, d.text, raw, live),
    [blocks, d.text, raw, live, noteKey, p.mode, s.prefs.theme, revision],
  )
  const alignColumns = useEffectEvent((from: HTMLElement, to: HTMLElement) => align(from, to, layout))
  function pairedScroll(a: HTMLElement, b: HTMLElement) {
    // Both panes have already been positioned. Ignore only the matching
    // scroll events, so a subsequent wheel or drag can still lead.
    sync.current.set(a, a.scrollTop)
    sync.current.set(b, b.scrollTop)
  }
  function alignRestored(from: HTMLElement | null, to: HTMLElement | null) {
    if (!from || !to) return
    scrollLeader.current = from
    align(from, to, layout)
    pairedScroll(from, to)
  }
  function couple(view: HTMLDivElement) {
    const sc = scroll.current,
      source = sourceView.current
    if (!sc || !source || restoring.current || rewrapping()) return
    const expected = sync.current.get(view)
    sync.current.delete(view)
    if (expected === view.scrollTop) return
    scrollLeader.current = view
    const other = view === sc ? source : sc
    align(view, other, layout)
    sync.current.set(other, other.scrollTop)
  }
  const scrollIdleTimer = useRef(0)
  const scrollDirty = useRef(false)
  const outlineRaf = useRef(0)
  const pendingOutline = useRef<number | null>(null)
  useEffect(() => {
    return () => {
      clearTimeout(scrollIdleTimer.current)
      cancelAnimationFrame(outlineRaf.current)
    }
  }, [])
  function flushOutlineOffset(offset: number) {
    pendingOutline.current = offset
    if (!outlineRaf.current) {
      outlineRaf.current = requestAnimationFrame(() => {
        outlineRaf.current = 0
        if (pendingOutline.current !== null) {
          setOffset(pendingOutline.current)
          pendingOutline.current = null
        }
      })
    }
  }
  function capture(exact = true) {
    const pendingSave = exact && scrollDirty.current
    if (exact) scrollDirty.current = false
    if (exact && scrollIdleTimer.current) {
      clearTimeout(scrollIdleTimer.current)
      scrollIdleTimer.current = 0
    }
    const sc = scroll.current
    if (!sc || restoring.current || p.doc !== d.id || (!pendingSave && restoredHere(sc)) || rewrapping()) return
    applied.current = null
    const y = sc.scrollTop,
      ratio = y / Math.max(1, sc.scrollHeight - sc.clientHeight)
    // Two short source rows can fit inside the outline's 58px lookahead.
    // Keep a just-restored block until the user actually scrolls away.
    const previous = raw ? section(p.spot.offset) : undefined
    const n = previous && Math.abs(blockTop(previous) + p.spot.dy - y) < 1 ? previous : nearest(y + 58, true)
    p.spot = { y, ratio, offset: Number(n?.dataset.from || 0), dy: n ? y - blockTop(n) : 0 }
    if (exact && n && p.spot.dy > 0 && n.offsetHeight) {
      if (raw) p.spot.rawProgress = p.spot.dy / n.offsetHeight
      if (!isEdit && n.firstElementChild?.firstElementChild?.classList.contains('codebox'))
        p.spot.codeProgress = p.spot.dy / n.offsetHeight
      else if (!live && !raw && n.offsetHeight > 58) {
        const lineY =
          sourceView.current && n.offsetHeight > sc.clientHeight * 2
            ? sc.getBoundingClientRect().top + sc.clientHeight * 0.32
            : undefined
        p.spot.line = readingLine(sc, n, undefined, lineY, layout.lines)
      }
    }
    if (exact) {
      setOffset(p.spot.offset)
      schedule('scroll')
    } else {
      scrollDirty.current = true
      flushOutlineOffset(p.spot.offset)
      clearTimeout(scrollIdleTimer.current)
      scrollIdleTimer.current = window.setTimeout(() => {
        scrollIdleTimer.current = 0
        capture(true)
        rememberReading(p)
      }, 100)
    }
  }
  function restore() {
    const sc = scroll.current
    if (!sc) return
    if (targetSpot.current === 'end') {
      // The focused editor reveals its own caret. In comparison mode the
      // companion preview may be much taller than the source (e.g. images).
      if (sourceView.current) {
        sc.scrollTop = sc.scrollHeight
        sync.current.set(sc, sc.scrollTop)
      }
      return
    }
    const pin = targetSpot.current
    if (pin?.sourceY !== undefined && input.current) {
      showLine(input.current, pin.at, true, pin.sourceY)
      if (raw) return
    }
    if (pin?.sourceY !== undefined && !pin.line && !isEdit) {
      const item = section(pin.at)
      const block = item && blocks[Number(item.dataset.block)]
      const point = block && projectedGlyph(block, item, d.text, pin.at)
      const rect = point && point.getBoundingClientRect()
      if (point && rect?.height) {
        const line = readingLine(sc, item, point, rect.top + rect.height / 2)
        if (line) pin.line = { ...line, y: pin.sourceY }
      }
    }
    if (targetSpot.current && !raw) {
      const { at, y, row, lineY, line } = targetSpot.current
      const block = section(at)
      const glyph = block && line ? lineScroll(sc, block, line) : undefined
      if (glyph !== undefined) {
        sc.scrollTop = glyph
        sync.current.set(sc, sc.scrollTop)
        return
      }
      // A list is one section. Its preceding items can rewrap on entering
      // edit mode, so restoring its top can put the actual caret off screen.
      if (live && lineY !== undefined && paper.current) {
        const rect = selected(paper.current)?.getBoundingClientRect()
        if (rect?.height) {
          sc.scrollTop += rect.top + rect.height / 2 - lineY
          sync.current.set(sc, sc.scrollTop)
          return
        }
      }
      const item = (row !== undefined ? block?.querySelectorAll('tr')[row] : block) ?? block
      if (item) {
        sc.scrollTop += item.getBoundingClientRect().top - sc.getBoundingClientRect().top - y
        sync.current.set(sc, sc.scrollTop)
        return
      }
    }
    const spot = p.spot,
      n = section(spot.offset)
    // A previous layout (especially a 1.5.13 fixed-height code box) can
    // leave a bookmark in space no longer occupied by the current block.
    let dy = spot.dy
    if (n && !raw && spot.rawProgress !== undefined) dy = spot.rawProgress * n.offsetHeight
    if (n && raw && spot.codeProgress !== undefined) dy = spot.codeProgress * n.offsetHeight
    const code = !raw && n?.querySelector('.codebox')
    if (n && code) {
      if (!isEdit && spot.codeProgress !== undefined) dy = spot.codeProgress * n.offsetHeight
      else if (dy > n.offsetHeight) dy = Math.max(0, n.offsetHeight - sc.clientHeight * 0.65)
    }
    const line = !live && !raw && n && spot.line ? lineScroll(sc, n, spot.line) : undefined
    if (live && paper.current) {
      const sel = getSelection()
      if (sel?.focusNode && paper.current.contains(sel.focusNode)) {
        markActiveGroup(paper.current, sel.focusNode)
      }
    }
    const target = spot.y === 0 ? 0 : (line ?? (n ? blockTop(n) + dy : spot.y))
    sc.scrollTop = target
    // Keep the requested section through *all* intermediate layouts, even
    // when a placeholder and the paragraphs below it already fill the view.
    // Code and source conversions need a fresh bookmark after migration.
    applied.current =
      !isEdit && !code && spot.y > 0 && spot.rawProgress === undefined ? { spot, y: sc.scrollTop } : null
    setOffset(spot.offset)
  }
  function visiblePassage(preferred?: number) {
    const view = scroll.current
    if (!view || view.scrollTop <= 0 || targetSpot.current) return
    const item = nearest(view.scrollTop + view.clientHeight * 0.32, true)
    if (!item || item.offsetHeight < view.clientHeight * 2) return
    const block = blocks.findLast((b) => b.from <= Number(item.dataset.from))
    if (block) return passage(view, item, block, raw, d.text, preferred, live)
  }
  function finish(switchingToRead?: boolean) {
    if (switchingToRead !== undefined && !live) {
      const point = visiblePassage(!isEdit ? lastSelection.current?.at : undefined)
      if (point) targetSpot.current = point
    }
    // Ctrl+E has no click. Prefer the caret only while it is in view.
    if (switchingToRead && live && !targetSpot.current && scroll.current && paper.current) {
      const sc = scroll.current
      const box = sc.getBoundingClientRect()
      const hit = selected(paper.current)?.cloneRange()
      // A single selected cell may be many screens from the table's
      // start. Keep its visible focus even when leaving live editing.
      if (
        hit &&
        !hit.collapsed &&
        cellAt(hit.startContainer) &&
        cellAt(hit.startContainer) === cellAt(hit.endContainer)
      )
        hit.collapse(backwardSelection())
      const rect = hit?.collapsed && hit.getBoundingClientRect()
      const visible = rect && rect.height && rect.bottom > box.top && rect.top < box.bottom
      const item = visible
        ? elementOf(hit!.startContainer)?.closest('section')
        : nearest(sc.scrollTop + 58, true)
      const line =
        item && (visible ? readingLine(sc, item, hit, rect.top + rect.height / 2) : readingLine(sc, item))
      if (item && line)
        targetSpot.current = {
          at: Number(item.dataset.from),
          y: item.getBoundingClientRect().top - box.top,
          line,
        }
    }
    notes.cancelAttach()
    window.getSelection()?.removeAllRanges()
    caret.current = null
    setCell(null)
    setPhoto(null)
    notes.dismiss()
  }
  function showDiagram(frame: Element) {
    const edit = frame.querySelector<HTMLButtonElement>('[data-act="diagramEdit"]')
    if (!edit || !paper.current) return
    window.getSelection()?.removeAllRanges()
    expose(paper.current, null)
    edit.focus({ preventScroll: true })
    edit.scrollIntoView({ block: 'nearest' })
  }
  function editDiagram(frame: Element) {
    if (composing.current || d.missing || active() !== p) return
    const section = frame.closest('section')!
    const block = blocks[Number(section.dataset.block)]
    if (block?.type !== 'fence') return
    const body = fenceBody(d.text, block.from, block.to)
    const errorLine = Number(frame.querySelector<HTMLElement>('.diagram')?.dataset.errorLine)
    let at = body?.h.body ?? block.to
    for (let i = 1; body && i < errorLine; i++) {
      const next = d.text.indexOf('\n', at)
      if (next < 0 || next >= body.limit) break
      at = next + 1
    }
    if (!isEdit) {
      targetSpot.current = {
        at: block.from,
        y: section.getBoundingClientRect().top - scroll.current!.getBoundingClientRect().top,
      }
      mode(p, 'edit')
    }
    // Adjacent fences have no physical body line. Do not change the document
    // just to show the source. Put the caret at the end of the header.
    begin(body?.adjacent ? body.h.body - 1 : at)
  }
  function applyCaret(reveal = true) {
    const el = input.current
    // While a native dialog is open the editor is inert. Keep the requested
    // source range pending until the replacement editor can actually focus.
    if (ui.settings || composing.current || !caret.current) return
    const { backward, background } = caret.current
    if (live && paper.current) {
      const { moved, outside, previewDiagram, afterBlock, rowY } = caret.current
      let { at, end } = caret.current
      // Dropping or restoring an object is not a request to edit a
      // neighbouring equation. Use the first typing position after the
      // equation run (including the virtual stop at the end of the file).
      if (moved) {
        let i = blocks.findLastIndex((b) => b.from <= at)
        while (blocks[i]?.type === 'math' && at < blocks[i].to) {
          at = end = blocks[i++].to
        }
      }
      const a = section(at),
        b = section(end)
      if (!a || !b) return
      markActiveGroup(paper.current, a)
      caret.current = null
      lastSelection.current = { at, end, backward, afterBlock, outside }
      // Restoring a DOM selection would also focus the contenteditable.
      if (background) return
      const diagram = previewDiagram && a.querySelector('.diagramBlock')
      if (diagram) return showDiagram(diagram)
      const spot = targetSpot.current === 'end' ? null : targetSpot.current
      const append =
        (targetSpot.current === 'end' || ((afterBlock || moved) && at === d.text.length)) &&
        a.querySelector('.afterBlock [data-run]')?.firstChild
      const left = append
        ? { node: append, offset: 0 }
        : (livePoint(a, spot?.anchor) ?? pointAt(a, at, { moved, outside }))
      if (spot) spot.anchor = undefined
      const wide = elementOf(left.node)?.closest('.wide,.mdFence > [data-run]')
      if (wide && horizontal.current !== null) wide.scrollLeft = horizontal.current
      horizontal.current = null
      // Either endpoint of a restored selection can touch a hidden diagram or formula.
      const right = at === end ? left : pointAt(b, end, { outside })
      setLiveRange(
        paper.current,
        backward ? right : left,
        backward ? left : right,
        reveal && !spot,
        !!spot?.line,
        rowY,
      )
      setCell(cellAt(right.node) ?? null)
      return
    }
    if (!el) return
    const { at, end } = caret.current
    caret.current = null
    if (!background) el.focus({ preventScroll: true })
    el.setSelectionRange(at, end, backward ? 'backward' : 'forward')
    if (!background) showLine(el, backward ? at : end, reveal)
  }
  function begin(at: number, end = at, outside = false, afterBlock = false) {
    caret.current = { at, end, outside, afterBlock }
    window.getSelection()?.removeAllRanges()
    applyCaret()
  }
  function commit(op: Edit, merge = false, insertion?: Insertion, composed = false) {
    const original = op
    op = listEdit(d.text, blocks, op, d.exit, live)
    const current = live && paper.current ? selected(paper.current) : undefined
    const focus = elementOf(current?.startContainer ?? null)
    const target = focus?.closest<HTMLElement>('td[data-start],th[data-start]')
    const field = target?.dataset
    // A projected IME conversion already checked the preedit bounds.
    if (field && !composed)
      op = guardCell(d.text, { start: Number(field.start), limit: Number(field.limit) }, op)
    if (live && op.from === op.to && op.text && !op.separated) {
      const side = insertion ? insertion.edge : selectedBlockEdge(current)
      if (side && (insertion || range()[0] === op.from)) {
        const block = blocks.findLast((b) => b.from <= op.from)
        if (block?.objectLength && op.from === block.from + (side === 'after' ? block.objectLength : 0))
          op = insertAtEdge(op, side, block.type === 'code_block')
      }
    }
    const atTail = !!focus?.closest('.afterBlock')
    const tail =
      live &&
      op.from === d.text.length &&
      (insertion ? insertion.afterBlock && section(op.from)?.querySelector('.afterBlock') : atTail)
    if (live && op.text && !op.separated) {
      const at = op.from
      const underTable =
        /[\n \t]/.test(d.text[at - 1]) && tableGap(d.text, blocks[Number(section(at)?.dataset.block)], at)
      const needed = tail && !d.text.endsWith('\n') ? '\n\n' : '\n'
      if ((underTable || tail) && !op.text.startsWith(needed)) {
        const gap = op.text.startsWith('\n') ? '\n' : needed
        op = {
          ...op,
          text: gap + op.text,
          caret: op.caret === undefined ? undefined : op.caret + gap.length,
          end: op.end === undefined ? undefined : op.end + gap.length,
        }
      }
    }
    if (op.from === op.to && op.text && focus?.closest('.emptyFence') && op.from === range()[0]) {
      const prefix = focus.closest('.nestedCode')
        ? d.text.slice(d.text.lastIndexOf('\n', op.from - 1) + 1, op.from)
        : ''
      op = { ...op, caret: op.caret ?? op.from + op.text.length, text: op.text + '\n' + prefix }
    }
    const { from, to, text } = op
    let at = op.caret ?? from + text.length,
      end = op.end ?? at
    const keep = insertion && range()
    const backward = backwardSelection()
    const owner = document.activeElement
    const background =
      !!insertion && owner !== document.body && owner !== input.current && !paper.current?.contains(owner)
    if (keep && (keep[0] !== insertion.from || keep[1] !== insertion.to || (tail && !atTail))) {
      // The user can move back into the last cell during an image import
      // without changing the numeric offset. Keep that caret before the gap.
      const map = (x: number) =>
        x < from || (tail && x === from) ? x : Math.max(from, x + text.length - (to - from))
      at = map(keep[0])
      end = map(keep[1])
    }
    if (live && paper.current) {
      horizontal.current = focus?.closest('.wide,.mdFence > [data-run]')?.scrollLeft ?? null
    }
    const next = d.text.slice(0, from) + text + d.text.slice(to)
    if (next === d.text) {
      if (!background) begin(at, end)
      return at
    }
    if (photo) setPhoto(null)
    notes.dismiss()
    caret.current = {
      at,
      end,
      rowY:
        target && field && from >= Number(field.start) && to <= Number(field.limit) && !op.spans
          ? target.getBoundingClientRect().top
          : undefined,
      backward: !!keep && backward,
      background,
      previewDiagram: op.previewDiagram,
      outside: (!!insertion || (from < to && !text)) && !focus?.closest('.expression.expose'),
    }
    const start = op.undoCaret ?? from
    const prior = keep ?? (original.from !== original.to && !merge ? range() : undefined)
    const typing =
      merge && op === original && !text.includes('\n')
        ? { owner: paper, kind: text ? 'insert' : start > from ? 'backspace' : 'delete', start, end: at }
        : undefined
    const projected =
      op === original &&
      (composed ||
        !!(
          ((typing && (from === to || (text === '' && from < to))) ||
            (field && at === end && at === from + text.length)) &&
          !insertion &&
          project(op, false, caret.current.rowY)
        ))
    edit(d, next, {
      origin: p,
      spans: op === original ? op.spans : undefined,
      from,
      to,
      projected,
      typing,
      undoCaret: keep?.[0] ?? start,
      undoEnd:
        keep?.[1] ?? op.undoEnd ?? (prior?.[0] === start && prior[1] === original.to ? prior[1] : undefined),
      undoBackward: op.undoBackward ?? backward,
      undoAfterBlock: atTail,
      exit: op.exit,
      paragraphBreak: op.paragraphBreak,
      insertion,
    })
    return at
  }
  function write(from: number, to: number, str: string) {
    commit({ from, to, text: str })
  }
  function toggleStyle(mark: string) {
    const [a, b] = range()
    if (d.text.slice(a, b).includes('\n')) return toast('请在同一行内选择要设置格式的文字')
    commit(format(d.text, a, b, mark))
  }
  function insertLink() {
    if (composing.current) return
    const [from, to] = range()
    const selection = d.text.slice(from, to)
    if (/[\n\[\]]/.test(selection)) return toast('请选择同一行内的普通文字')
    let inCell = false
    if (live && paper.current) {
      const r = selected(paper.current)
      if (!r || elementOf(r.startContainer)?.closest('.codebox,.expression,a,code,.mdLiteral')) return
      const start = cellAt(r.startContainer)
      if (start !== cellAt(r.endContainer)) return toast('跨单元格修改请使用表格工具')
      inCell = !!start
    } else {
      const block = blocks.findLast((b) => b.from <= from)
      inCell =
        block?.type === 'table_open' && (from < block.to || (from === block.to && d.text[from - 1] !== '\n'))
      if (inCell && /(?<!\\)\|/.test(selection)) return toast('跨单元格修改请使用表格工具')
    }
    // The modal can take focus before the queued selectionchange event.
    if (live) rememberLiveRange(from, to)
    notes.dismiss()
    setLinkTarget({ from, to, text: d.text, inCell })
  }
  async function addBlock(kind: BlockKind, at: number | 'start', edge = false, replaceSlash = 0) {
    const [, , template, label, after] = blockTemplates[kind]
    let before: string = template
    if (replaceSlash > 0 && typeof at === 'number') {
      const body = before + label + after
      if (kind === 'image') {
        // Delete slash before async picker.
        commit({ from: at, to: at + replaceSlash, text: '' })
      } else {
        const start = at
        commit({
          from: at,
          to: at + replaceSlash,
          text: body,
          caret: start + before.length,
          end: start + before.length + label.length,
        })
        return
      }
    }
    if (kind === 'image') {
      const { id, text } = d
      const original = p.mode
      const valid = () =>
        active() === p &&
        p.doc === id &&
        docs[id] === d &&
        d.text === text &&
        !d.missing &&
        p.mode === original &&
        !composing.current
      try {
        const paths = await host<string[]>('choose', { many: true, images: true, path: folder(id) })
        if (!paths.length) return
        if (!paths.every(image)) return toast('请选择图片文件')
        if (!valid()) return toast('文档已变化，请重新选择插入位置')
        const pos = at === 'start' ? 0 : at
        const release = trackInsertion(d, { from: pos, to: pos })
        try {
          before = (await Promise.all(paths.map((path) => fileLink(path, id)))).join('\n')
        } finally {
          release()
        }
        if (!valid()) return toast('文档已变化，请重新选择插入位置')
      } catch (error) {
        return warn(error)
      }
    }
    const body = before + label + after
    const block = at === 'start' ? undefined : blocks.findLast((b) => b.from <= at)
    const outside = edge || (live && paper.current && selectedBlockEdge(selected(paper.current)))
    const below = at !== 'start' && !outside && block && block.type !== 'empty' && at < block.to
    const i = at === 'start' ? 0 : below ? block.to : at
    if (block?.type === 'fence' && !fenceBody(d.text, block.from, block.to)?.closed)
      return toast('请先补全代码块的结束标记，再插入新内容')
    if (!isEdit) mode(p, 'edit')
    const caret = before.length,
      end = caret + label.length
    if (!outside && at !== 'start') {
      // Three dashes immediately below quoted prose would turn that
      // prose into a setext heading. Stars have no underline meaning.
      const nested = containerBlock(d.text, block, at, kind === 'rule' ? '***\n' : body, caret, end)
      if (nested) return commit(nested)
    }
    if (kind === 'fence' || kind === 'mermaid') {
      // A fenced block interrupts a paragraph. Keep its original line ending
      // on the far side of the new block, including any authored blank rows.
      const start = below && d.text[i - 1] === '\n' ? i - 1 : i
      commit(insertFence(d.text, start, start, body, caret, end, d.paragraphBreak))
      return
    }
    const separate = (near: string, far: string) =>
      !near || (near === '\n' && far === '\n') ? '' : near === '\n' ? '\n' : '\n\n'
    const head = separate(d.text[i - 1], d.text[i - 2])
    const tail = body.endsWith('\n\n') ? '' : separate(d.text[i], d.text[i + 1])
    const start = i + head.length
    commit({
      from: i,
      to: i,
      text: head + body + tail,
      caret: start + caret,
      end: start + end,
      separated: true,
    })
  }
  function runCommand(id: Action) {
    const [from, to] = range()
    const block = blocks.findLast((b) => b.from <= from)
    const target = live && paper.current ? elementOf(selected(paper.current)?.startContainer ?? null) : null
    const cell = !!target?.closest('td,th')
    const literal =
      !!target?.closest('pre,.mdBlock,.mdLiteral') ||
      (!live && block && block.to > from && ['fence', 'code_block', 'math'].includes(block.type))
    // Ctrl+{ shares a physical key with the default ordered-list shortcut.
    // In a blank nested row, allow it to step back to the parent column.
    if (
      id === 'ordered' &&
      !s.shortcuts?.ordered &&
      s.shortcuts?.outdent === undefined &&
      !literal &&
      !cell &&
      from === to &&
      block?.items
    ) {
      const draft = listDraft(d.text, block, from)
      if (draft?.empty && draft.index + 1 < draft.stops.length) id = 'outdent'
    }
    if (id === 'indent' || id === 'outdent') {
      if (cell) return
      const op = indentLines(d.text, blocks, from, to, id === 'outdent', literal)
      if (op) commit(op)
      return
    }
    if (id === 'link') return insertLink()
    if (literal) return
    const marks: Partial<Record<Action, string>> = { italic: '*', bold: '**', inline: '`', strike: '~~' }
    if (marks[id]) return toggleStyle(marks[id]!)
    if (cell) return
    if (id === 'table') return addBlock('table', from)
    if (id === 'math' || id === 'fence') {
      if (from === to) return addBlock(id, from)
      const selectedText = d.text.slice(from, to)
      const math = id === 'math'
      let delimiter = '$$'
      if (!math) {
        let width = 3
        for (const match of selectedText.matchAll(/^ *~+/gm))
          width = Math.max(width, match[0].trim().length + 1)
        delimiter = '~'.repeat(width)
      }
      const head = delimiter + (math && !selectedText.includes('\n') ? '' : '\n')
      const body = head + selectedText + (head.endsWith('\n') ? '\n' : '') + delimiter
      if (!selectedText.includes('\n')) {
        const nested = containerBlock(
          d.text,
          block,
          from,
          body,
          head.length,
          head.length + selectedText.length,
          to,
        )
        if (nested) return commit(nested)
      }
      if (!math)
        return commit(insertFence(d.text, from, to, body, head.length, head.length + selectedText.length))
      const left = from && d.text[from - 1] !== '\n' ? '\n\n' : ''
      const right = to < d.text.length && d.text[to] !== '\n' ? '\n\n' : ''
      const start = from + left.length + head.length
      return commit({ from, to, text: left + body + right, caret: start, end: start + selectedText.length })
    }
    if (id !== 'palette') {
      const op = styleLines(d.text, from, to, id, blocks)
      if (op) commit(op)
    }
  }
  async function operate(target: HTMLTableCellElement, what: Command | string[][]) {
    const block = blocks[Number(target.closest('section')?.dataset.block)]
    if (!block || block.type !== 'table_open') return toast('嵌套表格请在源码中编辑')
    const { row, col } = cellIndex(target)
    if (!row && (what === '删除行' || what === '上方插入行')) return toast('Markdown 表格需要保留首行表头')
    const rows = target.closest('table')!.rows
    const width = rows[0].cells.length
    if (Array.isArray(what) && excessivePadding(width, rows.length, row, col, what))
      return toast('粘贴会补出超过 10 万个空格子，请检查行列或分成几张表粘贴')
    if (width === 1 && what === '删除列') return toast('仅剩一列，可选择删除表格')
    const before = d.text
    const [undoCaret, undoEnd] = range()
    if (what === '删除表格') {
      const answer = await ask(
        '删除整张表格？',
        '将移除表头及所有数据行，可按 Ctrl+Z 撤销。',
        undefined,
        ['删除表格', '取消'],
        true,
      )
      if (answer !== '删除表格') return
    }
    if (before !== d.text || !target.isConnected) return toast('表格已更新，请重新选择单元格')
    const { from, to } = block
    const { at, text, spans } = tableEdit(before.slice(from, to), row, col, what)
    commit({
      from,
      to,
      text,
      caret: from + at,
      undoCaret,
      undoEnd,
      spans: spans?.map((s) => ({ from: from + s.from, to: from + s.to, end: from + s.end })),
    })
  }
  function selection() {
    const r = window.getSelection()
    return r?.rangeCount && !r.isCollapsed && paper.current?.contains(r.getRangeAt(0).commonAncestorContainer)
      ? r.getRangeAt(0)
      : null
  }
  function offsetFor(node: Node, offset: number, edge?: 'start' | 'end') {
    if (live) {
      // A range ending on the table wrapper is outside the cells. The
      // first/last cell run omits the pipes and alignment row.
      if (
        node instanceof Element &&
        node.matches('.wide,table') &&
        (offset === 0 || offset === node.childNodes.length)
      ) {
        const block = blocks[Number(node.closest<HTMLElement>('section')!.dataset.block)]
        return offset ? block.to - Number(d.text[block.to - 1] === '\n') : block.from
      }
      const at = runOffset(node, offset)
      if (at !== undefined) return at
    }
    const element = node instanceof Element ? node : node.parentElement
    if (element && element === paper.current)
      return Number(element.children[offset]?.firstElementChild?.getAttribute('data-from') ?? d.text.length)
    if (element?.classList.contains('paperGroup'))
      return Number(
        (element.children[offset] ?? element.nextElementSibling?.firstElementChild)?.getAttribute(
          'data-from',
        ) ?? d.text.length,
      )
    const el = element?.closest<HTMLElement>('td[data-start],th[data-start],section')
    if (!el) return 0
    if (!live && (el.tagName === 'SECTION' || el.dataset.origin)) {
      const section = el.closest<HTMLElement>('section')!
      const at = readingOffset(node, offset, section, blocks[Number(section.dataset.block)], d.text, edge)
      if (at !== undefined) return at
    }
    const from = Number(el.dataset.start ?? el.dataset.from)
    const to = Number(el.dataset.end ?? blocks[Number(el.dataset.block)]?.to)
    const raw = d.text.slice(from, to).trimEnd()
    const index = textIndex(el)
    return from + rawOffset(raw, index.plain, index.offset(node, offset))
  }
  function wholePaper(r = selection()) {
    const root = paper.current
    return (
      !!root &&
      r?.startContainer === root &&
      !r.startOffset &&
      r.endContainer === root &&
      r.endOffset === root.childNodes.length
    )
  }
  function range(expand = false) {
    const r = live && paper.current ? selected(paper.current) : selection()
    if (r && wholePaper(r)) return [0, d.text.length]
    if (r) {
      let a = offsetFor(r.startContainer, r.startOffset, 'start')
      let b = offsetFor(r.endContainer, r.endOffset, 'end')
      if (
        expand &&
        live &&
        !r.collapsed &&
        !elementOf(r.startContainer)?.closest('.codebox,pre,td,th,.mdLiteral,.expression')
      ) {
        const startSec = elementOf(r.startContainer)?.closest<HTMLElement>('section[data-from]')
        const endSec = elementOf(r.endContainer)?.closest<HTMLElement>('section[data-from]')
        if (startSec) {
          const base = Number(startSec.dataset.from)
          let el = elementOf(r.startContainer)
          while (el && el !== startSec && !el.contains(r.endContainer)) {
            if (el.matches('strong,em,s,:not(pre)>code,a')) {
              const first = el.firstElementChild as HTMLElement | null
              if (
                first?.matches('span.notation[data-run]') &&
                a === base + Number(first.dataset.run) + runLength(first)
              )
                a = base + Number(first.dataset.run)
            }
            el = el.parentElement
          }
        }
        if (endSec) {
          const base = Number(endSec.dataset.from)
          let el = elementOf(r.endContainer)
          while (el && el !== endSec && !el.contains(r.startContainer)) {
            if (el.matches('strong,em,s,:not(pre)>code,a')) {
              const last = el.lastElementChild as HTMLElement | null
              if (last?.matches('span.notation[data-run]') && b === base + Number(last.dataset.run))
                b = base + Number(last.dataset.run) + runLength(last)
            }
            el = el.parentElement
          }
        }
        a = expandBlockPrefix(d.text, a, b, startSec !== endSec)
      }
      return [a, b]
    }
    const el = input.current
    if (el) return [el.selectionStart, el.selectionEnd]
    const pic = photo && pictureMatch(photo)
    if (!pic && live) return [lastSelection.current?.at ?? 0, lastSelection.current?.end ?? 0]
    const at = pic ? pic.index + pic[0].length : d.text.length
    return [at, at]
  }
  function insert(value: Pasted, target: Insertion) {
    if (!value) return
    if (
      target.invalid ||
      !isEdit ||
      composing.current ||
      active() !== p ||
      document.querySelector('dialog[open]')
    )
      return toast('插入位置已变化，请重新粘贴或拖入')
    const { from: a, to: b } = target
    if (typeof value === 'object' && 'literal' in value)
      return commit({ from: a, to: b, text: value.literal }, false, target)
    const link = typeof value === 'object' && 'link' in value
    let str = link ? value.link : value
    const apply = (text: string) =>
      commit(link ? linkEdit(d.text, a, b, text) : { from: a, to: b, text }, false, target)
    if (target.cell && live && paper.current) {
      const [start, end] = range()
      const cell = start === a && end === b && cellInput(paper.current, a, b, str)
      if (!cell) return toast('目标单元格已变化，请重新粘贴')
      if (cell.rows) return void operate(cell.cell, cell.rows)
      return apply(cell.value)
    }
    if (Array.isArray(str)) return toast('目标单元格已变化，请重新粘贴')
    if (link || target.edge) return apply(str)
    // A code sample can contain "![" without an image, even inside a
    // quotation. Only actual pictures participate in block placement.
    const hasPictures = str.includes('![') && !imageSources(str).next().done
    const startsPicture = hasPictures && str.startsWith('![')
    if (target.container && (str.includes('\n') || hasPictures)) {
      const nested = containerPaste(d.text, blocks, a, b, str, startsPicture)
      if (nested) return apply(nested)
    } else if (startsPicture) {
      const pictures = listPictures(d.text, blocks, a, b, str)
      if (pictures) return apply(pictures)
    }
    const blockPaste =
      hasPictures || /^\s*\|[^\n]+\n\s*\|[ :|-]+\|/.test(str) || /^(?:\$\$|~~~mermaid|```mermaid)/.test(str)
    if (blockPaste && a > 0 && d.text[a - 1] !== '\n') str = '\n\n' + str
    if (blockPaste && b < d.text.length && d.text[b] !== '\n') str += '\n\n'
    apply(str)
  }
  async function copy(
    kind: 'both' | 'text' | 'images' | 'rich' | 'raw' = 'both',
    quiet = false,
  ): Promise<boolean | void> {
    const r = selection()
    const all = wholePaper(r)
    const single = photo && photo.isConnected && !r
    if (single) {
      if (kind === 'raw') return copyText(pictureMatch(photo)?.[0] || '')
      return copyPicture(photo)
    }
    const writer = input.current
    const inWriter = writer && writer === document.activeElement
    if (!r && (!writer || writer.selectionStart === writer.selectionEnd)) return
    if (kind === 'raw' || (inWriter && !r)) {
      const [a, b] = range(true)
      if (a !== b) await copyText(d.text.slice(a, b))
      return
    }
    let el: HTMLElement
    if (r && !all) {
      const owner = elementOf(r.commonAncestorContainer)
      const literal = owner?.closest('.codebox pre,.codebox .mdLiteral')
      if (literal && owner?.closest('[data-ui]')) return
      // cloneContents omits its common ancestor. Keep the whitespace
      // context without adding a new wrapper to the HTML clipboard.
      el = document.createElement(literal ? 'pre' : 'div')
      el.append(r.cloneContents())
    } else el = fromRaw(all ? d.text : d.text.slice(writer!.selectionStart, writer!.selectionEnd), p.doc)
    if (r)
      for (const i of el.querySelectorAll('img'))
        if (!i.closest('.photo')) {
          const original = [...paper.current!.querySelectorAll('img')].find((v) => v.src === i.src)
          if (original) i.replaceWith(original.closest('.photo')!.cloneNode(true))
        }
    if (kind !== 'text') {
      for (const item of el.querySelectorAll<HTMLElement>('.photo[data-wiki]')) {
        const loaded = [...(paper.current?.querySelectorAll<HTMLElement>('.photo[data-wiki]') || [])].find(
          (n) => n.dataset.src === item.dataset.src && n.querySelector('img')?.naturalWidth,
        )
        item.dataset.path = loaded?.dataset.path || (await lookup(item.dataset.src!, p.doc, true))
      }
    }
    let markup = ''
    if (kind === 'both' || kind === 'rich') {
      if (all) markup = d.text
      else if (live && r && !elementOf(r.commonAncestorContainer)?.closest('.nestedCode')) {
        const [from, to] = range(true)
        markup = d.text.slice(from, to)
      }
    }
    return transfer(el, kind, p.doc, markup, quiet)
  }
  function jump(j: Jump) {
    releaseLine.current?.()
    if (j.caret !== undefined) {
      if (isEdit) begin(j.caret, j.select)
      return
    }
    if (!Object.keys(j).length) {
      restore()
      return
    }
    let n: HTMLElement | null | undefined
    let gap = 40
    if (j.heading) {
      const b = headingIndex(blocks).find(j.heading)?.block
      n = b ? section(b.from) : paper.current?.querySelector<HTMLElement>('#' + CSS.escape(j.heading))
    } else if (j.note) {
      const hint = notes.showLocation(j.note)
      if (!hint) return toast('未找到标记，请在「私人笔记」中检查关联')
      n = hint.target
      gap = hint.gap
    } else {
      n = section(j.offset || 0)
      if (j.word) {
        setFind(false)
        setFlash({ word: j.word, offset: j.offset ?? 0 })
      }
    }
    if (raw && input.current) {
      if (j.remember) {
        push(p)
        change()
      }
      begin(j.offset || 0, (j.offset || 0) + (j.word?.length || 0))
      return
    }
    if (n) {
      const sc = scroll.current!
      if (ui.toast === '未找到目标章节') toast('')
      if (j.remember) cancelOpen(p)
      const target = Math.max(
        0,
        Math.min(
          sc.scrollHeight - sc.clientHeight,
          sc.scrollTop + n.getBoundingClientRect().top - sc.getBoundingClientRect().top - gap,
        ),
      )
      const remember = j.remember && Math.abs(target - sc.scrollTop) > 1
      if (remember) push(p)
      applied.current = null
      sc.scrollTop = target
      restoring.current = false
      if (j.focus && j.offset !== undefined) {
        if (isEdit) begin(j.offset + (n.querySelector('.headingPrefix')?.textContent?.length || 0))
        else sc.focus({ preventScroll: true })
      }
      capture()
      if (remember) change()
    } else toast('未找到目标章节')
  }
  useLayoutEffect(() => {
    actions[p.id] = {
      capture,
      flushScroll() {
        if (!scrollIdleTimer.current) return
        clearTimeout(scrollIdleTimer.current)
        scrollIdleTimer.current = 0
        capture(true)
        rememberReading(p)
      },
      draftCursor() {
        if (p.mode === 'read' || p.doc !== d.id || d.missing) return
        const r = input.current
          ? (sourceStart.current ?? sourceSelection(input.current))
          : lastSelection.current
        if (!r) return
        const { at, end } = r
        return {
          mode: p.mode,
          at,
          end,
          backward: ('direction' in r ? r.direction === 'backward' : r.backward) || undefined,
          outside: ('outside' in r && r.outside) || undefined,
          afterBlock: ('afterBlock' in r && r.afterBlock) || undefined,
        }
      },
      toggleOutline,
      resumeEditor,
      dismissFind,
      composing: () => composing.current,
      holdTable(at) {
        const current = section(at)
        const table = Number(current?.dataset.from) === at && current?.querySelector('table')
        return table ? holdColumns(table) : undefined
      },
      beforeRefresh: (spans, next, move, projected) => {
        if (!refreshed.current) {
          releaseLine.current?.()
          capture()
          const point = visiblePassage()
          refreshed.current = { pin: point && { at: point.at, y: point.sourceY } }
        }
        p.spot.offset = mappedOffset(spans, p.spot.offset)
        const pin = refreshed.current.pin
        if (pin) pin.at = mappedOffset(spans, pin.at)
        const prior = lastSelection.current
        if (!isEdit) {
          if (prior)
            lastSelection.current = {
              ...prior,
              ...mappedSelection(spans, prior.at, prior.end, d.text, next, move),
            }
          const [{ from, to, end }] = spans
          return !!(
            projected &&
            !find &&
            !flash &&
            spans.length === 1 &&
            projectReading(section(from), d.text, { from, to, text: next.slice(from, end) })
          )
        }
        const [at, end] = range()
        const owner = live ? paper.current : input.current
        const r = live && paper.current ? selected(paper.current) : undefined
        caret.current = {
          ...mappedSelection(spans, at, end, d.text, next, move),
          backward: backwardSelection(),
          outside: r ? !!selectedBlockEdge(r) : prior?.outside,
          afterBlock: r
            ? !!elementOf(getSelection()?.focusNode ?? null)?.closest('.afterBlock')
            : prior?.afterBlock,
          background: active() !== p || document.activeElement !== owner,
        }
        return false
      },
      commitTags: notes.commitTags,
      closeNote: notes.closePopup,
      jump,
      finish,
      insert,
      dropInsert(str: string, target: Insertion) {
        if (target.invalid || composing.current || document.querySelector('dialog[open]'))
          return toast('目标已变化，请重新拖入')
        if (!isEdit) mode(p, 'edit')
        const pos = target.from
        const pictures = listPictures(d.text, blocks, pos, pos, str)
        commit(
          {
            from: pos,
            to: pos,
            text: pictures ?? (pos && d.text[pos - 1] !== '\n' ? '\n\n' : '') + str + '\n\n',
          },
          false,
          target,
        )
      },
      find: (replace = false, origin) => {
        if (ui.notes || ui.prefs) hide()
        // Keyboard menu navigation moves focus to the toolbar. A textarea
        // retains its range there, even when the document selection is empty.
        const source =
          input.current &&
          (document.activeElement === input.current || (origin === 'menu' && !find && !flash))
        const [start, end] = selection() || source ? range() : [0, 0]
        if (start === end && flash && !find) {
          const { offset, word } = flash
          search.activate(replace, d.text.slice(offset, offset + word.length), offset)
        } else search.activate(replace, d.text.slice(start, end), start, start !== end && backwardSelection())
        setFind(true)
      },
    }
    return () => {
      delete actions[p.id]
    }
  })
  useLayoutEffect(() => {
    const el = input.current
    if (!el) return
    const rememberInput = (event: InputEvent) => {
      if (!event.defaultPrevented && !composing.current && !event.isComposing)
        beforeInput.current = { ...sourceSelection(el), kind: event.inputType }
    }
    el.addEventListener('beforeinput', rememberInput)
    const update = () => {
      if (!el.isConnected || document.activeElement !== el) return
      showLine(el, el.selectionDirection === 'backward' ? el.selectionStart : el.selectionEnd)
    }
    const resize = new ResizeObserver(update)
    resize.observe(el)
    document.addEventListener('selectionchange', update)
    return () => {
      resize.disconnect()
      el.removeEventListener('beforeinput', rememberInput)
      beforeInput.current = null
      document.removeEventListener('selectionchange', update)
    }
  }, [p.mode, d.missing, live])

  const hadAnnotations = useRef(false)
  const lastNoteState = useRef({ noteKey: '', mode: '', theme: '', rev: -1 })
  useLayoutEffect(() => {
    if (!paper.current || raw) return
    const root = paper.current
    const hadFocus = live && document.activeElement === root && !composing.current
    const savedRange = hadFocus && !caret.current && selected(root) ? range() : undefined
    const savedMeta = savedRange
      ? {
          at: savedRange[0],
          end: savedRange[1],
          backward: backwardSelection(),
          outside: !!selectedBlockEdge(selected(root)),
          afterBlock: !!elementOf(getSelection()?.focusNode ?? null)?.closest('.afterBlock'),
        }
      : undefined
    if (blocks.some((block) => block.hasDiagram)) diagrams(root, s.prefs.theme === 'dark')
    const needed = !!notes.visible.length
    const prevState = lastNoteState.current
    const textOnly =
      hadAnnotations.current &&
      needed &&
      prevState.noteKey === noteKey &&
      prevState.mode === p.mode &&
      prevState.theme === s.prefs.theme &&
      prevState.rev === revision.generation
    if (needed || hadAnnotations.current) {
      annotate(root, notes.visible, textOnly, blocks, d.text)
      if (!textOnly) notes.showLocation()
    }
    if (hadFocus && !caret.current && !selected(root)) {
      const restoreTarget = savedMeta ?? lastSelection.current
      if (restoreTarget) {
        caret.current = restoreTarget
        applyCaret(false)
      }
    }
    lastNoteState.current = {
      noteKey: noteKeyOf(notes.visible),
      mode: p.mode,
      theme: s.prefs.theme,
      rev: revision.generation,
    }
    hadAnnotations.current = needed
  }, [blocks, noteKey, p.mode, s.prefs.theme, revision])
  // Rendering marks splits text nodes. Place the caret only after that pass,
  // or a double click inside a mark collapses to the start of its paragraph.
  useLayoutEffect(() => {
    if ((!input.current && !live) || d.missing || s.active !== p.id) return
    const point = targetSpot.current
    const at = point && point !== 'end' && point.sourceY !== undefined ? point.at : undefined
    const prior = lastSelection.current
    caret.current ??=
      at !== undefined && at !== prior?.at
        ? { at, end: at }
        : (prior ?? { at: p.spot.offset, end: p.spot.offset })
    applyCaret()
  }, [p.mode, p.doc, d.missing, live])
  function restorePassage(at: number, y: number) {
    const view = scroll.current
    if (!view) return false
    if (raw && input.current) showLine(input.current, at, false, y)
    else {
      const item = section(at)
      const block = item && blocks[Number(item.dataset.block)]
      const box = block && projectedGlyph(block, item, d.text, at, live)?.getBoundingClientRect()
      if (!box?.height) return false
      view.scrollTop += box.top - view.getBoundingClientRect().top - y
    }
    applied.current = null
    capture()
    return true
  }
  useLayoutEffect(() => {
    if (refreshed.current) {
      const { pin } = refreshed.current
      refreshed.current = null
      if (!pin || !restorePassage(pin.at, pin.y)) restore()
      alignRestored(scroll.current, sourceView.current)
      applyCaret(false)
    } else {
      applyCaret()
    }
  }, [d.text, revision, ui.settings])
  useLayoutEffect(() => {
    // Native dialog focus restoration can reset a comparison textarea.
    // Apply the saved range only after the modal has left the document.
    if (!linkTarget) applyCaret(false)
  }, [linkTarget])
  function rememberLiveRange(at: number, end: number) {
    lastSelection.current = {
      at,
      end,
      backward: backwardSelection(),
      outside: !!selectedBlockEdge(selected(paper.current!)),
      afterBlock: !!elementOf(getSelection()?.focusNode ?? null)?.closest('.afterBlock'),
    }
  }
  const onRememberSelection = useEffectEvent(() => {
    if (ui.settings || composing.current) return
    if (!live && input.current) {
      const el = input.current
      lastSelection.current = { at: el.selectionStart, end: el.selectionEnd, backward: backwardSelection() }
      if (!raw && document.activeElement === el) {
        const sec = section(el.selectionStart)
        const cells = sec?.querySelectorAll<HTMLTableCellElement>('td[data-start],th[data-start]') || []
        setCell(
          [...cells].find(
            (x) =>
              Number(x.dataset.start) <= el.selectionStart && Number(x.dataset.end) >= el.selectionStart,
          ) ?? null,
        )
      }
    } else if (live && paper.current && selected(paper.current)) {
      markActiveGroup(paper.current, getSelection()?.focusNode ?? null)
      const [at, end] = range()
      rememberLiveRange(at, end)
    }
  })
  useLayoutEffect(() => {
    if (!isEdit) return
    // A shortcut can arrive in the same task as a selection change. The
    // search input takes focus before the queued selectionchange event.
    if (ui.search && live && document.activeElement === paper.current) onRememberSelection()
    document.addEventListener('selectionchange', onRememberSelection)
    return () => document.removeEventListener('selectionchange', onRememberSelection)
  }, [isEdit, live, p.mode, p.doc, ui.search])
  useLayoutEffect(() => {
    const el = scroll.current
    if (!el) return
    const sheet = paper.current
    restoring.current = true
    applied.current = null
    scrollLeader.current = null
    columnWidth.current = el.clientWidth
    restore()
    // The new layout may still be measuring notes, pictures or diagrams.
    // Until the reader acts, keep the clicked line instead of replacing it
    // with the first visible block from an intermediate layout.
    const hit = !input.current && targetSpot.current !== 'end' ? targetSpot.current : null
    const line = hit?.line
    const block = hit ? section(hit.at) : null
    // A blank line or an object edge has no glyph. Keep its row at the
    // requested height, including when a short intermediate layout clamps
    // scrollTop at the bottom. Preserve any caret correction made above.
    const item = (hit?.row !== undefined && block?.querySelectorAll('tr')[hit.row]) || block
    const top =
      item && hit && hit.lineY === undefined && !line
        ? hit.y
        : item && item.getBoundingClientRect().top - el.getBoundingClientRect().top
    const original = d.text
    const landing = live && sheet && targetSpot.current ? selected(sheet) : undefined
    const node = landing?.collapsed ? landing.startContainer : null
    const offset = landing?.startOffset
    let expected = el.scrollTop
    let settling = true
    const events = new AbortController()
    function release() {
      events.abort()
      releaseLine.current = null
    }
    function pinned() {
      // A selection can move before the first paint without a pointer or
      // key event. A late measurement must not pull it back to the click.
      if (!events.signal.aborted && sheet && node?.isConnected) {
        const r = selected(sheet)
        if (r && (!r.collapsed || r.startContainer !== node || r.startOffset !== offset)) release()
      }
      return !events.signal.aborted
    }
    const realign = () => {
      if (!block || !item || top == null || !pinned()) return false
      // A shorter layout can clamp the scroll offset to the new bottom.
      // Other movement after focus has settled belongs to the reader.
      const moved =
        !settling &&
        Math.abs(el.scrollTop - expected) > 1 &&
        el.scrollTop + el.clientHeight < el.scrollHeight - 1
      if (d.text !== original || !item.isConnected || moved) {
        release()
        return false
      }
      const y =
        (line && lineScroll(el, block, line)) ??
        el.scrollTop + item.getBoundingClientRect().top - el.getBoundingClientRect().top - top
      if (Math.abs(el.scrollTop - y) > 0.5) el.scrollTop = y
      expected = el.scrollTop
      return true
    }
    if (block || isEdit) {
      releaseLine.current = release
      for (const name of [
        'pointerdown',
        'wheel',
        'keydown',
        'beforeinput',
        'compositionstart',
        'touchstart',
      ]) {
        window.addEventListener(name, release, { capture: true, passive: true, signal: events.signal })
      }
    }
    // Typing releases the original click. During the first image download,
    // follow the new insertion point through successive changes above it.
    const pending =
      live && sheet
        ? [...sheet.querySelectorAll<HTMLImageElement>('.photo img')].filter((img) => !img.complete)
        : []
    let insertion: { node: Node; at: number; y: number; scroll: number } | undefined
    const loading = new AbortController()
    if (sheet && pending.length) {
      const options = { signal: loading.signal, capture: true, passive: true }
      const clear = () => {
        insertion = undefined
      }
      for (const name of ['pointerdown', 'wheel', 'touchstart', 'compositionstart'])
        window.addEventListener(name, clear, options)
      document.addEventListener(
        'selectionchange',
        () => {
          clear()
          if (document.activeElement !== sheet || d.text === original || composing.current) return
          const r = selected(sheet)
          if (!r?.collapsed) return
          const rect = r.getBoundingClientRect(),
            view = el.getBoundingClientRect()
          if (rect.height && rect.top >= view.top && rect.bottom <= view.bottom)
            insertion = { node: r.startContainer, at: r.startOffset, y: rect.top, scroll: el.scrollTop }
        },
        options,
      )
    }
    const observer = new ResizeObserver(() => {
      trimResizeEnd(el, sheet)
      const caret = insertion
      if (pending.length && !pending.some((img) => img.isConnected && !img.complete)) {
        loading.abort()
        pending.length = 0
        insertion = undefined
      }
      if (el.dataset.resizing || realign()) return
      if (caret && sheet && document.activeElement === sheet && el.scrollTop === caret.scroll) {
        const r = selected(sheet)
        if (r?.collapsed && r.startContainer === caret.node && r.startOffset === caret.at) {
          const rect = r.getBoundingClientRect()
          if (rect.height) el.scrollTop += rect.top - caret.y
          caret.scroll = el.scrollTop
          return
        }
      }
      // Late images and diagrams can resize the preview without either pane
      // emitting scroll. Focus may still be in the textarea after a wheel scroll.
      const source = sourceView.current
      if (source && rewrapping()) {
        columnWidth.current = el.clientWidth
        restore()
        applied.current = { spot: p.spot, y: el.scrollTop }
        alignColumns(el, source)
        pairedScroll(el, source)
      } else if (source && scrollLeader.current === source) {
        alignColumns(source, el)
        sync.current.set(el, el.scrollTop)
      } else if (
        !scrollIdleTimer.current &&
        (scrollLeader.current === el || !input.current || document.activeElement !== input.current) &&
        (restoredHere(el) || Math.abs(el.scrollTop - p.spot.y) < 2)
      )
        restore()
    })
    if (paper.current) observer.observe(paper.current)
    if (!isEdit || sourceView.current) observer.observe(el)
    const initialY = el.scrollTop
    let settled = 0
    const id = requestAnimationFrame(() => {
      // Ctrl+E can open an editor without a clicked line. A new scroll
      // before its first frame must win over the previous bookmark.
      if (pinned() && ((isEdit && targetSpot.current) || el.scrollTop === initialY || restoredHere(el)))
        restore()
      expected = el.scrollTop
      targetSpot.current = null
      restoring.current = false
      capture()
      if (block)
        settled = requestAnimationFrame(() => {
          realign()
          settling = false
        })
      else if (isEdit) release()
    })
    return () => {
      release()
      loading.abort()
      cancelAnimationFrame(settled)
      observer.disconnect()
      if (sheet) sheet.style.marginBottom = ''
      cancelAnimationFrame(id)
    }
  }, [p.mode, m.path, !!d.missing, live])
  useLayoutEffect(() => {
    if (!d.review?.focus || s.active !== p.id || ui.recovery.length || ui.previousVersion !== null || ui.tour)
      return
    const { cursor } = d.review
    d.review.focus = false
    if (!cursor || !isEdit || p.mode !== cursor.mode || p.doc !== d.id) return
    // A recovered draft's insertion point wins over the reading bookmark
    // once the native startup dialogs no longer make the editor inert.
    releaseLine.current?.()
    caret.current = cursor
    applyCaret()
    alignRestored(sourceView.current, scroll.current)
  })
  useEffect(() => {
    if (!photo) return
    photo.classList.add('selected')
    return () => photo.classList.remove('selected')
  }, [photo])
  useEffect(() => {
    const outsideNote = (e: PointerEvent) => {
      if (!(e.target as Element).closest('.bubble,.annotator,dialog,.menu')) notes.dismiss()
    }
    const outside = (e: MouseEvent) => {
      const el = e.target as Element
      if (!el.closest('.photo,.menu')) setPhoto(null)
      if (!el.closest('td,th,.tableTools,.menu,dialog')) setCell(null)
    }
    document.addEventListener('pointerdown', outsideNote, true)
    document.addEventListener('mousedown', outside)
    return () => {
      document.removeEventListener('pointerdown', outsideNote, true)
      document.removeEventListener('mousedown', outside)
    }
  }, [])
  const onEditorKeyDown = useEffectEvent((e: KeyboardEvent) => {
    if (!e.ctrlKey && !e.altKey && e.key.length === 1) return
    if (e.isComposing || composing.current || outsideEditor(e)) return
    const k = e.key.toLowerCase()
    if (isEdit && (e.target === paper.current || e.target === input.current)) {
      const id =
        e.key === 'Tab' && !e.ctrlKey && !e.altKey
          ? e.shiftKey
            ? 'outdent'
            : 'indent'
          : resolveKey(e, s.shortcuts)
      if (id && ['列表', '格式', '插入'].includes(bindings[id][2])) {
        e.preventDefault()
        if (!e.repeat || id === 'indent' || id === 'outdent') runCommand(id)
        return
      }
    }
    if (e.ctrlKey && k === 'a') {
      e.preventDefault()
      if (isEdit && !raw && !e.shiftKey && paper.current) {
        const r = live && selected(paper.current)
        const writer = input.current
        const local = r
          ? liveScope(r, d.text)
          : writer && writer === document.activeElement
            ? sourceScope(
                d.text,
                section(writer.selectionStart),
                blocks,
                writer.selectionStart,
                writer.selectionEnd,
              )
            : undefined
        if (local) {
          setPhoto(null)
          notes.dismiss()
          if (local.from !== undefined) begin(local.from, local.to)
          return
        }
      }
      if (input.current === document.activeElement) input.current?.select()
      else if (paper.current) {
        const range = document.createRange()
        range.selectNodeContents(paper.current)
        window.getSelection()?.removeAllRanges()
        window.getSelection()?.addRange(range)
      }
      return
    }
    if (e.ctrlKey && k === 'x' && photo?.isConnected && !selection()) {
      e.preventDefault()
      cutPicture(photo).catch(warn)
      return
    }
    if (e.ctrlKey && !e.altKey && !e.shiftKey && k === 'x' && live && selection() && paper.current) {
      e.preventDefault()
      cutSelection(selection()!).catch(warn)
      return
    }
    if (e.ctrlKey && k === 'c') {
      e.preventDefault()
      copy(e.shiftKey ? 'raw' : 'both').catch(warn)
    }
    if (e.ctrlKey && ['z', 'y'].includes(k) && isEdit) {
      e.preventDefault()
      pairs.clear()
      const tail = !!(live && elementOf(getSelection()?.focusNode ?? null)?.closest('.afterBlock'))
      const restored = history(p, k === 'y' || e.shiftKey, range(), backwardSelection(), tail)
      if (restored) {
        // History stores source offsets. At a block boundary restore the
        // outside caret too, or undo opens its notation and shifts the
        // rows under the pointer as soon as a new selection starts.
        caret.current = { ...restored, outside: true }
      }
    }
    if (e.key === 'Escape' && !e.defaultPrevented) {
      const at = live ? range()[1] : undefined
      finish()
      dismissFind()
      if (at !== undefined && !ui.lightbox) begin(at)
    }
    if (isEdit && photo?.isConnected && ['Delete', 'Backspace'].includes(e.key)) {
      e.preventDefault()
      replacePicture(photo, '')
    }
  })
  const onEditorPaste = useEffectEvent((e: ClipboardEvent) => {
    if (d.missing || !e.clipboardData || outsideEditor(e)) return
    e.preventDefault()
    if (composing.current) return toast('请先完成输入法选字再粘贴')
    const doc = p.doc
    const [from, to] = range()
    const selectedText = live && paper.current ? selected(paper.current) : undefined
    if (selectedText && cellAt(selectedText.startContainer) !== cellAt(selectedText.endContainer))
      return toast('跨单元格修改请使用表格工具')
    const origin = elementOf(selectedText?.startContainer ?? null)
    const rich = !!selectedText && !origin?.closest('pre,code,.codebox,.mdLiteral,.expression,.mdBlock,a')
    const label =
      rich &&
      selectedText &&
      selectedText.startContainer === selectedText.endContainer &&
      selectedText.startContainer instanceof Text
        ? d.text.slice(from, to)
        : ''
    // A paste in a code block is synchronous. Keep image URLs, Markdown
    // examples, tabs and HTML out of attachment import and paragraph splitting.
    const plain = e.clipboardData.getData('text/plain').replace(/\r\n?/g, '\n')
    if (isEdit && plain && !wholePaper()) {
      const block = blocks.findLast((v) => v.from <= from)
      const nested = selectedText && nestedCodeInput(selectedText, d.text, from, to, plain)
      if (nested) return commit(nested)
      if (block?.type === 'fence') {
        const op = pasteInFence(d.text, block.from, block.to, from, to, plain)
        if (op) return commit({ ...op, undoCaret: from })
      }
      // Do not reformat a source editor, an explicit language, inline prose
      // or a selection. Only a standalone empty writing line accepts a graph.
      if (
        live &&
        from === to &&
        !e.clipboardData.files.length &&
        origin?.closest('.mdLine') &&
        (!from || d.text[from - 1] === '\n') &&
        (from === d.text.length || d.text[from] === '\n')
      ) {
        const op = pasteDiagramLine(plain, from)
        if (op) return commit(op)
      }
    }
    const afterBlock = from === d.text.length && (!isEdit || !!origin?.closest('.afterBlock'))
    if (!isEdit) {
      mode(p, 'edit')
      begin(from, to, false, afterBlock)
    }
    // Read clipboard formats during this event. Commit asynchronous image pastes in input order.
    const inCell = !!(selectedText && cellAt(selectedText.startContainer))
    const anchor: Insertion = {
      from,
      to,
      cell: inCell,
      container: !!(rich && origin?.closest('blockquote,li')),
      afterBlock,
      edge: selectedBlockEdge(selectedText),
    }
    const release = trackInsertion(d, anchor)
    const pending = paste(e.clipboardData, doc, {
      trusted: e.isTrusted,
      plain,
      inCell,
      rich,
      label,
      literal: isEdit && !rich && !inCell,
    }).catch((error) => {
      warn(error)
      return ''
    })
    pasteQueue.current = pasteQueue.current
      .then(async () => {
        const str = await pending
        if (p.doc === doc && docs[doc] === d && (input.current || paper.current?.isContentEditable))
          actions[p.id]?.insert(str, anchor)
        else if (str) toast('文档已切换，未插入粘贴内容')
      })
      .catch(warn)
      .finally(release)
  })
  function outsideEditor(e: KeyboardEvent | ClipboardEvent) {
    return (
      e.defaultPrevented ||
      active() !== p ||
      ui.search ||
      ui.lightbox ||
      document.querySelector('dialog[open]') ||
      (e.target instanceof Element &&
        e.target.closest(
          'input,select,textarea:not(.writer),[contenteditable=true]:not(.live),.bubble,.annotator,.menu,.notelist',
        ))
    )
  }
  const onEditorCut = useEffectEvent((e: ClipboardEvent) => {
    if (d.missing || !live || !paper.current || outsideEditor(e)) return
    const r = selection()
    if (!r) return
    e.preventDefault()
    cutSelection(r).catch(warn)
  })
  useEffect(() => {
    window.addEventListener('keydown', onEditorKeyDown)
    window.addEventListener('paste', onEditorPaste)
    window.addEventListener('cut', onEditorCut)
    return () => {
      window.removeEventListener('keydown', onEditorKeyDown)
      window.removeEventListener('paste', onEditorPaste)
      window.removeEventListener('cut', onEditorCut)
    }
  }, [p.id, p.doc])
  function pictureMatch(el: HTMLElement) {
    return pictureSpan(el, d.text)
  }
  function copyPicture(el: HTMLElement, quiet = false) {
    return copyImage(el.dataset.path!, p.doc, pictureMatch(el)?.[0] || '', quiet)
  }
  async function copyObject(el: HTMLElement) {
    if (el.matches('.photo')) {
      await copyPicture(el, true)
      return true
    }
    const block = blocks[Number(el.closest('section')?.dataset.block)]
    if (!block) return false
    if (el.matches('.codebox')) {
      const code = block.code?.[Number(el.dataset.codeAt)]
      if (!code) return false
      await copyText(code)
      return true
    }
    const source = d.text.slice(block.from, block.to).trimEnd()
    if (el.matches('.wide')) {
      const root = document.createElement('div')
      root.append(el.querySelector('table')!.cloneNode(true))
      return transfer(root, 'both', p.doc, block.type === 'table_open' ? source : '', true)
    }
    const text = objectText(el, source, block.type)
    if (!text) return false
    await copyText(text)
    return true
  }
  function chooseLanguage(id: string) {
    showPicker(null)
    if (
      !picker ||
      picker.text !== d.text ||
      p.mode !== picker.mode ||
      !picker.anchor.isConnected ||
      composing.current ||
      d.missing ||
      active() !== p
    )
      return
    const op = setLanguage(d.text, picker.start, id)
    if (!op) return
    if (id === 'mermaid' && picker.lang.toLowerCase() === 'mermaid')
      return showDiagram(picker.anchor.closest('.diagramBlock')!)
    if (!isEdit) {
      targetSpot.current = {
        at: picker.start,
        y:
          picker.anchor.closest('section')!.getBoundingClientRect().top -
          scroll.current!.getBoundingClientRect().top,
      }
      mode(p, 'edit')
    }
    const block = blocks.find((b) => b.from === picker.start)
    const body = block && fenceBody(d.text, block.from, block.to)
    const previewDiagram = id === 'mermaid' && !!body && !!d.text.slice(body.h.body, body.limit).trim()
    commit({ ...op, previewDiagram })
  }
  async function prettyCode(button: HTMLElement) {
    const block = blocks[Number(button.closest('section')?.dataset.block)]
    if (block?.type !== 'fence' || button.hasAttribute('aria-busy') || composing.current) return
    const from = block.from,
      before = d.text,
      initialMode = p.mode
    const range = formatRange(before, block.from, block.to)
    if (!range) return
    button.setAttribute('aria-busy', 'true')
    try {
      const result = await formatCode(button.dataset.parser!, range.code)
      if (
        !button.isConnected ||
        p.doc !== d.id ||
        docs[p.doc] !== d ||
        d.missing ||
        active() !== p ||
        p.mode !== initialMode ||
        composing.current ||
        d.text !== before
      ) {
        toast('编辑位置已变化，未应用格式化')
        return
      }
      const text = range.indent ? result.replace(/^(?=.)/gm, range.indent) : result
      if (
        !text.trim() ||
        text
          .split('\n')
          .some(
            (line) =>
              line.trim().startsWith(range.delimiter) && !line.trim().replaceAll(range.delimiter[0], ''),
          )
      ) {
        toast('格式化结果可能改变代码块边界，已保留原文')
        return
      }
      if (text === before.slice(range.from, range.to)) return toast('代码格式已整齐')
      if (!isEdit) {
        targetSpot.current = {
          at: from,
          y:
            button.closest('section')!.getBoundingClientRect().top -
            scroll.current!.getBoundingClientRect().top,
        }
        mode(p, 'edit')
      }
      commit({ from: range.from, to: range.to, text, caret: range.from })
    } finally {
      button.removeAttribute('aria-busy')
    }
  }
  async function cutSelection(r: Range) {
    if (cutting.current) return
    const [a, b] = range(true)
    if (a === b) return
    if (cellAt(r.startContainer) !== cellAt(r.endContainer)) return toast('跨单元格修改请使用表格工具')
    const text = d.text
    const announce =
      wholePaper(r) ||
      Array.from(paper.current?.querySelectorAll('.photo') ?? []).some((el) => r.intersectsNode(el))
    cutting.current = true
    try {
      if (!(await copy('both', true))) return
      const [start, end] = range(true)
      if (
        d.text !== text ||
        p.mode !== 'edit' ||
        active() !== p ||
        p.doc !== d.id ||
        !selection() ||
        start !== a ||
        end !== b
      )
        return toast('选区已变更，已复制，未剪切')
      write(a, b, '')
      if (announce) toast('已剪切选区')
    } finally {
      cutting.current = false
    }
  }
  async function cutPicture(el: HTMLElement) {
    if (cutting.current) return
    const match = pictureMatch(el)
    if (!match) return toast('请在源码中剪切该引用')
    const text = d.text,
      initialMode = p.mode
    cutting.current = true
    try {
      await copyPicture(el, true)
      if (d.text !== text || p.doc !== d.id || !el.isConnected || p.mode !== initialMode || active() !== p)
        return toast('文档已变更，图片已复制，未剪切')
      if (!isEdit) mode(p, 'edit')
      replacePicture(el, '')
      toast('已剪切图片')
    } finally {
      cutting.current = false
    }
  }
  function replacePicture(el: HTMLElement, next: string) {
    const match = pictureMatch(el)
    if (!match) return toast('请在原文中调整此图片')
    write(match.index, match.index + match[0].length, next)
  }
  function resize(el: HTMLElement, size: string) {
    const match = pictureMatch(el)
    if (!match) return
    let source = match[0]
    const short = source.match(/^!\[([^\[\]]+)\](?:\[\])?$/)
    if (short) source = '![' + short[1] + '][' + short[1] + ']'
    const close = source.startsWith('![[')
      ? source.indexOf(']]')
      : source.lastIndexOf('](') >= 0
        ? source.indexOf('](')
        : source.lastIndexOf('][')
    if (close < 0) return toast('请在源码中调整此图片')
    const bar = el.closest('td,th') ? '\\|' : '|'
    replacePicture(
      el,
      source.slice(0, close).replace(/\\?\|(?:\d+|full)$/, '') +
        (size ? bar + size : '') +
        source.slice(close),
    )
  }
  function imageItems(el: HTMLElement): Items {
    const src = el.dataset.src || '',
      path = el.dataset.path!
    if (el.classList.contains('failed')) return [['查看来源', () => source(path)]]
    const items: Items = [['复制图片', () => copyPicture(el), 'Ctrl C']]
    const editable = !!pictureMatch(el)
    if (editable) items.push(['剪切图片', () => cutPicture(el), 'Ctrl X'])
    if (!web(path)) items.push(['在文件资源管理器中打开', () => host('reveal', { path })])
    else items.push(['查看来源', () => source(path)])
    if (editable && /^https?:\/\//i.test(src))
      items.push([
        '保存到本地',
        async () => {
          const match = pictureMatch(el)
          const dest = match && pictureDestination(match[0], src, !!el.dataset.wiki)
          if (!match || !dest || !el.isConnected) return toast('无法定位图片链接，请在源码中调整')
          const target: Insertion = { from: match.index, to: match.index + match[0].length }
          const release = trackInsertion(d, target)
          try {
            const local = await importImage(src, d.id)
            if (target.invalid || d.text.slice(target.from, target.to) !== match[0] || composing.current)
              return toast('原文已变化，图片已下载，未替换链接')
            const text = dest.reference ? '(<' + local + '>)' : local
            commit({ from: target.from + dest.from, to: target.from + dest.to, text }, false, target)
          } finally {
            release()
          }
        },
      ])
    if (editable) {
      const width = el.style.width
      if (width !== 'fit-content') items.push(['恢复原始尺寸', () => resize(el, '')])
      if (width !== '100%' && el.offsetWidth < el.parentElement!.clientWidth - 1)
        items.push(['适应栏宽', () => resize(el, 'full')])
    }
    return items
  }
  async function source(path: string) {
    const r = await ask('图片来源', path, undefined, ['复制路径', '打开位置', '取消'])
    if (r === '复制路径') await copyText(path)
    if (r === '打开位置') await host(web(path) ? 'launch' : 'reveal', { path })
  }
  function insertItems(at: number | 'start', valid: () => boolean, edge = false): Items {
    function entry(kind: BlockKind): NonNullable<Items[number]> {
      const [label, Icon] = blockTemplates[kind]
      const keys =
        kind === 'table' || kind === 'fence' || kind === 'math' ? hint(kind, s.shortcuts) : undefined
      const name = kind === 'mermaid' ? ' ' + label : kind === 'math' ? '公式块' : label
      return [
        '插入' + name,
        () => {
          if (valid()) addBlock(kind, at, edge)
        },
        keys,
        undefined,
        Icon,
      ]
    }
    return [
      entry('fence'),
      entry('table'),
      entry('mermaid'),
      entry('math'),
      entry('image'),
      null,
      entry('task'),
      entry('rule'),
    ]
  }
  function edgeAt(el: HTMLElement, x: number, y: number) {
    if (el.closest('.photo,a,button,[data-ui]')) return
    const sc = scroll.current
    const scope =
      el.closest<HTMLElement>('td,th,p,li,section') ??
      (sc && (el === sc || el === paper.current)
        ? nearest(y - sc.getBoundingClientRect().top + sc.scrollTop, true)
        : null)
    if (scope) return objectEdge(scope, x, y, blocks[Number(scope.dataset.block)])
  }
  function context(e: React.MouseEvent) {
    e.preventDefault()
    const target = e.target as HTMLElement,
      img = target.closest<HTMLElement>('.photo'),
      a = target.closest('a'),
      cell = target.closest('td,th') as HTMLTableCellElement
    const b = blocks[Number(target.closest('section')?.dataset.block)]
    const items: Items = []
    notes.dismiss()
    const r = selection()
    const writer = target.closest('textarea')
    const x = e.clientX,
      y = e.clientY
    const edge = !r && !writer && edgeAt(target, x, y)
    const text = d.text,
      originalMode = p.mode
    // Capture the clicked position before the popup covers it. The preview
    // and its source can have completely different selections.
    function valid() {
      if (
        active() === p &&
        docs[p.doc] === d &&
        d.text === text &&
        p.mode === originalMode &&
        !d.missing &&
        !composing.current &&
        !document.querySelector('dialog[open]')
      )
        return true
      toast('文档已变化，请重新选择插入位置')
      return false
    }
    function show(commands: Items, from: number, to = from, inline = false) {
      if (!d.missing && !composing.current) {
        function place() {
          if (!valid()) return false
          // Without a closing pipe the last cell and the trailing
          // paragraph share an offset. Keep the clicked side of it.
          const tail = from === text.length && !edge && (!b || !!target.closest('.afterBlock'))
          if (isEdit) begin(from, to, !!edge, tail)
          else
            flushSync(() => {
              mode(p, 'edit')
              if (p.mode === 'edit') begin(from, to, !!edge, tail)
            })
          return p.mode !== 'read'
        }
        if (inline)
          commands.unshift(
            [
              '插入行内公式',
              () => {
                if (!place()) return
                const sample = blockTemplates.math[3]
                commit({ from, to, text: '$' + sample + '$', caret: from + 1, end: from + 1 + sample.length })
              },
              undefined,
              undefined,
              Sigma,
            ],
            [
              '插入内链',
              () => {
                if (place()) setLinkTarget({ from, to, text, inCell: !!cell })
              },
              hint('link', s.shortcuts),
              undefined,
              Link2,
            ],
            [
              '插入行内代码',
              () => {
                if (place()) commit(format(text, from, to, '`'))
              },
              hint('inline', s.shortcuts),
              undefined,
              Code,
            ],
            null,
          )
        commands.push(null, [
          '粘贴',
          () => {
            if (place()) return pasteInto(input.current ?? paper.current)
          },
          'Ctrl V',
          undefined,
          ClipboardPaste,
        ])
      }
      menu(x, y, commands)
    }
    function insertMenu(at: number | 'start', position = at === 'start' ? 0 : at) {
      if (!d.missing && !composing.current) show(insertItems(at, valid), position)
    }
    if (writer) {
      const at = writer.selectionStart
      if (at !== writer.selectionEnd)
        return show([['复制', () => copy('raw'), 'Ctrl C']], at, writer.selectionEnd)
      const block = blocks.findLast((v) => v.from <= at)
      if (block && at < block.to && ['fence', 'code_block', 'math', 'table_open'].includes(block.type))
        return show([], at)
      if ((at > 0 && text[at - 1] !== '\n') || (at < text.length && text[at] !== '\n'))
        return show(insertItems(at, valid), at, at, true)
      return insertMenu(at)
    }
    const href = a?.dataset.href || a?.getAttribute('href')
    if (href && webpage(href)) items.push(['在系统浏览器打开', () => host('launch', { path: href })])
    if (r) {
      items.push(['复制', () => copy(), 'Ctrl C'])
      const [from, to] = range(true)
      if (from !== to) {
        items.push(['复制为 Markdown', () => copyText(d.text.slice(from, to))])
        items.push(['复制为纯文本', () => copy('text')])
      }
      if (paper.current && mixedSelection(paper.current, wholePaper(r) ? null : r))
        items.push([
          '选择性复制…',
          () =>
            menu(x, y, [
              ['仅复制图片', () => copy('images')],
              ['仅复制文字', () => copy('text')],
              ['复制为富文本', () => copy('rich')],
            ]),
        ])
      return show(items, from, to)
    }
    if (img) {
      setPhoto(img)
      const match = pictureMatch(img)
      return show(imageItems(img), match ? match.index + match[0].length : atPoint(img, null))
    }
    if (edge && !edge.el.matches('.photo')) return show(insertItems(edge.at, valid, true), edge.at)
    if (a?.dataset.href && !web(a.dataset.href) && !a.dataset.href.startsWith('#')) {
      const src = a.dataset.href.split('#')[0]
      items.push([
        '在文件资源管理器中打开',
        async () => host('reveal', { path: await lookup(src, p.doc, !!a.dataset.wiki) }),
      ])
    }
    if (isEdit && a && b)
      items.push(
        [
          '编辑链接',
          () => {
            const old = a.dataset.href || a.getAttribute('href') || ''
            const isWiki = !!a.dataset.wiki
            const runs = a.querySelectorAll<HTMLElement>('[data-run]')
            const sec = a.closest<HTMLElement>('section[data-from]')
            const secBase = sec ? Number(sec.dataset.from) : b.from
            let linkFrom = -1
            let linkTo = -1
            if (runs.length && sec) {
              const firstRun = runs[0]
              const lastRun = runs[runs.length - 1]
              linkFrom = secBase + Number(firstRun.dataset.run)
              linkTo = secBase + Number(lastRun.dataset.run) + (lastRun.textContent?.length ?? 0)
            }
            const sliceFrom = linkFrom >= 0 && linkFrom >= b.from && linkTo <= b.to ? linkFrom : b.from
            const sliceTo = linkFrom >= 0 && linkFrom >= b.from && linkTo <= b.to ? linkTo : b.to
            const src = d.text.slice(sliceFrom, sliceTo)
            let label = a.textContent ?? ''
            let titleAttr = ''
            if (isWiki && src.startsWith('[[')) {
              const inner = src.slice(2, -2)
              const pipe = inner.indexOf('|')
              label = pipe >= 0 ? inner.slice(pipe + 1) : inner
            } else {
              const mLink = /^\[([^\]]*)\]\((<[^>]*>|[^\s)]+)(\s+(?:"[^"]*"|'[^']*'))?\)$/.exec(src)
              if (mLink) {
                label = mLink[1]
                titleAttr = mLink[3] ?? ''
              }
            }
            setEditLink({
              from: sliceFrom,
              to: sliceTo,
              text: d.text,
              label,
              href: old,
              isWiki,
              titleAttr,
            })
          },
        ],
        null,
      )
    if (!a && cell && isEdit && b?.type === 'table_open') {
      for (const label of tableCommands) {
        if (!['下方插入行', '右侧插入列', '删除行', '删除列'].includes(label)) continue
        if (label === '删除行' && cell.tagName === 'TH') continue
        if (label === '删除列' && cell.parentElement!.childElementCount === 1) continue
        items.push([label, () => operate(cell, label)])
      }
    }
    if (target.closest('button,input,.handles,.zoomGrip')) return
    const hit = document.caretRangeFromPoint(x, y)
    const position = atPoint(target, hit)
    if (a || target.closest('pre,code,.codebox,.diagramBlock,.expression,.mdLiteral,[data-math-at]'))
      return show(items, position)
    if (cell) return show(items, position, position, true)
    if (target.closest('.wide')) return show(items, position)
    const blank = blankOffset(target)
    if (blank !== undefined) return insertMenu(blank)
    // Chromium also returns the last character for a click in the far margin.
    // Keep the paragraph menu there and use the actual text hit for inline edits.
    if (b && hit && target.closest('section')?.contains(hit.startContainer)) {
      const caret = hit.getBoundingClientRect()
      if (
        caret.height &&
        Math.abs(x - caret.x) <= Math.max(12, caret.height / 2) &&
        y >= caret.top - 8 &&
        y <= caret.bottom + 8
      )
        return show([], position, position, true)
    }
    if (b && target.closest('blockquote,li')) return insertMenu(position)
    if (b && target.matches('section,.rendered,.rendered > :is(p,h1,h2,h3,h4,h5,h6)'))
      return insertMenu(b.from, position)
    if (paper.current && (target === paper.current || target === scroll.current)) {
      // Project a click in the side padding onto the same row, never onto
      // the last selection, which may be many screens away.
      const box = paper.current.getBoundingClientRect()
      const row = document.elementFromPoint(box.left + box.width / 2, y)
      if (row && paper.current.contains(row)) {
        const section = row.closest<HTMLElement>('section[data-from]')
        if (section) return insertMenu(blankOffset(row) ?? Number(section.dataset.from))
      }
      const first = paper.current.firstElementChild
      if (first && y < first.getBoundingClientRect().top) return insertMenu('start')
      return insertMenu(d.text.length)
    }
    if (target.matches('.empty,.sourceScroll,.sourceSheet')) return insertMenu(d.text.length)
    if (b) show([], position, position, true)
  }
  const moving = useRef<ReturnType<typeof dragMedia> | undefined>(undefined)
  const marker = useRef<HTMLDivElement>(null)
  useEffect(() => () => moving.current?.abort(), [p.doc, p.mode])
  function pointer(e: React.PointerEvent) {
    if (e.button || !e.isPrimary || composing.current) return
    if (scroll.current?.dataset.resizing || moving.current) return
    const el = e.target as HTMLElement,
      corner = el.dataset.corner,
      img = el.closest<HTMLElement>('.photo')
    const grip = el.closest<HTMLElement>('.zoomGrip')
    if (!grip && !corner) {
      const body = img ?? el.closest<HTMLElement>('[data-math-at]')
      if (!body || !marker.current || !scroll.current || d.missing || el.closest('button,.handles')) return
      const text = d.text
      const item = mediaItem(body, text)
      if (!item) return
      moving.current = dragMedia(e, {
        view: scroll.current,
        source: sourceView.current,
        marker: marker.current,
        text,
        blocks,
        item,
        resolve: offsetFor,
        start() {
          select(p)
          notes.dismiss()
        },
        commit(next) {
          if (text !== d.text || p.doc !== d.id) return toast('拖动期间正文发生变化，请重新拖动')
          const undo =
            input.current || (live && paper.current && selected(paper.current))
              ? range()[1]
              : item.block
                ? adjacentCaret(text, item.index, item.index + item.token.length)
                : item.index
          if (!isEdit) mode(p, 'edit')
          finish()
          // Leave the rendered equation intact. There need not be an
          // empty separator next to it.
          const at =
            item.block && !s.prefs.compareSource
              ? adjacentCaret(next.text, next.move.to, next.caret)
              : next.caret
          caret.current = { at, end: at, moved: item.block }
          edit(d, next.text, { origin: p, from: item.index, undoCaret: undo, move: next.move })
        },
      })
      moving.current.signal.addEventListener(
        'abort',
        () => {
          moving.current = undefined
        },
        { once: true },
      )
      return
    }
    select(p)
    notes.dismiss()
    if (grip) {
      setPhoto(null)
      return zoomDrag(e, grip, m, capture)
    }
    if (!corner || !img) return
    const rect = img.getBoundingClientRect(),
      old = img.style.width
    const parent = img.closest<HTMLElement>('p,li,td,th,section')!
    const style = getComputedStyle(parent)
    // Match the actual content box and CSS cap (including the space a
    // checkbox or unfinished list marker reserves). clientWidth rounds
    // fractional columns and includes padding, even at the size limit.
    const photoStyle = getComputedStyle(img)
    const reserved =
      Number(photoStyle.getPropertyValue('--photo-reserve-em')) * parseFloat(photoStyle.fontSize)
    const limit =
      parent.getBoundingClientRect().width -
      parseFloat(style.borderLeftWidth) -
      parseFloat(style.borderRightWidth) -
      parseFloat(style.paddingLeft) -
      parseFloat(style.paddingRight) -
      reserved
    const slope = rect.height / rect.width
    const projection = 1 / (1 + slope * slope)
    let width = rect.width
    resizeDrag(
      e,
      el,
      {
        initial: rect.width,
        minimum: Math.min(40, rect.width),
        maximum: Math.max(rect.width, limit),
        horizontal: corner.endsWith('w') ? -projection : projection,
        vertical: (corner.startsWith('n') ? -slope : slope) * projection,
        display(value) {
          width = value
          img.style.width = width + 'px'
        },
      },
      (cancel) => {
        if (cancel || Math.round(width) === Math.round(rect.width)) img.style.width = old
        else resize(img, String(Math.round(width)))
      },
    )
  }
  function atPoint(el: Element, pos: Range | null) {
    const blank = blankOffset(el)
    if (blank !== undefined) return blank
    const sec = el.closest<HTMLElement>('td[data-start],th[data-start],section')
    return sec && pos && sec.contains(pos.startContainer)
      ? offsetFor(pos.startContainer, pos.startOffset)
      : sec
        ? Number(sec.dataset.start ?? sec.dataset.from)
        : d.text.length
  }
  async function click(e: React.MouseEvent) {
    const el = e.target as HTMLElement,
      act = el.dataset.act,
      a = el.closest('a'),
      img = el.closest<HTMLElement>('.photo'),
      diagram = el.closest('.diagram'),
      tag = el.closest<HTMLElement>('mark[data-note]')
    const grip = el.closest<HTMLElement>('.zoomGrip')
    if (grip) {
      if (e.detail === 2) zoomKey(grip, m, 'Home')
      return
    }
    const language = el.closest<HTMLElement>('.languageToggle')
    const frame = el.closest('.diagramBlock')
    if (frame && act === 'diagramEdit') return editDiagram(frame)
    if (frame && diagram?.hasAttribute('data-problem') && !window.getSelection()?.toString())
      return editDiagram(frame)
    if (frame && act === 'diagramPreview') {
      if (!composing.current) showDiagram(frame)
      return
    }
    const chart = diagram?.querySelector('svg')
    if (chart) {
      const svg = chart.cloneNode(true) as SVGElement
      svg.style.maxWidth = 'none'
      svg.setAttribute('width', '1600')
      light(
        'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(new XMLSerializer().serializeToString(svg)),
      )
      return
    }
    if (language && !composing.current && !d.missing) {
      if (picker?.anchor === language) return showPicker(null)
      const block = blocks[Number(language.closest('section')?.dataset.block)]
      if (block?.type !== 'fence') return
      const header = fenceHeader(d.text, block.from)
      if (!header) return
      notes.dismiss()
      showPicker({ anchor: language, start: block.from, lang: header.lang, text: d.text, mode: p.mode })
      return
    }
    const tool = el.closest<HTMLElement>('.codeActions button')
    if (tool) {
      if (act === 'code') return copyFeedback(tool, tool.closest<HTMLElement>('.codebox')!, copyObject)
      if (act === 'formatCode') return prettyCode(tool)
      if (act === 'wrapCode') {
        const box = tool.closest<HTMLElement>('.codebox')
        if (box) {
          const wrapped = box.toggleAttribute('data-wrap')
          tool.textContent = wrapped ? '不换行' : '换行'
          tool.setAttribute('aria-pressed', String(wrapped))
        }
        return
      }
      return
    }
    // A checkbox can receive a click without collapsing a text selection.
    // Commit the Markdown edit before the general selection guard below.
    if (el.matches('input[type=checkbox]')) {
      e.preventDefault()
      const index = Number(el.dataset.start)
      if (!isEdit || raw || !Number.isInteger(index) || !/^\[[ xX]\]$/.test(d.text.slice(index, index + 3)))
        return
      const from = index + 1,
        to = index + 2
      const text = d.text[from] === ' ' ? 'x' : ' '
      const [undoCaret, undoEnd] = live && selection() ? range() : []
      // In comparison mode a preview selection must not replace the
      // writer's caret or undo range.
      if (input.current && selection()) window.getSelection()?.removeAllRanges()
      commit({ from, to, text, undoCaret, undoEnd }, false, input.current ? { from, to } : undefined)
      return
    }
    if (a) e.preventDefault()
    const sc = scroll.current
    const section = el.closest('section')
    const edge = edgeAt(el, e.clientX, e.clientY)
    if (
      e.detail === 2 &&
      !d.missing &&
      !raw &&
      !composing.current &&
      !el.closest('a,button,.photo,.diagram,[data-ui]:not(.expression:has(.formula) > .notation),input')
    ) {
      if (isEdit) {
        if (s.prefs.doubleClickExit === false) return
        const hit = document.caretRangeFromPoint(e.clientX, e.clientY)
        targetSpot.current =
          live && section && sc
            ? {
                at: Number(section.dataset.from),
                y: section.getBoundingClientRect().top - sc.getBoundingClientRect().top,
                line: (hit && readingLine(sc, section, hit, e.clientY)) || undefined,
              }
            : null
        mode(p, 'read')
        return
      }
      // The browser can snap an empty margin to unrelated nearby text.
      // Only a real block, source blank line or picture edge has a local anchor.
      const row = (edge?.el ?? el).closest('tr')
      const item =
        row ||
        edge?.el.closest('section') ||
        (el === section || el.classList.contains('rendered') ? null : section)
      const formula = el.closest<HTMLElement>('[data-math-at]')
      const math = formula && section ? formulaRange(formula, d.text) : undefined
      const mathRow =
        formula && math?.from !== undefined && math.to !== undefined
          ? tallFormulaPoint(formula, d.text, math.from, math.to, e.clientY)
          : undefined
      const hit = item && !edge && !formula ? document.caretRangeFromPoint(e.clientX, e.clientY) : null
      const mapped =
        hit && section?.contains(hit.startContainer) && !el.closest('[data-blank]')
          ? readingOffset(
              hit.startContainer,
              hit.startOffset,
              section,
              blocks[Number(section.dataset.block)],
              d.text,
            )
          : undefined
      const at = mathRow ?? math?.from ?? edge?.at ?? mapped ?? (item ? atPoint(el, hit) : d.text.length)
      const line = hit && mapped !== undefined ? hit.getBoundingClientRect() : null
      targetSpot.current = item
        ? {
            at,
            y: item.getBoundingClientRect().top - scroll.current!.getBoundingClientRect().top,
            row: row?.rowIndex,
            line: hit && section && sc ? readingLine(sc, section, hit, e.clientY) : undefined,
            lineY: mathRow !== undefined ? e.clientY : line?.height ? line.top + line.height / 2 : undefined,
            anchor: edge || formula || mapped !== undefined ? undefined : readAnchor(el, hit),
          }
        : 'end'
      mode(p, 'edit')
      begin(at, at, !!edge)
      return
    }
    if (
      !act &&
      ((selection() && (!img || window.getSelection()?.toString().trim())) || el.closest('textarea'))
    )
      return
    if (isEdit && edge) return begin(edge.at, edge.at, true)
    const blank = blankOffset(el)
    if (live && blank !== undefined && el.matches('[data-blank]'))
      return begin(blank, blank, false, el.classList.contains('afterBlock'))
    if (img) {
      if (act === 'retry') return retryPhoto(img)
      if (act === 'origin') return source(img.dataset.path!)
      if (el.dataset.corner) return
      window.getSelection()?.removeAllRanges()
      setPhoto(img)
      const match = pictureMatch(img)
      if (match && input.current)
        input.current.setSelectionRange(match.index + match[0].length, match.index + match[0].length)
      if (e.detail === 2) {
        notes.dismiss()
        light(img.dataset.path!, p.doc, match?.[0] || '')
      } else notes.picture(img)
      return
    }
    if (tag && (e.altKey || (!live && !a))) {
      notes.clickMark(tag, !isEdit && !e.altKey && e.detail === 1)
      return
    }
    if (a && (!live || e.ctrlKey))
      return follow(a.dataset.href || a.getAttribute('href') || '', p, !!a.dataset.wiki)
    if (!isEdit || raw) return
    if (live) {
      const empty = el.closest('pre')?.querySelector<HTMLElement>('.stop')
      if (empty) return begin(Number(section!.dataset.from) + Number(empty.dataset.run))
      const formula = el.closest<HTMLElement>('[data-math-at]')
      const mathAt = formula && formulaRange(formula, d.text).from
      if (mathAt != null) return begin(mathAt)
      const expr = el.closest('.expression')
      const token = expr?.querySelector<HTMLElement>('[data-run]')
      if (token && el.closest('.result'))
        return begin(
          Number(el.closest('section')?.dataset.from) +
            Number(token.dataset.run) +
            (token.textContent?.startsWith('$$') ? 2 : 1),
        )
      const cell = el.closest<HTMLTableCellElement>('td,th')
      if (cell && cell.dataset.start && !cell.contains(getSelection()?.focusNode ?? null))
        begin(Number(cell.dataset.start))
      if (
        e.button === 0 &&
        e.detail === 1 &&
        (el === paper.current || el === scroll.current) &&
        paper.current &&
        (document.activeElement !== paper.current || !selected(paper.current))
      ) {
        const box = paper.current.getBoundingClientRect()
        const midX = box.left + box.width / 2
        const row = document.elementFromPoint(midX, e.clientY)
        const hitSection =
          (row && paper.current.contains(row) ? row.closest<HTMLElement>('section[data-from]') : null) ??
          (sc ? nearest(e.clientY - sc.getBoundingClientRect().top + sc.scrollTop, true) : null)
        const first = paper.current.querySelector<HTMLElement>('section[data-from]')
        let at = d.text.length
        let afterBlock = false
        if (first && e.clientY < first.getBoundingClientRect().top) {
          at = 0
        } else if (hitSection) {
          const hit = document.caretRangeFromPoint(midX, e.clientY)
          at =
            (row && blankOffset(row)) ??
            (hit && hitSection.contains(hit.startContainer)
              ? offsetFor(hit.startContainer, hit.startOffset)
              : Number(hitSection.dataset.from))
          afterBlock = !!(row && elementOf(row)?.closest('.afterBlock'))
        } else {
          const last = paper.current.querySelector<HTMLElement>(
            '.paperGroup:last-of-type > section:last-of-type',
          )
          afterBlock = !!last?.querySelector('.afterBlock')
        }
        caret.current = { at, end: at, afterBlock }
        applyCaret(false)
      }
      return
    }
    if (section) begin(atPoint(el, document.caretRangeFromPoint(e.clientX, e.clientY)))
  }
  // Keep IME candidates out of the document, undo stack and autosave.
  // The committed text sees the same empty line as direct insertion.
  function sourceInput(el: HTMLTextAreaElement, composition?: SourceSelection) {
    const previous = composition ?? beforeInput.current
    const kind = !composition && beforeInput.current?.kind
    beforeInput.current = null
    const { value, selectionStart } = el
    const len = value.length - d.text.length
    const at = selectionStart - len
    const origin = previous?.at ?? Math.min(at, selectionStart)
    if (d.exit && len && Math.min(selectionStart, at) >= d.exit.start && at <= d.exit.end) {
      const from = Math.min(selectionStart, at)
      const text = value.slice(from, selectionStart)
      if (value === d.text.slice(0, from) + text + d.text.slice(at))
        return commit({ from, to: at, text, undoCaret: origin })
    }
    if (len < 0 && d.text[at - 1] === '\n') {
      const op = { from: selectionStart, to: at, text: '' }
      if (listCut(d.text, blocks, op) !== op && value === d.text.slice(0, selectionStart) + d.text.slice(at))
        return commit(op)
    }
    if (len > 0 && at > 0 && (d.text[at] === '\n' || at === d.text.length)) {
      const op = { from: at, to: at, text: value.slice(at, selectionStart) }
      if (
        separateParagraph(d.text, blocks, op) !== op &&
        value === d.text.slice(0, at) + op.text + d.text.slice(at)
      )
        return commit(op)
    }
    const typing =
      kind &&
      previous?.at === previous?.end &&
      ['insertText', 'deleteContentBackward', 'deleteContentForward'].includes(kind)
        ? { owner: input, kind, start: origin, end: selectionStart }
        : undefined
    // A text diff cannot tell which of two equal lines was deleted. The
    // post-input caret minus the length delta is the old end of this edit.
    const knownRange =
      previous &&
      at >= previous.end &&
      (composition || (kind && /^(insertText|insertLineBreak|insertParagraph|delete.*)$/.test(kind)))
    edit(d, value, {
      origin: p,
      from: knownRange ? Math.min(origin, selectionStart) : origin,
      to: knownRange ? at : undefined,
      typing,
      undoCaret: origin,
      undoEnd: previous?.end,
      undoBackward: previous?.direction === 'backward',
    })
  }
  function sourceEditor() {
    return (
      <div className="sheet source">
        <div
          ref={raw ? scroll : sourceView}
          className={'sourceScroll scroller' + (raw ? ' scroll' : '')}
          onScroll={(e) => (raw ? capture() : couple(e.currentTarget))}
          onDrop={(e) => onDrop(e).catch(warn)}
          onClick={(e) => {
            if (e.detail === 2 && !raw && !composing.current && !d.missing) mode(p, 'read')
          }}
          onContextMenu={context}
          onMouseUp={(e) => {
            if (!raw && !e.button && e.detail !== 2) setTimeout(notes.select, 5)
          }}
        >
          <div className="sourceSheet">
            <SourceMirror blocks={blocks} text={d.text} preedit={preedit} />
            <textarea
              className="writer"
              ref={input}
              spellCheck={false}
              placeholder="从这里开始写作…"
              aria-label="Markdown 编辑器"
              value={preedit ?? d.text}
              onCompositionStart={(e) => {
                beforeInput.current = null
                sourceStart.current = {
                  text: d.text,
                  ...sourceSelection(e.currentTarget),
                  release: holdSourceSelection(e.currentTarget),
                }
                composing.current = true
              }}
              onCompositionEnd={(e) => {
                const start = sourceStart.current
                sourceStart.current = null
                composing.current = false
                setPreedit(null)
                start?.release?.(!e.data && start.text === d.text)
                if (start?.text !== d.text) return toast('输入期间文档发生变化，请重新输入')
                if (!e.data) {
                  // Chromium has already removed the preedit range from the textarea.
                  // Restore the pre-composition selection before a trailing input can see it.
                  const el = e.currentTarget
                  el.value = start.text
                  el.setSelectionRange(start.at, start.end, start.direction)
                  return
                }
                if (!pairComposition(start.at, start.end, e.data)) sourceInput(e.currentTarget, start)
              }}
              onChange={(e) => {
                if (composing.current) setPreedit(e.currentTarget.value)
                else sourceInput(e.currentTarget)
              }}
              onKeyDown={(e) => {
                if (e.nativeEvent.isComposing || composing.current) return
                if ((e.key === 'Enter' || e.key === 'Backspace') && !e.ctrlKey && !e.altKey) {
                  const { selectionStart, selectionEnd } = e.currentTarget
                  const block = blocks.findLast((b) => b.from <= selectionStart)
                  if (e.key === 'Backspace' && !e.shiftKey && !e.metaKey) {
                    const clear = eraseEmptyFence(d.text, block, selectionStart, selectionEnd)
                    if (clear) {
                      e.preventDefault()
                      commit(clear)
                      return
                    }
                  }
                  const op =
                    block &&
                    (e.key === 'Enter'
                      ? (listEnter(d.text, selectionStart, selectionEnd, e.shiftKey, block) ??
                        (block.type === 'blockquote_open' &&
                          quoteEnter(d.text, selectionStart, selectionEnd, e.shiftKey, block)))
                      : selectionStart === selectionEnd &&
                        (selectionStart === d.text.length || d.text[selectionStart] === '\n') &&
                        listErase(d.text, selectionStart, block, true))
                  if (op) {
                    e.preventDefault()
                    commit(op)
                    return
                  }
                }
              }}
            />
          </div>
        </div>
        <Rail label="编辑区滚动条" view={raw ? scroll : sourceView} />
      </div>
    )
  }
  const search = useDocumentFind({
    searching,
    flash: !find && !isEdit && s.active === p.id ? flash : undefined,
    text: d.text,
    layout,
    paper,
    scroll,
    input,
    closeFind,
    pairedScroll,
    jump: (offset) => jump({ offset }),
    apply(op, currentMatch, matchEnd, backward) {
      // A source replacement must never run typing rules (list cleanup,
      // automatic spacing) or move focus out of the replacement field.
      const next = d.text.slice(0, op.from) + op.text + d.text.slice(op.to)
      if (next === d.text) return
      if (!isEdit) mode(p, 'edit')
      if (p.mode === 'read') return
      setPhoto(null)
      notes.dismiss()
      const at = op.spans[0].end
      caret.current = { at, end: at, background: true }
      edit(d, next, {
        origin: p,
        from: op.from,
        to: op.to,
        spans: op.spans,
        undoCaret: currentMatch,
        undoEnd: matchEnd,
        undoBackward: backward,
      })
    },
  })
  function dropPoint(e: React.DragEvent) {
    const view = e.currentTarget,
      x = e.clientX,
      y = e.clientY
    const box = view.getBoundingClientRect()
    if (view.classList.contains('sourceScroll')) {
      const hit = hitSource(view, x, y)
      if (hit)
        return {
          at: Math.min(d.text.length, atLine(d.text, hit.at)),
          y: hit.rect.top,
          x: box.left,
          width: box.width,
        }
    } else {
      const node = nearest(y - box.top + view.scrollTop, true)
      const block = blocks[Number(node?.dataset.block)]
      if (node && block) {
        const bounds = node.getBoundingClientRect()
        const row = document.elementFromPoint(x, y)?.closest('[data-blank]')
        if (row && node.contains(row)) {
          const at = blankOffset(row)
          if (at !== undefined)
            return { at, y: row.getBoundingClientRect().top, x: bounds.left, width: bounds.width }
        }
        if (block.type === 'paragraph_open') {
          const breaks = [...node.querySelectorAll('p>br')]
          if (breaks.length) {
            const src = d.text.slice(block.from, block.to).trimEnd()
            const lines = src.split('\n')
            if (lines.length === breaks.length + 1) {
              const edges = [
                bounds.top,
                ...breaks.map((br) => br.getBoundingClientRect().bottom),
                bounds.bottom,
              ]
              let i = 0
              while (i < lines.length && y > (edges[i] + edges[i + 1]) / 2) i++
              const at =
                i === lines.length
                  ? block.to
                  : block.from + lines.slice(0, i).reduce((n, line) => n + line.length + 1, 0)
              return { at, y: edges[i], x: bounds.left, width: bounds.width }
            }
          }
        }
        const after = y > bounds.top + bounds.height / 2
        return {
          at: after ? block.to : block.from,
          y: after ? bounds.bottom : bounds.top,
          x: bounds.left,
          width: bounds.width,
        }
      }
    }
    return { at: d.text.length, y: box.bottom - 6, x: box.left, width: box.width }
  }
  async function onDrop(e: React.DragEvent) {
    e.preventDefault()
    e.stopPropagation()
    if (!e.dataTransfer.files.length) return
    const at = dropPoint(e).at
    const target = { from: at, to: at, invalid: false }
    const release = trackInsertion(d, target)
    let paths: string[], str: string
    try {
      paths = await dropped(e.dataTransfer)
      str = paths.some(supported) ? '' : (await Promise.all(paths.map((x) => fileLink(x, d.id)))).join('\n\n')
    } catch (e) {
      return warn(e)
    } finally {
      release()
    }
    if (paths.some(supported)) return files(paths, p)
    if (!paths.length || d.missing) return
    if (d.id !== p.doc || docs[d.id] !== d || target.invalid || !actions[p.id])
      return toast('目标已变化，请重新拖入')
    if (actions[p.id].composing()) return toast('请先完成输入法输入后再拖入文件')
    actions[p.id].dropInsert?.(str, target)
  }
  const error = d.copyError
    ? (dirty(d) && m.path ? '另存未完成，自动保存已暂停。' : '另存未完成。') + d.copyError
    : d.error || (d.readError && '暂时无法读取原件，已保留上次打开的内容。')
  const backup = (d.copyError || d.error) && d.saveBackup
  return (
    <>
      {error && (
        <div className="problem">
          <TriangleAlert />
          <span title={d.readError && !d.copyError && !d.error ? d.readError : error}>
            {backup ? (d.copyError ? '另存未完成，目标文件已变化。' : '外部文件已变化，修改未保存。') : error}
          </span>
          {backup && <button onClick={() => host('reveal', { path: backup }).catch(warn)}>定位备份</button>}
          {d.copyError ? (
            <>
              <button disabled={d.busy} onClick={() => save(p.doc, 'copy')}>
                重新另存
              </button>
              {dirty(d) && m.path ? (
                <button disabled={d.busy} onClick={() => save(p.doc, 'save')}>
                  保存原稿
                </button>
              ) : (
                <button
                  disabled={d.busy}
                  onClick={() => {
                    delete d.copyError
                    emit()
                  }}
                >
                  关闭提示
                </button>
              )}
            </>
          ) : d.missing ? (
            <button onClick={() => relink(p.doc)}>重新定位</button>
          ) : d.readError && !d.error ? (
            <>
              {!dirty(d) && (
                <button disabled={d.busy} onClick={() => relink(p.doc)}>
                  重新定位
                </button>
              )}
              <button disabled={d.busy} onClick={() => save(p.doc, 'copy')}>
                另存
              </button>
            </>
          ) : (
            <>
              {!backup && <button onClick={() => save(p.doc, 'save')}>重试</button>}
              <button
                onClick={() => {
                  ui.compare = p.doc
                  emit()
                }}
              >
                对比版本
              </button>
              <button onClick={() => save(p.doc, 'copy')}>另存</button>
            </>
          )}
        </div>
      )}
      {search.panel}
      <div
        className={'sheets ' + p.mode}
        // Keep the viewport and measured note gutters when toggling in place.
        // Only the Markdown projection below needs fresh DOM.
        key={live ? 'read' : p.mode}
        onKeyDown={(e) => {
          if (
            searching &&
            e.key === 'Escape' &&
            !e.defaultPrevented &&
            !e.nativeEvent.isComposing &&
            !composing.current
          ) {
            e.preventDefault()
            e.stopPropagation()
            closeFind()
          }
        }}
      >
        {isEdit && !live && !d.missing && (
          <div className="sourceSide" style={{ width: raw ? '100%' : ratio * 100 + '%' }}>
            {sourceEditor()}
          </div>
        )}
        {isEdit && !raw && !live && !d.missing && (
          <div
            className="editDivider"
            title="拖动调整编辑与预览宽度，双击均分"
            onDoubleClick={() => setRatio(0.5)}
            onPointerDown={(e) => {
              const start = ratio,
                width = e.currentTarget.parentElement!.clientWidth
              resizeLayout(
                e,
                (dx) => setRatio(Math.max(0.22, Math.min(0.78, start + dx / width))),
                () => setRatio(start),
              )
            }}
          />
        )}
        {(!raw || d.missing) && (
          <div className="sheet preview">
            <div
              className="scroll scroller"
              ref={scroll}
              onScroll={(e) => {
                const view = e.currentTarget
                // A code drag captures its final bookmark on release. Keep
                // the original one intact for Escape and avoid saving frames.
                if (view.dataset.resizing === 'code') return couple(view)
                trimResizeEnd(view, paper.current)
                // Shrinking the scroll range can dispatch scroll before the
                // resize observer. Don't overwrite a reading bookmark with the
                // browser's forced position in the following paragraph.
                if (
                  !isEdit &&
                  !restoring.current &&
                  (applied.current?.y ?? p.spot.y) > view.scrollTop + 1 &&
                  !view.dataset.resizing &&
                  view.scrollTop + view.clientHeight >= view.scrollHeight - 1
                )
                  restore()
                capture(false)
                couple(view)
              }}
              onDragStart={(e) => {
                if ((e.target as Element).closest('.photo,[data-math-at],.zoomGrip')) e.preventDefault()
              }}
              onDrop={(e) => onDrop(e).catch(warn)}
              onMouseDown={(e) => {
                // The gutter prevents native selection changes. Release any old
                // selection here, before a new drag can establish its own range.
                if (
                  live &&
                  e.button === 0 &&
                  !e.shiftKey &&
                  selection() &&
                  edgeAt(e.target as HTMLElement, e.clientX, e.clientY)
                )
                  window.getSelection()?.removeAllRanges()
                if (
                  e.target === paper.current ||
                  e.target === scroll.current ||
                  (e.target as Element).closest('.codeActions,.languageToggle,.diagramBar,.diagram:has(svg)')
                )
                  e.preventDefault()
                if ((e.target as Element).closest('a')) e.stopPropagation()
              }}
              onContextMenu={context}
              onClick={(e) => click(e).catch(warn)}
              onPointerDown={pointer}
              onKeyDown={(e) => {
                const el = e.target as HTMLElement
                if (el.matches('.zoomGrip') && zoomKey(el, m, e.key)) {
                  e.preventDefault()
                  e.stopPropagation()
                }
              }}
              onMouseUp={(e) => {
                if (
                  e.button === 0 &&
                  e.detail !== 2 &&
                  !raw &&
                  !(e.target as Element).closest('button,[data-ui]')
                )
                  setTimeout(notes.select, 5)
              }}
            >
              <div
                className={'paper ' + p.mode + (live ? ' live' : '')}
                contentEditable={live || undefined}
                role={live ? 'textbox' : undefined}
                aria-multiline={live || undefined}
                aria-label={live ? '原位编辑' : undefined}
                suppressContentEditableWarning
                spellCheck={false}
                ref={paper}
                onScrollCapture={rememberTableScroll}
                onErrorCapture={async (e) => {
                  const i = e.target as HTMLImageElement,
                    el = i.closest<HTMLElement>('.photo')
                  if (!el) return
                  if (el.dataset.wiki && !el.dataset.tried) {
                    el.dataset.tried = '1'
                    const path = await lookup(el.dataset.src!, p.doc, true)
                    if (path !== el.dataset.path) {
                      el.dataset.path = path
                      i.src = imgUrl(path)
                      return
                    }
                  }
                  el.classList.add('failed')
                }}
              >
                {!d.missing && (
                  <RenderedBlocks
                    key={live ? 'read' : p.mode}
                    paper={paper}
                    blocks={blocks}
                    theme={s.prefs.theme}
                    revision={revision}
                  />
                )}
                {!isEdit && !d.text && !d.missing && (
                  <div className="empty">
                    空白文档<button onClick={() => mode(p, 'edit')}>开始编辑</button>
                  </div>
                )}
              </div>
              {!d.missing && !!m.notes.length && (
                <MarginNotes paper={paper} notes={m.notes} show={notes.show} pane={p} />
              )}
            </div>
            <ObjectCopy copy={copyObject} />
            <Rail label="正文滚动条" view={scroll} />
          </div>
        )}
      </div>
      <div className="dropLine" hidden ref={marker} />
      {cell?.isConnected && isEdit && !raw && s.active === p.id && !photo && !ui.menu && (
        <TableTools cell={cell} act={(action) => operate(cell, action).catch(warn)} />
      )}
      {live && s.active === p.id && !photo && !cell && (
        <Insert
          paper={paper}
          insert={(kind, at, replaceSlash) => void addBlock(kind, at, false, replaceSlash)}
          link={insertLink}
          slash={slash}
          onCloseSlash={() => setSlash(null)}
        />
      )}
      {editLink && (
        <Modal title="编辑链接" close={() => setEditLink(null)}>
          <form
            onSubmit={(e) => {
              e.preventDefault()
              const form = new FormData(e.currentTarget)
              const nextLabel = String(form.get('label') ?? '').trim()
              const nextHref = String(form.get('href') ?? '').trim()
              const snapshot = editLink
              setEditLink(null)
              if (!nextHref || d.text !== snapshot.text) {
                if (d.text !== snapshot.text) toast('文档已变化，请重新编辑链接')
                return
              }
              const formatDest = (dest: string) =>
                /[ ()<>]/.test(dest) ? '<' + dest.replace(/[<>]/g, '') + '>' : dest
              const updated = snapshot.isWiki
                ? nextLabel && nextLabel !== nextHref
                  ? '[[' + nextHref + '|' + nextLabel + ']]'
                  : '[[' + nextHref + ']]'
                : '[' + (nextLabel || nextHref) + '](' + formatDest(nextHref) + snapshot.titleAttr + ')'
              const orig = d.text.slice(snapshot.from, snapshot.to)
              if (updated !== orig) commit({ from: snapshot.from, to: snapshot.to, text: updated })
            }}
          >
            <label className="fieldRow">
              <span>显示文字</span>
              <input name="label" autoFocus defaultValue={editLink.label} />
            </label>
            <label className="fieldRow">
              <span>链接地址</span>
              <input name="href" defaultValue={editLink.href} />
            </label>
            <footer>
              <button type="button" onClick={() => setEditLink(null)}>
                取消
              </button>
              <button type="submit" className="primary">
                确定
              </button>
            </footer>
          </form>
        </Modal>
      )}
      {linkTarget && (
        <InternalLink
          doc={p.doc}
          blocks={blocks}
          close={(title, destination) => {
            setLinkTarget(null)
            const { from, to, text } = linkTarget
            if (text !== d.text) return toast('文档已更新，请重新选择插入位置')
            if (!destination || !title) {
              caret.current =
                live && lastSelection.current
                  ? lastSelection.current
                  : { at: from, end: to, backward: backwardSelection() }
              return
            }
            const label =
              text.slice(from, to) || title.replace(linkTarget.inCell ? /[\\\[\]|]/g : /[\\\[\]]/g, '\\$&')
            commit(linkEdit(text, from, to, '[' + label + '](' + destination + ')'))
          }}
        />
      )}
      {picker && (
        <Suspense fallback={null}>
          <LanguagePicker
            anchor={picker.anchor}
            initial={picker.lang}
            choose={chooseLanguage}
            close={(restore) => {
              showPicker(null)
              if (restore) {
                if (isEdit && lastSelection.current) begin(lastSelection.current.at, lastSelection.current.end)
                else picker.anchor.focus({ preventScroll: true })
              }
            }}
          />
        </Suspense>
      )}
      {notes.overlay}
      {s.active === p.id && notes.drawer}
      {!ui.focus && !d.missing && <WordCount blocks={blocks} text={d.text} mode={p.mode} />}
    </>
  )
}
