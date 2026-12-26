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
  return value.replace(/\r?\n/g, ' ').replace(/(?<!\\)\|/g, '\\|')
}
export function tableEdit(raw: string, row: number, col: number, what: Command | string[][]) {
  if (what === '删除表格') return { text: '', at: 0 }
  const body = raw.replace(/\n$/, '')
  const grid = body.split('\n').map((line) => fields(line).map((f) => line.slice(f.start, f.end)))
  const width = grid[0].length
  const blank = () => Array<string>(width).fill('')
  for (const xs of grid) while (xs.length < width) xs.push('')
  const r = row ? row + 1 : 0
  if (Array.isArray(what)) {
    // A rectangular clipboard paste grows the table only if it needs room.
    const w = what.reduce((max, xs) => Math.max(max, xs.length + col), width)
    while (grid.length < row + what.length + 1) grid.push(blank())
    grid.forEach((xs, i) => {
      while (xs.length < w) xs.push(i === 1 ? '---' : '')
    })
    what.forEach((xs, i) =>
      xs.forEach((v, j) => {
        grid[row + i ? row + i + 1 : 0][col + j] = cellText(v)
      }),
    )
  } else if (what === '下方插入行' || what === '上方插入行') {
    row = Math.max(1, row + Number(what === '下方插入行'))
    grid.splice(row + 1, 0, blank())
  } else if (what === '删除行' && r > 1) {
    grid.splice(r, 1)
    row = Math.min(row, grid.length - 2)
  } else if (what === '右侧插入列' || what === '左侧插入列') {
    if (what === '右侧插入列') col++
    grid.forEach((xs, i) => xs.splice(col, 0, i === 1 ? '---' : ''))
  } else if (what === '删除列' && width > 1) {
    grid.forEach((xs) => xs.splice(col, 1))
    col = Math.min(col, width - 2)
  } else if (what.endsWith('对齐'))
    grid[1][col] = what === '左对齐' ? ':---' : what === '右对齐' ? '---:' : ':---:'
  const lines = grid.map((xs) => '| ' + xs.join(' | ') + ' |')
  const index = row ? row + 1 : 0
  const base = lines.slice(0, index).reduce((n, s) => n + s.length + 1, 0)
  const at = fields(lines[index], base)[col].start
  return { text: lines.join('\n') + raw.slice(body.length), at }
}
