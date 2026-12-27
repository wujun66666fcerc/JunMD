import test from 'node:test'
import assert from 'node:assert/strict'
import MarkdownIt from 'markdown-it'
import { tableRows, tableEdit, fields, guardCell, excessivePadding } from '../src/table.ts'
test('Tabular clipboard respects embedded delimiters, escaped quotes and empty edges', () => {
  for (const end of ['\n', '\r', '\r\n']) {
    assert.deepEqual(tableRows('"\t"\t""' + end), [['\t', '']])
    assert.deepEqual(tableRows('"他答""好"""\t"周一' + end + '周二"' + end + '"两个\t字段"\t' + end), [
      ['他答"好"', '周一\n周二'],
      ['两个\t字段', ''],
    ])
    assert.deepEqual(tableRows('\t' + end + '\t' + end), [
      ['', ''],
      ['', ''],
    ])
    assert.deepEqual(tableRows('甲' + end + end), [['甲'], ['']])
  }
  assert.deepEqual(tableRows('甲"\t乙'), [['甲"', '乙']])
  assert.deepEqual(tableRows(''), [['']])
})
test('Uncertain clipboard boundaries must not expand an edit across other cells', () => {
  for (const value of ['"表项\n备注\t记录', '甲\t"乙\n丙', '"左"右\t中\n下', '\t"']) {
    const rows = tableRows(value)
    assert.deepEqual(rows, [[value]])
    const source = '| 姓名 | 日期 |\n| --- | --- |\n| 甲 | 明天 |\n| 乙 | 周末 |'
    assert(tableEdit(source, 1, 0, rows).text.endsWith(' | 明天 |\n| 乙 | 周末 |'))
  }
})
test('Quoted clipboard round trips all punctuation and Unicode with variable row widths', () => {
  const cells = [
    '',
    '引号"',
    '""',
    'a"b"',
    '分隔\t符',
    '多\n行',
    '👩🏽‍🔬|图',
    '\n"尾\t',
    ' 文字 ',
    '\\',
    '文'.repeat(1024),
  ]
  const rows = cells.map((_, i) => cells.slice(i))
  const tsv = rows.map((row) => row.map((v) => '"' + v.replaceAll('"', '""') + '"').join('\t')).join('\r\n')
  assert.deepEqual(tableRows(tsv), rows)
  const many = '"'.repeat(200000)
  assert.deepEqual(tableRows('"' + many + '"\t尾'), [[many.slice(100000), '尾']])
})
test('Insert or remove the first, last and only row without changing surrounding source', () => {
  const header = '名| 额 \n:---|----:'
  const body = ['一|二', '三 | 四']
  for (const n of [0, 1, 2])
    for (const suffix of ['', '\n']) {
      const lines = [header, ...body.slice(0, n)]
      const source = lines.join('\n') + suffix
      for (let row = 0; row <= n; row++) {
        for (const action of row ? ['上方插入行', '下方插入行'] : ['下方插入行']) {
          const target = action === '下方插入行' ? row + 1 : row
          const added = tableEdit(source, row, 1, action)
          const expect = lines.toSpliced(target, 0, '|  |  |').join('\n') + suffix
          assert.equal(added.text, expect)
          assert.equal(added.at, expect.indexOf('|  |  |') + 5)
          assert.equal(added.spans.length, 1)
          assert.equal(tableEdit(added.text, target, 1, '删除行').text, source)
        }
        if (!row) continue
        const removed = tableEdit(source, row, 1, '删除行')
        assert.equal(removed.text, lines.toSpliced(row, 1).join('\n') + suffix)
        assert.equal(removed.text[removed.at], n === 1 ? '额' : row === 1 ? '四' : '二')
      }
    }
})
test('Non-overlapping edits keep compact rows, leaving skipped and unchanged cells untouched', () => {
  const source = '姓名| 月 | 号\n---|:--:|--:\n赵 | 五 | 十七\n钱 | 六 | 初一\n'
  const changed = tableEdit(source, 1, 0, [
    ['孙', , '十三'],
    ['钱', '七', ''],
  ])
  assert.equal(
    changed.text,
    source.replace('赵', '孙').replace('十七', '十三').replace('六', '七').replace('初一', ' |'),
  )
  assert.equal(changed.text[changed.at], '孙')
  const spans = changed.spans
  assert.deepEqual(
    spans.map(({ from, to }) => source.slice(from, to)),
    ['赵', '十七', '六', '初一'],
  )
  let old = 0,
    at = 0
  for (const { from, to, end } of spans) {
    assert(from >= old)
    assert.equal(changed.text.slice(at, at + from - old), source.slice(old, from))
    old = to
    at = end
  }
  assert.equal(changed.text.slice(at), source.slice(old))
})
test('Editing an unbordered cell cannot end its table or merge with its neighbor', () => {
  const md = new MarkdownIt()
  for (const line of ['甲', '甲|乙', '甲 | 乙', ' 甲 | 乙|丙']) {
    const field = fields(line)[0]
    for (const text of [
      '',
      '1.',
      '-',
      '+ ',
      '*',
      '_ _ _',
      '3)',
      '----',
      '~~~',
      '\x60\x60\x60',
      '> 引用',
      '# 标题',
      '1. 清单',
      '    缩进',
      'C:\\',
    ]) {
      const edit = guardCell(line, field, { from: field.start, to: field.end, text })
      const body = line.slice(0, edit.from) + edit.text + line.slice(edit.to)
      const tokens = md.parse('a|b|c\n--|--|--\n' + body + '\n末|行|尾', {})
      assert.equal(tokens.filter((t) => t.type === 'tr_open').length, 3, body)
      assert.equal(fields(body).length, fields(line).length, body)
    }
  }
})
test('Only newly generated padding counts against the renderer budget', () => {
  const col = Array(600).fill(['上'])
  const full = Array(200).fill('下')
  assert.equal(excessivePadding(2, 2, 1, 0, col.with(-1, full)), true)
  assert.equal(excessivePadding(2, 2, 1, 0, Array(600).fill(full)), false)
  assert.equal(excessivePadding(2, 60000, 0, 1, [['a', 'b', 'c']]), true)
  assert.equal(excessivePadding(2, 60000, 0, 1, [['a']]), false)
  assert.equal(excessivePadding(1, 1, 0, 0, Array(100001).fill(['内', '外'])), false)
  assert.equal(excessivePadding(1, 1, 0, 0, Array(100001).fill([, '外'])), false)
  assert.equal(excessivePadding(1, 1, 0, 0, Array(100002).fill([, '外'])), true)
})
