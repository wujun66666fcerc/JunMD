import 'katex/dist/katex.min.css'
import {
  ArrowLeft,
  ArrowRight,
  CaseSensitive,
  Code2,
  FileWarning,
  ClipboardPaste,
  Globe,
  RefreshCw,
  Columns2,
  Maximize,
  MoreHorizontal,
  Settings as SettingsIcon,
  FolderOpen,
  NotebookPen,
  PanelLeft,
  PanelRight,
  Rows2,
  Search,
} from 'lucide-react'
import React, { Suspense, lazy, useEffect } from 'react'
import { createRoot } from 'react-dom/client'
import { dropped, host, pasteInto, practicing } from './bridge'
import { Btn, Menu, Question, Welcome, resizeLayout } from './common'
import { PaneView } from './editor'
import { OutlineButton } from './outline'
import { DocumentTitle } from './documentTitle'
import { Library, fileMenu } from './library'
import { docKind, Layout, imgUrl, Pane, panes } from './model'
import { UpdateNotice } from './updateNotice'
import { BrowserLayoutSync } from './browserPane'
const ExportDialog = lazy(() => import('./exportDialog').then((m) => ({ default: m.ExportDialog })))
const DeleteDialog = lazy(() => import('./deleteDialog').then((m) => ({ default: m.DeleteDialog })))
const ReadingPreferences = lazy(() => import('./panels').then((m) => ({ default: m.ReadingPreferences })))
const Viewer = lazy(() => import('./panels').then((m) => ({ default: m.Viewer })))
const GlobalSearch = lazy(() => import('./globalSearch').then((m) => ({ default: m.GlobalSearch })))
const Compare = lazy(() => import('./versions').then((m) => ({ default: m.Compare })))
const Recovery = lazy(() => import('./versions').then((m) => ({ default: m.Recovery })))
const TagDialog = lazy(() => import('./tagDialog').then((m) => ({ default: m.TagDialog })))
const SettingsCenter = lazy(() => import('./settingsCenter').then((m) => ({ default: m.SettingsCenter })))
const WhatsNew = lazy(() => import('./whatsNew').then((m) => ({ default: m.WhatsNew })))
const TourWindow = lazy(() => import('./tourWindow').then((m) => ({ default: m.TourWindow })))
const CommandPalette = lazy(() => import('./commandPalette').then((m) => ({ default: m.CommandPalette })))
import {
  openExport,
  actions,
  active,
  boot,
  browse,
  capture,
  change,
  close,
  create,
  dismissToast,
  docs,
  emit,
  emitOverlay,
  files,
  getDocVersion,
  getGlobalVersion,
  getLayoutVersion,
  getOverlayVersion,
  getPaneVersion,
  getPrefsVersion,
  hide,
  locateEntry,
  menu,
  meta,
  mode,
  openBrowser,
  pauseToast,
  s,
  save,
  select,
  split,
  toggleLibrary,
  toggleMaximizePane,
  travel,
  ui,
  useStoreSelector,
  warn,
} from './store'
import './style.css'
import './writing.css'
import './tags.css'
import { hint, resolveKey, type Action } from './shortcuts'
import { cloud, cloudLabel, startCloud, quickSync, cloudIssue } from './cloud'
import { installHints } from './hints'

// Isolate each pane so typing or toggling mode in one pane never rerenders
// sibling document panes or browser panes.
const PaneHost = React.memo(function PaneHost({ p, multi }: { p: Pane; multi: boolean }) {
  useStoreSelector(() => [
    getGlobalVersion(),
    getPaneVersion(p.id),
    getDocVersion(p.doc),
    getPrefsVersion(),
    s.active === p.id,
    multi,
    ui.maximizedPane === p.id,
    ui.focus,
    ui.settings,
    ui.search,
    !!ui.menu,
    ui.notes,
    p.doc,
    p.mode,
    p.browser?.url ?? '',
    p.browser?.title ?? '',
    p.outline,
    p.side,
    p.dock ?? '',
  ])
  return <PaneView p={p} />
})

// Moving even a keyed DOM subtree can reset native scroll offsets and selection.
// Keep mount order stable and change only the rectangles assigned to panes.
function LayoutView({ layout }: { layout: Layout }) {
  const [, reposition] = React.useReducer((n) => n + 1, 0)
  const paneList = panes(layout)
  const multi = paneList.length > 1
  const maximized = multi ? ui.maximizedPane : ''
  const [order, setOrder] = React.useState(() => paneList.map((p) => p.id))
  const views = new Map<string, React.ReactElement>(),
    dividers: React.ReactElement[] = []
  const pct = (value: number) => value * 100 + '%'
  function place(l: Layout, x: number, y: number, w: number, h: number) {
    if ('pane' in l) {
      const isMax = maximized === l.pane.id
      const hidden = !!maximized && !isMax
      views.set(
        l.pane.id,
        <div
          key={l.pane.id}
          className="paneSlot"
          hidden={hidden}
          style={
            isMax
              ? { left: '0%', top: '0%', width: '100%', height: '100%', readingOrder: 0 }
              : { left: pct(x), top: pct(y), width: pct(w), height: pct(h), readingOrder: views.size }
          }
        >
          <PaneHost p={l.pane} multi={multi} />
        </div>,
      )
      return
    }
    const row = l.axis === 'row'
    const edge = row ? x + w * l.ratio : y + h * l.ratio
    const line = row
      ? { left: pct(edge), top: pct(y), height: pct(h) }
      : { top: pct(edge), left: pct(x), width: pct(w) }
    if (!maximized)
      dividers.push(
        <i
          key={l.id}
          className={l.axis}
          style={line}
          title="拖动调整分栏比例，双击均分"
          onDoubleClick={() => {
            l.ratio = 0.5
            change()
          }}
          onPointerDown={(e) => {
            const rect = e.currentTarget.parentElement!.getBoundingClientRect(),
              old = l.ratio,
              span = row ? rect.width * w : rect.height * h
            const next = (dx: number, dy: number) =>
              Math.max(0.13, Math.min(0.87, old + (row ? dx : dy) / span))
            resizeLayout(
              e,
              (dx, dy) => {
                l.ratio = next(dx, dy)
                reposition()
              },
              () => {
                l.ratio = old
              },
              (dx, dy) => (next(dx, dy) - old) * span,
            )
          }}
        />,
      )
    if (row) {
      place(l.a, x, y, edge - x, h)
      place(l.b, edge, y, x + w - edge, h)
    } else {
      place(l.a, x, y, w, edge - y)
      place(l.b, x, edge, w, y + h - edge)
    }
  }
  place(layout, 0, 0, 1, 1)
  if (order.length !== views.size || order.some((id) => !views.has(id))) {
    const mounted = order.filter((id) => views.has(id))
    setOrder([...mounted, ...[...views.keys()].filter((id) => !mounted.includes(id))])
  }
  return (
    <div className="split">
      {order.map((id) => views.get(id))}
      {dividers}
    </div>
  )
}
function toolbarMenu(e: React.MouseEvent<HTMLButtonElement>) {
  menu(
    e.clientX,
    e.clientY,
    [
      ['打开文件', () => browse(), hint('open', s.shortcuts)],
      ['新建文档', () => create(), hint('new', s.shortcuts)],
    ],
    e.currentTarget,
  )
}
function openSettings() {
  if (practicing) return
  hide()
  cloud.open = cloudIssue()
  cloud.focusId = ''
  ui.settings = true
  emit()
}
let focusOrigin = ''
function focus() {
  capture()
  ui.focus = !ui.focus
  const id = active().doc
  if (ui.focus) focusOrigin = id
  else if (s.library && id && id !== focusOrigin) locateEntry(id)
  hide()
}
const Toolbar = React.memo(function Toolbar() {
  useStoreSelector(() => {
    const p = active()
    return [
      getGlobalVersion(),
      getLayoutVersion(),
      getOverlayVersion(),
      getPrefsVersion(),
      getPaneVersion(p.id),
      getDocVersion(p.doc),
      p.id,
      p.doc,
      p.mode,
      p.outline,
      p.past.length,
      p.future.length,
      !!p.browser,
      ui.notes,
      ui.prefs,
      s.library,
      s.side,
      !!ui.update,
      cloud.user?.account ?? '',
      cloud.busy,
      cloudIssue(),
    ]
  })
  const p = active(),
    m = meta(p.doc),
    multi = panes(s.layout).length > 1
  const kind = m?.path ? docKind(m.path) : 'md'
  const readable = !!m && !p.browser && !docs[p.doc]?.missing
  const editable = readable && kind === 'md'
  function togglePanel(key: 'notes' | 'prefs') {
    const show = !ui[key]
    ui.notes = ui.prefs = false
    if (show) {
      actions[p.id]?.dismissFind()
      ui[key] = true
    }
    emitOverlay()
  }
  function file(e: React.MouseEvent) {
    e.preventDefault()
    fileMenu(p, e.clientX, e.clientY, e.currentTarget as HTMLElement)
  }
  return (
    <header className="top">
      <Btn label="文档库" on={s.library} onClick={toggleLibrary}>
        {s.side === 'left' ? <PanelLeft /> : <PanelRight />}
      </Btn>
      <Btn popup label="打开与新建" onClick={toolbarMenu}>
        <FolderOpen />
      </Btn>
      <i />
      <Btn
        label="后退"
        cls="historyBtn"
        disabled={!p.past.length}
        data-tip={['后退到上一处', hint('back', s.shortcuts)].filter(Boolean).join(' · ')}
        onClick={() => travel(p).catch(warn)}
        onContextMenu={(e) => {
          if (!p.past.length) return
          e.preventDefault()
          menu(
            e.clientX,
            e.clientY,
            p.past
              .slice()
              .reverse()
              .slice(0, 12)
              .map((v, idx) => [
                meta(v.doc)?.name || '未命名文档',
                async () => {
                  for (let k = 0; k <= idx; k++) await travel(p)
                },
              ]),
            e.currentTarget,
          )
        }}
      >
        <ArrowLeft />
      </Btn>
      <Btn
        label="前进"
        cls="historyBtn"
        disabled={!p.future.length}
        data-tip={['前进到下一处', hint('forward', s.shortcuts)].filter(Boolean).join(' · ')}
        onClick={() => travel(p, true).catch(warn)}
        onContextMenu={(e) => {
          if (!p.future.length) return
          e.preventDefault()
          menu(
            e.clientX,
            e.clientY,
            p.future
              .slice()
              .reverse()
              .slice(0, 12)
              .map((v, idx) => [
                meta(v.doc)?.name || '未命名文档',
                async () => {
                  for (let k = 0; k <= idx; k++) await travel(p, true)
                },
              ]),
            e.currentTarget,
          )
        }}
      >
        <ArrowRight />
      </Btn>
      <DocumentTitle p={p} menu={file} position={multi ? 'toolbar' : 'single'} />
      <div className="spacer" />
      {editable && (
        <Btn
          cls="sourceToggle"
          on={p.mode === 'raw'}
          label="源码"
          onClick={() => mode(p, p.mode === 'raw' ? 'read' : 'raw')}
        >
          <Code2 />
          <span>源码</span>
        </Btn>
      )}
      {m && (
        <Btn label="私人笔记" on={ui.notes} onClick={() => togglePanel('notes')}>
          <NotebookPen />
        </Btn>
      )}
      <Btn
        label={readable ? '搜索' : '全库搜索'}
        popup={readable}
        onMouseDown={(e) => e.preventDefault()}
        onClick={(e) => {
          const global = () => {
            ui.search = true
            emit()
          }
          if (!readable) return global()
          menu(
            e.clientX,
            e.clientY,
            [
              ['查找当前文档', () => actions[p.id]?.find(false, 'menu'), hint('find', s.shortcuts)],
              ...(editable
                ? ([
                    ['查找与替换', () => actions[p.id]?.find(true, 'menu'), hint('replace', s.shortcuts)],
                  ] as [string, () => unknown, string][])
                : []),
              ['全库搜索', global, hint('search', s.shortcuts)],
            ],
            e.currentTarget,
          )
        }}
      >
        <Search />
      </Btn>
      <Btn label="阅读偏好" on={ui.prefs} onClick={() => togglePanel('prefs')}>
        <CaseSensitive />
      </Btn>
      <i />
      <Btn label="左右分栏" onClick={() => split(p, 'row')}>
        <Columns2 />
      </Btn>
      <Btn label="上下分栏" onClick={() => split(p, 'column')}>
        <Rows2 />
      </Btn>
      <Btn label="内置浏览器" on={!!p.browser} onClick={() => openBrowser('', p, !!(p.doc || p.browser))}>
        <Globe />
      </Btn>
      {!multi && readable && <OutlineButton p={p} open={p.outline} />}
      <Btn
        label="专注阅读"
        disabled={!readable}
        data-tip={['专注阅读', hint('focus', s.shortcuts)].filter(Boolean).join(' · ')}
        onClick={focus}
      >
        <Maximize />
      </Btn>
      {cloud.user && (
        <Btn
          cls="cloudRefresh"
          label="立即同步坚果云"
          disabled={cloud.busy}
          onClick={quickSync}
          data-tip={cloud.busy ? cloudLabel() : '立即同步坚果云'}
        >
          <RefreshCw />
        </Btn>
      )}
      <Btn
        cls="narrowMore"
        popup
        label="更多操作"
        onClick={(e) => {
          menu(
            e.clientX,
            e.clientY,
            [
              ['后退', () => travel(p).catch(warn), hint('back', s.shortcuts), () => !p.past.length],
              ['前进', () => travel(p, true).catch(warn), hint('forward', s.shortcuts), () => !p.future.length],
              null,
              ['左右分栏', () => split(p, 'row'), hint('splitRight', s.shortcuts)],
              ['上下分栏', () => split(p, 'column')],
              ['内置浏览器', () => openBrowser('', p, !!(p.doc || p.browser))],
            ],
            e.currentTarget,
          )
        }}
      >
        <MoreHorizontal />
      </Btn>
      <Btn
        aria-haspopup="dialog"
        label="设置中心"
        data-tip={[
          '设置中心',
          cloud.user ? cloudLabel() : '',
          ui.update ? '发现新版本 ' + ui.update.version : hint('settings', s.shortcuts),
        ]
          .filter(Boolean)
          .join(' · ')}
        cls={[ui.update ? 'hasUpdate' : '', cloudIssue() ? 'cloudIssue' : ''].join(' ')}
        onClick={openSettings}
      >
        <SettingsIcon />
      </Btn>
    </header>
  )
})
// WinForms hosts just one WebView. At either end of the native tab order
// Windows can move focus out of the document with nowhere else to put it.
// Only inspect controls on wrap, leaving normal tabs and editor indentation alone.
function TabBoundary({ reverse = false }: { reverse?: boolean }) {
  function wrap() {
    const controls = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button, input, select, textarea, a[href], [tabindex], [contenteditable=true]',
      ),
    )
    if (reverse) controls.reverse()
    for (const el of controls) {
      if (
        el.classList.contains('tabBoundary') ||
        (el.tabIndex < 0 && !el.isContentEditable) ||
        el.matches(':disabled') ||
        !el.checkVisibility({ visibilityProperty: true })
      )
        continue
      el.focus({ preventScroll: true })
      if (document.activeElement === el) break
    }
  }
  return <span className="tabBoundary" tabIndex={0} onFocus={wrap} />
}
function App() {
  useStoreSelector(() => [
    getGlobalVersion(),
    getLayoutVersion(),
    getPrefsVersion(),
    getOverlayVersion(),
    ui.loaded,
    s.started,
    ui.focus,
    s.library,
    s.side,
    s.outer,
    ui.prefs,
    ui.settings,
    ui.commandPalette,
    ui.exportDoc,
    ui.previousVersion,
    ui.tour,
    ui.tagEditor,
    ui.lightbox,
    ui.compare,
    ui.deleting.length,
    ui.recovery.length,
    ui.menu,
    ui.question,
    ui.toast,
    ui.toasts.length,
    ui.appIcon,
    s.prefs.theme,
    s.prefs.font,
    s.prefs.size,
    s.prefs.line,
    s.prefs.width,
    s.prefs.picture,
    s.prefs.opacity,
    s.prefs.light,
  ])
  const p = active(),
    m = meta(p.doc),
    t = s.prefs
  const resolvedTheme =
    t.theme === 'auto'
      ? window.matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : t.theme
  useEffect(() => {
    if (t.theme !== 'auto') return
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const sync = () => {
      document.documentElement.dataset.theme = mq.matches ? 'dark' : 'light'
      host('title', { text: m ? m.name + '   ·   ' : '', dark: mq.matches }).catch(() => {})
    }
    mq.addEventListener('change', sync)
    return () => mq.removeEventListener('change', sync)
  }, [t.theme, m?.name])
  React.useInsertionEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme
    const css = document.documentElement.style
    const fontStack =
      t.font === 'serif'
        ? '"Noto Serif SC", "Source Han Serif SC", "Songti SC", Georgia, serif'
        : t.font === 'mono'
          ? '"JetBrains Mono", "Cascadia Code", Consolas, "Microsoft YaHei Mono", monospace'
          : ''
    if (fontStack) css.setProperty('--font-body', fontStack)
    else css.removeProperty('--font-body')
    css.setProperty('--size', t.size + 'px')
    css.setProperty('--line', String(t.line))
    css.setProperty('--measure', t.width + 'px')
    css.setProperty('--wall', t.picture ? 'url("' + imgUrl(t.picture) + '")' : 'none')
    css.setProperty('--alpha', String(t.opacity / 100))
    css.setProperty('--dim', String(1 - t.light / 100))
  }, [resolvedTheme, t.font, t.size, t.line, t.width, t.picture, t.opacity, t.light])
  useEffect(() => {
    if (ui.loaded) host('title', { text: m ? m.name + '   ·   ' : '', dark: resolvedTheme === 'dark' })
  }, [m?.name, resolvedTheme, ui.loaded])
  useEffect(() => {
    const icon = document.querySelector<HTMLLinkElement>('link[rel="icon"]')!
    icon.type = ui.appIcon ? 'image/x-icon' : 'image/png'
    icon.href = ui.appIcon || 'mark.png'
  }, [ui.appIcon])
  if (!ui.loaded) return null
  const lib = s.library && !ui.focus && (s.outer || panes(s.layout).length > 1) ? <Library /> : null
  return (
    <>
      <TabBoundary reverse />
      {!s.started ? (
        <div
          className="first"
          onDragOver={(e) => e.preventDefault()}
          onDrop={async (e) => {
            e.preventDefault()
            e.stopPropagation()
            await files(await dropped(e.dataTransfer))
          }}
        >
          <Welcome p={p} />
        </div>
      ) : (
        <>
          {!ui.focus && <Toolbar />}
          <main className="work">
            {s.side === 'left' && lib}
            <LayoutView layout={s.layout} />
            {s.side === 'right' && lib}
          </main>
        </>
      )}
      <Suspense fallback={<div className="loadingSlot" aria-busy="true" />}>
        {ui.prefs && <ReadingPreferences />}
        {ui.settings && <SettingsCenter />}
        {ui.exportDoc && <ExportDialog id={ui.exportDoc} />}
        {ui.previousVersion !== null && !ui.recovery.length && !ui.question && (
          <WhatsNew previous={ui.previousVersion} />
        )}
        {ui.tour && ui.previousVersion === null && !ui.recovery.length && !ui.question && !ui.settings && (
          <TourWindow tour={ui.tour} />
        )}
        {ui.search && <GlobalSearch />}
        {ui.commandPalette && <CommandPalette />}
        {ui.tagEditor && <TagDialog {...ui.tagEditor} />}
        {ui.lightbox && <Viewer />}
        {ui.compare && <Compare key={ui.compare} />}
        {ui.deleting.length > 0 && <DeleteDialog />}
        {ui.recovery.length > 0 && <Recovery key={ui.recovery[0]} />}
      </Suspense>
      <UpdateNotice />
      {ui.menu && <Menu />}
      {ui.question && <Question />}
      {ui.toasts.length > 0 && (
        <div className="toastStack" role="region" aria-label="通知">
          {ui.toasts.map((item) => (
            <div
              key={item.id}
              className={'toast' + (item.kind === 'error' ? ' error' : '')}
              role="status"
              aria-live={item.kind === 'error' ? 'assertive' : 'polite'}
              onMouseEnter={() => pauseToast(item.id, true)}
              onMouseLeave={() => pauseToast(item.id, false)}
            >
              <span>{item.text}</span>
              {item.action && (
                <button
                  type="button"
                  className="toastAction"
                  onClick={() => {
                    item.action!.run()
                    dismissToast(item.id)
                  }}
                >
                  {item.action.label}
                </button>
              )}
              {item.kind === 'error' && (
                <button
                  type="button"
                  className="toastClose"
                  aria-label="关闭通知"
                  onClick={() => dismissToast(item.id)}
                >
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      <div className="dim" />
      <BrowserLayoutSync />
      <TabBoundary />
    </>
  )
}
// Catch writable fields before an ancestor (notably a library row) opens its own menu.
// The Markdown writer and live editor add paste alongside their existing commands.
window.addEventListener(
  'contextmenu',
  (e) => {
    const field = e.target
    if (
      e.defaultPrevented ||
      !(
        field instanceof HTMLTextAreaElement ||
        (field instanceof HTMLInputElement &&
          /^(text|search|url|tel|email|password|number)$/.test(field.type))
      ) ||
      field.matches(':disabled,[readonly],.writer')
    )
      return
    e.preventDefault()
    e.stopPropagation()
    field.focus({ preventScroll: true })
    if (field !== document.activeElement) return
    ui.menu = {
      x: e.clientX,
      y: e.clientY,
      field,
      items: [['粘贴', () => pasteInto(field), 'Ctrl V', undefined, ClipboardPaste]],
    }
    emit()
  },
  true,
)
window.addEventListener(
  'pointerdown',
  (e) => {
    const target = e.target as HTMLElement
    // Clicking Paste belongs to the input, including transient pickers and rename.
    if (ui.menu?.field && target.closest('.menu')) {
      e.preventDefault()
      e.stopImmediatePropagation()
      return
    }
    if (ui.menu && !target.closest('.menu') && !ui.menu.anchor?.contains(target)) {
      ui.menu = null
      emit()
    }
    if (ui.prefs && !target.closest('.preferences,[aria-label="阅读偏好"]')) {
      ui.prefs = false
      emit()
    }
    if (ui.notes && !target.closest('.notelist,[aria-label="私人笔记"]')) {
      ui.notes = false
      emit()
    }
  },
  true,
)
// WebView can send a native undo to the previously edited textarea when
// a select or button owns focus. Never move edits across controls.
window.addEventListener(
  'beforeinput',
  (e) => {
    if (
      (e.inputType === 'historyUndo' || e.inputType === 'historyRedo') &&
      e.target !== document.activeElement
    )
      e.preventDefault()
  },
  true,
)
window.addEventListener('keydown', (e) => {
  if (!e.ctrlKey && !e.altKey && e.key !== 'Escape' && !e.key.startsWith('F')) return
  if (e.defaultPrevented || e.isComposing || !ui.loaded || document.querySelector('dialog[open]')) return
  const p = active(),
    k = e.key.toLowerCase(),
    input = ui.search || (e.target as HTMLElement)?.matches('input,select,textarea:not(.writer)')
  if (k === 'escape') {
    if (ui.lightbox) ui.lightbox = null
    else if (ui.settings) ui.settings = false
    else if (ui.exportDoc) ui.exportDoc = ''
    else if (ui.tagEditor) ui.tagEditor = null
    else if (ui.compare) ui.compare = ''
    else if (ui.deleting.length) ui.deleting = []
    else if (ui.search || ui.commandPalette || ui.notes || ui.prefs || ui.menu) {
      const resume = (ui.prefs || ui.notes) && !ui.menu && p.mode !== 'read'
      e.preventDefault()
      ui.commandPalette = false
      hide()
      if (resume) actions[p.id]?.resumeEditor()
      return
    }
    else if (actions[p.id]?.closeNote()) {
      e.preventDefault()
      return
    } else if (ui.focus) focus()
    else return
    e.preventDefault()
    emit()
    return
  }
  if (ui.lightbox) return
  const id = resolveKey(e, s.shortcuts)
  if (!id) return
  if (ui.search && (id === 'search' || id === 'find')) {
    e.preventDefault()
    document.querySelector<HTMLInputElement>('.global header input')?.select()
    return
  }
  if (
    input &&
    !['find', 'search', 'save', 'saveAs', 'settings', 'focus'].includes(id) &&
    !(id === 'replace' && (e.target as HTMLElement).closest('.find'))
  )
    return
  function search() {
    actions[p.id]?.closeNote()
    ui.notes = false
    ui.search = true
    emit()
  }
  const map: Partial<Record<Action, () => unknown>> = {
    settings: openSettings,
    commandPalette: () => {
      ui.commandPalette = !ui.commandPalette
      if (ui.commandPalette) hide()
      else emitOverlay()
    },
    focus,
    back: () => travel(p).catch(warn),
    forward: () => travel(p, true).catch(warn),
    open: () => browse(),
    new: () => create(),
    save: () => p.doc && docs[p.doc]?.kind === 'md' && save(p.doc, 'save'),
    saveAs: () => p.doc && docs[p.doc]?.kind === 'md' && save(p.doc, 'copy'),
    export: () => openExport(p.doc),
    close: () => close(p),
    edit: () => p.doc && docs[p.doc]?.kind === 'md' && mode(p, p.mode === 'read' ? 'edit' : 'read'),
    source: () => p.doc && docs[p.doc]?.kind === 'md' && mode(p, p.mode === 'raw' ? 'read' : 'raw'),
    find: () => (!p.doc || docs[p.doc]?.missing ? search() : actions[p.id]?.find()),
    replace: () => !docs[p.doc]?.missing && actions[p.id]?.find(docs[p.doc]?.kind === 'md'),
    search,
    library: () => {
      toggleLibrary()
      if (s.library) {
        requestAnimationFrame(() => {
          const item =
            document.querySelector<HTMLElement>('.library [aria-current="page"]') ??
            document.querySelector<HTMLElement>('.library [role="treeitem"]')
          item?.focus({ preventScroll: true })
        })
      }
    },
    outline: () => actions[p.id]?.toggleOutline(true),
    notes: () => {
      if (!meta(p.doc)) return
      ui.prefs = false
      ui.notes = !ui.notes
      emitOverlay()
    },
    splitRight: () => split(p, 'row'),
    maximizePane: () => toggleMaximizePane(p.id),
    nextPane: () => {
      const list = panes(s.layout)
      if (list.length < 2) return
      const idx = list.findIndex((x) => x.id === p.id)
      select(list[(idx + 1) % list.length])
    },
    bold:
      p.mode === 'read' && s.shortcuts?.bold === undefined && s.shortcuts?.library === undefined
        ? toggleLibrary
        : undefined,
  }
  const run = map[id]
  if (run) {
    e.preventDefault()
    if (!e.repeat) run()
  }
})
document.addEventListener('dragover', (e) => {
  e.preventDefault()
  if (!ui.loaded || !e.dataTransfer?.types.includes('Files') || !s.started) return
  const edge = s.side === 'left' ? e.clientX : innerWidth - e.clientX
  if (edge < 42 && (ui.focus || !s.library)) {
    ui.focus = false
    s.library = true
    change()
  }
})
document.addEventListener('drop', (e) => {
  e.preventDefault()
  if (ui.loaded && e.dataTransfer?.files.length && !document.querySelector('dialog[open]'))
    dropped(e.dataTransfer)
      .then((paths) => files(paths))
      .catch(warn)
})
window.addEventListener('unhandledrejection', (e) => warn(e.reason))
installHints()
const root = createRoot(document.getElementById('app')!)
root.render(<App />)
const start = practicing
  ? import('./practice').then(({ startPractice }) => startPractice())
  : boot().then(
      (ok) =>
        new Promise<void>((resolve) => {
          requestAnimationFrame(() =>
            setTimeout(() => {
              startCloud(ok)
              resolve()
            }, 0),
          )
        }),
    )
start.catch((e) => {
  if (ui.loaded) return warn(e)
  root.render(
    <main className="startupError">
      <FileWarning aria-hidden />
      <h1>无法打开工作区</h1>
      <div role="alert">{e instanceof Error ? e.message : String(e)}</div>
      <button className="primary" autoFocus onClick={() => location.reload()}>
        <RefreshCw size={15} aria-hidden />
        重试
      </button>
    </main>,
  )
})
