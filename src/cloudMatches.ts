import { host } from './bridge'
import { paths } from './cloudFolders'
import { nameKey } from './cloudLinks'
import { same, type Content, type Revision } from './cloudVersions'
import type { Meta } from './model'
import { ask, change, cloudBlocked, meta, s, ui } from './store'

export type Approval = {
  id: string
  doc: string
  label: string
  local?: number
  remote?: number
  match: boolean
}
export function inspect(m: Meta, space: string) {
  return host<Content | null>('cloudInspect', { space, path: m.path, assets: m.assets.map((a) => a.path) })
}

export async function newIdentity(space: string, key: string, occupied: Set<string>) {
  // Different bytes arriving from two empty first scans share an ID. Skip
  // retired and relocated identities rather than reviving them by path.
  for (let generation = 0; ; generation++) {
    const id = await host<string>('cloudIdentity', { space, value: key + '\n' + generation })
    if (!occupied.has(id)) return id
  }
}

export async function matchOriginals(
  space: string,
  local: Map<string, Meta>,
  targets: Map<string, { row: Revision; folder: string[] }>,
  choice?: { action: string; id: string; doc?: string },
  enrolling?: Set<string>,
) {
  // Resolve existing originals before deciding direction. Only inspect rows in
  // the library. Never guess an on-disk path or revive a deliberate removal.
  const errors: string[] = []
  const restored = new Map<string, Meta>()
  let deferred = false,
    checkpoint = false
  const blocked = new Set<string>()
  const approvals: Approval[] = []
  const initialTree = s.tree,
    initialPaths = paths(initialTree)
  const originals = new Map<string, Meta[]>()
  for (const [doc, folder] of initialPaths) {
    const m = meta(doc)
    if (!m?.path || (m.cloud && m.cloud.space !== space)) continue
    const key = nameKey(folder, m.name)
    const list = originals.get(key) || []
    list.push(m)
    originals.set(key, list)
  }
  const available = new Map<string, string>()
  for (const [id, { row, folder }] of targets) {
    const key = nameKey(folder, row.name)
    const other = available.get(key)
    if (other) {
      // Two distinct previously published IDs can only be ambiguous after a
      // move or a legacy race. Never discard either revision or its notes.
      blocked.add(other)
      blocked.add(id)
      errors.push('已有两篇独立的云端文档迁到相同位置，请核对分类 · ' + row.name)
    }
    available.set(key, id)
  }
  for (const [key, id] of available) {
    const bound = local.get(id)?.cloud
    if (blocked.has(id) || bound?.base || bound?.matched) continue
    const target = targets.get(id)!.row
    const list = originals.get(key) || []
    const m = list.find((x) => x.cloud) || list[0]
    if (!m) continue
    const path = m.path,
      link = m.cloud
    if (link?.base || link?.matched || (!link && list.length > 1)) {
      errors.push('本机有多个匹配项，请先选中要同步的文档 · ' + target.name)
      blocked.add(id)
      continue
    }
    if (link && link.id !== id) {
      local.delete(link.id)
    }
    const current = () => !cloudBlocked(m) && m.path === path && m.cloud === link && initialTree === s.tree
    if (!current()) {
      blocked.add(id)
      deferred = true
      continue
    }
    let data
    try {
      data = await inspect(m, space)
    } catch (e) {
      errors.push((e as Error).message)
      blocked.add(id)
      continue
    }
    if (!data || !current()) {
      blocked.add(id)
      if (!data) errors.push('同名原件暂不可用，未写入 · ' + target.name)
      else deferred = true
      continue
    }
    const identical = same(data, target)
    if (target.deleted) {
      if (identical) restored.set(id, m)
      continue
    }
    const label = [...initialPaths.get(m.id)!, m.name].join(' / ')
    let consent = choice?.action === 'allow' && choice.id === id && choice.doc === m.id
    if (!identical && !consent && enrolling?.has(m.id) && !ui.question) {
      consent = !!(await ask(
        '同步同名文档？',
        label + ' 已在云端。按文件修改时间保留较新版本，允许今后自动写回本机。时间相同且内容不同时保留两份。',
        undefined,
        ['按时间同步', '取消'],
      ))
    }
    if (!current()) {
      blocked.add(id)
      deferred = true
      continue
    }
    if (!identical && !consent) {
      if (link) {
        local.delete(link.id)
        delete m.cloud
        checkpoint = true
        change()
      }
      approvals.push({ id, doc: m.id, label, local: data.modified, remote: target.modified, match: true })
      blocked.add(id)
      continue
    }
    m.cloud = { space, id, writeBack: consent || link?.writeBack, matched: true }
    local.set(id, m)
    checkpoint = true
    change()
  }
  return { blocked, approvals, errors, restored, deferred, checkpoint }
}
