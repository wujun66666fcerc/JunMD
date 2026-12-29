import { ChevronDown, Globe } from 'lucide-react'
import React, { useRef } from 'react'
import { dragPane } from './paneDrag'
import type { Pane } from './model'
import { dirty, docs, meta, select, s, ui } from './store'

export function DocumentTitle({
  p,
  menu,
  position,
}: {
  p: Pane
  menu?: (e: React.MouseEvent) => void
  position: 'single' | 'toolbar' | 'tab'
}) {
  const moved = useRef(false)
  const anchor = useRef<HTMLButtonElement>(null)
  const tab = position === 'tab'
  const m = meta(p.doc),
    d = docs[p.doc]
  const isBrowser = !!p.browser
  const name = isBrowser ? p.browser!.title || p.browser!.url || '内置浏览器' : m?.name || '空白分区'
  const state =
    !d || isBrowser || d.kind !== 'md' || position === 'toolbar'
      ? undefined
      : d.busy
        ? 'saving'
        : dirty(d) || !m.path
          ? 'unsaved'
          : 'saved'
  const hint = state === 'saving' ? '保存中' : state === 'unsaved' ? '未保存' : ''
  const title = isBrowser ? p.browser!.url || name : [m?.path || name, hint].filter(Boolean).join('\n')
  if (!m && !isBrowser && !tab) return null
  if (position === 'toolbar')
    return (
      <div className="filename" title={title}>
        {isBrowser && <Globe size={14} aria-hidden />}
        <span>{name}</span>
      </div>
    )

  return (
    <button
      ref={anchor}
      aria-expanded={tab ? undefined : ui.menu?.anchor === anchor.current}
      className={tab ? 'paneTab' : 'filename'}
      title={tab ? undefined : title}
      aria-description={tab ? title + '，拖到其他分区中央交换位置，拖到正文边缘重新分栏' : undefined}
      aria-pressed={tab ? s.active === p.id : undefined}
      aria-haspopup={tab ? undefined : !isBrowser}
      data-save-state={state}
      onPointerDown={tab ? (e) => dragPane(e, moved) : undefined}
      onContextMenu={tab || isBrowser ? undefined : menu}
      onClick={(e) => {
        if (!tab) {
          if (!isBrowser) menu?.(e)
          return
        }
        if (moved.current && e.detail) return
        if (s.active !== p.id) e.currentTarget.focus({ preventScroll: true })
        select(p)
      }}
    >
      {isBrowser && <Globe size={14} aria-hidden />}
      <span>{name}</span>
      {hint && <i className="saveDot" role="img" aria-label={hint} />}
      {!tab && !isBrowser && <ChevronDown aria-hidden="true" />}
    </button>
  )
}
