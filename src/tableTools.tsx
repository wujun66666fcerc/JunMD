import {
  AlignLeft,
  AlignRight,
  AlignCenter,
  Columns3,
  Rows3,
  Trash2,
  Plus,
  MoreHorizontal,
} from 'lucide-react'
import { useLayoutEffect, useRef } from 'react'
import { Btn } from './common'
import { menu } from './store'
import type { Command } from './table'
import { revealHorizontal } from './cursor'

export function TableTools({ cell, act }: { cell: HTMLTableCellElement; act: (action: Command) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Cutting an image can reveal the toolbar and replace the table in
    // the same React commit. The cell was connected during render only.
    const view = cell.closest('.scroll')
    const table = cell.closest('table')
    if (!cell.isConnected || !view || !table) return
    const wide = table.parentElement!
    let width = wide.clientWidth
    const el = bar.current!
    el.style.maxWidth = 'calc(100vw - 16px)'
    let bottom = false
    let raf = 0
    const place = () => {
      raf = 0
      const frame = view.getBoundingClientRect(),
        row = cell.getBoundingClientRect(),
        box = table.getBoundingClientRect()
      // A narrowing pane can push a visible caret out past the right
      // edge. Don't undo an intentional scroll away from the active cell.
      const current = wide.clientWidth
      if (current < width) {
        const sel = getSelection()
        if (sel?.rangeCount && sel.isCollapsed && cell.contains(sel.focusNode))
          revealHorizontal(wide, sel.getRangeAt(0).getBoundingClientRect(), width)
      }
      width = current
      const min = frame.top + 6
      const height = el.offsetHeight
      const elWidth = el.offsetWidth
      const max = Math.min(frame.bottom - height - 6, innerHeight - height - 8)
      const above = Math.max(min, box.top - height - 6)
      let top = above
      if (above + height > row.top) {
        if (row.bottom + 5 <= max) top = row.bottom + 5
        else {
          // An oversized row can fill the whole pane. Stay at one edge
          // until the caret reaches it, including keyboard-only moves.
          const sel = getSelection()
          if (sel?.rangeCount && sel.isCollapsed && cell.contains(sel.focusNode)) {
            const caret = sel.getRangeAt(0).getBoundingClientRect()
            if (caret.height && caret.bottom > frame.top && caret.top < frame.bottom) {
              if (caret.top < above + height + 4 && caret.bottom < max - 4) bottom = true
              else if (caret.bottom > max - 4) bottom = false
            }
          }
          if (bottom && max > min) top = max
        }
      }
      el.style.top = Math.min(top, innerHeight - height - 8) + 'px'
      el.style.left =
        Math.max(8, Math.min(frame.right - elWidth - 12, Math.max(frame.left + 5, box.right - elWidth))) +
        'px'
      el.style.visibility =
        row.bottom < min || row.top > frame.bottom || !cell.isConnected ? 'hidden' : 'visible'
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(place)
    }
    cell.classList.add('editingCell')
    const observer = new ResizeObserver(schedule)
    ;[cell, table, view, el].forEach((n) => observer.observe(n))
    window.addEventListener('scroll', schedule, { capture: true, passive: true })
    document.addEventListener('selectionchange', schedule)
    place()
    return () => {
      cancelAnimationFrame(raf)
      cell.classList.remove('editingCell')
      observer.disconnect()
      window.removeEventListener('scroll', schedule, true)
      document.removeEventListener('selectionchange', schedule)
    }
  }, [cell])
  return (
    <div
      ref={bar}
      role="toolbar"
      aria-label="表格工具"
      className="pop tableTools"
      onMouseDown={(e) => e.preventDefault()}
    >
      <button aria-label="下方插入行" data-tip="下方插入行  Ctrl+Enter" onClick={() => act('下方插入行')}>
        <Rows3 />
        <Plus />行
      </button>
      <button aria-label="右侧插入列" data-tip="右侧插入列" onClick={() => act('右侧插入列')}>
        <Columns3 />
        <Plus />列
      </button>
      <i />
      <Btn label="左对齐" on={cell.style.textAlign === 'left'} onClick={() => act('左对齐')}>
        <AlignLeft />
      </Btn>
      <Btn label="居中对齐" on={cell.style.textAlign === 'center'} onClick={() => act('居中对齐')}>
        <AlignCenter />
      </Btn>
      <Btn label="右对齐" on={cell.style.textAlign === 'right'} onClick={() => act('右对齐')}>
        <AlignRight />
      </Btn>
      <i />
      <Btn
        popup
        label="表格行列操作"
        onClick={(e) =>
          menu(
            e.clientX,
            e.clientY,
            (['上方插入行', '左侧插入列', '删除行', '删除列'] as Command[])
              .filter(
                (k) =>
                  !(cell.tagName === 'TH' && (k === '上方插入行' || k === '删除行')) &&
                  !(k === '删除列' && cell.parentElement!.childElementCount === 1),
              )
              .map((k) => [k, () => act(k)]),
            e.currentTarget,
          )
        }
      >
        <MoreHorizontal />
      </Btn>
      <Btn label="删除表格" cls="removeTable" onClick={() => act('删除表格')}>
        <Trash2 />
      </Btn>
    </div>
  )
}
