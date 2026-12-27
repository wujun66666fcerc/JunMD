import { test } from 'node:test'
import assert from 'node:assert/strict'
import { layoutParts } from '../src/textRuns.ts'

test('long layout runs keep all source units and never cut a grapheme', () => {
  assert.equal(layoutParts('正常长度。'), '正常长度。')
  for (const flat of ['x'.repeat(32769), '甲乙。'.repeat(18000)]) assert.equal(layoutParts(flat), flat)
  const segmenter = new Intl.Segmenter()
  for (const body of [
    '🌙 甲1é👩🏽‍🔬🇨🇳 हिन्दी  \t月\r\n'.repeat(1800),
    'e' + '\u0301'.repeat(14000) + '文字',
    'x'.repeat(32769) + '字',
    'مرحبا بكم こんにちは世界'.repeat(700),
  ]) {
    const parts = layoutParts(body)
    assert.deepEqual(Array.isArray(parts), true)
    assert.equal(parts.join('') === body, true)
    const segments = segmenter.segment(body)
    let at = 0
    for (const part of parts) {
      assert(part.length)
      assert.equal(segments.containing(at).index, at)
      if (part.length > 4096) assert(part.startsWith('e') && part.includes('\u0301'))
      at += part.length
    }
  }
})
