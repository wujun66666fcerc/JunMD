import assert from 'node:assert/strict'
import test from 'node:test'
import { locate } from '../src/model.ts'
import { tableEdit } from '../src/table.ts'

test('A frequent quote with no unique context stays unresolved', () => {
  const mark = { at: -1, quote: '甲', before: '乙', after: '丙' }
  const text = '甲'.repeat(200000)
  assert.equal(locate(mark, text), -1)
  assert.equal(locate(mark, text + '乙甲丙'), text.length + 1)
  assert.equal(locate(mark, '甲'), 0)
})

test('Pasting a tall table determines width without expanding the call stack', () => {
  const rows = Array(200000).fill(['甲'])
  rows[rows.length - 1] = ['乙', '丙']
  const { text } = tableEdit('| A |\n|---|\n|0|', 1, 0, rows)
  assert.ok(text.endsWith('| 乙 | 丙 |'))
})
