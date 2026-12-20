import { useImperativeHandle, useLayoutEffect, useRef, useState, type Ref } from 'react'
import { createPortal } from 'react-dom'
import {
  ArrowLeft,
  ArrowUp,
  ArrowDownToLine,
  Check,
  ChevronRight,
  FileText,
  FolderOpen,
  MousePointer2,
  Paperclip,
  Play,
} from 'lucide-react'

export function Batch({ names, begin }: { names: string[]; begin: () => void }) {
  const target = useRef<HTMLButtonElement>(null)
  const [drag, setDrag] = useState<{ x: number; y: number; over: boolean }>()
  const start = useRef(0)
  const over = (x: number, y: number) => {
    const r = target.current!.getBoundingClientRect()
    return x >= r.left && x <= r.right && y >= r.top && y <= r.bottom
  }
  return (
    <section className="tourWelcome">
      <div className="tourExplorer">
        <div>
          <FolderOpen size={16} />
          文件资源管理器
        </div>
        <div>
          <ArrowLeft size={15} />
          <ArrowUp size={15} />
          <span>
            下载 <ChevronRight size={14} /> 骑行资料
          </span>
        </div>
        <button
          className="tourBatch"
          aria-label="拖动三篇示例文档"
          onPointerDown={(e) => {
            if (e.button !== 0) return
            e.currentTarget.setPointerCapture(e.pointerId)
            start.current = e.clientX
          }}
          onPointerMove={(e) => {
            if (e.currentTarget.hasPointerCapture(e.pointerId))
              setDrag({ x: e.clientX, y: e.clientY, over: over(e.clientX, e.clientY) })
          }}
          onLostPointerCapture={() => setDrag(undefined)}
          onPointerUp={(e) => {
            if (!e.currentTarget.hasPointerCapture(e.pointerId)) return
            setDrag(undefined)
            if (over(e.clientX, e.clientY) || Math.abs(start.current - e.clientX) < 4) begin()
          }}
          onClick={(e) => {
            if (!e.detail) begin()
          }}
        >
          {names.map((n) => (
            <span key={n}>
              <FileText size={18} />
              {n}.md
            </span>
          ))}
        </button>
        <small>已选中 3 个项目</small>
        <aside>
          <kbd>Ctrl</kbd> 或 <kbd>Shift</kbd> 多选文件
        </aside>
      </div>
      <button
        ref={target}
        aria-label="使用示例文档"
        className={'tourLanding' + (drag?.over ? ' over' : '')}
        onClick={begin}
        onDragEnter={(e) => e.currentTarget.classList.add('over')}
        onDragLeave={(e) => e.currentTarget.classList.remove('over')}
      >
        <i />
        <i />
        <i />
        <i />
        <svg viewBox="0 0 200 148" aria-hidden="true">
          <ellipse cx="100" cy="134" rx="76" ry="7" fill="var(--accent)" opacity=".1" />
          <path d="M34 120 24 44Q23 36 31 36H74L87 47H164Q174 47 172 58L168 120Z" fill="var(--brand)" />
          <g transform="rotate(-15 81 80)">
            <rect
              x="52"
              y="22"
              width="68"
              height="89"
              rx="5"
              fill="#ffc47e"
              stroke="var(--raised)"
              strokeWidth="2"
            />
            <path d="M63 36h24M63 44h19" stroke="white" strokeWidth="3" />
          </g>
          <g transform="rotate(11 129 80)">
            <rect
              x="91"
              y="20"
              width="68"
              height="84"
              rx="5"
              fill="#90cfc7"
              stroke="var(--raised)"
              strokeWidth="2"
            />
            <path d="M103 33h27M103 40h40" stroke="white" strokeWidth="3" />
          </g>
          <g transform="rotate(-3 94 72)">
            <rect
              x="65"
              y="12"
              width="69"
              height="97"
              rx="6"
              fill="var(--raised)"
              stroke="var(--edge)"
              strokeWidth="1.5"
            />
            <path
              d="M78 29v14m0-14 7 9 7-9v14m13-15v14m-5-5 5 6 5-6"
              stroke="var(--accent)"
              strokeWidth="3.3"
              strokeLinecap="round"
              strokeLinejoin="round"
              fill="none"
            />
            <path d="M78 53h41M78 61h26" stroke="#90cfc7" strokeWidth="3.5" strokeLinecap="round" />
          </g>
          <path
            d="M33 117 25 72Q24 66 31 66H78Q84 66 89 71L94 76H171Q178 76 176 85L168 119Q167 126 158 126H44Q34 126 33 117"
            fill="#249889"
          />
          <path
            d="M100 91v15m-6-6 6 6 6-6m-18 6v5h24v-5"
            stroke="white"
            strokeWidth="2.7"
            fill="none"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <strong>{drag?.over ? '松开，加入文档库' : '把这 3 篇一起拖进来'}</strong>
        <span>或点这里使用示例文档</span>
      </button>
      <footer>从电脑拖入的 Markdown 文件会加入你的文档库。后续练习使用示例。</footer>
      {drag && <b style={{ left: drag.x, top: drag.y }}>3 篇文档</b>}
    </section>
  )
}

export type Mixed = { images: string[]; parts: string[] }
export function Chat({ mixed, pasted, next }: { mixed: Mixed; pasted: boolean; next: () => void }) {
  const [inline, setInline] = useState(false)
  const pic = (i: number) => <img src={mixed.images[i]} alt={'图 ' + (i + 1)} />
  return (
    <aside className="tourChat">
      <strong>
        <Check size={17} />
        {pasted ? '图文已粘贴' : '已复制图文，试试粘贴'}
      </strong>
      <p>支持 Codex 桌面版、ChatGPT 和 Gemini 网页版，以及大多数支持图片的浏览器输入框。</p>
      <div>
        {['网页对话', '聊天应用'].map((label, i) => (
          <button key={label} data-inline={!!i} aria-pressed={inline === !!i} onClick={() => setInline(!!i)}>
            {label}
          </button>
        ))}
      </div>
      <div className="tourInput" role="region" aria-label="图文粘贴预览">
        {!pasted ? (
          <button onClick={next}>
            <ArrowDownToLine size={17} />
            粘贴图文 <kbd>Ctrl</kbd>
            <kbd>V</kbd>
          </button>
        ) : (
          <>
            {!inline &&
              mixed.images.map((_, i) => (
                <div key={i}>
                  {pic(i)}
                  <Paperclip size={14} />图 {i + 1}
                </div>
              ))}
            {mixed.parts.map((text, i) => (
              <span key={i}>
                {i > 0 && (inline ? pic(i - 1) : <b>〔图 {i}〕</b>)}
                {text.trim()}
              </span>
            ))}
          </>
        )}
      </div>
      <p>
        {!pasted
          ? '保持 JunMD 运行，按一次 Ctrl+V，等文字和图片一起出现。'
          : inline
            ? '支持混排的聊天应用会按原顺序放入文字和图片。'
            : '图片成为附件时，正文用图号标出位置。点「聊天应用」看看另一种效果。'}
      </p>
      {pasted && (
        <button className="primary" onClick={next}>
          <Check size={16} />
          继续练习
        </button>
      )}
    </aside>
  )
}

export type Cue = {
  step?: string
  target: HTMLElement | null
  end?: HTMLElement | null
  label: string
  key?: string
  detail?: string
  action?: () => void
  caret?: string
}
type Pin = Cue & { x: number; y: number; path: string; stop?: DOMRect }
const clamp = (n: number, max: number) => Math.max(9, Math.min(max - 9, n))
function caretRect(element: HTMLElement, text: string) {
  const walker = document.createTreeWalker(element, NodeFilter.SHOW_TEXT)
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const at = (n as Text).data.indexOf(text)
    if (at < 0) continue
    const r = document.createRange()
    r.setStart(n, at + text.length)
    r.collapse(true)
    return r.getBoundingClientRect()
  }
}
function locate(c: Cue): Pin {
  const r = c.target?.getBoundingClientRect(),
    end = c.end?.getBoundingClientRect(),
    stop = c.caret && c.end ? caretRect(c.end, c.caret) : undefined
  const visible = r && r.width && r.height && r.bottom > 0 && r.top < innerHeight
  let x = visible ? r.left + r.width / 2 : innerWidth / 2,
    y = visible ? r.top + r.height / 2 : innerHeight - 85,
    path = ''
  if (visible && stop?.height) {
    const tx = stop.x,
      ty = stop.top + stop.height / 2
    path = 'M' + x + ' ' + y + ' Q' + (Math.max(x, tx) + 58) + ' ' + (y + ty) / 2 + ' ' + tx + ' ' + ty
  } else if (visible && end?.width && c.step !== 'copy') {
    let tx = end.x + end.width / 2,
      ty = end.y + end.height / 2
    if (c.step === 'drop') {
      x = r.right - 23
      tx = end.x + end.width * 0.25
      ty = end.y + end.height * 0.38
      path =
        'M' +
        x +
        ' ' +
        y +
        ' C' +
        (x + 70) +
        ' ' +
        (y - 90) +
        ' ' +
        (tx - 50) +
        ' ' +
        (ty - 50) +
        ' ' +
        tx +
        ' ' +
        ty
    } else if (c.step === 'sort') {
      x = r.right - 30
      tx = end.right - 52
      path =
        'M' + x + ' ' + y + ' C' + (x + 35) + ' ' + (y + 27) + ' ' + (x + 32) + ' ' + ty + ' ' + tx + ' ' + ty
    } else if (c.step === 'swap') {
      path = 'M' + x + ' ' + y + ' Q' + (x + tx) / 2 + ' ' + (y + 66) + ' ' + tx + ' ' + ty
    }
  } else if (visible && r.width > 110) {
    x = r.left - 5
    y = r.top + 9
  } else if (visible && c.step === 'zoomFormula') {
    path = 'M' + x + ' ' + y + ' l55 22'
  } else if (visible && c.step === 'resize') {
    path = 'M' + x + ' ' + y + ' l-75 -26'
  }
  return { ...c, x: Math.round(x), y: Math.round(y), path, stop }
}

export function Guide({ placement, demo }: { placement: Ref<(cue: Cue) => void>; demo: () => void }) {
  const [pin, setPin] = useState<Pin>()
  const label = useRef<HTMLDivElement>(null)
  useImperativeHandle(
    placement,
    () => (cue) => {
      const next = locate(cue)
      setPin((old) =>
        old &&
        old.step === next.step &&
        old.target === next.target &&
        old.label === next.label &&
        old.x === next.x &&
        old.y === next.y &&
        old.path === next.path
          ? old
          : next,
      )
    },
    [],
  )
  useLayoutEffect(() => {
    if (!pin || !label.current) return
    const node = label.current,
      r = pin.target?.getBoundingClientRect()
    let left = pin.x - node.offsetWidth / 2,
      top = pin.y + 26
    if (r?.width) {
      if (pin.step === 'sort' || pin.step === 'choose' || pin.step === 'route') {
        left = r.right + 15
        top = r.top - 4
      } else if (pin.step === 'swap') {
        left = r.left - node.offsetWidth - 12
        top = r.bottom + 29
      } else if (pin.step === 'memo') {
        left = r.right + 12
        top = r.top + 12
        if (left + node.offsetWidth > innerWidth) {
          left = r.left
          top =
            r.bottom + 10 + node.offsetHeight < innerHeight ? r.bottom + 10 : r.top - node.offsetHeight - 10
        }
      } else if (pin.step === 'preferences' && document.querySelector('.preferences')) {
        left = innerWidth - 385 - node.offsetWidth
        top = r.bottom + 15
      } else if (pin.target?.matches('.insertPin > button')) {
        top = r.top - node.offsetHeight - 10
        if (top < 8) top = r.bottom + 10
        left = r.left
      } else if (pin.step === 'zoomFormula') {
        left = r.right + 34
        top = r.top - node.offsetHeight
        if (left + node.offsetWidth > innerWidth - 8) {
          left = r.left - node.offsetWidth / 2
          top = r.bottom + 32
        }
      } else if (pin.caret) {
        left = r.left
        top = r.bottom + 18
        if (top + node.offsetHeight > innerHeight - 8)
          top = Math.min(pin.stop?.top ?? r.top, r.top) - node.offsetHeight - 14
      } else if (pin.step === 'resize') {
        top = r.top - node.offsetHeight - 12
        left = r.width > 100 ? r.left : r.right - node.offsetWidth
        if (r.width < 100 && r.bottom + node.offsetHeight + 20 < innerHeight) top = r.bottom + 10
      } else if (
        r.top > node.offsetHeight + 15 &&
        (pin.step === 'copy' || pin.step === 'mark' || r.bottom + node.offsetHeight + 15 > innerHeight)
      ) {
        top = r.top - node.offsetHeight - 10
        left = r.x
      } else if (r.height > 50) {
        top = r.top - node.offsetHeight - 10
        left = r.left
      } else {
        top = r.bottom + 10
        if (r.width > 110) left = r.left
      }
    }
    node.style.left = clamp(left, innerWidth - node.offsetWidth) + 'px'
    node.style.top = clamp(top, innerHeight - node.offsetHeight) + 'px'
  }, [pin])
  if (!pin || (!pin.label && !pin.target)) return null
  const { x, y, path, step } = pin
  const layer = (
    <aside className="tourHints" data-for={step}>
      {step !== 'insert' && step !== 'copy' && step !== 'paste' && step !== 'result' && (
        <div
          className={'tourPulse' + (pin.target?.matches('.top button') ? ' ring' : '')}
          style={{ transform: 'translate(' + x + 'px,' + y + 'px)' }}
        />
      )}
      {pin.stop && (
        <i
          className="tourCaret"
          style={{ left: pin.stop.left, top: pin.stop.top, height: pin.stop.height }}
        />
      )}
      {path && (
        <>
          <svg className="tourTrack">
            <defs>
              <marker id="tourArrow" orient="auto" markerWidth="8" markerHeight="8" refX="7" refY="4">
                <path d="M1 1 7 4 1 7" />
              </marker>
            </defs>
            <path d={path} markerEnd="url(#tourArrow)" strokeDasharray="4 6" />
          </svg>
          <span className="tourCursor" style={{ offsetPath: 'path("' + path + '")' }}>
            <MousePointer2 size={26} />
            {step === 'drop' && <b>×3</b>}
          </span>
        </>
      )}
      {pin.label && (
        <div ref={label} className="tourCue" key={pin.label} role="status">
          <div>
            {pin.label}
            {pin.action && (
              <button className="tourSelect" onMouseDown={(e) => e.preventDefault()} onClick={pin.action}>
                选中图文
              </button>
            )}
            {pin.key && (
              <span>
                {pin.key.split('+').map((k) => (
                  <kbd key={k}>{k}</kbd>
                ))}
              </span>
            )}
            <button aria-label="演示这一步" onMouseDown={(e) => e.preventDefault()} onClick={demo}>
              <Play size={14} />
            </button>
          </div>
          {pin.detail && <small>{pin.detail}</small>}
        </div>
      )}
    </aside>
  )
  const modal = document.querySelector('dialog[open]')
  return modal ? createPortal(layer, modal) : layer
}
