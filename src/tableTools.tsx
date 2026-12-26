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

export function TableTools({ cell, act }: { cell: HTMLTableCellElement; act: (action: Command) => void }) {
  const bar = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    // Cutting an image can reveal the toolbar and replace the table in
    // the same React commit. The cell was connected during render only.
    const view = cell.closest('.scroll')
    const table = cell.closest('table')
    if (!cell.isConnected || !view || !table) return
    const el = bar.current!
    const place = () => {
      const frame = view.getBoundingClientRect(),
        row = cell.getBoundingClientRect(),
        box = table.getBoundingClientRect()
      el.style.maxWidth = 'calc(100vw - 16px)'
      const min = frame.top + 6
      const above = Math.max(min, box.top - el.offsetHeight - 6)
      const top =
        above + el.offsetHeight > row.top && row.bottom + el.offsetHeight + 6 < frame.bottom
          ? row.bottom + 5
          : above
      el.style.top = Math.min(top, innerHeight - el.offsetHeight - 8) + 'px'
      el.style.left =
        Math.max(
          8,
          Math.min(frame.right - el.offsetWidth - 12, Math.max(frame.left + 5, box.right - el.offsetWidth)),
        ) + 'px'
      el.style.visibility =
        row.bottom < min || row.top > frame.bottom || !cell.isConnected ? 'hidden' : 'visible'
    }
    cell.classList.add('editingCell')
    const observer = new ResizeObserver(place)
    ;[cell, table, view, el].forEach((n) => observer.observe(n))
    window.addEventListener('scroll', place, true)
    place()
    return () => {
      cell.classList.remove('editingCell')
      observer.disconnect()
      window.removeEventListener('scroll', place, true)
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
