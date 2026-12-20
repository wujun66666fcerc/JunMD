import { useLayoutEffect, useRef, useState } from 'react'
import {
  Plus,
  Link2,
  Heading2,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Table2,
  SquareCode,
  Sigma,
  Minus,
  Workflow,
} from 'lucide-react'
import { selected, elementOf } from './cursor'
import { blankOffset } from './landing'
import { binding, hint, resolveKey } from './shortcuts'
import { s } from './store'
import { emptyTable } from './table'

export const blockTemplates = {
  heading: ['二级标题', Heading2, '## ', '标题', ''],
  quote: ['引用', Quote, '> ', '引用内容', ''],
  task: ['待办清单', ListTodo, '- [ ] ', '待办事项', ''],
  bullet: ['无序列表', List, '- ', '列表项', ''],
  ordered: ['有序列表', ListOrdered, '1. ', '列表项', ''],
  table: ['表格', Table2, '| ', '标题', emptyTable.slice(4)],
  fence: ['代码块', SquareCode, '~~~\n', '', '\n~~~'],
  math: ['公式', Sigma, '$$', 'x^2', '$$'],
  rule: ['分隔线', Minus, '---\n\n', '', ''],
  mermaid: ['Mermaid 图表', Workflow, '~~~mermaid\n', 'flowchart LR\n    A --> B', '\n~~~'],
} as const
export type BlockKind = keyof typeof blockTemplates
const items: BlockKind[] = ['heading', 'quote', 'task', 'bullet', 'ordered', 'table', 'fence', 'math', 'rule']
export function Insert({
  paper,
  insert,
  link,
}: {
  paper: React.RefObject<HTMLDivElement | null>
  insert: (kind: BlockKind, at: number) => void
  link: () => void
}) {
  const pin = useRef<HTMLDivElement>(null)
  const pos = useRef(0)
  const [open, toggle] = useState(false)
  useLayoutEffect(() => {
    const root = paper.current!,
      view = root.parentElement!,
      el = pin.current!
    const update = () => {
      const r = selected(root)
      const node = r?.collapsed ? elementOf(r.startContainer) : null
      const line = node?.closest<HTMLElement>(
        '.mdLine,.rendered>p,.rendered>h1,.rendered>h2,.rendered>h3,.rendered>h4,.rendered>h5,.rendered>h6',
      )
      if (
        !r ||
        !line ||
        document.activeElement !== root ||
        node?.closest('.photo') ||
        line.querySelector('.photo')
      ) {
        el.hidden = true
        toggle(false)
        return
      }
      const frame = view.getBoundingClientRect(),
        box = line.getBoundingClientRect()
      const caret = r.getBoundingClientRect()
      const top = (caret.height ? caret.top + caret.height * 0.5 : box.top + box.height * 0.5) - 12
      const x = Math.max(frame.left + 2, box.left - (line.matches('h1,h2,h3,h4,h5,h6') ? 55 : 31))
      el.hidden = top < frame.top || top + 24 > frame.bottom
      el.style.left = x + 'px'
      el.style.top = top + 'px'
      const sec = line.closest('section')!
      pos.current = blankOffset(line) ?? Number(sec.dataset.from)
      const popup = el.lastElementChild as HTMLElement
      if (popup !== el.firstElementChild) {
        popup.style.top =
          Math.max(6, top + 36 + popup.offsetHeight < innerHeight ? top + 30 : top - popup.offsetHeight - 6) +
          'px'
        popup.style.left = Math.min(x + 30, innerWidth - popup.offsetWidth - 8) + 'px'
      }
    }
    const close = (e: Event) => {
      if (!el.contains(e.target as Node)) toggle(false)
    }
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') toggle(false)
      if (
        !el.hidden &&
        !e.defaultPrevented &&
        resolveKey(e, s.shortcuts) === 'palette' &&
        document.activeElement === root
      ) {
        e.preventDefault()
        toggle((v) => !v)
      }
    }
    const resize = new ResizeObserver(update)
    resize.observe(root)
    document.addEventListener('mousedown', close)
    document.addEventListener('selectionchange', update)
    document.addEventListener('keydown', key)
    view.addEventListener('scroll', update)
    update()
    return () => {
      resize.disconnect()
      document.removeEventListener('mousedown', close)
      document.removeEventListener('selectionchange', update)
      document.removeEventListener('keydown', key)
      view.removeEventListener('scroll', update)
    }
  }, [paper, open])
  return (
    <div className="insertPin" ref={pin} onMouseDown={(e) => e.preventDefault()}>
      <button
        data-tip={('插入内容  ' + binding('palette', s.shortcuts)).trim()}
        aria-label="插入内容"
        aria-expanded={open}
        onClick={() => toggle((v) => !v)}
      >
        <Plus />
      </button>
      {open && (
        <div className="pop blocks" role="group" aria-label="选择内容类型">
          {items.map((kind) => {
            const [name, Icon] = blockTemplates[kind]
            return (
              <button
                key={name}
                onClick={() => {
                  toggle(false)
                  insert(kind, pos.current)
                }}
              >
                <Icon />
                {name}
              </button>
            )
          })}
          <button
            className="insertLink"
            onClick={() => {
              toggle(false)
              link()
            }}
          >
            <Link2 />
            插入内链<kbd>{hint('link', s.shortcuts)}</kbd>
          </button>
        </div>
      )}
    </div>
  )
}
