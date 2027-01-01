import { useState } from 'react'
import { RotateCcw, Search } from 'lucide-react'
import { s, change } from './store'
import {
  actions,
  aliases,
  binding,
  bindings,
  chord,
  indexBindings,
  reserved,
  type Action,
  type Overrides,
} from './shortcuts'
import './shortcuts.css'

const groups = ['全部', ...new Set(actions.map((id) => bindings[id][2]))]
export function ShortcutSettings({
  draft,
  setDraft,
  close,
}: {
  draft: Overrides
  setDraft: (draft: Overrides) => void
  close: () => void
}) {
  const [group, setGroup] = useState('全部')
  const [query, setQuery] = useState('')
  const [record, setRecord] = useState<Action>()
  const [message, setMessage] = useState('')
  const matches = actions.filter((id) => {
    const [label, , category] = bindings[id]
    return (
      (group === '全部' || group === category) &&
      [label, category, binding(id, draft), extra(id)]
        .join(' ')
        .toLowerCase()
        .includes(query.trim().toLowerCase())
    )
  })
  function extra(id: Action) {
    if (id === 'indent') return 'Tab'
    if (id === 'outdent') return 'Shift+Tab'
    if (draft[id] !== undefined) return ''
    if (id === 'bold' && draft.library === undefined) return '阅读时开关文档库'
    return aliases[id] ?? ''
  }
  function cancel() {
    setRecord(undefined)
    setMessage('')
  }
  function assign(id: Action, value: string) {
    const next = { ...draft }
    const map = indexBindings(draft)
    const reset = value === bindings[id][1]
    for (const key of [value, reset ? aliases[id] : '']) {
      if (!key) continue
      const other = map.get(key)
      if (other && other !== id) {
        setMessage(key + ' 已用于「' + bindings[other][0] + '」，请先更改原快捷键')
        return
      }
    }
    if (reset) delete next[id]
    else next[id] = value
    setDraft(next)
    cancel()
  }
  function capture(e: React.KeyboardEvent, id: Action) {
    if (record !== id) return
    if (e.key === 'Tab') {
      cancel()
      return
    }
    e.stopPropagation()
    e.preventDefault()
    if (e.repeat || e.nativeEvent.isComposing || ['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return
    if (e.key === 'Escape') return cancel()
    if (e.key === 'Backspace' || e.key === 'Delete') return assign(id, '')
    const key = chord(e.nativeEvent)
    if (!key || reserved(key)) return setMessage('此按键不可用。请使用 Ctrl 或 Alt 组合键，或可用的功能键。')
    assign(id, key)
  }
  return (
    <div className="keySettings">
      <div className="keySearch">
        <strong>键盘快捷键</strong>
        <label>
          <Search size={15} />
          <input
            type="search"
            placeholder="搜索操作或快捷键"
            aria-label="搜索操作或快捷键"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
      </div>
      <div className="keyGroups" role="group" aria-label="操作分类">
        {groups.map((g) => (
          <button key={g} aria-pressed={g === group} onClick={() => setGroup(g)}>
            {g}
          </button>
        ))}
      </div>
      <div className="keyRows" key={group + query}>
        {!matches.length && <p>没有匹配的操作</p>}
        {matches.map((id) => {
          const label = bindings[id][0],
            value = binding(id, draft)
          return (
            <div key={id} className="keyRow">
              <span>{label}</span>
              {extra(id) && <small>{extra(id)}</small>}
              <button
                className="keyRecord"
                aria-label={'设置' + label + '快捷键'}
                aria-pressed={record === id}
                onClick={() => {
                  setMessage('')
                  setRecord(record === id ? undefined : id)
                }}
                onBlur={cancel}
                onKeyDown={(e) => capture(e, id)}
              >
                {record === id ? '请按组合键' : value || '未设置'}
              </button>
              {draft[id] !== undefined && (
                <button
                  aria-label={'还原' + label}
                  className="keyReset"
                  onClick={() => assign(id, bindings[id][1])}
                >
                  <RotateCcw size={14} />
                </button>
              )}
            </div>
          )
        })}
      </div>
      <div className="keyHelp" role="status" data-error={!!message}>
        {message ||
          (record
            ? 'Esc 取消录入，退格键清除当前绑定。'
            : '点击快捷键后按下新组合。Tab 与 Shift+Tab 随编辑区域切换功能。')}
      </div>
      <div className="keyActions">
        {JSON.stringify(draft) !== JSON.stringify(s.shortcuts ?? {}) && (
          <span className="keyDirty" role="status">
            有未保存更改
          </span>
        )}
        <button
          onClick={() => {
            cancel()
            setDraft({})
          }}
          disabled={!Object.keys(draft).length}
        >
          恢复全部默认
        </button>
        <button onClick={close}>取消</button>
        <button
          className="primary"
          onClick={() => {
            s.shortcuts = draft
            change()
            close()
          }}
        >
          保存快捷键
        </button>
      </div>
    </div>
  )
}
