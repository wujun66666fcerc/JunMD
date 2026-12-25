// One index per writer. Concurrent PUTs by two computers never target the
// same mutable file. The object names depend only on their exact bytes.
export type Clock = Record<string, number>
export type Photo = { name: string; hash: string }
export type Content = { hash: string; images: Photo[] }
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
  folders?: string[]
  renamed?: true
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
        if (covers(r.clock, newer.clock) && (r.deleted !== newer.deleted || !same(r, newer)))
          throw Error('同一云端版本包含不同的改稿，请检查清单')
        continue
      }
      latest.set(r.id, [...rows.filter((x) => !covers(r.clock, x.clock)), r])
    }
  }
  return latest
}

// Don't infer a delete from a missing index, partial listing, or clock skew.
export function decide(rows: Revision[], base?: Revision, local?: Content) {
  if (base && !covers(joined(rows), base.clock)) return 'incomplete'
  if (
    base &&
    rows.some(
      (r) =>
        covers(r.clock, base.clock) &&
        covers(base.clock, r.clock) &&
        (!same(r, base) || r.deleted !== base.deleted),
    )
  )
    return 'incomplete'
  if (!rows.length) return 'upload'
  const top = rows[0]
  if (rows.some((r) => !same(r, top) || r.deleted !== top.deleted)) return 'conflict'
  if (!local) return top.deleted ? 'trash' : 'pull'
  if (top.deleted) return base && !same(local, base) ? 'conflict' : 'trash'
  if (same(top, local)) return 'same'
  if (base && same(local, base)) return 'pull'
  return base && rows.every((r) => covers(base.clock, r.clock)) ? 'upload' : 'conflict'
}
