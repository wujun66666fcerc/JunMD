import test from 'node:test'
import assert from 'node:assert/strict'
import { advance, decide, heads, joined, parseIndex } from '../src/cloudVersions.ts'

const a = 'a'.repeat(32),
  b = 'b'.repeat(32),
  id = 'c'.repeat(32)
const one = { id, name: '第一篇.md', clock: { [a]: 1 }, hash: '1'.repeat(64), images: [] }
const two = { ...one, hash: '2'.repeat(64), clock: advance(b, [one]) }
const three = { ...one, hash: '3'.repeat(64), clock: advance(a, [one]) }

test('original UTC mtime wins even for backdated edits, concurrent saves and 1ms differences', () => {
  const modified = Date.UTC(2026, 11, 1)
  const early = { ...one, modified }
  const late = { ...two, modified: modified + 1 }
  const last = { ...three, modified: modified + 2 }
  assert.equal(decide([late], early, last), 'upload')
  assert.equal(decide([late], undefined, early), 'pull')
  assert.equal(decide([late], late, early), 'pull')
  assert.equal(decide([late, last], early, late), 'pull')
  assert.equal(decide([last, late], early, last), 'same')
  assert.equal(decide([late], undefined, { ...last, modified: late.modified }), 'conflict')
  assert.equal(decide([late, { ...last, modified: late.modified }], early, early), 'conflict')
  assert.equal(decide([late], early, { ...late, modified }), 'same')
  assert.equal(decide([late], late, { ...late, modified: modified + 9999 }), 'same')
  assert.equal(decide([late], undefined, last), 'upload')
  assert.equal(decide([late], last, last), 'incomplete')
  assert.equal(decide([one], undefined, last), 'conflict')
  assert.equal(
    decide([late], one, { ...one, modified: modified + 5000 }),
    'pull',
    'the download time of an unchanged legacy copy must not promote old bytes',
  )
  const accepted = { ...last, clock: advance(a, [late]), modified: late.modified }
  assert.equal(
    decide([accepted], late, late),
    'pull',
    'a previously resolved tie must not reopen on the unchanged device',
  )
  assert.equal(decide([accepted], late, { ...late, hash: one.hash }), 'conflict')
  const received = { ...early, modified: modified + 5000 }
  assert.equal(decide([{ ...early, clock: advance(b, [one]) }], one, received), 'same')
  assert.equal(
    decide([late], early, received, received.modified),
    'pull',
    'remember the arrival timestamp after acknowledging identical bytes',
  )
  assert.equal(decide([late], early, { ...received, hash: three.hash }, received.modified), 'upload')
  assert.equal(
    decide([late], early, { ...received, modified: received.modified + 1 }, received.modified),
    'upload',
  )
})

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
  const dated = { ...one, modified: 1700000000001 }
  assert.deepEqual(read(dated)[id], dated)
  for (const bad of [
    ...[null, '1', -1, 1.1, Number.MAX_SAFE_INTEGER].map((modified) => ({ modified })),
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
