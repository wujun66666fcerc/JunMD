import { host } from './bridge'

export type UpdateOffer = {
  version: string
  target: string
  notes?: string
  official?: boolean
  canInstall?: boolean
}

export function createStoreUpdates(deps: {
  isClosing: () => boolean
  isBusyTree: () => boolean
  hasPendingInsertions: () => boolean
  getChanges: () => number
  isWritePending: () => boolean
  autoCheck: () => boolean | undefined
  feed: () => string | undefined
  localUpdates: () => boolean | undefined
  skippedVersion: () => string | undefined
  setSkippedVersion: (v: string) => void
  setRemind: (v: string, at: number) => void
  ui: {
    update: UpdateOffer | null
    updating: string
    updateError: string
    checkStatus: string
    settings: boolean
    recovery: string[]
  }
  emit: () => void
  emitStatus: () => void
  change: () => void
  toast: (msg: string) => void
  prepareInstall: () => Promise<void>
  flushDirty: () => Promise<void>
  persist: () => Promise<void>
}) {
  let checkId = 0
  let lastCheck = 0
  let updateAttempt = 0

  async function checkUpdates(automatic = false) {
    if (deps.isClosing() || deps.ui.updating || (automatic && deps.autoCheck() === false)) return
    lastCheck = Date.now()
    const id = ++checkId
    deps.ui.checkStatus = '正在检查…'
    deps.emitStatus()
    try {
      const result = await host<UpdateOffer>('updates', {
        feed: deps.feed() || '',
        local: !!deps.localUpdates(),
      })
      if (id !== checkId) return
      const skipped = result.target && result.official && deps.skippedVersion() === result.version
      deps.ui.update = result.target && !(automatic && skipped) ? result : null
      deps.ui.checkStatus = skipped
        ? '已跳过 ' + result.version
        : result.target
          ? '发现新版本 ' + result.version
          : result.official
            ? '已是最新版本'
            : '当前来源没有更高版本'
    } catch (e) {
      if (id === checkId) {
        deps.ui.checkStatus = '检查失败 · ' + (e as Error).message
      }
    }
    deps.emitStatus()
  }

  function deferUpdate(skip: boolean) {
    const version = deps.ui.update?.version
    if (!version) return
    if (skip) {
      deps.setSkippedVersion(version)
      deps.ui.update = null
      deps.ui.checkStatus = '已跳过 ' + version
    } else {
      deps.setRemind(version, Date.now() + 3600000)
    }
    deps.change()
  }

  function cancelDownload() {
    updateAttempt++
    deps.ui.updating = ''
    deps.emit()
  }

  async function installUpdate() {
    const offer = deps.ui.update
    if (
      deps.isClosing() ||
      deps.ui.updating ||
      !offer?.official ||
      !offer.canInstall ||
      deps.ui.recovery.length
    )
      return
    if (deps.isBusyTree()) return deps.toast('正在创建或导入文档，请稍后更新')
    const attempt = ++updateAttempt
    checkId++
    const version = offer.version
    deps.ui.settings = false
    deps.ui.updateError = ''
    deps.ui.updating = 'download'
    deps.emit()
    try {
      if (deps.hasPendingInsertions()) throw Error('正在插入内容或保存图片，请稍后再更新')
      await host('prepareUpdate', { version })
      if (attempt !== updateAttempt) return
      deps.ui.updating = 'save'
      deps.emit()
      await deps.prepareInstall()
      await deps.persist()
      await deps.flushDirty()
      const revision = deps.getChanges()
      await deps.persist()
      if (deps.getChanges() !== revision || deps.hasPendingInsertions() || deps.isWritePending())
        throw Error('文档仍在变化，请完成编辑后重试')
      await host('installUpdate', { version })
    } catch (e) {
      if (attempt !== updateAttempt) return
      deps.ui.updating = ''
      deps.ui.updateError = (e as Error).message
      deps.emit()
    }
  }

  return {
    checkUpdates,
    deferUpdate,
    cancelDownload,
    installUpdate,
    getLastCheck: () => lastCheck,
    setLastCheck: (v: number) => {
      lastCheck = v
    },
  }
}
