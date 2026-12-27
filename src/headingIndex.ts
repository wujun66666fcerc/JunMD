import type { Block } from './markdown'

function slug(text: string) {
  return (
    text
      .trim()
      .toLowerCase()
      .replace(/[^\p{L}\p{N}\s_-]/gu, '')
      .replace(/\s+/g, '-') || text
  )
}

type Heading = { block: Block; index: number; id: string }

// A literal suffix can claim a number before a duplicate does. Count suffixes
// independently for each base while checking the complete set of used ids.
function targets(reserved?: ReadonlySet<string>) {
  const ids = new Map<string, Heading>()
  const names = new Map<string, Heading>()
  const counts = new Map<string, number>()
  function add(title: string, item: Heading) {
    const base = slug(title)
    let n = counts.get(base) ?? 0
    let id = base
    while (ids.has(id) || reserved?.has(id)) id = base + '-' + ++n
    counts.set(base, n)
    ids.set(id, item)
    if (!names.has(title)) names.set(title, item)
    return id
  }
  function find(fragment: string) {
    return ids.get(fragment) ?? names.get(fragment) ?? ids.get(slug(fragment))
  }
  return { add, find }
}

const cache = new WeakMap<Block[], { entries: Heading[]; find: (fragment: string) => Heading | undefined }>()

export function headingIndex(blocks: Block[]) {
  const cached = cache.get(blocks)
  if (cached) return cached
  const reserved = blocks.at(-1)?.footnoteIds
  const current = targets(reserved)
  const entries: Heading[] = []
  let hasLegacy = false
  for (const [index, block] of blocks.entries()) {
    if (!block.level || !block.title) continue
    const item = { index, block, id: '' }
    item.id = current.add(block.title, item)
    if (block.legacyTitle !== undefined) hasLegacy = true
    entries.push(item)
  }

  // Before 1.10.11 the id also consumed markup and destinations. Replay
  // that numbering for lookup only. Never emit those strings into a new id.
  let legacy: ReturnType<typeof targets> | undefined
  function find(fragment: string) {
    if (reserved?.has(fragment)) return
    const match = current.find(fragment)
    if (match || !hasLegacy) return match
    if (!legacy) {
      legacy = targets()
      for (const item of entries) {
        const title = item.block.legacyTitle ?? item.block.title
        if (title) legacy.add(title, item)
      }
    }
    return legacy.find(fragment)
  }
  const result = { entries, find }
  cache.set(blocks, result)
  return result
}

export function fragmentLink(id: string) {
  // encodeURIComponent keeps parentheses, which can close a Markdown link.
  return '#' + encodeURIComponent(id).replaceAll('(', '%28').replaceAll(')', '%29')
}
