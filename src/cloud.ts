import { locations, paths, validPath, destination, equalPath, relocate } from './cloudFolders'
import { host } from './bridge'
import {
  candidates,
  cleanupPlan,
  emptyLinks,
  nameConflicts,
  nameKey,
  objects,
  readLibrary,
  status,
  week,
  type Listing,
} from './cloudLinks'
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
  contentKey,
  decide,
  heads,
  joined,
  same,
  type Content,
  type Revision,
} from './cloudVersions'
import {
  actions,
  applyTree,
  ask,
  change,
  cloudBlocked,
  dirty,
  docs,
  emit,
  emitStatus,
  enrollRecords,
  meta,
  persist,
  record,
  refreshSynced,
  s,
  save,
  toast,
  treeBusy,
  ui,
  warn,
} from './store'

type Account = { quota: string; account: string; space: string; writer: string; folder: string }
type Conflict = { id: string; name: string; versions: string }
type Choice = {
  action: 'merge' | 'trash' | 'restore' | 'recover' | 'download' | 'erase'
  id: string
  versions?: string
  files?: EraseFile[]
}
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
  library: [] as Listing[],
  erased: new Set<string>(),
  trash: [] as (Revision & { version: string })[],
  missing: [] as Revision[],
  focusId: '',
  nameIssue: '',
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
    emitStatus()
  }
  queueChanges()
}
export const idleInterval = 30 * 60 * 1000
function queueChanges() {
  clearTimeout(timer)
  if (!s.cloudPaused) timer = window.setTimeout(autoSync, Math.max(60000, lastWrite + 300000 - Date.now()))
}
export function cloudIssue() {
  return !!(cloud.user && (cloud.error || cloud.nameIssue || cloud.conflicts.length || cloud.missing.length))
}
function showNameIssue(label: string) {
  return ask(
    '同名文档无法同步',
    '「' + label + '」已有另一篇同名文档。请改名或移到其他文件夹后再同步。',
    undefined,
    ['知道了'],
  )
}
export function cloudLabel() {
  if (cloud.stopping) return '正在完成当前文档…'
  if (cloud.busy) return '正在同步' + (cloud.progress ? ' · ' + cloud.progress : '…')
  if (cloud.error) return cloud.error
  if (cloud.nameIssue) return '同名文档无法同步 · ' + cloud.nameIssue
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
export function showCloud(id = '') {
  cloud.focusId = id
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
    if (cloud.user) emitStatus()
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
      library: [],
      nameIssue: '',
      focusId: '',
      erased: new Set<string>(),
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

export function selectDocuments() {
  ui.settings = false
  cloud.open = false
  ui.focus = false
  s.library = true
  ui.selecting = true
  ui.selected = []
  change()
}

export function removedLocally(m: Meta) {
  const link = m.cloud
  if (!link) return
  const all = (s.cloudRemoved ??= {})
  const released = (all[link.space] ??= {})
  released[link.id] = Date.now()
  if (isSynced(m)) cloudChanged(m)
}

function inspect(m: Meta, space: string) {
  return host<Content | null>('cloudInspect', { space, path: m.path, assets: m.assets.map((a) => a.path) })
}
export async function addCloud(...ids: string[]) {
  const user = cloud.user
  const selected = [...new Set(ids)]
    .map(meta)
    .filter((m) => m?.path && !m.cloud)
    .map((m) => ({ m, path: m.path }))
  if (!selected.length || !user || cloud.busy) return
  const title =
    selected.length === 1 ? '「' + selected[0].m.name + '」' : '选中的 ' + selected.length + ' 篇文档'
  if (
    !(await ask(
      '加入坚果云同步？',
      title +
        '及所在分类将同步到「' +
        user.folder +
        '」。其他设备的修改会写回本机。' +
        (options()?.notes ? '包含笔记和标签。' : ''),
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
  const added: Meta[] = []
  const current = paths(s.tree)
  const existing = new Map<string, Meta>()
  for (const m of members())
    existing.set(nameKey(current.get(m.id) || m.cloud?.folders || ['Home'], m.name), m)
  const batch = new Map<string, Content>()
  const planned = []
  for (const { m, path } of selected) {
    try {
      const data = await inspect(m, user.space)
      if (!data) continue
      const folder = current.get(m.id) || ['Home']
      const key = nameKey(folder, m.name)
      const previous = existing.get(key)
      if (previous || batch.has(key)) {
        const other = previous ? await inspect(previous, user.space) : batch.get(key)
        if (other && same(data, other)) continue
        await showNameIssue([...folder, m.name].join(' / '))
        return
      }
      batch.set(key, data)
      let id = await host<string>('cloudIdentity', { space: user.space, value: key + contentKey(data) })
      if (
        cloud.erased.has(id) ||
        cloud.trash.some((f) => f.id === id) ||
        members().some((f) => f.cloud!.id === id)
      )
        id = newId()
      planned.push({ m, path, id })
    } catch (e) {
      return warn(e)
    }
  }
  if (!planned.length) return toast('没有可新增的文档，已跳过重复或缺失的文件')
  if (user !== cloud.user || planned.some(({ m, path }) => m.path !== path || m.cloud || cloudBlocked(m)))
    return toast('本机文档已变化，请重新选择')
  for (const { m, id } of planned) {
    m.cloud = { space: user.space, id }
    added.push(m)
  }
  change()
  try {
    await persist()
  } catch (e) {
    for (const m of added) delete m.cloud
    change()
    return warn(e)
  }
  if (ui.selecting) {
    ui.selecting = false
    ui.selected = []
  }
  cloudChanged(added[0])
  markActiveReading()
  if (!s.cloudPaused) await sync()
  toast(
    added.length === selected.length || cloud.error
      ? cloudLabel()
      : '已加入 ' + added.length + ' 篇，跳过重复或缺失的文件',
  )
}

type EraseFile = Pick<Listing, 'id' | 'name' | 'version'>
export async function eraseCloud(file: EraseFile, ...others: EraseFile[]) {
  const user = cloud.user
  if (!user || cloud.busy) return
  const files = [file, ...others]
  const names = files.map((f) => {
    const dir = cloud.library.find((m) => m.id === f.id)?.folder
    return (dir ? dir + ' / ' : '') + f.name
  })
  const title = others.length ? '删除 ' + files.length + ' 篇云端副本？' : '删除云端副本？'
  if (
    !(await ask(
      title,
      '云端副本将永久删除，所有设备都会停止同步。各设备上的本机文件都会保留。\n' + names.join('\n'),
      undefined,
      ['删除云端副本', '取消'],
      true,
    ))
  )
    return
  if (user !== cloud.user || cloud.busy) return
  await sync({ action: 'erase', id: file.id, files })
  toast(
    cloud.error ||
      ([...cloud.library, ...cloud.trash].some((m) => files.some((f) => f.id === m.id))
        ? '请稍后重试'
        : '云端副本已删除'),
  )
}
export async function trashCloud(id: string) {
  const m = meta(id),
    link = m?.cloud
  if (!link || !isSynced(m) || cloud.busy) return
  if (
    !(await ask(
      '移到云端回收站？',
      '所有设备将停止同步「' + m.name + '」，各自的本机文档都保留。7 天内可恢复。',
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
  m.cloud = { space, id: row.id, base: row, folders: m.cloud?.folders, study: m.cloud?.study }
  change()
}
async function pull(
  space: string,
  row: Revision,
  m?: Meta,
  expected?: string,
  copy = false,
  recover = false,
  folders?: string[],
) {
  const path = m?.path || ''
  const dot = row.name.lastIndexOf('.')
  const name = copy ? row.name.slice(0, Math.min(138, dot)) + '（冲突副本）' + row.name.slice(dot) : row.name
  const binding = m?.cloud
  const result = await host<{ path: string; assets: Asset[]; ticket?: string }>('cloudPull', {
    space,
    name,
    slot: copy ? '' : row.id,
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
    enrollRecords([target], folders ? destination(s.tree, folders) : s.tree[0])
  }
  await persist()
}

type Run = { safe?: () => boolean; automatic?: boolean; exiting?: boolean }
async function reconcile(
  { space, writer }: Account,
  choice: Choice | undefined,
  { safe, automatic = false, exiting }: Run,
) {
  const prefs = options()
  const raw = await host<Record<string, string>>('cloudScan', {
    space,
    notes: !!prefs?.notes,
    reading: !!prefs?.reading,
    ...limits(traffic(), automatic),
  })
  const { pages, library } = readLibrary(raw)
  const serverTime = await host<number>('cloudTime', { space })
  function releaseTime() {
    if (!Number.isSafeInteger(serverTime) || serverTime < 1e12) throw Error('无法确认云端时间，请稍后重试')
    return serverTime
  }
  const seen = (s.cloudWriters ??= {})
  if (seen[space]?.some((k) => !pages[k])) throw Error('云端清单缺失，请检查同步目录')
  seen[space] = Object.keys(pages)
  const own = (pages[writer] ??= {})
  const device = (library[writer] ??= emptyLinks())
  const previousLinks = JSON.stringify(device)
  const latest = heads(pages)
  const uploaded = new Set<string>()
  const erased = new Set(Object.values(library).flatMap((info) => Object.keys(info.erased)))
  const detached = ((s.cloudRemoved ??= {})[space] ??= {})
  const remoteFolders = locations(library)
  const folderWrites = new Map<string, string[]>()
  function sendFolder(id: string, path: string[]) {
    if (!validPath(path)) throw Error('请检查文档库的分类名称')
    const tick = (remoteFolders[id]?.tick || 0) + 1
    device.folders[id] = remoteFolders[id] = { tick, path }
    folderWrites.set(id, path)
  }
  for (const [id, rows] of latest) {
    if (!erased.has(id)) for (const row of rows) for (const key of objects(row)) uploaded.add(key)
  }
  const local = new Map<string, Meta>()
  for (const m of members().sort((a, b) => Number(!!b.cloud!.base) - Number(!!a.cloud!.base))) {
    const link = m.cloud!
    if (erased.has(link.id) || local.has(link.id)) {
      delete m.cloud
      change()
      continue
    }
    local.set(link.id, m)
  }
  for (const [id] of Object.entries(detached)) {
    if (!local.has(id) && !erased.has(id) && latest.has(id) && !device.links[id])
      device.links[id] = releaseTime()
  }
  cloud.erased = erased
  // Never rebuild an incomplete writer page from the remaining local subset.
  for (const [id, m] of local) {
    const previous = m.cloud!.base?.clock[writer]
    if (previous && (own[id]?.clock[writer] ?? 0) < previous)
      throw Error('云端缺少已同步的版本，已暂停写入，请检查同步目录')
  }
  const todo = new Set([...local.keys(), ...latest.keys()])
  const restored = new Map<string, Meta>()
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
  let published = previousLinks
  async function publish() {
    const json = JSON.stringify({ version: 1, writer, docs: Object.values(own), ...device })
    await host('cloudPublish', { space, json })
    if (!seen[space].includes(writer)) seen[space].push(writer)
    published = JSON.stringify(device)
    for (const [id, path] of folderWrites) {
      const link = local.get(id)?.cloud
      if (link?.id === id) link.folders = path
    }
    folderWrites.clear()
  }
  async function publishBatch() {
    const current = paths(s.tree)
    for (const [id, row] of staged) {
      if (own[id] && !erased.has(id))
        device.history[id] = [...new Set([...(device.history[id] || []), ...objects(own[id])])]
      own[id] = row
      const m = local.get(id)
      const path = m && current.get(m.id)
      if (!row.deleted && path && !remoteFolders[id]) sendFolder(id, path)
      if (row.deleted) delete device.links[id]
      else if (!detached[id] || local.has(id) || choice?.action === 'restore') device.links[id] = 0
    }
    await publish()
    for (const [id, row] of staged) {
      const prior = local.get(id)
      const m = prior?.cloud?.id === id ? prior : members().find((file) => file.cloud?.id === id)
      if (m) {
        if (row.deleted) {
          delete m.cloud
          change()
        } else bind(m, space, row)
      } else if (!row.deleted && restored.has(id)) {
        const target = restored.get(id)!
        if (!target.cloud && !cloudBlocked(target)) bind(target, space, row)
        else cloud.pending = true
      } else if (!row.deleted && !prior)
        await pull(space, row, undefined, undefined, false, false, remoteFolders[id]?.path)
    }
    await persist()
    staged.clear()
    checkpoint = false
  }
  const version = (rows: Revision[]) =>
    JSON.stringify([remoteFolders[rows[0].id], rows.map((r) => [r.name, r.hash, r.clock, r.deleted])])
  const expire: string[] = []
  for (const [id, rows] of latest) {
    const info = status(library, id)
    if (info.deleted) continue
    if (info.expires && info.expires <= serverTime && !local.has(id) && rows.every((r) => !r.deleted))
      expire.push(id)
    if (rows.every((r) => r.deleted && r.trashedAt && r.trashedAt + week <= serverTime)) expire.push(id)
  }
  if (choice?.action === 'erase') {
    for (const file of choice.files || []) {
      const rows = latest.get(file.id)
      if (!rows || erased.has(file.id) || version(rows) !== file.version)
        throw Error('云端文档已变化，请刷新后再确认')
      if (!expire.includes(file.id)) expire.push(file.id)
    }
  }
  if (expire.length) {
    // Revalidate all device registrations before finalizing a retention period.
    const verified = await host<Record<string, string>>('cloudScan', { space, more: true })
    const keys = Object.keys(raw).filter((k) => !k.includes('-'))
    if (keys.length !== Object.keys(verified).length || keys.some((k) => raw[k] !== verified[k]))
      throw Error('其他设备刚完成同步，请刷新后重试')
    for (const id of expire) {
      const rows = latest.get(id)!
      device.erased[id] = candidates(pages, library, id)
      delete device.history[id]
      erased.add(id)
      staged.set(id, { ...rows[0], deleted: true, clock: advance(writer, rows) })
    }
    await publishBatch()
  }
  // Check prospective folder destinations before transferring either body.
  // Detached documents still reserve their name until expiry or explicit removal.
  // A matching name is only a candidate. Bind after checking the actual
  // local original and every accompanying image, including on first connect.
  const initialTree = s.tree,
    initialPaths = paths(initialTree)
  const targets = new Map<string, Revision | null>()
  for (const [id, rows] of latest) {
    if (erased.has(id)) continue
    const explicit = choice?.id === id && ['download', 'restore'].includes(choice.action)
    if (!explicit && (rows[0].deleted || device.links[id] || detached[id] || status(library, id).expires))
      continue
    const key = nameKey(remoteFolders[id]?.path || ['Home'], rows[0].name)
    targets.set(key, targets.has(key) || rows.length !== 1 ? null : rows[0])
  }
  const duplicates = new Set<string>()
  // An original already linked in this directory takes precedence over
  // unselected copies. A second sync ID is still checked below.
  const linkedPaths = new Set(
    [...local.values()].flatMap((m) => {
      const folder = initialPaths.get(m.id)
      return folder ? [nameKey(folder, m.name)] : []
    }),
  )
  for (const [doc, folder] of initialPaths) {
    const m = meta(doc)
    if (!m?.path || m.cloud?.base || (m.cloud && !isSynced(m))) continue
    const key = nameKey(folder, m.name)
    if (!m.cloud && linkedPaths.has(key)) {
      duplicates.add(doc)
      continue
    }
    const target = targets.get(key)
    if (!target || cloudBlocked(m)) continue
    const path = m.path,
      link = m.cloud
    const data = await inspect(m, space).catch(() => null)
    if (
      !data ||
      !same(data, target) ||
      cloudBlocked(m) ||
      m.path !== path ||
      link !== m.cloud ||
      initialTree !== s.tree
    )
      continue
    if (link && link.id !== target.id) {
      local.delete(link.id)
      todo.delete(link.id)
    }
    const other = local.get(target.id)
    if (other && other !== m) {
      if (link) delete m.cloud
      duplicates.add(doc)
    } else if (target.deleted) {
      restored.set(target.id, m)
      duplicates.add(doc)
    } else {
      bind(m, space, target)
      local.set(target.id, m)
    }
    checkpoint = true
  }
  const currentPaths = paths(s.tree)
  const claims: { id: string; name: string; path: string[] }[] = []
  for (const [doc, path] of currentPaths) {
    const m = meta(doc)
    if (m?.path && !isSynced(m) && !duplicates.has(doc))
      claims.push({ id: 'local:' + doc, name: m.name, path })
  }
  for (const id of todo) {
    const m = local.get(id)
    const row = latest.get(id)?.[0]
    if (erased.has(id) || (row?.deleted && !(choice?.id === id && choice.action === 'restore'))) continue
    const path = m && currentPaths.get(m.id)
    const prior = m?.cloud?.folders
    const remote = remoteFolders[id]?.path
    const target = path && prior && !equalPath(path, prior) ? path : remote || path || ['Home']
    if (row && !m?.cloud?.renamed) claims.push({ id, path: target, name: row.name })
    if (m) claims.push({ id, path: target, name: m.name })
  }
  const blocked = nameConflicts(claims)
  cloud.nameIssue = ''
  for (const [id, label] of blocked) {
    if (!todo.has(id)) continue
    const m = local.get(id)
    if (!m && (detached[id] || device.links[id] || status(library, id).expires) && choice?.id !== id) continue
    if (!cloud.nameIssue) cloud.nameIssue = label
    if (m?.cloud && !m.cloud.base && !latest.has(id)) {
      delete m.cloud
      local.delete(id)
      checkpoint = true
      change()
    }
  }
  for (const id of todo) {
    if (blocked.has(id) && !(choice?.id === id && choice.action === 'trash')) continue
    if (erased.has(id)) {
      delete device.links[id]
      delete device.folders[id]
      delete device.history[id]
      delete detached[id]
      continue
    }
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
    if (
      !m &&
      (detached[id] || device.links[id] || status(library, id).expires) &&
      intent?.action !== 'download' &&
      intent?.action !== 'restore'
    )
      continue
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
          delete (next as Revision).trashedAt
          staged.set(id, next)
          continue
        }
      } else if (action === 'trash') {
        delete device.links[id]
        if (m) {
          delete m.cloud
          change()
          checkpoint = true
        }
        if (intent?.action === 'restore') {
          const next = { ...remote!, clock: advance(writer, rows) }
          delete next.deleted
          delete next.trashedAt
          staged.set(id, next)
        }
        continue
      } else if (intent?.action === 'trash') {
        if (action !== 'same') throw Error('请先同步最新改动，再移到云端回收站')
        staged.set(id, { ...remote!, deleted: true, trashedAt: releaseTime(), clock: advance(writer, rows) })
        continue
      } else if (action === 'pull') {
        if (exiting) continue
        await pull(space, remote!, m, data?.hash, false, false, remoteFolders[id]?.path)
        continue
      } else if (action === 'same' && !m?.cloud?.renamed) {
        if (JSON.stringify(prior) !== JSON.stringify(remote)) {
          bind(m!, space, remote!)
          checkpoint = true
        }
        continue
      }
      const next: Revision = {
        ...data!,
        id,
        name: m?.cloud?.renamed || !remote ? base(path!) : remote.name,
        clock: advance(writer, rows, prior),
      }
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
  const current = paths(s.tree)
  const moves = new Map<string, string[]>()
  const connected = new Set<string>()
  for (const m of members()) {
    const link = m.cloud!
    if (!link.base || erased.has(link.id)) continue
    connected.add(link.id)
    if (blocked.has(link.id)) continue
    device.links[link.id] = 0
    delete detached[link.id]
    const path = current.get(m.id)
    if (!path) continue
    const remote = remoteFolders[link.id]?.path
    if (!remote || (link.folders && !equalPath(path, link.folders) && !equalPath(path, remote))) {
      sendFolder(link.id, path)
    } else if (!equalPath(path, remote)) {
      if (cloudBlocked(m) || exiting || ui.rename || ui.deleting.length) deferred = true
      else moves.set(m.id, remote)
    } else link.folders = path
  }
  if (moves.size) {
    if (treeBusy() || !(await applyTree(relocate(s.tree, moves), ui.selected, undefined, true)))
      throw Error('分类暂未更新，请检查同名文件后重试')
    const actual = paths(s.tree)
    for (const id of moves.keys()) {
      const link = meta(id)?.cloud
      if (link) link.folders = actual.get(id)
    }
    checkpoint = true
  }
  for (const id of Object.keys(detached)) {
    if (!erased.has(id) && !device.links[id] && own[id]) device.links[id] = releaseTime()
  }
  if (published !== JSON.stringify(device)) await publish()
  for (const id of Object.keys(detached)) {
    if (device.links[id] || erased.has(id)) delete detached[id]
  }
  if (checkpoint) await persist()
  cloud.missing = missing
  cloud.conflicts = conflicts
  const visible = [...heads(pages)].filter(([id]) => !erased.has(id))
  cloud.library = visible.flatMap(([id, rows]) => {
    if (rows.every((r) => r.deleted)) return []
    const { count, expires } = status(library, id)
    return [
      {
        id,
        name: rows[0].name,
        folder: remoteFolders[id]?.path.join(' / ') || '',
        local: connected.has(id),
        count,
        expires,
        version: version(rows),
      },
    ]
  })
  cloud.trash = visible
    .map(([, rows]) => rows)
    .flatMap((rows) =>
      rows.every((r) => r.deleted && same(r, rows[0])) ? [{ ...rows[0], version: version(rows) }] : [],
    )
  if (!cloud.stopping && [...erased].some((id) => !status(library, id).complete)) {
    const fresh = await host<Record<string, string>>('cloudScan', { space, more: true })
    if (seen[space].some((k) => !fresh[k])) throw Error('云端清单缺失，已暂停清理')
    const { ids, keys } = cleanupPlan(fresh)
    for (const key of keys) await host('cloudObjectDelete', { space, key })
    if (ids.size) {
      for (const id of ids) device.erased[id] = []
      await publish()
    }
  }
  if (!cloud.stopping && prefs?.notes)
    await reconcileNotes(
      raw,
      members().filter((m) => !blocked.has(m.cloud!.id)),
      exiting,
    )
  if (!cloud.stopping && prefs?.reading) await reconcileReading(raw, safe)
  if (deferred) cloud.pending = true
  if (errors.length) throw Error(errors[0] + (errors.length > 1 ? ' 等 ' + errors.length + ' 项' : ''))
}

export async function sync(choice?: Choice, run: Run = {}) {
  if (!cloud.user || cloud.busy || ui.updating || ui.recovery.length) return
  clearTimeout(timer)
  lastAttempt = Date.now()
  const previousConflict = cloud.conflicts.length
  const previousNameIssue = cloud.nameIssue
  cloud.busy = true
  cloud.pending = false
  cloud.error = cloud.notice = ''
  emitStatus()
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
    emitStatus()
    if (
      cloud.nameIssue &&
      !run.exiting &&
      !ui.question &&
      !ui.deleting.length &&
      (!run.automatic || cloud.nameIssue !== previousNameIssue)
    ) {
      void showNameIssue(cloud.nameIssue)
    }
    if (cloud.pending && !cloud.error && !s.cloudPaused) {
      queueChanges()
    }
  }
}
