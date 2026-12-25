import { homeId, uid, type Entry } from './model.ts'

// Each document's folder has an independent logical clock so a move on one
// computer and a text edit on another can both be applied.
export type Location = { tick: number; path: string[] }
export type Places = Record<string, Location>

export function validPath(path: string[]) {
  return (
    Array.isArray(path) &&
    path.length > 0 &&
    path.length <= 100 &&
    path.every(
      (name) =>
        typeof name === 'string' &&
        name.length > 0 &&
        name.length <= 255 &&
        name === name.trim() &&
        !/[<>:"/\\|?*\x00-\x1f\u202a-\u202e\u2066-\u2069]|\.$/.test(name) &&
        !/^(CON|PRN|AUX|NUL|CONIN\$|CONOUT\$|COM[0-9¹²³]|LPT[0-9¹²³]) *(\.|$)/i.test(name),
    )
  )
}
export function locations(library: Record<string, { folders: Places }>) {
  const latest: Places = {}
  for (const writer of Object.keys(library).sort()) {
    for (const [id, v] of Object.entries(library[writer].folders)) {
      if (!latest[id] || v.tick > latest[id].tick) latest[id] = v
    }
  }
  return latest
}
export function paths(tree: Entry[]) {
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
export function destination(tree: Entry[], path: string[]) {
  let list = tree
  let parent = tree[0]
  for (const name of path) {
    let node = list.find((n) => !n.doc && n.name.toLowerCase() === name.toLowerCase())
    if (!node) {
      node = { id: uid(), name, children: [], cloudFolder: true }
      list.push(node)
    } else if (node.id !== homeId && node.name !== name && node.cloudFolder) node.name = name
    parent = node
    list = node.children
  }
  return parent
}

// Keep existing node IDs, local-only siblings, folds and user-created empty
// folders. Only prune empty folders created by a previous cloud download.
export function relocate(tree: Entry[], targets: Map<string, string[]>) {
  const picked: Entry[] = []
  function collect(nodes: Entry[]): Entry[] {
    return nodes.flatMap((n) => {
      if (n.doc) {
        if (!targets.has(n.doc)) return [n]
        picked.push(n)
        return []
      }
      const children = collect(n.children)
      if (n.cloudFolder && n.children.length && !children.length && n.id !== homeId) return []
      return [{ ...n, children }]
    })
  }
  const next = collect(tree)
  for (const n of picked) destination(next, targets.get(n.doc!)!).children.push(n)
  return next
}
