import { host } from './bridge'
import { limits, recordUsage, type Usage } from './cloudTraffic'
import {
  options,
  setOptions,
  markActiveReading,
  reconcileNotes,
  reconcileReading,
  studyChanged,
} from './cloudSession'
import type { Options, Point } from './cloudReading'
import { base, panes, uid, type Asset, type Meta } from './model'
import {
  advance,
  decide,
  heads,
  joined,
  parseIndex,
  same,
  type Content,
  type Index,
  type Revision,
} from './cloudVersions'
import {
  actions,
  ask,
  change,
  cloudBlocked,
  dirty,
  docs,
  emit,
  enrollRecords,
  meta,
  persist,
  record,
  refreshSynced,
  s,
  save,
  toast,
  ui,
  warn,
} from './store'

type Account = { quota: string; account: string; space: string; writer: string; folder: string }
type Conflict = { id: string; name: string; versions: string }
type Choice = { action: 'merge' | 'trash' | 'restore' | 'recover'; id: string; versions?: string }
const newId = () => uid().replaceAll('-', '')
export const cloud = {
  user: null as Account | null,
  busy: false,
  stopping: false,
  progress: '',
  pending: false,
  error: '',
  last: 0,
  resume: null as Point | null,
  usage: null as Usage | null,
  notice: '',
  conflicts: [] as Conflict[],
  trash: [] as Revision[],
  missing: [] as Revision[],
  open: false,
}
export function traffic() {
  const entries = (s.cloudTraffic ??= {})
  return (entries[cloud.user!.quota] ??= { days: [], recent: [] })
}
const members = () => Object.values(s.records).filter(isSynced)
export function isSynced(m?: Meta) {
  return !!cloud.user && m?.cloud?.space === cloud.user.space
}

let timer = 0,
  lastAttempt = 0,
  lastWrite = 0,
  failures = 0
function autoSync() {
  if (s.cloudPaused || !cloud.user) return
  if (/流量保护|坚果云 (401|403|429|507)/.test(cloud.error) && Date.now() - lastAttempt < idleInterval) return
  if (failures && Date.now() - lastAttempt < Math.min(900000, 30000 * 2 ** failures)) return
  void sync(undefined, { automatic: true })
}
export function toggleCloudPause() {
  s.cloudPaused = !s.cloudPaused
  if (s.cloudPaused) {
    clearTimeout(timer)
    cloud.stopping = cloud.busy
  }
  change()
  if (!s.cloudPaused) void sync()
}
export function cloudChanged(m: Meta) {
  if (!isSynced(m)) return
  if (!cloud.pending) {
    cloud.pending = true
    emit()
  }
  queueChanges()
}
export const idleInterval = 30 * 60 * 1000
function queueChanges() {
  clearTimeout(timer)
  if (!s.cloudPaused) timer = window.setTimeout(autoSync, Math.max(60000, lastWrite + 300000 - Date.now()))
}
export function cloudLabel() {
  if (cloud.stopping) return '正在完成当前文档…'
  if (cloud.busy) return '正在同步' + (cloud.progress ? ' · ' + cloud.progress : '…')
  if (cloud.error) return cloud.error
  if (cloud.conflicts.length) return cloud.conflicts.length + ' 篇文档需要处理冲突'
  if (cloud.missing.length) return cloud.missing.length + ' 篇文档找不到本机原件'
  if (s.cloudPaused) return '已暂停自动同步'
  if (cloud.pending || Object.values(docs).some((d) => isSynced(meta(d.id)) && (dirty(d) || d.busy)))
    return '本机有改动待同步'
  return cloud.last ? '已同步 · ' + new Date(cloud.last).toLocaleString() : '等待同步'
}
export async function quickSync() {
  if (cloud.busy) return
  await sync()
  toast(cloud.error || (cloud.resume ? '发现另一台设备的阅读位置，可在云端同步里继续阅读' : cloudLabel()))
}
export function showCloud() {
  cloud.open = true
  ui.settings = true
  emit()
}
function startupGuard() {
  const controller = new AbortController()
  for (const name of ['pointerdown', 'wheel', 'keydown', 'touchstart', 'drop'])
    window.addEventListener(name, () => controller.abort(), {
      capture: true,
      passive: true,
      signal: controller.signal,
    })
  return { safe: () => !controller.signal.aborted, end: () => controller.abort() }
}
export async function startCloud(allowResume: boolean) {
  const guard = startupGuard()
  try {
    cloud.user = await host('cloudStatus')
    if (cloud.user) emit()
    if (cloud.user && !s.cloudPaused) {
      await sync(undefined, { safe: allowResume ? guard.safe : undefined, automatic: true })
    }
  } catch (e) {
    cloud.error = (e as Error).message
    emit()
  }
  guard.end()
  window.addEventListener('online', () => {
    if (
      (cloud.pending || failures || Date.now() - lastAttempt >= idleInterval) &&
      !/坚果云 (403|429|507)/.test(cloud.error)
    )
      autoSync()
  })
  window.setInterval(() => {
    if (Date.now() - lastAttempt >= (failures ? 0 : idleInterval)) autoSync()
  }, 60000)
}
export async function configure(
  op: 'cloudConnect' | 'cloudDisconnect' | 'cloudTest',
  args: object = {},
  prefs?: Options,
) {
  if (cloud.busy) return
  cloud.busy = true
  cloud.error = cloud.notice = ''
  emit()
  try {
    const user = await host(op, args)
    if (op === 'cloudTest') {
      cloud.notice = '账号验证成功，可连接坚果云'
      return
    }
    clearTimeout(timer)
    if (s.cloudPaused) {
      delete s.cloudPaused
      change()
    }
    Object.assign(cloud, {
      user,
      conflicts: [],
      trash: [],
      missing: [],
      last: 0,
      pending: false,
      resume: null,
      usage: null,
    })
    if (user && prefs) setOptions({ ...options(), ...prefs })
    lastWrite = 0
    failures = 0
  } catch (e) {
    cloud.error = (e as Error).message
  } finally {
    cloud.busy = false
    emit()
  }
  if (cloud.user && !cloud.error) {
    const guard = startupGuard()
    try {
      await sync(undefined, { safe: guard.safe })
    } finally {
      guard.end()
    }
  }
}

export async function addCloud(...ids: string[]) {
  const user = cloud.user
  const selected = ids
    .map(meta)
    .filter((m) => m?.path && !m.cloud)
    .map((m) => ({ m, path: m.path }))
  if (!selected.length || !user) return
  const title =
    selected.length === 1 ? '「' + selected[0].m.name + '」' : '选中的 ' + selected.length + ' 篇文档'
  if (
    !(await ask(
      '加入坚果云同步？',
      '将' +
        title +
        '的正文和 JunMD 随文图片上传到 ' +
        user.account +
        ' / ' +
        user.folder +
        '。其他电脑的修改也会写回本机原件。' +
        (options()?.notes ? '笔记、标记和标签也会上传。' : '笔记和标签仅保存在本机。') +
        (options()?.reading ? '阅读位置会同步。' : '') +
        '外部图片不会上传。',
      undefined,
      ['加入同步', '取消'],
    ))
  )
    return
  for (const { m } of selected) if (dirty(docs[m.id]) && !(await save(m.id, true))) return
  if (
    user !== cloud.user ||
    selected.some(({ m, path }) => meta(m.id) !== m || m.path !== path || m.cloud || cloudBlocked(m))
  )
    return toast('文档正忙或位置已变化，请重新选择')
  for (const { m } of selected) m.cloud = { space: user.space, id: newId() }
  change()
  try {
    await persist()
  } catch (e) {
    for (const { m } of selected) delete m.cloud
    change()
    return warn(e)
  }
  cloudChanged(selected[0].m)
  markActiveReading()
  if (!s.cloudPaused) await sync()
  toast(cloudLabel())
}

export async function trashCloud(id: string) {
  const m = meta(id),
    link = m?.cloud
  if (!link || !isSynced(m) || cloud.busy) return
  if (
    !(await ask(
      '移到云端回收站？',
      '所有设备将停止同步「' + m.name + '」，各自的本机文档都保留。可以在云端同步设置里恢复。',
      undefined,
      ['移到回收站', '取消'],
      true,
    ))
  )
    return
  if (link !== meta(id)?.cloud || !isSynced(m) || cloud.busy) return
  await sync({ action: 'trash', id: link.id })
  toast(cloud.error || (m.cloud ? cloudLabel() : '已移到云端回收站，本机原件已保留'))
}

function bind(m: Meta, space: string, row: Revision) {
  m.cloud = { space, id: row.id, base: row, study: m.cloud?.study }
  change()
}
async function pull(
  space: string,
  row: Revision,
  m?: Meta,
  expected?: string,
  copy = false,
  recover = false,
) {
  const path = m?.path || ''
  const dot = row.name.lastIndexOf('.')
  const name = copy ? row.name.slice(0, Math.min(138, dot)) + '（冲突副本）' + row.name.slice(dot) : row.name
  const binding = m?.cloud
  const result = await host<{ path: string; assets: Asset[]; ticket?: string }>('cloudPull', {
    space,
    name,
    hash: row.hash,
    images: row.images,
    path: recover ? '' : path,
    expected,
    reserved: m && !recover ? [] : Object.values(s.records).map((r) => r.path),
  })
  if (result.ticket) {
    const commit = !!m && m.path === path && m.cloud === binding && !cloudBlocked(m)
    await host('cloudApply', { space, ticket: result.ticket, commit })
    if (!commit) {
      cloud.pending = true
      return
    }
  }
  if (m && (m.path !== path || m.cloud !== binding || meta(m.id) !== m))
    throw Error('本机位置已变化，请重新同步')
  if (recover && m) {
    if (cloudBlocked(m) || (await host('exists', { path })) || cloudBlocked(m) || m.path !== path)
      throw Error('本机原件已变化，已保留下载的副本，请核对后重试')
    m.path = result.path
    m.name = base(result.path)
    m.assets = []
    delete m.userFile
  }
  if (m) await refreshSynced(m, row.hash)
  const target = m || record(result.path)
  const added = result.assets.filter((a) => !target.assets.some((p) => p.path === a.path))
  target.assets.push(...added)
  if (!copy) bind(target, space, row)
  if (!m) {
    s.started = true
    enrollRecords([target])
  }
  await persist()
}

type Run = { safe?: () => boolean; automatic?: boolean; exiting?: boolean }
async function reconcile(
  { space, writer }: Account,
  choice: Choice | undefined,
  { safe, automatic = false, exiting }: Run,
) {
  const pages: Record<string, Index> = {}
  const prefs = options()
  const raw = await host<Record<string, string>>('cloudScan', {
    space,
    notes: !!prefs?.notes,
    reading: !!prefs?.reading,
    ...limits(traffic(), automatic),
  })
  const uploaded = new Set<string>()
  for (const [k, json] of Object.entries(raw)) {
    if (k.startsWith('notes-') || k.startsWith('read-')) continue
    pages[k] = parseIndex(k, json)
    for (const r of Object.values(pages[k])) {
      uploaded.add(r.hash + '.md')
      for (const p of r.images) uploaded.add(p.hash + p.name.slice(p.name.lastIndexOf('.')))
    }
  }
  const own = (pages[writer] ??= {})
  const latest = heads(pages)
  const local = new Map(members().map((m) => [m.cloud!.id, m]))
  // Never rebuild an incomplete writer page from the remaining local subset.
  for (const [id, m] of local) {
    const previous = m.cloud!.base?.clock[writer]
    if (previous && (own[id]?.clock[writer] ?? 0) < previous)
      throw Error('云端缺少已同步的版本，已暂停写入，请检查同步目录')
  }
  const todo = new Set([...local.keys(), ...latest.keys()])
  const staged = new Map<string, Revision>()
  const conflicts: Conflict[] = [],
    missing: Revision[] = []
  let deferred = false,
    checkpoint = false
  const errors: string[] = []
  let number = 0,
    progressAt = 0
  // Keep a long import resumable when the server throttles later PUTs.
  // Publish only revisions whose body and images have finished uploading.
  async function publishBatch() {
    for (const [id, row] of staged) own[id] = row
    const json = JSON.stringify({ version: 1, writer, docs: Object.values(own) })
    await host('cloudPublish', { space, json })
    for (const [id, row] of staged) {
      const prior = local.get(id)
      const m = prior?.cloud?.id === id ? prior : members().find((file) => file.cloud?.id === id)
      if (m) {
        if (row.deleted) {
          delete m.cloud
          change()
        } else bind(m, space, row)
      } else if (!row.deleted && !prior) await pull(space, row)
    }
    await persist()
    staged.clear()
    checkpoint = false
  }
  for (const id of todo) {
    if (staged.size >= 24) await publishBatch()
    if (cloud.stopping) {
      deferred = true
      break
    }
    number++
    if (todo.size > 1 && Date.now() - progressAt > 120) {
      cloud.progress = number + ' / ' + todo.size
      progressAt = Date.now()
      if (ui.settings) emit()
    }
    const m = local.get(id),
      rows = latest.get(id) || [],
      prior = m?.cloud?.base
    const intent = choice?.id === id ? choice : undefined
    const remote = rows.length ? { ...rows[0], clock: joined(rows) } : undefined
    try {
      if (m && (cloudBlocked(m) || !isSynced(m))) {
        deferred = true
        continue
      }
      const path = m?.path
      const data = m
        ? await host<Content | null>('cloudInspect', { space, path, assets: m.assets.map((a) => a.path) })
        : undefined
      if (m && data && path === m.path) await refreshSynced(m, data.hash)
      if (m && (cloudBlocked(m) || path !== m.path || !isSynced(m))) {
        deferred = true
        continue
      }
      const action = decide(rows, prior, data ?? undefined)
      if (m && data === null && action !== 'trash') {
        if (action !== 'pull' || !remote) throw Error('本机原件缺失，请先核对版本或恢复文件')
        if (intent?.action === 'recover') await pull(space, remote, m, undefined, false, true)
        else missing.push(remote)
        continue
      }
      if (action === 'incomplete') throw Error('云端缺少已同步的版本，请检查目录，未覆盖本机内容')
      if (action === 'conflict') {
        const versions = JSON.stringify({ data, rows })
        if (intent?.action !== 'merge' || intent.versions !== versions) {
          conflicts.push({ id, name: m?.name || remote!.name, versions })
          continue
        }
        // Keep each distinct competing revision as an ordinary local file
        // before publishing a successor. Never overwrite the local draft.
        const keep = data || rows.find((r) => !r.deleted) || remote!
        const copies: Content[] = [keep]
        for (const r of rows)
          if (!copies.some((x) => same(r, x))) {
            await pull(space, r, undefined, undefined, true)
            copies.push(r)
          }
        if (!m) {
          const next = { ...keep, id, name: remote!.name, clock: advance(writer, rows) }
          delete (next as Revision).deleted
          staged.set(id, next)
          continue
        }
      } else if (action === 'trash') {
        if (m) {
          delete m.cloud
          change()
          checkpoint = true
        }
        if (intent?.action === 'restore') {
          const next = { ...remote!, clock: advance(writer, rows) }
          delete next.deleted
          staged.set(id, next)
        }
        continue
      } else if (intent?.action === 'trash') {
        if (action !== 'same') throw Error('请先同步最新改动，再移到云端回收站')
        staged.set(id, { ...remote!, deleted: true, clock: advance(writer, rows) })
        continue
      } else if (action === 'pull') {
        if (exiting) continue
        await pull(space, remote!, m, data?.hash)
        continue
      } else if (action === 'same') {
        if (JSON.stringify(prior) !== JSON.stringify(remote)) {
          bind(m!, space, remote!)
          checkpoint = true
        }
        continue
      }
      const next: Revision = { ...data!, id, name: base(path!), clock: advance(writer, rows, prior) }
      for (const item of [...next.images, { name: '', hash: next.hash }]) {
        const key = item.hash + (item.name ? item.name.slice(item.name.lastIndexOf('.')) : '.md')
        if (uploaded.has(key)) continue
        await host('cloudUpload', { space, path, hash: item.hash, image: item.name })
        uploaded.add(key)
      }
      staged.set(id, next)
    } catch (e) {
      const message = (e as Error).message
      if (/流量保护|坚果云 (401|403|429|507)|无法连接坚果云|请求超时/.test(message)) throw e
      errors.push((m?.name || remote?.name || '文档') + ' · ' + message)
    }
  }
  if (staged.size) await publishBatch()
  if (checkpoint) await persist()
  cloud.missing = missing
  cloud.conflicts = conflicts
  cloud.trash = [...heads(pages).values()].flatMap((rows) =>
    rows.every((r) => r.deleted && same(r, rows[0])) ? [rows[0]] : [],
  )
  if (!cloud.stopping && prefs?.notes) await reconcileNotes(raw, members(), exiting)
  if (!cloud.stopping && prefs?.reading) await reconcileReading(raw, safe)
  if (deferred) cloud.pending = true
  if (errors.length) throw Error(errors[0] + (errors.length > 1 ? ' 等 ' + errors.length + ' 项' : ''))
}

export async function sync(choice?: Choice, run: Run = {}) {
  if (!cloud.user || cloud.busy || ui.updating || ui.recovery.length) return
  clearTimeout(timer)
  lastAttempt = Date.now()
  const previousConflict = cloud.conflicts.length
  cloud.busy = true
  cloud.pending = false
  cloud.error = cloud.notice = ''
  emit()
  try {
    if (!run.automatic && !choice && !run.safe) {
      for (const m of members()) {
        if (!dirty(docs[m.id]) || panes(s.layout).some((p) => p.doc === m.id && actions[p.id]?.composing()))
          continue
        await save(m.id)
      }
      clearTimeout(timer)
      cloud.pending = false
    }
    await reconcile(cloud.user, choice, run)
    if (!cloud.stopping) cloud.last = Date.now()
    if (cloud.conflicts.length > previousConflict && !ui.settings)
      toast('坚果云有改稿冲突，请在云端同步中核对')
    failures = 0
  } catch (e) {
    cloud.error = (e as Error).message
    failures++
  } finally {
    cloud.usage = await host<typeof cloud.usage>('cloudUsage', { space: cloud.user.space }).catch(() => null)
    if (cloud.usage) {
      recordUsage(traffic(), cloud.usage)
      await persist().catch((e) => {
        cloud.error = (e as Error).message
      })
    }
    if (cloud.usage?.up && run.automatic) lastWrite = Date.now()
    cloud.busy = cloud.stopping = false
    cloud.progress = ''
    try {
      studyChanged()
    } catch (e) {
      cloud.error = (e as Error).message
    }
    emit()
    if (cloud.pending && !cloud.error && !s.cloudPaused) {
      queueChanges()
    }
  }
}
