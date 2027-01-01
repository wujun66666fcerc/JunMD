import { ArrowLeft, ArrowRight, BookmarkPlus, ExternalLink, Globe, Quote, RotateCw, X } from 'lucide-react'
import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { copyText, host, messages } from './bridge'
import { Btn } from './common'
import type { Pane } from './model'
import {
  actions,
  active,
  change,
  emit,
  getGlobalVersion,
  getLayoutVersion,
  rememberBrowserUrl,
  s,
  saveBrowserPage,
  toast,
  ui,
  useStoreSelector,
  warn,
} from './store'
import './browser.css'

type RuntimeState = {
  loading: boolean
  canBack: boolean
  canForward: boolean
  error: string
}

const runtimeMap = new Map<string, RuntimeState>()
export function clearBrowserRuntime(paneId: string) {
  runtimeMap.delete(paneId)
}

function normalizeUrl(raw: string) {
  const value = raw.trim()
  if (!value) return ''
  if (/^https?:\/\//i.test(value)) return value
  if (/^(localhost|127\.0\.0\.1|\[\:\:1\])(:\d+)?(\/|$)/i.test(value)) return 'http://' + value
  if (!/\s/.test(value) && value.includes('.')) return 'https://' + value
  return 'https://cn.bing.com/search?q=' + encodeURIComponent(value)
}

function modalOverlayOpen() {
  return !!(
    ui.settings ||
    ui.search ||
    ui.commandPalette ||
    ui.exportDoc ||
    ui.tagEditor ||
    ui.lightbox ||
    ui.compare ||
    ui.question ||
    ui.deleting.length ||
    ui.recovery.length ||
    ui.previousVersion !== null ||
    ui.tour ||
    ui.pendingTree ||
    document.body.classList.contains('draggingLayout') ||
    document.body.classList.contains('movingPane') ||
    document.body.classList.contains('docking')
  )
}
function rectsIntersect(a: DOMRect, b: DOMRect) {
  return a.left < b.right && a.right > b.left && a.top < b.bottom && a.bottom > b.top
}
function popoverOverlaps(rect: DOMRect) {
  const nodes = document.querySelectorAll<HTMLElement>('.menu,.preferences,.notelist,.updateNotice')
  for (const node of nodes) {
    const r = node.getBoundingClientRect()
    if (r.width > 0 && r.height > 0 && rectsIntersect(rect, r)) return true
  }
  return false
}
function anyOverlayOpen() {
  return modalOverlayOpen() || !!(ui.menu || ui.prefs || ui.notes || document.querySelector('.updateNotice'))
}

let layoutFrame = 0
let lastLayout = ''
let listenersInstalled = false

export function syncBrowserLayouts() {
  if (layoutFrame) return
  layoutFrame = requestAnimationFrame(() => {
    layoutFrame = 0
    const viewports = [...document.querySelectorAll<HTMLElement>('.browserViewport[data-browser-pane]')]
    if (!viewports.length) {
      if (lastLayout) {
        lastLayout = ''
        void host('browserLayout', { vw: window.innerWidth, vh: window.innerHeight, views: [] }).catch(
          () => {},
        )
      }
      return
    }
    const modalOccluded = modalOverlayOpen()
    const views = viewports.map((el) => {
      const id = el.dataset.browserPane!
      const failed = !!runtimeMap.get(id)?.error
      if (modalOccluded || failed) return { id, x: 0, y: 0, width: 0, height: 0, visible: false }
      const rect = el.getBoundingClientRect()
      const occluded = popoverOverlaps(rect)
      const slot = el.closest<HTMLElement>('.paneSlot')
      const hidden =
        !el.checkVisibility({ visibilityProperty: true }) ||
        slot?.hidden ||
        slot?.hasAttribute('data-settling')
      return {
        id,
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        visible: !occluded && !failed && !hidden && rect.width >= 8 && rect.height >= 8,
      }
    })
    const bounds = { vw: window.innerWidth, vh: window.innerHeight, views }
    const key = JSON.stringify(bounds)
    if (key === lastLayout) return
    lastLayout = key
    void host('browserLayout', bounds).catch(() => {
      lastLayout = ''
    })
  })
}

export function installBrowserEvents() {
  if (listenersInstalled) return
  listenersInstalled = true
  messages.addEventListener('browserEvent', (e) => {
    const data = (e as CustomEvent).detail as {
      id: string
      kind: string
      url?: string
      title?: string
      loading?: boolean
      canBack?: boolean
      canForward?: boolean
      error?: string
    }
    if (!data?.id) return
    const state = runtimeMap.get(data.id) ?? { loading: false, canBack: false, canForward: false, error: '' }
    if (data.kind === 'state') {
      if (data.loading === true && data.error === undefined) state.error = ''
      if (data.loading !== undefined) state.loading = data.loading
      if (data.canBack !== undefined) state.canBack = data.canBack
      if (data.canForward !== undefined) state.canForward = data.canForward
      if (data.error !== undefined) state.error = data.error
      runtimeMap.set(data.id, state)
      const paneEl = document.querySelector(`[data-pane="${CSS.escape(data.id)}"]`)
      if (paneEl) {
        const event = new CustomEvent('junmd-browser-update', { detail: { ...data, ...state } })
        paneEl.dispatchEvent(event)
      }
      if (data.error !== undefined || data.loading === true) syncBrowserLayouts()
    } else if (data.kind === 'blocked') {
      toast('已阻止非 http/https 地址：' + (data.url || ''))
    } else if (data.kind === 'crashed') {
      state.error = data.error || '网页进程中断'
      state.loading = false
      runtimeMap.set(data.id, state)
      const paneEl = document.querySelector(`[data-pane="${CSS.escape(data.id)}"]`)
      if (paneEl) {
        paneEl.dispatchEvent(new CustomEvent('junmd-browser-update', { detail: { ...data, ...state } }))
      }
      syncBrowserLayouts()
      emit()
    }
  })

  messages.addEventListener('browserShortcut', (e) => {
    const id = (e as CustomEvent).detail as string
    if (id === 'url') {
      const target = document.querySelector<HTMLInputElement>(
        `[data-pane="${CSS.escape(active().id)}"] .browserUrlForm input`,
      )
      target?.focus()
      target?.select()
    } else if (id === 'library') {
      s.library = !s.library
      change()
    } else if (id === 'search') {
      ui.search = true
      emit()
    } else if (id === 'commandPalette') {
      ui.commandPalette = !ui.commandPalette
      emit()
    } else if (id === 'settings') {
      ui.settings = true
      emit()
    } else if (id === 'focus') {
      ui.focus = !ui.focus
      emit()
    } else if (id === 'close') {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', code: 'KeyW', ctrlKey: true, cancelable: true }))
    } else if (id === 'back') {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowLeft', code: 'ArrowLeft', altKey: true, cancelable: true }),
      )
    } else if (id === 'forward') {
      window.dispatchEvent(
        new KeyboardEvent('keydown', { key: 'ArrowRight', code: 'ArrowRight', altKey: true, cancelable: true }),
      )
    }
  })

  window.addEventListener('resize', syncBrowserLayouts)
}

export function BrowserLayoutSync() {
  const layoutSig = useStoreSelector(() => [getGlobalVersion(), getLayoutVersion(), anyOverlayOpen()])
  useEffect(() => {
    installBrowserEvents()
  }, [])
  useEffect(() => {
    syncBrowserLayouts()
  }, [layoutSig])
  useEffect(() => {
    const bodyObserver = new MutationObserver(() => syncBrowserLayouts())
    bodyObserver.observe(document.body, { attributes: true, attributeFilter: ['class'] })
    return () => bodyObserver.disconnect()
  }, [])
  return null
}

export function BrowserPane({ p }: { p: Pane }) {
  const browser = p.browser!
  const urlInputRef = useRef<HTMLInputElement>(null)
  const viewportRef = useRef<HTMLDivElement>(null)
  const [address, setAddress] = useState(browser.url)
  const [saving, setSaving] = useState(false)
  const [runtime, setRuntime] = useState<RuntimeState>(
    () => runtimeMap.get(p.id) ?? { loading: false, canBack: false, canForward: false, error: '' },
  )

  const occluded = anyOverlayOpen()

  useEffect(() => {
    // Redirects and history changes update the current state in place.
    // An explicit navigation supplies a new state object.
    setAddress(browser.url)
    if (!browser.url) return
    host('browserOpen', { paneId: p.id, url: browser.url })
      .then(() => {
        lastLayout = ''
        syncBrowserLayouts()
      })
      .catch(warn)
  }, [p.id, browser])

  // Receive host navigation state updates for this pane.
  useEffect(() => {
    const paneEl = viewportRef.current?.closest('.pane')
    if (!paneEl) return
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent).detail as RuntimeState & { url?: string; title?: string }
      if (p.browser !== browser) return
      if (detail.url && /^https?:\/\//i.test(detail.url) && browser.url !== detail.url) {
        browser.url = detail.url
        if (document.activeElement !== urlInputRef.current) setAddress(detail.url)
      }
      if (typeof detail.title === 'string' && browser.title !== detail.title) {
        browser.title = detail.title
        emit()
      }
      if (browser.url && !detail.loading && !detail.error && detail.url)
        rememberBrowserUrl(browser.url, browser.title)
      setRuntime({
        loading: detail.loading,
        canBack: detail.canBack,
        canForward: detail.canForward,
        error: detail.error,
      })
    }
    paneEl.addEventListener('junmd-browser-update', onUpdate)
    return () => paneEl.removeEventListener('junmd-browser-update', onUpdate)
  }, [p.id, browser])

  // Keep native WebView2 bounds synchronized on resize/split/sidebar drag.
  useLayoutEffect(() => {
    const el = viewportRef.current
    if (!el) return
    syncBrowserLayouts()
    const observer = new ResizeObserver(() => syncBrowserLayouts())
    observer.observe(el)
    const slot = el.closest('.paneSlot')
    const movement = new MutationObserver(() => syncBrowserLayouts())
    if (slot) movement.observe(slot, { attributes: true, attributeFilter: ['data-settling'] })
    return () => {
      movement.disconnect()
      observer.disconnect()
      syncBrowserLayouts()
    }
  }, [p.id])

  useEffect(() => {
    actions[p.id] = {
      capture: () => {},
      draftCursor: () => undefined,
      resumeEditor: () => {
        if (browser.url) void host('browserAction', { paneId: p.id, action: 'focus' }).catch(() => {})
        else urlInputRef.current?.focus()
      },
      toggleOutline: () => {},
      composing: () => false,
      holdTable: () => undefined,
      beforeRefresh: () => false,
      commitTags: () => {},
      closeNote: () => false,
      jump: () => {},
      find: () => urlInputRef.current?.select(),
      dismissFind: () => {},
      finish: () => {},
      insert: () => {},
    }
    return () => {
      delete actions[p.id]
    }
  }, [p.id, browser.url])

  function navigate(raw: string) {
    const targetUrl = normalizeUrl(raw)
    if (!targetUrl) return
    p.browser = { url: targetUrl, title: '' }
    change()
  }

  async function saveSnapshot() {
    if (!browser.url || saving) return
    setSaving(true)
    try {
      await saveBrowserPage(p.id)
    } finally {
      setSaving(false)
    }
  }

  async function copySelection() {
    try {
      const data = await host<{ text: string; title: string; url: string }>('browserSelection', {
        paneId: p.id,
      })
      if (!data.text.trim()) return toast('请先在网页中选中要摘录的文字')
      const quote = data.text
        .trim()
        .split(/\r?\n/)
        .map((line) => '> ' + line)
        .join('\n')
      const formatted = quote + '\n\n来源：[' + (data.title || data.url) + '](' + data.url + ')\n'
      await copyText(formatted)
      toast('已复制摘录与来源链接')
    } catch (e) {
      warn(e)
    }
  }

  const history = s.browserHistory ?? []
  const quickLinks = [
    { title: '本地开发服务', url: 'http://localhost:3000' },
    { title: '本地预览 8080', url: 'http://127.0.0.1:8080' },
    { title: 'MDN 文档', url: 'https://developer.mozilla.org/zh-CN/' },
    { title: 'GitHub', url: 'https://github.com/' },
  ]

  return (
    <div className="browserRoot">
      <div className="browserBar" role="toolbar" aria-label="内置浏览器工具栏">
        <Btn
          label="后退"
          disabled={!runtime.canBack}
          onClick={() => void host('browserAction', { paneId: p.id, action: 'back' }).catch(warn)}
        >
          <ArrowLeft />
        </Btn>
        <Btn
          label="前进"
          disabled={!runtime.canForward}
          onClick={() => void host('browserAction', { paneId: p.id, action: 'forward' }).catch(warn)}
        >
          <ArrowRight />
        </Btn>
        <Btn
          label={runtime.loading ? '停止' : '刷新'}
          disabled={!browser.url}
          onClick={() =>
            void host('browserAction', { paneId: p.id, action: runtime.loading ? 'stop' : 'reload' }).catch(
              warn,
            )
          }
        >
          {runtime.loading ? <X /> : <RotateCw />}
        </Btn>
        <form
          className="browserUrlForm"
          onSubmit={(e) => {
            e.preventDefault()
            navigate(address)
          }}
        >
          <input
            ref={urlInputRef}
            aria-label="网址或搜索词"
            placeholder="输入网址（如 http://localhost:3000）或搜索词"
            value={address}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                setAddress(browser.url)
                e.currentTarget.blur()
              }
            }}
            onChange={(e) => setAddress(e.target.value)}
          />
        </form>
        {browser.url && (
          <>
            <button
              className="browserActionBtn"
              disabled={saving}
              aria-label="保存到文档库"
              title="将当前网页保存为本地 HTML 文档，加入文档库并支持批注和云端同步"
              onClick={() => void saveSnapshot()}
            >
              <BookmarkPlus size={15} aria-hidden />
              <span>{saving ? '保存中…' : '保存到文档库'}</span>
            </button>
            <button
              className="browserActionBtn"
              aria-label="摘录"
              title="复制网页中选中的文字及来源链接（Markdown 引用格式）"
              onClick={() => void copySelection()}
            >
              <Quote size={15} aria-hidden />
              <span>摘录</span>
            </button>
            <Btn
              label="在系统浏览器打开"
              onClick={() => void host('launch', { path: browser.url }).catch(warn)}
            >
              <ExternalLink />
            </Btn>
          </>
        )}
      </div>

      <div
        className="browserViewport"
        ref={viewportRef}
        data-browser-pane={browser.url ? p.id : undefined}
        onMouseDown={() => {
          if (active() !== p) emit()
        }}
      >
        {!browser.url ? (
          <div className="browserStart">
            <div className="browserStartHead">
              <Globe size={24} aria-hidden />
              <h2>内置浏览器</h2>
            </div>
            <form
              className="browserStartForm"
              onSubmit={(e) => {
                e.preventDefault()
                navigate(address)
              }}
            >
              <input
                aria-label="输入网址"
                placeholder="输入 http(s):// 网址、localhost 端口或搜索关键词…"
                value={address}
                autoFocus
                onChange={(e) => setAddress(e.target.value)}
              />
              <button className="primary" type="submit">
                访问
              </button>
            </form>
            <div className="browserLinks">
              {quickLinks.map((item) => (
                <button key={item.url} className="browserChip" onClick={() => navigate(item.url)}>
                  <b>{item.title}</b>
                  <small>{item.url}</small>
                </button>
              ))}
            </div>
            {history.length > 0 && (
              <div className="browserLinks" aria-label="最近访问">
                {history.slice(0, 6).map((item) => (
                  <button key={item.url} className="browserChip" onClick={() => navigate(item.url)}>
                    <b>{item.title}</b>
                    <small>{item.url}</small>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : runtime.error ? (
          <div className="browserError">
            <strong>无法加载网页</strong>
            <small>{runtime.error}</small>
            <button
              className="primary"
              onClick={() => void host('browserAction', { paneId: p.id, action: 'reload' }).catch(warn)}
            >
              重新加载
            </button>
          </div>
        ) : occluded ? (
          <div className="browserShield">
            <Globe size={20} aria-hidden />
            <span>浏览画面已暂隐，关闭弹窗或完成操作后自动恢复</span>
          </div>
        ) : null}
      </div>
    </div>
  )
}
