import assert from 'node:assert/strict'
import test from 'node:test'
import { versionDiff } from '../src/versionDiff.ts'

function inspect(a, b) {
  const { changes } = versionDiff(a, b)
  let left = 0,
    right = 0
  const marks = []
  for (const [x, y] of changes) {
    assert.ok(left <= x.from && x.from <= x.to && x.to <= a.length)
    assert.ok(right <= y.from && y.from <= y.to && y.to <= b.length)
    assert.equal(a.slice(left, x.from), b.slice(right, y.from))
    assert.equal(x.line, a.slice(0, x.from).split('\n').length)
    assert.equal(y.line, b.slice(0, y.from).split('\n').length)
    marks.push([a.slice(x.from, x.to), b.slice(y.from, y.to)])
    left = x.to
    right = y.to
  }
  assert.equal(a.slice(left), b.slice(right))
  return marks
}

test('version comparison retains trailing breaks, repeated lines and asymmetric line numbers', () => {
  assert.deepEqual(inspect('相同', '相同'), [])
  assert.deepEqual(inspect('', '\n'), [['', '\n']])
  assert.deepEqual(inspect('甲\n乙\n', '甲\n乙'), [['\n', '']])
  assert.deepEqual(inspect('甲\n乙\n丙\n四月', '甲\n加\n乙\n丙\n五月'), [
    ['', '加\n'],
    ['四', '五'],
  ])
  for (const x of ['', '\n', '重复\n', '重复\n重复\n', '\n\n尾', '  \t', 'a\nb\n']) {
    for (const y of ['', '  ', '\n', '重复\n', '尾\n', 'a\nc\nb\n']) {
      inspect(x + '相同\n' + y, y + '相同\n' + x)
    }
  }
})

test('highlight whole graphemes at either edge, including empty counterparts', () => {
  for (const [x, y] of [
    ['🎂', '🎉'],
    ['👨‍💻', '👩‍💻'],
    ['𠮷', '吉'],
    ['a\u0301', 'a\u0302'],
    ['a', 'a\u0301'],
    ['👍🏻', '👍🏾'],
  ])
    assert.deepEqual(inspect('前' + x + '后', '前' + y + '后'), [[x, y]])
})

test('large rewrites show a bounded range without losing surrounding text', () => {
  const x = '第一行\n' + '甲\n'.repeat(800) + '末尾'
  const y = '第一行\n' + '乙\n'.repeat(800) + '末尾'
  assert.equal(versionDiff(x, y).grouped, true)
  assert.equal(inspect(x, y).length, 1)
  const large = '相同\n'.repeat(350000)
  const result = versionDiff(large + '甲', large + '乙')
  assert.equal(result.grouped, true)
  assert.equal(result.changes[0][0].line, 350001)
  assert.equal(result.changes[0][1].from, large.length)
})
