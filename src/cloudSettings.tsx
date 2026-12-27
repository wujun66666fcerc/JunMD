import { useState } from 'react'
import { Cloud, ExternalLink, RefreshCw } from 'lucide-react'
import { options as cloudOptions, toggleOption, resumeNow } from './cloudSession'
import { totals } from './cloudTraffic'
import { host } from './bridge'
import {
  cloud,
  cloudLabel,
  configure,
  isSynced,
  sync,
  selectDocuments,
  eraseCloud,
  toggleCloudPause,
  traffic,
} from './cloud'
import { ask, s, warn, emit, change, confirmLocalDelete } from './store'
import './cloud.css'

function bytes(n: number) {
  if (n < 1000) return n + ' B'
  return n < 1000000 ? (n / 1000).toFixed(1) + ' KB' : (n / 1000000).toFixed(2) + ' MB'
}
const stamp = (value?: number) =>
  value === undefined
    ? '旧版未记录'
    : new Date(value).toLocaleString('zh-CN', { hour12: false }) + '.' + String(value % 1000).padStart(3, '0')
export function CloudSettings() {
  const [account, setAccount] = useState('')
  const [password, setPassword] = useState('')
  const focus = cloud.library.find((f) => f.id === cloud.focusId)
  const [expanded, setExpanded] = useState(!!focus || !!cloud.missing.length)
  const [query, setQuery] = useState(focus?.name || '')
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
    </div>
  )
  const usage = user ? totals(traffic()) : null

  const locals = new Map(
    Object.values(s.records)
      .filter(isSynced)
      .map((m) => [m.cloud!.id, m]),
  )
  const count = locals.size
  const missing = new Set(cloud.missing.map((m) => m.id))
  const waiting = new Set(cloud.approvals.map((a) => a.id))
  const remote = cloud.library.filter((f) => (!f.local || missing.has(f.id)) && !waiting.has(f.id))
  const visible = [...remote, ...cloud.library.filter((f) => f.local && !missing.has(f.id))].filter((f) =>
    (f.folder + '/' + f.name).toLowerCase().includes(query.trim().toLowerCase()),
  )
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
              <strong>{count ? '本机同步 ' + count + ' 篇' : '未添加文档'}</strong>
              <small role="status" className={error || notice ? 'error' : ''}>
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
          {cloud.approvals.map((a) => (
            <div className="cloudRow" key={a.id}>
              <div>
                <strong>
                  {a.label} · {a.match ? '同名文档' : '云端较新'}
                </strong>
                <small>
                  本机 {stamp(a.local)}　云端 {stamp(a.remote)}
                </small>
                <small>
                  {a.match
                    ? '关联后按修改时间同步，较新的一方覆盖较旧的一方。'
                    : '允许较新的云端版本更新本机原件。'}
                  可在云端文档中关闭自动写回。
                </small>
              </div>
              <button disabled={busy} onClick={() => sync({ action: 'allow', id: a.id, doc: a.doc })}>
                {a.match ? '按时间同步' : '允许自动写回'}
              </button>
            </div>
          ))}
          {resume && (
            <div className="cloudRow">
              <strong>{resume.name}</strong>
              <button disabled={busy} onClick={() => void resumeNow().catch(warn)}>
                继续阅读
              </button>
            </div>
          )}
          <div className="cloudManage">
            <button className="cloudPick" disabled={busy} onClick={selectDocuments}>
              选择文档
            </button>
            {!!cloud.library.length && (
              <button
                className="cloudListToggle"
                aria-expanded={expanded}
                onClick={() => {
                  setExpanded(!expanded)
                  setQuery('')
                }}
              >
                {expanded ? '收起列表' : '云端文档（' + cloud.library.length + '）'}
                {!expanded && !!remote.length && <span>{remote.length} 篇可恢复</span>}
              </button>
            )}
          </div>
          {expanded && !!cloud.library.length && (
            <div className="cloudFiles">
              {(cloud.library.length > 6 || query) && (
                <input
                  aria-label="搜索云端文档"
                  placeholder="搜索云端文档"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                />
              )}
              <div className="scroller">
                {visible.map((f) => (
                  <div className="cloudFile" key={f.id}>
                    <div>
                      <strong title={f.folder + ' / ' + f.name}>{f.name}</strong>
                      <small>
                        {f.folder && f.folder + ' · '}
                        {f.expires
                          ? '保留至 ' + new Date(f.expires).toLocaleString()
                          : missing.has(f.id)
                            ? '找不到本机文件'
                            : (f.local ? '本机已同步' : '本机未保留') + ' · ' + f.count + ' 台设备'}
                      </small>
                    </div>
                    {f.local && !missing.has(f.id) && locals.has(f.id) && (
                      <label className="cloudWrite">
                        <input
                          type="checkbox"
                          disabled={busy}
                          checked={locals.get(f.id)!.cloud!.writeBack === true}
                          onChange={(e) => {
                            const m = locals.get(f.id)!
                            if (!isSynced(m) || m.cloud!.id !== f.id) return
                            m.cloud!.writeBack = e.target.checked
                            change()
                            if (e.target.checked && !s.cloudPaused) void sync()
                          }}
                        />
                        自动写回
                      </label>
                    )}
                    {waiting.has(f.id) && !f.local ? (
                      <small>等待授权</small>
                    ) : f.local && !missing.has(f.id) ? (
                      <button
                        className="cloudLocal"
                        disabled={busy || !locals.has(f.id)}
                        onClick={() => confirmLocalDelete([locals.get(f.id)!.id])}
                      >
                        删除本机文件
                      </button>
                    ) : (
                      <button
                        disabled={busy}
                        onClick={() => sync({ action: missing.has(f.id) ? 'recover' : 'download', id: f.id })}
                      >
                        恢复到本机
                      </button>
                    )}
                    <button className="cloudErase" disabled={busy} onClick={() => void eraseCloud(f)}>
                      删除云端副本
                    </button>
                  </div>
                ))}
                {!visible.length && <small>未找到文档</small>}
              </div>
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
          </div>
          {conflicts.map((c) => (
            <div className="cloudRow" key={c.id}>
              <div>
                <strong>{c.name} · 改稿冲突</strong>
                <small>修改时间相同、缺失或删除与编辑并发。保留本机原件，其他改稿另存为副本。</small>
              </div>
              <button
                disabled={busy}
                onClick={() => sync({ action: 'merge', id: c.id, versions: c.versions })}
              >
                保留两份
              </button>
            </div>
          ))}
          {!!trash.length && (
            <details>
              <summary>云端回收站（{trash.length}）</summary>
              {trash.map((r) => (
                <div className="cloudRow" key={r.id}>
                  <span>{r.name}</span>
                  <button disabled={busy} onClick={() => sync({ action: 'restore', id: r.id })}>
                    恢复到本机
                  </button>
                  <button disabled={busy} className="cloudErase" onClick={() => void eraseCloud(r)}>
                    删除云端副本
                  </button>
                </div>
              ))}
            </details>
          )}
        </>
      ) : (
        <>
          <p>在其他电脑上使用相同账号和目录即可同步。</p>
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
          <small>请使用独立目录，首次连接时自动创建。</small>
          <div role="status" className={error ? 'error' : ''}>
            {busy ? '正在连接坚果云…' : error || notice}
          </div>
        </>
      )}
      {!user && <small className="cloudHint">云端内容未做端到端加密，请使用个人账号。</small>}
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
