import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  changedRange,
  safePatchRange,
  combine,
  displacement,
  mappedOffset,
  mappedSelection,
  remapEndings,
  restoreEndings,
  reverseSpans,
  extendUndo,
} from '../src/textEdits.ts'

test('one typing gesture keeps its actual position when repeated text makes a diff ambiguous', () => {
  // Pick an arbitrary first substitution, then extend it from either end or
  // the middle. The combined inverse must restore the same original range.
  for (let from = 1; from <= 4; from++)
    for (let to = from; to <= 6; to++)
      for (let end = from; end <= 7; end++) {
        const before = '012345678'
        const after = before.slice(0, from) + 'a'.repeat(end - from) + before.slice(to)
        const undo = reverseSpans([{ from, to, end }])
        for (let a = 0; a <= end; a++)
          for (let b = Math.max(a, from); b <= after.length; b++)
            for (const inserted of ['', '甲', '🪻']) {
              const next = after.slice(0, a) + inserted + after.slice(b)
              const [span] = extendUndo(undo, [{ from: a, to: b, end: a + inserted.length }])
              assert.equal(
                next.slice(0, span.from) + before.slice(span.from, span.end) + next.slice(span.to),
                before,
              )
              assert.equal(span.from, Math.min(a, from))
            }
      }
  assert.equal(extendUndo([{ from: 1, to: 2, end: 1 }], [{ from: 3, to: 3, end: 4 }]), undefined)
  assert.equal(extendUndo([], []), undefined)
})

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
  assert.deepEqual(mappedSelection(spans, 2, 4, '前缀古松后缀与段落', '开一棵古松！后缀。'), {
    at: 3,
    end: 5,
  })
})

test('selections that lost their source cannot delete a new word or half of an emoji', () => {
  const text = '旧词待修订稿'
  const next = '旧🌱新稿'
  const changes = [{ from: 1, to: 5, end: 4 }]
  for (const [a, b] of [
    [1, 5],
    [2, 4],
    [2, 2],
    [3, 6],
  ]) {
    const range = mappedSelection(changes, a, b, text, next)
    assert.deepEqual(range, { at: 4, end: 4 })
    assert(next.slice(0, range.at).isWellFormed())
  }
  assert.deepEqual(mappedSelection(changes, 5, 6, text, next), { at: 4, end: 5 })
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

test('emptying a line between CR and LF preserves both breaks without changing other separators', () => {
  assert.equal(restoreEndings('甲\n\n乙', '\r', ['\r', '\n']), '甲\r\r\n乙')
  assert.equal(restoreEndings('甲\n\n乙', '\n', ['\r']), '甲\r\r\n乙')
  assert.equal(restoreEndings('甲\n\n乙', '\n'), '甲\n\n乙')
  const formats = ['\r', '\n', '\r\n']
  // Try all five-break sequences with every combination of blank lines.
  for (let code = 0; code < 3 ** 5; code++) {
    const endings = Array.from({ length: 5 }, (_, i) => formats[Math.floor(code / 3 ** i) % 3])
    for (let mask = 0; mask < 16; mask++) {
      const lines = Array.from({ length: 6 }, (_, i) =>
        i > 0 && i < 5 && mask & (1 << (i - 1)) ? '文🌷' : '',
      )
      const text = lines.join('\n')
      const disk = restoreEndings(text, '\n', endings)
      assert.equal(disk.replace(/\r\n?/g, '\n'), text)
      const actual = disk.match(/\r\n?|\n/g)
      for (const [i, sep] of endings.entries()) {
        if (i && !lines[i] && endings[i - 1] === '\r' && sep === '\n') continue
        assert.equal(actual[i], sep)
      }
    }
  }
})

test('safePatchRange keeps UTF-16 surrogate pairs whole across sibling emoji and CJK Ext-B edits', () => {
  for (const [before, after] of [
    ['prefix 😀 suffix', 'prefix 😁 suffix'],
    ['𠀀', '𠀁'],
    ['a𠀀b', 'a𠐀b'],
    ['😀', '🙏'],
  ]) {
    const [from, to] = safePatchRange(before, after)
    const inserted = after.slice(from, to + after.length - before.length)
    assert(inserted.isWellFormed(), `lone surrogate in inserted for ${before} -> ${after}`)
    assert.equal(before.slice(0, from) + inserted + before.slice(to), after)
  }
  const [f, t] = changedRange('😀', '😁')
  assert.equal(f, 1)
  assert.equal(t, 2)
})
