import type { Mark, Meta, Prefs, Spot } from './model'
import { advance, covers, joined, type Clock } from './cloudVersions.ts'

export type Point = {
  id: string
  hash: string
  time: number
  spot: Spot
  style?: Pick<Prefs, 'theme' | 'size' | 'line' | 'width'>
}
export type Options = { notes: boolean; reading: boolean; style: boolean; point?: Point; sent?: number }
export type Cell = { key: string; value: Mark | true | null; clock: Clock }
export type Study = Record<string, Cell[]>
const token = /^[a-f0-9]{32}$/
const noteId = /^[a-zA-Z0-9_-]{1,256}$/
const text = (v: unknown): v is string => typeof v === 'string'
const number = (v: number, from = 0, to = 1e9) => Number.isFinite(v) && v >= from && v <= to
function check(ok: unknown): asserts ok {
  if (!ok) throw Error('云端阅读数据无效，已保留本机记录')
}
// Older clients reject unfamiliar tags inside spot.line. Keep the universal
// block position and send the more precise anchor separately on those rows.
const blockTag = /^(TABLE|FORMULA|PRE)$/
export function serializePoint(p: Point, style: boolean) {
  const { y, ratio, offset, dy, rawProgress, codeProgress, line } = p.spot
  const anchor = line && { tag: line.tag, index: line.index, offset: line.offset, y: line.y }
  const block = anchor && blockTag.test(anchor.tag)
  const json = JSON.stringify({
    id: p.id,
    hash: p.hash,
    time: p.time,
    spot: { y, ratio, offset, dy, rawProgress, codeProgress, line: block ? undefined : anchor },
    blockLine: block ? anchor : undefined,
    style: style && p.style ? readingStyle(p.style) : undefined,
  })
  parsePoint(json)
  return json
}
export function parsePoint(json: string): Point {
  const p: Point & { blockLine?: Spot['line'] } = JSON.parse(json)
  check(
    p &&
      text(p.id) &&
      token.test(p.id) &&
      text(p.hash) &&
      /^[A-F0-9]{64}$/.test(p.hash) &&
      Number.isSafeInteger(p.time) &&
      p.time > 0 &&
      p.time <= Date.now() + 300000,
  )
  const { spot: s, style } = p
  check(s && number(s.y) && number(s.offset) && number(s.dy, -1e9) && number(s.ratio, 0, 1.01))
  for (const n of [s.rawProgress, s.codeProgress]) check(n === undefined || number(n, 0, 100))
  if (s.line !== undefined || p.blockLine !== undefined) {
    const block = p.blockLine !== undefined
    const l = block ? p.blockLine : s.line
    check(
      l &&
        text(l.tag) &&
        (block ? s.line === undefined && blockTag.test(l.tag) : /^(P|LI|TD|TH|H[1-6])$/.test(l.tag)) &&
        number(l.index, -1) &&
        number(l.offset) &&
        number(l.y, -1e9),
    )
    if (block) {
      s.line = l
      delete p.blockLine
    }
  }
  if (style !== undefined)
    check(
      style &&
        ['dark', 'light', 'mint', 'paper', 'warm'].includes(style.theme) &&
        number(style.size, 13, 30) &&
        number(style.width, 480, 1280) &&
        number(style.line, 1.3, 2.5),
    )
  return p
}

export function readingStyle({ theme, size, line, width }: NonNullable<Point['style']>) {
  return { theme, size, line, width }
}

// Older v1 readers require a nonnegative offset. Use their upper bound,
// beyond the largest WebView string, for a detached mark on the wire.
const detached = 1_000_000_000
export function serializeStudy(writer: string, docs: Study) {
  return JSON.stringify({ version: 1, writer, docs }, (key, value) =>
    key === 'at' && value === -1 ? detached : value,
  )
}

// Serialize known anchor fields only. Margin bubble geometry is per display.
function mark(n: Mark) {
  check(
    n &&
      text(n.id) &&
      noteId.test(n.id) &&
      text(n.quote) &&
      Number.isSafeInteger(n.at) &&
      number(n.at, -1, detached) &&
      [n.before, n.after, n.memo].every(text) &&
      text(n.color) &&
      /^#[0-9a-f]{6}$/i.test(n.color) &&
      ['highlight', 'pen'].includes(n.kind) &&
      Array.isArray(n.tags) &&
      n.tags.every(text) &&
      (n.pictures === undefined || Array.isArray(n.pictures)) &&
      (n.imagesOnly === undefined || typeof n.imagesOnly === 'boolean'),
  )
  const { id, quote, at, before, after, memo, color, kind, tags, imagesOnly } = n
  let repeat
  if (n.repeat !== undefined) {
    check(n.repeat)
    const { copies, index, shared } = n.repeat
    check(
      [copies, index, shared].every(Number.isSafeInteger) &&
        number(copies, 2) &&
        number(index, 0, copies - 1) &&
        number(shared, 0, Math.min(80, before.length + after.length)),
    )
    repeat = { copies, index, shared }
  }
  const pictures = n.pictures?.map((p) => {
    check(
      p &&
        [p.src, p.before, p.after].every(text) &&
        (p.alt === undefined || text(p.alt)) &&
        [p.copies, p.index].every((x) => x === undefined || number(x)),
    )
    const { src, before, after, alt, copies, index } = p
    return { src, before, after, alt, copies, index }
  })
  return {
    id,
    quote,
    at: at === detached ? -1 : at,
    before,
    after,
    memo,
    color,
    kind,
    tags,
    pictures,
    imagesOnly,
    repeat,
  }
}

export function parseStudy(writer: string, json: string): Study {
  const page = JSON.parse(json)
  check(
    token.test(writer) &&
      page?.version === 1 &&
      page.writer === writer &&
      page.docs &&
      typeof page.docs === 'object' &&
      !Array.isArray(page.docs),
  )
  const docs: Study = {}
  for (const [id, items] of Object.entries(page.docs as Study)) {
    check(token.test(id) && Array.isArray(items))
    const seen = new Set<string>()
    docs[id] = items.map((item) => {
      check(item && text(item.key) && item.key.length > 2 && !seen.has(item.key))
      const { key, value, clock } = item
      seen.add(key)
      check(
        clock?.[writer] &&
          Object.entries(clock).every(
            ([k, v]) => token.test(k) && Number.isSafeInteger(v) && v > 0 && v < Number.MAX_SAFE_INTEGER,
          ),
      )
      if (key.startsWith('t:')) check(value === true || value === null)
      else
        check(
          key.startsWith('n:') &&
            noteId.test(key.slice(2)) &&
            (value === null || (value !== true && key === 'n:' + value.id)),
        )
      return { key, value: value === null || value === true ? value : mark(value), clock }
    })
  }
  return docs
}

export function annotationValues(m: Pick<Meta, 'tags' | 'notes'>) {
  const values = new Map<string, Cell['value']>()
  for (const tag of m.tags) values.set('t:' + tag, true)
  for (const n of m.notes) values.set('n:' + n.id, mark(n))
  return values
}
// An older v1 writer can omit a repeat hint when republishing an unrelated
// note. This must not create a conflict or trigger another upload.
export function sameStudyValue(a: Cell['value'], b: Cell['value']) {
  if (!a || !b || a === true || b === true) return a === b
  if (!a.repeat || !b.repeat) {
    if (a.repeat) a = { ...a, repeat: undefined }
    if (b.repeat) b = { ...b, repeat: undefined }
  }
  return JSON.stringify(a) === JSON.stringify(b)
}

// Independent clocks let unrelated notes and tag edits merge without touching
// the Markdown revision. A deletion never wins over a concurrent annotation.
export function mergeStudy(
  writer: string,
  remote: Cell[][],
  prior: Cell[],
  local: ReturnType<typeof annotationValues>,
) {
  const previous = new Map(prior.map((c) => [c.key, c]))
  const groups = new Map<string, Cell[]>()
  for (const rows of remote)
    for (const row of rows) {
      const heads = groups.get(row.key) || []
      const top = heads.find((x) => covers(x.clock, row.clock))
      if (top) {
        check(!covers(row.clock, top.clock) || sameStudyValue(top.value, row.value))
        continue
      }
      groups.set(row.key, [...heads.filter((x) => !covers(row.clock, x.clock)), row])
    }
  const base: Cell[] = [],
    writes: Cell[] = []
  for (const key of new Set([...local.keys(), ...groups.keys(), ...previous.keys()])) {
    const before = previous.get(key),
      rows = groups.get(key) || []
    const clock = joined(rows)
    if (before && !covers(clock, before.clock)) throw Error('云端笔记版本不完整，已保留本机记录')
    if (
      before &&
      rows.some(
        (r) =>
          covers(r.clock, before.clock) &&
          covers(before.clock, r.clock) &&
          !sameStudyValue(r.value, before.value),
      )
    )
      throw Error('云端笔记内容与版本不符，已保留本机记录')
    const value = local.get(key) ?? null
    const changed = !sameStudyValue(before?.value ?? null, value)
    const values: Cell['value'][] = []
    const add = (v: Cell['value']) => {
      if (v && !values.some((x) => sameStudyValue(x, v))) values.push(v)
    }
    if (changed) add(value)
    for (const c of rows) if (!changed || !before || !covers(before.clock, c.clock)) add(c.value)
    const result = values[0] ?? null
    const publish = rows.length === 0 || rows.some((c) => !sameStudyValue(c.value, result))
    const cell = { key, value: result, clock: publish ? advance(writer, rows) : clock }
    base.push(cell)
    if (publish) writes.push(cell)
    for (const other of values.slice(1)) {
      if (!other || other === true) continue
      // Concurrent reconciliations must derive the same id for a saved copy.
      const c = rows.find((x) => sameStudyValue(x.value, other))!
      const owner =
        Object.keys(c.clock)
          .sort()
          .find((k) => rows.every((r) => r === c || (r.clock[k] || 0) < c.clock[k])) || writer
      const id = other.id + '-' + owner + '-' + (c.clock[owner] || cell.clock[writer])
      check(noteId.test(id))
      if (groups.has('n:' + id) || local.has('n:' + id)) continue
      const copy = { key: 'n:' + id, value: { ...other, id }, clock: { [writer]: 1 } }
      writes.push(copy)
      base.push(copy)
    }
  }
  return { base, writes }
}

export function applyStudy(m: Meta, base: Cell[]) {
  const notes: Mark[] = [],
    tags: string[] = []
  const old = new Map(m.notes.map((n) => [n.id, n]))
  for (const { key, value } of base) {
    if (value === true) tags.push(key.slice(2))
    else if (value) {
      const n = old.get(value.id)
      notes.push(
        n && (!value.repeat || n.repeat) && sameStudyValue(mark(n), value)
          ? n
          : { ...structuredClone(value), margin: n?.margin },
      )
    }
  }
  m.tags = tags
  m.notes = notes
}
