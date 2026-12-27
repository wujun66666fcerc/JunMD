import assert from 'node:assert/strict'
import test from 'node:test'
import { anchor, locate, positionNotes } from '../src/noteAnchors.ts'
import { quoteOffsets } from '../src/search.ts'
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

test('overlapping selections retain exact UTF-16 offsets and case through repeated prefixes', () => {
  for (const unit of ['🌙月', 'aa', 'aAb', '文档段落']) {
    const word = unit.repeat(150)
    const prefix = word + '不同' + word.toLowerCase() + '不同'
    const text = prefix + word.repeat(3) + 'a'
    const expected = []
    for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) expected.push(i)
    assert.deepEqual([...quoteOffsets(text, word)], expected)
  }
  const mark = { quote: '甲'.repeat(50000) }
  const text = '甲'.repeat(200000)
  anchor(mark, text, 63000)
  assert.equal(locate(mark, '序' + text), 63001)
  assert.equal(locate(mark, text.slice(1)), -1)
})
test('batch anchor lookup handles many same-word marks without losing their individual ordinal', () => {
  const word = '杭州'
  const text = Array.from({ length: 10000 }, (_, i) => '站区 ' + i + '：杭州，下一站上海。').join('')
  const notes = Array.from({ length: 100 }, (_, i) => {
    const start = '站区 ' + (i + 800) + '：'
    const n = { quote: word }
    anchor(n, text, text.indexOf(start) + start.length)
    return n
  })
  const expected = notes.map((n) => n.at)
  for (const prefix of ['前言', '杭州', '']) {
    positionNotes(notes, prefix + text)
    assert.deepEqual(
      notes.map((n) => n.at),
      expected.map((n) => n + prefix.length),
    )
  }
  const template = { quote: '甲' }
  const dense = '甲'.repeat(200000)
  anchor(template, dense, 1200)
  const group = Array.from({ length: 100 }, (_, i) => ({
    ...template,
    repeat: { ...template.repeat, index: template.repeat.index + i },
  }))
  positionNotes(group, '序' + dense)
  assert(group.every((n, i) => n.at === 1201 + i))
})
