import { Search, Tags, X } from 'lucide-react'
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useReducer, useRef, useState } from 'react'
import { host } from './bridge'
import { Snippet } from './searchSnippet'
import {
  locateResult,
  searchCatalog,
  scanLibrary,
  visibleResults,
  type CatalogEntry,
  type Source,
  type Result,
  type Results,
} from './librarySearch'
import { Btn, containTab } from './common'
import { reveal } from './library'
import { editTags, tagIndex, TagList, TagManager } from './tags'
import { docKind, type DocKind, flatten, panes } from './model'
import { cachedPdfText } from './pdfEngine'
import {
  active,
  actions,
  docs,
  emit,
  externalBlocked,
  load,
  menu,
  meta,
  open,
  openInSplit,
  relink,
  s,
  toast,
  ui,
  warn,
} from './store'

const emptyResults: Results = { word: '', quick: [], bodies: [], count: 0 }
type Filters = { q: string; folder: string; tag: string; kind: '' | DocKind }
let savedFilters: Filters = { q: '', folder: '', tag: '', kind: '' }
type ItemProps = Result & {
  i: number
  count: number
  name: string
  file: string
  selected: boolean
  tag: string
  word: string
  go: (r: Result, splitPane?: boolean) => void
  reload: () => void
}
const SearchItem = memo(function SearchItem({
  i,
  count,
  name,
  file,
  selected,
  tag,
  word,
  go,
  reload,
  ...r
}: ItemProps) {
  return (
    <button
      role="option"
      id={'library-hit-' + i}
      aria-selected={selected}
      aria-posinset={i + 1}
      aria-setsize={count}
      tabIndex={-1}
      title={[file, r.path, r.snippet, r.labels?.join('、')]
        .filter((text, index, all) => text && all.indexOf(text) === index)
        .join('\n')}
      onContextMenu={(e) => {
        e.preventDefault()
        menu(e.clientX, e.clientY, [
          docs[r.id]?.missing
            ? [
                '重新定位',
                async () => {
                  await relink(r.id)
                  reload()
                },
              ]
            : ['在文件资源管理器中打开', () => reveal(r.id)],
          [r.note ? '编辑笔记标签' : '编辑文档标签', () => editTags(r.id, r.note)],
        ])
      }}
      onAuxClick={(e) => {
        if (e.button === 1) {
          e.preventDefault()
          go(r, true)
        }
      }}
      onClick={(e) => go(r, e.altKey)}
    >
      <div>
        <b>
          <Snippet text={name} word={word} />
        </b>
        <small>
          {r.path}
          {r.note ? ' · 笔记' : ''}
        </small>
      </div>
      {r.snippet && (
        <span>
          <Snippet text={r.snippet} word={word} highlight={r.highlight} context />
        </span>
      )}
      <TagList labels={r.labels} selected={tag} />
    </button>
  )
})

// Mouse-wheel and scrollbar users can resume with the keyboard on a visible
// row. Manual scrolling itself must never snap to an off-screen selection.
function visibleRow(box: HTMLElement, index: number) {
  const rows = box.children,
    current = rows[index]
  if (!current) return index
  const viewport = box.getBoundingClientRect(),
    item = current.getBoundingClientRect()
  const above = item.bottom <= viewport.top
  if (!above && item.top < viewport.bottom) return index
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1,
      bounds = rows[mid].getBoundingClientRect()
    if (above ? bounds.top < viewport.top : bounds.bottom <= viewport.bottom) lo = mid + 1
    else hi = mid
  }
  return Math.max(0, Math.min(rows.length - 1, above ? lo : lo - 1))
}

const pageSize = 60
export function GlobalSearch() {
  const [filters, update] = useReducer((prev: Filters, patch: Partial<Filters>) => {
    savedFilters = { ...prev, ...patch }
    return savedFilters
  }, savedFilters)
  return ui.search ? <SearchDialog {...filters} update={update} /> : null
}
function SearchDialog({ q, folder, tag, kind, update }: Filters & { update: (patch: Partial<Filters>) => void }) {
  const scrollRaf = useRef(0)
  useEffect(() => () => cancelAnimationFrame(scrollRaf.current), [])
  const [revision, refresh] = useState(0)
  const [managing, setManaging] = useState(false)
  const [found, setFound] = useState<Results>(emptyResults),
    [selected, select] = useState(0),
    [limit, setLimit] = useState(pageSize)
  const [busy, setBusy] = useState(false),
    [unread, setUnread] = useState<string[]>([]),
    [unindexedPdfs, setUnindexedPdfs] = useState<string[]>([]),
    [indexingPdfs, setIndexingPdfs] = useState(false)
  const input = useRef<HTMLInputElement>(null)
  const results = useRef<HTMLDivElement>(null)
  const request = useRef(0)
  const revealRow = useRef(false)
  // The query survives dismissal. The catalog and the result DOM only
  // exist while searching. Resolve names in one pass over the library.
  const catalog = useMemo(() => {
    const rows = flatten(s.tree)
    const folders = new Map<string, string>()
    const entries: CatalogEntry[] = []
    for (const { node, parents } of rows) {
      if (!node.doc) {
        folders.set(node.id, node.name)
        continue
      }
      const record = meta(node.doc)
      if (record && (!kind || docKind(record.path || record.name) === kind))
        entries.push({ record, parents, path: parents.map((k) => folders.get(k)).join(' / ') || '文档库' })
    }
    return { rows, folders, entries, labels: tagIndex(entries.map((item) => item.record)) }
  }, [revision, s.tree, ui.tagEditor, kind])
  function filterTag(name: string) {
    update({ tag: name, folder: '', q: '' })
    setManaging(false)
    input.current?.focus()
  }
  useLayoutEffect(() => {
    const before = document.activeElement,
      pane = active(),
      origin = pane.doc
    if (ui.requestedTag) {
      filterTag(ui.requestedTag)
      ui.requestedTag = ''
    }
    input.current?.select()
    return () =>
      queueMicrotask(() => {
        if (
          !(before instanceof HTMLElement) ||
          !before.isConnected ||
          pane !== active() ||
          origin !== pane.doc ||
          ui.search
        )
          return
        if (document.activeElement !== document.body && document.activeElement !== before) return
        if (before.matches('.live,.writer')) actions[pane.id]?.resumeEditor()
        else before.focus({ preventScroll: true })
      })
  }, [])
  const word = q.trim()
  const result = useMemo(
    () => (word === found.word ? visibleResults(found, limit) : []),
    [found, limit, word],
  )
  useLayoutEffect(
    () => () => {
      request.current++
    },
    [word, tag, folder, revision],
  )
  useLayoutEffect(() => {
    if (revealRow.current) results.current?.children[selected]?.scrollIntoView({ block: 'nearest' })
    revealRow.current = false
  }, [selected])
  useLayoutEffect(() => {
    const { entries, folders, labels } = catalog
    if (folder && !folders.has(folder)) {
      update({ folder: '' })
      return
    }
    if (tag && !labels.has(tag)) {
      update({ tag: '' })
      return
    }
    let stop = false
    results.current!.scrollTop = 0
    setLimit(pageSize)
    select(0)
    setUnread([])
    const { hits, files } = searchCatalog(entries, word, folder, tag)
    setFound({ word, quick: hits, bodies: [], count: hits.length })
    setBusy(files.length > 0)
    if (!files.length) return
    const skipped: string[] = []
    const pdfSkipped: string[] = []
    const visible = new Set(panes(s.layout).map((p) => p.doc))
    async function read({ id }: Source) {
      const d = docs[id],
        m = meta(id)
      if (!m) return
      const fileKind = docKind(m.path || m.name)
      if (fileKind === 'pdf') {
        const cached = d?.hash ? cachedPdfText(id, d.hash) : undefined
        if (cached) return cached.join('\n')
        pdfSkipped.push(id)
        return undefined
      }
      if (fileKind === 'md' && d && !d.missing && (visible.has(id) || externalBlocked(m) || !m.path))
        return d.text
      try {
        const op = fileKind === 'html' ? 'readSearchText' : 'read'
        return (await host<{ text: string }>(op, { path: m.path })).text.replace(/\r\n?/g, '\n')
      } catch {}
      skipped.push(m.path)
    }
    const timer = window.setTimeout(() => {
      scanLibrary(
        files,
        word,
        read,
        () => stop,
        (bodies, count, done) => {
          setFound({ word, quick: hits, bodies, count: hits.length + count })
          if (done) {
            setUnread(skipped)
            setUnindexedPdfs(pdfSkipped)
            setBusy(false)
          }
        },
      ).catch((e) => {
        if (!stop) {
          setBusy(false)
          warn(e)
        }
      })
    }, 120)
    return () => {
      stop = true
      clearTimeout(timer)
    }
  }, [catalog, word, folder, tag])
  const reload = useCallback(() => refresh((n) => n + 1), [])
  const go = useCallback(
    async (r: Result, splitPane = false) => {
      if (splitPane) {
        ui.search = false
        emit()
        return openInSplit(r.id, 'row')
      }
      const id = ++request.current
      const jump = r.note ? { note: r.note } : r.offset !== undefined ? { offset: r.offset, word } : undefined
      function wanted() {
        if (!ui.search || request.current !== id) return false
        const d = docs[r.id]
        if (!jump || jump.offset === undefined || !d || d.missing || d.kind !== 'md') return true
        const at = locateResult(d.text, r, word)
        if (at === undefined) {
          reload()
          input.current?.focus()
          toast('正文已变化，请从更新后的结果中选择')
          return false
        }
        jump.offset = at
        return true
      }
      return open(r.id, active(), jump, { refresh: !!meta(r.id)?.path, wanted })
    },
    [word, reload],
  )
  async function indexPdfsNow() {
    if (indexingPdfs || !unindexedPdfs.length) return
    setIndexingPdfs(true)
    try {
      const { openPdfDocument, extractPageText, rememberPdfPageText } = await import('./pdfEngine')
      for (const id of unindexedPdfs) {
        await load(id)
        const d = docs[id]
        if (!d?.url || d.missing) continue
        const pdfDoc = await openPdfDocument(d.url)
        try {
          for (let i = 1; i <= pdfDoc.numPages; i++) {
            const text = await extractPageText(pdfDoc, i)
            rememberPdfPageText(id, d.hash, pdfDoc.numPages, i, text)
          }
        } finally {
          await pdfDoc.destroy()
        }
      }
      toast('已建立 PDF 全文索引')
      reload()
    } catch (e) {
      warn(e)
    } finally {
      setIndexingPdfs(false)
    }
  }
  const { rows, labels } = catalog
  return (
    <div
      className="searchShade"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) {
          ui.search = false
          emit()
        }
      }}
    >
      <div
        className="pop global"
        role="dialog"
        aria-modal="true"
        aria-label="全库搜索"
        onKeyDown={containTab}
      >
        <header>
          <Search />
          <input
            ref={input}
            aria-label="搜索文档、摘录与心得"
            role="combobox"
            aria-autocomplete="list"
            aria-controls="library-results"
            aria-expanded={true}
            aria-activedescendant={result[selected] ? 'library-hit-' + selected : undefined}
            onKeyDown={(e) => {
              if (
                e.nativeEvent.isComposing ||
                e.nativeEvent.keyCode === 229 ||
                e.ctrlKey ||
                e.metaKey ||
                e.shiftKey
              )
                return
              if (!result[selected]) return
              if (e.key === 'Enter') {
                e.preventDefault()
                if (!e.repeat) void go(result[selected], e.altKey)
              } else if (!e.altKey && (e.key === 'ArrowDown' || e.key === 'ArrowUp')) {
                e.preventDefault()
                const i = Math.max(0, Math.min(found.count - 1, selected + (e.key === 'ArrowUp' ? -1 : 1)))
                if (i >= limit) setLimit(limit + pageSize)
                if (i !== selected) {
                  request.current++
                  revealRow.current = true
                }
                select(i)
              }
            }}
            placeholder="搜索文档、摘录、心得或标签"
            value={q}
            onChange={(e) => update({ q: e.target.value })}
          />
          <Btn
            label="关闭"
            onClick={() => {
              ui.search = false
              emit()
            }}
          >
            <X />
          </Btn>
        </header>
        <div className="filters">
          <select aria-label="分类" value={folder} onChange={(e) => update({ folder: e.target.value })}>
            <option value="">全部分类</option>
            {rows
              .filter((r) => !r.node.doc)
              .map(({ node, parents }) => (
                <option key={node.id} value={node.id}>
                  {'　'.repeat(parents.length) + node.name}
                </option>
              ))}
          </select>
          <select aria-label="标签" value={tag} onChange={(e) => update({ tag: e.target.value })}>
            <option value="">全部标签</option>
            {[...labels.keys()].map((x) => (
              <option value={x} key={x}>
                #{x}
              </option>
            ))}
          </select>
          <select aria-label="类型" value={kind} onChange={(e) => update({ kind: e.target.value as '' | DocKind })}>
            <option value="">全部类型</option>
            <option value="md">Markdown</option>
            <option value="pdf">PDF</option>
            <option value="html">HTML</option>
          </select>
          <button className="manageTags" onClick={() => setManaging(true)}>
            <Tags />
            管理标签
          </button>
          <small title={unread.join('\n')} role="status">
            {busy
              ? '查找中…'
              : found.count + ' 条结果' + (unread.length ? ' · ' + unread.length + ' 篇未读取' : '')}
          </small>
          {!busy && unindexedPdfs.length > 0 && (
            <button
              type="button"
              className="pdfIndexPill"
              disabled={indexingPdfs}
              onClick={() => void indexPdfsNow()}
            >
              {indexingPdfs ? '正在索引…' : `另有 ${unindexedPdfs.length} 份 PDF 未建索引 · 立即索引`}
            </button>
          )}
        </div>
        <div
          className="scroller results"
          role="listbox"
          id="library-results"
          aria-label="搜索结果"
          ref={results}
          aria-busy={busy}
          onScroll={(e) => {
            const box = e.currentTarget
            if (scrollRaf.current) return
            scrollRaf.current = requestAnimationFrame(() => {
              scrollRaf.current = 0
              const next = visibleRow(box, selected)
              if (next !== selected) select(next)
              if (limit < found.count && box.scrollHeight - box.scrollTop - box.clientHeight < box.clientHeight)
                setLimit((value) => value + pageSize)
            })
          }}
        >
          {!busy && !result.length && <div className="empty">没有找到匹配的已管理文档</div>}
          {result.map((r, i) => {
            const m = meta(r.id)
            return (
              m && (
                <SearchItem
                  {...r}
                  key={i}
                  i={i}
                  name={m.name}
                  file={m.path}
                  selected={selected === i}
                  count={busy ? -1 : found.count}
                  tag={tag}
                  word={word}
                  go={go}
                  reload={reload}
                />
              )
            )
          })}
        </div>
      </div>
      {managing && (
        <TagManager
          index={labels}
          close={() => setManaging(false)}
          select={filterTag}
          changed={(from, to) => {
            if (tag === from) update({ tag: to })
            refresh((value) => value + 1)
          }}
        />
      )}
    </div>
  )
}
