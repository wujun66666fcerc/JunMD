import { limits, recordUsage, totals } from '../src/cloudTraffic.ts'
import test from 'node:test'
test('rolling local traffic bounds, reserved capacity, expiry and manual override', () => {
  const usage = { days: [], recent: [] }
  const now = 1000 * 86400000
  recordUsage(usage, { up: 399_999_999, down: 1_200_000_001, requests: 480 }, now)
  assert.deepEqual(limits(usage, true, now), { maxUp: 1, maxDown: 0, maxRequests: 0 })
  assert.deepEqual(limits(usage, false, now), {})
  assert.equal(limits(usage, true, now + 1800000).maxRequests, 480)
  assert.equal(totals(usage, now + 30 * 86400000).up, 399_999_999)
  assert.equal(totals(usage, now + 31 * 86400000).up, 0)
  usage.unlimited = true
  assert.deepEqual(limits(usage, true, now), {})
})
import assert from 'node:assert/strict'
import {
  parsePoint,
  parseStudy,
  annotationValues,
  mergeStudy,
  applyStudy,
  readingStyle,
} from '../src/cloudReading.ts'
const a = 'a'.repeat(32),
  b = 'b'.repeat(32),
  id = 'c'.repeat(32)
const note = {
  id: 'first',
  quote: '段落',
  at: 2,
  kind: 'pen',
  color: '#ffcf46',
  before: '',
  after: '',
  memo: '心得',
  tags: ['想法'],
  margin: { height: 100 },
}
const local = (memo = '心得', tags = ['待读']) =>
  annotationValues({ tags, notes: memo ? [{ ...note, memo }] : [] })
const begin = mergeStudy(a, [], [], local()).base
test('document tags and notes propagate, no machine settings, idempotent', () => {
  const doc = { tags: [], notes: [] }
  const { base, writes } = mergeStudy(b, [begin], [], annotationValues(doc))
  assert.equal(writes.length, 0)
  assert(!JSON.stringify(base).includes('height'))
  applyStudy(doc, base)
  assert.equal(doc.notes[0].memo, '心得')
  assert.deepEqual(doc.notes[0].tags, ['想法'])
  doc.notes[0].tags.push('补充')
  assert.equal(mergeStudy(b, [begin], base, annotationValues(doc)).writes.length, 1)
  assert.equal(mergeStudy(a, [begin], begin, local()).writes.length, 0)
})
test('independent tag and note edits merge, deletes survive a stale device', () => {
  const edits = mergeStudy(b, [begin], begin, local('乙', [])).writes
  const result = mergeStudy(a, [begin, edits], begin, local('心得', ['待读', '阅读中']))
  const doc = { notes: [] }
  applyStudy(doc, result.base)
  assert.deepEqual(doc.tags, ['阅读中'])
  assert.equal(doc.notes[0].memo, '乙')
  const deleted = mergeStudy(b, [begin, edits], edits, local('', [])).writes
  assert.equal(mergeStudy(a, [begin, edits, deleted], begin, local()).base.filter((x) => x.value).length, 0)
  assert.equal(
    mergeStudy(a, [begin, edits, deleted], begin, local('重写')).base.find((x) => x.value)?.value.memo,
    '重写',
  )
  assert.throws(() => mergeStudy(a, [begin], edits, local()), /不完整/)
  assert.throws(() => mergeStudy(a, [[{ ...begin[0], value: null }, begin[1]]], begin, local()), /版本不符/)
})
test('simultaneous conflicting memos keep both versions, no duplicates on replay', () => {
  const aa = mergeStudy(a, [begin], begin, local('甲')).writes
  const bb = mergeStudy(b, [begin], begin, local('乙')).writes
  const result = mergeStudy(a, [begin, aa, bb], begin, local())
  const doc = { notes: [] }
  applyStudy(doc, result.base)
  assert.deepEqual(doc.notes.map((n) => n.memo).sort(), ['乙', '甲'].sort())
  const next = mergeStudy(b, [begin, aa, bb, result.writes], result.base, annotationValues(doc))
  assert.equal(next.writes.length, 0)
  assert.equal(next.base.length, 3)
})
test('malformed clocks, marks and unsafe preference overrides are rejected or ignored', () => {
  const read = (rows) => parseStudy(a, JSON.stringify({ version: 1, writer: a, docs: { [id]: rows } }))
  assert.equal(read(begin)[id].length, 2)
  assert.throws(() => read([...begin, ...begin]))
  assert.throws(() => read([{ ...begin[0], clock: { [a]: -1 } }]))
  assert.throws(() => read([{ ...begin[1], value: { ...note, color: 'url(x)' } }]))
  const style = { theme: 'warm', line: 1.75, size: 19, width: 800 }
  const point = {
    time: Date.now(),
    id,
    hash: 'A'.repeat(64),
    spot: { y: 810, dy: -10, offset: 620, ratio: 0.6 },
    style,
  }
  const parse = (overrides) => parsePoint(JSON.stringify({ ...point, ...overrides }))
  assert.deepEqual(parse(), point)
  assert.throws(() => parse({ time: Date.now() + 900000 }))
  assert.throws(() => parse({ spot: { ...point.spot, offset: -1 } }))
  assert.throws(() => parse({ style: { ...style, size: 10000 } }))
  assert.deepEqual(readingStyle({ ...style, picture: 'local', feed: 'x' }), style)
})
