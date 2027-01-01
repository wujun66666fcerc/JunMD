import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  Plus,
  Link2,
  Heading1,
  Heading2,
  Heading3,
  List,
  ListOrdered,
  ListTodo,
  Quote,
  Table2,
  SquareCode,
  Sigma,
  Minus,
  Workflow,
  ImagePlus,
} from 'lucide-react'
import { selected, elementOf, runOffset } from './cursor'
import { blankOffset } from './landing'
import { binding, hint, resolveKey } from './shortcuts'
import { s } from './store'
import { emptyTable } from './table'

export const blockTemplates = {
  h1: ['一级标题', Heading1, '# ', '标题', ''],
  heading: ['二级标题', Heading2, '## ', '标题', ''],
  h3: ['三级标题', Heading3, '### ', '标题', ''],
  quote: ['引用', Quote, '> ', '引用内容', ''],
  task: ['待办清单', ListTodo, '- [ ] ', '待办事项', ''],
  bullet: ['无序列表', List, '- ', '列表项', ''],
  ordered: ['有序列表', ListOrdered, '1. ', '列表项', ''],
  table: ['表格', Table2, '| ', '标题', emptyTable.slice(4)],
  fence: ['代码块', SquareCode, '~~~\n', '', '\n~~~'],
  math: ['公式', Sigma, '$$', 'x^2', '$$'],
  rule: ['分隔线', Minus, '---\n\n', '', ''],
  mermaid: ['Mermaid 图表', Workflow, '~~~mermaid\n', 'flowchart LR\n    A --> B', '\n~~~'],
  image: ['图片', ImagePlus, '', '', ''],
} as const
export type BlockKind = keyof typeof blockTemplates
const items: BlockKind[] = [
  'h1',
  'heading',
  'h3',
  'quote',
  'task',
  'bullet',
  'ordered',
  'table',
  'fence',
  'math',
  'rule',
  'mermaid',
  'image',
]
export function Insert({
  paper,
  insert,
  link,
  slash,
  onCloseSlash,
}: {
  paper: React.RefObject<HTMLDivElement | null>
  insert: (kind: BlockKind, at: number, replaceSlash?: number) => void
  link: () => void
  slash?: { at: number; query: string } | null
  onCloseSlash?: () => void
}) {
  const pin = useRef<HTMLDivElement>(null)
  const pos = useRef(0)
  const [open, toggle] = useState(false)
  const [filter, setFilter] = useState('')
  const [selectedIndex, setSelectedIndex] = useState(0)
  const visible = !!slash || open
  const effectiveQuery = (slash ? slash.query : filter).trim().toLowerCase()
  const filtered = useMemo(
    () =>
      items.filter((kind) => {
        if (!effectiveQuery) return true
        const [name] = blockTemplates[kind]
        return name.toLowerCase().includes(effectiveQuery) || kind.toLowerCase().includes(effectiveQuery)
      }),
    [effectiveQuery],
  )
  const showLink = !effectiveQuery || '插入内链'.includes(effectiveQuery) || 'link'.includes(effectiveQuery)
  const totalCount = filtered.length + (showLink ? 1 : 0)
  const activeIdx = Math.min(selectedIndex, Math.max(0, totalCount - 1))

  useEffect(() => {
    setSelectedIndex(0)
  }, [effectiveQuery, visible])

  useEffect(() => {
    if (!visible) setFilter('')
  }, [visible])

  const closeMenu = () => {
    toggle(false)
    setFilter('')
    onCloseSlash?.()
  }

  const pickIndex = (idx: number) => {
    if (idx < filtered.length) {
      const kind = filtered[idx]
      const at = slash ? slash.at : pos.current
      const slashLen = slash ? 1 + slash.query.length : 0
      closeMenu()
      insert(kind, at, slashLen)
    } else if (showLink) {
      closeMenu()
      link()
    }
  }

  useLayoutEffect(() => {
    const root = paper.current!,
      view = root.parentElement!,
      el = pin.current!
    let raf = 0
    const update = () => {
      raf = 0
      const r = selected(root)
      const node = r?.collapsed ? elementOf(r.startContainer) : null
      const line = node?.closest<HTMLElement>('.mdLine,p,h1,h2,h3,h4,h5,h6,li')
      if (
        !r ||
        !line ||
        document.activeElement !== root ||
        node?.closest('.photo,.codebox,.mdBlock,.expression,.mdLiteral,td,th') ||
        (!line.matches('li') && !line.closest('blockquote') && line.querySelector('.photo'))
      ) {
        el.hidden = true
        toggle(false)
        return
      }
      // Read phase: measure all geometry before mutating styles.
      const frame = view.getBoundingClientRect(),
        box = (line.closest('.rendered > :is(blockquote,ul,ol)') ?? line).getBoundingClientRect()
      const caret = r.getBoundingClientRect()
      const isHeading = line.matches('h1,h2,h3,h4,h5,h6')
      const popup = el.lastElementChild as HTMLElement
      const hasPopup = popup !== el.firstElementChild
      const popupH = hasPopup ? popup.offsetHeight : 0
      const popupW = hasPopup ? popup.offsetWidth : 0
      const nextPos =
        blankOffset(line) ??
        runOffset(r.startContainer, r.startOffset) ??
        Number(line.closest('section')!.dataset.from)
      // Write phase: apply all style changes together.
      const top = (caret.height ? caret.top + caret.height * 0.5 : box.top + box.height * 0.5) - 12
      const x = Math.max(frame.left + 2, box.left - (isHeading ? 55 : 31))
      el.hidden = top < frame.top || top + 24 > frame.bottom
      el.style.left = x + 'px'
      el.style.top = top + 'px'
      pos.current = nextPos
      if (hasPopup) {
        const anchorX = slash && caret.width >= 0 ? caret.left : x + 30
        popup.style.top =
          Math.max(6, top + 36 + popupH < innerHeight ? top + 30 : top - popupH - 6) + 'px'
        popup.style.left = Math.max(8, Math.min(anchorX, innerWidth - popupW - 8)) + 'px'
      }
    }
    const schedule = () => {
      if (!raf) raf = requestAnimationFrame(update)
    }
    const close = (e: Event) => {
      if (!el.contains(e.target as Node)) closeMenu()
    }
    const key = (e: KeyboardEvent) => {
      if (visible && !e.isComposing) {
        if (e.key === 'Escape') {
          e.preventDefault()
          e.stopPropagation()
          closeMenu()
          return
        }
        if (e.key === 'ArrowDown' && totalCount > 0) {
          e.preventDefault()
          e.stopPropagation()
          setSelectedIndex((i) => (i + 1) % totalCount)
          return
        }
        if (e.key === 'ArrowUp' && totalCount > 0) {
          e.preventDefault()
          e.stopPropagation()
          setSelectedIndex((i) => (i - 1 + totalCount) % totalCount)
          return
        }
        if (e.key === 'Enter' && totalCount > 0) {
          e.preventDefault()
          e.stopPropagation()
          pickIndex(activeIdx)
          return
        }
        if (!slash && e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
          e.preventDefault()
          e.stopPropagation()
          setFilter((f) => f + e.key)
          return
        }
        if (!slash && e.key === 'Backspace' && filter) {
          e.preventDefault()
          e.stopPropagation()
          setFilter((f) => f.slice(0, -1))
          return
        }
      }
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
    const resize = new ResizeObserver(schedule)
    resize.observe(root)
    document.addEventListener('mousedown', close)
    document.addEventListener('selectionchange', schedule)
    document.addEventListener('keydown', key, true)
    view.addEventListener('scroll', schedule, { passive: true })
    update()
    return () => {
      cancelAnimationFrame(raf)
      resize.disconnect()
      document.removeEventListener('mousedown', close)
      document.removeEventListener('selectionchange', schedule)
      document.removeEventListener('keydown', key, true)
      view.removeEventListener('scroll', schedule)
    }
  }, [paper, visible, slash, filter, activeIdx, totalCount])
  return (
    <div className="insertPin" ref={pin} onMouseDown={(e) => e.preventDefault()}>
      <button
        data-tip={('插入内容  ' + binding('palette', s.shortcuts)).trim()}
        aria-label="插入内容"
        aria-expanded={visible}
        onClick={() => {
          if (visible) closeMenu()
          else toggle(true)
        }}
      >
        <Plus />
      </button>
      {visible && (
        <div className="pop blocks" role="group" aria-label="选择内容类型">
          {effectiveQuery && (
            <div className="insertFilter" aria-live="polite">
              /{effectiveQuery}
            </div>
          )}
          {filtered.map((kind, i) => {
            const [name, Icon] = blockTemplates[kind]
            return (
              <button
                key={name}
                className={[kind === 'image' ? 'insertImage' : '', i === activeIdx ? 'active' : '']
                  .filter(Boolean)
                  .join(' ')}
                onMouseEnter={() => setSelectedIndex(i)}
                onClick={() => pickIndex(i)}
              >
                <Icon />
                {name}
              </button>
            )
          })}
          {showLink && (
            <button
              className={['insertLink', activeIdx === filtered.length ? 'active' : '']
                .filter(Boolean)
                .join(' ')}
              onMouseEnter={() => setSelectedIndex(filtered.length)}
              onClick={() => pickIndex(filtered.length)}
            >
              <Link2 />
              插入内链<kbd>{hint('link', s.shortcuts)}</kbd>
            </button>
          )}
          {!totalCount && <div className="paletteEmpty">无匹配项</div>}
        </div>
      )}
    </div>
  )
}
