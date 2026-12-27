import type { Entry } from './model'

// Keep logical hit tests independent of CSS animation and pointer interception.
// Both the list and drag preview use the same gaps. Root rows get 3px extra.
export const rowHeight = 33
export const rowGap = 1
export const rootGap = 4
export type TreeRow = {
  node: Entry
  parents: string[]
  lines: string
  top: number
  position: number
  siblings: number
  next?: string
  carried: boolean
}
export function layoutTree(tree: Entry[], roots?: Set<string>) {
  const rows: TreeRow[] = []
  let y = 0
  function add(items: Entry[], parents: string[], lines: string, inside: boolean) {
    for (let i = 0; i < items.length; i++) {
      const node = items[i]
      const branch = parents.length ? lines + (i === items.length - 1 ? '0' : '1') : ''
      const carried = inside || !!roots?.has(node.id)
      y += parents.length ? rowGap : rootGap
      rows.push({
        node,
        parents,
        lines: branch,
        top: y,
        position: i + 1,
        siblings: items.length,
        next: items[i + 1]?.id,
        carried,
      })
      y += rowHeight
      if (!node.fold && node.children.length) add(node.children, [...parents, node.id], branch, carried)
    }
  }
  add(tree, [], '', false)
  return { tree, rows, height: y + rowGap }
}

export type TreeLayout = ReturnType<typeof layoutTree>
export type Placement = { parent: string; before?: string; inside?: string }

// First row whose bottom is below y. The same routine windows the preview and
// picks a destination while scrolling, including sub-pixel scroll offsets.
export function rowAt(rows: TreeRow[], y: number) {
  let lo = 0,
    hi = rows.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (rows[mid].top + rowHeight <= y) lo = mid + 1
    else hi = mid
  }
  return lo
}

// A heading and the slot immediately below it are the same destination.
// Only the top seam is reserved for "before" when that level accepts the payload.
export function slotAt(row: TreeRow, y: number, files: boolean, home: string): Placement {
  const { node, parents, top, next } = row
  const local = y - top
  if (!node.doc && (local >= 6 || node.id === home || (!parents.length && files))) {
    return { parent: node.id, inside: node.id, before: node.children[0]?.id }
  }
  return { parent: parents.at(-1) ?? '', before: local < rowHeight / 2 ? node.id : next }
}

// At the end of a branch its ancestor guides give access to outer levels.
// Never skip past visible children to put something after a whole subtree.
export function branchEnd(
  row: TreeRow,
  following: TreeRow | undefined,
  depth: number,
  files: boolean,
): Placement | undefined {
  if (depth < Number(files) || depth >= row.parents.length || (following && following.parents.length > depth))
    return
  return {
    parent: row.parents[depth - 1] ?? '',
    before: following?.parents.length === depth ? following.node.id : undefined,
  }
}

// Resolve a visible gap separately from the row under it. A source row can
// itself be the last child of a branch. Its bottom edge still belongs to
// the parent levels, even though dropping onto its contents is forbidden.
export const tailReach = 3 * (rowHeight + rowGap)
export function endAt(
  layout: TreeLayout,
  index: number,
  y: number,
  depth: number,
  files: boolean,
  roots: Set<string>,
): Placement | undefined {
  const { rows, tree } = layout
  const row = rows[index]
  if (!row) {
    const last = tree.at(-1)
    if (!last || y - layout.height + rowGap >= tailReach) return
    if (!files && (depth === 0 || roots.has(last.id))) return { parent: '' }
    // A closed database has no visible end. Dropping on its heading
    // explicitly expands it instead of silently appending off screen.
    if (last.fold && last.children.length) return
    return { parent: last.id }
  }
  if (y < row.top && !row.parents.length && index > 0 && files) {
    const previous = rows[index - 1]
    if (previous.parents.length) return { parent: previous.parents[0] }
  }
  if (y < row.top + rowHeight - 7) return
  const following = rows[index + 1]
  const outer = branchEnd(row, following, depth, files)
  if (outer) return outer
  if (row.node.doc && row.parents.length > 1 && !following?.parents.length) return { parent: row.parents[0] }
}
