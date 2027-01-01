import { host } from './bridge'
import { cloud, cloudChanged, isSynced, sync } from './cloud'
import {
  annotationValues,
  applyStudy,
  mergeStudy,
  parseStudy,
  serializeStudy,
  sameStudyValue,
  parsePoint,
  serializePoint,
  readingStyle,
  type Options,
  type Point,
  type Study,
} from './cloudReading'
import {
  actions,
  active,
  change,
  externalBlocked,
  dirty,
  docs,
  emit,
  load,
  meta,
  open,
  persist,
  push,
  s,
  schedule,
  toast,
  ui,
} from './store'
import type { Meta, Pane } from './model'

export function options() {
  return cloud.user ? s.cloudOptions?.[cloud.user.space] : undefined
}

export function setOptions(value: Options) {
  if (!cloud.user) return
  const profiles = (s.cloudOptions ??= {})
  profiles[cloud.user.space] = value
  change()
}
export function toggleOption(key: 'notes' | 'reading' | 'style') {
  if (cloud.busy) return
  const value = options() ?? { notes: false, reading: false, style: false }
  value[key] = !value[key]
  if (!value.reading || key === 'reading') {
    delete value.point
    delete value.sent
    value.style = false
    cloud.resume = null
  }
  setOptions(value)
  if (key === 'style') rememberReading(active())
  if (value[key] && !s.cloudPaused) void sync()
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
export function rememberReading(p: Pane) {
  const o = options(),
    m = meta(p.doc),
    d = docs[p.doc]
  if (!o?.reading || !isSynced(m) || !d || d.missing || active() !== p || ui.recovery.length || restoring)
    return
  const style = o.style ? readingStyle(s.prefs) : undefined
  const old = o.point
  if (
    old &&
    old.id === m.cloud!.id &&
    old.hash === d.hash &&
    same(old.spot, p.spot) &&
    same(style, old.style)
  )
    return
  o.point = {
    id: m.cloud!.id,
    hash: d.hash,
    time: Math.max(Date.now(), (old?.time || 0) + 1),
    spot: p.spot,
    style,
  }
  cloud.resume = null
  cloudChanged(m, true)
  schedule('scroll')
}

// Note, tag manager and margin-editor changes all converge on workspace save.
// Track dirty records instead of scanning the whole library on every debounce.
const dirtyStudyDocs = new Set<string>()
export function markStudyDirty(id: string) {
  dirtyStudyDocs.add(id)
}
export function studyChanged() {
  const o = options()
  if (!o || cloud.busy || s.cloudPaused || cloud.error) return
  if (o.style && o.point?.style && !same(readingStyle(s.prefs), readingStyle(o.point.style)))
    rememberReading(active())
  if (!o.notes || cloud.pending || !dirtyStudyDocs.size) return
  for (const id of dirtyStudyDocs) {
    const m = s.records[id]
    if (
      !m ||
      !isSynced(m) ||
      cloud.approvals.some((a) => a.doc === m.id) ||
      cloud.conflicts.some((c) => c.id === m.cloud!.id)
    ) {
      dirtyStudyDocs.delete(id)
      continue
    }
    const prior = m.cloud!.study || []
    if (!m.notes.length && !m.tags.length && !prior.length) {
      dirtyStudyDocs.delete(id)
      continue
    }
    const values = annotationValues(m)
    if (
      prior.some((c) => !sameStudyValue(c.value, values.get(c.key) ?? null)) ||
      prior.filter((c) => c.value).length !== values.size
    ) {
      dirtyStudyDocs.clear()
      cloudChanged(m)
      return
    }
    dirtyStudyDocs.delete(id)
  }
}

function editing() {
  return ui.tagEditor || ui.question || document.querySelector('.bubble,.marginEdit')
}

export async function reconcileNotes(raw: Record<string, string>, files: Meta[], exiting = false) {
  const { space, writer } = cloud.user!
  const pages: Record<string, Study> = {}
  for (const key of Object.keys(raw).sort())
    if (key.startsWith('notes-')) {
      const device = key.slice(6)
      pages[device] = parseStudy(device, raw[key])
    }
  const own = (pages[writer] ??= {})
  const plans = []
  let publish = false
  for (const id of cloud.erased)
    if (own[id]) {
      delete own[id]
      publish = true
    }
  for (const m of files) {
    const link = m.cloud!
    if (!link.base || cloud.conflicts.some((c) => c.id === link.id)) continue
    const prior = link.study ?? []
    const rows = Object.values(pages).map((p) => p[link.id] || [])
    if (!m.notes.length && !m.tags.length && !prior.length && !rows.some((r) => r.length)) continue
    if ((!exiting && editing()) || externalBlocked(m)) {
      cloud.pending = true
      continue
    }
    const before = JSON.stringify([m.tags, m.notes])
    const { base, writes } = mergeStudy(writer, rows, prior, annotationValues(m))
    if (writes.length) {
      const index = new Map(own[link.id]?.map((c) => [c.key, c]))
      for (const cell of writes) index.set(cell.key, cell)
      own[link.id] = [...index.values()]
      publish = true
    }
    if (writes.length || !same(prior, base)) plans.push({ m, link, base, before })
  }
  if (publish) {
    const json = serializeStudy(writer, own)
    parseStudy(writer, json)
    await host('cloudPublish', { space, kind: 'notes', json })
  }
  for (const { m, link, base, before } of plans) {
    if (
      (!exiting && editing()) ||
      externalBlocked(m) ||
      link !== m.cloud ||
      before !== JSON.stringify([m.tags, m.notes])
    ) {
      cloud.pending = true
      continue
    }
    applyStudy(m, base)
    link.study = structuredClone(base)
    change()
  }
  if (plans.length) await persist()
}

let restoring = false
export async function continueReading(point: Point, safe: () => boolean = () => true) {
  const m = Object.values(s.records).find((item) => isSynced(item) && item.cloud!.id === point.id)
  const p = active()
  const eligible = () =>
    safe() &&
    active() === p &&
    m &&
    isSynced(m) &&
    !m.removedFromLibrary &&
    m.cloud!.base?.hash === point.hash &&
    !externalBlocked(m) &&
    !editing() &&
    !ui.recovery.length &&
    !ui.updating &&
    !ui.search &&
    !ui.prefs &&
    !ui.notes &&
    !ui.menu &&
    p.mode === 'read' &&
    !Object.values(docs).some((d) => dirty(d) || d.busy) &&
    !cloud.conflicts.some((c) => c.id === point.id)
  if (!m || !eligible()) return false
  await load(m.id)
  if (!eligible() || docs[m.id]?.hash !== point.hash || docs[m.id].missing) return false
  restoring = true
  try {
    if (point.style && options()?.style) Object.assign(s.prefs, readingStyle(point.style))
    push(p)
    if (
      !(await open(m.id, p, undefined, { restore: { doc: m.id, mode: 'read', spot: point.spot, fold: [] } }))
    )
      return false
    cloud.resume = null
    const o = options()!
    o.point = point
    o.sent = point.time
    change()
    await persist()
    return true
  } finally {
    restoring = false
  }
}
export async function resumeNow() {
  if (cloud.resume && (await continueReading(cloud.resume))) {
    ui.settings = false
    emit()
  } else toast('请先完成当前操作并同步文档，再继续阅读')
}

export async function sendPoint() {
  const o = options(),
    point = o?.point
  if (!o?.reading || !point || point.time === (o.sent || 0) || !cloud.user) return
  const m = Object.values(s.records).find((item) => isSynced(item) && item.cloud!.id === point.id)
  if (
    !m?.cloud?.base ||
    m.cloud.base.hash !== point.hash ||
    dirty(docs[m.id]) ||
    cloud.conflicts.some((c) => c.id === point.id)
  )
    return
  const json = serializePoint(point, o.style)
  await host('cloudPublish', { space: cloud.user.space, kind: 'read', json })
  o.sent = point.time
}

export async function reconcileReading(raw: Record<string, string>, safe?: () => boolean) {
  const o = options()!
  const newest = Object.entries(raw)
    .filter(([key]) => key.startsWith('read-'))
    .map(([, json]) => parsePoint(json))
    .sort((a, b) => b.time - a.time)[0]
  if (newest && newest.time > (o.point?.time || 0)) {
    const m = Object.values(s.records).find((m) => isSynced(m) && m.cloud!.id === newest.id)
    cloud.resume = m?.cloud?.base?.hash === newest.hash && !m.removedFromLibrary ? newest : null
    if (safe && cloud.resume) await continueReading(newest, safe)
  } else {
    cloud.resume = null
    if (newest && newest.time === o.point?.time && newest.id === o.point.id) o.sent = newest.time
    await sendPoint()
  }
  await persist()
}

export function markActiveReading() {
  actions[active().id]?.capture()
  rememberReading(active())
}
