import { useState } from 'react'
import { Cloud, ExternalLink, RefreshCw } from 'lucide-react'
import { options as cloudOptions, toggleOption, resumeNow } from './cloudSession'
import { totals } from './cloudTraffic'
import { host } from './bridge'
import { cloud, cloudLabel, configure, isSynced, sync, addCloud, toggleCloudPause, traffic } from './cloud'
import { active, ask, meta, s, warn, emit, change } from './store'
import './cloud.css'

function bytes(n: number) {
  if (n < 1000) return n + ' B'
  return n < 1000000 ? (n / 1000).toFixed(1) + ' KB' : (n / 1000000).toFixed(2) + ' MB'
}
export function CloudSettings() {
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const [folder, setFolder] = useState('JunMD')
  const { user, busy, error, notice, conflicts, trash } = cloud
  const [prefs, setPrefs] = useState({ notes: true, reading: true, style: false })
  const selected = user ? cloudOptions() : prefs
  const resume =
    cloud.resume && Object.values(s.records).find((m) => isSynced(m) && m.cloud!.id === cloud.resume!.id)
  const choices = (
    <div className="cloudChoices">
      {(
        [
          ['notes', '同步笔记和标签'],
          ['reading', '跨设备续读'],
          ['style', '同步阅读偏好'],
        ] as const
      ).map(([key, name]) => (
        <label key={key}>
          <input
            type="checkbox"
            checked={!!selected?.[key]}
            disabled={busy || (key === 'style' && !selected?.reading)}
            onChange={() =>
              user
                ? toggleOption(key)
                : setPrefs({
                    ...prefs,
                    [key]: !prefs[key],
                    ...(key === 'reading' && prefs.reading ? { style: false } : {}),
                  })
            }
          />
          {name}
        </label>
      ))}
      <small>
        仅限已加入的文档。笔记含心得、标记和摘录。续读会记录上次阅读位置，可一并带入主题、字号、行距和正文宽度。
      </small>
    </div>
  )
  const usage = user ? totals(traffic()) : null
  const current = meta(active().doc)
  const count = Object.values(s.records).filter(isSynced).length
  const invalid = busy || !account.trim() || !password.trim() || !folder.trim()
  const options = { account, password, folder }
  async function disconnect() {
    if (
      await ask(
        '断开坚果云？',
        '将移除这台电脑的登录凭据并停止同步。本机文档和云端版本都会保留。',
        undefined,
        ['断开连接', '取消'],
      )
    ) {
      setPassword('')
      await configure('cloudDisconnect')
    }
  }
  return (
    <section className="cloudPanel">
      <div className="cloudHead">
        <Cloud aria-hidden="true" />
        <div>
          <strong>坚果云</strong>
          <small>{user ? user.account + ' / ' + user.folder : 'WebDAV · dav.jianguoyun.com'}</small>
        </div>
        {user ? (
          <button disabled={busy} onClick={disconnect}>
            断开连接
          </button>
        ) : (
          <button onClick={() => host('launch', { path: 'https://help.jianguoyun.com/?p=2064' }).catch(warn)}>
            获取应用密码
            <ExternalLink />
          </button>
        )}
      </div>
      {user ? (
        <>
          <div className="cloudState">
            <div>
              <strong>已加入 {count} 篇文档</strong>
              <small role="status" className={error ? 'error' : ''}>
                {cloudLabel()}
              </small>
            </div>
            <button
              className="cloudPause"
              disabled={cloud.stopping || (busy && !!s.cloudPaused)}
              onClick={toggleCloudPause}
            >
              {s.cloudPaused ? '恢复自动同步' : '暂停自动同步'}
            </button>
            <button className="primary" disabled={busy} onClick={() => sync()}>
              <RefreshCw />
              立即同步
            </button>
          </div>
          {resume && (
            <div className="cloudRow">
              <strong>{resume.name}</strong>
              <button disabled={busy} onClick={() => void resumeNow().catch(warn)}>
                继续阅读
              </button>
            </div>
          )}
          {choices}
          <div className="cloudSaving">
            <label>
              <input
                type="checkbox"
                checked={!traffic().unlimited}
                disabled={busy}
                onChange={() => {
                  traffic().unlimited = !traffic().unlimited
                  change()
                }}
              />
              免费版流量保护
            </label>
            {usage && (
              <small>
                近 31 天本机估算 · 上传 {bytes(usage.up)} / 400 MB · 下载 {bytes(usage.down)} / 1,200 MB
              </small>
            )}
            <small>达到保护线后仅手动同步。用量不含其他设备或应用，以坚果云为准。</small>
            <small>
              启动时同步一次，连续修改合并上传，空闲时每 30 分钟检查一次。换电脑前可点工具栏的刷新按钮。
            </small>
            {cloud.usage && (
              <small>
                本次上传 {bytes(cloud.usage.up)} · 下载 {bytes(cloud.usage.down)} · {cloud.usage.requests}{' '}
                次请求（估算）
              </small>
            )}
          </div>
          {cloud.missing.map((m) => (
            <div className="cloudRow" key={m.id}>
              <div>
                <strong>{m.name}</strong>
                <small>找不到本机原件。下载后将改为同步 UserData 下的新副本，原路径不写入。</small>
              </div>
              <button disabled={busy} onClick={() => sync({ action: 'recover', id: m.id })}>
                下载副本
              </button>
            </div>
          ))}
          {conflicts.map((c) => (
            <div className="cloudRow" key={c.id}>
              <div>
                <strong>{c.name} · 改稿冲突</strong>
                <small>同步本机版本，其他改稿另存到本机 Home。尚未下载时保留首个有效版本。</small>
              </div>
              <button
                disabled={busy}
                onClick={() => sync({ action: 'merge', id: c.id, versions: c.versions })}
              >
                保留两份
              </button>
            </div>
          ))}
          {current?.path && (
            <div className="cloudRow">
              <div>
                <strong>{current.name}</strong>
                <small>
                  {isSynced(current)
                    ? '当前文档已加入同步'
                    : current.cloud
                      ? '已关联其他同步目录'
                      : '当前文档仅保存在本机'}
                </small>
              </div>
              {!current.cloud && (
                <button disabled={busy} onClick={() => addCloud(current.id)}>
                  加入同步
                </button>
              )}
            </div>
          )}
          <p>在文档库选中一篇或多篇文档，右键选择「加入坚果云同步」。新下载的文档放在 Home。</p>
          {!!trash.length && (
            <details>
              <summary>云端回收站（{trash.length}）</summary>
              {trash.map((r) => (
                <div className="cloudRow" key={r.id}>
                  <span>{r.name}</span>
                  <button disabled={busy} onClick={() => sync({ action: 'restore', id: r.id })}>
                    恢复为新副本
                  </button>
                </div>
              ))}
            </details>
          )}
        </>
      ) : (
        <>
          <p>在每台电脑上填写同一账号和目录。连接后会下载已有的 JunMD 云端文档，本机文档由你逐篇加入。</p>
          <fieldset
            disabled={busy}
            onChange={() => {
              cloud.notice = cloud.error = ''
              emit()
            }}
          >
            <label>
              坚果云账号
              <input
                value={account}
                autoComplete="off"
                placeholder="注册邮箱"
                onChange={(e) => setAccount(e.target.value)}
              />
            </label>
            <label>
              应用密码
              <input
                value={password}
                autoComplete="off"
                type="password"
                placeholder="请使用第三方应用密码"
                onChange={(e) => setPassword(e.target.value)}
              />
            </label>
            <label>
              云端目录
              <input
                value={folder}
                maxLength={80}
                placeholder="JunMD"
                onChange={(e) => setFolder(e.target.value)}
              />
            </label>
          </fieldset>
          {choices}
          <small>
            在坚果云「账户信息 → 安全选项」中为 JunMD 生成应用密码。请使用专用的一级目录，首次连接时自动创建。
          </small>
          <div role="status" className={error ? 'error' : ''}>
            {busy ? '正在连接坚果云…' : error || notice}
          </div>
        </>
      )}
      <small className="cloudHint">
        同步 Markdown 和 JunMD 随文图片。外部图片和分类留在本机。云端未做端到端加密。
      </small>
      {!user && (
        <footer>
          {error.includes('本机授权') && <button onClick={disconnect}>清除授权</button>}
          <button disabled={invalid} onClick={() => configure('cloudTest', options)}>
            测试连接
          </button>
          <button
            className="primary"
            disabled={invalid}
            onClick={() => {
              void configure('cloudConnect', options, prefs)
              setPassword('')
            }}
          >
            连接并同步
          </button>
        </footer>
      )}
    </section>
  )
}
