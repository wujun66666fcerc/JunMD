import { uid, type Mark, type Meta } from './model.ts'
import { covers, type Clock } from './cloudVersions.ts'

// Legacy local picture anchors can have just a path. Keep these on disk
// without relaxing the format accepted from, or sent to, another device.
export const noteId = /^[a-zA-Z0-9_-]{1,256}$/
export const noteColor = /^#[0-9a-f]{6}$/i
export function validRepeat(r: NonNullable<Mark['repeat']>, length: number) {
  if (!r) return false
  const { copies, index, shared } = r
  return (
    [copies, index, shared].every(Number.isSafeInteger) &&
    copies >= 2 &&
    copies <= 1e9 &&
    index >= 0 &&
    index < copies &&
    shared >= 0 &&
    shared <= Math.min(80, length)
  )
}
type Picture = NonNullable<Mark['pictures']>[number]
function localPicture(p: Picture) {
  return (
    !!p &&
    text(p.src) &&
    [p.before, p.after, p.alt].every((s) => s === undefined || text(s)) &&
    [p.copies, p.index].every((x) => x === undefined || (Number.isFinite(x) && x >= 0 && x <= 1e9))
  )
}
export function validPicture(p: Picture) {
  return localPicture(p) && text(p.before) && text(p.after)
}
const row = (n: Mark) => !!n && typeof n === 'object' && !Array.isArray(n)
const usableId = (n: Mark) => text(n.id) && !!n.id
const text = (s: unknown): s is string => typeof s === 'string'
function damaged(m: Meta) {
  if (m.notes === undefined && !m.cloud?.study?.length) return false
  if (!Array.isArray(m.notes)) return true
  if (!m.notes.length) return false
  const ids = new Set<string>()
  for (const n of m.notes) {
    if (
      !row(n) ||
      !usableId(n) ||
      ids.has(n.id) ||
      !text(n.quote) ||
      (!text(n.memo) && (n.memo !== undefined || m.cloud?.study?.length)) ||
      (n.color != null && (!text(n.color) || !noteColor.test(n.color))) ||
      (n.at != null && (!Number.isSafeInteger(n.at) || n.at < -1 || n.at >= 1e9)) ||
      (n.before != null && !text(n.before)) ||
      (n.after != null && !text(n.after)) ||
      (n.repeat !== undefined && !validRepeat(n.repeat, (n.before?.length || 0) + (n.after?.length || 0))) ||
      (n.page !== undefined && (!Number.isSafeInteger(n.page) || n.page < 1 || n.page > 1e6)) ||
      (n.pictures !== undefined && (!Array.isArray(n.pictures) || !n.pictures.every(localPicture))) ||
      (n.imagesOnly !== undefined && typeof n.imagesOnly !== 'boolean')
    )
      return true
    ids.add(n.id)
  }
  return false
}

function recover(m: Meta, previous?: Meta) {
  const prior = new Map<string, Mark>()
  if (previous?.id !== m.id || previous?.path !== m.path) previous = undefined
  const saved = Array.isArray(previous?.notes) ? previous.notes : []
  for (const n of saved) if (row(n) && usableId(n)) prior.set(n.id, n)
  const clocks = new Map<string, Clock>()
  const old = previous?.cloud
  if (old && m.cloud && old.id === m.cloud.id && old.space === m.cloud.space && Array.isArray(old.study))
    for (const c of old.study) if (c?.clock) clocks.set(c.key, c.clock)
  const synced = new Map<string, Mark>()
  if (Array.isArray(m.cloud?.study))
    for (const cell of m.cloud.study) {
      if (!text(cell?.key) || !cell.key.startsWith('n:')) continue
      const id = cell.key.slice(2)
      const v = cell?.value
      if (v && v !== true && row(v) && noteId.test(id) && id === v.id) synced.set(id, v)
      else if (v !== null) continue
      // The backup may predate a sync, including a deletion. Only a
      // backup that already saw this version can contain a later edit.
      const seen = clocks.get(cell.key)
      if (!seen || !cell.clock || !covers(seen, cell.clock)) prior.delete(id)
    }
  const missing = !Array.isArray(m.notes)
  let lost = missing
  const input = missing ? saved : m.notes
  const aligned = saved.length === input.length && input.every((n, i) => !row(n) || n.id === saved[i]?.id)
  // An anonymous gap can only be filled by position when the remaining
  // identities still match. Never import unrelated older rows.
  const ids = new Set<string>()
  m.notes = []
  for (const [i, n] of input.entries()) {
    let item = n
    if (missing || !row(n)) {
      const backup = saved[i]
      if (!aligned || !row(backup) || (usableId(backup) && !prior.has(backup.id))) {
        lost = true
        continue
      }
      item = backup
    }
    if (!usableId(item) || ids.has(item.id)) {
      item.id = uid()
      lost = true
    }
    ids.add(item.id)
    m.notes.push(item)
  }
  // An unreadable row is not a deletion. Do not share mutable fields
  // with the last local sync base or change an intentional empty list.
  if (lost) for (const [id, n] of synced) if (!ids.has(id)) m.notes.push(structuredClone(n))
  for (const n of m.notes) {
    for (const key of ['quote', 'memo'] as const)
      if (!text(n[key])) {
        const last = prior.get(n.id)?.[key],
          remote = synced.get(n.id)?.[key]
        n[key] = text(last) ? last : text(remote) ? remote : ''
      }
    if (!text(n.color) || !noteColor.test(n.color)) n.color = '#ffcf46'
    if (
      !Number.isSafeInteger(n.at) ||
      n.at < -1 ||
      n.at >= 1e9 ||
      !text(n.before) ||
      !text(n.after) ||
      !n.quote
    )
      n.at = -1
    if (!text(n.before)) n.before = ''
    if (!text(n.after)) n.after = ''
    if (n.repeat !== undefined && !validRepeat(n.repeat, n.before.length + n.after.length)) delete n.repeat
    if (n.page !== undefined && (!Number.isSafeInteger(n.page) || n.page < 1 || n.page > 1e6)) delete n.page
    if (n.pictures !== undefined)
      n.pictures = Array.isArray(n.pictures) ? n.pictures.filter(localPicture) : []
    if (typeof n.imagesOnly !== 'boolean') delete n.imagesOnly
  }
}

export async function repairNotes(records: Meta[], keep: () => Promise<string | null>) {
  const affected = records.filter(damaged)
  if (!affected.length) return false
  const raw = await keep()
  let saved: Record<string, Meta> | undefined
  if (raw)
    try {
      const data = JSON.parse(raw)
      if (data?.version === 1) saved = data.records
    } catch {
      /* The previous file can also be incomplete. */
    }
  for (const m of affected) recover(m, saved?.[m.id])
  return true
}
