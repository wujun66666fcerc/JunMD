import {
  Square,
  SquareCheck,
  ListChecks,
  Cloud,
  Copy,
  Link2,
  MoreHorizontal,
  Plus,
  Undo2,
} from 'lucide-react'
import React, { useEffect, useRef, useState } from 'react'
import { choose, copyText, host } from './bridge'
import { Branch, TreeProjection, useTreeDrag } from './treeDrag'
import { layoutTree, rowHeight, rowGap, rootGap } from './treeLayout'
import { Btn, Modal, Sidebar } from './common'
import { hint } from './shortcuts'
import {
  cloud,
  isSynced,
  addCloud,
  eraseCloud,
  trashCloud,
  showCloud,
  selectDocuments,
  removedLocally,
  sync,
} from './cloud'
import { openExport } from './exportDialog'
import {
  Asset,
  type Pane,
  panes,
  base,
  Entry,
  flatten,
  homeId,
  move,
  nameIssue,
  prune,
  stem,
  uid,
} from './model'
import { editTags } from './tags'
import {
  active,
  applyTree,
  cancelOpen,
  collectFiles,
  close,
  confirmLocalDelete,
  load,
  enrollRecords,
  locateEntry as locate,
  rememberTree as remember,
  ask,
  change,
  create,
  dirty,
  inserting,
  docs,
  emit,
  forget,
  persist,
  get,
  managed,
  menu,
  meta,
  openTreeDocument,
  renameFile,
  relink,
  s,
  save,
  toast,
  treeBusy,
  ui,
  warn,
} from './store'

export async function undoTree() {
  if (ui.previous) {
    if (!(await applyTree(ui.previous.tree, []))) return
    for (const { node } of flatten(s.tree)) {
      if (node.doc && meta(node.doc)?.removedFromLibrary) delete meta(node.doc).removedFromLibrary
    }
    change()
  }
}
export const reveal = (id: string) => host('reveal', { path: meta(id).path })
async function addFiles(paths: string[], parent?: Entry, before?: string, positioned = false) {
  const files = collectFiles(paths)
  if (!files.length) return toast('只可加入 Markdown 文档')
  const ids = new Set(files.map((file) => file.id))
  const old = flatten(s.tree).flatMap(({ node }) => (node.doc && ids.has(node.doc) ? [node.id] : []))
  if (
    parent &&
    old.length &&
    (await ask('文档已在库中', '将已有的 ' + old.length + ' 篇移动到「' + parent.name + '」？', undefined, [
      '移到目标位置',
      '保留原位',
    ])) === '移到目标位置'
  ) {
    const next = move(s.tree, old, parent.id, before)
    if (next) {
      if (!(await applyTree(next, old, '撤销移动'))) return
      parent = get(parent.id)
    }
  }
  enrollRecords(files, parent, before, positioned || (!!parent && parent.id !== homeId))
  locate(files.at(-1)!.id)
}
export function addCurrent(id: string) {
  const m = meta(id)
  if (!m?.path || managed(id)) return
  enrollRecords([m])
  locate(id)
}
function addGroup(parent?: Entry) {
  if (treeBusy()) return
  remember()
  const siblings = parent?.children ?? s.tree
  const title = parent ? '新建文件夹' : '新建数据库'
  let name = title
  for (let i = 2; siblings.some((item) => !item.doc && item.name === name); i++) name = title + ' (' + i + ')'
  const node = { id: uid(), name, children: [] }
  if (parent) parent.fold = false
  siblings.push(node)
  ui.rename = node.id
  ui.selected = [node.id]
  change()
}
function Rename({ entry }: { entry: Entry }) {
  const ref = useRef<HTMLInputElement>(null)
  const [issue, setIssue] = useState('')
  const original = entry.doc ? meta(entry.doc).name : entry.name
  const value = entry.doc ? stem(original) : original
  useEffect(() => {
    const input = ref.current!
    input.select()
    // The paper and drag handles suppress native focus changes on mouse down.
    const outside = (e: PointerEvent) => {
      if (e.target !== input) input.blur()
    }
    window.addEventListener('pointerdown', outside, true)
    return () => window.removeEventListener('pointerdown', outside, true)
  }, [])
  function finish(action: 'cancel' | 'enter' | 'blur') {
    if (ui.rename !== entry.id) return
    const input = ref.current!
    const name = input.value.trim()
    const cancel = action === 'cancel'
    if (!cancel && name && name !== value) {
      const problem = nameIssue(name, 255 - (original.length - value.length))
      if (problem) {
        const message = (entry.doc ? '文件名无效，' : '分类名无效，') + problem.reason
        toast(message)
        if (action === 'enter') {
          setIssue(message)
          const at = input.value.indexOf(name)
          input.setSelectionRange(at + problem.start, at + problem.end)
          return
        }
        ui.rename = ''
        return emit()
      }
    }
    if (issue && ui.toast === issue) ui.toast = ''
    ui.rename = ''
    if (cancel) ui.selected = []
    if (cancel || !name) return emit()
    if (entry.doc) {
      emit()
      renameFile(entry.doc, name).catch(warn)
    } else if (entry.name !== name) {
      const next = structuredClone(s.tree)
      const row = flatten(next).find(({ node }) => node.id === entry.id)
      if (!row) return emit()
      const siblings = row.parents.length ? get(row.parents.at(-1)!)!.children : s.tree
      if (siblings.some((n) => !n.doc && n.id !== entry.id && n.name.toLowerCase() === name.toLowerCase()))
        return toast('同级已有同名分类，请换一个名称')
      row.node.name = name
      emit()
      void applyTree(next, ui.selected)
    } else emit()
  }
  return (
    <input
      ref={ref}
      autoFocus
      aria-label={entry.doc ? '重命名文件' : '重命名分类'}
      title="回车或点击其他位置保存，Esc 取消"
      defaultValue={value}
      aria-invalid={!!issue}
      onChange={() => {
        if (!issue) return
        setIssue('')
        if (ui.toast === issue) toast('')
      }}
      onClick={(e) => e.stopPropagation()}
      onBlur={() => finish('blur')}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return
        if (e.key !== 'Escape' && e.key !== 'Enter') return
        e.preventDefault()
        e.stopPropagation()
        finish(e.key === 'Escape' ? 'cancel' : 'enter')
        if (!ui.rename) document.getElementById(entry.id)?.focus({ preventScroll: true })
      }}
    />
  )
}
function beginRename(n: Entry) {
  if (n.id === homeId || (n.doc && docs[n.doc]?.missing)) return
  cancelOpen(active())
  ui.rename = n.id
  ui.selected = [n.id]
  emit()
}
type TreeActions = {
  start: React.PointerEventHandler<HTMLDivElement>
  select: (e: React.MouseEvent, node: Entry) => void
  rename: (node: Entry) => void
  key: (e: React.KeyboardEvent, node: Entry) => void
  context: (e: React.MouseEvent, node: Entry) => void
}

// Entries are mutable. Pass a snapshot of every visible field so that ordinary
// editor updates and document switches leave unaffected rows alone.
const LibraryItem = React.memo(function LibraryItem({
  node,
  lines,
  label,
  synced,
  title,
  fold,
  active,
  editing,
  selection,
  selecting,
  menuOpen,
  actions,
}: {
  node: Entry
  lines: string
  label: string
  synced: boolean
  title: string
  fold?: boolean
  active: boolean
  editing: boolean
  selecting: boolean
  selection: string
  menuOpen: boolean
  actions: React.RefObject<TreeActions>
}) {
  return (
    <div
      id={node.id}
      role="treeitem"
      aria-selected={!!selection}
      aria-level={lines.length + 1}
      aria-expanded={node.doc ? undefined : !fold}
      aria-current={active ? 'page' : undefined}
      tabIndex={0}
      draggable={false}
      onPointerDown={(e) => {
        if (!selecting) actions.current.start(e)
      }}
      className={'treeRow ' + (!lines ? 'db ' : '') + (node.doc ? 'leaf ' : '') + selection}
      style={{ '--depth': lines.length } as React.CSSProperties}
      title={title}
      onClick={(e) => {
        if (!node.doc || e.detail < 2) actions.current.select(e, node)
      }}
      onDoubleClick={(e) => {
        if (selecting || e.ctrlKey || e.shiftKey || (e.target as Element).closest('button,input')) return
        actions.current.rename(node)
      }}
      onKeyDown={(e) => actions.current.key(e, node)}
      onContextMenu={(e) => actions.current.context(e, node)}
    >
      <Branch lines={lines} file={!!node.doc} fold={fold} />
      {selecting && node.doc && (
        <button
          type="button"
          tabIndex={-1}
          className="pickDoc"
          role="checkbox"
          aria-checked={!!selection}
          aria-label={label}
        >
          {selection ? <SquareCheck /> : <Square />}
        </button>
      )}
      {editing ? <Rename entry={node} /> : <span>{label}</span>}
      {synced && !editing && (
        <i className="cloudMark" aria-label="已加入坚果云同步" title="已加入坚果云同步">
          <Cloud />
        </i>
      )}
      {!node.doc && (
        <Btn
          popup
          label="更多操作"
          aria-expanded={menuOpen}
          cls="hover"
          onClick={(e) => actions.current.context(e, node)}
        >
          <MoreHorizontal />
        </Btn>
      )}
    </div>
  )
})

async function copy(ids: string[], paths = false) {
  const files = ids.map((id) => meta(id).path)
  if (paths) await copyText(files.join('\r\n'))
  else await host('copy', { files })
  toast('已复制 ' + files.length + ' 个' + (paths ? '路径' : '文件'))
}
async function remove(nodes: Entry[]) {
  const documents = new Set(flatten(nodes).flatMap(({ node }) => (node.doc ? [node.doc] : [])))
  if (
    !(await ask(
      '从文档库移除',
      '将移除所选条目及下级分类，涉及 ' + documents.size + ' 份文档。原件、图片和私人笔记均保留。',
      undefined,
      ['移除', '取消'],
    ))
  )
    return
  if (treeBusy()) return
  remember('撤销移除')
  for (const id of documents) if (meta(id)) meta(id).removedFromLibrary = true
  s.tree = prune(
    s.tree,
    nodes.map((x) => x.id),
  )
  ui.selected = []
  change()
}

function deleteFiles(ids: string[]): Parameters<typeof menu>[2][number] {
  return ['永久删除原文件…', () => confirmLocalDelete(ids), undefined, undefined, undefined, true]
}

function documentItems(id: string, pane?: Pane) {
  const m = meta(id),
    d = docs[id],
    entry = managed(id)
  const items: Parameters<typeof menu>[2] = []
  if (!m) return items
  // A library row may never have been opened or may have a stale clean
  // cache. Refresh that target only, without changing the current view.
  async function withDocument(action: () => unknown) {
    const visible = panes(s.layout).some((p) => p.doc === id)
    if (!visible) await load(id, true)
    const target = docs[id]
    if (!visible && target?.readError) return toast(target.readError)
    if (!target || target.missing) return toast(target?.error || '文件无法读取，请重新定位')
    return action()
  }
  if (m.path) {
    if (!entry && !d?.missing) items.push(['加入文档库', () => addCurrent(id)])
    items.push(
      ['编辑文档标签', () => editTags(id)],
      d?.missing ? ['重新定位', () => relink(id)] : ['在文件资源管理器中打开', () => reveal(id)],
    )
    if (!d?.missing)
      items.push(
        [
          '重命名',
          async () => {
            if (entry && document.getElementById(entry.id)) return beginRename(entry)
            const name = await ask('重命名', m.name, stem(m.name))
            if (name?.trim()) await renameFile(id, name.trim())
          },
          'F2',
          () => !!docs[id]?.busy,
        ],
        null,
        ['复制文件', () => copy([id])],
      )
    items.push(['复制完整路径', () => copy([id], true)], null)
  }
  if (!d?.missing && !d?.busy) {
    if (!m.path || dirty(d))
      items.push([
        m.path ? '保存' : '保存…',
        () => save(id, 'save'),
        hint('save', s.shortcuts),
        () => !!d?.busy || (!!m.path && !dirty(d)),
      ])
    if (m.path)
      items.push([
        '另存为…',
        () => withDocument(() => save(id, 'copy')),
        hint('saveAs', s.shortcuts),
        () => !!docs[id]?.busy,
      ])
  }
  if (!d?.missing)
    items.push(['导出…', () => withDocument(() => openExport(id)), hint('export', s.shortcuts)], null)
  if (cloud.user && m.path && !d?.missing) {
    if (isSynced(m))
      items.push(
        ['管理同步…', () => showCloud(m.cloud?.id)],
        ['移到云端回收站…', () => trashCloud(id), undefined, () => cloud.busy],
      )
    else if (!m.cloud) items.push(['加入坚果云同步…', () => addCloud(id)])
  }
  if (entry) items.push(['从文档库移除', () => remove([entry])])
  if (m.path && !d?.missing) items.push(deleteFiles([id]))
  items.push(null, [
    pane && panes(s.layout).length > 1 ? '关闭此分区' : '关闭文档',
    () => {
      if (pane && pane.doc === id && panes(s.layout).includes(pane)) return close(pane)
    },
    hint('close', s.shortcuts),
    () => !pane || pane.doc !== id || !panes(s.layout).includes(pane),
  ])
  return items
}

export function fileMenu(p: Pane, x: number, y: number, anchor?: HTMLElement) {
  if (docs[p.doc]) menu(x, y, documentItems(p.doc, p), anchor)
}

export function Library() {
  const layout = layoutTree(ui.pendingTree ?? s.tree)
  const { rows } = layout
  const drag = useTreeDrag(layout, addFiles)
  const last = useRef(''),
    click = useRef<{ node: Entry; undo: () => void } | null>(null)
  const current = active().doc
  const chosen = new Set(ui.selected)
  const selectedNodes = chosen.size
    ? flatten(s.tree)
        .map((x) => x.node)
        .filter((n) => chosen.has(n.id))
    : []
  const docIds = [...new Set(selectedNodes.flatMap((n) => (n.doc ? [n.doc] : [])))]
  const available = (ids: string[]) =>
    ids.filter((id) => meta(id)?.path && !meta(id).cloud && !docs[id]?.missing)
  const add = (ids: string[]) => (cloud.user ? addCloud(...available(ids)) : showCloud())
  const eligible = available(docIds)
  const ready = docIds.length > 0 && docIds.every((id) => meta(id)?.path && !docs[id]?.missing)
  function more(e: React.MouseEvent<HTMLButtonElement>) {
    const target = e.currentTarget
    const box = target.getBoundingClientRect()
    const items: Parameters<typeof menu>[2] = [
      ['复制文件', () => copy(docIds), undefined, () => !ready],
      ['复制完整路径', () => copy(docIds, true)],
      ['从文档库移除', () => remove(selectedNodes.filter((n) => n.doc))],
    ]
    const links = new Set(docIds.map((id) => (isSynced(meta(id)) ? meta(id).cloud?.id : undefined)))
    const files = cloud.library.filter((f) => links.has(f.id) && f.local)
    if (files.length && files.length === docIds.length)
      items.push(null, [
        '删除云端副本…',
        () => eraseCloud(files[0], ...files.slice(1)),
        undefined,
        () => cloud.busy,
        undefined,
        true,
      ])
    menu(box.left, box.bottom, items, target)
  }
  function finishSelection() {
    ui.selecting = false
    ui.selected = []
    last.current = ''
    emit()
  }
  useEffect(() => {
    if (!ui.selecting) return
    last.current = ''
    const end = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !ui.menu && !ui.question && !ui.settings && !ui.deleting.length)
        finishSelection()
    }
    window.addEventListener('keydown', end)
    return () => window.removeEventListener('keydown', end)
  }, [ui.selecting])
  function visit(n: Entry) {
    const p = active()
    if (!n.doc) {
      cancelOpen(p)
      ui.selected = [n.id]
      n.fold = !n.fold
      change()
      return
    }
    if (p.doc === n.doc && !docs[n.doc]?.missing) {
      cancelOpen(p)
      if (ui.selected.length) {
        ui.selected = []
        emit()
      }
      return
    }
    const choice = (ui.selected = [n.id])
    // Cached reads can commit on this turn. For a disk read, draw just the
    // intended row, and restore the previous document on a cancelled save.
    const { task: opening, undoClick } = openTreeDocument(n.doc, p)
    click.current = { node: n, undo: undoClick }
    if (ui.selected === choice) emit()
    opening.catch(warn).finally(() => {
      if (ui.selected === choice) {
        ui.selected = []
        emit()
      }
    })
  }
  function select(e: React.MouseEvent | React.KeyboardEvent, n: Entry) {
    if (ui.rename) return
    click.current = null
    if (ui.selecting && !n.doc) {
      n.fold = !n.fold
      change()
      return
    }
    const anchor = e.shiftKey
      ? rows.findIndex((x) => (last.current ? x.node.id === last.current : x.node.doc === current))
      : -1
    if (e.shiftKey && anchor >= 0) {
      const b = rows.findIndex((x) => x.node === n)
      const range = rows.slice(Math.min(anchor, b), 1 + Math.max(anchor, b))
      const next = range.filter((x) => !ui.selecting || x.node.doc).map((x) => x.node.id)
      ui.selected = ui.selecting ? [...new Set([...ui.selected, ...next])] : next
    } else {
      last.current = n.id
      if (!e.ctrlKey && !ui.selecting) return visit(n)
      const base =
        ui.selecting || ui.selected.length
          ? ui.selected
          : rows.filter((row) => row.node.doc === current).map((row) => row.node.id)
      ui.selected = base.includes(n.id) ? base.filter((id) => id !== n.id) : [...base, n.id]
    }
    cancelOpen(active())
    emit()
  }
  function context(e: React.MouseEvent, n: Entry) {
    e.preventDefault()
    e.stopPropagation()
    cancelOpen(active())
    ui.selected = ui.selected.includes(n.id) ? [...ui.selected] : [n.id]
    const nodes = chosen.has(n.id) ? selectedNodes : [n],
      ids = nodes.filter((x) => x.doc).map((x) => x.doc!)
    const unavailable = ids.some((id) => docs[id]?.missing)
    const items: Parameters<typeof menu>[2] = []
    if (nodes.length === 1) {
      if (n.doc) {
        const id = n.doc
        const target = active().doc === id ? active() : panes(s.layout).find((p) => p.doc === id)
        return menu(e.clientX, e.clientY, documentItems(id, target))
      }
      items.push(
        ['新建文档', () => create(n)],
        ['新建文件夹', () => addGroup(n)],
        [
          '加入本机文档',
          async () => {
            const paths = await choose()
            if (paths.length) await addFiles(paths, n)
          },
        ],
      )
      if (n.id !== homeId && !unavailable)
        items.push(
          [
            '重命名',
            () => {
              ui.rename = n.id
              emit()
            },
            'F2',
          ],
          null,
        )
    }
    if (ids.length) {
      if (!unavailable) items.push(['复制文件', () => copy(ids)])
      if (available(ids).length) items.push(['加入坚果云同步…', () => add(ids)])
      items.push(['复制完整路径', () => copy(ids, true)], null)
    }
    if (!nodes.some((n) => n.id === homeId)) items.push(['从文档库移除', () => remove(nodes)])
    if (!unavailable && ids.length === nodes.length) items.push(deleteFiles(ids))
    if (items.length)
      menu(e.clientX, e.clientY, items, e.type === 'click' ? (e.currentTarget as HTMLElement) : undefined)
  }
  function rename(n: Entry) {
    if (click.current?.node === n) click.current.undo()
    click.current = null
    beginRename(n)
  }
  function key(e: React.KeyboardEvent, n: Entry) {
    if (e.target !== e.currentTarget || e.altKey) return
    if (e.key === 'F2' && !ui.selecting) return beginRename(n)
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault()
      if (!e.repeat) select(e, n)
    }
    if (e.key.startsWith('Arrow') || e.key === 'Home' || e.key === 'End') {
      e.preventDefault()
      const right = e.key === 'ArrowRight',
        left = e.key === 'ArrowLeft'
      if (!n.doc && ((right && n.fold) || (left && !n.fold))) return visit(n)
      const index = rows.findIndex((row) => row.node === n)
      const next = right
        ? n.children[0]?.id
        : left
          ? rows[index].parents.at(-1)
          : rows[
              e.key === 'Home'
                ? 0
                : e.key === 'End'
                  ? rows.length - 1
                  : index + (e.key === 'ArrowUp' ? -1 : 1)
            ]?.node.id
      if (next) document.getElementById(next)?.focus()
    }
  }
  const handlers = { start: drag.start, select, rename, key, context }
  const actions = useRef<TreeActions>(handlers)
  // Stable event forwarding with the layout and selection from the last commit.
  React.useLayoutEffect(() => {
    actions.current = handlers
  })
  const menuId = ui.menu?.anchor?.closest('.treeRow')?.id
  return (
    <Sidebar
      tools={
        <>
          <button
            className="libraryPick"
            title={ui.selecting ? '取消多选' : '多选'}
            aria-label={ui.selecting ? '取消多选' : '多选'}
            aria-pressed={ui.selecting}
            onClick={() => (ui.selecting ? finishSelection() : selectDocuments())}
          >
            <ListChecks />
            <span>{ui.selecting ? '取消' : '多选'}</span>
          </button>
          {ui.previous && !ui.selecting && (
            <Btn label={ui.previous.label} onClick={undoTree}>
              <Undo2 />
            </Btn>
          )}
          <Btn label="新建数据库" onClick={() => addGroup()}>
            <Plus />
          </Btn>
        </>
      }
    >
      <div
        className="tree scroller"
        role="tree"
        aria-label="文档目录"
        aria-busy={!!ui.pendingTree}
        aria-multiselectable="true"
        {...drag.events}
        style={
          {
            '--row-h': rowHeight + 'px',
            '--row-gap': rowGap + 'px',
            '--root-gap': rootGap + 'px',
          } as React.CSSProperties
        }
        onContextMenu={(e) => {
          e.preventDefault()
          menu(e.clientX, e.clientY, [
            ['新建数据库', () => addGroup()],
            ['加入本机文档', async () => addFiles(await choose())],
          ])
        }}
      >
        <div className="treeLayer" role="presentation">
          <div className="treeBase" role="presentation">
            {rows.map(({ node: n, lines }) => {
              const m = n.doc ? meta(n.doc) : undefined
              const selected = chosen.has(n.id)
              const selection = selected
                ? chosen.size > 1
                  ? 'chosen batch'
                  : 'chosen'
                : !ui.selecting && n.doc === current && !chosen.size
                  ? 'current'
                  : ''
              return (
                <LibraryItem
                  key={n.id}
                  node={n}
                  lines={lines}
                  label={m?.name ?? n.name}
                  synced={isSynced(m)}
                  title={m?.path ?? n.name}
                  fold={n.fold}
                  active={n.doc === current}
                  editing={ui.rename === n.id}
                  selecting={ui.selecting}
                  selection={selection}
                  menuOpen={menuId === n.id}
                  actions={actions}
                />
              )
            })}
          </div>
          <TreeProjection ref={drag.paint} />
          {drag.pointerLayer}
        </div>
      </div>
      {(ui.selecting || docIds.length > 1) && (
        <div className="multi">
          <span>已选 {docIds.length} 篇</span>
          {ui.selecting && (
            <button
              className="pickAll"
              onClick={() => {
                const visible = rows.filter((x) => !!x.node.doc).map((x) => x.node.id)
                ui.selected = visible.every((id) => chosen.has(id))
                  ? []
                  : [...new Set([...ui.selected, ...visible])]
                emit()
              }}
            >
              {rows.some((x) => x.node.doc && !chosen.has(x.node.id)) ? '全选' : '清空'}
            </button>
          )}
          {ui.selecting && (
            <button className="pickAll" disabled={!docIds.length} aria-haspopup="menu" onClick={more}>
              更多
              <MoreHorizontal />
            </button>
          )}
          {!ui.selecting && !docIds.some((id) => docs[id]?.missing) && (
            <Btn label="复制文件" onClick={() => copy(docIds)}>
              <Copy />
            </Btn>
          )}
          {!ui.selecting && (
            <Btn label="复制完整路径" onClick={() => copy(docIds, true)}>
              <Link2 />
            </Btn>
          )}
          {ui.selecting && (
            <button className="pickDelete" disabled={!ready} onClick={() => confirmLocalDelete(docIds)}>
              删除本机文件
            </button>
          )}
          <button
            className="primary pickSync"
            onClick={() => add(docIds)}
            disabled={!!cloud.busy || !eligible.length}
          >
            {docIds.length && docIds.every((id) => isSynced(meta(id)))
              ? '已同步'
              : cloud.user
                ? '加入同步'
                : '连接坚果云'}
          </button>
        </div>
      )}
    </Sidebar>
  )
}
type Candidate = Asset & { id: string; checked: boolean }
export function DeleteDialog() {
  const ids = ui.deleting
  const [pics, setPics] = useState<Candidate[]>([]),
    [hashes, setHashes] = useState<Record<string, string>>({}),
    [withPics, setWith] = useState(false),
    [busy, setBusy] = useState(true)
  const [failed, setFailed] = useState<{ id: string; reason: string; path: string; pic?: Candidate }[]>([])
  const all = () =>
    Object.values(s.records)
      .map((m) => m.path)
      .filter(Boolean)
  const close = () => {
    ui.deleting = []
    emit()
  }
  useEffect(() => {
    ;(async () => {
      const candidates: Candidate[] = [],
        hash: Record<string, string> = {}
      for (const id of ids) {
        const m = meta(id)
        try {
          const disk = await host('read', { path: m.path })
          hash[id] = disk.hash
          for (const a of m.assets)
            if (
              disk.text.includes(base(a.path)) &&
              !Object.values(docs).some(
                (d) => !ids.includes(d.id) && dirty(d) && d.text.includes(base(a.path)),
              ) &&
              (await host('exclusive', { ...a, all: all(), remove: ids.map((i) => meta(i).path) }))
            )
              candidates.push({ ...a, id, checked: true })
        } catch {}
      }
      setHashes(hash)
      setPics(candidates)
      setBusy(false)
    })()
  }, [])
  async function execute() {
    if (treeBusy()) return
    setBusy(true)
    const errors: typeof failed = [],
      gone: string[] = []
    const todo = failed.length
      ? failed
      : ids.map((id) => ({ id, path: meta(id).path, reason: '', pic: undefined as Candidate | undefined }))
    for (const { id, path, pic } of todo) {
      try {
        if (pic) {
          await host('delete', { ...pic, all: all() })
          continue
        }
        if (inserting(docs[id])) throw Error('正在插入内容或保存图片，请稍后再删除')
        if (dirty(docs[id]) || docs[id]?.busy) throw Error('请先保存尚未写入的内容')
        await host('delete', { path, hash: hashes[id] })
        removedLocally(meta(id))
        gone.push(id)
      } catch (e) {
        errors.push({ id, path, pic, reason: String(e) })
      }
    }
    ui.previous = null
    const released = gone.some((id) => meta(id)?.cloud)
    forget(gone)
    if (released) {
      await persist().catch(warn)
      if (cloud.user && !s.cloudPaused && !cloud.busy) void sync(undefined, { automatic: true })
    }
    if (withPics)
      for (const pic of pics.filter((x) => x.checked && gone.includes(x.id))) {
        try {
          await host('delete', { ...pic, all: all() })
        } catch (e) {
          errors.push({ id: pic.id, path: pic.path, pic, reason: String(e) })
        }
      }
    if (!errors.length) {
      ui.selecting = false
      close()
      toast('本机文件已删除')
    } else {
      setFailed(errors)
      setBusy(false)
    }
  }
  const valid = ids.filter((id) => meta(id))
  return (
    <Modal
      title={failed.length ? '以下项目未处理' : '永久删除 ' + ids.length + ' 份原文件？'}
      close={() => {
        if (!busy) close()
      }}
    >
      {failed.length ? (
        failed.map((x) => (
          <p key={x.path}>
            {x.path}
            <br />
            {x.reason}
          </p>
        ))
      ) : (
        <>
          <p className="error">本机原文件和本机笔记将永久删除，不进入回收站。</p>
          {valid.some((id) => meta(id).cloud) && (
            <p>其他设备的文件不受影响。最后一台设备删除后，云端保留 7 天。</p>
          )}
          <div className="explain">
            {valid.map((id) => (
              <p key={id}>
                {meta(id).path}　·　{meta(id).notes.length} 条笔记
              </p>
            ))}
          </div>
          <label>
            <input
              type="checkbox"
              checked={withPics}
              disabled={busy || !pics.length}
              onChange={(e) => setWith(e.target.checked)}
            />{' '}
            同时删除关联图片（{pics.length} 张）
          </label>
          <div className="explain">
            {pics.map((a) => (
              <label key={a.path}>
                <input
                  type="checkbox"
                  checked={a.checked}
                  disabled={!withPics}
                  onChange={(e) => {
                    a.checked = e.target.checked
                    setPics([...pics])
                  }}
                />
                {a.path}
              </label>
            ))}
          </div>
        </>
      )}
      <footer>
        <button onClick={close} disabled={busy}>
          取消
        </button>
        <button className="danger" disabled={busy} onClick={execute}>
          {busy ? '正在核对…' : failed.length ? '重试' : '永久删除'}
        </button>
      </footer>
    </Modal>
  )
}
