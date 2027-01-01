import { ChevronDown, ChevronUp, Link2, MessageSquarePlus, Trash2, X } from 'lucide-react'
import React, { useLayoutEffect, useRef } from 'react'
import { Btn, usePopupPosition } from './common'
import { type Mark, type Meta } from './model'
import { colorsBar, MemoField, MemoPopup, NoteList, NotePopup, Pens, type Point, type Target } from './notes'
import { actions, ask, change, emit, managed, s, toast, ui } from './store'
import { TagEditor, type TagEntry } from './tags'

export function SimpleFindBar({
  label,
  query,
  setQuery,
  count,
  index,
  status,
  onPrev,
  onNext,
  onClose,
}: {
  label: string
  query: string
  setQuery: (q: string) => void
  count: number
  index: number
  status?: string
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
          aria-label={label}
          placeholder={label}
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
        <small role="status">{status ?? (query ? (count ? index + 1 + ' / ' + count : '0 / 0') : '')}</small>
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

export function ReaderNoteOverlays({
  kindLabel,
  reattachHint,
  paneId,
  docId,
  m,
  selOrigin,
  isAttaching,
  createOrAttachMark,
  cancelAttach,
  dismiss,
  color,
  setColor,
  bubble,
  setBubble,
  activeNote,
  updateNote,
  entryRef,
  onStartReattach,
}: {
  kindLabel: string
  reattachHint: string
  paneId: string
  docId: string
  m: Meta
  selOrigin: Target | null
  isAttaching: boolean
  createOrAttachMark: (kind: Mark['kind'], withMemo?: boolean) => void
  cancelAttach: () => void
  dismiss: () => void
  color: string
  setColor: (c: string) => void
  bubble: (Point & { note: Mark; draft?: boolean }) | null
  setBubble: (v: null) => void
  activeNote: Mark | null | undefined
  updateNote: () => void
  entryRef: React.RefObject<TagEntry | null>
  onStartReattach: (note: Mark) => void
}) {
  return (
    <>
      {selOrigin && (
        <NotePopup className="pop annotator" origin={selOrigin} onMouseDown={(e) => e.preventDefault()}>
          {isAttaching ? (
            <>
              <button className="primary" onClick={() => createOrAttachMark('highlight')}>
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
              if (!managed(docId)) return toast('请先将文档加入文档库')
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
                  onStartReattach(activeNote)
                  toast(reattachHint)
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
                      `将一并删除这处标记、心得和标签。${kindLabel} 原文件不受影响。`,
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

      {ui.notes && s.active === paneId && (
        <NoteList
          notes={m.notes}
          open={(item) => {
            const found = m.notes.find((n) => n.id === item.id)
            if (!found) return
            ui.notes = false
            emit()
            actions[paneId]?.jump({ note: found.id })
          }}
        />
      )}
    </>
  )
}
