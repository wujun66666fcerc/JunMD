import { combine, mappedOffset, type Patch, type Span } from './textEdits.ts'
import type { Edit } from './writing'

// Markdown table source positions are UTF-16 offsets, as are browser selection offsets.
// A single splitter is used for hit testing, typing and structural edits.
export function fields(line: string, base = 0) {
  const values: { start: number; end: number; limit: number }[] = []
  let from = 0
  for (let i = 0; i <= line.length; i++) {
    if (i < line.length && (line[i] !== '|' || line[i - 1] === '\\')) continue
    const text = line.slice(from, i)
    if (!((from === 0 || i === line.length) && !text.trim())) {
      const leading = text.length - text.trimStart().length
      const start = base + from + (text.trim() ? leading : Math.min(1, leading))
      values.push({ start, end: start + text.trim().length, limit: base + i })
    }
    from = i + 1
  }
  return values
}

// A body row need not contain a pipe. Ordinary prose can become a new
// cell if the first blank after the table is filled or removed.
export function tableGap(text: string, block: { type: string; to: number } | undefined, at: number) {
  return (
    block?.type === 'table_open' &&
    block.to <= at &&
    text[block.to - 1] === '\n' &&
    /^[ \t]*$/.test(text.slice(block.to, at))
  )
}

export const tableCommands = [
  '上方插入行',
  '下方插入行',
  '删除行',
  '左侧插入列',
  '右侧插入列',
  '删除列',
  '左对齐',
  '居中对齐',
  '右对齐',
  '删除表格',
] as const
export type Command = (typeof tableCommands)[number]
export const emptyTable = '| 标题 | 标题 | 标题 |\n| --- | --- | --- |\n|  |  |  |'
export function cellText(value: string) {
  return value.replace(/\r\n?|[\n\t]/g, ' ').replace(/(?<!\\)\|/g, '\\|')
}
// GFM omits empty edge fields without outer pipes. A leading block
// marker can also end the table, and a final backslash escapes the next
// delimiter. Add only the missing boundary, outside the user's caret.
export function guardCell(raw: string, { start, limit }: { start: number; limit: number }, op: Edit): Edit {
  const { from, to, text } = op
  if (!(from >= start && to <= limit) || op.spans || text.includes('\n')) return op
  let edge = start
  while (edge && /[ \t]/.test(raw[edge - 1])) edge--
  const first = raw[edge - 1] !== '|'
  const last = raw[limit] !== '|'
  const escape = !last && to === limit && (text ? text.endsWith('\\') : raw[from - 1] === '\\')
  if (!first && !last && !escape) return op
  const value = raw.slice(edge, from) + text + raw.slice(to, limit)
  const empty = !value.trim()
  const left =
    first &&
    (empty ||
      /^(?: {4}| *\t|\s*(?:(?:#{1,6}|[-*+]|\d{1,9}[.)])(?:\s|$)|>|~{3}|\x60{3}|(?:[-*_]\s*){3,}$))/.test(
        value,
      ))
  const right = last && empty
  if (!left && !right && !escape) return op
  const pre = left ? '| ' + raw.slice(start, from) : ''
  const caret = empty ? (left ? start + 2 : edge + 1) : (op.caret ?? from + text.length) + (left ? 2 : 0)
  return {
    ...op,
    from: left ? start : from,
    text: pre + text + (right ? ' |' : escape ? ' ' : ''),
    caret,
    end: op.end === undefined ? undefined : op.end + (left ? 2 : 0),
    undoCaret: op.undoCaret ?? from,
    undoEnd: op.undoEnd ?? (op.undoCaret === undefined && from !== to ? to : undefined),
  }
}
// Spreadsheet text uses tab stops between cells, and may quote values
// containing newlines, tabs and literal quotes. Discard one record separator.
export function tableRows(text: string) {
  const source = text.replace(/\r\n?/g, '\n').replace(/\n$/, '')
  if (!source.includes('"')) return source.split('\n').map((row) => row.split('\t'))
  const rows: string[][] = []
  let row: string[] = [],
    start = 0,
    quoted = false
  for (let i = 0; i <= source.length; i++) {
    const c = source[i]
    if (c === '"' && i === start) {
      quoted = true
      continue
    }
    if (quoted) {
      if (c !== '"') continue
      if (source[i + 1] === '"') i++
      else if (i + 1 === source.length || source[i + 1] === '\t' || source[i + 1] === '\n') quoted = false
      else return [[source]]
      continue
    }
    if (c !== '\t' && c !== '\n' && i !== source.length) continue
    row.push(
      source[start] === '"' ? source.slice(start + 1, i - 1).replaceAll('""', '"') : source.slice(start, i),
    )
    if (c !== '\t') {
      rows.push(row)
      row = []
    }
    start = i + 1
  }
  // Unbalanced quotes give no reliable boundary. Never overwrite nearby cells.
  return quoted ? [[source]] : rows
}
// Match markdown-it's missing-cell budget before a paste expands sparse
// rows into explicit empty fields. Count only new, unfilled cells.
export function excessivePadding(width: number, height: number, row: number, col: number, rows: string[][]) {
  const next = rows.reduce((w, xs) => Math.max(w, col + xs.length), width)
  const growth = next * Math.max(height, row + rows.length) - width * height
  if (growth <= 100000) return false
  let missing = growth
  rows.forEach((xs, i) =>
    xs.forEach((_, j) => {
      if (row + i >= height || col + j >= width) missing--
    }),
  )
  return missing > 100000
}
// Table offsets (including the optional change spans) are relative to raw.
type TableEdit = { text: string; at: number; spans?: Span[] }
const lineOf = (row: number) => (row ? row + 1 : 0)
const rowText = (values: string[]) => '| ' + values.join(' | ') + ' |'

export function tableEdit(raw: string, row: number, col: number, what: Command | string[][]): TableEdit {
  if (what === '删除表格') return { text: '', at: 0 }
  const body = raw.replace(/\n$/, '')
  const lines = body.split('\n')
  const starts: number[] = []
  let pos = 0
  for (const line of lines) {
    starts.push(pos)
    pos += line.length + 1
  }
  function cells(line: number) {
    return fields(lines[line], starts[line])
  }
  const width = cells(0).length
  const line = lineOf(row)
  function place(i: number) {
    const bounds = cells(i)
    return bounds[col]?.start ?? bounds.at(-1)?.end ?? starts[i]
  }
  function apply(patches: Patch[], at: number, move = false): TableEdit {
    const edit = combine(raw, patches)
    if (!edit) return { text: raw, at }
    return {
      text: raw.slice(0, edit.from) + edit.text + raw.slice(edit.to),
      at: move ? mappedOffset(edit.spans, at) : at,
      spans: edit.spans,
    }
  }
  const blank = () => Array<string>(width).fill('')
  if (what === '下方插入行' || what === '上方插入行') {
    const dest = lineOf(Math.max(1, row + Number(what === '下方插入行')))
    const from = starts[dest] ?? raw.length
    const value = rowText(blank())
    const append = from === body.length
    const text = append ? '\n' + value : value + '\n'
    return apply([{ from, to: from, text }], fields(value, from + Number(append))[col].start)
  }
  if (what === '删除行' && row) {
    const from = starts[line] - Number(line === lines.length - 1 && body === raw)
    const to = starts[line + 1] ?? raw.length
    const next = line < lines.length - 1 ? line + 1 : lineOf(row - 1)
    return apply([{ from, to, text: '' }], place(next), true)
  }
  if (!Array.isArray(what) && what.endsWith('对齐')) {
    const { start, end } = cells(1)[col]
    const dashes = raw.slice(start, end).replaceAll(':', '')
    const text = (what === '右对齐' ? '' : ':') + dashes + (what === '左对齐' ? '' : ':')
    return apply([{ from: start, to: end, text }], place(line), true)
  }

  // Keep unrelated source and selections intact for a rectangular paste.
  // Missing cells, structural growth and ambiguous edge fields need borders.
  if (Array.isArray(what) && lineOf(row + what.length - 1) < lines.length) {
    const patches: Patch[] = []
    let fits = true
    let at = place(line)
    for (const [i, xs] of what.entries()) {
      const dest = lineOf(row + i)
      const bounds = cells(dest)
      if (col + xs.length > Math.min(width, bounds.length)) {
        fits = false
        break
      }
      for (let j = 0; j < xs.length; j++) {
        if (!(j in xs)) continue
        const field = bounds[col + j]
        const text = cellText(xs[j])
        const edit = guardCell(raw, field, { from: field.start, to: field.end, text, caret: field.start })
        if (!i && !j) at = edit.caret!
        patches.push(edit)
      }
    }
    if (fits) return apply(patches, at)
  }
  const grid = lines.map((s) => fields(s).map((f) => s.slice(f.start, f.end)))
  for (const xs of grid) while (xs.length < width) xs.push('')
  if (Array.isArray(what)) {
    const w = what.reduce((max, xs) => Math.max(max, xs.length + col), width)
    while (grid.length < row + what.length + 1) grid.push(blank())
    grid.forEach((xs, i) => {
      while (xs.length < w) xs.push(i === 1 ? '---' : '')
    })
    what.forEach((xs, i) =>
      xs.forEach((v, j) => {
        grid[lineOf(row + i)][col + j] = cellText(v)
      }),
    )
  } else if (what === '右侧插入列' || what === '左侧插入列') {
    if (what === '右侧插入列') col++
    grid.forEach((xs, i) => xs.splice(col, 0, i === 1 ? '---' : ''))
  } else if (what === '删除列' && width > 1) {
    grid.forEach((xs) => xs.splice(col, 1))
    col = Math.min(col, width - 2)
  } else return { text: raw, at: place(line) }
  const next = grid.map(rowText)
  const base = next.slice(0, line).reduce((n, s) => n + s.length + 1, 0)
  return { text: next.join('\n') + raw.slice(body.length), at: fields(next[line], base)[col].start }
}
