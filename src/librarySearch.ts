import { firstMatch, matchOffsets } from './search.ts'
import { excerptEdge } from './graphemes.ts'
import { stem, type Meta } from './model.ts'

export type Result = {
  id: string
  path: string
  snippet: string
  offset?: number
  highlight?: number
  note?: string
  labels?: string[]
}
export type Source = { id: string; path: string }

export type CatalogEntry = { record: Meta; path: string; parents: string[] }

// A memo can be much longer than its one-line result. Keep the original
// offset so neither ellipsis can appear as a match.
export function noteExcerpt(text: string, word: string, at = firstMatch(text, word)) {
  const start = at > 30 ? excerptEdge(text, at - 24) : 0
  const end = excerptEdge(text, at < 0 ? 96 : at + word.length + 52, true)
  const snippet = (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : '')
  return { snippet, highlight: at - start + Number(start > 0) }
}

function queryTokens(word: string) {
  const parts = word.trim().split(/\s+/).filter(Boolean)
  return parts.length > 1 ? parts : word ? [word] : []
}
function firstMultiMatch(text: string, word: string) {
  const tokens = queryTokens(word)
  if (!tokens.length) return -1
  let earliest = -1
  for (const tok of tokens) {
    const at = firstMatch(text, tok)
    if (at < 0) return -1
    if (earliest < 0 || at < earliest) earliest = at
  }
  return earliest
}
export function searchCatalog(entries: CatalogEntry[], word: string, folder: string, tag: string) {
  const exact: Result[] = [],
    prefix: Result[] = [],
    other: Result[] = [],
    tags: Result[] = [],
    notes: Result[] = [],
    files: Source[] = []
  const tokens = queryTokens(word)
  const tagged = (name: string) => tokens.some((tok) => firstMatch('#' + name, tok) >= 0)
  for (const { record: m, path, parents } of entries) {
    if (folder && !parents.includes(folder)) continue
    const id = m.id
    if (!tag || m.tags.includes(tag)) {
      const at = firstMultiMatch(m.name, word)
      const combinedMatch =
        tokens.length > 1 && tokens.every((tok) => firstMatch(m.name + ' ' + m.tags.map((t) => '#' + t).join(' '), tok) >= 0)
      let group: Result[] | undefined
      if (!word || at > 0) group = other
      else if (at === 0)
        group = word.length === m.name.length || word.length === stem(m.name).length ? exact : prefix
      else if (combinedMatch || m.tags.some(tagged)) {
        if (tokens.length <= 1 || combinedMatch) group = tags
      }
      group?.push({ id, path, snippet: m.tags.length ? '' : m.path, labels: m.tags })
      if (word) files.push({ id, path })
    }
    for (const n of m.notes) {
      if (tag && !n.tags.includes(tag)) continue
      const text = n.quote + '  ' + n.memo
      const at = firstMultiMatch(text, word)
      const tagText = n.tags.map((t) => '#' + t).join(' ')
      const allHit =
        tokens.length > 0 && tokens.every((tok) => firstMatch(text + ' ' + tagText, tok) >= 0)
      if (word && !allHit) continue
      const group = word ? notes : other
      group.push({ id, path, ...noteExcerpt(text, tokens[0] ?? word, at), note: n.id, labels: n.tags })
    }
  }
  return { hits: exact.concat(prefix, other, tags, notes), files }
}

// A background writer can move a passage between the results list and
// opening the file. A changed, ambiguous result needs a new selection.
export function locateResult(text: string, hit: Result, word: string) {
  const { offset, highlight, snippet } = hit
  if (offset === undefined || highlight === undefined) return
  if (text.startsWith(snippet, offset - highlight)) return offset
  const start = text.indexOf(snippet)
  if (start !== -1 && text.indexOf(snippet, start + 1) === -1) return start + highlight
  const needle = queryTokens(word)[0] ?? word
  const matches = matchOffsets(text, needle)
  const first = matches.next()
  if (!first.done && matches.next().done) return first.value
}

// A slice can retain the entire document in WebView2. Copy sparse excerpts
// and keep a single source for dense hits instead of thousands of objects.
type Body = Result | (Source & { text: string })
export type Results = { word: string; quick: Result[]; bodies: Body[]; count: number }
function excerpt(file: Source, text: string, word: string, offset: number, copy = false): Result {
  const needle = queryTokens(word)[0] ?? word
  const start = excerptEdge(text, offset - 30)
  const end = excerptEdge(text, offset + needle.length + 52, true)
  const snippet = text.slice(start, end)
  return {
    id: file.id,
    path: file.path,
    snippet: copy ? Array.from(snippet).join('') : snippet,
    offset,
    highlight: offset - start,
  }
}
function collect(bodies: Body[], file: Source, text: string, word: string) {
  const tokens = queryTokens(word)
  if (tokens.length > 1) {
    for (const tok of tokens) {
      if (firstMatch(text, tok) < 0) return 0
    }
    const pos = firstMatch(text, tokens[0])
    if (pos >= 0) {
      bodies.push(excerpt(file, text, tokens[0], pos, true))
      return 1
    }
    return 0
  }
  const sparse = Math.min(512, Math.floor(text.length / (word.length + 160)))
  const positions: number[] = []
  let count = 0
  for (const pos of matchOffsets(text, word)) {
    if (count < sparse) positions.push(pos)
    count++
  }
  if (count > sparse) bodies.push({ ...file, text })
  else for (const pos of positions) bodies.push(excerpt(file, text, word, pos, true))
  return count
}
export function visibleResults(found: Results, limit: number) {
  const { word } = found
  const items = found.quick.slice(0, limit)
  if (items.length === limit) return items
  for (const file of found.bodies) {
    if (!('text' in file)) {
      items.push(file)
      if (items.length === limit) return items
      continue
    }
    for (const offset of matchOffsets(file.text, word)) {
      items.push(excerpt(file, file.text, word, offset))
      if (items.length === limit) return items
    }
  }
  return items
}

export async function scanLibrary(
  files: Source[],
  word: string,
  read: (file: Source) => Promise<string | undefined>,
  stopped: () => boolean,
  publish: (bodies: Results['bodies'], count: number, done?: boolean) => void,
) {
  const bodies: Results['bodies'] = []
  let count = 0,
    published = 0,
    last = 0,
    yieldAt = performance.now() + 12
  for (let start = 0; start < files.length; start += 4) {
    if (stopped()) return
    const batch = files.slice(start, start + 4)
    const contents = await Promise.all(batch.map(read))
    if (stopped()) return
    for (const [i, text] of contents.entries()) {
      if (!text) continue
      count += collect(bodies, batch[i], text, word)
    }
    const now = performance.now()
    if (count !== published && (!published || now - last >= 100)) {
      publish(bodies.slice(), count)
      published = count
      last = now
    }
    // An entirely open library also needs to let keystrokes through.
    if (now >= yieldAt) {
      await new Promise((resolve) => setTimeout(resolve, 0))
      yieldAt = performance.now() + 12
    }
  }
  if (!stopped()) publish(bodies, count, true)
}
