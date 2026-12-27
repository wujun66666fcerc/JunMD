export type Mode = 'read' | 'edit' | 'raw'
export type Side = 'left' | 'right'
export type Mark = {
  id: string
  quote: string
  at: number
  before: string
  after: string
  kind: 'highlight' | 'pen'
  color: string
  memo: string
  margin?: { height?: number; top?: number; start?: number; side?: Side; order?: number }
  tags: string[]
  pictures?: { src: string; before: string; after: string; alt?: string; copies?: number; index?: number }[]
  imagesOnly?: boolean
}
export type Asset = { path: string; hash: string }
// Height belongs to the rendered lines, never to the saved workspace.
export type CodeSize = { width: number; leading: number }
export type Meta = {
  id: string
  path: string
  name: string
  removedFromLibrary?: true
  userFile?: true
  cloud?: import('./cloudVersions').Binding
  tags: string[]
  notes: Mark[]
  assets: Asset[]
  codeZoom?: Record<number, number>
  codeSize?: Record<number, CodeSize>
  formulaZoom?: Record<number, number>
}
export type Entry = {
  id: string
  name: string
  doc?: string
  children: Entry[]
  cloudFolder?: true
  fold?: boolean
}
export type Spot = {
  y: number
  offset: number
  dy: number
  ratio: number
  codeProgress?: number
  rawProgress?: number
  line?: { tag: string; index: number; offset: number; y: number }
}
export type View = { doc: string; mode: Mode; spot: Spot; fold: number[] }
export type Pane = View & {
  id: string
  outline: boolean
  side: Side
  width: number
  past: View[]
  future: View[]
  memory: Record<string, View>
}
export type Layout =
  { pane: Pane } | { id: string; axis: 'row' | 'column'; a: Layout; b: Layout; ratio: number }
export type Prefs = {
  theme: string
  size: number
  line: number
  width: number
  light: number
  picture: string
  opacity: number
  compareSource: boolean
  pairBrackets?: boolean
  pairMarkdown?: boolean
}
export const defaults: Prefs = {
  theme: 'light',
  size: 17,
  line: 1.9,
  width: 790,
  light: 100,
  picture: '',
  opacity: 15,
  compareSource: false,
}
export const uid = () => crypto.randomUUID() as string
export const spot = (): Spot => ({ y: 0, offset: 0, dy: 0, ratio: 0 })
export function pane(): Pane {
  return {
    id: uid(),
    doc: '',
    mode: 'read',
    spot: spot(),
    outline: true,
    side: 'right',
    width: 220,
    fold: [],
    past: [],
    future: [],
    memory: {},
  }
}
export function panes(l: Layout): Pane[] {
  return 'pane' in l ? [l.pane] : [...panes(l.a), ...panes(l.b)]
}
export function cut(l: Layout, id: string, split?: Layout): Layout | null {
  if ('pane' in l) return l.pane.id === id ? split || null : l
  const a = cut(l.a, id, split),
    b = cut(l.b, id, split)
  return !a ? b : !b ? a : { ...l, a, b }
}
export function flatten(
  tree: Entry[],
  all = true,
  path: string[] = [],
): { node: Entry; parents: string[] }[] {
  return tree.flatMap((node) => [
    { node, parents: path },
    ...(all || !node.fold ? flatten(node.children, all, [...path, node.id]) : []),
  ])
}
export function documentFolders(tree: Entry[]) {
  const folders = new Map<string, string[]>()
  function visit(nodes: Entry[], path: string[]) {
    for (const n of nodes) {
      if (n.doc) folders.set(n.doc, path)
      else visit(n.children, [...path, n.name])
    }
  }
  visit(tree, [])
  return folders
}
export const equalPath = (a: string[], b: string[]) => a.length === b.length && a.every((v, i) => v === b[i])

// A failed rollback can leave an original in a different physical folder.
// Do not try to move it again just because an unrelated branch was edited.
export type OriginalMove = {
  id: string
  path: string
  dest: string
  folders: string[]
  hash?: string
  assets?: string[]
}
export function originalMoves(tree: Entry[], next: Entry[], records: Record<string, Meta>, root: string) {
  const before = documentFolders(tree)
  const prefix = key(root) + '\\'
  const moves: OriginalMove[] = []
  for (const [id, folders] of documentFolders(next)) {
    const m = records[id]
    if (!m?.userFile || m.removedFromLibrary || !key(m.path).startsWith(prefix)) continue
    const from = before.get(id)
    if (from && equalPath(from, folders)) continue
    const dest = [root, ...folders, base(m.path)].join('\\')
    if (key(dest) !== key(m.path)) moves.push({ id, path: m.path, dest, folders })
  }
  return moves
}

export function prune(tree: Entry[], ids: string[]): Entry[] {
  return tree.filter((x) => !ids.includes(x.id)).map((x) => ({ ...x, children: prune(x.children, ids) }))
}
export const homeId = 'junmd-home'
export function withHome(tree: Entry[]) {
  const home = tree.find((n) => n.id === homeId) ?? { id: homeId, name: 'Home', children: [] }
  const roots = tree.filter((n) => n.doc)
  return [{ ...home, children: [...roots, ...home.children] }, ...tree.filter((n) => !n.doc && n !== home)]
}
// Prepare once at pickup. Only the two affected paths change, so previewing a
// slot does not clone descendants or mutate folding in the saved workspace.
export function prepareMove(tree: Entry[], ids: string[], incoming: Entry[] = []) {
  const picked = new Set(ids)
  if (picked.has(homeId)) return
  const payload = incoming.slice()
  const parents = new Map<string, Entry>()
  const following = new Map<string, string | undefined>()
  // A move can be a no-op only when it extracts one continuous run.
  // Save both ends while visiting it so a hover in that gap is O(1).
  let origin: { parent: string; before?: string } | null | undefined = incoming.length ? null : undefined
  function detach(items: Entry[], parent: string): Entry[] {
    let out: Entry[] | undefined
    for (let i = 0; i < items.length; i++) {
      const n = items[i]
      if (picked.has(n.id)) {
        payload.push(n)
        out ??= items.slice(0, i)
        let j = i + 1
        while (j < items.length && picked.has(items[j].id)) payload.push(items[j++])
        origin = origin === undefined ? { parent, before: items[j]?.id } : null
        for (let k = i; k < j; k++) following.set(items[k].id, items[j]?.id)
        i = j - 1
        continue
      }
      if (!n.doc) parents.set(n.id, n)
      const children = n.children.length ? detach(n.children, n.id) : n.children
      if (children !== n.children) out ??= items.slice(0, i)
      out?.push(children === n.children ? n : { ...n, children })
    }
    return out ?? items
  }
  const rest = detach(tree, '')
  if (!payload.length) return
  const files = payload.some((n) => n.doc)
  const roots = new Set(payload.map((n) => n.id))
  function successor(before?: string) {
    return before && following.has(before) ? following.get(before) : before
  }
  function atOrigin(parent: string, before?: string) {
    return origin?.parent === parent && origin.before === successor(before)
  }
  function project(parent: string, before?: string) {
    if (before === homeId || (!parent && files) || (parent && !parents.has(parent))) return null
    before = successor(before)
    function insert(items: Entry[], id: string): Entry[] | null {
      if (id === parent) {
        const at = before ? items.findIndex((n) => n.id === before) : items.length
        if (at < 0) return null
        return [...items.slice(0, at), ...payload, ...items.slice(at)]
      }
      for (let i = 0; i < items.length; i++) {
        const n = items[i]
        if (n.doc || (!n.children.length && n.id !== parent)) continue
        const children = insert(n.children, n.id)
        if (children) {
          const out = items.slice()
          out[i] = { ...n, fold: false, children }
          return out
        }
      }
      return null
    }
    return insert(rest, '')
  }
  return { project, roots, parents, files, atOrigin }
}
export function move(tree: Entry[], ids: string[], parent: string, before?: string) {
  return prepareMove(tree, ids)?.project(parent, before) ?? null
}
export const base = (s: string) => s.split(/[\\/]/).pop() || ''
export const dir = (s: string) =>
  s.slice(0, Math.max(s.lastIndexOf('\\'), s.lastIndexOf('/')) + 1).replace(/(?<!:)\\$/, '')
export const stem = (s: string) => base(s).replace(/\.[^.]+$/, '')
// The library can contain empty folders long before Windows sees a file in
// them. Use the same component rules for local names and incoming paths.
export function nameIssue(name: string, max = 255) {
  const bad = /[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]|\.$/.exec(name)
  if (bad)
    return {
      start: bad.index,
      end: bad.index + 1,
      reason:
        bad[0] === '.'
          ? '末尾不能用英文句点'
          : /[<>:"/\\|?*]/.test(bad[0])
            ? '请替换「' + bad[0] + '」'
            : '请去除控制字符',
    }
  const device = /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)/i.exec(name)
  if (device) return { start: 0, end: device[1].length, reason: '请避开 Windows 保留名称' }
  if (name.length > max) {
    const start = /[\uDC00-\uDFFF]/.test(name[max]) ? max - 1 : max
    return { start, end: name.length, reason: '名称过长，请缩短' }
  }
}
export const key = (s: string) => s.replaceAll('/', '\\').toLowerCase()
export const markdown = (s: string) => /\.(md|markdown|mdown|mdx|mkd)$/i.test(s)
export function image(s: string) {
  if (/^data:image\//i.test(s)) return true
  const path = /^https?:/i.test(s) ? s.split(/[?#]/, 1)[0] : s
  return /\.(png|svg|jpg|jpeg|gif|bmp|webp|ico|avif|jfif)$/i.test(path)
}
export const web = (s: string) => /^(https?:|mailto:|data:image\/)/i.test(s)
export function decode(s: string) {
  try {
    return decodeURIComponent(s)
  } catch {
    return s
  }
}
// A UNC share is a volume root, just like a drive letter. Relative links
// cannot climb above it or cross to a different share via "..".
function volume(path: string) {
  return path.match(/^(?:[a-z]:|\\\\[^\\]+\\[^\\]+)/i)?.[0] ?? ''
}
export function resolve(src: string, folder: string) {
  if (web(src)) return src
  const s = decode(src)
    .replace(/^file:\/+([A-Z]:)/i, '$1')
    .replaceAll('/', '\\')
  const parent = folder.replaceAll('/', '\\')
  const path =
    /^[a-z]:\\/i.test(s) || s.startsWith('\\\\')
      ? s
      : s.startsWith('\\')
        ? volume(parent) + s
        : parent + '\\' + s
  const root = volume(path)
  const out: string[] = []
  for (const x of path.slice(root.length).split('\\')) {
    if (x === '..') out.pop()
    else if (x && x !== '.') out.push(x)
  }
  return (root ? root + '\\' : '') + out.join('\\')
}
export function relative(file: string, folder: string) {
  const from = folder.replaceAll('/', '\\'),
    to = file.replaceAll('/', '\\')
  if (!folder || key(volume(to)) !== key(volume(from))) return file.replaceAll('\\', '/')
  const a = from.split('\\').filter(Boolean),
    b = to.split('\\').filter(Boolean)
  while (a.length && b.length && key(a[0]) === key(b[0])) {
    a.shift()
    b.shift()
  }
  return [...a.map(() => '..'), ...b].join('/')
}
export const imgUrl = (src: string) => (web(src) ? src : 'https://img.junmd.test/?' + encodeURIComponent(src))
export function anchor(n: Mark, text: string, at: number) {
  n.at = at
  n.before = text.slice(Math.max(0, at - 40), at)
  n.after = text.slice(at + n.quote.length, at + n.quote.length + 40)
}
export function locate(n: Mark, text: string) {
  if (!n.quote) return -1
  // Partial workspace records can lack one or both context strings.
  // In that case require a unique best match, even at the recorded offset.
  const before = n.before ?? '',
    after = n.after ?? ''
  if (
    n.before != null &&
    n.after != null &&
    n.at >= 0 &&
    text.slice(n.at, n.at + n.quote.length) === n.quote &&
    text.slice(Math.max(0, n.at - n.before.length), n.at) === n.before &&
    text.slice(n.at + n.quote.length, n.at + n.quote.length + n.after.length) === n.after
  )
    return n.at
  let best = -1,
    result = -1
  for (let i = text.indexOf(n.quote); i >= 0; i = text.indexOf(n.quote, i + 1)) {
    let l = 0,
      r = 0
    while (l < before.length && text[i - l - 1] === before.at(-1 - l)) l++
    while (r < after.length && text[i + n.quote.length + r] === after[r]) r++
    const score = l + r
    if (score > best) {
      best = score
      result = i
    } else if (score === best) result = -1
  }
  return result
}
export const tags = (s: string) =>
  Array.from(
    new Set(
      s
        .split(/[,，\r\n]+/)
        .map((t) => t.trim().replace(/^#+\s*/, ''))
        .filter(Boolean),
    ),
  )
