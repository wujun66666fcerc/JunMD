import { FolderOpen, ImagePlus, Image as ImageIcon, Minus, Plus, RotateCcw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { choose, dropped, host } from './bridge'
import { AppIconSetting } from './appIcon'
import { hint } from './shortcuts'
import { Btn, Modal, trackPointer, usePopupPosition } from './common'
import { copyImage } from './content'
import { base, defaults, image, imgUrl, Prefs, supported, web } from './model'
import {
  actions,
  active,
  change,
  checkUpdates,
  cancelDownload,
  installUpdate,
  deferUpdate,
  emit,
  files,
  menu,
  s,
  toast,
  ui,
  warn,
} from './store'

function UpdateActions({ notice = false }: { notice?: boolean }) {
  const update = ui.update!
  return (
    <>
      {update.notes && <p className="releaseNotes">{update.notes}</p>}
      <footer>
        <button type="button" onClick={() => deferUpdate(true)}>
          跳过此版
        </button>
        {notice && (
          <button type="button" title="一小时后提醒" onClick={() => deferUpdate(false)}>
            稍后提醒
          </button>
        )}
        {!notice && (
          <button type="button" onClick={() => host('launch', { path: update.target }).catch(warn)}>
            打开下载页
          </button>
        )}
        {update.canInstall ? (
          <button className="primary" type="button" onClick={installUpdate}>
            立即更新
          </button>
        ) : (
          notice && (
            <button
              className="primary"
              type="button"
              onClick={() => host('launch', { path: update.target }).catch(warn)}
            >
              打开下载页
            </button>
          )
        )}
      </footer>
    </>
  )
}
export function UpdateNotice() {
  const update = ui.update
  if (ui.updating)
    return (
      <Modal title="正在更新 JunMD">
        <p role="status">
          {ui.updating === 'download' ? '正在下载并验证安装包…' : '正在保存文档和工作区，即将重启…'}
        </p>
        <progress aria-label="更新进度" />
        {ui.updating === 'download' && (
          <footer>
            <button onClick={cancelDownload}>取消更新</button>
          </footer>
        )}
      </Modal>
    )
  if (ui.updateError)
    return (
      <Modal
        title="未能完成更新"
        close={() => {
          ui.updateError = ''
          emit()
        }}
      >
        <p role="alert">{ui.updateError}</p>
        <footer>
          {update?.official && (
            <button onClick={() => host('launch', { path: update.target }).catch(warn)}>打开下载页</button>
          )}
          <button
            className="primary"
            onClick={() => {
              ui.updateError = ''
              emit()
            }}
          >
            返回文档
          </button>
        </footer>
      </Modal>
    )
  if (
    !update?.official ||
    ui.previousVersion !== null ||
    ui.tour ||
    ui.settings ||
    ui.search ||
    ui.recovery.length ||
    ui.question ||
    ui.compare ||
    ui.lightbox ||
    ui.deleting.length ||
    s.autoCheck === false ||
    s.skippedVersion === update.version ||
    (s.remindVersion === update.version && (s.remindAt || 0) > Date.now())
  )
    return null
  return (
    <aside className="updateNotice" aria-label="版本更新">
      <strong role="status">JunMD {update.version} 可用</strong>
      {update.canInstall && <small>更新时将保存文档并重启 JunMD。</small>}
      <UpdateActions notice />
    </aside>
  )
}
export function Updates({ feed, setFeed }: { feed: string; setFeed: (feed: string) => void }) {
  const update = ui.update
  const [local, setLocal] = useState(!!s.localUpdates)
  const current = (s.feed || '') === feed.trim() && local === !!s.localUpdates
  const remote = update?.target.startsWith('https://')
  useEffect(() => {
    checkUpdates()
  }, [])
  return (
    <div className="updateSettings">
      <strong>JunMD {ui.version}</strong>
      <small className="explain">软件作者 · {ui.author}</small>
      <form
        onSubmit={(e) => {
          e.preventDefault()
          if (!current) {
            ui.update = null
            s.localUpdates = local
          }
          s.feed = feed.trim()
          change()
          checkUpdates()
        }}
      >
        <p>
          <label>
            <input
              type="checkbox"
              checked={s.autoCheck !== false}
              onChange={(e) => {
                s.autoCheck = e.target.checked
                change()
              }}
            />{' '}
            自动检查更新
          </label>
        </p>
        <small>
          {s.feed || s.localUpdates ? '启动时及每 24 小时检查一次' : '官方更新 · 启动时及每 5 分钟检查一次'}
        </small>
        <details className="updateSource" open={!!s.feed || !!s.localUpdates}>
          <summary>更新来源</summary>
          <label>
            <input
              type="checkbox"
              checked={local}
              onChange={(e) => {
                setLocal(e.target.checked)
                setFeed('')
              }}
            />
            仅检查本地安装包目录
          </label>
          {!local && (
            <input
              aria-label="更新清单地址"
              type="url"
              pattern="https://.+"
              placeholder="可选 · HTTPS 更新清单地址"
              value={feed}
              onChange={(e) => setFeed(e.target.value)}
            />
          )}
          <p className="explain">
            {local
              ? '检查目录 · ' + ui.source
              : feed.trim()
                ? '自定义来源只提示下载，清空并保存可恢复官方更新。'
                : '默认使用 JunMD 官方 GitHub 发布源，安装前验证清单签名和文件校验值。'}
          </p>
        </details>
        <strong role="status">{current ? ui.checkStatus : '保存后检查新来源'}</strong>
        {current && update?.official && <UpdateActions />}
        {current && update && !update.official && <p className="explain">{update.target}</p>}
        <footer>
          <button type="submit" className={update && current ? '' : 'primary'}>
            {current ? '重新检查' : '保存并检查'}
          </button>
          {current && update && !update.official && (
            <button
              className="primary"
              type="button"
              onClick={() => host(remote ? 'launch' : 'reveal', { path: update.target }).catch(warn)}
            >
              {remote ? '打开下载页' : '定位新版安装包'}
            </button>
          )}
        </footer>
      </form>
    </div>
  )
}
function PathDetail({ path, anchor }: { path: string; anchor: HTMLButtonElement }) {
  const hint = useRef<HTMLSpanElement>(null)
  usePopupPosition(
    hint,
    (el) => {
      const box = anchor.getBoundingClientRect()
      const above = box.top - el.offsetHeight - 6
      return { x: box.left, y: above >= 8 ? above : box.bottom + 6 }
    },
    anchor,
  )
  return (
    <span ref={hint} className="pathDetail" aria-hidden="true">
      {path}
    </span>
  )
}

// Only the path label is flexible. Keep the action and file type visible even
// when the selected file has a long unbroken name or a folder is a drive root.
function PathSetting({
  path,
  folder,
  pick,
  clear,
  onDrop,
}: {
  path: string
  folder?: boolean
  pick: () => Promise<void>
  clear: () => void
  onDrop?: React.DragEventHandler<HTMLDivElement>
}) {
  const trigger = useRef<HTMLButtonElement>(null)
  const [show, setShow] = useState(false)
  const name = base(path) || path
  const suffix = folder ? '' : name.match(/[\p{L}\p{N}_-]{0,5}\.[a-zA-Z0-9]{1,8}$/u)?.[0] || ''
  const label = folder ? '截图目录' : '背景图片'
  const hint = folder ? '添加截图工具保存目录' : '选择或拖入背景图片'
  const Icon = folder ? FolderOpen : path ? ImageIcon : ImagePlus
  return (
    <div
      className={'bgDrop' + (path ? ' assigned' : '')}
      onDragOver={onDrop ? (e) => e.preventDefault() : undefined}
      onDrop={onDrop}
    >
      <button
        className="pathPick"
        ref={trigger}
        onFocus={(e) => setShow(e.currentTarget.matches(':focus-visible'))}
        onBlur={() => setShow(false)}
        title={path || (folder ? '自动查找系统截图目录' : hint)}
        aria-label={path ? '更换' + label + '，' + path : hint}
        onClick={() => pick().catch(warn)}
      >
        <Icon aria-hidden="true" />
        {path ? (
          <span className="pathValue">
            <span>
              {folder ? '截图目录 · ' : ''}
              {name.slice(0, name.length - suffix.length)}
            </span>
            {suffix && <span>{suffix}</span>}
          </span>
        ) : (
          hint
        )}
      </button>
      {path && (
        <>
          <Btn
            label={folder ? '移除截图目录' : '清除背景'}
            onClick={() => {
              clear()
              trigger.current?.focus({ preventScroll: true })
            }}
          >
            <X />
          </Btn>
          {show && trigger.current && <PathDetail path={path} anchor={trigger.current} />}
        </>
      )}
    </div>
  )
}

export function GeneralSettings() {
  const t = s.prefs
  return (
    <div className="generalSettings">
      <div className="writingPreference">
        <div>
          <strong>双击编辑方式</strong>
          <small>双击正文或按 {hint('edit', s.shortcuts) || '编辑快捷键'} 时使用</small>
        </div>
        <div role="group" aria-label="编辑方式">
          {['原位编辑', '源码对照模式'].map((label, i) => (
            <button
              key={label}
              aria-pressed={t.compareSource === !!i}
              onClick={() => {
                t.compareSource = !!i
                change()
              }}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      <div className="writingPreference">
        <div>
          <strong>自动配对</strong>
          <small>支持中英文括号。空对按退格一起删除。</small>
        </div>
        <div>
          <label>
            <input
              type="checkbox"
              checked={!!t.pairBrackets}
              onChange={(e) => {
                t.pairBrackets = e.target.checked
                change()
              }}
            />
            自动补全括号
          </label>
          <label>
            <input
              type="checkbox"
              checked={!!t.pairMarkdown}
              onChange={(e) => {
                t.pairMarkdown = e.target.checked
                change()
              }}
            />
            自动补全 Markdown 符号
          </label>
        </div>
      </div>
      <div className="writingPreference">
        <div>
          <strong>导入文件自动备份</strong>
          <small>新导入的文档使用应用内副本，修改只写入副本。</small>
          <small>已有文档保持原位置，可右键单独变更来源。</small>
        </div>
        <label>
          <input
            type="checkbox"
            aria-label="导入文件自动备份"
            checked={!!s.backupImports}
            onChange={(e) => {
              s.backupImports = e.target.checked
              change()
            }}
          />
          自动创建副本
        </label>
      </div>
      <AppIconSetting />
      <strong>截图保存目录</strong>
      <small>粘贴截图时，优先查找已有图片，避免重复保存。</small>
      <PathSetting
        folder
        path={s.screenshots || ''}
        pick={async () => {
          const path = await host<string>('chooseFolder', { path: s.screenshots })
          if (path) {
            s.screenshots = path
            change()
          }
        }}
        clear={() => {
          delete s.screenshots
          change()
        }}
      />
    </div>
  )
}

export function ReadingPreferences() {
  const t = s.prefs
  const panel = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const trigger = document.querySelector<HTMLButtonElement>('.top [aria-label="阅读偏好"]')
    if (trigger?.matches(':focus-visible'))
      panel.current?.querySelector<HTMLButtonElement>('.themes [aria-pressed=true]')?.focus()
    return () => {
      if (panel.current?.contains(document.activeElement)) trigger?.focus({ preventScroll: true })
    }
  }, [])
  const themes = [
    ['light', '浅色', '#f8fafb'],
    ['dark', '深色', '#252a30'],
    ['warm', '暖黄', '#ffefc9'],
    ['paper', '羊皮纸', '#e3ccaa'],
    ['mint', '浅绿', '#d4eada'],
  ]
  const sliders: [keyof Prefs, string, number, number, number, string][] = [
    ['light', '亮度', 50, 100, 1, '%'],
    ['size', '字号', 13, 30, 1, ' px'],
    ['line', '行距', 1.3, 2.5, 0.05, ''],
    ['width', '正文宽度', 480, 1280, 10, ' px'],
    ['opacity', '背景透明度', 0, 100, 1, '%'],
  ]
  function background(path: string) {
    if (path && !image(path)) return toast('请拖入图片文件')
    t.picture = path
    change()
  }
  return (
    <div className="pop preferences" ref={panel} role="region" aria-label="阅读设置">
      <header>
        <strong>阅读偏好</strong>
        <Btn
          label="恢复默认"
          onClick={() => {
            s.prefs = {
              ...defaults,
              compareSource: t.compareSource,
              pairBrackets: t.pairBrackets,
              pairMarkdown: t.pairMarkdown,
            }
            change()
          }}
        >
          <RotateCcw />
        </Btn>
        <Btn
          label="关闭"
          onClick={() => {
            ui.prefs = false
            emit()
            if (active().mode !== 'read') actions[s.active]?.resumeEditor()
          }}
        >
          <X />
        </Btn>
      </header>
      <div className="themes">
        {themes.map(([id, name, c]) => (
          <button
            key={id}
            aria-label={name}
            aria-pressed={t.theme === id}
            className={t.theme === id ? 'selected' : ''}
            onClick={() => {
              t.theme = id
              change()
            }}
          >
            <span style={{ background: c, color: id === 'dark' ? 'white' : '#25322c' }}>文</span>
            {name}
          </button>
        ))}
      </div>
      {sliders.map(([k, label, min, max, step, unit]) =>
        k === 'opacity' && !t.picture ? null : (
          <label className="sliderRow" key={k}>
            {label}
            <input
              type="range"
              aria-label={label}
              aria-valuetext={String(k === 'opacity' ? 100 - t.opacity : t[k]) + unit}
              min={min}
              max={max}
              step={step}
              value={k === 'opacity' ? 100 - t.opacity : Number(t[k])}
              onChange={(e) => {
                Object.assign(t, {
                  [k]: k === 'opacity' ? 100 - Number(e.target.value) : Number(e.target.value),
                })
                change()
              }}
            />
            <span>
              {k === 'opacity' ? 100 - t.opacity : t[k]}
              {unit}
            </span>
          </label>
        ),
      )}
      <label className="sliderRow">
        PDF 显示
        <select
          aria-label="PDF 显示"
          value={t.pdfThemeMode ?? 'original'}
          onChange={(e) => {
            t.pdfThemeMode = e.target.value as 'original' | 'themed'
            change()
          }}
        >
          <option value="original">保留原色</option>
          <option value="themed">跟随主题护眼</option>
        </select>
      </label>
      <PathSetting
        path={t.picture}
        pick={async () => {
          const [path] = await choose(false, true)
          if (path) background(path)
        }}
        clear={() => background('')}
        onDrop={async (e) => {
          e.preventDefault()
          e.stopPropagation()
          const paths = await dropped(e.dataTransfer)
          if (paths.some(supported)) await files(paths)
          else if (paths.length) background(paths[0])
        }}
      />
    </div>
  )
}

const centered = { scale: 1, x: 0, y: 0 }
export function Viewer() {
  const { path, doc, markup } = ui.lightbox!
  const image = useRef<HTMLImageElement>(null)
  const backgroundPress = useRef(false)
  const [view, setView] = useState(centered)
  const { scale, x, y } = view
  const copy = () => copyImage(path, doc, markup)
  // Leave enough of each edge visible to grab the image again.
  function limit({ scale, x, y }: typeof centered) {
    const img = image.current!
    const bound = (offset: number, size: number, viewport: number) => {
      const max = (viewport + size * scale) / 2 - Math.min(40, size * scale)
      return Math.max(-max, Math.min(max, offset))
    }
    return { scale, x: bound(x, img.offsetWidth, innerWidth), y: bound(y, img.offsetHeight, innerHeight) }
  }
  useLayoutEffect(() => {
    const before = document.activeElement
    image.current!.focus({ preventScroll: true })
    const resize = () => setView(limit)
    window.addEventListener('resize', resize)
    return () => {
      window.removeEventListener('resize', resize)
      if (before instanceof HTMLElement) before.focus({ preventScroll: true })
    }
  }, [])
  useLayoutEffect(() => {
    // Reset and zoom controls lose focus when they become disabled.
    if (document.activeElement === document.body || document.activeElement?.matches(':disabled'))
      image.current!.focus({ preventScroll: true })
  }, [view])
  function zoom(factor: number, clientX = innerWidth / 2, clientY = innerHeight / 2) {
    setView((old) => {
      const scale = Math.max(0.15, Math.min(10, old.scale * factor))
      const ratio = scale / old.scale
      // Hold the image point beneath the pointer fixed in viewport pixels.
      return limit({
        scale,
        x: old.x * ratio + (clientX - innerWidth / 2) * (1 - ratio),
        y: old.y * ratio + (clientY - innerHeight / 2) * (1 - ratio),
      })
    })
  }
  function pan(e: React.PointerEvent<HTMLImageElement>) {
    if (e.button !== 0 || !e.isPrimary) return
    const img = e.currentTarget
    const move = (px: number, py: number) =>
      setView(limit({ scale, x: x + px - e.clientX, y: y + py - e.clientY }))
    img.dataset.panning = ''
    trackPointer(e, move, (release) => {
      delete img.dataset.panning
      if (release) move(release.clientX, release.clientY)
      else setView(view)
    })
  }
  const close = () => {
    ui.lightbox = null
    emit()
  }
  return (
    <div
      className="lightbox"
      role="dialog"
      aria-modal="true"
      aria-label="查看图片"
      onPointerDownCapture={(e) => {
        // Cancelling a pan can put the backdrop under the release point.
        backgroundPress.current = e.target === e.currentTarget
      }}
      onClick={(e) => {
        if (backgroundPress.current && e.target === e.currentTarget) close()
      }}
      onWheel={(e) => {
        if (!e.deltaY || image.current?.hasAttribute('data-panning')) return
        const factor = e.deltaY < 0 ? 1.15 : 1 / 1.15
        if (e.target === image.current) zoom(factor, e.clientX, e.clientY)
        else zoom(factor)
      }}
      onKeyDown={(e) => {
        if (e.ctrlKey && !e.shiftKey && e.key.toLowerCase() === 'c') {
          e.preventDefault()
          if (!e.repeat) copy().catch(warn)
        }
        if (e.key === 'Tab') {
          const buttons = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('button:enabled')]
          if (e.shiftKey) buttons.reverse()
          if (e.target === image.current || e.target === buttons.at(-1)) {
            e.preventDefault()
            buttons[0].focus()
          }
        }
      }}
    >
      <img
        ref={image}
        tabIndex={-1}
        draggable={false}
        alt="原图"
        src={imgUrl(path)}
        style={{ transform: `translate(${x}px, ${y}px) scale(${scale})` }}
        onPointerDown={pan}
        onContextMenu={(e) => {
          e.preventDefault()
          menu(e.clientX, e.clientY, [['复制图片', copy, 'Ctrl C']])
        }}
        onDoubleClick={(e) => {
          if (scale === 1) zoom(2, e.clientX, e.clientY)
          else setView(centered)
        }}
      />
      <div className="pop">
        <Btn label="缩小" disabled={scale <= 0.15} onClick={() => zoom(0.8)}>
          <Minus />
        </Btn>
        <button
          className="percentage"
          title="恢复至 100% 并居中"
          disabled={scale === 1 && !x && !y}
          onClick={() => setView(centered)}
        >
          {Math.round(scale * 100)}%
        </button>
        <Btn label="放大" disabled={scale >= 10} onClick={() => zoom(1.25)}>
          <Plus />
        </Btn>
        {!web(path) && (
          <button onClick={() => host('reveal', { path }).catch(warn)}>在文件资源管理器中打开</button>
        )}
        <Btn label="关闭" onClick={close}>
          <X />
        </Btn>
      </div>
    </div>
  )
}
