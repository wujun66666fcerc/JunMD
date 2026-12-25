import { validPath, type Places } from './cloudFolders.ts'
import { parseIndex, type Content, type Index } from './cloudVersions.ts'

// Each device owns one manifest. Zero means present. A positive timestamp
// records when this device stopped keeping the file. Legacy pages have neither.
export type Links = {
  folders: Places
  links: Record<string, number>
  history: Record<string, string[]>
  erased: Record<string, string[]>
}
export type Library = Record<string, Links>
export type Listing = {
  id: string
  name: string
  folder: string
  count: number
  expires: number
  local: boolean
  version: string
}
export const week = 7 * 86400000
export const emptyLinks = (): Links => ({ folders: {}, links: {}, history: {}, erased: {} })
const idPattern = /^[0-9a-f]{32}$/
const objectPattern = /^[0-9A-F]{64}\.(?:md|png|jpe?g|gif|bmp|avif|ico|jfif|webp|svg)$/i
function invalid(): never {
  throw Error('云端设备记录不完整，已停止同步')
}
export function readLibrary(raw: Record<string, string>) {
  const library: Library = {},
    pages: Record<string, Index> = {}
  for (const [writer, json] of Object.entries(raw)) {
    if (writer.startsWith('notes-') || writer.startsWith('read-')) continue
    pages[writer] = parseIndex(writer, json)
    const record = JSON.parse(json)
    const info = (library[writer] = emptyLinks())
    if (record.folders !== undefined) {
      if (!record.folders || typeof record.folders !== 'object' || Array.isArray(record.folders)) invalid()
      for (const [id, v] of Object.entries(record.folders as Places)) {
        if (
          !idPattern.test(id) ||
          !v ||
          !Number.isSafeInteger(v.tick) ||
          v.tick < 1 ||
          v.tick >= Number.MAX_SAFE_INTEGER ||
          !validPath(v.path)
        )
          invalid()
        info.folders[id] = { tick: v.tick, path: v.path }
      }
    }
    for (const key of ['links', 'history', 'erased'] as const) {
      if (record[key] === undefined) continue
      const map = record[key]
      if (!map || typeof map !== 'object' || Array.isArray(map)) invalid()
      for (const [id, x] of Object.entries(map)) {
        if (!idPattern.test(id)) invalid()
        if (key === 'links') {
          if (
            typeof x !== 'number' ||
            !Number.isSafeInteger(x) ||
            (x !== 0 && x < 1000000000000) ||
            x > 8640000000000000
          )
            invalid()
          info.links[id] = x
        } else {
          if (!Array.isArray(x) || x.some((k) => typeof k !== 'string' || !objectPattern.test(k))) invalid()
          info[key][id] = x
        }
      }
    }
  }
  return { pages, library }
}
export function status(library: Library, id: string) {
  let count = 0,
    last = 0,
    deleted = false,
    complete = false
  for (const device of Object.values(library)) {
    if (device.erased[id]) {
      deleted = true
      if (!device.erased[id].length) complete = true
    }
    const at = device.links[id]
    if (at === 0) count++
    else if (at > last) last = at
  }
  return { count, expires: count || !last ? 0 : last + week, deleted, complete }
}
export function objects(row: Content) {
  return [row.hash + '.md', ...row.images.map((p) => p.hash + p.name.slice(p.name.lastIndexOf('.')))]
}
// Library paths, not physical paths or byte hashes, identify name conflicts.
// Multiple devices holding the same cloud ID represent one document.
export function nameKey(path: string[], name: string) {
  return JSON.stringify([...path, name].map((v) => v.normalize('NFC').toLowerCase()))
}
export function nameConflicts(entries: { id: string; path: string[]; name: string }[]) {
  const taken = new Map<string, string>()
  const conflicts = new Map<string, string>()
  for (const { id, path, name } of entries) {
    const parts = [...path, name]
    const key = nameKey(path, name)
    const other = taken.get(key)
    if (other && other !== id) {
      const label = parts.join(' / ')
      conflicts.set(id, label)
      conflicts.set(other, label)
    } else taken.set(key, id)
  }
  return conflicts
}

export function candidates(pages: Record<string, Index>, library: Library, id: string) {
  const keys = new Set<string>()
  for (const [device, items] of Object.entries(pages)) {
    if (items[id]) for (const key of objects(items[id])) keys.add(key)
    for (const key of library[device].history[id] || []) keys.add(key)
  }
  return [...keys]
}

// A tombstone must be durable before DELETE. Re-read every manifest and
// protect shared bodies, shared images, old revisions and recoverable trash.
export function cleanupPlan(raw: Record<string, string>) {
  const { pages, library } = readLibrary(raw)
  const pending = new Set<string>(),
    keep = new Set<string>(),
    ids = new Set<string>()
  for (const device of Object.values(library)) {
    for (const [id, keys] of Object.entries(device.erased)) {
      if (status(library, id).complete) continue
      ids.add(id)
      for (const key of keys) pending.add(key)
    }
  }
  for (const [writer, items] of Object.entries(pages)) {
    for (const row of Object.values(items)) {
      if (!status(library, row.id).deleted) for (const key of objects(row)) keep.add(key.toLowerCase())
    }
    for (const [id, keys] of Object.entries(library[writer].history)) {
      if (!status(library, id).deleted) for (const key of keys) keep.add(key.toLowerCase())
    }
  }
  return { ids, keys: [...pending].filter((k) => !keep.has(k.toLowerCase())) }
}
