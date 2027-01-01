import { host } from './bridge'
import { Modal } from './common'
import { cancelDownload, deferUpdate, emit, installUpdate, s, ui, warn } from './store'

export function UpdateActions({ notice = false }: { notice?: boolean }) {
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
