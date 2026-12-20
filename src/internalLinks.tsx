import { useMemo, useRef, useState, useLayoutEffect } from 'react'
import { FileText, Hash } from 'lucide-react'
import { Modal } from './common'
import { source } from './content'
import type { Block } from './markdown'
import { list, meta } from './store'

function slug(text: string) {
  return text
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .replace(/\s+/g, '-')
}
// Use the same suffix rules for generated links and typed anchors.
export function* headings(blocks: Block[]) {
  const taken = new Set<string>()
  const counts = new Map<string, number>()
  for (const block of blocks) {
    if (!block.level || !block.title) continue
    const base = slug(block.title) || block.title
    let n = counts.get(base) ?? 0
    let id = base
    while (taken.has(id)) id = base + '-' + ++n
    counts.set(base, n)
    taken.add(id)
    yield { block, id }
  }
}
export function findHeading(blocks: Block[], fragment: string) {
  const id = slug(fragment) || fragment
  for (const item of headings(blocks)) if (item.id === id || item.block.title === fragment) return item.block
}

type Target = { title: string; detail: string; destination: string; section: boolean }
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
  const [limit, setLimit] = useState(60)
  const rows = useRef<HTMLDivElement>(null)
  const choices = useMemo(() => {
    const targets: Target[] = []
    const parents: Block[] = []
    const totals = new Map<string, number>()
    const seen = new Map<string, number>()
    for (const { level, title } of blocks) if (level && title) totals.set(title, (totals.get(title) ?? 0) + 1)
    for (const { block, id } of headings(blocks)) {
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
        destination: '#' + encodeURIComponent(id),
        section: true,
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
        destination: '<' + source(m.path, doc) + '>',
        section: false,
      })
    }
    return targets
  }, [doc, blocks])
  const results = useMemo(() => {
    const search = query.trim().toLowerCase()
    return search
      ? choices.filter(
          (t) =>
            t.title.toLowerCase().includes(search) || (!t.section && t.detail.toLowerCase().includes(search)),
        )
      : choices
  }, [choices, query])
  useLayoutEffect(() => {
    rows.current?.querySelector('[aria-selected=true]')?.scrollIntoView({ block: 'nearest' })
  }, [index, query])
  return (
    <Modal title="插入内链" close={() => close()}>
      <input
        aria-label="搜索章节或文档"
        placeholder="输入本文标题或文档库文件名"
        autoComplete="off"
        value={query}
        onChange={(e) => {
          setQuery(e.target.value)
          setIndex(0)
          setLimit(60)
        }}
        onKeyDown={(e) => {
          if (e.nativeEvent.isComposing || !results.length) return
          if (e.key === 'Enter') {
            e.preventDefault()
            close(results[index].title, results[index].destination)
          }
          if (['ArrowDown', 'ArrowUp'].includes(e.key)) {
            e.preventDefault()
            const next = Math.max(0, Math.min(results.length - 1, index + (e.key === 'ArrowUp' ? -1 : 1)))
            setIndex(next)
            if (next >= limit) setLimit(limit + 60)
          }
        }}
      />
      <div
        className="linkResults"
        ref={rows}
        role="listbox"
        aria-label="内链目标"
        onScroll={(e) => {
          const el = e.currentTarget
          if (limit < results.length && el.scrollTop + el.clientHeight > el.scrollHeight - 88)
            setLimit(limit + 60)
        }}
      >
        {results.slice(0, limit).map(({ title, detail, section, destination }, i) => (
          <button
            type="button"
            key={destination}
            role="option"
            aria-selected={i === index}
            onClick={() => close(title, destination)}
          >
            {section ? <Hash /> : <FileText />}
            <span>
              {title}
              <small>{detail}</small>
            </span>
          </button>
        ))}
        {!results.length && (
          <p>{choices.length ? '未找到匹配的章节或文档' : '可以链接到本文的章节或文档库中的其他文件'}</p>
        )}
      </div>
      {results.length > 60 && <small>共 {results.length} 项，可继续输入关键词筛选</small>}
    </Modal>
  )
}
