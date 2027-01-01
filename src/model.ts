export type Mode = 'read' | 'edit' | 'raw'
export type DocKind = 'md' | 'pdf' | 'html'
export type Side = 'left' | 'right'
export type BrowserState = { url: string; title?: string; zoom?: number }
export type Mark = {
  id: string
  quote: string
  at: number
  before: string
  after: string
  page?: number
  repeat?: { copies: number; index: number; shared: number }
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
  imported?: { from: string; images?: Record<string, string> }
  cloud?: import('./cloudVersions').Binding
  tags: string[]
  notes: Mark[]
  assets: Asset[]
  codeZoom?: Record<number, number>
  codeSize?: Record<number, CodeSize>
  formulaZoom?: Record<number, number>
  pdfZoom?: number | 'auto' | 'width' | 'page'
  pdfRotation?: number
  htmlZoom?: number
  htmlEyeCare?: boolean
}
export type Entry = {
  id: string
  name: string
  doc?: string
  children: Entry[]
  cloudFolder?: true
  fold?: boolean
}
// Keep record order and the v1 disk format. Only split a unique, complete
// JSON member. A duplicate in legacy metadata must force a full snapshot.
export function libraryParts(library: string, doc: string, record: string) {
  const key = JSON.stringify(doc) + ':'
  const member = key + record
  const at = library.indexOf(member)
  if (at < 0 || library.indexOf(member, at + 1) >= 0) return
  // The remainder of the session follows as members of this same object.
  return { before: library.slice(0, at + key.length), after: library.slice(at + member.length, -1) + ',' }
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
  browser?: BrowserState
  browserFor?: string
  dock?: string
  dockOrder?: number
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
  font?: 'sans' | 'serif' | 'mono'
  size: number
  line: number
  width: number
  light: number
  picture: string
  opacity: number
  compareSource: boolean
  pairBrackets?: boolean
  pairMarkdown?: boolean
  doubleClickExit?: boolean
  pdfThemeMode?: 'original' | 'themed'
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
function restoredTags(value: unknown): string[] {
  if (Array.isArray(value)) return value.length ? value.filter((v) => typeof v === 'string' && v) : value
  return typeof value === 'string' && value ? [value] : []
}
export function restoreRecord(record: Meta) {
  let migrated = false
  record.tags = restoredTags(record.tags)
  // A broken optional attachment should not block unrelated drafts.
  if (!Array.isArray(record.assets)) record.assets = []
  else if (record.assets.length)
    record.assets = record.assets.filter((a) => typeof a?.path === 'string' && a.path)
  for (const note of (record.notes ??= [])) {
    note.tags = restoredTags(note.tags)
    note.memo ??= ''
    // Older standalone memos used a dotted underline. Preserve the anchor
    // and private contents under the solid pen.
    if (note.kind !== 'highlight' && note.kind !== 'pen') {
      note.kind = 'pen'
      migrated = true
    }
  }
  if (!record.codeSize) return migrated
  // Discard 1.5.13's stored minimum height, including space gained by
  // scrolling while dragging. Preserve valid widths and neighbouring blocks.
  const sizes: Record<string, CodeSize> = record.codeSize
  if (typeof sizes !== 'object' || Array.isArray(sizes)) {
    delete record.codeSize
    return true
  }
  for (const [key, size] of Object.entries(sizes)) {
    if (
      !Number.isSafeInteger(Number(key)) ||
      Number(key) < 0 ||
      !size ||
      !Number.isFinite(size.width) ||
      size.width <= 0
    ) {
      delete sizes[key]
      migrated = true
    } else if ('height' in size || !Number.isFinite(size.leading) || size.leading <= 0) {
      sizes[key] = { width: size.width, leading: 1.7 }
      migrated = true
    }
  }
  return migrated
}
// Only restore fields belonging to a view. Restoring history via
// Object.assign must never change a pane's identity or its other entries.
export function restorePane(p: Pane, records: Record<string, Meta>) {
  const usable = (v: View) => typeof v?.doc === 'string' && (!v.doc || Object.hasOwn(records, v.doc))
  function restore({ doc, mode, spot: at, fold }: View): View {
    return {
      doc,
      mode: mode === 'raw' || mode === 'edit' ? mode : 'read',
      spot: at && [at.offset, at.y, at.dy, at.ratio].every(Number.isFinite) ? at : spot(),
      fold: Array.isArray(fold) ? fold.filter((n) => Number.isSafeInteger(n) && n >= 0) : [],
    }
  }
  const history = (rows: View[]) => (Array.isArray(rows) ? rows.filter(usable).map(restore) : [])
  p.past = history(p.past)
  p.future = history(p.future)
  if (!p.memory || typeof p.memory !== 'object' || Array.isArray(p.memory)) p.memory = {}
  for (const [id, v] of Object.entries(p.memory)) {
    if (id && usable(v) && v.doc === id) p.memory[id] = restore(v)
    else delete p.memory[id]
  }
  if (!usable(p)) p.doc = ''
  if (p.browser) {
    const rawUrl = typeof p.browser.url === 'string' ? p.browser.url : ''
    const safeUrl = !rawUrl || /^(https?:\/\/|about:blank$)/i.test(rawUrl) ? rawUrl : ''
    p.browser = {
      url: safeUrl,
      title: typeof p.browser.title === 'string' ? p.browser.title : '',
      zoom: Number.isFinite(p.browser.zoom) ? p.browser.zoom : undefined,
    }
    p.doc = ''
  }
  Object.assign(p, restore(p))
  p.mode = 'read'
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
  slot?: string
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
    const slot = documentSlot(m.path)
    const dest = [root, ...folders, ...(slot ? [slot] : []), base(m.path)].join('\\')
    if (key(dest) !== key(m.path)) moves.push({ id, path: m.path, dest, folders, ...(slot && { slot }) })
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
export const documentSlot = (path: string) => /^doc-[a-f0-9]{32}$/.exec(base(dir(path)))?.[0]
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
  const device = windowsDeviceName.exec(name)
  if (device) return { start: 0, end: device[1].length, reason: '请避开 Windows 保留名称' }
  if (name.length > max) {
    const start = /[\uDC00-\uDFFF]/.test(name[max]) ? max - 1 : max
    return { start, end: name.length, reason: '名称过长，请缩短' }
  }
}
export const windowsDeviceName = /^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)/i
export const key = (s: string) => s.replaceAll('/', '\\').toLowerCase()
export const markdown = (s: string) => /\.(md|markdown|mdown|mdx|mkd)$/i.test(s)
export const pdf = (s: string) => /\.pdf$/i.test(s)
export const html = (s: string) => /\.html?$/i.test(s)
export const docKind = (s: string): DocKind => (pdf(s) ? 'pdf' : html(s) ? 'html' : 'md')
export const supported = (s: string) => markdown(s) || pdf(s) || html(s)
export const readOnlyPath = (s: string) => pdf(s) || html(s)
export const readOnly = (m?: Pick<Meta, 'path'>) => !!m?.path && readOnlyPath(m.path)
export function image(s: string) {
  if (/^data:image\//i.test(s)) return true
  const path = /^https?:/i.test(s) ? s.split(/[?#]/, 1)[0] : s
  return /\.(png|svg|jpg|jpeg|gif|bmp|webp|ico|avif|jfif)$/i.test(path)
}
export function webpage(value: string) {
  if (!/^https?:\/\//i.test(value) || !URL.canParse(value)) return false
  return !/(^|\.)junmd\.test\.?$/i.test(new URL(value).hostname)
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

export const tags = (s: string) =>
  Array.from(
    new Set(
      s
        .split(/[,，\r\n]+/)
        .map((t) => t.trim().replace(/^#+\s*/, ''))
        .filter(Boolean),
    ),
  )
