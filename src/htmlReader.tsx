import {
  ChevronDown,
  ChevronUp,
  Contrast,
  ExternalLink,
  Link2,
  MessageSquarePlus,
  MessageSquareText,
  Minus,
  Plus,
  RotateCw,
  Trash2,
  X,
} from 'lucide-react'
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { host } from './bridge'
import { Btn, usePopupPosition } from './common'
import { decode, type Mark, type Pane, pdf, supported, uid, webpage } from './model'
import {
  colors,
  colorsBar,
  MemoField,
  MemoPopup,
  NoteList,
  NotePopup,
  Pens,
  point,
  type Point,
} from './notes'
import type { OutlineHeading } from './outline'
import { rememberReading } from './cloudSession'
import {
  actions,
  ask,
  change,
  docs,
  emit,
  managed,
  menu,
  meta,
  open,
  openBrowser,
  importDocuments,
  linkedFile,
  relink,
  s,
  toast,
  ui,
} from './store'
import { resolveKey } from './shortcuts'
import { TagEditor, TagList, type TagEntry } from './tags'
import './htmlReader.css'

const docOrigin = 'https://doc.junmd.test'

type FrameSelection = {
  quote: string
  at: number
  before: string
  after: string
  rect: { left: number; top: number; right: number; bottom: number; width: number; height: number }
}

function HtmlFindBar({
  query,
  setQuery,
  count,
  index,
  onPrev,
  onNext,
  onClose,
}: {
  query: string
  setQuery: (q: string) => void
  count: number
  index: number
  onPrev: () => void
  onNext: () => void
  onClose: () => void
}) {
  const panel = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  usePopupPosition(panel, (el) => {
    const area = el.parentElement!.getBoundingClientRect()
    return { x: area.right - 12 - el.offsetWidth, y: area.top + 10 }
  })
  useLayoutEffect(() => {
    input.current?.select()
  }, [])
  return (
    <div
      className="find pop"
      role="search"
      ref={panel}
      onKeyDown={(e) => {
        if (e.key === 'Escape' && !e.nativeEvent.isComposing) {
          e.preventDefault()
          e.stopPropagation()
          onClose()
        }
      }}
    >
      <div className="findFields">
        <input
          ref={input}
          autoFocus
          aria-label="查找当前 HTML"
          placeholder="查找当前 HTML"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
              e.preventDefault()
              if (e.shiftKey) onPrev()
              else onNext()
            }
          }}
        />
        <small role="status">{query ? (count ? index + 1 + ' / ' + count : '0 / 0') : ''}</small>
        <Btn label="上一个" disabled={!count} onClick={onPrev}>
          <ChevronUp />
        </Btn>
        <Btn label="下一个" disabled={!count} onClick={onNext}>
          <ChevronDown />
        </Btn>
        <Btn label="关闭查找" onClick={onClose}>
          <X />
        </Btn>
      </div>
    </div>
  )
}

export function HtmlReader({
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
  const frameRef = useRef<HTMLIFrameElement>(null)
  const wrapRef = useRef<HTMLDivElement>(null)
  const entryRef = useRef<TagEntry>(null)
  const attachRef = useRef<Mark | null>(null)
  const headingsRef = useRef<(OutlineHeading & { y?: number })[]>([])
  const readyRef = useRef(false)

  const [reloadKey, setReloadKey] = useState(0)
  const [zoom, setZoom] = useState(1)
  const [darkFilter, setDarkFilter] = useState(false)
  const [color, setColor] = useState(colors[0])
  const [sel, setSel] = useState<FrameSelection | null>(null)
  const [bubble, setBubble] = useState<(Point & { note: Mark; draft?: boolean }) | null>(null)
  const [findOpen, setFindOpen] = useState(false)
  const [findQuery, setFindQuery] = useState('')
  const [findCount, setFindCount] = useState(0)
  const [findIndex, setFindIndex] = useState(0)
  const [showSideNotes, setShowSideNotes] = useState(true)
  const [linkedId, setLinkedId] = useState('')
  const [positions, setPositions] = useState<Record<string, number>>({})

  const memoNotes = m.notes
    .filter((n) => n.memo.trim())
    .slice()
    .sort((a, b) => (positions[a.id] ?? 1e9) - (positions[b.id] ?? 1e9))
  const visibleNotes = bubble?.draft ? [...m.notes, bubble.note] : m.notes

  const post = useCallback(
    (payload: Record<string, unknown>) => {
      const win = frameRef.current?.contentWindow
      if (!win || !d?.channel) return
      win.postMessage({ __junmd: d.channel, ...payload }, docOrigin)
    },
    [d?.channel],
  )

  // Notes change in place, while a draft gets a new array on every positions reply.
  // Only changes to the marks themselves should repaint the frame.
  const marks = visibleNotes.map(({ id, quote, at, before, after, repeat, kind, color }) => ({
    id,
    quote,
    at,
    before,
    after,
    repeat,
    kind,
    color,
  }))
  const noteKey = JSON.stringify(marks)
  const pushNotes = useCallback(() => {
    if (!readyRef.current) return
    post({ type: 'applyNotes', notes: marks })
  }, [post, noteKey])

  useEffect(() => {
    pushNotes()
  }, [pushNotes])

  useEffect(() => {
    if (readyRef.current) post({ type: 'zoom', value: zoom })
  }, [zoom, post])

  useEffect(() => {
    if (readyRef.current) post({ type: 'darkFilter', value: s.prefs.theme === 'dark' && darkFilter })
  }, [darkFilter, s.prefs.theme, post])

  useEffect(() => {
    if (!findOpen) {
      post({ type: 'clearFind' })
      setFindCount(0)
      setFindIndex(0)
      return
    }
    const timer = window.setTimeout(() => {
      post({ type: 'find', query: findQuery })
    }, 90)
    return () => clearTimeout(timer)
  }, [findOpen, findQuery, post])

  // Receive verified postMessage events from the isolated HTML iframe.
  useEffect(() => {
    if (!d?.channel) return
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== docOrigin || e.source !== frameRef.current?.contentWindow) return
      const data = e.data
      if (!data || data.__junmd !== d.channel) return
      const box = frameRef.current?.getBoundingClientRect()
      const toScreen = (rect: FrameSelection['rect']) =>
        new DOMRect((box?.left ?? 0) + rect.left, (box?.top ?? 0) + rect.top, rect.width, rect.height)
      switch (data.type) {
        case 'ready':
          readyRef.current = true
          pushNotes()
          if (zoom !== 1) post({ type: 'zoom', value: zoom })
          if (s.prefs.theme === 'dark' && darkFilter) post({ type: 'darkFilter', value: true })
          if (p.spot.y > 0) post({ type: 'scrollTo', y: p.spot.y })
          break
        case 'outline': {
          const items = Array.isArray(data.items) ? data.items : []
          headingsRef.current = items
          setOutlineItems(items)
          break
        }
        case 'positions':
          if (data.positions && typeof data.positions === 'object') setPositions(data.positions)
          break
        case 'notesLocated':
          if (Array.isArray(data.located)) {
            for (const row of data.located) {
              const target = m.notes.find((n) => n.id === row.id)
              if (target && Number.isSafeInteger(row.at)) target.at = row.at
            }
          }
          break
        case 'selectionEnded':
          setSel(null)
          break
        case 'selection':
          if (typeof data.quote === 'string' && data.quote.trim() && data.rect) {
            setSel({
              quote: data.quote,
              at: Number(data.at) || 0,
              before: String(data.before || ''),
              after: String(data.after || ''),
              rect: data.rect,
            })
          }
          break
        case 'openNote': {
          const found = m.notes.find((n) => n.id === data.id)
          if (!found || !data.rect) break
          attachRef.current = null
          setSel(null)
          const area = wrapRef.current?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
          setBubble({ ...point({ rect: toScreen(data.rect), area }), note: found })
          break
        }
        case 'hoverNote':
          setLinkedId(typeof data.id === 'string' ? data.id : '')
          break
        case 'findResult':
          setFindCount(Number(data.count) || 0)
          setFindIndex(Number(data.index) || 0)
          break
        case 'scroll': {
          const y = Number(data.y) || 0
          const ratio = Number(data.ratio) || 0
          let activeHeading = 0
          for (const h of headingsRef.current) {
            if ((h.y ?? 0) <= y + 120) activeHeading = h.from
            else break
          }
          setOffset(activeHeading)
          p.spot = { y, offset: activeHeading, dy: 0, ratio }
          rememberReading(p)
          break
        }
        case 'linkMenu': {
          const href = data.href
          if (
            box &&
            typeof href === 'string' &&
            webpage(href) &&
            Number.isFinite(data.x) &&
            Number.isFinite(data.y)
          )
            menu(box.left + data.x, box.top + data.y, [
              ['在系统浏览器打开', () => host('launch', { path: href })],
            ])
          break
        }
        case 'link':
          if (typeof data.href === 'string') {
            if (data.external) {
              if (webpage(data.href)) openBrowser(data.href, p, true)
            } else if (typeof data.rawHref === 'string' && m?.path) {
              const [filePart, ...hashParts] = data.rawHref.split('#')
              const heading = decode(hashParts.join('#'))
              if (!filePart) break
              const targetPath = linkedFile(filePart, m.id)
              if (supported(targetPath)) {
                void host<boolean>('exists', { path: targetPath })
                  .then(async (ok) => {
                    if (!ok) return toast('找不到链接目标：' + targetPath)
                    const pageMatch = pdf(targetPath) ? heading.match(/^page=(\d+)$/i) : null
                    const jump = pageMatch
                      ? { offset: Number(pageMatch[1]) }
                      : heading
                        ? { heading }
                        : { offset: 0 }
                    const [target] = await importDocuments([targetPath])
                    if (target && p.doc === m.id) void open(target.id, p, jump)
                  })
                  .catch(() => {})
              }
            }
          }
          break
        case 'shortcut': {
          const id = resolveKey(
            {
              key: String(data.key || ''),
              code: String(data.code || ''),
              ctrlKey: !!data.ctrlKey,
              shiftKey: !!data.shiftKey,
              altKey: !!data.altKey,
              metaKey: false,
              isComposing: false,
            },
            s.shortcuts,
          )
          if (data.key === 'Escape') {
            if (findOpen) setFindOpen(false)
            else if (sel || bubble) dismiss()
            else if (ui.focus) {
              ui.focus = false
              emit()
            }
          } else if (id === 'find' || id === 'replace') setFindOpen(true)
          else if (id === 'search') {
            ui.search = true
            emit()
          } else if (id === 'outline') toggleOutline(true)
          else if (id === 'focus') {
            ui.focus = !ui.focus
            emit()
          } else if (id === 'library') {
            s.library = !s.library
            change()
          }
          break
        }
      }
    }
    window.addEventListener('message', onMessage)
    return () => window.removeEventListener('message', onMessage)
  }, [
    d?.channel,
    m,
    p,
    post,
    pushNotes,
    zoom,
    darkFilter,
    setOffset,
    setOutlineItems,
    toggleOutline,
    findOpen,
    sel,
    bubble,
  ])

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
      quote: sel.quote,
      before: sel.before,
      after: sel.after,
      at: sel.at,
    }
    note.quote = sel.quote
    note.before = sel.before
    note.after = sel.after
    note.at = sel.at
    const box = frameRef.current?.getBoundingClientRect()
    const area = wrapRef.current?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
    const rect = new DOMRect(
      (box?.left ?? 0) + sel.rect.left,
      (box?.top ?? 0) + sel.rect.top,
      sel.rect.width,
      sel.rect.height,
    )
    if (write) {
      const existing = m.notes.findLast((item) => item.at === note.at && item.quote === note.quote)
      setBubble({ note: existing ?? note, ...point({ rect, area }), draft: !existing })
    } else if (attaching) setBubble({ note, ...point({ rect, area }) })
    else m.notes.push(note)
    attachRef.current = null
    setSel(null)
    post({ type: 'clearSelection' })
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

  // Register pane actions so global search, outline and shortcuts work seamlessly.
  useEffect(() => {
    actions[p.id] = {
      capture: () => {},
      draftCursor: () => undefined,
      resumeEditor: () => frameRef.current?.focus(),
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
          post({ type: 'flashNote', id: j.note })
          return
        }
        if (j.heading) {
          post({ type: 'scrollHeadingText', title: j.heading })
          return
        }
        if (j.offset !== undefined) {
          post({ type: 'scrollHeading', index: j.offset })
          return
        }
        if (j.word) {
          setFindOpen(true)
          setFindQuery(j.word)
        }
      },
      find: () => setFindOpen(true),
      dismissFind: () => setFindOpen(false),
      finish: dismiss,
      insert: () => {},
    }
    return () => {
      delete actions[p.id]
    }
  }, [p, post, toggleOutline, sel, bubble])

  const activeNote = bubble?.note
  const box = frameRef.current?.getBoundingClientRect()
  const area = wrapRef.current?.getBoundingClientRect() ?? new DOMRect(0, 0, innerWidth, innerHeight)
  const selOrigin = sel
    ? {
        rect: new DOMRect(
          (box?.left ?? 0) + sel.rect.left,
          (box?.top ?? 0) + sel.rect.top,
          sel.rect.width,
          sel.rect.height,
        ),
        area,
      }
    : null

  return (
    <div
      className="htmlRoot"
      onMouseDown={(e) => {
        if (!(e.target as Element).closest('.pop,.htmlSideNotes')) {
          if (sel) setSel(null)
          if (bubble) dismiss()
        }
      }}
    >
      <div className="htmlBar" role="toolbar" aria-label="HTML 阅读工具栏">
        <Btn
          label="重新加载页面"
          onClick={() => {
            readyRef.current = false
            setReloadKey((k) => k + 1)
          }}
        >
          <RotateCw />
        </Btn>
        <Btn label="缩小" onClick={() => setZoom((z) => Math.max(0.6, Number((z - 0.1).toFixed(1))))}>
          <Minus />
        </Btn>
        <span className="htmlZoomLabel">{Math.round(zoom * 100)}%</span>
        <Btn label="放大" onClick={() => setZoom((z) => Math.min(2, Number((z + 0.1).toFixed(1))))}>
          <Plus />
        </Btn>
        {s.prefs.theme === 'dark' && (
          <Btn
            label={darkFilter ? '恢复网页原色' : '网页暗色反色'}
            on={darkFilter}
            onClick={() => setDarkFilter(!darkFilter)}
          >
            <Contrast />
          </Btn>
        )}
        {memoNotes.length > 0 && (
          <button
            className={'htmlMemoToggle' + (showSideNotes ? ' on' : '')}
            onClick={() => setShowSideNotes(!showSideNotes)}
            aria-pressed={showSideNotes}
          >
            <MessageSquareText size={14} aria-hidden />
            心得 ({memoNotes.length})
          </button>
        )}
        <Btn
          label="在系统浏览器中打开"
          onClick={() => {
            if (m?.path) void host('launch', { path: m.path }).catch(() => {})
          }}
        >
          <ExternalLink />
        </Btn>
      </div>

      <div className="htmlBody" ref={wrapRef}>
        {d.missing ? (
          <div className="pdfStatus">
            <strong>找不到 HTML 原文件</strong>
            <span>{d.error || m.path}</span>
            <button onClick={() => void relink(p.doc)}>重新定位原文件</button>
          </div>
        ) : (
          <div className="htmlFrameWrap">
            <iframe
              key={reloadKey + ':' + d.url}
              ref={frameRef}
              className="htmlFrame"
              title={m.name}
              src={d.url}
              sandbox="allow-scripts allow-same-origin allow-forms allow-modals allow-popups-to-escape-sandbox"
            />
          </div>
        )}

        {!d.missing && memoNotes.length > 0 && showSideNotes && (
          <aside className="htmlSideNotes" aria-label="本页心得">
            <header>
              <span>心得 · {memoNotes.length}</span>
            </header>
            {memoNotes.map((note) => (
              <button
                key={note.id}
                className="htmlMemoCard"
                data-linked={linkedId === note.id ? '1' : undefined}
                style={{ borderLeftColor: note.color }}
                onPointerEnter={() => {
                  setLinkedId(note.id)
                  post({ type: 'hoverNote', id: note.id })
                }}
                onPointerLeave={() => {
                  setLinkedId('')
                  post({ type: 'hoverNote', id: '' })
                }}
                onClick={(e) => {
                  post({ type: 'flashNote', id: note.id })
                  const rect = e.currentTarget.getBoundingClientRect()
                  setBubble({ ...point({ rect, area }), note })
                }}
              >
                <b>{note.quote}</b>
                <span>{note.memo}</span>
                <TagList labels={note.tags} selected="" />
              </button>
            ))}
          </aside>
        )}

        {findOpen && (
          <HtmlFindBar
            query={findQuery}
            setQuery={setFindQuery}
            count={findCount}
            index={findIndex}
            onPrev={() => post({ type: 'find', query: findQuery, delta: -1 })}
            onNext={() => post({ type: 'find', query: findQuery, delta: 1 })}
            onClose={() => setFindOpen(false)}
          />
        )}

        {sel && selOrigin && (
          <NotePopup className="pop annotator" origin={selOrigin} onMouseDown={(e) => e.preventDefault()}>
            {attachRef.current ? (
              <>
                <button
                  className="primary"
                  onClick={() => attachRef.current && createOrAttachMark(attachRef.current.kind)}
                >
                  关联到此处
                </button>
                <button
                  onClick={() => {
                    cancelAttach()
                    dismiss()
                  }}
                >
                  取消关联
                </button>
              </>
            ) : (
              <>
                <span>
                  <Pens choose={createOrAttachMark} />
                  <button className="writeMemo" onClick={() => createOrAttachMark('highlight', true)}>
                    <MessageSquarePlus aria-hidden />
                    写心得
                  </button>
                </span>
                <i />
                <span>{colorsBar(color, setColor)}</span>
              </>
            )}
          </NotePopup>
        )}

        {bubble && activeNote && (
          <MemoPopup origin={bubble} key={activeNote.id} dismiss={dismiss} updateNote={updateNote}>
            <MemoField note={activeNote} onChange={updateNote} />
            <TagEditor
              ref={entryRef}
              label="笔记标签"
              value={activeNote.tags}
              search={(name) => {
                if (!managed(p.doc)) return toast('请先将文档加入文档库')
                dismiss()
                ui.requestedTag = name
                ui.search = true
                emit()
              }}
              onChange={(next) => {
                activeNote.tags = next
                updateNote()
              }}
            />
            {!bubble.draft && (
              <footer>
                <button
                  onClick={() => {
                    dismiss()
                    attachRef.current = activeNote
                    toast('请在 HTML 页面重新选择文字，点击「关联到此处」。按 Esc 取消')
                  }}
                >
                  <Link2 aria-hidden />
                  重新关联
                </button>
                <button
                  data-danger
                  onClick={async () => {
                    if (
                      await ask(
                        '删除心得？',
                        '将一并删除这处标记、心得和标签。HTML 原文件不受影响。',
                        undefined,
                        ['删除', '取消'],
                        true,
                      )
                    ) {
                      m.notes = m.notes.filter((x) => x !== activeNote)
                      setBubble(null)
                      change(m)
                    }
                  }}
                >
                  <Trash2 aria-hidden />
                  删除心得
                </button>
              </footer>
            )}
          </MemoPopup>
        )}

        {ui.notes && s.active === p.id && (
          <NoteList
            notes={m.notes}
            open={(item) => {
              const found = m.notes.find((n) => n.id === item.id)
              if (!found) return
              ui.notes = false
              emit()
              actions[p.id]?.jump({ note: found.id })
            }}
          />
        )}
      </div>
    </div>
  )
}
