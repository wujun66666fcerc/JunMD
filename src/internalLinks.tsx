import { useId, useMemo, useState, useLayoutEffect } from 'react'
import { FileText, Hash } from 'lucide-react'
import { flushSync } from 'react-dom'
import { Modal } from './common'
import { source } from './content'
import type { Block } from './markdown'
import { list, meta, toast } from './store'
import { dir, stem } from './model'
import { useVirtualRows } from './virtualRows'
import { fragmentLink, headingIndex } from './headingIndex'

type Target =
  | { title: string; detail: string; section: string }
  | { title: string; detail: string; file: string }
  | { title: string; detail: string; url: string }
const rowHeight = 54

// Prefer an exact title or file name to a longer prefix, then match other
// names. Keep document order for equal matches and search paths last.
function matching(choices: Target[], query: string) {
  const q = query.trim().toLowerCase()
  if (!q) return choices
  const exact: Target[] = [],
    prefix: Target[] = [],
    part: Target[] = [],
    path: Target[] = []
  for (const target of choices) {
    const name = target.title.toLowerCase()
    if (name === q || ('file' in target && stem(name) === q)) exact.push(target)
    else if (name.startsWith(q)) prefix.push(target)
    else if (name.includes(q)) part.push(target)
    else if ('file' in target && target.detail.toLowerCase().includes(q)) path.push(target)
  }
  return exact.concat(prefix, part, path)
}

export function InternalLink({
  doc,
  blocks,
  close,
}: {
  doc: string
  blocks: Block[]
  close: (title?: string, destination?: string) => void
}) {
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const id = useId()
  const { list: rows, scrolled, indices, reveal, destination } = useVirtualRows(rowHeight, 8)
  const choices = useMemo(() => {
    const targets: Target[] = []
    const parents: Block[] = []
    const totals = new Map<string, number>()
    const seen = new Map<string, number>()
    const { entries } = headingIndex(blocks)
    for (const {
      block: { title },
    } of entries)
      totals.set(title, (totals.get(title) ?? 0) + 1)
    for (const { block, id } of entries) {
      while (parents.length && parents[parents.length - 1].level >= block.level) parents.pop()
      let detail = '本文 · H' + block.level
      if (totals.get(block.title)! > 1) {
        const n = (seen.get(block.title) ?? 0) + 1
        seen.set(block.title, n)
        detail = '第 ' + n + ' 处 · ' + (parents[parents.length - 1]?.title || detail)
      }
      targets.push({
        title: block.title,
        detail,
        section: id,
      })
      parents.push(block)
    }
    for (const item of list()) {
      if (!item.doc || item.doc === doc) continue
      const m = meta(item.doc)
      if (!m?.path) continue
      targets.push({
        title: m.name,
        detail: m.path,
        file: item.doc,
      })
    }
    return targets
  }, [doc, blocks])
  const results = useMemo(() => {
    const trimmed = query.trim()
    const base = matching(choices, query)
    if (/^(?:https?:\/\/|mailto:|www\.)/i.test(trimmed)) {
      const normalized = /^www\./i.test(trimmed) ? 'https://' + trimmed : trimmed
      return [{ title: trimmed, detail: '插入外部链接', url: normalized }, ...base]
    }
    return base
  }, [choices, query])
  const active = Math.min(index, results.length - 1)
  useLayoutEffect(() => {
    if (active >= 0) reveal(active)
  }, [results, active, reveal])
  function choose(target: Target) {
    if ('url' in target) return close(target.title, target.url)
    if ('section' in target) return close(target.title, fragmentLink(target.section))
    if (meta(target.file)?.path !== target.detail) {
      close()
      return toast('链接目标已变化，请重新选择')
    }
    close(target.title, '<' + source(target.detail, doc) + '>')
  }
  function navigate(e: React.KeyboardEvent<HTMLInputElement>) {
    if (
      e.nativeEvent.isComposing ||
      e.nativeEvent.keyCode === 229 ||
      e.ctrlKey ||
      e.metaKey ||
      e.altKey ||
      e.shiftKey ||
      active < 0
    )
      return
    if (e.key === 'Enter') {
      e.preventDefault()
      if (!e.repeat) choose(results[active])
      return
    }
    if (query && (e.key === 'Home' || e.key === 'End')) return
    const i = destination(e.key, active, results.length)
    if (i === undefined) return
    e.preventDefault()
    if (i === active) reveal(i)
    else setIndex(i)
  }
  function scroll(e: React.UIEvent<HTMLDivElement>) {
    const { scrollTop, clientHeight } = e.currentTarget
    const first = Math.ceil((scrollTop - 1) / rowHeight)
    const last = Math.floor((scrollTop + clientHeight + 1) / rowHeight) - 1
    const next = Math.max(first, Math.min(last, active))
    // A mouse scroll can put the Enter target completely out of sight.
    // Changing it runs reveal and measures the new range before paint.
    if (last >= first && next !== active && results[next]) flushSync(() => setIndex(next))
    else scrolled(e)
  }
  const title = '插入内链'
  return (
    <Modal
      title={title}
      heading={
        <>
          <strong>{title}</strong>
          {results.length > 0 && <small>{results.length.toLocaleString()} 项</small>}
        </>
      }
      close={() => close()}
    >
      <input
        role="combobox"
        aria-label="搜索章节或文档"
        aria-autocomplete="list"
        aria-controls={id}
        aria-expanded="true"
        aria-activedescendant={active >= 0 ? id + '-' + active : undefined}
        placeholder="输入本文标题或文档库文件名"
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
        }}
        onKeyDown={navigate}
      />
      <div className="linkResults" id={id} ref={rows} role="listbox" aria-label="内链目标" onScroll={scroll}>
        <div style={{ height: results.length * rowHeight, position: 'relative' }}>
          {indices(results.length, active).map((i) => {
            const target = results[i]
            return (
              <button
                type="button"
                title={'file' in target ? target.detail : undefined}
                key={i}
                id={id + '-' + i}
                tabIndex={-1}
                style={{ top: rowHeight * i, height: rowHeight }}
                role="option"
                aria-posinset={i + 1}
                aria-setsize={results.length}
                aria-selected={i === active}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(target)}
              >
                {'section' in target ? <Hash /> : <FileText />}
                <span>
                  {target.title}
                  {'file' in target ? (
                    <small className="linkFolder">{dir(target.detail)}</small>
                  ) : (
                    <small>{target.detail}</small>
                  )}
                </span>
              </button>
            )
          })}
        </div>
      </div>
      {!results.length && (
        <p role="status">
          {choices.length ? '未找到匹配的章节或文档' : '可以链接到本文的章节或文档库中的其他文件'}
        </p>
      )}
    </Modal>
  )
}
