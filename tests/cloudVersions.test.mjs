import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, decide, heads, joined, parseIndex } from '../src/cloudVersions.ts'

const a = 'a'.repeat(32),
  b = 'b'.repeat(32),
  id = 'c'.repeat(32)
const one = { id, name: '第一篇.md', clock: { [a]: 1 }, hash: '1'.repeat(64), images: [] }
const two = { ...one, hash: '2'.repeat(64), clock: advance(b, [one]) }
const three = { ...one, hash: '3'.repeat(64), clock: advance(a, [one]) }

test('cloud sync compares ancestry, including equal saves, missing rows and deletes', () => {
  assert.equal(decide([], undefined, one), 'upload')
  assert.equal(decide([one]), 'pull')
  assert.equal(decide([two], one, one), 'pull')
  assert.equal(decide([two], one, two), 'same')
  assert.equal(decide([one], one, three), 'upload')
  assert.equal(decide([two], one, three), 'conflict')
  assert.equal(decide([], one, one), 'incomplete')
  assert.equal(decide([one], two, one), 'incomplete')
  const gone = { ...two, deleted: true }
  assert.equal(decide([gone], one, one), 'trash')
  assert.equal(decide([gone], one, three), 'conflict')
  assert.equal(decide([two, three]), 'conflict')
  assert.equal(decide([two, { ...three, hash: two.hash }], one, one), 'pull')
})
test('same version with different content must not replace a clean local file', () => {
  assert.equal(decide([{ ...one, hash: two.hash }], one, one), 'incomplete')
  assert.equal(decide([{ ...one, deleted: true }], one, one), 'incomplete')
  assert.throws(() => heads({ [a]: { [id]: two }, [b]: { [id]: { ...two, hash: three.hash } } }))
})
test('independent writers retain both versions until an explicit merge', () => {
  const rows = heads({ [a]: { [id]: three }, [b]: { [id]: two } }).get(id)
  assert.equal(rows.length, 2)
  const merged = { ...three, clock: advance(a, rows) }
  assert.deepEqual(joined(rows), { [a]: 2, [b]: 1 })
  assert.deepEqual(heads({ [b]: { [id]: two }, [a]: { [id]: merged } }).get(id), [merged])
})
test('reject unsupported, malformed and unsafe remote data before use', () => {
  const read = (...docs) => parseIndex(a, JSON.stringify({ version: 1, writer: a, docs }))
  assert.deepEqual(read(one)[id], one)
  for (const bad of [
    { name: '../原件.md' },
    { name: 'a.exe' },
    { name: 'CON.md' },
    { name: ' trail.md' },
    { clock: { [a]: Number.MAX_SAFE_INTEGER } },
    { hash: '..' },
    { clock: {} },
    { id: 'constructor' },
    { images: [{ name: 'photo.png', hash: one.hash }] },
  ])
    assert.throws(() => read({ ...one, ...bad }))
  assert.throws(() => read(one, one))
  assert.throws(() => parseIndex(a, '{}'))
})
