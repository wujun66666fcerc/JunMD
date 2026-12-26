// One index per writer. Concurrent PUTs by two computers never target the
// same mutable file. The object names depend only on their exact bytes.
export type Clock = Record<string, number>
export type Photo = { name: string; hash: string }
// Original file mtime in UTC milliseconds. Missing only on older manifests.
// Neither HTTP Date nor a manifest / object upload time dates a document.
export type Content = { hash: string; images: Photo[]; modified?: number }
export type Revision = Content & {
  id: string
  name: string
  clock: Clock
  deleted?: true
  trashedAt?: number
}
export type Binding = {
  space: string
  id: string
  base?: Revision
  // Local timestamp observed when identical bytes were acknowledged. This
  // may differ on a legacy download or a lower-precision filesystem.
  observed?: number
  folders?: string[]
  renamed?: true
  writeBack?: boolean
  // A confirmed same-name association can outlive a failed first transfer.
  matched?: true
  study?: import('./cloudReading').Cell[]
}
export type Index = Record<string, Revision>

const token = /^[0-9a-f]{32}$/
const digest = /^[0-9A-F]{64}$/
const image = /^jun-[a-f0-9]{32}\.(?:png|jpe?g|gif|bmp|avif|ico|jfif|webp|svg)$/i

export function parseIndex(writer: string, json: string): Index {
  const page = JSON.parse(json)
  if (page?.version !== 1 || !token.test(writer) || page.writer !== writer || !Array.isArray(page.docs))
    throw Error('无法识别坚果云清单，请检查同步目录或更新 JunMD')
  const out: Index = {}
  for (const r of page.docs as Revision[]) {
    if (
      !r ||
      typeof r.id !== 'string' ||
      !token.test(r.id) ||
      out[r.id] ||
      typeof r.name !== 'string' ||
      r.name.length > 155 ||
      r.name.trim() !== r.name ||
      /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)|[\u202a-\u202e\u2066-\u2069]/i.test(
        r.name,
      ) ||
      !/^[^<>:"/\\|?*\x00-\x1f]+?\.(md|markdown|mdown|mkd|mdx)$/i.test(r.name) ||
      typeof r.hash !== 'string' ||
      !digest.test(r.hash) ||
      (r.modified !== undefined &&
        (!Number.isSafeInteger(r.modified) || r.modified < 0 || r.modified > 253402300799999)) ||
      !r.clock?.[writer] ||
      Object.entries(r.clock).some(
        ([k, n]) => !token.test(k) || !Number.isSafeInteger(n) || n < 1 || n >= Number.MAX_SAFE_INTEGER,
      ) ||
      (r.deleted !== undefined && r.deleted !== true) ||
      (r.trashedAt !== undefined &&
        (!r.deleted || !Number.isSafeInteger(r.trashedAt) || r.trashedAt < 1e12 || r.trashedAt > 8.64e15)) ||
      !Array.isArray(r.images) ||
      r.images.some(
        (p) =>
          !p ||
          typeof p.name !== 'string' ||
          !image.test(p.name) ||
          typeof p.hash !== 'string' ||
          !digest.test(p.hash),
      )
    )
      throw Error('云端文档信息不完整，已停止同步')
    out[r.id] = {
      id: r.id,
      name: r.name,
      hash: r.hash,
      ...(r.modified !== undefined ? { modified: r.modified } : {}),
      images: r.images.map(({ name, hash }) => ({ name, hash })),
      clock: r.clock,
      ...(r.deleted ? { deleted: true } : {}),
      ...(r.trashedAt ? { trashedAt: r.trashedAt } : {}),
    }
  }
  return out
}

export const covers = (newer: Clock, older: Clock) =>
  Object.entries(older).every(([k, n]) => (newer[k] || 0) >= n)

export function joined(rows: { clock: Clock }[]) {
  const clock: Clock = {}
  for (const r of rows) for (const [k, n] of Object.entries(r.clock)) clock[k] = Math.max(clock[k] || 0, n)
  return clock
}

export function advance(writer: string, rows: { clock: Clock }[], base?: Revision) {
  const clock = joined(base ? [...rows, base] : rows)
  clock[writer] = (clock[writer] || 0) + 1
  return clock
}

export function contentKey(data: Content) {
  return JSON.stringify([
    data.hash,
    data.images.map((p) => [p.name, p.hash]).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)),
  ])
}
export function same(a: Content, b: Content) {
  return (
    a.hash === b.hash &&
    a.images.length === b.images.length &&
    (a.images.every((p, i) => p.name === b.images[i].name && p.hash === b.images[i].hash) ||
      contentKey(a) === contentKey(b))
  )
}

export function heads(pages: Record<string, Index>) {
  const latest = new Map<string, Revision[]>()
  for (const writer of Object.keys(pages).sort()) {
    for (const r of Object.values(pages[writer])) {
      const rows = latest.get(r.id) || []
      const newer = rows.find((x) => covers(x.clock, r.clock))
      if (newer) {
        if (
          covers(r.clock, newer.clock) &&
          (r.deleted !== newer.deleted || !same(r, newer) || r.modified !== newer.modified)
        )
          throw Error('同一云端版本包含不同的改稿，请检查清单')
        continue
      }
      latest.set(r.id, [...rows.filter((x) => !covers(r.clock, x.clock)), r])
    }
  }
  for (const rows of latest.values()) rows.sort((a, b) => (b.modified ?? -1) - (a.modified ?? -1))
  return latest
}

// Clocks detect missing records and retire superseded heads. Only file
// timestamps rank competing edits. An undated head can never lose by age.
function leaders(rows: Revision[]) {
  if (rows.length < 2 || rows.some((r) => r.deleted || r.modified === undefined)) return rows
  const at = Math.max(...rows.map((r) => r.modified!))
  return rows.filter((r) => r.modified === at)
}

export function decide(rows: Revision[], base?: Revision, local?: Content, observed?: number) {
  if (base && !covers(joined(rows), base.clock)) return 'incomplete'
  if (
    base &&
    rows.some(
      (r) =>
        covers(r.clock, base.clock) &&
        covers(base.clock, r.clock) &&
        (!same(r, base) || r.deleted !== base.deleted || r.modified !== base.modified),
    )
  )
    return 'incomplete'
  if (!rows.length) return 'upload'
  const candidates = leaders(rows)
  const top = candidates[0]
  if (candidates.some((r) => r.deleted !== top.deleted)) return 'conflict'
  const tied = candidates.some((r) => !same(r, top))
  if (local && !top.deleted && !tied && same(top, local)) return 'same'
  // Pre-1.10 downloads were stamped at arrival. Their mtime has no authority
  // while their bytes still match the previously acknowledged revision.
  const oldCopy = base && base.modified === undefined && local && same(base, local)
  if (base && local && observed !== undefined && local.modified === observed && same(base, local))
    local = { ...local, modified: base.modified }
  if (
    !top.deleted &&
    !oldCopy &&
    local?.modified !== undefined &&
    candidates.every((r) => r.modified !== undefined) &&
    local.modified > top.modified!
  )
    return 'upload'
  if (tied) return 'conflict'
  if (!local) return top.deleted ? 'trash' : 'pull'
  if (top.deleted) return base && !same(local, base) ? 'conflict' : 'trash'
  if (oldCopy) return 'pull'
  // The other device explicitly kept both versions of this tie. Only
  // accept its successor when this local copy of the losing side is intact.
  if (
    base &&
    local.modified === base.modified &&
    local.modified === top.modified &&
    same(local, base) &&
    covers(top.clock, base.clock)
  )
    return 'pull'
  if (top.modified !== undefined && local.modified !== undefined)
    return local.modified < top.modified ? 'pull' : 'conflict'
  // Undated upgrades: proceed only when the unmodified side is provable.
  if (base && same(local, base)) return 'pull'
  return base && rows.every((r) => covers(base.clock, r.clock)) ? 'upload' : 'conflict'
}
