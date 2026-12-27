import assert from 'node:assert/strict'
import { test } from 'node:test'
import { combine, displacement, mappedOffset, remapEndings, reverseSpans } from '../src/textEdits.ts'

test('A transaction maps untouched gaps and insertion boundaries in both directions', () => {
  const before = '123456789'
  const { from, to, text, spans } = combine(before, [
    { from: 1, to: 3, text: '🌱一' },
    { from: 4, to: 5, text: '5' },
    { from: 6, to: 6, text: '一' },
    { from: 7, to: 9, text: '' },
  ])
  assert.equal(before.slice(0, from) + text + before.slice(to), '1🌱一456一7')
  assert.equal(spans.length, 3)
  assert.equal(displacement(spans, 1, 1), 0)
  assert.equal(displacement(spans, 2, 2), undefined)
  assert.equal(displacement(spans, 3, 6), 1)
  assert.equal(displacement(spans, 3, 7), undefined)
  assert.equal(displacement(spans, 6, 6), 1)
  assert.equal(displacement(spans, 6), 2)
  const reverse = reverseSpans(spans)
  assert.deepEqual(reverseSpans(reverse), spans)
  for (const at of [0, 3, 4, 5, 6, 9]) {
    const delta = displacement(spans, at)
    assert.equal(delta + displacement(reverse, at + delta), 0)
  }
  assert.equal(combine(before, [{ from: 0, to: 9, text: before }]), undefined)
})

test('Selection excludes external insertions at both ends and follows the surviving text', () => {
  const { spans } = combine('前缀古松后缀与段落', [
    { from: 0, to: 2, text: '开' },
    { from: 2, to: 2, text: '一棵' },
    { from: 4, to: 4, text: '！' },
    { from: 6, to: 9, text: '。' },
  ])
  assert.equal(mappedOffset(spans, 2), 3)
  assert.equal(mappedOffset(spans, 4, true), 5)
  assert.equal(mappedOffset(spans, 4), 6)
  assert.equal(mappedOffset(spans, 8), 9)
  const inverse = reverseSpans(spans)
  assert.equal(mappedOffset(inverse, 3), 2)
  assert.equal(mappedOffset(inverse, 5, true), 4)
})

test('Disjoint insertions and removals retain each untouched newline, even with equal total counts', () => {
  const old = 'a\nb\nc\nd\ne\nf\n'
  const endings = ['\r', '\r\n', '\n', '\n', '\r', '\r\n']
  for (let a = 0; a <= 4; a++)
    for (let b = a + 1; b <= 5; b++)
      for (const left of ['', '\n', '\n\n'])
        for (const right of ['', '\n', '\n\n']) {
          const op = combine(old, [
            { from: 2 * a, to: 2 * a + 2, text: '甲' + left },
            { from: 2 * b, to: 2 * b + 2, text: '乙' + right },
          ])
          const next = old.slice(0, op.from) + op.text + old.slice(op.to)
          const expected = endings.flatMap((value, i) => {
            const text = i === a ? left : i === b ? right : '\n'
            return text.length ? [value, ...Array(text.length - 1).fill('\r\n')] : []
          })
          const actual = remapEndings(endings, '\r\n', old, next, op.spans)
          assert.deepEqual(actual, expected)
          if (left.length === 1 && right.length === 1) assert.equal(actual, endings)
        }
})
