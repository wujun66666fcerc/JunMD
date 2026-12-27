import { Pencil, Plus, Tag, Trash2, X } from 'lucide-react'
import { type Ref, useImperativeHandle, useMemo, useRef, useState } from 'react'
import { Btn, Modal } from './common'
import { type Meta, tags } from './model'
import { ask, change, emit, list, meta, ui } from './store'

const collator = new Intl.Collator('zh-CN', { numeric: true })
export function tagIndex(records: Meta[]) {
  const index = new Map<string, { documents: number; notes: number }>()
  function count(labels: string[], field: 'documents' | 'notes') {
    for (const name of labels) {
      const entry = index.get(name) ?? { documents: 0, notes: 0 }
      entry[field]++
      index.set(name, entry)
    }
  }
  for (const m of records) {
    count(m.tags, 'documents')
    for (const note of m.notes) count(note.tags, 'notes')
  }
  return new Map(
    [...index].sort(
      ([a, x], [b, y]) => y.documents + y.notes - x.documents - x.notes || collator.compare(a, b),
    ),
  )
}

export function TagList({ labels, selected }: { labels?: string[]; selected?: string }) {
  if (!labels?.length) return null
  return (
    <div className="tagRow">
      {labels.map((name) => (
        <small key={name} className="tagChip" title={name} data-selected={name === selected || undefined}>
          {name}
        </small>
      ))}
    </div>
  )
}

// Suggestions and bulk operations share the search scope. Records retained for
// files removed from the library must neither leak names nor be modified.
function libraryRecords() {
  return list().flatMap((row) => (row.doc && meta(row.doc) ? [meta(row.doc)] : []))
}
export type TagEntry = { commit: () => string[] }
export function TagEditor({
  label,
  value,
  onChange,
  search,
  ref,
}: {
  ref: Ref<TagEntry>
  label: string
  value: string[]
  onChange: (next: string[]) => void
  search?: (name: string) => void
}) {
  const [draft, setDraft] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const known = useMemo(() => [...tagIndex(libraryRecords()).keys()], [])
  const words = tags(draft)
  const term = words[0]?.toLowerCase() ?? ''
  const suggestions =
    words.length > 1
      ? []
      : known.filter((t) => !value.includes(t) && t.toLowerCase().includes(term)).slice(0, 6)
  function add(names: string[]) {
    const next = [...new Set([...value, ...names])]
    if (next.length !== value.length) onChange(next)
    setDraft('')
    return next
  }
  // Commit before closing instead of on mouse-down. In a short viewport a
  // new row on blur would move the intended button before the click arrives.
  useImperativeHandle(ref, () => ({ commit: () => (draft ? add(words) : value) }))
  return (
    <div
      className="tagEditor"
      onMouseDown={(e) => {
        if ((e.target as Element).closest('button')) e.preventDefault()
      }}
    >
      <div className="tagField">
        <Tag aria-hidden />
        <input
          ref={input}
          aria-label={label}
          autoComplete="off"
          placeholder="添加标签，回车确认"
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onPaste={(e) => {
            const text = e.clipboardData.getData('text/plain')
            if (!/[,，\r\n]/.test(text)) return
            e.preventDefault()
            const el = e.currentTarget
            add(tags(draft.slice(0, el.selectionStart ?? 0) + text + draft.slice(el.selectionEnd ?? 0)))
          }}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return
            if (e.key === 'Enter' && !e.ctrlKey) {
              e.preventDefault()
              add(words)
            } else if (e.key === 'Escape' && draft) {
              e.preventDefault()
              e.stopPropagation()
              setDraft('')
            }
          }}
          onBlur={(e) => {
            if (draft && e.relatedTarget instanceof HTMLTextAreaElement) add(words)
          }}
        />
        <Btn
          label="添加标签"
          onClick={() => {
            if (words.length) add(words)
            input.current?.focus()
          }}
        >
          <Plus />
        </Btn>
      </div>
      {!!value.length && (
        <div className="tagRow" aria-label="已选标签">
          {value.map((name) => (
            <span className="tagChip" key={name}>
              {search ? (
                <button
                  className="tagText"
                  aria-label={'检索标签 ' + name}
                  data-tip={'检索标签 ' + name}
                  onClick={() => search(name)}
                >
                  <span>{name}</span>
                </button>
              ) : (
                <span title={name}>{name}</span>
              )}
              <button
                className="removeTag"
                data-tip={'移除标签 ' + name}
                aria-label={'移除标签 ' + name}
                onClick={() => {
                  onChange(value.filter((t) => t !== name))
                  input.current?.focus()
                }}
              >
                <X />
              </button>
            </span>
          ))}
        </div>
      )}
      {!!suggestions.length && (
        <div className="tagRow suggestions" aria-label="可用标签">
          {suggestions.map((name) => (
            <button
              key={name}
              title={name}
              aria-label={'添加标签 ' + name}
              onClick={() => {
                add([name])
                input.current?.focus()
              }}
            >
              <Plus />
              <span>{name}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

export function editTags(id: string, note?: string) {
  ui.tagEditor = { id, note }
  emit()
}
export function TagDialog({ id, note }: { id: string; note?: string }) {
  const m = meta(id)
  const target = note ? m.notes.find((n) => n.id === note) : m
  const [value, setValue] = useState(target?.tags ?? [])
  const entry = useRef<TagEntry>(null)
  const title = note ? '笔记标签' : '文档标签'
  function close() {
    ui.tagEditor = null
    emit()
  }
  return (
    <Modal title={title} close={close}>
      <div className="tagTarget">{m.name}</div>
      <TagEditor ref={entry} label={title} value={value} onChange={setValue} />
      <footer>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          onClick={() => {
            if (target) target.tags = entry.current?.commit() ?? value
            ui.tagEditor = null
            change(m)
          }}
        >
          完成
        </button>
      </footer>
    </Modal>
  )
}

export function TagManager({
  index,
  close,
  select,
  changed,
}: {
  index: ReturnType<typeof tagIndex>
  close: () => void
  select: (name: string) => void
  changed: (from: string, to: string) => void
}) {
  const [query, setQuery] = useState('')
  const shown = [...index].filter(([name]) => name.toLowerCase().includes(query.trim().toLowerCase()))
  async function update(name: string, scope: string, remove = false) {
    let next = ''
    if (remove) {
      if (
        !(await ask(
          '移除标签？',
          '从文档库的' + scope + '中移除「' + name + '」。保留文档、摘录和心得。',
          undefined,
          ['移除', '取消'],
          true,
        ))
      )
        return
    } else {
      const raw = await ask('重命名标签', '将同步修改文档库的' + scope + '。', name)
      if (raw === null) return
      const names = tags(raw)
      if (names.length !== 1 || /[,，\r\n]/.test(raw)) {
        await ask('请输入一个标签名称', '名称不能为空，不能包含逗号或换行。', undefined, ['知道了'])
        return
      }
      next = names[0]
      if (next === name) return
      if (
        index.has(next) &&
        !(await ask(
          '合并标签？',
          '将' + scope + '中的「' + name + '」合并到「' + next + '」，重复标签只保留一个。',
          undefined,
          ['合并', '取消'],
        ))
      )
        return
    }
    for (const m of libraryRecords()) {
      for (const target of [m, ...m.notes]) {
        if (!target.tags.includes(name)) continue
        target.tags = [...new Set(target.tags.map((t) => (t === name ? next : t)).filter(Boolean))]
      }
    }
    setQuery('')
    changed(name, next)
    change()
  }
  return (
    <Modal title="管理标签" close={close}>
      <input
        aria-label="查找标签"
        placeholder="查找文档和笔记标签"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="tagManager">
        {shown.map(([name, counts]) => {
          const scope = counts.documents + ' 篇文档 · ' + counts.notes + ' 条笔记'
          return (
            <div key={name}>
              <button aria-label={'筛选 ' + name} onClick={() => select(name)}>
                <Tag />
                <span>
                  {name}
                  <small>{scope}</small>
                </span>
              </button>
              <Btn label={'重命名 ' + name} onClick={() => update(name, scope)}>
                <Pencil />
              </Btn>
              <Btn label={'移除 ' + name} onClick={() => update(name, scope, true)}>
                <Trash2 />
              </Btn>
            </div>
          )
        })}
        {!shown.length && (
          <p>{index.size ? '没有匹配的标签' : '在文档菜单或笔记中添加标签后，即可在这里管理。'}</p>
        )}
      </div>
    </Modal>
  )
}
