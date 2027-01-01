import { useRef, useState } from 'react'
import { Modal } from './common'
import { change, emit, meta, ui } from './store'
import { TagEditor, type TagEntry } from './tags'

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
