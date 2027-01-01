import { clearBrowserRuntime } from './browserPane'
import { useRef, useSyncExternalStore } from 'react'
import { choose, host, messages } from './bridge'
import { copyImport } from './importCopies'
import { afterRefresh, copySources, prepareImages, relocateImages, type HeldImages } from './attachments'
import { cloud, cloudChanged, removedLocally, sync } from './cloud'
import { markStudyDirty, rememberReading, studyChanged } from './cloudSession'
import { repairNotes } from './noteData'
import { editPassages, noteHistory, passages, type NoteHistory } from './noteAnchors'
import type { ListExit } from './writing'
import { createPaneHistory } from './storeHistory'
import { createStoreUpdates } from './storeUpdates'
import { clearPdfTextCache } from './pdfEngine'
import {
  changedRange,
  safePatchRange,
  displacement,
  extendUndo,
  remapEndings,
  restoreEndings,
  reverseSpans,
  textBudget,
  type Span,
} from './textEdits'
import { versionDiff } from './versionDiff'
import type { LucideIcon } from 'lucide-react'
import {
  type Asset,
  base,
  cut,
  defaults,
  dir,
  documentFolders,
  documentSlot,
  docKind,
  type DocKind,
  Entry,
  flatten,
  withHome,
  homeId,
  key,
  Layout,
  libraryParts,
  Meta,
  Mode,
  originalMoves,
  Pane,
  pane,
  panes,
  Prefs,
  prune,
  readOnly,
  resolve,
  restorePane,
  restoreRecord,
  spot,
  stem,
  supported,
  uid,
  View,
} from './model'
import { type Move, movedOffset, moveSpans, reverseMove } from './mediaMove'
import { tourPlan, type Step } from './tourSteps'
export type FileData = {
  text: string
  encoding: string
  hash: string
  stamp?: string
  kind?: DocKind
  size?: number
  url?: string
  token?: string
  channel?: string
}
type Revision = { text: string; endings?: string[] }
export type Snapshot = {
  notes?: NoteHistory
  spans?: Span[]
  paragraphBreak?: number
  text: string
  caret: number
  end?: number
  backward?: boolean
  afterBlock?: boolean
  exit?: ListExit
  move?: Move
  // null means the disk changed just the separators. Remap this edit
  // against the new ones lazily, on undo or redo.
  endings?: string[] | null
}
type Typing = { owner: object; kind: string; start: number; end: number }
export type Doc = FileData & {
  review?: { cursor?: DraftCursor; focus?: boolean }
  paragraphBreak?: number
  exit?: ListExit
  id: string
  kind: DocKind
  eol: string
  endings?: string[]
  clean: Revision | null
  writing?: Revision
  error: string
  copyError?: string
  saveBackup?: string
  heldImages?: HeldImages
  readError?: string
  missing: boolean
  busy: boolean
  undo: Snapshot[]
  redo: Snapshot[]
  changed: number
  last?: Typing & { time: number }
  editTrail?: { prev: string; next: string; from: number; to: number; end: number }[]
}
type Session = {
  version: number
  backupImports?: boolean
  screenshots?: string
  feed?: string
  localUpdates?: boolean
  skippedVersion?: string
  remindVersion?: string
  remindAt?: number
  autoCheck?: boolean
  cloudPaused?: boolean
  cloudWriters?: Record<string, string[]>
  cloudRemoved?: Record<string, Record<string, number>>
  cloudTraffic?: Record<string, import('./cloudTraffic').Traffic>
  cloudOptions?: Record<string, import('./cloudReading').Options>
  records: Record<string, Meta>
  tree: Entry[]
  layout: Layout
  active: string
  library: boolean
  side: 'left' | 'right'
  outer: boolean
  dock?: string
  dockOrder?: number
  width: number
  prefs: Prefs
  shortcuts?: import('./shortcuts').Overrides
  browserHistory?: { url: string; title: string; time: number }[]
  recent?: string[]
  dir: string
  started: boolean
}
type DraftCursor = {
  pane?: string
  mode: 'raw' | 'edit'
  at: number
  end: number
  backward?: boolean
  outside?: boolean
  afterBlock?: boolean
}
type Draft = FileData & {
  eol: string
  endings?: string[]
  pendingCopy?: true
  heldImages?: HeldImages
  cursor?: DraftCursor
}
type Question = {
  title: string
  message?: string
  initial?: string
  options?: string[]
  danger?: boolean
  answer: (r: string | null) => void
}
type MenuItem = [string, () => unknown, string?, (() => boolean)?, LucideIcon?, boolean?] | null
export type Jump = {
  focus?: boolean
  remember?: boolean
  offset?: number
  word?: string
  heading?: string
  note?: string
  caret?: number
  select?: number
}
export type Actions = {
  capture: () => void
  flushScroll?: () => void
  draftCursor: () => DraftCursor | undefined
  resumeEditor: () => void
  toggleOutline: (keyboard: boolean) => void
  composing: () => boolean
  holdTable: (at: number) => (() => void) | undefined
  beforeRefresh: (spans: Span[], next: string, move?: Move, projected?: boolean) => boolean
  commitTags: () => void
  closeNote: () => boolean
  jump: (j: Jump) => void
  find: (replace?: boolean, origin?: 'menu') => void
  dismissFind: () => void
  finish: (switchingToRead?: boolean) => void
  insert: (s: Pasted, target: Insertion) => void
  dropInsert?: (str: string, target: Insertion) => void
}
const first = pane()
export const s: Session = {
  version: 1,
  records: {},
  tree: withHome([]),
  layout: { pane: first },
  active: first.id,
  library: true,
  side: 'left',
  outer: true,
  width: 242,
  prefs: { ...defaults },
  dir: '',
  started: false,
}
export const ui = {
  loaded: false,
  version: '',
  previousVersion: null as string | null,
  tour: null as null | { plan: Step[]; replay: boolean },
  author: '',
  appIcon: '',
  iconUnreadable: false,
  source: '',
  update: null as null | {
    version: string
    target: string
    notes?: string
    official?: boolean
    canInstall?: boolean
  },
  updating: '',
  updateError: '',
  checkStatus: '',
  focus: false,
  toast: '',
  toasts: [] as { id: number; text: string; kind: 'info' | 'error'; action?: { label: string; run: () => void }; ms: number }[],
  selecting: false,
  selected: [] as string[],
  pendingTree: null as Entry[] | null,
  rename: '',
  prefs: false,
  settings: false,
  exportDoc: '',
  search: false,
  commandPalette: false,
  requestedTag: '',
  tagEditor: null as null | { id: string; note?: string },
  notes: false,
  menu: null as null | { x: number; y: number; items: MenuItem[]; anchor?: HTMLElement; field?: HTMLElement },
  question: null as null | Question,
  lightbox: null as null | { path: string; doc: string; markup: string },
  compare: '',
  deleting: [] as string[],
  previous: null as { tree: Entry[]; label: string } | null,
  recovery: [] as string[],
  maximizedPane: '',
}
export const docs: Record<string, Doc> = {}
export const actions: Record<string, Actions> = {}
export const meta = (id: string) => s.records[id]
let logicalPathTree: Entry[] | null = null
let logicalPathRev = -1
let logicalPathCache = new Map<string, string>()
export function logicalPath(id: string) {
  const m = meta(id)
  if (!m) return ''
  if (logicalPathTree !== s.tree || logicalPathRev !== treeRevision) {
    logicalPathTree = s.tree
    logicalPathRev = treeRevision
    logicalPathCache = new Map()
    const names = new Map<string, string>()
    for (const { node, parents } of flatten(s.tree)) {
      if (!node.doc) {
        names.set(node.id, node.name)
        continue
      }
      const folders = parents.map((pid) => names.get(pid)).filter(Boolean)
      const rec = meta(node.doc)
      if (rec) logicalPathCache.set(node.doc, [...folders, rec.name].join(' / '))
    }
  }
  return logicalPathCache.get(id) ?? m.name
}
export const active = () => panes(s.layout).find((p) => p.id === s.active) ?? panes(s.layout)[0]
// Keep library order, including children hidden by a fold. Selecting one
// row must not allocate parent paths for the entire library on every key.
export function list(ids?: ReadonlySet<string>) {
  const result: Entry[] = []
  function visit(entries: Entry[]) {
    for (const item of entries) {
      if (result.length === ids?.size) return
      if (!ids || ids.has(item.id)) result.push(item)
      if (item.children.length) visit(item.children)
    }
  }
  visit(s.tree)
  return result
}
export const get = (id: string): Entry | undefined => list(new Set([id]))[0]
// Resolve one path without expanding the entire library for each ancestor.
function findEntry(id: string, entries: Entry[], expand: boolean): Entry | undefined {
  for (const node of entries) {
    if (node.doc === id) return node
    if (node.children.length) {
      const found = findEntry(id, node.children, expand)
      if (found) {
        if (expand && node.fold) {
          node.fold = false
          treeRevision++
        }
        return found
      }
    }
  }
}
export const managed = (id: string) => findEntry(id, s.tree, false)
export const known = (file: string) => {
  const target = key(file)
  return Object.values(s.records).find((x) => x.path && key(x.path) === target)
}
export const folder = (id: string) => dir(meta(id)?.path || '') || drafts
export const internalFile = (path: string) => !!userData && key(path).startsWith(key(userData) + '\\')
export function pictureFile(src: string, id: string) {
  const origin = meta(id)?.imported
  if (origin && !/^(?:https?:|data:)/i.test(src)) {
    const original = resolve(src, dir(origin.from))
    const local = origin.images?.[key(original)]
    if (local) return resolve(local, folder(id))
    const prefix = dir(origin.from).replace(/\\$/, '') + '\\'
    if (key(original).startsWith(key(prefix)) && /^(?:file:|[a-z]:|[\\/])/i.test(src))
      return folder(id) + '\\' + original.slice(prefix.length)
  }
  return resolve(src, folder(id))
}
// Resolve links between separately managed documents without reviving a
// deleted download. An original location is an alias, never a write target.
export function linkedFile(src: string, id: string) {
  const m = meta(id)
  const local = resolve(src, folder(id))
  if (supported(local) && known(local)) return local
  const original = resolve(src, m?.imported ? dir(m.imported.from) : folder(id))
  if (!supported(original)) return pictureFile(src, id)
  const target = key(original)
  const match =
    known(original) ?? Object.values(s.records).find((x) => x.imported && key(x.imported.from) === target)
  return match?.path ?? original
}
let drafts = '',
  userData = '',
  version = 0,
  layoutVersion = 0,
  libraryVersion = 0,
  prefsVersion = 0,
  overlayVersion = 0,
  changes = 0,
  writeTimer = 0,
  writeDeadline = 0,
  toastTimer = 0
const docVersions = new Map<string, number>()
const paneVersions = new Map<string, number>()
const listeners = new Set<() => void>()
export const subscribe = (fn: () => void) => {
  listeners.add(fn)
  return () => {
    listeners.delete(fn)
  }
}
export const getGlobalVersion = () => version
export const getLayoutVersion = () => layoutVersion
export const getLibraryVersion = () => libraryVersion
export const getPrefsVersion = () => prefsVersion
export const getOverlayVersion = () => overlayVersion
export const getDocVersion = (id: string) => (id ? (docVersions.get(id) ?? 0) : 0)
export const getPaneVersion = (id: string) => (id ? (paneVersions.get(id) ?? 0) : 0)

function notify() {
  listeners.forEach((fn) => fn())
}

function shallowEqual(a: unknown, b: unknown): boolean {
  if (Object.is(a, b)) return true
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i++) if (!Object.is(a[i], b[i])) return false
    return true
  }
  if (a && b && typeof a === 'object' && typeof b === 'object') {
    const ka = Object.keys(a)
    const kb = Object.keys(b)
    if (ka.length !== kb.length) return false
    for (const k of ka) {
      if (!Object.is((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k])) return false
    }
    return true
  }
  return false
}

export function useStoreSelector<T>(select: () => T): T {
  const cache = useRef<{ value: T; has: boolean }>({ value: undefined as T, has: false })
  return useSyncExternalStore(subscribe, () => {
    const next = select()
    if (cache.current.has && shallowEqual(cache.current.value, next)) return cache.current.value
    cache.current.value = next
    cache.current.has = true
    return next
  })
}

let projectionTimer = 0
let projectionDoc = ''
export const projectionPending = () => !!projectionTimer
// Background progress has no effect on the editor. A pending render will
// include these labels after the burst without interrupting the next key.
export function emitStatus() {
  if (!projectionPending()) emitOverlay()
}
function clearProjectionTimer(docId?: string) {
  if (!projectionTimer) return
  if (docId !== undefined && projectionDoc && docId !== projectionDoc) return
  clearTimeout(projectionTimer)
  projectionTimer = 0
  projectionDoc = ''
}
export function flushPendingProjection() {
  if (!projectionTimer) return
  const id = projectionDoc
  clearProjectionTimer()
  if (id) emitDoc(id)
  else emit()
}
export function emit() {
  clearProjectionTimer()
  version++
  notify()
}
export function emitDoc(id: string) {
  if (!id) return emit()
  clearProjectionTimer(id)
  docVersions.set(id, (docVersions.get(id) ?? 0) + 1)
  notify()
}
export function emitPane(paneId: string, docId?: string) {
  if (docId) clearProjectionTimer(docId)
  if (paneId) paneVersions.set(paneId, (paneVersions.get(paneId) ?? 0) + 1)
  if (docId) docVersions.set(docId, (docVersions.get(docId) ?? 0) + 1)
  notify()
}
export function emitOverlay() {
  overlayVersion++
  notify()
}
export function openExport(id: string) {
  if (!docs[id] || docs[id].missing) return
  ui.exportDoc = id
  hide()
}
export function emitLibrary() {
  libraryVersion++
  notify()
}
export function emitLayout() {
  layoutVersion++
  libraryVersion++
  notify()
}
export function emitPrefs() {
  prefsVersion++
  notify()
}
let libraryRevision = 0
let draftRevision = 0
const sentDrafts = new Map<string, string>()
export let treeRevision = 0
let writtenLibrary: { revision: number; doc: string; record: string } | undefined
export function schedule(reason?: 'scroll' | Meta) {
  // Only the active record is compared on a scheduled write. Editing a
  // background document, or changing the tree, invalidates the whole copy.
  if (!reason || (reason !== 'scroll' && reason !== meta(active().doc))) libraryRevision++
  // Continuous typing or scrolling must not postpone recovery indefinitely.
  const write = () => persist(true).catch(warn)
  writeDeadline ||= window.setTimeout(write, 5000)
  clearTimeout(writeTimer)
  writeTimer = window.setTimeout(write, 380)
}
// Pass a record only when the change is confined to it and the session.
export function change(edited?: Meta) {
  if (!edited) treeRevision++
  else markStudyDirty(edited.id)
  changes++
  if (edited) emitDoc(edited.id)
  else emit()
  schedule(edited)
}
export function emitTreeChange() {
  treeRevision++
  changes++
  emitLibrary()
  schedule()
}
let nextToastId = 1
const toastTimers = new Map<number, number>()
export function dismissToast(id: number) {
  const timer = toastTimers.get(id)
  if (timer) clearTimeout(timer)
  toastTimers.delete(id)
  ui.toasts = ui.toasts.filter((item) => item.id !== id)
  ui.toast = ui.toasts.at(-1)?.text ?? ''
  emitOverlay()
}
export function pauseToast(id: number, paused: boolean) {
  const timer = toastTimers.get(id)
  if (timer) {
    clearTimeout(timer)
    toastTimers.delete(id)
  }
  if (!paused) {
    const item = ui.toasts.find((x) => x.id === id)
    if (item) {
      toastTimers.set(id, window.setTimeout(() => dismissToast(id), Math.min(item.ms, 2200)))
    }
  }
}
export function toast(
  t: string,
  opts?: { kind?: 'info' | 'error'; action?: { label: string; run: () => void }; ms?: number },
) {
  clearTimeout(toastTimer)
  if (!t) {
    for (const timer of toastTimers.values()) clearTimeout(timer)
    toastTimers.clear()
    ui.toasts = []
    ui.toast = ''
    emitOverlay()
    return
  }
  const id = nextToastId++
  const kind = opts?.kind ?? 'info'
  const ms = opts?.ms ?? (kind === 'error' ? 6000 : 3800)
  const next = [...ui.toasts.filter((x) => x.text !== t), { id, text: t, kind, action: opts?.action, ms }]
  while (next.length > 3) {
    const dropped = next.shift()!
    const dt = toastTimers.get(dropped.id)
    if (dt) clearTimeout(dt)
    toastTimers.delete(dropped.id)
  }
  ui.toasts = next
  ui.toast = t
  emitOverlay()
  toastTimers.set(
    id,
    window.setTimeout(() => dismissToast(id), ms),
  )
}
export function warn(e: unknown) {
  toast(e instanceof Error ? e.message : String(e), { kind: 'error' })
}
export function retainedBackup(path: string) {
  toast('已写入新版本，旧备份暂留在同一文件夹 · ' + base(path))
}
export function menu(x: number, y: number, items: MenuItem[], anchor?: HTMLElement) {
  const visible: MenuItem[] = []
  for (const item of items) if (item || visible.at(-1)) visible.push(item)
  if (visible.at(-1) === null) visible.pop()
  ui.menu =
    visible.length && !(anchor && anchor === ui.menu?.anchor) ? { x, y, items: visible, anchor } : null
  emitOverlay()
}
export function ask(title: string, message = '', initial?: string, options?: string[], danger = false) {
  return new Promise<string | null>((resolve) => {
    ui.question?.answer(null)
    ui.question = {
      title,
      message,
      initial,
      options,
      danger,
      answer: (v) => {
        ui.question = null
        emitOverlay()
        resolve(v)
      },
    }
    emitOverlay()
  })
}
const pending: Record<string, Draft> = {}
export const recoveryDraft = (id: string): Readonly<Draft> => pending[id]
export const dirty = (d: Doc) =>
  !!d && d.kind === 'md' && (d.text !== d.clean?.text || (!meta(d.id).path && !!d.text))
// Keep untouched recovery drafts in workspace snapshots. Only an edit or
// an explicit save should let them replace the source file.
const needsWrite = (d: Doc) => dirty(d) && !d.review
const writePending = () => Object.values(docs).some((d) => d.busy || needsWrite(d))
export async function persist(scheduled = false): Promise<void> {
  clearTimeout(writeTimer)
  clearTimeout(writeDeadline)
  writeDeadline = 0
  if (!ui.loaded) return
  try {
    studyChanged()
  } catch (e) {
    cloud.error = (e as Error).message
  }
  const unsaved = { ...pending }
  const current = active()
  function checkpoint(d: Doc) {
    if (d.review?.focus) return d.review.cursor
    const owner =
      current.doc === d.id && current.mode !== 'read'
        ? current
        : panes(s.layout).find((p) => p.doc === d.id && p.mode !== 'read')
    const cursor = owner && actions[owner.id]?.draftCursor()
    if (cursor && owner && !('pane' in s.layout)) cursor.pane = owner.id
    return cursor ?? d.review?.cursor
  }
  for (const d of Object.values(docs))
    // Undo can return to clean while an older snapshot is about to replace it on disk.
    // On restart boot() deduplicates the draft against the actual file.
    if ((dirty(d) || d.busy) && !pending[d.id])
      unsaved[d.id] = {
        text: d.text,
        encoding: d.encoding,
        hash: d.hash,
        eol: d.eol,
        endings: d.endings,
        pendingCopy: meta(d.id).path && (d.copyError || changingPath.has(d.id)) ? true : undefined,
        heldImages: d.heldImages,
        cursor: checkpoint(d),
      }
  // Send all drafts every time. Close, sync and path changes always send
  // a complete workspace, independent of the last acknowledged write.
  const doc = current.doc
  if (!scheduled || changingPath.size || ui.recovery.length || !Object.hasOwn(s.records, doc)) {
    libraryRevision++
    const seed: Record<string, string> = {}
    for (const [k, v] of Object.entries(unsaved)) seed[k] = v.text
    const nextDraftRev = ++draftRevision
    sentDrafts.clear()
    for (const [k, v] of Object.entries(seed)) sentDrafts.set(k, v)
    await host('state', {
      json: JSON.stringify({ ...s, unsaved }),
      draftSeed: seed,
      draftRevision: nextDraftRev,
    })
    return
  }
  const { records, tree, ...session } = s
  // Typing can move notes and per-block display settings. Compare after
  // the debounce, with the same JSON representation as the stored copy.
  const record = JSON.stringify(records[doc])
  const previous =
    writtenLibrary?.revision === libraryRevision && writtenLibrary.doc === doc ? writtenLibrary : undefined
  const parts = previous ? undefined : libraryParts(JSON.stringify({ records, tree }), doc, record)
  if (!previous && !parts) return persist()
  const same = previous?.record === record
  const revision = same ? libraryRevision : ++libraryRevision
  const nextDraftRev = draftRevision + 1
  const nextSentDrafts = new Map<string, string>()
  const draftOps: {
    id: string
    kind: 'same' | 'patch' | 'full'
    from?: number
    to?: number
    text?: string
    meta: string
  }[] = []
  for (const [id, entry] of Object.entries(unsaved)) {
    const { text, ...rest } = entry
    nextSentDrafts.set(id, text)
    const metaJson = JSON.stringify(rest)
    const prior = sentDrafts.get(id)
    if (prior === text) {
      draftOps.push({ id, kind: 'same', meta: metaJson })
    } else if (prior !== undefined) {
      const [from, to] = safePatchRange(prior, text)
      const inserted = text.slice(from, to + text.length - prior.length)
      if (inserted.length < 4096) {
        draftOps.push({ id, kind: 'patch', from, to, text: inserted, meta: metaJson })
      } else {
        draftOps.push({ id, kind: 'full', text, meta: metaJson })
      }
    } else {
      draftOps.push({ id, kind: 'full', text, meta: metaJson })
    }
  }
  const prevDraftRev = draftRevision
  // Advance optimistically before awaiting so rapid overlapping writes
  // stay pipelined with strictly increasing revisions.
  draftRevision = nextDraftRev
  sentDrafts.clear()
  for (const [id, text] of nextSentDrafts) sentDrafts.set(id, text)
  const written = await host<boolean>('state', {
    revision,
    prior: previous?.revision,
    ...parts,
    record: same ? undefined : record,
    priorDraft: prevDraftRev,
    draftRevision: nextDraftRev,
    draftOps,
    json: JSON.stringify(session).slice(1),
  })
  if (!written) {
    if (draftRevision === nextDraftRev) {
      sentDrafts.clear()
      writtenLibrary = undefined
    }
    return persist()
  }
  if (revision === libraryRevision) writtenLibrary = { revision, doc, record }
}
export const capture = () => Object.values(actions).forEach((a) => a.capture())
export function select(p: Pane) {
  if (s.active !== p.id) {
    actions[s.active]?.capture()
    actions[s.active]?.finish()
    s.active = p.id
    rememberReading(p)
    ui.selected = []
    followLibrary(p.doc)
    changes++
    emitLayout()
    schedule()
  }
}
function dismissPanels() {
  ui.search = false
  ui.notes = false
  ui.prefs = false
  ui.menu = null
}
export function hide() {
  dismissPanels()
  emitOverlay()
}
export function record(path = '') {
  const match = path && known(path)
  return match || newRecord(path)
}
function newRecord(path: string, id = uid()) {
  return (s.records[id] = {
    id,
    path,
    name: base(path) || '未命名文档',
    ...(internalFile(path) && documentSlot(path) && { userFile: true }),
    tags: [],
    notes: [],
    assets: [],
  } as Meta)
}
function sourceIndex() {
  const index = new Map<string, Meta>()
  for (const m of Object.values(s.records)) {
    if (m.imported && !index.has(key(m.imported.from))) index.set(key(m.imported.from), m)
    if (m.path) index.set(key(m.path), m)
  }
  return index
}
function category(parent = s.tree[0]) {
  const row = flatten(s.tree).find(({ node }) => node.id === parent.id)
  if (!row || row.node.doc) throw Error('目标分类已变化，请重新操作')
  return [...row.parents.map((id) => get(id)!.name), row.node.name]
}
const importing = new Map<string, Promise<Meta>>()
let converting = false
function adoptCopy(m: Meta, copy: Awaited<ReturnType<typeof copyImport>>) {
  m.path = copy.path
  m.imported = copy.imported
  m.userFile = true
  relocateImages(m)
  if (copy.missing) toast(m.name + ' 有 ' + copy.missing + ' 个本地资源未找到，请核对原目录')
}
// Shell, Open, links and both drop destinations share this boundary. A
// failed copy must never enroll the original as a silent fallback.
export async function importDocuments(paths: string[], parent = s.tree[0]) {
  const files = new Map(paths.filter(supported).map((path) => [key(path), path]))
  if (!files.size) {
    toast('请打开 Markdown、PDF 或 HTML 文件')
    return []
  }
  const existing = sourceIndex()
  const backup = s.backupImports
  let chain = Promise.resolve()
  const result = await Promise.all(
    Array.from(files, async ([k, path]) => {
      try {
        const prior = existing.get(k)
        if (prior) return prior
        if (importing.has(k)) return await importing.get(k)!
        if (!backup || internalFile(path)) return newRecord(path)
        const task = chain
          .then(() => copyImport(path, category(parent)))
          .then((copy) => {
            const m = newRecord(copy.path)
            adoptCopy(m, copy)
            return m
          })
          .finally(() => importing.delete(k))
        chain = task.then(
          () => {},
          () => {},
        )
        importing.set(k, task)
        return await task
      } catch (e) {
        toast(base(path) + ' 未导入 · ' + (e as Error).message)
      }
    }),
  )
  return [...new Set(result.filter((m): m is Meta => !!m))]
}
export function normalize(f: FileData) {
  const eol = f.text.match(/\r\n|\r|\n/)?.[0] || '\r\n'
  const mixed = eol === '\n' ? /\r/ : eol === '\r' ? /\n/ : /\r(?!\n)|(?<!\r)\n/
  const endings = mixed.test(f.text) ? f.text.match(/\r\n?|\n/g)! : undefined
  return { ...f, eol, endings, text: f.text.replace(/\r\n?/g, '\n') }
}
function hydrate(id: string, f: FileData) {
  const kind = f.kind ?? (meta(id)?.path ? docKind(meta(id).path) : 'md')
  const data = kind === 'md' ? normalize(f) : { ...f, kind, eol: '\n', endings: undefined, text: '' }
  docs[id] = {
    ...data,
    id,
    kind,
    clean: data,
    error: '',
    busy: false,
    missing: false,
    undo: [],
    redo: [],
    changed: 0,
  }
  if (f.stamp) stamps.set(docs[id], f.stamp)
  return docs[id]
}
const reads = new Map<string, { path: string; task: Promise<void> }>()
function editing(d?: Doc) {
  return (
    !!d &&
    (d.busy ||
      dirty(d) ||
      inserting(d) ||
      panes(s.layout).some((p) => p.doc === d.id && actions[p.id]?.composing()))
  )
}
function viewsOf(id: string) {
  return panes(s.layout).filter((p) => p.doc === id)
}
export async function load(id: string, refresh = false) {
  if (renames.has(id)) await waitForPath(id)
  const m = meta(id)
  if (!m || (!refresh && docs[id] && !docs[id].missing)) return
  const { path } = m
  const underway = reads.get(id)
  if (underway && underway.path === path) return underway.task
  const previous = docs[id]
  const originalHash = previous?.hash
  const replaceable = () => previous?.hash === originalHash && !editing(previous)
  if (!replaceable()) return
  if (!path) {
    hydrate(id, { text: '', hash: '', encoding: 'utf-8' })
    return
  }
  const current = () =>
    reads.get(id)?.task === task &&
    meta(id) === m &&
    m.path === path &&
    docs[id] === previous &&
    replaceable()
  const task: Promise<void> = host<FileData>('read', { path }).then(
    (data) => {
      if (!current()) return
      if (!previous) hydrate(id, data)
      else reopen(previous, data)
    },
    (error) => {
      if (!current()) return
      if (previous && !previous.missing) {
        // A second Open request must not replace a good editor and its
        // undo stack with an error placeholder during a rename or lock.
        previous.readError = String(error)
        stamps.delete(previous)
        emit()
        return
      }
      const d = hydrate(id, { text: '', hash: '', encoding: 'utf-8' })
      d.error = String(error)
      d.missing = true
    },
  )
  reads.set(id, { path, task })
  try {
    await task
  } finally {
    if (reads.get(id)?.task === task) reads.delete(id)
  }
}
// Check each visible document once, even across splits. A slow network
// drive must not block other files or queue additional reads of this one.
const checking = new Set<string>()
const stamps = new WeakMap<Doc, string>()
const unavailableSince = new WeakMap<Doc, number>()
function readable(d: Doc) {
  unavailableSince.delete(d)
  if (d.readError) {
    delete d.readError
    emit()
  }
}
function reopen(d: Doc, data: FileData) {
  if (d.text && !data.text && viewsOf(d.id).length) {
    // A second Open can land in the middle of a truncate-and-rewrite.
    // Let the disk worker confirm that an empty file is stable.
    stamps.delete(d)
    return
  }
  if (d.hash !== data.hash || d.missing) applyRefresh(d, data)
  else readable(d)
}
type CheckResult = { unavailable: true } | { stamp: string; data: FileData | null } | null
function refreshVisible(verify = false) {
  if (document.hidden && !verify) return
  const targets: {
    id: string
    d: Doc
    m: Meta
    path: string
    hash: string
    stamp: string | undefined
    current: () => boolean
    failed: (reason: string) => void
  }[] = []
  for (const id of new Set(panes(s.layout).map((p) => p.doc))) {
    const d = docs[id],
      m = meta(id),
      path = m?.path
    if (!d || !path || checking.has(id)) continue
    const hash = d.hash
    const current = () => docs[id] === d && m.path === path && d.hash === hash && !externalBlocked(m)
    if (!current()) continue
    function failed(reason: string) {
      if (!current() || d.missing || d.readError || !viewsOf(id).length) return
      const now = performance.now()
      const first = unavailableSince.get(d)
      if (first === undefined) {
        unavailableSince.set(d, now)
        stamps.delete(d)
      } else if (now - first >= 1500) {
        d.readError = reason
        emitDoc(id)
      }
    }
    checking.add(id)
    targets.push({ id, d, m, path, hash, stamp: stamps.get(d) ?? (verify ? '' : undefined), current, failed })
  }
  if (!targets.length) return
  const applyOne = (t: (typeof targets)[number], result: CheckResult) => {
    if (!t.current()) return
    if (result && 'unavailable' in result) return t.failed('未能访问原文件，请检查路径和访问权限')
    if (!result) {
      unavailableSince.delete(t.d)
      return
    }
    if (!viewsOf(t.id).length) return
    if (result.data) applyRefresh(t.d, result.data)
    else readable(t.d)
    stamps.set(t.d, result.stamp)
  }
  if (targets.length === 1) {
    const t = targets[0]
    host<CheckResult>('refresh', { path: t.path, hash: t.hash, stamp: t.stamp })
      .then(
        (res) => applyOne(t, res),
        (e) => t.failed(String(e)),
      )
      .finally(() => checking.delete(t.id))
    return
  }
  host<{ id: string; result?: CheckResult; error?: string }[]>('refreshBatch', {
    items: targets.map((t) => ({ id: t.id, path: t.path, hash: t.hash, stamp: t.stamp })),
  })
    .then(
      (rows) => {
        const byId = new Map(rows.map((r) => [r.id, r]))
        for (const t of targets) {
          const row = byId.get(t.id)
          if (!row) continue
          if (row.error) t.failed(row.error)
          else applyOne(t, row.result ?? null)
        }
      },
      (e) => {
        for (const t of targets) t.failed(String(e))
      },
    )
    .finally(() => {
      for (const t of targets) checking.delete(t.id)
    })
}
function applyRefresh(d: Doc, data: FileData) {
  delete d.readError
  unavailableSince.delete(d)
  stamps.delete(d)
  if (d.kind !== 'md') {
    const versionedUrl =
      data.url && data.hash
        ? data.url + (data.url.includes('?') ? '&' : '?') + 'v=' + data.hash.slice(0, 12)
        : data.url
    Object.assign(d, {
      hash: data.hash,
      encoding: data.encoding,
      size: data.size,
      url: versionedUrl,
      token: data.token,
      channel: data.channel,
      clean: { text: '', endings: undefined },
      missing: false,
      changed: 0,
      error: '',
    })
    change()
    return
  }
  const disk = normalize(data)
  if (d.heldImages) d.heldImages = afterRefresh(d.heldImages, disk.text)
  if (d.missing || disk.text === d.text) {
    // The empty placeholder for an unreadable document has never been
    // a disk version. An Undo to it would autosave an empty file.
    // A BOM or EOL-only change still determines the next save.
    cancelAutosave(d)
    if (
      disk.eol !== d.eol ||
      d.endings?.some((e, i) => e !== (disk.endings?.[i] ?? disk.eol)) ||
      (!d.endings && disk.endings)
    ) {
      for (const step of d.undo) step.endings = null
      for (const step of d.redo) step.endings = null
    }
    Object.assign(d, disk, { clean: disk, missing: false, changed: 0, error: '' })
    change()
    return
  }
  const spans = changedSpans(d.text, disk.text)
  edit(d, disk.text, { from: spans[0].from, spans, disk })
}

// A sync acknowledgement must not leave an old clean buffer waiting for the
// next external-file poll. Retain caret and undo just like a disk refresh.
export async function refreshSynced(m: Meta, expected: string) {
  const d = docs[m.id],
    path = m.path
  if (!d || d.hash === expected || externalBlocked(m)) return
  const before = d.hash
  const data = await host<FileData>('read', { path })
  if (data.hash !== expected) throw Error('本机内容又有变化，请重新同步')
  if (m.path !== path || d !== docs[m.id] || before !== d.hash || externalBlocked(m)) return
  applyRefresh(d, data)
}
// Only adopt the exact version shown in Compare, after verifying it still exists.
export async function adoptDisk(d: Doc, shown: FileData) {
  const m = meta(d.id)
  const path = m.path,
    text = d.text
  const data = await host<FileData>('read', { path })
  if (
    docs[d.id] !== d ||
    m.path !== path ||
    d.busy ||
    inserting(d) ||
    d.text !== text ||
    data.hash !== shown.hash
  )
    return toast('版本已变化，请重新对比后再选择')
  applyRefresh(d, data)
}
export async function relink(id: string) {
  const m = meta(id),
    d = docs[id]
  if (!m) return
  const prior = m.path,
    hash = d?.hash
  try {
    const wantKind = prior ? docKind(prior) : undefined
    const [path] = await choose(false, false, dir(prior), wantKind)
    if (!path) return
    if (wantKind && docKind(path) !== wantKind)
      return toast(
        '请选择相同类型的文件（' +
          (wantKind === 'pdf' ? 'PDF' : wantKind === 'html' ? 'HTML' : 'Markdown') +
          '）',
      )
    const current = () => {
      const other = known(path)
      if (meta(id) === m && docs[id] === d && dirty(d)) toast('请先另存当前修改')
      else if (docs[id] !== d || m.path !== prior || d?.hash !== hash || externalBlocked(m))
        toast('文档已变化，请重新定位')
      else if (other && other !== m) toast('文件已关联其他条目')
      else return true
      return false
    }
    if (!current()) return
    const data = await host<FileData>('read', { path })
    if (!current()) return
    const samePath = key(path) === key(prior)
    if (!samePath) {
      delete m.userFile
      delete m.imported
      removedLocally(m)
      delete m.cloud
      m.path = path
      m.name = base(path)
      relocateImages(m)
    }
    if (d && samePath) reopen(d, data)
    else if (d && d.hash === data.hash) {
      if (!samePath && d.token && d.token !== data.token) {
        clearPdfTextCache(id)
        void host('docRelease', { token: d.token }).catch(() => {})
      }
      applyRefresh(d, data)
    } else {
      if (!samePath && d?.token && d.token !== data.token) {
        clearPdfTextCache(id)
        void host('docRelease', { token: d.token }).catch(() => {})
      }
      hydrate(id, data)
    }
    includeDocument(id)
    change()
  } catch (e) {
    warn(e)
  }
}
const timers = new WeakMap<Doc, number>()
function cancelAutosave(d: Doc) {
  clearTimeout(timers.get(d))
  timers.delete(d)
}
function scheduleAutosave(d: Doc, now: number) {
  if (d.error || d.copyError || !meta(d.id).path) return
  const wait = Math.min(2000, Math.max(0, 30000 - (now - d.changed)))
  timers.set(
    d,
    window.setTimeout(() => {
      timers.delete(d)
      if (docs[d.id] === d) save(d.id)
    }, wait),
  )
}
const ongoing = new Map<string, Promise<boolean>>()
const renames = new Map<string, Promise<void>>()
const changingPath = new Map<string, 'inserting' | 'writing'>()
export async function waitForPath(id: string) {
  while (renames.has(id) || changingPath.get(id) === 'writing') await (renames.get(id) ?? ongoing.get(id))
}
// The native PDF/HTML URL is bound to a physical path, even when bytes
// are identical. The hash-based external refresh cannot switch that URL.
async function rebindViewer(m: Meta) {
  const d = docs[m.id]
  if (!d || d.kind === 'md') return
  const token = d.token
  const path = m.path
  try {
    const data = await host<FileData>('read', { path })
    if (docs[m.id] === d && m.path === path) applyRefresh(d, data)
    if (token && token !== data.token) await host('docRelease', { token })
  } catch (e) {
    if (docs[m.id] === d && m.path === path) {
      d.missing = true
      d.error = String(e)
      emit()
    }
  }
}
export function useInternalCopy(id: string) {
  const m = meta(id),
    d = docs[id]
  if (!m?.path || internalFile(m.path) || renames.has(id)) return
  if (treeBusy() || closing || ui.updating) return
  if (
    cloud.busy ||
    reads.has(id) ||
    ongoing.has(id) ||
    ui.deleting.includes(id) ||
    pending[id] ||
    d?.review ||
    d?.copyError ||
    d?.missing ||
    inserting(d)
  )
    return toast('请先完成当前文档的操作，再变更来源')
  const path = m.path
  const folders = documentFolders(s.tree).get(id) ?? ['Home']
  converting = true
  const task = copyImport(path, folders, d?.hash, dirty(d) ? d.text : undefined)
    .then(async (copy) => {
      if (meta(id) !== m || path !== m.path) throw Error('文档已变化，请核对后重试')
      adoptCopy(m, copy)
      if (d) stamps.delete(d)
      await rebindViewer(m)
      change()
      await persist()
      if (!copy.missing) toast('已使用应用内副本，原文件保留在原处')
    })
    .catch((e) => {
      if (m.path === path && d && dirty(d)) {
        cancelAutosave(d)
        d.copyError = '变更来源失败，请核对后另存或保存原稿'
        change()
      }
      toast((m.path === path ? '未变更来源 · ' : '副本已创建，工作区保存失败 · ') + e.message)
    })
    .finally(() => {
      converting = false
      renames.delete(id)
    })
  renames.set(id, task)
  return task
}
export type Pasted = string | string[][] | { literal: string } | { link: string }
export type Insertion = {
  from: number
  to: number
  invalid?: boolean
  cell?: boolean
  container?: boolean
  afterBlock?: boolean
  edge?: 'before' | 'after'
}
const insertions = new WeakMap<Doc, Set<Insertion>>()
// Pending paste, drop or image download belongs to its document. Pairing anchors are tracked
// for offset updates too, but should never block a close or navigation.
const pendingInsertions = new Map<Insertion, Doc>()
const drained = new WeakMap<Doc, () => void>()
export function inserting(d: Doc) {
  for (const owner of pendingInsertions.values()) if (owner === d) return true
  return false
}
function waitForInsertion(p: Pane) {
  if (!inserting(docs[p.doc])) return false
  toast('正在插入内容或保存图片，请稍后再切换或关闭')
  return true
}
export function trackInsertion(d: Doc, target: Insertion, pending = true) {
  const set = insertions.get(d) ?? new Set<Insertion>()
  insertions.set(d, set)
  set.add(target)
  if (pending) pendingInsertions.set(target, d)
  return () => {
    set.delete(target)
    if (pending && pendingInsertions.delete(target) && drained.has(d) && !inserting(d)) {
      drained.get(d)!()
      drained.delete(d)
    }
  }
}

function changedSpans(before: string, after: string) {
  return versionDiff(before, after).changes.map(([a, b]) => ({ from: a.from, to: a.to, end: b.to }))
}
function shiftAnchors<T>(zoom: Record<number, T>, spans: Span[], move?: Move) {
  if (move)
    return Object.fromEntries(
      Object.entries(zoom).map(([key, value]) => [movedOffset(Number(key), move), value]),
    )
  // Follow untouched block starts across edits, including undo and paste above a fence.
  const next: Record<number, T> = {}
  for (const [anchor, scale] of Object.entries(zoom)) {
    const at = Number(anchor)
    const delta = displacement(spans, at)
    if (delta !== undefined) next[at + delta] = scale
  }
  return Object.keys(next).length ? next : undefined
}
type Change = {
  notes?: NoteHistory
  origin?: Pane
  spans?: Span[]
  projected?: boolean
  disk?: ReturnType<typeof normalize>
  paragraphBreak?: number
  from: number
  to?: number
  typing?: Typing
  history?: boolean
  undoCaret?: number
  undoEnd?: number
  undoBackward?: boolean
  undoAfterBlock?: boolean
  insertion?: Insertion
  endings?: Snapshot['endings']
  exit?: ListExit
  move?: Move
}
export function edit(d: Doc, text: string, op: Change) {
  if (!d || d.text === text) return
  const record = meta(d.id)
  const { from: caret, to, typing, history = true, undoCaret = caret, undoEnd, exit, move } = op
  let ranges = op.spans
  if (!ranges && move) ranges = moveSpans(move)
  if (!ranges && to !== undefined) ranges = [{ from: caret, to, end: to + text.length - d.text.length }]
  const now = Date.now()
  if (history) {
    const last = d.last
    if (
      !typing ||
      !last ||
      typing.owner !== last.owner ||
      typing.kind !== last.kind ||
      typing.start !== last.end ||
      now - last.time > 700 ||
      !d.undo.length
    ) {
      d.undo.push({
        notes: noteHistory(record?.notes),
        spans: reverseSpans(ranges),
        paragraphBreak: d.paragraphBreak,
        text: d.text,
        caret: undoCaret,
        end: undoEnd,
        backward: op.undoBackward,
        afterBlock: op.undoAfterBlock,
        exit: d.exit,
        move: move && reverseMove(move),
        endings: d.endings,
      })
      if (d.undo.length > Math.min(120, Math.max(4, Math.floor(textBudget / d.text.length)))) d.undo.shift()
    } else {
      const group = d.undo[d.undo.length - 1]
      group.spans = extendUndo(group.spans, ranges)
    }
    d.redo = []
  }
  const waiting = insertions.get(d)
  function spans() {
    if (ranges) return ranges
    const [a, b] = changedRange(d.text, text)
    return (ranges = [{ from: a, to: b, end: b + text.length - d.text.length }])
  }
  if (waiting?.size) {
    const changes = spans()
    const first = changes[0]
    for (const target of waiting) {
      if (target === op.insertion) continue
      // Queued pastes at the same selection follow each other. A generated
      // delimiter replaced by that paste loses its identity instead.
      if (
        op.insertion &&
        target.from === first.from &&
        target.to === first.to &&
        pendingInsertions.has(target)
      ) {
        target.from = target.to = first.end
        continue
      }
      const delta = displacement(changes, target.from, target.to)
      if (delta !== undefined) {
        target.from += delta
        target.to += delta
      } else target.invalid = true
    }
  }
  // The same visible text must recover the same line separators. A manual
  // Delete/Enter round trip can happen even while a save is in flight.
  const clean = text === d.clean?.text
  if (clean) d.endings = d.clean?.endings
  else if (text === d.writing?.text) d.endings = d.writing.endings
  else if (!history && op.endings !== null) d.endings = op.endings
  else if (d.endings && !op.disk) {
    const mapped = remapEndings(d.endings, d.eol, d.text, text, spans(), move)
    const previous = history && mapped !== d.endings && d.undo.at(-2)
    d.endings = previous && previous.endings !== null && previous.text === text ? previous.endings : mapped
  }
  if (record?.codeZoom) record.codeZoom = shiftAnchors(record.codeZoom, spans(), move)
  if (record?.codeSize) record.codeSize = shiftAnchors(record.codeSize, spans(), move)
  if (record?.formulaZoom) record.formulaZoom = shiftAnchors(record.formulaZoom, spans(), move)
  // The originating editor supplies its own post-edit selection. Snapshot
  // other views before React updates the textarea value or live DOM.
  let projected = op.projected
  for (const pane of panes(s.layout)) {
    if (pane.doc !== d.id) continue
    if (pane !== op.origin) projected = actions[pane.id]?.beforeRefresh(spans(), text, move, projected)
    if (!pane.fold.length) continue
    const offsets = Object.fromEntries(pane.fold.map((pos) => [pos, 1]))
    pane.fold = Object.keys(shiftAnchors(offsets, spans(), move) ?? {}).map(Number)
  }
  const editSpans = spans()
  if (record?.notes.length) {
    // An external rewrite or object move has no reliable local text selection.
    if (op.disk || move) for (const n of record.notes) passages.delete(n)
    else editPassages(record.notes, editSpans, text, op.notes)
  }
  if (editSpans.length === 1) {
    const trail = (d.editTrail ??= [])
    trail.push({ prev: d.text, next: text, ...editSpans[0] })
    if (trail.length > 8) trail.shift()
  } else {
    d.editTrail = undefined
  }
  d.last = typing ? { ...typing, time: now } : undefined
  d.text = text
  delete d.review
  d.paragraphBreak = op.paragraphBreak
  d.exit = exit
  cancelAutosave(d)
  if (op.disk) {
    Object.assign(d, op.disk, { clean: op.disk, changed: 0, missing: false, error: '' })
  } else if (!d.busy && clean) {
    // A failed write must not keep autosave disabled after the user
    // undoes that change. New edits still go through the disk hash check.
    d.error = ''
    d.changed = 0
    d.last = undefined
  } else {
    d.changed ||= now
    scheduleAutosave(d, now)
  }
  // Text, history, recovery and autosave are current on every keystroke.
  // Defer the full render only when every open view already shows the edit.
  if (projected) {
    changes++
    schedule(record)
    const docId = record?.id || d.id
    if (projectionTimer && projectionDoc && projectionDoc !== docId) {
      const stale = projectionDoc
      clearProjectionTimer()
      docVersions.set(stale, (docVersions.get(stale) ?? 0) + 1)
      notify()
    } else if (projectionTimer) {
      clearTimeout(projectionTimer)
    }
    projectionDoc = docId
    projectionTimer = window.setTimeout(() => emitDoc(docId), 100)
  } else change(record)
}
export function history(
  p: Pane,
  redo: boolean,
  [caret, end]: number[],
  backward: boolean,
  afterBlock: boolean,
) {
  const d = docs[p.doc]
  if (!d) return
  const v = (redo ? d.redo : d.undo).pop()
  if (!v) return
  ;(redo ? d.undo : d.redo).push({
    notes: noteHistory(meta(d.id)?.notes),
    spans: reverseSpans(v.spans),
    paragraphBreak: d.paragraphBreak,
    text: d.text,
    caret,
    end,
    backward,
    afterBlock,
    exit: d.exit,
    move: v.move && reverseMove(v.move),
    endings: d.endings,
  })
  edit(d, v.text, {
    notes: v.notes,
    origin: p,
    spans: v.spans,
    from: 0,
    history: false,
    exit: v.exit,
    move: v.move,
    endings: v.endings,
    paragraphBreak: v.paragraphBreak,
  })
  return {
    at: v.caret,
    end: v.end ?? v.caret,
    backward: v.backward,
    moved: !!v.move,
    afterBlock: v.afterBlock,
  }
}
async function commit(id: string, as: boolean) {
  const m = meta(id),
    d = docs[id]
  let path = m.path,
    hash = d.hash
  if (path && !as && !hash) throw Error('缺少原文件的版本记录，请对比后另存')
  if (!path || as) {
    // Include already queued pastes in the snapshot. Later imports resolve
    // their relative links after the destination is known (or cancelled).
    changingPath.set(id, 'inserting')
    while (inserting(d)) await new Promise<void>((resolve) => drained.set(d, resolve))
    changingPath.set(id, 'writing')
    const dest = await host('destination', { path: dir(path) || s.dir, name: as ? '副本-' + m.name : m.name })
    if (!dest) return false
    path = dest.path
    hash = dest.hash
    const other = known(path)
    if (other && other !== m) throw Error('目标已是其他文档，请换一个文件名')
    if (as && key(path) === key(m.path)) throw Error('请为副本另选保存位置')
  }
  const firstSave = !m.path || as
  const snap = d.text
  // Typing after this snapshot belongs to a separate undo group, including
  // keystrokes received before the disk acknowledges the write.
  d.last = undefined
  const endings = d.endings
  const revision = { text: snap, endings }
  d.writing = revision
  const staged = !m.path ? m.assets.slice() : []
  const prepared = firstSave || d.heldImages ? prepareImages(m, d.heldImages, snap, path) : undefined
  const result = await host<string | { hash: string; images: Asset[]; retained?: string }>('save', {
    path,
    hash,
    attachments: prepared?.images.length ? copySources(prepared.images, d.heldImages) : undefined,
    encoding: d.encoding,
    text: restoreEndings(snap, d.eol, endings),
  })
  const images = typeof result === 'string' ? [] : result.images
  if (typeof result !== 'string' && result.retained) retainedBackup(result.retained)
  if (as && m.path) {
    const old = record()
    // Sizes on the current buffer follow edits even during the write.
    // Project them back to the unchanged original's own offsets.
    const sizes =
      d.clean !== null && (m.codeZoom || m.codeSize || m.formulaZoom)
        ? changedSpans(d.text, d.clean.text)
        : []
    Object.assign(old, {
      path: m.path,
      name: m.name,
      assets: m.assets.slice(),
      notes: structuredClone(m.notes),
      tags: [...m.tags],
      removedFromLibrary: m.removedFromLibrary,
      userFile: m.userFile,
      imported: m.imported,
      cloud: m.cloud,
      codeZoom: m.codeZoom && shiftAnchors(m.codeZoom, sizes),
      codeSize: m.codeSize && shiftAnchors(m.codeSize, sizes),
      formulaZoom: m.formulaZoom && shiftAnchors(m.formulaZoom, sizes),
    })
    delete m.cloud
    delete m.userFile
    delete m.imported
    const item = managed(id)
    if (item) {
      // Rename and Undo may have taken an independent tree snapshot.
      // Both trees still represent the original at its current location.
      const pendingItem = ui.pendingTree && findEntry(id, ui.pendingTree, false)
      if (pendingItem) pendingItem.doc = old.id
      item.doc = old.id
      if (!ui.selecting && active().doc === id && ui.selected.length === 1 && ui.selected[0] === item.id)
        ui.selected = []
    }
  }
  if (prepared) {
    if (prepared.moving) m.assets = images
    else if (images.length) m.assets.push(...images)
    d.heldImages = prepared.held
  }
  if (!m.path || as) s.dir = dir(path)
  m.path = path
  m.name = base(path)
  d.hash = typeof result === 'string' ? result : result.hash
  cloudChanged(m)
  if (active().doc === m.id) rememberReading(active())
  stamps.delete(d)
  d.clean = revision
  delete d.review
  d.error = ''
  changingPath.delete(id)
  delete d.copyError
  delete d.saveBackup
  delete d.readError
  unavailableSince.delete(d)
  d.missing = false
  if (firstSave) {
    enrollRecords([m])
    if (!ui.selecting && !ui.selected.length && active().doc === id) followLibrary(id)
  }
  if (!dirty(d)) {
    d.changed = 0
    cancelAutosave(d)
    delete pending[id]
  } else if (!timers.has(d)) {
    // Edits made during the first write or recovery from an error could
    // not arm a timer until the file acquired a usable path and hash.
    scheduleAutosave(d, Date.now())
  }
  if (staged.length) {
    await persist()
    for (const a of staged) {
      const moved = images.find((c) => base(c.path) === base(a.path) && c.hash === a.hash)
      if (moved) await host('releaseDraft', { ...a, dest: moved.path }).catch(warn)
    }
  }
  return true
}
export async function renameFile(id: string, name: string) {
  const m = meta(id)
  // F2 can follow the drop before the disk has acknowledged its new path.
  // A rejected drop must not rename the original back in the old folder.
  if (ui.pendingTree && renames.get(id) === organizing) {
    const destination = ui.pendingTree
    await organizing
    if (s.tree !== destination || meta(id) !== m) return
  }
  const path = m.path
  if (!name || name === stem(path)) return
  // A save may still be writing the old path even after an undo to clean.
  while (ongoing.has(id) || dirty(docs[id]) || renames.has(id)) {
    const pendingRename = renames.get(id)
    if (pendingRename) {
      await pendingRename
      if (meta(id) !== m || m.path !== path) return toast('文件位置已变化，请重新改名')
      continue
    }
    if (!(await save(id, 'flush'))) return
    if (meta(id) !== m || m.path !== path) return toast('文件位置已变化，请重新改名')
  }
  const destination = path.slice(0, -base(path).length) + name + path.slice(path.lastIndexOf('.'))
  const existing = known(destination)
  if (existing && existing !== m) return toast('已有同名文档，请换一个文件名')
  const move = host<string>('rename', { path, name })
    .then(async (next) => {
      m.path = next
      m.name = base(next)
      if (readOnly(m)) await rebindViewer(m)
      if (m.cloud) {
        m.cloud.renamed = true
        cloudChanged(m)
      }
      change()
    })
    .catch(warn)
    .finally(() => renames.delete(id))
  renames.set(id, move)
  await move
}
export async function save(
  id: string,
  intent: 'auto' | 'flush' | 'save' | 'copy' = 'auto',
): Promise<boolean> {
  // Several callers may wake on the same completion. Reacquire the
  // per-document writer before capturing a new hash and text snapshot.
  while (ongoing.has(id) || renames.has(id)) {
    if (renames.has(id)) await renames.get(id)
    else if (!(await ongoing.get(id))) return false
  }
  const d = docs[id],
    m = meta(id)
  if (d?.kind !== 'md' || readOnly(m)) return false
  const as = intent === 'copy',
    manual = intent !== 'auto'
  if (d?.missing) return false
  if (!d || (!as && !dirty(d) && (!manual || m.path))) return true
  if (d.review && !as && intent !== 'save') {
    if (manual) toast('请先保存恢复的草稿')
    return false
  }
  // Changing views, renaming, sync, shutdown and updates must not silently
  // write a failed copy back to the original. Ctrl+S remains explicit.
  if (d.copyError && !as && intent !== 'save') return false
  if (!manual && (!m.path || d.error)) return false
  const resume = as && timers.has(d)
  const sameFile = !as && !!m.path
  const before = d.text
  cancelAutosave(d)
  d.busy = true
  emitDoc(id)
  const task = commit(id, as).catch((e) => {
    // Repeated Ctrl+S now sees a hash mismatch. Keep the path from the
    // original conflict while retrying the same document, never a copy.
    const retry = !as && m.path && !d.copyError && d.error
    d.saveBackup = e.backup || (retry ? d.saveBackup : undefined)
    if (as) {
      cancelAutosave(d)
      d.copyError = e.message || String(e)
    } else d.error = dirty(d) ? e.message : ''
    if (active().doc !== id || (!as && !(d.saveBackup && d.error))) warn(e)
    return false
  })
  ongoing.set(id, task)
  const ok = await task
  changingPath.delete(id)
  ongoing.delete(id)
  delete d.writing
  d.busy = false
  if (!as) delete d.copyError
  // Cancelling the picker leaves the original document and its save policy
  // intact. A failed destination gets its own retry action.
  if (!ok && as && (resume || d.text !== before) && dirty(d) && !timers.has(d))
    scheduleAutosave(d, Date.now())
  change(sameFile ? m : undefined)
  return ok
}
async function flush(p: Pane) {
  const d = docs[p.doc]
  while (d?.busy) await ongoing.get(d.id)
  // Opening the next recovery candidate (or closing during the prompts)
  // isn't consent to write the previous draft before it can be reviewed.
  if (!needsWrite(d) || ui.recovery.length) return true
  if (!meta(d.id).path && !d.copyError && !(await save(d.id, 'flush'))) return false
  while (docs[d.id] === d && dirty(d)) {
    if (await save(d.id)) continue
    const choice = await ask(
      '文档尚未保存',
      d.copyError ? '另存未完成，原稿未改动。' : d.error || '请选择处理方式',
      undefined,
      ['保留恢复草稿', '另存为', '取消'],
    )
    if (choice === '另存为') return save(d.id, 'copy')
    if (choice !== '保留恢复草稿') return false
    await persist()
    return true
  }
  return true
}
export function view(p: Pane): View {
  return structuredClone({ doc: p.doc, mode: p.mode, spot: p.spot, fold: p.fold })
}
export function push(p: Pane) {
  actions[p.id]?.capture()
  if (p.doc) p.past.push(view(p))
  if (p.past.length > 100) p.past.shift()
  p.future = []
}
// Navigation belongs to the pane that requested it. Newer choices supersede
// slow disk responses without cancelling a save or stealing another pane's focus.
const navigation = new WeakMap<Pane, object>()
// Link resolution can span multiple file-system requests before open().
// Reserve its place in the same ordering as document and history clicks.
export function navigationRequest(p: Pane) {
  const request = {}
  navigation.set(p, request)
  return () => navigation.get(p) === request && panes(s.layout).includes(p)
}
export function cancelOpen(p: Pane) {
  navigation.delete(p)
}
const leaving = new WeakMap<Doc, Promise<boolean>>()
function readyToLeave(p: Pane) {
  const d = docs[p.doc]
  const current = leaving.get(d)
  if (current) return current
  const result = flush(p).finally(() => leaving.delete(d))
  leaving.set(d, result)
  return result
}
const docAccessOrder: string[] = []
type OpenOptions = { restore?: View; batch?: Meta[]; refresh?: boolean; wanted?: () => boolean }
export async function open(
  id: string,
  p = active(),
  jump?: Jump,
  { restore, batch, refresh, wanted }: OpenOptions = {},
) {
  if (id && !meta(id)) return false
  if (waitForInsertion(p)) return false
  const requested = navigationRequest(p),
    selectedPane = s.active
  const current = () => requested() && (!id || !!meta(id))
  if (id && (!docs[id] || docs[id].missing || batch || refresh)) {
    await load(id, !!batch || refresh)
    if (!current() || !docs[id] || (wanted && !wanted())) return false
  }
  if (batch?.length === 1 && p.doc === id && !docs[id]?.missing) return true
  if (p.doc && id !== p.doc && (docs[p.doc]?.busy || dirty(docs[p.doc]))) {
    if (!(await readyToLeave(p)) || !current()) return false
  }
  if ((wanted && !wanted()) || waitForInsertion(p)) return false
  if (id && p.doc === id && p.mode !== 'read' && (restore?.mode ?? 'read') === 'read') mode(p, 'read')
  const focus = s.active === selectedPane || s.active === p.id
  if (s.active === p.id) actions[p.id]?.finish()
  if (!restore && (id !== p.doc || jump || (batch && batch.length > 1))) push(p)
  if (p.browser) {
    clearBrowserRuntime(p.id)
    void host('browserClose', { paneId: p.id }).catch(() => {})
    delete p.browser
    delete p.browserFor
  }
  if (p.doc) p.memory[p.doc] = view(p)
  if (batch && batch.length > 1) {
    for (const file of batch.slice(-101, -1)) {
      if (file.id === p.past.at(-1)?.doc || !meta(file.id)) continue
      const remembered = p.memory[file.id]
      p.past.push(
        remembered
          ? { ...structuredClone(remembered), mode: 'read' }
          : { doc: file.id, mode: 'read', spot: spot(), fold: [] },
      )
    }
    if (p.past.length > 100) p.past.splice(0, p.past.length - 100)
  }
  const next = restore ||
    (id === p.doc ? view(p) : p.memory[id]) || {
      doc: id,
      mode: !meta(id)?.path ? 'edit' : 'read',
      spot: spot(),
      fold: [],
    }
  Object.assign(p, structuredClone(next))
  if (id && meta(id)?.path && (!restore || readOnly(meta(id)))) p.mode = 'read'
  if (!id) {
    p.mode = 'read'
    p.spot = spot()
  }
  s.started = true
  // Only a committed navigation counts. Loading a file for export or a
  // superseded link must never add it or expand a folder.
  if (id && !batch) {
    includeDocument(id, !restore)
    if (!restore) {
      const next = (s.recent ?? []).filter((x) => x !== id && Object.hasOwn(s.records, x))
      next.unshift(id)
      s.recent = next.slice(0, 12)
    }
  }
  if (focus) {
    ui.selected = []
    dismissPanels()
  }
  if (focus && s.active !== p.id) select(p)
  else {
    if (focus) followLibrary(id)
    change()
  }
  if (focus && p === active()) rememberReading(p)
  // Keep background clean docs bounded to prevent unbounded heap and DocumentServer token growth.
  const docRecent = docAccessOrder.indexOf(id)
  if (docRecent >= 0) docAccessOrder.splice(docRecent, 1)
  if (id) docAccessOrder.push(id)
  if (docAccessOrder.length > 16) {
    const visible = new Set(panes(s.layout).map((v) => v.doc))
    let totalChars = 0
    for (const k of docAccessOrder) totalChars += docs[k]?.text.length ?? 0
    for (let i = 0; i < docAccessOrder.length && (docAccessOrder.length > 16 || totalChars > 64_000_000); ) {
      const oldId = docAccessOrder[i]
      const oldDoc = docs[oldId]
      if (!oldDoc) {
        docAccessOrder.splice(i, 1)
        continue
      }
      if (visible.has(oldId) || dirty(oldDoc) || oldDoc.busy || pending[oldId] || inserting(oldDoc)) {
        i++
        continue
      }
      totalChars -= oldDoc.text.length
      if (oldDoc.token) {
        clearPdfTextCache(oldId)
        void host('docRelease', { token: oldDoc.token }).catch(() => {})
      }
      delete docs[oldId]
      docAccessOrder.splice(i, 1)
    }
  }
  if (jump || restore)
    requestAnimationFrame(() => {
      if (current() && p.doc === id) actions[p.id]?.jump(jump || {})
    })
  return true
}
// A Windows double click begins with a real single click. Let that click
// navigate immediately. If it turns into a rename, keep the previous view
// and both history stacks, even if a cached document already opened.
export function openTreeDocument(id: string, p: Pane) {
  const origin = view(p)
  const past = p.past.slice(),
    future = p.future
  const task = open(id, p)
  const request = navigation.get(p)
  return {
    task,
    undoClick() {
      if (navigation.get(p) !== request || active() !== p) return
      cancelOpen(p)
      if (p.doc !== id) return
      const previous = p.memory[origin.doc] ?? origin
      Object.assign(p, structuredClone(previous), { past, future })
      change()
    },
  }
}
export const travel = createPaneHistory({
  capturePane: (p) => actions[p.id]?.capture(),
  viewOf: view,
  openView: (id, p, opts) => open(id, p, undefined, opts),
  change: () => change(),
})
export function rememberTree(label?: string) {
  ui.previous = label ? { tree: structuredClone(s.tree), label } : null
}
let organizing: Promise<void> | undefined
let creating = false
export function treeBusy() {
  if (!organizing && !creating && !importing.size && !converting) return false
  toast('正在整理文档，请稍后重试')
  return true
}
// A library entry alone never grants permission to move an original.
// Wait for previous writes and hold the same writer as rename until both
// the native batch and all in-memory paths have been committed.
export async function applyTree(next: Entry[], selected: string[], label?: string, fromCloud = false) {
  // After committing a move we show Undo while persist() still owns the
  // path locks. Queue only that exact snapshot, never a stale drag target.
  if (organizing && !ui.pendingTree && next === ui.previous?.tree) {
    await organizing
    if (next !== ui.previous?.tree) return false
  }
  if (treeBusy()) return false
  const moves = originalMoves(s.tree, next, s.records, userData)
  function commitTree() {
    rememberTree(label)
    s.tree = next
    if (ui.pendingTree === next) ui.pendingTree = null
    else ui.selected = selected
    change()
    if (!fromCloud && cloud.user) {
      const linked = Object.values(s.records).find((m) => m.cloud?.space === cloud.user!.space)
      if (linked) cloudChanged(linked)
    }
  }
  if (!moves.length) {
    commitTree()
    return true
  }
  if (moves.some(({ id }) => renames.has(id) || inserting(docs[id]))) {
    toast('正在改名或插入内容，请稍后再移动')
    return false
  }
  const original = s.tree
  const previousSelection = ui.selected
  const relocate = async () => {
    const pending = moves.flatMap(({ id }) => [ongoing.get(id), reads.get(id)?.task]).filter(Boolean)
    // Start pending writes before taking the path locks. In particular a
    // just-deleted picture must not travel because autosave has not run yet.
    const hasImages = (id: string) => meta(id).assets.length || docs[id]?.heldImages
    for (const { id } of moves) {
      if (!hasImages(id) || !dirty(docs[id]) || ongoing.has(id) || fromCloud) continue
      if (viewsOf(id).some((p) => actions[p.id]?.composing())) throw Error('请先完成输入再移动')
      pending.push(save(id, 'flush'))
    }
    if (pending.length) await Promise.all(pending)
    const occupied = new Set(Object.values(s.records).map((m) => key(m.path)))
    const plans = new Map<string, ReturnType<typeof prepareImages>>()
    const scanned = moves.filter(({ id, path, dest }) => {
      if (original !== s.tree || meta(id)?.path !== path || !meta(id).userFile)
        throw Error('文件位置已变化，请重新整理')
      if (inserting(docs[id])) throw Error('正在插入内容，请稍后再移动')
      if (occupied.has(key(dest))) throw Error('目标目录已有同名文档，请先改名再移动')
      if (hasImages(id) && editing(docs[id])) throw Error('请先完成保存再移动')
      return !documentSlot(path) && meta(id).assets.length
    })
    // Only inspect originals with an attachment history. Bound the number of
    // simultaneously decoded files without serializing every disk round trip.
    for (let i = 0; i < scanned.length; i += 4) {
      await Promise.all(
        scanned.slice(i, i + 4).map(async (move) => {
          const { id, path, dest } = move
          const disk = await host<FileData>('read', { path })
          const plan = prepareImages(meta(id), undefined, disk.text, dest)
          plans.set(id, plan)
          move.hash = disk.hash
          move.assets = plan?.images.map((a) => a.path)
        }),
      )
    }
    if (original !== s.tree) throw Error('分类已变化，请重新整理')
    const remaining = new Set(await host<string[]>('moveDocuments', { moves }))
    for (const { id, dest } of moves) {
      if (remaining.size && !remaining.has(dest)) continue
      const m = meta(id)
      const plan = plans.get(id)
      if (plan) {
        m.assets = plan.images
        if (docs[id] && plan.held) docs[id].heldImages = { ...docs[id].heldImages, ...plan.held }
      }
      m.path = dest
      relocateImages(m)
      if (readOnly(m)) await rebindViewer(m)
    }
    if (remaining.size) {
      // The old name is now occupied. Continue tracking the original, never
      // the other application's new file. Do not claim the group was moved.
      change()
      await persist().catch(warn)
      throw Error('部分文件无法退回，已保留在 ' + [...remaining].join('、'))
    }
    commitTree()
    await persist().catch(warn)
  }
  let ok = true
  const operation = relocate().catch((error) => {
    ok = false
    warn(error)
  })
  organizing = operation
  for (const { id } of moves) renames.set(id, operation)
  // Keep the row at the drop point while the filesystem catches up. Only
  // commitTree may persist the new hierarchy or replace the Undo target.
  if (!fromCloud) {
    ui.pendingTree = next
    ui.selected = selected
    emit()
  }
  try {
    await operation
    return ok
  } finally {
    for (const { id } of moves) renames.delete(id)
    organizing = undefined
    if (ui.pendingTree === next) {
      ui.pendingTree = null
      if (ui.selected === selected) ui.selected = previousSelection
      emit()
    }
  }
}
// A removed file can stay open and in history without being added back.
function includeDocument(id: string, explicit = false) {
  const m = meta(id)
  if (!m?.path || !supported(m.path) || docs[id]?.missing || (m.removedFromLibrary && !explicit)) return
  if (!managed(id)) insertRecords([m])
}
// One insertion path for the shell, file dialog, links, drops, saves and session restore.
export function enrollRecords(files: Meta[], parent = s.tree[0], before?: string, append = false) {
  if (insertRecords(files, parent, before, append)) change()
}
function insertRecords(files: Meta[], parent = s.tree[0], before?: string, append = false) {
  if (organizing) {
    void organizing.then(() => enrollRecords(files, get(parent.id), before, append))
    return false
  }
  const nodes: Entry[] = []
  const existing = new Set(list().map((n) => n.doc))
  for (const m of files) {
    if (existing.has(m.id)) continue
    if (m.removedFromLibrary && !documentSlot(m.path)) delete m.userFile
    delete m.removedFromLibrary
    existing.add(m.id)
    nodes.push({ id: uid(), name: '', doc: m.id, children: [] })
  }
  if (!nodes.length) return false
  rememberTree()
  const index = parent.children.findIndex((n) => n.id === before)
  parent.fold = false
  parent.children.splice(index >= 0 ? index : append ? parent.children.length : 0, 0, ...nodes)
  return true
}
let revealFrame = 0
// Follow an explicit navigation, never a manual fold or independent scroll.
function followLibrary(id: string, selectRow = false) {
  cancelAnimationFrame(revealFrame)
  if (!id || !s.library || ui.focus) return
  const row = findEntry(id, s.tree, true)
  if (!row) return
  if (selectRow) ui.selected = [row.id]
  revealFrame = requestAnimationFrame(() => {
    const el = document.getElementById(row.id)
    const tree = el?.closest('.tree')
    if (!el || !tree) return
    const area = tree.getBoundingClientRect(),
      line = el.getBoundingClientRect()
    if (line.top < area.top || line.bottom > area.bottom)
      el.scrollIntoView({ block: 'nearest', inline: 'nearest' })
  })
}
export function toggleLibrary() {
  capture()
  s.library = !s.library
  if (s.library) {
    ui.selected = []
    followLibrary(active().doc)
  }
  change()
}
export function locateEntry(id: string) {
  ui.focus = false
  s.library = true
  followLibrary(id, true)
  change()
}
export async function files(paths: string[], p = active()) {
  const ok = await importDocuments(paths)
  if (!ok.length) return
  enrollRecords(ok)
  const id = ok.at(-1)!.id
  if (!(await open(id, p, undefined, { batch: ok })) || active() !== p || p.doc !== id) return
  locateEntry(p.doc)
  if (ok.length > 1 && !s.backupImports) toast('文档库已定位 · ' + ok.length + ' 篇')
}
export async function browse(p = active()) {
  const paths = await choose(true, false, s.dir)
  if (paths.length) await files(paths, p)
}
export async function create(parent = s.tree[0], p = active()) {
  if (closing || ui.updating || waitForInsertion(p) || treeBusy()) return
  const folders = category(parent)
  const target = key([userData, ...folders].join('\\'))
  const reserved = Object.values(s.records)
    .map((m) => (documentSlot(m.path) ? dir(dir(m.path)) + '\\' + m.name : m.path))
    .filter((path) => key(dir(path)) === target)
  creating = true
  try {
    const path = await host<string>('createDocument', { folders, reserved })
    const m = record(path)
    m.userFile = true
    enrollRecords([m], get(parent.id))
    if (await open(m.id, p)) mode(p, 'edit')
    await persist()
  } catch (error) {
    warn(error)
  } finally {
    creating = false
  }
}
export function mode(p: Pane, m: Mode) {
  if (
    p.mode === m ||
    p.browser ||
    docs[p.doc]?.missing ||
    (m !== 'read' && docs[p.doc]?.kind !== 'md') ||
    waitForInsertion(p)
  )
    return
  const id = p.doc,
    leaving = m === 'read' && (needsWrite(docs[id]) || docs[id]?.busy)
  const a = actions[p.id]
  a?.capture()
  a?.finish(m === 'read')
  p.mode = m
  changes++
  emitPane(p.id, id)
  schedule(meta(id))
  if (leaving)
    save(id, 'flush')
      .then((ok) => {
        if (!ok && p.doc === id && !meta(id)?.path) {
          p.mode = 'edit'
          emitPane(p.id, id)
          schedule()
        }
      })
      .catch(warn)
}
// Resolve both slots against the current layout at drop time. A document can
// be open in several panes, each with its own history, sidebar and position.
function slot(l: Layout, id: string): { pane: Pane } | undefined {
  if ('pane' in l) return l.pane.id === id ? l : undefined
  return slot(l.a, id) ?? slot(l.b, id)
}
export function exchange(from: string, to: string, sidebar?: { owner?: string; side: 'left' | 'right' }) {
  const a = slot(s.layout, from),
    b = slot(s.layout, to)
  if (!a || !b || (a === b && !sidebar)) return
  const source = a.pane
  // The splitter tree (including the nesting, axes and ratios) never changes.
  // A sidebar keeps its own width and is docked beside the vacated position.
  if (sidebar) {
    const panel = sidebar.owner ? slot(s.layout, sidebar.owner)?.pane : s
    if (!panel) return
    capture()
    panel.side = sidebar.side
    panel.dock = b.pane.id === sidebar.owner ? undefined : b.pane.id
    panel.dockOrder = 0
  } else capture()
  a.pane = b.pane
  b.pane = source
  if (s.active === source.id) change()
  else select(source)
}
export function split(p: Pane, axis: 'row' | 'column') {
  capture()
  const next = pane()
  Object.assign(next, view(p))
  if (p.browser) {
    next.doc = ''
    next.browser = { url: p.browser.url, title: p.browser.title }
  }
  s.layout = cut(s.layout, p.id, { id: uid(), axis, ratio: 0.5, a: { pane: p }, b: { pane: next } })!
  ui.maximizedPane = ''
  select(next)
  change()
}
export function toggleMaximizePane(id: string) {
  if (panes(s.layout).length <= 1) {
    ui.maximizedPane = ''
    return
  }
  ui.maximizedPane = ui.maximizedPane === id ? '' : id
  emitLayout()
}
export function rememberBrowserUrl(url: string, title = '') {
  if (!/^https?:\/\//i.test(url)) return
  const list = (s.browserHistory ??= []).filter((item) => item.url !== url)
  list.unshift({ url, title: title || url, time: Date.now() })
  s.browserHistory = list.slice(0, 12)
  schedule('scroll')
}
export function openBrowser(url = '', p = active(), splitMode = false) {
  capture()
  // Subsequent links from the same document pane share one navigation history.
  if (url && splitMode) {
    const views = panes(s.layout)
    const target =
      views.find((v) => v.browser && v.browserFor === p.id) ?? views.find((v) => v.browser && !v.browser.url)
    if (target) {
      target.browserFor = p.id
      target.browser = { url, title: '' }
      ui.maximizedPane = ''
      select(target)
      change()
      return
    }
  }
  if (splitMode && (p.doc || p.browser)) {
    const next = pane()
    next.doc = ''
    next.browser = { url, title: '' }
    if (!p.browser) next.browserFor = p.id
    s.layout = cut(s.layout, p.id, { id: uid(), axis: 'row', ratio: 0.5, a: { pane: p }, b: { pane: next } })!
    ui.maximizedPane = ''
    s.started = true
    select(next)
    change()
    return
  }
  if (p.doc && (docs[p.doc]?.busy || dirty(docs[p.doc]))) {
    void save(p.doc, 'flush')
  }
  p.doc = ''
  p.mode = 'read'
  p.browser = { url, title: '' }
  s.started = true
  select(p)
  change()
}
export async function openInSplit(id: string, axis: 'row' | 'column' = 'row') {
  const m = meta(id)
  if (!m) return
  capture()
  const p = active()
  if (!p.doc && !p.browser) {
    await open(id, p)
    return
  }
  const next = pane()
  s.layout = cut(s.layout, p.id, { id: uid(), axis, ratio: 0.5, a: { pane: p }, b: { pane: next } })!
  ui.maximizedPane = ''
  s.started = true
  select(next)
  change()
  await open(id, next)
}
export async function saveBrowserPage(paneId: string) {
  const p = panes(s.layout).find((item) => item.id === paneId)
  if (!p?.browser?.url) return toast('请先打开一个网页')
  try {
    const captured = await host<{ title: string; url: string; html: string }>('browserCapture', { paneId })
    const target = key([userData, 'Home'].join('\\'))
    const reserved = Object.values(s.records)
      .map((m) => (documentSlot(m.path) ? dir(dir(m.path)) + '\\' + m.name : m.path))
      .filter((path) => key(dir(path)) === target)
    const saved = await host<{ path: string; hash: string }>('saveWebPage', {
      folders: ['Home'],
      name: captured.title || '网页快照',
      html: captured.html,
      reserved,
    })
    const m = record(saved.path)
    m.userFile = true
    enrollRecords([m], s.tree[0])
    toast('已保存到文档库 · ' + m.name)
    await persist()
    await openInSplit(m.id, 'row')
  } catch (e) {
    warn(e)
  }
}
function removePane(p: Pane) {
  const index = panes(s.layout).findIndex((row) => row.id === p.id)
  s.layout = cut(s.layout, p.id)!
  const remaining = panes(s.layout)
  if (ui.maximizedPane === p.id || remaining.length <= 1) ui.maximizedPane = ''
  for (const item of [s, ...remaining]) {
    if (item.dock === p.id) delete item.dock
  }
  for (const item of remaining) if (item.browserFor === p.id) delete item.browserFor
  if (remaining.length === 1 && (s.dock || remaining[0].dock)) {
    const last = remaining[0]
    const libraryInside = s.dock === last.id
    const outlineInside = last.dock !== 'window'
    s.outer = libraryInside === outlineInside ? (s.dockOrder ?? 0) <= (last.dockOrder ?? 0) : !libraryInside
    for (const item of [s, last]) {
      delete item.dock
      delete item.dockOrder
    }
  }
  if (s.active === p.id) {
    s.active = (remaining[index] ?? remaining.at(-1)!).id
    ui.selected = []
    followLibrary(active().doc)
  }
  change()
}

export async function close(p: Pane) {
  cancelOpen(p)
  if (p.browser) {
    clearBrowserRuntime(p.id)
    void host('browserClose', { paneId: p.id }).catch(() => {})
    delete p.browser
    delete p.browserFor
    if (panes(s.layout).length === 1) {
      ui.maximizedPane = ''
      p.doc = ''
      p.mode = 'read'
      change()
      return
    }
    removePane(p)
    return
  }
  const id = p.doc
  if (panes(s.layout).length === 1) {
    if (!(await open('', p))) return
  } else {
    if (id && (waitForInsertion(p) || !(await readyToLeave(p)))) return
    if (p.doc !== id || !panes(s.layout).includes(p) || waitForInsertion(p)) return
    if (panes(s.layout).length === 1) return close(p)
    removePane(p)
  }
  // Explicitly closing the last view releases its clean cache. Navigating
  // back and forth in a pane still keeps the fast in-memory path.
  if (id && !panes(s.layout).some((other) => other.doc === id) && !dirty(docs[id]) && !docs[id]?.busy) {
    const token = docs[id]?.token
    if (token) void host('docRelease', { token }).catch(() => {})
    delete docs[id]
  }
}
function draftCursor(draft: Draft, untitled: boolean): DraftCursor | undefined {
  const c = draft.cursor
  const size = draft.text.length
  // Browser offsets count UTF-16 units. Replacing half a pair would
  // corrupt the character on the first keystroke after recovery.
  const boundary = (n: number) => Number.isSafeInteger(n) && !/[\uDC00-\uDFFF]/.test(draft.text.charAt(n))
  if (
    c &&
    (c.mode === 'raw' || c.mode === 'edit') &&
    boundary(c.at) &&
    boundary(c.end) &&
    c.at >= 0 &&
    c.at <= c.end &&
    c.end <= size
  )
    return {
      pane: typeof c.pane === 'string' ? c.pane : undefined,
      mode: c.mode,
      at: c.at,
      end: c.end,
      backward: c.backward === true,
      afterBlock: c.afterBlock === true,
      outside: c.outside === true,
    }
  if (untitled) return { mode: 'edit', at: size, end: size }
}
export async function recover(id: string, yes: boolean) {
  const draft = pending[id]
  if (!draft) return
  if (yes) {
    await load(id)
    const d = docs[id]
    if (d.missing || d.text !== draft.text) {
      const conflict = d.hash !== draft.hash && meta(id).path
      // Only a file we can actually read can prove the draft is clean. Keep
      // the draft hash to protect against a replacement when the file returns.
      Object.assign(d, {
        text: draft.text,
        encoding: draft.encoding || d.encoding,
        eol: draft.eol || d.eol,
        endings: draft.endings,
        // An older draft without a hash must never inherit the identity
        // of the new file we just read for comparison.
        hash: draft.hash || '',
        clean: d.missing ? null : d.clean,
        missing: false,
        copyError: draft.pendingCopy ? '已恢复上次的草稿。' : undefined,
        heldImages: draft.heldImages,
        error: d.missing
          ? '暂时无法读取原文件，已保留恢复稿。请重试或另存。'
          : conflict
            ? '外部版本已更改，恢复稿未覆盖磁盘'
            : '',
      })
    }
    if (!panes(s.layout).some((p) => p.doc === id)) await open(id)
    // Keep conflicts and older, unpositioned files available for review.
    if (!d.error && !d.copyError && dirty(d)) {
      const cursor = draftCursor(draft, !meta(id).path)
      d.review = { cursor }
      const matching = panes(s.layout).filter((p) => p.doc === id)
      const p =
        matching.find((p) => p.id === cursor?.pane) ?? matching.find((p) => p.id === s.active) ?? matching[0]
      if (p) select(p)
    }
  }
  delete pending[id]
  ui.recovery = Object.keys(pending)
  // An intervening discard should still return to the last accepted draft.
  if (!ui.recovery.length) {
    const p = active(),
      r = docs[p.doc]?.review
    if (r?.cursor) {
      r.focus = true
      p.mode = r.cursor.mode
    }
  }
  change()
}
export function confirmLocalDelete(ids: string[]) {
  if (!ids.length || ui.deleting.length || treeBusy()) return
  ui.deleting = [...new Set(ids)]
  emit()
}
export function forget(ids: string[]) {
  const removed = list()
    .filter((x) => ids.includes(x.doc || ''))
    .map((x) => x.id)
  s.tree = prune(s.tree, removed)
  for (const id of ids) {
    const tok = docs[id]?.token
    if (tok) {
      clearPdfTextCache(id)
      void host('docRelease', { token: tok }).catch(() => {})
    }
    delete docs[id]
    delete s.records[id]
    delete pending[id]
  }
  ui.recovery = Object.keys(pending)
  if (s.recent) s.recent = s.recent.filter((x) => !ids.includes(x))
  for (const p of panes(s.layout)) {
    if (ids.includes(p.doc)) {
      p.doc = ''
      p.mode = 'read'
      p.spot = spot()
    }
    p.past = p.past.filter((v) => !ids.includes(v.doc))
    p.future = p.future.filter((v) => !ids.includes(v.doc))
    ids.forEach((id) => delete p.memory[id])
  }
  ui.selected = []
  change()
}
export function externalBlocked(m: Meta) {
  const d = docs[m.id]
  return (
    closing ||
    ui.updating ||
    meta(m.id) !== m ||
    pending[m.id] ||
    renames.has(m.id) ||
    reads.has(m.id) ||
    ui.deleting.includes(m.id) ||
    editing(d)
  )
}
let closing = false
const updates = createStoreUpdates({
  isClosing: () => closing,
  isBusyTree: () => creating || importing.size > 0,
  hasPendingInsertions: () => pendingInsertions.size > 0,
  getChanges: () => changes,
  isWritePending: writePending,
  autoCheck: () => s.autoCheck,
  feed: () => s.feed,
  localUpdates: () => s.localUpdates,
  skippedVersion: () => s.skippedVersion,
  setSkippedVersion: (v) => {
    s.skippedVersion = v
  },
  setRemind: (v, at) => {
    s.remindVersion = v
    s.remindAt = at
  },
  ui,
  emit,
  emitStatus,
  change: () => change(),
  toast: (msg) => toast(msg),
  prepareInstall: async () => {
    await Promise.all(renames.values())
    actions[active().id]?.commitTags()
    capture()
  },
  flushDirty: async () => {
    for (const d of Object.values(docs)) {
      if (d.busy) await ongoing.get(d.id)
      if (needsWrite(d) && (d.error || !(await save(d.id, 'flush'))))
        throw Error(d.error || d.copyError || '有文档未保存，已取消本次更新')
    }
  },
  persist: () => persist(),
})
export const checkUpdates = updates.checkUpdates
export const deferUpdate = updates.deferUpdate
export const cancelDownload = updates.cancelDownload
export const installUpdate = updates.installUpdate
let flushingCloud = false
async function shutdown() {
  if (closing || flushingCloud || ui.updating) return
  if (creating || importing.size) return toast('正在创建或导入文档，请稍后再关闭')
  if (pendingInsertions.size) return toast('正在插入内容或保存图片，请稍后再关闭')
  closing = true
  try {
    actions[active().id]?.commitTags()
    capture()
    for (const p of panes(s.layout)) if (!(await flush(p))) return
    await Promise.all(renames.values())
    const revision = changes
    await persist()
    if (pendingInsertions.size || changes !== revision) return toast('内容已变化，请完成编辑后再关闭')
    // A short handoff for recent changes. Never hold the window open on a
    // slow network. The workspace already contains the local edits and point.
    if (cloud.user && cloud.pending && !cloud.error && !cloud.busy && !s.cloudPaused) {
      flushingCloud = true
      closing = false
      try {
        let timer = 0
        await Promise.race([
          sync(undefined, { automatic: true, exiting: true }),
          new Promise<void>((r) => {
            timer = window.setTimeout(() => {
              cloud.stopping = true
              r()
            }, 1800)
          }),
        ]).finally(() => clearTimeout(timer))
      } finally {
        closing = true
        flushingCloud = false
      }
      if (pendingInsertions.size || writePending()) return toast('内容已变化，请完成编辑后再关闭')
      await persist()
    }
    await host('exit')
  } finally {
    closing = false
  }
}
export async function boot() {
  const b = await host('boot')
  ui.version = b.version
  ui.author = b.author
  ui.appIcon = b.appIcon || ''
  ui.iconUnreadable = !!b.iconUnreadable
  ui.source = b.source
  drafts = b.drafts
  userData = b.userData
  s.dir = b.documents
  let migrated = false
  let migrationFailures = 0
  let repaired = false
  const preloadedMap = new Map<string, FileData>()
  if (b.preloaded && typeof b.preloaded === 'object') {
    for (const [k, v] of Object.entries(b.preloaded as Record<string, FileData>)) {
      if (v && typeof v === 'object') preloadedMap.set(key(k), v)
    }
  }
  const loadOrPreload = (id: string) => {
    const m = meta(id)
    const hit = m?.path && !docs[id] ? preloadedMap.get(key(m.path)) : undefined
    if (hit) {
      hydrate(id, hit)
      return Promise.resolve()
    }
    return load(id)
  }
  if (b.state) {
    const { unsaved, ...data } = JSON.parse(b.state)
    if (data.version !== 1) throw Error('工作区版本不兼容，请更新 JunMD')
    Object.assign(s, data)
    const records = Object.values(s.records)
    repaired = await repairNotes(records, async () =>
      b.pendingWorkspace ? null : host('keepWorkspace', { backup: b.damaged }),
    )
    for (const record of records) {
      if (restoreRecord(record)) migrated = true
      if (relocateImages(record)) migrated = true
    }
    const legacy = !s.tree.some((n) => n.id === homeId)
    s.tree = withHome(s.tree)
    if (legacy) migrated = true
    s.prefs = { ...defaults, ...s.prefs }
    delete (s.prefs as Partial<Record<'wrap', boolean>>).wrap
    Object.assign(pending, unsaved)
    // Only marked originals from the old installation directory (including
    // managed cloud downloads) may migrate. Other paths remain external.
    const folders = documentFolders(s.tree)
    const legacyRoot = key(b.legacyUserData || '') + '\\'
    for (const m of records) {
      if (!m.path || !b.legacyUserData || !key(m.path).startsWith(legacyRoot) || internalFile(m.path))
        continue
      if (!m.userFile && !(m.cloud && key(m.path).startsWith(legacyRoot + '坚果云\\'))) continue
      try {
        const copy = await copyImport(m.path, folders.get(m.id) ?? ['Home'], undefined, pending[m.id]?.text)
        adoptCopy(m, copy)
        migrated = true
      } catch {
        migrationFailures++
      }
    }
    // Preserve readable drafts even if a partial workspace lost their
    // record. Only an explicit destination may give them a path again.
    for (const id of Object.keys(pending)) if (!meta(id)) newRecord('', id)
    const visible = panes(s.layout)
    for (const p of visible) restorePane(p, s.records)
    if (!visible.some((p) => p.id === s.active)) s.active = visible[0].id
    const opened = [...new Set(visible.map((p) => p.doc))].filter(Boolean)
    await Promise.all(opened.map(loadOrPreload))
    // Pre-fix workspaces may have Home but no entry for the visible linked file.
    // Do not import the whole records cache or revive an explicit removal.
    const unlisted = opened
      .map(meta)
      .filter(
        (m) => m?.path && supported(m.path) && !m.removedFromLibrary && (legacy || !docs[m.id]?.missing),
      )
    if (unlisted.length && insertRecords(unlisted)) migrated = true
    for (const [id, d] of Object.entries(pending))
      if (!docs[id]?.missing && docs[id]?.text === d.text) delete pending[id]
    ui.recovery = Object.keys(pending)
  }
  ui.loaded = true
  if (migrated) await persist().catch(warn)
  messages.addEventListener('closing', () => shutdown().catch(warn))
  messages.addEventListener('files', (e) => {
    const a = (e as CustomEvent).detail
    if (a.length) {
      ui.tour = null
      emit()
      files(a).catch(warn)
    }
  })
  emit()
  if (b.args.length) {
    // Hydrate CLI argument files from native preload before files() calls load().
    const sources = sourceIndex()
    for (const p of b.args as string[]) {
      const hit = preloadedMap.get(key(p))
      if (s.backupImports || sources.get(key(p))?.imported) continue
      const m = known(p) ?? (hit ? record(p) : undefined)
      if (m && hit && !docs[m.id]) hydrate(m.id, hit)
    }
    await files(b.args).catch(warn)
  }
  const used = await host<string[] | null>('ready')
  let startupNotice = false
  const plan = tourPlan(b.tourVersion || '', ui.version)
  if (plan.length) {
    ui.tour = { plan, replay: false }
    startupNotice = true
  }
  if (used && used[0] !== ui.version) {
    ui.previousVersion = used.includes(ui.version) ? '' : (used[0] ?? '')
    startupNotice = true
  }
  if (startupNotice) emit()
  if (repaired)
    toast(b.damaged ? '已从备份恢复并修复异常批注，原件已保留' : '部分批注异常，已保留可读内容和工作区原件')
  else if (b.damaged)
    toast(b.state ? '工作区异常，已从备份恢复并保留损坏的副本' : '工作区无法恢复，已保留损坏的副本')
  else if (b.restarted && !ui.recovery.length) toast('显示进程意外中断，已重新打开工作区。请核对最近的修改。')
  if (migrated || repaired || b.pendingWorkspace) schedule()
  if (migrationFailures) toast(migrationFailures + ' 篇旧文档迁移失败，仍使用原位置，下次启动会重试')
  const auto = () => checkUpdates(true)
  window.setTimeout(auto, 1800)
  window.setInterval(() => {
    const interval = s.feed || s.localUpdates ? 86400000 : 300000
    if (Date.now() - updates.getLastCheck() >= interval - 2000) auto()
  }, 60000)
  window.addEventListener('online', auto)
  window.setInterval(() => refreshVisible(), 500)
  window.addEventListener('focus', () => {
    refreshVisible(true)
    if (!s.feed && !s.localUpdates && Date.now() - updates.getLastCheck() >= 60000) auto()
  })
  return !b.args.length && !b.damaged && !b.restarted && !ui.recovery.length
}
