import { useMemo, useRef, useState } from 'react'
import { Command, FileText, Hash, Heading, Search } from 'lucide-react'
import { Modal } from './common'
import { hint } from './shortcuts'
import {
  actions,
  active,
  browse,
  change,
  create,
  docs,
  emit,
  emitOverlay,
  hide,
  logicalPath,
  mode,
  open,
  openBrowser,
  openExport,
  openInSplit,
  s,
  save,
  split,
  toggleLibrary,
  toggleMaximizePane,
  ui,
  warn,
} from './store'

type Item = {
  key: string
  kind: 'doc' | 'cmd' | 'heading' | 'tag'
  title: string
  detail?: string
  shortcut?: string
  run: (alt: boolean) => void
}

function scanHeadings(text: string) {
  const out: { level: number; title: string; offset: number }[] = []
  let fence = ''
  let pos = 0
  while (pos < text.length) {
    const nl = text.indexOf('\n', pos)
    const end = nl < 0 ? text.length : nl
    const line = text.slice(pos, end).replace(/\r$/, '')
    const fm = /^ {0,3}(`{3,}|~{3,})/.exec(line)
    if (fm) {
      if (!fence) fence = fm[1]
      else if (fm[1][0] === fence[0] && fm[1].length >= fence.length && !line.slice(fm[0].length).trim())
        fence = ''
    } else if (!fence) {
      const hm = /^(#{1,6})[ \t]+(.+?)(?:[ \t]+#+)?$/.exec(line)
      if (hm) out.push({ level: hm[1].length, title: hm[2].trim(), offset: pos })
    }
    if (nl < 0) break
    pos = nl + 1
  }
  return out
}

function fuzzyScore(text: string, query: string) {
  const t = text.toLowerCase()
  const q = query.toLowerCase()
  const idx = t.indexOf(q)
  if (idx >= 0) return 100 - Math.min(idx, 60) - Math.min(t.length - q.length, 30)
  let qi = 0
  let gap = 0
  let last = -1
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) {
      if (last >= 0) gap += i - last - 1
      last = i
      qi++
    }
  }
  return qi === q.length ? Math.max(1, 50 - gap) : 0
}

export function CommandPalette() {
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)

  const close = () => {
    ui.commandPalette = false
    emitOverlay()
  }

  const items = useMemo<Item[]>(() => {
    const p = active()
    const d = docs[p.doc]
    const raw = query.trim()

    if (raw.startsWith('>')) {
      const q = raw.slice(1).trim()
      const all: Item[] = [
        {
          key: 'cmd-new',
          kind: 'cmd',
          title: '新建文档',
          shortcut: hint('new', s.shortcuts),
          run: () => void create(),
        },
        {
          key: 'cmd-open',
          kind: 'cmd',
          title: '打开文件',
          shortcut: hint('open', s.shortcuts),
          run: () => void browse(),
        },
        {
          key: 'cmd-search',
          kind: 'cmd',
          title: '全库搜索',
          shortcut: hint('search', s.shortcuts),
          run: () => {
            hide()
            ui.search = true
            emit()
          },
        },
        {
          key: 'cmd-mode',
          kind: 'cmd',
          title: p.mode === 'read' ? '切换到编辑模式' : '切换到阅读模式',
          shortcut: hint('edit', s.shortcuts),
          run: () => p.doc && docs[p.doc]?.kind === 'md' && mode(p, p.mode === 'read' ? 'edit' : 'read'),
        },
        {
          key: 'cmd-source',
          kind: 'cmd',
          title: p.mode === 'raw' ? '退出源码视图' : '切换源码视图',
          shortcut: hint('source', s.shortcuts),
          run: () => p.doc && docs[p.doc]?.kind === 'md' && mode(p, p.mode === 'raw' ? 'read' : 'raw'),
        },
        {
          key: 'cmd-save',
          kind: 'cmd',
          title: '保存当前文档',
          shortcut: hint('save', s.shortcuts),
          run: () => p.doc && docs[p.doc]?.kind === 'md' && void save(p.doc, 'save'),
        },
        {
          key: 'cmd-split-row',
          kind: 'cmd',
          title: '向右分屏',
          shortcut: hint('splitRight', s.shortcuts),
          run: () => split(p, 'row'),
        },
        {
          key: 'cmd-split-col',
          kind: 'cmd',
          title: '上下分栏',
          run: () => split(p, 'column'),
        },
        {
          key: 'cmd-max',
          kind: 'cmd',
          title: ui.maximizedPane === p.id ? '还原分区大小' : '最大化当前分区',
          shortcut: hint('maximizePane', s.shortcuts),
          run: () => toggleMaximizePane(p.id),
        },
        {
          key: 'cmd-focus',
          kind: 'cmd',
          title: ui.focus ? '退出专注阅读' : '进入专注阅读',
          shortcut: hint('focus', s.shortcuts),
          run: () => {
            ui.focus = !ui.focus
            hide()
          },
        },
        {
          key: 'cmd-library',
          kind: 'cmd',
          title: s.library ? '隐藏文档库' : '显示文档库',
          shortcut: hint('library', s.shortcuts),
          run: () => toggleLibrary(),
        },
        {
          key: 'cmd-notes',
          kind: 'cmd',
          title: ui.notes ? '关闭私人笔记' : '打开私人笔记',
          shortcut: hint('notes', s.shortcuts),
          run: () => {
            ui.prefs = false
            ui.notes = !ui.notes
            emitOverlay()
          },
        },
        {
          key: 'cmd-export',
          kind: 'cmd',
          title: '导出当前文档',
          shortcut: hint('export', s.shortcuts),
          run: () => p.doc && openExport(p.doc),
        },
        {
          key: 'cmd-browser',
          kind: 'cmd',
          title: '打开内置浏览器',
          run: () => openBrowser('', p, !!(p.doc || p.browser)),
        },
        {
          key: 'cmd-settings',
          kind: 'cmd',
          title: '打开设置中心',
          shortcut: hint('settings', s.shortcuts),
          run: () => {
            hide()
            ui.settings = true
            emit()
          },
        },
        {
          key: 'cmd-theme-auto',
          kind: 'cmd',
          title: '主题：跟随系统',
          run: () => {
            s.prefs.theme = 'auto'
            change()
          },
        },
        {
          key: 'cmd-theme-light',
          kind: 'cmd',
          title: '主题：浅色',
          run: () => {
            s.prefs.theme = 'light'
            change()
          },
        },
        {
          key: 'cmd-theme-dark',
          kind: 'cmd',
          title: '主题：深色',
          run: () => {
            s.prefs.theme = 'dark'
            change()
          },
        },
        {
          key: 'cmd-theme-warm',
          kind: 'cmd',
          title: '主题：护眼暖纸',
          run: () => {
            s.prefs.theme = 'warm'
            change()
          },
        },
      ]
      if (!q) return all
      return all
        .map((item) => ({ item, score: fuzzyScore(item.title, q) }))
        .filter((x) => x.score > 0)
        .sort((a, b) => b.score - a.score)
        .map((x) => x.item)
    }

    if (raw.startsWith('@')) {
      const q = raw.slice(1).trim()
      if (!d || d.kind !== 'md' || d.missing) return []
      const headings = scanHeadings(d.text)
      return headings
        .filter((h) => !q || fuzzyScore(h.title, q) > 0)
        .slice(0, 80)
        .map((h, i) => ({
          key: 'h-' + h.offset + '-' + i,
          kind: 'heading',
          title: h.title,
          detail: 'H' + h.level,
          run: () => actions[p.id]?.jump({ offset: h.offset, focus: true }),
        }))
    }

    if (raw.startsWith('#')) {
      const q = raw.slice(1).trim()
      const counts = new Map<string, number>()
      for (const m of Object.values(s.records)) {
        if (m.removedFromLibrary) continue
        for (const t of m.tags) counts.set(t, (counts.get(t) ?? 0) + 1)
      }
      const list = [...counts.entries()]
        .filter(([t]) => !q || fuzzyScore(t, q) > 0)
        .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
      if (q && counts.has(q)) {
        return Object.values(s.records)
          .filter((m) => !m.removedFromLibrary && m.tags.includes(q))
          .map((m) => ({
            key: 'doc-' + m.id,
            kind: 'doc',
            title: m.name,
            detail: logicalPath(m.id),
            run: (alt) =>
              void (alt ? openInSplit(m.id, 'row') : open(m.id, p)).catch(warn),
          }))
      }
      return list.slice(0, 50).map(([tag, count]) => ({
        key: 'tag-' + tag,
        kind: 'tag',
        title: '#' + tag,
        detail: count + ' 篇文档',
        run: () => setQuery('#' + tag),
      }))
    }

    const recent = new Map((s.recent ?? []).map((id, i) => [id, i]))
    const docsList = Object.values(s.records).filter((m) => !m.removedFromLibrary)
    const scored = docsList
      .map((m) => {
        const pathLabel = logicalPath(m.id)
        const tagText = m.tags.join(' ')
        const score = raw
          ? Math.max(
              fuzzyScore(m.name, raw) * 2,
              fuzzyScore(pathLabel, raw),
              tagText ? fuzzyScore(tagText, raw) : 0,
            )
          : recent.has(m.id)
            ? 200 - recent.get(m.id)!
            : 1
        return { m, pathLabel, score }
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score || a.m.name.localeCompare(b.m.name))
      .slice(0, 40)

    return scored.map(({ m, pathLabel }) => ({
      key: 'doc-' + m.id,
      kind: 'doc',
      title: m.name,
      detail: m.tags.length ? pathLabel + ' · ' + m.tags.map((t) => '#' + t).join(' ') : pathLabel,
      run: (alt) => void (alt ? openInSplit(m.id, 'row') : open(m.id, p)).catch(warn),
    }))
  }, [query])

  const activeIndex = Math.min(selected, Math.max(0, items.length - 1))

  function execute(item: Item | undefined, alt = false) {
    if (!item) return
    if (item.kind === 'tag') {
      item.run(alt)
      setSelected(0)
      return
    }
    close()
    item.run(alt)
  }

  return (
    <Modal title="命令面板" className="paletteDialog" close={close}>
      <div className="paletteInputWrap">
        <Search size={15} aria-hidden />
        <input
          autoFocus
          aria-label="命令面板搜索"
          placeholder="输入文档名快速打开 · > 命令 · @ 标题 · # 标签"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value)
            setSelected(0)
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'ArrowDown') {
              e.preventDefault()
              const next = Math.min(items.length - 1, activeIndex + 1)
              setSelected(next)
              listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
            } else if (e.key === 'ArrowUp') {
              e.preventDefault()
              const next = Math.max(0, activeIndex - 1)
              setSelected(next)
              listRef.current?.children[next]?.scrollIntoView({ block: 'nearest' })
            } else if (e.key === 'Enter') {
              e.preventDefault()
              execute(items[activeIndex], e.altKey)
            }
          }}
        />
      </div>
      <div className="paletteList" role="listbox" ref={listRef}>
        {!items.length && <div className="paletteEmpty">没有匹配项</div>}
        {items.map((item, i) => {
          const Icon =
            item.kind === 'cmd'
              ? Command
              : item.kind === 'heading'
                ? Heading
                : item.kind === 'tag'
                  ? Hash
                  : FileText
          return (
            <button
              key={item.key}
              type="button"
              role="option"
              aria-selected={i === activeIndex}
              className={'paletteItem' + (i === activeIndex ? ' active' : '')}
              onMouseEnter={() => setSelected(i)}
              onClick={(e) => execute(item, e.altKey)}
            >
              <Icon size={14} aria-hidden />
              <span className="paletteTitle">{item.title}</span>
              {item.detail && <span className="paletteDetail">{item.detail}</span>}
              {item.shortcut && <kbd>{item.shortcut}</kbd>}
            </button>
          )
        })}
      </div>
      <div className="paletteHint">
        <span>Enter 打开</span>
        <span>Alt+Enter 分屏打开</span>
        <span>&gt; 命令</span>
        <span>@ 标题</span>
        <span># 标签</span>
      </div>
    </Modal>
  )
}
